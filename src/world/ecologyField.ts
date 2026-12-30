import {
  FOG_LINE, aqueductPath, bambooCreek, clamp, hotCreek, inlandPools, islandAt, islandIds,
  islands, mapleCreek, millFeeder, mix, shore, smooth, terrainHeight, westEstuary,
  type Island, type Point, type Position,
} from './archipelagoV2'

export type MicroBiome = 'coastal_dune' | 'sunlit_foothill' | 'riparian_moss' | 'alpine_ridge' |
  'spring_sakura' | 'autumn_maple'
type RGB = [number, number, number]
type Weights = Record<MicroBiome, number>
export interface EcologySample {
  island: Island | undefined
  elevation: number
  slope: number
  normal: Position
  sunlight: number
  /** Signed horizontal metres from the triangulated sea contour, positive inland. */
  coastDistance: number
  /** Metres to the nearest centreline or filled pool, Infinity outside the catchments. */
  creekDistance: number
  /** Interpolated freshwater elevation, or sea level outside the catchments. */
  waterLevel: number
  moisture: number
  windExposure: number
  hydrangeaSlope: number
  biome: MicroBiome
  weights: Weights
  /** Linear RGB albedo and linear instance-colour multiplier, respectively. */
  groundPigment: RGB
  foliageTint: RGB
}

export interface RiverSection {
  center: Position
  /** Left-facing unit vector looking downstream (+Z is south). */
  normal: Point
  left: Position
  right: Position
  leftWidth: number
  rightWidth: number
  /** False when the safety interval ends in open water or starts on land. */
  leftHit: boolean
  rightHit: boolean
}

// Bisect a wet-to-dry transect on the analytic walking surface.
function crossing(p: Position, dx: number, dz: number, lo: number, hi: number, tolerance: number) {
  while (hi - lo > tolerance) {
    const mid = (lo + hi) * .5
    if (terrainHeight(p.x + mid * dx, p.z + mid * dz) < p.y) lo = mid
    else hi = mid
  }
  return (lo + hi) * .5
}

function riverBank(p: Position, dx: number, dz: number, halfWidth: number) {
  const lo = halfWidth * .72, hi = halfWidth * 1.45
  const height = (w: number) => terrainHeight(p.x + dx * w, p.z + dz * w) - p.y
  const inner = height(lo)
  let width = lo, hit = inner === 0
  if (inner < 0) {
    // Bracket the first shoal, even if the far end is back in open water.
    width = hi
    for (let i = 1; i <= 8; i++) {
      const end = mix(lo, hi, i / 8)
      if (height(end) < 0) continue
      width = crossing(p, dx, dz, mix(lo, hi, (i - 1) / 8), end, .00001)
      hit = true
      break
    }
  }
  return { width, hit, point: { x: p.x + width * dx, y: p.y, z: p.z + width * dz } }
}

/** One left/right pair per input row. Use the local nominal width for lined flumes. */
export function computeRiverSections(course: Position[], nominalHalfWidth: number): RiverSection[] {
  if (!(nominalHalfWidth > 0 && Number.isFinite(nominalHalfWidth))) throw new RangeError('Invalid river half-width')
  return course.map((center, i) => {
    const a = course[Math.max(0, i - 1)], b = course[Math.min(course.length - 1, i + 1)]
    const dx = b.z - a.z, dz = a.x - b.x, len = Math.hypot(dx, dz)
    const normal = len ? { x: dx / len, z: dz / len } : { x: 1, z: 0 }
    const left = riverBank(center, normal.x, normal.z, nominalHalfWidth)
    const right = riverBank(center, -normal.x, -normal.z, nominalHalfWidth)
    return {
      center, normal, left: left.point, right: right.point, leftWidth: left.width, rightWidth: right.width,
      leftHit: left.hit, rightHit: right.hit,
    }
  })
}

function distanceToSea(x:number,z:number,y:number) {
  let best=-Infinity
  for(const id of islandIds) best=Math.max(best,shore(id,x,z))
  return Math.sign(y)*Math.abs(best)
}
export const inMillFlume = (p:Point) => Math.abs(p.x-678)<6 && Math.abs(p.z-394)<2

