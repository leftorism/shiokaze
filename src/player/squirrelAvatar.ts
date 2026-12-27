import * as THREE from 'three'
import { beam, group, oval } from '../world/model'
import { joint, model } from '../render/models'
import { seaBreeze } from '../world/breeze'
import { clamp } from '../world/islandTerrain'
import { outfitIds, outfits, type Outfit } from '../game/almanacAndRiddles'
import type { PlayerPhysics } from './playerPhysics'

function summerWear(head: THREE.Object3D, torso: THREE.Object3D, hat: THREE.Object3D) {
  const foxMask = model('expansion', outfits.foxMask.id, head)
  foxMask.position.set(.548, .163, .25)
  foxMask.rotation.set(0, 1.06, -.27, 'YXZ')
  foxMask.scale.setScalar(.76)
  const pinwheelPin = model('expansion', outfits.pinwheelPin.id, head)
  pinwheelPin.rotation.set(0, -.55, .49, 'YXZ')
  const rotor = joint(pinwheelPin, 'PinRotor')
  const furoshiki = model('expansion', outfits.furoshiki.id, torso)
  // Tie the bundle above the satchel on the shoulder opposite the curled tail.
  furoshiki.position.set(.245, .255, -.524)
  furoshiki.rotation.set(-.61, -.22, -.135, 'YXZ')
  furoshiki.scale.setScalar(.57)
  beam(furoshiki, 0xb62431, [0, 0, 0], [.06, -.42, .54], .088)
  const starCharm = model('expansion', outfits.starCharm.id, torso)
  starCharm.position.set(-.131, .026, .435)
  starCharm.rotation.set(-.34, -.22, 0)
  starCharm.scale.setScalar(.73)
  const wear = { hat, foxMask, pinwheelPin, furoshiki, starCharm }
  function setOutfits(worn: ReadonlySet<Outfit>) {
    for (const id of outfitIds) wear[id].visible = worn.has(id)
    if (hat.visible) pinwheelPin.position.set(-.56, .596, .305)
    else pinwheelPin.position.set(-.535, .488, .145)
  }
  setOutfits(new Set())
  return { setOutfits, rotor, furoshiki }
}

