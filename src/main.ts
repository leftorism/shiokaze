import './style.css'
import { computeRenderPose } from './player/renderPose'
import { WorldTutorialController } from './ui/worldTutorial'
import { WORLD_VERSION_V3, WORLD_LIMIT, type ComfortCameraSettings } from './game/v30Contracts'
import { joint, loadModels } from './render/models'
import { bindDialog } from './ui/dialogs'
import { PixelRenderer, buildFramePerfSnapshot, setCameraOccluderEnabled, styles } from './render/pixelRenderer'
import { buildWorld } from './world/worldBuilder'
import { benches, bridgeDeck, bridges, buildings, clamp, creekWaterAt, distance, docks, easels, flowers, ground, inWarmth, islandAt, islandStops, lookout, mirrorStone, onPier,
  onFishingPlatform, reefDeck, region, road, signs as worldSigns, skiffDeck, smooth, spawn, standingRoof, homewardRings, terrainHeight, terrainNormalY, walkingSurface, waterfallTiers, waterSurfaceAt, waystones, windSites } from './world/archipelagoV2'
import { daylight, MOODS, type DaylightMood } from './world/daylightMoods'
import { HOLD, idle, lotusSiteAt, near, PlayerPhysics, STEP } from './player/playerPhysics'
import { sugarGliderAvatar } from './player/sugarGliderAvatar'
import { CameraRig } from './player/cameraRig'
import { boatDeck } from './player/boatController'
import { Expedition, finds, neighbors, talkableNames, type Activity, type Candidate, type Interaction } from './game/expedition'
import { CAMERA_MODE_LABELS, LOTUS_BOUNCE_SITES, NATURAL_LAWS, SOUND_POSTCARDS, type CameraMode, type GazeTarget } from './game/v25Contracts'
import { type PhotoAvatarPose } from './game/v26Contracts'
import { innkeeperNote, neighborsBook, replies, talk, type Choice } from './game/dialogue'
import { Flight, Rally, Regatta, Skyglide, regattaBuoys, rings, skyglideRings, type Minigame } from './game/activities'
import { ANGLING_TIMING, createAnglingSystem, gyotakuCount } from './game/anglingAndGyotaku'
import { ringCorridorChime, ringIslandNotes } from './audio/ghibliComposer'
import { Soundscape, type FootSurface } from './audio/soundscape'
import { activityHint, journal, journalPages, resetTravelHud, updateTravelHud } from './ui/journal'
import { StaminaWheel } from './ui/staminaWheel'
import { GamepadPoller } from './input/gamepadAndPointer'
import { createPhotoCamera, journeyPhotoCallbacks } from './ui/photoCamera'
import { islanders, residentNames, type Resident } from './entities/npcs'
import { summerGames } from './entities/summer'
import { festival as createCelebration, homewardLight, type Performance } from './entities/festival'

declare global {
  interface Window {
    render_game_to_text: () => string
    advanceTime: (ms: number) => void
  }
}

const MOOD_NAMES = { day: '晴昼流云', sunset: '暮霞鎏金', night: '星宵雪灯', dawn: '朝雾初樱' } as const
const signs = worldSigns.map(site => {
  if (site === worldSigns[0]) return { ...site, name: '汐见夏港 · 潮音邮便舍',
    text: '夏港收寄六洲来信。拍青瓦归檐，请从栈桥尽头回望。找松伯，过西边的紫藤长桥回春洲。' }
  if (site.name === '春渠栈桥') return { ...site, name: '春洲初航港 · 春渠栈桥',
    text: '松伯在春渠栈桥旁等你。往东过断桥，跟着纸雀去找母樱树洞。' }
  return site
})
const element = <Tag extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as Tag
const canvas = element<HTMLCanvasElement>('game'), menu = element<HTMLDialogElement>('menu')
await loadModels(undefined, (done, total) => {
  const label = document.getElementById('loadingText'), bar = document.getElementById('loadingBar')
  if (label) label.textContent = `正在展开海图… (${done} / ${total})`
  if (bar) bar.style.width = `${Math.round(done / total * 100)}%`
}).catch(error => {
  element('loading').textContent = '海图未能展开。请检查模型文件，刷新页面再试。'
  throw error
})
let renderer: PixelRenderer
try {
  renderer = new PixelRenderer(canvas)
} catch (error) {
  element('loading').textContent = '当前浏览器或显卡环境未开启 WebGL 2，请开启硬件加速或更换桌面浏览器再试。'
  throw error
}
const sound = new Soundscape({ buildings, bridges, docks, lookout, road, walkingSurface, waterfallTiers })
const world = buildWorld({ onOarDip: sound.onOarDip }), rig = new CameraRig()
const staminaWheel = new StaminaWheel()
const gamepad = new GamepadPoller()
let player = new PlayerPhysics()
const journey = new Expedition(player, daylight)
rig.yaw = player.yaw
rig.mode = journey.cameraMode
rig.renderFrameDriven = true
function leaveLessons() {
  if (journey.onboarding === 'free_roam') return
  journey.onboarding = 'free_roam'
  journey.save()
}
const worldTutorial = new WorldTutorialController(element('hud'), {
  runId: () => journey.runId,
  canSave: () => !journey.readOnly && !journey.corrupt,
  onComplete: leaveLessons,
  onDismiss: leaveLessons,
  onSonar: (dx, dz, yaw, midi) => sound.playSecretSonarEcho(dx, dz, yaw, midi),
})
let flutePlayed = false
let lastRenderDt = STEP
const residents = islanders(world.scene, journey)

