import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { createWebVitalsReporter, RUM_ROUTE_PATTERNS, rumRoutePattern } from './webVitals.js'

test('FR-81d: rum client sends only metric, value and route-pattern with credentials omitted', () => {
  const callbacks = new Map()
  class FakePerformanceObserver {
    constructor(callback) { this.callback = callback }
    observe({ type }) { callbacks.set(type, this.callback) }
  }
  const listeners = {}
  const documentRef = {
    visibilityState: 'hidden',
    addEventListener(name, handler) { listeners[name] = handler },
  }
  const windowRef = {
    performance: { getEntriesByType: () => [{ responseStart: 42 }] },
    addEventListener(name, handler) { listeners[name] = handler },
  }
  const calls = []
  const reporter = createWebVitalsReporter({
    production: true,
    location: { pathname: '/listing/abc123', search: '?secret=1', href: 'https://poshaak.test/listing/abc123?secret=1' },
    fetchImpl: async (url, options) => { calls.push({ url, options }); return { ok: true } },
    PerformanceObserverImpl: FakePerformanceObserver,
    documentRef,
    windowRef,
  })
  reporter.start()
  callbacks.get('largest-contentful-paint')({ getEntries: () => [{ startTime: 1200 }] })
  callbacks.get('layout-shift')({ getEntries: () => [{ hadRecentInput: false, value: 0.05 }] })
  callbacks.get('paint')({ getEntries: () => [{ name: 'first-contentful-paint', startTime: 300 }] })
  listeners.visibilitychange()
  assert.equal(calls.length, 4)
  for (const call of calls) {
    const payload = JSON.parse(call.options.body)
    assert.deepEqual(Object.keys(payload).sort(), ['metric', 'route', 'value'])
    assert.equal(call.options.method, 'POST')
    assert.equal(call.options.keepalive, true)
    assert.equal(call.options.credentials, 'omit')
    assert.equal(payload.route, '/listing/:id')
    assert.doesNotMatch(call.options.body, /abc123|secret|location\.href/)
  }
})

test('FR-81d: rum route-pattern allowlist matches the public bundle route table', () => {
  const source = fs.readFileSync(path.resolve(import.meta.dirname, '../../scripts/check-public-bundle.js'), 'utf8')
  for (const route of RUM_ROUTE_PATTERNS) {
    assert.ok(source.includes(`'${route}'`))
  }
  assert.equal(rumRoutePattern('/listing/abc?ignored'), null)
  assert.equal(rumRoutePattern('/listing/abc'), '/listing/:id')
})

test('FR-81d: frontend RUM route patterns exactly match the backend allowlist', () => {
  const backendSource = fs.readFileSync(
    path.resolve(import.meta.dirname, '../../../backend/src/routes/rum.routes.js'),
    'utf8'
  )
  const parsePatterns = (source) => {
    const declaration = source.match(
      /(?:export\s+)?const RUM_ROUTE_PATTERNS = Object\.freeze\(\[([\s\S]*?)\]\)/
    )
    assert.ok(declaration, 'RUM route allowlist declaration must exist')
    return [...declaration[1].matchAll(/'([^']+)'/g)].map((match) => match[1])
  }
  assert.deepEqual(parsePatterns(fs.readFileSync(
    path.resolve(import.meta.dirname, 'webVitals.js'),
    'utf8'
  )), parsePatterns(backendSource))
})

test('FR-81d: webVitals client is inert outside production', () => {
  let calls = 0
  const reporter = createWebVitalsReporter({
    production: false,
    fetchImpl: async () => { calls += 1 },
  })
  reporter.start()
  reporter.report('LCP', 1200)
  assert.equal(calls, 0)
})
