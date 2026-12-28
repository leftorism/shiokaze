import * as THREE from 'three'
import { joint, model } from '../render/models'
import { seaBreeze } from './breeze'
import { anchor, arch, sunbeams, buildings, sunflowerMeadow } from './islandLayout'
import { distance, terrainHeight } from './islandTerrain'
import type { Point, Position } from './islandTerrain'
import { daylight } from './daylightMoods'

export const camp = anchor(buildings.cave.x - 4.6, buildings.cave.z - 3.2)
const beach = anchor(16, 58)
const clearings = [
  { site: camp, radius: 3 },
  { site: beach, radius: 2.8 },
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
  const updatePot = curry(scene)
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
    root.position.copy(site)
    root.add(new THREE.Mesh(wingLight, halo))
    return { root, site, left: joint(root, 'ButterflyWingL'), right: joint(root, 'ButterflyWingR') }
  })
  const crabs = [-1.45, 0, 1.7].map((dx, i) => {
    const x = beach.x + dx, z = beach.z - i * .38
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
  function update(seconds: number, focus: Point) {
    updatePot(seconds, focus)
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
