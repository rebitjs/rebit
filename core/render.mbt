///|
/// A component owns its children's range. Only fragments and empty results
/// need an anchor. A normal component adds no DOM nodes of its own.
priv struct Instance {
  mut vnode : Value
  kind : Int32
  key : String
  mut dom : Value
  mut children : Array[Instance]
  mut component : Component?
  mut bindings : Array[(String, Watch)]?
}

///|
/// The host owns the commit queue. An interrupted update must also restore
/// the diff baseline or an equal urgent value would skip the deferred write.
let scheduled : Ref[Bool] = Ref(false)

///|
#export_name("setScheduled")
pub fn set_scheduled(value : Bool) -> Unit {
  scheduled.val = value
}

///|
fn Instance::remember(self : Instance, previous : Value) -> Unit {
  let saved = Ref(previous)
  on_interrupt(fn() { self.vnode = saved.val })
}

///|
fn Instance::new(
  vnode : Value,
  kind : Int32,
  key : String,
  dom : Value,
  children~ : Array[Instance] = [],
) -> Instance {
  { vnode, kind, key, dom, children, component: None, bindings: None, }
}

///|
const TEXT = 0

///|
const ELEMENT = 1

///|
const COMPONENT = 2

///|
const FRAGMENT = 3

///|
const BINDING = 4

///|
const TEMPLATE = 5

///|
/// Private to a template slot. The dom field holds the ordered roots and
/// vnode holds their immutable descriptors. No per-row watches exist yet.
const LEAVES = 6

///|
const PORTAL = 7

///|
const EMPTY = 8

///|
fn Instance::range(self : Instance) -> Bool {
  self.kind == COMPONENT || self.kind == FRAGMENT
}

///|
fn Instance::first(self : Instance) -> Value {
  if self.range() && !self.children.is_empty() {
    self.children[0].first()
  } else {
    self.dom
  }
}

///|
fn Instance::host_node(self : Instance) -> Value {
  if self.range() {
    for child in self.children {
      let node = child.host_node()
      if !same(node, undef()) {
        return node
      }
    }
    return undef()
  }
  if self.kind == EMPTY || self.kind == PORTAL {
    return undef()
  }
  self.dom
}

///|
fn Instance::last(self : Instance) -> Value {
  if self.kind == COMPONENT {
    self.children[self.children.length() - 1].last()
  } else {
    self.dom
  }
}

///|
fn Instance::move_to(self : Instance, parent : Value, before : Value) -> Unit {
  if self.range() {
    for child in self.children {
      child.move_to(parent, before)
    }
  }
  if self.kind != COMPONENT {
    insert(parent, self.dom, before)
  }
}

///|
fn Instance::retire(self : Instance, remove : Bool) -> Unit {
  if scheduled.val {
    stage_mutation(fn() { self.dispose(remove) })
  } else {
    self.dispose(remove)
  }
}

///|
fn Instance::dispose(self : Instance, remove : Bool) -> Unit {
  if self.kind == LEAVES {
    release_leaves(self.dom, self.vnode, remove)
    return
  }
  if self.kind == TEMPLATE {
    release_template(self.dom, self.vnode)
  }
  if self.component is Some(c) {
    c.render.stop()
    dispose_scope(c.scope)
    for w in c.effects {
      w.stop()
    }
  }
  // The document owns html, head and body. When one of them unmounts
  // remove only the children this renderer actually acquired.
  let singleton = self.kind == ELEMENT && release_element(self.dom, self.vnode)
  if self.bindings is Some(bindings) {
    for (_, w) in bindings {
      w.stop()
    }
  }
  for child in self.children {
    child.dispose(singleton || self.kind == PORTAL || (remove && self.range()))
  }
  // Portal listeners belong to a different container. Release the marker
  // even when an ancestor handles removal of the local DOM subtree.
  if self.kind == PORTAL || (remove && self.kind != COMPONENT) {
    remove_node(self.dom)
  }
}

///|
fn Instance::unbind(self : Instance, slot : String) -> Unit {
  if self.bindings is Some(bindings) &&
    bindings.search_by(fn(entry) { entry.0 == slot }) is Some(i) {
    bindings.remove(i).1.stop()
    bindings.shrink_to_fit()
  }
}

