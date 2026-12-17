import { refresh } from './refresh.mjs'
import commonjs from '@rollup/plugin-commonjs'
import { resolve, dirname } from 'node:path'
import { transformAsync } from '@babel/core'
import { memoize, optedOut } from './memoize.mjs'

// Only compile stable host trees. A conditional return can produce the same
// HTML tag from different sites, where using a template ID could reset state.
function stableSite(path) {
  while (path.parentPath.isJSXFragment()) path = path.parentPath
  const parent = path.parentPath
  if (parent.isArrowFunctionExpression() && path.key === 'body') return true
  if (!parent.isReturnStatement()) return false
  const fn = parent.getFunctionParent()
  if (!fn || parent.parentPath.node !== fn.node.body) return false
  let returns = 0
  fn.traverse({
    Function(inner) { inner.skip() },
    ReturnStatement() { returns++ },
  })
  return returns === 1
}

function templates({ types: t }, { delegateClicks, autoMemo }) {
  // Resolve each DOM edge once per clone. Shared paths use local variables
  // instead of starting another firstChild / nextSibling walk at the root.
  function resolver(shape) {
    const root = t.identifier('root')
    const targets = [], decls = [], writes = [], checks = []
    const values = t.identifier('values'), ops = t.identifier('ops'), connect = t.identifier('connect')
    let specialize = true
    const call = (name, args) => t.callExpression(t.memberExpression(t.cloneNode(ops), t.identifier(name)), args)
    // Generate straight-line initialization for leaf trees. Test all values
    // before writing anything, so the general patcher can handle mixed trees.
    function target(node, name, index, action = false) {
      const slot = targets.push(t.cloneNode(node)) - 1
      const value = () => t.memberExpression(t.cloneNode(values), t.numericLiteral(index), true)
      const dest = t.cloneNode(node)
      let write
      if (name === 'onClick' && action) {
        write = call('action', [dest, value()])
      } else if (name.startsWith('data-') || name.startsWith('aria-')) {
        checks.push(call('literal', [value()]))
        write = t.callExpression(t.memberExpression(dest, t.identifier('setAttribute')), [t.stringLiteral(name), value()])
      } else if (name === '' || name === 'className' || (name === 'onClick' && !delegateClicks)) {
        checks.push(call('leaf', [value()]))
        write = call('bind', [t.cloneNode(root), t.numericLiteral(index), dest, t.stringLiteral(name),
          value(), t.stringLiteral(String(slot)), t.cloneNode(connect)])
      } else {
        specialize = false
        return
      }
      writes.push(t.expressionStatement(write))
    }
    function step(node, property) {
      const local = t.identifier('n' + decls.length)
      decls.push(t.variableDeclarator(local, t.memberExpression(t.cloneNode(node), t.identifier(property))))
      return local
    }
    function dynamic(child) {
      return typeof child === 'number' || (Array.isArray(child) &&
        (child[1].some(([name, v]) => name !== 'key' && typeof v === 'number') || child[2].some(dynamic)))
    }
    function walk(node, [, attrs, children]) {
      for (const [name, value, action] of attrs)
        if (typeof value === 'number' && name !== 'key') target(node, name, value, action)
      if (node !== root && children.length === 1 && typeof children[0] === 'number') {
        target(node, '', children[0])
        return
      }
      const last = children.findLastIndex(dynamic)
      let child
      for (let i=0; i<=last; i++) {
        child = i === 0 ? step(node, 'firstChild') : step(child, 'nextSibling')
        if (typeof children[i] === 'number') {
          specialize = false
          targets.push(t.cloneNode(child))
        }
        else if (Array.isArray(children[i])) walk(child, children[i])
      }
    }
    walk(root, shape)
    if (decls.length < 2 || targets.length < 2) return t.nullLiteral()
    const body = [t.variableDeclaration('const', decls)]
    if (specialize) {
      const guard = checks.reduce((a,b) => t.logicalExpression('&&', a, b), t.cloneNode(ops))
      body.push(t.ifStatement(guard, t.blockStatement([...writes, t.returnStatement(t.nullLiteral())])))
    }
    body.push(t.returnStatement(t.arrayExpression(targets)))
    return t.arrowFunctionExpression(specialize ? [root,values,ops,connect] : [root], t.blockStatement(body))
  }
  // Only a direct child slot may receive a projection. The mapper must be
  // safe to defer and its output must depend on just this item and index.
  function projectList(node, scope, state) {
    if (t.isConditionalExpression(node)) {
      node.consequent = projectList(node.consequent, scope, state)
      node.alternate = projectList(node.alternate, scope, state)
      return node
    }
    if (!t.isCallExpression(node) || !t.isMemberExpression(node.callee) ||
        node.callee.computed || !t.isIdentifier(node.callee.property, { name: 'map' }) ||
        node.arguments.length !== 1 || !t.isExpression(node.callee.object)) return node
    const [fn] = node.arguments
    if (!t.isArrowFunctionExpression(fn) || fn.async || fn.params.length !== 2 ||
        !fn.params.every(p => t.isIdentifier(p)) || !t.isJSXElement(fn.body)) return node
    const { name, attributes, selfClosing } = fn.body.openingElement
    if (!selfClosing || !t.isJSXIdentifier(name) || !/^[A-Z]/.test(name.name) ||
        fn.params.some(p => p.name === name.name) || attributes.length !== 2) return node
    const binding = scope.getBinding(name.name)
    if (!binding?.constant || binding.kind !== 'const' || !binding.scope.path.isProgram()) return node
    let hasKey = false, hasProp = false
    for (const attr of attributes) {
      if (!t.isJSXAttribute(attr) || !t.isJSXIdentifier(attr.name) ||
          !t.isJSXExpressionContainer(attr.value)) return node
      const prop = attr.name.name
      if (prop === 'key') hasKey = t.isIdentifier(attr.value.expression, { name: fn.params[1].name })
      else if (!['ref', '__proto__'].includes(prop))
        hasProp = t.isIdentifier(attr.value.expression, { name: fn.params[0].name })
    }
    if (!hasKey || !hasProp) return node
    const program = scope.getProgramParent()
    state.project ??= program.generateUidIdentifier('project')
    const site = program.generateUidIdentifier('list')
    const init = t.callExpression(t.cloneNode(state.project), [fn])
    state.hoisted.push(t.variableDeclaration('const', [t.variableDeclarator(site, init)]))
    return t.callExpression(t.cloneNode(site), [node.callee.object])
  }

  // Strings in a blueprint denote literal text/attributes. Numbers point at
  // expressions in the render's value array, in original evaluation order.
  function collect(node, values, rootScope) {
    const { name, attributes } = node.openingElement
    if (!t.isJSXIdentifier(name) || !/^[a-z][a-z0-9]*$/.test(name.name) ||
        /^(svg|math|script|style|template|textarea|select|option|input|form)$/.test(name.name)) return null
    const attrs = [], children = [], seen = new Set()
    let deferredKey
    for (const attr of attributes) {
      if (!t.isJSXAttribute(attr) || !t.isJSXIdentifier(attr.name)) return null
      const prop = attr.name.name
      if (seen.has(prop) || ['ref','children','dangerouslySetInnerHTML','is','__proto__'].includes(prop)) return null
      seen.add(prop)
      if (prop === 'key' && !rootScope) return null
      const value = attr.value ?? t.booleanLiteral(true)
      if (t.isStringLiteral(value) && prop !== 'key' && !/^on[A-Z]/.test(prop) &&
          !['style','checked','value','disabled','selected'].includes(prop)) {
        attrs.push([prop, value.value.replace(/\n\s+/g, ' ')])
      } else {
        const expression = t.isJSXExpressionContainer(value) ? value.expression : value
        if (!t.isExpression(expression)) return null
        // Automatic JSX passes key after props and children. Defer any key
        // read that can observe their side effects or has effects of its own.
        if (prop === 'key' && !(t.isIdentifier(expression) && rootScope.getBinding(expression.name)?.constant)) {
          deferredKey = expression
        } else {
          const index = values.push(expression) - 1
          const ignoresEvent = delegateClicks && prop === 'onClick' &&
            t.isArrowFunctionExpression(expression) && expression.params.length === 0
          attrs.push(ignoresEvent ? [prop, index, true] : [prop, index])
        }
      }
    }
    for (const child of t.react.buildChildren(node)) {
      if (t.isStringLiteral(child)) {
        children.push(child.value)
      } else if (t.isJSXElement(child)) {
        const nested = collect(child, values, null)
        if (!nested) return null
        children.push(nested)
      } else {
        if (!t.isExpression(child)) return null
        children.push(values.push(child) - 1)
      }
    }
    if (deferredKey) attrs.push(['key', values.push(deferredKey) - 1])
    return [name.name, attrs, children]
  }

  return {
    visitor: {
      Program: {
        enter(path, state) {
          state.factory = path.scope.generateUidIdentifier('template')
          state.hoisted = []
          state.autoMemo = autoMemo && !optedOut(path.node)
        },
        exit(path, state) {
          if (!state.hoisted.length) return
          const imports = [t.importSpecifier(state.factory, t.identifier('template'))]
          if (state.memoize) imports.push(t.importSpecifier(state.memoize, t.identifier('memoize')))
          if (state.project) imports.push(t.importSpecifier(state.project, t.identifier('project')))
          path.unshiftContainer('body', [
            t.importDeclaration(imports, t.stringLiteral('rebitjs/template')),
            ...state.hoisted,
          ])
        },
      },
      JSXElement(path, state) {
        if (!stableSite(path)) return
        const values = []
        const shape = collect(path.node, values, path.scope)
        if (!shape) return
        if (state.autoMemo) memoize(t, path, shape, values, state)
        function visitChildren([, , children]) {
          for (const child of children) {
            if (Array.isArray(child)) visitChildren(child)
            else if (typeof child === 'number') values[child] = projectList(values[child], path.scope, state)
          }
        }
        visitChildren(shape)
        const id = path.scope.getProgramParent().generateUidIdentifier(shape[0])
        const args = [t.valueToNode(shape)]
        const resolve = resolver(shape)
        if (delegateClicks || !t.isNullLiteral(resolve)) args.push(resolve)
        if (delegateClicks) args.push(t.booleanLiteral(true))
        const init = t.callExpression(t.cloneNode(state.factory), args)
        t.addComment(init, 'leading', '#__PURE__')
        state.hoisted.push(t.variableDeclaration('const', [t.variableDeclarator(id, init)]))
        const call = t.callExpression(t.cloneNode(id), [t.arrayExpression(values)])
        path.replaceWith(path.parentPath.isJSXFragment() ? t.jsxExpressionContainer(call) : call)
      },
    },
  }
}

