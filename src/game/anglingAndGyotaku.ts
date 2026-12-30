import * as THREE from 'three'
import { translucentPaint, washRing } from '../entities/festival'
import { gouache } from '../render/pixelRenderer'
import { queryMirrorCausewayWater } from './v30Contracts'
import { heading } from '../player/boatController'
import type { Mode } from '../player/playerPhysics'
import { arch, docks, onPier, fishingPlatform, onFishingPlatform, seaGate, seaArchPillars, clamp, distance, islandIds, LIMIT,
  buildings, ground, inlandPools, islandAt, mix, obstructed, shore, smooth, terrainHeight, waterSurfaceAt, type Island, type Point, type Position } from '../world/archipelagoV2'

export type AnglingMood = 'day' | 'sunset' | 'night' | 'dawn'
/** Pass PlayerPhysics directly, or supply a small snapshot. Yaw zero faces north (−Z). */
export interface Angler extends Position {
  yaw: number
  song?: number
  mode?: Mode
  boat?: { speed: number }
  onBoat?: boolean
  boatSpeed?: number
  tools?: { fishingRod: boolean }
}

export const GYOTAKU_SPECIES = [
  { id: 'aji', name: '汐见银竹荚', minCm: 12, maxCm: 34, hint: '汐见渔港 · 栈桥与浅岸',
    note: '银线一闪，像谁把一枚小匙落进了海里。', ink: '#244d60', wash: '#83b9b2', accent: '#deaa49' },
  { id: 'tai', name: '鸟居绯彩鲷', minCm: 23, maxCm: 72, hint: '海上朱鸟居 · 白石拱门',
    note: '两颊的朱砂，和鸟居上晒暖的漆一个颜色。', ink: '#913e3b', wash: '#ed8875', accent: '#dfae46' },
  { id: 'yamame', name: '竹溪山女鱼', minCm: 10, maxCm: 29, hint: '竹溪 · 三级瀑布清潭',
    note: '每转一圈水车，背上就多跳过一粒碎光。', ink: '#2e5553', wash: '#8da98c', accent: '#d27551' },
  { id: 'koi', name: '落樱花瓣鲤', minCm: 32, maxCm: 88, hint: '吉野千本樱洲 · 落樱暖湾',
    note: '花瓣都漂远了，还有三片逆着潮水往回游。', ink: '#893f52', wash: '#edabb2', accent: '#c54b40' },
  { id: 'ayu', name: '岚山金香鱼', minCm: 13, maxCm: 32, hint: '岚山红叶神洲 · 枫影浅湾',
    note: '鳃边一笔藤黄，趁着秋天还没来就画好了。', ink: '#755027', wash: '#d5a64f', accent: '#b54f27' },
  { id: 'moss', name: '幽泉青苔嘉鱼', minCm: 18, maxCm: 46, hint: '本岛北面 · 幽泉秘湾',
    note: '若不是石头眨了眼，差点就从它身旁走过。', ink: '#274c46', wash: '#789961', accent: '#c1bd68' },
  { id: 'ribbon', name: '白鸥深海银带', minCm: 66, maxCm: 168, hint: '白鸥礁、冬洲与鸣砂外海 · 停船或上红叶海钓台',
    note: '长长的银带，在船底替浪花缝了一针。', ink: '#3a536e', wash: '#97b9cf', accent: '#567ca7' },
  { id: 'seahorse', name: '逢魔琥珀海马', minCm: 5, maxCm: 16, hint: '琥珀晚霞 · 外海或朱鸟居',
    note: '尾巴一卷，勾住了今天最后一点夕阳。', ink: '#8e482c', wash: '#e8a347', accent: '#c95b35' },
  { id: 'jelly', name: '星宵月光水母', minCm: 9, maxCm: 38, hint: '夏祭星宵 · 海面',
    note: '提灯的人走远了，海里还亮着一盏。', ink: '#36497b', wash: '#8fcfe0', accent: '#687bc7' },
  { id: 'dragon', name: '晴岚风铃龙鱼', minCm: 88, maxCm: 188, hint: '集齐六景 · 晴昼朱鸟居、白鸥礁深水或红叶海钓台',
    note: '放开它时，六座岛的风铃轻轻响了一声。', ink: '#1e5c60', wash: '#4eb5a8', accent: '#c78a27' },
] as const
export type GyotakuSpecies = typeof GYOTAKU_SPECIES[number]
export type GyotakuId = GyotakuSpecies['id']
export type GyotakuRecords = Partial<Record<GyotakuId, { maxCm: number; count: number; offshore?: boolean }>>
// These species occur only beyond the home island's fishing grounds.
const outerPrints: GyotakuId[] = ['tai', 'koi', 'ayu', 'ribbon', 'seahorse', 'dragon']
export const islandPrintCount = (records: GyotakuRecords) =>
  outerPrints.filter(id => records[id]).length + Number(!!records.jelly?.offshore)

const isMap = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value)

/** Accept a plain save slot, legacy id → cm entries or the versioned JSON below.
 * Only prints persist. Loading never resumes a hook window or grants a reward. */
export function restoreGyotakuRecords(input: unknown): GyotakuRecords {
  if (typeof input === 'string') {
    try { input = JSON.parse(input) } catch { return {} }
  }
  if (isMap(input) && 'records' in input) input = input.records
  const records: GyotakuRecords = {}
  if (!isMap(input)) return records
  for (const { id, minCm, maxCm } of GYOTAKU_SPECIES) {
    const entry = input[id]
    const cm = isMap(entry) ? entry.maxCm : entry
    if (typeof cm !== 'number' || !Number.isFinite(cm) || cm < minCm * .5 || cm > maxCm * 2.5) continue
    const count = isMap(entry) ? entry.count : 1
    records[id] = { maxCm: cm, count: typeof count === 'number' && Number.isSafeInteger(count) && count > 0 ? count : 1 }
    if (id === 'jelly' && isMap(entry) && entry.offshore === true) records[id]!.offshore = true
  }
  return records
}

export function serializeGyotakuRecords(records: GyotakuRecords) {
  return JSON.stringify({ version: 1, records: restoreGyotakuRecords(records) })
}

export const gyotakuCount = (records: GyotakuRecords) =>
  GYOTAKU_SPECIES.reduce((total, { id }) => total + Number(!!records[id]), 0)

export interface GyotakuCatch {
  species: GyotakuSpecies
  cm: number
  maxCm: number
  first: boolean
  newBest: boolean
}

export function recordGyotaku(records: GyotakuRecords, species: GyotakuSpecies, cm: number, spot?: AnglingSpot): GyotakuCatch {
  if (!Number.isFinite(cm) || cm <= 0) throw new RangeError('Invalid gyotaku length')
  const previous = records[species.id]
  const maxCm = Math.max(previous?.maxCm ?? 0, cm)
  records[species.id] = { maxCm, count: (previous?.count ?? 0) + 1 }
  if (species.id === 'jelly' && (previous?.offshore || (spot && (spot.island !== 'main' ||
      spot.area === 'arch' || spot.area === 'torii')))) records.jelly!.offshore = true
  return { species, cm, maxCm, first: !previous, newBest: !previous || cm > previous.maxCm }
}

