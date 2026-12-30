import { describe, expect, it } from 'vitest'
import { Vector3 } from 'three'
import { CameraRig } from '../src/player/cameraRig'
import { PlayerPhysics, idle, STEP } from '../src/player/playerPhysics'
import { computeRenderPose } from '../src/player/renderPose'
import { anchor, flightHill, skiAxis } from '../src/world/archipelagoV2'
import { CHIME_BOOST_CONFIG, RESONANCE_CHIME_RINGS, SKY_KOI_ORBITS, sampleSkyKoiPose } from '../src/game/v30Contracts'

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
