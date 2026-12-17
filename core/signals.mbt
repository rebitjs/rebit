///|
/// The graph owns both component subscriptions and leaf DOM bindings.
/// A computed source only connects upstream while it has live readers.
priv struct Source {
  mut value : Value
  mut version : Int32
  mut first : Dependency?
  mut last : Dependency?
  mut calc : Watch?
}

///|
priv struct Watch {
  id : Int32
  mut deps : Array[Dependency]
  mut cursor : Int32
  mut dirty : Bool
  mut stopped : Bool
  mut running : Bool
  mut run : () -> Unit
  mut output : Source?
  mut cleanup : Value?
  sync : Bool
}

///|
/// Each watch owns one dependency per distinct source. The same record
/// links live readers in subscription order, with O(1) removal.
priv struct Dependency {
  source : Source
  reader : Watch
  mut prev : Dependency?
  mut next : Dependency?
  mut version : Int32
}

///|
priv struct Scheduler {
  mut current : Watch?
  mut serial : Int32
  mut depth : Int32
  mut flushing : Bool
  effects : Array[Watch?]
  mut pending_cells : Bool
  renders : Array[Watch?]
  mut scheduled : Bool
}

///|
let scheduler : Scheduler = {
  current: None,
  serial: 0,
  depth: 0,
  flushing: false,
  effects: [],
  pending_cells: false,
  renders: [],
  scheduled: false,
}

///|
fn Source::new(value : Value) -> Source {
  { value, version: 0, first: None, last: None, calc: None, }
}

///|
fn Watch::new(run : () -> Unit, sync~ : Bool = true) -> Watch {
  scheduler.serial += 1
  {
    id: scheduler.serial,
    deps: [],
    cursor: 0,
    dirty: true,
    stopped: false,
    running: false,
    run,
    output: None,
    cleanup: None,
    sync,
  }
}

///|
fn Watch::live(self : Watch) -> Bool {
  match self.output {
    None => true
    Some(out) => out.first is Some(_)
  }
}

///|
fn Dependency::detach(self : Dependency) -> Unit {
  let src = self.source
  if self.prev is Some(prev) {
    prev.next = self.next
  } else {
    // Inactive computed sources keep dependency versions without subscribing.
    guard src.first is Some(first) && physical_equal(first, self) else {
      return
    }
    src.first = self.next
  }
  if self.next is Some(next) {
    next.prev = self.prev
  } else {
    src.last = self.prev
  }
  self.prev = None
  self.next = None
  if src.first is None && src.calc is Some(calc) {
    for dep in calc.deps {
      dep.detach()
    }
  }
}

///|
fn Watch::clean(self : Watch) -> Unit {
  if self.cleanup is Some(cleanup) {
    self.cleanup = None
    untracked(cleanup) |> ignore
  }
}

///|
fn Watch::stop(self : Watch) -> Unit {
  if self.stopped {
    return
  }
  self.stopped = true
  for dep in self.deps {
    dep.detach()
  }
  self.deps = []
  self.clean()
}

///|
fn Watch::execute(self : Watch) -> Unit {
  if self.stopped {
    return
  }
  if self.running {
    fail("Cyclic signal computation")
    return
  }
  self.running = true
  self.dirty = false
  let prev = scheduler.current
  self.cursor = 0
  self.clean()
  scheduler.current = Some(self)
  (self.run)()
  scheduler.current = prev
  self.running = false
  // Reads move to the front in execution order. Only the unused tail
  // needs to be disconnected, including when a branch stops reading.
  if self.cursor < self.deps.length() {
    for i in self.cursor..<self.deps.length() {
      self.deps[i].detach()
    }
    self.deps.truncate(self.cursor)
    self.deps.shrink_to_fit()
  }
}

///|
fn Watch::invalidate(self : Watch, ordered~ : Bool = false) -> Unit {
  if self.dirty || self.stopped {
    return
  }
  self.dirty = true
  if self.output is Some(out) {
    out.notify()
  } else if self.sync {
    scheduler.effects.push(Some(self))
  } else {
    // A parent reconciles its dirty children, or disposes them. Visit
    // component watches in mount order even when the child updated first.
    let renders = scheduler.renders
    let mut i = renders.length()
    renders.push(Some(self))
    while ordered && i > 0 {
      guard renders[i - 1] is Some(prev) && prev.id > self.id else { break }
      renders[i] = Some(prev)
      i -= 1
    }
    renders[i] = Some(self)
    if !scheduler.scheduled {
      scheduler.scheduled = true
      microtask(flush_renders)
    }
  }
}

///|
fn Source::notify(self : Source) -> Unit {
  // Refreshing a useComputed closure during its owner's render should
  // update its leaf bindings without scheduling the same render again.
  let mut cursor = self.first
  while cursor is Some(dep) {
    cursor = dep.next
    if !dep.reader.running {
      dep.reader.invalidate()
    }
  }
}

///|
fn commit_cells() -> Unit {
  if scheduler.pending_cells {
    scheduler.pending_cells = false
    flush_cell_queue()
  }
}

///|
#export_name("isTracking")
pub fn is_tracking() -> Bool {
  scheduler.current is Some(_)
}

///|
#export_name("queueCells")
pub fn queue_cells() -> Unit {
  scheduler.pending_cells = true
  flush_effects()
}

///|
/// Array.clear retains its buffer on WasmGC. Release cancelled watches
/// just as drain releases completed ones.
fn discard_queue(queue : Array[Watch?], start : Int32) -> Unit {
  for i in start..<queue.length() {
    if queue[i] is Some(w) {
      w.dirty = false
      queue[i] = None
    }
  }
  queue.clear()
  scheduler.scheduled = false
}

