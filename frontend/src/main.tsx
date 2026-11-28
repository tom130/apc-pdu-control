import React from 'react'
import ReactDOM from 'react-dom/client'
import App from './App.tsx'
import { initSentry, sentryRootOptions } from './lib/sentry'
import './index.css'

initSentry()

ReactDOM.createRoot(document.getElementById('root')!, sentryRootOptions()).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
)