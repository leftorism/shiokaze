/** Terrain, paths and layout share one coordinate system. +X east, +Z south, metres. */
import { LOTUS_BOUNCE_SITES } from '../game/v25Contracts'
import { BACKCOUNTRY_NOTES } from '../game/v26Contracts'

export interface Point { x: number; z: number }
export interface Position extends Point { y: number }
export const LIMIT = 550
export const FOG_LINE = 112
export const CLOUD_LINE = 148
export const DECK = 1.32
export const islands = {
  main: { name: '汐风本岛', x: 0, z: -120, radius: 182, peak: 180 },
  spring: { name: '樱见汤岛', x: -268, z: 158, radius: 82, peak: 68 },
  autumn: { name: '红叶岚岛', x: 272, z: 170, radius: 85, peak: 80 },
  reef: { name: '白鸥灯台岛', x: -14, z: 276, radius: 27, peak: 35 },
  east: { name: '鸣砂东岛', x: 336, z: -84, radius: 64, peak: 52 },
} as const
export type Island = keyof typeof islands
export const islandIds = Object.keys(islands) as Island[]
export const distance = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.z - b.z)
export const clamp = (n: number, low: number, high: number) => Math.max(low, Math.min(high, n))
export const mix = (a: number, b: number, t: number) => a + (b - a) * t
export function smooth(a: number, b: number, n: number) {
  const t = clamp((n - a) / (b - a), 0, 1)
  return t * t * (3 - 2 * t)
}

// Signed inland distance along the local bearing. Keep the pier approaches
// straight for the first few metres, then let the two arms of each bay diverge.
function radialDepth(id: Island, x: number, z: number) {
  const site = islands[id], dx = x - site.x, dz = z - site.z
  const r = Math.hypot(dx, dz)
  if (!r) return site.radius
  const a = Math.atan2(dx, dz), s = Math.abs(dx) / r, c = dz / r
  const folds = .034 * Math.sin(5 * a) + .023 * Math.sin(9 * a) + .012 * Math.sin(16 * a)
  let offset: number
  if (id === 'main') {
    // Keep the sheltered harbour and the northern sea cave at their old latitudes.
    const bay = c > 0 ? 2 * (1 - smooth(.025, .39, s)) : 16 * (1 - smooth(.03, .29, s))
    const capes = 10 * smooth(.79, .99, s) + 6 * smooth(.25, .5, s) * smooth(.8, .5, s)
    const beach = c > 0 && dx < 0 ? 9 * smooth(.06, .18, s) * (1 - smooth(.36, .55, s)) : 0
    // Cut coves into the empty flanks below the cedar passes and the
    // southern shoulder of the estuary. Retain the headlands at the mouth.
    const coves = 31 * smooth(.33, 0, Math.abs(a + 2.34)) + 21 * smooth(.38, 0, Math.abs(a - 2.24)) +
      24 * smooth(.37, 0, Math.abs(a + 1.04))
    // Put Bobo's sightline (18, 60) in open water, retaining the dry crab beach.
    const shallows = 2.52 * smooth(.084, .10, a) * smooth(.151, .11, a)
    offset = beach + capes - bay - coves - shallows + site.radius * folds * smooth(.03, .25, s)
  } else if (id === 'reef') {
    // Flare the two headlands inside the surveyed 27 m island's mesh.
    // The north-west slot remains open for the bottle beach and skiffs.
    const flare = smooth(.58, .95, s) * (dx < 0 ? 1 : .78)
    offset = mix(site.radius * folds, 1.68 + .4 * Math.sin(7 * a + .8), flare)
  } else if (id === 'east') {
    const bay = dx < 0 ? 14 * smooth(.58, .08, Math.abs(c)) : 0
    offset = site.radius * folds * smooth(.16, .55, Math.abs(c)) - bay
  } else {
    const north = c < 0 ? (id === 'spring' ? 12 : 13) * (1 - smooth(.04, .48, s)) : 0
    const east = id === 'autumn' && dx > 0 ? 13 * (1 - smooth(.03, .38, Math.abs(c))) : 0
    offset = site.radius * folds * smooth(.04, .34, s) - north - east
  }
  return site.radius + Math.min(site.radius * .078, offset) - r
}

// Within one cell follow the actual triangle intersection, including where
// the sand gradient changes across an estuary. The grid itself uses radialDepth.
export function shore(id: Island, x: number, z: number) {
  const depth = radialDepth(id, x, z)
  if (Math.abs(depth) >= gridStride(id)) return depth
  const measured = terrainHeight(x, z) / beachGrade(id, x, z)
  // Tight coves can move the mesh crossing more than 10 cm from the
  // analytic shore on a metre grid. Keep that entire band mesh-accurate.
  const stride = gridStride(id)
  return mix(measured, depth, smooth(Math.max(.1, .2 * stride), stride, Math.abs(depth)))
}

// Reserve wide runs of uninterrupted sand. On these shores both the damp
// skerries and the low scrub follow the same projecting capes.
export const rockyCapes = {
  main: [-27, 17, 93], spring: [-94, 28, 138], east: [-127, -49, 72],
} as const
export function onRockyCape(id: Island, x: number, z: number) {
  if (id !== 'main' && id !== 'spring' && id !== 'east') return true
  const site = islands[id], a = Math.atan2(x - site.x, z - site.z)
  const reach = 13 + 4 * Math.sin(x * .42 + z * .19)
  return rockyCapes[id].some(b => Math.abs(a - b * Math.PI / 180) * site.radius < reach)
}

export function islandAt(x: number, z: number): Island | null {
  for (const id of islandIds) {
    const site = islands[id]
    if (Math.abs(x - site.x) <= site.radius * 1.08 && Math.abs(z - site.z) <= site.radius * 1.08 &&
      shore(id, x, z) >= 0) return id
  }
  return null
}

type Knot = readonly [x: number, z: number, y: number]
const position = ([x, z, y]: Knot): Position => ({ x, z, y })
const interpolate = (a: Position, b: Position, t: number): Position => ({
  x: mix(a.x, b.x, t), z: mix(a.z, b.z, t), y: mix(a.y, b.y, t),
})

// Cut back the corners of each bend without overshooting the banks or creating
// new extrema in grade. Keep the endpoints of steps and bridges fixed.
function path(knots: Knot[], spacing = 1.5) {
  const points = knots.map(position), rounded = [points[0]]
  for (let i = 1; i < points.length - 1; i++) {
    const p = points[i], prev = points[i - 1], next = points[i + 1]
    const cut = Math.min(7, distance(prev, p) * .25, distance(next, p) * .25)
    const a = interpolate(p, prev, cut / distance(prev, p)), b = interpolate(p, next, cut / distance(next, p))
    for (let j = 0; j <= 4; j++) {
      const t = j / 4
      rounded.push(interpolate(interpolate(a, p, t), interpolate(p, b, t), t))
    }
  }
  rounded.push(points[points.length - 1])
  const result = [rounded[0]]
  for (let i = 1; i < rounded.length; i++) {
    const a = rounded[i - 1], b = rounded[i], n = Math.ceil(distance(a, b) / spacing)
    for (let j = 1; j <= n; j++) result.push(interpolate(a, b, j / n))
  }
  return result
}

const flagZ = 44 - Math.sqrt(38 ** 2 - 30 ** 2)
const approach = path([[0, 56, DECK], [2, 51, DECK], [13, 50, DECK], [20, 39, 2.6],
  [23, 30, 4.8], [30, flagZ, 7.5], [35, flagZ, 7.5], [35, 16, 7.5]])
export const steps = path([[35, 16, 7.5], [35, 10, 10.1]], .4)
const teaRoad = path([[35, 10, 10.1], [43, 2, 12], [68, 0, 15], [93, -9, 20], [107, -9, 21],
  [128, -26, 26], [128, -48, 31], [110, -42, 36], [89, -42, 36], [68, -54, 39],
  [66, -77, 42], [85, -87, 44], [113, -91, 46], [136, -110, 49], [155, -137, 53],
  [158, -157, 55]])
// Cross the mill bridge east to west, then climb the dry side of the gorge.
// This leaves the whole western outflow downhill of the approach.
const bambooRoad = path([[158, -157, 55], [129, -152, 57], [100, -115, 60], [85, -104, 61], [52, -99, 62],
  [19, -83, 63], [-15, -72, 64], [-46, -80, 66], [-78, -101, 68], [-89, -105, 68],
  [-123, -105, 68], [-139, -123, 74], [-129, -149, 80], [-102, -153, 85], [-92, -136, 88],
  [-82, -147, 92], [-91, -170, 98], [-108, -183, 104], [-99, -199, 108], [-80, -193, 110],
  [-69, -166, 112.5], [-64, -164, 112.5]])
const cedarRoad = path([[-64, -164, 112.5], [-64, -167, 113.3], [-64, -177, 117.6], [-64, -181, 118],
  [-60, -185, 118.6], [-54, -192, 122.7], [-54, -205, 125], [-26, -216, 129],
  [2, -226, 132], [40, -235, 136], [76, -226, 140], [89, -205, 144], [83, -196, 147.7], [79, -190, 148],
  [51, -149, 154], [27, -135, 157], [-4, -131, 161], [-14, -153, 163], [-3, -187, 166],
  [17, -210, 169], [40, -209, 172], [48, -190, 174], [35, -171, 176], [20, -177, 178],
  [17.75, -171, 180], [14, -161, 180]])
export const trail = [approach, steps, teaRoad, bambooRoad, cedarRoad].flatMap((part, i) => i ? part.slice(1) : part)
export const islandPaths = [
  path([[-268, 92, DECK], [-268, 100, 3], [-254, 110, 7], [-239, 119, 12], [-235, 134, 12],
    [-219, 150, 16], [-218, 167, 20], [-235, 178, 24], [-254, 168, 28], [-262, 145, 32],
    [-282, 133, 35], [-303, 141, 38], [-307, 156, 40], [-294, 165, 40], [-278, 174, 43],
    [-289, 191, 48], [-300, 196, 52], [-295, 206, 57], [-272, 211, 62], [-266, 192, 65],
    [-254, 196, 68], [-254, 207, 68]]),
  path([[272, 102, DECK], [272, 110, 5], [294, 110, 5], [315, 132, 5], [327, 156, 9],
    [324, 178, 13], [306, 191, 16], [293, 182, 20], [306, 163, 25], [290, 149, 30],
    [277, 162, 34], [253, 162, 34], [234, 148, 41], [230, 131, 46], [212, 151, 52],
    [219, 176, 58], [240, 201, 64], [260, 215, 70], [277, 202, 76], [269, 191, 80],
    // Enter between the two garden stones, along the belfry's open centre.
    [259, 190, 80], [259, 186, 80]]),
]
export const roads = {
  main: trail, spring: islandPaths[0], autumn: islandPaths[1],
  east: path([[294, -125, DECK], [298, -117, 2], [296, -101, 2], [295, -84, 2], [298, -73, 2],
    [302, -62, 5], [321, -43, 9], [348, -37, 13], [371, -51, 17], [383, -76, 21],
    [375, -105, 25], [358, -123, 29], [327, -126, 33], [312, -107, 36],
    [315, -81, 39], [335, -62, 42], [357, -71, 46], [355, -93, 50.7], [341, -91, 52], [337, -87, 52]]),
}
export const prayerPath = path([[-282, 133, 35], [-289, 124, 35], [-302, 124, 35], [-309, 131, 36], [-303, 141, 38]])
export const anglingPath = path([[325, 171, 11.45], [331, 170, 7], [339, 170, 1.6]])
export const fishingPlatform = { x: 348, z: 170, y: 1.6, halfLength: 9, halfWidth: 1.8 }
export function onFishingPlatform(x: number, z: number, extra = 0) {
  const p = fishingPlatform
  return Math.abs(x - p.x) <= p.halfLength + extra && Math.abs(z - p.z) <= p.halfWidth + extra
}

// Survey the cliff in polar coordinates. The boardwalk follows the east face
// for 59 m, easing into the flat summit over its last few treads.
const reefRadius = 23, reefStart = -.32, reefSweep = 2.58
function reefLevel(t: number) {
  return .64 + (35 - .64) * clamp(t, 0, 1)
}
export const reefStairs = Array.from({ length: 161 }, (_, i) => {
  const t = i / 160, a = reefStart + reefSweep * t
  const nx = Math.sin(a), nz = -Math.cos(a)
  return { x: islands.reef.x + nx * reefRadius, z: islands.reef.z + nz * reefRadius, y: reefLevel(t), nx, nz }
})
function reefSurvey(x: number, z: number) {
  const dx = x - islands.reef.x, dz = z - islands.reef.z
  const t = (Math.atan2(dx, -dz) - reefStart) / reefSweep
  return { t, r: Math.hypot(dx, dz), y: reefLevel(t) }
}
export function reefDeck(x: number, z: number) {
  if (Math.abs(z - islands.reef.z) > 25 || Math.abs(x - islands.reef.x) > 25) return
  const { t, r, y } = reefSurvey(x, z)
  if (t >= -.025 && t <= 1.025 && Math.abs(r - reefRadius) <= 1.35) return y
}
// Mark the same road vertices used to place the stone treads. Keep both
// end joints inside a stair run even where two segments are equally close.
const stairJoints = new Set<Position>()
function stairRun(route: Position[], bottom: number, top: number) {
  const run = route.filter(p => p.y >= bottom && p.y <= top)
  const treads = [run[0]]
  for (const [i, p] of run.entries()) {
    stairJoints.add(p)
    if (!i) continue
    const a = run[i - 1], count = Math.ceil(distance(a, p) / .42)
    for (let j = 1; j <= count; j++) treads.push(interpolate(a, p, j / count))
  }
  return treads
}
export const stairsSegments: Position[][] = [
  steps, stairRun(teaRoad, 25, 30), stairRun(bambooRoad, 74, 80),
  stairRun(cedarRoad, 119, 123), stairRun(roads.spring, 25, 30),
  stairRun(roads.spring, 48, 53), stairRun(roads.autumn, 42, 48),
  stairRun(roads.autumn, 71, 76), stairRun(roads.east, 16, 21), stairRun(roads.east, 34, 39),
  stairRun(roads.east, 45, 50), stairRun(prayerPath, 35, 38),
]
for (const p of trail) if (p.x === 35 && p.z <= 16 && p.z >= 10) stairJoints.add(p)

export const toriiAvenue = Array.from({ length: 6 }, (_, i) => {
  const route = roads.autumn
  const k = route.findIndex(p => p.y >= 59 + 2 * i)
  const a = route[k - 1], b = route[k + 1]
  return { ...route[k], yaw: Math.atan2(b.x - a.x, b.z - a.z), scale: .68 + .025 * i }
})

const mileage = [0]
for (let i = 1; i < trail.length; i++) mileage.push(mileage[i - 1] + distance(trail[i - 1], trail[i]))
export function trailPoint(fraction: number) {
  const d = clamp(fraction, 0, 1) * mileage[mileage.length - 1]
  let lo = 0, hi = mileage.length - 1
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1
    if (mileage[mid] < d) lo = mid
    else hi = mid
  }
  return interpolate(trail[lo], trail[hi], (d - mileage[lo]) / (mileage[hi] - mileage[lo]))
}
// Bearing of the normal for callers placing props beside the trail.
export function trailAngle(fraction: number) {
  const a = trailPoint(fraction - .0005), b = trailPoint(fraction + .0005)
  return Math.atan2(a.z - b.z, b.x - a.x)
}