export type AnglingArea = 'pool' | 'harbor' | 'torii' | 'arch' | 'north' | 'spring' | 'autumn' | 'winter' | 'reef' | 'east' | 'strait' | 'coast'
export interface AnglingSpot extends Point {
  island: Island | null
  area: AnglingArea
  onBoat: boolean
  fromPlatform?: boolean
  mood: AnglingMood
}
export type AnglingTarget = AnglingSpot & Position

const harbor = docks.find(d => d.id === 'main')!
function offshore(point: Point) {
  let island: Island = 'main', metres = Infinity
  for (const id of islandIds) {
    const gap = -shore(id, point.x, point.z)
    if (gap < metres) { island = id; metres = gap }
  }
  return { island, metres }
}

export function anglingWaterAt(point: Point, onBoat = false, mood: AnglingMood = 'day'): AnglingTarget | null {
  const { x, z } = point
  if (!Number.isFinite(x) || !Number.isFinite(z) || Math.max(Math.abs(x), Math.abs(z)) > LIMIT) return null
  // The 14 cm reflective sheet over the paving is neither a pond nor sea.
  if (queryMirrorCausewayWater(x, z) !== undefined) return null
  const y = waterSurfaceAt(x, z)
  if (y === undefined) return null
  if (y > 0) {
    if (onBoat || terrainHeight(x, z) >= y) return null
    return { x, z, y, island: islandAt(x, z), area: 'pool', onBoat, mood }
  }
  if (seaArchPillars.some(p => distance(point, p) <= p.radius)) return null
  if (terrainHeight(x, z) >= -.35 || onFishingPlatform(x, z, .12) || docks.some(dock => onPier(dock, x, z, .12))) return null
  const { island, metres } = offshore(point)
  let area: AnglingArea
  if (distance(point, seaGate) <= 18) area = 'torii'
  else if (distance(point, arch) <= 16) area = 'arch'
  else if (island === 'reef' && metres <= 23) area = 'reef'
  else if (island === 'main' && Math.abs(x - harbor.x) <= 40 && z >= harbor.start + 2 && z <= harbor.end + 8) area = 'harbor'
  else if (island === 'main' && z < buildings.cave.z + 22 && metres <= 24) area = 'north'
  else if ((island === 'spring' || island === 'autumn' || island === 'winter' || island === 'east') && metres <= 30) area = island
  else if (metres > 21 || (onBoat && metres >= 8)) area = 'strait'
  else area = 'coast'
  return { x, z, y: 0, island: area === 'strait' ? null : island, area, onBoat, mood }
}

const aboard = (player: Angler) => player.mode ? player.mode === 'boat' : !!player.onBoat
// BoatController eases toward zero exponentially, including when reversing.
const stopped = (player: Angler) => Math.abs(player.boat?.speed ?? player.boatSpeed ?? 0) <= .12
const canStand = (player: Angler) => aboard(player) ? stopped(player) : !player.mode || player.mode === 'walk'

// Use the same camera as the world, including free-look. Standalone callers only
// need an angler. A weak key also keeps a discarded preview scene collectible.
const views = new WeakMap<THREE.Scene, THREE.Camera>()
export function setAnglingView(scene: THREE.Scene, camera: THREE.Camera) {
  views.set(scene, camera)
}

export function clearBobberSightline(eye: Position, target: Position, floatHeight = .065) {
  const steps = Math.max(1, Math.ceil(distance(eye, target) / .14))
  for (let i = steps; i > 0; --i) {
    const t = i / steps
    const x = mix(eye.x, target.x, t), z = mix(eye.z, target.z, t)
    const y = mix(eye.y, target.y + floatHeight, t)
    // ground includes elevated boards, which obstructed() deliberately omits.
    if (ground(x, z, y) + .025 >= y || obstructed(x, y, z)) return false
  }
  return true
}

export function findCastTarget(player: Angler, mood: AnglingMood = 'day', camera?: THREE.Camera): AnglingTarget | null {
  if (player.tools?.fishingRod === false || !canStand(player)) return null
  const onBoat = aboard(player), platform = onFishingPlatform(player.x, player.z) && !onBoat
  const yaw = platform ? Math.PI / 2 : player.yaw
  const eye = { x: player.x, y: player.y + 1.72, z: player.z }
  const lens = camera?.getWorldPosition(new THREE.Vector3())
  const ndc = new THREE.Vector3()
  let partlyVisible: AnglingTarget | null = null
  // At the inland end the sightline must still clear the last plank on its
  // descent to sea level. Send the float farther out over the deep shelf.
  const deck = fishingPlatform.x + fishingPlatform.halfLength - player.x
  const reach = platform ? Math.max(7.5, deck * 2 + 1.5) : 7.5
  for (const turn of [0, .16, -.16, .32, -.32, .52, -.52]) {
    const forward = heading(yaw + turn)
    let pool: AnglingTarget | null = null, nearest = Infinity
    for (let range = reach; range >= 2.5; range -= .25) {
      const point = { x: player.x + forward.x * range, z: player.z + forward.z * range }
      const target = anglingWaterAt(point, onBoat, mood)
      if (!target || Math.abs(target.y - player.y) > 5) continue
      if (!clearBobberSightline(eye, target)) continue
      if (platform) {
        target.fromPlatform = true
        target.island = 'autumn'
        target.area = 'autumn'
      }
      if (camera && lens) {
        ndc.copy(target).project(camera)
        if (Math.abs(ndc.x) > .94 || Math.abs(ndc.y) > .92 || Math.abs(ndc.z) > 1) continue
        if (!clearBobberSightline(lens, target)) {
          // A low rope can cover the waterline while the red hemisphere
          // is still visible. Prefer every fully clear candidate first.
          if (!partlyVisible && clearBobberSightline(lens, target, .061 + .14 * bobberScale))
            partlyVisible = target
          continue
        }
      }
      if (target.area !== 'pool') return target
      const d = Math.min(...inlandPools.map(p => distance(target, p)))
      if (d < nearest) { nearest = d; pool = target }
    }
    if (pool) return pool
  }
  return partlyVisible
}

