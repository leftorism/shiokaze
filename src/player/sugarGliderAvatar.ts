import * as THREE from 'three'
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js'
import { KEEPSAKE_OUTFITS, type GazeTarget, type OutfitId } from '../game/v25Contracts'
import type { PhotoAvatarPose } from '../game/v26Contracts'
import { SLOPE_SURF_CONFIG } from '../game/v30Contracts'
import { clone } from 'three/addons/utils/SkeletonUtils.js'
import { joint, model } from '../render/models'
import { gouache } from '../render/pixelRenderer'
import { seaBreeze } from '../world/breeze'
import { islands } from '../world/archipelagoV2'
import { islandSessions, wrist as rallyGrip } from '../game/activities'
import { bindKoiCompanions } from './renderPose'
import { CLIMB_STRIDE, type PlayerPhysics } from './playerPhysics'

export type Outfit = OutfitId
type Side = 'L' | 'R'
type Contact = (side: Side, speed: number) => void
export interface SugarGliderOptions {
  onFootstep?: Contact
  /** Optional, unmodified GLTFLoader scene or Hefeng armature. */
  source?: THREE.Object3D
}
type AvatarRenderPose = Pick<PlayerPhysics, 'x' | 'y' | 'z' | 'yaw'> &
  Partial<Pick<PlayerPhysics, 'climbPhase' | 'wallContactOffset' | 'wallRun' | 'wallNormal'>>
export interface GliderPose {
  renderPose?: AvatarRenderPose
  seated?: boolean
  listening?: number
  photoPose?: PhotoAvatarPose
  cameraPosition?: Pick<THREE.Vector3, 'x' | 'z'>
  cameraYaw?: number
  runStop?: number
  wetShake?: number
  wallNormal?: { nx: number; nz: number }
  wallContactOffset?: number
  wallRun?: number
  mantle?: number | boolean
  /** Normalized pilot inputs. With no input, infer from vertical velocity. */
  dive?: number
  flare?: number
  smile?: number
  flute?: boolean
  swing?: number
  fishing?: { cast?: number; lift?: number; tension?: number }
  paddlePhase?: number
  grips?: Record<Side, THREE.Vector3>
  rally?: boolean
}
type Motion = Pick<PlayerPhysics, 'x' | 'y' | 'z' | 'yaw' | 'vy' | 'mode'> &
  Partial<Pick<PlayerPhysics, 'vx' | 'vz' | 'speed' | 'spin' | 'song' | 'shadowY' | 'waterY' | 'floor' | 'riding' |
    'wallNormal' | 'wallContactOffset' | 'wallRun' | 'climbPhase' | 'mantleRemaining' | 'mantleContact' | 'dew' | 'fluff' | 'seaSkimming' | 'surfing' | 'inThermal' | 'flaring'>> &
  { boat?: { speed: number; sailing?: boolean; rowing?: boolean } }

const { sin, cos, PI, exp, hypot, sqrt, min, max, abs } = Math
const tau = 2 * PI
const rad = PI / 180
const clamp = (x: number, low = 0, high = 1) => min(high, max(low, x))
const mix = (a: number, b: number, t: number) => a + (b - a) * t
function smooth(x: number, a = 0, b = 1) {
  const t = clamp((x - a) / (b - a))
  return t * t * (3 - 2 * t)
}
const wrap = (a: number) => Math.atan2(sin(a), cos(a))
const V = THREE.Vector3, Q = THREE.Quaternion
const up = new V(0, 1, 0)
const idleCurl = [-.093, .085, .314, .34, .35, .34, .35]
const trotStep = .68, hopLength = .98
const cycle = (x: number) => x - Math.floor(x)
// Bench-space tangents. Leave the hip toward -X (Hefeng's right), turn
// forward along the cushion, then lift the last two links over the knees.
const seatYaw = [1.67, 1.79, 2.32, 3.22, 4.08, 4.68, 5.07]
const seatPitch = [-.25, -.108, -.022, .19, .52, .43, -.075]

// Exact critically damped step, including velocity. Changing the target halfway
// through a transition (notably a cancelled glide) never resets the spring.
class Spring {
  x = 0
  velocity = 0
  advance(target: number, dt: number, frequency = 24) {
    const error = this.x - target
    const impulse = this.velocity + error * frequency
    const falloff = exp(-frequency * dt)
    this.x = target + (error + impulse * dt) * falloff
    this.velocity = (this.velocity - frequency * impulse * dt) * falloff
    return this.x
  }
}

// The library's gouache material normally handles instancing only. Keep its
// shared time, fog and shadow uniforms, but skin both positions and normals.
function skinPaint(paint: THREE.Material) {
  if (!(paint instanceof THREE.ShaderMaterial) || paint.vertexShader.includes('skinning_vertex')) return paint
  const material = new THREE.ShaderMaterial({
    uniforms: paint.uniforms, defines: paint.defines, vertexColors: paint.vertexColors, side: paint.side,
    name: 'HefengPigment', fragmentShader: paint.fragmentShader,
    vertexShader: '#include <skinning_pars_vertex>\n' + paint.vertexShader
      .replace('vec4 local=vec4(position,1.);', [
        '#include <beginnormal_vertex>', '#include <skinbase_vertex>', '#include <skinnormal_vertex>',
        '#include <begin_vertex>', '#include <skinning_vertex>', 'vec4 local=vec4(transformed,1.);',
      ].join('\n')).replace('vec3 normalObject=normal;', 'vec3 normalObject=objectNormal;'),
  })
  return material
}

function instance(source?: THREE.Object3D) {
  const template = source ? joint(source, 'Hefeng') : model('hefeng', 'Hefeng')
  // model() returns an Object3D.clone() whose skeleton still references the
  // library's bones. Relink this disposable template before SkeletonUtils.clone.
  if (!source) template.traverse(node => {
    if (node instanceof THREE.SkinnedMesh) {
      const skin = node.skeleton.clone()
      skin.bones = skin.bones.map(b => joint(template, b.name) as THREE.Bone)
      node.skeleton = skin
    }
  })
  const animal = clone(template)
  animal.updateMatrixWorld(true)
  const bones: Record<string, THREE.Bone> = {}
  const rest: Record<string, THREE.Vector3> = {}
  const meshes: THREE.SkinnedMesh[] = []
  animal.traverse(node => {
    if (node instanceof THREE.Bone) {
      bones[node.name] = node
      rest[node.name] = new V().setFromMatrixPosition(node.matrixWorld)
    } else if (node instanceof THREE.SkinnedMesh) meshes.push(node)
  })
  if (!meshes.length || !bones.Pelvis) throw new Error('Hefeng 需要 v2 蒙皮模型')
  // Blender aims each bone's local Y down its link. Rebase the clone once
  // into parallel game axes for analytic IK. Bind positions never move.
  for (const b of Object.values(bones)) {
    b.quaternion.identity()
    b.position.copy(rest[b.name])
    if (b.parent instanceof THREE.Bone) b.position.sub(rest[b.parent.name])
  }
  animal.updateMatrixWorld(true)
  const skeleton = new THREE.Skeleton(meshes[0].skeleton.bones)
  const paints = new Map<THREE.Material, THREE.Material>()
  function material(m: THREE.Material) {
    if (!paints.has(m)) paints.set(m, skinPaint(m))
    return paints.get(m)!
  }
  for (const mesh of meshes) {
    mesh.bind(skeleton, mesh.matrixWorld)
    mesh.material = Array.isArray(mesh.material) ? mesh.material.map(material) : material(mesh.material)
    mesh.frustumCulled = false
  }
  return { animal, bones, rest, skeleton, paints }
}

// Two rigid links with a continuous pole plane. The forearm and hand rotations
// below are relative to their parents, so the socket inherits no elbow twist.
function chain(a: THREE.Bone, b: THREE.Bone, c: THREE.Bone) {
  const l1 = b.position.length(), l2 = c.position.length()
  const first = b.position.clone().normalize(), second = c.position.clone().normalize()
  const axis = new V(), hinge = new V(), lower = new V(), plane = new V(), lastPlane = new V(0, 1, 0), projLast = new V()
  const prevHinge = new V(), prevQa = new Q()
  const prevLower = new V(), prevQb = new Q()
  let hasPrev = false
  const qa = new Q(), qb = new Q(), dq = new Q(), refQ = new Q()
  const solve = (target: THREE.Vector3, pole: THREE.Vector3, end: THREE.Quaternion) => {
    const d = clamp(target.length(), abs(l1 - l2) + .001, l1 + l2 - .0001)
    axis.copy(target).normalize()
    const along = (l1 * l1 - l2 * l2 + d * d) / (2 * d)
    plane.copy(pole).addScaledVector(axis, -axis.dot(pole))
    const planeLen = plane.length()
    if (planeLen < 1e-2) {
      plane.copy(lastPlane).addScaledVector(axis, -axis.dot(lastPlane))
      if (plane.lengthSq() < 1e-6) plane.set(1, 0, 0).addScaledVector(axis, -axis.x)
      plane.normalize()
    } else {
      plane.divideScalar(planeLen)
    }
    if (hasPrev) {
      projLast.copy(lastPlane).addScaledVector(axis, -axis.dot(lastPlane))
      if (projLast.lengthSq() > 1e-6) {
        projLast.normalize()
        const cosA = clamp(plane.dot(projLast), -1, 1)
        const maxStep = .26
        if (cosA < cos(maxStep)) {
          if (cosA < -.999) plane.crossVectors(axis, projLast).normalize()
          else plane.addScaledVector(projLast, -cosA).normalize()
          plane.multiplyScalar(sin(maxStep)).addScaledVector(projLast, cos(maxStep)).normalize()
        }
      }
    }
    lastPlane.copy(plane)
    hinge.copy(axis).multiplyScalar(along).addScaledVector(plane, sqrt(max(0, l1 * l1 - along * along)))
    lower.copy(axis).multiplyScalar(d).sub(hinge)
    hinge.normalize()
    lower.normalize()
    // Parallel-transport BOTH upper and lower link orientations independently across
    // continuous frames so neither link ever resets into an antipodal 180° flip.
    if (!hasPrev) {
      qa.setFromUnitVectors(first, hinge)
      qb.setFromUnitVectors(second, lower)
      hasPrev = true
    } else {
      if (prevHinge.dot(hinge) < -.98) qa.setFromUnitVectors(first, hinge)
      else {
        dq.setFromUnitVectors(prevHinge, hinge)
        qa.copy(dq).multiply(prevQa)
        if (first.dot(hinge) > -.35) {
          refQ.setFromUnitVectors(first, hinge)
          qa.slerp(refQ, .04)
        }
      }
      if (prevLower.dot(lower) < -.98) qb.setFromUnitVectors(second, lower)
      else {
        dq.setFromUnitVectors(prevLower, lower)
        qb.copy(dq).multiply(prevQb)
        if (second.dot(lower) > -.35) {
          refQ.setFromUnitVectors(second, lower)
          qb.slerp(refQ, .04)
        }
      }
    }
    prevHinge.copy(hinge)
    prevQa.copy(qa)
    prevLower.copy(lower)
    prevQb.copy(qb)
    a.quaternion.copy(qa)
    b.quaternion.copy(qa).invert().multiply(qb)
    c.quaternion.copy(qb).invert().multiply(end)
  }
  solve.reset = () => {
    hasPrev = false
    lastPlane.set(0, 1, 0)
  }
  return solve
}

