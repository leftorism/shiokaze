import { HIDDEN_WIND_DEW_SITES, SKY_ISLANDS_V3, RESONANCE_CHIME_RINGS, SKY_KOI_ORBITS, sampleSkyKoiPose, MEGA_BRIDGES, MIRROR_CAUSEWAY } from '../src/game/v30Contracts'
import * as THREE from 'three'
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { houseModels, joint, model } from '../src/render/models'
import { gouache, PixelRenderer, ShadowCamera, swayDepthMaterial } from '../src/render/pixelRenderer'
import { PlayerPhysics } from '../src/player/playerPhysics'
import { Expedition } from '../src/game/expedition'
import { CameraRig } from '../src/player/cameraRig'
import { islanders } from '../src/entities/npcs'
import { buildWorld, type WorldStoryState } from '../src/world/worldBuilder'
import { distantFlora } from '../src/world/glbSceneUpgrade'
import * as archipelago from '../src/world/archipelagoV2'
import * as layout from '../src/world/islandLayout'
import { benches, buildings, docks, lanterns, seaArch, waterwheel, winds } from '../src/world/archipelagoV2'


// Independent flood fill on the production indices. Link duplicated seam
// vertices as well, without depending on the placement code's part labels.
function components(g: THREE.BufferGeometry) {
  const p = g.attributes.position, index = g.index!.array
  const graph = Array.from({ length: p.count }, () => [] as number[])
  const seen = new Set<number>(), seam = new Map<string, number>()
  function link(i: number, j: number) {
    graph[i].push(j)
    graph[j].push(i)
  }
  for (let i = 0; i < index.length; i += 3) {
    link(index[i], index[i + 1])
    link(index[i], index[i + 2])
  }
  for (let i = 0; i < p.count; i++) {
    const key = [p.getX(i), p.getY(i), p.getZ(i)].join(',')
    if (seam.has(key)) link(i, seam.get(key)!)
    else seam.set(key, i)
  }
  const result: number[][] = []
  for (let i = 0; i < p.count; i++) {
    if (seen.has(i)) continue
    const part = [i]
    seen.add(i)
    for (const v of part) for (const j of graph[v]) if (!seen.has(j)) {
      seen.add(j)
      part.push(j)
    }
    result.push(part)
  }
  return result
}

function motionProbe(g: THREE.BufferGeometry, rigid = (_: number) => true) {
  const p = g.attributes.position, indices = g.index!.array
  const pose = Array.from({ length: p.count }, (_, i) => new THREE.Vector3().fromBufferAttribute(p, i))
  const edges: { a: number, b: number, length: number }[] = []
  for (let i = 0; i < indices.length; i += 3) for (let j = 0; j < 3; j++) {
    const a = indices[i + j], b = indices[i + (j + 1) % 3]
    const length = pose[a].distanceTo(pose[b])
    if (length && rigid(a)) edges.push({ a, b, length })
  }
  const stats = { step: 0, strain: 0 }
  const v = new THREE.Vector3()
  function sample(move: (point: THREE.Vector3, index: number) => void) {
    for (let i = 0; i < p.count; i++) {
      move(v.fromBufferAttribute(p, i), i)
      v.set(Math.fround(v.x), Math.fround(v.y), Math.fround(v.z))
      stats.step = Math.max(stats.step, v.distanceTo(pose[i]))
      pose[i].copy(v)
    }
    for (const { a, b, length } of edges)
      stats.strain = Math.max(stats.strain, Math.abs(pose[a].distanceTo(pose[b]) / length - 1))
  }
  return { sample, stats, pose }
}

