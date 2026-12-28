import * as THREE from 'three'
import { seaBreeze } from './breeze'
import { breeze, gouache, mist, noiseGLSL, time } from '../render/pixelRenderer'
import { joint, model } from '../render/models'
import type { PlayerPhysics } from '../player/playerPhysics'
import { atmosphere } from './atmosphere'
import { buildLand, portDetails, skyline, vegetation, windPennant } from './landscape'
import { buildProps, buildSkiff, estuaryTiers, onsenSource, springSource } from './propBuilders'
import { batch, beam, box, group, oval, pole, seeded, sheet } from './model'
import { anchor, aqueductPath, buildings, docks, easels, homewardRings, lookout, neighbors, sunbeams, syncMooredSkiff, syncStoryFixtures, teaSeat, winds } from './islandLayout'
import { ginkgoGrove, placeGLBSceneUpgrade } from './glbSceneUpgrade'
import { daylight } from './daylightMoods'
import { nightLights } from './nightLights'
import { billowingMist, camp, placeExpansion } from './expansionScene'
import { CLOUD_LINE, FOG_LINE, distance, islands, smooth, terrainHeight, validateGrounding, waterfallTiers } from './islandTerrain'
import type { Point, Position } from './islandTerrain'
import { finds } from '../game/expedition'

function halo(color: number) {
  return new THREE.Mesh(new THREE.RingGeometry(.956, 1, 56), new THREE.MeshBasicMaterial({ color, side: THREE.DoubleSide, transparent: true, depthWrite: false }))
}

const turn = Math.PI * 2

// One indexed strip, instanced for every active lift, crossing and flute wave.
// The longitudinal coordinate always runs in the direction of travel.
function windStreams(capacity: number) {
  const strip = new THREE.PlaneGeometry(2, 1, 1, 144)
  const stream = new THREE.InstancedBufferAttribute(new Float32Array(capacity * 3), 3).setUsage(THREE.DynamicDrawUsage)
  strip.setAttribute('stream', stream)
  const material = new THREE.ShaderMaterial({
    uniforms: { time, breeze }, transparent: true, depthWrite: false, side: THREE.DoubleSide, forceSinglePass: true,
    vertexShader: `
      uniform float time; uniform vec2 breeze; attribute vec3 stream;
      varying vec2 ribbon; varying vec3 style;
      void main(){
        float u = uv.y, edge = position.x, phase = stream.y, age = stream.z;
        ribbon = vec2(u, edge);
        style = stream;
        vec3 p;
        if (stream.x < .5) {
          float h = u * instanceMatrix[1][1];
          float angle = phase + h * .36 - time * 1.65;
          float radius = 1.14 + 1.68 * u + .19 * sin(h * .51 + time) + edge * .14;
          p = vec3(radius * cos(angle), u + edge * (.21 + .21 * u) / instanceMatrix[1][1], radius * sin(angle));
          p.xz += breeze * sin(u * 8. - time * 1.3) * .52 * u;
        } else if (stream.x < 1.5) {
          float wave = u * 28. - time * 2.2 + phase;
          p = vec3(1.84 * cos(wave) + edge * .26 + sin(13. * u),
                   1.25 * sin(wave) + .58 * sin(18. * u - time) + edge * .41, u);
        } else {
          float angle = phase + u * 4.7 + age * 3.4;
          float radius = .39 + age * (3.8 + u * 2.2) + edge * .086;
          p = vec3(cos(angle) * radius, age * (.62 + 1.9 * u) + .18 * sin(angle * 2.) + .116 * edge,
                   sin(angle) * radius);
        }
        gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(p, 1.);
      }`,
    fragmentShader: `
      uniform float time; varying vec2 ribbon; varying vec3 style;
      void main(){
        float u = ribbon.x, edge = ribbon.y;
        float repeats = style.x < .5 ? 5. : style.x < 1.5 ? 17. : 2.;
        float flow = u * repeats - time * 1.29 + style.y;
        float grain = .5 + .5 * sin(flow * 6.283 + 1.16 * sin(flow * 3.1 + edge * 2.));
        float filament = 1. - smoothstep(.018, .18, abs(edge - .33 * sin(flow * 2.6)));
        float taper = smoothstep(0., .09, u) * (1. - smoothstep(.76, 1., u));
        float alpha = (1. - smoothstep(.18, 1., abs(edge))) * (.11 + .26 * grain) + .37 * filament * grain;
        vec3 ink = mix(vec3(.52, .97, .89), vec3(1., .91, .54), .14 + .68 * filament);
        if (style.x > 1.5) {
          ink = vec3(1., .80 + .18 * grain, .32 + .39 * filament);
          alpha *= 1. - smoothstep(.46, 1., style.z);
        }
        gl_FragColor = vec4(ink, alpha * taper);
      }`,
  })
  const mesh = new THREE.InstancedMesh(strip, material, capacity)
  mesh.name = 'WindStreamRibbons'
  mesh.userData.noReflect = true
  mesh.frustumCulled = mesh.visible = false
  mesh.count = 0
  mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage)
  const transform = new THREE.Object3D()
  function emit(type: number, site: Position, length: number, yaw = 0, age = 0) {
    transform.position.copy(site)
    if (type === 1) transform.position.y += 3
    transform.rotation.y = yaw
    transform.scale.set(1, type === 0 ? length : 1, type === 1 ? length : 1)
    transform.updateMatrix()
    for (let i = 0; i < 3; i++) {
      stream.setXYZ(mesh.count, type, i * turn / 3, age)
      mesh.setMatrixAt(mesh.count++, transform.matrix)
    }
  }
  return { mesh, emit, stream }
}

