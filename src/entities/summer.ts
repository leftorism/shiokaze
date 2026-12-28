import * as THREE from 'three'
import type { PlayerPhysics } from '../player/playerPhysics'
import { rings, paddleAngle } from '../game/activities'
import type { Minigame } from '../game/activities'
import { group } from '../world/model'
import { createGLBPropsFactory } from '../world/glbSceneUpgrade'
import { model } from '../render/models'
import { buildings } from '../world/archipelagoV2'
import { aura } from './festival'

export function summerGames(scene: THREE.Scene, avatarSocket: THREE.Object3D, factory = createGLBPropsFactory(model)) {
  const court = group(scene), playerBat = factory.create('HagoitaPaddle'), dogBat = factory.create('HagoitaPaddle')
  const ball = factory.create('Shuttlecock')
  court.add(dogBat, ball)
  avatarSocket.add(playerBat)
  playerBat.visible = false
  playerBat.position.set(0, 0, 0)
  const swing = new THREE.Quaternion(), axis = new THREE.Vector3(0, 0, 1)
  const face = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.PI / 2)
  ball.add(aura(0xffdd8e, .49))
  const mark = new THREE.Mesh(new THREE.RingGeometry(.83, 1, 48), new THREE.MeshBasicMaterial({ color: 0xfff7ad, side: THREE.DoubleSide }))
  mark.rotation.x = -Math.PI / 2
  const outline = new THREE.Mesh(new THREE.RingGeometry(.77, 1.075, 48), new THREE.MeshBasicMaterial({ color: 0x92502e, transparent: true, opacity: .76 }))
  outline.position.z = -.015
  mark.add(outline)
  const shade = new THREE.Mesh(new THREE.CircleGeometry(.22, 16), new THREE.MeshBasicMaterial({ color: 0x392744, transparent: true, opacity: .58 }))
  shade.rotation.x = -Math.PI / 2
  court.add(mark, shade)
  const course = rings.map(target => {
    const root = factory.breezeRing(scene, target)
    const rim = new THREE.Mesh(new THREE.RingGeometry(.91, 1, 64), new THREE.MeshBasicMaterial({ color: 0xffdf72, transparent: true, side: THREE.DoubleSide, depthWrite: false }))
    root.add(rim)
    return { root, rim }
  })
  return (game: Minigame | undefined, seconds: number, player: PlayerPhysics) => {
    court.visible = playerBat.visible = game?.kind === 'battledore'
    if (game?.kind === 'battledore') {
      ball.position.copy(game.ball)
      ball.rotation.set(seconds * 3, seconds * 6, game.incoming ? .97 : -.97)
      shade.position.set(game.ball.x, buildings.court.y + .09, game.ball.z)
      mark.position.set(game.target.x, buildings.court.y + .08, game.target.z)
      mark.scale.setScalar((game.canHit(player) ? 1.24 : .98) + Math.sin(seconds * 9) * .08)
      mark.material.color.setHex(game.canHit(player) ? 0x36ffc1 : game.incoming ? 0xfff388 : 0xfff8ee)
      // Cancel the wrist's twist while keeping the handle exactly at HandToolR.
      avatarSocket.getWorldQuaternion(playerBat.quaternion).invert()
        .multiply(swing.setFromAxisAngle(axis, paddleAngle(game.swing))).multiply(face)
      dogBat.position.set(game.dog.x + .37, game.dog.y + .85, game.dog.z + .55)
      dogBat.rotation.set(.44 + Math.sin(game.dogSwing * 10) * 1.57, Math.PI / 2, 0, 'YXZ')
    }
    course.forEach(({ root, rim }, index) => {
      root.visible = game?.kind === 'flightTrial' && index >= game.passed && index <= game.passed + 2
      if (!root.visible || game?.kind !== 'flightTrial') return
      const active = index === game.passed
      rim.material.color.setHex(active ? 0xfff692 : 0x75c7b6)
      rim.material.opacity = active ? .52 + .26 * Math.sin(seconds * 5) : .11
      root.rotation.z = seconds * (active ? 1.1 : .36)
    })
  }
}
