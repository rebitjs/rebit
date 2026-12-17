import './shared.js'
import { animateScene } from './scene.js'
import { mountBenchmarks } from './benchmarks.js'
import { mountMap } from './ecosystem.js'
import audit from '../tests/upstream/summary.json'
import report from '../tests/upstream/RESULTS.md?url&no-inline'

const reduced = matchMedia('(prefers-reduced-motion: reduce)')
const byId = id => document.getElementById(id)
animateScene(byId('sky'), byId('motion'), reduced, byId('shore'))
mountBenchmarks(reduced)
mountMap(byId('map'))

const { web, development } = audit
const count = n => n.toLocaleString('en-US')
byId('passed-tests').textContent = count(web.asserted + web.unasserted + development.asserted + development.unasserted)
byId('audit-version').textContent = audit.tag
byId('audit-download').href = byId('footer-report').href = report

const testButtons = document.querySelectorAll('#react-tests button')
function showResults(unit) {
  const suites = unit === 'suites'
  for (const button of testButtons) button.setAttribute('aria-pressed', String(button.value === unit))
  for (const key of ['web','development','streaming','client','recovery']) {
    const group = audit[key]
    const passed = suites ? group.passedSuites : group.asserted + group.unasserted
    const skipped = suites ? group.skippedSuites : group.skipped
    const failed = suites ? group.suites - passed - skipped : group.failed
    const bar = document.createElement('div')
    bar.className = 'test-bar'
    bar.setAttribute('aria-hidden','true')
    const labels = document.createElement('div')
    labels.className = 'test-counts'
    for (const [label, value] of Object.entries({ passed, failed, skipped })) {
      const segment = document.createElement('i')
      segment.style.flexGrow = value
      bar.append(segment)
      const item = document.createElement('span')
      const number = document.createElement('b')
      number.textContent = count(value)
      item.append(number, ' ' + label)
      labels.append(item)
    }
    byId('audit-'+key).replaceChildren(labels,bar)
  }
  byId('audit-note').textContent = suites
    ? 'Each suite groups related tests in one file. The audit classifies skips for both builds.'
    : 'The pass totals include ' + count(web.unasserted) + ' production and ' + count(development.unasserted) + ' development cases without Jest assertions. The audit documents their coverage.'
}
for (const button of testButtons) button.onclick = () => showResults(button.value)
showResults('tests')

const observer = new IntersectionObserver(entries => {
  for (const { isIntersecting, target } of entries) {
    if (!isIntersecting) continue
    target.classList.add('active')
    observer.unobserve(target)
  }
}, { threshold: .12 })
for (const el of document.querySelectorAll('.map, #charts, #size-chart')) observer.observe(el)
