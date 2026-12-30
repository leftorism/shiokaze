import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { JSDOM } from 'jsdom'
import { PerspectiveCamera } from 'three'
import { COURSE_VERSION, classifyCourseVersion } from '../src/game/saveSchema'
import { SKY_ISLANDS_V3, SPAWN_V3 } from '../src/game/v30Contracts'
import { Expedition, finds, saveKey } from '../src/game/expedition'
import { Skyglide } from '../src/game/activities'
import { inspectViewfinder } from '../src/game/photoRecognition'
import { activityHint } from '../src/ui/journal'
import { WorldTutorialController } from '../src/ui/worldTutorial'
import { CameraRig } from '../src/player/cameraRig'
import { buildFramePerfSnapshot, pollAndAcquireGpuQuerySlot, type GpuTimerState } from '../src/render/pixelRenderer'
import { PlayerPhysics, idle, STEP } from '../src/player/playerPhysics'
import {
  braveMomo, distance, neighbors, starSprings, summits, teaRest, travelers, walkingSurface,
  type Position,
} from '../src/world/archipelagoV2'

let dom: JSDOM

beforeEach(() => {
  dom = new JSDOM('<dialog id="journal"></dialog><div id="staminaWheel"></div><canvas width="1920" height="1080"></canvas>', {
    url: 'https://islands.test',
  })
  Object.defineProperty(dom.window, 'innerWidth', { value: 1920, configurable: true })
  Object.defineProperty(dom.window, 'innerHeight', { value: 1080, configurable: true })
  vi.stubGlobal('window', dom.window)
  vi.stubGlobal('innerWidth', 1920)
  vi.stubGlobal('innerHeight', 1080)
  vi.stubGlobal('document', dom.window.document)
  vi.stubGlobal('localStorage', dom.window.localStorage)
})

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  dom.window.close()
})

