import * as THREE from 'three'
import type { PlayerPhysics } from '../player/playerPhysics'
import { islandSessions, rings, paddleAngle, regattaBuoys, skyglideRings } from '../game/activities'
import type { Minigame, Rally } from '../game/activities'
import { batch, beam, box, group, oval, pole, sheet } from '../world/model'
import { createGLBPropsFactory } from '../world/glbSceneUpgrade'
import { model } from '../render/models'
import { buildings, DECK, docks, effectiveWaterAt, smooth, walkingSurface, windmill } from '../world/archipelagoV2'
import { gouache } from '../render/pixelRenderer'
import { aura, homewardGuidance, petalGeometry, washRing } from './festival'

// Four tapered strands share one draw. Their tips pass alternately in front
// of and behind the bamboo, independently of the slowly turning hoop.
function windThreads() {
  const geometry = new THREE.BufferGeometry()
  const positions: number[] = [], coords: number[] = [], indices: number[] = []
  for (let strand = 0; strand < 4; strand++) {
    for (let i = 0; i <= 24; i++) {
      const t = i / 24, angle = strand * Math.PI / 2 + t * (1.27 - .14 * strand)
      const r = .94 + .13 * Math.sin(4.7 * t + strand * 1.76)
      const k = positions.length / 3
      for (const side of [-1, 1]) {
        const radius = r + side * .046 * Math.sin(Math.PI * t) ** .65
        positions.push(radius * Math.cos(angle), radius * Math.sin(angle), .1 * Math.cos(4 * t + strand))
        coords.push(t, side)
      }
      if (i) indices.push(k - 2, k - 1, k, k, k - 1, k + 1)
    }
  }
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3))
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(coords, 2))
  geometry.setIndex(indices)
  return new THREE.Mesh(geometry, new THREE.ShaderMaterial({
    uniforms: { phase: { value: 0 } },
    side: THREE.DoubleSide, forceSinglePass: true, transparent: true, depthWrite: false,
    vertexShader: `uniform float phase;
      varying vec2 stroke;
      void main() {
        stroke = uv;
        vec3 p = position;
        p.xy *= 1. + .035 * sin(phase + 6. * uv.x + 3. * p.y);
        p.z += .06 * cos(phase - 4. * uv.x + p.x);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.);
      }`,
    fragmentShader: `varying vec2 stroke;
      void main() {
        float core = 1. - smoothstep(.0, .95, abs(stroke.y));
        float alpha = smoothstep(0., .74, stroke.x) * (1. - smoothstep(.88, 1., stroke.x));
        gl_FragColor = vec4(mix(vec3(.32,.95,.88), vec3(1.,.98,.66), core), alpha * core);
      }`,
  }))
}

// The skiff clips key rotations only. Set the pins once, before the first
// mixer tick, so the grip and blade immersion samplers inherit the same arc.
function fitRowlocks(scene: THREE.Scene) {
  const skiff = scene.getObjectByName('PostSkiff')
  if (!skiff) return
  for (const name of ['OarL', 'OarR']) {
    const oar = skiff.getObjectByName(name)
    if (!oar || oar.position.y >= 1.51) continue
    oar.position.y = 1.51
    const { x, y, z } = oar.position
    const socket = pole(skiff, 0xb8823f, x, y - .156, z, .071, .129, .88, 12)
    socket.name = name + 'RaisedRowlock'
    oar.updateMatrix()
  }
}

