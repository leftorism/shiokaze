import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import * as THREE from 'three'
import html from '../index.html?raw'
import { Expedition, saveKey } from '../src/game/expedition'
import { AnglingController, eligibleGyotakuSpecies, findCastTarget, GYOTAKU_SPECIES, restoreGyotakuRecords } from '../src/game/anglingAndGyotaku'
import { createFireworksShow, createPhotoMode, createPhotoPoser, earnedStamps, FESTIVAL_SAVE_KEY, STAMP_RALLY_24, type PhotoRenderer } from '../src/game/festivalExtras'
import { PlayerPhysics } from '../src/player/playerPhysics'
import { squirrelAvatar } from '../src/player/squirrelAvatar'
import { islanders } from '../src/entities/npcs'
import { ShadowCamera } from '../src/render/pixelRenderer'
import { daylight, DaylightController } from '../src/world/daylightMoods'
import { benches, buildings, seaGate, spawn, sunbeams, walkingSurface } from '../src/world/islandLayout'
import { batch, cluster } from '../src/world/model'
import { buildWorld } from '../src/world/worldBuilder'
import { advance, browser, control, journey, send, state, tabs, tap, useSession } from './sessionHarness'

describe('正式版单键旅程', () => {
  const values = new Map<string, string>()
  const storage = {
    getItem: vi.fn((key: string) => values.get(key) ?? null),
    setItem: vi.fn((key: string, data: string) => { values.set(key, data) }),
    removeItem: vi.fn((key: string) => { values.delete(key) }),
  }
  const load = (clock?: DaylightController) => new Expedition(new PlayerPhysics(), clock)
  const stored = () => JSON.parse(values.get(saveKey)!)
  beforeEach(() => {
    values.clear()
    vi.clearAllMocks()
    vi.stubGlobal('localStorage', storage)
  })
  afterEach(() => vi.unstubAllGlobals())

  it('首次读取空槽不写盘，首次保存生成旅程号及版本 1', () => {
    const trip = load()
    expect(trip.corrupt).toBe(false)
    expect(values.size).toBe(0)
    expect(trip.save()).toBe(true)
    expect(stored()).toMatchObject({ runId: expect.any(String), revision: 1, festival: { read: [], stamps: [] } })
  })
  it('旧双键首次读取即合并，去重过滤无效绘马与印章，副键不再复活', () => {
    values.set(saveKey, JSON.stringify({ rewards: ['reed'] }))
    values.set(FESTIVAL_SAVE_KEY, JSON.stringify({ read: ['oar', 'oar', 'bad'], stamps: ['sail', 'bad'],
      wish: { rack: 'summit', wish: 'rest' } }))
    const t = load()
    expect([...values.keys()]).toEqual([saveKey])
    expect(stored()).toMatchObject({ rewards: ['reed'], festival: { read: ['oar'], stamps: ['sail'], wish: { wish: 'rest' } } })
    expect(storage.setItem).toHaveBeenCalledOnce()
    values.set(FESTIVAL_SAVE_KEY, '{')
    expect(load().festival.toJSON()).toEqual(t.festival.toJSON())
    expect(load().corrupt).toBe(false)
  })
  it('挂愿和盖章只提交一次完整快照，写满后不推进版本，重试能一起保存', () => {
    const t = load()
    t.grant('reed')
    const before = values.get(saveKey)
    storage.setItem.mockImplementationOnce(() => { throw Error('quota') })
    t.festival.hangWish('shrine', 'company')
    expect(values.get(saveKey)).toBe(before)
    expect(t.festival.saved).toBe(false)
    expect(t.revision).toBe(1)
    t.festival.readPlaque('oar')
    expect(stored()).toMatchObject({ revision: 2, rewards: ['reed'], festival: {
      read: ['oar'], wish: { rack: 'shrine', wish: 'company' }, stamps: ['wish'] } })
    expect(storage.setItem.mock.calls.every(([k]) => k === saveKey)).toBe(true)
  })
  it('迁移写入失败时完整保留两旧键，不删除副键', () => {
    values.set(saveKey, '{}')
    values.set(FESTIVAL_SAVE_KEY, '{"read":["oar"]}')
    const before = new Map(values)
    storage.setItem.mockImplementationOnce(() => { throw Error('quota') })
    const t = load()
    expect(t.saved).toBe(false)
    expect(values).toEqual(before)
    expect(t.save()).toBe(true)
    expect(stored().festival.read).toEqual(['oar'])
  })
  it('同旅程较旧标签页的常规奖励和绘马均不能回滚进度', () => {
    const a = load()
    a.save()
    const b = load()
    a.grant('reed')
    const latest = values.get(saveKey)
    b.festival.readPlaque('tea')
    b.grant('hat')
    expect(b.stale).toBe(true)
    expect(b.saveWarning).toContain('刷新')
    expect(values.get(saveKey)).toBe(latest)
  })
  it('另一页新旅程只写一次，版本回到 1，旧页即使版本高也不能复活', () => {
    const a = load()
    a.grant('reed')
    a.festival.hangWish('summit', 'rest')
    const b = load()
    storage.setItem.mockClear()
    b.newJourney()
    expect(storage.setItem).toHaveBeenCalledOnce()
    expect(stored()).toMatchObject({ revision: 1, rewards: [], festival: { read: [], stamps: [] } })
    expect(b.runId).not.toBe(a.runId)
    expect(a.save()).toBe(false)
    expect(load().festival.wish).toBeUndefined()
    expect(load().hasCopperReed).toBe(false)
  })
  it('显式重开写入失败后，自动保存不会把旧旅程改成半个新档', () => {
    const t = load()
    t.grant('reed')
    t.festival.hangWish('summit', 'courage')
    const before = values.get(saveKey)
    storage.setItem.mockImplementationOnce(() => { throw Error('quota') })
    t.newJourney()
    expect(t.saveWarning).toContain('新旅程未能保存')
    expect(t.save()).toBe(false)
    expect(values.get(saveKey)).toBe(before)
    expect(load().hasCopperReed).toBe(true)
    t.newJourney()
    expect(stored()).toMatchObject({ revision: 1, festival: { stamps: [], read: [] }, rewards: [] })
  })
  it('同时打开空档只有首次提交者可继续保存，删档后禁止旧页回填', () => {
    const a = load(), b = load()
    a.save()
    expect(b.save()).toBe(false)
    values.delete(saveKey)
    expect(a.save()).toBe(false)
    expect(values.size).toBe(0)
  })
  it.each(['{', 'null', '[]', '{"revision":-1}', ''])('损坏原档 %j 只允许显式重置', raw => {
    values.set(saveKey, raw)
    const t = load()
    t.grant('reed')
    expect(t.saveWarning).toContain('读取异常')
    expect(t.corrupt).toBe(true)
    expect(values.get(saveKey)).toBe(raw)
    expect(storage.setItem).not.toHaveBeenCalled()
    t.newJourney()
    expect(t.corrupt).toBe(false)
    expect(stored()).toMatchObject({ revision: 1, rewards: [] })
  })
  it('读取报错即使重试时恢复权限也不自动覆盖', () => {
    storage.getItem.mockImplementationOnce(() => { throw Error('privacy') })
    const t = load()
    expect(t.save()).toBe(false)
    expect(t.corrupt).toBe(true)
    expect(storage.setItem).not.toHaveBeenCalled()
  })
  it('存档在运行中被破坏也保留原文', () => {
    const t = load()
    t.save()
    values.set(saveKey, '{')
    expect(t.save()).toBe(false)
    expect(t.corrupt).toBe(true)
    expect(values.get(saveKey)).toBe('{')
  })
  it('自然流转重载后亮度、方向及继续演进逐步一致', () => {
    const a = new DaylightController(), b = new DaylightController()
    const t = load(a)
    a.setAuto(true)
    t.autoDaylight = true
    for (let i = 0; i < 1364; i++) a.step(.1)
    t.save()
    load(b)
    expect(a.snapshot()).toEqual(b.snapshot())
    for (let i = 0; i < 2500; i++) { a.step(.1); b.step(.1) }
    expect(b.state.sunDirection.distanceTo(a.state.sunDirection)).toBeLessThan(1e-10)
    expect(b.mood).toBe('sunset')
  })
  it('打断过渡后恢复相同混色，拒绝负数、异常权重和无效相位', () => {
    const a = new DaylightController(), b = new DaylightController()
    a.setMood('sunset')
    for (let i = 0; i < 22; i++) a.step(.1)
    a.setMood('night')
    a.step(.1)
    expect(b.restore(a.snapshot())).toBe(true)
    expect(b.state.skyTop.equals(a.state.skyTop)).toBe(true)
    for (const invalid of [{ elapsed: -1 }, { from: [0, 2, -1] }, { duration: 3000 }, { target: 'snow' }])
      expect(b.restore({ ...a.snapshot(), ...invalid })).toBe(false)
    expect(b.snapshot()).toEqual(a.snapshot())
  })
})

