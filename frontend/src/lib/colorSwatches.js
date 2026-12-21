export const COLOUR_MAP = {
  black: '#202820',
  white: '#ffffff',
  ivory: '#fffff0',
  cream: '#fbfaf6',
  beige: '#d8c3a5',
  red: '#b91c1c',
  maroon: '#7f1d1d',
  pink: '#ec4899',
  blush: '#f3b7b7',
  orange: '#ea580c',
  peach: '#fdba74',
  mustard: '#ca8a04',
  yellow: '#eab308',
  green: '#2f855a',
  olive: '#6b7f2a',
  emerald: '#047857',
  teal: '#0d9488',
  blue: '#2563eb',
  navy: '#172554',
  'sky blue': '#38bdf8',
  purple: '#7e22ce',
  lavender: '#c4b5fd',
  brown: '#78350f',
  grey: '#6b7280',
  gray: '#6b7280',
  gold: '#b58a48',
  silver: '#a8a29e',
  multicolour: null,
  multicolor: null,
}

export function normalizeColourName(name = '') {
  return String(name).trim().toLowerCase().replace(/\s+/g, ' ')
}

export function getColourSwatch(name = '') {
  const normalized = normalizeColourName(name)
  if (normalized === 'multicolour' || normalized === 'multicolor') {
    return { type: 'gradient', background: 'conic-gradient(#b91c1c, #eab308, #047857, #2563eb, #7e22ce, #b91c1c)', letter: '' }
  }
  if (COLOUR_MAP[normalized]) return { type: 'solid', background: COLOUR_MAP[normalized], letter: '' }
  return { type: 'fallback', background: 'var(--color-sand)', letter: normalized ? normalized[0].toUpperCase() : '?' }
}
