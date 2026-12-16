import { store } from '../feed'
import { useFeed } from '../hooks'

export function Logo() {
  return (
    <svg className="logo" viewBox="0 0 24 24" aria-hidden="true">
      <path d="M2 7.5 12 13l10-5.5L12 21z" fill="currentColor" />
      <path d="M12 3l3.2 5.4L12 10.2 8.8 8.4z" fill="currentColor" opacity=".55" />
    </svg>
  )
}

export function Header() {
  useFeed()
  const nav = ['Trade', 'Portfolio', 'Latency', 'Docs']
  const label = store.status === 'live' ? `Live · ${store.source}` : store.status === 'connecting' ? 'Connecting…' : 'Simulated data'
  return (
    <header className="top">
      <a className="brand" href="#" onClick={e => e.preventDefault()}><Logo /><span>blackbird</span><small>paper</small></a>
      <nav>{nav.map((n, i) => <a key={n} href="#" className={i === 0 ? 'on' : ''} onClick={e => e.preventDefault()}>{n}</a>)}</nav>
      <div className="right">
        <span className={`status ${store.status}`} title={store.note || undefined}><i />{label}{store.note && ` · ${store.note}`}</span>
      </div>
    </header>
  )
}
