import { useState } from 'react'
import { decimals, MARKETS } from '../markets'
import { account } from '../account'
import { fmt, signed, time, useAccount, useFeed } from '../hooks'
import { LatencyPanel } from './LatencyPanel'

const mk = (sym: string) => MARKETS.find(m => m.symbol === sym)!

export function AccountTables({ onSelect }: { onSelect: (sym: string) => void }) {
  useFeed(); useAccount()
  const [tab, setTab] = useState('positions')
  const tabs: [string, string][] = [
    ['positions', `Positions (${account.positions.length})`],
    ['orders', `Open orders (${account.orders.length})`],
    ['fills', 'Trade history'],
    ['balances', 'Balances'],
    ['latency', 'Latency'],
  ]

  return (
    <section className="panel bottom">
      <div className="tabs">
        {tabs.map(([k, l]) => <button key={k} className={tab === k ? 'on' : ''} onClick={() => setTab(k)}>{l}</button>)}
        {tab === 'orders' && account.orders.length > 0 && <button className="link" onClick={() => account.cancelAll()}>Cancel all</button>}
      </div>
      <div className="scroll">
        {tab === 'positions' && (
          <table className="stack">
            <thead><tr><th>Market</th><th>Size</th><th>Value</th><th>Entry</th><th>Mark</th><th>PnL (ROE)</th><th>Liq. price</th><th>Margin</th><th></th></tr></thead>
            <tbody>
              {account.positions.map(p => {
                const m = mk(p.sym), pd = decimals(m.tick), mark = account.mark(p.sym), pnl = account.upnl(p), mg = account.margin(p)
                return (
                  <tr key={p.sym}>
                    <td><button className="sym" onClick={() => onSelect(p.sym)}>{p.sym}</button> <span className={`tag ${p.side}`}>{p.lev}× {p.side === 'buy' ? 'Long' : 'Short'}</span></td>
                    <td className={p.side === 'buy' ? 'up' : 'down'}>{fmt(p.size, decimals(m.sizeStep))} {m.base}</td>
                    <td>{fmt(p.size * mark)}</td>
                    <td>{fmt(p.entry, pd)}</td>
                    <td>{fmt(mark, pd)}</td>
                    <td className={pnl >= 0 ? 'up' : 'down'}>{signed(pnl)} ({signed((pnl / mg) * 100)}%)</td>
                    <td>{fmt(account.liq(p), pd)}</td>
                    <td>{fmt(mg)}</td>
                    <td><button className="small" onClick={() => account.close(p.sym)}>Close</button></td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        )}
        {tab === 'orders' && (
          <table className="stack">
            <thead><tr><th>Time</th><th>Market</th><th>Side</th><th>Price</th><th>Size</th><th>Value</th><th>Reduce only</th><th></th></tr></thead>
            <tbody>
              {account.orders.map(o => {
                const m = mk(o.sym)
                return (
                  <tr key={o.id}>
                    <td>{time(o.t)}</td><td>{o.sym}</td>
                    <td className={o.side === 'buy' ? 'up' : 'down'}>{o.side === 'buy' ? 'Buy' : 'Sell'}</td>
                    <td>{fmt(o.px, decimals(m.tick))}</td><td>{fmt(o.size, decimals(m.sizeStep))}</td><td>{fmt(o.px * o.size)}</td>
                    <td>{o.reduceOnly ? 'Yes' : 'No'}</td>
                    <td><button className="small" onClick={() => account.cancel(o.id)}>Cancel</button></td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        )}
        {tab === 'fills' && (
          <table className="stack">
            <thead><tr><th>Time</th><th>Market</th><th>Side</th><th>Price</th><th>Size</th><th>Fee</th><th>Closed PnL</th></tr></thead>
            <tbody>
              {account.fills.map(f => {
                const m = mk(f.sym)
                return (
                  <tr key={f.id}>
                    <td>{time(f.t)}</td><td>{f.sym}</td>
                    <td className={f.side === 'buy' ? 'up' : 'down'}>{f.side === 'buy' ? 'Buy' : 'Sell'}</td>
                    <td>{fmt(f.px, decimals(m.tick))}</td><td>{fmt(f.size, decimals(m.sizeStep))}</td>
                    <td>{fmt(f.fee, 4)}</td>
                    <td className={f.pnl > 0 ? 'up' : f.pnl < 0 ? 'down' : ''}>{f.pnl ? signed(f.pnl) : '—'}</td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        )}
        {tab === 'latency' && <LatencyPanel />}
        {tab === 'balances' && (
          <table className="stack">
            <thead><tr><th>Asset</th><th>Total</th><th>Available</th><th>In margin</th></tr></thead>
            <tbody>
              <tr><td>USDC</td><td>{fmt(account.balance)}</td><td>{fmt(account.available())}</td><td>{fmt(account.usedMargin())}</td></tr>
            </tbody>
          </table>
        )}
        {((tab === 'positions' && !account.positions.length) || (tab === 'orders' && !account.orders.length) || (tab === 'fills' && !account.fills.length)) && (
          <p className="empty">
            {tab === 'positions' ? 'No open positions. Place an order to open one.' : tab === 'orders' ? 'No open orders.' : 'No trades yet.'}
          </p>
        )}
      </div>
    </section>
  )
}
