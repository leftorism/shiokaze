import * as THREE from 'three'
import type { Expedition } from '../game/expedition'
import { piles } from '../game/trails'
import { buildings } from '../world/islandLayout'
import { batch, group, oval, pole, seeded } from '../world/model'
import type { placeGLBSceneUpgrade } from '../world/glbSceneUpgrade'

export function aura(color: number, radius: number) {
  const node = new THREE.Sprite(new THREE.SpriteMaterial({ color, map: glowMap(), transparent: true, opacity: .8, depthWrite: false, blending: THREE.AdditiveBlending }))
  node.scale.setScalar(radius * 2)
  return node
}

let glow: THREE.Texture
function glowMap() {
  if (glow) return glow
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = 64
  const brush = canvas.getContext('2d')!
  const gradient = brush.createRadialGradient(32,32,0,32,32,32)
  gradient.addColorStop(0, '#fff')
  gradient.addColorStop(.4, '#ffffff66')
  gradient.addColorStop(1, '#ffffff00')
  brush.fillStyle = gradient
  brush.fillRect(0,0,64,64)
  glow = new THREE.CanvasTexture(canvas)
  return glow
}

export function souvenirs(scene: THREE.Scene, props: ReturnType<typeof placeGLBSceneUpgrade>['props']) {
  const random = seeded(1147)
  const matrix = new THREE.Object3D()
  const amber = new THREE.MeshBasicMaterial({ color: 0xffad25 })
  const palette = [0x48e9ff, 0x57ffbd, 0xff838e]
  for (const { root, shard } of props.pickups) if (shard) root.add(aura(0x6fffff, .77))
  const cones = props.cones!.mesh
  const centers = new THREE.InterleavedBuffer(cones.instanceMatrix.array, 16).setUsage(THREE.DynamicDrawUsage)
  const lights = new THREE.BufferGeometry()
  lights.setAttribute('position', new THREE.InterleavedBufferAttribute(centers, 3, 12))
  lights.boundingSphere = cones.boundingSphere
  const amberGlow = new THREE.PointsMaterial({ color: 0xffbc39, size: 1.55, map: glowMap(), transparent: true,
    depthWrite: false, blending: THREE.AdditiveBlending })
  scene.add(new THREE.Points(lights, amberGlow))
  const leaves = piles.map(pile => {
    const root = group(scene, pile.x, pile.y, pile.z)
    const colors = pile.spring ? [0xff94af, 0xffddd7, 0xec6a92] : [0xe03510, 0xffad18, 0xf96b27]
    for (let index = 0; index < 36; index++) {
      const angle = index * 2.4, radius = Math.sqrt(random()) * .92
      const leaf = oval(root, colors[index % 3], radius * Math.cos(angle), .09 + (.98 - radius) * .5, radius * Math.sin(angle), .145, .049, .247)
      leaf.rotation.set(random() * .54, angle, random() * .7)
    }
    batch(root, false)
    return { root, pile, colors }
  })
  const burst = new THREE.InstancedMesh(new THREE.OctahedronGeometry(), new THREE.MeshBasicMaterial(), 36 * piles.length)
  burst.frustumCulled = false
  scene.add(burst)
  const lamps = group(scene, buildings.glass.x, buildings.glass.y + 3.46, buildings.glass.z + 2.99)
  for (let index = -3; index <= 3; index++) {
    const color = [...palette, 0xffb92e][(index + 3) % 4]
    const lantern = group(lamps, index * .89, .042 * index ** 2)
    pole(lantern, amber, 0, .38, 0, .02, .54)
    oval(lantern, new THREE.MeshBasicMaterial({ color }), 0, 0, 0, .275, .355, .275)
    for (const side of [-1, 1]) pole(lantern, 0x9e6238, 0, .314 * side, 0, .154, .08)
    lantern.add(aura(color, .91))
  }
  const tint = new THREE.Color()
  return (journey: Expedition, seconds: number) => {
    lamps.visible = journey.hasCopperReed
    lights.setDrawRange(0, cones.count)
    centers.needsUpdate = true
    amberGlow.opacity = .61 + .21 * Math.sin(seconds * 3.2)
    burst.count = 0
    for (const { root, pile, colors } of leaves) {
      root.visible = !journey.opened.has(pile.id)
      const age = journey.popAge(pile.id, seconds)
      if (age > 2.1) continue
      for (let index = 0; index < 36; index++) {
        const angle = index * 2.4 + age * 3, radius = .35 + age * (1 + index % 4 * .4)
        matrix.position.set(pile.x + radius * Math.sin(angle), pile.y + .32 + (5 + index % 5) * age - 4 * age ** 2, pile.z + radius * Math.cos(angle))
        matrix.rotation.set(angle, age * 7, index)
        matrix.scale.set(.114, .038, .195).multiplyScalar(1 - age / 2.1)
        matrix.updateMatrix()
        burst.setMatrixAt(burst.count, matrix.matrix)
        burst.setColorAt(burst.count++, tint.setHex(colors[index % 3]))
      }
    }
    burst.instanceMatrix.needsUpdate = true
    if (burst.instanceColor) burst.instanceColor.needsUpdate = true
  }
}
