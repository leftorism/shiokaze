import './style.css'
import { loadModels } from './render/models'
import { bindDialog } from './ui/dialogs'
import { PixelRenderer, styles } from './render/pixelRenderer'
import { buildWorld } from './world/worldBuilder'
import { benches, buildings, docks, easels, region, signs, waystones, windSites } from './world/islandLayout'
import { clamp, distance } from './world/islandTerrain'
import { idle, near, PlayerPhysics, STEP } from './player/playerPhysics'
import { squirrelAvatar } from './player/squirrelAvatar'
import { CameraRig } from './player/cameraRig'
import { boatDeck } from './player/boatController'
import { Expedition } from './game/expedition'
import type { Activity, Candidate, Interaction } from './game/expedition'
import { neighborsBook, replies, talk } from './game/dialogue'
import type { Choice } from './game/dialogue'
import { Flight, Rally, rings } from './game/activities'
import type { Minigame } from './game/activities'
import { createTrialMarkers, RegattaTrial, SkyglideTrial } from './game/seaAndSkyTrials'
import type { AlmanacEvent, AlmanacConversation } from './game/almanacAndRiddles'
import { piles } from './game/trails'
import { Soundscape } from './audio/soundscape'
import { journal } from './ui/journal'
import { islanders, residentSites, residentNames, type Resident } from './entities/npcs'
import { souvenirs } from './entities/trinkets'
import { summerGames } from './entities/summer'
import { daylight, MOODS, MOOD_NAMES, type DaylightMood } from './world/daylightMoods'
import { createAnglingSystem, findCastTarget, gyotakuCount } from './game/anglingAndGyotaku'
import { createFestivalExtras, STAMP_RALLY_24, type StampId } from './game/festivalExtras'
import { festival as createCelebration } from './entities/festival'
import type { Performance } from './entities/festival'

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
const world = buildWorld(), avatar = squirrelAvatar(world.scene), rig = new CameraRig()
let player = new PlayerPhysics()
const journey = new Expedition(player, daylight)
const sound = new Soundscape(), residents = islanders(world.scene), treasures = souvenirs(world.scene, world.props)
const summer = summerGames(world.scene, avatar.root, world.factory), celebration = createCelebration(world.scene)
const book = element<HTMLDialogElement>('journal'), conversation = element<HTMLDialogElement>('conversation')
const volume = element<HTMLInputElement>('volume'), mute = element<HTMLButtonElement>('mute')
let game: Minigame | undefined, show: Performance | undefined, speaking: Resident | undefined
let trialMarkers: ReturnType<typeof createTrialMarkers> | undefined
let sign = signs[0]
let opening = journey.introSeen ? 6 : 0
let seat: typeof benches[number] | undefined
let dirty = true
let frameCount = 0, windCalls = 0, petals = 0
if (world.windRings) world.windRings.onBeforeRender = () => { windCalls++ }
const held = new Set<string>(), pressed = new Set<string>()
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
const labels = ['青瓦邮便舍', '石垣茶畑', '紫阳花崖', '竹林水车', '幽泉秘湾', '杉并木雾林', '天风大风铃橹', '桧木露天汤', '海湾风铃工坊', '夏滨球场']
let seconds = 0, accumulator = 0, lastFrame = performance.now(), toastTimer = 0
function toast(text: string) {
  const note = element('toast')
  note.textContent = text
  note.classList.add('show')
  clearTimeout(toastTimer)
  toastTimer = window.setTimeout(() => note.classList.remove('show'), Math.max(2200, text.length * 94))
}
const pendingStamps: { id: StampId; count: number }[] = []
const fishing = createAnglingSystem(world.scene, {
  records: journey.gyotaku, trackCue: sound.trackAnglingCue,
  get effectsBus() { return sound.sfxBus },
  onEvent(event) {
    if (event.type === 'cast') {
      clearKeys()
      player.song = player.vx = player.vz = 0
      ;(document.activeElement as HTMLElement | null)?.blur()
    }
    if (event.type === 'catch') {
      const { species, cm, reward } = event.catch
      if (reward) journey.pinecones += reward.pinecones
      const saved = journey.save()
      const prize = reward ? ` · ${reward.title} ＋${reward.pinecones} 松果` : ''
      toast(`和纸鱼拓 · ${species.name} (${cm.toFixed(1)} cm) · 已放流${prize}${saved ? '' : '（仅本次）'}`)
    } else if (event.message && event.type !== 'release') toast(event.message)
  },
})
// The controller validates and copies its input. Share the validated album, including across resets.
journey.gyotaku = fishing.controller.records
const { torso, armL, armR, head, cape, flute, legs } = avatar.rig
const festival = createFestivalExtras({
  journey, scene: world.scene, camera: rig.camera, renderer: renderer.renderer, bindKeys: false,
  renderFrame: () => renderer.draw(world.scene, rig.camera, rig.focus),
  rig: { body: torso, leftWing: armL, rightWing: armR, head, cape, flute, legs, seated: () => !!seat },
  canOpen: () => opening >= 6 && !game && !show && !speaking && !rig.view && !book.open && !menu.open && !fishing.controller.castState,
  onActive() { clearKeys(); element('toast').classList.remove('show') },
  onBurst: burst => sound.firework(player, burst),
  onStamp(id) {
    // A single observation can unlock several stamps in insertion order.
    const count = [...festival.progress.stamps].indexOf(id) + 1
    pendingStamps.push({ id, count })
    sound.cue('stamp')
  },
})
const canOpenModal = () => opening >= 6 && !game && !seat && !show && !speaking && !rig.view &&
  !menu.open && !book.open && !fishing.controller.active && !festival.photo.active && !festival.ema.isOpen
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
  rig.yaw = bench.yaw + [-.67, .38, -.4, -.73][benches.indexOf(bench)]
  rig.pitch = .17
  Object.assign(player, { x: bench.x, z: bench.z, yaw: bench.yaw, y: bench.y + .52, vx: 0, vy: 0, vz: 0 })
}
function stand() {
  if (!seat) return
  Object.assign(player, { x: seat.x, y: seat.y, z: seat.z })
  seat = undefined
  rig.resting = false
  element('hud').inert = false
  clearKeys()
}

