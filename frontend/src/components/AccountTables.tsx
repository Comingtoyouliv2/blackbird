import { useEffect, useState } from 'react'
import { decimals, marketBy } from '../markets'
import { account, START_BALANCE, type Order, type Position } from '../account'
import { submit as send } from '../gateway/orderPath'
import { fmt, signed, time, useAccount, useFeed } from '../hooks'
import { LatencyPanel } from './LatencyPanel'

type Toast = (msg: string, ok: boolean) => void

/** Lets the order form bring the relevant tab to the front after an order. */
let setTabExternal: ((t: string) => void) | null = null
export const showTab = (t: string) => setTabExternal?.(t)
const REASON: Record<string, string> = { order: 'Order', close: 'Close', tp: 'Take profit', sl: 'Stop loss', stop: 'Stop', liquidation: 'Liquidation' }
const TYPE: Record<string, string> = { limit: 'Limit', stop_market: 'Stop market', stop_limit: 'Stop limit' }
const date = (t: number) => new Date(t).toLocaleString('en-GB', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false })

export function AccountTables({ onSelect, onToast }: { onSelect: (sym: string) => void; onToast: Toast }) {
  useFeed(); useAccount()
  const [tab, setTab] = useState('positions')
  useEffect(() => { setTabExternal = setTab; return () => { setTabExternal = null } }, [])
  const tabs: [string, string][] = [
    ['positions', `Positions (${account.positions.length})`],
    ['orders', `Open orders (${account.orders.length})`],
    ['fills', 'Trade history'],
    ['funding', 'Funding'],
    ['pnl', 'PnL'],
    ['balances', 'Balances'],
    ['latency', 'Latency'],
  ]
  const closeAll = async () => {
    for (const p of [...account.positions]) await closePos(p, 1, onToast)
  }

  return (
    <section className="panel bottom">
      <div className="tabs">
        {tabs.map(([k, l]) => <button key={k} className={tab === k ? 'on' : ''} onClick={() => setTab(k)}>{l}</button>)}
        {tab === 'orders' && account.orders.length > 0 && <button className="link" onClick={() => account.cancelAll()}>Cancel all</button>}
        {tab === 'positions' && account.positions.length > 0 && <button className="link" onClick={closeAll}>Close all at market</button>}
      </div>
      <div className="scroll">
        {tab === 'positions' && <Positions onSelect={onSelect} onToast={onToast} />}
        {tab === 'orders' && <Orders onToast={onToast} />}
        {tab === 'fills' && <Fills />}
        {tab === 'funding' && <Funding />}
        {tab === 'pnl' && <Pnl />}
        {tab === 'balances' && <Balances onToast={onToast} />}
        {tab === 'latency' && <LatencyPanel />}
      </div>
    </section>
  )
}

/** Closing goes through the same gateway path as any order, so it is timed too. */
async function closePos(p: Position, frac: number, onToast: Toast, px?: number) {
  const m = marketBy(p.sym)
  const size = frac >= 1 ? p.size : Math.max(m.sizeStep, Math.floor((p.size * frac) / m.sizeStep) * m.sizeStep)
  const r = await send({ sym: p.sym, side: p.side === 'buy' ? 'sell' : 'buy', type: px ? 'limit' : 'market', px, size, lev: p.lev, mode: p.mode, reduceOnly: true, tif: 'GTC' })
  onToast(r.ok ? `${r.msg}: close ${fmt(size, decimals(m.sizeStep))} ${m.base}` : r.msg, r.ok)
}

