import { describe, expect, it, vi } from 'vitest'
import { Box3, Vector3 } from 'three'
import { neighbors, saveKey, type Neighbor, type TalkableResident } from '../src/game/expedition'
import { anchor, aqueductPath, benches, bridges, buildings, channel, distance, docks, easels, flowers, homewardRings, seaGate, teaRest,
  islandStops, obstructed, spawn, steps, sunflowerMeadow, walkingSurface } from '../src/world/archipelagoV2'
import { boatDeck } from '../src/player/boatController'
import { StaminaWheel } from '../src/ui/staminaWheel'
import { advance, avatar, backend, control, draw, fishing, journey, release, rig, send, sound,
  standAt, state, tap, useSession, visibility, world } from './sessionHarness'

useSession()
const saved = () => JSON.parse(localStorage.getItem(saveKey)!)
const article = () => control('journal').querySelector('article')!
function meet(name: Neighbor) {
  if (name !== '松伯') standAt(journey.siteFor(name))
  tap('KeyE')
  expect(state().dialogue?.name).toBe(name)
  tap('Escape')
}

describe('禾风的第一天', () => {
  it('开场交还控制时正对松伯，首句交付主风铃和船匙，菜单与对话分别混音', async () => {
    expect(state()).toMatchObject({
      version: '3.1.0', residentCount: 16, visited: ['spring'], nearbyNPCs: ['松伯'], met: [], ensembleVoices: 1,
      tools: { fishingRod: false, sailboat: true, hagoita: false, reedFlute: true },
      journal: { pages: ['map', 'letters', 'gyotaku', 'voices'] }, player: { mode: 'walk', bank: 0, wing: 0 },
    })
    expect(distance(journey.player, neighbors.松伯)).toBeCloseTo(Math.hypot(5, 3))
    expect(distance(journey.player, journey.player.boat)).toBeCloseTo(distance(spawn, docks[0].berth), 5)
    expect(rig.yaw).toBeCloseTo(spawn.yaw)
    expect(control('hud').hidden).toBe(false)
    expect(control('action').textContent).toBe('E　与松伯交谈')
    const { audio, gains } = backend
    const [master, music, ambience] = gains
    const suspends = audio.suspend.mock.calls.length
    tap('KeyE')
    expect(state()).toMatchObject({ hasMainChime: true, tools: { sailboat: true }, onboarding: 'first_glide',
      dialogue: { name: '松伯' }, camera: { view: 'portrait' }, paused: false, met: ['松伯'] })
    expect(state().dialogue.line).toMatch(/主风铃.*铜铃匙/)
    expect(saved().hasMainChime).toBe(true)
    expect(vi.mocked(sound.update).mock.lastCall).toMatchObject([journey.player, false, expect.any(Number),
      { menu: false, speaking: true, footTiming: 'frames', oarTiming: 'frames', throttle: 0 }])
    expect(audio.suspend).toHaveBeenCalledTimes(suspends)
    expect(music.gain.setTargetAtTime).toHaveBeenLastCalledWith(.72 * 10 ** (-4.5 / 20), audio.currentTime, .12)
    expect(ambience.gain.setTargetAtTime).toHaveBeenLastCalledWith(10 ** (-2 / 20), audio.currentTime, .12)
    expect(gains.some(g => g.outputs.includes(ambience))).toBe(true)
    tap('KeyE')
    expect(state().dialogue).toBeNull()
    expect(music.gain.setTargetAtTime).toHaveBeenLastCalledWith(.72, audio.currentTime, .5)
    tap('Escape')
    await Promise.resolve()
    expect(state()).toMatchObject({ paused: true, audio: { scheduled: 0, state: 'suspended' } })
    expect(master.gain.setValueAtTime).toHaveBeenLastCalledWith(0, audio.currentTime)
    const paused = state()
    advance(500)
    expect(state().seconds).toBe(paused.seconds)
    expect(state().frames).toBe(paused.frames)
    window.dispatchEvent(new Event('resize'))
    advance()
    advance(500)
    expect(state().frames).toBe(paused.frames + 1)
    control('menu').dispatchEvent(new Event('cancel', { cancelable: true }))
    advance()
    expect(state()).toMatchObject({ paused: false, audio: { state: 'running' } })
  })
  it('初航自带笛与船铃匙，未领钓竿仍可按 F 寻秘', () => {
    const cues = vi.spyOn(sound, 'cue')
    const cast = vi.spyOn(fishing, 'handleKey')
    standAt(anchor(docks[0].x + 1, docks[0].berth.z), Math.PI / 2)
    expect(state().action).toContain('登上')
    tap('KeyF')
    expect(cues).toHaveBeenCalledWith('flute')
    expect(cast).not.toHaveBeenCalled()
    expect(state()).toMatchObject({ hasMainChime: false, fishing: { phase: 'idle' } })
    standAt(flowers[0])
    tap('KeyR')
    expect(state().awake).toContain(flowers[0].id)
    expect(state().tutorialStep).toBeGreaterThanOrEqual(1)
    standAt(anchor(docks[0].x + 1, docks[0].berth.z))
    expect(state().action).toContain('登上')
    tap('KeyE')
    expect(state()).toMatchObject({ riding: true, player: { mode: 'boat' }, onboarding: 'free_roam' })
    expect(draw.mock.lastCall?.[3]).toBe(boatDeck)
    tap('KeyW', 125)
    expect(state().boat.speed).toBeGreaterThan(0)
    expect(vi.mocked(sound.update).mock.lastCall?.[3]?.throttle).toBe(1)
    tap('KeyE')
    advance(800)
    expect(state()).toMatchObject({ riding: false, player: { mode: 'walk' } })
    cast.mockRestore()
    cues.mockRestore()
  })
  it('春渠按 W 越过断桥，贴壁攀阶，吹笛后拾取树龛首露', () => {
    meet('松伯')
    standAt(steps.at(-1)!, Math.PI / 2)
    expect(state().hint).toContain('长按空格')
    send('KeyW'); send('Space')
    for (let i = 0; i < 12; i++) advance(80)
    expect(state()).toMatchObject({ onboarding: 'first_climb', player: { mode: 'glide' } })
    expect(state().player.wing).toBeGreaterThan(.95)
    release('KeyW', 'Space')
    standAt(anchor(-672, 420), Math.PI / 2)
    send('KeyW')
    let grip = false, mantle = false
    for (let i = 0; i < 40; i++) {
      advance(50)
      grip ||= journey.player.mode === 'climb'
      mantle ||= journey.player.mantleRemaining > 0
    }
    release('KeyW')
    expect([grip, mantle]).toEqual([true, true])
    expect(state().tutorialStep).toBe(3)
    standAt(anchor(-652, 420))
    tap('KeyF')
    expect(state().tutorialStep).toBe(4)
    expect(control('worldTutorialSonar').textContent).toContain('母樱')
    standAt(anchor(-640, 404))
    expect(state()).toMatchObject({ tutorialStep: 5, capacity: 2, journal: { rewards: ['fruit-1'] } })
    standAt(anchor(-622, 420))
    expect(state().tutorialCompleted).toBe(true)
    expect(saved().onboarding).toBe('free_roam')
  })
  it.each(['ShiftLeft', 'ShiftRight'])('空中只有按 %s 才俯冲，S 能借余速拉升，压翼会倾身', shift => {
    standAt(anchor(-20, 182), Math.PI)
    send('KeyW')
    send('Space')
    advance(3000)
    expect(state().player.vy).toBeCloseTo(-2.12, 2)
    send(shift)
    advance(2200)
    expect(state().player.vy).toBeLessThan(-10)
    expect(state().player.speed).toBeGreaterThan(23)
    const low = journey.player.y
    release('KeyW', shift)
    send('KeyS')
    send('KeyA')
    for (let i = 0; i < 13; i++) advance(50)
    expect(journey.player.y).toBeGreaterThan(low + .8)
    expect(Math.abs(state().player.bank)).toBeGreaterThan(.4)
    release('KeyS', 'KeyA', 'Space')
  })
  it('落脚帧交替发声，青瓦、拱桥和栈桥使用精确脚底高度', () => {
    const step = vi.spyOn(sound, 'stepFoot')
    for (const [at, material] of [
      [anchor(-26, 571), 'wood'], [anchor(bridges[0].x, bridges[0].z), 'wood'],
      [buildings.post, 'stone'], [sunflowerMeadow, 'grass'], [buildings.court, 'sand'], [anchor(-40, -1272), 'snow'],
    ] as const) {
      standAt({ ...at, y: walkingSurface(at.x, at.z) }, Math.PI / 2)
      expect(draw.mock.lastCall?.[3]).toBeCloseTo(journey.player.y, 6)
      step.mockClear()
      send('KeyW')
      for (let i = 0; i < 6; i++) advance(50)
      release('KeyW')
      expect(step.mock.calls[0]?.[0]).toBe(material)
      if (step.mock.calls.length > 1) expect(step.mock.calls[0][1]).not.toBe(step.mock.calls[1][1])
    }
    step.mockRestore()
  })
  it('石阶起步、攀爬抓握和游泳打水按接触帧切换音效，停下时不补拍', () => {
    const contact = vi.spyOn(sound, 'stepFoot')
    const surfaces = { walk: ['grass', 'rock'], climb: ['rock'], swim: ['water'] }
    for (const [at, modes] of [[anchor(-673,420), ['walk', 'climb']], [{ x: seaGate.x - 22, z: seaGate.z, y: 0 }, ['swim']]] as const) {
      standAt(at, Math.PI / 2)
      contact.mockClear()
      const heard = new Set<string>()
      send('KeyW')
      for (let i = 0; i < 18; i++) {
        const before = contact.mock.calls.length
        advance(50)
        for (const [material, , speed] of contact.mock.calls.slice(before)) {
          const mode = journey.player.mode
          expect(surfaces[mode as keyof typeof surfaces]).toContain(material)
          expect(speed).toBeGreaterThan(0)
          heard.add(mode)
        }
      }
      release('KeyW')
      expect([...heard]).toEqual(modes)
    }
    advance(1200)
    contact.mockClear()
    for (let i = 0; i < 20; i++) advance(50)
    expect(contact).not.toHaveBeenCalled()
    contact.mockRestore()
  })
})