// Split the common course at the mill. The raised feeder is a separate,
// much narrower reach above the channel that carries the wheel's outflow.
const reaches = [
  { island: 'spring', course: bambooCreek, width: 2.16 },
  { island: 'winter', course: hotCreek, width: 3.3 },
  { island: 'autumn', course: millFeeder, width: .44 },
  { island: 'autumn', course: aqueductPath, width: 2.12 },
  { island: 'spring', course: westEstuary, width: 6.5 },
  { island: 'autumn', course: mapleCreek, width: 2.14 },
].map(({ island, course, width }) => {
  const xs = course.map(p => p.x), zs = course.map(p => p.z)
  const sections = computeRiverSections(course, width)
  for (const row of sections) {
    if (course === millFeeder) row.leftWidth = row.rightWidth = width
    if (course === aqueductPath && inMillFlume(row.center)) row.leftWidth = row.rightWidth = .6
  }
  return { island, sections, minX: Math.min(...xs) - 14, maxX: Math.max(...xs) + 14,
    minZ: Math.min(...zs) - 14, maxZ: Math.max(...zs) + 14 }
})
const pools = inlandPools.map(p => ({ ...p, island: islandAt(p.x, p.z) }))
function freshwater(island: Island | undefined, x: number, z: number) {
  let creekDistance = Infinity, nearest = 0, covered = -Infinity
  let bankDistance = Infinity, edgeLevel = 0
  function sample(distance: number, level: number, width: number) {
    if (distance < creekDistance) { creekDistance = distance; nearest = level }
    const bank = distance - width
    if (bank <= .45) covered = Math.max(covered, level)
    if (bank < bankDistance) { bankDistance = bank; edgeLevel = level }
  }
  if (island) {
    for (const p of pools) {
      if (p.island !== island) continue
      const dx = x - p.x, dz = z - p.z
      if (Math.abs(dx) > p.rx + 14 || Math.abs(dz) > p.rz + 14) continue
      const r = Math.hypot(dx / p.rx, dz / p.rz)
      sample(r <= 1 ? 0 : Math.hypot(dx, dz) * (1 - 1 / r), p.y, 0)
    }
    for (const reach of reaches) {
      if (reach.island !== island || x < reach.minX || x > reach.maxX || z < reach.minZ || z > reach.maxZ) continue
      // Project once per reach. Taking every nearby knot as an independent
      // surface would pull the water uphill on densely sampled slopes.
      let best = Infinity, level = 0, width = 0
      const rows = reach.sections
      for (let i = 1; i < rows.length; i++) {
        const a = rows[i - 1].center, b = rows[i].center, dx = b.x - a.x, dz = b.z - a.z
        const lengthSq = dx * dx + dz * dz
        if (!lengthSq) continue
        const t = clamp(((x - a.x) * dx + (z - a.z) * dz) / lengthSq, 0, 1)
        const d2 = (x - a.x - dx * t) ** 2 + (z - a.z - dz * t) ** 2
        if (d2 >= best) continue
        best = d2
        level = mix(a.y, b.y, t)
        const side = (x - a.x) * dz > (z - a.z) * dx ? 'leftWidth' : 'rightWidth'
        width = mix(rows[i - 1][side], rows[i][side], t)
      }
      sample(Math.sqrt(best), level, width)
    }
  }
  // Outside all wet margins, ease back to the nearest centreline or pool.
  // A pool edge can be closer than the centreline of a much wider channel.
  const waterLevel = covered === -Infinity ? mix(nearest, edgeLevel, smooth(.9, .45, bankDistance)) : covered
  return { creekDistance, waterLevel, bankLevel: nearest }
}

function hash(x: number, z: number) {
  let n = Math.imul(x, 0x1f1f1f1f) ^ Math.imul(z, 0x6c8e9cf5)
  n = Math.imul(n ^ (n >>> 16), 0x45d9f3b)
  return ((n ^ (n >>> 16)) >>> 0) / 4294967296
}
function washNoise(u: number, v: number) {
  const i = Math.floor(u), j = Math.floor(v)
  const a = smooth(0, 1, u - i), b = smooth(0, 1, v - j)
  return mix(mix(hash(i, j), hash(i + 1, j), a), mix(hash(i, j + 1), hash(i + 1, j + 1), a), b)
}