function Positions({ onSelect, onToast }: { onSelect: (s: string) => void; onToast: Toast }) {
  const [edit, setEdit] = useState<{ sym: string; what: 'close' | 'tpsl' } | null>(null)
  if (!account.positions.length) return <p className="empty">No open positions. Place an order to open one.</p>
  return (
    <table className="stack">
      <thead><tr><th>Market</th><th>Size</th><th>Value</th><th>Entry</th><th>Mark</th><th>PnL (ROE)</th><th>Liq. price</th><th>Margin</th><th>Funding</th><th>TP / SL</th><th></th></tr></thead>
      <tbody>
        {account.positions.map(p => {
          const m = marketBy(p.sym), pd = decimals(m.tick), mark = account.mark(p.sym), pnl = account.upnl(p), liq = account.liq(p)
          const open = edit?.sym === p.sym ? edit.what : null
          return (
            <tr key={p.sym}>
              <td><button className="sym" onClick={() => onSelect(p.sym)}>{p.sym}</button> <span className={`tag ${p.side}`}>{p.lev}× {p.mode === 'cross' ? 'Cross' : 'Iso'}</span></td>
              <td className={p.side === 'buy' ? 'up' : 'down'}>{p.side === 'buy' ? '' : '−'}{fmt(p.size, decimals(m.sizeStep))} {m.base}</td>
              <td>{fmt(p.size * mark)}</td>
              <td>{fmt(p.entry, pd)}</td>
              <td>{fmt(mark, pd)}</td>
              <td className={pnl >= 0 ? 'up' : 'down'}>{signed(pnl)} ({signed(account.roe(p) * 100)}%)</td>
              <td>{Number.isFinite(liq) ? fmt(liq, pd) : '—'}</td>
              <td>{fmt(p.margin)}{p.mode === 'isolated' ? ' (iso)' : ''}</td>
              <td className={p.funding > 0 ? 'down' : p.funding < 0 ? 'up' : ''}>{p.funding ? signed(-p.funding, 4) : '—'}</td>
              <td>
                {open === 'tpsl' ? <TpSlEdit p={p} onDone={() => setEdit(null)} onToast={onToast} /> : (
                  <button className="small ghost" onClick={() => setEdit({ sym: p.sym, what: 'tpsl' })}>{p.tp ? fmt(p.tp, pd) : '—'} / {p.sl ? fmt(p.sl, pd) : '—'} ✎</button>
                )}
              </td>
              <td>
                {open === 'close' ? <CloseEdit p={p} onDone={() => setEdit(null)} onToast={onToast} /> : (
                  <button className="small" onClick={() => setEdit({ sym: p.sym, what: 'close' })}>Close</button>
                )}
              </td>
            </tr>
          )
        })}
      </tbody>
    </table>
  )
}

function CloseEdit({ p, onDone, onToast }: { p: Position; onDone: () => void; onToast: Toast }) {
  const pd = decimals(marketBy(p.sym).tick)
  const [px, setPx] = useState(account.mark(p.sym).toFixed(pd))
  const go = async (frac: number, limit?: number) => { onDone(); await closePos(p, frac, onToast, limit) }
  return (
    <div className="inline">
      {[0.25, 0.5, 1].map(f => <button key={f} className="small" onClick={() => go(f)}>{f * 100}%</button>)}
      <input aria-label="Limit close price" inputMode="decimal" value={px} onChange={e => setPx(e.target.value)} />
      <button className="small" onClick={() => go(1, parseFloat(px))}>Limit</button>
      <button className="small ghost" onClick={onDone}>✕</button>
    </div>
  )
}

function TpSlEdit({ p, onDone, onToast }: { p: Position; onDone: () => void; onToast: Toast }) {
  const [tp, setTp] = useState(p.tp ? String(p.tp) : '')
  const [sl, setSl] = useState(p.sl ? String(p.sl) : '')
  const save = () => {
    const err = account.setTpSl(p.sym, parseFloat(tp) > 0 ? parseFloat(tp) : undefined, parseFloat(sl) > 0 ? parseFloat(sl) : undefined)
    if (err) return onToast(err, false)
    onToast('Take profit / stop loss updated', true)
    onDone()
  }
  return (
    <div className="inline">
      <input aria-label="Take profit price" placeholder="TP" inputMode="decimal" value={tp} onChange={e => setTp(e.target.value)} />
      <input aria-label="Stop loss price" placeholder="SL" inputMode="decimal" value={sl} onChange={e => setSl(e.target.value)} />
      <button className="small" onClick={save}>Save</button>
      <button className="small ghost" onClick={onDone}>✕</button>
    </div>
  )
}

