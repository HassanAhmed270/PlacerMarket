import assert from 'node:assert/strict'
import test from 'node:test'
import { decideSessionSync, postSignInDestination } from './sessionSync.js'

test('FR-83c: postSignInDestination preserves a safe returnTo path', () => {
  assert.equal(postSignInDestination('?returnTo=/orders/abc?x=1'), '/orders/abc?x=1')
})

test('FR-83c: postSignInDestination rejects unsafe or missing destinations', () => {
  assert.equal(postSignInDestination('?returnTo=//evil.example'), '/account')
  assert.equal(postSignInDestination('?returnTo=https://evil.example'), '/account')
  assert.equal(postSignInDestination('?returnTo=/a\\b'), '/account')
  assert.equal(postSignInDestination(''), '/account')
  assert.equal(postSignInDestination('?returnTo='), '/account')
})

test('FR-83c: auth-changed with a token enters loading before getMe', () => {
  assert.deepEqual(
    decideSessionSync({ eventKind: 'auth-changed', tokenPresent: true, freshSignIn: true }),
    { sessionState: 'loading', user: null, clearToken: false },
  )
})

test('FR-83c: non-fresh auth-changed keeps a loaded session ready', () => {
  assert.deepEqual(
    decideSessionSync({ eventKind: 'auth-changed', tokenPresent: true, freshSignIn: false, userLoaded: true }),
    { sessionState: 'ready', user: null, clearToken: false },
  )
})

test('FR-83c: fresh auth-changed still enters loading', () => {
  assert.deepEqual(
    decideSessionSync({ eventKind: 'auth-changed', tokenPresent: true, freshSignIn: true, userLoaded: true }),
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

test('FR-83c: successful session restore is always ready', () => {
  for (const eventKind of ['auth-changed', 'getMe', 'mount-refresh', 'unknown']) {
    const user = { id: 'buyer-1', role: 'buyer' }
    const result = decideSessionSync({
      eventKind,
      tokenPresent: true,
      freshSignIn: false,
      userLoaded: false,
      outcome: { ok: true, user },
    })
    assert.equal(result.sessionState, 'ready')
    assert.equal(result.clearToken, false)
    if (eventKind !== 'auth-changed') assert.equal(result.user, user)
  }
})

test('FR-83c: table-driven session sync decisions', () => {
  const seller = { id: 'seller-1', role: 'seller' }
  const cases = [
    [{ eventKind: 'auth-changed', tokenPresent: true, freshSignIn: true, userLoaded: false }, { sessionState: 'loading', user: null, clearToken: false }],
    [{ eventKind: 'auth-changed', tokenPresent: true, freshSignIn: false, userLoaded: true }, { sessionState: 'ready', user: null, clearToken: false }],
    [{ eventKind: 'auth-changed', tokenPresent: false, freshSignIn: true, userLoaded: true }, { sessionState: 'ready', user: null, clearToken: true }],
    [{ eventKind: 'getMe', freshSignIn: false, outcome: { ok: true, user: seller } }, { sessionState: 'ready', user: seller, clearToken: false }],
    [{ eventKind: 'getMe', freshSignIn: true, outcome: { ok: true, user: seller } }, { sessionState: 'ready', user: seller, clearToken: false }],
    [{ eventKind: 'getMe', freshSignIn: true, outcome: { status: 401, message: 'Login required' } }, { sessionState: 'error', user: null, clearToken: false, status: 401 }],
    [{ eventKind: 'getMe', freshSignIn: false, outcome: { status: 403, message: 'Forbidden' } }, { sessionState: 'ready', user: null, clearToken: true }],
    [{ eventKind: 'getMe', freshSignIn: true, outcome: { status: 403, payload: { error: 'Authenticator enrollment is required before using this session.' } } }, { sessionState: 'enrollmentRequired', user: null, clearToken: false }],
    [{ eventKind: 'getMe', freshSignIn: true, outcome: { status: 500 } }, { sessionState: 'error', user: null, clearToken: false, status: 500 }],
    [{ eventKind: 'getMe', freshSignIn: false, outcome: { ok: false } }, { sessionState: 'error', user: null, clearToken: false }],
    [{ eventKind: 'mount-refresh', outcome: { ok: true, user: seller } }, { sessionState: 'ready', user: seller, clearToken: false }],
    [{ eventKind: 'mount-refresh', outcome: { status: 401 } }, { sessionState: 'ready', user: null, clearToken: true }],
    [{ eventKind: 'mount-refresh', outcome: { status: 403, message: 'Forbidden' } }, { sessionState: 'ready', user: null, clearToken: true }],
    [{ eventKind: 'mount-refresh', outcome: { status: 403, payload: { error: 'Authenticator enrollment is required before using this session.' } } }, { sessionState: 'enrollmentRequired', user: null, clearToken: false }],
    [{ eventKind: 'mount-refresh', outcome: { status: 500 } }, { sessionState: 'error', user: null, clearToken: false, status: 500 }],
    [{ eventKind: 'mount-refresh', outcome: { ok: false } }, { sessionState: 'error', user: null, clearToken: false }],
  ]
  for (const [input, expected] of cases) {
    assert.deepEqual(decideSessionSync(input), expected)
  }
})
