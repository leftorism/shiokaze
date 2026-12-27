import { describe, expect, it, vi } from 'vitest'
import * as THREE from 'three'
import { benches, buildings, easels, ground, obstructed, sunbeams, walkingSurface, windSites } from '../src/world/islandLayout'
import { distance, islandAt, terrainHeight } from '../src/world/islandTerrain'
import type { Expedition } from '../src/game/expedition'
import {
  adjustPhoto, capturePostcard, createEmaRacks, createFestivalExtras, createFestivalProgress as album, createFireworksShow,
  createPhotoMode, cyclePhoto, downloadPostcard, earnedStamps, EMA_PLAQUES, EMA_RACKS, EMA_WISHES,
  FESTIVAL_SAVE_KEY, fireworksEnabled, initialPhotoState, PHOTO_FRAMES, PHOTO_POSES, renderStampRally,
  safePng, STAMP_RALLY_24, type FireworkBurst, type PhotoRenderer, type RallyState, type StampId,
} from '../src/game/festivalExtras'

// Standalone round trips exercise the album codec with an explicit memory store.
// The game itself only persists through Expedition.commit.
function createFestivalProgress(storage: Pick<Storage, 'getItem' | 'setItem'>, notify?: (id: StampId) => void) {
  const owner = { saved: true, save(): boolean {
    try { storage.setItem(FESTIVAL_SAVE_KEY, JSON.stringify(progress)); return owner.saved = true }
    catch { return owner.saved = false }
  } }
  const progress = album(owner)
  progress.onStamp = notify
  try { progress.restore(JSON.parse(storage.getItem(FESTIVAL_SAVE_KEY) ?? '{}')) }
  catch { owner.saved = false }
  const reset = progress.reset
  progress.reset = () => { reset(); owner.save() }
  return progress
}

function memory(initial: string | null = null) {
  const map = new Map<string, string>()
  if (initial) map.set(FESTIVAL_SAVE_KEY, initial)
  return {
    map, getItem(key: string) { return map.get(key) ?? null },
    setItem: vi.fn((key: string, value: string) => { map.set(key, value) }),
  }
}

