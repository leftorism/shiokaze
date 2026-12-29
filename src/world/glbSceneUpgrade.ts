import * as THREE from 'three'
import { gouache } from '../render/pixelRenderer'
import { houseModels } from '../render/models'
import { seaBreeze } from './breeze'
import { sampleEcology, type EcologySample } from './ecologyField'
import { camp, cedarPerch, clearForExpansion, wildlifeSpeed, type WildlifePlayer } from './expansionScene'
import { daylight } from './daylightMoods'
import * as archipelago from './archipelagoV2'
import * as islandLayout from './islandLayout'
import { distance, islandIds, islands, shore, steps, teaField, terrainHeight, validateGrounding, sunflowerMeadow, waterwheel, seaArch, terraces, road, roads } from './islandTerrain'
import type { Island, Point, Position } from './islandTerrain'
import { batch, box, group, seeded } from './model'
import { pierPiling, registerRockInstance, rockTint } from './propBuilders'

export const glbLibraries = ['architecture', 'flora', 'props', 'wildlife'] as const
export type GLBLibrary = typeof glbLibraries[number]
type Root = THREE.Object3D | { scene: THREE.Object3D }
type Spawn<Library extends GLBLibrary> = (library: Library, nodeName: string) => THREE.Object3D
type Kit<Library extends GLBLibrary> = Root | Readonly<Record<Library, Root>> | Spawn<Library>
export type GLBSceneKits = Readonly<Record<GLBLibrary, Root>> | Spawn<GLBLibrary>
type Layout = Pick<typeof islandLayout, 'buildings' | 'blockers' | 'walkingSurface' | 'bridges' | 'benches' | 'ground'>
const turn = Math.PI * 2

function joint(root: THREE.Object3D, name: string) {
  const node = root.getObjectByName(name)
  if (!node) throw new Error(`Missing GLB node: ${root.name}/${name}`)
  return node
}

function library<Library extends GLBLibrary>(key: Library, kit: Kit<Library>) {
  if (typeof kit === 'function') return (name: string) => kit(key, name).removeFromParent()
  const source = kit instanceof THREE.Object3D || 'scene' in kit ? kit : kit[key]
  const root = source instanceof THREE.Object3D ? source : source.scene
  return (name: string) => joint(root, name).clone()
}

function place(parent: THREE.Object3D, root: THREE.Object3D, site: Position, yaw = 0) {
  root.position.copy(site)
  root.rotation.y = yaw
  parent.add(root)
  return root
}

function meshOf(root: THREE.Object3D, name: string) {
  const mesh = joint(root, name)
  if (!(mesh instanceof THREE.Mesh) || Array.isArray(mesh.material)) throw new Error(`Expected one mesh: ${name}`)
  return mesh as THREE.Mesh<THREE.BufferGeometry, THREE.Material>
}

// The exporter duplicates vertices at UV and normal seams. Weld exact
// positions for connectivity only, retaining every original attribute index.
function connectedParts(geometry: THREE.BufferGeometry) {
  const p = geometry.getAttribute('position'), index = geometry.index!
  const parent = new Uint32Array(p.count), seams = new Map<string, number>()
  for (let i = 0; i < p.count; i++) {
    const key = `${p.getX(i)},${p.getY(i)},${p.getZ(i)}`
    if (!seams.has(key)) seams.set(key, i)
    parent[i] = seams.get(key)!
  }
  function root(i: number) {
    while (parent[i] !== i) i = parent[i] = parent[parent[i]]
    return i
  }
  for (let i = 0; i < index.count; i += 3) {
    const first = root(index.getX(i))
    parent[root(index.getX(i + 1))] = first
    parent[root(index.getX(i + 2))] = first
  }
  const parts = new Map<number, { vertices: number[], bounds: THREE.Box3 }>()
  const point = new THREE.Vector3()
  for (let i = 0; i < p.count; i++) {
    const id = root(i)
    if (!parts.has(id)) parts.set(id, { vertices: [], bounds: new THREE.Box3() })
    const part = parts.get(id)!
    part.vertices.push(i)
    part.bounds.expandByPoint(point.fromBufferAttribute(p, i))
  }
  return [...parts.values()]
}

const houses = { ...houseModels, lighthouse: 'Lighthouse' } as const

// Project the actual hip tiles and both ryokan tiers into a local XZ grid.
// Store barycentric coefficients once so physics needs no per-frame raycasts.
function roofSampler(g: THREE.BufferGeometry) {
  const p = g.getAttribute('position'), index = g.index
  const cells = new Map<number, number[][]>()
  const cell = (x: number) => Math.floor(x * 4)
  const vertex = (i: number) => index ? index.getX(i) : i
  for (let i = 0; i < (index?.count ?? p.count); i += 3) {
    const a = vertex(i), b = vertex(i + 1), c = vertex(i + 2)
    const y = p.getY(a), by = p.getY(b), cy = p.getY(c)
    if (Math.max(y, by, cy) < 4) continue
    const x = p.getX(a), z = p.getZ(a)
    const u = p.getX(b) - x, v = p.getZ(b) - z, r = p.getX(c) - x, t = p.getZ(c) - z
    const det = u * t - r * v
    if (Math.abs(det) < 1e-10) continue
    const triangle = [x, y, z, t / det, -r / det, -v / det, u / det, by - y, cy - y]
    for (let j = cell(x + Math.min(0, u, r)); j <= cell(x + Math.max(0, u, r)); j++) {
      for (let k = cell(z + Math.min(0, v, t)); k <= cell(z + Math.max(0, v, t)); k++) {
        const key = j * 128 + k
        if (!cells.has(key)) cells.set(key, [])
        cells.get(key)!.push(triangle)
      }
    }
  }
  return (x: number, z: number) => {
    let top = -Infinity
    for (const a of cells.get(cell(x) * 128 + cell(z)) ?? []) {
      const dx = x - a[0], dz = z - a[2]
      const u = dx * a[3] + dz * a[4], v = dx * a[5] + dz * a[6]
      if (u >= -1e-7 && v >= -1e-7 && u + v <= 1.0000001)
        top = Math.max(top, a[1] + u * a[7] + v * a[8])
    }
    return top
  }
}

function fitRoof(root: THREE.Object3D, site: Position, layout: Layout) {
  const footprint = layout.blockers.find(block => block.x === site.x && block.z === site.z)
  if (!footprint) throw new Error(`Missing collision footprint: ${root.name}`)
  const ridge = layout.walkingSurface(site.x, site.z) - site.y
  const mesh = meshOf(root, `${root.name}_Pigment`)
  if (root.name === 'PostOffice' || root.name === 'OnsenRyokan') {
    islandLayout.registerRoof(footprint, roofSampler(mesh.geometry))
    return
  }
  const geometry = mesh.geometry.clone()
  geometry.computeBoundingBox()
  const finialHeight = geometry.boundingBox!.max.y - ridge
  const vertices = geometry.getAttribute('position')
  for (let index = 0; index < vertices.count; index++) {
    const overhang = Math.abs(vertices.getX(index)) - footprint.width / 2
    const height = vertices.getY(index)
    const end = THREE.MathUtils.smoothstep(overhang, 0, .5)
    const trim = end * Math.max(0, height - ridge + 1) * finialHeight / (1 + finialHeight)
    if (height > ridge - 1) vertices.setY(index, Math.min(height - trim, ridge))
  }
  geometry.computeVertexNormals()
  geometry.computeBoundingBox()
  geometry.computeBoundingSphere()
  mesh.geometry = geometry
}

export function placeGLBArchitecture(scene: THREE.Object3D, kits: Kit<'architecture'>, layout: Layout = islandLayout) {
  const spawn = library('architecture', kits)
  const { buildings } = layout
  const structures = (Object.keys(houses) as (keyof typeof houses)[]).map(key => {
    const root = spawn(houses[key])
    if (key !== 'lighthouse') fitRoof(root, buildings[key], layout)
    return place(scene, root, buildings[key], key === 'lighthouse' ? Math.PI : 0)
  })
  const bridges = layout.bridges.map(site => {
    const bridge = place(scene, spawn('TaikoBridge'), site)
    bridge.scale.x = site.span / 10
    return bridge
  })
  const benches = layout.benches.filter(site => validateGrounding(site.x, site.z, 1.05, .25).ok)
    .map(site => place(scene, spawn('ScenicBench'), site, Math.PI - site.yaw))
  const bath = place(scene, spawn('HinokiBath'), buildings.bath)
  const parasol = place(scene, spawn('NodateParasol'), buildings.tea, Math.PI / 2)
  const arch = place(scene, spawn('SeaArch'), { ...seaArch, y: 0 })
  const aqueduct = place(scene, spawn('MillAqueduct'), buildings.mill)
  const wheel = place(scene, spawn('Waterwheel'), waterwheel)
  const current = meshOf(aqueduct, 'MillCurrent')
  const weights = current.morphTargetInfluences!
  const flow = THREE.AnimationClip.findByName(aqueduct.animations, 'MillFlow')
  const mixer = new THREE.AnimationMixer(aqueduct)
  if (flow) mixer.clipAction(flow).play()
  const bankX = layout.bridges[0].x - 5.1, bankZ = layout.bridges[0].z - 3.2
  const shishi = place(scene, spawn('ShishiOdoshi'), { x: bankX, y: layout.ground(bankX, bankZ), z: bankZ })
  shishi.userData.noReflect = true
  const tube = joint(shishi, 'ShishiOdoshiPivot')
  function update(seconds: number) {
    // The upper chute spills west of the axle (local X = -2.17).
    // Positive rotation about +Z carries those overshot paddles down.
    wheel.rotation.z = seconds * .47
    if (flow) mixer.setTime(seconds % flow.duration)
    else {
      // Standalone GLTF scenes may be supplied without the animation library.
      const phase = (seconds * 2) % weights.length, a = Math.floor(phase)
      weights.fill(0)
      weights[a] = 1 - (phase - a)
      weights[(a + 1) % weights.length] = phase - a
    }
    const phase = seconds % 5.6
    const fill = THREE.MathUtils.smoothstep(phase, 0, 3.45)
    const tip = THREE.MathUtils.smoothstep(phase, 3.45, 4.55)
    const drop = THREE.MathUtils.smoothstep(phase, 4.72, 5.02)
    const impact = Math.max(0, phase - 5.02)
    tube.rotation.z = .07 * fill + .71 * tip - .78 * drop + .095 * Math.abs(Math.sin(impact * 19)) * Math.exp(-impact * 10)
  }
  return { structures, bridges, benches, bath, parasol, wheel, shishi, tube, aqueduct, current, arch, update }
}

const canopy = ['SummerCamphorA', 'SummerCamphorB', 'WeepingSakura', 'AutumnMaple', 'GoldenGinkgo', 'SugiCedar', 'BambooClump', 'CoastalPine'] as const
const groundCover = ['GrassTuftSoft', 'CloverPatch', 'MeadowGrass', 'DuneGrass', 'WatersideReeds', 'SusukiPlume'] as const
const floraNames = [...canopy, 'LushShrub', 'TeaHedge', 'Sunflower', 'HydrangeaBush', 'MossRock', 'LayeredCliffRock',
  ...groundCover, 'FallenLeaves'] as const
type Flora = typeof floraNames[number]
const blades = new Set<string>(groundCover)
const carpet = new Set<string>([...groundCover, 'FallenLeaves'])
const tall = new Set<string>(canopy)
const stone = (name: Flora) => name === 'MossRock' || name === 'LayeredCliffRock'

