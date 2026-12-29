import * as THREE from 'three'
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js'
import { batch, beam, box, group, oval, part, rock, pole, seeded, sheet } from './model'
import type { Parent, XYZ } from './model'
import { model, joint } from '../render/models'
import { daylight } from './daylightMoods'
import { computeRiverSections, inMillFlume, sampleEcology, type EcologySample } from './ecologyField'
import { gouache, noiseGLSL, time } from '../render/pixelRenderer'
import { seaBreeze } from './breeze'
import { benches, breakwater, buildings, DECK, docks, lanterns, lookout, seaGate, seaArchPillars, waystones } from './islandLayout'
import { aqueductPath, millFeeder, bambooCreek, mapleCreek, mix, steps, terrainHeight, terraces, validateGrounding, waterfallTiers } from './islandTerrain'
import type { Point, Position } from './islandTerrain'
import * as archipelago from './archipelagoV2'

// Both revisions of the terrain can feed the renderer during the map migration.
const arch = archipelago as Record<string, any>
type Spring = Position & { radius?: number; grottoYaw?: number }
export const springSource: Spring = arch.springSource ?? bambooCreek[0]
export const estuaryTiers: typeof waterfallTiers = arch.estuaryTiers ?? []
export const westEstuary: Position[] = arch.westEstuary ?? []
const mapleSpring: Spring = arch.mapleSpring ?? mapleCreek[0]
export const onsenSource: Position = arch.onsenSource ?? archipelago.anchor(buildings.bath.x + 3.1, buildings.bath.z - 3.3)

const timber = 0x965334, walnut = 0x643f31, honey = 0xd99046, vermilion = 0xe7411c, milk = 0xfff2cf
const random = seeded(741)
const at = (parent: Parent, point: Position) => group(parent, point.x, point.y, point.z)

function torii(parent: Parent, x: number, y: number, z: number, scale: number, raw = false, yaw = raw ? Math.PI / 2 : -.58) {
  const root = model('landmarks', 'Torii', parent)
  root.position.set(x, y, z)
  root.scale.setScalar(scale)
  root.rotation.y = yaw
  joint(root, 'Cypress').traverse(node => {
    if (node instanceof THREE.Mesh) node.material = gouache(raw ? 0xbd824a : vermilion, 'painted')
  })
}

// Return the same post cap to both the pier builder and the sleeping gulls.
export function pierPiling(dock: typeof docks[number], side: number, run: number) {
  const x = dock.x + side * 1.91, z = dock.start + dock.direction * run
  return { x, z, y: DECK + .805 + .065 * Math.sin(13.7 * x + 2.64 * z) }
}

function piers(parent: Parent, scene: Parent) {
  const module = joint(model('landmarks', 'TimberPierModule'), 'TimberPierModule_Pigment') as THREE.Mesh
  const count = docks.reduce((n, dock) => n + Math.ceil(Math.abs(dock.end - dock.start) / 4), 0)
  const deck = new THREE.InstancedMesh(module.geometry, module.material, count)
  deck.name = 'TimberPierModule'
  deck.layers.enable(1)
  let index = 0
  for (const dock of docks) {
    const length = Math.abs(dock.end - dock.start)
    // The GLB carries its own submerged piles. Only the mooring hardware
    // above the gunwales is separate, so the berth can stay fully open.
    for (let run = 0; run < length; run += 4) {
      const span = Math.min(4, length - run)
      const z = dock.start + dock.direction * (run + span / 2)
      deck.setMatrixAt(index++, new THREE.Matrix4().makeScale(1, 1, span / 4).setPosition(dock.x, DECK, z))
    }
    for (const side of [-1, 1]) {
      let previous: XYZ | undefined
      for (let i = 0; i <= Math.ceil(length / 4); i++) {
        const run = Math.min(i * 4, length)
        const { x, z, y: high } = pierPiling(dock, side, run)
        if (side > 0 && Math.abs(z - dock.berth.z) < .01) { previous = undefined; continue }
        pole(parent, timber, x, (DECK + high - .24) / 2, z, .133, high - DECK + .24, .93, 12)
        pole(parent, 0xf3c17f, x, high, z, .119, .017)
        for (let band = 0; band < 3; band++) pole(parent, 0xecca87, x, high - .12 - band * .055, z, .145, .049)
        const end: XYZ = [x, high - .17, z]
        if (previous) {
          const from = previous
          const gap = Math.abs((z + from[2]) / 2 - dock.berth.z)
          if (side < 0 || (gap >= 3.5 && Math.abs((z + from[2]) / 2 - dock.end) > 2)) {
            const point = (t: number): XYZ => [x, mix(from[1], end[1], t) - .22 * Math.sin(Math.PI * t), mix(from[2], z, t)]
            for (let j = 0; j < 8; j++) beam(parent, 0xf2d295, point(j / 8), point((j + 1) / 8), .032)
          }
        }
        previous = end
      }
    }
  }
  deck.computeBoundingSphere()
  scene.add(deck)
}

// These are already painted GLB instances. Passing them through batch()
// would replace the atlas material and collapse all their transforms.
type BankPlant = 'LayeredCliffRock' | 'MossRock' | 'HydrangeaBush' | 'LushShrub'
export function rockTint(color: THREE.Color, field: EcologySample) {
  const coast = field.island === 'reef' || field.biome === 'coastal_dune'
  const wet = field.moisture
  return coast ? color.setRGB(1.11, .96, .93) : color.setRGB(.98 - .1 * wet, 1, 1.015 + .055 * wet)
}

// Index the transformed triangles, not samples of their heights. Each column
// retains all layers and the exact silhouette, even for nearly vertical faces.
const resolution = 16
function stoneMesh(vertices: Float32Array, indices: ArrayLike<number>, origin: THREE.Vector3,
  bounds: THREE.Box3): archipelago.StoneMesh {
  const { min, max } = bounds
  const sx = resolution / (max.x - min.x), sz = resolution / (max.z - min.z)
  const col = (x: number) => archipelago.clamp(Math.floor((x - min.x) * sx), 0, resolution - 1)
  const row = (z: number) => archipelago.clamp(Math.floor((z - min.z) * sz), 0, resolution - 1)
  const cells = Array.from({ length: resolution ** 2 }, () => [] as number[])
  for (let i = 0; i < indices.length; i += 3) {
    const a = 3 * indices[i], b = 3 * indices[i + 1], c = 3 * indices[i + 2]
    const left = col(Math.min(vertices[a], vertices[b], vertices[c]))
    const right = col(Math.max(vertices[a], vertices[b], vertices[c]))
    const back = row(Math.min(vertices[a + 2], vertices[b + 2], vertices[c + 2]))
    const front = row(Math.max(vertices[a + 2], vertices[b + 2], vertices[c + 2]))
    for (let j = back; j <= front; j++) for (let k = left; k <= right; k++) cells[j * resolution + k].push(i)
  }
  const offsets = new Uint32Array(cells.length + 1)
  for (let i = 0; i < cells.length; i++) offsets[i + 1] = offsets[i] + cells[i].length
  const faces = indices.length <= 65535 ? new Uint16Array(offsets[cells.length]) : new Uint32Array(offsets[cells.length])
  cells.forEach((cell, i) => faces.set(cell, offsets[i]))

  function column(x: number, z: number, level = -Infinity) {
    x -= origin.x
    z -= origin.z
    if (x < min.x || x > max.x || z < min.z || z > max.z) return
    const cell = row(z) * resolution + col(x)
    let top = -Infinity, normalY = 0, winding = 0
    for (let i = offsets[cell]; i < offsets[cell + 1]; i++) {
      const f = faces[i], a = 3 * indices[f], b = 3 * indices[f + 1], c = 3 * indices[f + 2]
      const ax = vertices[a], ay = vertices[a + 1], az = vertices[a + 2]
      const u = vertices[b] - ax, v = vertices[b + 2] - az, r = vertices[c] - ax, t = vertices[c + 2] - az
      const det = u * t - v * r
      if (Math.abs(det) < 1e-12) continue
      const s = ((x - ax) * t - (z - az) * r) / det, h = ((z - az) * u - (x - ax) * v) / det
      if (s < -1e-8 || h < -1e-8 || s + h > 1.00000001) continue
      const by = vertices[b + 1] - ay, cy = vertices[c + 1] - ay
      const y = origin.y + ay + s * by + h * cy
      if (y >= level) winding += Math.sign(det)
      if (y <= top) continue
      top = y
      normalY = Math.abs(det) / Math.hypot(det, by * t - cy * v, u * cy - r * by)
    }
    if (top > -Infinity) return { top, normalY, inside: winding !== 0 }
  }

  // Clip each face against the two horizontal planes. The nearest point of
  // its XZ projection lies on an original edge or on one of the two cuts.
  function contact(x: number, z: number, low: number, high: number, radius: number) {
    if (high < origin.y + min.y || low > origin.y + max.y ||
      x < origin.x + min.x - radius || x > origin.x + max.x + radius ||
      z < origin.z + min.z - radius || z > origin.z + max.z + radius) return
    const hit = column(x, z, low)
    if (hit?.inside || (hit && hit.top >= low && hit.top <= high)) return { nx: 0, nz: 0 }
    x -= origin.x
    z -= origin.z
    low -= origin.y
    high -= origin.y
    const left = col(x - radius), right = col(x + radius), back = row(z - radius), front = row(z + radius)
    let best = radius * radius, nx = 0, nz = 0
    let count = 0, firstX = 0, firstZ = 0, lastX = 0, lastZ = 0
    function point(px: number, pz: number) {
      if (!count++) { firstX = px; firstZ = pz }
      else {
        const dx = px - lastX, dz = pz - lastZ
        const t = archipelago.clamp(((x - lastX) * dx + (z - lastZ) * dz) / (dx * dx + dz * dz || 1), 0, 1)
        const u = x - lastX - t * dx, v = z - lastZ - t * dz, d2 = u * u + v * v
        if (d2 < best) { best = d2; nx = u; nz = v }
      }
      lastX = px
      lastZ = pz
    }
    function edge(a: number, b: number) {
      const ay = vertices[a + 1], by = vertices[b + 1]
      if (Math.max(ay, by) < low || Math.min(ay, by) > high) return
      const ax = vertices[a], az = vertices[a + 2], dx = vertices[b] - ax, dz = vertices[b + 2] - az
      if (ay >= low && ay <= high) point(ax, az)
      else {
        const t = (archipelago.clamp(ay, low, high) - ay) / (by - ay)
        point(ax + dx * t, az + dz * t)
      }
      if (by < low || by > high) {
        const t = (archipelago.clamp(by, low, high) - ay) / (by - ay)
        point(ax + dx * t, az + dz * t)
      }
    }
    for (let j = back; j <= front; j++) for (let k = left; k <= right; k++) {
      const cell = j * resolution + k
      for (let i = offsets[cell]; i < offsets[cell + 1]; i++) {
        const f = faces[i], a = 3 * indices[f], b = 3 * indices[f + 1], c = 3 * indices[f + 2]
        if (Math.max(vertices[a + 1], vertices[b + 1], vertices[c + 1]) < low ||
          Math.min(vertices[a + 1], vertices[b + 1], vertices[c + 1]) > high) continue
        count = 0
        edge(a, b)
        edge(b, c)
        edge(c, a)
        if (count) point(firstX, firstZ)
      }
    }
    if (best < radius * radius) {
      const d = Math.sqrt(best) || 1
      return { nx: nx / d, nz: nz / d }
    }
  }
  return { column, contact, low: origin.y + min.y, high: origin.y + max.y }
}