// Catch the gust once at the leading edge of a current. The fish keep
// their own launch bearing even if the helmsman immediately turns away.
function currentWake(scene: THREE.Scene) {
  const sail = scene.getObjectByName('PostSkiff')?.getObjectByName('SailCloth')
  const school = scene.getObjectByName('FlyingFish') as THREE.InstancedMesh | undefined
  const fish = school && new THREE.InstancedMesh(school.geometry, school.material, 3)
  if (fish) {
    fish.name = 'TailwindFish'
    fish.frustumCulled = fish.visible = false
    fish.userData.noReflect = true
    fish.instanceMatrix.setUsage(THREE.DynamicDrawUsage)
    scene.add(fish)
  }
  const pose = new THREE.Object3D()
  let last = 0, lift = 0, base = 1, applied = NaN, launched = -Infinity
  let x = 0, z = 0, yaw = 0, catching = false
  return (seconds: number, boat: PlayerPhysics['boat']) => {
    const gust = boat.sailingBoost
    const dt = Math.max(0, seconds - last)
    if (seconds < last) { launched = -Infinity; lift = 0; catching = false }
    last = seconds
    lift = THREE.MathUtils.damp(lift, gust ? 1 : 0, 7, dt)
    if (sail) {
      // The Wind clip supplies the base curve. Repeated draws at one
      // timestamp must not multiply the previous frame's cloth scale.
      if (sail.scale.z !== applied) base = sail.scale.z
      sail.scale.z = applied = base * (1 + .15 * lift)
    }
    if (!fish) return
    if (gust && !catching && seconds - launched > 2) {
      launched = seconds
      x = boat.x; z = boat.z; yaw = Math.PI - boat.yaw
    }
    catching = gust
    fish.count = 0
    for (let i = 0; i < 3; i++) {
      const t = (seconds - launched - .13 * i) / .92
      if (t < 0 || t > 1) continue
      const along = 3.5 + 14.6 * t + i * 1.75, side = i === 1 ? -2.7 : 2.6 + .45 * i
      const dx = Math.sin(yaw), dz = Math.cos(yaw)
      pose.position.set(x + dx * along + dz * side, 5.2 * t * (1 - t) - .12, z + dz * along - dx * side)
      pose.rotation.set(-Math.atan2(5.2 * (1 - 2 * t), 14.6), yaw, .18 * Math.sin(t * 8 + i), 'YXZ')
      pose.scale.setScalar(.78 + .085 * i)
      pose.updateMatrix()
      fish.setMatrixAt(fish.count++, pose.matrix)
    }
    fish.visible = fish.count > 0
    if (fish.visible) fish.instanceMatrix.needsUpdate = true
  }
}

// The luff stays pinned to the spar. The free tip lags the cloth at the
// hoist, so both sides of a gate catch the same gust at different angles.
function pennant(parent: THREE.Object3D, color: number, phase: number) {
  const mesh = sheet(parent, color, [[0, 0, 0], [0, -.82, 0], [.63, -.1, 0], [.63, -.65, 0],
    [1.24, -.22, 0], [1.24, -.54, 0], [2, -.36, 0]], [0, 1, 2, 1, 3, 2, 2, 3, 4, 3, 5, 4, 4, 5, 6])
  mesh.name = 'FestivalPennant'
  const points = mesh.geometry.getAttribute('position')
  const rest = points.clone()
  mesh.geometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(1, -.4, 0), 1.45)
  return (seconds: number) => {
    for (let i = 0; i < points.count; i++) {
      const x = rest.getX(i), wind = seconds * 5.4 + phase - x * 2.6
      points.setXYZ(i, x, rest.getY(i) + x * (.068 * Math.sin(wind) - .042), x * .14 * Math.cos(wind * .93))
    }
    points.needsUpdate = true
    mesh.geometry.computeVertexNormals()
  }
}

