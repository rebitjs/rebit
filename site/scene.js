// The terrain and sprite are painted once at a fixed pixel scale. Only the
// lights on the water, stars and fireflies change between animation frames.
function landscape(width, height, portrait) {
  const sky = document.createElement('canvas')
  const h = sky.height = 320, w = sky.width = Math.round(width / height * h)
  const c = sky.getContext('2d')
  const moon = Math.round(w * (portrait ? .45 : .716)), my = portrait ? 101 : 130
  const radius = portrait ? 43 : 47
  const sea = 212
  let seed = 103
  function random() {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
    return seed / 4294967296
  }
  const int = n => Math.floor(random() * n)
  function rect(x,y,width,height,color) {
    c.fillStyle = color
    c.fillRect(Math.floor(x),Math.floor(y),Math.floor(width),Math.floor(height))
  }
  function gradient(y,end,stops) {
    const g = c.createLinearGradient(0,y,0,end)
    stops.forEach(([at,color]) => g.addColorStop(at,color))
    rect(0,y,w,end-y,g)
  }
  function glow(x,y,r,color) {
    const halo = c.createRadialGradient(x,y,0,x,y,r)
    halo.addColorStop(0,color)
    halo.addColorStop(1,color.slice(0,7)+'00')
    rect(x-r,y-r,2*r,2*r,halo)
  }
  gradient(0,sea,[[0,'#100e28'],[.28,'#24225b'],[.55,'#6647a5'],[.76,'#ce6cba'],[.91,'#ff968d'],[1,'#ffcf94']])
  glow(moon,my+47,161,'#ff99ad99')
  const stars = []
  for (let i=0;i<w*.72;i++) {
    const x=int(w), y=int(163)
    if (Math.hypot(x-moon,y-my)<radius+5) continue
    const light=random()
    rect(x,y,1,1,`rgba(230,216,255,${(.16+light*.64)*(y<36 ? .35 : 1)})`)
    if (light>.92 && y>36) {
      glow(x,y,4,'#c7a8ff88')
      stars.push({x,y,phase:random()*7})
    }
  }
  for(const [x,y] of [[-98,68],[75,85],[-63,118],[109,38],[-141,98],[-44,51],[49,59]]) {
    glow(moon+x,y,6,'#ffd9a555')
    rect(moon+x-1,y,3,1,'#ffdfa9')
    rect(moon+x,y-2,1,5,'#fffada')
  }
  for(const [x,y,len] of [[-118,110,48],[80,77,29]]) {
    for(let i=0;i<len;i++) rect(moon+x+i,y-i*.54,1,1,`rgba(255,215,232,${1-i/len})`)
    glow(moon+x,y,6,'#ffdbeb9a')
  }
  // The moon and the lowest clouds catch the last light above the ridge.
  glow(moon,my,121,'#ffae79a8')
  glow(moon,my,76,'#ffdaa7bb')
  for (let y=-radius;y<=radius;y++) {
    const half = Math.round(Math.sqrt(radius*radius-y*y))
    const color=y<0?'#fffbdc':y<radius*.5?'#ffedbd':'#ffdaab'
    rect(moon-half,my+y,2*half+1,1,color)
    for (let x=-half+1;x<half;x++) {
      const field = Math.cos(.18*x+.12*y)+Math.sin(.21*y-.1*x)+Math.sin(.34*x-.28*y)*.47
      const rim = Math.hypot(x+8,y+7)>radius*.91
      if (field+random()*.55>(rim? .65:1.9)) rect(moon+x,my+y,1,1,rim?'#ffab8888':'#ffc58a64')
    }
  }
  function cloud(x,y,length,shade,edge) {
    for(let i=0;i<length*.5;i++) {
      const dx=int(length), dy=Math.floor(random()*Math.sin(dx/length*Math.PI)*length*.13)
      rect(x+dx,y-dy,2+int(length*.38),1+int(2),shade)
      if (dy<2) rect(x+dx,y+2,1+int(length*.3),1,edge)
    }
  }
  for(const [x,y,l] of [[-194,129,111],[47,117,91],[-104,146,60],[28,143,69],[113,103,54],[-206,91,67]]) {
    cloud(moon+x,y,l,'#9952ac94','#ff9cafab')
  }
  for(let i=0;i<12;i++) cloud(moon+int(420)-210,154+int(40),26+int(74),'#fa879969','#ffcca88c')
  // Midpoint displacement gives each mountain a distinct, irregular ridge.
  function range(points,base,shade,snow,roughness) {
    const ridge = []
    function divide(a,y,b,z,amplitude) {
      if(b<=a+1) { ridge[a]=Math.floor(y); return }
      const m=(a+b)>>1, v=(y+z)*.5+(random()-.5)*amplitude
      divide(a,y,m,v,amplitude*.61)
      divide(m,v,b,z,amplitude*.61)
    }
    const anchors=[[-w,190],...points,[w,177]].map(([x,y])=>[x+moon,y]).sort((a,b)=>a[0]-b[0])
    for(let i=1;i<anchors.length;i++) {
      const [x,y]=anchors[i-1],[u,v]=anchors[i]
      divide(x,y,u,v,Math.min(roughness,(u-x)*.6))
    }
    for(let x=0;x<w;x++) {
      const y=ridge[x]
      rect(x,y,1,sea-y,base)
      const side=x<moon?1:-1
      for(let j=0;j<sea-y;j++) {
        const rise=ridge[x-side*Math.floor(j*.64)]-y
        const n = Math.sin(x*.31+j*.21*side)+Math.cos(x*.6+j*.4*side)+random()*1.7
        if (rise+j*.45<n*1.6 && j<32) rect(x,y+j,1,1,j<9 && n>1.5 ? snow : shade)
      }
    }
    return ridge
  }
  range([[-184,141],[-110,171],[-74,142],[-54,159],[-43,153],[-13,184],[12,168],[25,179],[72,141],[98,164],[130,119]],
    '#9d5a9a','#db7fa2','#ffbc9b',14)
  range([[-210,174],[-146,125],[-112,154],[-85,168],[-73,164],[-41,179],[-8,204],
    [18,194],[63,161],[79,170],[104,132],[128,157],[181,124]],
    '#573987','#8b55a5','#f593ab',19)
  range([[-220,167],[-180,143],[-143,164],[-82,183],[-62,199],[-12,213],[60,194],[105,155],[162,147]],
    '#372869','#543d8c','#9e5eac',14)
  gradient(sea,h,[[0,'#fa9c9d'],[.11,'#aa68b8'],[.39,'#544198'],[.72,'#30235f'],[1,'#110e2a']])
  glow(moon,sea,58,'#ffbb7ebf')
  const ripples=[]
  for(let i=0;i<w*3;i++) {
    const x=int(w), y=int(h-sea)
    rect(x,y+sea,2+int(15),1,random()>.5?'#321b6559':'#ffb8cb49')
  }
  for(let i=0;i<370;i++) {
    const y=int(91), dx=(random()-random())*(33+y*.54)
    const x=moon+dx, len=2+int(10)
    rect(x-len*.5,sea+y,len,1,`rgba(255,227,146,${random()*.64*(1-y/110)})`)
    if (i%2===0 && (y>7 || Math.abs(dx)<9) && dx<33 && y<75) ripples.push({ x: Math.floor(x),y:sea+y,phase:random()*7,len })
  }
  function pine(x,y,size,color,lit) {
    const top=y-size
    rect(x,top,Math.max(1,size*.035),size,color)
    for(let j=2;j<size*.92;j++) {
      const tier = (j%(size*.16))/(size*.16)
      const wing = (j*.24+1)*(.35+tier*.65)
      for (const sign of [-1,1]) {
        const span=Math.round(wing*(.7+random()*.5))
        rect(x+(sign===1?0:-span),top+j,span+1,1,color)
        if (lit && sign===-1 && random()>.5) rect(x-span,top+j,1,1,lit)
      }
    }
  }
  function island(side,gap,y,color,maxPine,slope) {
    const length=(side<0 ? moon : w-moon)-gap
    for(let j=0;j<length;j++) {
      const x=moon+side*(gap+j)
      const dy=Math.floor(Math.min(j,180)*(slope+Math.sin(j*.11)*.019)+random()*1.7)
      rect(x,y-dy,1,dy+1+int(3),color)
      if(j%2===0) pine(x,y-dy,Math.floor(2+(Math.min(j/140,1))**.7*(.2+random())*maxPine),color)
      rect(x,y+1,1,int(3+dy*.43),color+'88')
    }
  }
  island(-1,15,sea-1,'#33205d',22,.14)
  island(1,23,sea,'#2a1c53',26,.17)
  island(-1,58,sea+11,'#161333',36,.18)
  island(1,65,sea+10,'#171333',45,.21)
  const rock=moon+Math.min(portrait ? 25 : 49,w-moon-55)
  pine(w-12,263,178,'#0e0b26','#46245d')
  pine(w-38,261,123,'#110f2b','#643475')
  if(w-rock>110) pine(w-72,252,95,'#14112f','#45265e')
  // Sloping banks with tufts of grass, stones and tiny wildflowers.
  for(let x=0;x<w;x++) {
    const dx=x-rock
    const level=Math.floor(Math.min(316, 265+Math.max(0,-dx-6)*.82+Math.sin(dx*.16)*2+int(3)-Math.max(0,dx)*.18,
      293+(x-moon*.46)*.26+int(4)+Math.sin(x*.08)*3))
    rect(x,level,1,h-level+1,'#0c0b19')
    if ((dx>32 || x<moon*.53) && random()<.08) pine(x,level+7,16+int(57),'#0c0b19','#2d1e4d')
    const blade=int(6)
    rect(x,level-blade,1,blade+1,'#0c0b19')
    if (random()<.58) rect(x,level-blade,1,1+int(3),dx<0?'#d57f9e':'#634288')
    if (random()<.55) rect(x,level+int(14),1+int(6),1,'#302047')
    if (random()<.14 && (dx < -4 || dx > 23)) {
      const stem=4+int(10)
      rect(x,level-stem,1,stem,'#483777')
      rect(x-1,level-stem+2,3,1,'#7355ad')
      rect(x-1,level-stem,3,1,'#bc80e0')
      rect(x,level-stem-1,1,2,'#ffcada')
    }
  }
  // A little white rabbit on the shore, looking up at the moon.
  const rabbit = [
    '    ww   w','    www  ww','    wsw wsw','    wsw wsw','     ww ww','    wwwwws',
    '  wwwwwwws',' wwwwwwwws',' ww.wwwwws','wwwwwwwwss',' wwwwwwssww','   wwwwwwwsw',
    '    wwwwwwwsw','    wwwwwwwssw','    wwwwwwwssw','   wwwwwwwwwssw','   wwwwwwwwwssw  ww',
    '  wwwwwwwwwwssswwww','  wwwswwwwwsssssssw','  wwswwwwwssssss',' wwwswwwwsssss','sssssssssssss',
  ]
  rabbit.forEach((row,y)=>[...row].forEach((p,x)=>{
    if(p!==' ')rect(rock+x,244+y,1,1,({w:'#e2fff9',s:'#79b5e3','.':'#041331'})[p])
  }))
  const flies = Array.from({length:Math.round(w*.09)},()=>({x:int(w),y:227+int(75),phase:random()*7}))
  return { sky, stars, ripples, flies }
}

