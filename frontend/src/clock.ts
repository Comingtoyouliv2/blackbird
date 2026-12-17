// Wall-clock time with sub-millisecond resolution.
//
// performance.timeOrigin + performance.now() drifts away from the real clock: on macOS the
// monotonic clock behind performance.now() stops while the computer sleeps, so after a 15 minute
// sleep every timestamp is 15 minutes behind and exchange-time comparisons go hugely negative.
// We anchor performance.now() to Date.now() and re-anchor whenever they disagree by > 20 ms.

let base = Date.now() - performance.now()
const listeners = new Set<(jump: number) => void>()

export function wallNow() {
  const p = performance.now()
  const b = Date.now() - p
  if (Math.abs(b - base) > 20) {
    const jump = b - base
    base = b
    listeners.forEach(f => f(jump))
  }
  return base + p
}

/** Called after the clock was re-anchored (e.g. the computer woke from sleep). */
export function onClockJump(f: (jump: number) => void) { listeners.add(f) }
