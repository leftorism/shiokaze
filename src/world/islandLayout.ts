import { distance, islandAt, islands, road, scarps, terrainHeight, terraces, trailAngle, trailPoint } from './islandTerrain'
import type { Island, Point, Position } from './islandTerrain'

export const DECK = 1.32
export const docks = (['main', 'spring', 'autumn'] as const).map(id => {
  const { x, z, radius } = islands[id]
  const direction = id === 'main' ? 1 : -1
  const shoreZ = z + radius * direction
  let water = shoreZ, land = shoreZ - direction * 5
  for (let step = 0; step < 16; step++) {
    const midpoint = (water + land) / 2
    if (terrainHeight(x, midpoint) > DECK) land = midpoint
    else water = midpoint
  }
  const start = (land + water) / 2
  const end = shoreZ + direction * (id === 'main' ? 18 : 12)
  return {
    id, x, start, end, direction,
    bell: { x: x - 1.55, z: end - direction * 11, y: DECK },
    berth: { x: x + 4.15, z: end - direction * 5 },
  }
})
export type Dock = typeof docks[number]
export const fishingBerths = [-1, 1].map(side => ({
  x: docks[0].x + side * 12, y: 0, z: docks[0].start + (side < 0 ? 11 : 9), yaw: side * .22,
}))
export const lookout = { x: 53, z: -32, y: 56.35, width: 9, depth: 5 }
export const bridges = [{ x: -72, z: -26, span: 10, y: 30.22 }, { x: -151, z: 103.6, span: 8, y: 19.16 }]
export const bridgeRise = (offset: number, span: number) => .95 * (1 - (offset * 2 / span) ** 2)

export function onPier(dock: Dock, x: number, z: number, extra = 0) {
  return Math.abs(x - dock.x) <= 2 + extra && (z - dock.start) * dock.direction >= -extra && (z - dock.end) * dock.direction <= extra
}

export function bridgeDeck(x: number, z: number) {
  for (const bridge of bridges) {
    if (Math.abs(x - bridge.x) <= bridge.span / 2 && Math.abs(z - bridge.z) <= 1) return bridge.y + bridgeRise(x - bridge.x, bridge.span)
  }
}

export function ground(x: number, z: number) {
  for (const dock of docks) if (onPier(dock, x, z)) return DECK
  if (Math.abs(x - lookout.x) <= lookout.width / 2 && Math.abs(z - lookout.z) <= lookout.depth / 2) return lookout.y
  return bridgeDeck(x, z) ?? terrainHeight(x, z)
}

export const anchor = (x: number, z: number): Position => ({ x, z, y: ground(x, z) })
const atPad = (key: keyof typeof terraces) => anchor(terraces[key][0], terraces[key][1])
const beside = (fraction: number, offset: number) => {
  const { x, z } = trailPoint(fraction)
  return anchor(x + Math.sin(trailAngle(fraction)) * offset, z + Math.cos(trailAngle(fraction)) * offset)
}
export const buildings = {
  post: atPad('post'), inn: atPad('inn'), fishery: atPad('fishery'), court: atPad('court'),
  tea: atPad('tea'), mill: atPad('mill'), cave: atPad('cave'), bath: atPad('bath'),
  ryokan: atPad('ryokan'), shrine: atPad('shrine'), glass: atPad('glass'),
  tower: anchor(0, -34), gate: anchor(-5, -32), lighthouse: anchor(-18, 143),
}
export const seaGate = { x: 32, z: 82.5 }
export const arch = { x: -28, z: 77 }
export const board = anchor(-1.79, 70.65)
// The regatta prompt is on the walkable deck next to the moored buoy.
export const trialSigns = { regatta: anchor(1.65, 73.5), skyglide: anchor(-4.5, -23.5) }
export const breakwater = anchor(-8, 70.4)
export const easels = [
  { name: '汐见夏港', ...anchor(4.5, 68) }, { name: '紫阳花崖', ...anchor(49.35, -33.25) },
  { name: '竹林水车', ...anchor(-73, -23.25) }, { name: '樱见汤岛', ...anchor(-140, 104) },
  { name: '红叶岚岛', ...anchor(132, 113) }, { name: '云顶神乐台', ...anchor(4.5, -28) },
]
export const sunbeams = [beside(.642, 0), beside(.686, 0), anchor(-11.35, 1.7)]
export const lanterns = [.603, .662, .71, .771].map(fraction => beside(fraction, 1.7))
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

