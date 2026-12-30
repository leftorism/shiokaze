import * as THREE from 'three'
import { mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js'
import { gouache } from '../render/pixelRenderer'

export type Parent = THREE.Object3D
export type XYZ = [number, number, number]
export type Paint = number | THREE.Material
const cube = new THREE.BoxGeometry()
const sphere = new THREE.SphereGeometry(1, 14, 10)
const boulder = (() => {
  const raw = new THREE.IcosahedronGeometry(1, 1)
  raw.deleteAttribute('uv')
  raw.deleteAttribute('normal')
  const g = mergeVertices(raw, 1e-4)
  raw.dispose()
  const p = g.getAttribute('position')
  const v = new THREE.Vector3()
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i)
    const d = v.clone().normalize()
    const lobe = 1
      + .11 * Math.sin(d.x * 2.9 + d.z * 2.1)
      + .08 * Math.cos(d.y * 3.3 - d.x * 1.8)
      + .05 * Math.sin((d.z - d.y) * 4.1)
    p.setXYZ(i, d.x * lobe * 1.04, d.y * lobe * (d.y < 0 ? .82 : .94), d.z * lobe * 1.02)
  }
  g.computeVertexNormals()
  g.computeBoundingBox()
  g.computeBoundingSphere()
  return g
})()
const crown = (() => {
  const raw = new THREE.IcosahedronGeometry(1, 2)
  raw.deleteAttribute('uv')
  raw.deleteAttribute('normal')
  const g = mergeVertices(raw, 1e-4)
  raw.dispose()
  return g
})()
const cloudPuff = new THREE.IcosahedronGeometry(1, 2)
cloudPuff.setAttribute('normal', cloudPuff.getAttribute('position').clone())
const positions = crown.getAttribute('position')
for (let index = 0; index < positions.count; index++) {
  const point = new THREE.Vector3().fromBufferAttribute(positions, index)
  const length = 1 + .072 * Math.sin(point.x * 9 + point.y * 5) * Math.cos(point.z * 7)
  point.multiplyScalar(length)
  positions.setXYZ(index, point.x, point.y, point.z)
}
crown.computeVertexNormals()
const normals = crown.getAttribute('normal')
for (let index = 0; index < normals.count; index++) {
  const normal = new THREE.Vector3().fromBufferAttribute(normals, index).lerp(new THREE.Vector3().fromBufferAttribute(positions, index), .66).normalize()
  normals.setXYZ(index, normal.x, normal.y, normal.z)
}
const tubes = new Map<string, THREE.CylinderGeometry>()
const up = new THREE.Vector3(0, 1, 0)

export function seeded(seed: number) {
  return () => {
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0
    return seed / 4294967296
  }
}
export function group(parent: Parent, x = 0, y = 0, z = 0) {
  const node = new THREE.Group()
  node.position.set(x, y, z)
  parent.add(node)
  return node
}
export function part(parent: Parent, geo: THREE.BufferGeometry, paint: Paint, pos: XYZ, size: XYZ) {
  const mesh = new THREE.Mesh(geo, typeof paint === 'number' ? gouache(paint) : paint)
  mesh.position.set(...pos)
  mesh.scale.set(...size)
  parent.add(mesh)
  return mesh
}
export function box(parent: Parent, paint: Paint, x: number, y: number, z: number, width: number, height: number, depth: number) {
  return part(parent, cube, paint, [x, y, z], [width, height, depth])
}
export function oval(parent: Parent, paint: Paint, x: number, y: number, z: number, width: number, height: number, depth: number) {
  return part(parent, sphere, paint, [x, y, z], [width, height, depth])
}
export function cluster(parent: Parent, color: number, x: number, y: number, z: number, width: number, height: number, depth: number, cloud = false) {
  return part(parent, cloud ? cloudPuff : crown, gouache(color, cloud ? 'cloud' : 'leaves'), [x, y, z], [width, height, depth])
}
export function rock(parent: Parent, color: number, x: number, y: number, z: number, width: number, height: number, depth: number) {
  return part(parent, boulder, color, [x, y, z], [width, height, depth])
}
export function pole(parent: Parent, paint: Paint, x: number, y: number, z: number, radius: number, height: number, taper = 1, sides = 10) {
  const key = `${taper}-${sides}`
  if (!tubes.has(key)) tubes.set(key, new THREE.CylinderGeometry(taper, 1, 1, sides))
  return part(parent, tubes.get(key)!, paint, [x, y, z], [radius, height, radius])
}
export function beam(parent: Parent, paint: Paint, start: XYZ, end: XYZ, radius: number, square = false) {
  const delta = new THREE.Vector3(...end).sub(new THREE.Vector3(...start))
  const length = delta.length()
  const middle = new THREE.Vector3(...start).addScaledVector(delta, .5).toArray() as XYZ
  const mesh = square ? box(parent, paint, ...middle, radius * 2, length, radius * 2) : pole(parent, paint, ...middle, radius, length, 1, 7)
  mesh.quaternion.setFromUnitVectors(up, delta.normalize())
  return mesh
}
export function sheet(parent: Parent, paint: Paint, points: XYZ[], triangles: number[]) {
  const geo = new THREE.BufferGeometry()
  geo.setAttribute('position', new THREE.Float32BufferAttribute(points.flat(), 3))
  geo.setIndex([...triangles, ...triangles.slice().reverse()])
  geo.clearGroups()
  const flat = geo.toNonIndexed()
  flat.computeVertexNormals()
  return part(parent, flat, paint, [0, 0, 0], [1, 1, 1])
}

export function batch(root: THREE.Group, shadow = false, partition = false) {
  const batches = new Map<string, { mesh: THREE.Mesh; matrices: THREE.Matrix4[]; colors: THREE.Color[]; kind: 'solid' | 'leaves' | 'cloud' }>()
  root.updateWorldMatrix(true, true)
  const inverse = root.matrixWorld.clone().invert()
  const extras: THREE.Mesh[] = []
  root.traverse(child => {
    if (!(child instanceof THREE.Mesh)) return
    const matrix = new THREE.Matrix4().multiplyMatrices(inverse, child.matrixWorld)
    if (!child.material.uniforms?.tint) {
      matrix.decompose(child.position, child.quaternion, child.scale)
      extras.push(child)
      return
    }
    const kind = child.material.uniforms.cloud.value ? 'cloud' : child.material.uniforms.sway.value ? 'leaves' : 'solid'
    const cell = kind === 'cloud' ? 64 : 28
    const tile = partition ? `${Math.floor(matrix.elements[12] / cell)},${Math.floor(matrix.elements[14] / cell)}` : ''
    const key = `${child.geometry.id}-${kind}-${tile}`
    if (!batches.has(key)) batches.set(key, { mesh: child, matrices: [], colors: [], kind })
    const batch = batches.get(key)!
    batch.matrices.push(matrix)
    batch.colors.push(child.material.uniforms.tint.value)
  })
  root.clear()
  for (const { mesh, matrices, colors, kind } of batches.values()) {
    const instances = new THREE.InstancedMesh(mesh.geometry, gouache(0xffffff, kind), matrices.length)
    matrices.forEach((matrix, index) => {
      instances.setMatrixAt(index, matrix)
      instances.setColorAt(index, colors[index])
    })
    if (kind === 'cloud') {
      instances.computeBoundingSphere()
      const sphere = instances.boundingSphere!
      sphere.radius = sphere.radius * 1.3 + 22
    } else if (shadow) instances.layers.enable(1)
    root.add(instances)
  }
  for (const extra of extras) root.add(extra)
}