function regattaGate(root: THREE.Object3D, radius: number) {
  const buoys = [-1, 1].map(side => {
    const x = side * (radius - .44)
    const float = group(root, x), cedar = group(float)
    float.name = 'CedarBarrel'
    pole(cedar, 0xb76637, 0, .14, 0, .427, .77, .92, 12)
    for (let i = 0; i < 12; i++) {
      const a = i * Math.PI / 6
      box(cedar, i % 2 ? 0xd68b4d : 0xc77644, .397 * Math.sin(a), .14, .397 * Math.cos(a),
        .197, .74, .044).rotation.y = a
    }
    for (const y of [.026, .406]) pole(cedar, 0x603e35, 0, y, 0, .44, .078, 1, 12)
    pole(cedar, 0xe4ae67, 0, .541, 0, .416, .065, 1, 12)
    pole(cedar, 0x9b4c2a, 0, 1.97, 0, .078, 2.95, .7)
    beam(cedar, 0xd8a45c, [0, 2.23, 0], [-side * .52, 2.23, 0], .04)
    oval(cedar, 0xffc348, 0, 3.48, 0, .114, .141, .114)
    batch(cedar)
    const flag = group(float, 0, 3.36)
    flag.rotation.y = side < 0 ? .24 : Math.PI + .24
    const flutter = pennant(flag, side < 0 ? 0x294986 : 0xe84227, x)
    const bell = group(float, -side * .45, 2.23)
    bell.name = 'BrassFurin'
    beam(bell, 0x943934, [0, 0, 0], [0, -.68, 0], .015)
    pole(bell, 0xe7a838, 0, -.34, 0, .179, .24, .57, 12)
    pole(bell, 0xffdb78, 0, -.462, 0, .19, .041, 1, 12)
    oval(bell, 0xb7692d, 0, -.535, 0, .05, .06, .05)
    box(bell, 0xffe7a1, 0, -.81, 0, .124, .37, .018)
    batch(bell)
    const ripple = washRing(0x94e3ed, 0xfffce0, .083)
    ripple.name = 'BuoyRipple'
    ripple.position.set(x, .063, 0)
    ripple.rotation.x = -Math.PI / 2
    root.add(ripple)
    return (seconds: number, active: boolean) => {
      const t = seconds * 1.85 + x
      float.position.y = .062 * Math.sin(t)
      float.rotation.z = .056 * Math.cos(t)
      bell.rotation.z = .22 * Math.sin(2.1 * t) - side * .09
      flutter(seconds)
      const f = (seconds * .72 + (side < 0 ? .5 : 0)) % 1
      ripple.scale.setScalar(.48 + f * 1.32)
      ripple.material.uniforms.flow.value = t
      ripple.material.uniforms.strength.value = (active ? 1.15 : .64) * Math.sin(Math.PI * f)
    }
  })
  return (seconds: number, active: boolean) => { for (const bob of buoys) bob(seconds, active) }
}

type RaceMemory = { quests: { regattaCleared?: boolean; skyglideCleared?: boolean } }
function victoryFlags(scene: THREE.Scene) {
  const dock = docks[0]
  const harbor = group(scene, dock.x, DECK, dock.start + 7)
  harbor.name = 'HarborRegattaPennants'
  const mill = group(scene, windmill.x, windmill.y + 11.32, windmill.z)
  mill.name = 'MillSkyglideStreamers'
  harbor.visible = mill.visible = false
  for (const s of [-1, 1]) {
    pole(harbor, 0x92532b, s * 1.86, 2.3, 0, .072, 4.6, .72)
    beam(harbor, 0xe1b476, [s * 1.86, 4.56, 0], [0, 4.08, 0], .022)
  }
  pole(mill, 0x96522f, 0, 1.08, 0, .072, 2.36, .58)
  const flags = Array.from({ length: 7 }, (_, i) => {
    const x = (i - 3) * .5
    const f = group(harbor, x - .17, 4.08 + Math.abs(x) * .258)
    f.rotation.z = -1.17
    f.scale.setScalar(.43)
    return pennant(f, [0x294986, 0xfce5a9, 0xda4025][i % 3], i)
  })
  const streamers = [0xe03a1c, 0xffdc81, 0x286ba6].map((color, i) => {
    const f = group(mill, 0, 2.25 - i * .64)
    f.scale.set(1.78 - .21 * i, .66, 1)
    f.rotation.y = .3 - .28 * i
    return pennant(f, color, i)
  })
  return (seconds: number, journey?: RaceMemory) => {
    harbor.visible = !!journey?.quests.regattaCleared
    mill.visible = !!journey?.quests.skyglideCleared
    if (harbor.visible) for (const flutter of flags) flutter(seconds)
    if (mill.visible) for (const flutter of streamers) flutter(seconds)
  }
}

