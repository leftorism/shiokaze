import { describe, expect, it } from 'vitest'
import * as THREE from 'three'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { sugarGliderAvatar, type GliderPose } from '../src/player/sugarGliderAvatar'
import type { Mode } from '../src/player/playerPhysics'

const fileSystem: string = 'node:fs'
const fs: { readFileSync(path: URL): Uint8Array } = await import(fileSystem)
const bytes = fs.readFileSync(new URL('../public/models/hefeng.glb', import.meta.url))
const { scene: source } = await new GLTFLoader().parseAsync(Uint8Array.from(bytes).buffer, '')
const sides = ['L', 'R'] as const
const world = (node: THREE.Object3D) => node.getWorldPosition(new THREE.Vector3())
const position = (frame: THREE.Object3D, node: THREE.Object3D) => frame.worldToLocal(world(node))
const skin = (root: THREE.Object3D, name: string) => root.getObjectByName(name) as THREE.SkinnedMesh
const span = (rig: ReturnType<typeof sugarGliderAvatar>['rig']) => world(rig.wristL).distanceTo(world(rig.wristR))

function simulation(hz = 60) {
  const p = { x: 0, y: 0, z: 0, yaw: 0, vx: 0, vy: 0, vz: 0, speed: 0, spin: 0, song: 0,
    mode: 'walk' as Mode, shadowY: 0, floor: (_x: number, _z: number) => 0 }
  const contacts: { side: string; speed: number; z: number; y: number }[] = []
  const avatar = sugarGliderAvatar(new THREE.Scene(), { source, onFootstep(side, speed) {
    contacts.push({ side, speed, z: p.z, y: world(avatar.rig.bones['Foot' + side]).y })
  } })
  let frame = 0
  function advance(count: number, speed = 0, yawRate = 0, pose: GliderPose = {}) {
    for (let i = 0; i < count; i++) {
      p.z -= speed / hz
      p.yaw += yawRate / hz
      avatar.update(p, ++frame / hz, pose)
    }
  }
  function fly() {
    Object.assign(p, { mode: 'glide', y: 8, vy: -2.25, speed: 17, vz: -17 })
  }
  avatar.update(p, 0)
  return { ...avatar, p, contacts, advance, fly }
}

