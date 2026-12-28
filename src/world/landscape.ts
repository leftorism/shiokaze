import * as THREE from 'three'
import { gouache } from '../render/pixelRenderer'
import { aqueductPath, bambooCreek, buildings, docks, flightHill, gridStride, islandIds, islands,
  mapleCreek, road, roads, shore, smooth, terrainHeight, validateGrounding, type Position } from './islandTerrain'
import { beam, box, cluster, group, pole, rock, seeded, sheet } from './model'
import { seaBreeze } from './breeze'
import type { Parent, XYZ } from './model'

const rand = seeded(24196)
const pick = (palette: number[]) => palette[Math.floor(rand() * palette.length)]
const grass = new THREE.Color(0x90c94e), ochre = new THREE.Color(0xf0ce87), sand = new THREE.Color(0xffe1a6)
const stone = new THREE.Color(0x988d76), chalk = new THREE.Color(0xc6b69a)

const streamStone = new THREE.Color(0x577e79), creekSand = new THREE.Color(0xb6b38a), moss = new THREE.Color(0x5caa74)
function streamDistance(x: number, z: number, course: Position[]) {
  let best = 25
  for (let i = 1; i < course.length; i++) {
    const a = course[i - 1], b = course[i]
    const dx = b.x - a.x, dz = b.z - a.z
    const t = THREE.MathUtils.clamp(((x - a.x) * dx + (z - a.z) * dz) / (dx * dx + dz * dz), 0, 1)
    best = Math.min(best, (x - a.x - t * dx) ** 2 + (z - a.z - t * dz) ** 2)
  }
  return Math.sqrt(best)
}

export function buildLand(scene: Parent) {
  for (const id of islandIds) {
    const island = islands[id]
    const stride = gridStride(id)
    const half = Math.ceil((island.radius * 1.08 + 2) / stride), size = half * 2 + 1
    const vertices = new Float32Array(size * size * 3), colors = new Float32Array(vertices.length)
    const indices: number[] = []
    const base = new THREE.Color(id === 'spring' ? 0xb7cd66 : id === 'autumn' ? 0xe2b74e : 0x91c74d)
    for (let row = 0; row < size; row++) for (let col = 0; col < size; col++) {
      const index = row * size + col
      const x = island.x + (col - half) * stride, z = island.z + (row - half) * stride
      const depth = shore(id, x, z)
      const y = depth < -2 ? -3 : terrainHeight(x, z)
      vertices.set([x, y, z], index * 3)
      if (row && col && depth > -1.8) indices.push(index - size - 1, index - 1, index, index - size - 1, index, index - size)
    }
    const geometry = new THREE.BufferGeometry()
    geometry.setAttribute('position', new THREE.BufferAttribute(vertices, 3))
    geometry.setIndex(indices)
    geometry.computeVertexNormals()
    const normal = geometry.getAttribute('normal')
    const shade = new THREE.Color()
    for (let index = 0; index < vertices.length / 3; index++) {
      const x = vertices[index * 3], y = vertices[index * 3 + 1], z = vertices[index * 3 + 2]
      if (y < -2) continue
      const accent = Math.sin(x * .71 + z * .52) + Math.cos(z * 1.21 - x * .23) * .5
      const slope = normal.getY(index)
      shade.copy(base).lerp(grass, .14 * (1 + accent)).multiplyScalar(.97 + .057 * accent + .06 * rand())
      if (id !== 'reef') shade.lerp(sand, 1 - smooth(1.8, 3.35, y + accent * .28))
      if (y > 65) shade.lerp(moss, smooth(90, 115, y) * (1 - smooth(157, 177, y)))
      const cliff = 1 - smooth(.42, .73, slope + accent * .025)
      if (cliff > 0) {
        const strata = Math.sin(y * 1.6 + Math.sin(x * .12 + z * .18) + accent * .3)
        shade.lerp(strata > .22 ? chalk : stone, cliff)
      }
      const path = id === 'reef' ? null : road(x, z)
      if (path && path.distance < 2 && slope > .45) shade.lerp(ochre, 1 - smooth(1.02, 1.72, path.distance + accent * .12))
      let bank = 5
      if (x > -119 && x < -45 && z > -174 && z < -88) {
        bank = streamDistance(x, z, x < -94 && z > -120 ? aqueductPath : bambooCreek)
      } else if (x > 305 && x < 346 && z > 145 && z < 213) bank = streamDistance(x, z, mapleCreek)
      if (bank < 4.4) {
        shade.lerp(creekSand, 1 - smooth(2, 4.4, bank + accent * .16))
        shade.lerp(streamStone, 1 - smooth(.82, 2.85, bank + accent * .28))
      }
      shade.toArray(colors, index * 3)
    }
    geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3))
    // Compute seamless normals once across all edges. Only the index lists
    // and bounds differ between tiles, even in the shadow pass.
    const land = group(scene)
    land.name = island.name
    const tiles = new Map<number, number[]>()
    const positions = geometry.getAttribute('position')
    const cells = id === 'reef' ? size : Math.round(64 / stride), columns = Math.ceil(size / cells)
    for (let i = 0; i < indices.length; i += 6) {
      const first = indices[i]
      const key = Math.floor(first / size / cells) * columns + Math.floor(first % size / cells)
      let tile = tiles.get(key)
      if (!tile) tiles.set(key, tile = [])
      for (let j = i; j < i + 6; j++) tile.push(indices[j])
    }
    const point = new THREE.Vector3()
    for (const [key, tile] of tiles) {
      const part = new THREE.BufferGeometry()
      part.setAttribute('position', positions)
      part.setAttribute('normal', normal)
      part.setAttribute('color', geometry.getAttribute('color'))
      part.setIndex(tile)
      const bounds = new THREE.Box3()
      for (const index of tile) bounds.expandByPoint(point.fromBufferAttribute(positions, index))
      part.boundingBox = bounds
      const center = bounds.getCenter(new THREE.Vector3())
      let radiusSq = 0
      for (const index of tile) radiusSq = Math.max(radiusSq, center.distanceToSquared(point.fromBufferAttribute(positions, index)))
      part.boundingSphere = new THREE.Sphere(center, Math.sqrt(radiusSq))
      const mesh = new THREE.Mesh(part, gouache(0xffffff, 'land'))
      mesh.name = `${id}-land-${key}`
      mesh.layers.enable(1)
      land.add(mesh)
    }
  }
}