type Race = Exclude<Minigame, Rally>
function flightCourse(scene: THREE.Scene, factory: ReturnType<typeof createGLBPropsFactory>, targets: typeof rings) {
  const water = targets === regattaBuoys, sky = targets === skyglideRings
  const feathers = petalGeometry(), paint = gouache(0xffffff, 'painted')
  const transform = new THREE.Object3D(), threads = windThreads()
  const course = targets.map(target => {
    const root = water ? group(scene, target.x, 0, target.z) : factory.breezeRing(scene, target)
    const bob = water ? regattaGate(root, target.radius) : undefined
    if (water) {
      root.name = 'RegattaBuoy'
      root.rotation.y = -target.yaw
    } else if (sky) root.name = 'SkyglideRing'
    const rim = washRing(sky ? 0x58bcff : water ? 0x58d9bd : 0x7ddfcc, 0xfff7ab, .15)
    if (water) {
      rim.position.y = .057
      rim.rotation.x = -Math.PI / 2
      rim.scale.set(target.radius - .46, .73, 1)
    } else rim.scale.setScalar(.861)
    root.add(rim)
    // A passed hoop disappears immediately. Its petals keep their own frame.
    const burst = new THREE.InstancedMesh(feathers, paint, 32)
    burst.name = water ? 'RegattaPetals' : sky ? 'SkyglidePetals' : 'BreezePetals'
    burst.position.copy(target)
    burst.rotation.y = -target.yaw
    burst.instanceMatrix.setUsage(THREE.DynamicDrawUsage)
    burst.boundingSphere = new THREE.Sphere(new THREE.Vector3(), target.radius * 2.4)
    for (let i = 0; i < burst.count; i++)
      burst.setColorAt(i, new THREE.Color([0xfff1a6, 0xa6ffe0, 0xfffcde, 0xffbc83][i % 4]))
    scene.add(burst)
    root.visible = burst.visible = false
    return { root, rim, bob, burst, start: -Infinity, radius: target.radius }
  })
  let flight: Race | undefined, passed = 0
  return (game: Race | undefined, seconds: number) => {
    if (!game && !flight) return
    if (game && (flight !== game || game.passed < passed)) {
      flight = game
      passed = 0
      for (const hoop of course) hoop.start = -Infinity
    }
    if (game) {
      while (passed < game.passed && passed < course.length) course[passed++].start = seconds
    }
    let bursting = false
    for (const [index, hoop] of course.entries()) {
      const { root, rim, burst, radius } = hoop
      root.visible = !!game && index >= passed && index <= passed + 2
      const active = root.visible && index === passed
      if (root.visible) {
        if (active && threads.parent !== root) root.add(threads)
        rim.material.uniforms.light.value.setHex(active ? 0xfff6a0 : 0x9de6dc)
        rim.material.uniforms.strength.value = active ? .92 + .18 * Math.sin(seconds * 4.6) : .3
        rim.material.uniforms.flow.value = seconds * (active ? 4.7 : 1.5) + index
        if (hoop.bob) {
          hoop.bob(seconds, active)
          if (active) {
            threads.position.y = .094
            threads.rotation.x = -Math.PI / 2
            threads.scale.set(radius * .65, radius * .65, .18)
          }
        } else root.rotation.z = .13 * Math.sin(seconds * 1.1 + index)
        if (active) {
          threads.rotation.z = seconds * 1.82
          threads.material.uniforms.phase.value = seconds * 3.9
        }
      }
      const age = (seconds - hoop.start) / .88
      burst.visible = age >= 0 && age < 1
      if (!burst.visible) continue
      bursting = true
      const spread = 1 - (1 - age) ** 3
      for (let i = 0; i < burst.count; i++) {
        const a = i * Math.PI / 16 + .38 * spread + .07 * Math.sin(i * 4 + age * 6)
        const r = radius * (.81 + (.39 + .095 * (i % 6)) * spread)
        transform.position.set(r * Math.cos(a), r * (water ? Math.abs(Math.sin(a)) : Math.sin(a)) + age * (.64 - age),
          -spread * (1.2 + Math.sin(i * 3.6) * 1.64))
        transform.rotation.set(.83 * Math.sin(i + age * 8), .65 * Math.cos(i * 2 - age * 6), a - 1.17 + .47 * age)
        const size = (.16 + i % 4 * .04) * (1 - smooth(.22, 1, age))
        transform.scale.set(size * .55, size * 1.45, size)
        transform.updateMatrix()
        burst.setMatrixAt(i, transform.matrix)
      }
      burst.instanceMatrix.needsUpdate = true
    }
    if (!game && !bursting) flight = undefined
  }
}