const cell = (coord: number) => Math.floor(coord / 8)
// Both indices lie in [-69,68] throughout the playable square.
export const roadCellKey = (east: number, south: number) => ((east + 512) << 10) | (south + 512)
interface Segment extends Position { dx: number; dz: number; dy: number; lengthSq: number; stairs: boolean }
const buckets = new Map<number, Segment[]>()
const shoulder = 8
for (const route of [...Object.values(roads), prayerPath, anglingPath]) {
  for (let i = 1; i < route.length; i++) {
    const a = route[i - 1], b = route[i], dx = b.x - a.x, dz = b.z - a.z
    const stairs = stairJoints.has(a) || stairJoints.has(b)
    const segment = { ...a, dx, dz, dy: b.y - a.y, lengthSq: dx * dx + dz * dz, stairs }
    for (let east = cell(Math.min(a.x, b.x) - shoulder); east <= cell(Math.max(a.x, b.x) + shoulder); east++) {
      for (let south = cell(Math.min(a.z, b.z) - shoulder); south <= cell(Math.max(a.z, b.z) + shoulder); south++) {
        const key = roadCellKey(east, south)
        let bucket = buckets.get(key)
        if (!bucket) buckets.set(key, bucket = [])
        bucket.push(segment)
      }
    }
  }
}

export function road(x: number, z: number) {
  let best = shoulder ** 2, stairs = false, sum = 0, total = 0
  for (const seg of buckets.get(roadCellKey(cell(x), cell(z))) ?? []) {
    const dx = x - seg.x, dz = z - seg.z
    const t = clamp((dx * seg.dx + dz * seg.dz) / seg.lengthSq, 0, 1)
    const d2 = (dx - t * seg.dx) ** 2 + (dz - t * seg.dz) ** 2
    if (d2 >= shoulder ** 2) continue
    const weight = ((shoulder ** 2 - d2) / (.04 + d2)) ** 2
    sum += weight * (seg.y + t * seg.dy)
    total += weight
    if (d2 < best) { best = d2; stairs = seg.stairs }
  }
  return { distance: Math.sqrt(best), height: total ? sum / total : 0, stairs }
}

// [east, south, elevation, half width, half depth]. Water and the two spans
// are cut separately, so the ground below a deck remains available to physics.
export const terraces = {
  post: [5, 44, DECK, 6, 4], inn: [-15, 44, DECK, 5, 4], fishery: [24, 52, DECK, 5, 4],
  court: [-47, 42, 2, 10, 7], tea: [98, -50, 36, 7, 5], lookout: [157, -157, 55, 6, 4],
  mill: [-103, -119.3, 68, 6.25, 2.3], pool: [-110, -97, 67.1, 6, 5],
  cave: [0, -277, 5, 6, 4], summit: [14, -161, 180, 11, 9],
  bath: [-293, 158, 40, 6, 5], ryokan: [-245, 130, 12, 6, 5], sakura: [-254, 207, 68, 8, 7],
  shrine: [259, 186, 80, 9, 7], glass: [283, 117, 5, 6, 5],
  bambooBridge: [-110, -105, 68, 8, 3], mapleBridge: [265, 162, 34, 9, 4],
  westPass: [-64, -181, 118, 4, 3], cedar: [-54, -205, 125, 5, 4],
  fogPass: [2, -226, 132, 5, 4], northPass: [76, -226, 140, 5, 4],
  eastPass: [79, -190, 148, 5, 4], clouds: [27, -135, 157, 5, 4],
  saddle: [-14, -153, 163, 5, 4], ridge: [40, -209, 172, 5, 4],
  teaBend: [99, -9, 20.5, 4, 3], sourceBank: [-62, -164, 112.5, 3, 1.25],
  windmill: [337, -87, 52, 10, 7], sand: [295, -84, 2, 5, 9],
  footbath: [-280, 100, 3, 5, 4], prayer: [-296, 124, 35, 8, 4],
  gallery: [294, 119, 5, 5, 3], picnic: [275, 155, 34, 4, 3],
  monkeyRest: [-214, 166, 20, 2, 2], shrineKeeper: [254, 165, 34, 2, 2],
} as const

export interface CliffLedge extends Position { yaw: number; climbHeight: number; label: string }
// Yaw points uphill in the player's frame. Break the longest faces with
// another resting shelf so even the damp upper climbs fit a few charges.
export const cliffLedges: CliffLedge[] = [
  { label: '茶坡石垣捷径台', x: 98, z: -16, y: 23, yaw: 0, climbHeight: 13 },
  { label: '紫阳花云梯岩架', x: 84, z: -91, y: 45, yaw: 0, climbHeight: 16 },
  { label: '飞瀑观澜岩台', x: -85, z: -136, y: 88, yaw: Math.PI / 4, climbHeight: 8 },
  { label: '雾林黑太攀岩台', x: -73, z: -199, y: 109, yaw: Math.atan2(13, 2), climbHeight: 17 },
  { label: '天风鹰嘴崖', x: 32, z: -145, y: 158, yaw: 0, climbHeight: 16 },
  { label: '红绳枫溪岩台', x: 246, z: 168, y: 37, yaw: Math.PI, climbHeight: 8 },
]
export const waysideSpouts = [
  { x: 86, z: -46, y: 36.5, yaw: .7 }, { x: -100, z: -102, y: 68, yaw: Math.PI },
  { x: -266, z: 148, y: 32, yaw: 2.1 }, { x: 278, z: 165, y: 34, yaw: -2.6 },
]
export const hikerCamps = [
  { x: 72.6, z: -48, y: 38, yaw: -1 }, { x: -68, z: -161, y: 112.5, yaw: 2.5 },
  { x: -59, z: -195, y: 123, yaw: 1.3 }, { x: 22, z: -139, y: 158, yaw: .42 },
]
// Leave room for the western footbath bench and its level apron.
export const onsenSource = { x: terraces.bath[0] - 3.3, z: terraces.bath[1] - 5.3, y: 41.8, yaw: .6 }
type Pad = readonly [x: number, z: number, height: number, halfX: number, halfZ: number]
const flatPad = (p: Position, r: number): Pad => [p.x, p.z, p.y, r, r]
const rockShelves: Pad[] = [
  [84, -97, 53, 2.5, 1.8], [-82, -139, 96, 1.6, 1.6],
  [-66, -199, 118, 2, 2], [-60, -201, 126, 2, 1.6],
  [32, -152, 166, 3, 3], [32, -161, 174, 3, 5],
  [246, 174, 45, 2.5, 2.5], ...cliffLedges.map(p => flatPad(p, 2)),
  [246, 199, 65.6, 1.35, 1.2], // shallow spur above the fourth torii
]
const fork = { x: 152, z: -148.5, y: 55 }
// Small dry seats at the existing elevations. The waterfall pad is lifted
// onto the bank above the pool, leaving the adjacent channel untouched.
const lotusLevels = {
  'lotus-1': 16.86, 'lotus-2': 54.4, 'lotus-3': 82.3,
  'lotus-4': 30.4, 'lotus-5': 33.1, 'lotus-6': 38.41,
}
const pads: Pad[] = [
  // Reading shelves at the existing grades of the two steep back slopes.
  [-146, -194, 54.23, 1.8, 1.8], [288, 228, 58.92, 1.55, 1.55],
  ...Object.values(terraces), [-274, 98, 3, 1.75, 1],
  [-261, 96, 2, 2.1, 2], [280, 106, 5, 2.25, 2], [301, -122, 2, 2.25, 2],
  [290, -117, 2, 1.75, 1], [153, -152, 55, 1.8, 1.8], // level apron for the western chime
  ...waysideSpouts.map(p => flatPad(p, 1.6)), ...hikerCamps.map(p => flatPad(p, 2.2)),
  ...toriiAvenue.map(p => flatPad(p, 1.1)), ...rockShelves,
]
// Bin the widest possible apron once. Iteration order still matches pads,
// including on overlapping ledges.
const padBuckets = new Map<number, Pad[]>()
for (const p of pads) {
  const [x, z, , w, d] = p
  for (let i = cell(x - w - 6); i <= cell(x + w + 6); i++)
    for (let j = cell(z - d - 6); j <= cell(z + d + 6); j++) {
      const key = roadCellKey(i, j)
      if (!padBuckets.has(key)) padBuckets.set(key, [])
      padBuckets.get(key)!.push(p)
    }
}
export const teaField = { center: 97, north: -33, rows: 6, spacing: 2.25, drop: .75, halfWidth: 11 }
export const bridges = [{ x: -110, z: -105, span: 10, y: 68 }, { x: 265, z: 162, span: 12, y: 34 }]
export const bridgeRise = (offset: number, span: number) => .95 * (1 - (offset * 2 / span) ** 2)
export const lookout = { x: 157, z: -157, y: 55, width: 9, depth: 5 }

export const waterfallTiers = ([
  { lip: [-60, -154, 111], foot: [-62, -151, 96], pool: [-67, -147, 96] },
  { lip: [-74, -136, 96], foot: [-76, -134, 82], pool: [-82, -130, 82] },
  { lip: [-87, -121, 82], foot: [-89, -118, 67.8], pool: [-93, -115.78, 67.8] },
] as const).map(({ lip, foot, pool }) => ({
  lip: position(lip), foot: position(foot), pool: position(pool),
}))
const [millX, millZ, millY] = terraces.mill
export const waterwheel = { x: millX, z: millZ + 3.22, y: millY + 2.6, radius: 3.1, waterY: millY - .3 }
// A branch at the lip above the mill meets the east end of the GLB's upper trough.
export const millFeeder = [waterfallTiers[2].lip, { x: -89, y: 81.1, z: -118.4 },
  { x: -92, y: 77.65, z: waterwheel.z + .245 },
  { x: millX + 7.32, y: 74.69, z: waterwheel.z + .245 }]
const wheelWater: Knot = [millX, waterwheel.z, waterwheel.waterY]
export const aqueductPath = [
  waterfallTiers[2].pool,
  ...path([[-95, waterwheel.z, 67.78], wheelWater], .8),
  ...path([wheelWater, [-108, waterwheel.z, 67.65], [-110, -113, 67.6], [-110, -105, 67.4], [-110, -97, 67.1]], .8).slice(1),
]
// Grotto mouths face local +Z. Their backs rise into the rock, opposite the outlet.
export const springSource = { x: -53, z: -165, y: 112.5, grottoYaw: Math.atan2(-7, 11), radius: 4.2 }
export const mapleSpring = { x: 265, z: 175, y: 44, grottoYaw: Math.PI, radius: 3.6 }
export const mapleCreek: Position[] = [mapleSpring, ...path([[265, 175, 44], [265, 171.3, 43.95], [265, 166, 34],
  [265, 162, 32.9], [265, 156, 32.6], [259, 143, 24], [261, 127, 15], [255, 114, 8],
  [259, 104, 2.4], [261, 99, .44], [262, 94, .02]], 1.2).slice(1)]
export const bambooCreek: Position[] = [springSource,
  ...waterfallTiers.flatMap(tier => [tier.lip, tier.foot, tier.pool]), ...aqueductPath.slice(1)]

export const estuaryTiers = [
  { lip: position([-144, -94, 52]), foot: position([-148, -94, 34]), pool: position([-153, -94, 34]) },
  { lip: position([-167, -99, 22]), foot: position([-171, -99, 5.5]), pool: position([-176, -99, 5.5]) },
]
const [upper, lower] = estuaryTiers
export const westEstuary: Position[] = [
  bambooCreek[bambooCreek.length - 1], position([-116, -97, 67.1]), position([-125, -91, 64]),
  position([-136, -90, 58]), upper.lip, upper.foot, upper.pool, position([-161, -99, 29]),
  lower.lip, lower.foot, lower.pool, position([-181, -99, 2]), position([-184, -99, .32]), position([-188, -99, .02]),
]
const westCreek = [...bambooCreek, ...westEstuary.slice(1)]
const estuaryBend = [upper.pool, westEstuary[7]]
const westPools = [...waterfallTiers, ...estuaryTiers]
const millRunout = [waterfallTiers[2].foot, waterfallTiers[2].pool, aqueductPath[1]]
const [koiX, koiZ, koiY, koiWidth, koiDepth] = terraces.pool
// Match the radii of the eight horizontal water meshes, including their shallows.
export const inlandPools = [
  ...[springSource, mapleSpring].map(p => ({ ...p, rx: p.radius, rz: p.radius })),
  { x: koiX, z: koiZ, y: koiY, rx: koiWidth, rz: koiDepth },
  ...waterfallTiers.map(({ pool }) => ({ ...pool, rx: 4.12, rz: 4.03 })),
  ...estuaryTiers.map(({ pool }) => ({ ...pool, rx: 4.16, rz: 3.91 })),
]
export function channel(x: number, z: number, course: Position[]) {
  let nearest = Infinity, level = 0
  for (let i = 1; i < course.length; i++) {
    const a = course[i - 1], b = course[i], dx = b.x - a.x, dz = b.z - a.z
    const lengthSq = dx * dx + dz * dz
    if (!lengthSq) continue
    const t = clamp(((x - a.x) * dx + (z - a.z) * dz) / lengthSq, 0, 1)
    const d2 = (x - a.x - dx * t) ** 2 + (z - a.z - dz * t) ** 2
    if (d2 < nearest) { nearest = d2; level = mix(a.y, b.y, t) }
  }
  return { distance: Math.sqrt(nearest), level }
}
const allVerticalTiers = [...waterfallTiers, ...estuaryTiers]
const isVerticalFall = (a: Position, b: Position) =>
  allVerticalTiers.some(tier => tier.lip === a && tier.foot === b)

type StreamTri = {
  ax: number; ay: number; az: number
  bx: number; by: number; bz: number
  cx: number; cy: number; cz: number
  invDet: number
}
let streamSurfaceQuery: ((x: number, z: number) => number | undefined) | undefined

