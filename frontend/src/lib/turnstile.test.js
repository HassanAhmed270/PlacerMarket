import test from 'node:test'
import assert from 'node:assert/strict'
import { isTurnstileEnabled, submitWithTurnstile, withChallengeToken } from './turnstile.js'

test('FR-79h: configured Turnstile token is sent and no widget appears without a site key', () => {
  assert.equal(isTurnstileEnabled('  '), false)
  assert.equal(isTurnstileEnabled('site-key'), true)
  assert.deepEqual(withChallengeToken({ email: 'buyer@example.test' }, {
    enabled: true,
    token: 'single-use-token',
  }), { email: 'buyer@example.test', challengeToken: 'single-use-token' })
  assert.deepEqual(withChallengeToken({ email: 'buyer@example.test' }, {
    enabled: false,
    token: 'ignored-token',
    fallback: 'dev-token',
  }), { email: 'buyer@example.test', challengeToken: 'dev-token' })
})

test('FR-79h: every completed or failed form submission resets the widget and clears its token', async () => {
  const reset = []
  let token = 'single-use-token'
  const clearToken = () => { token = '' }
  await submitWithTurnstile({
    submit: async () => 'ok',
    enabled: true,
    widgetId: 'widget-1',
    turnstile: { reset: (id) => reset.push(id) },
    clearToken,
  })
  assert.deepEqual(reset, ['widget-1'])
  assert.equal(token, '')

  token = 'another-token'
  await assert.rejects(submitWithTurnstile({
    submit: async () => { throw new Error('request failed') },
    enabled: true,
    widgetId: 'widget-1',
    turnstile: { reset: (id) => reset.push(id) },
    clearToken,
  }), /request failed/)
  assert.deepEqual(reset, ['widget-1', 'widget-1'])
  assert.equal(token, '')
})
