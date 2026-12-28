import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { anchor, buildings, distance, docks, easels, flightHill, flowers, homewardRings, islandIds, islands, navigable, seaArch, seaArchPillars,
  cliffLedges, estuaryTiers, islandAt, mapleSpring, obstructed, onPier, reserved, songbo, spawn, springSource, steps, sunflowerMeadow,
  benches, bridges, DECK, inlandPools, lookout, originalEasel, railEasel, registerTrunks, terrainHeight, terrainNormalY,
  validateGrounding, walkingSurface, waterfallTiers, winds, fishingBerths, islandStops, organPipes, windmill,
  teaField, teaRest, safeFooting, type Position } from '../src/world/archipelagoV2'
import { PlayerPhysics, STEP, idle, type Controls } from '../src/player/playerPhysics'
import { PostSkiff } from '../src/player/boatController'
import { CameraRig } from '../src/player/cameraRig'
import { Expedition, braveMomo, finds, names, neighbors, saveKey, travelerNames, travelers } from '../src/game/expedition'
import { neighborWish, neighborsBook, replies, talk, type Conversation, type Reply } from '../src/game/dialogue'
import { Flight, Rally, rings, wrist } from '../src/game/activities'
import { AnglingController, anglingWaterAt, findCastTarget, GYOTAKU_SPECIES, recordGyotaku } from '../src/game/anglingAndGyotaku'
import { activityHint, TravelHud, journalPages, pageContent, paperPoint, travelMap } from '../src/ui/journal'

import { InstancedMesh, Matrix4, Mesh, PerspectiveCamera, Raycaster, Scene, Sphere, Vector3 } from 'three'
import { islanders, residentModels, residentMood, residentNames } from '../src/entities/npcs'
import { buildWorld } from '../src/world/worldBuilder'
import { joint, model } from '../src/render/models'

let slots: Map<string, string>
beforeEach(() => {
  slots = new Map()
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => slots.get(key) ?? null,
    setItem: (key: string, value: string) => { slots.set(key, value) },
  })
})
afterEach(() => { registerTrunks([]); vi.unstubAllGlobals() })
function tick(p: PlayerPhysics, seconds: number, input: Partial<Controls> = {}) {
  for (let i = 0; i < Math.round(seconds / STEP); i++)
    p.step(STEP, { ...idle(), ...input, pressed: !i && !!input.pressed })
}
const cruise = { forward: 1, jump: true }

