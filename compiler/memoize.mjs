export const optedOut = body => body.directives?.some(d => d.value.value === 'use no memo')

// A closed parameter pattern lists every prop visible to the component.
// Compare those fields directly, avoiding two Object.keys arrays per row.
// Single-prop lists already use the projection path with shallowEqual.
function comparator(t, fn, param) {
  if (!t.isObjectPattern(param) || param.properties.length < 2 ||
      !param.properties.every(p => t.isIdentifier(p.key)) || fn.scope.getProgramParent().hasOwnBinding('Object')) return
  let capturesArguments = false
  fn.traverse({
    ReferencedIdentifier(path) {
      if (path.node.name === 'arguments' || path.node.name === 'eval') capturesArguments = true
    },
  })
  if (capturesArguments) return
  const args = [t.identifier('a'), t.identifier('b')]
  const checks = param.properties.map(({key}) => t.callExpression(
    t.memberExpression(t.identifier('Object'), t.identifier('is')),
    args.map(arg => t.memberExpression(t.cloneNode(arg), t.identifier(key.name))),
  ))
  return t.arrowFunctionExpression(args, checks.reduce((a,b) => t.logicalExpression('&&', a, b)))
}

// Only infer memoization for a whole component, never a conditional site,
// a mapper, or the render function passed to an explicit wrapper.
export function memoize(t, path, shape, values, state) {
  const fn = path.getFunctionParent()
  if (!fn || fn.node.async || fn.node.generator || optedOut(fn.node.body)) return
  const declaration = fn.isFunctionDeclaration()
  const parent = fn.parentPath
  if (!declaration && !(parent.isVariableDeclarator() && parent.parentPath.isVariableDeclaration({ kind: 'const' }))) return
  const id = declaration ? fn.node.id : parent.node.id
  if (!t.isIdentifier(id) || !/^[A-Z]/.test(id.name)) return
  const binding = fn.parentPath.scope.getBinding(id.name)
  if (!binding?.constant || !binding.scope.path.isProgram()) return

  // Whitelist expressions derived from immutable props and local state.
  // Handler bodies run at event time and need no render-time analysis.
  const locals = new Set()
  function pure(node) {
    if (t.isIdentifier(node)) return locals.has(node.name)
    if (t.isMemberExpression(node) || t.isOptionalMemberExpression(node)) {
      const key = node.property
      return pure(node.object) && (node.computed
        ? t.isNumericLiteral(key) || (t.isStringLiteral(key) && key.value !== 'current')
        : t.isIdentifier(key) && key.name !== 'current')
    }
    if (t.isConditionalExpression(node)) return pure(node.test) && pure(node.consequent) && pure(node.alternate)
    if (t.isLogicalExpression(node) || t.isBinaryExpression(node)) return pure(node.left) && pure(node.right)
    if (t.isUnaryExpression(node)) return node.operator !== 'delete' && pure(node.argument)
    if (t.isTemplateLiteral(node)) return node.expressions.every(pure)
    return t.isStringLiteral(node) || t.isNumericLiteral(node) || t.isBooleanLiteral(node) ||
      t.isNullLiteral(node) || t.isBigIntLiteral(node) || t.isArrowFunctionExpression(node) || t.isFunctionExpression(node)
  }
  function local(pattern) {
    if (t.isIdentifier(pattern)) {
      locals.add(pattern.name)
      return true
    }
    if (t.isAssignmentPattern(pattern)) return pure(pattern.right) && local(pattern.left)
    if (t.isObjectPattern(pattern)) return pattern.properties.every(p =>
      t.isObjectProperty(p) && !p.computed && !t.isIdentifier(p.key, { name: 'current' }) && local(p.value))
    return false
  }
  const { body, params } = fn.node
  if (params.length > 1 || !params.every(local)) return
  if (t.isBlockStatement(body)) {
    if (body.body.at(-1)?.argument !== path.node) return
    for (const stmt of body.body.slice(0, -1)) {
      if (!t.isVariableDeclaration(stmt, { kind: 'const' })) return
      for (const { id, init } of stmt.declarations) {
        if (t.isCallExpression(init) && t.isIdentifier(init.callee)) {
          const hook = fn.scope.getBinding(init.callee.name)?.path
          if (!hook?.isImportSpecifier() || !init.arguments.every(pure)) return
          const source = hook.parent.source.value
          if (source !== 'react' && source !== 'rebitjs' && source !== 'rebitjs/signals') return
          if (t.isIdentifier(hook.node.imported, { name: 'useState' }) && t.isArrayPattern(id)) {
            if (!id.elements.every(el => !el || local(el))) return
            continue
          }
          if (!t.isIdentifier(hook.node.imported, { name: 'useSignal' })) return
        } else if (!pure(init)) return
        if (!local(id)) return
      }
    }
  } else if (body !== path.node) return
  if (!values.every(pure)) return

  state.memoize ??= binding.scope.generateUidIdentifier('memoize')
  const args = [t.identifier(id.name)]
  const equal = comparator(t, fn, params[0])
  if (equal) args.push(equal)
  // A direct text prop has no render-time reads beyond the prop itself.
  // No hooks, default expressions, keys or other dynamic slots may be present.
  const [param] = params
  if ((!t.isBlockStatement(body) || body.body.length === 1) &&
      t.isObjectPattern(param) && param.properties.length === 1 &&
      shape[1].every(([name]) => name !== 'key') && shape[2].length === 1 && shape[2][0] === 0 &&
      values.length === 1 && t.isIdentifier(values[0])) {
    const { key, value } = param.properties[0]
    if (t.isIdentifier(key) && t.isIdentifier(value, { name: values[0].name }))
      args.push(t.unaryExpression('void', t.numericLiteral(0)), t.stringLiteral(key.name))
  }
  const mark = t.expressionStatement(t.callExpression(t.cloneNode(state.memoize), args))
  if (declaration) state.hoisted.push(mark)
  else parent.getStatementParent().insertAfter(mark)
}
