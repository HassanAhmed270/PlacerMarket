import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { blobToDataUrl, isPreviewableImage } from './imageData.js'

function sourceFiles(directory) {
  return fs.readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const filePath = path.join(directory, entry.name)
    if (entry.isDirectory()) return sourceFiles(filePath)
    return /\.(?:js|jsx|ts|tsx)$/.test(entry.name) ? [filePath] : []
  })
}

test('FR-19: image blobs convert to data URLs', async () => {
  const dataUrl = await blobToDataUrl(new Blob(['tiny image'], { type: 'image/png' }))
  assert.match(dataUrl, /^data:image\/png;base64,/)
})

test('FR-19: only image files smaller than 12 MB get previews', () => {
  const limit = 12 * 1024 * 1024
  assert.equal(isPreviewableImage({ type: 'image/jpeg', size: limit - 1 }), true)
  assert.equal(isPreviewableImage({ type: 'image/jpeg', size: limit }), false)
  assert.equal(isPreviewableImage({ type: 'application/pdf', size: 12 }), false)
})

test('FR-19: object URLs are not used by image sources', () => {
  const srcDirectory = path.resolve(import.meta.dirname, '..')
  const objectUrlCall = ['URL.create', 'ObjectURL'].join('')
  const files = sourceFiles(srcDirectory)
  const occurrences = files.flatMap((filePath) => {
    return fs.readFileSync(filePath, 'utf8').includes(objectUrlCall) ? [path.basename(filePath)] : []
  })
  const imageSources = files.flatMap((filePath) => {
    const source = fs.readFileSync(filePath, 'utf8')
    return /<img\b[^>]*\bsrc\s*=\s*\{[^}]*objectUrl/gs.test(source) ? [path.basename(filePath)] : []
  })

  assert.deepEqual(occurrences, [
    'AdminSellerPayoutDetail.jsx',
    'AdminSellerPayouts.jsx',
    'AuthenticatorSetup.jsx',
    'SellerDashboard.jsx',
    'SellerOrderPage.jsx',
  ])
  assert.deepEqual(imageSources, [])
})