function catchFish(key: string, expectedArea: string) {
  tap('KeyF', 100)
  expect(state().fishing).toMatchObject({ phase: 'casting', target: { area: expectedArea } })
  expect(fishing.rig.rod).toBeUndefined()
  const rod = avatar.toolSocket.getObjectByName('FishingRod')!
  const tip = rod.getObjectByName('RodTip')!
  const line = fishing.rig.line.geometry.getAttribute('position')
  const checkLine = () => {
    expect(rod.visible).toBe(true)
    expect(new Vector3().fromBufferAttribute(line, 0).distanceTo(tip.getWorldPosition(new Vector3()))).toBeLessThan(.0001)
  }
  checkLine()
  advance(500)
  expect(state().fishing.phase).toBe('waiting')
  const relaxed = tip.position.z
  advance((fishing.controller.castState!.biteAt - .6 + .15) * 1000)
  expect(state().hint).toContain('提竿')
  expect(tip.position.z).toBeGreaterThan(relaxed)
  checkLine()
  tap(key, 100)
  expect(state().fishing.phase).toBe('lifting')
  checkLine()
  advance(500)
  expect(state().fishing.phase).toBe('catch')
  expect(control('toast').textContent).not.toContain('已放流')
  advance(1300)
  expect(state().fishing.phase).toBe('idle')
  expect(fishing.rig.root.visible).toBe(false)
}

describe('离岛风物与航行', () => {
  it('实按 E 读漂流瓶、标星，登岛揭开风车图标并呼船上甲板', () => {
    meet('松伯')
    const { bottle, scope } = islandStops
    standAt(anchor(bottle.x + .8, bottle.z))
    expect(state().action).toContain('短笺')
    tap('KeyE')
    expect(journey.quests.bottleRead).toBe(true)
    standAt(anchor(scope.x, scope.z + 1))
    tap('KeyE')
    tap('Tab')
    expect(article().querySelector('[data-clue="fruit-9"]')).toBeTruthy()
    expect(article().querySelector('[data-landmark="windmill"]')).toBeNull()
    tap('Escape')
    standAt(anchor(1180, -680))
    tap('Tab')
    expect(article().textContent).toContain('鸣砂风琴群礁')
    expect(article().querySelector('[data-landmark="windmill"]')).toBeTruthy()
    tap('Escape')
    const dock = docks[5], { x, z } = dock.berth
    standAt(anchor(dock.x, dock.bell.z))
    expect(state().action).toContain('呼船')
    tap('KeyE')
    expect(obstructed(x, 0, z)).toBe(true)
    expect(walkingSurface(x, z)).toBe(boatDeck)
    standAt({ x, z, y: boatDeck })
    tap('KeyE')
    expect(state().riding).toBe(true)
    expect(obstructed(x, 0, z)).toBe(false)
    tap('KeyW', 900)
    expect(journey.player.z).toBeGreaterThan(dock.end)
    advance(500)
    expect(state().action).toBe('跳入海中')
    tap('KeyE')
    advance(930)
    const p = journey.player
    expect(p.mode).toBe('swim')
    expect(obstructed(p.boat.x, 0, p.boat.z)).toBe(true)
    expect(distance(p, p.boat)).toBeGreaterThan(2)
    expect(walkingSurface(p.boat.x, p.boat.z)).toBe(boatDeck)
  })
  it('足汤与红薯刷新暖身，五音廊触发场景摆动和风铃提示', () => {
    meet('松伯')
    for (const site of [islandStops.bath, islandStops.potato]) {
      standAt(anchor(site.x, site.z + (site === islandStops.bath ? 0 : 1.3)))
      tap('KeyE')
      expect(state().warmShield).toBeGreaterThan(179)
      expect(control('meter').textContent).toContain('暖身 180 秒')
      expect(control('toast').textContent).toContain('180 秒')
      advance(1150)
      expect(state().warmShield).toBeLessThan(179)
    }
    const ringing = vi.spyOn(world, 'ringGallery')
    standAt(islandStops.chimes)
    tap('KeyE')
    expect(ringing).toHaveBeenCalledTimes(1)
    expect(control('toast').textContent).toContain('五声')
    ringing.mockRestore()
  })
})

