import test from 'node:test'
import assert from 'node:assert/strict'
import { getColourSwatch, normalizeColourName } from './colorSwatches.js'

test('FR-22: colour swatches normalize known Pakistani-fashion names', () => {
  assert.equal(normalizeColourName('  SKY   BLUE  '), 'sky blue')
  assert.equal(getColourSwatch('Black').background, '#202820')
  assert.equal(getColourSwatch('Ivory').background, '#fffff0')
  assert.equal(getColourSwatch('gray').background, '#6b7280')
})

test('FR-22: unknown and multicolour swatches have safe fallbacks', () => {
  const unknown = getColourSwatch('Turquoise')
  assert.equal(unknown.type, 'fallback')
  assert.equal(unknown.letter, 'T')
  assert.equal(getColourSwatch('A name with no swatch').letter, 'A')
  const multi = getColourSwatch('multicolour')
  assert.equal(multi.type, 'gradient')
  assert.match(multi.background, /conic-gradient/)
})