describe('终审输入路由与即时成就', () => {
  useSession()
  beforeEach(() => {
    if (state().journalOpen || state().minigame || state().festival.photo.active || state().rest || state().fishing.phase !== 'idle') tap('Escape')
    if (!control('menu').open) tap('Escape')
    control('newJourney').click()
    control('resetSave').click()
    tap('Space')
    advance(160)
  })
  it('抛竿立即收笛，抛竿、等待、咬钩、放流均锁住两按钮、Tab、T、P', () => {
    const p = journey.player
    p.yaw = Math.PI
    p.playFlute()
    tap('KeyF')
    expect(p.song).toBe(0)
    for (const phase of ['casting', 'waiting', 'biting', 'catch']) {
      if (phase === 'waiting') advance(600)
      if (phase === 'biting') for (let n = 0; n < 40 && state().fishing.phase !== 'biting'; n++) advance(100)
      if (phase === 'catch') tap('KeyE')
      expect(state().fishing.phase).toBe(phase)
      for (const id of ['journalButton', 'menuButton']) {
        expect(control(id).hidden).toBe(true)
        control(id).click()
      }
      expect(send('Tab')).toBe(false)
      tap('KeyT')
      tap('KeyP')
      expect(state()).toMatchObject({ paused: false, daylight: { mood: 'day' }, fishing: { phase } })
    }
    tap('Escape')
    control('menuButton').click()
    expect(control('menu').open).toBe(true)
  })
  it('滑翔时无效 F 不打断 Space 或 W，经过宽限期仍在滑翔', () => {
    const p = journey.player
    Object.assign(p, { mode: 'air', y: 80, vy: -1, coyote: 0, grounded: 0 })
    send('Space')
    send('KeyW')
    advance(350)
    expect(p.mode).toBe('glide')
    const held = p.held
    tap('KeyF')
    advance(700)
    expect(p.mode).toBe('glide')
    expect(p.held).toBeGreaterThan(held + .65)
    send('Space', 'keyup')
    send('KeyW', 'keyup')
  })
  it('背向水面跑步时按 F 仍保持奔跑', () => {
    send('ShiftLeft')
    send('KeyW')
    advance(470)
    const before = journey.player.z
    tap('KeyF')
    advance(410)
    expect(state().fishing.phase).toBe('idle')
    expect(journey.player.z).toBeLessThan(before - 2)
    send('KeyW', 'keyup')
    send('ShiftLeft', 'keyup')
  })
  it('长椅清焦点，拦截 Tab、按钮与 Enter，起身恢复 HUD', () => {
    control('menuButton').focus()
    Object.assign(journey.player, benches[1])
    tap('KeyE')
    expect(control('hud').inert).toBe(true)
    expect(document.activeElement).toBeUndefined()
    expect(send('Tab')).toBe(false)
    control('menuButton').click()
    control('journalButton').click()
    tap('Enter')
    expect(state().paused).toBe(false)
    tap('KeyE')
    expect(control('hud').inert).toBe(false)
  })
  it.each(['return', 'resetSave'])('%s 在遗留长椅状态下替换玩家也不会把 W 送回旧座位', id => {
    Object.assign(journey.player, benches[3])
    tap('KeyE')
    expect(state().rest).toBeTruthy()
    control('menu').showModal()
    if (id === 'resetSave') control('newJourney').click()
    control(id).click()
    if (id === 'resetSave') tap('Space')
    tap('KeyW', 100)
    expect(state().rest).toBeNull()
    expect(control('hud').inert).toBe(false)
    expect(Math.abs(journey.player.z - spawn.z)).toBeLessThan(1)
  })
  it('第四张诗笺即盖印，无需解谜', () => {
    for (const id of [1, 2, 3, 4] as const) journey.almanac.clues.add(id)
    advance()
    expect(journey.almanac.solved.size).toBe(0)
    expect(journey.festival.stamps.has('poems')).toBe(true)
  })
  it('完整合奏在贺卡 showModal 当刻已盖好初奏与共鸣两印', () => {
    const book = control('journal')
    let atOpen: string[] = []
    const opened = vi.spyOn(book, 'showModal').mockImplementationOnce(() => {
      atOpen = [...journey.festival.stamps]
      book.open = true
    })
    journey.grant('reed')
    Object.assign(journey.player, buildings.tower)
    advance(200)
    tap('KeyR', 15100)
    expect(atOpen).toEqual(expect.arrayContaining(['summit', 'resonance']))
    expect(control('article').innerHTML).toContain('夏云寄声')
    tabs[5].click()
    expect(control('article').innerHTML).toContain('四岛风铃大共鸣御朱印')
    opened.mockRestore()
  })
  it('飞越与离地过高不盖泡汤章，步入池心才盖', () => {
    const p = journey.player
    Object.assign(p, buildings.bath, { y: buildings.bath.y + 8, mode: 'glide' })
    advance(0)
    expect(journey.festival.stamps.has('bath')).toBe(false)
    p.mode = 'walk'
    advance(0)
    expect(journey.festival.stamps.has('bath')).toBe(false)
    p.y = buildings.bath.y
    advance(0)
    expect(journey.festival.stamps.has('bath')).toBe(true)
  })
  it('停船与临界速度不扬帆，倒船超过 1 m/s 才盖章', () => {
    tap('KeyE')
    const p = journey.player
    expect(p.riding).toBe(true)
    p.boat.speed = 1
    advance(0)
    expect(journey.festival.stamps.has('sail')).toBe(false)
    p.boat.speed = -1.01
    advance(0)
    expect(journey.festival.stamps.has('sail')).toBe(true)
  })
  it('长椅暗房的退出按钮按 Enter 不拦截原生点击，Tab 仍被拦截', () => {
    Object.assign(journey.player, benches[0])
    tap('KeyE')
    tap('KeyP')
    expect(state().festival.photo.active).toBe(true)
    const bar = control('body').children.at(-1)!.children.at(-1)!
    const exit = bar.children.at(-1)!
    exit.focus()
    const enter = Object.assign(new Event('keydown', { cancelable: true }), { code: 'Enter' })
    Object.defineProperty(enter, 'target', { value: exit })
    expect(browser.dispatchEvent(enter)).toBe(true)
    expect(send('Tab')).toBe(false)
    exit.click()
    expect(state().festival.photo.active).toBe(false)
    expect(state().rest).toBe(benches[0].name)
  })
  it('羽子板开赛后气泡全隐，小浪加油语进入计分板', () => {
    Object.assign(journey.player, buildings.court)
    tap('KeyE')
    expect(state().minigame.kind).toBe('battledore')
    expect(control('score').innerHTML).toContain('准备，接好啦！')
    expect(control('bubbles').children).toHaveLength(15)
    expect(control('bubbles').children.every(node => node.hidden)).toBe(true)
  })
  it('自然流转在页面退出时写入当前相位', () => {
    tap('Escape')
    control('moods').children[3].click()
    tap('Escape')
    advance(1750)
    browser.dispatchEvent(new Event('pagehide'))
    expect(JSON.parse(localStorage.getItem(saveKey)!).daylightPhase).toEqual(daylight.snapshot())
  })
})

