import { MathUtils, Vector3, type Camera } from 'three'
import type { PlayerPhysics } from '../player/playerPhysics'

type StaminaState = Pick<PlayerPhysics, 'x' | 'y' | 'z' | 'mode' | 'fluff' | 'capacity' | 'available' | 'dew'>
  & { exhausted?: boolean }

// Only whole units can pay for a spin. The HUD also shows the climb reserve.
export const staminaCount = (fluff: number, units = 1) => Math.max(0, Math.floor(fluff * units) / units)

const turn = Math.PI * 2, gap = .105, hold = .85, fade = .2
const point = (angle: number) => `${36 + 28 * Math.sin(angle)} ${36 - 28 * Math.cos(angle)}`

function segment(index: number, capacity: number) {
  const start = index * turn / capacity + gap / 2, end = (index + 1) * turn / capacity - gap / 2
  const arc = `M${point(start)} A28 28 0 ${end - start > Math.PI ? 1 : 0} 1 ${point(end)}`
  // A normalized path keeps the same fill calculation for a single long arc and sixteen short ones.
  return `<g class="wheel-segment">
    <path class="wheel-track" d="${arc}"/>
    <path class="wheel-trail" d="${arc}" pathLength="100" stroke-dasharray="100 100"/>
    <path class="wheel-fill" d="${arc}" pathLength="100" stroke-dasharray="100 100"/>
  </g>`
}

/** A second, transient display. All deadlines use the game's absolute simulation time. */
export class StaminaWheel {
  private readonly shoulder = new Vector3()
  private segments: SVGGElement[] = []
  private edge!: SVGPathElement
  private count!: Text
  private fullSince?: number
  private flashUntil = -Infinity
  private pendingFlash = false
  private previousTime?: number
  private previousAvailable?: number
  private dewUntil = -Infinity
  private lastFill = -1
  private lastAvailable = -1

  constructor(private readonly host: HTMLElement = document.getElementById('staminaWheel')!) {
    host.hidden = true
  }

  reset() {
    this.flashUntil = this.dewUntil = -Infinity
    this.pendingFlash = false
    this.fullSince = this.previousTime = this.previousAvailable = undefined
    this.lastFill = this.lastAvailable = -1
    this.host.classList.remove('low', 'empty')
    this.host.style.opacity = '0'
    this.host.hidden = true
  }

  flashEmpty(seconds = this.previousTime) {
    this.pendingFlash = seconds === undefined
    if (seconds !== undefined) this.flashUntil = seconds + .6
    this.host.classList.add('low', 'empty')
    this.host.hidden = false
    this.host.style.opacity = '1'
    if (this.lastAvailable >= 0) this.paint(0, this.lastAvailable)
    this.fullSince = undefined
  }

  update(player: StaminaState, camera: Camera, seconds: number) {
    if (this.previousTime !== undefined && seconds < this.previousTime) this.reset()
    this.previousTime = seconds
    if (this.pendingFlash) this.flashEmpty(seconds)
    const { mode, fluff, available, dew, capacity } = player
    if (this.previousAvailable !== undefined && available < this.previousAvailable && dew >= 1)
      this.dewUntil = seconds + 1.1
    this.previousAvailable = available
    const inFlight = mode === 'climb' || mode === 'air' || mode === 'glide'
    const exhausted = !!player.exhausted || (available > 0 && fluff <= 0) || (inFlight && fluff <= .06)
    const empty = exhausted || seconds < this.flashUntil
    const active = mode === 'climb' || fluff < available - .01 || empty
    const host = this.host
    if (host.hidden && !active && seconds >= this.dewUntil) return
    if (host.hidden) host.hidden = false

    // Allow a brief refill hold, without adding another hold after a dew alert.
    let opacity = 1
    if (!active && fluff >= available) {
      this.fullSince ??= seconds
      const until = Math.max(this.dewUntil, this.fullSince + hold + fade)
      opacity = 1 - MathUtils.smoothstep(seconds, until - fade, until)
      if (opacity === 0) host.hidden = true
    } else this.fullSince = undefined
    if (host.style.opacity !== String(opacity)) host.style.opacity = String(opacity)
    if (host.hidden) return

    host.classList.toggle('low', empty || fluff <= Math.min(.85, capacity * .3))
    host.classList.toggle('empty', empty)
    this.position(player, camera)
    if (this.segments.length !== capacity) this.build(capacity)
    this.paint(empty ? 0 : fluff, available)
  }

