import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import * as THREE from 'three'
import { Expedition, neighbors } from '../src/game/expedition'
import { almanacNeighbors, almanacEntries, treasureRiddles, riddleBottles } from '../src/game/almanacAndRiddles'
import { buildings, benches, easels, winds, trialSigns } from '../src/world/islandLayout'
import { idle } from '../src/player/playerPhysics'
import { Flight, Rally, rings } from '../src/game/activities'
import { summerGames } from '../src/entities/summer'

// Run the real main.ts bindings and fixed-step loop without a GPU or browser.
// Only the rendering backends, frame scheduling and DOM surface are stand-ins.
let focused: Control
class Control extends EventTarget {
  style = {}
  dataset: Record<string, string> = {}
  getContext() { return null }
  open = false
  hidden = false
  innerHTML = ''
  children: Control[] = []
  attributes = new Map<string, string>()
  classList = { add() {}, remove() {}, toggle() {}, contains: () => false }
  onclick?: () => void
  click() { this.onclick?.() }
  focus() { focused = this }
  setAttribute(k: string, v: string) { this.attributes.set(k, v) }
  getAttribute(k: string) { return this.attributes.get(k) }
  showModal() { this.open = true }
  close() { this.open = false; this.dispatchEvent(new Event('close')) }
  append(child: Control) { this.children.push(child) }
  replaceChildren() { this.children = [] }
  querySelectorAll(selector: string) { return selector === 'nav button' ? tabs : this.children }
  querySelector(selector: string) {
    if (selector === '#wear') return null
    return selector === 'button' ? this.children[0] : control(selector)
  }
}
const tabs = Array.from({length:8}, () => new Control())
const nodes = new Map<string, Control>()
function control(id: string) {
  if (!nodes.has(id)) nodes.set(id, new Control())
  return nodes.get(id)!
}
const browser = new EventTarget()
const drawWorld = vi.fn()
let journey: Expedition
const state = () => JSON.parse(window.render_game_to_text())
const advance = (ms = 25) => window.advanceTime(ms)
function send(code: string, type = 'keydown') {
  browser.dispatchEvent(Object.assign(new Event(type, {cancelable:true}), {code}))
}
function tap(code: string, ms = 25) {
  send(code)
  advance(ms)
  send(code, 'keyup')
}

beforeAll(async () => {
  vi.stubGlobal('window', Object.assign(browser, { setTimeout: () => 0 }))
  vi.stubGlobal('innerWidth', 1280)
  vi.stubGlobal('innerHeight', 720)
  vi.stubGlobal('requestAnimationFrame', () => 0)
  vi.stubGlobal('localStorage', {getItem: () => null, setItem() {}})
  vi.stubGlobal('document', Object.assign(new EventTarget(), {
    getElementById: control, createElement: () => new Control(),
  }))
  const score = vi.spyOn(Expedition.prototype, 'updateScore')
  const models = await import('../src/render/models')
  vi.spyOn(models, 'loadModels').mockResolvedValue() // GLBs loaded by models.setup.mjs
  const pixel = await import('../src/render/pixelRenderer')
  vi.doMock('../src/render/pixelRenderer', () => ({ ...pixel, PixelRenderer: class {
    style = 0
    resize(index = this.style) { this.style = index }
    draw() {}
  }}))
  vi.doMock('../src/world/worldBuilder', () => ({ buildWorld: () => ({ scene:new THREE.Scene(), update:drawWorld }) }))
  vi.doMock('../src/entities/npcs', async importOriginal => ({
    ...await importOriginal<typeof import('../src/entities/npcs')>(), islanders: () => vi.fn(),
  }))
  vi.doMock('../src/entities/trinkets', () => ({ souvenirs: () => vi.fn() }))
  vi.doMock('../src/entities/summer', () => ({ summerGames: () => vi.fn() }))
  vi.doMock('../src/entities/festival', () => ({ festival: () => vi.fn() }))
  await import('../src/main')
  journey = score.mock.instances[0] as Expedition
  expect(state().opening).toBe(0)
  advance(6000)
  expect(state().camera.view).toBe('follow')
})
afterAll(() => { vi.restoreAllMocks(); vi.unstubAllGlobals() })
beforeEach(() => {
  tap('Escape')
  control('return').click()
  advance(160)
})

