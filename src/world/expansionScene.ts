import * as THREE from 'three'
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js'
import { noiseGLSL } from '../render/pixelRenderer'
import { joint, model } from '../render/models'
import { seaBreeze } from './breeze'
import { anchor, arch as seaArch, sunbeams, camp, campLogs, harbors, sunflowerMeadow } from './islandLayout'
import { distance, terrainHeight, validateGrounding } from './islandTerrain'
import type { Point, Position } from './islandTerrain'
import { daylight } from './daylightMoods'
import * as archipelago from './archipelagoV2'
import { batch, beam, box, group, oval, part, pole, sheet, type XYZ } from './model'
import { plantInstances } from './propBuilders'

const arch = archipelago as Record<string, any>
type Site = Position & { yaw: number }
type Ledge = Site & { climbHeight: number; label: string }
const waysideSpouts: Site[] = arch.waysideSpouts ?? []
const hikerCamps: Site[] = arch.hikerCamps ?? []
const cliffLedges: Ledge[] = arch.cliffLedges ?? []

export { camp }
const beach = anchor(16, 58)
const clearings = [
  { site: camp, radius: 3 },
  { site: beach, radius: 2.8 },
  ...harbors.flatMap(({ rack, drift }) => [{ site: rack, radius: 2.7 }, { site: drift, radius: 2 }]),
]
export function clearForExpansion(point: Point) {
  return clearings.some(({ site, radius }) => Math.abs(site.x - point.x) < radius && distance(site, point) < radius)
}

// Bind the eight live wildlife positions once, without copying them every frame.
type Observation = 'gull' | 'calico' | 'capybara' | 'tit' | 'koi' | 'butterfly' | 'crab' | 'firefly'
const animals = new Map<string, Observation>([
  ['Seagull', 'gull'], ['CalicoCat', 'calico'], ['OnsenCapybara', 'capybara'], ['ShimaEnaga', 'tit'],
  ['KoiFish', 'koi'], ['CloudButterfly', 'butterfly'], ['HermitCrab', 'crab'], ['SeaFireflyCluster', 'firefly'],
])
function trackAnimals(scene: THREE.Scene) {
  const live: (Position & { id: Observation })[] = []
  for (const { name, position } of scene.children) {
    const id = animals.get(name)
    if (id) live.push({ id, get x() { return position.x }, get y() { return position.y }, get z() { return position.z } })
  }
  return live
}

// Work in view space after moving the centre, so steam stays soft from
// every camera angle, including when looking down from a glider.
export function billowingMist(name: string, count: number, color: number, opacity: number) {
  const geometry = new THREE.PlaneGeometry(2, 2)
  const age = new THREE.InstancedBufferAttribute(new Float32Array(count), 1).setUsage(THREE.DynamicDrawUsage)
  geometry.setAttribute('age', age)
  const material = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, uniforms: { tint: { value: new THREE.Color(color) }, opacity: { value: opacity } },
    vertexShader: `attribute float age; varying vec2 offset; varying float life, seed;
      void main() {
        offset = position.xy;
        life = age;
        seed = float(gl_InstanceID) * 7.13;
        vec4 center = modelViewMatrix * instanceMatrix[3];
        center.xy += offset * instanceMatrix[0][0] * vec2(1.16, .94);
        gl_Position = projectionMatrix * center;
      }`,
    fragmentShader: `uniform vec3 tint; uniform float opacity; varying vec2 offset; varying float life, seed;
      ${noiseGLSL}
      void main() {
        float lobes = wash(offset * 2.5 + vec2(seed, -1.6 * life));
        float edge = dot(offset, offset) + (lobes - .5) * .26;
        float feather = 1. - smoothstep(.01, .85, edge);
        float fade = smoothstep(0., .16, life) * (1. - smoothstep(.23, 1., life));
        gl_FragColor = vec4(tint, opacity * fade * feather * (.62 + .38 * lobes));
      }`,
  })
  const mesh = new THREE.InstancedMesh(geometry, material, count)
  mesh.name = name
  mesh.userData.noReflect = true
  mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage)
  const matrix = new THREE.Matrix4()
  function puff(i: number, x: number, y: number, z: number, radius: number, life: number) {
    age.setX(i, life)
    mesh.setMatrixAt(i, matrix.makeScale(radius, radius, radius).setPosition(x, y, z))
  }
  function commit() {
    mesh.instanceMatrix.needsUpdate = age.needsUpdate = true
  }
  return { mesh, puff, commit }
}

