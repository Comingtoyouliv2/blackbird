// One market-data store for the whole app. A source (Hyperliquid live feed, or the
// offline simulator) writes into it; components read from it and re-render on notify().
import { MARKETS } from '../markets'

export type Side = 'buy' | 'sell'
export interface Level { px: number; sz: number }
export interface Trade { id: string; px: number; sz: number; side: Side; t: number; recv: number }
export interface Bar { time: number; open: number; high: number; low: number; close: number; volume: number }
export interface Ticker { mark: number; oracle: number; prevDay: number; vol24: number; oi: number; funding: number }
export interface Book { bids: Level[]; asks: Level[]; time: number; recv: number }

export interface MarketState {
  ticker: Ticker
  book: Book
  trades: Trade[]
  bars: Map<string, Bar[]>
  barsReady: Set<string>
}

export type FeedStatus = 'connecting' | 'live' | 'simulated'

type L = () => void

class Store {
  private states = new Map<string, MarketState>()
  private ls = new Set<L>()
  version = 0
  status: FeedStatus = 'connecting'
  source = ''
  note = ''
  /** Receive-time minus exchange-time for recent trades (ms). Includes clock offset. */
  feedLag: number[] = []
  /** WebSocket ping round-trip times to the feed (ms). */
  rtt: number[] = []

  constructor() {
    for (const m of MARKETS) {
      this.states.set(m.symbol, {
        ticker: { mark: 0, oracle: 0, prevDay: 0, vol24: 0, oi: 0, funding: 0 },
        book: { bids: [], asks: [], time: 0, recv: 0 },
        trades: [],
        bars: new Map(),
        barsReady: new Set(),
      })
    }
  }
  subscribe = (f: L) => { this.ls.add(f); return () => { this.ls.delete(f) } }
  getVersion = () => this.version
  notify() { this.version++; this.ls.forEach(f => f()) }

  state(sym: string) { return this.states.get(sym)! }
  all() { return this.states }

  bars(sym: string, tf: string) {
    const s = this.state(sym)
    let b = s.bars.get(tf)
    if (!b) { b = []; s.bars.set(tf, b) }
    return b
  }

  /** Apply a price update to the current bar of every loaded timeframe. */
  pushPrice(sym: string, px: number, t: number, vol = 0, tfSec: Record<string, number>) {
    for (const [tf, bars] of this.state(sym).bars) {
      if (!this.state(sym).barsReady.has(tf)) continue
      const sec = tfSec[tf]
      const bt = Math.floor(t / 1000 / sec) * sec
      const last = bars[bars.length - 1]
      if (last && last.time === bt) {
        last.high = Math.max(last.high, px); last.low = Math.min(last.low, px); last.close = px; last.volume += vol
      } else if (!last || bt > last.time) {
        bars.push({ time: bt, open: last?.close ?? px, high: px, low: px, close: px, volume: vol })
      }
    }
  }

  addTrades(sym: string, ts: Trade[], measure = true) {
    const s = this.state(sym)
    s.trades.unshift(...ts)
    s.trades.length = Math.min(s.trades.length, 80)
    if (measure) for (const t of ts) this.feedLag.push(t.recv - t.t)
    if (this.feedLag.length > 1000) this.feedLag.splice(0, this.feedLag.length - 1000)
  }

  /** Book grouped to `group` price increments, `depth` levels per side. */
  grouped(sym: string, group: number, depth: number) {
    const { bids, asks } = this.state(sym).book
    const agg = (ls: Level[], up: boolean) => {
      const out: Level[] = []
      for (const l of ls) {
        const px = (up ? Math.ceil(l.px / group - 1e-9) : Math.floor(l.px / group + 1e-9)) * group
        const last = out[out.length - 1]
        if (last && Math.abs(last.px - px) < group / 2) last.sz += l.sz
        else if (out.length < depth) out.push({ px, sz: l.sz })
        else break
      }
      return out
    }
    return { bids: agg(bids, false), asks: agg(asks, true) }
  }
}

export const store = new Store()

/** Mark price used for PnL and paper fills; falls back to book mid. */
export function markOf(sym: string) {
  const s = store.state(sym)
  if (s.ticker.mark) return s.ticker.mark
  const b = s.book.bids[0]?.px, a = s.book.asks[0]?.px
  return b && a ? (a + b) / 2 : 0
}
