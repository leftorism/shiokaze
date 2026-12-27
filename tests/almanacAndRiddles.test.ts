import { describe, expect, it, vi } from 'vitest'
import { neighbors } from '../src/game/expedition'
import { arch, bridges, buildings, easels, obstructed, reserved, seaGate, sunbeams, walkingSurface, windSites } from '../src/world/islandLayout'
import { distance, islandAt, terrainHeight, terrainSlope } from '../src/world/islandTerrain'
import type { Position } from '../src/world/islandTerrain'
import {
  AlmanacAndRiddles, almanacEntries, almanacNames, almanacNeighbors, almanacSaveKey, bindOutfits, canObserve,
  observationStamp, outfitIds, outfits, renderAlmanac, renderAlmanacRumors, renderOutfits, renderRiddles,
  riddleBottles, treasureMap, treasureRadius, treasureRiddles,
} from '../src/game/almanacAndRiddles'
import type { AlmanacJourney, AlmanacNeighbor, Riddle } from '../src/game/almanacAndRiddles'

function journey(): AlmanacJourney & { rewards: Set<string> } {
  return {
    player: { x: 0, y: 0, z: 0, dew: 3, fluff: 0, get available() { return 7 - this.dew } },
    pinecones: 0, seaGlass: 0, rewards: new Set<string>(), wearingHat: false, summitPlayed: false, save: vi.fn(),
  }
}

function move(host: AlmanacJourney, { x, y, z }: Position) {
  Object.assign(host.player, { x, y, z })
}

function meet(book: AlmanacAndRiddles, host: AlmanacJourney, name: AlmanacNeighbor) {
  move(host, almanacNeighbors[name])
  const event = book.nearbyEvent(host)
  expect(event?.label).toBe(`与${name}交谈`)
  const answer = event!.start()
  expect(answer).toMatchObject({ kind: 'talk', name, pitch: almanacNeighbors[name].pitch })
  if (answer?.kind !== 'talk') throw new Error('没有触发交谈')
  return answer
}

function observe(book: AlmanacAndRiddles, host: AlmanacJourney, from: number, to: number) {
  for (const entry of almanacEntries.slice(from, to)) {
    move(host, entry)
    expect(book.interact(host, book.observed.size % 2 ? 'R' : 'E')).toMatchObject({ kind: 'observe', id: entry.id })
    expect(book.interact(host, 'R')).toBeUndefined()
  }
}

function getClue(book: AlmanacAndRiddles, host: AlmanacJourney, id: Riddle) {
  if (id === 1) meet(book, host, '波波')
  else if (id === 4) meet(book, host, '玄伯')
  else {
    const bottle = riddleBottles.find(item => item.id === id)!
    move(host, bottle)
    expect(book.interact(host, 'R')).toBeUndefined()
    expect(book.interact(host, 'E')).toMatchObject({ kind: 'bottle', id })
    expect(book.interact(host, 'E')).toBeUndefined()
  }
  expect(book.clues.has(id)).toBe(true)
}

function memoryStorage() {
  const values = new Map<string, string>()
  return {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => { values.set(key, value) },
  }
}

