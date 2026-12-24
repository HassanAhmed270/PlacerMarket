import assert from 'node:assert/strict'
import { test } from 'node:test'
import { normalizeAuthenticatorCode, payoutFailure, validatePayoutForm } from './payoutForm.js'

const validBank = {
  method: 'bank',
  bankName: 'Test Bank',
  accountTitle: 'A Seller',
  iban: 'PK38TEST0000000000000001',
  authenticatorCode: '123456',
}

test('Pakistani IBAN validation accepts the known valid value and rejects malformed or changed values', () => {
  const cases = [
    ['valid checksum', validBank.iban, true],
    ['changed check digit', 'PK39TEST0000000000000001', false],
    ['wrong prefix', 'US38TEST0000000000000001', false],
    ['wrong length', 'PK38TEST000000000000001', false],
  ]

  for (const [label, iban, expectedValid] of cases) {
    const result = validatePayoutForm({ ...validBank, iban })
    assert.equal(result.valid, expectedValid, label)
    assert.equal(Boolean(result.errors.iban), !expectedValid, label)
  }
})

test('bank validation reports empty and overlong required fields without losing normalized values', () => {
  const cases = [
    { bankName: '', accountTitle: '', iban: '', errors: ['bankName', 'accountTitle', 'iban'] },
    { bankName: 'B'.repeat(121), accountTitle: 'A'.repeat(121), iban: 'I'.repeat(35), errors: ['bankName', 'accountTitle', 'iban'] },
  ]

  for (const item of cases) {
    const result = validatePayoutForm({ ...validBank, ...item })
    for (const field of item.errors) assert.ok(result.errors[field], field)
    assert.equal(result.valid, false)
  }
})

test('wallet validation accepts Pakistani mobile formats and normalized separators', () => {
  const cases = [
    ['mobile format', '03000001234', true, '03000001234'],
    ['international format', '923000001234', true, '923000001234'],
    ['separators', '03-000-001234', true, '03000001234'],
    ['bad prefix', '04300001234', false, undefined],
    ['empty number', '', false, undefined],
  ]

  for (const [label, walletNumber, expectedValid, normalized] of cases) {
    const result = validatePayoutForm({
      method: 'easypaisa',
      walletNumber,
      accountHolderName: 'A Seller',
      authenticatorCode: '123456',
    })
    assert.equal(result.valid, expectedValid, label)
    assert.equal(result.input.walletNumber, normalized ?? walletNumber.replace(/[\s-]/g, ''), label)
    assert.equal(Boolean(result.errors.walletNumber), !expectedValid, label)
  }
})

test('wallet validation requires a holder and limits the raw number length', () => {
  const cases = [
    { walletNumber: '03000001234', accountHolderName: '', errors: ['accountHolderName'] },
    { walletNumber: '0'.repeat(17), accountHolderName: 'A Seller', errors: ['walletNumber'] },
  ]

  for (const item of cases) {
    const result = validatePayoutForm({
      method: 'jazzcash',
      authenticatorCode: '123456',
      ...item,
    })
    for (const field of item.errors) assert.ok(result.errors[field], field)
    assert.equal(result.valid, false)
  }
})

test('authenticator codes must contain six digits or a normalized 24-character hex recovery code', () => {
  const recoveryCode = 'a1b2-c3d4 e5f6-a7b8 c9d0-e1f2'
  const cases = [
    ['grouped lowercase recovery code', recoveryCode, true, 'A1B2C3D4E5F6A7B8C9D0E1F2'],
    ['23-character recovery code', 'A'.repeat(23), false],
    ['25-character recovery code', 'A'.repeat(25), false],
    ['non-hex recovery code', `${'A'.repeat(23)}G`, false],
    ['six-digit authenticator code', '123456', true, '123456'],
    ['empty code', '', false],
    ['five digits', '12345', false],
    ['seven digits', '1234567', false],
    ['non-numeric authenticator code', '12a456', false],
  ]

  for (const [label, authenticatorCode, expectedValid, normalized] of cases) {
    const result = validatePayoutForm({ ...validBank, authenticatorCode })
    assert.equal(result.valid, expectedValid, label)
    if (expectedValid) {
      assert.equal(normalizeAuthenticatorCode(authenticatorCode), normalized, label)
    } else {
      assert.match(result.errors.authenticatorCode, /six-digit/)
    }
  }
})

test('payout failures map statuses to safe copy and field errors', () => {
  const cases = [
    [{ status: 403 }, 'step-up', 'That code was not accepted. Codes work once and change every 30 seconds — wait for the next code and try again. Authenticator codes change every 30 seconds; recovery codes work only once.'],
    [{ status: 403 }, 'save', 'Your approval expired. Enter a new code and save again.'],
    [{ status: 400, payload: { error: 'IBAN must be a valid Pakistani IBAN.' } }, 'save', 'IBAN must be a valid Pakistani IBAN.'],
    [{ status: 400, payload: { error: '{"column":"payout"}' } }, 'save', 'Please check the payout details and try again.'],
    [new TypeError('Failed to fetch'), 'step-up', 'Could not reach the server. Nothing was saved.'],
    [{ status: 500, payload: { error: 'Database connection failed' } }, 'save', 'Could not save payout details. Please try again.'],
  ]

  for (const [error, phase, expectedMessage] of cases) {
    assert.equal(payoutFailure(error, phase).message, expectedMessage)
  }
  assert.deepEqual(payoutFailure(
    { status: 400, payload: { error: 'IBAN must be a valid Pakistani IBAN.' } },
    'save',
  ).fields, ['iban'])
  assert.deepEqual(payoutFailure(
    { status: 400, payload: { error: 'Payout method must be bank, easypaisa, or jazzcash.' } },
    'save',
  ).fields, ['method'])
})

test('429 copy uses Retry-After and sets a matching retry deadline', () => {
  const now = 1_700_000_000_000
  const cases = [
    ['120', 'Too many attempts. Please try again in 2 minutes.', now + 120_000],
    [new Date(now + 90_000).toUTCString(), 'Too many attempts. Please try again in 2 minutes.', now + 90_000],
    [undefined, 'Too many attempts. Please wait about 15 minutes before trying again.', now + 900_000],
  ]

  for (const [retryAfter, message, retryAt] of cases) {
    assert.deepEqual(
      payoutFailure({ status: 429, retryAfter }, 'save', now),
      { message, retryAt, fields: [] },
    )
  }
})