function Orders({ onToast }: { onToast: Toast }) {
  const [edit, setEdit] = useState<number | null>(null)
  if (!account.orders.length) return <p className="empty">No open orders.</p>
  return (
    <table className="stack">
      <thead><tr><th>Time</th><th>Market</th><th>Type</th><th>Side</th><th>Price</th><th>Trigger</th><th>Size</th><th>Value</th><th>Options</th><th></th></tr></thead>
      <tbody>
        {account.orders.map(o => {
          const m = marketBy(o.sym), pd = decimals(m.tick)
          return (
            <tr key={o.id}>
              <td>{time(o.t)}</td><td>{o.sym}</td><td>{TYPE[o.type]}</td>
              <td className={o.side === 'buy' ? 'up' : 'down'}>{o.side === 'buy' ? 'Buy' : 'Sell'}</td>
              <td>{o.px != null ? fmt(o.px, pd) : 'Market'}</td>
              <td>{o.trigger != null ? `${o.side === 'buy' ? '≥' : '≤'} ${fmt(o.trigger, pd)}` : '—'}</td>
              <td>{fmt(o.size, decimals(m.sizeStep))}</td>
              <td>{fmt((o.px ?? o.trigger!) * o.size)}</td>
              <td>{[o.type === 'limit' && o.tif !== 'GTC' ? (o.tif === 'ALO' ? 'Post only' : o.tif) : '', o.reduceOnly ? 'Reduce only' : '', o.tp ? `TP ${fmt(o.tp, pd)}` : '', o.sl ? `SL ${fmt(o.sl, pd)}` : ''].filter(Boolean).join(' · ') || '—'}</td>
              <td>
                {edit === o.id ? <OrderEdit o={o} onDone={() => setEdit(null)} onToast={onToast} /> : (
                  <div className="inline">
                    <button className="small ghost" onClick={() => setEdit(o.id)}>Edit</button>
                    <button className="small" onClick={() => account.cancel(o.id)}>Cancel</button>
                  </div>
                )}
              </td>
            </tr>
          )
        })}
      </tbody>
    </table>
  )
}

function OrderEdit({ o, onDone, onToast }: { o: Order; onDone: () => void; onToast: Toast }) {
  const [px, setPx] = useState(o.px != null ? String(o.px) : '')
  const [trig, setTrig] = useState(o.trigger != null ? String(o.trigger) : '')
  const [size, setSize] = useState(String(o.size))
  const save = () => {
    const err = account.modify(o.id, { ...(o.px != null && { px: parseFloat(px) }), ...(o.trigger != null && { trigger: parseFloat(trig) }), size: parseFloat(size) })
    if (err) return onToast(err, false)
    onToast('Order updated', true)
    onDone()
  }
  return (
    <div className="inline">
      {o.trigger != null && <input aria-label="Trigger" placeholder="Trigger" inputMode="decimal" value={trig} onChange={e => setTrig(e.target.value)} />}
      {o.px != null && <input aria-label="Price" placeholder="Price" inputMode="decimal" value={px} onChange={e => setPx(e.target.value)} />}
      <input aria-label="Size" placeholder="Size" inputMode="decimal" value={size} onChange={e => setSize(e.target.value)} />
      <button className="small" onClick={save}>Save</button>
      <button className="small ghost" onClick={onDone}>✕</button>
    </div>
  )
}

function Fills() {
  if (!account.fills.length) return <p className="empty">No trades yet.</p>
  return (
    <table className="stack">
      <thead><tr><th>Time</th><th>Market</th><th>Side</th><th>Price</th><th>Size</th><th>Value</th><th>Fee</th><th>Closed PnL</th><th>Type</th></tr></thead>
      <tbody>
        {account.fills.slice(0, 200).map(f => {
          const m = marketBy(f.sym)
          return (
            <tr key={f.id}>
              <td>{date(f.t)}</td><td>{f.sym}</td>
              <td className={f.side === 'buy' ? 'up' : 'down'}>{f.side === 'buy' ? 'Buy' : 'Sell'}</td>
              <td>{fmt(f.px, decimals(m.tick))}</td><td>{fmt(f.size, decimals(m.sizeStep))}</td><td>{fmt(f.px * f.size)}</td>
              <td>{fmt(f.fee, 4)} {f.liquidity === 'maker' ? '(maker)' : ''}</td>
              <td className={f.pnl > 0 ? 'up' : f.pnl < 0 ? 'down' : ''}>{f.pnl ? signed(f.pnl) : '—'}</td>
              <td className={f.reason === 'liquidation' ? 'down' : ''}>{REASON[f.reason] ?? f.reason}</td>
            </tr>
          )
        })}
      </tbody>
    </table>
  )
}

