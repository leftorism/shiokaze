import * as THREE from 'three'
import { batch, beam, box, cluster, group, oval, part, rock, pole, seeded, sheet } from './model'
import { meshHeight, rootHeight } from './landscape'
import type { Parent, XYZ } from './model'
import { model, joint } from '../render/models'
import { daylight } from './daylightMoods'
import { sampleEcology, type EcologySample } from './ecologyField'
import { gouache, noiseGLSL, setCameraOccluderRecursive, time } from '../render/pixelRenderer'
import { seaBreeze } from './breeze'
import { breakwater, buildings, DECK, docks, lanterns, waystones, mix, terrainHeight, validateGrounding,
  springSource, estuaryTiers, westEstuary, onsenSource, type Position } from './islandLayout'
import * as archipelago from './archipelagoV2'
import { MEGA_BRIDGES, MIRROR_CAUSEWAY, MIRROR_ECHO_SPOTS, KIYOMIZU_STAGE_DECK, SKY_ISLANDS_V3, RESONANCE_CHIME_RINGS,
  type SanctuaryModelNode } from '../game/v30Contracts'

export { springSource, estuaryTiers, westEstuary, onsenSource }

const timber = 0x965334, walnut = 0x643f31, honey = 0xd99046, vermilion = 0xe7411c, milk = 0xfff2cf
const at = (parent: Parent, point: Position) => group(parent, point.x, point.y, point.z)

function torii(parent: Parent, x: number, y: number, z: number, scale: number, raw = false, yaw = raw ? Math.PI / 2 : -.58) {
  const root = model('landmarks', 'Torii', parent)
  root.position.set(x, y, z)
  root.scale.setScalar(scale)
  root.rotation.y = yaw
  root.userData.cutoff=620
  joint(root, 'Cypress').traverse(node => {
    if (node instanceof THREE.Mesh) node.material = gouache(raw ? 0xbd824a : vermilion, 'painted')
  })
  setCameraOccluderRecursive(root)
}

// Return the same post cap to both the pier builder and the sleeping gulls.
export function pierPiling(dock: typeof docks[number], side: number, run: number) {
  const x = dock.x + side * 1.91, z = dock.start + dock.direction * run
  return { x, z, y: DECK + .805 + .065 * Math.sin(13.7 * x + 2.64 * z) }
}