export function squirrelAvatar(scene: THREE.Scene) {
  const root = group(scene), rig = model('hefeng', 'Hefeng', root)
  const torso = joint(rig, 'Torso'), head = joint(rig, 'Head')
  const cape = joint(rig, 'Cape'), flute = joint(rig, 'Flute'), hat = joint(rig, 'Hat')
  const tailPivot = joint(rig, 'TailPivot'), tail = joint(rig, 'Tail')
  const tailBase = tailPivot.position.clone()
  const limbs = ['L', 'R'].map((suffix, index) => ({
    side: index ? 1 : -1, arm: joint(rig, 'Arm' + suffix), leg: joint(rig, 'Leg' + suffix), ear: joint(rig, 'Ear' + suffix),
  }))
  const { setOutfits, rotor, furoshiki } = summerWear(head, torso, hat)
  let previousTime = 0, motion = 0
  const shadow = new THREE.Mesh(new THREE.CircleGeometry(1, 40), new THREE.MeshBasicMaterial({ color: 0x163d52, transparent: true, opacity: .48, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -2 }))
  shadow.rotation.x = -Math.PI / 2
  scene.add(shadow)
  const specks = Array.from({ length: 12 }, () => oval(scene, 0xfff2cf, 0, 0, 0, .052, .052, .052))
  const joints = { torso, armL: limbs[0].arm, armR: limbs[1].arm, head, cape, flute, legs: limbs.map(limb => limb.leg) }
  return { root, hat, rig: joints, setOutfits, update(player: PlayerPhysics, seconds: number, seated = false) {
    const wind = seaBreeze(seconds)
    const speed = Math.hypot(player.vx, player.vz), glide = player.mode === 'glide', climb = player.mode === 'climb'
    motion = (motion + speed * clamp(seconds - previousTime, 0, .1)) % (2 * Math.PI)
    previousTime = seconds
    rotor.rotation.z = -wind.travel * 8 - motion
    const stride = climb ? .8 : player.mode === 'walk' ? Math.min(1, speed * .18) : 0
    const swing = Math.sin(seconds * (speed > 6 ? 16 : 12)) * stride
    root.position.set(player.x, player.y + (player.mode === 'swim' ? -.53 : 0), player.z)
    root.rotation.y = Math.PI - player.yaw
    torso.position.y = (seated ? .5 : .69) + Math.abs(swing) * .067 + Math.sin(seconds * 3) * .013
    torso.position.z = seated ? .13 : 0
    torso.rotation.x = glide ? 1.02 + clamp(-player.vy * .032, -.21, .31) : climb ? .35 : stride * .16
    head.rotation.x = seated ? -.14 + .04 * wind.gust : glide ? -.66 : .045 * Math.sin(seconds * 2.1)
    head.rotation.y = stride || glide ? 0 : Math.sin(seconds * 1.79) * .17
    tailPivot.rotation.z = player.spin > 0 ? player.spin * 15 : glide ? .13 * Math.sin(seconds * 3) : .89 + .14 * Math.sin(seconds * 4)
    tailPivot.position.copy(tailBase)
    if (seated) { tailPivot.position.x -= .17; tailPivot.position.z += .18 }
    tailPivot.rotation.y = seated ? 1.68 : 0
    tail.rotation.x = seated ? .15 : glide ? -2.16 : -.23 - stride * .43
    cape.scale.set(glide ? 1 : .32, glide ? 1 : .54, glide ? 1 : .46)
    cape.rotation.set(glide ? -.72 + wind.z * .22 : -1.15 + wind.gust * .23, wind.x * .13, wind.z * .11)
    // The open leaf pulls the shoulder tie taut and spreads below the bundle.
    if (furoshiki.visible) {
      furoshiki.position.z = glide ? -.615 : -.524
      cape.rotation.x -= glide ? .31 : .05
    }
    flute.visible = player.song > .78
    for (const { arm, leg, side, ear } of limbs) {
      ear.rotation.z = side * .048 * Math.sin(seconds * 3.8 + side)
      leg.position.y = seated ? .29 : .421
      leg.rotation.x = seated ? -1.33 : glide ? 1.03 : swing * .8 * side
      arm.rotation.x = flute.visible ? -1.69 : seated ? -.63 : climb ? -2.35 + side * swing : -swing * side * .83
      arm.rotation.z = side * (glide ? 1.52 : player.mode === 'air' ? 1.08 : .28)
    }
    const ground = player.shadowY
    shadow.position.set(player.x, ground + .039, player.z)
    const radius = player.riding ? .45 : .57 + Math.min(.25, (player.y - ground) * .018)
    const vertices = shadow.geometry.getAttribute('position')
    for (let index = 1; index < vertices.count; index++) {
      const angle = (index - 1) * Math.PI / 20
      const x = Math.cos(angle) * radius, z = Math.sin(angle) * radius
      const level = player.riding ? ground : Math.max(0, player.floor(player.x + x, player.z - z))
      vertices.setXYZ(index, x, z, clamp(level - ground, -.8, .8))
    }
    vertices.needsUpdate = true
    specks.forEach((speck, index) => {
      const fast = glide && speed > 15
      speck.visible = fast || player.spin > 0
      if (!speck.visible) return
      const angle = index * 2.4 + seconds * 2, phase = fast ? (seconds * 3 + index * .36) % 1 : 1 - player.spin / .42
      speck.position.set(player.x + Math.sin(angle) * (phase + .55) - player.vx * phase * .1,
        player.y + .7 + Math.cos(angle) * .57 - phase * .56, player.z + Math.cos(angle) * .91 - player.vz * phase * .1)
      speck.scale.set(fast ? .014 : .062, fast ? .014 : .052, fast ? .51 : .069)
      speck.rotation.y = -player.yaw
    })
  } }
}