function buildStreamSurface() {
  const widths = [2.18, 1.95, 2.26]
  const joints = new Map<Position, { angle: number; width: number; foot: boolean }>()
  for (const [i, { lip, foot }] of allVerticalTiers.entries()) {
    const angle = Math.atan2(foot.x - lip.x, foot.z - lip.z), width = widths[i] ?? 2.16
    joints.set(lip, { angle, width: i === 0 ? 2.26 : width, foot: false })
    joints.set(foot, { angle, width: width * 1.11, foot: true })
  }
  const inFlume = (p: Point) => p.x <= -95 && p.z < -111
  function bisectCrossing(p: Position, dx: number, dz: number, lo: number, hi: number, tolerance: number) {
    while (hi - lo > tolerance) {
      const mid = (lo + hi) * .5
      if (terrainHeight(p.x + mid * dx, p.z + mid * dz) < p.y) lo = mid
      else hi = mid
    }
    return (lo + hi) * .5
  }
  function bankAt(p: Position, dx: number, dz: number, halfWidth: number) {
    const lo = halfWidth * .72, hi = halfWidth * 1.45
    const height = (w: number) => terrainHeight(p.x + dx * w, p.z + dz * w) - p.y
    let width = lo
    if (height(lo) < 0) {
      width = hi
      for (let i = 1; i <= 8; i++) {
        const end = mix(lo, hi, i / 8)
        if (height(end) < 0) continue
        width = bisectCrossing(p, dx, dz, mix(lo, hi, (i - 1) / 8), end, .00001)
        break
      }
    }
    return { x: p.x + width * dx, y: p.y, z: p.z + width * dz }
  }
  function sectionRows(course: Position[], nominalHalfWidth: number) {
    return course.map((center, i) => {
      const a = course[Math.max(0, i - 1)], b = course[Math.min(course.length - 1, i + 1)]
      const dx = b.z - a.z, dz = a.x - b.x, len = Math.hypot(dx, dz)
      const normal = len ? { x: dx / len, z: dz / len } : { x: 1, z: 0 }
      return {
        normal,
        left: bankAt(center, normal.x, normal.z, nominalHalfWidth),
        right: bankAt(center, -normal.x, -normal.z, nominalHalfWidth),
      }
    })
  }
  function subdivide(a: Position, b: Position, count: number) {
    return Array.from({ length: count + 1 }, (_, i) => {
      if (i === 0 || i === count) return i === 0 ? a : b
      const t = i / count
      return { x: mix(a.x, b.x, t), z: mix(a.z, b.z, t), y: mix(a.y, b.y, t) }
    })
  }
  function refineCourse(course: Position[]) {
    const rows = [course[0]]
    for (let i = 1; i < course.length; i++) {
      const a = course[i - 1], b = course[i]
      if (joints.get(b)?.foot) { rows.push(b); continue }
      const length = Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z)
      const middle = terrainHeight((a.x + b.x) / 2, (a.z + b.z) / 2)
      const bend = Math.abs(middle - .5 * (terrainHeight(a.x, a.z) + terrainHeight(b.x, b.z)))
      const step = bend > .04 || Math.abs(a.y - b.y) > .24 * length ? .36 : .72
      const count = Math.ceil(length / step)
      for (let j = 1; j < count; j++) {
        const t = j / count
        rows.push({ x: mix(a.x, b.x, t), y: mix(a.y, b.y, t), z: mix(a.z, b.z, t) })
      }
      rows.push(b)
    }
    if (course !== westEstuary) return rows
    const fixed = (p: Position) => joints.has(p) || allVerticalTiers.some(t => t.pool === p)
    return rows.map((p, i) => {
      if (!i || i === rows.length - 1 || fixed(p)) return p
      let span = 1
      while (i > span && i + span + 1 < rows.length && !fixed(rows[i - span]) && !fixed(rows[i + span]) &&
        distance(p, rows[i - span]) < 1) span++
      const a = rows[i - span], b = rows[i + span]
      return { x: p.x * .6 + (a.x + b.x) * .2, y: p.y * .6 + (a.y + b.y) * .2, z: p.z * .6 + (a.z + b.z) * .2 }
    })
  }
  function wetSpan(p: Position, dx: number, dz: number, span: number) {
    const bed = (r: number) => terrainHeight(p.x + dx * r, p.z + dz * r)
    if (bed(span) <= p.y + .0001) return span
    let low = 0, high = span
    for (let k = 0; k < 18; k++) {
      const mid = (low + high) * .5
      if (bed(mid) < p.y) low = mid
      else high = mid
    }
    return low
  }
  type Row = {
    p: Position; dx: number; dz: number; drop: boolean; lined: boolean
    joint: { angle: number; width: number; foot: boolean } | undefined
    left: number; right: number; leftFall: number; rightFall: number
  }
  function fitBanks(rows: Row[], size: number, grid: number) {
    for (const side of ['left', 'right'] as const) {
      const sign = side === 'left' ? 1 : -1
      const fall = side === 'left' ? 'leftFall' : 'rightFall'
      const excess = (a: Row, b: Row) => {
        const fixedA = joints.has(a.p), fixedB = joints.has(b.p)
        const ax = a.p.x + sign * a.dx * a[side], az = a.p.z + sign * a.dz * a[side]
        const bx = b.p.x + sign * b.dx * b[side], bz = b.p.z + sign * b.dz * b[side]
        let correction = 0
        const check = (t: number) => {
          const weight = fixedA ? t : fixedB ? 1 - t : 1
          if (!weight) return
          const y = mix(a.p.y - a[fall], b.p.y - b[fall], t)
          const gap = y - terrainHeight(mix(ax, bx, t), mix(az, bz, t))
          correction = Math.max(correction, (gap - .42) / weight)
        }
        const crossings = (start: number, end: number) => {
          const lo = Math.min(start, end), hi = Math.max(start, end)
          for (let q = (Math.floor(lo / grid) + 1) * grid; q < hi; q += grid) check((q - start) / (end - start))
        }
        check(0); check(.5); check(1)
        crossings(ax, bx); crossings(az, bz); crossings(ax - az, bx - bz)
        return correction
      }
      for (let i = 1; i < rows.length; i++) {
        const a = rows[i - 1], b = rows[i]
        if (b.drop) continue
        let error = excess(a, b)
        for (let j = 0; error > 0 && j < 36; j++) {
          const wa = a[side], wb = b[side]
          for (const row of [a, b]) {
            if (!joints.has(row.p) && !row.lined && row[side] > size * .72 + .025) row[side] -= .025
          }
          const next = excess(a, b)
          if (next >= error) { a[side] = wa; b[side] = wb; break }
          error = next
        }
      }
      for (const row of rows) {
        if (joints.has(row.p)) continue
        const r = sign * row[side]
        row[fall] = Math.max(0, row.p.y - terrainHeight(row.p.x + row.dx * r, row.p.z + row.dz * r) - .42)
      }
      for (let i = 1; i < rows.length; i++) {
        const a = rows[i - 1], b = rows[i]
        if (b.drop) continue
        const correction = excess(a, b)
        if (!joints.has(a.p)) a[fall] += correction
        if (!joints.has(b.p)) b[fall] += correction
      }
    }
  }
  const buckets = new Map<number, StreamTri[]>()
  const cellSize = 2
  const keyOf = (cx: number, cz: number) => cx * 8192 + cz
  function addTri(ax: number, ay: number, az: number, bx: number, by: number, bz: number, cx: number, cy: number, cz: number) {
    const f = Math.fround
    ax = f(ax); ay = f(ay); az = f(az)
    bx = f(bx); by = f(by); bz = f(bz)
    cx = f(cx); cy = f(cy); cz = f(cz)
    const det = (bz - cz) * (ax - cx) + (cx - bx) * (az - cz)
    if (Math.abs(det) < 1e-9) return
    const tri: StreamTri = { ax, ay, az, bx, by, bz, cx, cy, cz, invDet: 1 / det }
    const x0 = Math.floor(Math.min(ax, bx, cx) / cellSize), x1 = Math.floor(Math.max(ax, bx, cx) / cellSize)
    const z0 = Math.floor(Math.min(az, bz, cz) / cellSize), z1 = Math.floor(Math.max(az, bz, cz) / cellSize)
    for (let gx = x0; gx <= x1; gx++) for (let gz = z0; gz <= z1; gz++) {
      const k = keyOf(gx, gz)
      let list = buckets.get(k)
      if (!list) { list = []; buckets.set(k, list) }
      list.push(tri)
    }
  }
  function addRibbon(name: string, course: Position[], size: number) {
    const path = refineCourse(course)
    const sections = sectionRows(path, size)
    const segments = 16, stride = segments + 1
    const rows: Row[] = path.map((p, i) => {
      const a = path[Math.max(0, i - 1)], b = path[Math.min(path.length - 1, i + 1)]
      const joint = joints.get(p)
      const drop = !!joint?.foot
      const lined = name === 'Aqueduct' && inFlume(p)
      let angle = Math.atan2(b.x - a.x, b.z - a.z)
      let left = size, right = size
      if (lined) left = right = .6
      else if (!joint) {
        const row = sections[i]
        angle = Math.atan2(-row.normal.z, row.normal.x)
        left = distance(p, row.left)
        right = distance(p, row.right)
        for (const [anchor, end] of joints) {
          const d = distance(p, anchor)
          if (d >= 2.7 || Math.abs(p.y - anchor.y) > 3) continue
          const blend = 1 - smooth(0, 2.7, d)
          angle += Math.atan2(Math.sin(end.angle - angle), Math.cos(end.angle - angle)) * blend
          left = mix(left, end.width, blend)
          right = mix(right, end.width, blend)
        }
      }
      if (joint) { angle = joint.angle; left = right = joint.width }
      const dx = Math.cos(angle), dz = -Math.sin(angle)
      if (!joint && !lined) {
        left = wetSpan(p, dx, dz, left)
        right = wetSpan(p, -dx, -dz, right)
      }
      return { p, dx, dz, drop, lined, joint, left, right, leftFall: 0, rightFall: 0 }
    })
    fitBanks(rows, size, gridStride(course === mapleCreek ? 'autumn' : 'main'))
    const xyz: number[] = []
    for (const [i, row] of rows.entries()) {
      const { p, dx, dz, drop, joint, left, right } = row
      for (let j = 0; j <= segments; j++) {
        const u = j * 2 / segments - 1, width = u < 0 ? right : left
        const shelf = !joint && width > 1.25 * size
        const reach = shelf ? Math.sign(u) * (Math.abs(u) <= .75
          ? size * Math.abs(u) / .75 : mix(size, width, (Math.abs(u) - .75) * 4)) : width * u
        const k = xyz.length / 3
        const fall = j === 0 ? row.rightFall : j === segments ? row.leftFall : 0
        xyz.push(p.x + dx * reach, p.y - fall, p.z + dz * reach)
        if (i && j && !drop) {
          for (const [i0, i1, i2] of [[k - stride - 1, k - 1, k], [k, k - stride, k - stride - 1]] as const) {
            addTri(xyz[3 * i0], xyz[3 * i0 + 1], xyz[3 * i0 + 2],
              xyz[3 * i1], xyz[3 * i1 + 1], xyz[3 * i1 + 2],
              xyz[3 * i2], xyz[3 * i2 + 1], xyz[3 * i2 + 2])
          }
        }
      }
    }
  }
  function addImpactFoam(foot: Position, width: number, depth: number) {
    const cx = foot.x, cy = foot.y, cz = foot.z
    const ring: [number, number, number][] = []
    for (let i = 0; i < 48; i++) {
      const a = i * Math.PI / 24, dx = Math.cos(a), dz = Math.sin(a)
      const r = 1 + .035 * Math.cos(5 * a) + .038 * Math.sin(9 * a)
      ring.push([cx + dx * width * r, cy, cz + dz * depth * r])
    }
    for (let i = 0; i < 48; i++) {
      const p1 = ring[i], p2 = ring[(i + 1) % 48]
      addTri(cx, cy, cz, p2[0], p2[1], p2[2], p1[0], p1[1], p1[2])
    }
  }
  let upstream: Position = springSource
  for (const { lip, foot, pool: basin } of waterfallTiers) {
    addRibbon('BambooCreek', subdivide(upstream, lip, 12), 2.16)
    addRibbon('Runout', subdivide(foot, basin, 7), 2.1)
    addImpactFoam(foot, 2.56, 2.28)
    upstream = basin
  }
  addRibbon('Aqueduct', aqueductPath, 2.12)
  addRibbon('MapleCreek', mapleCreek, 2.14)
  if (westEstuary.length > 1) {
    addRibbon('WestEstuary', westEstuary, 2.16)
    for (const { foot } of estuaryTiers) addImpactFoam(foot, 2.7, 2.3)
  }
  return (x: number, z: number) => {
    const list = buckets.get(keyOf(Math.floor(x / cellSize), Math.floor(z / cellSize)))
    if (!list) return
    let best: number | undefined
    for (let i = 0; i < list.length; i++) {
      const t = list[i]
      const u = ((t.bz - t.cz) * (x - t.cx) + (t.cx - t.bx) * (z - t.cz)) * t.invDet
      if (u < -1e-6 || u > 1 + 1e-6) continue
      const v = ((t.cz - t.az) * (x - t.cx) + (t.ax - t.cx) * (z - t.cz)) * t.invDet
      if (v < -1e-6 || u + v > 1 + 1e-6) continue
      const y = u * t.ay + v * t.by + (1 - u - v) * t.cy
      if (best === undefined || y > best) best = y
    }
    return best !== undefined && best > terrainHeight(x, z) + 1e-4 ? best : undefined
  }
}

// Unified creek sampler for physics water level, drift current, footsteps and
// ripples. Queries the exact triangulated stream & splash surface rendered by
// propBuilders (adaptive wet banks + 0.6m mill flume narrowing, excluding the
// vertical free-fall waterfall curtains).
export function creekFlowAt(x: number, z: number): { velocity?: Point; level?: number } | undefined {
  const main = x >= -195 && x <= -47 && z >= -171 && z <= -87
  if (!main && !(x >= 251 && x <= 270 && z >= 89 && z <= 180)) return
  streamSurfaceQuery ??= buildStreamSurface()
  const level = streamSurfaceQuery(x, z)
  const course = main ? westCreek : mapleCreek
  let velNearest = 3.4 ** 2, velocity: Point | undefined
  for (let i = 1; i < course.length; i++) {
    const a = course[i - 1], b = course[i]
    if (isVerticalFall(a, b)) continue
    const dx = b.x - a.x, dz = b.z - a.z
    const l2 = dx * dx + dz * dz
    if (!l2) continue
    const t = clamp(((x - a.x) * dx + (z - a.z) * dz) / l2, 0, 1)
    const d2 = (x - a.x - t * dx) ** 2 + (z - a.z - t * dz) ** 2
    if (d2 <= velNearest) {
      velNearest = d2
      const speed = .75 / Math.sqrt(l2)
      velocity = { x: dx * speed, z: dz * speed }
    }
  }
  if (velocity) {
    const point = { x, z }
    for (const { lip } of allVerticalTiers) {
      const ease = smooth(6, 9, distance(point, lip))
      velocity.x *= ease
      velocity.z *= ease
    }
    // The deck and side rails are solid. Ease an idle swimmer to a stop
    // upstream rather than pushing them under a bridge on every tick.
    for (const bridge of bridges) {
      if (Math.abs(x - bridge.x) > bridge.span / 2 || (bridge.z - z) * velocity.z <= 0) continue
      const ease = smooth(1.36, 2.2, Math.abs(z - bridge.z))
      velocity.x *= ease
      velocity.z *= ease
    }
  }
  if (!velocity && level === undefined) return
  return { velocity, level }
}

