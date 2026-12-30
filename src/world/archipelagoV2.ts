/** Terrain, paths and layout share one coordinate system. +X east, +Z south, metres. */
import { LOTUS_BOUNCE_SITES } from '../game/v25Contracts'
import { BACKCOUNTRY_NOTES } from '../game/v26Contracts'

export interface Point { x: number; z: number }
export interface Position extends Point { y: number }
import {
  CONTINENTS_V3, CONTINENT_IDS, WORLD_LIMIT, FOG_LINE_V3, CLOUD_LINE_V3, SPAWN_V3, SKY_ISLANDS_V3,
  MEGA_BRIDGES, MIRROR_CAUSEWAY, KIYOMIZU_STAGE_DECK, HIDDEN_WIND_DEW_SITES, queryElevatedSurface,
  queryMegaBridgeDeck, queryMirrorCausewayDeck, queryMirrorCausewayWater, RESONANCE_CHIME_RINGS,
} from '../game/v30Contracts'
export { queryElevatedCeiling, queryElevatedSurface } from '../game/v30Contracts'
export const LIMIT = WORLD_LIMIT
export const FOG_LINE = FOG_LINE_V3
export const CLOUD_LINE = CLOUD_LINE_V3
export const DECK = 1.32
export const islands = CONTINENTS_V3
export type Island = keyof typeof islands
export const islandIds = CONTINENT_IDS
export const distance = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.z - b.z)
export const clamp = (n: number, low: number, high: number) => Math.max(low, Math.min(high, n))
export const mix = (a: number, b: number, t: number) => a + (b - a) * t
export function smooth(a: number, b: number, n: number) {
  const t = clamp((n - a) / (b - a), 0, 1)
  return t * t * (3 - 2 * t)
}

