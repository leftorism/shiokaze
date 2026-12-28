import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { anchor, buildings, distance, docks, easels, flightHill, flowers, homewardRings, islands, navigable, seaArch, seaArchPillars,
  songbo, spawn, steps, sunflowerMeadow, waterfallTiers, winds, type Position } from '../src/world/archipelagoV2'
import { PlayerPhysics, STEP, idle, type Controls } from '../src/player/playerPhysics'
import { PostSkiff } from '../src/player/boatController'
import { CameraRig } from '../src/player/cameraRig'
import { Expedition, braveMomo, neighbors, saveKey } from '../src/game/expedition'
import { talk } from '../src/game/dialogue'
import { Flight, Rally, rings, wrist } from '../src/game/activities'
import { AnglingController, anglingWaterAt, findCastTarget, GYOTAKU_SPECIES, recordGyotaku } from '../src/game/anglingAndGyotaku'
import { activityHint, TravelHud, journalPages, pageContent, paperPoint, travelMap } from '../src/ui/journal'

import { PerspectiveCamera, Scene, Vector3 } from 'three'
import { islanders, residentNames } from '../src/entities/npcs'

let slots: Map<string, string>
beforeEach(() => {
  slots = new Map()
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => slots.get(key) ?? null,
    setItem: (key: string, value: string) => { slots.set(key, value) },
  })
})
afterEach(() => { vi.unstubAllGlobals() })
function tick(p: PlayerPhysics, seconds: number, input: Partial<Controls> = {}) {
  for (let i = 0; i < Math.round(seconds / STEP); i++)
    p.step(STEP, { ...idle(), ...input, pressed: !i && !!input.pressed })
}
const cruise = { forward: 1, jump: true }
function stand(p: PlayerPhysics, site: Position) {
  Object.assign(p, { x: site.x, y: site.y, z: site.z, mode: 'walk', grounded: 0, vx: 0, vy: 0, vz: 0, held: 0, draft: '' })
  tick(p, .18)
}
function steer(p: PlayerPhysics, target: Position) {
  const turn = Math.atan2(target.x - p.x, p.z - target.z) - p.yaw
  const error = Math.atan2(Math.sin(turn), Math.cos(turn))
  return Math.abs(error) < .01 ? 0 : Math.sign(error)
}
function flight(j: Expedition) {
  talk(j, '阿澈')
  const game = new Flight(j.player)
  let notes = 0
  for (let i = 0; i < 4000 && !game.failed && !game.finished; i++)
    game.step(STEP, { ...idle(), right: steer(j.player, game.target) }, j, () => notes++)
  const { x, y, z } = j.player
  expect(game.finished, JSON.stringify({ x, y, z, notes, ring: game.target })).toBe(true)
  expect(notes).toBe(6)
  expect(game.passed).toBe(rings.length)
  for (let i = 0; i < 900 && j.player.mode === 'glide'; i++) game.step(STEP, idle(), j, () => {})
  expect(j.player.mode).toBe('walk')
  expect(Math.abs(j.player.x)).toBeLessThanOrEqual(2)
}
function flyHome(p: PlayerPhysics) {
  stand(p, buildings.tower)
  let length = 0, returning = false
  for (let i = 0; i < 11400; i++) {
    const { x, z } = p
    if (z > 527) returning = true
    const turn = Math.atan2(-x, z - 75) - p.yaw
    const error = Math.atan2(Math.sin(turn), Math.cos(turn))
    const right = returning ? Math.max(-1, Math.min(1, error / (STEP * 1.85))) : 0
    p.step(STEP, { ...idle(), ...cruise, pressed: i === 0, yaw: Math.PI - .05, right })
    length += Math.hypot(p.x - x, p.z - z)
    if (p.mode === 'walk' || p.mode === 'swim') break
  }
  expect(length).toBeGreaterThan(1000)
  expect([p.mode, Math.abs(p.x) < 2, p.z >= docks[0].start && p.z <= docks[0].end],
    JSON.stringify({ length, x: p.x, z: p.z, y: p.y })).toEqual(['walk', true, true])
}

