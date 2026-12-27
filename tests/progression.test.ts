import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Flight, Rally, rings } from '../src/game/activities'
import { talk } from '../src/game/dialogue'
import { Expedition, finds, names, neighbors } from '../src/game/expedition'
import { cones, piles, shards, trinkets } from '../src/game/trails'
import { idle, PlayerPhysics, STEP } from '../src/player/playerPhysics'
import { easels, flowers, ground, obstructed, signs, walkingSurface } from '../src/world/islandLayout'
import { clamp, distance, terrainHeight } from '../src/world/islandTerrain'
import { postcard } from '../src/ui/postcards'

function journey() { return new Expedition(new PlayerPhysics()) }

beforeEach(() => {
  const saves = new Map<string, string>()
  vi.stubGlobal('localStorage', { getItem: (key: string) => saves.get(key), setItem: (key: string, value: string) => saves.set(key, value) })
})
afterEach(() => vi.unstubAllGlobals())

function gather(trip: Expedition, items: typeof trinkets) {
  for (const item of items) {
    const south = item.z + (item.id.startsWith('under-') ? 1.15 : 0)
    Object.assign(trip.player, { x: item.x, y: Math.max(0, ground(item.x, south)), z: south })
    if (item.pile) trip.rustle(0)
    for (let attempt = 0; attempt < 3 && !trip.collected.has(item.id); attempt++) trip.gather(1)
    expect(trip.collected.has(item.id), item.id).toBe(true)
  }
}

it('交互按三维距离仲裁，跳过失效、越界点位，不改写候选表', () => {
  const trip = journey(), site = neighbors.松伯
  Object.assign(trip.player, site, { x: site.x + 1 })
  trip.hooks.talk = vi.fn()
  const offers = Object.freeze([
    { site: { ...site, x: site.x + 1, y: site.y + 1.3 }, radius: 2, label: '上层' },
    { site: { ...site, x: site.x + .9 }, radius: 1, label: '已完成', enabled: () => false },
    { site: { ...site, x: site.x + .6 }, radius: .3, label: '过远' },
  ])
  const nearest = trip.nearbyEvent(offers)
  expect(nearest?.label).toBe('与松伯交谈')
  nearest?.start?.()
  expect(trip.hooks.talk).toHaveBeenCalledWith('松伯')
  trip.player.y += 1
  expect(trip.nearbyEvent(offers)?.label).toBe('上层')
})

it.each(cones.filter(item => item.id.startsWith('under-')))('$id 隔桥板不拾取，绕到桥侧才可拾取', item => {
  const trip = journey()
  Object.assign(trip.player, { ...item, y: ground(item.x, item.z) })
  trip.gather(0)
  expect(trip.collected.has(item.id)).toBe(false)
  trip.player.z += 1.15
  trip.player.y = item.y - 1.66
  trip.gather(0)
  expect(trip.collected.has(item.id)).toBe(false)
  gather(trip, [item])
})

function fly(trip: Expedition, forward = 0) {
  const game = new Flight(trip.player), chime = vi.fn()
  for (let tick = 0; tick < 20 / STEP && !game.finished && !game.failed; tick++) {
    const target = game.target, player = trip.player
    const turn = Math.atan2(target.x - player.x, player.z - target.z) - player.yaw
    game.step(STEP, { ...idle(), forward, right: clamp(Math.sin(turn) * 4, -1, 1) }, trip, chime)
  }
  expect(game.finished).toBe(true)
  expect(chime).toHaveBeenCalledTimes(6)
  return game
}

function rally(trip: Expedition, target: number) {
  const game = new Rally(trip.player)
  const prizes: string[] = []
  for (let tick = 0; tick < 60 / STEP && game.count < target; tick++) {
    const input = idle()
    if (game.incoming) {
      input.forward = Math.sign(trip.player.x - game.target.x)
      input.right = Math.sign(trip.player.z - game.target.z)
      if (game.phase >= .78) input[(['pressed','interact','flute'] as const)[game.count % 3]] = true
    }
    const prize = game.step(STEP, input, trip, () => {})
    if (prize) prizes.push(prize)
    if (game.count === 9) expect(trip.rewards.has('fruit-2')).toBe(false)
    if (game.count === 10) expect(trip.rewards.has('fruit-2')).toBe(true)
    if (game.count === 17) expect(trip.wearingHat).toBe(false)
  }
  expect(game.count).toBe(target)
  return prizes
}

