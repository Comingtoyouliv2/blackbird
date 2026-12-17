// Paper account. Orders fill against the live order book in the store; positions are marked to the
// live mark price; funding is charged hourly at the live rate. Kept in this browser (localStorage).
import { MARKETS, marketBy } from './markets'
import { markOf, store, type Side } from './feed'
import type { MarginMode, OrderIntent, OrderType, Tif } from './gateway/types'

export interface Position {
  sym: string
  side: Side
  size: number
  entry: number
  lev: number
  mode: MarginMode
  margin: number // isolated: collateral locked in the position. cross: initial margin (entry notional / lev)
  tp?: number
  sl?: number
  funding: number // cumulative funding paid (+) or received (−) since open
  opened: number
}
export interface Order {
  id: number
  sym: string
  side: Side
  type: Exclude<OrderType, 'market'>
  px?: number
  trigger?: number
  size: number
  lev: number
  mode: MarginMode
  reduceOnly: boolean
  tif: Tif
  tp?: number
  sl?: number
  t: number
}
export type FillReason = 'order' | 'tp' | 'sl' | 'stop' | 'liquidation' | 'close'
export interface Fill { id: number; sym: string; side: Side; px: number; size: number; fee: number; pnl: number; t: number; liquidity: 'taker' | 'maker'; reason: FillReason }
export interface FundingEvt { t: number; sym: string; rate: number; size: number; side: Side; amount: number }
export interface LedgerEvt { t: number; kind: 'start' | 'deposit' | 'reset'; amount: number }
export interface MarketSetting { lev: number; mode: MarginMode }

export const START_BALANCE = 1000
export const TAKER = 0.00045
export const MAKER = 0.00015
const KEY = 'blackbird.paper.v1'

/** Maintenance margin rate: half the initial margin at max leverage (Hyperliquid's rule). */
export const mmr = (sym: string) => 1 / (2 * marketBy(sym).maxLev)
const dir = (s: Side) => (s === 'buy' ? 1 : -1)
const opp = (s: Side): Side => (s === 'buy' ? 'sell' : 'buy')

type Result = { status: 'filled' | 'resting' | 'rejected'; msg: string }
type L = () => void

class Account {
  balance = START_BALANCE
  positions: Position[] = []
  orders: Order[] = []
  fills: Fill[] = []
  funding: FundingEvt[] = []
  ledger: LedgerEvt[] = [{ t: Date.now(), kind: 'start', amount: START_BALANCE }]
  settings: Record<string, MarketSetting> = {}
  private lastFundingHour = Math.floor(Date.now() / 3600e3)
  private id = 1
  private ls = new Set<L>()
  private saveTimer = 0
  version = 0

  constructor() {
    this.load()
    store.subscribe(() => this.onMarket())
  }
  subscribe = (f: L) => { this.ls.add(f); return () => { this.ls.delete(f) } }
  getVersion = () => this.version
  private emit(save = true) {
    this.version++
    this.ls.forEach(f => f())
    if (save) { clearTimeout(this.saveTimer); this.saveTimer = window.setTimeout(() => this.save(), 300) }
  }

  // ---- persistence ----
  private save() {
    try {
      const { balance, positions, orders, fills, funding, ledger, settings, lastFundingHour, id } = this
      localStorage.setItem(KEY, JSON.stringify({ v: 1, balance, positions, orders, fills: fills.slice(0, 500), funding: funding.slice(0, 500), ledger, settings, lastFundingHour, id }))
    } catch { /* storage unavailable: account lasts for this visit */ }
  }
  private load() {
    try {
      const d = JSON.parse(localStorage.getItem(KEY) ?? 'null')
      if (d?.v !== 1) return
      const known = (x: { sym: string }) => MARKETS.some(m => m.symbol === x.sym)
      Object.assign(this, {
        balance: d.balance, positions: d.positions.filter(known), orders: d.orders.filter(known), fills: d.fills, funding: d.funding,
        ledger: d.ledger, settings: d.settings ?? {}, id: d.id ?? 1,
        lastFundingHour: Math.floor(Date.now() / 3600e3), // hours spent away are not charged: we don't know their rates
      })
    } catch { /* ignore corrupt state */ }
  }

