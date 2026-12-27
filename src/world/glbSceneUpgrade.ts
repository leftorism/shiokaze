import * as THREE from 'three'
import { gouache } from '../render/pixelRenderer'
import { houseModels } from '../render/models'
import { seaBreeze } from './breeze'
import { clearForExpansion } from './expansionScene'
import * as islandLayout from './islandLayout'
import { distance, islandIds, islands, shore, steps, teaField, terrainHeight, terrainNormalY } from './islandTerrain'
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

function fitRoof(root: THREE.Object3D, site: Position, layout: Layout) {
  const footprint = layout.blockers.find(block => block.x === site.x && block.z === site.z)
  if (!footprint) throw new Error(`Missing collision footprint: ${root.name}`)
  const ridge = layout.walkingSurface(site.x, site.z) - site.y
  const mesh = meshOf(root, `${root.name}_Pigment`)
  const geometry = mesh.geometry.clone()
  geometry.computeBoundingBox()
  const finialHeight = geometry.boundingBox!.max.y - ridge
  const vertices = geometry.getAttribute('position')
  for (let index = 0; index < vertices.count; index++) {
    const overhang = Math.abs(vertices.getX(index)) - footprint.width / 2
    const height = vertices.getY(index)
    const end = THREE.MathUtils.smoothstep(overhang, 0, .5)
    const trim = end * Math.max(0, height - ridge + 1) * finialHeight / (1 + finialHeight)
    vertices.setY(index, THREE.MathUtils.clamp(height - trim, 0, ridge))
  }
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
  const benches = layout.benches.map(site => {
    const bench = spawn('ScenicBench')
    const foot = new THREE.Box3().setFromObject(bench).min.y
    return place(scene, bench, { ...site, y: site.y - foot }, Math.PI - site.yaw)
  })
  const bath = place(scene, spawn('HinokiBath'), buildings.bath)
  const parasol = place(scene, spawn('NodateParasol'), buildings.tea, Math.PI / 2)
  const wheel = place(scene, spawn('Waterwheel'), buildings.mill)
  wheel.position.add(new THREE.Vector3(0, 2.6, 3.22))
  const bankX = layout.bridges[0].x - 5.1, bankZ = layout.bridges[0].z - 3.2
  const shishi = place(scene, spawn('ShishiOdoshi'), { x: bankX, y: layout.ground(bankX, bankZ), z: bankZ })
  const tube = joint(shishi, 'ShishiOdoshiPivot')
  function update(seconds: number) {
    wheel.rotation.z = seconds * .47
    const phase = seconds % 5.6
    const fill = THREE.MathUtils.smoothstep(phase, 0, 3.45)
    const tip = THREE.MathUtils.smoothstep(phase, 3.45, 4.55)
    const drop = THREE.MathUtils.smoothstep(phase, 4.72, 5.02)
    const impact = Math.max(0, phase - 5.02)
    tube.rotation.z = .07 * fill + .71 * tip - .78 * drop + .095 * Math.abs(Math.sin(impact * 19)) * Math.exp(-impact * 10)
  }
  return { structures, bridges, benches, bath, parasol, wheel, shishi, tube, update }
}

const canopy = ['SummerCamphorA', 'SummerCamphorB', 'WeepingSakura', 'AutumnMaple', 'GoldenGinkgo', 'SugiCedar', 'BambooClump'] as const
const floraNames = [...canopy, 'LushShrub', 'TeaHedge', 'Sunflower', 'HydrangeaBush', 'MossRock'] as const
type Flora = typeof floraNames[number]

function paintedLeaves() {
  const { uniforms, vertexShader, fragmentShader, defines } = gouache(0xffffff, 'leaves', true)
  return new THREE.ShaderMaterial({ uniforms, vertexShader, fragmentShader, defines, vertexColors: true, side: THREE.DoubleSide })
}