export function registerRockInstance(geometry: THREE.BufferGeometry, world: THREE.Matrix4, tea = false) {
  const m = world.elements, yaw = Math.atan2(-m[2], m[0]), c = Math.cos(yaw), s = Math.sin(yaw)
  const p = geometry.getAttribute('position'), tip = new THREE.Vector3()
  const origin = new THREE.Vector3().setFromMatrixPosition(world), bounds = new THREE.Box3()
  const vertices = new Float32Array(3 * p.count)
  let left = Infinity, right = -Infinity, front = -Infinity, back = Infinity
  for (let i = 0; i < p.count; i++) {
    tip.fromBufferAttribute(p, i).applyMatrix4(world).sub(origin)
    tip.set(Math.fround(tip.x), Math.fround(tip.y), Math.fround(tip.z))
    tip.toArray(vertices, 3 * i)
    bounds.expandByPoint(tip)
    const u = tip.x * c - tip.z * s, v = tip.x * s + tip.z * c
    left = Math.min(left, u)
    right = Math.max(right, u)
    back = Math.min(back, v)
    front = Math.max(front, v)
  }
  const u = (left + right) / 2, v = (back + front) / 2
  const center = { x: origin.x + u * c + v * s, z: origin.z + v * c - u * s }
  const indices = geometry.index?.array ?? Uint32Array.from({ length: p.count }, (_, i) => i)
  return archipelago.registerRock(center, (right - left) / 2, (front - back) / 2, yaw,
    stoneMesh(vertices, indices, origin, bounds), tea)
}

export function plantInstances(parent: Parent, name: BankPlant, matrices: THREE.Matrix4[], shadow = true) {
  if (!matrices.length) return
  const asset = model('flora', name) as THREE.Mesh
  const rock = name === 'MossRock' || name === 'LayeredCliffRock'
  parent.updateWorldMatrix(true, false)
  const world = new THREE.Matrix4(), fields: EcologySample[] = []
  const accepted = matrices.filter(matrix => {
    // InstancedMesh stores the local transform as Float32, including translation.
    world.fromArray(matrix.elements.map(Math.fround)).premultiply(parent.matrixWorld)
    const x = world.elements[12], z = world.elements[14]
    if (!archipelago.clearForScatter(x, z)) return false
    if (rock) {
      if (!registerRockInstance(asset.geometry, world)) return false
      fields.push(sampleEcology(x, z))
    }
    return true
  })
  if (!accepted.length) return
  const geometry = new THREE.BufferGeometry()
  geometry.setIndex(asset.geometry.index)
  for (const [key, attribute] of Object.entries(asset.geometry.attributes)) geometry.setAttribute(key, attribute)
  const mesh = new THREE.InstancedMesh(geometry, asset.material, accepted.length)
  mesh.name = name
  if (shadow) mesh.layers.enable(1)
  accepted.forEach((matrix, i) => mesh.setMatrixAt(i, matrix))
  if (rock) {
    const ground = new THREE.InstancedBufferAttribute(new Float32Array(accepted.length * 3), 3)
    const tint = new THREE.Color()
    geometry.setAttribute('instanceGround', ground)
    fields.forEach((field, i) => {
      ground.setXYZ(i, ...field.groundPigment)
      mesh.setColorAt(i, rockTint(tint, field))
    })
    mesh.instanceColor!.needsUpdate = true
  }
  mesh.computeBoundingSphere()
  parent.add(mesh)
}

function landmark(scene: Parent, name: string, site: Position, scale = 1) {
  const root = model('landmarks', name, scene)
  root.position.copy(site)
  if (name === 'StoneLantern') root.position.y -= .02
  root.scale.setScalar(scale)
  root.traverse(node => {
    if (node instanceof THREE.Mesh && !node.material.transparent) node.layers.enable(1)
  })
  return root
}
// Embedded slabs have only a finger-width of relief. Keep the original
// walking surface and the clear aisle between the belfry's four uprights.
function shrineWalk(scene: Parent) {
  const path = group(scene)
  path.name = 'CeladonPilgrimagePath'
  path.userData.noReflect = true
  const rng = seeded(8841)
  const stone = new THREE.CylinderGeometry(.95, 1, 1, 8)
  const colors = [0x92a99d, 0xa4b6a4, 0x859d97, 0xa7b5ae, 0x81978c]
  function paving(x: number, z: number, w: number, d: number, yaw: number) {
    const y = terrainHeight(x, z)
    const slab = part(path, stone, colors[Math.floor(rng() * colors.length)], [x, y - .074, z], [w, .21, d])
    slab.rotation.y = yaw + (rng() - .5) * .25
    if (rng() < .42) rock(path, 0x83954a, x + .53 * w, y + .026, z + .36 * d, w * .29, .018, d * .24)
  }
  for (let j = 0; j < 12; j++) {
    const z = -170.7 + j * .84, x = 14 + Math.max(0, -161 - z) * .37
    paving(x, z, .89 + rng() * .29, .45, -.35)
  }
  for (let j = 0; j < 9; j++) paving(6.25 + j * .86, -161, .46, .93, 0)
  for (let j = 0; j < 15; j++) {
    const t = j / 15
    paving(14 - 8.1 * t * t, -160.1 + 11.1 * t, .82, .47 + t * .24, -Math.atan(1.46 * t))
  }
  batch(path)
  const jizo = landmark(scene, 'Jizo', archipelago.summitJizo)
  jizo.rotation.y = 2.16
  jizo.userData.noReflect = true
  const rope = group(scene, buildings.tower.x, buildings.tower.y, buildings.tower.z + 2.99)
  rope.name = 'SummitShimenawa'
  rope.userData.noReflect = true
  const line = (t: number): XYZ => [6.64 * (t - .5), 5.33 - .68 * Math.sin(Math.PI * t), 0]
  for (let i = 0; i < 24; i++) {
    beam(rope, i % 2 ? 0xe2b765 : 0xc78f4d, line(i / 24), line((i + 1) / 24), .092)
    if (i % 4 !== 2) continue
    const [x, y] = line(i / 24)
    pole(rope, 0xcfa05e, x, y - .21, 0, .047, .41, 1.66)
    for (let j = 0; j < 4; j++)
      box(rope, j % 2 ? 0xfff4ce : 0xfffbee, x + (j % 2) * .074, y - .15 - j * .126, .084 + j * .004,
        .126, .218, .019).rotation.z = j % 2 ? -.65 : .65
  }
  batch(rope, true)
}

// Fan each frond out from a shared root. The same small undergrowth can
// hang over a wall cap or spread across a wet stone at the waterline.
function fern(parent: Parent, x: number, y: number, z: number, size: number, yaw: number) {
  const tuft = group(parent, x, y, z)
  tuft.rotation.y = yaw
  tuft.scale.setScalar(size)
  for (let j = 0; j < 7; j++) {
    const a = j * 2.4, s = Math.sin(a), c = Math.cos(a)
    const r = .31 + .088 * Math.cos(j * 4), h = .33 + .14 * Math.sin(j * 5)
    const leaf = oval(tuft, [0x397448, 0x68973d, 0x93b84a][j % 3], s * r * .5, h * .44, c * r * .5,
      .066, Math.hypot(r, h) * .57, .032)
    leaf.rotation.set(Math.atan2(r, h), a, 0, 'YXZ')
    const tip = rock(tuft, j % 2 ? 0x82a646 : 0x629445, s * r * 1.16, h * .82, c * r * 1.16, .054, .17, .023)
    tip.rotation.set(1.93, a, 0, 'YXZ')
  }
}