export const flowers = [anchor(-6, 64), anchor(71, -10), anchor(-77.6, -26.8), anchor(5, -118), beside(.525, 1.5),
  anchor(-135, 96), anchor(140, 106), anchor(-13, 140)].map((point, index) => ({
  ...point, id: `flower-${index + 1}`, lift: [24, 29, 38, 53, 49, 52, 53, 45][index],
}))
export const winds = [
  { ...anchor(56, -30.4), to: islands.autumn }, { ...anchor(-76, -23), to: islands.spring },
  { ...beside(.565, 1.4), to: buildings.tea },
].map((point, index) => ({ ...point, id: `chime-${index + 1}` }))
export const windSites = [...flowers, ...winds]
export const spawn = anchor(0, 86.6)
export const blockers = [
  { ...buildings.post, width: 8.2, depth: 5.4, height: 6 },
  ...[buildings.inn, buildings.fishery, buildings.mill, buildings.ryokan, buildings.glass].map(site => ({ ...site, width: 6.6, depth: 4.6, height: 5.5 })),
  { ...buildings.lighthouse, width: 3.6, depth: 3.6, height: 11 },
]
const tower = blockers[blockers.length - 1]
const dome = [[.542, 11.3], [.607, 11.278], [.843, 11.095], [1.065, 10.877], [1.227, 10.628],
  [1.312, 10.352], [1.539, 10.245], [1.553, 10.171]]

function towerLevel(x: number, z: number) {
  const east = x - tower.x, south = z - tower.z
  const segment = Math.PI / 16
  const angle = Math.atan2(south, east) / segment
  const radius = Math.hypot(east, south) * Math.cos((angle - Math.floor(angle) - .5) * segment) / Math.cos(segment / 2)
  if (radius <= dome[0][0]) return tower.y + dome[0][1]
  for (let index = 1; index < dome.length; index++) {
    const [outer, low] = dome[index]
    if (radius > outer) continue
    const [inner, high] = dome[index - 1]
    return tower.y + high + (low - high) * (radius - inner) / (outer - inner)
  }
  return tower.y + 8.404
}

function roofLevel(site: typeof blockers[number], x: number, z: number) {
  if (site === tower) return towerLevel(x, z)
  const eaves = site === blockers[0] ? 4.9 : 4.1
  return site.y + eaves + (site.depth + 1.7) * .26 - Math.abs(z - site.z) * .52 + .27
}
const bathSteps = [0, 1, 2].map(index => {
  const yaw = .083 - .064 * index
  return { east: .024 * index, south: 1.644 + .293 * index, cos: Math.cos(yaw), sin: Math.sin(yaw),
    half: (1.132 + .177 * index) / 2, rise: .114 * (3 - index) }
})

export function walkingSurface(x: number, z: number) {
  for (const site of blockers) {
    if (site === tower) {
      if (Math.hypot(x - site.x, z - site.z) <= 1.84) return towerLevel(x, z)
    } else if (Math.abs(x - site.x) <= site.width / 2 && Math.abs(z - site.z) <= site.depth / 2) return roofLevel(site, x, z)
  }
  const bath = buildings.bath, east = x - bath.x, south = z - bath.z
  if (Math.abs(east) <= 1.5 && Math.abs(south) < 2.5) {
    const radius = Math.hypot(east, south)
    if (radius < 1.315) return bath.y + .08
    if (radius <= 1.5) return bath.y + .47
    for (const step of bathSteps) {
      const dx = east - step.east, dz = south - step.south
      if (Math.abs(dx * step.cos - dz * step.sin) <= step.half && Math.abs(dx * step.sin + dz * step.cos) <= .207) return bath.y + step.rise
    }
  }
  if (distance({ x, z }, breakwater) < .91) return breakwater.y + 3.26
  return ground(x, z)
}
export function obstructed(x: number, y: number, z: number, from?: Point) {
  return blockers.some(site => {
    const margin = (px: number, pz: number) => site === tower ? Math.hypot(px - site.x, pz - site.z) - 1.8 :
      Math.max(Math.abs(px - site.x) - site.width / 2, Math.abs(pz - site.z) - site.depth / 2)
    const next = margin(x, z)
    if (next >= .24 || y >= roofLevel(site, x, z) - .11) return false
    if (!from) return true
    const previous = margin(from.x, from.z)
    return next < previous || (next === previous && distance(site, { x, z }) <= distance(site, from))
  })
}

