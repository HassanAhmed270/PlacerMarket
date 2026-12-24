function normalizeText(value) {
  return typeof value === 'string' ? value.trim() : ''
}

export function normalizeAuthenticatorCode(value) {
  return typeof value === 'string' ? value.trim().toUpperCase().replace(/[\s-]/g, '') : ''
}

export function isValidAuthenticatorCode(value) {
  return /^\d{6}$/.test(value) || /^[A-F0-9]{24}$/.test(value)
}

function normalizeIban(value) {
  return normalizeText(value).toUpperCase().replace(/[\s-]/g, '')
}

function isValidPakistaniIban(value) {
  if (!/^PK\d{2}[A-Z]{4}\d{16}$/.test(value)) return false

  let remainder = 0
  for (const character of value.slice(4) + value.slice(0, 4)) {
    const digits = character >= 'A' && character <= 'Z'
      ? String(character.charCodeAt(0) - 55)
      : character
    for (const digit of digits) remainder = (remainder * 10 + Number(digit)) % 97
  }
  return remainder === 1
}

export function validatePayoutForm(form) {
  const errors = {}
  const method = form.method
  const code = normalizeAuthenticatorCode(form.authenticatorCode)
  if (!isValidAuthenticatorCode(code)) {
    errors.authenticatorCode = 'Enter a six-digit authenticator code or a 24-character recovery code.'
  }

  if (method === 'bank') {
    const bankName = normalizeText(form.bankName)
    const accountTitle = normalizeText(form.accountTitle)
    const rawIban = normalizeText(form.iban)
    const iban = normalizeIban(rawIban)
    if (!bankName || bankName.length > 120) errors.bankName = 'Bank name is required and must be at most 120 characters.'
    if (!accountTitle || accountTitle.length > 120) errors.accountTitle = 'Account title is required and must be at most 120 characters.'
    if (!rawIban || rawIban.length > 34) errors.iban = 'IBAN is required and must be at most 34 characters.'
    else if (!isValidPakistaniIban(iban)) errors.iban = 'IBAN must be a valid Pakistani IBAN.'

    return {
      errors,
      input: { method, bankName, accountTitle, iban },
      valid: Object.keys(errors).length === 0,
    }
  }

  if (method === 'easypaisa' || method === 'jazzcash') {
    const rawWalletNumber = normalizeText(form.walletNumber)
    const walletNumber = rawWalletNumber.replace(/[\s-]/g, '')
    const accountHolderName = normalizeText(form.accountHolderName)
    if (!rawWalletNumber || rawWalletNumber.length > 16) {
      errors.walletNumber = 'Wallet number is required and must be at most 16 characters.'
    } else if (!/^(?:03\d{9}|923\d{9})$/.test(walletNumber)) {
      errors.walletNumber = 'Wallet number must be a valid Pakistan mobile number.'
    }
    if (!accountHolderName || accountHolderName.length > 120) {
      errors.accountHolderName = 'Account-holder name is required and must be at most 120 characters.'
    }

    return {
      errors,
      input: { method, walletNumber, accountHolderName },
      valid: Object.keys(errors).length === 0,
    }
  }

  errors.method = 'Payout method must be bank, easypaisa, or jazzcash.'
  return { errors, input: { method }, valid: false }
}

function fieldsForValidationMessage(message) {
  const fields = []
  if (/\bmethod\b/i.test(message)) fields.push('method')
  if (/\b(bank name|bankName)\b/i.test(message)) fields.push('bankName')
  if (/\b(account title|accountTitle)\b/i.test(message)) fields.push('accountTitle')
  if (/\b(iban)\b/i.test(message)) fields.push('iban')
  if (/\b(wallet number|walletNumber)\b/i.test(message)) fields.push('walletNumber')
  if (/\b(account-holder name|account holder name|accountHolderName)\b/i.test(message)) fields.push('accountHolderName')
  if (/\b(authenticator code|code)\b/i.test(message)) fields.push('authenticatorCode')
  return fields
}

function retryAfterSeconds(header, now) {
  if (typeof header !== 'string' || !header.trim()) return null
  const value = header.trim()
  if (/^\d+$/.test(value)) return Number(value)
  const retryAt = Date.parse(value)
  return Number.isFinite(retryAt) ? Math.max(0, Math.ceil((retryAt - now) / 1000)) : null
}

function rateLimitMessage(seconds) {
  if (seconds === null) return 'Too many attempts. Please wait about 15 minutes before trying again.'
  const minutes = Math.ceil(seconds / 60)
  return `Too many attempts. Please try again in ${minutes} minute${minutes === 1 ? '' : 's'}.`
}

export function payoutFailure(error, phase, now = Date.now()) {
  const status = error?.status
  if (status === 429) {
    const seconds = retryAfterSeconds(error.retryAfter, now)
    const retryAt = now + (seconds === null ? 15 * 60 : seconds) * 1000
    return { message: rateLimitMessage(seconds), retryAt, fields: [] }
  }

  if (phase === 'step-up' && status === 403) {
    return {
      message: 'That code was not accepted. Codes work once and change every 30 seconds — wait for the next code and try again. Authenticator codes change every 30 seconds; recovery codes work only once.',
      fields: [],
    }
  }
  if (phase === 'save' && status === 403) {
    return { message: 'Your approval expired. Enter a new code and save again.', fields: [] }
  }
  if (phase === 'save' && status === 400) {
    const payloadMessage = error?.payload?.error
    const isPlainMessage = typeof payloadMessage === 'string'
      && payloadMessage.trim()
      && payloadMessage.trimStart()[0] !== '{'
      && payloadMessage.trimStart()[0] !== '['
    const message = isPlainMessage ? payloadMessage.trim() : 'Please check the payout details and try again.'
    return { message, fields: fieldsForValidationMessage(message) }
  }
  if (error instanceof TypeError) {
    return { message: 'Could not reach the server. Nothing was saved.', fields: [] }
  }
  return { message: 'Could not save payout details. Please try again.', fields: [] }
}