// Sample flowing water independently of the swimming surface and bridge decks.
export function creekWaterAt(x: number, z: number): number | undefined {
  return creekFlowAt(x, z)?.level
}
export function effectiveWaterAt(x: number, z: number): number | undefined {
  if (bridgeDeck(x, z) !== undefined) return
  const still = waterSurfaceAt(x, z)
  const creek = creekWaterAt(x, z)
  if (still === undefined) return creek
  if (creek === undefined) return still
  return Math.max(still, creek)
}
function springBowl(h: number, x: number, z: number, source: typeof springSource) {
  const dx = x - source.x, dz = z - source.z, r = Math.hypot(dx, dz)
  if (r > 13) return h
  const back = -dx * Math.sin(source.grottoYaw) - dz * Math.cos(source.grottoYaw)
  const wall = smooth(source.radius - .3, source.radius + 1.8, back) * (1 - smooth(8, 13, r))
  // Widen the western fishing ledge below the torii gorge. Keep the
  // angler's line above the bank as it descends to the spring.
  const ledge = source === mapleSpring ? 2 * smooth(-2, -4, dx) * smooth(3.5, 1, Math.abs(dz)) : 0
  const bank = mix(source.y + .46, h, smooth(source.radius + ledge, source.radius + ledge + 3, r))
  const bottom = source.y - mix(1.3, .36, smooth(.9, 2.1, r))
  const bowl = mix(bottom, bank, smooth(source.radius * .75, source.radius + .24, r))
  return Math.max(bowl, mix(bowl, source.y + 13, wall))
}
function cutStream(id: Island, x: number, z: number, h: number) {
  const bamboo = id === 'main' && x >= -202 && x <= -40 && z >= -178 && z <= -78
  if (!bamboo && !(id === 'autumn' && x >= 242 && x <= 278 && z >= 81 && z <= 188)) return h
  const { distance: d, level } = channel(x, z, bamboo ? westCreek : mapleCreek)
  // A 60 cm half-width lined flume joins two much wider ribbons. Only the
  // section swept by the wheel needs the deep slot against the mill wall.
  const flume = bamboo && x < -94 && x > -114 && z < -111 && z > -120
  // Ease the sides of the lower valleys into the stream instead of building
  // a thin raised channel on a slope. Keep bridge approaches and the mill dry.
  if (d < 11) {
    const valley = level + .48 + .42 * Math.max(0, d - 3)
    const open = bamboo ? smooth(-118, -126, x) : smooth(157, 151, z)
    h = mix(h, valley, open * (1 - smooth(3, 11, d)))
  }
  if (flume) {
    const ends = smooth(-110, -108, x) * smooth(-95, -97, x)
    const low = .48 + .2 * ends
    // The trough is offset from the nearest grid row. Ease the south rim up
    // earlier at the inlet, leaving the north rim clear of the water mesh.
    const high = -.24 + ends * (.24 + (z > waterwheel.z ? .3 * smooth(-99, -97, x) : 0))
    const bed = level + mix(-low, high, smooth(0, 1.05, d))
    const bend = mix(bed, h, smooth(1.2, 3.25, d))
    // The NW–SE mesh diagonal reaches one cell past the east end of the wheel.
    const eastEnd = millX + 4 + (z > waterwheel.z ? 1 : 0)
    const slot = smooth(millX - 5, millX - 4, x) * smooth(eastEnd + 1, eastEnd, x)
    const turn = smooth(millX - 3, millX - 4, x)
    const rim = z < waterwheel.z ? millY - .09 * turn : level + .3 - .17 * turn
    const trough = mix(level - 1.32 + .15 * turn, mix(rim, h, smooth(1.1, 1.65, d)), smooth(.52, .92, d))
    h = mix(bend, trough, slot)
  } else if (d < 4.6) {
    // Keep the flat thalweg clear, with zero grade at both ends of the shoal.
    // The mill's lined outlet needs 18 cm clearance across its full mesh,
    // including the intervening metre-wide terrain triangles at the bend.
    const outlet = bamboo && x < -103 && x > -116 && z >= -115 && z < -97
    const shoal = outlet ? mix(-.48 - .47 * smooth(-111, -109, z), -.32, smooth(1.15, 2, d)) + .5 * smooth(2.45, 3.35, d)
      : mix(-.95, .18, smooth(1.15, 2.16, d))
    // Keep one dry grid row behind the crossing. Otherwise the triangle on
    // the downhill side of a ravine can cut straight through the low bank.
    let bank = level + shoal + (outlet ? 0 : .24 * smooth(2.25, 3.35, d))
    // The inside bank between the two western falls belongs to both arms
    // of the bend. Fade out the upstream grade across the downstream one.
    if (bamboo && x < upper.pool.x && x > lower.lip.x && d > 1.15) {
      const upstream = channel(x, z, estuaryBend)
      bank += .6 * Math.max(0, upstream.level - level) * smooth(1.15, 2, d) * smooth(1, 0, upstream.distance - d)
    }
    // The free-falling water starts horizontally (quadratic descent). Ease
    // the outer banks towards that arc without lifting the central bed.
    if (bamboo && d > 1.15) for (const { lip, foot } of westPools) {
      if (level <= foot.y || level >= lip.y || Math.abs(x - lip.x) > 9 || Math.abs(z - lip.z) > 9) continue
      const t = (lip.y - level) / (lip.y - foot.y)
      bank += .4 * (lip.y - level) * (1 - t) * smooth(1.15, 2, d)
    }
    h = mix(bank, h, smooth(outlet ? 3.35 : 3.1, 4.6, d))
  }
  if (bamboo) {
    // At the last bend a vertex on the low runout can be closer to the
    // steep curtain above it. Cut the lower channel independently, leaving
    // a grid cell beyond the ribbon for the interpolated bank triangles.
    if (x > -99 && x < -85 && z > -122 && z < -112) {
      const runoff = channel(x, z, millRunout)
      const shoal = Math.max(smooth(1.15, 2.05, runoff.distance), smooth(-94, -95, x))
      const shelf = runoff.level - mix(.95, .33, shoal)
      const apron = .42 * smooth(-120, -117, z) * smooth(-96, -93, x)
      const blend = Math.max(smooth(-95, -97, x), smooth(3.1 + apron, 3.55 + apron, runoff.distance))
      h = mix(Math.min(h, shelf), h, blend)
    }
    // Smooth the dry east shoulder of the mill falls. The nearest-channel
    // bends used to alternate between a vertical lip and a backwards grade
    // on adjacent triangles. Leave the bed and the wet banks untouched.
    if (x >= -85 && x <= -79 && z <= -117 && z >= -125 && d > 3.1) {
      const rib = 75.3 + Math.min(4, -117 - z) * 1.78 + .18 * clamp(-121 - z, 0, 2)
      const mask = smooth(3.1, 3.5, d) * smooth(-79, -81, x) * smooth(-125, -123, z)
      h = mix(h, rib, mask)
    }
    for (const { pool } of westPools) {
      const r = Math.hypot(x - pool.x, z - pool.z)
      const basin = pool.y - mix(1.25, .28, smooth(.9, 1.95, r))
      h = mix(Math.min(h, basin), h, smooth(3.4, 4.24, r))
    }
    const koi = Math.hypot((x - koiX) / koiWidth, (z - koiZ) / koiDepth)
    const bed = koiY - mix(1.3, .31, smooth(.12, .38, koi))
    h = mix(bed, h, smooth(.84, 1.1, koi))
  }
  const source = bamboo ? springSource : mapleSpring
  const bowl = springBowl(h, x, z, source)
  // Keep the outlet open where the pool rim meets the first channel segment.
  return mix(Math.min(h, bowl), bowl, smooth(1.9, 3, d))
}

// A sparse irregular elevation field guides the broad slopes well beyond the
// trail shoulders. Secondary summits and saddles break long lines of sight.
function guides(route: Position[], extra: Knot[]) {
  return [...route.filter((_, i) => i % 8 === 0), ...extra.map(position)]
}
const controls = {
  main: guides(trail, [[-65, 12, 12], [-90, 0, 15], [-150, -36, 27], [120, 26, 6], [8, 7, 6],
    [-178, -130, 37], [-146, -115, 60], [-110, -116, 68], [-81, -127, 79], [-66, -146, 96],
    [-60, -163, 110], [-45, -203, 127], [5, -271, 13], [-118, -268, 78], [109, -266, 93],
    [147, -208, 75], [115, -131, 78], [53, -100, 52], [6, -157, 180], [14, -169, 180]]),
  spring: guides(islandPaths[0], [[-245, 130, 12], [-293, 158, 40], [-262, 211, 65], [-328, 164, 31]]),
  east: guides(roads.east, [[297, -84, 2], [342, -88, 52], [361, -86, 48], [346, -110, 40]]),
  autumn: guides(islandPaths[1], [[283, 117, 5], [250, 185, 79], [265, 162, 34], [259, 140, 20], [219, 181, 58]]),
}
function relief(id: keyof typeof controls, x: number, z: number, depth: number) {
  let weighted = 0, total = 0
  for (const p of controls[id]) {
    const weight = 1 / (84 + (x - p.x) ** 2 + (z - p.z) ** 2) ** 2
    weighted += weight * p.y
    total += weight
  }
  const folds = Math.sin(.095 * x + .041 * z) * 2.8 + Math.sin(.16 * z - .072 * x) * 1.8 +
    Math.sin(.34 * x + .27 * z) * .55
  let h = weighted / total
  if (id === 'main') {
    // Discontinuous outcrops on the western ravine and two oblique cedar spurs.
    const west = x + 115 + .42 * (z + 130) + folds
    h += 15 * smooth(0, 4, -west) * smooth(51, 14, Math.abs(west)) * smooth(80, 23, Math.abs(z + 122))
    const crest = z + 190 - .55 * x + folds
    h += 17 * smooth(-3, 2, crest) * smooth(52, 12, crest) * smooth(115, 62, Math.abs(x - 14))
    h -= 16 * smooth(6, 1, Math.abs(z + 67 + .24 * x + folds)) * smooth(61, 12, Math.abs(x - 110))
    h += 10 * smooth(25, 3, Math.abs(x - 72 + .23 * (z + 152) + folds)) * smooth(90, 20, Math.abs(z + 150))
  } else if (id === 'spring') {
    h += 9 * smooth(6, 0, Math.abs(x + 281 + .53 * (z - 179) + folds)) * smooth(54, 15, Math.abs(z - 187))
  } else if (id === 'east') {
    h += 4 * smooth(9, 0, Math.abs(x - 344 + .37 * (z + 87) + folds))
  } else {
    h += 12 * smooth(4, 0, Math.abs(z - 179 - .38 * (x - 242) + folds)) * smooth(55, 22, Math.abs(x - 240))
  }
  h = clamp(h + folds, 2.1, islands[id].peak - 1)
  const coast = id === 'main' ? 46 : id === 'spring' && z > 196 ? 13 : 24
  return mix(Math.min(2, depth * .33), h, smooth(4, coast, depth))
}

function harbor(x: number, z: number, h: number) {
  const yard = Math.max(Math.abs(x - 3) - 27, Math.abs(z - 48) - 11)
  h = mix(DECK, h, smooth(0, 12, yard))
  // A clear, east-facing glide fan, well inland even at the far edge.
  const across = Math.abs(z - flagZ)
  const fringe = smooth(46, 54, x) * smooth(6, 10, across)
  const rolls = Math.sin(.23 * x + .34 * z) + .45 * Math.sin(.48 * x - .16 * z)
  const meadow = Math.max(Math.abs(x - 68) - 38, across - 9 + fringe * rolls)
  const slope = mix(7.5, 3.8, smooth(35, 46, x))
  h = mix(slope + .19 * fringe * rolls, h, smooth(0, 8, meadow))
  const f = teaField
  const row = clamp(Math.round((z - f.north) / f.spacing), 0, f.rows - 1)
  const margin = Math.max(Math.abs(x - f.center) - f.halfWidth, Math.abs(z - f.north - row * f.spacing) - .82)
  if (margin < 4) h = mix(terraces.tea[2] - row * f.drop, h, smooth(0, 4, margin))
  return h
}

// Keep the glide fan level through z=15. A walkable apron meets a single
// 2.59 m face, then two full metres of flat footing before the tea road.
function meadowRise(x: number, z: number, h: number) {
  const shelf = steps[steps.length - 1].y - .28 * smooth(38, 60, x)
  const east = smooth(82, 74, x)
  const path = smooth(4, 8, z) * smooth(15, 11, z)
  h = mix(h, shelf, smooth(35, 39, x) * east * path)
  // Ease the final step into the toe, so the 32 cm grip probe finds
  // the wall itself before the next footfall becomes too steep to walk.
  const apron = Math.min(shelf - 2.59, 3.8 + 1.05 * (15 - z))
  const tea = 15 + .14 * (x - 68)
  const rise = z > 10 ? mix(shelf, apron, Math.min(1, z - 10)) :
    mix(shelf, tea, clamp((8 - z) / 8, 0, 1))
  return mix(h, rise, smooth(54, 62, x) * east * smooth(0, 2, z))
}

function cedarRibs(x: number, z: number) {
  // Work in the climber's frame. Leave a clear strip through both landings.
  const ledge = cliffLedges[3], sx = x - ledge.x, sz = z - ledge.z
  const across = sx * Math.cos(ledge.yaw) + sz * Math.sin(ledge.yaw)
  const along = sx * Math.sin(ledge.yaw) - sz * Math.cos(ledge.yaw)
  const side = Math.abs(across)
  const mask = smooth(2.3, 4.7, side) * smooth(11, 6, side) * smooth(-4, 1, along) * smooth(16, 11, along)
  const bed = along + .35 * across + .5 * Math.sin(.9 * across)
  return mask * (2.1 * smooth(2.7, .6, Math.abs(bed - 2)) + 3.2 * smooth(3.3, .85, Math.abs(bed - 8)))
}

function reefRelief(x: number, z: number, depth: number, sand: number) {
  const { t, r, y } = reefSurvey(x, z)
  const dx = x - islands.reef.x, dz = z - islands.reef.z
  const warp = .57 * Math.sin(.52 * dx + .24 * dz) + .34 * Math.cos(.64 * dz)
  const bed = depth + warp * smooth(0, 4, depth)
  const lower = mix(sand, 1.85, smooth(.45, 1.85, bed))
  const shelves = mix(lower, 5.7 + warp, smooth(2.3, 4.4, bed))
  // Two tapering spurs break the skyline at different heights. The inner
  // plateau still supports the lookout, telescope and keeper's hut.
  const west = smooth(10, 0, Math.abs(dz + 4 + .48 * (dx + 21))) * smooth(-9, -21, dx)
  const south = smooth(8, 0, Math.abs(dx + 7 - .26 * (dz - 20))) * smooth(11, 20, dz)
  const shoulder = 4.8 * west + 3.2 * south
  // Basalt joints fan out from the cap. Vary both the bearing and the
  // reach of each rib, so the two wave benches never form concentric rings.
  const a = Math.atan2(dx, dz)
  const fold = Math.sin(7 * a + .18 * r) + .61 * Math.sin(11 * a - .09 * r) + .28 * Math.cos(19 * a)
  const rib = 2.8 * smooth(-.8, 1.35, fold) - 1.65 * smooth(-.4, -1.5, fold)
  const rock = bed + (shoulder + rib * smooth(0, 4, Math.abs(dx) + Math.max(0, -dz))) * smooth(2, 6, bed)
  const bench = 16.7 + 2.7 * Math.sin(3 * a + .7) + warp
  const middle = mix(shelves, bench, smooth(5.35, 8.65, rock))
  const crest = mix(middle, 35, smooth(9.35, 13.6, rock))
  // The intact inner cap carries the scope, watch hut and upper landing.
  // Recess the rock between the rooted stacks. Keep the inner cap intact,
  // with an uneven descending shoulder instead of a continuous drum.
  const taper = mix(35, shelves, smooth(13.7, 23.65 + .73 * rib + .43 * shoulder, r))
  const shoulderHeight = mix(35, crest, smooth(13.4, 16.85, r))
  let cliff = mix(Math.min(taper, shoulderHeight), shoulderHeight, .83 * west)
  // Buttress the stairs on the inside. Taper the rock away seaward of
  // the knee braces, rising to meet the last plank on the south-east spur.
  const boardwalk = smooth(.55, 2.45, depth) * smooth(-.1, 0, t) * smooth(1.19, 1.045, t)
  const support = y * smooth(25.1 + .44 * rib, 21.3, r)
  cliff = mix(cliff, Math.max(cliff, support), boardwalk)
  const exit = smooth(.55, 2.45, depth) * smooth(.94, .99, t) * smooth(1.16, 1.04, t) * smooth(26.4, 23.3, r)
  cliff = mix(cliff, 35, exit)
  const landing = smooth(-.2, -.095, t) * smooth(.06, 0, t) * smooth(16, 20, r)
  const beach = mix(cliff, Math.min(.64, sand), landing)
  const cut = smooth(-.025, -.01, t) * smooth(1.085, 1.04, t) * smooth(20, 21.45, r)
  const under = Math.min(beach, y - .32 * smooth(-.025, -.01, t))
  return mix(beach, mix(under, 35, smooth(1, 1.027, t) * smooth(25.5, 24.5, r)), cut * smooth(.05, 1.1, depth))
}

