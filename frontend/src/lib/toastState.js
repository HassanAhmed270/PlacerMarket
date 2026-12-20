export const MAX_VISIBLE_TOASTS = 3
export const AUTO_DISMISS_MS = 5000

export const initialToastState = {
  visible: [],
  queue: [],
}

let nextToastId = 1

export function createToast(tone, title, message = '', options = {}) {
  return {
    id: options.id || `toast-${nextToastId++}`,
    tone,
    title,
    message,
    action: options.action,
    duration: tone === 'error' ? null : Number(options.duration) || AUTO_DISMISS_MS,
    paused: false,
    remainingMs: tone === 'error' ? null : Number(options.duration) || AUTO_DISMISS_MS,
  }
}

export function isIdenticalToast(left, right) {
  if (!left || !right) return false
  return left.tone === right.tone &&
    left.title === right.title &&
    left.message === right.message &&
    left.action?.label === right.action?.label &&
    left.action?.href === right.action?.href
}

export function toastReducer(state = initialToastState, action = {}) {
  switch (action.type) {
    case 'ADD': {
      const nextToast = action.toast
      if (!nextToast) return state
      const visibleLast = state.visible[state.visible.length - 1]
      if (isIdenticalToast(visibleLast, nextToast)) {
        return {
          ...state,
          visible: [
            ...state.visible.slice(0, -1),
            { ...visibleLast, remainingMs: nextToast.remainingMs, paused: false },
          ],
        }
      }

      let visible = [...state.visible]
      let queue = [...state.queue]
      visible.push(nextToast)
      while (visible.length > MAX_VISIBLE_TOASTS) {
        const oldestNonError = visible.findIndex((item) => item.tone !== 'error')
        if (oldestNonError >= 0) {
          queue.push(visible[oldestNonError])
          visible.splice(oldestNonError, 1)
        } else {
          queue.push(visible.shift())
        }
      }
      return { visible, queue }
    }
    case 'DISMISS': {
      const visible = state.visible.filter((item) => item.id !== action.id)
      const queue = [...state.queue]
      if (visible.length < MAX_VISIBLE_TOASTS && queue.length) {
        visible.push(queue.shift())
      }
      return { visible, queue }
    }
    case 'PAUSE':
      return {
        ...state,
        visible: state.visible.map((item) => item.id === action.id ? { ...item, paused: true } : item),
      }
    case 'RESUME':
      return {
        ...state,
        visible: state.visible.map((item) => item.id === action.id ? { ...item, paused: false } : item),
      }
    case 'SET_REMAINING':
      return {
        ...state,
        visible: state.visible.map((item) => item.id === action.id ? { ...item, remainingMs: action.remainingMs } : item),
      }
    default:
      return state
  }
}

export function addToast(state, toast) {
  return toastReducer(state, { type: 'ADD', toast })
}

export function dismissToast(state, id) {
  return toastReducer(state, { type: 'DISMISS', id })
}

export function pauseToast(state, id) {
  return toastReducer(state, { type: 'PAUSE', id })
}

export function resumeToast(state, id) {
  return toastReducer(state, { type: 'RESUME', id })
}
