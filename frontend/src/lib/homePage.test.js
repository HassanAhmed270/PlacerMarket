import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'

test('FR-81d: Home source contract has search, real-photo hero, and honest trust copy', async () => {
  const source = await readFile(new URL('../HomePage.jsx', import.meta.url), 'utf8')
  assert.match(source, /name="q"/)
  assert.match(source, /Well-made pieces, ready for a/)
  assert.match(source, /second life/)
  assert.match(source, /Every seller is approved/)
  assert.match(source, /Payment is held until you receive your order/)
  assert.match(source, /Problem\? You can open a dispute/)
  assert.match(source, /We couldn't load listings\. Try again\./)
  assert.match(source, /toast\.fromError\(cause, 'browse'\)/)
  assert.doesNotMatch(source, /hero-art|art-orbit|art-spark/)
})
