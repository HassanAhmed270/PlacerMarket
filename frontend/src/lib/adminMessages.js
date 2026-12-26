export function validateAdminMessageDraft({ type, recipientId, audience, category, subject, body, orderId = '' }) {
  if (!['direct', 'announcement'].includes(type)) return 'Choose a message type.'
  if (!['service', 'promotion'].includes(category)) return 'Choose a message category.'
  if (typeof subject !== 'string' || !subject.trim() || Array.from(subject.trim()).length > 120) {
    return 'Subject must contain 1 to 120 characters.'
  }
  if (typeof body !== 'string' || !body.trim() || Array.from(body).length > 2000) {
    return 'Message must contain 1 to 2000 characters.'
  }
  if (type === 'direct' && !recipientId) return 'Choose a recipient.'
  if (type === 'announcement' && !['all_sellers', 'all_buyers', 'all_users'].includes(audience)) {
    return 'Choose an announcement audience.'
  }
  if (orderId && !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(orderId)) {
    return 'Enter a valid order reference.'
  }
  return ''
}

export function limitAdminMessageText(value, maxLength) {
  return Array.from(value).slice(0, maxLength).join('')
}

export function messageOrderLabel(orderId) {
  if (typeof orderId !== 'string' || !orderId.trim()) return 'Order reference unavailable'
  return `Order #${orderId.trim().slice(0, 8).toUpperCase()}`
}