// A single sand gradient through sea level on both sides of each mesh edge.
// The two outlets have a gentler submerged sill under the last few centimetres
// of flowing water. A zero-height clamp here would create a false tidal flat.
function beachGrade(id: Island, x: number, z: number) {
  if (id === 'main' && x < -177) return mix(.065, .38, smooth(1.4, 19, Math.abs(z + 99)))
  if (id === 'autumn' && z < 104) return mix(.11, .38, smooth(1.25, 3.05, Math.abs(x - 261.25)))
  return .38
}
function seaFloor(depth: number, grade: number) {
  const shelf = depth * mix(grade, .4, smooth(1.5, 4.5, -depth))
  // Leave the next grid vertex on the shelf too, so interpolation at 4.5 m
  // cannot pull the sand down towards the deep-water drop.
  return mix(shelf, -14, smooth(5.5, 11, -depth))
}
function sample(id: Island, x: number, z: number) {
  const depth = radialDepth(id, x, z)
  const grade = beachGrade(id, x, z)
  if (depth < 0) return seaFloor(depth, grade)
  const sand = depth * grade
  if (id === 'reef') return reefRelief(x, z, depth, sand)
  if (depth <= 1.5) return sand
  let h = relief(id, x, z, depth)
  if (id === 'main' && z > -40) h = harbor(x, z, h)
  const lane = road(x, z)
  h = mix(lane.height, h, smooth(2.25, shoulder, lane.distance))
  if (id === 'main' && x > 35 && x < 82 && z > 0 && z <= 15) h = meadowRise(x, z, h)
  if (id === 'main' && x > -80 && x < -54 && z > -214 && z < -186)
    h += cedarRibs(x, z) * smooth(2.25, 5, lane.distance)
  const shoulderWidth = mix(2, 6, smooth(2.25, 5, lane.distance))
  for (const pad of padBuckets.get(roadCellKey(cell(x), cell(z))) ?? []) {
    const [cx, cz, y, halfX, halfZ] = pad
    const isSummit = pad === terraces.summit
    const isHighShelf = cx === 32 && (cz === -161 || cz === -152)
    const isCamp = cx === 22 && cz === -139
    const margin = isSummit
      ? Math.hypot(Math.max(0, Math.abs(x - cx) - (halfX - 3.2)), Math.max(0, Math.abs(z - cz) - (halfZ - 2.8))) - 2.8
      : isHighShelf || isCamp
        ? Math.hypot(Math.max(0, Math.abs(x - cx) - (halfX - 1.8)), Math.max(0, Math.abs(z - cz) - (halfZ - 1.8))) - 1.8
        : Math.max(Math.abs(x - cx) - halfX, Math.abs(z - cz) - halfZ)
    if (margin >= shoulderWidth) continue
    // Feather the uphill backs of the eagle crag shelves into the mountain,
    // leaving their south-facing climbing edges steep.
    const apron = isHighShelf ? mix(1.45, 5.8, smooth(0, 2, cx - x)) :
      rockShelves.includes(pad) ? 1.45 : isSummit ? Math.max(shoulderWidth, 4.8) : shoulderWidth
    if (margin < apron) h = mix(y, h, smooth(.25, apron, margin))
  }
  // The summit's southwest spur leans west towards the Jizo, rolling
  // away to meet the lower cedar trail beyond its rounded rim.
  if (id === 'main' && x > -7 && x < 20 && z > -163 && z < -136) {
    const v = z + 151, u = x - 7 + .28 * v
    h = mix(180, h, smooth(.74, 1.98, Math.hypot(u / 5.7, v / 5)))
  }
  if (id === 'main' && x >= 35 && x <= 52 && Math.abs(z - flagZ) < 9) {
    const ramp = mix(7.5, 3.8, smooth(35, 46, x))
    h = mix(ramp, h, smooth(5, 9, Math.abs(z - flagZ)))
  }
  if (id === 'autumn' && x >= 339 && x <= 357 && Math.abs(z - 170) < 2.5)
    h = Math.min(h, mix(1.6, 1.32, smooth(339, 340, x)))
  if (id === 'autumn' && x > 283 && x < 319 && z < 126) {
    // Round the projecting corner of the gallery with a single foreshore
    // grade, instead of intersecting a square terrace and a diagonal road.
    const bay = smooth(18, 7, Math.abs(x - 301)) * smooth(17, 6, Math.abs(z - 109))
    h = mix(h, mix(Math.min(2, depth * .34), terraces.gallery[2], smooth(4, 16, depth)), bay)
  }
  if (id === 'spring') {
    const r = Math.hypot(x - onsenSource.x, z - onsenSource.z)
    h = mix(onsenSource.y, h, smooth(.9, 1.8, r))
  }
  // The two sign feet straddle six mesh vertices. Level only those vertices
  // so the forest's neighbouring slope and seeded clearings stay unchanged.
  if (Math.abs(x - fork.x) <= 1 && Math.abs(z - fork.z) <= .5) h = fork.y
  h = cutStream(id, x, z, h)
  for (const site of LOTUS_BOUNCE_SITES) {
    if (site.island !== id || Math.abs(x - site.x) >= 2.5 || Math.abs(z - site.z) >= 2.5) continue
    const d = Math.hypot(x - site.x, z - site.z)
    // At the maple bridge the shallow stream bank starts a metre away.
    const weight = site.id === 'lotus-5' ? smooth(1.01, 1.4, d) : smooth(1.42, 2.5, d)
    h = mix(lotusLevels[site.id], h, weight)
  }
  if (id === 'autumn' && Math.abs(x - 267) <= 2 && Math.abs(z - 105) <= 1) h = 3.4
  if (id === 'autumn' && Math.abs(x - 275) <= 3 && Math.abs(z - 155) <= 2.5) h = 34
  return mix(sand, clamp(h, .08, islands[id].peak), smooth(1.5, 3.5, depth))
}

// Match buildLand's Float32 vertices and NW–SE diagonal, including at negative
// coordinates. Unvisited tiles cost no height evaluations.
export function gridStride(id: Island) { return id === 'main' ? 1 : id === 'reef' ? .25 : .5 }
const grids = islandIds.map(id => {
  const island = islands[id], stride = gridStride(id)
  const half = Math.ceil((island.radius * 1.08 + 2) / stride), size = half * 2 + 1
  const values = new Float32Array(size * size).fill(NaN)
  function get(i: number, j: number) {
    const index = j * size + i
    if (Number.isNaN(values[index])) values[index] = sample(id, island.x + (i - half) * stride, island.z + (j - half) * stride)
    return values[index]
  }
  return { island, half, size, stride, get }
})
function uncutTerrain(x: number, z: number) {
  for (const { island, half, size, stride, get } of grids) {
    const u = (x - island.x) / stride + half, v = (z - island.z) / stride + half
    if (u < 0 || v < 0 || u >= size - 1 || v >= size - 1) continue
    const i = Math.floor(u), j = Math.floor(v), a = u - i, b = v - j
    const nw = get(i, j)
    if (!a && !b) return nw
    const se = get(i + 1, j + 1)
    return a > b ? (1 - a) * nw + (a - b) * get(i + 1, j) + b * se
      : (1 - b) * nw + (b - a) * get(i, j + 1) + a * se
  }
  // Extend the same submerged shelf past the edge of the render grid.
  for (const id of islandIds) {
    const site = islands[id]
    if (Math.abs(x - site.x) <= site.radius * 1.08 + 10 && Math.abs(z - site.z) <= site.radius * 1.08 + 10) {
      return seaFloor(radialDepth(id, x, z), beachGrade(id, x, z))
    }
  }
  return -14
}
function deckMargin(x: number, z: number) {
  return Math.max(Math.abs(x - lookout.x) - lookout.width / 2, Math.abs(z - lookout.z) - lookout.depth / 2)
}
export function terrainHeight(x: number, z: number) {
  const margin = deckMargin(x, z)
  // Only excavate inside the planks. The outer ring of 1 m mesh vertices
  // is half a metre beyond the deck, under the two 68 cm thresholds.
  return margin < 0 ? mix(lookout.y - .36, lookout.y, smooth(-.5, 0, margin)) : uncutTerrain(x, z)
}
export function terrainSlope(x: number, z: number) {
  return Math.hypot(terrainHeight(x + .4, z) - terrainHeight(x - .4, z),
    terrainHeight(x, z + .4) - terrainHeight(x, z - .4)) / .8
}
export function terrainNormalY(x: number, z: number) { return 1 / Math.hypot(1, terrainSlope(x, z)) }

const rim = Array.from({ length: 8 }, (_, i) => [Math.cos(i * Math.PI / 4), Math.sin(i * Math.PI / 4)])
export function validateGrounding(x: number, z: number, radius: number, maxDrop: number) {
  // A prop on the planks is supported by the deck, not the excavated soil.
  const support = deckMargin(x, z) <= 0 ? ground : terrainHeight
  const baseY = support(x, z)
  let minY = baseY, maxY = baseY
  for (const [dx, dz] of rim) {
    const y = support(x + radius * dx, z + radius * dz)
    minY = Math.min(minY, y)
    maxY = Math.max(maxY, y)
  }
  const drop = maxY - minY
  return { ok: radius >= 0 && minY > 0 && drop <= maxDrop, baseY, minY, maxY, drop }
}

export const docks = (['main', 'spring', 'autumn', 'east'] as const).map(id => {
  const { x, z: start } = roads[id][0], direction = id === 'main' ? 1 : -1
  const end = start + direction * (id === 'main' ? 34 : id === 'east' ? 28 : 20)
  return {
    id, x, start, end, direction,
    bell: { x: x - 1.55, z: end - direction * 11, y: DECK },
    berth: { x: x + 4.15, z: id === 'main' ? 72 : end - direction * 4 },
  }
})
export type Dock = typeof docks[number]
export const fishingBerths = [
  ...[-1, 1].map(side => ({ x: side * 14, y: 0, z: 72 + side * 2, yaw: side * .22 })),
  ...docks.slice(1).map(d => ({ x: d.x - 7, y: 0, z: d.end + 7, yaw: -.28 })),
]
export const seaGate = { x: 67, z: 127 }
export const seaArch = { x: -72, z: 125, clearance: 9 }
// The one-way upper landing used by PlayerPhysics. A two-coordinate floor
// query must still see open water for a boat or a low glide through the arch.
const crownY = 13.21
export const arch = seaArch
export const seaArchPillars = [-1, 1].map(side => ({ x: seaArch.x + side * 7, z: seaArch.z, radius: 2.4 }))
export function onPier(dock: Dock, x: number, z: number, extra = 0) {
  return Math.abs(x - dock.x) <= 2 + extra && (z - dock.start) * dock.direction >= -extra &&
    (z - dock.end) * dock.direction <= extra
}
export function bridgeDeck(x: number, z: number) {
  for (const b of bridges) {
    if (Math.abs(x - b.x) <= b.span / 2 && Math.abs(z - b.z) <= 1) return b.y + bridgeRise(x - b.x, b.span)
  }
}
export function waterSurfaceAt(x: number, z: number): number | undefined {
  if (bridgeDeck(x, z) !== undefined) return
  for (const pool of inlandPools) {
    if (Math.abs(x - pool.x) <= pool.rx && ((x - pool.x) / pool.rx) ** 2 + ((z - pool.z) / pool.rz) ** 2 <= 1)
      return pool.y
  }
  return terrainHeight(x, z) < 0 ? 0 : undefined
}
export function ground(x: number, z: number) {
  if (docks.some(dock => onPier(dock, x, z))) return DECK
  if (onFishingPlatform(x, z)) return fishingPlatform.y
  const timber = reefDeck(x, z)
  if (timber !== undefined) return timber
  const margin = deckMargin(x, z)
  if (margin <= 0) return lookout.y
  // The two entry thresholds span the cut and meet the original trail grade.
  if (margin < .65) return mix(lookout.y, uncutTerrain(x, z), smooth(0, .65, margin))
  return bridgeDeck(x, z) ?? terrainHeight(x, z)
}
export const anchor = (x: number, z: number): Position => ({ x, z, y: ground(x, z) })
const atPad = (key: keyof typeof terraces) => anchor(terraces[key][0], terraces[key][1])
export const buildings = {
  post: atPad('post'), inn: atPad('inn'), fishery: atPad('fishery'), court: atPad('court'),
  tea: atPad('tea'), mill: atPad('mill'), cave: atPad('cave'), bath: atPad('bath'),
  ryokan: atPad('ryokan'), shrine: atPad('shrine'), glass: atPad('glass'),
  tower: atPad('summit'), gate: anchor(8, -161), lighthouse: anchor(islands.reef.x, islands.reef.z),
}
export const summits = { main: buildings.tower, spring: atPad('sakura'), autumn: buildings.shrine, reef: buildings.lighthouse, east: atPad('windmill') }
export const spawnYaw = Math.atan2(buildings.post.x, docks[0].start - buildings.post.z)
export const spawn = { ...anchor(docks[0].x, docks[0].start), yaw: spawnYaw }
export const songbo = { ...anchor(spawn.x + Math.sin(spawnYaw) * 4.8, spawn.z - Math.cos(spawnYaw) * 4.8), yaw: spawnYaw - Math.PI }
// A wide clockwise arc over the eastern cliffs, the bay and the white arch.
export const homewardRings: Position[] = [
  { x: lookout.x, y: 160, z: -115 }, { x: 246, y: 126.5, z: 80 },
  // Start banking over open water before the western turn, keeping the
  // final beacon over the actual opening and in line with the pier.
  { x: 78, y: 80, z: 327 }, { x: -166, y: 38.2, z: 224 }, { ...seaArch, y: 16 },
]
export const flightHill = { ...anchor(35, flagZ), yaw: Math.PI / 2 }
export const sunflowerMeadow = { ...anchor(74, flagZ), halfWidth: 23, halfDepth: 8 }
export const meadowClimbAnchor = anchor(68, 9)
export const tutorial = { spawn, songbo, berth: docks[0].berth, flag: flightHill, meadow: sunflowerMeadow, steps }

// The dialogue system and the scenery generator must use exactly the same sites.
export const neighbors = {
  松伯: songbo, 小浪: anchor(buildings.court.x - 4, buildings.court.z), 波波: anchor(20, 54),
  茶婶: anchor(buildings.tea.x, buildings.tea.z + 1), 云婆婆: anchor(buildings.bath.x - 3, buildings.bath.z + 1),
  墨墨: anchor(lookout.x - 3, lookout.z + 1), 阿澈: anchor(buildings.mill.x - 5.5, buildings.mill.z),
  璃音: anchor(buildings.glass.x - 4, buildings.glass.z + 1),
}
export const travelers = {
  花音: anchor(sunflowerMeadow.x + .7, sunflowerMeadow.z + sunflowerMeadow.halfDepth - .1),
  栗婶: anchor(terraces.teaBend[0], terraces.teaBend[1] - 2),
  豆豆: anchor(terraces.sourceBank[0] + 1, terraces.sourceBank[1]),
  黑太: anchor(hikerCamps[2].x + 1.5, hikerCamps[2].z),
  猿吉: anchor(terraces.monkeyRest[0], terraces.monkeyRest[1]),
  玄叔: anchor(terraces.shrineKeeper[0], terraces.shrineKeeper[1]),
  五郎: anchor(buildings.lighthouse.x - 5, buildings.lighthouse.z - 5),
  团子: anchor(buildings.cave.x - 2, buildings.cave.z - 2.5),
}
export const braveMomo = anchor(lookout.x + 2.55, lookout.z + 1.05)
export const teaRest = anchor(buildings.tea.x - 2, buildings.tea.z + 3.75)
export const railEasel = anchor(lookout.x + 3.26, lookout.z - 1.24)
export const originalEasel = anchor(159.5, -158)
export const residentSites = { ...neighbors, ...travelers }

export const blockers = [
  { ...buildings.post, width: 8.2, depth: 5.4, height: 7.12 },
  ...[buildings.inn, buildings.fishery, buildings.mill, buildings.ryokan, buildings.glass].map(site =>
    ({ ...site, width: 6.6, depth: 4.6, height: site === buildings.ryokan ? 8.1 : 5.5 })),
  { ...buildings.lighthouse, width: 3.6, depth: 3.6, height: 11.3 },
]
const tower = blockers[blockers.length - 1]
const dome = [[.542, 11.3], [.607, 11.278], [.843, 11.095], [1.065, 10.877], [1.227, 10.628],
  [1.312, 10.352], [1.539, 10.245], [1.553, 10.171]]
