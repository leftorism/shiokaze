import { afterEach, describe, expect, it } from 'vitest'
import { BoxGeometry, CylinderGeometry, Group, InstancedMesh, Matrix4, Mesh, PerspectiveCamera, Scene, Vector3 } from 'three'
import { buildProps, registerRockInstance } from '../src/world/propBuilders'
import { model } from '../src/render/models'
import { placeGLBInstancedFlora, placeGLBWildlifeAndHarbor } from '../src/world/glbSceneUpgrade'
import { placeExpansion } from '../src/world/expansionScene'
import { daylight } from '../src/world/daylightMoods'
import { islandSessions } from '../src/game/activities'
import { Expedition } from '../src/game/expedition'
import { inspectViewfinder } from '../src/game/photoRecognition'
import { BACKCOUNTRY_NOTES, PHOTO_COMMISSIONS } from '../src/game/v26Contracts'
import { skyline, vegetation } from '../src/world/landscape'
import { PlayerPhysics, STEP, idle } from '../src/player/playerPhysics'
import { LOTUS_BOUNCE_SITES, SOUND_POSTCARDS } from '../src/game/v25Contracts'
import { computeRiverSections, sampleEcology } from '../src/world/ecologyField'
import {
  bambooCreek, channel, cliffLedges, creekWaterAt, estuaryTiers, hikerCamps, mapleCreek, mapleSpring, millFeeder, onsenSource,
  springSource, stairsSegments, toriiAvenue, waysideSpouts, westEstuary,
  CLOUD_LINE, DECK, FOG_LINE, LIMIT, aqueductPath, benches, blockers, breakwater, bridges, buildings, distance, docks, easels,
  flightHill, ground, inWarmth, islandAt, islandIds, islands, lanterns, lookout, navigable, obstructed,
  region, reserved, road, roadCellKey, roads, seaArch, seaArchPillars, shore, signs, songbo, spawn, steps,
  summits, sunbeams, sunflowerMeadow, terrainHeight, terrainNormalY, terrainSlope, trailPoint, trialSigns,
  inlandPools, residentSites, teaSeat, validateGrounding, walkingSurface, waterfallTiers, waterSurfaceAt, waterwheel, waystones, windSites,
  anchor, braveMomo, camp, campLogs, fisheryRack, harbors, registerTrunks, safeFooting,
  seaGate, slideAlongObstacle, stoneSurface, winds, reefStairs, fishingBerths, syncMooredSkiff,
  islandStops, pavilionPosts, windmill, fishingPlatform,
  gullPerch, lotusPads, meadowClimbAnchor, summitJizo, watchHut, worldFruitSites,
  type Point, type Position,
} from '../src/world/archipelagoV2'

function length(points: Point[]) {
  return points.slice(1).reduce((sum, p, i) => sum + distance(p, points[i]), 0)
}

// Several terrain tests also assemble the creek and cave instance batches.
afterEach(() => registerTrunks([]))