function wadingWaterY(): number | undefined {
  const { x, y, z } = player
  if (distance(player, buildings.bath) < 1.315) return buildings.bath.y + .25
  const stillWater = waterSurfaceAt(x, z)
  const creekWater = bridgeDeck(x, z) === undefined ? creekWaterAt(x, z) : undefined
  if (creekWater !== undefined && (stillWater === undefined || creekWater > stillWater)) {
    return creekWater > y && creekWater - y < .54 ? creekWater : undefined
  }
  if ((stillWater ?? -Infinity) > y - .14) return stillWater
}
function detectFootSurface(): FootSurface {
  const { x, y, z, mode } = player
  if (mode === 'swim' || distance(player, buildings.bath) < 1.315) return 'water'
  if (mode === 'climb') return 'rock'
  if (mirrorStone(x, z) !== undefined && wadingWaterY() !== undefined) return 'water'
  if (skiffDeck(x, z) !== undefined || reefDeck(x, z) !== undefined || onFishingPlatform(x, z) ||
      player.riding || docks.some(d => onPier(d, x, z)) || bridgeDeck(x, z) !== undefined ||
      (Math.abs(x - lookout.x) <= lookout.width / 2 && Math.abs(z - lookout.z) <= lookout.depth / 2)) return 'wood'
  if (wadingWaterY() !== undefined) return 'water'
  if (islandAt(x, z) === 'winter' && y <= terrainHeight(x, z) + .1) return 'snow'
  if (road(x, z).stairs || y > ground(x, z) + .1) return 'stone'
  if (terrainNormalY(x, z) < .73) return 'rock'
  return y <= 2.4 ? 'sand' : 'grass'
}
const avatar = sugarGliderAvatar(world.scene, {
  onFootstep: (side, speed) => {
    const surface = detectFootSurface()
    sound.stepFoot(surface, side, speed)
    if (surface === 'water' && (player.mode === 'walk' || player.mode === 'swim')) {
      const water = wadingWaterY() ?? (player.mode === 'swim' ? player.waterY : player.y)
      world.emitMotionCue({
        kind: 'land_soft', surface: 'water',
        intensity: clamp(speed / 12, .18, .46),
        x: player.x, y: water, z: player.z,
      })
    } else if (surface === 'sand' && player.mode === 'walk') {
      world.emitMotionCue({
        kind: 'land_soft', surface: 'sand',
        intensity: clamp(speed / 16, .14, .46),
        x: player.x, y: player.y, z: player.z,
      })
    }
  },
})
world.useFootstepContacts()
const summer = summerGames(world.scene, avatar.toolSocket, world.factory), celebration = createCelebration(world.scene)
const homewardBeacons = homewardRings.map((_, i) => world.scene.getObjectByName('HomewardRing' + (i + 1)))
let nextHomewardIndex = 0, approachUntil = -1
const book = element<HTMLDialogElement>('journal'), conversation = element<HTMLDialogElement>('conversation')
const volume = element<HTMLInputElement>('volume'), mute = element<HTMLButtonElement>('mute')
const musicSlider = document.getElementById('musicVolume') as HTMLInputElement | null
const ambientSlider = document.getElementById('ambientVolume') as HTMLInputElement | null
const sfxSlider = document.getElementById('sfxVolume') as HTMLInputElement | null
let game: Minigame | undefined, show: Performance | undefined, speaking: Resident | undefined
let sign = signs[0]
journey.introSeen = true
let seat: typeof benches[number] | undefined
let teaStep: { x: number; z: number; start: number } | undefined
let dirty = true
let frameCount = 0, windCalls = 0, petals = 0
if (world.windRings) world.windRings.onBeforeRender = () => { windCalls++ }
const held = new Set<string>(), pressed = new Set<string>()
const shiftHeld = () => held.has('ShiftLeft') || held.has('ShiftRight')
const axis = (plus: string, minus: string) => Number(held.has(plus)) - Number(held.has(minus))
const clearKeys = () => { held.clear(); pressed.clear(); player.cancelInput() }
let openLettersAfterTalk = false
const conversationState = bindDialog(conversation, () => {
  speaking = undefined
  clearKeys()
  rig.preview(null)
  if (openLettersAfterTalk) {
    openLettersAfterTalk = false
    celebrateReturn()
  }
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
const labels = ['汐见夏港邮便舍', '石垣茶畑', '紫阳花崖', '合掌水车', '幽泉秘湾', '杉并木雾林', '四时天风圣殿', '桧木露天汤', '海湾风铃工坊', '夏滨球场']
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
    if (event.type === 'bite') gamepad.rumble(.24, .38, 85)
    if (event.type === 'catch') {
      gamepad.rumble(.34, .52, 115)
      const hung = journey.recordFishing(fishing.controller.records)
      toast(hung ? '和纸鱼拓满三景 · 波波在渔舍旁挂起了鱼拓风帘，赠你四时风绒露' : event.message)
      if (hung) sound.cue('fruit')
    } else if (event.message && event.type !== 'release' && event.type !== 'cast') toast(event.message)
  },
})
// The controller validates and copies the album. New journeys clear it in place.
journey.gyotaku = fishing.controller.records
let photoPose: PhotoAvatarPose = 'normal'
let listenPoseUntil = 0
const photo = createPhotoCamera({
  ...journeyPhotoCallbacks(journey, world.liveSightings),
  onPoseChange: pose => { photoPose = pose; dirty = true },
  getCanvas: () => canvas,
  getStyleName: () => styles[renderer.style].name,
  cycleStyle: () => { setStyle((renderer.style + 1) % styles.length); return styles[renderer.style].name },
  getMeta: () => ({ ...region(player), moodLabel: `${MOOD_NAMES[daylight.mood]} · ${styles[renderer.style].medium}` }),
})
const canPhotoAction = () => !game && !show && !speaking && !rig.view &&
  !book.open && !fishing.controller.active && !photo.active
const canExploreAction = () => canPhotoAction() && !seat
const canOpenModal = () => canExploreAction() && !menu.open
function openPhoto() {
  if (!canPhotoAction()) return
  if (menu.open) menuState.close()
  clearKeys()
  sound.cue('paper')
  photo.open(rig.camera)
  dirty = true
}
function syncMood() {
  journey.mood = daylight.mood
  journey.autoDaylight = daylight.auto
  element('moods').querySelectorAll('button').forEach(button =>
    button.setAttribute('aria-pressed', String(button.dataset.mood === (daylight.auto ? 'auto' : daylight.mood))))
}
function selectMood(mood: DaylightMood | 'auto') {
  if (mood === 'auto') daylight.setAuto(true)
  else daylight.setMood(mood)
  if (menu.open && !daylight.auto) {
    for (let i = 0; i < 40 && daylight.changing; i++) daylight.step(.1)
  }
  dirty = true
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
  if (!menu.open && !photo.active) toast(`${styles[index].name}  ·  ${styles[index].medium}`)
}
for (const [index, style] of styles.entries()) {
  const button = document.createElement('button')
  button.innerHTML = `<span>${style.name}</span><b>${style.medium}</b>`
  button.setAttribute('aria-pressed', String(!index))
  button.onclick = () => setStyle(index)
  element('styles').append(button)
}
function setCameraMode(mode: CameraMode) {
  rig.mode = journey.cameraMode = mode
  journey.save()
  document.getElementById('cameraModes')?.querySelectorAll('button').forEach(button =>
    button.setAttribute('aria-pressed', String(button.dataset.cam === mode)))
  if (!menu.open) toast('镜头模式 · ' + CAMERA_MODE_LABELS[mode])
}
const cameraModesHost = document.getElementById('cameraModes')
if (cameraModesHost) {
  for (const mode of Object.keys(CAMERA_MODE_LABELS) as CameraMode[]) {
    const button = document.createElement('button')
    button.dataset.cam = mode
    button.textContent = CAMERA_MODE_LABELS[mode]
    button.setAttribute('aria-pressed', String(mode === journey.cameraMode))
    button.onclick = () => setCameraMode(mode)
    cameraModesHost.append(button)
  }
}
function syncComfort(patch?: Partial<ComfortCameraSettings>) {
  if (patch) journey.comfortSettings = { ...journey.comfortSettings, ...patch }
  rig.setComfortSettings(journey.comfortSettings)
  const { antiVimsEnabled, baseFov, centerAnchorDot } = journey.comfortSettings
  worldTutorial.setCenterAnchorVisible(centerAnchorDot)
  for (const button of element('antiVimsButtons').querySelectorAll('button'))
    button.setAttribute('aria-pressed', String(antiVimsEnabled === (button.value === 'on')))
  for (const button of element('fovButtons').querySelectorAll('button'))
    button.setAttribute('aria-pressed', String(baseFov === Number(button.value)))
  const dot = element('centerAnchorToggle')
  dot.textContent = '屏幕中心稳像点：' + (centerAnchorDot ? '开' : '关')
  dot.setAttribute('aria-pressed', String(centerAnchorDot))
  dirty = true
  if (patch) journey.save()
}
for (const button of element('antiVimsButtons').querySelectorAll('button'))
  button.onclick = () => syncComfort({ antiVimsEnabled: button.value === 'on' })
for (const button of element('fovButtons').querySelectorAll('button'))
  button.onclick = () => syncComfort({ baseFov: Number(button.value) as ComfortCameraSettings['baseFov'] })
