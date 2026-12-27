import * as THREE from 'three'
import { bridges, spawn, blockers, board, buildings, docks, easels, onPier, trailMarkers } from '../world/islandLayout'
import { clamp, smooth, terrainHeight } from '../world/islandTerrain'
import type { Position } from '../world/islandTerrain'
import { heading } from './boatController'
import type { PlayerPhysics } from './playerPhysics'

// Lift a preview until the entire target-to-eye segment clears the terrain.
// The margin also keeps the near clip plane out of the mountainside.
export function clearSight(eye: THREE.Vector3, focus: THREE.Vector3) {
  const dx = eye.x - focus.x, dz = eye.z - focus.z
  const samples = Math.max(1, Math.ceil(Math.hypot(dx, dz) / .12))
  const ceiling = Math.max(focus.y + 340, 430)
  eye.y = Math.min(eye.y, ceiling)
  for (let index = 1; index <= samples; index++) {
    const fraction = index / samples
    const floor = terrainHeight(focus.x + fraction * dx, focus.z + fraction * dz) + .68
    if (floor <= focus.y + (eye.y - focus.y) * fraction) continue
    const slope = fraction < .08 ? fraction + .04 * (1 - fraction / .08) ** 2 : fraction
    eye.y = Math.min(ceiling, Math.max(eye.y, focus.y + (floor - focus.y) / slope))
    if (fraction < 1) focus.y = Math.max(focus.y, (floor - fraction * eye.y) / (1 - fraction))
  }
}

export class CameraRig {
  camera = new THREE.PerspectiveCamera(52, innerWidth / innerHeight, .16, 950)
  focus = new THREE.Vector3()
  yaw = .67
  pitch = .064
  zoom = 1
  view: 'guide' | 'sketch' | null = null
  index = 0
  orbit = 0
  resting = false
  private distance = 8.7
  private manual = 0
  private initialized = false
  private origin = new THREE.Vector3()
  private aim = new THREE.Vector3()
  private transition = 0
  private portraitEye = new THREE.Vector3()
  private portraitAim = new THREE.Vector3()

  resize() {
    this.camera.aspect = innerWidth / innerHeight
    this.camera.updateProjectionMatrix()
  }
  rotate(dx: number, dy: number) {
    if (this.view) return
    this.yaw += dx
    this.pitch = clamp(this.pitch + dy, -.31, 1.08)
    this.manual = 1.15
  }
  walkingYaw(player: PlayerPhysics, forward: number, right: number) {
    if (!forward || right || this.manual || player.mode !== 'walk') return this.yaw
    const pier = docks.find(dock => onPier(dock, player.x, player.z))
    if (!pier || Math.abs(Math.cos(this.yaw)) < .73) return this.yaw
    const straight = Math.round(this.yaw / Math.PI) * Math.PI
    this.yaw += (straight - this.yaw) * .031
    return straight
  }
  preview(view: CameraRig['view'], index = 0) {
    this.origin.copy(this.camera.position)
    this.aim.copy(this.focus)
    this.transition = 0
    this.view = view
    this.index = index
    this.orbit = 0
    this.initialized = false
  }
  private frame(dt: number) {
    const eye = this.camera.position
    if (this.view === 'guide') {
      const target = trailMarkers[this.index]
      this.focus.set(target.x, target.y + 2.5, target.z)
      const outward = new THREE.Vector3(target.x, 0, target.z + 32).normalize()
      eye.copy(this.focus).addScaledVector(outward, 30)
      eye.y += 18
      if (this.index === 0) eye.set(board.x + 10, 13, board.z + 14)
      if (this.index === 7) eye.set(target.x - 14, target.y + 14, target.z + 17)
      if (this.index === 8) eye.set(target.x + 9, target.y + 11, target.z + 11)
      if (this.index === 3) eye.set(target.x - 13, target.y + 14, target.z + 22)
      if (this.index === 6) eye.set(8, 128, -8)
      eye.y = Math.max(eye.y, terrainHeight(eye.x, eye.z) + 7)
      this.transition += dt
      const blend = 1 - smooth(0, .92, this.transition)
      eye.lerp(this.origin, blend)
      eye.y = Math.max(eye.y, terrainHeight(eye.x, eye.z) + 1.4)
      this.focus.lerp(this.aim, blend)
    } else {
      const site = easels[this.index]
      const wide = this.index === 5
      const angle = (wide ? 0 : Math.atan2(site.x, site.z + 32)) + this.orbit
      const radius = [44, 29, 27, 38, 38, 110][this.index]
      const height = [36, 34, 29, 40, 41, 316][this.index]
      this.focus.set(wide ? 0 : site.x, wide ? 74 : site.y + 2.2, wide ? 25 : site.z)
      eye.set(Math.sin(angle) * radius, height, Math.cos(angle) * radius)
      eye.multiplyScalar(clamp(1.19 / this.camera.aspect, 1, 3)).add(this.focus)
      eye.y = Math.max(eye.y, terrainHeight(eye.x, eye.z) + 23)
    }
    this.focus.y = Math.max(this.focus.y, terrainHeight(this.focus.x, this.focus.z) + 2.2)
    clearSight(eye, this.focus)
    this.camera.lookAt(this.focus)
  }

