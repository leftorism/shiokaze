import { describe, expect, it, vi } from 'vitest'
import { BoatController, boatDeck, navigable } from '../src/player/boatController'
import { BUFFER, COYOTE, idle, PlayerPhysics, STEP } from '../src/player/playerPhysics'
import type { Controls } from '../src/player/playerPhysics'
import { breakwater, buildings, docks, fishingBerths, flowers, ground, lanterns, spawn, sunbeams, winds, windSites } from '../src/world/islandLayout'
import { distance, islandAt, islandPaths, islands, LIMIT, shore, trail } from '../src/world/islandTerrain'
import { Expedition, finds } from '../src/game/expedition'
import type { Fruit } from '../src/game/expedition'

function run(player: PlayerPhysics, duration: number, input: Partial<Controls> = {}) {
  const control = { ...idle(), ...input }
  for (let tick = 0; tick < Math.round(duration / STEP); tick++) {
    player.step(STEP, control)
    control.pressed = control.interact = control.flute = false
  }
}
const flat = () => 0
const high = { x: 10, y: 51, z: 28 }

describe('小鼯鼠移动', () => {
  it.each([trail.slice(0, 345), ...islandPaths].flatMap(path => [path, [...path].reverse()]).map(route => ({ route, name: islandAt(route[0].x, route[0].z) })))('$name 沿缓坡步道上山或下山', ({ route }) => {
    const player = new PlayerPhysics(route[0])
    for (const point of route.slice(1)) {
      for (let tick = 0; tick < 90 && distance(player, point) > .22; tick++) {
        const yaw = Math.atan2(point.x - player.x, player.z - point.z)
        run(player, STEP, { yaw, forward: 1 })
      }
      expect(distance(player, point), `卡点 ${point.x}, ${point.z}`).toBeLessThan(.25)
    }
    expect(player.y).toBeCloseTo(route.at(-1)!.y, 0)
  })
  it('走跑、130 ms 土狼时间与超时拒绝', () => {
    expect(COYOTE).toBe(.13)
    const walk = new PlayerPhysics({ ...high, y: 0 }, flat), sprint = new PlayerPhysics({ ...high, y: 0 }, flat)
    run(walk, 1, { right: 1 })
    run(sprint, 1, { right: 1, run: true })
    expect(sprint.x - walk.x).toBeGreaterThan(2)
    for (const duration of [.115, .15]) {
      const player = new PlayerPhysics(high, x => x <= 10 ? 51 : 0)
      run(player, duration, { right: 1 })
      expect(player.mode).toBe('air')
      run(player, STEP, { pressed: true, jump: true })
      expect(player.vy > 0).toBe(duration < COYOTE)
    }
  })

  it.each([0, 1, 3, 6])('P1-06 单绒顶坡 5000 帧，反跳后第 %i 帧掉头也不能越阶', delay => {
    const player = new PlayerPhysics({ x: 0, z: 28.8, y: ground(0, 28.8) })
    let peak = player.y, turn = 0, attempts = 0
    for (let frame = 0; frame < 5000; frame++) {
      const pressed = delay > 0 && player.mode === 'walk' && !player.fluff && frame % 12 === 0
      if (pressed) { turn = frame + delay; attempts++ }
      player.step(STEP, { ...idle(), pressed, jump: pressed, forward: frame < turn ? -1 : 1, run: true })
      peak = Math.max(peak, player.y)
    }
    if (delay) expect(attempts).toBeGreaterThan(0)
    expect(peak).toBeGreaterThan(48)
    expect(peak).toBeLessThan(56)
    expect(player.awake.size).toBe(0)
  })
  it('陡壁脱离跳只有一次，只向下坡推，直到重新踩上缓坡', () => {
    const player = new PlayerPhysics({ x: 0, y: 50, z: 28 }, east => 50 + east * 2.5)
    player.fluff = 0
    run(player, STEP, { pressed: true, right: 1 })
    expect(player.vy).toBeCloseTo(5.4 - STEP * 23)
    expect(player.vx).toBeLessThan(0)
    run(player, 1)
    expect(player.mode).toBe('walk')
    run(player, STEP, { pressed: true, right: -1 })
    expect(player.vy).toBeLessThanOrEqual(0)
    expect(player.coyote).toBe(0)
  })

  it('落地前 120 ms 预输入生效，超时失效且不误耗风绒', () => {
    expect(BUFFER).toBe(.12)
    for (const height of [.105, .28]) {
      const player = new PlayerPhysics({ ...high, y: height }, flat)
      run(player, .18, { pressed: true })
      expect(player.vy > 0).toBe(height < .2)
      expect(player.fluff).toBe(1)
    }
  })

  it('短按释放才旋尾，每次消耗一颗，空槽不再拔高', () => {
    const player = new PlayerPhysics(high, flat)
    player.fluff = player.capacity = 2
    for (let count = 2; count >= 1; count--) {
      run(player, .09, { jump: true, pressed: true })
      expect(player.fluff).toBe(count)
      run(player, STEP)
      expect(player.vy).toBeGreaterThan(10)
      expect(player.spin).toBeGreaterThan(.4)
      expect(player.fluff).toBe(count - 1)
    }
    const before = player.vy
    run(player, .05, { pressed: true })
    expect(player.vy).toBeLessThan(before)
    expect(player.fluff).toBe(0)
  })

  it('直壁抓爬消耗体力、翻越崖顶并在平台恢复', () => {
    const player = new PlayerPhysics({ x: 9, y: 0, z: 20 }, x => x < 10 ? 0 : 5)
    run(player, .8, { right: 1, run: true })
    expect(player.mode).toBe('climb')
    expect(player.y).toBeGreaterThan(2)
    expect(player.fluff).toBeLessThan(1)
    run(player, 1.6, { right: 1, run: true })
    expect(player.mode).toBe('walk')
    expect(player.y).toBe(5)
    expect(player.x).toBeGreaterThan(12)
    expect(player.fluff).toBe(1)
  })

  it('长按展开，不误旋尾；俯冲提速，拉升消耗速度并短暂爬升', () => {
    const player = new PlayerPhysics(high, flat)
    run(player, 1, { pressed: true, jump: true })
    expect(player.mode).toBe('glide')
    expect(player.fluff).toBe(1)
    const cruising = player.speed
    run(player, 3, { forward: 1, jump: true })
    expect(player.speed).toBeGreaterThan(cruising + 8)
    expect(player.vy).toBeLessThan(-9)
    run(player, .55, { forward: -1, jump: true })
    expect(player.speed).toBeLessThan(18)
    expect(player.vy).toBeGreaterThan(0)
    run(player, 1, { forward: -1, jump: true })
    expect(player.vy).toBeLessThan(0)
  })

  it('银辉风铃草叠加 22% 攀速、12% 旋尾冲量和滑翔保持', () => {
    const climb: number[] = [], jump: number[] = [], sink: number[] = []
    for (const level of [0, 1, 2]) {
      const player = new PlayerPhysics({ x: 9, y: 0, z: 20 }, x => x < 10 ? 0 : 15)
      player.silver = level
      run(player, .8, { right: 1, run: true })
      climb.push(player.y)
      const flyer = new PlayerPhysics(high, flat)
      flyer.silver = level
      run(flyer, STEP, { pressed: true })
      jump.push(flyer.vy + 23 * STEP)
      run(flyer, 2, { jump: true })
      sink.push(flyer.vy)
    }
    expect(climb[1] / climb[0]).toBeCloseTo(1.22, 5)
    expect(climb[2] / climb[0]).toBeCloseTo(1.44, 5)
    expect(jump[1] / jump[0]).toBeCloseTo(1.12, 5)
    expect(jump[2] / jump[0]).toBeCloseTo(1.24, 5)
    expect(sink[2]).toBeGreaterThan(sink[1])
    expect(sink[1]).toBeGreaterThan(sink[0])
  })

  it('72 m 起凝露，三道斜射木漏日、每盏灯与温泉均一帧烘干', () => {
    for (const height of [71.99, 72]) {
      const player = new PlayerPhysics({ ...high, y: height }, () => height)
      run(player, 6)
      expect(player.dew).toBe(height >= 72 ? 1 : 0)
      expect(player.available).toBe(height >= 72 ? 0 : 1)
    }
    const beams = sunbeams.map(site => ({ x: site.x + 4.6, y: site.y + 20, z: site.z }))
    for (const site of [...beams, ...lanterns, buildings.bath]) {
      const player = new PlayerPhysics(site)
      player.capacity = player.dew = 4
      player.fluff = 0
      run(player, STEP)
      expect([player.dew, player.fluff]).toEqual([0, 4])
    }
  })
})