describe('物理判定、镜头和发行画面', () => {
  it('光柱只认可滑翔，不认可起跳或坠落', () => {
    const beam = sunbeams[0]
    const p = { x: beam.x + .23 * 10, y: beam.y + 10, z: beam.z, settled: false }
    expect(earnedStamps({ player: { ...p, mode: 'air' } })).toEqual([])
    expect(earnedStamps({ player: { ...p, mode: 'glide' } })).toEqual(['sun'])
  })
  it('同一发花火在山背秘湾被挡住，在防波堤清晰可见', () => {
    const fire = createFireworksShow(new THREE.Scene())
    const eye = new THREE.PerspectiveCamera(55, 16 / 9, .1, 900)
    fire.update(2, 'night')
    for (const [x, y, z, visible] of [[0, 5, -119, false], [-11, 4, 68, true]] as const) {
      eye.position.set(x, y, z)
      eye.lookAt(-56, 128, 123)
      expect(fire.visibleFrom(eye)).toBe(visible)
    }
    fire.dispose()
  })
  it.each([[190, 190], [0, -34]])('摄影向下环绕 (%i,%i) 不穿海面或山体', (x, z) => {
    const camera = new THREE.PerspectiveCamera()
    const y = Math.max(0, walkingSurface(x, z)) + 1
    camera.position.set(x, y, z + 6)
    const mode = createPhotoMode({ scene: new THREE.Scene(), camera, renderer: {} as PhotoRenderer, target: () => ({ x, y, z }) })
    mode.open()
    mode.state.pitch = -1.45
    mode.update()
    const p = camera.position
    expect(p.y).toBeGreaterThanOrEqual(Math.max(.72, walkingSurface(p.x, p.z) + .65))
    mode.dispose()
  })
  it('真实松鼠骨架已坐下时端坐不再降身或多屈一次腿', () => {
    const avatar = squirrelAvatar(new THREE.Scene())
    avatar.update(new PlayerPhysics(), 1, true)
    const { torso, armL, armR, legs } = avatar.rig
    const pose = createPhotoPoser({ body: torso, leftWing: armL, rightWing: armR, legs, seated: () => true })
    const joints = () => [torso.position.y, ...legs.map(l => l.rotation.x)]
    const before = joints()
    pose.apply('乖巧端坐')
    pose.apply('乖巧端坐')
    joints().forEach((v, i) => expect(v).toBeCloseTo(before[i], 8))
    pose.reset()
  })
  it('无效抛竿返回未消费，长按 F 不会自行起竿', () => {
    const p = new PlayerPhysics(), rod = new AnglingController()
    p.mode = 'glide'
    expect(rod.handleKey('KeyF', p)).toBe(false)
    p.mode = 'walk'
    p.yaw = Math.PI
    expect(rod.handleKey('KeyF', p, 'day', true)).toBe(false)
    expect(rod.active).toBe(false)
  })
  it('十种鱼拓均接受尺寸端点，拒绝端点外的伪造纪录', () => {
    for (const { id, minCm, maxCm } of GYOTAKU_SPECIES) {
      for (const cm of [minCm * .5, maxCm * 2.5]) expect(restoreGyotakuRecords({ [id]: cm })[id]?.maxCm).toBe(cm)
      for (const cm of [minCm * .5 - .01, maxCm * 2.5 + .01]) expect(restoreGyotakuRecords({ [id]: cm })).toEqual({})
    }
  })
  it.each([['day', 'dragon'], ['sunset', 'seahorse'], ['night', 'jelly']] as const)('%s 的朱鸟居只有 %s 属于天光限定', (mood, id) => {
    const records = restoreGyotakuRecords(Object.fromEntries(GYOTAKU_SPECIES.slice(0, 6).map(s => [s.id, s.minCm])))
    const water = findCastTarget({ x: seaGate.x, z: 68.5, y: 2, yaw: Math.PI }, mood)!
    expect(eligibleGyotakuSpecies(water, records).map(s => s.id)).toEqual(['tai', id])
  })
  it('罗盘三向刻度和指针共享旋转组，御朱印标题最多七字', () => {
    expect(html.match(/<g id="needle">([\s\S]*?)<\/g>/)?.[1]).toContain('M4 40h10m52 0h10M40 66v10')
    expect(STAMP_RALLY_24[20].title).toBe('夜海仰望夏花火')
    expect(STAMP_RALLY_24.every(s => s.title.length <= 7)).toBe(true)
  })
  it('远云批次以原始包围球外扩，覆盖顶点着色器下沉', () => {
    const group = new THREE.Group()
    cluster(group, 0xffffff, 20, 76, -90, 9, 7, 8, true)
    batch(group, false, true)
    const cloud = group.children[0] as THREE.InstancedMesh
    const radius = cloud.boundingSphere!.radius
    cloud.computeBoundingSphere()
    expect(radius).toBeCloseTo(cloud.boundingSphere!.radius * 1.3 + 22)
  })
  it('港口昼霞夜过渡的阴影提交低于 55 万，稳定晚霞低于 45 万，返程重新启用近树', () => {
    const world = buildWorld(), p = new PlayerPhysics(), t = new Expedition(p)
    const camera = new THREE.PerspectiveCamera(), light = new ShadowCamera()
    const focus = new THREE.Vector3(-8.863, 4.178, 67.24)
    vi.stubGlobal('document', { createElement: () => ({ style: {} }), getElementById: () => ({ append() {} }) })
    const residents = islanders(world.scene)
    vi.unstubAllGlobals()
    const land = world.scene.getObjectByName('汐风本岛') as THREE.Mesh
    const tiles = land.children as THREE.Mesh[]
    expect(tiles.length).toBeGreaterThan(1)
    expect(tiles.every(c => c.layers.mask === 2 && c.geometry.attributes.position === land.geometry.attributes.position)).toBe(true)
    expect(tiles.reduce((sum, c) => sum + c.geometry.index!.count, 0)).toBe(land.geometry.index!.count)
    const avatar = squirrelAvatar(world.scene)
    Object.assign(p, { x: focus.x, y: 2, z: focus.z })
    avatar.update(p, 1)
    const update = () => {
      residents(p, 1, camera, focus, false)
      world.update(p, 1, camera, focus, t)
      world.scene.updateMatrixWorld(true)
    }
    update()
    const tree = world.scene.children.find(mesh => mesh instanceof THREE.InstancedMesh &&
      mesh.userData.island && mesh.layers.isEnabled(1))!
    const port = focus.clone()
    focus.set(210, 10, -200)
    update()
    expect(tree.layers.isEnabled(1)).toBe(false)
    expect(tree.layers.isEnabled(0)).toBe(true)
    focus.copy(port)
    update()
    expect(tree.layers.isEnabled(1)).toBe(true)
    function count() {
      light.frame(focus)
      const view = new THREE.Frustum().setFromProjectionMatrix(light.projectionMatrix.clone().multiply(light.matrixWorldInverse))
      let triangles = 0
      world.scene.traverseVisible(mesh => {
        if (!(mesh instanceof THREE.Mesh) || !light.layers.test(mesh.layers) || (mesh.frustumCulled && !view.intersectsObject(mesh))) return
        triangles += (mesh.geometry.index ?? mesh.geometry.getAttribute('position')).count / 3 * (mesh instanceof THREE.InstancedMesh ? mesh.count : 1)
      })
      return triangles
    }
    daylight.reset()
    try {
      for (const mood of ['sunset', 'night'] as const) {
        daylight.setMood(mood)
        const frames = Array.from({ length: 51 }, () => { daylight.step(.1); return count() })
        expect(Math.max(...frames)).toBeLessThan(550000)
        expect(Math.min(...frames)).toBeGreaterThan(0)
        if (mood === 'sunset') expect(frames.at(-1)).toBeLessThan(450000)
      }
    } finally { daylight.reset() }
  })
})