///|
fn Instance::bind(
  self : Instance,
  slot : String,
  target : Value,
  name : String,
  v : Value,
  old : Value,
) -> Unit {
  // Keep the committed watch alive until a replacement is committed.
  if scheduled.val {
    // Either side may be JS null. Store both in a non-null closure payload.
    let values = Ref((v, old))
    stage_mutation(fn() {
      let (next, previous) = values.val
      self.bind_now(slot, target, name, next, previous)
    })
  } else {
    self.bind_now(slot, target, name, v, old)
  }
}

///|
fn Instance::bind_now(
  self : Instance,
  slot : String,
  target : Value,
  name : String,
  v : Value,
  old : Value,
) -> Unit {
  self.unbind(slot)
  let mut prev = if is_signal(old) { read_signal(old) } else { old }
  if !is_signal(v) {
    if name == "" {
      set_text(target, v)
    } else {
      set_prop(target, name, v, prev)
    }
    return
  }
  let w = Watch::new(fn() { () })
  w.run = fn() {
    // The first tracked read resolves a signal (or promotes a shared cell).
    // A scalar binding has a fixed input until unbind. Read that source
    // directly instead of crossing to JS and back through its value getter.
    let next = if w.deps.length() == 1 {
      let dep = w.deps[0]
      dep.source.refresh()
      w.cursor = 1
      if dep.version == dep.source.version && name == "" {
        return
      }
      dep.version = dep.source.version
      dep.source.value
    } else {
      read_signal(v)
    }
    if name == "" {
      set_text(target, next)
    } else {
      set_prop(target, name, next, prev)
      prev = next
    }
  }
  match self.bindings {
    Some(bindings) => bindings.push((slot, w))
    None => self.bindings = Some([(slot, w)])
  }
  w.execute()
}

///|
fn Instance::connector(self : Instance) -> Connect {
  fn(slot, target, name, next, old, parent, tree, index) {
    self.connect(slot, target, name, next, old, parent, tree, index)
  }
}

///|
/// A structural slot ends at its text placeholder when it has siblings.
/// An exclusive slot can append and clear directly without a marker.
fn Instance::connect(
  self : Instance,
  slot : String,
  target : Value,
  name : String,
  next : Value,
  old : Value,
  parent : Value,
  tree : Bool,
  index : Int32,
) -> Unit {
  let pos = self.children.search_by(fn(child) { child.key == slot })
  if scheduled.val {
    let previous = self.children.copy()
    on_interrupt(fn() { self.children = previous })
  }
  if index >= 0 && pos is Some(i) {
    // The compiler guarantees the same component, key and list length.
    if scheduled.val {
      self.children[i].remember(self.children[i].vnode)
    }
    self.children[i].vnode = undef()
    self.children[i].children[index].update(parent, next)
  } else if tree {
    if scheduled.val {
      stage_mutation(fn() { self.unbind(slot) })
    } else {
      self.unbind(slot)
    }
    let region = match pos {
      Some(i) => self.children[i]
      None => {
        if !same(target, undef()) {
          set_text(target, undef())
        }
        let child = Instance::new(undef(), FRAGMENT, slot, target)
        // Bulk-mounted templates share an empty list until their first
        // structural slot. Never mutate the shared list.
        if self.children.is_empty() {
          self.children = [child]
        } else {
          self.children.push(child)
        }
        child
      }
    }
    region.patch_list(parent, next, target)
  } else {
    if pos is Some(i) {
      let region = self.children.remove(i)
      self.children.shrink_to_fit()
      for child in region.children {
        child.retire(true)
      }
    }
    self.bind(slot, target, name, next, old)
  }
}

///|
fn Instance::patch_element(self : Instance, prev : Value) -> Unit {
  let next = props(self.vnode)
  diff_props(self.dom, prev, next, fn(name, v, old) {
    self.bind(name, self.dom, name, v, old)
  })
  self.children = reconcile(
    self.dom,
    self.children,
    children(self.vnode),
    undef(),
    owned=true,
  )
  finish_element(self.dom, next)
}

