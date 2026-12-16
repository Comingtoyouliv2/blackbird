// Offline simulator: used only when the live feed can't be reached (for example inside a
// sandboxed preview that blocks outside WebSockets). Writes the same shapes as the live feed.
import { MARKETS, TIMEFRAMES, marketBy, roundTo } from '../markets'
import { store, type Side } from './store'

const gauss = () => Math.sqrt(-2 * Math.log(Math.random() + 1e-12)) * Math.cos(2 * Math.PI * Math.random())
const VOL = 0.0004

export class SimSource {
  private mids = new Map<string, number>()
  private id = 1

  start() {
    store.status = 'simulated'
    store.source = 'Simulator'
    for (const m of MARKETS) {
      this.mids.set(m.symbol, m.simPrice)
      const t = store.state(m.symbol).ticker
      Object.assign(t, { mark: m.simPrice, oracle: m.simPrice, prevDay: m.simPrice * (1 + gauss() * 0.02), vol24: 1e8 * Math.random() + 1e7, oi: 2e8 * Math.random() + 1e7, funding: 0.0000125 })
    }
    setInterval(() => this.tick(), 400)
  }
  watch(_sym: string) {}

  watchBars(sym: string, tf: string) {
    const st = store.state(sym)
    if (st.barsReady.has(tf)) return
    const sec = TIMEFRAMES[tf]
    const m = marketBy(sym)
    const end = Math.floor(Date.now() / 1000 / sec) * sec
    const stepVol = VOL * Math.sqrt(sec / 0.4) * 0.18
    const closes = [this.mids.get(sym)!]
    for (let i = 1; i < 300; i++) closes.unshift(closes[0] * (1 - gauss() * stepVol))
    const bars = store.bars(sym, tf)
    bars.splice(0, bars.length, ...closes.map((c, i) => {
      const o = i ? closes[i - 1] : c
      const w = Math.abs(gauss()) * stepVol * 0.6
      return { time: end - (299 - i) * sec, open: o, close: c, high: Math.max(o, c) * (1 + w), low: Math.min(o, c) * (1 - w), volume: Math.exp(gauss() * 0.6 + 3) }
    }))
    st.barsReady.add(tf)
    void m
    store.notify()
  }

  private tick() {
    const now = Date.now()
    for (const m of MARKETS) {
      const st = store.state(m.symbol)
      const mid = this.mids.get(m.symbol)! * (1 + gauss() * VOL + (m.simPrice - this.mids.get(m.symbol)!) / m.simPrice * 0.002)
      this.mids.set(m.symbol, mid)
      st.ticker.mark = roundTo(mid, m.tick)
      st.ticker.oracle = roundTo(mid * (1 + gauss() * 5e-5), m.tick)
      const lv = (dir: 1 | -1) => Array.from({ length: 20 }, (_, i) => ({
        px: roundTo(mid + dir * (i + 0.5) * m.tick, m.tick),
        sz: roundTo(Math.exp(gauss() * 0.8) * 20000 / mid * (1 + i * 0.1), m.sizeStep) || m.sizeStep,
      }))
      st.book = { bids: lv(-1), asks: lv(1), time: now, recv: now }
      if (Math.random() < 0.7) {
        const side: Side = Math.random() < 0.5 ? 'buy' : 'sell'
        const px = side === 'buy' ? st.book.asks[0].px : st.book.bids[0].px
        const sz = roundTo(Math.exp(gauss() * 1.2 + 7) / px, m.sizeStep) || m.sizeStep
        store.addTrades(m.symbol, [{ id: 's' + this.id++, px, sz, side, t: now, recv: now }])
        store.pushPrice(m.symbol, px, now, sz, TIMEFRAMES)
      }
    }
    store.notify()
  }
}