const actors = Object.values(almanacNeighbors)
const sites = [...actors, ...almanacEntries, ...riddleBottles, ...treasureRiddles]
describe('四岛的落脚点', () => {
  it('新增八位，原有七位不重名，音高和风闻独立', () => {
    expect(almanacNames).toEqual(['花音', '五郎', '栗丸', '豆豆', '玄伯', '猿吉', '波波', '黑泽'])
    expect(new Set([...Object.keys(neighbors), ...almanacNames]).size).toBe(15)
    expect(new Set(actors.map(person => person.pitch)).size).toBe(8)
    expect(new Set(actors.map(person => person.note)).size).toBe(8)
    expect(actors.every(person => person.role && person.animal && person.pitch > 0)).toBe(true)
    expect(almanacEntries).toHaveLength(12)
    expect(new Set(almanacEntries.map(item => item.island)).size).toBe(4)
    expect(riddleBottles.map(b => b.id)).toEqual([2, 3])
    expect(treasureRiddles.map(t => t.id)).toEqual([1, 2, 3, 4])
  })

  it.each(sites)('落点 $id 的中心和脚下整圈贴地、无屋顶或障碍', point => {
    const { x, z, y, island } = point
    const actor = actors.some(person => person === point)
    expect(islandAt(x, z)).toBe(island)
    expect(y).toBe(walkingSurface(x, z))
    expect(y).toBe(terrainHeight(x, z))
    expect(y).toBeGreaterThan(.65)
    expect(obstructed(x, y, z)).toBe(false)
    if (actor) expect(reserved(point, island)).toBe(false)
    expect(terrainSlope(x, z)).toBeLessThan(actor ? .2 : .4)
    for (let i = 0; i < 16; i++) {
      const u = x + .4 * Math.cos(i * Math.PI / 8), v = z + .4 * Math.sin(i * Math.PI / 8)
      const foot = walkingSurface(u, v)
      expect(islandAt(u, v)).toBe(island)
      expect(foot).toBeGreaterThan(.5)
      expect(foot).toBe(terrainHeight(u, v))
      expect(Math.abs(foot - y)).toBeLessThan(actor ? .1 : .18)
      expect(obstructed(u, foot, v)).toBe(false)
    }
  })

  it('全部二十六个点彼此以及与原岛民、画架、旋风花和风道至少相隔 4.5 米', () => {
    const occupied = [...Object.values(neighbors), ...easels, ...windSites]
    for (const site of sites) {
      for (const point of occupied) expect(distance(site, point), String(site.id)).toBeGreaterThanOrEqual(4.5)
      occupied.push(site)
    }
  })

  it('藏宝诗里的浅岸、桥洞中线、南岬和东岸与地形同向', () => {
    const [tidal, creek, cape, maple] = treasureRiddles
    expect(tidal).toMatchObject({ x: -6, z: 70.5 })
    for (const crate of [{ x: -7.18, z: 69.7 }, { x: -5.44, z: 68.7 }]) {
      expect(distance(tidal, crate)).toBeGreaterThan(1.4)
    }
    expect(tidal.x).toBeGreaterThan(arch.x)
    expect(tidal.x).toBeLessThan(seaGate.x)
    expect(tidal.y).toBeLessThan(2)
    expect(creek.x).toBe(bridges[0].x)
    expect(creek.y).toBeLessThan(bridges[0].y)
    expect(bridges[0].z - creek.z).toBeGreaterThan(1)
    expect(bridges[0].z - creek.z).toBeLessThan(2)
    expect(cape.z).toBeGreaterThan(buildings.bath.z + 20)
    expect(cape.x).toBeGreaterThan(riddleBottles[1].x)
    expect(maple.x).toBeGreaterThan(buildings.shrine.x + 20)
  })
})