describe('按键与寻路', () => {
  it.each([.18, .215, .24])('空中按住 %s 秒，松开才拔高且可以重新衔接滑翔', duration => {
    const player = new PlayerPhysics({ x: 0, y: 45, z: 70 })
    for (let tick = 0; tick < Math.round(duration / STEP); tick++) player.step(STEP, { ...idle(), jump: true, pressed: !tick })
    expect(player.fluff).toBe(1)
    player.step(STEP, idle())
    expect(player.vy).toBeGreaterThan(10)
    expect(player.fluff).toBe(0)
    for (let tick = 0; tick < 90; tick++) player.step(STEP, { ...idle(), jump: true, pressed: !tick })
    expect(player.mode).toBe('glide')
  })
  it('五块案内板、七位邻里与拾取物均有可站立的地面或水面', () => {
    expect(names).toHaveLength(7)
    expect(signs).toHaveLength(5)
    for (const site of [...signs, ...Object.values(neighbors), ...piles]) {
      expect(site.y).toBeCloseTo(walkingSurface(site.x, site.z), 4)
      expect(obstructed(site.x, site.y, site.z)).toBe(false)
    }
    expect(cones.filter(item => !item.pile).length).toBeGreaterThanOrEqual(55)
    expect(shards).toHaveLength(14)
    expect(new Set(trinkets.map(item => item.id)).size).toBe(trinkets.length)
    for (const item of trinkets) {
      expect(obstructed(item.x, item.y, item.z)).toBe(false)
      const floor = item.id.startsWith('under') ? terrainHeight(item.x, item.z) : walkingSurface(item.x, item.z)
      expect(item.y - Math.max(floor, 0)).toBeGreaterThan(.35)
      expect(item.y - Math.max(floor, 0)).toBeLessThan(.8)
    }
    const trip = journey()
    gather(trip, trinkets)
    expect([trip.pinecones, trip.seaGlass]).toEqual([cones.length, 14])
    expect(journey().collected).toEqual(trip.collected)
  })
  it('落叶未吹不发奖，弹起后读档可续拾，重复吹奏不复制', () => {
    const trip = journey(), pile = piles[0], hidden = cones.find(item => item.pile === pile.id)!
    Object.assign(trip.player, pile)
    trip.gather(0)
    expect(trip.collected.has(hidden.id)).toBe(false)
    trip.rustle(0)
    trip.gather(.1)
    expect(trip.collected.has(hidden.id)).toBe(false)
    const restored = journey()
    gather(restored, [hidden])
    const balance = restored.pinecones
    restored.rustle(2)
    restored.gather(3)
    expect(restored.pinecones).toBe(balance)
  })
})

describe('七位邻里的夏日来信', () => {
  it('旧档保留探索奖励；存储被禁用也能继续投递和游玩', () => {
    localStorage.setItem('shiokaze.journey.1', JSON.stringify({ rewards: ['fruit-1', 'silver-2'], postcards: ['汐见夏港'], awake: ['flower-1'] }))
    const old = journey()
    expect([old.player.capacity, old.player.silver, old.postcards.size, old.player.awake.size]).toEqual([2, 1, 1, 1])
    vi.stubGlobal('localStorage', { getItem() { throw new Error('disabled') }, setItem() { throw new Error('disabled') } })
    const session = journey()
    talk(session, '松伯'); talk(session, '云婆婆')
    expect(session.saved).toBe(false)
    expect(session.returnToPort().capacity).toBe(2)
    expect(session.mailDelivered.size).toBe(1)
  })
  it('前置相遇不误投，任意三景即可鼓励墨墨，信与回礼只交一次', () => {
    const trip = journey()
    talk(trip, '墨墨'); talk(trip, '云婆婆')
    expect(trip.mailDelivered.size).toBe(0)
    expect(talk(trip, '松伯').text).toContain('两张')
    for (const name of ['墨墨', '云婆婆'] as const) { talk(trip, name); talk(trip, name) }
    expect(trip.mailDelivered.size).toBe(2)
    expect(trip.pinecones).toBe(6)
    expect(trip.rewards.has('fruit-6')).toBe(true)
    for (const index of [5, 1]) trip.postcards.add(easels[index].name)
    talk(trip, '墨墨', 'show')
    expect(trip.player.silver).toBe(0)
    trip.postcards.add(easels[3].name)
    expect(talk(trip, '墨墨').choices[0].action).toBe('show')
    talk(trip, '墨墨', 'show')
    expect(journey().player.silver).toBe(1)
    expect(new Set(easels.map((_, index) => postcard(index, true))).size).toBe(6)
  })
  it('松果十四枚不能换，十五一颗，三十封顶，茶话不扣款', () => {
    const trip = journey()
    gather(trip, cones.slice(0, 14))
    expect(talk(trip, '茶婶', 'tea').text).toContain('东南')
    talk(trip, '茶婶', 'trade')
    expect(trip.pinecones).toBe(14)
    gather(trip, cones.slice(14, 15))
    talk(trip, '茶婶', 'trade')
    expect(trip.pinecones).toBe(0)
    gather(trip, cones.slice(15, 45))
    talk(trip, '茶婶', 'trade'); talk(trip, '茶婶', 'trade')
    expect(journey().pinecones).toBe(15)
    expect([...trip.rewards]).toEqual(['fruit-3', 'fruit-4'])
  })
  it('七片不够，八片点灯，未找回音簧先登顶也可补奏', () => {
    const trip = journey()
    talk(trip, '松伯')
    gather(trip, shards.slice(0, 7))
    talk(trip, '璃音', 'repair')
    expect(trip.seaGlass).toBe(7)
    expect(trip.perform()).toBe(false)
    expect(journey().summitPlayed).toBe(true)
    expect(talk(trip, '松伯').text).toContain('欢迎回港')
    gather(trip, shards.slice(7))
    talk(trip, '璃音', 'repair'); talk(trip, '璃音', 'repair')
    expect(journey().seaGlass).toBe(6)
    expect(trip.hasCopperReed).toBe(true)
    expect(trip.rewards.has('fruit-7')).toBe(true)
    expect(trip.fullResonance).toBe(false)
    expect(trip.perform()).toBe(true)
    expect(talk(trip, '松伯').text).toContain('四座岛')
    expect(journey().fullResonance).toBe(true)
  })
})