// Decode the paint swatches once. All subsequent blending uses linear light.
function pigment(hex: number): RGB {
  const linear = (byte: number) => byte <= 10 ? byte / 3294.6 : ((byte / 255 + .055) / 1.055) ** 2.4
  return [linear(hex >> 16), linear(hex >> 8 & 255), linear(hex & 255)]
}
const paint = {
  grass: pigment(0xa6b969), shade: pigment(0x4a775a), wet: pigment(0xd6b282), sand: pigment(0xefd6a4),
  stone: pigment(0x537a74), moss: pigment(0x64916a), slate: pigment(0x657e74), sprout: pigment(0xabc687), petal: pigment(0xe3b9ac),
  goldSand: pigment(0xf6c76b), beachLoam: pigment(0xe2c58b), beachGrass: pigment(0xb4bf72),
  loam: pigment(0xa46b48), leaf: pigment(0xdaa24d), turf: pigment(0xb39b64), rock: pigment(0x838783),
}
function wash(base: RGB, color: RGB, coverage: number) {
  for (let i = 0; i < 3; i++) base[i] = mix(base[i], color[i], coverage)
}
function colors(x: number, z: number, elevation: number, slope: number, light: number, humidity: number,
  coast: number, creek: number, w: Weights, island: Island | undefined) {
  const steep = smooth(.22, .35, slope)
  const patch = .5 + (washNoise(x / 18, z / 18) - .5) * (1 - .4 * steep), bloom = smooth(.34, .66, patch)
  const speckle = hash(Math.floor(x * 8), Math.floor(z * 8)) - .5
  const warmth = clamp(light + (patch - .5) * .34 - humidity * .3, 0, 1)
  const groundPigment: RGB = [...paint.shade]
  wash(groundPigment, paint.grass, warmth)
  wash(groundPigment, paint.sprout, w.spring_sakura)
  wash(groundPigment, paint.petal, .39 * bloom * w.spring_sakura)
  wash(groundPigment, paint.loam, w.autumn_maple)
  wash(groundPigment, paint.leaf, (.16 + .64 * bloom) * w.autumn_maple)
  wash(groundPigment, paint.turf, w.alpine_ridge)
  wash(groundPigment, paint.rock, smooth(.15, .58, slope) * (1 - w.coastal_dune))
  wash(groundPigment, paint.sand, w.coastal_dune)
  // Carry dry sand across the level harbour pads, then grade through ochre
  // into sunlit grass. Wet sand and freshwater pigments still own their banks.
  const beach = smooth(3.3, 2.5, elevation) * smooth(40, 36, coast) * smooth(.22, .06, slope)
  if (beach > 0) {
    const dune: RGB = [...(island === 'east' ? paint.goldSand : paint.sand)]
    wash(dune, paint.beachLoam, smooth(12, 25, coast))
    wash(dune, paint.beachGrass, smooth(25, 36, coast + (patch - .5) * 2))
    wash(groundPigment, dune, beach)
  }
  // Only the pigment follows the last run-up. Preserve the surveyed coast
  // for the sea texture, planting and collision queries.
  if (coast < 4) {
    const cusp = Math.sin(.91 * x + .24 * z + 1.12 * Math.sin(.83 * z - .28 * x))
    const runup = .52 * cusp + .64 * (washNoise(x / 6.5, z / 6.5) - .5)
    wash(groundPigment, paint.wet, w.coastal_dune * smooth(3.1, .08, coast - runup))
  }
  wash(groundPigment, paint.moss, w.riparian_moss)
  wash(groundPigment, paint.stone, w.riparian_moss * smooth(4.2, .9, creek))
  wash(groundPigment, paint.slate, .38 * steep * (1 - w.coastal_dune))
  const foliageTint: RGB = [.76 + .39 * warmth, 1.02 + .04 * warmth, 1.1 - .33 * warmth]
  wash(foliageTint, [.69, .98, 1.12], w.riparian_moss)
  wash(foliageTint, [1.13, .75 + .34 * bloom, .86 + .25 * bloom], w.spring_sakura)
  wash(foliageTint, [1.19, .46 + .71 * bloom, .6 - .16 * bloom], w.autumn_maple)
  // Retain the slope's colour temperature even in a pure seasonal stand.
  foliageTint[0] *= .94 + .1 * light
  foliageTint[2] *= 1.06 - .1 * light
  for (let i = 0; i < 3; i++) {
    groundPigment[i] *= .95 + .1 * patch
    foliageTint[i] *= 1 + speckle * .08
  }
  if(island==='winter') {
    wash(groundPigment,[.82,.89,.99],.92)
    wash(foliageTint,[.85,.98,1.18],.85)
  }
  return { groundPigment, foliageTint }
}

