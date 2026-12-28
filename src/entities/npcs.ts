import * as THREE from 'three'
import { model, joint } from '../render/models'
import { names, neighbors } from '../game/expedition'
import type { Neighbor, Expedition } from '../game/expedition'
import type { Rally } from '../game/activities'
import type { PlayerPhysics } from '../player/playerPhysics'
import { clamp, distance, type Point } from '../world/archipelagoV2'

export const residentModels: Record<Neighbor, string> = {
  松伯: 'Songbo', 波波: 'Bobo', 小浪: 'Xiaolang', 茶婶: 'Chashen', 阿澈: 'Ache', 墨墨: 'Momo', 云婆婆: 'Yun', 璃音: 'Liyin',
}
export type Resident = Neighbor
export const residentNames = names
export const residentSites = neighbors

function residentMesh(scene: THREE.Scene, name: Resident) {
  const id = residentModels[name]
  if (name !== '波波') return { root: model('neighbors', id, scene), id }
  // Older asset bundles still name the otter Nami.
  try { return { root: model('neighbors', id, scene), id } }
  catch { return { root: model('expansion', 'Nami', scene), id: 'Nami' } }
}

function islander(scene: THREE.Scene, name: Resident, journey?: Expedition) {
  const { root, id } = residentMesh(scene, name)
  const body = joint(root, id + 'Body'), head = joint(root, id + 'Head')
  const arm = joint(root, id + 'ArmR'), restingHeight = head.position.y
  const crown = new THREE.Box3().setFromObject(head).max.y - restingHeight
  const bubble = document.createElement('span')
  bubble.className = 'speech'
  bubble.hidden = true
  document.getElementById('bubbles')!.append(bubble)
  const projection = new THREE.Vector3()
  return (player: PlayerPhysics, seconds: number, dt: number, camera: THREE.Camera, focus: Point, greeting: boolean, rally?: Rally) => {
    const site = journey?.siteFor(name) ?? residentSites[name]
    const playing = name === '小浪' && rally
    const point = playing ? rally.dog : site
    const range = distance(player, point)
    root.visible = distance(focus, point) < 118
    bubble.hidden = true
    if (!root.visible) return
    const wave = Math.sin(seconds * 2.6 + site.x)
    root.position.set(point.x, point.y + (playing ? rally.dogSwing * .52 : 0), point.z)
    body.scale.y = 1 + wave * .025
    head.position.y = restingHeight + wave * .033
    head.rotation.z = .043 * Math.sin(seconds * 1.83 + site.z)
    const yaw = range < 10 ? Math.atan2(player.x - point.x, player.z - point.z) : .22 * wave
    const delta = yaw - root.rotation.y
    root.rotation.y += Math.atan2(Math.sin(delta), Math.cos(delta)) * (1 - Math.exp(-dt * 5))
    head.rotation.y = range < 10 ? Math.sin(delta) * .38 : .11 * wave
    arm.rotation.z = name === '松伯' && (greeting || (range < 23 && (!journey?.hasMainChime || range > 5))) ? 2.41 + .36 * Math.sin(seconds * 7) : 0
    arm.rotation.x = playing ? -1.04 - Math.sin(rally.dogSwing * 10) * 1.46 : 0
    if (range > 8 || Math.abs(player.y - point.y) > 6 || rally) return
    projection.copy(root.position)
    projection.y += head.position.y + Math.max(1.07, crown + .2) + wave * .08
    projection.project(camera)
    if (Math.abs(projection.z) > 1 || Math.abs(projection.x) > 1 || Math.abs(projection.y) > 1) return
    bubble.hidden = false
    const text = `${name}  ···`
    if (bubble.textContent !== text) bubble.textContent = text
    bubble.style.left = `${clamp((projection.x + 1) * 50, 5.5, 94.5)}%`
    bubble.style.top = `${clamp((1 - projection.y) * 50, 6, 93)}%`
  }
}

export function islanders(scene: THREE.Scene, journey?: Expedition) {
  const residents = names.map(name => islander(scene, name, journey))
  let previous = 0
  return (player: PlayerPhysics, seconds: number, camera: THREE.Camera, focus: Point, greeting: boolean, rally?: Rally) => {
    camera.updateMatrixWorld()
    for (const update of residents) update(player, seconds, seconds - previous, camera, focus, greeting, rally)
    previous = seconds
  }
}