describe('邮船与外岛风物', () => {
  it('游泳撞船停下，从侧面起跳可站稳渔船和邮船甲板', () => {
    for (const boat of [...fishingBerths, { ...docks[0].berth, yaw: Math.PI }]) {
      const yaw = boat.yaw === Math.PI ? -Math.PI / 2 : Math.PI / 2 - boat.yaw
      const p = new PlayerPhysics({ x: boat.x - 3 * Math.sin(yaw), z: boat.z + 3 * Math.cos(yaw), y: 0 })
      tick(p, 1.1, { forward: 1, yaw })
      expect(p.mode).toBe('swim')
      expect(distance(p, boat)).toBeGreaterThan(.8)
      expect(distance(p, boat)).toBeLessThan(1.65)
      // Jump toward the centre after sliding along the curved wale.
      const aim = Math.atan2(boat.x - p.x, p.z - boat.z)
      tick(p, .39, { pressed: true, forward: 1, yaw: aim })
      tick(p, .9)
      expect(p.settled, JSON.stringify([boat, p.mode, p.x, p.z])).toBe(true)
      expect(p.y).toBe(boat.yaw === Math.PI ? .84 : .53)
    }
  })
  it('从港口栈桥跃上船板，E 掌舵，跳船时动态碰撞复位', () => {
    const b = docks[0].berth, p = new PlayerPhysics(anchor(1, b.z)), j = new Expedition(p)
    j.meet('松伯')
    tick(p, .085, { right: 1 })
    tick(p, .1, { right: 1, pressed: true })
    tick(p, .95)
    expect(p.settled).toBe(true)
    expect(p.y).toBe(.84)
    j.nearbyEvent()?.start?.()
    expect(p.riding).toBe(true)
    expect(obstructed(b.x, 0, b.z)).toBe(false)
    tick(p, STEP, { interact: true })
    j.syncBoat()
    tick(p, 1)
    expect(p.settled && onPier(docks[0], p.x, p.z)).toBe(true)
    expect(obstructed(b.x, 0, b.z)).toBe(true)
  })
  it('远望镜持久标星，灯果与旋风花发现后销记，东岛九号灯果只奖励一次', () => {
    const j = new Expedition(new PlayerPhysics()), p = j.player
    const scope = islandStops.scope
    stand(p, anchor(scope.x, scope.z + 1))
    expect(pageContent('map', j)).not.toContain('data-clue')
    expect(j.nearbyEvent()?.label).toContain('远望镜')
    j.nearbyEvent()?.start?.()
    expect(pageContent('map', j).match(/data-clue=/g)).toHaveLength(finds.length + flowers.length)
    stand(p, anchor(finds[2].x, finds[2].z))
    expect(j.collect()).toBe('fruit-9')
    expect(j.collect()).toBeUndefined()
    j.meet('茶婶')
    const wind = winds.at(-1)!
    stand(p, wind)
    expect(p.playFlute()).toBe(2)
    expect(wind.to).toEqual(lookout)
    expect(distance(windmill, flowers.at(-1)!)).toBeLessThan(12)
    j.save()
    const loaded = new Expedition(new PlayerPhysics()), chart = pageContent('map', loaded)
    expect(loaded.player.capacity).toBe(2)
    expect(chart).toContain('鸣砂东岛')
    expect(chart).toContain('data-landmark="windmill"')
    expect(chart).not.toContain('data-clue="fruit-9"')
    expect(chart).not.toContain('data-clue="flower-9"')
    expect(chart.match(/data-clue=/g)).toHaveLength(finds.length + flowers.length - 2)
  })
  it('鸣砂峰吹笛后旋风花托起七十米，风车塔顶跳出可乘风滑回本岛', () => {
    const flower = flowers.at(-1)!, wind = winds.at(-1)!
    const yaw = Math.atan2(lookout.x - wind.x, wind.z - lookout.z)
    const p = new PlayerPhysics({ ...flower, yaw })
    p.tools.reedFlute = true
    expect(p.playFlute()).toBe(2)
    tick(p, 3.8)
    expect(p.y - flower.y).toBeGreaterThan(70)
    const launch = { ...windmill, y: walkingSurface(windmill.x, windmill.z), yaw }
    const pilot = new PlayerPhysics(launch)
    pilot.awake.add(wind.id)
    let fastest = 0
    for (let i = 0; i < 1800 && pilot.x > 172; i++) {
      pilot.step(STEP, { ...idle(), ...cruise, yaw, pressed: !i })
      fastest = Math.max(fastest, Math.hypot(pilot.vx, pilot.vz))
    }
    expect([pilot.mode, islandAt(pilot.x, pilot.z)], JSON.stringify([pilot.x, pilot.y, pilot.z, fastest])).toEqual(['glide', 'main'])
    expect(fastest).toBeGreaterThan(25)
  })
  it('春汤、红薯暖身免露三分钟，绘马留档，回廊与鸣砂各响五音', () => {
    const j = new Expedition(new PlayerPhysics()), p = j.player, heard = vi.fn()
    j.hooks.island = heard
    for (const site of [islandStops.bath, islandStops.potato]) {
      stand(p, anchor(site.x + 1.12, site.z))
      p.fluff = 0; p.dew = .8
      j.nearbyEvent()?.start?.()
      expect([p.warmShield, p.fluff, p.dew]).toEqual([180, p.capacity, 0])
      stand(p, anchor(14, -161))
      tick(p, 1)
      expect(p.dew).toBe(0)
      expect(p.warmShield).toBeCloseTo(178.82)
      p.warmShield = .1
      tick(p, 1)
      expect(p.dew).toBeGreaterThan(0)
    }
    stand(p, anchor(islandStops.ema.x, islandStops.ema.z + 1))
    j.nearbyEvent()?.start?.()
    expect(j.quests.summerEma).toBe(true)
    stand(p, islandStops.chimes)
    j.nearbyEvent()?.start?.()
    expect(heard.mock.lastCall?.[2]).toEqual([76, 79, 81, 84, 86])
    heard.mockClear()
    for (const pipe of organPipes) {
      stand(p, anchor(pipe.x + 1, pipe.z))
      p.vz = 8
      j.collect()
      j.collect()
    }
    expect(heard.mock.calls.map(([, , notes]) => notes[0])).toEqual([76, 79, 81, 84, 86])
    expect(new Expedition(new PlayerPhysics()).quests.summerEma).toBe(true)
  })
})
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
  expect(onPier(docks[0], j.player.x, j.player.z)).toBe(true)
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
  it('跑跳松开与垂直落向见晴台栏柱、两座桥柱，每一步均在实体外', () => {
    const run = new PlayerPhysics(lookout)
    for (let i = 0; i < 240; i++) {
      run.step(STEP, { ...idle(), forward: i < 50 ? 1 : 0, pressed: !i, run: i < 50 })
      expect(obstructed(run.x, run.y, run.z)).toBe(false)
    }
    expect(run.settled).toBe(true)
    const points = [[157, -159.2817], [-110, -104.05158], [161.28, -159.31], [152.72, -157.77],
      [159.14, -154.69], [161.28, -154.69]]
    for (const b of bridges) for (const s of [-1, 1]) for (let j = -3; j <= 3; j++)
      points.push([b.x + b.span * j / 6, b.z + s * .958])
    let checked = 0
    for (const [x, z] of points) {
      const p = new PlayerPhysics({ x, z, y: walkingSurface(x, z) + 2 })
      for (let i = 0; i < 180; i++) {
        p.step(STEP, idle())
        if (obstructed(p.x, p.y, p.z)) throw Error(JSON.stringify({ x, z, i, at: [p.x, p.y, p.z] }))
        checked++
      }
      expect(distance(p, { x, z }), [x, z, p.x, p.z].join('/')).toBeGreaterThan(.2)
    }
    console.info('落柱轨迹、逐步解穿复核、北栏跑跳落点', points.length + 1, checked + 240, run.x, run.y, run.z)
  })

  it('四座栈桥中央步道和末端登船口双向畅通，横走 45 步止于两侧桩绳前', () => {
    for (const dock of docks) {
      const { x, start, end, direction } = dock
      for (let step = 0; step <= Math.abs(end - start) * 10; step++)
        expect(obstructed(x, DECK, start + direction * step / 10)).toBe(false)
      for (const side of [-1, 1]) for (const offset of [4, 6]) {
        const z = start + direction * offset, p = new PlayerPhysics(anchor(x, z))
        tick(p, 45 * STEP, { right: side })
        expect((p.x - x) * side).toBeGreaterThan(1.4)
        expect((p.x - x) * side).toBeLessThan(1.64)
        expect(obstructed(x + 1.91 * side, DECK, z)).toBe(true)
        expect(obstructed(p.x, p.y, p.z)).toBe(false)
      }
      const gate = end - direction
      expect(obstructed(x + 1.91, DECK, gate)).toBe(false)
      const p = new PlayerPhysics(anchor(x, dock.berth.z))
      p.tools.sailboat = true
      p.boat.call(dock)
      expect(p.boardBoat()).toBe(true)
      tick(p, STEP, { interact: true })
      tick(p, 1)
      expect(p.settled && onPier(dock, p.x, p.z) && !obstructed(p.x, p.y, p.z),
        [dock.id, p.mode, p.x, p.y, p.z].join('/')).toBe(true)
    }
  })
  it('高处落入八个深潭后浮在各自水面，水底起步也不产生潭底存档', () => {
    for (const pool of inlandPools) {
      const p = new PlayerPhysics({ ...pool, y: pool.y + 2 })
      const previous = { ...p.lastSafePosition }
      tick(p, 1)
      expect(p).toMatchObject({ mode: 'swim', y: pool.y, waterY: pool.y, vy: 0, settled: false })
      tick(p, .25, { forward: 1 })
      expect(p.mode).toBe('swim')
      expect(p.lastSafePosition).toEqual(previous)
      const sunk = new PlayerPhysics(anchor(pool.x, pool.z))
      expect(sunk.mode).toBe('swim')
      expect(sunk.lastSafePosition).toEqual(previous)
      tick(p, STEP, { pressed: true, jump: true })
      expect(p.mode).toBe('air')
      expect(p.y).toBeGreaterThan(pool.y)
      stand(p, spawn)
      expect(p.waterY).toBe(0)
      expect(p.settled).toBe(true)
    }
  })
  it('水深和落水边界分开判断，栈桥、太鼓桥、汤池台阶和屋顶保持步行', () => {
    const sea = { x: 0, z: 155, y: .04 }
    for (const [depth, mode] of [[.479, 'walk'], [.48, 'swim']] as const) {
      const p = new PlayerPhysics(sea, () => -depth)
      tick(p, .3)
      expect(p.mode).toBe(mode)
    }
    const p = new PlayerPhysics({ ...sea, y: .041 })
    p.step(0, idle())
    expect(p.mode).toBe('air')
    p.step(STEP, idle())
    expect(p).toMatchObject({ mode: 'swim', waterY: 0, y: 0 })
    for (const site of [...bridges, { x: docks[1].x, z: docks[1].end + 2 }, buildings.post,
      { x: buildings.bath.x, z: buildings.bath.z + 1.65 }]) {
      stand(p, { ...site, y: walkingSurface(site.x, site.z) })
      expect(p.mode).toBe('walk')
      expect(p.waterY).toBe(0)
    }
  })
  it('凸沿后方的高墙超出抓握距离时脱离，不在空中消耗风绒', () => {
    const p = new PlayerPhysics({ x: 220, y: 3, z: 7 }, (_, z) => z < 6.52 ? 12 : 2)
    p.mode = 'climb'
    tick(p, STEP, { forward: 1 })
    expect(p.mode).toBe('air')
    expect(p.fluff).toBe(1)
  })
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
  it.each(cliffLedges)('$label 从石台正面能以四格以内的风绒攀到上层并站稳', ledge => {
    const p = new PlayerPhysics(ledge)
    p.capacity = p.fluff = ledge.y < 40 || ledge.climbHeight <= 8 ? 2 : 4
    const top = ledge.y + ledge.climbHeight
    let gripped = false, rested = false
    for (let i = 0; i < 1500; i++) {
      p.step(STEP, { ...idle(), forward: 1, yaw: ledge.yaw })
      gripped ||= p.mode === 'climb'
      if (p.settled && p.y >= top - .35) break
      if (!rested && p.settled && p.y > ledge.y + 6 && p.y < top - 2) {
        tick(p, .82)
        rested = true
      }
    }
    expect(gripped).toBe(true)
    expect(p.settled, ledge.label).toBe(true)
    expect(p.y).toBeGreaterThanOrEqual(top - .35)
  })
  it.each(docks.slice(1))('从汐见港绕过堤头，航行至 $id 栈桥并下船', dock => {
    const p = new PlayerPhysics(anchor(1.1, docks[0].berth.z))
    p.tools.sailboat = true
    expect(p.boardBoat()).toBe(true)
    const side = Math.sign(dock.x)
    const route = [
      { x: docks[0].berth.x, z: docks[0].end + 10 },
      { x: side * 86, z: 92 }, { x: side * 186, z: 61 },
      ...(dock.id === 'east' ? [{ x: 232, z: -103 }, { x: 250, z: -174 }] : []),
      { x: dock.x - side * 9, z: dock.end - 12 }, dock.berth,
    ]
    let elapsed = 0, leg = 0
    while (elapsed < (dock.id === 'east' ? 42 : 29)) {
      const target = route[leg]
      const turn = Math.atan2(target.x - p.x, p.z - target.z) - p.yaw
      const right = Math.sign(Math.atan2(Math.sin(turn), Math.cos(turn)))
      tick(p, STEP, { forward: 1, right })
      elapsed += STEP
      if (leg + 1 < route.length && distance(p, target) < 4) leg++
      if (p.pierLanding && Math.abs(p.x - dock.x) < 8) break
    }
    expect(p.pierLanding, JSON.stringify({ elapsed, x: p.x, z: p.z, leg })).toBeDefined()
    console.info('汐见港至', dock.id, '航程 s', elapsed)
    expect(elapsed).toBeGreaterThan(19)
    tick(p, STEP, { interact: true })
    tick(p, 1)
    expect(p.settled && onPier(dock, p.x, p.z)).toBe(true)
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

function respond(journey: Expedition, line: Conversation, action: Reply) {
  expect(line.choices.map(option => option.action), `${line.name}：${line.text}`).toContain(action)
  return talk(journey, line.name, action)
}

describe('山海传话与旅人回信', () => {
  it.each(residentNames)('%s 有完整的来回接话和重逢话题，日常闲聊不会改变风绒上限', name => {
    const journey = new Expedition(new PlayerPhysics())
    const first = talk(journey, name)
    const next = respond(journey, first, 'ask')
    const follow = next.choices.find(option => option.action !== 'flightTrial' && option.action !== 'battledore')!
    const last = respond(journey, next, follow.action as Reply)
    expect(new Set([first.text, next.text, last.text]).size).toBe(3)
    expect(talk(journey, name, 'chat').choices.length).toBeGreaterThan(0)
    expect(neighborWish(journey, name)).toBeTruthy()
    expect(residentMood(name, journey).length).toBeLessThanOrEqual(10)
    expect(journey.player.capacity).toBe(1)
  })

  it.each(['松伯', '阿澈'] as const)('黑太向%s借工具，读档后能碰杯、续杯，但不能重复借取', lender => {
    const journey = new Expedition(new PlayerPhysics())
    expect(talk(journey, lender).choices.map(option => option.action)).not.toContain('borrow')
    talk(journey, '黑太', 'giveOpener')
    expect(journey.player.warmShield).toBe(0)
    expect(neighborWish(journey, '黑太')).toContain('水车坊')
    const request = talk(journey, lender)
    expect(request.choices[0].label).toBe('替黑太借一把小开罐器')
    respond(journey, request, 'borrow')
    expect(pageContent('map', journey)).toContain('便携开罐器')
    const loaded = new Expedition(new PlayerPhysics())
    expect(talk(loaded, lender === '阿澈' ? '松伯' : '阿澈').choices.map(option => option.action)).not.toContain('borrow')
    loaded.grant('fruit-1')
    for (const action of ['giveOpener', 'refill'] as const) {
      Object.assign(loaded.player, { dew: .9, fluff: .1, warmShield: 0 })
      const result = respond(loaded, talk(loaded, '黑太'), action)
      if (action === 'giveOpener') expect(result.text).toContain('铛——噗！')
      expect(loaded.player).toMatchObject({ dew: 0, fluff: 2, warmShield: 180 })
      expect(pageContent('map', loaded)).not.toContain('便携开罐器')
      expect(residentMood('黑太', loaded)).toContain('热可可')
    }
    expect(replies(loaded)).toEqual([])
    stand(loaded.player, buildings.tower)
    expect(loaded.perform()).toBe(true)
    expect(replies(loaded).map(note => note.name)).not.toContain('黑太')
    expect(talk(loaded, '松伯').text).toContain('黑太')
    expect(replies(new Expedition(new PlayerPhysics())).filter(note => note.name === '黑太')).toHaveLength(1)
  })

  it('交篓时让开栗婶，站回占位圈也不会覆盖茶屋旁的安全点', () => {
    const p = new PlayerPhysics(), j = new Expedition(p)
    respond(j, talk(j, '栗婶'), 'takeBasket')
    stand(p, teaRest)
    expect(p.lastSafePosition).toEqual(teaRest)
    respond(j, talk(j, '茶婶'), 'giveBasket')
    const at = { ...p.lastSafePosition }
    expect(p).toMatchObject(at)
    expect(distance(p, teaRest)).toBeGreaterThanOrEqual(.95)
    expect(distance(p, teaRest)).toBeLessThan(2)
    expect(safeFooting(p.x, p.y, p.z)).toBe(true)
    for (const dx of [-.94, 0, .94]) {
      const near = { ...teaRest, x: teaRest.x + dx }
      expect(safeFooting(near.x, near.y, near.z)).toBe(false)
      stand(p, near)
      p.lastSafePosition = near
      expect(p.lastSafePosition).toEqual(at)
    }
    expect(j.save()).toBe(true)
    expect(new Expedition(new PlayerPhysics()).player).toMatchObject(at)
    j.newJourney()
    expect(safeFooting(teaRest.x, teaRest.y, teaRest.z)).toBe(true)
  })

  it.each([0, .9])('旧档落在栗婶身旁 %s 米，原地修复一次并保留任务、奖励与朝向', dx => {
    const j = new Expedition(new PlayerPhysics())
    j.meet('松伯')
    j.grant('hat', 'fruit-9', 'fruit-4')
    const old = JSON.parse(slots.get(saveKey)!)
    Object.assign(old.quests, { firstBuds: true, teaParcel: true, yunParasol: true, momoBrave: true })
    Object.assign(old, { lastSafePosition: { x: 96 + dx, y: 36, z: -46.25 }, yaw: .7 })
    slots.set(saveKey, JSON.stringify(old))
    const restored = new Expedition(new PlayerPhysics())
    const at = restored.lastSafePosition
    expect(restored.player).toMatchObject({ ...at, yaw: .7, mode: 'walk', capacity: 3 })
    expect(distance(at, teaRest)).toBeGreaterThanOrEqual(.95)
    expect(distance(at, teaRest)).toBeLessThan(2)
    expect(distance(at, old.lastSafePosition)).toBeLessThan(2)
    expect(safeFooting(at.x, at.y, at.z)).toBe(true)
    expect(walkingSurface(at.x, at.z)).toBe(at.y)
    expect(restored.quests).toEqual(old.quests)
    expect([...restored.rewards]).toEqual(old.rewards)
    expect(JSON.parse(slots.get(saveKey)!)).toEqual({ ...old, revision: old.revision + 1, lastSafePosition: at })
    const again = new Expedition(new PlayerPhysics())
    expect(again.player).toMatchObject(at)
    expect(again.revision).toBe(old.revision + 1)
  })

  it.each([false, true])('先前已送夏茶：%s，朝露篓换位、续茶不重复奖励', earlyTea => {
    const journey = new Expedition(new PlayerPhysics())
    if (earlyTea) { talk(journey, '茶婶'); talk(journey, '云婆婆') }
    const first = talk(journey, '栗婶')
    expect(respond(journey, first, 'takeBasket').text).toContain('喘气')
    expect(pageContent('map', journey)).toContain('朝露茶篓')
    expect(journey.siteFor('栗婶')).toEqual(travelers.栗婶)
    const loaded = new Expedition(new PlayerPhysics())
    expect(respond(loaded, talk(loaded, '茶婶'), 'giveBasket').text).toContain('第三块青石')
    expect(pageContent('map', loaded)).not.toContain('朝露茶篓')
    expect(loaded.siteFor('栗婶')).toBe(teaRest)
    expect(loaded.siteFor('栗婶')).not.toEqual(travelers.栗婶)
    expect(Math.abs(walkingSurface(teaRest.x, teaRest.z) - teaRest.y)).toBeLessThan(.02)
    expect(validateGrounding(teaRest.x, teaRest.z, .7, .02).ok).toBe(true)
    expect(obstructed(teaRest.x, teaRest.y, teaRest.z)).toBe(false)
    expect(distance(teaRest, buildings.tea)).toBeGreaterThan(4)
    expect(distance(teaRest, neighbors.茶婶)).toBeGreaterThan(3)
    expect(Math.min(...benches.map(bench => distance(teaRest, bench)))).toBeGreaterThan(4)
    expect(teaField.north - teaRest.z).toBeGreaterThan(10)
    expect(talk(loaded, '栗婶').text).toContain('第三块青石')
    expect(talk(loaded, '茶婶').text).toContain('栗婶')
    expect(talk(loaded, '云婆婆').text).toMatch(/栗婶.*头道芽/)
    expect(loaded.player.capacity).toBe(2)
    expect(loaded.quests).toMatchObject({ teaParcel: false, firstBuds: true, yunParasol: true })
    expect(new Expedition(new PlayerPhysics()).siteFor('栗婶')).toBe(teaRest)
    loaded.newJourney()
    expect(loaded.siteFor('栗婶')).toEqual(travelers.栗婶)
  })

  it('三花猫先等鱼，得到任意鱼获后回赠幸运贝，鱼拓不丢失', () => {
    const journey = new Expedition(new PlayerPhysics())
    const hungry = talk(journey, '团子')
    expect(hungry.choices[0].label).toContain('波波爷爷')
    talk(journey, '团子', 'feed')
    expect(journey.quests.luckyShell).toBe(false)
    respond(journey, hungry, 'promiseFish')
    expect(talk(journey, '波波').text).toContain('秘湾')
    const fish = GYOTAKU_SPECIES[0]
    recordGyotaku(journey.gyotaku, fish, fish.minCm)
    journey.recordFishing()
    expect(respond(journey, talk(journey, '团子'), 'feed').text).toContain('猫爪幸运贝')
    const loaded = new Expedition(new PlayerPhysics())
    expect(loaded.gyotaku[fish.id]?.count).toBe(1)
    expect(talk(loaded, '团子').choices.map(option => option.action)).not.toContain('feed')
    expect(pageContent('map', loaded).match(/猫爪幸运贝/g)).toHaveLength(1)
    expect(replies(loaded)).toEqual([])
    loaded.quests.homecoming = loaded.quests.summitChimeHung = true
    expect(replies(loaded)[0].paper).toContain('梅花猫爪印')
  })

  it('花音认得先前的足迹，灯台不能替代鸣砂，夹好才有四季插画', () => {
    const journey = new Expedition(new PlayerPhysics())
    for (const site of [neighbors.云婆婆, buildings.shrine, travelers.五郎]) {
      stand(journey.player, site)
      journey.collect()
    }
    expect(journey.visited.size).toBe(4)
    talk(journey, '花音', 'press')
    expect(pageContent('letters', journey)).not.toContain('群岛四季压花笺')
    expect(neighborWish(journey, '花音')).toMatch(/3 \/ 4.*海麦穗/)
    stand(journey.player, anchor(295, -84))
    journey.collect()
    const loaded = new Expedition(new PlayerPhysics())
    respond(loaded, talk(loaded, '花音'), 'press')
    expect(pageContent('letters', new Expedition(new PlayerPhysics()))).toContain('aria-label="群岛四季压花笺')
    expect(talk(loaded, '花音').choices.map(option => option.action)).not.toContain('press')
  })

  it('旧槽缺字段或非布尔值不冒领；豆豆放船、阿澈捞船与带话分别可续', () => {
    slots.set(saveKey, JSON.stringify({ runId: 'summer', revision: 8, mapVersion: 21, lastSafePosition: spawn,
      quests: { bottleRead: true, cocoaShared: 1, leafBoatLaunched: 'yes' }, metTravelers: ['豆豆'], met: ['松伯'] }))
    const journey = new Expedition(new PlayerPhysics())
    expect(journey.revision).toBe(8)
    expect(journey.quests).toMatchObject({ bottleRead: true, cocoaShared: false, firstBuds: false, luckyShell: false, leafBoatLaunched: false })
    talk(journey, '阿澈', 'rescue')
    expect(journey.quests.leafBoatFound).toBe(false)
    respond(journey, talk(journey, '豆豆', 'chat'), 'launch')
    const floating = new Expedition(new PlayerPhysics())
    expect(floating.worldStory).toMatchObject({ leafBoatLaunched: true, leafBoatFound: false })
    expect(respond(floating, talk(floating, '阿澈'), 'rescue').text).toContain('小铜铃')
    const found = new Expedition(new PlayerPhysics())
    expect(pageContent('map', found)).toContain('小铜铃')
    respond(found, talk(found, '豆豆'), 'report')
    expect(pageContent('map', found)).not.toContain('小铜铃')
    expect(new Expedition(new PlayerPhysics()).quests.bellDelivered).toBe(true)
    expect(found.newJourney().warmShield).toBe(0)
    expect(found.quests).toMatchObject({ leafBoatLaunched: false, leafBoatFound: false, bellDelivered: false })
  })

  it('先捡瓶再校焦，北岸往事、足汤绘马和枫溪风铃都能对上，归港收信', () => {
    const journey = new Expedition(new PlayerPhysics())
    const { bottle, bath, ema, potato, chimes } = islandStops
    for (const site of [anchor(bottle.x + .8, bottle.z), bath, anchor(ema.x, ema.z + 1), anchor(potato.x, potato.z + 1.3), chimes]) {
      stand(journey.player, site)
      journey.nearbyEvent()?.start?.()
    }
    const loaded = new Expedition(new PlayerPhysics())
    const past = respond(loaded, talk(loaded, '五郎'), 'bottle')
    expect(past.text).toMatch(/三十年前.*饭盒盖/)
    expect(respond(loaded, past, 'focus').text).toContain('鸣砂东岛')
    expect(pageContent('map', loaded).match(/data-clue=/g)).toHaveLength(finds.length + flowers.length)
    const bathGuest = talk(loaded, '猿吉'), keeper = talk(loaded, '玄叔')
    expect(bathGuest.text).toMatch(/足汤.*绘马/)
    expect(keeper.text).toMatch(/红薯.*五声/)
    respond(loaded, bathGuest, 'towel')
    respond(loaded, keeper, 'potato')
    expect(replies(loaded)).toEqual([])
    loaded.quests.summitChimeHung = true
    talk(loaded, '松伯')
    expect(replies(new Expedition(new PlayerPhysics())).map(note => note.name)).toEqual(['松伯', '五郎', '猿吉', '玄叔'])
  })
})

describe('邮包、邻里与主风铃', () => {
  it('初遇只有松伯，未获赠的工具完全静默，手账没有偷跑的线索', () => {
    const p = new PlayerPhysics(), j = new Expedition(p)
    expect(distance(p, songbo)).toBeCloseTo(4.8)
    expect(distance(p, p.boat)).toBeCloseTo(Math.hypot(4.15, 16))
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
  it('十六处偶遇可在实地交谈，旅人复遇和挂铃有回应，手账只记八位邻里', () => {
    const p = new PlayerPhysics(), j = new Expedition(p)
    expect(names).toHaveLength(8)
    expect(travelerNames).toHaveLength(8)
    expect(new Set(residentNames.map(n => neighborsBook[n].pitch)).size).toBe(16)
    const blank = pageContent('letters', j) + pageContent('map', j)
    for (const name of residentNames) expect(blank).not.toContain(name)
    const firstLines = new Map<string, string>()
    const rig = new CameraRig()
    j.hooks.talk = name => {
      rig.frameSpeaker(p, j.siteFor(name))
      rig.portrait(2)
      firstLines.set(name, talk(j, name).text)
    }
    for (const name of [...travelerNames, ...names]) {
      const site = j.siteFor(name)
      const patch = validateGrounding(site.x, site.z, .45, .22)
      expect(patch.ok, name + JSON.stringify({ ...site, ...patch })).toBe(true)
      expect(reserved(site, islandAt(site.x, site.z)!), name).toBe(true)
      expect(obstructed(site.x, site.y, site.z), name).toBe(false)
      expect(walkingSurface(site.x, site.z), name).toBeCloseTo(site.y)
      stand(p, site)
      expect(p.settled, name).toBe(true)
      const event = j.nearbyEvent()
      expect(event?.label).toBe('与' + name + '交谈')
      event!.start!()
      expect(firstLines.get(name)?.length).toBeGreaterThan(8)
      expect(rig.camera.fov).toBeCloseTo(44, 2)
      if (name === '团子') {
        expect(j.met.size).toBe(0)
        expect(journalPages(j)).toEqual(['map', 'letters'])
        expect(Object.values(j.tools).some(Boolean)).toBe(false)
      }
    }
    const restored = new Expedition(new PlayerPhysics())
    expect(restored.met).toEqual(new Set(names))
    expect(restored.metTravelers).toEqual(new Set(travelerNames))
    expect(journalPages(restored)).toEqual(['map', 'letters', 'gyotaku'])
    for (const name of travelerNames) {
      expect(restored.siteFor(name)).toEqual(travelers[name])
      expect(pageContent('letters', restored)).not.toContain(name)
      const again = talk(restored, name)
      expect(again.choices).toEqual([])
      expect(again.text).not.toBe(firstLines.get(name))
    }
    stand(restored.player, buildings.tower)
    expect(restored.perform()).toBe(true)
    expect(talk(restored, '黑太').text).toContain('恭喜登顶')
    restored.newJourney()
    expect(restored.metTravelers.size).toBe(0)
    expect(new Expedition(new PlayerPhysics()).metTravelers.size).toBe(0)
  })
  it('十六位岛民和旅人使用预载角色，墨墨走到栏杆后对话和模型在同一处', () => {
    const j = new Expedition(new PlayerPhysics()), stage = new Scene()
    const append = vi.fn()
    vi.stubGlobal('document', { createElement: () => ({ style: {} }), getElementById: () => ({ append }) })
    const residents = islanders(stage, j), camera = new PerspectiveCamera()
    expect(residentNames).toHaveLength(16)
    expect(append).toHaveBeenCalledTimes(16)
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
  it('红旗试飞、石垣、六处改变、十格风绒、云顶共鸣与跨海返航', () => {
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
    stand(p, anchor(finds[2].x, finds[2].z))
    expect(j.collect()).toBe('fruit-9')
    expect(p.capacity).toBe(10)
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
    for (const dock of docks.slice(1)) {
      expect(anglingWaterAt({ x: dock.x, z: dock.start - 5 })).toBeNull()
      expect(anglingWaterAt(dock.berth)?.area).toBe(dock.id)
    }
    for (const p of [springSource, mapleSpring, ...estuaryTiers.map(t => t.pool)]) {
      expect(anglingWaterAt(p)).toMatchObject({ y: p.y, area: 'pool', island: p === mapleSpring ? 'autumn' : 'main' })
      expect(anglingWaterAt(p, true)).toBeNull()
      const cast = findCastTarget({ ...p, x: p.x - 5, yaw: Math.PI / 2 })
      expect(cast && distance(cast, p)).toBe(0)
    }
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
  it('委托后在旧画架处保存，冷启动先同步碰撞再校验，写生和镜头使用同一活动坐标', () => {
    const j = new Expedition(new PlayerPhysics()), site = easels[1]
    const candidate = { label: '写生取景', site, radius: 2.55 }
    const at = { x: 158.8, y: 55, z: -157.5 }
    expect(obstructed(at.x, at.y, at.z)).toBe(true)
    j.meet('墨墨')
    for (const p of easels.slice(0, 3)) j.postcards.add(p.name)
    expect(j.showSketches()).toBe(true)
    expect(site).toMatchObject(railEasel)
    stand(j.player, at)
    expect(j.lastSafePosition).toEqual(at)
    expect(j.save()).toBe(true)
    registerTrunks([])
    expect(site).toMatchObject(originalEasel)
    const restored = new Expedition(new PlayerPhysics())
    expect(restored.revision).toBe(j.revision)
    expect(restored.player).toMatchObject(at)
    expect(restored.lastSafePosition).toEqual(at)
    expect(site).toMatchObject(railEasel)
    expect(obstructed(at.x, at.y, at.z)).toBe(false)
    expect(obstructed(site.x, site.y, site.z)).toBe(true)
    const rig = new CameraRig()
    rig.preview('sketch', 1)
    rig.update(restored.player, STEP)
    expect(distance(rig.focus, railEasel)).toBeLessThan(1e-6)
    expect(restored.nearbyEvent([candidate])?.label).toBe(candidate.label)
    restored.newJourney()
    expect(site).toMatchObject(originalEasel)
    expect(obstructed(at.x, at.y, at.z)).toBe(true)
  })
  it('跨图旧档拒绝沿用原坐标，按已到访岛屿选码头并只写回一次', () => {
    for (const dock of docks) {
      const old = dock.id === 'main' ? buildings.tower : dock.id === 'spring' ? buildings.ryokan :
        dock.id === 'east' ? anchor(337, -87) : buildings.shrine
      slots.set(saveKey, JSON.stringify({ runId: 'route', revision: 6, visited: [dock.id], lastSafePosition: old,
        met: ['松伯'], rewards: ['fruit-1'], mood: 'sunset' }))
      const j = new Expedition(new PlayerPhysics())
      const at = { x: dock.x, z: dock.start, y: DECK }
      expect(j.player).toMatchObject({ ...at, mode: 'walk', capacity: 2, boat: dock.berth })
      expect(JSON.parse(slots.get(saveKey)!)).toMatchObject({ runId: 'route', revision: 7, mapVersion: 21,
        lastSafePosition: at, tools: { sailboat: true }, mood: 'sunset', rewards: ['fruit-1'] })
      const reload = new Expedition(new PlayerPhysics())
      expect(reload.lastSafePosition).toEqual(at)
      expect(reload.revision).toBe(7)
    }
  })
  it('同图的障碍物、陡坡、水底、未解锁外岛坏坐标也立即修复，写入失败可重试', () => {
    const rock = anchor(islands.reef.x + 26, islands.reef.z)
    expect(terrainNormalY(rock.x, rock.z)).toBeLessThan(.72)
    for (const old of [benches[0], rock, { ...buildings.shrine, y: -2 },
      ...inlandPools.map(p => ({ x: p.x, z: p.z, y: terrainHeight(p.x, p.z) }))]) {
      slots.set(saveKey, JSON.stringify({ mapVersion: 21, lastSafePosition: old }))
      const j = new Expedition(new PlayerPhysics())
      expect(j.player).toMatchObject(spawn)
      expect(JSON.parse(slots.get(saveKey)!)).toMatchObject({ revision: 1, mapVersion: 21, lastSafePosition: anchor(spawn.x, spawn.z) })
    }
    const raw = JSON.stringify({ lastSafePosition: mapleSpring, visited: ['autumn'] })
    slots.set(saveKey, raw)
    vi.spyOn(localStorage, 'setItem').mockImplementationOnce(() => { throw Error('quota') })
    const j = new Expedition(new PlayerPhysics())
    expect(j.saved).toBe(false)
    expect(slots.get(saveKey)).toBe(raw)
    expect(j.flush()).toBe(true)
    expect(JSON.parse(slots.get(saveKey)!)).toMatchObject({ mapVersion: 21, lastSafePosition: anchor(docks[2].x, docks[2].start) })
  })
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
    expect(j.player).toMatchObject(spawn)
    stand(j.player, buildings.tower)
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
  it('五岛和海峡之间移动时，岛名避开箭头、其他岛体和相邻文字', () => {
    const j = new Expedition(new PlayerPhysics())
    j.visited = new Set(islandIds)
    const sites = [...Object.values(islands), { x: 274, z: 112 }, { x: 302, z: 36 }, { x: 209, z: -92 },
      { x: 336, z: -190 }, { x: 0, z: -345 }, { x: -14, z: 375 }, { x: -445, z: 321 }, { x: 445, z: 346 }]
    for (const site of sites) {
      j.player.x = site.x
      j.player.z = site.z
      const [px, py] = paperPoint(site)
      const labels = [...travelMap(j).matchAll(/<text class="island-name" x="([^"]+)" y="([^"]+)"[^>]*>([^<]+)/g)]
        .map(([, x, y, name]) => ({ x: +x, y: +y, name, half: name.length * 13.25 + 2 }))
      expect(labels.map(l => l.name)).toEqual(islandIds.map(id => islands[id].name))
      for (const [i, l] of labels.entries()) {
        const gap = (x: number, y: number) => Math.hypot(Math.max(0, Math.abs(x - l.x) - l.half),
          Math.max(0, l.y - 25 - y, y - l.y - 4))
        expect(gap(px, py), l.name).toBeGreaterThan(13)
        expect(Math.min(l.x - l.half, 760 - l.x - l.half, l.y - 25, 420 - l.y - 4)).toBeGreaterThan(12)
        for (const other of Object.values(islands)) {
          if (other.name === l.name) continue
          const [x, y] = paperPoint(other)
          expect(gap(x, y), l.name + '/' + other.name).toBeGreaterThan(.34 * other.radius)
        }
        for (const other of labels.slice(i + 1))
          expect(Math.abs(l.x - other.x) > l.half + other.half + 8 || Math.abs(l.y - other.y) > 36).toBe(true)
      }
    }
  })
  it('群岛旅图新档只标汐风本岛，逐座登岛后揭开雾与岛名，远海四角与定位箭头有完整留白', () => {
    const j = new Expedition(new PlayerPhysics())
    const landings = [neighbors.云婆婆, buildings.shrine, anchor(islands.reef.x + 7, islands.reef.z), anchor(337, -87)]
    const outer = [islands.spring, islands.autumn, islands.reef, islands.east]
    for (let count = 0; count <= landings.length; count++) {
      if (count) {
        stand(j.player, landings[count - 1])
        j.collect()
      }
      const page = pageContent('map', j)
      expect(page).toContain('汐风本岛')
      expect(page.match(/opacity=".65"/g) ?? []).toHaveLength(outer.length - count)
      for (const [i, island] of outer.entries()) expect(page.includes(island.name), island.name).toBe(i < count)
    }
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
    for (const [i, [y]] of crossings.entries()) expect(Math.abs(y + .8 - homewardRings[i].y)).toBeLessThan(1.5)
    expect(p.y).toBeGreaterThan(13.2)
    const landing = { ...spawn, z: docks[0].bell.z - 3 }
    for (let i = 0; i < 1200 && p.mode === 'glide'; i++) {
      p.step(STEP, { ...idle(), ...cruise, right: steer(p, landing) })
      j.updateOnboarding()
    }
    console.info('归港着陆', p.mode, p.x, p.y, p.z, j.longestGlide)
    expect(p.mode).toBe('walk')
    expect(onPier(docks[0], p.x, p.z), JSON.stringify({ x: p.x, z: p.z })).toBe(true)
    expect(Math.abs(p.x - docks[0].x)).toBeLessThan(1)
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

it('十六位角色及换位后的墨墨，从各方向交谈时，实模射线可同时看见脸部中央和两侧', () => {
  const world = buildWorld({ yunParasol: true, liyinChimes: true, rallyBanner: true, fisheryCurtain: true, acheVane: true })
  const rig = new CameraRig(), player = new PlayerPhysics(), journey = new Expedition(player)
  const ray = new Raycaster(), hits: string[] = []
  for (const [i, name] of [...residentNames, '墨墨' as const, '栗婶' as const].entries()) {
    journey.quests.momoBrave = i === residentNames.length
    journey.quests.firstBuds = i === residentNames.length + 1
    const site = journey.siteFor(name), cat = name === '团子'
    const id = residentModels[name]
    const height = cat ? .24 : joint(model(name === '波波' || name in travelers ? 'expansion' : 'neighbors', id), id + 'Head').position.y
    Object.assign(player, site)
    rig.camera.position.copy(site)
    world.update(player, 1, rig.camera, site, { momoBrave: journey.quests.momoBrave, firstBuds: journey.quests.firstBuds })
    world.scene.updateMatrixWorld(true)
    const scenery: Mesh[] = []
    const nearby = new Sphere(new Vector3().copy(site), 5.5), bounds = new Sphere(), transform = new Matrix4()
    world.scene.traverseVisible(node => {
      if (!(node instanceof Mesh) || node.material.transparent) return
      if (!node.geometry.boundingBox) node.geometry.computeBoundingBox()
      if (!node.geometry.boundingSphere) node.geometry.computeBoundingSphere()
      const extent = node.geometry.boundingSphere!
      if (!(node instanceof InstancedMesh)) {
        if (nearby.intersectsSphere(bounds.copy(extent).applyMatrix4(node.matrixWorld))) scenery.push(node)
        return
      }
      // Test only local instances instead of raycasting through the entire forest.
      for (let k = 0; k < node.count; k++) {
        node.getMatrixAt(k, transform)
        transform.premultiply(node.matrixWorld)
        if (!nearby.intersectsSphere(bounds.copy(extent).applyMatrix4(transform))) continue
        const mesh = new Mesh(node.geometry, node.material)
        mesh.name = node.name
        mesh.matrixWorld.copy(transform)
        scenery.push(mesh)
      }
    })
    for (let j = 0; j < 24; j++) {
      const a = j * Math.PI / 12
      player.x = site.x + 2 * Math.sin(a)
      player.z = site.z + 2 * Math.cos(a)
      rig.frameSpeaker(player, site)
      rig.portrait(3)
      rig.camera.updateMatrixWorld()
      const eye = rig.camera.position
      expect(distance(eye, site), name).toBeGreaterThan(1.2)
      if (cat) {
        expect(rig.focus.y - site.y).toBeLessThan(.4)
        expect(eye.y - site.y).toBeLessThan(1.5)
      }
      for (const offset of [-1, 0, 1]) {
        const side = offset * (cat ? .09 : .16)
        const face = new Vector3(site.x + side * Math.cos(a), site.y + height, site.z - side * Math.sin(a))
        const projected = face.clone().project(rig.camera)
        expect(Math.max(Math.abs(projected.x), Math.abs(projected.y)), name).toBeLessThan(.85)
        const direction = face.clone().sub(eye)
        ray.near = rig.camera.near
        ray.far = direction.length() - .05
        ray.set(eye, direction.normalize())
        const hit = ray.intersectObjects(scenery, false)[0]
        if (hit) hits.push([name, j, offset, hit.object.name, hit.object.parent?.name, ...hit.point.toArray().map(n => n.toFixed(2))].join('/'))
      }
    }
  }
  expect(hits, String(hits.length)).toEqual([])
}, 60000)
