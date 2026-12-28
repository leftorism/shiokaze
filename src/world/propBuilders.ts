import * as THREE from 'three'
import { batch, beam, box, group, pole, rock, seeded, sheet } from './model'
import type { Parent, XYZ } from './model'
import { model, joint } from '../render/models'
import { daylight } from './daylightMoods'
import { gouache, noiseGLSL, time } from '../render/pixelRenderer'
import { seaBreeze } from './breeze'
import { benches, breakwater, buildings, DECK, docks, lanterns, lookout, seaGate, seaArchPillars, waystones } from './islandLayout'
import { aqueductPath, millFeeder, bambooCreek, mapleCreek, mix, steps, terrainHeight, terraces, validateGrounding, waterfallTiers } from './islandTerrain'
import type { Position } from './islandTerrain'

const timber = 0x965334, walnut = 0x643f31, honey = 0xd99046, vermilion = 0xe7411c, milk = 0xfff2cf
const random = seeded(741)
const at = (parent: Parent, point: Position) => group(parent, point.x, point.y, point.z)

function torii(parent: Parent, x: number, y: number, z: number, scale: number, raw = false) {
  const root = model('landmarks', 'Torii', parent)
  root.position.set(x, y, z)
  root.scale.setScalar(scale)
  root.rotation.y = raw ? Math.PI / 2 : -.58
  joint(root, 'Cypress').traverse(node => {
    if (node instanceof THREE.Mesh) node.material = gouache(raw ? 0xbd824a : vermilion, 'painted')
  })
}

function piers(parent: Parent) {
  for (const dock of docks) {
    const length = Math.abs(dock.end - dock.start), count = Math.round(length / .5)
    for (let index = 0; index < count; index++) {
      const z = dock.start + dock.direction * (index + .5) * length / count
      box(parent, [0xda995c, 0xe7af70, 0xd69a63, 0xe5ad73][index % 4], dock.x, DECK - .106, z, 4 + random() * .06, .21, length / count - .015)
      for (const side of [-1, 1]) pole(parent, walnut, dock.x + side * 1.69, DECK, z, .037, .015, 1, 6)
      for (let grain = 0; grain < 3; grain++) {
        box(parent, index % 2 ? 0xc58955 : 0xf3bf80, dock.x + random() * 3 - 1.5, DECK + .003, z + (random() - .5) * .32, .16 + random() * .82, .004, .016)
      }
    }
    for (const sign of [-1, 1]) {
      const east = dock.x + sign * 1.91
      box(parent, walnut, east, .99, (dock.start + dock.end) / 2, .21, .31, length)
      const pairs = Math.round(length / 3.5)
      for (let index = 0; index <= pairs; index++) {
        const z = dock.start + dock.direction * length * index / pairs
        const bed = terrainHeight(east, z) - .2
        const high = DECK + .73 + random() * .23
        pole(parent, timber, east, (bed + high) * .5, z, .167, high - bed)
        pole(parent, 0xf3c17f, east, high, z, .153, .019)
        for (let band = 0; band < 3; band++) pole(parent, 0xecca87, east, high - .14 - band * .065, z, .183, .056)
        if (index > 0 && Math.abs(z - dock.berth.z) > 2.5 && Math.abs(z - dock.end) > 1) {
          const from = z - dock.direction * length / pairs
          const loop = (step: number): XYZ => [east, DECK + .62 - .25 * Math.sin(step * Math.PI / 6), from + (z - from) * step / 6]
          for (let step = 0; step < 6; step++) beam(parent, 0xf2d295, loop(step), loop(step + 1), .037)
        }
      }
    }
  }
}