// Sample actual positions so a return stroke leaves a short bend in the
// ribbon. Expand perpendicular to the projected tangent, including steep lobs.
function shuttleTrail(parent: THREE.Group) {
  const history = Array.from({ length: 32 }, () => ({ point: new THREE.Vector3(), time: -Infinity }))
  const positions = new THREE.BufferAttribute(new Float32Array(history.length * 6), 3).setUsage(THREE.DynamicDrawUsage)
  const tangents = new THREE.BufferAttribute(new Float32Array(history.length * 6), 3).setUsage(THREE.DynamicDrawUsage)
  const uv = new THREE.BufferAttribute(new Float32Array(history.length * 4), 2).setUsage(THREE.DynamicDrawUsage)
  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('position', positions)
  geometry.setAttribute('pathTangent', tangents)
  geometry.setAttribute('uv', uv)
  geometry.setIndex(history.slice(1).flatMap((_, i) => {
    const k = 2 * i
    return [k, k + 1, k + 2, k + 2, k + 1, k + 3]
  }))
  const ribbon = new THREE.Mesh(geometry, new THREE.ShaderMaterial({
    side: THREE.DoubleSide, forceSinglePass: true, transparent: true, depthWrite: false,
    uniforms: { tint: { value: new THREE.Color() } },
    vertexShader: `attribute vec3 pathTangent;
      varying vec2 stroke;
      void main() {
        stroke = uv;
        vec4 p = modelViewMatrix * vec4(position, 1.);
        vec2 dir = (modelViewMatrix * vec4(pathTangent, 0.)).xy;
        p.xy += vec2(-dir.y, dir.x) / max(length(dir), .0001) * uv.y * .145 * (1. - uv.x);
        gl_Position = projectionMatrix * p;
      }`,
    fragmentShader: `uniform vec3 tint;
      varying vec2 stroke;
      void main() {
        float centre = 1. - smoothstep(.0, 1., abs(stroke.y));
        float fade = 1. - smoothstep(.0, 1., stroke.x);
        gl_FragColor = vec4(mix(tint, vec3(1.,.99,.82), centre * centre), .78 * centre * fade);
      }`,
  }))
  ribbon.frustumCulled = false
  ribbon.name = 'ShuttleTrail'
  parent.add(ribbon)
  const tangent = new THREE.Vector3(), axis = new THREE.Vector3(0, 1, 0)
  let match: Rally | undefined, count = 0
  return (game: Rally, seconds: number, ball: THREE.Object3D) => {
    const newest = history[0], dt = seconds - newest.time
    // Never draw a chord across the court on a missed serve or a retry.
    if (match !== game || dt < 0 || dt > .24 || newest.point.distanceToSquared(ball.position) > 9) count = 0
    match = game
    if (!count || dt > 0) {
      const sample = history.pop()!
      sample.point.copy(ball.position)
      sample.time = seconds
      history.unshift(sample)
      count = Math.min(count + 1, history.length)
    }
    while (count && seconds - history[count - 1].time > .24) count--
    ribbon.visible = count > 1
    if (!ribbon.visible) { ball.rotation.set(0, seconds * 2, .3); return }
    ribbon.material.uniforms.tint.value.setHex(game.incoming ? 0xffbf58 : 0x71ffcd)
    for (let i = 0; i < count; i++) {
      const { point, time } = history[i]
      tangent.subVectors(history[Math.min(i + 1, count - 1)].point, history[Math.max(i - 1, 0)].point)
      if (!i && tangent.lengthSq() > 1e-8) {
        ball.quaternion.setFromUnitVectors(axis, tangent.normalize())
        ball.rotateY(seconds * 8)
      }
      for (let side = 0; side <= 1; side++) {
        const k = i * 2 + side
        positions.setXYZ(k, point.x, point.y, point.z)
        tangents.setXYZ(k, tangent.x, tangent.y, tangent.z)
        uv.setXY(k, (seconds - time) / .24, side * 2 - 1)
      }
    }
    geometry.setDrawRange(0, (count - 1) * 6)
    positions.needsUpdate = tangents.needsUpdate = uv.needsUpdate = true
  }
}

