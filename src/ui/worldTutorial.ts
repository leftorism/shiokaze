import { MathUtils, Vector3, type Camera } from 'three'
import {
  DEFAULT_COMFORT_SETTINGS, SPAWN_V3, SPRING_TUTORIAL_BEATS,
  type ComfortCameraSettings, type Vec3,
} from '../game/v30Contracts'
import { worldFruitSites, docks, distance, springCanal } from '../world/archipelagoV2'

const beats = SPRING_TUTORIAL_BEATS.map(beat => beat.id === 'glide_gap'
  ? { ...beat, anchor: { ...beat.anchor, x: -696 } } : beat)

export interface WorldTutorialSnapshot extends Vec3 {
  mode: string
  speed: number
  surfing: boolean
  climbed: boolean
  /** A pulse or the held state of a successful F/R action. */
  flutePlayed: boolean
  /** Distinguish consecutive key presses from a held button. */
  flutePulse?: boolean
  windmillAwake?: boolean
  collectedCount: number
  riding: boolean
  glideDistance?: number
  /** After the first pickup, a count alone can't identify the remaining nooks. */
  collectedIds?: ReadonlySet<string>
}

export interface WorldTutorialOptions extends Partial<Pick<ComfortCameraSettings, 'centerAnchorDot'>> {
  runId?: () => string
  canSave?: () => boolean
  onComplete?: () => void
  onDismiss?: () => void
  /** Optional Soundscape.playSecretSonarEcho callback. */
  onSonar?: (dx: number, dz: number, cameraYaw: number, midiNote: number) => void
}

const progressKey = 'shiokaze.tutorial.v3'
const directions = ['北', '东北', '东', '东南', '南', '西南', '西', '西北']
const sonarDuration = 2200
const gapBird = { x: (springCanal.left + springCanal.right) / 2, y: 5.2, z: springCanal.z }
type Panel = Pick<DOMRect, 'left' | 'right' | 'top' | 'bottom'>

// Project onto the nearest free point after smoothing. Each panel excludes
// a rectangle of possible capsule centres, including the arrow clearance.
function clearPosition(x: number, y: number, halfX: number, halfY: number,
  width: number, height: number, panels: Panel[], foreground: boolean) {
  const left = halfX + 24, right = width - left
  const top = Math.max(halfY + 24, foreground ? height * .66 : 0), bottom = height - halfY - 24
  const xs = [MathUtils.clamp(x, left, right)], ys = [MathUtils.clamp(y, top, bottom)]
  const padX = halfX + 16, padY = halfY + 14
  for (const rect of panels) {
    xs.push(rect.left - padX, rect.right + padX)
    ys.push(rect.top - padY, rect.bottom + padY)
  }
  let best = Infinity, point
  for (const cx of xs) {
    if (cx < left || cx > right) continue
    for (const cy of ys) {
      if (cy < top || cy > bottom) continue
      const cost = (cx - x) ** 2 + (cy - y) ** 2
      if (cost >= best || panels.some(r => cx > r.left - padX && cx < r.right + padX &&
        cy > r.top - padY && cy < r.bottom + padY)) continue
      best = cost
      point = { x: cx, y: cy }
      if (!cost) return point
    }
  }
  return point
}