describe('邮便小木船', () => {
  it.each(docks)('$id 可呼船、登船、跳回甲板，航行时拒绝异地召回', dock => {
    const player = new PlayerPhysics(dock.bell)
    run(player, STEP, { interact: true })
    expect(distance(player.boat, dock.berth)).toBe(0)
    Object.assign(player, { x: dock.x + 1.5, z: dock.berth.z })
    run(player, STEP, { interact: true })
    expect(player.riding).toBe(true)
    expect(player.shadowY).toBe(boatDeck)
    expect(player.boat.call(docks[0])).toBe(false)
    run(player, 1, { pressed: true })
    expect(player.riding).toBe(false)
    expect(player.mode).toBe('walk')
    expect(player.y).toBe(spawn.y)
    expect(Math.abs(player.x - dock.x)).toBeLessThan(2)
  })

  it('航行、转舵、尾迹和中途跳海后可游回登船', () => {
    const player = new PlayerPhysics()
    run(player, STEP, { interact: true })
    run(player, 1.3, { forward: 1, right: -.3 })
    expect(player.boat.z).toBeGreaterThan(94)
    expect(player.boat.x).toBeGreaterThan(5)
    expect(player.boat.wake.length).toBeGreaterThan(8)
    expect(player.boat.speed).toBeGreaterThan(12)
    run(player, 1.3, { interact: true })
    expect(player.mode).toBe('swim')
    expect(player.shadowY).toBe(0)
    run(player, STEP, { interact: true })
    expect(player.riding).toBe(true)
  })

  it('渔船侧泊让出倒船通道，同时阻挡船身、船首和转舵扫过', () => {
    const boat = new BoatController()
    boat.underway = true
    boat.step(1.75, -1, 0)
    expect(boat.z).toBeLessThan(docks[0].berth.z - 9)
    for (const berth of fishingBerths) {
      expect(shore('main', berth.x, berth.z)).toBeLessThan(-3)
      expect(navigable(berth.x + 2.39, berth.z)).toBe(false)
      expect(navigable(berth.x + 2.5, berth.z)).toBe(true)
      expect(navigable(berth.x + 3.5, berth.z, Math.PI / 2)).toBe(false)
      Object.assign(boat, { x: berth.x, z: berth.z + 10, yaw: 0, speed: 14 })
      boat.step(1, 1, 0)
      expect(boat.z - berth.z).toBeGreaterThanOrEqual(4.55)
      expect(boat.z - berth.z).toBeLessThan(4.86)
    }
  })

  it('四岸不可高速穿越，倒船可脱离，最远航行不越界', () => {
    for (const key of ['main', 'spring', 'autumn', 'reef'] as const) {
      const island = islands[key]
      const boat = new BoatController()
      Object.assign(boat, { x: island.x + island.radius + 16, z: island.z, yaw: -Math.PI / 2, underway: true })
      boat.step(8, 1, 0)
      expect(navigable(boat.x, boat.z)).toBe(true)
      expect(shore(key, boat.x, boat.z)).toBeLessThanOrEqual(-2.8)
      expect(boat.x).toBeGreaterThan(island.x)
      const stalled = boat.x
      boat.step(1, -1, 0)
      expect(boat.x).toBeGreaterThan(stalled + 3)
    }
    const boat = new BoatController()
    Object.assign(boat, { x: 190, z: 200, yaw: Math.PI / 2, underway: true })
    boat.step(10, 1, 0)
    expect(boat.x).toBe(LIMIT - 3)
  })
})