function landmark(scene: Parent, name: string, site: Position, scale = 1) {
  const root = model('landmarks', name, scene)
  root.position.copy(site)
  if (name === 'StoneLantern') root.position.y -= .02
  root.scale.setScalar(scale)
  return root
}
function scenery(parent: Parent, scene: Parent) {
  if (validateGrounding(breakwater.x, breakwater.z, .75, .22).ok) landmark(scene, 'StoneLantern', breakwater)
  const cave = at(parent, buildings.cave)
  for (let index = 0; index < 11; index++) {
    const angle = index * Math.PI / 10
    rock(cave, index % 2 ? 0x557e60 : 0x879b70, 3.25 * Math.cos(angle), 3.8 * Math.sin(angle), 0, 1.24, 1.23, 2.5)
  }
  const shrine = at(parent, buildings.shrine)
  box(shrine, 0xffebcc, 0, .02, 0, 11.6, .045, 9.6)
  for (const side of [-1, 1]) {
    rock(shrine, 0x74906b, 3.6 * side, .4, 1, 1.1, 1.34, .8)
    for (let index = 0; index < 5; index++) {
      const ring = new THREE.Mesh(new THREE.TorusGeometry(1.38 + index * .18, .036, 4, 36), gouacheSand)
      ring.position.set(side * 3.6, .068, 1)
      ring.rotation.x = Math.PI / 2
      shrine.add(ring)
    }
  }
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
    box(yard, milk, 6 * side, .037, 0, .105, .05, 7)
    box(yard, milk, 0, .037, 3.5 * side, 12, .05, .1)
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
const gouacheSand = new THREE.MeshBasicMaterial({ color: 0xd9bc92 })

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
    root.add(mesh)
  }
  function pool(center: Position, width: number, depth: number, name: string) {
    const xyz = [center.x, center.y, center.z], uv = [0, 0], indices: number[] = []
    for (let i = 0; i < 48; i++) {
      const a = i * Math.PI / 24, dx = Math.cos(a), dz = Math.sin(a)
      const r = 1 + .035 * Math.cos(5 * a) + .038 * Math.sin(9 * a)
      xyz.push(center.x + dx * width * r, center.y, center.z + dz * depth * r)
      uv.push(dx, dz)
      indices.push(0, i + 1, (i + 1) % 48 + 1)
    }
    surface(name, xyz, uv, indices, 0, 1)
  }
  const rocks: Record<string, THREE.Matrix4[]> = { LayeredCliffRock: [], MossRock: [] }
  function bank(x: number, z: number, wide: boolean) {
    const scale = .45 + random() * .53
    const ground = validateGrounding(x, z, (wide ? .92 : .52) * scale, .52 * scale)
    if (!ground.ok) return
    const matrix = new THREE.Matrix4().makeRotationY(random() * Math.PI)
    matrix.scale(new THREE.Vector3(scale, scale, scale)).setPosition(x, ground.minY - .04, z)
    rocks[wide ? 'LayeredCliffRock' : 'MossRock'].push(matrix)
  }
  function ribbon(name: string, path: Position[], size: number, waterfall = false) {
    const xyz: number[] = [], uv: number[] = [], indices: number[] = []
    let run = 0
    const segments = waterfall ? 16 : 6
    for (let i = 0; i < path.length; i++) {
      const a = path[Math.max(0, i - 1)], p = path[i], b = path[Math.min(path.length - 1, i + 1)]
      const angle = Math.atan2(b.x - a.x, b.z - a.z), dx = Math.cos(angle), dz = -Math.sin(angle)
      run += Math.hypot(p.x - a.x, p.z - a.z, p.y - a.y)
      const t = i / (path.length - 1)
      const width = waterfall ? size * (1 - .23 * Math.sin(t * Math.PI) + .11 * t) :
        name === 'Aqueduct' && p.x < -94 && p.z < -111 ? .6 : size * (1 + .09 * Math.sin(run * .83))
      for (let j = 0; j <= segments; j++) {
        const u = j * 2 / segments - 1
        const fold = waterfall ? .116 * Math.sin(j * 4.7 + t * 3) * Math.sin(Math.PI * t) : 0
        const k = xyz.length / 3
        xyz.push(p.x + dx * width * u - dz * fold, p.y + (waterfall ? 0 : .016) + fold * u * .31, p.z + dz * width * u + dx * fold)
        uv.push(u, run)
        if (i && j) indices.push(k - segments - 2, k - 1, k, k, k - segments - 1, k - segments - 2)
      }
      if (i % (waterfall ? 3 : 2) === 0 && width > 1 && Math.abs(p.z + 105) > 1.5 && Math.abs(p.z - 190) > 1.5) {
        for (const sign of [-1, 1]) {
          const r = sign * (width + .52 + random() * .59)
          bank(p.x + dx * r, p.z + dz * r, random() < .42)
        }
      }
    }
    surface(name, xyz, uv, indices, Number(waterfall))
  }
  function section(a: Position, b: Position, count: number, falling = false) {
    return Array.from({ length: count + 1 }, (_, i) => {
      const t = i / count
      return { x: mix(a.x, b.x, t), z: mix(a.z, b.z, t), y: mix(a.y, b.y, falling ? t * t : t) }
    })
  }
  let upstream = bambooCreek[0]
  for (const [i, { lip, foot, pool: basin }] of waterfallTiers.entries()) {
    ribbon('BambooCreek', section(upstream, lip, 12), 2.16)
    ribbon('WaterfallTier' + (i + 1), section(lip, foot, 32, true), [2.18, 1.95, 2.26][i], true)
    ribbon('Runout', section(foot, basin, 7), 2.1)
    pool(basin, 4.12, 4.03, 'PlungePool')
    pool({ ...foot, y: foot.y + .055 }, 2.56, 2.28, 'ImpactFoam')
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
  const [x, z, y, width, depth] = terraces.pool
  pool({ x, z, y }, width, depth, 'KoiPool')
  for (const [name, matrices] of Object.entries(rocks)) {
    if (!matrices.length) continue
    const rock = model('flora', name) as THREE.Mesh
    const mesh = new THREE.InstancedMesh(rock.geometry, rock.material, matrices.length)
    mesh.name = name
    matrices.forEach((matrix, i) => mesh.setMatrixAt(i, matrix))
    mesh.computeBoundingSphere()
    root.add(mesh)
  }
  return root
}