describe('海上花火大会', () => {
  it('只在夜间或合奏后的傍晚演出，日出清场，再入夜从升空开始', () => {
    for (const phase of ['morning', 'day', 'noon', 'dawn', '']) {
      expect(fireworksEnabled(phase, false)).toBe(false)
      expect(fireworksEnabled(phase, true)).toBe(false)
    }
    for (const phase of ['evening', 'dusk', 'sunset']) {
      expect(fireworksEnabled(phase)).toBe(false)
      expect(fireworksEnabled(phase, true)).toBe(true)
    }
    const scene = new THREE.Scene(), sound = vi.fn()
    const show = createFireworksShow(scene, sound)
    expect(show.particles).toBeInstanceOf(THREE.InstancedMesh)
    expect(scene.children).toEqual([show.particles])
    show.update(3, 'day', true)
    expect(show.active).toBe(false)
    show.update(.5, 'dusk', true)
    expect(show.active).toBe(true)
    expect(show.bursting).toBe(false)
    const flight = show.particles.instanceMatrix.version
    const firstY = show.particles.instanceMatrix.array[13]
    show.update(.5, 'night')
    expect(show.particles.instanceMatrix.array[13]).toBeGreaterThan(firstY)
    expect(show.particles.instanceMatrix.version).toBeGreaterThan(flight)
    expect(sound).not.toHaveBeenCalled()
    show.update(.7, 'night')
    expect(show.bursting).toBe(true)
    expect(sound).toHaveBeenCalledTimes(1)
    expect(show.particles.count).toBeGreaterThan(100)
    show.update(.2, 'evening', false)
    expect(show.active).toBe(false)
    expect(show.bursting).toBe(false)
    expect(show.particles.count).toBe(0)
    show.update(1, 'night')
    expect(sound).toHaveBeenCalledTimes(1)
    show.update(.7, 'night')
    expect(sound).toHaveBeenCalledTimes(2)
    const free = vi.spyOn(show.particles.geometry, 'dispose')
    show.dispose()
    show.dispose()
    show.update(2, 'night')
    expect(scene.children).toHaveLength(0)
    expect(free).toHaveBeenCalledTimes(1)
    expect(show.active).toBe(false)
  })

  it('循环三种花形，发数、海上高度、缓存上限、矩阵及颜色都稳定', () => {
    const events: FireworkBurst[] = []
    const show = createFireworksShow(new THREE.Scene(), event => events.push(event))
    const { instanceMatrix, instanceColor } = show.particles
    let peak = 0
    for (let i = 0; i < 1200; i++) {
      show.update(1 / 60, 'night')
      const n = show.particles.count
      if (!n || n > instanceMatrix.count) throw Error('invalid particle count ' + n)
      peak = Math.max(peak, n)
      if (i % 25 === 0) {
        expect(instanceMatrix.array.subarray(0, n * 16).every(Number.isFinite)).toBe(true)
        expect(instanceColor!.array.subarray(0, n * 3).every(Number.isFinite)).toBe(true)
      }
    }
    expect(show.particles.instanceMatrix).toBe(instanceMatrix)
    expect(show.particles.instanceColor).toBe(instanceColor)
    expect(peak).toBeGreaterThan(700)
    expect(events).toHaveLength(7)
    expect(new Set(events.map(e => e.kind))).toEqual(new Set(['peony', 'willow', 'chrysanthemum']))
    for (const { x, y, z } of events) {
      expect(islandAt(x, z)).toBeNull()
      expect(y).toBeGreaterThanOrEqual(85)
      expect(y).toBeLessThanOrEqual(145)
    }
    for (const dt of [NaN, -2, Infinity, 0, 0]) show.update(dt, 'night')
    expect(events).toHaveLength(7)
    show.update(3600, 'night')
    expect(events.length).toBeLessThanOrEqual(8)
    show.dispose()
  })

  it('防波堤、樱见汤池、云顶均能仰望至少一发无遮挡的高空花火', () => {
    const events: FireworkBurst[] = []
    const show = createFireworksShow(new THREE.Scene(), e => events.push(e))
    for (let i = 0; i < 180; i++) show.update(.1, 'night')
    for (const eye of [benches[0], buildings.bath, buildings.tower]) {
      const visible = events.filter(burst => {
        if (burst.y < eye.y + 10) return false
        const steps = Math.ceil(distance(eye, burst) * 2)
        for (let i = 1; i < steps; i++) {
          const f = i / steps
          const x = eye.x + (burst.x - eye.x) * f, z = eye.z + (burst.z - eye.z) * f
          const y = (eye.y + 1) * (1 - f) + burst.y * f
          if (terrainHeight(x, z) >= y || obstructed(x, y, z)) return false
        }
        return true
      })
      expect(visible.length).toBeGreaterThan(0)
    }
    show.dispose()
  })

  it('仰望和背对花火的相机得到不同结果', () => {
    const camera = new THREE.PerspectiveCamera(50, 1.5, .1, 500)
    const show = createFireworksShow(new THREE.Scene())
    camera.position.set(-11, 3, 68)
    camera.lookAt(-56, 128, 123)
    show.update(.4, 'night')
    expect(show.visibleFrom(camera)).toBe(false)
    show.update(1.6, 'night')
    expect(show.visibleFrom(camera)).toBe(true)
    camera.rotateY(Math.PI)
    expect(show.visibleFrom(camera)).toBe(false)
    show.dispose()
  })
})

