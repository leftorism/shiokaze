import * as THREE from 'three'
import { seaBreeze } from './breeze'
import { breeze, gouache, mist, time } from '../render/pixelRenderer'
import { joint, model } from '../render/models'
import type { PlayerPhysics } from '../player/playerPhysics'
import { atmosphere } from './atmosphere'
import { buildLand, portDetails, skyline, vegetation, windPennant } from './landscape'
import { buildProps, buildSkiff, estuaryTiers, onsenSource, springSource } from './propBuilders'
import { batch, beam, box, group, oval, pole, seeded, sheet } from './model'
import { anchor, buildings, docks, easels, homewardRings, lookout, sunbeams, teaSeat, winds } from './islandLayout'
import { placeGLBSceneUpgrade } from './glbSceneUpgrade'
import { daylight } from './daylightMoods'
import { nightLights } from './nightLights'
import { camp, placeExpansion } from './expansionScene'
import { CLOUD_LINE, FOG_LINE, distance, islands, smooth, terrainHeight, validateGrounding, waterfallTiers } from './islandTerrain'
import type { Point, Position } from './islandTerrain'
import { finds } from '../game/expedition'

function halo(color: number) {
  return new THREE.Mesh(new THREE.RingGeometry(.956, 1, 56), new THREE.MeshBasicMaterial({ color, side: THREE.DoubleSide, transparent: true, depthWrite: false }))
}

function windEffects(scene: THREE.Scene, props: ReturnType<typeof placeGLBSceneUpgrade>['props']) {
  for (const { root } of props.pickups) {
    const ring = halo(0xffd237)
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
  const effects = (['spring', 'autumn', 'steam'] as const).map(kind => {
    const floating = kind === 'spring' || kind === 'autumn'
    const base = floating ? islands[kind] : buildings.bath
    const drops = Array.from({ length: floating ? 260 : 36 }, (_, i) => {
      const source = !floating && i >= 22
      const origin = source ? onsenSource : base, spread = source ? 1.32 : floating ? 38 : 3.8
      const x = origin.x + (rand() - .5) * spread
      const z = origin.z + (rand() - .5) * spread
      const y = source ? Math.max(onsenSource.y, buildings.bath.y + 1.48) : terrainHeight(x, z)
      return { x, z, y, phase: rand(), speed: .65 + rand() * .7 }
    })
    const material = new THREE.MeshBasicMaterial({ color: kind === 'spring' ? 0xffd9ec : kind === 'autumn' ? 0xff681c : 0xfffff4, transparent: true, opacity: floating ? .95 : .22, depthWrite: false })
    const mesh = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(1, 0), material, drops.length)
    mesh.name = 'Particles-' + kind
    const box = new THREE.Box3()
    for (const drop of drops) box.expandByPoint(new THREE.Vector3().copy(drop))
    box.min.addScalar(floating ? -6 : -.6)
    box.max.add(floating ? new THREE.Vector3(6, 12, 6) : new THREE.Vector3(1.6, 4, .6))
    mesh.boundingSphere = box.getBoundingSphere(new THREE.Sphere())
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
        } else {
          transform.position.set(drop.x + phase, drop.y + .36 + phase * 3, drop.z)
          transform.scale.setScalar(.48 * Math.sin(Math.PI * phase))
        }
        transform.rotation.set(angle, 0, floating ? angle * 1.62 : 0)
        transform.updateMatrix()
        mesh.setMatrixAt(index, transform.matrix)
      })
      mesh.instanceMatrix.needsUpdate = true
    }
  })
  const impacts = [...waterfallTiers, ...estuaryTiers].map(t => t.foot).concat(springSource)
  const spray = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(1, 0),
    new THREE.MeshBasicMaterial({ color: 0xedffff, transparent: true, depthWrite: false, opacity: .59 }), impacts.length * 32)
  spray.name = 'WaterfallSpray'
  spray.instanceMatrix.setUsage(THREE.DynamicDrawUsage)
  const bounds = new THREE.Box3()
  for (const foot of impacts) bounds.expandByPoint(new THREE.Vector3().copy(foot))
  spray.boundingSphere = bounds.expandByScalar(4).getBoundingSphere(new THREE.Sphere())
  scene.add(spray)
  effects.push(seconds => {
    for (let i = 0; i < spray.count; i++) {
      const foot = impacts[i % impacts.length], spring = foot === springSource
      const t = (seconds * (1.14 + .19 * Math.sin(i)) + .618 * i) % 1
      const a = i * 2.4, r = spring ? .18 + .83 * t : 1 + t
      const lift = (spring ? 2.2 : 4) * t * (1 - t) * (.74 + .32 * Math.sin(i))
      transform.position.set(foot.x + r * Math.cos(a), foot.y + lift, foot.z + r * Math.sin(a))
      transform.scale.setScalar(.025 + (spring ? .058 : .087) * Math.sin(t * Math.PI))
      transform.updateMatrix()
      spray.setMatrixAt(i, transform.matrix)
    }
    spray.instanceMatrix.needsUpdate = true
  })
  return effects
}

