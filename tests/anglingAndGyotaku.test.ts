import { describe, expect, it, vi } from 'vitest'
import { BufferGeometry, Mesh, Scene, ShaderMaterial, SphereGeometry, Vector3 } from 'three'
import { gouache } from '../src/render/pixelRenderer'
import {
  ANGLING_TIMING as timing, AnglingController, anglingWaterAt, createAnglingSystem, eligibleGyotakuSpecies,
  findCastTarget, islandPrintCount, GYOTAKU_SPECIES, gyotakuCount, pickGyotakuSpecies, recordGyotaku,
  renderGyotakuGalleryHTML, renderGyotakuSVG, restoreGyotakuRecords, serializeGyotakuRecords,
} from '../src/game/anglingAndGyotaku'
import type {
  Angler, AnglingEvent, AnglingMood, GyotakuId, GyotakuRecords,
} from '../src/game/anglingAndGyotaku'
import { fishingPlatform, onFishingPlatform } from '../src/world/archipelagoV2'
import { boatDeck } from '../src/player/boatController'
import { idle, PlayerPhysics } from '../src/player/playerPhysics'
import { anchor, arch, bridges, DECK, docks, onPier, seaGate, spawn, waterfallTiers } from '../src/world/islandLayout'
import { distance, islands, LIMIT, terrainHeight, terraces } from '../src/world/islandTerrain'

const walker = (x: number, z: number, yaw = 0): Angler => ({ ...anchor(x, z), yaw, mode: 'walk' })
const pier = (index: number) => {
  const dock = docks[index]
  return walker(dock.x, dock.end - 8, Math.PI / 2)
}
const port = walker(docks[1].x, docks[1].end - 8, Math.PI / 2)
const pool = walker(bridges[0].x, bridges[0].z, Math.PI / 2)
const north = walker(18, 13)
const boat = (x: number, z: number, speed = 0): Angler => ({ x, z, y: boatDeck, yaw: 0, mode: 'boat', boat: { speed } })
const torii = { ...boat(seaGate.x, seaGate.z), yaw: Math.PI / 2 }
const stoneArch = boat(arch.x, arch.z + 7.5)
const reef = boat(islands.reef.x, islands.reef.z + islands.reef.radius + 20)
const reefShallows = { x: -81, z: 1525 }
const channel = boat(-800, 1250)
const species = (id: GyotakuId) => GYOTAKU_SPECIES.find(entry => entry.id === id)!
function album(kinds: number) {
  const records: GyotakuRecords = {}
  for (const entry of GYOTAKU_SPECIES.slice(0, kinds)) recordGyotaku(records, entry, entry.minCm)
  return records
}
function setup(roll = 0, records: GyotakuRecords = {}) {
  const events: AnglingEvent[] = []
  const game = new AnglingController({ records, random: () => roll, onEvent: event => events.push(event) })
  return { game, events }
}
function fish(game: AnglingController, player: Angler, mood: AnglingMood = 'day') {
  expect(game.handleKey('KeyF', player, mood)).toBe(true)
  expect(game.phase).toBe('casting')
  game.step(game.castState!.biteAt, player)
  expect(game.phase).toBe('biting')
  expect(game.handleKey('KeyF', player, mood)).toBe(true)
  expect(game.phase).toBe('lifting')
  game.step(timing.rise)
  expect(game.phase).toBe('catch')
  const caught = game.castState!.caught!
  game.step(timing.release - timing.rise, player)
  expect(game.phase).toBe('idle')
  return caught
}