describe('两座风铃绘马架', () => {
  it('远离建筑碰撞，立柱与正面阅读点均贴地可达', () => {
    expect(EMA_RACKS).toHaveLength(2)
    for (const rack of EMA_RACKS) {
      expect(islandAt(rack.x, rack.z)).toBe(rack.id === 'summit' ? 'main' : 'autumn')
      expect(distance(rack, rack.id === 'summit' ? buildings.gate : buildings.shrine)).toBeLessThan(5)
      expect(rack.y).toBe(rack.id === 'summit' ? 112 : 30)
      for (const side of [-1.55, 0, 1.55]) for (const forward of [0, 1.5]) {
        const x = rack.x + Math.cos(rack.yaw) * side + Math.sin(rack.yaw) * forward
        const z = rack.z - Math.sin(rack.yaw) * side + Math.cos(rack.yaw) * forward
        expect(ground(x, z)).toBeCloseTo(rack.y)
        expect(terrainHeight(x, z)).toBeCloseTo(rack.y)
        expect(walkingSurface(x, z)).toBeCloseTo(rack.y)
        expect(obstructed(x, rack.y, z)).toBe(false)
      }
      expect(EMA_PLAQUES.filter(p => p.rack === rack.id)).toHaveLength(6)
    }
    expect(new Set(EMA_PLAQUES.map(p => p.id)).size).toBe(12)
    expect(new Set(EMA_PLAQUES.map(p => p.text)).size).toBe(12)
  })

  it('两边共享阅读进度，只在挂愿处增加一块，重载不重复，重开可重选', () => {
    const storage = memory(), scene = new THREE.Scene()
    const progress = createFestivalProgress(storage)
    const wall = createEmaRacks(scene, progress)
    expect(wall.candidates.map(c => c.site)).toEqual(EMA_RACKS)
    for (const candidate of wall.candidates) {
      expect(candidate.start).toBeTypeOf('function')
      expect(candidate.enabled?.()).toBe(true)
      expect(candidate.radius).toBeGreaterThanOrEqual(1.5)
    }
    expect(wall.racks.map(r => r.visitor.visible)).toEqual([false, false])
    expect(progress.readPlaque('bad-id')).toBeUndefined()
    for (const plaque of EMA_PLAQUES.slice(0, 11)) expect(progress.readPlaque(plaque.id)).toBe(plaque)
    expect(progress.stamps.has('neighbors')).toBe(false)
    progress.readPlaque(EMA_PLAQUES[0].id)
    expect(storage.setItem).toHaveBeenCalledTimes(11)
    progress.readPlaque(EMA_PLAQUES[11].id)
    expect(progress.stamps.has('neighbors')).toBe(true)
    expect(wall.hangWish('shrine', EMA_WISHES[1].id)).toBe(true)
    expect(wall.hangWish('summit', EMA_WISHES[0].id)).toBe(false)
    expect(wall.racks.map(r => r.visitor.visible)).toEqual([false, true])
    wall.update(2)
    scene.updateMatrixWorld()
    scene.traverse(node => expect(node.matrixWorld.elements.every(Number.isFinite)).toBe(true))
    expect([...storage.map.keys()]).toEqual([FESTIVAL_SAVE_KEY])
    wall.dispose()
    expect(scene.children).toHaveLength(0)
    const restored = createFestivalProgress(storage)
    expect(restored.read.size).toBe(12)
    expect(restored.stamps).toEqual(new Set(['wish', 'neighbors']))
    expect(restored.wish).toEqual({ rack: 'shrine', wish: 'courage' })
    const second = createEmaRacks(scene, restored)
    expect(second.racks.map(r => r.visitor.visible)).toEqual([false, true])
    restored.reset()
    second.update(0)
    expect(second.racks.every(r => !r.visitor.visible)).toBe(true)
    expect(restored.hangWish('summit', 'rest')).toBe(true)
    expect(createFestivalProgress(storage).read.size).toBe(0)
    second.dispose()
  })

  it('损坏、越界与被禁用的存储都不会冒出陌生绘马，写入失败仍可游玩', () => {
    const invalid = createFestivalProgress(memory('{'))
    expect(invalid.saved).toBe(false)
    expect(invalid.stamps.size).toBe(0)
    const hacked = createFestivalProgress(memory(JSON.stringify({ read: ['oar', 'oar', '<script>'],
      stamps: ['made-up'], wish: { rack: 'shrine', wish: '<img>' } })))
    expect(hacked.wish).toBeUndefined()
    expect(hacked.read.size).toBe(1)
    expect(hacked.stamps.size).toBe(0)
    const blocked = createFestivalProgress({ getItem() { throw Error('privacy') }, setItem() { throw Error('quota') } })
    expect(blocked.hangWish('shrine', 'rest')).toBe(true)
    expect(blocked.saved).toBe(false)
    expect(blocked.stamps.has('wish')).toBe(true)
    expect(blocked.wish?.wish).toBe('rest')
  })
})