describe('禾风 GLB 原始数据', () => {
  it('有完整的父子骨链，每个顶点均有合法归一化蒙皮和顶点色', () => {
    expect(bytes.byteLength).toBeLessThanOrEqual(1_200_000)
    expect(source.children.map(c => c.name)).toEqual(['Hefeng'])
    const chain = (...names: string[]) => names.forEach((name, i) => {
      const bone = source.getObjectByName(name)
      expect(bone, name).toBeInstanceOf(THREE.Bone)
      if (i) expect(bone?.parent?.name, name).toBe(names[i - 1])
    })
    chain('Pelvis', 'Spine', 'Chest', 'Head')
    chain('Spine', 'Satchel', 'Chime')
    chain('Pelvis', ...Array.from({ length: 7 }, (_, i) => 'Tail' + (i + 1)))
    for (const side of sides) {
      chain('Chest', ...['Shoulder', 'UpperArm', 'Forearm', 'Wrist', 'HandTool'].map(n => n + side))
      chain('Pelvis', ...['Thigh', 'Shin', 'Ankle', 'Foot'].map(n => n + side))
      for (const n of ['Ear', 'Eyelid', 'LowerLid']) chain('Head', n + side)
      for (const n of ['PatagiumMid', 'PatagiumEdge']) chain('Spine', n + side)
      chain('Pelvis', 'PatagiumFold' + side)
    }
    let total = 0
    source.traverse(m => {
      if (!(m instanceof THREE.Mesh)) return
      expect(m).toBeInstanceOf(THREE.SkinnedMesh)
      const mesh = m as THREE.SkinnedMesh
      expect(mesh.material).toMatchObject({ name: 'Pigment', vertexColors: true, side: THREE.DoubleSide })
      const { position, normal, color, skinIndex, skinWeight } = mesh.geometry.attributes
      expect([normal.count, color.count, skinIndex.count, skinWeight.count]).toEqual(Array(4).fill(position.count))
      const used = new Set<string>()
      let blended = 0
      for (let i = 0; i < position.count; i++) {
        let sum = 0, influences = 0
        for (let j = 0; j < 4; j++) {
          const w = skinWeight.getComponent(i, j)
          const index = skinIndex.getComponent(i, j)
          const bone = mesh.skeleton.bones[index]
          if (!(w >= 0 && w <= 1 && bone?.isBone)) throw new Error(mesh.name + ' / invalid skin ' + i)
          if (w > 0) { used.add(bone.name); influences++ }
          sum += w
        }
        if (Math.abs(sum - 1) > .00001) throw new Error(mesh.name + ' / weight sum ' + sum)
        if (influences > 1) blended++
        total++
      }
      if (m.name.startsWith('Patagium')) {
        const side = m.name.slice(-1)
        expect(blended).toBeGreaterThan(250)
        expect(position.count).toBeGreaterThanOrEqual(2 * 11 * 8)
        for (const bone of ['Wrist', 'Forearm', 'UpperArm', 'Thigh', 'Shin', 'Ankle', 'PatagiumMid', 'PatagiumEdge']) {
          expect(used.has(bone + side), bone + side).toBe(true)
        }
        expect(used.has('Spine')).toBe(true)
      }
      if (m.name === 'BrushTail') {
        expect(blended).toBeGreaterThan(position.count * .7)
        for (let n = 1; n <= 7; n++) expect(used.has('Tail' + n)).toBe(true)
      }
    })
    expect(total).toBeGreaterThan(8000)
  })

  it('库内水粉材质也执行蒙皮，实例及其逆绑定矩阵互不污染', () => {
    const scene = new THREE.Scene()
    const a = sugarGliderAvatar(scene), b = sugarGliderAvatar(scene)
    const left = skin(a.root, 'PatagiumL'), right = skin(b.root, 'PatagiumL')
    expect(left.skeleton).not.toBe(right.skeleton)
    expect(left.skeleton.boneInverses[0]).not.toBe(right.skeleton.boneInverses[0])
    expect(left.skeleton.getBoneByName('WristL')).toBe(a.rig.wristL)
    expect((left.material as THREE.ShaderMaterial).vertexShader).toContain('#include <skinning_vertex>')
    const before = right.getVertexPosition(34, new THREE.Vector3())
    for (let i = 0; i < 30; i++) a.update({ x: 0, z: 0, y: 0, yaw: 0, vy: 0, mode: 'walk' }, i / 60)
    expect(right.getVertexPosition(34, new THREE.Vector3()).distanceTo(before)).toBeLessThan(1e-6)
    expect(left.getVertexPosition(34, new THREE.Vector3()).distanceTo(before)).toBeGreaterThan(.08)
    a.setOutfits(new Set(['hat']))
    expect(a.hat.visible && !b.hat.visible).toBe(true)
    expect(a.toolSocket.parent).toBe(a.rig.wristR)
    a.dispose()
    b.dispose()
    expect(scene.children).toHaveLength(0)
  })
})

describe('地面接触', () => {
  it('撞墙时即使输入速度非零也自动收步，瞬移不会补播脚步', () => {
    const a = simulation()
    a.p.vz = -8.6
    a.advance(120)
    expect(a.contacts).toEqual([])
    a.advance(30, 5)
    const count = a.contacts.length
    const phase = a.state.phase
    a.advance(80)
    a.p.x = 300
    a.advance(1)
    expect(a.contacts).toHaveLength(count)
    expect(a.state.phase).toBe(phase)
    expect(a.state.speed).toBe(0)
    expect(Math.abs(a.rig.pelvis.position.y - .495)).toBeLessThan(.01)
  })

  it.each([[3.5, .91], [5.8, .91], [8.6, 1.32]])('速度 %s 时按实际步距交替，回调当帧脚掌落地', (speed, length) => {
    for (const hz of [30, 60, 120]) {
      const a = simulation(hz)
      a.advance(2 * hz, speed)
      expect(a.contacts).toHaveLength(Math.floor(.5 + 2 * speed / length))
      a.contacts.forEach(({ side, speed: measured, z, y }, i) => {
        expect(side).toBe(i % 2 ? 'L' : 'R')
        expect(measured).toBeCloseTo(speed, 5)
        expect(Math.abs(-z - (i + .5) * length)).toBeLessThanOrEqual(speed / hz + 1e-6)
        expect(y).toBeCloseTo(.066, 3)
      })
    }
  })
})