describe('向面前 2.5 至 7.5 米的水面抛竿', () => {
  it('拒绝内陆、背海、桥面、游泳和空中抛竿，闲时不截获跳跃或交互', () => {
    const { game, events } = setup()
    for (const player of [walker(0, -32), walker(10, 58), walker(spawn.x, spawn.z),
      { ...port, mode: 'swim' as const }, { ...port, mode: 'air' as const }]) {
      expect(findCastTarget(player)).toBeNull()
      expect(game.cast(player)).toBe(false)
      expect(game.phase).toBe('idle')
    }
    expect(events.every(event => event.type === 'blocked')).toBe(true)
    expect(anglingWaterAt(spawn)).toBeNull()
    expect(anglingWaterAt(pool)).toBeNull()
    expect(anglingWaterAt({ x: LIMIT + 1, z: 0 })).toBeNull()
    expect(game.handleKey('Space', port)).toBe(false)
    expect(game.handleKey('KeyE', port)).toBe(false)
    expect(game.handleKey('KeyF', port, 'day', true)).toBe(false)
    expect(game.phase).toBe('idle')
  })

  it('汐见海岸及五座栈桥都落在真正的海面，绝不把桥面下的海底当成落点', () => {
    for (const player of [port, pier(0), pier(1), pier(2), pier(4), pier(5)]) {
      const target = findCastTarget(player)!
      expect(distance(player, target)).toBeGreaterThanOrEqual(2.5)
      expect(distance(player, target)).toBeLessThanOrEqual(7.5 + 1e-10)
      expect(target.y).toBe(0)
      expect(terrainHeight(target.x, target.z)).toBeLessThan(-.35)
      expect(docks.some(dock => onPier(dock, target.x, target.z))).toBe(false)
    }
    expect([0, 1, 2, 4, 5].map(i => findCastTarget(pier(i))!.island)).toEqual(['spring', 'main', 'autumn', 'reef', 'east'])
    expect([0, 2, 5].map(i => findCastTarget(pier(i))!.area)).toEqual(['spring', 'autumn', 'east'])
    expect(findCastTarget({ ...port, yaw: Math.PI / 2 })!.x).toBeGreaterThan(port.x + 7)
  })

  it('东岛近海可钓，岚岛钓台从入口到台端都能抛入深水，六拓后解锁龙鱼', () => {
    const target = findCastTarget(pier(5), 'sunset')!
    expect(eligibleGyotakuSpecies(target).map(s => s.id)).toEqual(['aji', 'seahorse'])
    const east = findCastTarget({ ...boat(1472, -680), yaw: -Math.PI / 2 })!
    expect(east.area).toBe('east')
    expect(eligibleGyotakuSpecies(east)[0].id).toBe('ribbon')
    const { x, z, halfLength } = fishingPlatform
    expect(anglingWaterAt({ x, z })).toBeNull()
    for (let dx = -halfLength; dx <= halfLength; dx += .5) {
      const cast = findCastTarget(walker(x + dx, z))!
      expect(cast).toMatchObject({ area: 'autumn', onBoat: false, fromPlatform: true })
      expect(onFishingPlatform(cast.x, cast.z)).toBe(false)
      expect(eligibleGyotakuSpecies(cast, album(5)).map(s => s.id)).toEqual(['ribbon'])
      expect(eligibleGyotakuSpecies(cast, album(6)).map(s => s.id)).toEqual(['ribbon', 'dragon'])
      expect(eligibleGyotakuSpecies({ ...cast, fromPlatform: false })[0].id).toBe('ayu')
    }
  })

  it('竹溪桥、潭岸和瀑布下方都能钓到高于海平面的淡水，水车台地不算清潭', () => {
    for (const player of [pool, walker(696, 412)]) {
      const target = findCastTarget(player)!
      expect(target.area).toBe('pool')
      expect(target.y).toBe(terraces.pool[2])
      expect(target.y).toBeLessThan(bridges[0].y)
      expect(terrainHeight(target.x, target.z)).toBeLessThan(target.y)
      expect(distance(player, target)).toBeGreaterThanOrEqual(2.5)
      expect(eligibleGyotakuSpecies({ ...target, mood: 'night' }, album(9)).map(s => s.id)).toEqual(['yamame'])
    }
    for (const tier of waterfallTiers) expect(anglingWaterAt(tier.pool)).toMatchObject({ ...tier.pool, area: 'pool' })
    expect(anglingWaterAt({ x: terraces.mill[0], z: terraces.mill[1] })).toBeNull()
  })

  it('可直接接入 PlayerPhysics，邮船前进、倒车或重新开航时不许拖钓', () => {
    const player = new PlayerPhysics({ x: docks[0].x + 1.8, y: DECK, z: docks[0].berth.z })
    expect(player.boardBoat()).toBe(false)
    player.tools.sailboat = true
    expect(player.boardBoat()).toBe(true)
    expect(findCastTarget(player)).toBeNull()
    player.tools.fishingRod = true
    Object.assign(player.boat, { x: reef.x, z: reef.z, yaw: 0, speed: 0 })
    player.step(0, idle())
    expect(findCastTarget(player)).toMatchObject({ area: 'reef', onBoat: true, y: 0 })
    const { game, events } = setup()
    for (const speed of [3, -1, .121, -.121]) {
      player.boat.speed = speed
      expect(game.cast(player)).toBe(false)
      expect(player.boat.speed).toBe(speed)
      expect(events.at(-1)?.message).toContain('停稳')
    }
    player.boat.speed = -.12
    expect(game.cast(player)).toBe(true)
    expect(player.boat.speed).toBe(0)
    expect(player.boat.rowing).toBe(false)
    player.boat.speed = 2
    game.step(.1, player)
    expect(game.phase).toBe('idle')
    expect(game.records).toEqual({})
    expect(findCastTarget({ ...reef, boat: undefined, mode: undefined, onBoat: true, boatSpeed: -2 })).toBeNull()
  })
})

