import {
  ConeGeometry, CylinderGeometry, Group, Mesh, MeshBasicMaterial, MeshLambertMaterial,
  OctahedronGeometry, TorusGeometry,
} from 'three'
import type { BufferGeometry, Material } from 'three'
import { boatDeck, heading } from '../player/boatController'
import { idle } from '../player/playerPhysics'
import type { Controls, PlayerPhysics } from '../player/playerPhysics'
import { seaBreeze } from '../world/breeze'
import { seaGate, sunbeams } from '../world/islandLayout'
import { distance, mix } from '../world/islandTerrain'
import type { Point, Position } from '../world/islandTerrain'

const bearing = (a: Point, b: Point) => Math.atan2(b.x - a.x, a.z - b.z)
const angle = (radians: number) => Math.atan2(Math.sin(radians), Math.cos(radians))

function course(start: Point, points: Position[], radius: number) {
  return points.map((point, i) => ({
    ...point, radius, yaw: bearing(points[i - 1] ?? start, point),
  }))
}

export const regattaStart = { x: 10, z: 85, y: boatDeck }
export const regattaBuoys = course(regattaStart, [
  { x: seaGate.x + 3, z: 97, y: 0 },
  { x: 86, z: 80, y: 0 },
  { x: 94, z: 112, y: 0 },
  { x: 22, z: 149, y: 0 },
  { x: -24, z: 178, y: 0 },
  { x: -65, z: 131, y: 0 },
  { x: -41, z: 91, y: 0 },
  { x: -8.6, z: 94, y: 0 },
], 5)

// The southern sun shaft leans east by .23 m per metre of altitude.
const beam = sunbeams[2]
export const skyglideStart = { x: -4, y: 119, z: -21 }
export const skyglideRings = course(skyglideStart, [
  { x: beam.x + .23 * 9, y: beam.y + 9.8, z: beam.z },
  { x: -30, y: 97.5, z: 22 },
  { x: -60, y: 86, z: 16 },
  { x: -82, y: 74, z: -10 },
  { x: -114, y: 61.5, z: -10 },
  { x: -127, y: 49, z: 20 },
  { x: -133, y: 37, z: 51 },
  { x: -137, y: 25, z: 83 },
], 4.5)

type Gate = typeof skyglideRings[number]
type TrialKind = 'regatta' | 'skyglide'
// Map the R and Escape keydown edges here. E is already Controls.interact.
export type TrialControls = Controls & { restart?: boolean; escape?: boolean }
export interface TrialResult {
  kind: TrialKind
  elapsed: number
  best: number
  firstWin: boolean
  record: boolean
  pinecones: number
  medal?: string
}

// Both trials own exactly one physics step while mounted, including the
// results screen. Persist the returned result once and unmount on exited.
abstract class TimedTrial {
  abstract readonly kind: TrialKind
  abstract readonly title: string
  abstract readonly gates: readonly Gate[]
  abstract readonly medal: string
  passed = 0
  elapsed = 0
  failed = false
  exited = false
  record = false

  constructor(readonly player: PlayerPhysics, public best = 0) {
    if (!Number.isFinite(best) || best < 0) this.best = 0
  }

  get target(): Gate | undefined { return this.gates[this.passed] }
  get finished() { return this.passed === this.gates.length }
  get active() { return !this.finished && !this.failed && !this.exited }
  get steering() {
    return this.active && this.target ? angle(bearing(this.player, this.target) - this.player.yaw) : 0
  }
  get direction() {
    const turn = this.steering
    if (!this.active) return ''
    if (Math.abs(turn) < .08) return '直行'
    if (this.kind === 'regatta') return turn < 0 ? '左舵' : '右舵'
    return turn < 0 ? '向左' : '向右'
  }

  protected abstract launch(): void
  protected abstract advance(dt: number, input: Controls, target: Gate): void
  protected abstract boost(): void

