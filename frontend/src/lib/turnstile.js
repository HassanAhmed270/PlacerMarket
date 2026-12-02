export function isTurnstileEnabled(siteKey) {
  return typeof siteKey === 'string' && siteKey.trim().length > 0
}

export function withChallengeToken(input, { enabled, token, fallback } = {}) {
  const challengeToken = enabled ? token : fallback
  return challengeToken ? { ...input, challengeToken } : { ...input }
}

export async function submitWithTurnstile({
  submit,
  enabled,
  widgetId,
  turnstile,
  clearToken,
}) {
  try {
    return await submit()
  } finally {
    try {
      if (enabled && widgetId !== null && widgetId !== undefined) turnstile?.reset(widgetId)
    } finally {
      clearToken()
    }
  }
}