export function eligibleGyotakuSpecies(spot: AnglingSpot, records: GyotakuRecords = {}): GyotakuSpecies[] {
  const { area, island, onBoat, mood } = spot
  const pierFishing = area === 'autumn' && spot.fromPlatform && !onBoat
  const deep = (area === 'reef' || area === 'strait' || area === 'east' || area === 'winter' || pierFishing) && offshore(spot).metres >= 8
  const outer = area === 'strait' || area === 'reef' || area === 'torii' || area === 'arch' ||
    island === 'spring' || island === 'autumn' || island === 'winter' || island === 'east'
  const ids: GyotakuId[] = []
  if (area === 'pool') ids.push('yamame')
  else {
    if (area === 'torii' || area === 'arch') ids.push('tai')
    else if (area === 'north') ids.push('moss')
    else if (deep && (onBoat || pierFishing)) ids.push('ribbon')
    else if (island === 'winter') ids.push('aji', 'tai')
    else if (island === 'spring') ids.push('koi')
    else if (island === 'autumn') ids.push('ayu')
    else ids.push('aji')
    if (mood === 'sunset' && outer) ids.push('seahorse')
    if (mood === 'night') ids.push('jelly')
    if ((mood === 'day' || mood === 'dawn') && (area === 'torii' || ((area === 'reef' || pierFishing) && deep)) && gyotakuCount(records) >= 6) ids.push('dragon')
  }
  return GYOTAKU_SPECIES.filter(species => ids.includes(species.id))
}

type Random = () => number
const roll = (random: Random) => clamp(random(), 0, 1)
export function pickGyotakuSpecies(spot: AnglingSpot, records: GyotakuRecords = {}, random: Random = Math.random) {
  const available = eligibleGyotakuSpecies(spot, records)
  const unseen = available.filter(species => !records[species.id])
  const pool = unseen.length ? unseen : available
  return pool[Math.min(pool.length - 1, Math.floor(roll(random) * pool.length))]
}

export const ANGLING_TIMING = { cast: .56, minWait: 1.2, maxWait: 3.2, nibble: .2, hook: .95, rise: .52, splash: 1.48, release: 1.8 } as const
const timing = ANGLING_TIMING
// A sum of 57 frames at 60 Hz can fall a few ulps short of .95 seconds.
// Use the same boundary for phase queries, edge-triggered cues and expiry.
const reached = (seconds: number, threshold: number) => seconds + 1e-9 >= threshold
export type AnglingPhase = 'idle' | 'casting' | 'waiting' | 'nibbling' | 'biting' | 'lifting' | 'catch' | 'returning'
export type AnglingEvent =
  | { type: 'blocked' | 'cast' | 'land' | 'nibble' | 'bite' | 'miss' | 'release'; message: string }
  | { type: 'catch'; message: string; catch: GyotakuCatch }

export interface AnglingOptions {
  camera?: () => THREE.Camera | undefined
  records?: unknown
  random?: Random
  onEvent?: (event: AnglingEvent) => void
}

export interface AnglingCast {
  origin: Position
  target: AnglingTarget
  elapsed: number
  biteAt: number
  nibbles: number[]
  caught?: GyotakuCatch & { at: number }
}

export class AnglingController {
  readonly records: GyotakuRecords
  private readonly random: Random
  private readonly camera?: AnglingOptions['camera']
  private readonly emit: (event: AnglingEvent) => void
  private current: AnglingCast | null = null

  constructor(options: AnglingOptions = {}) {
    this.records = restoreGyotakuRecords(options.records)
    this.random = options.random ?? Math.random
    this.camera = options.camera
    this.emit = options.onEvent ?? (() => {})
  }

  get active() { return !!this.current }
  get castState(): Readonly<AnglingCast> | null { return this.current }
  get phase(): AnglingPhase {
    const cast = this.current
    if (!cast) return 'idle'
    if (cast.caught) {
      const age = cast.elapsed - cast.caught.at
      return !reached(age, timing.rise) ? 'lifting' : reached(age, .96) ? 'returning' : 'catch'
    }
    if (!reached(cast.elapsed, timing.cast)) return 'casting'
    if (reached(cast.elapsed, cast.biteAt)) return 'biting'
    return cast.nibbles.some(at => reached(cast.elapsed, at) && !reached(cast.elapsed, at + timing.nibble)) ? 'nibbling' : 'waiting'
  }

  cast(player: Angler, mood: AnglingMood = 'day') {
    if (this.current || player.tools?.fishingRod === false) return false
    const target = findCastTarget(player, mood, this.camera?.())
    if (!target) {
      this.emit({ type: 'blocked', message: aboard(player) && !stopped(player)
        ? '等小帆船停稳，再把浮标送出去吧。' : '站稳脚，朝着开阔的水面试试吧。' })
      return false
    }
    if (player.song !== undefined) player.song = 0
    if (target.onBoat && player.boat) player.boat.speed = 0
    const wait = mix(timing.minWait, timing.maxWait, roll(this.random))
    const nibbles = (roll(this.random) < .5 ? [.64] : [.32, .72]).map(t => timing.cast + wait * t)
    const { x, y, z } = player
    this.current = { origin: { x, y, z }, target, elapsed: 0, biteAt: timing.cast + wait, nibbles }
    this.emit({ type: 'cast', message: '静静看漂，等「！」冒出来再提竿。' })
    return true
  }

  cancel() {
    const cast = this.current
    if (!cast) return
    this.current = null
    if (!cast.caught) this.emit({ type: 'miss', message: '鱼儿吐泡泡游走啦' })
    else if (reached(cast.elapsed - cast.caught.at, timing.splash))
      this.emit({ type: 'release', message: '拓好了，游回去吧。' })
  }

  reel() {
    const cast = this.current
    if (!cast || cast.caught) return
    if (this.phase !== 'biting') { this.cancel(); return }
    const species = pickGyotakuSpecies(cast.target, this.records, this.random)
    const cm = Math.round(mix(species.minCm, species.maxCm, roll(this.random)) * 10) / 10
    const result = recordGyotaku(this.records, species, cm, cast.target)
    cast.caught = { ...result, at: cast.elapsed }
    const label = result.first ? '新鱼拓' : result.newBest ? '刷新最长纪录' : '又见面啦'
    this.emit({ type: 'catch', catch: result, message: `${label} · ${species.name} ${cm.toFixed(1)} cm` })
    return result
  }

  private moved(player: Angler, cast: AnglingCast) {
    return !canStand(player) || aboard(player) !== cast.target.onBoat || distance(player, cast.origin) > 1.2 ||
      Math.abs(player.y - cast.origin.y) > 1
  }

  /** Call before passing jump/interact to PlayerPhysics. True consumes this keydown. */
  handleKey(code: string, player: Angler, mood: AnglingMood = 'day', repeat = false) {
    if (player.tools?.fishingRod === false) return false
    if (code !== 'KeyF' && !(this.current && (code === 'Space' || code === 'KeyE'))) return false
    if (repeat) return this.active
    if (!this.current) return this.cast(player, mood)
    if (this.moved(player, this.current)) this.cancel()
    else this.reel()
    return true
  }

