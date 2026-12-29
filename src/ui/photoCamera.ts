import { Euler, MathUtils, Quaternion, Vector3, type PerspectiveCamera } from 'three'
import type { Expedition } from '../game/expedition'
import { inspectViewfinder, ViewfinderBuffer, type ViewfinderOptions } from '../game/photoRecognition'
import { region } from '../world/archipelagoV2'
import { PAINTERLY_STYLES } from '../game/v25Contracts'
import type { PhotoAvatarPose, PhotoCommissionId, WildlifeId } from '../game/v26Contracts'
import type { GamepadFrame } from '../input/gamepadAndPointer'

export interface PhotoFrameInfo {
  title?: string
  badge?: string
  /** Unit coordinates measured from the top left, matching PhotoSubject. */
  screenX?: number
  screenY?: number
  wildlife: WildlifeId[]
  commissions: PhotoCommissionId[]
}

export interface PhotoCameraOptions {
  inspectFrame?: (camera: PerspectiveCamera) => PhotoFrameInfo | undefined
  onPhotoCaptured?: (payload: { dataUrl: string; thumbUrl?: string; title: string; frameInfo?: PhotoFrameInfo }) => string | void
  onPoseChange?: (pose: PhotoAvatarPose) => void
  host?: HTMLElement
  getCanvas: () => HTMLCanvasElement
  getStyleName: () => string
  cycleStyle: () => string
  getMeta: () => { island: string; area: string; moodLabel: string }
}

/** Spread into createPhotoCamera alongside the renderer and pose callbacks.
 * Keep recognition side-effect free until a PNG has actually been exported. */
export function journeyPhotoCallbacks(journey: Expedition, liveSightings: ViewfinderOptions['liveSightings']) {
  const badges = { wildlife: '生灵留影', commission: '写生委托', landmark: '风景留影' }
  const buffer = new ViewfinderBuffer()
  const preview: PhotoFrameInfo = { wildlife: buffer.result.matchedWildlife, commissions: buffer.result.matchedCommissions }
  let query: ViewfinderOptions | undefined
  return {
    inspectFrame(camera) {
      query ??= { camera, liveSightings, mood: journey.mood, ...region(journey.player) }
      query.camera = camera
      query.mood = journey.mood
      const subject = inspectViewfinder(query, buffer).primarySubject
      if (!subject) return
      preview.title = subject.title
      preview.badge = badges[subject.kind]
      preview.screenX = subject.screenX
      preview.screenY = subject.screenY
      return preview
    },
    onPhotoCaptured({ frameInfo, thumbUrl, title }) {
      const { newWildlife, newCommissions, photoSaved } = journey.recordPhotograph({
        title, area: region(journey.player).area, mood: journey.mood, dataUrl: thumbUrl,
        wildlife: frameInfo?.wildlife ?? [], commissions: frameInfo?.commissions ?? [],
      })
      if (!journey.saved) return '已生成 PNG。' + journey.saveWarning
      if (!photoSaved) return '已导出 PNG，但浏览器相册存储已满未能贴入手账'
      return [
        ...newWildlife.map(s => '新收录生灵：' + s.name + '！'),
        ...newCommissions.map(c => '完成' + c.client + '写生委托：《' + c.title + '》！'),
      ].join('　') || '已生成 PNG，贴入留影帖'
    },
  } satisfies Pick<PhotoCameraOptions, 'inspectFrame' | 'onPhotoCaptured'>
}