// Distant foliage uses a smaller index list over the same GLB attributes.
// Grid planes through the trunk axis keep opposite sides of a thin trunk
// separate. Never merge a buried tip with a wind-displaced vertex.
export function distantFlora(source: THREE.BufferGeometry, step: number) {
  const p = source.getAttribute('position'), uv = source.getAttribute('uv'), indices = source.index!
  const uv1 = source.getAttribute('uv1')
  const cells = new Map<string, number>(), remap = new Int32Array(p.count)
  for (let i = 0; i < p.count; i++) {
    // Card silhouettes live in TEXCOORD_1. Never use one as the
    // representative for a core vertex, even on a shared atlas tile.
    if (uv1 && uv1.getY(i) > .25) { remap[i] = -1; continue }
    const y = p.getY(i)
    const xCell = Math.floor(p.getX(i) / step), zCell = Math.floor(p.getZ(i) / step)
    // Retain the height profile of short grass as well as the two tree
    // wind bands, with a dedicated cell below the soil line.
    const yCell = y < 0 ? -1 : y <= .65 ? Math.floor(y / step) : 1 + Math.floor(.65 / step) + Math.floor((y - .65) / step)
    const tileBucket = uv ? Math.floor(uv.getX(i) / 32) : 0
    const key = `${xCell},${yCell},${zCell},${tileBucket}`
    if (!cells.has(key)) cells.set(key, i)
    remap[i] = cells.get(key)!
  }
  const reduced: number[] = [], faces = new Set<string>()
  for (let i = 0; i < indices.count; i += 3) {
    const a = remap[indices.getX(i)], b = remap[indices.getX(i + 1)], c = remap[indices.getX(i + 2)]
    if (a < 0 || b < 0 || c < 0 || a === b || b === c || c === a) continue
    const lo = Math.min(a, b, c), hi = Math.max(a, b, c)
    const face = `${lo},${a + b + c - lo - hi},${hi}`
    if (faces.has(face)) continue
    faces.add(face)
    reduced.push(a, b, c)
  }
  if (!reduced.length && !remap.includes(-1)) return source
  const lod = new THREE.BufferGeometry()
  for (const [key, attribute] of Object.entries(source.attributes)) lod.setAttribute(key, attribute)
  lod.setIndex(reduced)
  lod.boundingSphere = source.boundingSphere
  lod.boundingBox = source.boundingBox
  return lod
}

// Alternate static attributes can share the original GLB vertex/index buffers.
function geometryView(source: THREE.BufferGeometry) {
  const geometry = new THREE.BufferGeometry()
  for (const [key, attribute] of Object.entries(source.attributes)) geometry.setAttribute(key, attribute)
  geometry.setIndex(source.index)
  geometry.boundingBox = source.boundingBox
  geometry.boundingSphere = source.boundingSphere
  return geometry
}

function foliageView(source: THREE.BufferGeometry, ground?: THREE.InstancedBufferAttribute) {
  const geometry = geometryView(source)
  // Fallen petals have no buried stem. Keep their pale faces free of
  // the generic moss stain that floraRoot applies to woody bases.
  if (ground) geometry.setAttribute('instanceGround', ground)
  else geometry.deleteAttribute('floraRoot')
  return geometry
}

function foliageDetail(flora: THREE.InstancedMesh[]) {
  const cache = new Map<string, { far: THREE.BufferGeometry; horizon: THREE.BufferGeometry }>()
  const batches = flora.map(mesh => {
    const full = mesh.geometry, tree = tall.has(mesh.name), grass = carpet.has(mesh.name)
    const sunflower = mesh.name === 'Sunflower'
    if (!cache.has(mesh.name)) {
      // The revised short tuft carries detailed curved blades. Keep them
      // at arm's length and reduce to about 32 faces in the middle distance.
      const shrub = mesh.name === 'LushShrub' || mesh.name === 'HydrangeaBush' || mesh.name === 'TeaHedge'
      const step = tree ? .72 : mesh.name === 'LayeredCliffRock' ? .36 : mesh.name === 'MossRock' ? .22 : shrub ? .26 :
        mesh.name === 'GrassTuftSoft' ? .09 : grass ? .075 : sunflower ? .115 : .2
      const far = distantFlora(full, step)
      const horizon = tree ? mesh.userData.reflectGeometry : sunflower ? distantFlora(full, .24) : far
      cache.set(mesh.name, { far, horizon })
    }
    const lod = cache.get(mesh.name)!
    const ground = full.getAttribute('instanceGround') as THREE.InstancedBufferAttribute | undefined
    const far = ground ? foliageView(lod.far, ground) : lod.far
    const horizon = ground || grass ? far : lod.horizon
    const rock = mesh.name === 'MossRock' || mesh.name === 'LayeredCliffRock'
    const canopy = tree || (full.hasAttribute('uv1') && !sunflower && !grass)
    const limit = rock ? 150 : canopy ? 130 : sunflower ? 18 : mesh.name === 'GrassTuftSoft' ? 14 : grass ? 32 : 42
    // A sparse 128 m grove can have a 110 m sphere. Test the actual
    // crowns inside it, so an empty corner cannot promote a whole forest.
    const matrix = new THREE.Matrix4()
    const footprints = rock || canopy ? Array.from({ length: mesh.count }, (_, i) => {
      mesh.getMatrixAt(i, matrix)
      return full.boundingSphere!.clone().applyMatrix4(matrix)
    }) : undefined
    const range = tree || mesh.name === 'LayeredCliffRock' ? Infinity : grass ? 62 : sunflower ? 165 : 175
    return { mesh, full, tree, sunflower, far, horizon, bounds: mesh.boundingSphere!, footprints, limit, range }
  })
  return (eye?: Point & { y?: number }) => {
    for (const { mesh, full, tree, sunflower, far, horizon, bounds, footprints, limit, range } of batches) {
      if (!eye) { mesh.visible = true; mesh.geometry = full; if (tree) mesh.layers.enable(2); continue }
      const d = Math.hypot(eye.x - bounds.center.x, (eye.y ?? bounds.center.y) - bounds.center.y, eye.z - bounds.center.z)
      const gap = d - bounds.radius
      if (tree) {
        if (gap <= 56) mesh.layers.enable(2)
        else mesh.layers.disable(2)
      }
      mesh.visible = gap <= range
      const view = sunflower ? d : gap
      if (view > (sunflower ? 42 : 185)) mesh.geometry = horizon
      else if (view > limit) mesh.geometry = far
      else if (footprints) {
        mesh.geometry = far
        for (const { center, radius } of footprints) {
          const dx = eye.x - center.x, dz = eye.z - center.z, dy = (eye.y ?? center.y) - center.y
          if (dx * dx + dy * dy + dz * dz <= (limit + radius) ** 2) { mesh.geometry = full; break }
        }
      } else mesh.geometry = full
    }
  }
}

function paintedLeaves(sway: number, swayStart: number, swayHeight: number, occluder = false, ground = false) {
  const paint = gouache(0xffffff, 'leaves', occluder, ground)
  const material = new THREE.ShaderMaterial({
    uniforms: { ...paint.uniforms, sway: { value: sway }, swayStart: { value: swayStart }, swayHeight: { value: swayHeight } },
    vertexShader: paint.vertexShader, fragmentShader: paint.fragmentShader,
    defines: paint.defines, vertexColors: true, side: THREE.DoubleSide,
  })
  Object.assign(material.defaultAttributeValues, paint.defaultAttributeValues)
  return material
}

const foliage = {
  tree: paintedLeaves(1, .65, 4.8, true), shrub: paintedLeaves(.14, .18, 1.05),
  flower: paintedLeaves(.34, .08, 1.05), plume: paintedLeaves(.34, .08, 1.05, false, true),
  grass: paintedLeaves(.22, .04, .42, false, true), litter: paintedLeaves(.02, 0, .06),
}

function foliageMaterial(name: Flora) {
  if (stone(name)) return gouache(0xffffff, 'painted')
  if (tall.has(name)) return foliage.tree
  if (name === 'FallenLeaves') return foliage.litter
  if (name === 'Sunflower') return foliage.flower
  if (name === 'GrassTuftSoft' || name === 'CloverPatch' || name === 'MeadowGrass') return foliage.grass
  return blades.has(name) ? foliage.plume : foliage.shrub
}

// Interference between smooth waves makes contiguous, roughly 18 m stands.
// The understory and the canopy use the same boundary, including at the coast.
export function ginkgoGrove(x: number, z: number) {
  return Math.sin(x * .17 + Math.cos(z * .091)) + .83 * Math.sin(z * .153 - x * .067) > .18
}

function forestWindow(x: number, z: number, y: number) {
  const density = Math.sin(x * .133 + Math.cos(z * .12)) + Math.cos(z * .16 - x * .052)
  return density < -.96 + 2.4 * archipelago.smooth(152, 175, y)
}

type Plant = (name: Flora, x: number, z: number, size: number, island: Island, yaw?: number,
  field?: EcologySample, tilt?: number) => boolean

// A lower pool can be the closest water body while a higher channel still
// reaches the same bank. Check every overlapping reach, including the feeder.
const channels = [archipelago.bambooCreek, archipelago.millFeeder, archipelago.aqueductPath,
  archipelago.westEstuary, archipelago.mapleCreek].map(course => {
  const xs = course.map(p => p.x), zs = course.map(p => p.z)
  return { course, left: Math.min(...xs) - 3.6, right: Math.max(...xs) + 3.6,
    north: Math.min(...zs) - 3.6, south: Math.max(...zs) + 3.6 }
})

function wetBank(x: number, z: number, y: number) {
  for (const pool of archipelago.inlandPools) {
    if (y > pool.y + .02) continue
    const dx = x - pool.x, dz = z - pool.z
    if (Math.abs(dx) > pool.rx + .5 || Math.abs(dz) > pool.rz + .5) continue
    // Conservative half-metre margin even along the ellipse diagonals.
    if ((dx / pool.rx) ** 2 + (dz / pool.rz) ** 2 <= (1 + .5 / Math.min(pool.rx, pool.rz)) ** 2) return true
  }
  for (const reach of channels) {
    if (x < reach.left || x > reach.right || z < reach.north || z > reach.south) continue
    const { distance, level } = archipelago.channel(x, z, reach.course)
    if (distance < 3.6 && y <= level + .02) return true
  }
  return false
}

function litterFitter(geometry: THREE.BufferGeometry) {
  const p = geometry.getAttribute('position')
  const leaves = connectedParts(geometry).map(({ vertices, bounds }) => ({
    vertices, centre: bounds.getCenter(new THREE.Vector3()).setY(0), sample: new THREE.Vector3(),
  }))
  const up = new THREE.Vector3(0, 1, 0), v = new THREE.Vector3(), mean = new THREE.Vector3()
  return (transform: THREE.Object3D, yaw: number) => {
    // Least squares y = ax + bz + c through the eight footprint samples.
    // Work relative to the instance origin to avoid subtracting large squares.
    const origin = transform.position
    mean.setScalar(0)
    for (const { centre, sample } of leaves) {
      sample.copy(centre).applyMatrix4(transform.matrix)
      sample.y = terrainHeight(sample.x, sample.z)
      mean.add(sample.sub(origin))
    }
    mean.divideScalar(leaves.length)
    let xx = 0, xz = 0, zz = 0, xy = 0, zy = 0
    for (const { sample } of leaves) {
      const { x, y, z } = sample.sub(mean)
      xx += x * x; xz += x * z; zz += z * z; xy += x * y; zy += z * y
    }
    const det = xx * zz - xz * xz
    if (det < 1e-10) return false
    const a = (xy * zz - zy * xz) / det, b = (zy * xx - xy * xz) / det
    const base = origin.y + mean.y - a * mean.x - b * mean.z
    if (Math.abs(base - origin.y) > .01) return false
    origin.y = base - .0035
    transform.quaternion.setFromUnitVectors(up, v.set(-a, 1, -b).normalize())
    transform.rotateY(yaw)
    transform.updateMatrix()
    // A single instance cannot bend across a ridge. Check each blade's
    // closest and highest point separately, allowing for Float32 rounding.
    for (const { vertices } of leaves) {
      let low = Infinity, high = -Infinity
      for (const i of vertices) {
        v.fromBufferAttribute(p, i).applyMatrix4(transform.matrix)
        const gap = v.y - terrainHeight(v.x, v.z)
        low = Math.min(low, gap)
        high = Math.max(high, gap)
      }
      if (low > .00798 || high < .00402) return false
    }
    return true
  }
}