function curry(scene: THREE.Scene, site = camp) {
  const pot = model('expansion', 'CampfirePot', scene)
  pot.userData.noReflect = true
  pot.position.copy(site)
  const { mesh: steam, puff, commit } = billowingMist(site === camp ? 'CurrySteam' : 'SweetPotatoSteam', 12, 0xfff9df, .29)
  steam.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 2.5, 0), 3)
  pot.add(steam)
  return (seconds: number, focus: Point) => {
    pot.visible = distance(site, focus) < 85
    if (!pot.visible) return
    const air = seaBreeze(seconds)
    for (let i = 0; i < steam.count; i++) {
      const age = (i / steam.count + seconds * .36) % 1, phase = i * 2.4 + seconds * 2
      puff(i, .14 * Math.cos(phase) + 1.85 * age * age * air.x, .96 + 3.1 * age,
        .14 * Math.sin(phase) + 1.85 * age * age * air.z, .13 + age * .47, age)
    }
    commit()
  }
}

function cairn(parent: THREE.Group, x: number, z: number) {
  let bottom = -.05
  for (const [i, color] of [0x687773, 0xa5a893, 0x81918a, 0xc6b694].entries()) {
    const r = .35 - .064 * i, h = r * (.42 + i * .045)
    const stone = oval(parent, color, x + .036 * Math.sin(i * 4), bottom + h, z, r, h, r * .78)
    stone.rotation.set(.07 * i, 2.4 * i, .09 * Math.cos(i * 4))
    bottom += h * 1.88
  }
}

function hillside(scene: THREE.Scene) {
  const rocker: THREE.Object3D[] = [], ribbons: THREE.Object3D[] = []
  const cup = new THREE.LatheGeometry([[0, 0], [.11, 0], [.117, .122], [.098, .122], [.092, .019], [0, .019]]
    .map(([r, y]) => new THREE.Vector2(r, y)), 16)
  for (const site of waysideSpouts) {
    const root = group(scene, site.x, site.y, site.z)
    root.name = 'WaysideSpout'
    root.userData.noReflect = true
    root.rotation.y = site.yaw
    const basin = model('architecture', 'ShishiOdoshi', root)
    basin.position.x = .43
    basin.scale.setScalar(.77)
    rocker.push(joint(basin, 'ShishiOdoshiPivot'))
    // Rest the ladle across the rim, clear of the pivot's sweep.
    const ladle = group(basin)
    beam(ladle, 0xb97338, [.25, .668, .22], [1.34, .668, .09], .024)
    part(ladle, cup, 0xf1c17a, [.19, .647, .23], [1, 1, 1])
    batch(ladle, true)
    const z = site === waysideSpouts[0] ? -1 : .46
    plantInstances(root, 'MossRock', [new THREE.Matrix4().makeScale(.42, .42, .42).setPosition(-.78, -.1, z)], false)
  }
  for (const site of hikerCamps) {
    const root = group(scene, site.x, site.y, site.z)
    root.name = 'HikerCamp'
    root.userData.noReflect = true
    root.rotation.y = site.yaw
    const logs = group(root)
    for (const [x, z, h] of campLogs) {
      pole(logs, 0x82482c, x, h / 2 - .06, z, .361, h + .12, .89, 15)
      for (let j = 0; j < 9; j++) {
        const a = j * 2.4
        beam(logs, j % 2 ? 0xb57442 : 0x603b30, [x + .34 * Math.cos(a), -.025, z + .34 * Math.sin(a)],
          [x + .314 * Math.cos(a + .09), h - .04, z + .314 * Math.sin(a + .09)], .027)
      }
      for (let i = 0; i < 5; i++) pole(logs, i % 2 ? 0xcb8f54 : 0xe7b57a, x + i * .008, h + i * .004, z, .296 - i * .058, .008, 1, 16)
    }
    cairn(logs, -1.21, -.69)
    batch(logs, true)
    const bag = model('expansion', 'MapleFuroshiki', root)
    bag.scale.setScalar(.82)
    bag.position.set(.68, .746, .16)
    bag.rotation.y = -.44
  }
  for (const ledge of cliffLedges) for (const top of [false, true]) {
    const dx = Math.sin(ledge.yaw), dz = -Math.cos(ledge.yaw)
    const level = ledge.y + (top ? ledge.climbHeight : 0)
    // The upper shelf may be offset from the lower one. Search the uphill
    // transect for a flat landing at the authored rise, leaving the line free.
    let best = Infinity, base = ledge as Position
    for (let run = top ? 3 : 0; run <= (top ? 24 : 0); run += .5) for (const side of [-1.2, 1.2, -1.7, 1.7]) {
      const x = ledge.x + dx * run - dz * side, z = ledge.z + dz * run + dx * side
      const pad = validateGrounding(x, z, .54, .24)
      const cost = Math.abs(level - pad.baseY) + pad.drop * 2 + run * .012
      if (cost < best) { best = cost; base = { x, z, y: pad.baseY } }
    }
    const root = group(scene, base.x, base.y, base.z)
    root.name = top ? 'CliffTopCairn' : 'CliffFootCairn'
    root.userData.noReflect = true
    root.userData.ledge = ledge.label
    root.rotation.y = -ledge.yaw
    const marker = group(root)
    cairn(marker, -.19, .04)
    pole(marker, 0x834833, .23, .45, -.04, .083, 1.37, .85, 12)
    pole(marker, 0xe6bc7e, .23, 1.135, -.04, .064, .011)
    for (let j = 0; j < 5; j++) pole(marker, 0xe7b76b, .23, .72 + .038 * j, -.04, .092, .034)
    pole(marker, 0xeb391c, .23, .98, -.04, .084, .136)
    batch(marker, true)
    const knot = group(root, .29, 1, -.04)
    knot.name = 'TrailRibbon'
    for (const side of [-1, 1]) {
      const cloth = sheet(knot, side > 0 ? 0xff4025 : 0xb42319,
        [[0, .052, 0], [0, -.058, 0], [.29, -.11, .08], [.28, .031, .08], [.59, -.22, -.04], [.51, -.096, -.04]],
        [0, 1, 2, 0, 2, 3, 3, 2, 4, 3, 4, 5])
      cloth.rotation.z = side > 0 ? .14 : -.66
      cloth.rotation.y = side * .19
    }
    ribbons.push(knot)
  }
  return (seconds: number) => {
    const wind = seaBreeze(seconds)
    ribbons.forEach((knot, i) => {
      knot.rotation.y = wind.z * .61 + .21 * Math.sin(seconds * 4.5 + i)
      knot.rotation.z = -.31 + .36 * wind.gust + .11 * Math.sin(seconds * 5 + i)
    })
    rocker.forEach((pivot, i) => {
      const t = (seconds + i * 1.7) % 5.6
      pivot.rotation.z = .73 * (THREE.MathUtils.smoothstep(t, 3.4, 4.55) - THREE.MathUtils.smoothstep(t, 4.72, 5.02))
    })
  }
}