function injectStyle(doc: Document) {
  const id = 'v30-world-tutorial-style'
  if (doc.getElementById(id)) return
  const style = doc.createElement('style')
  style.id = id
  style.textContent = `
#worldTutorial{position:fixed;inset:0;z-index:8;pointer-events:none;user-select:none;
  color:#274944;text-shadow:none;font:600 15px/1.55 "Microsoft YaHei UI","PingFang SC",sans-serif}
#worldTutorial *{box-sizing:border-box}
#worldTutorial [hidden]{display:none!important}
#worldTutorial .v30-guide[data-quiet]{visibility:hidden}
#worldTutorialRibbon,#worldTutorialCallout,#worldTutorialSonar{
  position:absolute;display:flex;align-items:center;width:max-content;gap:12px;
  border:1px solid #ffffeee0;box-shadow:0 4px 18px #163f4436,inset 0 0 0 1px #96654a21;
  background:radial-gradient(ellipse at 4% 110%,#f2aba678,transparent 48%),
    repeating-linear-gradient(156deg,#9b793408 0 1px,transparent 1px 4px),#fff9e8ed}
#worldTutorialRibbon{top:max(12px,env(safe-area-inset-top));left:50%;transform:translateX(-50%);
  max-width:calc(100vw - 24px);padding:5px 6px 5px 15px;border-radius:26px;
  font:700 15px/1.45 "Songti SC","SimSun",serif;letter-spacing:.04em}
#worldTutorialRibbon button{flex:none;appearance:none;cursor:pointer;pointer-events:auto;border:0;
  color:#445d54;font:500 13px/1.5 sans-serif;background:#31584912;border-radius:22px;padding:6px 11px}
#worldTutorialRibbon button:hover{background:#ab483a1c;color:#88362b}
#worldTutorialRibbon button:focus-visible{outline:2px solid #98412d;outline-offset:2px}
#worldTutorial .v30-petals{display:flex;gap:5px}
#worldTutorial .v30-petals i{display:block;width:8px;height:11px;border-radius:75% 12% 65% 35%;
  transform:rotate(26deg);border:1px solid #bd8676;background:#fffdf491;transition:background .35s}
#worldTutorial .v30-petals .lit{background:#db8584;border-color:#bf686b}
#worldTutorial .v30-petals .current{background:#a94154;border-color:#a94154;box-shadow:0 0 0 3px #e9908e45}
#worldTutorialCallout,#worldTutorialSonar{max-width:min(430px,calc(100vw - 56px));text-wrap:pretty}
#worldTutorialCallout{top:0;left:0;translate:-50% -50%;border-radius:24px 15px 24px 15px;padding:10px 16px 11px 10px}
#worldTutorialCallout .brief{display:none}
#worldTutorialCallout kbd{flex:none;padding:6px 10px;white-space:nowrap;border-radius:12px;
  background:linear-gradient(#387166,#235148);color:#fff8df;border:1px solid #1d493f;
  font:700 15px/1.4 "Trebuchet MS","Microsoft YaHei UI",sans-serif;
  box-shadow:inset 0 1px #ffffff70,0 3px #143931,0 5px 6px #204f4540}
#worldTutorialCallout .v30-arrow{position:absolute;left:50%;top:50%;width:0;height:0}
#worldTutorialCallout .v30-arrow:before{content:"";position:absolute;left:-4px;top:-8px;
  border:solid transparent;border-width:8px 0 8px 13px;border-left-color:#fff6cd;
  filter:drop-shadow(1px 1px 2px #214741);animation:v30-breathe 1.9s ease-in-out infinite}
@keyframes v30-breathe{50%{translate:4px 0;opacity:.72}}
#worldTutorialSonar{background:radial-gradient(ellipse at 0 50%,#c9f5dd96,transparent 60%),#1b5551d9;
  left:max(28px,env(safe-area-inset-left));bottom:max(88px,var(--sonar-floor,0px),env(safe-area-inset-bottom));
  font:600 16px/1.5 "KaiTi","Songti SC",serif;letter-spacing:.05em;color:#fffbda;
  padding:7px 17px 7px 13px;border-radius:36px;border-color:#d9fee286;overflow-wrap:anywhere;
  text-shadow:0 1px 3px #144237;animation:v30-echo ${sonarDuration}ms ease-out both}
#worldTutorialSonar b{position:relative;display:grid;place-items:center;width:26px;height:26px;
  flex:none;font:24px/1 serif;text-shadow:0 0 9px #fff6b4}
#worldTutorialSonar b:before,#worldTutorialSonar b:after{content:"";position:absolute;inset:0;
  border-radius:52% 48% 55% 45%;border:1px solid #fff8cf;box-shadow:0 0 8px #e0ffebbb;
  animation:v30-ripple 1.5s ease-out both}
#worldTutorialSonar b:after{animation-delay:.42s}
@keyframes v30-echo{0%,100%{opacity:0}14%,65%{opacity:1}}
@keyframes v30-ripple{from{scale:.42}to{scale:3.4;opacity:0}}
#worldTutorialCenterAnchor{position:fixed;top:50%;left:50%;transform:translate(-50%,-50%);
  width:5px;height:5px;pointer-events:none;border-radius:50%;background:#fff9dfb3;
  box-shadow:0 0 0 1px #26373063,0 0 3px #fff9df44}
@media(max-width:600px){
  #worldTutorialRibbon{display:grid;grid-template-columns:1fr auto;gap:3px 8px;padding:5px 7px 6px 12px;font-size:13px}
  #worldTutorialRibbon button{grid-column:2;grid-row:1/3}
  #worldTutorial .v30-petals{justify-content:center}
  #worldTutorial .v30-petals i{width:6px;height:8px}
  #worldTutorialCallout{font-size:13px;gap:8px;flex-direction:column;padding:9px 12px;text-align:center}
  #worldTutorialCallout kbd{font-size:13px;padding:3px 8px}
  #worldTutorialSonar{font-size:14px}
}
@media(max-width:600px) and (max-height:800px),(max-height:540px) and (orientation:landscape){
  #worldTutorialCallout:has(.brief:not(:empty)){font-size:13px;gap:6px;padding:5px 9px 7px;flex-direction:row}
  #worldTutorialCallout:has(.brief:not(:empty)) span:first-of-type{display:none}
  #worldTutorialCallout .brief:not(:empty){display:inline}
  #worldTutorialCallout kbd{font-size:13px;padding:3px 8px}
}
@media(max-height:540px) and (orientation:landscape){
  #worldTutorialCallout:has(.brief:not(:empty)){max-width:min(430px,50vw - 96px);flex-direction:column}
  #worldTutorialSonar{max-width:min(430px,50vw + 24px);font-size:14px;gap:8px;letter-spacing:.02em}
}
@media(prefers-reduced-motion:reduce){
  #worldTutorial .v30-arrow:before,#worldTutorialSonar b:before,#worldTutorialSonar b:after{animation:none}
}`
  doc.head.append(style)
}

