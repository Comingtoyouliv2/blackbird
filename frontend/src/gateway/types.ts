import type { Side } from '../feed'

export type OrderType = 'market' | 'limit' | 'stop_market' | 'stop_limit'
export type Tif = 'GTC' | 'IOC' | 'ALO'
export type MarginMode = 'cross' | 'isolated'

export interface OrderIntent {
  sym: string
  side: Side
  type: OrderType
  px?: number // limit price (limit, stop_limit)
  trigger?: number // trigger price (stop_market, stop_limit)
  size: number
  lev: number
  mode: MarginMode
  reduceOnly: boolean
  tif: Tif
  tp?: number // take-profit price set on the position once filled
  sl?: number // stop-loss price set on the position once filled
}

/** What a gateway hands to the exchange: the order plus when it was recorded, bound together. */
export interface Envelope {
  gateway: GatewayId
  session: string
  seq: number
  ts: number // gateway clock reading when the order was recorded (epoch ms, sub-ms precision)
  payload: OrderIntent
  sig?: string // base64 ECDSA P-256 / SHA-256 signature (IEEE P1363 r||s) over canonical(envelope without sig)
}

export type GatewayId = 'plain' | 'signed' | 'tee'

export interface Gateway {
  id: GatewayId
  label: string
  detail: string
  /** Null if usable, or why not. */
  unavailable(): string | null
  /** Establish trust / session with the exchange. Returns the key the exchange should verify with. */
  open(): Promise<{ session: string; key: CryptoKey | null; attestation?: unknown }>
  record(intent: OrderIntent): Promise<Envelope>
}

/** Stable byte encoding of everything the signature covers. */
export function canonical(e: Omit<Envelope, 'sig'>) {
  const p = e.payload
  return JSON.stringify([e.gateway, e.session, e.seq, e.ts, p.sym, p.side, p.type, p.px ?? null, p.trigger ?? null, p.size, p.lev, p.mode, p.reduceOnly, p.tif, p.tp ?? null, p.sl ?? null])
}

export const now = () => performance.timeOrigin + performance.now()

export const b64 = (buf: ArrayBuffer) => btoa(String.fromCharCode(...new Uint8Array(buf)))
export const unb64 = (s: string) => Uint8Array.from(atob(s), c => c.charCodeAt(0))