describe('偶遇与观察手帖', () => {
  it('寻人要和豆豆说过话，再见栗丸才领奖，反过来偶遇也能捎口信', () => {
    for (const reverse of [false, true]) {
      const book = new AlmanacAndRiddles(), host = journey()
      if (!reverse) {
        meet(book, host, '栗丸')
        meet(book, host, '栗丸')
      }
      expect(book.toggleOutfit('foxMask')).toBe(false)
      expect(meet(book, host, '豆豆').text).toContain('尾巴')
      expect(book.owned.size).toBe(0)
      const restored = new AlmanacAndRiddles(JSON.parse(JSON.stringify(book)))
      expect(meet(restored, host, '栗丸').text).toContain('半面具')
      expect(restored.toggleOutfit('foxMask', host)).toBe(true)
      expect(meet(restored, host, '豆豆').text).toContain('狐狸')
      expect(meet(restored, host, '栗丸').text).toContain('狐狸')
      expect([...restored.owned]).toEqual(['foxMask'])
      expect(renderAlmanacRumors(restored)).toContain(almanacNeighbors.豆豆.note)
    }
  })

  it('先领手帖，五种、十种回访各发一次，十二枚谢礼读档不重发', () => {
    const book = new AlmanacAndRiddles(), host = journey()
    move(host, almanacEntries[0])
    expect(book.interact(host, 'R')).toBeUndefined()
    expect(meet(book, host, '花音').text).toContain('观察手帖')
    observe(book, host, 0, 4)
    meet(book, host, '花音')
    expect(book.owned.size).toBe(0)
    observe(book, host, 4, 5)
    expect(meet(book, host, '花音').text).toContain('风车')
    expect([...book.owned]).toEqual(['pinwheelPin'])
    observe(book, host, 5, 9)
    meet(book, host, '花音')
    expect(host.pinecones).toBe(0)
    observe(book, host, 9, 10)
    expect(meet(book, host, '花音').text).toContain('徽章')
    expect(book.owned.has('starCharm')).toBe(true)
    expect(host.pinecones).toBe(12)
    const again = new AlmanacAndRiddles({ almanac: book.toJSON() })
    observe(again, host, 10, 12)
    expect(meet(again, host, '花音').text).toContain('十二篇')
    expect(host.pinecones).toBe(12)
    expect(again.earnings).toEqual({ pinecones: 12, seaGlass: 0 })
    expect(renderAlmanac(again).match(/<svg xmlns=/g)).toHaveLength(12)
  })

  it('攒足十篇才回花坡，可以一次领齐两档', () => {
    const book = new AlmanacAndRiddles(), host = journey()
    meet(book, host, '花音')
    observe(book, host, 0, 10)
    meet(book, host, '花音')
    expect([...book.owned]).toEqual(['pinwheelPin', 'starCharm'])
    expect(host.pinecones).toBe(12)
  })

  it('动态云蝶与玩家均须到达雾线，海上和斜射光柱内也能观察', () => {
    const book = new AlmanacAndRiddles(), host = journey()
    meet(book, host, '花音')
    const butterfly = { id: 'butterfly' as const, x: 20, y: 68, z: -20 }
    move(host, { ...butterfly, y: 67.99 })
    expect(book.interact(host, 'R', [butterfly])).toBeUndefined()
    move(host, butterfly)
    expect(book.interact(host, 'R', [{ ...butterfly, y: 67.9 }])).toBeUndefined()
    expect(book.interact(host, 'R', [butterfly])).toMatchObject({ id: 'butterfly' })
    const beam = sunbeams[0]
    move(host, { x: beam.x + .23 * 20, y: beam.y + 20, z: beam.z })
    expect(book.interact(host, 'R')).toMatchObject({ id: 'light' })
    for (const [landmark, id] of [[arch, 'firefly'], [seaGate, 'torii']] as const) {
      move(host, { ...landmark, y: .5 })
      expect(book.interact(host, 'R')).toMatchObject({ id })
    }
    for (const entry of almanacEntries) {
      expect(canObserve(entry, entry)).toBe(true)
      expect(canObserve({ ...entry, y: entry.y + 100 }, entry)).toBe(false)
    }
  })

  it('五郎等玩家接诗，玄伯认得山巅铃声，黑泽先烘干再回满', () => {
    const book = new AlmanacAndRiddles(), host = journey()
    const [choice] = meet(book, host, '五郎').choices
    expect(host.pinecones).toBe(0)
    book.talk(host, '五郎', choice.action)
    expect(host.pinecones).toBe(8)
    new AlmanacAndRiddles(book.toJSON()).talk(host, '五郎', choice.action)
    expect(host.pinecones).toBe(8)
    expect(meet(book, host, '玄伯').text).toContain('诗笺')
    host.summitPlayed = true
    expect(meet(book, host, '玄伯').text).toContain('回家')
    expect(meet(book, host, '猿吉').text).toContain('滑翔')
    meet(book, host, '黑泽')
    expect(host.player.dew).toBe(0)
    expect(host.player.fluff).toBe(7)
    expect(renderAlmanacRumors(book)).not.toContain(almanacNeighbors.花音.note)
  })
})

