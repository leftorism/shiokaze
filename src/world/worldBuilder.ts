import * as THREE from 'three'
import { seaBreeze } from './breeze'
import { breeze, mist, time } from '../render/pixelRenderer'
import { model } from '../render/models'
import type { PlayerPhysics } from '../player/playerPhysics'
import { atmosphere } from './atmosphere'
import { buildLand, portDetails, skyline, vegetation } from './landscape'
import { buildProps, buildSkiff } from './propBuilders'
import { batch, group, seeded } from './model'
import { buildings, sunbeams, winds } from './islandLayout'
import { placeGLBSceneUpgrade } from './glbSceneUpgrade'
import { daylight } from './daylightMoods'
import { nightLights } from './nightLights'
import { camp, placeExpansion } from './expansionScene'
import { distance, islands, smooth, terrainHeight } from './islandTerrain'
import type { Point, Position } from './islandTerrain'
import { finds } from '../game/expedition'
import type { Expedition } from '../game/expedition'
import { cones, shards } from '../game/trails'

function halo(color: number) {
  return new THREE.Mesh(new THREE.RingGeometry(.956, 1, 56), new THREE.MeshBasicMaterial({ color, side: THREE.DoubleSide, transparent: true, depthWrite: false }))
}

function windEffects(scene: THREE.Scene, props: ReturnType<typeof placeGLBSceneUpgrade>['props']) {
  for (const { site, root, shard } of props.pickups) {
    if (shard) continue
    const ring = halo(site.id === 'silver-2' ? 0x95ecff : 0xffd237)
    ring.rotation.x = 1.25
    ring.scale.setScalar(.56)
    root.add(ring)
  }
  const capacity = props.buds.length * 8 + winds.length * 16
  const geometry = new THREE.RingGeometry(.956, 1, 56)
  const alpha = new THREE.InstancedBufferAttribute(new Float32Array(capacity), 1).setUsage(THREE.DynamicDrawUsage)
  geometry.setAttribute('alpha', alpha)
  const material = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, side: THREE.DoubleSide, forceSinglePass: true,
    vertexShader: `attribute float alpha; varying vec4 tint;
      void main(){tint=vec4(instanceColor,alpha);gl_Position=projectionMatrix*modelViewMatrix*instanceMatrix*vec4(position,1.);}`,
    fragmentShader: `varying vec4 tint; void main(){gl_FragColor=tint;}`,
  })
  const rings = new THREE.InstancedMesh(geometry, material, capacity)
  rings.name = 'WindRings'
  rings.instanceMatrix.setUsage(THREE.DynamicDrawUsage)
  rings.frustumCulled = rings.visible = false
  rings.count = 0
  scene.add(rings)
  const transform = new THREE.Object3D(), budTint = new THREE.Color(0xf1ffdd), tunnelTint = new THREE.Color(0xa7fff2)
  function emit(radius: number, opacity: number, tint: THREE.Color) {
    transform.scale.setScalar(radius)
    transform.updateMatrix()
    rings.setMatrixAt(rings.count, transform.matrix)
    rings.setColorAt(rings.count, tint)
    alpha.setX(rings.count++, opacity)
  }
  const tunnels = winds.map(site => {
    const dx = site.to.x - site.x, dz = site.to.z - site.z
    return { site, dx, dz, yaw: Math.atan2(dx, dz) }
  })
  const waves = Array.from({ length: 3 }, () => halo(0xfff6a2))
  scene.add(...waves)
  function update(player: PlayerPhysics, seconds: number) {
    rings.count = 0
    for (const { site } of props.buds) {
      if (!player.awake.has(site.id)) continue
      for (let index = 0; index < 8; index++) {
        const phase = (index / 8 + seconds * .37) % 1
        transform.position.set(site.x, site.y + 1 + phase * player.flowerLift(site), site.z)
        transform.rotation.set(1.53 + Math.sin(seconds + index) * .16, 0, 0)
        emit(1.3 + phase * 1.8, .57 * (1 - phase), budTint)
      }
    }
    for (const { site, dx, dz, yaw } of tunnels) {
      if (!player.awake.has(site.id)) continue
      transform.rotation.set(0, yaw, 0)
      for (let index = 0; index < 16; index++) {
        const phase = (index / 16 + seconds * .16) % 1
        transform.position.set(site.x + dx * phase, site.y + 3, site.z + dz * phase)
        emit(2.4 + Math.sin(phase * 22) * .36, .53 * Math.sin(phase * Math.PI), tunnelTint)
      }
    }
    rings.visible = rings.count > 0
    if (rings.visible) {
      rings.instanceMatrix.needsUpdate = true
      rings.instanceColor!.needsUpdate = true
      alpha.needsUpdate = true
    }
    waves.forEach((ring, index) => {
      const phase = (1.6 - player.song - index * .21) / 1.18
      ring.visible = phase > 0 && phase < 1
      ring.rotation.x = 1.51
      ring.position.copy(player.songAt)
      ring.scale.setScalar(.2 + phase * 6.4)
      ring.material.opacity = .98 - phase
    })
  }
  return { rings, update }
}

