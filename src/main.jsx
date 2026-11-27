import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import './styles/variables.css'
import App from './App.jsx'
import { waitForPrintContent } from './services/print-content.js'

// The packaged main process invokes this after the print document finishes loading.
window.antrianPrint = { waitForContent: waitForPrintContent }

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
