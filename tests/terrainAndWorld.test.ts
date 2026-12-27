import { beforeAll, describe, expect, it } from 'vitest'
import * as THREE from 'three'
import { distance, islandAt, islandIds, islands, LIMIT, shore, scarps, trailPoint, steps, terrainHeight, terraces, trail } from '../src/world/islandTerrain'
import type { Point } from '../src/world/islandTerrain'
import { benches, blockers, board, breakwater, bridges, buildings, DECK, docks, easels, flowers, ground, inWarmth, lanterns, lookout, obstructed, spawn, sunbeams, walkingSurface, winds, windSites } from '../src/world/islandLayout'
import type { XYZ } from '../src/world/model'
import { buildWorld } from '../src/world/worldBuilder'
import { joint, model } from '../src/render/models'
import { Expedition, names, neighbors } from '../src/game/expedition'
import { almanacNames, almanacNeighbors, outfitIds } from '../src/game/almanacAndRiddles'
import { residentModels } from '../src/entities/npcs'
import { squirrelAvatar } from '../src/player/squirrelAvatar'
import { cones, piles, trinkets } from '../src/game/trails'
import { PlayerPhysics } from '../src/player/playerPhysics'
import { navigable } from '../src/player/boatController'
import { ShadowCamera, styles } from '../src/render/pixelRenderer'

describe('四季内海', () => {
  it.each([
    ['main', 0, -32, 112], ['spring', -139, 99, 26], ['autumn', 136, 110, 30], ['reef', -18, 143, 20],
  ] as const)('%s 峰位、海拔、完整岸线和水域边界', (id, x, z, peak) => {
    expect(LIMIT * 2).toBe(460)
    expect(islandAt(x, z)).toBe(id)
    expect(terrainHeight(x, z)).toBe(peak)
    let highest = 0
    for (let index = 0; index < 120; index++) {
      const angle = index * Math.PI / 60
      const radius = islands[id].radius
      const at = (offset: number) => terrainHeight(x + Math.cos(angle) * offset, z + Math.sin(angle) * offset)
      for (let step = 0; step <= radius; step += .8) highest = Math.max(highest, at(step))
      expect(at(radius * 1.09)).toBeLessThan(0)
      expect(at(radius * .78)).toBeGreaterThan(0)
    }
    expect(highest).toBe(peak)
  })

  it.each([['spring', 55], ['autumn', 60], ['reef', 52]] as const)('%s 与主岛之间有独立海峡', (id, target) => {
    const island = islands[id]
    let gap = Infinity
    for (let index = 0; index < 360; index++) {
      const angle = index * Math.PI / 180
      const x = island.x + Math.cos(angle) * island.radius, z = island.z + Math.sin(angle) * island.radius
      const radius = island.radius + shore(id, x, z)
      const point = { x: island.x + Math.cos(angle) * radius, z: island.z + Math.sin(angle) * radius }
      gap = Math.min(gap, -shore('main', point.x, point.z))
    }
    expect(Math.abs(gap - target)).toBeLessThan(4)
    for (const other of islandIds.filter(key => key !== id)) {
      const center = islands[other]
      expect(distance(island, center)).toBeGreaterThan(1.08 * (center.radius + island.radius))
    }
  })

  it('盘山路保留三段步道，两段岩壁的净高足以阻断徒步', () => {
    let length = 0
    for (const [index, point] of trail.entries()) {
      if (!index) continue
      const previous = trail[index - 1], run = distance(point, previous)
      length += run
      if (scarps.some(s => index / 800 > s.foot - .015 && index / 800 < s.lip + .015)) continue
      const grade = Math.abs(terrainHeight(point.x, point.z) - terrainHeight(previous.x, previous.z)) / run
      expect(grade, '步道 ' + index).toBeLessThan(.95)
    }
    for (const cliff of scarps) {
      const p = trailPoint(cliff.foot - .01), q = trailPoint(cliff.lip + .01)
      expect(terrainHeight(q.x, q.z) - terrainHeight(p.x, p.z)).toBeGreaterThan(cliff.to - cliff.from - 1)
    }
    expect(length).toBeGreaterThan(590)
    expect(steps).toHaveLength(101)
    expect(Math.max(...steps.map(point => Math.abs(terrainHeight(point.x, point.z) - point.y)))).toBeLessThan(2)
  })

  it('白鸥礁全周在两米内拔起近二十米，没有任何缓坡或码头', () => {
    const reef = islands.reef
    for (let index = 0; index < 180; index++) {
      const angle = index * Math.PI / 90
      const at = (radius: number) => ({ x: reef.x + radius * Math.sin(angle), z: reef.z + radius * Math.cos(angle) })
      const edge = at(reef.radius), radius = reef.radius + shore('reef', edge.x, edge.z)
      const top = at(radius - 2), sea = at(radius + .2)
      expect(terrainHeight(top.x, top.z)).toBe(20)
      expect(ground(sea.x, sea.z)).toBeLessThan(0)
      expect(navigable(sea.x, sea.z)).toBe(false)
    }
    expect(docks.map(dock => dock.id)).toEqual(['main', 'spring', 'autumn'])
  })
})

