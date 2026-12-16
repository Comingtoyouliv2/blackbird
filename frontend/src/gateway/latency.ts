// Per-order timing records for comparing gateways.
import type { GatewayId } from './types'

export type Kind = 'valid' | 'modified' | 'replayed'
export interface LatRec {
  id: number
  gateway: GatewayId
  kind: Kind
  sym: string
  side: string
  type: string
  size: number
  created: number // order created in the UI
  recorded?: number // gateway finished recording (clock read + signature)
  received?: number // exchange received the record
  verified?: number // exchange finished verification
  done?: number // matching finished (filled / resting / rejected)
  gatewayTs?: number // timestamp written into the record
  verdict?: 'accepted' | 'rejected' // exchange verification outcome
  result?: 'filled' | 'resting' | 'rejected' | 'accepted'
  reason?: string
}

export const STAGES = [
  ['record', 'created', 'recorded'],
  ['transport', 'recorded', 'received'],
  ['verify', 'received', 'verified'],
  ['match', 'verified', 'done'],
  ['total', 'created', 'verified'],
] as const

export const pct = (xs: number[], p: number) => {
  if (!xs.length) return NaN
  const s = [...xs].sort((a, b) => a - b)
  return s[Math.min(s.length - 1, Math.max(0, Math.ceil((p / 100) * s.length) - 1))]
}

type L = () => void
class Latency {
  recs: LatRec[] = []
  private id = 1
  private ls = new Set<L>()
  version = 0
  subscribe = (f: L) => { this.ls.add(f); return () => { this.ls.delete(f) } }
  getVersion = () => this.version
  emit() { this.version++; this.ls.forEach(f => f()) }

  begin(r: Omit<LatRec, 'id'>) { const rec = { id: this.id++, ...r }; this.recs.unshift(rec); return rec }

  stage(r: LatRec, s: (typeof STAGES)[number]) {
    const a = r[s[1]], b = r[s[2]]
    return a != null && b != null ? b - a : NaN
  }

  summary(g: GatewayId) {
    const rs = this.recs.filter(r => r.gateway === g && r.kind === 'valid' && r.verified != null)
    return {
      n: rs.length,
      stages: STAGES.map(s => {
        const xs = rs.map(r => this.stage(r, s)).filter(Number.isFinite)
        return { name: s[0], p50: pct(xs, 50), p99: pct(xs, 99) }
      }),
    }
  }

  detection(g: GatewayId) {
    const out: Record<Kind, { accepted: number; rejected: number }> = {
      valid: { accepted: 0, rejected: 0 }, modified: { accepted: 0, rejected: 0 }, replayed: { accepted: 0, rejected: 0 },
    }
    for (const r of this.recs) if (r.gateway === g && r.verdict) out[r.kind][r.verdict]++
    return out
  }

  csv() {
    const cols = ['id', 'gateway', 'kind', 'sym', 'side', 'type', 'size', 'created', 'gatewayTs', 'recorded', 'received', 'verified', 'done', 'verdict', 'result', 'reason'] as const
    return [cols.join(','), ...[...this.recs].reverse().map(r => cols.map(c => {
      const v = r[c]
      return typeof v === 'number' ? (Number.isInteger(v) ? v : v.toFixed(4)) : JSON.stringify(v ?? '')
    }).join(','))].join('\n')
  }
}

export const latency = new Latency()
