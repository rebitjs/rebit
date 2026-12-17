///|
test "stable keyed subsequence excludes insertions and swapped rows" {
  @debug.debug_inspect(
    stable_indices([0, 4, 2, 3, 1, 5, -1]),
    content="[true, false, true, true, false, true, false]",
  )
  @debug.debug_inspect(stable_indices([-1, -1]), content="[false, false]")
  @debug.debug_inspect(stable_indices([]), content="[]")
}

///|
test "longest ordered run survives replacement and deletion" {
  @debug.debug_inspect(
    stable_indices([-1, 0, 3, 5, -1, 9]),
    content="[false, true, true, true, false, true]",
  )
  @debug.debug_inspect(
    stable_indices([3, 2, 1, 0]),
    content="[false, false, false, true]",
  )
}
