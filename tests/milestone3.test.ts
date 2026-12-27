import * as THREE from 'three'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { idle, PlayerPhysics, STEP } from '../src/player/playerPhysics'
import type { Controls } from '../src/player/playerPhysics'
import { CameraRig } from '../src/player/cameraRig'
import { buildings, benches, blockers, board, breakwater, DECK, docks, easels, flowers, ground, onPier, signs, walkingSurface, winds } from '../src/world/islandLayout'
import { clamp, distance, islandAt, islands, terrainHeight, trail } from '../src/world/islandTerrain'
import { buildLand } from '../src/world/landscape'
import { Expedition, finds, neighbors } from '../src/game/expedition'
import { Flight } from '../src/game/activities'
import { talk, replies } from '../src/game/dialogue'
import { bindDialog } from '../src/ui/dialogs'
import { attenuation } from '../src/audio/soundscape'

beforeEach(() => {
  const saves = new Map<string,string>()
  vi.stubGlobal('localStorage', { getItem: (id: string) => saves.get(id), setItem: (id: string, value: string) => saves.set(id,value) })
})
afterEach(() => vi.unstubAllGlobals())

function run(player: PlayerPhysics, time: number, input: Partial<Controls> = {}) {
  const controls = { ...idle(), ...input }
  for (let i = 0; i < Math.round(time / STEP); i++) {
    player.step(STEP, controls)
    controls.pressed = controls.flute = controls.instantSpin = controls.interact = false
  }
}
function hike(capacity: number, start: number, end: number) {
  const point = trail[start]
  const player = new PlayerPhysics({ ...point, y: ground(point.x, point.z) })
  player.fluff = player.capacity = capacity
  for (const target of trail.slice(start + 1, end + 1)) {
    for (let i = 0; i < 840 && distance(player, target) > .21; i++) {
      run(player, STEP, { forward: 1, yaw: Math.atan2(target.x - player.x, player.z - target.z) })
    }
    if (distance(player, target) > .24) break
  }
  return player
}

describe('交叉复审 · 山路与支撑面', () => {
  it('P1-03 东崖断层坐标及各岛任意三角形与射线命中一致', () => {
    const scene = new THREE.Scene()
    buildLand(scene)
    const ray = new THREE.Raycaster()
    for (const mesh of scene.children as THREE.Mesh[]) {
      const island = Object.values(islands).find(site => site.name === mesh.name)!
      const samples = Array.from({ length: 19 }, (_, index) => {
        const radius = island.radius * Math.sqrt(index / 23)
        return [island.x + Math.sin(index * 2.39) * radius, island.z + Math.cos(index * 2.39) * radius]
      })
      if (island === islands.main) samples.push([45.22, -26.375], [44.975, -27.336], [42.43, -36.38], [-53.7,-10.41])
      for (const [x,z] of samples) {
        ray.set(new THREE.Vector3(x, 150, z), new THREE.Vector3(0,-1,0))
        const hit = ray.intersectObject(mesh, false)[0]
        expect(Math.abs(hit.point.y - terrainHeight(x,z))).toBeLessThan(.0001)
      }
    }
    expect(Math.abs(terrainHeight(45.22, -26.375) - terrainHeight(45.23, -26.375))).toBeLessThan(.15)
  })
  it('P1-06 两道岩阶按实际移动消耗体力，能力足够可沿山道登顶', () => {
    expect(hike(1, 0, 345).y).toBeGreaterThan(46)
    for (const n of [1,2]) expect(hike(n, 345, 400).y).toBeLessThan(60)
    expect(hike(3, 345, 488).y).toBeGreaterThan(76)
    expect(hike(4, 488, 535).y).toBeLessThan(97)
    expect(hike(5, 0, 800).y).toBeCloseTo(112, 1)
  })
  it('陡坡耗尽后连续顶坡不微回体，平地满 100 ms 才开始恢复', () => {
    const p = new PlayerPhysics({x:0,y:0,z:19}, x => x * 2.68)
    run(p, 4, {right:1,run:true})
    const limit = p.y
    run(p, 12, {right:1,run:true})
    expect(p.fluff).toBe(0)
    expect(p.y).toBeCloseTo(limit, 3)
    expect(p.y).toBeLessThan(6)
    const flat = new PlayerPhysics()
    flat.fluff = 0
    run(flat, 11 * STEP)
    expect(flat.fluff).toBe(0)
    run(flat, 2 * STEP)
    expect(flat.fluff).toBeGreaterThan(0)
  })
  it.each(blockers.slice(0, 6))('P1-04 屋顶 $x,$z 四向下檐不自锁', site => {
    for (const [x,z] of [[1,0],[-1,0],[0,1],[0,-1]]) {
      const p = new PlayerPhysics({ ...site, y: walkingSurface(site.x, site.z) })
      run(p, 1.09, { forward: -z, right: x })
      expect((p.x - site.x) * x + (p.z - site.z) * z).toBeGreaterThan((x ? site.width : site.depth) / 2 + .3)
      expect(p.y).toBeLessThan(site.y + site.height)
    }
  })
})

