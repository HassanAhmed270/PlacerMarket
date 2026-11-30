import fs from 'node:fs'
import path from 'node:path'

export function findDirectDateFormattingOffenders(rootDir) {
  const offenders = []
  function walk(directory) {
    for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
      const absolute = path.join(directory, entry.name)
      if (entry.isDirectory()) {
        if (!['node_modules', 'dist', 'test'].includes(entry.name)) walk(absolute)
      } else if (entry.name.endsWith('.js') || entry.name.endsWith('.jsx')) {
        if (entry.name.endsWith('.test.js') || entry.name.endsWith('.test.jsx')) continue
        if (absolute.endsWith(path.join('src', 'lib', 'pakistanTime.js'))) continue
        const source = fs.readFileSync(absolute, 'utf8')
        findOffendersInSource(source, path.relative(rootDir, absolute)).forEach((line) => offenders.push(line))
      }
    }
  }
  walk(rootDir)
  return offenders
}

export function findOffendersInSource(source, label) {
  const offenders = []
  const lines = source.split(/\r?\n/)
  const unambiguous = /toLocaleDateString|toLocaleTimeString|Intl\.DateTimeFormat|toDateString|toTimeString|toUTCString/
  const localGetters = /\.(?:getFullYear|getMonth|getDate|getDay|getHours|getMinutes|getSeconds|getMilliseconds|getTimezoneOffset)\s*\(/
  const localConstructor = /\bnew\s+Date\s*\(\s*(?!Date\.UTC\b)[^,\n]+,\s*[^,\n]+,\s*[^)\n]+/
  lines.forEach((line, index) => {
    if (unambiguous.test(line) || localGetters.test(line) || localConstructor.test(line)) {
      offenders.push(`${label}:${index + 1}`)
    }
  })

  for (let index = 0; index < source.length;) {
    const call = source.indexOf('.toLocaleString(', index)
    if (call < 0) break
    const open = source.indexOf('(', call)
    let depth = 0
    let close = -1
    for (let cursor = open; cursor < source.length; cursor += 1) {
      if (source[cursor] === '(') depth += 1
      if (source[cursor] === ')') {
        depth -= 1
        if (depth === 0) {
          close = cursor
          break
        }
      }
    }
    if (close < 0) break
    const argumentText = source.slice(open + 1, close)
    const beforeCall = source.slice(Math.max(0, call - 100), call)
    const numericReceiver = /(?:^|[^A-Za-z0-9_$])Number\([^)]*\)$/.test(beforeCall.trim())
    const prohibited = /\b(?:timeZone|dateStyle|timeStyle|hour|minute|month|weekday|year|day|era|timeZoneName)\b\s*:/i.test(argumentText)
    if (!numericReceiver || prohibited) {
      const lineNumber = source.slice(0, call).split(/\r?\n/).length
      offenders.push(`${label}:${lineNumber}`)
    }
    index = close + 1
  }
  return [...new Set(offenders)].sort((a, b) => a.localeCompare(b))
}
