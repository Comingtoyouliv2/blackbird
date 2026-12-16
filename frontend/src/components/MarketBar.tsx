import { useEffect, useRef, useState } from 'react'
import { decimals, MARKETS, type Market } from '../markets'
import { markOf, store } from '../feed'
import { pct } from '../gateway/latency'
import { compact, fmt, ms, signed, useFeed } from '../hooks'

function useCountdown() {
  const [now, setNow] = useState(Date.now())
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(t) }, [])
  const left = 3600 - (Math.floor(now / 1000) % 3600)
  return `${String(Math.floor(left / 60)).padStart(2, '0')}:${String(left % 60).padStart(2, '0')}`
}

export function MarketBar({ market, onSelect }: { market: Market; onSelect: (sym: string) => void }) {
  useFeed()
  const [open, setOpen] = useState(false)
  const [q, setQ] = useState('')
  const ref = useRef<HTMLDivElement>(null)
  const cd = useCountdown()
  const t = store.state(market.symbol).ticker
  const mark = markOf(market.symbol)
  const pd = decimals(market.tick)
  const ch = t.prevDay ? mark - t.prevDay : NaN

  const prev = useRef(mark)
  const dir = mark > prev.current ? 'up' : mark < prev.current ? 'down' : ''
  useEffect(() => { prev.current = mark })

  useEffect(() => {
    const close = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false) }
    document.addEventListener('mousedown', close)
    return () => document.removeEventListener('mousedown', close)
  }, [])

  const list = MARKETS.filter(m => (m.symbol + m.name).toLowerCase().includes(q.toLowerCase()))
  const lag = pct(store.feedLag, 50)

  return (
    <section className="panel marketbar">
      <div className="picker" ref={ref}>
        <button className="pick" onClick={() => setOpen(o => !o)} aria-expanded={open}>
          <span className="coin">{market.base.slice(0, 1)}</span>
          <b>{market.symbol}</b>
          <span className="tag">{market.maxLev}×</span>
          <svg width="10" height="10" viewBox="0 0 10 10"><path d="M1 3l4 4 4-4" stroke="currentColor" fill="none" strokeWidth="1.5" /></svg>
        </button>
        {open && (
          <div className="menu">
            <input autoFocus placeholder="Search markets" value={q} onChange={e => setQ(e.target.value)} />
            <table>
              <thead><tr><th>Market</th><th>Mark</th><th>24h</th><th>Volume</th></tr></thead>
              <tbody>
                {list.map(m => {
                  const s = store.state(m.symbol).ticker, mk = markOf(m.symbol), c = s.prevDay ? (mk / s.prevDay - 1) * 100 : NaN
                  return (
                    <tr key={m.symbol} onClick={() => { onSelect(m.symbol); setOpen(false); setQ('') }} className={m === market ? 'on' : ''}>
                      <td><b>{m.symbol}</b> <span className="dim">{m.name}</span></td>
                      <td>{mk ? fmt(mk, decimals(m.tick)) : '—'}</td>
                      <td className={c >= 0 ? 'up' : 'down'}>{Number.isFinite(c) ? signed(c) + '%' : '—'}</td>
                      <td>{compact(s.vol24)}</td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
      <div className={`last ${dir}`}>{mark ? fmt(mark, pd) : '—'}</div>
      <dl>
        <div><dt>Oracle</dt><dd>{t.oracle ? fmt(t.oracle, pd) : '—'}</dd></div>
        <div><dt>24h change</dt><dd className={ch >= 0 ? 'up' : 'down'}>{Number.isFinite(ch) ? `${signed(ch, pd)} / ${signed((ch / t.prevDay) * 100)}%` : '—'}</dd></div>
        <div><dt>24h volume</dt><dd>{compact(t.vol24)}</dd></div>
        <div><dt>Open interest</dt><dd>{compact(t.oi)}</dd></div>
        <div><dt>Funding / countdown</dt><dd><span className={t.funding >= 0 ? 'up' : 'down'}>{(t.funding * 100).toFixed(4)}%</span> {cd}</dd></div>
        <div title="Median of (time received − exchange trade time) over recent trades. Includes network delay and local clock offset."><dt>Feed lag (p50)</dt><dd>{ms(lag)}</dd></div>
      </dl>
    </section>
  )
}
