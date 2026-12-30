import { afterEach, describe, expect, it } from 'vitest'
import { BoxGeometry, Matrix4, Scene } from 'three'
import { registerRockInstance } from '../src/world/propBuilders'
import { placeExpansion } from '../src/world/expansionScene'
import { islandSessions } from '../src/game/activities'
import { Expedition } from '../src/game/expedition'
import { PHOTO_COMMISSIONS, BACKCOUNTRY_NOTES } from '../src/game/v26Contracts'
import { PlayerPhysics, STEP, idle } from '../src/player/playerPhysics'
import { LOTUS_BOUNCE_SITES } from '../src/game/v25Contracts'
import { sampleEcology } from '../src/world/ecologyField'
import {
  CLOUD_LINE, DECK, FOG_LINE, LIMIT, bridges, buildings, distance, docks, easels, ground, inWarmth,
  islandAt, islandIds, islands, navigable, obstructed, region, road, roadCellKey, roads, seaArch,
  seaArchPillars, shore, songbo, spawn, summits, sunflowerMeadow, terrainHeight, trialSigns,
  inlandPools, validateGrounding, walkingSurface, waterfallTiers, waterSurfaceAt, waystones,
  anchor, registerTrunks, safeFooting, seaGate, stoneSurface, islandStops, worldFruitSites,
  estuaryTiers, lanterns, snowHouses, springStones, skiAxis, skiHeight, toriiAvenue, onPier,
} from '../src/world/archipelagoV2'
import {
  CONTINENTS_V3, HIDDEN_WIND_DEW_SITES, KIYOMIZU_STAGE_DECK, MEGA_BRIDGES, MIRROR_CAUSEWAY,
  SKY_ISLANDS_V3, SPAWN_V3, explorationTileKey, queryElevatedCeiling, queryElevatedSurface,
  queryMegaBridgeDeck,
} from '../src/game/v30Contracts'