function plantMeadows(scene: THREE.Object3D, plant: Plant, trees: (Point & { island: Island })[]) {
  const { buildings, blockers, breakwater, lanterns, signs, docks, benches, roads, bambooCreek, mapleCreek,
    westEstuary, inlandPools, hikerCamps, waysideSpouts, lookout } = archipelago
  // Keep the original budget for other ground cover independent of the
  // number of rejected leaf clusters on sharp ridges.
  const random = seeded(41682), target = 10000, autumnTarget = 2866
  const clearings = blockers.map(b => ({
    x: b.x, z: b.z, half: b.width / 2 + .95,
    back: b.depth / 2 + (b.x === buildings.lighthouse.x ? 1.6 : .95), front: b.depth / 2 + 1.6,
  }))
  clearings.push({ ...buildings.shrine, half: 6.2, back: 5.2, front: 5.2 },
    { ...lookout, half: lookout.width / 2 + .2, back: lookout.depth / 2 + .2, front: lookout.depth / 2 + .2 })
  const m = sunflowerMeadow
  let count = 0, autumnLeaves = 0
  function sprig(x: number, z: number, size: number, accent?: 'MossRock' | 'WatersideReeds' | 'HydrangeaBush' | 'FallenLeaves') {
    x = Math.fround(x); z = Math.fround(z)
    if ((count >= target && accent !== 'FallenLeaves') || terrainHeight(x, z) < .36) return false
    if (clearings.some(b => Math.abs(x - b.x) <= b.half && z >= b.z - b.back && z <= b.z + b.front)) return false
    if (docks.some(d => archipelago.onPier(d, x, z, .08)) || archipelago.bridgeDeck(x, z) !== undefined) return false
    const dx = x - m.x, dz = z - m.z
    if (Math.abs(dx) < m.halfWidth + 2 && Math.abs(dz - .61 * Math.sin(dx * .22)) < 1.25) return false
    const field = sampleEcology(x, z), id = field.island
    if (!id || field.elevation <= field.waterLevel || (accent === 'FallenLeaves' && id !== 'autumn')) return false
    const roll = random()
    let name: Flora
    if (accent) name = accent
    else if (id === 'reef' || field.biome === 'coastal_dune') name = 'DuneGrass'
    else if (id === 'autumn') name = roll < .52 ? 'FallenLeaves' : roll < .81 ? 'SusukiPlume' : 'GrassTuftSoft'
    else if (id === 'spring') name = roll < .56 ? 'FallenLeaves' : roll < .84 ? 'GrassTuftSoft' : 'CloverPatch'
    else if (field.biome === 'riparian_moss') name = roll < .62 ? 'WatersideReeds' : 'GrassTuftSoft'
    else if (field.elevation >= 122) name = roll < .69 ? 'SusukiPlume' : 'GrassTuftSoft'
    else name = roll < .72 ? 'GrassTuftSoft' : roll < .92 ? 'CloverPatch' : 'MeadowGrass'
    const yaw = name === 'DuneGrass' || name === 'SusukiPlume' ? -.49 + (random() - .5) * 1.16 : random() * turn
    if (!archipelago.clearOfProps(x, z)) return false
    if (!plant(name, x, z, size, id, yaw, field)) return false
    if (name === 'FallenLeaves' && id === 'autumn') autumnLeaves++
    else if (carpet.has(name)) count++
    return true
  }
  function tuft(x: number, z: number, n: number, radius: number, moss = false) {
    if (moss) sprig(x, z, .18 + .17 * random(), 'MossRock')
    for (let i = 0; i < n; i++) {
      const a = random() * turn, r = radius * Math.sqrt(random())
      sprig(x + r * Math.cos(a), z + r * Math.sin(a), .65 + .62 * random())
    }
  }
  // Sample the actual stone plinths. Leave the central approach to each door clear.
  for (const b of clearings) {
    const w = b.half + .24, back = b.back + .24, front = b.front + .24
    for (const side of [-1, 1]) {
      for (const end of [-back, front]) tuft(b.x + side * w, b.z + end, 7, .53, true)
      for (let x = -w + 1; x < w - .5; x += .82 + random()) {
        if (side < 0 || Math.abs(x) > 1.53) tuft(b.x + x, b.z + (side < 0 ? -back : front), 3, .34)
      }
      for (let z = -back + 1; z < front - .5; z += .82 + random()) tuft(b.x + side * w, b.z + z, 3, .32)
    }
  }
  for (const gate of scene.getObjectsByProperty('name', 'Torii')) {
    for (const side of [-1, 1]) {
      const foot = gate.localToWorld(new THREE.Vector3(side * 2.62, 0, 0))
      if (foot.y > 0) tuft(foot.x, foot.z, 10, .64, true)
    }
  }
  for (const side of [-1, 1]) {
    for (const p of [breakwater, ...lanterns]) tuft(p.x + side * .69, p.z, 6, .47, true)
    for (const p of signs) tuft(p.x + side * .76, p.z, 6, .34, true)
    for (const p of docks) tuft(p.x + side * 2.53, p.start - p.direction * .38, 14, .82, true)
    for (const b of benches) tuft(b.x + 1.32 * side * Math.cos(b.yaw), b.z + 1.32 * side * Math.sin(b.yaw), 8, .48, true)
  }
  for (const p of [camp, ...hikerCamps, ...waysideSpouts]) {
    for (let i = 0; i < 10; i++) {
      const a = i * 2.4, r = 1.35 + random() * 1.18
      tuft(p.x + r * Math.sin(a), p.z + r * Math.cos(a), 3, .43)
    }
  }
  // The rainy eastern face, with groups beside the climbing shelves and the lookout.
  const shrubs: Point[] = []
  const anchors = [archipelago.cliffLedges[1], lookout]
  for (let i = 0; i < 3500 && shrubs.length < 71; i++) {
    const site = anchors[i % 2]
    const cx = i < 48 ? site.x + random() * 18 - 9 : 52 + random() * 112
    const cz = i < 48 ? site.z + random() * 18 - 9 : -164 + random() * 118
    if (sampleEcology(cx, cz).hydrangeaSlope <= .32) continue
    for (let j = 0; j < 12 && shrubs.length < 71; j++) {
      const a = random() * turn, r = random() * 4.2, x = cx + r * Math.cos(a), z = cz + r * Math.sin(a)
      if (x < 52 || x > 164 || z < -164 || z > -46 || sampleEcology(x, z).hydrangeaSlope <= .32 ||
        road(x, z).distance < 2.55 || distance({ x, z }, anchors[0]) < 2.1 ||
        Math.abs(x - lookout.x) < lookout.width / 2 + 1 && Math.abs(z - lookout.z) < lookout.depth / 2 + 1 ||
        shrubs.some(p => distance(p, { x, z }) < 1.42)) continue
      if (!sprig(x, z, .69 + random() * .57, 'HydrangeaBush')) continue
      shrubs.push({ x, z })
      if (random() < .46) sprig(x + .91, z, .35 + random() * .32, 'MossRock')
      sprig(x - .84, z + .38, .62 + random() * .39, 'WatersideReeds')
    }
  }
  // Follow the actual switchbacks on both sides, including the shelf below
  // the cliff. Test distance against all bends, not just the sampled segment.
  const east = roads.main.filter(p => p.x >= 68 && p.z <= -62 && p.y >= 41 && p.y <= 56)
  for (let i = 0; i < 1800 && shrubs.length < 109; i++) {
    const j = 1 + Math.floor(random() * (east.length - 1)), a = east[j - 1], b = east[j]
    const offset = (shrubs.length % 2 ? 1 : -1) * (2.36 + 5.1 * random()) / distance(a, b)
    const x = b.x + (b.z - a.z) * offset, z = b.z - (b.x - a.x) * offset
    const gap = road(x, z).distance, y = terrainHeight(x, z)
    if (x < 68 || x > 158 || z < -158 || z > -62 || y < 34.14 || y > 58 || gap < 2.35 || gap > 7.5 ||
      sampleEcology(x, z).hydrangeaSlope <= .32 || distance({ x, z }, anchors[0]) < 2.1 ||
      shrubs.some(p => distance(p, { x, z }) < 1.42)) continue
    if (!sprig(x, z, .78 + .52 * random(), 'HydrangeaBush')) continue
    shrubs.push({ x, z })
    const r = .84 / distance(a, b)
    sprig(x + r * (b.x - a.x), z + r * (b.z - a.z), .58 + .33 * random(), 'WatersideReeds')
  }
  for (let i = 0; i < 48; i++) {
    const angle = i * 2.4, r = 7 + random() * 3
    const x = buildings.bath.x + r * Math.sin(angle), z = buildings.bath.z + r * Math.cos(angle)
    if (road(x, z).distance > 2.6) sprig(x, z, .68 + random() * .42, 'HydrangeaBush')
  }
  for (let i = 0; i < 148; i++) {
    const x = m.x + (random() * 2 - 1) * (m.halfWidth + 1.1)
    const z = m.z + (random() < .5 ? -1 : 1) * (m.halfDepth - 1.6 + 3.2 * random())
    tuft(x, z, 5, .88)
  }
  // Sample both banks including the plunge pools. The water check is per blade cluster.
  for (const p of inlandPools) for (let i = 0; i < 32; i++) {
    const a = i * 2.4, r = .4 + 2.4 * random()
    tuft(p.x + (p.rx + r) * Math.cos(a), p.z + (p.rz + r) * Math.sin(a), 4, .65)
  }
  for (const course of [bambooCreek, mapleCreek, westEstuary]) {
    for (let i = 1; i < course.length; i++) {
      const a = course[i - 1], b = course[i], span = distance(a, b)
      if (!span || a.y - b.y > span) continue
      for (let s = 0; s < span; s += 1.8) {
        const r = (random() < .5 ? 1 : -1) * (2.87 + 1.25 * random())
        const x = a.x + ((b.x - a.x) * s + (b.z - a.z) * r) / span
        const z = a.z + ((b.z - a.z) * s - (b.x - a.x) * r) / span
        if (terrainHeight(x, z) > b.y) tuft(x, z, 4, .62)
      }
    }
  }
  for (const tree of trees) {
    if (tree.island === 'main') continue
    const a = random() * turn
    tuft(tree.x + Math.cos(a) * 1.3, tree.z + Math.sin(a) * 1.3, 6, 1.2)
  }
  // Alternate little banks of flowers and moss at walking intervals, then
  // fill in shorter tufts. Look on the opposite side if a bend is too steep.
  for (const route of Object.values(roads)) {
    let gap = 16, side = 1
    for (let i = 1; i < route.length; i++) {
      const a = route[i - 1], b = route[i], span = distance(a, b)
      gap += span
      if (gap < 21 || !span) continue
      for (const sign of [side, -side]) {
        const x = b.x + sign * 2.54 * (b.z - a.z) / span, z = b.z - sign * 2.54 * (b.x - a.x) / span
        if (road(x, z).distance < 2.16 || Math.abs(terrainHeight(x, z) - b.y) > .42) continue
        const before = count
        tuft(x, z, 5, .46, true)
        if (count === before) continue
        gap = -random() * 6
        side = -sign
        break
      }
    }
  }
  // Alternate sunlit windows, ridge turf, coastal tussocks and shaded road verges.
  const paths = [roads.main, roads.spring, roads.main, roads.autumn, roads.main]
  for (let i = 0; i < 12000 && count < target; i++) {
    if (i % 3 === 0) {
      const id = i % 15 === 0 ? 'reef' : 'main', site = islands[id]
      const angle = random() * turn, r = random() * site.radius * 1.08
      const x = site.x + Math.cos(angle) * r, z = site.z + Math.sin(angle) * r
      const y = terrainHeight(x, z)
      if (y < .42 || y > 175 || road(x, z).distance < 3 || (id === 'main' && y < 122 && y > 4 && !forestWindow(x, z, y))) continue
      tuft(x, z, 15, 1.87)
      continue
    }
    const path = paths[i % paths.length]
    const index = Math.floor(random() * (path.length - 1))
    const a = path[index], b = path[index + 1]
    const angle = Math.atan2(b.x - a.x, b.z - a.z)
    const r = (random() < .5 ? 1 : -1) * (2.3 + 2.22 * random())
    const x = a.x + r * Math.cos(angle), z = a.z - r * Math.sin(angle)
    if (road(x, z).distance < 2.21 || Math.abs(terrainHeight(x, z) - a.y) > 1.5) continue
    tuft(x, z, 6 + Math.floor(random() * 5), .94)
  }
  // Scatter additional drifts below maple and ginkgo crowns, along the
  // island trail and on the open slope above the autumn landing.
  const grove = trees.filter(p => p.island === 'autumn')
  for (let i = 0; i < 16000 && autumnLeaves < autumnTarget; i++) {
    const sites = i % 3 ? grove : roads.autumn
    const shore = i % 9 === 0
    const centre = shore ? { x: 272, z: 108.5 } : sites[Math.floor(random() * sites.length)]
    const angle = random() * turn, radius = .55 + Math.sqrt(random()) * (shore ? 12 : 4.8)
    const x = centre.x + radius * Math.cos(angle), z = centre.z + radius * Math.sin(angle)
    if (road(x, z).distance < 1.35 || clearForExpansion({ x, z })) continue
    sprig(x, z, .72 + .55 * random(), 'FallenLeaves')
  }
  // Keep the paired sign stones and single chime accents on the verges.
  // Search outwards independently so a rejected site never reshuffles the grove.
  const verge = seeded(674)
  for (const site of [...signs, ...archipelago.winds]) {
    for (const side of ('views' in site ? [-1, 1] : [1])) {
      for (let i = 0; i < 64; i++) {
        const a = (verge() - .5) * Math.PI, r = 2.72 + i * .055
        const x = site.x + side * r * Math.cos(a), z = site.z + r * Math.sin(a)
        if (clearings.some(b => Math.abs(x - b.x) <= b.half && z >= b.z - b.back && z <= b.z + b.front) ||
          docks.some(d => archipelago.onPier(d, x, z, .55)) || archipelago.bridgeDeck(x, z) !== undefined ||
          !archipelago.clearForScatter(x, z) || archipelago.obstructed(x, terrainHeight(x, z), z)) continue
        const id = archipelago.islandAt(x, z)
        if (id && plant('MossRock', x, z, .18 + .14 * verge(), id, verge() * turn)) break
      }
    }
  }
}

