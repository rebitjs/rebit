// Only self-accept modules whose runtime exports are all function components.
// Other modules use Vite's normal invalidation path, including custom hooks.
export function refresh({ types: t }) {
  return {
    visitor: {
      Program: {
        enter(program) {
          const components = new Map()
          const names = []
          const defaults = []
          function collect(decl, exported) {
            if (decl.isIdentifier()) {
              const binding = program.scope.getBinding(decl.node.name)
              if (!binding?.constant) return false
              decl = binding.path
            }
            if (decl.isVariableDeclaration() && decl.node.declarations.length === 1)
              decl = decl.get('declarations.0')
            let fn = decl.isVariableDeclarator() ? decl.get('init') : decl
            const name = decl.node.id?.name ?? (exported === 'default' ? 'Default' : undefined)
            if (!name || !/^[A-Z]/.test(name)) return false
            names.push(exported ?? name)
            if (components.has(name)) return true
            const hooks = []
            while (fn.isCallExpression()) {
              const callee = fn.node.callee
              const wrapper = callee.name ?? callee.property?.name
              if (!['memo', 'forwardRef'].includes(wrapper)) return false
              hooks.push(wrapper)
              fn = fn.get('arguments.0')
            }
            if (!(fn.isFunctionDeclaration() || fn.isArrowFunctionExpression() || fn.isFunctionExpression()))
              return false
            fn.traverse({
              Function(p) { p.skip() },
              CallExpression(p) {
                const callee = p.node.callee
                const hook = callee.name ?? callee.property?.name
                if (!hook || !/^use[A-Z]/.test(hook)) return
                const binding = p.parentPath.isVariableDeclarator() ? p.parentPath.get('id').getSource() : ''
                hooks.push(hook + ':' + binding)
              },
            })
            components.set(name, { name, fn, signature: hooks.join(',') })
            return true
          }
          for (const stmt of program.get('body')) {
            if (!stmt.isExportDeclaration() || stmt.node.exportKind === 'type') continue
            if (stmt.node.source) return
            const decl = stmt.get('declaration')
            if (!decl.node) {
              for (const spec of stmt.get('specifiers')) {
                if (spec.node.exportKind === 'type') continue
                if (!collect(spec.get('local'), spec.node.exported.name)) return
              }
              continue
            }
            if (decl.isTSInterfaceDeclaration() || decl.isTSTypeAliasDeclaration()) continue
            if (!collect(decl, stmt.isExportDefaultDeclaration() ? 'default' : undefined)) return
            if (stmt.isExportDefaultDeclaration() && decl.isIdentifier()) defaults.push(stmt)
          }
          if (!components.size) return
          // A default expression captures its current value. Use a live
          // binding so the function declaration's refresh wrapper is exported.
          for (const stmt of defaults) stmt.replaceWith(t.exportNamedDeclaration(null, [
            t.exportSpecifier(stmt.node.declaration, t.identifier('default')),
          ]))
          const bind = program.scope.generateUidIdentifier('refresh')
          program.unshiftContainer('body', t.importDeclaration(
            [t.importSpecifier(bind, t.identifier('bindRefresh'))], t.stringLiteral('rebitjs/refresh')))
          const hot = () => t.memberExpression(t.metaProperty(t.identifier('import'), t.identifier('meta')), t.identifier('hot'))
          for (const { name, fn, signature } of components.values()) {
            const call = value => t.callExpression(t.cloneNode(bind), [
              hot(), t.stringLiteral(name), t.stringLiteral(signature), value,
            ])
            if (fn.isFunctionDeclaration() && fn.node.id) {
              program.pushContainer('body', t.expressionStatement(
                t.assignmentExpression('=', t.identifier(name), call(t.identifier(name)))))
            } else fn.replaceWith(call(t.toExpression(fn.node)))
          }
          program.pushContainer('body', t.ifStatement(hot(), t.blockStatement([
            t.expressionStatement(t.callExpression(t.memberExpression(t.cloneNode(bind), t.identifier('accept')),
              [hot(), t.stringLiteral(names.sort().join(','))])),
            t.expressionStatement(t.callExpression(t.memberExpression(hot(), t.identifier('accept')), [])),
          ])))
        },
      },
    },
  }
}