  restart() {
    this.passed = this.elapsed = 0
    this.failed = this.exited = this.record = false
    Object.assign(this.player, {
      vx: 0, vy: 0, vz: 0, speed: 0, spin: 0, held: 0, buffer: 0,
      coyote: 0, grounded: 0, pendingSpin: false, draft: '', lastFlower: '',
      yaw: this.gates[0].yaw,
    })
    this.launch()
  }

  exit() {
    if (this.active && this.player.mode === 'glide') this.player.handOffGlide()
    this.exited = true
  }

  step(dt: number, input: TrialControls, chime?: (passed: number) => void): TrialResult | undefined {
    const player = this.player
    if (input.escape || input.interact) {
      this.exit()
      input = { ...input, interact: false }
    } else if (input.restart) this.restart()

    const target = this.target
    if (!this.active || !target) {
      player.step(dt, input)
      return
    }

    // Intersect the swept path with the gate plane, not a proximity sphere.
    const { x, y, z } = player
    const { x: east, z: south } = heading(target.yaw)
    const before = (x - target.x) * east + (z - target.z) * south
    this.advance(dt, input, target)
    this.elapsed += dt
    if (this.failed || this.exited) return
    const after = (player.x - target.x) * east + (player.z - target.z) * south
    if (before > 0 || after <= 0) return

    const t = -before / (after - before)
    const lateral = (mix(x, player.x, t) - target.x) * south - (mix(z, player.z, t) - target.z) * east
    const vertical = this.kind === 'skyglide' ? mix(y, player.y, t) + .8 - target.y : 0
    if (Math.hypot(lateral, vertical) > target.radius) {
      // A boat can come back round. A missed ring releases the glider.
      if (this.kind === 'skyglide') {
        this.failed = true
        player.handOffGlide()
      }
      return
    }

    this.passed++
    this.boost()
    chime?.(this.passed)
    if (!this.finished) return

    this.elapsed -= dt * (1 - t)
    const firstWin = !this.best
    this.record = firstWin || this.elapsed < this.best
    if (this.record) this.best = this.elapsed
    if (this.kind === 'skyglide') player.handOffGlide()
    return {
      kind: this.kind, elapsed: this.elapsed, best: this.best, firstWin, record: this.record,
      pinecones: firstWin ? 30 : this.record ? 12 : 0, medal: firstWin ? this.medal : undefined,
    }
  }
}

export class RegattaTrial extends TimedTrial {
  readonly kind = 'regatta'
  readonly title = '青岚海峡·乘风帆船计时赛'
  readonly gates = regattaBuoys
  readonly medal = '青岚掌舵手'

  constructor(player: PlayerPhysics, best = 0) {
    super(player, best)
    this.restart()
  }

  protected launch() {
    const { boat, yaw } = this.player
    Object.assign(boat, { x: regattaStart.x, z: regattaStart.z, yaw, speed: 0, underway: true, wake: [] })
    Object.assign(this.player, regattaStart, { mode: 'boat' })
  }

  protected advance(dt: number, input: Controls) {
    this.player.step(dt, input)
    if (!this.player.riding) this.exit()
  }

  protected boost() {
    const boat = this.player.boat
    // BoatController's normal exponential drag dissipates each gust.
    boat.speed = Math.min(20, boat.speed + 3.8 + 1.5 * seaBreeze(this.elapsed).gust)
  }
}

export class SkyglideTrial extends TimedTrial {
  readonly kind = 'skyglide'
  readonly title = '云巅跨海·樱岚大滑翔航线'
  readonly gates = skyglideRings
  readonly medal = '樱岚追风翼'

  constructor(player: PlayerPhysics, best = 0) {
    super(player, best)
    this.restart()
  }

  protected launch() {
    this.player.boat.underway = false
    this.player.boat.speed = 0
    this.player.boat.wake = []
    Object.assign(this.player, skyglideStart, { mode: 'glide', speed: 13, held: 1 })
  }