function sunflowerField(plant: Plant) {
  const random = seeded(91023), m = sunflowerMeadow
  const grid = new Map<number, Point[]>()
  function clear(dx: number, dz: number, spacing: number) {
    const u = Math.floor(dx), v = Math.floor(dz)
    for (let i = u - 1; i <= u + 1; i++) for (let j = v - 1; j <= v + 1; j++) {
      const near = grid.get(i * 64 + j)
      if (near?.some(p => (p.x - dx) ** 2 + (p.z - dz) ** 2 < spacing ** 2)) return false
    }
    return true
  }
  function occupy(dx: number, dz: number) {
    const key = Math.floor(dx) * 64 + Math.floor(dz)
    if (!grid.has(key)) grid.set(key, [])
    grid.get(key)!.push({ x: dx, z: dz })
  }
  function bloom(dx: number, dz: number, leader: boolean) {
    const edge = Math.min(m.halfWidth - Math.abs(dx), m.halfDepth - Math.abs(dz))
    if (edge < 0 || Math.abs(dz - .61 * Math.sin(dx * .22)) < 1.19 ||
      (edge < 1.65 && random() > .37 + edge * .35) || !clear(dx, dz, .74)) return false
    const size = edge < 1.64 ? .58 + .18 * random() : leader ? 1.05 + .29 * random() : .82 + .2 * random()
    const yaw = -1.35 + (2 * random() - 1) * THREE.MathUtils.degToRad(38)
    if (!plant('Sunflower', m.x + dx, m.z + dz, size, 'main', yaw, undefined, (random() - .5) * .22)) return false
    occupy(dx, dz)
    return true
  }
  for (let i = 0; i < 850; i++) {
    const dx = (random() * 2 - 1) * m.halfWidth, dz = (random() * 2 - 1) * m.halfDepth
    if (!bloom(dx, dz, true)) continue
    const arc = random() * turn
    for (let j = 0; j < 5; j++) {
      const a = arc + 2.4 * j, r = .81 + random() * 1.04
      bloom(dx + Math.cos(a) * r, dz + Math.sin(a) * r, false)
    }
  }
  // Reuse the stem grid to fill only the spaces between flowers.
  let tufts = 0
  for (let i = 0; i < 1200 && tufts < 150; i++) {
    const dx = (random() * 2 - 1) * (m.halfWidth - .5), dz = (random() * 2 - 1) * (m.halfDepth - .5)
    if (Math.abs(dz - .61 * Math.sin(dx * .22)) < 1.25) continue
    if (!clear(dx, dz, .36) || !plant(random() < .7 ? 'GrassTuftSoft' : 'CloverPatch', m.x + dx, m.z + dz,
      .45 + .23 * random(), 'main', random() * turn)) continue
    occupy(dx, dz)
    tufts++
  }
}

// Slice each connected bark component separately so the eight canes and
// the pine's low forks do not turn into one oversized cylinder. Include
// intersections with the slice planes, even for long, unsplit trunk faces.
function trunkSections(g: THREE.BufferGeometry) {
  const p = g.attributes.position, uv = g.attributes.uv, index = g.index!
  const parts = connectedParts(g)
  const owner = new Int32Array(p.count)
  parts.forEach((part, i) => part.vertices.forEach(v => owner[v] = i))
  const sections = new Map<number, THREE.Vector3[]>()
  const a = new THREE.Vector3(), b = new THREE.Vector3()
  for (let i = 0; i < index.count; i++) {
    const u = index.getX(i), v = index.getX(i % 3 === 2 ? i - 2 : i + 1)
    if (Math.floor(uv.getX(u) / 32) !== 4) continue // bark atlas
    a.fromBufferAttribute(p, u)
    b.fromBufferAttribute(p, v)
    const low = Math.max(.08, Math.min(a.y, b.y)), high = Math.min(3.8, Math.max(a.y, b.y))
    if (high < low) continue
    for (let slice = Math.floor(low / .4); slice <= Math.floor(high / .4); slice++) {
      const key = owner[u] * 16 + slice
      if (!sections.has(key)) sections.set(key, [])
      const points = sections.get(key)!
      if (a.y === b.y) points.push(a.clone(), b.clone())
      else for (const y of [Math.max(low, slice * .4), Math.min(high, (slice + 1) * .4)])
        points.push(a.clone().lerp(b, (y - a.y) / (b.y - a.y)))
    }
  }
  return [...sections.values()].map(points => {
    const box = new THREE.Box3().setFromPoints(points), center = box.getCenter(new THREE.Vector3())
    const radius = Math.max(...points.map(p => distance(p, center)))
    return { center, radius, low: box.min.y, high: box.max.y }
  })
}