describe('巡航与海峡', () => {
  it.each([
    { start: { ...anchor(0, docks[0].end - 1), yaw: Math.PI }, min: 20, end: 'swim' },
    { start: flightHill, min: 35, end: 'walk' },
  ])('W + 空格持续滑翔至 $end', ({ start, min, end }) => {
    const p = new PlayerPhysics(start)
    const input = { ...cruise, yaw: start.yaw }
    tick(p, .94, { ...input, pressed: true })
    expect(p.mode).toBe('glide')
    expect(p.vy).toBeGreaterThan(-2.13)
    for (let i = 0; i < 600 && p.mode === 'glide'; i++) p.step(STEP, { ...idle(), ...input })
    expect(distance(p, start)).toBeGreaterThan(min)
    expect(p.mode).toBe(end)
    if (end === 'walk') expect(distance(p, sunflowerMeadow)).toBeLessThan(3)
  })
  it('俯冲独立于 W，松翼有惯性，拉升消耗余速', () => {
    const p = new PlayerPhysics({ x: 199, y: 160, z: 120, yaw: Math.PI })
    const input = { ...cruise, yaw: Math.PI }
    tick(p, 4, { ...input, run: true, dive: false })
    expect(p.speed).toBeCloseTo(13.6, 1)
    expect(p.vy).toBeCloseTo(-2.12, 2)
    expect(p.speed / -p.vy).toBeGreaterThan(6.3)
    const v = p.vz
    tick(p, .1)
    expect(p.mode).toBe('air')
    expect(p.vz / v).toBeCloseTo(Math.exp(-.135), 4)
    tick(p, 3.3, { ...input, run: true })
    expect(p.speed).toBeCloseTo(24.5, 0)
    expect(p.vy).toBeLessThan(-10)
    const y = p.y
    tick(p, .65, { ...input, forward: -1 })
    expect(p.y).toBeGreaterThan(y + .8)
    expect(p.speed).toBeLessThan(18)
    tick(p, 1, { ...input, dive: true })
    expect(p.speed).toBeGreaterThan(21)
  })
  it('横风边缘连续，岩壁抓握和翻越有朝向', () => {
    const wind = winds[0], yaw = Math.atan2(wind.to.x - wind.x, wind.z - wind.to.z)
    const speed = (offset: number) => {
      const p = new PlayerPhysics({ x: wind.x + Math.sin(yaw) * 20 + Math.cos(yaw) * offset,
        z: wind.z - Math.cos(yaw) * 20 + Math.sin(yaw) * offset, y: wind.y + 3, yaw }, () => -1)
      Object.assign(p, { mode: 'glide', held: 1, speed: 13.6 })
      p.awake.add(wind.id)
      tick(p, STEP, cruise)
      return Math.hypot(p.vx, p.vz)
    }
    expect(speed(0)).toBeCloseTo(29.6, 1)
    expect(speed(4)).toBeGreaterThan(speed(6))
    expect(Math.abs(speed(3.99) - speed(4.01))).toBeLessThan(.2)
    expect(speed(7)).toBeCloseTo(13.6)
    const p = new PlayerPhysics({ x: 220, y: 2, z: 7 }, x => x > 220.5 ? 4.6 : 2)
    let grabbed = false, mantled = false
    for (let i = 0; i < 160; i++) {
      tick(p, STEP, { forward: 1, yaw: Math.PI / 2 })
      if (p.mode === 'climb') { grabbed = true; expect(p.wallNormal.nx).toBeCloseTo(-1) }
      if (p.mantleRemaining > 0) mantled = true
    }
    expect([grabbed, mantled, p.y]).toEqual([true, true, 4.6])
  })
  it('白石海蚀拱门中央可航，左右礁脚不可航', () => {
    const boat = new PostSkiff()
    Object.assign(boat, { ...seaArch, z: seaArch.z - 16, yaw: Math.PI, underway: true })
    for (let i = 0; i < 326; i++) boat.step(STEP, 1, 0)
    expect(boat.z).toBeGreaterThan(seaArch.z + 16)
    expect(boat.x).toBeCloseTo(seaArch.x)
    for (const leg of seaArchPillars) expect(navigable(leg.x, leg.z, Math.PI)).toBe(false)
  })
  it('从海上直接滑落到 35 米灯台岛，仍可步行', () => {
    const reef = islands.reef
    const p = new PlayerPhysics({ x: reef.x + 7, y: 42, z: reef.z - 39, yaw: Math.PI })
    for (let i = 0; i < 650 && p.mode !== 'walk'; i++) tick(p, STEP, { ...cruise, yaw: Math.PI })
    expect(p.y).toBeCloseTo(35)
    expect(p.mode).toBe('walk')
    const x = p.x
    tick(p, .35, { right: 1 })
    expect(p.x).toBeGreaterThan(x + 1)
  })
  it('开场、巡航、俯冲与对话机位平滑切换', () => {
    const rig = new CameraRig(), p = new PlayerPhysics()
    rig.opening(6)
    expect(rig.camera.far).toBe(2400)
    expect(rig.walkingYaw(p, 1, 0)).toBeCloseTo(spawn.yaw)
    expect(rig.camera.fov).toBe(50)
    p.mode = 'glide'
    p.speed = 13.6
    rig.update(p, 2)
    expect(rig.camera.fov).toBeCloseTo(54, 2)
    p.speed = 24.5
    rig.update(p, .1)
    expect(rig.camera.fov).toBeLessThan(58.5)
    rig.update(p, 2)
    expect(rig.camera.fov).toBeCloseTo(58.5, 2)
    p.boat.underway = true
    p.boat.speed = 14
    rig.update(p, 2)
    expect(rig.camera.fov).toBeCloseTo(58.5, 2)
    p.boat.underway = false
    rig.frameSpeaker(p, songbo)
    rig.portrait(2)
    expect(rig.camera.fov).toBeCloseTo(44, 2)
    for (let index = 0; index < 6; index++) {
      rig.preview('sketch', index)
      rig.update(p, 1)
      expect(rig.camera.position.y).toBeGreaterThan(easels[index].y)
    }
  })
})