export interface WorldStoryState {
  summitChimeHung?: boolean
  homecoming?: boolean
  rallyBanner?: boolean
  fisheryCurtain?: boolean
  yunParasol?: boolean
  momoBrave?: boolean
  acheVane?: boolean
  liyinChimes?: boolean
}

export interface WorldOptions extends WorldStoryState {
  onOarDip?: () => void
}
type Journey = WorldStoryState & { worldStory?: WorldStoryState; rewards?: ReadonlySet<string> }

function animateSkiff(root: THREE.Object3D, state: { paddlePhase: number; grips: { L: THREE.Vector3; R: THREE.Vector3 } }, onOarDip?: () => void) {
  const mixer = new THREE.AnimationMixer(root)
  function action(name: string) {
    const clip = THREE.AnimationClip.findByName(root.animations, name)
    if (!clip) throw new Error(`缺少邮船动作 ${name}`)
    return mixer.clipAction(clip).play()
  }
  const row = action('Row'), stow = action('Stow'), wind = action('Wind')
  const oars = ['OarL', 'OarR'].map(name => joint(root, name) as THREE.Mesh)
  const drips = ['DripL', 'DripR'].map(name => joint(root, name))
  const cloth = joint(root, 'SailCloth') as THREE.Mesh
  // Mirror the stroke about each rowlock when backing up. Preserve the
  // recovery timing so the sprays still fall off the emerging blades.
  const reverseClip = row.getClip().clone()
  for (const track of reverseClip.tracks) {
    const v = track.values
    if (track.name.endsWith('.quaternion')) {
      for (let i = 0; i < v.length; i += 4) { v[i] *= -1; v[i + 1] *= -1 }
    } else if (track.name.endsWith('.position')) {
      for (let i = 2; i < v.length; i += 3) v[i] = 2 * oars[0].position.z - v[i]
    }
  }
  const back = mixer.clipAction(reverseClip).play()
  const blades = oars.map(oar => {
    const blade = oar.geometry.getAttribute('position'), ends: THREE.Vector3[] = []
    for (let i = 0; i < blade.count; i++) {
      if (Math.abs(blade.getX(i)) > 1.8) ends.push(new THREE.Vector3().fromBufferAttribute(blade, i))
    }
    return { oar, ends }
  })
  const point = new THREE.Vector3()
  let last: number | undefined, furled = 1, stowed = 1, reverse = 0, phase = 0, immersed = false
  return (seconds: number, speed: number, sailing: boolean, rowing: boolean) => {
    const dt = last === undefined ? 0 : Math.max(0, seconds - last)
    const move = (value: number, target: number, rate: number) =>
      last === undefined ? target : THREE.MathUtils.clamp(target, value - dt * rate, value + dt * rate)
    stowed = move(stowed, Number(!rowing), rowing ? 3.4 : 1 / stow.getClip().duration)
    furled = move(furled, Number(!sailing), 1.25)
    reverse = move(reverse, Number(speed < 0), 4)
    last = seconds
    if (rowing) phase = (phase + dt * (.84 + .146 * Math.abs(speed))) % row.getClip().duration
    state.paddlePhase = phase * Math.PI * 2 / row.getClip().duration
    row.time = back.time = phase
    const windWeight = smooth(.72, 1, stowed) * (1 - furled)
    const tuck = smooth(0, .48, stowed)
    row.setEffectiveWeight((1 - tuck) * (1 - reverse))
    back.setEffectiveWeight((1 - tuck) * reverse)
    stow.time = stowed * stow.getClip().duration
    stow.setEffectiveWeight(tuck - windWeight)
    wind.time = seconds % wind.getClip().duration
    wind.setEffectiveWeight(windWeight)
    mixer.update(0)
    // Wind animates SailMast and the inflated cloth. The rowing and dock
    // states share a half-reefed sail even though the oars have different poses.
    cloth.morphTargetInfluences![0] = furled
    if (furled > 0) cloth.scale.set(1 - .053 * furled, 1 - .357 * furled, 1 - .431 * furled)
    for (const drip of drips) drip.visible = rowing && drip.scale.x > .015 && stowed < .02
    // Detect the first actual water contact of the pair, including hull roll.
    root.updateMatrix()
    for (const [i, oar] of oars.entries()) {
      oar.updateMatrix()
      const grip = i ? state.grips.R : state.grips.L
      grip.set(i ? -.71 : .71, 0, 0).applyMatrix4(oar.matrix).applyMatrix4(root.matrix)
    }
    const wet = rowing && blades.some(({ oar, ends }) => {
      return ends.some(tip => point.copy(tip).applyMatrix4(oar.matrix).applyMatrix4(root.matrix).y <= 0)
    })
    if (wet && !immersed) onOarDip?.()
    immersed = wet
  }
}

