import { describe, expect, it } from 'vitest'
import * as THREE from 'three'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { sugarGliderAvatar, type GliderPose } from '../src/player/sugarGliderAvatar'
import { idle, PlayerPhysics, STEP, type Mode } from '../src/player/playerPhysics'
import { DECK, docks, inlandPools } from '../src/world/archipelagoV2'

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
    mode: 'walk' as Mode, shadowY: 0, waterY: 0, floor: (_x: number, _z: number) => 0 }
  const contacts: { side: string; speed: number; z: number; y: number; hand: number }[] = []
  const avatar = sugarGliderAvatar(new THREE.Scene(), { source, onFootstep(side, speed) {
    const wrist = world(avatar.rig.bones['Wrist' + side])
    contacts.push({ side, speed, z: p.z, y: world(avatar.rig.bones['Foot' + side]).y,
      hand: wrist.y - p.floor(wrist.x, wrist.z) })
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

// Evaluate the rendered surface as well as the joint centre. Digits and
// guard hairs can breach a contact plane even when every bone passes.
function vertices(root: THREE.Object3D, name: string, bone?: RegExp, includeBlends = false) {
  const m = skin(root, name), attr = m.geometry.attributes
  const indices = Array.from({ length: attr.position.count }, (_, i) => i).filter(i => {
    if (!bone) return true
    for (let j = 0; j < attr.skinWeight.itemSize; j++) {
      if (attr.skinWeight.getComponent(i, j) <= (includeBlends ? 0 : .99)) continue
      if (bone.test(m.skeleton.bones[attr.skinIndex.getComponent(i, j)].name)) return true
    }
    return false
  })
  expect(indices.length).toBeGreaterThan(30)
  const v = new THREE.Vector3()
  return (height: (v: THREE.Vector3) => number = v => v.y) => {
    let lo = Infinity, hi = -Infinity
    for (const i of indices) {
      const y = height(m.getVertexPosition(i, v).applyMatrix4(m.matrixWorld))
      lo = Math.min(lo, y)
      hi = Math.max(hi, y)
    }
    return { lo, hi }
  }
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
    // GLB export can reorder the triangles. Compare the entire membrane,
    // including the mobile edge, rather than a particular vertex number.
    const before = Array.from({ length: right.geometry.attributes.position.count },
      (_, i) => right.getVertexPosition(i, new THREE.Vector3()))
    for (let i = 0; i < 30; i++) a.update({ x: 0, z: 0, y: 0, yaw: 0, vy: 0, mode: 'walk' }, i / 60)
    const displacement = (mesh: THREE.SkinnedMesh) => Math.max(...before.map((v, i) =>
      mesh.getVertexPosition(i, new THREE.Vector3()).distanceTo(v)))
    expect(displacement(right)).toBeLessThan(1e-6)
    expect(displacement(left)).toBeGreaterThan(.08)
    a.setOutfits(new Set(['hat']))
    expect(a.hat.visible && !b.hat.visible).toBe(true)
    expect(a.toolSocket.parent).toBe(a.rig.wristR)
    a.dispose()
    b.dispose()
    expect(scene.children).toHaveLength(0)
  })
})