  private position(player: StaminaState, camera: Camera) {
    const { innerWidth: width, innerHeight: height } = this.host.ownerDocument.defaultView!
    camera.updateWorldMatrix(true, false)
    const p = this.shoulder.set(player.x, player.y + 1.15, player.z).applyMatrix4(camera.matrixWorldInverse)
    // Camera-space Z works for both perspective and orthographic cameras, even on the eye plane.
    if (p.z < -1e-5) p.applyMatrix4(camera.projectionMatrix)
    else p.set(0, 0, 0)
    const insetX = Math.min(width / 2, Math.max(38, width * .07))
    const insetY = Math.min(height / 2, Math.max(38, height * .07))
    const sx = (1 + p.x) * width / 2, sy = (1 - p.y) * height / 2
    const clampX = (v: number) => MathUtils.clamp(Math.round(v), insetX, width - insetX)
    const clampY = (v: number) => MathUtils.clamp(Math.round(v), insetY, height - insetY)
    // Preserve the HUD's layout anchor. Translate the painted wheel well past
    // Hefeng's outer ear/hat silhouette (~85px at 1080p default zoom), flipping
    // cleanly to the left side when close to the right edge of the viewport.
    const x = clampX(sx + 58), y = clampY(sy - 20)
    const offsetX = sx + 132 > width - insetX - 18 ? -132 : 132
    const translate = `${clampX(sx + offsetX) - x}px ${clampY(sy - 42) - y}px`
    const style = this.host.style
    if (style.translate !== translate) style.translate = translate
    if (style.left !== x + 'px') style.left = x + 'px'
    if (style.top !== y + 'px') style.top = y + 'px'
  }

  private build(capacity: number) {
    this.host.innerHTML = `<svg viewBox="0 0 72 72" fill="none">
      <defs><linearGradient id="wheelInk" gradientUnits="userSpaceOnUse" x1="19" y1="61" x2="53" y2="10">
        <stop stop-color="#37dfa0"/><stop offset=".54" stop-color="#a9f783"/><stop offset="1" stop-color="#ffdc69"/>
      </linearGradient></defs>
      <circle cx="36" cy="36" r="35" fill="#0d3839" fill-opacity=".8" stroke="#fff4c6" stroke-opacity=".8"/>
      <circle cx="36" cy="36" r="28" stroke="#092d31" stroke-width="13"/>
      <g stroke-width="9">${Array.from({ length: capacity }, (_, i) => segment(i, capacity)).join('')}</g>
      <path class="wheel-edge" d="M36 3.5v9" stroke="white" stroke-width="2" visibility="hidden"/>
      <circle class="wheel-rim" cx="36" cy="36" r="20.5" stroke="currentColor" stroke-opacity=".58"/>
      <g class="wheel-symbol" fill="currentColor">
        <path d="M21 42Q18 30 35 25L34 32 30 35 33 34Q31 41 24 42L31 31Z"/>
        <path d="M20 45Q24 38 31 31" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/>
        <text x="43" y="43" text-anchor="middle">0</text>
      </g>
    </svg>`
    this.segments = Array.from(this.host.querySelectorAll<SVGGElement>('.wheel-segment'))
    this.edge = this.host.querySelector<SVGPathElement>('.wheel-edge')!
    this.count = this.host.querySelector('text')!.firstChild as Text
    this.lastFill = this.lastAvailable = -1
  }

  private paint(fluff: number, available: number) {
    const fill = staminaCount(fluff, 1000)
    const label = String(staminaCount(fluff))
    if (this.count.data !== label) this.count.data = label
    if (this.lastFill === fill && this.lastAvailable === available) return
    const capacity = this.segments.length
    for (let i = 0; i < capacity; i++) {
      const slot = this.segments[i]
      if (this.lastAvailable !== available) slot.classList.toggle('frozen', i >= available)
      const level = MathUtils.clamp(fill - i, 0, 1)
      if (this.lastFill < 0 || level !== MathUtils.clamp(this.lastFill - i, 0, 1))
        slot.setAttribute('stroke-dashoffset', (100 * (1 - level)).toFixed(1))
    }
    const fraction = fill % 1
    this.edge.setAttribute('visibility', fraction ? 'visible' : 'hidden')
    if (fraction) {
      const angle = fill * turn / capacity + (.5 - fraction) * gap
      this.edge.setAttribute('transform', `rotate(${MathUtils.radToDeg(angle)} 36 36)`)
    }
    this.lastFill = fill
    this.lastAvailable = available
  }
}
