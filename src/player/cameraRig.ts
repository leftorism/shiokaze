import * as THREE from 'three'
import { benches, braveMomo, bridges, bridgeRise, spawn, blockers, board, buildings, docks, easels, onPier, teaRest, trailMarkers,
  clamp, distance, islands, lookout, neighbors, obstructed, onsenSource, overArch, seaArch, signs, smooth, summits, sunflowerMeadow, teaSeat,
  safeFooting, terrainHeight, travelers, walkingSurface, waterwheel, windSites, type Position } from '../world/archipelagoV2'
import type { CameraMode } from '../game/v25Contracts'
import { DEFAULT_COMFORT_SETTINGS, KIYOMIZU_STAGE_DECK, MEGA_BRIDGES, queryElevatedCeiling, stepVerticalDeadband,
  VIMS_CAMERA_FILTER, type ComfortCameraSettings } from '../game/v30Contracts'
import type { InterpolatedRenderPose } from './renderPose'
import { heading } from './boatController'
import { legacyTemplePost, templeBlocked, type PlayerPhysics } from './playerPhysics'

const lowestCeiling = KIYOMIZU_STAGE_DECK.undersideY - .32

// Treat elevated solids separately from ground so the camera can pass underneath.
function clearOverhead(eye: THREE.Vector3, focus: THREE.Vector3) {
  if (Math.max(eye.y, focus.y) < lowestCeiling) return
  const samples = Math.max(1, Math.ceil(eye.distanceTo(focus) / .18))
  for (let i = 1; i <= samples; i++) {
    const t = i / samples
    const x = focus.x + (eye.x - focus.x) * t, z = focus.z + (eye.z - focus.z) * t
    const y = focus.y + (eye.y - focus.y) * t
    if (queryElevatedCeiling(x, z, y - .32, y + .32) === undefined) continue
    eye.lerp(focus, 1 - (i - 1) / samples)
    break
  }
}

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
  clearOverhead(eye, focus)
}

// Half-extents include clearance for the sides of the face and the near plane.
const portraitObstacles = [
  // The workshop awning and the bath lantern project past their foundations.
  { ...buildings.glass, z: buildings.glass.z - 1, w: 5.4, d: 1.48, height: 5 },
  { ...buildings.bath, x: buildings.bath.x - 2.6, z: buildings.bath.z + 2, w: .48, d: .48, height: 3.2 },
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
  // Story relocations can arrive as copies from an Expedition snapshot.
  if (distance(site, braveMomo) < .01 || distance(site, neighbors.墨墨) < .01) return 1.384
  if (distance(site, teaRest) < .01 || distance(site, travelers.栗婶) < .01) return 1.38
  if (distance(site, travelers.猿吉) < .01) return 1.334
  if (distance(site, travelers.团子) < .01) return .24
  if (distance(site, travelers.豆豆) < .01) return .87
  if (distance(site, neighbors.璃音) < .01) return 1.46
  return 1.12
}

// At contact distance the dialogue renderer hides the entire foreground
// actor. Make room for both faces only on a clear, same-level patch.
function portraitSpot(player: PlayerPhysics, site: Position): Position {
  if (player.mode !== 'walk' || player.riding || player.floor !== walkingSurface || distance(player, site) >= 1.4) return player
  const facing = Math.atan2(player.x - site.x, player.z - site.z)
  for (const turn of [0, .2, -.2, .4, -.4, .6, -.6, .8, -.8]) {
    const x = site.x + 1.45 * Math.sin(facing + turn), z = site.z + 1.45 * Math.cos(facing + turn)
    const y = walkingSurface(x, z, player.y)
    if (Math.abs(y - player.y) > .32 || !safeFooting(x, y, z) ||
        obstructed((player.x + x) / 2, player.y, (player.z + z) / 2) ||
        player.currentResidents.some(s => Math.abs(s.y - y) < 1.8 && Math.hypot(s.x - x, s.z - z) < .72)) continue
    return { x, y, z }
  }
  return player
}

const minEyeDistance = 2.21
const shoulders = [0, .68, -.68, 1.1, -1.1]

// The walking colliders extend past the deck edge by the player's radius.
// Project onto the deck centreline so the outer half of a rail is ignored too.
function cameraBlocked(x: number, y: number, z: number) {
  if (!obstructed(x, y, z) || legacyTemplePost(x, y, z)) return false
  for (const bridge of bridges) {
    const across = Math.abs(z - bridge.z)
    if (Math.abs(x - bridge.x) > bridge.span / 2 + .32 || Math.abs(across - .958 * bridge.halfWidth) > .32) continue
    const deck = bridge.y + Math.max(0, bridgeRise(x - bridge.x, bridge.span))
    if (y >= deck - .15 && y < deck + 1.55 && !obstructed(x, deck + 1.55, z)) return false
  }
  for (const b of MEGA_BRIDGES) {
    const dx = b.to.x - b.from.x, dz = b.to.z - b.from.z
    const t = ((x - b.from.x) * dx + (z - b.from.z) * dz) / (dx * dx + dz * dz)
    if (t < -.001 || t > 1.001) continue
    const across = Math.hypot(x - b.from.x - dx * t, z - b.from.z - dz * t)
    if (Math.abs(across - b.halfWidth + .12) > .36) continue
    const deck = b.deckBaseY + 4 * b.archRise * t * (1 - t)
    if (y >= deck - .15 && y < deck + 1.55 && !obstructed(x, deck + 1.55, z)) return false
  }
  return true
}