  /** Seconds since the last unpaused frame. Events use threshold crossings so
   * one large frame and many small frames produce the same sequence. */
  step(dt: number, player?: Angler) {
    const cast = this.current
    if (!cast || !Number.isFinite(dt) || dt < 0) return
    if (player && this.moved(player, cast)) { this.cancel(); return }
    const before = cast.elapsed
    cast.elapsed += dt
    if (cast.caught) {
      if (reached(cast.elapsed, cast.caught.at + timing.release)) this.cancel()
      return
    }
    const crossed = (time: number) => !reached(before, time) && reached(cast.elapsed, time)
    if (crossed(timing.cast)) this.emit({ type: 'land', message: '' })
    for (const at of cast.nibbles) if (crossed(at)) this.emit({ type: 'nibble', message: '' })
    if (crossed(cast.biteAt)) this.emit({ type: 'bite', message: '！ 提竿　F / 空格 / E' })
    if (reached(cast.elapsed, cast.biteAt + timing.hook)) this.cancel()
  }
}

// Everything in the rig uses world metres. No canvas, DOM, texture requests or
// global listeners are needed, even for the overhead bite signal.
const sharedPaint = new WeakSet<THREE.Material>()
function solid(parent: THREE.Object3D, geometry: THREE.BufferGeometry, color: string,
  x = 0, y = 0, z = 0, unlit = false) {
  const material = unlit ? new THREE.MeshBasicMaterial({ color }) : gouache(new THREE.Color(color).getHex())
  if (!unlit) sharedPaint.add(material)
  const mesh = new THREE.Mesh(geometry, material)
  mesh.position.set(x, y, z)
  parent.add(mesh)
  return mesh
}

function makeBamboo() {
  const rod = new THREE.Group()
  const shaft = (start: number, length: number, base: number, end: number, color: string) =>
    solid(rod, new THREE.CylinderGeometry(end, base, length, 10), color, 0, start + length / 2)
  shaft(-.26, .54, .042, .033, '#603729')
  for (let i = 0; i < 6; i++) shaft(-.21 + i * .078, .012, .044, .044, '#bd8852')
  for (let i = 0; i < 5; i++) {
    const radius = .034 - i * .005, start = .28 + i * .4
    shaft(start, .4, radius, radius - .005, i % 2 ? '#cfaa58' : '#dfbd6b')
    shaft(start, .033, radius + .006, radius + .004, '#725332')
    shaft(start + .038, .012, radius + .003, radius + .003, '#f6dfa0')
  }
  shaft(2.21, .08, .018, .015, '#bc3724')
  solid(rod, new THREE.TorusGeometry(.031, .007, 6, 12), '#715339', 0, 2.31)
  return rod
}

const bobberScale = 1.65, rippleGain = 1.9
function makeBobber() {
  const bobber = new THREE.Group()
  bobber.scale.setScalar(bobberScale)
  for (const [i, color] of ['#ed3525', '#fff4de'].entries()) {
    solid(bobber, new THREE.SphereGeometry(.155, 24, 10, 0, 2 * Math.PI, i * Math.PI / 2, Math.PI / 2), color)
  }
  solid(bobber, new THREE.TorusGeometry(.156, .012, 8, 32), '#ffe6a6').rotation.x = Math.PI / 2
  solid(bobber, new THREE.CylinderGeometry(.021, .027, .57, 10), '#53322c', 0, .03)
  solid(bobber, new THREE.CylinderGeometry(.027, .027, .085, 10), '#fff6d7', 0, .246)
  solid(bobber, new THREE.SphereGeometry(.041, 12, 8), '#ff452a', 0, .326)
  return bobber
}

function biteMark() {
  const mark = new THREE.Group()
  for (const outline of [true, false]) {
    const edge = outline ? .04 : 0, color = outline ? '#762d26' : '#ffed75'
    const stem = solid(mark, new THREE.CylinderGeometry(.128 + edge, .064 + edge, .49 + edge * 2, 12), color, 0, .47, 0, true)
    const dot = solid(mark, new THREE.SphereGeometry(.096 + edge, 12, 10), color, 0, 0, 0, true)
    for (const mesh of [stem, dot]) {
      mesh.material.transparent = true
      mesh.material.depthTest = mesh.material.depthWrite = false
      mesh.renderOrder = outline ? 50 : 51
    }
  }
  return mark
}

// These little three-dimensional specimens turn broadside on the way up.
// X points toward the nose, Y is up and the flanks face ±Z.
function makeSpecimen({ id, ink, wash, accent }: GyotakuSpecies) {
  const model = new THREE.Group()
  const oval = (color: string, x: number, y: number, z: number, a: number, b: number, c: number) => {
    const part = solid(model, new THREE.SphereGeometry(1, 16, 10), color, x, y, z)
    part.scale.set(a, b, c)
    return part
  }
  const curve = (color: string, radius: number, points: [number, number, number][]) => {
    const path = new THREE.CatmullRomCurve3(points.map(p => new THREE.Vector3(...p)))
    solid(model, new THREE.TubeGeometry(path, 24, radius, 6, false), color)
  }
  const eyes = (x: number, y: number, z: number) => {
    for (const side of [-1, 1]) {
      oval('#fff6dc', x, y, z * side, .049, .049, .024)
      oval('#192b33', x + .01, y, (z + .017) * side, .029, .032, .012)
    }
  }
  if (id === 'jelly') {
    const bell = new THREE.Mesh(new THREE.SphereGeometry(.39, 32, 14, 0, Math.PI * 2, 0, Math.PI / 2),
      translucentPaint(new THREE.Color(wash).getHex(), 0xfff7da, .88))
    bell.position.y = .02
    bell.scale.y = .82
    model.add(bell)
    solid(model, new THREE.TorusGeometry(.38, .018, 8, 40), '#fff6d8', 0, .026, 0).rotation.x = Math.PI / 2
    for (let i = -3; i <= 3; i++) {
      const x = i * .093, z = .07 * Math.sin(i * 2)
      curve(i % 2 ? accent : wash, .016, [[x, .04, z], [x + .056, -.15, z], [x - .03, -.31, z], [x + .05, -.54 + Math.abs(x), z]])
    }
  } else if (id === 'seahorse') {
    curve(wash, .086, [[.04, .35, 0], [-.12, .16, 0], [.016, -.13, 0], [-.13, -.36, 0],
      [.09, -.47, 0], [.18, -.31, 0], [.07, -.28, 0]])
    oval(wash, .07, .34, 0, .184, .147, .12)
    oval(accent, .264, .28, 0, .143, .054, .054).rotation.z = -.3
    oval('#ffe2a0', .01, .01, 0, .128, .19, .1)
    oval(accent, -.206, .09, 0, .08, .14, .035).rotation.z = .5
    eyes(.126, .37, .105)
  } else {
    const long = id === 'ribbon' || id === 'dragon'
    const h = long ? .115 : id === 'tai' || id === 'koi' ? .252 : .174
    const length = long ? .71 : .46
    oval(wash, .06, 0, 0, length, h, .133)
    oval('#fff0cf', .095, -h * .42, 0, length * .87, h * .65, .119)
    oval(ink, .023, h * .55, 0, length * .85, h * .52, .097)
    for (const side of [-1, 1]) {
      oval(accent, .035 - length, side * .093, 0, .19, .073, .036).rotation.z = -side * .69
      oval(accent, .038, -.024, .13 * side, .131, .046, .025).rotation.z = .33
      for (let i = 0; i < 4; i++) oval(id === 'koi' ? accent : ink, .15 - i * .118,
        h * .31, side * (.124 - i * i * .002), id === 'koi' ? .059 : .026, h * .29, .011)
      if (id === 'dragon') curve(accent, .012, [[.74, 0, 0], [.86, .07, side * .08], [.77, .24, side * .13], [.59, .31, side * .17]])
    }
    eyes(.06 + length * .67, h * .17, .099)
  }
  return model
}