function landings(scene: THREE.Scene) {
  const tidePools: Point[] = []
  for (const { rack, drift, direction } of harbors) {
    // The rack includes two woven creels, a stack of barrels and a folded
    // indigo towel. Face the hanging fish towards the approaching skiff.
    const fish = model('wildlife', 'HarborDryRack', scene)
    fish.userData.noReflect = true
    fish.position.copy(rack)
    fish.rotation.y = rack.yaw
    fish.scale.setScalar(rack.scale)
    fish.traverse(child => { if (child instanceof THREE.Mesh) child.layers.enable(1) })
    const log = group(scene, drift.x, drift.y, drift.z)
    log.name = 'MooringDriftwood'
    log.rotation.y = direction * .29
    const forks: XYZ[] = [[-1.17, .13, -.2], [-.32, .092, -.01], [.58, .17, .05], [1.32, .098, .23]]
    for (let i = 1; i < forks.length; i++) beam(log, i % 2 ? 0xbc936a : 0x9c7354, forks[i - 1], forks[i], .169 - .023 * i)
    beam(log, 0xc89a68, forks[1], [-.77, .27, .47], .076)
    beam(log, 0x966746, forks[2], [.94, .39, -.05], .061)
    pole(log, 0x765139, .25, .26, -.2, .106, 1.14, .88, 12)
    for (let i = 0; i < 5; i++) pole(log, 0xe4b177, .25, .52 + i * .043, -.2, .121, .04)
    beam(log, 0xd49e60, [.25, .6, -.1], [-.32, .21, .07], .03)
    batch(log, true)
    const shore = group(scene)
    shore.name = 'ShellBeach'
    for (let i = 0; i < 9; i++) {
      const x = drift.x + 1.58 * Math.cos(i * 2.4), z = drift.z + direction * (.82 + .52 * Math.sin(i * 4.1))
      const y = terrainHeight(x, z)
      if (y < .05) continue
      const shell = group(shore, x, y + .017, z)
      shell.rotation.y = i * 2.39
      shell.scale.setScalar(.72 + .38 * Math.sin(i * 1.8))
      for (let rib = -3; rib <= 3; rib++) {
        const a = rib * .28
        oval(shell, rib % 2 ? 0xffedc2 : 0xf99d70, .103 * Math.sin(a), .028, .103 * Math.cos(a),
          .031, .046 - .004 * Math.abs(rib), .125).rotation.y = a
      }
    }
    batch(shore)
    tidePools.push({ x: drift.x + .41, z: drift.z + direction * .93 })
  }
  return tidePools
}

const cedar = 0x8e5034, honey = 0xe3a663, vermilion = 0xb73928, jade = 0x32767a, brass = 0xe3b657
function setPiece(scene: THREE.Object3D, name: string, p: Position) {
  const root = group(scene, p.x, p.y, p.z)
  root.name = name
  root.userData.noReflect = true
  return root
}