describe('旅人的接话与实景联动', () => {
  function greet(name: TalkableResident) {
    standAt(journey.siteFor(name))
    tap('KeyE')
    expect(state().dialogue?.name).toBe(name)
  }
  function choose(label: string) {
    const button = [...control('choices').querySelectorAll<HTMLButtonElement>('button.reply')].find(option => option.textContent?.includes(label))
    expect(button, label).toBeTruthy()
    button!.click()
    advance()
  }
  it('首封差事可以直接出发，也能左右挑选回应，按键连聊再告别', () => {
    tap('KeyE')
    expect(document.activeElement?.className).toBe('farewell')
    tap('KeyA')
    expect(document.activeElement?.textContent).toContain('翼膜')
    tap('KeyD')
    expect(document.activeElement?.textContent).toBe('先去跑一趟')
    tap('KeyD')
    tap('KeyE')
    expect(state().dialogue.line).toContain('第一阵风')
    tap('KeyE')
    expect(state().dialogue.choices).toEqual(['好呀，再见！'])
    tap('KeyE')
    expect(state().dialogue).toBeNull()
  })
  it('复访旅人仍能深聊，借回工具后碰杯，归港拆到黑太的信', () => {
    meet('松伯')
    greet('黑太')
    const cocoa = world.scene.getObjectByName('CocoaCup')!
    expect(cocoa.visible).toBe(false)
    tap('Escape')
    greet('黑太')
    choose('开罐器落哪儿')
    expect(state().dialogue.line).toContain('阿澈')
    tap('Escape')
    greet('松伯')
    choose('替黑太借一把小开罐器')
    expect(saved().quests.canOpener).toBe(true)
    tap('Escape')
    greet('黑太')
    Object.assign(journey.player, { dew: .6, fluff: .1 })
    choose('把开罐器递给黑太')
    expect(journey.player).toMatchObject({ warmShield: 180, fluff: journey.player.capacity, dew: 0 })
    expect(cocoa.visible).toBe(true)
    tap('Escape')
    advance(800)
    expect(control('bubbles').textContent).toContain('黑太 · 捧着热可可♪')
    standAt(buildings.tower)
    tap('KeyE', 14000)
    standAt(spawn)
    expect(saved().quests.homecoming).toBe(true)
    expect(article().textContent).toContain('画着可可罐碰杯的信')
  })
  it('在茶桌前交篓时先保存合法空位，禾风平滑让步，渲染更新不会清掉栗婶占位', () => {
    greet('栗婶')
    choose('朝露茶篓')
    tap('Escape')
    standAt(anchor(teaRest.x + .55, teaRest.z - .75))
    tap('KeyE')
    expect(state().dialogue?.name).toBe('茶婶')
    choose('递上栗婶')
    const at = saved().lastSafePosition
    expect(journey.player).toMatchObject(at)
    expect(distance(at, teaRest)).toBeGreaterThanOrEqual(.95)
    expect(distance(at, teaRest)).toBeLessThan(2)
    const first = distance(avatar.root.position, teaRest)
    expect(first).toBeGreaterThanOrEqual(.95)
    expect(first).toBeLessThan(distance(at, teaRest))
    advance(210)
    expect(distance(avatar.root.position, at)).toBeLessThan(1e-5)
    journey.player.lastSafePosition = teaRest
    expect(journey.lastSafePosition).toEqual(at)
  })
  it('交篓当场移动栗婶的模型，茶屋旁可各自交谈，云婆婆能尝到头道芽', () => {
    greet('栗婶')
    choose('朝露茶篓')
    tap('Escape')
    greet('茶婶')
    choose('递上栗婶')
    expect(saved().quests).toMatchObject({ firstBuds: true, teaBasket: false })
    const kuri = world.scene.getObjectByName('Kuri')!
    expect(kuri.position).toMatchObject(teaRest)
    expect(kuri.getObjectByName('TeaCup')!.visible).toBe(true)
    const feet = new Box3().setFromObject(kuri, true).min.y
    expect(Math.abs(feet - walkingSurface(teaRest.x, teaRest.z))).toBeLessThan(.02)
    expect(obstructed(teaRest.x, teaRest.y, teaRest.z)).toBe(false)
    tap('Escape')
    greet('栗婶')
    expect(state().dialogue.line).toContain('第三块青石')
    tap('Escape')
    greet('云婆婆')
    expect(state().dialogue.line).toContain('头道芽')
  })
  it('波波的钓竿钓到港口小鱼，团子换贝；四岛花叶合笺，手账也记下只见过一面的旅人', () => {
    meet('波波')
    standAt(anchor(-26, 578), Math.PI / 2)
    catchFish('KeyF', 'harbor')
    greet('团子')
    choose('从鱼篓分一条新鲜小鱼给团子')
    tap('Escape')
    greet('猿吉')
    tap('Escape')
    standAt(buildings.shrine)
    standAt(anchor(1180, -680))
    greet('花音')
    choose('把沿途收集的四岛花叶夹进压花夹')
    tap('Escape')
    tap('Tab')
    expect(article().textContent).toContain('猫爪幸运贝')
    tap('KeyD')
    expect(article().querySelector('svg[aria-label^="群岛四季压花笺"]')).toBeTruthy()
    const guest = [...article().querySelectorAll('.notes section')].find(note => note.querySelector('h3')?.textContent === '猿吉')
    expect(guest?.querySelector('em')?.textContent).toContain('毛巾一路不歪')
    expect(saved().quests).toMatchObject({ luckyShell: true, flowersPressed: true })
  })
  it('放船才在水车边随水摇晃，捞起后消失，回到涌泉交还铃声', () => {
    const boat = world.scene.getObjectByName('BambooLeafBoat')!
    expect(boat.visible).toBe(false)
    greet('豆豆')
    choose('帮豆豆把折好的竹叶小船放进涌泉口')
    tap('Escape')
    standAt(neighbors.阿澈)
    expect(boat.visible).toBe(true)
    expect(boat.userData.noReflect).toBe(true)
    const water = channel(boat.position.x, boat.position.z, aqueductPath)
    expect(water.distance).toBeLessThan(.14)
    expect(Math.abs(water.level - boat.position.y)).toBeLessThan(.04)
    expect(distance(boat.position, neighbors.阿澈)).toBeLessThan(7)
    const before = boat.position.clone()
    advance(720)
    expect(boat.position.distanceTo(before)).toBeGreaterThan(.001)
    tap('KeyE')
    choose('水车潭里漂来一只竹叶小船！')
    expect(boat.visible).toBe(false)
    expect(state().dialogue.line).toContain('小铜铃')
    tap('Escape')
    greet('豆豆')
    choose('铜铃')
    expect(saved().quests.bellDelivered).toBe(true)
  })
  it('请五郎校焦会直接用铅笔标出遗漏的风绒露和旋风花', () => {
    greet('五郎')
    choose('远望镜')
    expect(state().dialogue.line).toContain('鸣砂风琴群礁')
    expect(saved().quests).toMatchObject({ telescope: true, keeperFocus: true })
    tap('Escape')
    tap('Tab')
    expect(article().querySelector('[data-clue="fruit-9"]')).toBeTruthy()
    expect(article().querySelectorAll('[data-clue]').length).toBeGreaterThan(flowers.length)
  })
})