function freshProgress() {
  return { learned: beats.map(() => false), skipped: false, departed: false }
}

function readProgress(view: Window, runId?: string) {
  const progress = freshProgress()
  try {
    const saved = JSON.parse(view.localStorage.getItem(progressKey) ?? 'null')
    if (Number.isInteger(saved) && saved > 0 && saved <= beats.length) {
      // A legacy end cursor could also mean a skip. Do not invent lessons.
      if (saved === beats.length) progress.departed = true
      else progress.learned.fill(true, 0, saved)
    } else if (saved?.runId === runId && Array.isArray(saved?.learned)) {
      progress.learned = beats.map((_, i) => saved.learned[i] === true)
      progress.skipped = saved.skipped === true
      progress.departed = !progress.skipped && saved.departed === true
      // Earlier clients credited the vista on departure and any dew as fruit-1.
      if (saved.version !== 2) {
        if (progress.departed) progress.learned[5] = false
        progress.learned[4] = false
      }
    }
  } catch { /* Storage may be blocked in embedded browsers. */ }
  return progress
}

/** Update after positioning the camera. Sonar and the anchor outlive the six lessons. */
export class WorldTutorialController {
  private readonly view: Window
  private readonly root: HTMLElement
  private readonly guide: HTMLElement
  private readonly ribbon: HTMLElement
  private readonly callout: HTMLElement
  private readonly arrow: HTMLElement
  private readonly dot: HTMLElement
  private readonly sonar: HTMLElement
  private readonly projected = new Vector3()
  private readonly listener = new Vector3()
  private echoTimer?: number
  private fluteHeld = false
  private progress: ReturnType<typeof freshProgress>
  private step = 0
  private approachedGap = false
  private westBridgeTakeoff = false
  private bridgeGlided = false
  private shown = -1
  private lastX = 0
  private lastY = 0
  private lastFrame = 0
  private edge = false

