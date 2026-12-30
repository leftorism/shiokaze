import { clamp, distance, docks, navigable, type Dock, type Point } from '../world/archipelagoV2'
import { sampleSeaCurrent } from '../game/v26Contracts'
import { MIRROR_CAUSEWAY, WORLD_LIMIT } from '../game/v30Contracts'

const cruiseSpeed = 18.5, topSpeed = 26
const gate = MIRROR_CAUSEWAY.torii

export { navigable }
export const boatDeck = .84
export const heading = (yaw: number) => ({ x: Math.sin(yaw), z: -Math.cos(yaw) })
export function cameraAxes(yaw: number, forward: number, right: number) {
  const scale = Math.max(1, Math.hypot(forward, right))
  return { x: (Math.sin(yaw) * forward + Math.cos(yaw) * right) / scale,
    z: (-Math.cos(yaw) * forward + Math.sin(yaw) * right) / scale }
}

export class BoatController {
  x = 0
  z = 0
  yaw = 0
  prevX = 0
  prevZ = 0
  prevYaw = 0
  stepNumber = 0
  speed = 0
  private lateralSpeed = 0
  underway = false
  private surge = 0
  private gateWind = 0
  get sailingBoost() { return this.sailing && this.surge > .01 }
  rowingTime = 0
  get sailing() { return this.underway && this.speed >= 6.5 && this.rowingTime + 1e-9 >= .55 }
  get rowing() { return this.underway && !this.sailing && Math.abs(this.speed) > .12 }
  wake: Point[] = []

  constructor() { this.call(docks[0]) }

  snapPrevPose() {
    this.prevX = this.x
    this.prevZ = this.z
    this.prevYaw = this.yaw
  }

  call(dock: Dock) {
    if (this.underway) return false
    Object.assign(this, dock.berth)
    this.yaw = dock.direction === 1 ? Math.PI : 0
    this.speed = this.lateralSpeed = 0
    this.surge = this.gateWind = this.rowingTime = 0
    this.wake = []
    this.snapPrevPose()
    return true
  }

  board(player: Point & { y: number }) {
    if (this.underway || distance(this, player) > 4.5 || Math.abs(player.y - boatDeck) > 2.6) return false
    this.surge = this.gateWind = this.lateralSpeed = 0
    this.rowingTime = 0
    this.snapPrevPose()
    this.underway = true
    return true
  }

  step(dt: number, throttle: number, steer: number) {
    if (dt <= 0) return
    this.snapPrevPose()
    this.stepNumber++
    if (!this.underway) {
      // The skiff stays moored while the last wake dies away after a leap.
      this.surge = 0
      this.speed *= Math.exp(-dt * 10)
      if (Math.abs(this.speed) < .05) this.speed = 0
      return
    }
    const nextYaw = this.yaw + steer * dt * (2.05 - .043 * Math.abs(this.speed))
    if (steer && navigable(this.x, this.z, nextYaw)) this.yaw = nextYaw
    const direction = heading(this.yaw)
    const current = throttle > 0 ? sampleSeaCurrent(this.x, this.z) : null
    const dot = current ? current.vx * direction.x + current.vz * direction.z : 0
    // A short tailwind carries the boat beyond the narrow torii channel.
    const inGate = Math.abs(this.x - gate.x) < gate.pillarHalfSpan - gate.pillarRadius &&
      Math.abs(this.z - gate.z) <= gate.channelHalfWidthZ
    this.gateWind = inGate && throttle > 0 ? 2.8 : Math.max(0, this.gateWind - dt)
    const tide = clamp((dot - .35) / 1.9, 0, 1)
    this.surge = this.sailing && throttle > 0 ? (topSpeed - cruiseSpeed) * Math.max(tide, Math.min(1, this.gateWind)) : 0
    const effort = Math.min(1, Math.abs(throttle))
    const curved = effort < .15 ? effort * 1.56 : effort < .5 ? .12 + .76 * effort : effort
    const drive = throttle > 0 ? (cruiseSpeed + this.surge) * curved : -7 * effort
    const turn = clamp((Math.abs(steer) - .7) / .3, 0, 1)
    const target = drive * (1 - .085 * turn * turn)
    const drag = Math.exp(-dt * 2.7)
    const forward = target + (this.speed - target) * drag
    const lateral = this.lateralSpeed * drag
    const count = Math.max(1, Math.ceil(Math.hypot(forward, lateral) * dt / .3))
    const dx = (direction.x * forward - direction.z * lateral) * dt / count
    const dz = (direction.z * forward + direction.x * lateral) * dt / count
    for (let index = 0; index < count; index++) {
      const nextX = clamp(this.x + dx, -WORLD_LIMIT + 3, WORLD_LIMIT - 3)
      const nextZ = clamp(this.z + dz, -WORLD_LIMIT + 3, WORLD_LIMIT - 3)
      if (navigable(nextX, nextZ, this.yaw)) {
        this.x = nextX
        this.z = nextZ
      } else if (nextX !== this.x && navigable(nextX, this.z, this.yaw)) this.x = nextX
      else if (nextZ !== this.z && navigable(this.x, nextZ, this.yaw)) this.z = nextZ
      else break
    }
    const vx = (this.x - this.prevX) / dt, vz = (this.z - this.prevZ) / dt
    this.speed = clamp(vx * direction.x + vz * direction.z, -topSpeed, topSpeed)
    this.lateralSpeed = vz * direction.x - vx * direction.z
    if (Math.abs(this.speed) < 1e-8) this.speed = 0
    if (Math.abs(this.lateralSpeed) < 1e-8) this.lateralSpeed = 0
    if (Math.abs(this.speed) > .12) this.rowingTime += dt
    if (Math.abs(this.speed) > .12 && (!this.wake.length || distance(this.wake[0], this) > .65)) {
      this.wake.unshift({ x: this.x, z: this.z })
      this.wake.length = Math.min(19, this.wake.length)
    }
  }
}

export { BoatController as PostSkiff }
