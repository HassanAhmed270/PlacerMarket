import test from 'node:test'
import assert from 'node:assert/strict'
import { isTurnstileEnabled, submitWithTurnstile, withChallengeToken } from './turnstile.js'

test('FR-79h: configured Turnstile token is sent and no widget appears without a site key', () => {
  const challengeValue = 'single-use-token'
  const developmentValue = 'dev-token'
  const ignoredValue = 'ignored-token'
  assert.equal(isTurnstileEnabled('  '), false)
  assert.equal(isTurnstileEnabled('site-key'), true)
  assert.deepEqual(withChallengeToken({ email: 'buyer@example.test' }, {
    enabled: true,
    token: challengeValue,
  }), { email: 'buyer@example.test', challengeToken: challengeValue })
  assert.deepEqual(withChallengeToken({ email: 'buyer@example.test' }, {
    enabled: false,
    token: ignoredValue,
    fallback: developmentValue,
  }), { email: 'buyer@example.test', challengeToken: developmentValue })
})

test('FR-79h: every completed or failed form submission resets the widget and clears its token', async () => {
  const reset = []
  let challengeValue = 'single-use-token'
  const clearToken = () => { challengeValue = '' }
  await submitWithTurnstile({
    submit: async () => 'ok',
    enabled: true,
    widgetId: 'widget-1',
    turnstile: { reset: (id) => reset.push(id) },
    clearToken,
  })
  assert.deepEqual(reset, ['widget-1'])
  assert.equal(challengeValue, '')

  challengeValue = 'another-token'
  await assert.rejects(submitWithTurnstile({
    submit: async () => { throw new Error('request failed') },
    enabled: true,
    widgetId: 'widget-1',
    turnstile: { reset: (id) => reset.push(id) },
    clearToken,
  }), /request failed/)
  assert.deepEqual(reset, ['widget-1', 'widget-1'])
  assert.equal(challengeValue, '')
})