const { clamp, degToRad } = MathUtils
const caption = (meta: ReturnType<PhotoCameraOptions['getMeta']>) => meta.area || meta.island
const movement = ['KeyW', 'KeyS', 'KeyA', 'KeyD', 'ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'KeyQ', 'KeyE']

/** The picture is full bleed. Paper obscures the same margins as the preview,
 * so switching the border never changes the lens or stretches the scenery. */
function printFrame(ctx: CanvasRenderingContext2D, w: number, h: number, meta: ReturnType<PhotoCameraOptions['getMeta']>, title: string) {
  const unit = Math.min(w, h) / 100
  ctx.fillStyle = '#fff4d9'
  ctx.beginPath()
  ctx.rect(0, 0, w, h)
  const edge = (x: number, y: number, dx: number, dy: number) => {
    const count = Math.ceil(Math.hypot(dx, dy) / (unit * .65))
    for (let i = 0; i <= count; i++) {
      const ripple = unit * (.09 * Math.sin(i * 2.83) + .13 * Math.sin(i * .38))
      ctx.lineTo(x + dx * i / count + (dy ? ripple : 0), y + dy * i / count + (dx ? ripple : 0))
    }
  }
  const b = unit * 2.2, bottom = h - unit * 9
  ctx.moveTo(b, b)
  edge(b, b, w - b * 2, 0)
  edge(w - b, b, 0, bottom - b)
  edge(w - b, bottom, b * 2 - w, 0)
  edge(b, bottom, 0, b - bottom)
  ctx.closePath()
  ctx.fill('evenodd')
  ctx.textBaseline = 'middle'
  ctx.fillStyle = '#284e48'
  ctx.font = `600 ${3.85 * unit}px KaiTi, STKaiti, serif`
  ctx.fillText(title, b * 1.55, h - 4.45 * unit, w - 33 * unit)
  ctx.fillStyle = '#765842'
  ctx.font = `${2.7 * unit}px SimSun, serif`
  ctx.textAlign = 'right'
  ctx.fillText(meta.moodLabel, w - 12 * unit, h - 4.45 * unit, unit * 15)
  ctx.save()
  ctx.translate(w - 6.5 * unit, h - 4.5 * unit)
  ctx.rotate(degToRad(-6))
  ctx.fillStyle = '#b33725'
  ctx.fillRect(-3.15 * unit, -3.15 * unit, 6.3 * unit, 6.3 * unit)
  ctx.strokeStyle = '#fff4d9'
  ctx.lineWidth = unit * .14
  ctx.strokeRect(-2.78 * unit, -2.78 * unit, unit * 5.56, unit * 5.56)
  ctx.fillStyle = '#fff4d9'
  ctx.textAlign = 'center'
  ctx.font = `bold ${2.5 * unit}px KaiTi, serif`
  ctx.fillText('汐風', 0, 0)
  ctx.restore()
}

export function createPhotoCamera(options: PhotoCameraOptions) {
  const host = options.host ?? document.body
  const doc = host.ownerDocument, win = doc.defaultView!
  const overlay = doc.createElement('section')
  overlay.className = 'photo-camera'
  overlay.hidden = true
  overlay.tabIndex = -1
  overlay.setAttribute('aria-label', '和纸写生相机')
  overlay.innerHTML = `<div class="photo-paper"><div class="photo-inscription">
    <b></b><small></small><i>汐風</i></div></div><div class="photo-thirds" aria-hidden="true"></div>
    <div class="photo-reticle" aria-hidden="true" hidden style="position:absolute;pointer-events:none;transform:translate(-50%,-50%);width:clamp(72px,14vmin,138px);color:#ffe397;filter:drop-shadow(0 1px 2px #412b10)">
      <svg viewBox="0 0 100 84" fill="currentColor" style="display:block">
        <path d="M3 28Q1 13 4 4Q13 1 29 4L7 7ZM71 4Q87 1 96 4Q99 13 97 28L93 7ZM3 56Q1 71 4 80Q13 83 29 80L7 77ZM71 80Q87 83 96 80Q99 71 97 56L93 77Z"/>
        <path d="M45 4L50 1L55 4L50 7ZM45 80L50 77L55 80L50 83Z"/>
      </svg>
      <span style="position:absolute;left:50%;transform:translateX(-50%);top:105%;white-space:nowrap;font:600 clamp(13px,2.1vmin,18px) var(--hand);text-shadow:0 1px 4px #30230e"></span>
    </div>
    <div class="photo-tools">
      <button data-photo="style" title="${PAINTERLY_STYLES.map(s => s.name).join(' / ')}"><kbd>F1</kbd> <span></span></button>
      <button data-photo="out" aria-label="拉远">−</button><output></output><button data-photo="in" aria-label="拉近">＋</button>
      <button data-photo="frame"><kbd>H</kbd> 纸边</button><button data-photo="grid"><kbd>G</kbd> 三分线</button>
      <button data-photo="pose" aria-pressed="false"><kbd>C</kbd> 禾风招手</button>
      <button data-photo="avatar" aria-pressed="false"><kbd>V</kbd> 纯景空镜</button>
      <button data-photo="exit">退出 <kbd>Esc</kbd></button>
    </div>
    <div class="photo-actions"><small>WASD 移动　方向键或拖动转向　滚轮 / Q E 变焦</small>
      <button data-photo="capture">盖戳留影 (导出 PNG)</button><span role="status"></span></div>`
  host.append(overlay)
  const find = (selector: string) => overlay.querySelector<HTMLElement>(selector)!
  const button = (key: string) => find(`[data-photo="${key}"]`)
  const status = find('[role="status"]')
  const help = find('.photo-actions small'), keyboardHelp = help.textContent
  const gamepadHelp = '左杆移动　右杆转向　LT / RT 变焦　LB 画风　RB 纸边 / 三分线　A / X 留影　Y 姿势　B 退出'
  const styleLabel = find('[data-photo="style"] span'), fovLabel = find('output')
  const reticle = find('.photo-reticle'), focusName = find('.photo-reticle span'), inscription = find('.photo-inscription b')
  const state = { active: false, pose: 'normal' as PhotoAvatarPose, offset: new Vector3(), yawOffset: 0, pitchOffset: 0, fov: 50, showFrame: true, showRuleOfThirds: false }
  const origin = new Vector3(), rotation = new Quaternion(), angles = new Euler(0, 0, 0, 'YXZ')
  const deltaRotation = new Quaternion(), appliedOffset = new Vector3()
  let appliedYaw = NaN, appliedPitch = NaN, appliedFov = NaN, appliedAspect = NaN
  let updateNumber = 0, inspectedAt: CSSNumberish | null = null
  let camera: PerspectiveCamera | undefined, initialFov = 50, priorFocus: HTMLElement | null
  let drag: { id: number; x: number; y: number } | undefined
  let captureFrame: number | undefined
  const held = new Set<string>()

  function setPose(pose: PhotoAvatarPose) {
    if (state.pose === pose) return
    state.pose = pose
    inspectedAt = null
    button('pose').setAttribute('aria-pressed', String(pose === 'wave'))
    button('avatar').setAttribute('aria-pressed', String(pose === 'hidden'))
    options.onPoseChange?.(pose)
  }
  function cyclePose() {
    setPose(state.pose === 'normal' ? 'wave' : state.pose === 'wave' ? 'hidden' : 'normal')
  }
  let areaTitle = '', lastName: string | undefined, lastBadge: string | undefined
  let reticleX = NaN, reticleY = NaN
  function inspect() {
    const info = camera && options.inspectFrame?.(camera)
    const name = info?.title
    const badge = info?.badge ?? (info?.wildlife.length ? '生灵留影' : info?.commissions.length ? '写生委托' : '风景留影')
    if (name !== lastName || badge !== lastBadge) {
      inscription.textContent = name ? '「' + badge + ' · ' + name + '」' : areaTitle
      lastName = name
      lastBadge = badge
    }
    if (reticle.hidden !== !name) reticle.hidden = !name
    if (name) {
      if (focusName.textContent !== name) focusName.textContent = name
      const x = info.screenX ?? .5, y = info.screenY ?? .5
      if (x !== reticleX) reticle.style.left = (reticleX = x) * 100 + '%'
      if (y !== reticleY) reticle.style.top = (reticleY = y) * 100 + '%'
    }
    return info
  }

  // Bind once to a frozen world pose. Always derive from that pose, even if
  // the game calls apply() every frame. Never accumulate transform errors.
  function apply(lens = camera) {
    if (!state.active || !lens) return
    if (lens !== camera) {
      camera = lens
      origin.copy(lens.position)
      rotation.copy(lens.quaternion)
      initialFov = lens.fov
      appliedYaw = NaN
    }
    // The host may apply once during input, once in update and again at draw.
    // A stationary camera still needs a fresh wildlife/light check next frame.
    const frame = doc.timeline?.currentTime ?? updateNumber
    const changed = appliedYaw !== state.yawOffset || appliedPitch !== state.pitchOffset ||
      appliedFov !== state.fov || appliedAspect !== lens.aspect || !appliedOffset.equals(state.offset)
    if (!changed && inspectedAt === frame) return
    if (changed) {
      appliedOffset.copy(state.offset)
      appliedYaw = state.yawOffset
      appliedPitch = state.pitchOffset
      appliedFov = state.fov
      appliedAspect = lens.aspect
      lens.quaternion.copy(rotation).multiply(deltaRotation.setFromEuler(angles.set(-appliedPitch, -appliedYaw, 0)))
      lens.position.copy(appliedOffset).applyQuaternion(rotation).add(origin)
      if (lens.fov !== appliedFov) {
        lens.fov = appliedFov
        lens.updateProjectionMatrix()
      }
      lens.updateMatrixWorld()
    }
    inspectedAt = frame
    inspect()
  }
  function refresh(styleName = options.getStyleName()) {
    const meta = options.getMeta()
    areaTitle = caption(meta)
    if (!lastName) inscription.textContent = areaTitle
    find('.photo-inscription small').textContent = meta.moodLabel
    find('.photo-paper').hidden = !state.showFrame
    find('.photo-thirds').hidden = !state.showRuleOfThirds
    button('frame').setAttribute('aria-pressed', String(state.showFrame))
    button('grid').setAttribute('aria-pressed', String(state.showRuleOfThirds))
    styleLabel.textContent = styleName
    fovLabel.textContent = Math.round(state.fov) + '°'
    overlay.classList.toggle('borderless', !state.showFrame)
  }
  function open(lens?: PerspectiveCamera) {
    if (state.active) return
    priorFocus = doc.activeElement as HTMLElement | null
    state.active = true
    state.offset.set(0, 0, 0)
    state.pitchOffset = state.yawOffset = 0
    state.fov = clamp(lens?.fov ?? 50, 28, 68)
    overlay.hidden = false
    status.textContent = ''
    help.textContent = keyboardHelp
    overlay.focus({ preventScroll: true })
    refresh()
    if (lens) apply(lens)
    else inspect()
  }
  function release() { held.clear(); drag = undefined }
  function close() {
    if (!state.active) return
    if (captureFrame !== undefined) win.cancelAnimationFrame(captureFrame)
    captureFrame = undefined
    release()
    if (camera) {
      camera.position.copy(origin)
      camera.quaternion.copy(rotation)
      camera.fov = initialFov
      camera.updateProjectionMatrix()
      camera.updateMatrixWorld()
      camera = undefined
    }
    setPose('normal')
    state.active = false
    reticle.hidden = true
    overlay.hidden = true
    priorFocus?.focus?.({ preventScroll: true })
  }
  function zoom(delta: number) { rotate(0, 0, delta) }
  function rotate(dx: number, dy: number, fovDelta = 0) {
    if (fovDelta) {
      state.fov = clamp(state.fov + fovDelta, 28, 68)
      fovLabel.textContent = Math.round(state.fov) + '°'
    }
    state.yawOffset += dx
    state.pitchOffset = clamp(state.pitchOffset + dy, -1.35, 1.35)
    apply()
  }
  // Consume the host's single edge-triggered frame. No second navigator poll.
  function handleGamepad(pad: GamepadFrame, dt = 1 / 60) {
    if (!state.active || !pad.connected) return
    if (pad.exitPressed || pad.menuPressed || pad.photoPressed) { close(); return }
    if (help.textContent !== gamepadHelp) help.textContent = gamepadHelp
    const step = Number.isFinite(dt) ? clamp(dt, 0, .1) : 0
    state.offset.x = clamp(state.offset.x + pad.right * step * 3.2, -4.5, 4.5)
    state.offset.z = clamp(state.offset.z - pad.forward * step * 3.2, -4.5, 4.5)
    if (pad.framePressed) {
      state.showFrame = !state.showFrame
      state.showRuleOfThirds = !state.showRuleOfThirds
    }
    if (pad.stylePressed || pad.framePressed) {
      // Some hosts consume the global style shortcut before forwarding the frame.
      const style = options.getStyleName()
      refresh(pad.stylePressed && style === styleLabel.textContent ? options.cycleStyle() : style)
    }
    if (pad.posePressed) cyclePose()
    rotate(pad.lookDx, pad.lookDy, (pad.leftTrigger - pad.rightTrigger) * step * 32)
    if (pad.shutterPressed) requestPhoto()
  }
  function update(dt: number, pad?: GamepadFrame) {
    if (!state.active || !Number.isFinite(dt)) return
    updateNumber++
    if (pad) handleGamepad(pad, dt)
    if (!state.active || !held.size) return
    const axis = (a: string, b: string) => Number(held.has(a)) - Number(held.has(b))
    const step = clamp(dt, 0, .1)
    state.offset.x = clamp(state.offset.x + axis('KeyD', 'KeyA') * step * 3, -4.5, 4.5)
    state.offset.z = clamp(state.offset.z + axis('KeyS', 'KeyW') * step * 3, -4.5, 4.5)
    rotate(axis('ArrowRight', 'ArrowLeft') * step * 1.45, axis('ArrowDown', 'ArrowUp') * step * 1.05,
      axis('KeyQ', 'KeyE') * step * 32)
  }

  function makeThumbnail(source: HTMLCanvasElement) {
    try {
      const print = doc.createElement('canvas')
      print.width = 160
      print.height = 90
      const ctx = print.getContext('2d')
      if (!ctx) return
      const scale = Math.min(160 / source.width, 90 / source.height)
      const w = source.width * scale, h = source.height * scale
      ctx.fillStyle = '#fff4d9'
      ctx.fillRect(0, 0, 160, 90)
      ctx.drawImage(source, (160 - w) / 2, (90 - h) / 2, w, h)
      return print.toDataURL('image/jpeg', .76)
    } catch { return undefined }
  }

  /** Call immediately after drawing when the WebGL buffer is not preserved. */
  function capturePNG(): string | undefined {
    try {
      const live = options.getCanvas(), { width, height } = live
      if (!width || !height) throw Error('empty canvas')
      const out = doc.createElement('canvas')
      out.width = width
      out.height = height
      const ctx = out.getContext('2d')
      if (!ctx) throw Error('no 2D context')
      ctx.drawImage(live, 0, 0, width, height)
      const info = inspect(), title = inscription.textContent!
      if (state.showFrame) printFrame(ctx, width, height, options.getMeta(), title)
      const url = out.toDataURL('image/png')
      if (!url.startsWith('data:image/png')) throw Error('invalid PNG')
      const link = doc.createElement('a')
      link.href = url
      link.download = 'shiokaze-' + new Date().toISOString().replace(/[:.]/g, '-') + '.png'
      link.click()
      try {
        const message = options.onPhotoCaptured?.({ dataUrl: url, thumbUrl: makeThumbnail(out), title: info?.title || title, frameInfo: info })
        status.textContent = message || '已生成 PNG'
      } catch { status.textContent = '已生成 PNG，留影帖未能更新' }
      return url
    } catch {
      status.textContent = '留影失败，请稍后重试'
      return undefined
    }
  }
  function requestPhoto() {
    if (captureFrame !== undefined) return
    // Queue after the game's already scheduled draw, before compositing.
    if (!win.requestAnimationFrame) { capturePNG(); return }
    captureFrame = win.requestAnimationFrame(() => { captureFrame = undefined; capturePNG() })
  }
  const actions: Record<string, () => void> = {
    F1: () => refresh(options.cycleStyle()),
    KeyH: () => { state.showFrame = !state.showFrame; refresh() },
    KeyG: () => { state.showRuleOfThirds = !state.showRuleOfThirds; refresh() },
    KeyC: () => setPose(state.pose === 'wave' ? 'normal' : 'wave'),
    KeyV: () => setPose(state.pose === 'hidden' ? 'normal' : 'hidden'),
    Enter: requestPhoto, Space: requestPhoto, Escape: close, KeyP: close,
  }
  function keydown(event: KeyboardEvent) {
    if (!state.active || event.ctrlKey || event.altKey || event.metaKey) return
    const code = event.code
    if (!Object.hasOwn(actions, code) && !movement.includes(code)) return
    event.preventDefault()
    event.stopImmediatePropagation()
    if (event.repeat) return
    help.textContent = keyboardHelp
    if (movement.includes(code)) {
      held.add(code)
      update(.05)
    } else actions[code]()
  }
  function keyup(event: KeyboardEvent) { held.delete(event.code) }
  button('exit').onclick = close
  button('style').onclick = actions.F1
  button('pose').onclick = actions.KeyC
  button('avatar').onclick = actions.KeyV
  button('frame').onclick = actions.KeyH
  button('grid').onclick = actions.KeyG
  button('in').onclick = () => zoom(-3)
  button('out').onclick = () => zoom(3)
  button('capture').onclick = requestPhoto
  overlay.onwheel = event => {
    event.preventDefault()
    event.stopPropagation()
    zoom(Math.sign(event.deltaY) * 3)
  }
  overlay.onpointerdown = event => {
    if (event.button !== 0 || (event.target as Element).closest('button')) return
    drag = { id: event.pointerId, x: event.clientX, y: event.clientY }
    overlay.setPointerCapture?.(event.pointerId)
  }
  overlay.onpointermove = event => {
    if (!drag || drag.id !== event.pointerId) return
    rotate((event.clientX - drag.x) * .005, (event.clientY - drag.y) * .004)
    drag.x = event.clientX
    drag.y = event.clientY
  }
  overlay.onpointerup = overlay.onpointercancel = overlay.onlostpointercapture = () => { drag = undefined }
  win.addEventListener('keydown', keydown, true)
  win.addEventListener('keyup', keyup, true)
  win.addEventListener('blur', release)
  function dispose() {
    close()
    win.removeEventListener('keydown', keydown, true)
    win.removeEventListener('keyup', keyup, true)
    win.removeEventListener('blur', release)
    overlay.remove()
  }
  return {
    state, overlay, get active() { return state.active }, get pose() { return state.pose },
    open, close, toggle(lens?: PerspectiveCamera) { if (state.active) close(); else open(lens) },
    apply, update, rotate, zoom, setPose, cyclePose, handleGamepad, capturePNG, dispose,
  }
}
