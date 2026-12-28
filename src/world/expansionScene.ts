import * as THREE from 'three'
import { noiseGLSL } from '../render/pixelRenderer'
import { joint, model } from '../render/models'
import { seaBreeze } from './breeze'
import { anchor, arch as seaArch, sunbeams, buildings, docks, sunflowerMeadow } from './islandLayout'
import { distance, road, terrainHeight, validateGrounding } from './islandTerrain'
import type { Point, Position } from './islandTerrain'
import { daylight } from './daylightMoods'
import * as archipelago from './archipelagoV2'
import { batch, beam, group, oval, part, pole, sheet, type XYZ } from './model'

const arch = archipelago as Record<string, any>
type Site = Position & { yaw: number }
type Ledge = Site & { climbHeight: number; label: string }
const waysideSpouts: Site[] = arch.waysideSpouts ?? []
const hikerCamps: Site[] = arch.hikerCamps ?? []
const cliffLedges: Ledge[] = arch.cliffLedges ?? []

export const camp = anchor(buildings.cave.x - 4.6, buildings.cave.z - 3.2)
const beach = anchor(16, 58)
// Find a level patch of sand beside each landfall, off the boarding lane.
const harbors = docks.map(dock => {
  let score = Infinity, rack = anchor(dock.x + 6, dock.start)
  for (let dx = 4.8; dx <= 12; dx += .5) for (let inland = 0; inland <= 6; inland += .5) {
    const x = dock.x + dx, z = dock.start - dock.direction * inland
    const ground = validateGrounding(x, z, 1.57, .22)
    if (ground.minY < .35 || road(x, z).distance < 2.7 || distance({ x, z }, buildings.post) < 7.5) continue
    const cost = ground.drop * 10 + Math.abs(dx - 6) * .27 + Math.abs(inland - 1) * .24
    if (cost < score) {
      score = cost
      rack = { x, z, y: ground.minY - .016 }
    }
  }
  const drift = anchor(dock.x - 5.1, dock.start - dock.direction * 1.65)
  return { rack, drift, direction: dock.direction }
})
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

function curry(scene: THREE.Scene) {
  const pot = model('expansion', 'CampfirePot', scene)
  pot.userData.noReflect = true
  pot.position.copy(camp)
  const { mesh: steam, puff, commit } = billowingMist('CurrySteam', 12, 0xfff9df, .29)
  steam.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 2.5, 0), 3)
  pot.add(steam)
  return (seconds: number, focus: Point) => {
    pot.visible = distance(camp, focus) < 85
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
    const moss = model('flora', 'MossRock', root)
    moss.position.set(-.78, -.1, .46)
    moss.scale.setScalar(.42)
  }
  for (const site of hikerCamps) {
    const root = group(scene, site.x, site.y, site.z)
    root.name = 'HikerCamp'
    root.userData.noReflect = true
    root.rotation.y = site.yaw
    const logs = group(root)
    for (const [x, z, h] of [[-.64, .47, .43], [.68, .16, .51], [.14, -.91, .35]]) {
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
    fish.rotation.y = direction < 0 ? Math.PI - .15 : .15
    fish.scale.setScalar(.83)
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

export function placeExpansion(scene: THREE.Scene) {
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
  return { liveSightings: trackAnimals(scene), update }
}
