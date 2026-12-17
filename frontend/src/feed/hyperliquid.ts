// Live public market data from Hyperliquid (no API key).
// WebSocket: wss://api.hyperliquid.xyz/ws   REST: POST https://api.hyperliquid.xyz/info
import { MARKETS, TIMEFRAMES, marketBy, tickFor } from '../markets'
import { wallNow, onClockJump } from '../clock'
import { store, type Level, type Side, type Trade } from './store'

const WS_URL = import.meta.env.VITE_HL_WS ?? 'wss://api.hyperliquid.xyz/ws'
const INFO_URL = import.meta.env.VITE_HL_INFO ?? 'https://api.hyperliquid.xyz/info'

const DEPTH_MS = 200
const VIEW_MS = 500

/**
 * l2Book params that make Hyperliquid aggregate to `group` (null if it can't).
 * Hyperliquid prices have at most 5 significant figures; nSigFigs 2-5 rounds coarser and,
 * at 5 figures only, mantissa 2 or 5 gives steps of 2 or 5 units.
 */
export function bookParams(group: number, px: number): Record<string, number> | null {
  if (!(px > 0)) return null
  const mag = Math.floor(Math.log10(px))
  const near = (a: number, b: number) => Math.abs(a / b - 1) < 1e-6
  for (const m of [1, 2, 5]) if (near(group, m * 10 ** (mag - 4))) return m === 1 ? {} : { nSigFigs: 5, mantissa: m }
  for (const n of [4, 3, 2]) if (near(group, 10 ** (mag - n + 1))) return { nSigFigs: n }
  return null
}
const MAX_INFLIGHT = 3

const hlInterval = (tf: string) => (tf === '1D' ? '1d' : tf)