/** Vite plugin. Keep the automatic runtime for components and unsupported JSX. */
export const aliases = [
  { find: /^react$/, replacement: 'rebitjs' },
  { find: /^react\/react\.react-server$/, replacement: 'rebitjs/react-server' },
  { find: /^react-dom$/, replacement: 'rebitjs/dom' },
  { find: /^react-dom\/(client|profiling|test-utils)$/, replacement: 'rebitjs/$1' },
  { find: /^react-dom\/(server|static)\.(?:browser|edge)$/, replacement: 'rebitjs/$1.browser' },
  { find: /^react-dom\/((?:server|static)(?:\.node)?|server\.bun)$/, replacement: 'rebitjs/$1' },
  { find: /^react\/(jsx(?:-dev)?-runtime|compiler-runtime)$/, replacement: 'rebitjs/$1' },
]

// CommonJS dependencies need static imports for the asynchronous Wasm entry.
// Rollup binds load, whereas Rolldown passes it as a context method.
function interop() {
  const plugin = commonjs({ include: /node_modules/, strictRequires: 'auto' })
  const transform = plugin.transform
  plugin.transform = async function (code, id, ...args) {
    // Resolve the conventional production/development CommonJS forwarding
    // entry before conversion so Rolldown sees the actual named exports.
    const entry = code.match(/^\s*(?:['"]use strict['"];)?\s*if\s*\(process.env.NODE_ENV === ['"]production['"]\)\s*\{\s*module.exports = require\(['"](.+?)['"]\);\s*\} else \{\s*module.exports = require\(['"](.+?)['"]\);\s*\}\s*$/)
    if (entry && id.includes('/node_modules/') && entry.slice(1).every(path => /^\.\.?\/[\w./-]+$/.test(path))) {
      const file = resolve(dirname(id), entry[process.env.NODE_ENV === 'production' ? 1 : 2])
      this.addWatchFile(file)
      return 'export * from ' + JSON.stringify(file) + '; export { default } from ' + JSON.stringify(file)
    }
    return transform.call(this, code, id, ...args)
  }
  for (const name of ['transform', 'load', 'resolveId']) {
    const hook = plugin[name]
    if (typeof hook !== 'function') continue
    plugin[name] = function (...args) {
      this.load = this.load.bind(this)
      return hook.apply(this, args)
    }
  }
  return plugin
}

export default function rebit({ delegateClicks = false, templates: compile = true, autoMemo = true } = {}) {
  let serve = false
  return {
    name: 'rebit:templates',
    configResolved(config) { serve = config.command === 'serve' && config.server.hmr !== false },
    enforce: 'pre',
    config() {
      return {
        resolve: { alias: aliases, dedupe: ['rebitjs'] },
        ssr: { noExternal: true, external: ['rebitjs'] },
        oxc: { jsx: { runtime: 'automatic', importSource: 'rebitjs' } },
        // Vite prebundles by import name. Keep the aliased loader next to core.wasm.
        optimizeDeps: { exclude: ['rebitjs', 'react', 'react-dom'] },
        build: {
          target: 'esnext',
          rolldownOptions: { plugins: [interop()] },
        },
      }
    },
    async transform(source, id, options) {
      const file = id.split('?')[0]
      const hot = serve && !options?.ssr && source.includes('export')
      if ((!compile && !hot) || !/\.[jt]sx$/.test(file) || file.includes('/node_modules/') || !source.includes('<')) return
      const result = await transformAsync(source, {
        filename: file, configFile: false, babelrc: false, sourceMaps: true,
        parserOpts: { plugins: file.endsWith('.tsx') ? ['typescript', 'jsx'] : ['jsx'] },
        plugins: [hot && refresh, compile && [templates, { delegateClicks, autoMemo }]].filter(Boolean),
      })
      return { code: result.code, map: result.map }
    },
  }
}