function gardenWall(scene: Parent) {
  const root = group(scene)
  root.name = 'MeadowMossWall'
  root.userData.noReflect = true
  const block = new RoundedBoxGeometry(1, 1, 1, 1, .085)
  const rng = seeded(416)
  const moss = model('flora', 'MossRock') as THREE.Mesh
  // The facing follows the collision triangle. Break joints between courses
  // and leave the middle grip line flush, with moss growing at the ends.
  for (let j = 0; j < 6; j++) {
    const z = 11 - (j + .5) / 6
    for (let x = 62 + (j % 2) * .49; x < 74; ) {
      const span = Math.min(.84 + rng() * .68, 74 - x)
      const cx = x + span / 2, y = terrainHeight(cx, z)
      const edge = Math.abs(cx - 68) > 1.26
      const brick = part(root, block, [0x7c8870, 0x92997b, 0x99a88a, 0x798678][Math.floor(4 * rng())],
        [cx, y, z - .086], [Math.max(.01, span - .014), .45, edge ? .31 : .22])
      brick.rotation.x = -.37
      if (edge && (j === 5 || rng() < .36))
        rock(root, j === 5 ? 0x89a544 : 0x63863b, cx, y + .177, z + .025, span * .43, .093, .119)
      x += span
    }
  }
  // Rounded returns tuck back into the slope. Keep the crest and the
  // traverse at z=9.5 clear, including the middle grip probe.
  for (const side of [-1, 1]) {
    const edge = 68 + side * 6
    for (let j = 0; j < 4; j++) {
      const x = edge + side * (.19 + rng() * .19), z = 11.03 - j * .284
      const y = terrainHeight(x, z) + .15
      // Bake the MossRock silhouette into the non-blocking wall batch.
      part(root, moss.geometry, j % 2 ? 0x717d6a : 0x838c74, [x, y - .19, z - .13], [1.14 - j * .061, .69, .91])
        .rotation.y = j * 2.4
      rock(root, 0x73923d, x, y + .32, z + .04, .83 - .064 * j, .237, .53)
      fern(root, x + side * .1, y + .38, z + .27, .82 + rng() * .4, j)
      for (let k = 0; k < 3; k++) {
        const bx = x + side * (.58 + .34 * k), bz = z + .18 * Math.sin(j + k)
        const by = terrainHeight(bx, bz)
        oval(root, [0x446f42, 0x608540, 0x86a54b][k], bx, by + .12, bz, .66, .52 - k * .066, .57)
      }
    }
  }
  for (let i = 0; i < 34; i++) {
    const x = 37 + i * .93, z = 8.63 + .075 * Math.sin(.72 * i)
    part(root, block, i % 3 ? 0x96a385 : 0xb8b8a0, [x, terrainHeight(x, z) - .064, z], [.9, .24, .32])
      .rotation.y = .08 * Math.sin(i)
  }
  batch(root, true)
}

function cottageSteps(scene: Parent) {
  const root = at(scene, buildings.post)
  root.name = 'PostalDoorstep'
  root.userData.noReflect = true
  for (let i = 0; i < 3; i++)
    rock(root, [0xa1a893, 0x8d9b91, 0xbab8a0][i], .1 * Math.sin(i * 4), -.042, 4.75 + i * .71, 1.14 - i * .1, .089, .46)
  const pot = group(root, 2.36, .375, 3.27)
  pole(pot, 0xb65932, 0, .191, 0, .21, .38, 1.32)
  pole(pot, 0xe68e59, 0, .39, 0, .292, .081)
  pole(pot, 0x64483a, 0, .43, 0, .26, .018)
  for (let i = 0; i < 3; i++) {
    const x = (i - 1) * .13
    beam(pot, 0xb2a151, [x, .42, 0], [x * 2, 1.56, 0], .014)
    for (let j = 0; j < 5; j++) {
      const y = .51 + j * .19, dx = x * (1 + .2 * j) + .06 * Math.sin(i + j * 4)
      oval(pot, j % 2 ? 0x528749 : 0x82a940, dx, y, .04, .123, .052, .093).rotation.z = Math.sin(j * 2.1)
      if ((i + j) % 3 === 1) {
        pole(pot, i === 2 ? 0xa578be : 0x6865b2, dx, y + .05, .152, .022, .13, 4.4, 7).rotation.x = 1.15
        oval(pot, milk, dx, y + .078, .21, .032, .031, .014)
      }
    }
  }
  beam(root, 0xe0bc69, [-1.86, .67, 3.65], [-1.57, 1.98, 2.99], .028)
  for (let j = -5; j <= 5; j++)
    beam(root, j % 2 ? 0xd6a449 : 0xbc8035, [-1.86 + j * .009, .73, 3.62], [-1.94 + j * .035, .38, 3.72], .023)
  box(root, vermilion, -1.88, .65, 3.65, .194, .073, .103)
  batch(root, true)
}

function tidalSkirt(scene: Parent, x: number, z: number, radius: number) {
  const wet = group(scene, x, 0, z)
  wet.name = 'IntertidalBasalt'
  const rng = seeded(530 + x)
  for (let i = 0; i < 21; i++) {
    const a = i * 2.4, r = radius * (.69 + rng() * .17)
    const stone = rock(wet, [0x334e53, 0x34464b, 0x456664, 0x4a5753][i % 4],
      r * Math.sin(a), -.17, r * 1.42 * Math.cos(a), .66 + rng() * .66, .43 + rng() * .6, .5 + rng() * .29)
    stone.rotation.set(.1, a, .21 * Math.sin(i), 'YXZ')
  }
  batch(wet)
  // Broken lace at the outer toes complements the water shader's inner wash.
  const surf = group(scene, x, .055, z)
  surf.name = 'ArchBackwash'
  surf.userData.noReflect = true
  for (let i = 0; i < 27; i++) {
    const a = i * 2.4, r = radius + .28 + rng() * .49
    oval(surf, 0xb9e6d6, r * Math.sin(a), 0, r * 1.28 * Math.cos(a), .11 + rng() * .55, .02, .032 + rng() * .064)
      .rotation.y = a
  }
  batch(surf)
  return surf
}

function scenery(parent: Parent, scene: Parent) {
  if (validateGrounding(breakwater.x, breakwater.z, .75, .22).ok) landmark(scene, 'StoneLantern', breakwater)
  const cave = landmark(scene, 'CaveArch', buildings.cave)
  cave.rotation.y = Math.PI // The mossy +Z face looks out to the north bay.
  const flanks: THREE.Matrix4[] = []
  for (const side of [-1, 1]) for (let i = 0; i < 3; i++) {
    const matrix = new THREE.Matrix4().makeRotationY(side * (.53 + i * .48))
    matrix.scale(new THREE.Vector3(.9 + i * .21, 1.74 + .45 * i, 1.16))
    flanks.push(matrix.setPosition(side * (3.27 + .43 * i), -.39, -2.28 - i * 1.78))
  }
  plantInstances(cave, 'LayeredCliffRock', flanks)
  // The lowest sand groove is 12 mm below the origin.
  landmark(scene, 'KaresansuiGarden', buildings.shrine).position.y += .018
  landmark(scene, 'CliffLookout', lookout)
  // Short thresholds bridge the excavated strip at the two open approaches.
  box(parent, timber, lookout.x - 1.1, lookout.y - .103, lookout.z + 2.84, 6.35, .2, .68)
  box(parent, timber, lookout.x - 4.84, lookout.y - .103, lookout.z + .86, .68, .2, 3.17)
  torii(scene, buildings.gate.x, buildings.gate.y, buildings.gate.z, .85, true)
  torii(scene, seaGate.x, -.22, seaGate.z, 1.38)
  for (const sign of [-1, 1]) {
    const x = seaGate.x + sign * 3.61 * Math.cos(.58), z = seaGate.z + sign * 3.61 * Math.sin(.58)
    const bed = terrainHeight(x, z) - .3
    pole(parent, 0x344756, x, bed / 2, z, .64, .54 - bed)
  }
  const foam = seaArchPillars.map(({ x, z, radius }) => {
    const base = terrainHeight(x, z) - .32, top = -1.26
    pole(parent, 0x718282, x, (base + top) / 2, z, radius, top - base, .92, 11)
    return tidalSkirt(scene, x, z, radius)
  })
  const yard = at(parent, buildings.court)
  for (const side of [-1, 1]) {
    const end = 6 * side, line = 3.5 * side
    sheet(yard, milk, [[end - .05, .032, -3.55], [end + .05, .032, -3.55],
      [end + .05, .032, 3.55], [end - .05, .032, 3.55]], [0, 1, 2, 0, 2, 3])
    sheet(yard, milk, [[-5.95, .032, line - .05], [5.95, .032, line - .05],
      [5.95, .032, line + .05], [-5.95, .032, line + .05]], [0, 1, 2, 0, 2, 3])
    pole(yard, timber, 0, .93, 3.5 * side, .094, 1.92, .9)
    for (const y of [.8, 1.7]) for (let wrap = 0; wrap < 3; wrap++) {
      pole(yard, honey, 0, y + wrap * .049, 3.5 * side, .118, .042)
    }
  }
  const knot = (i: number, row: number): XYZ => [0, .84 + row * .15 - .18 * Math.sin(Math.PI * i / 40), i * .175 - 3.5]
  for (let i = 0; i <= 40; i++) {
    beam(yard, milk, knot(i, 0), knot(i, 6), .009)
    if (i === 40) break
    for (let row = 0; row <= 6; row++) beam(yard, row === 6 ? vermilion : milk, knot(i, row), knot(i + 1, row), row === 6 ? .027 : .01)
  }
  return foam
}