export function createAnglingRig(scene: THREE.Scene, rodTip?: THREE.Object3D) {
  const root = new THREE.Group()
  root.name = '竹竿 · 十景闲钓'
  root.visible = false
  scene.add(root)
  // Standalone previews supply no avatar. In game the wrist owns the only rod.
  const rod = rodTip ? undefined : makeBamboo(), bobber = makeBobber(), mark = biteMark()
  const stroke = new THREE.BufferAttribute(new Float32Array(25 * 3), 3).setUsage(THREE.DynamicDrawUsage)
  const line = new THREE.Line(new THREE.BufferGeometry().setAttribute('position', stroke),
    new THREE.LineBasicMaterial({ color: '#fffbe0', transparent: true, opacity: .81, depthWrite: false }))
  line.frustumCulled = false
  if (rod) root.add(rod)
  root.add(bobber, mark, line)

  const ripples = Array.from({ length: 4 }, () => {
    const ring = washRing(0xffe7b8, 0xfffbe4, .145 * rippleGain)
    ring.rotation.x = -Math.PI / 2
    root.add(ring)
    return ring
  })
  const bead = new THREE.SphereGeometry(.047, 12, 8)
  const dew = translucentPaint(0xbdeff6, 0xfffce2, .96)
  dew.side = THREE.FrontSide
  const drops = Array.from({ length: 16 }, () => {
    const drop = new THREE.Mesh(bead, dew)
    root.add(drop)
    return drop
  })
  const specimens = new Map<GyotakuId, THREE.Group>()
  let fish: THREE.Group | undefined
  const tip = new THREE.Vector3(), end = new THREE.Vector3()
  const up = new THREE.Vector3(0, 1, 0), velocity = new THREE.Vector3()
  const arc = (t: number) => 4 * t * (1 - t)

  function update(controller: AnglingController, player: Angler) {
    const cast = controller.castState
    root.visible = !!cast
    if (!cast) return
    const { target, elapsed, biteAt, caught } = cast
    const yaw = Math.atan2(target.x - player.x, player.z - target.z)
    const dx = Math.sin(yaw), dz = -Math.cos(yaw)
    const flight = clamp(elapsed / timing.cast, 0, 1)
    const biteAge = elapsed - biteAt
    const lift = caught ? elapsed - caught.at : 0
    const landAge = elapsed - timing.cast
    const nibbleAt = cast.nibbles[1] !== undefined && reached(elapsed, cast.nibbles[1]) ? cast.nibbles[1] : cast.nibbles[0]
    const peckAge = elapsed - nibbleAt
    const dip = Math.sin(Math.PI * clamp(peckAge / timing.nibble, 0, 1))
    const pull = smooth(0, .24, lift)
    if (rod) {
      const angle = .36 + 1.34 * (1 - smooth(0, .58, flight)) + .78 * pull - .18 * smooth(1.1, 1.65, lift)
        + .024 * Math.sin(4 * elapsed) - .054 * dip - (caught ? 0 : .11 * smooth(0, .1, biteAge))
      rod.position.set(player.x + .24 * dx - .29 * dz, player.y + .91, player.z + .24 * dz + .29 * dx)
      rod.rotation.set(angle - Math.PI / 2, -yaw, 0, 'YXZ')
      tip.set(0, 2.31, 0).applyQuaternion(rod.quaternion).add(rod.position)
    } else rodTip!.getWorldPosition(tip)

    const sink = .49 * bobberScale * smooth(0, .105, biteAge)
    const bobY = target.y + .061 + .036 * Math.sin(elapsed * 4.5) - .126 * dip - sink
    const swing = .054 * Math.sin(3.3 * elapsed)
    bobber.position.set(mix(tip.x, target.x - dz * swing, flight),
      mix(tip.y, bobY, flight) + 1.42 * arc(flight), mix(tip.z, target.z + dx * swing, flight))
    bobber.rotation.set(.11 * Math.sin(5 * elapsed), 0, .13 * Math.cos(4 * elapsed) + dip * .3)
    bobber.visible = !caught || lift < .26
    end.copy(bobber.position)
    if (caught) {
      end.lerp(tip, smooth(0, .32, lift))
      end.y += .7 * arc(clamp(lift / .32, 0, 1))
      bobber.position.copy(end)
    }
    line.visible = !caught || lift < .32
    const slack = (.26 + .32 * arc(flight)) * (1 - pull) * (1 - smooth(0, .1, biteAge))
    for (let i = 0; i < stroke.count; i++) {
      const t = i / (stroke.count - 1)
      stroke.setXYZ(i, mix(tip.x, end.x, t), mix(tip.y, end.y, t) - slack * arc(t), mix(tip.z, end.z, t))
    }
    stroke.needsUpdate = true
    mark.visible = controller.phase === 'biting'
    mark.position.set(player.x, player.y + 2.16 + .1 * Math.sin(13 * biteAge), player.z)
    mark.scale.setScalar(1 + .33 * (1 - smooth(0, .22, biteAge)))

    const returnAt = timing.splash
    const returning = !!caught && lift >= returnAt
    const splashAge = returning ? lift - returnAt : caught ? lift : biteAge
    const returnLife = timing.release - returnAt
    const ripple = (index: number, age: number, life: number, radius: number) => {
      const ring = ripples[index]
      ring.visible = reached(age, 0) && age < life
      if (!ring.visible) return
      const t = age / life
      ring.position.set(target.x, target.y + .03 + index * .003, target.z)
      ring.scale.setScalar(.13 * bobberScale + radius * (1 - (1 - t) ** 2))
      ring.material.uniforms.flow.value = index * 2.4 + t * 1.6
      ring.material.uniforms.strength.value = rippleGain * (index === 2 ? .64 : 1.08) * (1 - smooth(.09, 1, t))
    }
    ripple(0, landAge, .93, 1.19)
    ripple(1, landAge, .78, .72)
    ripple(2, peckAge, .5, .54)
    ripple(3, splashAge, returning ? returnLife : .58, 1.14)

    // Settle the last splash before the controller releases the fish. Each
    // droplet follows its own ballistic arc, rounding out near the apex.
    const life = returning ? returnLife : caught ? .56 : .44
    const force = returning ? .64 : caught ? 1 : .72
    dew.uniforms.opacity.value = .98 * (1 - smooth(.54, 1, splashAge / life))
    for (let i = 0; i < drops.length; i++) {
      const drop = drops[i]
      const duration = life * (.72 + (i * 7 % 16) * .018)
      const t = clamp(splashAge / duration, 0, 1)
      drop.visible = reached(splashAge, 0) && t < 1
      if (!drop.visible) continue
      const angle = i * 2.4 + (returning ? 1.6 : caught ? .8 : 0)
      const east = Math.sin(angle), south = Math.cos(angle)
      const reach = force * (.54 + (i % 5) * .19), height = force * (.33 + (i % 4) * .18)
      const radius = .08 + reach * t
      drop.position.set(target.x + east * radius, target.y + .035 + arc(t) * height, target.z + south * radius)
      velocity.set(east * reach, 4 * (1 - 2 * t) * height, south * reach)
      drop.quaternion.setFromUnitVectors(up, velocity.normalize())
      const size = (.72 + i % 3 * .16) * (1 - smooth(.76, 1, t))
      const stretch = 1 + .94 * Math.abs(1 - 2 * t)
      drop.scale.set(1, stretch, 1).multiplyScalar(size / Math.sqrt(stretch))
    }

    if (fish) fish.visible = false
    if (!caught || lift >= returnAt) return
    const { species, cm } = caught
    fish = specimens.get(species.id)
    if (!fish) {
      fish = makeSpecimen(species)
      specimens.set(species.id, fish)
      root.add(fish)
    }
    fish.visible = true
    const rise = clamp(lift / timing.rise, 0, 1), fall = clamp((lift - .96) / (returnAt - .96), 0, 1)
    const height = (1 - (1 - rise) ** 2) * (1 - fall * fall)
    const travel = smooth(0, .51, lift) * (1 - smooth(.96, returnAt, lift))
    fish.position.set(mix(target.x, player.x + dx * 1.55, travel),
      mix(target.y, player.y + 1.58, height) + .075 * Math.sin(lift * 9),
      mix(target.z, player.z + dz * 1.55, travel))
    fish.rotation.set(.08 * Math.sin(lift * 12), -yaw + .24 * Math.sin(lift * 7), (1 - rise - fall) * .94 + .09 * Math.sin(lift * 15), 'YXZ')
    fish.scale.setScalar(.73 + .52 * cm / species.maxCm)
  }

  function dispose() {
    scene.remove(root)
    const geometries = new Set<THREE.BufferGeometry>(), materials = new Set<THREE.Material>()
    root.traverse(object => {
      if (object instanceof THREE.Mesh || object instanceof THREE.Line) {
        geometries.add(object.geometry)
        for (const material of Array.isArray(object.material) ? object.material : [object.material]) materials.add(material)
      }
    })
    for (const geometry of geometries) geometry.dispose()
    // Opaque pigments belong to the world palette and may still be in use.
    for (const material of materials) if (!sharedPaint.has(material)) material.dispose()
    specimens.clear()
    root.clear()
    fish = undefined
  }
  return { root, rod, bobber, line, mark, ripples, drops, update, dispose }
}

