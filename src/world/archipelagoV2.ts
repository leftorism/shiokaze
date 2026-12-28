/** Terrain, paths and layout share one coordinate system. +X east, +Z south, metres. */
export interface Point { x: number; z: number }
export interface Position extends Point { y: number }
export const LIMIT = 550
export const FOG_LINE = 112
export const CLOUD_LINE = 148
export const DECK = 1.32
export const islands = {
  main: { name: '汐风本岛', x: 0, z: -120, radius: 210, peak: 180 },
  spring: { name: '樱见汤岛', x: -320, z: 185, radius: 96, peak: 68 },
  autumn: { name: '红叶岚岛', x: 325, z: 200, radius: 100, peak: 80 },
  reef: { name: '白鸥灯台岛', x: -15, z: 325, radius: 27, peak: 35 },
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
export function shore(id: Island, x: number, z: number) {
  const site = islands[id], dx = x - site.x, dz = z - site.z
  const r = Math.hypot(dx, dz)
  if (!r) return site.radius
  const a = Math.atan2(dx, dz), s = Math.abs(dx) / r, c = dz / r
  const folds = .034 * Math.sin(5 * a) + .023 * Math.sin(9 * a) + .012 * Math.sin(16 * a)
  let offset: number
  if (id === 'main') {
    const bay = c > 0 ? 30 * (1 - smooth(.025, .39, s)) : 44 * (1 - smooth(.03, .29, s))
    const capes = 10 * smooth(.79, .99, s) + 6 * smooth(.25, .5, s) * smooth(.8, .5, s)
    offset = capes - bay + site.radius * folds * smooth(.03, .25, s)
  } else if (id === 'reef') {
    offset = site.radius * folds
  } else {
    const north = c < 0 ? (id === 'spring' ? 12 : 13) * (1 - smooth(.04, .48, s)) : 0
    const east = id === 'autumn' && dx > 0 ? 13 * (1 - smooth(.03, .38, Math.abs(c))) : 0
    offset = site.radius * folds * smooth(.04, .34, s) - north - east
  }
  return site.radius + Math.min(site.radius * .078, offset) - r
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
const teaRoad = path([[35, 10, 10.1], [43, 2, 12], [69, 0, 15], [97, -9, 18], [127, -1, 21],
  [149, -22, 25], [151, -52, 29], [139, -68, 32], [116, -62, 34], [105, -42, 36],
  [89, -42, 36], [74, -49, 38], [64, -69, 41], [78, -88, 44], [113, -96, 46],
  [144, -111, 49], [165, -141, 53], [158, -157, 55]])
const bambooRoad = path([[158, -157, 55], [128, -168, 57], [101, -155, 59], [83, -125, 61],
  [57, -113, 63], [28, -91, 65], [33, -66, 67], [9, -47, 68], [-29, -39, 66],
  [-54, -55, 63], [-83, -42, 60], [-113, -48, 61], [-135, -72, 64], [-132, -98, 67],
  [-122, -105, 68], [-98, -105, 68], [-82, -106, 68], [-66, -96, 70], [-48, -112, 75],
  [-37, -138, 81], [-34, -163, 88], [-45, -186, 92], [-71, -182, 96], [-95, -154, 100],
  [-130, -145, 103], [-155, -165, 107], [-158, -200, 110], [-143, -226, 114], [-113, -238, 118]])
const cedarRoad = path([[-113, -238, 118], [-86, -219, 121], [-54, -215, 125], [-27, -236, 129],
  [2, -246, 132], [36, -239, 135], [61, -259, 138], [94, -251, 140], [109, -227, 143],
  [103, -203, 145], [79, -190, 148], [61, -163, 151], [51, -143, 154], [27, -135, 157],
  [11, -119, 159], [-8, -125, 161], [-14, -153, 163], [-3, -187, 166], [17, -210, 169],
  [40, -209, 172], [48, -190, 174], [35, -171, 176], [20, -177, 178], [17.75, -171, 180], [14, -161, 180]])
export const trail = [approach, steps, teaRoad, bambooRoad, cedarRoad].flatMap((part, i) => i ? part.slice(1) : part)
export const islandPaths = [
  path([[-320, 105, DECK], [-320, 116, 4], [-305, 128, 8], [-288, 140, 12], [-281, 153, 12],
    [-266, 171, 16], [-260, 194, 20], [-276, 207, 24], [-302, 197, 28], [-311, 172, 32],
    [-338, 154, 35], [-361, 162, 38], [-367, 183, 40], [-351, 192, 40], [-332, 200, 43],
    [-343, 220, 48], [-360, 225, 52], [-353, 241, 57], [-326, 247, 62], [-320, 225, 65], [-304, 229, 68], [-304, 243, 68]]),
  path([[325, 117, DECK], [325, 127, 2.5], [347, 137, 4], [370, 148, 5], [391, 174, 5],
    [399, 198, 5], [391, 223, 10], [363, 240, 15], [345, 224, 20], [365, 207, 24],
    [359, 184, 28], [339, 177, 32], [330, 190, 34], [303, 190, 34], [284, 177, 40],
    [276, 154, 46], [254, 175, 51], [256, 199, 56], [276, 223, 61], [290, 246, 66],
    [313, 256, 72], [326, 235, 76], [319, 228, 80], [310, 218, 80]]),
]
export const roads = { main: trail, spring: islandPaths[0], autumn: islandPaths[1] }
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
    const stairs = (route === trail && ((a.x === 35 && a.z <= 16 && a.z > 10) || (a.y >= 81 && a.y < 92))) ||
      (route === islandPaths[0] && a.y >= 24 && a.y < 38)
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
  mill: [-103, -119.3, 68, 4.5, 2.3], pool: [-110, -97, 67.1, 6, 5],
  cave: [0, -277, 5, 6, 4], summit: [14, -161, 180, 11, 9],
  bath: [-350, 184, 40, 6, 5], ryokan: [-295, 151, 12, 6, 5], sakura: [-304, 243, 68, 8, 7],
  shrine: [310, 218, 80, 9, 7], glass: [390, 194, 5, 6, 5],
  bambooBridge: [-110, -105, 68, 8, 3], mapleBridge: [317, 190, 34, 9, 4],
  westPass: [-113, -238, 118, 5, 4], cedar: [-54, -215, 125, 5, 4],
  fogPass: [2, -246, 132, 5, 4], northPass: [94, -251, 140, 5, 4],
  eastPass: [79, -190, 148, 5, 4], clouds: [27, -135, 157, 5, 4],
  saddle: [-14, -153, 163, 5, 4], ridge: [40, -209, 172, 5, 4],
} as const
const pads = Object.values(terraces)
export const teaField = { center: 97, north: -33, rows: 6, spacing: 2.25, drop: .75, halfWidth: 11 }
export const bridges = [{ x: -110, z: -105, span: 10, y: 68 }, { x: 317, z: 190, span: 12, y: 34 }]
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
export const mapleCreek = path([[314, 205, 42], [317, 197, 34], [317, 190, 32.9],
  [317, 183, 32.6], [323, 168, 23], [338, 153, 12]], 1.4)
export const bambooCreek = [position([-53, -165, 111.5]), ...waterfallTiers.flatMap(tier => [tier.lip, tier.foot, tier.pool]), ...aqueductPath.slice(1)]
function channel(x: number, z: number, course: Position[]) {
  let nearest = Infinity, level = 0
  for (let i = 1; i < course.length; i++) {
    const a = course[i - 1], b = course[i], dx = b.x - a.x, dz = b.z - a.z
    const t = clamp(((x - a.x) * dx + (z - a.z) * dz) / (dx * dx + dz * dz), 0, 1)
    const d2 = (x - a.x - dx * t) ** 2 + (z - a.z - dz * t) ** 2
    if (d2 < nearest) { nearest = d2; level = mix(a.y, b.y, t) }
  }
  return { distance: Math.sqrt(nearest), level }
}
function cutStream(id: Island, x: number, z: number, h: number) {
  const bamboo = id === 'main' && x >= -119 && x <= -45 && z >= -174 && z <= -88
  if (!bamboo && !(id === 'autumn' && x > 305 && x < 346 && z > 145 && z < 213)) return h
  const { distance: d, level } = channel(x, z, bamboo ? bambooCreek : mapleCreek)
  const flume = bamboo && x < -94 && x > -109 && z < -111
  // The mill's south wall sits on the z = -117 vertex row. Keep it dry
  // while leaving clearance over the full 1.18 m paddle width.
  const bed = flume ? .62 : 1.9, edge = flume ? .9 : 4.4
  if (d < edge) {
    const bank = mix(level + .42, h, smooth(bed, edge, d))
    h = mix(level - (flume ? 1.55 : 1.05), bank, smooth(bed, flume ? edge : 3.15, d))
  }
  if (bamboo) {
    for (const { pool } of waterfallTiers) {
      const r = Math.hypot(x - pool.x, z - pool.z)
      h = mix(pool.y - 1.25, h, smooth(2.6, 5.2, r))
    }
    h = mix(65.8, h, smooth(.72, 1.12, Math.hypot((x + 110) / 6, (z + 97) / 5)))
  }
  return h
}

// A sparse irregular elevation field guides the broad slopes well beyond the
// trail shoulders. Secondary summits and saddles break long lines of sight.
function guides(route: Position[], extra: Knot[]) {
  return [...route.filter((_, i) => i % 8 === 0), ...extra.map(position)]
}
const controls = {
  main: guides(trail, [[-65, 12, 12], [-90, 0, 15], [-150, -36, 27], [120, 26, 6], [8, 7, 6],
    [-178, -130, 61], [-146, -115, 78], [-110, -116, 68], [-81, -127, 79], [-66, -146, 96],
    [-60, -163, 110], [-45, -203, 127], [5, -271, 13], [-118, -268, 78], [109, -266, 93],
    [147, -208, 75], [115, -131, 78], [53, -100, 52], [6, -157, 180], [14, -169, 180]]),
  spring: guides(islandPaths[0], [[-294, 149, 12], [-353, 185, 40], [-318, 248, 65], [-390, 193, 31]]),
  autumn: guides(islandPaths[1], [[390, 194, 5], [301, 214, 79], [320, 190, 34], [313, 166, 20], [261, 221, 58]]),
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
    h += 9 * smooth(6, 0, Math.abs(x + 335 + .53 * (z - 210) + folds)) * smooth(54, 15, Math.abs(z - 220))
  } else {
    h += 12 * smooth(4, 0, Math.abs(z - 210 - .38 * (x - 290) + folds)) * smooth(55, 22, Math.abs(x - 287))
  }
  h = clamp(h + folds, 2.1, islands[id].peak - 1)
  const coast = id === 'main' ? 46 : id === 'spring' && z > 230 ? 13 : 24
  return mix(Math.min(2, depth * .33), h, smooth(4, coast, depth))
}