export function placeGLBInstancedFlora(scene: THREE.Object3D, floraRoot: Kit<'flora'>) {
  const spawn = library('flora', floraRoot)
  const prototypes = new Map(floraNames.map(name => [name, meshOf(spawn(name), name)]))
  const fitLitter = litterFitter(prototypes.get('FallenLeaves')!.geometry)
  const random = seeded(24196)
  const batches = new Map<string, { name: Flora, island: Island, transforms: THREE.Matrix4[], fields: EcologySample[] }>()
  const transform = new THREE.Object3D(), up = new THREE.Vector3(0, 1, 0), normal = new THREE.Vector3()
  const grove = new Map<number, Point[]>()
  // Use the actual root tips, including the outer canes of the bamboo clump.
  const tips = new Map(floraNames.map(name => {
    const p = prototypes.get(name)!.geometry.getAttribute('position')
    let low = 0
    for (let i = 0; i < p.count; i++) low = Math.min(low, p.getY(i))
    const points: THREE.Vector3[] = []
    for (let i = 0; i < p.count; i++) if (p.getY(i) <= low + .001) points.push(new THREE.Vector3().fromBufferAttribute(p, i))
    const radius = Math.max(...points.map(v => Math.hypot(v.x, v.z)))
    return [name, { points, radius }] as const
  }))
  const trunks = new Map<Flora, ReturnType<typeof trunkSections>>()
  const trees: archipelago.Trunk[] = []
  const world = new THREE.Matrix4()
  scene.updateWorldMatrix(true, false)
  const edges: (Point & { island: Island })[] = []
  const tip = new THREE.Vector3()
  function crowded(x: number, z: number) {
    const u = Math.floor(x / 4), v = Math.floor(z / 4)
    for (let i = u - 1; i <= u + 1; i++) for (let j = v - 1; j <= v + 1; j++) {
      const neighbors = grove.get(i * 512 + j)
      if (neighbors) for (const p of neighbors)
        if ((x - p.x) ** 2 + (z - p.z) ** 2 < 3.8 ** 2) return true
    }
    return false
  }
  function plant(name: Flora, x: number, z: number, size: number, island: Island, yaw = random() * turn,
    field?: EcologySample, tilt = 0) {
    x = Math.fround(x)
    z = Math.fround(z)
    // Reject all paths through plant(), including carpet infill and the long
    // overhanging blades of DuneGrass, before registering any rock collisions.
    const court = islandLayout.buildings.court
    if (Math.abs(x - court.x) < 8.3 && Math.abs(z - court.z) < 6.9) return false
    const tree = tall.has(name), rock = stone(name)
    const hut = archipelago.watchHut
    if (island === 'reef' && Math.abs(x - hut.x) < 3.7 && Math.abs(z - hut.z) < 2.95) return false
    if (name === 'Sunflower' && Math.abs(x - 68) < 1.05 && z < sunflowerMeadow.z) return false
    if ((rock || name === 'HydrangeaBush' || name === 'LushShrub') && !archipelago.clearForScatter(x, z)) return false
    // Keep tall grass below the close-up sight lines around the seated camper.
    if (carpet.has(name) && distance({ x, z }, archipelago.travelers.团子) < 2.2) return false
    const roots = tips.get(name)!
    const radius = tree ? Math.max(1.28, roots.radius * size * 1.15) : Math.max(.22, roots.radius * size)
    // Use the entire permitted ring relief. The transformed GLB root tips
    // below still decide whether a particular trunk can stand on this slope.
    let hillside = false
    if (name === 'HydrangeaBush') {
      field ??= sampleEcology(x, z)
      hillside = field.hydrangeaSlope > .24 ||
        (x >= 68 && x <= 158 && z >= -158 && z <= -62 && field.elevation >= 34 && field.elevation <= 58)
    }
    const drop = tree ? .55 : (hillside ? .62 : rock ? .52 : .34) * size
    const site = validateGrounding(x, z, radius, drop)
    if (!site.ok || (!carpet.has(name) && clearForExpansion({ x, z }))) return false
    if (!rock) {
      // Shared by sprig() and direct placements (including meadow infill).
      if (archipelago.waterSurfaceAt(x, z) !== undefined || wetBank(x, z, site.baseY)) return false
      field ??= sampleEcology(x, z)
      if (site.baseY <= field.waterLevel && (carpet.has(name) || field.creekDistance < 4)) return false
    }
    if (tree) {
      if (crowded(x, z) || !validateGrounding(x, z, .85, .55).ok || !validateGrounding(x, z, 1, .55).ok) return false
    }
    const sink = hillside ? .08 + .06 * site.drop / drop : 0
    transform.position.set(x, site.baseY - sink, z)
    transform.scale.setScalar(size)
    transform.rotation.set(0, yaw, tilt, 'YXZ')
    if (field && carpet.has(name)) {
      normal.copy(field.normal).lerp(up, name === 'FallenLeaves' ? 0 : .54).normalize()
      transform.quaternion.setFromUnitVectors(up, normal)
      transform.rotateY(yaw)
    }
    transform.updateMatrix()
    if (name === 'FallenLeaves' && (!fitLitter(transform, yaw) ||
      transform.position.y <= field!.waterLevel || wetBank(x, z, transform.position.y))) return false
    for (const p of roots.points) {
      tip.copy(p).applyMatrix4(transform.matrix)
      if (tip.y >= terrainHeight(tip.x, tip.z) - .008) return false
    }
    if (rock || tree || name === 'TeaHedge')
      world.fromArray(transform.matrix.elements.map(Math.fround)).premultiply(scene.matrixWorld)
    if (rock || name === 'TeaHedge') {
      if (!registerRockInstance(prototypes.get(name)!.geometry, world, !rock)) return false
      if (rock) field ??= sampleEcology(x, z)
    }
    if (tree) {
      const key = Math.floor(x / 4) * 512 + Math.floor(z / 4)
      if (!trunks.has(name)) trunks.set(name, trunkSections(prototypes.get(name)!.geometry))
      const sections = trunks.get(name)!.map(({ center, radius, low, high }) => {
        tip.copy(center).applyMatrix4(world)
        return { x: tip.x, z: tip.z, radius: radius * size, low: site.baseY + low * size, high: site.baseY + high * size }
      })
      const tree = { x, z, y: site.baseY, scale: size, name, sections }
      if (!archipelago.trunkFits(tree)) return false
      if (!grove.has(key)) grove.set(key, [])
      grove.get(key)!.push({ x, z })
      trees.push(tree)
      edges.push({ island, x, z })
    }
    const tile = name === 'Sunflower' ? 12 : carpet.has(name) ? 24 : tree ? 128 : 64
    // The camphor stands span several elevations from the port to the
    // cloud forest. Split their long north/south runs at the mid-tile.
    const depth = name.startsWith('SummerCamphor') ? tile / 2 : tile
    const key = `${island}:${name}:${tile}:${Math.floor(x / tile)}:${Math.floor(z / depth)}`
    if (!batches.has(key)) batches.set(key, { name, island, transforms: [], fields: [] })
    const batch = batches.get(key)!
    batch.transforms.push(transform.matrix.clone())
    if (field) batch.fields.push(field)
    return true
  }
  function clearForTrees(x: number, z: number, id: Island) {
    if (id === 'main' && (distance({ x, z }, islandLayout.buildings.court) < 15 ||
      (Math.abs(x - teaField.center) < teaField.halfWidth + 2 && z > teaField.north - 2 &&
        z < teaField.north + teaField.rows * teaField.spacing + 2))) return false
    return !islandLayout.reserved({ x, z }, id)
  }
  const approaches = [...archipelago.hikerCamps, ...archipelago.cliffLedges]
  const protectedCenters = [...Object.values(archipelago.residentSites), archipelago.braveMomo,
    ...Object.values(islandLayout.buildings), ...archipelago.hikerCamps]
  function forestSite(x: number, z: number, y: number, id: Island) {
    if (id === 'main' && forestWindow(x, z, y)) return false
    // Crown clearance for the orbit to the right of the hydrangea ascent.
    const ledge = archipelago.cliffLedges[1]
    if (Math.abs(x - ledge.x - 3) < 9 && Math.abs(z - ledge.z - 2) < 7) return false
    if (protectedCenters.some(p => (x - p.x) ** 2 + (z - p.z) ** 2 <= 7.4 ** 2)) return false
    // Keep the south-facing follow camera out of low branches too. The
    // player can be several metres south of the camp or the climbing wall.
    if (id === 'main' && approaches.some(p =>
      Math.abs(x - p.x) < 5.6 && z >= p.z && z - p.z < 12.5)) return false
    return clearForTrees(x, z, id)
  }
  function sapling(x: number, z: number, y: number, id: Island, scale = 1) {
    const depth = shore(id, x, z)
    if (depth < 5 || (depth < 9 && !archipelago.onRockyCape(id, x, z)) || !forestSite(x, z, y, id)) return false
    // Tuck small coastal groves behind the headlands, with open sand
    // between them. Let the inland forest fill in normally.
    if (id === 'spring' && depth < 13) {
      const a = Math.atan2(x - islands.spring.x, z - islands.spring.z)
      if (Math.sin(12 * a) + .46 * Math.sin(7 * a + .4) < -.12) return false
    }
    const field = sampleEcology(x, z), roll = random()
    let name: Flora, size: number
    if (id === 'east' || (id !== 'main' ? field.windExposure > .68 && roll < .12 : depth < 19 && roll < .76)) {
      const island = islands[id]
      return plant('CoastalPine', x, z, (.74 + random() * .43) * scale, id, Math.atan2(island.z - z, x - island.x), field)
    } else if (id === 'spring') {
      name = 'WeepingSakura'
      size = .74 + .44 * random() + y / 400
    } else if (id === 'autumn') {
      name = ginkgoGrove(x, z) ? 'GoldenGinkgo' : 'AutumnMaple'
      size = .79 + random() * .5
    } else if (roll < archipelago.smooth(92, 120, y)) {
      name = 'SugiCedar'
      size = 1.08 + random() * .49
    } else if (x < -43 && x > -154 && z > -183 && z < -50 && roll < .87) {
      name = 'BambooClump'
      size = .85 + random() * .42
    } else {
      name = roll < .58 ? 'SummerCamphorA' : 'SummerCamphorB'
      size = .73 + random() * .48
    }
    return plant(name, x, z, size * scale, id, random() * turn, field)
  }
  // Reject steep faces before doing the full eight-point check. The opposite
  // pairs are on the minimum root ring, so a pass still needs plant() below.
  function levelClearing(x: number, z: number) {
    return Math.abs(terrainHeight(x - 1.28, z) - terrainHeight(x + 1.28, z)) <= .55 &&
      Math.abs(terrainHeight(x, z - 1.28) - terrainHeight(x, z + 1.28)) <= .55 &&
      validateGrounding(x, z, 1.28, .55).ok
  }
  // Keep the wind-pruned pine at the west end of the port even when
  // the number of accepted upland plants changes the scatter sequence.
  plant('CoastalPine', -33, 47.5, .94, 'main', Math.atan2(islands.main.z - 47.5, -33))
  for (const id of islandIds) {
    const island = islands[id], reach = island.radius * 1.08
    // Scatter low plants independently of the finer search for tree roots.
    for (let index = 0; index < reach * reach * .75; index++) {
      const x = island.x + ((.5 + index * .7548776662466927) % 1 * 2 - 1) * reach
      const z = island.z + ((.5 + index * .5698402909980532) % 1 * 2 - 1) * reach
      const depth = shore(id, x, z)
      if (depth < 1.6 || !validateGrounding(x, z, .85, .55).ok || !clearForTrees(x, z, id)) continue
      const y = terrainHeight(x, z), roll = random()
      if (y > 174 || y < .48) continue
      // Keep the tidal strip between capes open, including its low shrubs.
      if (depth < 9 && !archipelago.onRockyCape(id, x, z)) continue
      if ((id === 'reef' || id === 'spring') && depth < 5) continue
      if (id === 'reef' || depth < 5 || (depth < 22 && roll < .27))
        plant(random() < .52 ? 'LayeredCliffRock' : 'MossRock', x, z, .6 + random() * .77, id)
      else if (roll < .16) plant('LushShrub', x, z, .68 + random() * .51, id)
      else if (id === 'spring' && y < 14 && roll < .39) plant('HydrangeaBush', x, z, .74 + .44 * random(), id)
    }
    if (id === 'reef') continue
    if (id === 'spring') {
      plant('WeepingSakura', -257.8, 203.2, 1.44, id, 1.7)
      for (const x of [-303.3, -298.5, -293.5, -288.7])
        plant('BambooClump', x, 121, 1.04, id, x * .64)
    }
    // Break up rows of wind pines on the broad southern shelf before the
    // fine sweep fills narrow ledges. Keep root and route checks identical.
    if (id === 'east') {
      const scatter = seeded(5224)
      for (let i = 0; i < 3200; i++) {
        const x = Math.fround(island.x + (2 * scatter() - 1) * reach)
        const z = Math.fround(island.z + scatter() * reach)
        const y = terrainHeight(x, z)
        if (y > .48 && !crowded(x, z) && levelClearing(x, z)) sapling(x, z, y, id)
      }
    }
    // Sweep narrow terraces from one edge. A random first tree in the middle
    // can otherwise occupy the only two valid sites on a 4 m shelf.
    const step = .19, rows = Math.ceil(2 * reach / step)
    // Skip entire 4 × 4 patches of sea and steep relief before refining.
    const patches = new Uint8Array(Math.ceil(rows / 4))
    for (let row = 0; row < rows; row++) {
      const z = Math.fround(island.z - reach + row * step)
      if (row % 4 === 0) for (let i = 0; i < patches.length; i++) {
        const x = island.x - reach + (i * 4 + 2) * step
        patches[i] = Number(validateGrounding(x, z + 1.5 * step, 1.28, 1.1).ok)
      }
      for (let col = 0; col < rows; col++) {
        if (!patches[col >> 2]) { col += 3; continue }
        const x = Math.fround(island.x - reach + (col + (row * .618034) % 1) * step)
        const y = terrainHeight(x, z)
        if (y > 174 || y < .48 || !levelClearing(x, z) || crowded(x, z)) continue
        sapling(x, z, y, id)
      }
    }
  }
  // Wider clearings leave narrow gaps on the remaining shelves. Bias sapling
  // samples toward the 3.8 m spacing limit, with 1 mm for Float32 rounding.
  // Keep the original parents fixed so saplings never seed another generation.
  const edgeRandom = seeded(7193)
  const parents = edges.length
  for (let i = 0; i < parents; i++) {
    const tree = edges[i], start = turn * edgeRandom()
    for (let j = 0; j < 256; j++) {
      const angle = start + j * 2.39996, r = 3.801 + .47 * edgeRandom() ** 3
      const x = tree.x + r * Math.sin(angle), z = tree.z + r * Math.cos(angle)
      if (crowded(x, z) || !levelClearing(x, z)) continue
      const y = terrainHeight(x, z)
      if (y < .48 || y > 174 || !validateGrounding(x, z, 1, .55).ok) continue
      if (sapling(Math.fround(x), Math.fround(z), y, tree.island, .86)) break
    }
  }
  // Scatter small companions on the uphill side of established groves.
  // These stay behind the dunes and use the normal root and route checks.
  const understory = seeded(1957)
  for (const tree of edges) {
    if (understory() > .38 || shore(tree.island, tree.x, tree.z) < 16) continue
    const angle = understory() * turn
    for (let j = 0; j < 2; j++) {
      const a = angle + j * .56, r = 1.18 + .68 * understory()
      const x = tree.x + Math.sin(a) * r, z = tree.z + Math.cos(a) * r
      if (!clearForTrees(x, z, tree.island) || terrainHeight(x, z) < terrainHeight(tree.x, tree.z)) continue
      plant('MossRock', x, z, (j ? .22 : .38) + understory() * .23, tree.island, understory() * turn)
    }
  }
  for (let row = 0; row < teaField.rows; row++) for (let column = -6; column <= 6; column++) {
    if (!column) continue
    // Centre the missing column on the actual climbing line through all six terraces.
    const x = archipelago.cliffLedges[0].x + column * 1.52, z = teaField.north + row * teaField.spacing
    if (road(x, z).distance > 2) plant('TeaHedge', x, z, .96 + random() * .08, 'main', random() * .06 - .03)
  }
  for (let i = 0; i < steps.length; i += 3) for (const side of [-1, 1]) {
    for (let offset = 2; offset <= 6; offset += .5) {
      if (plant('HydrangeaBush', steps[i].x + offset * side, steps[i].z, .82, 'main')) break
    }
  }
  // Place the four wayside shrubs in the same wind and colour batches as
  // their neighbours, using the spout's authored local offset.
  for (const site of archipelago.waysideSpouts) {
    const x = site.x + .29 * Math.cos(site.yaw) - .95 * Math.sin(site.yaw)
    const z = site.z - .29 * Math.sin(site.yaw) - .95 * Math.cos(site.yaw)
    const id = archipelago.islandAt(x, z)
    if (id) plant('HydrangeaBush', x, z, .72, id, site.yaw)
  }
  sunflowerField(plant)
  plantMeadows(scene, plant, edges)
  const alpine = seeded(7214)
  for (const [cx, cz] of [[3, -157], [4, -168], [10, -169], [21, -168], [24, -160],
    [21, -153], [15, -153], [10, -148], [4, -148], [3, -152]]) {
    for (let j = 0; j < 16; j++) {
      const a = alpine() * turn, r = Math.sqrt(alpine()) * 1.7
      const x = cx + r * Math.sin(a), z = cz + r * Math.cos(a)
      if (terrainHeight(x, z) > 178.5 && road(x, z).distance > 2 && archipelago.clearOfProps(x, z))
        plant(j % 3 ? 'GrassTuftSoft' : 'MeadowGrass', x, z, .72 + alpine() * .57, 'main', a)
    }
  }
  // Stagger the sunflowers down the sunny side of the trail. A separate
  // seed keeps the new dune and silvergrass independent of other meadows.
  const dune = seeded(240)
  for (let i = 0; i < 1040; i++) {
    const x = Math.fround(286 + dune() * 104), z = Math.fround(-140 + dune() * 112)
    if (terrainHeight(x, z) < .45 || road(x, z).distance < 1.8 || !archipelago.clearOfProps(x, z)) continue
    const field = sampleEcology(x, z)
    if (field.island !== 'east' || field.slope > .12) continue
    const name = field.biome === 'coastal_dune' ? 'DuneGrass' : field.elevation > 34 ? 'SusukiPlume' : 'MeadowGrass'
    plant(name, x, z, .68 + dune() * .47, 'east', -.4 + dune(), field)
  }
  for (let i = 0; i < roads.east.length; i += 2) {
    const p = roads.east[i]
    if (p.y < 4 || p.y > 19) continue
    for (const side of [-1, 1]) {
      const x = p.x + side * (2.05 + dune() * 1.1), z = p.z + .95 + dune() * 1.4
      if (road(x, z).distance > 1.7 && archipelago.clearOfProps(x, z))
        plant('Sunflower', x, z, .83 + .18 * dune(), 'east', -1 + .5 * dune())
    }
  }
  const meshes: THREE.InstancedMesh[] = []
  const silhouettes = new Map<Flora, THREE.BufferGeometry>()
  const tint = new THREE.Color(), tintRandom = seeded(3821)
  const litter = foliageView(prototypes.get('FallenLeaves')!.geometry)
  // Bank plants may already have been placed by the creek builder.
  const bankMatrix = new THREE.Matrix4(), bankPoint = new THREE.Vector3()
  scene.traverse(node => {
    if (!(node instanceof THREE.InstancedMesh)) return
    if (node.name === 'MossRock') node.userData.noReflect = true
    if (node.name === 'LayeredCliffRock') node.userData.reflectGeometry = distantFlora(node.geometry, .45)
    if (!['HydrangeaBush', 'LushShrub'].includes(node.name)) return
    node.userData.noReflect = true
    node.material = foliage.shrub
    node.updateWorldMatrix(true, false)
    for (let i = 0; i < node.count; i++) {
      node.getMatrixAt(i, bankMatrix)
      const { x, z } = bankPoint.setFromMatrixPosition(bankMatrix).applyMatrix4(node.matrixWorld)
      node.setColorAt(i, tint.fromArray(sampleEcology(x, z).foliageTint))
    }
    node.instanceColor!.needsUpdate = true
    node.computeBoundingSphere()
    node.boundingSphere!.radius += .04
  })
  for (const { name, island, transforms, fields } of batches.values()) {
    const material = foliageMaterial(name)
    const source = name === 'FallenLeaves' ? litter : prototypes.get(name)!.geometry
    const ground = blades.has(name) || stone(name) ? new THREE.InstancedBufferAttribute(new Float32Array(transforms.length * 3), 3) : undefined
    const mesh = new THREE.InstancedMesh(ground ? foliageView(source, ground) : source, material, transforms.length)
    mesh.name = name
    mesh.userData.island = island
    if (tall.has(name)) {
      if (!silhouettes.has(name)) silhouettes.set(name, distantFlora(source, 1))
      mesh.userData.reflectGeometry = silhouettes.get(name)!
      mesh.layers.enable(2)
    } else if (name !== 'LayeredCliffRock') mesh.userData.noReflect = true
    transforms.forEach((matrix, index) => {
      mesh.setMatrixAt(index, matrix)
      const field = fields[index]
      if (!field) return
      if (stone(name)) rockTint(tint, field)
      else tint.fromArray(field.foliageTint)
      if (name === 'FallenLeaves') {
        if (island === 'spring') tint.setRGB(1.06, .80 + .12 * tintRandom(), .86 + .09 * tintRandom())
        else if (ginkgoGrove(matrix.elements[12], matrix.elements[14])) tint.setRGB(1.08, .82 + .12 * tintRandom(), .22)
        else tint.setRGB(1.08, .28 + .14 * tintRandom(), .18)
      }
      mesh.setColorAt(index, tint)
      if (ground) ground.setXYZ(index, ...field.groundPigment)
    })
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true
    mesh.instanceMatrix.needsUpdate = true
    mesh.computeBoundingSphere()
    mesh.boundingSphere!.radius += .24 * material.uniforms.sway.value
    scene.add(mesh)
    meshes.push(mesh)
  }
  islandLayout.registerTrunks(trees)
  return meshes
}