describe('实际按键和原生窗口事件', () => {
  it.each(['Escape','Tab','blur','conversation','sketch'])('P1-02 空中短按被 %s 打断时不旋尾', route => {
    const player = journey.player
    const site = route === 'conversation' ? neighbors.松伯 : route === 'sketch' ? easels[2] : player
    Object.assign(player, {x:site.x, z:site.z, y:site.y+2.8, mode:'air', grounded:0, coyote:0, fluff:3, capacity:3})
    send('Space')
    advance(75)
    expect(player.pendingSpin).toBe(true)
    if (route === 'blur') browser.dispatchEvent(new Event('blur'))
    else tap(route === 'conversation' || route === 'sketch' ? 'KeyE' : route)
    expect(player.pendingSpin).toBe(false)
    send('Space','keyup')
    if (route === 'sketch') {
      expect(state().camera.view).toBe('sketch')
      tap('Escape')
    } else if (route !== 'blur') {
      const modal = control(route === 'Tab' ? 'journal' : route === 'Escape' ? 'menu' : route)
      expect(modal.open).toBe(true)
      modal.close()
    }
    advance(75)
    expect([state().dialogue, state().paused, state().camera.view, player.spin, player.fluff]).toEqual([null,false,'follow',0,3])
  })
  it.each(['Escape','Tab'])('P2 %s 静止时不上传动态矩阵，尺寸变化只重绘一次', code => {
    tap(code)
    const count = drawWorld.mock.calls.length
    advance(500)
    if (code === 'Tab') {
      expect(focused).toBe(tabs[0])
      expect(control('article').innerHTML).toContain('已集灯果 0 / 10')
      tap('ArrowRight')
      expect(focused).toBe(tabs[1])
      expect(focused.getAttribute('aria-pressed')).toBe('true')
    }
    expect(drawWorld).toHaveBeenCalledTimes(count)
    browser.dispatchEvent(new Event('resize'))
    advance()
    advance(500)
    expect(drawWorld).toHaveBeenCalledTimes(count + 1)
    control(code === 'Tab' ? 'journal' : 'menu').dispatchEvent(new Event('cancel'))
    expect(state().paused).toBe(false)
  })
  it.each([500, 2500, 14500])('合奏 %i ms 切后台绝不触发演奏完成、存档或贺卡', elapsed => {
    journey.rewards.add('reed')
    Object.assign(journey.player, buildings.tower)
    advance(150)
    tap('KeyR', elapsed)
    expect(state().performance.full).toBe(true)
    const perform = vi.spyOn(journey, 'perform'), save = vi.spyOn(journey, 'save')
    try {
      Object.assign(document, { hidden: true })
      document.dispatchEvent(new Event('visibilitychange'))
      expect(perform).not.toHaveBeenCalled()
      expect(save).not.toHaveBeenCalled()
      expect(state()).toMatchObject({ performance: null, summitPlayed: false, fullResonance: false, journalOpen: false })
    } finally {
      Object.assign(document, { hidden: false })
      document.dispatchEvent(new Event('visibilitychange'))
      perform.mockRestore()
      save.mockRestore()
      journey.rewards.delete('reed')
    }
  })
  it('风铃架与画架重叠时最近点优先，唤醒后重新仲裁', () => {
    const player = journey.player
    Object.assign(player, { x: -75.45, y: 30, z: -23 })
    advance()
    expect(state().action).toBe('吹笛唤醒横风带')
    tap('KeyE')
    expect(player.awake.has(winds[1].id)).toBe(true)
    expect(state().action).toBe('写生取景')
    tap('KeyE')
    expect(state().camera.view).toBe('sketch')
    tap('Escape')
  })
  it('P2 开场两秒内取消不记登顶，之后结束可记初奏', () => {
    Object.assign(journey.player, buildings.tower)
    advance(150)
    tap('KeyE', 1800)
    expect(state().performance.time).toBeGreaterThan(1)
    tap('Escape')
    expect(journey.summitPlayed).toBe(false)
    tap('KeyR', 2100)
    tap('Escape')
    expect(journey.summitPlayed).toBe(true)
  })
  it('菜单重置需确认，取消保留进度，确认后可跳过开场', () => {
    journey.grant('fruit-2')
    tap('Escape')
    control('newJourney').click()
    control('keepSave').click()
    control('resetSave').click()
    expect(journey.player.capacity).toBe(2)
    control('newJourney').click()
    control('resetSave').click()
    expect([state().capacity, state().opening]).toEqual([1,0])
    tap('Space')
    expect([state().opening, state().player.mode]).toEqual([6,'walk'])
  })
  it('长椅允许 T 切换天光，Esc 设置与自然流转在新旅程归零', () => {
    Object.assign(journey.player, benches[0])
    tap('KeyE')
    tap('KeyT', 2500)
    const halfway = state().daylight.lanternGlow
    expect(halfway).toBeGreaterThan(0)
    advance(2500)
    expect(state().rest).toBe(benches[0].name)
    expect(state().daylight.lanternGlow).toBeGreaterThan(halfway)
    tap('KeyT', 5000)
    expect(state().daylight).toEqual({ mood: 'night', auto: false, lanternGlow: 1 })
    expect(state().festival.fireworks).toBe(true)
    tap('KeyE')
    tap('Escape')
    control('moods').children[3].click()
    expect(journey.autoDaylight).toBe(true)
    control('newJourney').click()
    control('resetSave').click()
    tap('Space')
    expect(state().daylight).toEqual({ mood: 'day', auto: false, lanternGlow: 0 })
    expect(state().festival).toMatchObject({ stamps: 0, read: 0, fireworks: false })
  })

  it.each(['KeyF', 'Space', 'KeyE'])('停船闲钓用 %s 提竿，操作结束仍留在甲板', key => {
    tap('KeyE')
    expect(state().riding).toBe(true)
    tap('KeyW', 1950)
    advance(2300)
    tap('KeyF')
    expect(state().fishing.phase).toBe('casting')
    for (let i = 0; i < 40 && state().fishing.phase !== 'biting'; i++) advance(100)
    expect(state().fishing.phase).toBe('biting')
    tap(key)
    expect(state().fishing.phase).toBe('catch')
    expect(state().fishing.count).toBeGreaterThan(0)
    advance(2000)
    expect(state()).toMatchObject({ riding: true, fishing: { phase: 'idle' }, player: { mode: 'boat' } })
  })

  it.each(benches)('在 $name 坐下，环视不离座，移动起身', bench => {
    Object.assign(journey.player,bench)
    tap('KeyE')
    expect(state().rest).toBe(bench.name)
    const yaw = state().camera.yaw
    tap('ArrowLeft',300)
    expect(state().camera.yaw).not.toBe(yaw)
    const style = journey.style
    tap('F1')
    expect(journey.style).toBe((style + 1) % 3)
    tap('Tab')
    expect(state().journalOpen).toBe(true)
    tap('Escape')
    expect(state().journalOpen).toBe(false)
    tap('KeyR')
    expect(journey.player.song).toBeGreaterThan(1)
    advance(1650)
    expect(journey.player.song).toBe(0)
    expect(state().rest).toBe(bench.name)
    tap('KeyW')
    expect(state().rest).toBeNull()
  })
})