function piers(scene: Parent) {
  const module = joint(model('landmarks', 'TimberPierModule'), 'TimberPierModule_Pigment') as THREE.Mesh
  for (const dock of docks) {
    const fittings=group(scene)
    fittings.name='PierJoinery'
    const length = Math.abs(dock.end - dock.start)
    const deck = new THREE.InstancedMesh(module.geometry, module.material, Math.ceil(length/4))
    deck.name = 'TimberPierModule'
    deck.layers.enable(1)
    deck.userData.cutoff=440
    let index=0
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
        pole(fittings, timber, x, (DECK + high - .24) / 2, z, .133, high - DECK + .24, .93, 12)
        pole(fittings, 0xf3c17f, x, high, z, .119, .017)
        for (let band = 0; band < 3; band++) pole(fittings, 0xecca87, x, high - .12 - band * .055, z, .145, .049)
        const end: XYZ = [x, high - .17, z]
        if (previous) {
          const from = previous
          const gap = Math.abs((z + from[2]) / 2 - dock.berth.z)
          if (side < 0 || (gap >= 3.5 && Math.abs((z + from[2]) / 2 - dock.end) > 2)) {
            const point = (t: number): XYZ => [x, mix(from[1], end[1], t) - .22 * Math.sin(Math.PI * t), mix(from[2], z, t)]
            for (let j = 0; j < 8; j++) beam(fittings, 0xf2d295, point(j / 8), point((j + 1) / 8), .032)
          }
        }
        previous = end
      }
    }
    batch(fittings,true)
    fittings.userData.noReflect=true
    for(const node of fittings.children) node.userData.cutoff=420
    deck.computeBoundingSphere()
    scene.add(deck)
  }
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
  let scene=parent
  while(scene.parent) scene=scene.parent
  const inverse=parent.matrixWorld.clone().invert()
  const world = new THREE.Matrix4(), fields: EcologySample[] = []
  const accepted = matrices.filter((matrix,i) => {
    if(rock && i>=24) return false
    // InstancedMesh stores the local transform as Float32, including translation.
    world.fromArray(matrix.elements.map(Math.fround)).premultiply(parent.matrixWorld)
    const x = world.elements[12], z = world.elements[14]
    if (!archipelago.clearForScatter(x, z) || !rock && archipelago.terrainNormalY(x,z)<.78) return false
    if (rock) {
      const bed=Math.min(terrainHeight(x,z),meshHeight(scene,x,z))
      if(!Number.isFinite(bed)) return false
      world.elements[13]=bed-(name==='MossRock'?.1:.39)
      matrix.multiplyMatrices(inverse,world)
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
  if(rock) { mesh.userData.noReflect=true; mesh.userData.cutoff=360 }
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
function cottageSteps(scene: Parent) {
  const root = at(scene, buildings.post)
  root.name = 'PostalDoorstep'
  root.userData.noReflect = true
  for (let i = 0; i < 3; i++)
    rock(root, [0xa1a893, 0x8d9b91, 0xbab8a0][i], .1 * Math.sin(i * 4), -.042, 4.75 + i * .71, 1.14 - i * .1, .089, .46)
  const rand=seeded(7540)
  const pier=docks.find(d=>d.id==='main')!
  const length=pier.start-buildings.post.z-6.28
  // Two staggered runs around the sightline from the end of the pier.
  // The long axes fan out across the sand and tuck under the last tread.
  const bends=[.88,1.82,1.97,1.95,1.87,1.72,-.12,-1.63,-1.78,-2.15,-2.13,-1.58]
  for(const [i,bend] of bends.entries()){
    const t=(i+.55)/bends.length,z=6.28+length*t
    const x=bend+(pier.x-buildings.post.x)*t
    const wx=buildings.post.x+x,wz=buildings.post.z+z
    const sandY=Math.max(meshHeight(scene,wx,wz),terrainHeight(wx,wz))
    const y=sandY-buildings.post.y+.056
    const width=1.12+.32*rand(),angle=(rand()-.5)*.17
    rock(root,[0x7c8e86,0x8f9d93,0x6e8b90][i%3],x,y+.026,z,width,.142,.38).rotation.y=angle
    oval(root,0xedd8ab,x,y-.032,z+.024,width+.11,.086,.44).rotation.y=angle
    oval(root,i%3?0xffe9bc:0xadb171,x+Math.sign(bend)*width*.84,y+.038,z+.085,.145,.058,.104)
  }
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
  batch(root)
}

// Sanctuary assets use the kit's local pivots even in headless previews.
function buildFallbackSetpiece(name: SanctuaryModelNode,parent?:Parent) {
  const root=new THREE.Group()
  root.name=name
  root.userData.fallback=true
  parent?.add(root)
  const stone=0x78776e, jade=0x538473, bronze=0xbb863c
  const pivot=(name:string,x=0,y=0,z=0)=>{
    const p=group(root,x,y,z)
    p.name=name
    return p
  }
  switch(name){
    case 'GreatSeaTorii':
      for(const s of [-1,1]) {
        pole(root,vermilion,s*6.8,8,0,1.05,20,.83)
        pole(root,stone,s*6.8,1,0,1.13,3)
      }
      box(root,vermilion,0,17,0,20,1.6,1.6)
      box(root,walnut,0,21,0,25,2,3)
      break
    case 'KiyomizuStage':
      box(root,timber,0,-1.2,0,32,2.4,22)
      for(let x=-14;x<16;x+=4) for(let z=-10;z<12;z+=4) box(root,walnut,x,-10,z,.8,16,.8)
      break
    case 'ResonanceBellRing':
      part(root,new THREE.TorusGeometry(6.68,.21,6,40),bronze,[0,0,0],[1,1,1])
      for(const x of [-2,0,2]) pole(root,bronze,x,-7,0,.45,1,.44)
      break
    case 'SkyRuinIsland':
      pole(root,stone,0,-7,0,.55,14,18,26)
      pole(root,jade,0,-.32,0,10,.64,1,32)
      break
    case 'SkyKoiSpirit': {
      oval(root,0x93c4ce,0,0,-4,3,3.5,9)
      const mid=pivot('SkyKoiMid')
      oval(mid,0x69a6ae,0,0,4,2.5,2.8,6)
      const tail=group(mid,0,0,8)
      tail.name='SkyKoiTail'
      for(const s of [-1,1]) oval(tail,bronze,0,s*2,2,.65,1.1,3.4).rotation.x=-s*.72
      break
    }
    case 'OrigamiGuideBird':
      oval(root,milk,0,0,0,.09,.09,.28)
      for(const s of [-1,1]) sheet(pivot(s<0?'OrigamiWingL':'OrigamiWingR'),milk,
        [[0,0,-.12],[s*.45,.22,.16],[0,0,.15]],[0,1,2])
      break
    case 'SnowMonkey':
      oval(root,0xb49a83,0,.52,0,.44,.51,.4)
      oval(root,0xf4dfc5,0,1,0,.41,.39,.34)
      oval(root,0xeb8977,0,1,.26,.27,.25,.13)
      for(const s of [-1,1]) oval(root,walnut,s*.12,1.06,.38,.036,.038,.028)
      break
    case 'CC0_JuhyoSnowPine':
      pole(root,walnut,0,2,0,.25,5)
      for(let i=0;i<4;i++) pole(root,0xe6ecff,0,2.6+i*1.45,0,2.5-i*.4,3,.04,8)
      break
    case 'CC0_GinzanGasLamp':
      pole(root,walnut,0,1.45,0,.13,3)
      oval(root,0xffce77,0,3,0,.39,.48,.39)
      pole(root,milk,0,3.55,0,.49,.4,.15)
      break
    case 'CC0_HollowSecretTrunk':
      for(let j=2;j<=12;j++){
        const a=j*Math.PI/7
        pole(root,walnut,2*Math.sin(a),2,2*Math.cos(a),.58,5,.82)
      }
      oval(root,0xf8b5c3,0,5,0,4.7,2.33,4.7)
      break
    case 'SanctuaryTemple': {
      for(let i=0;i<8;i++) {
        const a=i*Math.PI/4
        pole(root,vermilion,7.42*Math.sin(a),5,7.42*Math.cos(a),.5,10)
      }
      pole(root,jade,0,11,0,11,4,.33,8)
      pole(root,jade,0,15,0,7,5,.06,8)
      const bell=pivot('SanctuaryBell',0,7.57,0)
      pole(bell,bronze,0,-3,0,2.86,5.5,.46,12)
      break
    }
    case 'GinzanBathhouse': case 'GasshoWatermill':
      for(let i=0;i<3;i++){
        box(root,timber,0,1.85+3.6*i,0,14-i,3.65,8)
        box(root,name==='GinzanBathhouse'?milk:jade,0,3.6+3.6*i,0,16-i,.46,10)
        for(let j=-2;j<=2;j++) box(root,0xffcd81,2.2*j,2+3.6*i,4.1,1.62,1.84,.09)
      }
      break
    case 'PetalWindmill': {
      pole(root,milk,0,7,0,4.3,14,.66)
      const rotor=pivot('PetalWheel',0,12,4.9)
      for(let j=0;j<6;j++){
        const blade=group(rotor)
        blade.rotation.z=j*Math.PI/3
        box(blade,0xf0baca,0,4.5,0,1.61,8,.32)
      }
      break
    }
    case 'WisteriaPergola':
      for(const s of [-1,1]) pole(root,timber,s*3,2,0,.15,4)
      box(root,0xbb8cc9,0,4,0,7,.5,3)
      break
    case 'WindDewNook': pole(root,bronze,0,.4,0,.57,.8,.8); break
    default: rock(root,stone,0,.36,0,1.4,.93,1.2)
  }
  if(name!=='SanctuaryTemple' && name!=='OrigamiGuideBird' && name!=='SkyKoiSpirit' && name!=='PetalWindmill') batch(root,true)
  return root
}

export function trySanctuaryModel(name: SanctuaryModelNode, parent?: THREE.Object3D) {
  try { return model('sanctuary' as any, name, parent) }
  catch { return buildFallbackSetpiece(name, parent) }
}
export function sanctuaryAt(scene:Parent,name:SanctuaryModelNode,x:number,y:number,z:number,yaw=0) {
  const root=trySanctuaryModel(name,scene)
  if(name==='WisteriaPergola' || name==='SanctuaryTemple') setCameraOccluderRecursive(root)
  root.position.set(x,y,z)
  root.rotation.y=yaw
  return root
}

type Placement = Position & {yaw:number; size:XYZ}
function instances(scene:Parent,asset:THREE.Object3D,sites:Placement[],range:number,reflect=false,snow=false){
  if(!sites.length) return
  const pose=new THREE.Object3D(), matrix=new THREE.Matrix4()
  asset.updateMatrixWorld(true)
  asset.traverse(node=>{
    if(!(node instanceof THREE.Mesh)) return
    const geometry=snow?node.geometry.clone():node.geometry
    if(snow && geometry.hasAttribute('color')){
      const color=geometry.getAttribute('color'), normals=geometry.getAttribute('normal')
      for(let index=0;index<color.count;index++){
        const frost=archipelago.smooth(.04,.62,normals.getY(index))
        color.setXYZ(index,mix(.15,.88,frost),mix(.21,.94,frost),mix(.32,1,frost))
      }
    }
    const mesh=new THREE.InstancedMesh(geometry,node.material,sites.length)
    mesh.name=asset.name
    for(const [index,site] of sites.entries()){
      pose.position.copy(site)
      pose.rotation.y=site.yaw
      pose.scale.set(...site.size)
      pose.updateMatrix()
      mesh.setMatrixAt(index,matrix.multiplyMatrices(pose.matrix,node.matrixWorld))
    }
    mesh.computeBoundingSphere()
    mesh.userData.cutoff=range+mesh.boundingSphere!.radius
    mesh.userData.noReflect=!reflect
    scene.add(mesh)
  })
}

function shorelineDetails(scene:Parent){
  const random=seeded(7141)
  for(const pass of archipelago.seaPasses){
    const rocks:Placement[]=[]
    for(const side of [-1,1]){
      const x=pass.x+side*11*Math.cos(pass.yaw), z=pass.z-side*11*Math.sin(pass.yaw)
      const bed=terrainHeight(x,z)
      rocks.push({x,y:bed,z,yaw:pass.yaw,size:[.99,(10.6-bed)/4,1.27]})
      rocks.push({x,y:8.2,z,yaw:pass.yaw+.15*side,size:[1.07,1.38,1.12]})
    }
    rocks.push({...pass,y:11.6,size:[2.74,.89,1.04]})
    instances(scene,trySanctuaryModel('CC0_SeaStackRock'),rocks,616,true)
  }
  const lamps:Placement[]=[]
  const channel=MIRROR_CAUSEWAY
  const curb=group(scene)
  curb.name='MossyCauseway'
  for(const side of [-1,1]){
    for(let z=channel.zStart+2+random()*4;z<channel.zEnd-2;z+=2+random()*4.3){
      if(Math.abs(z-channel.torii.z)<18) continue
      const x=channel.x+side*(channel.halfWidth+.38+random()*.46)
      const r=.41+random()*.71, h=.2+.37*random(), yaw=random()*1.37
      oval(curb,[0x737d79,0x858780,0x675f59][Math.floor(random()*3)],x,-.07,z,r,h,r*1.47).rotation.y=yaw
      if(random()<.32) oval(curb,0x738647,x,h*.65-.05,z,r*.72,h*.47,r*.86).rotation.y=yaw
      for(let i=0;i<3;i++){
        const px=x+side*(.23+i*.29), pz=z+r*(random()-.5)*3
        oval(curb,0x96988d,px,-.09,pz,.24+i*.07,.15+random()*.23,.43)
        if(random()<.38) oval(curb,0xd5f6ed,px+.36*side,.042,pz,.13,.025,.35)
      }
    }
    for(let z=channel.zStart+(side===1?8:24);z<channel.zEnd;z+=37){
      if(Math.abs(z-channel.torii.z)<18) continue
      const x=channel.x+side*(channel.halfWidth+.44)
      oval(curb,0x72756c,x,-.12,z,.93,.56,1.04)
      lamps.push({x,y:.34,z,yaw:side*Math.PI*.5,size:[.54,.54,.54]})
    }
  }
  batch(curb)
  for(const stone of curb.children) stone.userData.cutoff=620
  curb.userData.noReflect=true
  instances(scene,model('landmarks','StoneLantern'),lamps,420,true)
}

function hillsideDetails(scene:Parent){
  const random=seeded(9621),alpine:Placement[]=[]
  for(let index=0;index<24;index++){
    if(index===3 || index===4 || index===10 || index===11) continue
    const angle=index*Math.PI/12, size=.55+random()*.5
    const x=-112+Math.cos(angle)*(7.3+random()*.3),z=-886+Math.sin(angle)*5.3
    const approach=index>=5 && index<=9
    const y=Math.min(terrainHeight(x,z),meshHeight(scene,x,z))-(approach?.43:.23)
    alpine.push({x,y,z,yaw:angle,size:[size,(.3+random()*.55)*(approach?.36:1),size*.81]})
  }
  instances(scene,trySanctuaryModel('CC0_AlpineBoulder'),alpine,420,false,true)
  // Back the steam with wet, unfrosted stone on the far bank. Leave the
  // southern entry and the western approach to the source entirely open.
  const bath=archipelago.inlandPools[0],rimRocks=at(scene,bath)
  rimRocks.name='OnsenWetRim'
  rimRocks.userData.cutoff=340
  rimRocks.userData.noReflect=true
  for(let i=0;i<11;i++){
    const a=-2.46+i*.277, x=Math.cos(a)*(bath.rx-.35),z=Math.sin(a)*(bath.rz-.28)
    const bed=meshHeight(scene,bath.x+x,bath.z+z)-bath.y
    const h=1.04+.34*Math.cos(2.4*i)+.72*Math.sin(i*.29)
    rock(rimRocks,i%3?0x3d4849:0x4c5652,x,bed+.19,z,1.46,h,1.08).rotation.y=-a
    rock(rimRocks,0x52645e,x*.93,bed-.05,z*.91,.87,h*.44,.73).rotation.y=a
  }
  batch(rimRocks)
  const thaw=group(scene,onsenSource.x,onsenSource.y,onsenSource.z)
  thaw.name='OnsenMeltwater'
  thaw.userData.noReflect=true
  thaw.userData.cutoff=280
  const rim=seeded(886)
  for(let i=0;i<46;i++){
    const a=i*2.4,r=i<26?.55+rim()*1.36:2+rim()*.78
    const x=Math.cos(a)*r,z=Math.sin(a)*r*.81
    const y=Math.max(meshHeight(scene,thaw.position.x+x,thaw.position.z+z),archipelago.inlandPools[0].y)-thaw.position.y
    if(x>0 && z>-.86 && r>1.05) continue
    rock(thaw,i%3?0x654538:0x58483a,x,y-.084,z,.54+rim()*.45,.16,.42+rim()*.29).rotation.y=a
    if(i%3) rock(thaw,i%2?0x657135:0x788048,x-.07,y+.04,z,.37,.071,.27).rotation.y=a
  }
  // The pinwheel grows on the dry bank, seven metres from the source.
  // Follow its actual stem, not the centre of the pool or its water level.
  for(const flower of archipelago.flowers){
    if(Math.hypot(flower.x-onsenSource.x,flower.z-onsenSource.z)>14) continue
    const cx=flower.x-thaw.position.x,cz=flower.z-thaw.position.z
    rock(thaw,0x594333,cx,flower.y-thaw.position.y-.085,cz,1.14,.16,.94)
    for(let i=0;i<23;i++){
      const a=i*2.4,r=.32+rim()*.94,x=cx+r*Math.cos(a),z=cz+.83*r*Math.sin(a)
      const y=meshHeight(scene,thaw.position.x+x,thaw.position.z+z)-thaw.position.y
      rock(thaw,i%3?0x705446:0x524740,x,y-.065,z,.29+rim()*.26,.153,.24+rim()*.24).rotation.y=a
      if(i%3) rock(thaw,i%2?0x778143:0x596739,x,y+.07,z,.24,.061,.18).rotation.y=a
      else rock(thaw,0xe2ece6,x+.12,y+.079,z,.19,.048,.16)
    }
  }
  batch(thaw)
  const rockAsset=trySanctuaryModel('CC0_GorgeCliffRock'),fern=trySanctuaryModel('CC0_ForestFern')
  for(const [cx,cz,width,depth] of [[891,451,125,125],[-57,482,78,34],[-715,420,43,19],[689,404,43,32]]){
    const cliffs:Placement[]=[], fronds:Placement[]=[]
    for(let index=0;index<350;index++){
      const x=cx+(random()*2-1)*width,z=cz+(random()*2-1)*depth
      const y=rootHeight(scene,x,z)
      if(y===undefined || !archipelago.clearForScatter(x,z) || archipelago.creekWaterAt(x,z)!==undefined) continue
      if(index%6===0 && (cx===891 || cx===-57) && archipelago.road(x,z).distance>8 &&
        Math.abs(x-940)>22 && Math.abs(x-831)>20 && Math.abs(z-540)>28){
        cliffs.push({x,y:y-.68,z,yaw:random()*.86-.43,size:[.72+random()*.6,.52+random()*.48,.84]})
      } else if(fronds.length<74 && archipelago.terrainNormalY(x,z)>=.78){
        const size=.53+random()*.63
        fronds.push({x,y:meshHeight(scene,x,z)-.12,z,yaw:index*2.4,size:[size,size,size]})
      }
    }
    instances(scene,rockAsset,cliffs,240)
    // A small fern should not promote fronds on the far side of a 250 m gorge.
    const patches=new Map<string,Placement[]>()
    for(const p of fronds){
      const key=Math.floor(p.x/38)+','+Math.floor(p.z/38)
      if(!patches.has(key)) patches.set(key,[])
      patches.get(key)!.push(p)
    }
    for(const patch of patches.values()) instances(scene,fern,patch,38)
  }
}

// Turned bronze finial, in metres from the top of the post. The scalloped
// seat, neck and flame share one lathe so they batch across an entire span.
const giboshi = new THREE.LatheGeometry([
  [0,0],[.18,0],[.21,.044],[.185,.08],[.115,.113],[.105,.16],
  [.147,.174],[.144,.207],[.107,.221],[.161,.258],[.184,.332],
  [.157,.408],[.088,.472],[.032,.535],[0,.633],
].map(([r,y])=>new THREE.Vector2(r,y)),12)

function crossings(scene:Parent) {
  for(const b of MEGA_BRIDGES) {
    const dx=b.to.x-b.from.x,dz=b.to.z-b.from.z,length=Math.hypot(dx,dz)
    const rig=group(scene,b.from.x,0,b.from.z)
    rig.name=b.name
    rig.rotation.y=Math.atan2(dx,dz)
    const boards=group(rig), count=Math.ceil(length/2), span=length/count
    const y=(i:number)=>b.deckBaseY+4*b.archRise*(i/count)*(1-i/count)
    const winter=dz!==0, suspended=b.id.includes('crimson')
    for(let i=0;i<count;i++){
      const rise=y(i+1)-y(i), z=(i+.5)*span
      const plank=box(boards,winter?0xe0e4ed:i%2?0xb56f42:0xc48355,0,(y(i)+y(i+1))/2-.18,z,
        b.halfWidth*2,.36,Math.hypot(span,rise)+.018)
      plank.rotation.x=-Math.atan2(rise,span)
      for(const side of [-1,1]){
        const x=side*(b.halfWidth-.12)
        const arch=(j:number)=>suspended?b.deckBaseY+13+36*(j/count-.5)**2:y(j)+1.1
        beam(boards,suspended?walnut:vermilion,[x,arch(i),i*span],[x,arch(i+1),(i+1)*span],.122)
        if(i%2===0) {
          beam(boards,vermilion,[x,y(i)-.25,i*span],[x,arch(i)+.22,i*span],.105)
          const h=arch(i)+.2
          part(boards,giboshi,0x466c61,[x,h,i*span],[1,1,1])
          pole(boards,0xe8ae52,x,h+.185,i*span,.153,.04)
          pole(boards,0xe2a743,x,h+.045,i*span,.216,.028)
        }
        if(suspended) beam(boards,vermilion,[x,y(i)+1.05,i*span],[x,y(i+1)+1.05,(i+1)*span],.095)
        if(i%8===0 && Math.abs(i*span-length/2)>b.boatClearHalfSpan+2){
          const bed=terrainHeight(b.from.x+(dx*i*span+dz*x)/length,b.from.z+(dz*i*span-dx*x)/length)-.55
          pole(boards,winter?vermilion:walnut,x,(y(i)+bed)/2,i*span,.65,y(i)-bed,.79)
        }
      }
    }
    if(!winter&&!suspended) for(let i=4;i<count;i+=9) sanctuaryAt(rig,'WisteriaPergola',0,y(i),i*span)
    batch(boards,true)
    for(const node of boards.children) if(node instanceof THREE.InstancedMesh){
      node.computeBoundingSphere()
      const radius=node.boundingSphere!.radius
      if(node.geometry===giboshi || node.geometry.parameters?.radiusBottom===1 && node.count>count){
        node.userData.cutoff=radius+110
        node.userData.noReflect=true
      }
    }
  }
  const c=MIRROR_CAUSEWAY, rig=group(scene)
  rig.name='MirrorCauseway'
  const slabs=group(rig)
  // Sample only the two flared ends at sub-metre spacing. Both the stones
  // and their transparent film use the frozen elliptical bypass predicate.
  const water:number[]=[], indices:number[]=[]
  function slab(x:number,z:number,y:number,w:number,d:number) {
    box(slabs,Math.sin(x+z)>0?0x83887f:0x969c91,x,y-.26,z,w-.012,.52,d-.012)
    const i=water.length/3,h=c.waterFilmY
    water.push(x-w/2,h,z-d/2,x-w/2,h,z+d/2,x+w/2,h,z+d/2,x+w/2,h,z-d/2)
    indices.push(i,i+1,i+2,i,i+2,i+3)
  }
  for(let z:number=c.zStart;z<c.zEnd;){
    const fine=z>=1016 && z<1044
    const d=fine?.5:Math.min(2,(z<1016?1016:c.zEnd)-z)
    if(!fine) slab(c.x,z+d/2,c.deckY,11,d)
    else for(let x=c.x-13;x<c.x+13;){
      const h=archipelago.mirrorStone(x+.125,z+d/2)
      let end=x+.25
      while(end<c.x+13 && archipelago.mirrorStone(end+.125,z+d/2)===h) end+=.25
      if(h!==undefined) slab((x+end)/2,z+d/2,h,end-x,d)
      x=end
    }
    z+=d
  }
  batch(slabs)
  const film=new THREE.BufferGeometry()
  film.setAttribute('position',new THREE.Float32BufferAttribute(water,3))
  film.setIndex(indices)
  const mirror=new THREE.Mesh(film,new THREE.ShaderMaterial({
    transparent:true,depthWrite:false,uniforms:{time,...daylight.uniforms,
      echoSpots:{value:MIRROR_ECHO_SPOTS.map(s=>new THREE.Vector4(s.x,s.z,s.radius,-1))}},
    vertexShader:`varying vec3 p;void main(){p=position;gl_Position=projectionMatrix*viewMatrix*vec4(p,1.);}`,
    fragmentShader:`varying vec3 p;uniform float time,seaReflectionStrength;uniform mat4 seaReflectionMatrix;
      uniform sampler2D seaReflection;uniform vec3 skyHorizon;
      uniform vec4 echoSpots[${MIRROR_ECHO_SPOTS.length}];
      ${noiseGLSL}
      float stroke(float d,float w){return 1.-smoothstep(w,w+max(.018,fwidth(d)),abs(d));}
      // A reflected fold is made from two swept wings, a keel and a short tail.
      float fold(vec2 q,vec2 a,vec2 b,vec2 c){
        mat2 m=mat2(b-a,c-a);
        vec2 uv=inverse(m)*(q-a);
        return smoothstep(-.026,.026,min(min(uv.x,uv.y),1.-uv.x-uv.y));
      }
      vec4 echo(vec2 delta,vec4 spot,vec2 wave){
        float r=length(delta+.085*wave);
        float edge=1.-smoothstep(spot.z*.68,spot.z,r);
        float crest=abs(fract(r*.67-time*.27)-.5);
        float under=(1.-smoothstep(.012,.067,crest))*edge;
        vec3 pigment=mix(vec3(.15,.52,.58),vec3(.98,.96,.74),.54+wave.x);
        if(spot.w< -1.){
          float charge=clamp((spot.w+1.9)/.8,0.,1.);
          float pool=stroke(r-mix(3.4,.58,charge)-.07*wave.y,.047);
          return vec4(vec3(.24,.88,.73),edge*(pool*.52+under*.18));
        }
        if(spot.w<0.) return vec4(vec3(.84,.94,1.),under*.16);
        float t=spot.w;
        float gold=stroke(r-.38-1.6*t,.062);
        float jade=stroke(r+.18-1.6*t,.047);
        vec2 bird=delta+wave*.13+vec2(1.46+.62*sin(t*1.5),-1.24+.25*cos(time*2.));
        bird.x=abs(bird.x);
        float wing=fold(bird,vec2(0.,-.34),vec2(1.49,.82),vec2(.36,-.6));
        float tip=fold(bird,vec2(0.,.88),vec2(.38,-.24),vec2(0.,-1.09));
        float shade=clamp(wing+tip,0.,1.)*smoothstep(.0,.48,t)*(1.-smoothstep(1.4,3.2,t));
        float answer=max(gold,jade);
        vec3 ink=mix(vec3(1.,.9,.51),vec3(1.,.68,.15),gold);
        ink=mix(ink,mix(vec3(.055,.29,.32),vec3(1.,.85,.49),tip),shade);
        return vec4(mix(pigment,ink,max(answer,shade)),edge*min(1.,.29*under+.94*answer+.77*shade));
      }
      void main(){
        vec4 q=seaReflectionMatrix*vec4(p,1.);
        vec2 uv=.5+.5*q.xy/max(.001,q.w);
        vec2 wave=vec2(wash(p.xz*.83+time*.29),wash(p.zx*1.52-time*.34))-.5;
        vec2 texel=1./max(vec2(1.),vec2(textureSize(seaReflection,0)));
        uv=clamp(uv+wave*vec2(.003,.005),0.,1.);
        vec2 brush=texel*vec2(1.22,.83);
        vec3 glaze=.36*texture2D(seaReflection,uv).rgb;
        glaze+=.16*(texture2D(seaReflection,uv+brush).rgb+texture2D(seaReflection,uv-brush).rgb);
        brush.x=-brush.x;
        glaze+=.16*(texture2D(seaReflection,uv+brush).rgb+texture2D(seaReflection,uv-brush).rgb);
        vec3 c=mix(skyHorizon,glaze,seaReflectionStrength*.86);
        float alpha=.48+.21*wash(p.xz*.46-time*.25);
        for(int i=0;i<${MIRROR_ECHO_SPOTS.length};i++){
          vec4 s=echoSpots[i];
          if(abs(p.z-s.y)>s.z) continue;
          vec4 reply=echo(p.xz-s.xy,s,wave);
          c=mix(c,reply.rgb,reply.a);
          alpha=max(alpha,reply.a);
        }
        gl_FragColor=vec4(c,alpha);
      }`,
  }))
  mirror.name='MirrorWaterFilm'
  mirror.userData.noReflect=true
  rig.add(mirror)
  sanctuaryAt(scene,'GreatSeaTorii',c.x,0,c.torii.z)
}

export function silverFall(scene:Parent,x:number,y:number,z:number,bottom:number,yaw:number,width:number) {
  const fall=new THREE.Mesh(new THREE.PlaneGeometry(width,y-bottom,6,24),new THREE.ShaderMaterial({
    uniforms:{time,...daylight.uniforms},side:THREE.DoubleSide,forceSinglePass:true,transparent:true,depthWrite:false,
    vertexShader:`varying vec2 q;varying float vCamDist;uniform float time;void main(){
      q=uv;vec3 p=position;
      p.z+=(1.-uv.y)*(1.4+.52*sin(uv.y*11.+time));
      p.x*=.82+.18*uv.y+.12*sin(uv.y*9.+time);
      vec4 eye=modelViewMatrix*vec4(p,1.);
      vCamDist=length(eye.xyz);
      gl_Position=projectionMatrix*eye;}`,
    fragmentShader:`uniform float time;uniform vec3 cloudHighlight;varying vec2 q;varying float vCamDist;
      ${noiseGLSL}
      void main(){
        vec2 st=vec2(q.x*12.,q.y*7.+time*1.7);
        float ink=.7*wash(st)+.3*wash(st*vec2(3.2,1.6));
        float a=(1.-smoothstep(.22,.5,abs(q.x-.5)))*smoothstep(0.,.35,q.y)*(1.-smoothstep(.86,1.,q.y));
        a*=1.-smoothstep(340.,760.,vCamDist);
        gl_FragColor=vec4(mix(vec3(.45,.74,.86),cloudHighlight,ink),a*(.22+.67*ink));}`,
  }))
  fall.name='SilverWaterfall'
  fall.position.set(x,(y+bottom)/2,z)
  fall.rotation.y=yaw
  fall.userData.noReflect=true
  fall.userData.cutoff=760+(y-bottom)*.5
  scene.add(fall)
  return fall
}

function starCourt(scene:Parent, site:typeof SKY_ISLANDS_V3[number]){
  const spring=archipelago.starSprings.find(p=>p.id==='star-'+site.id)!
  const yaw=Math.atan2(spring.x-site.x,spring.z-site.z), reach=site.radius-5
  const court=group(scene,site.x,site.deckY,site.z), rand=seeded(735+site.deckY)
  court.rotation.y=yaw
  court.name='StarSpringCourt'
  court.userData.cutoff=640
  court.userData.noReflect=true
  const stone=[0x82998d,0xa0ac97,0x6f8a82,0x9eaa95]
  // The court's local +Z points to the next resonance ring on every island.
  for(const r of [5.2,10.3,site.radius*.67]){
    const n=Math.round(2*Math.PI*r/1.85)
    for(let j=0;j<n;j++){
      const a=j*2*Math.PI/n,x=r*Math.sin(a),z=r*Math.cos(a)
      if(z>0 && Math.abs(x)<1.9) continue
      box(court,stone[j%4],x,-.039,z,2*Math.PI*r/n-.042,.15,.94).rotation.y=a
      if(j%3) oval(court,0x7c9749,x+.18,.032,z+.17,.62,.021,.26).rotation.y=a
    }
  }
  for(let d=-6;d<reach-3;d+=1.23){
    const x=.28*Math.sin(.37*d)
    box(court,stone[Math.floor(rand()*4)],x,-.048,d,2.73+rand()*.32,.19,1.17).rotation.y=.04*rand()-.02
    for(const side of [-1,1]){
      oval(court,0x6f8548,x+side*1.56,.02,d,.38,.062,.51)
      if(d>0) beam(court,0xf0c365,[side*.45,.063,d-.17],[0,.063,d+.18],.039)
    }
  }
  const disc=group(court,0,0,reach)
  pole(disc,0x4a6769,0,.018,0,3.71,.15,1,40)
  pole(disc,0xbf9353,0,.099,0,3.35,.048,1,40)
  pole(disc,0x28696b,0,.13,0,3.17,.045,1,40)
  for(let j=0;j<16;j++){
    const a=j*Math.PI/8, s=Math.sin(a), c=Math.cos(a)
    box(disc,j%2?0x81c9ab:0xffd57b,3.47*s,.104,3.47*c,.13,.04,.31).rotation.y=a
    if(j%2===0){
      for(const sign of [-1,1]) beam(disc,0xffda77,[s*2.97,.176,c*2.97],
        [Math.sin(a+sign*Math.PI/8)*1.01,.176,Math.cos(a+sign*Math.PI/8)*1.01],.065)
    }
  }
  batch(court)
  // One gust field animates both the fine blades and the loose petals.
  const sprigs=new THREE.InstancedMesh(new THREE.PlaneGeometry(1,1,1,2),new THREE.ShaderMaterial({
    uniforms:{time},side:THREE.DoubleSide,transparent:true,depthWrite:false,forceSinglePass:true,
    vertexShader:`uniform float time; varying vec2 q; varying vec3 ink;
      void main(){
        q=uv; ink=instanceColor;
        vec3 p=position; p.x*=1.-.83*uv.y;
        vec4 v=instanceMatrix*vec4(p,1.);
        float gust=sin(2.3*time+v.z*.83+v.x*.56);
        v.xz+=uv.y*uv.y*gust*vec2(.145,.07);
        gl_Position=projectionMatrix*modelViewMatrix*v;
      }`,
    fragmentShader:`varying vec2 q; varying vec3 ink;
      void main(){gl_FragColor=vec4(ink*(.73+.27*q.y),.42);}`
  }),1800)
  sprigs.name='CourtPetals'
  sprigs.castShadow=false
  sprigs.receiveShadow=false
  sprigs.layers.disable(1)
  sprigs.layers.disable(2)
  sprigs.userData.noReflect=true
  sprigs.userData.cutoff=280
  const pose=new THREE.Object3D(), tint=new THREE.Color()
  sprigs.count=0
  for(let i=0;i<360;i++){
    const a=rand()*Math.PI*2,r=(.04+.91*Math.sqrt(rand()))*site.radius
    const verge=i<147
    const z=verge?-5+rand()*(reach+6):r*Math.sin(a)
    const x=verge?(i%2?1:-1)*(2.2+4.4*rand()**2)+.28*Math.sin(.37*z):r*Math.cos(a)
    if(Math.abs(x)<2.01 || Math.hypot(x,z-reach)<4.25) continue
    for(let j=0;j<5;j++){
      const petal=j>=4 || (j===3 && i%2===0), h=1.25*(petal?.2:.22+.4*rand())
      pose.position.set(x+rand()-.5,petal?.12+rand()*.14:h*.5,z+rand()-.5)
      pose.rotation.set(petal?1.28:rand()*.47,a+j*2.4,.41-rand()*.82)
      pose.scale.set(1.25*(petal?.24:.128),h,1)
      pose.updateMatrix()
      sprigs.setColorAt(sprigs.count,tint.setHex(petal?(i%2?0xffafae:0xffeaba):i%3?0x9dbb62:0xc4ce6a))
      sprigs.setMatrixAt(sprigs.count++,pose.matrix)
    }
  }
  court.add(sprigs)
}

function cloudPine(parent:Parent,x:number,z:number,side:number,leaf:number){
  const pot=group(parent,x,0,z)
  pot.rotation.y=side<0?Math.PI:0
  for(const dx of [-1.28,1.28]) box(pot,0x675e54,dx,.16,0,.55,.32,1.33)
  box(pot,0x6f7e74,0,.47,0,3.74,.54,1.93)
  box(pot,0x9c9b83,0,.75,0,4.02,.18,2.16)
  oval(pot,0x647d41,0,.86,0,1.91,.26,.95)
  for(let i=0;i<4;i++) rock(pot,i%2?0x647771:0x81857a,1.12+.25*Math.cos(i*2.4),1.15,.42*Math.sin(i*2.4),
    .36,.38+i*.23,.39).rotation.z=.16*i
  const spine:XYZ[]=[[.26,.91,0],[-.31,1.62,.09],[-.17,2.06,.05],[.38,2.42,0],[.18,3.17,0],[-.48,3.57,.13]]
  for(let i=1;i<spine.length;i++) beam(pot,0x583d31,spine[i-1],spine[i],.28-.033*i)
  for(const [i,dx,dy,dz,w] of [[1,-1.94,1.97,.1,1.39],[2,.79,2.49,-.44,.96],[3,1.32,2.92,.17,1.12],
    [4,-1.21,3.1,-.51,1.15],[5,-.45,3.75,.05,1.32]]){
    const elbow:XYZ=[dx*.72,dy-.34,dz*.58]
    beam(pot,walnut,spine[i],elbow,.115)
    beam(pot,walnut,elbow,[dx,dy,dz],.082)
    for(let j=0;j<4;j++){
      const a=j*2.4
      cluster(pot,j===0?0x356452:leaf,dx+.45*w*Math.cos(a),dy+.065*j,dz+.33*Math.sin(a),
        w*(j===0?.92:.71),.21+.043*j,.64)
    }
  }
}

function templeGarden(scene:Parent,site:typeof SKY_ISLANDS_V3[number]){
  const garden=group(scene,site.x,site.deckY,site.z)
  const scatter=seeded(460)
  garden.name='FourSeasonsCourt'
  garden.userData.noReflect=true
  garden.userData.cutoff=920
  for(let row=-9;row<=9;row++) for(let col=-8;col<=8;col++){
    const x=col*2.86+(row%2)*1.43,z=row*2.54
    if(x*x+z*z>535) continue
    const slate=[0x958e82,0xa49c8a,0x928f87,0xaca390][(row*13+col*7)&3]
    box(garden,slate,x,-.086,z,2.819,.218,2.501)
    if((row+col)%3===0) rock(garden,0x747f60,x+.9,.023,z+1.04,.44,.013,.136)
    if(x*x+z*z>82 && scatter()<.24){
      const tint=[0xffb5c8,0xd9e794,0xf5a545,0xc9e7f5][(x>0?2:0)+(z>0?1:0)]
      for(let j=0;j<4;j++){
        const px=x+scatter()-.5,pz=z+1.24+.22*(scatter()-.5)
        if(j===0) rock(garden,0x65774d,px,.027,pz,.38,.027,.09)
        else if(j===1) cluster(garden,0x92a756,px,.094,pz,.046,.124,.034).rotation.z=.35
        else rock(garden,tint,px,.036,pz,.112,.016,.056).rotation.y=6*scatter()
      }
    }
  }
  // The player controller retains the full-sized outer gallery. Seat its
  // stone lamps and six balustrades on those bays, leaving both doors open.
  const bays=archipelago.templeBays
  for(const [i,[x,z]] of bays.entries()){
    const [u,v]=bays[(i+1)%bays.length]
    pole(garden,0x596e6b,x,.26,z,.81,.52,.88,8)
    pole(garden,0x8a9481,x,1.03,z,.52,1.13,.72,8)
    pole(garden,0x4b625b,x,1.63,z,.74,.21,.83,8)
    pole(garden,0xffce77,x,2.04,z,.47,.66,1,6)
    pole(garden,0x44655f,x,2.59,z,.91,.53,.26,8)
    oval(garden,0xc99542,x,2.93,z,.17,.23,.17)
    if(i%4===0) continue
    const a:XYZ=[x*1.154,0,z*1.154], b:XYZ=[u*1.154,0,v*1.154]
    for(const y of [.44,1.28]) beam(garden,0x738881,[a[0],y,a[2]],[b[0],y,b[2]],.14)
    for(let j=0;j<4;j++){
      const px=mix(a[0],b[0],j/4),pz=mix(a[2],b[2],j/4)
      pole(garden,0x939b8b,px,.79,pz,j?.13:.27,j?1.27:1.62,1,8)
    }
    if(i%4===3) pole(garden,0x939b8b,b[0],.79,b[2],.27,1.62,1,8)
  }
  let season=0
  for(const east of [-1,1]) for(const south of [-1,1]){
    const x=east*14,z=south*14
    const leaf=[0xffaebd,0x68ab65,0xf6792c,0xd7edf8][season++]
    pole(garden,0x5e8073,x,2.36,z,.19,4.8,.7,8)
    pole(garden,0x625d48,x,.35,z,.64,.77,.62,8)
    pole(garden,0xffdd92,x,4.18,z,.48,.94,1,6)
    pole(garden,0x487969,x,4.87,z,.87,.46,.15,8)
    beam(garden,0xb98c50,[x,4.7,z],[x-east*2,4.7,z],.095)
    const chime=landmark(scene,'EdoChime',{x:site.x+x-east*1.83,y:site.deckY+4.65,z:site.z+z},1.2)
    chime.userData.noReflect=true
    // The GLB's transparent glass normally bypasses the painted cutout shader.
    const glass=joint(chime,'EdoChime_Glass') as THREE.Mesh
    const source=gouache((glass.material as THREE.MeshStandardMaterial).color.getHex())
    const paint=source.clone()
    paint.uniforms=source.uniforms
    paint.transparent=true
    paint.depthWrite=false
    paint.fragmentShader=`#define main paintGlass
      ${source.fragmentShader}
      #undef main
      void main(){paintGlass();gl_FragColor.a*=.36;}`
    glass.material=paint
    setCameraOccluderRecursive(chime)
    cloudPine(garden,x-east*3.75,z,east,leaf)
  }
  batch(garden,true)
  setCameraOccluderRecursive(garden)
  const clouds=group(scene),random=seeded(6011)
  clouds.name='SummitCloudSea'
  clouds.userData.noReflect=true
  // Low banks lap the rim. Offset the nearest high crests beyond the
  // island's 64 m floor so they read against the sky, never through stone.
  for(let band=0;band<7;band++){
    const radius=91+band*53, count=Math.ceil(Math.PI*2*radius/57)
    for(let i=0;i<count;i++){
      const angle=Math.PI+2*Math.PI*(i+.39*(band%2))/count
      const crest=band===0 && i%3!==2 || band===1
      const r=radius+17*random()-8+(crest && !band?18:0)
      const y=crest?454+random()*2:442+random()*14
      cluster(clouds,milk,site.x+Math.sin(angle)*r,y,site.z+Math.cos(angle)*r,
        38+30*random(),crest?9.8+1.2*random():6+5*random(),32+26*random(),true)
    }
  }
  batch(clouds)
  // Keep the animated sky uniforms shared. Only this deck fades with altitude.
  const fade={value:0}
  clouds.userData.fade=fade
  clouds.visible=false
  const cloud=gouache(0xffffff,'cloud'), bank=cloud.clone()
  bank.uniforms={...cloud.uniforms,summitFade:fade}
  // Let each puff expand around its own centre, keeping depth and outline
  // behaviour continuous even when many cloud banks overlap at the rim.
  bank.vertexShader='uniform float summitFade;\n'+cloud.vertexShader.replace(
    '#include <begin_vertex>','#include <begin_vertex>\n transformed*=summitFade;')
  for(const puff of clouds.children) if(puff instanceof THREE.Mesh) puff.material=bank
  clouds.userData.setHeight=(y:number)=>{
    clouds.visible=y>(clouds.visible?422:424)
    fade.value=archipelago.smooth(424,448,y)
  }
  const wisps=new THREE.InstancedMesh(new THREE.PlaneGeometry(2,2),new THREE.ShaderMaterial({
    transparent:true,depthWrite:false,uniforms:{time,...daylight.uniforms,summitFade:fade},
    vertexShader:`uniform float time;varying vec2 q;
      void main(){
        q=position.xy;
        vec4 v=modelViewMatrix*instanceMatrix[3];
        float a=float(gl_InstanceID)*2.4+time*.32;
        v.xy+=q*vec2(instanceMatrix[0].x,instanceMatrix[1].y)+vec2(1.8*sin(a),.46*cos(a));
        gl_Position=projectionMatrix*v;
      }`,
    fragmentShader:`uniform float time,summitFade;uniform vec3 cloudHighlight,cloudBody;varying vec2 q;
      ${noiseGLSL}
      void main(){
        float stroke=wash(q*vec2(4.,2.)+vec2(time*.11,0.));
        float a=1.-smoothstep(.03,1.,dot(q,q)+.33*(stroke-.5));
        gl_FragColor=vec4(mix(cloudBody,cloudHighlight,stroke),.46*a*summitFade);
      }`,
  }),24)
  wisps.name='SummitRimMist'
  const matrix=new THREE.Matrix4()
  for(let i=0;i<wisps.count;i++){
    const a=i*2.4,r=64+random()*10
    wisps.setMatrixAt(i,matrix.makeScale(5+random()*8,1.1+random()*1.6,1)
      .setPosition(site.x+r*Math.cos(a),456+5*random(),site.z+r*Math.sin(a)))
  }
  wisps.renderOrder=1
  clouds.add(wisps)
}

function farmhouseShell(){
  const house=trySanctuaryModel('GasshoWatermill')
  const shell=house.getObjectByName('GasshoWatermill_Pigment')
  if(!(shell instanceof THREE.Mesh) || !shell.geometry.index) return house
  const geometry:THREE.BufferGeometry=shell.geometry
  const points=geometry.getAttribute('position'), faces=geometry.index!.array
  const axle=faces.findIndex(vertex=>points.getX(vertex)>7.8 && Math.abs(points.getY(vertex)-2.63)<.31)
  if(axle>0){
    const wheelStart=axle-axle%3
    if(faces.subarray(wheelStart).every(vertex=>points.getX(vertex)>4.4 && points.getY(vertex)<6.5)){
      shell.geometry=geometry.clone()
      shell.geometry.setDrawRange(0,wheelStart)
    }
  }
  return house
}

// Small domestic scenes use the same local axes as the two GLB façades.
// Batch by settlement, including the fish, hoops and curtain crests.
export function houseProportions(index:number){
  return {x:[1.04,.92,1.08,.97,.94,1.06][index%6],z:[1,.96,.91,1.07,1.04,.94][index%6]}
}

function household(parent:Parent,house:THREE.Object3D,index:number,snow:boolean){
  const rand=seeded((snow?615:406)*101+index*37)
  const cloth=[0xad3029,0x22466b,0x6f813f][(index+(snow?0:2))%3]
  const side=index%2?1:-1, kind=(index+Math.floor(index/4))%4
  const home=group(parent)
  const scale=houseProportions(index)
  house.scale.x*=scale.x
  house.scale.z*=scale.z
  home.position.copy(house.position).sub(parent.position)
  home.rotation.copy(house.rotation)
  home.scale.copy(house.scale)
  const wall=snow?7:5,front=snow?4:5
  if(kind===0 || kind===2){
    // A lean-to with exposed rafters and a shorter, sheltered wood pile.
    const shed=group(home,side*(wall+1.37),0,kind===0?1.4:-1.55)
    const roof=group(shed,0,3.26,0)
    roof.rotation.z=-side*.24
    box(roof,walnut,0,0,0,4.69,.28,5.7)
    box(roof,snow?0xe4eef8:0x9e713c,0,.21,0,4.76,.24,5.81)
    for(const dz of [-2.31,2.31]) {
      box(shed,timber,side*1.71,1.32,dz,.23,2.91,.23)
      beam(shed,honey,[side*1.71,2,dz],[side*.56,2.97,dz],.098,true)
    }
    for(let j=0;j<7;j++) beam(shed,j%2?timber:honey,[side*.3,.24+j*.31,-1.63],[side*.3,.24+j*.31,1.64],.19)
    oval(shed,0xffb545,side*1.52,2.29,2.08,.32,.49,.32)
  } else {
    const loft=group(home,side*(snow?2.63:.73),snow?14.15:12.96,kind===1?2.65:-2.82)
    box(loft,timber,0,0,0,2.61,3.72,2.81)
    for(const face of [-1,1]){
      box(loft,0xffcc77,0,.79,face*1.42,1.92,1.01,.046)
      for(const dx of [-.6,0,.6]) box(loft,walnut,dx,.79,face*1.48,.084,1.12,.09)
      box(loft,snow?0xdcebf5:0x674535,.84*face,1.92,0,2.26,.36,3.69).rotation.z=-.49*face
    }
    box(loft,walnut,0,2.43,0,.32,.22,3.91)
  }
  if(kind>=2){
    for(let i=0;i<6;i++) box(home,i%2?timber:honey,side*2.41,.29,front+.24+.37*i,4.42,.18,.355)
    for(const x of [.54,4.28]) box(home,walnut,side*x,.07,front+1.22,.32,.36,2.35)
  }
  const door=group(home,0,snow?3.38:3.59,snow?5.13:5.58)
  const panels=snow?5:3
  beam(door,walnut,[-1.92,0,0],[1.92,0,0],.064)
  for(let j=0;j<panels;j++){
    const x=.68*(j-(panels-1)/2)
    const panel=group(door,x,0,0)
    panel.rotation.x=-.12-rand()*.12
    const h=1.13+rand()*.14
    box(panel,cloth,0,-h/2,0,.654,h,.037)
    box(panel,0xfce4a8,0,.085-h,.028,.635,.047,.024)
    if((j+index)%2===0) {
      oval(panel,milk,0,-.51,.033,.176,.176,.017)
      oval(panel,cloth,.04,-.473,.05,.118,.118,.014)
    } else for(let n=-1;n<=1;n++){
      box(panel,milk,.097*n,-.53,.034,.045,.24-.04*Math.abs(n),.018).rotation.z=-.27
    }
  }
  const rack=group(home,side*(snow?4.04:3.28),0,snow?5.3:5.91)
  if(kind===0 || kind===3){
    for(let j=0;j<2;j++){
      const x=j*.72
      pole(rack,0xca8d4d,x,.36,0,.32,.74,1.14,12)
      for(const h of [.18,.63]) pole(rack,0x604539,x,h,0,.369,.065,1,12)
      pole(rack,0x584539,x,.74,0,.32,.021)
    }
    const tool=group(rack,-.54,0,.12)
    tool.rotation.z=-.29
    box(tool,0x688087,0,.31,0,.53,.57,.083)
    pole(tool,honey,0,1.09,0,.053,1.55)
    beam(tool,walnut,[-.18,1.88,0],[.18,1.88,0],.047)
  } else if(kind===1){
    for(const dx of [-1.06,1.06]) pole(rack,timber,dx,1.13,0,.065,2.28)
    beam(rack,walnut,[-1.25,2.04,0],[1.25,2.04,0],.071)
    for(let k=0;k<6;k++){
      const x=k*.33-.82, h=.36+.16*rand()
      beam(rack,0xe2be7a,[x,2,0],[x,1.72,0],.017)
      oval(rack,k%2?0xce9254:0xf1b665,x,1.74-h,0,.131,h,.085)
      pole(rack,0x914c38,x,1.73-2*h,0,.144,.22,.16,4)
      oval(rack,walnut,x,1.57,.069,.026,.026,.019)
    }
  } else {
    pole(rack,walnut,0,1.32,.29,.073,2.7)
    pole(rack,0xd63421,0,2.48,.29,1.63,.52,.11,16)
    pole(rack,0xf3c469,0,2.78,.29,.16,.18,.63)
    box(rack,0x794935,0,.37,.64,2.4,.21,.71)
    for(const x of [-.88,.88]) box(rack,walnut,x,.17,.64,.2,.38,.61)
    box(rack,0xd23a22,.52,.51,.66,.72,.1,.61)
    pole(rack,0xeedaaa,-.58,.59,.68,.112,.225,1.16)
  }
  const sign=group(home,-side*(snow?3.83:3.21),2.56,snow?5.28:5.83)
  beam(sign,walnut,[0,.9,-1.13],[0,.9,.24],.062)
  pole(sign,walnut,0,.64,0,.043,.52)
  box(sign,walnut,0,0,0,.77,1.24,.22)
  box(sign,0xffcc78,0,0,.127,.628,1.07,.065)
  for(let j=-1;j<=1;j++) box(sign,cloth,0,j*.24,.179,.38,.079,.044).rotation.z=.26*Math.cos(index+j)
}

function autumnWays(scene:Parent){
  const lane=group(scene,690,32,406),rand=seeded(806)
  lane.name='GasshoSteppingStones'
  lane.userData.cutoff=225
  lane.userData.noReflect=true
  const leaf=new THREE.OctahedronGeometry(1)
  for(const [ax,az,bx,bz] of [[652,405,684,406],[674,412,679,396],[681,408,702,415],[701,415,714,406],[711,413,711,420]]){
    const n=Math.ceil(Math.hypot(ax-bx,az-bz)/1.09)
    for(let i=0;i<=n;i++){
      const x=mix(ax,bx,i/n)+.16*Math.sin(i*1.72),z=mix(az,bz,i/n)+.17*Math.cos(i)
      const y=meshHeight(scene,x,z)
      if(Math.abs(y-32)>.13 || archipelago.effectiveWaterAt(x,z)!==undefined ||
        archipelago.bridgeDeck(x,z)!==undefined) continue
      const a=Math.atan2(bx-ax,bz-az)
      rock(lane,[0xb19a7d,0x9e8f7b,0xb3a387][i%3],x-690,y-32-.062,z-406,1+rand()*.27,.13,.66).rotation.y=a
      for(let j=0;j<5;j++){
        const dx=(rand()-.5)*2.4, dz=(rand()-.5)*1.5
        if(archipelago.terrainNormalY(x+dx,z+dz)<.78) continue
        part(lane,leaf,j%2?0xc63d1f:0xef9225,[x-690+dx,y-32+.072,z-406+dz],[.114,.013,.063]).rotation.y=rand()*6
      }
    }
  }
  for(let i=0;i<520;i++){
    const x=668+rand()*21,z=396.6+rand()**2*6.9,y=meshHeight(scene,x,z)
    if(y<31.8 || archipelago.effectiveWaterAt(x,z)!==undefined) continue
    part(lane,leaf,[0xf6b52c,0xd84420,0xf58027][i%3],[x-690,y-32+.022,z-406],[.16,.019,.087]).rotation.y=rand()*6
  }
  for(let i=0;i<7;i++){
    const x=683.3+Math.cos(i*2.41)*1.85,z=396.58+.64*Math.sin(i*2.41),r=.52+rand()*.83
    const y=meshHeight(scene,x,z)-32
    oval(lane,0x706e60,x-690,y-.18,z-406,r,.63*r,.74*r)
    oval(lane,i%2?0x718142:0x879548,x-690-.07,y+.29*r,z-406,.87*r,.22*r,.66*r)
  }
  batch(lane)
  const p=archipelago.ridgePagoda,tower=group(scene,p.x,p.y,p.z)
  tower.name='MomijiPagoda'
  tower.userData.cutoff=1380
  pole(tower,0x635f53,0,-1.39,0,5.8,4.6,.88,8)
  for(let i=0;i<5;i++){
    const r=4.1-.41*i,y=1+i*4.21
    box(tower,0xcc5430,0,y+1.64,0,r*2,3.53,r*2)
    for(let j=0;j<4;j++){
      const face=group(tower,0,y,0)
      face.rotation.y=j*Math.PI/2
      box(face,0xffdb9c,0,1.8,r+.03,r*1.59,1.93,.12)
      for(let k=-2;k<=2;k++) box(face,0x6c3526,r*k*.34,1.83,r+.13,.17,2.18,.18)
      const eave=r+2.29
      for(const s of [-1,1]) beam(face,0xcb8037,[0,3.39,eave],[s*eave,4.06,eave],.16)
    }
    pole(tower,0x304a4a,0,y+3.94,0,(r+2.29)*Math.SQRT2,1.54,.43,4).rotation.y=Math.PI/4
  }
  pole(tower,0x714733,0,24.63,0,.23,7.3,.45)
  for(let i=0;i<7;i++) pole(tower,0xe2ae55,0,23.59+i*.57,0,.93-.092*i,.27,.66)
  batch(tower,true)
}

function sanctuaries(scene:Parent,parent:Parent) {
  crossings(scene)
  shorelineDetails(scene)
  hillsideDetails(scene)
  const stage=KIYOMIZU_STAGE_DECK
  sanctuaryAt(scene,'KiyomizuStage',stage.x,stage.deckY,stage.z)
  const tea=archipelago.stageTea,parasol=model('architecture','NodateParasol',scene)
  parasol.position.copy(tea)
  parasol.rotation.y=tea.yaw
  parasol.scale.setScalar(tea.scale)
  for(const lamp of archipelago.stageLanterns){
    landmark(scene,'StoneLantern',lamp,.66)
    for(let index=0;index<5;index++) rock(parent,0x798747,lamp.x+.44*Math.cos(index*2.4),lamp.y+.071,
      lamp.z+.36*Math.sin(index*2.4),.3,.105,.24)
  }
  for(const z of [426,433]) box(parent,0xbb3824,927,stage.deckY+.032,z,1.87,.064,2.5)
  const landing=archipelago.stageLanding
  box(parent,timber,landing.x,landing.y-.24,landing.z,2*landing.halfWidth,.48,2*landing.halfDepth)
  for(const {x,z} of archipelago.stagePosts) {
    const y=terrainHeight(x,z)-.5
    box(parent,walnut,x,(100+y)/2,z,.84,100-y,.84)
  }
  for(const s of SKY_ISLANDS_V3){
    const root=sanctuaryAt(scene,'SkyRuinIsland',s.x,s.deckY,s.z)
    root.traverse(node=>{
      if(!(node instanceof THREE.Mesh) || !(node.material instanceof THREE.ShaderMaterial)) return
      const source=node.material,paint=source.clone()
      paint.uniforms=source.uniforms
      paint.fragmentShader=`#define main paintRock
        ${source.fragmentShader}
        #undef main
        void main(){
          paintRock();
          vec3 ray=normalize(world-cameraPosition);
          float camD=distance(world,cameraPosition);
          float veil=smoothstep(80.,285.,camD);
          vec3 n=normalize(norm);
          float rimSoft=1.-smoothstep(.08,.65,abs(dot(n,-ray)));
          float under=1.-smoothstep(-.55,.28,n.y);
          vec3 skyBg=daylightSky(ray,time);
          vec3 cloudWisp=mix(skyBg,cloudHighlight*vec3(.98,.98,1.),.22*(1.-rimSoft));
          float dissolve=clamp(.38*veil+.62*veil*max(rimSoft,under*.88)+.64*rimSoft*smoothstep(65.,175.,camD),0.,.988);
          gl_FragColor.rgb=mix(gl_FragColor.rgb,mix(cloudWisp,skyBg,max(rimSoft,veil*.76)),dissolve);
          gl_FragColor.a*=1.-smoothstep(75.,145.,camD);
        }`
      node.material=paint
    })
    root.scale.set(s.radius/10,s.thickness/14.4,s.radius/10)
    root.userData.siteId=s.id
    const a=s.waterfallYaw
    silverFall(scene,s.x+s.radius*Math.sin(a),s.deckY,s.z+s.radius*Math.cos(a),archipelago.CLOUD_LINE-6,a,9)
    if(s.hasSanctuaryBell){
      // Keep the whole two-tier roof below the entrance camera's upper
      // field of view, with breathing room beside it for the upper orbit.
      const temple=sanctuaryAt(scene,'SanctuaryTemple',s.x,s.deckY,s.z)
      temple.scale.setScalar(archipelago.templeScale)
      templeGarden(scene,s)
    }
    else {
      starCourt(scene,s)
      for(let j=0;j<6;j++){
        const angle=j*2.4, x=s.x+Math.sin(angle)*s.radius*.75,z=s.z+Math.cos(angle)*s.radius*.75
        if(archipelago.starSprings.some(spring=>Math.hypot(x-spring.x,z-spring.z)<12)) continue
        if(j%2===0) torii(scene,x,s.deckY,z,1.11,false,angle)
        else {
          pole(parent,0x9e9880,x,s.deckY+1.65,z,1,3.6,.91,8)
          pole(parent,0x809057,x,s.deckY+3.48,z,1.23,.24,1,8)
        }
      }
    }
  }
  for(const ring of RESONANCE_CHIME_RINGS){
    const root=sanctuaryAt(scene,'ResonanceBellRing',ring.x,ring.y,ring.z,-ring.yaw)
    root.userData.noReflect=ring.y>60
    root.userData.cutoff=880
    root.scale.setScalar(ring.radius/6.68)
    root.userData.siteId=ring.id
  }
  const avenue=group(scene)
  avenue.name='ToriiAvenue'
  for(const p of archipelago.toriiAvenue) torii(avenue,p.x,p.y,p.z,p.scale,false,p.yaw)
  const gates=group(scene)
  torii(gates,0,0,0,1)
  gates.children[0].rotation.y=0
  for(let i=0;i<archipelago.ridgeTorii.length;i+=6)
    instances(scene,gates.children[0],archipelago.ridgeTorii.slice(i,i+6).map(gate=>({...gate,size:[gate.scale,gate.scale,gate.scale]})),840)
  scene.remove(gates)
  for(const gate of archipelago.ridgeTorii) for(const side of [-1,1]){
    const {x,y,z}=archipelago.gateFoot(gate,side)
    const foot=Math.min(meshHeight(scene,x,z),terrainHeight(x,z))-.61
    if(foot>=y) continue
    const radius=.46*gate.scale+.1
    pole(parent,0x586366,x,(foot+y)/2,z,radius,y-foot+.07,.86,8)
    pole(parent,0x928f77,x,y-.12,z,radius+.08,.28,1,8)
  }
  autumnWays(scene)
  const shell=farmhouseShell()
  const homes=group(scene,690,32,403)
  homes.name='GasshoHouseholds'
  for(const [index,house] of archipelago.farmhouses.entries()){
    const farm=shell.clone()
    farm.position.set(house.x,terrainHeight(house.x,house.z),house.z)
    farm.rotation.y=house.yaw
    farm.scale.setScalar(house.scale)
    scene.add(farm)
    household(homes,farm,index,false)
  }
  batch(homes,true)
  homes.userData.cutoff=215
  const wheel=archipelago.secondWheel
  for(const side of [-1,1]){
    const z=wheel.z+side*1.23, bed=terrainHeight(wheel.x,z)-.36
    pole(parent,walnut,wheel.x,(wheel.y+bed)*.5,z,.23,wheel.y-bed+.32)
    for(const end of [-1,1]) beam(parent,honey,[wheel.x+end*1.67,bed,z],[wheel.x,wheel.y,z],.13)
  }
  beam(parent,walnut,[wheel.x,wheel.y,wheel.z-1.5],[wheel.x,wheel.y,wheel.z+1.5],.22)
  for(const [x,z] of [[661,400],[675,420],[701,418]]){
    const y=terrainHeight(x,z)
    for(const side of [-1,1]) pole(parent,walnut,x+side*2.3,y+1.12,z,.099,2.58)
    for(const height of [1.2,2.24]){
      beam(parent,timber,[x-2.5,y+height,z],[x+2.5,y+height,z],.08)
      for(let index=-5;index<=5;index++) pole(parent,index%2?0xe7a446:0xd6ba5e,x+index*.401,y+height-.36,z,.22,.84,.51,6)
    }
  }
  for(const p of lanterns) sanctuaryAt(scene,'CC0_GinzanGasLamp',p.x,p.y,p.z)
  const inns=group(scene,-40,52,-615)
  inns.name='GinzanHouseholds'
  for(const [index,house] of archipelago.snowHouses.entries()){
    const inn=sanctuaryAt(scene,'GinzanBathhouse',house.x,house.y,house.z,house.yaw)
    inn.scale.y=house.heightScale
    household(inns,inn,index,true)
  }
  batch(inns,true)
  inns.userData.cutoff=245
  const iceTrees:archipelago.Point[]=[]
  for(let i=0;i<30;i++) for(const side of [-1,1]){
    search: for(const offset of [0,5,-5,10,-10,14,-14,22,-22,32,-32,42,-42]) for(let trial=0;trial<12;trial++){
      const z=archipelago.skiStartZ+12+18*i+offset
      const x=archipelago.skiAxis(z)+side*(26+Math.sin(i)*1.5-trial*1.45)
      const y=rootHeight(scene,x,z)
      if(y===undefined || iceTrees.some(tree=>Math.hypot(tree.x-x,tree.z-z)<5)) continue
      iceTrees.push({x,z})
      let minPerimY=y
      for(let k=0;k<8;k++){
        const px=x+2.1*Math.cos(k*Math.PI/4),pz=z+2.1*Math.sin(k*Math.PI/4)
        minPerimY=Math.min(minPerimY,terrainHeight(px,pz),meshHeight(scene,px,pz))
      }
      const pine=sanctuaryAt(scene,'CC0_JuhyoSnowPine',x,Math.min(y-.84,minPerimY+.96),z,i)
      pine.userData.cutoff=760
      pine.userData.noReflect=true
      const slopeX=terrainHeight(x-1,z)-terrainHeight(x+1,z)
      const slopeZ=terrainHeight(x,z-1)-terrainHeight(x,z+1)
      const len=Math.max(.01,Math.hypot(slopeX,slopeZ))
      const bx=x+.66*slopeX/len,bz=z+.66*slopeZ/len,bed=meshHeight(scene,bx,bz)
      rock(parent,0xa1b4c7,bx,bed-.27,bz,1.83,.76,1.47)
      oval(parent,0xf6fbff,bx,bed+.14,bz,1.77,.55,1.52)
      break search
    }
  }
  for(const {x,z} of archipelago.petalMills) {
    const mill=sanctuaryAt(scene,'PetalWindmill',x,terrainHeight(x,z),z)
    mill.userData.cutoff=1380
  }
  sanctuaryAt(scene,'WisteriaPergola',-666.6,9,420,Math.PI/2).userData.noReflect=true
  // Exposed cross-grain planks lead onto the two broken cantilevers.
  const canal=archipelago.springCanal,bank=group(scene)
  bank.name='SakuraCanalBanks'
  bank.userData.noReflect=true
  for(let x=canal.start;x< -671;x++) if(x< canal.left || x>=canal.right){
    const h=x< canal.left?4.2:4.6
    box(bank,x%2?0xa96844:0xbd7f51,x+.5,h-.12,420,.986,.26,4.4)
    if(x%4===0 || x===canal.left-1 || x===canal.right) for(const side of [-1,1]){
      const z=420+side*2, bed=terrainHeight(x,z)-.4
      pole(bank,walnut,x,(h+bed+.65)*.5,z,.17,h-bed+.65)
    }
  }
  box(bank,timber,-741,4.06,423.55,6,.28,2.9)
  for(const dx of [-2.67,2.67]) for(const dz of [-1.17,1.17]) {
    const x=-741+dx, z=423.55+dz, bed=terrainHeight(x,z)-.67
    pole(bank,walnut,x,(bed+4)/2,z,.21,4-bed,.84)
    pole(bank,honey,x,3.78,z,.207,.13)
  }
  for(const edge of [canal.left,canal.right]) for(let plank=0;plank<7;plank++){
    const left=edge===canal.left, z=418.22+plank*.594
    box(bank,plank%2?walnut:honey,edge+(left?.17:-.17),left?3.95:4.36,z,.55+.4*Math.sin(plank*1.84),.19,.51).rotation.z=.24*Math.sin(plank)
  }
  for(let x=canal.start;x<canal.end;x+=2) for(const side of [-1,1]){
    if(x>=-698 && x<=-682) continue
    const z=420+side*5.55
    for(let row=0;row<4;row++) box(bank,[0x7a8875,0x7c8171,0x9b9a80][Math.abs(x+row)%3],
      x+.8+.34*(row%2),1.56+row*.72,z,1.97,.714,.78)
  }
  for(let i=0;i<15;i++){
    const x=-751.4+i*1.48,z=425.39+.11*Math.cos(i*1.2)
    box(bank,i%3?0x768786:0x85918a,x,4.035,z,1.47,.42,.92).rotation.y=.035*Math.sin(i)
    rock(bank,0x809158,x+.44,4.24,z-.27,.36,.061,.23)
  }
  for(const p of archipelago.springStones){
    const bed=terrainHeight(p.x,p.z)-.31
    pole(bank,0xa3a681,p.x,(bed+p.y)/2,p.z,1,p.y-bed,.98,9)
  }
  for(let i=0;i<13;i++){
    const z=415+i*.87
    beam(bank,0x749045,[-668.1,9,z],[-669.07,5.26+.61*Math.sin(i),z+.13],.065)
    oval(bank,0xb298bc,-668.48,7.85,z,.12,.44,.14)
  }
  for(const x of [-622,-648]){
    const deck=terrainHeight(x,420)
    for(let i=0;i<18;i++){
      const px=x-4.25+i*.5
      box(bank,[0xad6943,0xaf724e,0xb67c54][i%3],px,deck-.11,420,.486,.24,10)
      for(const side of [-1,1]) pole(bank,0x694934,px,deck+.016,420+side*4.51,.041,.015,1,6)
    }
    for(const side of [-1,1]){
      const z=420+side*4.45
      box(bank,walnut,x,deck-.34,z,9.14,.37,.42)
      for(const dx of [-4,0,4]){
        const px=x+dx,bed=Math.min(deck-1.8,terrainHeight(px,z)-.6,meshHeight(scene,px,z)-.38,
          meshHeight(scene,px+Math.sign(dx)*.42,z)-.52)
        pole(bank,timber,px,(bed+deck-.28)/2,z,.264,deck-.28-bed,.88)
        beam(bank,walnut,[px,deck-.91,z],[px+(dx>0?-1:1),deck-.28,z],.12)
        const edge=z+side*.67,ground=meshHeight(scene,px,edge)
        rock(bank,0x787866,px,ground-.07,edge,.88,.51,.68)
        rock(bank,0x839448,px-.08,ground+.23,edge,.72,.24,.62)
      }
    }
  }
  batch(bank,true)
  for(const piece of bank.children) piece.userData.cutoff=580
  for(const shelf of archipelago.nookShelves) {
    if(shelf.id==='fruit-17'){
      const {x,y,z}=shelf
      for(let j=-3;j<=3;j++){
        const pz=z+j*.46
        beam(parent,j%2?timber:walnut,[x-1.97,y-.27,pz],[x+1.97,y-.27,pz],.26)
        rock(parent,0xe3f1f4,x+.1*Math.cos(j),y-.052,pz,2.01,.091,.31)
      }
      for(const side of [-1,1]) for(const dz of [-1,1]){
        const px=x+side*1.43,pz=z+dz,bed=terrainHeight(px,pz)-.18
        const h=(y-.36-bed)/3
        for(let i=0;i<3;i++) rock(parent,i%2?0x61757b:0x738387,px+.08*Math.cos(i*3),
          bed+(i+.5)*h,pz,.62-i*.065,h*.77,.57)
      }
      continue
    }
    box(parent,walnut,shelf.x,shelf.y-.15,shelf.z,3.8,.3,3.3)
    if (shelf.id==='fruit-3' || shelf.id==='fruit-16' || shelf.id==='fruit-23') {
      const foot=archipelago.ground(shelf.x,shelf.z)
      for(const side of [-1,1]) {
        const x=shelf.x+side*1.52
        pole(parent,walnut,x,(foot+shelf.y)/2,shelf.z,.17,shelf.y-foot)
        if(shelf.y-foot>1.1) beam(parent,honey,[x,foot+1.1,shelf.z],[shelf.x,shelf.y-.18,shelf.z],.12)
      }
      if(shelf.id==='fruit-23') {
        box(parent,vermilion,shelf.x,shelf.y-1.1,shelf.z,5.65,.23,.51)
        for(const side of [-1,1]) pole(parent,0xbf975c,shelf.x+side*2.17,shelf.y-1.62,shelf.z,.32,.68,.62)
      }
    }
    if(shelf.id==='fruit-2'||shelf.id==='fruit-13'){
      const top=shelf.id==='fruit-2'?archipelago.bridgeDeck(shelf.x,shelf.z)!:115.6
      for(const sign of [-1,1]) for(const dz of [-1.4,1.4])
        pole(parent,honey,shelf.x+sign*1.78,(top+shelf.y)/2,shelf.z+dz,.09,top-shelf.y)
    }
  }
  const water=new THREE.ShaderMaterial({
    transparent:true,depthWrite:false,side:THREE.DoubleSide,forceSinglePass:true,uniforms:{time,...daylight.uniforms},
    vertexShader:`varying vec3 p;void main(){p=(modelMatrix*vec4(position,1.)).xyz;gl_Position=projectionMatrix*viewMatrix*vec4(p,1.);}`,
    fragmentShader:`uniform vec3 skyHorizon;uniform float time;varying vec3 p;${noiseGLSL}
      void main(){
        bool spring=p.x< -670. && p.z>380.;
        vec2 flow=spring && abs(p.z-420.)<5.51?vec2(.56,0.):vec2(0.,.48);
        if(p.x>670. && p.x<710. && p.z<397.) flow=vec2(sign(690.-p.x)*.47,0.);
        vec2 stream=p.xz-flow*time;
        vec2 uv=flow.x!=0.?stream.yx:stream;
        float ink=wash(uv*vec2(2.4,.63)+.3*wash(uv*.71+time*.21));
        float crest=smoothstep(.61,.91,ink)*(.5+.5*wash(uv*4.));
        vec3 tint=mix(vec3(.045,.37,.38),skyHorizon,.14+ink*ink*.62)+.31*crest;
        float petal=0.;
        if(spring){
          vec2 cell=stream*.89+vec2(0.,.11*sin(stream.x+time));
          float seed=fract(sin(dot(floor(cell),vec2(47.4,19.7)))*3456.41);
          vec2 d=fract(cell)-.5-.56*(vec2(seed,fract(seed*17.))-.5);
          float a=seed*6.28+time*.62;
          d=mat2(cos(a),-sin(a),sin(a),cos(a))*d;
          petal=(1.-smoothstep(.048,.081,length(d*vec2(.71,1.46))))*step(.35,seed);
          tint=mix(tint,mix(vec3(1.,.39,.56),vec3(1.,.93,.85),seed),petal);
        }
        bool hotSpring=abs(p.x+112.)<7.1 && abs(p.z+886.)<5.1;
        if(hotSpring) tint=mix(vec3(.016,.27,.23),vec3(.18,.78,.58),ink)+.26*crest;
        gl_FragColor=vec4(tint,hotSpring?.86:.65+.33*petal);
      }`,
  })
  function pool(x:number,y:number,z:number,w:number,d:number,round=false) {
    const mesh=new THREE.Mesh(round?new THREE.CircleGeometry(1,32):new THREE.PlaneGeometry(2,2),water)
    mesh.rotation.x=-Math.PI/2
    mesh.position.set(x,y,z)
    mesh.scale.set(w,d,1)
    mesh.userData.noReflect=true
    mesh.userData.cutoff=540+Math.max(w,d)
    scene.add(mesh)
    return mesh
  }
  for(const p of archipelago.inlandPools) pool(p.x,p.y,p.z,p.rx,p.rz,true)
  pool((canal.start+canal.end)/2,canal.y,canal.z,(canal.end-canal.start)/2,canal.halfWidth).name='SakuraCanal'
  for(const [from,to] of [[392,414.5],[425.5,447]]) pool(-689,canal.y,(from+to)/2,6.5,(to-from)/2)
  pool(-40,52.16,-615.5,3.3,53.5)
  pool(684,31.65,394.5,6.03,1.72).rotation.set(-Math.PI/2,-.083,.008,'YXZ')
  pool(696,31.6,395,6,1.72)
  pool(690,31.25,400.5,1.72,5.52).rotation.x+=.06355
  pool(693.5,30.9,406,3.5,1.72)
  for(const t of [...archipelago.waterfallTiers,...estuaryTiers])
    silverFall(scene,t.foot.x,t.lip.y,t.foot.z,t.foot.y-.4,0,6)
  for(let j=0;j<9;j++) for(let i=-5;i<=5;i++) {
    const z=371+j*3,x=183+i*3
    box(parent,0x97896c,x,terrainHeight(x,z)-.29,z,2.98,.61,.46)
  }
}

export function buildProps(parent:Parent,scene:Parent,_details:Parent=parent) {
  archipelago.registerTrunks([])
  piers(scene)
  sanctuaries(scene,parent)
  cottageSteps(scene)
  const {lookout}=archipelago
  if (validateGrounding(breakwater.x, breakwater.z, .75, .22).ok) landmark(scene, 'StoneLantern', breakwater)
  const cave = landmark(scene, 'CaveArch', buildings.cave)
  cave.rotation.y = 0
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
  torii(scene, buildings.gate.x, buildings.gate.y, buildings.gate.z, 1.55, true, 0)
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
  for (const site of waystones) if (validateGrounding(site.x, site.z, .55, .22).ok)
    landmark(scene, 'Jizo', site).userData.noReflect = true
  const bells = [joint(landmark(scene, 'Belfry', buildings.shrine), 'GreatBell')]
  const summitBell = scene.getObjectByName('SanctuaryBell')
  if (summitBell) bells.push(summitBell)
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
    chimes.forEach(({ root, strip }, index) => {
      const sway = Math.sin(seconds * 3.3 + index * .76)
      root.rotation.z = wind.x * (.19 + .24 * sway)
      root.rotation.x = -wind.z * (.22 + .17 * sway)
      strip.rotation.set(-wind.z * .8, sway * .49, wind.x * (.52 + .48 * sway))
    })
    bells.forEach(bell => { bell.rotation.z = wind.x * .077 * Math.sin(seconds * 1.6) })
  }
  const falls=group(scene)
  falls.name='CascadeBanks'
  for(const fall of scene.getObjectsByProperty('name','SilverWaterfall')) falls.add(fall)
  return { falls, chimeWind }
}

export function buildSkiff(scene: Parent) {
  return model('post_skiff', 'PostSkiff', scene)
}