// Head and chest occupy the first two bits. Shoulders follow the avatar yaw.
function visibility(x: number, y: number, z: number, yaw: number, ex: number, ey: number, ez: number, coreOnly = false) {
  const steps = Math.max(1, Math.ceil(Math.hypot(ex - x, ey - y, ez - z) / (coreOnly ? .09 : .16)))
  let mask = 0
  for (let i = 0; i < (coreOnly ? 2 : 4); i++) {
    const side = i < 2 ? 0 : i === 2 ? -.32 : .32
    const sx = x + Math.cos(yaw) * side, sz = z + Math.sin(yaw) * side
    const sy = y + (i === 0 ? 1.32 : i === 1 ? .92 : 1.09)
    for (let j = 1; j <= steps; j++) {
      const t = j / steps
      const px = sx + (ex - sx) * t, py = sy + (ey - sy) * t, pz = sz + (ez - sz) * t
      if (templeBlocked(px, py, pz, .035) || cameraBlocked(px, py, pz)) break
      if (j === steps) mask |= 1 << i
    }
  }
  return mask
}

function clearBoom(x: number, chest: number, z: number, dx: number, dy: number, dz: number, lift: number) {
  const samples = Math.max(1, Math.ceil(Math.hypot(dx, dz) / .16))
  let reach = 1, terrain = false
  for (let index = 1; index <= samples; index++) {
    const fraction = index / samples
    if (fraction > reach) break
    const px = x + fraction * dx, pz = z + fraction * dz
    const base = chest + fraction * dy
    const deficit = Math.max(0, terrainHeight(px, pz)) + .42 + .4 * fraction - base
    if (deficit > lift * fraction / reach) {
      terrain = true
      reach = lift * fraction / deficit
      if (reach < fraction) return { reach: (index - 1) / samples, terrain }
    }
    const ratio = fraction / reach
    const low = base + lift * ratio, high = low + .61 * (1 - ratio)
    const underArch = high > 7.35 && overArch(px, pz)
    if ((high >= lowestCeiling && queryElevatedCeiling(px, pz, low - .32, high + .32) !== undefined) ||
        (!underArch && (cameraBlocked(px, low, pz) || cameraBlocked(px, high, pz) ||
          templeBlocked(px, low, pz, .06) || templeBlocked(px, high, pz, .06))))
      return { reach: (index - 1) / samples, terrain: false }
  }
  return { reach, terrain }
}

// Probe the full, unshortened arm. Testing the already ducked pose would
// release the camera while the trailing end was still under the stone.
function archDuck(focus: THREE.Vector3, eye: THREE.Vector3) {
  if (focus.y >= 9.4) return 0
  const dx = eye.x - focus.x, dz = eye.z - focus.z
  if (Math.abs(focus.x - seaArch.x) > Math.abs(dx) + 15 ||
      Math.abs(focus.z - seaArch.z) > Math.abs(dz) + 11) return 0
  const samples = Math.max(1, Math.ceil(Math.hypot(dx, dz) / .15))
  const approaching = (focus.x - seaArch.x) * dx + (focus.z - seaArch.z) * dz >= 0
  let approach = 0
  for (let i = 0; i <= samples; i++) {
    const t = i / samples, x = focus.x + dx * t, z = focus.z + dz * t
    const y = focus.y + (eye.y - focus.y) * t
    if (obstructed(x, y, z) || (y > 7.35 && overArch(x, z))) return 1
    if (!approaching) continue
    // Start dipping six metres before the rim. The conservative envelope
    // covers even the wider outer courses of the arch and a moving near plane.
    const gap = Math.max(Math.abs(x - seaArch.x) - 8.25, Math.abs(z - seaArch.z) - 4.2)
    approach = Math.max(approach, (1 - smooth(0, 6, gap)) * smooth(7.15, 7.35, y))
  }
  return approach
}

export class CameraRig {
  comfort: ComfortCameraSettings = { ...DEFAULT_COMFORT_SETTINGS }
  camera = new THREE.PerspectiveCamera(this.comfort.baseFov, (globalThis.innerWidth || 16) / (globalThis.innerHeight || 9), .28, 7200)
  /** Set before the first simulation tick when driving follow from the display loop. */
  renderFrameDriven = false
  focus = new THREE.Vector3()
  mode: CameraMode = 'drag'
  nearbySpeaker: Position | null = null
  fishingActive = false
  private shoulder = 0
  private approach = 0
  private approachSide = 0
  private approachX = 0
  private approachZ = 0
  private approachTurn = 0
  private leadX = 0
  private leadZ = 0
  private duck = 0
  private cue = new THREE.Vector3()
  yaw = spawn.yaw
  pitch = .064
  zoom = 1
  view: 'guide' | 'sketch' | null = null
  index = 0
  orbit = 0
  resting = false
  get seated() { return this.resting }
  set seated(value: boolean) { this.resting = value }
  private bench?: typeof benches[number]
  private boom = 1
  private slide = 0
  private shoulderHold = 0
  private chosenSide = 0
  private shoulderLift = 0
  private escapeTurn = 0
  private templeTurn = 0
  private detour = 0
  private previousEye = new THREE.Vector3()
  private previousAim = new THREE.Vector3()
  private lift = 0
  private terrainTilt = 0
  private lastYaw = this.yaw
  private filteredFootY = NaN
  private framedX = 0
  private framedZ = 0
  private landingBuffer = 0
  private wasGrounded = false
  private wasResting = false
  private subject?: PlayerPhysics
  private poseVersion = -1
  private distance = 8.7
  private manual = 0
  private initialized = false
  private origin = new THREE.Vector3()
  private aim = new THREE.Vector3()
  private transition = 0
  private portraitEye = new THREE.Vector3()
  private portraitAim = new THREE.Vector3()
  private portraitFov = 44
  private portraitActor?: { player: PlayerPhysics; origin: Position; spot: Position; yaw: number; posed: number; version: number }

  private releasePortrait() {
    const actor = this.portraitActor
    if (!actor) return
    const { player, origin, spot } = actor
    this.portraitActor = undefined
    if (player.poseVersion !== actor.version || player.yaw !== actor.posed || player.mode !== 'walk') return
    player.prevYaw = player.yaw = actor.yaw
    if (spot === player || player.x !== spot.x || player.y !== spot.y || player.z !== spot.z) return
    // A quest may have moved a resident onto the old spot during dialogue.
    if (obstructed(origin.x, origin.y, origin.z) ||
        player.currentResidents.some(s => Math.abs(s.y - origin.y) < 1.8 && distance(s, origin) < .72)) return
    player.prevX = player.x = origin.x
    player.prevY = player.y = origin.y
    player.prevZ = player.z = origin.z
  }