  protected advance(dt: number, input: Controls, target: Gate) {
    const player = this.player
    player.step(dt, { ...idle(), jump: true, forward: input.forward, right: input.right }, target)
    if (player.mode !== 'glide' || distance(player, target) > 44) {
      this.failed = true
      player.handOffGlide()
    }
  }

  protected boost() {
    // Catch the offshore tailwind over Bamboo Creek. Leave the final
    // approach unboosted so a neutral stick lands on the cherry slope.
    if (this.passed === 4 || this.passed === 5) {
      this.player.speed = Math.min(24, this.player.speed + 3.7)
    }
  }
}

export type SeaAndSkyTrial = RegattaTrial | SkyglideTrial

// Optional scene adapter. Add group once, update with world time in seconds,
// and dispose on unmount. Only the live gate and a dim preview are drawn.
export function createTrialMarkers(trial: SeaAndSkyTrial) {
  const group = new Group()
  group.name = trial.title
  const model = new Group()
  const radius = trial.gates[0].radius
  const gold = new MeshBasicMaterial({ color: 0xffe37e })
  const preview = new MeshBasicMaterial({ color: 0xfff4ce, transparent: true, opacity: .36, depthWrite: false })
  const geometries = new Set<BufferGeometry>()
  const materials = new Set<Material>([preview])
  function part(parent: Group, geometry: BufferGeometry, material: Material, x: number, y: number) {
    geometries.add(geometry)
    materials.add(material)
    const mesh = new Mesh(geometry, material)
    mesh.position.set(x, y, 0)
    parent.add(mesh)
    return mesh
  }

  if (trial.kind === 'regatta') {
    const buoy = new Group()
    const white = new MeshLambertMaterial({ color: 0xfff9e9 })
    const red = new MeshLambertMaterial({ color: 0xe83728 })
    part(buoy, new CylinderGeometry(.67, .53, .85, 10), red, 0, .18)
    part(buoy, new CylinderGeometry(.38, .62, .75, 10), white, 0, .98)
    part(buoy, new CylinderGeometry(.26, .38, .42, 10), red, 0, 1.56)
    part(buoy, new CylinderGeometry(.065, .09, 1.6, 6), white, 0, 2.46)
    part(buoy, new OctahedronGeometry(.32), gold, 0, 3.32)
    part(buoy, new ConeGeometry(.38, 1.35, 3), red, .68, 2.67).rotation.z = -Math.PI / 2
    for (const side of [-1, 1]) {
      const post = buoy.clone()
      post.position.x = side * radius
      post.rotation.y = side < 0 ? Math.PI : 0
      model.add(post)
    }
  } else {
    part(model, new TorusGeometry(radius, .105, 6, 48), gold, 0, 0)
    const blade = new ConeGeometry(.38, 1.28, 3)
    const petal = new MeshBasicMaterial({ color: 0xff9db6 })
    for (let i = 0; i < 12; i++) {
      const spoke = new Group()
      spoke.rotation.z = i * Math.PI / 6
      part(spoke, blade, i % 2 ? petal : gold, 0, radius + .52).rotation.z = -.72
      model.add(spoke)
    }
  }

  const ghost = model.clone()
  ghost.traverse(node => { if (node instanceof Mesh) node.material = preview })
  group.add(model, ghost)
  function place(marker: Group, gate: Gate | undefined, time: number) {
    marker.visible = !!gate && trial.active
    if (!marker.visible || !gate) return
    marker.position.set(gate.x, gate.y, gate.z)
    marker.rotation.y = -gate.yaw
    if (trial.kind === 'regatta') marker.position.y += .13 * Math.sin(2.7 * time + gate.x)
    else marker.rotation.z = time * .6 + seaBreeze(time).travel
  }
  function update(time: number) {
    place(model, trial.target, time)
    place(ghost, trial.gates[trial.passed + 1], time)
  }
  update(0)
  return {
    group, update,
    dispose() {
      group.removeFromParent()
      for (const geometry of geometries) geometry.dispose()
      for (const material of materials) material.dispose()
    },
  }
}