describe('看漂、提竿与放流', () => {
  it.each([0, 1])('随机数 %s 对应等待区间端点和一至两次轻啄', random => {
    const { game, events } = setup(random)
    expect(game.cast(port)).toBe(true)
    const { nibbles, biteAt } = game.castState!
    expect(biteAt - timing.cast).toBeCloseTo(random ? 3.2 : 1.2)
    expect(nibbles).toHaveLength(random ? 2 : 1)
    expect(game.phase).toBe('casting')
    game.step(timing.cast)
    expect(game.phase).toBe('waiting')
    for (const at of nibbles) {
      game.step(at - game.castState!.elapsed + .01)
      expect(game.phase).toBe('nibbling')
      game.step(timing.nibble)
      expect(game.phase).toBe('waiting')
    }
    game.step(biteAt - game.castState!.elapsed + .001)
    expect(game.phase).toBe('biting')
    game.step(.948)
    expect(game.reel()?.species.id).toBe('aji')
    expect(game.phase).toBe('lifting')
    game.step(timing.rise)
    expect(game.phase).toBe('catch')
    game.step(timing.release)
    expect(game.phase).toBe('idle')
    expect(events.map(event => event.type)).toEqual(['cast', 'land', ...nibbles.map(() => 'nibble'), 'bite', 'catch', 'release'])
  })

  it.each(['KeyF', 'Space', 'KeyE'])('%s 在咬钩期可提竿，按住与连按不会重复拓印', key => {
    const { game, events } = setup()
    game.handleKey('KeyF', port)
    expect(game.handleKey('KeyA', port)).toBe(false)
    game.step(game.castState!.biteAt)
    game.handleKey(key, port, 'day', true)
    expect(game.phase).toBe('biting')
    expect(game.handleKey(key, port)).toBe(true)
    game.handleKey(key, port)
    expect(game.records.aji?.count).toBe(1)
    expect(events.filter(event => event.type === 'catch')).toHaveLength(1)
    expect(game.phase).toBe('lifting')
  game.step(timing.rise)
  expect(game.phase).toBe('catch')
  })

  it('提前、轻啄时和满 0.95 秒均无损脱钩，可在同一帧重抛', () => {
    const { game, events } = setup(0, album(1))
    game.cast(port)
    for (const time of [.1, timing.cast + .1, game.castState!.nibbles[0] + .01, game.castState!.biteAt - .001]) {
      game.step(time)
      game.handleKey('KeyF', port)
      expect(game.phase).toBe('idle')
      expect(events.at(-1)).toEqual({ type: 'miss', message: '鱼儿吐泡泡游走啦' })
      expect(game.cast(port)).toBe(true)
    }
    game.step(game.castState!.biteAt)
    game.step(.95)
    expect(game.phase).toBe('idle')
    expect(events.at(-1)?.type).toBe('miss')
    expect(game.records).toEqual(album(1))
    expect(game.cast(port)).toBe(true)
  })

  it.each([60, 120])('每秒 %i 帧时，完整的 950 毫秒提竿期不会被浮点误差多延长一帧', fps => {
    const { game, events } = setup()
    game.cast(port)
    game.step(game.castState!.biteAt)
    for (let frame = 1; frame < .95 * fps; frame++) game.step(1 / fps)
    expect(game.phase).toBe('biting')
    game.step(1 / fps)
    expect(game.phase).toBe('idle')
    expect(events.filter(e => e.type === 'bite')).toHaveLength(1)
    expect(events.filter(e => e.type === 'miss')).toHaveLength(1)
  })

  it('低帧率跨越多个阶段也只触发一次，走离原处会收线', () => {
    const { game, events } = setup(.7)
    game.cast(port)
    game.step(8)
    game.step(8)
    expect(events.map(e => e.type)).toEqual(['cast', 'land', 'nibble', 'nibble', 'bite', 'miss'])
    game.cast(port)
    game.step(game.castState!.biteAt)
    game.handleKey('Space', { ...port, x: port.x + 2 })
    expect(game.phase).toBe('idle')
    expect(game.records).toEqual({})
  })
})