  setComfortSettings(patch: Partial<ComfortCameraSettings>) {
    const previous = this.comfort
    this.comfort = { ...previous, ...patch }
    if (this.comfort.baseFov !== previous.baseFov || (!previous.antiVimsEnabled && this.comfort.antiVimsEnabled)) {
      this.camera.fov = this.comfort.baseFov
      this.camera.updateProjectionMatrix()
    }
  }

  private breathe(fov: number, dt: number, rate = 4.6) {
    const change = fov - this.camera.fov
    if (!change) return
    this.camera.fov = Math.abs(change) < .001 ? fov : this.camera.fov + change * (1 - Math.exp(-dt * rate))
    this.camera.updateProjectionMatrix()
  }

  resize() {
    this.camera.aspect = innerWidth / innerHeight
    this.camera.updateProjectionMatrix()
  }
  recenter(player: PlayerPhysics) {
    this.yaw = player.yaw
    this.pitch = player.mode === 'glide' ? .34 : .12
    this.manual = 0
  }

  /** NDC uses +Y up. Angle is clockwise from screen right, in radians. */
  projectCue(target: Position) {
    const c = this.camera
    c.updateWorldMatrix(true, false)
    const v = this.cue.set(target.x, target.y, target.z).applyMatrix4(c.matrixWorldInverse)
    // Keep left/right correct behind the eye. Project onto the frame edge
    // without dividing by a negative (or zero) perspective depth.
    const depth = -v.z, m = c.projectionMatrix.elements
    const x = v.x * m[0], y = v.y * m[5]
    const extent = Math.max(Math.abs(x), Math.abs(y))
    const onScreen = depth >= c.near && depth <= c.far && extent <= depth
    if (!onScreen && extent < 1e-6) return { onScreen, nx: 0, ny: -1, angle: Math.PI / 2 }
    const scale = onScreen ? depth : extent
    return { onScreen, nx: x / scale, ny: y / scale, angle: Math.atan2(-y, x) }
  }