describe('邮包、邻里与主风铃', () => {
  it('初遇只有松伯，未获赠的工具完全静默，手账没有偷跑的线索', () => {
    const p = new PlayerPhysics(), j = new Expedition(p)
    expect(distance(p, songbo)).toBeCloseTo(4.8)
    expect(distance(p, p.boat)).toBeGreaterThan(24)
    expect(p.yaw).toBe(spawn.yaw)
    expect(j.nearbyEvent()?.label).toBe('与松伯交谈')
    expect(journalPages(j)).toEqual(['map', 'letters'])
    expect(pageContent('gyotaku', j)).toBe('')
    expect(pageContent('letters', j) + pageContent('map', j)).not.toMatch(/波波|墨墨|云婆婆|小浪|笛|钓竿|鱼拓|草帽|竹溪/)
    expect(Object.values(j.tools).some(Boolean)).toBe(false)
    stand(p, flowers[1])
    tick(p, STEP, { flute: true, interact: true })
    expect(p.awake.size).toBe(0)
    expect(p.song).toBe(0)
    stand(p, anchor(1.1, docks[0].berth.z))
    expect(j.nearbyEvent()?.label).toContain('先去青瓦邮便舍')
    tick(p, STEP, { interact: true })
    expect(p.riding).toBe(false)
    const emit = vi.fn(), rod = new AnglingController({ onEvent: emit })
    p.yaw = Math.PI / 2
    expect(rod.handleKey('KeyF', p)).toBe(false)
    expect(emit).not.toHaveBeenCalled()
    expect(findCastTarget(p)).toBeNull()
    talk(j, '松伯')
    expect(j.tools.sailboat).toBe(true)
    j.nearbyEvent()?.start?.()
    expect(p.riding).toBe(true)
    expect(j.onboarding).toBe('free_roam')
    expect(j.tools.reedFlute).toBe(false)
    expect(pageContent('letters', j)).not.toMatch(/波波|阿澈|璃音|墨墨/)
  })
  it('八位岛民使用预载角色，墨墨走到栏杆后对话和模型在同一处', () => {
    const j = new Expedition(new PlayerPhysics()), stage = new Scene()
    const append = vi.fn()
    vi.stubGlobal('document', { createElement: () => ({ style: {} }), getElementById: () => ({ append }) })
    const residents = islanders(stage, j), camera = new PerspectiveCamera()
    expect(residentNames).toHaveLength(8)
    expect(append).toHaveBeenCalledTimes(8)
    talk(j, '墨墨')
    for (const site of easels.slice(0, 3)) j.postcards.add(site.name)
    talk(j, '墨墨', 'show')
    stand(j.player, braveMomo)
    residents(j.player, 1, camera, new Vector3(braveMomo.x, braveMomo.y, braveMomo.z), false)
    expect(stage.children.some(root => distance(root.position, braveMomo) < .05)).toBe(true)
    expect(j.nearbyEvent()?.label).toBe('与墨墨交谈')
  })
  it('不做任何支线也能挂铃，先爬到高处可以跳过教学', () => {
    const p = new PlayerPhysics(), j = new Expedition(p)
    talk(j, '松伯')
    stand(p, buildings.tower)
    j.collect()
    expect(j.onboarding).toBe('free_roam')
    expect(j.nearbyEvent()?.label).toBe('挂上夏祭主风铃')
    j.nearbyEvent()?.start?.()
    expect(j.worldStory.summitChimeHung).toBe(true)
    expect(j.ensembleVoices).toBe(1)
    expect(j.rewards.size).toBe(0)
  })
  it('红旗试飞、石垣、六处改变、九格风绒、云顶共鸣与跨海返航', () => {
    const p = new PlayerPhysics(), j = new Expedition(p)
    expect(j.onboarding).toBe('meet_songbo')
    expect(j.player.capacity).toBe(1)
    j.hooks.talk = who => { talk(j, who) }
    j.nearbyEvent()?.start?.()
    expect(j.hasMainChime && j.tools.sailboat).toBe(true)
    expect(j.onboarding).toBe('first_glide')
    stand(p, flightHill)
    expect(j.tutorialHint).toContain('长按空格')
    tick(p, .9, { ...cruise, pressed: true, yaw: flightHill.yaw })
    j.collect()
    expect(j.onboarding).toBe('first_climb')
    stand(p, steps[0])
    expect(j.tutorialHint).toContain('石垣')
    let gripping = false, crest = false
    for (let i = 0; i < 198; i++) {
      tick(p, STEP, { forward: 1 })
      gripping ||= p.mode === 'climb'
      crest ||= p.mantleRemaining > 0
      j.collect()
    }
    expect([gripping, crest]).toEqual([true, true])
    expect(j.onboarding).toBe('free_roam')
    expect(j.rewards.has('fruit-1')).toBe(true)
    stand(p, buildings.cave)
    expect(j.collect()).toBe('fruit-8')

    talk(j, '小浪')
    expect(j.tools.hagoita).toBe(true)
    j.rally(10)
    expect(j.rewards.has('hat')).toBe(false)
    j.rally(18)
    expect(j.wearingHat && j.worldStory.rallyBanner).toBe(true)
    talk(j, '波波')
    expect(journalPages(j)).toEqual(['map', 'letters', 'gyotaku'])
    for (const id of ['aji', 'yamame', 'tai', 'koi', 'koi']) {
      const species = GYOTAKU_SPECIES.find(s => s.id === id)!
      recordGyotaku(j.gyotaku, species, species.minCm)
    }
    expect(j.recordFishing()).toBe(false)
    recordGyotaku(j.gyotaku, GYOTAKU_SPECIES.find(s => s.id === 'ayu')!, 21)
    expect(j.recordFishing()).toBe(true)
    expect(j.recordFishing()).toBe(false)
    expect(pageContent('gyotaku', j)).toContain('落樱花瓣鲤')

    stand(p, neighbors.茶婶)
    talk(j, '茶婶')
    expect(distance(p, flowers[1])).toBeCloseTo(5)
    expect(p.playFlute()).toBe(1)
    tick(p, .8, { forward: 1, yaw: Math.PI / 2 })
    expect(p.y).toBeGreaterThan(38)
    stand(p, neighbors.云婆婆)
    j.collect()
    expect(pageContent('map', j)).toContain('樱见汤岛')
    talk(j, '云婆婆')
    expect(j.worldStory.yunParasol).toBe(true)
    talk(j, '墨墨', 'show')
    expect(j.worldStory.momoBrave).toBe(false)
    for (const site of easels.slice(0, 3)) j.postcards.add(site.name)
    talk(j, '墨墨', 'show')
    expect(j.siteFor('墨墨')).toEqual(braveMomo)
    talk(j, '璃音')
    expect(j.ringAutumnBell()).toBe(false)
    stand(p, buildings.shrine)
    j.nearbyEvent()?.start?.()
    expect(j.worldStory.liyinChimes).toBe(true)
    flight(j)
    expect(p.flowerLift(flowers[2])).toBeGreaterThan(flowers[2].lift)
    expect(j.ensembleVoices).toBe(7)
    expect(p.capacity).toBe(9)
    expect(j.rewards.size).toBe(9)
    stand(p, buildings.tower)
    expect(j.perform()).toBe(true)
    flyHome(p)
    stand(p, songbo)
    expect(talk(j, '松伯').text).toContain('璃音')
    expect(j.wish).not.toContain('回汐见港')
    expect(pageContent('letters', j)).toContain('铅笔速写')
  })
  it('已进入接球时段且站在落点附近，距离飞球正好 3 米也不能击中', () => {
    const j = new Expedition(new PlayerPhysics()), p = j.player
    talk(j, '小浪')
    const game = new Rally(p), cue = vi.fn()
    game.step(.8 + 1.44 * .84, idle(), j, cue)
    expect(game.window).toBe(true)
    p.x = game.ball.x + 3
    p.z = game.ball.z
    expect(distance(game.ball, p)).toBeCloseTo(3, 6)
    expect(distance(game.target, p)).toBeLessThan(2.35)
    expect(game.canHit(p)).toBe(false)
    cue.mockClear()
    game.step(.205, { ...idle(), pressed: true }, j, cue)
    expect(game.count).toBe(0)
    expect(game.incoming).toBe(true)
    expect(cue).not.toHaveBeenCalled()
  })
  it('真实扫拍只在接触时得分和发声，支持提前 0.20 秒输入', () => {
    const j = new Expedition(new PlayerPhysics())
    talk(j, '小浪')
    const game = new Rally(j.player), hit = vi.fn()
    function step(press = false) { game.step(STEP, { ...idle(), pressed: press }, j, hit) }
    for (let i = 0; i < 400 && game.phase < .58; i++) step()
    expect(distance(j.player, game.ball)).toBeGreaterThan(3)
    hit.mockClear()
    step(true)
    expect([game.canHit(j.player), game.count, hit.mock.calls.length]).toEqual([false, 0, 0])
    for (let i = 0; i < 70 && game.phase < .78; i++) step()
    expect(game.count).toBe(0)
    expect(game.canHit(j.player)).toBe(true)
    expect(activityHint(j, game)).toBe('现在按空格挥拍！')
    step(true)
    expect(hit).not.toHaveBeenCalled()
    let age = 0
    while (age < .2 && !game.count) { step(); age += STEP }
    expect(age).toBeGreaterThan(0)
    expect(age).toBeLessThanOrEqual(.20)
    expect(game.count).toBe(1)
    expect(game.incoming).toBe(false)
    expect(hit).toHaveBeenCalledOnce()
    const hand = wrist(j.player)
    expect(Math.hypot(distance(hand, game.ball), game.ball.y - hand.y)).toBeLessThanOrEqual(1.38)
  })
  it('移动到落点，连续十八次真实反弹才拿到帽子和优胜旗', () => {
    const j = new Expedition(new PlayerPhysics()), p = j.player
    talk(j, '小浪')
    const game = new Rally(p)
    let swung = false, strikes = 0, high = 0
    const axis = (offset: number) => Math.min(1, Math.max(-1, offset / (STEP * 7.2)))
    for (let i = 0; i < 6400 && game.count < 18; i++) {
      const input = idle()
      if (game.incoming) {
        input.forward = axis(p.x - game.target.x + .18)
        input.right = axis(p.z - game.target.z + .28 - .11 * (game.dog.z - game.target.z))
        if (!swung && game.phase > .875) { input.pressed = swung = true; strikes++ }
      } else swung = false
      game.step(STEP, input, j, () => {})
      high = Math.max(game.count, high)
      if (game.count === 10) {
        expect(j.rewards.has('fruit-2')).toBe(true)
        expect(j.wearingHat).toBe(false)
      }
      if (high > game.count) break
    }
    expect([game.count, strikes, j.wearingHat, j.worldStory.rallyBanner]).toEqual([18, 18, true, true])
  })
  it('水域遵循新海岸线，提竿后回水前不提示放流', () => {
    for (const { pool } of waterfallTiers) expect(anglingWaterAt(pool)?.y).toBe(pool.y)
    expect(anglingWaterAt(seaArch, true)?.area).toBe('arch')
    expect(anglingWaterAt(seaArchPillars[0], true)).toBeNull()
    expect(anglingWaterAt({ x: -320, z: 100 })).toBeNull() // solid pier
    expect(anglingWaterAt({ x: -315, z: 90 })?.area).toBe('spring')
    expect(anglingWaterAt({ x: 330, z: 110 })?.area).toBe('autumn')
    expect(anglingWaterAt({ x: -210, z: 380 }, true)?.area).toBe('strait')
    const p = new PlayerPhysics(anchor(1, 82)), j = new Expedition(p)
    talk(j, '波波')
    p.yaw = Math.PI / 2
    const events: string[] = []
    const rod = new AnglingController({ random: () => 0, onEvent: e => events.push(e.type) })
    expect(rod.handleKey('KeyF', p)).toBe(true)
    expect(rod.castState?.target.area).toBe('harbor')
    rod.step(rod.castState!.biteAt)
    rod.reel()
    expect(rod.phase).toBe('lifting')
    expect(activityHint(j, undefined, rod.phase)).not.toContain('放流')
    rod.step(.55)
    expect(rod.phase).toBe('catch')
    rod.step(.8)
    expect(rod.phase).toBe('returning')
    expect(activityHint(j, undefined, rod.phase)).not.toContain('放流')
    expect(events).not.toContain('release')
    rod.step(.5)
    expect(events.at(-1)).toBe('release')
  })
})