function storyScenery(scene: THREE.Scene, sketches: THREE.Object3D[]) {
  const beacons = homewardRings.map((p, i) => {
    const from = homewardRings[i - 1] ?? buildings.tower
    const ring = halo(0xffda67)
    ring.name = 'HomewardRing' + (i + 1)
    ring.position.copy(p)
    ring.rotation.y = Math.atan2(p.x - from.x, p.z - from.z)
    ring.scale.setScalar(i === 4 ? 2.9 : 9)
    const glow = halo(0xffe8a4)
    glow.scale.setScalar(1.055)
    glow.material.blending = THREE.AdditiveBlending
    ring.add(glow)
    const bell = model('landmarks', 'EdoChime', ring)
    bell.position.y = .97
    bell.scale.setScalar(.32)
    scene.add(ring)
    return { ring, glow, bell }
  })
  const summit = joint(scene, 'Belfry'), bronze = joint(summit, 'GreatBell')
  const festival = group(summit, 0, bronze.position.y, 0)
  festival.name = 'SummitChime'
  const main = model('landmarks', 'EdoChime', festival)
  main.scale.setScalar(1.76)
  const strip = joint(main, 'Tanzaku')
  strip.scale.y = 1.38
  const paper = joint(strip, 'Tanzaku_Pigment') as THREE.Mesh
  paper.material = gouache(0xed381c)

  // The parasol asset includes the tea tray, kettle, cups and red cushions.
  const teaSite = teaSeat
  const tea = group(scene, teaSite.x, teaSite.y, teaSite.z)
  tea.name = 'YunTea'
  if (validateGrounding(teaSite.x, teaSite.z, 1.2, .2).ok) {
    const parasol = model('architecture', 'NodateParasol', tea)
    parasol.rotation.y = -.6
    parasol.scale.setScalar(.84)
  }

  const easel = sketches.find(node => distance(node.position, easels[1]) < .1)
  const rail = anchor(lookout.x + lookout.width / 2 - .96, lookout.z - .76)
  const railSafe = validateGrounding(rail.x, rail.z, .82, .22).ok
  const mill = buildings.mill
  const vane = group(scene, mill.x - 1.6, mill.y + 5.8, mill.z)
  vane.name = 'AcheVane'
  pole(vane, 0x976135, 0, .97, 0, .073, 2.16)
  const rotor = group(vane, 0, 1.88, .16)
  rotor.name = 'BambooRotor'
  for (let i = 0; i < 6; i++) {
    const blade = group(rotor)
    blade.rotation.z = i * Math.PI / 3
    beam(blade, 0xd89f4c, [0, 0, 0], [0, 1.17, 0], .034)
    sheet(blade, i % 2 ? 0xffc247 : 0xaad349, [[0, .11, 0], [0, 1.18, 0], [.36, 1, .15], [.24, .39, .12]], [0, 1, 2, 0, 2, 3])
  }
  oval(rotor, 0xd14b1f, 0, 0, .09, .16, .16, .15)
  batch(rotor, true)

  const blue = group(scene)
  blue.name = 'LiyinChimes'
  const pier = docks[0], glass = buildings.glass
  const tint = new THREE.MeshStandardMaterial({ color: 0x198bda, emissive: 0x128adf, emissiveIntensity: .92,
    transparent: true, opacity: .88, depthWrite: false, side: THREE.DoubleSide })
  const chains: THREE.Object3D[] = []
  for (const [x, y, z] of [[glass.x, glass.y + 3.37, glass.z + 3.12], [pier.x, buildings.post.y + 3.9, pier.start]]) {
    if (!validateGrounding(x, z, .55, .22).ok) continue
    if (x === pier.x) {
      for (const side of [-1, 1]) pole(blue, 0x864b31, x + side * 1.91, y - 1.99, z, .087, 4.04)
    }
    beam(blue, 0x8b5132, [x - 2.1, y, z], [x + 2.1, y, z], .067)
    for (let i = -2; i <= 2; i++) {
      const bell = model('landmarks', 'EdoChime', blue)
      bell.position.set(x + i * .75, y, z)
      bell.scale.setScalar(.63 + .064 * Math.cos(i * 3))
      const glassMesh = joint(bell, 'EdoChime_Glass') as THREE.Mesh
      glassMesh.material = tint
      chains.push(bell)
    }
  }

  const { court, fishery } = buildings
  const banner = group(scene, court.x - 6.85, court.y, court.z - 3.8)
  banner.name = 'RallyBanner'
  pole(banner, 0xa06032, 0, 1.92, 0, .067, 3.93)
  const flag = group(banner, 0, 3.76, 0)
  sheet(flag, 0xe8391f, [[0, 0, 0], [1.95, 0, 0], [1.55, -.5, 0], [1.95, -1, 0], [0, -1, 0]], [0, 1, 2, 0, 2, 4, 2, 3, 4])
  oval(flag, 0xffcf46, .71, -.5, 0, .32, .32, .044)
  const curtain = group(scene, fishery.x, fishery.y + 3.23, fishery.z + 3.16)
  curtain.name = 'FisheryCurtain'
  beam(curtain, 0x85462b, [-1.84, 0, 0], [1.84, 0, 0], .048)
  const panels = [-1, 0, 1].map(i => {
    const panel = group(curtain, i * 1.08, 0, 0)
    box(panel, 0xffeed1, 0, -.58, 0, 1.035, 1.16, .027)
    oval(panel, 0x235f78, .078, -.56, .02, .32, .17, .028)
    sheet(panel, 0x235f78, [[-.19, -.56, .023], [-.4, -.39, .023], [-.4, -.73, .023]], [0, 1, 2])
    oval(panel, 0xffedcb, .23, -.52, .05, .035, .035, .018)
    batch(panel)
    return panel
  })
  return (seconds: number, story: WorldStoryState) => {
    const wind = seaBreeze(seconds)
    beacons.forEach(({ ring, glow, bell }, i) => {
      ring.visible = !!story.summitChimeHung && !story.homecoming
      if (!ring.visible) return
      const pulse = Math.sin(seconds * 2 - i)
      ring.material.opacity = .76 + .13 * pulse
      glow.material.opacity = .31 + .18 * pulse
      bell.rotation.z = .18 * pulse
    })
    festival.visible = !!story.summitChimeHung
    bronze.visible = !festival.visible
    festival.rotation.z = .13 * wind.x * Math.sin(seconds * 2.6)
    strip.rotation.set(-.41 * wind.z, Math.sin(seconds * 2.2) * .28, wind.x * (.4 + .23 * Math.sin(seconds * 3)))
    tea.visible = !!story.yunParasol
    const brave = story.momoBrave && railSafe
    if (easel) {
      easel.position.copy(brave ? rail : easels[1])
      easel.rotation.y = brave ? -Math.PI / 2 : 0
    }
    vane.visible = !!story.acheVane
    rotor.rotation.z = seconds * 7 + 5 * wind.travel
    blue.visible = !!story.liyinChimes
    if (blue.visible) chains.forEach((bell, i) => {
      bell.rotation.z = wind.x * (.31 + .21 * Math.sin(seconds * 3.3 + i * .84))
      bell.rotation.x = -.28 * wind.z
    })
    banner.visible = !!story.rallyBanner
    flag.rotation.y = -.24 * wind.z + .14 * Math.sin(seconds * 4)
    curtain.visible = !!story.fisheryCurtain
    panels.forEach((panel, i) => { panel.rotation.x = -.09 - wind.z * (.19 + .13 * Math.sin(seconds * 3 + i)) })
  }
}