function lighthouseWalk(scene: THREE.Scene) {
  const { reefStairs, islandStops, gullPerch } = archipelago
  const root = group(scene)
  root.name = 'KeeperStairway'
  // Densely spaced boards follow the same continuous grade as the soles.
  // Cross braces bite into the inner wall, with feet on the cut rock shelf.
  const at = (p: typeof reefStairs[number], r: number, dy: number): XYZ =>
    [p.x + r * p.nx, p.y + dy, p.z + r * p.nz]
  for (const [i, p] of reefStairs.entries()) {
    const board = group(root, p.x, p.y, p.z)
    board.rotation.y = Math.atan2(-p.nz, p.nx)
    const plank = box(board, [0xb6764a, 0xc98d58, 0xd9a264, 0xb98051][i % 4], 0, -.074, 0, 2.7, .148, .46)
    plank.rotation.x = -Math.atan2(34.36, 23 * 2.58)
    if (i % 5) continue
    const base = at(p, 1.24, 0)
    const rock = terrainHeight(base[0], base[2]), cantilever = p.y - rock > 3
    const bottom = cantilever ? p.y - .23 : Math.min(p.y - .45, rock - .18)
    beam(root, cedar, [base[0], bottom, base[2]], at(p, 1.24, .97), .092)
    pole(root, honey, base[0], p.y + .99, base[2], .115, .08)
    beam(root, cedar, at(p, -1.75, -.19), at(p, 1.32, -.19), .115)
    if (cantilever) {
      // nx/nz point out to sea. Slide the 45° knee inward on its crossbeam
      // until its buried end has at least a timber width of solid cover.
      let seat = 1.14
      while (seat > 0) {
        const foot = at(p, seat - 1.64, -1.84)
        if (terrainHeight(foot[0], foot[2]) >= foot[1] + .3) break
        seat = Math.max(0, seat - .1)
      }
      beam(root, cedar, at(p, seat, -.2), at(p, seat - 1.64, -1.84), .15, true)
    } else beam(root, cedar, at(p, -1.64, -1.6), at(p, 1.14, -.2), .094)
    if (i === 0) continue
    const prev = reefStairs[i - 5]
    for (const y of [.46, .91]) beam(root, y > .5 ? honey : cedar, at(prev, 1.24, y), at(p, 1.24, y), .064)
    for (const side of [-1, 1]) beam(root, cedar, at(prev, side, -.16), at(p, side, -.16), .084)
  }
  for (const side of [-1, 1]) {
    const end = side < 0 ? reefStairs[0] : reefStairs[reefStairs.length - 1]
    for (let i = 1; i <= 4; i++) {
      const plank = box(root, honey, end.x - side * end.nz * i * .35, end.y - .08,
        end.z + side * end.nx * i * .35, 2.7, .16, .37)
      plank.rotation.y = Math.atan2(-end.nz, end.nx)
    }
  }
  batch(root, true)
  const scope = setPiece(scene, 'BronzeTelescope', islandStops.scope)
  for (let i = 0; i < 3; i++) {
    const a = i * Math.PI * 2 / 3
    beam(scope, cedar, [Math.cos(a) * .48, -.06, Math.sin(a) * .48], [0, 1.32, 0], .057)
  }
  pole(scope, brass, 0, 1.28, 0, .17, .21)
  const barrel = group(scope, 0, 1.5, 0)
  barrel.rotation.z = .16
  for (const [x, r, length, color] of [[-.42, .081, .48, brass], [0, .126, .5, 0x416b62],
    [.44, .173, .53, 0xb47b35], [.72, .21, .1, brass], [.777, .164, .018, 0x56bdcb]])
    pole(barrel, color, x, 0, 0, r, length, 1, 16).rotation.z = Math.PI / 2
  batch(scope, true)
  const bottle = model('expansion', 'DriftBottle', scene)
  bottle.position.copy(islandStops.bottle)
  bottle.userData.noReflect = true
  const post = setPiece(scene, 'GullPerch', gullPerch)
  pole(post, cedar, 0, .84, 0, .135, 2.06, .86)
  beam(post, honey, [-.68, 1.8, 0], [.68, 1.8, 0], .115)
  for (let i = 0; i < 4; i++) pole(post, 0xefd891, 0, 1.46 + i * .056, 0, .154, .048)
  batch(post, true)
  const gull = model('wildlife', 'Seagull', post)
  gull.scale.setScalar(.8)
  gull.updateWorldMatrix(true, true)
  gull.position.y = gullPerch.y + 1.91 - new THREE.Box3().setFromObject(gull).min.y
  gull.rotation.y = .85
}

