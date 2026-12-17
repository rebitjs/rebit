/** @jsxImportSource react */
import React, {
  Component,
  StrictMode,
  createContext,
  forwardRef,
  lazy,
  memo,
  Suspense,
  useState,
  useContext,
  useRef,
  useMemo,
  useCallback,
  useReducer,
  useLayoutEffect,
  useEffect,
  useId,
  useImperativeHandle,
  useSyncExternalStore,
  use,
  useActionState,
  useOptimistic,
  type ReactNode,
} from 'react'
import { createRoot, hydrateRoot } from 'react-dom/client'
import { flushSync, createPortal, useFormStatus } from 'react-dom'
import { renderToString } from 'react-dom/server'

const box = document.getElementById('app')!
const portal = document.getElementById('popup')!
const events: string[] = []
const Theme = createContext('default')
const listeners = new Set<() => void>()
let snapshot = 'start'
const subscribe = (fn: () => void) => {
  listeners.add(fn)
  return () => {
    listeners.delete(fn)
  }
}
const External = memo(function External() {
  const value = useSyncExternalStore(subscribe, () => snapshot)
  return (
    <i>
      {useContext(Theme)}-{value}
    </i>
  )
})
const Counter = forwardRef<{ increment(): void }, { step: number }>(({ step }, ref) => {
  const [count, dispatch] = useReducer((n: number, step: number) => n + step, 0)
  const increment = useCallback(() => dispatch(step), [step])
  const text = useMemo(() => String(count * 2), [count])
  const host = useRef<HTMLButtonElement>(null)
  useImperativeHandle(ref, () => ({ increment }), [increment])
  useLayoutEffect(() => {
    events.push('layout ' + host.current?.textContent)
    return () => {
      events.push('layout stop ' + text)
    }
  }, [text])
  useEffect(() => {
    events.push('effect ' + text)
    return () => {
      events.push('effect stop ' + text)
    }
  }, [text])
  return (
    <button id="inc" ref={host} onClick={increment}>
      {text}
    </button>
  )
})
class Label extends React.PureComponent<{ name: string }, { n: number }> {
  state = { n: 0 }
  componentDidMount() {
    events.push('class mount')
  }
  componentDidUpdate() {
    events.push('class update')
  }
  componentWillUnmount() {
    events.push('class unmount')
  }
  render() {
    return (
      <button id="class" onDoubleClick={() => this.setState(({ n }) => ({ n: n + 1 }))}>
        {this.props.name}
        {this.state.n}
      </button>
    )
  }
}
function App() {
  const [theme, setTheme] = useState('day')
  const [value, setValue] = useState('abc')
  const counter = useRef<{ increment(): void }>(null)
  return (
    <Theme.Provider value={theme}>
      <section>
        <button id="mode" onClick={() => setTheme(t => (t === 'day' ? 'night' : 'day'))}>
          toggle
        </button>
        <External />
        <Counter ref={counter} step={2} />
        <button id="imperative" onClick={() => counter.current?.increment()}>
          via ref
        </button>
        <Label name="click" />
        <input id="input" value={value} onChange={event => setValue(event.target.value.toUpperCase())} />
        <output>{value}</output>
        <select value={value} onChange={e => setValue(e.target.value)}>
          <option value="abc">initial</option>
          <option value="XYZ">changed</option>
        </select>
        <svg viewBox="0 0 20 20">
          <path strokeWidth={2} fillRule="evenodd" d="M1 1L4 4" />
        </svg>
        <div dangerouslySetInnerHTML={{ __html: '<strong>safe</strong>' }} />
        {createPortal(<Theme.Consumer>{color => <b>{color}</b>}</Theme.Consumer>, portal)}
      </section>
    </Theme.Provider>
  )
}
function Hydrated() {
  const id = useId()
  const [n, set] = useState(0)
  return (
    <article>
      <label htmlFor={id}>Count</label>
      <button id={id} onClick={() => set(n => n + 1)}>
        Total {n}
      </button>
    </article>
  )
}
class Catch extends Component<{ children: ReactNode }, { error?: string }> {
  state: { error?: string } = {}
  static getDerivedStateFromError(error: Error) {
    return { error: error.message }
  }
  render() {
    return this.state.error ?? this.props.children
  }
}
function Broken(): never {
  throw Error('caught')
}
let release!: () => void
const data = new Promise<string>(resolve => {
  release = () => resolve('ready')
})
const Delayed = lazy(async () => ({ default: () => <span>{use(data)}</span> }))
function Pending() {
  return <b>{useFormStatus().pending ? 'saving' : 'idle'}</b>
}
let first!: () => void, second!: () => void
const resources = [
  new Promise<string>(done => {
    first = () => done('first')
  }),
  new Promise<string>(done => {
    second = () => done('second')
  }),
]
function Part({ index }: { index: number }) {
  return <span>{use(resources[index])}</span>
}
let finishForm!: () => void
function Form() {
  const [value, setValue] = useState('')
  return (
    <form
      action={async (form: FormData) => {
        await new Promise<void>(resolve => {
          finishForm = resolve
        })
        setValue(String(form.get('name')))
      }}
    >
      <input name="name" defaultValue="test" />
      <button type="submit">save</button>
      <Pending />
      <output>{value}</output>
    </form>
  )
}
function ActionForm() {
  const [state, dispatch, pending] = useActionState(async (old: string, data: FormData) => {
    const edit = String(data.get('text'))
    optimistic(edit)
    await new Promise<void>(resolve => {
      finishForm = resolve
    })
    return old + edit
  }, '')
  const [visible, optimistic] = useOptimistic(state, (_old: string, next: string) => next + '...')
  return (
    <form action={dispatch}>
      <input name="text" defaultValue="input" />
      <button>send</button>
      <Pending />
      <i>{pending ? 'pending' : 'settled'}</i>
      <output>{visible}</output>
    </form>
  )
}
function Maybe({ id }: { id: string }) {
  const [shown, set] = useState(false)
  useLayoutEffect(() => {
    toggle.set(id, () => set(value => !value))
    return () => {
      toggle.delete(id)
    }
  }, [id])
  return shown ? <button>{id}</button> : null
}
const toggle = new Map<string, () => void>()
function ranges() {
  const handles: string[] = []
  const ref = React.createRef<any>()
  const keyed = (ids: string[]) =>
    render(
      React.createElement(
        React.Fragment as any,
        { ref },
        ids.map(id => <Maybe id={id} key={id} />)
      )
    )
  keyed(['a', 'b', 'c'])
  const empty = box.childNodes.length
  const handle = ref.current
  handle.addEventListener('click', (e: Event) => handles.push((e.target as Element).textContent!), {
    once: true,
  })
  const flip = (id: string) => flushSync(() => toggle.get(id)!())
  flip('b')
  const kept = box.firstChild
  keyed(['c', 'b', 'a'])
  flip('a')
  flip('c')
  handle.focusLast()
  const focused = document.activeElement?.textContent
  for (const button of box.querySelectorAll('button')) button.click()
  const result = [
    empty,
    box.textContent,
    box.childNodes.length,
    kept === box.childNodes[1],
    handle === ref.current,
    focused,
    handles,
  ]
  render(null)
  return [...result, ref.current === null, toggle.size]
}

