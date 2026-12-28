import { describe, expect, it } from 'vitest'
import {
  CLOUD_LINE, DECK, FOG_LINE, LIMIT, aqueductPath, benches, blockers, breakwater, bridges, buildings, distance, docks, easels,
  flightHill, ground, inWarmth, islandAt, islandIds, islands, lanterns, lookout, navigable, obstructed,
  region, reserved, road, roadCellKey, roads, seaArch, seaArchPillars, shore, signs, songbo, spawn, steps,
  summits, sunbeams, sunflowerMeadow, terrainHeight, terrainNormalY, terrainSlope, trailPoint, trialSigns,
  validateGrounding, walkingSurface, waterfallTiers, waterwheel, waystones, windSites,
  type Point, type Position,
} from '../src/world/archipelagoV2'

function length(points: Point[]) {
  return points.slice(1).reduce((sum, p, i) => sum + distance(p, points[i]), 0)
}
describe('四季群岛 · 海岸与道路', () => {
  it('按海岸逐格积分，四岛陆地投影落在设计区间', () => {
    expect([LIMIT, FOG_LINE, CLOUD_LINE]).toEqual([550, 112, 148])
    const area = { main: 0, spring: 0, autumn: 0, reef: 0 }
    for (let x = -LIMIT + .5; x < LIMIT; x++) {
      for (let z = -LIMIT + .5; z < LIMIT; z++) {
        const id = islandAt(x, z)
        if (id) area[id]++
      }
    }
    const total = Object.values(area).reduce((a, b) => a + b)
    console.info('陆地 m²', area, total, '道路 m', Object.values(roads).map(p => Math.round(length(p))))
    expect(total).toBeGreaterThanOrEqual(185000)
    expect(total).toBeLessThanOrEqual(215000)
    expect(area.main).toBeGreaterThan(125000)
    for (const id of ['spring', 'autumn'] as const) expect(area[id]).toBeGreaterThanOrEqual(24000)
    for (const id of islandIds) {
      const peak = summits[id]
      expect(islandAt(peak.x, peak.z)).toBe(id)
      expect(terrainHeight(peak.x, peak.z)).toBeCloseTo(islands[id].peak, 2)
    }
  })
  it('实测三角网格的出水面积与海岸投影相符', () => {
    let dry = 0, coast = 0
    for (let x = -LIMIT + 1; x < LIMIT; x += 2) for (let z = -LIMIT + 1; z < LIMIT; z += 2) {
      if (terrainHeight(x, z) > 0) dry += 4
      if (islandAt(x, z)) coast += 4
    }
    expect(dry).toBeGreaterThanOrEqual(185000)
    expect(dry).toBeLessThanOrEqual(215000)
    expect(Math.abs(dry - coast)).toBeLessThan(500)
  })
  it('覆盖整个世界的正负格号都唯一，旧哈希碰撞对可分辨', () => {
    const keys = new Set<number>()
    for (let x = -69; x <= 68; x++) for (let z = -69; z <= 68; z++) keys.add(roadCellKey(x, z))
    expect(keys.size).toBe(138 ** 2)
    expect(roadCellKey(0, 50)).not.toBe(roadCellKey(1, -50))
  })
  it.each(['main', 'spring', 'autumn'] as const)('%s 从码头到山顶全程有路，桥头接岸，坡度可步行', id => {
    const route = roads[id]
    expect(length(route)).toBeGreaterThan(id === 'main' ? 1350 : 220)
    const failures: string[] = []
    let last = route[0]
    // Check between generated vertices too, especially the edge of a level pad.
    for (let i = 1; i < route.length; i++) {
      const a = route[i - 1], b = route[i]
      for (let j = 1; j <= 6; j++) {
        const x = a.x + (b.x - a.x) * j / 6, z = a.z + (b.z - a.z) * j / 6
        const p = { x, z, y: a.y + (b.y - a.y) * j / 6 }
        const y = walkingSurface(x, z)
        if (islandAt(x, z) !== id || road(x, z).distance > .001 || obstructed(x, y, z) ||
          Math.abs(y - p.y) > 1.02 || Math.abs(y - last.y) > .92 * distance(p, last) + .001 ||
          Math.hypot(walkingSurface(x + .09, z) - walkingSurface(x - .09, z),
            walkingSurface(x, z + .09) - walkingSurface(x, z - .09)) > .95 * .18) {
          failures.push([x, z, y, p.y, terrainSlope(x, z)].map(n => n.toFixed(2)).join(','))
        }
        last = { x, z, y }
      }
    }
    expect(failures.slice(0, 12)).toEqual([])
    expect(distance(route.at(-1)!, summits[id])).toBeLessThan(.01)
  })
  it('按实际路程取样，三段路均有歇脚与避雾空间', () => {
    expect(distance(trailPoint(0), spawn)).toBeLessThan(.01)
    expect(trailPoint(1)).toEqual(summits.main)
    for (const p of [...sunbeams, ...lanterns]) {
      expect(p.y).toBeGreaterThan(FOG_LINE)
      expect(inWarmth(p)).toBe(true)
      expect(inWarmth({ ...p, y: p.y + 26 })).toBe(false)
    }
    expect(benches.filter(p => p.y > FOG_LINE).length).toBeGreaterThanOrEqual(3)
    expect(region(buildings.tower).area).toContain('云顶')
    expect(region(buildings.mill).area).toContain('水车')
    expect(region(buildings.tea).area).toContain('茶')
    expect(summits.main.y * 13 / 2.25).toBeGreaterThan(1000)
  })
})