describe('随身工具与邻里委托', () => {
  it('从波波处领竿，三处离岛鱼拓挂帘，提竿按键不触发跳船或交谈', () => {
    meet('松伯')
    meet('波波')
    expect(state().tools).toEqual({ sailboat: true, fishingRod: true, hagoita: false, reedFlute: true })
    expect(state().journal.pages).toEqual(['map', 'letters', 'gyotaku', 'voices'])
    for (const [index, key] of [[0, 'KeyF'], [2, 'Space']] as const) {
      const dock = docks[index]
      standAt(anchor(dock.x, dock.end - 8), Math.PI / 2)
      catchFish(key, dock.id)
      expect(state().worldStory.fisheryCurtain).toBe(false)
    }
    standAt(anchor(docks[0].x + 1, docks[0].berth.z))
    tap('KeyE')
    tap('KeyW', 2500)
    advance(2000)
    expect(state().riding).toBe(true)
    Object.assign(journey.player.boat, { x: -800, z: 1250, speed: 0 })
    journey.player.placeOnBoat()
    journey.player.snapPrevPose()
    catchFish('KeyE', 'strait')
    expect(state()).toMatchObject({ riding: true, capacity: 2, ensembleVoices: 2, fishing: { count: 3 },
      worldStory: { fisheryCurtain: true }, journal: { rewards: ['fruit-26'] } })
    expect(control('toast').textContent).toContain('和纸鱼拓满三景')
    expect(world.scene.getObjectByName('FisheryCurtain')!.visible).toBe(true)
    expect(saved().gyotaku).toMatchObject({ koi: { count: 1 }, ayu: { count: 1 }, ribbon: { count: 1 } })
    catchFish('KeyF', 'strait')
    expect(control('toast').textContent).not.toContain('满三景')
    expect(state().capacity).toBe(2)
  })
  it('茶婶赠笛后唤风，送茶撑伞，写生让墨墨移步，晚钟让港口挂上蓝风铃', () => {
    meet('松伯')
    meet('茶婶')
    expect(state().tools.reedFlute).toBe(true)
    const cue = vi.spyOn(sound, 'cue')
    tap('KeyR', 120)
    expect(cue).toHaveBeenCalledWith('flute')
    expect(state().awake).toContain(flowers[1].id)
    expect(avatar.rig.flute.visible).toBe(true)
    expect(world.windRings.count).toBeGreaterThan(0)
    cue.mockRestore()
    meet('云婆婆')
    expect(world.scene.getObjectByName('YunTea')!.visible).toBe(true)
    for (const easel of [easels[0], easels[2], easels[3]]) {
      standAt(easel)
      tap('KeyE')
      expect(state().camera.view).toBe('sketch')
      expect(vi.mocked(sound.update).mock.lastCall?.[3]?.movementFrozen).toBe(true)
      tap('Space')
    }
    expect(state().journal.sketches).toHaveLength(3)
    standAt(neighbors.墨墨)
    tap('KeyE')
    expect(state().dialogue.choices[0]).toBe('翻开写生夹')
    tap('KeyE')
    expect(world.scene.getObjectByName('Momo')!.position).toMatchObject(journey.siteFor('墨墨'))
    expect(state().nearbyNPCs).not.toContain('墨墨')
    tap('Escape')
    standAt(journey.siteFor('墨墨'))
    expect(state().nearbyNPCs).toContain('墨墨')
    meet('璃音')
    standAt(buildings.shrine)
    const bell = vi.spyOn(sound, 'callBell')
    tap('KeyE')
    expect(bell).toHaveBeenCalledWith(journey.player, buildings.shrine)
    expect(world.scene.getObjectByName('LiyinChimes')!.visible).toBe(true)
    expect(control('toast').textContent).toContain('岚山晚钟')
    expect(state()).toMatchObject({ ensembleVoices: 4, worldStory: { momoBrave: true, yunParasol: true, liyinChimes: true } })
    bell.mockRestore()
  })
  it('阿澈的六环试飞以 R 重飞，完赛点亮风车并交还滑翔控制', () => {
    standAt(neighbors.阿澈)
    tap('KeyE')
    tap('KeyE', 500)
    expect(state().minigame).toMatchObject({ kind: 'flightTrial', passed: 0, elapsed: .5 })
    tap('KeyR')
    expect(state().minigame.elapsed).toBeLessThan(.03)
    expect(state().awake).toEqual(['star-sky-1', 'star-sky-2', 'star-sky-3', 'star-sky-4', 'star-sky-5', 'star-sky-6'])
    for (let i = 0; i < 400 && !state().minigame.finished && !state().minigame.failed; i++) {
      const { player: p, minigame: { target } } = state()
      const turn = Math.atan2(target.x - p.x, p.z - target.z) - p.yaw
      const error = Math.atan2(Math.sin(turn), Math.cos(turn))
      if (Math.abs(error) > .04) tap(error > 0 ? 'KeyD' : 'KeyA', 1000 / 30)
      else advance(100)
    }
    expect(state().minigame).toMatchObject({ passed: 6, finished: true, failed: false })
    expect(state().records.flight).toBeGreaterThan(0)
    expect(world.scene.getObjectByName('AcheVane')!.visible).toBe(true)
    expect(state().awake).toContain(flowers[2].id)
    tap('KeyE')
    expect(state()).toMatchObject({ minigame: null, player: { mode: 'glide' } })
    advance(7000)
    expect(state().player.mode).toBe('walk')
  })
  it('小浪赠板，十八拍赢草帽，三页手账按焦点翻页并同步穿脱模型与存档', () => {
    meet('松伯')
    meet('波波')
    meet('茶婶')
    standAt(neighbors.小浪)
    tap('KeyE')
    expect(Object.values(state().tools).every(Boolean)).toBe(true)
    tap('KeyE')
    expect(state().minigame.kind).toBe('battledore')
    const bat = avatar.toolSocket.getObjectByName('HagoitaPaddle')!
    expect(bat.parent?.name).toBe('HandToolR')
    expect(bat.position.length()).toBe(0)
    expect(bat.visible).toBe(true)
    // Chase the moving return target with the same digital WASD and swing keys as the player.
    for (let hit = 0; hit < 18; hit++) {
      if (hit) advance(750)
      for (let frame = 0; frame < 66; frame++) {
        const { player: p, minigame: g } = state()
        if (g.incoming && g.phase >= .86) break
        if (g.incoming) {
          const dx = p.x - g.target.x + .18
          const dz = p.z - g.target.z + .28 - .11 * (g.dog.z - g.target.z)
          if (Math.abs(dx) > .12) send(dx > 0 ? 'KeyW' : 'KeyS')
          if (Math.abs(dz) > .12) send(dz > 0 ? 'KeyD' : 'KeyA')
        }
        advance(100 / 3)
        release('KeyW', 'KeyS', 'KeyA', 'KeyD')
      }
      expect(state().minigame.canSwing).toBe(true)
      tap('Space', 100)
      expect(bat.getWorldPosition(new Vector3()).distanceTo(avatar.toolSocket.getWorldPosition(new Vector3()))).toBeLessThan(1e-6)
      advance(100)
      expect(state().minigame.rally).toBe(hit + 1)
      if (hit === 9) expect(state().wearingHat).toBe(false)
    }
    expect(world.scene.getObjectByName('RallyBanner')!.visible).toBe(true)
    expect(avatar.hat.visible).toBe(true)
    tap('Escape')
    expect(bat.visible).toBe(false)
    tap('Tab')
    expect(state()).toMatchObject({ journalOpen: true, paused: true, records: { rally: 18 }, wearingHat: true })
    expect(article().dataset.page).toBe('map')
    expect(article().textContent).toContain('麦秆草帽')
    tap('KeyE')
    expect([avatar.hat.visible, state().wearingHat, saved().wearingHat]).toEqual([false, false, false])
    tap('ArrowRight')
    expect(article().dataset.page).toBe('letters')
    expect(article().textContent).toContain('球票')
    tap('KeyD')
    expect(article().dataset.page).toBe('gyotaku')
    expect(article().textContent).toContain('已拓 0 / 10 景')
    tap('ArrowRight')
    expect(article().dataset.page).toBe('voices')
    tap('ArrowRight')
    expect(article().dataset.page).toBe('map')
    expect(document.activeElement?.getAttribute('data-page')).toBe('map')
    tap('KeyE')
    expect([avatar.hat.visible, state().wearingHat, saved().wearingHat]).toEqual([true, true, true])
    tap('Tab')
    expect(state().journalOpen).toBe(false)
  }, 15000)
})