async function info<T>(body: unknown): Promise<T> {
  const r = await fetch(INFO_URL, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
  if (!r.ok) throw new Error(`info ${r.status}`)
  return r.json()
}

export class HyperliquidSource {
  private ws: WebSocket | null = null
  private subs = new Set<string>() // JSON of active subscriptions, re-sent on reconnect
  private ping = 0
  private pingAt = 0
  private seenTrades = new Set<string>() // first trades message per coin is a snapshot of old trades
  private retry = 0
  private bySymbolCoin = new Map(MARKETS.map(m => [m.coin, m.symbol]))
  private active = ''
  private activeTf = ''

  /** Resolves true once the socket opens, false if it can't within `ms`. */
  start(ms = 5000): Promise<boolean> {
    return new Promise(resolve => {
      let done = false
      const finish = (ok: boolean) => { if (!done) { done = true; resolve(ok) } }
      setTimeout(() => finish(false), ms)
      this.connect(finish)
      this.loadMeta().catch(() => {})
    })
  }

  private connect(onOpen?: (ok: boolean) => void) {
    let ws: WebSocket
    try { ws = new WebSocket(WS_URL) } catch { onOpen?.(false); return }
    this.ws = ws
    ws.onopen = () => {
      this.retry = 0
      store.status = 'live'
      store.source = 'Hyperliquid'
      store.note = ''
      this.send({ method: 'subscribe', subscription: { type: 'allMids' } })
      // Mark, oracle and funding for every market: needed for PnL, liquidation and funding of open positions.
      for (const m of MARKETS) this.send({ method: 'subscribe', subscription: { type: 'activeAssetCtx', coin: m.coin } })
      for (const s of this.subs) this.send({ method: 'subscribe', subscription: JSON.parse(s) })
      clearInterval(this.ping)
      const ping = () => { this.pingAt = performance.now(); this.send({ method: 'ping' }) }
      ping()
      this.ping = window.setInterval(ping, 1000)
      store.notify()
      onOpen?.(true)
    }
    ws.onmessage = e => {
      const t0 = performance.now()
      store.record('queue', t0 - e.timeStamp) // socket event queued -> handler runs
      if (this.onMessage(e.data) === false) return
      store.record('handle', performance.now() - t0) // parse + apply to store + React notify
      requestAnimationFrame(() => store.record('paint', performance.now() - t0)) // -> next frame
    }
    ws.onerror = () => onOpen?.(false)
    ws.onclose = () => {
      this.seenTrades.clear()
      clearInterval(this.ping)
      if (store.status !== 'live') return
      store.note = 'Reconnecting…'
      store.notify()
      setTimeout(() => this.connect(), Math.min(10000, 500 * 2 ** this.retry++))
    }
  }

  private send(msg: unknown) {
    if (this.ws?.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify(msg))
  }
  private sub(sub: Record<string, unknown>) {
    const k = JSON.stringify(sub)
    if (this.subs.has(k)) return
    this.subs.add(k)
    this.send({ method: 'subscribe', subscription: sub })
  }
  private unsub(sub: Record<string, unknown>) {
    const k = JSON.stringify(sub)
    if (!this.subs.delete(k)) return
    this.send({ method: 'unsubscribe', subscription: sub })
  }

  /** Stream book, trades and asset context for the market on screen. */
  watch(sym: string) {
    if (sym === this.active) return
    if (this.active) {
      this.lastBbo = 0
      store.state(this.active).bbo = { time: 0, recv: 0 }
      const c = marketBy(this.active).coin
      for (const type of ['l2Book', 'bbo', 'trades']) this.unsub({ type, coin: c })
    }
    this.active = sym
    this.pollDepth()
    const coin = marketBy(sym).coin
    for (const type of ['l2Book', 'bbo', 'trades']) this.sub({ type, coin })
  }

  /*
   * Full order book over REST. The WebSocket l2Book channel only pushes every 5-20 s, while the
   * REST snapshot is fresh on every request and the book changes about once per block (~200 ms).
   *
   * Hyperliquid limit: 1200 weight per IP per minute, l2Book = 2 -> at most 10 requests/s.
   * We send one request every DEPTH_MS (5/s = 600 weight/min, half the budget, leaving room for
   * candles, meta and a second tab), only for the market on screen, without waiting for the
   * previous answer (up to MAX_INFLIGHT), and drop answers older than what we already have.
   * On HTTP 429 we slow to 1 request/s for 30 s.
   */
  private depthTimer = 0
  private inflight = 0
  private slowUntil = 0
  private pollDepth() {
    clearTimeout(this.depthTimer)
    const tick = () => {
      const slow = performance.now() < this.slowUntil
      this.depthTimer = window.setTimeout(tick, slow ? 1000 : DEPTH_MS)
      if (this.inflight >= MAX_INFLIGHT || document.hidden) return
      const sym = this.active
      const sent = wallNow()
      this.inflight++
      fetch(INFO_URL, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ type: 'l2Book', coin: marketBy(sym).coin }) })
        .then(async r => {
          if (r.status === 429) { this.slowUntil = performance.now() + 30000; return }
          if (!r.ok) return
          const d = await r.json()
          const recv = wallNow()
          store.record('restRtt', recv - sent)
          if (sym !== this.active) return
          this.applyDepth(sym, d, recv, 'rest')
          store.notify()
        })
        .catch(() => {})
        .finally(() => { this.inflight-- })
    }
    tick()
  }

  /*
   * Coarser book for display when the user picks a bigger price step. Hyperliquid returns 20
   * levels per side at that step. 2 requests/s (240 weight/min) on top of the 5/s fine book.
   * Paper fills keep using the fine book.
   */
  private viewGroup = 0
  private viewTimer = 0
  setGroup(sym: string, group: number) {
    clearInterval(this.viewTimer)
    this.viewGroup = group
    const tick = () => {
      if (document.hidden || performance.now() < this.slowUntil) return
      const st = store.state(sym)
      const ref = st.book.asks[0]?.px ?? st.ticker.mark
      const params = bookParams(group, ref)
      if (!params || !Object.keys(params).length) { st.view = undefined; return }
      fetch(INFO_URL, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ type: 'l2Book', coin: marketBy(sym).coin, ...params }) })
        .then(async r => {
          if (r.status === 429) { this.slowUntil = performance.now() + 30000; return }
          if (!r.ok) return
          const d = await r.json()
          if (sym !== this.active || group !== this.viewGroup) return
          if (st.view && st.view.group === group && d.time <= st.view.time) return
          const lv = (ls: { px: string; sz: string }[]): Level[] => ls.map(l => ({ px: +l.px, sz: +l.sz }))
          st.view = { bids: lv(d.levels[0]), asks: lv(d.levels[1]), time: d.time, recv: wallNow(), group }
          store.notify()
        })
        .catch(() => {})
    }
    tick()
    this.viewTimer = window.setInterval(tick, VIEW_MS)
  }

  private applyDepth(sym: string, data: { time: number; levels: { px: string; sz: string }[][] }, recv: number, via: 'ws' | 'rest') {
    const st = store.state(sym)
    if (data.time <= st.depth.time) return // older than what we have
    if (st.depth.time && sym === this.active) store.record('bookGap', data.time - st.depth.time)
    const lv = (ls: { px: string; sz: string }[]): Level[] => ls.map(l => ({ px: +l.px, sz: +l.sz }))
    st.depth = { bids: lv(data.levels[0]), asks: lv(data.levels[1]), time: data.time, recv }
    st.depthVia = via
    store.merge(sym)
  }

  /** Load candle history over REST, then stream the open candle. */
  watchBars(sym: string, tf: string) {
    const m = marketBy(sym)
    const key = `${sym}|${tf}`
    if (this.activeTf && this.activeTf !== key) {
      const [s, t] = this.activeTf.split('|')
      this.unsub({ type: 'candle', coin: marketBy(s).coin, interval: hlInterval(t) })
    }
    this.activeTf = key
    this.sub({ type: 'candle', coin: m.coin, interval: hlInterval(tf) })
    const st = store.state(sym)
    if (st.barsReady.has(tf)) return
    const end = Date.now()
    const start = end - TIMEFRAMES[tf] * 1000 * 400
    info<HlCandle[]>({ type: 'candleSnapshot', req: { coin: m.coin, interval: hlInterval(tf), startTime: start, endTime: end } })
      .then(cs => {
        const bars = store.bars(sym, tf)
        bars.splice(0, bars.length, ...cs.map(toBar))
        st.barsReady.add(tf)
        store.notify()
      })
      .catch(() => {})
  }

  private async loadMeta() {
    const meta = await info<{ universe: { name: string; szDecimals: number; maxLeverage: number }[] }>({ type: 'meta' })
    for (const u of meta.universe) {
      const sym = this.bySymbolCoin.get(u.name)
      if (!sym) continue
      const m = marketBy(sym)
      m.sizeStep = 10 ** -u.szDecimals
      m.maxLev = u.maxLeverage
    }
    store.notify()
  }

  private lastBbo = 0

  constructor() {
    // Samples taken before the clock was re-anchored are off by the jump: start over.
    onClockJump(() => { store.feedLag.length = 0; store.ws.bboLag.length = 0 })
  }

  /** Returns false for messages that change nothing on screen. */
  private onMessage(raw: string): boolean | void {
    const recv = wallNow()
    let msg: { channel: string; data: any }
    try { msg = JSON.parse(raw) } catch { return }
    const { channel, data } = msg
    if (channel === 'pong') { store.record('rtt', performance.now() - this.pingAt); return false }
    if (channel === 'allMids') {
      const mids: Record<string, string> = data.mids ?? data
      for (const [coin, px] of Object.entries(mids)) {
        const sym = this.bySymbolCoin.get(coin)
        if (!sym) continue
        const st = store.state(sym)
        const p = +px
        if (!st.ticker.mark) st.ticker.mark = p
        if (!st.ticker.oracle) st.ticker.mark = p // until activeAssetCtx gives the real mark
        const m = marketBy(sym)
        if (m.tick !== tickFor(p) && p > 0) m.tick = tickFor(p)
      }
    } else if (channel === 'l2Book') {
      const sym = this.bySymbolCoin.get(data.coin)
      if (!sym) return
      this.applyDepth(sym, data, recv, 'ws')
    } else if (channel === 'bbo') {
      const sym = this.bySymbolCoin.get(data.coin)
      if (!sym) return
      const [b, a] = data.bbo as ({ px: string; sz: string } | null)[]
      const st = store.state(sym)
      if (st.bbo.time) { store.record('bboLag', recv - data.time); store.record('bboGap', recv - this.lastBbo) }
      this.lastBbo = recv
      st.bbo = { bid: b ? { px: +b.px, sz: +b.sz } : undefined, ask: a ? { px: +a.px, sz: +a.sz } : undefined, time: data.time, recv }
      store.merge(sym)
    } else if (channel === 'trades') {
      const list = data as { coin: string; side: string; px: string; sz: string; time: number; tid: number }[]
      if (!list.length) return
      const sym = this.bySymbolCoin.get(list[0].coin)
      if (!sym) return
      const snapshot = !this.seenTrades.has(list[0].coin)
      this.seenTrades.add(list[0].coin)
      const ts: Trade[] = list.map(t => ({ id: String(t.tid), px: +t.px, sz: +t.sz, side: (t.side === 'B' ? 'buy' : 'sell') as Side, t: t.time, recv }))
      ts.sort((a, b) => b.t - a.t)
      store.addTrades(sym, ts, !snapshot)
      for (const t of [...ts].reverse()) store.pushPrice(sym, t.px, t.t, t.sz, TIMEFRAMES)
    } else if (channel === 'activeAssetCtx') {
      const sym = this.bySymbolCoin.get(data.coin)
      if (!sym) return
      const c = data.ctx
      Object.assign(store.state(sym).ticker, {
        mark: +c.markPx, oracle: +c.oraclePx, prevDay: +c.prevDayPx, vol24: +c.dayNtlVlm, oi: +c.openInterest * +c.markPx, funding: +c.funding,
      })
    } else if (channel === 'candle') {
      const c = data as HlCandle
      const sym = this.bySymbolCoin.get(c.s)
      const tf = Object.keys(TIMEFRAMES).find(k => hlInterval(k) === c.i)
      if (!sym || !tf || !store.state(sym).barsReady.has(tf)) return
      const bars = store.bars(sym, tf)
      const b = toBar(c)
      const last = bars[bars.length - 1]
      if (last && last.time === b.time) Object.assign(last, b)
      else if (!last || b.time > last.time) bars.push(b)
    } else return
    store.notify()
  }
}

interface HlCandle { t: number; T: number; s: string; i: string; o: string; c: string; h: string; l: string; v: string; n: number }
const toBar = (c: HlCandle) => ({ time: Math.floor(c.t / 1000), open: +c.o, high: +c.h, low: +c.l, close: +c.c, volume: +c.v })