it('P2 羽子板绿圈与挥拍判定一致，时间到了但站得远时仍为黄圈', () => {
  const scene = new THREE.Scene(), player = journey.player
  const game = new Rally(player)
  const gradient = {addColorStop() {}}
  const canvas = vi.spyOn(document, 'createElement').mockReturnValue({
    getContext: () => ({createRadialGradient: () => gradient, fillRect() {}}),
  } as unknown as HTMLCanvasElement)
  const avatar = new THREE.Group(), draw = summerGames(scene, avatar)
  canvas.mockRestore()
  const marker = scene.children[0].children.find(o => o instanceof THREE.Mesh && o.geometry instanceof THREE.RingGeometry) as THREE.Mesh<THREE.RingGeometry, THREE.MeshBasicMaterial>
  const check = (expected: boolean) => {
    draw(game, 1, player)
    expect(game.canHit(player)).toBe(expected)
    expect(marker.material.color.getHex() === 0x36ffc1).toBe(expected)
  }
  check(false)
  game.step(1.9, idle(), journey, () => {})
  check(true)
  player.x += 3
  check(false)
  expect(avatar.getObjectByName('HagoitaPaddle')?.visible).toBe(true)
  expect(scene.getObjectByName('Shuttlecock')?.position).toMatchObject(game.ball)
  const flight = new Flight(player)
  draw(flight, 2, player)
  expect(avatar.getObjectByName('HagoitaPaddle')?.visible).toBe(false)
  const course = scene.getObjectsByProperty('name', 'BreezeRing')
  expect(course).toHaveLength(6)
  course.forEach((root, index) => {
    const { x, y, z, radius, yaw } = rings[index]
    expect(root.position.toArray()).toEqual([x, y, z])
    expect(root.rotation.y).toBe(-yaw)
    expect(root.scale.x).toBe(radius)
  })
  flight.passed = 3
  draw(flight, 3, player)
  expect(course.map(root => root.visible)).toEqual([false, false, false, true, true, true])
  draw(undefined, 4, player)
  expect(course.every(root => !root.visible)).toBe(true)
})

