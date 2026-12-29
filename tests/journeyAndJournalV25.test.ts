import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { JSDOM } from 'jsdom'
import { PerspectiveCamera, Scene, Vector3 } from 'three'
import { activities, Expedition, finds, neighbors, postcardNames, saveKey } from '../src/game/expedition'
import { neighborWish, replies, talk } from '../src/game/dialogue'
import { Regatta, Skyglide } from '../src/game/activities'
import { findCastTarget, GYOTAKU_SPECIES, recordGyotaku } from '../src/game/anglingAndGyotaku'
import { CAMERA_MODE_LABELS, KEEPSAKE_OUTFITS, LOTUS_BOUNCE_SITES, NATURAL_LAWS, PAINTERLY_STYLES, SOUND_POSTCARDS } from '../src/game/v25Contracts'
import { PHOTO_COMMISSIONS, WILDLIFE_SPECIES, type MoodTag } from '../src/game/v26Contracts'
import { inspectViewfinder, type ViewfinderOptions } from '../src/game/photoRecognition'
import { daylight } from '../src/world/daylightMoods'
import { GamepadPoller } from '../src/input/gamepadAndPointer'
import { CameraRig } from '../src/player/cameraRig'
import { PlayerPhysics, idle, STEP } from '../src/player/playerPhysics'
import { activityHint, journal, journalPages, pageContent, travelMap } from '../src/ui/journal'
import { createPhotoCamera, journeyPhotoCallbacks } from '../src/ui/photoCamera'
import { painting, postcard } from '../src/ui/postcards'
import { model } from '../src/render/models'
import { placeGLBInstancedFlora } from '../src/world/glbSceneUpgrade'
import { StaminaWheel } from '../src/ui/staminaWheel'
import { anchor, bambooCreek, benches, buildings, distance, flightHill, homewardRings, islandAt, islandIds, islands, islandStops,
  meadowClimbAnchor, obstructed, overArch, registerTrunks, safeFooting, seaArch, steps, terrainHeight, trialSigns, walkingSurface, waterSurfaceAt, worldFruitSites, type Position } from '../src/world/archipelagoV2'

let dom: JSDOM
let j: Expedition
const fresh = () => new Expedition(new PlayerPhysics())
const stand = (site: Position): PlayerPhysics =>
  Object.assign(j.player, { ...site, mode: 'walk' as const, grounded: .1, vx: 0, vy: 0, vz: 0 })
const key = (code: string, type = 'keydown') =>
  (document.activeElement ?? document.body).dispatchEvent(new dom.window.KeyboardEvent(type, { code, bubbles: true, cancelable: true }))
const click = (selector: string) => document.querySelector<HTMLButtonElement>(selector)!.click()

beforeEach(() => {
  dom = new JSDOM('<dialog id="journal"></dialog><div id="staminaWheel"></div><canvas width="1280" height="720"></canvas>', { url: 'https://islands.test' })
  vi.stubGlobal('document', dom.window.document)
  vi.stubGlobal('localStorage', dom.window.localStorage)
  j = fresh()
})
afterEach(() => {
  daylight.reset()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  dom.window.close()
})

describe('红旗坡与十五颗灯果', () => {
  it('先走上高于石阶的坡也要试飞，踏进东草甸和西石阶都能看见攀爬提示', () => {
    talk(j, '松伯')
    const p = stand(steps.at(-1)!)
    p.y += 3
    expect(j.updateOnboarding()).toBe('first_glide')
    Object.assign(p, flightHill, { z: flightHill.z + 11, mode: 'glide', glideDistance: 0 })
    expect(j.updateOnboarding()).toBe('first_climb')
    for (const site of [anchor(68, 9), steps[0]]) {
      stand(site)
      expect(j.tutorialHint).toContain('青石垣')
    }
    // Simply walking up to the height of the shelf cannot clear the lesson.
    stand(anchor(68, 9))
    expect(j.updateOnboarding()).toBe('first_climb')
    expect(j.resolveGuidingTarget()).toMatchObject({ x: 35, z: 10, label: '试攀岩台 · 风绒灯果' })
    stand(steps.at(-1)!)
    expect(j.updateOnboarding()).toBe('first_climb')
    expect(j.collect()).toBe('fruit-1')
    expect(fresh().onboarding).toBe('free_roam')
  })
  it('红旗坡实飞后循风爬上北坡，沿岩台连续走到首果，再引向茶婶', () => {
    j.meet('松伯')
    const p = stand(flightHill)
    for (let i = 0; i < Math.round(12 * .08 / STEP); i++) {
      p.step(STEP, { ...idle(), forward: 1, yaw: flightHill.yaw, jump: true, pressed: i === 0 })
      j.collect()
    }
    expect(p.mode).toBe('glide')
    expect(j.onboarding).toBe('first_climb')
    for (let i = 0; i < 4 / STEP && p.mode === 'glide'; i++) {
      p.step(STEP, { ...idle(), forward: 1, yaw: flightHill.yaw, jump: true })
      j.collect()
    }
    expect(p.mode).toBe('walk')
    expect(j.tutorialHint).toContain('青石垣')
    const wall = j.resolveGuidingTarget()
    expect(wall).toMatchObject({ x: 68, z: 8.5, y: meadowClimbAnchor.y })
    const walkTo = (site: Position) => {
      p.step(STEP, { ...idle(), forward: 1, yaw: Math.atan2(site.x - p.x, p.z - site.z) })
      j.collect()
    }
    let climbed = false, mantled = false, unsettledWalkChecked = false
    for (let i = 0; i < 5 / STEP && !(p.z < 9.75 && p.settled && p.mantleRemaining <= 0); i++) {
      walkTo(wall)
      climbed ||= (p.mode as string) === 'climb'
      if (p.mantleRemaining > 0) {
        mantled = true
        expect(j.resolveGuidingTarget()).toMatchObject({ x: 68, z: 8.5 })
      } else if (climbed && p.mode === 'walk' && p.y >= 9.45 && !p.settled) {
        unsettledWalkChecked = true
        expect(j.resolveGuidingTarget()).toMatchObject({ x: 68, z: 8.5 })
      }
    }
    expect([climbed, mantled, unsettledWalkChecked]).toEqual([true, true, true])
    expect(j.onboarding).toBe('first_climb')
    const fruit = j.resolveGuidingTarget()
    expect(fruit).toMatchObject({ x: finds[0].x, y: finds[0].y, z: finds[0].z })
    for (let i = 0; i < 9 / STEP && !j.rewards.has('fruit-1'); i++) walkTo(fruit)
    expect(j.rewards.has('fruit-1')).toBe(true)
    expect(j.onboarding).toBe('free_roam')
    expect(fresh().resolveGuidingTarget()).toMatchObject(neighbors.茶婶)
  })
  it('初攀中途再次呼风，抓墙和翻越时仍指向垣顶，落稳或到西石阶再转向灯果', () => {
    j.meet('松伯')
    j.onboarding = 'first_climb'
    const p = stand(anchor(68, 17))
    const wall = { x: 68, y: meadowClimbAnchor.y, z: 8.5, label: '草甸北坡 · 青石垣顶' }
    expect(j.resolveGuidingTarget()).toEqual(wall)
    for (const [mode, y] of [['climb', 7.8], ['climb', 9.6], ['air', 9.8], ['walk', 9.44]] as const) {
      Object.assign(p, { mode, y, z: 10 })
      j.collect()
      expect(j.resolveGuidingTarget()).toEqual(wall)
      expect(j.wish).toContain('青石垣')
      expect(j.tutorialHint).not.toContain('往西')
    }
    p.y = 9.45
    p.grounded = .05
    expect(p.settled).toBe(false)
    expect(j.resolveGuidingTarget()).toEqual(wall)
    p.grounded = .1
    expect(p.settled).toBe(true)
    expect(j.resolveGuidingTarget()).toMatchObject({ x: 35, z: 10 })
    stand(steps[0])
    expect(j.resolveGuidingTarget()).toMatchObject({ x: 35, z: 10 })
  })
  it('试飞时抓过墙的记录能跨读档保留，沿高处继续攀升或另行登船也不会卡住教学', () => {
    j.meet('松伯')
    Object.assign(j.player, { mode: 'climb', y: 7 })
    expect(j.updateOnboarding()).toBe('first_glide')
    Object.assign(j.player, { mode: 'glide', glideDistance: 5 })
    expect(j.updateOnboarding()).toBe('first_climb')
    j = fresh()
    stand(anchor(67, 17))
    expect(j.resolveGuidingTarget().label).toContain('青石垣顶')
    stand(anchor(68, 0))
    expect(j.updateOnboarding()).toBe('free_roam')
    j.newJourney()
    j.meet('松伯')
    j.onboarding = 'first_climb'
    stand(anchor(67, 17))
    expect(j.resolveGuidingTarget()).toMatchObject({ x: 68, z: 8.5 })
    stand(anchor(68, 0))
    expect(j.updateOnboarding()).toBe('first_climb')
    j.player.y = 24
    expect(j.updateOnboarding()).toBe('free_roam')
  })
  it('异地滑翔看实际里程，24 米以上或登船可跳过', () => {
    j.meet('松伯')
    Object.assign(j.player, { mode: 'glide', glideDistance: 4.49 })
    expect(j.updateOnboarding()).toBe('first_glide')
    j.player.glideDistance = 4.5
    expect(j.updateOnboarding()).toBe('first_climb')
    j.onboarding = 'first_glide'
    Object.assign(j.player, { mode: 'walk', y: 24 })
    expect(j.updateOnboarding()).toBe('free_roam')
    j.onboarding = 'first_glide'
    j.player.boat.underway = true
    j.player.placeOnBoat()
    expect(j.updateOnboarding()).toBe('free_roam')
  })
  it('拱下保留水道，拱顶存档再读仍在 13.21 米，旅图线索与拾取一致', () => {
    const crown = { x: -68, y: 13.21, z: 125 }
    const fruit = finds.find(f => f.id === 'fruit-11')!
    expect(fruit).toEqual({ id: 'fruit-11', ...crown, y: 14.21 })
    expect(walkingSurface(crown.x, crown.z)).toBeLessThanOrEqual(0)
    j.quests.telescope = true
    expect(travelMap(j)).toContain('data-clue="fruit-11"')
    const p = stand(crown)
    for (let i = 0; i < 30; i++) p.step(STEP, idle())
    expect(p.lastSafePosition).toEqual(crown)
    expect(j.collect()).toBe('fruit-11')
    expect(j.save()).toBe(true)
    const restored = fresh()
    expect(restored.player).toMatchObject({ ...crown, mode: 'walk' })
    expect(restored.lastSafePosition).toEqual(crown)
    expect(restored.revision).toBe(j.revision)
    restored.save()
    expect(fresh().player).toMatchObject(crown)
    expect(travelMap(restored)).not.toContain('data-clue="fruit-11"')
  })
  it('实景植被注册后，所有灯果仍然可以落脚拾取', { timeout: 30000 }, () => {
    try {
      placeGLBInstancedFlora(new Scene(), model)
      for (const { x, y, z, id } of finds) {
        expect(obstructed(x, y, z), id).toBe(false)
        expect(safeFooting(x, walkingSurface(x, z, y), z), id).toBe(true)
      }
    } finally { registerTrunks([]) }
  })
  it('九处果实下方均可稳立，分布在五岛，旧三处次序不变，十五果上限十六格', () => {
    expect(finds.map(f => f.id)).toEqual([1, 8, 9, 10, 11, 12, 13, 14, 15].map(i => 'fruit-' + i))
    expect(finds).toBe(worldFruitSites)
    expect(new Set(finds.map(f => islandAt(f.x, f.z)).filter(Boolean))).toEqual(new Set(islandIds))
    finds.forEach((item, i) => {
      const { x, y, z } = item, floor = walkingSurface(x, z, y)
      expect(obstructed(x, y, z), item.id).toBe(false)
      expect(safeFooting(x, floor, z), item.id).toBe(true)
      expect(floor, item.id).toBeGreaterThan(waterSurfaceAt(x, z) ?? 0)
      expect(y - floor, item.id).toBeCloseTo(i === 0 ? .94 : i === 1 ? 1.1 : 1, 2)
      stand({ x, y: floor, z })
      expect(j.collect()).toBe(item.id)
      expect(j.collect()).toBeUndefined()
    })
    j.grant('fruit-2', 'fruit-3', 'fruit-4', 'fruit-5', 'fruit-6', 'fruit-7')
    expect(j.player.capacity).toBe(16)
    expect(fresh().player.capacity).toBe(16)
    expect(pageContent('map', j)).toContain('风绒灯果　15 / 15')
  })
})

