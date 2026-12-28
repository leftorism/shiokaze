import * as THREE from 'three'
import { gouache } from '../render/pixelRenderer'
import { houseModels } from '../render/models'
import { seaBreeze } from './breeze'
import { clearForExpansion } from './expansionScene'
import * as islandLayout from './islandLayout'
import { distance, islandIds, islands, shore, steps, teaField, terrainHeight, validateGrounding, sunflowerMeadow, waterwheel, seaArch, terraces, road } from './islandTerrain'
import type { Island, Point, Position } from './islandTerrain'
import { seeded } from './model'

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
const floraNames = [...canopy, 'LushShrub', 'TeaHedge', 'Sunflower', 'HydrangeaBush', 'MossRock', 'LayeredCliffRock'] as const
type Flora = typeof floraNames[number]

// Distant foliage uses a smaller index list over the same GLB attributes.
// Grid planes through the trunk axis keep opposite sides of a thin trunk
// separate. Never merge a buried tip with a wind-displaced vertex.
function distantFlora(source: THREE.BufferGeometry, step: number) {
  const p = source.getAttribute('position'), indices = source.index!
  const cells = new Map<number, number>(), remap = new Uint32Array(p.count)
  for (let i = 0; i < p.count; i++) {
    const y = p.getY(i)
    const xCell = Math.floor(p.getX(i) / step), zCell = Math.floor(p.getZ(i) / step)
    const yCell = y < 0 ? -2 : y <= .65 ? -1 : Math.floor((y - .65) / step)
    const key = (xCell * 512 + yCell) * 512 + zCell
    if (!cells.has(key)) cells.set(key, i)
    remap[i] = cells.get(key)!
  }
  const reduced: number[] = []
  for (let i = 0; i < indices.count; i += 3) {
    const a = remap[indices.getX(i)], b = remap[indices.getX(i + 1)], c = remap[indices.getX(i + 2)]
    if (a !== b && b !== c && c !== a) reduced.push(a, b, c)
  }
  if (!reduced.length) return source
  const lod = new THREE.BufferGeometry()
  for (const [key, attribute] of Object.entries(source.attributes)) lod.setAttribute(key, attribute)
  lod.setIndex(reduced)
  lod.boundingSphere = source.boundingSphere
  lod.boundingBox = source.boundingBox
  return lod
}

function foliageDetail(flora: THREE.InstancedMesh[]) {
  const cache = new Map<THREE.BufferGeometry, THREE.BufferGeometry>()
  const batches = flora.map(mesh => {
    const full = mesh.geometry, tree = mesh.layers.isEnabled(2)
    const step = tree ? .66 : mesh.name === 'LayeredCliffRock' ? .36 : .2
    if (!cache.has(full)) cache.set(full, distantFlora(full, step))
    return { mesh, full, tree, far: cache.get(full)!, bounds: mesh.boundingSphere! }
  })
  return (eye?: Point & { y?: number }) => {
    for (const { mesh, full, tree, far, bounds } of batches) {
      if (!eye) { mesh.visible = true; mesh.geometry = full; if (tree) mesh.layers.enable(2); continue }
      const gap = Math.hypot(eye.x - bounds.center.x, (eye.y ?? bounds.center.y) - bounds.center.y, eye.z - bounds.center.z)
      if (tree) {
        if (gap <= 62 + bounds.radius) mesh.layers.enable(2)
        else mesh.layers.disable(2)
      }
      const limit = (tree ? 155 : 85) + bounds.radius + (mesh.geometry === full ? 6 : -6)
      mesh.geometry = gap > limit ? far : full
      mesh.visible = tree || mesh.name === 'LayeredCliffRock' || gap < 330 + bounds.radius
    }
  }
}

function paintedLeaves() {
  const { uniforms, vertexShader, fragmentShader, defines } = gouache(0xffffff, 'leaves', true)
  return new THREE.ShaderMaterial({ uniforms, vertexShader, fragmentShader, defines, vertexColors: true, side: THREE.DoubleSide })
}

