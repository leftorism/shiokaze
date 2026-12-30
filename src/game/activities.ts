import type { Controls, PlayerPhysics } from '../player/playerPhysics'
import { idle } from '../player/playerPhysics'
import { cameraAxes } from '../player/boatController'
import { buildings, clamp, distance, docks, mix, navigable, seaArch, trialSigns, type Point, type Position } from '../world/archipelagoV2'
import type { Expedition } from './expedition'
import type { PhotoAvatarPose } from './v26Contracts'

// A scene can host a live expedition or a standalone model preview. Keep
// its camera and save scoped to that scene, even when a new run swaps players.
export const islandSessions = new WeakMap<object, {
  journey: Expedition
  lens?: Point
  readonly photoPose?: PhotoAvatarPose
}>()

const court = buildings.court
const opponent = { x: court.x - 4, y: court.y, z: court.z }
const center = { x: court.x + 3.3, y: court.y, z: court.z }
const windup = .20
const reach = 1.38
const paddleLength = .57
// The mesh and the swept contact volume use the same handle and swing arc.
export const wrist = (p: Position) => ({ x: p.x - .16, y: p.y + .88, z: p.z + .28 })
export const paddleAngle = (swing: number) => .42 + Math.sin(swing * 10) * 1.58
function batOffset(p: Position, ball: Position, swing: number) {
  const angle = paddleAngle(swing), hand = wrist(p)
  return { x: ball.x - hand.x + Math.sin(angle) * paddleLength,
    y: ball.y - hand.y - Math.cos(angle) * paddleLength, z: ball.z - hand.z }
}
function contactTime(a: Position, b: Position) {
  const x = b.x - a.x, y = b.y - a.y, z = b.z - a.z
  const t = clamp(-(a.x * x + a.y * y + a.z * z) / (x * x + y * y + z * z || 1), 0, 1)
  // Minkowski sum of the paddle face, shuttle and a small timing tolerance.
  return Math.hypot(a.x + t * x, a.y + t * y, a.z + t * z) <= .68 ? t : undefined
}
const yawTo = (from: Point, to: Point) => Math.atan2(to.x - from.x, from.z - to.z)

function place(player: PlayerPhysics, at: Position, yaw: number) {
  Object.assign(player, { x: at.x, y: at.y, z: at.z, yaw, vx: 0, vy: 0, vz: 0, mode: 'walk',
    song: 0, glideDistance: 0, draft: '', pendingSpin: false, held: 0, buffer: 0, coyote: 0, spin: 0 })
}

