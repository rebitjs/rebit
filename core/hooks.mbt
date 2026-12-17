///|
priv struct Component {
  scope : Value
  render : Watch
  hooks : Array[Hook]
  effects : Array[Watch]
  mut cursor : Int32
}

///|
priv struct Hook {
  mut value : Value
  mut dispatch : Value
  mut compute : Value
  pending : Array[Value]
  mut source : Source?
}

///|
priv struct Context {
  mut component : Component?
}

///|
let active : Context = { component: None, }

///|
// Do not capture the initial externref in a closure. JS null is a valid
// state value but cannot be unboxed as a non-null closure environment.
fn hook(initial : Value, make_signal~ : Bool = false) -> (Component, Hook) {
  guard active.component is Some(c) else {
    fail("Hooks must run inside a function component")
    abort("Invalid hook")
  }
  let i = c.cursor
  c.cursor += 1
  if i == c.hooks.length() {
    c.hooks.push({
      value: if make_signal {
        signal(initial)
      } else if is_fn(initial) {
        call0(initial)
      } else {
        initial
      },
      dispatch: undef(),
      compute: undef(),
      pending: [],
      source: None,
    })
  }
  (c, c.hooks[i])
}

///|
#export_name("useState")
pub fn use_state(initial : Value) -> Value {
  let (c, slot) = hook(initial)
  if !is_fn(slot.dispatch) {
    slot.dispatch = setter(fn(update) {
      if c.render.stopped {
        return
      }
      let during_render = active.component is Some(rendering) &&
        rendering.render.id == c.render.id
      let next = if !during_render && slot.pending.is_empty() &&
        !c.render.dirty && scheduler.current is None && is_fn(update) {
        eager_state(update, slot.value)
      } else {
        update
      }
      if !during_render && slot.pending.is_empty() && same(slot.value, next) {
        return
      }
      slot.pending.push(next)
      if during_render {
        request_restart(c.scope)
      } else {
        c.render.invalidate(ordered=true)
      }
    })
  }
  if scheduled.val && !slot.pending.is_empty() {
    // JS owns the deferred update queue. Restore the committed base before
    // an urgent functional update runs, including a null initial state.
    let previous = Ref(slot.value)
    on_interrupt(fn() { slot.value = previous.val })
  }
  for next in slot.pending {
    slot.value = if is_fn(next) { call1(next, slot.value) } else { next }
  }
  slot.pending.clear()
  slot.pending.shrink_to_fit()
  state_pair(slot.value, slot.dispatch)
}

///|
#export_name("useSignal")
pub fn use_signal(initial : Value) -> Value {
  let (_, slot) = hook(initial, make_signal=true)
  slot.value
}

///|
#export_name("useComputed")
pub fn use_computed(f : Value) -> Value {
  let (_, slot) = hook(undef())
  slot.compute = f
  if slot.source is Some(src) {
    if src.calc is Some(w) {
      w.invalidate()
    }
  } else {
    let src = derived(fn() { call0(slot.compute) })
    slot.source = Some(src)
    slot.value = src.readonly_view()
  }
  slot.value
}

///|
#export_name("rewindHooks")
pub fn rewind_hooks() -> Unit {
  if active.component is Some(c) {
    c.cursor = 0
  }
}
