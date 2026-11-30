import test from 'node:test'
import path from 'node:path'
import assert from 'node:assert/strict'
import { findDirectDateFormattingOffenders, findOffendersInSource } from '../../scripts/date-format-scanner.js'

test('FR-79g: no frontend source directly formats human-visible dates', () => {
  const srcDir = path.resolve(import.meta.dirname, '..')
  assert.deepEqual(findDirectDateFormattingOffenders(srcDir), [])
})

test('FR-79g: source scanner fixtures use one implementation', () => {
  assert.deepEqual(findOffendersInSource("date.toLocaleString('en-US', { timeZone: 'UTC' });", 'fixture'), ['fixture:1'])
  assert.deepEqual(findOffendersInSource("Number(x).toLocaleString('en-US',\n  { timeZone: 'UTC', hour: 'numeric' })", 'fixture'), ['fixture:1'])
  assert.deepEqual(findOffendersInSource("item.date.toLocaleString('en-US', { dateStyle: 'long' })", 'fixture'), ['fixture:1'])
  assert.deepEqual(findOffendersInSource('new Date().getHours()', 'fixture'), ['fixture:1'])
  assert.deepEqual(findOffendersInSource("Number(x).toLocaleString('en-PK', { maximumFractionDigits: 2 })", 'fixture'), [])
  assert.deepEqual(findOffendersInSource("date.getUTCHours()", 'fixture'), [])
})