type PropName = 'Signboard' | 'SketchEasel' | 'DockBell' | 'PinwheelFlower' | 'ChimeStand' | 'PuffFruit'
  | 'HagoitaPaddle' | 'Shuttlecock' | 'BreezeRing'
type Pickup = Position & { id: string }
export interface GLBPropSites {
  finds?: readonly Pickup[]
}
export interface GLBPropState {
  awake?: ReadonlySet<string>
  rewards?: ReadonlySet<string>
  focus?: Point
  player?: Position & WildlifePlayer
  eye?: Point & { y?: number }
}

function nearby(site: Point, focus: Point | undefined, radius: number) {
  return !focus || (site.x - focus.x) ** 2 + (site.z - focus.z) ** 2 < radius ** 2
}

function signYaw(site: Point) {
  return distance(site, islandLayout.board) < 1 ? 0 : Math.PI
}

// Attach motion to a single copy while keeping the live atlas, time and
// lighting uniforms shared. The authored GLB joins moving and fixed parts.
function animatedPigment(mesh: THREE.Mesh, channel: 'spin' | 'ringing', attribute: string, motion: string) {
  const paint = mesh.material instanceof THREE.ShaderMaterial ? mesh.material : gouache(0xffffff, 'painted')
  const amount = { value: 0 }
  const material = new THREE.ShaderMaterial({
    uniforms: { ...paint.uniforms, [channel]: amount }, defines: paint.defines, vertexColors: true, side: paint.side,
    fragmentShader: paint.fragmentShader,
    vertexShader: `uniform float ${channel};\nattribute ${attribute};\n` +
      paint.vertexShader.replace('#include <begin_vertex>', `#include <begin_vertex>\n${motion}`),
  })
  Object.assign(material.defaultAttributeValues, paint.defaultAttributeValues)
  mesh.material = material
  return amount
}

// Paint on a separate UV sheet. The paper, pegs, palette and legs keep
// the shared GLB material, while each print can receive its own photo.
function regionalPrint(index: number) {
  const [sky, ridge, water, accent] = [
    [0x92dfec, 0x408985, 0x19b9b0, 0xd6402f], [0xb7b8ed, 0x656aa1, 0x649ac3, 0xaa75ce],
    [0xabdb98, 0x296d5b, 0x469f89, 0x894728], [0xffd4d0, 0xc9778d, 0x80c6be, 0xffacc5],
    [0xffca8d, 0x9c4732, 0x536c77, 0xe3361c], [0x7d9dcb, 0xf6ca68, 0xffeabd, 0xb76530],
    [0x5679ab, 0x475b6a, 0x186c87, 0xf6edcb], [0x80cdd8, 0xc58842, 0xe8b74a, 0xfff6d6],
  ][index]
  const w = 144, h = 92, data = new Uint8Array(w * h * 4)
  const ink = 0x443c44, paper = 0xfff3d6, rng = seeded(index + 112)
  function dab(x: number, y: number, rx: number, ry: number, c: number) {
    for (let j = Math.max(0, Math.floor(y - ry)); j <= Math.min(h - 1, y + ry); j++)
      for (let i = Math.max(0, Math.floor(x - rx)); i <= Math.min(w - 1, x + rx); i++) {
        if (((i - x) / rx) ** 2 + ((j - y) / ry) ** 2 > 1) continue
        const k = (j * w + i) * 4
        data[k] = c >> 16; data[k + 1] = c >> 8; data[k + 2] = c; data[k + 3] = 255
      }
  }
  function stroke(x: number, y: number, u: number, v: number, width: number, c: number) {
    const n = Math.ceil(Math.hypot(x - u, y - v)) || 1
    for (let i = 0; i <= n; i++) dab(x + (u - x) * i / n, y + (v - y) * i / n, width, width, c)
  }
  dab(72, 46, 112, 98, sky)
  dab(111, 66, 14, 14, index === 5 ? 0xffdf74 : paper)
  for (let j = 0; j < 5; j++) dab(23 + j * 9, 74 + 2 * Math.sin(j), 14, 2.5, paper)
  for (let x = 0; x < w; x++) {
    const crest = 43 + 10 * Math.sin(x / 21 + index) + 5 * Math.sin(x / 11)
    dab(x, 0, 1, crest + rng() * 2, ridge)
    dab(x, 0, 1, 29 + 3 * Math.cos(x / 18), water)
  }
  for (let i = 0; i < 21; i++) dab(w * rng(), 3 + rng() * 21, 3 + 8 * rng(), 1, i % 3 ? paper : ridge)
  if (index === 0) {
    for (const x of [33, 88]) {
      stroke(x - 8, 39, x + 8, 39, 10, paper)
      stroke(x - 23, 47, x, 59, 4, accent)
      stroke(x, 59, x + 23, 47, 4, accent)
      stroke(x, 30, x, 41, 4, ink)
    }
    stroke(3, 26, 110, 26, 2, ink)
  } else if (index === 1 || index === 3) {
    if (index === 1) {
      for (let i = 0; i < 9; i++) dab(8 * i, 38 - i * 3, 11, 29, ink)
    } else {
      stroke(8, 27, 33, 62, 5, ink)
      stroke(27, 54, 81, 69, 3, ink)
      for (let i = 0; i < 3; i++) for (let j = 0; j < 18; j++)
        dab(82 + 14 * i + Math.sin(j * .44) * 3, 24 + j * 1.6, 2, 2, paper)
    }
    for (let i = 0; i < 64; i++) {
      const x = 82 * rng(), y = (index === 1 ? 66 - x * .44 : 68 + x * .11) + 16 * rng() - 8
      dab(x, y, 6, 5, i % 3 ? accent : sky)
      dab(x + 2, y + 2, 1.5, 1.5, paper)
    }
  } else if (index === 2) {
    for (const x of [8, 23, 37, 126, 141]) {
      stroke(x, 14, x - 12, 92, 3, 0x296247)
      for (let j = 0; j < 4; j++) stroke(x - 3 * j, 23 + j * 17, x + 12, 32 + j * 17, 2, 0x549045)
    }
    dab(76, 37, 28, 28, accent); dab(76, 37, 23, 23, water)
    for (let i = 0; i < 12; i++) stroke(76, 37, 76 + 28 * Math.cos(i * turn / 12), 37 + 28 * Math.sin(i * turn / 12), 1.6, accent)
    dab(76, 37, 5, 5, paper)
  } else if (index === 4 || index === 5) {
    if (index === 5) for (let i = 0; i < 17; i++) dab(9 * i, 23 + 6 * Math.sin(i), 14, 10, paper)
    for (const x of [49, 94]) stroke(x, 19, x, 64, 4, accent)
    stroke(35, 49, 108, 49, 3, accent)
    stroke(27, 62, 116, 62, 4, accent)
    stroke(24, 68, 119, 68, 3, ink)
    if (index === 5) { dab(72, 42, 11, 14, ink); stroke(59, 31, 85, 31, 3, ink) }
  } else {
    for (let j = 20; j < 64; j++) dab(72, j, 14 - j * .12, 1.2, accent)
    if (index === 6) {
      stroke(61, 54, 83, 54, 3, 0xbf3c30)
      stroke(62, 72, 82, 72, 3, ink)
      dab(72, 64, 6, 6, 0xffdc50)
      for (let i = 0; i < 4; i++) stroke(79, 64, 141, 62 + i * 3, 1, 0xffe991)
    } else {
      dab(72, 60, 12, 10, 0xa94c32)
      for (let j = 0; j < 4; j++) {
        const a = .51 + j * turn / 4
        stroke(72, 57, 72 + Math.cos(a) * 34, 57 + Math.sin(a) * 34, 3, paper)
      }
      dab(72, 57, 4, 4, ink)
    }
  }
  const map = new THREE.DataTexture(data, w, h)
  map.colorSpace = THREE.SRGBColorSpace
  map.magFilter = THREE.LinearFilter
  map.minFilter = THREE.LinearMipmapLinearFilter
  map.generateMipmaps = map.needsUpdate = true
  const print = new THREE.Mesh(new THREE.PlaneGeometry(1.25, .8), new THREE.MeshBasicMaterial({ map }))
  print.name = 'RegionalCanvas'
  print.userData.easelIndex = index
  print.rotation.x = -.136
  print.position.set(0, 1.292 + .163 * Math.sin(.136), .061 + .163 * Math.cos(.136))
  return print
}