describe('交叉复审 · 飞行与输入', () => {
  it.each([true,false])('P1-01 试飞结果 %s 后继续滑翔，结算只发一次', win => {
    const p = new PlayerPhysics(), trip = new Expedition(p), game = new Flight(p), ring = vi.fn()
    if (!win) p.x -= 6
    for (let i = 0; i < 2400 && !game.failed && !game.finished; i++) {
      const turn = Math.atan2(game.target.x - p.x, p.z - game.target.z) - p.yaw
      game.step(STEP, { ...idle(), right: win ? clamp(Math.sin(turn) * 4, -1, 1) : 0 }, trip, ring)
    }
    expect(game.finished).toBe(win)
    expect(game.failed).toBe(!win)
    const at = { x: p.x, z: p.z }, time = game.elapsed
    for (let i = 0; i < 45; i++) game.step(STEP, idle(), trip, ring)
    expect(distance(at, p)).toBeGreaterThan(2)
    expect(p.mode).toBe('glide')
    expect(game.elapsed).toBe(time)
    expect(ring).toHaveBeenCalledTimes(win ? 6 : 0)
    p.handOffGlide()
    run(p, .6)
    expect(p.mode).toBe('glide')
    if (win) {
      run(p, 2)
      expect(onPier(docks[0], p.x, p.z)).toBe(true)
      expect(p.mode).toBe('walk')
    }
  })
  it('P1-02 取消挂起短按且给滑翔恢复留时间', () => {
    const p = new PlayerPhysics({ x: 1, y: 50, z: 70 })
    run(p, .09, { pressed: true, jump: true })
    expect(p.pendingSpin).toBe(true)
    p.cancelInput()
    run(p, STEP)
    expect([p.held,p.spin,p.buffer,p.fluff]).toEqual([0,0,0,1])
    run(p, .42, {jump:true})
    p.cancelInput()
    run(p, .22)
    expect(p.mode).toBe('glide')
    run(p, .34, {jump:true})
    expect(p.mode).toBe('glide')
  })
  it('P1-13 即时旋尾同帧生效，空格预备减坠不因松开再扣', () => {
    const p = new PlayerPhysics({ x: 0, y: 50, z: 70 })
    p.fluff = p.capacity = 3
    p.vy = -4
    run(p,.1,{jump:true,pressed:true})
    expect(p.vy).toBeGreaterThan(-5.1)
    run(p,STEP,{instantSpin:true,jump:true})
    expect(p.vy).toBeGreaterThan(10)
    run(p,.1)
    expect(p.fluff).toBe(2)
  })
  it.each([5,6])('P1-05 从外岛旋风花 %i 升空越礁降落', index => {
    const p = new PlayerPhysics(flowers[index]), q = { x: islands.reef.x + 5, z: islands.reef.z + 4 }
    p.yaw = Math.atan2(q.x - p.x, p.z - q.z)
    run(p,.1,{flute:true})
    for (let i = 0; i < 3000 && distance(p,q) > 3; i++) run(p, STEP, {jump:true})
    expect(distance(p,q)).toBeLessThan(3)
    run(p, 4)
    expect(islandAt(p.x,p.z)).toBe('reef')
    expect(p.mode).toBe('walk')
    expect(p.y).toBeCloseTo(20)
  })
  it('P1-05 白鸥礁在越界帧按 19.5 米放行，低空仍拦截', () => {
    const { x, z, radius } = islands.reef
    const cross = (y: number) => {
      const p = new PlayerPhysics(buildings.tower)
      run(p, STEP, { pressed: true, jump: true })
      Object.assign(p, {x, y, z: z - radius - .26, vy: 0, mode: 'glide', speed: 13, held: 1, yaw: Math.PI})
      run(p,.2,{jump:true})
      return p
    }
    const high = cross(19.5), low = cross(19.49)
    expect(high.z).toBeGreaterThan(z - radius)
    expect(high.y).toBeCloseTo(20)
    expect(low.z).toBeLessThan(z - radius)
  })
  it.each(docks)('P1-09 $id 偏移靠泊跳上安全甲板', dock => {
    for (const [dx,dz] of [[3,0],[2,2.5],[0,-3],[1.8,2.4]]) {
      const p = new PlayerPhysics()
      Object.assign(p.boat, { x: dock.berth.x + dx, z: dock.berth.z + dz, underway: true })
      run(p,STEP)
      expect(p.pierLanding).toBeTruthy()
      run(p,1,{interact:true})
      expect(onPier(dock,p.x,p.z)).toBe(true)
      expect(p.y).toBe(DECK)
    }
  })
  it('P1-10 原生 cancel 与 close 只清理一次，迟到的 close 不破坏重开状态', () => {
    const modal = Object.assign(new EventTarget(), {open:true, close() { this.open = false }})
    let speaking = true
    const cleanup = vi.fn(() => { speaking = false })
    const state = bindDialog(modal as unknown as HTMLDialogElement,cleanup)
    state.opened()
    modal.close()
    modal.dispatchEvent(new Event('close'))
    expect(speaking).toBe(false)
    modal.open = true
    state.opened()
    modal.dispatchEvent(new Event('close'))
    expect(cleanup).toHaveBeenCalledTimes(1)
    modal.dispatchEvent(new Event('cancel'))
    modal.dispatchEvent(new Event('close'))
    expect(cleanup).toHaveBeenCalledTimes(2)
    expect(modal.open).toBe(false)
  })
})