function windmillTower(scene: THREE.Scene) {
  const tower = setPiece(scene, 'WindmillTower', archipelago.windmill)
  tower.userData.noReflect = false
  tower.rotation.y = -Math.PI / 2
  const sill = archipelago.windmillStep
  part(tower, new RoundedBoxGeometry(sill.width, .22, sill.depth, 2, .045), 0x8c9e98,
    [0, sill.rise - .11, sill.offset], [1, 1, 1])
  pole(tower, 0xf9edcf, 0, 4.21, 0, 2.29, 8.62, .75, 40)
  pole(tower, 0x87948c, 0, .34, 0, 2.32, .81, .98, 32)
  for (const h of [.82, 4, 8.3]) pole(tower, h === 4 ? honey : cedar, 0, h, 0, 2.4 - h * .066, .17, .99, 32)
  for (let i = 0; i < 8; i++) {
    const wall = group(tower)
    wall.rotation.y = i * Math.PI / 4
    const h = i === 0 ? 1.24 : i % 2 ? 5.48 : 2.75
    const r = 2.29 - h * .066
    box(wall, cedar, 0, h, r, .85, i ? 1.36 : 2.5, .32)
    box(wall, i ? 0x396575 : jade, 0, h, r + .17, .68, i ? 1.19 : 2.28, .05)
    for (const s of [-1, 1]) box(wall, jade, s * .54, h, r + .08, .19, 1.22, .1)
    box(wall, honey, 0, h, r + .21, .06, 1.19, .04)
    box(wall, honey, 0, h, r + .21, .68, .06, .04)
    box(wall, cedar, 0, h + .74, r + .13, 1.26, .12, .43)
  }
  for (let i = 0; i < 8; i++)
    pole(tower, i % 2 ? 0xb13928 : 0xd75332, 0, 8.66 + i * .36, 0, 2.58 - i * .315, .39, (8 - i) / (9 - i), 32)
  pole(tower, brass, 0, 11.43, 0, .15, .49, .3)
  beam(tower, cedar, [0, 7.3, 1.56], [0, 7.3, 2.82], .25)
  batch(tower, true)
  const wings = group(tower, 0, 7.3, 2.8)
  wings.name = 'WindmillSails'
  for (let i = 0; i < 4; i++) {
    const blade = group(wings)
    blade.rotation.z = i * Math.PI / 2
    box(blade, cedar, 0, 2.85, 0, .18, 5.7, .17)
    sheet(blade, 0xffedbf, [[.05, 1.21, 0], [.05, 5.56, 0], [1.46, 5.56, .28], [.68, 1.21, .1]], [0, 1, 2, 0, 2, 3])
    beam(blade, honey, [.68, 1.21, .1], [1.46, 5.56, .28], .052)
    for (let j = 0; j <= 8; j++) {
      const h = 1.21 + j * .544
      beam(blade, j === 7 ? vermilion : cedar, [0, h, .035], [.7 + j * .098, h, .13 + j * .022], j === 7 ? .104 : .037)
    }
  }
  oval(wings, brass, 0, 0, .17, .48, .48, .33)
  batch(wings, true)
  const sign = setPiece(scene, 'WindLetter', archipelago.islandStops.windsock)
  pole(sign, cedar, 0, 1.44, 0, .089, 3.08)
  for (let i = 0; i < 3; i++) box(sign, i % 2 ? honey : 0xd29251, 0, 1.06 + i * .23, 0, 1.6, .217, .14)
  for (let j = 0; j < 2; j++) beam(sign, jade, [-.59, 1.25, .084], [-.23, 1.25 + (j ? .23 : -.23), .084], .047)
  box(sign, jade, 0, 1.25, .08, 1.13, .094, .04)
  batch(sign, true)
  const streamer = group(sign, 0, 2.8)
  for (let i = 0; i < 5; i++) pole(streamer, i % 2 ? 0xffeab3 : vermilion, .17 + i * .34, 0, 0, .23 - i * .03, .35, .86).rotation.z = -Math.PI / 2
  batch(streamer)
  const mat = setPiece(scene, 'SandSketchMat', archipelago.sketchMat)
  mat.rotation.y = -.18
  box(mat, 0xe5bf79, 0, .01, 0, 1.36, .031, 1.13)
  for (const side of [-1, 1]) {
    for (let j = 0; j < 3; j++)
      box(mat, j === 1 ? 0xfff1c4 : jade, side * (.57 + j * .034), .028, 0, .031, .008, 1.13)
    box(mat, 0xfff1cc, 0, .048, side * .222, .62, .045, .44)
  }
  // Open sketchbook with a tiny view of the bay, four paint pans and a brush.
  box(mat, 0x5baeb6, -.13, .073, .21, .19, .01, .38)
  for (let j = 0; j < 3; j++) oval(mat, 0x638357, .02, .08, .11 + .09 * j, .093 + .052 * j, .009, .069)
  for (const [j, colour] of [vermilion, brass, jade, 0x529ec8].entries())
    pole(mat, colour, .44, .045, .18 - j * .12, .049, .04)
  beam(mat, cedar, [-.35, .055, -.26], [-.54, .055, .17], .018)
  batch(mat, true)
  const organ = group(scene)
  organ.name = 'TideOrgan'
  archipelago.organPipes.forEach((p, i) => {
    const h = 1 + i * .31
    pole(organ, [0x758b8a, 0x899d91, 0x627f87, 0x9ba598, 0x8b9184][i], p.x, p.y + h / 2 - .06, p.z, .39, h + .12, .87, 9)
    pole(organ, brass, p.x, p.y + h - .12, p.z, .36, .07, 1, 9)
    pole(organ, 0x294c56, p.x, p.y + h + .009, p.z, .21, .022)
    oval(organ, 0x234452, p.x + .335, p.y + h - .39, p.z, .044, .14, .11)
  })
  batch(organ, true)
  return (seconds: number) => {
    const wind = seaBreeze(seconds)
    wings.rotation.z = -.76 * wind.travel
    streamer.rotation.set(0, -Math.atan2(wind.z, wind.x), -.62 + .5 * wind.gust + .082 * Math.sin(seconds * 5))
  }
}

