import { useState } from 'react'
import { GATEWAYS } from '../gateway/gateways'
import { latency, pct, STAGES } from '../gateway/latency'
import { store } from '../feed'
import { canTest, gatewayNow, replayLast, setGateway, tamperTest } from '../gateway/orderPath'
import { fmt, ms, time, useFeed, useLatency } from '../hooks'

const KINDS = [['valid', 'Valid'], ['modified', 'Modified in transit'], ['replayed', 'Replayed']] as const

export function LatencyPanel() {
  useLatency(); useFeed()
  const w = store.ws
  const half = w.rtt.map(x => x / 2)
  const rows: [string, number[], string?][] = [
    ['Network one-way (RTT / 2)', half, 'tot'],
    ['Ping round trip', w.rtt],
    ['Socket → handler', w.queue],
    ['Parse + apply', w.handle],
    ['Handler → next frame', w.paint],
  ]
  const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : NaN)
  const [note, setNote] = useState('')
  const gw = gatewayNow()
  const recs = latency.recs.slice(0, 40)

  const test = async (fn: () => Promise<{ ok: boolean; msg: string }>) => { const r = await fn(); setNote(r.msg) }
  const copy = async () => {
    try { await navigator.clipboard.writeText(latency.csv()); setNote(`Copied ${latency.recs.length} records as CSV`) } catch { setNote('Clipboard not available here') }
  }

  return (
    <div className="lat">
      <div className="lat-top">
        <div className="gws" role="radiogroup" aria-label="Order gateway">
          {GATEWAYS.map(g => {
            const why = g.unavailable()
            return (
              <button key={g.id} role="radio" aria-checked={g === gw} className={g === gw ? 'on' : ''} disabled={!!why} title={why ?? g.detail} onClick={() => setGateway(g.id)}>
                <b>{g.label}</b><span>{why ?? g.detail}</span>
              </button>
            )
          })}
        </div>
        <div className="lat-actions">
          <button className="small" disabled={!canTest()} onClick={() => test(replayLast)} title="Send the last record again unchanged">Replay last order</button>
          <button className="small" disabled={!canTest()} onClick={() => test(tamperTest)} title="Re-record the last order and change its size in transit">Tamper test</button>
          <button className="small" disabled={!latency.recs.length} onClick={copy}>Copy CSV</button>
          {note && <span className="dim">{note}</span>}
        </div>
      </div>

      <div className="lat-grid">
        <div className="lat-card feed">
          <h4>WebSocket: {store.source || '—'} → blackbird <span className="dim">n = {w.rtt.length}</span></h4>
          <table>
            <thead><tr><th>Stage</th><th>Mean</th><th>Median</th><th>p99</th></tr></thead>
            <tbody>
              {rows.map(([label, xs, k]) => (
                <tr key={label} className={k}><td>{label}</td><td>{ms(mean(xs))}</td><td>{ms(pct(xs, 50))}</td><td>{ms(pct(xs, 99))}</td></tr>
              ))}
            </tbody>
          </table>
          <p className="lat-note">One-way is half the ping round trip, so no clock is involved. Best bid/ask arrives over the socket every {ms(pct(w.bboGap, 50))}. Full depth is polled over REST 5 times a second (half of Hyperliquid's 1200 weight/min limit; round trip {ms(pct(w.restRtt, 50))}) and changes every {ms(pct(w.bookGap, 50))}, because the socket only pushes it every 5–20 s. Block time → received ({ms(pct(w.bboLag, 50))}) also includes exchange publishing and clock offset.</p>
        </div>
        {GATEWAYS.map(g => {
          const s = latency.summary(g.id)
          const d = latency.detection(g.id)
          return (
            <div key={g.id} className={`lat-card ${g === gw ? 'on' : ''}`}>
              <h4>{g.label} <span className="dim">n = {s.n}</span></h4>
              <table>
                <thead><tr><th>Stage</th><th>Median</th><th>p99</th></tr></thead>
                <tbody>
                  {s.stages.map(x => (
                    <tr key={x.name} className={x.name === 'total' ? 'tot' : ''}><td>{x.name === 'total' ? 'Created → verified' : x.name[0].toUpperCase() + x.name.slice(1)}</td><td>{ms(x.p50)}</td><td>{ms(x.p99)}</td></tr>
                  ))}
                </tbody>
              </table>
              <table>
                <thead><tr><th>Record</th><th>Accepted</th><th>Rejected</th></tr></thead>
                <tbody>{KINDS.map(([k, l]) => <tr key={k}><td>{l}</td><td>{d[k].accepted}</td><td>{d[k].rejected}</td></tr>)}</tbody>
              </table>
            </div>
          )
        })}
      </div>

      <table className="stack lat-log">
        <thead><tr><th>Time</th><th>Gateway</th><th>Record</th><th>Order</th>{STAGES.map(s => <th key={s[0]}>{s[0][0].toUpperCase() + s[0].slice(1)}</th>)}<th>Result</th></tr></thead>
        <tbody>
          {recs.map(r => (
            <tr key={r.id}>
              <td>{time(r.created)}</td>
              <td>{GATEWAYS.find(g => g.id === r.gateway)!.label}</td>
              <td>{r.kind}</td>
              <td>{r.side} {fmt(r.size, 4)} {r.sym} {r.type}</td>
              {STAGES.map(s => <td key={s[0]}>{ms(latency.stage(r, s))}</td>)}
              <td className={r.verdict === 'rejected' ? 'down' : r.kind !== 'valid' ? 'warn' : ''}>{r.result}{r.reason ? ` · ${r.reason}` : ''}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="dim lat-note">
        Timer resolution here: {crossOriginIsolated ? '≈5 µs (cross-origin isolated)' : '≈100 µs (browser coarsens timers on this page)'}. Transport is an in-process hand-off until the backend gateway exists, so it measures no network time yet.
      </p>
      {!recs.length && <p className="empty">Place an order to start measuring. Stages: record (gateway reads the clock and signs), transport, verify (exchange checks signature and sequence), match (paper fill against the live book).</p>}
    </div>
  )
}