// Drape the wash over the local triangles, including the lip of each shelf.
function groundWash(scene: THREE.Scene, site: Position, radius: number, sun: boolean) {
  const geometry = new THREE.PlaneGeometry(radius * 2, radius * 2, 16, 16).rotateX(-Math.PI / 2)
  const p = geometry.attributes.position
  for (let i = 0; i < p.count; i++) {
    p.setY(i, terrainHeight(site.x + p.getX(i), site.z + p.getZ(i)) - site.y + .045)
  }
  const wash = new THREE.Mesh(geometry, new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    uniforms: { time, beamColor: daylight.uniforms.beamColor },
    vertexShader: `varying vec2 point;
      void main(){ point=uv*2.-1.; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.); }`,
    fragmentShader: `uniform float time; uniform vec3 beamColor; varying vec2 point;
      ${noiseGLSL}
      void main(){
        float r = length(point), fade = 1. - smoothstep(.32, 1., r);
        ${sun ? `
          float leaves = wash(point * 5.2 + vec2(.27*sin(time*1.21+point.y), .2*cos(time+.7*point.x)));
          float spots = smoothstep(.19,.76,leaves) * (.48 + .52*wash(point*11.-time*.12));
          gl_FragColor=vec4(beamColor,fade*(.045+.39*spots));` : `
          float curl = .5+.5*sin(atan(point.y, point.x)*3.-time*3.6+10.*r);
          gl_FragColor=vec4(1.,.91,.56,fade*smoothstep(.04,.39,r)*(.07+.29*curl*curl));`}
      }`,
  }))
  wash.name = sun ? 'DappledSunlight' : 'FlowerVortex'
  wash.userData.noReflect = true
  wash.position.copy(site)
  scene.add(wash)
  return wash
}

function fruitAura() {
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    uniforms: { strength: { value: .54 } },
    vertexShader: `varying vec2 offset;
      void main(){
        offset = position.xy;
        vec4 center = modelViewMatrix[3];
        center.xy += position.xy * length(modelViewMatrix[0].xyz);
        gl_Position = projectionMatrix * center;
      }`,
    fragmentShader: `uniform float strength; varying vec2 offset;
      void main(){
        float r=dot(offset,offset);
        float falloff=1.-smoothstep(.01,1.,r);
        gl_FragColor=vec4(1.,.72+.2*falloff,.26+.31*falloff,strength*falloff*falloff);
      }`,
  }))
  mesh.name = 'PuffFruitAura'
  mesh.userData.noReflect = true
  mesh.visible = false
  return mesh
}

