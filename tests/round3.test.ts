import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import * as THREE from 'three'
import { GYOTAKU_SPECIES, gyotakuCount, recordGyotaku } from '../src/game/anglingAndGyotaku'
import { Expedition } from '../src/game/expedition'
import { CameraRig } from '../src/player/cameraRig'
import { PlayerPhysics } from '../src/player/playerPhysics'
import { buildings } from '../src/world/islandLayout'
import { terrainHeight } from '../src/world/islandTerrain'
import { daylight } from '../src/world/daylightMoods'
import { gouache } from '../src/render/pixelRenderer'

describe('终局旅行存档', () => {
  let data: string | null
  const load = () => new Expedition(new PlayerPhysics())
  beforeEach(() => {
    data = null
    vi.stubGlobal('localStorage', { getItem: () => data, setItem: (_: string, value: string) => { data = value } })
  })
  afterEach(() => vi.unstubAllGlobals())
  it('旧档和无效枚举不改变首次晴昼，过滤伪造的鱼拓与余额', () => {
    data = JSON.stringify({ mood: 'fog', autoDaylight: 1, pinecones: 888, gyotaku: { aji: -3, octopus: 20 } })
    expect(load()).toMatchObject({ mood: 'day', autoDaylight: false, pinecones: 0, gyotaku: {} })
  })
  it.each([[3, 0], [4, 4], [8, 12], [10, 22]])('%i 景的奖励从图鉴重算，重复放流和重载不重复领奖', (kinds, total) => {
    const trip = load()
    trip.mood = 'sunset'
    trip.autoDaylight = true
    for (const fish of GYOTAKU_SPECIES.slice(0, kinds)) {
      const result = recordGyotaku(trip.gyotaku, fish, fish.minCm)
      trip.pinecones += result.reward?.pinecones ?? 0
      expect(recordGyotaku(trip.gyotaku, fish, fish.maxCm).reward).toBeUndefined()
    }
    expect(trip.pinecones).toBe(total)
    if (total >= 15) expect(trip.exchange()).toBe(true)
    trip.save()
    const restored = load()
    expect(restored).toMatchObject({ mood: 'sunset', autoDaylight: true, pinecones: total % 15 })
    expect(restored.gyotaku).toEqual(trip.gyotaku)
    const album = restored.gyotaku
    restored.returnToPort()
    expect(gyotakuCount(album)).toBe(kinds)
    restored.newJourney()
    expect(gyotakuCount(album)).toBe(0)
    expect(load()).toMatchObject({ mood: 'day', autoDaylight: false, pinecones: 0, gyotaku: {} })
  })
})

it('水粉地形和云的材质共享活的天光参数，重置不更换引用', () => {
  const paint = gouache(0xffffff, 'land'), cloud = gouache(0xffffff, 'cloud')
  const before = paint.uniforms.warmTint.value.clone()
  try {
    daylight.reset('night')
    expect(paint.uniforms.warmTint.value.equals(before)).toBe(false)
    expect(cloud.uniforms.cloudShadow.value).toBe(daylight.state.cloudShadow)
  } finally { daylight.reset() }
  expect(paint.uniforms.warmTint.value.equals(before)).toBe(true)
})

it('全高清夏滨球场边线完整入镜，右下角视线前段高于海崖', () => {
  vi.stubGlobal('innerWidth', 1920)
  vi.stubGlobal('innerHeight', 1080)
  try {
    const rig = new CameraRig()
    rig.court()
    const { camera } = rig, { x, y, z } = buildings.court
    camera.updateMatrixWorld()
    for (const dx of [-6, 6]) for (const dz of [-3.5, 3.5]) {
      const corner = new THREE.Vector3(x + dx, y, z + dz).project(camera)
      expect(Math.max(Math.abs(corner.x), Math.abs(corner.y))).toBeLessThan(.94)
    }
    // A camera ray alone misses the bank's shadow on the painted corner.
    const light = new THREE.Vector3(.55, .83, .36).normalize()
    for (let d = .6; d < 22; d += .12) {
      const p = new THREE.Vector3(x + 6.65, y, z - 3.8).addScaledVector(light, d)
      expect(p.y).toBeGreaterThan(terrainHeight(p.x, p.z) + .2)
    }
    const ray = new THREE.Raycaster()
    expect(Math.abs(new THREE.Vector3(x, y, z).project(camera).x)).toBeLessThan(.08)
    for (const u of [.48, .6, .75, .9, 1]) {
      ray.setFromCamera(new THREE.Vector2(u, -1), camera)
      const toSand = (camera.position.y - y) / -ray.ray.direction.y
      const limit = u <= .6 ? .94 : .71
      for (let d = .2; d < toSand * limit; d += .2) {
        const p = ray.ray.at(d, new THREE.Vector3())
        expect(p.y).toBeGreaterThan(terrainHeight(p.x, p.z) + .2)
      }
    }
  } finally { vi.unstubAllGlobals() }
})
