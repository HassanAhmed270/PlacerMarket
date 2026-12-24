import { pakistanToday } from './pakistanTime.js'

export function groupSecret(secret) {
  if (typeof secret !== 'string') return ''
  return secret.match(/.{1,4}/g)?.join(' ') || ''
}

export function formatRecoveryCode(code) {
  return groupSecret(code)
}

export function buildRecoveryCodesFile(codes, date) {
  return [
    `Poshaak recovery codes - ${pakistanToday(date)} PKT`,
    'Each code works once and must be kept private.',
    '',
    ...codes,
  ].join('\n')
}