function windEffects(scene: THREE.Scene, props: ReturnType<typeof placeGLBSceneUpgrade>['props']) {
  const buds = props.buds.map(({ site }) => {
    const vortex = groundWash(scene, site, 2.8, false)
    vortex.visible = false
    return { site, vortex }
  })
  const tunnels = winds.map(site => {
    const dx = site.to.x - site.x, dz = site.to.z - site.z
    return { site, dx, dz, length: Math.hypot(dx, dz), yaw: Math.atan2(dx, dz) }
  })
  const fruits = props.pickups.map(item => {
    const aura = fruitAura()
    scene.add(aura)
    return { item, aura }
  })
  const { mesh: ribbons, emit, stream } = windStreams((buds.length + tunnels.length + 1) * 3)
  const capacity = buds.length * 21 + tunnels.length * 48 + fruits.length * 14 + 24
  const motes = new THREE.InstancedMesh(foldedLeaf('seed'), new THREE.MeshBasicMaterial({
    color: 0xffe68a, side: THREE.DoubleSide, transparent: true, opacity: .91, depthWrite: false, forceSinglePass: true,
  }), capacity)
  motes.name = 'WindPetals'
  motes.userData.noReflect = true
  motes.instanceMatrix.setUsage(THREE.DynamicDrawUsage)
  motes.frustumCulled = motes.visible = false
  motes.count = 0
  scene.add(ribbons, motes)
  const pose = new THREE.Object3D()
  function fleck(x: number, y: number, z: number, angle: number, size: number) {
    pose.position.set(x, y, z)
    pose.rotation.set(angle * .79, angle, Math.sin(angle))
    pose.scale.setScalar(size)
    pose.updateMatrix()
    motes.setMatrixAt(motes.count++, pose.matrix)
  }
  function update(player: PlayerPhysics, seconds: number) {
    ribbons.count = motes.count = 0
    for (const { site, vortex } of buds) {
      vortex.visible = player.awake.has(site.id)
      if (!vortex.visible) continue
      const height = player.flowerLift(site)
      emit(0, site, height)
      for (let i = 0; i < 21; i++) {
        const t = (i / 21 + seconds * (6 + i % 4) / height) % 1
        const angle = i * turn / 3 + t * height * .36 - seconds * 1.65 + .28 * Math.sin(i * 5)
        const r = 1.14 + 1.68 * t + .35 * Math.sin(i + seconds)
        fleck(site.x + r * Math.cos(angle), site.y + t * height, site.z + r * Math.sin(angle),
          angle + i, (.063 + .055 * (i % 3)) * Math.sin(Math.PI * t))
      }
    }
    for (const { site, dx, dz, length, yaw } of tunnels) {
      if (!player.awake.has(site.id)) continue
      emit(1, site, length, yaw)
      for (let i = 0; i < 48; i++) {
        const t = (i / 48 + seconds * 22 / length) % 1, wave = t * 28 - seconds * 2.2 + i * turn / 3
        const offset = 1.84 * Math.cos(wave) + Math.sin(13 * t)
        fleck(site.x + dx * t + offset * dz / length, site.y + 3 + 1.25 * Math.sin(wave) + .58 * Math.sin(18 * t - seconds),
          site.z + dz * t - offset * dx / length, wave, .18 * Math.sin(Math.PI * t))
      }
    }
    if (player.song > 0) {
      const age = 1 - player.song / 1.6, p = player.songAt
      emit(2, p, 1, 0, age)
      for (let i = 0; i < 24; i++) {
        const a = i * 2.4 + age * 3.4, r = .39 + age * (3.8 + (i % 5) * .55)
        fleck(p.x + r * Math.cos(a), p.y + age * (.62 + i % 6 * .35), p.z + r * Math.sin(a),
          a, .129 * Math.sin(Math.PI * age))
      }
    }
    for (const { item, aura } of fruits) {
      aura.visible = item.root.visible
      if (!aura.visible) continue
      const t = item.progress, p = item.root.position
      aura.position.copy(p)
      const pulse = Math.sin(seconds * 2.88 + item.site.x)
      if (!item.collected) {
        aura.scale.setScalar(.97 + .113 * pulse)
        aura.material.uniforms.strength.value = .52 + .13 * pulse
        continue
      }
      const burst = smooth(.67, .88, t) * (1 - smooth(.88, 1, t))
      aura.scale.setScalar(.97 - .64 * t + 1.17 * burst)
      aura.material.uniforms.strength.value = .52 * (1 - t) + .96 * burst
      for (let i = 0; i < 14; i++) {
        const a = i * 2.4 + t * turn * 1.4
        const r = (.38 + .43 * Math.sin(t * Math.PI)) * (1 - t) + .62 * burst
        fleck(p.x + Math.sin(a) * r, p.y + Math.sin(a * 2.3) * r, p.z + Math.cos(a) * r,
          a, .123 * (Math.sin(Math.PI * t) + .47 * burst))
      }
    }
    ribbons.visible = ribbons.count > 0
    motes.visible = motes.count > 0
    if (ribbons.visible) ribbons.instanceMatrix.needsUpdate = stream.needsUpdate = true
    if (motes.visible) motes.instanceMatrix.needsUpdate = true
  }
  return { ribbons, update }
}