///|
fn Instance::mount_component(
  self : Instance,
  parent : Value,
  before : Value,
) -> Unit {
  let mut initial_anchor = before
  let w = Watch::new(fn() { () }, sync=false)
  let c : Component = {
    scope: new_scope(
      parent,
      fn(abandon) { if abandon { w.stop() } else { w.invalidate() } },
      fn(start) { if start { self.first() } else { self.host_node() } },
    ),
    render: w,
    hooks: [],
    effects: [],
    cursor: 0,
  }
  self.component = Some(c)
  w.run = fn() {
    let prev = active.component
    active.component = Some(c)
    c.cursor = 0
    let result = render_component(self.vnode, c.scope)
    active.component = prev
    // Reads while diffing host props must not subscribe the component.
    scheduler.current = None
    let old = self.children
    let single = old.length() == 1 && old[0].kind == TEMPLATE
    let prev = if single { old[0].vnode } else { undef() }
    // A suspended render keeps its committed range. A single compiled root
    // needs neither a sibling lookup nor a keyed diff.
    match match_root(prev, result) {
      -1 =>
        if old.is_empty() {
          self.children = [mount(parent, undef(), EMPTY, "", initial_anchor)]
        }
      2 => ()
      1 if single => {
        if scheduled.val {
          old[0].remember(prev)
        }
        old[0].vnode = result
        patch_template(old[0].dom, result, prev, old[0].connector())
      }
      1 if old.is_empty() =>
        self.children = [mount(parent, result, TEMPLATE, "", initial_anchor)]
      _ => {
        let end = if old.is_empty() {
          initial_anchor
        } else {
          next_sibling(self.last())
        }
        self.children = reconcile(parent, old, result, end)
      }
    }
    finish_scope(c.scope)
  }
  w.execute()
  // Do not retain a sibling through the render closure.
  initial_anchor = undef()
}

///|
fn mount(
  parent : Value,
  vnode : Value,
  t : Int32,
  k : String,
  before : Value,
) -> Instance {
  if t == TEMPLATE {
    let node = Instance::new(vnode, TEMPLATE, k, undef(), children=no_slots)
    node.dom = mount_template(vnode, parent, before, node.connector())
    return node
  }
  let dom = match t {
    COMPONENT => undef()
    ELEMENT => element_node(vnode, parent, before)
    TEXT => text_node(vnode, parent)
    BINDING => text_node(undef(), parent)
    _ => marker(parent)
  }
  let node = Instance::new(vnode, t, k, dom)
  if t == ELEMENT {
    node.patch_element(undef())
  }
  if t != COMPONENT {
    insert(parent, dom, before)
  }
  match t {
    COMPONENT => node.mount_component(parent, before)
    PORTAL =>
      with_portal(parent, tag(vnode), dom, fn() {
        node.children = reconcile(tag(vnode), [], children(vnode), undef())
      })
    FRAGMENT => node.children = reconcile(parent, [], children(vnode), dom)
    BINDING => node.bind("", dom, "", vnode, undef())
    _ => ()
  }
  node
}

///|
fn Instance::update_component(
  self : Instance,
  c : Component,
  v : Value,
  status : Int32,
) -> Unit {
  if status == 2 {
    return
  }
  if scheduled.val {
    self.remember(self.vnode)
  }
  self.vnode = v
  // A compiler-proven scalar leaf owns no hooks or tracked reads.
  // Keep the normal component scope for all other transitions.
  if status == 3 &&
    self.children.length() == 1 &&
    self.children[0].kind == TEMPLATE {
    let child = self.children[0]
    if patch_text_template(child.dom, child.vnode, v) {
      return
    }
  }
  c.render.execute()
}

///|
fn Instance::update(self : Instance, parent : Value, v : Value) -> Unit {
  let prev = self.vnode
  if self.component is Some(c) {
    self.update_component(c, v, match_component(prev, v, c.render.dirty))
    return
  }
  if same(prev, v) {
    return
  }
  if scheduled.val {
    self.remember(prev)
  }
  self.vnode = v
  match self.kind {
    TEXT => set_text(self.dom, v)
    TEMPLATE => patch_template(self.dom, v, prev, self.connector())
    ELEMENT => self.patch_element(props(prev))
    PORTAL =>
      with_portal(parent, tag(v), self.dom, fn() {
        self.children = reconcile(tag(v), self.children, children(v), undef())
      })
    FRAGMENT =>
      self.children = reconcile(parent, self.children, children(v), self.dom)
    BINDING => self.bind("", self.dom, "", v, prev)
    _ => ()
  }
}

///|
/// Clones share an empty child list until connect adds a structural slot.
let no_slots : Array[Instance] = []

///|
fn template_registrar(
  nodes : Array[Instance],
) -> (Value, String, Value) -> Unit {
  fn(v, k, dom) {
    nodes.push(Instance::new(v, TEMPLATE, k, dom, children=no_slots))
  }
}