describe('不标坐标的藏宝诗笺', () => {
  it.each(treasureRiddles)('第 $id 张先拿诗笺再奏笛，半径和奖励严格防重', chest => {
    const { id } = chest
    const book = new AlmanacAndRiddles(), host = journey()
    move(host, chest)
    expect(book.chestPose(id)).toBeUndefined()
    expect(book.interact(host, 'R')).toBeUndefined()
    expect(book.interact(host, 'E')).toBeUndefined()
    expect(renderRiddles(book)).not.toContain(chest.poem)
    getClue(book, host, id)
    expect(renderRiddles(book)).toContain(chest.poem)
    expect(renderRiddles(book)).not.toContain(chest.keepsake)
    expect(treasureRadius).toBe(4.5)
    move(host, { ...chest, x: chest.x + 4.51 })
    expect(book.interact(host, 'R')).toBeUndefined()
    move(host, { ...chest, y: chest.y + 5 })
    expect(book.interact(host, 'E')).toBeUndefined()
    move(host, { ...chest, x: chest.x + 4.5 })
    expect(book.nearbyEvent(host)?.label).toBe('吹响苇笛')
    expect(book.interact(host, 'R', [], 10)).toMatchObject({ kind: 'chest', id })
    expect(book.chestPose(id, 10)!.offsetY).toBeLessThan(0)
    expect(book.chestPose(id, 11)!.lidRadians).toBeGreaterThan(1)
    expect(book.chestPose(id, 11)!.glow).toBeGreaterThan(0)
    expect(renderRiddles(book)).toContain(chest.keepsake)
    move(host, chest)
    expect(book.interact(host, 'E')).toBeUndefined()
    expect(book.interact(host, 'R')).toBeUndefined()
    const restored = new AlmanacAndRiddles(book.toJSON())
    expect(restored.chestPose(id, 0)).toMatchObject({ lidRadians: 1.92, glow: 0 })
    expect(restored.interact(host, 'R')).toBeUndefined()
    expect(host.pinecones).toBe(chest.pinecones)
    expect(host.seaGlass).toBe(chest.seaGlass)
    expect(restored.earnings).toEqual({ pinecones: chest.pinecones, seaGlass: chest.seaGlass })
  })

  it('任意两张可领包袱，四箱可用情境 E 开启，顺序不影响奖品', () => {
    const book = new AlmanacAndRiddles(), host = journey()
    for (const id of [4, 3, 2, 1] as const) {
      if (!book.clues.has(id)) getClue(book, host, id)
      move(host, treasureRiddles.find(site => site.id === id)!)
      const event = book.nearbyEvent(host)!
      expect(event.start()).toMatchObject({ kind: 'chest', id })
      expect(event.start()).toBeUndefined()
      meet(book, host, '波波')
      expect(book.owned.has('furoshiki')).toBe(book.solved.size >= 2)
    }
    expect(book.solved.size).toBe(4)
    expect(book.earnings).toEqual({ pinecones: 50, seaGlass: 12 })
    expect(host.pinecones).toBe(50)
    expect(host.seaGlass).toBe(12)
    expect(renderRiddles(book).match(/已珍藏/g)).toHaveLength(4)
  })

  it('交互提示不提前发奖，离开现场后旧提示失效', () => {
    const host = journey(), book = new AlmanacAndRiddles()
    move(host, riddleBottles[0])
    const pending = book.nearbyEvent(host)!
    move(host, { x: 0, y: 200, z: 0 })
    expect(pending.start()).toBeUndefined()
    expect(book.clues.size).toBe(0)
  })

  it('先找到两只瓶子再结识波波，可在同一次谈话中收下首张诗笺和包袱', () => {
    const book = new AlmanacAndRiddles(), host = journey()
    for (const { id } of riddleBottles) {
      getClue(book, host, id)
      move(host, treasureRiddles.find(site => site.id === id)!)
      expect(book.interact(host, 'R')?.kind).toBe('chest')
    }
    const answer = meet(book, host, '波波')
    expect(answer.text).toContain('第一张')
    expect(answer.text).toContain('包袱')
    expect(book.clues.has(1)).toBe(true)
    expect(book.owned.has('furoshiki')).toBe(true)
    expect(meet(book, host, '波波').text).not.toContain('送你')
  })

  it('每款邮票和藏宝图都有独立插画、可读标题和局部水彩滤镜', () => {
    const art = [...almanacEntries.map(item => observationStamp(item.id)), ...treasureRiddles.map(item => treasureMap(item.id))]
    expect(new Set(art).size).toBe(16)
    for (const svg of art) {
      expect(svg).toContain('role="img"')
      expect(svg).toContain('<title>')
      expect(svg).toContain('feDisplacementMap')
      expect(svg).toContain('<path')
      expect(svg).not.toMatch(/NaN|undefined|<script|<image/)
    }
    for (const clue of treasureRiddles) expect(clue.poem).not.toMatch(/[0-9]|坐标|米/)
  })
})