// 印版坐标为 320 × 164。每张纸各用独立的裁切路径，鱼背浓墨、腹部留白。
const repeatArt = (count: number, draw: (i: number) => string) => Array.from({ length: count }, (_, i) => draw(i)).join('')
const inkPath = (d: string, color: string, width = 1.4, opacity = 1) =>
  `<path d="${d}" fill="none" stroke="${color}" stroke-width="${width}" opacity="${opacity}" stroke-linecap="round"/>`
const spot = (x: number, y: number, rx: number, ry: number, color: string, opacity = 1) =>
  `<ellipse cx="${x}" cy="${y}" rx="${rx}" ry="${ry}" fill="${color}" opacity="${opacity}"/>`
const paper = '#fff5da'

function plate(species: GyotakuSpecies) {
  const { id, ink, wash, accent } = species
  const eye = (x: number, y: number) => spot(x, y, 7, 7, ink) + spot(x, y, 5.5, 5.5, paper) +
    spot(x - 1, y, 4, 4, '#202a2a') + spot(x - 2, y - 2, 1.3, 1.3, '#fff')
  const glints = (n: number) => repeatArt(n, i => {
    const x = 44 + i * 233 % 241, y = 22 + (i * 37) % 116
    return inkPath(`M${x} ${y}v8m-4 -4h8`, accent, 1.3, .68)
  })
  const print = (outline: string, markings: string) => `
    <defs><clipPath id="cut-${id}"><path d="${outline}"/></clipPath></defs>
    <path d="${outline}" fill="url(#wash-${id})" stroke="${ink}" stroke-width="2.2"/>
    <g clip-path="url(#cut-${id})">
      <path d="${outline}" fill="url(#scale-${id})" opacity=".49"/>
      ${markings}
      ${repeatArt(28, i => inkPath(`M${32 + (i * 59) % 216} ${36 + (i * 43) % 88}l${11 + i % 35} -2`, paper, .6 + i % 3 * .32, .42))}
    </g>
    <path d="${outline}" fill="none" stroke="${ink}" stroke-width="3.1" stroke-dasharray="18 7 3 5 2 12" opacity=".4"/>`
  if (id === 'jelly') {
    return glints(13) + repeatArt(11, i => {
      const x = 103 + i * 11
      return inkPath(`M${x} 78c-23 22 31 16 2 43q-11 13 ${i % 2 ? 19 : -16} ${12 + (i * 7) % 17}`,
        [wash, ink, accent][i % 3], 1.35 + (i % 3) * 1.5, .74)
    }) + print('M82 85C76 6 218 -4 232 79Q225 94 213 84Q203 101 189 88Q177 103 164 88Q153 102 137 90Q119 100 111 86Q97 98 82 85Z',
      repeatArt(5, i => inkPath(`M158 20Q${94 + 31 * i} 28 ${90 + 33 * i} 92`, paper, 3, .75)) +
      inkPath('M82 81Q155 56 237 77', ink, 4, .58)) +
      repeatArt(4, i => `<ellipse cx="157" cy="44" rx="7" ry="13" fill="none" stroke="${paper}" stroke-width="3" transform="rotate(${90 * i} 157 55)"/>`)
  }
  if (id === 'seahorse') {
    return glints(8) +
      `<path fill="${accent}" d="M180 50Q233 46 205 65Q225 84 187 91ZM147 33L138 13L158 21L168 6L180 27Z"/>` +
      print('M110 48L133 40Q144 10 176 26C207 41 177 72 182 88C211 112 171 164 143 139C124 125 149 104 160 120Q164 131 153 127C144 142 179 137 166 111Q108 89 157 57L136 52L112 60Z',
        inkPath('M160 56Q124 83 169 108', paper, 11, .75) +
        repeatArt(10, i => inkPath(`M132 ${50 + i * 7}l59 13`, ink, 1.6, .56))) +
      inkPath('M177 30l17 -5m-10 13l17 -3m-16 12l17 1M149 66q-36 -11 -18 5q-16 7 10 9', ink, 2) +
      eye(149, 39) + spot(102, 33, 4, 4, wash) + spot(93, 21, 2, 2, accent)
  }

  const contours = {
    aji: 'M32 85Q63 58 121 55Q168 48 239 80L249 89Q166 120 94 113Q49 108 32 85Z',
    tai: 'M34 87Q59 33 121 34C179 27 208 67 245 76L249 94Q201 104 171 126Q68 154 34 87Z',
    yamame: 'M30 85C61 63 103 49 169 59Q200 61 246 80L245 91C180 105 86 137 30 85Z',
    koi: 'M34 89Q69 48 99 45Q149 26 204 64L248 79L245 94C196 111 129 151 56 108Z',
    ayu: 'M30 86Q95 45 180 65L247 81L245 92Q92 128 30 86Z',
    moss: 'M32 84Q61 43 122 48Q180 43 245 78L248 97C178 112 81 145 32 84Z',
    ribbon: 'M19 87Q48 60 97 72C185 101 204 5 302 90C211 35 193 130 99 98Q58 88 19 87Z',
    dragon: 'M28 85L47 67Q79 46 124 61C189 95 197 5 273 71L264 91C208 56 186 143 109 101Q41 113 28 85Z',
  }
  const markings = {
    aji: inkPath('M66 90Q161 73 248 87', paper, 7) + inkPath('M82 90Q168 78 250 87', accent, 2.5) +
      repeatArt(13, i => inkPath(`M${133 + i * 8} 81l-4 9`, ink, 1, .76)),
    tai: repeatArt(24, i => spot(86 + (i * 31) % 122, 44 + (i * 17) % 50, 2.3, 1.6, paper, .88)) +
      inkPath('M74 111Q151 133 240 90', accent, 3),
    yamame: repeatArt(8, i => spot(91 + 19 * i, 80 + Math.sin(i) * 3, 5.6, 12 - i * .64, ink, .83) +
      spot(79 + i * 20, 66 + i % 3 * 13, 2.4, 2.4, accent)),
    koi: `<path fill="${paper}" opacity=".83" d="M25 53H242V121H25Z"/>
      <path fill="${accent}" d="M46 51Q110 32 94 69T60 91ZM117 38Q193 54 167 72T136 107T117 38ZM200 54Q181 74 211 98T245 61Z"/>` +
      spot(104, 93, 12, 7, ink, .86) + spot(174, 81, 8, 11, ink, .78),
    ayu: inkPath('M85 80Q146 75 247 85', paper, 4) + spot(102, 80, 19, 6, '#ffd45b') + spot(209, 85, 11, 4, accent),
    moss: repeatArt(52, i => spot(68 + i * 37 % 174, 44 + i * 19 % 65, 2 + i % 5, 2 + i % 4, i % 3 ? ink : accent, .61)),
    ribbon: inkPath('M31 83C154 117 184 12 291 84', paper, 5, .89) +
      repeatArt(29, i => inkPath(`M${76 + i * 8} 41l-22 71`, ink, .95, .52)),
    dragon: inkPath('M48 78C173 109 183 13 268 73', accent, 6) +
      repeatArt(12, i => spot(85 + i * 14, 77 + Math.sin(i / 2) * 16, 3, 3, paper)),
  }
  const long = id === 'dragon' || id === 'ribbon'
  const tall = id === 'tai' || id === 'koi'
  const rays = repeatArt(8, i => inkPath(`M243 86L${285 - i % 3 * 4} ${58 + i * 8}`, ink, 1, .65))
  const tail = id === 'ribbon' ? '' : `<g transform="translate(${long ? '20 -6' : '0 0'})">
    <path d="M234 81Q265 73 295 47L282 84L297 126Q268 104 234 91Z" fill="${accent}" stroke="${ink}" stroke-width="1.7"/>${rays}</g>`
  const dorsal = long ? 'M67 75Q78 32 121 53C194 80 184 -9 269 60L210 63L125 88Z'
    : tall ? 'M75 54L89 27L99 32L108 18L121 28L133 14L149 29L163 18L209 69Z'
    : 'M96 63Q132 31 169 38L158 61L203 71L224 57L222 80Z'
  return `<g transform="rotate(-5 156 81)">${tail}
    <path d="${dorsal}M129 99L176 137L172 103Z" fill="${wash}" stroke="${ink}" stroke-width="1.8"/>
    ${repeatArt(8, i => inkPath(`M${114 + 7 * i} 67l${8 + i} -${tall ? 39 : 26}`, ink, 1.3, .62))}
    ${print(contours[id], markings[id])}
    ${inkPath('M43 91L61 88M77 66Q98 81 77 102M81 71Q96 81 84 94', ink, 2)}
    ${eye(61, 78)}
    <path d="M91 87Q123 87 143 106Q110 109 91 87Z" fill="${accent}" stroke="${ink}" stroke-width="1.5"/>
    ${inkPath('M94 89L133 102M95 91L123 102', paper, 1)}
    ${id === 'koi' ? inkPath('M40 90Q16 91 25 107M43 91Q37 112 28 110', ink) : ''}
    ${id === 'dragon' ? inkPath('M42 84C-7 74 19 39 46 46S66 14 42 26M44 90Q5 113 37 130M68 66L86 34L114 19M84 38L82 19', accent, 2.8) + glints(8) : ''}
  </g>`
}

