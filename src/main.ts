import './style.css'
import { joint, loadModels } from './render/models'
import { bindDialog } from './ui/dialogs'
import { PixelRenderer, styles } from './render/pixelRenderer'
import { buildWorld } from './world/worldBuilder'
import { benches, bridgeDeck, bridges, buildings, clamp, distance, docks, easels, ground, lookout, onPier,
  onFishingPlatform, reefDeck, region, road, signs, skiffDeck, smooth, spawn, standingRoof, homewardRings, terrainNormalY, waterfallTiers, waystones, windSites } from './world/archipelagoV2'
import { daylight, MOODS, MOOD_NAMES, type DaylightMood } from './world/daylightMoods'
import { HOLD, idle, near, PlayerPhysics, STEP } from './player/playerPhysics'
import { sugarGliderAvatar } from './player/sugarGliderAvatar'
import { CameraRig } from './player/cameraRig'
import { boatDeck } from './player/boatController'
import { Expedition, type Activity, type Candidate, type Interaction } from './game/expedition'
import { neighborsBook, replies, talk, type Choice } from './game/dialogue'
import { Flight, Rally, rings, type Minigame } from './game/activities'
import { ANGLING_TIMING, createAnglingSystem, gyotakuCount } from './game/anglingAndGyotaku'
import { ringIslandNotes } from './audio/ghibliComposer'
import { Soundscape, type FootSurface } from './audio/soundscape'
import { activityHint, journal, journalPages, resetTravelHud, updateTravelHud } from './ui/journal'
import { StaminaWheel } from './ui/staminaWheel'
import { islanders, residentNames, type Resident } from './entities/npcs'
import { summerGames } from './entities/summer'
import { festival as createCelebration, type Performance } from './entities/festival'

declare global {
  interface Window {
    render_game_to_text: () => string
    advanceTime: (ms: number) => void
  }
}

const element = <Tag extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as Tag
const canvas = element<HTMLCanvasElement>('game'), menu = element<HTMLDialogElement>('menu')
await loadModels().catch(error => {
  element('loading').textContent = '海图未能展开。请检查模型文件，刷新页面再试。'
  throw error
})
const renderer = new PixelRenderer(canvas)
const sound = new Soundscape({ buildings, bridges, docks, lookout, road, waterfallTiers })
const world = buildWorld({ onOarDip: sound.onOarDip }), rig = new CameraRig()
const staminaWheel = new StaminaWheel()
let player = new PlayerPhysics()
const journey = new Expedition(player, daylight)
rig.yaw = player.yaw
const residents = islanders(world.scene, journey)

function detectFootSurface(): FootSurface {
  const { x, y, z, mode } = player
  if (mode === 'swim' || distance(player, buildings.bath) < 1.315) return 'water'
  if (mode === 'climb') return 'rock'
  if (skiffDeck(x, z) !== undefined || reefDeck(x, z) !== undefined || onFishingPlatform(x, z) ||
      player.riding || docks.some(d => onPier(d, x, z)) || bridgeDeck(x, z) !== undefined ||
      (Math.abs(x - lookout.x) <= lookout.width / 2 && Math.abs(z - lookout.z) <= lookout.depth / 2)) return 'wood'
  if (road(x, z).stairs || y > ground(x, z) + .1) return 'stone'
  if (terrainNormalY(x, z) < .73) return 'rock'
  return y <= 2.4 ? 'sand' : 'grass'
}
const avatar = sugarGliderAvatar(world.scene, {
  onFootstep: (side, speed) => sound.stepFoot(detectFootSurface(), side, speed),
})
const summer = summerGames(world.scene, avatar.toolSocket, world.factory), celebration = createCelebration(world.scene)
const book = element<HTMLDialogElement>('journal'), conversation = element<HTMLDialogElement>('conversation')
const volume = element<HTMLInputElement>('volume'), mute = element<HTMLButtonElement>('mute')
let game: Minigame | undefined, show: Performance | undefined, speaking: Resident | undefined
let sign = signs[0]
let opening = journey.introSeen ? 6 : 0
let seat: typeof benches[number] | undefined
let teaStep: { x: number; z: number; start: number } | undefined
let dirty = true
let frameCount = 0, windCalls = 0, petals = 0
if (world.windRings) world.windRings.onBeforeRender = () => { windCalls++ }
const held = new Set<string>(), pressed = new Set<string>()
const shiftHeld = () => held.has('ShiftLeft') || held.has('ShiftRight')
const axis = (plus: string, minus: string) => Number(held.has(plus)) - Number(held.has(minus))
const clearKeys = () => { held.clear(); pressed.clear(); player.cancelInput() }
const conversationState = bindDialog(conversation, () => {
  speaking = undefined
  clearKeys()
  rig.preview(null)
  rig.update(player, STEP)
})
const bookState = bindDialog(book, clearKeys)
book.addEventListener('click', event => {
  if ((event.target as HTMLElement).closest('[data-outfit]')) dirty = true
})
const menuState = bindDialog(menu, () => {
  clearKeys()
  element('resetConfirm').hidden = true
  element('newJourney').hidden = false
})
const labels = ['青瓦邮便舍', '石垣茶畑', '紫阳花崖', '竹林水车', '幽泉秘湾', '杉并木雾林', '云顶天风台', '桧木露天汤', '海湾风铃工坊', '夏滨球场']
let seconds = 0, accumulator = 0, lastFrame = performance.now(), toastTimer = 0
function toast(text: string) {
  const note = element('toast')
  note.textContent = text
  note.classList.add('show')
  clearTimeout(toastTimer)
  toastTimer = window.setTimeout(() => note.classList.remove('show'), Math.max(2200, text.length * 94))
}
const fishing = createAnglingSystem(world.scene, {
  rodTip: joint(avatar.toolSocket, 'RodTip'),
  records: journey.gyotaku, trackCue: sound.trackAnglingCue,
  get effectsBus() { return sound.sfxBus },
  onEvent(event) {
    if (event.type === 'cast') {
      clearKeys()
      player.vx = player.vz = 0
      ;(document.activeElement as HTMLElement | null)?.blur()
    }
    if (event.type === 'catch') {
      const hung = journey.recordFishing(fishing.controller.records)
      toast(hung ? '和纸鱼拓满三景 · 波波在渔舍旁挂起了鱼拓风帘，赠你风绒灯果' : event.message)
      if (hung) sound.cue('fruit')
    } else if (event.message && event.type !== 'release') toast(event.message)
  },
})
// The controller validates and copies the album. New journeys clear it in place.
journey.gyotaku = fishing.controller.records
const canOpenModal = () => opening >= 6 && !game && !seat && !show && !speaking && !rig.view &&
  !menu.open && !book.open && !fishing.controller.active
