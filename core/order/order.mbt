///|
/// Mark a longest increasing subsequence of old indices. New nodes (-1)
/// have no previous position. All other retained ranges can stay in place.
pub fn stable_indices(indices : Array[Int32]) -> Array[Bool] {
  let tails : Array[Int32] = []
  let previous = Array::make(indices.length(), -1)
  for i, index in indices {
    if index < 0 {
      continue
    }
    let mut lo = 0
    let mut hi = tails.length()
    while lo < hi {
      let mid = (lo + hi) / 2
      if indices[tails[mid]] < index {
        lo = mid + 1
      } else {
        hi = mid
      }
    }
    if lo > 0 {
      previous[i] = tails[lo - 1]
    }
    if lo == tails.length() {
      tails.push(i)
    } else {
      tails[lo] = i
    }
  }
  let stable = Array::make(indices.length(), false)
  if !tails.is_empty() {
    let mut i = tails[tails.length() - 1]
    while i >= 0 {
      stable[i] = true
      i = previous[i]
    }
  }
  stable
}
