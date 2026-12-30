import * as THREE from 'three'
import { gouache, leafClusterGLSL } from '../render/pixelRenderer'
import { houseModels } from '../render/models'
import { launchPad, rings } from '../game/activities'
import { seaBreeze } from './breeze'
import { cedarPerch, clearForExpansion, wildlifeSpeed, type WildlifePlayer } from './expansionScene'
import { daylight } from './daylightMoods'
import * as archipelago from './archipelagoV2'
import * as islandLayout from './islandLayout'
import { distance, islandIds, islands, steps, teaField, terrainHeight, validateGrounding, sunflowerMeadow, waterwheel, seaArch, terraces } from './islandTerrain'
import type { Island, Point, Position } from './islandTerrain'
import { batch, box, group, rock, seeded } from './model'
import { pierPiling } from './propBuilders'
import { meshHeight, rootHeight } from './landscape'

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
    bridge.scale.z = site.halfWidth
    return bridge
  })
  const benches = layout.benches.filter(site => validateGrounding(site.x, site.z, 1.05, .25).ok)
    .map(site => place(scene, spawn('ScenicBench'), site, Math.PI - site.yaw))
  const bath = place(scene, spawn('HinokiBath'), buildings.bath)
  const parasol = place(scene, spawn('NodateParasol'), buildings.tea, Math.PI / 2)
  const arch = place(scene, spawn('SeaArch'), { ...seaArch, y: 0 })
  const aqueduct = place(scene, spawn('MillAqueduct'), buildings.mill)
  // Lower just the front coping at the mooring. The shared waterwheel,
  // its animated flume and the stone channel bed retain their geometry.
  const masonry = aqueduct.getObjectByName('MillAqueduct_Pigment')
  if (masonry instanceof THREE.Mesh) {
    const stone = masonry.geometry.clone()
    const p = stone.getAttribute('position')
    const west = archipelago.aqueductPath[0].x - buildings.mill.x
    for (let i = 0; i < p.count; i++) {
      const y = p.getY(i), z = p.getZ(i)
      if (z < 3.62 || z > 4.96 || y < -.32 || y > .68) continue
      const notch = 1 - archipelago.smooth(1.38, 2.55, Math.abs(p.getX(i) - (west + .18)))
      p.setY(i, y - notch * (y + .32) * .92)
    }
    stone.computeVertexNormals()
    masonry.geometry = stone
  }
  const wheel = place(scene, spawn('Waterwheel'), waterwheel)
  const eastWheel = place(scene, spawn('Waterwheel'), archipelago.secondWheel)
  eastWheel.scale.setScalar(archipelago.secondWheel.radius/waterwheel.radius)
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
    eastWheel.rotation.z = -seconds*.38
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
export function distantFlora(source: THREE.BufferGeometry, step: number, architecture=false, foliageStep=step, swayFloor=.65) {
  const p = source.getAttribute('position'), uv = source.getAttribute('uv'), indices = source.index!
  const uv1 = source.getAttribute('uv1')
  const cells = new Map<string, number>(), remap = new Int32Array(p.count)
  for (let i = 0; i < p.count; i++) {
    // Card silhouettes live in TEXCOORD_1. Never use one as the
    // representative for a core vertex, even on a shared atlas tile.
    if (uv1 && uv1.getY(i) > .25) { remap[i] = -1; continue }
    const tileBucket = uv ? Math.floor(uv.getX(i) / 32) : 0
    const s = !architecture && tileBucket !== 4 && tileBucket !== 2 ? foliageStep : step
    if (s <= 0) { remap[i] = i; continue }
    const y = p.getY(i)
    const xCell = Math.floor(p.getX(i) / s), zCell = Math.floor(p.getZ(i) / s)
    // Keep the two wind bands strictly disjoint across swayFloor so no source
    // vertex ever remaps to a representative across its real sway boundary.
    const yCell = architecture || (y >= 0 && y < swayFloor) ? Math.floor(y / s) :
      y < 0 ? -1 : 1 + Math.floor(swayFloor / s) + Math.floor((y - swayFloor) / s)
    const key = `${xCell},${yCell},${zCell},${tileBucket}`
    if (!cells.has(key)) cells.set(key, i)
    remap[i] = cells.get(key)!
  }
  const reduced: number[] = [], faces = new Set<string>()
  // In particular, the farmhouse shell excludes its mill wheel by drawRange.
  const end=Math.min(indices.count,source.drawRange.start+source.drawRange.count)
  for (let i = source.drawRange.start; i < end; i += 3) {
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
  if (reduced.length) fitIndexedBounds(lod)
  else {
    lod.boundingSphere = source.boundingSphere
    lod.boundingBox = source.boundingBox
  }
  return lod
}

function fitIndexedBounds(lod: THREE.BufferGeometry) {
  const pos = lod.getAttribute('position'), idx = lod.index
  if (!idx) {
    lod.computeBoundingBox()
    lod.computeBoundingSphere()
    return
  }
  const box = new THREE.Box3(), pt = new THREE.Vector3(), arr = idx.array
  for (let i = 0; i < arr.length; i++) box.expandByPoint(pt.fromBufferAttribute(pos, arr[i]))
  if (box.isEmpty()) {
    lod.computeBoundingBox()
    lod.computeBoundingSphere()
    return
  }
  const center = box.getCenter(new THREE.Vector3())
  let maxR2 = 0
  for (let i = 0; i < arr.length; i++) {
    pt.fromBufferAttribute(pos, arr[i])
    const r2 = center.distanceToSquared(pt)
    if (r2 > maxR2) maxR2 = r2
  }
  lod.boundingBox = box
  lod.boundingSphere = new THREE.Sphere(center, Math.sqrt(maxR2) + 1e-3)
}

function clampSwayBand(origY: number, newY: number, swayFloor: number) {
  if (origY >= swayFloor && newY < swayFloor + .004) return swayFloor + .004
  if (origY < swayFloor && newY >= swayFloor - .004) return swayFloor - .004
  return newY
}

function expandCoreFoliageToCrown(source: THREE.BufferGeometry, targetFill: number, swayFloor = .65) {
  const p = source.getAttribute('position'), nAttr = source.getAttribute('normal')
  const uv = source.getAttribute('uv'), uv1 = source.getAttribute('uv1')
  if (!uv1) return { pos: p, norm: nAttr }
  const parts = connectedParts(source)
  const isWoodOrStone = (v: number) => {
    const b = uv ? Math.floor(uv.getX(v) / 32) : 0
    return b === 4 || b === 2
  }
  let fx = 0, fy = 0, fz = 0, fn = 0
  for (let i = 0; i < p.count; i++) {
    if (isWoodOrStone(i) || uv1.getY(i) > .25) continue
    fx += p.getX(i); fy += p.getY(i); fz += p.getZ(i); fn++
  }
  if (fn < 8) return { pos: p, norm: nAttr }
  fx /= fn; fy /= fn; fz /= fn
  let hasOuterCards = false
  const lobeCenter = new Map<number, { cx: number; cy: number; cz: number }>()
  for (const part of parts) {
    if (!part.vertices.length) continue
    if (uv1.getY(part.vertices[0]) > .25) { hasOuterCards = true; continue }
    if (isWoodOrStone(part.vertices[0])) continue
    let cx = 0, cy = 0, cz = 0
    for (const v of part.vertices) { cx += p.getX(v); cy += p.getY(v); cz += p.getZ(v) }
    const inv = 1 / part.vertices.length
    const center = { cx: cx * inv, cy: cy * inv, cz: cz * inv }
    for (const v of part.vertices) lobeCenter.set(v, center)
  }
  if (!hasOuterCards) return { pos: p, norm: nAttr }
  const expanded = p.clone()
  const smoothNorm = nAttr ? nAttr.clone() : undefined
  // Expand each foliage lobe around its OWN branch-tip centroid so plump crowns
  // merge into cohesive Ghibli clouds without ever detaching from their branches.
  const lobeGain = 1 + .46 * targetFill
  for (let i = 0; i < p.count; i++) {
    if (isWoodOrStone(i) || uv1.getY(i) > .25) continue
    const ox = p.getX(i), oy = p.getY(i), oz = p.getZ(i)
    const c = lobeCenter.get(i)
    const lx = c ? c.cx : fx, ly = c ? c.cy : fy, lz = c ? c.cz : fz
    const dx = ox - lx, dy = oy - ly, dz = oz - lz
    const dist = Math.hypot(dx, dy, dz)
    if (dist > .04) {
      const ux = dx / dist, uy = dy / dist, uz = dz / dist
      const puff = 1 + .045 * Math.sin(ux * 6.7 + uz * 5.3) * Math.cos(uy * 5.9)
      const gain = 1 + (lobeGain * puff - 1) * archipelago.smooth(.05, .28, dist)
      // Pull lobe centroid very slightly inward (+0% outward drift) to keep branch tips embedded.
      const nx = lx + dx * gain
      const ny = clampSwayBand(oy, ly + dy * gain, swayFloor)
      const nz = lz + dz * gain
      expanded.setXYZ(i, nx, ny, nz)
      if (smoothNorm) {
        // Spherical Ghibli dome normal blends lobe curvature with overall crown dome.
        const sx = (nx - fx) * .68 + (nx - lx) * .32
        const sy = ((ny - fy) * .68 + (ny - ly) * .32) * 1.15 + .36
        const sz = (nz - fz) * .68 + (nz - lz) * .32
        const sl = Math.hypot(sx, sy, sz) || 1
        const mx = .16 * nAttr.getX(i) + .84 * (sx / sl)
        const my = .16 * nAttr.getY(i) + .84 * (sy / sl)
        const mz = .16 * nAttr.getZ(i) + .84 * (sz / sl)
        const ml = Math.hypot(mx, my, mz) || 1
        smoothNorm.setXYZ(i, mx / ml, my / ml, mz / ml)
      }
    }
  }
  return { pos: expanded, norm: smoothNorm }
}

// Full-volume Early-Z opaque canopy for far forests (66 m – 780 m): zero fragment
// discard, smooth spherical Ghibli dome normals, and exact 0.88 crown match to midCache.
export function farEnvelopeCanopy(source: THREE.BufferGeometry, coreStep: number, swayFloor = .65, foliageStep = coreStep) {
  const core = distantFlora(source, coreStep, false, foliageStep, swayFloor)
  const { pos: expandedPos, norm: smoothNorm } = expandCoreFoliageToCrown(source, .88, swayFloor)
  if (expandedPos === source.getAttribute('position')) return core
  const lod = new THREE.BufferGeometry()
  for (const [key, attribute] of Object.entries(core.attributes)) {
    lod.setAttribute(key, key === 'position' ? expandedPos : key === 'normal' && smoothNorm ? smoothNorm : attribute)
  }
  lod.setIndex(core.index)
  fitIndexedBounds(lod)
  return lod
}

// Mid canopy pairs the IDENTICAL 0.88 inner cushion with an outer shell of real
// cutout leaf cards whose SDF threshold fades smoothly by instance crown distance
// across 46→64.5 m up to 1.15 (> max conifer/broadleaf SDF + wash), guaranteeing
// 0 px static silhouette pop at the 66 m far→mid transition across all scales.
export function distantCanopy(source: THREE.BufferGeometry, coreStep: number, cardCell: number, cardScale: number, swayFloor = .65, foliageStep = coreStep) {
  const core = distantFlora(source, coreStep, false, foliageStep, swayFloor)
  const uv1 = source.getAttribute('uv1')
  const p = source.getAttribute('position')
  const index = source.index
  if (!uv1 || !index) return core
  const parts = connectedParts(source)
  const crown = source.boundingSphere ?? (source.computeBoundingSphere(), source.boundingSphere!)
  const buckets = new Map<string, { part: typeof parts[number]; cx: number; cy: number; cz: number; dist2: number }>()
  for (const part of parts) {
    if (!part.vertices.length || uv1.getY(part.vertices[0]) <= .25) continue
    let cx = 0, cy = 0, cz = 0
    for (const v of part.vertices) {
      cx += p.getX(v); cy += p.getY(v); cz += p.getZ(v)
    }
    const inv = 1 / part.vertices.length
    cx *= inv; cy *= inv; cz *= inv
    const dx = cx - crown.center.x, dy = cy - crown.center.y, dz = cz - crown.center.z
    const dist2 = dx * dx + dy * dy + dz * dz
    const key = `${Math.floor(cx / cardCell)},${Math.floor(cy / cardCell)},${Math.floor(cz / cardCell)}`
    const prev = buckets.get(key)
    if (!prev || dist2 > prev.dist2) buckets.set(key, { part, cx, cy, cz, dist2 })
  }
  if (!buckets.size) return core
  const keepVert = new Map<number, { cx: number; cy: number; cz: number }>()
  for (const { part, cx, cy, cz } of buckets.values()) {
    for (const v of part.vertices) {
      if (uv1.getY(v) > .25) keepVert.set(v, { cx, cy, cz })
    }
  }
  const { pos: baseExpanded, norm: smoothNorm } = expandCoreFoliageToCrown(source, .88, swayFloor)
  const posClone = baseExpanded.clone()
  const normClone = smoothNorm ? smoothNorm.clone() : undefined
  for (const [v, { cx, cy, cz }] of keepVert) {
    const vx = p.getX(v), vy = p.getY(v), vz = p.getZ(v)
    const nx = cx + (vx - cx) * cardScale
    const ny = clampSwayBand(vy, cy + (vy - cy) * cardScale, swayFloor)
    const nz = cz + (vz - cz) * cardScale
    posClone.setXYZ(v, nx, ny, nz)
    if (normClone) {
      const sx = nx - crown.center.x, sy = (ny - crown.center.y) * 1.12 + .38, sz = nz - crown.center.z
      const sl = Math.hypot(sx, sy, sz) || 1
      const mx = .28 * normClone.getX(v) + .72 * (sx / sl)
      const my = .28 * normClone.getY(v) + .72 * (sy / sl)
      const mz = .28 * normClone.getZ(v) + .72 * (sz / sl)
      const ml = Math.hypot(mx, my, mz) || 1
      normClone.setXYZ(v, mx / ml, my / ml, mz / ml)
    }
  }
  const merged: number[] = Array.from(core.index!.array)
  const srcIdx = index.array
  const end = Math.min(index.count, source.drawRange.start + source.drawRange.count)
  for (let i = source.drawRange.start; i < end; i += 3) {
    const a = srcIdx[i], b = srcIdx[i + 1], c = srcIdx[i + 2]
    if (keepVert.has(a) && keepVert.has(b) && keepVert.has(c)) merged.push(a, b, c)
  }
  const lod = new THREE.BufferGeometry()
  for (const [key, attribute] of Object.entries(source.attributes)) {
    lod.setAttribute(key, key === 'position' ? posClone : key === 'normal' && normClone ? normClone : attribute)
  }
  lod.setIndex(merged)
  fitIndexedBounds(lod)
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

function withCrownDistVertex(vertexShader: string) {
  return `uniform vec3 uCrownCenter;\nvarying float vCrownDist;\n` + vertexShader.replace(
    'world=(modelMatrix*local).xyz;',
    `world=(modelMatrix*local).xyz;
        vec4 instCenterLocal = vec4(uCrownCenter, 1.);
        #ifdef USE_INSTANCING
          instCenterLocal = instanceMatrix * instCenterLocal;
        #endif
        vCrownDist = length(cameraPosition - (modelMatrix * instCenterLocal).xyz);`,
  )
}

// Mid canopies retain an outer shell of cutout leaf-cluster cards faded by exact
// instance crown distance (matching canopyDetail's LOD metric across all scales);
// far mountain canopies omit fragment discard so the GPU keeps full Early-Z / Hi-Z.
function horizonLeaves(cutoutCards: boolean, crownCenter = new THREE.Vector3()){
  const paint=foliage.tree
  const material=new THREE.ShaderMaterial({
    uniforms:{...paint.uniforms,uCrownCenter:{value:crownCenter.clone()}},
    vertexShader:cutoutCards ? withCrownDistVertex(paint.vertexShader) : paint.vertexShader,
    vertexColors:true,side:THREE.DoubleSide,defines:{LEAF_LIGHTING:1,USE_GOUACHE_ATLAS:1},
    fragmentShader:`
      varying vec3 world,pigment,norm;
      varying vec2 vAtlasUv,vCrownShade;
      ${cutoutCards ? 'varying float vCrownDist;' : ''}
      uniform vec3 sun,warmTint,coolShadowTint,shadowLift,warmLift,hazeColor,cloudHighlight,skyHorizon,subject;
      uniform vec4 standingRoof;
      uniform float moonGlow,mist,occluderEnabled,playerFootY,reflectionClip;
      float hash21(vec2 p){
        vec3 p3=fract(vec3(p.xyx)*.1031);
        p3+=dot(p3,p3.yzx+33.33);
        return fract((p3.x+p3.y)*p3.z);
      }
      float wash(vec2 p){
        vec2 i=floor(p),f=fract(p);
        f=f*f*(3.-2.*f);
        return mix(mix(hash21(i),hash21(i+vec2(1.,0.)),f.x),mix(hash21(i+vec2(0.,1.)),hash21(i+vec2(1.,1.)),f.x),f.y);
      }
      ${cutoutCards ? leafClusterGLSL : 'varying vec2 vLeafCard;'}
      void main(){
        vec3 n=normalize(norm),eye=cameraPosition-world;
        float d=length(eye);
        ${cutoutCards ? `
        if(vLeafCard.y>.25){
          float cardFade=smoothstep(52.,65.,vCrownDist);
          float dry=.045*(wash(world.xz*7.5+world.y*5.3)-.5);
          if(leafClusterMask(vLeafCard)+dry<mix(0.,1.15,cardFade)) discard;
        }
        if(reflectionClip<.5 && d<1.55) discard;
        if(reflectionClip<.5 && occluderEnabled>.5){
          if(d<.85) discard;
          vec3 ray=subject-cameraPosition;
          float reach=length(ray);
          vec3 axis=ray/max(reach,.001);
          float along=dot(world-cameraPosition,axis);
          bool support=all(lessThanEqual(abs(world.xz-standingRoof.xy),standingRoof.zw));
          if(!support && world.y>playerFootY+.48 && along>.25 && along<reach-.65 &&
             (world.y-(cameraPosition.y+axis.y*along))<.72){
            float gap=length(world-cameraPosition-axis*along);
            float radius=.42+min(.52,along*.075);
            if(smoothstep(radius-.05,radius+.12,gap)<.18) discard;
          }
        }` : ''}
        float bark=1.-step(.5,abs(floor(vAtlasUv.x/32.)-4.));
        vec2 leafSheet=vec2(.8*world.x-.6*world.z,world.y+dot(world.xz,vec2(.27,.36)));
        float dapple=${cutoutCards
          ? '(wash(leafSheet*1.15)-.5)*.72+(wash(leafSheet*2.9+4.3)-.5)*.42'
          : '(wash(leafSheet*1.15)-.5)*.82'};
        n=normalize(n+(1.-bark)*vec3(dapple*.28,abs(dapple)*.16,-dapple*.22)*(1.-smoothstep(220.,620.,d)));
        float l=dot(n,sun);
        float w=clamp((l+.44+.16*(1.-bark)*dapple)/1.44,0.,1.);
        float light=.31*smoothstep(.18,.28,w)+.43*smoothstep(.46,.57,w)+.26*smoothstep(.78,.88,w);
        vec3 painted=pigment*(1.+(1.-bark)*dapple*.16*(1.-smoothstep(180.,540.,d)));
        vec3 color=mix(painted*coolShadowTint+shadowLift*(.72+n.y*.23),painted*warmTint+warmLift,light);
        float rim=pow(1.-abs(dot(n,eye/max(d,.001))),2.2)*(1.-bark);
        color+=warmLift*rim*.22*(1.-smoothstep(120.,420.,d));
        float maple=1.-smoothstep(265.,325.,distance(world.xz,vec2(940.,430.)));
        color+=maple*(1.-bark)*painted*vec3(.54,.39,.09)*(.47+.53*max(0.,-l));
        color*=1.-.23*vCrownShade.y-.19*bark*vCrownShade.x;
        color*=mix(vec3(1.),vec3(.47,.54,.71),moonGlow);
        float height=smoothstep(168.,460.,cameraPosition.y);
        float haze=smoothstep(mix(150.,600.,height),mix(2600.,5600.,height),d);
        haze=mix(haze,1.,mist*.72*smoothstep(8.,245.,d));
        color=mix(color,mix(hazeColor,cloudHighlight,mist*.48),haze);
        color=mix(color,skyHorizon,.34*(1.-height)*smoothstep(510.,1040.,d));
        gl_FragColor=vec4(color,.03);
      }`,
  })
  Object.assign(material.defaultAttributeValues,paint.defaultAttributeValues)
  return material
}

function portMidLeaves(source: THREE.ShaderMaterial, crownCenter: THREE.Vector3) {
  const mat = source.clone()
  mat.uniforms = { ...source.uniforms, uCrownCenter: { value: crownCenter.clone() } }
  mat.vertexShader = withCrownDistVertex(source.vertexShader)
  mat.fragmentShader = `varying float vCrownDist;\n` + source.fragmentShader.replace(
    'if (leafAlpha < 0.5) discard;',
    `if (vLeafCard.y > 0.25) {
            float cardFade = smoothstep(52.0, 65.0, vCrownDist);
            float dry = .045 * (wash(world.xz * 7.5 + world.y * 5.3) - .5);
            if (leafClusterMask(vLeafCard) + dry < mix(0.0, 1.15, cardFade)) discard;
          } else if (leafAlpha < 0.5) discard;`,
  )
  Object.assign(mat.defaultAttributeValues, source.defaultAttributeValues)
  return mat
}

// Small cells answer proximity queries. Neighbouring cells share draw buffers
// only *after* choosing detail, so a near crown never promotes its neighbours.
function canopyDetail(flora:THREE.InstancedMesh[]) {
  const tiles=new Map<string,THREE.InstancedMesh[]>()
  for(const mesh of flora){
    if(!tall.has(mesh.name)) continue
    const {x,z}=mesh.boundingSphere!.center
    const key=[mesh.userData.island,mesh.name,Math.floor(x/300),Math.floor(z/300)].join(':')
    if(!tiles.has(key)) tiles.set(key,[])
    tiles.get(key)!.push(mesh)
  }
  const midCache=new Map<THREE.BufferGeometry,THREE.BufferGeometry>()
  const farCache=new Map<THREE.BufferGeometry,THREE.BufferGeometry>()
  const midMatCache=new Map<string,THREE.ShaderMaterial>()
  const portMidMatCache=new Map<string,THREE.ShaderMaterial>()
  const matrix=new THREE.Matrix4(),farLeaves=horizonLeaves(false)
  const stands=Array.from(tiles.values(),cells=>{
    const source=cells[0],full=source.geometry,mirrorGeo=source.userData.reflectGeometry
    const conifer=source.name==='SugiCedar' || source.name==='CoastalPine'
    const coreStep=.68, foliageStep=conifer?.82:.42
    if(!midCache.has(full)) midCache.set(full,distantCanopy(full,coreStep,1.24,1.08,.65,foliageStep))
    if(!farCache.has(full)) farCache.set(full,farEnvelopeCanopy(full,coreStep,.65,foliageStep))
    const crownCenter=(full.boundingSphere ?? (full.computeBoundingSphere(), full.boundingSphere!)).center
    if(!midMatCache.has(source.name)) midMatCache.set(source.name,horizonLeaves(true,crownCenter))
    if(!portMidMatCache.has(source.name)) portMidMatCache.set(source.name,portMidLeaves(source.material as THREE.ShaderMaterial,crownCenter))
    const midLeaves=midMatCache.get(source.name)!, portMid=portMidMatCache.get(source.name)!
    const farCrown=farCache.get(full)!
    const capacity=cells.reduce((n,m)=>n+m.count,0)
    // Keep culled trees in a fourth, unsubmitted buffer so scene queries and
    // photo tools can still enumerate every trunk exactly once.
    const draws=[full,midCache.get(full)!,farCrown,farCrown].map((geometry,idx)=>{
      const mat=idx===0?source.material:idx===1?midLeaves:farLeaves
      const mesh=new THREE.InstancedMesh(geometry,mat,capacity)
      mesh.name=source.name
      mesh.userData.island=source.userData.island
      mesh.userData.reflectGeometry=mirrorGeo
      mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage)
      mesh.instanceColor=new THREE.InstancedBufferAttribute(new Float32Array(capacity*3),3).setUsage(THREE.DynamicDrawUsage)
      mesh.count=0
      mesh.boundingSphere=new THREE.Sphere()
      if(idx===1 || idx===2) mesh.frustumCulled=false
      mesh.matrixAutoUpdate=false
      source.parent!.add(mesh)
      return mesh
    })
    const bounds=new THREE.Sphere()
    // Draw Early-Z opaque far canopies before cutout mid canopies to reject occluded fragments.
    draws[2].renderOrder=1
    draws[1].renderOrder=2
    const groups=cells.map(cell=>{
      bounds.union(cell.boundingSphere!)
      cell.removeFromParent()
      const crowns=Array.from({length:cell.count},(_,i)=>{
        cell.getMatrixAt(i,matrix)
        const crown=full.boundingSphere!.clone().applyMatrix4(matrix)
        crown.radius+=.55
        return crown
      })
      return {cell,crowns,levels:new Uint8Array(cell.count).fill(4),outside:false}
    })
    draws[1].boundingSphere!.copy(bounds)
    draws[2].boundingSphere!.copy(bounds)
    draws[3].boundingSphere!.copy(bounds)
    // Retain full-envelope opaque canopy silhouettes across sea & gorge horizons.
    const range=740
    return {bounds,groups,draws,range,outside:false,midLeaves,portMid}
  })
  // Expose the actual render batches, never detached cells with stale layers.
  const undergrowth=flora.filter(mesh=>!tall.has(mesh.name))
  flora.splice(0,flora.length,...undergrowth,...stands.flatMap(stand=>stand.draws))
  const eyePos=new THREE.Vector3(),view=new THREE.Frustum(),mirror=new THREE.Frustum()
  const flipY=new THREE.Matrix4().makeScale(1,-1,1)
  const previous=new THREE.Matrix4(),lastEye=new THREE.Vector3()
  let hasView=false
  return (eye?:Point & {y?:number},camera?:THREE.Camera)=>{
    // At the port the land shader cuts a moving, noise-shaped horizon. Use
    // the identical sky and discard path there, including in the reflection.
    const port=eye && Math.abs(eye.y??0)<38 && (eye.x+26)**2+(eye.z-558)**2<98**2
    if(camera){
      camera.updateWorldMatrix(true,false)
      matrix.multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse)
      if(eye && eye.y!==undefined){
        eyePos.set(eye.x,eye.y,eye.z)
        if(hasView && previous.equals(matrix) && lastEye.equals(eyePos)) return
        previous.copy(matrix)
        lastEye.copy(eyePos)
      }
      view.setFromProjectionMatrix(matrix)
      mirror.setFromProjectionMatrix(matrix.multiply(flipY))
    }
    hasView=!!camera && eye?.y!==undefined
    for(const stand of stands){
      const {bounds,groups,draws,range,midLeaves,portMid}=stand
      eyePos.set(eye?.x??0,eye?.y??bounds.center.y,eye?.z??0)
      const distance2=bounds.center.distanceToSquared(eyePos)
      const reflect=eyePos.y<108 && distance2<(112+bounds.radius)**2
      const visible=!eye || (distance2<=(range+bounds.radius)**2 && (!camera ||
        distance2<=(31+bounds.radius)**2 || view.intersectsSphere(bounds) || (reflect && mirror.intersectsSphere(bounds))))
      if(!visible && stand.outside) continue
      stand.outside=!visible
      draws[1].material=port ? portMid : midLeaves
      draws[2].material=port ? draws[0].material : farLeaves
      // Rotation typically changes only the horizon and hidden lists.
      // Leave stable, high-detail GPU buffers and their bounds untouched.
      let dirty=0
      for(const group of groups){
        const {cell,crowns,levels}=group
        const sphere=cell.boundingSphere!, d2=sphere.center.distanceToSquared(eyePos)
        // Do not frustum-cull shadow casters behind the eye. Test the reflected
        // frustum too, since a crown can appear only in the sea below the lens.
        if(eye && (!visible || d2>(range+sphere.radius)**2 || (camera && d2>(31+sphere.radius)**2 && !view.intersectsSphere(sphere) &&
           !(reflect && mirror.intersectsSphere(sphere))))){
          if(!group.outside){
            for(const level of levels) dirty|=1<<level
            levels.fill(3)
            dirty|=8
            group.outside=true
          }
          continue
        }
        group.outside=false
        for(let i=0;i<crowns.length;i++){
          const crown=crowns[i],d2=crown.center.distanceToSquared(eyePos)
          const nearCut=levels[i]===0?31:28
          const midCut=levels[i]===1?72:66
          const inView=!camera || d2<=28**2 || view.intersectsSphere(crown) || (reflect && d2<=112**2 && mirror.intersectsSphere(crown))
          const level=!eye ? 0 :
            d2>range*range || !inView ? 3 :
            d2<=nearCut*nearCut ? 0 :
            d2<=midCut*midCut ? 1 : 2
          if(levels[i]!==level){
            dirty|=(1<<level)|(1<<levels[i])
            levels[i]=level
          }
        }
      }
      if(dirty){
        for(let i=0;i<4;i++) if(dirty & (1<<i)) draws[i].count=0
        for(const {cell,levels} of groups) for(let i=0;i<cell.count;i++){
          if(!(dirty & (1<<levels[i]))) continue
          const mesh=draws[levels[i]]
          mesh.instanceMatrix.copyAt(mesh.count,cell.instanceMatrix,i)
          mesh.instanceColor!.copyAt(mesh.count++,cell.instanceColor!,i)
        }
        for(let i=0;i<3;i++){
          const mesh=draws[i]
          if(!mesh.count || !(dirty & (1<<i))) continue
          mesh.instanceMatrix.needsUpdate=mesh.instanceColor!.needsUpdate=true
          if(i===0){
            mesh.computeBoundingSphere()
            mesh.boundingSphere!.radius+=.8
          }
        }
      }
      for(const mesh of draws){
        mesh.visible=visible && mesh.count>0 && mesh!==draws[3]
        mesh.userData.noReflect=!reflect || mesh===draws[2]
      }
      const near=draws[0]
      near.userData.cullMainInstances=true
      if(near.visible && (!eye || near.boundingSphere!.distanceToPoint(eyePos)<=28)) near.layers.enable(2)
      else near.layers.disable(2)
    }
  }
}