  constructor(host: HTMLElement = document.getElementById('hud') ?? document.body,
    private readonly options: WorldTutorialOptions = {}) {
    const doc = host.ownerDocument
    this.view = doc.defaultView!
    injectStyle(doc)
    this.progress = readProgress(this.view, options.runId?.())
    this.approachedGap = this.progress.learned[0]
    this.step = this.nextStep()
    this.root = doc.createElement('div')
    this.root.id = 'worldTutorial'
    this.root.innerHTML = `
      <div class="v30-guide" hidden>
        <div id="worldTutorialRibbon">
          <span aria-live="polite"></span>
          <span class="v30-petals" aria-hidden="true">${'<i></i>'.repeat(beats.length)}</span>
          <button type="button">跳过引导</button>
        </div>
        <div id="worldTutorialCallout"><kbd></kbd><span></span><span class="brief"></span><i class="v30-arrow" aria-hidden="true"></i></div>
      </div>
      <div id="worldTutorialSonar" role="status" hidden><b aria-hidden="true">♪</b><span></span></div>
      <div id="worldTutorialCenterAnchor" aria-hidden="true" hidden></div>`
    this.guide = this.root.querySelector('.v30-guide')!
    this.ribbon = this.root.querySelector('#worldTutorialRibbon')!
    this.callout = this.root.querySelector('#worldTutorialCallout')!
    this.arrow = this.callout.querySelector('.v30-arrow')!
    this.dot = this.root.querySelector('#worldTutorialCenterAnchor')!
    this.sonar = this.root.querySelector('#worldTutorialSonar')!
    this.ribbon.querySelector('button')!.onclick = () => this.skip()
    this.setCenterAnchorVisible(options.centerAnchorDot ?? DEFAULT_COMFORT_SETTINGS.centerAnchorDot)
    host.append(this.root)
  }

  get stepIndex() { return this.step }
  get learned() { return this.progress.learned.every(Boolean) }
  get departed() { return this.progress.departed }
  get skipped() { return this.progress.skipped }
  get completed() { return this.learned || this.skipped }
  private get dismissed() { return this.departed || this.completed }
  setCenterAnchorVisible(visible: boolean) { this.dot.hidden = !visible }
  setGuideVisible(visible: boolean) {
    this.guide.hidden = !visible || this.dismissed || this.shown < 0
  }
  get achievements(): readonly boolean[] { return this.progress.learned }
  get nearAnchor() { return !this.dismissed && distance(this.listener, beats[this.step].anchor) < 28 }
  skip() {
    if (this.completed) return
    this.progress.departed = false
    this.progress.skipped = true
    this.refresh(true)
  }

  reset() {
    this.view.clearTimeout(this.echoTimer)
    this.sonar.hidden = this.guide.hidden = true
    this.guide.removeAttribute('data-quiet')
    this.ribbon.querySelector('button')!.disabled = this.guide.inert = false
    this.progress = freshProgress()
    this.step = this.lastFrame = 0
    this.fluteHeld = this.approachedGap = this.edge = false
    this.westBridgeTakeoff = this.bridgeGlided = false
    this.shown = -1
    try {
      if (this.options.canSave?.() !== false) this.view.localStorage.removeItem(progressKey)
    } catch { /* Session-only tutorial. */ }
  }

  private nextStep() {
    const { learned, skipped } = this.progress
    if (skipped) return beats.length
    const first = learned.indexOf(false)
    if (first === 1 && !this.approachedGap) return 0
    return first < 0 ? beats.length : first
  }

  private refresh(changed: boolean) {
    const next = this.nextStep()
    if (!changed && next === this.step) return
    if (changed) {
      this.shown = -1
      try {
        if (this.options.canSave?.() !== false)
          this.view.localStorage.setItem(progressKey, JSON.stringify({ version: 2, runId: this.options.runId?.(), ...this.progress }))
      } catch { /* Keep session progress. */ }
    }
    this.step = next
    if (this.departed) this.guide.hidden = true
    if (this.completed) {
      if (this.learned) this.options.onComplete?.()
      else this.options.onDismiss?.()
      this.guide.hidden = true
      this.guide.inert = true
      this.ribbon.querySelector('button')!.disabled = true
    }
  }

