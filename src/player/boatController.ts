import { clamp, distance, docks, LIMIT, navigable, type Dock, type Point } from '../world/archipelagoV2'
import { sampleSeaCurrent } from '../game/v26Contracts'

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
  speed = 0
  underway = false
  private surge = 0
  get sailingBoost() { return this.sailing && this.surge > .01 }
  rowingTime = 0
  get sailing() { return this.underway && this.speed >= 6.5 && this.rowingTime + 1e-9 >= .55 }
  get rowing() { return this.underway && !this.sailing && Math.abs(this.speed) > .12 }
  wake: Point[] = []

  constructor() { this.call(docks[0]) }

  call(dock: Dock) {
    if (this.underway) return false
    Object.assign(this, dock.berth)
    this.yaw = dock.direction === 1 ? Math.PI : 0
    this.speed = 0
    this.surge = 0
    this.wake = []
    return true
  }

  board(player: Point & { y: number }) {
    if (this.underway || distance(this, player) > 4.5 || Math.abs(player.y - boatDeck) > 2.6) return false
    this.surge = 0
    this.rowingTime = 0
    this.underway = true
    return true
  }

  step(dt: number, throttle: number, steer: number) {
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
    this.surge = this.sailing ? clamp((dot - .35) * 1.26, 0, 2.2) : 0
    const effort = Math.min(1, Math.abs(throttle))
    const curved = effort < .15 ? effort * 1.56 : effort < .5 ? .12 + .76 * effort : effort
    const drive = throttle > 0 ? (14 + this.surge) * curved : -7 * effort
    const turn = clamp((Math.abs(steer) - .7) / .3, 0, 1)
    const target = drive * (1 - .085 * turn * turn)
    this.speed += (target - this.speed) * (1 - Math.exp(-dt * 2.7))
    const count = Math.max(1, Math.ceil(Math.abs(this.speed * dt) / .3))
    for (let index = 0; index < count; index++) {
      const dx = direction.x * this.speed * dt / count, dz = direction.z * this.speed * dt / count
      const nextX = clamp(this.x + dx, -LIMIT + 3, LIMIT - 3)
      const nextZ = clamp(this.z + dz, -LIMIT + 3, LIMIT - 3)
      if (navigable(nextX, nextZ, this.yaw)) {
        this.x = nextX
        this.z = nextZ
      } else if (Math.abs(dx) > .0001 && navigable(nextX, this.z, this.yaw)) this.x = nextX
      else if (Math.abs(dz) > .0001 && navigable(this.x, nextZ, this.yaw)) this.z = nextZ
      else { this.speed *= .5; break }
    }
    if (Math.abs(this.speed) > .12) this.rowingTime += dt
    if (!this.wake.length || distance(this.wake[0], this) > .65) {
      this.wake.unshift({ x: this.x, z: this.z })
      this.wake.length = Math.min(19, this.wake.length)
    }
  }
}

export { BoatController as PostSkiff }