function lightShaft(scene: THREE.Scene, site: Position) {
  const shaft = new THREE.Mesh(new THREE.CylinderGeometry(2.32, 3.45, 26, 24, 1, true), new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, side: THREE.DoubleSide, forceSinglePass: true, uniforms: { time, beamColor: daylight.uniforms.beamColor },
    vertexShader: `varying vec2 coord; varying vec3 normalV,eye;
      void main(){ coord=uv;normalV=normalMatrix*normal;
        vec4 view=modelViewMatrix*vec4(position,1.);eye=-view.xyz;gl_Position=projectionMatrix*view; }`,
    fragmentShader: `varying vec2 coord; varying vec3 normalV,eye;uniform float time;uniform vec3 beamColor;
      void main(){float fade=abs(dot(normalize(normalV),normalize(eye)));
        float ray=.72+.17*sin(75.398*coord.x+time*.46)+.11*sin(31.416*coord.x-time*.68+coord.y*4.);
        float ends=smoothstep(0.,.23,coord.y)*(1.-smoothstep(.37,1.,coord.y));
        gl_FragColor=vec4(beamColor,.26*ray*fade*fade*ends);}`,
  }))
  shaft.name = 'LightShaft'
  shaft.userData.noReflect = true
  groundWash(scene, site, 3.57, true)
  shaft.position.set(site.x + 2.8, site.y + 11.8, site.z)
  shaft.rotation.z = -.226
  scene.add(shaft)
}

// Each blade fans out from a raised midrib. Notches in the rim keep the
// silhouettes readable at gliding height, even when a leaf turns edge-on.
function foldedLeaf(kind: 'spring' | 'maple' | 'ginkgo' | 'seed') {
  const rim: number[][] = []
  if (kind === 'spring') {
    for (let i = 0; i < 5; i++) for (const [offset, radius] of [[-.5, .38], [-.27, .85], [-.09, 1], [0, .85], [.09, 1], [.27, .85]]) {
      const angle = (i + offset) * turn / 5
      rim.push([Math.cos(angle) * radius, Math.sin(angle) * radius])
    }
  } else if (kind === 'maple') {
    const half = [[.05, -.96], [.08, -.21], [.61, -.41], [.42, -.13], [1, .23], [.55, .25],
      [.7, .79], [.24, .45], [.27, .69]]
    rim.push(...half, [0, 1.15], ...half.reverse().map(([x, y]) => [-x, y]))
  } else if (kind === 'ginkgo') {
    rim.push([-.045, -.95], [-.1, -.15])
    for (let i = -8; i <= 8; i++) {
      const a = i * .157
      rim.push([Math.sin(a), Math.cos(a) - (i === 0 ? .25 : i % 2 ? .11 : .06)])
    }
    rim.push([.1, -.15], [.045, -.95])
  } else rim.push([0, -1], [-.31, .1], [-.23, .67], [0, 1], [.29, .48], [.23, -.23])
  const vertices = [0, 0, .13], triangles: number[] = [], colors = [1, .97, .8]
  rim.forEach(([x, y], i) => {
    vertices.push(x, y, -.27 * x * x + .12 * y * y)
    colors.push(1, .79 + .2 * y * y, .83 + .16 * x * x)
    triangles.push(0, i + 1, (i + 1) % rim.length + 1)
  })
  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(vertices, 3))
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3))
  geometry.setIndex(triangles)
  return geometry
}

