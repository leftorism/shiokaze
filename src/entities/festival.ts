import * as THREE from 'three'
import { buildings, islandIds, islands, smooth } from '../world/archipelagoV2'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import { beam, group, oval, seeded } from '../world/model'
import { gouache, noiseGLSL } from '../render/pixelRenderer'
import { daylight } from '../world/daylightMoods'

// Keep the live light/shadow uniforms. A clone of the cached paint would freeze
// the sky at the time the prop was made, and changing it would tint other props.
export function translucentPaint(color: number, highlight: number, opacity: number) {
  const paint = gouache(color)
  return new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, side: THREE.DoubleSide, forceSinglePass: false,
    defines: { ...paint.defines },
    uniforms: { ...paint.uniforms, highlight: { value: new THREE.Color(highlight) }, opacity: { value: opacity } },
    vertexShader: paint.vertexShader,
    fragmentShader: `
      #define main paintSurface
      ${paint.fragmentShader}
      #undef main
      uniform vec3 highlight;
      uniform float opacity;
      void main() {
        paintSurface();
        float facing = abs(dot(normalize(norm), normalize(cameraPosition - world)));
        float edge = pow(1. - min(1., facing), 2.);
        gl_FragColor.rgb = mix(gl_FragColor.rgb, highlight, .12 + .78 * edge);
        gl_FragColor.a = opacity * (.68 + .32 * edge);
      }`,
  })
}

// A strip only shades the painted band, even when a sound wave spans an island.
// Across it, a wet wash bleeds out from two broken, slightly uneven brush lines.
export function washRing(color: number, highlight: number, width: number) {
  const geometry = new THREE.BufferGeometry()
  const positions: number[] = [], uv: number[] = [], triangles: number[] = []
  for (let i = 0; i <= 96; i++) {
    const angle = i * Math.PI / 48
    for (const side of [-1, 1]) {
      const radius = 1 + side * width
      positions.push(radius * Math.cos(angle), radius * Math.sin(angle), 0)
      uv.push(angle, side)
    }
    const k = 2 * i
    if (i) triangles.push(k - 2, k - 1, k, k, k - 1, k + 1)
  }
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3))
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2))
  geometry.setIndex(triangles)
  const material = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, side: THREE.DoubleSide, forceSinglePass: true,
    uniforms: { ink: { value: new THREE.Color(color) }, light: { value: new THREE.Color(highlight) },
      flow: { value: 0 }, strength: { value: 1 }, foamTint: daylight.uniforms.foamTint },
    vertexShader: `varying vec2 brush;
      void main() {
        brush = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.);
      }`,
    fragmentShader: `varying vec2 brush;
      uniform vec3 ink, light, foamTint;
      uniform float flow, strength;
      ${noiseGLSL}
      void main() {
        float a = brush.x, across = brush.y;
        vec2 dir = vec2(cos(a), sin(a));
        float fibre = wash(dir * 24. + across * 3.);
        float curl = sin(3. * a - flow + .4 * sin(5. * a + flow));
        float d = across - .12 * curl - .065 * sin(9. * a + flow) - .1 * (fibre - .5);
        float aa = min(.34, .55 * fwidth(d));
        float ridge = 1. - smoothstep(.035, .23 + aa, abs(d));
        float echo = 1. - smoothstep(.0, .14 + aa, abs(d + .38 + .075 * curl));
        float wet = 1. - smoothstep(.04, .95, abs(d));
        float pulse = .5 + .5 * curl;
        float alpha = (.37 * wet + .64 * ridge + .34 * echo * pulse) * (.74 + .26 * fibre);
        alpha *= (1. - smoothstep(.72, 1., abs(across))) * strength;
        vec3 tint = mix(ink, light, ridge * (.55 + .45 * pulse));
        gl_FragColor = vec4(tint * mix(vec3(1.), foamTint, .34), min(1., alpha));
      }`,
  })
  return new THREE.Mesh(geometry, material)
}

