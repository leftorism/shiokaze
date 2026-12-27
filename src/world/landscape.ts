import * as THREE from 'three'
import { gouache } from '../render/pixelRenderer'
import { gridStride, islandIds, islands, road, shore, smooth, terrainHeight, terrainNormalY } from './islandTerrain'
import { beam, box, cluster, group, pole, rock, seeded, sheet } from './model'
import type { Parent, XYZ } from './model'

const rand = seeded(24196)
const pick = (palette: number[]) => palette[Math.floor(rand() * palette.length)]
const grass = new THREE.Color(0x90c94e), ochre = new THREE.Color(0xf0ce87), sand = new THREE.Color(0xffe1a6)
const stone = new THREE.Color(0x988d76), chalk = new THREE.Color(0xc6b69a)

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
      if (y > 65) shade.lerp(new THREE.Color(0x5caa74), smooth(65, 88, y) * (1 - smooth(94, 110, y)))
      const cliff = 1 - smooth(.42, .73, slope + accent * .025)
      if (cliff > 0) {
        const strata = Math.sin(y * 1.6 + Math.sin(x * .12 + z * .18) + accent * .3)
        shade.lerp(strata > .22 ? chalk : stone, cliff)
      }
      const path = id === 'reef' ? null : road(x, z)
      if (path && path.distance < 2 && slope > .45) shade.lerp(ochre, 1 - smooth(1.02, 1.72, path.distance + accent * .12))
      shade.toArray(colors, index * 3)
    }
    geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3))
    const land = new THREE.Mesh(geometry, gouache(0xffffff, 'land'))
    land.name = island.name
    scene.add(land)
    if (id !== 'main') {
      land.layers.enable(1)
      continue
    }

    // Keep the visible island in a single draw. Shadow tiles reuse its vertex
    // buffer and exact triangle indices so the light can cull the far slopes.
    const tiles = new Map<number, number[]>()
    const positions = geometry.getAttribute('position')
    const cells = 56, columns = Math.ceil(size / cells)
    for (let i = 0; i < indices.length; i += 6) {
      const first = indices[i]
      const key = Math.floor(first / size / cells) * columns + Math.floor(first % size / cells)
      let tile = tiles.get(key)
      if (!tile) tiles.set(key, tile = [])
      for (let j = i; j < i + 6; j++) tile.push(indices[j])
    }
    const point = new THREE.Vector3()
    for (const tile of tiles.values()) {
      const part = new THREE.BufferGeometry()
      part.setAttribute('position', positions)
      part.setIndex(tile)
      const bounds = new THREE.Box3()
      for (const index of tile) bounds.expandByPoint(point.fromBufferAttribute(positions, index))
      part.boundingSphere = bounds.getBoundingSphere(new THREE.Sphere())
      const caster = new THREE.Mesh(part, land.material)
      caster.layers.set(1)
      land.add(caster)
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
  for (let index = 0; index < 2300; index++) {
    const angle = rand() * 6.28, radius = 13 + rand() * 84
    const x = Math.sin(angle) * radius, z = Math.cos(angle) * radius - 32
    const path = road(x, z)
    if (path.distance < 1.6 || path.distance > 4.5 || terrainNormalY(x, z) < .62) continue
    const y = terrainHeight(x, z)
    for (let blade = -1; blade < 2; blade++) {
      const east = x + .12 * blade
      if (terrainNormalY(east, z) >= .62) rock(parent, pick([0xf0d557, 0xdbe663, 0x689735]), east, terrainHeight(east, z) + .11, z, .052, .23, .05).rotation.z = -.46 * blade
    }
    if (index % 3 === 0) rock(parent, pick([0xfff9d8, 0xffdf61, 0xf5996e]), x, y + .39, z, .12, .09, .12)
  }
}

export function skyline(parent: Parent) {
  for (let index = 0; index < 21; index++) {
    const angle = index * Math.PI * 2 / 21
    const root = group(parent, Math.sin(angle) * 399, 18 + rand() * 23, Math.cos(angle) * 399)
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
  for (const sign of [-1, 1]) {
    for (let index = 0; index < 12; index++) {
      // A gap between the crates and the breakwater for the first buried chest.
      const x = sign * (2.9 + 1.39 * index), z = 71 - index * .14 + (sign < 0 && (index === 1 || index === 2) ? .72 : 0)
      const y = terrainHeight(x, z)
      rock(parent, pick([0xcebe9e, 0xada997, 0xe2d4ae]), x, y - .28, z, 1.03, .74, .78).rotation.y = rand()
    }
    for (let index = 0; index < 3; index++) {
      const x = sign * (3.7 + 1.74 * index), z = sign < 0 && index < 2 ? 68.7 : 69.7
      box(parent, 0xbd7844, x, terrainHeight(x, z) + .39, z, 1.14, .81, .79)
      for (const side of [-1, 1]) box(parent, 0xf5bd76, x + side * .39, terrainHeight(x, z) + .41, z, .085, .83, .83)
    }
  }
  const cord = (index: number): XYZ => [-7 + index * 1.37, 8.7 - Math.sin(index * Math.PI / 16) * 2, 64 - index * .2]
  for (let index = 0; index <= 16; index++) {
    const [x, y, z] = cord(index)
    if (!index || index === 16) {
      const base = terrainHeight(x, z)
      pole(parent, 0x904827, x, (base + y) / 2, z, .118, y - base + .4)
    } else {
      sheet(parent, [0xf65830, 0xfab539, 0xffffd5, 0x268b99][index % 4], [[x - .38, y, z], [x + .38, y, z], [x + .18, y - .94, z + .21]], [0, 1, 2])
    }
    if (index < 16) beam(parent, 0x694930, cord(index), cord(index + 1), .024)
  }
}
