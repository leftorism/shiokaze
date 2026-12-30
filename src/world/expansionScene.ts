import * as THREE from 'three'
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js'
import { gouache, noiseGLSL } from '../render/pixelRenderer'
import { anglingWaterAt } from '../game/anglingAndGyotaku'
import { sampleSeaCurrent, type WildlifeId, type PhotoCommissionId } from '../game/v26Contracts'
import { islandSessions } from '../game/activities'
import type { JourneyHooks } from '../game/expedition'
import { joint, model } from '../render/models'
import { seaBreeze } from './breeze'
import { anchor, arch as seaArch, sunbeams, camp, campLogs, harbors, sunflowerMeadow } from './islandLayout'
import { distance, terrainHeight, validateGrounding } from './islandTerrain'
import type { Point, Position } from './islandTerrain'
import { daylight } from './daylightMoods'
import * as archipelago from './archipelagoV2'
import { meshHeight, rootHeight } from './landscape'
import { batch, beam, box, group, oval, part, pole, rock, seeded, sheet, type XYZ } from './model'
import { plantInstances, sanctuaryAt, silverFall } from './propBuilders'
import { CHIME_BOOST_CONFIG, SKY_ISLANDS_V3, SKY_KOI_ORBITS, sampleSkyKoiPose, SPRING_TUTORIAL_BEATS } from '../game/v30Contracts'

const arch = archipelago as Record<string, any>
type Site = Position & { yaw: number }
type Ledge = Site & { climbHeight: number; label: string }
const waysideSpouts: Site[] = arch.waysideSpouts ?? []
const hikerCamps: Site[] = arch.hikerCamps ?? []
const cliffLedges: Ledge[] = arch.cliffLedges ?? []

export { camp }

export type WildlifePlayer = Point & {
  y?: number; mode?: string; speed?: number; vx?: number; vz?: number; seated?: boolean; song?: number
}

// Physics keeps the last glide airspeed while walking. Use current ground
// velocity on foot and accept speed-only snapshots from standalone previews.
export function wildlifeSpeed(player: WildlifePlayer) {
  return player.mode === 'walk' && player.vx !== undefined && player.vz !== undefined
    ? Math.hypot(player.vx, player.vz) : Math.abs(player.speed ?? 0)
}
// A low cedar branch beside the seat. Both ends of the hopping run
// share the same height, keeping the tiny feet on the bark at rest.
export function cedarPerch(scene: THREE.Object3D) {
  const b = archipelago.benches[4]
  const site = { x: b.x + 2.47, y: b.y + .96, z: b.z - 1.04 }
  const branch = setPiece(scene, 'EnagaPerch', site)
  const foot = terrainHeight(site.x + .28, site.z) - site.y
  beam(branch, 0x72482b, [.28, foot - .21, 0], [.12, .066, 0], .109)
  beam(branch, 0x895439, [-1.49, -.052, 0], [.41, -.052, 0], .052)
  beam(branch, 0x895439, [.19, -.51, 0], [-.49, -.08, 0], .044)
  for (let i = 0; i < 6; i++) {
    const a = i * 2.4
    rock(branch, i % 2 ? 0x638234 : 0x82984c, .29 + .12 * Math.cos(a), .09, .14 * Math.sin(a), .146, .054, .092)
      .rotation.y = a
  }
  batch(branch)
  return site
}

const beach = anchor(1167, -431)
const clearings = [
  { site: camp, radius: 3 },
  { site: beach, radius: 2.8 },
  ...harbors.flatMap(({ rack, drift }) => [{ site: rack, radius: 2.7 }, { site: drift, radius: 2 }]),
]
export function clearForExpansion(point: Point) {
  return clearings.some(({ site, radius }) => Math.abs(site.x - point.x) < radius && distance(site, point) < radius)
}

type Sighting = Position & { readonly id: WildlifeId; readonly visible: boolean }
const animals = new Map<string, WildlifeId>([
  ['OrigamiGuideBird','origami'], ['SkyKoiSpirit','sky_koi'], ['SnowMonkey','monkey'],
  ['Seagull', 'gull'], ['CalicoCat', 'calico'], ['OnsenCapybara', 'capybara'], ['ShimaEnaga', 'tit'],
  ['KoiFish', 'koi'], ['CloudButterfly', 'butterfly'], ['HermitCrab', 'crab'], ['SeaFireflyCluster', 'firefly'],
])

function sighting(scene: THREE.Scene, root: THREE.Object3D, id: WildlifeId,
  available?: () => boolean, instance?: Position): Sighting {
  const world = new THREE.Vector3()
  const point = () => instance ?? (root.parent === scene ? root.position : root.getWorldPosition(world))
  return {
    id, get x() { return point().x }, get y() { return point().y }, get z() { return point().z },
    get visible() {
      if (id === 'firefly' && daylight.state.fireflyGlow <= .18) return false
      for (let node: THREE.Object3D | null = root; node; node = node.parent) {
        if (!node.visible) return false
        if (node === scene) return available?.() ?? true
      }
      return false // detached from the live scene
    },
  }
}

function trackAnimals(scene: THREE.Scene, crabs: { root: THREE.Object3D; buried: number }[]) {
  const live: Sighting[] = []
  scene.traverse(root => {
    const id = animals.get(root.name)
    if (!id) return
    const crab = id === 'crab' ? crabs.find(c => c.root === root) : undefined
    live.push(sighting(scene, root, id, crab && (() => crab.buried < .45)))
  })
  return live
}

