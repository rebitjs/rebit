import { useState, useRef, useLayoutEffect } from 'react'
import { createRoot } from 'react-dom/client'
import { createMemoryRouter, Link, RouterProvider, useLoaderData, useNavigation } from 'react-router'
import { QueryClient, QueryClientProvider, useQuery, dehydrate, HydrationBoundary } from '@tanstack/react-query'
import { Controller, useForm } from 'react-hook-form'
import { create } from 'zustand'
import { configureStore } from '@reduxjs/toolkit'
import { Provider, useSelector } from 'react-redux'
import * as Dialog from '@radix-ui/react-dialog'
import Button from '@mui/material/Button'
import { createTheme, ThemeProvider } from '@mui/material/styles'
import { motion } from 'motion/react'
import { useTable } from '@tanstack/react-table'
import { useVirtualizer } from '@tanstack/react-virtual'

const useCount = create(() => ({ count: 0 }))
const store = configureStore({ reducer: (n = 0, action) => action.type === 'add' ? n + 1 : n })
const seed = new QueryClient()
seed.setQueryData(['seed'], 'cached')
const client = new QueryClient()
const themes = ['#2468ac', '#8a3021'].map(main => createTheme({ palette: { primary: { main } } }))
window.selected = []
function Data() {
  const count = useCount(s => s.count)
  const total = useSelector(n => n)
  useLayoutEffect(() => { window.selected.push(total) }, [total])
  const query = useQuery({ queryKey: ['seed'], queryFn: async () => 'ready', enabled: false })
  return <ThemeProvider theme={themes[count % 2]}><Button id="add" onClick={() => {
    useCount.setState({ count: count + 1 })
    store.dispatch({ type: 'add' })
    store.dispatch({ type: 'add' })
    query.refetch()
  }}>{[count, total, query.data].join('/')}</Button></ThemeProvider>
}
function Form() {
  const { register, control, handleSubmit, reset, formState: { errors } } = useForm({ defaultValues: { name: '', city: 'Paris' } })
  const [value, set] = useState('')
  return <form onSubmit={handleSubmit(data => set(data.name + '/' + data.city))}>
    <input {...register('name', { required: true })} />
    <Controller name="city" control={control} render={({ field }) => <input {...field} />} />
    <button type="button" onClick={() => reset()}>reset</button>
    <button type="submit">submit</button><output>{errors.name ? 'required' : value}</output>
  </form>
}
const data = [{ name: 'row' }]
const columns = [{ accessorKey: 'name' }]
function Rows() {
  const table = useTable({ data, columns, features: {} })
  const model = table.getRowModel()
  const firstModel = useRef(model)
  const box = useRef(null)
  const list = useVirtualizer({ count: 100, getScrollElement: () => box.current, estimateSize: () => 20 })
  const visible = list.getVirtualItems()
  return <section ref={box} style={{ height: 60, overflow: 'auto' }}
    data-same={String(firstModel.current === model)} data-start={visible[0]?.index}>
    <div style={{ height: list.getTotalSize() }}>{model.rows[0].original.name}/{visible.length}</div>
  </section>
}
function Next() { return <strong>{useLoaderData()}</strong> }
function Home() {
  const navigation = useNavigation()
  return <Link to="/next">{navigation.state === 'loading' ? 'loading' : 'next'}</Link>
}
const router = createMemoryRouter([
  { path: '/', Component: Home },
  { path: '/next', loader: () => new Promise(resolve => {
    window.finishNavigation = () => resolve('loaded')
  }), Component: Next },
])
function App() {
  return <>
    <RouterProvider router={router} />
    <QueryClientProvider client={client}><HydrationBoundary state={dehydrate(seed)}>
      <Provider store={store}><Data /></Provider>
    </HydrationBoundary></QueryClientProvider>
    <Form />
    <Rows />
    <Dialog.Root>
      <Dialog.Trigger>open</Dialog.Trigger>
      <Dialog.Portal><Dialog.Content>
        <Dialog.Title>Title</Dialog.Title><Dialog.Description>Details</Dialog.Description>
        <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }}>animated</motion.div>
        <Dialog.Close>close</Dialog.Close>
      </Dialog.Content></Dialog.Portal>
    </Dialog.Root>
  </>
}
const root = createRoot(document.querySelector('main'))
root.render(<App />)
window.disposeApp = () => { root.unmount(); router.dispose(); client.clear(); seed.clear() }