function syncMood() {
  journey.mood = daylight.mood
  journey.autoDaylight = daylight.auto
  element('moods').querySelectorAll('button').forEach(button =>
    button.setAttribute('aria-pressed', String(button.dataset.mood === (daylight.auto ? 'auto' : daylight.mood))))
}
function selectMood(mood: DaylightMood | 'auto') {
  if (mood === 'auto') daylight.setAuto(true)
  else daylight.setMood(mood)
  syncMood()
  journey.save()
  if (!menu.open) toast('天光流转 · ' + MOOD_NAMES[daylight.mood])
}
for (const mood of [...MOODS, 'auto'] as const) {
  const button = document.createElement('button')
  button.dataset.mood = mood
  button.textContent = mood === 'auto' ? '自然流转' : MOOD_NAMES[mood]
  button.onclick = () => selectMood(mood)
  element('moods').append(button)
}
syncMood()
function setStyle(index: number) {
  renderer.resize(index)
  dirty = true
  if (index !== journey.style) { journey.style = index; journey.save() }
  element('styles').querySelectorAll('button').forEach((button, slot) => button.setAttribute('aria-pressed', String(index === slot)))
  if (!menu.open) toast(`${styles[index].name}  ·  ${styles[index].scale}×`)
}
for (const [index, style] of styles.entries()) {
  const button = document.createElement('button')
  button.innerHTML = `<span>${style.name}</span><b>${style.scale}×</b>`
  button.setAttribute('aria-pressed', String(!index))
  button.onclick = () => setStyle(index)
  element('styles').append(button)
}
function mixer() {
  volume.value = String(Math.round(journey.volume * 100))
  mute.textContent = journey.muted ? '取消静音' : '静音'
  mute.setAttribute('aria-pressed', String(journey.muted))
  sound.adjust(journey)
}
mixer()
if (journey.style) setStyle(journey.style)
volume.oninput = () => { journey.volume = Number(volume.value) / 100; mixer() }
volume.onchange = () => journey.save()
mute.onclick = () => { journey.muted = !journey.muted; mixer(); journey.save() }
function listen() {
  sound.unlock(journey)
  if (opening < 6) sound.opening(opening)
}
window.addEventListener('pointerdown', listen, true)
function finishOpening() {
  opening = 6
  resetTravelHud()
  sound.end()
  journey.introSeen = true
  journey.save()
  rig.preview(null)
  rig.update(player, STEP)
}
function sit(bench: typeof benches[number]) {
  clearKeys()
  seat = bench
  rig.resting = true
  element('hud').inert = true
  ;(document.activeElement as HTMLElement | null)?.blur()
  rig.yaw = bench.yaw + ([-.67, .38, -.4, -.73, .42, -.38, .5, .22, -.25][benches.indexOf(bench)] ?? 0)
  rig.pitch = .17
  Object.assign(player, { x: bench.x, z: bench.z, yaw: bench.yaw, y: bench.y + .52, vx: 0, vy: 0, vz: 0 })
}
function stand() {
  if (!seat) return
  const x = seat.x + Math.sin(seat.yaw) * .8, z = seat.z - Math.cos(seat.yaw) * .8
  Object.assign(player, { x, y: ground(x, z), z })
  seat = undefined
  rig.resting = false
  element('hud').inert = false
  clearKeys()
}