function lightShaft(scene: THREE.Scene, site: Position) {
  const shaft = new THREE.Mesh(new THREE.CylinderGeometry(2.32, 3.45, 26, 24, 1, true), new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, side: THREE.DoubleSide, uniforms: { time, beamColor: daylight.uniforms.beamColor },
    vertexShader: `varying vec2 coord; varying vec3 normalV,eye;
      void main(){ coord=uv;normalV=normalMatrix*normal;
        vec4 view=modelViewMatrix*vec4(position,1.);eye=-view.xyz;gl_Position=projectionMatrix*view; }`,
    fragmentShader: `varying vec2 coord; varying vec3 normalV,eye;uniform float time;uniform vec3 beamColor;
      void main(){float fade=abs(dot(normalize(normalV),normalize(eye)));
        float ray=.82+.18*sin(75.*coord.x+time*.46);
        gl_FragColor=vec4(beamColor,.34*ray*fade*(1.-smoothstep(.48,1.,coord.y))*smoothstep(0.,.09,coord.y));}`,
  }))
  shaft.position.set(site.x + 2.8, site.y + 11.8, site.z)
  shaft.rotation.z = -.226
  scene.add(shaft)
}

function particles(scene: THREE.Scene) {
  const rand = seeded(883)
  const transform = new THREE.Object3D()
  const effects = (['spring', 'autumn', 'steam', 'foam'] as const).map(kind => {
    const floating = kind === 'spring' || kind === 'autumn'
    const base = floating ? islands[kind] : kind === 'steam' ? buildings.bath : { x: -68.6, z: -30 }
    const drops = Array.from({ length: floating ? 260 : 22 }, () => {
      const x = base.x + (rand() - .5) * (floating ? 38 : 3.8)
      const z = base.z + (rand() - .5) * (floating ? 38 : 3.8)
      return { x, z, y: kind === 'foam' ? 30 : terrainHeight(x, z), phase: rand(), speed: .65 + rand() * .7 }
    })
    const material = new THREE.MeshBasicMaterial({ color: kind === 'spring' ? 0xffd9ec : kind === 'autumn' ? 0xff681c : 0xfffff4, transparent: true, opacity: floating ? .95 : .22, depthWrite: false })
    const mesh = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(1, 0), material, drops.length)
    mesh.frustumCulled = false
    scene.add(mesh)
    return (seconds: number, songAt: Position, song: number) => {
      const air = seaBreeze(seconds)
      if (kind === 'steam') material.opacity = .09
      const gust = distance(base, songAt) < 33 ? song : 0
      drops.forEach((drop, index) => {
        const phase = (drop.phase + (floating ? air.travel * .29 : seconds * .37) * drop.speed) % 1
        const angle = seconds * drop.speed + index
        if (floating) {
          transform.position.set(drop.x + air.x * 2.4 + Math.sin(angle) * 1.45 + gust * Math.sin(index), drop.y + 8 * (1 - phase) + gust * 2, drop.z + air.z * 2 + Math.cos(angle))
          transform.scale.set(.096, .033, .16)
        } else if (kind === 'steam') {
          transform.position.set(drop.x + phase, drop.y + .36 + phase * 3, drop.z)
          transform.scale.setScalar(.48 * Math.sin(Math.PI * phase))
        } else {
          transform.position.set(-68.42 - .13 * phase, 39.36 - 9.1 * phase * phase, drop.z)
          transform.scale.set(.052, .07 + .61 * phase, .058)
        }
        transform.rotation.set(kind === 'foam' ? .045 * Math.sin(angle) : angle, 0, floating ? angle * 1.62 : 0)
        transform.updateMatrix()
        mesh.setMatrixAt(index, transform.matrix)
      })
      mesh.instanceMatrix.needsUpdate = true
    }
  })
  return effects
}

export function buildWorld() {
  const scene = new THREE.Scene()
  // Direct light only affects transparent glTF glass. Opaque models use gouache.
  const glint = new THREE.DirectionalLight(0xffecd2, 2.3)
  glint.position.set(5, 8, 3)
  scene.add(glint, new THREE.HemisphereLight(0xbceaff, 0xffd98a, 1.35))
  const ocean = atmosphere(scene)
  buildLand(scene)
  const structures = group(scene), scenery = group(scene)
  const { falls, chimeWind } = buildProps(structures, scene, scenery)
  batch(structures, true, true)
  portDetails(scenery)
  vegetation(scenery)
  skyline(scenery)
  batch(scenery, false, true)
  const skiff = buildSkiff(scene)
  const upgrade = placeGLBSceneUpgrade(scene, model, { finds, cones, shards })
  const expansion = placeExpansion(scene)
  const lights = nightLights(scene, camp)
  const wind = windEffects(scene, upgrade.props)
  const drifting = particles(scene)
  sunbeams.forEach(site => lightShaft(scene, site))
  function update(player: PlayerPhysics, seconds: number, camera: THREE.Camera, focus: Point, journey: Expedition, racing = false) {
    time.value = seconds
    lights(seconds)
    glint.position.copy(daylight.state.sunDirection)
    const air = seaBreeze(seconds)
    breeze.value.set(air.x, air.z)
    chimeWind(seconds)
    mist.value = smooth(67, 75, player.y) * (1 - smooth(88, 95, player.y))
    upgrade.update(seconds, player.songAt, player.song, {
      awake: player.awake, focus, rewards: journey.rewards, collected: journey.collected, opened: journey.opened,
      popAge: (pile, now) => journey.popAge(pile, now),
    })
    expansion.update(seconds, focus, journey.almanac, racing)
    falls.scale.x = 1 + Math.sin(seconds * 3) * .07
    const boat = player.boat
    skiff.position.set(boat.x, player.riding ? 0 : .048 * Math.sin(seconds * 2), boat.z)
    skiff.rotation.set(0, -boat.yaw, Math.sin(seconds * 1.6) * .029, 'YXZ')
    wind.update(player, seconds)
    ocean(boat, camera)
    for (const update of drifting) update(seconds, player.songAt, player.song)
  }
  return { scene, props: upgrade.props, factory: upgrade.factory, liveSightings: expansion.liveSightings, windRings: wind.rings, update }
}