export function createGLBPropsFactory(propsRoot: Kit<'props'>) {
  const spawn = library('props', propsRoot)
  // One tagged copy per prototype. Instances share the static labels, never
  // their animation uniforms, and unanimated clones keep the source geometry.
  const tagged = new Map<THREE.BufferGeometry, THREE.BufferGeometry>()
  function labelParts(mesh: THREE.Mesh, name: string, width: number, classify: (box: THREE.Box3) => number[]) {
    const source = mesh.geometry
    if (!tagged.has(source)) {
      const geometry = geometryView(source)
      const data = new Float32Array(source.getAttribute('position').count * width)
      for (const { vertices, bounds } of connectedParts(source)) {
        const label = classify(bounds)
        for (const i of vertices) data.set(label, i * width)
      }
      geometry.setAttribute(name, new THREE.BufferAttribute(data, width))
      tagged.set(source, geometry)
    }
    mesh.geometry = tagged.get(source)!
  }
  function pinwheel() {
    const root = spawn('PinwheelFlower')
    const template = joint(root, 'PinwheelPetal').removeFromParent()
    const rotor = new THREE.Group()
    rotor.position.copy(template.position)
    root.add(rotor)
    const petals = Array.from({ length: 7 }, (_, index) => {
      const petal = template.clone()
      petal.position.set(0, 0, 0)
      petal.rotation.set(.17, index * turn / 7, 0, 'YXZ')
      rotor.add(petal)
      return petal
    })
    const stem = meshOf(root, 'PinwheelStem_Pigment')
    // Only the independent centre and its ten beads clear the calyx.
    labelParts(stem, 'rotorPart', 1, box => [Number(box.min.y > .85)])
    const spin = animatedPigment(stem, 'spin', 'float rotorPart', `
      if (rotorPart > .5) {
        mat2 head = mat2(cos(spin), -sin(spin), sin(spin), cos(spin));
        transformed.xz = head * transformed.xz;
        objectNormal.xz = head * objectNormal.xz;
      }`)
    let previous = 0, aperture = 0, wasOpen = false, openedAt = -Infinity
    function update(seconds: number, open: boolean) {
      const elapsed = Math.max(0, seconds - previous)
      previous = seconds
      if (open && !wasOpen) openedAt = seconds
      wasOpen = open
      const age = open ? Math.max(0, seconds - openedAt) : 0
      const recoil = open ? Math.exp(-5.8 * age) : 0
      aperture = open ? 1 - recoil * (Math.cos(15 * age) + .387 * Math.sin(15 * age))
        : THREE.MathUtils.damp(aperture, 0, 9, elapsed)
      rotor.rotation.y = (rotor.rotation.y + elapsed * (.33 + aperture * 2.27 + 3.2 * recoil)) % turn
      spin.value = rotor.rotation.y
      root.rotation.z = .029 * recoil * Math.sin(15 * age)
      root.rotation.x = -.012 * recoil * Math.sin(12 * age)
      for (const petal of petals) petal.rotation.x = .17 + aperture * 1.1
    }
    return { root, petals, rotor, update }
  }

  function create(name: PropName) {
    return name === 'PinwheelFlower' ? pinwheel().root : spawn(name)
  }

  function breezeRing(parent: THREE.Object3D, target: Position & { yaw: number, radius: number }) {
    const ring = place(parent, spawn('BreezeRing'), target, -target.yaw)
    ring.scale.setScalar(target.radius)
    return ring
  }

  function placeProps(scene: THREE.Object3D, sites: GLBPropSites = {}) {
    const { signs, easels, docks, flowers, winds } = islandLayout
    const grounded = (site: Position, radius = .55) => {
      const ground = validateGrounding(site.x, site.z, radius, .22)
      return ground.ok && Math.abs(ground.baseY - site.y) < .01
    }
    const boards = [...signs, ...Object.values(archipelago.trialSigns)].filter(site => grounded(site))
      .map(site => place(scene, spawn('Signboard'), site, signYaw(site)))
    const sketches = easels.flatMap((site, index) => {
      if (!grounded(site)) return []
      const root = place(scene, spawn('SketchEasel'), site)
      root.add(regionalPrint(index))
      return [root]
    })
    const bells = docks.map(dock => place(scene, spawn('DockBell'), dock.bell, dock.direction < 0 ? Math.PI : 0))
    const stands = winds.filter(site => grounded(site, 1.38))
    const chimes = stands.map(site => place(scene, spawn('ChimeStand'), site))
    const bellsInWind = chimes.map((root, i) => {
      const mesh = meshOf(root, 'ChimeStand_Pigment')
      labelParts(mesh, 'chimePart', 3, ({ min, max }) => {
        const x = (min.x + max.x) / 2
        // Caps, lintel, posts and the two diagonal braces are fixed. The
        // cords end at 3.159, inside the red mounting blocks on the beam.
        if (max.y > 3.16 || Math.abs(x) > 1.1) return [0, 0, 0]
        const pivot = x < -.48 ? -.808 : x > .48 ? .818 : 0
        // Below each clapper, include the strip's painted flower and trim.
        const paper = min.y < (pivot < 0 ? 2 : pivot > 0 ? 2.04 : 1.7)
        return [pivot, 3.12, paper ? 2 : 1]
      })
      const ringing = animatedPigment(mesh, 'ringing', 'vec3 chimePart', `
        if (chimePart.z > .5) {
          vec2 hook = chimePart.xy;
          float pivot = hook.x;
          float flutter = sin(time * 5.8 + pivot * 2.3);
          float swing = (.028 + .21 * ringing) * flutter + breeze.x * .052;
          float pitch = (.035 + .12 * ringing) * sin(time * 4.1 + pivot);
          mat2 tilt = mat2(cos(swing), sin(swing), -sin(swing), cos(swing));
          mat2 roll = mat2(cos(pitch), -sin(pitch), sin(pitch), cos(pitch));
          if (chimePart.z > 1.5) {
            float mid = pivot < 0. ? 1.77 : pivot > 0. ? 1.87 : 1.38;
            float bend = smoothstep(0., pivot == 0. ? .42 : .26, mid - position.y);
            transformed.z += (.013 + .042 * ringing) * bend * sin(time * 9.2 + pivot);
          }
          transformed.xy -= hook;
          transformed.xy = tilt * transformed.xy;
          transformed.yz = roll * transformed.yz;
          transformed.xy += hook;
          objectNormal.xy = tilt * objectNormal.xy;
          objectNormal.yz = roll * objectNormal.yz;
        }`)
      return { site: stands[i], ringing }
    })
    const buds = flowers.filter(site => grounded(site)).map(site => {
      const flower = pinwheel()
      place(scene, flower.root, site)
      return { ...flower, site }
    })
    const pickups = (sites.finds ?? []).map(site => ({
      site, root: place(scene, spawn('PuffFruit'), site), from: new THREE.Vector3(),
      collected: undefined as boolean | undefined, started: -Infinity, progress: 1, initialScale: 1,
    }))
    for (const prop of [...boards, ...sketches, ...bells, ...chimes]) prop.userData.noReflect = true
    for (const { root } of [...buds, ...pickups]) root.userData.noReflect = true
    function update(seconds: number, state: GLBPropState = {}) {
      for (const bud of buds) bud.update(seconds, state.awake?.has(bud.site.id) ?? false)
      for (const { site, ringing } of bellsInWind) ringing.value = Number(state.awake?.has(site.id) ?? false)
      for (const item of pickups) {
        const { site, root } = item
        const collected = state.rewards?.has(site.id) ?? false
        // An already collected fruit on a loaded save has no pickup edge.
        if (collected && item.collected === false && state.player) {
          item.started = seconds
          item.from.copy(root.position)
          item.initialScale = root.scale.x
        }
        item.collected = collected
        item.progress = collected ? THREE.MathUtils.clamp((seconds - item.started) / .65, 0, 1) : 1
        if (collected) {
          const t = item.progress
          root.visible = t < 1 && !!state.player
          if (!root.visible) continue
          const player = state.player!
          const arc = Math.sin(Math.PI * t), spin = turn * t
          root.position.set(player.x, player.y + .95, player.z).lerp(item.from, 1 - archipelago.smooth(0, .88, t))
          root.position.x += .42 * arc * Math.cos(spin)
          root.position.z += .42 * arc * Math.sin(spin)
          root.position.y += .68 * arc
          root.scale.setScalar(item.initialScale * (1 - archipelago.smooth(.02, .95, t)))
          root.rotation.y = seconds * 1.58 + spin
          continue
        }
        root.visible = nearby(site, state.focus, 76)
        if (!root.visible) continue
        root.rotation.y = seconds * 1.58
        root.position.copy(site)
        root.position.y += Math.sin(seconds * 2.35) * .157
        root.scale.setScalar(site.id === 'fruit-1' ? 1.16 + .16 * Math.sin(seconds * 4) : 1)
      }
    }
    return { boards, sketches, bells, chimes, buds, pickups, update }
  }
  return { create, pinwheel, breezeRing, place: placeProps }
}

function perch(scene: THREE.Object3D, species: Flora, target: Point) {
  const closest = new THREE.Matrix4(), matrix = new THREE.Matrix4()
  let distance = Infinity
  let plant: THREE.InstancedMesh | undefined
  for (const batch of scene.getObjectsByProperty('name', species)) {
    if (!(batch instanceof THREE.InstancedMesh)) continue
    for (let index = 0; index < batch.count; index++) {
      batch.getMatrixAt(index, matrix)
      const gap = (matrix.elements[12] - target.x) ** 2 + (matrix.elements[14] - target.z) ** 2
      if (gap >= distance) continue
      distance = gap
      closest.copy(matrix)
      plant = batch
    }
  }
  if (!plant) return islandLayout.anchor(target.x, target.z)
  const vertices = plant.geometry.getAttribute('position')
  let top = 0
  for (let index = 1; index < vertices.count; index++) if (vertices.getY(index) > vertices.getY(top)) top = index
  return new THREE.Vector3().fromBufferAttribute(vertices, top).applyMatrix4(closest)
}

// The tit is a single unrigged pigment mesh. Isolate the connected face
// strokes and crown with index views, keeping the original shared GLB intact.
function titParts(source: THREE.BufferGeometry) {
  const head = new Set<number>()
  for (const { bounds, vertices } of connectedParts(source)) {
    if (bounds.min.z > .085 || bounds.min.y > .27)
      for (const i of vertices) head.add(i)
  }
  const face: number[] = [], body: number[] = [], index = source.index!
  for (let i = 0; i < index.count; i++) {
    const vertex = index.getX(i)
    const indices = head.has(vertex) ? face : body
    indices.push(vertex)
  }
  return { head: geometryView(source).setIndex(face), body: geometryView(source).setIndex(body) }
}