afterEach(() => registerTrunks([]))
describe('四季实景与邻里', () => {
  it('四块路笺在约定位置有稳固基座和可站立的阅读位置', () => {
    for (const note of BACKCOUNTRY_NOTES) {
      const p = waystones.find(s => s.text === note.text)!
      expect(distance(note, p)).toBeLessThanOrEqual(2)
      expect(validateGrounding(p.x, p.z, .55, .22).ok).toBe(true)
      expect(road(p.x, p.z).distance).toBeGreaterThan(.61)
      expect(obstructed(p.x, p.y, p.z)).toBe(true)
      const approaches = Array.from({ length: 8 }, (_, i) => anchor(p.x + Math.sin(i * Math.PI / 4), p.z + Math.cos(i * Math.PI / 4)))
      expect(approaches.some(q => safeFooting(q.x, q.y, q.z))).toBe(true)
    }
  })

  it('五枚玻璃铃分开摆动，末铃可再次应答，六件留念随旅程显隐', () => {
    const scene = new Scene(), world = placeExpansion(scene)
    const journey = new Expedition(new PlayerPhysics())
    islandSessions.set(scene, { journey })
    const bells = scene.getObjectByName('GlassChimeGallery')!.getObjectsByProperty('name', 'EdoChime')
    const gifts = scene.getObjectsByProperty('name', 'CommissionKeepsake')
    expect(gifts).toHaveLength(6)
    expect(gifts.every(o => !o.visible)).toBe(true)
    for (const [i, index] of [0, 1, 2, 3, 4, 4].entries()) {
      const time = i * 1.55 + 1
      world.update(time + .12, islandStops.chimes)
      const rest = bells.map(b => b.rotation.z)
      world.ringGallery(time, index)
      const id = PHOTO_COMMISSIONS[i].id
      journey.completedCommissions.add(id)
      world.update(time + .06, islandStops.chimes)
      expect(gifts.find(o => o.userData.commissionId === id)?.visible).toBe(false)
      journey.acknowledgedCommissions.add(id)
      world.update(time + .12, islandStops.chimes)
      expect(gifts.filter(o => o.visible)).toHaveLength(i + 1)
      expect(gifts.find(o => o.userData.commissionId === id)?.visible).toBe(true)
      bells.forEach((bell, k) => {
        if (k === index) expect(Math.abs(rest[k] - bell.rotation.z)).toBeGreaterThan(.25)
        else expect(bell.rotation.z).toBe(rest[k])
      })
    }
    islandSessions.delete(scene)
    world.update(14, islandStops.bath)
    expect(gifts.every(o => !o.visible)).toBe(true)
    for (const name of ['HinokiPail', 'BambooTowelBasket']) expect(scene.getObjectByName(name)).toBeDefined()
    expect(scene.getObjectsByProperty('name', 'BasaltWindFlute')).toHaveLength(5)
  })

  it('穿过回廊后由旅程节拍驱动第五铃回摆，同一声只播放一次', () => {
    const scene = new Scene(), world = placeExpansion(scene), site = islandStops.chimes
    const player = new PlayerPhysics(site), journey = new Expedition(player)
    const bells = scene.getObjectByName('GlassChimeGallery')!.getObjectsByProperty('name', 'EdoChime')
    islandSessions.set(scene, { journey })
    world.update(0, site)
    const strikes: [number, boolean][] = []
    const sound = journey.hooks.corridorChime = (i, echo) => { strikes.push([i, echo]) }
    for (const [i, x] of [-3, -1.5, 0, 1.5, 3, 5.6].entries()) {
      const seconds = 1 + i * .36 + (i === 5 ? 1.55 : 0)
      world.update(seconds + .12, site)
      const rest = bells.map(b => b.rotation.z)
      world.update(seconds, site)
      player.x = site.x + x
      journey.collect()
      if (i === 5) for (let tick = 0; tick < Math.round(1.55 / STEP); tick++) journey.collect()
      world.update(seconds + .12, site)
      const index = Math.min(4, i)
      expect(strikes).toHaveLength(i + 1)
      expect(strikes[i]).toEqual([index, i === 5])
      bells.forEach((bell, k) => {
        if (k === index) expect(Math.abs(rest[k] - bell.rotation.z)).toBeGreaterThan(.25)
        else expect(bell.rotation.z).toBe(rest[k])
      })
    }
    islandSessions.delete(scene)
    world.update(6, site)
    expect(journey.hooks.corridorChime).toBe(sound)
  })

  it('竞渡牌避开松伯、开场视线与栈桥登船通道', () => {
    const sign = trialSigns.regatta, dock = docks[0]
    expect(distance(sign, songbo)).toBeGreaterThan(6)
    expect(Math.abs(sign.z - dock.start)).toBeLessThan(2)
    const side = (sign.x - spawn.x) * Math.cos(spawn.yaw) + (sign.z - spawn.z) * Math.sin(spawn.yaw)
    expect(Math.abs(side)).toBeGreaterThan(2.5)
    for (const p of [songbo, spawn]) expect(obstructed(p.x, p.y, p.z)).toBe(false)
    for (let z = dock.start; z <= dock.berth.z; z += .25)
      for (const x of [-1, 0, 1]) expect(obstructed(dock.x + x, DECK, z)).toBe(false)
    expect(navigable(dock.berth.x, dock.berth.z, Math.PI)).toBe(true)
  })

  it('悬挑下方留出身高时可走过，近乎垂直的倾斜薄片只挡身、不托脚', () => {
    const { x, y, z } = sunflowerMeadow
    const slab = new BoxGeometry(2, .25, 2)
    expect(registerRockInstance(slab, new Matrix4().setPosition(x, y + 2, z))).toBe(true)
    expect(obstructed(x, y, z)).toBe(false)
    expect(obstructed(x, y + .45, z)).toBe(true)
    const walker = new PlayerPhysics(anchor(x, z + 1.5))
    for (let i = 0; i < 80; i++) {
      walker.step(STEP, { ...idle(), forward: 1 })
      expect(walker.y).toBeCloseTo(y, 3)
      expect(walker.shadowY).toBeCloseTo(y, 3)
    }
    expect(walker.z).toBeLessThan(z - 1.2)
    expect(registerRockInstance(slab, new Matrix4().makeRotationX(1.28).setPosition(x + 5, y + 1, z))).toBe(true)
    expect(stoneSurface(x + 5, z)).toBe(-Infinity)
    expect(obstructed(x + 5, y, z)).toBe(true)
    expect(obstructed(x + 5, y, z + .85)).toBe(false)
  })


  it('春渠栈桥首帧面向断桥，栈桥、松伯与浅溪踏石高度独立', () => {
    expect(spawn).toEqual(SPAWN_V3)
    expect(ground(spawn.x, spawn.z)).toBe(spawn.y)
    expect(safeFooting(spawn.x, spawn.y, spawn.z)).toBe(true)
    expect(songbo.x).toBeGreaterThan(spawn.x)
    expect(springStones).toHaveLength(6)
    for (const p of springStones) expect(ground(p.x, p.z)).toBeCloseTo(p.y)
    expect(ground(-671, 420)).toBeCloseTo(4.6)
    expect(ground(-668, 420)).toBeCloseTo(9)
    expect(ground(-622, 420)).toBeCloseTo(36)
  })
  it('六处荷叶与九座画架均位于可指认的大陆', () => {
    expect(easels).toHaveLength(9)
    expect(new Set(easels.map(e => e.name)).size).toBe(9)
    for (const e of easels) {
      expect(islandAt(e.x, e.z)).not.toBeNull()
      expect(ground(e.x, e.z)).toBeCloseTo(e.y)
    }
    expect(LOTUS_BOUNCE_SITES).toHaveLength(6)
    for (const site of LOTUS_BOUNCE_SITES) expect(islandAt(site.x, site.z)).toBe(site.island)
  })
  it('冬洲汤街两列雪屋与灯火沿热溪排布', () => {
    expect(snowHouses).toHaveLength(8)
    expect(lanterns).toHaveLength(18)
    for (const home of snowHouses) {
      expect(Math.abs(home.x + 40)).toBeGreaterThanOrEqual(15)
      expect(Math.abs(home.x + 40)).toBeLessThanOrEqual(18)
    }
    for (const lamp of lanterns) expect(inWarmth(lamp)).toBe(true)
    expect(inWarmth(summits.winter)).toBe(false)
  })
  it('秋洲三十六道鸟居沿山路升至古钟峰', () => {
    expect(toriiAvenue).toHaveLength(36)
    for (const [i, t] of toriiAvenue.entries()) {
      expect(islandAt(t.x, t.z)).toBe('autumn')
      if (i) expect(t.y).toBeGreaterThanOrEqual(toriiAvenue[i - 1].y)
    }
  })
})

