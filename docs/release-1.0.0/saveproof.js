// Run in a fresh, isolated Slipwing session against a disposable local game origin.
const {url}=args
expect(/^http:\/\/127\.0\.0\.1:\d+\/$/.test(url),'Loopback only')
const ready=async()=>await waitFor(async()=>await web.eval("typeof render_game_to_text === 'function'"),{timeout:25000})
const run=body=>web.eval(`(()=>{
  const key='shiokaze.journey.1',read=()=>JSON.parse(render_game_to_text()),disk=()=>JSON.parse(localStorage.getItem(key))
  const tap=code=>{dispatchEvent(new KeyboardEvent('keydown',{code,cancelable:true}));advanceTime(30);dispatchEvent(new KeyboardEvent('keyup',{code}))}
  const click=id=>document.getElementById(id).click()
  const summary=()=>{const d=disk();return [d.runId,d.revision,d.style,d.festival.stamps.length,read().saved]}
  ${body}
})()`)
await web.open(url+'?validation=A')
await ready()
const a=(await web.cmd('tab','list')).tabs.find(t=>t.active).tabId
await run("localStorage.setItem(key,JSON.stringify({introSeen:true,rewards:['reed'],festival:{stamps:['sail']}}))")
await web.open(url+'?validation=A1')
await ready()
const info={url}
info.first=await run("tap('F1');return summary()")
await web.cmd('tab','new',url+'?validation=B')
await ready()
const b=(await web.cmd('tab','list')).tabs.find(t=>t.active).tabId
expect(a!==b,'Need independent tabs')
info.second=await run("tap('F1');return summary()")
await web.cmd('tab',a)
info.stale=await run("tap('KeyT');tap('Tab');return [summary(),document.querySelector('#journal strong')?.textContent,document.querySelector('article').textContent.includes('已停止保存')]")
await web.open(url+'?validation=A2')
await ready()
info.reloaded=await run('return summary()')
await web.cmd('tab',b)
info.reset=await run("click('menuButton');click('newJourney');click('resetSave');return summary()")
info.otherErrors=await web.cmd('errors')
info.otherConsole=await web.cmd('console')
await web.cmd('tab',a)
info.noRevive=await run("tap('F1');return [summary(),document.querySelector('#toast').textContent]")
await run("localStorage.setItem(key,'{broken')")
await web.open(url+'?validation=corrupt')
await ready()
info.corrupt=await run("advanceTime(6100);tap('F1');tap('Tab');return [localStorage.getItem(key),read().saved,document.querySelector('article').textContent.includes('存档读取异常')]")
info.recovery=await run("tap('Escape');click('menuButton');click('newJourney');click('keepSave');const before=localStorage.getItem(key);click('newJourney');click('resetSave');return [before,summary()]")
info.beforeRefresh=await run("advanceTime(6200);click('menuButton');document.querySelector('[data-mood=auto]').click();click('resume');advanceTime(155000);return read().daylight")
await web.open(url+'?validation=phase')
await ready()
info.afterRefresh=await run('return [read().daylight,disk().daylightPhase]')
info.gl=await run("const gl=document.querySelector('#game').getContext('webgl2');return {error:gl.getError(),lost:gl.isContextLost()}")
info.console=await web.cmd('console')
info.errors=await web.cmd('errors')
return info