let root = createRoot(box)
function render(node: ReactNode) {
  flushSync(() => root.render(node))
}
Object.assign(window, {
  example: {
    ranges,
    async hydrateDocument() {
      const doc = document.implementation.createHTMLDocument('')
      doc.body.innerHTML = '<main>document</main>'
      const first = doc.body.firstChild
      const doctype = doc.doctype
      const head = doc.head
      const ref = React.createRef<HTMLElement>()
      const errors: unknown[] = []
      const documentRoot = hydrateRoot(
        doc,
        <html>
          <body>
            <main ref={ref}>document</main>
          </body>
        </html>,
        {
          onRecoverableError(error: unknown) {
            errors.push(error)
          },
        }
      )
      for (let i = 0; i < 50 && !ref.current; i++) await new Promise(resolve => setTimeout(resolve, 10))
      const result = [first === ref.current, doc.head === head, doc.doctype === doctype, errors.length]
      documentRoot.unmount()
      return result
    },
    async hydrateBoundary() {
      const container = document.createElement('section')
      container.innerHTML = '<!--$!--><template data-dgst=""></template><b>loading</b><!--/$--><b>after</b>'
      const after = container.lastChild
      const errors: unknown[] = []
      const boundary = hydrateRoot(
        container,
        <>
          <Suspense fallback={<b>loading</b>}>
            <b>client</b>
          </Suspense>
          <b>after</b>
        </>,
        {
          onRecoverableError(error: unknown) {
            errors.push(error)
          },
        }
      )
      for (let i = 0; i < 50 && container.textContent !== 'clientafter'; i++)
        await new Promise(resolve => setTimeout(resolve, 10))
      const result = [container.textContent, container.lastChild === after, errors.length]
      boundary.unmount()
      return [...result, container.innerHTML]
    },
    browserDOM() {
      const log: string[] = []
      const h = React.createElement
      const record = (e: React.CompositionEvent<HTMLInputElement>) => log.push(e.type + ':' + e.data)
      const input = (value: string) => <form>
        <input id="edit" value={value} onChange={() => {}} onCompositionStart={record}
          onCompositionUpdate={record} onCompositionEnd={record} />
        <input id="free" defaultValue="seed" />
        <input id="r1" name="radio" type="radio" defaultChecked />
        <input id="r2" name="radio" type="radio" />
      </form>
      render(input('Athens'))
      const edit = box.querySelector<HTMLInputElement>('#edit')!
      edit.focus()
      edit.setSelectionRange(1, 4)
      for (const [type, data] of [['compositionstart', ''], ['compositionupdate', 'Ω'], ['compositionend', 'Ω']])
        edit.dispatchEvent(new CompositionEvent(type, { bubbles: true, data }))
      render(input('Athens'))
      const selection = [edit === document.activeElement, edit.selectionStart, edit.selectionEnd]
      const free = box.querySelector<HTMLInputElement>('#free')!
      free.value = 'changed'
      const radios = Array.from(box.querySelectorAll<HTMLInputElement>('[type=radio]'))
      radios[1].click()
      const before = radios.map(field => field.checked)
      box.querySelector('form')!.reset()
      const after = [free.value, ...radios.map(field => field.checked)]

      class Custom extends HTMLElement { detail: unknown }
      customElements.define('rebit-probe', Custom)
      const detail = { count: 42 }
      render(<>
        {h('rebit-probe', { detail, onping: (e: CustomEvent) => log.push(e.type + ':' + e.detail) })}
        <svg><foreignObject><p>html</p></foreignObject></svg>
        {h('math', {}, h('mi', {}, 'x'))}
        <title>Compatibility</title>
        <meta name="rebit-probe" content="head" />
        <div id="nested" onClickCapture={() => log.push('outer capture')} onClick={() => log.push('outer bubble')} />
      </>)
      const custom = box.querySelector<Custom>('rebit-probe')!
      custom.dispatchEvent(new CustomEvent('ping', { detail: 17 }))
      const namespaces = ['svg', 'p', 'mi'].map(tag => box.querySelector(tag)!.namespaceURI)
      const head = [document.title, document.head.querySelector('meta[name=rebit-probe]')?.getAttribute('content')]
      const target = box.querySelector('#nested')!
      const nested = createRoot(target)
      flushSync(() => nested.render(<button onClickCapture={() => log.push('inner capture')} onClick={event => {
        event.preventDefault()
        log.push('inner ' + event.isDefaultPrevented())
        event.stopPropagation()
      }}>inner</button>))
      const uncancelled = target.querySelector('button')!.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))
      nested.unmount()
      const property = custom.detail === detail
      render(null)
      return { log, selection, before, after, namespaces, head, property, uncancelled,
        cleaned: !document.head.querySelector('meta[name=rebit-probe]') }
    },
    portalEvents() {
      const log: string[] = []
      render(
        <div onClickCapture={() => log.push('capture')} onClick={() => log.push('bubble')}>
          {createPortal(<button onClick={() => log.push('target')}>portal</button>, portal)}
        </div>
      )
      portal.querySelector('button')!.click()
      render(null)
      return log
    },
    mount: () =>
      render(
        <StrictMode>
          <App />
        </StrictMode>
      ),
    external() {
      snapshot = 'next'
      for (const listener of listeners) listener()
    },
    events: () => events.slice(),
    unmount() {
      root.unmount()
      return [box.innerHTML, portal.innerHTML, listeners.size]
    },
    hydrate() {
      const tree = (
        <Suspense fallback={null}>
          <Hydrated />
        </Suspense>
      )
      box.innerHTML = renderToString(tree)
      const button = box.querySelector('button')!
      root = hydrateRoot(box, tree)
      return button
    },
    boundary: () =>
      render(
        <Catch>
          <Broken />
        </Catch>
      ),
    suspense: () =>
      render(
        <Suspense fallback={<em>loading</em>}>
          <Delayed />
        </Suspense>
      ),
    siblings: () =>
      render(
        <Suspense key="siblings" fallback={<em>waiting</em>}>
          <Part index={0} />
          <Part index={1} />
        </Suspense>
      ),
    first,
    second,
    release,
    actions: () => render(<ActionForm />),
    rejectedAction: () =>
      render(
        <Catch>
          <form
            action={async () => {
              throw Error('action failed')
            }}
          >
            <button type="submit">submit</button>
          </form>
        </Catch>
      ),
    form: () => render(<Form />),
    submit: () => finishForm(),
  },
})