export function placeGLBWildlifeAndHarbor(scene: THREE.Object3D, wildlifeRoot: Kit<'wildlife'>) {
  const spawn = library('wildlife', wildlifeRoot)
  const { buildings, signs, fishingBerths } = islandLayout
  const { post, tea, bath } = buildings
  const bay = { x: 15, z: islandLayout.docks[0].end }
  const pier = islandLayout.docks[0]
  const roosts = new Map<number, Position>()
  for (const [i, side, run] of [[1, -1, 8], [4, 1, 20], [8, -1, 32]]) {
    const cap = pierPiling(pier, side, run)
    roosts.set(i, { ...cap, y: cap.y + .0085 })
  }
  for (const [i, step] of [[11, 10], [15, 90]]) {
    const p = archipelago.reefStairs[step]
    roosts.set(i, { x: p.x + 1.24 * p.nx, y: p.y + 1.03, z: p.z + 1.24 * p.nz })
  }
  // Keep flight and roost poses separate. The flock retains its orbit
  // while the five tucked poses sleep on actual pier and stair capstones.
  const sleeping = group(scene)
  sleeping.name = 'GullRoosts'
  sleeping.visible = false
  for (const [index, cap] of roosts) {
    const bird = spawn('Seagull')
    bird.rotation.set(.19, index * 2.4, -.046, 'YXZ')
    for (const side of [-1, 1]) {
      const wing = joint(bird, side < 0 ? 'SeagullWingL' : 'SeagullWingR')
      wing.rotation.y = side * 1.44
      wing.scale.set(.43, .58, .49)
    }
    const belly = new THREE.Box3().setFromObject(bird, true).min.y
    bird.position.set(cap.x, cap.y - belly, cap.z)
    sleeping.add(bird)
  }
  const gulls = Array.from({ length: 18 }, (_, index) => {
    const root = spawn('Seagull')
    scene.add(root)
    return { root, left: joint(root, 'SeagullWingL'), right: joint(root, 'SeagullWingR'), center: index < 10 ? bay : islands.reef }
  })
  const cats = [
    place(scene, spawn('CalicoCat'), { x: post.x - 2.4, y: post.y + .377, z: post.z + 3.36 }, .49),
    place(scene, spawn('CalicoCat'), { x: tea.x - .6, y: tea.y + .685, z: tea.z + 1.59 }, -.77),
  ].map(root => ({ root, tail: joint(root, 'CatTail') }))
  const capybara = place(scene, spawn('OnsenCapybara'), { x: bath.x + .4, y: bath.y + .247, z: bath.z + .3 }, -.46)
  const cedar = cedarPerch(scene)
  const perches = [
    ...[0, 1, 3, 4].map(index => {
      const site = signs[index], yaw = signYaw(site)
      return { x: site.x + .48 * Math.cos(yaw), y: site.y + 2.4045, z: site.z - .48 * Math.sin(yaw) }
    }),
    perch(scene, 'WeepingSakura', bath), perch(scene, 'WeepingSakura', buildings.ryokan),
    ...[.29, .73].map(fraction => perch(scene, 'HydrangeaBush', steps[Math.floor(fraction * steps.length)])),
    cedar,
  ]
  const feather = new THREE.SphereGeometry(1, 7, 4)
  const flecks = new THREE.InstancedMesh(feather, gouache(0xffefcc), perches.length * 3)
  flecks.name = 'EnagaFeathers'
  flecks.frustumCulled = false
  flecks.userData.noReflect = true
  scene.add(flecks)
  const flake = new THREE.Object3D()
  let parts: ReturnType<typeof titParts> | undefined
  const birds = perches.map((site, index) => {
    const root = place(scene, spawn('ShimaEnaga'), site, index * 2.4)
    root.scale.setScalar(.42)
    if (site === cedar) root.userData.bench = islandLayout.benches[4].name
    const mesh = meshOf(root, 'ShimaEnaga_Pigment')
    parts ??= titParts(mesh.geometry)
    mesh.geometry = parts.body
    const head = new THREE.Mesh(parts.head, mesh.material)
    head.name = 'EnagaHead'
    root.add(head)
    const wings = [-1, 1].map(side => {
      const pivot = group(root, side * .11, .175, -.014)
      pivot.name = side < 0 ? 'EnagaWingL' : 'EnagaWingR'
      const wing = new THREE.Mesh(feather, gouache(0x65413e))
      wing.position.set(side * .135, 0, -.042)
      wing.scale.set(.183, .025, .089)
      wing.rotation.y = side * .32
      pivot.add(wing)
      return pivot
    })
    return { site, root, head, wings, feet: site.y - (index < 4 ? .0001 : .012),
      alert: false, hopAt: -Infinity, takeoff: -Infinity, flight: 0, away: 0, fleeing: false }
  })
  const koi = Array.from({ length: 6 }, () => {
    const root = spawn('KoiFish')
    scene.add(root)
    return root
  })
  const boats = fishingBerths.map(site => {
    const boat = place(scene, spawn('FishingSkiff'), site, site.yaw)
    // The GLB has an open well between the thwarts. Lay removable cedar
    // slats on those supports up to gunwale height, leaving the creel exposed.
    const deck = group(boat)
    deck.name = 'FishingDeck'
    for (let i = -8; i <= 5; i++) {
      const z = i * .208
      const edge = Math.min(archipelago.fishingBeam(z - .1), archipelago.fishingBeam(z + .1)) - .012
      const left = i >= -6 && i <= -3 ? .12 : -edge
      box(deck, [0xd89252, 0xe2a362, 0xcb8044][(i + 9) % 3], (edge + left) / 2, .489, z, edge - left, .082, .204)
    }
    for (const side of [-1, 1]) box(deck, 0x8d543b, .32 * side, .416, -.32, .084, .101, 2.76)
    batch(deck, true)
    return boat
  })
  const rack = place(scene, spawn('HarborDryRack'), archipelago.fisheryRack, archipelago.fisheryRack.yaw)
  for (const animal of [...cats, ...birds]) animal.root.userData.noReflect = true
  for (const root of [capybara, rack, ...koi]) root.userData.noReflect = true

  let previous = 0, quietSince = Infinity, approach = 0
  function update(seconds: number, songAt: Point, song: number, player?: WildlifePlayer) {
    const dt = Math.max(0, seconds - previous)
    previous = seconds
    const speed = player ? wildlifeSpeed(player) : 0
    const sitting = player && speed < .15 && (player.seated || islandLayout.benches.some(b =>
      distance(b, player) < .08 && Math.abs((player.y ?? 0) - b.y - .52) < .12))
    quietSince = sitting ? Math.min(quietSince, seconds) : Infinity
    const welcoming = sitting && distance(player, islandLayout.benches[4]) < .4 && seconds - quietSince > 1.45
    approach = THREE.MathUtils.clamp(approach + dt * (welcoming ? .97 : -1.34), 0, 1)
    const startled = !!player && !sitting && (speed > 6.2 || !!player.mode && player.mode !== 'walk')
    flecks.count = 0
    const air = seaBreeze(seconds)
    sleeping.visible = daylight.state.lanternGlow > .65
    for (const [i, bird] of sleeping.children.entries()) {
      bird.visible = sleeping.visible
      bird.rotation.x = .19 + .018 * Math.sin(seconds * 1.6 + i)
    }
    for (let index = 0; index < gulls.length; index++) {
      const { root, left, right, center } = gulls[index]
      root.visible = !sleeping.visible || index === 0 || index === 10
      if (!root.visible) continue
      const angle = seconds * .19 + index * 3.82, radius = 15 + index
      const sin = Math.sin(angle), cos = Math.cos(angle)
      root.position.set(center.x + sin * radius, (index < 10 ? 9 : islands.reef.peak + 4) + index % 6 * 2.2 + Math.sin(2 * angle), center.z + cos * 13)
      const joy = nearby(root.position, songAt, 45) ? song : 0
      root.position.y += joy * (3 + Math.sin(seconds * 5 + index))
      root.rotation.set(-.1 * Math.cos(angle * 2) - .25 * joy, Math.atan2(radius * cos, -13 * sin), -.16 * cos, 'YXZ')
      left.rotation.z = -.19 - Math.sin(seconds * 4 + index) * .32 - joy * (.3 + .2 * Math.sin(seconds * 11 + index))
      right.rotation.z = -left.rotation.z
    }
    cats.forEach(({ root, tail }, index) => {
      root.scale.y = 1 + .043 * Math.sin(seconds * 2.1 + index * 1.7)
      tail.rotation.y = .24 * Math.sin(seconds * 1.36 + index) + .06 * Math.sin(seconds * 3.4)
    })
    capybara.position.y = bath.y + .247 + .028 * Math.sin(seconds * 1.72)
    capybara.rotation.z = .034 * Math.sin(seconds * 1.35)
    birds.forEach((bird, index) => {
      const { root, site, feet, head, wings } = bird
      const d = player ? Math.hypot(player.x - site.x, player.z - site.z, (player.y ?? feet) - feet) : Infinity
      const bearing = player ? Math.atan2(player.x - site.x, player.z - site.z) : 0
      if (d > 12 || seconds - quietSince > 2.5) bird.fleeing = false
      if (!bird.fleeing && startled && d < 4.6) {
        bird.away = bearing + Math.PI
        bird.takeoff = seconds
        bird.fleeing = true
      }
      const curious = !bird.fleeing && !bird.flight && d < 3.8
      if (curious && !bird.alert) bird.hopAt = seconds
      bird.alert = curious
      const hop = curious ? Math.sin(Math.PI * Math.min(1, (seconds - bird.hopAt) / .36)) : 0
      const amplitude = site === cedar || index < 4 ? 0 : index < 6 ? .24 : .24 * .14
      const sway = amplitude * Math.sin(site.y * .58 + seconds * 1.7 + site.x * .28 + site.z * .21)
      bird.flight = THREE.MathUtils.clamp(bird.flight + dt * (bird.fleeing ? .84 : -.55), 0, 1)
      const flight = archipelago.smooth(0, 1, bird.flight), age = seconds - bird.takeoff
      const height = (3.72 + index % 4 * .67) * Math.sin(flight * Math.PI / 2)
      const heading = bird.away + .21 * Math.sin(seconds * 1.32 + index) * flight
      const span = flight * (5.2 + .62 * Math.sin(seconds * 1.66 + index))
      root.position.set(site.x + air.x * sway + Math.sin(heading) * span,
        feet + hop * .16 + height + .18 * flight * Math.sin(seconds * 4.2),
        site.z + air.z * sway + Math.cos(heading) * span)
      if (site === cedar && approach && !flight) {
        // Two short bounds separated by a pause, retraced on departure.
        const step = archipelago.smooth(0, .36, approach) + archipelago.smooth(.6, 1, approach)
        root.position.x -= .63 * step
        root.position.y += .195 * Math.abs(Math.sin(step * Math.PI))
      }
      const rest = index * 2.4 + .26 * Math.sin(seconds * 1.68 + index)
      const yaw = flight ? heading + (bird.fleeing ? 0 : Math.PI) : curious ? bearing : rest
      const delta = THREE.MathUtils.euclideanModulo(yaw - root.rotation.y + Math.PI, turn) - Math.PI
      root.rotation.y += delta * (1 - Math.exp(-dt * (flight ? 9 : 5)))
      head.rotation.y = curious ? THREE.MathUtils.clamp(delta, -.65, .65) : 0
      root.rotation.x = .1 * Math.sin(seconds * 5 + index) - hop * .24 +
        (bird.fleeing ? -.54 : .32) * Math.sin(flight * Math.PI)
      wings[0].visible = wings[1].visible = flight > 0
      const beat = bird.fleeing ? .9 * Math.sin(seconds * 48 + index) : .14 * Math.sin(seconds * 13)
      wings[0].rotation.z = -.27 - beat
      wings[1].rotation.z = .27 + beat
      if (age >= 0 && age < 1.25) for (let j = 0; j < 2 + index % 2; j++) {
        const a = j * 2.4 + index + age * 2.5
        flake.position.set(site.x + .68 * age * Math.sin(a), feet + .14 + age * (1.75 - 1.48 * age),
          site.z + .71 * age * Math.cos(a))
        flake.rotation.set(a * 3, a, a * 2)
        flake.scale.set(.028, .015, .083).multiplyScalar(1 - age / 1.25)
        flake.updateMatrix()
        flecks.setMatrixAt(flecks.count++, flake.matrix)
      }
    })
    flecks.visible = flecks.count > 0
    if (flecks.visible) flecks.instanceMatrix.needsUpdate = true
    for (let index = 0; index < koi.length; index++) {
      const fish = koi[index], pool = index < 3
      const angle = seconds * (.49 + .035 * index) + index * turn / 3
      const width = pool ? 2.55 : .77, depth = pool ? .76 : 1.1
      const dx = width * Math.sin(angle), dz = depth * Math.sin(2 * angle)
      const bridge = islandLayout.bridges[1]
      const [cx, cz, level] = pool ? terraces.pool : [bridge.x, bridge.z - 3, bridge.y - 1.23]
      fish.position.set(cx + dx, level - .035 + .018 * Math.sin(angle * 3), cz + dz)
      fish.rotation.y = Math.atan2(width * Math.cos(angle), depth * 2 * Math.cos(2 * angle)) + .085 * Math.sin(seconds * 7 + index)
    }
    boats.forEach((boat, index) => {
      const swell = archipelago.smooth(2.5, 6, distance(player ?? songAt, boat.position))
      boat.position.y = swell * .055 * Math.sin(seconds * 1.41 + index * 2.7)
      boat.rotation.x = swell * .024 * Math.cos(seconds * 1.18 + index)
      boat.rotation.z = swell * .067 * air.gust * Math.sin(seconds * 1.7 + index)
    })
  }
  update(0, bay, 0)
  return update
}

export function placeGLBSceneUpgrade(scene: THREE.Object3D, kits: GLBSceneKits, sites: GLBPropSites = {}) {
  const architecture = placeGLBArchitecture(scene, kits)
  const flora = placeGLBInstancedFlora(scene, kits)
  const detail = foliageDetail(flora)
  const factory = createGLBPropsFactory(kits)
  const props = factory.place(scene, sites)
  const wildlife = placeGLBWildlifeAndHarbor(scene, kits)
  function update(seconds: number, songAt: Point, song: number, state?: GLBPropState) {
    detail(state?.eye ?? state?.focus)
    architecture.update(seconds)
    props.update(seconds, state)
    wildlife(seconds, songAt, song, state?.player)
  }
  return { architecture, flora, factory, props, update }
}
