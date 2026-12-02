import test from 'node:test'
import assert from 'node:assert/strict'
import viteConfig from '../vite.config.js'

test('FR-81d: production HTML preloads the emitted subset font assets', async () => {
  const config = await viteConfig({ command: 'build', mode: 'production' })
  const plugin = config.plugins.find(({ name }) => name === 'critical-font-preload')
  assert.ok(plugin, 'critical font preload plugin must be configured')

  const bundle = {
    'index.html': {
      type: 'asset',
      fileName: 'index.html',
      source: '<!doctype html><html><head></head><body></body></html>',
    },
    'dm-sans.woff2': {
      type: 'asset',
      fileName: 'assets/dm-sans-latin-wght-normal-A1b2c3.woff2',
      source: new Uint8Array(),
    },
    'playfair.woff2': {
      type: 'asset',
      fileName: 'assets/playfair-display-latin-wght-normal-D4e5f6.woff2',
      source: new Uint8Array(),
    },
  }

  plugin.generateBundle({}, bundle)

  assert.match(bundle['index.html'].source, /<link rel="preload" href="\/assets\/dm-sans-latin-wght-normal-A1b2c3\.woff2" as="font" type="font\/woff2" crossorigin>/)
  assert.match(bundle['index.html'].source, /<link rel="preload" href="\/assets\/playfair-display-latin-wght-normal-D4e5f6\.woff2" as="font" type="font\/woff2" crossorigin>/)
})