  private crossedGap(p: WorldTutorialSnapshot) {
    const lateral = Math.abs(p.z - springCanal.z)
    if (p.riding || p.mode === 'swim' || p.y < 2.8 || lateral > beats[1].triggerRadius + 2 || p.x < -718) {
      this.westBridgeTakeoff = this.bridgeGlided = false
      return false
    }
    if (p.x <= -696.5 && lateral <= 6.5 && p.y >= 3.8) {
      this.westBridgeTakeoff = true
      this.bridgeGlided = false
    }
    if (!this.westBridgeTakeoff) return false
    // Glide distance resets on touchdown, so retain the crossing until the east lip.
    if (p.x > -697 && p.x < -681 && p.y >= 3 && (p.mode === 'glide' || (p.glideDistance ?? 0) > 2.5))
      this.bridgeGlided = true
    if (!this.bridgeGlided || p.mode === 'climb' || p.x < springCanal.right || p.y < 3.85) return false
    if (p.mode !== 'walk' && !(p.mode === 'glide' && p.x >= springCanal.right + .15 && p.y >= 4.05)) return false
    this.westBridgeTakeoff = this.bridgeGlided = false
    return true
  }

  private learn(p: WorldTutorialSnapshot) {
    const [, , wall, mill, , vista] = beats
    const { learned } = this.progress
    const collected = p.collectedIds
    const departing = p.x > -540 || (p.riding && distance(p, docks[0].berth) > 16)
    const returned = !p.riding && p.x < -560 && Math.abs(p.z - 420) < 96
    const onFoot = !p.riding && p.mode === 'walk'
    // Keep the walking prompt on the initial approach only, never on a return trip.
    this.approachedGap ||= this.departed || p.x >= -718
    const facts = [
      p.surfing || p.speed >= 5 || distance(p, SPAWN_V3) >= 6,
      this.crossedGap(p),
      (onFoot || p.climbed) && p.x >= wall.anchor.x && p.y >= wall.anchor.y &&
        distance(p, wall.anchor) <= wall.triggerRadius,
      p.windmillAwake ?? (p.flutePlayed && distance(p, mill.anchor) <= 6 && Math.abs(p.y - mill.anchor.y) < 6),
      collected?.has('fruit-1') === true,
      onFoot && Math.abs(p.y - vista.anchor.y) <= 2 && distance(p, vista.anchor) <= 10,
    ]
    let changed = false
    facts.forEach((met, i) => {
      if (met && !learned[i]) { learned[i] = true; changed = true }
    })
    // The last invitation explicitly offers sailing as well as the vista.
    if (departing && !this.departed && learned.slice(0, 5).every(Boolean) && !learned[5]) {
      learned[5] = true
      changed = true
    }
    const away = !this.learned && (departing || (this.departed && !returned))
    changed ||= away !== this.departed
    this.progress.departed = away
    this.refresh(changed)
  }

  private showBeat() {
    const beat = beats[this.step]
    this.ribbon.querySelector('span')!.textContent = `🌸 春水初航 ${beat.order}/${beats.length} · ${beat.title}`
    this.ribbon.querySelectorAll('i').forEach((petal, i) => {
      petal.className = i === this.step ? 'current' : this.progress.learned[i] ? 'lit' : ''
    })
    this.callout.querySelector('kbd')!.textContent = beat.keyBadge
    this.callout.querySelector('span')!.textContent = beat.worldPrompt
    this.callout.querySelector('.brief')!.textContent = this.step === 0 ? '漫步樱渠 · 按住轻跑'
      : this.step === 1 ? '跃起后长按，滑过断桥' : ''
    this.guide.hidden = false
    this.shown = this.step
  }

