import assert from 'node:assert/strict'
import { test } from 'node:test'
import { buildRecoveryCodesFile, formatRecoveryCode, groupSecret } from './recoveryCodes.js'
import { pakistanToday } from './pakistanTime.js'

test('recovery-code display helpers group secrets in blocks of four', () => {
  const cases = [
    ['secret', '1234567890ABCDEF1234567890ABCDEF', '1234 5678 90AB CDEF 1234 5678 90AB CDEF'],
    ['recovery code', 'a1b2c3d4e5f6a7b8c9d0e1f2', 'a1b2 c3d4 e5f6 a7b8 c9d0 e1f2'],
    ['short secret', 'ABCDE', 'ABCD E'],
    ['empty secret', '', ''],
    ['non-string secret', null, ''],
  ]

  for (const [label, value, expected] of cases) {
    assert.equal(groupSecret(value), expected, label)
  }
  assert.equal(formatRecoveryCode('a1b2c3d4e5f6a7b8c9d0e1f2'), 'a1b2 c3d4 e5f6 a7b8 c9d0 e1f2')
})

test('recovery-code file contains the Pakistan date, privacy line, and only raw codes one per line', () => {
  const date = new Date('2026-12-24T20:30:00.000Z')
  const codes = ['A1B2C3D4E5F6A7B8C9D0E1F2', '1234567890ABCDEF12345678']
  const file = buildRecoveryCodesFile(codes, date)
  const lines = file.split('\n')

  assert.equal(lines[0], `Poshaak recovery codes - ${pakistanToday(date)} PKT`)
  assert.equal(lines[1], 'Each code works once and must be kept private.')
  assert.deepEqual(lines.slice(3), codes)
})