export function placeGLBInstancedFlora(scene: THREE.Object3D, floraRoot: Kit<'flora'>) {
  const spawn = library('flora', floraRoot)
  const prototypes = new Map(floraNames.map(name => [name, meshOf(spawn(name), name)]))
  const leaves = paintedLeaves(), paint = gouache(0xffffff, 'painted')
  const tall = new Set<Flora>(canopy)
  const random = seeded(24196)
  const batches = new Map<string, { name: Flora, island: Island, transforms: THREE.Matrix4[] }>()
  const transform = new THREE.Object3D()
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
  const trees: (Position & { scale: number })[] = []
  const tip = new THREE.Vector3()
  function plant(name: Flora, x: number, z: number, size: number, island: Island, yaw = random() * turn) {
    x = Math.fround(x)
    z = Math.fround(z)
    const tree = tall.has(name), rock = name === 'MossRock' || name === 'LayeredCliffRock'
    const roots = tips.get(name)!
    const radius = Math.max(tree ? 1 : .22, roots.radius * size)
    const drop = tree ? Math.min(.5, size * .49) : (rock ? .52 : .34) * size
    const site = validateGrounding(x, z, radius, drop)
    if (!site.ok || clearForExpansion({ x, z })) return false
    const u = Math.floor(x / 4), v = Math.floor(z / 4)
    if (tree) {
      if (!validateGrounding(x, z, .85, .55).ok) return false
      for (let i = u - 1; i <= u + 1; i++) for (let j = v - 1; j <= v + 1; j++) {
        if (grove.get(i * 512 + j)?.some(p => (x - p.x) ** 2 + (z - p.z) ** 2 < 3.8 ** 2)) return false
      }
    }
    transform.position.set(x, site.baseY, z)
    transform.scale.setScalar(size)
    transform.rotation.y = yaw
    transform.updateMatrix()
    for (const p of roots.points) {
      tip.copy(p).applyMatrix4(transform.matrix)
      if (tip.y >= terrainHeight(tip.x, tip.z) - .008) return false
    }
    if (tree) {
      const key = u * 512 + v
      if (!grove.has(key)) grove.set(key, [])
      grove.get(key)!.push({ x, z })
      trees.push({ x, z, y: site.baseY, scale: size })
    }
    const key = `${island}:${name}:${Math.floor(x / 64)}:${Math.floor(z / 64)}`
    if (!batches.has(key)) batches.set(key, { name, island, transforms: [] })
    batches.get(key)!.transforms.push(transform.matrix.clone())
    return true
  }
  for (const id of islandIds) {
    const island = islands[id], reach = island.radius * 1.08
    const count = Math.round(reach * reach * 3)
    for (let index = 0; index < count; index++) {
      const x = island.x + (random() * 2 - 1) * reach, z = island.z + (random() * 2 - 1) * reach
      const depth = shore(id, x, z)
      if (depth < 1.6 || islandLayout.reserved({ x, z }, id)) continue
      if (id === 'main' && (distance({ x, z }, islandLayout.buildings.court) < 15 ||
        (Math.abs(x - teaField.center) < teaField.halfWidth + 2 && z > teaField.north - 2 &&
          z < teaField.north + teaField.rows * teaField.spacing + 2))) continue
      const y = terrainHeight(x, z), roll = random()
      // Extra candidate passes fill gaps left by failed root rings. Keep the
      // understorey sparse and leave the salt fringe open to the sea.
      const understory = index % 4 === 0
      if (y > 174 || y < .48) continue
      if (id === 'reef' || depth < 5 || (depth < 22 && roll < .27)) {
        if (understory) plant(random() < .52 ? 'LayeredCliffRock' : 'MossRock', x, z, .6 + random() * .77, id)
      } else if (depth < 19 && roll < .82) {
        plant('CoastalPine', x, z, .74 + random() * .43, id, Math.atan2(island.z - z, x - island.x))
      } else if (roll < .16) {
        if (understory) plant('LushShrub', x, z, .68 + random() * .51, id)
      } else if (id === 'spring') {
        plant(y < 14 && roll < .39 ? 'HydrangeaBush' : 'WeepingSakura', x, z, .74 + .44 * random() + y / 400, id)
      } else if (id === 'autumn') {
        plant(roll < .89 - y * .0085 ? 'AutumnMaple' : 'GoldenGinkgo', x, z, .79 + random() * .5, id)
      } else if (y >= 115) {
        plant('SugiCedar', x, z, 1.08 + random() * .49, id)
      } else if (x < -43 && x > -154 && z > -183 && z < -50 && roll < .87) {
        plant('BambooClump', x, z, .85 + random() * .42, id)
      } else {
        plant(roll < .58 ? 'SummerCamphorA' : 'SummerCamphorB', x, z, .73 + random() * .48, id)
      }
    }
  }
  for (let row = 0; row < teaField.rows; row++) for (let column = -6; column <= 6; column++) {
    if (!column) continue
    const x = teaField.center + column * 1.52, z = teaField.north + row * teaField.spacing
    if (road(x, z).distance > 2) plant('TeaHedge', x, z, .96 + random() * .08, 'main', random() * .06 - .03)
  }
  for (let i = 0; i < steps.length; i += 3) for (const side of [-1, 1]) {
    for (let offset = 2; offset <= 6; offset += .5) {
      if (plant('HydrangeaBush', steps[i].x + offset * side, steps[i].z, .82, 'main')) break
    }
  }
  const meadow = sunflowerMeadow
  for (let dz = -meadow.halfDepth + .5; dz < meadow.halfDepth - .22; dz += .86) {
    for (let dx = -meadow.halfWidth + .5; dx < meadow.halfWidth - .22; dx += .94) {
      const x = meadow.x + dx + (random() - .5) * .42, z = meadow.z + dz + (random() - .5) * .42
      if (Math.abs(z - meadow.z - .61 * Math.sin(dx * .22)) < .98 || random() < .085) continue
      plant('Sunflower', x, z, .74 + random() * .52, 'main', -.92 - random() * .86)
    }
  }
  const meshes: THREE.InstancedMesh[] = []
  for (const batch of batches.values()) {
    const { name, island, transforms } = batch
    const mesh = new THREE.InstancedMesh(prototypes.get(name)!.geometry, tall.has(name) ? leaves : paint, transforms.length)
    mesh.name = name
    mesh.userData.island = island
    if (tall.has(name)) mesh.layers.enable(2)
    transforms.forEach((matrix, index) => mesh.setMatrixAt(index, matrix))
    mesh.instanceMatrix.needsUpdate = true
    mesh.computeBoundingSphere()
    if (tall.has(name)) mesh.boundingSphere!.radius += .24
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
  eye?: Point & { y?: number }
}

function nearby(site: Point, focus: Point | undefined, radius: number) {
  return !focus || (site.x - focus.x) ** 2 + (site.z - focus.z) ** 2 < radius ** 2
}

function signYaw(site: Point) {
  return distance(site, islandLayout.board) < 1 ? 0 : Math.PI
}

export function createGLBPropsFactory(propsRoot: Kit<'props'>) {
  const spawn = library('props', propsRoot)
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
    let previous = 0, aperture = 0
    function update(seconds: number, open: boolean) {
      const elapsed = Math.max(0, seconds - previous)
      previous = seconds
      aperture = THREE.MathUtils.damp(aperture, open ? 1 : 0, 9, elapsed)
      rotor.rotation.y = (rotor.rotation.y + elapsed * (.33 + aperture * 2.27)) % turn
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
    const boards = signs.filter(site => grounded(site)).map(site => place(scene, spawn('Signboard'), site, signYaw(site)))
    const sketches = easels.filter(site => grounded(site)).map(site => place(scene, spawn('SketchEasel'), site))
    const bells = docks.map(dock => place(scene, spawn('DockBell'), dock.bell, dock.direction < 0 ? Math.PI : 0))
    const chimes = winds.filter(site => grounded(site, 1.38)).map(site => place(scene, spawn('ChimeStand'), site))
    const buds = flowers.filter(site => grounded(site)).map(site => {
      const flower = pinwheel()
      place(scene, flower.root, site)
      return { ...flower, site }
    })
    const pickups = (sites.finds ?? []).map(site => ({
      site, root: place(scene, spawn('PuffFruit'), site),
    }))
    function update(seconds: number, state: GLBPropState = {}) {
      for (const bud of buds) bud.update(seconds, state.awake?.has(bud.site.id) ?? false)
      for (const { site, root } of pickups) {
        root.visible = !state.rewards?.has(site.id) && nearby(site, state.focus, 76)
        if (!root.visible) continue
        root.rotation.y = seconds * 1.58
        root.position.y = site.y + Math.sin(seconds * 2.35) * .157
        if (site.id === 'fruit-1') root.scale.setScalar(1.16 + .16 * Math.sin(seconds * 4))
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

export function placeGLBWildlifeAndHarbor(scene: THREE.Object3D, wildlifeRoot: Kit<'wildlife'>) {
  const spawn = library('wildlife', wildlifeRoot)
  const { buildings, signs, fishingBerths } = islandLayout
  const { post, tea, bath, fishery } = buildings
  const bay = { x: 15, z: islandLayout.docks[0].end }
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
  const perches = [
    ...[0, 1, 3, 4].map(index => {
      const site = signs[index], yaw = signYaw(site)
      return { x: site.x + .48 * Math.cos(yaw), y: site.y + 2.4045, z: site.z - .48 * Math.sin(yaw) }
    }),
    perch(scene, 'WeepingSakura', bath), perch(scene, 'WeepingSakura', buildings.ryokan),
    ...[.29, .73].map(fraction => perch(scene, 'HydrangeaBush', steps[Math.floor(fraction * steps.length)])),
  ]
  const birds = perches.map((site, index) => ({ site, root: place(scene, spawn('ShimaEnaga'), site, index * 2.4) }))
  const koi = Array.from({ length: 6 }, () => {
    const root = spawn('KoiFish')
    scene.add(root)
    return root
  })
  const boats = fishingBerths.map(site => place(scene, spawn('FishingSkiff'), site, site.yaw))
  place(scene, spawn('HarborDryRack'), islandLayout.anchor(fishery.x + 2, fishery.z + 4.5), -.16)

  function update(seconds: number, player: Point, song: number) {
    const air = seaBreeze(seconds)
    for (let index = 0; index < gulls.length; index++) {
      const { root, left, right, center } = gulls[index]
      const angle = seconds * .19 + index * 3.82, radius = 15 + index
      const sin = Math.sin(angle), cos = Math.cos(angle)
      root.position.set(center.x + sin * radius, (index < 10 ? 9 : islands.reef.peak + 4) + index % 6 * 2.2 + Math.sin(2 * angle), center.z + cos * 13)
      const joy = nearby(root.position, player, 45) ? song : 0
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
    birds.forEach(({ root, site }, index) => {
      const phase = (seconds + index * .53) % 2.35
      const hop = Math.sin(Math.min(1, phase / .38) * Math.PI)
      const sway = index === 4 || index === 5 ? .24 * Math.sin(site.y * .58 + seconds * 1.7 + site.x * .28 + site.z * .21) : 0
      root.position.set(site.x + air.x * sway, site.y + hop * .235, site.z + air.z * sway)
      root.rotation.y = index * 2.4 + Math.sin(seconds * 1.68 + index) * .48
      root.rotation.x = .16 * Math.sin(seconds * 5 + index) - hop * .24
    })
    for (let index = 0; index < koi.length; index++) {
      const fish = koi[index], pool = index < 3
      const angle = seconds * (.49 + .035 * index) + index * turn / 3
      const width = pool ? 2.55 : .77, depth = pool ? .76 : 1.1
      const dx = width * Math.sin(angle), dz = depth * Math.sin(2 * angle)
      const [cx, cz, level] = pool ? terraces.pool : [islandLayout.bridges[1].x, 187, 32.77]
      fish.position.set(cx + dx, level - .035 + .018 * Math.sin(angle * 3), cz + dz)
      fish.rotation.y = Math.atan2(width * Math.cos(angle), depth * 2 * Math.cos(2 * angle)) + .085 * Math.sin(seconds * 7 + index)
    }
    boats.forEach((boat, index) => {
      boat.position.y = .055 * Math.sin(seconds * 1.41 + index * 2.7)
      boat.rotation.x = .024 * Math.cos(seconds * 1.18 + index)
      boat.rotation.z = .067 * air.gust * Math.sin(seconds * 1.7 + index)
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
    wildlife(seconds, songAt, song)
  }
  return { architecture, flora, factory, props, update }
}