describe('寄声、自然法则、随身纪念品和航线', () => {
  it('高空经过不采声，暮色才听得到溪蛙，夜萤还要靠近栖地地面', () => {
    const frogs = SOUND_POSTCARDS.find(s => s.nightPreferred)!
    const creek = SOUND_POSTCARDS.find(s => s.id === 'voice-mill-wheel')!
    for (const mood of ['day', 'dawn'] as const) {
      j.mood = mood
      expect(j.canListenVoice(frogs).hint).toMatch(/晚霞|星夜/)
      expect(j.listenVoice(frogs)).toBeUndefined()
    }
    j.mood = 'night'
    expect(j.listenVoice({ ...creek, y: walkingSurface(creek.x, creek.z) + 80 })).toBeUndefined()
    for (const point of [seaArch, bambooCreek[0], frogs]) {
      j.listenVoice({ ...point, y: walkingSurface(point.x, point.z) + 80 })
      expect(j.discoveredLaws.has('night_fireflies')).toBe(false)
    }
    expect(j.recordedVoices.size).toBe(0)
    const ground = walkingSurface(frogs.x, frogs.z)
    expect(j.listenVoice({ ...frogs, y: ground + 12 })).toBe(frogs)
    expect(j.discoveredLaws.has('night_fireflies')).toBe(false)
    j.listenVoice({ ...frogs, y: ground + 11.99 })
    expect(j.discoveredLaws.has('night_fireflies')).toBe(true)
    expect(j.listenVoice({ ...creek, y: walkingSurface(creek.x, creek.z) + 14 })).toBe(creek)
  })
  it('笛声触发的法则也要验证时段、栖地和高度，清晨的物理提示不会绕过采声限制', () => {
    const p = j.player, creek = bambooCreek[0]
    p.discoveredLaw = 'night_fireflies'
    p.song = 1
    p.songAt = anchor(creek.x, creek.z)
    j.mood = 'dawn'
    j.collect()
    expect(j.discoveredLaws.size).toBe(0)
    j.mood = 'sunset'
    p.songAt.y += 80
    j.collect()
    expect(j.discoveredLaws.size).toBe(0)
    p.songAt = anchor(0, 50)
    j.collect()
    expect(j.discoveredLaws.size).toBe(0)
    p.songAt = anchor(creek.x, creek.z)
    j.collect()
    expect(j.discoveredLaws.has('night_fireflies')).toBe(true)
  })
  it('拱下以海平面为基准听夜萤，清晨和十二米上空都不计入', () => {
    expect(walkingSurface(seaArch.x, seaArch.z)).toBeLessThan(0)
    const p = j.player
    p.song = 1
    p.songAt = { ...seaArch, y: 1.2 }
    j.mood = 'dawn'
    j.collect()
    j.mood = 'sunset'
    p.songAt.y = 12
    j.collect()
    expect(j.discoveredLaws.size).toBe(0)
    p.songAt.y = 0
    j.collect()
    expect(fresh().discoveredLaws.has('night_fireflies')).toBe(true)
  })
  it('夜间凉椅只恢复可用风绒，暖处和晨光先消露再恢复', () => {
    const p = stand(benches[4])
    Object.assign(p, { capacity: 5, dew: 2.1, fluff: 1 })
    j.mood = 'night'
    j.restStep(5, false)
    expect([p.dew, p.fluff]).toEqual([2.1, 3])
    j.restStep(1, true)
    expect(p.fluff).toBe(4)
    expect(p.dew).toBeCloseTo(1.55)
    j.mood = 'sunset'
    j.restStep(1, false)
    expect(p.dew).toBeCloseTo(1.55)
    j.mood = 'dawn'
    j.restStep(4, false)
    expect([p.dew, p.fluff]).toEqual([0, 5])
  })
  it.each([1, -1])('横穿风铃廊方向 %i，逐区只响一次，刚出回廊停步等足 1.55 秒即从身后应答', direction => {
    const ring = j.hooks.corridorChime = vi.fn()
    const p = stand(islandStops.chimes), center = p.x
    const tick = (x: number) => { p.x = center + x * direction; j.collect() }
    for (let i = -60; i <= 36.5; i += .5) { tick(i / 10); j.collect() }
    const order = direction === 1 ? [0, 1, 2, 3, 4] : [4, 3, 2, 1, 0]
    expect(ring.mock.calls).toEqual(order.map(index => [index, false]))
    for (let i = 0; i < 200; i++) j.collect()
    expect(ring).toHaveBeenCalledTimes(5)
    tick(3.75) // Stepping just 0.15m outside the 3.6m corridor edge starts the 1.55s answer!
    for (let i = 1; i < Math.round(1.55 / STEP); i++) j.collect()
    expect(ring).toHaveBeenCalledTimes(5)
    expect(j.quests.galleryHeard).toBe(false)
    j.collect()
    expect(ring).toHaveBeenLastCalledWith(order[4], true)
    expect(fresh().quests.galleryHeard).toBe(true)
    for (let i = 0; i < 300; i++) j.collect()
    expect(ring).toHaveBeenCalledTimes(6)
  })
  it('未接入逐铃音效时沿用离岛音效，静止入场再按 E 只演奏一次，走动仍有回声', () => {
    const island = j.hooks.island = vi.fn()
    const p = stand(islandStops.chimes)
    j.collect()
    j.nearbyEvent()?.start?.()
    j.collect()
    expect(island).toHaveBeenCalledExactlyOnceWith('chimes', expect.stringContaining('五声'), [76, 79, 81, 84, 86])
    island.mockClear()
    p.vx = 5
    for (const x of [289, 291, 292.5, 294, 295.5, 297, 300]) { p.x = x; j.collect() }
    p.vx = 0
    for (let i = 0; i < 186; i++) j.collect()
    expect(island.mock.calls.map(([, , notes]) => notes[0])).toEqual([76, 79, 81, 84, 86, 86])
  })
  it('按真实物理步长跑过五铃后折返，两端的回答各自延迟，不互相覆盖', () => {
    const p = stand(anchor(289.6, islandStops.chimes.z))
    const ring = j.hooks.corridorChime = vi.fn()
    const run = (yaw: number, end: number) => {
      for (let i = 0; i < 3 / STEP && (p.x - end) * Math.sign(yaw) < 0; i++) {
        p.step(STEP, { ...idle(), forward: 1, run: true, yaw })
        j.collect()
      }
    }
    run(Math.PI / 2, 299.5)
    expect(ring.mock.calls).toEqual([0, 1, 2, 3, 4].map(index => [index, false]))
    run(-Math.PI / 2, 288.5)
    for (let i = 0; i < 186; i++) j.collect()
    expect(ring.mock.calls.filter(([, echo]) => echo)).toEqual([[4, true], [0, true]])
    expect(ring.mock.calls.filter(([, echo]) => !echo).slice(5)).toEqual([4, 3, 2, 1, 0].map(index => [index, false]))
  })
  it('回廊侧入、空中经过、漏铃和两铃折返均不触发回音，连续三铃可以', () => {
    const ring = j.hooks.corridorChime = vi.fn()
    const p = stand(islandStops.chimes)
    function pass(...xs: number[]) {
      for (const x of xs) { p.x = x; j.collect() }
      for (let i = 0; i < 200; i++) j.collect()
    }
    p.mode = 'glide'
    pass(294, 295.5, 297, 300)
    p.mode = 'walk'
    p.z += 2.36
    pass(294, 295.5, 297, 300)
    p.z = islandStops.chimes.z
    p.y += 2.51
    pass(294, 295.5, 297, 300)
    expect(ring).not.toHaveBeenCalled()
    p.y = islandStops.chimes.y
    pass(291, 294, 297, 300)
    pass(297, 295.5, 297, 300)
    expect(j.quests.galleryHeard).toBe(false)
    pass(294, 295.5, 297, 300)
    expect(ring.mock.calls.filter(([, echo]) => echo)).toEqual([[4, true]])
  })
  it('按半径收录十二景，重复听不重复写档，第四景系领巾，日落发现夜萤', () => {
    const v = SOUND_POSTCARDS[0]
    expect(j.listenVoice({ x: v.x - v.radius - .1, z: v.z })).toBeUndefined()
    expect(j.listenVoice({ x: v.x - v.radius, z: v.z })).toBe(v)
    const revision = j.revision
    j.listenVoice(v)
    expect(j.revision).toBe(revision)
    for (const [i, spec] of SOUND_POSTCARDS.entries()) {
      if (i === 0) continue
      if (i === 4) j.mood = 'sunset'
      expect(j.listenVoice(spec)).toBe(spec)
      expect(j.outfits.has('scarf')).toBe(i >= 3)
    }
    expect(j.recordedVoices.size).toBe(12)
    expect(j.discoveredLaws.has('night_fireflies')).toBe(true)
    expect(fresh().recordedVoices).toEqual(j.recordedVoices)
  })
  it('拱门夜间呼风与滑翔物理发现三条法则，只在首次盖章', () => {
    j.mood = 'night'
    j.listenVoice(seaArch)
    for (const id of ['cloud_thermal', 'sea_skim'] as const) {
      j.player.discoveredLaw = id
      j.collect()
      expect(j.discoverLaw(id)).toBe(false)
    }
    expect(fresh().discoveredLaws).toEqual(new Set(NATURAL_LAWS.map(l => l.id)))
    for (const law of NATURAL_LAWS) expect(pageContent('letters', j)).toContain(law.masteredText)
  })
  it.each([true, false])('先泡足汤=%s，两种顺序都能拿到小手巾', bathFirst => {
    const bath = () => {
      stand(islandStops.bath)
      j.nearbyEvent()!.start!()
    }
    if (bathFirst) bath()
    talk(j, '猿吉', 'towel')
    if (!bathFirst) bath()
    expect(j.outfits.has('towel')).toBe(true)
    expect(j.toggleOutfit('towel')).toBe(false)
    expect(fresh().outfits.has('towel')).toBe(false)
  })
  it('三十年前的明信片只能拾取、交付一次，松伯的附记和徽章会留下', () => {
    const hook = vi.fn()
    j.hooks.island = hook
    stand(anchor(-89.5, -114.5))
    const event = j.nearbyEvent()!
    expect(event.label).toContain('油布旧明信片')
    event.start!()
    event.start!()
    expect(hook).toHaveBeenCalledExactlyOnceWith('bottle', expect.stringContaining('三十年前'), [72, 76, 79])
    j = fresh()
    expect(talk(j, '松伯').choices.some(c => c.action === 'deliverOldPostcard')).toBe(true)
    expect(talk(j, '松伯', 'deliverOldPostcard').text).toContain('老朋友的笔迹')
    expect(talk(j, '松伯').choices.some(c => c.action === 'deliverOldPostcard')).toBe(false)
    expect(neighborWish(j, '松伯')).toContain('老朋友')
    expect(replies(j).some(r => r.name === '松伯' && r.paper.includes('旧明信片'))).toBe(true)
    expect(fresh().outfits.has('brooch')).toBe(true)
  })
  it('团子的幸运贝也会赠徽章，十八拍得草帽，穿脱不改变风绒', () => {
    j.wearingHat = true
    expect(j.wearingHat).toBe(false)
    expect(j.toggleOutfit('hat')).toBe(false)
    recordGyotaku(j.gyotaku, GYOTAKU_SPECIES[0], 12)
    talk(j, '团子', 'feed')
    j.meet('小浪')
    j.rally(18)
    expect(j.outfits).toEqual(new Set(['brooch', 'hat']))
    j.wearingHat = false
    j.grant('hat')
    expect(j.wearingHat).toBe(false)
    expect(j.toggleOutfit('hat')).toBe(true)
    expect(j.player.capacity).toBe(2)
    expect(j.toggleOutfit('brooch')).toBe(false)
    expect(fresh().outfits).toEqual(new Set(['hat']))
  })
  it('兼容旧帽子，校验偏好、收集、地图钉和新旅程重置', () => {
    localStorage.setItem(saveKey, JSON.stringify({ rewards: ['hat', 'fruit-16'], wearingHat: true,
      cameraMode: 'unknown', musicVolume: -2, ambientVolume: 2, sfxVolume: .4, awake: ['bad'] }))
    j = fresh()
    expect(j.outfits).toEqual(new Set(['hat']))
    expect(j).toMatchObject({ cameraMode: 'comfort', musicVolume: 0, ambientVolume: 1, sfxVolume: .4 })
    expect(j.player.capacity).toBe(1)
    j.cameraMode = 'freelook'
    j.guidingTargetId = 'reef'
    for (const o of KEEPSAKE_OUTFITS) j.grant(o.id)
    for (const site of LOTUS_BOUNCE_SITES) j.player.awake.add(site.id)
    j.postcards = new Set(postcardNames)
    j.listenVoice(SOUND_POSTCARDS[0])
    j.discoverLaw('sea_skim')
    j.save()
    j = fresh()
    expect(j).toMatchObject({ cameraMode: 'freelook', guidingTargetId: 'reef', sfxVolume: .4 })
    expect(j.player.awake).toEqual(new Set(LOTUS_BOUNCE_SITES.map(site => site.id)))
    expect(j.postcards.size).toBe(8)
    expect(j.outfits.size).toBe(4)
    j.newJourney()
    j = fresh()
    expect(j.cameraMode).toBe('freelook')
    expect(j.guidingTargetId).toBeNull()
    for (const set of [j.outfits, j.rewards, j.postcards, j.recordedVoices, j.discoveredLaws, j.player.awake]) expect(set.size).toBe(0)
  })
  it('手动固定五岛或山港优先，自动风向从邮局一路指到返航后最近的旬音', () => {
    const target = () => j.resolveGuidingTarget()
    expect(target().label).toContain('松伯')
    j.meet('松伯')
    expect(target().label).toContain('红旗')
    j.onboarding = 'first_climb'
    stand(anchor(68, 17))
    expect(target().label).toContain('青石垣')
    j.onboarding = 'free_roam'
    expect(target()).toMatchObject(neighbors.茶婶)
    j.meet('茶婶')
    expect(target()).toMatchObject(buildings.tower)
    for (const id of islandIds) {
      j.guidingTargetId = id
      expect(target().label).toBe(islands[id].name)
    }
    j.guidingTargetId = 'harbor'
    expect(target().label).toContain('归港')
    j.guidingTargetId = null
    j.quests.summitChimeHung = true
    expect(target().label).toContain('汐见港')
    stand(neighbors.松伯)
    j.quests.homecoming = true
    expect(target().label).toBe(SOUND_POSTCARDS[0].title)
    j.guidingTargetId = 'summit'
    expect(target().y).toBe(180)
    j.guidingTargetId = null
    j.mood = 'night'
    for (const spec of SOUND_POSTCARDS) j.listenVoice(spec)
    expect(target().label).not.toBe(islands.main.name)
  })
  it('试炼木牌检查资格，保存最短时间，苇笛能唤醒山荷叶', () => {
    const play = j.hooks.play = vi.fn()
    for (const kind of ['regatta', 'skyglide'] as const) {
      stand(activities[kind])
      expect(j.nearbyEvent()?.label ?? '').not.toMatch(/扬帆|掠浪/)
    }
    j.meet('松伯')
    for (const kind of ['regatta', 'skyglide'] as const) {
      stand(trialSigns[kind])
      j.nearbyEvent()!.start!()
      expect(play).toHaveBeenLastCalledWith(kind)
    }
    expect(j.finishRegatta(0) || j.finishSkyglide(NaN)).toBe(false)
    expect(j.finishRegatta(45) && j.finishSkyglide(58)).toBe(true)
    expect(j.finishRegatta(54) || j.finishSkyglide(60)).toBe(false)
    j.finishRegatta(42.25)
    j = fresh()
    expect(j).toMatchObject({ bestRegatta: 42.25, bestSkyglide: 58, quests: { regattaCleared: true, skyglideCleared: true } })
    expect(pageContent('letters', j)).toContain('42.25 秒')
    expect(activityHint(j, new Regatta(new PlayerPhysics()))).toContain('白石拱门')
    expect(activityHint(j, new Skyglide(new PlayerPhysics()))).toContain('S 拉升')
    j.meet('茶婶')
    for (const site of LOTUS_BOUNCE_SITES) {
      stand(anchor(site.x, site.z))
      const event = j.nearbyEvent()
      expect(event?.label, site.id).toContain('山荷叶')
      event!.start!()
      expect(j.player.awake.has(site.id)).toBe(true)
    }
  })
})

