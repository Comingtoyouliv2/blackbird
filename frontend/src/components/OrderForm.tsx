import { useEffect, useState } from 'react'
import { decimals, roundTo, type Market } from '../markets'
import { markOf, type Side } from '../feed'
import { account } from '../account'
import { gatewayNow, submit as send } from '../gateway/orderPath'
import { compact, fmt, signed, useAccount, useFeed, useLatency } from '../hooks'

export function OrderForm({ market, pick, onToast }: { market: Market; pick: { px: number } | null; onToast: (msg: string, ok: boolean) => void }) {
  useFeed(); useAccount(); useLatency()
  const [busy, setBusy] = useState(false)
  const [side, setSide] = useState<Side>('buy')
  const [type, setType] = useState<'market' | 'limit'>('limit')
  const [px, setPx] = useState('')
  const [size, setSize] = useState('')
  const [pct, setPct] = useState(0)
  const [lev, setLev] = useState(10)
  const [reduceOnly, setReduceOnly] = useState(false)
  const pd = decimals(market.tick)
  const sd = decimals(market.sizeStep)
  const mark = markOf(market.symbol)

  useEffect(() => { setPx(mark ? mark.toFixed(pd) : ''); setSize(''); setPct(0); setLev(l => Math.min(l, market.maxLev)) }, [market]) // eslint-disable-line
  useEffect(() => { if (mark && !px) setPx(mark.toFixed(pd)) }, [mark > 0]) // eslint-disable-line
  useEffect(() => { if (pick) { setType('limit'); setPx(pick.px.toFixed(pd)) } }, [pick]) // eslint-disable-line

  const execPx = type === 'market' ? mark : parseFloat(px) || 0
  const avail = account.available()
  const maxSize = execPx > 0 ? (avail * lev) / execPx : 0
  const sz = parseFloat(size) || 0
  const notional = sz * execPx
  const margin = notional / lev
  const liq = side === 'buy' ? execPx * (1 - 1 / lev + 0.005) : execPx * (1 + 1 / lev - 0.005)
  const pos = account.positions.find(p => p.sym === market.symbol)

  const onPct = (v: number) => {
    setPct(v)
    setSize(v ? roundTo(Math.floor((maxSize * v) / 100 / market.sizeStep) * market.sizeStep, market.sizeStep).toFixed(sd) : '')
  }

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (busy) return
    setBusy(true)
    const r = await send({ sym: market.symbol, side, type, px: type === 'limit' ? parseFloat(px) : undefined, size: sz, lev, reduceOnly })
    setBusy(false)
    if (!r.ok) return onToast(r.msg, false)
    onToast(`${r.msg}: ${side === 'buy' ? 'long' : 'short'} ${fmt(sz, sd)} ${market.base}${type === 'limit' ? ` @ ${fmt(parseFloat(px), pd)}` : ''}`, true)
    setSize(''); setPct(0)
  }

  return (
    <section className="panel order">
      <div className="seg">
        <button className={type === 'market' ? 'on' : ''} onClick={() => setType('market')}>Market</button>
        <button className={type === 'limit' ? 'on' : ''} onClick={() => setType('limit')}>Limit</button>
        <div className="lev">Cross <b>{lev}×</b></div>
      </div>
      <div className="sides">
        <button className={side === 'buy' ? 'buy on' : 'buy'} onClick={() => setSide('buy')}>Buy / Long</button>
        <button className={side === 'sell' ? 'sell on' : 'sell'} onClick={() => setSide('sell')}>Sell / Short</button>
      </div>
      <form onSubmit={submit}>
        <div className="kv"><span>Available</span><b>{fmt(avail)} USDC</b></div>
        <div className="kv"><span>Current position</span><b className={pos ? (pos.side === 'buy' ? 'up' : 'down') : ''}>{pos ? `${pos.side === 'buy' ? '' : '−'}${fmt(pos.size, sd)} ${market.base}` : '—'}</b></div>
        {type === 'limit' && (
          <label className="field">
            <span>Price</span>
            <input id="px" inputMode="decimal" value={px} onChange={e => setPx(e.target.value)} />
            <button type="button" className="mid" onClick={() => setPx(mark.toFixed(pd))}>Mid</button>
            <em>USDC</em>
          </label>
        )}
        <label className="field">
          <span>Size</span>
          <input id="size" inputMode="decimal" placeholder="0" value={size} onChange={e => { setSize(e.target.value); setPct(0) }} />
          <em>{market.base}</em>
        </label>
        <div className="pct">
          <input type="range" min={0} max={100} step={1} value={pct} onChange={e => onPct(+e.target.value)} aria-label="Size as % of max" />
          <div>{[0, 25, 50, 75, 100].map(v => <button type="button" key={v} onClick={() => onPct(v)}>{v}%</button>)}</div>
        </div>
        <label className="field slim">
          <span>Leverage</span>
          <input type="range" min={1} max={market.maxLev} value={lev} onChange={e => setLev(+e.target.value)} aria-label="Leverage" />
          <em>{lev}×</em>
        </label>
        <label className="check">
          <input type="checkbox" checked={reduceOnly} onChange={e => setReduceOnly(e.target.checked)} /> Reduce only
        </label>
        <div className="kv"><span>Order path</span><b className="gw">{gatewayNow().label} gateway</b></div>
        <button className={`submit ${side}`} type="submit" disabled={busy}>
          {side === 'buy' ? 'Buy / Long' : 'Sell / Short'} {market.base}
        </button>
        <div className="summary">
          <div className="kv"><span>Order value</span><b>{notional ? compact(notional) : '—'}</b></div>
          <div className="kv"><span>Margin required</span><b>{margin ? `${fmt(margin)} USDC` : '—'}</b></div>
          <div className="kv"><span>Est. liquidation price</span><b>{sz ? fmt(liq, pd) : '—'}</b></div>
          <div className="kv"><span>Fees (taker / maker)</span><b>0.045% / 0.015%</b></div>
        </div>
      </form>
      <AccountBox />
    </section>
  )
}

function AccountBox() {
  const upnl = account.positions.reduce((a, p) => a + account.upnl(p), 0)
  const eq = account.equity()
  const used = account.usedMargin()
  return (
    <div className="acct">
      <h3>Account</h3>
      <div className="kv"><span>Equity</span><b>{fmt(eq)} USDC</b></div>
      <div className="kv"><span>Unrealized PnL</span><b className={upnl >= 0 ? 'up' : 'down'}>{signed(upnl)}</b></div>
      <div className="kv"><span>Margin used</span><b>{fmt(used)}</b></div>
      <div className="kv"><span>Margin ratio</span><b>{eq > 0 ? fmt((used / eq) * 100) : '—'}%</b></div>
    </div>
  )
}
