// Expose the same global symbols that JSX, react-is and component libraries
// compare by identity. The renderer resolves them only when invoking a type.
import type * as components from './components.js'
import type * as visibility from './visibility.js'
import type * as transitions from './transitions.js'

export const ActivityType = Symbol.for('react.activity') as symbol & typeof visibility.Activity
export const ProfilerType = Symbol.for('react.profiler') as symbol & typeof components.Profiler
export const StrictModeType = Symbol.for('react.strict_mode') as symbol & typeof components.StrictMode
export const SuspenseType = Symbol.for('react.suspense') as symbol & typeof components.Suspense
export const ViewTransitionType = Symbol.for('react.view_transition') as symbol & typeof transitions.ViewTransition

export function builtinName(type: symbol) {
  switch (type) {
    case ActivityType: return 'Activity'
    case ProfilerType: return 'Profiler'
    case StrictModeType: return 'StrictMode'
    case SuspenseType: return 'Suspense'
    case ViewTransitionType: return 'ViewTransition'
    case Symbol.for('react.fragment'): return 'Fragment'
  }
}