// Replacing the player must never restore the previous bench's coordinates.
function leaveForPort() {
  seat = undefined
  rig.resting = false
  element('hud').inert = false
  fishing.controller.cancel()
}

function play(activity: Activity) {
  clearKeys()
  element('toast').classList.remove('show')
  switch (activity) {
    case 'battledore': game = new Rally(player); break
    case 'flightTrial': game = new Flight(player); break
    case 'regatta': game = new RegattaTrial(player, journey.bestRegatta); break
    case 'skyglide': game = new SkyglideTrial(player, journey.bestSkyglide); break
  }
  if (game.kind === 'regatta' || game.kind === 'skyglide') {
    trialMarkers = createTrialMarkers(game)
    world.scene.add(trialMarkers.group)
  }
  rig.preview(null)
  rig.yaw = player.yaw
  rig.pitch = activity === 'flightTrial' || activity === 'skyglide' ? .36 : .15
  rig.update(player, STEP)
  if (game.kind === 'battledore') rig.court()
}
function finishGame() {
  if (!game) return
  if (game.kind === 'battledore') {
    player.vx = player.vz = 0
    clearKeys()
  } else if (game.kind === 'flightTrial') {
    pressed.clear()
    player.handOffGlide()
  } else {
    game.exit()
    trialMarkers?.dispose()
    trialMarkers = undefined
    pressed.clear()
  }
  game = undefined
  rig.preview(null)
  rig.update(player, STEP)
}
function closeConversation() { conversationState.close() }
function converse(name: Resident, choice?: Choice, greeting?: AlmanacConversation) {
  const action = choice?.action
  if (action === 'battledore' || action === 'flightTrial' || action === 'regatta' || action === 'skyglide') { closeConversation(); play(action); return }
  const before = journey.rewards.size + journey.almanac.owned.size
  const result = greeting ?? talk(journey, name, action)
  if (journey.rewards.size + journey.almanac.owned.size > before || action === 'poem') sound.cue('fruit')
  sound.speak(name, result.text)
  speaking = name
  element('speaker').innerHTML = `${name}<small>${neighborsBook[name].role}</small>`
  element('line').textContent = result.text
  const choices = element('choices')
  choices.replaceChildren()
  for (const option of result.choices) {
    const button = document.createElement('button')
    button.textContent = option.label
    button.onclick = () => converse(name, option)
    choices.append(button)
  }
  const leave = document.createElement('button')
  leave.textContent = result.choices.length ? '下回见' : '好呀，再见！'
  leave.onclick = closeConversation
  choices.append(leave)
  if (!conversation.open) {
    if (player.mode === 'walk') player.vx = player.vz = 0
    rig.frameSpeaker(player, residentSites[name])
    clearKeys()
    conversation.showModal()
    conversationState.opened()
  }
  choices.querySelector('button')!.focus()
}
function openBook(card = false) {
  clearKeys()
  sound.cue('paper')
  journal(book, journey, card, { gyotaku: fishing.renderGallery, stamps: festival.journal })
  bookState.opened()
}
function whistle() {
  const awakened = player.playFlute()
  journey.rustle(seconds)
  sound.cue('flute')
  if (awakened) {
    journey.save()
    toast(`风道已唤醒  ·  ${player.awake.size} / 11`)
  }
}
function discovery(event: AlmanacEvent, fromFlute = false) {
  if (event.kind === 'talk') { converse(event.name, undefined, event); return }
  if (event.kind === 'chest' && !fromFlute) whistle()
  sound.cue(event.kind === 'chest' ? 'fruit' : event.kind === 'observe' ? 'ring' : 'paper')
  toast(event.text)
}
function listenForDiscovery() {
  const event = journey.almanac.interact(journey, 'R', world.liveSightings, seconds)
  if (event) discovery(event, true)
}
journey.hooks = { talk: converse, play, discovery, score: (area, mode) => sound.score(area, mode), journal: () => openBook() }
element('journalButton').onclick = () => { if (canOpenModal()) openBook() }
function startShow() {
  if (!journey.canPerform()) return
  clearKeys()
  rig.preview(null)
  const full = journey.hasCopperReed
  player.yaw = Math.atan2(buildings.tower.x - player.x, player.z - buildings.tower.z)
  player.vx = player.vz = 0
  show = { full, time: 0, duration: full ? 15 : 9.6 }
  player.playFlute()
  sound.perform(full)
}
function endShow(mode: 'complete' | 'escape' | 'abort' = 'complete') {
  if (!show) return
  const cancelled = mode === 'abort' || (mode === 'escape' && show.time < 2)
  player.song = 0
  show = undefined
  sound.end()
  clearKeys()
  rig.preview(null)
  rig.update(player, STEP)
  if (cancelled) return
  if (journey.perform()) {
    festival.update(0, daylight.mood, currentObservations())
    openBook(true)
  } else toast('已登顶 · 最高音还缺一枚古铜音簧，去红叶岚岛听听风吧')
}
function toggleMenu() {
  if (game) { finishGame(); return }
  clearKeys()
  if (menu.open) menuState.close()
  else { menu.showModal(); menuState.opened() }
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
  leaveForPort()
  festival.reset()
  pendingStamps.length = 0
  player = journey.newJourney()
  syncMood()
  element('toast').classList.remove('show')
  sound.end(true)
  clearKeys()
  rig.yaw = .67
  rig.pitch = .064
  rig.zoom = 1
  rig.preview(null)
  opening = 0
  sound.opening(0)
  menuState.close()
}
element('return').onclick = () => {
  leaveForPort()
  player = journey.returnToPort()
  rig.yaw = .67
  rig.pitch = .064
  rig.zoom = 1
  rig.preview(null)
  toggleMenu()
}
const groundActions: Candidate[] = [
  ...festival.candidates,
  ...docks.map(dock => ({ site: dock.bell, radius: 2.45, label: '敲铃呼船', start: () => {
    if (player.boat.call(dock)) { sound.callBell(player, dock.bell); toast('邮便小木船已靠泊') }
  } })),
  { get site() { return { x: player.boat.x, z: player.boat.z, y: boatDeck } }, radius: 4.5,
    label: '登上邮便小木船', enabled: () => Math.abs(player.y - boatDeck) <= 2.6, start: () => player.boardBoat() },
  ...benches.map(site => ({ site, radius: 1.65, label: '坐下歇息', enabled: () => player.mode === 'walk', start: () => sit(site) })),
  ...waystones.map(site => ({ site, radius: 3.1, label: '读地藏旁的路笺', start: () => toast(site.text) })),
  { site: buildings.tower, radius: 4.9, get label() { return journey.hasCopperReed ? '奏响四岛共鸣' : '吹响大风铃橹' },
    enabled: () => journey.canPerform(), start: startShow },
  ...signs.map(site => ({ site, radius: 2.8, label: `案内板 · ${site.name}`, start: () => { sign = site; rig.preview('guide', sign.views[0]) } })),
  ...easels.map((site, index) => ({ site, radius: 2.55, label: '写生取景', start: () => rig.preview('sketch', index) })),
  ...windSites.map(site => ({ site, radius: 6, label: site.id.startsWith('flower') ? '吹笛唤醒旋风花' : '吹笛唤醒横风带',
    enabled: () => !player.awake.has(site.id), start: whistle })),
  ...piles.map(site => ({ site, radius: 2.55, label: '吹散落叶', enabled: () => !journey.opened.has(site.id),
    start: whistle })),
]
function interaction(): Interaction {
  if (player.riding) return { label: player.pierLanding ? '跳上栈桥' : '跳入海中' }
  return journey.nearbyEvent(groundActions, world.liveSightings, seconds) ?? { label: '' }
}
function previewKey(code: string) {
  const sketch = rig.view === 'sketch'
  if (code === 'Escape' || code === 'KeyE') rig.preview(null)
  else if (code === 'Space' && sketch) {
    journey.postcards.add(easels[rig.index].name)
    sound.cue('paper')
    const saved = journey.save()
    rig.preview(null)
    toast(saved ? `已记录写生点  ·  ${journey.postcards.size} / 6` : '本次记录未能保存到浏览器')
  } else {
    const direction = Number(['ArrowRight', 'KeyD'].includes(code)) - Number(['ArrowLeft', 'KeyA'].includes(code))
    if (sketch) rig.orbit += direction * Math.PI / 6
    else if (direction) rig.preview('guide', sign.views[(sign.views.indexOf(rig.index) + direction + sign.views.length) % sign.views.length])
  }
}
element('action').onclick = () => {
  if (!fishing.handleKey('KeyE', player, daylight.mood)) pressed.add('KeyE')
}
window.addEventListener('keydown', event => {
  const code = event.code
  if (code === 'Tab') event.preventDefault()
  listen()
  if (festival.ema.isOpen) return
  if (festival.photo.active || code === 'KeyP' && !event.ctrlKey && !event.metaKey && !event.altKey) {
    if (festival.photo.handleKey(code, event.repeat, event.target)) event.preventDefault()
    return
  }
  const exploring = opening >= 6 && !menu.open && !book.open && !speaking && !game && !show && !rig.view
  if (exploring && !seat && fishing.handleKey(code, player, daylight.mood, event.repeat)) {
    event.preventDefault()
    return
  }
  if (fishing.controller.active && !code.startsWith('Arrow') && code !== 'F1') {
    event.preventDefault()
    if (code === 'Escape' && !event.repeat) fishing.controller.cancel()
    return
  }
  if (exploring && code === 'KeyT') {
    if (!event.repeat) selectMood(MOODS[(MOODS.indexOf(daylight.mood) + 1) % MOODS.length])
    return
  }
  if (code === 'F1' || code === 'Escape' || (!menu.open && !speaking && !book.open && code === 'Space')) event.preventDefault()
  if (event.repeat) return
  const moving = ['KeyW', 'KeyA', 'KeyS', 'KeyD'].includes(code)
  if (opening < 6) {
    if (moving || code === 'Space' || code === 'Escape' || code.startsWith('Arrow')) finishOpening()
    if (!moving) return
  }
  if (code === 'F1') { setStyle((renderer.style + 1) % styles.length); return }
  if (book.open) {
    if (code === 'Tab' || code === 'Escape') bookState.close()
    else if (code === 'KeyA' || code === 'KeyD' || code === 'ArrowLeft' || code === 'ArrowRight') {
      const tabs = [...book.querySelectorAll<HTMLButtonElement>('nav button')]
      const page = tabs.findIndex(tab => tab.getAttribute('aria-pressed') === 'true')
      tabs[(page + (code === 'KeyA' || code === 'ArrowLeft' ? -1 : 1) + tabs.length) % tabs.length].click()
      sound.cue('paper')
    }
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
function saveLightPhase() {
  if (daylight.changing) journey.save()
}
window.addEventListener('pagehide', saveLightPhase)
document.addEventListener('visibilitychange', () => {
  clearKeys()
  if (document.hidden) {
    saveLightPhase()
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
  seconds += STEP
  const changing = daylight.changing
  if (!fishing.controller.active || !daylight.auto) daylight.step(STEP)
  if ((changing && !daylight.changing) || (daylight.auto && daylight.mood !== journey.mood)) { syncMood(); journey.save() }
  if (festival.photo.active || festival.ema.isOpen) return
  if (opening < 6) {
    opening += STEP
    if (opening >= 6 - 1e-9) finishOpening()
    else rig.opening(opening)
    return
  }
  if (show) {
    show.time += STEP
    rig.panorama(show.time, show.duration)
    player.song = Math.max(0, 1.6 - show.time % 2.5)
    if (show.time >= show.duration) endShow()
    return
  }
  if (speaking) { rig.portrait(STEP); return }
  if (rig.view) { rig.update(player, STEP); return }
  const input = idle()
  const pan = axis('ArrowRight', 'ArrowLeft'), tilt = axis('ArrowDown', 'ArrowUp')
  if (pan || tilt) rig.rotate(pan * STEP * 2.25, tilt * STEP * 1.42)
  if (fishing.controller.castState) {
    pressed.clear()
    rig.update(player, STEP)
    return
  }
  if (seat) {
    player.song = Math.max(0, player.song - STEP)
    if (pressed.has('KeyR')) {
      whistle()
      listenForDiscovery()
    }
    pressed.clear()
    rig.update(player, STEP)
    return
  }
  input.instantSpin = pressed.has('KeyJ')
  input.forward = axis('KeyW', 'KeyS')
  input.right = axis('KeyD', 'KeyA')
  input.yaw = rig.walkingYaw(player, input.forward, input.right)
  input.run = held.has('ShiftLeft') || held.has('ShiftRight')
  input.jump = held.has('Space')
  input.pressed = pressed.has('Space')
  input.interact = pressed.has('KeyE')
  input.flute = pressed.has('KeyR')
  pressed.clear()
  if (game?.kind === 'battledore') {
    const prize = game.step(STEP, input, journey, () => sound.cue('rally'))
    if (prize) { toast(prize); sound.cue('fruit') }
    rig.court()
    return
  }
  if (game?.kind === 'flightTrial') {
    const settled = game.finished || game.failed
    game.step(STEP, input, journey, () => sound.cue('ring'))
    if (!settled && game.finished) { sound.cue('fruit'); toast('六环穿越 · 水车旁的风柱能送你到云顶了') }
    if (!settled && game.failed) toast('偏离航线 · 按 R 重新试飞')
    rig.update(player, STEP)
    return
  }
  if (game) {
    const restart = input.flute
    const failed = game.failed
    const result = game.step(STEP, { ...input, flute: false, restart }, () => sound.cue('ring'))
    if (game.exited) { finishGame(); return }
    if (restart) {
      rig.preview(null)
      rig.yaw = player.yaw
      element('toast').classList.remove('show')
    }
    if (result) {
      const prize = journey.finishTrial(result)
      sound.cue('fruit')
      toast([result.medal ?? (prize ? '刷新纪录' : '顺风抵达'), prize ? `琥珀松果 × ${prize}` : '八门全过'].join(' · '))
    } else if (game.failed && !failed) toast('错过风环 · R 重飞，E 继续旅行')
    rig.update(player, STEP)
    return
  }
  if (input.flute && journey.canPerform()) { startShow(); return }
  if (input.interact) {
    const action = interaction()
    if (action.start) {
      action.start()
      clearKeys()
      return
    }
    if (!player.riding) input.interact = false
  }
  const awake = player.awake.size, spin = player.spin
  player.step(STEP, input)
  const item = journey.collect()
  if (item) {
    toast(item === 'silver-2' ? '银辉风铃草  ·  攀爬、旋尾与滑翔增强' : `风绒灯果  ·  体力上限 ${player.capacity}`)
    sound.cue('fruit')
  }
  const found = journey.gather(seconds)
  if (found) {
    toast(found === 'pinecone' ? `琥珀松果  × ${journey.pinecones}` : `海硝子  × ${journey.seaGlass}`)
    sound.cue(found)
  }
  if (player.spin > spin) sound.cue('spin')
  if (input.flute) { sound.cue('flute'); journey.rustle(seconds) }
  if (awake !== player.awake.size) {
    const saved = journey.save()
    toast(`风道已唤醒  ·  ${player.awake.size} / 11${saved ? '' : '（仅本次）'}`)
  }
  if (input.flute) listenForDiscovery()
  rig.update(player, STEP)
}

const keys = (list: string[][]) => list.map(([key, hint]) => `<span><kbd>${key}</kbd>${hint}</span>`).join('')
const landHelp = keys([['WASD', '移动'], ['Shift', '奔跑 / 攀爬'], ['空格', '跳跃 · 长按滑翔'], ['J', '空中旋尾'], ['R', '苇笛'], ['T', '天光'], ['P', '摄影'], ['F1', '画风']])
const releaseHelp = keys([['方向键', '环视'], ['Esc', '放流']])
const fishHelp = keys([['F / 空格 / E', '见「！」提竿'], ['方向键', '环视'], ['Esc', '收竿']])
const castHelp = keys([['F', '闲钓']])
const boatHelp = keys([['W / S', '前进 / 倒船'], ['A / D', '转舵'], ['E / 空格', '跳船'], ['F', '停船闲钓'], ['拖动', '环视']])
const airHelp = keys([['W', '俯冲'], ['S', '拉升'], ['A / D', '转向'], ['J', '旋尾跃'], ['松开空格', '收拢披风']])
const rallyHelp = keys([['WASD', '追亮圈'], ['空格 / E / R', '挥拍'], ['Esc', '收拍']])
const flightHelp = keys([['A / D', '转向'], ['W / S', '加速 / 减速'], ['R', '重飞'], ['Esc', '退出']])
const sailHelp = keys([['W / S', '前进 / 倒船'], ['A / D', '转舵'], ['R', '重赛'], ['E / Esc', '退赛']])
const skyHelp = keys([['A / D', '压翼'], ['W / S', '俯冲 / 拉升'], ['R', '重飞'], ['E / Esc', '退赛']])
const feather = (filled: number, wet: boolean) => `<svg viewBox="0 0 36 36" fill-opacity="${wet ? 1 : (.13 + .87 * filled).toFixed(2)}" fill="${wet ? '#71c6ed' : '#ffda59'}"  stroke="#fff9de" stroke-width="1.7" stroke-linejoin="round"><path d="M6 29C1 15 14 4 31 3l-3 11-6 3 4 .4C21 27 15 30 6 29Z"/><path d="M3 34Q11 20 24 10M12 22l1-8m4 4 6-1" fill="none"/></svg>`
let lastMeter = '', lastLabel = '', lastHelp = ''
let previousDraw = 0, lastWarning = ''
function currentObservations() {
  return {
    sailing: player.riding && Math.abs(player.boat.speed) > 1,
    bathingWithCapybara: player.mode === 'walk' && distance(player, buildings.bath) <= 1.38 &&
      Math.abs(player.y - buildings.bath.y) <= 1.1,
    poemCount: journey.almanac.clues.size, fishCount: gyotakuCount(journey.gyotaku),
    almanacCount: journey.almanac.observed.size,
  }
}
function draw() {
  const paused = menu.open || book.open
  const place = region(player)
  const overlay = festival.photo.active || festival.ema.isOpen
  sound.update(player, paused || !!speaking || !!rig.view, seconds, { ...place, minigame: !!game, resting: !!seat, movementFrozen: overlay })
  if (paused && !dirty) return
  dirty = false
  frameCount++
  const dt = seconds - previousDraw
  previousDraw = seconds
  const intro = opening < 6
  fishing.step(dt, player)
  journey.updateScore(place.area)
  avatar.setOutfits(journey.almanac.worn)
  avatar.root.visible = !speaking || distance(player, residentSites[speaking]) > 1.05
  avatar.update(player, seconds, !!seat)
  festival.update(dt, daylight.mood, currentObservations())
  residents(player, seconds, rig.camera, rig.focus, intro, game?.kind === 'battledore' ? game : undefined)
  summer(game, seconds, player)
  trialMarkers?.update(seconds)
  petals = celebration(seconds, journey.fullResonance || !!show?.full, show)
  world.update(player, seconds, rig.camera, rig.focus, journey, !!trialMarkers)
  treasures(journey, seconds)
  windCalls = 0
  renderer.draw(world.scene, rig.camera, rig.focus)
  const note = element('toast')
  note.hidden = overlay || intro || !!show || !!rig.view || !!speaking
  if (!note.hidden && !paused && lastWarning !== journey.saveWarning) {
    lastWarning = journey.saveWarning
    if (lastWarning) toast(lastWarning)
  }
  if (!note.hidden && !paused && !note.classList.contains('show') && pendingStamps.length) {
    const { id, count } = pendingStamps.shift()!
    const seal = STAMP_RALLY_24.find(stamp => stamp.id === id)!
    toast(`御朱印新盖 · 「${seal.title}」 (${count} / 24)${festival.progress.saved ? '' : '（仅本次）'}`)
  }
  element('prologue').hidden = !intro
  element('hud').classList.toggle('resting', !!seat)
  element('bubbles').hidden = overlay || intro || !!seat || !!rig.view || !!show || !!speaking || (!!game && game.kind !== 'battledore')
  element('frame').hidden = !rig.view && !show
  element('hud').hidden = overlay || intro || !!rig.view || !!show || !!speaking
  if (seat) { element('action').hidden = true; lastLabel = '' }
  if (intro || seat || overlay) return
  if (show) {
    element('caption').textContent = show.full ? '四岛共鸣 · 夏云寄声大合奏' : '天风神乐台 · 云顶初奏'
    element('direction').textContent = show.full ? show.time < 1.45 ? '把刻纹古铜音簧，轻轻嵌回原处。' : '风越过四座岛屿，捎来大家的回音。' : '最高处还空着一枚古铜音簧。也许，东南的海风知道它在哪里。'
    element('frameHelp').innerHTML = keys([['Esc', show.time < 2 ? '取消演奏' : '结束演奏']])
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
    score.innerHTML = `竹溪御风　<strong>${game.passed}</strong> / 6　${game.elapsed.toFixed(2)} 秒<small>${status}</small>`
  } else if (game) {
    const sail = game.kind === 'regatta'
    const cue = game.direction === '直行' ? '顺风直行' : game.steering < 0 ?
      sail ? '← 左舵' : '← 向左压翼' : sail ? '右舵 →' : '向右压翼 →'
    const status = game.finished ? (game.record ? '新纪录！' : '完赛！') + ' · E 继续旅行' :
      game.failed ? '偏离航线 · R 重飞 / E 继续旅行' : cue
    const best = game.best ? game.best.toFixed(2) + ' 秒' : '—'
    score.innerHTML = `<span>${game.title}</span>　<strong>${game.passed}</strong> / ${game.gates.length}　${game.elapsed.toFixed(2)} 秒<small>最佳 ${best}　·　${status}</small>`
  }
  element('island').textContent = place.island
  element('area').textContent = place.area
  element('height').textContent = `海拔 ${Math.round(player.y)} m`
  element('needle').style.transform = `rotate(${-rig.yaw}rad)`
  element('north').style.transform = `translate(-50%, -50%) rotate(${-rig.yaw}rad) translateY(-33px) rotate(${rig.yaw}rad)`
  const angling = fishing.controller.phase !== 'idle'
  const label = angling ? fishing.controller.phase === 'biting' ? '提竿！' : '' : game ? '' : interaction().label
  if (lastLabel !== label) {
    element('action').hidden = !label
    element('action').innerHTML = `<kbd>E</kbd>${label}`
    lastLabel = label
  }
  const help = fishing.controller.phase === 'catch' ? releaseHelp : angling ? fishHelp : game ? game.kind === 'flightTrial' ? flightHelp : game.kind === 'regatta' ? sailHelp : game.kind === 'skyglide' ? skyHelp : rallyHelp : player.riding ? boatHelp : player.mode === 'glide' ? airHelp :
    findCastTarget(player, daylight.mood) ? castHelp + landHelp : landHelp
  if (lastHelp !== help) { element('controls').innerHTML = help; lastHelp = help }
  const meter = Array.from({ length: player.capacity }, (_, index) => feather(clamp(player.fluff - index, 0, 1), index >= player.available)).join('') +
    (player.dew > 0 ? `<span>凝露 ${Math.round(player.dew / player.capacity * 100)}%</span>` : '')
  if (meter !== lastMeter) { element('meter').innerHTML = meter; lastMeter = meter }
}

function advance(ms: number) {
  if (!Number.isFinite(ms) || ms < 0) return
  if (menu.open || book.open) { draw(); return }
  accumulator += ms / 1000
  while (accumulator + 1e-10 >= STEP) { simulate(); accumulator -= STEP }
  draw()
}
window.render_game_to_text = () => JSON.stringify({
  opening, rest: seat?.name ?? null, frames: frameCount, replies: replies(journey).map(note => note.name),
  coordinates: '米；+x 东，+z 南，+y 向上；海平面 0，边界 ±230', ...region(player),
  player: { x: player.x, y: player.y, z: player.z, yaw: player.yaw, mode: player.mode, vy: player.vy, spin: player.spin },
  riding: player.riding, boat: { x: player.boat.x, z: player.boat.z, yaw: player.boat.yaw, speed: player.boat.speed },
  fluff: player.fluff, capacity: player.capacity, dew: player.dew, silver: player.silver, awake: [...player.awake],
  daylight: { mood: daylight.mood, auto: daylight.auto, lanternGlow: daylight.state.lanternGlow },
  fishing: { phase: fishing.controller.phase, count: gyotakuCount(journey.gyotaku), target: fishing.controller.castState?.target,
    catch: fishing.controller.castState?.caught?.species.name },
  festival: { stamps: festival.progress.stamps.size, read: festival.progress.read.size, wish: festival.progress.wish ?? null,
    emaOpen: festival.ema.isOpen, fireworks: festival.fireworks.active, bursting: festival.fireworks.bursting,
    petals, fireworksInView: festival.fireworks.visibleFrom(rig.camera),
    particles: festival.fireworks.particles.count, photo: { ...festival.photo.state }, saved: festival.progress.saved },
  style: styles[renderer.style], journal: { sketches: [...journey.postcards], rewards: [...journey.rewards] },
  pinecones: journey.pinecones, seaGlass: journey.seaGlass, mailDelivered: journey.mailDelivered.size, deliveredTo: [...journey.mailDelivered],
  hasCopperReed: journey.hasCopperReed, summitPlayed: journey.summitPlayed, fullResonance: journey.fullResonance,
  almanac: journey.almanac, medals: [...journey.medals],
  records: { rally: journey.bestRally, flight: journey.bestFlight, regatta: journey.bestRegatta, skyglide: journey.bestSkyglide },
  met: [...journey.met, ...journey.almanac.met], wearingHat: journey.wearingHat, saved: journey.saved, journalOpen: book.open,
  nearbyNPCs: residentNames.filter(name => near(player, residentSites[name], 2.3)), nearbySigns: signs.filter(site => near(player, site, 2.8)),
  dialogue: speaking ? { name: speaking, line: element('line').textContent, choices: [...element('choices').children].map(button => button.textContent) } : null,
  minigame: !game ? null : game.kind === 'battledore' ? { kind: game.kind, rally: game.count, best: journey.bestRally, incoming: game.incoming, target: game.target, ball: game.ball, canSwing: game.canHit(player) }
    : game.kind !== 'flightTrial' ? { kind: game.kind, title: game.title, elapsed: game.elapsed, best: game.best, record: game.record,
      passed: game.passed, total: game.gates.length, target: game.target, failed: game.failed, finished: game.finished,
      direction: game.direction, steering: game.steering, hud: element('score').textContent }
    : { kind: game.kind, elapsed: game.elapsed, best: journey.bestFlight, passed: game.passed, total: rings.length, target: game.target, failed: game.failed, finished: game.finished },
  performance: show ?? null, render: { ...renderer.metrics, windInstances: world.windRings?.count, windCalls },
  audio: { state: sound.state, theme: sound.musicTheme, arranged: sound.arrangedTheme, notes: sound.musicNotes, scheduled: sound.scheduled,
    ensembleVoices: sound.ensembleVoices, volume: journey.volume, muted: journey.muted },
  camera: { eye: rig.camera.position, focus: rig.focus, view: festival.photo.active ? 'photo' : opening < 6 ? 'opening' : seat ? 'rest' : show ? 'panorama' : speaking ? 'portrait' : game?.kind === 'battledore' ? 'court' : rig.view ?? 'follow', index: rig.index, yaw: rig.yaw },
  paused: menu.open || book.open || !!speaking || festival.photo.active || festival.ema.isOpen,
  action: festival.photo.active || festival.ema.isOpen || fishing.controller.castState || opening < 6 || seat || game || show || speaking || rig.view || menu.open || book.open ? '' : interaction().label, seconds,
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
