// Picks the data source: live Hyperliquid feed, or the simulator if it can't connect.
import { HyperliquidSource } from './hyperliquid'
import { SimSource } from './sim'
import { store } from './store'

export { store, markOf } from './store'
export type { Side, Level, Trade, Bar } from './store'

interface Source { watch(sym: string): void; watchBars(sym: string, tf: string): void; setGroup?(sym: string, group: number): void }
let source: Source | null = null
let pending: { sym?: string; bars?: [string, string]; group?: [string, number] } = {}

const forceSim = new URLSearchParams(location.search).has('sim')

async function boot() {
  const hl = new HyperliquidSource()
  if (!forceSim && (await hl.start())) {
    source = hl
  } else {
    const sim = new SimSource()
    sim.start()
    store.note = forceSim ? '' : 'Live feed unreachable here'
    source = sim
  }
  if (pending.sym) source.watch(pending.sym)
  if (pending.bars) source.watchBars(...pending.bars)
  if (pending.group) source.setGroup?.(...pending.group)
  store.notify()
}
boot()

export const feed = {
  watch(sym: string) { pending.sym = sym; source?.watch(sym) },
  watchBars(sym: string, tf: string) { pending.bars = [sym, tf]; source?.watchBars(sym, tf) },
  /** Price step shown in the order book. */
  setGroup(sym: string, group: number) { pending.group = [sym, group]; source?.setGroup?.(sym, group) },
}