  private listen(p: WorldTutorialSnapshot, camera: Camera) {
    if (p.collectedCount > 0 && !p.collectedIds) return
    // worldFruitSites resolves HIDDEN_WIND_DEW_SITES against the same bridge
    // shelves, terrain and absolute sky heights as the pickup collision test.
    let best = 95
    let found: typeof worldFruitSites[number] | undefined
    for (const site of worldFruitSites) {
      if (p.collectedIds?.has(site.id)) continue
      const distance = this.listener.distanceTo(site)
      if (distance <= best) {
        best = distance
        found = site
      }
    }
    if (!found) return
    this.triggerSonarVisualHint(found, found.title)
    const m = camera.matrixWorld.elements
    this.options.onSonar?.(found.x - p.x, found.z - p.z, Math.atan2(-m[8], m[10]), found.chimeMidi)
  }

  triggerSonarVisualHint(targetWorldPos: Vec3, title: string) {
    const dx = targetWorldPos.x - this.listener.x, dz = targetWorldPos.z - this.listener.z
    const bearing = Math.round(Math.atan2(dx, -dz) * 4 / Math.PI)
    const from = Math.hypot(dx, dz) < 1 ? '近旁' : directions[(bearing + 8) % 8] + '侧'
    this.sonar.querySelector('span')!.textContent = `${from}·${title}传来清脆风铃回响…`
    this.view.clearTimeout(this.echoTimer)
    this.sonar.hidden = false
    for (const animation of this.sonar.getAnimations?.({ subtree: true }) ?? []) {
      animation.currentTime = 0
      animation.play()
    }
    this.echoTimer = this.view.setTimeout(() => {
      this.sonar.hidden = true
      this.echoTimer = undefined
    }, sonarDuration)
  }

  update(player: WorldTutorialSnapshot, camera: Camera) {
    if (!this.completed) this.learn(player)
    this.listener.copy(player)
    const played = player.flutePlayed && (player.flutePulse || !this.fluteHeld)
    this.fluteHeld = player.flutePlayed
    if (this.dismissed && !played && this.sonar.hidden) return
    camera.updateWorldMatrix(true, false)
    if (played) this.listen(player, camera)
    const changed = this.shown !== this.step
    if (!this.dismissed && changed) this.showBeat()
    const panels: Panel[] = []
    const reserve = (el: HTMLElement | null) => {
      if (!el || el.hidden) return
      const rect = el.getBoundingClientRect()
      if (rect.height <= 0) return
      const style = this.view.getComputedStyle(el)
      if (style.visibility === 'hidden' || Number(style.opacity || 1) <= .05) return
      panels.push(rect)
      return rect
    }
    const doc = this.root.ownerDocument
    const toast = reserve(doc.getElementById('toast'))
    const action = reserve(doc.getElementById('action'))
    const hint = reserve(doc.getElementById('hint'))
    // Keep the requested echo and the usable action. Pause the lesson without
    // changing its progress or moving the rest of the HUD during the echo.
    this.guide.toggleAttribute('data-quiet', !!toast || (!!action && !this.sonar.hidden))
    reserve(this.ribbon)
    reserve(doc.querySelector('#hud aside'))
    reserve(doc.querySelector('#hud .location'))
    for (const id of ['direction', 'caption', 'wish', 'meter', 'staminaWheel']) reserve(doc.getElementById(id))
    const cue = reserve(doc.getElementById('ringCue'))
    if (!this.sonar.hidden) {
      // Stay docked even when the echo source is above or behind the camera.
      const height = this.view.innerHeight
      let floor = height - Math.min(action?.top ?? height, hint?.top ?? height) + 12
      if (cue && cue.top > height / 2 && cue.left < this.sonar.getBoundingClientRect().right + 12)
        floor = Math.max(floor, Math.min(height / 2 - this.sonar.offsetHeight, height - cue.top + 12))
      this.sonar.style.setProperty('--sonar-floor', floor + 'px')
      panels.push(this.sonar.getBoundingClientRect())
    }
    if (!this.dismissed) this.position(camera, panels, changed)
  }

