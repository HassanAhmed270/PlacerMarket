// The backend uses this message only when production intentionally disables revisions.
const REVISIONS_DISABLED_MESSAGE = 'disabled by the production feature flag'

function errorMessage(error) {
  return error?.payload?.error || error?.payload?.message || error?.message || 'The queue could not be loaded.'
}

function revisionsAreDisabled(error) {
  const message = error?.payload?.error || error?.payload?.message || error?.message || ''
  return error?.status === 400 && message.toLowerCase().includes(REVISIONS_DISABLED_MESSAGE)
}

export async function loadModerationQueues({
  getListings,
  getRevisions,
  getAttributes,
  queues = ['listings', 'revisions', 'attributes'],
  revisionsUnavailable = false,
}) {
  const requested = new Set(queues)
  const requests = []

  if (requested.has('listings')) requests.push(['listings', getListings])
  if (requested.has('revisions') && !revisionsUnavailable) requests.push(['revisions', getRevisions])
  if (requested.has('attributes') && getAttributes) requests.push(['attributes', getAttributes])

  const results = await Promise.allSettled(requests.map(([, request]) => Promise.resolve().then(request)))
  const queuesResult = {}

  for (const [index, [name]] of requests.entries()) {
    const result = results[index]
    if (result.status === 'fulfilled') {
      queuesResult[name] = { items: result.value, error: '', unavailable: false }
    } else if (name === 'revisions' && revisionsAreDisabled(result.reason)) {
      queuesResult.revisions = { items: [], error: '', unavailable: true }
    } else {
      queuesResult[name] = { items: [], error: errorMessage(result.reason), unavailable: false }
    }
  }

  if (requested.has('revisions') && revisionsUnavailable) {
    queuesResult.revisions = { items: [], error: '', unavailable: true }
  }

  return queuesResult
}