const numbers = '一二三四五六七八九十'
const serif = "'Yu Mincho','Songti SC','Noto Serif CJK SC',SimSun,serif"
/** A self-contained print. Text comes from the catalogue and numeric records only. */
export function renderGyotakuSVG(id: GyotakuId, record: { maxCm: number; count: number }) {
  const index = GYOTAKU_SPECIES.findIndex(item => item.id === id)
  const species = GYOTAKU_SPECIES[index]
  if (!species || !Number.isFinite(record.maxCm) || !Number.isSafeInteger(record.count)) return ''
  const { name, ink, wash, accent, note } = species
  const size = record.maxCm.toFixed(1)
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 360 250" width="100%" role="img"
    aria-label="${name}，最长 ${size} cm，放流 ${record.count} 次" style="display:block;font-family:${serif}">
    <title>${name} · 第${numbers[index]}景</title>
    <defs>
      <linearGradient id="wash-${id}" x1="0" y1="0" x2="0" y2="1">
        <stop stop-color="${ink}"/><stop offset=".46" stop-color="${wash}"/>
        <stop offset=".88" stop-color="${paper}"/><stop offset="1" stop-color="${wash}"/>
      </linearGradient>
      <pattern id="scale-${id}" width="16" height="12" patternUnits="userSpaceOnUse">
        ${inkPath('M0 0Q9 6 0 12M8 -6Q17 0 8 6T8 18', paper, 1.4)}
      </pattern>
      <pattern id="fibre-${id}" width="73" height="51" patternUnits="userSpaceOnUse">
        ${inkPath('M4 8l13 -2m11 8l8 2m22 24l10 -2M19 36l6 1M42 32l16 -8', '#89703d', .62, .29)}
        ${spot(9, 42, .8, .6, ink, .2)}${spot(58, 7, .6, .9, ink, .16)}
      </pattern>
    </defs>
    <rect width="360" height="250" rx="5" fill="#faf1db"/>
    <rect x="6" y="6" width="348" height="238" rx="2" stroke="${ink}" stroke-opacity=".32" fill="none"/>
    <text x="19" y="33" font-size="18" font-weight="700" letter-spacing="1.1" fill="${ink}">${name}</text>
    <g transform="translate(228 18)" stroke="#97672a" stroke-linejoin="round" fill="#e5b750">
      <path d="M0 2L5 7L9 0L13 7L18 2L16 13H2ZM3 15H15"/></g>
    <text x="339" y="33" text-anchor="end" fill="#67471d" font-weight="bold" font-size="16">${size} cm</text>
    ${spot(236, 97, 48, 48, accent, .16)}${spot(232, 95, 46, 45, accent, .1)}
    ${repeatArt(6, i => inkPath(`M${23 + 8 * i} ${150 + 9 * i}q38 -15 79 -4t84 -2t111 -6`, wash, i % 2 ? 2 : 4, .24))}
    <g transform="translate(8 37)">${plate(species)}</g>
    <g transform="translate(315 121) rotate(5)" fill="#b43929" aria-label="放流济">
      <rect width="24" height="59" fill="none" stroke="#b43929" stroke-width="2.3" rx="2"/>
      <text x="12" y="17" text-anchor="middle" font-size="14" font-weight="bold">放<tspan x="12" dy="17">流</tspan><tspan x="12" dy="17">济</tspan></text>
    </g>
    <text x="19" y="207" fill="${ink}" font-size="11.8">第${numbers[index]}景　${species.hint}</text>
    <text x="339" y="207" text-anchor="end" fill="${ink}" font-size="11.8">放流 ${record.count} 次</text>
    ${inkPath('M19 214H341', ink, .8, .34)}
    <text x="180" y="233" text-anchor="middle" font-size="12.2" fill="#483c30">${note}</text>
    <rect width="360" height="250" fill="url(#fibre-${id})" pointer-events="none"/>
  </svg>`
}

export function renderGyotakuGalleryHTML(input: GyotakuRecords) {
  const records = restoreGyotakuRecords(input), kinds = gyotakuCount(records)
  const prints = GYOTAKU_SPECIES.map(({ id, hint }, index) => {
    const record = records[id]
    if (record) return `<article data-gyotaku="${id}" style="box-shadow:0 3px 8px #58380c20">${renderGyotakuSVG(id, record)}</article>`
    return `<article style="display:grid;align-content:center;text-align:center;gap:.6em;aspect-ratio:36/25;border:1px dashed #bca680;background:#fff9e866;color:#746142">
      <small>第${numbers[index]}景 · 待拓</small><span style="font-size:1.7em;letter-spacing:.4em;color:#ae9672">﹏魚﹏</span>
      <span style="font-size:.88em">${hint}</span></article>`
  }).join('')
  return `<section aria-label="和纸鱼拓帖" style="padding:14px;color:#353f39;background:#f3e8cf;font-family:${serif}">
    <header style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap">
      <strong style="font-size:1.24em;letter-spacing:.1em">魚拓 · 十景放流帖</strong><span>已拓 ${kinds} / 10 景</span>
    </header>
    <p style="font-size:.88em">朝水面按 F 抛竿，等「！」出现再按 F、空格或 E。只留一纸拓印，送它回水里。</p>
    <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,280px),1fr));gap:14px">${prints}</div>
  </section>`
}

/** Short water pops and a dry bamboo snap. The host owns the effects bus,
 * volume and mute policy. Never create or resume an audio context here. */
type TrackCue = (source: OscillatorNode, start: number, envelope: GainNode) => void
export function playAnglingCue(bus: AudioNode, type: AnglingEvent['type'], track?: TrackCue) {
  const context = bus.context
  if (context.state !== 'running') return
  const pop = (from: number, to: number, duration: number, volume: number, delay = 0, dry = false) => {
    const start = context.currentTime + delay
    const source = context.createOscillator(), envelope = context.createGain()
    source.type = dry ? 'triangle' : 'sine'
    source.frequency.setValueAtTime(from, start)
    source.frequency.exponentialRampToValueAtTime(to, start + duration)
    envelope.gain.setValueAtTime(0, start)
    envelope.gain.linearRampToValueAtTime(volume, start + .003)
    envelope.gain.exponentialRampToValueAtTime(.0001, start + duration)
    source.connect(envelope)
    envelope.connect(bus)
    if (track) track(source, start, envelope)
    else source.onended = () => { source.disconnect(); envelope.disconnect() }
    source.start(start)
    source.stop(start + duration + .004)
  }
  if (type === 'nibble') pop(440, 930, .065, .047)
  if (type === 'land' || type === 'release') pop(168, 560, .126, .11)
  if (type === 'bite') {
    pop(232, 1160, .1, .16)
    pop(505, 1380, .076, .074, .047)
  }
  if (type === 'catch') {
    pop(1810, 390, .048, .16, 0, true)
    pop(660, 142, .097, .095, .015, true)
  }
}

/** Optional single mount. Use handleKey(event.code, player, mood, event.repeat)
 * before gameplay controls and step(dt, player) once per unpaused frame.
 * Persist controller.records on 'catch'. */
export function createAnglingSystem(scene: THREE.Scene, options: AnglingOptions & {
  effectsBus?: AudioNode; trackCue?: TrackCue; rodTip?: THREE.Object3D
} = {}) {
  const controller = new AnglingController({
    camera: () => views.get(scene),
    ...options,
    onEvent(event) {
      options.onEvent?.(event)
      if (options.effectsBus) playAnglingCue(options.effectsBus, event.type, options.trackCue)
    },
  })
  const rig = createAnglingRig(scene, options.rodTip)
  return {
    controller, rig,
    handleKey: controller.handleKey.bind(controller),
    step(dt: number, player: Angler) {
      controller.step(dt, player)
      rig.update(controller, player)
    },
    renderGallery: () => renderGyotakuGalleryHTML(controller.records),
    dispose: rig.dispose,
  }
}