  opening(t: number) {
    const lift = smooth(1.25, 2.95, t), down = smooth(3.56, 5.22, t), home = smooth(5.12, 6, t)
    const eye = this.camera.position
    eye.set(3.05 + .31 * t, 6.37, 62.11)
    this.focus.set(3.65, 6.36, 60.76)
    // Pull out from under the eaves before gaining altitude.
    eye.z += 7 * smooth(.95, 1.62, t)
    eye.lerp(new THREE.Vector3(9, 123, -7), lift).lerp(new THREE.Vector3(-4.2, 10.3, 82), down)
    this.focus.lerp(new THREE.Vector3(0, 118.7, -34), lift).lerp(new THREE.Vector3(-1, 4.8, 66), down)
    const length = 8.7 * Math.cos(this.pitch)
    eye.lerp(new THREE.Vector3(spawn.x - length * Math.sin(this.yaw), spawn.y + 2.18 + 8.7 * Math.sin(this.pitch), spawn.z + length * Math.cos(this.yaw)), home)
    this.focus.lerp(new THREE.Vector3(spawn.x, spawn.y + 2.18, spawn.z), home)
    eye.y = Math.max(eye.y, terrainHeight(eye.x, eye.z) + 1.35)
    this.camera.lookAt(this.focus)
  }

  frameSpeaker(player: PlayerPhysics, site: Position) {
    const facing = Math.atan2(player.x - site.x, player.z - site.z)
    this.portraitAim.set(site.x, site.y + .59, site.z)
    let best = Infinity
    for (const turn of [.62, -.62, 1.05, -1.05, 1.48, -1.48]) {
      const dx = 4.55 * Math.sin(facing + turn), dz = 4.55 * Math.cos(facing + turn)
      let rise = 2.17
      for (let index = 1; index <= 8; index++) {
        const fraction = index / 8, east = site.x + dx * fraction, south = site.z + dz * fraction
        let floor = terrainHeight(east, south)
        for (const bridge of bridges) {
          if (Math.abs(bridge.x - east) < bridge.span / 2 + .28 && Math.abs(bridge.z - south) < 1.2)
            floor = Math.max(floor, bridge.y + 2.35)
        }
        for (const house of blockers) {
          if (Math.abs(house.x - east) < house.width * .55 && Math.abs(house.z - south) < house.depth * .64) floor = Math.max(floor, house.y + house.height)
        }
        rise = Math.max(rise, 1 + (floor - site.y - .5) / fraction)
      }
      const cost = rise + Math.abs(turn) * .6
      if (cost >= best) continue
      best = cost
      this.portraitEye.set(site.x + dx, site.y + rise, site.z + dz)
    }
  }
  portrait(dt: number) {
    const weight = 1 - Math.exp(-dt * 7)
    this.camera.position.lerp(this.portraitEye, weight)
    this.focus.lerp(this.portraitAim, weight)
    this.camera.lookAt(this.focus)
  }
  court() {
    const { x, y, z } = buildings.court
    const wide = Math.max(1, 1.12 / this.camera.aspect)
    // Keep the lower-right ray over the beach, clear of the steep bank north of the court.
    this.focus.set(x + 1.8, y + 1, z + .375)
    this.camera.position.set(x + 9.5 * wide, y + 10.25 * wide, z + .375)
    this.camera.lookAt(this.focus)
  }
  panorama(time: number, duration: number) {
    const { x, y, z } = buildings.tower
    const phase = time / duration, rise = smooth(.1, .66, phase), home = smooth(.79, 1, phase)
    const wide = Math.max(1, 1.25 / this.camera.aspect)
    const angle = smooth(.045, .98, phase) * Math.PI * 2 + .31
    const radius = 13 + rise * 165 * wide
    this.focus.set(x, y + 4 - rise * 80, z + rise * 59)
    this.camera.position.set(Math.sin(angle) * radius, y + 5 + rise * 282 * wide, z + Math.cos(angle) * radius)
    const weight = 1 - smooth(0, .12, phase) + home
    this.camera.position.lerp(this.origin, weight)
    this.focus.lerp(this.aim, weight)
    this.camera.lookAt(this.focus)
  }
  update(player: PlayerPhysics, dt: number) {
    if (this.view) { this.frame(dt); return }
    const boat = player.riding, flying = player.mode === 'glide'
    this.manual = Math.max(0, this.manual - dt)
    const follow = this.initialized ? 1 - Math.exp(-6 * dt) : 1
    if ((boat || flying) && !this.manual) {
      const angle = player.yaw - this.yaw
      this.yaw += Math.atan2(Math.sin(angle), Math.cos(angle)) * follow
      this.pitch += ((flying ? .39 : .17) - this.pitch) * follow
    }
    const direction = heading(this.yaw)
    this.distance += ((boat ? 14.8 : flying ? 12.3 : this.resting ? 12.4 : 8.7) * this.zoom - this.distance) * follow
    const length = this.distance * Math.cos(this.pitch)
    const rise = this.distance * Math.sin(this.pitch) + (boat ? 3.8 : 2.18)
    const eye = this.camera.position
    const x = player.x - length * direction.x, z = player.z - length * direction.z
    let high = player.y + rise
    for (let step = 1; step <= 12; step++) {
      const amount = step / 12, east = player.x + (x - player.x) * amount, south = player.z + (z - player.z) * amount
      let level = Math.max(0, terrainHeight(east, south))
      for (const site of blockers) {
        if (Math.abs(east - site.x) < site.width * .5 + .85 && Math.abs(south - site.z) < site.depth * .5 + .9) level = Math.max(level, site.y + site.height)
      }
      high = Math.max(high, player.y + 1 + (level + .46 - player.y - 1) / amount)
    }
    const pivot = player.y + (boat ? 3.8 : this.resting ? 1.59 : 2.18)
    high = Math.min(high, player.y + 23)
    eye.set(x, this.initialized ? THREE.MathUtils.lerp(eye.y, high, 1 - Math.exp(-dt * 14)) : high, z)
    eye.y = Math.max(eye.y, terrainHeight(x, z) + .82, .72)
    this.focus.set(player.x, pivot, player.z)
    this.camera.lookAt(this.focus)
    this.initialized = true
  }
}
