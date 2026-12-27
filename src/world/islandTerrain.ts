export interface Point { x: number; z: number }
export interface Position extends Point { y: number }
export const LIMIT = 230
export const FOG_LINE = 72
export const CLOUD_LINE = 94
export const islands = {
  main: { name: '汐风本岛', x: 0, z: -32, radius: 106, peak: 112 },
  spring: { name: '樱见汤岛', x: -139, z: 99, radius: 30, peak: 26 },
  autumn: { name: '红叶岚岛', x: 136, z: 110, radius: 31, peak: 30 },
  reef: { name: '白鸥灯笼岛', x: -18, z: 143, radius: 17, peak: 20 },
} as const
export type Island = keyof typeof islands
export const islandIds = Object.keys(islands) as Island[]
export const distance = (first: Point, second: Point) => Math.hypot(first.x - second.x, first.z - second.z)
export const clamp = (value: number, low: number, high: number) => Math.max(low, Math.min(high, value))
export const mix = (start: number, end: number, weight: number) => start + (end - start) * weight
export function smooth(start: number, end: number, value: number) {
  const ratio = clamp((value - start) / (end - start), 0, 1)
  return ratio * ratio * (3 - 2 * ratio)
}

export function shore(id: Island, x: number, z: number) {
  const island = islands[id]
  const east = x - island.x, south = z - island.z
  const angle = Math.atan2(east, south)
  const folds = Math.sin(angle * 5) * .036 + Math.sin(angle * 9) * .022 + Math.sin(angle * 15) * .012
  const bay = id === 'main' ? 9 * smooth(.94, 1, -Math.cos(angle)) : 0
  const harbor = id === 'main' ? smooth(12, 41, Math.abs(east)) : smooth(3, 12, Math.abs(east))
  return island.radius * (1 + folds * harbor) - Math.hypot(east, south) - bay
}

export function islandAt(x: number, z: number) {
  for (const id of islandIds) {
    const island = islands[id]
    if (Math.abs(x - island.x) <= island.radius * 1.08 && Math.abs(z - island.z) <= island.radius * 1.08 && shore(id, x, z) >= 0) return id
  }
  return null
}

// Both scarps continue around the mountain. Even where the trail winds across
// the rock, moving sideways cannot turn a cliff into a walkable switchback.
export const scarps = [
  { foot: .448, lip: .462, from: 48, to: 60 },
  { foot: .63, lip: .644, from: 78, to: 97 },
]
function mountain(rise: number) {
  const [lower, upper] = scarps
  if (rise < lower.foot) return 2 + 46 * smooth(0, lower.foot, rise)
  if (rise < lower.lip) return mix(lower.from, lower.to, smooth(lower.foot, lower.lip, rise))
  if (rise < upper.foot) return mix(lower.to, upper.from, smooth(lower.lip, upper.foot, rise))
  if (rise < upper.lip) return mix(upper.from, upper.to, smooth(upper.foot, upper.lip, rise))
  return mix(97, 112, smooth(upper.lip, 1, rise))
}

export const trailAngle = (fraction: number) => fraction * 11.2 + 1.07 * smooth(.47, .69, fraction)
export function trailPoint(fraction: number): Position {
  const radius = 98 - fraction * 88
  const angle = trailAngle(fraction)
  return { x: Math.sin(angle) * radius, z: Math.cos(angle) * radius - 32, y: mountain(fraction) }
}

export const trail = Array.from({ length: 801 }, (_, index) => trailPoint(index / 800))
export const islandPaths = (['spring', 'autumn'] as const).map(id => {
  const island = islands[id]
  return Array.from({ length: 101 }, (_, index) => {
    const ratio = index / 100, angle = ratio * 3.48
    const radius = mix(island.radius - 4, 7.5, ratio)
    return { x: island.x + (id === 'spring' ? 1 : -1) * Math.sin(angle) * radius,
      z: island.z - Math.cos(angle) * radius, y: mix(1.4, island.peak, 1 - (1 - ratio) ** 1.55) }
  })
})
export const steps = Array.from({ length: 101 }, (_, index) => {
  const ratio = index / 100
  return { x: 81 - 19 * ratio, z: -32 + 13 * Math.sin(ratio * Math.PI * 3), y: 13 + 33 * (ratio + .043 * Math.sin(ratio * Math.PI * 6)) }
})