// Replacing the player must never restore the previous bench's coordinates.
function leaveForPort() {
  staminaWheel.reset()
  avatar.reset()
  teaStep = undefined
  seat = undefined
  rig.resting = false
  element('hud').inert = false
  fishing.controller.cancel()
}

function play(activity: Activity) {
  clearKeys()
  element('toast').classList.remove('show')
  game = activity === 'flightTrial' ? new Flight(player) : new Rally(player)
  rig.preview(null)
  rig.yaw = player.yaw
  rig.pitch = activity === 'flightTrial' ? .36 : .15
  rig.update(player, STEP)
  if (game.kind === 'battledore') rig.court()
}
function finishGame() {
  if (!game) return
  if (game.kind === 'battledore') {
    player.vx = player.vz = 0
    clearKeys()
  } else {
    pressed.clear()
    player.handOffGlide()
  }
  game = undefined
  rig.preview(null)
  rig.update(player, STEP)
}
function closeConversation() { conversationState.close() }
function converse(name: Resident, choice?: Choice) {
  const action = choice?.action
  if (action === 'battledore' || action === 'flightTrial') {
    closeConversation()
    journey.hooks.play?.(action)
    return
  }
  const before = journey.rewards.size
  const firstDispatch = name === '松伯' && !journey.hasMainChime && !journey.metTravelers.has('黑太')
  const { x, z } = player
  const result = talk(journey, name, action ?? 'chat')
  if (action === 'giveBasket' && (x !== player.x || z !== player.z)) {
    // The save and physics move immediately. Ease the visible last part of
    // the sidestep, keeping both models clear even on the first frame.
    const length = Math.hypot(x - player.x, z - player.z)
    const scale = Math.min(1, (distance(player, journey.siteFor('栗婶')) - .95) / length)
    teaStep = { x: (x - player.x) * scale, z: (z - player.z) * scale, start: seconds }
  }
  if (journey.rewards.size > before) sound.cue('fruit')
  sound.speak(name, result.text)
  speaking = name
  const hint = result.choices.length ? 'A / D 选一句　E 接话' : 'E 告别'
  element('speaker').innerHTML = `${name}<small>${neighborsBook[name].role}</small><small class="talk-keys">${hint}</small>`
  element('line').textContent = result.text
  const choices = element('choices')
  choices.replaceChildren()
  for (const option of result.choices) {
    const button = document.createElement('button')
    button.className = 'reply'
    button.textContent = option.label
    button.onclick = () => converse(name, option)
    choices.append(button)
  }
  const leave = document.createElement('button')
  leave.className = 'farewell'
  leave.textContent = firstDispatch || action === 'takeBasket' || action === 'launch' || action === 'borrow' || action === 'rescue' || action === 'promiseFish' ? '先去跑一趟' : '好呀，再见！'
  leave.onclick = closeConversation
  choices.append(leave)
  rig.frameSpeaker(player, journey.siteFor(name))
  if (!conversation.open) {
    if (player.mode === 'walk') player.vx = player.vz = 0
    clearKeys()
    conversation.showModal()
    conversationState.opened()
  }
  const focus = firstDispatch ? leave : choices.querySelector('button')!
  focus.focus()
}
function openBook(letters = false) {
  clearKeys()
  element('staminaWheel').hidden = true
  dirty = true
  sound.cue('paper')
  journal(book, journey, letters)
  bookState.opened()
}
function whistle() {
  if (!journey.tools.reedFlute) return
  const awakened = player.playFlute()
  sound.cue('flute')
  if (awakened) {
    journey.save()
    toast(`风道已唤醒  ·  ${player.awake.size} / ${windSites.length}`)
  }
}
journey.hooks = {
  talk: converse, play, score: (area, mode) => sound.score(area, mode), journal: () => openBook(),
  summit: startShow, flute: whistle,
  island: (id, text, notes) => {
    if (text) toast(text)
    if (id === 'bottle') sound.cue('paper')
    if (id === 'chimes') world.ringGallery(seconds)
    if (notes.length) ringIslandNotes(sound.sfxBus, notes)
  },
  bell: () => {
    sound.callBell(player, buildings.shrine)
    toast('岚山晚钟回荡 · 璃音在工坊与汐见港挂起了海蓝风铃，赠你风绒灯果')
  },
}
element('journalButton').onclick = () => { if (canOpenModal()) openBook() }
function startShow() {
  if (!journey.canPerform()) return
  clearKeys()
  rig.preview(null)
  player.yaw = Math.atan2(buildings.tower.x - player.x, player.z - buildings.tower.z)
  player.song = player.vx = player.vy = player.vz = 0
  show = { full: true, voices: journey.ensembleVoices, time: 0, duration: 13.5 }
  sound.perform(true, journey.ensembleVoices)
}
function endShow(mode: 'complete' | 'escape' | 'abort' = 'complete') {
  if (!show) return
  const cancelled = mode === 'abort' || (mode === 'escape' && show.time < 2)
  show = undefined
  sound.end()
  clearKeys()
  if (!cancelled) {
    const first = homewardRings[0]
    rig.yaw = player.yaw = Math.atan2(first.x - player.x, player.z - first.z)
    rig.pitch = .28
    if (journey.perform()) {
      returning = true
      toast('主风铃已在云海唱响 · 顺着海湾金色的风铃光标盘旋滑翔（或按住 Shift 俯冲降高），一路飞回汐见港吧！')
    }
  }
  rig.preview(null)
  rig.update(player, STEP)
}
// A safe return (including restoring a port checkpoint) must first leave
// the harbour again. A high overhead pass is not a landing.
let returning = distance(player, spawn) >= 36
function checkHomecoming() {
  if (!journey.summitChimeHung || journey.quests.homecoming) return
  if (distance(player, spawn) >= 36) { returning = true; return }
  if (!returning || (!player.riding && player.mode !== 'walk')) return
  if (player.riding && (!player.pierLanding || Math.abs(player.boat.speed) < .12)) return
  if (!player.riding && (onPier(docks[0], player.x, player.z) || terrainNormalY(player.x, player.z) > .73))
    player.lastSafePosition = { x: player.x, y: player.y, z: player.z }
  journey.quests.homecoming = true
  journey.save()
  toast('欢迎回到汐见港，禾风！松伯点亮了门灯，大家的信都在手账里。')
  openBook(true)
}
function toggleMenu() {
  if (game) { finishGame(); return }
  clearKeys()
  if (menu.open) menuState.close()
  else {
    element('staminaWheel').hidden = true
    menu.showModal()
    menuState.opened()
    menu.querySelector<HTMLButtonElement>('button:not(:disabled)')?.focus()
  }
}
element('menuButton').onclick = () => { if (canOpenModal()) toggleMenu() }
element('resume').onclick = toggleMenu
function confirmReset(show: boolean) {
  element('resetConfirm').hidden = !show
  element('newJourney').hidden = show
  element(show ? 'keepSave' : 'newJourney').focus()
}
element('newJourney').onclick = () => confirmReset(true)
element('keepSave').onclick = () => confirmReset(false)
element('resetSave').onclick = () => {
  if (!menu.open || element('resetConfirm').hidden) return
  const next = journey.newJourney()
  if (next === player) { menuState.close(); toast(journey.saveWarning); return }
  leaveForPort()
  returning = false
  player = next
  syncMood()
  element('toast').classList.remove('show')
  sound.end(true)
  clearKeys()
  rig.yaw = player.yaw
  rig.pitch = .064
  rig.zoom = 1
  rig.preview(null)
  opening = 0
  menuState.close()
  sound.update(player, false, seconds, { menu: false })
  sound.opening(0)
}
element('return').onclick = () => {
  leaveForPort()
  returning = false
  player = journey.returnToPort()
  rig.yaw = player.yaw
  rig.pitch = .064
  rig.zoom = 1
  rig.preview(null)
  toggleMenu()
}
const groundActions: Candidate[] = [
  ...docks.map(dock => ({ site: dock.bell, radius: 2.45, tool: 'sailboat' as const, label: '敲铃呼船', start: () => {
    if (player.boat.call(dock)) { journey.syncBoat(); sound.callBell(player, dock.bell); toast('邮便小帆船已靠泊') }
  } })),
  ...benches.map(site => ({ site, radius: 1.65, label: '坐下歇息', enabled: () => player.mode === 'walk', start: () => sit(site) })),
  ...waystones.map(site => ({ site, radius: 3.1, label: '读地藏旁的路笺', start: () => toast(site.text) })),
  ...signs.map(site => ({ site, radius: 2.8, label: `案内板 · ${site.name}`, start: () => { sign = site; rig.preview('guide', sign.views[0]) } })),
  ...easels.map((site, index) => ({ site, radius: 2.55, label: '写生取景', start: () => rig.preview('sketch', index) })),
  ...windSites.map(site => ({ site, radius: 6, tool: 'reedFlute' as const,
    label: site.id.startsWith('flower') ? '吹笛唤醒旋风花' : '吹笛唤醒横风带',
    enabled: () => !player.awake.has(site.id), start: whistle })),
]
function interaction(): Interaction {
  return journey.nearbyEvent(groundActions) ?? { label: player.riding ? '跳入海中' : '' }
}
function previewKey(code: string) {
  const sketch = rig.view === 'sketch'
  if (code === 'Escape' || code === 'KeyE') rig.preview(null)
  else if (code === 'Space' && sketch) {
    journey.postcards.add(easels[rig.index].name)
    sound.cue('paper')
    const saved = journey.save()
    rig.preview(null)
    toast(saved ? `已记录写生点  ·  ${journey.postcards.size} / ${easels.length}` : '本次记录未能保存到浏览器')
  } else {
    const direction = Number(['ArrowRight', 'KeyD'].includes(code)) - Number(['ArrowLeft', 'KeyA'].includes(code))
    if (sketch) rig.orbit += direction * Math.PI / 6
    else if (direction) rig.preview('guide', sign.views[(sign.views.indexOf(rig.index) + direction + sign.views.length) % sign.views.length])
  }
}
element('action').onclick = () => {
  if (canOpenModal()) pressed.add('KeyE')
}
window.addEventListener('keydown', event => {
  const code = event.code
  listen()
  const exploring = opening >= 6 && !menu.open && !book.open && !speaking && !game && !show && !rig.view
  if (code === 'Tab') {
    if (menu.open || conversation.open) return
    if (book.open || (exploring && !seat && !fishing.controller.active)) event.preventDefault()
    else return
  }
  if (exploring && !seat && journey.tools.fishingRod && fishing.handleKey(code, player, daylight.mood, event.repeat)) {
    event.preventDefault()
    return
  }
  if (fishing.controller.active && !code.startsWith('Arrow') && code !== 'F1') {
    event.preventDefault()
    if (code === 'Escape' && !event.repeat) fishing.controller.cancel()
    return
  }
  if ((exploring || menu.open) && code === 'KeyT') {
    if (!event.repeat) selectMood(MOODS[(MOODS.indexOf(daylight.mood) + 1) % MOODS.length])
    return
  }
  if (code === 'F1' || code === 'Escape' || (!menu.open && !speaking && !book.open && code === 'Space')) event.preventDefault()
  if (event.repeat) return
  const moving = ['KeyW', 'KeyA', 'KeyS', 'KeyD'].includes(code)
  if (opening < 6) {
    if (moving || code === 'Space' || code === 'Escape' || code === 'KeyE' || code.startsWith('Arrow')) finishOpening()
    if (!moving && code !== 'KeyE') return
  }
  if (code === 'F1') { setStyle((renderer.style + 1) % styles.length); return }
  if (book.open) {
    if (code === 'Tab' || code === 'Escape') bookState.close()
    return
  }
  if (speaking) {
    if (code === 'Escape') closeConversation()
    else if (code === 'KeyE') (conversation.querySelector<HTMLButtonElement>('button:focus') ?? conversation.querySelector('button'))?.click()
    else if (code === 'KeyA' || code === 'KeyD' || code === 'ArrowLeft' || code === 'ArrowRight') {
      const choices = [...conversation.querySelectorAll('button')]
      const selected = choices.findIndex(button => button.matches(':focus'))
      choices[(selected + (code === 'KeyA' || code === 'ArrowLeft' ? -1 : 1) + choices.length) % choices.length].focus()
    }
    return
  }
  if (seat && (moving || ['KeyE', 'Space', 'Escape', 'KeyJ'].includes(code))) {
    stand()
    if (!moving) return
  }
  if (seat && !code.startsWith('Arrow') && code !== 'KeyR') return
  if (show) { if (code === 'Escape') endShow('escape'); return }
  if (rig.view) { previewKey(code); return }
  if (code === 'Escape') { toggleMenu(); return }
  if (menu.open) return
  if (game?.kind === 'flightTrial') {
    if (code === 'KeyR') { play('flightTrial'); return }
    if ((game.finished || game.failed) && code === 'KeyE') { finishGame(); return }
  }
  if (code === 'Tab') {
    if (canOpenModal()) journey.hooks.journal?.(journey)
    return
  }
  held.add(code)
  pressed.add(code)
})
window.addEventListener('keyup', event => held.delete(event.code))
window.addEventListener('blur', clearKeys)
window.addEventListener('pagehide', () => journey.flush())
document.addEventListener('visibilitychange', () => {
  clearKeys()
  if (document.hidden) {
    journey.flush()
    if (show) endShow('abort')
    sound.background()
  } else {
    lastFrame = performance.now()
    if (sound.state !== 'locked') listen()
  }
})
window.addEventListener('resize', () => { renderer.resize(); rig.resize(); dirty = true })
canvas.onpointerdown = event => canvas.setPointerCapture(event.pointerId)
canvas.onpointermove = event => {
  if (canvas.hasPointerCapture(event.pointerId)) rig.rotate(event.movementX * .005, event.movementY * .004)
}
canvas.onwheel = event => { rig.zoom = clamp(rig.zoom + event.deltaY * .001, .68, 1.68) }

