export const HUMAN_ERROR_CODES = {
  auth_required: {
    title: 'Your session ended',
    message: 'Please sign in again to keep going. Nothing was lost.',
    action: 'Sign in',
    tone: 'error',
  },
  invalid_credentials: {
    title: 'Email or password is incorrect',
    tone: 'error',
  },
  rate_limited: {
    title: 'Too many tries',
    message: 'Please wait a minute and try again.',
    tone: 'warning',
  },
  listing_unavailable: {
    title: 'That piece was just sold',
    message: 'Someone bought it a moment ago. Have a look at similar pieces.',
    action: 'See similar',
    tone: 'warning',
  },
  listing_not_found: {
    title: "We couldn't find that",
    tone: 'warning',
  },
  not_allowed: {
    title: "You can't do that here",
    tone: 'error',
  },
  step_up_required: {
    title: 'Confirm with your authenticator',
    message: 'Enter your authenticator code to continue.',
    tone: 'warning',
  },
  email_not_verified: {
    title: 'Verify your email first',
    tone: 'warning',
  },
  seller_not_approved: {
    title: 'Seller approval is pending',
    tone: 'warning',
  },
  delivery_unavailable: {
    title: "We can't deliver there yet",
    message: 'Choose another city.',
    tone: 'warning',
  },
  refund_not_allowed: {
    title: "That refund can't be made",
    message: 'Check the amount and the order status.',
    tone: 'error',
  },
  dispute_window_closed: {
    title: 'The time window has closed',
    tone: 'warning',
  },
  link_expired: {
    title: 'This link has expired',
    message: 'Request a new one.',
    action: 'Request new link',
    tone: 'warning',
  },
  order_not_found: {
    title: "We couldn't find that order",
    tone: 'warning',
  },
  payment_pending: {
    title: 'Payment is already in progress',
    tone: 'info',
  },
  already_exists: {
    title: 'That changed while you were working',
    tone: 'warning',
  },
  busy_try_again: {
    title: "We're busy right now",
    message: 'Try again in a moment.',
    tone: 'warning',
  },
  not_found: {
    title: "We couldn't find that",
    tone: 'warning',
  },
  payments_disabled: {
    title: 'Payments are not open yet',
    tone: 'info',
  },
  upload_rejected: {
    title: "That photo couldn't be used",
    message: 'Use a JPG or PNG under the size limit.',
    tone: 'warning',
  },
  validation_failed: {
    tone: 'warning',
  },
  reservation_expired: {
    title: 'The time window has closed',
    tone: 'warning',
  },
  payment_provider_not_configured: {
    title: 'Payments are not open yet',
    tone: 'info',
  },
  payment_gateway_unavailable: {
    title: "We're busy right now",
    message: 'Try again in a moment.',
    tone: 'warning',
  },
}

const CONTEXT_OVERRIDES = {
  login: {
    invalid_credentials: {
      title: 'Email or password is incorrect',
      message: 'Check both fields and try again.',
      tone: 'error',
    },
  },
  'listing.save': {
    already_exists: {
      title: 'That draft already exists',
      message: 'Review the current draft and try again.',
      tone: 'warning',
    },
  },
  'listing.delete': {
    not_found: {
      title: 'That draft is already gone',
      tone: 'info',
    },
  },
  favorite: {
    already_exists: {
      title: 'Already saved',
      message: 'This piece is already in your favorites.',
      tone: 'info',
    },
  },
  checkout: {
    already_exists: {
      title: 'This order is already in progress',
      message: 'Review the order before trying again.',
      tone: 'warning',
    },
  },
  'order.action': {
    already_exists: {
      title: 'That action was already taken',
      message: 'Refresh the order to see the latest status.',
      tone: 'warning',
    },
  },
  upload: {
    upload_rejected: {
      title: "That photo couldn't be used",
      message: 'Use a JPG or PNG under the size limit.',
      tone: 'warning',
    },
  },
}

function payloadOf(error) {
  return error?.payload && typeof error.payload === 'object' ? error.payload : {}
}

function validServerValidationMessage(message) {
  if (typeof message !== 'string') return null
  const text = message.trim()
  if (!text || text.length > 140) return null
  if (!/^[A-Z]/.test(text)) return null
  if (!/[.!?]$/.test(text)) return null
  const technical = /[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}|Invalid request body|_id|violates|constraint|undefined|null|ECONN|relation|syntax|SQL/i
  if (technical.test(text)) return null
  return text
}

function networkError(error) {
  return !error?.status && (
    error instanceof TypeError ||
    error?.name === 'TypeError' ||
    (typeof error?.message === 'string' && /failed to fetch|network|timeout/i.test(error.message))
  )
}

function copyWithBase(base, overrides = {}) {
  return { ...base, ...overrides, tone: overrides.tone || base.tone || 'error' }
}

export function humanizeError(error, context = '') {
  const payload = payloadOf(error)
  const code = typeof payload.code === 'string' ? payload.code : ''
  const status = Number(error?.status) || 0
  const contextOverrides = CONTEXT_OVERRIDES[context] || {}

  if (code) {
    let base = HUMAN_ERROR_CODES[code]
    if (code === 'already_exists') base = HUMAN_ERROR_CODES.already_exists
    if (code === 'not_found') {
      const entityMap = { listing: 'listing', order: 'order', image: 'image', page: 'page' }
      const entity = entityMap[payload.entity]
      base = entity
        ? { title: `We couldn't find that ${entity}`, tone: 'warning' }
        : HUMAN_ERROR_CODES.not_found
    }
    if (base) {
      const result = copyWithBase(base, contextOverrides[code])
      if (code === 'validation_failed') {
        const serverMessage = validServerValidationMessage(payload.error)
        return {
          title: serverMessage ? 'Please check your details' : 'Please check your details',
          message: serverMessage || 'Please check the highlighted fields and try again.',
          tone: 'warning',
        }
      }
      return result
    }
  }

  if (status === 401) return copyWithBase(HUMAN_ERROR_CODES.auth_required)
  if (status === 403) return copyWithBase(HUMAN_ERROR_CODES.not_allowed)
  if (status === 404) return copyWithBase(HUMAN_ERROR_CODES.not_found)
  if (status === 409) return copyWithBase(HUMAN_ERROR_CODES.already_exists, contextOverrides.already_exists)
  if (status === 429) return copyWithBase(HUMAN_ERROR_CODES.rate_limited)
  if (status === 503) return copyWithBase(HUMAN_ERROR_CODES.busy_try_again)
  if (status === 400 || status === 422) {
    const serverMessage = validServerValidationMessage(payload.error)
    return {
      title: 'Please check your details',
      message: serverMessage || 'Please check the highlighted fields and try again.',
      tone: 'warning',
    }
  }
  if (status >= 500 && status <= 599) {
    return {
      title: 'Something went wrong on our side',
      message: 'Please try again in a moment.',
      tone: 'error',
    }
  }
  if (networkError(error) || /timeout/i.test(String(error?.message || ''))) {
    return {
      title: "We couldn't reach Poshaak",
      message: 'Check your internet connection and try again.',
      action: 'Try again',
      tone: 'warning',
    }
  }
  return {
    title: 'Something went wrong',
    message: 'Please try again in a moment.',
    tone: 'error',
  }
}