function trailFurniture(parent: Parent) {
  for (let index = 1; index < steps.length; index++) {
    const from = steps[index - 1], to = steps[index]
    const width = Math.hypot(to.x - from.x, to.z - from.z)
    const a = terrainHeight(from.x, from.z), b = terrainHeight(to.x, to.z)
    const tread = box(parent, index % 2 ? 0x849994 : 0x9fb1a5, (from.x + to.x) / 2,
      Math.max(a, b) - .24, (from.z + to.z) / 2, 2.19, .53, width + .028)
    tread.rotation.y = Math.atan2(to.x - from.x, to.z - from.z)
    for (const side of [-1, 1]) {
      const edge = box(parent, index % 3 ? 0x859b94 : 0x9faf9e, tread.position.x, tread.position.y + .23, tread.position.z, .23, .28, tread.scale.z - .04)
      edge.rotation.copy(tread.rotation)
      edge.translateX(side * 1.13)
    }
  }
  const terrace = at(parent, lookout)
  for (let index = 0; index < 18; index++) box(terrace, index % 2 ? timber : honey, index * .5 - 4.25, -.11, 0, .49, .22, 5)
  for (const east of [-3, 0, 4.3]) for (const south of [-2.3, 2.3]) {
    const height = lookout.y - terrainHeight(lookout.x + east, lookout.z + south)
    box(terrace, walnut, east, .53 - height * .5, south, .2, height + 1.06, .2)
  }
  for (const side of [-1, 1]) box(terrace, timber, .63, 1, 2.3 * side, 7.59, .16, .18)
  box(terrace, timber, 4.3, 1, 0, .18, .16, 4.86)
  const summit = benches[3]
  const platform = at(parent, summit)
  platform.rotation.y = Math.PI - summit.yaw
  for (let index = -5; index <= 5; index++) box(platform, index % 2 ? timber : honey, index * .38, -.062, 0, .37, .18, 3.1)
}

export function buildProps(parent: Parent, scene: Parent, details: Parent = parent) {
  piers(parent)
  scenery(details, scene)
  trailFurniture(parent)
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