// A flute phrase sends a short pulse of fireflies upstream or into the arch.
function nightFireflies(scene: THREE.Scene) {
  // A luminous core and a much softer penumbra share one depth-tested quad.
  const lights = new THREE.InstancedMesh(new THREE.PlaneGeometry(2, 2), new THREE.ShaderMaterial({
    blending: THREE.AdditiveBlending, transparent: true, depthWrite: false,
    vertexShader: `varying vec2 p;
      void main() {
        p = 2.7 * position.xy;
        vec4 center = modelViewMatrix * instanceMatrix[3];
        center.xy += p * instanceMatrix[0].x;
        gl_Position = projectionMatrix * center;
      }`,
    fragmentShader: `varying vec2 p;
      void main() {
        float r = length(p);
        float core = 1. - smoothstep(.48, 1.05, r);
        float glow = 1. - smoothstep(.35, 2.7, r);
        gl_FragColor = vec4(mix(vec3(.13,.94,.77), vec3(1.,.96,.46), core),
                            .86 * core + .24 * glow * glow);
      }`,
  }), 30)
  lights.name = 'FluteFireflies'
  lights.visible = lights.frustumCulled = false
  lights.instanceMatrix.setUsage(THREE.DynamicDrawUsage)
  const pose = new THREE.Object3D()
  const brow = new Float32Array(lights.count)
  const surface = (x: number, z: number) => Math.max(walkingSurface(x, z), effectiveWaterAt(x, z) ?? -Infinity, 0)
  let origin: PlayerPhysics['songAt'] | undefined, endX = NaN, endZ = NaN
  scene.add(lights)
  return (player: PlayerPhysics, seconds: number) => {
    const target = player.fireflyGuide
    lights.visible = !!target && player.song > 0
    if (!target || !lights.visible) return
    const age = 1 - player.song / 1.6
    const start = player.songAt, dx = target.x - start.x, dz = target.z - start.z
    const totalDist = Math.hypot(dx, dz), reach = Math.min(totalDist, 30)
    const fraction = totalDist > 0 ? reach / totalDist : 0
    // Trace the downhill skyline once per phrase. A point beyond a brow
    // must clear the steepest sightline so far from the trailing eye.
    if (origin !== start || endX !== target.x || endZ !== target.z) {
      origin = start
      endX = target.x
      endZ = target.z
      const eyeY = start.y + 1.5
      let slope = -Infinity
      for (let i = 0; i < lights.count; i++) {
        const t = (i + .5) / lights.count, u = t * fraction
        const ground = surface(start.x + dx * u, start.z + dz * u)
        slope = Math.max(slope, Math.min(0, (ground - eyeY) / (8.7 + reach * t)))
        brow[i] = eyeY + slope * (8.7 + reach * t)
      }
    }
    const breath = Math.pow(Math.max(0, Math.sin(age * Math.PI)), .55)
    // Carry a dimmer travelling light through the attack and release too.
    // The envelope still takes every core and halo to zero at both ends.
    const afterglow = .49 * (1 - smooth(.51, .89, breath))
    for (let i = 0; i < lights.count; i++) {
      const t = (i + .5) / lights.count, phase = seconds * 5 + i * 2.4
      const arc = Math.sin(t * Math.PI), u = t * fraction
      // Sample at the final float32 coordinates, even along abrupt deck edges.
      const bend = 2.1 * Math.sin(2 * Math.PI * t) * arc * fraction / 30
      const px = Math.fround(start.x + dx * u - dz * bend + arc * .73 * Math.sin(phase))
      const pz = Math.fround(start.z + dz * u + dx * bend + arc * .73 * Math.cos(phase))
      const groundY = surface(px, pz)
      pose.position.set(px, Math.max(groundY + 1.15, brow[i] + .55) + arc * 1.6 + .14 * (1 + Math.sin(phase * .76)), pz)
      // Let the pulse recede into smaller sparks at the far tip of the arc.
      const wave = Math.max(afterglow, 1 - Math.abs(1.55 * age - t - .26) * 3)
      const pulse = THREE.MathUtils.lerp(wave, -.08, smooth(.77, .88, t))
      pose.scale.setScalar((.095 + .145 * pulse) * breath)
      pose.updateMatrix()
      lights.setMatrixAt(i, pose.matrix)
    }
    lights.instanceMatrix.needsUpdate = true
  }
}