describe('第二轮实机输入路由', () => {
  it.each(['regatta', 'skyglide'] as const)('%s 起赛、重赛和两种退赛都保留移动', kind => {
    const mode = kind === 'regatta' ? 'boat' : 'glide'
    for (const exit of ['KeyE', 'Escape']) {
      Object.assign(journey.player, trialSigns[kind], { mode: 'walk' })
      journey.player.boat.underway = false
      tap('KeyE')
      expect(state().minigame).toMatchObject({ kind, passed: 0, total: 8, best: 0 })
      send('KeyW')
      advance(350)
      expect(state().minigame.elapsed).toBeGreaterThan(.3)
      tap('KeyR')
      expect(state().minigame.elapsed).toBeLessThan(.03)
      advance(250)
      const before = state().player
      tap(exit)
      advance(60)
      expect(state()).toMatchObject({ minigame: null, paused: false, player: { mode } })
      expect(state().player.x).not.toBe(before.x)
      send('KeyW', 'keyup')
    }
  })
  it('对白取景不重复进入剧情，图鉴、漂流瓶和宝箱与场景使用同一时钟', () => {
    Object.assign(journey.player, almanacNeighbors.花音)
    tap('KeyE')
    expect(state().dialogue.line).toContain('送你')
    expect(state().camera.view).toBe('portrait')
    tap('Escape')
    Object.assign(journey.player, almanacEntries[5])
    tap('KeyR')
    expect(state().almanac.observed).toContain('crab')
    Object.assign(journey.player, riddleBottles[0])
    tap('KeyE')
    expect(state().almanac.clues).toContain(2)
    Object.assign(journey.player, treasureRiddles[1])
    tap('KeyE')
    expect(state().almanac.solved).toContain(2)
    expect(journey.almanac.chestPose(2, state().seconds)?.offsetY).toBeLessThan(0)
    expect(journey.player.song).toBeGreaterThan(1)
    const balance = journey.pinecones
    tap('KeyR')
    expect(journey.pinecones).toBe(balance)
  })
})