describe('实景地标与交互锚点', () => {
  it('所有建筑地基的中心、四边和角点都贴地，不仅仅检查中心坐标', () => {
    for (const [name, [x, z, height, width, depth]] of Object.entries(terraces)) {
      for (const east of [-width, 0, width]) for (const south of [-depth, 0, depth]) {
        expect(terrainHeight(x + east, z + south), `${name} ${east},${south}`).toBeCloseTo(height, 3)
      }
    }
    for (const point of [...Object.values(buildings), ...Object.values(neighbors), ...windSites, ...easels, ...lanterns, ...sunbeams, board, spawn]) {
      expect(point.y).toBeGreaterThan(0)
      expect(ground(point.x, point.z)).toBeCloseTo(point.y, 5)
    }
    expect(buildings.tea.y).toBeGreaterThan(14)
    expect(buildings.mill.y).toBeLessThan(52)
    expect(buildings.cave.z).toBeLessThan(-110)
    expect(buildings.tower.y).toBe(112)
    expect(buildings.lighthouse.y).toBe(20)
    expect(ground(54, -32)).toBe(lookout.y)
    expect(terrainHeight(54, -32)).toBeLessThan(lookout.y - 3)
    for (const bridge of bridges) expect(ground(bridge.x, bridge.z)).toBeGreaterThan(terrainHeight(bridge.x, bridge.z))
  })

  it('三个栈桥贯通陆地且泊位可航行，铜铃接触甲板', () => {
    for (const dock of docks) {
      expect(terrainHeight(dock.x, dock.start)).toBeCloseTo(DECK, 4)
      expect(terrainHeight(dock.x, dock.end)).toBeLessThan(-1)
      expect(ground(dock.bell.x, dock.bell.z)).toBe(DECK)
      expect(navigable(dock.berth.x, dock.berth.z)).toBe(true)
      expect(ground(dock.berth.x, dock.berth.z)).toBeLessThan(-1)
    }
  })

  it('雾林、画架、风道与三档画风数量正确', () => {
    expect(styles.map(style => style.scale)).toEqual([1, 2, 3.5])
    expect(sunbeams).toHaveLength(3)
    expect(sunbeams.every(site => site.y >= 72)).toBe(true)
    expect(easels).toHaveLength(6)
    expect(flowers).toHaveLength(8)
    expect(winds).toHaveLength(3)
    expect(new Set(windSites.map(site => site.id)).size).toBe(11)
  })

  it.each(winds)('$id 风道中心与全线地形保持净空', wind => {
    const count = Math.ceil(distance(wind, wind.to) * 2)
    for (let index = 0; index <= count; index++) {
      const ratio = index / count
      const x = wind.x + (wind.to.x - wind.x) * ratio, z = wind.z + (wind.to.z - wind.z) * ratio
      expect(wind.y + 3 - ground(x, z)).toBeGreaterThan(1.5)
    }
  })
})

