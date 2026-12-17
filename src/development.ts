// Vite folds DEV at build time. Plain Node SSR reads NODE_ENV, while
// unbundled browser modules default to the production runtime.
declare const process: { env: { NODE_ENV?: string } }
export const development = (import.meta as { env?: { DEV?: boolean } }).env?.DEV ??
  (typeof process !== 'undefined' && process.env.NODE_ENV !== 'production')

export let diagnosticStack: string | null | undefined
export function withStack(stack: string | null | undefined, report: () => void) {
  const prior = diagnosticStack
  diagnosticStack = stack
  try { report() } finally { diagnosticStack = prior }
}
export const propOwners = new WeakMap<object, object | null>()
export let elementOwner: object | null = null
export function setElementOwner(owner?: object) {
  elementOwner = owner ?? null
}

const lifecycleNames = ['componentWillMount', 'componentWillReceiveProps', 'componentWillUpdate']
const allNames = [...lifecycleNames.map(name => 'UNSAFE_' + name), ...lifecycleNames]
let reported: WeakSet<Function> | undefined
const serverReported = new WeakSet<Function>()
const pending = new WeakMap<object, Map<Function, string[]>>()
export function checkLifecycles(root: object, type: Function, instance: any, strict: boolean, server: boolean) {
  if (server ? serverReported.has(type) : reported?.has(type)) return
  const active = (method: string) => typeof instance[method] === 'function' && !instance[method].__suppressDeprecationWarning
  const name = (type as any).displayName || type.name || 'Component'
  const modern = (type as any).getDerivedStateFromProps ? 'getDerivedStateFromProps'
    : instance.getSnapshotBeforeUpdate ? 'getSnapshotBeforeUpdate' : null
  if (modern) {
    const conflicting = lifecycleNames.flatMap(key => [key, 'UNSAFE_' + key]).filter(active)
    if (conflicting.length) {
      if (server) serverReported.add(type)
      else (reported ??= new WeakSet()).add(type)
      console.error('Unsafe legacy lifecycles will not be called for components using new component APIs.\n\n' +
        name + ' uses ' + modern + '() but also contains the following legacy lifecycles:\n  ' +
        conflicting.join('\n  ') + '\n\nThe above lifecycles should be removed. Learn more about this warning here:\n' +
        'https://react.dev/link/unsafe-component-lifecycles\n    at ' + name)
    }
  }
  if (server) {
    if (!modern && active('componentWillMount')) {
      serverReported.add(type)
      console.warn('componentWillMount has been renamed, and is not recommended for use. See https://react.dev/link/unsafe-component-lifecycles for details.\n\n' +
        '* Move code from componentWillMount to componentDidMount (preferred in most cases) or the constructor.\n\nPlease update the following components: ' + name + '\n    at ' + name)
    }
    return
  }
  const methods = (strict ? allNames : lifecycleNames).filter(active)
  if (!methods.length) return
  let types = pending.get(root)
  if (!types) pending.set(root, (types = new Map()))
  types.set(type, methods)
}
export function reportLifecycles(root: object) {
  const types = pending.get(root)
  if (!types) return
  pending.delete(root)
  for (const method of allNames) {
    const names = new Set<string>()
    for (const [type, methods] of types)
      if (methods.includes(method)) names.add((type as any).displayName || type.name || 'Component')
    if (!names.size) continue
    const unsafe = method.startsWith('UNSAFE_')
    const name = unsafe ? method.slice(7) : method
    let advice = name === lifecycleNames[0]
      ? '* Move code with side effects to componentDidMount, and set initial state in the constructor.'
      : '* Move data fetching code or side effects to componentDidUpdate.'
    if (name === lifecycleNames[1])
      advice += "\n* If you're updating state whenever props change, refactor your code to use memoization techniques or move it to static getDerivedStateFromProps. Learn more at: https://react.dev/link/derived-state"
    if (!unsafe)
      advice += '\n* Rename ' + name + ' to UNSAFE_' + name + ' to suppress this warning in non-strict mode. ' +
        'In React 18.x, only the UNSAFE_ name will work. To rename all deprecated lifecycles to their new names, ' +
        'you can run `npx react-codemod rename-unsafe-lifecycles` in your project source folder.'
    const intro = unsafe
      ? 'Using ' + method + ' in strict mode is not recommended and may indicate bugs in your code.'
      : name + ' has been renamed, and is not recommended for use.'
    const log = unsafe ? console.error : console.warn
    log(intro + ' See https://react.dev/link/unsafe-component-lifecycles for details.\n\n' + advice +
      '\n\nPlease update the following components: ' + [...names].sort().join(', '))
  }
  for (const type of types.keys()) (reported ??= new WeakSet()).add(type)
}