function pavilions(scene: THREE.Scene) {
  const { islandStops: stops, watchHut, pavilionPosts } = archipelago
  const bells: THREE.Object3D[] = []
  for (const { site, half, depth } of pavilionPosts) {
    const gallery = site === stops.chimes, bath = site === stops.bath
    const root = setPiece(scene, gallery ? 'GlassChimeGallery' : bath ? 'CoastalFootbath' : 'KeeperWatchHut', site)
    const wood = gallery ? vermilion : cedar
    const roof = gallery ? 0x385969 : bath ? 0x507775 : 0xbd5735
    for (const s of [-1, 1]) {
      for (const t of [-1, 1]) {
        pole(root, 0x718583, half * s, .12, depth * t, .24, .35, .88, 8)
        box(root, wood, half * s, 1.68, depth * t, .26, 3.14, .26)
        box(root, honey, half * s, 2.89, depth * t, .38, .18, .38)
        beam(root, wood, [half * s, 2.32, depth * t], [(half - .79) * s, 3.1, depth * t], .089, true)
      }
      box(root, wood, 0, 3.12, depth * s, 2 * half + .91, .19, .24)
      box(root, wood, half * s, 3.22, 0, .22, .19, 2 * depth + 1)
      const reach = depth + .63
      for (let i = 0; i < 7; i++) {
        const z = (i + .5) / 7
        box(root, i % 2 ? roof : roof + 0x080605, 0, 4.18 - z * .98, s * z * reach,
          2 * half + 1.31, .15, Math.hypot(reach, .98) / 7 + .055).rotation.x = s * Math.atan(.98 / reach)
      }
      box(root, honey, 0, 3.11, s * reach, half * 2 + 1.36, .12, .17)
      for (let i = -2; i <= 2; i++)
        beam(root, cedar, [i * half / 2, 4.02, 0], [i * half / 2, 3.06, s * reach], .075)
    }
    box(root, roof, 0, 4.18, 0, half * 2 + 1.65, .24, .28)
    if (site === watchHut) {
      box(root, honey, 0, .96, -1.2, 3.54, .16, .66)
      for (const side of [-1, 1]) box(root, cedar, 1.38 * side, .44, -1.2, .13, .98, .52)
      box(root, 0xf4dfb3, -.7, 1.06, -1.2, 1, .033, .53).rotation.y = .12
      for (let i = 0; i < 4; i++) box(root, i % 2 ? jade : vermilion, .9, 1.08 + i * .087, -1.2, .44, .081, .34)
    }
    if (bath) {
      box(root, 0x62bbbd, 0, .026, 0, 3.87, .06, 1.64)
      for (const side of [-1, 1]) {
        for (let j = 0; j < 9; j++) box(root, j % 2 ? 0x7b9691 : 0x909f92, (j - 4) * .44, .14, side * .93, .427, .36, .26)
        box(root, honey, 0, .42, side * 1.26, 3.7, .15, .51)
        for (const x of [-1.52, 1.52]) box(root, cedar, x, .17, side * 1.26, .17, .47, .36)
      }
      for (let j = 0; j < 6; j++) box(root, 0xbee7cc, Math.sin(7 * j), .061, .61 * Math.cos(9 * j), .2 + j * .09, .009, .028)
    }
    batch(root, true)
    if (gallery) for (const [i, color] of [0x50bcf6, 0x62ded4, 0xb3e6b4, 0xffcf78, 0xff9146].entries()) {
      const bell = model('landmarks', 'EdoChime', root)
      bell.userData.noReflect = true
      bell.position.set((i - 2) * 1.52, 3.09, -depth)
      bell.scale.setScalar(.83 - i * .048)
      bell.traverse(o => {
        if (o instanceof THREE.Mesh && o.material instanceof THREE.MeshStandardMaterial && o.material.transparent) {
          o.material = o.material.clone()
          o.material.color.setHex(color)
        }
      })
      bells.push(bell)
    }
  }
  const mist = billowingMist('FootbathMist', 21, 0xfff8e8, .24)
  mist.mesh.position.copy(stops.bath)
  mist.mesh.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 1.4, 0), 4)
  scene.add(mist.mesh)
  let rung = -Infinity
  return {
    ringGallery(seconds: number) { rung = seconds },
    update(seconds: number, focus: Point) {
      const air = seaBreeze(seconds)
      bells.forEach((bell, i) => {
        const age = seconds - rung - i * .23
        const pulse = age >= 0 && age < 4 ? .62 * Math.exp(-1.26 * age) * Math.sin(12 * age) : 0
        bell.rotation.z = pulse + air.x * (.2 + .13 * Math.sin(seconds * 2.3 + i))
        bell.rotation.x = -air.z * .2
        joint(bell, 'Tanzaku').rotation.z = pulse * .6 + air.x * Math.sin(4 * seconds + i) * .62
      })
      mist.mesh.visible = distance(focus, stops.bath) < 75
      if (!mist.mesh.visible) return
      for (let i = 0; i < mist.mesh.count; i++) {
        const a = (i / mist.mesh.count + seconds * .28) % 1
        mist.puff(i, 1.5 * Math.sin(i * 5) + a * air.x, .095 + a * 1.9, .54 * Math.cos(i * 2.4) + a * air.z, .28 + a * .6, a)
      }
      mist.commit()
    },
  }
}

