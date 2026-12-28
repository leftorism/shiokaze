import * as THREE from 'three'
import { MarchingCubes } from 'three/addons/objects/MarchingCubes.js'
import { gouache } from '../render/pixelRenderer'
import { sampleEcology } from './ecologyField'
import { plantInstances } from './propBuilders'
import { buildings, flightHill, gridStride, islandIds, islands, mix, road, shore, smooth,
  terrainHeight, validateGrounding, type Island } from './islandTerrain'
import { beam, group, part, pole, seeded, sheet } from './model'
import { seaBreeze } from './breeze'
import type { Parent, XYZ } from './model'

const ochre = new THREE.Color(0xe6c58a), rut = new THREE.Color(0xc98d53)
const slate = new THREE.Color(0x74868b), limestone = new THREE.Color(0xc3a888)

// Interpolate the same four pigment samples on either side of a tile seam.
function washNoise(x: number, z: number) {
  const i = Math.floor(x), j = Math.floor(z), u = smooth(0, 1, x - i), v = smooth(0, 1, z - j)
  function tap(a: number, b: number) {
    const n = Math.imul(a, 73856093) ^ Math.imul(b, 19349663)
    return Math.imul(n ^ (n >>> 13), 0x45d9f3b) / 2147483648
  }
  return mix(mix(tap(i, j), tap(i + 1, j), u), mix(tap(i, j + 1), tap(i + 1, j + 1), u), v)
}

