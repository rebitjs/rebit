import { useState } from 'react'
import { createRoot } from 'react-dom/client'
import { useSignal } from 'rebitjs/signals'
import '@fontsource-variable/figtree'

const sun = new URL('./sun.svg', import.meta.url).href

const initialTasks = [
  { id: 1, title: 'Pick up fresh bread', done: false },
  { id: 2, title: 'Water the plants', done: false },
  { id: 3, title: 'Call Sam about the weekend', done: false },
  { id: 4, title: 'Go for a morning walk', done: true },
  { id: 5, title: 'Read a chapter', done: true },
]
let nextId = initialTasks.length + 1
const filters = ['All', 'Active', 'Completed'] as const
const today = new Date().toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' })

function TodoApp() {
  const [tasks, setTasks] = useState(initialTasks)
  const [filter, setFilter] = useState<typeof filters[number]>('All')
  // Bind the signal directly so typing doesn't rerender the list.
  const draft = useSignal('')
  const remaining = tasks.filter(task => !task.done)
  const visible = tasks.filter(task => filter === 'All' || task.done === (filter === 'Completed'))

  function addTask() {
    const title = draft.value.trim()
    if (!title) return
    setTasks([{ id: nextId++, title, done: false }, ...tasks])
    draft.value = ''
    if (filter === 'Completed') setFilter('All')
  }

  return <>
    <header>
      <time>{today}</time>
      <h1>My tasks</h1>
      <img src={sun} alt="" />
    </header>
    <form onSubmit={event => {
      event.preventDefault()
      addTask()
    }}>
      <input aria-label="New task" placeholder="What needs doing?" value={draft}
        onInput={event => draft.value = event.currentTarget.value} />
      <button type="submit"><span aria-hidden="true">+</span> Add</button>
    </form>
    <nav aria-label="Filter tasks">
      {filters.map(name => <button key={name} aria-pressed={filter === name}
        onClick={() => setFilter(name)}>{name}</button>)}
    </nav>
    <ul>
      {visible.map(task => <li key={task.id}>
        <label>
          <input type="checkbox" checked={task.done} onChange={() =>
            setTasks(tasks.map(item => item === task ? { ...item, done: !item.done } : item))} />
          <span>{task.title}</span>
        </label>
        <button aria-label={'Delete ' + task.title} onClick={() => setTasks(tasks.filter(item => item !== task))}>
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor"
            strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M3 6h18M9 6V3h6v3M5 6l1 14q0 1 1 1h10q1 0 1-1l1-14M10 10v7m4-7v7"/>
          </svg>
        </button>
      </li>)}
    </ul>
    {!visible.length && <p>{filter === 'Completed' ? 'No completed tasks yet.' : 'All caught up!'}</p>}
    <footer>
      <span aria-live="polite">{remaining.length} {remaining.length === 1 ? 'task' : 'tasks'} left</span>
      <button disabled={remaining.length === tasks.length} onClick={() => setTasks(remaining)}>Clear completed</button>
    </footer>
  </>
}

createRoot(document.getElementById('app')!).render(<TodoApp />)
