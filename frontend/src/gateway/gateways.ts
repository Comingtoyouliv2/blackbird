// Order gateways that can be swapped in the UI to compare their latency cost.
import { b64, canonical, now, type Envelope, type Gateway, type OrderIntent } from './types'

const enc = new TextEncoder()
const ECDSA = { name: 'ECDSA', namedCurve: 'P-256' } as const
const SIGN = { name: 'ECDSA', hash: 'SHA-256' } as const
const rid = () => crypto.randomUUID?.() ?? Math.random().toString(36).slice(2)

/** Baseline: host clock, no authentication. The exchange can only check sequence numbers. */
class PlainGateway implements Gateway {
  id = 'plain' as const
  label = 'Plain'
  detail = 'Ordinary gateway. Host clock, no signature. Latency baseline.'
  private session = ''
  private seq = 0
  unavailable() { return null }
  async open() { this.session = rid(); this.seq = 0; return { session: this.session, key: null } }
  async record(payload: OrderIntent): Promise<Envelope> {
    return { gateway: this.id, session: this.session, seq: ++this.seq, ts: now(), payload }
  }
}

/** Software stand-in for the TEE path: same record format and checks, key held in the browser. */
class SignedGateway implements Gateway {
  id = 'signed' as const
  label = 'Signed (software)'
  detail = 'Session key in the browser (WebCrypto ECDSA P-256). Same checks as the TEE path, without the enclave.'
  private session = ''
  private seq = 0
  private key: CryptoKeyPair | null = null
  unavailable() { return crypto.subtle ? null : 'WebCrypto needs a secure context (https or localhost)' }
  async open() {
    this.key = await crypto.subtle.generateKey(ECDSA, false, ['sign', 'verify'])
    this.session = rid(); this.seq = 0
    return { session: this.session, key: this.key.publicKey }
  }
  async record(payload: OrderIntent): Promise<Envelope> {
    const e = { gateway: this.id, session: this.session, seq: ++this.seq, ts: now(), payload }
    const sig = await crypto.subtle.sign(SIGN, this.key!.privateKey, enc.encode(canonical(e)))
    return { ...e, sig: b64(sig) }
  }
}

/**
 * TEE gateway running in the backend (not built yet). Expected API at VITE_TEE_GATEWAY_URL:
 *   POST /session -> { session, publicKeyJwk, attestation }
 *   POST /record  { payload } -> Envelope (gateway 'tee', ts read inside the enclave, sig as above)
 */
class TeeGateway implements Gateway {
  id = 'tee' as const
  label = 'TEE (backend)'
  detail = 'Remote attested gateway. Records and signs inside the enclave. Needs the backend.'
  private url = import.meta.env.VITE_TEE_GATEWAY_URL as string | undefined
  unavailable() { return this.url ? null : 'Set VITE_TEE_GATEWAY_URL once the backend gateway exists' }
  async open() {
    const r = await fetch(`${this.url}/session`, { method: 'POST' })
    const s = await r.json()
    const key = await crypto.subtle.importKey('jwk', s.publicKeyJwk, ECDSA, false, ['verify'])
    // TODO: verify s.attestation against the approved enclave measurement before trusting key.
    return { session: s.session, key, attestation: s.attestation }
  }
  async record(payload: OrderIntent): Promise<Envelope> {
    const r = await fetch(`${this.url}/record`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ payload }) })
    if (!r.ok) throw new Error(`gateway ${r.status}`)
    return r.json()
  }
}

export const GATEWAYS: Gateway[] = [new PlainGateway(), new SignedGateway(), new TeeGateway()]