interface Segment extends Position { dx: number; dz: number; dy: number; lengthSq: number; stairs: boolean }
const buckets = new Map<number, Segment[]>()
const cell = (coord: number) => Math.floor(coord / 8)
for (const route of [trail, steps, ...islandPaths]) {
  for (let index = 1; index < route.length; index++) {
    const start = route[index - 1], end = route[index]
    const dx = end.x - start.x, dz = end.z - start.z
    const segment = { ...start, dx, dz, dy: end.y - start.y, lengthSq: dx * dx + dz * dz, stairs: route === steps }
    for (let east = cell(start.x) - 1; east <= cell(start.x) + 1; east++) {
      for (let south = cell(start.z) - 1; south <= cell(start.z) + 1; south++) {
        const key = east * 100 + south
        if (!buckets.has(key)) buckets.set(key, [])
        buckets.get(key)!.push(segment)
      }
    }
  }
}

export function road(x: number, z: number) {
  let best = 36, height = 0, stairs = false, weightSum = 0, average = 0
  for (const segment of buckets.get(cell(x) * 100 + cell(z)) ?? []) {
    const east = x - segment.x, south = z - segment.z
    const weight = clamp((east * segment.dx + south * segment.dz) / segment.lengthSq, 0, 1)
    const squared = (east - weight * segment.dx) ** 2 + (south - weight * segment.dz) ** 2
    if (squared >= 36) continue
    // A continuous partition of unity at hairpins and trail junctions.
    const influence = ((36 - squared) / (.09 + squared)) ** 2
    weightSum += influence
    average += (segment.y + weight * segment.dy) * influence
    if (squared < best) {
      best = squared
      height = segment.y + weight * segment.dy
      stairs = segment.stairs
    }
  }
  return { distance: Math.sqrt(best), height: weightSum ? average / weightSum : height, stairs }
}

export const terraces = {
  post: [5, 57, 3.6, 6, 4], inn: [-10, 58, 3.3, 5, 4], fishery: [18, 53, 4.5, 5, 4],
  court: [-38, 53, 1.85, 7, 4], tea: [67, -6, 25, 6, 4],
  mill: [-72, -37, 31, 6, 4], pool: [-72, -27, 30, 6, 4.8],
  cave: [0, -119, 5, 4, 3], summit: [0, -32, 112, 7, 6],
  bath: [-151, 100, 19, 5, 5], ryokan: [-151, 90, 19, 5, 4],
  shrine: [136, 110, 30, 6, 5], glass: [147, 90, 3, 4, 3],
} as const

// Give the court a little more flat sand on the east. Moving the camera alone
// cannot clear the shadow cast by the bank over the near service line.
const pads = Object.values(terraces).map(pad => {
  if (pad !== terraces.court) return pad
  const [x, z, y, halfX, halfZ] = pad
  return [x + 1.75, z, y, halfX + 1.75, halfZ] as const
})
export const teaField = { center: 65.25, north: 1, rows: 5, spacing: 2.25, drop: .63, halfWidth: 9 } as const