describe('风道与跨海', () => {
  it.each([1, 55, 62])('P1-05 北侧跳船，每 %i 帧旋尾并开翼，不能从海面取得登礁许可', cadence => {
    const player = new PlayerPhysics({ x: -18, z: 122.5, y: 0 })
    Object.assign(player.boat, { x: -18, z: 122.5, yaw: Math.PI, underway: true })
    player.capacity = player.fluff = 11
    player.silver = 2
    run(player, STEP, { pressed: true, forward: 1, yaw: Math.PI })
    let peak = 0, glided = false, closest = -Infinity, permitted = false
    for (let frame = 0; frame < 2400; frame++) {
      player.step(STEP, { ...idle(), yaw: Math.PI, jump: true, instantSpin: frame % cadence === 0, forward: player.mode === 'glide' ? 0 : 1 })
      glided ||= player.mode === 'glide'
      peak = Math.max(peak, player.y)
      permitted ||= player['reefPermit'] || player['highLaunch']
      closest = Math.max(closest, shore('reef', player.x, player.z))
    }
    expect(glided).toBe(true)
    if (cadence > 1) expect(peak).toBeGreaterThan(23.5)
    expect(permitted).toBe(false)
    expect(closest).toBeLessThan(-.25)
    expect(closest).toBeGreaterThan(-.4)
  })
  it('P1-05 高处起跳后纯空中越界仍被挡住，低处着陆、落水与上船都清除起飞凭证', () => {
    const launch = () => {
      const player = new PlayerPhysics(buildings.tower)
      run(player, STEP, { pressed: true, jump: true })
      expect(player['highLaunch']).toBe(true)
      return player
    }
    const player = launch()
    Object.assign(player, { x: islands.reef.x, z: islands.reef.z - islands.reef.radius - .26, y: 26, vy: 0, vz: 6 })
    run(player, .2, { forward: 1, yaw: Math.PI })
    expect(player.mode).toBe('air')
    expect(player['reefPermit']).toBe(false)
    expect(shore('reef', player.x, player.z)).toBeLessThan(-.25)
    for (const site of [spawn, { x: -18, z: 120, y: 0 }]) {
      const landing = launch()
      Object.assign(landing, site, { vy: -1 })
      run(landing, STEP)
      expect(landing.mode).toBe(site === spawn ? 'walk' : 'swim')
      expect(landing['highLaunch']).toBe(false)
    }
    const riding = launch()
    riding.boat.underway = true
    run(riding, STEP)
    expect(riding['highLaunch']).toBe(false)
  })
  it.each(flowers)('P1-13 $id 托举期间即时旋尾和短按释放均不扣绒', site => {
    const player = new PlayerPhysics(site)
    player.fluff = player.capacity = 4
    for (let tick = 0; tick < 90; tick++) {
      const press = tick % 2 === 0
      player.step(STEP, { ...idle(), flute: !tick, jump: press, pressed: press, instantSpin: tick % 3 === 0 })
      expect([player.draft, player.pendingSpin, player.fluff, player.spin]).toEqual([site.id, false, 4, 0])
    }
  })
  it('读档恢复风道、写生和风绒，不会重复收取', () => {
    const storage = new Map<string, string>()
    vi.stubGlobal('localStorage', { getItem: (key: string) => storage.get(key), setItem: (key: string, value: string) => storage.set(key, value) })
    try {
      const first = new PlayerPhysics(flowers[2]), expedition = new Expedition(first)
      first.playFlute()
      expedition.postcards.add('汐见夏港')
      expedition.grant('fruit-10')
      const next = new PlayerPhysics(), restored = new Expedition(next)
      expect(next.awake).toEqual(first.awake)
      expect(next.capacity).toBe(2)
      expect(restored.postcards).toEqual(expedition.postcards)
      expect(restored.grant('fruit-10')).toBe(false)
      const reset = restored.returnToPort()
      expect(reset.awake).toEqual(first.awake)
      expect(reset.capacity).toBe(2)
      expect(distance(reset, spawn)).toBe(0)
    } finally { vi.unstubAllGlobals() }
  })

  it.each(winds)('$id 持续穿越横风带并到达出口，不撞山或陷入地形', wind => {
    const player = new PlayerPhysics({ ...wind, y: wind.y + 2.9 })
    player.yaw = Math.atan2(wind.to.x - wind.x, wind.z - wind.to.z)
    player.playFlute()
    for (let tick = 0; tick < 9 / STEP && distance(player, wind.to) > 7; tick++) run(player, STEP, { jump: true })
    expect(player.mode).toBe('glide')
    expect(distance(player, wind.to)).toBeLessThanOrEqual(7)
  })
  it('R 与情境 E 均可唤醒，闭合状态不提供升力，重复吹笛幂等', () => {
    const journey = new PlayerPhysics()
    expect(journey.playFlute()).toBe(0)
    for (const site of windSites) {
      Object.assign(journey, site)
      journey.playFlute()
      expect(journey.playFlute()).toBe(0)
    }
    expect(journey.awake.size).toBe(11)
    for (const site of flowers) {
      const player = new PlayerPhysics(site)
      run(player, .1)
      expect(player.y).toBeCloseTo(site.y)
      run(player, .55, { interact: true })
      expect(player.awake.has(site.id)).toBe(true)
      expect(player.y).toBeGreaterThan(site.y + 9)
    }
    for (const wind of winds) {
      const player = new PlayerPhysics({ ...wind, y: wind.y + 3 }, flat)
      player.yaw = Math.atan2(wind.to.x - wind.x, wind.z - wind.to.z)
      run(player, .38, { jump: true, flute: true })
      expect(player.awake.has(wind.id)).toBe(true)
      expect(Math.hypot(player.vx, player.vz)).toBeGreaterThan(25)
    }
  })

  it('驾驶绕礁跳船，冲刺抓爬和旋尾都不能从水面登岛', () => {
    const reef = islands.reef
    const player = new PlayerPhysics({ x: reef.x, z: reef.z - 22, y: 0 })
    player.capacity = player.fluff = 11
    player.boat.x = player.x
    player.boat.z = player.z
    run(player, STEP, { interact: true })
    run(player, 2, { forward: 1 })
    run(player, 7, { pressed: true, run: true, forward: 1, yaw: Math.PI })
    expect(player.mode).toBe('swim')
    expect(shore('reef', player.x, player.z)).toBeLessThan(0)
  })

  it.each(['reef', 'spring', 'autumn'] as const)('可从云顶实际滑翔并收翼降落 %s', id => {
    const start = { x: 0, y: 112, z: -27 }
    const destination = { x: islands[id].x + 6, z: islands[id].z + 1 }
    const player = new PlayerPhysics(start)
    const yaw = Math.atan2(destination.x - start.x, start.z - destination.z)
    run(player, STEP, { jump: true, pressed: true, yaw })
    for (let tick = 0; tick < 22 / STEP && distance(player, destination) > 3; tick++) run(player, STEP, { jump: true, yaw })
    expect(player.mode).toBe('glide')
    expect(distance(player, destination)).toBeLessThan(3)
    run(player, 4)
    expect(player.mode).toBe('walk')
    expect(islandAt(player.x, player.z)).toBe(id)
    expect(player.y).toBeCloseTo(ground(player.x, player.z))
  })

  it('里程碑二奖励接口防重，10+2 满额为 11 风绒和 2 银辉', () => {
    const player = new PlayerPhysics(), expedition = new Expedition(player)
    for (let index = 1; index <= 10; index++) {
      expect(expedition.grant(`fruit-${index as Fruit}`)).toBe(true)
      expect(expedition.grant(`fruit-${index as Fruit}`)).toBe(false)
    }
    expedition.grant('silver-1')
    expedition.grant('silver-2')
    expect([player.capacity, player.fluff, player.silver]).toEqual([11, 11, 2])
  })

  it('从防波堤实跳拾取灯果，重叠触碰不重复奖励', () => {
    const x = breakwater.x, z = breakwater.z - 1.38
    const player = new PlayerPhysics({ x, y: ground(x, z), z }), progress = new Expedition(player)
    run(player, .32, { jump: true, pressed: true })
    run(player, .12)
    run(player, .06, { jump: true, pressed: true })
    run(player, .28, { forward: 1, yaw: Math.PI })
    run(player, .69)
    expect(player.mode).toBe('walk')
    expect(player.y).toBeCloseTo(breakwater.y + 3.26)
    expect(progress.collect()).toBe('fruit-1')
    expect(progress.collect()).toBeUndefined()
    expect(player.capacity).toBe(2)
  })

  it('红叶崖顶灯果必须先唤醒旋风花并乘涡上升', () => {
    const player = new PlayerPhysics(flowers[6]), progress = new Expedition(player)
    const target = finds.find(site => site.id === 'fruit-9')!
    player.y = target.y
    expect(progress.collect()).toBeUndefined()
    player.y = flowers[6].y
    run(player, .62, { flute: true })
    expect(progress.collect()).toBe('fruit-9')
  })

  it('从山巅跨海收翼能停在灯台塔顶并拾取银辉，不能掉进塔内', () => {
    const start = { x: 0, y: 112, z: -27 }
    const tower = buildings.lighthouse
    const player = new PlayerPhysics(start), journey = new Expedition(player)
    const yaw = Math.atan2(tower.x, start.z - tower.z)
    run(player, STEP, { pressed: true, jump: true, yaw })
    for (let tick = 0; tick < 20 / STEP && distance(player, tower) > 1.9; tick++) run(player, STEP, { jump: true })
    run(player, 3)
    expect(player.y).toBeCloseTo(31.3)
    expect(journey.collect()).toBe('silver-2')
    expect(player.silver).toBe(1)
  })
})