describe('和纸手账', () => {
  it('按进度从两页解锁到四页，风向、四件随身物、E 快捷键和试听可交互', () => {
    const book = document.querySelector('dialog')!, play = vi.fn()
    book.showModal = () => { book.open = true }
    book.close = () => { book.open = false }
    expect(journalPages(j)).toEqual(['map', 'letters'])
    j.meet('波波')
    expect(journalPages(j)).toEqual(['map', 'letters', 'gyotaku'])
    j.listenVoice(SOUND_POSTCARDS[0])
    expect(journalPages(j)).toEqual(['map', 'letters', 'gyotaku', 'voices'])
    for (const outfit of KEEPSAKE_OUTFITS) j.grant(outfit.id)
    journal(book, j, { onPlayVoice: play })
    expect(book.querySelectorAll('[data-guide]')).toHaveLength(8)
    click('[data-guide="spring"]')
    expect(fresh().guidingTargetId).toBe('spring')
    click('[data-guide="auto"]')
    expect(j.guidingTargetId).toBeNull()
    for (const o of KEEPSAKE_OUTFITS) click(`[data-outfit="${o.id}"]`)
    expect(j.outfits.size).toBe(0)
    key('KeyE')
    expect(j.wearingHat).toBe(true)
    click('[data-page="voices"]')
    expect(book.querySelectorAll('[data-voice]')).toHaveLength(12)
    expect(book.querySelectorAll('[data-play-voice]')).toHaveLength(1)
    expect(book.textContent).toContain(SOUND_POSTCARDS[0].poem)
    expect(book.textContent).not.toContain(SOUND_POSTCARDS[1].poem)
    click('[data-play-voice]')
    expect(play).toHaveBeenCalledExactlyOnceWith(SOUND_POSTCARDS[0])
    book.close()
    j.mood = 'sunset'
    for (const v of SOUND_POSTCARDS) j.listenVoice(v)
    const album = document.createElement('article')
    album.innerHTML = pageContent('voices', j)
    expect(album.querySelectorAll('[data-play-voice]')).toHaveLength(12)
    expect(new Set([...album.querySelectorAll('.voice-motif')].map(el => el.innerHTML)).size).toBe(12)
    expect(new Set([...album.querySelectorAll('.voice-score polyline')].map(el => el.getAttribute('points'))).size).toBe(12)
    for (const spec of SOUND_POSTCARDS) {
      const score = album.querySelector(`[data-voice="${spec.id}"] .voice-score`)!
      expect(score.querySelectorAll('line')).toHaveLength(5)
      expect([...score.querySelectorAll('[data-pitch]')].map(el => Number(el.getAttribute('data-pitch')))).toEqual(spec.notes)
    }
    journal(book, j, true)
    expect(book.querySelector('article')?.dataset.page).toBe('letters')
    expect(book.querySelectorAll('[data-law]')).toHaveLength(3)
  })
  it('相识与踏足后才画标记，八张写生各有题名、诗和图案', () => {
    j.meet('松伯')
    const leaf = LOTUS_BOUNCE_SITES.find(s => s.island === 'spring')!
    j.player.awake.add(leaf.id)
    expect(travelMap(j)).toContain('data-resident="松伯"')
    expect(travelMap(j)).not.toContain(leaf.id)
    j.visited.add('spring')
    expect(travelMap(j)).toContain(leaf.id)
    expect(postcardNames.slice(-2)).toEqual(['白鸥灯台', '鸣砂风车'])
    expect(pageContent('map', j).match(/class="stamp blank"/g)).toHaveLength(8)
    const motifs = new Set<string>()
    postcardNames.forEach((name, i) => {
      const card = postcard(i, true)
      expect(card).toContain(name + '水彩写生')
      expect(card).not.toMatch(/undefined|NaN|<small><\/small>/)
      motifs.add(painting(i))
    })
    expect(motifs.size).toBe(8)
  })
})

