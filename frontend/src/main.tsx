import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App'

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)

// Label table cells with their column header so tables can stack on phones.
new MutationObserver(() => {
  for (const c of document.querySelectorAll<HTMLTableCellElement>('.stack td:not([data-l])')) {
    c.dataset.l = c.closest('table')?.rows[0]?.cells[c.cellIndex]?.textContent ?? ''
  }
}).observe(document.body, { childList: true, subtree: true })