describe('十景生态、冠冕与离岛鱼拓', () => {
  it('一次巡岛，从空白手账逐种收齐，天光按抛竿时刻锁定', () => {
    const { game, events } = setup(0)
    const route: [Angler, AnglingMood, GyotakuId][] = [
      [port, 'day', 'aji'], [stoneArch, 'day', 'tai'], [pool, 'day', 'yamame'],
      [pier(0), 'day', 'koi'], [pier(2), 'day', 'ayu'], [north, 'day', 'moss'],
      [channel, 'day', 'ribbon'], [reef, 'sunset', 'seahorse'], [port, 'night', 'jelly'],
      [torii, 'day', 'dragon'],
    ]
    for (const [player, mood, id] of route) {
      const result = fish(game, player, mood)
      expect(result.species.id).toBe(id)
      expect(result.first).toBe(true)
      expect(result.cm).toBe(species(id).minCm)
    }
    expect(gyotakuCount(game.records)).toBe(10)
    expect(events.filter(e => e.type === 'catch')).toHaveLength(10)
    expect(islandPrintCount(game.records)).toBe(6)
    expect(fish(game, torii).first).toBe(false)
    const loaded = new AnglingController({ records: serializeGyotakuRecords(game.records), random: () => 1 })
    expect(fish(loaded, reef).first).toBe(false)
    expect(islandPrintCount(loaded.records)).toBe(6)
  })

  it('鸟居与拱门同栖绯彩鲷，六种前无龙鱼，六种后只在朱鸟居与白鸥深礁出现', () => {
    const gate = findCastTarget(torii)!, archWater = findCastTarget(stoneArch)!, deep = findCastTarget(reef)!
    expect([gate.area, archWater.area, deep.area]).toEqual(['torii', 'arch', 'reef'])
    for (const water of [gate, archWater]) expect(pickGyotakuSpecies(water).id).toBe('tai')
    for (const water of [gate, deep]) {
      expect(eligibleGyotakuSpecies(water, album(5)).map(s => s.id)).not.toContain('dragon')
      expect(eligibleGyotakuSpecies(water, album(6)).map(s => s.id)).toContain('dragon')
    }
    for (const water of [archWater, findCastTarget(channel)!, anglingWaterAt(reefShallows, true)!]) {
      expect(eligibleGyotakuSpecies(water, album(9)).map(s => s.id)).not.toContain('dragon')
    }
    expect(fish(setup(.85, album(9)).game, reef).species.id).toBe('dragon')
  })

  it('银带须在船上且处于深水，天光限定不会串到白天、港内晚霞或淡水潭', () => {
    const ids = (water: NonNullable<ReturnType<typeof findCastTarget>>) => eligibleGyotakuSpecies(water).map(s => s.id)
    for (const player of [reef, channel]) {
      const water = findCastTarget(player)!
      expect(ids(water)).toEqual(['ribbon'])
      expect(ids({ ...water, onBoat: false })).not.toContain('ribbon')
      expect(ids(findCastTarget(player, 'sunset')!)).toEqual(['ribbon', 'seahorse'])
      expect(ids(findCastTarget(player, 'night')!)).toEqual(['ribbon', 'jelly'])
    }
    expect(anglingWaterAt(reefShallows, true)?.area).toBe('reef')
    expect(ids(anglingWaterAt(reefShallows, true)!)).not.toContain('ribbon')
    expect(ids(findCastTarget(port, 'sunset')!)).toEqual(['aji'])
    expect(ids(findCastTarget(pool, 'sunset')!)).toEqual(['yamame'])
    expect(ids(findCastTarget(torii, 'sunset')!)).toEqual(['tai', 'seahorse'])
    const { game } = setup(0, album(2))
    game.handleKey('KeyF', torii, 'sunset')
    game.step(game.castState!.biteAt)
    game.handleKey('KeyE', torii, 'night')
    expect(game.castState!.caught?.species.id).toBe('seahorse')
  })

  it('优先补缺，重遇可刷新但不降低最长记录，离岛鱼拓按物种去重', () => {
    const spot = findCastTarget(port, 'night')!
    for (const roll of [0, .25, .99, 1]) expect(pickGyotakuSpecies(spot, album(1), () => roll).id).toBe('jelly')
    const records = album(3), koi = species('koi')
    expect(recordGyotaku(records, koi, 48.7).first).toBe(true)
    expect(islandPrintCount(records)).toBe(2)
    expect(recordGyotaku(records, koi, 62.4)).toMatchObject({ first: false, newBest: true, maxCm: 62.4 })
    expect(recordGyotaku(records, koi, 44).newBest).toBe(false)
    expect(recordGyotaku(records, koi, 62.4).newBest).toBe(false)
    expect(records.koi).toEqual({ count: 4, maxCm: 62.4 })
    const restored = new AnglingController({ records: serializeGyotakuRecords(records), random: () => 1 })
    const best = fish(restored, pier(0))
    expect(best.cm).toBe(koi.maxCm)
    expect(islandPrintCount(restored.records)).toBe(2)
    expect(records.koi?.count).toBe(4)
  })
})

