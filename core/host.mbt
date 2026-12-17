///|
/// Opaque JavaScript values, including DOM nodes and functions.
#external
type Value

///|
fn host_undefined() -> Value = "host" "undef"

///|
let undefined_value : Value = host_undefined()

///|
fn undef() -> Value {
  undefined_value
}

///|
fn same(a : Value, b : Value) -> Bool = "host" "same"

///|
fn call0(f : Value) -> Value = "host" "call0"

///|
fn call1(f : Value, arg : Value) -> Value = "host" "call1"

///|
fn eager_state(f : Value, previous : Value) -> Value = "host" "eagerState"

///|
fn is_fn(v : Value) -> Bool = "host" "isFn"

///|
fn fail(message : String) -> Unit = "host" "fail"

///|
fn callback(f : () -> Unit) -> Value = "host" "callback"

///|
fn on_interrupt(undo : () -> Unit) -> Unit = "host" "onInterrupt"

///|
fn stage_mutation(apply : () -> Unit) -> Unit = "host" "stageMutation"

///|
fn microtask(f : () -> Unit) -> Unit = "host" "microtask"

///|
fn make_signal(read : () -> Value, write : (Value) -> Unit) -> Value = "host" "makeSignal"

///|
fn make_computed(read : () -> Value) -> Value = "host" "makeComputed"

///|
fn read_signal(v : Value) -> Value = "host" "readSignal"

///|
fn is_signal(v : Value) -> Bool = "host" "isSignal"

///|
fn release_template(node : Value, v : Value) -> Unit = "host" "releaseTemplate"

///|
fn flush_cell_queue() -> Unit = "host" "flushCellQueue"

///|
fn make_root(render : (Value) -> Unit, unmount : () -> Unit) -> Value = "host" "makeRoot"

///|
fn state_pair(value : Value, setter : Value) -> Value = "host" "statePair"

///|
fn setter(f : (Value) -> Unit) -> Value = "host" "setter"

///|
fn kind(v : Value) -> Int32 = "host" "kind"

///|
fn tag(v : Value) -> Value = "host" "tag"

///|
fn key(v : Value) -> String = "host" "key"

///|
fn with_portal(
  parent : Value,
  target : Value,
  marker : Value,
  render : () -> Unit,
) -> Unit = "host" "withPortal"

///|
fn props(v : Value) -> Value = "host" "props"

///|
fn children(v : Value) -> Value = "host" "children"

///|
fn count(v : Value) -> Int32 = "host" "count"

///|
fn item(v : Value, i : Int32) -> Value = "host" "item"

///|
fn template_list(v : Value) -> Value = "host" "templateList"

///|
fn template_prefix(prev : Value, next : Value, values : Value) -> Int32 = "host" "templatePrefix"

///|
fn template_exchange(prev : Value, next : Value, start : Int32) -> Int32 = "host" "templateExchange"

///|
fn template_deletion(prev : Value, next : Value, start : Int32) -> Bool = "host" "templateDeletion"

///|
fn disjoint_templates(prev : Value, next : Value) -> Bool = "host" "disjointTemplates"

///|
fn match_component(prev : Value, next : Value, dirty : Bool) -> Int32 = "host" "matchComponent"

///|
fn patch_text_template(dom : Value, view : Value, v : Value) -> Bool = "host" "patchTextTemplate"

///|
fn new_scope(
  parent : Value,
  retry : (Bool) -> Unit,
  lookup : (Bool) -> Value,
) -> Value = "host" "newScope"

///|
fn request_restart(scope : Value) -> Unit = "host" "requestRestart"

///|
fn finish_scope(scope : Value) -> Unit = "host" "finishScope"

///|
fn dispose_scope(scope : Value) -> Unit = "host" "disposeScope"

///|
fn release_element(node : Value, vnode : Value) -> Bool = "host" "releaseElement"

///|
fn finish_element(node : Value, props : Value) -> Unit = "host" "finishElement"

///|
fn render_component(v : Value, scope : Value) -> Value = "host" "renderComponent"

///|
fn next_sibling(node : Value) -> Value = "host" "nextSibling"

///|
fn element_node(vnode : Value, parent : Value, before : Value) -> Value = "host" "element"

///|
fn marker(parent : Value) -> Value = "host" "marker"

///|
fn text_node(v : Value, parent : Value) -> Value = "host" "text"

///|
fn set_text(node : Value, v : Value) -> Unit = "host" "setText"

///|
fn set_prop(node : Value, name : String, v : Value, old : Value) -> Unit = "host" "setProp"

///|
fn diff_props(
  node : Value,
  old : Value,
  next : Value,
  bind : (String, Value, Value) -> Unit,
) -> Unit = "host" "diffProps"

///|
fn insert(parent : Value, node : Value, before : Value) -> Unit = "host" "insert"

///|
fn remove_node(node : Value) -> Unit = "host" "remove"

///|
fn clear(node : Value) -> Unit = "host" "clear"

///|
fn clear_list(parent : Value, first : Value, last : Value, end : Value) -> Bool = "host" "clearList"

///|
type Connect = (String, Value, String, Value, Value, Value, Bool, Int32) -> Unit

///|
fn mount_template(
  v : Value,
  parent : Value,
  before : Value,
  connect : Connect,
) -> Value = "host" "mountTemplate"

///|
fn patch_template(
  node : Value,
  v : Value,
  prev : Value,
  connect : Connect,
) -> Unit = "host" "patchTemplate"

///|
fn match_root(prev : Value, v : Value) -> Int32 = "host" "matchRoot"

///|
fn mount_templates(
  parent : Value,
  values : Value,
  first : Value,
  start : Int32,
  n : Int32,
  end : Value,
  register : (Value, String, Value) -> Unit,
  connect : Connect,
  roots : Value,
) -> Value = "host" "mountTemplates"

///|
fn expand_leaves(
  roots : Value,
  values : Value,
  register : (Value, String, Value) -> Unit,
) -> Unit = "host" "expandLeaves"

///|
fn release_leaves(roots : Value, values : Value, remove : Bool) -> Unit = "host" "releaseLeaves"

///|
fn swap_leaves(
  parent : Value,
  roots : Value,
  start : Int32,
  other : Int32,
) -> Unit = "host" "swapLeaves"

///|
fn delete_leaves(
  roots : Value,
  values : Value,
  start : Int32,
  gap : Int32,
) -> Unit = "host" "deleteLeaves"

///|
fn key_index() -> Value = "host" "keyIndex"

///|
fn index_key(index : Value, key : String, position : Int32) -> Unit = "host" "indexKey"

///|
fn find_key(index : Value, key : String) -> Int32 = "host" "findKey"