export class Rally {
  readonly kind = 'battledore'
  count = 0
  dog = { ...opponent }
  ball = { ...opponent, y: court.y + 1 }
  target = { ...center }
  incoming = true
  swing = 0
  dogSwing = 0
  cheer = '准备，接好啦！'
  private start = { ...this.ball }
  private elapsed = -.8
  private duration = 1.44
  private round = 0
  private contact?: { time: number; ball: Position; hand: Position }
  constructor(player: PlayerPhysics) {
    if (player.tools.hagoita) place(player, center, -Math.PI / 2)
  }
  get phase() { return clamp(this.elapsed / this.duration, 0, 1) }
  get window() { return this.incoming && this.phase >= .5 && this.elapsed <= this.duration }
  private at(time: number) {
    const t = clamp(time / this.duration, 0, 1)
    return {
      x: mix(this.start.x, this.target.x, t), z: mix(this.start.z, this.target.z, t),
      y: mix(this.start.y, court.y + (this.incoming ? .24 : 1.25), t) + 11 * t * (1 - t),
    }
  }
  // Predict relative motion in 120 Hz segments. A committed stroke plants the
  // feet until impact, so holding a movement key can't invalidate a lit cue.
  private sweep(player: Position) {
    if (!this.window || this.contact || this.ball.y <= court.y + .24) return
    const hand = wrist(player), end = Math.min(windup, this.duration - this.elapsed)
    if (Math.abs(hand.z - this.ball.z) > .68 + Math.abs(this.target.z - this.ball.z)) return
    let offset = batOffset(player, this.ball, .31)
    for (let start = 0; start < end - 1e-9;) {
      const next = Math.min(end, start + 1 / 120)
      const point = this.at(this.elapsed + next)
      const after = batOffset(player, point, .31 - next)
      const t = contactTime(offset, after)
      if (t !== undefined) {
        const delay = mix(start, next, t), time = this.elapsed + delay, ball = this.at(time)
        const gap = batOffset(player, ball, .31 - delay)
        if (Math.hypot(gap.x, gap.y, gap.z) <= .68 && Math.hypot(distance(hand, ball), hand.y - ball.y) <= reach)
          return { time, ball, hand }
      }
      start = next
      offset = after
    }
  }
  canHit(player: Position) { return !!this.sweep(player) }
  private launch(incoming: boolean) {
    this.incoming = incoming
    this.elapsed = 0
    this.start = { ...this.ball }
    const angle = (this.count + this.round) * 2.39
    this.duration = incoming ? Math.max(1.04, 1.48 - this.count * .022) : .84
    this.target = incoming ? { x: center.x + Math.sin(angle * 1.42) * 1.85, z: center.z + Math.cos(angle) * 2.78, y: court.y }
      : { ...opponent, z: opponent.z + Math.sin(angle) * 2.4 }
    if (incoming) this.dogSwing = .32
  }
  step(dt: number, input: Controls, journey: Expedition, hit: () => void) {
    if (!journey.tools.hagoita) return
    if (!this.contact && (input.pressed || input.interact)) {
      this.swing = .31
      this.contact = this.sweep(journey.player)
    }
    let prize: string | undefined
    while (dt > 1e-9) {
      const delta = Math.min(dt, 1 / 120)
      prize = this.advance(delta, input, journey, hit) ?? prize
      dt -= delta
    }
    return prize
  }
  private advance(dt: number, input: Controls, journey: Expedition, hit: () => void) {
    const player = journey.player
    const move = this.contact ? { x: 0, z: 0 } : cameraAxes(-Math.PI / 2, input.forward, input.right)
    player.vx = move.x * 7.2
    player.vz = move.z * 7.2
    player.x = clamp(player.x + player.vx * dt, court.x + .55, court.x + 5.88)
    player.z = clamp(player.z + player.vz * dt, court.z - 3.4, court.z + 3.4)
    this.swing = Math.max(0, this.swing - dt)
    this.dogSwing = Math.max(0, this.dogSwing - dt)
    this.elapsed += dt
    if (this.elapsed < 0) return
    if (this.elapsed < dt && this.incoming) { hit(); this.dogSwing = .32 }
    const phase = this.phase
    if (!this.incoming) this.dog.z += (this.target.z - this.dog.z) * dt * 6
    Object.assign(this.ball, this.at(this.elapsed))
    if (this.contact && this.elapsed + 1e-9 >= this.contact.time) {
      const { hand, ball } = this.contact
      this.contact = undefined
      if (distance(hand, wrist(player)) > 1e-5 || Math.abs(hand.y - wrist(player).y) > 1e-5) return
      Object.assign(this.ball, ball)
      this.count++
      hit()
      this.cheer = ['好球！', '嘿咻！', '漂亮！', '再来一拍！'][this.count % 4]
      this.launch(false)
      return journey.rally(this.count)
    }
    if (phase < 1 || this.elapsed < this.duration + (this.incoming ? .14 : 0)) return
    if (this.incoming) {
      this.cheer = `${this.count} 拍！再来呀！`
      this.round++
      this.count = 0
      this.ball = { ...this.dog, y: court.y + 1.2 }
      this.launch(true)
      this.elapsed = -1
      this.dogSwing = 0
    } else { this.dog.z = this.ball.z; hit(); this.launch(true) }
  }
}

// Launch above the waterwheel and follow the contour of the maple gorge
// into the ravine below the cantilever stage.
export const launchPad = { x: buildings.mill.x - 5, y: 128, z: buildings.mill.z + 3 }
const route = [[711, 122, 406], [752, 117, 413], [794, 112, 414],
  [836, 122, 407], [878, 112, 406], [919, 121, 425]]
export const rings = route.map(([east, up, south], index) => {
  const previous = route[index - 1]
  const from = previous ? { x: previous[0], z: previous[2] } : launchPad
  const target = { x: east, y: up, z: south }
  return { ...target, yaw: yawTo(from, target), radius: 4.15 }
})

export const skyglideLaunch = { x: trialSigns.skyglide.x + 6, y: trialSigns.skyglide.y + 6, z: trialSigns.skyglide.z + 7 }
const skyPath = [
  { x: -25, y: 465, z: 176 }, { x: -14, y: 454, z: 218 }, { x: 9, y: 439, z: 250 },
  { x: 44, y: 421, z: 273 }, { x: 85, y: 402, z: 280 }, { x: 126, y: 383, z: 270 },
  { x: 163, y: 362, z: 248 }, { x: 192, y: 342, z: 216 },
  // Follow the last cloud hoop out over the deep channel north of the main island.
  { x: 258, y: 222, z: 143 }, { x: 330, y: 94, z: 63 },
  { x: 400, y: 2.2, z: -23 }, { x: 428, y: 1.6, z: -58 },
]
export const skyglideRings = skyPath.map((p, i) => ({ ...p, yaw: yawTo(skyPath[i - 1] ?? skyglideLaunch, p), radius: 5.4 }))

