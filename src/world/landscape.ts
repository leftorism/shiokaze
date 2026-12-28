import * as THREE from 'three'
import { gouache } from '../render/pixelRenderer'
import { plantInstances, westEstuary } from './propBuilders'
import { aqueductPath, bambooCreek, buildings, docks, flightHill, gridStride, islandIds, islands,
  mapleCreek, road, shore, smooth, terrainHeight, validateGrounding, type Position } from './islandTerrain'
import { beam, cluster, group, pole, seeded, sheet } from './model'
import { seaBreeze } from './breeze'
import type { Parent, XYZ } from './model'

const rand = seeded(24196)
const grass = new THREE.Color(0x90c94e), ochre = new THREE.Color(0xf0ce87), sand = new THREE.Color(0xffe1a6)
const stone = new THREE.Color(0x988d76), chalk = new THREE.Color(0xc6b69a)

const streamStone = new THREE.Color(0x577e79), creekSand = new THREE.Color(0xb6b38a), moss = new THREE.Color(0x5caa74)
function streamDistance(x: number, z: number, course: Position[]) {
  let best = 25
  for (let i = 1; i < course.length; i++) {
    const a = course[i - 1], b = course[i]
    const dx = b.x - a.x, dz = b.z - a.z
    if (!dx && !dz) continue
    const t = THREE.MathUtils.clamp(((x - a.x) * dx + (z - a.z) * dz) / (dx * dx + dz * dz), 0, 1)
    best = Math.min(best, (x - a.x - t * dx) ** 2 + (z - a.z - t * dz) ** 2)
  }
  return Math.sqrt(best)
}

function bankDistance(course: Position[]) {
  const area = new THREE.Box2()
  for (const p of course) area.expandByPoint(new THREE.Vector2(p.x, p.z))
  area.expandByScalar(5)
  return (x: number, z: number) => x < area.min.x || x > area.max.x || z < area.min.y || z > area.max.y
    ? 5 : streamDistance(x, z, course)
}

export function buildLand(scene: Parent) {
  const bamboo = bankDistance(bambooCreek), mill = bankDistance(aqueductPath)
  const maple = bankDistance(mapleCreek), estuary = bankDistance(westEstuary)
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
      const bank = id === 'main' ? Math.min(bamboo(x, z), mill(x, z), estuary(x, z)) : id === 'autumn' ? maple(x, z) : 5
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

export function vegetation(scene: Parent) {
  const reef = islands.reef, random = seeded(3097)
  const crags: THREE.Matrix4[] = [], stones: THREE.Matrix4[] = []
  const rock = new THREE.Object3D()
  // Follow each inlet's actual waterline. A submerged shelf and occasional
  // foreground stone break up the taller, landward bedding planes.
  for (let i = 0; i < 46; i++) {
    const angle = (i + random() * .55) * Math.PI / 23
    const dx = Math.sin(angle), dz = Math.cos(angle)
    const radius = reef.radius + shore('reef', reef.x + dx * reef.radius, reef.z + dz * reef.radius)
    for (let j = 0; j < 2 + Number(i % 3 === 0); j++) {
      const r = radius + [-1.7, -.35, .44][j] + random() * .55
      const offset = (random() - .5) * 2.6
      rock.position.set(reef.x + dx * r + dz * offset, -.52 - random() * .5, reef.z + dz * r - dx * offset)
      rock.rotation.set((random() - .5) * .24, angle + (random() - .5) * .97, (random() - .5) * .21)
      const height = j === 0 ? 3.5 + 4.5 * random() : j === 1 ? 1.1 + 2.2 * random() : .9 + random()
      rock.scale.set(1.08 + random() * .82, height, .95 + random() * .58)
      rock.updateMatrix()
      ;(j === 2 ? stones : crags).push(rock.matrix.clone())
    }
  }
  const pier = docks[0], beach: THREE.Matrix4[] = []
  for (const side of [-1, 1]) for (let i = 0; i < 8; i++) {
    const x = pier.x + side * (4.4 + 1.51 * i), z = pier.start + 1.65 - i * .14
    const site = validateGrounding(x, z, .9, .24)
    if (!site.ok) continue
    rock.position.set(x, site.minY - .18, z)
    rock.rotation.set(0, random() * Math.PI, 0)
    rock.scale.set(.83 + random() * .32, .46 + random() * .29, .72)
    rock.updateMatrix()
    beach.push(rock.matrix.clone())
  }
  plantInstances(scene, 'LayeredCliffRock', crags)
  plantInstances(scene, 'MossRock', stones)
  plantInstances(scene, 'MossRock', beach)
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
      cluster(root, 0x548ca1, rand() * 140 - 70, -root.position.y, 40 + rand() * 39, 48, 8 + rand() * 21, 28)
    }
  }
}

export function portDetails(parent: Parent) {
  const { post } = buildings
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