const tower = buildings.lighthouse
const roof = { ...tower, y: walkingSurface(tower.x, tower.z), settled: true }
const beam = sunbeams[0]
const airborne = { x: beam.x + .23 * 20, y: beam.y + 20, z: beam.z, settled: false, mode: 'glide' }
const start = { x: 0, y: 1.32, z: 86, settled: true }
const set = (...ids: string[]) => new Set(ids)
const allAwake = windSites.map(w => w.id), paintings = easels.map(e => e.name), wishes = EMA_PLAQUES.map(p => p.id)
const pairs: [StampId, RallyState, RallyState][] = [
  ['sail', { sailing: true }, { sailing: false }],
  ['sun', { player: airborne }, { player: { ...airborne, settled: true } }],
  ['tower', { player: roof }, { player: { ...roof, y: tower.y } }],
  ['bath', { bathingWithCapybara: true }, { bathingWithCapybara: false }],
  ['rally', { bestRally: 18 }, { bestRally: 17 }],
  ['mill', { bestFlight: 38.55 }, { bestFlight: 0 }],
  ['regatta', { bestRegatta: 60 }, { bestRegatta: Infinity }],
  ['skyglide', { bestSkyglide: 48 }, { bestSkyglide: -1 }],
  ['mail', { mailDelivered: set('墨墨', '云婆婆') }, { mailDelivered: set('墨墨', '松伯') }],
  ['sketch', { rewards: set('silver-1') }, { rewards: set('silver-2') }],
  ['tea', { rewards: set('fruit-3', 'fruit-4') }, { rewards: set('fruit-3', 'fruit-5') }],
  ['reed', { rewards: set('reed') }, { rewards: set('fruit-7') }],
  ['album', { postcards: set(...paintings) }, { postcards: set(...paintings.slice(1), '摄影') }],
  ['wind', { player: { ...start, awake: set(...allAwake) } }, { player: { ...start, awake: set(...allAwake.slice(1), 'fake') } }],
  ['summit', { summitPlayed: true }, { summitPlayed: false }],
  ['resonance', { fullResonance: true }, { summitPlayed: true }],
  ['poems', { poemCount: 4 }, { poemCount: 3 }],
  ['fish', { fishCount: 10 }, { fishCount: 9 }],
  ['almanac', { almanacCount: 12 }, { almanacCount: 11 }],
  ['fluff', { player: { ...start, capacity: 11 } }, { player: { ...start, capacity: 10 } }],
  ['fireworks', { phase: 'night', watchingFireworks: true }, { phase: 'dusk', watchingFireworks: true, fullResonance: true }],
  ['neighbors', { readPlaques: set(...wishes) }, { readPlaques: set(...wishes.slice(1), 'unknown') }],
  ['wish', { wish: { rack: 'summit', wish: 'company' } }, {}],
  ['photo', { photoTaken: true }, { photoTaken: false }],
]

