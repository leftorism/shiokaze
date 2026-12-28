import * as THREE from 'three'
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js'
import { batch, beam, group, part, pole, seeded, sheet } from './model'
import type { Parent, XYZ } from './model'
import { model, joint } from '../render/models'
import { daylight } from './daylightMoods'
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
      const x = dock.x + side * 1.91
      let previous: XYZ | undefined
      for (let i = 0; i <= Math.ceil(length / 4); i++) {
        const run = Math.min(i * 4, length)
        const z = dock.start + dock.direction * run
        const high = DECK + .74 + .13 * random()
        pole(parent, timber, x, (DECK + high - .24) / 2, z, .133, high - DECK + .24, .93, 12)
        pole(parent, 0xf3c17f, x, high, z, .119, .017)
        for (let band = 0; band < 3; band++) pole(parent, 0xecca87, x, high - .12 - band * .055, z, .145, .049)
        const end: XYZ = [x, high - .17, z]
        if (previous) {
          const from = previous
          const gap = Math.abs((z + from[2]) / 2 - dock.berth.z)
          if (side < 0 || gap >= 3.5) {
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
export function plantInstances(parent: Parent, name: BankPlant, matrices: THREE.Matrix4[], shadow = true) {
  if (!matrices.length) return
  const asset = model('flora', name) as THREE.Mesh
  const mesh = new THREE.InstancedMesh(asset.geometry, asset.material, matrices.length)
  mesh.name = name
  if (shadow) mesh.layers.enable(1)
  matrices.forEach((matrix, i) => mesh.setMatrixAt(i, matrix))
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
  torii(scene, buildings.gate.x, buildings.gate.y, buildings.gate.z, .85, true)
  torii(scene, seaGate.x, -.22, seaGate.z, 1.38)
  for (const sign of [-1, 1]) {
    const x = seaGate.x + sign * 3.61 * Math.cos(.58), z = seaGate.z + sign * 3.61 * Math.sin(.58)
    const bed = terrainHeight(x, z) - .3
    pole(parent, 0x344756, x, bed / 2, z, .64, .54 - bed)
  }
  for (const { x, z, radius } of seaArchPillars) {
    const base = terrainHeight(x, z) - .32, top = -1.26
    pole(parent, 0x718282, x, (base + top) / 2, z, radius, top - base, .92, 11)
  }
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
}

// Feed the existing angled spout in HinokiBath. Its pivot is 1.574 m
// north of the centre, rotated by -.767 radians around the tub.
function bambooPipe(parent: Parent, source: Position) {
  const bath = buildings.bath
  const tap = { x: bath.x + 1.574 * Math.sin(.767), z: bath.z - 1.574 * Math.cos(.767), y: bath.y + 1.216 }
  const pipe = group(parent)
  pipe.name = 'BambooOnsenPipe'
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
  const water = new THREE.ShaderMaterial({
    side: THREE.DoubleSide, transparent: true, opacity: .89, depthWrite: false, forceSinglePass: true,
    uniforms: { time, ...daylight.uniforms },
    vertexShader: `
      attribute vec2 flow;
      varying vec2 coords, kind;
      void main(){
        coords=uv; kind=flow;
        gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);
      }`,
    fragmentShader: `
      uniform float time, moonGlow;
      uniform vec3 foamTint;
      varying vec2 coords, kind;
      ${noiseGLSL}
      void main(){
        float rapid=kind.x, basin=kind.y;
        float radius=length(coords);
        float edge=mix(abs(coords.x), radius, basin);
        float along=mix(coords.y,radius*4.,basin);
        vec2 motion=vec2(coords.x*10.,along-time*(1.3+rapid*5.));
        float streak=wash(motion*vec2(1.7, .84));
        float glitter=wash(motion*vec2(3.6,1.9)+time*.8);
        float wave=sin(12.*along+streak*3.-time*4.);
        float foam=smoothstep(.81,.98,streak+.18*glitter+.12*rapid);
        foam+=.45*smoothstep(.92,1.,wave)*(.36+basin*.64);
        foam+=.42*smoothstep(.8,1.,edge)+.31*rapid;
        foam=mix(foam,1.,.76*basin*rapid);
        vec3 tint=mix(vec3(.026,.31,.34), vec3(.23,.78,.71),.27+.42*streak+.3*rapid);
        gl_FragColor=vec4(mix(tint,foamTint,min(1.,foam))*(1.-.59*moonGlow),
          (.77+.2*rapid+.2*foam)*(1.-smoothstep(.94,1.03,edge)));
      }`,
  })
  function surface(name: string, xyz: number[], uv: number[], indices: number[], rapid: number, pool = 0) {
    const geometry = new THREE.BufferGeometry()
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(xyz, 3))
    geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2))
    const flow = new THREE.BufferAttribute(new Float32Array(uv.length), 2)
    for (let i = 0; i < flow.count; i++) flow.setXY(i, rapid, pool)
    geometry.setAttribute('flow', flow)
    geometry.setIndex(indices)
    const mesh = new THREE.Mesh(geometry, water)
    mesh.name = name
    // Draw the foam on top of the translucent water, even from uphill.
    if (pool && rapid) mesh.renderOrder = 2
    root.add(mesh)
  }
  // Keep the foam opaque at the top of the fold. Fade only on the submerged
  // side, extending below the nominal fold where the triangulated bank dips.
  function skirt(xyz: number[], uv: number[], rim: number, dx: number, dz: number, u: number, v: number) {
    const x = xyz[3 * rim] + .28 * dx, z = xyz[3 * rim + 2] + .28 * dz
    const y = Math.min(xyz[3 * rim + 1] - .38, terrainHeight(x, z) - .04)
    const index = xyz.length / 3
    xyz.push(x, y, z)
    uv.push(u, v)
    return index
  }
  function pool(center: Position, width: number, depth: number, name: string, froth = 0, fanYaw?: number) {
    const xyz = [center.x, center.y, center.z], uv = [0, 0], indices: number[] = []
    const sin = Math.sin(fanYaw ?? 0), cos = Math.cos(fanYaw ?? 0)
    for (let i = 0; i < 48; i++) {
      const a = i * Math.PI / 24, dx = Math.cos(a), dz = Math.sin(a)
      const r = 1 + .035 * Math.cos(5 * a) + .038 * Math.sin(9 * a)
      const across = dx * width * r * (fanYaw === undefined ? 1 : 1 + .55 * dz)
      const along = dz * depth * r
      xyz.push(center.x + cos * across + sin * along, center.y, center.z - sin * across + cos * along)
      const edge = froth ? 1 : .94
      uv.push(dx * edge, dz * edge)
      indices.push(0, i + 1, (i + 1) % 48 + 1)
    }
    if (!froth) for (let i = 1; i <= 48; i++) {
      const next = i % 48 + 1, dx = xyz[i * 3] - center.x, dz = xyz[i * 3 + 2] - center.z
      const length = Math.hypot(dx, dz)
      const outer = skirt(xyz, uv, i, dx / length, dz / length, uv[2 * i] * 1.03 / .94, uv[2 * i + 1] * 1.03 / .94)
      indices.push(i, outer, next, next, outer, next + 48)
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
  function bank(x: number, z: number, wide: boolean) {
    const scale = .45 + random() * .53
    const ground = validateGrounding(x, z, (wide ? .92 : .52) * scale, .52 * scale)
    if (!ground.ok) return
    cluster(wide ? 'LayeredCliffRock' : 'MossRock', { x, z }, scale, ground.minY - .04)
  }
  // Both sides of every joint use the same source point, normal, half-width
  // and subdivision count. No T-junctions at the top or bottom of a curtain.
  const tiers = [...waterfallTiers, ...estuaryTiers]
  const widths = [2.18, 1.95, 2.26]
  const joints = new Map<Position, { angle: number; width: number; foot: boolean }>()
  for (const [i, { lip, foot }] of tiers.entries()) {
    const angle = Math.atan2(foot.x - lip.x, foot.z - lip.z), width = widths[i] ?? 2.16
    joints.set(lip, { angle, width, foot: false })
    joints.set(foot, { angle, width: width * 1.11, foot: true })
  }
  function ribbon(name: string, path: Position[], size: number, waterfall = false) {
    const xyz: number[] = [], uv: number[] = [], indices: number[] = []
    let run = 0
    const banked = ['BambooCreek', 'Runout', 'Aqueduct', 'WestEstuary', 'MapleCreek'].includes(name)
    const segments = waterfall || banked ? 16 : 6
    const stride = segments + 1
    const banks: { dx: number; dz: number; drop: boolean }[] = []
    for (let i = 0; i < path.length; i++) {
      const a = path[Math.max(0, i - 1)], p = path[i], b = path[Math.min(path.length - 1, i + 1)]
      const joint = waterfall || banked ? joints.get(p) : undefined
      const drop = name === 'WestEstuary' && !!joint?.foot
      let angle = joint?.angle ?? Math.atan2(b.x - a.x, b.z - a.z)
      // Spread the turn over several rows. An abrupt change can make the
      // inside bank double back past the foot of the third curtain.
      if (name === 'Runout' && i > 0 && i < 3) {
        const start = joints.get(path[0])!.angle
        angle = start + Math.atan2(Math.sin(angle - start), Math.cos(angle - start)) * i / 3
      }
      const dx = Math.cos(angle), dz = -Math.sin(angle)
      if (banked) banks.push({ dx, dz, drop })
      run += Math.hypot(p.x - a.x, p.z - a.z, p.y - a.y)
      const t = i / (path.length - 1)
      const width = joint?.width ?? (waterfall ? size * (1 - .23 * Math.sin(t * Math.PI) + .11 * t) :
        name === 'Aqueduct' && p.x < -94 && p.z < -111 ? .6 : size * (1 + .09 * Math.sin(run * .83)))
      for (let j = 0; j <= segments; j++) {
        const u = j * 2 / segments - 1
        const fold = waterfall && !joint ? .116 * Math.sin(j * 4.7 + t * 3) * Math.sin(Math.PI * t) : 0
        const k = xyz.length / 3
        const level = p.y + (waterfall || joint ? 0 : .016)
        xyz.push(p.x + dx * width * u - dz * fold, level + fold * u * .31, p.z + dz * width * u + dx * fold)
        uv.push(banked || joint ? .94 * u : u, run)
        // The arcing curtain replaces the bed between a lip and its foot.
        if (i && j && !drop) indices.push(k - segments - 2, k - 1, k, k, k - segments - 1, k - segments - 2)
      }
      if (i % (waterfall ? 3 : 2) === 0 && width > 1 && archipelago.bridges.every(bridge => archipelago.distance(bridge, p) > 4) &&
          archipelago.distance(springSource, p) > 4.7 && archipelago.distance(mapleSpring, p) > 4.2) {
        for (const sign of [-1, 1]) {
          const r = sign * (width + .52 + random() * .59)
          bank(p.x + dx * r, p.z + dz * r, random() < .42)
        }
      }
    }
    for (const [i, { dx, dz, drop }] of banks.entries()) {
      for (const side of [-1, 1]) {
        const rim = i * stride + (side < 0 ? 0 : segments)
        const outer = skirt(xyz, uv, rim, side * dx, side * dz, side * 1.03, uv[2 * rim + 1])
        if (i && !drop) indices.push(rim - stride, rim, outer, outer, outer - 2, rim - stride)
      }
    }
    surface(name, xyz, uv, indices, Number(waterfall))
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
  for (const { name, matrices } of rocks.values()) plantInstances(root, name, matrices)
  return root
}

function trailFurniture(parent: Parent, scene: Parent) {
  const segments: Position[][] = arch.stairsSegments ?? [steps]
  const slab = new RoundedBoxGeometry(2.26, .36, .4, 1, .037)
  const colors = [0x829794, 0x99a89b, 0x778d89, 0x9ca89c, 0x8e9f98]
  for (const path of segments) {
    const run = group(scene), masonry = group(run)
    run.name = 'StoneStairs'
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
        const r = side * (1.27 + random() * .1)
        const east = x + r * Math.cos(yaw), south = z - r * Math.sin(yaw), base = terrainHeight(east, south)
        if (sincePost > 3.2 || i === path.length - 1) {
          pole(masonry, walnut, east, base + .26, south, .083, .97, .88)
          pole(masonry, 0xe2b275, east, base + .75, south, .072, .02)
          for (let j = 0; j < 3; j++) pole(masonry, 0xcf9f61, east, base + .54 + j * .042, south, .09, .036)
        } else if ((i + side) % 3 === 0) {
          const matrix = new THREE.Matrix4().makeRotationY(yaw + random())
          matrix.scale(new THREE.Vector3(.24, .13 + random() * .13, .29)).setPosition(east, base - .04, south)
          stones.push(matrix)
        }
      }
      if (sincePost > 3.2) sincePost = 0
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
  piers(parent, scene)
  scenery(details, scene)
  trailFurniture(parent, scene)
  for (const site of lanterns) if (validateGrounding(site.x, site.z, .72, .22).ok) landmark(scene, 'StoneLantern', site, .9)
  for (const site of waystones) if (validateGrounding(site.x, site.z, .55, .22).ok) landmark(scene, 'Jizo', site)
  const towers = [landmark(scene, 'Belfry', buildings.tower, 1.94), landmark(scene, 'Belfry', buildings.shrine)]
  const bells = towers.map(root => joint(root, 'GreatBell'))
  function eaveChime(site: Position, east: number, height: number, south: number, scale: number) {
    const root = landmark(scene, 'EdoChime', { x: site.x + east, y: site.y + height, z: site.z + south }, scale)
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
  return { falls: valley(scene), chimeWind }
}

export function buildSkiff(scene: Parent) {
  return model('post_skiff', 'PostSkiff', scene)
}
