import { useEffect, useRef, useState } from 'react'
import { CandlestickSeries, ColorType, createChart, HistogramSeries, type IChartApi, type ISeriesApi, type UTCTimestamp } from 'lightweight-charts'
import { decimals, TIMEFRAMES, type Market } from '../markets'
import { feed, store, type Bar } from '../feed'

const UP = '#34c38f'
const DOWN = '#f6465d'
const toCandle = (b: Bar) => ({ time: b.time as UTCTimestamp, open: b.open, high: b.high, low: b.low, close: b.close })
const toVol = (b: Bar) => ({ time: b.time as UTCTimestamp, value: b.volume, color: b.close >= b.open ? 'rgba(52,195,143,0.22)' : 'rgba(246,70,93,0.22)' })

export function Chart({ market }: { market: Market }) {
  const box = useRef<HTMLDivElement>(null)
  const chart = useRef<IChartApi | null>(null)
  const candles = useRef<ISeriesApi<'Candlestick'> | null>(null)
  const vols = useRef<ISeriesApi<'Histogram'> | null>(null)
  const [tf, setTf] = useState('15m')
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    const c = createChart(box.current!, {
      autoSize: true,
      layout: { background: { type: ColorType.Solid, color: 'transparent' }, textColor: '#5f5f68', fontFamily: 'Geist, Inter, system-ui, sans-serif', fontSize: 11, attributionLogo: false },
      grid: { vertLines: { color: 'rgba(255,255,255,0.025)' }, horzLines: { color: 'rgba(255,255,255,0.025)' } },
      rightPriceScale: { borderColor: '#1d1d21', scaleMargins: { top: 0.08, bottom: 0.22 } },
      timeScale: { borderColor: '#1d1d21', timeVisible: true, rightOffset: 6, secondsVisible: false },
      crosshair: { mode: 0, vertLine: { color: '#3a3a40', labelBackgroundColor: '#27272c' }, horzLine: { color: '#3a3a40', labelBackgroundColor: '#27272c' } },
    })
    candles.current = c.addSeries(CandlestickSeries, { upColor: UP, downColor: DOWN, wickUpColor: UP, wickDownColor: DOWN, borderVisible: false })
    vols.current = c.addSeries(HistogramSeries, { priceScaleId: 'vol', priceFormat: { type: 'volume' }, lastValueVisible: false, priceLineVisible: false })
    c.priceScale('vol').applyOptions({ scaleMargins: { top: 0.84, bottom: 0 } })
    chart.current = c
    return () => c.remove()
  }, [])

  useEffect(() => {
    let loaded = false
    let len = 0
    candles.current!.setData([])
    vols.current!.setData([])
    setLoading(true)
    feed.watchBars(market.symbol, tf)
    const draw = () => {
      const st = store.state(market.symbol)
      if (!st.barsReady.has(tf)) return
      const bars = store.bars(market.symbol, tf)
      if (!bars.length) return
      if (!loaded) {
        candles.current!.applyOptions({ priceFormat: { type: 'price', precision: decimals(market.tick), minMove: market.tick } })
        const d = decimals(market.tick)
        chart.current!.applyOptions({ localization: { priceFormatter: (p: number) => p.toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d }) } })
        candles.current!.setData(bars.map(toCandle))
        vols.current!.setData(bars.map(toVol))
        chart.current!.timeScale().setVisibleLogicalRange({ from: bars.length - 120, to: bars.length + 6 })
        loaded = true
        setLoading(false)
      } else {
        // A new bar may have been pushed since the last draw; update from the last known index.
        for (let i = Math.max(0, len - 1); i < bars.length; i++) {
          candles.current!.update(toCandle(bars[i]))
          vols.current!.update(toVol(bars[i]))
        }
      }
      len = bars.length
    }
    draw()
    return store.subscribe(draw)
  }, [market, tf])

  return (
    <section className="panel chart">
      <div className="chart-tools">
        {Object.keys(TIMEFRAMES).map(k => (
          <button key={k} className={k === tf ? 'on' : ''} onClick={() => setTf(k)}>{k}</button>
        ))}
        <span className="chart-label">{market.symbol} · {tf}</span>
      </div>
      <div className="chart-box" ref={box}>{loading && <p className="loading">Loading candles…</p>}</div>
    </section>
  )
}