describe('汐风巡礼二十四景', () => {
  it.each(pairs)('%s 纯判定包含达标值，排除相邻未达标值', (id, yes, no) => {
    const stamp = STAMP_RALLY_24.find(s => s.id === id)!
    expect(stamp.test(Object.freeze(yes))).toBe(true)
    expect(stamp.test(Object.freeze(no))).toBe(false)
    expect(earnedStamps(yes)).toEqual(id === 'resonance' ? ['summit', 'resonance'] : [id])
    expect(earnedStamps(no)).not.toContain(id)
    expect(earnedStamps(yes)).toContain(id)
  })

  it('拒绝飞过塔顶、越出光束、灯笼取暖、无花火的夜晚与异常计数', () => {
    expect(earnedStamps({ player: { ...roof, settled: false } })).toEqual([])
    expect(earnedStamps({ player: { ...airborne, x: beam.x } })).toEqual([])
    expect(earnedStamps({ player: { ...buildings.bath, y: buildings.bath.y + 1, settled: false } })).toEqual([])
    expect(earnedStamps({ phase: 'night', bestRally: 18.5, almanacCount: Infinity, poemCount: NaN })).toEqual([])
  })

  it('图案、章名、俳句均唯一，空册只给提示，满册按原顺序显现', () => {
    expect(STAMP_RALLY_24).toHaveLength(24)
    expect(STAMP_RALLY_24.map(s => s.id)).toEqual(pairs.map(([id]) => id))
    expect(earnedStamps({})).toEqual([])
    expect(new Set(STAMP_RALLY_24.map(s => s.title)).size).toBe(24)
    expect(new Set(STAMP_RALLY_24.map(s => s.haiku)).size).toBe(24)
    expect(new Set(STAMP_RALLY_24.map(s => s.svg.match(/<path stroke-width="3.3" d="([^"]+)"/)?.[1])).size).toBe(24)
    const empty = renderStampRally(new Set())
    expect(empty).toContain('0 / 24')
    expect(empty).not.toContain('<svg')
    const full = renderStampRally(set(...pairs.map(([id]) => id)))
    expect(full).toContain('24 / 24')
    expect(full.match(/<svg/g)).toHaveLength(24)
    for (const stamp of STAMP_RALLY_24) {
      expect(empty).toContain(stamp.hint)
      expect(full).toContain(stamp.svg)
      expect(stamp.haiku.split('／')).toHaveLength(3)
    }
  })

  it('一次性事件离开现场后保留，不重复写入或通知', () => {
    const storage = memory(), notify = vi.fn()
    const book = createFestivalProgress(storage, notify)
    for (const [, state] of pairs) book.update(state)
    for (const plaque of EMA_PLAQUES) book.readPlaque(plaque.id)
    book.hangWish('shrine', 'company')
    expect(book.stamps.size).toBe(24)
    const writes = storage.setItem.mock.calls.length
    for (const [, state] of pairs) expect(book.update(state)).toEqual([])
    expect(storage.setItem).toHaveBeenCalledTimes(writes)
    expect(notify).toHaveBeenCalledTimes(24)
    const restored = createFestivalProgress(storage, notify)
    expect(restored.update({})).toEqual([])
    expect(restored.render()).toContain('24 / 24')
    restored.reset()
    expect(createFestivalProgress(storage).stamps.size).toBe(0)
  })
})

// A one-pixel PNG fixture for the canvas encoder stub. Real perspective matrices,
// scene graph and instance buffers are used throughout, without a GPU dependency.
const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRDoAAAAASUVORK5CYII='
function studio() {
  const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera(55, 16 / 9, .1, 500)
  camera.position.set(0, 4, 8)
  camera.lookAt(0, 1, 0)
  const ctx = {
    drawImage: vi.fn(), save: vi.fn(), restore: vi.fn(), fillRect: vi.fn(), strokeRect: vi.fn(),
    rotate: vi.fn(), translate: vi.fn(), scale: vi.fn(), fillText: vi.fn(), stroke: vi.fn(),
    beginPath: vi.fn(), moveTo: vi.fn(), lineTo: vi.fn(),
  }
  const source = { width: 1280, height: 720 }
  const output = { width: 0, height: 0, getContext: vi.fn(() => ctx), toDataURL: vi.fn(() => png) }
  const render = vi.fn()
  const resize = vi.fn((w: number, h: number, ratio: number) => {
    source.width = Math.floor(w * ratio)
    source.height = Math.floor(h * ratio)
  })
  const renderer: PhotoRenderer = {
    domElement: source as HTMLCanvasElement, render, getSize: v => v.set(1280, 720),
    getPixelRatio: () => 1, setDrawingBufferSize: resize,
  }
  const target = () => ({ x: 0, y: 1, z: 0 })
  const makeCanvas = () => output as unknown as HTMLCanvasElement
  return { options: { scene, camera, renderer, target, makeCanvas, bindKeys: false }, output, ctx, source, render, resize }
}

describe('随身摄影暗房', () => {
  it('关闭时不改状态；环绕角、俯仰、焦距有界，四姿态三画框可循环', () => {
    const state = initialPhotoState()
    adjustPhoto(state, 1, 1, 1)
    cyclePhoto(state, 'frame')
    expect(state).toEqual(initialPhotoState())
    state.active = true
    const poses = new Set(), frames = new Set()
    for (let i = 0; i < 12; i++) {
      poses.add(state.pose)
      frames.add(state.frame)
      cyclePhoto(state, 'pose')
      cyclePhoto(state, 'frame')
    }
    expect(poses).toEqual(new Set(PHOTO_POSES))
    expect(frames).toEqual(new Set(PHOTO_FRAMES))
    expect(state.pose).toBe('元气挥手')
    expect(state.frame).toBe('和纸白边邮戳')
    adjustPhoto(state, 80, 10, -99)
    expect(Math.abs(state.yaw)).toBeLessThan(2 * Math.PI)
    expect(state.pitch).toBeLessThan(Math.PI / 2)
    expect(state.fov).toBe(16)
    adjustPhoto(state, 1, -99, 100)
    expect(state.fov).toBe(85)
    const last = { ...state }
    adjustPhoto(state, NaN, Infinity, 17)
    expect(state).toEqual(last)
  })

  it.each(PHOTO_FRAMES)('%s 复用完整后处理帧，既不改缓冲区也不另画场景', frame => {
    const { options, source, output, render, resize, ctx } = studio()
    Object.assign(source, { width: 1920, height: 1080 })
    const renderFrame = vi.fn()
    const mode = createPhotoMode({ ...options, renderFrame })
    mode.open()
    mode.state.frame = frame
    expect(mode.shoot()).toBe(png)
    expect(renderFrame).toHaveBeenCalledOnce()
    expect(renderFrame.mock.invocationCallOrder[0]).toBeLessThan(ctx.drawImage.mock.invocationCallOrder[0])
    expect(ctx.drawImage).toHaveBeenCalledWith(source, 0, 0)
    expect([output.width, output.height]).toEqual([1920, 1080])
    expect(render).not.toHaveBeenCalled()
    expect(resize).not.toHaveBeenCalled()
    mode.dispose()
  })

  it('后处理抛错时禁止回退到未描边的原生画面', () => {
    const { options, render, resize, output } = studio()
    const renderFrame = () => { throw Error('lost') }
    expect(capturePostcard({ ...options, renderFrame, frame: PHOTO_FRAMES[0] })).toBeNull()
    expect(render).not.toHaveBeenCalled()
    expect(resize).not.toHaveBeenCalled()
    expect(output.toDataURL).not.toHaveBeenCalled()
  })

  it.each(PHOTO_FRAMES)('%s 先重绘再印章，按原比例导出高清图并恢复缓冲区', frame => {
    const { options, output, ctx, source, render, resize } = studio()
    expect(capturePostcard({ ...options, frame })).toBe(png)
    expect(resize.mock.calls).toEqual([[1280, 720, 2], [1280, 720, 1]])
    expect(render).toHaveBeenCalledTimes(2)
    expect(render.mock.invocationCallOrder[0]).toBeLessThan(ctx.drawImage.mock.invocationCallOrder[0])
    expect(ctx.drawImage).toHaveBeenCalledWith(source, 0, 0)
    expect([output.width, output.height]).toEqual([2560, 1440])
    expect([source.width, source.height]).toEqual([1280, 720])
    expect(ctx.fillText.mock.calls.slice(-4).map(args => args[0]).join('')).toBe('汐風郵便')
    expect(output.toDataURL).toHaveBeenCalledWith('image/png')
    if (frame === PHOTO_FRAMES[2]) expect(ctx.fillRect).not.toHaveBeenCalled()
    else expect(ctx.fillRect).toHaveBeenCalled()
  })

  it('跨域污染、零尺寸、错误编码和渲染中断均安全退出，恢复原尺寸', () => {
    const deny = () => { throw Error('SecurityError') }
    expect(safePng({ toDataURL: deny })).toBeNull()
    for (const bad of ['data:,', 'data:image/jpeg;base64,abc', 'data:image/png;base64,', 'javascript:x']) {
      expect(safePng({ toDataURL: () => bad })).toBeNull()
      expect(downloadPostcard(bad)).toBe(false)
    }
    expect(safePng({ toDataURL: () => png })).toBe(png)
    const { options, output, render, source } = studio()
    output.toDataURL.mockImplementation(deny)
    const capture = () => capturePostcard({ ...options, frame: PHOTO_FRAMES[0] })
    expect(capture()).toBeNull()
    expect(source).toEqual({ width: 1280, height: 720 })
    render.mockImplementation(deny)
    expect(capture()).toBeNull()
    expect(source).toEqual({ width: 1280, height: 720 })
    options.renderer.getSize = v => v.set(0, 0)
    expect(capture()).toBeNull()
    expect(capturePostcard({ ...options, frame: PHOTO_FRAMES[2], longEdge: NaN })).toBeNull()
  })

  it('渲染前或截帧中丢失 WebGL 上下文，都不印空白片、不触发留念事件', () => {
    const { options, source, output, render } = studio()
    const isContextLost = vi.fn(() => true), onPhoto = vi.fn()
    options.renderer.getContext = () => ({ isContextLost })
    const mode = createPhotoMode({ ...options, onPhoto })
    mode.open()
    expect(mode.shoot()).toBeNull()
    expect(render).not.toHaveBeenCalled()
    isContextLost.mockReturnValueOnce(false)
    expect(mode.shoot()).toBeNull()
    expect(source).toEqual({ width: 1280, height: 720 })
    expect(output.toDataURL).not.toHaveBeenCalled()
    expect(onPhoto).not.toHaveBeenCalled()
    mode.dispose()
  })

  it('P 键开合并跟随移动目标，姿态相对原骨架不累加，离开恢复镜头与关节', () => {
    const { options } = studio(), { camera } = options
    const rig = { body: new THREE.Group(), leftWing: new THREE.Group(), rightWing: new THREE.Group(),
      head: new THREE.Group(), cape: new THREE.Group(), flute: new THREE.Group(), legs: [new THREE.Group()] }
    rig.flute.visible = false
    const anchor = options.target(), onPose = vi.fn(), onPhoto = vi.fn()
    const mode = createPhotoMode({ ...options, rig, target: () => anchor, onPhoto, onPose })
    const origin = camera.position.clone(), turn = camera.quaternion.clone()
    expect(mode.shoot()).toBeNull()
    expect(mode.handleKey('KeyP')).toBe(true)
    expect(mode.handleKey('KeyP', true)).toBe(true)
    expect(mode.active).toBe(true)
    expect(Math.abs(rig.rightWing.rotation.z)).toBeGreaterThan(1)
    for (const key of ['ArrowRight', 'ArrowDown', 'Equal', 'KeyF', 'KeyQ']) mode.handleKey(key)
    expect(rig.flute.visible).toBe(true)
    expect(camera.fov).toBeLessThan(55)
    expect(camera.position.equals(origin)).toBe(false)
    const x = camera.position.x
    anchor.x += 8
    mode.update(.3)
    expect(camera.position.x).toBeCloseTo(x + 8)
    mode.handleKey('KeyQ')
    mode.update(.2)
    expect(rig.body.position.y).toBeCloseTo(-.28)
    expect(rig.flute.visible).toBe(false)
    mode.handleKey('KeyQ')
    mode.update(.2)
    expect(rig.cape.scale.x).toBeCloseTo(1.55)
    expect(rig.body.position.y).toBeCloseTo(0)
    expect(mode.shoot()).toBe(png)
    expect(onPhoto).toHaveBeenCalledWith(png)
    mode.handleKey('Escape')
    expect(camera.position.equals(origin)).toBe(true)
    expect(camera.quaternion.equals(turn)).toBe(true)
    expect(camera.fov).toBe(55)
    expect(rig.cape.scale.x).toBe(1)
    expect(rig.rightWing.rotation.z).toBeCloseTo(0)
    expect(onPose.mock.calls.map(args => args[0])).toEqual([...PHOTO_POSES, null])
    mode.dispose()
    expect(mode.handleKey('KeyP')).toBe(false)
  })
})

it('总装同时连接旅程、观察事件、E 候选、镜头、印章与重开清理', () => {
  const { options, output } = studio(), { camera, scene } = options
  const journey = { festival: album(), player: { ...start, capacity: 1, awake: set() }, rewards: set(), postcards: set(),
    mailDelivered: set(), bestRally: 18, fullResonance: false } as unknown as Expedition
  const festival = createFestivalExtras({ ...options, journey })
  camera.position.set(-11, 4, 68)
  camera.lookAt(-56, 128, 123)
  expect(festival.update(2, 'dusk', { poemCount: 4 })).toEqual(['rally', 'poems'])
  expect(festival.update(2, 'night', { sailing: true })).toEqual(['sail', 'fireworks'])
  expect(festival.candidates[0].enabled?.()).toBe(true)
  festival.photo.handleKey('KeyP')
  expect(festival.candidates[0].enabled?.()).toBe(false)
  output.toDataURL.mockReturnValueOnce('data:,')
  expect(festival.photo.shoot()).toBeNull()
  expect(festival.progress.stamps.has('photo')).toBe(false)
  festival.photo.shoot()
  expect(festival.journal()).toContain('5 / 24')
  festival.reset()
  expect(festival.photo.active).toBe(false)
  expect(festival.fireworks.active).toBe(false)
  expect(festival.journal()).toContain('0 / 24')
  journey.fullResonance = true
  expect(festival.update(1, 'dusk')).toEqual(['rally', 'summit', 'resonance'])
  expect(festival.fireworks.active).toBe(true)
  festival.dispose()
  expect(scene.children).toHaveLength(0)
})