export function summerGames(scene: THREE.Scene, avatarSocket: THREE.Object3D, factory = createGLBPropsFactory(model), journey?: RaceMemory) {
  fitRowlocks(scene)
  const remember = victoryFlags(scene), surge = currentWake(scene)
  const court = group(scene), playerBat = factory.create('HagoitaPaddle')
  const ball = factory.create('Shuttlecock')
  // Xiaolang keeps the same bat in his paw through warm-up and play.
  court.add(ball)
  const trail = shuttleTrail(court), course = flightCourse(scene, factory, rings)
  const regatta = flightCourse(scene, factory, regattaBuoys), skyglide = flightCourse(scene, factory, skyglideRings)
  const guide = homewardGuidance(scene), fireflies = nightFireflies(scene)
  avatarSocket.add(playerBat)
  playerBat.visible = false
  playerBat.position.set(0, 0, 0)
  const swing = new THREE.Quaternion(), axis = new THREE.Vector3(0, 0, 1)
  const face = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.PI / 2)
  ball.add(aura(0xffdd8e, .49))
  const mark = washRing(0xffb25f, 0xfff8c6, .24)
  mark.rotation.x = -Math.PI / 2
  const outline = washRing(0x8c4440, 0xaf7650, .31)
  outline.position.z = -.015
  outline.renderOrder = -1
  outline.material.uniforms.strength.value = .73
  mark.add(outline)
  const shade = new THREE.Mesh(new THREE.CircleGeometry(.32, 24), new THREE.ShaderMaterial({
    transparent: true, depthWrite: false,
    vertexShader: `varying vec2 p;
      void main(){ p = uv * 2. - 1.; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }`,
    fragmentShader: `varying vec2 p;
      void main(){ gl_FragColor = vec4(.044,.023,.058,.63 * (1. - smoothstep(.2,1.,length(p)))); }`,
  }))
  shade.rotation.x = -Math.PI / 2
  court.add(mark, shade)
  const update = (game: Minigame | undefined, seconds: number, player: PlayerPhysics, onHomewardRing?: (index: number) => void, progress = journey) => {
    remember(seconds, progress ?? islandSessions.get(scene)?.journey)
    surge(seconds, player.boat)
    court.visible = playerBat.visible = game?.kind === 'battledore'
    if (game?.kind === 'battledore') {
      ball.position.copy(game.ball)
      trail(game, seconds, ball)
      shade.position.set(game.ball.x, buildings.court.y + .09, game.ball.z)
      mark.position.set(game.target.x, buildings.court.y + .08, game.target.z)
      const ready = game.canHit(player), pulse = Math.sin(seconds * (ready ? 12 : 5.3))
      mark.scale.setScalar((ready ? 1.14 : .93) + pulse * .052)
      const wash = mark.material.uniforms
      wash.ink.value.setHex(ready ? 0x25efba : game.incoming ? 0xffae48 : 0x98cbd5)
      wash.light.value.setHex(ready ? 0xf5ff99 : game.incoming ? 0xfff6b0 : 0xfff8ee)
      wash.flow.value = outline.material.uniforms.flow.value = seconds * 2.8
      wash.strength.value = (ready ? 1.62 : 1.09) + .12 * pulse
      outline.material.uniforms.light.value.setHex(ready ? 0x168a76 : 0xaf7650)
      // Cancel the wrist's twist while keeping the handle exactly at HandToolR.
      avatarSocket.getWorldQuaternion(playerBat.quaternion).invert()
        .multiply(swing.setFromAxisAngle(axis, paddleAngle(game.swing))).multiply(face)
    }
    course(game?.kind === 'flightTrial' ? game : undefined, seconds)
    regatta(game?.kind === 'regatta' ? game : undefined, seconds)
    skyglide(game?.kind === 'skyglide' ? game : undefined, seconds)
    guide(player, seconds, onHomewardRing, !!game)
    fireflies(player, seconds)
  }
  update.resetHomeward = () => guide.reset()
  return update
}