type House = typeof blockers[number]
const roofSamples = new Map<House, (x: number, z: number) => number>()
export function registerRoof(house: House, sample: (x: number, z: number) => number) {
  roofSamples.set(house, sample)
}
export type RoofBounds = readonly [number, number, number, number]
export const noRoof: RoofBounds = [0, 0, -1, -1]
const bounds: RoofBounds[] = blockers.map(b => [b.x, b.z, b.width / 2 + 1.2, b.depth / 2 + 1.2])
export function standingRoof(p: Position): RoofBounds {
  const index = blockers.findIndex(b => p.y > b.y + 2.2 && Math.abs(p.x - b.x) <= b.width / 2 &&
    Math.abs(p.z - b.z) <= b.depth / 2)
  return bounds[index] ?? noRoof
}
function roofLevel(site: typeof blockers[number], x: number, z: number) {
  if (site === tower) {
    const dx = x - site.x, dz = z - site.z, step = Math.PI / 16, angle = Math.atan2(dz, dx) / step
    const r = Math.hypot(dx, dz) * Math.cos((angle - Math.floor(angle) - .5) * step) / Math.cos(step / 2)
    if (r <= dome[0][0]) return site.y + dome[0][1]
    for (let i = 1; i < dome.length; i++) {
      const [outer, low] = dome[i], [inner, high] = dome[i - 1]
      if (r <= outer) return site.y + mix(high, low, (r - inner) / (outer - inner))
    }
    return site.y + 8.404
  }
  const dx = Math.abs(x - site.x), dz = Math.abs(z - site.z)
  const level = roofSamples.get(site)?.(x - site.x, z - site.z)
  if (level !== undefined && Number.isFinite(level)) return site.y + level
  // Analytic profiles also serve headless physics before the GLBs load.
  if (site.x === buildings.ryokan.x) return site.y + (dx < 3.06 ?
    8.01 - .52 * dz + Math.max(0, dx - 2.3) * .4 : 5.16 - .299 * dz)
  if (site === blockers[0]) return site.y + (dz < .16 ? 7.12 - .42 * dz : 6.975 - .52 * dz)
  const eaves = 4.1
  return site.y + eaves + (site.depth + 1.7) * .26 - Math.abs(z - site.z) * .52 + .27
}

export const breakwater = anchor(-9, 52)
export function walkingSurface(x: number, z: number, footY?: number) {
  if (footY !== undefined && footY >= crownY - .08 && overArch(x, z)) return crownY
  for (const b of blockers) {
    const inside = b === tower ? Math.hypot(x - b.x, z - b.z) <= 1.84 :
      Math.abs(x - b.x) <= b.width / 2 && Math.abs(z - b.z) <= b.depth / 2
    if (inside) return roofLevel(b, x, z)
  }
  const bath = buildings.bath, dx = x - bath.x, dz = z - bath.z
  if (Math.abs(dx) < 1.51 && Math.abs(dz) < 2.5) {
    if (Math.hypot(dx, dz) < 1.315) return bath.y + .08
    if (Math.hypot(dx, dz) <= 1.5) return bath.y + .47
    for (let i = 0; i < 3; i++) {
      const a = .083 - .064 * i, u = dx - .024 * i, v = dz - 1.644 - .293 * i
      if (Math.abs(u * Math.cos(a) - v * Math.sin(a)) <= .566 + .0885 * i &&
        Math.abs(u * Math.sin(a) + v * Math.cos(a)) <= .207) return bath.y + .114 * (3 - i)
    }
  }
  const deck = skiffDeck(x, z)
  if (deck !== undefined) return deck
  const towerDistance = distance({ x, z }, windmill)
  if (towerDistance <= 2.55) return windmillRoof(towerDistance)
  const sill = windmillStep
  if (Math.abs(x - (windmill.x - sill.offset)) <= sill.depth / 2 && Math.abs(z - windmill.z) <= sill.width / 2)
    return windmill.y + sill.rise
  if (distance({ x, z }, breakwater) < .91) return breakwater.y + 3.24
  return Math.max(ground(x, z), stoneSurface(x, z))
}

interface Contact { nx: number; nz: number }
export interface StoneMesh {
  low: number; high: number
  column(x: number, z: number, level?: number): { top: number; normalY: number; inside: boolean } | undefined
  contact(x: number, z: number, low: number, high: number, radius: number): Contact | undefined
}
// Half-extents include the hiker. Rocks use these only for broad phase.
interface Obstacle extends Point {
  low: number; high: number; w: number; d: number; c: number; s: number; round: boolean
  stone?: StoneMesh; span?: number; house?: House; hull?: 'post' | 'fishing'; windmill?: boolean
}
type Grid = Map<number, Obstacle[]>
const fixtures: Grid = new Map(), story: Grid = new Map(), trunks: Grid = new Map(), scenery: Grid = new Map()
function volume(site: Point, low: number, high: number, w: number, d = 0, yaw = 0): Obstacle {
  return { x: site.x, z: site.z, low, high, w, d: d || w, c: Math.cos(yaw), s: Math.sin(yaw), round: !d }
}
function relative(b: Obstacle, x: number, z: number) {
  const dx = x - b.x, dz = z - b.z
  const u = (dx * b.c - dz * b.s) / b.w, v = (dx * b.s + dz * b.c) / b.d
  if (b.hull) return Math.max(Math.abs(u * b.w) / (beamAt(b, v * b.d) + .25), Math.abs(v))
  return b.round ? u * u + v * v : Math.max(Math.abs(u), Math.abs(v))
}
// Waterline envelopes use the GLB builders' longitudinal stations. +Z is
// the fishing bow but the postal transom. Only the hull adds a sole radius.
export function fishingBeam(along: number) {
  const t = clamp(along / 2.05, -1, 1)
  return .71 * (1 - .635 * t * t - .315 * t)
}
function beamAt(b: Obstacle, along: number) {
  const t = clamp(along / (b.d - .25), -1, 1)
  return b.hull === 'post' ? 1.082 - .833 * t * t + .152 * t - .043 * t ** 4
    : fishingBeam(along)
}
function hull(site: Point, yaw: number, kind: 'post' | 'fishing') {
  const post = kind === 'post'
  const b = volume(site, -1.6, (post ? .84 : .53) - .001, post ? 1.36 : 1, post ? 2.73 : 2.30, yaw)
  b.hull = kind
  return b
}
const fishingHulls = fishingBerths.map(p => hull(p, p.yaw, 'fishing'))
const mooring: Grid = new Map()
let postalHull: Obstacle | undefined
export function syncMooredSkiff(x: number, z: number, yaw: number, active: boolean) {
  if (!active && !postalHull) return
  if (active && postalHull?.x === x && postalHull.z === z && postalHull.s === Math.sin(-yaw) && postalHull.c === Math.cos(-yaw)) return
  mooring.clear()
  postalHull = active ? hull({ x, z }, -yaw, 'post') : undefined
  if (!postalHull) return
  insert(mooring, postalHull)
  const mast = offset({ x, z, y: .84 }, 0, -1.035, -yaw)
  insert(mooring, volume(mast, -.71, 5.37, .4))
}
function onHull(b: Obstacle, x: number, z: number) {
  const dx = x - b.x, dz = z - b.z
  if (Math.abs(dx) > 3 || Math.abs(dz) > 3) return false
  const v = dx * b.s + dz * b.c
  return Math.abs(v) <= b.d - .25 && Math.abs(dx * b.c - dz * b.s) <= beamAt(b, v)
}
export function skiffDeck(x: number, z: number) {
  if (postalHull && onHull(postalHull, x, z)) return .84
  for (const boat of fishingHulls) if (onHull(boat, x, z)) return .53
}
// Test the entire segment, including bends between sampled trail points.
function intersects(b: Obstacle, a: Point, dx: number, dz: number) {
  const x = a.x - b.x, z = a.z - b.z
  const u = (x * b.c - z * b.s) / b.w, v = (x * b.s + z * b.c) / b.d
  const du = (dx * b.c - dz * b.s) / b.w, dv = (dx * b.s + dz * b.c) / b.d
  if (b.round) {
    const t = clamp(-(u * du + v * dv) / (du * du + dv * dv), 0, 1)
    return (u + t * du) ** 2 + (v + t * dv) ** 2 <= 1
  }
  // Separating axes of a segment and a unit box.
  return Math.abs(u + du / 2) <= 1 + Math.abs(du / 2) && Math.abs(v + dv / 2) <= 1 + Math.abs(dv / 2) &&
    Math.abs(u * dv - v * du) <= Math.abs(du) + Math.abs(dv)
}
function clearOfRoutes(b: Obstacle) {
  if (protectedSites.some(p => relative(b, p.x, p.z) <= 1) || relative(b, spawn.x, spawn.z) <= 1) return false
  if (intersects(b, steps[steps.length - 1], 33, 0) || intersects(b, { x: 68, z: 0 }, 0, 18)) return false
  for (const { start, dx, dz } of climbs) if (intersects(b, start, dx, dz)) return false
  const nearby = buckets.get(roadCellKey(cell(b.x), cell(b.z)))
  return !nearby?.some(seg => intersects(b, seg, seg.dx, seg.dz))
}
function insert(grid: Grid, item: Obstacle) {
  const { x, z, w, d, c, s } = item
  const east = Math.abs(c) * w + Math.abs(s) * d, south = Math.abs(s) * w + Math.abs(c) * d
  for (let i = cell(x - east); i <= cell(x + east); i++) {
    for (let j = cell(z - south); j <= cell(z + south); j++) {
      const key = roadCellKey(i, j)
      if (!grid.has(key)) grid.set(key, [])
      grid.get(key)!.push(item)
    }
  }
}
export interface Trunk extends Position {
  scale: number; name?: string
  sections?: readonly (Point & { low: number; high: number; radius: number })[]
}
// Leave shoulder room when sliding under the wind-bent forks of coastal
// pines. Use the same clearance for planting and for live collision.
const trunkClearance = (tree: Trunk) => tree.name === 'CoastalPine' ? .5 : .34
// Reject a sapling if a low fork would need to lose its collision to keep
// a trail, climbing line or resident accessible.
export function trunkFits(tree: Trunk) {
  return tree.sections?.every(s => s.low > tree.y + 1.55 ||
    clearOfRoutes(volume(s, s.low - 1.55, s.high - .08, s.radius + trunkClearance(tree)))) ?? true
}
export function registerTrunks(trees: readonly Trunk[]) {
  trunks.clear()
  // An empty registration tears down the entire generated world. A non-empty
  // one must retain the creek and shore instances built before the forest.
  if (!trees.length) {
    scenery.clear()
    roofSamples.clear()
    syncMooredSkiff(docks[0].berth.x, docks[0].berth.z, Math.PI, true)
    syncStoryFixtures(false, true, false)
  }
  for (const tree of trees) {
    if (tree.sections) {
      for (const section of tree.sections) {
        const r = Math.min(section.radius + trunkClearance(tree), road(section.x, section.z).distance - .15)
        if (r <= 0) continue
        const b = volume(section, section.low - 1.55, section.high - .08, r)
        if (clearOfRoutes(b)) insert(trunks, b)
      }
      continue
    }
    const size = tree.name === 'BambooClump' ? .76 : tree.name === 'SugiCedar' || tree.name === 'CoastalPine' ? .45 : .5
    const r = Math.min(size * tree.scale, road(tree.x, tree.z).distance - .15)
    if (r <= 0) continue
    const b = volume(tree, tree.y - .25, tree.y + 3.8 * tree.scale, r)
    if (clearOfRoutes(b)) insert(trunks, b)
  }
}
export function clearForScatter(x: number, z: number) {
  if (outerClearing(x, z) || road(x, z).distance < 1.55 || deckMargin(x, z) < .7) return false
  const p = { x, z }
  return clearOfProps(x, z) && !protectedSites.some(site => distance(site, p) < 2.2) &&
    !climbs.some(({ start, end }) => distance(start, p) < 2.2 || distance(end, p) < 2.2)
}
export function registerRock(site: Point, rx: number, rz: number, yaw: number, stone: StoneMesh, tea = false) {
  const b = volume(site, stone.low - 1.55, stone.high - .08, rx + .26, rz + .26, yaw)
  b.round = !tea
  if (!clearOfRoutes(b) || deckMargin(b.x, b.z) <= Math.max(b.w, b.d)) return false
  // The stairs are a winding deck, so check the full boulder footprint
  // against a continuous strip instead of only filtering its origin.
  if (Math.abs(b.x - islands.reef.x) < 34 && Math.abs(b.z - islands.reef.z) < 34) {
    // A tall inward-leaning stack can underpin the deck. Test the actual
    // stone above the planks through a continuous strip of overlapping discs.
    if (Math.abs(distance(b, islands.reef) - reefRadius) < 1.65 + Math.hypot(b.w, b.d) &&
        reefStairs.some(p => stone.high >= p.y - .26 && stone.contact(p.x, p.z, p.y - .26, stone.high, 1.65))) return false
  }
  // A shelf may extend metres beyond its origin. Keep its full horizontal
  // projection clear of the walk-through pavilions, including their eaves.
  if (pavilionPosts.some(({ site, half, depth }) =>
    stone.high > site.y - .2 && Math.abs(b.x - site.x) <= half + .66 + Math.abs(b.c) * rx + Math.abs(b.s) * rz &&
    Math.abs(b.z - site.z) <= depth + .64 + Math.abs(b.s) * rx + Math.abs(b.c) * rz)) return false
  // The beach path from the ball court reaches the port west of the inn.
  // It isn't part of the summit trail, but is a playable homecoming approach.
  if (intersects(b, { x: buildings.court.x + 6, z: board.z }, 17, 0)) return false
  // Include the hull radius across cell boundaries. Neither this box nor
  // the route clearance ellipse supplies support or a collision normal.
  b.round = false
  b.w = rx + 1.2
  b.d = rz + 1.2
  b.stone = stone
  insert(scenery, b)
  return true
}
function stoneColumn(x: number, z: number) {
  let top = -Infinity, normalY = 0
  // Thin roofs share the one-way support rule used by overhanging rock.
  // Below the eaves physics keeps using ground(), so the paths stay open.
  for (const { site, half, depth } of pavilionPosts) {
    const dz = Math.abs(z - site.z)
    if (Math.abs(x - site.x) > half + .65 || dz > depth + .63) continue
    const pitch = .98 / (depth + .63)
    top = site.y + (dz <= .14 ? 4.3 : 4.18 + .075 * Math.hypot(1, pitch) - pitch * dz)
    normalY = 1 / Math.hypot(1, pitch)
  }
  const items = scenery.get(roadCellKey(cell(x), cell(z)))
  if (items) for (const b of items) {
    const hit = b.stone!.column(x, z)
    if (hit && hit.top > top) { top = hit.top; normalY = hit.normalY }
  }
  return { top, normalY }
}
export function stoneSurface(x: number, z: number) {
  const hit = stoneColumn(x, z)
  return hit.normalY >= .58 ? hit.top : -Infinity
}
export function atTeaRest(at: Position) {
  return Math.abs(at.y - teaRest.y) < 1.55 && distance(at, teaRest) < .95
}
export function safeFooting(x: number, y: number, z: number) {
  if (activeFirstBuds && atTeaRest({ x, y, z })) return false
  if (postalHull && onHull(postalHull, x, z)) return false
  if (y <= 0 || (effectiveWaterAt(x, z) ?? -Infinity) - y >= .35 || obstructed(x, y, z)) return false
  const hit = stoneColumn(x, z), rock = hit.top === y
  if (rock ? hit.normalY < .8 : y === terrainHeight(x, z) && terrainNormalY(x, z) < .72) return false
  // Reject tips, unsupported lips and narrow gaps, even on flat triangles.
  for (const [u, v] of rim) {
    const px = x + .34 * u, pz = z + .34 * v
    const floor = walkingSurface(px, pz, y)
    if (Math.abs(floor - y) > (rock ? .21 : .34)) return false
  }
  return true
}
function rockContact(stone: StoneMesh, x: number, y: number, z: number) {
  const hit = stone.column(x, z)
  // Across a 26 cm sole, the steepest legal tread rises at most 37 cm.
  // A higher step on the same mesh still catches the body above the ankles.
  const low = hit && hit.normalY >= .58 && hit.top <= y + .18 ? Math.max(y + .08, hit.top + .37) : y + .08
  return stone.contact(x, z, low, y + 1.55, .26)
}
function hits(items: Obstacle[] | undefined, x: number, y: number, z: number, from?: Point) {
  if (!items) return
  for (const b of items) {
    if (y < b.low || y > b.high) continue
    const q = relative(b, x, z)
    if (q > 1) continue
    if (b.stone) {
      if (rockContact(b.stone, x, y, z)) return b
      continue
    }
    if (b.span && y > b.high - .95 + Math.max(0, bridgeRise(x - b.x, b.span))) continue
    if (b.windmill && y >= windmillRoof(Math.hypot(x - b.x, z - b.z)) - .08) continue
    if (b.house && y >= roofLevel(b.house, x, z) - .11) continue
    // Allow escape after landing inside the footprint or standing up.
    if (from && q > relative(b, from.x, from.z)) continue
    return b
  }
}
function obstacleAt(x: number, y: number, z: number, from?: Point) {
  const key = roadCellKey(cell(x), cell(z))
  return hits(mooring.get(key), x, y, z, from) ?? hits(fixtures.get(key), x, y, z, from) ?? hits(story.get(key), x, y, z, from) ??
    hits(trunks.get(key), x, y, z, from) ?? hits(scenery.get(key), x, y, z, from)
}
export function overArch(x: number, z: number) {
  const dx = Math.abs(x - seaArch.x)
  return dx <= 8.25 && Math.abs(z - seaArch.z) <= 2.55 + .2 * dx
}
export function obstructed(x: number, y: number, z: number, from?: Point) {
  return !!obstacleAt(x, y, z, from) || (y >= 7.55 && y <= 13.2 && overArch(x, z))
}

