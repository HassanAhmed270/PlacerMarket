import assert from 'node:assert/strict'
import test from 'node:test'
import { decideSessionSync } from './sessionSync.js'

test('FR-83c: auth-changed with a token enters loading before getMe', () => {
  assert.deepEqual(
    decideSessionSync({ eventKind: 'auth-changed', tokenPresent: true }),
    { sessionState: 'loading', user: null, clearToken: false },
  )
})

test('FR-83c: getMe ok returns ready with the user', () => {
  const user = { id: 'seller-1', role: 'seller' }
  assert.deepEqual(
    decideSessionSync({ eventKind: 'getMe', outcome: { ok: true, user } }),
    { sessionState: 'ready', user, clearToken: false },
  )
})

test('FR-83c: enrollment 403 stays authenticated and requires enrollment', () => {
  assert.deepEqual(
    decideSessionSync({
      eventKind: 'getMe',
      freshSignIn: true,
      outcome: { status: 403, payload: { error: 'Authenticator enrollment is required before using this session.' } },
    }),
    { sessionState: 'enrollmentRequired', user: null, clearToken: false },
  )
})

test('FR-83c: 403 after fresh sign-in shows an HTTP error state', () => {
  assert.deepEqual(
    decideSessionSync({
      eventKind: 'getMe',
      freshSignIn: true,
      outcome: { status: 403, message: 'Forbidden' },
    }),
    { sessionState: 'error', user: null, clearToken: false, status: 403 },
  )
})

test('SEC-07: 401 after fresh sign-in shows an HTTP error state', () => {
  assert.deepEqual(
    decideSessionSync({
      eventKind: 'getMe',
      freshSignIn: true,
      outcome: { status: 401, message: 'Login required' },
    }),
    { sessionState: 'error', user: null, clearToken: false, status: 401 },
  )
})

test('SEC-07: mount-time refresh 401 keeps signed-out behavior', () => {
  assert.deepEqual(
    decideSessionSync({ eventKind: 'mount-refresh', outcome: { status: 401 } }),
    { sessionState: 'ready', user: null, clearToken: true },
  )
})