element('centerAnchorToggle').onclick = () => syncComfort({ centerAnchorDot: !journey.comfortSettings.centerAnchorDot })
syncComfort()
function mixer() {
  volume.value = String(Math.round(journey.volume * 100))
  if (musicSlider) musicSlider.value = String(Math.round(journey.musicVolume * 100))
  if (ambientSlider) ambientSlider.value = String(Math.round(journey.ambientVolume * 100))
  if (sfxSlider) sfxSlider.value = String(Math.round(journey.sfxVolume * 100))
  mute.textContent = journey.muted ? '取消静音' : '静音'
  mute.setAttribute('aria-pressed', String(journey.muted))
  sound.adjust(journey)
}
mixer()
if (journey.style) setStyle(journey.style)
volume.oninput = () => { journey.volume = Number(volume.value) / 100; mixer() }
volume.onchange = () => journey.save()
for (const [slider, key] of [[musicSlider, 'musicVolume'], [ambientSlider, 'ambientVolume'], [sfxSlider, 'sfxVolume']] as const) {
  if (!slider) continue
  slider.oninput = () => { journey[key] = Number(slider.value) / 100; mixer() }
  slider.onchange = () => journey.save()
}
mute.onclick = () => { journey.muted = !journey.muted; mixer(); journey.save() }
document.getElementById('photoButton')?.addEventListener('click', openPhoto)
document.getElementById('hudPhotoButton')?.addEventListener('click', () => { if (canPhotoAction() && !menu.open) openPhoto() })
function listen() {
  sound.unlock(journey)
}
window.addEventListener('pointerdown', listen, true)
function sit(bench: typeof benches[number]) {
  clearKeys()
  seat = bench
  rig.resting = true
  element('hud').inert = true
  ;(document.activeElement as HTMLElement | null)?.blur()
  rig.yaw = bench.yaw + ([-.67, .38, -.4, -.73, .42, -.38, .5, .22, -.25][benches.indexOf(bench)] ?? 0)
  rig.pitch = .17
  Object.assign(player, { x: bench.x, z: bench.z, yaw: bench.yaw, y: bench.y + .52, vx: 0, vy: 0, vz: 0 })
  player.snapPrevPose()
}
function stand() {
  if (!seat) return
  const x = seat.x + Math.sin(seat.yaw) * .8, z = seat.z - Math.cos(seat.yaw) * .8
  Object.assign(player, { x, y: ground(x, z, seat.y), z })
  player.snapPrevPose()
  seat = undefined
  rig.resting = false
  element('hud').inert = false
  clearKeys()
}

// Replacing the player must never restore the previous bench's coordinates.
function leaveForPort() {
  guidingUntil = approachUntil = -1
  portSteps = 0
  if (show) {
    show = undefined
    sound.end()
  }
  if (game) game = undefined
  staminaWheel.reset()
  avatar.reset()
  photo.close()
  summer.resetHomeward()
  nextHomewardIndex = 0
  teaStep = undefined
  flutePlayed = false
  accumulator = 0
  seat = undefined
  rig.resting = false
  rig.nearbySpeaker = null
  rig.fishingActive = false
  element('hud').inert = false
  fishing.controller.cancel()
}

