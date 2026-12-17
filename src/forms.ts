import { development } from './development.js'
import { enqueue, commit, handleError, Scope, scope } from './lifecycle.js'
import { assignAction, activeAction, latestAction, runAction } from './actions.js'
import { listenSubmit } from './events.js'
import { useLayoutEffect } from './hooks.js'

type FormAction = (data: FormData) => unknown
type Status =
  | { pending: false; data: null; method: null; action: null }
  | { pending: true; data: FormData; method: string; action: FormAction | string | object | null }
const idle: Status = { pending: false, data: null, method: null, action: null }
const actions = new WeakMap<Element, FormAction | object>()
type Entry = {
  status: Status
  listeners: Set<Scope>
  sequence: number
  owner?: Scope
}
const forms = new WeakMap<HTMLFormElement, Entry>()
function state(form: HTMLFormElement) {
  let entry = forms.get(form)
  if (!entry) {
    entry = { status: idle, listeners: new Set(), sequence: 0 }
    forms.set(form, entry)
  }
  return entry
}
export function useFormStatus(): Status {
  const owner = scope()
  const form = (owner.container as Element)?.closest?.('form')
  const entry = form && state(form)
  // An action may update the parent before the form's new values can
  // commit. Keep the pending subtree until its status is invalidated.
  const status = entry?.status ?? idle
  owner.deferUntilSettled = status.pending
    ? () => entry?.status === status && !!owner.root.action && !owner.root.action.finished
    : undefined
  useLayoutEffect(() => {
    if (!entry) return
    entry.listeners.add(owner)
    return () => {
      entry.listeners.delete(owner)
    }
  }, [entry])
  return status
}
export function formAction(node: HTMLElement, value: any) {
  node.removeAttribute('data-rebit-action')
  if (typeof value === 'function' || (value && typeof value === 'object')) actions.set(node, value)
  else actions.delete(node)
}
// WebKit replaces the child nodes of <output> on form reset, even when
// the default text is unchanged. Keep the nodes the renderer will patch.
function resetFields(form: HTMLFormElement) {
  const outputs = Array.from(form.querySelectorAll('output'), element => ({
    element, nodes: Array.from(element.childNodes), text: element.textContent,
  }))
  form.reset()
  for (const { element, nodes, text } of outputs) {
    if (element.textContent === text && nodes.length && nodes.every(n => !n.parentNode))
      element.replaceChildren(...nodes)
  }
}
export function resetForm(form: HTMLFormElement) {
  const owner = forms.get(form)?.owner
  if (!owner) throw Error('Invalid form element.')
  if (activeAction) {
    assignAction(owner.root)
    activeAction.after(() => {
      if (forms.has(form)) resetFields(form)
    })
  } else {
    if (development)
      console.error('requestFormReset was called outside a transition or action. To fix, move to an action, or wrap with startTransition.')
    resetFields(form)
  }
}
export function releaseForm(form: HTMLFormElement) {
  forms.delete(form)
}
export function listenForm(form: HTMLFormElement) {
  const entry = state(form)
  if (entry.owner) return
  const owner = (entry.owner = new Scope(form))
  owner.name = 'form'
  function notify(status: Status) {
    entry.status = status
    for (const listener of entry.listeners) listener.retry?.()
  }
  function submit(event: SubmitEvent, transitioned?: boolean, captured?: FormData) {
    const prevented = event.defaultPrevented
    if (prevented && !transitioned) return
    const button = event.submitter
    const override = button && actions.get(button)
    const attribute = button?.getAttribute('formaction')
    const action = override ?? attribute ?? actions.get(form) ?? form.getAttribute('action')
    if (!prevented && typeof action !== 'function') return
    event.preventDefault()
    const sequence = ++entry.sequence
    const data = captured ?? new FormData(form, override ? undefined : button)
    const current = () => forms.get(form) === entry && sequence === entry.sequence
    let failed = false
    const fail = (error: unknown) => {
      if (!current()) return
      failed = true
      const task = new Scope(form, () => handleError(task, error, true))
      task.parent = owner.parent
      task.root = owner.root
      task.name = owner.name
      task.retry!()
      queueMicrotask(commit)
    }
    const finish = () => {
      if (!current() || failed) return
      if (!prevented) resetFields(form)
      notify(idle)
    }
    if (prevented) {
      assignAction(owner.root, latestAction)
      latestAction?.after(finish)
    } else {
      runAction(() => {
        assignAction(owner.root)
        try {
          const result = (action as FormAction)(data)
          if (typeof (result as any)?.then === 'function') return Promise.resolve(result).catch(fail)
        } catch (error) {
          fail(error)
        }
      }, finish)
    }
    if (!failed) notify({ pending: true, data, method: form.method, action })
  }
  listenSubmit(form, submit)
  const queues: WeakMap<HTMLFormElement, [HTMLElement | null, FormData][]> | undefined = (
    form.ownerDocument as any
  )[Symbol.for('rebit.submissions')]
  const pending = queues?.get(form)
  if (pending) {
    queues!.delete(form)
    enqueue('layout', () => {
      if (!forms.has(form)) return
      for (const [submitter, data] of pending)
        submit(new SubmitEvent('submit', { submitter, cancelable: true }), false, data)
    })
  }
}