function simulate() {
  if (menu.open || book.open) return
  player.tools = journey.tools
  journey.syncBoat()
  seconds += STEP
  const changing = daylight.changing
  if (!fishing.controller.active || !daylight.auto) daylight.step(STEP)
  if ((changing && !daylight.changing) || (daylight.auto && daylight.mood !== journey.mood)) { syncMood(); journey.save() }
  if (opening < 6) {
    opening += STEP
    if (opening >= 6 - 1e-9) finishOpening()
    else rig.opening(opening)
    return
  }
  if (show) {
    show.time += STEP
    rig.panorama(show.time, show.duration)
    if (show.time >= show.duration - 1e-9) endShow()
    return
  }
  if (speaking) { rig.portrait(STEP); return }
  if (rig.view) { rig.update(player, STEP); return }
  const input = idle()
  const pan = axis('ArrowRight', 'ArrowLeft'), tilt = axis('ArrowDown', 'ArrowUp')
  if (pan || tilt) rig.rotate(pan * STEP * 2.25, tilt * STEP * 1.42)
  if (fishing.controller.active) {
    fishing.controller.step(STEP, player)
    pressed.clear()
    rig.update(player, STEP)
    return
  }
  if (seat) {
    player.song = Math.max(0, player.song - STEP)
    if (pressed.has('KeyR')) whistle()
    pressed.clear()
    rig.update(player, STEP)
    return
  }
  input.instantSpin = pressed.has('KeyJ')
  input.forward = axis('KeyW', 'KeyS')
  input.right = axis('KeyD', 'KeyA')
  input.yaw = rig.walkingYaw(player, input.forward, input.right)
  input.run = shiftHeld()
  input.dive = input.run && input.forward >= 0
  input.jump = held.has('Space')
  input.pressed = pressed.has('Space')
  input.interact = pressed.has('KeyE')
  const whistlePressed = pressed.has('KeyR')
  pressed.clear()
  if (game?.kind === 'battledore') {
    const prize = game.step(STEP, input, journey, () => sound.cue('rally'))
    if (prize) { toast(prize); sound.cue('fruit') }
    rig.court()
    return
  }
  const climbing = player.mode === 'climb'
  const airborne = player.mode === 'air' || player.mode === 'glide' || climbing
  // A short second press commits on release. Both key events can arrive
  // between two physics ticks. Holding Space to glide is free.
  const shortTap = !input.jump && (input.pressed || (player.pendingSpin && player.held < HOLD))
  if (airborne && (input.instantSpin || shortTap) && player.fluff < 1) staminaWheel.flashEmpty(seconds)
  const reserve = player.fluff
  if (player.mode === 'walk' && player.fluff <= .06 && (input.pressed || input.instantSpin) &&
      (terrainNormalY(player.x, player.z) < .73 ||
       terrainNormalY(player.x + .55 * Math.sin(player.yaw), player.z - .55 * Math.cos(player.yaw)) < .73))
    staminaWheel.flashEmpty(seconds)
  if (game?.kind === 'flightTrial') {
    const settled = game.finished || game.failed
    game.step(STEP, input, journey, () => sound.cue('ring'))
    journey.updateOnboarding()
    if (!settled && game.finished) { sound.cue('fruit'); toast('六环穿越 · 水车坊的风车转起来了') }
    if (!settled && game.failed) toast('偏离航线 · 按 R 重新试飞')
    rig.update(player, STEP)
    return
  }
  if (whistlePressed) {
    if (journey.canPerform()) { startShow(); return }
    whistle()
  }
  if (input.interact) {
    const action = interaction()
    if (action.start) {
      action.start()
      clearKeys()
      return
    }
    if (!player.riding) input.interact = false
  }
  // In open water the neutral jump would aim directly through the mast.
  // Step over the starboard gunwale, preserving aimed jumps and pier landings.
  if (player.riding && (input.interact || input.pressed) && !player.pierLanding && !input.forward && !input.right) {
    input.yaw = player.boat.yaw
    input.right = 1
  }
  const spin = player.spin
  player.step(STEP, input)
  journey.syncBoat()
  if (player.fluff <= 0 && (climbing || (player.mode === 'climb' && reserve > 0))) staminaWheel.flashEmpty(seconds)
  // collect() also updates onboarding and safe checkpoints after each movement.
  if (journey.collect()) {
    toast(`风绒灯果  ·  体力上限 ${player.capacity}`)
    sound.cue('fruit')
  }
  if (player.spin > spin) sound.cue('spin')
  rig.update(player, STEP)
  checkHomecoming()
}

