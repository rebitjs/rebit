// Balance both position and the preceding tab within each round (Williams
// design). Odd-sized sets need a second, reversed cycle.
export function rotation(ids, round) {
  const n = ids.length
  const start = (round % n + n) % n
  const order = Array.from({length: n}, (_,i) =>
    ids[(start + (i % 2 ? (i + 1) / 2 : n - i / 2)) % n])
  return n % 2 && Math.floor(round / n) % 2 ? order.reverse() : order
}