describe('实际场景网格与物理支撑面', () => {
  let world: ReturnType<typeof buildWorld>
  let staticMeshes: THREE.InstancedMesh[]

  beforeAll(() => {
    world = buildWorld()
    world.scene.updateMatrixWorld(true)
    staticMeshes = world.scene.getObjectsByProperty('isInstancedMesh', true)
      .filter((mesh): mesh is THREE.InstancedMesh => mesh instanceof THREE.InstancedMesh && mesh.instanceColor !== null)
  })

  it('四岛俯瞰阴影视锥内的实际网格提交保持在 55 万三角形以内', () => {
    const focus = new THREE.Vector3(0, 74, 25)
    const player = new PlayerPhysics(easels[5]), camera = new THREE.PerspectiveCamera(52, 16 / 9, .16, 950)
    const journey = new Expedition(player)
    for (const site of windSites) player.awake.add(site.id)
    camera.position.set(0, 390, 135)
    camera.lookAt(focus)
    camera.updateMatrixWorld()
    world.update(player, 1, camera, focus, journey)
    const actors = new THREE.Scene()
    world.scene.add(actors)
    for (const name of names) if (distance(focus, neighbors[name]) < 65) model('neighbors', residentModels[name], actors).position.copy(neighbors[name])
    for (const name of almanacNames) {
      const site = almanacNeighbors[name]
      if (distance(focus, site) < 65) model('expansion', site.id, actors).position.copy(site)
    }
    const avatar = squirrelAvatar(actors)
    avatar.setOutfits(new Set(outfitIds))
    avatar.update(player, 1)
    world.scene.updateMatrixWorld(true)
    const light = new ShadowCamera()
    light.frame(focus)
    const frustum = new THREE.Frustum().setFromProjectionMatrix(light.projectionMatrix.clone().multiply(light.matrixWorldInverse))
    let triangles = 0
    world.scene.traverseVisible(mesh => {
      if (!(mesh instanceof THREE.Mesh) || !light.layers.test(mesh.layers) || (mesh.frustumCulled && !frustum.intersectsObject(mesh))) return
      const count = mesh instanceof THREE.InstancedMesh ? mesh.count : 1
      triangles += (mesh.geometry.index ?? mesh.geometry.getAttribute('position')).count / 3 * count
    })
    actors.removeFromParent()
    expect(triangles).toBeGreaterThan(200000)
    expect(triangles).toBeLessThan(550000)
  })

  it('112 个透明风环只占一次绘制，未唤醒实例完全退出提交', () => {
    const player = new PlayerPhysics(), journey = new Expedition(player)
    const camera = new THREE.PerspectiveCamera(), focus = new THREE.Vector3()
    const batches = world.scene.getObjectsByProperty('name', 'WindRings')
    expect(batches).toHaveLength(1)
    const rings = batches[0] as THREE.InstancedMesh<THREE.RingGeometry, THREE.ShaderMaterial>
    expect(rings).toBeInstanceOf(THREE.InstancedMesh)
    expect(rings.material).toMatchObject({ transparent: true, depthWrite: false, forceSinglePass: true })
    expect(rings.layers.isEnabled(1)).toBe(false)
    for (const [sites, expected] of [[windSites, 112], [[flowers[0]], 8], [[winds[0]], 16], [[], 0]] as const) {
      player.awake.clear()
      for (const site of sites) player.awake.add(site.id)
      world.update(player, 1, camera, focus, journey)
      expect(rings.visible).toBe(expected > 0)
      expect(rings.count).toBe(expected)
      for (let index = 0; index < expected; index++) {
        const alpha = rings.geometry.getAttribute('alpha').getX(index)
        expect(alpha).toBeGreaterThanOrEqual(0)
        expect(alpha).toBeLessThanOrEqual(1)
        expect(rings.instanceColor!.getX(index)).toBeGreaterThan(0)
        const matrix = new THREE.Matrix4()
        rings.getMatrixAt(index, matrix)
        expect(matrix.determinant()).toBeGreaterThan(0)
      }
    }
  })

  function placed(name: string, site: Point) {
    const matches = world.scene.getObjectsByProperty('name', name).filter(root => distance(root.position, site) < .0001)
    expect(matches, `${name} @ ${site.x},${site.z}`).toHaveLength(1)
    return matches[0]
  }

  function ray(origin: XYZ, direction: XYZ = [0, -1, 0]) {
    return new THREE.Raycaster(new THREE.Vector3(...origin), new THREE.Vector3(...direction))
  }

  function hit(target: THREE.Object3D | THREE.Object3D[], origin: XYZ, direction?: XYZ) {
    const [first] = ray(origin, direction).intersectObjects(Array.isArray(target) ? target : [target], true)
    expect(first, `${Array.isArray(target) ? '静态批次' : target.name} @ ${origin}`).toBeDefined()
    return first.point
  }

  it('九条瀑布水帘顶面被泡沫遮盖，青石侧缘不侵占步道中心', () => {
    const foam = staticMeshes.filter(mesh => mesh.geometry instanceof THREE.SphereGeometry)
    for (let index = -4; index <= 4; index++) {
      for (const east of [-.17, 0, .17]) {
        const cap = hit(foam, [-68.12 + east, 42, -30 + index * .45])
        expect(cap.y).toBeGreaterThan(39.49)
      }
    }
    const matrix = new THREE.Matrix4(), point = new THREE.Vector3()
    let edges = 0
    for (const mesh of staticMeshes) {
      if (!(mesh.geometry instanceof THREE.BoxGeometry)) continue
      for (let index = 0; index < mesh.count; index++) {
        mesh.getMatrixAt(index, matrix)
        point.setFromMatrixScale(matrix)
        if (Math.abs(point.x - .23) > .001 || Math.abs(point.y - .28) > .001) continue
        edges++
        point.setFromMatrixPosition(matrix)
        expect(steps.some((from, index) => {
          const to = steps[index + 1]
          return to && Math.abs(distance(point, { x: (from.x + to.x) / 2, z: (from.z + to.z) / 2 }) - 1.13) < .001
        })).toBe(true)
      }
    }
    expect(edges).toBe((steps.length - 1) * 2)
  })

  it('真实地图的收集物各有一份，吹开花叶时松果弹出，拾取后实例消失', () => {
    const props = world.props, mesh = props.cones!.mesh
    expect(new Set(trinkets.map(item => item.id)).size).toBe(110)
    expect(cones).toHaveLength(96)
    expect(mesh.instanceMatrix.count).toBe(96)
    expect(props.pickups.filter(item => item.shard)).toHaveLength(14)
    expect(props.pickups.filter(item => !item.shard)).toHaveLength(5)
    expect(props.chests).toHaveLength(1)
    const pile = piles[0], hidden = cones.find(item => item.pile === pile.id)!
    const player = new PlayerPhysics(pile), journey = new Expedition(player), camera = new THREE.PerspectiveCamera()
    const heightAt = (seconds: number) => {
      world.update(player, seconds, camera, pile, journey)
      const matrix = new THREE.Matrix4()
      for (let index = 0; index < mesh.count; index++) {
        mesh.getMatrixAt(index, matrix)
        const point = new THREE.Vector3().setFromMatrixPosition(matrix)
        if (distance(point, pile) < .001) return point.y
      }
    }
    expect(heightAt(0)).toBeUndefined()
    journey.rustle(1)
    expect(heightAt(1.325)).toBeGreaterThan(hidden.y + 1.4)
    journey.gather(1.7)
    expect(journey.collected.has(hidden.id)).toBe(true)
    expect(heightAt(1.7)).toBeUndefined()
  })

  it('四岛地形单独命中各地基地面，不将地形当成建筑', () => {
    for (const site of Object.values(buildings)) {
      const island = islands[islandAt(site.x, site.z)!]
      const land = joint(world.scene, island.name)
      expect(hit(land, [site.x, 140, site.z]).y).toBeCloseTo(site.y, 4)
    }
  })

  it.each([
    ['PostOffice', buildings.post], ['TownInn', buildings.inn], ['FisheryHouse', buildings.fishery],
    ['WatermillHouse', buildings.mill], ['OnsenRyokan', buildings.ryokan], ['GlassWorkshop', buildings.glass],
    ['Lighthouse', buildings.lighthouse],
  ] as const)('%s 的地基、四面外墙与可落脚屋面贴合碰撞体', (name, site) => {
    const root = placed(name, site)
    const { width, depth } = blockers.find(block => block.x === site.x && block.z === site.z)!
    const tower = name === 'Lighthouse'
    expect(ray([site.x, 140, site.z]).intersectObjects(staticMeshes)).toHaveLength(0)
    for (const [east, south] of [[-1, 0], [1, 0], [0, -1], [0, 1]]) {
      const offset = tower ? 0 : 1.7
      const x = site.x + east * width / 2 - south * offset
      const z = site.z + south * depth / 2 - east * offset
      const wall = hit(root, [x + east, site.y + .72, z + south], [-east, 0, -south])
      expect(distance(wall, { x, z })).toBeLessThan(.24)
      expect(obstructed(wall.x, wall.y, wall.z)).toBe(true)
      expect(obstructed(x + east * .3, wall.y, z + south * .3)).toBe(false)
    }
    const across = tower ? [-.35, 0, .35] : [-.47 * width, 0, .47 * width]
    const along = tower ? [-.35, 0, .35] : [-.48, -.23, 0, .23, .48].map(ratio => ratio * depth)
    for (const east of across) for (const south of along) {
      const x = site.x + east, z = site.z + south
      const base = hit(root, [x, site.y - 1, z], [0, 1, 0])
      expect(base.y).toBeCloseTo(ground(x, z), 4)
      const roof = hit(root, [x, 140, z])
      const gap = Math.abs(roof.y - walkingSurface(x, z))
      expect(gap, `${name} 屋面 ${east},${south}`).toBeLessThan(tower || south === 0 ? .0025 : .08)
      expect(obstructed(x, roof.y, z)).toBe(false)
      expect(obstructed(x, roof.y - .3, z)).toBe(true)
    }
  })

  it.each(docks)('$id 栈桥每块甲板的三条走线、两侧边界与呼船铃底座', dock => {
    const length = Math.abs(dock.end - dock.start), count = Math.round(length / .5)
    for (let plank = 0; plank < count; plank++) {
      const z = dock.start + dock.direction * (plank + .5) * length / count
      for (const east of [-1.5, 0, 1.5]) {
        const x = dock.x + east
        const deck = hit(staticMeshes, [x, DECK + .3, z])
        expect(Math.abs(deck.y - walkingSurface(x, z)), `甲板 ${plank} @ ${east}`).toBeLessThan(.01)
      }
    }
    for (const east of [-2.15, 2.15]) {
      const x = dock.x + east, z = dock.end - dock.direction * 3.25
      expect(ray([x, DECK + .3, z]).intersectObjects(staticMeshes)).toHaveLength(0)
      expect(walkingSurface(x, z)).toBeLessThan(0)
    }
    const bell = placed('DockBell', dock.bell)
    const foot = bell.localToWorld(new THREE.Vector3(-.431, 0, 0))
    const base = hit(bell, [foot.x, DECK - .5, foot.z], [0, 1, 0])
    const deck = hit(staticMeshes, [foot.x, DECK + .2, foot.z])
    expect(base.y).toBeCloseTo(walkingSurface(foot.x, foot.z), 4)
    expect(base.y).toBeCloseTo(deck.y, 2)
  })

  it.each(bridges)('跨度 $span 米的拱桥从两端到拱顶都能落脚，桥下水面不冒出桥板', bridge => {
    const root = placed('TaikoBridge', bridge)
    for (const fraction of [-.499, -.4, -.25, 0, .25, .4, .499]) for (const across of [-.75, 0, .75]) {
      const x = bridge.x + fraction * bridge.span, z = bridge.z + across
      const origin: XYZ = [x, bridge.y + 3, z]
      const deck = hit(root, origin)
      expect(Math.abs(deck.y - walkingSurface(x, z)), `桥面 ${fraction},${across}`).toBeLessThan(.018)
      expect(deck.y).toBeGreaterThan(terrainHeight(x, z))
      const [below] = ray(origin).intersectObjects(staticMeshes)
      if (below) expect(below.point.y).toBeLessThan(deck.y - .1)
    }
  })

  it('灯塔圆顶坡面与外挑环廊分别支撑，塔基四角不再有隐形方墙', () => {
    const site = buildings.lighthouse, tower = placed('Lighthouse', site)
    for (const radius of [.55, .8, 1, 1.2, 1.3, 1.48, 1.56, 1.64]) for (let index = 0; index < 16; index++) {
      const angle = Math.PI * index / 8 + .085
      const x = site.x + radius * Math.cos(angle), z = site.z + radius * Math.sin(angle)
      const roof = hit(tower, [x, 140, z])
      expect(Math.abs(roof.y - walkingSurface(x, z))).toBeLessThan(.055)
      expect(obstructed(x, roof.y, z)).toBe(false)
    }
    expect(walkingSurface(site.x + 1.7, site.z + 1.7)).toBe(site.y)
    expect(obstructed(site.x + 1.7, site.y, site.z + 1.7)).toBe(false)
  })

  it('桧木汤池底部贴地，泡汤落脚点在浅水中，木沿和入口石阶位于暖区内', () => {
    const site = buildings.bath, bath = placed('HinokiBath', site)
    const water = joint(bath, 'HinokiBath_Glass')
    expect(ray([site.x, 140, site.z]).intersectObjects(staticMeshes)).toHaveLength(0)
    for (const [east, south] of [[0, 0], [-.9, 0], [.9, 0], [0, -.9], [0, .9]]) {
      const x = site.x + east, z = site.z + south
      const base = hit(bath, [x, site.y - 1, z], [0, 1, 0])
      const surface = hit(water, [x, site.y + 1, z])
      const floor = walkingSurface(x, z)
      expect(base.y).toBeCloseTo(terrainHeight(x, z), 4)
      expect(surface.y - base.y).toBeCloseTo(.247, 3)
      expect(floor).toBeGreaterThanOrEqual(base.y - .0001)
      expect(surface.y - floor).toBeGreaterThan(0)
      expect(surface.y - floor).toBeLessThan(.25)
      expect(inWarmth({ x, y: floor, z })).toBe(true)
      expect(obstructed(x, floor, z)).toBe(false)
    }
    for (const [south, rise] of [[1.42, .47], [1.64, .342], [1.94, .228], [2.23, .114]]) {
      const step = hit(bath, [site.x, site.y + 1, site.z + south])
      expect(step.y - ground(step.x, step.z)).toBeCloseTo(rise, 3)
      expect(walkingSurface(step.x, step.z)).toBeCloseTo(step.y, 3)
      expect(inWarmth(step)).toBe(true)
    }
  })

  it('见晴台、山巅木台和防波堤灯顶保留实体支撑', () => {
    for (const east of [-4.25, -.25, 4.05]) for (const south of [-2, 0, 2]) {
      const x = lookout.x + east, z = lookout.z + south
      expect(hit(staticMeshes, [x, lookout.y + .5, z]).y).toBeCloseTo(walkingSurface(x, z), 4)
    }
    const summit = benches[3]
    expect(hit(staticMeshes, [summit.x, summit.y + .5, summit.z]).y).toBeCloseTo(summit.y, 1)
    const lamp = placed('StoneLantern', breakwater)
    expect(hit(lamp, [breakwater.x, 140, breakwater.z]).y).toBeCloseTo(walkingSurface(breakwater.x, breakwater.z), 2)
  })

  it('邮便舍与玻璃工坊风铃、短册随风摆动，工坊吊点贴檐且低于任务彩灯', () => {
    const { post, glass } = buildings
    const workshop = placed('GlassWorkshop', glass)
    const chimes = world.scene.getObjectsByProperty('name', 'EdoChime')
    const atGlass = chimes.filter(root => distance(root.position, glass) < 5)
    expect(chimes.filter(root => distance(root.position, post) < 5)).toHaveLength(5)
    expect(atGlass).toHaveLength(3)
    const player = new PlayerPhysics(glass), journey = new Expedition(player), camera = new THREE.PerspectiveCamera()
    world.update(player, 0, camera, glass, journey)
    const initial = chimes.map(root => ({ root, bell: root.quaternion.clone(), strip: joint(root, 'Tanzaku').quaternion.clone() }))
    world.update(player, 1.3, camera, glass, journey)
    world.scene.updateMatrixWorld(true)
    for (const { root, bell, strip } of initial) {
      expect(root.quaternion.angleTo(bell)).toBeGreaterThan(.01)
      expect(joint(root, 'Tanzaku').quaternion.angleTo(strip)).toBeGreaterThan(.01)
    }
    const lanternBottom = glass.y + 3.46 - .355
    for (const root of atGlass) {
      const { x, y, z } = root.position
      expect(x).toBeLessThan(glass.x)
      expect(hit(workshop, [x, y - .15, z], [0, 1, 0]).y).toBeCloseTo(y, 2)
      expect(new THREE.Box3().setFromObject(root, true).max.y).toBeLessThan(lanternBottom)
    }
  })
})
