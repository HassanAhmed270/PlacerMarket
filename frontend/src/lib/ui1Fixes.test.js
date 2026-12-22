import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'

test('UI1: phone header and bottom tabs have the review fixes', async () => {
  const [layout, css, homeCss] = await Promise.all([
    readFile(new URL('../SiteLayout.jsx', import.meta.url), 'utf8'),
    readFile(new URL('../App.css', import.meta.url), 'utf8'),
    readFile(new URL('../HomePage.css', import.meta.url), 'utf8'),
  ])
  assert.match(layout, /mobileSearchRef\.current\?\.focus/)
  assert.match(layout, /mobileSearchButtonRef\.current\?\.focus/)
  assert.match(layout, /aria-current=/)
  assert.match(css, /grid-auto-flow: column/)
  assert.match(css, /grid-auto-columns: 1fr/)
  assert.match(css, /bottom-tab-bar a\[aria-current="page"\]::after/)
  assert.match(homeCss, /scroll-snap-type: x proximity/)
  assert.match(homeCss, /min-height: 44px/)
})
