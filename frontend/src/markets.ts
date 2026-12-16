// Markets with a real public feed on Hyperliquid. Tick/size/leverage are refreshed from
// Hyperliquid's `meta` endpoint at startup when the live feed is reachable.

export interface Market {
  symbol: string // display symbol
  coin: string // Hyperliquid coin name
  base: string
  name: string
  tick: number // display/grouping tick
  sizeStep: number
  maxLev: number
  simPrice: number // starting price for the offline simulator only
}

export const MARKETS: Market[] = [
  { symbol: 'BTC-PERP', coin: 'BTC', base: 'BTC', name: 'Bitcoin', tick: 1, sizeStep: 0.00001, maxLev: 40, simPrice: 97000 },
  { symbol: 'ETH-PERP', coin: 'ETH', base: 'ETH', name: 'Ethereum', tick: 0.1, sizeStep: 0.0001, maxLev: 25, simPrice: 3600 },
  { symbol: 'SOL-PERP', coin: 'SOL', base: 'SOL', name: 'Solana', tick: 0.01, sizeStep: 0.01, maxLev: 20, simPrice: 210 },
  { symbol: 'HYPE-PERP', coin: 'HYPE', base: 'HYPE', name: 'Hyperliquid', tick: 0.001, sizeStep: 0.01, maxLev: 10, simPrice: 25 },
]

export const marketBy = (sym: string) => MARKETS.find(m => m.symbol === sym)!

// Chart timeframe -> seconds. Keys are also Hyperliquid candle intervals (lower-cased 1D -> 1d).
export const TIMEFRAMES: Record<string, number> = { '1m': 60, '5m': 300, '15m': 900, '1h': 3600, '4h': 14400, '1D': 86400 }

export const roundTo = (v: number, step: number) => Math.round(v / step) * step
export const decimals = (step: number) => Math.max(0, Math.ceil(-Math.log10(step) - 1e-9))

/** Hyperliquid prices carry at most 5 significant figures; pick a display tick from the price. */
export function tickFor(px: number) {
  const mag = Math.floor(Math.log10(px))
  return Math.max(10 ** (mag - 4), 1e-6)
}
