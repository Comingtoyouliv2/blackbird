import { useSyncExternalStore } from 'react'
import { store } from './feed'
import { account } from './account'
import { latency } from './gateway/latency'

/** Re-render on every market-data update. */
export const useFeed = () => useSyncExternalStore(store.subscribe, store.getVersion)
/** Re-render on account changes. */
export const useAccount = () => useSyncExternalStore(account.subscribe, account.getVersion)
/** Re-render on new latency records. */
export const useLatency = () => useSyncExternalStore(latency.subscribe, latency.getVersion)

export const fmt = (v: number, d = 2) =>
  Number.isFinite(v) ? v.toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d }) : '—'

export const compact = (v: number) =>
  Number.isFinite(v) && v ? '$' + Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 2 }).format(v) : '—'

export const signed = (v: number, d = 2) => (Number.isFinite(v) ? (v >= 0 ? '+' : '−') + fmt(Math.abs(v), d) : '—')

export const time = (t: number) => new Date(t).toLocaleTimeString('en-GB', { hour12: false })

/** Milliseconds with sensible precision. */
export const ms = (v: number) => (Number.isFinite(v) ? (v < 1 ? v.toFixed(3) : v < 100 ? v.toFixed(2) : v.toFixed(0)) + ' ms' : '—')
