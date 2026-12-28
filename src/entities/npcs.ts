import * as THREE from 'three'
import { model, joint } from '../render/models'
import { isTraveler, neighbors, talkableNames, travelers, type Expedition, type TalkableResident } from '../game/expedition'
import type { Rally } from '../game/activities'
import type { PlayerPhysics } from '../player/playerPhysics'
import { clamp, distance, type Point } from '../world/archipelagoV2'

export type Resident = TalkableResident
export const residentNames = talkableNames
export const residentSites = { ...neighbors, ...travelers }
export const residentModels: Record<Resident, string> = {
  松伯: 'Songbo', 波波: 'Nami', 小浪: 'Xiaolang', 茶婶: 'Chashen', 阿澈: 'Ache', 墨墨: 'Momo', 云婆婆: 'Yun', 璃音: 'Liyin',
  花音: 'Hana', 栗婶: 'Kuri', 豆豆: 'Mame', 黑太: 'Kuro', 猿吉: 'Saru', 玄叔: 'Gen', 五郎: 'Goro', 团子: 'CalicoCat',
}

function residentMesh(scene: THREE.Scene, name: Resident) {
  const id = residentModels[name]
  if (name === '团子') {
    const root = model('wildlife', id, scene), tail = joint(root, 'CatTail')
    const height = new THREE.Box3().setFromObject(root).max.y
    return { root, height, animate(seconds: number, wave: number) {
      root.scale.y = 1 + wave * .03
      tail.rotation.y = .33 * Math.sin(seconds * 2.1) + .09 * Math.sin(seconds * 5)
    } }
  }
  const root = model(isTraveler(name) || name === '波波' ? 'expansion' : 'neighbors', id, scene)
  const body = joint(root, id + 'Body'), head = joint(root, id + 'Head')
  const arm = joint(root, id + 'ArmR'), restingHeight = head.position.y
  const height = Math.max(restingHeight + 1.07, new THREE.Box3().setFromObject(head).max.y + .2)
  return { root, height, animate(seconds: number, wave: number, turn: number, greeting: boolean, swing?: number) {
    body.scale.y = 1 + wave * .025
    head.position.y = restingHeight + wave * .033
    head.rotation.z = .043 * Math.sin(seconds * 1.83 + root.position.z)
    head.rotation.y = turn
    if (name === '松伯') arm.rotation.z = greeting ? 2.41 + .36 * Math.sin(seconds * 7) : 0
    if (name === '小浪') arm.rotation.x = swing === undefined ? 0 : -1.04 - Math.sin(swing * 10) * 1.46
    if (name === '玄叔') {
      arm.rotation.z = .18 * Math.sin(seconds * 2.25)
      arm.rotation.x = -.07 + .08 * Math.cos(seconds * 2.25)
    }
  } }
}

function islander(scene: THREE.Scene, name: Resident, journey?: Expedition) {
  const { root, height, animate } = residentMesh(scene, name)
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
    const yaw = range < 10 ? Math.atan2(player.x - point.x, player.z - point.z) : .22 * wave
    const delta = yaw - root.rotation.y
    root.rotation.y += Math.atan2(Math.sin(delta), Math.cos(delta)) * (1 - Math.exp(-dt * 5))
    animate(seconds, wave, range < 10 ? Math.sin(delta) * .38 : .11 * wave,
      greeting || (range < 23 && (!journey?.hasMainChime || range > 5)), playing ? rally.dogSwing : undefined)
    if (range > 8 || Math.abs(player.y - point.y) > 6 || rally) return
    projection.copy(root.position)
    projection.y += height + (name === '团子' ? .4 : 0) + wave * .08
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
  const residents = residentNames.map(name => islander(scene, name, journey))
  let previous = 0
  return (player: PlayerPhysics, seconds: number, camera: THREE.Camera, focus: Point, greeting: boolean, rally?: Rally) => {
    camera.updateMatrixWorld()
    for (const update of residents) update(player, seconds, seconds - previous, camera, focus, greeting, rally)
    previous = seconds
  }
}
