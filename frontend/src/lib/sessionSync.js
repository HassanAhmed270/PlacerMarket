import { getLoginReturnTo } from './browse.js'

export function postSignInDestination(search = '') {
  return getLoginReturnTo(search)
}

export function isAuthenticatorEnrollmentError(outcome) {
  if (!outcome || outcome.status !== 403) return false
  const message = `${outcome.message || ''} ${outcome.payload?.error || ''}`
  return message.toLowerCase().includes('authenticator enrollment is required')
}

export function decideSessionSync({
  eventKind,
  tokenPresent = false,
  freshSignIn = false,
  userLoaded = false,
  outcome = null,
} = {}) {
  if (eventKind === 'auth-changed' && tokenPresent) {
    if (!freshSignIn && userLoaded) {
      return { sessionState: 'ready', user: null, clearToken: false }
    }
    if (!freshSignIn) {
      return { sessionState: 'ready', user: null, clearToken: false }
    }
    return { sessionState: 'loading', user: null, clearToken: false }
  }
  if (eventKind === 'auth-changed' && !tokenPresent) {
    return { sessionState: 'ready', user: null, clearToken: true }
  }
  if (eventKind === 'getMe' && outcome?.ok) {
    return { sessionState: 'ready', user: outcome.user, clearToken: false }
  }
  if ((eventKind === 'getMe' || eventKind === 'mount-refresh') && isAuthenticatorEnrollmentError(outcome)) {
    return { sessionState: 'enrollmentRequired', user: null, clearToken: false }
  }
  if (eventKind === 'getMe' && (outcome?.status === 401 || outcome?.status === 403)) {
    if (freshSignIn) {
      return { sessionState: 'error', user: null, clearToken: false, status: outcome.status }
    }
    return { sessionState: 'ready', user: null, clearToken: true }
  }
  if (eventKind === 'mount-refresh' && outcome?.status === 401) {
    return { sessionState: 'ready', user: null, clearToken: true }
  }
  if (eventKind === 'mount-refresh' && outcome?.status === 403) {
    return { sessionState: 'ready', user: null, clearToken: true }
  }
  if (outcome?.status) {
    return { sessionState: 'error', user: null, clearToken: false, status: outcome.status }
  }
  return { sessionState: 'error', user: null, clearToken: false }
}