describe('水粉材质、蒙皮与投影', () => {
  it('远景简化可以合并同图块的重合点，保留树皮与树叶的 UV 接缝', () => {
    const source = new THREE.BufferGeometry()
    // The two triangles share exactly the same spatial cells, but no texels.
    source.setAttribute('position', new THREE.Float32BufferAttribute([
      0, 2, 0, 1, 2, 0, 0, 3, 0, 0, 2, 0, 1, 2, 0, 0, 3, 0, .01, 2, 0,
    ], 3))
    source.setAttribute('uv', new THREE.Float32BufferAttribute([
      128, 0, 129, 0, 128, 1, 160, 0, 161, 0, 160, 1, 128.1, 0,
    ], 2))
    source.setIndex([0, 1, 2, 3, 4, 5, 0, 1, 6, 2, 1, 6, 1, 2, 0])
    const lod = distantFlora(source, .5)
    expect(lod.attributes.uv).toBe(source.attributes.uv)
    expect(Array.from(lod.index!.array, i => Math.floor(lod.attributes.uv.getX(i) / 32))).toEqual([4, 4, 4, 5, 5, 5])
    source.setAttribute('uv1', new THREE.Float32BufferAttribute([
      0, 0, 0, 0, 0, 0, 0, .3, .5, .8, 1, 1, .5, .7,
    ], 2))
    // One whole card and another sharing cells with the core disappear
    // without contaminating that core, even in the reflection mesh.
    expect(Array.from(distantFlora(source, .5).index!.array)).toEqual([0, 1, 2])
    source.deleteAttribute('uv1')
    source.deleteAttribute('uv')
    expect(Array.from(distantFlora(source, .5).index!.array)).toEqual([0, 1, 2])
  })

  it('克隆禾风后蒙皮仅引用本实例的骨头', () => {
    const a = model('hefeng', 'Hefeng'), b = model('hefeng', 'Hefeng')
    const first = joint(a, 'Pelage') as THREE.SkinnedMesh, second = joint(b, 'Pelage') as THREE.SkinnedMesh
    expect(first.isSkinnedMesh && second.isSkinnedMesh).toBe(true)
    expect(first.skeleton).not.toBe(second.skeleton)
    for (const bone of first.skeleton.bones) {
      expect(bone).toBe(joint(a, bone.name))
      expect(bone).not.toBe(joint(b, bone.name))
    }
    const shader = (first.material as THREE.ShaderMaterial).vertexShader
    expect(shader).toContain('#ifdef USE_SKINNING')
    for (const chunk of ['skinning_pars_vertex', 'beginnormal_vertex', 'skinbase_vertex', 'skinnormal_vertex',
      'begin_vertex', 'skinning_vertex', 'morphtarget_pars_vertex', 'morphtarget_vertex']) {
      expect(shader).toContain('#include <' + chunk + '>')
    }
    expect(shader).toContain('vec4 local = vec4(transformed, 1.)')
    expect(shader).toContain('vec3 normalObject = objectNormal')
    expect(first.layers.isEnabled(1)).toBe(true)
  })

  it('树根锁定与树冠位移在两个通道共用局部高度和风场', () => {
    const paint = gouache(0xffffff, 'leaves'), depth = swayDepthMaterial()
    const wind = (s: string) => s.match(/void applyWind[\s\S]*?\n  }/)![0]
    expect(wind(paint.vertexShader)).toBe(wind(depth.vertexShader))
    expect(depth.uniforms.time).toBe(paint.uniforms.time)
    expect(depth.uniforms.breeze).toBe(paint.uniforms.breeze)
    for (const { vertexShader: s } of [paint, depth]) {
      expect(s.indexOf('float rawLocalY = position.y;')).toBeGreaterThan(0)
      expect(s.indexOf('float rawLocalY = position.y;')).toBeLessThan(s.indexOf('instanceMatrix'))
      expect(s.indexOf('modelMatrix')).toBeLessThan(s.indexOf('applyWind(world, rawLocalY)'))
      expect(s.match(/world\.xz\s*\+=/g)).toHaveLength(1)
      const mask = wind(s).match(/float windMask = sway \* smoothstep\(([.\d]+), ([.\d]+), rawLocalY\);/)!
      expect(mask.slice(1).map(Number)).toEqual([.65, 4.8])
      expect(s).toContain('world.xz += windMask * .24 * breeze')
      const weight = (y: number) => THREE.MathUtils.smoothstep(y, Number(mask[1]), Number(mask[2]))
      for (const y of [-.75, -.22, 0, .3, .649999, .65]) expect(Math.abs(weight(y) * .24)).toBe(0)
      expect(weight(2)).toBeGreaterThan(0)
      expect(weight(4.8)).toBe(1)
    }
  })

  it('镜像水下裁剪独立于主镜头，脚下瓦片豁免，遮挡剔除只限胸口射线', () => {
    const s = gouache(0xffffff, 'painted', true).fragmentShader
    const clip = 'if (reflectionClip < 0.5 && occluderEnabled > 0.5) {'
    expect(s).toContain(clip)
    expect(s).toContain('turn * offset * (2.2 / 2048.)')
    expect(s.match(/shadowTap\(coord.xy, cmp, vec2/g)).toHaveLength(9)
    const block = s.split(clip)[1].split('#endif')[0]
    expect(block).toContain('if (dist < 0.85) discard;')
    expect(block).toContain('lessThanEqual(abs(world.xz - standingRoof.xy), standingRoof.zw)')
    expect(block).toContain('!support && world.y > playerFootY + 0.48 && along > 0.25 && along < reach - 0.65')
    expect(block).toContain('(world.y - (cameraPosition.y + axis.y * along)) < 0.72')
    expect(block).toContain('float keep = smoothstep(radius - .05, radius + .12, gap)')
    expect(block).toContain('if (keep < 0.18) discard;')
    expect(s.replace(block, '').match(/[^\n]*discard;/g)?.map(line => line.trim())).toEqual([
      'if (leafAlpha < 0.5) discard;',
      'if (reflectionClip > 0.5 && world.y < -0.12) discard;',
    ])
    expect(s).toContain('max(0.00034, 0.00115 * (1.0 - abs(dot(normal, sun))))')
    expect(s).toContain('float cmp = coord.z - bias')
    expect(s).toContain('textureLod(shadowMap, vec3(tap, cmp), 0.)')
  })

  it('按层依次画入同一深度缓冲，主视图恢复原始材质和清屏状态', () => {
    const light = new ShadowCamera(), scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera()
    const background = new THREE.Color(0x71819a)
    scene.background = background
    const passes: unknown[] = []
    const renderer = {
      info: { reset() {}, render: { calls: 0, triangles: 0 } }, autoClear: true,
      setRenderTarget() {}, clearDepth() { passes.push('clear') },
      render(scene: THREE.Scene, lens: THREE.Camera) {
        if (lens === light) {
          expect(scene.background).toBeNull()
          passes.push([light.layers.mask, scene.overrideMaterial?.type, this.autoClear])
        }
      },
    }
    const pixels: PixelRenderer = Object.assign(Object.create(PixelRenderer.prototype), {
      renderer, light, depth: new THREE.MeshDepthMaterial(), depthSway: swayDepthMaterial(),
      uniforms: { planes: { value: new THREE.Vector2() } },
    })
    const uniforms = gouache(0xffffff, 'leaves').uniforms
    pixels.draw(scene, camera, new THREE.Vector3(3, 183, 6), 180)
    expect(passes).toEqual(['clear', [2, 'MeshDepthMaterial', false], [4, 'ShaderMaterial', false]])
    expect(renderer.autoClear).toBe(true)
    expect(scene.overrideMaterial).toBeNull()
    expect(scene.background).toBe(background)
    expect([light.left, light.right, light.top, light.bottom, light.far]).toEqual([-52, 52, 52, -52, 420])
    expect(uniforms.subject.value.toArray()).toEqual([3, 180.95, 6])
    expect(uniforms.playerFootY.value).toBe(180)
    for (const b of layout.blockers.slice(0, -1)) {
      const p = { x: b.x, z: b.z + b.depth / 2 - .01, y: 0 }
      p.y = layout.walkingSurface(p.x, p.z)
      pixels.draw(scene, camera, new THREE.Vector3(p.x, p.y + 2.18, p.z), p.y, layout.standingRoof(p))
      expect(uniforms.standingRoof.value.toArray()).toEqual([b.x, b.z, b.width / 2 + 1.2, b.depth / 2 + 1.2])
      expect(layout.standingRoof({ ...p, y: b.y + 2.2 })).toEqual([0, 0, -1, -1])
    }
    pixels.draw(scene, camera, new THREE.Vector3(0, 12.18, 0))
    expect(uniforms.standingRoof.value.toArray()).toEqual([0, 0, -1, -1])
    expect(uniforms.playerFootY.value).toBeCloseTo(10)
  })
})