describe('装扮和存档', () => {
  it('小浪在旅程中途新送的草帽可以和扩展装扮同戴，旧版摘帽状态优先', () => {
    const host = journey(), book = new AlmanacAndRiddles()
    meet(book, host, '豆豆')
    meet(book, host, '栗丸')
    book.toggleOutfit('foxMask', host)
    expect(book.toggleOutfit('hat', host)).toBe(false)
    host.rewards.add('hat')
    host.wearingHat = true
    book.syncHat(host)
    expect(book.worn).toEqual(new Set(['hat', 'foxMask']))
    const reloaded = new AlmanacAndRiddles({ rewards: ['hat'], wearingHat: false, almanac: book.toJSON() })
    expect([...reloaded.worn]).toEqual(['foxMask'])
    expect(reloaded.owned.has('hat')).toBe(true)
  })

  it('旧旅程的草帽开关与手账双向同步，未知物品、伪造穿戴和重复项都被过滤', () => {
    const host = journey(), book = new AlmanacAndRiddles({ rewards: ['hat'], met: ['花音'] })
    expect(book.hasHandbook).toBe(false)
    expect(book.worn.has('hat')).toBe(true)
    expect(new AlmanacAndRiddles({ rewards: ['hat'], wearingHat: false }).worn.size).toBe(0)
    host.rewards.add('hat')
    host.wearingHat = true
    expect(book.toggleOutfit('hat', host)).toBe(true)
    expect(host.wearingHat).toBe(false)
    host.wearingHat = true
    expect(renderOutfits(book, host)).toContain('aria-pressed="true"')
    const partial = new AlmanacAndRiddles({ version: 1, owned: ['hat', 'fake'], worn: ['hat', 'starCharm', 'fake'],
      met: ['陌生人'], observed: ['crab', 'crab', 'fake'], solved: [2, 2, -3, '4'], clues: {}, recited: true })
    expect([...partial.owned]).toEqual(['hat'])
    expect([...partial.worn]).toEqual(['hat'])
    expect([...partial.observed]).toEqual(['crab'])
    expect([...partial.clues]).toEqual([2])
    expect(partial.earnings).toEqual({ pinecones: 11, seaGlass: 3 })
  })

  it('五件自由叠穿，逐件取下，手账点击、独立存储及嵌入式读档均保留状态', () => {
    const storage = memoryStorage(), host = journey(), book = new AlmanacAndRiddles()
    host.rewards.add('hat')
    meet(book, host, '花音')
    observe(book, host, 0, 12)
    meet(book, host, '花音')
    meet(book, host, '栗丸')
    meet(book, host, '豆豆')
    meet(book, host, '栗丸')
    for (const id of [1, 4] as const) {
      getClue(book, host, id)
      move(host, treasureRiddles.find(site => site.id === id)!)
      book.interact(host, 'R')
    }
    meet(book, host, '波波')
    expect(outfitIds).toEqual(['hat', 'foxMask', 'pinwheelPin', 'furoshiki', 'starCharm'])
    expect(book.owned).toEqual(new Set(outfitIds))
    for (const id of outfitIds) {
      expect(book.toggleOutfit(id, host)).toBe(true)
      expect(book.worn.has(id)).toBe(true)
      expect(renderOutfits(book, host)).toContain(outfits[id].name)
    }
    expect(book.worn.size).toBe(5)
    expect(book.save(storage)).toBe(true)
    const restored = AlmanacAndRiddles.load(storage)
    expect(restored.worn).toEqual(new Set(outfitIds))
    expect(restored.earnings).toEqual({ pinecones: host.pinecones, seaGlass: host.seaGlass })
    const button = { dataset: { outfit: 'hat' }, onclick: () => {}, setAttribute: vi.fn(), textContent: '' }
    bindOutfits({ querySelectorAll: () => [button] } as unknown as ParentNode, restored, host)
    button.onclick()
    expect(button.setAttribute).toHaveBeenCalledWith('aria-pressed', 'false')
    expect(host.wearingHat).toBe(false)
    expect(restored.worn.size).toBe(4)
    const roundTrip = new AlmanacAndRiddles(JSON.parse(JSON.stringify({
      rewards: ['hat'], wearingHat: host.wearingHat, almanac: restored,
    })))
    expect(roundTrip.worn).toEqual(restored.worn)
    for (const id of outfitIds.slice(1)) roundTrip.toggleOutfit(id, host)
    expect(roundTrip.worn.size).toBe(0)
    expect(roundTrip.owned.size).toBe(5)
    roundTrip.save(storage)
    expect(AlmanacAndRiddles.load(storage).worn.size).toBe(0)
  })

  it('localStorage 损坏、禁用或空间不足时仍能在内存游玩', () => {
    const storage = memoryStorage()
    storage.setItem(almanacSaveKey, '{')
    const book = AlmanacAndRiddles.load(storage)
    expect(book.saved).toBe(false)
    meet(book, journey(), '花音')
    expect(book.save({ ...storage, setItem() { throw new Error('quota') } })).toBe(false)
    expect(book.hasHandbook).toBe(true)
    expect(book.save(storage)).toBe(true)
    expect(AlmanacAndRiddles.load(storage).hasHandbook).toBe(true)
  })
})