// Feed the existing angled spout in HinokiBath. Its pivot is 1.574 m
// north of the centre, rotated by -.767 radians around the tub.
function bambooPipe(parent: Parent, source: Position) {
  const bath = buildings.bath
  const tap = { x: bath.x + 1.574 * Math.sin(.767), z: bath.z - 1.574 * Math.cos(.767), y: bath.y + 1.216 }
  const pipe = group(parent)
  pipe.name = 'BambooOnsenPipe'
  pipe.userData.noReflect = true
  const a = new THREE.Vector3().copy(source), b = new THREE.Vector3().copy(tap)
  const length = archipelago.distance(a, b), axis = b.clone().sub(a).setY(0).normalize()
  const across = new THREE.Vector3(axis.z, 0, -axis.x).normalize()
  const up = new THREE.Vector3().crossVectors(axis, across)
  // Keep both outlets fixed. Sample the width of the rings as well as the
  // centreline, then bend the tube, its supports and its water together.
  const arch = (t: number) => 4 * t * (1 - t)
  let lift = 0
  for (let i = 1; i < 160; i++) {
    const t = i / 160, p = a.clone().lerp(b, t)
    for (let j = -4; j <= 4; j++) {
      const r = j * .033
      const bed = terrainHeight(p.x + across.x * r, p.z + across.z * r)
      // The outer node extends .132 - .072 m below the water.
      lift = Math.max(lift, (bed + .06 + .035 - p.y) / arch(t))
    }
  }
  const height = (t: number) => Math.min(a.y - .02 * t, mix(a.y, b.y, t) + lift * arch(t))
  const point = (t: number) => a.clone().lerp(b, t).setY(height(t))
  const course = Array.from({ length: 33 }, (_, i) => point(i / 32))
  // Half-round open culm with a light inner wall and darker bamboo nodes.
  const frame = new THREE.Matrix4().makeBasis(across.negate(), axis, up)
  function halfTube(start: number, end: number, inside: number, outside: number, color: number) {
    const spans = Math.ceil((end - start) / length * 32)
    const runs = Array.from({ length: spans + 1 }, (_, i) => mix(start, end, i / spans))
    const profile = runs.map(s => new THREE.Vector2(outside, s))
    profile.push(...runs.reverse().map(s => new THREE.Vector2(inside, s)), profile[0])
    const geometry = new THREE.LatheGeometry(profile, 16, Math.PI / 2, Math.PI)
    const p = geometry.attributes.position
    for (let i = 0; i < p.count; i++) {
      const t = p.getY(i) / length
      p.setZ(i, p.getZ(i) + height(t) - a.y)
    }
    geometry.computeVertexNormals()
    const tube = new THREE.Mesh(geometry, gouache(color))
    tube.setRotationFromMatrix(frame)
    tube.position.copy(a).addScaledVector(up, .072)
    tube.layers.enable(1)
    pipe.add(tube)
  }
  halfTube(0, length, .094, .118, 0x92a64b)
  halfTube(0, length, .088, .093, 0xf1cd76)
  for (let i = .36; i < length; i += .58) halfTube(i, i + .044, .118, .132, 0x61763a)
  const stand = group(pipe)
  for (const t of [.45, .78]) {
    const p = point(t)
    pole(stand, walnut, p.x, p.y - .12, p.z, .093, .14)
    const bed = terrainHeight(p.x, p.z) - .19
    pole(stand, 0xb9a459, p.x, (p.y + bed) / 2 - .06, p.z, .076, p.y - bed - .12)
    for (let j = 0; j < 3; j++) pole(stand, 0x694027, p.x, p.y - .14 - .04 * j, p.z, .096, .03)
  }
  batch(stand, true)
  return course
}