describe('山海实景与取景器', () => {
  it('拱顶读档有厘米余量，两条溪流水位与真实三维水带三角网一致且不扩到干岸', () => {
    for (const y of [13.13, 13.2, 13.21]) expect(walkingSurface(seaArch.x, seaArch.z, y)).toBe(13.21)
    expect(walkingSurface(seaArch.x, seaArch.z, 13.12)).toBeLessThan(1)
    for (const [course, count] of [[bambooCreek, 81], [mapleCreek, 100]] as const) {
      for (let i = 0; i < count; i++) {
        const s = (course.length - 1) * i / (count - 1), k = Math.min(Math.floor(s), course.length - 2)
        const a = course[k], b = course[k + 1], t = s - k
        const x = a.x + t * (b.x - a.x), z = a.z + t * (b.z - a.z)
        const verticalFall = waterfallTiers.some(tier => tier.lip === a && tier.foot === b) && t > 0 && t < 1
        if (verticalFall) {
          if (terrainHeight(x, z) > b.y + .4) expect(creekWaterAt(x, z)).toBeUndefined()
        } else {
          expect(creekWaterAt(x, z)).toBeCloseTo(a.y + t * (b.y - a.y), 2)
        }
      }
    }
    for (let ix = 2640; ix <= 2660; ix += 2) for (let iz = 1676; iz <= 1696; iz += 2) {
      const x = ix / 10, z = iz / 10, floor = walkingSurface(x, z)
      if (obstructed(x, floor, z)) continue
      const water = creekWaterAt(x, z)!
      expect(water - floor).toBeGreaterThanOrEqual(.48)
    }
    // Wide natural bank depths & stream-over-pool/sea confluences enter swim; narrowed 0.6m mill flume dry bank stays dry
    for (const [x, z] of [
      [266.4, 169], [-108.5, -108], [266.4356, 164.696],
      [-108.5616667, -101.7], [-108.5133333, -101.6], [-111.1483333, -101.7],
      [-108.56, -101.6875], [264.0389517, 96.5527903],
    ] as const) {
      const floor = walkingSurface(x, z), p = new PlayerPhysics({ x, y: floor, z })
      expect(p.mode).toBe('swim')
      expect(p.waterY).toBeCloseTo(creekWaterAt(x, z)!, 5)
      expect(p.waterY - floor).toBeGreaterThanOrEqual(.48)
    }
    for (let ix = -1120; ix <= -1080; ix += 2) for (let iz = -1020; iz <= -980; iz += 2) {
      const x = ix / 10, z = iz / 10, floor = walkingSurface(x, z)
      if (obstructed(x, floor, z)) continue
      const topWater = Math.max(waterSurfaceAt(x, z) ?? -Infinity, creekWaterAt(x, z) ?? -Infinity)
      if (topWater - floor >= .48) expect(new PlayerPhysics({ x, y: floor, z }).mode).toBe('swim')
    }
    expect(creekWaterAt(-108.75, -111.515697)).toBeUndefined()
    expect(creekWaterAt(-108.75, -111)).toBeCloseTo(67.55, 2)
    expect(creekWaterAt(spawn.x, spawn.z)).toBeUndefined()
  })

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

  it('真实鱼影从栈桥和沙滩都能完成波波的委托，离场和隐藏后不再命中', () => {
    const scene = new Scene(), { update, liveSightings } = placeExpansion(scene)
    const target = PHOTO_COMMISSIONS.find(c => c.id === 'comm-fish-school')!.target
    const camera = new PerspectiveCamera(55, 1.6, .05, 300)
    const fish = scene.getObjectByName('PreCastFishSilhouettes') as InstancedMesh
    const shoot = () => inspectViewfinder({ camera, liveSightings, mood: 'day', island: '本岛', area: '汐见港' })
    expect(terrainHeight(target.x, target.z)).toBeLessThan(target.y)
    const matrix = new Matrix4(), point = new Vector3()
    for (const [x, z] of [[18, 55], [1, 66]]) {
      camera.position.set(x, 3, z)
      camera.lookAt(target.x, target.y, target.z)
      for (let i = 0; i < 24; i++) {
        update(i * .75, { x, z })
        const lead = liveSightings.find(s => s.visible && s.id === 'koi' && distance(s, target) < 4)!
        let rendered = false
        for (let j = 0; j < fish.count; j++) {
          fish.getMatrixAt(j, matrix)
          if (point.setFromMatrixPosition(matrix).distanceTo(lead) < .0001) rendered = true
        }
        expect(rendered).toBe(true)
        const photo = shoot()
        expect(photo.matchedWildlife).toContain('koi')
        expect(photo.matchedCommissions).toContain('comm-fish-school')
      }
    }
    fish.visible = false
    expect(shoot().matchedCommissions).not.toContain('comm-fish-school')
    update(19, buildings.shrine)
    expect(shoot().matchedWildlife).not.toContain('koi')
  })

  it('夜栖、祖先显隐、钻沙和萤光阈值与快门读取同一帧', () => {
    const scene = new Scene(), birds = placeGLBWildlifeAndHarbor(scene, model)
    const { update, liveSightings } = placeExpansion(scene)
    const visible = (id: string) => liveSightings.filter(s => s.id === id && s.visible)
    const beach = anchor(16, 58), roost = scene.getObjectByName('GullRoosts')!
    try {
      daylight.reset('day')
      update(1, beach)
      expect(visible('firefly')).toHaveLength(0)
      expect(visible('crab').filter(s => distance(s, beach) < 3)).toHaveLength(3)
      update(2, beach, { ...beach, mode: 'walk', vx: 7, vz: 0 })
      expect(visible('crab').filter(s => distance(s, beach) < 3)).toHaveLength(0)
      daylight.reset('night')
      birds(3, beach, 0)
      update(3, seaArch)
      expect(visible('firefly').some(s => distance(s, seaArch) < 1)).toBe(true)
      expect(visible('firefly').some(s => distance(s, islandStops.bath) < 12)).toBe(true)
      const airborne = scene.children.filter(o => o.name === 'Seagull' && !o.visible)
      expect(airborne).toHaveLength(16)
      expect(roost.visible).toBe(true)
      expect(roost.children).toHaveLength(5)
      for (const gull of roost.children) {
        expect(Math.abs(gull.getObjectByName('SeagullWingL')!.rotation.y)).toBeGreaterThan(1)
        expect(visible('gull').some(s => distance(s, gull.position) < .01)).toBe(true)
      }
      const count = visible('gull').length
      roost.visible = false
      expect(visible('gull')).toHaveLength(count - 5)
      scene.visible = false
      expect(liveSightings.every(s => !s.visible)).toBe(true)
      scene.visible = true
      daylight.reset('day')
      expect(visible('firefly')).toHaveLength(0)
    } finally { daylight.reset() }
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

  it('十根海蚀岩柱的岩脚入海、柱身向心，五级瀑岸各自有石和泡沫', () => {
    const scene = new Scene()
    buildProps(new Group(), scene)
    vegetation(scene)
    const banks = scene.getObjectsByProperty('name', 'CascadeBanks')
    expect(banks).toHaveLength(5)
    const matrix = new Matrix4(), base = new Vector3(), up = new Vector3()
    scene.updateMatrixWorld(true)
    function embedded(mesh: InstancedMesh, transform: Matrix4) {
      const p = mesh.geometry.getAttribute('position'), vertex = new Vector3()
      for (let i = 0; i < p.count; i++) {
        vertex.fromBufferAttribute(p, i).applyMatrix4(transform)
        if (vertex.y <= terrainHeight(vertex.x, vertex.z)) return true
      }
      return false
    }
    for (const [index, bank] of banks.entries()) {
      const { foot } = [...waterfallTiers, ...estuaryTiers][index]
      const stones = bank.children.filter((o): o is InstancedMesh => o instanceof InstancedMesh && o.geometry.type === 'BufferGeometry')
      expect(stones).toHaveLength(2)
      let foam = 0
      for (const o of bank.children) {
        if (!(o instanceof InstancedMesh) || o.geometry.type !== 'SphereGeometry') continue
        for (let i = 0; i < o.count; i++) {
          o.getMatrixAt(i, matrix)
          base.setFromMatrixPosition(matrix.premultiply(o.matrixWorld))
          if (distance(foot, base) < 2.6 && Math.abs(base.y - foot.y) < .05) foam++
        }
      }
      expect(foam).toBeGreaterThanOrEqual(14)
      for (const mesh of stones) for (let i = 0; i < mesh.count; i++) {
        mesh.getMatrixAt(i, matrix)
        expect(embedded(mesh, matrix.premultiply(mesh.matrixWorld))).toBe(true)
      }
    }
    let count = 0
    for (const mesh of scene.getObjectsByProperty('name', 'LayeredCliffRock')) {
      if (!(mesh instanceof InstancedMesh)) continue
      for (let i = 0; i < mesh.count; i++) {
        mesh.getMatrixAt(i, matrix)
        if (matrix.getMaxScaleOnAxis() < 8) continue
        count++
        base.setFromMatrixPosition(matrix)
        up.setFromMatrixColumn(matrix, 1).normalize()
        expect(base.y).toBeLessThanOrEqual(.5)
        expect(embedded(mesh, matrix)).toBe(true)
        expect(Math.acos(up.y)).toBeGreaterThanOrEqual(.219)
        expect(Math.acos(up.y)).toBeLessThanOrEqual(.341)
        expect(up.x * (base.x - islands.reef.x) + up.z * (base.z - islands.reef.z)).toBeLessThan(0)
      }
    }
    expect(count).toBe(10)
    for (const p of reefStairs) expect(obstructed(p.x, p.y, p.z)).toBe(false)
    placeExpansion(scene)
    scene.updateMatrixWorld(true)
    for (const face of scene.getObjectsByProperty('name', 'CliffStrata')) {
      for (const mesh of face.children) {
        if (!(mesh instanceof InstancedMesh)) continue
        expect(mesh.geometry.type).not.toBe('CylinderGeometry')
        for (let i = 0; i < mesh.count; i++) {
          mesh.getMatrixAt(i, matrix)
          if (matrix.getMaxScaleOnAxis() < .5) continue // fronds
          expect(embedded(mesh, matrix.premultiply(mesh.matrixWorld)), face.userData.ledge).toBe(true)
        }
      }
    }
  })
})

describe('真实岸线与浅滩', () => {
  it('沿五岛实测海拔零点，海床、海岸和生态有符号距离一致', () => {
    for (const id of islandIds) {
      const site = islands[id]
      let shoreError = 0, coastError = 0
      for (let i = 0; i < 3600; i++) {
        const angle = i * Math.PI / 1800, dx = Math.cos(angle), dz = Math.sin(angle)
        let lo = site.radius * .65, hi = site.radius * 1.1
        for (let j = 0; j < 22; j++) {
          const r = (lo + hi) / 2
          if (terrainHeight(site.x + dx * r, site.z + dz * r) > 0) lo = r
          else hi = r
        }
        const x = site.x + dx * lo, z = site.z + dz * lo
        shoreError = Math.max(shoreError, Math.abs(shore(id, x, z)))
        coastError = Math.max(coastError, Math.abs(sampleEcology(x, z).coastDistance))
      }
      expect(shoreError, id).toBeLessThan(.001)
      expect(coastError, id).toBeLessThan(.05)
    }
    // The harbour faces south. The nearest point on its arc is on this axis.
    for (const d of [-12, -6, -2, -.5, 0, .5, 2, 6, 12]) {
      expect(Math.abs(sampleEcology(0, 60 - d).coastDistance - d)).toBeLessThan(.05)
    }
    expect(terrainHeight(0, 60.5)).toBeCloseTo(-terrainHeight(0, 59.5), 4)
    expect(terrainHeight(0, 64.5)).toBeCloseTo(-1.8, 1)
  })

  it('五种水带内沿按索引逐边九点检查，含瀑唇、潭口、高槽和出海口', () => {
    const { falls } = buildProps(new Group(), new Scene())
    let total = 0, raised = 0, vertices = 0, maximum = -Infinity
    let shelfVertices = 0, deep = 0
    const a = new Vector3(), b = new Vector3(), p = new Vector3()
    for (const name of ['BambooCreek', 'Runout', 'Aqueduct', 'WestEstuary', 'MapleCreek']) {
      let edges = 0, nominal = 0, submerged = 0
      for (const mesh of falls.getObjectsByProperty('name', name)) {
        if (!(mesh instanceof Mesh)) continue
        expect(mesh.userData.noReflect).toBe(true)
        const { position, flow, uv } = mesh.geometry.attributes
        const index = mesh.geometry.index!
        // UV measures nominal current width. Only flow.z follows the real
        // edge through a broad shelf, including its separate outer skirt.
        const rim = (i: number) => Math.abs(Math.abs(flow.getZ(i)) - .94) < .0001
        for (let i = 0; i < position.count; i++) {
          // Keep the separate nominal-width check inside the shelf. Here a
          // pool or the sea can cover a deep bed before the actual rim.
          if (Math.abs(Math.abs(uv.getX(i)) - .94) <= .0001) {
            nominal++
            p.fromBufferAttribute(position, i)
            if (p.y - terrainHeight(p.x, p.z) > .5) {
              submerged++
              expect(waterSurfaceAt(p.x, p.z) ?? -Infinity, name).toBeGreaterThanOrEqual(p.y - .5)
            }
          }
          if (!rim(i)) continue
          vertices++
          p.fromBufferAttribute(position, i)
          maximum = Math.max(maximum, p.y - terrainHeight(p.x, p.z))
        }
        const visited = new Set<number>()
        for (let i = 0; i < index.count; i++) {
          const u = index.getX(i), v = index.getX(i % 3 === 2 ? i - 2 : i + 1)
          if (!rim(u) || !rim(v) || flow.getZ(u) * flow.getZ(v) <= 0) continue
          const key = Math.min(u, v) * position.count + Math.max(u, v)
          if (visited.has(key)) continue
          visited.add(key)
          a.fromBufferAttribute(position, u)
          b.fromBufferAttribute(position, v)
          let peak = -Infinity
          for (let j = 0; j <= 8; j++) {
            p.lerpVectors(a, b, j / 8)
            peak = Math.max(peak, p.y - terrainHeight(p.x, p.z))
          }
          maximum = Math.max(maximum, peak)
          if (peak > .5) raised++
          edges++
        }
        const breaks = name === 'WestEstuary' ? estuaryTiers.length : 0
        expect(visited.size, name).toBe(2 * (position.count / 19 - 1 - breaks))
      }
      expect(edges, name).toBeGreaterThan(0)
      expect(submerged / nominal, name).toBeLessThan(.2)
      shelfVertices += nominal
      deep += submerged
      total += edges
    }
    expect(shelfVertices).toBeGreaterThanOrEqual(450)
    expect(deep / shelfVertices).toBeLessThan(.1)
    expect(total).toBeGreaterThanOrEqual(450)
    console.info('实模水带内沿', { vertices, edges: total, samples: total * 9, raised, maximum })
    expect(raised).toBe(0)
    expect(maximum).toBeLessThan(.45)
  })

  it('五级水帘的上下接缝各 17 对顶点完全重合', () => {
    const { falls } = buildProps(new Group(), new Scene())
    const banks = ['BambooCreek', 'Runout', 'WestEstuary'].flatMap(name => falls.getObjectsByProperty('name', name)) as Mesh[]
    const v = new Vector3(), w = new Vector3()
    let pairs = 0, maximum = 0
    for (const [i, tier] of [...waterfallTiers, ...estuaryTiers].entries()) {
      const curtain = falls.getObjectByName('WaterfallTier' + (i + 1)) as Mesh
      const p = curtain.geometry.attributes.position
      expect(curtain.userData.noReflect).toBe(true)
      for (const [joint, start] of [[tier.lip, 0], [tier.foot, p.count - 17]] as const) {
        for (const bank of banks) {
          const q = bank.geometry.attributes.position
          for (let row = 0; row < q.count / 19; row++) {
            if (distance(v.fromBufferAttribute(q, row * 17 + 8), joint) > .0001) continue
            for (let j = 0; j < 17; j++) {
              v.fromBufferAttribute(q, row * 17 + j)
              w.fromBufferAttribute(p, start + j)
              maximum = Math.max(maximum, v.distanceTo(w))
              pairs++
            }
          }
        }
      }
    }
    expect(pairs).toBe(170)
    expect(maximum).toBe(0)
  })

  it('沿两岸每 25 厘米检查中心净空、断面宽限和河岸交点', () => {
    let banks = 0, hits = 0, worst = 0, clearance = Infinity
    const headwaters = bambooCreek.slice(0, bambooCreek.indexOf(aqueductPath[0]) + 1)
    const routes = [[headwaters, 2.16], [westEstuary, 2.16], [aqueductPath, 2.12], [mapleCreek, 2.14]] as const
    for (const [path, nominal] of routes) for (let i = 1; i < path.length; i++) {
      const a = path[i - 1], b = path[i], n = Math.ceil(distance(a, b) * 4)
      const rows = Array.from({ length: n + 1 }, (_, j) => ({
        x: a.x + (b.x - a.x) * j / n, z: a.z + (b.z - a.z) * j / n, y: a.y + (b.y - a.y) * j / n,
      }))
      const lined = path === aqueductPath && b.x < -94 && b.z < -111
      const runout = waterfallTiers.some(tier => tier.foot === a && tier.pool === b)
      const width = lined ? .6 : runout ? 2.1 : nominal
      for (const s of computeRiverSections(rows, width)) {
        const p = s.center, bed = terrainHeight(p.x, p.z)
        clearance = Math.min(clearance, p.y - bed)
        // The curtain, mill flume, pools and ocean have no two natural banks.
        const natural = !lined && bed > 0 && a.y - b.y < distance(a, b) * 2 &&
          inlandPools.every(pool => ((p.x - pool.x) / pool.rx) ** 2 + ((p.z - pool.z) / pool.rz) ** 2 > 1)
        for (const [point, span, hit] of [[s.left, s.leftWidth, s.leftHit], [s.right, s.rightWidth, s.rightHit]] as const) {
          if (span < width * .72 || span > width * 1.45 || Math.abs(distance(point, p) - span) > 1e-6)
            throw Error('断面宽度越界 ' + JSON.stringify(s))
          if (hit) worst = Math.max(worst, Math.abs(terrainHeight(point.x, point.z) - p.y))
          if (natural) {
            banks++
            if (hit) hits++
          }
        }
      }
    }
    console.info('河道断面', { banks, hits, worst, clearance })
    expect(clearance).toBeGreaterThanOrEqual(.18)
    expect(banks).toBeGreaterThan(1500)
    expect(hits / banks, `${hits}/${banks}`).toBeGreaterThan(.9)
    expect(worst).toBeLessThan(.001)
  })

  it('西溪、枫溪直段的深槽和浅滩在名义水带边缘平缓出水', () => {
    for (const [x, z, level, dx, dz] of [[-165, -99, 29 - 7 * 4 / 6, 0, 1], [265, 159, 32.75, 1, 0]]) {
      for (const sign of [-1, 1]) {
        const profile = (d: number) => terrainHeight(x + sign * dx * d, z + sign * dz * d) - level
        expect(profile(0)).toBeCloseTo(-.95, 2)
        expect(profile(1)).toBeCloseTo(-.95, 2)
        expect(profile(1.6)).toBeGreaterThan(profile(1))
        expect(profile(2.16)).toBeGreaterThanOrEqual(.06)
        expect(profile(2.16)).toBeLessThanOrEqual(.22)
      }
    }
  })

  it('试飞跑道平整，花田南北两侧均有缓坡起伏', () => {
    const { x, z, halfDepth } = sunflowerMeadow
    for (const side of [-1, 1]) {
      const edge: number[] = []
      for (let dx = -20; dx <= 20; dx++) {
        expect(terrainHeight(x + dx, z + side * 4)).toBeCloseTo(3.8, 3)
        // The north wall now occupies the centre of this verge.
        if (side > 0 || x + dx >= 82) edge.push(terrainHeight(x + dx, z + side * halfDepth))
      }
      const relief = Math.max(...edge) - Math.min(...edge)
      expect(relief).toBeGreaterThan(.1)
      expect(relief).toBeLessThan(.55)
    }
  })
})

describe('六类微生态与地表调色', () => {
  it('邮局与港口广场的低平沙壤不触发冷色草影', () => {
    let checked = 0
    for (let x = -20; x <= 25; x++) for (let z = 29; z <= 50; z++) {
      const s = sampleEcology(x, z)
      if (s.elevation < 1 || s.elevation >= 2.5 || s.coastDistance < 13 || s.coastDistance > 30 || s.slope > .06) continue
      const [r, g, b] = s.groundPigment
      expect(g - r).toBeLessThanOrEqual(.03)
      expect(g).toBeGreaterThan(b)
      checked++
    }
    expect(checked).toBeGreaterThan(100)
  })

  it('锦鲤池湿岸与高槽交汇时保留上方水位', () => {
    for (const [x, z] of [[-107.12, -103.65], [-112.38, -103.05]]) {
      const water = sampleEcology(x, z).waterLevel
      expect(water).toBeCloseTo(channel(x, z, aqueductPath).level, 6)
      expect(water).toBeGreaterThan(67.32)
    }
    const [a, b] = millFeeder.slice(1)
    expect(sampleEcology((a.x + b.x) / 2, (a.z + b.z) / 2).waterLevel).toBeCloseTo((a.y + b.y) / 2, 6)
    const levels = Array.from({ length: 41 }, (_, i) => sampleEcology(-107 + i * .025, -103.65).waterLevel)
    expect(levels[0]).toBeCloseTo(67.348, 3)
    expect(levels.at(-1)).toBeCloseTo(67.1, 6)
    for (let i = 1; i < levels.length; i++) expect(Math.abs(levels[i] - levels[i - 1])).toBeLessThan(.025)
  })

  it('入道云封闭平滑，保留海面倒影并控制在八批内', () => {
    const sky = new Group()
    skyline(sky)
    expect(sky.children.length).toBeGreaterThan(0)
    expect(sky.children.length).toBeLessThanOrEqual(8)
    let invalid = 0, open = 0, southeast = 0
    for (const cloud of sky.children as Mesh[]) {
      expect(cloud.userData.noReflect).not.toBe(true)
      const { position, normal } = cloud.geometry.attributes, index = cloud.geometry.index!
      const edges = new Map<number, number>()
      for (let i = 0; i < position.count; i++) {
        const yaw = Math.atan2(position.getX(i), buildings.post.z - position.getZ(i))
        if (yaw >= 2.15 && yaw <= 2.4 && position.getY(i) > 140) southeast++
        if (!Number.isFinite(normal.getY(i))) invalid++
      }
      for (let i = 0; i < index.count; i++) {
        const a = index.getX(i), b = index.getX(i % 3 === 2 ? i - 2 : i + 1)
        if (a < 0 || a >= position.count || a === b) invalid++
        const key = Math.min(a, b) * position.count + Math.max(a, b)
        edges.set(key, (edges.get(key) ?? 0) + 1)
      }
      for (const n of edges.values()) if (n !== 2) open++
    }
    expect(invalid).toBe(0)
    expect(open).toBe(0)
    expect(southeast).toBeGreaterThan(0)
  })

  it('潮滩、试飞坡、花崖、溪岸、雾岭及春秋两岛共享确定的法线、色彩和生态权重', () => {
    const sites = [
      [spawn, 'coastal_dune'], [sunflowerMeadow, 'sunlit_foothill'], [cliffLedges[1], 'sunlit_foothill'],
      [{ x: -112.7, z: -106 }, 'riparian_moss'], [{ x: 51, z: -149 }, 'alpine_ridge'],
      [summits.spring, 'spring_sakura'], [summits.autumn, 'autumn_maple'],
    ] as const
    const samples = sites.map(([{ x, z }, expected]) => {
      const s = sampleEcology(x, z)
      expect(s.biome).toBe(expected)
      expect(s.weights[expected]).toBeGreaterThan(.5)
      expect(s.elevation).toBe(terrainHeight(x, z))
      expect(s.island).toBe(islandAt(x, z))
      expect(s.coastDistance).toBeGreaterThan(0)
      expect(s.slope).toBeCloseTo(1 - terrainNormalY(x, z), 10)
      expect(Math.hypot(s.normal.x, s.normal.y, s.normal.z)).toBeCloseTo(1, 10)
      expect(Object.values(s.weights).reduce((a, b) => a + b)).toBeCloseTo(1, 10)
      for (const value of [s.sunlight, s.moisture, s.windExposure, s.hydrangeaSlope,
        ...s.groundPigment, ...Object.values(s.weights)]) {
        expect(value).toBeGreaterThanOrEqual(0)
        expect(value).toBeLessThanOrEqual(1)
      }
      expect(sampleEcology(x, z)).toEqual(s)
      return s
    })
    const [beach, field, cliff, bank, ridge, spring, autumn] = samples
    expect(new Set(samples.map(s => s.groundPigment.join())).size).toBe(sites.length)
    expect(new Set(samples.map(s => s.foliageTint.join())).size).toBe(sites.length)
    expect(beach.groundPigment[0]).toBeGreaterThan(beach.groundPigment[1])
    expect(field.groundPigment[1]).toBeGreaterThan(field.groundPigment[0])
    expect(bank.groundPigment[2]).toBeGreaterThan(bank.groundPigment[0])
    expect(bank.moisture).toBeGreaterThan(field.moisture)
    expect(cliff.hydrangeaSlope).toBeGreaterThan(.5)
    expect(sampleEcology(easels[1].x, easels[1].z).hydrangeaSlope).toBeGreaterThan(.5)
    expect(field.hydrangeaSlope).toBe(0)
    expect(ridge.elevation).toBeGreaterThan(150)
    expect(ridge.windExposure).toBeGreaterThan(.75)
    expect(sampleEcology(islands.reef.x, islands.reef.z).windExposure).toBeGreaterThan(.75)
    expect(spring.groundPigment[1]).toBeGreaterThan(autumn.groundPigment[1])
    expect(autumn.groundPigment[0]).toBeGreaterThan(autumn.groundPigment[1])
    expect(sampleEcology(0, 59.7).groundPigment[0]).toBeLessThan(beach.groundPigment[0])
  })

  it('紫阳花崖权重覆盖主路、站点与建筑预留区之外可接地的花坡', () => {
    let available = 0
    for (let x = 52; x <= 165; x += 2) for (let z = -165; z <= -45; z += 2) {
      const site = sampleEcology(x, z)
      if (site.hydrangeaSlope <= .5) continue
      expect(site.island).toBe('main')
      expect(site.elevation).toBeGreaterThan(36)
      expect(site.elevation).toBeLessThan(68)
      if (!reserved({ x, z }, 'main') && validateGrounding(x, z, .55, .35).ok) available++
    }
    expect(available).toBeGreaterThan(20)
  })

  it('溪流取投影水位，八处椭圆潭取潭面，汐见邮便舍前和海上无溪岸染色', () => {
    for (const pool of inlandPools) {
      const p = sampleEcology(pool.x + pool.rx * .7, pool.z)
      expect(p.creekDistance).toBe(0)
      expect(p.waterLevel).toBe(pool.y)
      expect(sampleEcology(pool.x, pool.z).biome).toBe('riparian_moss')
    }
    for (const [a, b] of [[bambooCreek[0], bambooCreek[1]], [westEstuary[2], westEstuary[3]],
      [aqueductPath[8], aqueductPath[9]], [mapleCreek[35], mapleCreek[36]]]) {
      const s = sampleEcology((a.x + b.x) / 2, (a.z + b.z) / 2)
      expect(s.creekDistance).toBeCloseTo(0, 6)
      expect(s.waterLevel).toBeCloseTo((a.y + b.y) / 2, 6)
    }
    for (const p of [buildings.post, spawn, { x: 8, z: 58 }, { x: 0, z: 155 }, summits.spring]) {
      const s = sampleEcology(p.x, p.z)
      expect(s.creekDistance).toBe(Infinity)
      expect(s.waterLevel).toBe(0)
      expect(s.weights.riparian_moss).toBe(0)
    }
    expect(sampleEcology(0, 155).island).toBeUndefined()
  })
})

describe('四季群岛 · 海岸与道路', () => {
  it('按海岸逐格积分，五岛陆地投影落在设计区间', () => {
    expect([LIMIT, FOG_LINE, CLOUD_LINE]).toEqual([550, 112, 148])
    const area = { main: 0, spring: 0, autumn: 0, reef: 0, east: 0 }
    for (let x = -LIMIT + .5; x < LIMIT; x++) {
      for (let z = -LIMIT + .5; z < LIMIT; z++) {
        const id = islandAt(x, z)
        if (id) area[id]++
      }
    }
    const total = Object.values(area).reduce((a, b) => a + b)
    console.info('陆地 m²', area, total, '道路 m', Object.values(roads).map(p => Math.round(length(p))))
    expect(total).toBeGreaterThanOrEqual(144000)
    expect(total).toBeLessThanOrEqual(169000)
    expect(islandIds).toEqual(['main', 'spring', 'autumn', 'reef', 'east'])
    expect(islandIds.map(id => islands[id].radius)).toEqual([182, 82, 85, 27, 64])
    expect(area.east).toBeGreaterThan(11000)
    expect(area.main).toBeGreaterThan(98000)
    for (const id of ['spring', 'autumn'] as const) expect(area[id]).toBeGreaterThanOrEqual(19000)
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
    console.info('地形网格出水面积 m²', dry, '同密度海岸投影 m²', coast)
    expect(dry).toBeGreaterThanOrEqual(144000)
    expect(dry).toBeLessThanOrEqual(169000)
    expect(Math.abs(dry - coast)).toBeLessThan(500)
  })
  it('覆盖整个世界的正负格号都唯一，旧哈希碰撞对可分辨', () => {
    const keys = new Set<number>()
    for (let x = -69; x <= 68; x++) for (let z = -69; z <= 68; z++) keys.add(roadCellKey(x, z))
    expect(keys.size).toBe(138 ** 2)
    expect(roadCellKey(0, 50)).not.toBe(roadCellKey(1, -50))
  })
  it.each(['main', 'spring', 'autumn', 'east'] as const)('%s 从码头到山顶全程有路，桥头接岸，坡度可步行', id => {
    const route = roads[id]
    expect(length(route)).toBeGreaterThanOrEqual(id === 'main' ? 1260 : 310)
    expect(length(route)).toBeLessThanOrEqual(id === 'main' ? 1480 : 420)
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

describe('外岛与泊船实测', () => {
  it('五条渔船按船首收窄，沿斜船舷能切向滑动，桅杆跟随邮船转向', () => {
    expect(fishingBerths).toHaveLength(5)
    for (const site of fishingBerths) {
      const { x, z, yaw } = site
      const at = (u: number, v: number) => [x + u * Math.cos(yaw) + v * Math.sin(yaw),
        z - u * Math.sin(yaw) + v * Math.cos(yaw)] as const
      expect(walkingSurface(x, z)).toBe(.53)
      expect(obstructed(x, 0, z)).toBe(true)
      expect(obstructed(x, .53, z)).toBe(false)
      const [bx, bz] = at(.66, 1.87)
      expect(obstructed(bx, 0, bz)).toBe(false)
      const [ax, az] = at(1.05, -.2), [tx, tz] = at(.82, .16)
      const slide = slideAlongObstacle(ax, az, tx, tz, 0)!
      expect(slide).toBeDefined()
      expect(obstructed(slide.x, 0, slide.z)).toBe(false)
      expect(distance(slide, { x: ax, z: az })).toBeGreaterThan(.2)
    }
    for (const { drift } of harbors) expect(obstructed(drift.x, drift.y, drift.z)).toBe(true)
    const { x, z } = docks[0].berth
    expect(walkingSurface(x, z)).toBe(.84)
    expect(obstructed(x, 0, z)).toBe(true)
    expect(obstructed(x, .84, z + 1.035)).toBe(true)
    syncMooredSkiff(420, -280, Math.PI / 2, true)
    expect(obstructed(x, 0, z)).toBe(false)
    expect(obstructed(421.035, 4, -280)).toBe(true)
    expect(obstructed(421.035, 6, -280)).toBe(false)
    expect(walkingSurface(420, -280)).toBe(.84)
    expect(safeFooting(420, .84, -280)).toBe(false)
    syncMooredSkiff(420, -280, 0, false)
    expect(walkingSurface(420, -280)).toBeLessThan(0)
    expect(obstructed(421.035, 4, -280)).toBe(false)
    registerTrunks([])
    expect(walkingSurface(x, z)).toBe(.84)
  })
  it('守塔人栈道全程不跳不攀，外栏防坠，坡顶连通灯塔', () => {
    const p = new PlayerPhysics(reefStairs[0])
    for (const [i, target] of reefStairs.entries()) {
      const { x, y, z, nx, nz } = target
      expect(walkingSurface(x, z)).toBeCloseTo(y, 5)
      for (const r of [-1.32, 0, 1.32])
        expect(terrainHeight(x + r * nx, z + r * nz)).toBeLessThanOrEqual(y - .14)
      expect(obstructed(x + 1.24 * nx, y, z + 1.24 * nz)).toBe(true)
      for (let j = 0; j < 24 && distance(p, target) > .17; j++) {
        p.step(STEP, { ...idle(), forward: 1, yaw: Math.atan2(x - p.x, p.z - z) })
        expect(p.mode, '踏步 ' + i).toBe('walk')
      }
      expect(distance(p, target), '踏步 ' + i).toBeLessThan(.18)
    }
    expect(p.y).toBeGreaterThan(34.85)
    const end = reefStairs.at(-1)!
    for (const target of [{ x: end.x - 1.8 * end.nz, z: end.z + 1.8 * end.nx }, buildings.lighthouse]) {
      const stop = target === buildings.lighthouse ? 4 : .18
      for (let j = 0; j < 560 && distance(p, target) > stop; j++) {
        p.step(STEP, { ...idle(), forward: 1, yaw: Math.atan2(target.x - p.x, p.z - target.z) })
        expect(p.mode).toBe('walk')
      }
      expect(distance(p, target)).toBeLessThanOrEqual(stop)
    }
    expect(p.y).toBeCloseTo(35)
    expect(p.fluff).toBe(p.capacity)
  })
  it('亭脚、灯塔值班台、风车与钓台接地并留有人行通道', () => {
    for (const { rack, drift } of harbors) {
      expect(validateGrounding(rack.x, rack.z, 1.57, .22).ok).toBe(true)
      expect(validateGrounding(drift.x, drift.z, .95, .22).ok).toBe(true)
    }
    for (const { site, half, depth } of pavilionPosts) {
      expect(obstructed(site.x, site.y, site.z)).toBe(false)
      const under = new PlayerPhysics(site)
      const above = new PlayerPhysics({ ...site, y: site.y + 7 })
      for (let frame = 0; frame < 120; frame++) {
        under.step(STEP, idle())
        above.step(STEP, idle())
      }
      expect(under.y).toBeCloseTo(site.y)
      expect(above.y).toBeCloseTo(site.y + 4.3)
      expect(under.settled && above.settled).toBe(true)
      for (const s of [-1, 1]) for (const t of [-1, 1]) {
        const x = site.x + s * half, z = site.z + t * depth
        expect(terrainHeight(x, z)).toBeCloseTo(site.y, 2)
        expect(obstructed(x, site.y, z)).toBe(true)
      }
    }
    expect(obstructed(windmill.x, 54, windmill.z)).toBe(true)
    expect(walkingSurface(windmill.x, windmill.z)).toBeCloseTo(63.4)
    for (const p of [islandStops.scope, islandStops.potato, islandStops.ema, islandStops.organ])
      expect(obstructed(p.x, p.y, p.z)).toBe(true)
    for (let x = 339; x <= 357; x += .25) {
      expect(walkingSurface(x, fishingPlatform.z)).toBe(fishingPlatform.y)
      expect(obstructed(x, fishingPlatform.y, fishingPlatform.z)).toBe(false)
      expect(terrainHeight(x, fishingPlatform.z)).toBeLessThanOrEqual(fishingPlatform.y + .001)
    }
  })
})

describe('汐见港开局与跨海旅行', () => {
  it('松伯迎面站在前庭，船远离出生点，各码头泊位可驶出', () => {
    expect(distance(spawn, songbo)).toBeCloseTo(4.8, 6)
    expect(spawn.y).toBe(DECK)
    expect(spawn.z).toBe(docks[0].start)
    expect(spawn.yaw).toBeGreaterThan(0)
    expect(Math.atan2(songbo.x - spawn.x, spawn.z - songbo.z)).toBeCloseTo(spawn.yaw)
    expect(docks[0].berth).toEqual({ x: 4.15, z: 72 })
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
    expect(docks.map(d => d.id)).toEqual(['main', 'spring', 'autumn', 'east'])
    for (let i = 5; i < 34; i++) expect(obstructed(x + i, 36, z)).toBe(false)
    expect(terrainHeight(x + 8, z)).toBe(35)
    expect(shore('reef', x + 30, z)).toBeLessThan(0)
    expect(validateGrounding(x + 24, z, 1, .5).ok).toBe(false)
    expect(reserved({ x: x + 24, z }, 'reef')).toBe(true)
    expect(validateGrounding(500, 500, 1, .5).ok).toBe(false)
  })
})

describe('草甸北坡、外岛礁岸与探索落脚点', () => {
  it('首飞后用一绒攀过北面花垣，沿台沿走到第一枚灯果再往北上茶路', () => {
    expect(meadowClimbAnchor).toEqual(anchor(68, 9))
    expect(steps[0]).toEqual({ x: 35, z: 16, y: 7.5 })
    expect(steps.at(-1)).toEqual({ x: 35, z: 10, y: 10.1 })
    for (let x = 62; x <= 74; x++) {
      const rise = terrainHeight(x, 10) - terrainHeight(x, 11)
      expect(rise).toBeGreaterThanOrEqual(2.3)
      expect(rise).toBeLessThanOrEqual(2.6)
      expect(terrainNormalY(x, 10.5)).toBeLessThan(.62)
    }
    for (const [x, z] of [[68, 18], [66, 18], [68, 22], [72, 20], [75, 18], [74, 21]]) {
      const p = new PlayerPhysics(anchor(x, z))
      p.capacity = p.fluff = 1
      let held = 0, mantled = false, reserve = 1
      function approach(target: Position, climbing = false) {
        for (let i = 0; i < 960 && distance(p, target) > .13; i++) {
          p.step(STEP, { ...idle(), forward: 1, yaw: Math.atan2(target.x - p.x, p.z - target.z) })
          if (!climbing) expect(p.mode).toBe('walk')
          if (p.mode === 'climb') held += STEP
          mantled ||= p.mantleRemaining > 0
          reserve = Math.min(reserve, p.fluff)
        }
        expect(distance(p, target)).toBeLessThan(.14)
      }
      approach(meadowClimbAnchor, true)
      expect(held).toBeGreaterThan(.45)
      expect(held).toBeLessThan(.72)
      expect(mantled).toBe(true)
      expect(reserve).toBeGreaterThan(.4)
      for (let i = 0; i < 60; i++) p.step(STEP, idle())
      expect(p.settled).toBe(true)
      expect(p.y).toBeGreaterThanOrEqual(9.8)
      expect(p.y).toBeLessThanOrEqual(10.3)
      approach(steps.at(-1)!)
      expect(distance(p, worldFruitSites[0])).toBeLessThan(.14)
      approach(meadowClimbAnchor)
      approach(anchor(68, 0))
      expect(p.y).toBeCloseTo(anchor(68, 0).y, 1)
    }
  })

  it('云顶西南地藏与钟楼平台相连，外缘沿圆弧渐降', () => {
    expect(summitJizo.y).toBe(180)
    expect(validateGrounding(summitJizo.x, summitJizo.z, 1, .12).ok).toBe(true)
    for (let z = -156; z <= -149; z += .25) expect(terrainHeight(6, z)).toBeCloseTo(180)
    expect(terrainHeight(6, -146)).toBeGreaterThan(terrainHeight(2, -146))
    expect(terrainHeight(6, -146)).toBeGreaterThan(terrainHeight(11, -146))
  })

  it('竞渡牌避开松伯、开场视线与栈桥登船通道', () => {
    const sign = trialSigns.regatta, dock = docks[0]
    expect(distance(sign, songbo)).toBeGreaterThan(6)
    expect(Math.abs(sign.z - dock.start)).toBeLessThan(2)
    const side = (sign.x - spawn.x) * Math.cos(spawn.yaw) + (sign.z - spawn.z) * Math.sin(spawn.yaw)
    expect(Math.abs(side)).toBeGreaterThan(2.5)
    for (const p of [songbo, spawn]) expect(obstructed(p.x, p.y, p.z)).toBe(false)
    for (let z = dock.start; z <= dock.berth.z; z += .25)
      for (const x of [-1, 0, 1]) expect(obstructed(x, DECK, z)).toBe(false)
    expect(navigable(dock.berth.x, dock.berth.z, Math.PI)).toBe(true)
  })

  it('灯台两翼外展，南岸有两层浪蚀台，值班亭和漂流瓶滩标高不变', () => {
    const { x, z } = islands.reef
    for (const side of [-1, 1]) expect(shore('reef', x + 28 * side, z)).toBeGreaterThan(0)
    // The mid-height contours must be visibly scalloped in every quadrant,
    // including the uphill side of the boardwalk when seen from autumn.
    for (let face = 0; face < 4; face++) {
      const profile = Array.from({ length: 31 }, (_, i) => {
        const a = face * Math.PI / 2 + (i - 15) * Math.PI / 60
        return terrainHeight(x + 18.5 * Math.sin(a), z + 18.5 * Math.cos(a))
      })
      expect(Math.max(...profile) - Math.min(...profile)).toBeGreaterThan(10)
    }
    for (const [r, low, high] of [[24, 1.5, 3], [22, 4, 8], [18, 12, 25]]) {
      const y = terrainHeight(x, z + r)
      expect(y).toBeGreaterThan(low)
      expect(y).toBeLessThan(high)
    }
    expect(terrainHeight(x - 20, z) - terrainHeight(x, z + 20)).toBeGreaterThan(10)
    expect(islandStops.scope).toEqual({ x: -9, z: 265, y: 35 })
    for (const p of [watchHut, residentSites.五郎]) expect(p.y).toBe(35)
    for (const p of [islandStops.bottle, gullPerch]) expect(p.y).toBeCloseTo(.64)
  })

  it('琉璃回廊东北沙岸的网格对角线与相邻三角面没有尖折', () => {
    // The NW–SE diagonal is shared by buildLand and terrainHeight.
    const normals = (x: number, z: number) => {
      const nw = terrainHeight(x, z), ne = terrainHeight(x + .5, z)
      const sw = terrainHeight(x, z + .5), se = terrainHeight(x + .5, z + .5)
      return [new Vector3(nw - ne, .5, ne - se).normalize(), new Vector3(sw - se, .5, nw - sw).normalize()]
    }
    let worst = 0
    for (let x = 296; x < 306; x += .5) for (let z = 105; z < 114; z += .5) {
      const [a, b] = normals(x, z)
      worst = Math.max(worst, a.angleTo(b), a.angleTo(normals(x + .5, z)[1]), b.angleTo(normals(x, z + .5)[0]))
    }
    expect(worst * 180 / Math.PI).toBeLessThan(8)
  })

  it('九枚灯果都有可落脚的干地，拱冠与水道分层', () => {
    expect(worldFruitSites.map(p => p.id)).toEqual([1, 8, 9, 10, 11, 12, 13, 14, 15].map(i => 'fruit-' + i))
    expect(worldFruitSites.slice(0, 3)).toEqual([
      { id: 'fruit-1', x: 35, y: 10.1 + .94, z: 10 },
      { id: 'fruit-8', ...buildings.cave, y: buildings.cave.y + 1.1 },
      { id: 'fruit-9', x: 298, y: 3, z: -82 },
    ])
    const veil = SOUND_POSTCARDS.find(site => site.id === 'voice-waterfall-veil')!
    expect(distance(worldFruitSites[3], veil)).toBeLessThan(veil.radius)
    expect(worldFruitSites.slice(5).map(p => islandAt(p.x, p.z))).toEqual(['reef', 'east', 'spring', 'autumn'])
    const scene = new Scene()
    buildProps(new Group(), scene)
    vegetation(scene)
    placeGLBInstancedFlora(scene, model)
    expect(worldFruitSites[4]).toEqual({ id: 'fruit-11', x: seaArch.x + 4, z: seaArch.z, y: 14.21 })
    for (const item of worldFruitSites) {
      const { x, y, z, id } = item, floor = walkingSurface(x, z, y)
      expect(obstructed(x, y, z), id).toBe(false)
      expect(safeFooting(x, floor, z), id).toBe(true)
      expect(y - floor, id).toBeGreaterThan(.9)
      expect(y - floor, id).toBeLessThan(1.2)
      if (id === 'fruit-11') {
        expect(floor).toBe(13.21)
        expect(walkingSurface(x, z)).toBeLessThan(0)
      } else expect(waterSurfaceAt(x, z), id).toBeUndefined()
      const p = new PlayerPhysics(item)
      for (let i = 0; i < 120; i++) p.step(STEP, idle())
      expect(p.settled, id).toBe(true)
      expect(p.y, id).toBeCloseTo(floor)
    }
  }, 30000)

  it('六片山荷叶按契约贴地，新画架保留观景和站立空间', () => {
    expect(lotusPads).toHaveLength(6)
    for (const [i, p] of lotusPads.entries()) {
      expect(p).toEqual({ ...LOTUS_BOUNCE_SITES[i], ...anchor(p.x, p.z) })
      expect(islandAt(p.x, p.z)).toBe(p.island)
      expect(validateGrounding(p.x, p.z, .75, .22).ok, p.id).toBe(true)
      expect(safeFooting(p.x, p.y, p.z), p.id).toBe(true)
      expect(obstructed(p.x, p.y, p.z), p.id).toBe(false)
    }
    expect(easels.slice(6).map(p => p.name)).toEqual(['白鸥灯台', '鸣砂风车'])
    for (const [p, target] of [[easels[6], buildings.lighthouse], [easels[7], windmill]]) {
      expect(p.y).toBe(target.y)
      expect(distance(p, target)).toBeGreaterThan(8)
      expect(safeFooting(p.x, p.y, p.z + 1.6)).toBe(true)
    }
  })
})

describe('溪谷和接地', () => {
  it.each(cliffLedges)('$label 可沿原朝向攀至上层并站稳', ledge => {
    const player = new PlayerPhysics(ledge)
    player.capacity = player.fluff = ledge.y < 40 || ledge.climbHeight <= 8 ? 2 : 4
    const uphill = { ...idle(), forward: 1, yaw: ledge.yaw }
    const summit = ledge.y + ledge.climbHeight
    let gripped = false, rested = false
    for (let i = 0; i < 1500; i++) {
      player.step(STEP, uphill)
      gripped ||= player.mode === 'climb'
      if (player.settled && player.y >= summit - .35) break
      if (!rested && player.settled && player.y > ledge.y + 6 && player.y < summit - 2) {
        for (let j = 0; j < .82 / STEP; j++) player.step(STEP, idle())
        rested = true
      }
    }
    expect(gripped && player.settled).toBe(true)
    expect(player.y).toBeGreaterThanOrEqual(summit - .35)
  })
  it('八处潭面、海水、太鼓桥及陆地使用同一个高程查询', () => {
    expect(inlandPools).toHaveLength(8)
    for (const p of inlandPools) {
      expect(waterSurfaceAt(p.x, p.z)).toBe(p.y)
      expect(waterSurfaceAt(p.x + p.rx * .7, p.z)).toBe(p.y)
      expect(p.y - terrainHeight(p.x, p.z)).toBeGreaterThan(.48)
    }
    for (const p of [...bridges, spawn, buildings.bath]) expect(waterSurfaceAt(p.x, p.z)).toBeUndefined()
    expect(waterSurfaceAt(0, 155)).toBe(0)
  })
  it('灯塔及所有对话站位四周留出净空，营地和画架退出主路和砂庭', () => {
    expect(Object.keys(residentSites)).toHaveLength(16)
    for (const p of [buildings.lighthouse, ...Object.values(residentSites)]) {
      const r = p === buildings.lighthouse ? 11.49 : 4.49
      for (let i = 0; i < 24; i++) {
        const a = i * Math.PI / 12
        expect(reserved({ x: p.x + r * Math.sin(a), z: p.z + r * Math.cos(a) }, islandAt(p.x, p.z)!)).toBe(true)
      }
    }
    expect(road(hikerCamps[0].x, hikerCamps[0].z).distance).toBeGreaterThanOrEqual(2.8)
    const p = easels[4], garden = buildings.shrine
    expect(Math.abs(p.x - garden.x) > 5.8 + .55 || Math.abs(p.z - garden.z) > 4.8 + .55).toBe(true)
  })
  it('两口泉眼背靠石壁，源潭、锦鲤潭、河床和海水连续相接', () => {
    expect(bambooCreek[0]).toEqual(springSource)
    expect(mapleCreek[0]).toEqual(mapleSpring)
    for (const p of [springSource, mapleSpring]) {
      const offset = p.radius + 2
      const back = terrainHeight(p.x - Math.sin(p.grottoYaw) * offset, p.z - Math.cos(p.grottoYaw) * offset)
      expect(back - p.y).toBeGreaterThan(6)
      if (p === springSource) expect(back).toBeGreaterThanOrEqual(120)
      expect(p.y - terrainHeight(p.x, p.z)).toBeCloseTo(1.3, 1)
    }
    expect(westEstuary[0]).toEqual(bambooCreek.at(-1))
    expect(westEstuary[0]).toMatchObject({ x: -110, z: -97, y: 67.1 })
    expect(estuaryTiers).toHaveLength(2)
    for (const { lip, foot, pool } of estuaryTiers) {
      expect(westEstuary.slice(westEstuary.indexOf(lip), westEstuary.indexOf(lip) + 3)).toEqual([lip, foot, pool])
      expect(terrainHeight(lip.x, lip.z) - terrainHeight(foot.x, foot.z)).toBeGreaterThan(12)
    }
    for (const course of [[...bambooCreek, ...westEstuary.slice(1)], mapleCreek]) {
      const mouth = course.at(-1)!
      expect(mouth.y).toBeGreaterThanOrEqual(0)
      expect(mouth.y).toBeLessThanOrEqual(.05)
      expect(islandAt(mouth.x, mouth.z)).toBeNull()
      const dry: Position[] = []
      for (let i = 1; i < course.length; i++) {
        const a = course[i - 1], b = course[i], n = Math.ceil(distance(a, b) * 5)
        expect(b.y).toBeLessThanOrEqual(a.y)
        for (let j = 1; j <= n; j++) {
          const x = a.x + (b.x - a.x) * j / n, z = a.z + (b.z - a.z) * j / n
          const y = a.y + (b.y - a.y) * j / n
          if (terrainHeight(x, z) >= y) dry.push({ x, z, y })
        }
      }
      expect(dry.slice(0, 10)).toEqual([])
    }
    expect(onsenSource.x).toBeLessThan(buildings.bath.x)
    expect(onsenSource.z).toBeLessThan(buildings.bath.z)
    expect(distance(onsenSource, teaSeat)).toBeGreaterThan(7)
    expect(validateGrounding(teaSeat.x, teaSeat.z, 1.2, .2).ok).toBe(true)
    expect(terrainHeight(onsenSource.x, onsenSource.z)).toBeCloseTo(41.8)
  })
  it('十二段青石阶和攀岩台、鸟居、竹笕、歇脚地都与地形吻合并预留植被净空', () => {
    expect(stairsSegments).toHaveLength(12)
    const stairIslands = new Set<ReturnType<typeof islandAt>>()
    for (const run of stairsSegments) {
      expect(run.length).toBeGreaterThan(8)
      for (const p of run) {
        expect(road(p.x, p.z).stairs, JSON.stringify(p)).toBe(true)
        expect(Math.abs(terrainHeight(p.x, p.z) - p.y)).toBeLessThan(1.02)
        const id = islandAt(p.x, p.z)
        expect(id && reserved(p, id)).toBe(true)
        stairIslands.add(id)
      }
    }
    expect(stairIslands).toEqual(new Set(['main', 'spring', 'autumn', 'east']))
    expect([cliffLedges, toriiAvenue, waysideSpouts, hikerCamps].map(a => a.length)).toEqual([6, 6, 4, 4])
    expect(cliffLedges.map(p => p.y)).toEqual([23, 45, 88, 109, 158, 37])
    for (const p of toriiAvenue) {
      expect(road(p.x, p.z).distance).toBeLessThan(.01)
      for (const side of [-1, 1]) {
        const dx = side * 2.62 * p.scale
        const foot = terrainHeight(p.x + Math.cos(p.yaw) * dx, p.z - Math.sin(p.yaw) * dx)
        expect(Math.abs(foot - p.y), JSON.stringify({ p, side, foot })).toBeLessThan(.15)
      }
    }
    const failures = []
    for (const p of [...cliffLedges, ...waysideSpouts, ...hikerCamps, ...toriiAvenue]) {
      const sample = validateGrounding(p.x, p.z, 1.2, .35)
      if (!sample.ok || Math.abs(sample.baseY - p.y) > .05) failures.push({ p, ...sample })
      expect(reserved(p, islandAt(p.x, p.z)!)).toBe(true)
      const basin = waysideSpouts.some(site => site === p)
      expect(obstructed(p.x, p.y, p.z)).toBe(basin)
      if (basin) expect(obstructed(p.x + 1.28 * Math.sin(p.yaw), p.y, p.z + 1.28 * Math.cos(p.yaw))).toBe(false)
    }
    expect(failures).toEqual([])
  })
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
    const { foot, pool } = waterfallTiers[2]
    expect(terrainHeight(-89.85, -119.53)).toBeLessThanOrEqual(foot.y - .18)
    for (const [a, b, halfWidth] of [[foot, pool, 2.29], [pool, aqueductPath[1], 2.12]] as const) {
      const dx = b.x - a.x, dz = b.z - a.z, length = distance(a, b)
      let minimum = Infinity
      for (let i = 0; i <= 60; i++) for (let j = -32; j <= 32; j++) {
        const t = i / 60, offset = halfWidth * j / 32 / length
        const bed = terrainHeight(a.x + dx * t + dz * offset, a.z + dz * t - dx * offset)
        minimum = Math.min(minimum, a.y + (b.y - a.y) * t - bed)
      }
      expect(minimum).toBeGreaterThanOrEqual(.18)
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
  it('第三级水帘、出水带及引水渠按实模全宽采样，渠床至少低于水面 18 厘米', () => {
    const { falls } = buildProps(new Group(), new Scene())
    const runout = falls.getObjectsByProperty('name', 'Runout')[2]
    for (const mesh of [falls.getObjectByName('WaterfallTier3'), runout, falls.getObjectByName('Aqueduct')]) {
      if (!(mesh instanceof Mesh)) throw Error('缺少第三级水带')
      const { attributes: { position, uv }, index } = mesh.geometry
      if (!index) throw Error('缺少水带三角网格')
      let minimum = Infinity
      const worst = new Vector3(), v = new Vector3(), a = new Vector3(), b = new Vector3(), c = new Vector3()
      for (let i = 0; i < index.count; i += 3) {
        const ids = [index.getX(i), index.getX(i + 1), index.getX(i + 2)]
        // The fading skirts extend deliberately below the bed to seal the banks.
        if (ids.some(k => Math.abs(uv.getX(k)) > 1)) continue
        a.fromBufferAttribute(position, ids[0])
        b.fromBufferAttribute(position, ids[1]).sub(a)
        c.fromBufferAttribute(position, ids[2]).sub(a)
        const divisions = 24
        for (let j = 0; j <= divisions; j++) for (let k = 0; k <= divisions - j; k++) {
          v.copy(a).addScaledVector(b, j / divisions).addScaledVector(c, k / divisions)
          const clearance = v.y - terrainHeight(v.x, v.z)
          if (clearance < minimum) { minimum = clearance; worst.copy(v) }
        }
      }
      expect(Number.isFinite(minimum)).toBe(true)
      expect(minimum, mesh.name + ' ' + worst.toArray()).toBeGreaterThanOrEqual(.18)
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
    check(Object.values(residentSites), .45, .22)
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

describe('实体、踏面与切向运动', () => {
  function slide(x: number, y: number, z: number, dx = .12, dz = -.14) {
    expect(obstructed(x, y, z)).toBe(false)
    expect(obstructed(x + dx, y, z + dz)).toBe(true)
    const result = slideAlongObstacle(x, z, x + dx, z + dz, y)!
    expect(result).toBeDefined()
    expect(obstructed(result.x, y, result.z)).toBe(false)
    const tangent = dx * result.nz - dz * result.nx
    expect(Math.abs(tangent)).toBeGreaterThan(.03)
    expect((result.x - x) * result.nz - (result.z - z) * result.nx).toBeCloseTo(tangent, 6)
    return result
  }

  it('见晴台地基下沉，南西两段门槛连续，走跑撞栏后仍能跳出', () => {
    const { x, y, z } = lookout
    for (let i = -18; i <= 18; i++) for (let j = -10; j <= 10; j++) {
      const u = x + i / 4, v = z + j / 4
      const inside = Math.abs(i) <= 16 && Math.abs(j) <= 8
      if (inside) expect(terrainHeight(u, v)).toBeCloseTo(y - .36, 5)
      if (Math.abs(i) === 18 || Math.abs(j) === 10) expect(terrainHeight(u, v)).toBeCloseTo(y, 5)
      expect(ground(u, v)).toBe(y)
      expect(walkingSurface(u, v)).toBe(y)
    }
    for (const [u, v] of [[0, -2.31], [4.28, 0], [-4.28, -1.55], [3.2, 2.31]]) {
      expect(obstructed(x + u, y, z + v)).toBe(true)
      expect(obstructed(x + u, y + 1.07, z + v)).toBe(false)
    }
    for (const [u, v] of [[.6, 2.51], [-4.51, 1]]) {
      expect(obstructed(x + u, y, z + v)).toBe(false)
      expect(Math.abs(ground(x + u, z + v) - y)).toBeLessThan(.15)
    }
    for (const site of [braveMomo, spawn, ...Object.values(residentSites)]) expect(obstructed(site.x, site.y, site.z)).toBe(false)
    for (const [p, radius] of [[winds[0], 1.38], [signs[1], .55], [easels[1], .55]] as const) {
      const pad = validateGrounding(p.x, p.z, radius, .22)
      expect(pad.ok).toBe(true)
      expect(pad.baseY).toBeCloseTo(p.y, 5)
      expect(road(p.x, p.z).distance).toBeGreaterThan(radius)
    }
    slide(x, y, z - 1.98)
    for (const run of [false, true]) {
      const p = new PlayerPhysics(lookout)
      for (let i = 0; i < 100; i++) p.step(STEP, { ...idle(), forward: 1, run })
      expect(p.z - z).toBeCloseTo(-2.03, 3)
      expect(p.mode).toBe('walk')
      for (let i = 0; i < 70; i++) p.step(STEP, { ...idle(), forward: 1, run, pressed: i === 0, jump: true })
      expect(p.z).toBeLessThan(z - 2.6)
      expect(p.mode).toBe('glide')
    }
  })

  it('未加载模型时桥栏、鸟居双柱、洞壁、茶席、营地及沿途设施已有实体', () => {
    const check = (p: Position, x = 0, z = 0, yaw = 0) => {
      const u = p.x + x * Math.cos(yaw) + z * Math.sin(yaw), v = p.z - x * Math.sin(yaw) + z * Math.cos(yaw)
      expect(obstructed(u, p.y, v), [u, p.y, v].join(',')).toBe(true)
    }
    for (const p of [...signs, ...Object.values(trialSigns), ...easels, ...waystones, ...waysideSpouts,
      ...docks.map(d => d.bell), flightHill, buildings.tea, teaSeat, camp, fisheryRack, ...harbors.map(h => h.rack)]) check(p)
    for (const p of hikerCamps) {
      for (const [u, v] of campLogs) check(p, u, v, p.yaw)
      check(p, -1.21, -.69, p.yaw)
    }
    check(buildings.shrine, -2.33, -.74)
    check(buildings.shrine, 2.182, .782)
    check(buildings.cave, -2.9)
    check(buildings.cave, 2.9)
    expect(obstructed(buildings.cave.x, buildings.cave.y, buildings.cave.z)).toBe(false)
    for (const b of bridges) for (let u = -b.span / 2; u <= b.span / 2; u += .25) {
      const y = ground(b.x + u, b.z)
      expect(obstructed(b.x + u, y, b.z)).toBe(false)
      for (const side of [-1, 1]) {
        expect(obstructed(b.x + u, y, b.z + .958 * side)).toBe(true)
        expect(obstructed(b.x + u, y + 1.1, b.z + .958 * side)).toBe(false)
      }
    }
    for (const p of [...toriiAvenue, { ...buildings.gate, scale: .85, yaw: Math.PI / 2 }, { ...seaGate, y: 0, scale: 1.38, yaw: -.58 }]) {
      for (const side of [-1, 1]) check(p, side * 2.62 * p.scale, 0, p.yaw)
      expect(obstructed(p.x, p.y, p.z)).toBe(false)
    }
    for (const p of winds) for (const side of [-1, 1]) check(p, side * 1.33)
    slide(signs[0].x, signs[0].y, signs[0].z + .43)
    slide(easels[0].x, easels[0].y, easels[0].z + .74)
    slide(winds[0].x + 1.33, winds[0].y, winds[0].z + .62)
    const gate = buildings.gate
    slide(gate.x, gate.y, gate.z + 2.62 * .85 + .7)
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

  it('船头、舷侧在吃水高度有碰撞，船舷上方的悬挑和舵外空水不阻航', () => {
    const x = 164, z = 330, slab = new BoxGeometry(.3, .4, .3)
    expect(navigable(x, z)).toBe(true)
    expect(registerRockInstance(slab, new Matrix4().setPosition(x + 1, -.36, z - 1.3))).toBe(true)
    expect(navigable(x, z)).toBe(false)
    expect(navigable(x - 1, z)).toBe(true)
    expect(registerRockInstance(slab, new Matrix4().setPosition(x - 1, 2, z))).toBe(true)
    expect(navigable(x - 1, z)).toBe(true)
    expect(registerRockInstance(slab, new Matrix4().setPosition(x - 1, 1.55, z - 3.2))).toBe(true)
    expect(navigable(x - 1, z)).toBe(false)
  })

  it('实心树干、竹丛、旋转砖垣和三角网格石台支持斜滑，贴石起跳后可站稳', () => {
    const { x, y, z } = sunflowerMeadow
    const rock = anchor(x, z), hedge = anchor(x + 5, z)
    try {
      registerTrunks([...['SummerCamphorA', 'SugiCedar', 'BambooClump'].map((name, i) =>
        ({ ...anchor(x - 5 - 3 * i, z), scale: 1, name })), { ...anchor(35.4, 13), scale: 1 }])
      expect(obstructed(35.16, ground(35.16, 13), 13)).toBe(true)
      expect(obstructed(35.14, ground(35.14, 13), 13)).toBe(false)
      for (const [i, radius] of [.5, .45, .76].entries()) {
        const u = x - 5 - 3 * i
        expect(obstructed(u + radius - .001, y, z)).toBe(true)
        expect(obstructed(u + radius + .001, y, z)).toBe(false)
        slide(u, y, z + radius + .04)
      }
      expect(registerRockInstance(new BoxGeometry(1.54, 1.5, 1.12),
        new Matrix4().makeRotationY(Math.PI / 4).setPosition(hedge.x, y + .37, z), true)).toBe(true)
      expect(obstructed(hedge.x, y, z)).toBe(true)
      expect(obstructed(hedge.x, y + 1.12, z)).toBe(false)
      expect(walkingSurface(hedge.x, z)).toBeCloseTo(y + 1.12)
      slide(hedge.x + .61, y, z + .61, .025, -.17)
      expect(registerRockInstance(new CylinderGeometry(.74, .74, 1.5, 64),
        new Matrix4().setPosition(rock.x, y + .41, z))).toBe(true)
      expect(obstructed(x, y + .97, z)).toBe(true)
      expect(obstructed(x, y + .99, z)).toBe(false)
      expect(walkingSurface(x, z)).toBeCloseTo(y + 1.16)
      expect(walkingSurface(x, z + .8)).toBeLessThan(walkingSurface(x, z))
      expect(safeFooting(x, walkingSurface(x, z), z)).toBe(true)
      expect(safeFooting(x, walkingSurface(x, z + .65), z + .65)).toBe(false)
      const edge = new PlayerPhysics({ x, y: walkingSurface(x, z + .65), z: z + .65 })
      const before = { ...edge.lastSafePosition }
      for (let i = 0; i < 90; i++) edge.step(STEP, idle())
      expect(edge.settled).toBe(true)
      edge.lastSafePosition = edge
      expect(edge.lastSafePosition).toEqual(before)
      expect(distance(edge.lastSafePosition, spawn)).toBe(0)
      slide(x + .3, y, z + 1)
      // With no new input, the sole velocity changes should be ordinary
      // ground drag and removal of the component into the ellipse.
      const skim = new PlayerPhysics(anchor(x + .4, z + .947))
      skim.vx = 2
      skim.vz = -7
      const drag = Math.exp(-20 * STEP), vx = skim.vx * drag, vz = skim.vz * drag
      const hit = slideAlongObstacle(skim.x, skim.z, skim.x + vx * STEP, skim.z + vz * STEP, y)!
      expect(hit).toBeDefined()
      skim.step(STEP, idle())
      expect(skim.x).toBeCloseTo(hit.x, 6)
      expect(skim.z).toBeCloseTo(hit.z, 6)
      expect(skim.vx * hit.nx + skim.vz * hit.nz).toBeCloseTo(0, 6)
      expect(skim.vx * hit.nz - skim.vz * hit.nx).toBeCloseTo(vx * hit.nz - vz * hit.nx, 6)
      const p = new PlayerPhysics(anchor(x, z + 2))
      for (let i = 0; i < 80; i++) p.step(STEP, { ...idle(), forward: 1, run: true })
      expect(p.z - z).toBeCloseTo(1, 3)
      expect(p.y).toBeCloseTo(y)
      for (let i = 0; i < 160; i++) p.step(STEP, { ...idle(), pressed: !i, forward: i < 32 ? 1 : 0 })
      expect(p.settled).toBe(true)
      expect(p.y).toBeCloseTo(walkingSurface(p.x, p.z), 5)
      expect(p.y).toBeGreaterThan(y + .95)
      expect(obstructed(p.x, p.y, p.z)).toBe(false)
    } finally { registerTrunks([]) }
    expect(stoneSurface(x, z)).toBe(-Infinity)
    for (const u of [x - 5, hedge.x, x]) expect(obstructed(u, y, z)).toBe(false)
  })
})