export const benches = [
  { ...anchor(-11.2, 68.45), yaw: Math.PI, name: '防波堤' },
  { ...anchor(68.59, -6), yaw: Math.PI / 2, name: '野点伞' },
  { ...anchor(-153.99, 100), yaw: Math.PI / 2, name: '樱见足汤' },
  { ...anchor(-5.85, -27.9), yaw: Math.PI, name: '云上木台' },
]
export const waystones = scarps.map(({ foot }, i) => ({
  ...beside(foot - .03, 1.35),
  text: i ? '前面是杉并木高崖。带五六格风绒，或去金色日光里晒晒翅膀。' : '岩阶有点高，攒三四格风绒再来吧。也可以请旋风花捎一程。',
}))

export function region(point: Position) {
  const pier = docks.find(dock => onPier(dock, point.x, point.z, 5))
  const id = pier?.id ?? islandAt(point.x, point.z)
  if (!id) return { island: '汐风内海', area: '青岚海峡' }
  let area = { main: '汐见渔港', spring: '山樱露天汤', autumn: '枯山水古祠', reef: '白鸥灯台' }[id]
  if (id === 'main') {
    if (point.y >= 94) area = '天风神乐台'
    else if (point.y >= 64) area = '杉并木雾林'
    else if (point.z < -95) area = '幽泉秘湾'
    else if (distance(point, buildings.court) < 19) area = '夏滨球场'
    else if (point.x > 32 && point.z < 23) area = point.y > 35 ? '紫阳花崖' : '石垣茶畑'
    else if (point.x < -37 && point.z < 22) area = '竹溪水车'
    else if (point.y > 10) area = '风铃山道'
  }
  return { island: islands[id].name, area }
}

export function reserved(point: Point, id: Island) {
  if (id === 'autumn' && Math.abs(point.x - 150) < 8 && Math.abs(point.z - 94) < 7) return true
  if (road(point.x, point.z).distance < 3.2 || (id === 'main' && point.z > 50 && Math.abs(point.x) < 24)) return true
  if (Math.abs(point.x - lookout.x) < 7.5 && Math.abs(point.z - lookout.z) < 5) return true
  if (Object.values(terraces).some(([cx, cz, , width, depth]) => Math.abs(point.x - cx) < width + .7 && Math.abs(point.z - cz) < depth + .7)) return true
  return [...benches, ...waystones, ...easels, ...windSites, ...sunbeams, ...lanterns, ...docks.map(dock => ({ x: dock.x, z: dock.start }))].some(site => distance(site, point) < 3)
}

export const trailMarkers = [buildings.post, buildings.tea, lookout, buildings.mill, buildings.cave, sunbeams[1], buildings.tower, buildings.bath, buildings.glass, buildings.court]
export const signs = [
  { ...board, name: '汐见港', views: [0, 9, 1, 3, 7, 8, 4, 6], text: '先往青瓦屋檐下找松伯吧。往西听拍子声，往东追向日葵，都是好去处。' },
  { ...beside(.505, 1.65), name: '风铃坂岔口', views: [1, 2, 3, 5], text: '往东，红伞下留了一壶茶；往西，顺着水声就能找到转个不停的老水车。' },
  { ...beside(.59, -1.65), name: '杉并木入口', views: [5, 6, 4], text: '灯笼亮的地方，露水就会干。飞进金色的木漏日里，连翅尖也会暖起来哦。' },
  { ...anchor(-137.6, docks[1].start), name: '樱见汤岛栈桥', views: [7, 0, 6], text: '过了栈桥往西南看，白烟里是云婆婆的桧木汤。沿着樱花小径，还有一方画架。' },
  { ...anchor(137.4, docks[2].start), name: '红叶岚岛栈桥', views: [8, 0, 6], text: '向东绕到海湾，把闪亮的小碎片捎给璃音。往南上坡，听古祠的钟声。' },
]