function ribbon(parent: THREE.Group, sign: number) {
  const count = 32, lifetime = .24
  const positions = new THREE.BufferAttribute(new Float32Array(count * 6), 3).setUsage(THREE.DynamicDrawUsage)
  const colors = new THREE.BufferAttribute(new Float32Array(count * 8), 4).setUsage(THREE.DynamicDrawUsage)
  const geometry = new THREE.BufferGeometry()
  const triangles: number[] = []
  const points = Array.from({ length: count }, () => ({ p: new V(), time: -Infinity }))
  let cursor = 0, last = -Infinity
  for (let i = 2; i < count * 2; i += 2) triangles.push(i - 2, i - 1, i, i, i - 1, i + 1)
  geometry.setIndex(triangles)
  geometry.setAttribute('position', positions)
  geometry.setAttribute('color', colors)
  const mesh = new THREE.Mesh(geometry, new THREE.MeshBasicMaterial({
    transparent: true, side: THREE.DoubleSide, vertexColors: true, depthWrite: false, forceSinglePass: true,
  }))
  mesh.frustumCulled = mesh.visible = false
  mesh.name = 'Wingtip' + (sign > 0 ? 'L' : 'R')
  parent.add(mesh)
  const axis = new V(), local = new V(), inverse = new THREE.Matrix4()
  const tint = new THREE.Color(), frost = new THREE.Color(0xd6e4ff)
  return (wrist: THREE.Bone, t: number, opacity: number, reset: boolean, speed = 0, motion?: Motion) => {
    if (reset || opacity < .003 || t - last > lifetime) {
      for (const p of points) p.time = -Infinity
      mesh.visible = false
      last = -Infinity
      if (opacity < .003) return
    }
    if (t - last >= 1 / 125) {
      cursor = (cursor + 1) % count
      last = t
    }
    const head = points[cursor]
    head.p.set(0, 0, -.035).applyMatrix4(wrist.matrixWorld)
    head.time = t
    inverse.copy(parent.matrixWorld).invert()
    const span = mix(.018, .048, smooth(speed, 12, 24))
    const dew = smooth(motion?.dew ?? 0, .15, 1)
    tint.setHex(motion?.inThermal ? 0xffd68a : motion?.seaSkimming ? 0x9afff6 : 0xf2fffd)
    tint.lerp(frost, dew * (.46 + .12 * sin(t * 7 + sign)))
    axis.set(sign, .28, 0).transformDirection(wrist.matrixWorld).transformDirection(inverse)
    let used = 0
    for (; used < count; used++) {
      const sample = points[(cursor - used + count) % count]
      const age = (t - sample.time) / lifetime
      if (age > 1) break
      local.copy(sample.p).applyMatrix4(inverse)
      const width = span * (1 - age) * (.53 + .47 * sin(PI * age))
      for (let j = 0; j < 2; j++) {
        const i = used * 2 + j, w = (j * 2 - 1) * width
        positions.setXYZ(i, local.x + w * axis.x, local.y + w * axis.y, local.z + w * axis.z)
        const glint = dew * max(0, cos(26 * age - t * 8)) ** 8
        colors.setXYZW(i, tint.r, tint.g, tint.b, opacity * (1 - age) ** 1.65 * ((j ? .82 : .4) + .3 * glint))
      }
    }
    geometry.setDrawRange(0, max(0, used - 1) * 6)
    mesh.visible = used > 1
    positions.needsUpdate = colors.needsUpdate = true
  }
}

function contactShadow(parent: THREE.Group, foot: boolean) {
  const geometry = new THREE.RingGeometry(.0001, 1, 24, 5)
  geometry.rotateX(-PI / 2)
  const vertices = geometry.getAttribute('position')
  const color = new THREE.BufferAttribute(new Float32Array(vertices.count * 4), 4)
  for (let i = 0; i < vertices.count; i++) {
    const radius = hypot(vertices.getX(i), vertices.getZ(i))
    color.setXYZW(i, 1, 1, 1, (1 - radius * radius) ** 2)
  }
  geometry.setAttribute('color', color)
  const mesh = new THREE.Mesh(geometry, new THREE.MeshBasicMaterial({
    color: 0x183145, vertexColors: true, transparent: true, depthWrite: false,
    polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -2,
  }))
  mesh.name = foot ? 'PawShadow' : 'BodyShadow'
  parent.add(mesh)
  const normal = up.clone(), local = new V(), inverse = new Q()
  return (p: THREE.Vector3, ground: number, surface: THREE.Vector3, dt: number, height: number, opacity = 1) => {
    normal.lerp(surface, 1 - exp(-24 * dt)).normalize()
    local.copy(p)
    local.y = ground + .018
    parent.worldToLocal(local)
    mesh.position.copy(local)
    mesh.quaternion.setFromUnitVectors(up, normal).premultiply(inverse.copy(parent.quaternion).invert())
    const scale = foot ? .216 : .68 + min(.24, height * .029)
    mesh.scale.set(scale, 1, scale * (foot ? 1.14 : .92))
    mesh.material.opacity = opacity * (foot ? .51 : .38) * exp(-height * (foot ? 7 : .32))
    mesh.visible = mesh.material.opacity > .002
  }
}

function slopeSpray(parent: THREE.Group) {
  const pairs = Array.from({ length: 24 }, () => ({ origin: new V(), born: -Infinity, yaw: 0, power: 0 }))
  const mesh = new THREE.InstancedMesh(new THREE.OctahedronGeometry(1), new THREE.MeshBasicMaterial(), pairs.length * 2)
  mesh.name = 'SlopeSpray'
  mesh.userData.noReflect = true
  mesh.frustumCulled = mesh.visible = false
  mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage)
  parent.add(mesh)
  const transform = new THREE.Object3D(), inverse = new THREE.Matrix4()
  let cursor = 0, remainder = 0
  function reset() {
    remainder = mesh.count = 0
    mesh.visible = false
    for (const pair of pairs) pair.born = -Infinity
  }
  function update(at: AvatarRenderPose, previous: AvatarRenderPose | undefined, seconds: number, travel: number, power: number) {
    if (previous && travel > 0 && power > 0) {
      const winter = islands.winter
      const snow = hypot(at.x - winter.x, at.z - winter.z) < winter.radius
      mesh.material.color.setHex(snow ? 0xe4f7ff : 0xffb7c7)
      remainder += travel
      while (remainder >= .4) {
        remainder -= .4
        const pair = pairs[cursor], fraction = clamp(1 - remainder / travel)
        pair.origin.set(mix(previous.x, at.x, fraction), mix(previous.y, at.y, fraction) + .09, mix(previous.z, at.z, fraction))
        pair.born = seconds
        pair.yaw = at.yaw
        pair.power = power
        cursor = (cursor + 1) % pairs.length
      }
    } else remainder = 0
    if (!mesh.visible && !travel) return
    inverse.copy(parent.matrixWorld).invert()
    mesh.count = 0
    for (let index = 0; index < pairs.length; index++) {
      const pair = pairs[index], age = (seconds - pair.born) / .42
      if (age < 0 || age >= 1) continue
      for (const side of [-1, 1]) {
        const phase = index * 2.4 + side, size = (.065 + .025 * sin(phase)) * (1 - age) * pair.power
        const across = side * (.19 + age * (1.2 + .5 * cos(phase)) * pair.power)
        transform.position.copy(pair.origin)
        transform.position.x += across * cos(pair.yaw)
        transform.position.z += across * sin(pair.yaw)
        transform.position.y += age * (1 - age) * (2.6 + sin(phase)) * pair.power
        transform.position.applyMatrix4(inverse)
        transform.rotation.set(phase + age * 7, phase, side * age * 5)
        transform.scale.set(size, size * .55, size * 1.7)
        transform.updateMatrix()
        mesh.setMatrixAt(mesh.count++, transform.matrix)
      }
    }
    mesh.visible = mesh.count > 0
    mesh.instanceMatrix.needsUpdate = true
  }
  function dispose() {
    mesh.dispose()
    mesh.geometry.dispose()
    mesh.material.dispose()
  }
  return { update, reset, dispose }
}

/** Two broken washes around the waterline and two tapered ribbons in one draw. */
function swimFoam(parent: THREE.Group) {
  const segments = 64, strips = 4, count = strips * (segments + 1) * 2
  const position = new THREE.BufferAttribute(new Float32Array(count * 3), 3).setUsage(THREE.DynamicDrawUsage)
  const color = new THREE.BufferAttribute(new Float32Array(count * 4), 4).setUsage(THREE.DynamicDrawUsage)
  const geometry = new THREE.BufferGeometry(), indices: number[] = []
  for (let i = 0; i < count; i += 2) {
    if (i % (2 * (segments + 1))) indices.push(i - 2, i - 1, i, i, i - 1, i + 1)
  }
  geometry.setIndex(indices)
  geometry.setAttribute('position', position)
  geometry.setAttribute('color', color)
  const mesh = new THREE.Mesh(geometry, new THREE.MeshBasicMaterial({
    transparent: true, vertexColors: true, depthWrite: false, side: THREE.DoubleSide, forceSinglePass: true,
  }))
  mesh.name = 'SwimFoamRing'
  mesh.visible = mesh.frustumCulled = false
  parent.add(mesh)
  return (time: number, alpha: number, wake: number, surfaceY: number) => {
    mesh.visible = alpha > .003
    if (!mesh.visible) return
    mesh.position.y = surfaceY + .026 - parent.position.y
    mesh.material.opacity = alpha
    let j = 0
    for (let strip = 0; strip < strips; strip++) {
      const outer = strip === 1, side = strip === 2 ? -1 : 1
      const age = cycle(time * 7 / PI + .5 * strip)
      for (let i = 0; i <= segments; i++) {
        const t = i / segments, a = tau * t
        const flecks = clamp(.59 + .37 * sin(13 * a - time * 4) + .26 * cos(23 * a + time * 6))
        const radius = .418 + .14 * age + (outer ? .092 : 0) + .019 * cos(7 * a + time * 7)
        const wash = sin(PI * age) ** .65 * (outer ? .58 : .9)
        const broken = smooth(cos(a * 4 - 5 * time + strip) + .57 * sin(a * 9 + time * 3), -.96, .16)
        for (let edge = 0; edge < 2; edge++, j++) {
          const width = (edge - .5) * (.008 + .039 * flecks)
          if (strip < 2) {
            position.setXYZ(j, (radius + width) * sin(a) + .055 * sin(a * 2 - time * 3),
              0, -.55 + (radius + .77 + width) * cos(a))
            color.setXYZW(j, .9, 1, 1, wash * flecks * (edge ? .48 : 1) * (outer ? broken : .36 + .64 * broken))
          } else {
            const x = .29 + t * (.31 + .59 * wake) + .041 * sin(a * 3 - time * 7)
            position.setXYZ(j, side * (x + width * 1.7), 0, .25 - t * (1.1 + 1.43 * wake))
            color.setXYZW(j, .87, .99, 1, wake * sin(PI * t) ** .65 * broken * flecks * (edge ? .34 : 1))
          }
        }
      }
    }
    position.needsUpdate = color.needsUpdate = true
  }
}