export function vegetation(parent: Parent) {
  for (let column = 0; column < 46; column++) {
    const angle = column * Math.PI / 23
    const reef = islands.reef
    const radius = reef.radius + shore('reef', reef.x + Math.sin(angle) * reef.radius, reef.z + Math.cos(angle) * reef.radius) - 1.9
    const x = reef.x + Math.sin(angle) * radius, z = reef.z + Math.cos(angle) * radius
    const height = 5 + rand() * 13
    pole(parent, pick([0x718891, 0x9b9984, 0xafa98f, 0x809098]), x, height * .5 - .65, z, 2.43, height + 1.4, .68, 6)
    rock(parent, 0x83954b, x, height, z, 1.55, .63, 1.54)
  }
  for (const route of Object.values(roads)) for (const point of route) {
    const angle = rand() * 2 * Math.PI, radius = 2.1 + rand() * 2
    const x = point.x + Math.sin(angle) * radius, z = point.z + Math.cos(angle) * radius
    const path = road(x, z)
    if (path.distance < 1.9 || path.distance > 3.6 || path.stairs || point.y < 3) continue
    for (let blade = -1; blade < 2; blade++) {
      const east = x + .10 * blade
      const ground = validateGrounding(east, z, .12, .09)
      if (!ground.ok || Math.abs(ground.baseY - point.y) > .6) continue
      rock(parent, pick([0xf0d557, 0xdbe663, 0x689735]), east, ground.baseY + .10, z, .052, .23, .05).rotation.z = -.39 * blade
    }
  }
}

