// Exchange-side verification of gateway records.
import { canonical, unb64, type Envelope, type GatewayId } from './types'

const enc = new TextEncoder()
const SIGN = { name: 'ECDSA', hash: 'SHA-256' } as const

interface Sess { gateway: GatewayId; key: CryptoKey | null; seen: Set<number> }
const sessions = new Map<string, Sess>()

export function trust(session: string, gateway: GatewayId, key: CryptoKey | null) {
  sessions.set(session, { gateway, key, seen: new Set() })
}

/** Parse a record off the wire and verify it. Rejects unknown sessions, bad signatures and reused sequence numbers. */
export async function verify(wire: string): Promise<{ ok: true; env: Envelope } | { ok: false; reason: string }> {
  let env: Envelope
  try { env = JSON.parse(wire) } catch { return { ok: false, reason: 'Malformed record' } }
  const s = sessions.get(env.session)
  if (!s || s.gateway !== env.gateway) return { ok: false, reason: 'Unknown session' }
  if (s.key) {
    if (!env.sig) return { ok: false, reason: 'Missing signature' }
    const { sig, ...rest } = env
    const good = await crypto.subtle.verify(SIGN, s.key, unb64(sig), enc.encode(canonical(rest)))
    if (!good) return { ok: false, reason: 'Bad signature (record altered)' }
  }
  if (s.seen.has(env.seq)) return { ok: false, reason: 'Replayed sequence number' }
  s.seen.add(env.seq)
  return { ok: true, env }
}

/**
 * Transport between gateway and exchange. There is no network hop yet (frontend only), so this
 * is an in-process async hand-off of the serialized record. A macrotask hop such as
 * MessageChannel was tried and measured ~13 ms, almost all of it waiting behind UI rendering,
 * which would hide the gateway cost being studied. Replace with the real channel once the
 * backend exists.
 */
export const transport = async (wire: string): Promise<string> => wire