function accessories(hat: THREE.Object3D, bones: Record<string, THREE.Bone>) {
  const geometry = new Set<THREE.BufferGeometry>()
  function add(parent: THREE.Object3D, shape: THREE.BufferGeometry, color: number, x = 0, y = 0, z = 0) {
    geometry.add(shape)
    const mesh = new THREE.Mesh(shape, gouache(color))
    mesh.position.set(x, y, z)
    parent.add(mesh)
    return mesh
  }
  function attach(parent: THREE.Object3D, name: string) {
    const item = new THREE.Group()
    item.name = name
    parent.add(item)
    return item
  }
  function piping(parent: THREE.Object3D, curve: THREE.Vector3[], radius: number, color: number) {
    return add(parent, new THREE.TubeGeometry(new THREE.CatmullRomCurve3(curve), curve.length * 2, radius, 5), color)
  }
  const cream = 0xfff9ec, indigo = 0x244a73, brass = 0xf2cf74
  const towel = attach(bones.Head, 'OnsenTowel')
  add(towel, new RoundedBoxGeometry(.46, .067, .283, 2, .03), cream)
  add(towel, new RoundedBoxGeometry(.44, .044, .261, 2, .02), 0xffedd0, 0, -.038, -.005)
  const wave = Array.from({ length: 25 }, (_, i) => new V((i - 12) * .017, .009 * sin(i * PI / 3), .142))
  piping(towel, wave, .007, 0x2d5a88)
  for (const x of [-.158, .158]) add(towel, new RoundedBoxGeometry(.016, .006, .242, 1, .002), 0x2d5a88, x, .034)

  // Follow the sewn-in collar's elliptical cross section and slant.
  const scarf = attach(bones.Chest, 'WindScarf')
  scarf.position.set(0, .086, .016)
  scarf.rotation.set(-.066, 0, .037)
  const collar = (r: number, thickness: number, tint: number, height: number) => {
    const mesh = add(scarf, new THREE.TorusGeometry(r, thickness, 8, 32), tint, 0, height)
    mesh.rotation.x = PI / 2
    mesh.scale.y = .9
  }
  collar(.28, .067, indigo, 0)
  collar(.328, .009, cream, -.043)
  add(scarf, new THREE.SphereGeometry(.079, 10, 7), indigo, -.245, -.041, -.205)
  const tails = [0, 1].map(i => {
    const length = .36 - i * .082
    const tail = attach(scarf, 'ScarfTail' + (i + 1))
    tail.position.set(-.245, -.036, -.214)
    add(tail, new RoundedBoxGeometry(.087, length, .027, 1, .012), indigo, 0, -length / 2)
    add(tail, new RoundedBoxGeometry(.089, .018, .03, 1, .006), cream, 0, .043 - length)
    return tail
  })
  const brooch = attach(bones.Chest, 'ConchBrooch')
  brooch.position.set(-.017, -.094, .268)
  brooch.rotation.z = -.28
  add(brooch, new THREE.SphereGeometry(.065, 16, 10), 0xf4a988).scale.z = .53
  add(brooch, new THREE.TorusGeometry(.064, .007, 6, 24), brass)
  piping(brooch, Array.from({ length: 30 }, (_, i) => {
    const r = .004 + i * .00172, a = i * .34
    return new V(r * cos(a), r * sin(a), .035 * sqrt(1 - (r / .066) ** 2))
  }), .006, cream)
  add(brooch, new THREE.SphereGeometry(.021, 8, 6), brass, 0, -.081, .006).scale.y = 1.27

  const items = { hat, towel, scarf, brooch }
  function setOutfits(worn: ReadonlySet<Outfit> | boolean) {
    for (const { id } of KEEPSAKE_OUTFITS)
      items[id].visible = typeof worn === 'boolean' ? id === 'hat' && worn : worn.has(id)
    if (hat.visible) {
      towel.position.set(0, .568, .333)
      towel.scale.set(1.07, .92, .51)
    } else {
      towel.position.set(0, .764, .044)
      towel.scale.setScalar(1)
    }
  }
  setOutfits(false)
  function flutter(time: number, speed: number, gust: number, wing: number) {
    if (!scarf.visible) return
    const flow = smooth(speed, 1, 22)
    tails.forEach((tail, i) => {
      const wave = sin(time * (6 + i) + i * 1.7)
      tail.rotation.set(.37 + .78 * flow - wing * 1.36 + (.07 + .11 * gust) * wave,
        -.32 + .21 * cos(time * 5 + i), -.58 + .41 * i + (.09 + .11 * flow) * wave, 'ZXY')
    })
  }
  // Paint is cached across the world. Only the accessory geometry belongs to this rig.
  return { ...items, setOutfits, flutter, dispose: () => geometry.forEach(g => g.dispose()) }
}

// A flexible bamboo rod in socket coordinates. The tip can also anchor a line.
function fishingRod(socket: THREE.Bone) {
  // A single flexible surface keeps the raised nodes and bindings on the shaft.
  const profile: THREE.Vector2[] = [], pigments: THREE.Color[] = []
  function ring(y: number, color: number, thickness = 1) {
    profile.push(new THREE.Vector2((.02 - (y + .12) * .0095) * thickness, y))
    pigments.push(new THREE.Color(color))
  }
  ring(-.12, 0x71402d, 0)
  ring(-.12, 0x71402d, 1.1)
  ring(.105, 0x995331, 1.1)
  ring(.13, 0xf1c577, 1.12)
  for (const y of [.14, .42, .67, .89, 1.08, 1.24]) {
    ring(y, 0x536835, 1.12)
    ring(y + .012, 0x96a951, 1.24)
    ring(y + .02, 0xe2d983, 1.06)
    ring(y + .036, 0x84a448)
    ring(y + .064, 0xb6c564)
  }
  ring(1.31, 0xb9432a)
  ring(1.32, 0xe36434)
  ring(1.32, 0xe36434, 0)
  const geometry = new THREE.LatheGeometry(profile, 10)
  const vertices = geometry.getAttribute('position'), uv = geometry.getAttribute('uv')
  const colors = new THREE.Float32BufferAttribute(new Float32Array(vertices.count * 3), 3)
  for (let i = 0; i < vertices.count; i++) {
    const c = pigments[i % profile.length]
    colors.setXYZ(i, c.r, c.g, c.b)
    uv.setXY(i, .12 + uv.getX(i), (vertices.getY(i) + .12) * 3)
  }
  geometry.setAttribute('color', colors)
  const original = vertices.clone(), normals = geometry.getAttribute('normal'), restNormals = normals.clone()
  for (const attribute of [vertices, normals]) {
    if (attribute instanceof THREE.BufferAttribute) attribute.setUsage(THREE.DynamicDrawUsage)
  }
  geometry.boundingSphere = new THREE.Sphere(new V(0, .6, .16), .86)
  const rod = new THREE.Mesh(geometry, gouache(0xffffff, 'painted'))
  rod.name = 'FishingRod'
  const tip = new THREE.Object3D()
  tip.name = 'RodTip'
  rod.add(tip)
  socket.add(rod)
  rod.visible = false
  return (amount: number, cast: number, lift: number, tension: number) => {
    rod.visible = amount > .002
    if (!rod.visible) return
    rod.scale.setScalar(amount)
    rod.rotation.x = .83 - lift * .84 + cast * .88
    const bend = .98 * tension + .22 * cast
    for (let i = 0; i < vertices.count; i++) {
      const y = original.getY(i), u = max(0, y / 1.32)
      vertices.setY(i, y - .22 * bend * bend * u ** 4)
      vertices.setZ(i, original.getZ(i) + .53 * bend * u ** 3)
      // Inverse transpose of the bend, including the shortening at the tip.
      const dy = 1 - .88 / 1.32 * bend * bend * u ** 3, dz = 1.59 / 1.32 * bend * u ** 2
      normals.setY(i, (restNormals.getY(i) - dz * restNormals.getZ(i)) / Math.max(.05, dy))
    }
    vertices.needsUpdate = normals.needsUpdate = true
    tip.position.set(0, 1.32 - .22 * bend * bend, .53 * bend)
  }
}

/** One half-cycle per travelled step. The first part is planted, with equal
 * and opposite ground velocity. The return arc has zero lift at contact. */
function footprint(phase: number, step: number) {
  const u = (phase % 2 + 2) % 2, reach = min(.285, step * .264)
  const stance = 2 * reach / step
  if (u <= stance) return { forward: reach - u * step, lift: 0 }
  const t = (u - stance) / (2 - stance)
  return { forward: reach * (2 * smooth(t) - 1), lift: sin(PI * t) ** 2 }
}

// Each pair travels backwards at ground speed in stance. In the air the
// hind feet trail through extension, then fold forward under the belly.
function boundingPaw(phase: number, fore: boolean) {
  const u = cycle(phase), stance = fore ? .275 : .305
  const start = fore ? .675 : .025
  const t = clamp((u - stance) / (1 - stance))
  // Pick up the hind feet quickly and keep the wrists up until late in
  // flight. Symmetric arcs leave almost no visible four-paw clearance.
  const lift = sin(PI * (fore ? t ** 1.14 : 1 - (1 - t) ** 1.65)) ** 2
  const recover = fore ? smooth(t, 0, .88) : smooth(t, .32, .96)
  const extend = fore ? .108 * lift : -.245 * sin(PI * smooth(t, 0, .75))
  const gather = smooth(t, .25, .6) * (1 - smooth(t, .67, .94))
  return { forward: start - hopLength * (min(u, stance) - stance * recover) + extend, lift, gather }
}

// Local +Z points uphill. Hold points move down at exactly the rate of
// ascent until release (zero world-space slip!), then arc cleanly off the rock.
function grip(phase: number) {
  const u = cycle(phase), t = clamp((u - .58) / .42)
  const arc = sin(PI * t), swing = mix(t, smooth(t), .36)
  return { along: CLIMB_STRIDE * (.29 - u + swing), lift: .074 * arc * arc, arc }
}

