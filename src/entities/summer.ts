import * as THREE from 'three'
import type { PlayerPhysics } from '../player/playerPhysics'
import { rings, paddleAngle } from '../game/activities'
import type { Flight, Minigame, Rally } from '../game/activities'
import { group } from '../world/model'
import { createGLBPropsFactory } from '../world/glbSceneUpgrade'
import { model } from '../render/models'
import { buildings, smooth } from '../world/archipelagoV2'
import { gouache } from '../render/pixelRenderer'
import { aura, petalGeometry, washRing } from './festival'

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

function flightCourse(scene: THREE.Scene, factory: ReturnType<typeof createGLBPropsFactory>) {
  const feathers = petalGeometry(), paint = gouache(0xffffff, 'painted')
  const transform = new THREE.Object3D(), threads = windThreads()
  const course = rings.map(target => {
    const root = factory.breezeRing(scene, target)
    const rim = washRing(0x7ddfcc, 0xfff7ab, .15)
    rim.scale.setScalar(.861)
    root.add(rim)
    // A passed hoop disappears immediately. Its petals keep their own frame.
    const burst = new THREE.InstancedMesh(feathers, paint, 32)
    burst.name = 'BreezePetals'
    burst.position.copy(target)
    burst.rotation.y = -target.yaw
    burst.instanceMatrix.setUsage(THREE.DynamicDrawUsage)
    burst.boundingSphere = new THREE.Sphere(new THREE.Vector3(), target.radius * 2.4)
    for (let i = 0; i < burst.count; i++)
      burst.setColorAt(i, new THREE.Color([0xfff1a6, 0xa6ffe0, 0xfffcde, 0xffbc83][i % 4]))
    scene.add(burst)
    root.visible = burst.visible = false
    return { root, rim, burst, start: -Infinity, radius: target.radius }
  })
  let flight: Flight | undefined, passed = 0
  return (game: Flight | undefined, seconds: number) => {
    if (flight !== game || (game && game.passed < passed)) {
      flight = game
      passed = 0
      for (const hoop of course) hoop.start = -Infinity
    }
    if (game) {
      while (passed < game.passed && passed < course.length) course[passed++].start = seconds
    }
    for (const [index, hoop] of course.entries()) {
      const { root, rim, burst, radius } = hoop
      root.visible = !!game && index >= passed && index <= passed + 2
      const active = root.visible && index === passed
      if (root.visible) {
        if (active && threads.parent !== root) root.add(threads)
        rim.material.uniforms.light.value.setHex(active ? 0xfff6a0 : 0x9de6dc)
        rim.material.uniforms.strength.value = active ? .92 + .18 * Math.sin(seconds * 4.6) : .3
        rim.material.uniforms.flow.value = seconds * (active ? 4.7 : 1.5) + index
        root.rotation.z = .13 * Math.sin(seconds * 1.1 + index)
        if (active) {
          threads.rotation.z = seconds * 1.82
          threads.material.uniforms.phase.value = seconds * 3.9
        }
      }
      const age = (seconds - hoop.start) / .88
      burst.visible = age >= 0 && age < 1
      if (!burst.visible) continue
      const spread = 1 - (1 - age) ** 3
      for (let i = 0; i < burst.count; i++) {
        const a = i * Math.PI / 16 + .38 * spread + .07 * Math.sin(i * 4 + age * 6)
        const r = radius * (.81 + (.39 + .095 * (i % 6)) * spread)
        transform.position.set(r * Math.cos(a), r * Math.sin(a) + age * (.64 - age),
          -spread * (1.2 + Math.sin(i * 3.6) * 1.64))
        transform.rotation.set(.83 * Math.sin(i + age * 8), .65 * Math.cos(i * 2 - age * 6), a - 1.17 + .47 * age)
        const size = (.16 + i % 4 * .04) * (1 - smooth(.22, 1, age))
        transform.scale.set(size * .55, size * 1.45, size)
        transform.updateMatrix()
        burst.setMatrixAt(i, transform.matrix)
      }
      burst.instanceMatrix.needsUpdate = true
    }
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

export function summerGames(scene: THREE.Scene, avatarSocket: THREE.Object3D, factory = createGLBPropsFactory(model)) {
  const court = group(scene), playerBat = factory.create('HagoitaPaddle')
  const ball = factory.create('Shuttlecock')
  // Xiaolang keeps the same bat in his paw through warm-up and play.
  court.add(ball)
  const trail = shuttleTrail(court), course = flightCourse(scene, factory)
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
  return (game: Minigame | undefined, seconds: number, player: PlayerPhysics) => {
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
  }
}