// Work in view space after moving the centre, so steam stays soft from
// every camera angle, including when looking down from a glider.
export function billowingMist(name: string, count: number, color: number, opacity: number, baseColor=color) {
  const geometry = new THREE.PlaneGeometry(2, 2)
  const age = new THREE.InstancedBufferAttribute(new Float32Array(count), 1).setUsage(THREE.DynamicDrawUsage)
  geometry.setAttribute('age', age)
  const material = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, uniforms: { tint: { value: new THREE.Color(color) },
      lowMist:{value:new THREE.Color(baseColor)},opacity: { value: opacity } },
    vertexShader: `attribute float age; varying vec2 offset; varying float life, seed;
      void main() {
        offset = position.xy;
        life = age;
        seed = float(gl_InstanceID) * 7.13;
        vec4 center = modelViewMatrix * instanceMatrix[3];
        center.xy += offset * instanceMatrix[0][0] * vec2(1.16, .94);
        gl_Position = projectionMatrix * center;
      }`,
    fragmentShader: `uniform vec3 tint, lowMist; uniform float opacity; varying vec2 offset; varying float life, seed;
      ${noiseGLSL}
      void main() {
        float lobes = wash(offset * 2.5 + vec2(seed, -1.6 * life));
        float edge = dot(offset, offset) + (lobes - .5) * .26;
        float feather = 1. - smoothstep(.01, .85, edge);
        float fade = smoothstep(0., .16, life) * (1. - smoothstep(.23, 1., life));
        vec3 vapor=mix(lowMist,tint,smoothstep(.05,.74,life+.26*lobes+.08*offset.y));
        gl_FragColor = vec4(vapor, opacity * fade * feather * (.62 + .38 * lobes));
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

// Trace a contour independently on each side of the ascent. A single
// vertical projection would hang in midair on folded and split faces.
function dressCliff(scene: THREE.Scene, ledge: Ledge, index: number) {
  const root = setPiece(scene, 'CliffStrata', ledge)
  root.rotation.y = -ledge.yaw
  root.userData.ledge = ledge.label
  const rng = seeded(1483 + index)
  const dx = Math.sin(ledge.yaw), dz = -Math.cos(ledge.yaw)
  const height = (side: number, run: number) =>
    terrainHeight(ledge.x + dx * run - dz * side, ledge.z + dz * run + dx * side) - ledge.y
  function contour(side: number, y: number) {
    let low = 0
    for (let high = .25; high <= 19; high += .25) {
      if (height(side, high) < y) { low = high; continue }
      if (height(side, low) > y || height(side, high) - height(side, low) < .18) return
      for (let i = 0; i < 7; i++) {
        const mid = (high + low) / 2
        if (height(side, mid) < y) low = mid
        else high = mid
      }
      const run = (high + low) / 2
      // A fold can end the transect below the requested shelf. Verify the
      // actual triangle and the backing behind BOTH shoulders of the slab.
      if (Math.abs(height(side, run) - y) >= .10 || height(side, run + .32) < y + .12 ||
          Math.min(height(side - .45, run + .86), height(side + .45, run + .86)) < y + .45) return
      return run
    }
  }
  for (const sign of [-1, 1]) {
    for (let y = .53 + rng() * .41; y < ledge.climbHeight - .38; y += .62 + rng() * .87) {
      // Interrupt the strata at chipped edges and dip each bed independently.
      const start = 1.04 + rng() ** 2 * 1.9, dip = .25 * Math.sin(y + sign * index)
      for (let s = start; s < 4.85; s += .76 + rng() * .91) {
        const x = s * sign, level = y + dip * (s - 2.6) + .13 * Math.sin(x * 2.2 + y)
        const run = contour(x, level)
        if (run === undefined) continue
        const z = -run - .32, width = Math.min(s - .35, .58 + rng() * .82)
        const stone = rock(root, index === 3 ? 0x677570 : rng() < .5 ? 0x858675 : 0x9c967c,
          x, level - .055, z, width, .21 + rng() * .1, .53 + rng() * .18)
        stone.rotation.z = dip * sign * .55 + (rng() - .5) * .19
        rock(root, rng() < .5 ? 0x799148 : 0x628148, x, level + .079, z + .064, width * .91, .137, .51)
        if (rng() < .49) for (let i = -2; i <= 2; i++) {
          const a = i * .49, r = .18 + rng() * .13
          const leaf = rock(root, i % 2 ? 0x527638 : 0x9abb49, x + .84 * r * Math.sin(a),
            level + .097 + r * .67 * Math.cos(a), z + .37, .052, r, .035)
          leaf.rotation.set(.56, 0, -a)
        }
      }
    }
  }
  batch(root)
}

function cascadeMist(scene: THREE.Scene) {
  const tiers = [...archipelago.waterfallTiers, ...archipelago.estuaryTiers]
  const spray = billowingMist('CascadeMist', tiers.length * 24, 0xd1f5ed, .36)
  spray.mesh.frustumCulled = false
  scene.add(spray.mesh)
  return (seconds: number, focus: Point) => {
    const air = seaBreeze(seconds)
    let n = 0
    for (const { foot, lip } of tiers) {
      if (distance(foot, focus) > 102) continue
      const a = Math.atan2(foot.x - lip.x, foot.z - lip.z), c = Math.cos(a), s = Math.sin(a)
      for (let j = 0; j < 24; j++) {
        const life = (seconds * (.46 + .046 * (j % 4)) + j * .618) % 1
        const cross = 2.15 * Math.sin(j * 2.4 + life * .47), drift = .21 + life * (1.76 + .48 * Math.sin(j))
        spray.puff(n++, foot.x + cross * c + drift * s + life * air.x, foot.y + .14 + life * (1.7 + .74 * Math.cos(j)),
          foot.z - cross * s + drift * c + life * air.z, .62 + life * 1.28, life)
      }
    }
    spray.mesh.visible = n > 0
    spray.mesh.count = n
    if (n) spray.commit()
  }
}

function hillside(scene: THREE.Scene) {
  cliffLedges.forEach((ledge, i) => dressCliff(scene, ledge, i))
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
    const plank = box(board, [0xb6764a, 0xc98d58, 0xd9a264, 0xb98051][i % 4], 0, -.074, 0, 2.7, .148, 1.46)
    plank.rotation.x = -Math.atan2(28, archipelago.reefRadius * 2.58)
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

// Wind-scoured flutes. A lopsided crown turns down into a deep bore, and
// a second opening cuts through the wall below it on the path-facing side.
function tideOrgan(scene: THREE.Scene) {
  const organ = group(scene), details = group(organ)
  organ.name = 'TideOrgan'
  const rng = seeded(18465)
  const hues = [0x708581, 0xa68d73, 0x646e76, 0x88a28f, 0x85766b]
  archipelago.organPipes.forEach((p, i) => {
    const h = 1 + i * .31, tilt = [.073, -.096, .046, .109, -.066][i], yaw = 1.42 + .33 * Math.sin(i * 4)
    const frame = group(details, p.x, p.y, p.z)
    frame.rotation.set(tilt, yaw, 0, 'YXZ')
    const sides = 18, tint = new THREE.Color(hues[i])
    const rings: XYZ[] = [
      [-.18, .525, .62], [.08, .49, .79], [.28, .415, .87], [.44, .398, .97],
      [.54, .358, .91], [.74, .342, .97], [.89, .361, 1.04], [.99, .302, 1.12],
      [1, .185, .93], [.919, .15, .4], [.74, .145, .22], [.54, .147, .15], [.21, .128, .09], [.18, 0, .06],
    ]
    const positions: number[] = [], colors: number[] = [], triangles: number[] = []
    const contour = (angle: number, t: number, radius: number): XYZ => {
      const r = radius * (1 + .09 * Math.sin(3 * angle + i + t) + .051 * Math.cos(5 * angle + 2 * i - t))
      return [r * Math.sin(angle), h * t + .049 * t * Math.sin(2 * angle + i) + .029 * Math.sin(3 * angle + t),
        r * .89 * Math.cos(angle)]
    }
    const at = (k: number, j: number) => k * sides + j % sides
    function quad(a: number, b: number, c: number, d: number) {
      triangles.push(a, b, c, a, c, d)
    }
    for (const [k, [t, radius, shade]] of rings.entries()) {
      for (let j = 0; j < sides; j++) {
        const angle = (j / sides - .5) * Math.PI * 2
        positions.push(...contour(angle, t, radius))
        colors.push(...tint.clone().multiplyScalar(shade * (.91 + .16 * rng())).toArray())
        if (k === rings.length - 1 || ((k === 4 || k === 10) && (j === 8 || j === 9))) continue
        quad(at(k, j), at(k, j + 1), at(k + 1, j + 1), at(k + 1, j))
      }
    }
    for (const j of [8, 9]) {
      quad(at(4, j), at(4, j + 1), at(11, j + 1), at(11, j))
      quad(at(5, j + 1), at(5, j), at(10, j), at(10, j + 1))
    }
    quad(at(5, 8), at(4, 8), at(11, 8), at(10, 8))
    quad(at(4, 10), at(5, 10), at(10, 10), at(11, 10))
    const geo = new THREE.BufferGeometry()
    geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3))
    geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3))
    geo.setIndex(triangles)
    geo.computeVertexNormals()
    const flute = part(organ, geo, gouache(0xffffff, 'painted'), [p.x, p.y, p.z], [1, 1, 1])
    flute.name = 'BasaltWindFlute'
    flute.rotation.copy(frame.rotation)
    flute.layers.enable(1)
    // Two passes of undyed rope follow the actual eccentric stone profile.
    for (const turn of [0, 1]) {
      const t = .28 + .036 * turn, r = .425 - .004 * turn
      const cord = (j: number) => contour(j * Math.PI / 9, t, r)
      for (let j = 0; j < sides; j++) beam(frame, turn ? 0xae8758 : 0xceac7e, cord(j), cord(j + 1), .017)
    }
    const [x, y, z] = contour(.35, .28, .427)
    const knot = group(frame, x, y, z)
    knot.rotation.y = .35
    beam(knot, 0x896043, [-.146, .077, .023], [.123, -.04, .021], .035)
    for (const s of [-1, 1]) beam(knot, 0xe5c18d, [s * .04, .078, .037], [-s * .024, -.093, .044], .016)
    for (let j = 0; j < 7; j++) {
      const a = j * 2.4 + i, r = .5 + .19 * rng(), q = anchor(p.x + r * Math.sin(a), p.z + r * Math.cos(a))
      oval(details, j % 2 ? 0x4b6464 : 0x778277, q.x, q.y + .018, q.z, .115 + rng() * .12, .083, .14).rotation.y = a
    }
    const sand = anchor(p.x + .54, p.z + .28 * Math.sin(i * 4))
    const conch = group(details, sand.x, sand.y + .067, sand.z)
    conch.rotation.y = i * 2.4
    for (let j = 0; j < 5; j++) {
      const r = .099 - .017 * j
      oval(conch, j % 2 ? 0xffdfb8 : 0xe88e77, j * .046, .013 * j, 0, r * .83, r, r)
    }
  })
  batch(details, true)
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
  tideOrgan(scene)
  return (seconds: number) => {
    const wind = seaBreeze(seconds)
    wings.rotation.z = -.76 * wind.travel
    streamer.rotation.set(0, -Math.atan2(wind.z, wind.x), -.62 + .5 * wind.gust + .082 * Math.sin(seconds * 5))
  }
}

// The story system owns the bells and their visibility. Fit the taller
// pier joinery to those pivots without moving the glassworks' five chimes.
function pierJoinery(scene: THREE.Scene) {
  const blue = scene.getObjectByName('LiyinChimes')
  if (!blue) return
  const pier = archipelago.docks[0], base = archipelago.DECK
  const height = 5.72
  for (const child of blue.children) {
    if (Math.abs(child.position.z - pier.start) > .01) continue
    if (child.name === 'EdoChime') child.position.y = base + height - .12
    else if (child instanceof THREE.Mesh && Math.abs(child.position.x - pier.x) > 1) {
      child.position.y = base + height / 2
      child.scale.set(.125, height + .15, .125)
    } else {
      child.name = 'PierLintel'
      child.position.y = base + height
      child.scale.x = child.scale.z = .12
    }
  }
  const root = group(blue, pier.x, base, pier.start)
  root.name = 'PierGateJoinery'
  box(root, 0x73422c, 0, height + .12, 0, 4.69, .094, .34)
  for (const side of [-1, 1]) {
    const x = side * 1.91
    pole(root, 0x697d7a, x, .11, 0, .35, .32, .91, 8)
    pole(root, 0x97a59a, x, .36, 0, .276, .24, .78, 8)
    box(root, honey, x, height - .18, 0, .48, .14, .38)
    beam(root, cedar, [x, height - 1.08, 0], [x - side * .84, height - .08, 0], .086, true)
    for (const y of [.97, height - 1.2, height - .46])
      for (let i = 0; i < 4; i++) pole(root, i % 2 ? 0xedc27e : 0xd1a064, x, y + .043 * i, 0, .149, .037)
    for (const y of [height - 1.03, height - .17])
      pole(root, brass, x, y, .129, .044, .044).rotation.x = Math.PI / 2
  }
  batch(root, true)
}

function keeperCabin(root: THREE.Group) {
  const floor = group(root)
  floor.name = 'KeeperDeck'
  for (let j = -7; j <= 7; j++) {
    const z = j * .26
    box(floor, [0x985d40, 0xb07952, 0xad724a, 0x936145][(j + 7) % 4], 0, -.054, z, 5.3, .174, .248)
    for (const x of [-2.46, 2.46]) pole(floor, 0x603e34, x, .035, z, .022, .007, 1, 6)
  }
  for (const side of [-1, 1])
    for (let j = -2; j <= 2; j++) box(floor, j % 2 ? 0x86968f : 0x748787, side * 2.72, -.045, j * .78, .19, .23, .765)
  batch(floor, true)

  // Keep all equipment over the table's existing collision footprint.
  const desk = group(root, 0, 1.04, -1.2)
  desk.name = 'KeeperChartTable'
  box(desk, 0x693f2c, -.32, 1.11, -.36, 2.38, 1.45, .087)
  box(desk, 0xf3db9e, -.32, 1.11, -.305, 2.21, 1.29, .026)
  for (const side of [-1, 1]) beam(desk, cedar, [1.31 * side, 2.06, -.35], [side - .32, 1.72, -.35], .025)
  for (let j = 0; j < 5; j++) {
    const x = -.32 + .82 * Math.sin(j * 2.4), y = 1.09 + .42 * Math.cos(j * 2.4)
    oval(desk, jade, x, y, -.28, j ? .14 : .29, j ? .1 : .17, .021).rotation.z = j * .46
    for (let i = 0; i < 3; i++)
      oval(desk, vermilion, x + i * .066, y - .15 - i * .03, -.243, .016, .016, .013)
  }
  // Four brass ribs frame an amber chimney and an overhead bail.
  const lamp = group(desk, -1.39, 0, .03)
  for (const y of [.049, .51]) pole(lamp, brass, 0, y, 0, .177, .093, .83)
  pole(lamp, 0x876034, 0, .589, 0, .127, .126, .48)
  for (const s of [-1, 1]) for (const t of [-1, 1]) pole(lamp, 0x8c652e, .1 * s, .28, .1 * t, .018, .46)
  const loop = new THREE.TorusGeometry(1, .095, 5, 18)
  part(lamp, loop, brass, [0, .636, 0], [.136, .179, .136])
  const tea = group(desk, .28, 0, .045)
  oval(tea, 0x334c47, 0, .16, 0, .219, .169, .194)
  pole(tea, brass, 0, .321, 0, .132, .035, .69)
  beam(tea, 0x415c55, [-.16, .137, 0], [-.335, .286, 0], .053)
  part(tea, loop, 0x352f2c, [0, .308, 0], [.176, .202, .144])
  pole(tea, 0xeae5cb, -.58, .087, .012, .072, .17, 1.32)
  pole(tea, 0x995726, -.58, .17, .012, .084, .008)
  box(desk, 0x885334, 1.24, .176, 0, .71, .35, .51)
  for (let j = 0; j < 4; j++) {
    box(desk, honey, 1.24, .05 + j * .085, .254, .723, .069, .024)
    part(desk, loop, 0xe0b565, [1.26, .375 + j * .035, 0], [.221, .2, .22]).rotation.x = Math.PI / 2
  }
  batch(desk, true)
  const glass = pole(desk, new THREE.MeshBasicMaterial({ color: 0xffcf60 }), -1.39, .284, .03, .116, .398)
  glass.name = 'KeeperOilLamp'
}

function bathAccessories(root: THREE.Group) {
  const pail = group(root, -1.42, .495, 1.26)
  pail.name = 'HinokiPail'
  pail.rotation.y = -.45
  const stave = new THREE.LatheGeometry([[0, 0], [.192, 0], [.235, .296], [.21, .296], [.169, .036], [0, .036]]
    .map(([r, y]) => new THREE.Vector2(r, y)), 18)
  part(pail, stave, 0xe3b377, [0, 0, 0], [1, 1, 1])
  for (let i = 0; i < 18; i++) {
    const a = i * Math.PI / 9
    beam(pail, 0xba8350, [.19 * Math.sin(a), 0, .19 * Math.cos(a)], [.234 * Math.sin(a), .295, .234 * Math.cos(a)], .005)
  }
  const hoop = new THREE.TorusGeometry(1, .06, 6, 20)
  for (const y of [.053, .231]) {
    const r = .194 + y * .145
    part(pail, hoop, 0x785638, [0, y, 0], [r, r, r]).rotation.x = Math.PI / 2
  }
  part(pail, new THREE.TorusGeometry(.239, .016, 6, 18, Math.PI), 0x89613b, [0, .216, 0], [1, 1, 1])
  beam(pail, 0xffd495, [-.076, .45, 0], [.076, .45, 0], .027)
  pole(pail, 0x86c7bc, 0, .179, 0, .19, .008, 1, 18)
  batch(pail, true)

  const basket = group(root, 1.32, .495, 1.26)
  basket.name = 'BambooTowelBasket'
  for (let i = 0; i < 6; i++) {
    const r = .298 + i * .014
    part(basket, hoop, i % 2 ? 0xb88043 : 0xd8aa63, [0, .02 + i * .035, 0], [r, r * .61, .33]).rotation.x = Math.PI / 2
  }
  for (let j = 0; j < 16; j++) {
    const s = Math.sin(j * Math.PI / 8), c = Math.cos(j * Math.PI / 8)
    beam(basket, 0xedc584, [.293 * s, .01, .18 * c], [.376 * s, .204, .229 * c], .013)
  }
  const towel = new RoundedBoxGeometry(.54, .103, .31, 2, .045)
  for (let j = 0; j < 3; j++) {
    const fold = group(basket, .012 * j, .143 + .095 * j, 0)
    fold.rotation.y = .09 * (j - 1)
    part(fold, towel, j % 2 ? 0xf4f0dc : 0xfffdf0, [0, 0, 0], [1, 1, 1])
    for (const x of [-.211, -.184]) box(fold, 0x71a6a5, x, .003, 0, .012, .102, .314)
  }
  batch(basket, true)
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
      // Plank deck and chart table are batched separately below.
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
    if (site === watchHut) keeperCabin(root)
    if (bath) bathAccessories(root)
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
  const mist = billowingMist('FootbathMist', 39, 0xfff8e8, .28)
  mist.mesh.position.copy(stops.bath)
  mist.mesh.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 1.4, 0), 4)
  scene.add(mist.mesh)
  const rung = bells.map(() => -Infinity)
  function ringGallery(seconds: number, chimeIndex?: number) {
    if (chimeIndex === undefined) bells.forEach((_, i) => { rung[i] = seconds + i * .23 })
    else if (bells[chimeIndex]) rung[chimeIndex] = seconds
  }
  // Audio is installed on unlock, after the scene is built. Follow the
  // expedition's strikes and delayed replies on the same simulation clock.
  type Strike = NonNullable<JourneyHooks['corridorChime']>
  let clock = 0, binding: { hooks: JourneyHooks; play: Strike; strike: Strike } | undefined
  function followCorridor(hooks?: JourneyHooks) {
    if (binding && binding.hooks !== hooks) {
      if (binding.hooks.corridorChime === binding.strike) binding.hooks.corridorChime = binding.play
      binding = undefined
    }
    if (!hooks?.corridorChime || hooks.corridorChime === binding?.strike) return
    const play = hooks.corridorChime
    const strike: Strike = (index, echo) => {
      const last = rung[index]
      play.call(hooks, index, echo)
      // A host may already have supplied a synchronized animation.
      if (rung[index] === last) ringGallery(clock, index)
    }
    hooks.corridorChime = strike
    binding = { hooks, play, strike }
  }
  return {
    ringGallery,
    update(seconds: number, focus: Point) {
      clock = seconds
      followCorridor(islandSessions.get(scene)?.journey.hooks)
      const air = seaBreeze(seconds)
      bells.forEach((bell, i) => {
        const age = seconds - rung[i]
        const pulse = age >= 0 && age < 4 ? .48 * Math.exp(-1.26 * age) * Math.sin(12 * age) : 0
        bell.rotation.z = pulse + air.x * (.2 + .13 * Math.sin(seconds * 2.3 + i))
        bell.rotation.x = -air.z * .2
        joint(bell, 'Tanzaku').rotation.z = pulse * .6 + air.x * Math.sin(4 * seconds + i) * .62
      })
      mist.mesh.visible = distance(focus, stops.bath) < 75
      if (!mist.mesh.visible) return
      for (let i = 0; i < mist.mesh.count; i++) {
        const a = (i / mist.mesh.count + seconds * .28) % 1
        const drift = a * a * 1.54, curl = .19 * a * Math.sin(i * 2.4 + seconds * 1.5)
        mist.puff(i, 1.5 * Math.sin(i * 5) + curl + drift * air.x, .095 + a * (1.77 + .36 * (i % 3)),
          .54 * Math.cos(i * 2.4) + drift * air.z, .25 + a * .79, a)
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

export function creekFireflies(scene: THREE.Scene, live?: Sighting[]) {
  const eye = new THREE.Vector3(), response = { value: 0 }, clock = { value: 0 }
  const swarm = new THREE.InstancedMesh(new THREE.PlaneGeometry(1, 1), new THREE.ShaderMaterial({
    uniforms: { player: { value: eye }, response, clock, dusk: daylight.uniforms.lanternGlow },
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    vertexShader: `
      uniform vec3 player;
      uniform float clock, response, dusk;
      varying vec2 q;
      varying float light;
      void main() {
        vec3 p = instanceMatrix[3].xyz;
        float seed = float(gl_InstanceID) * 2.39996;
        p += vec3(.58*sin(seed+clock*.91),.27*sin(seed*3.+clock*1.38),.48*cos(seed*2.+clock*.79));
        vec3 delta = p - player;
        float d = length(delta);
        if(d>260.){gl_Position=vec4(2.,2.,2.,1.);return;}
        p.xz += delta.xz / max(.24,length(delta.xz)) * (1.-smoothstep(.25,3.1,d)) * 1.65;
        float blink = .46 + .3*sin(seed+clock*2.2) + .2*sin(seed*3.+clock*.7);
        float call = .5 + .5*cos(7.8*clock - .54*d);
        light = mix(blink, .52 + 1.72*call, response)*smoothstep(.25,.74,dusk);
        vec4 view = viewMatrix * vec4(p,1.);
        view.xy += position.xy * (.38+.18*light);
        q = uv*2.-1.;
        gl_Position = projectionMatrix * view;
      }`,
    fragmentShader: `
      varying vec2 q;
      varying float light;
      void main() {
        float r = dot(q,q);
        float halo = max(0.,1.-r);
        gl_FragColor = vec4(vec3(.84,1.,.32),light*(.19*halo*halo*halo+1.-smoothstep(.001,.045,r)));
      }`,
  }), 144)
  swarm.name = 'CreekFireflies'
  swarm.userData.noReflect = true
  swarm.visible = false
  const matrix = new THREE.Matrix4()
  // Track one real insect per group of four. Their motion is evaluated by
  // the vertex shader, so mirror its offsets when the lights are active.
  const leads: { i: number; origin: THREE.Vector3; point: THREE.Vector3 }[] = []
  const { bambooCreek, mapleCreek, islandStops } = archipelago
  for (let i = 0; i < swarm.count; i++) {
    const stream = i < 48 ? bambooCreek : mapleCreek
    const footbath = i >= 96
    const site = i>=132 ? archipelago.docks[1].bell : footbath ? islandStops.bath : stream[Math.floor((i % 48) / 48 * stream.length)]
    const x = site.x + Math.sin(i * 12.89) * (footbath ? 6 : 2.8)
    const z = site.z + Math.cos(i * 21.7) * (footbath ? 5 : 2.4) - (footbath ? 3 : 0)
    const y = Math.max(terrainHeight(x, z), footbath ? 0 : site.y) + 1.38 + .72 * Math.sin(i * 3.75)
    swarm.setMatrixAt(i, matrix.makeTranslation(x, y, z))
    if (live && !(i % 4)) {
      const origin = new THREE.Vector3(x, y, z), point = origin.clone()
      leads.push({ i, origin, point })
      live.push(sighting(scene, swarm, 'firefly', () => i < swarm.count && origin.distanceToSquared(eye)<260**2, point))
    }
  }
  scene.add(swarm)
  const sites = [...bambooCreek,...mapleCreek,islandStops.bath,archipelago.docks[1].bell]
  return (seconds: number, player: WildlifePlayer, guidingWindActive: boolean) => {
    swarm.visible = daylight.state.lanternGlow > .25 && daylight.state.fireflyGlow > .18 &&
      sites.some(s => (player.x-s.x)**2+(player.z-s.z)**2+((player.y??s.y)-s.y)**2 < 260**2)
    if(!swarm.visible) return
    clock.value = seconds
    eye.set(player.x, player.y ?? 0, player.z)
    for (const { i, origin, point } of leads) {
      if(origin.distanceToSquared(eye)>260**2) continue
      const seed = i * 2.39996
      point.set(origin.x + .58 * Math.sin(seed + seconds * .91), origin.y + .27 * Math.sin(seed * 3 + seconds * 1.38),
        origin.z + .48 * Math.cos(seed * 2 + seconds * .79))
      const dx = point.x - eye.x, dz = point.z - eye.z
      const push = (1 - archipelago.smooth(.25, 3.1, point.distanceTo(eye))) * 1.65 / Math.max(.24, Math.hypot(dx, dz))
      point.x += dx * push
      point.z += dz * push
    }
    response.value = (player.song ?? 0) > .1 || guidingWindActive ? 1 : 0
  }
}

// A surface wash drawn after the depth-writing sea. Actual underwater geometry
// would vanish wherever the deep-water pass becomes completely opaque.
export const fishSchools = [
  { name:'汐见栈桥',x:-13,z:569 }, { name:'琉璃青洞',x:-240,z:702 },
  { name:'吉野浅湾',x:-610,z:479 }, { name:'岚岛钓岩',x:1648,z:400 },
  { name:'白鸥礁湾',x:-48,z:1542 }, { name:'鸣砂浅湾',x:1173,z:-386 },
] as const

// The harbour's original pier shoal and the shallows are visible together.
const shoalSites = [...fishSchools, { name: '汐见浅湾', x: -32, z: 563 }]
export function fishSilhouettes(scene: THREE.Scene, live?: Sighting[]) {
  const shape = new THREE.Shape()
  shape.moveTo(0, .51)
  shape.bezierCurveTo(.16, .47, .16, .21, .119, .10)
  shape.lineTo(.21, -.086)
  shape.lineTo(.1, -.03)
  shape.lineTo(.038, -.32)
  shape.lineTo(.145, -.54)
  shape.lineTo(0, -.48)
  shape.lineTo(-.145, -.54)
  shape.lineTo(-.038, -.32)
  shape.lineTo(-.1, -.03)
  shape.lineTo(-.21, -.086)
  shape.lineTo(-.119, .1)
  shape.bezierCurveTo(-.16, .21, -.16, .47, 0, .51)
  const count = shoalSites.length * 5
  const fish = new THREE.InstancedMesh(new THREE.ShapeGeometry(shape, 6).rotateX(-Math.PI / 2),
    new THREE.MeshBasicMaterial({ color: 0x07504d, transparent: true, opacity: .54, depthWrite: false }), count)
  const rings = new THREE.InstancedMesh(new THREE.RingGeometry(.94, 1, 24).rotateX(-Math.PI / 2),
    new THREE.MeshBasicMaterial({ color: 0xb8fff1, transparent: true, opacity: .24, depthWrite: false }), count)
  fish.name = 'PreCastFishSilhouettes'
  rings.name = 'FishSurfaceRipples'
  for (const mesh of [fish, rings]) {
    mesh.userData.noReflect = true
    mesh.frustumCulled = mesh.visible = false
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage)
    scene.add(mesh)
  }
  const dummy = new THREE.Object3D()
  const schools = shoalSites.map(site => {
    const lead = new THREE.Vector3(site.x, .022, site.z)
    const school = { site, lead, index: -1 }
    live?.push(sighting(scene, fish, 'koi', () => school.index >= 0 && school.index < fish.count, lead))
    return school
  })
  const states = Array.from({ length: count }, () => ({ startled: -Infinity, away: 0, inside: false }))
  return (seconds: number, player: WildlifePlayer) => {
    fish.count = rings.count = 0
    for (let i = 0; i < count; i++) {
      const school = schools[Math.floor(i / 5)], { site } = school
      if (i % 5 === 0) school.index = -1
      if (distance(player, site) > 62) continue
      const state = states[i], phase = i * 2.4 + seconds * (.33 + .037 * (i % 5))
      const rx = 1.15 + .22 * (i % 5), rz = .84 + .12 * (i % 4)
      let x = site.x + rx * Math.sin(phase), z = site.z + rz * Math.sin(phase * 2)
      const dx = x - player.x, dz = z - player.z
      const inside = player.mode === 'swim' && dx * dx + dz * dz < 2.15 ** 2
      if (inside && !state.inside && seconds - state.startled > 2.3) {
        state.startled = seconds
        state.away = Math.atan2(dx, dz) + .53 * Math.sin(i * 7.3)
      }
      state.inside = inside
      const age = seconds - state.startled
      const dart = archipelago.smooth(0, .42, age) * (1 - archipelago.smooth(.66, 2.3, age))
      x += Math.sin(state.away) * dart * 2.12
      z += Math.cos(state.away) * dart * 2.12
      if (!anglingWaterAt({ x, z }) || archipelago.obstructed(x, .035, z)) continue
      const heading = Math.atan2(rx * Math.cos(phase), 2 * rz * Math.cos(2 * phase))
      dummy.position.set(x, .022, z)
      dummy.rotation.y = Math.PI + (age < .52 ? state.away : heading) + .14 * Math.sin(seconds * 6 + i)
      dummy.scale.setScalar(.59 + (i % 3) * .13)
      dummy.updateMatrix()
      // Only bind a fish that survived both the water and collision tests.
      if (school.index < 0) {
        school.index = fish.count
        school.lead.copy(dummy.position)
      }
      fish.setMatrixAt(fish.count++, dummy.matrix)
      const life = (seconds * .56 + i * .37) % 1
      if (life < .55 || dart > .1) {
        const radius = .095 + .58 * life + .26 * dart
        dummy.position.y = .032
        dummy.scale.set(radius, 1, radius * .79)
        dummy.updateMatrix()
        rings.setMatrixAt(rings.count++, dummy.matrix)
      }
    }
    for (const mesh of [fish, rings]) {
      mesh.visible = mesh.count > 0
      if (mesh.visible) mesh.instanceMatrix.needsUpdate = true
    }
  }
}

// Sample the same currents as the skiff at deep-water points. One small
// school surfaces at a time per channel, then leaves two rings in its wake.
export const seaEncounters = [[-98,858],[-332,725],[421,842],[627,889],
  [724,-160],[849,-223],[-128,974],[-121,1122]].map(([x,z])=>{
  const flow = sampleSeaCurrent(x, z)!
  return { x, z, ...flow, yaw: Math.atan2(flow.vx, flow.vz) }
})

function flyingFish(scene: THREE.Scene) {
  // A silver belly, swept pectoral fins and forked tail, facing local +Z.
  const body = new THREE.BufferGeometry()
  body.setAttribute('position', new THREE.Float32BufferAttribute([
    0, 0, .44, -.095, 0, .09, 0, .12, .11, .095, 0, .09, 0, -.09, .12, 0, 0, -.32,
    -.43, .092, -.16, .43, .092, -.16, 0, .146, -.5, 0, -.17, -.54, 0, 0, -.438,
  ], 3))
  body.setAttribute('color', new THREE.Float32BufferAttribute([0xc0edf3, 0x70cbd3, 0x206690, 0x70cbd3, 0xfff7ed, 0x3986ab,
    0xe5f9e6, 0xe5f9e6, 0x3c96af, 0x3c96af, 0xa2e9ee].flatMap(c => new THREE.Color(c).toArray()), 3))
  body.setIndex([0, 1, 2, 0, 2, 3, 0, 3, 4, 0, 4, 1, 5, 2, 1, 5, 3, 2, 5, 4, 3, 5, 1, 4,
    1, 6, 5, 3, 5, 7, 5, 8, 10, 5, 10, 9])
  body.computeVertexNormals()
  const total = seaEncounters.length
  const fish = new THREE.InstancedMesh(body, new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide }), total * 4)
  const wake = new THREE.InstancedMesh(new THREE.RingGeometry(.87, 1, 20).rotateX(-Math.PI / 2),
    new THREE.MeshBasicMaterial({ color: 0xc7fef0, transparent: true, opacity: .47, depthWrite: false }), total * 8)
  const petals = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(1),
    new THREE.MeshBasicMaterial({ color: 0xffeee4 }), total * 26)
  fish.name = 'FlyingFish'
  wake.name = 'FlyingFishWake'
  petals.name = 'SeaLanePetals'
  const batches = [fish, wake, petals], pose = new THREE.Object3D(), tint = new THREE.Color()
  for (const mesh of batches) {
    mesh.frustumCulled = mesh.visible = false
    mesh.userData.noReflect = true
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage)
    scene.add(mesh)
  }
  function emit(mesh: THREE.InstancedMesh) {
    pose.updateMatrix()
    mesh.setMatrixAt(mesh.count++, pose.matrix)
  }
  return (seconds: number, focus: Point) => {
    for (const mesh of batches) mesh.count = 0
    seaEncounters.forEach((p, index) => {
      if (distance(p, focus) > 62) return
      const sx = Math.sin(p.yaw), sz = Math.cos(p.yaw)
      for (let i = 0; i < 4; i++) {
        const age = (seconds + index * 1.37 - i * .21 + 6) % 6
        const span = 8 + i * .8, side = (i - 1.5) * 1.35
        const t = age / 1.16
        const x = p.x + side * sz, z = p.z - side * sx
        if (t < 1) {
          const run = (t - .5) * span
          pose.position.set(x + sx * run, 6.6 * t * (1 - t) - .092, z + sz * run)
          pose.rotation.set(-Math.atan2(6.6 * (1 - 2 * t), span), p.yaw, .22 * Math.sin(t * 9 + i), 'YXZ')
          pose.scale.setScalar(.74 + .09 * i)
          emit(fish)
        }
        for (const sign of [-1, 1]) {
          const life = sign < 0 ? age : age - 1.16
          if (life < 0 || life > .86) continue
          pose.position.set(x + sx * sign * span / 2, .026, z + sz * sign * span / 2)
          pose.rotation.set(0, p.yaw, 0)
          pose.scale.set(.14 + life, 1, .2 + life * 1.43)
          emit(wake)
        }
      }
      for (let j = 0; j < 26; j++) {
        const age = (seconds + j * 7.63) % 17, a = j * 2.4
        const side = Math.sin(a) * 6 + .54 * Math.sin(age + j)
        pose.position.set(p.x + p.vx * (age - 8.5) + sz * side, .044 + .026 * Math.cos(a + seconds * 2),
          p.z + p.vz * (age - 8.5) - sx * side)
        pose.rotation.set(.24, a + age * .8, .18)
        pose.scale.set(.072, .017, .139).multiplyScalar(Math.sin(age * Math.PI / 17))
        petals.setColorAt(petals.count, tint.setHex(index < 2 ? 0xffadc5 : index < 4 ? 0xff9f57 : 0xffeba4))
        emit(petals)
      }
    })
    for (const mesh of batches) {
      mesh.visible = mesh.count > 0
      if (mesh.visible) mesh.instanceMatrix.needsUpdate = true
    }
    if (petals.visible) petals.instanceColor!.needsUpdate = true
  }
}

function lotusMargins(scene: THREE.Scene) {
  // Flower sprays, hydrangea heads, pool droplets, fallen sakura, maple
  // stars and dune seedheads grow outside the opening leaf's 1.2 m disc.
  const hues = [0xffca47, 0x9881de, 0xade5ee, 0xffabc4, 0xe35c29, 0xedd08b]
  archipelago.lotusPads.forEach((pad, i) => {
    const root = setPiece(scene, 'LotusMargin', pad)
    root.userData.pad = pad.id
    for (let j = 0; j < 11; j++) {
      const a = i * 1.72 + .25 * j, r = 1.42 + .27 * Math.sin(j * 5) ** 2
      const x = r * Math.sin(a), z = r * Math.cos(a), y = terrainHeight(pad.x + x, pad.z + z) - pad.y
      if (Math.abs(y) > .72) continue
      if (i === 2) {
        rock(root, 0x648e78, x, y, z, .14, .083, .114)
        oval(root, hues[i], x, y + .083, z, .048, .045, .048)
      } else if (i === 3 || i === 4) {
        for (let k = 0; k < (i === 4 ? 5 : 1); k++)
          rock(root, hues[i], x, y + .031, z, .046, .018, .128).rotation.y = a + k * .61
      } else {
        const h = (i === 5 ? .64 : .29) + .11 * Math.sin(j * 2.1)
        beam(root, 0x769944, [x, y - .06, z], [x + .061, y + h, z], .014)
        if (i === 5) oval(root, hues[i], x + .093, y + h, z, .039, .14, .042).rotation.z = -.32
        else for (let k = 0; k < 5; k++)
          rock(root, k ? hues[i] : 0xffefbc, x + .06 + .057 * Math.cos(k * 2.4), y + h + .012 * k,
            z + .059 * Math.sin(k * 2.4), .051, i ? .058 : .026, .049)
      }
    }
    batch(root)
  })
}

function festivalSideline(scene: THREE.Scene) {
  const { court } = archipelago.buildings
  const stand = setPiece(scene, 'ReedMatShade', anchor(court.x + 3.35, court.z - 5.65))
  for (const s of [-1, 1]) {
    for (const t of [-1, 1]) {
      pole(stand, cedar, s * 1.47, 1.14, t * .68, .068, 2.54 + t * .2)
      beam(stand, honey, [s * 1.47, 1.91, t * .68], [s * .99, 2.38, t * .68], .044)
    }
    box(stand, cedar, 0, 2.39 + .1 * s, s * .69, 3.64, .11, .12)
    box(stand, cedar, 1.28 * s, .21, -.27, .1, .56, .4)
  }
  box(stand, honey, 0, .51, -.27, 3, .11, .54)
  for (let i = -18; i <= 18; i++) {
    box(stand, [0xf4ce86, 0xd9a660, 0xe9ba71][(i + 18) % 3], i * .1, 2.49, 0, .098, .072, 2.18).rotation.x = -.14
    if (i % 4 === 0) box(stand, i % 8 ? jade : vermilion, i * .1, 2.45, 1.04, .38, .33, .049)
  }
  batch(stand, true)
  const board = setPiece(scene, 'WoodenFlipScoreboard', anchor(court.x + .32, court.z - 5.56))
  box(board, cedar, 0, 1.16, 0, 1.84, .96, .105)
  for (const s of [-1, 1]) {
    box(board, honey, s * .79, .81, 0, .112, 1.88, .17)
    box(board, cedar, s * .79, .07, 0, .19, .15, .77)
    box(board, s < 0 ? jade : vermilion, s * .37, 1.19, .081, .64, .76, .066)
    for (const side of [-1, 1]) {
      box(board, brass, s * .37 + side * .19, 1.57, .115, .048, .19, .065)
    }
    box(board, cedar, s * .37, 1.17, .143, .64, .017, .014)
  }
  box(board, honey, 0, 1.68, 0, 1.95, .104, .21)
  batch(board, true)
  // Two enamel digits show the best rally. Contract the old face toward
  // the centre hinge, then open the new face without rebuilding its mesh.
  const marks = new THREE.InstancedMesh(new THREE.BoxGeometry(), gouache(0xfff3c8), 14)
  marks.name = 'BestRallyDigits'
  marks.position.set(0, 1.17, .128)
  marks.frustumCulled = false
  board.add(marks)
  const strokes = [0x3f, 0x06, 0x5b, 0x4f, 0x66, 0x6d, 0x7d, 0x07, 0x7f, 0x6f]
  const matrix = new THREE.Matrix4()
  let score = -1, previous = 0, changed = -Infinity
  function flip(seconds: number, rally: number) {
    const next = THREE.MathUtils.clamp(Math.floor(rally), 0, 99)
    if (next !== score) {
      previous = score < 0 ? next : score
      changed = score < 0 ? -Infinity : seconds
      score = next
    }
    const t = archipelago.smooth(0, .46, seconds - changed)
    marks.scale.y = Math.max(.03, Math.abs(Math.cos(Math.PI * t)))
    const value = t < .5 ? previous : score
    if (value === marks.userData.value) return
    marks.userData.value = value
    marks.count = 0
    for (let side = 0; side < 2; side++) {
      const digits = strokes[side ? value % 10 : Math.floor(value / 10)]
      for (let j = 0; j < 7; j++) {
        if (!(digits & (1 << j))) continue
        const horizontal = j % 3 === 0
        const x = (side ? .37 : -.37) + (horizontal ? 0 : j < 3 ? .143 : -.143)
        const y = [.226, .113, -.113, -.226, -.113, .113, 0][j]
        matrix.makeScale(horizontal ? .32 : .052, horizontal ? .054 : .23, .021).setPosition(x, y, 0)
        marks.setMatrixAt(marks.count++, matrix)
      }
    }
    marks.instanceMatrix.needsUpdate = true
  }
  flip(0, 0)
  return flip
}

function commissionKeepsakes(scene: THREE.Scene) {
  const { buildings, easels, fisheryRack } = archipelago
  const gifts = new Map<PhotoCommissionId, THREE.Group>()
  function mount(id: PhotoCommissionId, parent: THREE.Object3D, x: number, y: number, z: number) {
    const gift = group(parent, x, y, z)
    gift.name = 'CommissionKeepsake'
    gift.userData.commissionId = id
    gift.userData.noReflect = true
    gift.visible = false
    gifts.set(id, gift)
    return gift
  }
  // The travelling sketch stays on Momo's own easel when it moves to the
  // lookout rail. Standalone scenery previews may omit the GLB buildings.
  function support(name: string, site: Position, yaw = 0) {
    const prop = scene.children.find(o => o.name === name && distance(o.position, site) < .1)
    if (prop) return prop
    const frame = group(scene, site.x, site.y, site.z)
    frame.rotation.y = yaw
    return frame
  }
  function print(parent: THREE.Group, sky: number, water: number) {
    box(parent, 0xffefd1, 0, 0, 0, .52, .381, .019)
    box(parent, sky, 0, .014, .012, .462, .292, .008)
    box(parent, water, 0, -.073, .018, .462, .118, .006)
    for (let j = 0; j < 3; j++) box(parent, 0xd3e7cb, .123 - j * .092, -.064 - .019 * j, .024, .069, .009, .004)
    oval(parent, vermilion, .184, .157, .028, .026, .026, .019)
  }
  const post = mount('comm-harbor-post', support('PostOffice', buildings.post), -2.63, 1.452, 2.916)
  box(post, 0x74412e, 0, 0, -.026, .599, .45, .057)
  print(post, 0xf3c376, 0x529b9b)
  box(post, 0xf6e4b9, 0, .005, .025, .202, .093, .009)
  for (const s of [-1, 1])
    box(post, 0x39596b, s * .071, .076, .036, .17, .029, .012).rotation.z = -s * .32
  box(post, vermilion, 0, -.005, .034, .037, .069, .006)

  const cloud = mount('comm-cloud-sea', support('SketchEasel', easels[1]), -.477, 1.49, .16)
  cloud.rotation.set(-.136, 0, .1)
  cloud.scale.setScalar(.8)
  print(cloud, 0x85bed5, 0x6c90a3)
  for (let j = 0; j < 5; j++) {
    oval(cloud, 0x4e766a, -.14 + j * .064, -.021, .022, .066, .054 + .037 * Math.sin(j * 4), .006)
    oval(cloud, 0xfff8df, -.154 + j * .074, .02 + .032 * Math.cos(j), .03, .073, .027, .007)
  }

  const fish = mount('comm-fish-school', support('HarborDryRack', fisheryRack, fisheryRack.yaw), -1.58, .318, .705)
  fish.rotation.set(-.18, 0, -.08)
  print(fish, 0xf0dca9, 0x89b6a7)
  oval(fish, 0x285d64, .03, .034, .024, .126, .061, .01)
  for (const s of [-1, 1]) oval(fish, 0x326772, -.114, .034 + s * .031, .025, .066, .026, .009).rotation.z = -s * .58
  oval(fish, 0xffe5a7, .099, .053, .036, .014, .014, .005)

  const cup = mount('comm-morning-tea', support('NodateParasol', buildings.tea, Math.PI / 2), 1.8, .73, -1.32)
  pole(cup, 0x426463, 0, .009, 0, .106, .019, 1.15, 16)
  pole(cup, 0x89c1aa, 0, .094, 0, .061, .159, 1.47, 16)
  pole(cup, 0xc5e2cb, 0, .173, 0, .091, .013, 1, 16)
  pole(cup, 0x7b913a, 0, .18, 0, .078, .004, 1, 16)

  const arch = mount('comm-night-arch', support('GlassWorkshop', buildings.glass), 1.76, 1.68, 2.51)
  arch.rotation.z = -.073
  print(arch, 0x24385f, 0x407499)
  for (let j = 0; j <= 8; j++) {
    const a = j * Math.PI / 8
    oval(arch, 0x759396, .151 * Math.cos(a), -.031 + .125 * Math.sin(a), .025, .039, .044, .009)
  }
  for (const [x, y] of [[-.17, .104], [.058, .046], [-.08, .133], [.155, .077], [-.064, -.019]])
    oval(arch, 0xffdf79, x, y, .039, .012, .013, .005)

  const beacon = mount('comm-lit-beacon', scene.getObjectByName('KeeperChartTable')!, .464, 1.435, -.221)
  beacon.rotation.z = -.13
  print(beacon, 0x935d76, 0x324f63)
  box(beacon, 0xffe4b5, -.065, .023, .025, .048, .155, .01)
  box(beacon, 0xc05236, -.065, .119, .033, .071, .044, .009)
  oval(beacon, 0xffda72, .033, .106, .042, .131, .015, .006)
  for (const gift of gifts.values()) batch(gift)
  return () => {
    const journey = islandSessions.get(scene)?.journey
    for (const [id, gift] of gifts)
      gift.visible = !!journey?.acknowledgedCommissions?.has(id)
  }
}

function passageChimes(scene:THREE.Scene){
  const floats=archipelago.seaPasses.flatMap(pass=>[-1,1].map(side=>{
    const root=group(scene,pass.x+side*24*Math.cos(pass.yaw),0,pass.z-side*24*Math.sin(pass.yaw))
    root.name='DriftingWindBell'
    root.userData.cutoff=220
    const body=group(root)
    oval(body,0xb6422a,0,.14,0,.97,.61,.97)
    pole(body,0xffdc8e,0,.48,0,.84,.16)
    pole(body,0x624436,0,1.69,0,.093,2.86)
    box(body,0xb38e54,0,3,0,2.2,.13,.16)
    batch(body)
    const bell=model('landmarks','EdoChime',root)
    bell.position.set(.69,2.91,0)
    bell.scale.setScalar(1.35)
    return {root,bell,x:root.position.x,z:root.position.z}
  }))
  return (seconds:number)=>{
    for(const {root,bell,x,z} of floats){
      if(!root.visible) continue
      const phase=seconds*1.38+x
      root.position.set(x+.91*Math.sin(phase*.27),.18*Math.sin(phase),z+.84*Math.cos(phase*.32))
      root.rotation.z=.087*Math.cos(phase)
      bell.rotation.z=.31*Math.sin(phase*2.74)
    }
  }
}

function leapGuides(scene:THREE.Scene){
  const beat=SPRING_TUTORIAL_BEATS[1],start=beat.birdPerch!,target=beat.birdTarget!
  return [0xffbace,0xffdc8d].map((color,index)=>{
    const bird=sanctuaryAt(scene,'OrigamiGuideBird',start.x,start.y,start.z,-Math.PI/2)
    bird.userData.demo=true
    bird.userData.noReflect=true
    bird.scale.setScalar(2.35)
    const strip=new THREE.PlaneGeometry(1,1,1,20)
    const ribbon=new THREE.Mesh(strip,new THREE.MeshBasicMaterial({color,transparent:true,opacity:.71,
      side:THREE.DoubleSide,depthWrite:false,forceSinglePass:true}))
    ribbon.name='PetalFlightRibbon'
    ribbon.userData.noReflect=true
    ribbon.frustumCulled=false
    scene.add(ribbon)
    const vertices=strip.getAttribute('position')
    return {bird,update(seconds:number,player:Position){
      bird.visible=ribbon.visible=distance(player,start)<85
      if(!bird.visible) return
      const clock=seconds+8-index*.59
      for(let step=0;step<=20;step++){
        const phase=((clock-step*.043)%8)/8
        const u=archipelago.smooth(.12,.52,phase)-archipelago.smooth(.71,.98,phase)
        const x=start.x+(target.x-start.x)*u,y=start.y+.3*u+(3.25+.56*index)*Math.sin(u*Math.PI)
        const z=start.z+2.9*index+.36*Math.sin(6*u+index)
        if(!step){
          bird.position.set(x,y,z)
          bird.rotation.y=phase>.65?Math.PI/2:-Math.PI/2
        }
        const width=.15*(1-step/20)*Math.sin(Math.PI*u)
        vertices.setXYZ(2*step,x,y-width,z-width)
        vertices.setXYZ(2*step+1,x,y+width,z+width)
      }
      vertices.needsUpdate=true
    }}
  })
}

function koiRibbon(scene:THREE.Scene){
  const garden=SKY_ISLANDS_V3.find(s=>s.id==='sky-4')!
  const ribbon=group(scene,garden.x,garden.deckY+11,garden.z)
  ribbon.name='SkyKoiMemoryRibbon'
  ribbon.userData.noReflect=true
  ribbon.visible=false
  const glints=new THREE.InstancedMesh(new THREE.OctahedronGeometry(1),
    new THREE.MeshBasicMaterial({color:0xffdf84,transparent:true,opacity:.79,depthWrite:false,
      blending:THREE.AdditiveBlending}),128)
  glints.instanceMatrix.setUsage(THREE.DynamicDrawUsage)
  glints.boundingSphere=new THREE.Sphere(new THREE.Vector3(),35)
  ribbon.add(glints)
  const bells=Array.from({length:4},()=>{
    const bell=group(ribbon)
    pole(bell,0xffcd56,0,0,0,.51,.76,.46,8)
    pole(bell,0xffedb0,0,-.36,0,.57,.106,1,8)
    beam(bell,0xffca63,[0,.31,0],[0,.96,0],.038)
    oval(bell,0xc67025,0,-.49,0,.14,.14,.14)
    box(bell,0xffb24d,0,-1.06,0,.29,.95,.048)
    batch(bell)
    return bell
  })
  const pose=new THREE.Object3D()
  return (t:number,player:Position,unlocked:boolean)=>{
    ribbon.visible=unlocked && ribbon.position.distanceToSquared(player)<560**2
    if(!ribbon.visible) return
    for(let i=0;i<glints.count;i++){
      const a=i*Math.PI/64+t*.21,r=26+2.4*Math.sin(3*a-t*.46)
      pose.position.set(r*Math.sin(a),2.9*Math.sin(2*a+t*.4)+.64*Math.cos(7*i+t),r*.78*Math.cos(a))
      pose.rotation.set(.19*Math.sin(a),a,0,'YXZ')
      pose.scale.set(.105,.13,.52).multiplyScalar(.93+.56*Math.sin(i*2.4+t*2))
      pose.updateMatrix()
      glints.setMatrixAt(i,pose.matrix)
      if(i%32===0){
        const bell=bells[i/32]
        bell.position.copy(pose.position)
        bell.position.y-=.89
        bell.rotation.set(.14*Math.cos(t+i),a,.23*Math.sin(2*t+i))
      }
    }
    glints.instanceMatrix.needsUpdate=true
  }
}

function windSpirits(scene:THREE.Scene) {
  const chimes=passageChimes(scene)
  const ribbon=koiRibbon(scene)
  const guides=archipelago.worldFruitSites.map(site=>{
    const {x,y,z,guideBirdOffset:offset,nookKind}=site
    const plinth=sanctuaryAt(scene,'WindDewNook',x,y-1.04,z)
    plinth.userData.cutoff=62
    plinth.userData.dewId=site.id
    const base=terrainHeight(x,z)
    const nook=group(scene,x,base,z)
    nook.name='Secret-'+nookKind
    if(nookKind==='hollow_tree'){
      for(const [name,dx,dz] of [['CC0_HollowSecretTrunk',0,0],['CC0_AncientMotherBough',-2.6,-2]] as const){
        if(dx && site.id!=='fruit-1') continue
        const foot=rootHeight(scene,x+dx,z+dz)
        if(foot===undefined) continue
        sanctuaryAt(scene,name,x+dx,foot,z+dz)
        rock(nook,0x657b42,dx+.95,foot-base+.45,dz,1,.39,.79)
      }
      batch(nook,true)
    } else if(site.id==='fruit-12'){
      // Water-worn stones arch above the mill alcove. Keep the centre open
      // for the dew and its approach, with moss following each rounded lip.
      for(const sign of [-1,1]){
        oval(nook,0x61716a,sign*2.26,.63,-.28,1.09,1.34,1.51)
        oval(nook,0x788078,sign*2.21,1.99,-.43,.99,1.19,1.48).rotation.z=.18*sign
        oval(nook,0x829347,sign*2.38,2.65,-.21,.93,.48,1.35)
      }
      for(let j=-1;j<=1;j++){
        const y=3.38-j*j*.27+j*.095
        oval(nook,j?0x66736a:0x81836e,j*1.58,y,-.25,1.74,.7,1.89)
        oval(nook,j?0x83983f:0x98a94c,j*1.58-.14,y+.43,-.14,1.55,.42,1.65)
      }
      silverFall(scene,x,base+3.88,z+1.68,base-.31,0,4.6)
      batch(nook,true)
    } else if(nookKind==='waterfall_veil' || nookKind==='grotto_lantern'){
      for(const sign of [-1,1]) rock(nook,0x626561,sign*2.17,1.2,-.35,.98,2,1.54)
      rock(nook,0x799072,0,3.36,-.35,3.26,.69,1.92)
      if(nookKind==='waterfall_veil') silverFall(scene,x,base+3.84,z+1.68,base-.31,0,5.3)
      batch(nook,true)
    } else if(nookKind==='torii_fox_niche'){
      for(const side of [-1,1]){
        const fox=group(nook,side*1.47,0,.1)
        pole(fox,0x918e75,0,.28,0,.52,.56)
        oval(fox,0xbbb9a2,0,1,0,.37,.65,.47)
        oval(fox,0xe6caa3,0,1.6,.14,.39,.32,.35)
        for(const s of [-1,1]) pole(fox,0xaf7850,s*.22,1.96,.12,.14,.43,.05,4)
        oval(fox,0xc55335,0,1.32,0,.4,.12,.5)
      }
      batch(nook,true)
    } else if(nookKind==='sky_astrolabe'){
      const h=archipelago.ground(x,z)
      for(let j=0;j<3;j++) {
        const disc=new THREE.Mesh(new THREE.TorusGeometry(1.72+j*.41,.065,5,36),gouache(j===1?0x649186:0xcd9950))
        disc.position.set(x,h+.13,z)
        disc.rotation.x=-Math.PI/2
        scene.add(disc)
      }
    } else if(nookKind==='bridge_arch' && site.id==='fruit-6'){
      for(const s of [-1,1]) pole(nook,0x835536,s*1.6,1.66,0,.23,3.34)
      box(nook,0xa37752,0,3.4,0,4.6,.42,3)
      batch(nook,true)
    }
    // Small opaque, depth-tested flame: no screen-space sprite or additive pass.
    const candle=oval(scene,new THREE.MeshBasicMaterial({color:0xffdc93}),x+.38,y-.22,z+.29,.055,.11,.055)
    candle.name='DewCandle'
    candle.visible=false
    const bx=x+offset.x,bz=z+offset.z
    let by=archipelago.ground(bx,bz,y+1)
    if(site.id==='fruit-2') {
      by=archipelago.ground(bx,bz+1)
      // Extend the cantilever beside the railing out to the guide's perch.
      box(scene,0x9d7143,bx,by-.18,bz+.62,1.6,.36,2.1)
    } else if(site.id==='fruit-13') by=archipelago.ground(bx,bz)
    else if(site.id==='fruit-12') by=archipelago.walkingSurface(bx,bz)
    if(by>0 && Math.abs(by-terrainHeight(bx,bz))<.001){
      const ground=meshHeight(scene,bx,bz)
      if(Number.isFinite(ground)) by=ground-.035
    }
    if(by<0) {
      const bed=Math.min(terrainHeight(bx,bz),meshHeight(scene,bx,bz))
      const depth=Number.isFinite(bed)?Math.max(1.34,1.4-bed):1.4-by
      pole(scene,0x726d57,bx,.12-depth*.5,bz,.97,depth,.84,8)
      rock(scene,0x726d57,bx,-.41,bz,1.08,.64,1.07)
      by=.16
    }
    const marker=group(scene,bx,by,bz)
    marker.name='Cairn'
    marker.userData.cutoff=56
    marker.rotation.y=Math.atan2(x-bx,z-bz)
    for(let j=0;j<3;j++) rock(marker,j===2?0x889349:0x86795d,.02*j,.14+.205*j,0,.43-j*.083,.15,.35-j*.056)
    rock(marker,0xc6ad7d,0,.68,.119,.12,.083,.38)
    batch(marker,true)
    const bird=sanctuaryAt(scene,'OrigamiGuideBird',bx,by+.95,bz,Math.atan2(bx-x,bz-z))
    bird.visible=false
    return {site,bird,marker,candle,bx,by,bz}
  })
  const teachers=leapGuides(scene)
  const wings=[...teachers,...guides].map(({bird})=>({
    bird,left:bird.getObjectByName('OrigamiWingL'),right:bird.getObjectByName('OrigamiWingR'),
  }))
  const monkeys=[[-113,-888,.33],[-109,-887,-1.14],[-111,-883.8,2.67],[-106.4,-881.4,-2.11]].map(([x,z,yaw])=>{
    const y=meshHeight(scene,x,z)-.04
    return {body:sanctuaryAt(scene,'SnowMonkey',x,y,z,yaw),y}
  })
  const fish=SKY_KOI_ORBITS.map((orbit,i)=>{
    const body=sanctuaryAt(scene,'SkyKoiSpirit',orbit.centerX,orbit.baseY,orbit.centerZ)
    body.scale.setScalar(orbit.lengthMeters/26)
    body.userData.noReflect=true
    body.userData.cutoff=960
    body.userData.moving=true
    if(orbit.id==='koi-upper') body.traverse(node=>{
      if(!(node instanceof THREE.Mesh) || !node.geometry.hasAttribute('color')) return
      node.geometry=node.geometry.clone()
      const colors=node.geometry.getAttribute('color'),positions=node.geometry.getAttribute('position')
      for(let vertex=0;vertex<colors.count;vertex++){
        const red=colors.getX(vertex), green=colors.getY(vertex), blue=colors.getZ(vertex)
        const fin=node.name==='SkyKoiMid_Pigment' && positions.getY(vertex)>2.6
        if(fin) colors.setXYZ(vertex,1,.84,.31)
        else if(blue>red*.79 && green>.045){
          const light=Math.min(1,.22+.96*Math.max(green,blue))
          colors.setXYZ(vertex,light,.24*light+.45*light*light,.035+.15*light*light)
        }
      }
      if(node.material instanceof THREE.ShaderMaterial){
        const source=node.material,gold=source.clone()
        gold.uniforms=source.uniforms
        gold.fragmentShader=`#define main paintKoi
          ${source.fragmentShader}
          #undef main
          void main(){
            paintKoi();
            float rim=1.-abs(dot(normalize(norm),normalize(cameraPosition-world)));
            float glint=pow(.5+.5*sin(time*2.4+dot(world,vec3(.54,.37,.26))),5.);
            float scale=smoothstep(.12,.72,pigment.r)*(.18+.38*rim*rim+.34*glint);
            gl_FragColor.rgb+=scale*vec3(1.,.53,.097);
          }`
        node.material=gold
      }
    })
    const tail=body.getObjectByName('SkyKoiTail'),mid=body.getObjectByName('SkyKoiMid')
    const dust=new THREE.InstancedMesh(new THREE.OctahedronGeometry(1),
      new THREE.MeshBasicMaterial({color:i?0xffcf62:0xc5eeff,transparent:true,opacity:i?.71:.42,depthWrite:false}),56)
    dust.name='SkyKoiStardust'
    dust.frustumCulled=false
    dust.userData.noReflect=true
    scene.add(dust)
    const calf=orbit.id==='koi-upper'?body.clone():undefined
    if(calf){
      calf.name='SkyKoiCalf'
      calf.scale.multiplyScalar(.42)
      scene.add(calf)
    }
    return {body,mid,tail,orbit,dust,calf,fin:calf?.getObjectByName('SkyKoiTail')}
  })
  const pose=new THREE.Object3D()
  const rotors=scene.getObjectsByProperty('name','PetalWheel')
  return (seconds:number, player:Position,rewards?:ReadonlySet<string>,awake?:ReadonlySet<string>,
    companion=false,returning=false)=>{
    ribbon(seconds,player,companion)
    const escort=companion && returning && player.y>14 && player.x> -800 && player.x<225 &&
      player.z>326 && player.z<817 && player.y>archipelago.walkingSurface(player.x,player.z)+5
    for(const rotor of rotors) rotor.rotation.z=seconds*(awake?.has('flower-1')?1.21:.33)
    for(const [i,{site,bird,marker,candle,bx,by,bz}] of guides.entries()){
      const remaining=!rewards?.has(site.id)
      const d=Math.hypot(player.x-site.x,player.z-site.z,player.y-site.y)
      marker.visible=remaining && d<52
      bird.visible=remaining && d<26
      candle.visible=remaining && d<6
      candle.scale.y=.1+.017*Math.sin(seconds*8+i)
      if(!bird.visible) continue
      const t=(seconds*.36+i*.483)%1,hop=Math.sin(Math.PI*t)**2
      const u=hop*.54
      bird.position.set(bx+(site.x-bx)*u,by+.93+(site.y-by)*u+1.39*hop+.07*Math.sin(seconds*6),bz+(site.z-bz)*u)
    }
    chimes(seconds)
    for(const teacher of teachers) teacher.update(seconds,player)
    for(const {bird,left,right} of wings) if(bird.visible && left && right){
      const flap=.24+.67*Math.sin(seconds*15+bird.position.x*.19)
      left.rotation.z=flap
      right.rotation.z=-flap
    }
    monkeys.forEach(({body:m,y},i)=>{
      m.position.y=y+(i===3?0:.026*Math.sin(seconds*1.44+i))
      m.rotation.z=.06*Math.sin(seconds*.95+i)
    })
    for(const {body,tail,mid,orbit,dust,calf,fin} of fish){
      const p=sampleSkyKoiPose(orbit,seconds)
      body.position.copy(p)
      dust.visible=body.visible=Math.hypot(p.x-player.x,p.z-player.z,p.y-player.y)<body.userData.cutoff
      if(calf){
        calf.visible=body.visible || escort
        if(escort){
          const a=seconds*.32
          calf.position.set(player.x+25*Math.cos(a),player.y+10+3*Math.sin(a*2),player.z-9+21*Math.sin(a))
          calf.rotation.set(.16*Math.cos(2*a),Math.PI-a,.27*Math.sin(a),'YXZ')
          if(fin) fin.rotation.y=.47*Math.sin(seconds*3.51)
        }
      }
      if(!body.visible) continue
      body.rotation.set(p.pitch,-p.yaw,.08*Math.sin(seconds*.74),'YXZ')
      if(calf && !escort){
        // Offset in the moving tangent frame, outside the parent's caudal fin.
        const side=8.46+.51*Math.cos(seconds*1.32), back=2.67+.39*Math.sin(seconds)
        // The little one surfaces over its parent's shoulder, clear of
        // both the temple eave at the south turn and the cloud tops.
        const lift=6.9+.46*Math.cos(seconds*.77)
        calf.position.set(p.x-back*Math.sin(p.yaw)+side*Math.cos(p.yaw),
          p.y+lift+.61*Math.sin(seconds*1.6),p.z+back*Math.cos(p.yaw)+side*Math.sin(p.yaw))
        calf.rotation.set(p.pitch+.12*Math.cos(seconds*1.6),-p.yaw+.13*Math.sin(seconds*1.32),
          .18*Math.sin(seconds*1.16),'YXZ')
        if(fin) fin.rotation.y=.43*Math.sin(seconds*3.87)
      }
      if(mid) mid.rotation.y=.105*Math.sin(seconds*2.3)
      if(tail) tail.rotation.y=.34*Math.sin(seconds*2.3-.94)
      for(let i=0;i<dust.count;i++){
        const history=CHIME_BOOST_CONFIG.koiHistorySeconds, offset=CHIME_BOOST_CONFIG.koiTailOffsetMeters
        const t=(i*.618+seconds/history)%1, q=sampleSkyKoiPose(orbit,seconds-history*t)
        pose.position.set(q.x-offset*Math.sin(q.yaw)+Math.sin(i*4.8+seconds)*t*4,
          q.y-offset*Math.sin(q.pitch)+2*t*Math.cos(i+seconds),q.z+offset*Math.cos(q.yaw)+3*t*Math.cos(i*5))
        pose.scale.set(.16,.15,.86).multiplyScalar((1-t)*(.7+.29*Math.sin(i+seconds*2)))
        pose.rotation.set(q.pitch,-q.yaw,0,'YXZ')
        pose.updateMatrix()
        dust.setMatrixAt(i,pose.matrix)
      }
      dust.instanceMatrix.needsUpdate=true
    }
  }
}

export function placeExpansion(scene: THREE.Scene) {
  const spirits=windSpirits(scene)
  pierJoinery(scene)
  const flip = festivalSideline(scene)
  const shoals = flyingFish(scene)
  lotusMargins(scene)
  lighthouseWalk(scene)
  const turnMill = windmillTower(scene)
  const booths = pavilions(scene), remember = commissionKeepsakes(scene)
  const autumnSteam = seasonalStops(scene)
  const bath=archipelago.inlandPools[0], steam=billowingMist('JigokudaniSteam',76,0xfffbf0,.43,0xffcc91)
  scene.add(steam.mesh)
  steam.mesh.boundingSphere=new THREE.Sphere(new THREE.Vector3(bath.x,bath.y+2,bath.z),12)
  const updatePot = curry(scene)
  const updateHillside = hillside(scene), spray = cascadeMist(scene)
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
    return { root, x, z, retreat: 0, buried: 0, side: 1 }
  })
  const lights = model('expansion', 'SeaFireflyCluster', scene)
  lights.userData.noReflect = true
  lights.position.set(seaArch.x, .26, seaArch.z)
  const liveSightings = trackAnimals(scene, crabs)
  const fireflies = creekFireflies(scene, liveSightings), fish = fishSilhouettes(scene, liveSightings)
  const glow = joint(lights, 'SeaFireflyCluster_PigmentGlow') as THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>
  const original = glow.material
  const emission = new THREE.Color()
  glow.material = new THREE.ShaderMaterial({
    name: original.name, vertexColors: original.vertexColors, side: original.side, defines: original.defines,
    vertexShader: original.vertexShader, fragmentShader: original.fragmentShader,
    uniforms: { ...original.uniforms, emissive: { value: emission } },
  })
  let previous = 0
  function update(seconds: number, focus: Point, player?: WildlifePlayer, guidingWindActive = false, bestRally = 0) {
    remember()
    flip(seconds, bestRally)
    shoals(seconds, focus)
    const dt = Math.max(0, seconds - previous)
    previous = seconds
    steam.mesh.visible=distance(bath,player??focus)<175 && Math.abs((player?.y??bath.y)-bath.y)<110
    if(steam.mesh.visible){
      for(let i=0;i<steam.mesh.count;i++){
        const t=(i*.618+seconds*(.21+.02*(i%4)))%1, a=i*2.4, r=.25+.67*((i*.379)%1)
        const low=i%3===0
        steam.puff(i,bath.x+6.7*r*Math.cos(a)+t*(.75+.56*Math.sin(seconds*.97+a)),
          bath.y+.12+t*(low?1.43:3.4+(i%5)*.54),bath.z+4.6*r*Math.sin(a)+.6*t*Math.cos(a+seconds),
          low?.64+t*1.14:.72+t*2.29,t)
      }
      steam.commit()
    }
    fireflies(seconds, player ?? focus, guidingWindActive)
    fish(seconds, player ?? focus)
    updatePot(seconds, focus)
    turnMill(seconds)
    booths.update(seconds, focus)
    autumnSteam(seconds, focus)
    updateHillside(seconds)
    spray(seconds, focus)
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
    const speed = player ? wildlifeSpeed(player) : 0
    crabs.forEach((crab, i) => {
      const { x, z, root } = crab
      const near = player && Math.hypot(player.x - x, player.z - z, (player.y ?? root.position.y) - root.position.y) < 3.5
      if (near && crab.retreat < .05) crab.side = player.x > x ? -1 : 1
      const rush = near && (speed > 4.5 || player.mode === 'air' || player.mode === 'glide')
      crab.retreat = THREE.MathUtils.damp(crab.retreat, near && speed > .28 ? 1 : 0, near && speed > .28 ? 7 : 1.55, dt)
      crab.buried = THREE.MathUtils.damp(crab.buried, rush && crab.retreat > .56 ? 1 : 0, rush ? 9 : 2.1, dt)
      const phase = seconds * 1.67 + i * 2.1
      const east = x + .62 * Math.sin(phase) * (1 - crab.retreat) + crab.side * crab.retreat * 1.07
      const south = z + .08 * Math.cos(phase)
      root.position.set(east, terrainHeight(east, south) + .016 * Math.abs(Math.sin(phase * 6)) - .36 * crab.buried, south)
      root.rotation.set(.09 * (i % 3), -.48 + i * .32, -.12 * (i % 3) + .044 * Math.sin(phase * 6))
      root.visible = distance(root.position, player ?? focus) < 35
    })
    lights.visible = daylight.state.fireflyGlow > .18 && distance(seaArch, player ?? focus) < 60
    if (!lights.visible) return
    const calling = guidingWindActive || (player?.song ?? 0) > .1
    const pulse = .5 + .5 * Math.sin(seconds * (calling ? 7.8 : 2.48))
    lights.position.y = .28 + .054 * Math.sin(seconds * 1.46)
    lights.scale.set(2.46 + .23 * pulse, 1.58 + .24 * pulse, 2.3)
    emission.setRGB(.16, .62, .92).lerp(daylight.state.fireflyTint, daylight.state.fireflyGlow)
      .multiplyScalar((.22 + pulse * .79) * (1 + daylight.state.fireflyGlow * 2.2))
  }
  return { liveSightings, update, spirits, ringGallery: booths.ringGallery }
}