function foliageDetail(flora: THREE.InstancedMesh[]) {
  const updateCanopy=canopyDetail(flora)
  updateCanopy()
  const cache = new Map<string, { far: THREE.BufferGeometry; horizon: THREE.BufferGeometry }>()
  const batches = flora.filter(mesh=>!tall.has(mesh.name)).map(mesh => {
    const full = mesh.geometry, grass = carpet.has(mesh.name)
    const sunflower = mesh.name === 'Sunflower'
    if (!cache.has(mesh.name)) {
      // The revised short tuft carries detailed curved blades. Keep them
      // at arm's length and reduce to about 32 faces in the middle distance.
      const shrub = mesh.name === 'LushShrub' || mesh.name === 'HydrangeaBush' || mesh.name === 'TeaHedge'
      const step = stone(mesh.name as Flora) ? .22 : shrub ? .22 :
        mesh.name === 'GrassTuftSoft' ? .09 : mesh.name==='SusukiPlume' ? .115 : grass ? .075 : sunflower ? .095 : .16
      const far = shrub && full.hasAttribute('uv1')
        ? distantCanopy(full, step, .42, 1.12, .18, step)
        : distantFlora(full, step, false, step, shrub ? .18 : .65)
      const horizon = sunflower ? distantFlora(full, .19) : far
      cache.set(mesh.name, { far, horizon })
    }
    const lod = cache.get(mesh.name)!
    const ground = full.getAttribute('instanceGround') as THREE.InstancedBufferAttribute | undefined
    const far = ground ? foliageView(lod.far, ground) : lod.far
    const horizon = ground || grass ? far : lod.horizon
    const rock = mesh.name === 'MossRock' || mesh.name === 'LayeredCliffRock'
    const canopy = full.hasAttribute('uv1') && !sunflower && !grass
    const limit = rock ? 24 : mesh.name === 'TeaHedge' ? 34 : canopy ? 32 : sunflower ? 38 : mesh.name === 'GrassTuftSoft' ? 18 : grass ? 32 : 42
    // A sparse grove can have a large bounding sphere. Test the actual
    // crowns inside it, so an empty corner cannot promote a whole forest.
    const matrix = new THREE.Matrix4()
    const footprints = rock || canopy ? Array.from({ length: mesh.count }, (_, i) => {
      mesh.getMatrixAt(i, matrix)
      return full.boundingSphere!.clone().applyMatrix4(matrix)
    }) : undefined
    const range = rock ? 135 : grass ? 105 : sunflower ? 235 : 175
    // Fine blades fill only a few samples. Let opaque paths and walls
    // populate depth first, especially when looking across the whole valley.
    if (grass) mesh.renderOrder = 2
    return { mesh, full, sunflower, far, horizon, bounds: mesh.boundingSphere!, footprints, limit, range }
  })
  // Hide whole areas from Three's main, depth and reflection traversals.
  // Keep individual batch bounds for exact LOD at the active area's edges.
  const areas=new Map<string,{root:THREE.Group; bounds:THREE.Sphere; cells:typeof batches}>()
  for(const cell of batches){
    const {mesh,bounds,range}=cell
    const key=Math.floor(bounds.center.x/144)+','+Math.floor(bounds.center.z/144)
    if(!areas.has(key)){
      const root=group(mesh.parent!)
      root.matrixAutoUpdate=false
      root.userData.noReflect=true
      areas.set(key,{root,bounds:new THREE.Sphere(),cells:[]})
    }
    const area=areas.get(key)!
    area.root.add(mesh)
    area.cells.push(cell)
    area.bounds.union(new THREE.Sphere(bounds.center,bounds.radius+range))
  }
  const previousEye=new THREE.Vector3(Infinity,Infinity,Infinity)
  return (eye?: Point & { y?: number },camera?:THREE.Camera) => {
    updateCanopy(eye,camera)
    // Rock and ground-cover LOD depends only on translation, not camera yaw.
    if(eye && previousEye.x===eye.x && previousEye.y===eye.y && previousEye.z===eye.z) return
    previousEye.set(eye?.x??Infinity,eye?.y??Infinity,eye?.z??Infinity)
    for(const {root,bounds:area,cells} of areas.values()){
      const visible=!eye || (eye.x-area.center.x)**2+(eye.z-area.center.z)**2+((eye.y??area.center.y)-area.center.y)**2<=area.radius**2
      if(!visible){
        if(root.visible) for(const {mesh} of cells) mesh.visible=false
        root.visible=false
        continue
      }
      root.visible=true
      for (const { mesh, full, sunflower, far, horizon, bounds, footprints, limit, range } of cells) {
        if (!eye) { mesh.visible = true; mesh.geometry = full; continue }
        const dx = eye.x - bounds.center.x, dz = eye.z - bounds.center.z, dy = (eye.y ?? bounds.center.y) - bounds.center.y
        const d2 = dx * dx + dy * dy + dz * dz
        mesh.visible = d2 <= (range + bounds.radius) ** 2
        if (!mesh.visible) continue
        const d = Math.sqrt(d2), gap = d - bounds.radius
        // A two-metre release band avoids repeatedly promoting a whole tile
        // when a rotating boom grazes the same plant on successive frames.
        const threshold = mesh.geometry === full ? limit + 4 : limit
        if (sunflower && d > 118) mesh.geometry = horizon
        else if ((sunflower ? d : gap) > threshold) mesh.geometry = far
        else if (footprints && gap <= limit + 2) {
          mesh.geometry = far
          for (const { center, radius } of footprints) {
            const dx = eye.x - center.x, dz = eye.z - center.z, dy = (eye.y ?? center.y) - center.y
            if (dx * dx + dy * dy + dz * dz <= (threshold + radius) ** 2) { mesh.geometry = full; break }
          }
        } else mesh.geometry = full
      }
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

function winterFoliage(source:THREE.BufferGeometry){
  const geometry=geometryView(source), colors=source.getAttribute('color').clone()
  const normals=source.getAttribute('normal'), positions=source.getAttribute('position')
  const indigo=new THREE.Color(0x354e77), snow=new THREE.Color(0xf1f9ff), shade=new THREE.Color()
  for(let index=0;index<colors.count;index++){
    if(colors.getY(index)<colors.getX(index)*.96 && positions.getY(index)<2.5) continue
    const frost=archipelago.smooth(-.48,.62,normals.getY(index)+.17*Math.sin(positions.getY(index)*3.2))
    shade.copy(indigo).lerp(snow,.09+.91*frost)
    colors.setXYZ(index,shade.r,shade.g,shade.b)
  }
  return geometry.setAttribute('color',colors)
}

function petalFaces(source:THREE.BufferGeometry){
  const geometry=foliageView(source), colors=source.getAttribute('color').clone()
  for(let index=0;index<colors.count;index++){
    const light=.61+.39*colors.getX(index)
    colors.setXYZ(index,light,light,light)
  }
  return geometry.setAttribute('color',colors)
}

function localUnderstory(scene:THREE.Object3D,kits:Kit<'flora'>){
  const spawn=library('flora',kits), pose=new THREE.Object3D(), shade=new THREE.Color()
  const kinds=['MeadowGrass','GrassTuftSoft','CloverPatch','FallenLeaves'] as const
  const patches=kinds.map(name=>{
    const source=meshOf(spawn(name),name).geometry
    const painted=name==='FallenLeaves'?petalFaces(source):source
    const geometry=distantFlora(painted,.093)
    const mesh=new THREE.InstancedMesh(geometry,foliageMaterial(name),4800)
    mesh.name=name
    mesh.renderOrder=2
    mesh.count=0
    mesh.userData.noReflect=true
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage)
    scene.add(mesh)
    return mesh
  })
  type Clump={matrix:THREE.Matrix4;kind:number;color:number;radius:number}
  const cells=new Map<number,Clump[]>(), sphereCenter=new THREE.Vector3()
  let lastX=Infinity,lastZ=Infinity,lastY=Infinity
  function scatter(east:number,south:number,key:number){
    const clumps:Clump[]=[], random=seeded(Math.imul(key,2654435761))
    const island=archipelago.islandAt(east*20+10,south*20+10)
    if(!island || island==='winter') return clumps
    const spring=island==='spring', autumn=island==='autumn'
    for(let index=0;index<36;index++){
      const x=east*20+random()*20,z=south*20+random()*20
      if(spring && Math.abs(x+690)<71 && (Math.abs(z-420)<6 || Math.abs(x+689)<8)) continue
      const th=terrainHeight(x,z)
      if(th<.8) continue
      const dx=terrainHeight(x+.4,z)-terrainHeight(x-.4,z),dz=terrainHeight(x,z+.4)-terrainHeight(x,z-.4)
      if(!(Math.abs(dx)+Math.abs(dz)<1.02) || .8/Math.hypot(dx,.8,dz)<.78) continue
      if(archipelago.road(x,z).distance<1.75) continue
      const y=meshHeight(scene,x,z)
      if(y<1 || Math.abs(y-th)>.4) continue
      if(autumn && Math.abs(x-690)<44 && Math.abs(z-400)<33 && !archipelago.clearForScatter(x,z)) continue
      if((archipelago.effectiveWaterAt(x,z)??-Infinity)>y-.05) continue
      const litter=(spring || autumn) && index%3===0
      const kind=litter?3:Math.floor(random()*3)
      const size=.8+random()*1.06
      pose.position.set(x,y+(litter?.015:-.052*size),z)
      pose.rotation.set(-Math.atan2(dz,.8),turn*random(),Math.atan2(dx,.8),'ZXY')
      pose.scale.setScalar(size)
      pose.updateMatrix()
      const color=litter?spring?0xffbded:0xff8e37:autumn?0xffca68:0xe4ffad
      clumps.push({matrix:pose.matrix.clone(),kind,color,radius:index<8?176:index<18?108:58})
    }
    return clumps
  }
  // This ground cover has neither shadows nor reflections. Keep a padded
  // frustum for the next few degrees of orbit instead of submitting a full
  // circle of grass. Reuse the scatter cells even as the view turns.
  const view=new THREE.Frustum(),projection=new THREE.Matrix4(),tapered=new THREE.Matrix4()
  const lastDirection=new THREE.Vector3(),direction=new THREE.Vector3(),tuft=new THREE.Sphere()
  let lastProjectionX=0,lastProjectionY=0
  return (eye:Point & {y?:number},camera?:THREE.Camera)=>{
    const altitude=eye.y??0
    const px=camera?.projectionMatrix.elements[0]??0,py=camera?.projectionMatrix.elements[5]??0
    if(camera) direction.set(0,0,-1).transformDirection(camera.matrixWorld)
    if(Math.hypot(eye.x-lastX,eye.z-lastZ,altitude-lastY)<3.5 &&
      px>=.97*lastProjectionX && py>=.97*lastProjectionY && (!camera || direction.dot(lastDirection)>.985)) return
    lastX=eye.x;lastZ=eye.z;lastY=altitude
    lastProjectionX=px;lastProjectionY=py
    lastDirection.copy(direction)
    if(camera) view.setFromProjectionMatrix(projection.multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse))
    if(cells.size>2400) cells.clear()
    for(const patch of patches) patch.count=0
    for(let east=Math.floor(eye.x/20)-11;east<=Math.floor(eye.x/20)+11;east++){
      for(let south=Math.floor(eye.z/20)-11;south<=Math.floor(eye.z/20)+11;south++){
        if((east*20+10-eye.x)**2+(south*20+10-eye.z)**2>224**2) continue
        const key=archipelago.roadCellKey(east,south)
        let clumps=cells.get(key)
        if(!clumps){ clumps=scatter(east,south,key); cells.set(key,clumps) }
        for(const {matrix,kind,color,radius} of clumps){
          const elements=matrix.elements
          const d2=(elements[12]-eye.x)**2+(elements[14]-eye.z)**2+(elements[13]-altitude)**2
          if(d2>radius**2) continue
          const d=Math.sqrt(d2)
          if(camera){
            tuft.center.setFromMatrixPosition(matrix)
            tuft.radius=9+.22*d
            if(!view.intersectsSphere(tuft)) continue
          }
          const patch=patches[kind]
          if(patch.count>=4800) continue
          patch.setColorAt(patch.count,shade.setHex(color))
          if(d>radius*.78){
            const fade=archipelago.smooth(radius,radius*.78,d), s=.18+.82*fade
            tapered.copy(matrix)
            const te=tapered.elements
            te[0]*=s;te[1]*=s;te[2]*=s
            te[4]*=s;te[5]*=s;te[6]*=s
            te[8]*=s;te[9]*=s;te[10]*=s
            patch.setMatrixAt(patch.count++,tapered)
          } else {
            patch.setMatrixAt(patch.count++,matrix)
          }
        }
      }
    }
    sphereCenter.set(eye.x,altitude,eye.z)
    for(const patch of patches){
      patch.visible=patch.count>0
      if(!patch.visible) continue
      patch.instanceMatrix.needsUpdate=patch.instanceColor!.needsUpdate=true
      ;(patch.boundingSphere ??= new THREE.Sphere()).set(sphereCenter,232)
    }
  }
}


// Protect the entire glide between hoops, including the outside of a banked turn.
function crossesFlightLane(x:number, top:number, z:number, crown:number) {
  let from:Position=launchPad
  for(const ring of rings){
    const dx=ring.x-from.x, dz=ring.z-from.z
    const t=THREE.MathUtils.clamp(((x-from.x)*dx+(z-from.z)*dz)/(dx*dx+dz*dz),0,1)
    if(top+ring.radius+1>from.y+t*(ring.y-from.y) &&
       Math.hypot(x-from.x-dx*t,z-from.z-dz*t)<ring.radius+crown+1) return true
    from=ring
  }
  return false
}

// Tree occupancy uses 4 m cells. A 4096 stride keeps signed columns
// disjoint over the whole playable square, including the outer canopy.
export function placeGLBInstancedFlora(scene: THREE.Object3D, floraRoot: Kit<'flora'>) {
  const spawn=library('flora',floraRoot)
  const random=seeded(24196), occupied=new Set<number>(), pose=new THREE.Object3D()
  const batches=new Map<string,{name:Flora; island:Island; transforms:THREE.Matrix4[]}>()
  const trees:archipelago.Trunk[]=[]
  function plant(name:Flora,x:number,z:number,size:number,island:Island,yaw=random()*turn,ledgeY?:number) {
    const tree=tall.has(name)
    if(ledgeY===undefined && !tree && !stone(name) && archipelago.terrainNormalY(x,z)<.78) return
    // On the gorge flanks a wide, level root pad is rare. Seat these deep
    // trunks in the lower of the rendered face and the walking surface.
    const bank=tree && island==='autumn' && Math.hypot(x-940,z-430)<307
    const ravine=bank && x>=780 && x<=905 && z>=412 && z<=452
    let y=ledgeY ?? (bank ? Math.min(meshHeight(scene,x,z),terrainHeight(x,z))-.55*size :
      tree?rootHeight(scene,x,z):meshHeight(scene,x,z))
    if(bank && (archipelago.terrainNormalY(x,z)<(ravine?.21:.48) || archipelago.effectiveWaterAt(x,z)!==undefined ||
      Math.abs(x-995)<10 && z>469 && z<550)) return
    if(y===undefined || y<=.25) return
    if(tree) {
      const key=Math.floor(x/4)*4096+Math.floor(z/4)
      if(occupied.has(key) || clearForExpansion({x,z}) || archipelago.reserved({x,z},island)) return
      if(island==='winter' && (Math.abs(x-archipelago.skiAxis(z))<24 && z< -1020 ||
        Math.abs(x+40)<36 && Math.abs(z+616)<84)) return
      if(island==='autumn' && crossesFlightLane(x,y+6.5*size,z,5.2*size)) return
      if(name==='SugiCedar'){
        if(archipelago.terrainNormalY(x,z)<.64) return
        for(let i=0;i<8;i++){
          const px=x+1.6*Math.cos(i*Math.PI/4),pz=z+1.6*Math.sin(i*Math.PI/4)
          y=Math.min(y,Math.min(terrainHeight(px,pz),meshHeight(scene,px,pz))+.32*size)
        }
        if(!Number.isFinite(y)) return
      }
      occupied.add(key)
      trees.push({x,y:terrainHeight(x,z),z,scale:size,name})
      const side=Math.cos(yaw)*.66, front=Math.sin(yaw)*.66
      if(island!=='winter' && ledgeY===undefined) plant('MossRock',x+side,z+front,.42+.13*size,island,yaw)
    }
    const dense=island==='autumn' || island==='spring' && Math.abs(x+690)<122 && Math.abs(z-420)<80 ||
      island==='main' && Math.abs(x+54)<125 && Math.abs(z-510)<104
    const cell=tree?(dense?40:76):stone(name)?24:carpet.has(name)?32:64
    const key=island+':'+name+':'+Math.floor(x/cell)+':'+Math.floor(z/cell)
    if(!batches.has(key)) batches.set(key,{name,island,transforms:[]})
    pose.position.set(x,tree?y:y-(name==='FallenLeaves'?.008:stone(name)?.19:.054)*size,z)
    pose.rotation.y=yaw
    pose.scale.setScalar(size)
    pose.updateMatrix()
    batches.get(key)!.transforms.push(pose.matrix.clone())
  }
  for(const id of islandIds) {
    const s=islands[id]
    for(let i=0;i<s.radius*s.radius/(id==='winter'?118:158);i++){
      const a=random()*turn,r=Math.sqrt(random())*s.radius
      const x=s.x+r*Math.sin(a),z=s.z+r*Math.cos(a)
      if(Math.sin(x*.029)+Math.cos(z*.037)<-.94) continue
      const name=id==='spring'?'WeepingSakura':id==='winter'?'SugiCedar':
        id==='autumn'?(i%6===0?'SugiCedar':ginkgoGrove(x,z)?'GoldenGinkgo':'AutumnMaple'):
        id==='main'?'SummerCamphorA':'CoastalPine'
      plant(name,x,z,1.12+random()*1.38,id)
    }
  }
  // Jitter a world-space lattice so the far bank has the same cover per
  // square metre as the near bank. Keep the village and stage entries clear.
  const forest=seeded(944430)
  for(let east=-31;east<=31;east++) for(let south=-31;south<=31;south++){
    const x=940+(east+forest()*.84)*8.4, z=430+(south+forest()*.84)*8.4
    const r=Math.hypot(x-940,z-430)
    if(r<28 || r>260 || x<742 && Math.abs(z-403)<37) continue
    const cedar=((east*7+south*13)&7)===0
    const gold=!cedar && ginkgoGrove(x,z) && forest()>.21
    // Mature, wide crowns bridge the gap between trees on each shoulder.
    // Taper the canopy near the crest so the tower retains its silhouette.
    const scale=2.02+forest()*1.18
    const shoulder=archipelago.smooth(25,57,Math.abs(z-444))
    plant(cedar?'SugiCedar':gold?'GoldenGinkgo':'AutumnMaple',x,z,scale*(cedar?.82:1+.29*shoulder),'autumn',forest()*turn)
  }
  // Close gaps on the steep, near-facing wall without doubling the whole forest.
  for(let row=0;row<6;row++) for(let col=0;col<17;col++){
    const x=780+(col+forest()*.86)*7.36,z=412+(row+forest()*.86)*6.67
    const cedar=(row+col)%7===0
    plant(cedar?'SugiCedar':ginkgoGrove(x,z)?'GoldenGinkgo':'AutumnMaple',x,z,(2.02+forest()*1.18)*(cedar?.82:1),'autumn',forest()*turn)
  }
  for(let i=0;i<480;i++){
    const x=617+forest()*159,z=310+forest()*63
    const cedar=i%6===0
    plant(cedar?'SugiCedar':i%5?'AutumnMaple':'GoldenGinkgo',x,z,(1.26+forest()*1.28)*(cedar?.85:1),'autumn',forest()*turn)
  }
  for(let index=0;index<850;index++){
    const x=649+random()*86, z=374+random()*61
    if(!archipelago.clearForScatter(x,z) || archipelago.creekWaterAt(x,z)!==undefined) continue
    const tree=index%13===0
    plant(tree?(index%2?'AutumnMaple':'GoldenGinkgo'):index%3?'SusukiPlume':'FallenLeaves',x,z,.8+random()*.74,'autumn')
  }
  for(let index=0;index<305;index++){
    const x=-132+random()*158,z=448+random()*71
    plant(index%2?'SummerCamphorA':'SummerCamphorB',x,z,.97+random()*.89,'main')
  }
  for(let row=0;row<6;row++) for(let index=0;index<32;index++){
    const x=-108+index*1.45, z=491+row*3.6+2*Math.sin(x*.08)
    if(archipelago.road(x,z).distance>3) plant('TeaHedge',x,z,1.13,'main',-.16*Math.cos(x*.08))
  }
  for(let i=0;i<48;i++){
    const x=-756+i*3.15, side=i%2?1:-1
    plant('WeepingSakura',x,420+side*(13.1+random()*5),.83+random()*.54,'spring')
    if(Math.abs(x+689)>9 && i%3!==0)
      plant('HydrangeaBush',x,420+side*(6.6+random()),.85,'spring')
  }
  // Replace plants rejected on the cliff with clumps on the level canal banks.
  for(let i=0;i<12;i++){
    const x=-745+3.38*i,z=420+(i%2?1:-1)*(8.8+.57*Math.cos(i))
    plant('HydrangeaBush',x,z,.78+.15*Math.cos(i),'spring',2.4*i)
  }
  for(let i=0;i<1280;i++){
    const x=-756+random()*138,z=420+(random()-.5)*32
    if(Math.abs(z-420)<6 || Math.abs(x+689)<8 || !archipelago.clearForScatter(x,z)) continue
    plant(i%3?'GrassTuftSoft':'FallenLeaves',x,z,.55+random()*.82,'spring')
  }
  for(let i=0;i<440;i++){
    const x=sunflowerMeadow.x+(random()-.5)*102, z=480+(i%2?1:-1)*(3+random()*8)
    plant('Sunflower',x,z,.75+random()*.55,'main',-.4+random()*.8)
  }
  for(let row=0;row<teaField.rows;row++) for(let i=-12;i<=12;i++)
    if(Math.abs(i)>1) plant('TeaHedge',183+i*1.32,369+row*3,1.09,'main',0)
  // Replace lost crest trees on gentler winter shoulders. Keep this random
  // stream independent of the established gardens and their collision sites.
  const foothill=seeded(8196),winter=islands.winter
  for(let i=0;i<580;i++){
    const a=foothill()*turn,r=Math.sqrt(foothill())*winter.radius
    plant('SugiCedar',winter.x+r*Math.sin(a),winter.z+r*Math.cos(a),1.12+foothill()*1.38,'winter',a)
  }
  // Break up the southeast ridge and the edge of the small peak. Use the
  // same crown clearance and occupied cells as the original flight grove.
  for(const [i,[x,z]] of [[948,448],[952,452],[960,450],[966,456],[973,459],[981,464],
    [987,468],[978,476],[985,483],[1008,473],[1015,479],[1021,486],[977,421],
    [981,426],[1002,435],[1010,438],[1022,433],[1031,424],[1046,415]].entries())
    plant(i%3===1?'GoldenGinkgo':'AutumnMaple',x,z,2.55+.59*foothill(),'autumn',i*2.4)

  // Dress Kiyomizu Stage's north cliff shoulder (z=394..417, x=912..978) strictly on
  // real measured terrain height (never mid-air in front of the stage railing!).
  const cliffRng=seeded(938428)
  const minFootprintY=(cx:number,cz:number,r:number)=>{
    let low=meshHeight(scene,cx,cz)
    for(let k=0;k<8;k++){
      const a=k*Math.PI/4, h=meshHeight(scene,cx+r*Math.cos(a),cz+r*Math.sin(a))
      if(Number.isFinite(h)) low=Math.min(low,h)
    }
    return low
  }
  const maxFootprintY=(cx:number,cz:number,r:number)=>{
    let hi=meshHeight(scene,cx,cz)
    for(let k=0;k<8;k++){
      const a=k*Math.PI/4, h=meshHeight(scene,cx+r*Math.cos(a),cz+r*Math.sin(a))
      if(Number.isFinite(h)) hi=Math.max(hi,h)
    }
    return hi
  }
  for(const [i,[x,z]] of [
    [916,404],[922,402],[928,401],[934,403],[940,405],[946,406],
    [953,405],[960,407],[967,410],[974,413],[920,395],[932,396],[944,398],[956,399],
  ].entries()){
    const low=Math.min(terrainHeight(x,z),minFootprintY(x,z,1.2))
    if(!Number.isFinite(low) || low<75 || archipelago.terrainNormalY(x,z)<.32) continue
    const sp:Flora=i%4===0?'CoastalPine':i%3===1?'GoldenGinkgo':'AutumnMaple'
    plant(sp,x,z,2.15+.55*cliffRng(),'autumn',i*1.9,low-.65)
  }

  // The return pier faces a bank too steep for ordinary scatter. Embed low, wide
  // horizontal mossy rock shelves deeply into the bluff (never vertical protruding boulders).
  const shelves=group(scene,-622,0,433)
  shelves.name='SpringHarborLedges'
  shelves.userData.cutoff=620
  shelves.userData.noReflect=true
  const garden=seeded(622444)
  for(const [i,[x,z]] of [[-642,429.2],[-635,430],[-629,428.4],[-615,428.8],[-608,429.4],[-602,431.2],
    [-640,433],[-633.5,433.4],[-627.5,432.2],[-616.5,432.6],[-610,433.8],[-604.5,434.6],
    [-644,435.4],[-636.5,436],[-630.5,435.6],[-613.5,435.6],[-607,436.5],[-599.5,435.8]].entries()){
    if(archipelago.reserved({x,z},'spring') || clearForExpansion({x,z})) continue
    const y=meshHeight(scene,x,z),width=2.15+garden()*.75
    const rimLow=minFootprintY(x,z,1.15), rimHigh=maxFootprintY(x,z,1.15)
    if(!Number.isFinite(y) || !Number.isFinite(rimLow) || rimLow<1.4) continue
    if(rimHigh-rimLow<=2.35 && y-rimLow<=1.25){
      const ledge=group(shelves,x-shelves.position.x,rimLow,z-shelves.position.z)
      rock(ledge,i%2?0x5d6f64:0x55675f,0,-.52,-.24,width*1.08,.78,1.18).rotation.y=.22*(garden()-.5)
      rock(ledge,i%3?0x71924b:0x8aa354,0,-.20,-.20,width*.88,.46,.96)
    }
    // Keep iconic left-bank weeping sakuras deeply seated into the bluff (no detached root shards).
    if(rimHigh-rimLow<=4.2) plant('WeepingSakura',x,z,1.88+.78*garden(),'spring',i*2.4,rimLow-1.35)
    if(rimHigh-rimLow>2.35) continue
    for(const side of [-1,1]){
      const px=x+side*1.28,pz=z+.24
      if(archipelago.reserved({x:px,z:pz},'spring') || clearForExpansion({x:px,z:pz})) continue
      const py=meshHeight(scene,px,pz), pLow=minFootprintY(px,pz,.78)
      if(!Number.isFinite(py) || !Number.isFinite(pLow) || pLow<1.6 || py-pLow>1.15) continue
      plant('HydrangeaBush',px,pz,1.34+.38*garden(),'spring',garden()*turn,pLow-.44)
      for(let k=0;k<4;k++){
        const gx=px+.72*garden()-.36,gz=pz+.16*garden()-.08,gy=minFootprintY(gx,gz,.32)
        if(Number.isFinite(gy) && gy>1.6)
          plant('GrassTuftSoft',gx,gz,.95+garden()*.66,'spring',garden()*turn,gy-.22)
      }
    }
  }
  // Carry low mossy crest seams and sakuras across the upper brow of the return bluff.
  for(let i=0;i<15;i++){
    const x=-631+i*1.25,z=434.8+1.22*Math.sin(i*.48)+.28*Math.sin(i*2.4)
    const yc=meshHeight(scene,x,z), y=minFootprintY(x,z,.95), yh=maxFootprintY(x,z,.95)
    if(!Number.isFinite(y) || y<5 || yc-y>1.15 || yh-y>2.2 || archipelago.road(x,z).distance<5) continue
    rock(shelves,0x596f63,x+622,y-.48,z-433.25,1.76,.72,1.08)
    rock(shelves,i%3?0x7c9e51:0x6b904b,x+622,y-.18,z-433.2,1.46,.44,.90)
    if(i%3===1) plant('WeepingSakura',x,z-.4,1.95+.45*(i%4),'spring',i*1.7,y-.82)
  }
  // Frame the left green bluff above the Spring Harbor sandy beach with 3 deeply
  // rooted weeping sakuras so the starting pier composition stays lush (no rocks).
  for(const [i,[x,z,sc]] of [[-638,440.5,2.25],[-629,438.5,2.10],[-617,438.2,2.30]].entries()){
    const low=minFootprintY(x,z,1.2)
    if(Number.isFinite(low) && low>1.1) plant('WeepingSakura',x,z,sc,'spring',i*2.1+.6,low-1.35)
  }
  batch(shelves)

  // Blanket steep 30°–55° outer domes & peninsulas skipped by flat-pad rootHeight,
  // WITHOUT double-planting inside already-dense Kiyomizu Gorge (keeping 60 FPS!).
  const slopeCanopy=seeded(310999)
  const npcSites=[...Object.values(archipelago.residentSites),archipelago.braveMomo,archipelago.teaRest]
  const plantSlopeTree=(species:Flora,x:number,z:number,scale:number,island:Island)=>{
    if(archipelago.islandAt(x,z)!==island) return
    if(npcSites.some(r=>Math.hypot(x-r.x,z-r.z)<15)) return
    const ny=archipelago.terrainNormalY(x,z)
    if(ny<.48 || archipelago.road(x,z).distance<5.2 || archipelago.effectiveWaterAt(x,z)!==undefined) return
    const th=terrainHeight(x,z), mh=meshHeight(scene,x,z)
    if(th<2.2 || !Number.isFinite(mh)) return
    const low=Math.min(th,mh,minFootprintY(x,z,1.35))
    if(!Number.isFinite(low) || low<1.1) return
    plant(species,x,z,scale,island,slopeCanopy()*turn,low-.54*scale)
  }
  // (1) Spring Island eastern ridge dome (cures top-right bald green dome in v31_01)
  for(let gx=-535;gx<=-335;gx+=12.5) for(let gz=265;gz<=445;gz+=12.5){
    const x=gx+(slopeCanopy()-.5)*8.5, z=gz+(slopeCanopy()-.5)*8.5
    if(terrainHeight(x,z)<24) continue
    const sp:Flora=slopeCanopy()<.52?'CoastalPine':'WeepingSakura'
    plantSlopeTree(sp,x,z,1.95+slopeCanopy()*1.05,'spring')
  }
  // (2) Main Island upper peak dome
  for(let gx=-160;gx<=170;gx+=14.5) for(let gz=150;gz<=460;gz+=14.5){
    const x=gx+(slopeCanopy()-.5)*9.5, z=gz+(slopeCanopy()-.5)*9.5
    if(terrainHeight(x,z)<52) continue
    const sp:Flora=slopeCanopy()<.30?'CoastalPine':slopeCanopy()<.65?'SummerCamphorA':'SummerCamphorB'
    plantSlopeTree(sp,x,z,2.05+slopeCanopy()*1.10,'main')
  }
  // (3) Autumn outer peninsulas (esp. southern cape z=640..950 visible in v31_06 & outer gorge rims r>245)
  for(let gx=440;gx<=1340;gx+=15.2) for(let gz=140;gz<=955;gz+=15.2){
    const x=gx+(slopeCanopy()-.5)*10.5, z=gz+(slopeCanopy()-.5)*10.5
    const rGorge=Math.hypot(x-940,z-430)
    // Skip the already-dense r < 245 gorge lattice (except the bare southeast flank z > 465, x > 950)
    if((rGorge<245 && !(x>950 && z>465)) || (Math.abs(x-690)<52 && Math.abs(z-403)<42)) continue
    const r=slopeCanopy()
    const sp:Flora=r<.18?'SugiCedar':ginkgoGrove(x,z)&&r<.62?'GoldenGinkgo':'AutumnMaple'
    plantSlopeTree(sp,x,z,(sp==='SugiCedar'?1.85:2.35)+slopeCanopy()*1.25,'autumn')
  }
  // Sea-breeze coastal sunflower corridor along the sunny southeast oceanfront meadow brow
  // (175, 645) -> (224, 715), keeping a clean 6.0m central grass path overlooking the open sea horizon.
  const coastalSf=seeded(306203), sfUx=Math.sin(2.531), sfUz=-Math.cos(2.531), sfRx=-sfUz, sfRz=sfUx
  for(let i=0;i<280;i++){
    const along=-6+coastalSf()*72, side=(i%2?1:-1)*(3.1+coastalSf()*10.5)
    const x=185+sfUx*along+sfRx*side, z=655+sfUz*along+sfRz*side
    if(terrainHeight(x,z)>4.5)
      plant('Sunflower',x,z,.82+coastalSf()*.56,'main',2.531-.45+coastalSf()*.9)
  }
  const prototypes=new Map<Flora,THREE.BufferGeometry>()
  const frost=new Map<Flora,THREE.BufferGeometry>()
  const meshes:THREE.InstancedMesh[]=[], silhouettes=new Map<Flora,THREE.BufferGeometry>()
  const tint=new THREE.Color()
  for(const {name,island,transforms} of batches.values()){
    if(!prototypes.has(name)) {
      const geometry=meshOf(spawn(name),name).geometry
      prototypes.set(name,name==='FallenLeaves'?petalFaces(geometry):geometry)
    }
    const snowy=island==='winter' && !stone(name)
    if(snowy && !frost.has(name)) frost.set(name,winterFoliage(prototypes.get(name)!))
    const source=(snowy?frost:prototypes).get(name)!
    const ground=blades.has(name)?new THREE.InstancedBufferAttribute(new Float32Array(transforms.length*3),3):undefined
    const mesh=new THREE.InstancedMesh(ground?foliageView(source,ground):source,foliageMaterial(name),transforms.length)
    mesh.matrixAutoUpdate=false
    mesh.name=name
    mesh.userData.island=island
    if(tall.has(name)){
      if(!silhouettes.has(name)) silhouettes.set(name,distantFlora(source,1.28))
      mesh.userData.reflectGeometry=silhouettes.get(name)
      mesh.layers.enable(2)
    }else mesh.userData.noReflect=true
    transforms.forEach((matrix,i)=>{
      mesh.setMatrixAt(i,matrix)
      if(name==='FallenLeaves') tint.setHex(island==='spring'?(i%3?0xffbedd:0xfff4f8):(i%3?0xef6329:0xffb137))
      else tint.setHex(island==='winter'?0xe6eeff:island==='autumn'?(name==='SugiCedar'?0x487a54:name==='AutumnMaple'?[0xff483b,0xff8c45,0xff5939][i%3]:0xffdf84):island==='spring'?0xffe4e4:0xf4ffbc)
      mesh.setColorAt(i,tint.multiplyScalar(.83+random()*.38))
      ground?.setXYZ(i,.41,.62,.25)
    })
    mesh.computeBoundingSphere()
    mesh.boundingSphere!.radius+=.8
    meshes.push(mesh)
    scene.add(mesh)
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
  camera?: THREE.Camera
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
    [0x7899bc, 0xe6edff, 0x6598ae, 0xf1b453],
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
    const grounded = (site: Position) => site.y>0 && Number.isFinite(site.y)
    const boards = [...signs, ...Object.values(archipelago.trialSigns)].filter(site => grounded(site))
      .map(site => place(scene, spawn('Signboard'), site, signYaw(site)))
    const sketches = easels.flatMap((site, index) => {
      if (!grounded(site)) return []
      const root = place(scene, spawn('SketchEasel'), site)
      root.add(regionalPrint(index))
      return [root]
    })
    const bells = docks.map(dock => place(scene, spawn('DockBell'), dock.bell, dock.direction < 0 ? Math.PI : 0))
    const stands = winds.filter(site => grounded(site))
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
    const pickups = (sites.finds ?? []).map(site => {
      const root = place(scene, spawn('PuffFruit'), site)
      // The kit's gold filaments share a bright emissive pigment with other
      // props. Give each dew its own gain without cloning the scene uniforms.
      const warmth = new THREE.Color(0)
      root.traverse(node => {
        if (!(node instanceof THREE.Mesh)) return
        const m = node.material
        if (!(m instanceof THREE.ShaderMaterial) || !m.uniforms.emissive) return
        node.material = new THREE.ShaderMaterial({
          name: 'WindDewWax', vertexShader: m.vertexShader, fragmentShader: m.fragmentShader,
          defines: m.defines, vertexColors: m.vertexColors, side: m.side,
          uniforms: { ...m.uniforms, emissive: { value: warmth } },
        })
        Object.assign(node.material.defaultAttributeValues, m.defaultAttributeValues)
      })
      return {
        site, root, warmth, from: new THREE.Vector3(),
        collected: undefined as boolean | undefined, started: -Infinity, progress: 1, initialScale: 1,
      }
    })
    for (const prop of [...boards, ...sketches, ...bells, ...chimes]) prop.userData.noReflect = true
    for (const { root } of [...buds, ...pickups]) root.userData.noReflect = true
    function update(seconds: number, state: GLBPropState = {}) {
      for (const bud of buds) bud.update(seconds, state.awake?.has(bud.site.id) ?? false)
      for (const { site, ringing } of bellsInWind) ringing.value = Number(state.awake?.has(site.id) ?? false)
      for (const item of pickups) {
        const { site, root } = item
        const collected = state.rewards?.has(site.id) ?? false
        const p = state.player
        const d = !p || collected ? Infinity : Math.hypot(p.x-site.x, p.y-site.y, p.z-site.z)
        const glow = (1 - archipelago.smooth(1, 6, d)) * (.93 + .07*Math.sin(8*seconds+site.x))
        item.warmth.setRGB(.107*glow, .042*glow, .008*glow)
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
        root.visible = nearby(site, state.focus, 32) && (!state.player || Math.abs(site.y - state.player.y) < 26)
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
  const bay = { x: -21, z: islandLayout.docks[1].end }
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
  const gulls = Array.from({ length: 18+archipelago.seaPasses.length*5 }, (_, index) => {
    const root = spawn('Seagull')
    root.userData.noReflect=true
    scene.add(root)
    const center=index<10?bay:index<18?islands.reef:archipelago.seaPasses[Math.floor((index-18)/5)]
    return { root, left: joint(root, 'SeagullWingL'), right: joint(root, 'SeagullWingR'), center }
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
    const night = daylight.state.lanternGlow > .65
    sleeping.visible = false
    for (const [i, bird] of sleeping.children.entries()) {
      bird.visible = night && (!player || (bird.position.x-player.x)**2 + (bird.position.z-player.z)**2 +
        (bird.position.y-(player.y??0))**2 < 260**2)
      if (!bird.visible) continue
      sleeping.visible = true
      bird.rotation.x = .19 + .018 * Math.sin(seconds * 1.6 + i)
    }
    for (let index = 0; index < gulls.length; index++) {
      const { root, left, right, center } = gulls[index]
      root.visible = (!night || index === 0 || index === 10) && nearby(center,player,230)
      if (!root.visible) continue
      const angle = seconds * .19 + index * 3.82, radius = 15 + index
      const sin = Math.sin(angle), cos = Math.cos(angle)
      root.position.set(center.x + sin * radius, (index < 10 ? 9 : index<18?islands.reef.peak+4:17) + index % 6 * 2.2 + Math.sin(2 * angle), center.z + cos * 13)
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
      const [cx, cz, level] = pool ? terraces.pool : [bridge.x, bridge.z - 3, archipelago.hotCreek[0].y]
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
  const cover = localUnderstory(scene,kits)
  const factory = createGLBPropsFactory(kits)
  const props = factory.place(scene, sites)
  const wildlife = placeGLBWildlifeAndHarbor(scene, kits)
  function update(seconds: number, songAt: Point, song: number, state?: GLBPropState) {
    detail(state?.eye ?? state?.focus,state?.camera)
    if(state?.eye) cover(state.eye,state.camera)
    architecture.update(seconds)
    props.update(seconds, state)
    wildlife(seconds, songAt, song, state?.player)
  }
  return { architecture, flora, factory, props, update }
}
