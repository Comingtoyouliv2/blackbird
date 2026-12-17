import { useEffect, useState } from 'react'
import { decimals, type Market } from '../markets'
import { markOf, store, type Side } from '../feed'
import { account, mmr, TAKER, MAKER } from '../account'
import { gatewayNow, submit as send } from '../gateway/orderPath'
import type { OrderType, Tif } from '../gateway/types'
import { compact, fmt, signed, useAccount, useFeed, useLatency } from '../hooks'
import { showTab } from './AccountTables'

const TYPES: [OrderType, string][] = [['market', 'Market'], ['limit', 'Limit'], ['stop_market', 'Stop market'], ['stop_limit', 'Stop limit']]
const TIFS: [Tif, string][] = [['GTC', 'GTC'], ['IOC', 'IOC'], ['ALO', 'Post only']]

export function OrderForm({ market, pick, onToast }: { market: Market; pick: { px: number } | null; onToast: (msg: string, ok: boolean) => void }) {
  useFeed(); useAccount(); useLatency()
  const sym = market.symbol
  const [busy, setBusy] = useState(false)
  const [side, setSide] = useState<Side>('buy')
  const [type, setType] = useState<OrderType>('market')
  const [px, setPx] = useState('')
  const [trigger, setTrigger] = useState('')
  const [size, setSize] = useState('')
  // Size and order value are linked: type either one and the other follows the price.
  const [usd, setUsd] = useState('')
  const [unit, setUnit] = useState<'base' | 'usd'>('base') // which field was typed last
  const [pct, setPct] = useState(0)
  const [reduceOnly, setReduceOnly] = useState(false)
  const [tif, setTif] = useState<Tif>('GTC')
  const [tpsl, setTpsl] = useState(false)
  const [tp, setTp] = useState('')
  const [sl, setSl] = useState('')
  const [levOpen, setLevOpen] = useState(false)
  const pd = decimals(market.tick)
  const sd = decimals(market.sizeStep)
  const mark = markOf(sym)
  const { lev, mode } = account.setting(sym)

  useEffect(() => { setPx(mark ? mark.toFixed(pd) : ''); setTrigger(''); setSize(''); setUsd(''); setPct(0); setTp(''); setSl('') }, [sym]) // eslint-disable-line
  useEffect(() => { if (mark && !px) setPx(mark.toFixed(pd)) }, [mark > 0]) // eslint-disable-line
  useEffect(() => { if (pick) { if (type === 'market' || type === 'stop_market') setType('limit'); setPx(pick.px.toFixed(pd)) } }, [pick]) // eslint-disable-line

  const hasPx = type === 'limit' || type === 'stop_limit'
  const hasTrig = type === 'stop_market' || type === 'stop_limit'
  const execPx = hasPx ? parseFloat(px) || 0 : hasTrig ? parseFloat(trigger) || 0 : mark
  const avail = account.available()
  const pos = account.position(sym)
  const reducible = pos && pos.side !== side ? pos.size : 0
  // Leave room for the taker fee and the price moving before the order arrives.
  const maxSize = reduceOnly ? reducible : execPx > 0 ? (avail * 0.995) / (execPx * (1 / lev + TAKER)) + reducible : 0
  const sz = unit === 'usd' ? (execPx > 0 ? Math.floor((parseFloat(usd) || 0) / execPx / market.sizeStep + 1e-9) * market.sizeStep : 0) : parseFloat(size) || 0
  const notional = sz * execPx
  const margin = reduceOnly ? 0 : (Math.max(0, sz - reducible) * execPx) / lev
  const d = side === 'buy' ? 1 : -1
  // Isolated: margin + (L − entry)·size·d = L·size·mmr, with margin = entry·size/lev
  const liq = mode === 'isolated' ? (execPx / lev - execPx * d) / (mmr(sym) - d) : NaN
  const fee = notional * (type === 'market' || type === 'stop_market' ? TAKER : tif === 'ALO' ? MAKER : TAKER)

  const onPct = (v: number) => {
    setPct(v)
    setUnit('base')
    if (!v) return setSize('')
    const base = Math.floor((maxSize * v) / 100 / market.sizeStep) * market.sizeStep
    setSize(base.toFixed(sd))
  }

  const changeSetting = (s: { lev?: number; mode?: 'cross' | 'isolated' }) => {
    const err = account.setSetting(sym, s)
    if (err) onToast(err, false)
  }

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (busy) return
    setBusy(true)
    const r = await send({
      sym, side, type, size: sz, lev, mode, reduceOnly, tif: type === 'limit' ? tif : 'GTC',
      px: hasPx ? parseFloat(px) : undefined,
      trigger: hasTrig ? parseFloat(trigger) : undefined,
      tp: tpsl && !reduceOnly && parseFloat(tp) > 0 ? parseFloat(tp) : undefined,
      sl: tpsl && !reduceOnly && parseFloat(sl) > 0 ? parseFloat(sl) : undefined,
    })
    setBusy(false)
    if (!r.ok) return onToast(r.msg, false)
    const resting = r.msg.startsWith('Resting') || r.msg.startsWith('Stop')
    onToast(resting
      ? `Order placed, not filled yet: it waits on the book until the price reaches ${fmt(parseFloat(hasTrig ? trigger : px), pd)}. See Open orders.`
      : `${r.msg}: ${side === 'buy' ? 'bought' : 'sold'} ${fmt(sz, sd)} ${market.base}. See Positions.`, true)
    showTab(resting ? 'orders' : 'positions')
    setSize(''); setUsd(''); setPct(0); setTp(''); setSl('')
  }

  return (
    <section className="panel order">
      <div className="seg">
        <div className="modes">
          {(['cross', 'isolated'] as const).map(m => (
            <button key={m} type="button" className={mode === m ? 'on' : ''} onClick={() => changeSetting({ mode: m })}>{m === 'cross' ? 'Cross' : 'Isolated'}</button>
          ))}
        </div>
        <button type="button" className="lev" onClick={() => setLevOpen(o => !o)} aria-expanded={levOpen}>Leverage <b>{lev}×</b></button>
      </div>
      {levOpen && (
        <div className="levbox">
          <input type="range" min={1} max={market.maxLev} value={lev} onChange={e => changeSetting({ lev: +e.target.value })} aria-label="Leverage" />
          <div>{[1, 2, 5, 10, 20, market.maxLev].filter((v, i, a) => v <= market.maxLev && a.indexOf(v) === i).map(v => (
            <button key={v} type="button" className={v === lev ? 'on' : ''} onClick={() => changeSetting({ lev: v })}>{v}×</button>
          ))}</div>
          <p>Max {market.maxLev}× · maintenance margin {fmt(mmr(sym) * 100)}%</p>
        </div>
      )}
      <div className="types">
        {TYPES.map(([k, l]) => <button key={k} type="button" className={type === k ? 'on' : ''} onClick={() => setType(k)}>{l}</button>)}
      </div>
      <div className="sides">
        <button type="button" className={side === 'buy' ? 'buy on' : 'buy'} onClick={() => setSide('buy')}>Buy / Long</button>
        <button type="button" className={side === 'sell' ? 'sell on' : 'sell'} onClick={() => setSide('sell')}>Sell / Short</button>
      </div>
      <form onSubmit={submit}>
        <div className="kv"><span>Available to trade</span><b>{fmt(avail)} USDC</b></div>
        <div className="kv"><span>Current position</span><b className={pos ? (pos.side === 'buy' ? 'up' : 'down') : ''}>{pos ? `${pos.side === 'buy' ? '' : '−'}${fmt(pos.size, sd)} ${market.base}` : '—'}</b></div>
        {hasTrig && (
          <label className="field">
            <span>Trigger</span>
            <input id="trigger" inputMode="decimal" placeholder={mark ? mark.toFixed(pd) : ''} value={trigger} onChange={e => setTrigger(e.target.value)} />
            <em>USDC</em>
          </label>
        )}
        {hasPx && (
          <label className="field">
            <span>Price</span>
            <input id="px" inputMode="decimal" value={px} onChange={e => setPx(e.target.value)} />
            <button type="button" className="mid" onClick={() => setPx(mark.toFixed(pd))}>Mid</button>
            <em>USDC</em>
          </label>
        )}
        {type === 'limit' && execPx > 0 && (() => {
          const st = store.state(sym)
          const best = side === 'buy' ? st.book.asks[0]?.px : st.book.bids[0]?.px
          if (best == null) return null
          const fills = side === 'buy' ? execPx >= best : execPx <= best
          return <p className={`hint ${fills ? '' : 'warn'}`}>{fills ? `Fills now: at or through the best ${side === 'buy' ? 'ask' : 'bid'} (${fmt(best, pd)}).` : `Won't fill now: best ${side === 'buy' ? 'ask' : 'bid'} is ${fmt(best, pd)}. The order will wait on the book until the price reaches ${fmt(execPx, pd)}. Use Market to open a position right away.`}</p>
        })()}
        <label className="field">
          <span>Size</span>
          <input id="size" inputMode="decimal" placeholder="0" value={unit === 'base' ? size : sz ? sz.toFixed(sd) : ''} onChange={e => { setSize(e.target.value); setUnit('base'); setPct(0) }} />
          <em>{market.base}</em>
        </label>
        <label className="field">
          <span>Value</span>
          <input id="usd" inputMode="decimal" placeholder="0" value={unit === 'usd' ? usd : notional ? notional.toFixed(2) : ''} onChange={e => { setUsd(e.target.value); setUnit('usd'); setPct(0) }} />
          <em>USDC</em>
        </label>
        {!reduceOnly && margin + fee > avail + 1e-9 && sz > 0 && <p className="hint warn">Needs {fmt(margin + fee)} USDC margin + fee at {lev}×, but only {fmt(avail)} is available. Max at this price: {fmt(maxSize * execPx, 0)} USDC value.</p>}
        {unit === 'usd' && parseFloat(usd) > 0 && !sz && <p className="hint">{execPx > 0 ? `Below the minimum size of ${market.sizeStep} ${market.base}` : 'Enter a price first'}</p>}
        <div className="pct">
          <input type="range" min={0} max={100} step={1} value={pct} onChange={e => onPct(+e.target.value)} aria-label="Size as % of max" />
          <div>{[0, 25, 50, 75, 100].map(v => <button type="button" key={v} onClick={() => onPct(v)}>{v}%</button>)}</div>
        </div>
        <div className="opts">
          <label className="check"><input type="checkbox" checked={reduceOnly} onChange={e => setReduceOnly(e.target.checked)} /> Reduce only</label>
          {!reduceOnly && <label className="check"><input type="checkbox" checked={tpsl} onChange={e => setTpsl(e.target.checked)} /> Take profit / Stop loss</label>}
          {type === 'limit' && (
            <select aria-label="Time in force" value={tif} onChange={e => setTif(e.target.value as Tif)}>
              {TIFS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
            </select>
          )}
        </div>
        {tpsl && !reduceOnly && (
          <div className="tpsl">
            <label className="field"><span>TP price</span><input id="tp" inputMode="decimal" placeholder={side === 'buy' ? 'Above entry' : 'Below entry'} value={tp} onChange={e => setTp(e.target.value)} /></label>
            <label className="field"><span>SL price</span><input id="sl" inputMode="decimal" placeholder={side === 'buy' ? 'Below entry' : 'Above entry'} value={sl} onChange={e => setSl(e.target.value)} /></label>
            {execPx > 0 && sz > 0 && (
              <div className="kv"><span>At TP / SL</span><b><i className="up">{parseFloat(tp) > 0 ? signed((parseFloat(tp) - execPx) * sz * d) : '—'}</i> / <i className="down">{parseFloat(sl) > 0 ? signed((parseFloat(sl) - execPx) * sz * d) : '—'}</i></b></div>
            )}
          </div>
        )}
        <div className="kv"><span>Order path</span><b className="gw">{gatewayNow().label} gateway</b></div>
        <button className={`submit ${side}`} type="submit" disabled={busy}>
          {busy ? 'Sending…' : `${side === 'buy' ? 'Buy / Long' : 'Sell / Short'} ${market.base}`}
        </button>
        <div className="summary">
          <div className="kv"><span>Order value</span><b>{notional ? compact(notional) : '—'}</b></div>
          <div className="kv"><span>Margin required</span><b>{margin ? `${fmt(margin)} USDC` : '—'}</b></div>
          <div className="kv"><span>Liquidation price</span><b>{mode === 'isolated' && sz && Number.isFinite(liq) && liq > 0 ? fmt(liq, pd) : sz ? 'Cross: see position' : '—'}</b></div>
          <div className="kv"><span>Est. fee</span><b>{fee ? `${fmt(fee, 4)} USDC` : '—'}</b></div>
        </div>
      </form>
      <AccountBox />
    </section>
  )
}

function AccountBox() {
  const upnl = account.positions.reduce((a, p) => a + account.upnl(p), 0)
  const eq = account.equity()
  const maint = account.crossMaint()
  const ce = account.crossEquity()
  return (
    <div className="acct">
      <h3>Account</h3>
      <div className="kv"><span>Equity</span><b>{fmt(eq)} USDC</b></div>
      <div className="kv"><span>Balance</span><b>{fmt(account.balance)}</b></div>
      <div className="kv"><span>Unrealized PnL</span><b className={upnl >= 0 ? 'up' : 'down'}>{signed(upnl)}</b></div>
      <div className="kv"><span>Margin in use</span><b>{fmt(account.usedMargin())}</b></div>
      <div className="kv"><span>Cross margin ratio</span><b className={ce > 0 && maint / ce > 0.7 ? 'down' : ''}>{ce > 0 ? fmt((maint / ce) * 100) : '—'}%</b></div>
    </div>
  )
}