// Flow coordinates measure metres downstream. Each waterfall has several
// adjoining ribbons, so the ragged lip and faster white streaks follow the arc.
function valley(scene: Parent) {
  const root = group(scene)
  root.name = 'Creeks'
  root.userData.noReflect = true
  const water = new THREE.ShaderMaterial({
    side: THREE.DoubleSide, transparent: true, depthWrite: false, forceSinglePass: true,
    uniforms: { time, ...daylight.uniforms },
    vertexShader: `
      attribute vec3 flow;
      attribute float depth;
      varying float vDepth, vBank;
      varying vec2 coords, kind;
      varying vec3 vWorld, vNormal;
      void main(){
        coords=uv; kind=flow.xy; vBank=flow.z; vDepth=depth;
        vWorld=(modelMatrix*vec4(position,1.)).xyz;
        vNormal=mat3(modelMatrix)*normal;
        gl_Position=projectionMatrix*viewMatrix*vec4(vWorld,1.);
      }`,
    fragmentShader: `
      uniform float time, moonGlow;
      uniform vec3 foamTint, skyHorizon, skyMid, sunDirection, glitterTint;
      varying float vDepth, vBank;
      varying vec2 coords, kind;
      varying vec3 vWorld, vNormal;
      ${noiseGLSL}
      // Rounded stones stay fixed on the bed while surface refraction moves.
      vec3 gravel(vec2 p){
        vec2 tile=floor(p), f=fract(p);
        float nearest=2., pigment=0.;
        for(int j=-1;j<=1;j++) for(int i=-1;i<=1;i++){
          vec2 cell=vec2(float(i),float(j));
          float seed=hash21(tile+cell);
          vec2 d=cell+.2+.6*vec2(seed,hash21(tile+cell+17.))-f;
          float r=dot(d,d);
          if(r<nearest){ nearest=r; pigment=seed; }
        }
        vec3 stone=mix(vec3(.38,.24,.13),vec3(.18,.32,.31),pigment);
        return stone*(1.13-.43*smoothstep(.025,.26,nearest));
      }
      void main(){
        float rapid=kind.x;
        vec3 view=cameraPosition-vWorld;
        float dist=length(view), nearDetail=1.-smoothstep(12.,49.,dist);
        view/=max(.001,dist);
        if(kind.y>1.5){
          float eddy=wash(vWorld.xz*6.+vec2(time*.9,-time*.54));
          float fringe=1.-smoothstep(.14,.58,abs(coords.y-.43+.31*(eddy-.5)));
          float broken=smoothstep(.19,.68,eddy)*(1.-smoothstep(.38,1.,abs(coords.x)));
          gl_FragColor=vec4(foamTint,.78*broken*fringe*smoothstep(0.,.085,vDepth));
          return;
        }
        float basin=step(.5,kind.y);
        float edge=mix(abs(vBank),length(coords),basin);
        // The main current keeps its width across a flood shelf. Water
        // beyond it moves more slowly, fading only at the actual bank.
        float margin=smoothstep(.82,1.25,abs(coords.x))*(1.-basin);
        // Blend two independently advected samples. A speed gradient
        // inside the UV offset would shear into lines over a long session.
        vec2 flow=vec2(coords.x*3.9,coords.y-time*(1.16+rapid*3.8));
        vec2 drift=mix(flow,vWorld.xz-vec2(.26,.13)*time,basin);
        float broad=wash(drift*vec2(1.35,.78)+.74*wash(vWorld.xz*.68));
        vec2 current=drift*vec2(3.4,1.83)+vec2(broad*.92,time*.37);
        float fine=mix(.5,wash(current),nearDetail);
        vec2 slack=vec2(coords.x*3.4,coords.y-time*.39);
        broad=mix(broad,wash(slack+fine*.38),margin);
        fine=mix(fine,wash(slack*2.3+broad*.65),margin*nearDetail);
        float crest=smoothstep(.55,.96,broad*.54+fine*.46);
        if(basin>.5 && rapid>0.){
          float froth=1.-smoothstep(.25,1.,edge+.27*(broad-.5));
          gl_FragColor=vec4(foamTint,froth*rapid*(.34+.64*fine));
          return;
        }
        vec2 slope=vec2(broad-.5,fine-.5)*vec2(.17,.13);
        vec3 normal=normalize(vNormal+vec3(slope.x,.001,slope.y));
        float fresnel=.075+.67*pow(1.-clamp(dot(view,normal),0.,1.),3.8);
        vec3 ray=reflect(-view,normal);
        vec3 sky=mix(skyHorizon,skyMid,smoothstep(.04,.74,ray.y));
        float branches=wash(vWorld.xz*.43+ray.xz*4.+slope*2.);
        sky=mix(sky,skyMid*vec3(.46,.65,.45),.45*smoothstep(.45,.76,branches));
        float sun=pow(max(0.,dot(ray,sunDirection)),92.);
        float deep=smoothstep(.18,1.19,vDepth);
        vec3 jade=mix(vec3(.14,.59,.46),vec3(.012,.205,.218),deep);
        if(vDepth<.42 && nearDetail>0. && rapid<.5 && kind.y>=0.){
          vec3 stones=gravel(vWorld.xz*4.6+slope*1.8);
          jade=mix(jade,stones,.65*nearDetail*(1.-smoothstep(.09,.42,vDepth)));
        }
        vec3 tint=mix(jade*(.9+.17*broad)*(1.-.68*moonGlow),sky,fresnel);
        tint+=glitterTint*(.52*sun+.12*crest)*nearDetail;
        float foam=rapid*(.39+.52*broad+.17*fine)+.12*crest;
        float alpha=smoothstep(0.,.17,vDepth)*mix(.24,.79,smoothstep(.05,1.12,vDepth));
        alpha=max(alpha,rapid*.93);
        if(kind.y<0.) alpha=max(alpha,.62);
        alpha*=1.-smoothstep(.86,1.,edge);
        gl_FragColor=vec4(mix(tint,foamTint,clamp(foam,0.,1.)),alpha);
      }`,
  })
  // flow.y distinguishes a lined trough (-1), stream (0), pool (1) or
  // upstream foam arc (2). All surfaces use the same depth and light model.
  function surface(name: string, xyz: number[], uv: number[], indices: number[], rapid: number, kind = 0, banks?: number[]) {
    const geometry = new THREE.BufferGeometry()
    const position = new THREE.Float32BufferAttribute(xyz, 3)
    geometry.setAttribute('position', position)
    geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2))
    const flow = new THREE.BufferAttribute(new Float32Array(position.count * 3), 3)
    const depth = new THREE.BufferAttribute(new Float32Array(position.count), 1)
    for (let i = 0; i < flow.count; i++) {
      flow.setXYZ(i, rapid, kind, banks?.[i] ?? uv[2 * i])
      depth.setX(i, Math.max(0, position.getY(i) - terrainHeight(position.getX(i), position.getZ(i))))
    }
    geometry.setAttribute('flow', flow)
    geometry.setAttribute('depth', depth)
    geometry.setIndex(indices)
    geometry.computeVertexNormals()
    const mesh = new THREE.Mesh(geometry, water)
    mesh.name = name
    mesh.userData.noReflect = true
    if (kind === 2 || (kind === 1 && rapid)) mesh.renderOrder = 2
    root.add(mesh)
  }
  // A short buried return seals the subpixel gap on dry banks. Open water
  // never needs a vertical curtain all the way down to the bed.
  function skirt(xyz: number[], uv: number[], rim: number, dx: number, dz: number, u: number, v: number) {
    const index = xyz.length / 3
    const x = xyz[3 * rim] + .1 * dx, y = xyz[3 * rim + 1], z = xyz[3 * rim + 2] + .1 * dz
    // At confluences and sea outlets continue the fade on the water plane.
    xyz.push(x, terrainHeight(x, z) > y - .12 ? y - .12 : y, z)
    uv.push(u, v)
    return index
  }
  function pool(center: Position, width: number, depth: number, name: string, froth = 0, fanYaw?: number) {
    const xyz = [center.x, center.y, center.z], uv = [0, 0], indices: number[] = []
    const sin = Math.sin(fanYaw ?? 0), cos = Math.cos(fanYaw ?? 0)
    const rings = froth ? 1 : 8
    // Sampling concentric rings preserves the shallow shelves between the
    // central well and the shoreline, including the wide koi pond.
    for (let ring = 1; ring <= rings; ring++) for (let i = 0; i < 48; i++) {
      const a = i * Math.PI / 24, dx = Math.cos(a), dz = Math.sin(a)
      const t = ring / rings, r = t * (froth ? 1 + .035 * Math.cos(5 * a) + .038 * Math.sin(9 * a) : 1)
      const across = dx * width * r * (fanYaw === undefined ? 1 : 1 + .55 * dz)
      const along = dz * depth * r
      const k = xyz.length / 3, next = i === 47 ? k - 47 : k + 1
      // The splash rises 55 mm where the curtain lands, then settles to
      // 5 mm above the pool before it reaches the reeds on the shallow rim.
      const y = name === 'ImpactFoam' ? center.y - .05 * t : center.y
      xyz.push(center.x + cos * across + sin * along, y, center.z - sin * across + cos * along)
      const edge = t * (froth ? 1 : .94)
      uv.push(dx * edge, dz * edge)
      if (ring === 1) indices.push(0, next, k)
      else indices.push(k - 48, next, k, k - 48, next - 48, next)
    }
    if (!froth) for (let i = 1; i <= 48; i++) {
      const rim = (rings - 1) * 48 + i, next = i === 48 ? rim - 47 : rim + 1
      const dx = xyz[rim * 3] - center.x, dz = xyz[rim * 3 + 2] - center.z, length = Math.hypot(dx, dz)
      const outer = skirt(xyz, uv, rim, dx / length, dz / length, uv[2 * rim] * 1.03 / .94, uv[2 * rim + 1] * 1.03 / .94)
      indices.push(rim, next, outer, next, next + 48, outer)
    }
    surface(name, xyz, uv, indices, froth, 1)
  }
  const rocks = new Map<string, { name: BankPlant; matrices: THREE.Matrix4[] }>()
  function cluster(name: BankPlant, p: Point, scale: number, y: number) {
    const matrix = new THREE.Matrix4().makeRotationY(random() * Math.PI * 2)
    matrix.scale(new THREE.Vector3(scale, scale, scale)).setPosition(p.x, y, p.z)
    const key = `${name}:${Math.floor(p.x / 96)}:${Math.floor(p.z / 96)}`
    if (!rocks.has(key)) rocks.set(key, { name, matrices: [] })
    rocks.get(key)!.matrices.push(matrix)
  }
  const foamXYZ: number[] = [], foamUV: number[] = [], foamIndices: number[] = []
  const scatter = seeded(78739)
  function bankFamily(p: Position, normal: Point, span: number, side: number, grade: number) {
    const { x: nx, z: nz } = normal, tx = -nz, tz = nx
    const radius = .62 + .34 * scatter(), count = scatter() < .6 ? 3 : 4
    for (let j = 0; j < count; j++) {
      const scale = j ? radius * (.27 + .27 * scatter()) : radius
      const along = j ? (j === 1 ? -1 : 1) * radius * (.97 + .24 * scatter() + (j === 3 ? .79 : 0)) : 0
      const across = side * (span + (j ? (scatter() - .42) * .85 : -.19 * radius))
      const x = p.x + across * nx + along * tx, z = p.z + across * nz + along * tz
      const level = p.y + along * grade, bed = terrainHeight(x, z)
      if (bed > level + .88 || bed < level - .89 * scale) continue
      cluster('MossRock', { x, z }, scale, bed - .17 * scale)
      if (bed - level > .13 * scale || level - bed > .75 * scale) continue
      // An open crescent wraps the upstream shoulder. Its local tangent
      // plane follows the grade of the water, not the tilted rock.
      for (let step = 0; step <= 14; step++) {
        const u = step / 7 - 1, a = u * 1.96
        for (const v of [0, 1]) {
          const r = scale * (.69 + .54 * v + .055 * Math.cos(a * 6 + x))
          const s = r * Math.sin(a), t = -r * Math.cos(a)
          const k = foamXYZ.length / 3
          foamXYZ.push(x + s * nx + t * tx, level + t * grade + .023, z + s * nz + t * tz)
          foamUV.push(u, v)
          if (step && v) foamIndices.push(k - 3, k - 2, k, k - 3, k, k - 1)
        }
      }
    }
  }
  const tiers = [...waterfallTiers, ...estuaryTiers]
  const widths = [2.18, 1.95, 2.26]
  const joints = new Map<Position, { angle: number; width: number; foot: boolean }>()
  for (const [i, { lip, foot }] of tiers.entries()) {
    const angle = Math.atan2(foot.x - lip.x, foot.z - lip.z), width = widths[i] ?? 2.16
    // The first lip meets the shallow shelf 8 cm farther out. Calibrate its
    // shared frame once, leaving the curtain body and foot at their own width.
    joints.set(lip, { angle, width: i === 0 ? 2.26 : width, foot: false })
    joints.set(foot, { angle, width: width * 1.11, foot: true })
  }
  function refine(course: Position[]) {
    const rows = [course[0]]
    for (let i = 1; i < course.length; i++) {
      const a = course[i - 1], b = course[i]
      // The two west curtains are separate meshes. Keep these pairs adjacent
      // and unconnected, retaining the original joint objects on both sides.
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
    // Round the sparse estuary elbows without overshooting a change in grade.
    if (course !== westEstuary) return rows
    const fixed = (p: Position) => joints.has(p) || tiers.some(t => t.pool === p)
    return rows.map((p, i) => {
      if (!i || i === rows.length - 1 || fixed(p)) return p
      // Preserve a metre-scale rounding radius after refining the samples.
      let span = 1
      while (i > span && i + span + 1 < rows.length && !fixed(rows[i - span]) && !fixed(rows[i + span]) &&
        archipelago.distance(p, rows[i - span]) < 1) span++
      const a = rows[i - span], b = rows[i + span]
      return { x: p.x * .6 + (a.x + b.x) * .2, y: p.y * .6 + (a.y + b.y) * .2, z: p.z * .6 + (a.z + b.z) * .2 }
    })
  }
  // A turn into a waterfall can rotate the sampled transect into a dry
  // corner. Shorten only that side, keeping the lip and foot untouched.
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
  type BankRow = {
    p: Position; dx: number; dz: number; drop: boolean; lined: boolean
    left: number; right: number; leftFall: number; rightFall: number
  }
  function fitBanks(rows: BankRow[], size: number, grid: number) {
    for (const side of ['left', 'right'] as const) {
      const sign = side === 'left' ? 1 : -1
      const fall = side === 'left' ? 'leftFall' : 'rightFall'
      function excess(a: BankRow, b: BankRow) {
        const fixedA = joints.has(a.p), fixedB = joints.has(b.p)
        const ax = a.p.x + sign * a.dx * a[side], az = a.p.z + sign * a.dz * a[side]
        const bx = b.p.x + sign * b.dx * b[side], bz = b.p.z + sign * b.dz * b[side]
        let correction = 0
        function check(t: number) {
          const weight = fixedA ? t : fixedB ? 1 - t : 1
          if (!weight) return
          const y = mix(a.p.y - a[fall], b.p.y - b[fall], t)
          const gap = y - terrainHeight(mix(ax, bx, t), mix(az, bz, t))
          correction = Math.max(correction, (gap - .42) / weight)
        }
        // The difference is affine inside each terrain triangle. In addition
        // to the midpoint, visit every grid line and NW–SE diagonal crossing.
        function crossings(start: number, end: number) {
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
        // Pull in only the failing side. Stop if the bed slopes away towards
        // the thalweg, or the next step would cut into a fixed trough.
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
      // Recheck both neighbours after moving a shared row. Over a deep pool
      // or open sea there may be no lateral root at all. Roll just the rim
      // down into that water, preserving the current and the fixed joints.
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
  // Rounded stonework follows the actual narrowing sheet. These are visual
  // banks only: no new obstacles across the channel or climbing approaches.
  const river = seeded(27023)
  const riverStone = (model('flora', 'MossRock') as THREE.Mesh).geometry
  const strata = (model('flora', 'LayeredCliffRock') as THREE.Mesh).geometry
  function frameCascade(rows: BankRow[], basin: Position) {
    const banks = group(root)
    banks.name = 'CascadeBanks'
    banks.userData.noReflect = true
    const foot = rows.at(-1)!.p
    const slate = [0x475e5b, 0x536864, 0x425754, 0x66786b, 0x607275]
    function stone(x: number, y: number, z: number, w: number, h: number, d: number, yaw: number) {
      const body = part(banks, riverStone, slate[Math.floor(river() * slate.length)],
        [x, y - .35 * h, z], [w * 1.13, h * 1.21, d * 1.24])
      body.rotation.set(.14 * (river() - .5), yaw, .32 * (river() - .5), 'YXZ')
      if (river() < .49) {
        const cap = rock(banks, river() < .5 ? 0x6c8a50 : 0x547249, x, y + .64 * h, z, w * .87, h * .39, d * .88)
        cap.rotation.copy(body.rotation)
      }
    }
    for (const side of [-1, 1]) {
      // Interlock three large split outcrops with the wet wall. Use
      // height along the falling arc, not equally spaced horizontal steps.
      const drop = rows[0].p.y - foot.y
      for (const fraction of [.10, .46, .81]) {
        const k = Math.round(Math.sqrt(fraction + .06 * (river() - .5)) * (rows.length - 1))
        const { p, dx, dz, left, right } = rows[k]
        const width = 1.08 + .49 * river()
        const span = side * ((side > 0 ? left : right) + 1.38 * width)
        const x = p.x + span * dx, z = p.z + span * dz
        const base = p.y - drop * .137
        const scale = (Math.min(rows[0].p.y + .37, p.y + drop * .28) - base) / 2.34
        const body = part(banks, strata, slate[Math.floor(river() * slate.length)],
          [x, base, z], [width, scale, 1.18 + .5 * river()])
        body.rotation.set(-.15, Math.atan2(-dz, dx) + (side < 0 ? Math.PI : 0) + .31 * (river() - .5),
          .08 * side, 'YXZ')
        stone(x - side * dx * width, p.y - .57, z - side * dz * width,
          .91 + .21 * river(), 1.25 + river() * .94, 1.51, Math.atan2(-dz, dx))
      }
      for (const row of [rows[0], rows.at(-1)!]) {
        const { p, dx, dz, left, right } = row
        const yaw = Math.atan2(-dz, dx), r = .98 + river() * .48
        const span = side * ((side > 0 ? left : right) + .59 * r)
        const x = p.x + span * dx, z = p.z + span * dz
        const base = Math.min(p.y - 1.34, terrainHeight(x, z) - .32)
        const top = p.y + .41 + river() * .47
        stone(x, (base + top) / 2, z, r, (top - base) / 2, 1.44 + river() * .61, yaw)
        for (const dir of [-1, 1]) {
          const u = x + dz * dir * 1.07 + dx * side * .32, v = z - dx * dir * 1.07 + dz * side * .32
          const bed = terrainHeight(u, v)
          if (Math.abs(bed - p.y) > 1.62) continue
          const y = Math.min(p.y + .29, bed + .24)
          stone(u, y, v, .89, .75, .96, yaw + .5)
          fern(banks, u, y + .57, v, 1.12 + river() * .7, yaw)
        }
        fern(banks, x, top - .19, z, 1.67, yaw)
      }
      // Break up the white sheet where the plunge enters the runout.
      const { dx, dz } = rows.at(-1)!
      for (let j = 0; j < 7; j++) {
        const r = .31 + river() * .44, s = side * (.12 + j * .29), t = river() * 1.08
        oval(banks, j % 2 ? 0xc2ebe0 : 0xe3f5e5, foot.x + s * dx - t * dz,
          foot.y + .025, foot.z + s * dz + t * dx, r, .12 + river() * .18, r * .83)
      }
    }
    // Leave gaps at the inflow and the outlet, following the wet bed round
    // the shoulders. Unequal widths and satellite stones interrupt the arc.
    const pool = archipelago.inlandPools.find(p => p.x === basin.x && p.z === basin.z)!
    for (let j = 0; j < 21; j++) {
      const a = (j + .39 * river()) * Math.PI * 2 / 21
      const sx = Math.sin(a), sz = Math.cos(a)
      const x = basin.x + sx * (pool.rx + .12), z = basin.z + sz * (pool.rz + .12)
      const bed = terrainHeight(x, z)
      if (bed < basin.y - .74 || Math.abs(x - archipelago.waterwheel.x) < 7 && Math.abs(z - archipelago.waterwheel.z) < 1.25) continue
      const r = .78 + river() * .74, y = Math.min(basin.y + .16, bed + .29)
      if (bed > basin.y + .61) {
        // Hide the tooth of the metre-grid triangle behind the rim stone.
        const rise = Math.min(3.1, .64 + (bed - basin.y) * .63)
        stone(x + sx * .68, basin.y + .44 * rise, z + sz * .68, 1.34 * r, rise, 1.19, a)
      }
      stone(x, y, z, r * 1.23, r * .83, r * .88, a)
      if (river() < .41) fern(banks, x, y + .62 * r, z, .87 + river() * .89, a)
      // A satellite just inside the lip can sit over a much deeper triangle.
      const u = x + .81 * sz - .39 * sx, v = z - .81 * sx - .39 * sz
      stone(u, Math.min(y - .19, terrainHeight(u, v) + r * .32), v, r * .58, r * .51, r * .63, a + .41)
    }
    batch(banks, true)
  }

  function ribbon(name: string, course: Position[], size: number, waterfall = false) {
    const xyz: number[] = [], uv: number[] = [], indices: number[] = []
    const banked = ['BambooCreek', 'Runout', 'Aqueduct', 'WestEstuary', 'MapleCreek'].includes(name)
    const path = banked ? refine(course) : course
    const sections = banked ? computeRiverSections(path, size) : []
    const segments = waterfall || banked ? 16 : 6
    const stride = segments + 1
    const coverage: number[] = []
    const rows = path.map((p, i) => {
      const a = path[Math.max(0, i - 1)], b = path[Math.min(path.length - 1, i + 1)]
      const joint = waterfall || banked ? joints.get(p) : undefined
      const drop = banked && !!joint?.foot
      // The first metre beyond the pool still has a wide, deep bowl. Start
      // the narrow lining at the flume inlet, not halfway across the pool.
      const lined = name === 'Aqueduct' && inMillFlume(p)
      const t = i / (path.length - 1)
      let angle = Math.atan2(b.x - a.x, b.z - a.z)
      let left = size, right = size
      if (waterfall) {
        left = right = size * (1 - .23 * Math.sin(t * Math.PI) + .11 * t)
      } else if (lined) {
        left = right = .6
      } else if (banked && !joint) {
        const row = sections[i]
        angle = Math.atan2(-row.normal.z, row.normal.x)
        left = archipelago.distance(p, row.left)
        right = archipelago.distance(p, row.right)
        // Ease both the angle and the asymmetric widths into the fixed
        // curtain frame over the last few metres of a natural reach.
        for (const [anchor, end] of joints) {
          const d = archipelago.distance(p, anchor)
          if (d >= 2.7 || Math.abs(p.y - anchor.y) > 3) continue
          const blend = 1 - archipelago.smooth(0, 2.7, d)
          angle += Math.atan2(Math.sin(end.angle - angle), Math.cos(end.angle - angle)) * blend
          left = mix(left, end.width, blend)
          right = mix(right, end.width, blend)
        }
      }
      if (joint) {
        angle = joint.angle
        left = right = joint.width
      }
      const dx = Math.cos(angle), dz = -Math.sin(angle)
      if (banked && !joint && !lined) {
        left = wetSpan(p, dx, dz, left)
        right = wetSpan(p, -dx, -dz, right)
      }
      return { p, dx, dz, drop, lined, joint, left, right, leftFall: 0, rightFall: 0 }
    })
    if (waterfall) frameCascade(rows, tiers.find(tier => tier.lip === course[0])!.pool)
    if (banked) fitBanks(rows, size, archipelago.gridStride(course === mapleCreek ? 'autumn' : 'main'))
    let run = 0, nextFamily = 3 + scatter() * 2
    for (const [i, row] of rows.entries()) {
      const { p, dx, dz, drop, lined, joint, left, right } = row
      const a = path[Math.max(0, i - 1)], b = path[Math.min(path.length - 1, i + 1)]
      const t = i / (path.length - 1)
      run += Math.hypot(p.x - a.x, p.z - a.z, p.y - a.y)
      for (let j = 0; j <= segments; j++) {
        const u = j * 2 / segments - 1, width = u < 0 ? right : left
        // Reserve the outer two strips of a broad reach for its shallow
        // shelf. Current UVs measure nominal widths, coverage reaches the
        // actual cross-section endpoint independently on either side.
        const shelf = banked && !joint && width > 1.25 * size
        const reach = shelf ? Math.sign(u) * (Math.abs(u) <= .75
          ? size * Math.abs(u) / .75 : mix(size, width, (Math.abs(u) - .75) * 4)) : width * u
        const fold = waterfall && !joint ? .116 * Math.sin(j * 4.7 + t * 3) * Math.sin(Math.PI * t) : 0
        const k = xyz.length / 3
        const fall = j === 0 ? row.rightFall : j === segments ? row.leftFall : 0
        xyz.push(p.x + dx * reach - dz * fold, p.y + fold * u * .31 - fall, p.z + dz * reach + dx * fold)
        uv.push(shelf ? .94 * reach / size : banked || joint ? .94 * u : u, run)
        if (banked) coverage.push(.94 * reach / width)
        if (i && j && !drop) indices.push(k - stride - 1, k - 1, k, k, k - stride, k - stride - 1)
      }
      if (!banked || lined || joint || run < nextFamily || p.y < .7 || i === path.length - 1) continue
      const grade = (b.y - a.y) / Math.max(.01, archipelago.distance(a, b))
      const turn = ((b.x - p.x) * dx + (b.z - p.z) * dz) / Math.max(.01, archipelago.distance(p, b))
      if (Math.abs(turn) < .035 && grade > -.19 && run < nextFamily + 3) continue
      if (archipelago.bridges.some(bridge => archipelago.distance(bridge, p) < 5) ||
          archipelago.inlandPools.some(pool => archipelago.distance(pool, p) < pool.rx + 1.4)) continue
      const side = Math.abs(turn) > .025 ? -Math.sign(turn) : scatter() < .5 ? -1 : 1
      bankFamily(p, { x: dx, z: dz }, side > 0 ? left : right, side, grade)
      nextFamily = run + 4.2 + scatter() * 5.4
    }
    if (banked) for (const [i, { dx, dz, drop }] of rows.entries()) {
      for (const side of [-1, 1]) {
        const rim = i * stride + (side < 0 ? 0 : segments)
        const outer = skirt(xyz, uv, rim, side * dx, side * dz, uv[2 * rim] + side * .09, uv[2 * rim + 1])
        coverage.push(side * 1.03)
        if (!i || drop) continue
        if (side > 0) indices.push(rim - stride, rim, outer, outer, outer - 2, rim - stride)
        else indices.push(rim - stride, outer, rim, outer, rim - stride, outer - 2)
      }
    }
    surface(name, xyz, uv, indices, Number(waterfall), banked || waterfall ? 0 : -1, coverage)
  }
  function section(a: Position, b: Position, count: number, falling = false) {
    return Array.from({ length: count + 1 }, (_, i) => {
      if (i === 0 || i === count) return i === 0 ? a : b
      const t = i / count
      return { x: mix(a.x, b.x, t), z: mix(a.z, b.z, t), y: mix(a.y, b.y, falling ? t * t : t) }
    })
  }
  function headwater(source: Spring, downstream: Position, main: boolean) {
    const yaw = source.grottoYaw ?? Math.atan2(downstream.x - source.x, downstream.z - source.z)
    const radius = source.radius ?? (main ? 4.2 : 3.6)
    const local = (side: number, forward: number, rise = 0) => ({
      x: source.x + side * Math.cos(yaw) + forward * Math.sin(yaw), y: source.y + rise,
      z: source.z - side * Math.sin(yaw) + forward * Math.cos(yaw),
    })
    pool(source, radius, radius, main ? 'SpringSourcePool' : 'MapleSpringPool')
    pool(local(0, 0, .045), 1.13, .92, main ? 'SpringUpwelling' : 'MapleUpwelling', .94)
    if (main) {
      const grotto = group(root)
      grotto.name = 'SpringGrotto'
      const entrance = landmark(grotto, 'CaveArch', local(0, -radius + .57, -.14), .81)
      entrance.rotation.y = yaw
      ribbon('SpringOutflow', section(local(0, -radius, .28), local(0, 0, .04), 12), 1.06)
    }
    function shorePlant(name: BankPlant, p: Point, scale: number, burial = .14) {
      const ground = validateGrounding(p.x, p.z, .55, .45)
      if (ground.baseY > source.y + .9 || ground.baseY < source.y - .55) return
      // A sloping shore can support a half-buried boulder. Anchor it under
      // the low side of the footprint instead of planting it on the cliff.
      const base = ground.ok ? ground.baseY : ground.minY
      if (base < source.y - .55 && name !== 'LayeredCliffRock') return
      cluster(name, p, scale, Math.min(base, source.y + .25) - burial)
    }
    for (const side of [-1, 1]) {
      const shoulder = local(side * (radius - .78), -radius * .68)
      shorePlant('LayeredCliffRock', shoulder, main ? 1.18 : .94, .43)
      shorePlant('LayeredCliffRock', local(side * (radius - .36), -.77), .69, .61)
      for (let j = 0; j < 5; j++) {
        const a = j * .37 - .56, r = radius + random() * .5
        shorePlant('MossRock', local(side * Math.cos(a) * r, Math.sin(a) * r), .44 + .37 * random())
      }
      shorePlant(main ? 'HydrangeaBush' : 'LushShrub', local(side * (radius + .28), -1.84), .93)
      shorePlant('HydrangeaBush', local(side * (radius + .32), .92), .72)
    }
  }
  function mouth(course: Position[], name: string) {
    const end = course.at(-1)!, prev = course.at(-2)!
    const yaw = Math.atan2(end.x - prev.x, end.z - prev.z)
    pool({ ...end, y: .03 }, 5.1, 4.22, name, .64, yaw)
  }
  headwater(springSource, waterfallTiers[0].lip, true)
  headwater(mapleSpring, mapleCreek[1], false)
  let upstream = springSource
  for (const [i, { lip, foot, pool: basin }] of waterfallTiers.entries()) {
    ribbon('BambooCreek', section(upstream, lip, 12), 2.16)
    ribbon('WaterfallTier' + (i + 1), section(lip, foot, 32, true), widths[i], true)
    ribbon('Runout', section(foot, basin, 7), 2.1)
    pool(basin, 4.12, 4.03, 'PlungePool')
    pool({ ...foot, y: foot.y + .055 }, 2.56, 2.28, 'ImpactFoam', .87)
    upstream = basin
  }
  ribbon('Aqueduct', aqueductPath, 2.12)
  ribbon('MillFeeder', millFeeder, .44)
  const flume = group(root)
  flume.name = 'BambooFlume'
  flume.userData.noReflect = true
  const banks = millFeeder.map((p, i) => {
    const a = millFeeder[Math.max(0, i - 1)], b = millFeeder[Math.min(i + 1, millFeeder.length - 1)]
    const yaw = Math.atan2(b.x - a.x, b.z - a.z)
    const edge = (side: number, h: number): XYZ => [p.x + side * .48 * Math.cos(yaw), p.y + h, p.z - side * .48 * Math.sin(yaw)]
    return { edge }
  })
  for (let i = 1; i < banks.length; i++) {
    const a = banks[i - 1], b = banks[i]
    sheet(flume, walnut, [a.edge(-1, -.11), a.edge(1, -.11), b.edge(1, -.11), b.edge(-1, -.11)], [0, 1, 2, 0, 2, 3])
    for (const side of [-1, 1]) {
      beam(flume, timber, a.edge(side, 0), b.edge(side, 0), .134, true)
      beam(flume, honey, a.edge(side, .17), b.edge(side, .17), .064)
      if (i === banks.length - 1) continue
      const [x, y, z] = b.edge(side, 0)
      beam(flume, walnut, [x, terrainHeight(x, z) - .25, z], [x, y, z], .096, true)
    }
  }
  batch(flume, true)
  ribbon('MapleCreek', mapleCreek, 2.14)
  if (mapleCreek.at(-1)!.y < .5) mouth(mapleCreek, 'MapleEstuary')
  const [x, z, y, width, depth] = terraces.pool
  pool({ x, z, y }, width, depth, 'KoiPool')
  if (westEstuary.length > 1) {
    ribbon('WestEstuary', westEstuary, 2.16)
    for (const [i, { lip, foot, pool: basin }] of estuaryTiers.entries()) {
      ribbon('WaterfallTier' + (waterfallTiers.length + i + 1), section(lip, foot, 32, true), 2.16, true)
      pool(basin, 4.16, 3.91, 'EstuaryPlungePool')
      pool({ ...foot, y: foot.y + .055 }, 2.7, 2.3, 'ImpactFoam', .9)
    }
    mouth(westEstuary, 'EstuaryLagoon')
  }
  const spring = { ...onsenSource, y: Math.max(onsenSource.y + .19, buildings.bath.y + 1.67) }
  pool(spring, .86, .8, 'OnsenSpring')
  pool({ ...spring, y: spring.y + .023 }, .36, .29, 'OnsenUpwelling', .83)
  for (let i = 1; i < 10; i++) {
    const a = i * Math.PI / 5, x = spring.x + .89 * Math.sin(a), z = spring.z + .84 * Math.cos(a)
    cluster(i === 5 ? 'LayeredCliffRock' : 'MossRock', { x, z }, .48 + .22 * random(), spring.y - .44)
  }
  ribbon('OnsenFlow', bambooPipe(root, spring), .078)
  if (foamIndices.length) surface('StoneFoam', foamXYZ, foamUV, foamIndices, 0, 2)
  for (const { name, matrices } of rocks.values()) plantInstances(root, name, matrices)
  return root
}

function trailFurniture(parent: Parent, scene: Parent) {
  const segments: Position[][] = arch.stairsSegments ?? [steps]
  const slab = new RoundedBoxGeometry(2.26, .36, .4, 1, .037)
  const colors = [0x829794, 0x99a89b, 0x778d89, 0x9ca89c, 0x8e9f98]
  const dune = seeded(5240)
  for (const path of segments) {
    const onDune = archipelago.islandAt(path[0].x, path[0].z) === 'east'
    let postGap = 3.2
    const run = group(scene), masonry = group(run)
    run.name = 'StoneStairs'
    run.userData.noReflect = true
    const stones: THREE.Matrix4[] = []
    let sincePost = 4
    for (let i = 1; i < path.length; i++) {
      const a = path[i - 1], b = path[i], span = archipelago.distance(a, b)
      if (!span) continue
      const x = (a.x + b.x) / 2, z = (a.z + b.z) / 2, yaw = Math.atan2(b.x - a.x, b.z - a.z)
      const dx = Math.cos(yaw), dz = -Math.sin(yaw)
      // Keep one stone on even ground. Where a bend crosses several terrain
      // triangles, fit smaller stones to the slope in the same instance batch.
      function pave(cx: number, cz: number, w: number, d: number) {
        const height = (u: number, v: number) => terrainHeight(cx + dx * u - dz * v, cz + dz * u + dx * v)
        const cross = (height(w / 2, 0) - height(-w / 2, 0)) / w
        const rise = height(0, d / 2) - height(0, -d / 2)
        const grade = (rise - THREE.MathUtils.clamp(rise, -.028, .028)) / d
        let low = Infinity, high = -Infinity
        const columns = Math.ceil(w / .1), rows = Math.ceil(d / .06)
        for (let col = 0; col <= columns; col++) for (let row = 0; row <= rows; row++) {
          const u = w * (col / columns - .5), v = d * (row / rows - .5)
          const level = height(u, v) - cross * u - grade * v
          low = Math.min(low, level)
          high = Math.max(high, level)
        }
        if (high - low > .058 && w > .35) {
          for (const side of [-1, 1]) pave(cx + side * dx * w / 4, cz + side * dz * w / 4, w / 2, d)
          return
        }
        if (high - low > .058 && d > .12) {
          for (const side of [-1, 1]) pave(cx - side * dz * d / 4, cz + side * dx * d / 4, w, d / 2)
          return
        }
        const top = (low + high) / 2 + .016
        const across = new THREE.Vector3(dx, cross, dz), along = new THREE.Vector3(-dz, grade, dx)
        const normal = new THREE.Vector3().crossVectors(along, across).normalize()
        const center = new THREE.Vector3(cx, top, cz).addScaledVector(normal, -.18)
        const tread = part(masonry, slab, colors[i % colors.length], center.toArray(), [w / 2.26, 1, d / .4])
        tread.matrixAutoUpdate = false
        tread.matrix.makeBasis(across, normal, along).scale(tread.scale).setPosition(center)
      }
      pave(x, z, 2.26 * (1 + random() * .04), span + .036)
      sincePost += span
      for (const side of [-1, 1]) {
        const post = sincePost > postGap || i === path.length - 1
        const r = side * (1.27 + random() * .1 + (post && onDune ? dune() * .55 : 0))
        const stagger = post && onDune ? (dune() - .5) * 1.12 : 0
        const east = x + r * dx - stagger * dz, south = z + r * dz + stagger * dx
        const base = terrainHeight(east, south)
        if (post) {
          pole(masonry, walnut, east, base + .26, south, .083, .97, .88)
          pole(masonry, 0xe2b275, east, base + .75, south, .072, .02)
          for (let j = 0; j < 3; j++) pole(masonry, 0xcf9f61, east, base + .54 + j * .042, south, .09, .036)
        } else if ((i + side) % 3 === 0) {
          const matrix = new THREE.Matrix4().makeRotationY(yaw + random())
          const px = east + dx * side * .4, pz = south + dz * side * .4
          matrix.scale(new THREE.Vector3(.24, .13 + random() * .13, .29)).setPosition(px, terrainHeight(px, pz) - .04, pz)
          stones.push(matrix)
        }
      }
      if (sincePost > postGap) {
        sincePost = 0
        if (onDune) postGap = 2.75 + 1.65 * dune()
      }
    }
    batch(masonry, true)
    plantInstances(run, 'MossRock', stones, false)
  }
  const avenue: (Position & { yaw: number; scale: number })[] = arch.toriiAvenue ?? []
  const gates = group(scene)
  gates.name = 'ToriiAvenue'
  for (const p of avenue) {
    torii(gates, p.x, p.y, p.z, p.scale, false, p.yaw)
    for (const s of [-1, 1]) {
      const x = p.x + s * 2.62 * p.scale * Math.cos(p.yaw), z = p.z - s * 2.62 * p.scale * Math.sin(p.yaw)
      const base = Math.min(p.y, terrainHeight(x, z)) - .25
      pole(parent, 0x515e5b, x, (base + p.y) / 2, z, .5 * p.scale, p.y - base + .06, .94, 14)
    }
  }
  const summit = benches[3], platform = at(parent, summit)
  platform.rotation.y = Math.PI - summit.yaw
  const slat = new RoundedBoxGeometry(.37, .18, 3.1, 1, .018)
  for (let i = -5; i <= 5; i++) part(platform, slat, i % 2 ? timber : honey, [i * .38, -.062, 0], [1, 1, 1])
}

export function buildProps(parent: Parent, scene: Parent, details: Parent = parent) {
  archipelago.registerTrunks([])
  piers(parent, scene)
  const foam = scenery(details, scene)
  shrineWalk(scene)
  gardenWall(scene)
  cottageSteps(scene)
  trailFurniture(parent, scene)
  for (const site of lanterns) if (validateGrounding(site.x, site.z, .72, .22).ok) landmark(scene, 'StoneLantern', site, .9)
  for (const site of waystones) if (validateGrounding(site.x, site.z, .55, .22).ok)
    landmark(scene, 'Jizo', site).userData.noReflect = true
  const towers = [landmark(scene, 'Belfry', buildings.tower, 1.94), landmark(scene, 'Belfry', buildings.shrine)]
  const bells = towers.map(root => joint(root, 'GreatBell'))
  function eaveChime(site: Position, east: number, height: number, south: number, scale: number) {
    const root = landmark(scene, 'EdoChime', { x: site.x + east, y: site.y + height, z: site.z + south }, scale)
    root.userData.noReflect = true
    return { root, strip: joint(root, 'Tanzaku') }
  }
  const chimes = [
    ...Array.from({ length: 5 }, (_, index) => eaveChime(buildings.post, (index - 2) * 1.39, 3.31, 3.76, .64)),
  ]
  function chimeWind(seconds: number) {
    const wind = seaBreeze(seconds)
    foam.forEach((surf, i) => {
      const tide = Math.sin(seconds * 1.76 + i)
      surf.scale.setScalar(1 + .056 * tide)
      surf.position.y = .043 + .028 * tide
    })
    chimes.forEach(({ root, strip }, index) => {
      const sway = Math.sin(seconds * 3.3 + index * .76)
      root.rotation.z = wind.x * (.19 + .24 * sway)
      root.rotation.x = -wind.z * (.22 + .17 * sway)
      strip.rotation.set(-wind.z * .8, sway * .49, wind.x * (.52 + .48 * sway))
    })
    bells.forEach(bell => { bell.rotation.z = wind.x * .077 * Math.sin(seconds * 1.6) })
  }
  return { falls: valley(scene), chimeWind }
}

export function buildSkiff(scene: Parent) {
  return model('post_skiff', 'PostSkiff', scene)
}