function particles(scene: THREE.Scene) {
  const rand = seeded(883), transform = new THREE.Object3D()
  const effects = (['spring', 'maple', 'ginkgo'] as const).map(kind => {
    const base = kind === 'spring' ? islands.spring : islands.autumn
    const box = new THREE.Box3()
    const drops = Array.from({ length: kind === 'spring' ? 560 : kind === 'maple' ? 355 : 205 }, () => {
      let x: number, z: number, y: number
      do {
        const a = rand() * turn, r = Math.sqrt(rand()) * base.radius
        x = base.x + r * Math.cos(a)
        z = base.z + r * Math.sin(a)
        y = terrainHeight(x, z)
      } while (y < 1 || (kind !== 'spring' && ginkgoGrove(x, z) !== (kind === 'ginkgo')))
      box.expandByPoint(new THREE.Vector3(x, y, z))
      return { x, z, y, phase: rand(), speed: .77 + rand() * .49, size: .061 + rand() * .073 }
    })
    const material = new THREE.MeshBasicMaterial({
      color: kind === 'spring' ? 0xffd9ec : kind === 'maple' ? 0xff571a : 0xffc532,
      side: THREE.DoubleSide, vertexColors: true, transparent: true, opacity: .95, depthWrite: false, forceSinglePass: true,
    })
    const mesh = new THREE.InstancedMesh(foldedLeaf(kind), material, drops.length)
    mesh.name = kind === 'spring' ? 'Particles-spring' : kind === 'maple' ? 'Particles-autumn' : 'Particles-autumn-ginkgo'
    mesh.userData.noReflect = true
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage)
    mesh.boundingSphere = box.expandByScalar(13).getBoundingSphere(new THREE.Sphere())
    scene.add(mesh)
    return (seconds: number, songAt: Position, song: number) => {
      const air = seaBreeze(seconds)
      drops.forEach((drop, i) => {
        const t = (drop.phase + seconds * .132 * drop.speed) % 1
        const a = seconds * drop.speed * 2.6 + i, swing = Math.sin(a)
        const drag = 1 - Math.exp(-6 * t), gust = song > 0 && distance(drop, songAt) < 8 ? song : 0
        // Falling speed approaches terminal velocity while the broad face
        // alternately catches and sheds the crosswind.
        const fall = (6 * t - drag) / 5
        const drift = drag * (1.1 + t * 3.6)
        transform.position.set(drop.x + air.x * drift + swing * .85 + gust * Math.sin(i),
          drop.y + 8.1 * (1 - fall) + .13 * Math.sin(2 * a) + gust * 1.44, drop.z + air.z * drift + .68 * Math.cos(a))
        transform.scale.setScalar(drop.size * smooth(0, .08, t) * (1 - smooth(.85, 1, t)))
        transform.rotation.set(-1.19 + .73 * swing, .51 * Math.cos(a * .87), a * .48 + air.travel)
        transform.updateMatrix()
        mesh.setMatrixAt(i, transform.matrix)
      })
      mesh.instanceMatrix.needsUpdate = true
    }
  })
  const steam = billowingMist('Particles-steam', 36, 0xfff9ec, .235)
  const sources = Array.from({ length: steam.mesh.count }, (_, i) => {
    const source = i >= 22, origin = source ? onsenSource : buildings.bath, spread = source ? 1.32 : 3.8
    const x = origin.x + (rand() - .5) * spread, z = origin.z + (rand() - .5) * spread
    const y = source ? Math.max(onsenSource.y, buildings.bath.y + 1.48) : terrainHeight(x, z)
    return { x, z, y, phase: rand(), speed: .22 + .13 * rand() }
  })
  steam.mesh.boundingSphere = new THREE.Sphere(new THREE.Vector3().copy(buildings.bath), 12)
  scene.add(steam.mesh)
  const impacts = [...waterfallTiers, ...estuaryTiers].map(t => t.foot).concat(springSource)
  const spray = billowingMist('WaterfallSpray', impacts.length * 32, 0xedffff, .53)
  const bounds = new THREE.Box3()
  for (const foot of impacts) bounds.expandByPoint(new THREE.Vector3().copy(foot))
  spray.mesh.boundingSphere = bounds.expandByScalar(4).getBoundingSphere(new THREE.Sphere())
  scene.add(spray.mesh)
  effects.push(seconds => {
    const air = seaBreeze(seconds)
    sources.forEach(({ x, z, y, phase, speed }, i) => {
      const t = (phase + seconds * speed) % 1
      steam.puff(i, x + air.x * t * t * 2.2, y + .36 + t * 3.3, z + air.z * t * t * 2, .38 + .89 * t, t)
    })
    steam.commit()
    for (let i = 0; i < spray.mesh.count; i++) {
      const foot = impacts[i % impacts.length], spring = foot === springSource
      const t = (seconds * (1.14 + .19 * Math.sin(i)) + .618 * i) % 1
      const a = i * 2.4, r = spring ? .18 + .83 * t : 1 + t
      const lift = (spring ? 2.2 : 4) * t * (1 - t) * (.74 + .32 * Math.sin(i))
      spray.puff(i, foot.x + r * Math.cos(a), foot.y + lift, foot.z + r * Math.sin(a), .09 + (spring ? .31 : .52) * t, t)
    }
    spray.commit()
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
  firstBuds?: boolean
  acheVane?: boolean
  liyinChimes?: boolean
  leafBoatLaunched?: boolean
  leafBoatFound?: boolean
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
  for (const drip of drips) drip.userData.noReflect = true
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

function bambooLeafBoat(scene: THREE.Scene) {
  const bank = neighbors.阿澈
  const site = aqueductPath.reduce((best, point) => distance(point, bank) < distance(best, bank) ? point : best)
  const boat = group(scene, site.x, site.y, site.z)
  boat.name = 'BambooLeafBoat'
  boat.userData.noReflect = true
  for (const side of [-1, 1]) {
    sheet(boat, side > 0 ? 0x88ba4e : 0x579558, [
      [-.53, .21, 0], [-.28, -.038, 0], [.29, -.038, 0], [.55, .24, 0],
      [-.24, .135, .19 * side], [.23, .135, .19 * side],
    ], [0, 1, 4, 1, 2, 4, 4, 2, 5, 2, 3, 5])
    beam(boat, 0xd3dc74, [-.24, .135, .19 * side], [.23, .135, .19 * side], .014)
    beam(boat, 0xbfd568, [-.05, .014, 0], [.23, .135, .19 * side], .012)
  }
  beam(boat, 0xecc66c, [-.13, 0, 0], [-.16, .57, 0], .018)
  sheet(boat, 0xe95535, [[-.16, .55, 0], [.14, .46, .045], [-.15, .36, 0]], [0, 1, 2])
  batch(boat)
  return (seconds: number, story: WorldStoryState) => {
    boat.visible = !!story.leafBoatLaunched && !story.leafBoatFound
    if (!boat.visible) return
    boat.position.set(site.x + .12 * Math.sin(seconds * .83), site.y + .012 + .021 * Math.sin(seconds * 2.1), site.z)
    boat.rotation.set(.086 * Math.sin(seconds * 2.3), .14 * Math.cos(seconds), .052 * Math.sin(seconds * 1.63))
  }
}

function storyScenery(scene: THREE.Scene, sketches: THREE.Object3D[]) {
  const drift = bambooLeafBoat(scene)
  const beacons = homewardRings.map((p, i) => {
    const from = homewardRings[i - 1] ?? buildings.tower
    const ring = halo(0xffda67)
    ring.name = 'HomewardRing' + (i + 1)
    ring.userData.noReflect = true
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
  for (const [x, y, z] of [[glass.x, glass.y + 3.37, glass.z + 3.12], [pier.x, buildings.post.y + 3.66, pier.start]]) {
    if (!validateGrounding(x, z, .55, .22).ok) continue
    const dock = x === pier.x
    if (dock) {
      for (const side of [-1, 1]) pole(blue, 0x864b31, x + side * 1.91, y - 1.87, z, .087, 3.8)
    }
    beam(blue, 0x8b5132, [x - 2.1, y, z], [x + 2.1, y, z], .067)
    const half = dock ? 1 : 2
    for (let i = -half; i <= half; i++) {
      const bell = model('landmarks', 'EdoChime', blue)
      bell.position.set(x + i * (dock ? 1.18 : .75), y, z)
      bell.scale.setScalar(dock ? .44 : .63 + .064 * Math.cos(i * 3))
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
  for (const prop of [tea, vane, blue, banner, curtain]) prop.userData.noReflect = true
  return (seconds: number, story: WorldStoryState, player?: PlayerPhysics) => {
    drift(seconds, story)
    const wind = seaBreeze(seconds)
    beacons.forEach(({ ring, glow, bell }, i) => {
      ring.visible = !!story.summitChimeHung && !story.homecoming
      if (!ring.visible) return
      const pulse = Math.sin(seconds * 2 - i)
      const guide = !player || player.mode === 'glide' || player.y >= 168 ? 1 :
        1 - smooth(48, 65, ring.position.distanceTo(player))
      ring.material.opacity = guide * (.72 + .13 * pulse)
      glow.material.opacity = guide * (.31 + .18 * pulse)
      ring.material.visible = glow.material.visible = bell.visible = guide > 0
      bell.scale.setScalar(.32 * guide)
      bell.rotation.z = .18 * pulse
    })
    festival.visible = !!story.summitChimeHung
    bronze.visible = !festival.visible
    festival.rotation.z = .13 * wind.x * Math.sin(seconds * 2.6)
    strip.rotation.set(-.41 * wind.z, Math.sin(seconds * 2.2) * .28, wind.x * (.4 + .23 * Math.sin(seconds * 3)))
    tea.visible = !!story.yunParasol
    const brave = !!story.momoBrave && railSafe
    syncStoryFixtures(brave, tea.visible, !!story.firstBuds)
    if (easel) {
      easel.position.copy(easels[1])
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
    storySceneryUpdate(seconds, { ...options, ...(journey.worldStory ?? journey) }, player)
    pennant(seconds)
    time.value = seconds
    lights(seconds)
    glint.position.copy(daylight.state.sunDirection)
    const air = seaBreeze(seconds)
    breeze.value.set(air.x, air.z)
    chimeWind(seconds)
    mist.value = smooth(FOG_LINE - 4, FOG_LINE + 5, player.y) * (1 - smooth(CLOUD_LINE - 6, CLOUD_LINE + 6, player.y))
    upgrade.update(seconds, player.songAt, player.song, {
      awake: player.awake, player, focus, eye: camera.position, rewards: journey.rewards,
    })
    expansion.update(seconds, focus)
    const boat = player.boat
    syncMooredSkiff(boat.x, boat.z, boat.yaw, !player.riding)
    const swell = player.riding ? 1 : smooth(3, 6, distance(player, boat))
    skiff.position.set(boat.x, player.riding ? 0 : swell * .048 * Math.sin(seconds * 2), boat.z)
    skiff.rotation.set(0, -boat.yaw, swell * Math.sin(seconds * 1.6) * .029, 'YXZ')
    row(seconds, boat.speed, boat.sailing, boat.rowing)
    wind.update(player, seconds)
    ocean(boat, camera)
    for (const update of drifting) update(seconds, player.songAt, player.song)
  }
  return { scene, skiff, skiffState, props: upgrade.props, factory: upgrade.factory, liveSightings: expansion.liveSightings, ringGallery: expansion.ringGallery, windRings: wind.ribbons, update }
}
