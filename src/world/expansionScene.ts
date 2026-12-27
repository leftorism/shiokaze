import * as THREE from 'three'
import { almanacNeighbors, riddleBottles, treasureRiddles } from '../game/almanacAndRiddles'
import type { AlmanacAndRiddles, Observation, Sighting } from '../game/almanacAndRiddles'
import { joint, model } from '../render/models'
import { seaBreeze } from './breeze'
import { anchor, arch, sunbeams, trialSigns } from './islandLayout'
import { distance, terrainHeight } from './islandTerrain'
import type { Point } from './islandTerrain'
import { daylight } from './daylightMoods'

// The western arch foot is centred at (-3.25, -119) and extends 2.5 m seaward.
export const camp = anchor(-4.48, -121.45)
const clearings = [
  // Keep the view into the cove clear from the narrow western strand.
  { site: { x: -8.2, z: -119.6 }, radius: 7.6 },
  ...Object.values(almanacNeighbors).map(site => ({ site, radius: site.id === 'Hana' ? 2.55 : 1.55 })),
  ...[...treasureRiddles, ...riddleBottles, camp].map(site => ({ site, radius: 1.35 })),
  { site: { x: 42.4, z: 60.5 }, radius: 2.8 },
]
export function clearForExpansion(point: Point) {
  return clearings.some(({ site, radius }) => Math.abs(site.x - point.x) < radius && distance(site, point) < radius)
}

// Each animal is a direct child of the world. Bind once to its moving position
// so reading the journal never requires traversing or copying a frame of actors.
const animals = new Map<string, Observation>([
  ['Seagull', 'gull'], ['CalicoCat', 'calico'], ['OnsenCapybara', 'capybara'], ['ShimaEnaga', 'tit'],
  ['KoiFish', 'koi'], ['CloudButterfly', 'butterfly'], ['HermitCrab', 'crab'], ['SeaFireflyCluster', 'firefly'],
])
function trackAnimals(scene: THREE.Scene) {
  const live: Sighting[] = []
  for (const { name, position } of scene.children) {
    const id = animals.get(name)
    if (id) live.push({ id, get x() { return position.x }, get y() { return position.y }, get z() { return position.z } })
  }
  return live
}

// kit_props exports the chest as one indexed mesh. Separate whole connected
// pieces at its brass seam, keeping the cords and escutcheon on the base.
// One shared pair of index buffers serves all four chests. Leave the cave's
// static chest and the original vertex buffers untouched.
function hingedChest() {
  const root = model('props', 'TreasureChest')
  const body = joint(root, 'TreasureChest_Pigment') as THREE.Mesh
  const geometry = body.geometry, indices = geometry.index!.array
  const position = geometry.getAttribute('position')
  const shell = Uint32Array.from({ length: position.count }, (_, i) => i)
  function find(i: number) {
    while (shell[i] !== i) i = shell[i] = shell[shell[i]]
    return i
  }
  for (let i = 0; i < indices.length; i += 3) {
    const a = find(indices[i])
    shell[find(indices[i + 1])] = a
    shell[find(indices[i + 2])] = a
  }
  const fixed = new Set<number>()
  for (let i = 0; i < position.count; i++) {
    if (position.getY(i) < .593 || Math.abs(position.getZ(i)) > .492) fixed.add(find(i))
  }
  const base: number[] = [], vault: number[] = []
  for (const vertex of indices) (fixed.has(find(vertex)) ? base : vault).push(vertex)
  function part(index: number[]) {
    const piece = new THREE.BufferGeometry().setIndex(index)
    for (const [name, attr] of Object.entries(geometry.attributes)) piece.setAttribute(name, attr)
    return piece
  }
  const hinge = new THREE.Group(), lid = body.clone()
  body.geometry = part(base)
  lid.geometry = part(vault)
  hinge.name = 'ChestHinge'
  lid.name = 'ChestLid'
  hinge.position.set(0, .594, -.486)
  lid.position.copy(hinge.position).negate()
  hinge.add(lid)
  root.add(hinge)
  return root
}

function treasures(scene: THREE.Scene) {
  const template = hingedChest()
  const halo = new THREE.PlaneGeometry(3.6, 3.6)
  const boxes = treasureRiddles.map(site => {
    const root = template.clone()
    root.position.copy(site)
    root.rotation.y = [0, Math.PI, -.48, -1.4][site.id - 1]
    root.visible = false
    const light = new THREE.Mesh(halo, new THREE.ShaderMaterial({
      uniforms: { glow: { value: 0 } },
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
      vertexShader: `varying vec2 coord;
        void main(){
          coord=uv*2.-1.;
          vec4 eye=modelViewMatrix*vec4(0.,0.,0.,1.);
          eye.xy+=position.xy;
          gl_Position=projectionMatrix*eye;
        }`,
      fragmentShader: `varying vec2 coord; uniform float glow;
        void main(){
          float r=length(coord);
          float flare=pow(max(0.,1.-r),2.);
          gl_FragColor=vec4(1.,.65,.11,glow*(flare+.3*exp(-80.*abs(r-.62))));
        }`,
    }))
    light.name = 'TreasureGlow'
    light.position.y = .87
    root.add(light)
    scene.add(root)
    return { root, site, hinge: joint(root, 'ChestHinge'), light }
  })
  const bottles = riddleBottles.map(site => {
    const root = model('expansion', 'DriftBottle', scene)
    root.position.copy(site)
    return { root, site }
  })
  return (seconds: number, focus: Point, book: AlmanacAndRiddles) => {
    for (const { root, site } of bottles) {
      root.visible = !book.clues.has(site.id) && distance(site, focus) < 50
      root.rotation.z = -.21 + .066 * Math.sin(seconds * 1.8 + site.id)
      root.position.y = site.y + .045 + .015 * Math.sin(seconds * 2.4)
    }
    for (const { root, site, hinge, light } of boxes) {
      const pose = book.chestPose(site.id, seconds)
      root.visible = !!pose && distance(site, focus) < 65
      if (!pose || !root.visible) continue
      root.position.y = site.y + pose.offsetY
      hinge.rotation.x = -pose.lidRadians
      light.visible = pose.glow > 0
      light.material.uniforms.glow.value = pose.glow
    }
  }
}

