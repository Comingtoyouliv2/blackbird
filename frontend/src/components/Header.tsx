import { store } from '../feed'
import { useFeed } from '../hooks'

export function Logo() {
  return (
    <svg className="logo" viewBox="0 0 32 32" aria-hidden="true">
      <path d="M3 19c5-1 8-4 10-9l3 5 4-7c1 4 4 6 9 6-4 2-7 1-9 0l-3 6-3-4c-3 3-7 4-11 3z" fill="currentColor" />
      <circle cx="21.2" cy="11.6" r="1" fill="var(--accent)" />
    </svg>
  )
}

export function Header() {
  useFeed()
  const nav = ['Trade', 'Portfolio', 'Latency lab', 'Docs']
  const label = store.status === 'live' ? `Live · ${store.source}` : store.status === 'connecting' ? 'Connecting…' : 'Simulated data'
  return (
    <header className="top">
      <a className="brand" href="#" onClick={e => e.preventDefault()}><Logo /><span>blackbird</span></a>
      <nav>{nav.map((n, i) => <a key={n} href="#" className={i === 0 ? 'on' : ''} onClick={e => e.preventDefault()}>{n}</a>)}</nav>
      <div className="right">
        <span className={`status ${store.status}`} title={store.note || undefined}><i />{label}{store.note && ` · ${store.note}`}</span>
        <span className="paper">Paper trading</span>
      </div>
    </header>
  )
}