describe('旅途现场和存档隔离', () => {
  it('只读继承旧档的声音、画风、鱼拓，新开旅程也从不改旧档', () => {
    const old = JSON.stringify({ style: 2, mood: 'night', muted: true, volume: .24, met: ['松伯'], rewards: ['fruit-1', 'hat'],
      gyotaku: { koi: { maxCm: 38, count: 2 } }, introSeen: true })
    slots.set('shiokaze.journey.1', old)
    const j = new Expedition(new PlayerPhysics())
    expect([j.style, j.volume, j.muted, j.mood]).toEqual([2, .24, true, 'day'])
    expect(j.gyotaku.koi).toEqual({ maxCm: 38, count: 2 })
    expect([j.met.size, j.rewards.size, j.introSeen, j.tools.sailboat]).toEqual([0, 0, false, false])
    expect(saveKey).toBe('shiokaze.journey.2')
    expect(slots.has(saveKey)).toBe(true)
    j.newJourney()
    expect(slots.get('shiokaze.journey.1')).toBe(old)
    expect(new Expedition(new PlayerPhysics()).gyotaku).toEqual({})
  })
  it('半空存档恢复上次稳立的陆地，读回故事、工具、写生与心境', () => {
    const p = new PlayerPhysics(), j = new Expedition(p)
    talk(j, '松伯')
    talk(j, '阿澈')
    talk(j, '小浪')
    j.rally(18)
    j.postcards.add(easels[0].name)
    j.mood = 'sunset'
    stand(p, neighbors.茶婶)
    j.collect()
    tick(p, .62, { ...cruise, pressed: true })
    expect(p.mode).toBe('glide')
    expect(j.save()).toBe(true)
    const second = new Expedition(new PlayerPhysics())
    expect(second.lastSafePosition).toEqual(neighbors.茶婶)
    expect(second.player).toMatchObject({ ...neighbors.茶婶, mode: 'walk', capacity: 2 })
    expect(second.player.tools).toEqual(j.tools)
    expect(second.tools.reedFlute).toBe(true)
    expect(second.quests).toEqual(j.quests)
    expect(second.onboarding).toBe('free_roam')
    expect(second.postcards).toEqual(j.postcards)
    expect(second.mood).toBe('sunset')
    expect(second.returnToPort()).toMatchObject(spawn)
    expect(second.player.tools.sailboat).toBe(true)
    expect(j.save()).toBe(false)
    expect(j.stale).toBe(true)
    expect(new Expedition(new PlayerPhysics()).player).toMatchObject(spawn)
  })
  it('损坏或写入失败时保留原档', () => {
    slots.set(saveKey, '{bad')
    const j = new Expedition(new PlayerPhysics())
    expect(j.corrupt).toBe(true)
    expect(j.save()).toBe(false)
    expect(slots.get(saveKey)).toBe('{bad')
    j.newJourney()
    const raw = slots.get(saveKey)
    vi.stubGlobal('localStorage', { getItem: () => raw, setItem: () => { throw Error('quota') } })
    expect(j.save()).toBe(false)
    expect(slots.get(saveKey)).toBe(raw)
    expect(j.revision).toBe(1)
  })
  it('地区牌、心愿和风绒各自按驻留时间淡出，起跳与拾取立即唤回', () => {
    const p = new PlayerPhysics(), j = new Expedition(p), hud = new TravelHud()
    expect(hud.update(j, 0).hideMeter).toBe(false)
    expect(hud.update(j, 3)).toMatchObject({ compact: false, hideMeter: true })
    expect(hud.update(j, 4.5).compact).toBe(true)
    tick(p, .1, { jump: true, pressed: true })
    expect(hud.update(j, 5).hideMeter).toBe(false)
    stand(p, buildings.cave)
    expect(hud.update(j, 5.2).compact).toBe(false)
    expect(hud.update(j, 10).hideMeter).toBe(true)
    j.collect()
    expect(hud.update(j, 10.1).hideMeter).toBe(false)
  })
})