export function animateScene(canvas, button, reduced, shore) {
  const ctx=canvas.getContext('2d')
  let scene, visible=false, paused=reduced.matches, raf, last=0
  function paint(time) {
    const t=time*.001
    ctx.drawImage(scene.sky,0,0)
    for (const {x,y,phase} of scene.stars) {
      const a=Math.sin(t*1.6+phase)
      if (a<.45) continue
      ctx.fillStyle=`rgba(255,241,222,${(a-.45)*1.5})`
      ctx.fillRect(x-1,y,3,1)
      ctx.fillRect(x,y-1,1,3)
    }
    for (const {x,y,len,phase} of scene.ripples) {
      const a=Math.sin(phase+t*2)
      if(a<=0) continue
      ctx.fillStyle=`rgba(255,251,194,${a*(320-y)/105})`
      ctx.fillRect(x+Math.round(Math.cos(phase+t)*4)-Math.floor(len/2),y,len,1)
    }
    for(const {x,y,phase} of scene.flies) {
      const a=Math.sin(phase+t)
      if(a<=0)continue
      const px=x+Math.round(3*Math.sin(phase+t*.5)), py=y+Math.round(2*Math.cos(phase+t*.7))
      ctx.fillStyle=`rgba(62,255,219,${a*.21})`
      ctx.fillRect(px-1,py-1,3,3)
      ctx.fillStyle=`rgba(118,255,215,${a})`
      ctx.fillRect(px,py,1,1)
    }
  }
  function frame(time) {
    if (time-last>65 && scene) { last=time; paint(time) }
    raf=requestAnimationFrame(frame)
  }
  function sync() {
    cancelAnimationFrame(raf)
    button.dataset.paused=paused
    button.setAttribute('aria-label',paused?'Play landscape animation':'Pause landscape animation')
    if(visible && !paused && !document.hidden) raf=requestAnimationFrame(frame)
  }
  new ResizeObserver(([{contentRect:{width,height}}])=>{
    if (!width || !height) return
    scene=landscape(width,height,width<=740)
    canvas.width=scene.sky.width
    canvas.height=scene.sky.height
    // Reuse the still shoreline in the footer without a second animation loop.
    shore.width = scene.sky.width
    shore.height = 96
    shore.getContext('2d').drawImage(scene.sky, 0, -190)
    paint(last)
  }).observe(canvas)
  new IntersectionObserver(([entry])=>{visible=entry.isIntersecting; sync()}).observe(canvas)
  document.addEventListener('visibilitychange',sync)
  reduced.addEventListener('change',()=>{paused=reduced.matches; sync()})
  button.onclick=()=>{paused=!paused; sync()}
  sync()
}