function harbor(x: number, z: number, h: number) {
  const yard = Math.max(Math.abs(x - 3) - 27, Math.abs(z - 48) - 11)
  h = mix(DECK, h, smooth(0, 12, yard))
  // A clear, east-facing glide fan, well inland even at the far edge.
  const meadow = Math.max(Math.abs(x - 68) - 38, Math.abs(z - flagZ) - 9)
  const slope = mix(7.5, 3.8, smooth(35, 46, x))
  h = mix(slope, h, smooth(0, 8, meadow))
  const f = teaField
  const row = clamp(Math.round((z - f.north) / f.spacing), 0, f.rows - 1)
  const margin = Math.max(Math.abs(x - f.center) - f.halfWidth, Math.abs(z - f.north - row * f.spacing) - .82)
  if (margin < 4) h = mix(terraces.tea[2] - row * f.drop, h, smooth(0, 4, margin))
  return h
}

function sample(id: Island, x: number, z: number) {
  const depth = shore(id, x, z)
  if (depth < 0) return Math.max(-14, depth * 1.5)
  if (id === 'reef') {
    const lip = 5 + 1.4 * Math.sin(x * .61 + z * .34) + .85 * Math.cos(z * .81)
    return islands.reef.peak * smooth(0, lip, depth)
  }
  let h = relief(id, x, z, depth)
  if (id === 'main' && z > -40) h = harbor(x, z, h)
  const lane = road(x, z)
  h = mix(lane.height, h, smooth(2.25, shoulder, lane.distance))
  for (const [cx, cz, y, halfX, halfZ] of pads) {
    const margin = Math.max(Math.abs(x - cx) - halfX, Math.abs(z - cz) - halfZ)
    const apron = mix(2, 6, smooth(2.25, 5, lane.distance))
    if (margin < apron) h = mix(y, h, smooth(.25, apron, margin))
  }
  if (id === 'main' && x >= 35 && x <= 52 && Math.abs(z - flagZ) < 9) {
    const ramp = mix(7.5, 3.8, smooth(35, 46, x))
    h = mix(ramp, h, smooth(5, 9, Math.abs(z - flagZ)))
  }
  h = cutStream(id, x, z, h)
  return clamp(h, 0, islands[id].peak) * smooth(0, 3.5, depth)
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
      return Math.max(-14, shore(id, x, z) * 1.5)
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
  { x: lookout.x, y: 161, z: -115 }, { x: 254, y: 126, z: 85 },
  { x: 60, y: 81, z: 300 }, { x: -174.5, y: 43, z: 250 }, { ...seaArch, y: 16 },
]
export const residentSites = { 松伯: songbo }
export const flightHill = { ...anchor(35, flagZ), yaw: Math.PI / 2 }
export const sunflowerMeadow = { ...anchor(74, flagZ), halfWidth: 23, halfDepth: 8 }
export const tutorial = { spawn, songbo, berth: docks[0].berth, flag: flightHill, meadow: sunflowerMeadow, steps }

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
  { name: '竹林水车', ...anchor(-117, -103) }, { name: '樱见汤岛', ...anchor(-300, 246) },
  { name: '红叶岚岛', ...anchor(305, 221) }, { name: '云顶神乐台', ...anchor(7, -156) },
]
export const sunbeams = [anchor(-53, -215), anchor(94, -251), anchor(27, -135), anchor(40, -209)]
export const lanterns = [anchor(-114, -241), anchor(0, -249), anchor(81, -187), anchor(-17, -154), anchor(42, -212)]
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
  anchor(-110, -240), anchor(-309, 245), anchor(316, 222), anchor(-6, 325)].map((point, i) => ({
  ...point, id: 'flower-' + (i + 1), lift: [26, 39, 62, 68, 55, 64, 69, 52][i],
}))
export const winds = [
  { ...anchor(161, -155), to: islands.autumn }, { ...anchor(-119, -104), to: islands.spring },
  { ...anchor(-354, 186), to: islands.main },
].map((point, i) => ({ ...point, id: 'chime-' + (i + 1) }))
export const windSites = [...flowers, ...winds]
export const benches = [
  { ...anchor(-16, 52), yaw: Math.PI, name: '防波堤' },
  { ...anchor(94, -50), yaw: Math.PI / 2, name: '野点伞' },
  { ...anchor(-353.5, 182), yaw: Math.PI / 2, name: '樱见足汤' },
  { ...anchor(7, -165), yaw: Math.PI, name: '云上木台' },
  { ...anchor(-54, -218), yaw: 0, name: '杉木岭' },
  { ...anchor(97, -253), yaw: Math.PI / 2, name: '雾海见晴台' },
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
  { ...anchor(93, -53), text: '沿石垣向东走到见晴台，再循水声折入竹溪。' },
  { ...anchor(-116, -236), text: '雾里跟着石灯笼走。金色的木漏日能晒干翅尖的露水。' },
]
export const trailMarkers = [buildings.post, buildings.tea, lookout, buildings.mill, buildings.cave,
  sunbeams[1], buildings.tower, buildings.bath, buildings.glass, buildings.court]
