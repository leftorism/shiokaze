import * as THREE from 'three'
import { batch, beam, box, group, oval, pole, rock, seeded } from './model'
import type { Parent, XYZ } from './model'
import { model, joint } from '../render/models'
import { gouache } from '../render/pixelRenderer'
import { seaBreeze } from './breeze'
import { arch, benches, breakwater, buildings, DECK, docks, lanterns, lookout, seaGate, waystones } from './islandLayout'
import { steps, terrainHeight } from './islandTerrain'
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
  root.scale.setScalar(scale)
  return root
}
function scenery(parent: Parent, scene: Parent) {
  landmark(scene, 'StoneLantern', breakwater)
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
  for (let index = 0; index <= 14; index++) {
    const angle = Math.PI * index / 14, x = arch.x + 6 * Math.cos(angle)
    rock(parent, index % 2 ? 0xe8d9b2 : 0xffefcf, x, 8 * Math.sin(angle) - .45, arch.z + .33 * Math.sin(index), 2.3, 2.35, 2.75).rotation.z = angle
  }
  for (const sign of [-1, 1]) {
    const x = arch.x + sign * 6, bed = terrainHeight(x, arch.z)
    rock(parent, 0xdcd7bd, x, bed * .5, arch.z, 2.65, 1 - bed * .65, 2.85)
  }
  const yard = at(parent, buildings.court)
  for (const side of [-1, 1]) {
    box(yard, milk, 6 * side, .037, 0, .105, .05, 7)
    box(yard, milk, 0, .037, 3.5 * side, 12, .05, .1)
    pole(yard, vermilion, 0, .94, 3.5 * side, .08, 1.88)
  }
  for (let index = 0; index < 5; index++) box(yard, milk, 0, 1 + index * .12, 0, .03, .03, 7)
}
const gouacheSand = new THREE.MeshBasicMaterial({ color: 0xd9bc92 })

function valley(parent: Parent, scene: Parent) {
  const pool = group(parent, -72, 30, -27)
  oval(pool, 0x4accc2, 0, .01, 0, 4.89, .18, 4.6)
  const falls = group(scene, -67.9, 30, -30)
  for (let index = 0; index < 9; index++) {
    const offset = (index - 4) * .45
    if (Math.abs(offset) > 1.2) rock(pool, 0x788572, 5.1, 4, offset - 3, 1.2, 6, 1.27)
    else rock(pool, 0x788572, 5.1, 6, offset - 3, 1.2, 3.6, 1.27)
    box(falls, index % 2 ? 0xb4eee4 : 0x78d3db, -.22, 4.74, offset, .38, 9.5, .47)
    const ripple = Math.sin(index * 2.39)
    oval(falls, 0xf2ffff, -.45 + .18 * ripple, .24, offset, .79, .44 + .18 * ripple, .55)
    rock(pool, index % 2 ? 0x788e87 : 0x8ca49b, 4.68 + .13 * ripple, 9.16, offset - 3, .73, .64 + .12 * ripple, .68)
    oval(pool, 0xf4ffff, 3.83, 9.47 + .07 * ripple, offset - 3, .52, .32 + .06 * ripple, .46)
    oval(pool, 0xf4ffff, 3.56 + .14 * ripple, 9.21 + .16 * ripple, offset - 2.8, .29, .29 + .13 * ripple, .25)
    if (index % 2) oval(pool, 0xedffff, 3.31, 9.37 + ripple * .28, offset - 3.09, .11, .12, .12)
  }
  // The two wet shoulders step down to the stream. Use the existing stone
  // and foam batches, keeping the lip clear of the footpath and the bridge.
  for (const side of [-1, 1]) {
    for (let i = 0; i < 5; i++) {
      const tilt = Math.sin(i * 2.6 + side)
      const z = -3 + side * (side === 1 ? 1.92 + .1 * tilt : 2.58 + .29 * tilt)
      const y = 1.04 + 1.94 * i + tilt * .29
      rock(pool, i % 2 ? 0x70888a : 0x829792, 4.65, y, z, 1.27, 1.61, side === 1 ? .78 : 1.26).rotation.x = .24 * tilt
      rock(pool, 0x87a350, 4.34, y + 1.12, z, .97, .33, .72).rotation.x = .19 * tilt
    }
    rock(pool, 0x849285, 4.87, 9.04, -3 + side * 1.88, .95, 1.46 + side * .32, 1.22)
    rock(pool, 0x93b25d, 4.81, 10.24 + side * .29, -3 + side * 1.93, .86, .38, .94)
  }
  batch(falls)
  return falls
}

function trailFurniture(parent: Parent) {
  for (let index = 1; index < steps.length; index++) {
    const from = steps[index - 1], to = steps[index]
    const width = Math.hypot(to.x - from.x, to.z - from.z)
    const a = terrainHeight(from.x, from.z), b = terrainHeight(to.x, to.z)
    const tread = box(parent, index % 2 ? 0xb1b9ab : 0xc3c8b6, (from.x + to.x) / 2, (a + b) / 2 - .23, (from.z + to.z) / 2, 2.19, .58, Math.hypot(width, b - a) + .08)
    tread.rotation.set(-Math.atan2(b - a, width), Math.atan2(to.x - from.x, to.z - from.z), 0, 'YXZ')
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
  for (const site of lanterns) landmark(scene, 'StoneLantern', site, .9)
  for (const site of waystones) landmark(scene, 'Jizo', site)
  const towers = [landmark(scene, 'Belfry', buildings.tower, 1.94), landmark(scene, 'Belfry', buildings.shrine)]
  const bells = towers.map(root => joint(root, 'GreatBell'))
  function eaveChime(site: Position, east: number, height: number, south: number, scale: number) {
    const root = landmark(scene, 'EdoChime', { x: site.x + east, y: site.y + height, z: site.z + south }, scale)
    return { root, strip: joint(root, 'Tanzaku') }
  }
  const chimes = [
    ...Array.from({ length: 5 }, (_, index) => eaveChime(buildings.post, (index - 2) * 1.39, 3.31, 3.76, .64)),
    ...[-2.7, -1.95, -1.2].map(east => eaveChime(buildings.glass, east, 3.045, 3.4, .52)),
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
  return { falls: valley(details, scene), chimeWind }
}

export function buildSkiff(scene: Parent) {
  return model('post_skiff', 'PostSkiff', scene)
}