describe('汐见港开局与跨海旅行', () => {
  it('松伯迎面站在前庭，船远离出生点，各码头泊位可驶出', () => {
    expect(distance(spawn, songbo)).toBeCloseTo(4.8, 6)
    expect(spawn.y).toBe(DECK)
    expect(spawn.z).toBe(docks[0].start)
    expect(spawn.yaw).toBeGreaterThan(0)
    expect(Math.atan2(songbo.x - spawn.x, spawn.z - songbo.z)).toBeCloseTo(spawn.yaw)
    expect(distance(spawn, docks[0].berth)).toBeGreaterThan(24)
    expect(obstructed(songbo.x, songbo.y, songbo.z)).toBe(false)
    for (const { x, start, berth, direction } of docks) {
      expect(terrainHeight(x, start)).toBeCloseTo(DECK, 2)
      for (let i = 0; i < 12; i++) expect(navigable(berth.x, berth.z + i * direction)).toBe(true)
    }
  })
  it('红旗到向日葵草甸，按巡航速度与下沉率验证有无起跳的落点', () => {
    expect(distance(buildings.post, flightHill)).toBeCloseTo(38)
    expect(flightHill.y).toBeCloseTo(7.5)
    expect(steps.at(-1)!.y - steps[0].y).toBeCloseTo(2.6)
    expect(road(35, 13).stairs).toBe(true)
    for (const jump of [0, 2]) for (const drift of [-.15, 0, .15]) {
      let landed = false
      for (let d = 3; d < 65; d += .25) {
        const x = flightHill.x + d, z = flightHill.z + d * drift
        expect(islandAt(x, z)).toBe('main')
        expect(obstructed(x, 0, z)).toBe(false)
        if (flightHill.y + jump - d * 2.25 / 13 > ground(x, z)) continue
        expect(Math.abs(x - sunflowerMeadow.x)).toBeLessThan(sunflowerMeadow.halfWidth)
        expect(Math.abs(z - sunflowerMeadow.z)).toBeLessThan(sunflowerMeadow.halfDepth)
        expect(terrainHeight(x, z)).toBeCloseTo(3.8)
        expect(terrainNormalY(x, z)).toBeGreaterThan(.99)
        expect(reserved({ x, z }, 'main')).toBe(true)
        landed = true
        break
      }
      expect(landed).toBe(true)
    }
  })
  it('从云顶边缘以 13 m/s 平飞，三岛和港口方向均有足够净空', () => {
    const from = summits.main
    for (const to of [summits.spring, summits.autumn, summits.reef, spawn]) {
      const range = distance(from, to)
      const dx = (to.x - from.x) / range, dz = (to.z - from.z) / range
      const edge = Math.min(11 / Math.abs(dx), 9 / Math.abs(dz))
      let nearest = Infinity
      for (let d = edge; d < range; d += .5) {
        const altitude = from.y + 1.9 - (d - edge) * 2.25 / 13
        nearest = Math.min(nearest, altitude - walkingSurface(from.x + d * dx, from.z + d * dz))
      }
      expect(nearest).toBeGreaterThan(0)
    }
  })
  it('白石拱门单独碰撞两墩，双向进出不触底', () => {
    const [a, b] = seaArchPillars
    expect(distance(a, b) - a.radius - b.radius).toBeGreaterThanOrEqual(8.6)
    for (const p of seaArchPillars) {
      expect(obstructed(p.x, 0, p.z)).toBe(true)
      expect(navigable(p.x, p.z)).toBe(false)
    }
    for (let z = seaArch.z - 16; z <= seaArch.z + 16; z += .5) {
      expect(terrainHeight(seaArch.x, z)).toBeLessThanOrEqual(-2.5)
      expect(obstructed(seaArch.x, 0, z)).toBe(false)
      for (const yaw of [0, Math.PI]) expect(navigable(seaArch.x, z, yaw)).toBe(true)
    }
  })
  it('灯台礁没有码头和滑翔许可墙，陡峭礁岸上方可直接进入平台', () => {
    const { x, z } = islands.reef
    expect(docks).toHaveLength(3)
    for (let i = 5; i < 34; i++) expect(obstructed(x + i, 36, z)).toBe(false)
    expect(terrainHeight(x + 8, z)).toBe(35)
    expect(shore('reef', x + 30, z)).toBeLessThan(0)
    expect(validateGrounding(x + 24, z, 1, .5).ok).toBe(false)
    expect(reserved({ x: x + 24, z }, 'reef')).toBe(true)
    expect(validateGrounding(500, 500, 1, .5).ok).toBe(false)
  })
})