  deposit(amount: number) {
    if (!(amount > 0)) return
    this.balance += amount
    this.ledger.unshift({ t: Date.now(), kind: 'deposit', amount })
    this.emit()
  }
  reset(amount = START_BALANCE) {
    Object.assign(this, { balance: amount, positions: [], orders: [], fills: [], funding: [] })
    this.ledger = [{ t: Date.now(), kind: 'reset', amount }]
    this.emit()
  }

  // ---- settings ----
  setting(sym: string): MarketSetting {
    return this.settings[sym] ?? { lev: Math.min(10, marketBy(sym).maxLev), mode: 'cross' }
  }
  /** Returns an error, or null. */
  setSetting(sym: string, s: Partial<MarketSetting>): string | null {
    const cur = this.setting(sym)
    const pos = this.position(sym)
    if (s.mode && s.mode !== cur.mode && (pos || this.orders.some(o => o.sym === sym))) return 'Close the position and orders in this market to change margin mode'
    const lev = Math.max(1, Math.min(marketBy(sym).maxLev, Math.round(s.lev ?? cur.lev)))
    this.settings[sym] = { lev, mode: s.mode ?? cur.mode }
    if (pos && lev !== pos.lev) {
      // Re-margin an open position at the new leverage; refuse if it would need more than is free.
      const need = (pos.entry * pos.size) / lev
      if (need - pos.margin > this.available() + 1e-9) { this.settings[sym] = cur; return 'Not enough free margin for that leverage' }
      pos.lev = lev
      pos.margin = need
    }
    this.emit()
    return null
  }

  // ---- valuation ----
  mark(sym: string) { return markOf(sym) }
  position(sym: string) { return this.positions.find(p => p.sym === sym) }
  upnl(p: Position) { return (this.mark(p.sym) - p.entry) * p.size * dir(p.side) }
  notional(p: Position) { return this.mark(p.sym) * p.size }
  roe(p: Position) { return this.upnl(p) / ((p.entry * p.size) / p.lev) }
  equity() { return this.balance + this.positions.reduce((a, p) => a + this.upnl(p), 0) }
  orderMargin() { return this.orders.filter(o => !o.reduceOnly).reduce((a, o) => a + ((o.px ?? o.trigger ?? this.mark(o.sym)) * o.size) / o.lev, 0) }
  cross() { return this.positions.filter(p => p.mode === 'cross') }
  isolated() { return this.positions.filter(p => p.mode === 'isolated') }
  /** Equity backing cross positions: balance minus isolated collateral plus cross unrealized PnL. */
  crossEquity() {
    return this.balance - this.isolated().reduce((a, p) => a + p.margin, 0) + this.cross().reduce((a, p) => a + this.upnl(p), 0)
  }
  crossMaint() { return this.cross().reduce((a, p) => a + this.notional(p) * mmr(p.sym), 0) }
  usedMargin() { return this.positions.reduce((a, p) => a + p.margin, 0) + this.orderMargin() }
  available() {
    const free = this.crossEquity() - this.cross().reduce((a, p) => a + p.margin, 0) - this.orderMargin()
    return Math.max(0, free)
  }
  liq(p: Position) {
    const m = mmr(p.sym), d = dir(p.side)
    if (p.mode === 'isolated') {
      // margin + (L − entry)·size·d = L·size·m
      const px = (p.margin / p.size - p.entry * d) / (m - d)
      return px > 0 ? px : NaN
    }
    // Other cross positions held constant; move this one's mark until cross equity = maintenance.
    const slack = this.crossEquity() - this.crossMaint()
    const mark = this.mark(p.sym)
    const px = mark - slack / (p.size * (d - m))
    return px > 0 ? px : NaN
  }

