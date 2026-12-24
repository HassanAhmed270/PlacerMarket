import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  canSubmitDraftForReview,
  draftPhotoStatusLabel,
  draftPhotoUploadErrorMessage,
  getDraftPhotoStatuses,
} from './draftPhotos.js'

const requiredReady = [
  { slot: 'front', processingState: 'ready', imageUrl: '/front.webp' },
  { slot: 'back', processingState: 'ready' },
  { slot: 'other', processingState: 'ready' },
]

test('FR-74: draft photo slots report missing, processing, failed, and ready states', async (t) => {
  const cases = [
    ['empty', {}, ['missing', 'missing', 'missing', 'missing', 'missing', 'missing']],
    ['partial', { photos: [requiredReady[0]] }, ['ready', 'missing', 'missing', 'missing', 'missing', 'missing']],
    ['processing', { photos: [{ slot: 'front', processingState: 'pending' }] }, ['processing', 'missing', 'missing', 'missing', 'missing', 'missing']],
    ['failed', { photos: [{ slot: 'back', processingState: 'failed' }] }, ['missing', 'failed', 'missing', 'missing', 'missing', 'missing']],
    ['ready', { photos: requiredReady }, ['ready', 'ready', 'ready', 'missing', 'missing', 'missing']],
  ]

  for (const [name, listing, expected] of cases) {
    await t.test(name, () => {
      assert.deepEqual(getDraftPhotoStatuses(listing).map((photo) => photo.state), expected)
    })
  }
})

test('FR-74: only drafts with all three required photos ready can be submitted', () => {
  assert.equal(canSubmitDraftForReview({ photos: [] }), false)
  assert.equal(canSubmitDraftForReview({ photos: requiredReady }), true)
  assert.equal(getDraftPhotoStatuses({ photos: requiredReady })[0].imageUrl, '/front.webp')
  assert.equal(canSubmitDraftForReview({
    photos: [...requiredReady.slice(0, 2), { slot: 'other', processingState: 'processing' }],
  }), false)
})

test('FR-74: draft photo status labels describe ready, processing, failed, and missing photos', () => {
  const cases = [
    ['ready', 'Uploaded - Ready'],
    ['processing', 'Processing…'],
    ['failed', 'Failed - delete the draft and try again'],
    ['missing', 'Missing'],
  ]

  for (const [state, expected] of cases) {
    assert.equal(draftPhotoStatusLabel(state), expected)
  }
})

test('FR-74: photo upload errors map to safe, plain-language messages', async (t) => {
  const cases = [
    ['daily limit', { status: 429, payload: { error: 'Too many requests' } }, "You have reached today's photo upload limit (20 photos a day). Please try again tomorrow."],
    ['400 backend validation', { status: 400, payload: { error: 'Only JPEG and PNG images are accepted' } }, 'Only JPEG and PNG images are accepted.'],
    ['413 too large', { status: 413, payload: { error: 'Request body too large' } }, 'Request body too large.'],
    ['415 wrong type', { status: 415, payload: { error: 'Unsupported media type.' } }, 'Unsupported media type.'],
    ['422 backend validation', { status: 422, payload: { error: 'Image dimensions are not supported.' } }, 'Image dimensions are not supported.'],
    ['network', new TypeError('Failed to fetch'), 'Could not reach the server. Nothing was uploaded.'],
    ['unsafe server payload', { status: 400, payload: { error: '{"error":"SQL syntax error"}' } }, 'Please check the photo file and try again.'],
    ['status code in server payload', { status: 415, payload: { error: 'Upload failed with status 415.' } }, 'Please check the photo file and try again.'],
  ]

  for (const [name, error, expected] of cases) {
    await t.test(name, () => {
      assert.equal(draftPhotoUploadErrorMessage(error), expected)
    })
  }
})