function curry(scene: THREE.Scene) {
  const pot = model('expansion', 'CampfirePot', scene)
  pot.position.copy(camp)
  const steam = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(1), new THREE.MeshBasicMaterial({
    color: 0xfff9df, transparent: true, opacity: .16, depthWrite: false,
  }), 12)
  steam.name = 'CurrySteam'
  steam.instanceMatrix.setUsage(THREE.DynamicDrawUsage)
  steam.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 2.5, 0), 3)
  pot.add(steam)
  const puff = new THREE.Object3D()
  return (seconds: number, focus: Point) => {
    pot.visible = distance(camp, focus) < 85
    if (!pot.visible) return
    const air = seaBreeze(seconds)
    for (let i = 0; i < steam.count; i++) {
      const age = (i / steam.count + seconds * .36) % 1, phase = i * 2.4 + seconds * 2
      puff.position.set(.14 * Math.cos(phase) + 1.85 * age * age * air.x, .96 + 3.1 * age,
        .14 * Math.sin(phase) + 1.85 * age * age * air.z)
      puff.scale.setScalar((.12 + age * .33) * Math.sin(Math.PI * age))
      puff.updateMatrix()
      steam.setMatrixAt(i, puff.matrix)
    }
    steam.instanceMatrix.needsUpdate = true
  }
}

export function placeExpansion(scene: THREE.Scene) {
  const updateTreasures = treasures(scene), updatePot = curry(scene)
  const buoy = model('expansion', 'RegattaBuoy', scene)
  buoy.position.set(trialSigns.regatta.x + 1.62, 0, trialSigns.regatta.z + 1.2)
  const start = model('props', 'ChimeStand', scene)
  start.position.copy(trialSigns.skyglide)
  start.rotation.y = -.21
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
  const butterflies = [anchor(-7, 0), ...sunbeams].map(site => {
    const root = model('expansion', 'CloudButterfly', scene)
    root.position.copy(site)
    root.add(new THREE.Mesh(wingLight, halo))
    return { root, site, left: joint(root, 'ButterflyWingL'), right: joint(root, 'ButterflyWingR') }
  })
  const crabs = [[41.35, 59.9], [42.55, 60.7], [43.4, 61.75]].map(([x, z]) => {
    const root = model('expansion', 'HermitCrab', scene)
    root.position.copy(anchor(x, z))
    return { root, x, z }
  })
  const lights = model('expansion', 'SeaFireflyCluster', scene)
  lights.position.set(arch.x, .26, arch.z)
  const glow = joint(lights, 'SeaFireflyCluster_PigmentGlow') as THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>
  const original = glow.material
  const emission = new THREE.Color()
  glow.material = new THREE.ShaderMaterial({
    name: original.name, vertexColors: original.vertexColors, side: original.side, defines: original.defines,
    vertexShader: original.vertexShader, fragmentShader: original.fragmentShader,
    uniforms: { ...original.uniforms, emissive: { value: emission } },
  })
  function update(seconds: number, focus: Point, book: AlmanacAndRiddles, racing: boolean) {
    updateTreasures(seconds, focus, book)
    updatePot(seconds, focus)
    buoy.visible = !racing && distance(buoy.position, focus) < 80
    start.visible = !racing && distance(start.position, focus) < 85
    buoy.rotation.set(.035 * Math.sin(seconds), -.36, .052 * Math.cos(seconds * 1.6))
    buoy.position.y = .064 * Math.sin(seconds * 1.37)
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
      root.rotation.set(.09 * i, -.48 + i * .32, -.12 * i + .044 * Math.sin(phase * 6))
      root.visible = distance(root.position, focus) < 35
    })
    const pulse = .5 + .5 * Math.sin(seconds * 2.48)
    lights.visible = distance(arch, focus) < 60
    lights.position.y = .28 + .054 * Math.sin(seconds * 1.46)
    lights.scale.set(2.46 + .23 * pulse, 1.58 + .24 * pulse, 2.3)
    emission.setRGB(.16, .62, .92).lerp(daylight.state.fireflyTint, daylight.state.fireflyGlow)
      .multiplyScalar((.22 + pulse * .79) * (1 + daylight.state.fireflyGlow * 2.2))
  }
  return { liveSightings: trackAnimals(scene), update }
}