function sample(x: number, z: number) {
  const id = islandAt(x, z)
  if (!id) return Math.max(-9, Math.max(...islandIds.map(key => shore(key, x, z))) * .68)
  const island = islands[id]
  const depth = shore(id, x, z)
  if (id === 'reef') return 20 * smooth(0, 1.6, depth)
  const radius = Math.hypot(x - island.x, z - island.z)
  const relief = Math.sin(.18 * x + .12 * z) * 2.6 + Math.sin(.23 * z - x * .08) * 1.7 + Math.cos(x * .47 + z * .36) * .65
  let height: number
  if (id === 'main') {
    const rise = (98 - radius) / 88
    const crags = relief * 1.7 + 2.9 * Math.tanh(Math.sin(radius * .43 + relief * .42) * 2.8)
    height = mountain(rise) + crags * smooth(.06, .32, rise) * (1 - smooth(.665, .813, rise))
    height = mix(Math.min(2, depth * .34), height, smooth(5, 18, depth))
  } else {
    height = island.peak * smooth(0, island.radius - 4, depth) + relief * .65 * smooth(2, 10, depth) * smooth(5, 13, radius)
    height = mix(Math.min(1.4, depth * .35), height, smooth(3, 9, depth))
  }
  const path = road(x, z)
  height = mix(path.height, height, smooth(path.stairs ? 1.15 : 1.65, 5.6, path.distance))
  if (Math.abs(x - teaField.center) < teaField.halfWidth + 4 && z > -4 && z < 16) {
    const row = clamp(Math.round((z - teaField.north) / teaField.spacing), 0, teaField.rows - 1)
    const margin = Math.max(Math.abs(x - teaField.center) - teaField.halfWidth,
      Math.abs(z - teaField.north - row * teaField.spacing) - .75)
    const influence = (1 - smooth(0, 4, margin)) * smooth(1.65, 3.2, path.distance)
    height = mix(height, terraces.tea[2] - row * teaField.drop, influence)
  }
  if (id === 'main') {
    const rise = (98 - radius) / 88
    for (const { foot, lip } of scarps) {
      const margin = Math.max(foot - rise, rise - lip)
      if (margin < .054) height = mix(mountain(rise), height, smooth(.018, .054, margin))
    }
  }
  const deckMargin = Math.max(Math.abs(x - 53) - 4.8, Math.abs(z + 32) - 2.8)
  if (deckMargin < 3) height = mix(Math.min(56 - smooth(48, 55, x) * 6, height), height, smooth(.65, 3, deckMargin))
  // Carve an open launch terrace below the eastbound slipstream.
  if (x > 51 && x < 62) {
    const offset = Math.abs(z + 30.4 - (x - 54) * 1.71)
    height = mix(height, Math.min(height, 53), smooth(51, 54, x) * (1 - smooth(3, 7, offset)))
  }
  // The glassmaker needs a forecourt between her threshold and the escarpment.
  if (id === 'autumn') {
    const courtyard = Math.max(Math.abs(x - 149) - 5, Math.abs(z - 94) - 5)
    height = mix(3, height, smooth(0, 3, courtyard))
  }
  let weight = 1
  for (const [cx, cz, padY, halfX, halfZ] of pads) {
    const margin = Math.max(Math.abs(x - cx) - halfX, Math.abs(z - cz) - halfZ)
    // Include all four grid vertices around each foundation corner.
    if (margin <= (id === 'main' ? .75 : .5)) return padY
    if (margin < 3.1) {
      const influence = 1 / smooth(id === 'main' ? .75 : .5, 3.1, margin) - 1
      height += padY * influence
      weight += influence
    }
  }
  return clamp(height / weight * Math.min(1, depth / 2.8), 0, island.peak)
}

// Sample once as Float32, use the exact same NW–SE diagonal as buildLand.
export function gridStride(id: Island) { return id === 'main' ? .75 : id === 'reef' ? .25 : .5 }
const grids = islandIds.map(id => {
  const island = islands[id], stride = gridStride(id)
  const half = Math.ceil((island.radius * 1.08 + 2) / stride), size = 2 * half + 1
  const heights = new Float32Array(size * size).fill(NaN)
  const get = (col: number, row: number) => {
    const index = row * size + col
    if (Number.isNaN(heights[index])) {
      const x = island.x + (col - half) * stride, z = island.z + (row - half) * stride
      heights[index] = shore(id, x, z) < -2 ? -3 : sample(x, z)
    }
    return heights[index]
  }
  return { island, stride, size, half, get }
})

export function terrainHeight(x: number, z: number) {
  for (const { island, stride, size, half, get } of grids) {
    if (Math.hypot(x - island.x, z - island.z) > island.radius * 1.08 + 2) continue
    const u = (x - island.x) / stride + half, v = (z - island.z) / stride + half
    if (u < 0 || v < 0 || u >= size - 1 || v >= size - 1) continue
    const i = Math.floor(u), j = Math.floor(v), a = u - i, b = v - j
    const nw = get(i, j), se = get(i + 1, j + 1)
    if (nw === se && nw === get(i + 1, j) && nw === get(i, j + 1)) return nw
    return a > b ? nw * (1 - a) + get(i + 1, j) * (a - b) + se * b
      : nw * (1 - b) + get(i, j + 1) * (b - a) + se * a
  }
  return sample(x, z)
}

export function terrainSlope(x: number, z: number) {
  return Math.hypot(terrainHeight(x + .4, z) - terrainHeight(x - .4, z), terrainHeight(x, z + .4) - terrainHeight(x, z - .4)) / .8
}

export function terrainNormalY(x: number, z: number) {
  return 1 / Math.hypot(1, terrainSlope(x, z))
}