///|
fn drain(queue : Array[Watch?]) -> Unit {
  let mut i = 0
  // Bound recursive waves, not the number of independent updates in a batch.
  let mut end = queue.length()
  let mut depth = 0
  while i < queue.length() {
    if i == end {
      depth += 1
      end = queue.length()
      if depth > 50 {
        discard_queue(queue, i)
        scheduler.flushing = false
        fail("Maximum update depth exceeded. This could be an infinite loop.")
        return
      }
    }
    commit_cells()
    let entry = queue[i]
    // Drop the reference as we drain. This keeps the backing storage
    // reusable without retaining any completed bindings or DOM nodes.
    queue[i] = None
    i += 1
    if entry is Some(w) && w.dirty && !w.stopped {
      w.execute()
    }
  }
  let oversized = i > 4096
  queue.clear()
  if oversized {
    queue.shrink_to_fit()
  }
}

///|
#export_name("hasUpdates")
pub fn has_updates() -> Bool {
  !scheduler.renders.is_empty()
}

///|
#export_name("flushSync")
pub fn flush_renders() -> Unit {
  drain(scheduler.renders)
  scheduler.scheduled = false
  flush_effects()
}

///|
fn flush_effects() -> Unit {
  if scheduler.depth == 0 && !scheduler.flushing {
    scheduler.flushing = true
    commit_cells()
    drain(scheduler.effects)
    commit_cells()
    scheduler.flushing = false
  }
}

///|
fn Source::write(self : Source, v : Value) -> Unit {
  if same(self.value, v) {
    return
  }
  self.value = v
  self.version += 1
  self.notify()
  flush_effects()
}

///|
/// Inactive computed values retain version stamps but no upstream listeners.
fn Source::refresh(self : Source) -> Unit {
  guard self.calc is Some(w) else { return }
  if w.running {
    fail("Cyclic signal computation")
    return
  }
  if !w.dirty && !w.live() {
    for dep in w.deps {
      dep.source.refresh()
      if dep.source.version != dep.version {
        w.dirty = true
        break
      }
    }
  }
  if w.dirty {
    w.execute()
  }
}

///|
fn Dependency::attach(self : Dependency) -> Unit {
  let src = self.source
  self.prev = src.last
  src.last = Some(self)
  if self.prev is Some(prev) {
    prev.next = Some(self)
    return
  }
  src.first = Some(self)
  if src.calc is Some(calc) {
    for dep in calc.deps {
      dep.attach()
    }
  }
}

///|
fn Source::read(self : Source) -> Value {
  self.refresh()
  if scheduler.current is Some(w) && !w.stopped {
    w.track(self)
  }
  self.value
}

///|
fn Watch::track(self : Watch, src : Source) -> Unit {
  let i = self.cursor
  let deps = self.deps
  // Stable reads need only a version update. Move changed dependencies
  // into read order so execute can disconnect the remaining tail.
  if i >= deps.length() || !physical_equal(deps[i].source, src) {
    // A live watch would already be linked to any source it has read.
    // Avoid a quadratic scan on the first read of a list of fresh signals.
    let live = self.live()
    let existing = if live && src.first is None {
      None
    } else {
      deps.search_by(fn(dep) { physical_equal(dep.source, src) })
    }
    let found = match existing {
      Some(j) => if j < i { return } else { j }
      None => {
        let dep : Dependency = {
          source: src,
          version: src.version,
          reader: self,
          prev: None,
          next: None,
        }
        deps.push(dep)
        if live {
          dep.attach()
        }
        deps.length() - 1
      }
    }
    if found != i {
      let dep = deps[found]
      deps[found] = deps[i]
      deps[i] = dep
    }
  }
  deps[i].version = src.version
  self.cursor += 1
}

///|
fn Source::readonly_view(self : Source) -> Value {
  make_computed(fn() { self.read() })
}

///|
#export_name("signal")
pub fn signal(v : Value) -> Value {
  let src = Source::new(v)
  make_signal(fn() { src.read() }, fn(next) { src.write(next) })
}

///|
fn derived(compute : () -> Value) -> Source {
  let source = Source::new(undef())
  let w = Watch::new(fn() {
    let v = compute()
    if !same(source.value, v) {
      source.value = v
      source.version += 1
    }
  })
  w.output = Some(source)
  source.calc = Some(w)
  source
}

///|
#export_name("computed")
pub fn computed(f : Value) -> Value {
  derived(fn() { call0(f) }).readonly_view()
}

///|
#export_name("effect")
pub fn effect(f : Value) -> Value {
  let w = Watch::new(fn() { () })
  w.run = fn() {
    let cleanup = call0(f)
    if is_fn(cleanup) {
      w.cleanup = Some(cleanup)
    }
  }
  if active.component is Some(c) {
    c.effects.push(w)
  }
  begin_batch()
  w.execute()
  end_batch()
  callback(fn() { w.stop() })
}

///|
#export_name("beginBatch")
pub fn begin_batch() -> Unit {
  scheduler.depth += 1
}

///|
#export_name("endBatch")
pub fn end_batch() -> Unit {
  scheduler.depth -= 1
  flush_effects()
}

///|
#export_name("untracked")
pub fn untracked(f : Value) -> Value {
  let prev = scheduler.current
  scheduler.current = None
  let result = call0(f)
  scheduler.current = prev
  result
}

///|
#export_name("discardUpdates")
pub fn discard_updates() -> Unit {
  discard_queue(scheduler.renders, 0)
}