///|
/// Ordinary runs start with a known template. A validated keyed snapshot
/// can instead retain just the roots until a slot needs an instance.
fn mount_run(
  parent : Value,
  nodes : Array[Instance],
  values : Value,
  first : Value,
  n : Int32,
  end : Value,
  roots~ : Value = undef(),
) -> Value {
  mount_templates(
    parent,
    values,
    first,
    nodes.length(),
    n,
    end,
    template_registrar(nodes),
    fn(slot, target, name, next, old, parent, tree, index) {
      nodes[nodes.length() - 1].connect(
        slot, target, name, next, old, parent, tree, index,
      )
    },
    roots,
  )
}

///|
fn Instance::mount_leaves(
  self : Instance,
  parent : Value,
  values : Value,
  roots : Value,
  n : Int32,
  end : Value,
) -> Unit {
  let expanded = []
  let mounted = mount_run(parent, expanded, values, undef(), n, end, roots~)
  self.children = if same(mounted, undef()) {
    expanded
  } else {
    [Instance::new(values, LEAVES, "", mounted)]
  }
}

///|
/// A slot's fragment stores the last committed keyed template snapshot.
/// Only materialized keyed templates may use a compact array of roots.
fn Instance::patch_list(
  self : Instance,
  parent : Value,
  values : Value,
  end : Value,
) -> Unit {
  let prev = self.vnode
  let snapshot = template_list(values)
  // A negative prefix means either a mutated public array or a non-template.
  let prefix = if same(snapshot, undef()) {
    -1
  } else {
    template_prefix(prev, snapshot, values)
  }
  let cached = prefix >= 0
  self.vnode = if cached { snapshot } else { undef() }
  let old = self.children
  let packed = old.length() == 1 && old[0].kind == LEAVES
  if scheduled.val {
    // Packed lists can splice and swap DOM nodes directly. Expand only
    // the speculative list so the normal commit queue controls every move.
    on_interrupt(fn() {
      self.vnode = prev
      self.children = old
    })
    let pending = if packed {
      let expanded : Array[Instance] = Array(capacity=count(prev))
      expand_leaves(old[0].dom, prev, template_registrar(expanded))
      expanded
    } else {
      old
    }
    let next = if cached { snapshot } else { values }
    self.children = reconcile(parent, pending, next, end, owned=true)
    return
  }
  if !packed && !cached {
    self.children = reconcile(parent, old, values, end, owned=true)
    return
  }
  let size = if packed { count(prev) } else { old.length() }
  let n = count(values)
  if prefix == size {
    if n == size {
      return
    }
    if packed || (size == 0 && n >= 4) {
      let roots = if packed { old[0].dom } else { undef() }
      self.mount_leaves(parent, snapshot, roots, n, end)
    } else {
      mount_tail(parent, old, snapshot, n, end)
    }
    return
  }
  if cached && !same(prev, undef()) {
    if n < size && template_deletion(prev, snapshot, prefix) {
      if packed {
        delete_leaves(old[0].dom, prev, prefix, size - n)
        old[0].vnode = snapshot
      } else {
        delete_range(old, prefix, size - n)
      }
      return
    }
    if n == size {
      let other = template_exchange(prev, snapshot, prefix)
      if other >= 0 {
        if packed {
          swap_leaves(parent, old[0].dom, prefix, other)
          old[0].vnode = snapshot
        } else {
          swap_templates(parent, old, prefix, other)
        }
        return
      }
    }
  }
  let replace = prefix == 0 &&
    !same(prev, undef()) &&
    disjoint_templates(prev, snapshot)
  if packed {
    let roots = old[0].dom
    if n == 0 || replace {
      let cleared = clear_list(
        parent,
        item(roots, 0),
        item(roots, size - 1),
        end,
      )
      old[0].retire(!cleared)
      self.children = []
      if n > 0 {
        self.mount_leaves(parent, snapshot, undef(), n, end)
      }
      return
    }
    let expanded : Array[Instance] = Array(capacity=size)
    expand_leaves(roots, prev, template_registrar(expanded))
    self.children = expanded
  } else if replace {
    replace_tail(parent, old, snapshot, n, 0, end, true)
    return
  }
  let next = if cached { snapshot } else { values }
  self.children = reconcile(
    parent,
    self.children,
    next,
    end,
    owned=true,
    matched=if cached { prefix } else { 0 },
  )
}