// Signed metres inland. The two long tidal inlets open all the way out to sea.
// The same contour drives the land, the minimap and the RG sea depth field.
export function shore(id: Island, x: number, z: number) {
  const site = islands[id], dx = x - site.x, dz = z - site.z
  const radius = Math.sqrt(dx * dx + dz * dz)
  const ripple = Math.sin(x * .024 + z * .012) + .6 * Math.cos(z * .046 - x * .009)
  let d = site.radius - radius - site.radius * .026 * (1 + ripple * .59)
  if (id === 'spring' && x > -684) d = Math.min(d, Math.max(452 - z, -640 - x))
  if (id === 'main') {
    const inlet = Math.abs(x + 26 - .18 * (z - 554)) - 37 - .055 * (z - 554)
    d = Math.min(d, Math.max(554 - z, inlet), Math.max(688 - z, Math.abs(x + 240) - 20 - .18 * (z - 688)))
  }
  return d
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

function path(knots: Knot[], stride = 4) {
  const result = [position(knots[0])]
  for (let i = 1; i < knots.length; i++) {
    const a = position(knots[i - 1]), b = position(knots[i])
    const count = Math.ceil(distance(a, b) / stride)
    for (let k = 1; k <= count; k++) result.push(interpolate(a, b, k / count))
  }
  return result
}

export const steps = path([[-730,420,4.2],[-698,420,4.2]], .5)
export const trail = path([[-26,550,DECK],[-40,545,DECK],[-60,530,3],[29,480,10],[98,476,31],
  [173,358,61],[227,310,78],[240,280,85],[132,226,111],[-56,258,140],[-60,420,168]])
const toriiRoute = Array.from({ length: 36 }, (_, i) => {
  const u = i / 35, wave = u * Math.PI * 3
  return { x: 970 + 232 * u, z: 420 - 152 * u + 17 * Math.sin(wave), y: 118 + 120 * u,
    yaw: Math.atan2(232, -152 + 51 * Math.PI * Math.cos(wave)), scale: .98 + .08 * Math.cos(wave) }
})
export const islandPaths = [
  path([[-622,444,DECK],[-649,440,6],[-784,438,10],[-871,492,32],[-968,523,59],[-1037,471,112],[-1120,420,188]]),
  [...path([[687,757,DECK],[735,621,19],[669,406,32],[821,379,66],[899,394,89],[966,401,118]]), ...toriiRoute],
]
export const roads = {
  main: trail, spring: islandPaths[0], autumn: islandPaths[1],
  winter: path([[-60,-332,5.2],[-35,-443,23],[-52,-570,52],[-49,-664,52],[-90,-766,104],
    [-116,-886,152],[-203,-990,198],[-271,-1138,263],[-148,-1258,309],[-40,-1272,360]]),
  reef: path([[-60,1202,.07],[-74,1260,16],[-107,1331,46],[-60,1360,64]]),
  east: path([[1160,-432,DECK],[1120,-503,17],[1145,-655,58],[1180,-680,96]]),
}
export const prayerPath = path([[-988,531,59],[-980,517,59],[-967,515,59]])
export const anglingPath = path([[1518,396,27],[1603,400,4],[1626,400,1.6]])
export const fishingPlatform = { x: 1635, z: 400, y: 1.6, halfLength: 9, halfWidth: 1.8 }
export function onFishingPlatform(x: number, z: number, extra = 0) {
  const p = fishingPlatform
  return Math.abs(x - p.x) <= p.halfLength + extra && Math.abs(z - p.z) <= p.halfWidth + extra
}
export const reefRadius = 89
const reefStart = -.32, reefSweep = 2.58
function reefLevel(t: number) {
  return 24 + (52 - 24) * clamp(t, 0, 1)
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
  if (Math.abs(z - islands.reef.z) > 91 || Math.abs(x - islands.reef.x) > 91) return
  const { t, r, y } = reefSurvey(x, z)
  if (t >= -.025 && t <= 1.025 && Math.abs(r - reefRadius) <= 1.35) return y
}

export const stairsSegments: Position[][] = [steps, prayerPath]
const stairJoints = new Set(stairsSegments.flat())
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
// Both indices lie in [-300,300] throughout the playable square.
export const roadCellKey = (east: number, south: number) => ((east + 512) << 10) | (south + 512)
interface Segment extends Position { dx: number; dz: number; dy: number; lengthSq: number; stairs: boolean }
const buckets = new Map<number, Segment[]>()
const shoulder = 20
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

// [east, south, elevation, half width, half depth] in metres.
export const terraces = {
  post: [-26,540,DECK,16,10], inn: [-48,540,DECK,8,10], fishery: [-6,540,DECK,8,10],
  court: [-77,538,2,12,9], tea: [173,358,61,11,8], lookout: [240,280,85,9,6],
  mill: [678,391,32,7,5], pool: [697,406,30.9,6,5], cave: [-240,680,2,9,6],
  summit: [-60,420,168,10,10], bath: [-968,523,59,12,10], ryokan: [-799,419,10,7,6],
  sakura: [-1120,420,188,11,9], shrine: [1210,270,238,13,9], glass: [709,400,32,8,5],
  bambooBridge: [690,406,32,8,4], mapleBridge: [-40,-615,53,10,4],
  westPass: [-184,257,107,5,4], cedar: [-122,249,124,6,5], fogPass: [-56,258,140,6,6],
  northPass: [29,233,129,7,5], eastPass: [132,226,111,5,4], clouds: [-102,343,148,6,5],
  saddle: [-82,386,159,5,6], ridge: [-60,407,166,5,4], teaBend: [152,368,57,5,5],
  sourceBank: [-1228,317,113,4,4], windmill: [1180,-680,96,11,9], sand: [1145,-655,58,8,6],
  footbath: [-784,428,10,8,6], prayer: [-982,518,59,8,7], gallery: [709,411,32,8,5],
  picnic: [673,411,32,6,5], monkeyRest: [-123,-880,152,4,4], shrineKeeper: [1196,275,238,4,4],
  snow: [-40,-1272,360,10,10], onsen: [-116,-886,152,17,13],
  millLoft: [-960,540,59,9,8], mist: [-1240,320,113,8,8], ice: [125,-1020,180,8,7],
  cascade: [995,515,52,10,9], stageBank: [966,428,118,9,15],
} as const
export interface CliffLedge extends Position { yaw: number; climbHeight: number; label: string }

export const cliffLedges: CliffLedge[] = [
  { label: '青苔紫藤壁', x: -671, z: 420, y: 4.6, yaw: Math.PI / 2, climbHeight: 4.4 },
  { label: '望岳樱台', x: -639, z: 420, y: 9, yaw: Math.PI / 2, climbHeight: 27 },
]
export const waysideSpouts = [[170,354,61],[682,389,32],[-974,521,59],[-49,-604,52]]
  .map(([x,z,y]) => ({ x,z,y,yaw: .7 }))
export const hikerCamps = [[169,363,61],[-184,257,107],[-122,249,124],[-102,343,148]]
  .map(([x,z,y]) => ({ x,z,y,yaw: 1 }))
export const onsenSource = { x: -116, z: -886, y: 152, yaw: .6 }
type Pad = readonly [x: number, z: number, height: number, halfX: number, halfZ: number]
export const teaField = { center: 183, north: 368, rows: 9, spacing: 3, drop: .75, halfWidth: 17 }
export const bridges = [
  { x: 690, z: 406, span: 10, y: 32, halfWidth: 1, lowRail: true },
  { x: -40, z: -615, span: 16, y: 53, halfWidth: 1.45, lowRail: true },
]
export const bridgeRise = (offset: number, span: number) => .95 * (1 - (offset * 2 / span) ** 2)
export const lookout = { x: 240, z: 280, y: 85, width: 9, depth: 5 }
export const waterfallTiers = [0,1,2].map(i => ({
  lip: { x: 995, z: 482 + 12*i, y: 88 - i*12 },
  foot: { x: 995, z: 487 + 12*i, y: 76 - i*12 },
  pool: { x: 995, z: 490 + 12*i, y: 76 - i*12 },
}))
const [millX, millZ, millY] = terraces.mill
export const waterwheel = { x: millX, z: millZ + 3.22, y: millY + 2.6, radius: 3.1, waterY: millY - .3 }
export const millFeeder = path([[689,380,43],[685,394,38],[678,394,32]])
// The flume continues west of the wheel. Its sheltered end is where
// the little leaf boat docks, beyond the sweep of the paddles.
export const aqueductPath = path([[675.1,394,31.7],[678,394,31.7],[690,395,31.6],[690,406,30.9],[697,406,30.9]])
export const springSource = { x: -1240, z: 304, y: 126, grottoYaw: 0, radius: 4.2 }
export const mapleSpring = { x: 995, z: 479, y: 88, grottoYaw: 0, radius: 3.6 }
export const mapleCreek: Position[] = [mapleSpring, ...waterfallTiers.flatMap(t => [t.lip,t.foot,t.pool])]
export const estuaryTiers = [
  { lip: position([-1240,310,126]), foot: position([-1240,316,113]), pool: position([-1240,318,113]) },
  { lip: position([125,-1028,197]), foot: position([125,-1023,180]), pool: position([125,-1020,180]) },
]
export const bambooCreek: Position[] = [springSource, ...Object.values(estuaryTiers[0])]
export const westEstuary = path([[-689,392,1.85],[-689,420,1.85],[-689,447,1.85]])
export const hotCreek = path([[-40,-669,52.16],[-40,-562,52.16]])
const [koiX, koiZ, koiY, koiWidth, koiDepth] = terraces.pool
// Match the radii of the eight horizontal water meshes, including their shallows.
export const inlandPools = [
  {x:-112,z:-886,y:152.16,rx:7,rz:5},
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
export const docks = ([
  ['spring',-622,444], ['main',-26,550], ['autumn',687,757], ['winter',70,-360],
  ['reef',-60,1506], ['east',1160,-432],
] as const).map(([id,x,start]) => ({
  id, x: Number(x), start: Number(start), end: start + 36, direction: 1 as number,
  bell: { x: x - 1.55, z: start + 25, y: DECK }, berth: { x: x + 4.15, z: start + 32 },
}))
export type Dock = typeof docks[number]
export const fishingBerths = docks.map(d => ({x:d.x - 8,z:d.end - 6,y:0,yaw:.26}))
export const seaGate = MIRROR_CAUSEWAY.torii
export const gatePillars = [-1,1].map(side => ({ x: seaGate.x + side*seaGate.pillarHalfSpan, z: seaGate.z, radius: seaGate.pillarRadius }))
export const seaArch = { x: -240, z: 711, clearance: 9 }
// The one-way upper landing used by PlayerPhysics. A two-coordinate floor
// query must still see open water for a boat or a low glide through the arch.
const crownY = 13.21
export const arch = seaArch
export const seaArchPillars = [-1, 1].map(side => ({ x: seaArch.x + side * 7, z: seaArch.z, radius: 2.4 }))
export function onPier(dock: Dock, x: number, z: number, extra = 0) {
  return Math.abs(x - dock.x) <= 2 + extra && (z - dock.start) * dock.direction >= -extra &&
    (z - dock.end) * dock.direction <= extra
}
// The frozen bypass starts its circular flare at 14 m but the arc only
// reaches 12.8 m. Keep the straight stones under those two short joins.
export function mirrorStone(x: number, z: number) {
  const deck = queryMirrorCausewayDeck(x, z)
  if (deck !== undefined) return deck
  const c = MIRROR_CAUSEWAY
  if (Math.abs(x - c.x) <= c.halfWidth && z >= c.zStart && z <= c.zEnd &&
      Math.abs(z - c.torii.z) > c.torii.channelHalfWidthZ) return c.deckY
}
const stage = KIYOMIZU_STAGE_DECK
export const stageLanding = {
  x: stage.x + stage.halfWidthX + 5, y: stage.deckY, z: stage.z, halfWidth: 5, halfDepth: 2.25,
}
export const stagePosts = Array.from({ length: 48 }, (_, i) => ({
  x: stage.x - 14 + 4 * Math.floor(i / 6), z: stage.z - 10 + 4 * (i % 6),
}))
export const snowHouses = Array.from({ length: 8 }, (_, index) => {
  const side = index % 2 ? 1 : -1
  return { x: -40 + side * (16.4 + 1.2 * Math.sin(index * 2.1)), y: 52,
    z: -656 + 26 * Math.floor(index / 2) + side * 2, yaw: -side * Math.PI / 2,
    heightScale: .95 + .09 * Math.cos(index * 1.7) }
})
export const farmhouses = [
  [665,385,.15], [694,385,-.16], [714,386,-.33],
  [665,423,2.9], [686,424,3.22], [711,424,3.37],
].map(([x,z,yaw]) => ({x,y:32,z,yaw,scale:.8}))
export const secondWheel = {x:699, z:395, y:34.35, radius:2.79}
export const stageTea={x:935,y:stage.deckY,z:423.6,yaw:.37,scale:.8}
export const stageLanterns=[{x:926,y:stage.deckY,z:422},{x:928,y:stage.deckY,z:438.7}]
export const petalMills = [{x:-648,z:410},{x:-960,z:534}]
export const springCanal = { start:-752, end:-675, halfWidth:5.5, z:420, y:1.85, left:-698, right:-682 }
export const seaPasses = [
  {x:620,z:-380,yaw:Math.PI/2+.09}, {x:-341,z:998,yaw:.49}, {x:314,z:1153,yaw:2.32},
]
export const seaPassPillars = seaPasses.flatMap(pass=>[-1,1].map(side=>({
  x:pass.x+side*11*Math.cos(pass.yaw), z:pass.z-side*11*Math.sin(pass.yaw), radius:4.5,
})))
export const bridgePiers: (Point & {radius:number; y:number})[]=[]
for(const bridge of MEGA_BRIDGES){
  const length=distance(bridge.from,bridge.to), count=Math.ceil(length/2)
  const dx=(bridge.to.x-bridge.from.x)/length, dz=(bridge.to.z-bridge.from.z)/length
  for(let index=0;index<count;index+=8){
    const fraction=index/count
    if(Math.abs(fraction-.5)*length<=bridge.boatClearHalfSpan+2) continue
    for(const side of [-1,1]) bridgePiers.push({
      x:mix(bridge.from.x,bridge.to.x,fraction)+side*dz*(bridge.halfWidth-.12),
      z:mix(bridge.from.z,bridge.to.z,fraction)-side*dx*(bridge.halfWidth-.12),
      y:bridge.deckBaseY+4*bridge.archRise*fraction*(1-fraction),radius:.65,
    })
  }
}
export function bridgeDeck(x: number, z: number) {
  if(x>=springCanal.start && x<=springCanal.end && (Math.abs(z-420)<=2.2 || Math.abs(x+741)<=3 && z>=422 && z<=425)) {
    if(x<=springCanal.left) return 4.2
    if(x>=springCanal.right) return 4.6
  }
  if (Math.abs(x - stageLanding.x) <= stageLanding.halfWidth &&
      Math.abs(z - stageLanding.z) <= stageLanding.halfDepth) return stageLanding.y
  for (const b of bridges) {
    if (Math.abs(x - b.x) <= b.span / 2 && Math.abs(z - b.z) <= b.halfWidth) return b.y + bridgeRise(x - b.x, b.span)
  }
  return queryMegaBridgeDeck(x,z) ?? mirrorStone(x,z)
}
export const springStones = Array.from({length: 6}, (_,i) => ({ x: -695 + i*2.4, z: 421.5 + Math.sin(i*1.2), y: 2.12 + .12*Math.cos(i) }))
export const skiAxis = (z: number) => -84 - .45 * (z + 1044)
export const skiLength = 600
export const skiStartZ = -1044 - skiLength / Math.hypot(1,.45)
export const skiHeight = (z: number) => {
  const run = (z - skiStartZ) * Math.hypot(1,.45)
  // Ease the last six metres to a shallow positive lip. The controller
  // carries surf momentum while the uphill grade stays below eight percent.
  return 358 - run*.234 + .87*Math.max(0,(run-594)/6)**2
}
const pads: Pad[] = [...Object.values(terraces),
  ...docks.map(({x,start}): Pad => [x,start-3,DECK,10,4]),
  ...MEGA_BRIDGES.flatMap(b => [b.from,b.to].map(({x,z}): Pad => [x,z,b.deckBaseY,6,6])),
  [-60,1360,64,10,9],[-60,852,.07,7,5],[-60,1202,.07,7,5],[-1140,435,183,6,5],[-88,1410,43,6,5],
  [686,396,32,3,3],[1065,335,168,5,5],[-42,548,DECK,6,3],
  ...BACKCOUNTRY_NOTES.map(({x,z},i): Pad => [x,z,[185,170,24,98][i],3,3]),
]
const padCells = new Map<number, Pad[]>()
for (const p of pads) {
  const [x,z,,w,d] = p
  for(let i=cell(x-w-24); i<=cell(x+w+24); i++) for(let j=cell(z-d-24); j<=cell(z+d+24); j++) {
    const key = roadCellKey(i,j)
    if (!padCells.has(key)) padCells.set(key,[])
    padCells.get(key)!.push(p)
  }
}
function terraceHeight(x: number,z: number,y: number) {
  const local = padCells.get(roadCellKey(cell(x),cell(z)))
  if (!local) return y
  let dist = 24, level = y
  for(const [px,pz,h,w,d] of local) {
    const dx=Math.max(0,Math.abs(x-px)-w), dz=Math.max(0,Math.abs(z-pz)-d)
    const r=Math.sqrt(dx*dx+dz*dz)
    if(r < dist) { dist=r; level=h }
  }
  return mix(level,y,smooth(0,24,dist))
}
const deckMargin = (x: number,z: number) => Math.max(Math.abs(x-lookout.x)-4.5, Math.abs(z-lookout.z)-2.5)
const ridgeAxis = (z:number) => 831+13*Math.sin((z-390)*.041)
function gorgeHeight(x:number,z:number,original:number){
  const radius=Math.hypot(x-stage.x,z-stage.z)
  const opening=1-smooth(182,256,radius)
  const bank=smooth(954,966,x)*(1-smooth(436,454,z))
  const forest=50+6*Math.sin(.049*x+.012*z)+5*Math.cos(.063*z-.018*x)
  const ridge=(19+13*smooth(526,334,z))*(1-smooth(4,47,Math.abs(x-ridgeAxis(z))))
  const height=forest+ridge+32*(1-smooth(0,34,Math.hypot(x-995,z-479)))
  const approach=smooth(928,966,x)*(1-smooth(390,420,z))
  const lip=Math.max(bank,approach)
  const valley=mix(Math.min(91,height),mix(Math.min(original,118),original,smooth(966,978,x)),lip)
  // Opposite the 118 m stage the old 91 m cap hid even mature crowns
  // below the balustrade. Keep the northern trail saddle and ravine intact.
  const crest = (34 + 5*Math.cos(z*.125)) * smooth(414,429,z) * (1-smooth(466,511,z))
    * (1-smooth(7,62,Math.abs(x-ridgeAxis(z))))
  // Two wooded shoulders frame the gates, leaving the flight saddle at
  // z=407 and the village floor untouched. Retain a deep central ravine.
  const north = 53 * smooth(280,340,z) * (1-smooth(367,404,z)) * (1-smooth(24,106,Math.abs(x-846)))
  const south = 48 * (1-smooth(7,66,Math.abs(z-515))) * (1-smooth(11,96,Math.abs(x-857)))
  const spur = (67+4*Math.cos(.077*x)) * (1-smooth(4,92,Math.abs(z-557)))
    * (1-smooth(11,101,Math.abs(x-925))) * (1-smooth(963,986,x))
  return mix(original,Math.min(valley,92+smooth(940,966,x)*168)+crest+north+south+spur,opening)
}
export function gridStride(_id: Island) { return 8 }

// A stable analytic floor, independent of camera LOD. Never short-circuit at
// an AABB: another continent's shelf may occupy the same broad-phase cell.
export function uncutTerrain(x: number, z: number) {
  if (Math.abs(z-seaGate.z)<=seaGate.channelHalfWidthZ && Math.abs(x-seaGate.x)<14) return seaGate.channelDepthY
  let h=-24
  for(const id of islandIds) {
    const site=islands[id], dx=x-site.x, dz=z-site.z
    if(Math.abs(dx)>site.radius+80 || Math.abs(dz)>site.radius+80) continue
    const d=shore(id,x,z)
    if(d<0) { h=Math.max(h,d*.46); continue }
    const r=Math.sqrt(dx*dx+dz*dz)/site.radius
    const f=Math.max(0,1-r)
    const ridges=Math.sin(x*.032+Math.sin(z*.025))*Math.cos(z*.022)+.32*Math.sin((x-z)*.081)
    const high=site.peak*(f*(.76+.23*f)+.055*ridges*smooth(.02,.34,f))
    h=Math.max(h, Math.min(site.peak-.25, mix(d*.16, high, smooth(4,64,d))))
  }
  if(h>0) {
    const track=road(x,z)
    if(track.distance<20) h=mix(track.height,h,smooth(3,20,track.distance))
  }
  h=terraceHeight(x,z,h)
  for(const dock of docks) {
    const u=Math.abs(x-dock.x), v=z-dock.start
    if(u<26 && v>1 && v<85) h=mix(h,Math.min(h,DECK-.43*(v-1)),(1-smooth(11,26,u))*(1-smooth(48,85,v)))
  }
  // Carve the lighthouse path into the bluff. The inner shoulder supports
  // the braces while the outer rail overhangs the seaward face.
  if (Math.abs(x-islands.reef.x)<112 && Math.abs(z-islands.reef.z)<112) {
    const { r, t, y } = reefSurvey(x,z)
    const apron = smooth(-.08,0,t)*(1-smooth(1,1.09,t))*(1-smooth(3,18,Math.abs(r-reefRadius)))
    h=mix(h,y-.36-.44*Math.max(0,r-reefRadius),apron)
  }
  // Cut a navigable fairway under each structural span, with short abutments.
  for(const b of MEGA_BRIDGES) {
    const east=b.from.z===b.to.z
    const across=Math.abs(east?z-b.from.z:x-b.from.x)
    if(across>26) continue
    const inset=east?Math.min(x-b.from.x,b.to.x-x):Math.min(b.from.z-z,z-b.to.z)
    if(inset>=0) h=mix(h,mix(b.deckBaseY,-9,smooth(0,18,inset)),1-smooth(7,26,across))
  }
  if(Math.abs(x+60)<21 && z>=852 && z<=1202) {
    const t=smooth(0,5,Math.min(z-852,1202-z))
    h=mix(h,mix(.07,-3.4,t),1-smooth(6,21,Math.abs(x+60)))
  }
  if(x>-800 && x< -595 && z>381 && z<455) {
    const mask=smooth(-778,-756,x)*(1-smooth(-613,-595,x))*smooth(381,399,z)*(1-smooth(428,439,z))
    let lane=4.2+.4*smooth(-696,-682,x)+4.4*clamp(x+669,0,1)
    // A short landing catches a fast approach that leaves the flower
    // current early. The last ten metres are walkable up to the overlook.
    const ledge=18.7*smooth(-642,-637,x)+8.3*clamp((x+636)/10,0,1)
    lane+=mix(27*smooth(-637,-626,x),ledge,smooth(409,416,z))
    lane=mix(lane,1.64, smooth(-696,-695,x)*(1-smooth(-683,-682,x)))
    h=mask===1 ? lane : mix(h,lane,mask)
    if (Math.abs(x+689)<8) h=mix(h,1.64,(1-smooth(6,7,Math.abs(x+689)))*smooth(387,392,z)*(1-smooth(447,452,z)))
  }
  // A grassy saddle below each low approach keeps the bronze hoops
  // clear of the mountain and leaves enough room to glide out the far side.
  if (Math.abs(x + 395) < 84 && Math.abs(z - 425) < 45) {
    const r = Math.hypot((x + 395) / 84, (z - 425) / 45)
    h = mix(Math.min(h, 18 + .09 * (x + 395)), h, smooth(.42, 1, r))
  }
  if (Math.abs(x - 810) < 104 && Math.abs(z - 422) < 52) {
    const r = Math.hypot((x - 810) / 104, (z - 422) / 52)
    h = mix(Math.min(h, 80 + .105 * (x - 810)), h, smooth(.44, 1, r))
  }
  if(x>683 && x<1197 && z>173 && z<687) h=gorgeHeight(x,z,h)
  if(x>626 && x<753 && z>337 && z<469){
    const village=(1-smooth(34,63,Math.abs(x-689)))*(1-smooth(27,65,Math.abs(z-403)))
    h=mix(h,32,village)
    if(x>673 && x<707 && z>390 && z<411){
      const brook=Math.min(channel(x,z,aqueductPath).distance,Math.hypot(Math.max(690-x,0,x-702),z-395))
      h=mix(h,31.24-.7*smooth(395,406,z),1-smooth(1.35,2.55,brook))
    }
  }
  if(x>=springCanal.start-2 && x<=springCanal.end+2 && Math.abs(z-420)<7){
    const cut=smooth(springCanal.start-2,springCanal.start,x)*(1-smooth(springCanal.end,springCanal.end+2,x))
    h=mix(h,1.27+.09*Math.cos(x*.8+z),cut*(1-smooth(5,6,Math.abs(z-420))))
  }
  if(z>364 && z<536 && x> -165 && x<89){
    const slope=Math.max(0,529-z)
    const view=(1-smooth(58,127,Math.abs(x+38)))*smooth(364,420,z)*(1-smooth(520,536,z))
    const ridgeWidth=22*smooth(412,386,z)
    const shoulder=1-smooth(13,49,Math.hypot(Math.max(x+60,-60-ridgeWidth-x,0),Math.max(0,z-420)))
    const knoll=16*(1-smooth(1,7,Math.abs(x-1)))*(1-smooth(4,12,Math.abs(z-476)))
    const hill=2+.112*slope+.00091*slope*slope+1.35*Math.sin(x*.06+z*.15)+knoll
    h=mix(h,Math.min(h,hill),view*(1-shoulder))
  }
  if(x>0 && x<148 && Math.abs(z-480)<31) {
    const track=smooth(0,18,x)*(1-smooth(125,148,x))*(1-smooth(12,31,Math.abs(z-480)))
    h=mix(h,6+.308*(x-18),track)
  }
  if(z>=368 && z<396 && Math.abs(x-183)<24) {
    const row=(z-368)/3
    h=mix(h,61-.75*(Math.floor(row)+smooth(.77,1,row%1)),(1-smooth(17,24,Math.abs(x-183)))*(1-smooth(392,396,z)))
  }
  if(z> -699 && z< -532 && Math.abs(x+40)<61) {
    const gravel=.19*(1-smooth(1.5,4.5,Math.abs(z+615)))
    const street=52-(.42-gravel)*(1-smooth(3,4.5,Math.abs(x+40)))+
      (1-smooth(1.45,3.75,Math.abs(z+615)))*(1-smooth(8,12,Math.abs(x+40)))*smooth(3.5,7.8,Math.abs(x+40))
    h=mix(h,street,smooth(-699,-668,z)*(1-smooth(-562,-532,z))*(1-smooth(26,61,Math.abs(x+40))))
  }
  if(z>skiStartZ-55 && z< -1020) {
    const offset=Math.abs(x-skiAxis(z))/Math.hypot(1,.45)
    const bowl=skiHeight(Math.min(z,-1044))+.012*Math.min(34,offset)**2
    h=mix(h,Math.min(360,bowl),smooth(skiStartZ-55,skiStartZ,z)*(1-smooth(-1044,-1020,z))*(1-smooth(23,72,offset)))
  }
  if(Math.abs(x+40)<50 && Math.abs(z+1272)<50) h=mix(h,360,1-smooth(10,49,Math.hypot(x+40,z+1272)))
  // Open the valley under the approach to sky-1. Do not cut back into the ramp.
  if(z> -1044 && z< -780) {
    const cap=174+Math.max(0,Math.abs(x+116)-70)*.8
    const drop=smooth(-1044,-1022,z)
    const lip=218.47+.012*Math.min(62,Math.abs(x-skiAxis(z))/Math.hypot(1,.45))**2
    const limit=mix(lip,cap,drop)
    h=mix(h,Math.min(h,limit),1-smooth(-818,-780,z))
  }
  if(x>970 && x<1020 && z>466 && z<526) {
    const stream=channel(x,z,mapleCreek)
    h=mix(h,stream.level-.38,1-smooth(3,12,stream.distance))
  }
  if(Math.abs(x+112)<120 && Math.abs(z+886)<121){
    const radial=Math.hypot(x+112,(z+886)*1.08)
    const grade=152+Math.max(0,radial-18)*(.34+.095*Math.sin(.05*x+.023*z))
    h=mix(h,grade,1-smooth(49,117,radial))
  }
  for(const pool of inlandPools) {
    if(Math.abs(x-pool.x)>pool.rx+5 || Math.abs(z-pool.z)>pool.rz+5) continue
    const r=((x-pool.x)/pool.rx)**2+((z-pool.z)/pool.rz)**2
    const bed=pool.y-.32+(pool===inlandPools[0]?.68*smooth(.7,1.22,r):0)
    h=mix(h,bed,smooth(2,1,r))
  }
  return h
}
export const terrainHeight = uncutTerrain
// Terrace blending changes the final ridgeline near the shrine and stage.
// Seat both the gate roots and their paired colliders on that final surface.
export const toriiAvenue = toriiRoute.map(p => ({ ...p, y: terrainHeight(p.x, p.z) }))
export function gateFoot(gate: Position & {scale:number;yaw:number}, side:number) {
  return offset(gate,side*2.62*gate.scale,0,gate.yaw)
}
export const ridgeTorii=Array.from({length:27},(_,index)=>{
  const z=510-index*6.6,x=ridgeAxis(z)
  return {x,z,y:terrainHeight(x,z),yaw:Math.atan2(ridgeAxis(z+1)-ridgeAxis(z-1),2),scale:1.26+.7*smooth(415,429,z)*(1-smooth(450,475,z))}
}).filter(g=>{
  const slopeX=terrainHeight(g.x+.4,g.z)-terrainHeight(g.x-.4,g.z)
  const slopeZ=terrainHeight(g.x,g.z+.4)-terrainHeight(g.x,g.z-.4)
  if(1/Math.hypot(1,Math.hypot(slopeX,slopeZ)/.8)<.68) return false
  const leftY=terrainHeight(gateFoot(g,-1).x,gateFoot(g,-1).z)
  const rightY=terrainHeight(gateFoot(g,1).x,gateFoot(g,1).z)
  return Math.abs(leftY-rightY)<=2.15 && Math.min(leftY,rightY)>=g.y-2.4
})
const pagodaX=ridgeAxis(450)-10
export const ridgePagoda={x:pagodaX,y:terrainHeight(pagodaX,450),z:450}
export function terrainSlope(x: number, z: number) {
  return Math.hypot(terrainHeight(x + .4, z) - terrainHeight(x - .4, z),
    terrainHeight(x, z + .4) - terrainHeight(x, z - .4)) / .8
}
export function terrainNormalY(x: number, z: number) { return 1 / Math.hypot(1, terrainSlope(x, z)) }

const rim = Array.from({ length: 8 }, (_, i) => [Math.cos(i * Math.PI / 4), Math.sin(i * Math.PI / 4)])
export function validateGrounding(x: number, z: number, radius: number, maxDrop: number) {
  // A bench on a sky deck must sample the same layer as the seated player.
  const seat = benches.find(b => b.x === x && b.z === z)
  const support = deckMargin(x, z) <= 0 || (seat && seat.y === queryElevatedSurface(x, z)) ? ground : terrainHeight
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

export function creekFlowAt(x: number,z: number): { velocity?: Point; level?: number } | undefined {
  if(x>=springCanal.start && x<=springCanal.end && Math.abs(z-springCanal.z)<=springCanal.halfWidth)
    return {level:springCanal.y,velocity:{x:.56,z:0}}
  if(x>=690 && x<=702 && Math.abs(z-395)<1.7) return {level:31.6,velocity:{x:-.47,z:0}}
  if(Math.abs(x+40)<=3.3 && z>=-669 && z<=-562) return {level:52.16,velocity:{x:0,z:.48}}
  if(Math.abs(x+689)<=6.5 && z>=392 && z<=447) return {level:1.85,velocity:{x:0,z:.36}}
  for(const course of [mapleCreek,bambooCreek,aqueductPath]) {
    if(Math.abs(x-course[0].x)>27 || Math.abs(z-course[0].z)>42) continue
    const sample=channel(x,z,course)
    if(sample.distance<2.5) return {level:sample.level,velocity:{x:0,z:.56}}
  }
}
export function creekWaterAt(x:number,z:number) { return creekFlowAt(x,z)?.level }
export function waterSurfaceAt(x: number,z: number) {
  if (z >= MIRROR_CAUSEWAY.zStart && z <= MIRROR_CAUSEWAY.zEnd) {
    const film=queryMirrorCausewayWater(x,z)
    if(film!==undefined) return film
    if(mirrorStone(x,z)!==undefined) return MIRROR_CAUSEWAY.waterFilmY
  }
  for(const p of inlandPools) if(((x-p.x)/p.rx)**2+((z-p.z)/p.rz)**2<=1) return p.y
  return terrainHeight(x,z)<0 ? 0 : undefined
}
export function effectiveWaterAt(x:number,z:number) {
  const a=waterSurfaceAt(x,z), b=creekWaterAt(x,z)
  return a===undefined?b:b===undefined?a:Math.max(a,b)
}
function deckOrShelf(x:number,z:number,footY?:number):number|undefined {
  const span=bridgeDeck(x,z)
  if(span!==undefined && (footY===undefined || footY>=span-.85)) return span
  if(footY!==undefined && (span===undefined || footY<span-.95)) {
    for(const shelf of nookShelves) if(Math.abs(shelf.x-x)<1.9 && Math.abs(shelf.z-z)<1.65 && footY>=shelf.y-.55 && footY<shelf.y+4) return shelf.y
  }
}
export function ground(x: number,z: number,footY?:number):number {
  const span=deckOrShelf(x,z,footY)
  if(span!==undefined) return span
  const deck=queryElevatedSurface(x,z,footY)
  if(deck!==undefined) return deck
  if(docks.some(dock=>onPier(dock,x,z))) return DECK
  if(onFishingPlatform(x,z)) return fishingPlatform.y
  if(Math.abs(x+689)<8 && Math.abs(z-420)<5)
    for(const p of springStones) if(Math.hypot(x-p.x,z-p.z)<1) return p.y
  const timber=reefDeck(x,z)
  if(timber!==undefined && (footY===undefined || footY>timber-1.2)) return Math.max(timber,terrainHeight(x,z))
  return terrainHeight(x,z)
}
export const anchor = (x: number, z: number): Position => ({ x, z, y: ground(x, z) })
const atPad = (key: keyof typeof terraces) => anchor(terraces[key][0], terraces[key][1])
export const buildings = {
  post: atPad('post'), inn: atPad('inn'), fishery: atPad('fishery'), court: atPad('court'),
  tea: atPad('tea'), mill: atPad('mill'), cave: atPad('cave'), bath: atPad('bath'),
  ryokan: atPad('ryokan'), shrine: atPad('shrine'), glass: atPad('glass'),
  tower: anchor(-20,120), gate: anchor(-20,154), lighthouse: atReef(),
}
function atReef() { return anchor(islands.reef.x,islands.reef.z) }
export const summits = { main: atPad('summit'), spring: atPad('sakura'), autumn: buildings.shrine,
  winter: atPad('snow'), reef: buildings.lighthouse, east: atPad('windmill') }
export const spawnYaw: number = SPAWN_V3.yaw
export const spawn: Position & { yaw:number } = SPAWN_V3
export const songbo = { ...anchor(-741,423), yaw: -1.57 }
export const homewardRings: Position[] = path([[-40,441,363],[-260,669,252],[-467,624,144],[-552,552,74],[-622,499,18]],500)
export const flightHill = { ...anchor(121,476), yaw: -Math.PI/2 }
export const sunflowerMeadow = { ...anchor(69,480), halfWidth: 49, halfDepth: 10 }
export const meadowClimbAnchor = anchor(81,487)
export const tutorial = { spawn, songbo, berth: docks[0].berth, flag: flightHill, meadow: sunflowerMeadow, steps }

// The dialogue system and the scenery generator must use exactly the same sites.
export const neighbors = {
  松伯: songbo, 小浪: anchor(buildings.court.x - 4, buildings.court.z), 波波: anchor(-9,545),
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
export const originalEasel = anchor(243,279)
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


export const breakwater = anchor(-38,550)
// A shelf is solid only on descent from above. A walker in the gorge or a
// swimmer beneath a rafter must never be pulled up to an overhead pickup.
export const nookShelves = HIDDEN_WIND_DEW_SITES.flatMap(s => {
  const {x,z,id} = s
  const y = id==='fruit-2' ? 2.4 : id==='fruit-6' ? DECK : id==='fruit-8' ? ground(x,z)+1.2 : id==='fruit-17' ? 52.22
    : s.nookKind==='stage_rafter' || (s.season==='sky' && s.yOffset-ground(x,z)>2)
      ? (s.absoluteY ? 0 : ground(x,z)) + s.yOffset - 1 : undefined
  return y===undefined?[]:[{id,x,y,z}]
})
export function walkingSurface(x: number, z: number, footY?: number) {
  const span=deckOrShelf(x,z,footY)
  if(span!==undefined) return span
  const elevated=queryElevatedSurface(x,z,footY)
  if(elevated!==undefined) return elevated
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
  return Math.max(ground(x, z, footY), stoneSurface(x, z))
}

interface Contact { nx: number; nz: number }
export interface StoneMesh {
  low: number; high: number
  column(x: number, z: number, level?: number): { top: number; normalY: number; inside: boolean } | undefined
  contact(x: number, z: number, low: number, high: number, radius: number): Contact | undefined
}
// Half-extents include the hiker. Rocks use these only for broad phase.
interface Obstacle extends Point {
  lowRail?: boolean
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
  if (intersects(b, spawn, 125, 0)) return false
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
export function safeFooting(x: number, y: number, z: number, checkOccupancy = true) {
  if (checkOccupancy && activeFirstBuds && atTeaRest({ x, y, z })) return false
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
  if (Math.max(Math.abs(x), Math.abs(z)) > LIMIT - 3) return false
  const dx = Math.sin(yaw), dz = -Math.cos(yaw)
  function hullDistance(p: Point) {
    const t = clamp((p.x - x) * dx + (p.z - z) * dz, -2.15, 2.15)
    return Math.hypot(p.x - x - dx * t, p.z - z - dz * t)
  }
  if (marinePillars.some(p => Math.abs(p.x-x)<p.radius+3.31 && Math.abs(p.z-z)<p.radius+3.31 && hullDistance(p)<p.radius+1.15) || fishingHulls.some(b => {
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
    const span=queryMegaBridgeDeck(px,pz)
    if(span!==undefined && span<9.5) return false
    if(mirrorStone(px,pz)!==undefined && Math.abs(pz-seaGate.z)>seaGate.channelHalfWidthZ) return false
    if (onFishingPlatform(px, pz, 1.22) || docks.some(dock => onPier(dock, px, pz, 1.22)) || terrainHeight(px, pz) > -.8) return false
  }
  return true
}


export const board = anchor(-33,547)
export const trialSigns = { regatta: anchor(-618,444), skyglide: anchor(-31,133) }
export const easels = [
  { name:'汐见夏港',...anchor(-21,548) }, {name:'紫阳花崖',...originalEasel},
  { name:'合掌水车',...anchor(670.6,397.6) }, {name:'吉野千樱',...anchor(-1116,426)},
  { name:'岚山红叶',...anchor(1202,277) }, {name:'云顶神乐台',...anchor(-27,126)},
  { name:'白鸥灯台',...anchor(-54,1365) }, {name:'鸣砂风车',...anchor(1173,-674)},
  { name:'银山雪灯',...anchor(-50,-598) },
]
export const lotusPads = LOTUS_BOUNCE_SITES.map(site => ({ ...site, ...anchor(site.x, site.z) }))

export type WindDewId = `fruit-${1|2|3|4|5|6|7|8|9|10|11|12|13|14|15|16|17|18|19|20|21|22|23|24}`
function isWindDewId(id: string): id is WindDewId {
  return /^fruit-([1-9]|1[0-9]|2[0-4])$/.test(id)
}
export const worldFruitSites = HIDDEN_WIND_DEW_SITES.map(s => {
  if (!isWindDewId(s.id)) throw new RangeError('Unknown wind dew ' + s.id)
  const shelf = nookShelves.find(p=>p.id===s.id)
  const base = s.nookKind==='bridge_arch' && shelf ? shelf.y : ground(s.x,s.z)
  return { ...s, id: s.id, y: s.absoluteY ? s.yOffset : base + s.yOffset }
})
export const sunbeams = [anchor(-125,250),anchor(30,234),anchor(-102,341),anchor(-64,406)]
export const lanterns=Array.from({length:18},(_,i)=>anchor(-40+(i%2?6:-6),-661+12*Math.floor(i/2)))
export const sources = [
  { ...buildings.bath, radius: 3.5, height: 4 }, { ...onsenSource,radius:14,height:6 },
  ...lanterns.map(point => ({ ...point, radius: 5, height: 4 })),
  ...sunbeams.map(point => ({ ...point, radius: 3.3, height: 25 })),
]
export function inWarmth(player: Position) {
  if(Math.abs(player.x+40)<=24 && player.z>=-669 && player.z<=-562 && Math.abs(player.y-52)<6) return true
  return sources.some(source => {
    const altitude = player.y - source.y
    const slant = source.height > 4 ? altitude * .23 : 0
    return altitude >= -1.5 && altitude <= source.height && Math.hypot(player.x - source.x - slant, player.z - source.z) <= source.radius
  })
}
export const starSprings = SKY_ISLANDS_V3.slice(0,-1).map((island,index)=>{
  const ring=RESONANCE_CHIME_RINGS.filter(site=>site.corridor==='sky_sanctuary')[index]
  const reach=distance(island,ring), fraction=(island.radius-5)/reach
  return {x:mix(island.x,ring.x,fraction),y:island.deckY,z:mix(island.z,ring.z,fraction),
    id:'star-'+island.id, lift:ring.y-island.deckY+(reach-island.radius+5)*.16,ring}
})
export const flowers = [anchor(-648,420),anchor(170,362),anchor(684,402),anchor(-245,681),
  anchor(-184,256),anchor(-1115,421),anchor(912,430),anchor(-66,1361),anchor(1175,-683),
  anchor(-116,-879),anchor(-40,-619),anchor(-94,-1044)].map((point,i)=>({
  ...point, id: 'flower-'+(i+1), lift:[34,65,76,80,70,69,87,65,81,115,112,66][i],
})).concat(starSprings)
export const winds = [
  { ...anchor(241,284), to: islands.autumn }, { ...anchor(680,410), to: islands.spring },
  { ...anchor(-974,526), to: islands.main }, { ...anchor(1185,-680), to: lookout },
].map((point,i)=>({...point,id:'chime-'+(i+1)}))
export const windSites = [...flowers,...winds]
export const benches = [
  { ...anchor(-48,547), yaw: Math.PI, name: '防波堤' },
  { ...anchor(168,358), yaw: Math.PI / 2, name: '野点伞' },
  { ...anchor(-971,521), yaw: Math.PI / 2, name: '樱见足汤' },
  { ...anchor(-15,133), yaw: Math.PI, name: '云上木台' },
  { ...anchor(-125,247), yaw: 0, name: '杉木岭' },
  { ...anchor(32,232), yaw: Math.PI / 2, name: '雾海见晴台' },
  { ...anchor(-105,345), yaw: Math.PI, name: '木漏日' },
  { ...anchor(1147,-652), yaw: -Math.PI / 2, name: '鸣砂浅湾' },
  { ...anchor(-981,522), yaw: 0, name: '竹影小径' },
]
export const waystones = [
  { ...anchor(-983,515), text: '竹影扫石阶，昨夜落花还在睡。借道，轻些呀。' },
  { ...anchor(-980,515), text: '蝉刚收了声，地藏的红围嘴里，又落一声蝉。' },
  { ...anchor(-977,515), text: '一片小小的樱花瓣，坐着溪水，先我到了海边。' },
  { ...anchor(176,354), text: '沿石垣往西走，过紫阳花坡再折向东，就能到见晴台。' },
  { ...anchor(-181,255), text: '雾里跟着石灯笼走。金色的木漏日能晒干翅尖的露水。' },
  ...BACKCOUNTRY_NOTES.map(n => ({ ...anchor(n.x,n.z), text: n.text })),
  { ...anchor(-635,-1227), text: '雪岬的风把脚印抹平了。往东南望，半山还有一尊系红巾的地藏。' },
  { ...anchor(-375,-1049), text: '顺着雪脊往东走，听见水声就往南拐。猿吉在热溪边等着呢。' },
  { ...anchor(-921,9), text: '北花岬的樱瓣都往南飞。跟它们越过山腰，能听到春汤的竹筒敲石头。' },
  { ...anchor(-1013,229), text: '风把落花送到南面的竹林。去樱见足汤歇歇脚，再往东找紫藤长桥。' },
  { ...anchor(1281,761), text: '红叶岬上，连地藏的围巾也指着西北。顺风上坡，还有一处歇脚的石座。' },
  { ...anchor(1185,541), text: '循北风来的方向翻过山脊，听见晚钟，就快到神社了。' },
]
export const trailMarkers = [buildings.post, buildings.tea, lookout, buildings.mill, buildings.cave,
  sunbeams[1], buildings.tower, buildings.bath, buildings.glass, buildings.court]
export const signs = [
  { ...board, name: '汐见港', views: [0, 9, 1, 3, 7, 8, 4, 6], text: '从汐见夏港向西，过紫藤跨海长桥，松伯就在彼岸吉野春洲的樱渠栈桥等你。本洲红旗处是试飞草坡。' },
  { ...anchor(-733,416),name:'春渠栈桥',views:[7,0],text:'过断桥，看纸雀去往哪棵樱树。' },
  { ...anchor(-48,-609),name:'银山汤街',views:[5,6],text:'沿热溪往北，雪猴在谷底的温泉等你。' },
  { ...anchor(915,400),name:'舞台下的深涧',views:[8,6],text:'向上看，梁下藏着什么？' },
  { ...anchor(714,410),name:'红叶峡',views:[8,6],text:'循朱门登山，过清水舞台听晚钟。' },
]
export function region(point: Position) {
  const sky=SKY_ISLANDS_V3.find(s=>distance(s,point)<=s.radius+4 && point.y>=s.deckY-2)
  if(sky) return {island:'四时风神之庭',area:sky.name}
  const {x,z,y}=point
  if (mirrorStone(x,z)!==undefined || Math.hypot(x-seaGate.x,z-seaGate.z)<14)
    return {island:'潮音镜海',area:'千寻镜海漫道'}
  if (queryMegaBridgeDeck(x,z)!==undefined) {
    const bridge = MEGA_BRIDGES.find(b => x>=b.from.x-b.halfWidth && x<=b.to.x+b.halfWidth &&
      z>=b.to.z-b.halfWidth && z<=b.from.z+b.halfWidth)
    if (bridge) return {island:'潮音镜海',area:bridge.name}
  }
  const id=docks.find(d=>onPier(d,x,z,6))?.id ?? islandAt(x,z)
  if(!id) return {island:'潮音镜海',area:'青岚海峡'}
  const area = id==='winter' ? y>320?'雪冠峰':z< -946?'藏王树冰坡':z< -765?'地狱谷秘汤':'银山汤街'
    : id==='autumn' ? y>210?'金银杏古钟峰':x<770?'白川水车乡':y<100?'红叶深涧':'清水悬空台'
    : id==='spring' ? x> -769?'樱渠栈桥':y>150?'吉野千本樱':'浮花风车谷'
    : id==='main' ? z>510?'潮音大港町':x>140?'石垣千叠茶坡':'向日葵迎风坡' : islands[id].name
  return { island:islands[id].name,area }
}
export const windmill=anchor(1180,-680)
export const windmillStep = { offset: 2.61, depth: .94, width: 1.62, rise: .11 }
export const windmillRoof = (r: number) => windmill.y + 11.4 - Math.min(2.55, r) * 1.12
export const islandStops = {
  scope: anchor(-55,1354), bottle: anchor(-74,1260), bath: atPad('footbath'),
  ema: anchor(-1114,417), potato: atPad('picnic'), chimes: atPad('gallery'),
  organ: anchor(1143,-654), windsock: anchor(1149,-659),
}
export const watchHut = anchor(-60,1354)
// The outer lantern gallery follows the original stretched octagon used
// by the player and camera. The inner bell pavilion shares its open doors.
export const templeBays = [[-4.08,6.36],[4.08,6.36],[7.12,2.56],[7.12,-2.56],
  [4.08,-6.36],[-4.08,-6.36],[-7.12,-2.56],[-7.12,2.56]] as const
export const templeScale = .5
export const summitJizo = anchor(-14,142)
export const gullPerch = anchor(-67,1356)
export const sketchMat = anchor(1147,-655)
export const prayerLamps = [anchor(-985,517), anchor(-976,517)]
export const organPipes = Array.from({ length: 5 }, (_, i) => anchor(1142+.14*(i-2)**2,-655+(i-2)*1.42))
export const pavilionPosts = [
  { site: islandStops.bath, half: 2.6, depth: 1.9 },
  { site: watchHut, half: 2.3, depth: 1.55 },
  { site: islandStops.chimes, half: 4.1, depth: 1.3 },
]
function outerClearing(x: number, z: number) {
  if(x>645 && x<730 && z>370 && z<439 && farmhouses.some(house=>Math.abs(x-house.x)<7 && Math.abs(z-house.z)<7)) return true
  if (x>=-760 && x<=-600 && (Math.abs(z-420)<4.6 || Math.abs(x+689)<8 ||
    Math.hypot(x+648,z-410)<6 || Math.abs(x+622)<6 && z>420 && z<444)) return true
  if (Math.abs(x - islands.reef.x) < 96 && Math.abs(z - islands.reef.z) < 96) {
    const { t, r } = reefSurvey(x, z)
    if (Math.abs(r-reefRadius) < 4 && t >= -.04 && t <= 1.04) return true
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

export const harbors=docks.map(d=>({rack:{...anchor(d.x+7,d.start-2),yaw:.15,scale:.83},
  drift:anchor(d.x-7,d.start),direction:d.direction}))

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
solid(ridgePagoda, 28, 4.48, 4.48)
for (const house of snowHouses) solid(house, 14*house.heightScale, 7.4, 4.56,house.yaw)
for (const house of farmhouses) solid(house, 13*house.scale, 5.6*house.scale, 5.4*house.scale,house.yaw)
for (const mill of petalMills) solid(anchor(mill.x,mill.z), 15, 4.44)
fixture(volume(secondWheel,secondWheel.y-secondWheel.radius,secondWheel.y+secondWheel.radius,secondWheel.radius,.64))
const marinePillars = [...gatePillars,...seaArchPillars,...bridgePiers,...seaPassPillars]
for(const pier of bridgePiers) fixture(volume(pier,-Infinity,pier.y-.36,pier.radius+.24))
for(const pier of seaPassPillars) fixture(volume(pier,-Infinity,10,pier.radius))
for(const bridge of MEGA_BRIDGES){
  const length=distance(bridge.from,bridge.to), segments=Math.ceil(length/2)
  const yaw=Math.atan2(bridge.to.x-bridge.from.x,bridge.to.z-bridge.from.z)
  for(let index=0;index<segments;index++){
    const fraction=(index+.5)/segments
    const deck=bridge.deckBaseY+4*bridge.archRise*fraction*(1-fraction)
    for(const side of [-1,1]){
      const rail=offset({...bridge.from,y:deck},side*(bridge.halfWidth-.12),fraction*length,yaw)
      fixture({ ...volume(rail,deck-.68,deck+1.25,.35,length/(2*segments)+.1,yaw), lowRail:true })
    }
  }
}
for (const p of stagePosts) fixture(volume(p, terrainHeight(p.x,p.z) - .5, stage.undersideY, .65, .65))
for (const p of gatePillars) fixture(volume(p,-Infinity,seaGate.clearHeight,p.radius+.26))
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
  fixture({ ...volume(offset(lookout, x, z), lookout.y - .2, lookout.y + 1.06, w, d), lowRail:true })
}
for (const bridge of bridges) for (const side of [-1, 1]) {
  const rail = volume(offset(bridge, 0, .958 * bridge.halfWidth * side), bridge.y - .44, bridge.y + .95 + 1.06, bridge.span / 2 + .31, .31)
  rail.lowRail = true
  rail.span = bridge.span
  fixture(rail)
}
for (const gate of [{ ...buildings.gate, yaw: 0, scale: 1.55 },
  ...toriiAvenue,...ridgeTorii]) {
  for (const side of [-1, 1]) {
    const p = gateFoot(gate,side)
    const foot = ridgeTorii.includes(gate) ? Math.min(p.y,terrainHeight(p.x,p.z)) : p.y
    solid({...p,y:foot}, 6.6 * gate.scale + p.y-foot, .46 * gate.scale + .26)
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
for (const x of [-1.71, 1.71]) for (const z of [-1.37, 1.37])
  solid(offset(buildings.shrine, x, z), 4.66, .53, .53)
for (const [x,z] of templeBays) {
  solid(offset(buildings.tower, x*templeScale, z*templeScale), 8.5*templeScale, .59*templeScale+.24)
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
parasol(stageTea,stageTea.scale,stageTea.yaw,fixtures)
for(const lamp of stageLanterns) solid(lamp,2,.6)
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

syncStoryFixtures(false,true,false)
for(const p of waystones) solid(p,1.48,.61)
export function reserved(point: Point, id: Island) {
  const { x, z } = point
  if (x >= -740 && x <= -662 && Math.abs(z - 420) < 13) return true
  if (id==='autumn' && distance(point,ridgePagoda)<8) return true
  if (id==='autumn' && z>=330 && z<=517 && Math.abs(x-ridgeAxis(z))<6.3) return true
  if (id==='autumn' && Math.abs(x-stage.x)<21 && Math.abs(z-stage.z)<15) return true
  if (id==='main' && Math.abs(z-480)<15 && x>0 && x<145) return true
  if (id === 'spring' && (distance(point, buildings.bath) <= 10.8 || distance(point, teaSeat) <= 10.8)) return true
  if (outerClearing(x, z) || (id === 'reef' && distance(point, buildings.lighthouse) <= 11.5)) return true
  if (road(x, z).distance < 3.2 || pads.some(([cx, cz, , w, d]) => Math.abs(x - cx) < w + .7 && Math.abs(z - cz) < d + .7)) return true
  // Leave room for low branches between the follow camera and hikers or climbers.
  if (hikerCamps.some(site => distance(site, point) < 7.4) || cliffLedges.some(site => distance(site, point) < 6.2)) return true
  return protectedProps.some(p=>distance(p,point)<3) || protectedSites.some(p=>distance(p,point)<6)
}
