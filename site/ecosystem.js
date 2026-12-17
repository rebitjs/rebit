import summary from '../results/overview/summary.json'
import snapshot from '../results/overview/npm-search.json'
import rabbit from './rabbit.svg'

// A single marker per library. React's row also represents Rebit's
// compatibility goal, not a package count attributed to Rebit.
const libraries = [
  { id: 'react', name: 'React Compiler', builds: ['compiler'] },
  { id: 'preact', name: 'Preact', builds: ['compat','preact'] },
  { id: 'solid', name: 'SolidJS', builds: ['solid'] },
  { id: 'vue', name: 'Vue', builds: ['vue'] },
  { id: 'svelte', name: 'Svelte', builds: ['svelte'] },
  { id: 'rebit', name: 'Rebit*', builds: ['jsx','rebit'], target: 'react' },
]

export function mountMap(map) {
  const plane = map.querySelector('.plane')
  const buttons = map.querySelectorAll('button[data-metric]')
  const date = map.querySelector('time')
  date.dateTime = snapshot.date
  date.textContent = new Date(snapshot.date).toLocaleDateString('en-GB', {
    day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC',
  })

  const active = libraries.filter(library=>library.builds.every(id=>summary.builds[id]))
  const terms = active.filter(library=>!library.target).map(library=>library.id)
    .sort((a,b)=>snapshot.searches[b].total-snapshot.searches[a].total)
  // Compat provides access to React packages. Give it a qualitative row
  // immediately below React without assigning a fictitious package count.
  terms.splice(terms.indexOf('preact'),1)
  terms.splice(terms.indexOf('react')+1,0,'preact')
  const position = term => 100*(terms.indexOf(term)+.5)/terms.length+'%'
  for (const term of terms) {
    const tick = document.createElement('span')
    tick.className = 'tick'
    tick.dataset.term = term
    tick.style.top = position(term)
    tick.textContent = term === 'preact' ? 'Compat' : snapshot.searches[term].total.toLocaleString('en-US')
    plane.append(tick)
  }
  map.querySelector('#preact-hits').textContent = snapshot.searches.preact.total.toLocaleString('en-US')
  const points = active.map(({id,name,builds,target},i)=>{
    const point = document.createElement('div')
    point.className = 'point '+id
    point.style.top = position(target ?? id)
    point.style.setProperty('--delay',i*75+'ms')
    const icon = id === 'rebit' ? '<img alt="" src="'+rabbit+'">' :
      '<svg aria-hidden="true"><use href="#'+(id==='react'?'atom':id)+'"/></svg>'
    point.innerHTML = icon+'<span>'+name+'<small></small></span>'
    plane.append(point)
    return { point, name, builds, target, id }
  })

  function draw(metric) {
    for (const button of buttons) button.setAttribute('aria-pressed',String(button.dataset.metric === metric))
    const times = points.map(({builds})=>builds.map(id=>summary.builds[id])
      .sort((a,b)=>a[metric].overall-b[metric].overall)[0])
    const elapsed = times.map(build=>build[metric].overall)
    const slowest = Math.max(...elapsed)
    const fastest = slowest/Math.min(...elapsed)
    const label = metric === 'ms' ? 'Through paint' : 'Scripting'
    const description = [label+' speed and ecosystem. Preact Compat can use many React packages but has partial compatibility.']
    map.querySelector('#max-speed').textContent = fastest.toFixed(2)+'×'
    points.forEach(({point,name,target,id},i)=>{
      const speed = slowest/elapsed[i]
      const x = fastest === 1 ? .5 : (speed-1)/(fastest-1)
      const time = elapsed[i].toFixed(2)+' ms'
      point.style.left = (10+80*x)+'%'
      point.classList.toggle('left',x>.5)
      point.querySelector('small').textContent = time
      const count = target ? 'React compatibility goal' : id === 'preact' ? 'Partial React compatibility' :
        snapshot.searches[id].total.toLocaleString('en-US')+' npm matches for “'+id+'”'
      point.title = times[i].name+' · '+time+' · '+speed.toFixed(2)+'× · '+count
      description.push(name+' ('+point.title+').')
    })
    plane.setAttribute('aria-label',description.join(' '))
  }
  for (const button of buttons) button.onclick = () => draw(button.dataset.metric)
  draw('script')
}
