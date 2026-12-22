import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'

test('FR-22: mobile search sheet source contract includes dialog and Escape behaviour', async () => {
  const source = await readFile(new URL('../SearchPage.jsx', import.meta.url), 'utf8')
  assert.match(source, /role="dialog"/)
  assert.match(source, /aria-modal="true"/)
  assert.match(source, /event\.key === 'Escape'/)
  assert.match(source, /document\.body\.style\.overflow/)
  assert.match(source, /Show results/)
  assert.doesNotMatch(source, /setTimeout\(\(\) => applySearch/)
  assert.equal((source.match(/applySearch\('', \{ sort: event\.target\.value \}\)/g) || []).length, 2)
  assert.doesNotMatch(source, /<button[^>]*>Apply search &amp; filters<\/button>/)
})