describe('气动姿态与冲击', () => {
  it('翼展渐增、腕部产生有时限的渐隐细丝、膜面鼓风，收翼后贴身', () => {
    const a = simulation()
    const spans = [span(a.rig)]
    a.fly()
    for (let i = 0; i < 18; i++) {
      a.advance(1, 17)
      spans.push(span(a.rig))
    }
    for (let i = 1; i < spans.length; i++) {
      expect(spans[i] - spans[i - 1]).toBeGreaterThan(-.004)
      expect(spans[i] - spans[i - 1]).toBeLessThan(.175)
    }
    expect(spans[14]).toBeGreaterThan(1.96)
    expect(a.rig.bones.PatagiumMidL.position.z).toBeLessThan(-.13)
    const ribbon = a.root.getObjectByName('WingtipL') as THREE.Mesh
    expect(ribbon.visible).toBe(true)
    expect(ribbon.geometry.drawRange.count).toBeGreaterThan(60)
    expect(ribbon.geometry.drawRange.count).toBeLessThanOrEqual(6 * 15)
    expect(ribbon.geometry.getAttribute('color').getW(0)).toBeGreaterThan(ribbon.geometry.getAttribute('color').getW(20))
    a.p.mode = 'walk'
    a.advance(42)
    expect(span(a.rig)).toBeLessThan(.94)
    expect(ribbon.visible).toBe(false)
    for (const side of sides) {
      const wing = skin(a.root, 'Patagium' + side)
      let width = 0
      const v = new THREE.Vector3()
      for (let i = 0; i < wing.geometry.attributes.position.count; i++) {
        width = Math.max(width, Math.abs(wing.getVertexPosition(i, v).x))
      }
      expect(width).toBeLessThan(.472)
    }
  })
  it.each([-1, 1])('转向 %s 时内肩压低，身体倾斜超过 15°，尾尖向外', direction => {
    const a = simulation()
    a.fly()
    a.advance(28, 17)
    a.advance(29, 17, direction * 1.85)
    expect(a.rig.pelvis.rotation.z * direction).toBeGreaterThan(Math.PI / 12)
    expect(Math.abs(a.rig.pelvis.rotation.z)).toBeLessThanOrEqual(34 * Math.PI / 180 + .001)
    expect((world(a.rig.armL).y - world(a.rig.armR).y) * direction).toBeGreaterThan(.18)
    expect(position(a.root, a.rig.tail[6]).x * direction).toBeGreaterThan(.22)
    expect((world(a.rig.wristL).y - world(a.rig.wristR).y) * direction).toBeGreaterThan(.55)
  })
  it('俯冲收窄并后掠，拉升时仰胸，急降后按落地前的速度屈膝回弹', () => {
    const a = simulation()
    a.fly()
    a.advance(30, 17)
    const wide = span(a.rig), pitch = a.rig.pelvis.rotation.x
    const forward = position(a.rig.pelvis, a.rig.wristR).y
    a.advance(35, 17, 0, { flare: 1 })
    expect(pitch - a.rig.pelvis.rotation.x).toBeCloseTo(Math.PI / 10, 2)
    a.p.vy = -12
    a.advance(46, 21)
    expect(span(a.rig) / wide).toBeCloseTo(.74, 1)
    expect(position(a.rig.pelvis, a.rig.wristR).y).toBeLessThan(forward - .34)
    const before = a.rig.pelvis.position.y
    Object.assign(a.p, { mode: 'walk', vy: 0, y: 0, speed: 0, vz: 0 })
    a.advance(5)
    expect(a.rig.pelvis.position.y).toBeLessThan(before - .135)
    expect(a.state.rollout).toBeGreaterThan(.8)
    a.advance(12)
    expect(a.state.rollout).toBe(0)
    a.advance(30)
    expect(a.rig.pelvis.position.y).toBeCloseTo(.495, 3)
    expect(a.contacts).toHaveLength(0)
  })
  it('旋尾衰减、攀墙对齐、捧笛握位和弯竿挂点随骨架运动', () => {
    const a = simulation()
    Object.assign(a.p, { mode: 'air', spin: .42, vy: 9 })
    a.advance(15)
    const peak = a.state.spinRate
    a.p.spin = 0
    a.advance(1)
    expect(a.state.spinRate).toBeGreaterThan(peak * .6)
    a.p.mode = 'climb'
    a.advance(48, 0, 0, { wallNormal: { nx: -1, nz: 0 } })
    expect(a.root.getWorldDirection(new THREE.Vector3()).x).toBeGreaterThan(.99)
    expect(a.state.spinRate).toBeLessThan(.002)
    a.p.mode = 'walk'
    a.advance(40, 0, 0, { flute: true })
    for (const side of sides) {
      const grip = position(a.rig.bones.FluteGrip, a.rig.bones['HandTool' + side])
      expect(Math.abs(grip.x)).toBeCloseTo(.157, 2)
      expect(Math.hypot(grip.y, grip.z)).toBeLessThan(.025)
    }
    a.advance(30, 0, 0, { fishing: { lift: .7, tension: 1 } })
    const tip = a.toolSocket.getObjectByName('RodTip')!
    expect(tip.position.z).toBeGreaterThan(.48)
    expect(tip.parent?.visible).toBe(true)
    expect(a.contacts).toEqual([])
  })

  it('巡航、双向压弯、拉升及俯冲时，邮包与两翼之间保留净空', () => {
    const a = simulation()
    a.fly()
    for (const yaw of [-1.85, 0, 1.85]) {
      for (const pose of [{}, { dive: 1 }, { flare: 1 }]) {
        a.advance(36, 16, yaw, pose)
        // A separating plane in satchel space proves separation for every
        // triangle, including the cream piping and the dangling chime.
        const bag = a.rig.bones.Satchel
        const inverse = bag.matrixWorld.clone().invert()
        const v = new THREE.Vector3()
        function depth(name: string, sign: number) {
          const m = skin(a.root, name)
          const local = inverse.clone().multiply(m.matrixWorld)
          let result = -Infinity
          for (let i = 0; i < m.geometry.attributes.position.count; i++) {
            result = Math.max(result, sign * m.getVertexPosition(i, v).applyMatrix4(local).z)
          }
          return result
        }
        const back = depth('LetterBag', 1)
        for (const side of sides) expect(-depth('Patagium' + side, -1) - back).toBeGreaterThan(.005)
      }
    }
  })

  it('眨眼、迎风耳动、起跳压低与蹬伸、翻越及坐姿均连续', () => {
    const a = simulation()
    const b = a.rig.bones
    const heights: number[] = [], lids: number[] = [], ears: number[] = []
    for (let i = 0; i < 180; i++) {
      a.advance(1)
      lids.push(b.EyelidL.scale.y)
      ears.push(b.EarR.rotation.z)
    }
    expect(Math.min(...lids)).toBeLessThan(.06)
    expect(Math.max(...lids)).toBeCloseTo(1)
    expect(Math.max(...ears) - Math.min(...ears)).toBeGreaterThan(.08)
    a.p.mode = 'air'
    a.p.vy = 9.6
    for (let i = 0; i < 10; i++) {
      a.advance(1)
      heights.push(b.Pelvis.position.y)
    }
    expect(Math.min(...heights.slice(0, 5))).toBeLessThan(.44)
    expect(Math.max(...heights.slice(5))).toBeGreaterThan(.54)
    a.p.mode = 'climb'
    a.advance(20)
    const first = world(b.WristL).y - world(b.WristR).y
    a.p.y += .385
    a.advance(1)
    expect(Math.abs(world(b.WristL).y - world(b.WristR).y - first)).toBeGreaterThan(.25)
    a.p.mode = 'air'
    a.advance(7)
    expect(b.Pelvis.rotation.x).toBeGreaterThan(.54)
    a.p.mode = 'walk'
    a.advance(48, 0, 0, { seated: true })
    expect(b.Pelvis.position.y).toBeLessThan(.34)
    expect(Math.abs(position(a.root, b.Tail4).x)).toBeGreaterThan(.53)
    expect(position(a.root, b.Tail4).y).toBeGreaterThan(.128)
    expect(position(a.root, b.Tail4).y).toBeLessThan(.18)
    expect(position(a.root, b.FootL).y).toBeCloseTo(.066, 3)
  })
})

// Optional local round trip. The standard test run never writes snapshots.
// VITE_HEFENG_PREVIEW=1 records local transforms for Blender's preview pass.
if (import.meta.env.VITE_HEFENG_PREVIEW === '1') {
  const io: { writeFileSync(path: URL, text: string): void } = await import(fileSystem)
  const snapshots: Record<string, Record<string, number[]>> = {}
  const save = (name: string, a: ReturnType<typeof simulation>) => {
    snapshots[name] = Object.fromEntries(Object.entries(a.rig.bones).map(([id, bone]) => [id, bone.matrix.toArray()]))
  }
  const a = simulation()
  a.advance(72)
  save('stand', a)
  a.advance(36, 8.6)
  save('run', a)
  a.fly()
  a.advance(58, 17)
  save('glide', a)
  a.advance(41, 20, 1.75, { dive: 1 })
  save('dive', a)
  const seated = simulation()
  seated.advance(60, 0, 0, { flute: true, seated: true, smile: 1 })
  save('flute', seated)
  io.writeFileSync(new URL('../.blender-tmp/sugar_glider/poses.json', import.meta.url), JSON.stringify(snapshots))
}
