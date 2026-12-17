export function disclosure(button, panel) {
  function expand(open) {
    panel.classList.toggle('open', open)
    button.setAttribute('aria-expanded', String(open))
  }
  button.onclick = () => expand(!panel.classList.contains('open'))
  document.addEventListener('click', event => {
    if (!button.contains(event.target)) expand(false)
  })
  document.addEventListener('keydown', event => {
    if (event.key === 'Escape' && panel.classList.contains('open')) {
      expand(false)
      button.focus()
    }
  })
}

disclosure(document.getElementById('menu'), document.getElementById('navigation'))

for (const example of document.querySelectorAll('.example')) {
  const toolbar = example.querySelector('.file, .terminal')
  const code = example.querySelector('code')
  const button = document.createElement('button')
  button.className = 'copy'
  button.setAttribute('aria-label', 'Copy ' + (example.id === 'install' ? 'install command' : toolbar.textContent))
  button.innerHTML = '<svg aria-hidden="true" class="icon" viewBox="0 0 24 24"><rect x="8" y="8" width="13" height="13" rx="2"/><path d="M16 5V3H3v13h2"/></svg><span aria-live="polite">Copy</span>'
  toolbar.append(button)
  const label = button.querySelector('span')
  let timer
  button.onclick = async () => {
    const text = code.textContent
    try {
      await navigator.clipboard.writeText(text)
      if (code.textContent === text) label.textContent = 'Copied'
    } catch {
      if (code.textContent !== text) return
      getSelection().selectAllChildren(code)
      label.textContent = 'Selected'
    }
    clearTimeout(timer)
    timer = setTimeout(() => { label.textContent = 'Copy' }, 2000)
  }
}

const managers = [...document.querySelectorAll('#install [role=tab]')]
function selectManager(tab) {
  for (const other of managers) {
    other.setAttribute('aria-selected', String(other === tab))
    other.tabIndex = other === tab ? 0 : -1
  }
  const install = tab.id === 'npm' ? 'npm install' : tab.id + ' add'
  const panel = document.getElementById('command')
  document.querySelector('#install .copy span').textContent = 'Copy'
  panel.setAttribute('aria-labelledby', tab.id)
  panel.querySelector('code').textContent = install + ' ./rebitjs.tgz'
}
managers.forEach((tab, i) => {
  tab.onclick = () => selectManager(tab)
  tab.onkeydown = event => {
    const next = { ArrowLeft: i-1, ArrowRight: (i+1)%managers.length, Home: 0, End: -1 }[event.key]
    if (next === undefined) return
    event.preventDefault()
    const target = managers.at(next)
    selectManager(target)
    target.focus()
  }
})
selectManager(managers[0])