describe('四时天风圣殿与归港', () => {
  it('无支线也能奏完 13.5 秒合奏，从 460 米起飞，跨海飞行千米后落在汐见港读信', () => {
    meet('松伯')
    standAt(buildings.tower)
    expect(state()).toMatchObject({ action: '挂上四时主风铃', tools: { reedFlute: true }, player: { y: 460 } })
    const perform = vi.spyOn(sound, 'perform')
    tap('KeyE', 3500)
    expect(perform).toHaveBeenCalledWith(true, 1)
    expect(state()).toMatchObject({ camera: { view: 'panorama' }, journalOpen: false,
      performance: { full: true, voices: 1, duration: 13.5 }, worldStory: { summitChimeHung: false } })
    expect(state().render.petals).toBeGreaterThan(0)
    expect(control('direction').textContent).not.toContain('音簧')
    advance(10100)
    expect(state()).toMatchObject({ player: { mode: 'walk', y: 460 }, performance: null, journalOpen: false,
      worldStory: { summitChimeHung: true, homecoming: false } })
    expect(control('toast').textContent).toContain('主风铃已在云海唱响')
    expect(world.scene.getObjectByName('SummitChime')!.visible).toBe(true)
    expect(rig.yaw).toBeCloseTo(Math.atan2(homewardRings[0].x - journey.player.x, journey.player.z - homewardRings[0].z))
    expect(world.scene.children.filter(m => m.name.startsWith('HomewardRing') && m.visible)).toHaveLength(5)
    expect(control('toast').textContent).toContain('顺着海湾金色的风铃光标盘旋滑翔')
    perform.mockRestore()

    // Run a continuous free glide from the edge of the sanctuary over the bay.
    standAt(anchor(-20, 182), Math.PI)
    send('KeyW'); send('Space')
    for (let i = 0; i < 82; i++) advance(1000)
    release('Space', 'KeyW')
    expect(journey.player.glideDistance).toBeGreaterThan(1000)
    expect(state().worldStory.homecoming).toBe(false)
    standAt(spawn)
    expect(state()).toMatchObject({ player: { mode: 'walk' }, journalOpen: true, worldStory: { homecoming: true } })
    expect(distance(saved().lastSafePosition, spawn)).toBeLessThan(36)
    expect(saved().quests.homecoming).toBe(true)
    expect(saved().longestGlide).toBeGreaterThan(1000)
    expect(world.scene.children.filter(m => m.name.startsWith('HomewardRing') && m.visible)).toHaveLength(0)
    expect(article().dataset.page).toBe('letters')
    expect(article().textContent).toContain('欢迎回到春洲初航港')
    expect(article().textContent).toContain('今天六座岛一起替你签了收')
    expect(control('toast').textContent).toContain('欢迎回到春洲初航港')
    tap('Escape')
    advance(500)
    expect(state().journalOpen).toBe(false)
  }, 15000)
  it('E 挂铃可取消，切后台不结算，重奏后菜单传送不算归港，再步行回港只开一次书信', () => {
    meet('松伯')
    standAt(buildings.tower)
    tap('KeyE', 850)
    expect(state().performance.full).toBe(true)
    tap('Escape')
    expect(saved().quests.summitChimeHung).toBe(false)
    tap('KeyE', 11000)
    visibility(true)
    expect(state()).toMatchObject({ performance: null, journalOpen: false, worldStory: { summitChimeHung: false } })
    expect(saved().quests.summitChimeHung).toBe(false)
    visibility(false)
    tap('KeyE', 14000)
    expect(saved().quests.summitChimeHung).toBe(true)
    tap('Escape')
    control('return').click()
    advance(500)
    expect(state()).toMatchObject({ journalOpen: false, worldStory: { homecoming: false } })
    expect(saved().quests.homecoming).toBe(false)
    standAt(anchor(-708, 420), -Math.PI / 2)
    tap('KeyW', 1300)
    expect(state().journalOpen).toBe(true)
    expect(article().dataset.page).toBe('letters')
    tap('Escape')
    expect(state().journalOpen).toBe(false)
  })
})

describe('暂停、休息与重开', () => {
  it('安全回港和确认重开各重置一次动作与体力轮，取消重开不重置', () => {
    const motion = vi.spyOn(avatar, 'reset')
    const wheel = vi.spyOn(StaminaWheel.prototype, 'reset')
    try {
      tap('Escape')
      control('newJourney').click()
      control('keepSave').click()
      expect(motion).not.toHaveBeenCalled()
      expect(wheel).not.toHaveBeenCalled()
      control('return').click()
      expect(motion).toHaveBeenCalledTimes(1)
      expect(wheel).toHaveBeenCalledTimes(1)
      tap('Escape')
      control('newJourney').click()
      control('resetSave').click()
      expect(motion).toHaveBeenCalledTimes(2)
      expect(wheel).toHaveBeenCalledTimes(2)
    } finally {
      motion.mockRestore()
      wheel.mockRestore()
    }
  })
  it.each(['Escape', 'Tab', 'blur', 'conversation', 'sketch'])('空中短按被 %s 打断不会误旋尾', route => {
    const p = journey.player
    const site = route === 'conversation' ? neighbors.松伯 : route === 'sketch' ? easels[2] : spawn
    Object.assign(p, { x: site.x, z: site.z, y: site.y + 2.8, mode: 'air', grounded: 0, coyote: 0 })
    send('Space')
    advance(75)
    expect(p.pendingSpin).toBe(true)
    if (route === 'blur') window.dispatchEvent(new Event('blur'))
    else tap(route === 'conversation' || route === 'sketch' ? 'KeyE' : route)
    expect(p.pendingSpin).toBe(false)
    release('Space')
    if (route === 'sketch') expect(state().camera.view).toBe('sketch')
    else if (route !== 'blur') expect(control(route === 'Tab' ? 'journal' : route === 'Escape' ? 'menu' : route).hasAttribute('open')).toBe(true)
    if (route !== 'blur') tap('Escape')
    advance(75)
    expect(state()).toMatchObject({ dialogue: null, paused: false, camera: { view: 'follow' }, player: { spin: 0 }, fluff: 1 })
  })
  it.each(benches)('在 $name 落座可环视、切换天光，自带笛可吹奏，起身恢复移动', bench => {
    standAt(bench)
    tap('KeyE')
    expect(state().rest).toBe(bench.name)
    const yaw = state().camera.yaw
    expect(Number.isFinite(yaw)).toBe(true)
    tap('ArrowLeft', 200)
    expect(state().camera.yaw).not.toBe(yaw)
    tap('KeyR')
    expect(journey.player.song).toBeGreaterThan(0)
    tap('Tab')
    expect(state().journalOpen).toBe(false)
    tap('KeyT', 5000)
    expect(state().daylight.mood).toBe('sunset')
    tap('KeyW')
    expect(state().rest).toBeNull()
  })
  it('取消重置保留进度，确认后清空工具、鱼拓和故事，保留画风并重放开场', () => {
    meet('松伯')
    meet('波波')
    standAt(anchor(-26, 578), Math.PI / 2)
    catchFish('KeyF', 'harbor')
    tap('F1')
    const style = state().style
    tap('Escape')
    control('newJourney').click()
    control('keepSave').click()
    control('resetSave').click()
    expect(state().fishing.count).toBe(1)
    control('newJourney').click()
    control('resetSave').click()
    advance(100)
    expect(state()).toMatchObject({ style, camera: { view: 'follow' }, met: [], hasMainChime: false,
      journal: { pages: ['map', 'letters', 'gyotaku', 'voices'] }, fishing: { count: 0 }, tools: { fishingRod: false, sailboat: true } })
    tap('KeyE')
    expect(state().dialogue.name).toBe('松伯')
  })
})

