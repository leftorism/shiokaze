import type { Controls, PlayerPhysics } from '../player/playerPhysics'
import { idle } from '../player/playerPhysics'
import { cameraAxes } from '../player/boatController'
import { bridges, buildings, clamp, distance, docks, mix, navigable, seaArch, trialSigns, type Point, type Position } from '../world/archipelagoV2'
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

const bridge = bridges[0], port = docks[0]
export const launchPad = { x: bridge.x - 9, z: bridge.z, y: bridge.y + 11 }
// Skim the outlet of the koi pond, bank over the western beach and
// leave a clear turn onto the pier after the last hoop.
const route = [[-119, 77, -85], [-108, 72, -54], [-91, 65, -24],
  [-73, 51, 7], [-50, 35, 38], [port.x - 21, 18, port.bell.z - 6]]
export const rings = route.map(([east, up, south], index) => {
  const previous = route[index - 1]
  const from = previous ? { x: previous[0], z: previous[2] } : launchPad
  const target = { x: east, y: up, z: south }
  return { ...target, yaw: yawTo(from, target), radius: 4.15 }
})

export const skyglideLaunch = { x: trialSigns.skyglide.x + 6, y: 181, z: trialSigns.skyglide.z + 7 }
const skyPath = [
  { x: 63, y: 166, z: -135 }, { x: 99, y: 146, z: -113 }, { x: 123, y: 119, z: -76 },
  { x: 125, y: 93, z: -31 }, { x: 106, y: 70, z: 5 }, { x: 80, y: 45, z: 39 },
  { x: 48, y: 21, z: 68 }, { x: 14, y: 3.2, z: 98 },
]
export const skyglideRings = skyPath.map((p, i) => ({ ...p, yaw: yawTo(skyPath[i - 1] ?? skyglideLaunch, p), radius: 5.4 }))

abstract class RingTrial {
  abstract readonly kind: 'flightTrial' | 'skyglide'
  passed = 0
  elapsed = 0
  failed = false
  record = false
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
    player.step(dt, { ...idle(), jump: true, forward: input.forward, right: input.right,
      pull: input.pull, worldSeconds: input.worldSeconds, dive: input.dive ?? input.run }, target)
    const lateral = (player.x - target.x) * south - (player.z - target.z) * east
    if (player.mode !== 'glide' || distance(player, target) > 58) this.failed = true
    else if (before <= 0 && plane() > 0) {
      if (Math.hypot(lateral, player.y + .8 - target.y) > target.radius) { this.failed = true; player.handOffGlide(); return }
      this.passed++
      player.speed = Math.min(25, player.speed + (this.kind === 'skyglide' ? 3.5 : 3.7))
      chime()
      if (this.finished) {
        this.record = this.kind === 'skyglide' ? Boolean(journey.finishSkyglide?.(this.elapsed)) : journey.finishFlight(this.elapsed)
        this.crossing = { forward: input.forward, right: input.right }
        this.release = .18
      }
    }
    if (this.finished || this.failed) player.handOffGlide(this.finished && this.kind === 'flightTrial')
  }
}

export class Flight extends RingTrial {
  readonly kind = 'flightTrial'
  constructor(player: PlayerPhysics) { super(player, launchPad, rings) }
}

export class Skyglide extends RingTrial {
  readonly kind = 'skyglide'
  constructor(player: PlayerPhysics) { super(player, skyglideLaunch, skyglideRings) }
}

export const regattaStart = { x: -8, z: 95 }
const seaPath = [
  { x: -18, z: 112 }, { x: seaArch.x, z: seaArch.z - 14 }, seaArch, { x: seaArch.x, z: seaArch.z + 14 },
  { x: -59, z: 214 }, { x: -23, z: 231 }, { x: 26, z: 196 }, { x: 14, z: 104 },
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
    Object.assign(player.boat, regattaStart, { yaw, underway: true, speed: 0, rowingTime: 0, wake: [] })
    player.song = player.spin = player.glideDistance = 0
    player.placeOnBoat()
  }

  step(dt: number, input: Controls, journey: Expedition, chime: () => void) {
    const { player } = journey
    if (this.finished) return
    this.elapsed += dt
    const boat = player.boat
    const x = boat.x, z = boat.z
    boat.step(dt, input.forward, input.right)
    player.placeOnBoat()
    const target = this.target
    if (seaPath[this.passed] === seaArch) {
      // Intersect the swept centreline with the opening, in race direction.
      if (z > target.z || boat.z < target.z || boat.z <= z) return
      const crossing = x + (boat.x - x) * (target.z - z) / (boat.z - z)
      if (Math.abs(crossing - target.x) > target.radius) return
    } else if (distance(player, target) > target.radius) return
    this.passed++
    boat.speed = Math.min(14.6, Math.max(boat.speed, 9.5) + 2.2)
    chime()
    if (this.passed === regattaBuoys.length) {
      this.finished = true
      this.record = Boolean(journey.finishRegatta?.(this.elapsed))
    }
  }
}

export type Minigame = Rally | Flight | Regatta | Skyglide
