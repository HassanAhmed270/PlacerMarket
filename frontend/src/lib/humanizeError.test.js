import test from 'node:test'
import assert from 'node:assert/strict'
import { humanizeError } from './humanizeError.js'

test('FR-83c: stable human error code table is mapped', () => {
  const cases = [
    ['auth_required', 'Your session ended'],
    ['invalid_credentials', 'Email or password is incorrect'],
    ['rate_limited', 'Too many tries'],
    ['listing_unavailable', 'That piece was just sold'],
    ['listing_not_found', "We couldn't find that"],
    ['not_allowed', "You can't do that here"],
    ['step_up_required', 'Confirm with your authenticator'],
    ['email_not_verified', 'Verify your email first'],
    ['seller_not_approved', 'Seller approval is pending'],
    ['delivery_unavailable', "We can't deliver there yet"],
    ['refund_not_allowed', "That refund can't be made"],
    ['dispute_window_closed', 'The time window has closed'],
    ['link_expired', 'This link has expired'],
    ['order_not_found', "We couldn't find that order"],
    ['payment_pending', 'Payment is already in progress'],
    ['already_exists', 'That changed while you were working'],
    ['busy_try_again', "We're busy right now"],
    ['payments_disabled', 'Payments are not open yet'],
    ['upload_rejected', "That photo couldn't be used"],
    ['payment_provider_not_configured', 'Payments are not open yet'],
    ['payment_gateway_unavailable', "We're busy right now"],
  ]
  for (const [code, title] of cases) {
    assert.equal(humanizeError({ payload: { code } }).title, title)
  }
})

test('FR-83c: HTTP statuses fall back in lookup order', () => {
  const cases = [
    [401, 'Your session ended'],
    [403, "You can't do that here"],
    [404, "We couldn't find that"],
    [409, 'That changed while you were working'],
    [429, 'Too many tries'],
    [503, "We're busy right now"],
    [500, 'Something went wrong on our side'],
    [502, 'Something went wrong on our side'],
  ]
  for (const [status, title] of cases) {
    assert.equal(humanizeError({ status }).title, title)
  }
})

test('FR-83c: network and unknown failures are plain language', () => {
  const network = humanizeError(new TypeError('Failed to fetch'))
  assert.equal(network.title, "We couldn't reach Poshaak")
  assert.equal(network.action, 'Try again')
  const timeout = humanizeError({ status: 0, message: 'Request timeout' })
  assert.equal(timeout.title, "We couldn't reach Poshaak")
  assert.equal(timeout.tone, 'error')
  assert.equal(humanizeError({ message: 'Unexpected failure' }).title, 'Something went wrong')
})

test('FR-83c: network, timeout, and 5xx errors persist until dismissed', () => {
  assert.equal(humanizeError(new TypeError('Failed to fetch')).tone, 'error')
  assert.equal(humanizeError({ status: 0, message: 'Request timeout' }).tone, 'error')
  for (const status of [500, 502, 503]) {
    assert.equal(humanizeError({ status }).tone, 'error')
  }
})

test('FR-83c: context overrides codes and 409 status', () => {
  assert.equal(humanizeError({ payload: { code: 'invalid_credentials' } }, 'login').title, 'Email or password is incorrect')
  assert.equal(humanizeError({ payload: { code: 'already_exists' } }, 'favorite').title, 'Already saved')
  assert.equal(humanizeError({ status: 409 }, 'checkout').title, 'This order is already in progress')
  assert.equal(humanizeError({ payload: { code: 'already_exists' } }, 'listing.save').title, 'That draft already exists')
  assert.equal(humanizeError({ payload: { code: 'not_found' } }, 'listing.delete').title, 'That draft is already gone')
  assert.equal(humanizeError({ payload: { code: 'already_exists' } }, 'order.action').title, 'That action was already taken')
})

test('FR-83c: not_found uses only supported entity names', () => {
  for (const entity of ['listing', 'order', 'image', 'page']) {
    assert.equal(humanizeError({ payload: { code: 'not_found', entity } }).title, `We couldn't find that ${entity}`)
  }
  assert.equal(humanizeError({ payload: { code: 'not_found', entity: 'dGVzdC11c2VyLWlk' } }).title, "We couldn't find that")
})

test('FR-83c: validation 400 and 422 allow only short sentence-like server text', () => {
  const allowed = ['Enter a valid phone number.', 'The name is required!', 'Choose a city before continuing?']
  for (const status of [400, 422]) {
    for (const message of allowed) {
      assert.equal(humanizeError({ status, payload: { error: message } }).message, message)
    }
  }
  const denied = [
    'invalid request', 'X'.repeat(141),
    '123e4567-e89b-12d3-a456-426614174000',
    'Invalid request body', 'listing_id', 'update violates constraint', 'undefined',
    'null', 'ECONNRESET', 'relation users does not exist', 'syntax error at or near',
    'Internal JSON {"password":"secret"}',
  ]
  for (const status of [400, 422]) {
    for (const message of denied) {
      const result = humanizeError({ status, payload: { error: message } })
      assert.equal(result.message, 'Please check the highlighted fields and try again.')
    }
  }
})

test('FR-83c: validation_failed code uses the 400/422 server-message rule', () => {
  assert.equal(humanizeError({ status: 422, payload: { code: 'validation_failed', error: 'The note is required.' } }).message, 'The note is required.')
  assert.equal(humanizeError({ status: 422, payload: { code: 'validation_failed', error: 'relation users does not exist' } }).message, 'Please check the highlighted fields and try again.')
})

test('FR-83c: nasty inputs never leak technical details', () => {
  const nasty = [
    '123e4567-e89b-12d3-a456-426614174000',
    'relation users does not exist',
    'column listing_id violates not-null constraint',
    'Invalid request body',
    'Failed to fetch',
    'ApiError',
    'syntax error at or near users',
    'ECONNRESET',
    'undefined',
    'null',
    '{"error":"bad"}',
    'A'.repeat(300),
    'SELECT * FROM users;',
    'TypeError: Cannot read properties',
    'at src/api.js:123:45',
  ]
  for (const text of nasty) {
    const result = humanizeError({ status: 400, payload: { code: 'validation_failed', error: text } })
    const combined = `${result.title} ${result.message}`
    assert.doesNotMatch(combined, /123e4567|relation|constraint|Invalid request body|Failed to fetch|ApiError|ECONN|undefined|null|SELECT|TypeError|at src/)
  }
})