describe('地面接触', () => {
  it('离开长椅的首帧不把回位位移算作步距，重置后也不带入旧旅程的姿态', () => {
    const a = simulation()
    a.advance(60, 0, 0, { seated: true })
    const phase = a.state.phase
    a.p.x += .8
    a.advance(1)
    expect(a.state).toMatchObject({ phase, speed: 0 })
    expect(a.contacts).toEqual([])
    a.fly()
    a.advance(38, 17, 1.85, { dive: 1 })
    expect(a.state.wing).toBeGreaterThan(.9)
    a.reset()
    expect(a.rig.wings.some(w => w.visible)).toBe(false)
    expect(a.root.getObjectByName('WingtipL')!.visible).toBe(false)
    Object.assign(a.p, { mode: 'walk', y: 0, z: 100, vy: 0, speed: 0, vz: 0 })
    a.advance(1)
    expect(a.state).toEqual({ phase: .5, wing: 0, pressure: 0, bank: 0, impact: 0, rollout: 0, speed: 0, spinRate: 0 })
    expect(a.rig.pelvis.position.y).toBeCloseTo(.495)
    expect(a.contacts).toEqual([])
  })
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

  it.each([[3.5, .68], [5.8, .68]])('小跑速度 %s 时按实际步距交替，回调当帧脚掌落地', (speed, length) => {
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

  it('小跑收胯屈肘，手腕留在胸前，髋部在缓冲与腾跃间交替', () => {
    const a = simulation(120), b = a.rig.bones
    a.advance(90, 5.8)
    const roll: number[] = [], heights: number[] = []
    let passes = 0
    for (let i = 0; i < 56; i++) {
      a.advance(1, 5.8)
      const left = position(a.root, b.FootL), right = position(a.root, b.FootR)
      expect(left.x - right.x).toBeLessThanOrEqual(.22)
      for (const foot of [left, right]) {
        expect(Math.abs(foot.x)).toBeGreaterThanOrEqual(.096 - 1e-6)
        if (foot.y < .067) expect(Math.abs(foot.x)).toBeCloseTo(.096, 3)
      }
      if (Math.abs(left.z - right.z) < .06) {
        // The two rounded pads have a 10.2 cm transverse radius.
        expect(left.x - right.x).toBeGreaterThan(.204)
        passes++
      }
      for (const side of sides) {
        const w = position(a.root, b['Wrist' + side])
        expect(Math.abs(w.x)).toBeCloseTo(.102, 3)
        expect(w.z).toBeGreaterThan(.41)
        expect(w.z).toBeLessThan(.51)
        expect(w.y - b.Pelvis.position.y).toBeGreaterThan(.14)
        expect(position(a.root, b['Forearm' + side]).z).toBeLessThan(w.z)
      }
      expect(b.Pelvis.rotation.x).toBeCloseTo(.37, 2)
      roll.push(b.Pelvis.rotation.z)
      heights.push(b.Pelvis.position.y)
    }
    expect(Math.max(...roll) - Math.min(...roll)).toBeGreaterThan(.16)
    expect(Math.max(...heights) - Math.min(...heights)).toBeGreaterThan(.06)
    expect(passes).toBeGreaterThan(0)
  })

  it.each([-1, 1])('小跑转向 %s 时先转头，尾梢向弯道外侧扫出', sign => {
    const a = simulation()
    a.advance(40, 5.8)
    a.advance(24, 5.8, sign * 1.85)
    expect(a.rig.head.rotation.y * sign).toBeLessThan(-.1)
    expect(position(a.root, a.rig.tail[6]).x * sign).toBeGreaterThan(.28)
    a.advance(45, 5.8)
    expect(Math.abs(position(a.root, a.rig.tail[6]).x)).toBeLessThan(.2)
  })

  it.each([30, 60, 120])('疾跑每跳 0.98 米，%s Hz 下依次前掌撑地、后掌蹬发', hz => {
    const a = simulation(hz)
    a.advance(hz, 8.6)
    a.contacts.length = 0
    const start = a.state.phase
    a.advance(hz, 8.6)
    expect(a.contacts.length).toBe(Math.floor(start + 2 * 8.6 / .98) - Math.floor(start))
    for (const [i, c] of a.contacts.entries()) {
      if (i) expect(c.side).not.toBe(a.contacts[i - 1].side)
      if (c.side === 'L') expect(Math.abs(c.hand)).toBeLessThan(.05)
      else expect(c.y).toBeCloseTo(.066, 3)
      if (i >= 2) expect(Math.abs(a.contacts[i - 2].z - c.z - .98)).toBeLessThanOrEqual(8.6 / hz)
    }
  })

  it.each([-.32, .32])('纵坡 %s 上的前掌顺坡贴地', slope => {
    const a = simulation(120)
    a.p.floor = (_x, z) => 12 - slope * z
    const pad = vertices(a.root, 'Pelage', /^WristL$/)
    let planted = 0
    for (let i = 0; i < 160; i++) {
      a.p.y = a.p.shadowY = a.p.floor(0, a.p.z - 8.6 / 120)
      a.advance(1, 8.6)
      if (i < 80 || a.state.phase / 2 > .275) continue
      const wrist = world(a.rig.wristL)
      expect(Math.abs(wrist.y - a.p.floor(wrist.x, wrist.z))).toBeLessThan(.05)
      expect(Math.abs(pad(v => v.y - a.p.floor(v.x, v.z)).lo)).toBeLessThan(.008)
      planted++
    }
    expect(planted).toBeGreaterThan(14)
  })

  it('疾跑双前掌有共同支撑期和腾空期，逐爪采样横坡，平地尾毛不擦地', () => {
    const a = simulation(240)
    const tail = vertices(a.root, 'BrushTail')
    const pad = sides.map(s => vertices(a.root, 'Pelage', new RegExp('^Wrist' + s + '$')))
    a.advance(180, 8.6)
    for (const slope of [0, .24]) {
      a.p.y = a.p.shadowY = 1
      a.p.floor = x => 1 + x * slope
      let planted = 0, airborne = 0, stagger = 0
      for (let i = 0; i < 60; i++) {
        a.advance(1, 8.6)
        const gaps = sides.map((s, j) => {
          const w = world(a.rig.bones['Wrist' + s])
          expect(Math.abs(w.x)).toBeCloseTo(.096, 3)
          const gap = w.y - a.p.floor(w.x, w.z)
          if (gap < .05) expect(Math.abs(pad[j](v => v.y - a.p.floor(v.x, v.z)).lo)).toBeLessThan(.025)
          return gap
        })
        if (Math.max(...gaps) < .05) planted++
        if (Math.min(...gaps) < .05 && Math.max(...gaps) > .06) stagger++
        if (Math.min(...gaps) > .07 && sides.every(s => {
          const foot = world(a.rig.bones['Foot' + s])
          return foot.y - a.p.floor(foot.x, foot.z) > .08
        })) airborne++
        if (!slope) expect(tail().lo).toBeGreaterThan(1)
      }
      expect(planted).toBeGreaterThan(10)
      expect(airborne).toBeGreaterThan(0)
      expect(stagger).toBeGreaterThan(0)
    }
  })

  it('疾跑收跨时后足从前爪外侧落地，前爪提前抬离且趾尖与手腕分开', () => {
    const a = simulation(480)
    const hands = vertices(a.root, 'Pelage', /^Wrist[LR]$/)
    const feet = vertices(a.root, 'Pelage', /^Foot[LR]$/)
    a.advance(240, 8.6)
    let exchanges = 0
    for (let i = 0; i < 60; i++) {
      a.advance(1, 8.6)
      const phase = a.state.phase / 2
      if (phase < .3 || phase > .56) continue
      // At yaw zero the character advances along world -Z.
      expect(feet(v => v.z).lo - hands(v => v.z).hi).toBeGreaterThan(.02)
      for (const s of sides) {
        const foot = position(a.root, a.rig.bones['Foot' + s])
        const wrist = position(a.root, a.rig.bones['Wrist' + s])
        expect(Math.abs(foot.x) - Math.abs(wrist.x)).toBeGreaterThan(.045)
        if (phase >= .49) {
          expect(wrist.y).toBeGreaterThan(.085)
          exchanges++
        }
      }
    }
    expect(exchanges).toBeGreaterThan(0)
  })
})

describe('攀岩与浮水', () => {
  it('抓岩声音需要真实支点，凸岩退后半米时不再响起', () => {
    const a = simulation()
    Object.assign(a.p, { mode: 'climb', y: 2, floor: (_: number, z: number) => z < 0 ? 20 : 0 })
    const pull = () => {
      for (let i = 0; i < 50; i++) {
        a.p.y += .04
        a.advance(1, 0, 0, { wallNormal: { nx: 0, nz: 1 }, wallContactOffset: 0 })
      }
    }
    pull()
    expect(a.contacts.length).toBeGreaterThan(1)
    a.contacts.length = 0
    a.p.floor = (_, z) => z < -.56 ? 20 : 0
    pull()
    expect(a.contacts).toEqual([])
  })
  it('八处高山潭面浪花和浮身深度一致，干沙滩无残圈', () => {
    const a = simulation(), foam = a.root.getObjectByName('SwimFoamRing')!
    for (const p of inlandPools) {
      Object.assign(a.p, { mode: 'swim', y: p.y, waterY: p.y, shadowY: p.y, floor: () => p.y - 1.3 })
      a.advance(1)
      expect(foam.visible).toBe(true)
      expect(world(foam).y).toBeCloseTo(p.y + .026, 5)
      expect(world(a.rig.tail[6]).y).toBeCloseTo(p.y + .024, 4)
      expect(world(a.rig.head).y).toBeGreaterThan(p.y)
    }
    Object.assign(a.p, { mode: 'walk', y: .07, waterY: 0, shadowY: .07, floor: (x: number) => x > .1 ? -.01 : .07 })
    a.advance(1, 5.8)
    expect(foam.visible).toBe(false)
  })
  it.each([1, 45])('俯冲入水 %i 帧后上斜岸，翼膜不反弹，双腕始终高于各自支点', frames => {
    const a = simulation()
    a.fly()
    a.advance(32, 20, 1.85, { dive: 1 })
    Object.assign(a.p, { mode: 'swim', y: 0, vy: 0, floor: () => -1 })
    a.advance(frames, 3.5)
    a.p.mode = 'walk'
    a.p.floor = (x, z) => .07 + .33 * x + .58 * (a.p.z - z)
    a.p.y = a.p.shadowY = .07
    for (let i = 0; i < 20; i++) {
      a.advance(1, 5.8, 0)
      expect(a.rig.wings.some(w => w.visible)).toBe(false)
      expect(a.state.wing).toBe(0)
      expect(world(a.rig.pelvis).y).toBeGreaterThan(.07)
      for (const wrist of [a.rig.wristL, a.rig.wristR]) {
        const v = world(wrist)
        expect(v.y - a.p.floor(v.x, v.z)).toBeGreaterThanOrEqual(.04 - 1e-6)
      }
    }
  })
  it('一个攀岩周期内尾梢相对尾根左右摆动，垂直岩壁上也能配重', () => {
    const a = simulation()
    a.p.mode = 'climb'
    a.advance(60)
    const tip: number[] = [], sway: number[] = []
    for (let i = 0; i < 60; i++) {
      a.update({ ...a.p, climbPhase: i / 60 }, 1 + (i + 1) / 60)
      const x = position(a.root, a.rig.bones.Tail7).x
      tip.push(x)
      sway.push(x - position(a.root, a.rig.bones.Tail1).x)
    }
    for (const samples of [tip, sway]) {
      expect(Math.max(...samples) - Math.min(...samples)).toBeGreaterThan(.10)
    }
  })

  it('每次拉拽先加速再缓冲，整秒爬升和体力成本不变，沿斜向断崖校准法线', () => {
    const p = new PlayerPhysics({ x: 220, y: 2, z: 7, yaw: 0 }, (x, z) => 7 - z + .5 * (x - 220) > .001 ? 30 : 2)
    const speeds: number[] = []
    for (let i = 0; i < 120; i++) {
      const before = p.y
      p.step(STEP, { ...idle(), forward: 1 })
      expect(p.mode).toBe('climb')
      speeds.push((p.y - before) / STEP)
    }
    expect(Math.max(...speeds)).toBeGreaterThan(5.6)
    expect(Math.min(...speeds)).toBeLessThan(3.6)
    expect(p.y).toBeCloseTo(6.6, 6)
    expect(p.fluff).toBeCloseTo(.13, 6)
    expect(p.wallNormal.nx).toBeCloseTo(-1 / Math.sqrt(5), 2)
    expect(p.wallNormal.nz).toBeCloseTo(2 / Math.sqrt(5), 2)
    expect(Math.abs(p.wallContactOffset)).toBeLessThan(.003)
  })

  it.each([0, .5])('岩面水平进深比 %s 时对角探抓，支撑爪扣住同一世界支点', run => {
    const floor = (_x: number, z: number) => run ? 2 + (7 - z) / run : z < 6.999 ? 30 : 2
    const p = new PlayerPhysics({ x: 220, y: 2, z: 7, yaw: 0 }, floor)
    const a = sugarGliderAvatar(new THREE.Scene(), { source }), b = a.rig.bones
    const gaps = (name: string) => {
      const v = world(b[name])
      return (v.z - 7 + (v.y - 2) * run) / Math.hypot(1, run) - (name.startsWith('Wrist') ? .068 : .105)
    }
    let holds = 0, diagonal = 0, opposite = 0, leftHigh = false, rightHigh = false
    let locked: THREE.Vector3 | undefined
    for (let i = 0; i < 110; i++) {
      p.step(STEP, { ...idle(), forward: 1 })
      a.update(p, i * STEP)
      if (i < 50) continue
      expect(p.mode).toBe('climb')
      expect(p.wallRun).toBeCloseTo(run, 3)
      const left = gaps('WristL'), right = gaps('WristR')
      const v = world(b.WristL)
      const dy = v.y - world(b.WristR).y
      leftHigh ||= dy > .4
      rightHigh ||= dy < -.4
      expect(Math.min(left, right)).toBeCloseTo(0, 2)
      expect(Math.max(left, right)).toBeLessThan(.081)
      if (left > .06 && gaps('AnkleR') > .035 && Math.abs(gaps('AnkleL')) < .005) diagonal++
      if (right > .06 && gaps('AnkleL') > .035 && Math.abs(gaps('AnkleR')) < .005) opposite++
      if (p.climbPhase % 1 < .58) {
        if (locked) { expect(v.distanceTo(locked)).toBeLessThan(.003); holds++ }
        locked = v
      } else locked = undefined
    }
    expect(holds).toBeGreaterThan(25)
    expect(diagonal).toBeGreaterThan(2)
    expect(opposite).toBeGreaterThan(2)
    expect(leftHigh && rightHigh).toBe(true)
  })

  it('翻越前双爪先扣住崖沿，身体越过支点后再松手', () => {
    const p = new PlayerPhysics({ x: 220, y: 2, z: 7, yaw: 0 }, (_x, z) => z < 6.999 ? 4.6 : 2)
    const a = sugarGliderAvatar(new THREE.Scene(), { source })
    let before = 0, after = 0
    for (let i = 0; i < 145; i++) {
      p.step(STEP, { ...idle(), forward: 1 })
      a.update(p, i * STEP, { mantle: p.mantleRemaining > 0 })
      if (p.mode === 'climb' && p.y > 3.92) before++
      else if (p.mantleRemaining > .18) after++
      else continue
      for (const wrist of [a.rig.wristL, a.rig.wristR]) {
        const v = world(wrist)
        expect(v.y).toBeCloseTo(4.668, 2)
        expect(v.z).toBeCloseTo(6.917, 2)
      }
    }
    expect(before).toBeGreaterThan(10)
    expect(after).toBeGreaterThan(2)
    expect(p.mode).toBe('walk')
  })

  it('从滑翔直接落水时不残留展翼手势，水面上没有脚底接触阴影', () => {
    const a = simulation()
    const paws = vertices(a.root, 'Pelage', /^(Wrist|Foot)[LR]$/)
    const arms = vertices(a.root, 'Pelage', /^(Shoulder|UpperArm|Forearm|Wrist)[LR]$/, true)
    a.fly()
    a.advance(42, 17, 1.85, { dive: 1 })
    Object.assign(a.p, { y: 0, vy: 0, mode: 'swim', floor: () => -1 })
    for (let i = 0; i < 18; i++) {
      a.advance(1, 3.5)
      expect(a.rig.wings.map(m => m.visible)).toEqual([false, false])
      expect(arms().hi).toBeLessThanOrEqual(-.02)
      expect(paws().hi).toBeLessThan(-.06)
      expect(a.root.children.filter(o => o.name === 'PawShadow' && o.visible)).toHaveLength(0)
    }
  })

  it('入水至完整浮沉周期，七节尾骨平漂，尾毛、前后爪蒙皮和浪花均守住水线', () => {
    const a = simulation(60)
    const foam = a.root.getObjectByName('SwimFoamRing') as THREE.Mesh
    expect(foam.visible).toBe(false)
    const tail = vertices(a.root, 'BrushTail'), paws = vertices(a.root, 'Pelage', /^(Wrist|Foot)[LR]$/)
    const forelimbs = vertices(a.root, 'Pelage', /^(Shoulder|UpperArm|Forearm|Wrist)[LR]$/, true)
    const head = vertices(a.root, 'Pelage', /^(Head|Ear[LR]|Eyelid[LR]|LowerLid[LR])$/, true)
    const bag = vertices(a.root, 'LetterBag')
    const tip: number[] = [], heave: number[] = []
    let bends = 0
    a.p.mode = 'swim'
    a.p.floor = () => -1
    const surface = foam.geometry.getAttribute('position')
    for (let i = 0; i < 180; i++) {
      a.advance(1, 3.5, i < 90 ? 0 : i < 135 ? 1.85 : -1.85)
      expect(foam.visible).toBe(true)
      expect(world(foam).y).toBeCloseTo(.026, 5)
      expect(a.rig.pelvis.rotation.x).toBeGreaterThanOrEqual(1.05)
      expect(a.rig.pelvis.rotation.x).toBeLessThanOrEqual(72 * Math.PI / 180)
      const hips = world(a.rig.pelvis)
      heave.push(hips.y)
      const torso = world(a.rig.chest).sub(hips)
      const pitch = Math.atan2(Math.hypot(torso.x, torso.z), torso.y)
      expect(pitch).toBeGreaterThanOrEqual(66 * Math.PI / 180)
      expect(pitch).toBeLessThanOrEqual(72 * Math.PI / 180)
      expect(world(a.rig.head).y).toBeGreaterThan(0)
      expect(head().lo).toBeGreaterThan(0)
      expect(bag().hi).toBeGreaterThan(0)
      expect(forelimbs().hi).toBeLessThanOrEqual(-.02)
      for (const s of sides) {
        for (const part of ['Shoulder', 'UpperArm', 'Forearm', 'Wrist', 'HandTool']) {
          expect(world(a.rig.bones[part + s]).y).toBeLessThanOrEqual(-.02)
        }
      }
      for (const bone of a.rig.tail) expect(world(bone).y).toBeCloseTo(.024, 3)
      expect(tail().hi).toBeLessThan(.09)
      expect(paws().hi).toBeLessThan(-.06)
      if (i < 90) {
        // Opposite curvatures in one frame distinguish a wave from rigid yaw.
        const xs = a.rig.tail.map(bone => position(a.root, bone).x)
        const curvature = xs.slice(2).map((x, j) => x - 2 * xs[j + 1] + xs[j])
        if (Math.min(...curvature) < -.025 && Math.max(...curvature) > .025) bends++
        tip.push(xs[6])
      }
    }
    expect(Math.max(...tip) - Math.min(...tip)).toBeGreaterThan(.14)
    expect(bends).toBeGreaterThan(45)
    expect(Math.max(...heave) - Math.min(...heave)).toBeGreaterThan(.02)
    const wakeEnd = surface.count - 1
    expect(surface.getZ(wakeEnd)).toBeLessThan(-2)
    a.advance(60)
    expect(surface.getZ(wakeEnd)).toBeGreaterThan(-1)
    a.p.mode = 'walk'
    a.p.floor = x => x > .1 ? -.01 : .01
    a.advance(60)
    expect(foam.visible).toBe(true)
    a.p.floor = () => 0
    a.advance(60)
    expect(foam.visible).toBe(false)
    const disposed: string[] = []
    foam.geometry.addEventListener('dispose', () => disposed.push('geometry'))
    const material = foam.material as THREE.Material
    material.addEventListener('dispose', () => disposed.push('material'))
    a.dispose()
    expect(disposed).toEqual(['geometry', 'material'])
  })
})

describe('气动姿态与冲击', () => {
  it.each([13.6, 24.5].flatMap(speed => [30, 60, 120].map(hz => ({ speed, hz }))))(
    '$speed m/s 直落汐见栈桥，卷翼和疾跑重叠时以 $hz Hz 逐帧检查头部蒙皮', ({ speed, hz }) => {
    const dive = speed > 20, vy = dive ? -10.6 : -2.12
    const p = new PlayerPhysics({ x: docks[0].x, z: docks[0].end - 1, y: DECK - vy * .55, yaw: 0 })
    Object.assign(p, { mode: 'glide', speed, vy, vz: -speed, held: 1 })
    const a = sugarGliderAvatar(new THREE.Scene(), { source })
    const head = vertices(a.root, 'Pelage', /^(Head|Ear[LR]|Eyelid[LR]|LowerLid[LR])$/, true)
    let landed = 0, lowest = Infinity
    for (let frame = 0; frame < hz; frame++) {
      for (let i = 0; i < 120 / hz; i++)
        p.step(STEP, { ...idle(), forward: 1, run: true, dive, jump: p.mode === 'glide' })
      a.update(p, frame / hz, { dive: Number(dive && p.mode === 'glide') })
      lowest = Math.min(lowest, head().lo)
      if (p.mode === 'walk') {
        expect(p.y).toBe(DECK)
        expect(world(a.rig.head).y).toBeGreaterThanOrEqual(DECK + .19 - 1e-6)
        if (++landed / hz < .3) expect(a.rig.pelvis.rotation.x).toBeLessThanOrEqual(1.18)
      }
    }
    expect(landed / hz).toBeGreaterThan(.4)
    expect(lowest).toBeGreaterThanOrEqual(DECK - .005)
  })
  it('两侧翼膜仅在展收过渡及滑翔时可见，收拢后藏于肋骨内侧', () => {
    const a = simulation(120)
    const membranes = sides.map(s => skin(a.root, 'Patagium' + s))
    const visible = (expected: boolean) => {
      for (const mesh of membranes) expect(mesh.visible, mesh.name).toBe(expected)
    }
    visible(false)
    for (const mode of ['walk', 'climb', 'swim', 'boat'] as const) {
      a.p.mode = mode
      for (const speed of mode === 'walk' ? [5.8, 8.6] : [0]) {
        a.advance(80, speed)
        for (let i = 0; i < 36; i++) {
          a.advance(1, speed)
          visible(false)
        }
      }
    }
    a.p.mode = 'walk'
    a.advance(90, 0, 0, { seated: true })
    visible(false)
    for (const s of sides) {
      for (const part of ['PatagiumFold', 'PatagiumMid', 'PatagiumEdge']) {
        const control = a.rig.bones[part + s]
        expect(Math.abs(control.position.x)).toBeCloseTo(.145, 4)
        expect(control.scale.x).toBeCloseTo(.06, 4)
      }
    }
    a.fly()
    a.advance(1, 17)
    visible(true)
    a.advance(60, 17)
    visible(true)
    expect(a.rig.cape.scale.x).toBeCloseTo(1, 4)
    a.p.mode = 'walk'
    a.advance(24)
    visible(true)
    a.advance(36)
    visible(false)
  })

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