///|
fn replace_tail(
  parent : Value,
  old : Array[Instance],
  values : Value,
  n : Int32,
  start : Int32,
  end : Value,
  owned : Bool,
) -> Unit {
  let cleared = start == 0 &&
    owned &&
    old.length() > 1 &&
    clear_list(parent, old[0].first(), old[old.length() - 1].last(), end)
  for j in start..<old.length() {
    old[j].retire(!cleared)
  }
  let shrinking = n < old.length()
  old.truncate(start)
  if n > start {
    mount_tail(parent, old, values, n, end)
  }
  if shrinking {
    old.shrink_to_fit()
  }
}

///|
/// Fast path for stable positions. Allocate a key index only on mismatch.
fn reconcile(
  parent : Value,
  old : Array[Instance],
  values : Value,
  end : Value,
  owned~ : Bool = false,
  matched~ : Int32 = 0,
) -> Array[Instance] {
  // Most synchronous updates mutate their list in place. During scheduled
  // work, restore its identity and order as well as each retained vnode if
  // a higher priority update cancels this render.
  if scheduled.val {
    let saved = old.copy()
    on_interrupt(fn() {
      old.clear()
      for node in saved {
        old.push(node)
      }
    })
  }
  let n = count(values)
  let mut i = matched
  while i < n && i < old.length() {
    let v = item(values, i)
    let node = old[i]
    if node.kind == TEMPLATE && same(v, node.vnode) {
      i += 1
      continue
    }
    if node.kind == EMPTY && n == old.length() && node.key == "" && key(v) == "" {
      let next_kind = kind(v)
      if next_kind == EMPTY {
        i += 1
        continue
      }
      // Empty slots own a virtual position, including inside the shared
      // document body. Replace them before detaching the old anchor.
      old[i] = mount(parent, v, next_kind, "", node.dom)
      node.retire(true)
      i += 1
      continue
    }
    if node.component is Some(c) {
      // A component abandoned before its first commit has no reusable state.
      if c.render.stopped {
        break
      }
      let status = match_component(node.vnode, v, c.render.dirty)
      if status != 0 {
        node.update_component(c, v, status)
        i += 1
        continue
      }
    } else if node.key == key(v) &&
      node.kind == kind(v) &&
      same(tag(v), tag(node.vnode)) {
      node.update(parent, v)
      i += 1
      continue
    }
    guard trim_deletion(old, values, n, i) is Some(next) else { break }
    i = next
  }
  if i == old.length() {
    if i < n {
      mount_tail(parent, old, values, n, end)
    }
    return old
  }
  if i == n {
    replace_tail(parent, old, values, n, i, end, owned)
    return old
  }
  if n == old.length() &&
    old[i].kind == TEMPLATE &&
    old[i].key != "" &&
    exchange_cached(parent, old, values, i) {
    return old
  }
  let keyed = key_index()
  for j in i..<old.length() {
    if old[j].key != "" {
      index_key(keyed, old[j].key, j)
    }
  }
  let mut retained = false
  let positions = Array::make(n - i, -1)
  let used = Array::make(old.length() - i, false)
  for j in i..<n {
    let v = item(values, j)
    let k = key(v)
    let index = if k == "" { j } else { find_key(keyed, k) }
    if index >= i && index < old.length() && !used[index - i] {
      let node = old[index]
      if node.component is Some(c) && c.render.stopped {
        continue
      }
      if node.key == k && node.kind == kind(v) && same(tag(v), tag(node.vnode)) {
        retained = true
        positions[j - i] = index
        used[index - i] = true
      }
    }
  }
  if !retained {
    // All keys changed. There is no subsequence or suffix to move.
    replace_tail(parent, old, values, n, i, end, owned)
    return old
  }
  for j in i..<old.length() {
    if !used[j - i] {
      old[j].retire(true)
    }
  }
  let stable = @order.stable_indices(positions)
  let suffix : Array[Instance] = Array(capacity=n - i)
  // Commit refs and effects in sibling order. Each run of new or moved
  // nodes goes immediately before the next retained, stationary sibling.
  let mut next = 0
  for j in i..<n {
    let slot = j - i
    while next < stable.length() && (next < slot || !stable[next]) {
      next += 1
    }
    let index = positions[slot]
    let v = item(values, j)
    if index >= 0 {
      old[index].update(parent, v)
    }
    if !stable[slot] {
      let anchor = if next < positions.length() {
        old[positions[next]].first()
      } else {
        end
      }
      if index < 0 {
        suffix.push(mount(parent, v, kind(v), key(v), anchor))
        continue
      }
      old[index].move_to(parent, anchor)
    }
    suffix.push(old[index])
  }
  if i == 0 && !scheduled.val {
    return suffix
  }
  let shrinking = n < old.length()
  old.truncate(i)
  for node in suffix {
    old.push(node)
  }
  if shrinking {
    old.shrink_to_fit()
  }
  old
}