describe('夏滨与竹溪实景挑战', () => {
  it('跑位击球至 18 拍，两次奖励分开发放', () => {
    const trip = journey()
    expect(talk(trip, '小浪').choices[0].action).toBe('battledore')
    expect(rally(trip, 18)).toHaveLength(2)
    expect(journey().bestRally).toBe(18)
    expect(journey().wearingHat).toBe(true)
  })
  it('站错落点挥拍无效，落地断连但保留最佳成绩', () => {
    const trip = journey(), game = new Rally(trip.player)
    for (let tick = 0; tick < 680; tick++) {
      game.step(STEP, { ...idle(), right: game.count ? -1 : 0, pressed: game.window }, trip, () => {})
    }
    expect(game.count).toBe(0)
    expect(trip.bestRally).toBe(1)
  })
  it('穿越六个环面才开风柱，可重飞刷新最快用时', () => {
    const trip = journey()
    expect(talk(trip, '阿澈').choices[0].action).toBe('flightTrial')
    const miss = new Flight(trip.player)
    trip.player.x -= 6
    for (let tick = 0; tick < 500 && !miss.failed; tick++) miss.step(STEP, idle(), trip, () => {})
    expect(miss.failed).toBe(true)
    expect(trip.bestFlight).toBe(0)
    expect(trip.player.awake.size).toBe(0)
    expect(rings).toHaveLength(6)
    expect(fly(trip).record).toBe(true)
    const best = fly(trip, 1)
    expect(best.record).toBe(true)
    expect(fly(trip).record).toBe(false)
    expect(journey().bestFlight).toBe(best.elapsed)
    expect(trip.player.awake.has(flowers[2].id)).toBe(true)
    expect(trip.player.capacity).toBe(2)
  })
  it('一份新档走完所有发奖路径，重载保留 11 风绒、2 银辉与草帽选择', () => {
    const trip = journey()
    for (const name of names) talk(trip, name)
    gather(trip, cones.slice(0, 24)); gather(trip, shards.slice(0, 8))
    talk(trip, '茶婶', 'trade'); talk(trip, '茶婶', 'trade'); talk(trip, '璃音', 'repair')
    for (const site of easels) trip.postcards.add(site.name)
    talk(trip, '墨墨', 'show')
    rally(trip, 18); fly(trip)
    trip.player.awake.add(flowers[6].id)
    for (const item of finds) {
      Object.assign(trip.player, { x: item.x, y: item.y - .7, z: item.z })
      expect(distance(trip.player, item)).toBe(0)
      expect(trip.collect()).toBe(item.id)
      expect(trip.collect()).toBeUndefined()
    }
    trip.wearingHat = false
    trip.muted = true
    trip.perform()
    const restored = journey()
    expect(restored.rewards).toEqual(trip.rewards)
    expect(restored.met.size).toBe(7)
    expect(restored.postcards.size).toBe(6)
    expect(restored.mailDelivered.size).toBe(2)
    expect(restored.pinecones + restored.seaGlass).toBe(0)
    expect(restored.rewards.has('hat')).toBe(true)
    expect(restored.wearingHat).toBe(false)
    expect(restored.muted).toBe(true)
    expect(restored.fullResonance).toBe(true)
    expect(restored.returnToPort().capacity).toBe(11)
    expect(restored.player.silver).toBe(2)
  })
})