// Descending through a rail changes the active horizontal constraints even
// without horizontal input. Resolve the nearest face, including nested posts.
export function pushOut(x: number, y: number, z: number) {
  const b = obstacleAt(x, y, z)
  if (!b) return
  const u = (x - b.x) * b.c - (z - b.z) * b.s, v = (x - b.x) * b.s + (z - b.z) * b.c
  const width = b.hull ? beamAt(b, v) + .25 : b.w
  const horizontal = width - Math.abs(u) < b.d - Math.abs(v)
  const len = Math.hypot(u, v)
  let nx = horizontal ? Math.sign(u) || 1 : 0, nz = horizontal ? 0 : Math.sign(v) || 1
  let depth = horizontal ? width - Math.abs(u) : b.d - Math.abs(v)
  if (b.round) {
    nx = len ? u / len : 1
    nz = len ? v / len : 0
    depth = b.w - len
  }
  const normal = b.stone ? rockContact(b.stone, x, y, z)! :
    { nx: nx * b.c + nz * b.s, nz: nz * b.c - nx * b.s }
  const attempt = (nx: number, nz: number, d: number) => {
    const px = x + nx * d, pz = z + nz * d
    if (!obstructed(px, y, pz)) return { x: px, z: pz, nx, nz }
  }
  if (!b.stone) {
    const face = attempt(normal.nx, normal.nz, depth + .0001)
    if (face) return face
  }
  // At a junction the closest face can lie inside another solid. Search
  // outwards, then bisect the chosen direction back to the contact point.
  const angle = Math.atan2(normal.nz, normal.nx)
  for (let d = .02; d <= 16; d *= 1.6) for (let i = 0; i < 16; i++) {
    const a = angle + i * Math.PI / 8
    const dx = Math.cos(a), dz = Math.sin(a)
    let point = attempt(dx, dz, d)
    if (!point) continue
    let lo = 0, hi = d
    for (let j = 0; j < 12; j++) {
      const t = (lo + hi) / 2, closer = attempt(dx, dz, t)
      if (closer) { point = closer; hi = t }
      else lo = t
    }
    return point
  }
}

export function slideAlongObstacle(fromX: number, fromZ: number, toX: number, toZ: number, y: number) {
  const from = { x: fromX, z: fromZ }, b = obstacleAt(toX, y, toZ, from)
  if (!b) return
  const inside = (x: number, z: number) => b.stone ? !!rockContact(b.stone, x, y, z) : relative(b, x, z) <= 1
  if (inside(fromX, fromZ)) return
  const dx = toX - fromX, dz = toZ - fromZ
  // Keep the free part of this step. Find the entry face (not the nearest
  // face at the end of the step, which can flip near a thin wall's corner).
  let lo = 0, hi = 1
  for (let i = 0; i < 12; i++) {
    const t = (lo + hi) * .5
    if (inside(fromX + dx * t, fromZ + dz * t)) hi = t
    else lo = t
  }
  const px = fromX + dx * lo - b.x, pz = fromZ + dz * lo - b.z
  const u = (px * b.c - pz * b.s) / b.w, v = (px * b.s + pz * b.c) / b.d
  let a = u / b.w, h = v / b.d
  if (b.hull) {
    const along = v * b.d
    if (Math.abs(v) >= 1 - .0001) a = 0
    else {
      a = Math.sign(u)
      h = (beamAt(b, along - .001) - beamAt(b, along + .001)) / .002
    }
  } else if (!b.round) {
    if (Math.abs(u) > Math.abs(v)) h = 0
    else a = 0
  }
  const length = Math.hypot(a, h)
  const { nx, nz } = b.stone ? rockContact(b.stone, fromX + dx * hi, y, fromZ + dz * hi)! :
    { nx: (a * b.c + h * b.s) / length, nz: (h * b.c - a * b.s) / length }
  const inward = Math.min(0, dx * nx + dz * nz) * (1 - lo)
  const x = toX - inward * nx, z = toZ - inward * nz
  if (!obstructed(x, y, z, from)) return { x, z, nx, nz }
}

// Sweep a hull capsule against each foot of the arch, leaving the opening free.
export function navigable(x: number, z: number, yaw = 0) {
  if (Math.max(Math.abs(x), Math.abs(z)) > LIMIT - 3 || distance({ x, z }, seaGate) <= 6.6) return false
  const dx = Math.sin(yaw), dz = -Math.cos(yaw)
  function hullDistance(p: Point) {
    const t = clamp((p.x - x) * dx + (p.z - z) * dz, -2.15, 2.15)
    return Math.hypot(p.x - x - dx * t, p.z - z - dz * t)
  }
  if (seaArchPillars.some(p => hullDistance(p) < p.radius + 1.15) || fishingHulls.some(b => {
    if (Math.abs(x - b.x) > 6 || Math.abs(z - b.z) > 6) return false
    for (let i = -4; i <= 4; i++) {
      const v = i * .5
      if (hullDistance({ x: b.x + b.s * v, z: b.z + b.c * v }) < 1.18 + beamAt(b, v)) return true
    }
    return false
  })) return false
  // Overlapping discs cover the entire 1.15 m hull capsule, including the
  // space between adjacent probes. The half-spacing is 0.269 m.
  for (let i = -4; i <= 4; i++) {
    const px = x + i * .5375 * dx, pz = z + i * .5375 * dz
    const items = scenery.get(roadCellKey(cell(px), cell(pz)))
    if (items?.some(b => b.stone!.contact(px, pz, -.6, 1.6, 1.182))) return false
  }
  for (const t of [-2.15, 0, 2.15]) {
    const px = x + t * dx, pz = z + t * dz
    if (onFishingPlatform(px, pz, 1.22) || docks.some(dock => onPier(dock, px, pz, 1.22)) || terrainHeight(px, pz) > -.8) return false
  }
  return true
}

export const board = anchor(-3, 52)
export const trialSigns = { regatta: anchor(14.5, 56.8), skyglide: anchor(21, -156) }
export const easels = [
  { name: '汐见夏港', ...anchor(9, 53) }, { name: '紫阳花崖', ...originalEasel },
  { name: '竹林水车', ...anchor(-117, -103) }, { name: '樱见汤岛', ...anchor(-250, 210) },
  { name: '红叶岚岛', ...anchor(250.5, 192.2) }, { name: '云顶神乐台', ...anchor(7, -156) },
  { name: '白鸥灯台', ...anchor(-6, 284) }, { name: '鸣砂风车', ...anchor(330, -83) },
]
export const lotusPads = LOTUS_BOUNCE_SITES.map(site => ({ ...site, ...anchor(site.x, site.z) }))

// Publish pickup centres (not sole heights). Preserve the three original
// offsets, including the authored top step rather than the sampled triangle.
function fruitAt<T extends string>(id: T, p: Position, height = 1) {
  return { id, x: p.x, y: p.y + height, z: p.z }
}
export const worldFruitSites = [
  fruitAt('fruit-1', steps[steps.length - 1], .94),
  fruitAt('fruit-8', buildings.cave, 1.1),
  fruitAt('fruit-9', anchor(298, -82)),
  fruitAt('fruit-10', anchor(-84, -137)),
  fruitAt('fruit-11', { x: seaArch.x + 4, z: seaArch.z, y: crownY }),
  fruitAt('fruit-12', anchor(-26, 275)),
  fruitAt('fruit-13', anchor(346, -87)),
  fruitAt('fruit-14', anchor(-261, 202)),
  fruitAt('fruit-15', anchor(246, 199)),
] as const
export const sunbeams = [anchor(-53, -205), anchor(76, -226), anchor(27, -135), anchor(40, -209)]
export const lanterns = [anchor(-67, -184), anchor(0, -229), anchor(81, -187), anchor(-17, -154), anchor(42, -212)]
export const sources = [
  { ...buildings.bath, radius: 3.5, height: 4 },
  ...lanterns.map(point => ({ ...point, radius: 2.7, height: 4 })),
  ...sunbeams.map(point => ({ ...point, radius: 3.3, height: 25 })),
]
export function inWarmth(player: Position) {
  return sources.some(source => {
    const altitude = player.y - source.y
    const slant = source.height > 4 ? altitude * .23 : 0
    return altitude >= -1.5 && altitude <= source.height && Math.hypot(player.x - source.x - slant, player.z - source.z) <= source.radius
  })
}
export const flowers = [anchor(-8, 46), anchor(103, -49), anchor(-116, -107), anchor(4, -277),
  anchor(-61, -183), anchor(-259, 209), anchor(265, 190), anchor(-5, 276), anchor(331, -89)].map((point, i) => ({
  ...point, id: 'flower-' + (i + 1), lift: [26, 39, 62, 68, 55, 64, 69, 52, 74][i],
}))
export const winds = [
  { ...anchor(153, -152), to: islands.autumn }, { ...anchor(-119, -104), to: islands.spring },
  { ...anchor(-297, 160), to: islands.main }, { ...anchor(332, -92), to: lookout },
].map((point, i) => ({ ...point, id: 'chime-' + (i + 1) }))
export const windSites = [...flowers, ...winds]
export const benches = [
  { ...anchor(-16, 52), yaw: Math.PI, name: '防波堤' },
  { ...anchor(94, -50), yaw: Math.PI / 2, name: '野点伞' },
  { ...anchor(-296.5, 156), yaw: Math.PI / 2, name: '樱见足汤' },
  { ...anchor(7, -165), yaw: Math.PI, name: '云上木台' },
  { ...anchor(-54, -208), yaw: 0, name: '杉木岭' },
  { ...anchor(79, -228), yaw: Math.PI / 2, name: '雾海见晴台' },
  { ...anchor(30, -132), yaw: Math.PI, name: '木漏日' },
  { ...anchor(298, -79), yaw: -Math.PI / 2, name: '鸣砂浅湾' },
  { ...anchor(-296, 127), yaw: 0, name: '竹影小径' },
]
export const waystones = [
  { ...anchor(-301, 121.5), text: '竹影扫石阶，昨夜落花还在睡。借道，轻些呀。' },
  { ...anchor(-296, 121.5), text: '蝉刚收了声，地藏的红围嘴里，又落一声蝉。' },
  { ...anchor(-291, 121.5), text: '一片小小的樱花瓣，坐着溪水，先我到了海边。' },
  { ...anchor(93, -53), text: '沿石垣往西走，过紫阳花坡再折向东，就能到见晴台。' },
  { ...anchor(-67, -179), text: '雾里跟着石灯笼走。金色的木漏日能晒干翅尖的露水。' },
  ...BACKCOUNTRY_NOTES.map(n => ({ ...anchor(n.x, n.z), text: n.text })),
]
export const trailMarkers = [buildings.post, buildings.tea, lookout, buildings.mill, buildings.cave,
  sunbeams[1], buildings.tower, buildings.bath, buildings.glass, buildings.court]
export const signs = [
  { ...board, name: '汐见港', views: [0, 9, 1, 3, 7, 8, 4, 6], text: '松伯在青瓦屋檐下等你。绕到屋后，红旗就是试飞草坡。' },
  { ...anchor(fork.x, fork.z), name: '风铃坂岔口', views: [1, 2, 3, 5], text: '向西听水车，向南望茶田。' },
  { ...anchor(-61, -179), name: '杉并木入口', views: [5, 6, 4], text: '沿石灯笼走进雾林，日光下有歇脚的木椅。' },
  { ...anchor(-241, 127), name: '温泉前街', views: [7, 0, 6], text: '循着樱花石阶，去半山的桧木汤院。' },
  { ...anchor(279, 114), name: '琉璃海湾', views: [8, 0, 6], text: '沿溪过太鼓桥，古祠的晚钟就听得清了。' },
]
export function region(point: Position) {
  const pier = docks.find(dock => onPier(dock, point.x, point.z, 5))
  const id = pier?.id ?? islandAt(point.x, point.z)
  if (!id) return { island: '汐风内海', area: '青岚海峡' }
  const { x, y, z } = point
  let area: string
  if (id === 'east') area = y >= 47 ? '白垩海风风车塔' : y >= 7 ? '鸣砂迎风脊' : '鸣砂浅湾'
  else if (id === 'reef') area = '白鸥灯台'
  else if (id === 'spring') area = y >= 60 ? '落樱见晴崖' : y >= 34 ? '山樱露天汤' : '温泉前街'
  else if (id === 'autumn') area = y >= 70 ? '岚山钟楼台' : z < buildings.glass.z + 11 ? '琉璃海湾' : '红枫溪谷'
  else if (y >= 174) area = '云顶天风台'
  else if (y >= FOG_LINE) area = '杉并木雾林'
  else if (z < -255) area = '幽泉秘湾'
  else if (distance(point, buildings.court) < 19) area = '夏滨球场'
  else if (z > 9 && x > 28) area = '向日葵试飞坡'
  else if (x > 40 && z < 10) area = y > 47 ? '紫阳花崖' : '石垣茶畑'
  else if (x < -35 && z < -24) area = '竹溪水车'
  else area = y > 10 ? '风铃山道' : '汐见渔港'
  return { island: islands[id].name, area }
}