describe('存档、印版与 Three.js 挂载', () => {
  it('复用传入的音效总线，暂停时不发声，提竿后按时停止并断开短音效', () => {
    const param = { setValueAtTime: vi.fn(), linearRampToValueAtTime: vi.fn(), exponentialRampToValueAtTime: vi.fn() }
    const source = { frequency: param, connect: vi.fn(), disconnect: vi.fn(), start: vi.fn(), stop: vi.fn(),
      onended: () => {} }
    const gain = { gain: param, connect: vi.fn(), disconnect: vi.fn() }
    const context = { state: 'suspended', currentTime: 2, createOscillator: vi.fn(() => source), createGain: () => gain }
    const effectsBus = { context } as unknown as AudioNode
    const events: AnglingEvent[] = []
    const system = createAnglingSystem(new Scene(), { effectsBus, random: () => 0, onEvent: e => events.push(e) })
    system.handleKey('KeyF', port)
    system.step(system.controller.castState!.biteAt, port)
    expect(context.createOscillator).not.toHaveBeenCalled()
    context.state = 'running'
    system.handleKey('KeyF', port)
    expect(events.at(-1)?.type).toBe('catch')
    expect(gain.connect).toHaveBeenCalledWith(effectsBus)
    expect(source.start).toHaveBeenCalledTimes(2)
    expect(source.stop).toHaveBeenCalledTimes(2)
    source.onended()
    expect(source.disconnect).toHaveBeenCalled()
    expect(gain.disconnect).toHaveBeenCalled()
    system.dispose()
  })

  it('读写 JSON 和旧版数字记录，忽略空档、无效数据、未知物种及存档中的标记文本', () => {
    const records = album(10)
    expect(restoreGyotakuRecords(serializeGyotakuRecords(records))).toEqual(records)
    expect(restoreGyotakuRecords(JSON.parse(JSON.stringify(records)))).toEqual(records)
    expect(restoreGyotakuRecords({ aji: 19.6, tai: { maxCm: 39 }, bad: 42,
      yamame: { maxCm: NaN }, moss: -1, jelly: { maxCm: '<script>' } })).toEqual({
      aji: { maxCm: 19.6, count: 1 }, tai: { maxCm: 39, count: 1 },
    })
    for (const invalid of [undefined, null, 'broken', [], { records: null }]) expect(restoreGyotakuRecords(invalid)).toEqual({})
    expect(renderGyotakuGalleryHTML({ aji: { maxCm: 20, count: '<script>' as unknown as number } })).not.toContain('<script>')
  })

  it('十个独立 SVG 印版都有体长冠冕、风物短评、朱印，未收录时只给线索', () => {
    const empty = renderGyotakuGalleryHTML({})
    expect(empty.match(/待拓/g)).toHaveLength(10)
    expect(empty).not.toContain('<svg')
    expect(empty).not.toContain(species('dragon').name)
    const full = album(10), html = renderGyotakuGalleryHTML(full)
    expect(html.match(/<svg /g)).toHaveLength(10)
    expect(html.match(/<\/svg>/g)).toHaveLength(10)
    expect(html).not.toMatch(/NaN|undefined|Infinity/)
    const ids = Array.from(html.matchAll(/ id="([^"]+)"/g), m => m[1])
    expect(new Set(ids).size).toBe(ids.length)
    for (const [, ref] of html.matchAll(/url\(#([^)]+)\)/g)) expect(ids).toContain(ref)
    for (const entry of GYOTAKU_SPECIES) {
      const svg = renderGyotakuSVG(entry.id, full[entry.id]!)
      expect(html).toContain(svg)
      expect(svg).toContain(entry.name)
      expect(svg).toContain(entry.note)
      expect(svg).toContain(entry.minCm.toFixed(1) + ' cm')
      expect(svg.replace(/<[^>]+>/g, '')).toContain('放流济')
      expect(svg).toContain('#e5b750')
      expect(svg).toContain('<clipPath')
    }
    for (const kinds of [0, 3, 4, 7, 8, 9, 10]) {
      const gallery = renderGyotakuGalleryHTML(album(kinds))
      expect(gallery).toContain(`已拓 ${kinds} / 10 景`)
      expect(gallery.match(/data-gyotaku=/g) ?? []).toHaveLength(kinds)
    }
  })

  it('十种跃水造型均有有效的顶点，放流后隐藏，重复相遇复用模型', () => {
    const scene = new Scene()
    const system = createAnglingSystem(scene, { random: () => 0 })
    const { controller, rig } = system
    const start = rig.root.children.length
    const trip: [Angler, AnglingMood][] = [
      [port, 'day'], [torii, 'day'], [pool, 'day'], [pier(0), 'day'], [pier(2), 'day'],
      [north, 'day'], [reef, 'day'], [channel, 'sunset'], [port, 'night'], [torii, 'day'], [port, 'day'],
    ]
    for (const [player, mood] of trip) {
      system.handleKey('KeyF', player, mood)
      system.step(controller.castState!.biteAt, player)
      system.handleKey('KeyE', player)
      system.step(.7, player)
      const models = rig.root.children.slice(start).filter(o => o.visible)
      expect(models).toHaveLength(1)
      expect(models[0].position.y).toBeGreaterThan(player.y)
      let translucentParts = 0
      models[0].traverse(o => {
        if (o instanceof Mesh) {
          const paint = o.material
          if (!(paint instanceof ShaderMaterial)) throw new Error('鱼获未使用水粉着色器')
          expect(paint.uniforms.shadowMap).toBe(gouache(0xffffff).uniforms.shadowMap)
          if (paint.transparent) {
            translucentParts++
            expect(paint.depthWrite).toBe(false)
            expect(paint.uniforms.opacity.value).toBeLessThan(1)
            expect(paint.uniforms.highlight.value.getHex()).toBe(0xfff7da)
          } else expect(paint).toBe(gouache(paint.uniforms.tint.value.getHex()))
        }
        if ('geometry' in o && o.geometry instanceof BufferGeometry) {
          const vertices = o.geometry.getAttribute('position').array
          expect(vertices.length).toBeGreaterThan(0)
          expect(vertices.every(Number.isFinite)).toBe(true)
        }
      })
      expect(translucentParts).toBe(controller.castState!.caught!.species.id === 'jelly' ? 1 : 0)
      system.step(1.05, player)
      expect(models[0].visible).toBe(false)
      system.step(.1, player)
      expect(rig.root.visible).toBe(false)
    }
    expect(rig.root.children.length).toBe(start + 10)
    system.dispose()
    expect(scene.children).toHaveLength(0)
  })

  it('无浏览器也能推进真实浮标、弧线、双圈、水花和跃水，卸载时只释放自己的资源', () => {
    const scene = new Scene()
    const system = createAnglingSystem(scene, { random: () => 0 })
    const { controller, rig } = system
    const dispose = vi.fn()
    rig.line.geometry.addEventListener('dispose', dispose)
    expect((rig.rod!.children[0] as Mesh).material).toBe(gouache(0x603729))
    expect((rig.bobber.children[0] as Mesh).material).toBe(gouache(0xed3525))
    expect((rig.bobber.children[1] as Mesh).material).toBe(gouache(0xfff4de))
    expect((rig.bobber.children.at(-1) as Mesh).material).toBe(gouache(0xff452a))
    const paletteDispose = vi.fn()
    gouache(0xed3525).addEventListener('dispose', paletteDispose)
    expect(scene.children).toContain(rig.root)
    expect(rig.root.visible).toBe(false)
    system.handleKey('KeyF', port)
    system.step(timing.cast / 2, port)
    const flightHeight = rig.bobber.position.y
    expect(flightHeight).toBeGreaterThan(port.y)
    system.step(timing.cast / 2, port)
    expect(rig.ripples.filter(r => r.visible)).toHaveLength(2)
    for (const ripple of rig.ripples) {
      expect(ripple.material).toBeInstanceOf(ShaderMaterial)
      expect(ripple.material).toMatchObject({ transparent: true, depthWrite: false })
    }
    expect(rig.bobber.position.y).toBeLessThan(.15)
    const positions = rig.line.geometry.getAttribute('position')
    const end = new Vector3().fromBufferAttribute(positions, positions.count - 1)
    expect(end.distanceTo(rig.bobber.position)).toBeLessThan(.0001)
    expect(positions.getY(12)).toBeLessThan((positions.getY(0) + end.y) * .5)
    system.step(controller.castState!.biteAt - timing.cast + .13, port)
    expect(rig.mark.visible).toBe(true)
    expect(rig.bobber.position.y).toBeLessThan(0)
    expect(rig.drops.every(drop => drop.visible)).toBe(true)
    expect(rig.drops).toHaveLength(16)
    for (const drop of rig.drops) {
      expect(drop.geometry).toBeInstanceOf(SphereGeometry)
      expect(drop.position.y).toBeGreaterThan(controller.castState!.target.y)
      expect(drop.scale.y).toBeGreaterThan(drop.scale.x)
    }
    const dropDispose = vi.fn()
    rig.drops[0].geometry.addEventListener('dispose', dropDispose)
    const objects = rig.root.children.length
    system.handleKey('Space', port)
    system.step(.08, port)
    const rising = rig.drops[0].position.y
    system.step(.12, port)
    expect(rig.drops[0].position.y).toBeGreaterThan(rising)
    system.step(.16, port)
    expect(rig.drops[0].position.y).toBeLessThan(rising)
    system.step(.24, port)
    expect(rig.drops.some(drop => drop.visible)).toBe(false)
    expect(rig.mark.visible).toBe(false)
    expect(rig.root.children.length).toBe(objects + 1)
    expect(rig.root.children.at(-1)!.position.y).toBeGreaterThan(port.y)
    expect(system.renderGallery()).toContain('汐见银竹荚')
    system.step(timing.release - .6 - .015, port)
    expect(rig.ripples[3].visible).toBe(true)
    expect(rig.ripples[3].material.uniforms.strength.value).toBeLessThan(.02)
    system.step(.02, port)
    expect(rig.root.visible).toBe(false)
    system.dispose()
    expect(scene.children).not.toContain(rig.root)
    expect(dispose).toHaveBeenCalledTimes(1)
    expect(dropDispose).toHaveBeenCalledTimes(1)
    gouache(0xed3525).removeEventListener('dispose', paletteDispose)
    expect(paletteDispose).not.toHaveBeenCalled()
  })
})
