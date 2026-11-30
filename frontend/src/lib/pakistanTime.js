export const PAKISTAN_TIME_ZONE = 'Asia/Karachi'
export const PKT_LABEL = 'PKT'
export const PAKISTAN_UTC_OFFSET = '+05:00'

function dateFromValue(value) {
  if (value === null || value === undefined || value === '') return null
  const date = value instanceof Date ? value : new Date(value)
  return Number.isFinite(date.getTime()) ? date : null
}

export function formatPakistanDateTime(value) {
  const date = dateFromValue(value)
  if (!date) return '—'
  try {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone: PAKISTAN_TIME_ZONE,
      day: 'numeric',
      month: 'short',
      year: 'numeric',
      hour: 'numeric',
      minute: '2-digit',
      hourCycle: 'h12',
    }).formatToParts(date)
    const byType = Object.fromEntries(parts.map((part) => [part.type, part.value]))
    for (const type of ['day', 'month', 'year', 'hour', 'minute', 'dayPeriod']) {
      if (!byType[type]) return '—'
    }
    return `${byType.day} ${byType.month} ${byType.year}, ${byType.hour}:${byType.minute} ${byType.dayPeriod.toUpperCase()} ${PKT_LABEL}`
  } catch {
    return '—'
  }
}

export function formatPakistanDate(value) {
  const date = dateFromValue(value)
  if (!date) return '—'
  try {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone: PAKISTAN_TIME_ZONE,
      day: 'numeric',
      month: 'short',
      year: 'numeric',
    }).formatToParts(date)
    const byType = Object.fromEntries(parts.map((part) => [part.type, part.value]))
    for (const type of ['day', 'month', 'year']) {
      if (!byType[type]) return '—'
    }
    return `${byType.day} ${byType.month} ${byType.year}`
  } catch {
    return '—'
  }
}

export function pakistanToday(now = new Date()) {
  const date = now instanceof Date ? now : new Date(now)
  if (!Number.isFinite(date.getTime())) return ''
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: PAKISTAN_TIME_ZONE,
    day: 'numeric',
    month: 'numeric',
    year: 'numeric',
  }).formatToParts(date)
  const byType = Object.fromEntries(parts.map((part) => [part.type, part.value]))
  if (!byType.day || !byType.month || !byType.year) return ''
  return `${byType.year.padStart(4, '0')}-${byType.month.padStart(2, '0')}-${byType.day.padStart(2, '0')}`
}

export function pakistanDateTimeInputToIso(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value)) return ''
  const [year, month, day, hour, minute] = value.split(/[-T:]/).map(Number)
  const date = new Date(Date.UTC(year, month - 1, day, hour, minute))
  if (
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== month - 1 ||
    date.getUTCDate() !== day ||
    date.getUTCHours() !== hour ||
    date.getUTCMinutes() !== minute
  ) return ''
  return `${value}:00${PAKISTAN_UTC_OFFSET}`
}