export const signs = [
  { ...board, name: '汐见港', views: [0, 9, 1, 3, 7, 8, 4, 6], text: '松伯在青瓦屋檐下等你。绕到屋后，红旗就是试飞草坡。' },
  { ...anchor(153, -155), name: '风铃坂岔口', views: [1, 2, 3, 5], text: '向西听水车，向南望茶田。' },
  { ...anchor(-111, -235), name: '杉并木入口', views: [5, 6, 4], text: '沿石灯笼走进雾林，日光下有歇脚的木椅。' },
  { ...anchor(-291, 148), name: '温泉前街', views: [7, 0, 6], text: '循着樱花石阶，去半山的桧木汤院。' },
  { ...anchor(386, 191), name: '琉璃海湾', views: [8, 0, 6], text: '沿溪过太鼓桥，古祠的晚钟就听得清了。' },
]
export function region(point: Position) {
  const pier = docks.find(dock => onPier(dock, point.x, point.z, 5))
  const id = pier?.id ?? islandAt(point.x, point.z)
  if (!id) return { island: '汐风内海', area: '青岚海峡' }
  const { x, y, z } = point
  let area: string
  if (id === 'reef') area = '白鸥灯台'
  else if (id === 'spring') area = y >= 60 ? '落樱见晴崖' : y >= 34 ? '山樱露天汤' : '温泉前街'
  else if (id === 'autumn') area = y >= 70 ? '岚山钟楼台' : x > 374 ? '琉璃海湾' : '红枫溪谷'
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

const protectedSites = [...benches, ...waystones, ...signs, ...easels, ...windSites, ...sunbeams, ...lanterns,
  ...Object.values(trialSigns), breakwater, songbo, ...docks.map(dock => ({ x: dock.x, z: dock.start }))]
export const teaSeat = anchor(buildings.bath.x + 3.9, buildings.bath.z - 1.2)
export function reserved(point: Point, id: Island) {
  const { x, z } = point
  if (id === 'main' && ((z > 35 && Math.abs(x) < 30) || (x > 26 && x < 110 && Math.abs(z - flagZ) < 11))) return true
  if (id === 'spring' && (distance(point, buildings.bath) <= 10.8 || distance(point, teaSeat) <= 10.8)) return true
  if (id === 'reef' && distance(point, buildings.lighthouse) < 6) return true
  if (road(x, z).distance < 3.2 || pads.some(([cx, cz, , w, d]) => Math.abs(x - cx) < w + .7 && Math.abs(z - cz) < d + .7)) return true
  if (protectedSites.some(site => distance(site, point) < 3)) return true
  if (id === 'main' && x > -119 && x < -45 && z > -174 && z < -88 && channel(x, z, bambooCreek).distance < 5) return true
  if (id === 'autumn' && channel(x, z, mapleCreek).distance < 4) return true
  return !validateGrounding(x, z, .85, .55).ok
}