let checkedClasses: WeakSet<Function> | undefined
let checkedServerClasses: WeakSet<Function> | undefined
export function validateClass(type: any, instance: any, props: object, server: boolean) {
  const checked = server ? (checkedServerClasses ??= new WeakSet()) : (checkedClasses ??= new WeakSet())
  if (checked.has(type) && typeof instance.render === 'function') return
  checked.add(type)
  const name = type.displayName || type.name || 'Component'
  const warn = (message: string) => console.error(message + '\n    at ' + name)
  if (type.childContextTypes) warnLegacy(type, name, 'childContextTypes', true, server)
  if (type.contextTypes) warnLegacy(type, name, 'contextTypes', true, server)
  if (instance.state === props)
    warn(name + ": It is not recommended to assign props directly to state because updates to props won't be reflected in state. In most cases, it is better to use props directly.")
  if (instance.props !== undefined && instance.props !== props)
    warn('When calling super() in `' + name + '`, make sure to pass up the same props that your component\'s constructor was passed.')
  if (instance.componentDidUnmount)
    warn(name + ' has a method called componentDidUnmount(). But there is no such lifecycle method. Did you mean componentWillUnmount()?')
  if (instance.componentDidReceiveProps)
    warn(name + ' has a method called componentDidReceiveProps(). But there is no such lifecycle method. If you meant to update the state in response to changing props, use componentWillReceiveProps(). If you meant to fetch data or run side-effects or mutations after React has updated the UI, use componentDidUpdate().')
  if (instance.defaultProps)
    warn('Setting defaultProps as an instance property on ' + name + ' is not supported and will be ignored. Instead, define defaultProps as a static property on ' + name + '.')
  if (instance.getSnapshotBeforeUpdate && !instance.componentDidUpdate)
    warn(name + ': getSnapshotBeforeUpdate() should be used with componentDidUpdate(). This component defines getSnapshotBeforeUpdate() only.')
  if (instance.isPureReactComponent && instance.shouldComponentUpdate)
    warn(name + ' has a method called shouldComponentUpdate(). shouldComponentUpdate should not be used when extending React.PureComponent. Please extend React.Component if shouldComponentUpdate is used.')
  if (typeof instance.render !== 'function')
    warn('No `render` method found on the ' + name + ' instance: ' + (type.prototype.render
      ? 'did you accidentally return an object from the constructor?' : 'you may have forgotten to define `render`.'))
  for (const method of ['getDerivedStateFromError', 'getDerivedStateFromProps']) {
    if (typeof instance[method] === 'function')
      warn(name + ': ' + method + '() is defined as an instance method and will be ignored. Instead, declare it as a static method.')
  }
  if (typeof type.getSnapshotBeforeUpdate === 'function')
    warn(name + ': getSnapshotBeforeUpdate() is defined as a static method and will be ignored. Instead, declare it as an instance method.')
  if (instance.state == null && type.getDerivedStateFromProps)
    warn('`' + name + '` uses `getDerivedStateFromProps` but its initial state is ' + instance.state + '. This is not recommended. ' +
      'Instead, define the initial state by assigning an object to `this.state` in the constructor of `' + name +
      '`. This ensures that `getDerivedStateFromProps` arguments have a consistent shape.')
  if (instance.state != null && (typeof instance.state !== 'object' || Array.isArray(instance.state)))
    warn(name + '.state: must be set to an object or null')
  for (const method of ['componentWillRecieveProps', 'UNSAFE_componentWillRecieveProps', 'componentShouldUpdate']) {
    if (typeof instance[method] !== 'function') continue
    const update = method === 'componentShouldUpdate'
    const correct = update ? 'shouldComponentUpdate' : method.replace('Recieve', 'Receive')
    warn(name + ' has a method called ' + method + '(). Did you mean ' + correct + '()?' +
      (update ? ' The name is phrased as a question because the function is expected to return a value.' : ''))
  }
  const context = type.contextType
  if ('contextType' in type && context !== null && context?.$$typeof !== Symbol.for('react.context')) {
    let details = 'However, it is set to a ' + typeof context + '.'
    if (context === undefined)
      details = 'However, it is set to undefined. This can be caused by a typo or by mixing up named and default imports. ' +
        'This can also happen due to a circular dependency, so try moving the createContext() call to a separate file.'
    else if (context?.$$typeof === Symbol.for('react.consumer'))
      details = 'Did you accidentally pass the Context.Consumer instead?'
    else if (typeof context === 'object')
      details = 'However, it is set to an object with keys {' + Object.keys(context).join(', ') + '}.'
    warn(name + ' defines an invalid contextType. contextType should point to the Context object returned by React.createContext(). ' + details)
  }
}

