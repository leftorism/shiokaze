import * as THREE from 'three'
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { CLOUD_THERMAL_ORBITS, cloudShadowAt, cloudThermalPosition, LOTUS_BOUNCE_SITES,
  PAINTERLY_STYLES, SOUND_POSTCARDS } from '../src/game/v25Contracts'
import { anglingWaterAt, clearBobberSightline, createAnglingSystem, findCastTarget, setAnglingView } from '../src/game/anglingAndGyotaku'
import { inThermalExclusionLane, sampleCloudThermal, sampleSeaCurrent } from '../src/game/v26Contracts'
import { CameraRig } from '../src/player/cameraRig'
import { PlayerPhysics } from '../src/player/playerPhysics'
import { gouache, painterlyPostGLSL, PixelRenderer, renderSize, setCameraOccluderEnabled, ShadowCamera, styles, swayDepthMaterial, warmLanterns } from '../src/render/pixelRenderer'
import { anchor, bridges, buildings, creekWaterAt, DECK, docks, registerTrunks, sunbeams, terrainHeight, walkingSurface, waterSurfaceAt } from '../src/world/archipelagoV2'
import { cloudShadowGLSL, daylight, daylightSeaGLSL } from '../src/world/daylightMoods'
import { fishSchools, fishSilhouettes } from '../src/world/expansionScene'
import { selectWarmLanterns, type Lantern } from '../src/world/nightLights'
import { wakeIntensity } from '../src/world/atmosphere'
import { buildWorld } from '../src/world/worldBuilder'

afterEach(() => { daylight.reset(); setCameraOccluderEnabled(true) })

