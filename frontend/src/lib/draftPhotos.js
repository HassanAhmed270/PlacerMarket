import { humanizeError } from './humanizeError.js'

export const DRAFT_PHOTO_SLOTS = Object.freeze([
  Object.freeze({ slot: 'front', label: 'Front (required)', progressLabel: 'Front', required: true }),
  Object.freeze({ slot: 'back', label: 'Back (required)', progressLabel: 'Back', required: true }),
  Object.freeze({ slot: 'other', label: 'Other / detail (required)', progressLabel: 'Detail', required: true }),
  Object.freeze({ slot: 'optional_1', label: 'Optional photo 1', progressLabel: 'Optional photo 1', required: false }),
  Object.freeze({ slot: 'optional_2', label: 'Optional photo 2', progressLabel: 'Optional photo 2', required: false }),
  Object.freeze({ slot: 'optional_3', label: 'Optional photo 3', progressLabel: 'Optional photo 3', required: false }),
])

export function getDraftPhotoStatuses(listing) {
  const photos = Array.isArray(listing?.photos) ? listing.photos : []
  return DRAFT_PHOTO_SLOTS.map((definition) => {
    const photo = photos.find((item) => item?.slot === definition.slot) || null
    const state = !photo ? 'missing'
      : photo.processingState === 'ready' ? 'ready'
        : photo.processingState === 'failed' ? 'failed' : 'processing'
    return {
      ...definition,
      photo,
      imageUrl: typeof photo?.imageUrl === 'string' ? photo.imageUrl : '',
      state,
      ready: state === 'ready',
    }
  })
}

export function draftPhotoStatusLabel(state) {
  if (state === 'ready') return 'Uploaded - Ready'
  if (state === 'failed') return 'Failed - delete the draft and try again'
  if (state === 'processing') return 'Processing…'
  return 'Missing'
}

export function canSubmitDraftForReview(listing) {
  return getDraftPhotoStatuses(listing)
    .filter((photo) => photo.required)
    .every((photo) => photo.ready)
}

function safeUploadMessage(value) {
  if (typeof value !== 'string') return null
  const message = value.trim()
  if (!message || message.length > 180 || !/^[A-Z]/.test(message) || /[\r\n]/.test(message)) return null
  if (/[{}[\]]/.test(message)) return null
  if (/[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}|_id|violates|constraint|undefined|null|ECONN|relation|syntax|SQL|ApiError|TypeError|ReferenceError|SyntaxError|Error:|Failed to fetch|stack trace|\bHTTP\s*\d{3}\b|\bstatus\s+\d{3}\b|\b[1-5]\d{2}\b/i.test(message)) {
    return null
  }
  return /[.!?]$/.test(message) ? message : `${message}.`
}

function isNetworkError(error) {
  return !error?.status && (
    error instanceof TypeError ||
    error?.name === 'TypeError' ||
    (typeof error?.message === 'string' && /failed to fetch|network|timeout/i.test(error.message))
  )
}

export function draftPhotoUploadErrorMessage(error) {
  if (error?.status === 429) {
    return "You have reached today's photo upload limit (20 photos a day). Please try again tomorrow."
  }
  if (isNetworkError(error)) return 'Could not reach the server. Nothing was uploaded.'

  if ([400, 413, 415, 422].includes(error?.status)) {
    const message = safeUploadMessage(error?.payload?.error)
    return message || 'Please check the photo file and try again.'
  }

  const result = humanizeError(error, 'upload')
  return result.message || result.title
}