// Keep diagnostic ordering separate from the renderer's two storage systems.
// State lives in Wasm and effects, refs and memo cells live in JavaScript.
type HookFrame = { name?: string; hookOrder?: string[]; renderingHooks?: string[] }
let callbackOwner: HookFrame | undefined
export function hookCallback<T>(owner: HookFrame, fn: () => T): T {
  const prior = callbackOwner
  callbackOwner = owner
  try { return fn() } finally { callbackOwner = prior }
}
export function checkHook(owner: HookFrame | undefined, hook: string) {
  if (!owner) return
  const name = owner.name || 'Anonymous'
  if (callbackOwner === owner) {
    const message = hook === 'readContext'
      ? 'Context can only be read while React is rendering. In classes, you can read it in the render method or getDerivedStateFromProps. In function components, you can read it directly in the function body, but not inside Hooks like useReducer() or useMemo().'
      : 'Do not call Hooks inside useEffect(...), useMemo(...), or other built-in Hooks. You can only call Hooks at the top level of your React function. For more information, see https://react.dev/link/rules-of-hooks'
    console.error(message + '\n    at ' + name)
  }
  if (hook === 'readContext' || !owner.renderingHooks) return
  const index = owner.renderingHooks.push(hook) - 1
  const previous = owner.hookOrder
  if (!previous?.length || previous[index] === hook) return
  const rows = owner.renderingHooks.map((next, i) => (i + 1 + '. ' + previous[i]).padEnd(30) + next)
  console.error('React has detected a change in the order of Hooks called by ' + name +
    '. This will lead to bugs and errors if not fixed. For more information, read the Rules of Hooks: https://react.dev/link/rules-of-hooks\n\n' +
    '   Previous render            Next render\n   ------------------------------------------------------\n' +
    rows.join('\n') + '\n   ^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^\n\n    at ' + name)
  if (index >= previous.length) throw Error('Rendered more hooks than during the previous render.')
}
export function renderWithHooks(owner: HookFrame, component: Function, props: unknown) {
  const next: string[] = []
  owner.renderingHooks = next
  try {
    const output = component(props)
    if (next.length && owner.hookOrder && next.length < owner.hookOrder.length)
      throw Error('Rendered fewer hooks than expected. This may be caused by an accidental early return statement.')
    owner.hookOrder = next
    return output
  } finally { owner.renderingHooks = undefined }
}

