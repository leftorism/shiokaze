import type { Controls, PlayerPhysics } from '../player/playerPhysics'
import { idle } from '../player/playerPhysics'
import { cameraAxes } from '../player/boatController'
import { buildings } from '../world/islandLayout'
import { clamp, distance, mix } from '../world/islandTerrain'
import type { Point, Position } from '../world/islandTerrain'
import type { Expedition } from './expedition'

const court = buildings.court
const opponent = { x: court.x - 4, y: court.y, z: court.z }
const center = { x: court.x + 3.3, y: court.y, z: court.z }
const reach = 2.35
const yawTo = (from: Point, to: Point) => Math.atan2(to.x - from.x, from.z - to.z)

function place(player: PlayerPhysics, at: Position, yaw: number) {
  Object.assign(player, { x: at.x, y: at.y, z: at.z, yaw, vx: 0, vy: 0, vz: 0, mode: 'walk',
    draft: '', pendingSpin: false, held: 0, buffer: 0, coyote: 0, spin: 0 })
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
  private buffer = 0
  constructor(player: PlayerPhysics) { place(player, center, -Math.PI / 2) }
  get phase() { return clamp(this.elapsed / this.duration, 0, 1) }
  get window() { return this.incoming && this.phase >= .68 }
  canHit(player: Point) { return this.window && distance(player, this.target) <= reach }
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
    const player = journey.player
    const move = cameraAxes(-Math.PI / 2, input.forward, input.right)
    player.vx = move.x * 7.2
    player.vz = move.z * 7.2
    player.x = clamp(player.x + player.vx * dt, court.x + .55, court.x + 5.88)
    player.z = clamp(player.z + player.vz * dt, court.z - 3.4, court.z + 3.4)
    this.swing = Math.max(0, this.swing - dt)
    this.dogSwing = Math.max(0, this.dogSwing - dt)
    this.buffer = Math.max(0, this.buffer - dt)
    if (input.pressed || input.interact || input.flute) { this.swing = .31; this.buffer = .24 }
    this.elapsed += dt
    if (this.elapsed < 0) return
    if (this.elapsed < dt && this.incoming) { hit(); this.dogSwing = .32 }
    const phase = this.phase
    if (!this.incoming) this.dog.z += (this.target.z - this.dog.z) * dt * 6
    this.ball.x = mix(this.start.x, this.target.x, phase)
    this.ball.z = mix(this.start.z, this.target.z, phase)
    this.ball.y = mix(this.start.y, court.y + (this.incoming ? .24 : 1.25), phase) + 11 * phase * (1 - phase)
    if (this.buffer && this.canHit(player)) {
      this.buffer = 0
      this.swing = .31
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
    } else this.launch(true)
  }
}

export const launchPad = { x: -74, z: -32, y: buildings.mill.y + 9 }
const route = [[-72, 40, -26], [-71, 37, -6], [-66, 32, 17], [-58, 26, 40], [-32, 19, 54], [-10, 13, 82]]
export const rings = route.map(([east, up, south], index) => {
  const previous = route[index - 1]
  const from = previous ? { x: previous[0], z: previous[2] } : launchPad
  const target = { x: east, y: up, z: south }
  return { ...target, yaw: yawTo(from, target), radius: 4.15 }
})

export class Flight {
  readonly kind = 'flightTrial'
  passed = 0
  elapsed = 0
  failed = false
  record = false
  private crossing?: Pick<Controls, 'forward' | 'right'>
  private release = 0
  get target() { return rings[this.passed] }
  get finished() { return this.passed === rings.length }
  constructor(player: PlayerPhysics) {
    place(player, launchPad, rings[0].yaw)
    player.mode = 'glide'
    player.speed = 10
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
    player.step(dt, { ...idle(), jump: true, forward: input.forward, right: input.right }, target)
    const lateral = (player.x - target.x) * south - (player.z - target.z) * east
    if (player.mode !== 'glide' || distance(player, target) > 44) this.failed = true
    else if (before <= 0 && plane() > 0) {
      if (Math.hypot(lateral, player.y + .8 - target.y) > target.radius) { this.failed = true; player.handOffGlide(); return }
      this.passed++
      player.speed = Math.min(25, player.speed + 3.7)
      chime()
      if (this.finished) {
        this.record = journey.finishFlight(this.elapsed)
        this.crossing = { forward: input.forward, right: input.right }
        this.release = .18
      }
    }
    if (this.finished || this.failed) player.handOffGlide(this.finished)
  }
}

export type Minigame = Rally | Flight | import('./seaAndSkyTrials').SeaAndSkyTrial