describe('4800 m 四时海图与真实支撑', () => {
  it('陆地面积与六洲设计圆一致，采样海床与轮廓的误差不超过百分之一', () => {
    expect([LIMIT, FOG_LINE, CLOUD_LINE]).toEqual([2400, 168, 195])
    expect(islandIds).toEqual(['spring','main','autumn','winter','reef','east'])
    const areas = { spring: 0, main: 0, autumn: 0, winter: 0, reef: 0, east: 0 }
    let dry = 0
    for (let x = -LIMIT + 4; x < LIMIT; x += 8) for (let z = -LIMIT + 4; z < LIMIT; z += 8) {
      const id = islandAt(x,z)
      if (id) areas[id] += 64
      if (terrainHeight(x,z) > 0) dry += 64
    }
    for (const id of islandIds) {
      const scale = areas[id] / (Math.PI * islands[id].radius ** 2)
      expect(scale, id).toBeGreaterThan(.87)
      expect(scale, id).toBeLessThan(1)
    }
    const area = Object.values(areas).reduce((sum, v) => sum + v, 0)
    expect(area).toBeGreaterThan(4_000_000)
    expect(Math.abs(dry-area)/area).toBeLessThan(.01)
  })
  it('海面与天空的 73728 个探索格无碰撞，边缘不会回绕', () => {
    const keys = new Set<number>()
    for (const y of [224.99,225]) for (let x=-96; x<96; x++) for (let z=-96; z<96; z++)
      keys.add(explorationTileKey(x*28,z*28,y))
    expect(keys.size).toBe(73728)
    expect(keys.has(0) && keys.has(73727)).toBe(true)
    expect(explorationTileKey(-LIMIT,-LIMIT)).not.toBe(explorationTileKey(LIMIT,LIMIT))
    expect(roadCellKey(0,50)).not.toBe(roadCellKey(1,-50))
  })
  it.each(islandIds)('%s 海岸有明确内外，峰顶有道路且与其他大陆分离', id => {
    const site = CONTINENTS_V3[id], summit = summits[id], path = roads[id]
    expect(islandAt(site.x,site.z)).toBe(id)
    expect(shore(id,site.x,site.z)).toBeGreaterThan(site.radius * (id === 'main' ? .25 : .9))
    expect(sampleEcology(site.x,site.z).island).toBe(id)
    for (const other of islandIds) if (other !== id)
      expect(distance(site,islands[other])).toBeGreaterThan(site.radius + islands[other].radius)
    expect(summit.y).toBeCloseTo(site.peak)
    expect(distance(path.at(-1)!, summit)).toBeLessThan(10)
    for (let i = 1; i < path.length; i++) {
      expect(distance(path[i-1],path[i])).toBeLessThan(25)
      expect(Number.isFinite(ground(path[i].x,path[i].z))).toBe(true)
    }
    for(let i=0;i<48;i++) {
      const x = site.x + Math.sin(i*Math.PI/24)*site.radius*1.1
      const z = site.z + Math.cos(i*Math.PI/24)*site.radius*1.1
      expect(shore(id,x,z)).toBeLessThan(0)
    }
  })
  it.each(docks)('$id 栈桥步行面、呼船铃和泊位分离，向南驶离无阻', d => {
    expect(onPier(d,d.bell.x,d.bell.z)).toBe(true)
    expect(onPier(d,d.berth.x,d.berth.z)).toBe(false)
    for(let z=d.start;z<=d.end;z+=.5) expect(ground(d.x,z,DECK)).toBe(DECK)
    for(let z=d.berth.z;z<=d.end+8;z+=.25) expect(navigable(d.berth.x,z,Math.PI), String(z)).toBe(true)
  })
  it.each(MEGA_BRIDGES)('$name 桥面连续，拱心留出可航船道', b => {
    for(let i=0;i<=100;i++) {
      const t=i/100, x=b.from.x+(b.to.x-b.from.x)*t, z=b.from.z+(b.to.z-b.from.z)*t
      const deck=queryMegaBridgeDeck(x,z)!
      expect(deck).toBeGreaterThanOrEqual(b.deckBaseY - 1e-6)
      expect(ground(x,z,deck)).toBeCloseTo(deck)
      if(i===50) {
        expect(deck).toBeCloseTo(b.deckBaseY+b.archRise)
        expect(ground(x,z,0)).toBeLessThan(0)
        expect(navigable(x,z,b.from.x===b.to.x?Math.PI/2:0)).toBe(true)
      }
    }
  })
  it('350 米镜海漫道水膜连续，22 米鸟居横向通航，两侧有绕行石', () => {
    const c=MIRROR_CAUSEWAY
    expect(c.zEnd-c.zStart).toBe(350)
    expect(seaGate.height).toBe(22)
    for(let z=c.zStart; z<=c.zEnd; z+=.5) {
      const channel = Math.abs(z-seaGate.z)<=seaGate.channelHalfWidthZ
      const x=c.x+(channel?10:0)
      expect(ground(x,z)).toBeCloseTo(c.deckY+(channel ? .03 : 0))
      expect(waterSurfaceAt(x,z)).toBeCloseTo(c.waterFilmY)
    }
    for(let x=c.x-20;x<=c.x+20;x+=.25) expect(navigable(x,seaGate.z+3,Math.PI/2)).toBe(true)
  })
  it('拱门与清水舞台下方可通过，上方有独立落脚面', () => {
    const {x,z}=seaArch
    expect(walkingSurface(x,z,13.21)).toBeCloseTo(13.21)
    expect(ground(x,z,0)).toBeLessThan(0)
    expect(navigable(x,z,0)).toBe(true)
    for(const pier of seaArchPillars) expect(navigable(pier.x,pier.z,0)).toBe(false)
    const deck=KIYOMIZU_STAGE_DECK
    expect(walkingSurface(deck.x,deck.z,118)).toBe(118)
    expect(walkingSurface(deck.x,deck.z,55)).toBeLessThan(100)
  })
  it('浮庭海拔与圣殿挂铃位置逐层升高', () => {
    expect(SKY_ISLANDS_V3.map(s=>s.deckY)).toEqual([258,292,328,364,398,430,460])
    expect(buildings.tower).toMatchObject({x:-20,y:460,z:120})
  })
  it.each(SKY_ISLANDS_V3)('$name 从空中降落，底部与地面查询互不干扰', s => {
    const {x,z,deckY:y,thickness}=s
    expect(queryElevatedSurface(x,z,y)).toBe(y)
    expect(queryElevatedSurface(x,z,y-thickness-2)).toBeUndefined()
    expect(queryElevatedCeiling(x,z,y-thickness-2,y-thickness+.1)).toBeCloseTo(y-thickness)
    expect(walkingSurface(x,z,0)).toBeLessThan(y-thickness)
    const p = new PlayerPhysics({x:x+12,z,y:y+6})
    p.vy=-35
    for(let i=0;i<90;i++) p.step(STEP,idle())
    expect(p.mode).toBe('walk')
    expect(p.y).toBeCloseTo(y)
    expect(region(p).area).toBe(s.name)
    expect(safeFooting(p.x,p.y,p.z)).toBe(true)
  })
  it.each(SKY_ISLANDS_V3)('$id 高速上升撞到岛底时停在下层，下一步开始回落', island => {
    const { x, z, deckY, thickness } = island
    const ceiling = deckY - thickness
    const p = new PlayerPhysics({ x, z, y: ceiling - 1.7 })
    Object.assign(p, { mode: 'air', vy: 48 })
    p.step(STEP, idle())
    expect(p.y + 1.55).toBeCloseTo(ceiling, 6)
    expect(p.vy).toBe(0)
    expect(p.mode).toBe('air')
    p.step(STEP, idle())
    expect(p.vy).toBeLessThan(0)
    expect(p.y + 1.55).toBeLessThan(ceiling)
  })
  it.each(worldFruitSites)('$id 拾取高度与实景秘龛地板相符', site => {
    const floor=walkingSurface(site.x,site.z,site.y-1)
    expect(site.y-floor).toBeGreaterThanOrEqual(.9)
    expect(site.y-floor).toBeLessThanOrEqual(1.6)
    const spec=HIDDEN_WIND_DEW_SITES.find(s=>s.id===site.id)!
    expect(site).toMatchObject(spec)
    if(spec.absoluteY) expect(site.y).toBe(spec.yOffset)
  })
  it.each(inlandPools)('潭面 $x / $z 比潭底高，边缘不外溢', p => {
    expect(waterSurfaceAt(p.x,p.z)).toBeCloseTo(p.y)
    expect(terrainHeight(p.x,p.z)).toBeCloseTo(p.y-.32)
    expect(waterSurfaceAt(p.x+p.rx+3,p.z)).not.toBe(p.y)
  })
  it.each([...waterfallTiers,...estuaryTiers])('瀑布 $lip.z 从上游落入水潭', t => {
    expect(t.lip.y-t.foot.y).toBeGreaterThanOrEqual(12)
    expect(t.foot.y).toBe(t.pool.y)
    expect(waterSurfaceAt(t.pool.x,t.pool.z)).toBeCloseTo(t.pool.y)
  })
  it.each(bridges)('太鼓桥 $x 的两端低于桥心，桥面可站立', b => {
    expect(ground(b.x,b.z)).toBeCloseTo(b.y+.95)
    for(const sign of [-1,1]) expect(ground(b.x+sign*b.span/2,b.z)).toBeCloseTo(b.y)
  })
  it('藏王滑坡连续下降，最后六米有上翘跳台',()=>{
    for(let z=-1500; z< -1050;z+=5) {
      expect(terrainHeight(skiAxis(z),z)).toBeCloseTo(skiHeight(z),1)
      expect(skiHeight(z+1)).toBeLessThan(skiHeight(z))
    }
    expect(skiHeight(-1044)).toBeGreaterThan(skiHeight(-1045))
  })
})