export function placeGLBInstancedFlora(scene: THREE.Object3D, floraRoot: Kit<'flora'>) {
  const spawn = library('flora', floraRoot)
  const prototypes = new Map(floraNames.map(name => [name, meshOf(spawn(name), name)]))
  const leaves = paintedLeaves(), paint = gouache(0xffffff, 'painted')
  const tall = new Set<Flora>(canopy)
  const random = seeded(24196), scatter = seeded(83621)
  const planted = new Map<Island, Position[]>()
  const batches = new Map<string, { name: Flora, island: Island, transforms: THREE.Matrix4[] }>()
  const transform = new THREE.Object3D()
  const bamboo = prototypes.get('BambooClump')!.geometry.getAttribute('position')
  const roots: THREE.Vector3[] = [], foot = new THREE.Vector3()
  for (let index = 0; index < bamboo.count; index++) {
    if (bamboo.getY(index) < .001) roots.push(new THREE.Vector3().fromBufferAttribute(bamboo, index))
  }
  function plant(name: Flora, point: Position, size: number, island: Island, yaw = random() * turn) {
    if (name !== 'MossRock') {
      const court = islandLayout.buildings.court
      if (distance(point, court) < 16.5 || (point.x > court.x && point.x < court.x + 26 && Math.abs(point.z - court.z) < 6)) return false
      const threshold = name === 'LushShrub' || name === 'HydrangeaBush' ? .62 : .72
      if (terrainNormalY(point.x, point.z) < threshold) return false
    }
    if (tall.has(name) || name === 'LushShrub' || name === 'HydrangeaBush') {
      const points = planted.get(island)!
      const spacing = tall.has(name) ? 2.1 : .85
      if (points.some(other => Math.abs(other.x - point.x) < spacing && distance(other, point) < spacing)) return false
      points.push(point)
    }
    transform.position.copy(point)
    transform.scale.setScalar(size)
    transform.rotation.y = yaw
    transform.updateMatrix()
    if (name === 'BambooClump') {
      for (const root of roots) {
        foot.copy(root).applyMatrix4(transform.matrix)
        transform.position.y = Math.min(transform.position.y, terrainHeight(foot.x, foot.z) - .02)
      }
      transform.updateMatrix()
    }
    const key = `${island}:${name}:${Math.floor(point.x / 28)}:${Math.floor(point.z / 28)}`
    if (!batches.has(key)) batches.set(key, { name, island, transforms: [] })
    batches.get(key)!.transforms.push(transform.matrix.clone())
    return true
  }
  for (const id of islandIds) {
    const island = islands[id]
    planted.set(id, [])
    let autumnTrees = 0
    function reserved(x: number, z: number) {
      return islandLayout.reserved({ x, z }, id) || (id === 'main' && (
        (Math.abs(x - teaField.center) < teaField.halfWidth + 1 && z > -1 && z < 13) || (Math.abs(x) < 40 && z > 59)))
    }
    function scatterPlant(name: Flora, point: Position, size: number) {
      const yaw = random() * turn
      if (plant(name, point, size, id, yaw)) return true
      const attempts = id !== 'main' ? 60 : name === 'BambooClump' ? 36 : 5
      for (let attempt = 0; attempt < attempts; attempt++) {
        const x = point.x + (scatter() - .5) * 21, z = point.z + (scatter() - .5) * 21
        if (shore(id, x, z) < 2.8 || reserved(x, z)) continue
        const y = terrainHeight(x, z)
        if (y < 1 || y > 99) continue
        if (plant(name, { x, y, z }, size, id, yaw)) return true
      }
      return false
    }
    for (let index = 0; index < (id === 'main' ? 1850 : 370); index++) {
      const x = island.x + (random() * 2 - 1) * island.radius
      const z = island.z + (random() * 2 - 1) * island.radius
      const depth = shore(id, x, z)
      if (depth < .2 || reserved(x, z)) continue
      const y = terrainHeight(x, z)
      if (depth < 3.4 || id === 'reef') {
        if (id === 'reef' && (depth > 4 || depth < 2.1)) continue
        plant('MossRock', { x, y: y - .18, z }, .4 + random(), id)
      } else if (x < -46 && x > -84 && z > -62 && z < 1) {
        scatterPlant('BambooClump', { x, y, z }, .82 + random() * .54)
      } else if (index % 3 && y > 2 && y < 99) {
        const species = id === 'spring' ? 'WeepingSakura' : id === 'autumn' ? (autumnTrees % 2 ? 'AutumnMaple' : 'GoldenGinkgo')
          : y > 63 ? 'SugiCedar' : random() < .5 ? 'SummerCamphorA' : 'SummerCamphorB'
        if (scatterPlant(species, { x, y, z }, .69 + random() * .81) && id === 'autumn') autumnTrees++
      } else scatterPlant('LushShrub', { x, y, z }, .72 + random() * .52)
    }
  }
  for (let row = 0; row < teaField.rows; row++) for (let column = -5; column <= 5; column++) {
    if (!column) continue
    const x = teaField.center + column * 1.52, z = teaField.north + row * teaField.spacing
    if (!islandLayout.reserved({ x, z }, 'main')) plant('TeaHedge', islandLayout.anchor(x, z), .96 + random() * .08, 'main', random() * .06 - .03)
  }
  for (let index = 1; index < steps.length; index++) {
    const from = steps[index - 1], to = steps[index]
    const angle = Math.atan2(to.x - from.x, to.z - from.z)
    for (const side of [-1, 1]) for (let offset = 3.25; offset <= 7; offset += .45) {
      const x = to.x + side * offset * Math.cos(angle), z = to.z - side * offset * Math.sin(angle)
      if (islandLayout.reserved({ x, z }, 'main')) continue
      if (plant('HydrangeaBush', islandLayout.anchor(x, z), .75 + random() * .26, 'main')) break
    }
  }
  for (const side of [-1, 1]) for (let row = 0; row < 13; row++) for (let column = 0; column < 19; column++) {
    const x = side * (24 + column * .88 + random() * .62), z = 60 + row * .79 + random() * .55
    if (islandLayout.reserved({ x, z }, 'main')) continue
    const y = terrainHeight(x, z)
    if (y >= .7) plant('Sunflower', { x, y, z }, .69 + random() * .7, 'main', random() * 1.62 - .95)
  }
  const meshes: THREE.InstancedMesh[] = []
  for (const batch of batches.values()) {
    const { name, island } = batch
    // Trim after scattering so a new visitor doesn't reseed the entire forest.
    const transforms = batch.transforms.filter(matrix => !clearForExpansion(foot.setFromMatrixPosition(matrix)))
    if (!transforms.length) continue
    const mesh = new THREE.InstancedMesh(prototypes.get(name)!.geometry, tall.has(name) ? leaves : paint, transforms.length)
    mesh.name = name
    mesh.userData.island = island
    if (tall.has(name)) mesh.layers.enable(1)
    transforms.forEach((matrix, index) => mesh.setMatrixAt(index, matrix))
    mesh.instanceMatrix.needsUpdate = true
    mesh.computeBoundingSphere()
    if (tall.has(name)) mesh.boundingSphere!.radius += .24
    scene.add(mesh)
    meshes.push(mesh)
  }
  return meshes
}

