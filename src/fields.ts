import { current } from './lifecycle.js'
import { development } from './development.js'
import { keepContent, isHydrating } from './hydrate.js'
import type { Props } from './jsx-runtime.js'

type Field = HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement
export const fieldProps = ['value', 'defaultValue', 'checked', 'defaultChecked', 'name', 'type']
export const fieldEvents = ['input', 'change', 'click', 'focusout']
export function isField(tag: string) {
  return tag === 'input' || tag === 'textarea' || tag === 'select'
}
type Tracker = { getValue(): string; setValue(value: string): void; stopTracking(): void }
const fields = new WeakMap<Field, { props: Props; tracker?: Tracker }>()
const changes = new WeakMap<Event, boolean>()
const checkable = (field: Field) => field.type === 'radio' || field.type === 'checkbox'
function fieldValue(value: any, tag: string): string {
  if (typeof value === 'symbol' || typeof value === 'function') return ''
  try { return '' + value } catch (error) {
    if (development)
      console.error('Form field values (value, checked, defaultValue, or defaultChecked props) must be strings, not ' +
        value.constructor?.name + '. This value must be coerced to a string before using it here.\n    at ' + tag)
    throw error
  }
}
function read(field: Field) {
  return checkable(field) ? String((field as HTMLInputElement).checked) : field.value
}

