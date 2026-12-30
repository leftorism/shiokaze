import { describe, expect, it } from 'vitest'
import * as THREE from 'three'
import { Quaternion, Vector3 } from 'three'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { CameraRig } from '../src/player/cameraRig'
import { PlayerPhysics, idle, STEP } from '../src/player/playerPhysics'
import { computeRenderPose } from '../src/player/renderPose'
import { sugarGliderAvatar } from '../src/player/sugarGliderAvatar'
import { distantCanopy, distantFlora, farEnvelopeCanopy } from '../src/world/glbSceneUpgrade'
import { vegetation } from '../src/world/landscape'
import { cluster, rock } from '../src/world/model'
import { buildWorld } from '../src/world/worldBuilder'
import { anchor, flightHill, skiAxis, walkingSurface } from '../src/world/archipelagoV2'
import { CHIME_BOOST_CONFIG, RESONANCE_CHIME_RINGS, SKY_KOI_ORBITS, sampleSkyKoiPose } from '../src/game/v30Contracts'

const fsMod: string = 'node:fs'
const fsNode: { readFileSync(path: URL): Uint8Array } = await import(fsMod)
const hefengBytes = fsNode.readFileSync(new URL('../public/models/hefeng.glb', import.meta.url))
const { scene: hefengSource } = await new GLTFLoader().parseAsync(Uint8Array.from(hefengBytes).buffer, '')
const floraBytes = fsNode.readFileSync(new URL('../public/models/flora.glb', import.meta.url))
const { scene: floraSource } = await new GLTFLoader().parseAsync(Uint8Array.from(floraBytes).buffer, '')

describe('120 Hz 物理与显示帧', () => {
  it('半帧同时插值脚底、船舷与跨正负 π 的短弧，不改写物理，瞬移后各相位重合', () => {
    expect(STEP).toBe(1 / 120)
    const p = new PlayerPhysics()
    Object.assign(p, { x: 1, y: 3, z: -2, yaw: Math.PI - .2 })
    Object.assign(p.boat, { x: -12, z: 10, yaw: -Math.PI + .1 })
    p.snapPrevPose()
    Object.assign(p, { x: 3, y: 4, z: 2, yaw: -Math.PI + .2 })
    Object.assign(p.boat, { x: 8, z: 0, yaw: Math.PI - .1 })
    const pose = computeRenderPose(p, .5)
    expect(pose).toMatchObject({ x: 2, y: 3.5, z: 0, boat: { x: -2, z: 5 } })
    expect(pose.yaw).toBeCloseTo(Math.PI, 12)
    expect(pose.boat.yaw).toBeCloseTo(-Math.PI, 12)
    expect(computeRenderPose(p, -1).x).toBe(1)
    expect(computeRenderPose(p, 2).yaw).toBe(p.yaw)
    expect(p.x).toBe(3)
    expect(p.boat.x).toBe(8)
    p.snapPrevPose()
    expect(computeRenderPose(p, .01)).toEqual(computeRenderPose(p, 1))
  })

  it.each([60, 90, 144])('%i Hz 下 20 cm 台阶和连续斜坡的逐帧俯仰跳变均小于 0.05°', hz => {
    const step = new PlayerPhysics({ x: -1800, y: 65, z: 12 }, (_, z) => z > 9 ? 65 : 65.2)
    const slope = new PlayerPhysics(flightHill)
    for (const [p, yaw] of [[step, 0], [slope, flightHill.yaw]] as const) {
      const rig = new CameraRig()
      rig.renderFrameDriven = true
      rig.yaw = yaw
      const forward = new Vector3()
      let previous: number | undefined, worst = 0, elapsed = 0
      const y0 = p.y
      for (let frame = 0; frame < hz * 2; frame++) {
        elapsed += 1 / hz
        while (elapsed >= STEP) {
          p.step(STEP, { ...idle(), yaw, run: true, forward: 1 })
          elapsed -= STEP
        }
        const pose = computeRenderPose(p, elapsed / STEP)
        rig.updateRenderFrame(p, 1 / hz, pose)
        const pitch = Math.asin(rig.camera.getWorldDirection(forward).y) * 180 / Math.PI
        if (previous !== undefined) worst = Math.max(worst, Math.abs(pitch - previous))
        previous = pitch
      }
      if (p === step) expect(p.y - y0).toBeCloseTo(.2, 9)
      else expect(y0 - p.y).toBeGreaterThan(4)
      expect(worst).toBeLessThan(.05)
    }
  })
})

describe('雪岳、乘风与共鸣', () => {
  it('冬洲实地雪坡达到 21 m/s，跳台起跳保速并直接展翼', () => {
    const p = new PlayerPhysics(anchor(skiAxis(-1090), -1090))
    const input = { ...idle(), forward: 1, run: true, yaw: Math.atan2(-.45, -1) }
    let fastest = 0
    for (let i = 0; i < 400 && p.z < -1049; i++) {
      p.step(STEP, input)
      fastest = Math.max(fastest, Math.hypot(p.vx, p.vz))
    }
    expect(p.surfing).toBe(true)
    expect(p.z).toBeGreaterThanOrEqual(-1049)
    expect(fastest).toBeCloseTo(21, 6)
    expect(Math.hypot(p.vx, p.vz)).toBeGreaterThan(20.8)
    const y = p.y
    p.step(STEP, { ...input, pressed: true, jump: true })
    expect(p.mode).toBe('glide')
    expect(p.surfing).toBe(false)
    expect(p.speed).toBeGreaterThan(21)
    expect(p.vy).toBeGreaterThan(12)
    for (let i = 0; i < 45; i++) p.step(STEP, { ...input, run: false, jump: true })
    expect(p.y).toBeGreaterThan(y + 1)
    expect(p.z).toBeGreaterThan(-1044)
  })

  const cruise = { ...idle(), forward: 1, jump: true }
  it.each(RESONANCE_CHIME_RINGS)('$id 首次穿环回体、提速并记录音高，紧接一帧不重复结算', r => {
    const p = new PlayerPhysics({ x: r.x, y: r.y - .8, z: r.z, yaw: r.yaw })
    p.openGlide(13.6)
    p.held = 1
    p.capacity = 6
    p.fluff = .5
    p.step(STEP, cruise)
    expect(p.fluff).toBeCloseTo(.5 + CHIME_BOOST_CONFIG.staminaRefill)
    expect(p.resonanceBoostTimer).toBeCloseTo(2.8)
    expect(p.lastResonanceMidi).toBe(r.midiNote)
    expect(p.vy).toBeGreaterThanOrEqual(r.boostVy)
    p.step(STEP, cruise)
    expect(p.resonanceBoostTimer).toBeCloseTo(2.8 - STEP, 6)
    expect(p.fluff).toBeLessThan(2.1)
    for (let i = 0; i < 30; i++) p.step(STEP, cruise)
    expect(p.speed).toBeGreaterThan(17)
  })
  it.each(SKY_KOI_ORBITS)('$id 云鲤尾流随鲤鱼移动，离开后停止回体', orbit => {
    const pose = sampleSkyKoiPose(orbit, 0)
    const p = new PlayerPhysics(pose)
    p.held = 1
    p.openGlide(14)
    p.fluff = .1
    for (let i = 0; i < 20; i++) p.step(STEP, cruise)
    expect(p.koiDrafting).toBe(true)
    expect(p.fluff).toBeGreaterThan(.2)
    expect(p.speed).toBeGreaterThan(14)
    p.x += 50
    p.snapPrevPose()
    p.step(STEP, cruise)
    expect(p.koiDrafting).toBe(false)
  })
  it.each([[-40,-1200,190,true],[-40,-1200,189.9,false],[-1120,420,220,false],[1080,380,238,false]])
    ('(%i,%i) 海拔 %f 米初次进入霜区判定为 %s', (x,z,y,cold) => {
      const p = new PlayerPhysics({ x, y, z }, () => y)
      for(let i=0;i<120;i++) p.step(STEP, idle())
      expect(p.dew).toBeCloseTo(cold ? .17 : 0, 4)
      p.warmShield = 1
      p.step(STEP,idle())
      expect(p.dew).toBe(0)
      for(let i=0;i<130;i++) p.step(STEP,idle())
      expect(p.dew>0).toBe(cold)
    })
})