const keys = (list: string[][]) => list.map(([key, hint]) => `<span><kbd>${key}</kbd>${hint}</span>`).join('')
let lastWarning = ''
function rodPose() {
  const cast = fishing.controller.castState
  if (!cast) return
  const { elapsed, caught } = cast
  const age = caught ? elapsed - caught.at : 0
  return {
    cast: Math.sin(Math.PI * clamp(elapsed / ANGLING_TIMING.cast, 0, 1)),
    lift: caught ? smooth(0, .24, age) * (1 - smooth(.96, ANGLING_TIMING.splash, age)) : 0,
    tension: caught ? 1 - smooth(.1, ANGLING_TIMING.rise, age) :
      fishing.controller.phase === 'biting' ? .9 : fishing.controller.phase === 'nibbling' ? .32 : .06,
  }
}
function activeInteractionLabel() {
  return seat || game || show || speaking || rig.view || menu.open || book.open || fishing.controller.active
    ? '' : interaction().label
}
function draw() {
  const paused = menu.open || book.open
  const place = region(player)
  sound.update(player, paused, seconds, {
    ...place, minigame: !!game, resting: !!seat, speaking: !!speaking, menu: paused,
    throttle: axis('KeyW', 'KeyS'), footTiming: 'frames', oarTiming: 'frames', movementFrozen: !!rig.view,
  })
  if (paused && !dirty) {
    element('staminaWheel').hidden = true
    return
  }
  dirty = false
  frameCount++
  const intro = opening < 6
  journey.updateScore(place.area)
  avatar.setOutfits(new Set(journey.wearingHat ? ['hat'] : []))
  avatar.root.visible = !speaking || distance(player, journey.siteFor(speaking)) > 1.05
  world.update(player, seconds, rig.camera, rig.focus, journey)
  const flare = player.mode === 'glide' && axis('KeyW', 'KeyS') < 0
  avatar.update(player, seconds, {
    paddlePhase: world.skiffState.paddlePhase, grips: world.skiffState.grips,
    rally: game?.kind === 'battledore',
    seated: !!seat, wallNormal: player.wallNormal, wallContactOffset: player.wallContactOffset,
    wallRun: player.wallRun, mantle: player.mantleRemaining > 0,
    dive: flare ? 0 : player.mode === 'glide' && shiftHeld() ? 1 : undefined,
    flare: flare ? 1 : undefined,
    flute: player.mode !== 'glide' && player.song > .78, swing: game?.kind === 'battledore' ? game.swing / .31 : 0, fishing: rodPose(),
  })
  if (teaStep) {
    const remaining = 1 - smooth(0, .18, seconds - teaStep.start)
    avatar.root.position.x += teaStep.x * remaining
    avatar.root.position.z += teaStep.z * remaining
    if (!remaining) teaStep = undefined
  }
  // Read the bent tip only after the wrist and rod have their current world transforms.
  fishing.rig.update(fishing.controller, player)
  residents(player, seconds, rig.camera, rig.focus, intro, game?.kind === 'battledore' ? game : undefined)
  summer(game, seconds, player)
  // The world's permanent chime replaces the animated one after the first show.
  petals = celebration(seconds, !!show && !journey.summitChimeHung, show)
  windCalls = 0
  renderer.draw(world.scene, rig.camera, rig.focus, player.riding ? boatDeck : player.y, standingRoof(player))
  updateTravelHud(journey, seconds, activityHint(journey, game, fishing.controller.phase), activeInteractionLabel())
  if (paused || intro || show || rig.view || speaking || seat) element('staminaWheel').hidden = true
  else staminaWheel.update(player, rig.camera, seconds)
  element('needle').style.transform = `rotate(${-rig.yaw}rad)`
  element('north').style.transform = `translate(-50%, -50%) rotate(${-rig.yaw}rad) translateY(-33px) rotate(${rig.yaw}rad)`
  const note = element('toast')
  note.hidden = intro || !!show || !!rig.view || !!speaking
  if (!note.hidden && !paused && lastWarning !== journey.saveWarning) {
    lastWarning = journey.saveWarning
    if (lastWarning) toast(lastWarning)
  }
  element('prologue').hidden = !intro
  element('hud').classList.toggle('resting', !!seat)
  element('bubbles').hidden = intro || !!seat || !!rig.view || !!show || !!speaking || (!!game && game.kind !== 'battledore')
  element('frame').hidden = !rig.view && !show
  element('hud').hidden = intro || !!rig.view || !!show || !!speaking
  if (intro || seat) return
  if (show) {
    element('caption').textContent = '群岛共鸣 · 夏云寄声'
    element('direction').textContent = show.time < 1.45 ? '把朱红长绳系在天风台上。' : '风越过五座岛屿，捎来大家的回音。'
    element('frameHelp').innerHTML = keys([['Esc', show.time < 2 ? '取消挂铃' : '结束演奏']])
    return
  }
  if (rig.view) {
    const sketch = rig.view === 'sketch'
    element('caption').textContent = sketch ? easels[rig.index].name : `${sign.name}  ›  ${labels[rig.index]}`
    element('direction').textContent = sketch ? '' : sign.text
    element('frameHelp').innerHTML = keys(sketch ? [['A / D', '环望'], ['空格', '记录写生点'], ['Esc', '返回']] : [['A / D', '切换地标'], ['Esc', '返回']])
    return
  }
  const score = element('score')
  score.hidden = !game
  element('journalButton').hidden = element('menuButton').hidden = !!game || fishing.controller.active
  if (game?.kind === 'battledore') {
    score.innerHTML = `夏滨羽子板　<strong>${game.count}</strong> 拍　最高 ${journey.bestRally}<small>${game.cheer}　·　${game.canHit(player) ? '现在挥拍！' : game.incoming ? '站到亮圈附近' : '小浪接球中'}</small>`
  } else if (game?.kind === 'flightTrial') {
    const ring = game.target
    const turn = ring && Math.atan2(ring.x - player.x, player.z - ring.z) - player.yaw
    const cue = Math.cos(turn) > .994 ? '顺风直行' : Math.sin(turn) < 0 ? '← 向左压翼' : '向右压翼 →'
    const status = game.finished ? `${game.record ? '新纪录！' : '完赛！'} 最快 ${journey.bestFlight.toFixed(2)} 秒 · E 继续` : game.failed ? '偏离航线 · R 重飞 / E 继续旅行' : cue
    score.innerHTML = `竹溪御风　<strong>${game.passed}</strong> / ${rings.length}　${game.elapsed.toFixed(2)} 秒<small>${status}</small>`
  }
}

