import { arch, docks, fishingBerths, onPier, seaGate } from '../world/islandLayout'
import type { Dock } from '../world/islandLayout'
import { clamp, distance, islandIds, LIMIT, shore } from '../world/islandTerrain'
import type { Point } from '../world/islandTerrain'

export const boatDeck = .84
export const heading = (yaw: number) => ({ x: Math.sin(yaw), z: -Math.cos(yaw) })
export function cameraAxes(yaw: number, forward: number, right: number) {
  const scale = Math.max(1, Math.hypot(forward, right))
  return { x: (Math.sin(yaw) * forward + Math.cos(yaw) * right) / scale,
    z: (-Math.cos(yaw) * forward + Math.sin(yaw) * right) / scale }
}

export function navigable(x: number, z: number, yaw = 0) {
  if (Math.max(Math.abs(x), Math.abs(z)) > LIMIT - 3 || docks.some(dock => onPier(dock, x, z, 1.22))) return false
  const along = heading(yaw)
  for (const berth of fishingBerths) {
    const offset = clamp((berth.x - x) * along.x + (berth.z - z) * along.z, -2.15, 2.15)
    if (Math.hypot(berth.x - x - offset * along.x, berth.z - z - offset * along.z) < 2.4) return false
  }
  for (const side of [-1, 1]) {
    const bowX = x + side * along.x * 2.15, bowZ = z + side * along.z * 2.15
    if (docks.some(dock => onPier(dock, bowX, bowZ, .54))) return false
    if (islandIds.some(id => shore(id, bowX, bowZ) > -.67)) return false
  }
  if (islandIds.some(id => shore(id, x, z) > -2.8)) return false
  return distance({ x, z }, arch) > 7 && distance({ x, z }, seaGate) > 6.6
}

export class BoatController {
  x = 0
  z = 0
  yaw = 0
  speed = 0
  underway = false
  wake: Point[] = []

  constructor() { this.call(docks[0]) }

  call(dock: Dock) {
    if (this.underway) return false
    Object.assign(this, dock.berth)
    this.yaw = dock.direction === 1 ? Math.PI : 0
    this.speed = 0
    this.wake = []
    return true
  }

  board(player: Point & { y: number }) {
    if (this.underway || distance(this, player) > 4.5 || Math.abs(player.y - boatDeck) > 2.6) return false
    this.underway = true
    return true
  }

  step(dt: number, throttle: number, steer: number) {
    if (!this.underway) { this.speed = 0; return }
    const nextYaw = this.yaw + steer * dt * (2.05 - .043 * Math.abs(this.speed))
    if (steer && navigable(this.x, this.z, nextYaw)) this.yaw = nextYaw
    const target = throttle > 0 ? 14 : throttle < 0 ? -7 : 0
    this.speed += (target - this.speed) * (1 - Math.exp(-dt * 2.7))
    const direction = heading(this.yaw)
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
    if (!this.wake.length || distance(this.wake[0], this) > .65) {
      this.wake.unshift({ x: this.x, z: this.z })
      this.wake.length = Math.min(19, this.wake.length)
    }
  }
}
