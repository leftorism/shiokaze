import * as THREE from 'three'
import { bridges, spawn, blockers, board, buildings, docks, easels, onPier, trailMarkers,
  clamp, distance, islands, lookout, neighbors, obstructed, onsenSource, signs, smooth, sunflowerMeadow, teaSeat,
  terrainHeight, travelers, waterwheel, windSites, type Position } from '../world/archipelagoV2'
import { heading } from './boatController'
import type { PlayerPhysics } from './playerPhysics'

// Lift a preview until the entire target-to-eye segment clears the terrain.
// The margin also keeps the near clip plane out of the mountainside.
export function clearSight(eye: THREE.Vector3, focus: THREE.Vector3) {
  const dx = eye.x - focus.x, dz = eye.z - focus.z
  const samples = Math.max(1, Math.ceil(Math.hypot(dx, dz) / .12))
  const ceiling = Math.max(focus.y + 340, 430, Math.min(eye.y, 1880))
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

// Half-extents include clearance for the sides of the face and the near plane.
const portraitObstacles = [
  // Projecting eaves, veranda posts and the mill's side wheel extend past
  // the walk blockers. Include the trough crossing the front of the mill.
  ...blockers.map(p => ({ ...p, w: p.width / 2 + (p.x === buildings.mill.x ? 1.7 : .58),
    d: p.depth / 2 + 1.48, height: p.height })),
  { ...waterwheel, y: buildings.mill.y - .5, w: 8.1, d: 1.55, height: 4 },
  ...signs.map(p => ({ ...p, w: 1.52, d: .7, height: 2.65 })),
  ...easels.map(p => ({ ...p, w: .98, d: .78, height: 2.42 })),
  // Momo carries the easel to the rail when the sketch quest is complete.
  { x: lookout.x + lookout.width / 2 - .96, z: lookout.z - .76, y: lookout.y, w: .78, d: .98, height: 2.42 },
  ...windSites.map(p => p.id.startsWith('chime')
    ? { ...p, w: 2, d: .72, height: 3.58 } : { ...p, w: .85, d: .82, height: 1.91 }),
  ...bridges.map(p => ({ ...p, w: p.span / 2 + .28, d: 1.25, height: 2.35 })),
  { ...onsenSource, w: 1.7, d: 1.7, height: 2.4 },
  { ...buildings.cave, x: buildings.cave.x - 4.6, z: buildings.cave.z - 3.2, w: 1.25, d: 1.25, height: 1.48 },
]
const parasols = [{ ...buildings.tea, scale: 1 }, { ...teaSeat, scale: .84 }]
function portraitBlocked(x: number, y: number, z: number) {
  if (obstructed(x, y, z)) return true
  for (const p of portraitObstacles) {
    if (Math.abs(x - p.x) < p.w && Math.abs(z - p.z) < p.d && y >= p.y - .25 && y < p.y + p.height) return true
  }
  for (const p of parasols) {
    const r = Math.hypot(x - p.x, z - p.z) / p.scale, height = (y - p.y) / p.scale
    // Tea is served underneath the canopy. Leave that space open except for its pole.
    if (height > -.2 && height < 5 && (r < .55 || (r < 3.9 && height > 2.8))) return true
  }
  const cave = buildings.cave, across = Math.abs(x - cave.x), back = z - cave.z
  if (across > 1.62 && across < 5.6 && back > -2.42 && back < 7 && y < cave.y + 6.8) return true
  // Flowers grow right up to the southern edge where Hana stands.
  return Math.abs(x - sunflowerMeadow.x) < sunflowerMeadow.halfWidth &&
    Math.abs(z - sunflowerMeadow.z) < sunflowerMeadow.halfDepth - .12 && y < sunflowerMeadow.y + 2.8
}

function portraitHeight(site: Position) {
  if (distance(site, travelers.团子) < .01) return .24
  if (distance(site, travelers.豆豆) < .01) return .87
  if (distance(site, neighbors.璃音) < .01) return 1.46
  return 1.12
}

export class CameraRig {
  camera = new THREE.PerspectiveCamera(50, (globalThis.innerWidth || 16) / (globalThis.innerHeight || 9), .16, 2400)
  focus = new THREE.Vector3()
  yaw = spawn.yaw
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

  private breathe(fov: number, dt: number) {
    const change = fov - this.camera.fov
    if (Math.abs(change) < .001) return
    this.camera.fov += change * (1 - Math.exp(-dt * 4.6))
    this.camera.updateProjectionMatrix()
  }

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
    if (!pier || Math.abs(player.z - pier.start) < 2 || Math.abs(Math.cos(this.yaw)) < .73) return this.yaw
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
      const outward = new THREE.Vector3(target.x, 0, target.z - islands.main.z).normalize()
      eye.copy(this.focus).addScaledVector(outward, 30)
      eye.y += 18
      if (this.index === 0) eye.set(board.x + 20, 15, board.z + 21)
      if (this.index === 7) eye.set(target.x - 14, target.y + 14, target.z + 17)
      if (this.index === 8) eye.set(target.x + 9, target.y + 11, target.z + 11)
      if (this.index === 3) eye.set(target.x - 13, target.y + 14, target.z + 22)
      if (this.index === 6) eye.set(target.x - 18, target.y + 23, target.z + 35)
      eye.y = Math.max(eye.y, terrainHeight(eye.x, eye.z) + 7)
      this.transition += dt
      const blend = 1 - smooth(0, .92, this.transition)
      eye.lerp(this.origin, blend)
      eye.y = Math.max(eye.y, terrainHeight(eye.x, eye.z) + 1.4)
      this.focus.lerp(this.aim, blend)
    } else {
      const site = easels[this.index]
      const wide = this.index === 5
      const angle = (wide ? 0 : Math.atan2(site.x, site.z - islands.main.z)) + this.orbit
      const radius = [55, 46, 39, 57, 58, 256][this.index]
      const height = [35, 43, 36, 62, 69, 660][this.index]
      this.focus.set(wide ? 0 : site.x, wide ? 106 : site.y + 2.2, wide ? 5 : site.z)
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
    const tower = buildings.tower
    eye.set(-13 + t * 2, 7, 101)
    this.focus.set(3, 4.8, board.z)
    eye.lerp(new THREE.Vector3(54, 221, 47), lift).lerp(new THREE.Vector3(-7, 12, 80), down)
    this.focus.lerp(new THREE.Vector3(tower.x, tower.y + 3, tower.z), lift)
      .lerp(new THREE.Vector3(spawn.x + 2, spawn.y + 2, spawn.z - 4), down)
    const length = 8.7 * Math.cos(this.pitch)
    eye.lerp(new THREE.Vector3(spawn.x - length * Math.sin(this.yaw), spawn.y + 2.18 + 8.7 * Math.sin(this.pitch), spawn.z + length * Math.cos(this.yaw)), home)
    this.focus.lerp(new THREE.Vector3(spawn.x, spawn.y + 2.18, spawn.z), home)
    eye.y = Math.max(eye.y, terrainHeight(eye.x, eye.z) + 1.35)
    this.camera.lookAt(this.focus)
  }

  frameSpeaker(player: PlayerPhysics, site: Position, targetHeight = portraitHeight(site)) {
    const facing = Math.atan2(player.x - site.x, player.z - site.z)
    const low = targetHeight < .55
    const aim = site.y + targetHeight
    this.portraitAim.set(site.x, aim, site.z)
    const radius = low ? 1.84 : 3.48
    const playerVisible = distance(player, site) > 1.05
    const turns = [.52, -.52, .88, -.88, 1.25, -1.25, 1.62, -1.62, 2.05, -2.05, 2.52, -2.52, Math.PI]
    let best = Infinity
    for (const scale of [1, .8, .64]) for (const turn of turns) {
      const cost = Math.abs(turn) * .52 + (1 - scale) * 2.4
      if (cost >= best) continue
      const reach = radius * scale, samples = Math.ceil(reach / .09)
      const dx = reach * Math.sin(facing + turn), dz = reach * Math.cos(facing + turn)
      const base = aim + (low ? .96 : .92) * scale
      let eyeY = base
      for (let i = 1; i <= samples; i++) {
        const t = i / samples, x = site.x + dx * t, z = site.z + dz * t
        const floor = terrainHeight(x, z) + (low ? .12 : .32)
        eyeY = Math.max(eyeY, aim + (floor - aim) / t)
      }
      if (eyeY > base + 1.35 || cost + eyeY - base >= best) continue
      // Test the final ray: lifting the eye to clear a slope can put an
      // earlier sample inside an awning or a parasol.
      let blocked = false
      for (let i = 1; i <= samples; i++) {
        const t = i / samples, x = site.x + dx * t, z = site.z + dz * t, y = aim + t * (eyeY - aim)
        if (portraitBlocked(x, y, z) ||
          (playerVisible && Math.hypot(x - player.x, z - player.z) < .69 && y < player.y + 1.62)) {
          blocked = true
          break
        }
      }
      if (blocked) continue
      best = cost + eyeY - base
      this.portraitEye.set(site.x + dx, eyeY, site.z + dz)
    }
    if (!Number.isFinite(best)) this.portraitEye.set(site.x, aim + 2.5, site.z + .2)
  }
  portrait(dt: number) {
    this.breathe(44, dt)
    const weight = 1 - Math.exp(-dt * 7)
    this.camera.position.lerp(this.portraitEye, weight)
    this.focus.lerp(this.portraitAim, weight)
    this.camera.lookAt(this.focus)
  }
  court(dt = 1 / 120) {
    this.breathe(50, dt)
    const { x, y, z } = buildings.court
    const wide = Math.max(1, 1.12 / this.camera.aspect)
    // Keep the lower-right ray over the beach, clear of the steep bank north of the court.
    this.focus.set(x + .45, y + 1.6, z)
    this.camera.position.set(x + 11.8 * wide, y + 11.6 * wide, z)
    this.camera.lookAt(this.focus)
  }
  panorama(time: number, duration: number) {
    const { x, y, z } = buildings.tower
    const phase = time / duration, rise = smooth(.1, .66, phase), home = smooth(.79, 1, phase)
    const wide = clamp(1.25 / this.camera.aspect, 1, 2.35)
    const angle = smooth(.045, .98, phase) * Math.PI * 2 + .31
    const radius = 15 + rise * 364 * wide
    this.focus.set(x, y + 4 - rise * 97, z + rise * 171)
    this.camera.position.set(this.focus.x + Math.sin(angle) * radius, y + 5 + rise * 545 * wide, this.focus.z + Math.cos(angle) * radius)
    const weight = 1 - smooth(0, .12, phase) + home
    this.camera.position.lerp(this.origin, weight)
    this.focus.lerp(this.aim, weight)
    this.camera.lookAt(this.focus)
  }
  update(player: PlayerPhysics, dt: number) {
    const boat = player.riding, flying = player.mode === 'glide'
    const target = boat ? 50 + 8.5 * smooth(2, 13.5, Math.abs(player.boat.speed))
      : flying ? 54 + 4.5 * smooth(13.6, 23.5, player.speed) : 50
    this.breathe(this.view ? 50 : target, dt)
    if (this.view) { this.frame(dt); return }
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
