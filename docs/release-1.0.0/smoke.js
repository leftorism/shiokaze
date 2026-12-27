// Slipwing run --mode background --session <fresh, isolated name> --file smoke.js --args-file <json>
// args: { part: 'harbor'|'summit'|'ui', url: 'http://127.0.0.1:<port>/', out: '<absolute folder>/' }
// Only use an isolated test profile. Seeds the game slot on this loopback origin.
const { url, part, out } = args
expect(/^http:\/\/127\.0\.0\.1:\d+\/$/.test(url), 'Loopback only')
const run = body => web.eval('(()=>{' + body + '})()')
const ready = async () => await waitFor(async () => await web.eval("typeof render_game_to_text === 'function'"), {timeout:25000})
const info = { part, url }
await web.cmd('set','viewport','1920','1080')
await web.open(url)
await ready()
const stamps = ['sail','sun','tower','bath','rally','mill','regatta','skyglide','mail','sketch','tea','reed','album','wind','summit','resonance','poems','fish','almanac','fluff','fireworks','neighbors','wish','photo']
const seed = { introSeen:true }
if (part === 'summit') seed.rewards = Array.from({length:10},(_,i)=>'fruit-'+(i+1)).concat(['reed','silver-1','silver-2'])
if (part === 'ui') Object.assign(seed, {rewards:['reed'], fullResonance:true, festival:{stamps,read:[]} })
info.seed = seed
await web.eval("localStorage.setItem('shiokaze.journey.1',"+JSON.stringify(JSON.stringify(seed))+")")
await web.open(url+'?validation='+part)
await ready()
await web.press('h')
info.device = await run(`
  const w=window, gl=document.querySelector('#game').getContext('webgl2')
  const ext=gl.getExtension('WEBGL_debug_renderer_info')
  w.readGame=()=>JSON.parse(render_game_to_text())
  w.pushKey=(code,down=true)=>dispatchEvent(new KeyboardEvent(down?'keydown':'keyup',{code,cancelable:true}))
  w.holdFor=(codes,ms=25)=>{
    const list=codes.split(' ')
    list.forEach(k=>pushKey(k)); advanceTime(ms); list.forEach(k=>pushKey(k,false))
  }
  w.turnTo=angle=>{
    const a=angle-readGame().camera.yaw, d=Math.atan2(Math.sin(a),Math.cos(a))
    const steps=Math.round(Math.abs(d)*120/2.25)
    if(steps) holdFor(d>0?'ArrowRight':'ArrowLeft',steps*1000/120)
  }
  w.pitchBy=d=>holdFor(d>0?'ArrowDown':'ArrowUp',Math.abs(d)*1000/1.42)
  w.zoomBy=d=>document.querySelector('canvas').dispatchEvent(new WheelEvent('wheel',{deltaY:d*1000}))
  w.go=(x,z,tries=3)=>{
    for(let i=0;i<tries;i++){
      const p=readGame().player, dist=Math.hypot(x-p.x,z-p.z)
      if(dist<.14)break
      turnTo(Math.atan2(x-p.x,p.z-z))
      holdFor('ShiftLeft KeyW',dist/8.6*1000)
      advanceTime(250)
    }
    return statusGame()
  }
  w.route=(...points)=>points.map(a=>go(...a))
  w.statusGame=()=>{const {player:p,action,camera:c,minigame:g}=readGame();return [p.x,p.y,p.z,p.mode,action,c.view,g?.passed]}
  w.flipTo=id=>document.querySelector('nav button[data-page="'+id+'"]').click()

  w.gameGL=gl
  w.inspectGL=()=>({error:gl.getError(),lost:gl.isContextLost()})
  return {viewport:[innerWidth,innerHeight],dpr:devicePixelRatio,buffer:[gl.drawingBufferWidth,gl.drawingBufferHeight],
    version:gl.getParameter(gl.VERSION),gpu:ext&&gl.getParameter(ext.UNMASKED_RENDERER_WEBGL),ua:navigator.userAgent,
    files:performance.getEntriesByType('resource').filter(e=>/\\.(glb|js|css)$/.test(e.name)).map(e=>[e.name.split('/').pop(),e.responseStatus,e.decodedBodySize]),
    audio:readGame().audio.state,style:readGame().style,gl:inspectGL()}
`)
expect(info.device.buffer.join()==='1920,1080' && info.device.viewport.join()==='1920,1080','1080p')
const shot = async name => {
  const before=await run('return readGame()')
  await web.cmd('screenshot',out+name+'.png')
  return {name,before,after:await run('return readGame()')}
}
const sample = async (plan) => {
  await run(`
    const plan=${JSON.stringify(plan)}, results=[], errors=[]
    window.probe={results, errors, done:false}
    let warm=0, last, start, section
    function frame(t) {
      if(++warm<36){requestAnimationFrame(frame);return}
      if(!section){
        const {name, action}=plan[results.length]
        if(action==='T'){pushKey('KeyT');pushKey('KeyT',false)}
        if(action==='play'){pushKey('KeyR');pushKey('KeyR',false)}
        start=readGame()
        last=t
        section={name,start,rows:[]}
      } else {
        const s=readGame(),r=s.render,f=s.festival, gl=inspectGL()
        if(gl.error||gl.lost)errors.push([s.frames,gl])
        section.rows.push([+(t-last).toFixed(3),s.frames,r.mainCalls,r.mainTriangles,r.shadowCalls,r.shadowTriangles,s.seconds,
          s.daylight.lanternGlow,f.petals,+f.bursting,+f.fireworksInView,f.particles,s.performance?.time??null,s.audio.ensembleVoices])
        last=t
        if(s.seconds-start.seconds>=plan[results.length].duration){
          section.end=s
          results.push(section)
          section=null
          if(results.length===plan.length){probe.done=true;return}
        }
      }
      requestAnimationFrame(frame)
    }
    requestAnimationFrame(frame)
  `)
  await waitFor(async()=>await web.eval('window.probe.done'),{timeout:65000,interval:500})
  return await web.eval('window.probe')
}
if(part==='harbor'){
  info.route=await run('return route([0,67],[-8.83,67.18])')
  info.pose=await run('turnTo(.67);advanceTime(500);return readGame()')
  info.sample=await sample([{name:'day-sunset',action:'T',duration:5.04},{name:'sunset',duration:5},{name:'sunset-night',action:'T',duration:5.04}])
  info.night=await shot('night_harbor_1080p')
}
if(part==='summit'){
  info.route=await run(`
    const path=route([0,67],[-20,65],[-35,54],[-73,37],[-82,9],[-74,-24],[-74.65,-27.55],[-77.72,-26.7])
    turnTo(1.508); holdFor('KeyR',60); holdFor('ShiftLeft KeyW',115); advanceTime(4100)
    path.push(statusGame()); holdFor('Space',6290); path.push(statusGame()); advanceTime(1650)
    path.push(statusGame(),go(-1.9,-33.2));advanceTime(500)
    return path
  `)
  expect((await run("return readGame().action")).includes('共鸣'),JSON.stringify(info.route))
  info.pose=await run("holdFor('KeyT');holdFor('KeyT');advanceTime(9800);return readGame()")
  info.sample=await sample([{name:'ensemble',action:'play',duration:14.7}])
  await waitFor(async()=>await run("return readGame().journalOpen"),{timeout:10000})
  info.card=await run(`return {page:document.querySelector('#journal article').dataset.page,game:readGame(),stamps:JSON.parse(localStorage.getItem('shiokaze.journey.1')).festival.stamps}`)
  // Replay for a photograph. Neither screenshots nor clock stepping occur during the measurement.
  await run("holdFor('Escape');advanceTime(400);holdFor('KeyT');holdFor('KeyT');holdFor('KeyT');advanceTime(10600);holdFor('KeyR',8650)")
  info.ensemble=await shot('ensemble_fireworks_1080p')
}
if(part==='ui'){
  info.fishing=await run(`
    turnTo(Math.PI);holdFor('KeyW',30);advanceTime(180);holdFor('KeyR');holdFor('KeyF')
    const before=readGame(), tab=pushKey('Tab');pushKey('Tab',false)
    document.getElementById('menuButton').click();document.getElementById('journalButton').click()
    holdFor('KeyT'); const after=readGame()
    const hidden=['menuButton','journalButton'].every(id=>document.getElementById(id).hidden)
    holdFor('Escape')
    return {before:before.fishing.phase,after:after.fishing.phase,tab,hidden,paused:after.paused,mood:after.daylight.mood}
  `)
  info.photo=await run(`
    holdFor('KeyP')
    const exit=[...document.querySelectorAll('button')].find(b=>b.textContent==='退出 P')
    exit.focus(); return [readGame().festival.photo.active,document.activeElement.textContent]
  `)
  await web.press('Enter')
  info.photo.push(await run('return readGame().festival.photo.active'))
  info.layout=await run(`
    holdFor('Tab');flipTo('stamps')
    const figs=[...document.querySelectorAll('[data-stamp]')]
    const titles=figs.map(fig=>{
      const cap=fig.querySelector('figcaption'),range=document.createRange()
      range.selectNodeContents(cap.firstChild)
      const r=range.getBoundingClientRect(),box=fig.getBoundingClientRect()
      return [cap.firstChild.textContent,range.getClientRects().length,Math.round(r.width),Math.round(box.width),Math.round(Math.abs(r.x+r.width/2-box.x-box.width/2))]
    })
    return {titles,columns:new Set(figs.map(f=>f.offsetLeft)).size,rows:new Set(figs.map(f=>f.offsetTop)).size,seals:figs.filter(f=>f.querySelector('svg')).length}
  `)
  info.stamps=await shot('stamps_1080p')
  info.route=await run("holdFor('Tab');return route([0,67],[-20,65],[-35,54])")
  info.rally=await run(`
    holdFor('KeyE',1250)
    return {game:readGame().minigame,score:document.querySelector('#score').innerText,bubbles:document.querySelectorAll('.speech:not([hidden])').length}
  `)
  info.court=await shot('rally_1080p')
  info.compass=await run(`
    holdFor('Escape');turnTo(1.57);advanceTime(600)
    const needle=document.getElementById('needle'),n=document.getElementById('north').getBoundingClientRect()
    const path=needle.querySelector('path[stroke-width="2"]'), length=path.getTotalLength()
    let min=Infinity
    for(let j=0;j<=60;j++){
      const p=path.getPointAtLength(length*j/60).matrixTransform(path.getScreenCTM())
      min=Math.min(min,Math.hypot(p.x-n.x-n.width/2,p.y-n.y-n.height/2))
    }
    return {yaw:readGame().camera.yaw,needle:needle.style.transform,north:document.querySelector('#north').style.transform,minTickDistance:min}
  `)
  await waitFor(async()=>await run("return getComputedStyle(document.querySelector('#toast')).opacity==='0'"),{timeout:10000})
  info.needle=await shot('compass_1080p')
}
info.gl=await run('return inspectGL()')
info.console=await web.cmd('console')
info.errors=await web.cmd('errors')
return info