const biomes: MicroBiome[] = ['coastal_dune', 'sunlit_foothill', 'riparian_moss', 'alpine_ridge',
  'spring_sakura', 'autumn_maple']

/** Deterministic, independent of mesh traversal order and the scene's random seed. */
export function sampleEcology(x: number, z: number): EcologySample {
  const elevation = terrainHeight(x, z)
  const island = elevation >= 0 ? islandAt(x, z) ?? undefined : undefined
  const nx = (terrainHeight(x - .4, z) - terrainHeight(x + .4, z)) / .8
  const nz = (terrainHeight(x, z - .4) - terrainHeight(x, z + .4)) / .8
  const ny = 1 / Math.hypot(nx, 1, nz)
  const normal = { x: nx * ny, y: ny, z: nz * ny }, slope = 1 - ny
  // Unit vector towards the southeast morning sun.
  const sunlight = clamp(normal.x * .48 + normal.y * .8 + normal.z * .36, 0, 1)
  const coastDistance = distanceToSea(x, z, elevation)
  const { creekDistance, waterLevel, bankLevel } = freshwater(island, x, z)
  // The raised feeder can cross directly over a wet plunge pool.
  const aboveWater = Math.min(Math.abs(elevation - waterLevel), Math.abs(elevation - bankLevel))
  const wetBank = smooth(8, 2.5, creekDistance) * smooth(6, 1.6, aboveWater)
  const mist = smooth(FOG_LINE - 24, FOG_LINE + 8, elevation) * smooth(215, 182, elevation)
  const spray = smooth(18, 0, Math.abs(coastDistance))
  const east = island === 'main' ? smooth(158, 187, x) * smooth(268, 247, x) *
    smooth(238, 265, z) * smooth(355, 328, z) * smooth(41, 62, elevation) * smooth(112, 92, elevation) : 0
  const moisture = clamp(.17 + .27 * (1 - sunlight) + .32 * mist + .22 * spray + .34 * east +
    .65 * smooth(14, 1, creekDistance) * smooth(9, 1.5, aboveWater), 0, 1)
  const hydrangeaSlope = east * (.66 + .24 * moisture + .1 * smooth(0, .18, slope))
  const site = island && islands[island]
  const cape = site && spray > 0 ? smooth(.97, 1.06, (Math.hypot(x - site.x, z - site.z) + coastDistance) / site.radius) : 0
  const windExposure = clamp(.13 + (.61 + .2 * cape) * spray + .18 * slope + .72 * smooth(107, 139, elevation) +
    (island === 'reef' ? .76 : island === 'east' ? .57 : 0), 0, 1)

  // Partition unity in priority order. A river can cross a seasonal forest
  // and then give way to sand as its last reach enters the sea.
  const dune = Math.max(smooth(10, 3, coastDistance), smooth(3.55, 1.65, elevation) * smooth(27, 13, coastDistance))
  const bank = wetBank * (1 - dune)
  const land = 1 - dune - bank
  const alpine = land * (island === 'east' ? smooth(32, 46, elevation) : island==='winter' ? 1 : smooth(FOG_LINE - 6, 190, elevation))
  const low = land - alpine
  const weights: Weights = {
    coastal_dune: dune, riparian_moss: bank, alpine_ridge: alpine,
    spring_sakura: island === 'spring' ? low : 0, autumn_maple: island === 'autumn' ? low : 0,
    sunlit_foothill: island === 'spring' || island === 'autumn' ? 0 : low,
  }
  let biome = biomes[0]
  for (const key of biomes) if (weights[key] > weights[biome]) biome = key
  return {
    island, elevation, slope, normal, sunlight, coastDistance, creekDistance, waterLevel,
    moisture, windExposure, hydrangeaSlope, biome, weights,
    ...colors(x, z, elevation, slope, sunlight, moisture, coastDistance, creekDistance, weights, island),
  }
}