  // ---- matching ----
  /** Walk the live book for a taker order. Returns VWAP of what can fill, or null. */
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
    return filled > 1e-12 ? { filled, px: cost / filled } : null
  }
  private crosses(sym: string, side: Side, px: number) {
    const st = store.state(sym)
    const best = side === 'buy' ? st.book.asks[0]?.px : st.book.bids[0]?.px
    return best != null && (side === 'buy' ? best <= px : best >= px)
  }

  /** Called after the exchange has verified the gateway record. */
  execute(o: OrderIntent): Result {
    const m = marketBy(o.sym)
    const mark = this.mark(o.sym)
    const rej = (msg: string): Result => ({ status: 'rejected', msg })
    if (!mark) return rej('No market data yet')
    if (!(o.size >= m.sizeStep)) return rej(`Minimum size is ${m.sizeStep} ${m.base}`)
    if ((o.type === 'limit' || o.type === 'stop_limit') && !(o.px! > 0)) return rej('Enter a price')
    if ((o.type === 'stop_market' || o.type === 'stop_limit') && !(o.trigger! > 0)) return rej('Enter a trigger price')
    if (o.type === 'stop_market' || o.type === 'stop_limit') {
      if (o.side === 'buy' ? o.trigger! <= mark : o.trigger! >= mark) return rej(`Trigger must be ${o.side === 'buy' ? 'above' : 'below'} the mark price for a ${o.side} stop`)
    }
    const pos = this.position(o.sym)
    if (pos && pos.mode !== o.mode) return rej(`Position is ${pos.mode}; switch margin mode to match`)
    if (o.reduceOnly && (!pos || pos.side === o.side)) return rej('Reduce-only order would increase position')
    for (const [k, v] of [['take-profit', o.tp], ['stop-loss', o.sl]] as const) {
      if (v == null) continue
      const ref = o.px ?? o.trigger ?? mark
      const above = (k === 'take-profit') === (o.side === 'buy')
      if (above ? v <= ref : v >= ref) return rej(`Take-profit / stop-loss on the wrong side of the entry price`)
    }
    if (o.type === 'limit' && o.tif === 'ALO' && this.crosses(o.sym, o.side, o.px!)) return rej('Post-only order would take liquidity')
    // Market orders are checked at the price they would actually fill at (walking the book).
    const ref = o.px ?? o.trigger ?? (this.sweep(o.sym, o.side, o.size)?.px || mark)
    const opening = !pos || pos.side === o.side ? o.size : Math.max(0, o.size - pos.size)
    const need = (opening * ref) / o.lev + opening * ref * TAKER
    const have = this.available()
    if (!o.reduceOnly && need > have + 1e-9) return rej(`Insufficient margin: needs ${need.toFixed(2)} USDC (incl. fee), available ${have.toFixed(2)} USDC. Lower the size or raise leverage.`)

    if (o.type === 'market') return this.take(o, undefined, 'order')
    if (o.type === 'limit') {
      if (this.crosses(o.sym, o.side, o.px!)) {
        const r = this.take(o, o.px, 'order')
        if (r.status === 'rejected') return r
        const rest = o.size - this.lastFilled
        if (rest > 1e-12 && o.tif === 'GTC') { this.rest({ ...o, size: rest }); return { status: 'filled', msg: 'Partially filled, rest on book' } }
        return rest > 1e-12 ? { status: 'filled', msg: `Filled ${+this.lastFilled.toFixed(8)}, rest cancelled (IOC)` } : r
      }
      if (o.tif === 'IOC') return rej('IOC order could not fill at that price')
      this.rest(o)
      return { status: 'resting', msg: 'Resting on book' }
    }
    this.rest(o)
    return { status: 'resting', msg: `Stop waiting for mark ${o.side === 'buy' ? '≥' : '≤'} ${o.trigger}` }
  }

  private lastFilled = 0
  /** Taker fill (market, marketable limit, triggered stop). */
  private take(o: Pick<OrderIntent, 'sym' | 'side' | 'size' | 'lev' | 'mode' | 'reduceOnly' | 'tp' | 'sl'>, limit: number | undefined, reason: FillReason): Result {
    this.lastFilled = 0
    let size = o.size
    if (o.reduceOnly) {
      const pos = this.position(o.sym)
      if (!pos || pos.side === o.side) return { status: 'rejected', msg: 'Reduce-only order would increase position' }
      size = Math.min(size, pos.size)
    }
    const hit = this.sweep(o.sym, o.side, size, limit)
    if (!hit) return { status: 'rejected', msg: 'No liquidity in book at that price' }
    this.fill(o.sym, o.side, hit.px, hit.filled, o.lev, o.mode, 'taker', reason, o.tp, o.sl)
    this.lastFilled = hit.filled
    return { status: 'filled', msg: hit.filled < size - 1e-12 ? `Partially filled ${+hit.filled.toFixed(8)} (book depth)` : 'Filled' }
  }

  private rest(o: OrderIntent) {
    const { sym, side, px, trigger, size, lev, mode, reduceOnly, tif, tp, sl } = o
    this.orders.unshift({ id: this.id++, sym, side, type: o.type as Order['type'], px, trigger, size, lev, mode, reduceOnly, tif, tp, sl, t: Date.now() })
    this.emit()
  }

  cancel(id: number) { this.orders = this.orders.filter(o => o.id !== id); this.emit() }
  cancelAll(sym?: string) { this.orders = this.orders.filter(o => sym && o.sym !== sym); this.emit() }

  /** Change a resting order's price, trigger or size. Returns an error, or null. */
  modify(id: number, ch: { px?: number; trigger?: number; size?: number }): string | null {
    const o = this.orders.find(x => x.id === id)
    if (!o) return 'Order not found'
    const next = { ...o, ...ch }
    if (!(next.size >= marketBy(o.sym).sizeStep)) return 'Size too small'
    if (next.px != null && !(next.px > 0)) return 'Enter a price'
    if (next.type === 'limit' && next.tif === 'ALO' && this.crosses(o.sym, o.side, next.px!)) return 'Post-only order would take liquidity'
    const extra = (((next.px ?? next.trigger!) * next.size) - ((o.px ?? o.trigger!) * o.size)) / o.lev
    if (!o.reduceOnly && extra > this.available() + 1e-9) return `Insufficient margin: needs ${extra.toFixed(2)} more USDC, available ${this.available().toFixed(2)} USDC`
    Object.assign(o, ch)
    this.emit()
    return null
  }

  setTpSl(sym: string, tp?: number, sl?: number): string | null {
    const p = this.position(sym)
    if (!p) return 'No position'
    const mark = this.mark(sym)
    if (tp != null && (p.side === 'buy' ? tp <= mark : tp >= mark)) return `Take-profit must be ${p.side === 'buy' ? 'above' : 'below'} the mark price`
    if (sl != null && (p.side === 'buy' ? sl >= mark : sl <= mark)) return `Stop-loss must be ${p.side === 'buy' ? 'below' : 'above'} the mark price`
    p.tp = tp; p.sl = sl
    this.emit()
    return null
  }

  private fill(sym: string, side: Side, px: number, size: number, lev: number, mode: MarginMode, liquidity: 'taker' | 'maker', reason: FillReason, tp?: number, sl?: number) {
    const fee = px * size * (liquidity === 'taker' ? TAKER : MAKER)
    let pnl = 0
    const i = this.positions.findIndex(p => p.sym === sym)
    const p = this.positions[i]
    if (!p) {
      this.positions.unshift({ sym, side, size, entry: px, lev, mode, margin: (px * size) / lev, tp, sl, funding: 0, opened: Date.now() })
    } else if (p.side === side) {
      p.entry = (p.entry * p.size + px * size) / (p.size + size)
      p.size += size
      p.margin += (px * size) / p.lev
      if (tp != null) p.tp = tp
      if (sl != null) p.sl = sl
    } else {
      const closed = Math.min(p.size, size)
      pnl = (px - p.entry) * closed * dir(p.side)
      const rest = size - closed
      p.margin *= (p.size - closed) / p.size
      p.size -= closed
      if (p.size <= 1e-12) {
        this.positions.splice(i, 1)
        if (rest > 1e-12) this.positions.unshift({ sym, side, size: rest, entry: px, lev, mode, margin: (px * rest) / lev, tp, sl, funding: 0, opened: Date.now() })
        this.orders = this.orders.filter(o => !(o.sym === sym && o.reduceOnly)) // nothing left to reduce
      }
    }
    this.balance = Math.max(0, this.balance + pnl - fee)
    this.fills.unshift({ id: this.id++, sym, side, px, size, fee, pnl, t: Date.now(), liquidity, reason })
    this.emit()
  }

  /** Close part or all of a position at market (reason close/tp/sl/liquidation). */
  closeAtMarket(sym: string, frac = 1, reason: FillReason = 'close'): Result {
    const p = this.position(sym)
    if (!p) return { status: 'rejected', msg: 'No position' }
    const m = marketBy(sym)
    const size = frac >= 1 ? p.size : Math.max(m.sizeStep, Math.floor((p.size * frac) / m.sizeStep) * m.sizeStep)
    const hit = this.sweep(sym, opp(p.side), size)
    // A liquidation or stop always closes: fall back to mark if the book is thin.
    const px = hit && hit.filled >= size - 1e-12 ? hit.px : reason === 'close' ? NaN : this.mark(sym)
    if (!Number.isFinite(px)) return { status: 'rejected', msg: 'Not enough liquidity in book' }
    this.fill(sym, opp(p.side), px, Math.min(size, p.size), p.lev, p.mode, 'taker', reason)
    return { status: 'filled', msg: 'Closed' }
  }

  // ---- every market update ----
  private onMarket() {
    if (!this.positions.length && !this.orders.length) return
    const now = Date.now()

    // Resting limits and stops.
    for (const o of [...this.orders]) {
      if (!this.orders.includes(o)) continue
      const st = store.state(o.sym)
      const mark = this.mark(o.sym)
      if (!mark) continue
      if (o.type === 'stop_market' || o.type === 'stop_limit') {
        if (o.side === 'buy' ? mark < o.trigger! : mark > o.trigger!) continue
        this.orders = this.orders.filter(x => x !== o)
        if (o.type === 'stop_market') this.take(o, undefined, 'stop')
        else if (this.crosses(o.sym, o.side, o.px!)) this.take(o, o.px, 'stop')
        else this.orders.unshift({ ...o, type: 'limit', trigger: undefined, id: this.id++, t: now })
        continue
      }
      const bestOpp = o.side === 'buy' ? st.book.asks[0]?.px : st.book.bids[0]?.px
      const last = st.trades[0]?.px
      const crossed = (px?: number) => px != null && (o.side === 'buy' ? px <= o.px! : px >= o.px!)
      if (crossed(bestOpp) || crossed(last)) {
        this.orders = this.orders.filter(x => x !== o)
        let size = o.size
        if (o.reduceOnly) { const p = this.position(o.sym); if (!p || p.side === o.side) continue; size = Math.min(size, p.size) }
        this.fill(o.sym, o.side, o.px!, size, o.lev, o.mode, 'maker', 'order', o.tp, o.sl)
      }
    }

    // Position take-profit / stop-loss on mark.
    for (const p of [...this.positions]) {
      const mark = this.mark(p.sym)
      if (!mark) continue
      const up = p.side === 'buy'
      if (p.tp != null && (up ? mark >= p.tp : mark <= p.tp)) this.closeAtMarket(p.sym, 1, 'tp')
      else if (p.sl != null && (up ? mark <= p.sl : mark >= p.sl)) this.closeAtMarket(p.sym, 1, 'sl')
    }

    // Liquidation: isolated per position, cross as a group.
    for (const p of this.isolated()) {
      if (p.margin + this.upnl(p) < this.notional(p) * mmr(p.sym)) this.closeAtMarket(p.sym, 1, 'liquidation')
    }
    if (this.cross().length && this.crossEquity() < this.crossMaint()) {
      for (const p of this.cross()) this.closeAtMarket(p.sym, 1, 'liquidation')
    }

    // Hourly funding at the live rate (Hyperliquid pays funding every hour).
    const hour = Math.floor(now / 3600e3)
    if (hour > this.lastFundingHour) {
      this.lastFundingHour = hour
      for (const p of this.positions) {
        const rate = store.state(p.sym).ticker.funding
        const amount = this.notional(p) * rate * dir(p.side) // positive = paid by this account
        p.funding += amount
        this.balance = Math.max(0, this.balance - amount)
        this.funding.unshift({ t: now, sym: p.sym, rate, size: p.size, side: p.side, amount })
      }
      this.emit()
      return
    }
    this.emit(false) // marks moved: re-render without saving
  }
}

export const account = new Account()