type PropName = 'Signboard' | 'SketchEasel' | 'DockBell' | 'PinwheelFlower' | 'ChimeStand' | 'PuffFruit'
  | 'SilverPlume' | 'AmberPinecone' | 'SeaGlass' | 'TreasureChest' | 'HagoitaPaddle' | 'Shuttlecock' | 'BreezeRing'
type Pickup = Position & { id: string, pile?: string }
export interface GLBPropSites {
  finds?: readonly Pickup[]
  shards?: readonly Pickup[]
  cones?: readonly Pickup[]
  chests?: readonly Position[]
}
export interface GLBPropState {
  awake?: ReadonlySet<string>
  collected?: ReadonlySet<string>
  rewards?: ReadonlySet<string>
  opened?: ReadonlySet<string>
  popAge?(pile: string, seconds: number): number
  focus?: Point
}

function nearby(site: Point, focus: Point | undefined, radius: number) {
  return !focus || (site.x - focus.x) ** 2 + (site.z - focus.z) ** 2 < radius ** 2
}

function signYaw(site: Point) {
  return Math.abs(site.x) > 100 ? Math.PI : Math.atan2(site.x, site.z + 32)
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

  function chest(parent: THREE.Object3D, site: Position, yaw = 0) {
    return place(parent, spawn('TreasureChest'), site, yaw)
  }

  function breezeRing(parent: THREE.Object3D, target: Position & { yaw: number, radius: number }) {
    const ring = place(parent, spawn('BreezeRing'), target, -target.yaw)
    ring.scale.setScalar(target.radius)
    return ring
  }

  function pinecones(parent: THREE.Object3D, sites: readonly Pickup[]) {
    const original = meshOf(spawn('AmberPinecone'), 'AmberPinecone_Pigment')
    const mesh = new THREE.InstancedMesh(original.geometry, original.material, sites.length)
    mesh.name = 'AmberPinecone'
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage)
    const dummy = new THREE.Object3D()
    const bounds = new THREE.Box3()
    for (const site of sites) bounds.expandByPoint(dummy.position.copy(site))
    mesh.boundingSphere = bounds.expandByScalar(2).getBoundingSphere(new THREE.Sphere())
    parent.add(mesh)
    function update(seconds: number, state: GLBPropState = {}) {
      mesh.count = 0
      for (let index = 0; index < sites.length; index++) {
        const item = sites[index]
        if (state.collected?.has(item.id) || (item.pile && !state.opened?.has(item.pile)) || !nearby(item, state.focus, 52)) continue
        const age = item.pile ? state.popAge?.(item.pile, seconds) : undefined
        const rise = age !== undefined && age >= 0 && age < .65 ? 1.55 * Math.sin(age / .65 * Math.PI) : 0
        const phase = seconds * 2.4 + index
        dummy.position.set(item.x, item.y + .086 * Math.sin(phase) + rise, item.z)
        dummy.rotation.y = phase
        dummy.updateMatrix()
        mesh.setMatrixAt(mesh.count++, dummy.matrix)
      }
      mesh.instanceMatrix.needsUpdate = true
    }
    update(0)
    return { mesh, update }
  }

  function placeProps(scene: THREE.Object3D, sites: GLBPropSites = {}) {
    const { signs, easels, docks, flowers, winds, buildings } = islandLayout
    const boards = signs.map(site => place(scene, spawn('Signboard'), site, signYaw(site)))
    const sketches = easels.map(site => place(scene, spawn('SketchEasel'), site))
    const bells = docks.map(dock => place(scene, spawn('DockBell'), dock.bell, dock.direction < 0 ? Math.PI : 0))
    const chimes = winds.map(site => place(scene, spawn('ChimeStand'), site))
    const buds = flowers.map(site => {
      const flower = pinwheel()
      place(scene, flower.root, site)
      return { ...flower, site }
    })
    const cave = buildings.cave
    const chests = [chest(scene, { ...cave, z: cave.z + .9 }, Math.PI), ...(sites.chests ?? []).map(site => chest(scene, site))]
    const cones = sites.cones?.length ? pinecones(scene, sites.cones) : undefined
    const pickups = [
      ...(sites.finds ?? []).map(site => ({ site, root: place(scene, spawn(site.id === 'silver-2' ? 'SilverPlume' : 'PuffFruit'), site), shard: false })),
      ...(sites.shards ?? []).map(site => ({ site, root: place(scene, spawn('SeaGlass'), site), shard: true })),
    ]
    function update(seconds: number, state: GLBPropState = {}) {
      for (const bud of buds) bud.update(seconds, state.awake?.has(bud.site.id) ?? false)
      cones?.update(seconds, state)
      for (const { site, root, shard } of pickups) {
        root.visible = !(shard ? state.collected : state.rewards)?.has(site.id) && nearby(site, state.focus, shard ? 52 : 76)
        if (!root.visible) continue
        root.rotation.y = seconds * 1.58
        root.position.y = site.y + Math.sin(seconds * 2.35) * .157
        if (site.id === 'fruit-1') root.scale.setScalar(1.16 + .16 * Math.sin(seconds * 4))
      }
    }
    return { boards, sketches, bells, chimes, buds, chests, cones, pickups, update }
  }
  return { create, pinwheel, chest, breezeRing, pinecones, place: placeProps }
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
  const bay = { x: 15, z: 80 }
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
    perch(scene, 'WeepingSakura', { x: -144, z: 95 }), perch(scene, 'WeepingSakura', { x: -142, z: 109 }),
    ...[.29, .73].map(fraction => perch(scene, 'HydrangeaBush', steps[Math.floor(fraction * steps.length)])),
  ]
  const birds = perches.map((site, index) => ({ site, root: place(scene, spawn('ShimaEnaga'), site, index * 2.4) }))
  const koi = Array.from({ length: 6 }, () => {
    const root = spawn('KoiFish')
    scene.add(root)
    return root
  })
  const boats = fishingBerths.map(site => place(scene, spawn('FishingSkiff'), site, site.yaw))
  place(scene, spawn('HarborDryRack'), islandLayout.anchor(fishery.x + 3, fishery.z + 12.6), -.16)

  function update(seconds: number, player: Point, song: number) {
    const air = seaBreeze(seconds)
    for (let index = 0; index < gulls.length; index++) {
      const { root, left, right, center } = gulls[index]
      const angle = seconds * .19 + index * 3.82, radius = 15 + index
      const sin = Math.sin(angle), cos = Math.cos(angle)
      root.position.set(center.x + sin * radius, (index < 10 ? 9 : 25) + index % 6 * 2.2 + Math.sin(2 * angle), center.z + cos * 13)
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
      const width = pool ? 2.55 : 1.65, depth = .66 + .075 * (index % 3)
      const dx = width * Math.sin(angle), dz = depth * Math.sin(2 * angle)
      const water = pool ? 30.01 + .18 * Math.sqrt(1 - (dx / 4.89) ** 2 - ((dz - 1.8) / 4.6) ** 2) : 0
      fish.position.set((pool ? -72 : 161.9) + dx, water - .025 + .018 * Math.sin(angle * 3), (pool ? -28.8 : 90.5) + dz)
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
  const casters = flora.filter(mesh => mesh.layers.isEnabled(1))
  const factory = createGLBPropsFactory(kits)
  const props = factory.place(scene, sites)
  const wildlife = placeGLBWildlifeAndHarbor(scene, kits)
  function update(seconds: number, songAt: Point, song: number, state?: GLBPropState) {
    for (const mesh of casters) {
      const center = mesh.boundingSphere!.center
      if (!state?.focus || (center.x - state.focus.x) ** 2 + (center.z - state.focus.z) ** 2 <= 92 ** 2)
        mesh.layers.enable(1)
      else mesh.layers.disable(1)
    }
    architecture.update(seconds)
    props.update(seconds, state)
    wildlife(seconds, songAt, song)
  }
  return { architecture, flora, factory, props, update }
}