export const windmill = anchor(342, -88)
export const windmillStep = { offset: 2.61, depth: .94, width: 1.62, rise: .11 }
export const windmillRoof = (r: number) => windmill.y + 11.4 - Math.min(2.55, r) * 1.12
export const islandStops = {
  scope: anchor(-9, 265), bottle: anchor(-26, 256), bath: atPad('footbath'),
  ema: anchor(-249, 204), potato: atPad('picnic'), chimes: atPad('gallery'),
  organ: anchor(292, -84), windsock: anchor(298, -89),
}
export const watchHut = anchor(-14, 265)
export const summitJizo = anchor(5, -149)
export const gullPerch = anchor(-24, 257)
export const sketchMat = anchor(298, -80.75)
export const prayerLamps = [anchor(-301, 126.5), anchor(-291, 126.5)]
export const organPipes = Array.from({ length: 5 }, (_, i) => anchor(292 + .14 * (i - 2) ** 2, -84 + (i - 2) * 1.42))
export const pavilionPosts = [
  { site: islandStops.bath, half: 2.6, depth: 1.9 },
  { site: watchHut, half: 2.3, depth: 1.55 },
  { site: islandStops.chimes, half: 4.1, depth: 1.3 },
]
function outerClearing(x: number, z: number) {
  if ((x >= 61 && x <= 77 && z >= 0 && z <= 17) || (x >= 35 && x <= 69 && Math.abs(z - 10) < 2.4)) return true
  if (Math.abs(x - islands.reef.x) < 32 && Math.abs(z - islands.reef.z) < 32) {
    const { t, r } = reefSurvey(x, z)
    if (r >= 19 && r < 26 && t >= -.19 && t <= 1.09) return true
  }
  return onFishingPlatform(x, z, 2) || pavilionPosts.some(p => Math.abs(p.site.x - x) < p.half + 1 &&
    Math.abs(p.site.z - z) < p.depth + 1) || Math.hypot(x - windmill.x, z - windmill.z) < 4
}
const protectedSites = [...Object.values(residentSites), braveMomo, teaRest, ...lotusPads, ...worldFruitSites]
const scatterExclusions = [...BACKCOUNTRY_NOTES, summitJizo, sketchMat, ...Object.values(islandStops), ...prayerLamps, ...organPipes, ...winds, ...signs, ...Object.values(trialSigns), ...easels, originalEasel, railEasel]
export function clearOfProps(x: number, z: number) {
  return !outerClearing(x, z) && !scatterExclusions.some(p => (p.x - x) ** 2 + (p.z - z) ** 2 < 2.5 ** 2)
}
const protectedProps = [...benches, ...waystones, ...signs, ...easels, ...windSites, ...sunbeams, ...lanterns,
  ...waysideSpouts, ...toriiAvenue, onsenSource, ...Object.values(islandStops), ...prayerLamps,
  ...Object.values(trialSigns), breakwater, ...docks.map(dock => ({ x: dock.x, z: dock.start }))]
export const teaSeat = anchor(buildings.bath.x + 3.9, buildings.bath.z - 1.2)
export const camp = anchor(buildings.cave.x - 4.6, buildings.cave.z - 3.2)
export const campLogs = [[-.64, .47, .43], [.68, .16, .51], [.14, -.91, .35]] as const
export const fisheryRack = { ...anchor(buildings.fishery.x + 2, buildings.fishery.z + 4.5), yaw: -.16, scale: 1 }
// Find a level patch of sand beside each landfall, off the boarding lane.
export const harbors = docks.map(dock => {
  let score = Infinity, site = anchor(dock.x + 6, dock.start)
  for (let dx = 4.8; dx <= 12; dx += .5) for (let inland = 0; inland <= 6; inland += .5) {
    const x = dock.x + dx, z = dock.start - dock.direction * inland
    const pad = validateGrounding(x, z, 1.57, .22)
    if (!pad.ok || pad.minY < .35 || road(x, z).distance < 2.7 || distance({ x, z }, buildings.post) < 7.5) continue
    const cost = pad.drop * 10 + Math.abs(dx - 6) * .27 + Math.abs(inland - 1) * .24
    if (cost < score) {
      score = cost
      site = { x, z, y: pad.minY - .016 }
    }
  }
  const rack = { ...site, yaw: dock.direction < 0 ? Math.PI - .15 : .15, scale: .83 }
  const drift = dock.id === 'spring' ? anchor(-274, 98) : dock.id === 'autumn' ? anchor(267, 105)
    : dock.id === 'east' ? anchor(290, -117) : anchor(-5.1, 54.35)
  return { rack, drift, direction: dock.direction }
})

// Protect the actual climbing transect through each intermediate shelf, not
// just the starting coordinate. The first level patch at the target is the exit.
const climbs = cliffLedges.map(start => {
  const ux = Math.sin(start.yaw), uz = -Math.cos(start.yaw)
  let run = 3
  for (; run < 24; run += .1) {
    const x = start.x + run * ux, z = start.z + run * uz
    if (ground(x, z) >= start.y + start.climbHeight - .35 && terrainNormalY(x, z) >= .73) break
  }
  const dx = run * ux, dz = run * uz
  return { start, dx, dz, end: anchor(start.x + dx, start.z + dz) }
})

function offset(p: Position, x: number, z: number, yaw = 0): Position {
  const c = Math.cos(yaw), s = Math.sin(yaw)
  return { x: p.x + c * x + s * z, y: p.y, z: p.z - s * x + c * z }
}
function fixture(b: Obstacle, grid = fixtures) {
  if (!clearOfRoutes(b)) throw new Error(`Fixture overlaps a route or resident at ${b.x}, ${b.z}`)
  insert(grid, b)
}
function solid(p: Position, height: number, w: number, d = 0, yaw = 0, grid = fixtures) {
  fixture(volume(p, p.y - .25, p.y + height, w, d, yaw), grid)
}
for (const house of blockers) {
  const b = volume(house, -Infinity, Infinity, house.width / 2 + .24, house === tower ? 0 : house.depth / 2 + .24)
  b.house = house
  fixture(b)
}
for (const p of seaArchPillars) fixture(volume(p, -Infinity, seaArch.clearance, p.radius))
for (const lamp of [breakwater, ...lanterns]) {
  const scale = lamp === breakwater ? 1 : .9
  solid(lamp, 3.24 * scale - .05, .71 * scale)
}
for (const seat of benches) solid(seat, .98, 1.02, .48, Math.PI - seat.yaw)
fixture(volume(waterwheel, waterwheel.y - waterwheel.radius, waterwheel.y + waterwheel.radius, waterwheel.radius, .67))

// North and east rails with one return bay at each end. Both trail entrances stay open.
for (const [x, z, w, d] of [[0, -2.31, 4.56, .28], [4.28, 0, .28, 2.59],
  [-4.28, -1.54, .28, 1.05], [3.21, 2.31, 1.35, .28]]) {
  fixture(volume(offset(lookout, x, z), lookout.y - .2, lookout.y + 1.06, w, d))
}
for (const bridge of bridges) for (const side of [-1, 1]) {
  const rail = volume(offset(bridge, 0, .958 * side), bridge.y - .44, bridge.y + .95 + 1.06, bridge.span / 2 + .31, .31)
  rail.span = bridge.span
  fixture(rail)
}
for (const gate of [{ ...buildings.gate, yaw: Math.PI / 2, scale: .85 },
  { ...seaGate, y: -.22, yaw: -.58, scale: 1.38 }, ...toriiAvenue]) {
  for (const side of [-1, 1]) {
    const p = offset(gate, side * 2.62 * gate.scale, 0, gate.yaw)
    solid(p, 6.6 * gate.scale, .46 * gate.scale + .26)
  }
}
const grotto = offset(springSource, 0, -springSource.radius + .57, springSource.grottoYaw)
for (const side of [-1, 1]) {
  fixture(volume(offset(buildings.cave, side * 2.86, 0), buildings.cave.y - 1.2, buildings.cave.y + 4.65, 1.03, 1.76))
  const p = offset(grotto, side * 2.86 * .81, 0, springSource.grottoYaw)
  fixture(volume(p, p.y - 1.25, p.y + 3.65, .89, 1.43, springSource.grottoYaw))
}
solid(offset(buildings.shrine, -2.33, -.74), 2.63, 1.21, .94)
solid(offset(buildings.shrine, 2.182, .782), 1.79, .96, 1.03)
for (const [site, scale] of [[buildings.tower, 1.94], [buildings.shrine, 1]] as const) {
  for (const x of [-1.71, 1.71]) for (const z of [-1.37, 1.37])
    solid(offset(site, x * scale, z * scale), 4.66 * scale, .27 * scale + .26, .27 * scale + .26)
}
for (const p of [...signs, ...Object.values(trialSigns)]) solid(p, 2.4, 1.05, .38)
function tripod(p: Position, yaw: number, grid: Grid) {
  // The tray sits on the artist's right, well outside the canvas and legs.
  solid(offset(p, 0, -.17, yaw), 2.12, 1.03, .86, yaw, grid)
  solid(offset(p, .89, .36, yaw), 1.65, .59, .64, yaw, grid)
}
for (const p of easels) if (p !== easels[1]) tripod(p, 0, fixtures)
for (const p of winds) for (const side of [-1, 1]) solid(offset(p, side * 1.33, 0), 3.35, .42, .57)
for (const dock of docks) {
  solid(offset(dock.bell, -.21 * dock.direction, 0), 2.65, .6, .39)
  const length = Math.abs(dock.end - dock.start)
  for (const side of [-1, 1]) {
    const x = dock.x + side * 1.91
    for (let run = 0; ; run = Math.min(length, run + 4)) {
      const z = dock.start + dock.direction * run
      if (side < 0 || Math.abs(z - dock.berth.z) > .01) solid({ x, y: DECK, z }, .88, .405)
      if (run === length) break
      const span = Math.min(4, length - run), mid = z + dock.direction * span / 2
      if (side < 0 || (Math.abs(mid - dock.berth.z) >= 3.5 && Math.abs(mid - dock.end) > 2))
        solid({ x, y: DECK, z: mid }, .71, .295, span / 2)
    }
  }
}
for (const b of fishingHulls) fixture(b)
syncMooredSkiff(docks[0].berth.x, docks[0].berth.z, Math.PI, true)
for (const { drift, direction } of harbors) {
  const yaw = direction * .29
  solid(drift, .47, 1.54, .43, yaw - .17)
  solid(offset(drift, .25, -.2, yaw), .84, .37)
}
const millTower = volume(windmill, windmill.y - .5, windmill.y + 11.4, 2.55)
millTower.windmill = true
fixture(millTower)
for (const { site, half, depth } of pavilionPosts)
  for (const x of [-half, half]) for (const z of [-depth, depth]) solid(offset(site, x, z), 3.3, .4)
for (const side of [-1, 1]) {
  solid(offset(islandStops.bath, 0, side * 1.24), .51, 1.98, .45)
  solid(offset(islandStops.potato, side * 1.65, .35), .52, .64)
}
solid(offset(watchHut, 0, -1.2), 1.04, 2, .56)
solid(islandStops.scope, 1.88, .65)
solid(gullPerch, 2.06, .45)
solid(islandStops.ema, 2.55, 2.22, .57)
solid(islandStops.potato, 1.36, .94)
solid(offset(islandStops.potato, -1.2, -1.7), .8, .96, .65)
solid(islandStops.windsock, 2.95, .39)
for (const [i, p] of organPipes.entries()) solid(p, 1 + i * .31, .62)
for (const lamp of prayerLamps) solid(lamp, 2.35, .78)
for (let i = 0; i < reefStairs.length - 1; i += 5) {
  const a = reefStairs[i], b = reefStairs[i + 5]
  const x = (a.x + b.x + (a.nx + b.nx) * 1.24) / 2, z = (a.z + b.z + (a.nz + b.nz) * 1.24) / 2
  fixture(volume({ x, z }, a.y - .3, b.y + .98, distance(a, b) * .53 + .18, .32, Math.atan2(a.z - b.z, b.x - a.x)))
}
for (const side of [-1, 1]) solid(offset(fishingPlatform, 0, side * 1.65), .92, 9, .32)
solid(offset(fishingPlatform, 6.8, 1.02), .85, .93, .5)
solid(flightHill, 4.27, .36)
solid(camp, 1.36, .94)
for (const rack of [fisheryRack, ...harbors.map(h => h.rack)])
  solid(rack, 1.94 * rack.scale, 1.25 * rack.scale + .26, .53 * rack.scale + .26, rack.yaw)
for (const site of hikerCamps) {
  for (const [x, z, height] of campLogs) solid(offset(site, x, z, site.yaw), height + (x === .68 ? .55 : .02), .61)
  solid(offset(site, -1.21, -.69, site.yaw), .86, .56)
}
const millSpout = anchor(bridges[0].x - 5.1, bridges[0].z - 3.2)
for (const site of [...waysideSpouts, { ...millSpout, yaw: 0 }]) {
  const small = waysideSpouts.includes(site)
  const scale = small ? .77 : 1, shift = small ? .43 : 0
  solid(offset(site, shift + .341 * scale, 0, site.yaw), .65 * scale, .75 * scale + .26)
  solid(offset(site, shift - 1.37 * scale, 0, site.yaw), 1.76 * scale, .74 * scale + .26, .43, site.yaw)
}
function parasol(site: Position, scale: number, yaw: number, grid: Grid) {
  solid(site, 4.88 * scale, .52 * scale + .26, 0, yaw, grid)
  for (const side of [-1, 1])
    solid(offset(site, side * 1.59 * scale, 0, yaw), .65 * scale, .46 * scale + .1, 1.8 * scale + .2, yaw, grid)
}
parasol(buildings.tea, 1, Math.PI / 2, fixtures)
// The quest moves the easel and unlocks the second tea set. Re-index just
// these two objects when the scene changes; headless play has both by default.
let activeEasel: boolean | undefined, activeTea: boolean | undefined
let activeFirstBuds = false
export function syncStoryFixtures(brave: boolean, teaVisible: boolean, firstBuds: boolean) {
  // Occupancy changes independently of the easel and the parasol.
  activeFirstBuds = firstBuds
  if (activeEasel === brave && activeTea === teaVisible) return
  activeEasel = brave
  activeTea = teaVisible
  story.clear()
  // Interaction candidates retain this object and the camera reads it live.
  Object.assign(easels[1], brave ? railEasel : originalEasel)
  tripod(easels[1], brave ? -Math.PI / 2 : 0, story)
  if (teaVisible) parasol(teaSeat, .84, -.6, story)
}
syncStoryFixtures(false, true, false)

for (const p of waystones) {
  // Check before inserting the statue's own collision. fixture() also checks
  // its entire footprint against trails, climbs and residents.
  if (BACKCOUNTRY_NOTES.some(n => n.text === p.text) &&
      (!validateGrounding(p.x, p.z, .55, .22).ok || !safeFooting(p.x, p.y, p.z)))
    throw new Error(`Unsafe reading shelf at ${p.x}, ${p.z}`)
  solid(p, 1.48, .61)
}

export function reserved(point: Point, id: Island) {
  const { x, z } = point
  if (id === 'main' && ((z > 35 && Math.abs(x) < 30) || (x > 26 && x < 110 && Math.abs(z - flagZ) < 11))) return true
  if (id === 'spring' && (distance(point, buildings.bath) <= 10.8 || distance(point, teaSeat) <= 10.8)) return true
  if (outerClearing(x, z) || (id === 'reef' && distance(point, buildings.lighthouse) <= 11.5)) return true
  if (road(x, z).distance < 3.2 || pads.some(([cx, cz, , w, d]) => Math.abs(x - cx) < w + .7 && Math.abs(z - cz) < d + .7)) return true
  // Leave room for low branches between the follow camera and hikers or climbers.
  if (hikerCamps.some(site => distance(site, point) < 7.4) || cliffLedges.some(site => distance(site, point) < 6.2)) return true
  const siteClearance = terrainHeight(x, z) >= 110 ? 7.4 : 6.5
  if (protectedSites.some(site => distance(site, point) <= siteClearance) || protectedProps.some(site => distance(site, point) < 3)) return true
  if (id === 'main' && x < -42 && z > -179 && z < -80 && (channel(x, z, westCreek).distance < 5 ||
    distance(point, springSource) < 9 || westPools.some(({ pool }) => distance(point, pool) < 5.5))) return true
  if (id === 'autumn' && (channel(x, z, mapleCreek).distance < 4.5 || distance(point, mapleSpring) < 8)) return true
  return !validateGrounding(x, z, .85, .55).ok
}
