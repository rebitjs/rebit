import assert from 'node:assert/strict'
import { clockStats } from '../scripts/overview-report.mjs'
import { layoutClock, rotation, schedule } from '../scripts/stability.mjs'
import { traceSamples } from '../scripts/trace.mjs'

for (const n of [2,3,4,6,7,8,9,10]) {
  const ids = Array.from({length: n}, (_,i)=>i)
  const repeats = n%2 ? 2 : 1
  const positions = ids.map(()=>ids.map(()=>0))
  const follows = ids.map(()=>ids.map(()=>0))
  for (let i=0; i<repeats*n; i++) {
    const order = rotation(ids,i)
    assert.deepEqual(order, rotation(ids,i - repeats*n))
    assert.deepEqual([...order].sort((a,b)=>a-b), ids)
    order.forEach((id,j)=>{
      positions[id][j]++
      if (j) follows[order[j-1]][id]++
    })
  }
  for (const id of ids) for (const j of ids) {
    assert.equal(positions[id][j],repeats)
    assert.equal(follows[id][j],id === j ? 0 : repeats)
  }
}
// A renderer can schedule its DOM commit via a promise inside the same
// microtask checkpoint as the click. Only count the overlap with our markers,
// including the commit once despite nested callbacks.
const event = (name,ts,dur) => ({ name, ts, dur, pid: 1, tid: 2 })
const trace = traceSamples([
  event('RunMicrotasks',900,8100),
  event('start-click',1000),
  event('EventDispatch',1200,1000),
  event('FunctionCall',1300,500),
  event('Layout',9000,2000),
  event('Paint',11000,1000),
  event('end-click',13000),
],['click'])
assert.equal(trace.click.script,8)
assert.equal(trace.click.ms,11)
assert.equal(trace.click.layout,2)
assert.deepEqual(layoutClock([{ts:5,dur:10},{ts:21,dur:2}],[
  [4,1000000],[5,2000000],[15,1000000],[22,3000000],[23,1000000]
]),{meanGHz:2.5,ticks:2})
assert.deepEqual(layoutClock([],[]),{meanGHz:null,ticks:0})
assert.equal(clockStats([{x:{meanGHz:null}}],['x']),null)
assert.deepEqual(clockStats([{a:{meanGHz:1},b:{meanGHz:null}},{a:{},b:{meanGHz:3}}],['a','b']),
  {observations:2,meanGHz:2,cvPercent:50})
assert.deepEqual(schedule(false).cooldownMs,{})
assert.equal(schedule(true,'0').settleMs,0)
assert.throws(()=>schedule(true,'-1'))
console.log('Balanced rotation, trace intervals, optional clocks and benchmark pacing passed')