// tests/models.setup.mjs parses the ten production binaries through loadModels
// before this file. No fixture meshes, substitute skeletons or stubbed heights.
describe('四季六洲七浮庭实模总装', () => {
  let world: ReturnType<typeof buildWorld>, scene: THREE.Scene
  const treeNames = new Set(['SummerCamphorA', 'SummerCamphorB', 'WeepingSakura', 'AutumnMaple',
    'GoldenGinkgo', 'SugiCedar', 'BambooClump', 'CoastalPine'])
  const grasses = ['GrassTuftSoft', 'CloverPatch', 'MeadowGrass', 'DuneGrass', 'WatersideReeds', 'SusukiPlume']
  const groundCover = [...grasses, 'FallenLeaves']
  const dip = vi.fn(), player = new PlayerPhysics(), camera = new THREE.PerspectiveCamera()
  const update = (seconds: number, story: WorldStoryState = {}) =>
    world.update(player, seconds, camera, player, { worldStory: story })
  beforeAll(() => {
    world = buildWorld({ onOarDip: dip })
    scene = world.scene
    update(0)
  }, 30000)
  afterEach(() => { update(0) })
  afterAll(() => layout.registerTrunks([]))

  it('九幅地区画作各有可换贴图，墨墨换位也保留画作编号', () => {
    const art = scene.getObjectsByProperty('name', 'RegionalCanvas')
    expect(art).toHaveLength(9)
    const pictures = new Set<string>()
    for (const [index, root] of world.props.sketches.entries()) {
      const canvas = joint(root, 'RegionalCanvas') as THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial>
      expect(canvas.userData.easelIndex).toBe(index)
      const image = canvas.material.map!.image as { data: Uint8Array }
      pictures.add(image.data.join(','))
      expect(canvas.geometry.attributes.uv.count).toBe(4)
      // Probe the real canvas from the artist's side, including old GLB paint.
      root.updateWorldMatrix(true, true)
      const normal = new THREE.Vector3(0, 0, 1).transformDirection(canvas.matrixWorld)
      const eye = canvas.getWorldPosition(new THREE.Vector3()).addScaledVector(normal, 1)
      expect(new THREE.Raycaster(eye, normal.negate()).intersectObject(root)[0].object === canvas).toBe(true)
    }
    expect(pictures.size).toBe(9)
    update(1, { momoBrave: true })
    expect(joint(world.props.sketches[1], 'RegionalCanvas').userData.easelIndex).toBe(1)
  })


  const named = (name: string) => scene.getObjectsByProperty('name', name)
  it.each(SKY_ISLANDS_V3)('$id 的实模与多层碰撞面同心', s => {
    const island = named('SkyRuinIsland').find(o => o.userData.siteId === s.id)!
    expect(island.position.toArray()).toEqual([s.x, s.deckY, s.z])
    const bounds = new THREE.Box3().setFromObject(island)
    expect(bounds.min.y).toBeLessThan(s.deckY - 4)
    expect(bounds.max.y).toBeGreaterThanOrEqual(s.deckY - .1)
    expect(bounds.max.x - bounds.min.x).toBeGreaterThan(s.radius)
  })
  it.each(RESONANCE_CHIME_RINGS)('$id 实装铜环与触发体同心，网格非空', r => {
    const ring = named('ResonanceBellRing').find(o => o.userData.siteId === r.id)!
    expect(ring.position.toArray()).toEqual([r.x,r.y,r.z])
    const extent = new THREE.Box3().setFromObject(ring).getSize(new THREE.Vector3())
    expect(extent.y).toBeGreaterThan(r.radius)
    expect(Math.hypot(extent.x,extent.z)).toBeGreaterThan(r.radius)
  })
  it.each(HIDDEN_WIND_DEW_SITES)('$id 地图、拾取物、石堆、折纸风雀与烛火按距离显隐', site => {
    const i = HIDDEN_WIND_DEW_SITES.indexOf(site)
    const pickup = world.props.pickups[i]
    expect(pickup.site).toMatchObject({ id: site.id, x: site.x, z: site.z })
    expect(named('WindDewNook')[i].position.toArray()).toEqual([site.x,pickup.site.y-1.04,site.z])
    const clues = [named('Cairn')[i], named('OrigamiGuideBird')[i], named('DewCandle')[i]]
    const p = new PlayerPhysics(pickup.site)
    for (const d of [53, 51, 27, 25, 7, 5]) {
      p.x = site.x + d
      world.update(p, 10 + d / 100, camera, p, { rewards: new Set() })
      expect(clues.map(o=>o.visible)).toEqual([d<52,d<26,d<6])
    }
    world.update(p,11,camera,p,{rewards:new Set([site.id])})
    expect(clues.some(o=>o.visible)).toBe(false)
  })
  it('秘龛与船浪均没有旧光圈或船首白雾，浮岛、空环和鸟居数量正确', () => {
    for (const name of ['PlaningBowSpray','PuffFruitAura']) expect(named(name)).toHaveLength(0)
    expect(joint(scene,'ToriiAvenue').children).toHaveLength(36)
    expect(joint(scene,'SanctuaryTemple').position.y).toBe(460)
    expect(joint(scene,'SanctuaryBell').parent).toBeTruthy()
    for (const [name,count] of Object.entries({SkyRuinIsland:7,ResonanceBellRing:18,TimberPierModule:6,
      GinzanBathhouse:8,SilverWaterfall:16,SnowMonkey:4,OrigamiGuideBird:26,SkyKoiSpirit:2,PuffFruit:24,
      CC0_GinzanGasLamp:18,CC0_JuhyoSnowPine:60,PetalWheel:2,GasshoWatermill:6,MirrorCauseway:1,MirrorWaterFilm:1}))
      expect(named(name),name).toHaveLength(count)
  })
  it.each(docks)('$id 港呼船铃和码头在海面层可用', d=>{
    const node=named('DockBell').find(o=>o.position.x===d.bell.x)!
    expect(node.position.toArray()).toEqual([d.bell.x,d.bell.y,d.bell.z])
    for(let z=d.start; z<=d.end; z+=.5)
      expect(archipelago.walkingSurface(d.x,z,archipelago.DECK)).toBeCloseTo(archipelago.DECK)
    expect(archipelago.navigable(d.berth.x,d.berth.z,Math.PI)).toBe(true)
  })
  it.each(MEGA_BRIDGES)('$name 桥身贯通两岸，中段留出通航高度', b=>{
    const bridge = joint(scene,b.name)
    const bounds=new THREE.Box3().setFromObject(bridge)
    expect(bounds.max.y).toBeGreaterThanOrEqual(b.deckBaseY+b.archRise-.2)
    for (const p of [b.from,b.to]) {
      expect(p.x).toBeGreaterThanOrEqual(bounds.min.x-1)
      expect(p.z).toBeLessThanOrEqual(bounds.max.z+1)
    }
  })
  it('镜海道水膜贴合石路，鸟居跨越水道', ()=>{
    const g=MIRROR_CAUSEWAY.torii
    expect(joint(scene,'GreatSeaTorii').position.toArray()).toEqual([g.x,0,g.z])
    const film=new THREE.Box3().setFromObject(joint(scene,'MirrorWaterFilm'))
    expect(film.max.z-film.min.z).toBeGreaterThan(340)
    expect(film.max.y).toBeCloseTo(MIRROR_CAUSEWAY.waterFilmY,1)
    expect(archipelago.navigable(g.x,g.z+3,Math.PI/2)).toBe(true)
  })
  it('春洲风车唤醒后加速，雪猴浮水，两条云鲤与物理轨迹同步', ()=>{
    const monkey=joint(scene,'SnowMonkey'), a=monkey.position.y
    update(1)
    expect(monkey.position.y).not.toBe(a)
    expect(joint(scene,'PetalWheel').rotation.z).toBeCloseTo(.33)
    const p = new PlayerPhysics()
    p.awake.add('flower-1')
    world.update(p,2,camera,p)
    expect(joint(scene,'PetalWheel').rotation.z).toBeCloseTo(2.42)
    for (const [i,orbit] of SKY_KOI_ORBITS.entries()) {
      const pose=sampleSkyKoiPose(orbit,2)
      expect(named('SkyKoiSpirit')[i].position.toArray()).toEqual([pose.x,pose.y,pose.z])
    }
  })
  it('开尔文波纹按船速注入海面法线，尾迹转向停船后自然衰减', ()=>{
    const sea=joint(scene,'Sea') as THREE.Mesh<THREE.BufferGeometry,THREE.ShaderMaterial>
    const {fragmentShader,uniforms:u}=sea.material
    expect(fragmentShader).toContain('vec2 kelvin')
    expect(fragmentShader).toContain('slope+=envelope')
    expect(u.trail.value).toHaveLength(33)
    const p=new PlayerPhysics()
    Object.assign(p.boat,{x:-800,z:1240,speed:24,yaw:Math.PI/2,underway:true})
    for (let i=0;i<=60;i++){ p.boat.x+=.4; world.update(p,20+i/60,camera,p) }
    expect(u.vessel.value.x).toBeCloseTo(p.boat.x)
    expect(u.vessel.value.z).toBeCloseTo(1)
    expect(u.sternWake.value.x).toBeGreaterThan(.7)
    expect(u.sternWake.value.y).toBeGreaterThan(.5)
    p.boat.speed=0
    world.update(p,21.1,camera,p)
    expect(u.sternWake.value.x).toBeGreaterThan(0)
    for(let i=2;i<=35;i++) world.update(p,21+i/10,camera,p)
    expect(u.sternWake.value.x).toBeCloseTo(0)
  })
  it.each(Object.entries({WeepingSakura:700,SummerCamphorA:450,GoldenGinkgo:300,AutumnMaple:450,
    SugiCedar:1300,CoastalPine:250,HydrangeaBush:25,FallenLeaves:120,GrassTuftSoft:240,Sunflower:400,TeaHedge:180}))
    ('%s 实例矩阵可逆、有界、无坏索引，远近景保持完整', (name,minimum)=>{
      const meshes=named(name).filter((o):o is THREE.InstancedMesh=>o instanceof THREE.InstancedMesh)
      const m=new THREE.Matrix4()
      let count=0
      for(const mesh of meshes) {
        for(let i=0;i<mesh.count;i++){
          mesh.getMatrixAt(i,m)
          if (!m.elements.every(Number.isFinite) || !m.determinant()) throw Error(name+' '+i)
          count++
        }
        if (groundCover.includes(name)) expect(mesh.castShadow).toBe(false)
        if (treeNames.has(name)) expect(mesh.geometry.attributes.position.count).toBeGreaterThan(20)
      }
      expect(count).toBeGreaterThanOrEqual(minimum)
      const g=meshes[0].geometry
      expect(components(g).flat().length).toBe(g.attributes.position.count)
      expect(Math.max(...g.index!.array)).toBeLessThan(g.attributes.position.count)
    })
  it('墨墨挥袖与转身的完整旋转包络均避开栏柱和换位后的画架', () => {
    vi.stubGlobal('document', { createElement: () => ({ style: {} }), getElementById: () => ({ append() {} }) })
    vi.stubGlobal('localStorage', { getItem: () => null })
    try {
      const stage = new THREE.Scene(), p = new PlayerPhysics(), j = new Expedition(p)
      j.quests.momoBrave = true
      update(0, j.quests)
      scene.updateMatrixWorld(true)
      const animate = islanders(stage, j), site = layout.braveMomo
      const deck = joint(scene, 'CliffLookout_Pigment') as THREE.Mesh
      const pos = deck.geometry.attributes.position, v = new THREE.Vector3()
      const boxes = components(deck.geometry).map(indices => {
        const box = new THREE.Box3()
        for (const i of indices) box.expandByPoint(v.fromBufferAttribute(pos, i).applyMatrix4(deck.matrixWorld))
        return box
      }).filter(box => box.max.y > site.y + .01)
      expect(boxes.length).toBeGreaterThan(8)
      boxes.push(new THREE.Box3().setFromObject(world.props.sketches[1], true))
      // Each obstacle is enclosed by a box. A disc containing the projection
      // of every moving vertex also encloses every triangle at ANY facing.
      const clearance = Math.min(...boxes.map(box => Math.hypot(
        site.x - layout.clamp(site.x, box.min.x, box.max.x), site.z - layout.clamp(site.z, box.min.z, box.max.z))))
      let reach = 0, vertices = 0
      for (let frame = 0; frame <= 132; frame++) {
        const a = Math.PI * frame / 33
        p.x = frame === 0 ? 160.8 : frame === 1 ? 159 : site.x + 1.4 * Math.cos(a)
        p.z = frame === 0 ? -156.8 : frame === 1 ? -156.2 : site.z + 1.4 * Math.sin(a)
        p.y = site.y
        if (frame < 2) expect(layout.obstructed(p.x, p.y, p.z)).toBe(false)
        animate(p, frame / 20, camera, site, false)
        const momo = joint(stage, 'Momo')
        momo.updateMatrixWorld(true)
        momo.traverseVisible(mesh => {
          if (!(mesh instanceof THREE.Mesh)) return
          const attr = mesh.geometry.attributes.position
          for (let i = 0; i < attr.count; i++) {
            v.fromBufferAttribute(attr, i).applyMatrix4(mesh.matrixWorld)
            reach = Math.max(reach, layout.distance(site, v))
            vertices++
          }
        })
      }
      console.info('墨墨全向顶点复核、最大半径、最小设施距离、余量', vertices, reach, clearance, clearance - reach)
      expect(vertices).toBeGreaterThan(1000000)
      expect(clearance - reach).toBeGreaterThan(.03)
    } finally { vi.unstubAllGlobals() }
  })

  it('旋风花从激活到两次跨周，逐微步核算花托、茎与花芯的全部顶点和三角边', () => {
    const flower = world.factory.pinwheel()
    const stem = joint(flower.root, 'PinwheelStem_Pigment') as THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>
    const g = stem.geometry, label = g.attributes.rotorPart, parts = components(g)
    const { sample, stats } = motionProbe(g)
    expect(stem.material.vertexShader).toContain('if (rotorPart > .5)')
    expect(stem.material.vertexShader).toContain('mat2(cos(spin), -sin(spin), sin(spin), cos(spin))')
    expect(parts.filter(part => label.getX(part[0]) === 1)).toHaveLength(11)
    for (const part of parts) {
      const top = part.some(i => g.attributes.position.getY(i) > 1.15)
      expect(part.every(i => label.getX(i) === Number(top))).toBe(true)
    }
    let previous = 0, wraps = 0
    const up = new THREE.Vector3(0, 1, 0)
    for (let frame = 0; frame <= 600; frame++) {
      flower.update(frame / 120, frame > 0)
      flower.root.updateMatrixWorld()
      const angle = stem.material.uniforms.spin.value
      expect(angle).toBe(flower.rotor.rotation.y)
      if (angle < previous) wraps++
      previous = angle
      sample((v, i) => {
        if (label.getX(i)) v.applyAxisAngle(up, angle)
        v.applyMatrix4(stem.matrixWorld)
      })
    }
    console.info('旋风花跨周次数、最大微步位移 (m)、最大边长形变率', wraps, stats.step, stats.strain)
    expect(wraps).toBeGreaterThanOrEqual(2)
    expect(stats.step).toBeLessThan(.015)
    expect(stats.strain).toBeLessThan(.03)
  })

  it('三枚横风铃分挂点刚性摆动，斜撑和木架静止，纸片下缘可弯曲', () => {
    const mesh = joint(world.props.chimes[0], 'ChimeStand_Pigment') as THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>
    const g = mesh.geometry, p = g.attributes.position, tag = g.attributes.chimePart
    const { sample, stats, pose } = motionProbe(g, i => tag.getZ(i) !== 2)
    const pivots = [new Set<number>(), new Set<number>(), new Set<number>()]
    expect(mesh.material.vertexShader).toContain('if (chimePart.z > 1.5)')
    expect(mesh.material.vertexShader).toContain('transformed.yz = roll * transformed.yz')
    for (const part of components(g)) {
      const label = new THREE.Vector3().fromBufferAttribute(tag, part[0])
      expect(part.every(i => tag.getX(i) === label.x && tag.getY(i) === label.y && tag.getZ(i) === label.z)).toBe(true)
      pivots[label.z].add(label.x)
      if (part.some(i => Math.abs(p.getX(i)) >= 1.16 || p.getY(i) > 3.16)) expect(label.z).toBe(0)
      if (label.z) expect(label.y).toBeCloseTo(3.12)
    }
    expect(pivots.map(set => set.size)).toEqual([1, 3, 3])
    for (const i of [7176, 7216]) {
      expect(tag.getX(i)).toBeCloseTo(-.808)
      expect(tag.getZ(i)).toBe(1)
    }
    const hiker = new PlayerPhysics()
    hiker.awake.add(winds[0].id)
    const axisX = new THREE.Vector3(1, 0, 0), axisZ = new THREE.Vector3(0, 0, 1)
    const original = new THREE.Vector3()
    let frameMotion = 0, ringMotion = 0
    for (const seconds of [0, .12, .31, .6, .85, 1, 1.5, 2.15]) {
      world.update(hiker, seconds, camera, hiker)
      const uniforms = mesh.material.uniforms, time = uniforms.time.value, ringing = uniforms.ringing.value
      expect(ringing).toBe(1)
      expect(time).toBe(seconds)
      sample((v, i) => {
        const pivot = tag.getX(i), hook = tag.getY(i), kind = tag.getZ(i)
        if (!kind) return
        const swing = (.028 + .21 * ringing) * Math.sin(time * 5.8 + pivot * 2.3) + uniforms.breeze.value.x * .052
        const pitch = (.035 + .12 * ringing) * Math.sin(time * 4.1 + pivot)
        if (kind === 2) {
          const mid = pivot < 0 ? 1.77 : pivot > 0 ? 1.87 : 1.38
          const bend = THREE.MathUtils.smoothstep(mid - v.y, 0, pivot === 0 ? .42 : .26)
          v.z += (.013 + .042 * ringing) * bend * Math.sin(time * 9.2 + pivot)
        }
        v.set(v.x - pivot, v.y - hook, v.z).applyAxisAngle(axisZ, swing).applyAxisAngle(axisX, -pitch)
        v.set(v.x + pivot, v.y + hook, v.z)
      })
      for (let i = 0; i < p.count; i++) if (!tag.getZ(i))
        frameMotion = Math.max(frameMotion, pose[i].distanceTo(original.fromBufferAttribute(p, i)))
      ringMotion = Math.max(ringMotion, pose[7176].distanceTo(original.fromBufferAttribute(p, 7176)))
    }
    console.info('横风铃木架位移 (m)、铜环位移 (m)、刚性边最大形变率', frameMotion, ringMotion, stats.strain)
    expect(frameMotion).toBe(0)
    expect(ringMotion).toBeGreaterThan(.05)
    expect(stats.strain).toBeLessThan(.02)
    update(0)
  })

  it('十六位岛民的根节点统一退出镜像', () => {
    const residents = new THREE.Scene()
    vi.stubGlobal('document', { createElement: () => ({ style: {} }), getElementById: () => ({ append() {} }) })
    try {
      islanders(residents)
      expect(residents.children).toHaveLength(16)
      expect(residents.children.every(o => o.userData.noReflect)).toBe(true)
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('出生与云顶远眺的 16:9 视锥内核算植被三角形', () => {
    const batches = scene.children.filter((o): o is THREE.InstancedMesh => o instanceof THREE.InstancedMesh && !!o.userData.island)
    // Compare identical positions and frusta with the previous LOD policy.
    // Count every old non-degenerate face, including coincident triangles.
    const costs = new Map<string, { full: number; far: number; tree: boolean }>()
    for (const mesh of batches) {
      if (costs.has(mesh.name)) continue
      const tree = (mesh.material as THREE.ShaderMaterial).defines.CAMERA_OCCLUDER === 1
      const step = tree ? .66 : mesh.name === 'LayeredCliffRock' ? .36 : mesh.name === 'MeadowGrass' ? .075 : .2
      const g = (model('flora', mesh.name) as THREE.Mesh).geometry, p = g.attributes.position, uv = g.attributes.uv
      const cells = Array.from({ length: p.count }, (_, i) => {
        const y = p.getY(i)
        return [Math.floor(p.getX(i) / step), Math.floor(p.getZ(i) / step), Math.floor(uv.getX(i) / 32),
          y < 0 ? -1 : y <= .65 ? Math.floor(y / step) : 1 + Math.floor(.65 / step) + Math.floor((y - .65) / step)].join(',')
      })
      const index = g.index!.array
      let far = 0
      for (let i = 0; i < index.length; i += 3) {
        const a = cells[index[i]], b = cells[index[i + 1]], c = cells[index[i + 2]]
        if (a !== b && b !== c && c !== a) far++
      }
      costs.set(mesh.name, { tree, full: index.length / 3, far: far || index.length / 3 })
    }
    const rig = new CameraRig()
    rig.update(new PlayerPhysics(), 1)
    const lens = rig.camera
    lens.aspect = 1920 / 1080
    lens.updateProjectionMatrix()
    for (const site of ['出生', '云顶']) {
      if (site === '云顶') {
        lens.position.copy(buildings.tower).add(new THREE.Vector3(0, 5, -8))
        lens.lookAt(0, 15, 100)
      }
      lens.updateMatrixWorld()
      const view = new THREE.Frustum().setFromProjectionMatrix(new THREE.Matrix4().multiplyMatrices(lens.projectionMatrix, lens.matrixWorldInverse))
      camera.position.copy(lens.position)
      update(.07)
      let former = 0, now = 0
      for (const mesh of batches) {
        const bounds = mesh.boundingSphere!
        if (!view.intersectsSphere(bounds)) continue
        const gap = camera.position.distanceTo(bounds.center) - bounds.radius
        const { tree, full, far } = costs.get(mesh.name)!
        if (tree || mesh.name === 'LayeredCliffRock' || gap < (mesh.name === 'MeadowGrass' ? 145 : 330))
          // Compare the same 150 m rock / 130 m crown fidelity on both paths.
          former += (gap <= (tree ? 155 : /Rock$/.test(mesh.name) ? 150 : /Hedge|Bush|Shrub/.test(mesh.name) ? 130 : 85)
            ? full : far) * mesh.count
        if (mesh.visible) now += mesh.geometry.index!.count / 3 * mesh.count
      }
      process.stdout.write(`${site}视锥植被面数 ${former} → ${now}，减少 ${((1 - now / former) * 100).toFixed(1)}%\n`)
      expect(now).toBeLessThan(former * .6)
    }
    camera.position.set(0, 0, 0)
    update(.08)
  })

  it('邮便舍四坡与汤宿上下层逐点对照实际三角面，回望屋脊时包围盒包含低檐', () => {
    const ray = new THREE.Raycaster(), down = new THREE.Vector3(0, -1, 0)
    let error = 0, samples = 0
    for (const key of ['post', 'ryokan'] as const) {
      const site = buildings[key], mesh = joint(scene, houseModels[key])
      const house = layout.blockers.find(b => b.x === site.x)!
      mesh.updateWorldMatrix(true, true)
      for (let i = -10; i <= 10; i++) for (let k = -6; k <= 6; k++) {
        const x = site.x + i * house.width * .0499, z = site.z + k * house.depth * .083
        ray.set(new THREE.Vector3(x, site.y + 15, z), down)
        const y = ray.intersectObject(mesh)[0].point.y
        const [cx, cz, w, d] = layout.standingRoof({ x, y, z })
        expect(Math.abs(site.x - cx) <= w && Math.abs(site.z - cz) <= d).toBe(true)
        error = Math.max(error, Math.abs(y - layout.walkingSurface(x, z)))
        samples++
      }
    }
    console.info('屋顶采样与最大误差（米）', samples, error)
    expect(error).toBeLessThan(.08)
  }, 20000)

  it('六灯、七椅、水轮及海蚀拱顶有高度限制，船和低飞可通过', () => {
    for (const p of [layout.breakwater, ...lanterns, ...benches, waterwheel]) {
      expect(layout.obstructed(p.x, p.y, p.z)).toBe(true)
      expect(layout.obstructed(p.x, p.y + 6, p.z)).toBe(false)
    }
    for (const y of [0, 7.5, 7.55, 11, 13.2, 13.21]) {
      expect(layout.obstructed(seaArch.x, y, seaArch.z)).toBe(y >= 7.55 && y <= 13.2)
    }
    expect(layout.navigable(seaArch.x, seaArch.z)).toBe(true)
    expect(layout.obstructed(seaArch.x, 10, seaArch.z + 6)).toBe(false)
  })

  it('低速桨叶真实起落并成对滴水，高速平收，倒船恢复划行', () => {
    const boat = world.skiff
    const left = joint(boat, 'OarL') as THREE.Mesh, right = joint(boat, 'OarR') as THREE.Mesh
    const cloth = joint(boat, 'SailCloth') as THREE.Mesh, mast = joint(boat, 'SailMast')
    const point = new THREE.Vector3()
    function bottom(oar: THREE.Mesh) {
      oar.updateMatrix()
      const p = oar.geometry.attributes.position
      let y = Infinity
      for (let i = 0; i < p.count; i++) y = Math.min(y, point.fromBufferAttribute(p, i).applyMatrix4(oar.matrix).y)
      return y
    }
    player.boat.underway = true
    player.boat.speed = 4
    let low = Infinity, high = -Infinity, spray = 0
    for (let i = 1; i <= 180; i++) {
      update(.37 + i / 60)
      if (i < 65) continue
      const bottomL = bottom(left)
      expect(bottomL).toBeCloseTo(bottom(right), 4)
      low = Math.min(low, bottomL)
      high = Math.max(high, bottomL)
      for (const name of ['DripL', 'DripR']) if (joint(boat, name).visible) spray++
    }
    expect(low).toBeLessThan(-.19)
    expect(high).toBeGreaterThan(.2)
    expect(spray).toBeGreaterThan(0)
    expect(dip.mock.calls.length).toBeGreaterThan(0)
    expect(dip.mock.calls.length).toBeLessThan(4)
    expect(cloth.scale.y).toBeLessThan(.72)
    expect(cloth.morphTargetInfluences![0]).toBeCloseTo(1)
    const dips = dip.mock.calls.length
    player.boat.rowingTime = 3
    player.boat.speed = 6.5
    for (let i = 1; i <= 110; i++) {
      const old = left.quaternion.clone()
      update(3.37 + i / 60)
      expect(old.angleTo(left.quaternion)).toBeLessThan(.24)
    }
    expect(bottom(left)).toBeGreaterThan(1)
    expect(bottom(right)).toBeGreaterThan(1)
    expect(cloth.scale.y).toBeGreaterThan(.98)
    expect(cloth.morphTargetInfluences![0]).toBeCloseTo(0)
    const pose = left.quaternion.clone(), yaw = mast.rotation.y, billow = cloth.scale.z
    update(6)
    expect(left.quaternion.angleTo(pose)).toBeLessThan(.001)
    expect(mast.rotation.y).not.toBeCloseTo(yaw, 3)
    expect(cloth.scale.z).not.toBeCloseTo(billow, 3)
    expect(dip).toHaveBeenCalledTimes(dips)
    player.boat.speed = -7
    for (let i = 1; i <= 160; i++) update(6 + i / 60)
    expect(dip.mock.calls.length).toBeGreaterThan(dips)
    expect(left.quaternion.angleTo(pose)).toBeGreaterThan(.3)
    player.boat.underway = false
    update(10)
    expect(joint(boat, 'DripL').visible).toBe(false)
  })

  it('旋风花、横风、笛声和拾果按状态切换，风带与光羽不参与镜像', () => {
    const bud = world.props.buds[0], chime = world.props.chimes[0], fruit = world.props.pickups[0]
    const hiker = new PlayerPhysics(fruit.site), rewards = new Set<string>()
    const advance = (seconds: number) => world.update(hiker, seconds, camera, hiker, { rewards })
    const petals = joint(scene, 'WindPetals') as THREE.InstancedMesh
    const ribbons = world.windRings, matrix = new THREE.Matrix4()
    expect(scene.getObjectByName('WindRings')).toBeUndefined()
    expect(ribbons.geometry).not.toBeInstanceOf(THREE.RingGeometry)
    expect(ribbons.geometry.index!.count).toBeGreaterThan(600)
    for (const mesh of [petals, ribbons, joint(scene, 'FlowerVortex')])
      expect(mesh.userData.noReflect).toBe(true)
    advance(20)
    expect(ribbons.count).toBe(0)
    hiker.awake.add(bud.site.id)
    advance(20.1)
    expect(ribbons.count).toBe(3)
    expect(petals.count).toBe(21)
    ribbons.getMatrixAt(0, matrix)
    expect(matrix.elements[5]).toBeCloseTo(hiker.flowerLift(bud.site))
    expect(joint(scene, 'FlowerVortex').visible).toBe(true)
    const bronze = joint(chime, 'ChimeStand_Pigment') as THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>
    expect(bronze.material.uniforms.ringing.value).toBe(0)
    hiker.awake.add(winds[0].id)
    advance(20.2)
    expect(bronze.material.uniforms.ringing.value).toBe(1)
    expect(ribbons.count).toBe(6)
    ribbons.getMatrixAt(3, matrix)
    expect(new THREE.Vector3(0, 0, 1).applyMatrix4(matrix).x).toBeCloseTo(winds[0].to.x, 3)
    hiker.song = 1
    advance(20.3)
    expect(ribbons.count).toBe(9)
    expect(fruit.root.children.some(node => node instanceof THREE.Mesh && node.geometry instanceof THREE.RingGeometry)).toBe(false)
    const start = fruit.root.position.clone()
    rewards.add(fruit.site.id)
    advance(20.4)
    expect(fruit.root.visible).toBe(true)
    expect(fruit.root.position.distanceTo(start)).toBeCloseTo(0)
    advance(20.725)
    expect(fruit.progress).toBeCloseTo(.5)
    expect(fruit.root.position.distanceTo(start)).toBeGreaterThan(.2)
    hiker.x += 1.2
    advance(21)
    expect(fruit.root.position.distanceTo(new THREE.Vector3(hiker.x, hiker.y + .95, hiker.z))).toBeLessThan(.23)
    advance(21.06)
    expect(fruit.root.visible).toBe(false)
    update(21.2)
    expect(ribbons.visible || petals.visible).toBe(false)
    advance(21.3)
    rewards.clear()
    advance(21.4)
    expect(fruit.root.scale.x).toBeGreaterThan(0)
    hiker.song = 0
    hiker.awake.clear()
    update(21.5)
  })

  it('墨墨未鼓起勇气下山前旅舍墙不提前挂画，完成后仅按实际写生集动态展示', () => {
    const wall = scene.getObjectByName('MomoSeasonPostcards')!
    expect(wall).toBeTruthy()
    const prints = scene.getObjectsByProperty('name', 'MomoPostcard') as THREE.Mesh[]
    expect(prints).toHaveLength(9)
    const nearInn = Object.assign(new PlayerPhysics(), { x: buildings.inn.x, y: buildings.inn.y, z: buildings.inn.z + 6 })
    const allNine = new Set(archipelago.easels.map(e => e.name))

    // Before momoBrave: even if all 9 postcards are painted, the inn wall stays completely bare
    world.update(nearInn, 22, camera, nearInn, { worldStory: { momoBrave: false }, postcards: allNine })
    expect(wall.visible).toBe(false)
    expect(prints.filter(m => m.visible)).toHaveLength(0)

    // After momoBrave, with 0 postcards: still hidden (no empty blank boards)
    world.update(nearInn, 22.2, camera, nearInn, { worldStory: { momoBrave: true }, postcards: new Set() })
    expect(wall.visible).toBe(false)
    expect(prints.filter(m => m.visible)).toHaveLength(0)

    // After momoBrave, with 3 specific postcards: only those 3 cards & canvases appear
    const subset = new Set([archipelago.easels[0].name, archipelago.easels[3].name, archipelago.easels[8].name])
    world.update(nearInn, 22.4, camera, nearInn, { worldStory: { momoBrave: true }, postcards: subset })
    expect(wall.visible).toBe(true)
    expect(prints.filter(m => m.visible).map(m => m.userData.postcard).sort()).toEqual([...subset].sort())

    // After momoBrave, with all 9 postcards: full gallery of 9 appears
    world.update(nearInn, 22.6, camera, nearInn, { worldStory: { momoBrave: true }, postcards: allNine })
    expect(wall.visible).toBe(true)
    expect(prints.filter(m => m.visible)).toHaveLength(9)
  })

})