describe('后台、菜单与高刷输入', () => {
  it.each(['pagehide', 'hidden'])('晴昼下 %s 立即保存不足 24 米的新格和安全坐标', how => {
    const before = saved()
    const p = journey.player
    standAt(anchor(-746, 419))
    expect(saved().revision).toBe(before.revision)
    expect(journey.charted(p)).toBe(true)
    if (how === 'pagehide') window.dispatchEvent(new Event('pagehide'))
    else visibility(true)
    expect(saved().lastSafePosition).toEqual(p.lastSafePosition)
    expect(saved().explored.length).toBeGreaterThan(before.explored.length)
    const revision = saved().revision
    window.dispatchEvent(new Event('pagehide'))
    expect(saved().revision).toBe(revision)
    if (how === 'hidden') visibility(false)
  })
  it('菜单首控件获焦，双向 Tab 保留原生行为，菜单内外均能切天光', () => {
    tap('KeyT')
    expect(state().daylight.mood).toBe('sunset')
    tap('Escape')
    expect(document.activeElement).toBe(control('menu').querySelector('button'))
    const shiftTab = () => window.dispatchEvent(new KeyboardEvent('keydown', { code: 'Tab', shiftKey: true, cancelable: true }))
    expect(send('Tab')).toBe(true)
    expect(shiftTab()).toBe(true)
    expect(state().journalOpen).toBe(false)
    tap('KeyT')
    expect(state().daylight.mood).toBe('night')
    tap('Escape')
    tap('KeyE')
    expect(send('Tab')).toBe(true)
    expect(shiftTab()).toBe(true)
    tap('Escape')
    expect(send('Tab')).toBe(false)
    expect(state().journalOpen).toBe(true)
    tap('Tab')
  })
  it('新档先关菜单恢复声音，首帧可操作并按时淡出', () => {
    tap('Escape')
    const opening = vi.spyOn(sound, 'opening')
    control('newJourney').click()
    control('resetSave').click()
    expect(opening).not.toHaveBeenCalled()
    expect(sound.state).toBe('running')
    advance(0)
    expect(state()).toMatchObject({ opening: 6, tutorialStep: 0, camera: { view: 'follow' } })
    expect(control('worldTutorialCallout').textContent).toContain('WASD')
    expect(control('hud').classList.contains('compact')).toBe(false)
    expect(control('meter').classList.contains('quiet')).toBe(false)
    advance(3100)
    expect(control('meter').classList.contains('quiet')).toBe(true)
    expect(control('hud').classList.contains('compact')).toBe(false)
    advance(1500)
    expect(control('hud').classList.contains('compact')).toBe(true)
    opening.mockRestore()
  })
  it('滑翔吹笛仍展翼，Shift + S 拉升，同一时刻重复绘制不丢风痕', () => {
    journey.meet('阿澈')
    standAt(anchor(-20, 182), Math.PI)
    send('KeyW'); send('Space')
    for (let i = 0; i < 20; i++) advance(100)
    send('ShiftLeft')
    for (let i = 0; i < 15; i++) advance(100)
    for (let i = 0; i < 24; i++) advance(1000 / 144)
    tap('KeyR')
    expect(journey.player.song).toBeGreaterThan(0)
    expect(avatar.rig.flute.visible).toBe(false)
    expect(avatar.state.wing).toBeGreaterThan(.98)
    for (const side of ['L', 'R']) {
      const trail = avatar.root.getObjectByName('Wingtip' + side)!
      expect(trail.visible).toBe(true)
      for (let i = 0; i < 16; i++) { advance(1000 / 240); advance(0) }
      expect(trail.visible).toBe(true)
    }
    release('KeyW')
    send('KeyS')
    advance(300)
    expect(journey.player.vy).toBeGreaterThan(0)
    release('KeyS', 'Space', 'ShiftLeft')
  }, 15000)
  it('七声部全景使用两批共享矩阵的风种与光晕', () => {
    journey.meet('松伯')
    Object.assign(journey.quests, { rallyBanner: true, fisheryCurtain: true, momoBrave: true,
      acheVane: true, liyinChimes: true, yunParasol: true })
    standAt(buildings.tower)
    const perform = vi.spyOn(sound, 'perform')
    tap('KeyE', 3400)
    expect(perform).toHaveBeenCalledWith(true, 7)
    const [a, b] = ['FestivalSeeds', 'FestivalHalos'].map(name => world.scene.getObjectByName(name) as import('three').InstancedMesh)
    expect([a.count, b.count, a.visible, b.visible]).toEqual([32, 32, true, true])
    expect(a.instanceMatrix).toBe(b.instanceMatrix)
    expect(state().render.petals).toBe(1800)
    perform.mockRestore()
    tap('Escape')
  })
})

