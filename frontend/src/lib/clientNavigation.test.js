import assert from 'node:assert/strict'
import test from 'node:test'
import { shouldIntercept } from './clientNavigation.js'

const origin = 'https://poshaak.example'

function click(overrides = {}) {
  return { button: 0, defaultPrevented: false, ...overrides }
}

function anchor(href, attributes = {}) {
  return {
    href: new URL(href, origin).href,
    getAttribute(name) { return attributes[name] ?? null },
    hasAttribute(name) { return Object.hasOwn(attributes, name) },
  }
}

test('same-origin navigation interception accepts plain in-app links and rejects excluded clicks', () => {
  const cases = [
    ['public in-app path', click(), anchor('/search'), true],
    ['same-origin query and hash', click(), anchor('/listing/one?q=two#details'), true],
    ['non-left click', click({ button: 1 }), anchor('/search'), false],
    ['control modified', click({ ctrlKey: true }), anchor('/search'), false],
    ['meta modified', click({ metaKey: true }), anchor('/search'), false],
    ['shift modified', click({ shiftKey: true }), anchor('/search'), false],
    ['alt modified', click({ altKey: true }), anchor('/search'), false],
    ['already prevented', click({ defaultPrevented: true }), anchor('/search'), false],
    ['external origin', click(), anchor('https://example.org/search'), false],
    ['mail link', click(), anchor('mailto:help@poshaak.example'), false],
    ['telephone link', click(), anchor('tel:+923000000000'), false],
    ['target attribute', click(), anchor('/search', { target: '_blank' }), false],
    ['download attribute', click(), anchor('/search', { download: '' }), false],
    ['external rel token', click(), anchor('/search', { rel: 'nofollow external' }), false],
    ['native-link opt out', click(), anchor('/search', { 'data-native-link': '' }), false],
    ['API root', click(), anchor('/api'), false],
    ['API subpath', click(), anchor('/api/users/me'), false],
  ]
  for (const [label, event, link, expected] of cases) {
    assert.equal(shouldIntercept(event, link, origin), expected, label)
  }
})