  rotate(dx: number, dy: number) {
    if (this.view) return
    this.yaw += dx
    this.pitch = clamp(this.pitch + dy, -.31, 1.08)
    this.manual = this.comfort.antiVimsEnabled ? 3 : 1.15
  }
  walkingYaw(player: PlayerPhysics, forward: number, right: number) {
    if (!forward || right || this.manual || player.mode !== 'walk') return this.yaw
    const pier = docks.find(dock => onPier(dock, player.x, player.z))
    if (!pier || Math.abs(player.z - pier.start) < 2 || Math.abs(Math.cos(this.yaw)) < .73) return this.yaw
    const straight = Math.round(this.yaw / Math.PI) * Math.PI
    this.yaw += (straight - this.yaw) * (this.comfort.antiVimsEnabled ? .0015 : .031)
    return straight
  }
  preview(view: CameraRig['view'], index = 0) {
    this.releasePortrait()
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
      const site = easels[this.index] ?? (this.index === 6 ? buildings.lighthouse : this.index === 7 ? summits.east : easels[0])
      const wide = this.index === 5
      const angle = (wide ? 0 : Math.atan2(site.x, site.z - islands.main.z)) + this.orbit
      const radius = [55, 46, 39, 57, 58, 256, 54, 62][this.index] ?? 55
      const height = [35, 43, 36, 62, 69, 176, 48, 56, 64][this.index] ?? 48
      this.focus.set(site.x, site.y + 2.2, site.z)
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
    this.releasePortrait()
    this.portraitFov = 44
    const low = targetHeight < .55
    const spot = low ? player : portraitSpot(player, site)
    const facing = Math.atan2(spot.x - site.x, spot.z - site.z)
    const aim = site.y + targetHeight
    this.portraitAim.set(site.x, aim, site.z)
    const gap = distance(spot, site)
    const pair = !low && gap > .01 && gap < 4
    const close = pair && gap > 1.05 && gap < 1.65
    const bath = distance(site, travelers.猿吉) < .01
    const rail = distance(site, braveMomo) < .01
    const radius = low ? 1.84 : (close && !bath) ? gap * 2.05 : Math.max(bath ? 3.96 : 3.48, pair ? gap + 1.42 : 0)
    const preferred = close ? .625 : .56
    // Look across the bath toward the steaming emerald pool. At the lookout,
    // turn clockwise past the corner post before trying the other safe shoulders.
    const hero = bath ? .46 : rail ? -preferred - Math.PI / 10 : 0
    const turns = [.56, -.56, .625, -.625, .5, -.5, .88, -.88, 1.25, -1.25, 1.62, -1.62, 2.05, -2.05, 2.52, -2.52, Math.PI]
    if (hero) turns.unshift(hero)
    let best = Infinity
    for (const scale of [1, .8, .64]) for (const turn of turns) {
      const cost = (hero ? Math.abs(turn - hero) : Math.abs(Math.abs(turn) - preferred)) * .52 + (1 - scale) * 2.4
      if (cost >= best) continue
      const reach = radius * scale, samples = Math.ceil(reach / .09)
      const dx = reach * Math.sin(facing + turn), dz = reach * Math.cos(facing + turn)
      const base = aim + (low ? .96 : bath ? .64 : close ? 1.08 : .92) * scale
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
          (gap > 1.05 && Math.hypot(x - spot.x, z - spot.z) < .69 && y < spot.y + 1.62)) {
          blocked = true
          break
        }
      }
      if (blocked) continue
      // Prefer a two-shot. At touching distance a wider side angle is
      // necessary to keep the foreground head out of the speaker's eyes.
      let penalty = 0
      if (pair) {
        if (gap * Math.abs(Math.sin(turn)) < (close ? .6 : .69)) penalty = 2
        for (let i = 1; i <= samples; i++) {
          const t = i / samples
          const x = spot.x + (site.x + dx - spot.x) * t, z = spot.z + (site.z + dz - spot.z) * t
          const y = spot.y + 1.32 + (eyeY - spot.y - 1.32) * t
          if (portraitBlocked(x, y, z)) { penalty += 3; break }
        }
      }
      if (cost + eyeY - base + penalty >= best) continue
      best = cost + eyeY - base + penalty
      this.portraitEye.set(site.x + dx, eyeY, site.z + dz)
    }
    if (!Number.isFinite(best)) this.portraitEye.set(site.x, aim + 2.5, site.z + .2)
    else if (pair) {
      const eye = this.portraitEye, face = this.cue.set(spot.x, spot.y + 1.32, spot.z)
      const far = eye.distanceTo(this.portraitAim), near = eye.distanceTo(face)
      const angle = Math.acos(clamp((far * far + near * near - face.distanceToSquared(this.portraitAim)) / (2 * far * near), -1, 1))
      this.portraitAim.lerp(face, far / (far + near))
      if (bath) {
        this.portraitAim.y -= .41
        this.portraitAim.x += (onsenSource.x - site.x) * .06
        this.portraitAim.z += (onsenSource.z - site.z) * .06
      }
      const half = angle / 2 + Math.atan2(.24, Math.min(near, far))
      this.portraitFov = clamp(2 * Math.atan(Math.tan(half) / this.camera.aspect) * 180 / Math.PI, 44, 100)
      // Open the foreground actor's shoulders to the lens while dialogue
      // freezes movement. Restore the walking yaw on exit, never after a warp.
      if (gap > 1.05 && player.mode === 'walk' && !player.riding) {
        const lens = Math.atan2(eye.x - spot.x, spot.z - eye.z)
        const toward = Math.atan2(site.x - spot.x, spot.z - site.z)
        const posed = lens + .23 * Math.sign(Math.sin(toward - lens))
        const origin = { x: player.x, y: player.y, z: player.z }
        this.portraitActor = { player, origin, spot, yaw: player.yaw, posed, version: player.poseVersion }
        player.prevX = player.x = spot.x
        player.prevY = player.y = spot.y
        player.prevZ = player.z = spot.z
        player.prevYaw = player.yaw = posed
      }
    }
  }
  portrait(dt: number) {
    this.breathe(this.portraitFov, dt)
    const weight = 1 - Math.exp(-dt * 7)
    this.camera.position.lerp(this.portraitEye, weight)
    this.focus.lerp(this.portraitAim, weight)
    this.camera.lookAt(this.focus)
    this.camera.updateMatrixWorld()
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
    const phase = duration > 0 ? clamp(time / duration, 0, 1) : 1, rise = smooth(.1, .66, phase), home = smooth(.79, 1, phase)
    const wide = clamp(1.25 / this.camera.aspect, 1, 2.35)
    if (this.comfort.antiVimsEnabled) {
      // A locked wide shot. One slow breath moves both points equally,
      // with .8 m total travel over the entire performance.
      const breath = .4 * Math.sin(Math.PI * phase) ** 2
      this.focus.set(x, y - 2.8 + breath, z)
      this.camera.position.set(x + 18 * wide, y + 28.5 + breath, z + 62 * wide)
      this.camera.up.set(0, 1, 0)
      this.camera.lookAt(this.focus)
      return
    }
    const angle = smooth(.045, .98, phase) * Math.PI * 2 + .31
    const radius = 14 + rise * 44 * wide
    this.focus.set(x, y + 3.2 - rise * 6, z + rise * 14)
    this.camera.position.set(x + Math.sin(angle) * radius, y + 4.5 + rise * 24, z + Math.cos(angle) * radius)
    const weight = 1 - smooth(0, .12, phase) + home
    this.camera.position.lerp(this.origin, weight)
    this.focus.lerp(this.aim, weight)
    this.camera.lookAt(this.focus)
  }
  update(player: PlayerPhysics, dt: number) {
    if (!this.renderFrameDriven) this.followPlayer(player, dt)
  }

  /** Use once per display frame with the same pose as the avatar and hull. */
  updateRenderFrame(player: PlayerPhysics, renderDt: number, pose?: InterpolatedRenderPose) {
    this.renderFrameDriven = true
    this.followPlayer(player, renderDt, pose)
  }

  private frameAvatar(x: number, y: number, z: number, dt: number) {
    const eye = this.camera.position
    const dx = this.focus.x - eye.x, dz = this.focus.z - eye.z
    const radius = Math.hypot(dx, dz)
    if (radius > .001) {
      const along = ((x - eye.x) * dx + (z - eye.z) * dz) / radius
      const half = Math.atan(.82 / this.camera.projectionMatrix.elements[5])
      const low = Math.atan2(eye.y - y, along) - half
      const high = Math.atan2(eye.y - y - 1.65, along) + half
      const target = Math.atan2(eye.y - this.focus.y, radius)
      const filtered = this.initialized && this.comfort.antiVimsEnabled && !this.manual && this.lift > 0
        ? this.terrainTilt + clamp(target - this.terrainTilt, -dt, dt) : target
      this.terrainTilt = low <= high ? clamp(filtered, low, high) : (low + high) * .5
      if (Math.abs(this.terrainTilt - target) > 1e-6) this.focus.y = eye.y - radius * Math.tan(this.terrainTilt)
    }
    this.camera.up.set(0, 1, 0)
    this.camera.lookAt(this.focus)
    this.camera.updateMatrixWorld()
    const feet = Math.abs(this.cue.set(x, y, z).project(this.camera).x)
    const crown = Math.abs(this.cue.set(x, y + 1.65, z).project(this.camera).x)
    const extent = Math.max(feet, crown)
    if (extent > .8) {
      this.focus.lerp(this.cue.set(x, y + .825, z), smooth(.8, .94, extent))
      this.camera.lookAt(this.focus)
    }
    if (eye.distanceTo(this.focus) < minEyeDistance) this.focus.sub(eye).setLength(minEyeDistance).add(eye)
  }

  // A clear target pose does not guarantee a clear interpolation: a column
  // can lie between shoulders. Check the actual eye, including escape turns.
  private clearTempleView(x: number, y: number, z: number, yaw: number, dt: number) {
    const eye = this.camera.position
    const dx = eye.x - x, dz = eye.z - z, radius = Math.hypot(dx, dz)
    const bearing = Math.atan2(-dx, dz)
    const visible = (turn: number, reach: number, up: number) =>
      (visibility(x, y, z, yaw, x - reach * Math.sin(bearing + turn), y + up,
        z + reach * Math.cos(bearing + turn), true) & 3) === 3
    if (!this.templeTurn && visible(0, radius, eye.y - y)) return
    // Prefer shortening on the same side. If the player is against a post,
    // ease back from the last safe bearing without crossing the post again.
    const prior = this.templeTurn
    const towardCenter = prior - clamp(prior, -dt * 1.7, dt * 1.7)
    const sign = Math.sign(prior) || -Math.sign(this.chosenSide) || 1
    const reach = Math.min(3.2, Math.max(2.45, radius))
    const turns = [towardCenter, prior, 0]
    for (let i = 1; i <= 16; i++) turns.push(i * sign * Math.PI / 16, -i * sign * Math.PI / 16)
    for (const turn of turns) {
      for (const up of [Math.min(eye.y - y, 2.6), 1.35, 3.65]) {
        if (!visible(turn, reach, up)) continue
        this.templeTurn = turn
        if (!turn && visible(0, radius, eye.y - y)) return
        eye.set(x - reach * Math.sin(bearing + turn), y + up, z + reach * Math.cos(bearing + turn))
        this.focus.set(x, y + 1.12, z)
        this.boom = Math.min(this.boom, reach / this.distance)
        return
      }
    }
  }

  // Ease the final solved pose too. During a change of escape bearing, a
  // straight lerp can cut a corner through a post or the player.
  private easeTempleView(x: number, y: number, z: number, yaw: number, dt: number) {
    const eye = this.camera.position, old = this.previousEye
    const travel = old.distanceTo(eye)
    if (travel < .001 || !dt) return
    const weight = Math.min(1, 16 * dt / travel)
    const a = Math.atan2(old.x - x, old.z - z)
    const turn = Math.atan2(eye.x - x, eye.z - z) - a
    const angle = Math.atan2(Math.sin(turn), Math.cos(turn))
    const start = Math.hypot(old.x - x, old.z - z), end = Math.hypot(eye.x - x, eye.z - z)
    if (Math.abs(angle) < .1 || Math.sign(angle) === this.detour) this.detour = 0
    const step = this.detour ? this.detour * dt * 2.4 : clamp(angle, -3 * dt, 3 * dt)
    const tryPose = (bearing: number, radius: number, ey: number) => {
      const ex = x + Math.sin(bearing) * radius, ez = z + Math.cos(bearing) * radius
      if (Math.hypot(radius, ey - y - 1) < minEyeDistance ||
          (visibility(x, y, z, yaw, ex, ey, ez, true) & 3) !== 3) return false
      eye.set(ex, ey, ez)
      this.focus.lerp(this.previousAim, 1 - weight)
      return true
    }
    const radius = THREE.MathUtils.lerp(start, this.detour ? Math.min(3, end) : end, weight)
    const ey = THREE.MathUtils.lerp(old.y, eye.y, weight)
    if (tryPose(a + step, radius, ey)) return
    // Keep moving around a corner on a shorter arc. Never extend the arm
    // while pinned behind a post, even when the far shoulder has cleared.
    const shorter = Math.max(2.26, Math.min(radius, start - 12 * dt))
    if (tryPose(a + step, shorter, ey) || tryPose(a + step * .5, shorter, old.y)) return
    // When the short arc runs straight through a post, stay on the other
    // arc until the requested bearing is reachable. Never flip every frame.
    if (!this.detour && Math.abs(angle) > 1 && tryPose(a - Math.sign(angle) * 2.4 * dt, shorter, old.y)) {
      this.detour = -Math.sign(angle)
      return
    }
    if (!tryPose(a, shorter, old.y)) tryPose(a, start, old.y)
  }

  private followPlayer(player: PlayerPhysics, dt: number, pose?: InterpolatedRenderPose) {
    this.releasePortrait()
    const boat = player.riding, flying = player.mode === 'glide'
    const { x, y, z, yaw } = pose ?? player
    const { antiVimsEnabled, baseFov } = this.comfort
    const expansion = antiVimsEnabled || this.view ? 0 : boat ? smooth(14, 26, Math.abs(player.boat.speed))
      : flying ? smooth(16, 32, player.speed) : 0
    this.breathe(baseFov + 3.5 * expansion, dt, 2.2)
    if (this.view) { this.frame(dt); return }
    if (this.subject !== player || this.poseVersion !== player.poseVersion || this.resting !== this.wasResting ||
        Math.hypot(this.framedX - x, this.framedZ - z) > 8) this.initialized = false
    this.subject = player
    this.poseVersion = player.poseVersion
    this.wasResting = this.resting
    const grounded = player.mode === 'walk' || boat
    if (!this.initialized) {
      this.filteredFootY = y
      this.framedX = x
      this.framedZ = z
      this.detour = this.templeTurn = this.chosenSide = this.shoulderLift = 0
      this.approach = this.approachSide = this.approachTurn = this.approachX = this.approachZ = 0
      this.landingBuffer = this.slide = this.shoulderHold = this.escapeTurn = this.lift = this.duck = this.leadX = this.leadZ = 0
    } else if (grounded && !this.wasGrounded && antiVimsEnabled) {
      this.landingBuffer = VIMS_CAMERA_FILTER.landingBufferSec
    }
    this.wasGrounded = grounded
    if (!grounded || !antiVimsEnabled) this.landingBuffer = 0
    const absorb = this.landingBuffer / VIMS_CAMERA_FILTER.landingBufferSec
    this.landingBuffer = Math.max(0, this.landingBuffer - dt)
    this.filteredFootY = stepVerticalDeadband(this.filteredFootY, y, dt * (1 - .65 * absorb), grounded, antiVimsEnabled)
    this.manual = Math.max(0, this.manual - dt)
    const follow = this.initialized ? 1 - Math.exp(-6 * dt) : 1
    if (this.resting) {
      const seat = benches.find(b => distance(player, b) < 1.7)
      if (seat && seat !== this.bench) {
        // sit() has already framed this bench's horizon independently of the avatar.
        this.leadX = this.leadZ = this.duck = 0
        this.pitch = .17
        this.manual = 0
      }
      this.bench = seat
    } else this.bench = undefined
    if (!this.resting && (boat || flying) && !this.manual) {
      const angle = yaw - this.yaw
      this.yaw += Math.atan2(Math.sin(angle), Math.cos(angle)) * follow
      this.pitch += ((flying ? .39 : .17) - this.pitch) * follow
    } else if (!this.resting && this.mode === 'comfort' && player.mode === 'walk' && !boat && !this.manual &&
        Math.hypot(player.vx, player.vz) > .35) {
      const angle = yaw - this.yaw
      const error = Math.atan2(Math.sin(angle), Math.cos(angle))
      // No forced turn when backing up. Limit sideways corrections to a few degrees per second.
      if (Math.abs(error) < Math.PI * .56) {
        const rate = antiVimsEnabled ? .16 : .42
        this.yaw += clamp(error, -.55, .55) * (1 - Math.exp(-rate * dt))
      }
    }
    const onFoot = !boat && !flying && player.mode === 'walk'
    if (this.fishingActive && onFoot) this.pitch = Math.max(.24, this.pitch)
    const framing = !this.resting && onFoot && this.nearbySpeaker && distance(player, this.nearbySpeaker) <= 5.2
    const forward = heading(this.yaw)
    let resident: Position | undefined, nearest = 3.2 ** 2
    if (onFoot && !this.resting && !this.fishingActive) for (const site of player.currentResidents) {
      const dx = site.x - x, dz = site.z - z
      const d2 = dx * dx + dz * dz
      if (d2 > nearest || d2 < .7 ** 2 || Math.abs(site.y - y) > 1.4) continue
      const along = dx * forward.x + dz * forward.z
      if (along <= 0 || along * along < .72 * d2) continue
      nearest = d2
      resident = site
    }
    // A parallel translation of the 8.7 m boom barely separates two heads.
    // Ease in on the same shoulder and swing the short arm around the pair.
    // Keep the player's input yaw intact, including while backing away.
    const settle = this.initialized ? 1 - Math.exp(-8 * dt) : 1
    let turn = 0, aimX = 0, aimZ = 0
    if (resident) {
      const dx = resident.x - x, dz = resident.z - z
      const across = dz * forward.x - dx * forward.z
      const bath = distance(resident, travelers.猿吉) < .01
      const bearing = Math.atan2(across, dx * forward.x + dz * forward.z)
      const swing = bath ? .42 : .93
      // Choose the open side before moving the arm. A workshop wall can
      // otherwise push the escape camera straight behind the player's head.
      if (!this.approachSide) {
        const poolYaw = Math.atan2(onsenSource.x - resident.x, -(onsenSource.z - resident.z))
        const poolErr = (side: number) => {
          const diff = this.yaw + bearing - side * swing - poolYaw
          return Math.abs(Math.atan2(Math.sin(diff), Math.cos(diff)))
        }
        const preferred = bath ? (poolErr(1) <= poolErr(-1) ? 1 : -1) : (Math.abs(across) > .03 ? Math.sign(across) : 1)
        const room = (side: number) => {
          const axis = heading(this.yaw + bearing - side * swing)
          const back = 2.65 * this.zoom
          return clearBoom(x, y + .9, z, -back * axis.x - side * 1.1 * axis.z, 1.21,
            -back * axis.z + side * 1.1 * axis.x, 0).reach
        }
        const reach = room(preferred)
        this.approachSide = reach < 1 && room(-preferred) > reach ? -preferred : preferred
      }
      turn = bearing - this.approachSide * swing
      const gap = Math.sqrt(nearest)
      const share = bath ? .52 : Math.max(.48 / gap, .42 * smooth(2, 2.7, gap))
      aimX = dx * share + (bath ? (onsenSource.x - resident.x) * .14 : 0)
      aimZ = dz * share + (bath ? (onsenSource.z - resident.z) * .14 : 0)
    } else if (this.approach < .02) this.approachSide = 0
    this.approach += ((resident ? 1 : 0) - this.approach) * settle
    this.approachTurn += (turn - this.approachTurn) * settle
    this.approachX += (aimX - this.approachX) * settle
    this.approachZ += (aimZ - this.approachZ) * settle
    this.shoulder += ((framing && !resident ? .48 : 0) - this.shoulder) * follow
    const residentSide = resident ? 1.1 * this.approachSide : 0
    const direction = heading(this.yaw + this.approachTurn)
    // Project the previous framing error onto camera-right only. Forward
    // travel follows the interpolated feet exactly, with no world-axis lag.
    const band = antiVimsEnabled && onFoot && !this.resting ? VIMS_CAMERA_FILTER.lateralDeadbandMeters : 0
    const offset = clamp((x - this.framedX) * -direction.z + (z - this.framedZ) * direction.x, -band, band)
    this.framedX = x + direction.z * offset
    this.framedZ = z - direction.x * offset
    const centerX = this.framedX - direction.z * this.shoulder, centerZ = this.framedZ + direction.x * this.shoulder
    if (this.resting) this.distance = clamp(5.4 * this.zoom, 4.8, 5.8)
    else this.distance += ((boat ? 14.8 : flying ? 12.3 : 8.7) * this.zoom - this.distance) * follow
    // Casting checks the line of sight before fishingActive can become true.
    // Look over the pier edge when stopped broadside, without changing the
    // player's chosen pitch when they walk away.
    const casting = onFoot && player.tools.fishingRod && !this.manual && !this.resting &&
      Math.abs(direction.x) > .65 && Math.hypot(player.vx, player.vz) < .35 &&
      docks.some(d => onPier(d, player.x, player.z))
    const pitch = casting ? Math.max(.24, this.pitch) : this.pitch
    const length = THREE.MathUtils.lerp(this.distance, 2.65 * this.zoom, this.approach) * Math.cos(pitch)
    const foot = clamp(this.filteredFootY, y - 1.2, y + 1.2)
    const head = y + .9
    let pivot = foot + (boat ? 3.8 : this.resting ? 1.59 : 2.18 - .48 * this.approach)
    const maxHeight = foot + (this.resting ? 4.15 : boat ? 12 : 6.4)
    const overhead = queryElevatedCeiling(centerX, centerZ, y, maxHeight + .35)
    const ceiling = overhead === undefined ? maxHeight : Math.min(maxHeight, overhead - .35)
    // Under a low ceiling flatten the arm before shortening it. Otherwise
    // the first near-plane sample can collapse the eye onto the focus.
    pivot = Math.min(pivot, ceiling - .12)
    // A seated sailor's body has zero velocity. Use the hull's signed speed.
    const lead = (boat || flying) && !this.resting && !this.fishingActive && !this.nearbySpeaker
    const hullYaw = pose?.boat.yaw ?? player.boat.yaw
    const vx = boat ? Math.sin(hullYaw) * player.boat.speed : player.vx
    const vz = boat ? -Math.cos(hullYaw) * player.boat.speed : player.vz
    const speed = Math.hypot(vx, vz)
    const scale = lead && speed > 8 ? 2.1 * smooth(8, 22, speed) / speed : 0
    const drift = 1 - Math.exp(-4.5 * dt)
    this.leadX += (vx * scale - this.leadX) * drift
    this.leadZ += (vz * scale - this.leadZ) * drift
    const eye = this.camera.position
    const desired = pivot + length * Math.tan(pitch) + .24 * this.approach
    const height = Math.min(ceiling, Math.max(desired, .85, foot + .85))
    const ease = this.initialized ? 1 - Math.exp(-14 * dt) : 1
    const trace = (side: number, lift: number, facing = direction, raise = 0) =>
      clearBoom(x, head, z, centerX - x - facing.x * length - facing.z * side,
        height + raise - head, centerZ - z - facing.z * length + facing.x * side, lift)
    const center = terrainHeight(x, z) > head ? { reach: 1, terrain: false } : trace(0, 0)
    const extra = center.terrain ? 3.2 * (1 - smooth(1.3, 3.1, center.reach * length)) : 0
    const liftRate = antiVimsEnabled && extra < this.lift ? 1 - Math.exp(-3.5 * dt) : ease
    this.lift += (extra - this.lift) * liftRate
    if (this.lift < .001) this.lift = 0
    const lift = Math.min(this.lift, ceiling - height)
    const lifted = lift ? trace(0, lift) : center
    const nearTemple = y > buildings.tower.y - 5 && y < buildings.tower.y + 9 &&
      Math.abs(x - buildings.tower.x) < length + 24 &&
      z > buildings.tower.z - length - 24 && z < buildings.gate.z + length + 3
    if (nearTemple) {
      this.previousEye.copy(eye)
      this.previousAim.copy(this.focus)
    }
    const check = !this.resting && !boat && (!lifted.terrain || nearTemple)
    const viewMask = (side: number, raise: number, arm: number) =>
      visibility(x, y, z, yaw, x + (centerX - x - direction.x * length - direction.z * side) * arm,
        head + (height + raise - head) * arm + lift,
        z + (centerZ - z - direction.z * length + direction.x * side) * arm)
    const standard = check ? viewMask(0, 0, lifted.reach) : 15
    let slide = 0, raise = 0, clear = lifted.reach
    this.shoulderHold = Math.max(0, this.shoulderHold - dt)
    const courtObstacle = nearTemple && (clear < 1 || (standard & 3) !== 3)
    if (check && (residentSide || clear < 1 || standard !== 15 || this.shoulderHold > 0)) {
      let best = -Infinity
      for (const side of shoulders) {
        if (!nearTemple && this.shoulderHold > 0 && side * this.chosenSide < 0) continue
        const up = side === 0 ? Math.min(.95, ceiling - height - lift) : 0
        for (const rise of up > 0 ? [0, up] : [0]) {
          const reach = side || rise ? trace(side, lift, direction, rise).reach : lifted.reach
          const mask = side || rise ? viewMask(side, rise, reach) : standard
          const count = (mask & 1) + ((mask >> 1) & 1) + ((mask >> 2) & 1) + (mask >> 3)
          const movement = Math.hypot(side - this.slide, rise - this.shoulderLift)
          const keep = this.shoulderHold > 0 && side === this.chosenSide ? (nearTemple ? .56 : .18) : 0
          const shoulder = side === residentSide && residentSide ? .8 : courtObstacle && side ? .42 : 0
          const score = ((mask & 3) === 3 ? 5 : 0) + count / 4 + reach * 1.6 + keep + shoulder
            - .07 * movement - .09 * (Math.abs(side) + rise)
          if (score <= best) continue
          best = score
          slide = side
          raise = rise
          clear = reach
        }
      }
    }
    if (slide && (courtObstacle || Math.sign(slide) !== Math.sign(this.chosenSide))) this.shoulderHold = .68
    if (slide || !this.shoulderHold) this.chosenSide = slide
    this.slide += (slide - this.slide) * ease
    this.shoulderLift += (raise - this.shoulderLift) * ease
    if (Math.abs(slide - this.slide) < .001) this.slide = slide
    if (Math.abs(raise - this.shoulderLift) < .001) this.shoulderLift = raise
    this.shoulderLift = Math.min(this.shoulderLift, ceiling - height - lift)
    if (this.slide !== slide || this.shoulderLift !== raise)
      clear = trace(this.slide, lift, direction, this.shoulderLift).reach
    // Start drawing in just before a rotating boom sweeps into a ridge.
    // The current ray remains a hard limit even on a sudden mouse turn.
    const delta = this.yaw - this.lastYaw
    this.lastYaw = this.yaw
    let goal = clear
    if (this.initialized && !this.resting && dt > 0 && Math.abs(delta) > .0001 && Math.abs(delta) < .2) {
      const turn = clamp(.18 * delta / dt, -.35, .35)
      const steps = Math.ceil(Math.abs(turn) * length / .9)
      for (let index = 1; index <= steps; index++) {
        const next = heading(this.yaw + this.approachTurn + turn * index / steps)
        goal = Math.min(goal, trace(this.slide, lift, next, this.shoulderLift).reach)
      }
    }
    const blend = goal < this.boom ? ease : follow
    this.boom = this.initialized ? Math.min(clear, THREE.MathUtils.lerp(this.boom, goal, blend)) : clear
    const arm = this.boom
    this.focus.set(x + (centerX + this.leadX + this.approachX - x) * arm, head + (pivot - head) * arm,
      z + (centerZ + this.leadZ + this.approachZ - z) * arm)
    eye.set(x + (centerX - x - length * direction.x - this.slide * direction.z) * arm,
      head + (height + this.shoulderLift - head) * arm + lift,
      z + (centerZ - z - length * direction.z + this.slide * direction.x) * arm)
    const dip = archDuck(this.focus, eye)
    this.duck = Math.max(dip, this.duck * (1 - follow))
    if (this.duck > .001) {
      const reach = 1 - .58 * this.duck
      eye.x = centerX + (eye.x - centerX) * reach
      eye.z = centerZ + (eye.z - centerZ) * reach
      eye.y = THREE.MathUtils.lerp(eye.y, Math.min(eye.y, 7.15), this.duck)
      this.focus.y = THREE.MathUtils.lerp(this.focus.y, Math.min(this.focus.y, 7.15), this.duck)
      // At oblique angles the shortened arm can still graze a support.
      const samples = Math.ceil(Math.hypot(eye.x - centerX, eye.z - centerZ) / .12)
      for (let i = 1; i <= samples; i++) {
        const t = i / samples
        const x = centerX + (eye.x - centerX) * t, z = centerZ + (eye.z - centerZ) * t
        if (!obstructed(x, head + (eye.y - head) * t, z)) continue
        const clear = (i - 1) / samples
        eye.x = centerX + (eye.x - centerX) * clear
        eye.z = centerZ + (eye.z - centerZ) * clear
        break
      }
    }
    clearOverhead(eye, this.focus)
    const distanceToAim = eye.distanceTo(this.focus)
    if (center.terrain && ceiling >= head + minEyeDistance) {
      this.escapeTurn = 0
      if (distanceToAim < minEyeDistance) {
        this.focus.set(x, head, z)
        const horizontal = Math.hypot(eye.x - x, eye.z - z)
        eye.y = Math.max(eye.y, head + Math.sqrt(Math.max(0, minEyeDistance ** 2 - horizontal ** 2)))
      }
    } else if (distanceToAim < minEyeDistance || this.escapeTurn) {
      const radius = 2.65
      const rise = Math.min(ceiling - head, Math.max(0, radius * (height - pivot) / length))
      const preferred = Math.sign(this.escapeTurn) || (this.slide < 0 ? 1 : -1)
      const escapeYaw = this.yaw + this.approachTurn
      const previous = this.escapeTurn
      this.escapeTurn = 0
      let fallback: number | undefined
      for (const angle of [0, .16, -.16, .32, -.32, .55, -.55, .85, -.85, 1.18, -1.18, 1.58, -1.58, 2.36, -2.36, Math.PI]) {
        const turn = angle * preferred
        const escape = heading(escapeYaw + turn)
        if (clearBoom(x, head, z, -radius * escape.x, rise, -radius * escape.z, 0).reach < 1) continue
        // In a narrow alley keep the first collision-free arm as a last resort.
        if (resident && Math.abs((resident.z - z) * escape.x - (resident.x - x) * escape.z) < .78) {
          fallback ??= turn
          continue
        }
        fallback = undefined
        this.escapeTurn = turn
        if (previous * turn >= 0 && Math.abs(previous) > Math.abs(turn)) {
          const eased = THREE.MathUtils.lerp(previous, turn, ease)
          const next = heading(escapeYaw + eased)
          if (Math.abs(eased) > .01 && clearBoom(x, head, z, -radius * next.x, rise, -radius * next.z, 0).reach === 1)
            this.escapeTurn = eased
        }
        break
      }
      if (fallback !== undefined) this.escapeTurn = fallback
      if (distanceToAim < minEyeDistance || this.escapeTurn) {
        const escape = heading(escapeYaw + this.escapeTurn)
        this.boom = Math.min(this.boom, radius / length)
        this.focus.set(x, head, z)
        eye.set(x - radius * escape.x, head + rise, z - radius * escape.z)
      }
    }
    if (nearTemple) {
      this.clearTempleView(x, y, z, yaw, dt)
      if (this.initialized) this.easeTempleView(x, y, z, yaw, dt)
    } else this.detour = this.templeTurn = 0
    this.frameAvatar(x, y, z, dt)
    this.initialized = true
  }
}
