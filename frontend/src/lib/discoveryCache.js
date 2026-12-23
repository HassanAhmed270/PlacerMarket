export function createDiscoveryCache({
  maxEntries = 50,
  ttlMs = 60_000,
  now = Date.now,
  onRevalidationError = (error, key) => console.error(`Could not refresh cached discovery data for ${key}`, error),
} = {}) {
  const entries = new Map()
  let generation = 0

  function remember(key, entry) {
    entries.delete(key)
    entries.set(key, entry)
    while (entries.size > maxEntries) entries.delete(entries.keys().next().value)
  }

  function get(key, fetcher) {
    const entry = entries.get(key)
    if (entry) {
      entries.delete(key)
      entries.set(key, entry)
      if (entry.hasValue && now() - entry.fetchedAt < ttlMs) return Promise.resolve(entry.value)
      if (entry.hasValue) {
        if (!entry.inFlight) {
          const requestGeneration = generation
          entry.inFlight = Promise.resolve().then(fetcher).then((value) => {
            if (generation === requestGeneration) remember(key, { value, fetchedAt: now(), hasValue: true, inFlight: null })
            return value
          }).catch((error) => {
            onRevalidationError(error, key)
          }).finally(() => {
            if (entries.get(key) === entry) entry.inFlight = null
          })
        }
        return Promise.resolve(entry.value)
      }
      return entry.inFlight
    }

    const requestGeneration = generation
    const pendingEntry = { value: undefined, fetchedAt: 0, hasValue: false, inFlight: null }
    pendingEntry.inFlight = Promise.resolve().then(fetcher).then((value) => {
      if (generation === requestGeneration) remember(key, { value, fetchedAt: now(), hasValue: true, inFlight: null })
      return value
    }).catch((error) => {
      if (entries.get(key) === pendingEntry) entries.delete(key)
      throw error
    })
    remember(key, pendingEntry)
    return pendingEntry.inFlight
  }

  return {
    get,
    clear() {
      generation += 1
      entries.clear()
    },
    get size() { return entries.size },
  }
}

export const discoveryCache = createDiscoveryCache()