describe('留影识别与写生委托', () => {
  const inspect = (camera: PerspectiveCamera, liveSightings: ViewfinderOptions['liveSightings'], mood: MoodTag = 'day',
    obstructed?: ViewfinderOptions['obstructed']) =>
    inspectViewfinder({ camera, liveSightings, mood, island: '本岛', area: '汐见港', obstructed })

  it('按相机实际朝向投影，拒绝背面、框外、过远、隐身、遮挡与重复个体', () => {
    const camera = new PerspectiveCamera(90, 1, .1, 500)
    camera.position.set(0, 200, 0)
    const blocked = vi.fn((x: number) => x < -1)
    const frame = inspect(camera, [
      { id: 'tit', x: 2, y: 201, z: -10 }, { id: 'tit', x: 6, y: 202, z: -10 },
      { id: 'calico', x: 8.3, y: 200, z: -10 }, { id: 'gull', x: 0, y: 208, z: -10 },
      { id: 'firefly', x: 0, y: 200, z: 8 }, { id: 'butterfly', x: 0, y: 200, z: -38.1 },
      { id: 'koi', x: -4, y: 200, z: -10 }, { id: 'capybara', x: 0, y: 200, z: -6, visible: false },
      { id: 'crab', x: 0, y: 200, z: -38 },
    ], 'day', blocked)
    expect(frame.matchedWildlife).toEqual(['tit', 'crab'])
    expect(frame.primarySubject).toMatchObject({ kind: 'wildlife', id: 'crab', screenX: .5, screenY: .5 })
    expect(blocked).toHaveBeenCalled()
    camera.lookAt(0, 200, 10)
    const single = inspect(camera, [{ id: 'tit', x: -2, y: 201, z: 10 }])
    expect(single.primarySubject?.screenX).toBeCloseTo(.6)
    expect(single.primarySubject?.screenY).toBeCloseTo(.45)
    expect(inspect(camera, [{ id: 'crab', x: 0, y: 200, z: 12 }], 'day', () => true).primarySubject).toBeNull()
  })
  it('单一地标从镜头到目标恰好采样五次，反向取景时不再出现', () => {
    const camera = new PerspectiveCamera(45, 1, .1, 95)
    const top = buildings.tower
    camera.position.set(top.x, top.y + 12, top.z + 18)
    const clear = vi.fn(() => false)
    camera.lookAt(top.x, top.y + 3, top.z)
    expect(inspect(camera, [], 'day', clear).primarySubject).toMatchObject({ kind: 'landmark', id: 'summit' })
    expect(clear).toHaveBeenCalledTimes(5)
    camera.rotateY(Math.PI)
    expect(inspect(camera, [], 'day', clear).primarySubject).toBeNull()
  })
  it('飞瀑岩壁后的目标即使居中也不会被识别', () => {
    const camera = new PerspectiveCamera(60, 1, .1, 500)
    camera.position.set(-85, 90, -136)
    const hidden = { id: 'tit' as const, x: -75, y: 90, z: -146 }
    camera.lookAt(hidden.x, hidden.y, hidden.z)
    expect(inspect(camera, [hidden], 'day', () => false).matchedWildlife).toEqual([])
  })
  it('连续预览复用目标和列表，下次取景不会更改已经入册的生灵', () => {
    const camera = new PerspectiveCamera(45, 1, .1, 50)
    camera.position.set(0, 200, 0)
    const tit = { id: 'tit' as const, x: 0, y: 200, z: -6, visible: true }
    const crab = { id: 'crab' as const, x: 1, y: 200, z: -6, visible: false }
    const callbacks = journeyPhotoCallbacks(j, [tit, crab])
    const before = callbacks.inspectFrame(camera)!
    const list = before.wildlife
    expect(list).toEqual(['tit'])
    callbacks.onPhotoCaptured({ title: before.title!, dataUrl: 'data:image/png;base64,AA==', frameInfo: before })
    tit.visible = false
    expect(callbacks.inspectFrame(camera)).toBeUndefined()
    crab.visible = true
    const after = callbacks.inspectFrame(camera)!
    expect(after).toBe(before)
    expect(after.wildlife).toBe(list)
    expect(after.wildlife).toEqual(['crab'])
    expect(j.photoAlbum[0].wildlife).toEqual(['tit'])
    expect(j.photographedWildlife).toEqual(new Set(['tit']))
  })
  it('五米正对真实红野点伞不会被伞杆挡住，红伞完全出框必不命中，身前的拦挡依然有效', () => {
    const camera = new PerspectiveCamera(45, 1, .1, 80)
    camera.position.set(98, 37.8, -45)
    camera.lookAt(98, 37.8, -50)
    const samples: number[] = []
    const match = inspect(camera, [], 'dawn', (x, _y, z) => {
      samples.push(camera.position.z - z)
      return Math.hypot(x - 98, z + 50) < 1
    })
    expect(match.primarySubject).toMatchObject({ id: 'comm-morning-tea', kind: 'commission' })
    expect(Math.min(...samples)).toBeCloseTo(.6)
    expect(Math.max(...samples)).toBeCloseTo(.9)
    expect(inspect(camera, [], 'day', (_x, _y, z) => z < -45.8 && z > -46).matchedCommissions).toEqual([])
    // Counterexample P1-01: narrow 28° FOV aimed away from real NodateParasol (98, 37.8, -50) MUST reject
    const narrow = new PerspectiveCamera(28, 16 / 9, .1, 80)
    narrow.position.set(94.0006, 38.7364, -44.3178)
    narrow.lookAt(92, 37.5, -48)
    expect(inspect(narrow, [], 'dawn', () => false).matchedCommissions).not.toContain('comm-morning-tea')
    const photo = createPhotoCamera({
      ...journeyPhotoCallbacks(j, []), getCanvas: () => document.querySelector('canvas')!,
      getMeta: () => ({ island: '本岛', area: '茶席', moodLabel: '晴昼' }), getStyleName: () => '', cycleStyle: () => '',
    })
    photo.open(camera)
    expect(photo.overlay.querySelector<HTMLElement>('.photo-reticle')?.hidden).toBe(false)
    expect(photo.overlay.querySelector('.photo-reticle span')?.textContent).toBe('朝雾第一盏')
    photo.dispose()
  })
  it('邮便舍只接受海侧机位，灯塔与流萤由实际光强与局部可见萤群把关，刚切晚霞或远海无萤不能抢拍', () => {
    const camera = new PerspectiveCamera(55, 16 / 9, .1, 1500)
    const archFirefly = { id: 'firefly' as const, x: -72, y: 1.8, z: 125, visible: true }
    const frame = (overrides: Partial<ViewfinderOptions> = {}) => inspectViewfinder({
      camera, liveSightings: [archFirefly], mood: 'sunset', area: '', island: '', ...overrides,
    }).matchedCommissions
    for (const z of [25, 58.49, 58.5]) {
      camera.position.set(0, 9, z)
      camera.lookAt(0, 3.4, 45)
      expect(frame({ obstructed: () => false }).includes('comm-harbor-post')).toBe(z >= 58.5)
    }
    camera.position.set(-14, 8, 200)
    camera.lookAt(-14, 42, 276)
    daylight.reset('day')
    daylight.setMood('sunset')
    daylight.step(.05)
    expect(daylight.mood).toBe('sunset')
    expect(frame()).not.toContain('comm-lit-beacon')
    expect(frame({ lighthouseGlow: .219 })).not.toContain('comm-lit-beacon')
    expect(frame({ lighthouseGlow: .22 })).toContain('comm-lit-beacon')
    daylight.reset('sunset')
    expect(frame({ mood: 'sunset' })).toContain('comm-lit-beacon')
    daylight.reset('night')
    expect(frame({ mood: 'night' })).toContain('comm-lit-beacon')
    camera.position.set(-72, 4, 174)
    camera.lookAt(-72, 6.5, 125)
    expect(frame({ fireflyGlow: .219 })).not.toContain('comm-night-arch')
    expect(frame({ fireflyGlow: .22 })).toContain('comm-night-arch')
    expect(frame({ liveSightings: [{ ...archFirefly, visible: false }], fireflyGlow: 1 })).not.toContain('comm-night-arch')
    expect(frame({ liveSightings: [{ id: 'firefly', x: -80, y: 70, z: -120, visible: true }], fireflyGlow: 1 })).not.toContain('comm-night-arch')
    // Counterexample P1-02: 89.6m distant boat where SeaFireflyCluster is hidden MUST reject
    camera.position.set(-72, 7.1437, 214.5859)
    camera.lookAt(-72, 6.5, 125)
    expect(frame({ mood: 'night', fireflyGlow: 1 })).not.toContain('comm-night-arch')
    camera.position.set(-72, 4, 174)
    camera.lookAt(-72, 6.5, 125)
    expect(frame({ mood: 'dawn', fireflyGlow: 1 })).not.toContain('comm-night-arch')
  })
  it('六处实景委托逐一核对距离、海拔、时段、遮挡与同框的锦鲤或流萤', () => {
    const positions = [[0, 8, 75], [14, 186, -155], [20, 6, 70], [98, 42, -36], [-72, 4, 174], [-14, 8, 200]]
    for (const [i, c] of PHOTO_COMMISSIONS.entries()) {
      const camera = new PerspectiveCamera(55, 16 / 9, .1, 1500)
      const { x, y, z } = c.target
      camera.position.fromArray(positions[i])
      camera.lookAt(x, y, z)
      const subjects = c.requiredWildlife ? [{ id: c.requiredWildlife, x, y: y + 1, z }] : []
      const mood = c.requireGlow ? 'night' : c.allowedMoods?.[0] ?? 'day'
      daylight.reset(mood)
      expect(inspect(camera, subjects, mood).matchedCommissions, c.title).toContain(c.id)
      expect(inspect(camera, subjects, mood, () => true).matchedCommissions).not.toContain(c.id)
      if (c.requiredWildlife) expect(inspect(camera, [], mood).matchedCommissions).not.toContain(c.id)
      if (c.allowedMoods) expect(inspect(camera, subjects, c.allowedMoods.includes('day') ? 'night' : 'day').matchedCommissions).not.toContain(c.id)
      if (c.minCameraY) {
        camera.position.y = c.minCameraY - .01
        camera.lookAt(x, y, z)
        expect(inspect(camera, [], mood).matchedCommissions).not.toContain(c.id)
      }
      for (const d of [c.minDistance - .1, c.maxDistance + .1]) {
        camera.position.set(x, y, z + d)
        camera.lookAt(x, y, z)
        expect(inspect(camera, subjects, mood).matchedCommissions).not.toContain(c.id)
      }
    }
  })

  const shot = { wildlife: [WILDLIFE_SPECIES[0].id], commissions: [PHOTO_COMMISSIONS[0].id],
    title: '檐下', mood: 'dawn' as const, area: '汐见港', dataUrl: 'data:image/jpeg;base64,AA==' }
  it('照片独立存储，图鉴和委托只解锁一次，朝雾可读档，十四张以新换旧', () => {
    j.mood = 'dawn'
    expect(j.recordPhotograph(shot)).toEqual({ newWildlife: [WILDLIFE_SPECIES[0]], newCommissions: [PHOTO_COMMISSIONS[0]], photoSaved: true })
    expect(j.recordPhotograph(shot)).toEqual({ newWildlife: [], newCommissions: [], photoSaved: true })
    for (let i = 0; i < 14; i++) j.recordPhotograph({ ...shot, title: '港口 ' + i })
    expect(localStorage.getItem(saveKey)).not.toMatch(/data:image|photoAlbum|港口 13/)
    expect(localStorage.getItem('shiokaze.photos.1')).toContain(shot.dataUrl)
    j = fresh()
    expect(j.mood).toBe('dawn')
    expect(j.photographedWildlife).toEqual(new Set(['tit']))
    expect(j.completedCommissions).toEqual(new Set(['comm-harbor-post']))
    expect(j.photoAlbum).toHaveLength(14)
    expect(j.photoAlbum[0]).toMatchObject({ title: '港口 13', mood: 'dawn', dataUrl: shot.dataUrl })
    expect(j.photoAlbum.at(-1)?.title).toBe('港口 0')
    expect(journalPages(j)).toContain('voices')
    const article = document.createElement('article')
    article.innerHTML = pageContent('voices', j)
    expect(article.querySelectorAll('[data-wildlife]')).toHaveLength(8)
    expect(article.querySelectorAll('[data-commission]')).toHaveLength(6)
    expect(article.querySelectorAll('figure.photo-print img')).toHaveLength(14)
    expect(article.textContent).toContain(WILDLIFE_SPECIES[0].note)
    expect(article.textContent).not.toContain(WILDLIFE_SPECIES[1].note)
    expect(pageContent('letters', j)).toContain('1 / 6')
    j.newJourney()
    expect(localStorage.getItem('shiokaze.photos.1')).toBeNull()
    const clean = fresh()
    expect([clean.photographedWildlife.size, clean.completedCommissions.size, clean.photoAlbum.length]).toEqual([0, 0, 0])
  })
  it('委托与生灵随缩印保留，拍得、交稿和重新启程各有独立状态，题签不重复地名', () => {
    const id = shot.commissions[0]
    expect(j.acknowledgeCommission(id)).toBe(false)
    const copy = { ...shot, title: '汐见港', wildlife: [...shot.wildlife], commissions: [...shot.commissions] }
    j.recordPhotograph(copy)
    copy.wildlife.length = copy.commissions.length = 0
    expect(j.photoAlbum[0]).toMatchObject({ wildlife: shot.wildlife, commissions: shot.commissions })
    j = fresh()
    expect(j.photoAlbum[0]).toMatchObject({ wildlife: shot.wildlife, commissions: shot.commissions })
    const article = document.createElement('article')
    article.innerHTML = pageContent('voices', j)
    expect(article.querySelector('figcaption')?.textContent?.match(/汐见港/g)).toHaveLength(1)
    expect(article.querySelector('[data-commission="comm-harbor-post"] small')?.textContent).toBe('已拍得 · 可拿给松伯看')
    expect(j.acknowledgeCommission(id)).toBe(true)
    const revision = j.revision
    expect(j.acknowledgeCommission(id)).toBe(false)
    expect(j.revision).toBe(revision)
    j = fresh()
    expect(j.acknowledgedCommissions).toEqual(new Set([id]))
    expect(pageContent('voices', j)).toContain('已亲手交稿 ✓')
    j.newJourney()
    expect(fresh().acknowledgedCommissions.size).toBe(0)
  })
  it('导出 PNG 后相册配额不足，反馈和读档都如实区分主档与缩印，下次成功会恢复', () => {
    const proto = dom.window.Storage.prototype, set = proto.setItem
    const fail = vi.spyOn(proto, 'setItem').mockImplementation(function (this: Storage, k, v) {
      if (k === 'shiokaze.photos.1') throw new Error('QuotaExceeded')
      set.call(this, k, v)
    })
    const callbacks = journeyPhotoCallbacks(j, [])
    expect(callbacks.onPhotoCaptured({ title: shot.title, thumbUrl: shot.dataUrl, dataUrl: 'data:image/png;base64,AA==',
      frameInfo: { wildlife: shot.wildlife, commissions: shot.commissions } })).toBe('已导出 PNG，但浏览器相册存储已满未能贴入手账')
    expect(j.saved).toBe(true)
    expect(j.photoSaved).toBe(false)
    const reloaded = fresh()
    expect(reloaded.photoSaved).toBe(false)
    expect(reloaded.photoAlbum).toHaveLength(0)
    expect(reloaded.completedCommissions.has(shot.commissions[0])).toBe(true)
    expect(j.recordPhotograph(shot).photoSaved).toBe(false)
    fail.mockRestore()
    expect(j.recordPhotograph(shot).photoSaved).toBe(true)
    expect(fresh().photoSaved).toBe(true)
    expect(fresh().photoAlbum).toHaveLength(3)
    j.newJourney()
    expect(fresh().photoSaved).toBe(true)
  })
  it('旧存档只接纳已知种类，损坏的相册与配额错误不会阻断主档，旧页不能覆盖照片', () => {
    localStorage.setItem(saveKey, JSON.stringify({ photographedWildlife: ['tit', 'wolf'], completedCommissions: ['fake'] }))
    localStorage.setItem('shiokaze.photos.1', '{bad')
    j = fresh()
    expect(j.corrupt).toBe(false)
    expect(j.photographedWildlife).toEqual(new Set(['tit']))
    expect(j.completedCommissions.size).toBe(0)
    const stale = fresh()
    const proto = Object.getPrototypeOf(localStorage) as Storage
    const set = proto.setItem
    const spy = vi.spyOn(proto, 'setItem').mockImplementation(function (this: Storage, k, v) {
      if (k === 'shiokaze.photos.1') throw Error('QuotaExceeded')
      set.call(this, k, v)
    })
    j.recordPhotograph(shot)
    expect(j.saved).toBe(true)
    expect(fresh().completedCommissions.has('comm-harbor-post')).toBe(true)
    spy.mockRestore()
    j.recordPhotograph({ ...shot, title: '<img src=x onerror=alert(1)>', dataUrl: 'javascript:alert(1)' })
    const prints = localStorage.getItem('shiokaze.photos.1')
    stale.recordPhotograph(shot)
    expect(stale.stale).toBe(true)
    expect(localStorage.getItem('shiokaze.photos.1')).toBe(prints)
    expect(pageContent('voices', fresh())).not.toMatch(/<img src=x|javascript:/)
  })
})

