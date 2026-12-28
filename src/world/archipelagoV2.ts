/** Terrain, paths and layout share one coordinate system. +X east, +Z south, metres. */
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

// Signed inland distance along the local bearing. Keep the three pier approaches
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
    offset = beach + capes - bay - coves + site.radius * folds * smooth(.03, .25, s)
  } else if (id === 'reef') {
    offset = site.radius * folds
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
  return mix(measured, depth, smooth(.1, gridStride(id), Math.abs(depth)))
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
    [259, 186, 80]]),
]
export const roads = { main: trail, spring: islandPaths[0], autumn: islandPaths[1] }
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
  stairRun(roads.autumn, 71, 76),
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
for (const route of Object.values(roads)) {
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
  [32, -152, 166, 3, 3], [32, -162, 174, 3, 4],
  ...cliffLedges.map(p => flatPad(p, 2)),
]
const pads: Pad[] = [
  ...Object.values(terraces),
  ...waysideSpouts.map(p => flatPad(p, 1.6)), ...hikerCamps.map(p => flatPad(p, 2.2)),
  ...toriiAvenue.map(p => flatPad(p, 1.1)), ...rockShelves,
]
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
function springBowl(h: number, x: number, z: number, source: typeof springSource) {
  const dx = x - source.x, dz = z - source.z, r = Math.hypot(dx, dz)
  if (r > 13) return h
  const back = -dx * Math.sin(source.grottoYaw) - dz * Math.cos(source.grottoYaw)
  const wall = smooth(source.radius - .3, source.radius + 1.8, back) * (1 - smooth(8, 13, r))
  const bank = mix(source.y + .46, h, smooth(source.radius, source.radius + 3, r))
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
  if (id === 'reef') {
    const lip = 5 + 1.4 * Math.sin(x * .61 + z * .34) + .85 * Math.cos(z * .81)
    return mix(sand, islands.reef.peak, smooth(.5, lip, depth))
  }
  if (depth <= 1.5) return sand
  let h = relief(id, x, z, depth)
  if (id === 'main' && z > -40) h = harbor(x, z, h)
  const lane = road(x, z)
  h = mix(lane.height, h, smooth(2.25, shoulder, lane.distance))
  const shoulderWidth = mix(2, 6, smooth(2.25, 5, lane.distance))
  for (const pad of pads) {
    const [cx, cz, y, halfX, halfZ] = pad
    const margin = Math.max(Math.abs(x - cx) - halfX, Math.abs(z - cz) - halfZ)
    if (margin >= shoulderWidth) continue
    // Rock faces must be steep enough to grip, without softening the shelf below.
    const apron = rockShelves.includes(pad) ? 1.45 : shoulderWidth
    if (margin < apron) h = mix(y, h, smooth(.25, apron, margin))
  }
  if (id === 'main' && x >= 35 && x <= 52 && Math.abs(z - flagZ) < 9) {
    const ramp = mix(7.5, 3.8, smooth(35, 46, x))
    h = mix(ramp, h, smooth(5, 9, Math.abs(z - flagZ)))
  }
  if (id === 'spring') {
    const r = Math.hypot(x - onsenSource.x, z - onsenSource.z)
    h = mix(onsenSource.y, h, smooth(.9, 1.8, r))
  }
  h = cutStream(id, x, z, h)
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
export function terrainHeight(x: number, z: number) {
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
export function terrainSlope(x: number, z: number) {
  return Math.hypot(terrainHeight(x + .4, z) - terrainHeight(x - .4, z),
    terrainHeight(x, z + .4) - terrainHeight(x, z - .4)) / .8
}
export function terrainNormalY(x: number, z: number) { return 1 / Math.hypot(1, terrainSlope(x, z)) }

const rim = Array.from({ length: 8 }, (_, i) => [Math.cos(i * Math.PI / 4), Math.sin(i * Math.PI / 4)])
export function validateGrounding(x: number, z: number, radius: number, maxDrop: number) {
  const baseY = terrainHeight(x, z)
  let minY = baseY, maxY = baseY
  for (const [dx, dz] of rim) {
    const y = terrainHeight(x + radius * dx, z + radius * dz)
    minY = Math.min(minY, y)
    maxY = Math.max(maxY, y)
  }
  const drop = maxY - minY
  return { ok: radius >= 0 && minY > 0 && drop <= maxDrop, baseY, minY, maxY, drop }
}

export const docks = (['main', 'spring', 'autumn'] as const).map(id => {
  const { x, z: start } = roads[id][0], direction = id === 'main' ? 1 : -1
  const end = start + direction * (id === 'main' ? 34 : 20)
  return {
    id, x, start, end, direction,
    bell: { x: x - 1.55, z: end - direction * 11, y: DECK },
    berth: { x: x + 4.15, z: end - direction * 4 },
  }
})
export type Dock = typeof docks[number]
export const fishingBerths = [-1, 1].map(side => ({ x: side * 14, y: 0, z: 72 + side * 2, yaw: side * .22 }))
export const seaGate = { x: 67, z: 127 }
export const seaArch = { x: -72, z: 125, clearance: 9 }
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
  if (Math.abs(x - lookout.x) <= lookout.width / 2 && Math.abs(z - lookout.z) <= lookout.depth / 2) return lookout.y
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
export const summits = { main: buildings.tower, spring: atPad('sakura'), autumn: buildings.shrine, reef: buildings.lighthouse }
export const spawnYaw = Math.atan2(buildings.post.x, docks[0].start - buildings.post.z)
export const spawn = { ...anchor(docks[0].x, docks[0].start), yaw: spawnYaw }
export const songbo = { ...anchor(spawn.x + Math.sin(spawnYaw) * 4.8, spawn.z - Math.cos(spawnYaw) * 4.8), yaw: spawnYaw - Math.PI }
// A wide clockwise arc over the eastern cliffs, the bay and the white arch.
export const homewardRings: Position[] = [
  { x: lookout.x, y: 160, z: -115 }, { x: 246, y: 126.5, z: 80 },
  { x: 60, y: 80, z: 311 }, { x: -174.5, y: 42, z: 250 }, { ...seaArch, y: 16 },
]
export const flightHill = { ...anchor(35, flagZ), yaw: Math.PI / 2 }
export const sunflowerMeadow = { ...anchor(74, flagZ), halfWidth: 23, halfDepth: 8 }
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
export const braveMomo = anchor(lookout.x + lookout.width / 2 - .4, lookout.z + 1)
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
export function walkingSurface(x: number, z: number) {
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
  if (distance({ x, z }, breakwater) < .91) return breakwater.y + 3.24
  return ground(x, z)
}

// Insert into every overlapping 8 m cell once. Movement reads only its destination bucket.
type Obstacle = { x: number; z: number; low: number; high: number; w: number; d: number }
type Grid = Map<number, Obstacle[]>
const fixtures: Grid = new Map(), trunks: Grid = new Map()
function insert(grid: Grid, site: Point, low: number, high: number, w: number, d = 0) {
  const { x, z } = site, item = { x, z, low, high, w, d }
  for (let i = cell(x - w); i <= cell(x + w); i++) {
    for (let j = cell(z - (d || w)); j <= cell(z + (d || w)); j++) {
      const key = i * 256 + j
      if (!grid.has(key)) grid.set(key, [])
      grid.get(key)!.push(item)
    }
  }
}
export function registerTrunks(trees: (Position & { scale: number })[]) {
  trunks.clear()
  for (const tree of trees) insert(trunks, tree, tree.y - .25, tree.y + 3.8 * tree.scale, .30 * tree.scale)
}
function hits(items: Obstacle[] | undefined, x: number, y: number, z: number, from?: Point) {
  if (!items) return false
  for (const b of items) {
    if (y < b.low || y > b.high) continue
    const dx = x - b.x, dz = z - b.z
    if (b.d ? Math.abs(dx) > b.w || Math.abs(dz) > b.d : dx * dx + dz * dz > b.w * b.w) continue
    // Allow escape after landing inside the footprint or standing up.
    if (from) {
      const u = from.x - b.x, v = from.z - b.z
      if (b.d ? Math.max(Math.abs(dx) / b.w, Math.abs(dz) / b.d) > Math.max(Math.abs(u) / b.w, Math.abs(v) / b.d)
        : dx * dx + dz * dz > u * u + v * v) continue
    }
    return true
  }
  return false
}
export function overArch(x: number, z: number) {
  const dx = Math.abs(x - seaArch.x)
  return dx <= 8.25 && Math.abs(z - seaArch.z) <= 2.55 + .2 * dx
}
export function obstructed(x: number, y: number, z: number, from?: Point) {
  const key = cell(x) * 256 + cell(z)
  if (hits(trunks.get(key), x, y, z, from) || hits(fixtures.get(key), x, y, z, from)) return true
  if (y >= 7.55 && y <= 13.2 && overArch(x, z)) return true
  if (y < seaArch.clearance && seaArchPillars.some(p => Math.hypot(x - p.x, z - p.z) < p.radius)) return true
  return blockers.some(b => {
    const margin = (px: number, pz: number) => b === tower ? Math.hypot(px - b.x, pz - b.z) - 1.8 :
      Math.max(Math.abs(px - b.x) - b.width / 2, Math.abs(pz - b.z) - b.depth / 2)
    const next = margin(x, z)
    if (next >= .24 || y >= roofLevel(b, x, z) - .11) return false
    if (!from) return true
    const previous = margin(from.x, from.z)
    return next < previous || (next === previous && distance(b, { x, z }) <= distance(b, from))
  })
}

// Sweep a hull capsule against each foot of the arch, leaving the opening free.
export function navigable(x: number, z: number, yaw = 0) {
  if (Math.max(Math.abs(x), Math.abs(z)) > LIMIT - 3 || distance({ x, z }, seaGate) <= 6.6) return false
  const dx = Math.sin(yaw), dz = -Math.cos(yaw)
  function hullDistance(p: Point) {
    const t = clamp((p.x - x) * dx + (p.z - z) * dz, -2.15, 2.15)
    return Math.hypot(p.x - x - dx * t, p.z - z - dz * t)
  }
  if (seaArchPillars.some(p => hullDistance(p) < p.radius + 1.15) || fishingBerths.some(p => hullDistance(p) < 2.4)) return false
  for (const t of [-2.15, 0, 2.15]) {
    const px = x + t * dx, pz = z + t * dz
    if (docks.some(dock => onPier(dock, px, pz, 1.22)) || terrainHeight(px, pz) > -.8) return false
  }
  return true
}

export const board = anchor(-3, 52)
export const trialSigns = { regatta: anchor(4, 54), skyglide: anchor(21, -156) }
export const easels = [
  { name: '汐见夏港', ...anchor(9, 53) }, { name: '紫阳花崖', ...anchor(160, -159) },
  { name: '竹林水车', ...anchor(-117, -103) }, { name: '樱见汤岛', ...anchor(-250, 210) },
  { name: '红叶岚岛', ...anchor(250.5, 192.2) }, { name: '云顶神乐台', ...anchor(7, -156) },
]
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
  anchor(-61, -183), anchor(-259, 209), anchor(265, 190), anchor(-5, 276)].map((point, i) => ({
  ...point, id: 'flower-' + (i + 1), lift: [26, 39, 62, 68, 55, 64, 69, 52][i],
}))
export const winds = [
  { ...anchor(161, -155), to: islands.autumn }, { ...anchor(-119, -104), to: islands.spring },
  { ...anchor(-297, 160), to: islands.main },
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
]
for (const lamp of [breakwater, ...lanterns]) {
  const scale = lamp === breakwater ? 1 : .9
  insert(fixtures, lamp, lamp.y - .25, lamp.y + 3.24 * scale - .05, .71 * scale)
}
for (const seat of benches) {
  const side = Math.abs(Math.sin(seat.yaw)) > .5
  insert(fixtures, seat, seat.y - .22, seat.y + .98, side ? .48 : 1.02, side ? 1.02 : .48)
}
insert(fixtures, waterwheel, waterwheel.y - waterwheel.radius, waterwheel.y + waterwheel.radius, waterwheel.radius, .67)
export const waystones = [
  { ...anchor(93, -53), text: '沿石垣往西走，过紫阳花坡再折向东，就能到见晴台。' },
  { ...anchor(-67, -179), text: '雾里跟着石灯笼走。金色的木漏日能晒干翅尖的露水。' },
]
export const trailMarkers = [buildings.post, buildings.tea, lookout, buildings.mill, buildings.cave,
  sunbeams[1], buildings.tower, buildings.bath, buildings.glass, buildings.court]
export const signs = [
  { ...board, name: '汐见港', views: [0, 9, 1, 3, 7, 8, 4, 6], text: '松伯在青瓦屋檐下等你。绕到屋后，红旗就是试飞草坡。' },
  { ...anchor(153, -155), name: '风铃坂岔口', views: [1, 2, 3, 5], text: '向西听水车，向南望茶田。' },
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
  if (id === 'reef') area = '白鸥灯台'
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

const protectedSites = [...Object.values(residentSites), braveMomo]
const protectedProps = [...benches, ...waystones, ...signs, ...easels, ...windSites, ...sunbeams, ...lanterns,
  ...waysideSpouts, ...toriiAvenue, onsenSource,
  ...Object.values(trialSigns), breakwater, ...docks.map(dock => ({ x: dock.x, z: dock.start }))]
export const teaSeat = anchor(buildings.bath.x + 3.9, buildings.bath.z - 1.2)
export function reserved(point: Point, id: Island) {
  const { x, z } = point
  if (id === 'main' && ((z > 35 && Math.abs(x) < 30) || (x > 26 && x < 110 && Math.abs(z - flagZ) < 11))) return true
  if (id === 'spring' && (distance(point, buildings.bath) <= 10.8 || distance(point, teaSeat) <= 10.8)) return true
  if (id === 'reef' && distance(point, buildings.lighthouse) <= 11.5) return true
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