// Remember JS assignments separately from edits made by the browser. The
// native setter bypasses this accessor, so one edit produces one onChange.
function track(field: Field): Tracker | undefined {
  const name = checkable(field) ? 'checked' : 'value'
  const descriptor = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field), name)
  if (Object.hasOwn(field, name) || !descriptor?.get || !descriptor.set) return
  const { get, set, enumerable } = descriptor
  let value = read(field)
  Object.defineProperty(field, name, {
    configurable: true,
    enumerable,
    get,
    set(next) {
      set.call(this, next)
      value = read(this)
    },
  })
  const tracker = {
    getValue: () => value,
    setValue(next: string) {
      value = next
    },
    stopTracking() {
      Reflect.deleteProperty(field, name)
      Reflect.deleteProperty(field, '_valueTracker')
    },
  }
  Object.defineProperty(field, '_valueTracker', { configurable: true, value: tracker })
  return tracker
}
export function changed(event: Event): boolean {
  const field = event.target as Field
  if (field.localName === 'select' || field.type === 'file' || field.localName?.includes('-'))
    return event.type === 'change'
  if (field.localName !== 'input' && field.localName !== 'textarea') return false
  if (checkable(field) ? event.type !== 'click' : event.type === 'click') return false
  const previous = changes.get(event)
  if (previous !== undefined) return previous
  const tracker = fields.get(field)?.tracker
  const value = read(field)
  const result = !tracker || tracker.getValue() !== value
  tracker?.setValue(value)
  changes.set(event, result)
  return result
}
function selectOptions(select: HTMLSelectElement, value: any, initial = false) {
  const values = select.multiple ? new Set([value].flat().map(item => fieldValue(item, 'select'))) : null
  const desired = values ? '' : fieldValue(value, 'select')
  let fallback: HTMLOptionElement | undefined
  for (const option of select.options) {
    if (!fallback && !option.disabled) fallback = option
    const selected = values ? values.has(option.value) : desired === option.value
    if (initial) option.defaultSelected = selected
    if (values) option.selected = selected
    else if (selected) {
      option.selected = true
      return
    }
  }
  if (!values && fallback) fallback.selected = true
}
function writeValue(field: Field, value: any) {
  const next = fieldValue(value, field.localName)
  if (field.type === 'number' && field.value !== '' && Number(field.value) === value) return
  if (field.value !== next) field.value = next
}
function updateTextarea(field: HTMLTextAreaElement, p: Props, mount: boolean) {
  const hydrating = isHydrating(field)
  keepContent(field)
  let initial = p.defaultValue
  if (mount && p.value == null && p.children != null) {
    if (initial != null) throw Error('If you supply `defaultValue` on a <textarea>, do not pass children.')
    if (Array.isArray(p.children) && p.children.length > 1)
      throw Error('<textarea> can only have at most one child.')
    initial = Array.isArray(p.children) ? p.children[0] : p.children
  }
  if ((mount && !hydrating) || (p.value != null && !mount)) writeValue(field, p.value ?? initial ?? '')
  const next = fieldValue((mount ? (p.value ?? initial) : (initial ?? p.value)) ?? '', 'textarea')
  if (field.defaultValue !== next) field.defaultValue = next
}
function updateInput(field: HTMLInputElement, p: Props, prev?: Props) {
  const hydrating = !prev && isHydrating(field)
  if (typeof p.type === 'string') {
    if (field.getAttribute('type') !== p.type) field.type = p.type
  } else if (prev?.type != null) field.removeAttribute('type')
  // Moving a checked radio into a new group must not deselect its sibling
  // before the new checked state has also been applied.
  if (prev && prev.name !== p.name && field.type === 'radio') field.removeAttribute('name')
  const button = field.type === 'submit' || field.type === 'reset'
  const value = p.value ?? p.defaultValue
  if (button && p.value == null) field.removeAttribute('value')
  else if (value != null) {
    if (!hydrating && (!prev || p.value != null)) writeValue(field, value)
    const next = field.type === 'number' && p.value != null && !hydrating ? field.value : fieldValue(value, field.localName)
    if (field.defaultValue !== next || !field.hasAttribute('value')) field.defaultValue = next
  } else if (prev?.defaultValue != null) field.removeAttribute('value')
  const checked = p.checked ?? p.defaultChecked
  if (!prev) field.checked = hydrating ? field.checked : !!checked
  else if (p.checked != null) field.checked = !!p.checked
  if (!prev || (p.checked == null && p.defaultChecked != null)) field.defaultChecked = !!checked
  if (p.name != null && typeof p.name !== 'function' && typeof p.name !== 'symbol') {
    if (field.getAttribute('name') !== '' + p.name) field.name = '' + p.name
  } else field.removeAttribute('name')
}
let warnedControl: Set<boolean> | undefined
export function finishField(field: Field, props: Props) {
  const previous = fields.get(field)
  if (development && previous && field.localName === 'input') {
    const key = checkable(field) ? 'checked' : 'value'
    const was = previous.props[key] != null
    if (was !== (props[key] != null) && !warnedControl?.has(was)) {
      ;(warnedControl ??= new Set()).add(was)
      const change = was ? 'a controlled input to be uncontrolled' : 'an uncontrolled input to be controlled'
      const direction = was ? 'a defined to undefined' : 'undefined to a defined value'
      console.error('A component is changing ' + change + '. This is likely caused by the value changing from ' +
        direction + ', which should not happen. Decide between using a controlled or uncontrolled input element ' +
        'for the lifetime of the component. More info: https://react.dev/link/controlled-components\n    at input' +
        (current?.name ? '\n    at ' + current.name : ''))
    }
  }
  if (field.localName === 'select') {
    const mode = !!props.multiple,
      before = previous && !!previous.props.multiple
    if (!previous && isHydrating(field)) {
      // The user may have changed the selection before hydration.
    } else if (props.value != null) selectOptions(field as HTMLSelectElement, props.value)
    else if (mode !== before && (previous || props.defaultValue != null))
      selectOptions(field as HTMLSelectElement, props.defaultValue ?? (mode ? [] : ''), true)
  } else if (field.localName === 'textarea') updateTextarea(field as HTMLTextAreaElement, props, !previous)
  else updateInput(field as HTMLInputElement, props, previous?.props)
  if (previous) previous.props = props
  else fields.set(field, { props, tracker: field.localName === 'select' ? undefined : track(field) })
}
export function releaseField(field: Field) {
  fields.get(field)?.tracker?.stopTracking()
  fields.delete(field)
}
function restore(field: Field) {
  const state = fields.get(field)
  if (!state) return
  const { props } = state
  if (props.value != null || props.checked != null) finishField(field, props)
  state.tracker?.setValue(read(field))
}
export function listenFields(container: Node, flush: () => void) {
  const onEvent = (event: Event) => {
    const field = event.target as HTMLInputElement
    const state = fields.get(field)
    if (!state) return
    if (event.type === 'focusout') {
      if (field.type === 'number' && state.props.value != null) field.defaultValue = field.value
      return
    }
    if (!changed(event)) return
    flush()
    restore(field)
    if (field.type === 'radio' && field.name) {
      const group = (field.getRootNode() as ParentNode).querySelectorAll<HTMLInputElement>(
        'input[type=radio]'
      )
      const related = Array.from(group).filter(
        other => other.name === field.name && other.form === field.form
      )
      for (const other of related) if (other !== field) restore(other)
      // Checking one radio can implicitly uncheck any previous group member.
      for (const other of related) fields.get(other)?.tracker?.setValue(read(other))
    }
  }
  for (const name of fieldEvents) container.addEventListener(name, onEvent)
  return () => {
    for (const name of fieldEvents) container.removeEventListener(name, onEvent)
  }
}

// A signal can change a field without triggering another component render.
export function updateBinding(el: HTMLElement, name: string, value: any) {
  if (!fieldProps.includes(name)) return false
  const field = el as Field
  const state = fields.get(field)
  if (!state) return false
  if (value == null && name === 'value') field.value = ''
  if (value == null && name === 'checked') (field as HTMLInputElement).checked = false
  finishField(field, { ...state.props, [name]: value })
  return true
}