describe('随行镜头与屏幕指向', () => {
  function checkSightline(r: CameraRig, p: PlayerPhysics) {
    const eye = r.camera.position
    expect(eye.y - p.y).toBeLessThan(6.5)
    let clearance = Infinity
    for (let i = 1; i <= 90; i++) {
      const t = i / 90, x = p.x + t * (eye.x - p.x), z = p.z + t * (eye.z - p.z)
      clearance = Math.min(clearance, p.y + .9 + t * (eye.y - p.y - .9) - terrainHeight(x, z))
    }
    expect(clearance).toBeGreaterThan(.1)
  }
  it('海拔 6.5 米以高速向北穿过海蚀拱门，240 步的躯干、取景点到镜头全程无遮挡', () => {
    const r = new CameraRig(), p = j.player
    Object.assign(p, { mode: 'glide', x: seaArch.x, y: 6.5, yaw: 0, speed: 17, vz: -17 })
    const previous = new Vector3()
    let blocked = 0, shortest = Infinity, maxJump = 0
    for (let frame = 0; frame < 240; frame++) {
      p.z = 142 - frame * 34 / 239
      r.update(p, STEP)
      const eye = r.camera.position
      if (frame) maxJump = Math.max(maxJump, previous.distanceTo(eye))
      previous.copy(eye)
      shortest = Math.min(shortest, distance(p, eye))
      const occluded = (from: Position) => {
        for (let i = 0; i <= 120; i++) {
          const t = i / 120
          const x = from.x + t * (eye.x - from.x), y = from.y + t * (eye.y - from.y), z = from.z + t * (eye.z - from.z)
          if (obstructed(x, y, z) || (overArch(x, z) && y > 7.35)) return true
        }
        return false
      }
      if (occluded({ x: p.x, y: p.y + .8, z: p.z }) || occluded(r.focus)) blocked++
    }
    expect(blocked).toBe(0)
    expect(shortest).toBeCloseTo(12.3 * Math.cos(.39) * .42, 1)
    expect(maxJump).toBeLessThan(.65)
    for (let i = 0; i < 120; i++) r.update(p, STEP)
    expect(distance(p, r.camera.position)).toBeGreaterThan(11)
    expect(r.camera.position.y).toBeGreaterThan(10)
  })
  it('高速滑翔沿真实速度平滑前视，钓鱼和近聊时收回，行船使用船身速度', () => {
    const p = stand({ x: 50, y: 35, z: 240 }), r = new CameraRig()
    Object.assign(p, { mode: 'glide', speed: 22, vx: 22, vz: 0, yaw: 0 })
    r.update(p, STEP)
    expect(r.focus.x - p.x).toBeCloseTo(2.1 * (1 - Math.exp(-4.5 * STEP)))
    r.update(p, 3)
    expect(r.focus.x - p.x).toBeCloseTo(2.1)
    expect(r.focus.z).toBe(p.z)
    r.nearbySpeaker = neighbors.松伯
    r.update(p, 3)
    expect(distance(r.focus, p)).toBeLessThan(.001)
    r.nearbySpeaker = null
    Object.assign(p.boat, { underway: true, speed: 15, yaw: Math.PI, x: 50, z: 240 })
    p.placeOnBoat()
    r.update(p, 3)
    expect(r.focus.z - p.z).toBeCloseTo(1.05)
    r.fishingActive = true
    r.update(p, 3)
    expect(distance(r.focus, p)).toBeLessThan(.001)
  })
  it.each(benches)('长椅 $name 面朝远景，靠山先收近镜头', seat => {
    const r = new CameraRig(), p = stand(seat)
    p.y += .52
    const vista = seat.yaw + [-.67, .38, -.4, -.73, .42, -.38, .5, .22, -.25][benches.indexOf(seat)]
    r.yaw = vista
    r.resting = true
    for (let i = 0; i < 45; i++) {
      r.update(p, 1 / 60)
      expect(r.yaw).toBeCloseTo(vista)
      if (seat.name === '鸣砂浅湾') expect(r.camera.position.y - p.y).toBeLessThan(4.2)
      expect(r.camera.position.y - r.focus.y).toBeLessThanOrEqual(4.2)
      checkSightline(r, p)
    }
    const arm = distance(r.camera.position, p)
    expect(arm).toBeGreaterThan(5.3 * .55)
    expect(arm).toBeLessThanOrEqual(5.8)
    if (seat.name === '鸣砂浅湾') {
      expect(arm).toBeLessThan(5.3)
      const torso = new Vector3(p.x, p.y + .9, p.z)
      for (let i = 1; i <= 80; i++) {
        const point = torso.clone().lerp(r.camera.position, i / 80)
        expect(obstructed(point.x, point.y, point.z)).toBe(false)
      }
    }
    r.rotate(.17, .1)
    r.update(p, 1 / 60)
    expect(r.yaw).toBeCloseTo(vista + .17)
  })
  it.each(['walk', 'climb', 'glide'] as const)('飞瀑岩台 %s 环转一周，始终看得见禾风且离崖后退回原景别', mode => {
    const r = new CameraRig(), p = stand(anchor(-85, -136))
    p.mode = mode
    r.yaw = 0
    let shortest = Infinity
    const previous = new Vector3()
    for (let i = 0; i < 360; i++) {
      r.rotate(Math.PI / 180, 0)
      r.update(p, 1 / 60)
      checkSightline(r, p)
      if (i) expect(previous.distanceTo(r.camera.position)).toBeLessThan(2.5)
      previous.copy(r.camera.position)
      shortest = Math.min(shortest, distance(r.camera.position, p))
    }
    expect(shortest).toBeGreaterThan(1.6)
    expect(shortest).toBeLessThan(5)
    expect(distance(r.camera.position, p)).toBeGreaterThan(8)
  })
  it('默认经典拖动，电影模式才追随横向步行，手动旋转暂缓跟随，回正区分地面与滑翔', () => {
    const r = new CameraRig(), p = j.player
    expect(r.mode).toBe('drag')
    expect(j.cameraMode).toBe('comfort')
    expect(Object.keys(CAMERA_MODE_LABELS)).toHaveLength(3)
    p.yaw = Math.PI / 2
    p.vx = 4
    r.yaw = 0
    r.update(p, .2)
    expect(r.yaw).toBe(0)
    r.mode = 'freelook'
    r.update(p, .2)
    expect(r.yaw).toBe(0)
    r.mode = 'comfort'
    r.update(p, .2)
    expect(r.yaw).toBeGreaterThan(0)
    expect(r.yaw).toBeLessThan(.35)
    r.rotate(.1, .2)
    const yaw = r.yaw
    r.update(p, .1)
    expect(r.yaw).toBe(yaw)
    r.recenter(p)
    expect([r.yaw, r.pitch]).toEqual([p.yaw, .12])
    p.mode = 'glide'
    r.recenter(p)
    expect(r.pitch).toBe(.34)
  })
  it('交谈时肩位横移，钓鱼抬高俯角，八个写生视角坐标有限', () => {
    const r = new CameraRig(), p = j.player
    r.nearbySpeaker = neighbors.松伯
    r.update(p, .1)
    expect(distance(r.focus, p)).toBeCloseTo(.48)
    r.nearbySpeaker = null
    r.fishingActive = true
    r.update(p, 1)
    expect(r.pitch).toBeGreaterThanOrEqual(.24)
    expect(distance(r.focus, p)).toBeLessThan(.01)
    for (let i = 0; i < 8; i++) {
      r.preview('sketch', i)
      r.update(p, .5)
      expect([...r.camera.position.toArray(), ...r.focus.toArray()].every(Number.isFinite)).toBe(true)
    }
  })
  it('栈桥上还未抛竿时，镜头已能看清水面，离开后不改变手动俯角', () => {
    j.meet('波波')
    const p = stand(anchor(1, 82)), rig = new CameraRig()
    p.yaw = rig.yaw = Math.PI / 2
    const pitch = rig.pitch
    rig.update(p, .15)
    expect(findCastTarget(p, 'day', rig.camera)).toMatchObject({ area: 'harbor' })
    stand(steps[0])
    rig.update(p, .15)
    expect(rig.pitch).toBe(pitch)
  })
  it('云海环绕最高不超过 209 米，首尾无跳变，横屏竖屏都不冲入高空', () => {
    const r = new CameraRig()
    stand(buildings.tower)
    r.update(j.player, .2)
    const origin = r.camera.position.clone(), aim = r.focus.clone()
    r.preview(null)
    for (const aspect of [16 / 9, 9 / 16]) {
      r.camera.aspect = aspect
      for (let t = 0; t <= 100; t++) {
        r.panorama(t, 100)
        const eye = r.camera.position
        expect(eye.y).toBeLessThanOrEqual(209)
        expect(eye.y).toBeGreaterThan(179)
        if (t === 0 || t === 100) {
          expect(eye.distanceTo(origin)).toBeLessThan(1e-6)
          expect(r.focus.distanceTo(aim)).toBeLessThan(1e-6)
        }
        if (t === 71) {
          expect(eye.y).toBeCloseTo(208.5)
          expect(r.focus.y).toBeCloseTo(177.2)
        }
      }
    }
  })
  it('投影与 Three 相符，后方及眼平面目标方向不反转，第四金环坐标有界', () => {
    const r = new CameraRig()
    r.camera.position.set(0, 0, 0)
    r.camera.lookAt(0, 0, -1)
    const ahead = new Vector3(.9, .5, -10)
    const cue = r.projectCue(ahead)
    expect(cue.onScreen).toBe(true)
    const ndc = ahead.clone().project(r.camera)
    expect(cue.nx).toBeCloseTo(ndc.x)
    expect(cue.ny).toBeCloseTo(ndc.y)
    for (const pos of [new Vector3(3, 0, 8), new Vector3(0, 0, 6), new Vector3(-1, 0, 0), homewardRings[3]]) {
      const { onScreen, nx, ny, angle } = r.projectCue(pos)
      expect(onScreen).toBe(false)
      expect(Math.max(Math.abs(nx), Math.abs(ny))).toBeCloseTo(1)
      expect(Number.isFinite(angle)).toBe(true)
      if (pos.x) expect(Math.sign(nx)).toBe(Math.sign(pos.x))
    }
  })
  it('体力轮实际绘制中心右移 132 像素、上移 42 像素（近右界自动翻左），十六格均可显示且避开耳朵', () => {
    const host = document.getElementById('staminaWheel')!, r = new CameraRig(), p = j.player
    const wheel = new StaminaWheel(host)
    Object.assign(p, { mode: 'climb', capacity: 16, fluff: 16 })
    r.camera.position.set(p.x, p.y + 1.15, p.z + 10)
    wheel.update(p, r.camera, .1)
    const [dx, dy] = host.style.translate.split(' ').map(parseFloat)
    expect(parseFloat(host.style.left) + dx).toBe(dom.window.innerWidth / 2 + 132)
    expect(parseFloat(host.style.top) + dy).toBe(dom.window.innerHeight / 2 - 42)
    expect(host.querySelectorAll('.wheel-segment')).toHaveLength(16)
  })
  it('损坏存档在另一标签页恢复后不会被旧页重置覆盖，单次重置写入失败不会锁死原档保存', () => {
    localStorage.setItem(saveKey, '{corrupt-json')
    const tabA = fresh()
    const tabB = fresh()
    expect(tabA.corrupt && tabB.corrupt).toBe(true)
    tabB.newJourney()
    tabB.meet('松伯')
    tabB.grant('fruit-1')
    expect(tabB.saved).toBe(true)
    const savedByB = localStorage.getItem(saveKey)
    tabA.newJourney()
    expect(tabA.stale).toBe(true)
    expect(localStorage.getItem(saveKey)).toBe(savedByB)

    // Transient quota failure during newJourney rollback does not block subsequent saves
    const live = fresh()
    const proto = Object.getPrototypeOf(localStorage) as Storage
    const realSet = proto.setItem
    let failNext = true
    const spy = vi.spyOn(proto, 'setItem').mockImplementation(function (this: Storage, k: string, v: string) {
      if (failNext) { failNext = false; throw Error('QuotaExceeded') }
      return realSet.call(this, k, v)
    })
    try {
      live.newJourney()
      expect(live.saved).toBe(false)
      expect(live.grant('fruit-2')).toBe(true)
      expect(live.saved).toBe(true)
    } finally {
      spy.mockRestore()
    }
  })
})

