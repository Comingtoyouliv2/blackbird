import type { Side } from '../feed'

export interface OrderIntent {
  sym: string
  side: Side
  type: 'market' | 'limit'
  px?: number
  size: number
  lev: number
  reduceOnly: boolean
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
  return JSON.stringify([e.gateway, e.session, e.seq, e.ts, p.sym, p.side, p.type, p.px ?? null, p.size, p.lev, p.reduceOnly])
}

export const now = () => performance.timeOrigin + performance.now()

export const b64 = (buf: ArrayBuffer) => btoa(String.fromCharCode(...new Uint8Array(buf)))
export const unb64 = (s: string) => Uint8Array.from(atob(s), c => c.charCodeAt(0))