const warnings = new WeakMap<Function, Set<string>>()
export function classWarning(type: Function, message: string) {
  let seen = warnings.get(type)
  if (seen?.has(message)) return
  if (!seen) warnings.set(type, seen = new Set())
  seen.add(message)
  console.error(message + '\n    at ' + ((type as any).displayName || type.name || 'Component'))
}

export function validateServerChildren(tag: string, children: any) {
  if (children == null) return
  if (tag === 'script' && typeof children !== 'string') {
    const kind = Array.isArray(children) ? 'an array' : typeof children === 'number' ? 'a number' : 'something unexpected'
    console.error('A script element was rendered with ' + kind + ' for children. If script element has children it must be a single string. Consider using dangerouslySetInnerHTML or passing a plain string as children.\n    at script')
  }
  if (tag !== 'title') return
  const prefix = 'React expects the `children` prop of <title> tags to be a string, number, bigint, or object with a novel `toString` method but found '
  const reason = '. Browsers treat all child Nodes of <title> tags as Text content and React expects to be able to convert '
  if (Array.isArray(children) && children.length > 1)
    console.error(prefix + 'an Array with length ' + children.length + ' instead' + reason +
      '`children` of <title> tags to a single string value which is why Arrays of length greater than 1 are not supported. When using JSX it can be common to combine text nodes and value nodes. For example: <title>hello {nameOfUser}</title>. While not immediately apparent, `children` in this case is an Array with length 2. If your `children` prop is using this form try rewriting it using a template string: <title>{`hello ${nameOfUser}`}</title>.\n    at title')
  else if (children.$$typeof)
    console.error(prefix + 'an object that appears to be a React element which never implements a suitable `toString` method' + reason +
      'children of <title> tags to a single string value which is why rendering React elements is not supported. If the `children` of <title> is a React Component try moving the <title> tag into that component. If the `children` of <title> is some HTML markup change it to be Text only to be valid HTML.\n    at title')
  else if (typeof children === 'object' && children.toString === Object.prototype.toString)
    console.error(prefix + 'an object that does not implement a suitable `toString` method' + reason +
      'children of <title> tags to a single string value. Using the default `toString` method available on every object is almost certainly an error. Consider whether the `children` of this <title> is an object in error and change it to a string or number value if so. Otherwise implement a `toString` method that React can use to produce a valid <title>.\n    at title')
}

let functionChildren: Set<string> | undefined
export function warnFunctionChild(fn: Function, tag: string, owner?: string) {
  if (functionChildren?.has(tag)) return
  ;(functionChildren ??= new Set()).add(tag)
  const name = fn.name || 'Component'
  console.error('Functions are not valid as a React child. This may happen if you return ' + name + ' instead of <' + name +
    ' /> from render. Or maybe you meant to call this function rather than return it.\n  <' + tag + '>{' + name + '}</' + tag +
    '>\n    at ' + tag + (owner ? '\n    at ' + owner : ''))
}

const legacyServer = new WeakMap<Function, Set<string>>()
export function warnLegacy(type: Function, name: string, key: string, isClass: boolean, server: boolean) {
  const advice = key === 'childContextTypes' ? '' : isClass ? ' with static contextType' : ' with React.useContext()'
  const message = name + ' uses the legacy ' + key + ' API which was removed in React 19. Use React.createContext()' +
    advice + ' instead. (https://react.dev/link/legacy-context)'
  if (!server) return classWarning(type, message)
  let seen = legacyServer.get(type)
  if (seen?.has(key)) return
  if (!seen) legacyServer.set(type, seen = new Set())
  seen.add(key)
  console.error(message + '\n    at ' + name)
}

let warnedIterator = false
export function warnIterator(name: string, owner?: string) {
  if (warnedIterator) return
  warnedIterator = true
  console.error('Using Iterators as children is unsupported and will likely yield unexpected results because enumerating a generator mutates it. You may convert it to an array with `Array.from()` or the `[...spread]` operator before rendering. You can also use an Iterable that can iterate multiple times over the same items.\n    at ' + name + (owner ? '\n    at ' + owner : ''))
}