describe('跨系统回归 · 缺字段与离港', () => {
  it.each(['茶婶', '阿澈'])('只剩相识名单时补发工具，%s 的笛子也能使用', name => {
    slots.set(saveKey, JSON.stringify({ met: ['松伯', '波波', '小浪', name] }))
    const j = new Expedition(new PlayerPhysics())
    expect(j.hasMainChime).toBe(true)
    expect(Object.values(j.player.tools)).toEqual([true, true, true, true])
    expect(j.onboarding).toBe('first_glide')
    expect(j.reconcile()).toBe(false)
    j.tools.sailboat = j.hasMainChime = false
    expect(j.meet('松伯')).toBe(false)
    expect(j.tools.sailboat && j.hasMainChime).toBe(true)
    j.tools.hagoita = false
    j.meet('小浪')
    new Rally(j.player)
    expect(distance(j.player, buildings.court)).toBeCloseTo(3.3)
    expect(new Expedition(new PlayerPhysics()).tools).toEqual(j.tools)
  })
  it('仅有挂铃标记也能重奏、开船并恢复自由探索', () => {
    slots.set(saveKey, JSON.stringify({ quests: { summitChimeHung: true } }))
    const j = new Expedition(new PlayerPhysics(buildings.tower))
    expect(j.onboarding).toBe('free_roam')
    expect(j.tools.sailboat).toBe(true)
    expect(j.perform()).toBe(true)
    expect(j.reconcile()).toBe(false)
  })
  it('另一页抢先写入时连确认重置也不覆盖，不清空旧页内存', () => {
    const a = new Expedition(new PlayerPhysics())
    a.meet('松伯')
    const b = new Expedition(new PlayerPhysics()), id = a.runId, p = a.player
    b.meet('波波')
    const raw = slots.get(saveKey)
    expect(a.newJourney()).toBe(p)
    expect(a.runId).toBe(id)
    expect(a.met.has('松伯')).toBe(true)
    expect(a.stale).toBe(true)
    expect(a.saveWarning).toContain('刷新')
    expect(slots.get(saveKey)).toBe(raw)
  })
  it('半途写盘也会复核版本，静止时重复 flush 不增加修订号', () => {
    const j = new Expedition(new PlayerPhysics())
    j.meet('松伯')
    const revision = j.revision
    j.flush()
    expect(j.revision).toBe(revision)
    const raw = slots.get(saveKey)!
    const current = JSON.stringify({ met: ['波波'] })
    const setItem = vi.fn()
    vi.stubGlobal('localStorage', { getItem: vi.fn().mockReturnValueOnce(raw).mockReturnValue(current), setItem })
    const original = j.player
    expect(j.newJourney()).toBe(original)
    expect(j.met.has('松伯')).toBe(true)
    expect(j.stale).toBe(true)
    expect(setItem).not.toHaveBeenCalled()
  })
  it('四岛均标名，远海四角与定位箭头有完整留白', () => {
    const j = new Expedition(new PlayerPhysics())
    const svg = travelMap(j)
    for (const site of Object.values(islands)) expect(svg).toContain(site.name)
    expect(svg.match(/opacity=".65"/g)).toHaveLength(3)
    for (const x of [-550, 550]) for (const z of [-550, -540, 325, 540, 550]) {
      const [u, v] = paperPoint({ x, z })
      expect(Math.min(u, 760 - u, v, 420 - v)).toBeGreaterThan(14)
    }
  })
  it('试飞需要主动压翼，开始时停笛，松手无法自动过六环', () => {
    const j = new Expedition(new PlayerPhysics())
    j.meet('阿澈')
    j.player.playFlute()
    const g = new Flight(j.player)
    expect(j.player.song).toBe(0)
    for (let i = 0; i < 3600 && !g.failed && !g.finished; i++) g.step(STEP, idle(), j, () => {})
    expect(g.failed).toBe(true)
    expect(g.passed).toBeLessThan(6)
    flight(j)
  })
  it('按五枚金环转向巡航一千米，拱顶上方仍有净空，最长距离跨读档保留', () => {
    const p = new PlayerPhysics(buildings.tower), j = new Expedition(p)
    j.meet('松伯')
    j.perform()
    p.yaw = Math.atan2(homewardRings[0].x - p.x, p.z - homewardRings[0].z)
    let ring = 0
    const crossings: number[][] = []
    for (let i = 0; i < 11800 && ring < homewardRings.length; i++) {
      const target = homewardRings[ring]
      p.step(STEP, { ...idle(), ...cruise, pressed: i === 0, yaw: p.yaw, right: p.mode === 'glide' ? steer(p, target) : 0 })
      j.updateOnboarding()
      if (distance(p, target) < 1) { crossings.push([p.y, p.glideDistance]); ring++ }
      if (i > 100 && p.mode !== 'glide') break
    }
    console.info('返航五环高度与里程', crossings)
    expect(ring).toBe(5)
    for (const [i, [y]] of crossings.entries()) expect(Math.abs(y + .8 - homewardRings[i].y)).toBeLessThan(i === 4 ? 5 : 9)
    expect(p.y).toBeGreaterThan(13.2)
    const landing = { ...spawn, z: docks[0].bell.z - 3 }
    for (let i = 0; i < 1200 && p.mode === 'glide'; i++) {
      p.step(STEP, { ...idle(), ...cruise, right: steer(p, landing) })
      j.updateOnboarding()
    }
    console.info('归港着陆', p.mode, p.x, p.y, p.z, j.longestGlide)
    expect(p.mode).toBe('walk')
    expect(distance(p, spawn)).toBeLessThan(36)
    expect(j.longestGlide).toBeGreaterThan(1000)
    j.flush()
    expect(new Expedition(new PlayerPhysics()).longestGlide).toBe(j.longestGlide)
  })
  it('逐帧扫过整段亮圈时间，按键后即使持续移动也只反弹一次', () => {
    const j = new Expedition(new PlayerPhysics()), p = j.player
    j.meet('小浪')
    let lit = 0
    for (let i = 0; i < 83; i++) {
      p.song = 1
      const g = new Rally(p)
      expect(p.song).toBe(0)
      g.step(1.61 + i * STEP, idle(), j, () => {})
      const cue = g.canHit(p)
      const hit = vi.fn()
      g.step(.2, { ...idle(), pressed: true, right: 1 }, j, hit)
      if (cue) lit++
      expect(g.count).toBe(Number(cue))
      expect(hit).toHaveBeenCalledTimes(Number(cue))
    }
    expect(lit).toBeGreaterThan(10)
  })
})
