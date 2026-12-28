import * as THREE from 'three'
import { buildings, islandIds, islands, smooth } from '../world/archipelagoV2'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import { beam, group, oval, seeded } from '../world/model'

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

export function festival(scene: THREE.Scene) {
  const { x, y, z } = buildings.tower
  const pennants = Array.from({ length: 12 }, (_, index) => {
    const banner = group(scene, x + (index % 6 - 2.5) * 1.25, y + 8.5, z + (index < 6 ? 3.32 : -3.32))
    const ribbon = new THREE.Mesh(new THREE.PlaneGeometry(.34, 3.64, 1, 12), new THREE.MeshBasicMaterial({ color: [0xee5031,0xffcd4c,0x3fbeab,0xfff4c9][index % 4], side: THREE.DoubleSide }))
    ribbon.position.y = -1.82
    banner.add(ribbon)
    return ribbon.geometry.getAttribute('position')
  })
  const chime = group(scene, x, y + 7.9, z + 1.57)
  beam(chime, 0xc63424, [0, 0, 0], [0, -3.8, 0], .045)
  const bell = new THREE.Mesh(new THREE.LatheGeometry(
    [[.06, .98], [.45, .9], [.76, .52], [.88, -.2], [.94, -.39], [1, -.48]].map(([r, h]) => new THREE.Vector2(r, h)), 32),
    new THREE.MeshStandardMaterial({ color: 0x7acaca, metalness: .24, roughness: .24, side: THREE.DoubleSide }))
  bell.position.y = -1.9
  chime.add(bell)
  oval(chime, 0xffb137, 0, -2.54, 0, .22, .27, .22)
  const tag = new THREE.Mesh(new THREE.PlaneGeometry(.42, 1.38), new THREE.MeshStandardMaterial({ color: 0xe24429, side: THREE.DoubleSide }))
  tag.position.y = -3.82
  chime.add(tag)
  bell.add(aura(0xffbe4e, 1.7))
  const circles = islandIds.map((id, index) => {
    const island = islands[id]
    const ring = new THREE.Mesh(new THREE.RingGeometry(.975, 1, 96), new THREE.MeshBasicMaterial({ color: [0xffed8c,0xffb7d1,0xff894b,0xbaffee][index], transparent: true, depthWrite: false, side: THREE.DoubleSide }))
    ring.position.set(island.x, island.peak + 5, island.z)
    ring.rotation.x = -Math.PI / 2
    scene.add(ring)
    return ring
  })
  const random = seeded(671)
  const rain = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(1, 0), new THREE.MeshBasicMaterial(), 1800)
  rain.frustumCulled = false
  const transform = new THREE.Object3D()
  const petals = Array.from({ length: rain.count }, (_, index) => {
    rain.setColorAt(index, new THREE.Color([0xffc336, 0xfff6af, 0xffb9ce, 0xff7749, 0xfffbdb][index % 5]))
    return { angle: random() * 6.28, radius: random() ** 2 * 98 + 2, phase: random(), speed: random() + .6 }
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
  const seeds = new THREE.InstancedMesh(mergeGeometries(parts), new THREE.MeshBasicMaterial({ vertexColors: true }), 32)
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
    pennants.forEach((vertices, number) => {
      for (let index = 0; index < vertices.count; index++) {
        const amount = Math.floor(index / 2) / 12
        const wave = Math.sin(seconds * 4.5 - amount * 5 + number)
        vertices.setX(index, (index % 2 - .5) * .34 + amount * (wind * 2.35 + wave * .29))
        vertices.setY(index, 1.82 - amount * (3.64 - wind * 1.24))
        vertices.setZ(index, amount * (.34 + wave * (.23 + wind * .86)))
      }
      vertices.needsUpdate = true
    })
    circles.forEach((ring, index) => {
      const phase = ((time + 4 - index * .49) % 4) / 4
      ring.visible = wind > 0
      ring.scale.setScalar(9 + phase * (index ? 127 : 238))
      ring.material.opacity = wind * Math.sin(phase * Math.PI)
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
    petals.forEach(({ angle, radius, phase, speed }, index) => {
      if (index >= rain.count) return
      const polar = angle + speed * time * .23
      const fall = (phase + time * .137 * speed) % 1
      const size = (.08 + radius * .008) * wind
      transform.position.set(x + Math.sin(polar) * radius, y + (1 - fall) * (21 + radius * 1.9) - 4, z + Math.cos(polar) * radius)
      transform.rotation.set(time * speed, polar, index + time * 2.6)
      transform.scale.set(size, size * .41, size * 1.74)
      transform.updateMatrix()
      rain.setMatrixAt(index, transform.matrix)
    })
    rain.instanceMatrix.needsUpdate = true
    return rain.count
  }
}