function seasonalStops(scene: THREE.Scene) {
  const { islandStops: stops, fishingPlatform: platform } = archipelago
  const ema = setPiece(scene, 'SummerEmaRack', stops.ema)
  for (const side of [-1, 1]) {
    box(ema, cedar, 1.8 * side, 1.17, 0, .19, 2.5, .19)
    box(ema, vermilion, 0, 2.42, .23 * side, 4.22, .13, .58).rotation.x = .4 * side
  }
  for (let j = 0; j < 3; j++) {
    const y = 2.16 - j * .55
    box(ema, honey, 0, y, 0, 3.61, .09, .1)
    for (let i = -4; i <= 4; i++) {
      const tag = group(ema, i * .38, y, .12)
      tag.rotation.z = .105 * Math.sin(i * 17 + j * 3)
      for (const s of [-1, 1]) beam(tag, vermilion, [s * .079, .02, -.1], [0, -.22, 0], .018)
      box(tag, (i + j) % 2 ? 0xe0a162 : 0xffce82, 0, -.33, 0, .34, .257, .047)
      box(tag, vermilion, 0, -.31, .026, .18, .028, .01).rotation.z = .31
      box(tag, cedar, .02, -.385, .026, .093, .017, .01)
    }
  }
  batch(ema, true)
  for (const p of archipelago.prayerLamps) {
    const lamp = model('landmarks', 'StoneLantern', scene)
    lamp.position.copy(p)
    lamp.position.y -= .02
    lamp.scale.setScalar(.65)
    lamp.userData.noReflect = true
  }
  const picnic = setPiece(scene, 'SweetPotatoCamp', stops.potato)
  for (const s of [-1, 1]) {
    pole(picnic, cedar, s * 1.65, .205, .35, .4, .53, .91, 13)
    pole(picnic, honey, s * 1.65, .472, .35, .345, .032)
    for (let i = 0; i < 3; i++) oval(picnic, i % 2 ? 0x91384a : 0x853b37, s * .66, .165, i * .24 - .28, .13, .12, .215).rotation.y = .4 * i
  }
  box(picnic, 0xe6c891, 0, .011, -1.7, 3.94, .036, 1.29)
  for (let j = -5; j <= 5; j++) box(picnic, j % 2 ? 0x9b4232 : jade, j * .35, .035, -1.7, .065, .01, 1.24)
  for (let i = 0; i < 8; i++) pole(picnic, i % 2 ? honey : cedar, -.75, .064 + .055 * i, -1.7, .26 + .017 * i, .061, 1.08, 16)
  batch(picnic, true)
  const bag = model('expansion', 'MapleFuroshiki', picnic)
  bag.position.set(-1.54, .05, -1.72)
  const pier = setPiece(scene, 'DeepSeaFishingPlatform', platform)
  pier.userData.noReflect = false
  for (let i = 0; i < 60; i++) box(pier, i % 3 ? 0xbd8150 : 0xd09762, (i - 29.5) * .3, -.094, 0, .299, .188, 3.6)
  for (const side of [-1, 1]) {
    const z = side * 1.65
    for (let x = -9; x <= 9; x += 3) {
      const bottom = Math.min(-.36, terrainHeight(platform.x + x, platform.z + z) - platform.y - .25)
      pole(pier, cedar, x, (bottom + .9) / 2, z, .14, .9 - bottom, .9)
      pole(pier, honey, x, .86, z, .147, .085)
    }
    box(pier, cedar, 0, .76, z, 18.1, .12, .11)
    box(pier, cedar, 0, -.29, z, 18.1, .28, .19)
  }
  for (let i = 0; i < 10; i++) pole(pier, i % 2 ? honey : cedar, 6.39, .036 + .065 * i, 1, .25 + .13 * Math.sin(.36 * i), .068, 1.01, 14)
  pole(pier, jade, 7.23, .24, 1, .26, .48, 1.19, 16)
  pole(pier, 0x92dbd2, 7.23, .482, 1, .267, .012)
  batch(pier, true)
  return curry(scene, stops.potato)
}