describe('v3.1 灵动攀爬、插值零滑移与远景树冠/礁石连续性', () => {
  it('全周期攀爬保持自然有袋肩宽、上方抓手越过耳廓、立体 S 型蓬松平衡尾与斜坡平滑过渡', () => {
    const scene = new THREE.Scene()
    const a = sugarGliderAvatar(scene, { source: hefengSource })
    const p = new PlayerPhysics({ x: 400, y: 4, z: 380, yaw: 0 }, () => 4)
    p.mode = 'climb'
    const worldPos = (bone: string) => a.rig.bones[bone].getWorldPosition(new Vector3())
    const localPos = (bone: string) => a.root.worldToLocal(worldPos(bone))
    let maxWristSpan = 0, maxAnkleSpan = 0, minElbowFlexDeg = 180, minKneeFlexDeg = 180
    let peakWristAboveHead = -Infinity, tailHasSCurve = false
    for (let step = 0; step <= 40; step++) {
      p.climbPhase = step / 40
      for (let settle = 0; settle < 12; settle++) a.update(p, (step * 12 + settle) / 60, { wallRun: 0, wallContactOffset: .34 })
      const wl = localPos('WristL'), wr = localPos('WristR'), head = localPos('Head')
      maxWristSpan = Math.max(maxWristSpan, Math.abs(wl.x - wr.x))
      maxAnkleSpan = Math.max(maxAnkleSpan, Math.abs(localPos('AnkleL').x - localPos('AnkleR').x))
      peakWristAboveHead = Math.max(peakWristAboveHead, Math.max(wl.y, wr.y) - head.y)
      const tailPts = Array.from({ length: 7 }, (_, i) => localPos('Tail' + (i + 1)))
      // Compact waist-high S-hook: scoops under bag then arches upward behind waist above Tail1!
      const maxMidTailY = Math.max(tailPts[2].y, tailPts[3].y, tailPts[4].y)
      if (tailPts[3].z < localPos('Pelvis').z - .16 && maxMidTailY > tailPts[0].y + .06) tailHasSCurve = true
      for (const side of ['L', 'R'] as const) {
        const uArm = worldPos('Forearm' + side).sub(worldPos('UpperArm' + side)).normalize()
        const fArm = worldPos('Wrist' + side).sub(worldPos('Forearm' + side)).normalize()
        const elbowFlex = Math.acos(Math.min(1, Math.max(-1, uArm.dot(fArm)))) * 180 / Math.PI
        minElbowFlexDeg = Math.min(minElbowFlexDeg, elbowFlex)
        const thigh = worldPos('Shin' + side).sub(worldPos('Thigh' + side)).normalize()
        const shin = worldPos('Ankle' + side).sub(worldPos('Shin' + side)).normalize()
        const kneeFlex = Math.acos(Math.min(1, Math.max(-1, thigh.dot(shin)))) * 180 / Math.PI
        minKneeFlexDeg = Math.min(minKneeFlexDeg, kneeFlex)
      }
    }
    expect(maxWristSpan).toBeLessThan(.68)
    expect(maxAnkleSpan).toBeLessThan(.65)
    expect(minElbowFlexDeg).toBeGreaterThan(12)
    expect(minKneeFlexDeg).toBeGreaterThan(15)
    expect(peakWristAboveHead).toBeGreaterThan(.30)
    expect(tailHasSCurve).toBe(true)

    let prevPitch = -Infinity
    for (const wallRun of [0, .35, .7, 1.05]) {
      p.climbPhase = .25
      for (let i = 0; i < 30; i++) a.update(p, 20 + i / 60, { wallRun, wallContactOffset: .34 })
      expect(a.rig.pelvis.rotation.x).toBeGreaterThan(prevPitch)
      prevPitch = a.rig.pelvis.rotation.x
    }
    a.dispose()
  })

  it.each([
    [0, 1, 0],
    [.5, 1, 0],
    [.8, 1, 0],
    [.5, 1, 1],
    [.8, 1, .45],
    [.8, 1, 1],
    [.8, .6, .8],
  ] as const)('120Hz 实机攀爬（进深比 %s，输入 %s/%s）四肢无翻转（最大转角 < 38°，双膝位移 < 220mm）', (run, fwd, right) => {
    const floor = (_x: number, z: number) => run ? 2 + (7 - z) / run : z < 6.999 ? 35 : 2
    const p = new PlayerPhysics({ x: 220, y: 2, z: 7, yaw: 0 }, floor)
    p.capacity = 6
    p.fluff = 6
    const a = sugarGliderAvatar(new THREE.Scene(), { source: hefengSource })
    const tracked = ['UpperArmL', 'ForearmL', 'WristL', 'UpperArmR', 'ForearmR', 'WristR',
      'ThighL', 'ShinL', 'AnkleL', 'ThighR', 'ShinR', 'AnkleR'] as const
    let prevQuats: Map<string, Quaternion> | undefined
    let prevShinL: Vector3 | undefined, prevShinR: Vector3 | undefined
    let maxDeg = 0, maxKneeJump = 0, worstInfo = ''
    for (let i = 0; i < 140; i++) {
      p.step(STEP, { ...idle(), forward: fwd, right })
      a.update(p, p.simTime)
      if (i < 35) continue
      expect(p.mode).toBe('climb')
      const curQuats = new Map<string, Quaternion>()
      for (const name of tracked) {
        const q = a.rig.bones[name].getWorldQuaternion(new Quaternion())
        curQuats.set(name, q)
        if (prevQuats) {
          const dot = Math.min(1, Math.abs(q.dot(prevQuats.get(name)!)))
          const deg = 2 * Math.acos(dot) * 180 / Math.PI
          if (deg > maxDeg) {
            maxDeg = deg
            worstInfo = `tick=${i} bone=${name} phase=${p.climbPhase.toFixed(3)} run=${p.wallRun.toFixed(3)}`
          }
        }
      }
      const shinL = a.rig.bones.ShinL.getWorldPosition(new Vector3())
      const shinR = a.rig.bones.ShinR.getWorldPosition(new Vector3())
      if (prevShinL && prevShinR) {
        maxKneeJump = Math.max(maxKneeJump, shinL.distanceTo(prevShinL), shinR.distanceTo(prevShinR))
      }
      prevShinL = shinL
      prevShinR = shinR
      prevQuats = curQuats
    }
    expect(maxDeg, worstInfo).toBeLessThan(38)
    expect(maxKneeJump).toBeLessThan(.22)
    a.dispose()
  })

  it.each([
    [60, 0, 1, 0, false, 0],
    [60, .5, 1, 0, false, 0],
    [144, 0, 1, 0, false, 0],
    [144, .5, 1, 0, false, 0],
    [120, .5, 1, .45, false, 0],
    [120, .8, 1, 1, false, 0],
    [60, .8, .6, .8, false, 0],
    [120, .8, 1, 1, true, 95],
    // Codex Round 3 exact reversal counterexamples (both directions, all 3 refresh rates, both wrists!)
    [60, .8, .6, -.8, true, 102],
    [120, .8, .6, -.8, true, 102],
    [144, .8, .6, -.8, true, 102],
    [60, .8, .6, .8, true, 114],
    [120, .8, .6, .8, true, 114],
    [144, .8, .6, .8, true, 114],
    [60, .8, .6, .8, true, 240],
    // Codex Round 4/5 extreme joystick counterexamples (unit-stick .25/.96 reversal + .6/.8 @111)
    [60, .8, .25, .96, true, 102],
    [120, .8, .25, .96, true, 102],
    [144, .8, .25, .96, true, 102],
    [120, .8, .6, .8, true, 111],
  ] as const)('%iHz 生产时钟（进深 %s，输入 %s/%s，反向=%s@%i）完整 [0,0.58) 支撑期左右双腕滑移 < 3mm 且肩宽正常无交叉', (hz, run, fwd, rightInput, reverseMidway, flipStep) => {
    const floor = (_x: number, z: number) => run ? 2 + (7 - z) / run : z < 6.999 ? 40 : 2
    const p = new PlayerPhysics({ x: 220, y: 2, z: 7, yaw: 0 }, floor)
    p.capacity = 6
    p.fluff = 6
    const startX = p.x
    const a = sugarGliderAvatar(new THREE.Scene(), { source: hefengSource })
    let accumulator = 0, simSteps = 0, worstSlip = 0, worstInfo = ''
    let minShoulderSpan = Infinity, maxShoulderSpan = -Infinity
    const sideSamples: Record<'L' | 'R', number> = { L: 0, R: 0 }
    const prevPos: Record<'L' | 'R', Vector3 | undefined> = { L: undefined, R: undefined }
    const prevCycle: Record<'L' | 'R', number> = { L: -1, R: -1 }
    const totalSec = flipStep >= 200 || Math.abs(rightInput) > .9 ? 3.2 : 1.6
    const totalFrames = Math.ceil(hz * totalSec)
    for (let frame = 0; frame < totalFrames; frame++) {
      accumulator += 1 / hz
      while (accumulator + 1e-10 >= STEP) {
        const rIn = reverseMidway && simSteps >= flipStep ? -rightInput : rightInput
        p.step(STEP, { ...idle(), forward: fwd, right: rIn })
        simSteps++
        accumulator -= STEP
      }
      const alpha = Math.max(0, Math.min(1, accumulator / STEP))
      const renderPose = computeRenderPose(p, alpha)
      // Strict production clock parity: main.ts passes physics simTime to avatar.update!
      a.update(p, p.simTime, {
        renderPose,
        wallNormal: renderPose.wallNormal,
        wallContactOffset: renderPose.wallContactOffset,
        wallRun: renderPose.wallRun,
      })
      const span = a.rig.bones.ShoulderL.position.x - a.rig.bones.ShoulderR.position.x
      minShoulderSpan = Math.min(minShoulderSpan, span)
      maxShoulderSpan = Math.max(maxShoulderSpan, span)
      if (p.simTime < .48 || p.mode !== 'climb') { prevPos.L = prevPos.R = undefined; continue }
      for (const side of ['L', 'R'] as const) {
        const phase = renderPose.climbPhase + (side === 'L' ? 0 : .5)
        const cycleIdx = Math.floor(phase)
        const u = phase - cycleIdx
        if (u >= 0 && u < .58) {
          const w = a.rig.bones[side === 'L' ? 'WristL' : 'WristR'].getWorldPosition(new Vector3())
          if (prevPos[side] && cycleIdx === prevCycle[side]) {
            const slip = w.distanceTo(prevPos[side]!)
            if (slip > worstSlip) {
              worstSlip = slip
              worstInfo = `side=${side} frame=${frame} step=${simSteps} phase=${phase.toFixed(4)} slip=${(slip * 1000).toFixed(2)}mm`
            }
            sideSamples[side]++
          }
          prevPos[side] = w
          prevCycle[side] = cycleIdx
        } else {
          prevPos[side] = undefined
        }
      }
    }
    if (rightInput && run > 0 && !reverseMidway) expect(Math.abs(p.x - startX)).toBeGreaterThan(1.0)
    expect(sideSamples.L).toBeGreaterThanOrEqual(12)
    expect(sideSamples.R).toBeGreaterThanOrEqual(12)
    expect(worstSlip, worstInfo).toBeLessThan(.003)
    expect(minShoulderSpan, `shoulder crossover minSpan=${(minShoulderSpan * 1000).toFixed(1)}mm`).toBeGreaterThan(.20)
    expect(maxShoulderSpan, `shoulder stretch maxSpan=${(maxShoulderSpan * 1000).toFixed(1)}mm`).toBeLessThan(.66)
    a.dispose()
  })

  it('极端斜攀反向后 reset() 站立两秒，双肩及双腕与全新角色同姿态误差 < 1mm（零残留污染）', () => {
    const floor = (_x: number, z: number) => 2 + (7 - z) / .8
    const p = new PlayerPhysics({ x: 220, y: 2, z: 7, yaw: 0 }, floor)
    p.capacity = 6
    p.fluff = 6
    const reused = sugarGliderAvatar(new THREE.Scene(), { source: hefengSource })
    for (let i = 0; i < 384; i++) {
      const rIn = i >= 102 ? -.96 : .96
      p.step(STEP, { ...idle(), forward: .25, right: rIn })
      const pose = computeRenderPose(p, 1)
      reused.update(p, p.simTime, {
        renderPose: pose,
        wallNormal: pose.wallNormal,
        wallContactOffset: pose.wallContactOffset,
        wallRun: pose.wallRun,
      })
    }
    reused.reset()
    const fresh = sugarGliderAvatar(new THREE.Scene(), { source: hefengSource })
    const pReused = new PlayerPhysics({ x: 0, y: 2, z: 0, yaw: 0 }, () => 2)
    const pFresh = new PlayerPhysics({ x: 0, y: 2, z: 0, yaw: 0 }, () => 2)
    for (let i = 0; i < 240; i++) {
      pReused.step(STEP, idle())
      pFresh.step(STEP, idle())
      reused.update(pReused, pReused.simTime)
      fresh.update(pFresh, pFresh.simTime)
    }
    for (const bone of ['ShoulderL', 'ShoulderR', 'WristL', 'WristR'] as const) {
      const aPos = reused.rig.bones[bone].getWorldPosition(new Vector3())
      const bPos = fresh.rig.bones[bone].getWorldPosition(new Vector3())
      expect(aPos.distanceTo(bPos), `${bone} reset drift`).toBeLessThan(.001)
    }
    reused.dispose()
    fresh.dispose()
  })

  it('624 组双向斜攀反向 + 扩展极角 (.45/.89, .5/.86, .25/.96) 及真实春港三段反向（120Hz 生产累加器插值）全 46 根骨骼 < 38°、双膝 < 220mm 且肩宽正常', () => {
    const a = sugarGliderAvatar(new THREE.Scene(), { source: hefengSource })
    const tracked = Object.keys(a.rig.bones)
    expect(tracked.length).toBe(46)
    const qCur = new Quaternion(), vL = new Vector3(), vR = new Vector3()
    let maxDeg = 0, maxKneeJump = 0, minSpan = Infinity, maxSpan = -Infinity, worstInfo = '', cases = 0
    const runCase = (p: PlayerPhysics, totalSteps: number, inputAt: (step: number) => { forward: number; right: number }, label: string) => {
      a.reset()
      const prevQuats = tracked.map(() => new Quaternion())
      const prevShinL = new Vector3(), prevShinR = new Vector3()
      let hasPrev = false, accumulator = 0, simSteps = 0
      for (let i = 0; i < totalSteps; i++) {
        accumulator += 1 / 120
        while (accumulator + 1e-10 >= STEP) {
          const inp = inputAt(simSteps)
          p.step(STEP, { ...idle(), forward: inp.forward, right: inp.right })
          simSteps++
          accumulator -= STEP
        }
        const alpha = Math.max(0, Math.min(1, accumulator / STEP))
        const pose = computeRenderPose(p, alpha)
        a.update(p, p.simTime, {
          renderPose: pose,
          wallNormal: pose.wallNormal,
          wallContactOffset: pose.wallContactOffset,
          wallRun: pose.wallRun,
        })
        const span = a.rig.bones.ShoulderL.position.x - a.rig.bones.ShoulderR.position.x
        minSpan = Math.min(minSpan, span)
        maxSpan = Math.max(maxSpan, span)
        if (i < 35 || p.mode !== 'climb') { hasPrev = false; continue }
        for (let k = 0; k < tracked.length; k++) {
          a.rig.bones[tracked[k]].getWorldQuaternion(qCur).normalize()
          if (hasPrev) {
            const dot = Math.min(1, Math.abs(qCur.dot(prevQuats[k])))
            const deg = 2 * Math.acos(dot) * 180 / Math.PI
            if (deg > maxDeg) {
              maxDeg = deg
              worstInfo = `${label} tick=${i} bone=${tracked[k]} deg=${deg.toFixed(2)}`
            }
          }
          prevQuats[k].copy(qCur)
        }
        a.rig.bones.ShinL.getWorldPosition(vL)
        a.rig.bones.ShinR.getWorldPosition(vR)
        if (hasPrev) {
          maxKneeJump = Math.max(maxKneeJump, vL.distanceTo(prevShinL), vR.distanceTo(prevShinR))
        }
        prevShinL.copy(vL)
        prevShinR.copy(vR)
        hasPrev = true
      }
    }
    for (const run of [.5, .8]) {
      const floor = (_x: number, z: number) => 2 + (7 - z) / run
      for (const [fwd, rMag] of [[1, .45], [1, 1], [.6, .8]] as const) {
        for (const dir of [1, -1] as const) {
          for (let flipStep = 68; flipStep <= 119; flipStep++) {
            cases++
            const p = new PlayerPhysics({ x: 220, y: 2, z: 7, yaw: 0 }, floor)
            p.capacity = 6; p.fluff = 6
            runCase(p, 174, i => ({ forward: fwd, right: (i >= flipStep ? -dir : dir) * rMag }),
              `run=${run} in=${fwd}/${dir * rMag} flip@${flipStep}`)
          }
        }
      }
      // Extended steep-diagonal unit-stick reversals (.45/.89, .5/.86, .25/.96)
      for (const [fwd, rMag, flip] of [[.45, .89, 195], [.5, .86, 102], [.25, .96, 102], [.25, .96, 148]] as const) {
        for (const dir of [1, -1] as const) {
          const p = new PlayerPhysics({ x: 220, y: 2, z: 7, yaw: 0 }, floor)
          p.capacity = 6; p.fluff = 6
          runCase(p, 300, i => ({ forward: fwd, right: (i >= flip ? -dir : dir) * rMag }),
            `ext run=${run} in=${fwd}/${dir * rMag} flip@${flip}`)
        }
      }
    }
    // Codex Round 4 exact real Spring Harbor 3-stage counterexample (155 straight -> .25/+.96 -> flip @257, run past step 353 peak!)
    {
      const p = new PlayerPhysics({ x: -618.5, y: 2, z: 442, yaw: 0 }, walkingSurface)
      p.capacity = 6; p.fluff = 6
      runCase(p, 420, i => i < 155 ? { forward: 1, right: 0 } : i < 257 ? { forward: .25, right: .96 } : { forward: .25, right: -.96 },
        'springHarbor 3-stage @257')
    }
    expect(cases).toBe(624)
    expect(maxDeg, worstInfo).toBeLessThan(38)
    expect(maxKneeJump).toBeLessThan(.22)
    expect(minSpan, `minSpan=${(minSpan * 1000).toFixed(1)}mm`).toBeGreaterThan(.20)
    expect(maxSpan, `maxSpan=${(maxSpan * 1000).toFixed(1)}mm`).toBeLessThan(.66)
    a.dispose()
  }, 30000)

  it('真实春港脱墙/空中/落地步行恢复（含 440/460/520/540 极角反例与 64 组扫描）及斜坡接水平崖沿扶沿过渡全 46 根骨骼单帧转角 < 38°', () => {
    const a = sugarGliderAvatar(new THREE.Scene(), { source: hefengSource })
    const allBones = Object.keys(a.rig.bones)
    expect(allBones.length).toBe(46)
    const qCur = new Quaternion()
    const checkTransition = (
      p: PlayerPhysics,
      totalSteps: number,
      inputAt: (step: number) => { forward: number; right: number },
      label: string,
      regrabStartStep = 0,
      mode: 'airAndLand' | 'mantle' | 'any' = 'any',
    ) => {
      a.reset()
      const prevQuats = allBones.map(() => new Quaternion())
      let hasPrev = false, maxDeg = 0, worstInfo = ''
      let sawRegrab = false, sawDetach = false, sawAir = false, sawLand = false, sawMantle = false
      let prevMode = p.mode
      for (let i = 0; i < totalSteps; i++) {
        const inp = inputAt(i)
        const beforeMode = prevMode
        p.step(STEP, { ...idle(), forward: inp.forward, right: inp.right })
        if (i >= regrabStartStep) {
          if (p.mode === 'climb') sawRegrab = true
          if (beforeMode === 'climb' && p.mode !== 'climb' && sawRegrab) sawDetach = true
          if (sawDetach && p.mode === 'air') sawAir = true
          if (sawAir && p.mode === 'walk') sawLand = true
        }
        if (p.mantleRemaining > 0) sawMantle = true
        const pose = computeRenderPose(p, 0)
        a.update(p, p.simTime, {
          renderPose: pose,
          mantle: p.mantleRemaining > 0,
          wallNormal: pose.wallNormal,
          wallContactOffset: pose.wallContactOffset,
          wallRun: pose.wallRun,
        })
        if (i >= 35) {
          for (let k = 0; k < allBones.length; k++) {
            a.rig.bones[allBones[k]].getWorldQuaternion(qCur).normalize()
            if (hasPrev) {
              const dot = Math.min(1, Math.abs(qCur.dot(prevQuats[k])))
              const deg = 2 * Math.acos(dot) * 180 / Math.PI
              if (deg > maxDeg) {
                maxDeg = deg
                worstInfo = `${label} step=${i} ${beforeMode}->${p.mode} y=${p.y.toFixed(2)} vy=${p.vy.toFixed(2)} bone=${allBones[k]} deg=${deg.toFixed(2)}`
              }
            }
            prevQuats[k].copy(qCur)
          }
          hasPrev = true
        }
        prevMode = p.mode
      }
      if (mode === 'airAndLand') {
        expect(sawRegrab && sawDetach && sawAir && sawLand, `${label} missing lifecycle regrab=${sawRegrab} detach=${sawDetach} air=${sawAir} land=${sawLand}`).toBe(true)
      } else if (mode === 'mantle') {
        expect(sawMantle, `${label} never triggered mantle`).toBe(true)
      }
      expect(maxDeg, worstInfo).toBeLessThan(38)
      return { sawDetach, sawAir, sawLand }
    }
    const stick = (deg: number) => ({ forward: Math.cos(deg * Math.PI / 180), right: Math.sin(deg * Math.PI / 180) })
    // 1) Original two Spring Harbor counterexamples extended past landing recovery (>=970 / >=680 steps)
    for (const [cSteps, rSteps, fwd, right, total] of [
      [480, 120, .25, .96, 975],
      [240, 60, .25, .96, 685],
    ] as const) {
      const p = new PlayerPhysics({ x: -618.5, y: 2, z: 442, yaw: 0 }, walkingSurface)
      p.capacity = 6; p.fluff = 6
      checkTransition(p, total, i => i < cSteps ? { forward: 1, right: 0 } : i < cSteps + rSteps ? { forward: 0, right: 0 } : { forward: fwd, right },
        `springHarbor ${cSteps}->${rSteps}->${fwd}/${right}`, cSteps + rSteps, 'airAndLand')
    }
    // 2) Codex Round 7 exact airborne & post-landing walking counterexamples (440/73°, 460/71°, 520/74°, 540/82°)
    for (const [cSteps, rSteps, angDeg, total] of [
      [440, 60, 73, 920],
      [460, 60, 71, 940],
      [520, 60, 74, 960],
      [540, 60, 82, 920],
    ] as const) {
      const s = stick(angDeg)
      const p = new PlayerPhysics({ x: -618.5, y: 2, z: 442, yaw: 0 }, walkingSurface)
      p.capacity = 6; p.fluff = 6
      checkTransition(p, total, i => i < cSteps ? { forward: 1, right: 0 } : i < cSteps + rSteps ? { forward: 0, right: 0 } : s,
        `springHarbor ${cSteps}->${rSteps}->${angDeg}deg`, cSteps + rSteps, 'airAndLand')
    }
    // 3) Full 64-case Spring Harbor joystick detach + landing recovery scan (8 x 2 x 4)
    const dir72 = stick(72)
    let scan64Landed = 0
    for (const cSteps of [200, 240, 280, 320, 360, 400, 440, 480]) {
      for (const rSteps of [60, 120]) {
        for (const [fwd, right] of [[.25, .96], [.25, -.96], [dir72.forward, dir72.right], [dir72.forward, -dir72.right]] as const) {
          const p = new PlayerPhysics({ x: -618.5, y: 2, z: 442, yaw: 0 }, walkingSurface)
          p.capacity = 6; p.fluff = 6
          const res = checkTransition(p, cSteps + rSteps + 420, i => i < cSteps ? { forward: 1, right: 0 } : i < cSteps + rSteps ? { forward: 0, right: 0 } : { forward: fwd, right },
            `scan64 ${cSteps}->${rSteps}->${fwd.toFixed(2)}/${right.toFixed(2)}`, cSteps + rSteps, 'any')
          if (res.sawDetach && res.sawAir && res.sawLand) scan64Landed++
        }
      }
    }
    expect(scan64Landed).toBeGreaterThanOrEqual(20)
    // 4) Full 256-case dense Spring Harbor matrix (16 climb durations x 16 unit-stick angles, release 60)
    let scan256Landed = 0
    for (let cSteps = 240; cSteps <= 540; cSteps += 20) {
      for (let angDeg = 68; angDeg <= 83; angDeg++) {
        const s = stick(angDeg)
        const p = new PlayerPhysics({ x: -618.5, y: 2, z: 442, yaw: 0 }, walkingSurface)
        p.capacity = 6; p.fluff = 6
        const res = checkTransition(p, cSteps + 60 + 380, i => i < cSteps ? { forward: 1, right: 0 } : i < cSteps + 60 ? { forward: 0, right: 0 } : s,
          `scan256 ${cSteps}->60->${angDeg}deg`, cSteps + 60, 'any')
        if (res.sawDetach && res.sawAir && res.sawLand) scan256Landed++
      }
    }
    expect(scan256Landed).toBeGreaterThanOrEqual(150)
    // 5) Sloped wall meeting horizontal cliff lip (brace / vault transition)
    for (const run of [.5, .8]) {
      const topY = 5.4
      const floor = (_x: number, z: number) => z > 7 ? 2 : Math.min(topY, 2 + (7 - z) / run)
      const p = new PlayerPhysics({ x: 220, y: 2, z: 7.2, yaw: 0 }, floor)
      p.capacity = 6; p.fluff = 6
      checkTransition(p, 260, () => ({ forward: 1, right: 0 }), `slope-to-lip run=${run}`, 0, 'mantle')
    }
    a.dispose()
  }, 90000)

  it.each([
    [60, 480, 120, .25, .96],
    [120, 480, 120, .25, .96],
    [144, 480, 120, .25, .96],
    [60, 400, 120, Math.cos(72 * Math.PI / 180), Math.sin(72 * Math.PI / 180)],
    [120, 400, 120, Math.cos(72 * Math.PI / 180), Math.sin(72 * Math.PI / 180)],
    [144, 400, 120, Math.cos(72 * Math.PI / 180), Math.sin(72 * Math.PI / 180)],
  ] as const)('真实春港 %iHz 松杆重新起攀（直攀 %i → 松杆 %i → 斜推 %s/%s）首次实际锁定起左右双腕均 < 3mm 且无跳变', (hz, climbSteps, releaseSteps, fwd2, right2) => {
    const p = new PlayerPhysics({ x: -618.5, y: 2, z: 442, yaw: 0 }, walkingSurface)
    p.capacity = 12
    p.fluff = 12
    const a = sugarGliderAvatar(new THREE.Scene(), { source: hefengSource })
    let accumulator = 0, simSteps = 0, regrabClimbSteps = 0, worstSlip = 0, worstInfo = ''
    let minSpan = Infinity, maxSpan = -Infinity
    const sideSamples: Record<'L' | 'R', number> = { L: 0, R: 0 }
    const prevPos: Record<'L' | 'R', Vector3 | undefined> = { L: undefined, R: undefined }
    const prevCycle: Record<'L' | 'R', number> = { L: -1, R: -1 }
    const totalSteps = climbSteps + releaseSteps + 300
    const totalFrames = Math.ceil(hz * (totalSteps / 120))
    for (let frame = 0; frame < totalFrames; frame++) {
      accumulator += 1 / hz
      while (accumulator + 1e-10 >= STEP) {
        const inp = simSteps < climbSteps ? { forward: 1, right: 0 }
          : simSteps < climbSteps + releaseSteps ? { forward: 0, right: 0 }
          : { forward: fwd2, right: right2 }
        p.step(STEP, { ...idle(), ...inp })
        if (simSteps >= climbSteps + releaseSteps) {
          if (p.mode === 'climb') regrabClimbSteps++
          else regrabClimbSteps = 0
        }
        simSteps++
        accumulator -= STEP
      }
      const alpha = Math.max(0, Math.min(1, accumulator / STEP))
      const renderPose = computeRenderPose(p, alpha)
      a.update(p, p.simTime, {
        renderPose,
        wallNormal: renderPose.wallNormal,
        wallContactOffset: renderPose.wallContactOffset,
        wallRun: renderPose.wallRun,
      })
      const span = a.rig.bones.ShoulderL.position.x - a.rig.bones.ShoulderR.position.x
      minSpan = Math.min(minSpan, span)
      maxSpan = Math.max(maxSpan, span)
      // Critically damped climb spring (rate=26) crosses 0.99 at t=0.256s (~31 steps);
      // start tracking at step 31 so 60Hz's VERY FIRST locked frame pair (32->34) is verified!
      if (simSteps < climbSteps + releaseSteps || p.mode !== 'climb' || regrabClimbSteps < 31) {
        prevPos.L = prevPos.R = undefined
        continue
      }
      for (const side of ['L', 'R'] as const) {
        const phase = renderPose.climbPhase + (side === 'L' ? 0 : .5)
        const cycleIdx = Math.floor(phase)
        const u = phase - cycleIdx
        if (u >= 0 && u < .58) {
          const w = a.rig.bones[side === 'L' ? 'WristL' : 'WristR'].getWorldPosition(new Vector3())
          if (prevPos[side] && cycleIdx === prevCycle[side]) {
            const slip = w.distanceTo(prevPos[side]!)
            if (slip > worstSlip) {
              worstSlip = slip
              worstInfo = `regrab side=${side} step=${simSteps} phase=${phase.toFixed(4)} slip=${(slip * 1000).toFixed(3)}mm`
            }
            sideSamples[side]++
          }
          prevPos[side] = w
          prevCycle[side] = cycleIdx
        } else {
          prevPos[side] = undefined
        }
      }
    }
    expect(sideSamples.L).toBeGreaterThanOrEqual(8)
    expect(sideSamples.R).toBeGreaterThanOrEqual(8)
    expect(worstSlip, worstInfo).toBeLessThan(.003)
    expect(minSpan).toBeGreaterThan(.20)
    expect(maxSpan).toBeLessThan(.66)
    a.dispose()
  })

  it.each([60, 120, 144])('真实春港曲面岩壁 (-618.5, 2, 442) %iHz 生产时钟完整 [0,0.58) 左右双腕滑移 < 3mm', hz => {
    const p = new PlayerPhysics({ x: -618.5, y: 2, z: 442, yaw: 0 }, walkingSurface)
    p.capacity = 6
    p.fluff = 6
    const a = sugarGliderAvatar(new THREE.Scene(), { source: hefengSource })
    let accumulator = 0, climbAge = 0, worstSlip = 0, samples = 0
    const prevPos: Record<'L' | 'R', Vector3 | undefined> = { L: undefined, R: undefined }
    const prevCycle: Record<'L' | 'R', number> = { L: -1, R: -1 }
    for (let frame = 0; frame < Math.ceil(hz * 2.4); frame++) {
      accumulator += 1 / hz
      while (accumulator + 1e-10 >= STEP) {
        p.step(STEP, { ...idle(), forward: 1 })
        if (p.mode === 'climb') climbAge += STEP
        accumulator -= STEP
      }
      const alpha = Math.max(0, Math.min(1, accumulator / STEP))
      const renderPose = computeRenderPose(p, alpha)
      a.update(p, p.simTime, {
        renderPose,
        wallNormal: renderPose.wallNormal,
        wallContactOffset: renderPose.wallContactOffset,
        wallRun: renderPose.wallRun,
      })
      if (p.mode !== 'climb' || climbAge < .48) { prevPos.L = prevPos.R = undefined; continue }
      for (const side of ['L', 'R'] as const) {
        const phase = renderPose.climbPhase + (side === 'L' ? 0 : .5)
        const cycleIdx = Math.floor(phase)
        const u = phase - cycleIdx
        if (u >= 0 && u < .58) {
          const w = a.rig.bones[side === 'L' ? 'WristL' : 'WristR'].getWorldPosition(new Vector3())
          if (prevPos[side] && cycleIdx === prevCycle[side]) {
            worstSlip = Math.max(worstSlip, w.distanceTo(prevPos[side]!))
            samples++
          }
          prevPos[side] = w
          prevCycle[side] = cycleIdx
        } else {
          prevPos[side] = undefined
        }
      }
    }
    expect(samples).toBeGreaterThan(50)
    expect(worstSlip).toBeLessThan(.003)
    a.dispose()
  })

  it('全 8 种乔木与 3 种灌木严守精确 AABB/包围球、全 6 属性零源污染、源顶点重映射零风摆越界，且 66m/72m 远中景树冠零突变', () => {
    const treeSpecies = ['SummerCamphorA', 'SummerCamphorB', 'WeepingSakura', 'AutumnMaple', 'GoldenGinkgo', 'SugiCedar', 'BambooClump', 'CoastalPine'] as const
    const shrubSpecies = ['LushShrub', 'HydrangeaBush', 'TeaHedge'] as const
    for (const species of [...treeSpecies, ...shrubSpecies]) {
      const isShrub = (shrubSpecies as readonly string[]).includes(species)
      const swayFloor = isShrub ? .18 : .65
      const node = floraSource.getObjectByName(species) as THREE.Mesh
      expect(node).toBeTruthy()
      const full = node.geometry
      full.computeBoundingBox()
      // Snapshot ALL 6 source attributes + index before LOD generation
      const snaps = {
        position: Float32Array.from(full.getAttribute('position').array as ArrayLike<number>),
        normal: Float32Array.from(full.getAttribute('normal').array as ArrayLike<number>),
        uv: Float32Array.from(full.getAttribute('uv').array as ArrayLike<number>),
        uv1: full.getAttribute('uv1') ? Float32Array.from(full.getAttribute('uv1').array as ArrayLike<number>) : undefined,
        color: Float32Array.from(full.getAttribute('color').array as ArrayLike<number>),
        index: Uint32Array.from(full.index!.array as ArrayLike<number>),
      }
      const conifer = species === 'SugiCedar' || species === 'CoastalPine'
      const coreStep = isShrub ? .22 : .68
      const foliageStep = isShrub ? .22 : conifer ? .82 : .42
      const mid = distantCanopy(full, coreStep, isShrub ? .42 : 1.24, isShrub ? 1.12 : 1.08, swayFloor, foliageStep)
      const far = isShrub ? mid : farEnvelopeCanopy(full, coreStep, swayFloor, foliageStep)
      expect(Float32Array.from(full.getAttribute('position').array as ArrayLike<number>)).toEqual(snaps.position)
      expect(Float32Array.from(full.getAttribute('normal').array as ArrayLike<number>)).toEqual(snaps.normal)
      expect(Float32Array.from(full.getAttribute('uv').array as ArrayLike<number>)).toEqual(snaps.uv)
      if (snaps.uv1) expect(Float32Array.from(full.getAttribute('uv1').array as ArrayLike<number>)).toEqual(snaps.uv1)
      expect(Float32Array.from(full.getAttribute('color').array as ArrayLike<number>)).toEqual(snaps.color)
      expect(Uint32Array.from(full.index!.array as ArrayLike<number>)).toEqual(snaps.index)

      // Directly observe production distantFlora() on a non-degenerate multi-triangle
      // probe straddling swayFloor: vertices 0 (swayFloor - 5mm) and 1 (swayFloor + 5mm)
      // share the same XZ cell, while vertices 2 & 3 are 2.5m away so triangles survive
      // AND vertex 4 merges with vertex 1 on the same side so out !== probe is guaranteed!
      // Any bug that resets shrub swayFloor=0.18 back to 0.65 merges v0 into v1 and FAILS.
      {
        const probe = new THREE.BufferGeometry()
        probe.setAttribute('position', new THREE.Float32BufferAttribute([
          .01, swayFloor - .005, .01,  // v0: strictly below swayFloor
          .02, swayFloor + .005, .01,  // v1: strictly above swayFloor (same XZ cell as v0)
          2.50, swayFloor + .005, .01, // v2: far vertex (+X)
          .01, swayFloor + .005, 2.50, // v3: far vertex (+Z)
          .025, swayFloor + .008, .012,// v4: merges into v1 on the >= swayFloor side
        ], 3))
        probe.setAttribute('uv', new THREE.Float32BufferAttribute([0, 0, 0, 0, 0, 0, 0, 0, 0, 0], 2))
        probe.setIndex([
          0, 1, 2, // straddling triangle: survives ONLY if v0 and v1 do NOT merge!
          1, 2, 3, // anchor triangle
          4, 2, 3, // duplicate of (1,2,3) after v4->v1 merge, proving decimation actually ran
        ])
        const out = distantFlora(probe, coreStep, false, foliageStep, swayFloor)
        expect(out).not.toBe(probe)
        const outIdx = Array.from(out.index!.array)
        expect(outIdx).toEqual([0, 1, 2, 1, 2, 3])
        const outPos = out.getAttribute('position')
        const ys = outIdx.map(v => outPos.getY(v))
        expect(ys.some(y => y < swayFloor), `${species} swayFloor=${swayFloor} merged across boundary`).toBe(true)
        expect(ys.some(y => y >= swayFloor), `${species} swayFloor=${swayFloor} missing upper band`).toBe(true)
        // Also pass the SAME straddling probe through distantCanopy() so any hardcoded .65
        // parameter pass-through bug inside distantCanopy() is caught deterministically!
        const canopyOut = distantCanopy(probe, coreStep, isShrub ? .42 : 1.24, isShrub ? 1.12 : 1.08, swayFloor, foliageStep)
        expect(canopyOut).not.toBe(probe)
        expect(Array.from(canopyOut.index!.array)).toEqual([0, 1, 2, 1, 2, 3])
      }

      const verifyLod = (lod: THREE.BufferGeometry) => {
        expect(lod.boundingBox).not.toBeNull()
        expect(lod.boundingSphere).not.toBeNull()
        const box = lod.boundingBox!, sphere = lod.boundingSphere!
        const pos = lod.getAttribute('position'), norm = lod.getAttribute('normal')
        const srcPos = full.getAttribute('position'), srcNorm = full.getAttribute('normal'), uv = full.getAttribute('uv')
        const idx = lod.index!
        const pt = new Vector3(), tight = new THREE.Box3()
        for (let i = 0; i < idx.count; i++) {
          const v = idx.getX(i)
          expect(v).toBeGreaterThanOrEqual(0)
          expect(v).toBeLessThan(pos.count)
          pt.fromBufferAttribute(pos, v)
          tight.expandByPoint(pt)
          expect(box.containsPoint(pt)).toBe(true)
          expect(sphere.containsPoint(pt)).toBe(true)
          const oy = srcPos.getY(v)
          expect(pt.y >= swayFloor, `${species} v=${v} oy=${oy} ny=${pt.y}`).toBe(oy >= swayFloor)
          const bucket = uv ? Math.floor(uv.getX(v) / 32) : 0
          if (bucket === 4) {
            expect(pt.x).toBeCloseTo(srcPos.getX(v), 5)
            expect(pt.y).toBeCloseTo(oy, 5)
            expect(pt.z).toBeCloseTo(srcPos.getZ(v), 5)
            expect(norm.getX(v)).toBeCloseTo(srcNorm.getX(v), 5)
            expect(norm.getY(v)).toBeCloseTo(srcNorm.getY(v), 5)
            expect(norm.getZ(v)).toBeCloseTo(srcNorm.getZ(v), 5)
          }
        }
        // Tight fitted bounds on all 19 geometries (within 2mm tolerance)
        expect(box.min.distanceTo(tight.min)).toBeLessThan(.002)
        expect(box.max.distanceTo(tight.max)).toBeLessThan(.002)
      }
      verifyLod(mid)
      if (!isShrub) {
        verifyLod(far)
        // Verify identical inner core geometry between mid and far (0 px pop once outer cards fade at 64.5m by vCrownDist!)
        const uv1 = mid.getAttribute('uv1')
        const midCoreTris: number[] = []
        const mIdx = mid.index!.array
        for (let i = 0; i < mIdx.length; i += 3) {
          const a = mIdx[i], b = mIdx[i + 1], c = mIdx[i + 2]
          if (uv1.getY(a) <= .25 && uv1.getY(b) <= .25 && uv1.getY(c) <= .25) midCoreTris.push(a, b, c)
        }
        expect(midCoreTris).toEqual(Array.from(far.index!.array))
        const midPos = mid.getAttribute('position'), farPos = far.getAttribute('position')
        const midNorm = mid.getAttribute('normal'), farNorm = far.getAttribute('normal')
        for (const v of new Set(midCoreTris)) {
          expect(midPos.getX(v)).toBeCloseTo(farPos.getX(v), 6)
          expect(midPos.getY(v)).toBeCloseTo(farPos.getY(v), 6)
          expect(midPos.getZ(v)).toBeCloseTo(farPos.getZ(v), 6)
          expect(midNorm.getX(v)).toBeCloseTo(farNorm.getX(v), 6)
          expect(midNorm.getY(v)).toBeCloseTo(farNorm.getY(v), 6)
          expect(midNorm.getZ(v)).toBeCloseTo(farNorm.getZ(v), 6)
        }
      }
    }
    // Verify conifer pineNeedle peak SDF + worst-case wash perturbation (+0.0225) stays strictly below 1.15 fade cutoff
    let maxPineSdf = -Infinity
    for (let ix = -20; ix <= 20; ix++) for (let iy = -20; iy <= 20; iy++) {
      const px = ix * .05, py = iy * .05
      const r = Math.hypot(px, py), a = Math.atan2(py, px + 1e-6)
      const t = Math.max(0, Math.min(1, (r - .72) / .28))
      const ts = t * t * (3 - 2 * t)
      const tuft = .5 + .5 * Math.cos(20 * a + 1.35 * Math.sin(3 * a) + .62 * Math.cos(7 * a) - 1.6 * ts)
      const pineR = .72 + (.16 + .063 * Math.sin(7 * a) + .041 * Math.cos(4 * a)) * tuft * tuft
      maxPineSdf = Math.max(maxPineSdf, pineR - r)
    }
    expect(maxPineSdf + .0225).toBeLessThan(1.15)
  })

  it('真实生产世界、真实实例矩阵与着色器（含 4.126x 巨枫与港口樟树）在 66m/72m 的 1920x1080 直接光栅投影掩码差异为 0 px', () => {
    const world = buildWorld()
    const cam = new THREE.PerspectiveCamera(58, 1920 / 1080, .2, 3000)
    const verifyProductionShader = (mat: THREE.ShaderMaterial) => {
      expect(mat.uniforms.uCrownCenter).toBeDefined()
      // Strictly assert real vertex shader instance-center distance computation (catches vCrownDist = 0.0 mutation!)
      expect(mat.vertexShader).toMatch(/vec4\s+instCenterLocal\s*=\s*vec4\(\s*uCrownCenter\s*,\s*1\.?\s*\)\s*;/)
      expect(mat.vertexShader).toMatch(/instCenterLocal\s*=\s*instanceMatrix\s*\*\s*instCenterLocal\s*;/)
      expect(mat.vertexShader).toMatch(/vCrownDist\s*=\s*length\(\s*cameraPosition\s*-\s*\(\s*modelMatrix\s*\*\s*instCenterLocal\s*\)\.xyz\s*\)\s*;/)
      expect(mat.vertexShader).not.toMatch(/vCrownDist\s*=\s*0(?:\.0*)?\s*;/)
      const m = mat.fragmentShader.match(/smoothstep\(\s*([0-9.]+)\s*,\s*([0-9.]+)\s*,\s*vCrownDist\s*\)/)
      const t = mat.fragmentShader.match(/mix\(\s*0\.?0?\s*,\s*([0-9.]+)\s*,\s*cardFade\s*\)/)
      expect(m, 'missing vCrownDist smoothstep in production shader').not.toBeNull()
      expect(t, 'missing cardFade discard ceiling in production shader').not.toBeNull()
      return { f0: parseFloat(m![1]), f1: parseFloat(m![2]), ceil: parseFloat(t![1]) }
    }
    const maxSdfUpperBound = (shapeId: number) => shapeId === 5 ? .966 : shapeId === 4 ? .92 : shapeId === 3 ? .58 : .52
    const rasterize1080p = (
      geo: THREE.BufferGeometry,
      instMat: THREE.Matrix4,
      eye: THREE.Vector3,
      crownWorldCenter: THREE.Vector3,
      fade: { f0: number; f1: number; ceil: number } | null,
    ) => {
      const W = 1920, H = 1080
      const mask = new Uint8Array(W * H)
      const proj = new THREE.PerspectiveCamera(58, W / H, .2, 3000)
      proj.position.copy(eye)
      proj.lookAt(crownWorldCenter)
      proj.updateMatrixWorld(true)
      const mvp = new THREE.Matrix4().multiplyMatrices(proj.projectionMatrix, proj.matrixWorldInverse).multiply(instMat)
      const vCrownDist = eye.distanceTo(crownWorldCenter)
      const cardFade = fade ? THREE.MathUtils.smoothstep(vCrownDist, fade.f0, fade.f1) : 0
      const threshold = fade ? fade.ceil * cardFade : 0
      const pos = geo.getAttribute('position'), uv = geo.getAttribute('uv'), uv1 = geo.getAttribute('uv1')
      const idx = geo.index!.array
      const p0 = new THREE.Vector4(), p1 = new THREE.Vector4(), p2 = new THREE.Vector4()
      for (let i = 0; i < idx.length; i += 3) {
        const a = idx[i], b = idx[i + 1], c = idx[i + 2]
        if (uv && Math.floor(uv.getX(a) / 32) === 4) continue
        if (uv1 && uv1.getY(a) > .25 && uv1.getY(b) > .25 && uv1.getY(c) > .25) {
          const shapeId = Math.round(uv1.getX(a))
          if (fade && threshold > maxSdfUpperBound(shapeId)) continue
        }
        p0.set(pos.getX(a), pos.getY(a), pos.getZ(a), 1).applyMatrix4(mvp)
        p1.set(pos.getX(b), pos.getY(b), pos.getZ(b), 1).applyMatrix4(mvp)
        p2.set(pos.getX(c), pos.getY(c), pos.getZ(c), 1).applyMatrix4(mvp)
        if (p0.w <= .01 || p1.w <= .01 || p2.w <= .01) continue
        const x0 = (p0.x / p0.w * .5 + .5) * W, y0 = (.5 - p0.y / p0.w * .5) * H
        const x1 = (p1.x / p1.w * .5 + .5) * W, y1 = (.5 - p1.y / p1.w * .5) * H
        const x2 = (p2.x / p2.w * .5 + .5) * W, y2 = (.5 - p2.y / p2.w * .5) * H
        const minX = Math.max(0, Math.floor(Math.min(x0, x1, x2))), maxX = Math.min(W - 1, Math.ceil(Math.max(x0, x1, x2)))
        const minY = Math.max(0, Math.floor(Math.min(y0, y1, y2))), maxY = Math.min(H - 1, Math.ceil(Math.max(y0, y1, y2)))
        const area = (x1 - x0) * (y2 - y0) - (y1 - y0) * (x2 - x0)
        if (Math.abs(area) < 1e-4) continue
        const sgn = area > 0 ? 1 : -1
        for (let py = minY; py <= maxY; py++) for (let px = minX; px <= maxX; px++) {
          const sx = px + .5, sy = py + .5
          if (((x1 - x0) * (sy - y0) - (y1 - y0) * (sx - x0)) * sgn >= 0 &&
              ((x2 - x1) * (sy - y1) - (y2 - y1) * (sx - x1)) * sgn >= 0 &&
              ((x0 - x2) * (sy - y2) - (y0 - y2) * (sx - x2)) * sgn >= 0) mask[py * W + px] = 1
        }
      }
      return mask
    }
    const checkPair = (midMesh: THREE.InstancedMesh, farMesh: THREE.InstancedMesh, instMat: THREE.Matrix4, eye: THREE.Vector3) => {
      const mat = midMesh.material as THREE.ShaderMaterial
      const fade = verifyProductionShader(mat)
      const crownCenter = (mat.uniforms.uCrownCenter.value as THREE.Vector3).clone().applyMatrix4(instMat)
      const m1 = rasterize1080p(midMesh.geometry, instMat, eye, crownCenter, fade)
      const m2 = rasterize1080p(farMesh.geometry, instMat, eye, crownCenter, null)
      let xor = 0, covered = 0
      for (let i = 0; i < m1.length; i++) {
        if (m1[i] !== m2[i]) xor++
        if (m2[i]) covered++
      }
      expect(covered).toBeGreaterThan(200)
      expect(xor).toBe(0)
    }
    const findRealInstance = (meshes: THREE.InstancedMesh[], picker: (pos: Vector3, scale: Vector3) => number) => {
      const m = new THREE.Matrix4(), pos = new Vector3(), q = new Quaternion(), sc = new Vector3()
      let bestScore = -Infinity, bestMat: THREE.Matrix4 | undefined
      for (const mesh of meshes) for (let i = 0; i < mesh.count; i++) {
        mesh.getMatrixAt(i, m)
        m.decompose(pos, q, sc)
        const score = picker(pos, sc)
        if (score > bestScore) { bestScore = score; bestMat = m.clone() }
      }
      expect(bestMat).toBeDefined()
      return bestMat!
    }
    // 1) Normal path: extract ACTUAL largest AutumnMaple instance matrix (with real rotation & ~4.13x scale) at 66m & 72m
    const mapleEye = new THREE.Vector3(811.388, 92.665, 584.126)
    cam.position.copy(mapleEye)
    cam.lookAt(877.388, 92.665, 584.126)
    world.update(new PlayerPhysics({ x: mapleEye.x, y: mapleEye.y, z: mapleEye.z, yaw: 0 }), 1, cam, mapleEye)
    const maples = world.scene.children.filter((o): o is THREE.InstancedMesh => o instanceof THREE.InstancedMesh && o.name === 'AutumnMaple')
    const mapleMid = maples.find(m => m.renderOrder === 2)!
    const mapleFar = maples.find(m => m.renderOrder === 1)!
    const giantMat = findRealInstance(maples, (_p, s) => s.y)
    const giantCenter = ((mapleMid.material as THREE.ShaderMaterial).uniforms.uCrownCenter.value as THREE.Vector3).clone().applyMatrix4(giantMat)
    for (const dist of [66, 72]) {
      checkPair(mapleMid, mapleFar, giantMat, giantCenter.clone().add(new THREE.Vector3(-dist, 0, 0)))
      checkPair(mapleMid, mapleFar, giantMat, giantCenter.clone().add(new THREE.Vector3(0, 0, dist)))
    }
    // 2) Port special material path: extract ACTUAL SummerCamphorA instance nearest (-22.9963, 7.6332, 514.6679) at 66m & 72m!
    const portEye = new THREE.Vector3(-22.9963, 7.6332, 514.6679 + 66)
    cam.position.copy(portEye)
    cam.lookAt(-22.9963, 7.6332, 514.6679)
    world.update(new PlayerPhysics({ x: portEye.x, y: portEye.y, z: portEye.z, yaw: 0 }), 2, cam, portEye)
    const camphors = world.scene.children.filter((o): o is THREE.InstancedMesh => o instanceof THREE.InstancedMesh && o.name === 'SummerCamphorA' && o.userData.island === 'main')
    const portMid = camphors.find(m => m.renderOrder === 2)!
    const portFar = camphors.find(m => m.renderOrder === 1)!
    const portMat = findRealInstance(camphors, p => -Math.hypot(p.x + 22.9963, p.z - 514.6679))
    const portCenter = ((portMid.material as THREE.ShaderMaterial).uniforms.uCrownCenter.value as THREE.Vector3).clone().applyMatrix4(portMat)
    for (const dist of [66, 72]) {
      checkPair(portMid, portFar, portMat, portCenter.clone().add(new THREE.Vector3(0, 0, dist)))
      checkPair(portMid, portFar, portMat, portCenter.clone().add(new THREE.Vector3(-dist, 0, 0)))
    }
    // 3) Production buildWorld() shrub swayFloor=0.18 call-site verification:
    // traverse area groups to find real shrub InstancedMeshes, position camera ~55m outside
    // bounds (between limit=32..34m and range=175m) so buildWorld() switches them to distant LOD,
    // and compare actual world-built indices against exact swayFloor=0.18 reference!
    for (const shrubName of ['HydrangeaBush', 'TeaHedge'] as const) {
      const srcMesh = floraSource.getObjectByName(shrubName) as THREE.Mesh
      const refLod = distantCanopy(srcMesh.geometry, .22, .42, 1.12, .18, .22)
      const refIdx = Array.from(refLod.index!.array)
      const candidates: THREE.InstancedMesh[] = []
      world.scene.traverse(o => {
        if (o instanceof THREE.InstancedMesh && o.name === shrubName && o.boundingSphere) candidates.push(o)
      })
      expect(candidates.length, `${shrubName} missing in buildWorld()`).toBeGreaterThan(0)
      const sampleMesh = candidates[0]
      const shrubEye = sampleMesh.boundingSphere!.center.clone().add(new THREE.Vector3(0, sampleMesh.boundingSphere!.radius + 55, 0))
      cam.position.copy(shrubEye)
      cam.lookAt(sampleMesh.boundingSphere!.center)
      world.update(new PlayerPhysics({ x: shrubEye.x, y: shrubEye.y, z: shrubEye.z, yaw: 0 }), 4, cam, shrubEye)
      const switched = candidates.filter(m => m.visible && m.geometry.index !== null && m.geometry.index.count < srcMesh.geometry.index!.count)
      expect(switched.length, `${shrubName} did not switch to distant LOD in buildWorld()`).toBeGreaterThan(0)
      for (const m of switched) {
        expect(Array.from(m.geometry.index!.array), `${shrubName} buildWorld() swayFloor mismatch`).toEqual(refIdx)
      }
    }
  }, 30000)

  it('远景海岸礁石、普通山石与叶团几何完全消除 UV 接缝重复顶点，同位置法线分裂为 0°', () => {
    const stage = new THREE.Group()
    vegetation(stage)
    const outcrops = stage.children.filter((o): o is THREE.InstancedMesh => o instanceof THREE.InstancedMesh && o.name === 'CoastalOutcrops')
    expect(outcrops.length).toBeGreaterThan(0)
    const sampleRock = rock(new THREE.Group(), 0x777777, 0, 0, 0, 1, 1, 1)
    const sampleCrown = cluster(new THREE.Group(), 0x55aa55, 0, 0, 0, 1, 1, 1)
    for (const geo of [outcrops[0].geometry, sampleRock.geometry, sampleCrown.geometry]) {
      expect(geo.index).not.toBeNull()
      const pos = geo.getAttribute('position'), norm = geo.getAttribute('normal')
      const seen = new Map<string, Vector3>()
      let maxSplitDeg = 0
      for (let i = 0; i < pos.count; i++) {
        const key = `${pos.getX(i).toFixed(4)},${pos.getY(i).toFixed(4)},${pos.getZ(i).toFixed(4)}`
        const n = new Vector3().fromBufferAttribute(norm, i).normalize()
        const prev = seen.get(key)
        if (prev) {
          const deg = Math.acos(Math.min(1, Math.max(-1, n.dot(prev)))) * 180 / Math.PI
          maxSplitDeg = Math.max(maxSplitDeg, deg)
        } else seen.set(key, n)
      }
      expect(seen.size).toBe(pos.count)
      expect(maxSplitDeg).toBe(0)
    }
  })
})