export function buildWorld(options: WorldOptions = {}) {
  const scene = new THREE.Scene()
  // Direct light only affects transparent glTF glass. Opaque models use gouache.
  const glint = new THREE.DirectionalLight(0xffecd2, 2.3)
  glint.position.set(5, 8, 3)
  scene.add(glint, new THREE.HemisphereLight(0xbceaff, 0xffd98a, 1.35))
  const ocean = atmosphere(scene)
  buildLand(scene)
  const structures = group(scene), scenery = group(scene)
  const { chimeWind } = buildProps(structures, scene, scenery)
  batch(structures, true, true)
  portDetails(scenery)
  vegetation(scene)
  skyline(scenery)
  batch(scenery, false, true)
  const pennant = windPennant(scene)
  const skiff = buildSkiff(scene)
  const skiffState = { paddlePhase: 0, grips: { L: new THREE.Vector3(), R: new THREE.Vector3() } }
  const row = animateSkiff(skiff, skiffState, options.onOarDip)
  skiff.position.set(docks[0].berth.x, 0, docks[0].berth.z)
  skiff.rotation.y = -Math.PI
  row(0, 0, false, false)
  const upgrade = placeGLBSceneUpgrade(scene, model, { finds })
  const storySceneryUpdate = storyScenery(scene, upgrade.props.sketches)
  storySceneryUpdate(0, options)
  const expansion = placeExpansion(scene)
  const lights = nightLights(scene, camp)
  const wind = windEffects(scene, upgrade.props)
  const drifting = particles(scene)
  sunbeams.forEach(site => lightShaft(scene, site))
  function update(player: PlayerPhysics, seconds: number, camera: THREE.Camera, focus: Point, journey: Journey = {}) {
    storySceneryUpdate(seconds, { ...options, ...(journey.worldStory ?? journey) })
    pennant(seconds)
    time.value = seconds
    lights(seconds)
    glint.position.copy(daylight.state.sunDirection)
    const air = seaBreeze(seconds)
    breeze.value.set(air.x, air.z)
    chimeWind(seconds)
    mist.value = smooth(FOG_LINE - 4, FOG_LINE + 5, player.y) * (1 - smooth(CLOUD_LINE - 6, CLOUD_LINE + 6, player.y))
    upgrade.update(seconds, player.songAt, player.song, {
      awake: player.awake, focus, eye: camera.position, rewards: journey.rewards,
    })
    expansion.update(seconds, focus)
    const boat = player.boat
    skiff.position.set(boat.x, player.riding ? 0 : .048 * Math.sin(seconds * 2), boat.z)
    skiff.rotation.set(0, -boat.yaw, Math.sin(seconds * 1.6) * .029, 'YXZ')
    row(seconds, boat.speed, boat.sailing, boat.rowing)
    wind.update(player, seconds)
    ocean(boat, camera)
    for (const update of drifting) update(seconds, player.songAt, player.song)
  }
  return { scene, skiff, skiffState, props: upgrade.props, factory: upgrade.factory, liveSightings: expansion.liveSightings, windRings: wind.rings, update }
}
