import { createContext, useCallback, useContext, useEffect, useMemo, useReducer, useRef } from 'react'
import { humanizeError } from '../lib/humanizeError.js'
import { AUTO_DISMISS_MS, createToast, initialToastState, toastReducer } from '../lib/toastState.js'
import './Toast.css'

const ToastContext = createContext(null)

function actionForHumanizedError(action, context) {
  if (!action) return undefined
  if (action === 'Sign in') return { label: action, href: '/login' }
  if (action === 'See similar') return { label: action, href: '/browse' }
  if (action === 'Request new link') return { label: action, href: '/forgot-password' }
  if (action === 'Try again') return { label: action, onClick: () => window.location.reload() }
  return { label: action }
}

function ToastItem({ toast, dispatch }) {
  const remainingRef = useRef(toast.remainingMs)
  const startedAtRef = useRef(0)
  const timerRef = useRef(null)

  useEffect(() => {
    if (toast.tone === 'error') return undefined
    if (toast.paused) return undefined
    startedAtRef.current = Date.now()
    timerRef.current = window.setTimeout(() => {
      dispatch({ type: 'DISMISS', id: toast.id })
    }, remainingRef.current)
    return () => window.clearTimeout(timerRef.current)
  }, [toast.id, toast.tone, toast.paused, dispatch])

  function pause() {
    if (toast.tone === 'error') return
    if (timerRef.current) {
      window.clearTimeout(timerRef.current)
      timerRef.current = null
      remainingRef.current = Math.max(0, remainingRef.current - (Date.now() - startedAtRef.current))
    }
    dispatch({ type: 'PAUSE', id: toast.id })
  }

  function resume() {
    if (toast.tone === 'error') return
    dispatch({ type: 'RESUME', id: toast.id })
  }

  const role = toast.tone === 'error' ? 'alert' : 'status'
  const icon = { success: 'OK', error: '!', warning: '!', info: 'i' }[toast.tone] || 'i'

  function handleAction() {
    if (typeof toast.action?.onClick === 'function') toast.action.onClick()
  }

  return (
    <article
      className={`toast toast-${toast.tone}`}
      role={role}
      tabIndex={0}
      onMouseEnter={pause}
      onMouseLeave={resume}
      onFocus={pause}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) resume()
      }}
      onKeyDown={(event) => {
        if (event.key === 'Escape') {
          event.stopPropagation()
          dispatch({ type: 'DISMISS', id: toast.id })
        }
      }}
    >
      <span className="toast-icon" aria-hidden="true">{icon}</span>
      <div className="toast-copy">
        <strong className="toast-title">{toast.title}</strong>
        {toast.message && <p className="toast-message">{toast.message}</p>}
        {toast.action && (
          toast.action.href
            ? <a className="toast-action" href={toast.action.href}>{toast.action.label}</a>
            : <button className="toast-action" type="button" onClick={handleAction}>{toast.action.label}</button>
        )}
      </div>
      <button
        className="toast-dismiss"
        type="button"
        aria-label={`Dismiss ${toast.title}`}
        onClick={() => dispatch({ type: 'DISMISS', id: toast.id })}
      >×</button>
    </article>
  )
}

export function ToastProvider({ children }) {
  const [state, dispatch] = useReducer(toastReducer, initialToastState)

  const show = useCallback((tone, title, message = '', options = {}) => {
    const toast = createToast(tone, title, message, options)
    dispatch({ type: 'ADD', toast })
  }, [])

  const value = useMemo(() => ({
    success: (title, message = '', options = {}) => show('success', title, message, options),
    error: (title, message = '', options = {}) => show('error', title, message, options),
    warning: (title, message = '', options = {}) => show('warning', title, message, options),
    info: (title, message = '', options = {}) => show('info', title, message, options),
    fromError: (error, context = '') => {
      const result = humanizeError(error, context)
      dispatch({
        type: 'ADD',
        toast: createToast(result.tone, result.title, result.message || '', {
          action: actionForHumanizedError(result.action, context),
          duration: result.tone === 'error' ? null : AUTO_DISMISS_MS,
        }),
      })
    },
  }), [show])

  return (
    <ToastContext.Provider value={value}>
      {children}
      <section className="toast-viewport" role="region" aria-label="Notifications" aria-live="polite">
        {state.visible.map((toast) => (
          <ToastItem key={toast.id} toast={toast} dispatch={dispatch} />
        ))}
      </section>
    </ToastContext.Provider>
  )
}

export function useToast() {
  const context = useContext(ToastContext)
  if (!context) throw new Error('useToast must be used within ToastProvider')
  return context
}