function play(activity: Activity) {
  clearKeys()
  element('toast').classList.remove('show')
  game = activity === 'flightTrial' ? new Flight(player)
    : activity === 'skyglide' ? new Skyglide(player)
    : activity === 'regatta' ? new Regatta(player)
    : new Rally(player)
  player.snapPrevPose()
  journey.syncBoat()
  rig.preview(null)
  rig.yaw = player.yaw
  rig.pitch = activity === 'flightTrial' || activity === 'skyglide' ? .36 : activity === 'regatta' ? .18 : .15
  if (game.kind === 'battledore') rig.court()
}
function finishGame(returnToPier = false) {
  if (!game) return
  if (game.kind === 'battledore') {
    player.vx = player.vz = 0
    clearKeys()
  } else if (game.kind === 'regatta') {
    clearKeys()
    if (returnToPier) {
      game.returnToPier(player)
      rig.yaw = player.yaw
      rig.pitch = .12
      journey.save()
      toast('已返抵春洲初航港 · 赛牌就在栈桥入口')
    }
    journey.syncBoat()
  } else {
    pressed.clear()
    player.handOffGlide()
  }
  game = undefined
  rig.preview(null)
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
  const pending = name === '松伯' && journey.summitChimeHung && !journey.quests.homecoming
  const result = talk(journey, name, action ?? 'chat')
  if (pending && journey.quests.homecoming) openLettersAfterTalk = true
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
  journal(book, journey, { showLetters: letters, onPlayVoice: spec => sound.playSoundPostcard(spec) })
  bookState.opened()
}
function announceNewLaw(previousCount: number) {
  if (journey.discoveredLaws.size <= previousCount) return false
  const latest = [...journey.discoveredLaws].at(-1)
  const spec = NATURAL_LAWS.find(item => item.id === latest)
  if (!spec) return false
  sound.cue('ring')
  toast(`领悟海岛自然法则 · 「${spec.title}」`)
  return true
}
let guidingUntil = -1, guideLabel = ''
function guideWind() {
  const target = journey.resolveGuidingTarget()
  guideLabel = target.label
  // The ribbon itself lasts 3.2 s. Keep listening through the walk to a
  // spring and the next crossing, emitting again only when the action changes.
  guidingUntil = seconds + (target.y >= 205 && player.y >= 195 ? 24 : 3.2)
  world.triggerGuidingWind?.(player, target, seconds)
  return target
}
function whistle() {
  const prevLaws = journey.discoveredLaws.size
  const prevRewards = journey.rewards.size
  const recorded = journey.listenVoice(player)
  if (recorded) {
    listenPoseUntil = seconds + 1.35
    sound.playSoundPostcard(recorded)
    world.triggerSoundRipple?.(player, 0xffe69b)
  }
  const awakened = player.playFlute(true)
  if (journey.updateMirrorEcho(0, true)) return
  flutePlayed = true
  sound.cue('flute')
  world.triggerSoundRipple?.(player, 0xb8fff0)
  if (awakened) journey.save()
  const target = guideWind()
  const newScarf = journey.rewards.size > prevRewards && journey.rewards.has('scarf')
  if (newScarf) sound.cue('fruit')
  const newLawSpec = journey.discoveredLaws.size > prevLaws
    ? NATURAL_LAWS.find(item => item.id === [...journey.discoveredLaws].at(-1))
    : undefined
  if (newLawSpec) sound.cue('ring')
  const extras: string[] = []
  if (newScarf) extras.push('满四景获赠绀青风语领巾！')
  if (newLawSpec) extras.push(`领悟「${newLawSpec.title}」`)
  if (recorded && awakened) extras.push('唤醒附近风道')
  const suffix = extras.length ? ' · ' + extras.join(' · ') : ''
  if (recorded) {
    toast(`已收录旬音 · 《${recorded.title}》 (${journey.recordedVoices.size} / ${SOUND_POSTCARDS.length})${suffix}`)
  } else if (awakened) {
    toast(`风道与山荷叶已唤醒  ·  ${player.awake.size} / ${windSites.length + LOTUS_BOUNCE_SITES.length}${suffix}`)
  } else if (extras.length) {
    toast(extras.join('  ·  '))
  } else {
    toast(`引路风吹往  ·  ${target.label}`)
  }
}
journey.hooks = {
  talk: converse, play, score: (area, mode) => sound.score(area, mode), journal: () => openBook(),
  summit: startShow, flute: whistle,
  landingHint: () => toast('松开空格收翼，或按 Shift 俯冲落庭'),
  mirrorEcho: (spot, complete) => {
    world.triggerSoundRipple?.({ x: spot.x, z: spot.z, y: player.y }, 0xffe5a0)
    sound.mirrorEcho(spot.midiNote)
    toast(spot.whisper + (complete ? '　《镜海余波 · 潮汐回音笺》已收入手账书信。' : ''))
  },
  island: (id, text, notes) => {
    if (text) toast(text)
    if (id === 'bottle') sound.cue('paper')
    if (id === 'chimes') world.ringGallery(seconds)
    if (notes.length) ringIslandNotes(sound.sfxBus, notes)
  },
  corridorChime: (index, isEcho) => {
    if (!isEcho && !player.vx && !player.vz) return
    world.ringGallery(seconds, index)
    const chimeX = islandStops.chimes.x + (index - 2) * 1.44
    const rel = Math.atan2(chimeX - player.x, player.z - islandStops.chimes.z) - rig.yaw
    const rawPan = Math.sin(rel) * .78
    const pan = isEcho && Math.abs(rawPan) < .14 ? (player.x >= islandStops.chimes.x ? -.26 : .26) : rawPan
    ringCorridorChime(sound.sfxBus, index, isEcho, undefined, pan)
    gamepad.rumble(isEcho ? .07 : .13, 0, 26)
  },
  bell: () => {
    sound.callBell(player, buildings.shrine)
    toast('岚山晚钟回荡 · 璃音在工坊与汐见夏港挂起了海蓝风铃，赠你四时风绒露')
  },
}
element('journalButton').onclick = () => { if (canOpenModal()) openBook() }
function startShow() {
  if (!journey.canPerform()) return
  clearKeys()
  rig.preview(null)
  summer.resetHomeward()
  nextHomewardIndex = 0
  player.yaw = Math.atan2(buildings.tower.x - player.x, player.z - buildings.tower.z)
  player.snapPrevPose()
  player.song = player.vx = player.vy = player.vz = 0
  show = {
    full: true, voices: journey.ensembleVoices,
    recordedCount: journey.recordedVoices.size,
    recordedVoices: new Set(journey.recordedVoices),
    time: 0, duration: 13.5,
  }
  if (journey.recordedVoices.size) sound.perform(true, journey.ensembleVoices, journey.recordedVoices)
  else sound.perform(true, journey.ensembleVoices)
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
    player.snapPrevPose()
    rig.pitch = .28
    summer.resetHomeward()
    nextHomewardIndex = 0
    if (journey.perform()) {
      returning = true
      toast('主风铃已在云海唱响 · 顺着海湾金色的风铃光标盘旋滑翔（或按住 Shift 俯冲降高），飞回春洲初航港，在栈桥落脚吧！')
    }
  }
  rig.preview(null)
}
// An arrival from outside can settle on landing. A restored or teleported
// player already in port must walk a few steps or speak with Songbo.
const springPier = docks.find(dock => dock.id === 'spring')!
let returning = !journey.nearSpringPort, portSteps = 0
function checkHomecoming(walking: boolean) {
  if (!journey.summitChimeHung || journey.quests.homecoming) return
  if (!journey.nearSpringPort) { returning = true; return }
  if (!returning) {
    if (!player.settled || !walking ||
        !(distance(player, neighbors.松伯) < 12 || onPier(springPier, player.x, player.z))) return
    portSteps += Math.hypot(player.x - player.prevX, player.z - player.prevZ)
    if (portSteps < 1.2) return
  }
  const landing = player.riding && player.pierLanding
  if (landing && onPier(springPier, landing.x, landing.z)) {
    player.lastSafePosition = { ...landing, y: springPier.bell.y }
  } else {
    const onDeck = onPier(springPier, player.x, player.z) && Math.abs(player.y - springPier.bell.y) < .35
    const home = distance(player, spawn) < 36 && terrainNormalY(player.x, player.z) > .73
    if (!player.settled || !(onDeck || home)) return
    player.lastSafePosition = { x: player.x, y: player.y, z: player.z }
  }
  journey.quests.homecoming = true
  journey.save()
  celebrateReturn()
}
function celebrateReturn() {
  returning = false
  portSteps = 0
  toast('欢迎回到春洲初航港，禾风！松伯点亮了门灯，大家的信都在手账里。')
  openBook(true)
}
function toggleMenu() {
  if (game) { finishGame(); return }
  clearKeys()
  if (menu.open) menuState.close()
  else {
    element<HTMLButtonElement>('newJourney').disabled = journey.readOnly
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
  journey.introSeen = true
  worldTutorial.reset()
  resetTravelHud()
  menuState.close()
  sound.update(player, false, seconds, { menu: false })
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
  { site: { ...buildings.inn, z: buildings.inn.z + 4 }, radius: 3, label: '读夏港旅舍老板的留言',
    enabled: () => player.mode === 'walk' && journey.quests.momoBrave && journey.postcards.size > 0,
    start: () => { sound.cue('paper'); toast(innkeeperNote(journey)) } },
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
  ...LOTUS_BOUNCE_SITES.map(site => ({ site: lotusSiteAt(site), radius: 6, tool: 'reedFlute' as const,
    label: `吹笛唤醒${site.label}`,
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
  if (photo.active) return
  const code = event.code
  listen()
  const exploring = !menu.open && !book.open && !speaking && !game && !show && !rig.view
  if (code === 'Tab') {
    if (menu.open || conversation.open) return
    if (book.open || (exploring && !seat && !fishing.controller.active)) event.preventDefault()
    else return
  }
  const mirrorFlute = code === 'KeyF' && !fishing.controller.active && player.mode === 'walk' &&
    mirrorStone(player.x, player.z) !== undefined
  if (exploring && !seat && !mirrorFlute && journey.tools.fishingRod && fishing.handleKey(code, player, daylight.mood, event.repeat)) {
    event.preventDefault()
    return
  }
  if (fishing.controller.active && !code.startsWith('Arrow') && code !== 'F1' && code !== 'KeyR') {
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
  if (exploring && !fishing.controller.active && code === 'KeyP') {
    event.preventDefault()
    openPhoto()
    return
  }
  if (exploring && code === 'KeyC') {
    rig.recenter(player)
    return
  }
  const moving = ['KeyW', 'KeyA', 'KeyS', 'KeyD'].includes(code)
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
  if (seat && !code.startsWith('Arrow') && code !== 'KeyR' && code !== 'KeyF') return
  if (show) { if (code === 'Escape') endShow('escape'); return }
  if (rig.view) { previewKey(code); return }
  if (code === 'Escape') { toggleMenu(); return }
  if (menu.open) return
  if (game && game.kind !== 'battledore') {
    if (code === 'KeyR') { play(game.kind); return }
    if ((game.finished || game.failed || game.kind === 'regatta') && code === 'KeyE') { finishGame(true); return }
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
canvas.onpointerdown = event => {
  if (photo.active) return
  if (rig.mode === 'freelook' && canvas.requestPointerLock && !menu.open && !book.open && !speaking) {
    canvas.requestPointerLock()
    return
  }
  canvas.setPointerCapture(event.pointerId)
}
canvas.onpointermove = event => {
  if (photo.active) return
  if (document.pointerLockElement === canvas || canvas.hasPointerCapture(event.pointerId))
    rig.rotate(event.movementX * .005, event.movementY * .004)
}
canvas.onwheel = event => { if (!photo.active) rig.zoom = clamp(rig.zoom + event.deltaY * .001, .68, 1.68) }

function nearestSpeakerForRig() {
  if (speaking || player.mode !== 'walk' || player.riding) return null
  let best = 5.2, site: { x: number; y: number; z: number } | null = null
  for (const name of talkableNames) {
    const at = journey.siteFor(name), d = distance(player, at)
    if (d <= best && Math.abs(at.y - player.y) < 3.2) { best = d; site = at }
  }
  return site
}

function pickGazeTarget(): GazeTarget | null {
  if (speaking) {
    const s = journey.siteFor(speaking)
    return { x: s.x, y: s.y + 1.15, z: s.z, priority: 3 }
  }
  const cast = fishing.controller.castState
  if (cast?.target) return { x: cast.target.x, y: cast.target.y, z: cast.target.z, priority: 3 }
  let best = 9.2, chosen: GazeTarget | null = null
  for (const name of talkableNames) {
    const s = journey.siteFor(name), d = distance(player, s)
    if (d < best && Math.abs(s.y - player.y) < 3.5) {
      best = d
      chosen = { x: s.x, y: s.y + 1.18, z: s.z, priority: 2 }
    }
  }
  if (chosen) return chosen
  for (const item of finds) {
    if (journey.rewards.has(item.id)) continue
    const d = distance(player, item)
    if (d < best && Math.abs(item.y - player.y) < 4.5) {
      best = d
      chosen = { x: item.x, y: item.y, z: item.z, priority: 1 }
    }
  }
  for (const flower of flowers) {
    if (player.awake.has(flower.id)) continue
    const d = distance(player, flower)
    if (d < best && Math.abs(flower.y - player.y) < 4) {
      best = d
      chosen = { x: flower.x, y: flower.y + .7, z: flower.z, priority: 1 }
    }
  }
  return chosen
}

function flushMotionCues() {
  for (const cue of player.drainMotionCues()) {
    world.emitMotionCue?.(cue)
    sound.playMotionCue(cue)
    const power = clamp(cue.intensity, .2, 1)
    if (cue.kind === 'lotus_bounce') gamepad.rumble(.35, .52 * power, 95)
    else if (cue.kind === 'land_heavy' || cue.kind === 'water_splash') gamepad.rumble(.22 * power, .38 * power, 75)
    else if (cue.kind === 'thermal_enter' || cue.kind === 'wing_open') gamepad.rumble(.22 * power, .08 * power, 55)
    else if (cue.kind === 'sea_skim' || cue.kind === 'flare_pull') gamepad.rumble(.14 * power, 0, 35)
  }
}

type PadSnapshot = ReturnType<GamepadPoller['poll']>
let pendingPad: PadSnapshot | null = null

function mergePadEdge(base: PadSnapshot | null, next: PadSnapshot): PadSnapshot {
  if (!base || !base.connected) return next
  return {
    ...next,
    retryPressed: base.retryPressed || next.retryPressed,
    shutterPressed: base.shutterPressed || next.shutterPressed,
    posePressed: base.posePressed || next.posePressed,
    exitPressed: base.exitPressed || next.exitPressed,
    jumpPressed: base.jumpPressed || next.jumpPressed,
    interactPressed: base.interactPressed || next.interactPressed,
    flutePressed: base.flutePressed || next.flutePressed,
    fishPressed: base.fishPressed || next.fishPressed,
    recenterPressed: base.recenterPressed || next.recenterPressed,
    photoPressed: base.photoPressed || next.photoPressed,
    journalPressed: base.journalPressed || next.journalPressed,
    menuPressed: base.menuPressed || next.menuPressed,
    stylePressed: base.stylePressed || next.stylePressed,
    framePressed: base.framePressed || next.framePressed,
    dpadLeft: base.dpadLeft || next.dpadLeft,
    dpadRight: base.dpadRight || next.dpadRight,
    dpadUp: base.dpadUp || next.dpadUp,
    dpadDown: base.dpadDown || next.dpadDown,
  }
}

/** Runs every frame even while modal dialogs or photo mode freeze world physics. */
function handleGamepadFrame(dt: number): boolean {
  const pad = gamepad.poll(dt)
  if (!pad.connected) { pendingPad = null; return false }
  listen()
  if (photo.active) {
    photo.handleGamepad(pad, dt)
    dirty = true
    return true
  }
  if (book.open) {
    if (pad.stylePressed) setStyle((renderer.style + 1) % styles.length)
    if (pad.journalPressed || pad.menuPressed || pad.fishPressed) bookState.close()
    else if (pad.dpadLeft || pad.dpadRight)
      book.dispatchEvent(new KeyboardEvent('keydown', { code: pad.dpadRight ? 'ArrowRight' : 'ArrowLeft', bubbles: true, cancelable: true }))
    else if (pad.dpadUp || pad.dpadDown)
      book.dispatchEvent(new KeyboardEvent('keydown', { code: pad.dpadDown ? 'ArrowDown' : 'ArrowUp', bubbles: true, cancelable: true }))
    else if (pad.jumpPressed || pad.interactPressed)
      (book.querySelector<HTMLButtonElement>('button:focus') ?? book.querySelector<HTMLButtonElement>('[data-play-voice], [data-outfit]'))?.click()
    return true
  }
  if (menu.open) {
    if (pad.stylePressed) setStyle((renderer.style + 1) % styles.length)
    if (pad.menuPressed || pad.fishPressed) { toggleMenu(); return true }
    if (pad.photoPressed && canPhotoAction()) { openPhoto(); return true }
    const focused = document.activeElement as HTMLInputElement | null
    if (focused?.tagName === 'INPUT' && focused.type === 'range' && (pad.dpadLeft || pad.dpadRight)) {
      const next = clamp(Number(focused.value) + (pad.dpadRight ? 5 : -5), Number(focused.min || 0), Number(focused.max || 100))
      focused.value = String(next)
      focused.dispatchEvent(new Event('input', { bubbles: true }))
      focused.dispatchEvent(new Event('change', { bubbles: true }))
    } else if (pad.dpadUp || pad.dpadDown || pad.dpadLeft || pad.dpadRight) {
      const items = [...menu.querySelectorAll<HTMLElement>('button:not([hidden]):not(:disabled), input:not([hidden]):not(:disabled)')]
        .filter(el => !el.closest('[hidden]'))
      if (items.length) {
        const idx = items.findIndex(el => el === focused)
        const step = pad.dpadDown || pad.dpadRight ? 1 : -1
        items[(idx + step + items.length) % items.length].focus()
      }
    } else if (pad.jumpPressed || pad.interactPressed) {
      focused?.click?.()
    }
    return true
  }
  if (speaking) {
    if (pad.menuPressed || pad.fishPressed) closeConversation()
    else if (pad.jumpPressed || pad.interactPressed)
      (conversation.querySelector<HTMLButtonElement>('button:focus') ?? conversation.querySelector('button'))?.click()
    else if (pad.dpadLeft || pad.dpadRight) {
      const choices = [...conversation.querySelectorAll('button')]
      const selected = choices.findIndex(button => button.matches(':focus'))
      choices[(selected + (pad.dpadLeft ? -1 : 1) + choices.length) % choices.length].focus()
    }
    return true
  }
  if (show) {
    if (pad.menuPressed || pad.fishPressed) endShow('escape')
    return true
  }
  if (rig.view) {
    if (pad.dpadLeft) previewKey('ArrowLeft')
    else if (pad.dpadRight) previewKey('ArrowRight')
    else if (pad.jumpPressed) previewKey('Space')
    else if (pad.interactPressed || pad.fishPressed || pad.menuPressed) previewKey('Escape')
    return false
  }
  if (fishing.controller.active) {
    if (pad.menuPressed) { fishing.controller.cancel(); return true }
    pendingPad = mergePadEdge(pendingPad, pad)
    return false
  }
  if (pad.stylePressed) setStyle((renderer.style + 1) % styles.length)
  if (pad.menuPressed) { toggleMenu(); return true }
  if (pad.journalPressed && canOpenModal()) { openBook(); return true }
  if (pad.photoPressed && canPhotoAction() && !menu.open) { openPhoto(); return true }
  pendingPad = mergePadEdge(pendingPad, pad)
  return false
}

function simulate() {
  const pad = pendingPad ?? gamepad.poll(0)
  pendingPad = null
  if (menu.open || book.open || photo.active) return
  player.tools = journey.tools
  journey.syncBoat()
  seconds += STEP
  const changing = daylight.changing
  if (!fishing.controller.active || !daylight.auto) daylight.step(STEP)
  if ((changing && !daylight.changing) || (daylight.auto && daylight.mood !== journey.mood)) { syncMood(); journey.save() }
  if (show) {
    show.time += STEP
    rig.panorama(show.time, show.duration)
    if (show.time >= show.duration - 1e-9) endShow()
    return
  }
  if (speaking) { rig.portrait(STEP); return }
  if (rig.view) return
  const input = idle()
  const pan = axis('ArrowRight', 'ArrowLeft'), tilt = axis('ArrowDown', 'ArrowUp')
  if (pan || tilt || pad.lookDx || pad.lookDy)
    rig.rotate(pan * STEP * 2.25 + pad.lookDx, tilt * STEP * 1.42 + pad.lookDy)
  if (pad.recenterPressed) rig.recenter(player)
  const wasFishing = fishing.controller.active
  if (pad.fishPressed && !game && !seat && !wasFishing && journey.tools.fishingRod) {
    fishing.handleKey('KeyF', player, daylight.mood, false)
  }
  rig.fishingActive = fishing.controller.active
  rig.nearbySpeaker = nearestSpeakerForRig()
  if (fishing.controller.active) {
    player.song = Math.max(0, player.song - STEP)
    if (pressed.has('KeyR') || pad.flutePressed) whistle()
    if (wasFishing && (pad.jumpPressed || pad.interactPressed || pad.fishPressed))
      fishing.handleKey('Space', player, daylight.mood, false)
    fishing.controller.step(STEP, player)
    pressed.clear()
    return
  }
  if (seat) {
    if (pad.connected && (Math.abs(pad.forward) > .25 || Math.abs(pad.right) > .25 || pad.jumpPressed || pad.interactPressed || pad.exitPressed)) {
      stand()
      return
    }
    journey.restStep(STEP, inWarmth(player) || daylight.mood === 'sunset')
    player.song = Math.max(0, player.song - STEP)
    if (pressed.has('KeyR') || pressed.has('KeyF') || pad.flutePressed) whistle()
    pressed.clear()
    return
  }
  const keyForward = axis('KeyW', 'KeyS'), keyRight = axis('KeyD', 'KeyA')
  input.instantSpin = pressed.has('KeyJ')
  input.forward = clamp(keyForward + pad.forward, -1, 1)
  input.right = clamp(keyRight + pad.right, -1, 1)
  input.pull = held.has('KeyS') || pad.pull
  input.worldSeconds = seconds
  input.yaw = rig.walkingYaw(player, input.forward, input.right)
  input.run = shiftHeld() || pad.run || pad.dive
  input.dive = !input.pull && (shiftHeld() || pad.dive) && input.forward >= 0
  input.jump = held.has('Space') || pad.jump
  input.pressed = pressed.has('Space') || pad.jumpPressed
  input.interact = pressed.has('KeyE') || pad.interactPressed
  const whistlePressed = pressed.has('KeyR') || pressed.has('KeyF') || pad.flutePressed
  pressed.clear()
  if (game?.kind === 'battledore') {
    player.snapPrevPose()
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
  if (game?.kind === 'flightTrial' || game?.kind === 'skyglide' || game?.kind === 'regatta') {
    if (pad.flutePressed || pad.retryPressed) { play(game.kind); return }
    if ((game.finished || game.failed || game.kind === 'regatta') && (input.interact || pad.exitPressed)) {
      finishGame(input.interact)
      return
    }
    const settled = game.finished || game.failed
    game.step(STEP, input, journey, () => { sound.cue('ring'); gamepad.rumble(.16, .08, 42) })
    journey.syncBoat()
    flushMotionCues()
    journey.updateOnboarding()
    if (!settled && game.finished) {
      sound.cue('fruit')
      toast(game.kind === 'flightTrial' ? '六环穿越 · 水车坊的风车转起来了'
        : game.kind === 'skyglide' ? `云海掠浪长翔完赛 · ${game.elapsed.toFixed(2)} 秒！`
        : `青岚扬帆乘风赛完赛 · ${game.elapsed.toFixed(2)} 秒！`)
    }
    if (!settled && game.failed) toast(game.kind === 'skyglide' && game.missedSkim
      ? '掠浪不足 · 到浪尖前松开 Shift 和 S，按 R 重飞' : '偏离航线 · 按 R 重新试飞')
    return
  }
  if (whistlePressed) {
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
  const prevLaws = journey.discoveredLaws.size
  // Give the pilot a moment to release steering after the final ring. The
  // physics controller yields immediately to the next steering or dive input.
  if (seconds < approachUntil && player.mode === 'glide' && !journey.quests.homecoming &&
      distance(player, springPier.bell) < 55 && !input.right && !input.forward && !input.pull &&
      !input.pressed && !input.dive && !input.instantSpin) {
    player.handOffGlide(true)
    approachUntil = -1
  }
  player.step(STEP, input)
  flushMotionCues()
  journey.syncBoat()
  if (player.fluff <= 0 && (climbing || (player.mode === 'climb' && reserve > 0))) staminaWheel.flashEmpty(seconds)
  // collect() also updates onboarding, natural laws and safe checkpoints after each movement.
  if (journey.collect()) {
    toast(`四时风绒露  ·  体力上限 ${player.capacity}`)
    sound.cue('fruit')
    gamepad.rumble(.25, .35, 85)
  } else {
    announceNewLaw(prevLaws)
  }
  if (player.spin > spin) sound.cue('spin')
  if (seconds < guidingUntil && player.y > 195 && journey.resolveGuidingTarget().label !== guideLabel) guideWind()
  checkHomecoming(!!(input.forward || input.right))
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
function updateRingCue() {
  const cueEl = document.getElementById('ringCue')
  if (!cueEl) return
  if (!homewardBeacons[0]?.visible) nextHomewardIndex = 0
  const ring = homewardBeacons[0]?.visible && !game && player.mode === 'glide' ? homewardRings[nextHomewardIndex] : undefined
  const approach = homewardBeacons[0]?.visible && !game && nextHomewardIndex >= homewardRings.length &&
    !journey.quests.homecoming && player.mode === 'glide'
  if (!ring && !approach) { cueEl.hidden = true; return }
  const projected = rig.projectCue(ring ?? springPier.bell)
  if (projected.onScreen) { cueEl.hidden = true; return }
  cueEl.style.opacity = String(homewardLight(player))
  cueEl.hidden = false
  const w = window.innerWidth || 1280, h = window.innerHeight || 720
  const padX = Math.min(96, w * .1), padY = Math.min(82, h * .11)
  const x = clamp((projected.nx * .5 + .5) * w, padX, w - padX)
  const y = clamp((.5 - projected.ny * .5) * h, padY, h - padY)
  cueEl.style.left = `${Math.round(x)}px`
  cueEl.style.top = `${Math.round(y)}px`
  cueEl.style.setProperty('--angle', `${projected.angle.toFixed(3)}rad`)
  const label = cueEl.querySelector('span')
  if (label) label.textContent = approach ? '春洲初航港 · 落上栈桥' : `归港金环 ${nextHomewardIndex + 1}/${homewardRings.length}`
}

function draw() {
  const paused = menu.open || book.open || photo.active
  const place = region(player)
  sound.update(player, menu.open || book.open, seconds, {
    ...place, minigame: !!game, resting: !!seat, speaking: !!speaking, menu: menu.open,
    throttle: axis('KeyW', 'KeyS'), footTiming: 'frames', oarTiming: 'frames', movementFrozen: !!rig.view || photo.active || book.open,
  })
  if ((menu.open || book.open) && !dirty) {
    element('staminaWheel').hidden = true
    return
  }
  dirty = false
  frameCount++
  journey.updateScore(place.area)
  avatar.setOutfits(journey.outfits)
  avatar.setGazeTarget(pickGazeTarget())
  avatar.root.visible = !speaking || distance(player, journey.siteFor(speaking)) > 1.05
  const renderAlpha = clamp(accumulator / STEP, 0, 1)
  const renderPose = computeRenderPose(player, renderAlpha)
  if (photo.active) photo.apply(rig.camera)
  else if (!show && !speaking && game?.kind !== 'battledore' && !paused)
    rig.updateRenderFrame(player, lastRenderDt, renderPose)
  // The snow street is a north-south ravine. Look along the lit water
  // instead of using the default island-centred sketch orbit.
  if (rig.view === 'sketch' && easels[rig.index]?.name === '银山雪灯') {
    const at = bridges[1], radius = 42 * clamp(1.19 / rig.camera.aspect, 1, 3)
    const angle = rig.orbit + .13
    rig.focus.set(at.x, at.y + 3, at.z)
    const x = at.x + radius * Math.sin(angle), z = at.z + radius * Math.cos(angle)
    rig.camera.position.set(x, Math.max(at.y + radius * .62, terrainHeight(x, z) + 12), z)
    rig.camera.lookAt(rig.focus)
    rig.camera.updateMatrixWorld()
  }
  world.update(player, seconds, rig.camera, rig.focus, journey, renderPose.boat)
  const flare = player.mode === 'glide' && held.has('KeyS')
  avatar.update(player, seconds, {
    renderPose,
    paddlePhase: world.skiffState.paddlePhase, grips: world.skiffState.grips,
    rally: game?.kind === 'battledore',
    seated: !!seat, wallNormal: player.wallNormal, wallContactOffset: player.wallContactOffset,
    wallRun: player.wallRun, mantle: player.mantleRemaining > 0,
    dive: flare ? 0 : player.mode === 'glide' && shiftHeld() ? 1 : undefined,
    flare: flare ? 1 : undefined,
    listening: seconds < listenPoseUntil ? 1 : undefined,
    photoPose: photo.active ? photoPose : undefined,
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
  residents(player, seconds, rig.camera, rig.focus, false, game?.kind === 'battledore' ? game : undefined)
  summer(game, seconds, player, index => {
    nextHomewardIndex = index + 1
    if (nextHomewardIndex === homewardRings.length) {
      approachUntil = seconds + 2.8
      toast('松开方向键，顺着金风落上春洲栈桥 · 也可乘船靠泊')
    }
    sound.cue('ring')
    gamepad.rumble(.18, .1, 48)
    player.speed = Math.min(24.5, Math.max(player.speed, 13.6) + 2.4)
  })
  // The world's permanent chime replaces the animated one after the first show.
  petals = celebration(seconds, !!show && !journey.summitChimeHung, show)
  windCalls = 0
  setCameraOccluderEnabled(!photo.active && !seat && !show && !rig.view)
  renderer.draw(world.scene, rig.camera, rig.focus, player.riding ? boatDeck : player.y, standingRoof(player))
  updateTravelHud(journey, seconds, activityHint(journey, game, fishing.controller.phase), activeInteractionLabel())
  updateRingCue()
  if (paused || show || rig.view || speaking || seat) element('staminaWheel').hidden = true
  else staminaWheel.update(player, rig.camera, seconds)
  element('needle').style.transform = `rotate(${-rig.yaw}rad)`
  element('north').style.transform = `translate(-50%, -50%) rotate(${-rig.yaw}rad) translateY(var(--north-radius)) rotate(${rig.yaw}rad)`
  const note = element('toast')
  note.hidden = !!show || !!rig.view || !!speaking || photo.active
  if (!note.hidden && !paused && lastWarning !== journey.saveWarning) {
    lastWarning = journey.saveWarning
    if (lastWarning) toast(lastWarning)
  }
  element('hud').classList.toggle('resting', !!seat)
  element('frame').hidden = !rig.view && !show
  element('hud').hidden = !!rig.view || !!show || !!speaking || photo.active
  // Measure the current frame's HUD, including a newly shown toast or interaction.
  const score = element('score')
  score.hidden = !game
  worldTutorial.setGuideVisible(!game && !seat)
  if (!paused && !game && !seat && !show && !speaking && !rig.view) {
    worldTutorial.update({
      ...renderPose, mode: player.mode, speed: Math.hypot(player.vx, player.vz),
      surfing: player.surfing, climbed: player.mode === 'climb' || player.mantleRemaining > 0,
      windmillAwake: player.awake.has('flower-1'), flutePlayed, flutePulse: true, riding: player.riding, glideDistance: player.glideDistance,
      collectedCount: journey.collectedDewCount,
      collectedIds: journey.rewards,
    }, rig.camera)
    flutePlayed = false
  }
  element('bubbles').hidden = worldTutorial.nearAnchor || !!seat || !!rig.view || !!show || !!speaking || photo.active || (!!game && game.kind !== 'battledore')
  if (seat || photo.active) return
  if (show) {
    element('caption').textContent = '群岛共鸣 · 四时寄声'
    element('direction').textContent = show.time < 1.45 ? '把朱红长绳系在天风台上。' : '风越过六洲七庭，捎来大家的回音。'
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
  const hideTopButtons = !!game || fishing.controller.active
  element('journalButton').hidden = element('menuButton').hidden = hideTopButtons
  const hudPhoto = document.getElementById('hudPhotoButton')
  if (hudPhoto) hudPhoto.hidden = hideTopButtons
  if (game?.kind === 'battledore') {
    score.innerHTML = `夏滨羽子板　<strong>${game.count}</strong> 拍　最高 ${journey.bestRally}<small>${game.cheer}　·　${game.canHit(player) ? '现在挥拍！' : game.incoming ? '站到亮圈附近' : '小浪接球中'}</small>`
  } else if (game?.kind === 'flightTrial' || game?.kind === 'skyglide') {
    const total = game.kind === 'skyglide' ? skyglideRings.length : rings.length
    const title = game.kind === 'skyglide' ? '云海掠浪长翔' : '竹溪御风'
    const best = game.kind === 'skyglide' ? journey.bestSkyglide : journey.bestFlight
    const ring = game.target
    const turn = ring && Math.atan2(ring.x - player.x, player.z - ring.z) - player.yaw
    const vertical = ring ? ring.y - (player.y + .8) : 0
    const pullingOut = game.kind === 'skyglide' && ring?.y <= 8 && player.y < 26
    const altitude = pullingOut ? ' · 松开 Shift 和 S，展翼掠浪' : Math.abs(vertical) >= 2
      ? ' · ' + (vertical > 0 ? '↑ 抬升 ' : '↓ 俯冲 ') + Math.round(Math.abs(vertical)) + ' m' : ''
    const cue = !ring || Math.cos(turn) > .994 ? '顺风直行' : Math.sin(turn) < 0 ? '← 向左压翼' : '向右压翼 →'
    const failure = game.missedSkim ? game.skimProgress : '偏离航线'
    const status = game.finished ? `${game.record ? '新纪录！' : '完赛！'} 最快 ${best.toFixed(2)} 秒 · E 继续`
      : game.failed ? failure + ' · R 重飞 / E 继续旅行' : cue + altitude
    score.innerHTML = `${title}　<strong>${game.passed}</strong> / ${total}　${game.elapsed.toFixed(2)} 秒<small>${status}</small>`
  } else if (game?.kind === 'regatta') {
    const buoy = game.target
    const turn = buoy && Math.atan2(buoy.x - player.x, player.z - buoy.z) - player.yaw
    const sharp = turn !== undefined && Math.cos(turn) < .55
    const cue = !buoy || Math.cos(turn!) > .985 ? '迎风直航'
      : Math.sin(turn!) < 0 ? (sharp ? '← 减帆左转' : '← 左满舵') : (sharp ? '减帆右转 →' : '右满舵 →')
    const status = game.finished ? `${game.record ? '新纪录！' : '完赛！'} 最快 ${journey.bestRegatta.toFixed(2)} 秒 · E 返报名港 / Esc 留在海上` : `${cue} · R 重赛 / E 返港`
    score.innerHTML = `青岚扬帆乘风赛　<strong>${game.passed}</strong> / ${regattaBuoys.length}　${game.elapsed.toFixed(2)} 秒<small>${status}</small>`
  }
}

function advance(ms: number) {
  if (!Number.isFinite(ms) || ms < 0) return
  const dt = Math.min(.1, ms / 1000)
  lastRenderDt = dt
  handleGamepadFrame(dt)
  if (menu.open || book.open) { draw(); return }
  if (photo.active) { photo.update(dt); photo.apply(rig.camera); dirty = true; draw(); return }
  accumulator += ms / 1000
  while (accumulator + 1e-10 >= STEP) { simulate(); accumulator -= STEP }
  draw()
}
window.render_game_to_text = () => JSON.stringify({
  version: WORLD_VERSION_V3, coordinates: `米；+x 东，+z 南，+y 向上；海平面 0，边界 ±${WORLD_LIMIT}`, ...region(player),
  surfing: player.surfing, koiDrafting: player.koiDrafting, comfort: rig.comfort,
  tutorialDeparted: worldTutorial.departed, tutorialSkipped: worldTutorial.skipped,
  mirrorEchoCount: journey.mirrorEchoCount, mirrorEchoComplete: journey.mirrorEchoComplete,
  tutorialStep: worldTutorial.stepIndex, tutorialCompleted: worldTutorial.completed, tutorialLearned: worldTutorial.achievements,
  cameraPitchDeg: Math.asin(clamp(2 * (rig.camera.quaternion.w * rig.camera.quaternion.x -
    rig.camera.quaternion.y * rig.camera.quaternion.z), -1, 1)) * 180 / Math.PI,
  staminaUi: {
    meterText: element('meter').textContent?.trim() ?? '',
    meterOpacity: Number(window.getComputedStyle?.(element('meter')).opacity ?? '1'),
    wheelVisible: !element('hud').hidden && !element('staminaWheel').hidden,
    wheelLow: element('staminaWheel').classList.contains('low'),
    wheelEmpty: element('staminaWheel').classList.contains('empty'),
  },
  residentCount: residentNames.length, warmShield: player.warmShield,
  opening: 6, rest: seat?.name ?? null, frames: frameCount, replies: replies(journey).map(note => note.name),
  onboarding: journey.onboarding, wish: journey.wish, hint: element('hint').textContent, action: activeInteractionLabel(),
  tools: journey.tools, hasMainChime: journey.hasMainChime, worldStory: journey.worldStory,
  ensembleVoices: journey.ensembleVoices, visited: [...journey.visited],
  player: { x: player.x, y: player.y, z: player.z, yaw: player.yaw, mode: player.mode,
    vx: player.vx, vy: player.vy, vz: player.vz, speed: player.speed, spin: player.spin,
    inThermal: player.inThermal, seaSkimming: player.seaSkimming,
    bank: avatar.state.bank, wing: avatar.state.wing, impact: avatar.state.impact },
  riding: player.riding, boat: { x: player.boat.x, z: player.boat.z, yaw: player.boat.yaw, speed: player.boat.speed, sailing: player.boat.sailing, paddlePhase: world.skiffState.paddlePhase },
  fluff: player.fluff, capacity: player.capacity, dew: player.dew, awake: [...player.awake],
  daylight: { mood: daylight.mood, auto: daylight.auto, lanternGlow: daylight.state.lanternGlow },
  fishing: { phase: fishing.controller.phase, count: gyotakuCount(journey.gyotaku), target: fishing.controller.castState?.target,
    catch: fishing.controller.castState?.caught?.species.name },
  style: styles[renderer.style], cameraMode: rig.mode, photoActive: photo.active,
  journal: { pages: journalPages(journey), sketches: [...journey.postcards], rewards: [...journey.rewards],
    recordedVoices: [...journey.recordedVoices], discoveredLaws: [...journey.discoveredLaws], outfits: [...journey.outfits],
    wildlife: [...journey.photographedWildlife], commissions: [...journey.completedCommissions], acknowledgedCommissions: [...journey.acknowledgedCommissions], photos: journey.photoAlbum.length },
  records: { rally: journey.bestRally, flight: journey.bestFlight, regatta: journey.bestRegatta, skyglide: journey.bestSkyglide, longestGlide: journey.longestGlide },
  met: [...journey.met], metTravelers: [...journey.metTravelers], wearingHat: journey.wearingHat, saved: journey.saved, journalOpen: book.open,
  nearbyNPCs: residentNames.filter(name => near(player, journey.siteFor(name), name === '松伯' && !journey.hasMainChime ? 6 : 2.6)),
  nearbySigns: signs.filter(site => near(player, site, 2.8)),
  dialogue: speaking ? { name: speaking, line: element('line').textContent, choices: [...element('choices').children].map(button => button.textContent) } : null,
  minigame: !game ? null : game.kind === 'battledore'
    ? { kind: game.kind, rally: game.count, best: journey.bestRally, incoming: game.incoming, phase: game.phase,
        target: game.target, ball: game.ball, dog: game.dog, canSwing: game.canHit(player) }
    : { kind: game.kind, elapsed: game.elapsed,
        skimDistance: game.kind === 'skyglide' ? game.skimDistance : undefined,
        skimTime: game.kind === 'skyglide' ? game.skimTime : undefined,
        best: game.kind === 'regatta' ? journey.bestRegatta : game.kind === 'skyglide' ? journey.bestSkyglide : journey.bestFlight,
        passed: game.passed,
        total: game.kind === 'regatta' ? regattaBuoys.length : game.kind === 'skyglide' ? skyglideRings.length : rings.length,
        target: game.target, failed: game.failed, finished: game.finished },
  performance: show ?? null, render: { ...renderer.metrics, gpuCompletedQueue: undefined, petals, windInstances: world.windRings?.count, windCalls, lastWorkMs, maxWorkMs },
  audio: { state: sound.state, theme: sound.musicTheme, arranged: sound.arrangedTheme, seasonScore: sound.seasonScore,
    notes: sound.musicNotes, scheduled: sound.scheduled,
    ensembleVoices: sound.ensembleVoices, volume: journey.volume, muted: journey.muted },
  camera: { eye: rig.camera.position, focus: rig.focus, view: photo.active ? 'photo' : seat ? 'rest' : show ? 'panorama' : speaking ? 'portrait' : game?.kind === 'battledore' ? 'court' : rig.view ?? 'follow', index: rig.index, yaw: rig.yaw },
  paused: menu.open || book.open || photo.active, seconds,
}, (_, value) => typeof value === 'number' ? Math.round(value * 1000) / 1000 : value)
let lastWorkMs = 0, maxWorkMs = 0
;(window as unknown as { __lastFramePerf?: Record<string, unknown> }).__lastFramePerf = {}
window.advanceTime = ms => { advance(ms); lastFrame = performance.now() }
function loop(now: number) {
  const workStart = performance.now()
  advance(clamp(now - lastFrame, 0, 100))
  lastWorkMs = performance.now() - workStart
  if (lastWorkMs > maxWorkMs) maxWorkMs = lastWorkMs
  const m = renderer.metrics as unknown as Record<string, unknown> | undefined
  ;(window as unknown as { __lastFramePerf?: Record<string, unknown> }).__lastFramePerf = buildFramePerfSnapshot(lastWorkMs, m, rig.yaw)
  lastFrame = now
  requestAnimationFrame(loop)
}
window.addEventListener('pagehide', () => renderer.dispose?.(), { once: true })
renderer.warmPipelines?.(world.scene)
draw()
maxWorkMs = 0
element('loading').hidden = true
lastFrame = performance.now()
requestAnimationFrame(loop)
