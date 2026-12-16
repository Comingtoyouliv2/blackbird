// The order path: UI -> gateway (record) -> transport -> exchange (verify) -> paper matching.
// Every step is timestamped so gateways can be compared.
import { account } from '../account'
import { trust, transport, verify } from './exchange'
import { GATEWAYS } from './gateways'
import { latency, type Kind, type LatRec } from './latency'
import { now, type Envelope, type Gateway, type GatewayId, type OrderIntent } from './types'

let current: Gateway = GATEWAYS[0]
const opened = new Map<GatewayId, Promise<void>>()
let last: { gateway: GatewayId; wire: string; intent: OrderIntent } | null = null

export const gatewayNow = () => current
export function setGateway(id: GatewayId) { current = GATEWAYS.find(g => g.id === id)!; latency.emit() }
export const canTest = () => !!last && last.gateway === current.id

async function ensure(g: Gateway) {
  if (!opened.has(g.id)) {
    const p = g.open().then(s => trust(s.session, g.id, s.key))
    opened.set(g.id, p)
    p.catch(() => opened.delete(g.id))
  }
  await opened.get(g.id)
}

async function run(kind: Kind, intent: OrderIntent, mutate?: (wire: string, env: Envelope) => string) {
  const g = current
  const why = g.unavailable()
  if (why) return { ok: false, msg: why }
  try { await ensure(g) } catch (e) { return { ok: false, msg: `Gateway session failed: ${(e as Error).message}` } }

  const r: LatRec = latency.begin({ gateway: g.id, kind, sym: intent.sym, side: intent.side, type: intent.type, size: intent.size, created: now() })
  try {
    let wire: string
    if (kind === 'replayed') {
      wire = last!.wire
      r.recorded = now()
    } else {
      const env = await g.record(intent)
      r.recorded = now()
      r.gatewayTs = env.ts
      wire = JSON.stringify(env)
      if (mutate) wire = mutate(wire, env)
      else last = { gateway: g.id, wire, intent }
    }
    const got = await transport(wire)
    r.received = now()
    const v = await verify(got)
    r.verified = now()
    if (!v.ok) { r.verdict = 'rejected'; r.result = 'rejected'; r.reason = v.reason; return { ok: false, msg: v.reason } }
    r.verdict = 'accepted'
    if (kind !== 'valid') { r.result = 'accepted'; r.reason = 'Not detected'; return { ok: false, msg: `${kind === 'modified' ? 'Altered' : 'Replayed'} record was accepted (not detected)` } }
    const x = account.execute(v.env.payload)
    r.done = now()
    r.result = x.status
    if (x.status === 'rejected') r.reason = x.msg
    return { ok: x.status !== 'rejected', msg: x.msg }
  } catch (e) {
    r.result = 'rejected'; r.reason = (e as Error).message
    return { ok: false, msg: r.reason }
  } finally {
    latency.emit()
  }
}

export const submit = (intent: OrderIntent) => run('valid', intent)

/** Send the last record again, unchanged. A sound exchange rejects the reused sequence number. */
export const replayLast = () => run('replayed', last!.intent)

/** Record a copy of the last order, then multiply its size by 10 in transit. */
export const tamperTest = () =>
  run('modified', last!.intent, (_w, env) => JSON.stringify({ ...env, payload: { ...env.payload, size: env.payload.size * 10 } }))
