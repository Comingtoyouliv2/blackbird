import { useCallback, useEffect, useRef, useState } from 'react'
import { MARKETS, marketBy } from './markets'
import { feed } from './feed'
import { Header } from './components/Header'
import { MarketBar } from './components/MarketBar'
import { Chart } from './components/Chart'
import { Book } from './components/Book'
import { OrderForm } from './components/OrderForm'
import { AccountTables } from './components/AccountTables'

export default function App() {
  const [sym, setSym] = useState(MARKETS[0].symbol)
  const market = marketBy(sym)
  const [picked, setPicked] = useState<{ px: number } | null>(null)
  const [toast, setToast] = useState<{ msg: string; ok: boolean } | null>(null)
  const timer = useRef(0)
  const onToast = useCallback((msg: string, ok: boolean) => {
    setToast({ msg, ok })
    clearTimeout(timer.current)
    timer.current = window.setTimeout(() => setToast(null), 2600)
  }, [])
  const select = (s: string) => { setSym(s); setPicked(null) }
  useEffect(() => feed.watch(sym), [sym])

  return (
    <div className="app">
      <Header />
      <main className="grid">
        <MarketBar market={market} onSelect={select} />
        <Chart market={market} />
        <Book market={market} onPrice={px => setPicked({ px })} />
        <OrderForm market={market} pick={picked} onToast={onToast} />
        <AccountTables onSelect={select} onToast={onToast} />
      </main>
      {toast && <div className={`toast ${toast.ok ? 'ok' : 'err'}`} role="status">{toast.msg}</div>}
    </div>
  )
}