export function placeExpansion(scene: THREE.Scene) {
  lighthouseWalk(scene)
  const turnMill = windmillTower(scene)
  const booths = pavilions(scene)
  const autumnSteam = seasonalStops(scene)
  const updatePot = curry(scene)
  const updateHillside = hillside(scene)
  const halo = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    uniforms: { glow: daylight.uniforms.cloudButterflyGlow, tint: daylight.uniforms.fireflyTint },
    vertexShader: `varying vec2 offset;
      void main(){
        offset=uv*2.-1.;
        vec4 center=modelViewMatrix*vec4(0.,0.,0.,1.);
        center.xy+=position.xy;
        gl_Position=projectionMatrix*center;
      }`,
    fragmentShader: `varying vec2 offset; uniform vec3 tint; uniform float glow;
      void main(){
        float strength=max(0.,1.-dot(offset,offset));
        gl_FragColor=vec4(tint,.6*glow*strength*strength*strength);
      }`,
  })
  const wingLight = new THREE.PlaneGeometry(1.65, 1.65)
  const butterflies = [sunflowerMeadow, ...sunbeams].map(site => {
    const root = model('expansion', 'CloudButterfly', scene)
    root.userData.noReflect = true
    root.position.copy(site)
    const light = new THREE.Mesh(wingLight, halo)
    light.userData.noReflect = true
    root.add(light)
    return { root, site, left: joint(root, 'ButterflyWingL'), right: joint(root, 'ButterflyWingR') }
  })
  const shells = [-1.45, 0, 1.7].map((dx, i) => ({ x: beach.x + dx, z: beach.z - i * .38 }))
  const crabs = [...shells, ...landings(scene)].map(({ x, z }) => {
    const root = model('expansion', 'HermitCrab', scene)
    root.userData.noReflect = true
    root.position.copy(anchor(x, z))
    return { root, x, z }
  })
  const lights = model('expansion', 'SeaFireflyCluster', scene)
  lights.userData.noReflect = true
  lights.position.set(seaArch.x, .26, seaArch.z)
  const glow = joint(lights, 'SeaFireflyCluster_PigmentGlow') as THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>
  const original = glow.material
  const emission = new THREE.Color()
  glow.material = new THREE.ShaderMaterial({
    name: original.name, vertexColors: original.vertexColors, side: original.side, defines: original.defines,
    vertexShader: original.vertexShader, fragmentShader: original.fragmentShader,
    uniforms: { ...original.uniforms, emissive: { value: emission } },
  })
  function update(seconds: number, focus: Point) {
    updatePot(seconds, focus)
    turnMill(seconds)
    booths.update(seconds, focus)
    autumnSteam(seconds, focus)
    updateHillside(seconds)
    halo.visible = daylight.state.cloudButterflyGlow > 0
    butterflies.forEach(({ root, site, left, right }, i) => {
      const phase = seconds * (.86 + i * .04) + i * 1.82
      const x = site.x + 1.08 * Math.sin(phase), z = site.z + .65 * Math.sin(2 * phase)
      root.position.set(x, Math.max(site.y, terrainHeight(x, z)) + 1.52 + .34 * Math.sin(phase * 3), z)
      root.rotation.y = Math.atan2(1.08 * Math.cos(phase), 1.3 * Math.cos(2 * phase))
      left.rotation.z = -.25 - .72 * Math.sin(phase * 19)
      right.rotation.z = -left.rotation.z
      root.visible = distance(site, focus) < 41
    })
    crabs.forEach(({ root, x, z }, i) => {
      const phase = seconds * 1.67 + i * 2.1
      const east = x + .62 * Math.sin(phase), south = z + .08 * Math.cos(phase)
      root.position.set(east, terrainHeight(east, south) + .016 * Math.abs(Math.sin(phase * 6)), south)
      root.rotation.set(.09 * (i % 3), -.48 + i * .32, -.12 * (i % 3) + .044 * Math.sin(phase * 6))
      root.visible = distance(root.position, focus) < 35
    })
    const pulse = .5 + .5 * Math.sin(seconds * 2.48)
    lights.visible = distance(seaArch, focus) < 60
    lights.position.y = .28 + .054 * Math.sin(seconds * 1.46)
    lights.scale.set(2.46 + .23 * pulse, 1.58 + .24 * pulse, 2.3)
    emission.setRGB(.16, .62, .92).lerp(daylight.state.fireflyTint, daylight.state.fireflyGlow)
      .multiplyScalar((.22 + pulse * .79) * (1 + daylight.state.fireflyGlow * 2.2))
  }
  return { liveSightings: trackAnimals(scene), update, ringGallery: booths.ringGallery }
}