export function buildLand(scene: Parent) {
  for (const id of islandIds) {
    const island = islands[id]
    const stride = gridStride(id)
    const half = Math.ceil((island.radius * 1.08 + 9) / stride), size = half * 2 + 1
    const vertices = new Float32Array(size * size * 3), colors = new Float32Array(vertices.length)
    const indices: number[] = []
    for (let row = 0; row < size; row++) for (let col = 0; col < size; col++) {
      const index = row * size + col
      const x = island.x + (col - half) * stride, z = island.z + (row - half) * stride
      const depth = shore(id, x, z)
      const y = depth < -8 ? -11 : terrainHeight(x, z)
      vertices.set([x, y, z], index * 3)
      if (row && col && depth > -7.5) indices.push(index - size - 1, index - 1, index, index - size - 1, index, index - size)
    }
    const geometry = new THREE.BufferGeometry()
    geometry.setAttribute('position', new THREE.BufferAttribute(vertices, 3))
    geometry.setIndex(indices)
    geometry.computeVertexNormals()
    const normal = geometry.getAttribute('normal')
    const shade = new THREE.Color(), rock = new THREE.Color()
    for (let index = 0; index < vertices.length / 3; index++) {
      const x = vertices[index * 3], y = vertices[index * 3 + 1], z = vertices[index * 3 + 2]
      if (!normal.getY(index)) continue
      const ecology = sampleEcology(x, z)
      shade.fromArray(ecology.groundPigment)
      const slope = normal.getY(index)
      const cliff = (1 - smooth(.39, .74, slope)) * (1 - ecology.weights.coastal_dune)
      if (cliff > 0) {
        const warmth = washNoise((x + z * .47) / 23, (y + x * .24 - z * .17) / 12)
        shade.lerp(rock.copy(slate).lerp(limestone, .48 + .44 * warmth), cliff * .55)
      }
      const path = id !== 'reef' && y > 0 && slope > .45 ? road(x, z) : null
      if (path && path.distance < 2.2) {
        const shift = .32 * washNoise(x / 3.8, z / 3.8)
        const coverage = (1 - smooth(.83, 1.84, path.distance + shift)) *
          smooth(.45, .76, slope) * smooth(1.6, 5, ecology.coastDistance) * (1 - ecology.weights.riparian_moss)
        shade.lerp(ochre, .9 * coverage)
        shade.lerp(rut, .24 * coverage * (1 - smooth(.08, .82, path.distance)))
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
  const beach: THREE.Matrix4[] = []
  // Bearings from the island centres keep the landing lanes free. Find the
  // wet sand on each bearing, then fan the smaller stones along the tide line.
  const coves: [Island, number, number, number][] = [
    ['main', -3.7, 1.32, 3], ['main', 6.1, 1.05, 2], ['main', -27, 1.64, 4],
    ['spring', 168, 1.45, 3], ['spring', -124, 1.13, 2], ['autumn', -159, 1.57, 4],
  ]
  const up = new THREE.Vector3(0, 1, 0), incline = new THREE.Vector3()
  for (const [id, bearing, size, children] of coves) {
    const site = islands[id], angle = THREE.MathUtils.degToRad(bearing)
    const dx = Math.sin(angle), dz = Math.cos(angle)
    const r = site.radius + shore(id, site.x + dx * site.radius, site.z + dz * site.radius)
    const x0 = site.x + dx * r, z0 = site.z + dz * r
    const normal = sampleEcology(x0, z0).normal, yaw = Math.atan2(normal.x, normal.z)
    const side = random() < .5 ? -1 : 1
    for (let j = 0; j <= children; j++) {
      const scale = j ? size * (.23 + .29 * random()) : size
      const along = j ? side * (j === 2 ? -1.24 : .93 + .46 * j) * size * (.88 + .24 * random()) : 0
      const across = j ? (random() - .39) * 2.2 : .31
      const x = x0 + along * Math.cos(yaw) + across * Math.sin(yaw)
      const z = z0 - along * Math.sin(yaw) + across * Math.cos(yaw)
      const ground = validateGrounding(x, z, .6 * scale, 1.25 * scale)
      // A footprint can straddle zero. Only reject a genuine scarp.
      if (ground.drop > 1.25 * scale) continue
      rock.position.set(x, mix(ground.baseY, ground.minY, .46) - .1 * scale, z)
      incline.copy(sampleEcology(x, z).normal).lerp(up, .53).normalize()
      rock.quaternion.setFromUnitVectors(up, incline)
      rock.rotateY(yaw + (random() - .5) * 1.2)
      rock.scale.set(scale, scale * (.53 + .38 * random()), scale * (.67 + .19 * random()))
      rock.updateMatrix()
      beach.push(rock.matrix.clone())
    }
  }
  plantInstances(scene, 'LayeredCliffRock', crags)
  plantInstances(scene, 'MossRock', stones)
  plantInstances(scene, 'MossRock', beach)
}

export function skyline(parent: Parent) {
  // Bearing, range, condensation level, summit, full width / height,
  // summit offset and the height of the upwind shoulder.
  const banks = [
    [4, 975, 18, 249, 2.04, .18, .73],
    // From the harbour, yaw 2.15–2.40 looks east of the lighthouse.
    [52, 875, 19, 228, 2.24, -.12, .85],
    [86, 1030, 21, 127, 2.49, .22, .61],
    [125, 948, 18, 196, 2.29, .09, .81],
    [184, 1010, 20, 231, 2.15, -.19, .66],
    [247, 1050, 18, 139, 2.48, -.08, .88],
    [309, 962, 19, 206, 2.07, .14, .77],
  ]
  const paint = gouache(0xffffff, 'cloud'), random = seeded(24196)
  const n = 64, field = new MarchingCubes(n, paint, false, false, 32000)
  field.isolation = 1
  // Each directed edge of the closed surface contributes one neighbour.
  // Accumulate before moving any vertex so the result is traversal independent.
  const sums = new Float32Array(field.positionArray.length), degree = new Uint16Array(sums.length / 3)
  function smoothSkin(count: number) {
    const p = field.positionArray, index = field.indexArray
    // Three Taubin pairs remove grid ridges without shrinking the domes.
    for (let pass = 0; pass < 6; pass++) {
      const weight = pass % 2 === 0 ? .5 : -.53
      sums.fill(0, 0, 3 * count)
      degree.fill(0, 0, count)
      for (let i = 0; i < field.geometry.drawRange.count; i++) {
        const a = index[i], b = index[i % 3 === 2 ? i - 2 : i + 1]
        degree[a]++
        for (let k = 0; k < 3; k++) sums[3 * a + k] += p[3 * b + k]
      }
      for (let i = 0; i < count; i++) if (degree[i]) {
        for (let j = 3 * i; j < 3 * i + 3; j++) p[j] = mix(p[j], sums[j] / degree[i], weight)
      }
    }
  }
  // Smooth union in a reusable density grid. Only the outer skin is meshed,
  // so even a backlit cloud has no intersecting shells or dark interior rims.
  function billow(x: number, y: number, z: number, rx: number, ry: number, rz: number) {
    const cx = n * (.5 + x / 2.5), cy = n * (.5 + (y - .5) / 1.36), cz = n * (.5 + z / 2.5)
    const sx = n * rx / 2.5, sy = n * ry / 1.36, sz = n * rz / 2.5
    for (let k = Math.max(0, Math.floor(cz - 1.3 * sz)); k <= Math.min(n - 1, cz + 1.3 * sz); k++) {
      for (let j = Math.max(0, Math.floor(cy - 1.3 * sy)); j <= Math.min(n - 1, cy + 1.3 * sy); j++) {
        const d = ((j - cy) / sy) ** 2 + ((k - cz) / sz) ** 2
        for (let i = Math.max(0, Math.floor(cx - 1.3 * sx)); i <= Math.min(n - 1, cx + 1.3 * sx); i++) {
          const index = (k * n + j) * n + i
          const a = field.field[index], b = 2 - Math.sqrt(d + ((i - cx) / sx) ** 2)
          const blend = Math.max(0, .24 - Math.abs(a - b))
          field.field[index] = Math.max(a, b) + blend * blend / .96
        }
      }
    }
  }
  for (const [bearing, range, bottom, top, aspect, lean, shoulder] of banks) {
    const angle = THREE.MathUtils.degToRad(bearing), sin = Math.sin(angle), cos = Math.cos(angle)
    const height = top - bottom, span = height * aspect, wind = Math.sign(lean)
    field.reset()
    // A nearly level condensation shelf with low rolls along the near edge.
    billow(0, .126, 0, 1, .126, .56)
    billow(-.06 * wind, .236, .04, .78, .209, .61)
    for (let i = -3; i <= 3; i++) {
      const r = .145 + random() * .072
      billow(i * .253, .155 + .046 * random(), -.21 - random() * .2, r, r * .7, r * 1.25)
    }
    // Radius is in units of bank height. Undo the unequal grid scales so
    // each updraft has a round cap, overlapping lobes and a broad foot.
    function crown(x: number, peak: number, z: number, r: number) {
      const rx = 2 * r / aspect, rz = r / .76, y = peak - r
      const lobe = .49 + .16 * random()
      billow(.88 * x, .5 * y + .087, .68 * z, 1.10 * rx, .5 * y + .028, 1.02 * rz)
      billow(x, y, z, rx, r, rz)
      billow(x - wind * .76 * rx, y - .09 * r, z - .42 * rz, lobe * rx, lobe * r, lobe * rz)
      billow(x + wind * .71 * rx, y - .36 * r, z - .65 * rz, .66 * rx, .65 * r, .71 * rz)
      billow(x + wind * .42 * rx, y + .46 * r, z - .55 * rz, .47 * rx, .46 * r, .5 * rz)
    }
    crown(lean, 1, .08, .294 + .035 * random())
    crown(lean - wind * .5, shoulder, -.055, .226 + .04 * random())
    crown(lean + wind * .43, .52 + .2 * random(), -.09, .197 + .04 * random())
    crown(-wind * .69, .39 + .09 * random(), -.05, .165)
    crown(lean - wind * .16, .5 + .13 * random(), -.365, .195)

    field.update()
    const indices = field.indexArray.subarray(0, field.geometry.drawRange.count)
    let count = 0
    for (const index of indices) count = Math.max(count, index + 1)
    smoothSkin(count)
    const positions = new Float32Array(3 * count)
    for (let i = 0; i < positions.length; i += 3) {
      const x = field.positionArray[i] * .625 * span
      const y = .5 + field.positionArray[i + 1] * .68
      const radius = range + field.positionArray[i + 2] * 1.25 * .76 * height
      positions[i] = sin * radius + cos * x
      positions[i + 1] = bottom + y * height
      positions[i + 2] = cos * radius - sin * x
    }
    const geometry = new THREE.BufferGeometry()
    geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3))
    geometry.setIndex(new THREE.BufferAttribute(new Uint16Array(indices), 1))
    geometry.computeVertexNormals()
    // Work in bank heights, before the bearing rotation. The gradient of
    // one broad ellipsoid lifts the seams between updrafts without moving
    // the silhouette. Its centre is just behind and below the shelf.
    const normals = geometry.getAttribute('normal')
    const localNormal = new THREE.Vector3(), macroNormal = new THREE.Vector3()
    const halfWidth = .5 * aspect, rise = 1.09, depth = .66
    for (let i = 0; i < count; i++) {
      const px = positions[3 * i], py = positions[3 * i + 1], pz = positions[3 * i + 2]
      const x = (cos * px - sin * pz) / height / (halfWidth * halfWidth)
      const y = ((py - bottom) / height + .08) / (rise * rise)
      const z = ((sin * px + cos * pz - range) / height - .10) / (depth * depth)
      macroNormal.set(cos * x + sin * z, y, cos * z - sin * x).normalize()
      localNormal.fromBufferAttribute(normals, i).lerp(macroNormal, .62).normalize()
      normals.setXYZ(i, localNormal.x, localNormal.y, localNormal.z)
    }
    parent.add(new THREE.Mesh(geometry, paint))
  }
  field.geometry.dispose()
}

export function portDetails(parent: Parent) {
  const { post } = buildings
  const cord = (i: number): XYZ => [post.x + (i - 8) * 1.37, post.y + 7.4 - Math.sin(i * Math.PI / 16) * 2, post.z + 5.6 - i * .04]
  // Triangular lattice, with one vertex at the tip. Share one double-sided
  // piece of cloth across all colours so scenery batching can instance it.
  const vertices: XYZ[] = [], triangles: number[] = []
  for (let row = 0; row <= 7; row++) {
    const v = row / 7, width = 7 - row
    for (let col = 0; col <= width; col++) {
      const u = (2 * col - width) / 7, i = vertices.length
      vertices.push([.38 * u + .19 * v * v, -.92 * v - .08 * Math.sin(Math.PI * v) * (1 - u * u),
        v * (.24 + .13 * Math.sin(5 * u + 3 * v) + .14 * v)])
      if (!row) continue
      triangles.push(i - width - 2, i, i - width - 1)
      if (col) triangles.push(i - 1, i, i - width - 2)
    }
  }
  let cloth: THREE.BufferGeometry | undefined
  for (let index = 0; index <= 16; index++) {
    const [x, y, z] = cord(index)
    if (!index || index === 16) {
      const base = validateGrounding(x, z, .2, .14)
      if (base.ok) pole(parent, 0x904827, x, (base.baseY + y) / 2, z, .118, y - base.baseY + .4)
    } else {
      const color = [0xf65830, 0xfab539, 0xffffd5, 0x268b99][index % 4]
      const flag = cloth ? part(parent, cloth, color, [x, y, z], [1, 1, 1]) : sheet(parent, color, vertices, triangles)
      cloth = flag.geometry
      flag.position.set(x, y, z)
      flag.rotation.set(0, Math.atan2(.04, 1.37), Math.atan2(cord(index + 1)[1] - cord(index - 1)[1], 2.74), 'YXZ')
      flag.scale.z = .89 + .34 * Math.sin(index * 1.73)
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