describe('溪谷和接地', () => {
  it('三级跌水流入引水渠，轮缘浸水且全宽不刮渠床', () => {
    expect(waterfallTiers).toHaveLength(3)
    for (const [i, { lip, foot, pool }] of waterfallTiers.entries()) {
      expect((lip.y - foot.y) / distance(lip, foot)).toBeGreaterThan(3)
      expect(terrainHeight(lip.x, lip.z) - terrainHeight(foot.x, foot.z)).toBeGreaterThan(10)
      expect(foot.y).toBe(pool.y)
      expect(pool.y).toBe((waterfallTiers[i + 1]?.lip ?? aqueductPath[0]).y)
      expect(terrainHeight(pool.x, pool.z)).toBeLessThan(pool.y)
    }
    for (const [i, p] of aqueductPath.entries()) {
      if (i) expect(p.y).toBeLessThanOrEqual(aqueductPath[i - 1].y)
      expect(terrainHeight(p.x, p.z)).toBeLessThan(p.y)
    }
    const { x, z, y, radius } = waterwheel
    const water = aqueductPath.find(p => distance(p, waterwheel) < .001)!
    expect(water.y - (y - radius)).toBeCloseTo(.2)
    expect(y).toBeGreaterThan(water.y)
    for (const dz of [-.59, 0, .59]) for (let dx = -3; dx <= 3; dx += .25) {
      expect(terrainHeight(x + dx, z + dz)).toBeLessThan(y - Math.sqrt(radius ** 2 - dx ** 2))
    }
    for (const b of bridges) {
      expect(ground(b.x, b.z)).toBeGreaterThan(terrainHeight(b.x, b.z) + 1)
      for (const side of [-1, 1]) expect(terrainHeight(b.x + side * b.span / 2, b.z)).toBeCloseTo(b.y, 1)
    }
  })
  it('对每个建筑、路牌、长椅、石灯笼、风铃和画架按真实占地检查九点高差', () => {
    const failures: string[] = []
    function check(sites: Position[], radius: number, limit: number) {
      for (const p of sites) {
        const sample = validateGrounding(p.x, p.z, radius, limit)
        if (!sample.ok || Math.abs(sample.baseY - p.y) > .01) failures.push(JSON.stringify({ p, ...sample }))
        expect(sample.drop).toBeCloseTo(sample.maxY - sample.minY)
      }
    }
    check(Object.values(buildings), 2, .35)
    // A circular check alone can miss the two front corners beside the flume.
    for (const site of blockers) {
      for (const side of [-1, 1]) for (const along of [-1, 0, 1]) {
        const x = site.x + along * site.width / 2, z = site.z + side * site.depth / 2
        expect(terrainHeight(x, z), JSON.stringify({ x, z, site })).toBeCloseTo(site.y, 1)
      }
    }
    check([lookout, ...Object.values(summits)], 1.5, .35)
    check([...signs, ...waystones, ...lanterns, ...easels, ...windSites, ...Object.values(trialSigns)], .55, .22)
    check(benches, 1.05, .25)
    check([breakwater, songbo, spawn, flightHill, sunflowerMeadow, ...sunbeams], .55, .22)
    expect(failures).toEqual([])
  })
})