// Eight facets, a cupped centre, curled lip and a tiny cleft at the tip.
export function petalGeometry() {
  const geometry = new THREE.BufferGeometry()
  const points = [
    [0, .08, -.14], [0, -1, .2], [.43, -.46, .04], [.63, .23, .11], [.37, .94, .31],
    [.06, .78, .22], [-.25, .98, .36], [-.57, .34, .14], [-.44, -.38, -.03],
  ]
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(points.flat(), 3))
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(points.flatMap(([x, y]) => [x * .72 + .5, y * .5 + .5]), 2))
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(points.flatMap(([, y]) =>
    [1, .88 + .12 * y, .81 + .16 * y]), 3))
  geometry.setIndex(Array.from({ length: 8 }, (_, i) => [0, i + 1, (i + 1) % 8 + 1]).flat())
  geometry.computeVertexNormals()
  return geometry
}

// Shared soft halo for the chime, wind seeds and shuttle.
let glow: THREE.CanvasTexture | undefined
export function aura(color: number, radius: number) {
  if (!glow) {
    const canvas = document.createElement('canvas')
    canvas.width = canvas.height = 64
    const ctx = canvas.getContext('2d')!
    const light = ctx.createRadialGradient(32, 32, 0, 32, 32, 32)
    light.addColorStop(0, '#fff')
    light.addColorStop(.4, '#ffffff66')
    light.addColorStop(1, '#ffffff00')
    ctx.fillStyle = light
    ctx.fillRect(0, 0, 64, 64)
    glow = new THREE.CanvasTexture(canvas)
  }
  const halo = new THREE.Sprite(new THREE.SpriteMaterial({ map: glow, color, transparent: true,
    opacity: .8, depthWrite: false, blending: THREE.AdditiveBlending }))
  halo.scale.setScalar(radius * 2)
  return halo
}

export interface Performance { full: boolean; voices?: number; time: number; duration: number }

function paperTag() {
  const geometry = new THREE.BufferGeometry()
  const positions = new THREE.BufferAttribute(new Float32Array(15 * 3 * 3), 3).setUsage(THREE.DynamicDrawUsage)
  const indices: number[] = [], colors: number[] = [], uv: number[] = []
  for (let row = 0; row <= 14; row++) for (let col = 0; col < 3; col++) {
    const i = row * 3 + col
    if (row && col) indices.push(i - 4, i - 1, i, i - 4, i, i - 3)
    const gold = row === 12 || row === 1
    colors.push(...new THREE.Color(gold ? 0xffc466 : col === 1 ? 0xf45132 : 0xd83322).toArray())
    uv.push(col * .5, row / 14)
  }
  geometry.setAttribute('position', positions)
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2))
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3))
  geometry.setIndex(indices)
  const tag = new THREE.Mesh(geometry, gouache(0xffffff, 'painted'))
  // Integrate equal-length strips from the string, leaving the top edge pinned.
  function flutter(seconds: number, wind: number) {
    let y = 0, z = 0
    for (let row = 0; row <= 14; row++) {
      const t = row / 14, wave = seconds * 4.2 - t * 4.7
      const bend = .12 + wind * .48 + (.25 + .24 * wind) * Math.sin(wave)
      const twist = t * (.38 + .25 * wind) * Math.cos(wave + .6)
      if (row) { y -= Math.cos(bend) * 1.38 / 14; z += Math.sin(bend) * 1.38 / 14 }
      for (let col = 0; col < 3; col++) {
        const x = (col - 1) * .21
        positions.setXYZ(row * 3 + col, x * Math.cos(twist), y, z + x * Math.sin(twist) + x * x * .34 * t)
      }
    }
    positions.needsUpdate = true
    geometry.computeVertexNormals()
  }
  flutter(0, 0)
  geometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1.48)
  return { tag, flutter }
}