export function skyline(parent: Parent) {
  for (let index = 0; index < 44; index++) {
    const angle = index * Math.PI * 2 / 44
    const root = group(parent, Math.sin(angle) * 960, 18 + rand() * 23, Math.cos(angle) * 960)
    root.rotation.y = angle
    const height = 48 + rand() * 89
    for (let layer = 0; layer < 5; layer++) for (let puff = 0; puff < 8 - layer; puff++) {
      const width = 147 - layer * 27, size = 17 + rand() * 23
      cluster(root, 0xffffff, (rand() - .5) * width, layer * height * .2, rand() * 35, size * 1.25, size, size, true)
    }
    for (let ledge = 0; ledge < 4; ledge++) {
      rock(root, 0x548ca1, rand() * 140 - 70, -root.position.y, 40 + rand() * 39, 48, 8 + rand() * 21, 28)
    }
  }
}

export function portDetails(parent: Parent) {
  const { post } = buildings, pier = docks[0]
  for (const side of [-1, 1]) {
    for (let i = 0; i < 8; i++) {
      const x = pier.x + side * (4.4 + 1.51 * i), z = pier.start + 1.65 - i * .14
      const site = validateGrounding(x, z, .9, .24)
      if (site.ok) rock(parent, pick([0xcebe9e, 0xada997, 0xe2d4ae]), x, site.baseY - .28, z, 1.03, .74, .78).rotation.y = rand()
    }
    for (let i = 0; i < 3; i++) {
      const x = post.x + side * (6.8 + i * 1.46), z = post.z + 1.9 + rand() * .27
      const site = validateGrounding(x, z, .72, .12)
      if (!site.ok) continue
      box(parent, 0xbd7844, x, site.baseY + .39, z, 1.14, .81, .79)
      for (const band of [-1, 1]) box(parent, 0xf5bd76, x + band * .39, site.baseY + .41, z, .085, .83, .83)
    }
  }
  const cord = (i: number): XYZ => [post.x + (i - 8) * 1.37, post.y + 7.4 - Math.sin(i * Math.PI / 16) * 2, post.z + 5.6 - i * .04]
  for (let index = 0; index <= 16; index++) {
    const [x, y, z] = cord(index)
    if (!index || index === 16) {
      const base = validateGrounding(x, z, .2, .14)
      if (base.ok) pole(parent, 0x904827, x, (base.baseY + y) / 2, z, .118, y - base.baseY + .4)
    } else {
      sheet(parent, [0xf65830, 0xfab539, 0xffffd5, 0x268b99][index % 4], [[x - .38, y, z], [x + .38, y, z], [x + .18, y - .94, z + .21]], [0, 1, 2])
    }
    if (index < 16) beam(parent, 0x694930, cord(index), cord(index + 1), .024)
  }
}

export function windPennant(scene: Parent) {
  const { x, y, z } = flightHill
  const mast = group(scene, x, y, z)
  mast.name = 'FlightHill'
  pole(mast, 0x844427, 0, 2.05, 0, .102, 4.44, .72).layers.enable(1)
  for (const h of [3.12, 4.11]) pole(mast, 0xffda93, 0, h, 0, .115, .094)
  const cloth = new THREE.PlaneGeometry(1, 1, 18, 2)
  const { uniforms, vertexShader, fragmentShader } = gouache(0xff341c)
  const flag = new THREE.Mesh(cloth, new THREE.ShaderMaterial({
    uniforms, vertexShader, fragmentShader, side: THREE.DoubleSide,
  }))
  flag.name = 'RedWindPennant'
  mast.add(flag)
  flag.layers.enable(1)
  const uv = cloth.getAttribute('uv'), vertices = cloth.getAttribute('position')
  const buffer = vertices instanceof THREE.BufferAttribute ? vertices : vertices.data
  buffer.setUsage(THREE.DynamicDrawUsage)
  cloth.boundingSphere = new THREE.Sphere(new THREE.Vector3(1.5, 3.6, 0), 2.1)
  function update(seconds: number) {
    const wind = seaBreeze(seconds)
    for (let i = 0; i < vertices.count; i++) {
      const u = uv.getX(i), v = uv.getY(i) - .5, wave = 8 * u - seconds * 6
      vertices.setXYZ(i, .06 + u * (2.58 + .43 * wind.gust),
        3.61 + v * (1 - .985 * u) - .33 * u * (1 - wind.gust) + .085 * u * Math.sin(wave),
        u * (.48 * wind.z + .27 * Math.sin(wave + v * .6)))
    }
    vertices.needsUpdate = true
    cloth.computeVertexNormals()
  }
  update(0)
  return update
}