describe('标准手柄', () => {
  const pad = (axes: number[], buttons: number[]) => ({
    index: 0, connected: true, id: 'standard', axes, buttons: Array.from({ length: 16 }, (_, i) => ({ pressed: buttons.includes(i), value: 0 })),
  }) as unknown as Gamepad
  it('纯手柄可翻四页、选全部风向和衣装、试听十二景，空白页和末尾可以滚动', () => {
    j.meet('波波')
    j.mood = 'night'
    for (const outfit of KEEPSAKE_OUTFITS) j.grant(outfit.id)
    for (const spec of SOUND_POSTCARDS) j.listenVoice(spec)
    const book = document.querySelector('dialog')!, play = vi.fn(), input = new GamepadPoller()
    book.showModal = () => { book.open = true }
    const scroll = vi.fn()
    dom.window.HTMLElement.prototype.scrollIntoView = scroll
    journal(book, j, { onPlayVoice: play })
    const article = book.querySelector('article')!
    const press = (index: number) => {
      const frame = input.poll(STEP, [pad([], [index])])
      if (frame.jumpPressed) book.querySelector<HTMLButtonElement>('button:focus')!.click()
      else {
        const code = frame.dpadRight ? 'ArrowRight' : frame.dpadLeft ? 'ArrowLeft' : frame.dpadUp ? 'ArrowUp' : 'ArrowDown'
        book.dispatchEvent(new dom.window.KeyboardEvent('keydown', { code, bubbles: true, cancelable: true }))
      }
      input.poll(STEP, [pad([], [])])
    }
    for (const button of book.querySelectorAll<HTMLButtonElement>('[data-pin], [data-outfit]')) {
      press(13)
      expect(document.activeElement).toBe(button)
      press(0)
      if (button.dataset.pin) expect(j.guidingTargetId).toBe(button.dataset.pin === 'auto' ? null : button.dataset.pin)
    }
    expect(j.outfits.size).toBe(0)
    press(12)
    expect(document.activeElement).toBe(book.querySelectorAll('[data-outfit]')[2])
    for (const page of ['letters', 'gyotaku']) {
      press(15)
      expect(article.dataset.page).toBe(page)
      press(13)
      expect(article.scrollTop).toBeGreaterThan(0)
      press(12)
      expect(article.scrollTop).toBe(0)
    }
    press(15)
    expect(article.dataset.page).toBe('voices')
    for (const spec of SOUND_POSTCARDS) {
      press(13)
      const button = book.querySelector('[data-play-voice="' + spec.id + '"]')!
      expect(document.activeElement).toBe(button)
      press(0)
      expect(play).toHaveBeenLastCalledWith(spec)
      const card = button.closest('.voice-card')!
      expect(card.querySelector('.voice-score.playing [data-pitch]')).toBeTruthy()
      expect(card.querySelector('.voice-motif')?.getAttribute('opacity')).toBe('0.14')
    }
    expect(play).toHaveBeenCalledTimes(12)
    expect(scroll).toHaveBeenCalledWith({ block: 'nearest', behavior: 'smooth' })
    press(13)
    expect(article.scrollTop).toBeGreaterThan(0)
    press(15)
    expect(article.dataset.page).toBe('map')
    press(14)
    expect(article.dataset.page).toBe('voices')
    press(12)
    expect(document.activeElement).toBe(book.querySelectorAll('[data-play-voice]')[11])
  })
  it('双马达震动只发给当前手柄，强度和时长限幅，断线、拒绝或关闭均可安全返回', () => {
    const input = new GamepadPoller(), playEffect = vi.fn()
    expect(input.rumble(1, 1, 75)).toBe(false)
    input.poll(STEP, [pad([], [])])
    expect(input.rumble(1, 1, 75)).toBe(false)
    const device = Object.assign(pad([], []), { vibrationActuator: { playEffect } })
    input.poll(STEP, [null, device])
    expect(input.rumble(-.2, 1.5, 230)).toBe(true)
    expect(playEffect).toHaveBeenLastCalledWith('dual-rumble', { startDelay: 0, duration: 180, weakMagnitude: 0, strongMagnitude: 1 })
    input.rumble(.45, .2, 0)
    expect(playEffect).toHaveBeenLastCalledWith('dual-rumble', { startDelay: 0, duration: 15, weakMagnitude: .45, strongMagnitude: .2 })
    input.rumbleEnabled = false
    expect(input.rumble(1, 1, 75)).toBe(false)
    expect(playEffect).toHaveBeenCalledTimes(2)
    input.rumbleEnabled = true
    playEffect.mockImplementationOnce(() => { throw Error('denied') })
    expect(input.rumble(.2, .6, 25)).toBe(false)
    playEffect.mockRejectedValueOnce(new Error('disconnected'))
    input.rumble(.2, .6, 25)
    input.poll(STEP, [])
    expect(input.rumble(.2, .6, 25)).toBe(false)
    expect(playEffect).toHaveBeenCalledTimes(4)
  })
  it('LB 单次换画风，RB 切纸边与三分线，仅扳机变焦，同帧重复 apply 不再计算', () => {
    const input = new GamepadPoller(), lens = new PerspectiveCamera(50)
    let style = 0
    const inspectFrame = vi.fn(() => undefined), matrices = vi.spyOn(lens, 'updateMatrixWorld')
    const cycleStyle = vi.fn(() => PAINTERLY_STYLES[++style].name)
    const photo = createPhotoCamera({ getCanvas: () => document.querySelector('canvas')!, inspectFrame,
      getMeta: () => ({ island: '本岛', area: '港口', moodLabel: '晴昼' }), getStyleName: () => PAINTERLY_STYLES[style].name, cycleStyle })
    photo.open(lens)
    photo.apply(lens)
    photo.apply(lens)
    expect(inspectFrame).toHaveBeenCalledTimes(1)
    expect(matrices).toHaveBeenCalledTimes(1)
    const send = (...buttons: number[]) => photo.handleGamepad(input.poll(.05, [pad([], buttons)]), .05)
    send(4)
    send(4)
    expect(cycleStyle).toHaveBeenCalledTimes(1)
    const label = photo.overlay.querySelector('[data-photo="style"] span')!
    expect(label.textContent).toBe(PAINTERLY_STYLES[1].name)
    send(5)
    send(5)
    expect(photo.state).toMatchObject({ showFrame: false, showRuleOfThirds: true, fov: 50 })
    style++ // Simulate a host that already handled the global LB shortcut.
    send(4)
    expect(cycleStyle).toHaveBeenCalledTimes(1)
    expect(label.textContent).toBe(PAINTERLY_STYLES[2].name)
    expect(lens.fov).toBe(50)
    const frame = input.poll(.05, [pad([.6, -.4, .7, -.5], [])])
    photo.update(.05, { ...frame, leftTrigger: .75, rightTrigger: .25 })
    photo.apply(lens)
    expect(lens.fov).toBeCloseTo(50.8)
    expect(inspectFrame).toHaveBeenCalledTimes(2)
    expect(matrices).toHaveBeenCalledTimes(2)
    photo.update(.05)
    photo.apply(lens)
    expect(inspectFrame).toHaveBeenCalledTimes(3)
    expect(matrices).toHaveBeenCalledTimes(2)
    photo.dispose()
  })
  it('缺少 API、权限拒绝和断线都归零，径向死区外保留角度并限制斜向速度', () => {
    const padInput = new GamepadPoller()
    vi.stubGlobal('navigator', {})
    expect(padInput.poll()).toMatchObject({ connected: false, forward: 0, jumpPressed: false })
    vi.stubGlobal('navigator', { getGamepads: () => { throw Error('denied') } })
    expect(padInput.poll().connected).toBe(false)
    expect(padInput.poll(.02, [pad([.1, -.1, 0, .16], [])])).toMatchObject({ forward: 0, right: 0, lookDy: 0 })
    const axes = padInput.poll(.02, [null, pad([1, -1, .7, -.8], [])])
    expect(Math.hypot(axes.forward, axes.right)).toBeCloseTo(1)
    expect(axes.forward).toBeCloseTo(axes.right)
    expect(axes.lookDx).toBeGreaterThan(0)
    expect(axes.lookDy).toBeLessThan(0)
  })
  it('相机按一帧手柄输入移动、旋转、变焦和切换姿势，A 与 X 各拍一次，B 恢复原镜头', () => {
    const input = new GamepadPoller(), lens = new PerspectiveCamera()
    const pose = vi.fn(), onPhotoCaptured = vi.fn(() => '已留影')
    const photo = createPhotoCamera({ getCanvas: () => document.querySelector('canvas')!, getStyleName: () => '', cycleStyle: () => '',
      getMeta: () => ({ island: '汐风本岛', area: '汐见港', moodLabel: '夕照' }), onPoseChange: pose, onPhotoCaptured })
    const proto = dom.window.HTMLCanvasElement.prototype
    vi.spyOn(proto, 'getContext').mockReturnValue({ drawImage: vi.fn(), fillRect: vi.fn() } as unknown as CanvasRenderingContext2D)
    vi.spyOn(proto, 'toDataURL').mockReturnValue('data:image/png;base64,eA==')
    vi.spyOn(dom.window.HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})
    photo.open(lens)
    key('KeyH')
    const device = pad([.7, -.6, .5, .3], [3, 7])
    const frame = input.poll(.05, [device])
    expect(frame.axes).toEqual(device.axes)
    expect(frame.rightTrigger).toBe(1)
    photo.update(.05, frame)
    expect(photo.state.offset.x).toBeGreaterThan(0)
    expect(photo.state.offset.z).toBeLessThan(0)
    expect(photo.state.yawOffset).toBeGreaterThan(0)
    expect(lens.fov).toBeLessThan(50)
    const send = (...keys: number[]) => photo.handleGamepad(input.poll(.05, [pad([], keys)]), .05)
    const zoomed = lens.fov
    send(3, 4)
    expect(lens.fov).toBe(zoomed)
    send(3, 6)
    expect(lens.fov).toBeCloseTo(50)
    expect(photo.state.pose).toBe('wave')
    send(0)
    send(0)
    send(2, 3)
    expect(photo.state.pose).toBe('hidden')
    expect(onPhotoCaptured).toHaveBeenCalledTimes(2)
    send(1)
    expect(photo.active).toBe(false)
    expect(pose.mock.calls.flat()).toEqual(['wave', 'hidden', 'normal'])
    expect(lens.position.length()).toBe(0)
    photo.dispose()
  })
  it('跳跃、工具、菜单、方向键只报告按下沿，奔跑、拉升、俯冲可持续按住', () => {
    const input = new GamepadPoller(), full = pad([], Array.from({ length: 16 }, (_, i) => i))
    const first = input.poll(.01, [full]), held = input.poll(.01, [full])
    for (const key of ['retryPressed', 'shutterPressed', 'posePressed', 'exitPressed', 'jumpPressed', 'interactPressed', 'flutePressed', 'fishPressed', 'recenterPressed',
      'photoPressed', 'journalPressed', 'menuPressed', 'stylePressed', 'framePressed', 'dpadLeft', 'dpadRight', 'dpadUp', 'dpadDown'] as const)
      expect([first[key], held[key]], key).toEqual([true, false])
    expect(held).toMatchObject({ run: true, jump: true, dive: true, pull: true })
    expect(input.poll(.01, []).jump).toBe(false)
    expect(input.poll(.01, [pad([], [0])]).jumpPressed).toBe(true)
  })
})