export function festival(scene: THREE.Scene) {
  const { x, y, z } = buildings.tower
  const pennants = Array.from({ length: 12 }, (_, index) => {
    const banner = group(scene, x + (index % 6 - 2.5) * 1.25, y + 8.5, z + (index < 6 ? 3.32 : -3.32))
    const ribbon = new THREE.Mesh(new THREE.PlaneGeometry(.34, 3.64, 1, 12),
      gouache([0xee5031, 0xffcd4c, 0x3fbeab, 0xfff4c9][index % 4], 'painted'))
    ribbon.position.y = -1.82
    banner.add(ribbon)
    ribbon.geometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 4)
    return ribbon.geometry
  })
  const chime = group(scene, x, y + 7.9, z + 1.57)
  beam(chime, 0xc63424, [0, 0, 0], [0, -3.14, 0], .045)
  const bell = new THREE.Mesh(new THREE.LatheGeometry(
    [[1, -.48], [.94, -.39], [.88, -.2], [.83, .22], [.76, .52], [.62, .76], [.45, .9], [.06, .98]]
      .map(([r, h]) => new THREE.Vector2(r, h)), 40),
    translucentPaint(0x67cbc4, 0xdbfff3, .86))
  bell.position.y = -1.9
  const lip = new THREE.Mesh(new THREE.TorusGeometry(.99, .033, 6, 48), gouache(0xb6f5de))
  lip.rotation.x = Math.PI / 2
  lip.position.y = -.47
  bell.add(lip)
  chime.add(bell)
  oval(chime, 0xffb137, 0, -2.54, 0, .22, .27, .22)
  const { tag, flutter } = paperTag()
  tag.position.y = -3.13
  chime.add(tag)
  bell.add(aura(0xffbe4e, 1.7))
  const circles = islandIds.map((id, index) => {
    const island = islands[id]
    const ring = washRing([0xffcb58, 0xff92b9, 0xff814f, 0x87e2d5][index], 0xfff6cd, .087)
    ring.position.set(island.x, island.peak + 5, island.z)
    ring.rotation.x = -Math.PI / 2
    scene.add(ring)
    return ring
  })
  const random = seeded(671)
  const rain = new THREE.InstancedMesh(petalGeometry(), gouache(0xffffff, 'painted'), 1800)
  rain.name = 'FestivalPetals'
  rain.instanceMatrix.setUsage(THREE.DynamicDrawUsage)
  rain.frustumCulled = false
  const transform = new THREE.Object3D()
  const petals = Array.from({ length: rain.count }, (_, index) => {
    rain.setColorAt(index, new THREE.Color([0xffc54c, 0xfff8dd, 0xffb5ce, 0xf64d42, 0xffdfa2][index % 5]))
    return { angle: random() * Math.PI * 2, radius: random() ** 2 * 98 + 2, phase: random(), speed: random() + .6,
      roll: random() * Math.PI * 2, weight: .73 + random() * .54 }
  })
  scene.add(rain)
  const seed = new THREE.Group()
  beam(seed, 0xffba34, [0, -.38, 0], [0, .18, 0], .023)
  oval(seed, 0xffc532, 0, -.38, 0, .068, .137, .068)
  for (let index = 0; index < 9; index++) {
    const angle = index * Math.PI * 2 / 9
    beam(seed, 0xfff7ba, [0, .16, 0], [.31 * Math.sin(angle), .34, .31 * Math.cos(angle)], .022)
  }
  seed.updateMatrixWorld()
  const parts = seed.children.map(child => {
    const mesh = child as THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>
    const geometry = mesh.geometry.clone().applyMatrix4(mesh.matrixWorld)
    const colors = new THREE.Float32BufferAttribute(new Float32Array(geometry.attributes.position.count * 3), 3)
    const color = mesh.material.uniforms.tint.value
    for (let i = 0; i < colors.count; i++) colors.setXYZ(i, color.r, color.g, color.b)
    return geometry.setAttribute('color', colors)
  })
  const seeds = new THREE.InstancedMesh(mergeGeometries(parts), gouache(0xffffff, 'painted'), 32)
  parts.forEach(g => g.dispose())
  const halos = new THREE.InstancedMesh(new THREE.PlaneGeometry(1.56, 1.56), new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    uniforms: { glow: { value: glow }, tint: { value: new THREE.Color(0xffb622) } },
    vertexShader: `varying vec2 coords;
      void main(){
        coords=uv;
        vec4 center=modelViewMatrix*instanceMatrix*vec4(0.,0.,0.,1.);
        center.xy+=position.xy*length(instanceMatrix[0].xyz);
        gl_Position=projectionMatrix*center;
      }`,
    fragmentShader: `uniform sampler2D glow; uniform vec3 tint; varying vec2 coords;
      void main(){gl_FragColor=vec4(tint, .8*texture2D(glow,coords).a); }`,
  }), seeds.count)
  seeds.name = 'FestivalSeeds'
  halos.name = 'FestivalHalos'
  halos.instanceMatrix = seeds.instanceMatrix
  seeds.instanceMatrix.setUsage(THREE.DynamicDrawUsage)
  seeds.boundingSphere = halos.boundingSphere = new THREE.Sphere(new THREE.Vector3(x, y + 48, z), 78)
  scene.add(seeds, halos)
  return (seconds: number, installed: boolean, show?: Performance) => {
    const time = show?.time ?? 0
    chime.visible = installed && (!show || time > 1.28)
    const voices = show?.voices ?? 1
    chime.rotation.z = Math.sin(seconds * 2.1) * (show ? .15 + voices * .025 : .06)
    tag.rotation.y = Math.sin(seconds * 3) * .85
    const wind = show?.full ? smooth(1.15, 3, time) * (1 - smooth(show.duration - 2, show.duration, time)) : 0
    if (chime.visible) flutter(seconds, wind)
    pennants.forEach((geometry, number) => {
      const vertices = geometry.getAttribute('position')
      for (let index = 0; index < vertices.count; index++) {
        const amount = Math.floor(index / 2) / 12
        const wave = Math.sin(seconds * 4.5 - amount * 5 + number)
        vertices.setX(index, (index % 2 - .5) * .34 + amount * (wind * 2.35 + wave * .29))
        vertices.setY(index, 1.82 - amount * (3.64 - wind * 1.24))
        vertices.setZ(index, amount * (.34 + wave * (.23 + wind * .86)))
      }
      vertices.needsUpdate = true
      geometry.computeVertexNormals()
    })
    circles.forEach((ring, index) => {
      const period = 4.7 - .13 * voices
      const phase = ((time + period - index * .49) % period) / period
      ring.visible = wind > 0
      ring.scale.setScalar(9 + (1 - (1 - phase) ** 1.35) * (index ? 127 : 238))
      ring.material.uniforms.flow.value = time * 2.3 + index
      ring.material.uniforms.strength.value = wind * Math.sin(phase * Math.PI) *
        (.78 + .12 * Math.sin(time * 4 - index) + .024 * voices)
    })
    rain.visible = wind > 0
    seeds.visible = halos.visible = rain.visible
    if (!rain.visible) return 0
    for (let index = 0; index < seeds.count; index++) {
      const { angle, speed, phase } = petals[index]
      const radius = 4 + index * 1.6
      const bearing = angle + time * .39 * speed
      transform.position.set(x + Math.cos(bearing) * radius, y + (12 + radius * 1.54) * (1 - (phase + time * .11 * speed) % 1), z + Math.sin(bearing) * radius)
      transform.rotation.set(.35 * Math.sin(bearing), angle, .64 * Math.cos(bearing))
      transform.scale.setScalar(wind * (.37 + .03 * radius))
      transform.updateMatrix()
      seeds.setMatrixAt(index, transform.matrix)
    }
    seeds.instanceMatrix.needsUpdate = true
    rain.count = Math.min(petals.length, 540 + 180 * voices)
    for (let index = 0; index < rain.count; index++) {
      const { angle, radius, phase, speed, roll, weight } = petals[index]
      // Bounded terminal speed, independent of spawn height. A petal brakes
      // broadside, banks into the crosswind, then turns over on the next gust.
      const height = 19 + radius * 1.24
      const beat = time * (2.9 + speed) + roll
      const bank = Math.sin(beat), gust = Math.sin(time * 1.35 + angle + radius * .09)
      const descent = time * (2.4 + speed * 1.8) * weight - .22 * Math.sin(beat * 2)
      const fall = (phase + descent / height) % 1
      const polar = angle + time * speed * .068 + .024 * gust
      const drift = (.85 * bank + 1.38 * gust) / weight
      const fade = smooth(0, .045, fall) * (1 - smooth(.91, 1, fall))
      const size = (.106 + radius * .0084) * weight * Math.max(.0001, wind * fade)
      transform.position.set(x + Math.sin(polar) * radius + drift, y + (1 - fall) * height - 4,
        z + Math.cos(polar) * radius + .73 * Math.cos(beat) + gust)
      transform.rotation.set(1.15 + .78 * bank + .31 * gust, polar + .65 * Math.cos(beat),
        roll + time * .74 * weight + 1.24 * Math.sin(beat * .59 + angle), 'YXZ')
      transform.scale.set(size, size * (1.18 + .22 * speed), size)
      transform.updateMatrix()
      rain.setMatrixAt(index, transform.matrix)
    }
    rain.instanceMatrix.needsUpdate = true
    return rain.count
  }
}
