import { Suspense, use, useEffect, useId, useState } from 'react'
import { MemoryRouter, Link } from 'react-router'

export function App() {
  const [count, set] = useState(0)
  useEffect(() => { window.hydrated = true }, [])
  return <MemoryRouter>
    <Link to="/a">route</Link>
    <button id={useId()} onClick={() => set(n => n + 1)}>count {count}</button>
    <input defaultValue="server" />
  </MemoryRouter>
}

function Counter({ name }) {
  const [count, setCount] = useState(0)
  return <button id={name} onClick={() => setCount(n => n + 1)}>{name + count}</button>
}
function LazyContent({ ready }) {
  if (ready) use(ready)
  return <Counter name="revealed" />
}
export function Progressive({ ready }) {
  return <section>
    <Counter name="shell" />
    <Suspense fallback={<i>waiting</i>}><LazyContent ready={ready} /></Suspense>
  </section>
}