describe('第五轮正式金标零刺收官不变量 (Round 5 Master Gold Suite)', () => {
  it('P1-06: classifyCourseVersion 覆盖 30 组异常/未来赛道版本原样只读保护与 31 组旧版本迁移', () => {
    const jsonAbnormalVersions: unknown[] = [
      COURSE_VERSION + 1, COURSE_VERSION + 99, 0, -1, -30, 1.5, 29.9,
      String(COURSE_VERSION), String(COURSE_VERSION + 1), '29', '', 'v30', 'latest',
      true, false, {}, [], [30], { v: 30 },
    ]
    const inMemoryOnlyVersions: unknown[] = [NaN, Infinity, -Infinity]
    const nonObjectSlots: unknown[] = [null, undefined, 30, '30', true, false, [], [1, 2]]
    expect(jsonAbnormalVersions.length + inMemoryOnlyVersions.length + nonObjectSlots.length).toBe(30)

    for (const bad of nonObjectSlots) {
      expect(classifyCourseVersion(bad)).toBe('future_or_unknown')
    }
    for (const v of inMemoryOnlyVersions) {
      expect(classifyCourseVersion({ courseVersion: v })).toBe('future_or_unknown')
    }
    for (const courseVersion of jsonAbnormalVersions) {
      expect(classifyCourseVersion({ courseVersion })).toBe('future_or_unknown')
      const raw = JSON.stringify({
        runId: 'future-course-slot',
        revision: 9,
        mapVersion: 30,
        courseVersion,
        bestFlight: 18.25,
        bestRegatta: 19.5,
        bestSkyglide: 20.75,
        bestRally: 21,
      })
      localStorage.setItem(saveKey, raw)
      const exp = new Expedition(new PlayerPhysics())
      expect(exp.bestFlight).toBe(18.25)
      expect(exp.bestRegatta).toBe(19.5)
      expect(exp.bestSkyglide).toBe(20.75)
      expect(exp.bestRally).toBe(21)
      exp.save()
      exp.newJourney()
      expect(localStorage.getItem(saveKey)).toBe(raw)
    }

    const legacyVersions: unknown[] = [undefined, null, ...Array.from({ length: 29 }, (_, i) => i + 1)]
    expect(legacyVersions).toHaveLength(31)
    for (const courseVersion of legacyVersions) {
      const payload: Record<string, unknown> = {
        runId: 'legacy-course-slot',
        revision: 5,
        mapVersion: 30,
        bestFlight: 14.2,
        bestRegatta: 16.4,
        bestSkyglide: 21.8,
        bestRally: 19,
      }
      if (courseVersion !== undefined) payload.courseVersion = courseVersion
      expect(classifyCourseVersion(payload)).toBe('supported-legacy')
      localStorage.setItem(saveKey, JSON.stringify(payload))
      const migrated = new Expedition(new PlayerPhysics())
      expect(migrated.bestFlight).toBe(0)
      expect(migrated.bestRegatta).toBe(0)
      expect(migrated.bestSkyglide).toBe(0)
      expect(migrated.bestRally).toBe(19)
    }
    expect(classifyCourseVersion({ courseVersion: COURSE_VERSION })).toBe('current')
  })

  it('P1-05 (A07): 全部 6 座浮庭星泉「穿环→空中调头落回原庭→步行重入同一星泉」均重置本段过环并保留侧漏回身指引', () => {
    expect(starSprings).toHaveLength(6)
    for (let idx = 0; idx < starSprings.length; idx++) {
      localStorage.clear()
      const spring = starSprings[idx]
      const originGarden = SKY_ISLANDS_V3[idx]
      const p = new PlayerPhysics()
      const exp = new Expedition(p)
      exp.meet('松伯')
      exp.meet('茶婶')
      exp.onboarding = 'free_roam'
      p.capacity = 12
      p.fluff = 12

      // 1) Stand on origin sky-garden deck and walk into its starSpring to launch
      Object.assign(p, {
        x: spring.x, y: originGarden.deckY, z: spring.z,
        prevX: spring.x, prevY: originGarden.deckY, prevZ: spring.z,
        mode: 'walk' as const, grounded: .2, vx: 0, vy: 0, vz: 0,
      })
      for (let i = 0; i < 18; i++) p.step(STEP, { ...idle(), jump: i > 4 })
      expect(p.mode === 'air' || p.mode === 'glide').toBe(true)
      expect(exp.resolveGuidingTarget().x).toBeCloseTo(spring.ring.x, 2)

      // 2) Fly straight through the outgoing resonance ring so passedRings records it
      const nx = Math.sin(spring.ring.yaw), nz = -Math.cos(spring.ring.yaw)
      Object.assign(p, {
        x: spring.ring.x - nx * 2.2, y: spring.ring.y, z: spring.ring.z - nz * 2.2,
        prevX: spring.ring.x - nx * 2.2, prevY: spring.ring.y, prevZ: spring.ring.z - nz * 2.2,
        yaw: spring.ring.yaw, mode: 'glide' as const, vx: nx * 18, vy: 0, vz: nz * 18,
      })
      for (let i = 0; i < 20; i++) p.step(STEP, { ...idle(), jump: true })
      expect(p.passedRings.has(spring.ring.id), `${spring.id} initial ring pass`).toBe(true)

      // 3) U-turn back and land on a clear deck spot of the SAME origin sky-garden (away from the vortex)
      const dirX = originGarden.x - spring.x, dirZ = originGarden.z - spring.z
      const dirLen = Math.hypot(dirX, dirZ) || 1
      let deckRestX = originGarden.x, deckRestZ = originGarden.z, deckFloor = originGarden.deckY
      for (const distFromSpring of [6.5, 8.5, 10.5, 12.5]) {
        const tx = spring.x + (dirX / dirLen) * distFromSpring
        const tz = spring.z + (dirZ / dirLen) * distFromSpring
        const fy = walkingSurface(tx, tz, originGarden.deckY + .4)
        if (Math.abs(fy - originGarden.deckY) < 1.2) {
          deckRestX = tx; deckRestZ = tz; deckFloor = fy; break
        }
      }
      Object.assign(p, {
        x: deckRestX, y: deckFloor + .35, z: deckRestZ,
        prevX: deckRestX, prevY: deckFloor + .35, prevZ: deckRestZ,
        vx: 0, vy: -3.2, vz: 0, mode: 'air' as const, draft: '',
        resonanceBoostTimer: 0, resonanceLift: 0, resonanceCoast: false,
      })
      for (let i = 0; i < 60; i++) p.step(STEP, idle())
      expect(p.mode).toBe('walk')
      expect(p.passedRings.has(spring.ring.id), `${spring.id} cleared on landing back`).toBe(false)
      expect(exp.resolveGuidingTarget().x).toBeCloseTo(spring.x, 2)

      // 4) Walk/step back into the SAME starSpring to re-launch: guiding wind MUST target spring.ring again!
      Object.assign(p, { x: spring.x, y: walkingSurface(spring.x, spring.z, originGarden.deckY), z: spring.z })
      for (let i = 0; i < 18; i++) p.step(STEP, { ...idle(), jump: i > 4 })
      expect(p.passedRings.has(spring.ring.id)).toBe(false)
      const relaunchTarget = exp.resolveGuidingTarget()
      expect(relaunchTarget.x, `${spring.id} relaunch points to ring`).toBeCloseTo(spring.ring.x, 2)
      expect(relaunchTarget.z, `${spring.id} relaunch points to ring`).toBeCloseTo(spring.ring.z, 2)

      // 5) Lateral miss 25m past the ring plane without passing through -> triggers 回身 recovery toward the missed ring
      const rx = -nz, rz = nx
      Object.assign(p, {
        x: spring.ring.x + nx * 14 + rx * 25,
        y: spring.ring.y - 2,
        z: spring.ring.z + nz * 14 + rz * 25,
        mode: 'glide' as const,
      })
      const missedTarget = exp.resolveGuidingTarget()
      expect(missedTarget.x).toBeCloseTo(spring.ring.x, 2)
      expect(missedTarget.label).toContain('回身')
    }
  })

  it('P2-21 (A09): 第五庭悬钟梁 fruit-23 (+4.5m) 与终庭穹顶 fruit-24 (+7.2m) 拾取及存读档均识别所属云庭，绝不退回冬洲雪道', () => {
    for (const [fruitId, gardenId] of [['fruit-23', 'sky-5'], ['fruit-24', 'sky-7']] as const) {
      localStorage.clear()
      const site = finds.find(f => f.id === fruitId)!
      const p = new PlayerPhysics()
      const exp = new Expedition(p)
      exp.meet('松伯')
      exp.meet('茶婶')
      exp.onboarding = 'free_roam'

      const perchY = walkingSurface(site.x, site.z, site.y - .4)
      Object.assign(p, {
        x: site.x, y: perchY, z: site.z,
        prevX: site.x, prevY: perchY, prevZ: site.z,
        mode: 'walk' as const, grounded: .25, vx: 0, vy: 0, vz: 0,
      })
      p.lastSafePosition = { x: site.x, y: perchY, z: site.z }
      expect(exp.collect()).toBe(fruitId)
      expect(exp.visitedGardens.has(gardenId)).toBe(true)
      expect(exp.resolveGuidingTarget().label).not.toContain('藏王雪道')
      exp.save()

      const reloaded = new Expedition(new PlayerPhysics())
      expect(reloaded.visitedGardens.has(gardenId)).toBe(true)
      expect(reloaded.player.y).toBeGreaterThan(395)
      expect(Math.hypot(reloaded.player.x - site.x, reloaded.player.z - site.z)).toBeLessThan(2.6)
      expect(reloaded.resolveGuidingTarget().label).not.toContain('藏王雪道')
    }
  })

  it('P2-06 (A08) & P2-24: 春渠断桥半程及贴东岸 (-682.2..-682.005) 攀爬折返落水均绝不提前解锁第 2 幕，且提示胶囊零压角色头肩', () => {
    const guide = new WorldTutorialController(document.body)
    const camera = new PerspectiveCamera(58, 16 / 9, .25, 4600)
    const snap = {
      ...SPAWN_V3, mode: 'walk', speed: 5.2, surfing: false, climbed: false,
      flutePlayed: false, windmillAwake: false, collectedCount: 0, riding: false, glideDistance: 0,
    }
    guide.update({ ...snap, x: -712 }, camera)
    expect(guide.stepIndex).toBe(1)

    // 1) Mid-gap x=-688.55 turnaround & water drop -> false
    guide.update({ ...snap, x: -697, y: 4.5, mode: 'walk' }, camera)
    guide.update({ ...snap, x: -688.55, y: 3.9, mode: 'glide', glideDistance: 8.6 }, camera)
    expect(guide.achievements[1]).toBe(false)
    guide.update({ ...snap, x: -690.2, y: 1.85, mode: 'swim', glideDistance: 0 }, camera)
    expect(guide.achievements[1]).toBe(false)

    // 2) Near-east-bank climb turnaround counterexamples: x=-682.19, -682.035, -682.005 -> drop to swim -> ALL false!
    for (const nearX of [-682.19, -682.035, -682.005]) {
      guide.update({ ...snap, x: -697.2, y: 4.5, mode: 'walk', glideDistance: 0 }, camera)
      guide.update({ ...snap, x: -688.0, y: 3.6, mode: 'glide', glideDistance: 9.2 }, camera)
      guide.update({ ...snap, x: nearX, y: 3.91, mode: 'climb', climbed: true, glideDistance: 0 }, camera)
      expect(guide.achievements[1], `near-bank climb at x=${nearX} must NOT unlock`).toBe(false)
      guide.update({ ...snap, x: nearX - .45, y: 1.85, mode: 'swim', climbed: false, glideDistance: 0 }, camera)
      expect(guide.achievements[1], `drop to swim from x=${nearX} must stay false`).toBe(false)
      expect(new WorldTutorialController(document.body).achievements[1], `reload after x=${nearX} swim`).toBe(false)
    }

    // 3) Swimming across and walking onto east bank without re-gliding from west lip -> false
    guide.update({ ...snap, x: -680.5, y: 4.6, mode: 'walk', glideDistance: 0 }, camera)
    expect(guide.achievements[1]).toBe(false)

    // 4) Genuine west-lip takeoff -> canal glide -> east-bank landing (x >= -682.0, walk) unlocks Beat 2
    guide.update({ ...snap, x: -697.2, y: 4.5, mode: 'walk', glideDistance: 0 }, camera)
    guide.update({ ...snap, x: -689.0, y: 4.2, mode: 'glide', glideDistance: 8.2 }, camera)
    expect(guide.achievements[1]).toBe(false)
    guide.update({ ...snap, x: -681.9, y: 4.4, mode: 'walk', glideDistance: 0 }, camera)
    expect(guide.achievements[1]).toBe(true)
    expect(guide.stepIndex).toBe(2)
  })

  it('P2-18 (A10): 藏王 (-130, 180.851, -1352) 隔山拍秋洲在 28°/40°/58° 三档视角均被拒绝，真实开阔云海机位正常通过', () => {
    for (const fov of [28, 40, 58]) {
      const cam = new PerspectiveCamera(fov, 16 / 9, .28, 7200)
      cam.position.set(-130, 180.851 + 1.15, -1352)
      cam.lookAt(summits.autumn.x, summits.autumn.y + 5, summits.autumn.z)
      cam.updateProjectionMatrix()
      cam.updateMatrixWorld(true)
      const res = inspectViewfinder({
        camera: cam, liveSightings: [], mood: 'day', island: 'winter', area: '藏王树冰坡',
      })
      expect(res.matchedCommissions, `FOV ${fov}° blocked by near ridge`).not.toContain('comm-cloud-sea')
    }

    // Positive open cloud-sea vantage from Sky-7 edge looking south across open cloud sea toward Reef Lighthouse / Main summit
    const openCam = new PerspectiveCamera(52, 16 / 9, .28, 7200)
    openCam.position.set(-22, 461.6, 146)
    openCam.lookAt(summits.main.x, 145, summits.main.z)
    openCam.updateProjectionMatrix()
    openCam.updateMatrixWorld(true)
    const okRes = inspectViewfinder({
      camera: openCam, liveSightings: [], mood: 'day', island: 'main', area: '四时天风圣殿',
    })
    expect(okRes.matchedCommissions).toContain('comm-cloud-sea')
  })

  it('P2-14 (A12): 云海掠浪 34.99m / 1.49s 向下保守取整，绝不提前显示 35 / 35m · 1.5 / 1.5s 或达标勾号', () => {
    const exp = new Expedition(new PlayerPhysics())
    const game = new Skyglide(exp.player)
    Object.assign(game, { passed: 10, skimDistance: 34.99, skimTime: 1.49 })
    const nearHint = activityHint(exp, game)
    expect(nearHint).toBe('贴海掠浪 34 / 35m · 1.4 / 1.5s')
    expect(nearHint).not.toContain('✓')

    Object.assign(game, { skimDistance: 35.0, skimTime: 1.49 })
    expect(activityHint(exp, game)).toBe('贴海掠浪 35 / 35m · 1.4 / 1.5s')

    Object.assign(game, { skimDistance: 35.0, skimTime: 1.5 })
    expect(activityHint(exp, game)).toContain('✓ 贴海掠浪已达标（35 / 35m · 1.5 / 1.5s）')
  })

  it('P1-03 & P2-10 (A05): 墨墨/栗婶移位后新位第 0 帧保持 >=0.72m 且旧位 0 幽灵碰撞，靠近猿吉自动越肩双人构图不改移动朝向', () => {
    const p = new PlayerPhysics()
    const exp = new Expedition(p)
    exp.quests.momoBrave = true
    exp.quests.firstBuds = true
    exp.reconcile()

    for (const [movedSite, oldSite] of [[braveMomo, neighbors.墨墨], [teaRest, travelers.栗婶]] as [Position, Position][]) {
      Object.assign(p, { x: movedSite.x, y: movedSite.y, z: movedSite.z, mode: 'walk' as const, vx: 0, vy: 0, vz: 0 })
      p.step(STEP, idle())
      expect(distance(p, movedSite)).toBeGreaterThanOrEqual(.72)

      const oldFloor = walkingSurface(oldSite.x, oldSite.z, oldSite.y)
      Object.assign(p, { x: oldSite.x, y: oldFloor, z: oldSite.z, mode: 'walk' as const, vx: 0, vy: 0, vz: 0 })
      p.step(STEP, idle())
      expect(distance(p, oldSite)).toBeLessThan(.05)
    }

    // Approaching Sarukichi swings camera toward steaming emerald pool while keeping rig.yaw untouched
    const rig = new CameraRig()
    rig.resize()
    const standAt = { x: travelers.猿吉.x - 1.55, y: travelers.猿吉.y, z: travelers.猿吉.z + .95 }
    const faceMonkeyYaw = Math.atan2(travelers.猿吉.x - standAt.x, -(travelers.猿吉.z - standAt.z))
    Object.assign(p, { ...standAt, prevX: standAt.x, prevY: standAt.y, prevZ: standAt.z, yaw: faceMonkeyYaw, prevYaw: faceMonkeyYaw, mode: 'walk' as const })
    rig.yaw = faceMonkeyYaw
    rig.nearbySpeaker = travelers.猿吉
    for (let i = 0; i < 45; i++) rig.update(p, 1 / 60)

    expect(rig.yaw).toBeCloseTo(faceMonkeyYaw, 5)
    rig.camera.updateMatrixWorld(true)
    const pHead = rig.projectCue({ x: p.x, y: p.y + 1.05, z: p.z })
    const mHead = rig.projectCue({ x: travelers.猿吉.x, y: travelers.猿吉.y + .95, z: travelers.猿吉.z })
    const poolCue = rig.projectCue({ x: -116, y: 152.16, z: -886 })
    expect(pHead.onScreen).toBe(true)
    expect(mHead.onScreen).toBe(true)
    expect(poolCue.onScreen).toBe(true)
    expect(Math.hypot(pHead.nx - mHead.nx, pHead.ny - mHead.ny)).toBeGreaterThan(.14)

    // Pressing KeyE (frameSpeaker + portrait) from the exact same spot frames BOTH actors' eyes well above #conversation (y < 680px on 1080p) AND frames the emerald onsen pool!
    rig.frameSpeaker(p, travelers.猿吉)
    for (let i = 0; i < 60; i++) rig.portrait(1 / 60)
    rig.camera.updateMatrixWorld(true)
    const pEyePortrait = rig.projectCue({ x: p.x, y: p.y + 1.22, z: p.z })
    const mEyePortrait = rig.projectCue({ x: travelers.猿吉.x, y: travelers.猿吉.y + 1.05, z: travelers.猿吉.z })
    const poolPortrait = rig.projectCue({ x: -116, y: 152.16, z: -886 })
    expect(pEyePortrait.onScreen).toBe(true)
    expect(mEyePortrait.onScreen).toBe(true)
    expect(poolPortrait.onScreen).toBe(true)
    const pEyeScreenY = (1 - pEyePortrait.ny) * 540
    const mEyeScreenY = (1 - mEyePortrait.ny) * 540
    expect(pEyeScreenY).toBeLessThan(675)
    expect(mEyeScreenY).toBeLessThan(675)
  })

  it('P1-01 (R6.2): WebGL2 四阶段计时同次轮询完成多组查询完整入队、旧查询不重计、disjoint 跨帧污染丢弃且三项计数恒等', () => {
    const ext = { TIME_ELAPSED_EXT: 0x88BF, GPU_DISJOINT_EXT: 0x8FBB }
    let nextId = 1
    let disjointNow = false
    const readyPosts = new Set<object>()
    const nsByQuery = new Map<object, number>()

    const mockGl = {
      QUERY_RESULT_AVAILABLE: 0x8867,
      QUERY_RESULT: 0x8866,
      isContextLost: () => false,
      getParameter: (pname: number) => (pname === ext.GPU_DISJOINT_EXT ? disjointNow : 0),
      createQuery: () => ({ id: nextId++ } as unknown as WebGLQuery),
      getQueryParameter: (q: WebGLQuery, pname: number) => {
        if (pname === 0x8867) return readyPosts.has(q as unknown as object)
        return nsByQuery.get(q as unknown as object) ?? 0
      },
    }

    const state: GpuTimerState = {
      gpuShadowMs: null, gpuReflectionMs: null, gpuMainMs: null, gpuPostMs: null, gpuMs: null,
      gpuSampleSeq: 100, gpuRawAvailableCount: 100, gpuValidCompletedCount: 100, gpuDiscardedCount: 0,
      gpuCompletedQueue: [], gpuQueries: [],
    }

    // Issue 3 in-flight query slots across 3 frames before any completes
    const slotA = pollAndAcquireGpuQuerySlot(state, mockGl, ext)!
    slotA.pending = true
    const slotB = pollAndAcquireGpuQuerySlot(state, mockGl, ext)!
    slotB.pending = true
    const slotC = pollAndAcquireGpuQuerySlot(state, mockGl, ext)!
    slotC.pending = true

    // Both slotA AND slotB complete in the SAME draw() poll!
    nsByQuery.set(slotA.shadow as unknown as object, 1_200_000)
    nsByQuery.set(slotA.reflect as unknown as object, 400_000)
    nsByQuery.set(slotA.main as unknown as object, 7_100_000)
    nsByQuery.set(slotA.post as unknown as object, 500_000)
    readyPosts.add(slotA.post as unknown as object)

    nsByQuery.set(slotB.shadow as unknown as object, 1_500_000)
    nsByQuery.set(slotB.reflect as unknown as object, 600_000)
    nsByQuery.set(slotB.main as unknown as object, 8_300_000)
    nsByQuery.set(slotB.post as unknown as object, 700_000)
    readyPosts.add(slotB.post as unknown as object)

    pollAndAcquireGpuQuerySlot(state, mockGl, ext)
    expect(state.gpuSampleSeq).toBe(102)
    expect(state.gpuValidCompletedCount).toBe(102)
    expect(state.gpuRawAvailableCount).toBe(102)
    expect(state.gpuDiscardedCount).toBe(0)
    expect(state.gpuCompletedQueue).toHaveLength(2)
    expect(state.gpuCompletedQueue[0]).toEqual({
      seq: 101, shadowMs: 1.2, reflectionMs: 0.4, mainMs: 7.1, postMs: 0.5, totalMs: 9.2,
    })
    expect(state.gpuCompletedQueue[1]).toEqual({
      seq: 102, shadowMs: 1.5, reflectionMs: 0.6, mainMs: 8.3, postMs: 0.7, totalMs: 11.1,
    })

    // Re-polling when no new query finished adds 0 entries
    pollAndAcquireGpuQuerySlot(state, mockGl, ext)
    expect(state.gpuCompletedQueue).toHaveLength(2)
    expect(state.gpuValidCompletedCount).toBe(102)

    // Disjoint fires while slotC is still pending (not yet available), then disjoint bit clears next frame when slotC finishes -> slotC MUST still be discarded!
    disjointNow = true
    pollAndAcquireGpuQuerySlot(state, mockGl, ext)
    disjointNow = false
    nsByQuery.set(slotC.shadow as unknown as object, 1_000_000)
    nsByQuery.set(slotC.reflect as unknown as object, 200_000)
    nsByQuery.set(slotC.main as unknown as object, 6_000_000)
    nsByQuery.set(slotC.post as unknown as object, 400_000)
    readyPosts.add(slotC.post as unknown as object)
    pollAndAcquireGpuQuerySlot(state, mockGl, ext)

    expect(state.gpuRawAvailableCount).toBe(103)
    expect(state.gpuValidCompletedCount).toBe(102)
    expect(state.gpuDiscardedCount).toBe(1)
    expect(state.gpuRawAvailableCount).toBe(state.gpuValidCompletedCount + state.gpuDiscardedCount)
    expect(state.gpuCompletedQueue).toHaveLength(2)

    // Null / boolean / string QUERY_RESULT values MUST NOT coerce via Number(null)->0; they must discard!
    const slotD = pollAndAcquireGpuQuerySlot(state, mockGl, ext)!
    slotD.pending = true
    const rawOverrides = new Map<object, unknown>([
      [slotD.shadow as unknown as object, 1_100_000],
      [slotD.reflect as unknown as object, 300_000],
      [slotD.main as unknown as object, null],
      [slotD.post as unknown as object, 400_000],
    ])
    const mockGlNull = {
      ...mockGl,
      getQueryParameter: (q: WebGLQuery, pname: number) =>
        pname === 0x8867 ? true : rawOverrides.get(q as unknown as object),
    }
    pollAndAcquireGpuQuerySlot(state, mockGlNull, ext)
    expect(state.gpuRawAvailableCount).toBe(104)
    expect(state.gpuValidCompletedCount).toBe(102)
    expect(state.gpuDiscardedCount).toBe(2)
    expect(state.gpuCompletedQueue).toHaveLength(2)

    // buildFramePerfSnapshot preserves missing CPU/GPU fields as undefined instead of coercing to 0 or false
    const sparseSnap = buildFramePerfSnapshot(6.4, { shadowMs: 1.2, reflectionMs: 0, postMs: 0.1 }, 0.5)
    expect(sparseSnap.mainMs).toBeUndefined()
    expect(sparseSnap.gpuTimerSupported).toBeUndefined()
    expect(sparseSnap.gpuSampleSeq).toBeUndefined()
    expect(sparseSnap.reflectionMs).toBe(0)
  })
})