///|
/// Mount a run of templates with one shared pair of callbacks. The host
/// registers each root before patching its slots, in normal mount order.
fn mount_tail(
  parent : Value,
  nodes : Array[Instance],
  values : Value,
  n : Int32,
  end : Value,
) -> Unit {
  let start = nodes.length()
  if n - start >= 4 && !scheduled.val {
    let mut next = item(values, start)
    if kind(next) == TEMPLATE {
      if start == 0 {
        nodes.reserve_capacity(n)
      }
      next = mount_run(parent, nodes, values, next, n, end)
    }
    // The host returns the first unmatched child. Don't read it twice
    // when the input contains getters or the run ends in a sparse entry.
    if nodes.length() < n {
      nodes.push(mount(parent, next, kind(next), key(next), end))
    }
  }
  for j in nodes.length()..<n {
    let v = item(values, j)
    nodes.push(mount(parent, v, kind(v), key(v), end))
  }
}

///|
/// A transposition of retained, keyed templates needs at most two moves.
/// Check the whole suffix before committing so replacements and arbitrary
/// permutations still use normal keyed reconciliation.
fn exchange_cached(
  parent : Value,
  old : Array[Instance],
  values : Value,
  start : Int32,
) -> Bool {
  let left = old[start]
  let mut other = -1
  for j in (start + 1)..<old.length() {
    let node = old[j]
    if node.kind != TEMPLATE {
      return false
    }
    let v = item(values, j)
    if same(node.vnode, v) {
      continue
    }
    if other >= 0 ||
      node.key == "" ||
      !same(left.vnode, v) ||
      !same(node.vnode, item(values, start)) {
      return false
    }
    other = j
  }
  if other < 0 {
    return false
  }
  swap_templates(parent, old, start, other)
  true
}

///|
fn swap_templates(
  parent : Value,
  old : Array[Instance],
  start : Int32,
  other : Int32,
) -> Unit {
  let left = old[start]
  let right = old[other]
  let end = next_sibling(right.dom)
  insert(parent, right.dom, left.dom)
  if other > start + 1 {
    insert(parent, left.dom, end)
  }
  old[start] = right
  old[other] = left
}

///|
/// Check the shifted keys before mutating. Identical template descriptors
/// need no further checks. Resume at the first other child.
fn trim_deletion(
  old : Array[Instance],
  values : Value,
  n : Int32,
  start : Int32,
) -> Int32? {
  let gap = old.length() - n
  if gap <= 0 {
    return None
  }
  let mut next = start
  for j in start..<n {
    let node = old[j + gap]
    if node.key == "" {
      return None
    }
    let v = item(values, j)
    if node.kind == TEMPLATE && same(v, node.vnode) {
      if j == next {
        next += 1
      }
    } else if node.key != key(v) {
      return None
    }
  }
  delete_range(old, start, gap)
  Some(next)
}

///|
fn delete_range(old : Array[Instance], start : Int32, gap : Int32) -> Unit {
  let n = old.length() - gap
  for j in start..<(start + gap) {
    old[j].retire(true)
  }
  for j in start..<n {
    old[j] = old[j + gap]
  }
  old.truncate(n)
  old.shrink_to_fit()
}

///|
#export_name("createRoot")
pub fn create_root(container : Value) -> Value {
  let mut tree : Array[Instance] = []
  let mut mounted = false
  let mut closed = false
  make_root(
    fn(v) {
      if closed {
        fail("Cannot update an unmounted root.")
        return
      }
      if !mounted {
        clear(container)
        mounted = true
      }
      tree = reconcile(container, tree, v, undef())
      flush_effects()
    },
    fn() {
      if closed {
        return
      }
      closed = true
      for node in tree {
        node.dispose(true)
      }
      tree = []
    },
  )
}
