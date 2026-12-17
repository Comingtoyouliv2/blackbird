import { useEffect, useRef, useState } from 'react'
import { decimals, type Market } from '../markets'
import { feed, markOf, store } from '../feed'
import { fmt, time, useFeed } from '../hooks'

const DEPTH = 10

export function Book({ market, onPrice }: { market: Market; onPrice: (px: number) => void }) {
  useFeed()
  const [tab, setTab] = useState<'book' | 'trades'>('book')
  const groups = [1, 2, 5, 10, 100, 1000].map(g => g * market.tick)
  const [gi, setGi] = useState(0)
  const group = groups[gi]
  useEffect(() => { feed.setGroup(market.symbol, group) }, [market.symbol, group])
  const pd = decimals(market.tick)
  const sd = decimals(market.sizeStep)

  const { asks, bids } = store.grouped(market.symbol, group, DEPTH)
  const cum = (ls: { sz: number }[]) => { let a = 0; return ls.map(l => (a += l.sz)) }
  const askCum = cum(asks), bidCum = cum(bids)
  const max = Math.max(askCum[askCum.length - 1] ?? 0, bidCum[bidCum.length - 1] ?? 0) || 1
  const spread = asks.length && bids.length ? asks[0].px - bids[0].px : NaN
  const trades = store.state(market.symbol).trades
  const book = store.state(market.symbol).book
  const mark = markOf(market.symbol)
  const prev = useRef(mark)
  const dir = mark > prev.current ? 'up' : mark < prev.current ? 'down' : ''
  useEffect(() => { if (mark !== prev.current) prev.current = mark })

  return (
    <section className="panel book">
      <div className="tabs">
        <button className={tab === 'book' ? 'on' : ''} onClick={() => setTab('book')}>Book</button>
        <button className={tab === 'trades' ? 'on' : ''} onClick={() => setTab('trades')}>Trades</button>
        {tab === 'book' && (
          <select aria-label="Price grouping" value={gi} onChange={e => setGi(+e.target.value)}>
            {groups.map((g, i) => <option key={i} value={i}>{fmt(g, pd)}</option>)}
          </select>
        )}
      </div>
      <div className="book-head"><span>Price</span><span>Size ({market.base})</span><span>Total</span></div>
      {tab === 'book' ? (
        <div className="book-body">
          <div className="asks">
            {asks.map((l, i) => ({ l, c: askCum[i] })).reverse().map(({ l, c }) => (
              <button key={l.px} className="row ask" onClick={() => onPrice(l.px)}>
                <i style={{ width: `${(c / max) * 100}%` }} />
                <span>{fmt(l.px, pd)}</span><span>{fmt(l.sz, sd)}</span><span>{fmt(c, sd)}</span>
              </button>
            ))}
          </div>
          <div className="spread">
            <b className={dir}>{mark ? fmt(mark, pd) : '—'}</b>
            <span>Spread {fmt(spread, pd)} · {asks.length ? fmt((spread / asks[0].px) * 100, 3) : '—'}%</span>
          </div>
          <div className="bids">
            {bids.map((l, i) => (
              <button key={l.px} className="row bid" onClick={() => onPrice(l.px)}>
                <i style={{ width: `${(bidCum[i] / max) * 100}%` }} />
                <span>{fmt(l.px, pd)}</span><span>{fmt(l.sz, sd)}</span><span>{fmt(bidCum[i], sd)}</span>
              </button>
            ))}
          </div>
          {!asks.length && <p className="empty">Waiting for order book…</p>}
          {book.time > 0 && <p className="book-time">Book updated {time(book.time)} · {store.source}</p>}
        </div>
      ) : (
        <div className="book-body trades">
          {trades.slice(0, 2 * DEPTH + 1).map(t => (
            <button key={t.id} className={`row ${t.side === 'buy' ? 'bid' : 'ask'}`} onClick={() => onPrice(t.px)}>
              <span>{fmt(t.px, pd)}</span><span>{fmt(t.sz, sd)}</span><span className="dim">{time(t.t)}</span>
            </button>
          ))}
        </div>
      )}
    </section>
  )
}