describe('实模握持与离港', () => {
  it('手腕定位匹配预测球拍，扫拍过程中拍心与轨迹重合', async () => {
    const { paddleAngle, wrist } = await import('../src/game/activities')
    standAt(neighbors.小浪)
    tap('KeyE')
    tap('KeyE')
    const bat = avatar.toolSocket.getObjectByName('HagoitaPaddle')!
    advance(1200)
    const errors: number[] = []
    send('Space')
    for (let i = 0; i < 24; i++) {
      advance(1000 / 120)
      const hand = wrist(journey.player)
      const angle = paddleAngle(.31 - (i + 1) / 120)
      const predicted = new Vector3(hand.x - .57 * Math.sin(angle), hand.y + .57 * Math.cos(angle), hand.z)
      const actual = bat.localToWorld(new Vector3(0, .57, 0))
      errors.push(predicted.distanceTo(actual))
    }
    release('Space')
    console.info('拍心预测最大误差（米）', Math.max(...errors))
    expect(Math.max(...errors)).toBeLessThan(.03)
    tap('Escape')
  })
  it('离港前段保持划桨，倒船时左右掌随桨柄运动', () => {
    const p = journey.player
    journey.meet('松伯')
    journey.meet('茶婶')
    Object.assign(p.boat, { x: -800, z: 1250, yaw: 0 })
    Object.assign(p, { x: -800, y: 0, z: 1250, mode: 'swim' })
    p.playFlute()
    expect(p.boardBoat()).toBe(true)
    expect(p.song).toBe(0)
    send('KeyW')
    advance(400)
    expect(p.boat.speed).toBeGreaterThan(6.5)
    expect(state().boat.sailing).toBe(false)
    advance(200)
    expect(state().boat.sailing).toBe(true)
    release('KeyW')
    send('KeyS')
    for (let i = 0; i < 20; i++) advance(100)
    const phases = new Set<number>(), errors: number[] = []
    for (let i = 0; i < 50; i++) {
      advance(40)
      expect(p.boat.sailing).toBe(false)
      expect(p.boat.speed).toBeLessThan(-6.5)
      phases.add(world.skiffState.paddlePhase)
      for (const side of ['L', 'R'] as const) {
        const socket = avatar.rig.bones['HandTool' + side]
        errors.push(socket.getWorldPosition(new Vector3()).distanceTo(world.skiffState.grips[side]))
      }
    }
    console.info('倒船握桨最大误差（米）', Math.max(...errors))
    expect(phases.size).toBe(50)
    expect(Math.max(...errors)).toBeLessThan(.03)
    release('KeyS')
  })
  it('从外海驾船驶入泊位会庆祝，停在码头不重复触发', () => {
    journey.meet('松伯')
    standAt(buildings.tower)
    tap('KeyE', 14000)
    const p = journey.player
    Object.assign(p.boat, { x: docks[0].berth.x, z: docks[0].end + 16, yaw: 0 })
    Object.assign(p, { x: p.boat.x, y: 0, z: p.boat.z, mode: 'swim' })
    expect(p.boardBoat()).toBe(true)
    tap('KeyW', 2400)
    expect(state()).toMatchObject({ riding: true, journalOpen: true, worldStory: { homecoming: true } })
    tap('Escape')
    advance(250)
    expect(state().journalOpen).toBe(false)
  })
  it('垂钓时 F 留给鱼竿，R 也能独立吹笛', () => {
    journey.meet('波波')
    standAt(anchor(-26,578), Math.PI / 2)
    tap('KeyF')
    expect(fishing.controller.active).toBe(true)
    expect(journey.player.song).toBe(0)
    tap('KeyR')
    expect(journey.player.song).toBeGreaterThan(1)
    expect(fishing.controller.active).toBe(true)
    tap('Escape')
  })
  it('成功抛竿取消笛曲与声波，收竿后不恢复旧姿势', () => {
    journey.meet('波波')
    journey.meet('茶婶')
    standAt(anchor(-26, 578), Math.PI / 2)
    tap('KeyR')
    expect(journey.player.song).toBeGreaterThan(0)
    tap('KeyF')
    expect(fishing.controller.active).toBe(true)
    expect(journey.player.song).toBe(0)
    tap('Escape')
    expect(journey.player.song).toBe(0)
  })
  it('v3.0 引路风与夏云寄声录从首秒可用，三大原生 1x 日系画风切换，P 键开启和纸写生相机，W+S 空中优先拉升', () => {
    expect(state().tools.reedFlute).toBe(true)
    standAt(anchor(-26, 550))
    tap('KeyR')
    expect(state().journal.recordedVoices).toContain('voice-harbor-bell')
    expect(state().journal.pages).toContain('voices')
    tap('Tab')
    expect(state().journalOpen).toBe(true)
    const voiceBtn = [...control('journal').querySelectorAll<HTMLButtonElement>('nav button')].find(b => b.dataset.page === 'voices')!
    expect(voiceBtn).toBeTruthy()
    voiceBtn.click()
    const playBtn = control('journal').querySelector<HTMLButtonElement>('[data-play-voice="voice-harbor-bell"]')!
    expect(playBtn).toBeTruthy()
    const beforePreviewScheduled = state().audio.scheduled
    playBtn.click()
    expect(state().audio.state).toBe('running')
    expect(state().audio.scheduled).toBeGreaterThan(beforePreviewScheduled)
    tap('Escape')
    expect(state().journalOpen).toBe(false)

    // 2. F1 cycles 3 pure full-res (scale 1) Japanese painterly styles (order-independent under test shuffle)
    const initialStyle = state().style.id
    const visitedStyles = [initialStyle]
    expect(state().style.scale).toBe(1)
    for (let i = 0; i < 3; i++) {
      tap('F1')
      expect(state().style.scale).toBe(1)
      visitedStyles.push(state().style.id)
    }
    expect(visitedStyles[3]).toBe(initialStyle)
    expect(new Set(visitedStyles)).toEqual(new Set(['gouache', 'ukiyoe', 'washi']))

    // 3. KeyP opens and closes Washi Photo Camera cleanly
    tap('KeyP')
    expect(state()).toMatchObject({ photoActive: true, paused: true, camera: { view: 'photo' } })
    tap('KeyP')
    expect(state()).toMatchObject({ photoActive: false, paused: false, camera: { view: 'follow' } })

    // 4. Holding W + Shift + S simultaneously in glide prioritizes pull-up flare over dive
    standAt(anchor(-20, 182), Math.PI)
    send('KeyW')
    send('Space')
    advance(1500)
    send('ShiftLeft')
    advance(1500)
    const low = journey.player.y
    send('KeyS') // W and ShiftLeft are STILL held!
    for (let i = 0; i < 12; i++) advance(50)
    expect(journey.player.y).toBeGreaterThan(low + .5)
    release('KeyW', 'KeyS', 'ShiftLeft', 'Space')

    // 5. Gamepad can open and exit menu, journal, and photo camera cleanly without getting stuck
    const makePad = (buttons: number[], axes = [0, 0, 0, 0]) => [{
      index: 0, connected: true, id: 'xbox', axes,
      buttons: Array.from({ length: 16 }, (_, i) => ({ pressed: buttons.includes(i), value: buttons.includes(i) ? 1 : 0 })),
    }] as unknown as Gamepad[]
    let activePad: Gamepad[] = []
    Object.defineProperty(navigator, 'getGamepads', { configurable: true, value: () => activePad })
    const pressPad = (btn: number) => { activePad = makePad([btn]); advance(30); activePad = makePad([]); advance(30) }
    pressPad(9) // Start -> open menu
    expect(control('menu').hasAttribute('open')).toBe(true)
    pressPad(9) // Start -> close menu
    expect(control('menu').hasAttribute('open')).toBe(false)
    pressPad(8) // Back -> open journal
    expect(state().journalOpen).toBe(true)
    pressPad(1) // B -> close journal
    expect(state().journalOpen).toBe(false)
    pressPad(10) // L3 -> open photo camera
    expect(state().photoActive).toBe(true)
    pressPad(1) // B -> close photo camera
    expect(state().photoActive).toBe(false)

    // 6. v2.6 Gamepad B casts fishing rod cleanly on frame 1 without self-cancelling
    journey.tools.fishingRod = true
    standAt({ x: docks[0].x, y: 1.32, z: docks[0].end - 1.2 }, Math.PI)
    activePad = makePad([1]) // B -> cast!
    advance(30)
    expect(state().fishing.phase).not.toBe('idle')
    activePad = makePad([])
    advance(30)
    tap('Escape')
    expect(state().fishing.phase).toBe('idle')

    // 7. v2.6 Bench sitting recovers stamina/dew and opens KeyP photo camera directly from bench
    standAt(benches[0], benches[0].yaw)
    journey.player.fluff = .2
    journey.player.dew = .5
    tap('KeyE')
    expect(state().rest).toBe(benches[0].name)
    advance(600)
    expect(journey.player.fluff).toBeGreaterThan(.8)
    expect(journey.player.dew).toBeLessThan(.4)
    tap('KeyP')
    expect(state()).toMatchObject({ photoActive: true, rest: benches[0].name })
    tap('KeyP')
    expect(state().photoActive).toBe(false)
    tap('KeyE')
    expect(state().rest).toBeNull()

    // 8. v2.6 4-mood KeyT cycle includes dawn ('朝雾清晓') & recordedVoices flows into summit perform()
    const seenMoods = new Set([state().daylight.mood])
    for (let i = 0; i < 4; i++) { tap('KeyT'); seenMoods.add(state().daylight.mood) }
    expect(seenMoods).toEqual(new Set(['day', 'sunset', 'night', 'dawn']))
    journey.hasMainChime = true
    standAt(buildings.tower, 0)
    const performSpy = vi.spyOn(sound, 'perform')
    tap('KeyE', 200)
    expect(performSpy).toHaveBeenCalledWith(true, journey.ensembleVoices, journey.recordedVoices)
    tap('Escape')

    // 9. v2.7 Regatta Gamepad B exits race cleanly instead of casting fishingRod & freezing race timer
    journey.tools.sailboat = true
    journey.tools.fishingRod = true
    journey.hooks.play?.('regatta')
    expect(state().minigame?.kind).toBe('regatta')
    pressPad(1) // B -> exit regatta!
    expect(state().minigame).toBeNull()
    expect(state().fishing.phase).toBe('idle')

    // 10. v2.7 Photo camera Gamepad LB cycles painterly style once & refreshes toolbar without changing FOV
    pressPad(10) // L3 -> open photo camera
    expect(state().photoActive).toBe(true)
    const styleBeforeLb = state().style.name
    const fovBeforeLb = document.querySelector('.photo-camera output')?.textContent
    pressPad(4) // LB -> cycle style once
    const styleAfterLb = state().style.name
    expect(styleAfterLb).not.toBe(styleBeforeLb)
    expect(document.querySelector('[data-photo="style"] span')?.textContent).toBe(styleAfterLb)
    expect(document.querySelector('.photo-camera output')?.textContent).toBe(fovBeforeLb)
    pressPad(1) // B -> close photo camera
    expect(state().photoActive).toBe(false)

    // 11. v2.7 Menu range slider responds to Gamepad D-pad Left/Right without losing focus
    pressPad(9) // Start -> open menu
    const volSlider = control('volume') as HTMLInputElement
    volSlider.focus()
    const startVol = Number(volSlider.value)
    pressPad(15) // D-pad Right -> +5
    expect(document.activeElement).toBe(volSlider)
    expect(Number(volSlider.value)).toBe(Math.min(100, startVol + 5))
    pressPad(9) // close menu

    // Analog wading on the mirror causeway and in the winter hot stream.
    const footSpy = vi.spyOn(sound, 'stepFoot')
    const rippleMesh = world.scene.getObjectByName('MotionRippleRings') as { count: number } | undefined
    standAt(spawn)
    activePad = makePad([], [0, -.25, 0, 0])
    for (let i = 0; i < 28; i++) advance(25)
    activePad = makePad([])
    expect(footSpy.mock.calls.some(([surface]) => surface === 'water')).toBe(false)
    expect(rippleMesh?.count ?? 0).toBe(0)
    for (const stick of [.25, .4] as const) {
      for (const [sx, sz, yaw] of [[-60, 940, Math.PI], [-112, -886, Math.PI]] as const) {
        advance(800) // allow previous ripples to decay cleanly
        footSpy.mockClear()
        standAt({ x: sx, y: walkingSurface(sx, sz), z: sz }, yaw)
        activePad = makePad([], [0, -stick, 0, 0])
        let waterFootsteps = 0, matchedRipples = 0, preStepRipples = 0
        for (let i = 0; i < (stick > .3 ? 28 : 56) && waterFootsteps < 2; i++) {
          const before = footSpy.mock.calls.filter(([surface]) => surface === 'water').length
          const beforeRings = rippleMesh?.count ?? 0
          advance(25)
          const after = footSpy.mock.calls.filter(([surface]) => surface === 'water').length
          const afterRings = rippleMesh?.count ?? 0
          if (after === 0 && afterRings > 0) preStepRipples++
          if (after > before) {
            const stepsNow = after - before
            waterFootsteps += stepsNow
            if (afterRings - beforeRings === 2 * stepsNow) matchedRipples += stepsNow
          }
        }
        activePad = makePad([])
        expect(preStepRipples).toBe(0)
        expect(waterFootsteps).toBeGreaterThan(0)
        expect(matchedRipples).toBe(waterFootsteps)
      }
    }
    for (const [cx, cz] of [
      [-60, 1030], [-240, 711], [-800, 1300],
    ] as const) {
      standAt({ x: cx, y: walkingSurface(cx, cz), z: cz }, 0)
      expect(state().player.mode).toBe('swim')
    }
    footSpy.mockRestore()

    Object.defineProperty(navigator, 'getGamepads', { configurable: true, value: undefined })
  }, 15000)
})

