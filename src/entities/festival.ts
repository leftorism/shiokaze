import * as THREE from 'three'
import { buildings } from '../world/islandLayout'
import { islandIds, islands, smooth } from '../world/islandTerrain'
import { batch, beam, group, oval, seeded } from '../world/model'
import { aura } from './trinkets'

export interface Performance { full: boolean; time: number; duration: number }

export function festival(scene: THREE.Scene) {
  const { x, y, z } = buildings.tower
  const pennants = Array.from({ length: 12 }, (_, index) => {
    const banner = group(scene, x + (index % 6 - 2.5) * 1.25, y + 8.5, z + (index < 6 ? 3.32 : -3.32))
    const ribbon = new THREE.Mesh(new THREE.PlaneGeometry(.34, 3.64, 1, 12), new THREE.MeshBasicMaterial({ color: [0xee5031,0xffcd4c,0x3fbeab,0xfff4c9][index % 4], side: THREE.DoubleSide }))
    ribbon.position.y = -1.82
    banner.add(ribbon)
    return ribbon.geometry.getAttribute('position')
  })
  const reed = group(scene, x, y + 5.55, z + 1.57)
  oval(reed, 0xffb137, 0, 0, 0, .21, .87, .13)
  reed.add(aura(0xffbe4e, 2))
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
  batch(seed, false)
  const floaters = Array.from({ length: 32 }, () => {
    const head = seed.clone()
    scene.add(head)
    head.add(aura(0xffb622, .78))
    return head
  })
  return (seconds: number, installed: boolean, show?: Performance) => {
    const time = show?.time ?? 0
    reed.visible = installed && (!show || time > 1.28)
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
      ring.scale.setScalar(9 + phase * (index ? 56 : 91))
      ring.material.opacity = wind * Math.sin(phase * Math.PI)
    })
    rain.visible = wind > 0
    floaters.forEach((head, index) => {
      head.visible = rain.visible
      if (!head.visible) return
      const { angle, speed, phase } = petals[index]
      const radius = 4 + index * 1.6
      const bearing = angle + time * .39 * speed
      head.position.set(x + Math.cos(bearing) * radius, y + (12 + radius * 1.54) * (1 - (phase + time * .11 * speed) % 1), z + Math.sin(bearing) * radius)
      head.rotation.set(.35 * Math.sin(bearing), angle, .64 * Math.cos(bearing))
      head.scale.setScalar(wind * (.37 + .03 * radius))
    })
    if (!rain.visible) return 0
    petals.forEach(({ angle, radius, phase, speed }, index) => {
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
