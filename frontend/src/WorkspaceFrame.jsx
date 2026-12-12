import { DEV_FAKES_BANNER } from './lib/api.js'

export function ErrorMessage({ children }) {
  return children ? <p className="workspace-error" role="alert">{children}</p> : null
}

function WorkspaceFrame({ children, as: Element = 'main' }) {
  return (
    <Element className="account-shell listing-workspace">
      {DEV_FAKES_BANNER && <p className="auth-mock-banner" role="status">Development only: DEV_FAKES is enabled. Provider actions may be simulated.</p>}
      {children}
    </Element>
  )
}

export default WorkspaceFrame