function Funding() {
  if (!account.funding.length) return <p className="empty">No funding yet. Funding is charged on open positions at the top of every hour, at Hyperliquid's live rate.</p>
  return (
    <table className="stack">
      <thead><tr><th>Time</th><th>Market</th><th>Position</th><th>Rate</th><th>Payment</th></tr></thead>
      <tbody>
        {account.funding.slice(0, 200).map((f, i) => (
          <tr key={i}>
            <td>{date(f.t)}</td><td>{f.sym}</td>
            <td className={f.side === 'buy' ? 'up' : 'down'}>{f.side === 'buy' ? 'Long' : 'Short'} {fmt(f.size, decimals(marketBy(f.sym).sizeStep))}</td>
            <td>{(f.rate * 100).toFixed(4)}%</td>
            <td className={f.amount > 0 ? 'down' : 'up'}>{signed(-f.amount, 4)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  )
}

function Pnl() {
  const realized = account.fills.reduce((a, f) => a + f.pnl, 0)
  const fees = account.fills.reduce((a, f) => a + f.fee, 0)
  const funding = account.funding.reduce((a, f) => a + f.amount, 0)
  const upnl = account.positions.reduce((a, p) => a + account.upnl(p), 0)
  const deposits = account.ledger.reduce((a, l) => a + l.amount, 0)
  const net = realized - fees - funding + upnl
  const closes = account.fills.filter(f => f.pnl !== 0)
  const wins = closes.filter(f => f.pnl > 0).length
  // Cumulative net realized PnL after each fill, oldest first.
  let acc = 0
  const series = [0, ...[...account.fills].reverse().map(f => (acc += f.pnl - f.fee))]
  const lo = Math.min(...series), hi = Math.max(...series), span = hi - lo || 1
  const pts = series.map((v, i) => `${(i / Math.max(1, series.length - 1)) * 100},${40 - ((v - lo) / span) * 36 - 2}`).join(' ')
  const stats: [string, number | string, string?][] = [
    ['Net PnL', signed(net), net >= 0 ? 'up' : 'down'],
    ['Return on deposits', deposits ? signed((net / deposits) * 100) + '%' : '—', net >= 0 ? 'up' : 'down'],
    ['Realized PnL', signed(realized), realized >= 0 ? 'up' : 'down'],
    ['Unrealized PnL', signed(upnl), upnl >= 0 ? 'up' : 'down'],
    ['Fees paid', fmt(fees, 4)],
    ['Funding paid', signed(funding, 4)],
    ['Closing trades', `${closes.length} (${closes.length ? Math.round((wins / closes.length) * 100) : 0}% won)`],
    ['Total deposited', fmt(deposits)],
  ]
  return (
    <div className="pnl">
      <div className="stats">{stats.map(([l, v, c]) => <div key={l}><span>{l}</span><b className={c}>{v}</b></div>)}</div>
      <div className="spark">
        <span>Cumulative realized PnL after fees</span>
        {series.length > 1 ? (
          <svg viewBox="0 0 100 40" preserveAspectRatio="none"><polyline points={pts} fill="none" stroke={series[series.length - 1] >= 0 ? 'var(--up)' : 'var(--down)'} strokeWidth="1.5" vectorEffect="non-scaling-stroke" /></svg>
        ) : <p className="dim">Appears after your first trade.</p>}
      </div>
    </div>
  )
}

function Balances({ onToast }: { onToast: Toast }) {
  const [amt, setAmt] = useState('1000')
  return (
    <div className="balances">
      <table className="stack">
        <thead><tr><th>Asset</th><th>Balance</th><th>Equity</th><th>Available</th><th>In margin</th></tr></thead>
        <tbody><tr><td>USDC (paper)</td><td>{fmt(account.balance)}</td><td>{fmt(account.equity())}</td><td>{fmt(account.available())}</td><td>{fmt(account.usedMargin())}</td></tr></tbody>
      </table>
      <div className="fund">
        <label className="field slim2"><span>Amount</span><input id="deposit" inputMode="decimal" value={amt} onChange={e => setAmt(e.target.value)} /><em>USDC</em></label>
        <button className="small" onClick={() => { const v = parseFloat(amt); if (!(v > 0)) return onToast('Enter an amount', false); account.deposit(v); onToast(`Deposited ${fmt(v)} paper USDC`, true) }}>Deposit</button>
        <button className="small ghost" onClick={() => { account.reset(START_BALANCE); onToast(`Account reset to ${fmt(START_BALANCE)} USDC`, true) }}>Reset to {fmt(START_BALANCE, 0)} USDC</button>
      </div>
      <table className="stack">
        <thead><tr><th>Time</th><th>Event</th><th>Amount</th></tr></thead>
        <tbody>{account.ledger.slice(0, 50).map((l, i) => <tr key={i}><td>{date(l.t)}</td><td>{l.kind === 'start' ? 'Starting balance' : l.kind === 'reset' ? 'Reset' : 'Deposit'}</td><td>{fmt(l.amount)}</td></tr>)}</tbody>
      </table>
      <p className="lat-note">Paper money only. The account is saved in this browser, so it survives reloads but not other devices.</p>
    </div>
  )
}