  private position(camera: Camera, panels: Panel[], snap: boolean) {
    const el = this.callout, foreground = this.step === 0
    const w = this.view.innerWidth / 2, h = this.view.innerHeight / 2
    el.style.display = ''
    const rect = el.getBoundingClientRect()
    const halfX = Math.ceil(rect.width) / 2, halfY = Math.ceil(rect.height) / 2
    const limitX = Math.max(1, w - halfX - 24), bottom = Math.max(1, h - halfY - 24)
    // Reserve the feet and the lower bird before smoothing, including on narrow screens.
    const protect = (at: Vec3, rx: number, ry: number) => {
      const point = this.projected.copy(at).project(camera)
      if (Math.abs(point.z) > 1 || Math.abs(point.x) > 1 || Math.abs(point.y) > 1) return
      const x = w * (1 + point.x), y = h * (1 - point.y)
      panels.push({ left: x - rx, right: x + rx, top: y - ry, bottom: y + ry })
    }
    if (this.step <= 1) {
      protect(this.listener, 64, Math.min(28, h * .06))
      protect({ x: this.listener.x, y: this.listener.y + .72, z: this.listener.z }, 82, Math.min(62, h * .12))
      protect({ x: this.listener.x, y: this.listener.y + 1.38, z: this.listener.z }, 78, Math.min(56, h * .11))
    }
    if (this.step === 1) {
      for (const zOff of [-2.4, 0, 2.4])
        protect({ x: gapBird.x, y: gapBird.y, z: gapBird.z + zOff }, 68, 36)
    }
    const v = this.projected.copy(beats[this.step].anchor).applyMatrix4(camera.matrixWorldInverse)
    const front = v.z < -1e-5
    // Behind the eye, don't divide through negative perspective W and mirror left/right.
    if (front) v.applyMatrix4(camera.projectionMatrix)
    else {
      const m = camera.projectionMatrix.elements
      v.set(v.x * m[0], v.y * m[5], 0)
    }
    const edge = !front || Math.abs(v.x) > 1 || Math.abs(v.y) > 1 || Math.abs(v.z) > 1
    let dx = v.x * w, dy = -v.y * h
    if (edge && Math.abs(dx) + Math.abs(dy) < .001) dy = 1
    const targetX = w + dx, targetY = h + dy
    if (foreground || this.step === 1) {
      dx = Math.min(limitX, halfX + (this.step === 1 ? 116 : 72))
      dy = Math.min(bottom, h * (this.step === 1 ? .58 : .6))
    } else if (edge) {
      const extent = Math.max(Math.abs(dx) / limitX, Math.abs(dy) / bottom)
      dx /= extent
      dy /= extent
    } else {
      dx = MathUtils.clamp(dx, -limitX, limitX)
      const offset = halfY + 22
      dy = MathUtils.clamp(dy + (this.step === 1 ? offset + 26 : dy - offset < -bottom ? offset : -offset), -bottom, bottom)
    }
    const now = this.view.performance.now()
    const alpha = foreground || snap || edge || this.edge ? 1 : 1 - Math.exp(-.023 * (now - this.lastFrame))
    this.lastFrame = now
    this.edge = edge
    const x = MathUtils.lerp(this.lastX, w + dx, alpha), y = MathUtils.lerp(this.lastY, h + dy, alpha)
    const point = clearPosition(x, y, halfX, halfY, w * 2, h * 2, panels, foreground)
    // A very short viewport may not have any safe slot. Retry on the next frame.
    if (!point) {
      el.style.display = 'none'
      return
    }
    this.lastX = point.x
    this.lastY = point.y
    const turn = edge ? Math.atan2(-v.y * h, v.x * w) : Math.atan2(targetY - point.y, targetX - point.x)
    const ax = Math.cos(turn), ay = Math.sin(turn)
    const reach = 1 / Math.max(Math.abs(ax) / (halfX + 3), Math.abs(ay) / (halfY + 3))
    this.arrow.style.transform = `translate(${ax * reach}px,${ay * reach}px) rotate(${turn}rad)`
    el.style.transform = `translate3d(${point.x}px,${point.y}px,0)`
  }

  dispose() {
    this.view.clearTimeout(this.echoTimer)
    this.root.remove()
  }
}