export function sugarGliderAvatar(scene: THREE.Object3D, options: SugarGliderOptions | Contact = {}) {
  const config = typeof options === 'function' ? { onFootstep: options } : options
  const { animal, bones: b, rest, skeleton, paints } = instance(config.source)
  const updateCompanions = bindKoiCompanions(scene)
  const root = new THREE.Group()
  root.name = 'HefengPlayer'
  root.add(animal)
  scene.add(root)
  const pelvis = b.Pelvis, spine = b.Spine, chest = b.Chest, head = b.Head
  const tail = Array.from({ length: 7 }, (_, i) => b['Tail' + (i + 1)])
  const hat = joint(animal, 'Hat'), flute = joint(animal, 'Flute')
  const wardrobe = accessories(hat, b)
  const { setOutfits, towel, scarf, brooch } = wardrobe
  let gaze: GazeTarget | null = null
  function setGazeTarget(target: GazeTarget | null) { gaze = target }
  const toolSocket = b.HandToolR, rod = fishingRod(toolSocket)
  const bodyShadow = contactShadow(root, false)
  const foam = swimFoam(root)
  const spray = slopeSpray(root)
  const limbs = (['L', 'R'] as const).map(side => {
    const s = side === 'L' ? 1 : -1
    const shoulder = b['Shoulder' + side], upper = b['UpperArm' + side], wrist = b['Wrist' + side]
    const thigh = b['Thigh' + side], ankle = b['Ankle' + side], foot = b['Foot' + side]
    return {
      side, s, shoulder, upper, wrist, thigh, ankle, foot,
      armLength: b['Forearm' + side].position.length() + wrist.position.length(),
      legLength: b['Shin' + side].position.length() + ankle.position.length(),
      armIK: chain(upper, b['Forearm' + side], wrist),
      legIK: chain(thigh, b['Shin' + side], ankle),
      wristHold: { active: false, releasing: false, lastU: 1, exitWeight: 0, worldPos: new V(), lastWorld: new V(), exitPos: new V(), releaseErr: new V(), protract: new V(), releaseProtract: new V(), lastProtract: new V(), exitProtract: new V() },
      footHold: { active: false, releasing: false, lastU: 1, exitWeight: 0, worldPos: new V(), lastWorld: new V(), exitPos: new V(), releaseErr: new V(), protract: new V(), releaseProtract: new V(), lastProtract: new V(), exitProtract: new V() },
      lastArmTarget: new V(), hasLastArmTarget: false, armSmoothActive: false,
      lastLegTarget: new V(), hasLastLegTarget: false,
      footLevel: 0, hasFootLevel: false,
      mid: b['PatagiumMid' + side], edge: b['PatagiumEdge' + side],
      trail: ribbon(root, s), shadow: contactShadow(root, true),
    }
  })
  const rig = {
    torso: pelvis, pelvis, spine, chest, head, tail, bones: b, flute,
    armL: b.UpperArmL, armR: b.UpperArmR, legs: [b.ThighL, b.ThighR],
    wristL: b.WristL, wristR: b.WristR, wings: [joint(animal, 'PatagiumL'), joint(animal, 'PatagiumR')],
    cape: b.PatagiumMidL, // existing camera/debug inspector's surface handle
  }
  for (const membrane of rig.wings) membrane.visible = false
  const springs = new Map<string, Spring>()
  let dt = 0
  function damp(key: string, target: number, rate = 26) {
    let spring = springs.get(key)
    if (!spring) { spring = new Spring(); springs.set(key, spring) }
    return spring.advance(target, dt, rate)
  }
  const initialState = { phase: .5, bank: 0, wing: 0, pressure: 0, speed: 0, impact: 0, rollout: 0, spinRate: 0 }
  const state = { ...initialState }
  let prev: { t: number; x: number; y: number; z: number; yaw: number; vy: number; mode: string; speed: number; seated: boolean } | undefined
  let heading = 0, opening = 0, climbPhase = 0, climbLatRate = 0, climbAlongRate = 1, climbMoving = false, paddle = 0, spinAngle = 0
  let braceState = 0, hasLastLip = false
  const lastLip = new V()
  let takeoff = Infinity, landing = Infinity, strength = 0, coast = false, summit = Infinity
  let shakeAge = Infinity, brakeAge = Infinity, lastSprint = -Infinity, soaked = false
  let photoHidden = false, waveClock = 0
  let lastPhotoMs: number | undefined
  let recordings = 0, listenedAt = -Infinity
  let blinkAt = 2.31, blinkIndex = 0, started = 0
  const normal = up.clone(), rawNormal = up.clone(), groundPoint = new V(), sample = new V()
  let hasNormal = false
  const target = new V(), pole = new V(), aux = new V(), pivot = new V()
  const invBody = new Q(), shoulderFrame = new Q(), orientation = new Q(), end = new Q(), relative = new Q()
  const parentTail = new Q(), seatedTail = new Q(), tailFrame = new Q(), tailGoal = new Q()
  const groundFrame = new Q()
  const tailBase = tail[0].position.clone()
  const chimeHome = b.Chime.position.clone()
  const rotation = new THREE.Euler()
  const angles = (x: number, y: number, z: number) => orientation.setFromEuler(rotation.set(x, y, z, 'YXZ'))
  const contacts: Side[] = []
  flute.visible = false

  function reset() {
    gaze = null
    if (photoHidden) root.visible = true
    photoHidden = soaked = false
    shakeAge = brakeAge = Infinity
    lastSprint = -Infinity
    waveClock = 0
    lastPhotoMs = undefined
    listenedAt = -Infinity
    prev = undefined
    springs.clear()
    Object.assign(state, initialState)
    dt = heading = opening = climbPhase = climbLatRate = paddle = spinAngle = strength = started = blinkIndex = 0
    climbAlongRate = 1
    climbMoving = false
    braceState = 0
    hasLastLip = false
    lastLip.set(0, 0, 0)
    takeoff = landing = summit = Infinity
    coast = false
    hasNormal = false
    normal.copy(up)
    blinkAt = 2.31
    contacts.length = 0
    for (const wing of rig.wings) wing.visible = false
    for (const limb of limbs) {
      limb.shoulder.position.set(
        rest[limb.shoulder.name].x - rest.Chest.x,
        rest[limb.shoulder.name].y - rest.Chest.y,
        rest[limb.shoulder.name].z - rest.Chest.z,
      )
      limb.shoulder.rotation.set(0, 0, 0)
      limb.armIK.reset()
      limb.legIK.reset()
      limb.wristHold.active = limb.footHold.active = limb.wristHold.releasing = limb.footHold.releasing = false
      limb.wristHold.lastU = limb.footHold.lastU = 1
      limb.wristHold.exitWeight = limb.footHold.exitWeight = 0
      limb.wristHold.lastWorld.set(0, 0, 0)
      limb.wristHold.exitPos.set(0, 0, 0)
      limb.wristHold.releaseErr.set(0, 0, 0)
      limb.wristHold.protract.set(0, 0, 0)
      limb.wristHold.releaseProtract.set(0, 0, 0)
      limb.wristHold.lastProtract.set(0, 0, 0)
      limb.wristHold.exitProtract.set(0, 0, 0)
      limb.footHold.lastWorld.set(0, 0, 0)
      limb.footHold.exitPos.set(0, 0, 0)
      limb.footHold.releaseErr.set(0, 0, 0)
      limb.footHold.protract.set(0, 0, 0)
      limb.footHold.releaseProtract.set(0, 0, 0)
      limb.footHold.lastProtract.set(0, 0, 0)
      limb.footHold.exitProtract.set(0, 0, 0)
      limb.lastArmTarget.set(0, 0, 0)
      limb.hasLastArmTarget = false
      limb.armSmoothActive = false
      limb.lastLegTarget.set(0, 0, 0)
      limb.hasLastLegTarget = false
      limb.footLevel = 0
      limb.hasFootLevel = false
      limb.trail(limb.wrist, 0, 0, true)
    }
    foam(0, 0, 0, 0)
    spray.reset()
    flute.visible = false
    rod(0, 0, 0, 0)
  }

  function update(p: Motion, seconds: number, seat: boolean | GliderPose = false,
    controls: GliderPose | AvatarRenderPose = {}, renderPose?: AvatarRenderPose) {
    const pose = typeof seat === 'boolean' ? ('x' in controls ? {} : controls) : seat
    const samplePose = renderPose ?? ('x' in controls ? controls : pose.renderPose)
    const at = samplePose ?? p
    const seated = typeof seat === 'boolean' ? seat || pose.seated : pose.seated
    const elapsed = prev ? seconds - prev.t : 0
    dt = prev ? clamp(elapsed, 0, .1) : 1 / 60
    updateCompanions(p, seconds, dt)
    const session = islandSessions.get(scene)
    const count = session?.journey.recordedVoices.size ?? 0
    if (prev && count > recordings) listenedAt = seconds
    if (count < recordings) listenedAt = -Infinity
    recordings = count
    const listening = pose.listening ?? (seconds - listenedAt < 1.28 ? 1 : 0)
    const photoPose = pose.photoPose ?? (!elapsed ? session?.photoPose : undefined)
    const waving = photoPose === 'wave'
    if (photoHidden || photoPose === 'hidden') root.visible = photoPose !== 'hidden'
    photoHidden = photoPose === 'hidden'
    // The viewfinder suspends simulation time. Drop the gap on entry or
    // reset, and cap a resumed background frame before advancing the pose.
    if (photoPose) {
      const nowMs = typeof performance !== 'undefined' ? performance.now() : Date.now()
      const photoDt = lastPhotoMs === undefined ? 0 : clamp((nowMs - lastPhotoMs) / 1000, .001, .05)
      lastPhotoMs = nowMs
      if (!elapsed) dt = photoDt
      waveClock = waving ? waveClock + photoDt : 0
    } else {
      lastPhotoMs = undefined
      waveClock = 0
    }
    const wave = damp('wave', waving ? 1 : 0, 18)
    const listen = damp('listen', clamp(listening), 19) * (1 - wave)
    const wind = seaBreeze(seconds)
    if (!prev) { heading = at.yaw; started = seconds }
    const time = seconds - started
    const walk = p.mode === 'walk' && !seated, glide = p.mode === 'glide'
    const airborne = p.mode === 'air', climbing = p.mode === 'climb'
    const sliding = walk && !!p.surfing
    const surf = damp('surf', sliding ? 1 : 0, 26)
    const boat = p.mode === 'boat' || !!p.riding
    const dx = prev ? at.x - prev.x : 0, dz = prev ? at.z - prev.z : 0
    const distance = hypot(dx, dz)
    const discontinuity = elapsed < 0 || elapsed > .32 || distance > max(.8, 32 * elapsed)
    const travel = elapsed > 0 && walk && !sliding && prev?.mode === 'walk' && !prev.seated && !discontinuity ? distance : 0
    const speed = travel > 1e-6 ? travel / elapsed : 0
    const airspeed = max(hypot(p.vx ?? 0, p.vz ?? 0), glide || sliding ? p.speed ?? 0 : 0,
      elapsed > 0 && !discontinuity ? distance / elapsed : 0)
    const carve = surf * smooth(airspeed, 4, SLOPE_SURF_CONFIG.maxSurfSpeed)
    const yawRate = elapsed > 0 && !discontinuity && prev ? wrap(at.yaw - prev.yaw) / elapsed : 0
    const wall = samplePose?.wallNormal ?? pose.wallNormal ?? p.wallNormal
    const lens = pose.cameraPosition ?? (pose.cameraYaw === undefined ? session?.lens : undefined)
    // The bench sets the hips' frame immediately, even if we approached
    // from behind or turned the camera around for a seated portrait.
    if (seated || discontinuity) heading = at.yaw
    const hasWall = climbing && !!wall && hypot(wall.nx, wall.nz) > .001
    const facing = waving && !seated ? (lens ? Math.atan2(lens.x - at.x, at.z - lens.z) : (pose.cameraYaw ?? at.yaw) + PI)
      : hasWall ? Math.atan2(-wall!.nx, wall!.nz) : at.yaw
    heading += wrap(facing - heading) * (1 - exp(-dt * (glide ? 34 : hasWall ? 26 : 15)))
    if (hasWall && prev?.mode === 'climb' && abs(wrap(facing - heading)) < .18) heading = facing
    const look = damp('look', clamp(wrap(facing - heading) + yawRate * .09, -.62, .62), 37)
    const turn = damp('turn', clamp(yawRate / 1.85, -1, 1), 21)
    const inWater = p.mode === 'swim'
    const surfY = p.waterY ?? 0
    if (boat || glide || climbing || discontinuity) {
      soaked = false
      shakeAge = brakeAge = Infinity
      lastSprint = -Infinity
    }
    if (inWater) soaked = true
    if (walk && soaked && (at.y > surfY + .015 || (p.floor?.(at.x, at.z) ?? 0) >= surfY)) {
      soaked = false
      shakeAge = -.45
    }
    if (walk && speed >= 7.2) lastSprint = seconds
    if (walk && !sliding && speed < 2 && seconds - lastSprint < .19 && !discontinuity) {
      lastSprint = -Infinity
      brakeAge = 0
    }
    brakeAge += dt
    shakeAge += dt
    const stop = walk && !sliding ? clamp(pose.runStop ?? sin(PI * clamp(brakeAge / .32))) : 0
    const shake = walk && (shakeAge < .45 || pose.wetShake !== undefined)
      ? clamp(pose.wetShake ?? sin(PI * clamp(shakeAge / .45))) * (1 - max(wave, listen)) : 0
    const shiver = shake * sin(49 * time)
    if (inWater && prev?.mode !== 'swim') {
      opening = 0
      for (const key of ['wings', 'shoulders', 'hind', 'pressure', 'dive', 'flare', 'bank', 'trail']) springs.delete(key)
    }
    const moving = damp('steps', smooth(speed, .015, 1.6), 32) * (inWater ? 0 : 1)
    const sprint = smooth(speed, 5.92, 8)
    const running = damp('run', sprint, 34) * (inWater ? 0 : 1)
    const oldPhase = state.phase
    state.phase += travel * mix(1 / trotStep, 2 / hopLength, sprint)
    contacts.length = 0
    // A bound has two audible impacts, led by the left forepaw at 0 and
    // the right hind paw at .5. Their partners follow by .07 and .015.
    for (let n = Math.floor(oldPhase) + 1; n <= state.phase; n++) {
      contacts.push(n % 2 ? 'R' : 'L')
    }
    state.phase %= 2
    state.speed = sliding ? airspeed : speed
    const gait = PI * state.phase
    const hop = state.phase * .5
    // Use the same grip and kick phases as the IK below. Frame timing disables
    // the mixer's periodic fallback for these surfaces as well as walking.
    let contactSpeed = speed
    const wallRun = samplePose?.wallRun ?? pose.wallRun ?? p.wallRun ?? 0
    const incline = Math.atan(wallRun), alongY = cos(incline), alongZ = sin(incline)
    const slopeScramble = smooth(incline, 16 * rad, 52 * rad)
    const wallZ = samplePose?.wallContactOffset ?? pose.wallContactOffset ?? p.wallContactOffset ?? .5
    let climbLatStep = 0
    if (climbing) {
      const before = climbPhase
      const dy = prev ? at.y - prev.y : 0
      const stride = prev?.mode === 'climb' && !discontinuity ? hypot(distance, dy) : 0
      climbPhase = samplePose?.climbPhase ?? p.climbPhase ?? (prev?.mode === 'climb' ? before + stride / CLIMB_STRIDE : 0)
      const dPhase = climbPhase - before
      if (prev?.mode === 'climb' && !discontinuity) {
        if (stride > 1e-5) climbMoving = true
        else if (Math.abs(dPhase) > 1e-4) climbMoving = false
        climbLatStep = dx * cos(heading) + dz * sin(heading)
        if (dPhase > 1e-5 && stride > 1e-5) {
          const instLat = clamp(climbLatStep / dPhase, -CLIMB_STRIDE, CLIMB_STRIDE)
          const alongMove = dy * alongY + (-dx * sin(heading) - dz * cos(heading)) * alongZ
          const instAlong = clamp(alongMove / (dPhase * CLIMB_STRIDE), .25, 1)
          climbLatRate += (instLat - climbLatRate) * (1 - exp(-dt * 10))
          climbAlongRate += (instAlong - climbAlongRate) * (1 - exp(-dt * 24))
        }
      } else {
        climbLatRate = 0
        climbAlongRate = 1
        climbMoving = false
      }
      if (elapsed > 0 && stride > 0 && stride <= max(.8, 32 * elapsed)) {
        contactSpeed = stride / elapsed
        for (let n = Math.floor(before * 2) + 1; n <= climbPhase * 2; n++)
          contacts.push(n % 2 ? 'R' : 'L')
      }
    } else {
      if (discontinuity || (springs.get('climb')?.x ?? 0) < .001) {
        climbLatRate = 0
        climbAlongRate = 1
      } else {
        const decay = exp(-dt * 12)
        climbLatRate *= decay
        climbAlongRate = 1 + (climbAlongRate - 1) * decay
      }
      climbMoving = false
    }
    const paddleBeat = time * 7
    if (elapsed > 0 && prev?.mode === 'swim' && inWater && !discontinuity && distance > .001) {
      contactSpeed = distance / elapsed
      for (const { side, s } of limbs) {
        const kick = paddleBeat + (s < 0 ? PI : 0) - PI / 2
        if (Math.floor(kick / tau) > Math.floor((kick - elapsed * 7) / tau)) contacts.push(side)
      }
    }
    const handOver = sin(tau * climbPhase)
    if (prev?.mode === 'climb' && airborne && p.vy > 0) summit = 0
    if (prev?.mode === 'walk' && airborne && p.vy > 0) takeoff = 0
    if (walk && prev && (prev.mode === 'air' || prev.mode === 'glide')) {
      landing = 0
      strength = clamp(-prev.vy / 12, .12, 1)
      coast = prev.mode === 'glide' && prev.speed > 11
    }
    takeoff += dt
    landing += dt
    summit += dt
    const coil = smooth(takeoff, 0, .046) * (1 - smooth(takeoff, .046, .08))
    const kick = smooth(takeoff, .06, .114) * (1 - smooth(takeoff, .114, .3))
    const shock = smooth(landing, 0, .064) * (1 - smooth(landing, .064, .21 + .16 * strength)) * strength
    const rollOut = coast ? smooth(landing, 0, .047) * (1 - smooth(landing, .115, .28)) : 0
    const bound = max(running, rollOut * moving)
    const trot = moving * (1 - bound)
    state.impact = shock
    state.rollout = rollOut
    const sit = damp('seat', seated ? 1 : 0)
    const climb = damp('climb', climbing ? 1 : 0)
    const mantle = damp('mantle', pose.mantle === undefined ? 1 - smooth(summit, .07, .245) : clamp(+pose.mantle), 38)
    const overLip = smooth(summit, .045, .225)
    const lip = (climbing || p.mantleRemaining) && p.mantleContact && Number.isFinite(p.mantleContact.y)
      ? p.mantleContact : undefined
    if (lip) { lastLip.set(lip.x, lip.y, lip.z); hasLastLip = true }
    else if (braceState < 1e-4 || discontinuity) hasLastLip = false
    const activeLip = lip ?? (hasLastLip ? lastLip : undefined)
    const lipHeight = activeLip ? activeLip.y - at.y : 0
    const lipZ = activeLip ? (activeLip.x - at.x) * sin(heading) - (activeLip.z - at.z) * cos(heading) : 0
    const braceTarget = lip ? smooth(lipHeight, 1.27, .76) * (climbing ? climb : 1 - smooth(summit, .052, .153)) : 0
    if (discontinuity) braceState = braceTarget
    else {
      const maxBraceStep = dt * 14
      braceState += clamp(braceTarget - braceState, -maxBraceStep, maxBraceStep)
    }
    const brace = braceState
    const vault = brace * smooth(lipHeight, .72, -.04)
    const swimEase = damp('swim', inWater ? 1 : 0)
    const swim = inWater ? 1 : swimEase > .0001 ? swimEase : 0
    const beaching = walk && swim > 0
    const ride = damp('boat', boat ? 1 : 0)
    const sail = damp('sail', boat && p.boat?.sailing ? 1 : 0)
    const rowing = boat && p.boat?.rowing
    const row = rowing ? max(0, ride - sail) : 0
    paddle += dt * (3.48 + .19 * abs(p.boat?.speed ?? 0))
    const stroke = pose.paddlePhase ?? paddle
    const canHoldFlute = !glide && !boat && !inWater && !climbing && !pose.rally && !pose.fishing
    const playing = damp('flute', canHoldFlute && (pose.flute ?? ((p.song ?? 0) > .78)) ? 1 : 0, 32)
    const song = canHoldFlute ? playing * (1 - max(listen, wave)) : 0
    const smile = max(wave, damp('smile', clamp(pose.smile ?? song * .7)))
    const swing = damp('swing', clamp(pose.swing ?? 0), 42)
    const fish = damp('fish', pose.fishing ? 1 : 0)
    const cast = damp('cast', clamp(pose.fishing?.cast ?? 0), 38)
    const lift = damp('lift', clamp(pose.fishing?.lift ?? 0))
    const tension = damp('tension', clamp(pose.fishing?.tension ?? 0))
    const spin = damp('spin', (p.spin ?? 0) > 0 ? 1 : 0, 29)
    state.spinRate += (((p.spin ?? 0) > 0 ? 17 : 0) - state.spinRate) * (1 - exp(-dt * 13))
    spinAngle = (spinAngle + state.spinRate * dt) % tau
    const jump = damp('jump', airborne ? 1 : 0, 30) * (1 - mantle) * (1 - swim) * (1 - brace)
    // Pressure is the last phase in and first phase out. Progress is
    // reversible, including when takeoff/landing interrupt the 240 ms sweep.
    opening = inWater ? 0 : clamp(opening + (glide ? dt : -dt) / .24)
    const shoulders = damp('shoulders', smooth(opening, 0, .65), 65) * (1 - swim)
    const wing = damp('wings', smooth(opening, .06, .83), 65) * (1 - swim)
    const unfurledWing = max(wing, .34 * surf + .14 * carve)
    for (const membrane of rig.wings) membrane.visible = unfurledWing > .02 || opening > .02 || shake > .06
    const spread = damp('hind', smooth(opening, .22, .92), 65) * (1 - swim)
    const pressure = damp('pressure', smooth(opening, .37, 1), 65) * (1 - swim)
    const pull = p.flaring ? 1 : pose.flare
    const diving = damp('dive', glide && !pull ? clamp(pose.dive ?? smooth(-p.vy, 3.4, 9.5)) : 0, 21)
    const dive = pull ? 0 : diving
    const flare = damp('flare', glide ? clamp(pull ?? smooth(p.vy, -.55, 3.2)) : 0, 21)
    const bank = damp('bank', glide ? clamp(yawRate * .32, -34 * rad, 34 * rad) : carve * (.09 + .34 * turn), 18)
    state.wing = unfurledWing
    state.pressure = pressure
    state.bank = bank

    const ground = samplePose && walk ? at.y : p.shadowY ?? p.floor?.(at.x, at.z, at.y) ?? at.y
    const surface = (x: number, z: number) => boat || !p.floor ? ground : max(0, p.floor(x, z, at.y))
    const slopeX = (surface(at.x + .15, at.z) - surface(at.x - .15, at.z)) / .3
    const slopeZ = (surface(at.x, at.z + .15) - surface(at.x, at.z - .15)) / .3
    const slopeMag = hypot(slopeX, slopeZ)
    const slopeBlend = 1 - smooth(slopeMag, 1.15, 1.55)
    rawNormal.set(-slopeX * slopeBlend, 1, -slopeZ * slopeBlend).normalize()
    if (!hasNormal || discontinuity) {
      normal.copy(rawNormal)
      hasNormal = true
    } else {
      normal.lerp(rawNormal, 1 - exp(-dt * 24)).normalize()
    }
    const hill = damp('hill', walk ? clamp(normal.z * cos(heading) - normal.x * sin(heading), -.75, .75) : 0)
    const tired = climb * (1 - smooth(p.fluff ?? 1, 0, .35))
    const breath = sin(2.83 * time) + 1.16 * tired * sin(10.8 * time)
    const strideWave = cos(gait)
    const flight = .5 + .5 * cos(gait - tau * .924)
    const compress = .5 + .5 * cos(gait - tau * .32)
    const bob = trot * (.066 * sin(gait - .46) ** 2 - .019 * cos(2 * gait - .92) - .019)
      + bound * (.092 * flight - .029 * compress)
    const gather = smooth(hop, .045, .18) * (1 - smooth(hop, .7, .92))
    const height = .495 + bob + .012 * trot - (.114 - .06 * gather) * bound - .239 * sit - .117 * ride - .17 * shock
      - .082 * coil + .07 * kick + .082 * wing - .066 * abs(hill) - .058 * spin - .125 * surf - .055 * carve
    const climbSurge = sin(2 * tau * climbPhase)
    let landPitch = .37 * trot + (1.235 + .118 * sin(gait + .38)) * bound - hill * (.36 + .56 * bound)
      - .22 * stop + (incline - .012) * climb + (.88 - .44 * overLip) * mantle
      + 1.375 * shoulders + .245 * dive - 18 * rad * flare + .25 * jump + .17 * spin
      + .16 * shock + .18 * rollOut * (1 - bound) + .135 * row * cos(stroke)
      - .215 * lift - .143 * tension + .13 * cast + .34 * surf + .32 * carve
    // During touchdown the wing fold, running bound and compression overlap.
    // Ease into a 1.18 rad limit, then release it as the rollout ends.
    if (walk && landing < .46 && landPitch > 1.04) {
      const limited = 1.04 + .14 * Math.tanh((landPitch - 1.04) / .14)
      landPitch = mix(limited, landPitch, smooth(landing, .32, .46))
    }
    // Pitch is measured from upright. Keep the hips 20 degrees above
    // horizontal and lift the neck independently of the submerged shoulders.
    const pitch = mix(mix(landPitch, .98, vault), 70 * rad, swim)
    const rock = (5 * rad * trot * strideWave + 4.4 * rad * climb * handOver) * (1 - swim)
    const twist = (.106 * trot * sin(gait) + .055 * climb * cos(tau * climbPhase) + .32 * carve) * (1 - swim)
    const lean = (bank + rock + .09 * turn * (1 - wing) + .09 * sail) * (1 - swim)
    const waterline = .455 - .012 * sin(time * 2.6)
    root.position.set(at.x, (inWater && !samplePose ? surfY : at.y) - swim * waterline, at.z)
    root.rotation.y = PI - heading
    groundFrame.setFromUnitVectors(up, pivot.copy(normal).applyQuaternion(relative.copy(root.quaternion).invert()))
    const shallow = walk && at.y <= surfY + .015 && p.floor && p.floor(at.x, at.z) <= surfY + .015 &&
      (p.floor(at.x + .22, at.z) < surfY || p.floor(at.x - .22, at.z) < surfY ||
        p.floor(at.x, at.z + .22) < surfY || p.floor(at.x, at.z - .22) < surfY)
    const wet = damp('foam', inWater ? 1 : shallow ? .62 : 0, 22)
    foam(time, inWater || shallow ? wet : 0,
      damp('wake', inWater && !discontinuity && elapsed > 0 ? smooth(distance / elapsed, .1, 3.5) : 0, 13), surfY)
    const clearance = mix(.422, .448, slopeScramble) - .015 * climbSurge
    const climbHipAlong = .492 + .012 * climbSurge
    pelvis.position.set(.018 * trot * strideWave, height, .126 * sit + .095 * mantle)
      .lerp(aux.set(.026 * handOver, climbHipAlong * alongY + clearance * alongZ,
        wallZ + climbHipAlong * alongZ - clearance * alongY), climb)
      .lerp(aux.set(0, .335 + .32 * lipHeight, lipZ - .22 + (climbing ? 0 : .19 * overLip)), vault)
      .lerp(aux.set(0, .242, 0), swim)
    if (beaching) pelvis.position.y = max(pelvis.position.y, ground + .24 - root.position.y)
    pelvis.rotation.set(pitch, twist - .095 * turn * (1 - wing) * (1 - swim), lean, 'ZXY')
    invBody.copy(pelvis.quaternion).invert()
    const arch = bound * (.19 * compress - .084 * flight) + climb * (.062 * climbSurge - .03 * slopeScramble)
    spine.rotation.set(.044 * shock + .011 * breath + arch - .045 * bound - .032 * swim,
      (-.13 * turn + .21 * sin(spinAngle) * spin - .73 * twist) * (1 - swim), -.69 * rock)
    chest.position.y = .21 + .008 * breath + .014 * shoulders
    chest.scale.set(1 + .015 * breath, 1 + .009 * breath, 1 + .024 * breath)
    chest.rotation.set((.042 - .032 * climbSurge) * climb - .071 * flare * (1 - swim) - .55 * arch - .13 * bound - .025 * swim,
      .21 * shiver - .18 * look * (1 - swim) + .35 * spin + .36 * sail + .23 * row * sin(stroke)
      - .53 * swing - .22 * cast - .22 * twist, .056 * bank - .18 * rock)
    // The scarf is skinned to Chest. Extend the neck along the chest axis
    // and dorsally so the back of the head clears the collar in a tuck.
    head.position.y = rest.Head.y - rest.Chest.y + .055 * bound + .09 * swim + .022 * climb
    head.position.z = rest.Head.z - rest.Chest.z - .046 * bound - .17 * swim - .018 * climb
    // The rig faces local +Z, with the left ear on +X. Measure from the
    // head joint after torso motion, so bowing does not move the interest point.
    let yawGoal = 0, pitchGoal = 0
    if (gaze && !waving && (walk || seated || glide) && !climbing && !inWater && !pose.rally && airspeed < 15.5 && dive < .12) {
      head.getWorldPosition(sample)
      const east = gaze.x - sample.x, south = gaze.z - sample.z
      const yaw = wrap(heading - Math.atan2(east, -south))
      const range = hypot(east, south)
      if (abs(yaw) <= 125 * rad && range > .01) {
        yawGoal = clamp(yaw, -.58, .58)
        pitchGoal = clamp(Math.atan2(sample.y + .28 - gaze.y, range), -.32, .36)
      }
    }
    const gazeYaw = damp('gazeYaw', yawGoal, 12), gazePitch = damp('gazePitch', pitchGoal, 12)
    const idleLook = .079 * sin(time * 1.64) * (1 - max(moving, wing, song))
    const climbHeadPitch = mix(-.68, -.34, slopeScramble) + .60 * incline
    head.rotation.set(-.82 * pitch - .45 * arch + .075 * bound - .215 * swim + clamp(.024 * sin(time * 2.17) + gazePitch, -.32, .36)
      + (climb * climbHeadPitch + .117 * dive + .085 * song) * (1 - swim),
      -.76 * look - .27 * sail + .08 * climb * handOver + clamp(idleLook + gazeYaw, -.58, .58),
      -.42 * (lean - rock) - .13 * rock - .084 * smile - .13 * wave + .26 * listen + .105 * shiver)
    b.Satchel.rotation.set(.04 * breath + .065 * moving * sin(2 * gait), 0, -.086 * turn)
    b.Chime.rotation.set(.086 * sin(time * 5.7) + .16 * moving * cos(2 * gait) + .28 * wing, 0, -.37 * bank + .12 * sin(time * 4))
    rod(fish, cast, lift, tension)
    flute.visible = song > .03
    b.FluteGrip.scale.setScalar(max(.001, song))
    if (time > blinkAt + .16) {
      blinkAt = time + 2.47 + 1.29 * sin(++blinkIndex * 2.399)
    }
    const blink = smooth(time - blinkAt, 0, .052) * (1 - smooth(time - blinkAt, .065, .157))
    // Sitting teleports the hips onto the seat. Wrap immediately so even
    // the first frame clears the slat, then unfurl with the rising hips.
    const wrapSeat = seated ? 1 : sit
    parentTail.copy(pelvis.quaternion)
    tailFrame.copy(pelvis.quaternion)
    // Wet fur flattens once at the root. A level frame on the first link
    // keeps the remaining six yaw bends horizontal even as the torso bobs.
    tail[0].position.copy(tailBase).lerp(aux.set(0, .024 + waterline, -.19)
      .sub(pelvis.position).applyQuaternion(invBody), swim)
    if (wrapSeat) tail[0].position.lerp(aux.set(-.075, -.01, .024 - pelvis.position.z).applyQuaternion(invBody), wrapSeat)
    tail[0].scale.set(1 + .16 * climb, mix(1, .35, swim) + .16 * climb, 1)
    for (let i = 0; i < 7; i++) {
      const w = i / 6, wave = time * 3.55 - i * .865
      const resting = idleCurl[i] * (1 - wing) * (1 - swim)
      const whip = spinAngle - i * .72
      tail[i].rotation.set(
        (i ? 0 : -pitch - .38 * kick - .26 * flare + .39 * shock + .11 * dive)
          + resting + (.029 + .05 * wing) * sin(wave) * (1 - .89 * dive)
          + .205 * spin * sin(whip) + .066 * shock * (1 - w),
        (-.218 * (i < 3 ? 1 : -.22) * (1 - wing))
          - bank * (.237 - .135 * w) + (.038 + .041 * w) * cos(wave) * (1 - .8 * dive)
          + .232 * spin * cos(whip),
        .064 * sin(wave) * w + .225 * spin * sin(whip + 1.5), 'XYZ')
      seatedTail.copy(angles(seatPitch[i] + .03 * w * sin(wave), seatYaw[i] + .048 * w * cos(wave), -.18 * w))
      tail[i].quaternion.slerp(parentTail.invert().multiply(seatedTail), wrapSeat)
      parentTail.copy(seatedTail)
      // Specify absolute tangents so a turn or a high-frequency whip cannot
      // accumulate into another hook by the end of the seven-link brush.
      const beat = gait - i * .57
      const balance = max(trot + bound, climb, swim, stop, surf) * (1 - max(wrapSeat, wing))
      if (balance > .0001) {
        const vertical = -.24 + .42 * w ** 2 + .075 * sin(beat * 2) - min(hill, 0)
          + bound * (.158 * cos(beat + 1.3) + .015 * w)
        const lateral = -.64 * turn * (.28 + w) + (.09 + .092 * w) * sin(beat)
        const sweep = mix(lateral, (.28 + .24 * w) * sin(time * 5.2 - i * .85) - .3 * turn, swim)
        tailGoal.copy(angles(vertical * (1 - swim) + .58 * stop * w, sweep + stop * (.3 + w) * sin(14 * time - 2.3 * w), 0))
        if (climb > .0001) {
          // Compact waist-high plush 3D S-hook brush: root scoops cleanly
          // below the mailbag (-24°), mid-belly arches outward and upward
          // behind the waist (+45°), and the fluffy dark tip curls back over
          // fully inside the camera frame with phase-lagged lateral sway.
          const sPitch = mix(-.42, -.22, slopeScramble) + 1.08 * sin(PI * Math.pow(w, .82)) + .34 * w
            + .09 * sin(2 * tau * climbPhase - i * .56)
          const sYaw = -.24 * handOver * (1 - .35 * w) + (.28 + .26 * w) * sin(tau * climbPhase - i * .66)
          const sRoll = .16 * handOver * w
          relative.setFromEuler(rotation.set(incline + sPitch, sYaw, sRoll, 'YXZ'))
          tailGoal.slerp(relative, climb * (1 - swim))
        }
        if (surf > .0001) {
          // Keep the brush extended uphill with a lifted tip, countering the turn.
          tailGoal.slerp(angles(.18 + .36 * w * w - min(0, hill) + .046 * sin(wave),
            -.38 * turn * w + .075 * cos(wave), 0), surf)
        }
        tailGoal.premultiply(relative.copy(tailFrame).invert())
        tail[i].quaternion.slerp(tailGoal, balance)
      }
      tailFrame.multiply(tail[i].quaternion)
    }

    wardrobe.flutter(time, airspeed, wind.gust, wing)
    const flutter = wind.gust * .005 + smooth(airspeed, 6, 21) * .008
    const opacity = damp('trail', glide ? smooth(airspeed, 7, 19) * .61 + abs(bank) * .46 :
      surf * smooth(airspeed, 8, 21) * .35, 20)
    for (const { side, s, shoulder } of limbs) {
      const earTwitch = sin(15 * time + s) * smooth(sin(2.52 * time + 1.5 * s), .78, 1)
      const perk = max(0, s * gazeYaw) / .58 + (s * gazeYaw >= 0 && (gazeYaw !== 0 || s > 0) ? 1.55 : .16) * listen
      b['Ear' + side].rotation.set(.16 * perk - .51 * wing - .61 * dive - .32 * coil - .24 * jump - .18 * bound
        + .065 * sin(4 * time + s) + sail * .13 * sin(8 * time + s), .046 * s * breath + s * .1 * perk,
        s * (.067 * wind.gust + .113 * earTwitch + .12 * perk - .34 * tired + .19 * shiver))
      const closed = max(blink, smile)
      const lid = b['Eyelid' + side], lower = b['LowerLid' + side]
      lid.scale.y = 1 - .982 * max(closed, .58 * dive)
      lower.scale.y = 1 - .978 * max(closed, .32 * dive)
      // The glints retract with their lids under the cheek surface. Only
      // the curved lash remains visible at the apex of a smile or blink.
      lid.position.z = lower.position.z = rest[lid.name].z - rest.Head.z - .207 * smooth(closed, .74, .965)
      b['Smile' + side].scale.setScalar(max(.001, smooth(closed, .66, .955)))
      shoulder.position.x = rest[shoulder.name].x - rest.Chest.x
      shoulder.position.y = rest[shoulder.name].y - rest.Chest.y - .145 * (swim + bound) + .042 * climb * s * handOver
      // Let the scapula reach ventrally on descents so the planted palm
      // stays within the two-link reach even at the start of stance.
      shoulder.position.z = rest[shoulder.name].z - rest.Chest.z + .105 * swim - .32 * min(0, hill) * bound
      shoulder.rotation.z = s * (.12 * climb + .112 * shoulders - .09 * wing - .27 * swim) + .105 * bank
    }
    root.updateMatrixWorld(true)
    if (walk || glide) {
      const liftHead = ground + .19 - head.matrixWorld.elements[13]
      if (liftHead > 0) {
        pelvis.position.y += liftHead
        pelvis.updateMatrixWorld(true)
      }
    }
    // The little brass bell is a rigid island of the satchel skin. Bring
    // it around the right flank into the cupped palms, then hang it back.
    b.Chime.position.copy(chimeHome)
    if (listen > .0001) {
      aux.set(.037, .997 + .012 * breath, .418).applyMatrix4(root.matrixWorld)
      b.Satchel.worldToLocal(aux)
      b.Chime.position.lerp(aux, listen)
      b.Chime.position.x -= .365 * sin(PI * listen)
    }
    for (const limb of limbs) {
      const { side, s, thigh, shoulder, upper, wrist, mid, edge } = limb
      const stepPhase = state.phase + (side === 'L' ? 0 : 1)
      const paw = footprint(stepPhase, trotStep)
      const hind = boundingPaw(hop - .5 - (s > 0 ? .015 : 0), false)
      const fore = boundingPaw(hop - (s < 0 ? .07 : 0), true)
      const handPhase = climbPhase + (s > 0 ? 0 : .5)
      const toePhase = climbPhase + (s > 0 ? .56 : .06)
      const hand = grip(handPhase)
      const toe = grip(toePhase)
      const latClamp = clamp(climbLatRate, -.86, .86)
      const handLat = -latClamp * (hand.along / CLIMB_STRIDE) * .72
      const toeLat = -latClamp * (toe.along / CLIMB_STRIDE) * .72
      const resolveWorldHold = (
        hold: { active: boolean; releasing: boolean; lastU: number; exitWeight: number; worldPos: THREE.Vector3; lastWorld: THREE.Vector3; exitPos: THREE.Vector3; releaseErr: THREE.Vector3; protract: THREE.Vector3; releaseProtract: THREE.Vector3; lastProtract: THREE.Vector3; exitProtract: THREE.Vector3 },
        phaseVal: number,
        localX: number,
        localY: number,
        localZ: number,
      ) => {
        sample.set(localX, localY, localZ).applyMatrix4(root.matrixWorld)
        if (discontinuity) {
          hold.active = hold.releasing = false
          hold.lastU = 1
          hold.exitWeight = 0
          hold.protract.set(0, 0, 0)
          hold.releaseProtract.set(0, 0, 0)
          hold.lastProtract.set(0, 0, 0)
          hold.exitProtract.set(0, 0, 0)
          hold.lastWorld.copy(sample)
          return sample
        }
        if (!climbing || climb < .99 || brace > 0 || !climbMoving) {
          if (hold.active || hold.releasing) {
            hold.exitWeight = 1
            hold.exitPos.copy(hold.lastWorld)
            hold.exitProtract.copy(hold.lastProtract)
            hold.active = hold.releasing = false
            hold.lastU = 1
            hold.protract.set(0, 0, 0)
            hold.releaseProtract.set(0, 0, 0)
          }
          if (hold.exitWeight > 0) {
            hold.exitWeight *= exp(-dt * 16)
            if (hold.exitWeight < 1e-4) {
              hold.exitWeight = 0
              hold.exitProtract.set(0, 0, 0)
            } else {
              sample.lerp(hold.exitPos, hold.exitWeight)
            }
          }
          hold.lastWorld.copy(sample)
          return sample
        }
        const u = cycle(phaseVal)
        if (u < .58) {
          if (!hold.active || u < hold.lastU - .2) {
            if (hold.exitWeight > 0) {
              sample.lerp(hold.exitPos, hold.exitWeight)
              hold.exitWeight = 0
              hold.exitProtract.set(0, 0, 0)
            }
            hold.active = true
            hold.releasing = false
            hold.worldPos.copy(sample)
            hold.protract.set(0, 0, 0)
            hold.releaseProtract.set(0, 0, 0)
          }
          hold.lastU = u
          hold.lastWorld.copy(hold.worldPos)
          return sample.copy(hold.worldPos)
        }
        if (hold.active) {
          hold.active = false
          hold.releasing = true
          hold.releaseErr.copy(hold.worldPos).sub(sample)
          hold.releaseProtract.copy(hold.protract)
          hold.protract.set(0, 0, 0)
        }
        hold.exitWeight = 0
        hold.exitProtract.set(0, 0, 0)
        hold.lastU = u
        if (!hold.releasing) {
          hold.lastWorld.copy(sample)
          return sample
        }
        const t = clamp((u - .58) / .42)
        sample.addScaledVector(hold.releaseErr, 1 - mix(t, smooth(t), .36))
        hold.lastWorld.copy(sample)
        return sample
      }
      const strokePhase = paddleBeat + (s > 0 ? 0 : PI)
      const inside = max(0, -bank * s), outside = max(0, bank * s)
      // Root-space contacts are transformed back into pelvic coordinates.
      // Solve Y on the local ground, even when the pelvis pitches and rolls.
      // As the thigh folds up, sweep the toes around the haunch, then bring
      // both soles back under the hips before contact.
      const pass = .024 * smooth(paw.lift, .26, .8)
      const footX = s * mix(mix(mix(.197, .096 + pass, moving), .145 + .045 * hind.gather, bound), .25, surf)
      const footZ = mix(mix(paw.forward * moving, hind.forward, bound), (.135 + .075 * carve) * s, surf)
      const footLift = mix(paw.lift * moving, hind.lift, bound)
      sample.set(footX, 0, footZ).applyMatrix4(root.matrixWorld)
      const rawLevel = clamp(surface(sample.x, sample.z) - ground, -.26, .13)
      if (!limb.hasFootLevel || discontinuity) {
        limb.footLevel = rawLevel
        limb.hasFootLevel = true
      } else {
        limb.footLevel += (rawLevel - limb.footLevel) * (1 - exp(-dt * 24))
      }
      const level = limb.footLevel
      target.set(footX, .105 / normal.y + level + footLift * (.078 + .118 * bound), footZ)
        .sub(pelvis.position).applyQuaternion(invBody).sub(thigh.position)
      end.copy(invBody).multiply(groundFrame).multiply(angles(.24 * footLift, 0, 0))
      target.lerp(aux.set(s * .063, -.151, .413), sit)
      target.lerp(aux.set(s * .097, -.257, .14), ride)
      if (climb > .0001) {
        const reach = mix(.455, .485, slopeScramble) + toe.along * climbAlongRate, gap = .105 + toe.lift
        const baseSide = mix(.254, .358, slopeScramble)
        const rawFootX = s * baseSide + .55 * toeLat
        const climbFootX = s * (max(baseSide * .88, s * rawFootX) + .105 * toe.arc)
        target.lerp(aux.set(climbFootX, reach * alongY + gap * alongZ,
          wallZ + reach * alongZ - gap * alongY).sub(pelvis.position).applyQuaternion(invBody).sub(thigh.position), climb)
        end.slerp(relative.copy(invBody).multiply(angles(incline - PI / 2, 0, 0)), climb)
      }
      target.lerp(aux.set(s * .08, -.066 - .24 * overLip + s * .096, .367 - .22 * overLip), mantle)
      if (vault > 0) {
        const stepOver = climbing ? 0 : smooth(summit, .014 + .02 * s, .105 + .02 * s)
        target.lerp(aux.set(s * .156, lipHeight - .146 + .28 * stepOver + .075 * s,
          lipZ - .115 + .215 * stepOver).sub(pelvis.position).applyQuaternion(invBody).sub(thigh.position), vault)
        end.slerp(relative.copy(invBody).multiply(angles((stepOver - 1) * PI / 2, 0, 0)), vault)
      }
      if (swim > .0001) {
        target.lerp(aux.set(s * .153, -.265 + .075 * sin(strokePhase) + waterline,
          -.49 + .05 * cos(strokePhase)).sub(pelvis.position).applyQuaternion(invBody).sub(thigh.position), swim)
        end.slerp(relative.copy(invBody).multiply(angles(.28 + .13 * cos(strokePhase), s * PI, 0)), swim)
      }
      target.lerp(aux.set(s * .107, -.277 - .25 * kick + .16 * spin, .113 + .156 * spin), jump)
      target.lerp(aux.set(s * (.405 - .148 * dive - .036 * inside), -.393 - .068 * dive, -.03 * flare), spread)
      end.slerp(angles(.68 + .38 * dive, s * .089, 0), spread)
      end.slerp(angles(.42 - .61 * spin, 0, 0), jump)
      pole.set(s * .205, .07, 1).lerp(aux.set(s * .347, .082, 1).applyQuaternion(invBody), bound)
      pole.lerp(aux.set(s * 1.38, .69, .21), climb).lerp(aux.set(s * .45, -1, .1).applyQuaternion(invBody), swim)
      // Guard leg IK against near-zero target length (foot pushed into hip joint on steep
      // slopes or walk<->climb transitions) while keeping all normal locomotion untouched.
      const legTargetLen = target.length()
      if (legTargetLen < .185 && !inWater && !seated && !boat) {
        if (limb.hasLastLegTarget && limb.lastLegTarget.lengthSq() > 1e-4) {
          const blend = smooth(legTargetLen, .06, .185)
          aux.copy(limb.lastLegTarget).normalize()
          if (legTargetLen > 1e-4) target.divideScalar(legTargetLen).lerp(aux, 1 - blend).normalize()
          else target.copy(aux)
        } else if (legTargetLen > 1e-4) {
          target.divideScalar(legTargetLen)
        } else {
          target.set(0, -1, 0)
        }
        target.multiplyScalar(.185)
      }
      limb.lastLegTarget.copy(target)
      limb.hasLastLegTarget = !discontinuity
      limb.legIK(target, pole, end)
      limb.foot.rotation.x = .138 * footLift * (1 - climb) + .12 * swim

      // Root-space targets keep the wrists close together while the ribcage
      // counter-rotates. Hand axes in the bind pose point laterally outwards.
      shoulder.getWorldQuaternion(shoulderFrame).invert().multiply(root.quaternion)
      const armSpace = (x: number, y: number, z: number) => {
        aux.set(x, y, z).applyMatrix4(root.matrixWorld)
        return shoulder.worldToLocal(aux).sub(upper.position)
      }
      const palm = (x: number, z: number) => relative.copy(shoulderFrame).multiply(angles(x, 0, z * s))
      target.set(s * (.121 + .177 * shock), -.507 + .099 * shock, .188)
      end.copy(angles(-.08, 0, -s * 1.24))
      if (moving > .0001) {
        target.lerp(armSpace(s * .102, height + .205 + .024 * s * sin(gait) + .01 * breath,
          .46 + .041 * s * strideWave), moving)
        end.slerp(palm(-.39 + .085 * s * sin(gait), -1.49), moving)
      }
      if (bound > .0001) {
        const foreX = s * .096
        sample.set(foreX, 0, fore.forward).applyMatrix4(root.matrixWorld)
        const floorY = surface(sample.x, sample.z) - root.position.y
        target.lerp(armSpace(foreX, floorY + min(.049, .0445 / normal.y) + .221 * fore.lift, fore.forward), bound)
        end.slerp(relative.copy(shoulderFrame).multiply(groundFrame)
          .multiply(angles(PI / 2 + .39 * fore.lift, 0, s * PI / 2)), bound)
      }
      if (surf > .0001) {
        target.lerp(armSpace(s * (.76 + .06 * carve), .69 - .16 * s * turn + .025 * sin(4 * time),
          .08 + .14 * s - .28 * carve), surf)
        end.slerp(palm(.14, -1.36), surf)
      }
      wrist.scale.z = 1 - .36 * bound * (1 - fore.lift)
      target.lerp(aux.set(s * .055, -.352, .262), sit)
      if (climb > .0001) {
        const reach = mix(1.062, .985, slopeScramble) - .05 * abs(latClamp) + hand.along * climbAlongRate, gap = .068 + hand.lift
        const baseHand = mix(.252, .318, slopeScramble)
        const climbHandX = s * (baseHand + .064 * hand.arc) + handLat
        const worldHand = resolveWorldHold(limb.wristHold, handPhase, climbHandX,
          reach * alongY + gap * alongZ, wallZ + reach * alongZ - gap * alongY)
        limb.wristHold.lastProtract.set(0, 0, 0)
        if (climb >= .99 && limb.wristHold.active) {
          aux.copy(worldHand)
          pivot.copy(shoulder.worldToLocal(aux).sub(upper.position))
          const reqLen = pivot.length(), safeReach = limb.armLength - .024
          if (reqLen > safeReach) {
            // Protract scapula in Chest space so a sudden mid-climb stick reversal
            // never drives the planted world anchor outside two-bone IK reach.
            pivot.multiplyScalar((reqLen - safeReach) / reqLen).applyQuaternion(shoulder.quaternion)
            limb.wristHold.protract.copy(pivot)
            limb.wristHold.lastProtract.copy(pivot)
            shoulder.position.add(pivot)
            shoulder.updateMatrixWorld(true)
            shoulder.getWorldQuaternion(shoulderFrame).invert().multiply(root.quaternion)
          } else {
            limb.wristHold.protract.set(0, 0, 0)
          }
        } else if (climb >= .99 && limb.wristHold.releasing && limb.wristHold.releaseProtract.lengthSq() > 1e-8) {
          const t = clamp((cycle(handPhase) - .58) / .42)
          pivot.copy(limb.wristHold.releaseProtract).multiplyScalar(1 - mix(t, smooth(t), .36))
          limb.wristHold.lastProtract.copy(pivot)
          shoulder.position.add(pivot)
          shoulder.updateMatrixWorld(true)
          shoulder.getWorldQuaternion(shoulderFrame).invert().multiply(root.quaternion)
        } else if (limb.wristHold.exitWeight > 0 && limb.wristHold.exitProtract.lengthSq() > 1e-8) {
          pivot.copy(limb.wristHold.exitProtract).multiplyScalar(limb.wristHold.exitWeight)
          limb.wristHold.lastProtract.copy(pivot)
          shoulder.position.add(pivot)
          shoulder.updateMatrixWorld(true)
          shoulder.getWorldQuaternion(shoulderFrame).invert().multiply(root.quaternion)
        }
        aux.copy(worldHand)
        target.lerp(shoulder.worldToLocal(aux).sub(upper.position), limb.wristHold.active ? 1 : climb)
        end.slerp(palm(incline - .16, 1.08), climb)
      }
      if (mantle > .0001) {
        target.lerp(aux.set(s * .043, -.21, .516), mantle)
        end.slerp(palm(PI / 2, PI / 2), mantle)
      }
      if (brace > 0) {
        target.lerp(armSpace(s * .254, lipHeight + .068, lipZ + .082), brace)
        end.slerp(palm(PI / 2, PI / 2), brace)
      }
      if (swim > .0001) {
        const strokeZ = .52 + .15 * cos(strokePhase) + .012 * sin(2 * strokePhase)
        const strokeY = -.48 - .082 * sin(strokePhase) - .013 * cos(strokePhase)
        target.lerp(armSpace(s * .152, strokeY + waterline, strokeZ), swim)
        end.slerp(palm(PI / 2 + .52 + .44 * sin(strokePhase), PI / 2), swim)
      }
      target.lerp(aux.set(-s * .128 + .16 * s * sin(stroke), -.165 + .12 * s * cos(stroke), .409 + .196 * cos(stroke)), row)
      target.lerp(aux.set(s * .172, -.39 + s * .11, .228 + .16 * s), sail)
      end.slerp(angles(.14, -s * 1.25, 0), ride)
      target.lerp(aux.set(s * (.512 - .58 * spin), -.223 + .269 * kick, .163 + .105 * spin), jump)
      end.slerp(angles(.07, -s * .29, -.33 * s), jump)
      if (side === 'R') {
        target.lerp(aux.set(.455 * swing, .143 + .203 * (1 - swing), .499), swing)
        end.slerp(angles(1.56 * swing, .26, -.48), swing)
        target.lerp(aux.set(.144, -.074 + .368 * lift, .45 + .16 * cast - .17 * lift), fish)
        end.slerp(angles(0, .32, .09), fish)
      } else {
        target.lerp(aux.set(-.32, -.142 + lift * .275, .337), fish)
      }
      if (song > .0001) {
        // The two grip targets follow the instrument through head turns.
        aux.set(s * .157, 0, 0)
        b.FluteGrip.localToWorld(aux)
        shoulder.worldToLocal(aux).sub(upper.position)
        const grasp = angles(0, -s * 1.29, 0)
        aux.sub(pivot.copy(b['HandTool' + side].position).applyQuaternion(grasp))
        target.lerp(aux, song)
        end.slerp(grasp, song)
      }
      // A 0.715 m reach over the two 0.365/0.355 m links gives ~14° flexion.
      // Sweep is caudal (local -Y), camber is dorsal (local -Z).
      const reach = .712 - .262 * dive - .096 * inside + .007 * outside
      target.lerp(aux.set(s * reach, .054 - .514 * dive + .107 * flare, -.035 - .112 * flare + .073 * inside), wing)
      end.slerp(angles(.038, .02 * s, s * (.056 - .72 * dive + .175 * flare)), wing)
      if (shake > 0) target.lerp(armSpace(s * (.49 + .1 * shiver), .72 + .09 * s * shiver, .18), shake)
      if (listen > 0) {
        target.lerp(armSpace(s * .155, .847 + .012 * breath, .369), listen)
        end.slerp(relative.copy(shoulderFrame).multiply(angles(.09, -s * 2.39, .34 * s)), listen)
      }
      if (wave > 0 && side === 'R') {
        const hello = sin(waveClock * 8.7)
        target.lerp(armSpace(-.635 + .102 * hello, 1.35 + .046 * cos(waveClock * 8.7), .24), wave)
        end.slerp(palm(.15, 1.36 + .38 * hello), wave)
      }
      if (!waving && ((pose.rally && side === 'R') || (rowing && pose.grips))) {
        // Work in shoulder space and account for the offset from wrist to palm.
        aux.copy(pose.rally ? rallyGrip(p) : pose.grips![side])
        shoulder.worldToLocal(aux).sub(upper.position)
        const socket = b['HandTool' + side]
        pivot.copy(socket.position).multiply(wrist.scale).applyQuaternion(end)
        if (!pose.rally) {
          // Near full extension, roll the palm towards the grip before solving
          // the elbow. A fixed wrist angle can put it beyond both rigid links.
          const distance = sample.copy(aux).sub(pivot).length()
          const swivel = smooth(distance, limb.armLength - .065, limb.armLength)
          if (swivel > 0) {
            relative.setFromUnitVectors(pivot.normalize(), sample.copy(aux).normalize()).multiply(end)
            end.slerp(relative, swivel)
            pivot.copy(socket.position).multiply(wrist.scale).applyQuaternion(end)
          }
        }
        // The oar clip already blends stow and reverse. A second spring on
        // the contact point would let the fingers lag the handle on entry.
        target.copy(aux).sub(pivot)
      }
      pole.set(s * (.289 - .33 * wing), -.408 + .26 * wing, -1)
      pole.lerp(aux.set(s * .84, -.88, -.28).applyQuaternion(shoulderFrame), trot)
      pole.lerp(aux.set(s * 1.1, -.35, -.5 + .48 * compress).applyQuaternion(shoulderFrame), bound)
      pole.lerp(aux.set(s * (1.16 + .28 * hand.arc), -.58, -.33), climb)
      pole.lerp(aux.set(s * .64, -1, -.46).applyQuaternion(shoulderFrame), swim)
      if (beaching) {
        // Clamp the blended stroke in world space before solving the elbow.
        sample.copy(target).add(upper.position).applyMatrix4(shoulder.matrixWorld)
        sample.y = max(sample.y, surface(sample.x, sample.z) + .045)
        target.copy(shoulder.worldToLocal(sample)).sub(upper.position)
      }
      if (limb.wristHold.active && brace <= 0) {
        // Keep an active world hold strictly invariant against decaying jump/mantle/wing residuals.
        aux.copy(limb.wristHold.worldPos)
        target.copy(shoulder.worldToLocal(aux).sub(upper.position))
        limb.armSmoothActive = false
      } else if ((climb > .001 && climb < .99 || limb.armSmoothActive) && brace <= 0 && !discontinuity && limb.hasLastArmTarget) {
        // Smooth arm target retraction while detaching from or re-entering a cliff so combined
        // exitWeight/climb/jump transitions never whip the shoulder/elbow through short reach.
        aux.copy(target).sub(limb.lastArmTarget)
        const maxMove = max(.012, dt * (climbing ? 7.5 : 3.4))
        const moveLen = aux.length()
        if (moveLen > maxMove) {
          target.copy(limb.lastArmTarget).addScaledVector(aux, maxMove / moveLen)
          limb.armSmoothActive = true
        } else if (!(climb > .001 && climb < .99)) {
          limb.armSmoothActive = false
        }
        if (!climbing && (climb > .001 || limb.armSmoothActive)) {
          const armLen = target.length()
          if (armLen < .24 && armLen > 1e-4) target.multiplyScalar(.24 / armLen)
        }
      } else {
        limb.armSmoothActive = false
      }
      limb.lastArmTarget.copy(target)
      limb.hasLastArmTarget = !discontinuity
      limb.armIK(target, pole, end)

      // Collapse width around each membrane control's own pivot, keeping
      // the leading and trailing seams locked to the actual IK chains.
      const flutterPhase = tau * (s > 0 ? 7.13 : 8.31) * time + s * wind.x
      const ripple = flutter * sin(flutterPhase) * pressure
      const bulge = pressure * (1 - .69 * dive + .27 * flare + .35 * outside - .29 * inside)
      const unfurl = max(unfurledWing, shake * (.34 + .1 * sin(flutterPhase)))
      const width = unfurl * (1 - .22 * dive)
      // Keep the last fold medial to the shin during the recovery stroke.
      // At full spread the same patch continues the dorsal camber.
      const fold = b['PatagiumFold' + side]
      fold.position.set(s * mix(.145, .562 - .136 * dive, spread),
        mix(.422, .318 - .142 * dive, spread) - rest.Pelvis.y,
        mix(-.011, -.034, spread) - .058 * bulge + .39 * ripple)
      fold.scale.set(.06 + .94 * width, .33 + .67 * spread - .16 * dive, .45 + .55 * spread)
      for (const control of [mid, edge]) {
        const rim = control === edge
        const home = rest[control.name]
        const foldY = (rim ? .481 : .552) + .054 * moving * s * strideWave + .046 * sit
        control.position.set(
          mix(s * .145, home.x - s * (.132 * dive + .036 * inside), unfurl),
          mix(foldY, home.y + .024 - .255 * dive + .053 * flare, wing) - rest.Spine.y,
          mix(rim ? -.125 : -.112, home.z, unfurl) + .058 * shiver - (rim ? .045 : .097) * bulge
            + (rim ? ripple : .52 * flutter * pressure * cos(flutterPhase + .39)))
        control.scale.set(.06 + .94 * width, .72 + .28 * wing - .25 * dive, 1)
      }
    }
    root.updateMatrixWorld(true)
    if (beaching) {
      // A steep bank can put the target beyond the two-link reach. Preserve
      // bone lengths and lift only by the residual measured after FK.
      let lift = 0
      for (const limb of limbs) {
        sample.setFromMatrixPosition(limb.wrist.matrixWorld)
        lift = max(lift, surface(sample.x, sample.z) + .04 - sample.y)
      }
      if (lift > 0) {
        pelvis.position.y += lift
        pelvis.updateMatrixWorld(true)
      }
    }
    skeleton.update()
    groundPoint.set(at.x, ground, at.z)
    bodyShadow(groundPoint, ground, normal, dt, max(0, at.y - ground), 1 - .68 * swim)
    if (discontinuity) spray.reset()
    spray.update(at, prev, seconds, sliding && !discontinuity ? distance : 0, carve)
    for (const limb of limbs) {
      limb.trail(limb.wrist, seconds, opacity, discontinuity, airspeed, p)
      sample.setFromMatrixPosition(limb.foot.matrixWorld)
      const level = clamp(surface(sample.x, sample.z), ground - .25, ground + .25)
      limb.shadow(sample, level, normal, dt, max(0, sample.y - level - .066), 1 - max(climb, swim))
    }
    prev = { t: seconds, x: at.x, y: at.y, z: at.z, yaw: at.yaw, vy: p.vy, mode: p.mode, speed: airspeed, seated: !!seated }
    // Fire after FK, so the callback can sample the just-planted paw.
    if (config.onFootstep) for (const side of contacts) {
      if (climbing) {
        // Test the newly planted wrist and its diagonal supporting foot
        // against the actual face, not the extrapolated IK plane.
        const reachesRock = (bone: THREE.Bone) => {
          sample.setFromMatrixPosition(bone.matrixWorld)
          for (let i = 0; i <= 4; i++) {
            const d = i * .08
            if (surface(sample.x + d * sin(facing), sample.z - d * cos(facing)) >= sample.y - .075) return true
          }
          return false
        }
        if (!p.floor || !(reachesRock(b['Wrist' + side]) || reachesRock(side === 'L' ? b.FootR : b.FootL))) continue
      } else if (walk) {
        // A crossfade or a dropped frame can skip the actual support pose.
        // Never sound a contact for a paw that is still in the air.
        const fore = side === 'L' && bound > .5
        sample.setFromMatrixPosition(b[(fore ? 'Wrist' : 'Foot') + side].matrixWorld)
        const gap = fore ? min(.049, .0445 / normal.y) : .066 / normal.y
        if (abs(sample.y - surface(sample.x, sample.z) - gap) > .02) continue
      }
      config.onFootstep(side, contactSpeed)
    }
  }

  function dispose() {
    root.removeFromParent()
    spray.dispose()
    wardrobe.dispose()
    skeleton.dispose()
    for (const [source, material] of paints) if (source !== material) material.dispose()
    for (const node of [...root.children, ...toolSocket.children]) {
      if (node instanceof THREE.Mesh && node.name.match(/^(Wingtip|PawShadow|BodyShadow|FishingRod|SwimFoamRing)/)) {
        node.geometry.dispose()
        if (node.name === 'FishingRod') continue // The painted atlas material is shared.
        for (const m of Array.isArray(node.material) ? node.material : [node.material]) m.dispose()
      }
    }
  }
  return { root, rig, hat, towel, scarf, brooch, animal, toolSocket, state, setOutfits, setGazeTarget, update, reset, dispose }
}

export const createSugarGliderAvatar = sugarGliderAvatar