describe('三种原画、海陆云影与灯下反照', () => {
  it('共用原生画幅和采样点，版画保留五阶柔和渐变，水彩在边缘积色', () => {
    expect(styles).toBe(PAINTERLY_STYLES)
    expect(styles.map(s => s.id)).toEqual(['gouache', 'ukiyoe', 'washi'])
    for (const style of styles) {
      expect(style.scale).toBe(1)
      expect(renderSize(1536, 864, 1, style.index)).toEqual({ width: 1536, height: 864 })
    }
    for (const term of ['uniform int styleMode', 'styleMode == 1', 'styleMode == 2', 'floor(lum * 4. + .5) * .25',
      'mix(lum, quantizedLum, 0.42)', 'baren', 'pooling', 'fiber', 'nearInk']) expect(painterlyPostGLSL).toContain(term)
    expect(painterlyPostGLSL).not.toMatch(/floor\(screenUV|\b(?:for|while)\s*\(/)
    expect(painterlyPostGLSL.lastIndexOf('texture2D')).toBeLessThan(painterlyPostGLSL.indexOf('if (styleMode'))
  })

  it('取景共享镜头开关，只裁镜前和视线内的遮挡，不再抖动整片树冠', () => {
    const leaves = gouache(0xffffff, 'leaves'), cabin = gouache(0xffffff, 'painted', true)
    expect(leaves.uniforms.occluderEnabled.value).toBe(1)
    for (const m of [leaves, cabin]) {
      expect(m.fragmentShader).toContain('cutCoverage = smoothstep(radius - .005, radius + .095, gap)')
      expect(m.fragmentShader).toContain('vec4(color, cutCoverage)')
    }
    expect(leaves.alphaToCoverage).toBe(false)
    expect(gouache(0xffffff, 'painted').alphaToCoverage).toBe(false)
    setCameraOccluderEnabled(false)
    expect(cabin.uniforms.occluderEnabled).toBe(leaves.uniforms.occluderEnabled)
    expect(cabin.uniforms.occluderEnabled.value).toBe(0)
    setCameraOccluderEnabled(true)
    expect(leaves.uniforms.occluderEnabled.value).toBe(1)
    const shader = leaves.fragmentShader.split('#ifdef CAMERA_OCCLUDER')[1].split('#endif')[0]
    expect(shader).not.toMatch(/nearFade|gl_FragCoord|fract\(/)
    for (const term of ['reflectionClip < 0.5 && occluderEnabled > 0.5', 'dist < 0.85', 'along > 0.25',
      'along < reach - 0.65', 'axis.y * along)) < 0.72', '0.42 + min(0.52, along * 0.075)', 'keep < 0.18'])
      expect(shader).toContain(term)
    daylight.reset('dawn')
    expect(leaves.uniforms.dawnMist.value).toBe(1)
    expect(leaves.fragmentShader).toContain('world.y < 34.')
  })

  it('陆地、植被、角色和海面共用同速同向云影，月光下渐隐', () => {
    for (const kind of ['land', 'solid', 'painted', 'leaves'] as const) {
      const material = gouache(0xffffff, kind)
      expect(material.fragmentShader).toContain(cloudShadowGLSL)
      expect(material.fragmentShader).toContain('cloudShadowAt(world.xz, time)')
      expect(material.uniforms.moonGlow).toBe(daylight.uniforms.moonGlow)
      expect(material.uniforms.warmLanterns).toBe(warmLanterns)
      expect(material.fragmentShader.match(/lanternWrap\(warmLanterns\[\d+\]/g)).toHaveLength(12)
      expect(material.fragmentShader).not.toMatch(/\b(?:for|while)\s*\(/)
    }
    expect(daylightSeaGLSL).toContain(cloudShadowGLSL)
    expect(daylightSeaGLSL).toContain('cloudShadowAt(cameraPosition.xz + offset.xz, time)')
    expect(cloudShadowGLSL).toContain('smoothstep(.5, 1., moonGlow)')
    for (const x of [-160, -22, 36, 92]) for (const z of [-148, 43, 104]) {
      const u = (x + 2.6 * 16) * .0095, v = (z - 1.4 * 16) * .0095
      const raw = .5 + .29 * Math.sin(u * 1.7 + Math.cos(v * 1.3)) + .21 * Math.cos(u * .9 - v * 1.6 + Math.sin(u + v) * .7)
      expect(cloudShadowAt(x, z, 16)).toBeCloseTo(THREE.MathUtils.smoothstep(raw, .58, .8), 9)
    }
  })

  it('五个积云阴影跟随实际暖柱，迎光侧保留亮口，海陆与镜像复用坐标', () => {
    const binding = daylight.uniforms.thermalCenters, centers = [...binding.value]
    expect(gouache(0xffffff, 'land').uniforms.thermalCenters).toBe(binding)
    expect(cloudShadowGLSL).toContain('normalize(sunDirection.xz)')
    expect(cloudShadowGLSL).toContain('dot(delta, sunward) + 18.')
    expect(cloudShadowGLSL).toContain('mix(cumulus, shade')
    for (const seconds of [0, 14, 83.4, 170, 590.1]) {
      daylight.updateThermalCenters(seconds)
      for (const [index, orbit] of CLOUD_THERMAL_ORBITS.entries()) {
        const { x, z } = cloudThermalPosition(orbit, seconds)
        expect(binding.value[index]).toBe(centers[index])
        expect(centers[index].toArray()).toEqual([x, z])
        expect(cloudShadowGLSL).toContain(`point - thermalCenters[${index}]`)
      }
    }
  })

  it('夜间和版画补光限定在近处深色绒毛，重复释放不会拆掉新渲染器的贴图', async () => {
    vi.resetModules()
    vi.stubGlobal('innerWidth', 960)
    vi.stubGlobal('innerHeight', 540)
    vi.stubGlobal('devicePixelRatio', 1)
    vi.doMock('three', () => ({ ...THREE, WebGLRenderer: class {
      info = { autoReset: true }
      setSize() {}
      dispose = vi.fn()
    } }))
    try {
      const render = await import('../src/render/pixelRenderer')
      const first = new render.PixelRenderer({} as HTMLCanvasElement)
      const second = new render.PixelRenderer({} as HTMLCanvasElement)
      const surface = render.gouache(0xffffff, 'painted')
      for (const part of ['tileId == 7.', 'darkFur', 'moonGlow + (activeStyle == 1', 'softRim', '.28 * furLift'])
        expect(surface.fragmentShader).toContain(part)
      const resources = [first['target'], first['shadows'], first['reflectionTarget'], first['depth'],
        first['depthSway'], first['quad'].geometry, first['quad'].material]
      const disposed = resources.map(resource => vi.spyOn(resource, 'dispose'))
      render.seaReflection.value = second['reflectionTarget'].texture
      render.seaReflectionStrength.value = 1
      first.dispose()
      first.dispose()
      for (const spy of disposed) expect(spy).toHaveBeenCalledTimes(1)
      expect(first.renderer.dispose).toHaveBeenCalledTimes(1)
      expect(first['screen'].children).toHaveLength(0)
      expect(surface.uniforms.shadowMap.value).toBe(second['shadows'].depthTexture)
      expect(render.seaReflection.value).toBe(second['reflectionTarget'].texture)
      second.dispose()
      expect(surface.uniforms.shadowMap.value).toBeNull()
      expect(render.seaReflection.value).toBeNull()
      expect(render.seaReflectionStrength.value).toBe(0)
    } finally {
      vi.doUnmock('three')
      vi.unstubAllGlobals()
      vi.resetModules()
    }
  })

  it('离屏通道只提交落入视锥的实例，异常中断也会恢复矩阵与两种颜料', () => {
    const scene = new THREE.Scene(), lens = new THREE.PerspectiveCamera(55, 1.6, .1, 500)
    const focus = new THREE.Vector3(0, 0, -10)
    lens.position.set(0, 3, 0)
    lens.lookAt(focus)
    const geometry = new THREE.BoxGeometry()
    const ground = new THREE.InstancedBufferAttribute(new Float32Array([1,0,0, 0,1,0, 0,0,1]), 3)
    geometry.setAttribute('instanceGround', ground)
    const rock = new THREE.InstancedMesh(geometry, gouache(0xffffff), 3)
    rock.name = 'LayeredCliffRock'
    rock.layers.enable(1)
    for (let i = 0; i < 3; i++) {
      rock.setMatrixAt(i, new THREE.Matrix4().makeTranslation((i - 1) * 300, 0, -10))
      rock.setColorAt(i, new THREE.Color().setScalar(.25 * i))
    }
    scene.add(rock)
    const matrices = rock.instanceMatrix.array.slice(), colors = rock.instanceColor!.array.slice()
    const soil = ground.array.slice(), submitted: number[] = []
    let fail = false
    const renderer = {
      info: { reset() {}, render: { calls: 0, triangles: 0 } }, autoClear: true,
      getContext: () => ({ isContextLost: () => false }), setRenderTarget() {}, clearDepth() {},
      render(target: THREE.Scene, eye: THREE.Camera) {
        if (target !== scene || !eye.layers.test(rock.layers)) return
        submitted.push(rock.count)
        if (eye === lens) return
        expect(rock.instanceMatrix.getX(0)).toBe(1)
        expect(rock.instanceMatrix.array[12]).toBe(0)
        expect(rock.instanceColor!.getX(0)).toBe(.25)
        expect(ground.getY(0)).toBe(1)
        if (fail && !target.overrideMaterial) throw new Error('mirror interrupted')
      },
    }
    const pixels: PixelRenderer = Object.assign(Object.create(PixelRenderer.prototype), {
      renderer, light: new ShadowCamera(), depth: new THREE.MeshDepthMaterial(), depthSway: swayDepthMaterial(),
      target: { width: 960, height: 540 }, reflectionTarget: { texture: new THREE.Texture() },
      mirrorCamera: new THREE.PerspectiveCamera(), hiddenFromMirror: [], mirrorOriginals: new Map(),
      uniforms: { planes: { value: new THREE.Vector2() } },
    })
    pixels.draw(scene, lens, focus)
    expect(submitted).toEqual([1, 1, 3])
    fail = true
    expect(() => pixels.draw(scene, lens, focus)).toThrow('mirror interrupted')
    expect(rock.count).toBe(3)
    expect(rock.instanceMatrix.array).toEqual(matrices)
    expect(rock.instanceColor!.array).toEqual(colors)
    expect(ground.array).toEqual(soil)
  })

  it('点亮最近十二盏灯，复用打包数组，移走灯或天亮不留残光', () => {
    const sources: Lantern[] = Array.from({ length: 20 }, (_, i) =>
      ({ x: 19 - i, y: 2, z: 0, radius: 5, channel: 'lanternGlow' }))
    daylight.reset('night')
    const packed = warmLanterns.value, center = { x: 0, y: 2, z: 0 }
    expect(daylight.state.skyTop.b).toBeGreaterThan(daylight.state.skyTop.r * 8)
    expect(daylight.state.lanternTint.r).toBeGreaterThan(daylight.state.lanternTint.b * 10)
    selectWarmLanterns(sources, center)
    expect(packed.length).toBe(48)
    for (let i = 0; i < 12; i++) expect(Array.from(packed.slice(i * 4, i * 4 + 4))).toEqual([i, 2, 0, 5])
    selectWarmLanterns(sources.slice(0, 1), center)
    expect(packed[0]).toBe(19)
    expect(packed.slice(4).every(v => !v)).toBe(true)
    daylight.reset()
    selectWarmLanterns(sources, center)
    expect(warmLanterns.value).toBe(packed)
    expect(packed.every(v => !v)).toBe(true)
  })
})

describe('抛竿前的鱼群和真实视线', () => {
  it('六处水面均有游鱼与涟漪，游进鱼群触发短促散开再归队', () => {
    const scene = new THREE.Scene(), update = fishSilhouettes(scene)
    const fish = scene.getObjectByName('PreCastFishSilhouettes') as THREE.InstancedMesh
    const ripples = scene.getObjectByName('FishSurfaceRipples') as THREE.InstancedMesh
    expect(fish.material).toMatchObject({ transparent: true, depthWrite: false })
    expect(fish.userData.noReflect).toBe(true)
    expect(fishSchools).toHaveLength(6)
    const m = new THREE.Matrix4()
    for (const site of fishSchools) {
      expect(anglingWaterAt(site)?.y).toBe(0)
      update(0, site)
      expect(fish.count, site.name).toBeGreaterThan(1)
      expect(ripples.count).toBeGreaterThan(0)
      for (let i = 0; i < fish.count; i++) {
        fish.getMatrixAt(i, m)
        expect(anglingWaterAt({ x: m.elements[12], z: m.elements[14] })?.y).toBe(0)
      }
    }
    const site = fishSchools[0], control = new THREE.Scene(), calm = fishSilhouettes(control)
    const idle = control.getObjectByName(fish.name) as THREE.InstancedMesh
    update(1, { ...site, mode: 'swim' })
    update(1.44, site)
    calm(1.44, site)
    expect(Math.hypot(fish.instanceMatrix.array[12] - idle.instanceMatrix.array[12],
      fish.instanceMatrix.array[14] - idle.instanceMatrix.array[14])).toBeGreaterThan(1.8)
    update(4, site)
    calm(4, site)
    expect(fish.instanceMatrix.array).toEqual(idle.instanceMatrix.array)
  })

  it('跟随相机在栈桥侧面时，栏绳下仍能看见红色漂身才允许抛竿', () => {
    for (const yaw of [Math.PI / 2, -Math.PI / 2]) {
      const player = new PlayerPhysics({ ...anchor(0, docks[0].end - 8), yaw })
      player.tools.fishingRod = true
      const rig = new CameraRig()
      rig.yaw = yaw
      for (let frame = 0; frame < 150; frame++) rig.update(player, 1 / 60)
      const target = findCastTarget(player, 'day', rig.camera)!
      expect(target.area).toBe('harbor')
      expect(clearBobberSightline(rig.camera.position, target, .292)).toBe(true)
    }
  })

  it('栈桥横穿视线时改投镜头内净水，拒绝穿板和背向相机的落点', () => {
    const player = { ...anchor(0, docks[0].end - 8), yaw: Math.PI / 2, mode: 'walk' as const }
    const direct = findCastTarget(player)!
    const camera = new THREE.PerspectiveCamera(65, 1.6, .1, 300)
    camera.position.set(-7, 5, 69)
    camera.lookAt(5, 0, 82)
    expect(clearBobberSightline(camera.position, direct)).toBe(false)
    expect(clearBobberSightline({ x: -4, y: DECK * .5, z: 82 }, direct)).toBe(false)
    const scene = new THREE.Scene(), game = createAnglingSystem(scene)
    setAnglingView(scene, camera)
    expect(game.controller.cast(player)).toBe(true)
    const actual = game.controller.castState!.target
    expect(actual.z).not.toBe(direct.z)
    expect(clearBobberSightline(camera.position, actual)).toBe(true)
    expect(clearBobberSightline({ ...player, y: player.y + 1.72 }, actual)).toBe(true)
    camera.lookAt(-25, 5, 43)
    expect(findCastTarget(player, 'day', camera)).toBeNull()
    game.dispose()
  })
})

describe('实载群岛的生物和反馈', () => {
  let world: ReturnType<typeof buildWorld>, scene: THREE.Scene
  const camera = new THREE.PerspectiveCamera(), focus = new THREE.Vector3(300, 10, -300)
  const instances = (name: string) => scene.getObjectByName(name) as THREE.InstancedMesh
  beforeAll(() => {
    world = buildWorld()
    scene = world.scene
  }, 60000)
  afterAll(() => registerTrunks([]))

  it('小鸟看向慢步玩家、只跳一次，快步惊飞后远离回巢，入夜海鸥收翅', () => {
    const bird = scene.getObjectByName('ShimaEnaga')!, perch = bird.position.clone()
    const head = bird.getObjectByName('EnagaHead') as THREE.Mesh
    expect(head.geometry.index!.count).toBeGreaterThan(0)
    const player = new PlayerPhysics()
    Object.assign(player, { x: perch.x + 2, y: perch.y - 2, z: perch.z, vx: 1, mode: 'walk' })
    const update = (seconds: number) => world.update(player, seconds, camera, focus)
    update(0)
    expect(head.rotation.y).toBeGreaterThan(0)
    update(.18)
    expect(bird.position.y).toBeGreaterThan(perch.y + .12)
    update(.8)
    expect(bird.position.y).toBeCloseTo(perch.y)
    player.vx = 7
    update(.9)
    expect(instances('EnagaFeathers').count).toBeGreaterThanOrEqual(2)
    update(2.22)
    expect(bird.position.y - perch.y).toBeGreaterThan(3.5)
    expect(bird.position.x).toBeLessThan(perch.x - 3)
    expect(bird.getObjectByName('EnagaWingL')!.visible).toBe(true)
    player.x += 14
    update(2.57)
    expect(bird.position.y).toBeGreaterThan(perch.y)
    update(4.6)
    expect(bird.position.distanceTo(perch)).toBeLessThan(.001)
    const gulls = scene.children.filter(o => o.name === 'Seagull')
    expect(gulls.filter(o => o.visible)).toHaveLength(18)
    daylight.reset('night')
    update(5)
    expect(gulls.filter(o => o.visible)).toHaveLength(2)
  })

  it('滑翔惊飞后，近处安坐须满两秒半才开始滑回', () => {
    const bird = scene.getObjectByName('ShimaEnaga')!, perch = bird.position.clone()
    const player = new PlayerPhysics()
    Object.assign(player, { x: perch.x + 3, y: perch.y, z: perch.z, mode: 'glide' })
    const update = (seconds: number) => world.update(player, seconds, camera, focus)
    update(5.1)
    update(6.5)
    Object.assign(player, { mode: 'walk', seated: true })
    update(6.6)
    update(9)
    expect(bird.position.y).toBeGreaterThan(perch.y + 3.5)
    for (let frame = 1; frame <= 150; frame++) update(9 + frame / 60)
    expect(bird.position.distanceTo(perch)).toBeLessThan(.001)
  })

  it('夜萤在笛声与引路风中同频，风带三点二秒后散尽，已录声音不再闪动', () => {
    const player = new PlayerPhysics(), site = SOUND_POSTCARDS[0]
    Object.assign(player, anchor(site.x, site.z))
    const swarm = instances('CreekFireflies'), glow = swarm.material as THREE.ShaderMaterial
    world.update(player, 6, camera, focus)
    expect(swarm.visible).toBe(false)
    expect(swarm.userData.noReflect).toBe(true)
    expect(instances('SoundPostcardRipples').count).toBe(2)
    daylight.reset('night')
    player.song = 1
    world.update(player, 6.1, camera, focus, { recordedVoices: new Set([site.id]) })
    expect(swarm.visible).toBe(true)
    expect(glow.uniforms.response.value).toBe(1)
    expect(glow.uniforms.player.value.x).toBe(player.x)
    expect(instances('SoundPostcardRipples').count).toBe(0)
    expect(warmLanterns.value[3]).toBeGreaterThan(0)
    player.song = 0
    world.triggerGuidingWind(player, { ...buildings.tower, label: '山顶' }, 7)
    world.update(player, 8, camera, focus)
    const ribbon = scene.getObjectByName('GuidingWindRibbon') as THREE.Mesh
    expect(ribbon.visible).toBe(true)
    expect(instances('GuidingWindPetals').count).toBeGreaterThan(0)
    expect(glow.uniforms.response.value).toBe(1)
    world.update(player, 10.21, camera, focus)
    expect(ribbon.visible || instances('GuidingWindPetals').visible).toBe(false)
    expect(glow.uniforms.response.value).toBe(0)
  })

  it('六片荷叶由苞舒展，弹起压缩、孢子和水纹按时回收，暖柱跟随五条轨道', () => {
    const player = new PlayerPhysics()
    const first = LOTUS_BOUNCE_SITES[0]
    Object.assign(player, anchor(first.x, first.z))
    for (const site of LOTUS_BOUNCE_SITES) player.awake.add(site.id)
    world.update(player, 11, camera, focus)
    world.update(player, 11.7, camera, focus)
    const crowns = LOTUS_BOUNCE_SITES.map(s => scene.getObjectByName(s.id)!.getObjectByName('FukiCanopy')!.parent!)
    expect(crowns.every(c => c.scale.x === 1)).toBe(true)
    world.emitMotionCue({ kind: 'lotus_bounce', intensity: 1, x: player.x, y: player.y, z: player.z })
    world.update(player, 11.77, camera, focus)
    expect(crowns[0].scale.y).toBeLessThan(1)
    expect(instances('MotionPuffs').count).toBe(10)
    expect(instances('MotionRippleRings').count).toBe(2)
    world.update(player, 13, camera, focus)
    expect(instances('MotionPuffs').visible || instances('MotionRippleRings').visible).toBe(false)
    const pool = instances('MotionPuffs').instanceMatrix
    world.emitMotionCue({ kind: 'land_soft', x: 16, y: 1, z: 58, intensity: .3, surface: 'sand' })
    world.update(player, 13.1, camera, focus)
    expect(instances('MotionPuffs').instanceMatrix).toBe(pool)
    expect(instances('MotionPuffs').count).toBe(4)
    expect(instances('MotionRippleRings').visible).toBe(false)
    world.emitMotionCue({ kind: 'water_splash', x: 7, y: .02, z: 75, intensity: .9 })
    world.update(player, 13.2, camera, focus)
    expect(instances('MotionRippleRings').count).toBe(2)
    expect(CLOUD_THERMAL_ORBITS).toHaveLength(5)
    const matrix = new THREE.Matrix4()
    for (const orbit of CLOUD_THERMAL_ORBITS) {
      const center = cloudThermalPosition(orbit, 14)
      Object.assign(player, center)
      world.update(player, 14, camera, focus)
      const motes = instances('CloudThermalMotes')
      let inside = 0
      for (let i = 0; i < motes.count; i++) {
        motes.getMatrixAt(i, matrix)
        if (Math.hypot(matrix.elements[12] - center.x, matrix.elements[14] - center.z) < orbit.radius) inside++
      }
      // At t=14 the whole southern orbit lies in the protected harbour.
      if (orbit.id === 'thermal-south-bay') {
        expect(inThermalExclusionLane(center.x, center.z)).toBe(true)
        expect(inside).toBe(0)
      } else expect(inside).toBeGreaterThanOrEqual(60)
    }
  })

  it('寄居蟹随玩家急行侧躲、停步探头，扬帆后船艏浪继续增强', () => {
    const crab = scene.getObjectByName('HermitCrab')!, player = new PlayerPhysics()
    Object.assign(player, { ...anchor(16, 58), vx: 7, mode: 'walk' })
    world.update(player, 15, camera, focus)
    expect(crab.visible).toBe(true)
    expect(Math.abs(crab.position.x - 14.55)).toBeGreaterThan(.85)
    expect(crab.position.y).toBeLessThan(terrainHeight(crab.position.x, crab.position.z) - .28)
    player.vx = 0
    world.update(player, 17, camera, focus)
    expect(crab.position.y).toBeGreaterThan(terrainHeight(crab.position.x, crab.position.z) - .04)
    expect(wakeIntensity(0)).toBe(0)
    expect(wakeIntensity(6.5)).toBeLessThan(wakeIntensity(10))
    expect(wakeIntensity(10)).toBeLessThan(wakeIntensity(14.5))
    expect(wakeIntensity(14.5)).toBe(1)
    player.boat.speed = 14.5
    world.update(player, 17.2, camera, focus)
    expect(instances('PlaningBowSpray').visible).toBe(true)
    const sea = instances('Sea').material as THREE.ShaderMaterial
    expect(sea.uniforms.planing.value).toBeCloseTo(1)
    player.boat.speed = 0
    world.update(player, 18.45, camera, focus)
    expect(sea.uniforms.sternWake.value.toArray()).toEqual([.5, 1])
    world.update(player, 19.71, camera, focus)
    expect(sea.uniforms.sternWake.value.toArray()).toEqual([0, 0])
  })

  it('巡航速度已能激起船艏水花，四条潮带上的泡沫顺着物理流向移动', () => {
    const player = new PlayerPhysics()
    const sea = instances('Sea').material as THREE.ShaderMaterial
    const spray = instances('PlaningBowSpray')
    Object.assign(player.boat, { x: 96, z: 112, yaw: Math.PI / 2, speed: 2, wake: [] })
    world.update(player, 17.25, camera, focus)
    expect(spray.visible).toBe(true)
    expect(sea.uniforms.planing.value).toBe(0)
    expect(sea.uniforms.wake.value).toBeGreaterThan(.6)
    expect(sea.uniforms.trail.value[18].x).toBeLessThan(player.boat.x - 10)
    const trail = sea.uniforms.trail.value.map((p: THREE.Vector2) => p.clone())
    const crest = sea.uniforms.sternWake.value.x
    expect(crest).toBeGreaterThan(.6)
    player.boat.yaw += Math.PI
    player.boat.speed = 0
    world.update(player, 17.3, camera, focus)
    expect(spray.visible).toBe(false)
    expect(sea.uniforms.wake.value).toBe(0)
    expect(sea.uniforms.sternWake.value.x).toBeGreaterThan(.6)
    world.update(player, 18.5, camera, focus)
    expect(sea.uniforms.sternWake.value.x).toBeCloseTo(.5 * crest)
    expect(sea.uniforms.trail.value).toEqual(trail)
    world.update(player, 19.75, camera, focus)
    expect(sea.uniforms.sternWake.value.x).toBe(0)
    expect(sea.fragmentShader).toContain('float arms = crest')
    expect(sea.fragmentShader).toContain('turquoise = strength * churn')
    const foam = instances('SeaCurrentRibbons'), labels = new Set<string>(), m = new THREE.Matrix4()
    const drift = foam.geometry.getAttribute('drift')
    for (let i = 0; i < foam.count; i++) {
      foam.getMatrixAt(i, m)
      const x = m.elements[12], z = m.elements[14], flow = sampleSeaCurrent(x,z)!
      labels.add(flow.label)
      expect(terrainHeight(x,z)).toBeLessThan(0)
      expect(drift.getX(i) * m.elements[8]).toBeCloseTo(flow.vx, 4)
      expect(drift.getX(i) * m.elements[10]).toBeCloseTo(flow.vz, 4)
    }
    expect(labels.size).toBe(4)
  })

  it('草丛没有侵入球场，翻牌架和苇席棚在边线外', () => {
    const court = buildings.court, m = new THREE.Matrix4()
    const player = new PlayerPhysics(court)
    world.update(player, 18, camera, focus, { bestRally: 18 })
    world.update(player, 18.5, camera, focus, { bestRally: 18 })
    expect(instances('BestRallyDigits').count).toBe(9)
    for (const node of scene.children) {
      if (!(node instanceof THREE.InstancedMesh && node.userData.island)) continue
      for (let i = 0; i < node.count; i++) {
        node.getMatrixAt(i, m)
        if (Math.abs(m.elements[12] - court.x) <= 6.5 && Math.abs(m.elements[14] - court.z) <= 4)
          throw new Error(node.name)
      }
    }
    for (const name of ['WoodenFlipScoreboard', 'ReedMatShade']) {
      const box = new THREE.Box3().setFromObject(scene.getObjectByName(name)!)
      expect(box.max.z).toBeLessThan(court.z - 3.55)
    }
  })

  it('竹溪与枫溪浅滩起两圈随坡度倾斜的水纹，过桥和停步不触发', () => {
    const player = new PlayerPhysics(), matrix = new THREE.Matrix4()
    const rings = instances('MotionRippleRings')
    let t = 32
    for (const [x, z] of [[-108.75, -111], [261.2, 98.5]]) {
      const water = creekWaterAt(x, z)!
      expect(waterSurfaceAt(x, z)).toBeUndefined()
      const y = walkingSurface(x, z)
      expect(water - y).toBeGreaterThan(0)
      expect(water - y).toBeLessThan(.48)
      Object.assign(player, { x, y, z, mode: 'walk', vx: 3 })
      world.update(player, t, camera, focus)
      expect(rings.count).toBe(2)
      rings.getMatrixAt(0, matrix)
      expect(matrix.elements[13]).toBeCloseTo(water + .042, 4)
      expect(Math.hypot(matrix.elements[1], matrix.elements[9])).toBeGreaterThan(0)
      player.vx = 0
      world.update(player, t + .45, camera, focus)
      expect(rings.geometry.getAttribute('strength').getX(0)).toBeLessThan(.5)
      world.update(player, t + .7, camera, focus)
      expect(rings.count).toBe(0)
      t++
    }
    for (const { x, z } of bridges) {
      Object.assign(player, { x, z, y: walkingSurface(x, z), vx: 3 })
      world.update(player, t++, camera, focus)
      expect(rings.count).toBe(0)
    }
    // Confluence ripple over KoiPool inlet (-108.56, -101.6875) rides the upper Aqueduct sheet, not the lower pond plane
    const inletWater = creekWaterAt(-108.56, -101.6875)!
    expect(inletWater).toBeGreaterThan(waterSurfaceAt(-108.56, -101.6875)!)
    world.update(player, t + 1, camera, focus)
    world.emitMotionCue({ kind: 'land_soft', surface: 'water', intensity: .3, x: -108.56, y: inletWater, z: -101.6875 })
    expect(rings.count).toBe(2)
    rings.getMatrixAt(0, matrix)
    expect(matrix.elements[13]).toBeCloseTo(inletWater + .042, 4)
    expect(Math.hypot(matrix.elements[1], matrix.elements[9])).toBeGreaterThan(0)
  })

  it('引路风前 22 米拂过草尖，花瓣在上层，笛音与采声涟漪共用池并自动消散', () => {
    const player = new PlayerPhysics()
    Object.assign(player, anchor(17, 52))
    world.update(player, 20, camera, focus)
    world.triggerGuidingWind(player, { ...buildings.tower, label: '山顶' }, 20)
    const geometry = instances('GuidingWindRibbon').geometry
    const points = geometry.getAttribute('position'), loft = geometry.getAttribute('loft')
    let checked = 0
    for (let i = 0; i < points.count; i++) {
      const x = points.getX(i), z = points.getZ(i)
      const distance = Math.hypot(x - player.x, z - player.z)
      if (distance > 30) continue
      const clearance = points.getY(i) - Math.max(walkingSurface(x,z), waterSurfaceAt(x,z) ?? 0)
      const amplitude = .18 + .21 * loft.getX(i)
      expect(clearance - amplitude).toBeGreaterThanOrEqual(.82)
      expect(clearance + amplitude).toBeLessThanOrEqual(distance <= 22 ? 1.25 : 2.2)
      checked++
    }
    expect(checked).toBeGreaterThan(32)
    const rings = instances('MotionRippleRings'), matrix = new THREE.Matrix4(), tint = new THREE.Color()
    world.update(player, 20.08, camera, focus)
    const petals = instances('GuidingWindPetals')
    expect(petals.count).toBeGreaterThan(0)
    for (let i = 0; i < petals.count; i++) {
      petals.getMatrixAt(i, matrix)
      const [x, y, z] = matrix.elements.slice(12, 15)
      expect(y - Math.max(walkingSurface(x, z), waterSurfaceAt(x, z) ?? 0)).toBeGreaterThan(1.25)
    }
    const pool = rings.instanceMatrix
    world.triggerSoundRipple(player, 0xaaccff)
    world.update(player, 20.1, camera, focus)
    expect(rings.count).toBe(2)
    rings.getColorAt(0, tint)
    expect(tint.getHex()).toBe(0xaaccff)
    rings.getMatrixAt(0, matrix)
    const r = matrix.elements[0]
    world.update(player, 20.95, camera, focus)
    rings.getMatrixAt(0, matrix)
    expect(matrix.elements[0]).toBeGreaterThan(r + 2)
    world.update(player, 22, camera, focus)
    expect(rings.visible).toBe(false)
    player.song = 1.6
    world.update(player, 22.1, camera, focus)
    world.update(player, 22.2, camera, focus)
    expect(rings.count).toBe(2)
    expect(rings.instanceMatrix).toBe(pool)
  })

  it('载入旧寄声不重播，现场收录只触发一次，显式仪式颜色优先', () => {
    const player = new PlayerPhysics(), [site] = SOUND_POSTCARDS
    Object.assign(player, anchor(site.x, site.z))
    const rings = instances('MotionRippleRings'), recordedVoices = new Set([site.id])
    const tick = (t: number) => world.update(player, t, camera, focus, { recordedVoices })
    tick(24.1)
    expect(rings.count).toBe(0)
    recordedVoices.clear()
    tick(24.2)
    recordedVoices.add(site.id)
    tick(24.25)
    tick(24.3)
    expect(rings.count).toBe(2)
    recordedVoices.clear()
    tick(26.3)
    world.triggerSoundRipple(player, 0x8899ee)
    recordedVoices.add(site.id)
    tick(26.35)
    const tint = new THREE.Color()
    expect(rings.count).toBe(2)
    rings.getColorAt(0, tint)
    expect(tint.getHex()).toBe(0x8899ee)
    tick(28.3)
  })

  it('林间光束只做暖金加色，第三束在山顶全景镜头前完全淡出', () => {
    const shafts = scene.getObjectsByProperty('name', 'LightShaft') as THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>[]
    expect(shafts).toHaveLength(sunbeams.length)
    for (const [i, shaft] of shafts.entries()) {
      expect(shaft.material).toMatchObject({ blending: THREE.AdditiveBlending, transparent: true, depthWrite: false })
      expect(shaft.material.uniforms.starAlpha).toBe(daylight.uniforms.starAlpha)
      for (const s of ['vec3(1.0, 0.90, 0.62), 0.45', 'normalize(eye))), 0.0, 1.0), 3.4)',
        'smoothstep(0.0, 0.26, coord.y)', 'smoothstep(0.42, 1.0, coord.y)', '1.0 - starAlpha * 0.85',
        `smoothstep(15.0, 27.0, cameraPosition.y - ${sunbeams[i].y.toFixed(2)})`, 'range * belowCam',
        'smoothstep(172.0, 180.0, cameraPosition.y) * smoothstep(30.0, 46.0, dist)'])
        expect(shaft.material.fragmentShader).toContain(s)
    }
    const summit = new THREE.Vector3(41, 198, -188)
    expect(summit.distanceTo(shafts[2].position)).toBeLessThan(105)
    expect(1 - THREE.MathUtils.smoothstep(summit.y - sunbeams[2].y, 15, 27)).toBe(0)
    summit.y = 180
    const shaft = shafts[2]
    shaft.updateMatrixWorld()
    const local = new THREE.Vector3(), vertices = shaft.geometry.getAttribute('position')
    for (let i = 0; i < vertices.count; i++) {
      local.fromBufferAttribute(vertices, i).applyMatrix4(shaft.matrixWorld)
      expect(local.distanceTo(summit)).toBeGreaterThan(46)
    }
  })

  it('晚霞与星宵复用一束软边塔光，风带随星光减弱，林间浮尘只在近处可见', () => {
    const player = new PlayerPhysics()
    const beam = scene.getObjectByName('LighthouseBeam') as THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>
    const eye = new THREE.PerspectiveCamera()
    eye.position.copy(sunbeams[0])
    world.update(player, 25, eye, focus)
    expect(beam.visible).toBe(false)
    expect(instances('KomorebiDust').count).toBeGreaterThan(0)
    daylight.reset('sunset')
    world.update(player, 26, eye, focus)
    expect(beam.visible).toBe(true)
    expect(beam.material.uniforms.glow.value).toBeGreaterThan(.15)
    const dusk = beam.rotation.y
    daylight.reset('night')
    world.update(player, 27, eye, focus)
    expect(beam.rotation.y).not.toBe(dusk)
    expect(beam.material).toMatchObject({ transparent: true, depthWrite: false, depthTest: true })
    expect(beam.material.fragmentShader).toContain('grazing')
    expect(world.windRings.material.uniforms.starAlpha.value).toBe(1)
    expect(world.windRings.material.fragmentShader).toContain('1.0 - 0.75 * starAlpha')
    expect(instances('KomorebiDust').visible).toBe(false)
  })

  it('整个地被批次只进主画面，乔木、建筑与地面保留原有投影和镜像', () => {
    const names = new Set(['GrassTuftSoft', 'MeadowGrass', 'CloverPatch', 'DuneGrass', 'FallenLeaves', 'SusukiPlume', 'WatersideReeds'])
    const seen = new Set<string>()
    const player = new PlayerPhysics()
    const lens = new THREE.PerspectiveCamera()
    lens.position.set(player.x, player.y + 3, player.z + 8)
    world.update(player, 28, lens, player)
    let trees = 0
    const cutouts = new Set<THREE.ShaderMaterial>()
    scene.traverse(o => {
      if (o instanceof THREE.Mesh && o.material instanceof THREE.ShaderMaterial && o.material.defines.CAMERA_OCCLUDER)
        cutouts.add(o.material)
      if (!(o instanceof THREE.InstancedMesh)) return
      if (names.has(o.name)) {
        seen.add(o.name)
        expect(o.layers.mask & 7).toBe(1)
        expect(o.castShadow).toBe(false)
        expect(o.userData.noReflect).toBe(true)
      } else if (o.userData.reflectGeometry && o.layers.isEnabled(2)) {
        expect(o.userData.noReflect).not.toBe(true)
        trees++
      }
    })
    expect(seen).toEqual(names)
    expect(trees).toBeGreaterThan(0)
    expect([...cutouts].some(m => m.defines.LEAF_LIGHTING && m.blendAlpha === .03)).toBe(true)
    expect([...cutouts].some(m => !m.defines.LEAF_LIGHTING)).toBe(true)
    for (const m of cutouts) expect(m).toMatchObject({ alphaToCoverage: true, blending: THREE.CustomBlending,
      blendSrc: THREE.OneFactor, blendDst: THREE.ZeroFactor, blendSrcAlpha: THREE.ConstantAlphaFactor })
    for (const mesh of [scene.getObjectByName('PostOffice_Pigment')!, scene.getObjectByName('TimberPierModule')!,
      scene.getObjectsByProperty('type', 'Mesh').find(o => o.name.startsWith('main-land-'))!]) {
      expect(mesh.layers.isEnabled(1)).toBe(true)
      expect(mesh.userData.noReflect).not.toBe(true)
    }
  })

  it('180 米外仍看见暖柱，漂入禁区时粒子和风带都只出现在真实升力内', () => {
    const player = new PlayerPhysics(), matrix = new THREE.Matrix4()
    const wisps = instances('CloudThermalRibbons').geometry
    const motes = instances('CloudThermalMotes')
    const eye = new THREE.PerspectiveCamera()
    let poolSamples = 0, stoneSamples = 0
    for (const [index, seconds] of [[0, 30], [1, 60], [1, 160], [4, 180], [3, 127], [3, 127.8], [4, 207], [4, 457]]) {
      const orbit = CLOUD_THERMAL_ORBITS[index], center = cloudThermalPosition(orbit, seconds)
      Object.assign(player, { x: center.x + 180, z: center.z })
      eye.position.set(player.x, 50, player.z)
      world.update(player, seconds, eye, focus)
      let full = 0, strands = 0
      for (let i = 0; i < motes.count; i++) {
        motes.getMatrixAt(i, matrix)
        const x = matrix.elements[12], y = matrix.elements[13], z = matrix.elements[14]
        const floor = Math.max(waterSurfaceAt(x,z) ?? 0, walkingSurface(x,z))
        if (floor === 34 && waterSurfaceAt(x,z) === 34) poolSamples++
        if (floor > 1 && floor - terrainHeight(x,z) > .6 && !waterSurfaceAt(x,z)) stoneSamples++
        expect(y).toBeGreaterThanOrEqual(floor + .6)
        expect(inThermalExclusionLane(x,z)).toBe(false)
        const field = sampleCloudThermal(x,y,z,seconds,floor)
        expect(field).not.toBeNull()
        if (field?.id === orbit.id && matrix.elements[0] >= .159) full++
      }
      const positions = wisps.getAttribute('position')
      const indices = new Set(wisps.index!.array.slice(0, wisps.drawRange.count))
      for (const i of indices) {
        const x = positions.getX(i), y = positions.getY(i), z = positions.getZ(i)
        expect(inThermalExclusionLane(x,z)).toBe(false)
        const floor = Math.max(waterSurfaceAt(x,z) ?? 0, walkingSurface(x,z))
        expect(y).toBeGreaterThanOrEqual(floor + .6)
        const field = sampleCloudThermal(x,y,z,seconds,floor)
        expect(field).not.toBeNull()
        if (field?.id === orbit.id) strands++
      }
      if (seconds === 60) {
        expect(full).toBeGreaterThan(0)
        expect(full).toBeLessThan(30)
      } else {
        expect(full).toBeGreaterThan(50)
        expect(strands).toBeGreaterThan(100)
      }
    }
    expect(poolSamples).toBeGreaterThan(0)
    expect(stoneSamples).toBeGreaterThan(0)
  })
})