// The long dive exceeds the short hoops' 52 m aiming range and 16 m/s sink
// limit. A descending current carries the wing down the centre of each leg.
// Leave heading, integration, collisions and the water cushion to live physics.
const descentStart = 8
export const SKIM_TARGET_METERS = 35
export const SKIM_TARGET_SECONDS = 1.5
function descentWind(p: PlayerPhysics, dt: number, index: number, remaining: number, lateral: number) {
  const gate = skyglideRings[index], from = skyglideRings[index - 1]
  const length = distance(from, gate)
  const alignment = Math.cos(p.yaw - gate.yaw)
  if (alignment < .65 || Math.abs(lateral) > 14) return
  const flare = gate.y <= 8 && from.y > 8 ? 52 : 0
  const lead = flare ? 11 : 0
  // Integrate a slope that feathers to zero ahead of the first sea gate.
  const run = Math.max(0, remaining - lead)
  const entry = index === descentStart ? 16 : 0
  const approach = Math.max(0, length - remaining)
  const slope = (from.y - gate.y) / (length - lead - (flare + entry) / 2)
  const height = gate.y - .8 + slope * (run < flare ? run * run / (2 * flare) : run - flare / 2)
    - (approach < entry ? slope * (entry - approach) ** 2 / (2 * entry) : 0)
  const tangent = slope * (approach < entry ? approach / entry : run < flare ? run / flare : 1)
  const fall = -tangent * p.speed * alignment
  const desired = fall + clamp((height - p.y) * 5, -8, 8)
  p.vy = mix(p.vy, desired, 1 - Math.exp(-dt * 26))
  if (p.speed < 24) p.speed = mix(p.speed, 24, 1 - Math.exp(-dt * 6))
}

abstract class RingTrial {
  abstract readonly kind: 'flightTrial' | 'skyglide'
  passed = 0
  elapsed = 0
  failed = false
  record = false
  skimDistance = 0
  skimTime = 0
  missedSkim = false
  get skimComplete() { return this.skimDistance >= SKIM_TARGET_METERS && this.skimTime >= SKIM_TARGET_SECONDS }
  get skimProgress() {
    const metres = Math.floor(this.skimDistance)
    const seconds = (Math.floor(this.skimTime * 10) / 10).toFixed(1)
    return this.skimComplete ? `已掠浪 ${metres} m · ${seconds} 秒`
      : `掠浪 ${metres} / ${SKIM_TARGET_METERS} m · ${seconds} / ${SKIM_TARGET_SECONDS} 秒`
  }
  private crossing?: Pick<Controls, 'forward' | 'right'>
  private release = 0
  get target() { return this.course[this.passed] }
  get finished() { return this.passed === this.course.length }
  constructor(player: PlayerPhysics, launch: Position, private readonly course: typeof rings) {
    player.boat.underway = false
    place(player, launch, this.target.yaw)
    player.openGlide(10)
    player.held = 1
  }
  step(dt: number, input: Controls, journey: Expedition, chime: () => void) {
    if (this.failed || this.finished) {
      // Let the pilot release the final steering key. New steering takes
      // over immediately, even during this short release window.
      this.release -= dt
      const previous = this.crossing
      if (previous && (input.forward !== previous.forward || input.right !== previous.right || this.release <= 0)) this.crossing = undefined
      journey.player.step(dt, { ...input, ...(this.crossing ? { forward: 0, right: 0 } : {}), interact: false, flute: false })
      return
    }
    this.elapsed += dt
    const player = journey.player, target = this.target
    const east = Math.sin(target.yaw), south = -Math.cos(target.yaw)
    const plane = () => (player.x - target.x) * east + (player.z - target.z) * south
    const before = plane()
    const offset = () => (player.x - target.x) * south - (player.z - target.z) * east
    const descent = this.kind === 'skyglide' && this.passed >= descentStart
    const inCurrent = descent && player.y > 3
    if (inCurrent) descentWind(player, dt, this.passed, -before, offset())
    player.step(dt, { ...idle(), jump: true, forward: input.forward, right: input.right,
      pull: input.pull, worldSeconds: input.worldSeconds, dive: input.dive ?? input.run }, inCurrent ? undefined : target)
    const lateral = offset()
    if (descent && player.seaSkimming && plane() > before) {
      this.skimDistance += plane() - before
      this.skimTime += dt
    }
    const offCourse = descent
      ? Math.abs(lateral) > 22 || -plane() > distance(this.course[this.passed - 1], target) + 12
      : distance(player, target) > 58
    if (player.mode !== 'glide' || offCourse) this.failed = true
    else if (before <= 0 && plane() > 0) {
      this.missedSkim = descent && this.passed === this.course.length - 1 && !this.skimComplete
      if (Math.hypot(lateral, player.y + .8 - target.y) > target.radius || this.missedSkim) {
        this.failed = true
        player.handOffGlide()
        return
      }
      this.passed++
      player.speed = Math.min(25, player.speed + (this.kind === 'skyglide' ? 3.5 : 3.7))
      chime()
      if (this.finished) {
        this.record = this.kind === 'skyglide' ? Boolean(journey.finishSkyglide?.(this.elapsed)) : journey.finishFlight(this.elapsed)
        this.crossing = { forward: input.forward, right: input.right }
        this.release = .18
      }
    }
    if (this.finished || this.failed) player.handOffGlide()
  }
}