describe('四季主循环与舒适度', () => {
  it('首帧即可前行，菜单保存镜头、视野及稳像点，重开只重置旅程', () => {
    expect(state()).toMatchObject({version:'3.1.0',tutorialStep:0,tutorialCompleted:false,surfing:false,koiDrafting:false})
    expect(state().coordinates).toContain('±2400')
    expect(Number.isFinite(state().cameraPitchDeg)).toBe(true)
    const start=journey.player.x
    tap('KeyW',250)
    expect(journey.player.x).toBeGreaterThan(start+.2)
    control('worldTutorialRibbon').querySelector('button')!.click()
    expect(state().tutorialCompleted).toBe(true)
    tap('Escape')
    const choose=(id:string,value:string)=>control(id).querySelector<HTMLButtonElement>(`button[value="${value}"]`)!.click()
    choose('antiVimsButtons','off')
    choose('fovButtons','64')
    control('centerAnchorToggle').click()
    expect(saved().comfortSettings).toEqual({baseFov:64,antiVimsEnabled:false,centerAnchorDot:true})
    expect(state().comfort).toEqual(saved().comfortSettings)
    expect(control('worldTutorialCenterAnchor').hidden).toBe(false)
    control('newJourney').click()
    control('resetSave').click()
    advance(0)
    expect(state()).toMatchObject({tutorialStep:0,tutorialCompleted:false,comfort:{baseFov:64,centerAnchorDot:true}})
    expect(journey.player.prevX).toBe(spawn.x)
    tap('Escape')
    choose('antiVimsButtons','on')
    choose('fovButtons','52')
    expect(rig.camera.fov).toBe(52)
    choose('fovButtons','58')
    control('centerAnchorToggle').click()
    tap('Escape')
  })
  it.each(['KeyF','KeyR'])('%s 初航未领竿也能唤醒风车，声呐指向未拾取的母樱树龛', key => {
    const echo=vi.spyOn(sound,'playSecretSonarEcho')
    standAt(anchor(-650,420))
    tap(key)
    expect(journey.player.awake.has('flower-1')).toBe(true)
    expect(journey.player.song).toBeGreaterThan(1)
    expect(echo).toHaveBeenCalledTimes(1)
    const [dx,dz,,midi]=echo.mock.calls[0]
    expect(dx).toBeCloseTo(10,1)
    expect(dz).toBeCloseTo(-16,1)
    expect(midi).toBe(76)
    expect(control('worldTutorialSonar').hidden).toBe(false)
    expect(control('worldTutorialSonar').textContent).toContain('母樱')
    echo.mockRestore()
  })
  it('在雪岳落脚使用踏雪声，远离钓点持竿仍可按 F 吹笛', () => {
    journey.meet('波波')
    const foot = vi.spyOn(sound,'stepFoot')
    standAt(anchor(-40,-1272),Math.PI / 2)
    send('KeyW')
    for(let i=0;i<10;i++) advance(50)
    release('KeyW')
    expect(foot.mock.calls.some(([surface])=>surface==='snow')).toBe(true)
    foot.mockRestore()
    standAt(anchor(-650,420))
    tap('KeyF')
    expect(fishing.controller.active).toBe(false)
    expect(journey.player.awake.has('flower-1')).toBe(true)
  })
})
