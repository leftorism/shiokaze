import * as THREE from 'three'
import { beforeAll, describe, expect, it } from 'vitest'
import { almanacNeighbors, riddleBottles, treasureRiddles } from '../src/game/almanacAndRiddles'
import { Expedition } from '../src/game/expedition'
import { PlayerPhysics } from '../src/player/playerPhysics'
import { joint, model } from '../src/render/models'
import { clearForExpansion } from '../src/world/expansionScene'
import { arch, ground, trialSigns, walkingSurface } from '../src/world/islandLayout'
import { distance, terrainHeight } from '../src/world/islandTerrain'
import type { Position } from '../src/world/islandTerrain'
import { daylight } from '../src/world/daylightMoods'
import { buildWorld } from '../src/world/worldBuilder'

describe('第二轮实景与观察手记', () => {
  let world: ReturnType<typeof buildWorld>
  const camera = new THREE.PerspectiveCamera()
  const all = (name: string) => world.scene.getObjectsByProperty('name', name)
  const step = (journey: Expedition, seconds: number, focus: Position = journey.player) =>
    world.update(journey.player, seconds, camera, focus, journey)
  beforeAll(() => { world = buildWorld() })

  it('静态灯光合批且零投影，灯塔光束只在黄昏后旋转亮起', () => {
    const journey = new Expedition(new PlayerPhysics())
    const glow = joint(world.scene, 'IslandWindowLights') as THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>
    const beam = joint(world.scene, 'LighthouseBeam')
    step(journey, 0)
    expect(glow.visible || beam.visible).toBe(false)
    expect([glow.layers.mask, beam.layers.mask]).toEqual([1, 1])
    try {
      daylight.reset('night')
      step(journey, 1)
      expect(glow.visible && beam.visible).toBe(true)
      expect(Array.from(glow.material.uniforms.levels.value).slice(0, 5)).toEqual([1, 1, 1, 1, 1])
      const yaw = beam.rotation.y
      step(journey, 2)
      expect(beam.rotation.y).not.toBe(yaw)
    } finally { daylight.reset() }
  })

  it('同一份观察列表始终跟随 43 个动物与发光群的世界坐标', () => {
    const journey = new Expedition(new PlayerPhysics())
    const live = world.liveSightings
    expect(live).toHaveLength(43)
    for (const seconds of [.1, 1.7, 10.44]) {
      step(journey, seconds)
      expect(world.liveSightings).toBe(live)
      for (const [name, id, count] of [
        ['Seagull', 'gull', 18], ['CalicoCat', 'calico', 2], ['OnsenCapybara', 'capybara', 1],
        ['ShimaEnaga', 'tit', 8], ['KoiFish', 'koi', 6], ['CloudButterfly', 'butterfly', 4],
        ['HermitCrab', 'crab', 3], ['SeaFireflyCluster', 'firefly', 1],
      ] as const) {
        const observations = live.filter(site => site.id === id)
        expect(observations).toHaveLength(count)
        all(name).forEach((actor, i) => {
          const { x, y, z } = actor.getWorldPosition(new THREE.Vector3())
          expect(observations[i]).toEqual({ id, x, y, z })
        })
      }
    }
    const cat = live.filter(site => site.id === 'calico')[1]
    journey.player = new PlayerPhysics(cat)
    journey.almanac.met.add('花音')
    expect(journey.almanac.interact(journey, 'R')).toBeUndefined()
    expect(journey.almanac.interact(journey, 'R', live)).toMatchObject({ kind: 'observe', id: 'calico' })
  })

  it('云蝶双翼反向拍动，蟹足贴地，海萤在拱门正下方呼吸发光', () => {
    const journey = new Expedition(new PlayerPhysics())
    const light = joint(world.scene, 'SeaFireflyCluster_PigmentGlow') as THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>
    const emission = light.material.uniforms.emissive.value as THREE.Color
    step(journey, 0)
    const before = emission.clone(), wing = joint(world.scene, 'ButterflyWingL').rotation.z
    const crab = joint(world.scene, 'HermitCrab').position.clone()
    step(journey, .32)
    expect(before.equals(emission)).toBe(false)
    expect(distance(joint(world.scene, 'SeaFireflyCluster').position, arch)).toBe(0)
    expect(joint(world.scene, 'ButterflyWingL').rotation.z).not.toBeCloseTo(wing)
    expect(joint(world.scene, 'HermitCrab').position.x).not.toBeCloseTo(crab.x)
    for (const butterfly of all('CloudButterfly')) {
      expect(butterfly.position.y).toBeGreaterThanOrEqual(68)
      expect(joint(butterfly, 'ButterflyWingL').rotation.z).toBe(-joint(butterfly, 'ButterflyWingR').rotation.z)
    }
    for (const { position: p } of all('HermitCrab')) {
      expect(Math.abs(p.y - terrainHeight(p.x, p.z))).toBeLessThan(.02)
      expect(distance(p, { x: 42, z: 60.5 })).toBeLessThan(3)
    }
  })

  it.each(riddleBottles)('漂流瓶 $id 随风轻摇，拾取后消失，新旅程复原', site => {
    const journey = new Expedition(new PlayerPhysics(site))
    const bottle = all('DriftBottle').find(root => distance(root.position, site) < .01)!
    step(journey, 0)
    const tilt = bottle.rotation.z
    step(journey, .42)
    expect(bottle.visible).toBe(true)
    expect(bottle.rotation.z).not.toBeCloseTo(tilt)
    journey.nearbyEvent([], world.liveSightings, 1)?.start?.()
    step(journey, 1)
    expect(journey.almanac.clues.has(site.id)).toBe(true)
    expect(bottle.visible).toBe(false)
    journey.newJourney()
    step(journey, 2, site)
    expect(bottle.visible).toBe(true)
  })

  it.each(treasureRiddles)('谜题 $id 未解时隐形，笛响后破土开盖，余晖渐隐', site => {
    const journey = new Expedition(new PlayerPhysics(site))
    const box = all('TreasureChest').find(root => distance(root.position, site) < .01)!
    const body = joint(box, 'TreasureChest_Pigment') as THREE.Mesh
    const lid = joint(box, 'ChestLid') as THREE.Mesh
    const original = joint(model('props', 'TreasureChest'), 'TreasureChest_Pigment') as THREE.Mesh
    expect(body.geometry.index!.count + lid.geometry.index!.count).toBe(original.geometry.index!.count)
    expect(lid.geometry.index!.count).toBeGreaterThan(3000)
    expect(lid.geometry.getAttribute('position')).toBe(original.geometry.getAttribute('position'))
    const hinge = joint(box, 'ChestHinge'), glow = joint(box, 'TreasureGlow')
    journey.almanac.clues.add(site.id)
    step(journey, 4)
    expect(box.visible).toBe(false)
    expect(journey.almanac.interact(journey, 'R', world.liveSightings, 5)).toMatchObject({ kind: 'chest', id: site.id })
    step(journey, 5)
    expect(box.visible).toBe(true)
    expect(box.position.y).toBeCloseTo(site.y - .95)
    expect(hinge.rotation.x).toBeCloseTo(0)
    step(journey, 5.81)
    expect(box.position.y).toBeCloseTo(site.y)
    expect(hinge.rotation.x).toBeLessThan(0)
    expect(glow.visible).toBe(true)
    step(journey, 8)
    expect(glow.visible).toBe(false)
    expect(hinge.rotation.x).toBeCloseTo(-1.92)
    journey.newJourney()
    step(journey, 10, site)
    expect(box.visible).toBe(false)
    expect(world.props.chests[0].visible).toBe(true)
  })

  it('两处起赛点可以步行抵达，浮标随浪起伏，黑泽锅边有一批蒸汽', () => {
    const pot = joint(world.scene, 'CampfirePot'), steam = joint(pot, 'CurrySteam') as THREE.InstancedMesh
    const arrival = new Expedition(new PlayerPhysics(almanacNeighbors.黑泽))
    step(arrival, 0)
    expect(pot.visible).toBe(true)
    expect(distance(pot.position, almanacNeighbors.黑泽)).toBeLessThan(3)
    // Leave room for the tripod outside the western foot of the stone arch.
    expect(Math.hypot((pot.position.x + 3.25) / 1.24, (pot.position.z + 119) / 2.5)).toBeGreaterThan(1.3)
    expect(pot.position.y).toBe(ground(pot.position.x, pot.position.z))
    expect(steam).toBeInstanceOf(THREE.InstancedMesh)
    const puffs = steam.instanceMatrix.array.slice()
    step(arrival, .34)
    expect(steam.instanceMatrix.array).not.toEqual(puffs)
    const buoy = joint(world.scene, 'RegattaBuoy')
    for (const site of Object.values(trialSigns)) expect(walkingSurface(site.x, site.z)).toBe(site.y)
    step(arrival, 0, trialSigns.regatta)
    expect(buoy.visible).toBe(true)
    expect(ground(buoy.position.x, buoy.position.z)).toBeLessThan(0)
    expect(distance(buoy.position, trialSigns.regatta)).toBeLessThan(2.5)
    step(arrival, .68, trialSigns.regatta)
    expect(buoy.position.y).not.toBeCloseTo(0)
    step(arrival, 1, trialSigns.skyglide)
    expect(all('ChimeStand').some(root => root.visible && distance(root.position, trialSigns.skyglide) < .01)).toBe(true)
  })

  it('花丛与树冠的根部给新岛民、漂流瓶、蟹滩和宝箱留出空地', () => {
    const matrix = new THREE.Matrix4(), p = new THREE.Vector3()
    const conflicts: string[] = []
    for (const root of world.scene.children) if (root instanceof THREE.InstancedMesh && root.userData.island) {
      for (let i = 0; i < root.count; i++) {
        root.getMatrixAt(i, matrix)
        if (clearForExpansion(p.setFromMatrixPosition(matrix))) conflicts.push(root.name)
      }
    }
    expect(conflicts).toEqual([])
  })

  it.each(Object.values(trialSigns))('计时赛挂载后不再绘制世界出发标，退赛立即复原 ($x, $z)', site => {
    const journey = new Expedition(new PlayerPhysics(site))
    const marker = [...all('ChimeStand'), ...all('RegattaBuoy')].find(root => distance(root.position, site) < 2.5)!
    world.update(journey.player, 1, camera, site, journey, true)
    expect(marker.visible).toBe(false)
    step(journey, 2)
    expect(marker.visible).toBe(true)
  })
})
