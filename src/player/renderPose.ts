import * as THREE from 'three'
import { daylight } from '../world/daylightMoods'
import { CHIME_BOOST_CONFIG, lerpAngleRad, sampleSkyKoiPose, SKY_KOI_ORBITS } from '../game/v30Contracts'
import type { PlayerPhysics } from './playerPhysics'

export interface InterpolatedRenderPose {
  readonly x: number
  readonly y: number
  readonly z: number
  readonly yaw: number
  readonly climbPhase: number
  readonly wallContactOffset: number
  readonly wallRun: number
  readonly wallNormal: { readonly nx: number; readonly nz: number }
  readonly boat: { readonly x: number; readonly z: number; readonly yaw: number }
}

/** Sample once per display frame with accumulator / STEP. Never write this pose back to physics. */
export function computeRenderPose(player: PlayerPhysics, alpha: number): InterpolatedRenderPose {
  const t = Math.max(0, Math.min(1, alpha))
  const { boat } = player
  // Preserve exact endpoints, including unwrapped angles on either side of ±π.
  const linear = (a: number, b: number) => t === 1 ? b : a + (b - a) * t
  const angle = (a: number, b: number) => t === 1 ? b : lerpAngleRad(a, b, t)
  const sameNormal = player.prevWallNormal.nx === player.wallNormal.nx && player.prevWallNormal.nz === player.wallNormal.nz
  const rawNx = linear(player.prevWallNormal.nx, player.wallNormal.nx)
  const rawNz = linear(player.prevWallNormal.nz, player.wallNormal.nz)
  const nLen = sameNormal ? 0 : Math.hypot(rawNx, rawNz)
  const wallNormal = sameNormal || nLen < 1e-6
    ? { nx: sameNormal ? player.wallNormal.nx : rawNx, nz: sameNormal ? player.wallNormal.nz : rawNz }
    : { nx: rawNx / nLen, nz: rawNz / nLen }
  return {
    x: linear(player.prevX, player.x),
    y: linear(player.prevY, player.y),
    z: linear(player.prevZ, player.z),
    yaw: angle(player.prevYaw, player.yaw),
    climbPhase: linear(player.prevClimbPhase, player.climbPhase),
    wallContactOffset: linear(player.prevWallContactOffset, player.wallContactOffset),
    wallRun: linear(player.prevWallRun, player.wallRun),
    wallNormal,
    boat: {
      x: linear(boat.prevX, boat.x),
      z: linear(boat.prevZ, boat.z),
      yaw: angle(boat.prevYaw, boat.yaw),
    },
  }
}

// World animation runs before avatar.update. Bind once, then apply the
// companion's simulation clock to the entire school in that same frame.
type CompanionMotion = Partial<Pick<PlayerPhysics, 'koiTimeAt' | 'koiCompanionId' | 'koiCompanionState'>>
export function bindKoiCompanions(scene: THREE.Object3D) {
  const bodies = scene.children.filter(child => child.name === 'SkyKoiSpirit')
  const trails = scene.children.filter(child => child.name === 'SkyKoiStardust')
  const calf = scene.children.find(child => child.name === 'SkyKoiCalf')
  const fish = bodies.map((body, i) => ({
    body, orbit: SKY_KOI_ORBITS[i], trail: trails[i], head: body.getObjectByName('SkyKoiHead'),
  }))
  const mote = new THREE.Object3D()
  const { koiHistorySeconds: history, koiTailOffsetMeters: offset } = CHIME_BOOST_CONFIG
  return (player: CompanionMotion & { x: number; y: number; z: number }, seconds: number, dt: number) => {
    if (!player.koiTimeAt) return
    for (const [index, { body, orbit, head, trail }] of fish.entries()) {
      if (!orbit) continue
      const time = player.koiTimeAt(orbit, seconds)
      const waiting = player.koiCompanionId === orbit.id &&
        (player.koiCompanionState === 'wait' || player.koiCompanionState === 'invite')
      const pose = time === seconds ? undefined : sampleSkyKoiPose(orbit, time)
      if (head) {
        const position = pose ?? body.position, yaw = pose?.yaw ?? -body.rotation.y
        const side = (player.x - position.x) * Math.cos(yaw) + (player.z - position.z) * Math.sin(yaw)
        const look = waiting ? (side > 0 ? -.44 : .44) : 0
        head.rotation.y += (look - head.rotation.y) * (1 - Math.exp(-dt * 4))
      }
      if (!pose) continue
      const visible = Math.hypot(pose.x - player.x, pose.y - player.y, pose.z - player.z) < (body.userData.cutoff ?? 960)
      if (calf && orbit.id === 'koi-upper') {
        // Keep the calf's animated offset and local turn in the new tangent frame.
        const turn = -pose.yaw - body.rotation.y
        calf.position.sub(body.position).applyAxisAngle(THREE.Object3D.DEFAULT_UP, turn).add(pose)
        calf.rotation.y += turn
        calf.visible = visible
      }
      body.visible = visible
      body.position.copy(pose)
      body.rotation.set(pose.pitch, -pose.yaw, body.rotation.z, 'YXZ')
      daylight.uniforms.koiShadows.value[index].set(pose.x, pose.z, Math.sin(pose.yaw), -Math.cos(pose.yaw))
      if (!(trail instanceof THREE.InstancedMesh)) continue
      trail.visible = visible
      if (!visible) continue
      for (let i = 0; i < trail.count; i++) {
        const age = (i * .618 + seconds / history) % 1
        const q = sampleSkyKoiPose(orbit, player.koiTimeAt(orbit, seconds - history * age))
        mote.position.set(q.x - offset * Math.sin(q.yaw) + Math.sin(i * 4.8 + seconds) * age * 4,
          q.y - offset * Math.sin(q.pitch) + 2 * age * Math.cos(i + seconds),
          q.z + offset * Math.cos(q.yaw) + 3 * age * Math.cos(i * 5))
        mote.rotation.set(q.pitch, -q.yaw, 0, 'YXZ')
        mote.scale.set(.16, .15, .86).multiplyScalar((1 - age) * (.7 + .29 * Math.sin(i + seconds * 2)))
        mote.updateMatrix()
        trail.setMatrixAt(i, mote.matrix)
      }
      trail.instanceMatrix.needsUpdate = true
    }
  }
}
