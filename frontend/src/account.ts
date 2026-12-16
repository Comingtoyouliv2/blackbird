// Paper account. Orders are matched against the live order book in the store.
import { marketBy } from './markets'
import { markOf, store, type Side } from './feed'
import type { OrderIntent } from './gateway/types'

export interface Position { sym: string; side: Side; size: number; entry: number; lev: number }
export interface Order { id: number; sym: string; side: Side; px: number; size: number; lev: number; reduceOnly: boolean; t: number }
export interface Fill { id: number; sym: string; side: Side; px: number; size: number; fee: number; pnl: number; t: number; liquidity: 'taker' | 'maker' }

const TAKER = 0.00045
const MAKER = 0.00015
const MAINT = 0.005

type L = () => void

class Account {
  balance = 10000
  positions: Position[] = []
  orders: Order[] = []
  fills: Fill[] = []
  private id = 1
  private ls = new Set<L>()
  version = 0

  constructor() { store.subscribe(() => this.onMarket()) }
  subscribe = (f: L) => { this.ls.add(f); return () => { this.ls.delete(f) } }
  getVersion = () => this.version
  private emit() { this.version++; this.ls.forEach(f => f()) }

  mark(sym: string) { return markOf(sym) }
  upnl(p: Position) { return (this.mark(p.sym) - p.entry) * p.size * (p.side === 'buy' ? 1 : -1) }
  margin(p: Position) { return (p.entry * p.size) / p.lev }
  liq(p: Position) { const d = 1 / p.lev - MAINT; return p.side === 'buy' ? p.entry * (1 - d) : p.entry * (1 + d) }
  equity() { return this.balance + this.positions.reduce((a, p) => a + this.upnl(p), 0) }
  usedMargin() {
    return this.positions.reduce((a, p) => a + this.margin(p), 0) +
      this.orders.filter(o => !o.reduceOnly).reduce((a, o) => a + (o.px * o.size) / o.lev, 0)
  }
  available() { return Math.max(0, this.equity() - this.usedMargin()) }

  /** Walk the live book for a taker order. Returns VWAP, or null with no liquidity. */
  sweep(sym: string, side: Side, size: number, limit?: number) {
    const levels = side === 'buy' ? store.state(sym).book.asks : store.state(sym).book.bids
    let left = size, cost = 0
    for (const l of levels) {
      if (limit != null && (side === 'buy' ? l.px > limit : l.px < limit)) break
      const q = Math.min(left, l.sz)
      cost += q * l.px; left -= q
      if (left <= 1e-12) break
    }
    const filled = size - left
    return filled > 0 ? { filled, px: cost / filled } : null
  }

  /** Risk checks and matching. Runs after the exchange has verified the record. */
  execute(o: OrderIntent): { status: 'filled' | 'resting' | 'rejected'; msg: string } {
    const m = marketBy(o.sym)
    const mark = this.mark(o.sym)
    if (!mark) return { status: 'rejected', msg: 'No market data yet' }
    if (!(o.size >= m.sizeStep)) return { status: 'rejected', msg: `Minimum size is ${m.sizeStep} ${m.base}` }
    if (o.type === 'limit' && !(o.px! > 0)) return { status: 'rejected', msg: 'Enter a price' }
    const pos = this.positions.find(p => p.sym === o.sym)
    if (o.reduceOnly && (!pos || pos.side === o.side)) return { status: 'rejected', msg: 'Reduce-only order would increase position' }
    const refPx = o.type === 'market' ? mark : o.px!
    const opening = !pos || pos.side === o.side ? o.size : Math.max(0, o.size - pos.size)
    if ((opening * refPx) / o.lev > this.available() + 1e-9) return { status: 'rejected', msg: 'Insufficient margin' }

    const hit = this.sweep(o.sym, o.side, o.size, o.type === 'limit' ? o.px : undefined)
    if (o.type === 'market') {
      if (!hit) return { status: 'rejected', msg: 'No liquidity in book' }
      this.fill(o.sym, o.side, hit.px, hit.filled, o.lev, 'taker')
      return { status: 'filled', msg: hit.filled < o.size ? `Partially filled ${hit.filled} (book depth)` : 'Filled' }
    }
    if (hit) this.fill(o.sym, o.side, hit.px, hit.filled, o.lev, 'taker')
    const rest = o.size - (hit?.filled ?? 0)
    if (rest > 1e-12) {
      this.orders.unshift({ id: this.id++, sym: o.sym, side: o.side, px: o.px!, size: rest, lev: o.lev, reduceOnly: o.reduceOnly, t: Date.now() })
      this.emit()
      return { status: hit ? 'filled' : 'resting', msg: hit ? 'Partially filled, rest on book' : 'Resting on book' }
    }
    return { status: 'filled', msg: 'Filled' }
  }

  cancel(id: number) { this.orders = this.orders.filter(o => o.id !== id); this.emit() }
  cancelAll() { this.orders = []; this.emit() }

  close(sym: string) {
    const p = this.positions.find(x => x.sym === sym)
    if (!p) return
    const side = p.side === 'buy' ? 'sell' : 'buy'
    const hit = this.sweep(sym, side, p.size)
    this.fill(sym, side, hit && hit.filled >= p.size ? hit.px : this.mark(sym), p.size, p.lev, 'taker')
  }

  private fill(sym: string, side: Side, px: number, size: number, lev: number, liquidity: 'taker' | 'maker') {
    const fee = px * size * (liquidity === 'taker' ? TAKER : MAKER)
    let pnl = 0
    const i = this.positions.findIndex(p => p.sym === sym)
    const p = this.positions[i]
    if (!p) this.positions.unshift({ sym, side, size, entry: px, lev })
    else if (p.side === side) { p.entry = (p.entry * p.size + px * size) / (p.size + size); p.size += size }
    else {
      const closed = Math.min(p.size, size)
      pnl = (px - p.entry) * closed * (p.side === 'buy' ? 1 : -1)
      const rest = size - closed
      p.size -= closed
      if (p.size <= 1e-12) {
        this.positions.splice(i, 1)
        if (rest > 1e-12) this.positions.unshift({ sym, side, size: rest, entry: px, lev })
      }
    }
    this.balance += pnl - fee
    this.fills.unshift({ id: this.id++, sym, side, px, size, fee, pnl, t: Date.now(), liquidity })
    this.emit()
  }

  /** Resting limits fill when the live book (or trades) cross them; liquidations at mark. */
  private onMarket() {
    for (const o of [...this.orders]) {
      const st = store.state(o.sym)
      const bestOpp = o.side === 'buy' ? st.book.asks[0]?.px : st.book.bids[0]?.px
      const lastTrade = st.trades[0]?.px
      const crossed = (px?: number) => px != null && (o.side === 'buy' ? px <= o.px : px >= o.px)
      if (crossed(bestOpp) || crossed(lastTrade)) {
        this.orders = this.orders.filter(x => x.id !== o.id)
        this.fill(o.sym, o.side, o.px, o.size, o.lev, 'maker')
      }
    }
    for (const p of [...this.positions]) {
      const mark = this.mark(p.sym)
      if (mark && (p.side === 'buy' ? mark <= this.liq(p) : mark >= this.liq(p))) this.close(p.sym)
    }
    if (this.positions.length || this.orders.length) this.emit()
  }
}

export const account = new Account()