describe('和纸写生相机', () => {
  function setup() {
    let index = 0
    const getStyleName = () => PAINTERLY_STYLES[index].name
    const cycleStyle = () => { index = (index + 1) % PAINTERLY_STYLES.length; return getStyleName() }
    const live = document.querySelector('canvas')!
    const photo = createPhotoCamera({ getCanvas: () => live, getStyleName, cycleStyle,
      getMeta: () => ({ island: '汐风本岛', area: '汐见港', moodLabel: '夕照' }) })
    return { photo, live }
  }
  it('自由取景对镜头仅作临时变换，键鼠调焦、拖动、切换纸框、三分线和画风', () => {
    const { photo } = setup(), lens = new PerspectiveCamera(48, 16 / 9)
    lens.position.set(1, 2, 3)
    lens.lookAt(2, 3, 0)
    const origin = lens.position.clone(), rotation = lens.quaternion.clone()
    expect(photo.overlay.hidden).toBe(true)
    photo.open(lens)
    expect(photo.overlay.querySelector('.photo-inscription b')?.textContent).toBe('汐见港')
    key('KeyW')
    key('KeyD')
    key('ArrowRight')
    key('KeyE')
    for (let i = 0; i < 120; i++) photo.update(.02)
    expect(photo.state.offset.toArray()).toEqual([4.5, 0, -4.5])
    expect(lens.fov).toBe(28)
    expect(lens.position.distanceTo(origin)).toBeGreaterThan(4)
    expect(lens.quaternion.angleTo(rotation)).toBeGreaterThan(0)
    photo.overlay.dispatchEvent(new dom.window.WheelEvent('wheel', { deltaY: 100 }))
    expect(lens.fov).toBe(31)
    photo.zoom(100)
    expect(lens.fov).toBe(68)
    photo.overlay.setPointerCapture = vi.fn()
    const drag = (type: string, x: number) => photo.overlay.dispatchEvent(new dom.window.MouseEvent(type, { clientX: x, clientY: x }))
    drag('pointerdown', 10)
    drag('pointermove', 50)
    drag('pointerup', 50)
    expect(photo.state.pitchOffset).toBeGreaterThan(0)
    key('KeyH')
    key('KeyG')
    expect(photo.state).toMatchObject({ showFrame: false, showRuleOfThirds: true })
    for (const i of [1, 2, 0]) {
      key('F1')
      expect(photo.overlay.querySelector('[data-photo="style"]')!.textContent).toContain(PAINTERLY_STYLES[i].name)
    }
    key('KeyP')
    expect(photo.active).toBe(false)
    expect(lens.position).toEqual(origin)
    expect(lens.quaternion.toArray()).toEqual(rotation.toArray())
    expect(lens.fov).toBe(48)
    photo.open()
    key('Escape')
    expect(photo.overlay.hidden).toBe(true)
    photo.dispose()
    expect(photo.overlay.isConnected).toBe(false)
  })
  it('从港外取景到盖戳入册，预览不解锁，同一张留影可同时交稿和收录生灵', () => {
    const lens = new PerspectiveCamera(50, 16 / 9, .1, 1500)
    lens.position.set(0, 8, 75)
    lens.lookAt(0, 3.4, 45)
    const photo = createPhotoCamera({
      getCanvas: () => document.querySelector('canvas')!, getStyleName: () => '', cycleStyle: () => '',
      getMeta: () => ({ island: '汐风本岛', area: '汐见港', moodLabel: '朝雾' }),
      ...journeyPhotoCallbacks(j, [{ id: 'gull', x: 3, y: 7, z: 60 }]),
    })
    const proto = dom.window.HTMLCanvasElement.prototype
    vi.spyOn(proto, 'getContext').mockReturnValue({ drawImage: vi.fn(), fillRect: vi.fn() } as unknown as CanvasRenderingContext2D)
    vi.spyOn(proto, 'toDataURL').mockImplementation(type => 'data:' + type + ';base64,eA==')
    vi.spyOn(dom.window.HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})
    photo.open(lens)
    expect(photo.overlay.querySelector('.photo-inscription b')?.textContent).toBe('「写生委托 · 海上望归檐」')
    expect(j.completedCommissions.size + j.photographedWildlife.size + j.photoAlbum.length).toBe(0)
    key('KeyH')
    photo.capturePNG()
    const status = photo.overlay.querySelector('[role=status]')!
    expect(status.textContent).toContain('新收录生灵：黑尾海鸥！')
    expect(status.textContent).toContain('完成松伯写生委托：《海上望归檐》！')
    const reloaded = fresh()
    expect(reloaded.photoAlbum[0]).toMatchObject({ kind: 'commission', title: '海上望归檐', dataUrl: 'data:image/jpeg;base64,eA==' })
    expect(reloaded.photographedWildlife.has('gull')).toBe(true)
    expect(reloaded.completedCommissions.has('comm-harbor-post')).toBe(true)
    photo.capturePNG()
    expect(status.textContent).not.toMatch(/新收录|完成松伯/)
    photo.dispose()
  })
  it('金色取景框与题签随目标刷新，快门重新识别，输出 160 × 90 缩印和解锁回执', () => {
    let inFrame = true
    const lens = new PerspectiveCamera(), pose = vi.fn(), captured = vi.fn(() => '新收录生灵：银喉长尾山雀！')
    const photo = createPhotoCamera({
      getCanvas: () => document.querySelector('canvas')!, getStyleName: () => '', cycleStyle: () => '',
      getMeta: () => ({ island: '汐风本岛', area: '汐见港', moodLabel: '朝雾' }),
      inspectFrame: () => inFrame ? { title: '银喉长尾山雀', screenX: .25, screenY: .6, wildlife: ['tit'], commissions: [] } : undefined,
      onPoseChange: pose, onPhotoCaptured: captured,
    })
    const ctx = { drawImage: vi.fn(), fillText: vi.fn(), fillRect: vi.fn(), strokeRect: vi.fn(), save: vi.fn(), restore: vi.fn(),
      translate: vi.fn(), rotate: vi.fn(), beginPath: vi.fn(), moveTo: vi.fn(), lineTo: vi.fn(), closePath: vi.fn(), rect: vi.fn(), fill: vi.fn() }
    const proto = dom.window.HTMLCanvasElement.prototype
    vi.spyOn(proto, 'getContext').mockReturnValue(ctx as unknown as CanvasRenderingContext2D)
    const encode = vi.spyOn(proto, 'toDataURL').mockImplementation(type => 'data:' + type + ';base64,eA==')
    vi.spyOn(dom.window.HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})
    photo.open(lens)
    const bracket = photo.overlay.querySelector<HTMLElement>('.photo-reticle')!
    expect([bracket.hidden, bracket.style.left, bracket.style.top]).toEqual([false, '25%', '60%'])
    expect(photo.overlay.querySelector('.photo-inscription b')?.textContent).toBe('「生灵留影 · 银喉长尾山雀」')
    key('KeyC')
    click('[data-photo="pose"]')
    key('KeyV')
    expect(pose.mock.calls.flat()).toEqual(['wave', 'normal', 'hidden'])
    inFrame = false
    photo.apply()
    expect(bracket.hidden).toBe(true)
    inFrame = true
    photo.capturePNG()
    expect(ctx.fillText.mock.calls[0][0]).toBe('「生灵留影 · 银喉长尾山雀」')
    expect(encode.mock.instances[1]).toMatchObject({ width: 160, height: 90 })
    expect(captured).toHaveBeenCalledWith(expect.objectContaining({ dataUrl: 'data:image/png;base64,eA==',
      thumbUrl: 'data:image/jpeg;base64,eA==', frameInfo: expect.objectContaining({ wildlife: ['tit'] }) }))
    expect(photo.overlay.querySelector('[role=status]')?.textContent).toContain('新收录生灵')
    photo.dispose()
    expect(pose).toHaveBeenLastCalledWith('normal')
  })
  it('合成原画、题签和印章，关闭纸边只导出原画，失败不触发下载', () => {
    const { photo, live } = setup()
    const ctx = { drawImage: vi.fn(), fillText: vi.fn(), fillRect: vi.fn(), strokeRect: vi.fn(), save: vi.fn(), restore: vi.fn(),
      translate: vi.fn(), rotate: vi.fn(), beginPath: vi.fn(), moveTo: vi.fn(), lineTo: vi.fn(), closePath: vi.fn(), rect: vi.fn(), fill: vi.fn() }
    const proto = dom.window.HTMLCanvasElement.prototype
    vi.spyOn(proto, 'getContext').mockReturnValue(ctx as unknown as CanvasRenderingContext2D)
    const png = vi.spyOn(proto, 'toDataURL').mockReturnValue('data:image/png;base64,eA==')
    const link = vi.spyOn(dom.window.HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})
    photo.open()
    expect(photo.capturePNG()).toBe('data:image/png;base64,eA==')
    expect(ctx.drawImage).toHaveBeenCalledWith(live, 0, 0, 1280, 720)
    expect(ctx.fillText.mock.calls.map(args => args[0])).toEqual(['汐见港', '夕照', '汐風'])
    expect(png).toHaveBeenCalledWith('image/png')
    expect((link.mock.instances[0] as HTMLAnchorElement).download).toMatch(/^shiokaze-.*\.png$/)
    click('[data-photo="frame"]')
    click('[data-photo="capture"]')
    key('Enter')
    key('Space')
    expect(link).toHaveBeenCalledTimes(4)
    expect(ctx.fillText).toHaveBeenCalledTimes(3)
    png.mockImplementationOnce(() => { throw Error('canvas blocked') })
    expect(photo.capturePNG()).toBeUndefined()
    expect(link).toHaveBeenCalledTimes(4)
    expect(photo.overlay.textContent).toContain('留影失败')
    photo.dispose()
  })
})