function terrainRayTargets() {
  const scene = new THREE.Scene(), targets: THREE.Mesh[] = []
  buildLand(scene)
  const material = new THREE.MeshBasicMaterial({ side: THREE.DoubleSide })
  for (const land of scene.children as THREE.Mesh[]) {
    const positions = land.geometry.getAttribute('position'), indices = land.geometry.index!.array
    const cells = new Map<string, number[]>()
    for (let offset = 0; offset < indices.length; offset += 3) {
      const first = indices[offset]
      const key = `${Math.floor(positions.getX(first) / 8)}:${Math.floor(positions.getZ(first) / 8)}`
      if (!cells.has(key)) cells.set(key, [])
      cells.get(key)!.push(first, indices[offset + 1], indices[offset + 2])
    }
    for (const cell of cells.values()) {
      const geometry = new THREE.BufferGeometry().setAttribute('position', positions).setIndex(cell)
      const box = geometry.boundingBox = new THREE.Box3(), point = new THREE.Vector3()
      for (const vertex of cell) box.expandByPoint(point.fromBufferAttribute(positions, vertex))
      geometry.boundingSphere = box.getBoundingSphere(new THREE.Sphere())
      targets.push(new THREE.Mesh(geometry, material))
    }
  }
  return targets
}

describe('取景、邻里与旅程', () => {
  it('P1-14 港口案内板全排列逐帧切换及六座画架每 5° 真实网格零遮挡', () => {
    vi.stubGlobal('innerWidth', 1920)
    vi.stubGlobal('innerHeight', 1080)
    const targets = terrainRayTargets(), player = new PlayerPhysics(board), rig = new CameraRig()
    const ray = new THREE.Raycaster(), direction = new THREE.Vector3()
    const check = () => {
      rig.update(player, STEP)
      const eye = rig.camera.position, focus = rig.focus
      ray.far = eye.distanceTo(focus)
      ray.set(eye, direction.subVectors(focus, eye).normalize())
      expect(ray.far).toBeLessThan(700)
      expect(eye.y).toBeGreaterThan(terrainHeight(eye.x, eye.z))
      expect(focus.y).toBeGreaterThan(terrainHeight(focus.x, focus.z))
      expect(ray.intersectObjects(targets, false).length, `${rig.index}:${rig.orbit} ${eye.toArray()} → ${focus.toArray()}`).toBe(0)
    }
    rig.update(player, STEP)
    for (const from of signs[0].views) for (const to of signs[0].views) {
      if (from === to) continue
      rig.preview('guide', from)
      rig.update(player, 1)
      rig.preview('guide', to)
      for (let tick = 0; tick < .92 / STEP; tick++) check()
    }
    for (const index of easels.keys()) {
      rig.preview('sketch', index)
      for (let angle = 0; angle < 360; angle += 5) {
        rig.orbit = angle * Math.PI / 180
        check()
      }
    }
  }, 30000)
  it('P1-07/08/12 栈桥能读案内，灯果与画架隔开，风柱不抢焦点且不原地循环', () => {
    const p = new PlayerPhysics(), trip = new Expedition(p)
    expect(Math.abs(board.x)).toBeLessThan(2)
    expect(distance(easels[1], winds[0])).toBeGreaterThan(6)
    expect(distance(neighbors.阿澈, flowers[2])).toBeGreaterThan(5)
    Object.assign(p, { ...breakwater, z:breakwater.z - .95, y: ground(breakwater.x,breakwater.z-.95) })
    expect(trip.collect()).toBeUndefined()
    run(p, 3, {forward:-1})
    expect(p.y).toBeLessThan(breakwater.y + 1)
    expect(trip.collect()).toBeUndefined()
    Object.assign(p,easels[2])
    expect(trip.collect()).toBeUndefined()
    const fruit = finds[1]
    expect(fruit.x).toBeGreaterThan(-67.25)
    Object.assign(p, {x:fruit.x,y:ground(fruit.x,fruit.z),z:fruit.z})
    expect(trip.collect()).toBe('fruit-8')
    Object.assign(p,flowers[2])
    const lift = p.flowerLift(flowers[2])
    trip.finishFlight(15)
    expect(p.flowerLift(flowers[2])).toBeGreaterThan(lift + 25)
    run(p, 11)
    expect(p.mode).toBe('walk')
    run(p, 1)
    expect(p.y).toBeCloseTo(flowers[2].y)
    run(p,.64,{right:1})
    expect(distance(p, flowers[2])).toBeGreaterThan(2.1)
    run(p,.7,{right:-1})
    expect(p.y).toBeGreaterThan(flowers[2].y + 2)
  })
  it('P1-14 五块案内板的全部目标与六处画架十二方位均无遮挡', () => {
    vi.stubGlobal('innerWidth', 1280)
    vi.stubGlobal('innerHeight', 720)
    const rig = new CameraRig(), p = new PlayerPhysics()
    const check = () => {
      rig.update(p, 1)
      const eye = rig.camera.position, focus = rig.focus
      for (let i = 1; i <= 180; i++) {
        const v = focus.clone().lerp(eye, i / 180)
        expect(v.y - terrainHeight(v.x, v.z)).toBeGreaterThan(.05)
      }
    }
    for (const sign of signs) for (const id of sign.views) { rig.preview('guide', id); check() }
    for (const [id] of easels.entries()) {
      rig.preview('sketch', id)
      for (let spin = 0; spin < 12; spin++) { rig.orbit = spin * Math.PI / 6; check() }
    }
  })
  it('旋风花飞越云顶岩壁，途中晒翼后到达最后一段山路', () => {
    const p = new PlayerPhysics(flowers[4])
    p.yaw = Math.atan2(-p.x, p.z + 32)
    run(p, .12, {flute:true})
    let dried = false
    for (let i = 0; i < 1200; i++) {
      const before = p.dew
      run(p, STEP, {jump:true})
      if (p.mode === 'glide' && before > .05 && p.dew === 0) dried = true
      if (p.mode === 'walk') break
    }
    expect(dried).toBe(true)
    expect(p.mode).toBe('walk')
    expect(p.y).toBeGreaterThan(98)
  })
  it('山巅演奏只在落地站稳后可用', () => {
    const p = new PlayerPhysics(buildings.tower), journey = new Expedition(p)
    expect(journey.canPerform()).toBe(false)
    run(p,.13)
    expect(journey.canPerform()).toBe(true)
    run(p,.08,{forward:1})
    expect(journey.canPerform()).toBe(false)
    run(p,.12,{pressed:true,jump:true})
    expect(journey.canPerform()).toBe(false)
  })
  it('四处歇脚锚点和位置音衰减', () => {
    expect(benches).toHaveLength(4)
    for (const bench of benches) {
      expect(walkingSurface(bench.x,bench.z)).toBe(bench.y)
      expect(attenuation(bench,bench,12)).toBe(1)
      expect(attenuation(bench,{...bench,y:bench.y+14},12)).toBe(0)
    }
  })
  it('旧档回信按真实投递、心愿、归港穿戴生成，新旅程保留声画设置', () => {
    const trip = new Expedition(new PlayerPhysics())
    talk(trip,'松伯'); talk(trip,'墨墨'); talk(trip,'云婆婆')
    talk(trip,'小浪')
    trip.grant('hat','reed','fruit-5')
    trip.postcards.add(easels[1].name)
    trip.style = 2; trip.volume = .37; trip.muted = true; trip.introSeen = true
    trip.perform()
    const line = talk(trip,'松伯').text
    for (const word of ['墨墨','云婆婆','小浪','帽檐','1 幅']) expect(line).toContain(word)
    const old = new Expedition(new PlayerPhysics())
    expect(replies(old).map(note => note.name)).toEqual(expect.arrayContaining(['墨墨','云婆婆','璃音','阿澈']))
    old.newJourney()
    const fresh = new Expedition(new PlayerPhysics())
    expect([fresh.style,fresh.volume,fresh.muted]).toEqual([2,.37,true])
    expect(fresh.player.capacity).toBe(1)
    expect(fresh.introSeen || fresh.summitPlayed || fresh.fullResonance || fresh.player.millBoost).toBe(false)
    expect(fresh.met.size + fresh.rewards.size + fresh.postcards.size + replies(fresh).length).toBe(0)
  })
})