export class Flight extends RingTrial {
  readonly kind = 'flightTrial'
  constructor(player: PlayerPhysics) { super(player, launchPad, rings) }
}

export class Skyglide extends RingTrial {
  readonly kind = 'skyglide'
  get inSkimFinale() { return this.passed >= 9 || this.target.y <= 12 }
  constructor(player: PlayerPhysics) { super(player, skyglideLaunch, skyglideRings) }
}

// Leave the registration pier under sail, round the south coast and
// approach the white arch from the open sea.
const springPort = docks.find(d => d.id === 'spring')!
export const regattaStart = { x: springPort.berth.x, z: springPort.end + 6 }
const seaPath = [
  { x: -585, z: 545 }, { x: -516, z: 626 }, { x: -441, z: 718 }, { x: -357, z: 786 },
  { x: -289, z: 803 }, { x: -247, z: 775 }, { x: seaArch.x, z: 742 }, seaArch,
]
export const regattaBuoys = seaPath.map((p, i) => ({
  ...p, y: .55, yaw: yawTo(seaPath[i - 1] ?? regattaStart, p), radius: p === seaArch ? 4.6 : 6.5,
}))

export class Regatta {
  readonly kind = 'regatta'
  readonly failed = false
  passed = 0
  elapsed = 0
  finished = false
  record = false
  get target() { return regattaBuoys[this.passed] }

  constructor(player: PlayerPhysics) {
    const yaw = this.target.yaw
    if (!navigable(regattaStart.x, regattaStart.z, yaw)) throw new Error('Regatta start line is obstructed')
    player.boat.underway = false
    player.boat.call(springPort)
    Object.assign(player.boat, regattaStart, { yaw, underway: true, speed: 0, rowingTime: 0, wake: [] })
    player.song = player.spin = player.glideDistance = 0
    player.placeOnBoat()
  }

  returnToPier(player: PlayerPhysics) {
    player.boat.underway = false
    player.boat.call(springPort)
    const at = { x: springPort.x, y: springPort.bell.y, z: springPort.start + 3 }
    player.teleport({ ...at, yaw: 0 })
    player.lastSafePosition = at
  }

  step(dt: number, input: Controls, journey: Expedition, chime: () => void) {
    const { player } = journey
    if (this.finished) return
    this.elapsed += dt
    const boat = player.boat
    const x = boat.x, z = boat.z
    boat.step(dt, input.forward, input.right)
    player.placeOnBoat()
    // Intersect the swept boat centre with each successive gate, in order.
    // Parking on a gate, reversing and cutting outside a buoy cannot score.
    let lastT = -1
    while (this.passed < regattaBuoys.length) {
      const gate = this.target, ux = Math.sin(gate.yaw), uz = -Math.cos(gate.yaw)
      const d0 = (x - gate.x) * ux + (z - gate.z) * uz
      const d1 = (boat.x - gate.x) * ux + (boat.z - gate.z) * uz
      if (!(d0 < 0 && d1 >= 0)) break
      const t = -d0 / (d1 - d0)
      const dx = mix(x, boat.x, t) - gate.x, dz = mix(z, boat.z, t) - gate.z
      if (t <= lastT || Math.abs(dx * uz - dz * ux) > gate.radius) break
      lastT = t
      this.passed++
      boat.speed = Math.min(26, Math.max(boat.speed, 9.5) + 2.2)
      chime()
    }
    if (this.passed === regattaBuoys.length) {
      this.finished = true
      this.record = Boolean(journey.finishRegatta?.(this.elapsed))
    }
  }
}

export type Minigame = Rally | Flight | Regatta | Skyglide