function advance(ms: number) {
  if (!Number.isFinite(ms) || ms < 0) return
  if (menu.open || book.open) { draw(); return }
  accumulator += ms / 1000
  while (accumulator + 1e-10 >= STEP) { simulate(); accumulator -= STEP }
  draw()
}
window.render_game_to_text = () => JSON.stringify({
  version: '2.4.0', coordinates: '米；+x 东，+z 南，+y 向上；海平面 0，边界 ±550', ...region(player),
  staminaUi: {
    meterText: element('meter').textContent?.trim() ?? '',
    meterOpacity: Number(window.getComputedStyle?.(element('meter')).opacity ?? '1'),
    wheelVisible: !element('hud').hidden && !element('staminaWheel').hidden,
    wheelLow: element('staminaWheel').classList.contains('low'),
    wheelEmpty: element('staminaWheel').classList.contains('empty'),
  },
  residentCount: residentNames.length, warmShield: player.warmShield,
  opening, rest: seat?.name ?? null, frames: frameCount, replies: replies(journey).map(note => note.name),
  onboarding: journey.onboarding, wish: journey.wish, hint: element('hint').textContent, action: activeInteractionLabel(),
  tools: journey.tools, hasMainChime: journey.hasMainChime, worldStory: journey.worldStory,
  ensembleVoices: journey.ensembleVoices, visited: [...journey.visited],
  player: { x: player.x, y: player.y, z: player.z, yaw: player.yaw, mode: player.mode,
    vx: player.vx, vy: player.vy, vz: player.vz, speed: player.speed, spin: player.spin,
    bank: avatar.state.bank, wing: avatar.state.wing, impact: avatar.state.impact },
  riding: player.riding, boat: { x: player.boat.x, z: player.boat.z, yaw: player.boat.yaw, speed: player.boat.speed, sailing: player.boat.sailing, paddlePhase: world.skiffState.paddlePhase },
  fluff: player.fluff, capacity: player.capacity, dew: player.dew, awake: [...player.awake],
  daylight: { mood: daylight.mood, auto: daylight.auto, lanternGlow: daylight.state.lanternGlow },
  fishing: { phase: fishing.controller.phase, count: gyotakuCount(journey.gyotaku), target: fishing.controller.castState?.target,
    catch: fishing.controller.castState?.caught?.species.name },
  style: styles[renderer.style],
  journal: { pages: journalPages(journey), sketches: [...journey.postcards], rewards: [...journey.rewards] },
  records: { rally: journey.bestRally, flight: journey.bestFlight, longestGlide: journey.longestGlide },
  met: [...journey.met], metTravelers: [...journey.metTravelers], wearingHat: journey.wearingHat, saved: journey.saved, journalOpen: book.open,
  nearbyNPCs: residentNames.filter(name => near(player, journey.siteFor(name), name === '松伯' && !journey.hasMainChime ? 5 : 2.6)),
  nearbySigns: signs.filter(site => near(player, site, 2.8)),
  dialogue: speaking ? { name: speaking, line: element('line').textContent, choices: [...element('choices').children].map(button => button.textContent) } : null,
  minigame: !game ? null : game.kind === 'battledore'
    ? { kind: game.kind, rally: game.count, best: journey.bestRally, incoming: game.incoming, phase: game.phase,
        target: game.target, ball: game.ball, dog: game.dog, canSwing: game.canHit(player) }
    : { kind: game.kind, elapsed: game.elapsed, best: journey.bestFlight, passed: game.passed, total: rings.length, target: game.target, failed: game.failed, finished: game.finished },
  performance: show ?? null, render: { ...renderer.metrics, petals, windInstances: world.windRings?.count, windCalls },
  audio: { state: sound.state, theme: sound.musicTheme, arranged: sound.arrangedTheme, notes: sound.musicNotes, scheduled: sound.scheduled,
    ensembleVoices: sound.ensembleVoices, volume: journey.volume, muted: journey.muted },
  camera: { eye: rig.camera.position, focus: rig.focus, view: opening < 6 ? 'opening' : seat ? 'rest' : show ? 'panorama' : speaking ? 'portrait' : game?.kind === 'battledore' ? 'court' : rig.view ?? 'follow', index: rig.index, yaw: rig.yaw },
  paused: menu.open || book.open, seconds,
}, (_, value) => typeof value === 'number' ? Math.round(value * 1000) / 1000 : value)
window.advanceTime = ms => { advance(ms); lastFrame = performance.now() }
function loop(now: number) {
  advance(clamp(now - lastFrame, 0, 100))
  lastFrame = now
  requestAnimationFrame(loop)
}
if (opening < 6) rig.opening(0)
else rig.update(player, STEP)
draw()
element('loading').hidden = true
lastFrame = performance.now()
requestAnimationFrame(loop)
