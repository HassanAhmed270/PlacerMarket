import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.jsx'
import { GlobalLinkInterceptor } from './GlobalLinkInterceptor.jsx'
import { RoutePreloader } from './RoutePreloader.jsx'
import { createWebVitalsReporter } from './lib/webVitals.js'
import { ToastProvider } from './components/Toast.jsx'

createWebVitalsReporter().start()

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <ToastProvider>
      <GlobalLinkInterceptor />
      <RoutePreloader />
      <App />
    </ToastProvider>
  </StrictMode>,
)
