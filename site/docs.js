import { disclosure } from './shared.js'

const byId = id => document.getElementById(id)
const contents = byId('contents')
const topics = byId('topics')
disclosure(contents, topics)

const links = [...topics.querySelectorAll('a')]
const sections = links.map(link => byId(link.hash.slice(1)))
let current
function showTopic() {
  const bottom = Math.ceil(scrollY + innerHeight) >= document.documentElement.scrollHeight
  const index = bottom ? links.length - 1 : sections.findLastIndex(section => section.getBoundingClientRect().top <= 160)
  const active = links[Math.max(index, 0)]
  if (current === active) return
  current?.removeAttribute('aria-current')
  current = active
  current.setAttribute('aria-current', 'location')
  contents.querySelector('span').textContent = current.textContent
}
addEventListener('scroll', showTopic, { passive: true })
addEventListener('resize', showTopic)
showTopic()
