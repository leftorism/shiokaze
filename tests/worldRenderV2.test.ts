import * as THREE from 'three'
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { houseModels, joint, model } from '../src/render/models'
import { gouache, PixelRenderer, ShadowCamera, swayDepthMaterial } from '../src/render/pixelRenderer'
import { idle, PlayerPhysics, STEP } from '../src/player/playerPhysics'
import { sugarGliderAvatar } from '../src/player/sugarGliderAvatar'
import { Expedition } from '../src/game/expedition'
import { CameraRig } from '../src/player/cameraRig'
import { islanders } from '../src/entities/npcs'
import { buildWorld, type WorldStoryState } from '../src/world/worldBuilder'
import { sampleEcology } from '../src/world/ecologyField'
import { distantFlora } from '../src/world/glbSceneUpgrade'
import { seaEncounters } from '../src/world/expansionScene'
import * as archipelago from '../src/world/archipelagoV2'
import * as terrain from '../src/world/islandTerrain'
import * as layout from '../src/world/islandLayout'
import {
  benches, buildings, cliffLedges, docks, easels, flightHill, flowers, islandIds, islands, lanterns, seaArch, seaArchPillars,
  signs, sunflowerMeadow, terrainHeight, travelers, validateGrounding, waterfallTiers, waterwheel, winds,
} from '../src/world/archipelagoV2'

const arch = archipelago as Record<string, any>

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

// tests/models.setup.mjs parses the nine production binaries through loadModels
// before this file. No fixture meshes, substitute skeletons or stubbed heights.
describe('五倍群岛实模总装', () => {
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

  it('八幅地区画作各有可换贴图，墨墨换位也保留画作编号', () => {
    const art = scene.getObjectsByProperty('name', 'RegionalCanvas')
    expect(art).toHaveLength(8)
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
    expect(pictures.size).toBe(8)
    update(1, { momoBrave: true })
    expect(joint(world.props.sketches[1], 'RegionalCanvas').userData.easelIndex).toBe(1)
  })

  it('港口三铃横梁高于邮记视线，值班亭地板无草，双拱脚带潮沫', () => {
    update(1, { liyinChimes: true })
    scene.updateMatrixWorld(true)
    const gate = joint(scene, 'LiyinChimes'), beam = joint(gate, 'PierLintel')
    expect(gate.visible).toBe(true)
    expect(joint(gate, 'PierGateJoinery').children.length).toBeGreaterThan(2)
    const lowerEdge = new THREE.Box3().setFromObject(beam).min.y
    const post = buildings.post, pier = docks[0]
    for (let z = pier.start + .5; z <= pier.end; z += .5) {
      const t = (z - pier.start) / (z - post.z - 3.046)
      for (const eye of [layout.DECK, layout.DECK + 2.18, layout.DECK + 5]) {
        const top = layout.mix(eye, post.y + 4.313 + .4 * .955, t)
        expect(lowerEdge - top).toBeGreaterThan(.35)
      }
    }
    const hut = joint(scene, 'KeeperWatchHut')
    expect(joint(hut, 'KeeperOilLamp')).toBeInstanceOf(THREE.Mesh)
    const deck = new THREE.Box3().setFromObject(joint(hut, 'KeeperDeck'))
    const m = new THREE.Matrix4(), v = new THREE.Vector3()
    scene.traverse(mesh => {
      if (!(mesh instanceof THREE.InstancedMesh) || !groundCover.includes(mesh.name)) return
      for (let i = 0; i < mesh.count; i++) {
        mesh.getMatrixAt(i, m)
        v.setFromMatrixPosition(m.premultiply(mesh.matrixWorld))
        if (deck.containsPoint(v)) throw Error(mesh.name + ' inside keeper deck at ' + v.toArray())
      }
    })
    expect(scene.getObjectsByProperty('name', 'IntertidalBasalt')).toHaveLength(2)
    const surf = scene.getObjectsByProperty('name', 'ArchBackwash')
    expect(surf).toHaveLength(2)
    const radius = surf[0].scale.x
    update(2)
    expect(surf[0].scale.x).not.toBeCloseTo(radius, 3)
    expect(layout.navigable(seaArch.x, seaArch.z)).toBe(true)
  })

  it('六面攀岩石纹避开抓握线，实装山路通向果实和云顶地藏', () => {
    const veins = scene.getObjectsByProperty('name', 'CliffStrata')
    expect(veins.map(o => o.userData.ledge)).toEqual(cliffLedges.map(l => l.label))
    for (const face of veins) {
      let left = 0, right = 0
      const m = new THREE.Matrix4(), v = new THREE.Vector3()
      for (const child of face.children) {
        const mesh = child as THREE.InstancedMesh, p = mesh.geometry.attributes.position
        for (let j = 0; j < mesh.count; j++) {
          mesh.getMatrixAt(j, m)
          for (let i = 0; i < p.count; i++) {
            v.fromBufferAttribute(p, i).applyMatrix4(m)
            if (Math.abs(v.x) < .26) throw Error(face.userData.ledge + ' hold clearance')
          }
          if (m.elements[12] > 0) right++
          else left++
        }
      }
      expect(Math.min(left, right), face.userData.ledge).toBeGreaterThan(10)
    }
    for (const name of ['CeladonPilgrimagePath', 'MeadowMossWall', 'SummitShimenawa', 'PostalDoorstep'])
      expect(joint(scene, name).children.length).toBeGreaterThan(0)
    expect(scene.getObjectsByProperty('name', 'Jizo').some(o => layout.distance(o.position, layout.summitJizo) < .1)).toBe(true)
    expect(world.props.pickups).toHaveLength(layout.worldFruitSites.length)
    for (const [i, item] of world.props.pickups.entries()) {
      expect(item.site).toBe(layout.worldFruitSites[i])
      const { x, y, z, id } = item.site
      expect(layout.obstructed(x, y, z), id).toBe(false)
      expect(layout.safeFooting(x, layout.walkingSurface(x, z, y), z), id).toBe(true)
    }
    for (let x = 35; x <= 68; x += .1) {
      const y = layout.walkingSurface(x, 9.5)
      expect(layout.obstructed(x, y, 9.5)).toBe(false)
      expect(y).toBeGreaterThan(9.79)
      expect(y).toBeLessThan(10.3)
    }
  })

  it('灯台岛四个方向都有层岩和苔石，护栏以内可全程走通', () => {
    const center = islands.reef, m = new THREE.Matrix4(), p = new THREE.Vector3()
    for (const name of ['LayeredCliffRock', 'MossRock']) {
      const quadrants = [0, 0, 0, 0]
      for (const node of scene.getObjectsByProperty('name', name)) {
        if (!(node instanceof THREE.InstancedMesh)) continue
        for (let i = 0; i < node.count; i++) {
          node.getMatrixAt(i, m)
          p.setFromMatrixPosition(m.premultiply(node.matrixWorld))
          if (layout.distance(center, p) > 25 || p.y < 2) continue
          const a = Math.atan2(p.x - center.x, p.z - center.z)
          quadrants[(Math.round(a * 2 / Math.PI) + 4) % 4]++
        }
      }
      expect(Math.min(...quadrants), name + quadrants).toBeGreaterThan(1)
    }
    for (const { x, y, z } of layout.reefStairs) {
      expect(layout.obstructed(x, y, z)).toBe(false)
      expect(layout.walkingSurface(x, z)).toBeCloseTo(y, 5)
    }
  })

  it('杉木岭静坐后山雀跳近，航道有飞鱼和漂花，荷叶边缘都留出弹跳区', () => {
    const b = benches[4], hiker = new PlayerPhysics(b)
    hiker.y = b.y + .52
    const bird = scene.getObjectsByProperty('name', 'ShimaEnaga').find(o => o.userData.bench === b.name)!
    const gap = () => layout.distance(bird.position, b)
    world.update(hiker, 1, camera, b)
    const from = gap()
    expect(from).toBeLessThanOrEqual(3.2)
    for (let i = 1; i <= 180; i++) world.update(hiker, 1 + i / 60, camera, b)
    expect(gap()).toBeLessThan(from - .8)
    const pads = scene.getObjectsByProperty('name', 'LotusMargin')
    expect(pads.map(o => o.userData.pad)).toEqual(layout.lotusPads.map(p => p.id))
    expect(pads.every(o => o.children.length > 0)).toBe(true)
    const fish = joint(scene, 'FlyingFish') as THREE.InstancedMesh
    const petals = joint(scene, 'SeaLanePetals') as THREE.InstancedMesh
    const m = new THREE.Matrix4()
    expect(new Set(seaEncounters.map(p => p.label)).size).toBe(4)
    for (const [i, p] of seaEncounters.entries()) {
      const time = 12 - i * 1.37
      world.update(hiker, time + .05, camera, p)
      expect(petals.count).toBeGreaterThan(0)
      expect(fish.count).toBeGreaterThan(0)
      fish.getMatrixAt(0, m)
      expect(m.elements[13]).toBeLessThan(.4)
      world.update(hiker, time + .58, camera, p)
      fish.getMatrixAt(0, m)
      expect(m.elements[13]).toBeGreaterThan(1.4)
      expect(terrainHeight(m.elements[12], m.elements[14])).toBeLessThan(0)
    }
  })

  it('外岛实模的风翼、五铃、足汤蒸汽和拾读物随场景更新', () => {
    for (const name of ['WindmillTower', 'SandSketchMat', 'TideOrgan', 'KeeperWatchHut', 'BronzeTelescope', 'DriftBottle', 'GullPerch',
      'CoastalFootbath', 'FootbathMist', 'SummerEmaRack', 'SweetPotatoCamp', 'DeepSeaFishingPlatform'])
      expect(!!scene.getObjectByName(name), name).toBe(true)
    const blades = joint(scene, 'WindmillSails')
    const bells = joint(scene, 'GlassChimeGallery').getObjectsByProperty('name', 'EdoChime')
    expect(bells.length).toBe(5)
    update(1)
    const angle = blades.rotation.z
    world.ringGallery(1.5)
    world.update(player, 1.64, camera, layout.islandStops.bath)
    expect(Math.abs(blades.rotation.z - angle)).toBeGreaterThan(.01)
    expect(joint(scene, 'FootbathMist').visible).toBe(true)
    const swing = bells[0].rotation.z
    update(6)
    expect(Math.abs(swing - bells[0].rotation.z)).toBeGreaterThan(.15)
    expect(joint(scene, 'FootbathMist').visible).toBe(false)
    expect(scene.getObjectsByProperty('name', 'FishingSkiff').length).toBe(layout.fishingBerths.length)
    for (const name of ['BambooClump', 'WeepingSakura']) {
      const site = name === 'BambooClump' ? layout.terraces.prayer : layout.terraces.sakura
      const m = new THREE.Matrix4()
      let count = 0
      for (const node of scene.children) if (node instanceof THREE.InstancedMesh && node.name === name)
        for (let i = 0; i < node.count; i++) {
          node.getMatrixAt(i, m)
          if (Math.abs(m.elements[12] - site[0]) < site[3] && Math.abs(m.elements[14] - site[1]) < site[4]) count++
        }
      expect(count, name).toBeGreaterThanOrEqual(name === 'BambooClump' ? 3 : 1)
    }
  })

  it('主岛离散岩脊连续推坡 360 帧不反复脱手，每帧向前移动', () => {
    const yaw = .2708881759082933
    const p = new PlayerPhysics({ x: -84, y: 74.46382904052734, z: -116, yaw })
    p.capacity = p.fluff = 6
    const input = { ...idle(), forward: 1, yaw }
    let switches = 0, climbed = false
    for (let i = 0; i < 360; i++) {
      const { x, z, mode } = p
      p.step(STEP, input)
      if (mode !== p.mode) switches++
      climbed ||= p.mode === 'climb'
      expect((p.x - x) * Math.sin(yaw) - (p.z - z) * Math.cos(yaw), 'frame ' + i).toBeGreaterThan(1e-6)
    }
    expect(climbed).toBe(true)
    expect(switches).toBeLessThanOrEqual(2)
    expect(p.y).toBeGreaterThan(81)
  })

  it('灯台栈道短桩落地，高处斜撑向岛心入岩，风车门槛与脚底同高', () => {
    const stairs = joint(scene, 'KeeperStairway')
    const m = new THREE.Matrix4(), up = new THREE.Vector3(0, 1, 0)
    const posts: THREE.Vector3[] = [], braces: THREE.Vector3[] = []
    for (const mesh of stairs.children) {
      if (!(mesh instanceof THREE.InstancedMesh)) continue
      for (let i = 0; i < mesh.count; i++) {
        mesh.getMatrixAt(i, m)
        const axis = new THREE.Vector3().setFromMatrixColumn(m, 1)
        const mid = new THREE.Vector3().setFromMatrixPosition(m)
        const length = axis.length(), vertical = Math.abs(axis.dot(up))
        if (vertical > .95 && vertical > length * .9999) {
          expect(length).toBeLessThan(4.16)
          posts.push(mid.addScaledVector(axis, -.5))
        } else if (mesh.geometry.type === 'BoxGeometry' && vertical > 1) {
          const foot = mid.clone().addScaledVector(axis, axis.y < 0 ? .5 : -.5)
          const angle = THREE.MathUtils.radToDeg(Math.asin(vertical / length))
          expect(angle).toBeGreaterThanOrEqual(40)
          expect(angle).toBeLessThanOrEqual(48)
          expect(length).toBeGreaterThanOrEqual(1.8)
          expect(length).toBeLessThanOrEqual(2.4)
          expect(layout.distance(foot, islands.reef)).toBeLessThan(layout.distance(mid, islands.reef))
          expect(terrainHeight(foot.x, foot.z) - foot.y).toBeGreaterThan(.15)
          braces.push(foot)
        }
      }
    }
    const supports = layout.reefStairs.filter((_, i) => i % 5 === 0)
    expect(posts).toHaveLength(supports.length)
    let high = 0
    for (const p of supports) {
      const post = posts.find(q => layout.distance(q, { x: p.x + 1.24 * p.nx, z: p.z + 1.24 * p.nz }) < .01)!
      const bed = terrainHeight(post.x, post.z)
      if (p.y - bed <= 3) expect(post.y).toBeLessThan(bed)
      else {
        high++
        expect(p.y - post.y).toBeLessThan(.35)
        expect(braces.some(q => Math.abs(p.y - q.y - 1.84) < .01)).toBe(true)
      }
    }
    expect(high).toBeGreaterThan(0)
    expect(braces).toHaveLength(high)
    scene.updateMatrixWorld(true)
    const { x, y, z } = layout.windmill
    const ray = new THREE.Raycaster(new THREE.Vector3(x - 2.92, y + .6, z), new THREE.Vector3(0, -1, 0), 0, 1)
    const top = ray.intersectObject(joint(scene, 'WindmillTower'), true)[0].point.y
    expect(top).toBeCloseTo(y + .11, 4)
    expect(layout.walkingSurface(x - 2.92, z)).toBeCloseTo(top, 4)
    expect(layout.obstructed(x - 2.92, top, z)).toBe(false)
  })

  it('逐块投射守塔人栈道与海钓木台，木面贴脚、全程无岩石树干阻挡', () => {
    scene.updateMatrixWorld(true)
    const ray = new THREE.Raycaster(new THREE.Vector3(), new THREE.Vector3(0, -1, 0), 0, 1.4)
    const verify = (root: THREE.Object3D, x: number, z: number, y: number) => {
      ray.ray.origin.set(x, y + 1, z)
      const top = ray.intersectObject(root, true)[0]?.point.y
      expect(top, [x, z, y].join('/')).toBeDefined()
      expect(Math.abs(top - y)).toBeLessThan(root.name === 'FishingDeck' ? .001 : .055)
      expect(layout.obstructed(x, y, z)).toBe(false)
      expect(layout.walkingSurface(x, z)).toBeCloseTo(y, 3)
    }
    for (const berth of layout.fishingBerths) {
      const hiker = new PlayerPhysics(berth)
      world.update(hiker, 1, camera, hiker)
      scene.updateMatrixWorld(true)
      const skiff = scene.getObjectsByProperty('name', 'FishingSkiff').find(o => layout.distance(o.position, berth) < .01)!
      verify(joint(skiff, 'FishingDeck'), berth.x, berth.z, .53)
    }
    const stairs = joint(scene, 'KeeperStairway')
    for (const p of layout.reefStairs) verify(stairs, p.x, p.z, p.y)
    const platform = joint(scene, 'DeepSeaFishingPlatform')
    for (let i = 0; i < 60; i++) verify(platform, 339.15 + i * .3, 170, layout.fishingPlatform.y)
  })

  it('实模组装后逐段复核四条山路、两条支线、十六位居民、墨墨换位和六处攀岩路线', () => {
    const faults: string[] = []
    let samples = 0
    for (const route of [...Object.values(layout.roads), layout.prayerPath, layout.anglingPath]) for (let i = 1; i < route.length; i++) {
      const a = route[i - 1], b = route[i]
      const n = Math.ceil(layout.distance(a, b) / .1)
      for (let j = 0; j <= n; j++) {
        const x = layout.mix(a.x, b.x, j / n), z = layout.mix(a.z, b.z, j / n)
        samples++
        const y = layout.walkingSurface(x, z)
        if (layout.obstructed(x, y, z) || y !== layout.ground(x, z)) faults.push([x, y, z].join(','))
      }
    }
    console.info('山路中心线采样、阻挡数', samples, faults.length)
    expect(faults.slice(0, 10)).toEqual([])
    for (const site of [layout.spawn, layout.braveMomo, ...Object.values(layout.residentSites)]) {
      expect(layout.obstructed(site.x, site.y, site.z)).toBe(false)
      expect(layout.walkingSurface(site.x, site.z)).toBeCloseTo(site.y, 5)
    }
    for (const site of cliffLedges) {
      const hiker = new PlayerPhysics(site)
      hiker.fluff = hiker.capacity = site.y < 40 || site.climbHeight <= 8 ? 2 : 4
      const top = site.y + site.climbHeight
      let rested = false
      for (let i = 0; i < 1500; i++) {
        hiker.step(STEP, { ...idle(), yaw: site.yaw, forward: 1 })
        if (hiker.settled && hiker.y >= top - .35) break
        if (!rested && hiker.settled && hiker.y > site.y + 6 && hiker.y < top - 2) {
          for (let k = 0; k < 100; k++) hiker.step(STEP, idle())
          rested = true
        }
      }
      expect(hiker.settled && hiker.y >= top - .35, site.label).toBe(true)
      expect(layout.obstructed(hiker.x, hiker.y, hiker.z)).toBe(false)
    }
  })

  it('见晴台内部净空、门槛外沿、岔口双脚和换位后的画架均贴合实模', () => {
    const deck = layout.lookout
    const land = joint(scene, islands.main.name)
    const positions = (land.children[0] as THREE.Mesh).geometry.attributes.position
    let gap = Infinity, count = 0, outer = 0, error = 0
    for (let i = 0; i < positions.count; i++) {
      const dx = Math.abs(positions.getX(i) - deck.x), dz = Math.abs(positions.getZ(i) - deck.z)
      if (dx > 5 || dz > 3) continue
      if (dx > deck.width / 2 || dz > deck.depth / 2) {
        outer++
        error = Math.max(error, Math.abs(positions.getY(i) - deck.y))
        continue
      }
      gap = Math.min(gap, deck.y - positions.getY(i))
      count++
    }
    expect([count, outer]).toEqual([45, 32])
    expect(error).toBeLessThanOrEqual(.04)
    expect(gap).toBeGreaterThanOrEqual(.25)
    scene.updateMatrixWorld(true)
    const ray = new THREE.Raycaster(new THREE.Vector3(), new THREE.Vector3(0, -1, 0))
    const soil = (x: number, z: number) => {
      ray.ray.origin.set(x, 80, z)
      return ray.intersectObject(land, true)[0].point.y
    }
    const entry = [[157.5228, -153.8186], [151.8189, -155.9343]].map(([x, z]) => Math.abs(soil(x, z) - deck.y))
    const sign = signs[1], separation = layout.distance(sign, winds[0])
    const board = scene.getObjectsByProperty('name', 'Signboard').find(o => layout.distance(o.position, sign) < .01)!
    let footError = 0, feet = 0
    const v = new THREE.Vector3()
    board.traverse(o => {
      if (!(o instanceof THREE.Mesh)) return
      const p = o.geometry.attributes.position
      for (let i = 0; i < p.count; i++) {
        v.fromBufferAttribute(p, i).applyMatrix4(o.matrixWorld)
        if (v.y > sign.y + .002) continue
        footError = Math.max(footError, Math.abs(v.y - soil(v.x, v.z)))
        feet |= v.x < sign.x ? 1 : 2
      }
    })
    console.info('见晴台内净空、外圈误差、入口误差、牌架间距、路牌脚误差', gap, error, entry, separation, footError)
    expect(Math.max(...entry)).toBeLessThanOrEqual(.04)
    expect(separation).toBeGreaterThanOrEqual(2.8)
    expect(feet).toBe(3)
    expect(footError).toBeLessThan(.03)
    const tripod = world.props.sketches[1], tea = layout.teaSeat, start = layout.originalEasel
    try {
      for (const brave of [false, true]) {
        update(0, { momoBrave: brave, yunParasol: brave })
        const bounds = new THREE.Box3().setFromObject(tripod)
        expect(tripod.position).toMatchObject(brave ? layout.railEasel : start)
        expect(layout.distance(tripod.position, easels[1])).toBe(0)
        expect(bounds.min.y).toBeCloseTo(deck.y, 2)
        expect(bounds.min.x).toBeGreaterThan(deck.x - deck.width / 2)
        expect(bounds.max.z).toBeLessThan(deck.z + deck.depth / 2)
        expect(bounds.max.x).toBeLessThan(deck.x + 4.28 - .11)
        expect(bounds.min.z).toBeGreaterThan(deck.z - 2.31 + .11)
        expect(layout.obstructed(tripod.position.x, deck.y, tripod.position.z)).toBe(true)
        expect(layout.obstructed(start.x, start.y, start.z)).toBe(!brave)
        expect(layout.obstructed(tea.x, tea.y, tea.z)).toBe(brave)
        for (const site of [layout.neighbors.墨墨, layout.braveMomo])
          expect(layout.obstructed(site.x, site.y, site.z)).toBe(false)
      }
    } finally { update(0) }
  })

  it('按世界矩阵核对每批山石、洞口护坡、海礁、岸石和茶垄的实体与逐实例岩色', () => {
    scene.updateMatrixWorld(true)
    const m = new THREE.Matrix4(), tint = new THREE.Color(), faults: string[] = []
    const counts: Record<string, number> = {}
    let warm = 0, wet = 0, cave = 0, spouts = 0
    scene.traverse(mesh => {
      if (!(mesh instanceof THREE.InstancedMesh) || !['MossRock', 'LayeredCliffRock', 'TeaHedge'].includes(mesh.name)) return
      const tea = mesh.name === 'TeaHedge', ground = mesh.geometry.getAttribute('instanceGround')
      if (!tea) {
        expect(ground).toBeInstanceOf(THREE.InstancedBufferAttribute)
        expect(ground.count).toBe(mesh.count)
        expect(mesh.instanceColor?.count).toBe(mesh.count)
      }
      counts[mesh.name] = (counts[mesh.name] ?? 0) + mesh.count
      if (mesh.parent?.name === 'CaveArch') cave += mesh.count
      if (mesh.parent?.name === 'WaysideSpout') spouts += mesh.count
      for (let i = 0; i < mesh.count; i++) {
        mesh.getMatrixAt(i, m)
        m.premultiply(mesh.matrixWorld)
        const [x, y, z] = m.elements.slice(12, 15)
        const top = layout.stoneSurface(x, z)
        const id = [mesh.name, mesh.parent?.name, x, y, z].join('/')
        if (!layout.obstructed(x, y - .2, z)) faults.push('volume ' + id)
        if (tea) {
          if (!layout.obstructed(x, y, z) || !(top > y + .9 * m.getMaxScaleOnAxis())) faults.push('hedge ' + id)
          continue
        }
        const base = Math.max(0, layout.ground(x, z))
        if (top > base + .18 && !layout.obstructed(x, base, z)) faults.push('open side ' + id)
        if (top > base && layout.walkingSurface(x, z) + .001 < top) faults.push('missing cap ' + id)
        if (!layout.clearForScatter(x, z)) faults.push('clearance ' + id)
        const field = sampleEcology(x, z)
        if (field.groundPigment.some((v, c) => Math.abs(ground.getComponent(i, c) - v) > .001)) faults.push('ground ' + id)
        mesh.getColorAt(i, tint)
        if (field.biome === 'coastal_dune' || field.island === 'reef') {
          warm++
          if (tint.r <= tint.b) faults.push('coast ' + id)
        } else {
          wet++
          if (tint.b <= tint.r) faults.push('valley ' + id)
        }
      }
    })
    console.info('实模碰撞覆盖、海岸岩色、内陆岩色、洞口、竹笕、异常', counts, warm, wet, cave, spouts, faults.length)
    expect(faults.slice(0, 10)).toEqual([])
    expect(counts.MossRock + counts.LayeredCliffRock).toBeGreaterThanOrEqual(1228)
    expect(counts.TeaHedge).toBe(72)
    expect(Math.min(warm, wet)).toBeGreaterThan(50)
    expect(cave).toBe(6)
    expect(spouts).toBe(layout.waysideSpouts.length)
  })

  it('逐实例用原始 GLB 三角面独立投射，包含重叠岩层、非均匀倾斜海礁和茶垣边缘', () => {
    scene.updateMatrixWorld(true)
    const material = new THREE.MeshBasicMaterial({ side: THREE.DoubleSide })
    const models = new Map(['MossRock', 'LayeredCliffRock', 'TeaHedge'].map(name =>
      [name, (model('flora', name) as THREE.Mesh).geometry]))
    const probes: THREE.Vector3[] = [], instances: THREE.Mesh[] = []
    const bins = new Map<number, THREE.Mesh[]>()
    const key = (x: number, z: number) => Math.floor(x / 6) * 1024 + Math.floor(z / 6)
    scene.traverse(node => {
      if (!(node instanceof THREE.InstancedMesh) || !models.has(node.name)) return
      // Use the GLB at walking distance, regardless of the current camera's LOD.
      const geometry = models.get(node.name)!
      geometry.computeBoundingBox()
      const size = geometry.boundingBox!.getSize(new THREE.Vector3())
      for (let i = 0; i < node.count; i++) {
        const mesh = new THREE.Mesh(geometry, material)
        node.getMatrixAt(i, mesh.matrixWorld)
        mesh.matrixWorld.premultiply(node.matrixWorld)
        instances.push(mesh)
        const box = geometry.boundingBox!.clone().applyMatrix4(mesh.matrixWorld)
        for (let j = Math.floor(box.min.x / 6); j <= Math.floor(box.max.x / 6); j++) {
          for (let k = Math.floor(box.min.z / 6); k <= Math.floor(box.max.z / 6); k++) {
            const id = j * 1024 + k
            if (!bins.has(id)) bins.set(id, [])
            bins.get(id)!.push(mesh)
          }
        }
        probes.push(new THREE.Vector3().setFromMatrixPosition(mesh.matrixWorld))
        for (let j = 0; j < 8; j++) {
          const a = j * Math.PI / 4 + i * .37, r = j % 2 ? .49 : .28
          probes.push(new THREE.Vector3(size.x * r * Math.cos(a), 0, size.z * r * Math.sin(a)).applyMatrix4(mesh.matrixWorld))
        }
      }
    })
    expect(instances.length).toBeGreaterThanOrEqual(1300)
    const ray = new THREE.Raycaster(new THREE.Vector3(), new THREE.Vector3(0, -1, 0))
    const matrix = new THREE.Matrix3(), failures: number[][] = []
    let stable = 0, maxError = 0, floating = 0, steep = 0, empty = 0
    const reefs = [[-12.83063, 303.66089], [-16.28544, 302.73417], [-15.22441, 303.33488]]
    for (const [x, z] of reefs) probes.push(new THREE.Vector3(x, 0, z))
    for (const { x, z } of probes) {
      ray.ray.origin.set(x, 250, z)
      const hit = ray.intersectObjects(bins.get(key(x, z)) ?? [], false)[0]
      const normal = hit ? Math.abs(hit.face!.normal.applyNormalMatrix(matrix.getNormalMatrix(hit.object.matrixWorld)).y) : 0
      const top = layout.stoneSurface(x, z), floor = layout.walkingSurface(x, z)
      const bed = layout.ground(x, z), actual = hit?.point.y ?? -Infinity
      if (!hit) empty++
      else if (normal < .58) steep++
      if (normal >= .58 ? Math.abs(top - actual) > .001 : top !== -Infinity)
        failures.push([x, z, normal, actual, top])
      if (floor === top && floor > bed) {
        const diff = floor - Math.max(0, bed, actual)
        if (diff > .25) floating++
        if (floor > 0 && !layout.obstructed(x, floor, z)) {
          stable++
          maxError = Math.max(maxError, Math.abs(diff))
        }
      }
    }
    const heights = reefs.map(([x, z]) => Math.max(0, layout.walkingSurface(x, z)))
    console.info('垂直射线、可站、陡面、空隙、最大误差、悬空、灯台三点', probes.length, stable, steep, empty, maxError, floating, heights)
    expect(failures.slice(0, 8)).toEqual([])
    expect(stable).toBeGreaterThan(1000)
    expect(Math.min(empty, steep)).toBeGreaterThan(100)
    expect(maxError).toBeLessThanOrEqual(.15)
    expect(floating).toBe(0)
    expect(heights[0]).toBe(0)
    expect(heights[2]).toBe(0)
    for (const [i, [x, z]] of reefs.entries()) {
      ray.ray.origin.set(x, 250, z)
      const hit = ray.intersectObjects(bins.get(key(x, z)) ?? [], false)[0]
      const normal = hit ? Math.abs(hit.face!.normal.applyNormalMatrix(matrix.getNormalMatrix(hit.object.matrixWorld)).y) : 0
      const visible = Math.max(0, layout.ground(x, z), normal >= .58 ? hit.point.y : -Infinity)
      expect(heights[i]).toBeLessThan(1)
      expect(heights[i]).toBeCloseTo(visible, 4)
      const p = new PlayerPhysics({ x, y: 17.234, z })
      for (let frame = 0; frame < 300; frame++) p.step(STEP, idle())
      expect(p.y).toBeLessThan(2)
      expect(p.lastSafePosition.y).toBeLessThan(2)
    }
    material.dispose()
  }, 30000)

  it('吃水至船舷均避开灯台岛实礁，四港起航和返航的船体扫掠无误挡', () => {
    // Probe a real submerged shelf on the west face. Its exact outline
    // changes with the sculpted GLB and the deterministic shore scatter.
    let x = NaN, z = NaN
    shelf: for (let i = -45; i < -39; i += .1) for (let j = 266; j <= 286; j += .1) {
      if (layout.terrainHeight(i, j) < -.8 && layout.obstructed(i, .84, j) && Number.isFinite(layout.stoneSurface(i, j))) {
        x = i; z = j; break shelf
      }
    }
    expect(Number.isFinite(x)).toBe(true)
    expect(layout.terrainHeight(x, z)).toBeLessThan(-.8)
    expect(layout.obstructed(x, .84, z)).toBe(true)
    for (let i = 0; i < 24; i++) expect(layout.navigable(x, z, i * Math.PI / 12)).toBe(false)
    let clear = 0
    for (const dock of docks) {
      for (const sign of [1, -1]) {
        const yaw = dock.direction * sign === 1 ? Math.PI : 0
        for (let i = 0; i <= 120; i++) {
          const z = dock.berth.z + dock.direction * (sign > 0 ? i : 120 - i) / 10
          expect(layout.navigable(dock.berth.x, z, yaw), dock.id + '/' + z).toBe(true)
          clear++
        }
      }
    }
    let channel = 0
    for (const dest of docks.slice(1)) {
      const side = Math.sign(dest.x)
      const route = [docks[0].berth, { x: docks[0].berth.x, z: docks[0].end + 10 },
        { x: side * 86, z: 92 }, { x: side * 186, z: 61 },
        ...(dest.id === 'east' ? [{ x: 232, z: -103 }, { x: 250, z: -174 }] : []),
        { x: dest.berth.x, z: dest.end - 12 }, dest.berth]
      for (let leg = 1; leg < route.length; leg++) {
        const a = route[leg - 1], b = route[leg], yaw = Math.atan2(b.x - a.x, a.z - b.z)
        const steps = Math.ceil(layout.distance(a, b) / .25)
        for (let j = 0; j <= steps; j++) {
          const x = layout.mix(a.x, b.x, j / steps), z = layout.mix(a.z, b.z, j / steps)
          if (!layout.navigable(x, z, yaw) || !layout.navigable(x, z, yaw + Math.PI))
            throw Error('航道受阻 ' + [dest.id, leg, x, z].join('/'))
          channel += 2
        }
      }
    }
    console.info('四港往返、三条跨岛实景航道双向净空采样', clear, channel)
    expect(channel).toBeGreaterThan(4000)
  })

  it('所有风铃架、路牌及新旧画架排斥灌木、岩石与芦苇，实模调色板全数被挡', () => {
    const sites = [...winds, ...signs, ...easels, layout.railEasel]
    let gap = Infinity, blocked = 0
    scene.updateMatrixWorld(true)
    const m = new THREE.Matrix4(), point = new THREE.Vector3()
    scene.traverse(node => {
      if (!(node instanceof THREE.InstancedMesh) ||
        !['HydrangeaBush', 'LushShrub', 'MossRock', 'LayeredCliffRock', 'WatersideReeds'].includes(node.name)) return
      for (let i = 0; i < node.count; i++) {
        node.getMatrixAt(i, m)
        point.setFromMatrixPosition(m.premultiply(node.matrixWorld))
        for (const site of sites) gap = Math.min(gap, layout.distance(point, site))
      }
    })
    expect(gap).toBeGreaterThanOrEqual(2.3)
    for (const brave of [false, true]) {
      update(0, { momoBrave: brave })
      for (const [k, root] of world.props.sketches.entries()) {
        if (brave && k !== 1) continue
        root.updateMatrixWorld(true)
        const mesh = joint(root, 'SketchEasel_Pigment') as THREE.Mesh
        const p = mesh.geometry.attributes.position
        for (let i = 0; i < p.count; i++) {
          if (p.getX(i) < .78 || p.getY(i) > 1.65) continue
          point.fromBufferAttribute(p, i).applyMatrix4(mesh.matrixWorld)
          if (!layout.obstructed(point.x, root.position.y, point.z)) throw Error('palette ' + point.toArray())
          blocked++
        }
      }
    }
    console.info('道具最近净距、调色板受保护顶点', gap, blocked)
    expect(blocked).toBeGreaterThan(1000)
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

  it('近港海松和多竿竹丛的低位木质截面不可穿入，实走后禾风蒙皮在松干外', () => {
    const target = { x: -33.06459, y: 2.05315, z: 47.65097 }
    const matrix = new THREE.Matrix4(), nearest = new THREE.Matrix4(), v = new THREE.Vector3()
    let gap = Infinity, sampled = 0, misses = 0
    for (const name of ['CoastalPine', 'BambooClump', 'WeepingSakura']) {
      const g = (model('flora', name) as THREE.Mesh).geometry, { position, uv } = g.attributes
      const wood = Array.from({ length: position.count }, (_, i) => i).filter(i =>
        Math.floor(uv.getX(i) / 32) === 4 && position.getY(i) >= .12 && position.getY(i) <= 1.85)
      for (const group of scene.children) {
        if (!(group instanceof THREE.InstancedMesh) || group.name !== name) continue
        for (let k = 0; k < group.count; k++) {
          group.getMatrixAt(k, matrix)
          matrix.premultiply(group.matrixWorld)
          const d = layout.distance(target, v.setFromMatrixPosition(matrix))
          if (name === 'CoastalPine' && d < gap) { gap = d; nearest.copy(matrix) }
          for (const i of wood) {
            v.fromBufferAttribute(position, i).applyMatrix4(matrix)
            if (v.y - matrix.elements[13] > 1.55) continue
            if (!layout.obstructed(v.x, matrix.elements[13], v.z)) misses++
            sampled++
          }
        }
      }
    }
    console.info('木质截面采样、漏挡、近港海松距离', sampled, misses, gap)
    expect(misses).toBe(0)
    expect(sampled).toBeGreaterThan(10000)
    expect(gap).toBeLessThan(.5)
    expect(layout.obstructed(target.x, target.y, target.z)).toBe(true)
    const origin = new THREE.Vector3().setFromMatrixPosition(nearest)
    const bearing = Math.atan2(origin.x - target.x, target.z - origin.z)
    let closest = Infinity, frame = 0, yaw = bearing, clear = 0
    const entry = (angle: number) => layout.anchor(origin.x - 2.2 * Math.sin(angle), origin.z + 2.2 * Math.cos(angle))
    // Branches on the new pines can reach the starting ring. Exercise
    // every open approach and pose the skin at the closest one.
    for (let k = 0; k < 12; k++) {
      const angle = bearing + k * Math.PI / 6, from = entry(angle)
      if (layout.obstructed(from.x, from.y, from.z)) continue
      const approach = new PlayerPhysics(from)
      let near = Infinity
      for (let i = 0; i < 90; i++) {
        approach.step(STEP, { ...idle(), forward: 1, yaw: angle })
        const d = layout.distance(origin, approach)
        near = Math.min(near, d)
        if (d < closest) { frame = i; closest = d; yaw = angle }
        expect(layout.obstructed(approach.x, approach.y, approach.z)).toBe(false)
      }
      if (near < 1.55) clear++
    }
    expect(clear).toBeGreaterThanOrEqual(4)
    const start = entry(yaw)
    const hiker = new PlayerPhysics(start)
    const avatar = sugarGliderAvatar(new THREE.Scene())
    for (let i = 0; i <= frame; i++) {
      hiker.step(STEP, { ...idle(), forward: 1, yaw })
      avatar.update(hiker, i * STEP)
    }
    expect(layout.obstructed(hiker.x, hiker.y, hiker.z)).toBe(false)
    expect(layout.distance(origin, hiker)).toBeLessThan(1.55)
    const g = (model('flora', 'CoastalPine') as THREE.Mesh).geometry
    const wood = new THREE.BufferGeometry(), uv = g.attributes.uv
    wood.setAttribute('position', g.attributes.position)
    wood.setIndex(Array.from(g.index!.array).filter((_, i) => Math.floor(uv.getX(g.index!.getX(i - i % 3)) / 32) === 4))
    const bark = new THREE.Mesh(wood, new THREE.MeshBasicMaterial({ side: THREE.DoubleSide }))
    bark.matrixWorld.copy(nearest)
    const ray = new THREE.Raycaster(new THREE.Vector3(), new THREE.Vector3(.19, .97, .15).normalize())
    let skin = 0, penetrations = 0
    avatar.root.traverseVisible(node => {
      if (!(node instanceof THREE.SkinnedMesh)) return
      for (let i = 0; i < node.geometry.attributes.position.count; i++) {
        node.getVertexPosition(i, ray.ray.origin).applyMatrix4(node.matrixWorld)
        if (ray.intersectObject(bark, false).length % 2) penetrations++
        skin++
      }
    })
    console.info('海松前步行落点、蒙皮顶点、入木顶点', hiker.x, hiker.y, hiker.z, skin, penetrations)
    expect(skin).toBeGreaterThan(1000)
    expect(penetrations).toBe(0)
    avatar.dispose()
    wood.dispose()
    bark.material.dispose()
  }, 20000)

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

  it('海面镜像按港口、东坡和秋岛视锥统计绘制批次与三角面', () => {
    const flora = scene.children.filter((o): o is THREE.InstancedMesh => o instanceof THREE.InstancedMesh && o.userData.island)
    const trees = flora.filter(o => treeNames.has(o.name))
    console.info('植被批次、乔木批次、秋岛落叶簇', flora.length, trees.length,
      flora.filter(o => o.name === 'FallenLeaves' && o.userData.island === 'autumn').reduce((n, o) => n + o.count, 0))
    expect(flora.length).toBeLessThan(800)
    expect(trees.length).toBeLessThan(50)
    for (const tree of trees) {
      expect(tree.userData.noReflect).not.toBe(true)
      expect(tree.userData.reflectGeometry).toBeInstanceOf(THREE.BufferGeometry)
      expect(tree.userData.reflectGeometry.attributes.position).toBe(tree.geometry.attributes.position)
    }
    for (const mesh of flora) if (!treeNames.has(mesh.name) && mesh.name !== 'LayeredCliffRock')
      expect(mesh.userData.noReflect, mesh.name).toBe(true)
    for (const name of ['ChimeStand', 'PinwheelFlower', 'PuffFruit', 'DockBell', 'Signboard', 'SketchEasel', 'KoiFish',
      'ShimaEnaga', 'CalicoCat', 'OnsenCapybara', 'HarborDryRack', 'HikerCamp', 'CampfirePot', 'WaysideSpout',
      'CliffFootCairn', 'CliffTopCairn', 'CloudButterfly', 'HermitCrab', 'AcheVane', 'RallyBanner', 'FisheryCurtain',
      'YunTea', 'LiyinChimes']) {
      const nodes = scene.getObjectsByProperty('name', name)
      expect(nodes.length, name).toBeGreaterThan(0)
      expect(nodes.every(o => o.userData.noReflect), name).toBe(true)
    }
    for (const name of ['Seagull', 'FishingSkiff', 'SeaArch', 'Lighthouse', 'Torii', 'TimberPierModule', 'PostOffice'])
      expect(joint(scene, name).userData.noReflect, name).not.toBe(true)
    const eye = new THREE.PerspectiveCamera(55, 16 / 9, .1, 1200)
    for (const [x, y, z, tx, ty, tz] of [[0, 5, 67, 5, 3, 44], [114, 49, -92, 135, 48, -110], [272, 8, 108.5, 294, 6, 110]]) {
      eye.position.set(x, y, z)
      eye.lookAt(tx, ty, tz)
      const hiker = new PlayerPhysics({ x, y, z })
      world.update(hiker, 0, eye, hiker, { worldStory: { summitChimeHung: true } })
      scene.updateMatrixWorld()
      eye.position.y *= -1
      eye.quaternion.x *= -1
      eye.quaternion.z *= -1
      eye.updateMatrixWorld()
      const frustum = new THREE.Frustum().setFromProjectionMatrix(new THREE.Matrix4().multiplyMatrices(eye.projectionMatrix, eye.matrixWorldInverse))
      let calls = 0, triangles = 0
      function visit(o: THREE.Object3D) {
        if (!o.visible || o.userData.noReflect) return
        if (o instanceof THREE.Mesh && o.layers.test(eye.layers) && (!o.frustumCulled || frustum.intersectsObject(o))) {
          const g = o.userData.reflectGeometry ?? o.geometry
          if (o.material.visible && (!(o instanceof THREE.InstancedMesh) || o.count)) {
            calls++
            triangles += (g.index?.count ?? g.attributes.position.count) / 3 * (o instanceof THREE.InstancedMesh ? o.count : 1)
          }
        }
        o.children.forEach(visit)
      }
      visit(scene)
      console.info('镜像视锥估算', x, calls, triangles)
      expect(calls).toBeGreaterThan(0)
      if (x === 0) {
        // Same harbour lens before regrouping: 339 batches, 2,420,140 faces.
        expect(calls).toBeLessThan(220)
        expect(triangles).toBeLessThan(1500000)
      }
    }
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

  it('归港风环在云顶和滑翔时引路，地面随三维距离淡出且不进入镜像', () => {
    const rings = scene.children.filter(o => o.name.startsWith('HomewardRing')) as THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial>[]
    expect(rings).toHaveLength(5)
    const hiker = new PlayerPhysics(buildings.tower)
    const render = (homecoming = false) => world.update(hiker, 0, camera, hiker,
      { worldStory: { summitChimeHung: true, homecoming } })
    render()
    for (const ring of rings) {
      expect(ring.visible && ring.userData.noReflect).toBe(true)
      expect(ring.material.opacity).toBeGreaterThanOrEqual(.59)
      expect(joint(ring, 'EdoChime').visible).toBe(true)
    }
    Object.assign(hiker, buildings.post)
    for (const mode of ['walk', 'boat', 'glide'] as const) {
      hiker.mode = mode
      render()
      for (const ring of rings) {
        const glow = ring.children[0] as THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial>
        expect(ring.visible).toBe(true)
        expect(ring.material.opacity > 0).toBe(mode === 'glide')
        expect(glow.material.opacity > 0).toBe(mode === 'glide')
        expect(joint(ring, 'EdoChime').visible).toBe(mode === 'glide')
      }
    }
    hiker.mode = 'walk'
    const first = rings[0]
    for (const [height, opacity] of [[168, .72], [112, .72], [103.5, .36], [95, 0]]) {
      Object.assign(hiker, { x: first.position.x, z: first.position.z, y: height })
      render()
      expect(first.material.opacity).toBeCloseTo(opacity, 5)
    }
    render(true)
    expect(rings.every(o => !o.visible)).toBe(true)
    update(0)
  })

  it('两个旧入口使用同一地形，地形分块共享顶点，边界球仅包围本块', () => {
    for (const api of [terrain, layout]) {
      expect(api.LIMIT).toBe(550)
      expect(api.terrainHeight).toBe(terrainHeight)
      expect(api.waterfallTiers).toBe(waterfallTiers)
      expect(api.validateGrounding).toBe(validateGrounding)
    }
    const v = new THREE.Vector3()
    for (const id of islandIds) {
      const parts = joint(scene, islands[id].name).children as THREE.Mesh[]
      expect(parts.length).toBeGreaterThan(id === 'reef' ? 0 : 4)
      for (const mesh of parts) {
        const g = mesh.geometry
        expect(mesh.layers.mask).toBe(3)
        expect(mesh.frustumCulled).toBe(true)
        for (const attr of ['position', 'color', 'normal']) expect(g.attributes[attr]).toBe(parts[0].geometry.attributes[attr])
        // The small reef includes one continuous 7.5 m submerged shelf.
        const limit = id === 'reef' ? 2 * (islands.reef.radius * 1.08 + 7.5 + terrain.gridStride(id)) : 64
        expect(g.boundingBox!.getSize(v).x).toBeLessThanOrEqual(limit)
        expect(g.boundingBox!.getSize(v).z).toBeLessThanOrEqual(limit)
        let radiusSq = 0
        for (const i of g.index!.array) radiusSq = Math.max(radiusSq, v.fromBufferAttribute(g.attributes.position, i).distanceToSquared(g.boundingSphere!.center))
        expect(Math.sqrt(radiusSq)).toBeCloseTo(g.boundingSphere!.radius, 6)
      }
    }
  })

  it('手绘码头按模数覆盖四段步行面，石窟、庭院和见晴台保留贴图及投影', () => {
    const decks = scene.getObjectsByProperty('name', 'TimberPierModule') as THREE.InstancedMesh[]
    expect(decks).toHaveLength(1)
    const [deck] = decks
    expect(deck.isInstancedMesh).toBe(true)
    expect(deck.count).toBe(26)
    expect(Array.isArray(deck.material)).toBe(false)
    deck.geometry.computeBoundingBox()
    let index = 0
    for (const dock of docks) {
      let z = dock.start
      for (let run = 0; run < Math.abs(dock.end - dock.start); run += 4) {
        const m = new THREE.Matrix4(), span = Math.min(4, Math.abs(dock.end - dock.start) - run)
        deck.getMatrixAt(index++, m)
        const expected = new THREE.Matrix4().makeScale(1, 1, span / 4)
          .setPosition(dock.x, layout.DECK, dock.start + dock.direction * (run + span / 2))
        expect(m.elements).toEqual(expected.elements.map(Math.fround))
        const bounds = deck.geometry.boundingBox!.clone().applyMatrix4(m)
        expect(dock.direction > 0 ? bounds.min.z : bounds.max.z).toBeCloseTo(z, 4)
        z = dock.direction > 0 ? bounds.max.z : bounds.min.z
      }
      expect(z).toBeCloseTo(dock.end, 4)
      expect(world.props.bells.some(b => b.position.distanceTo(new THREE.Vector3().copy(dock.bell)) < .001)).toBe(true)
    }
    expect(index).toBe(deck.count)
    for (const name of ['TimberPierModule', 'CaveArch', 'CliffLookout', 'KaresansuiGarden']) {
      const root = joint(scene, name), meshes: THREE.Mesh[] = []
      root.traverse(o => { if (o instanceof THREE.Mesh) meshes.push(o) })
      expect(meshes.length).toBeGreaterThan(0)
      for (const mesh of meshes) {
        expect(mesh.geometry.hasAttribute('uv')).toBe(true)
        expect(mesh.material).toBeInstanceOf(THREE.ShaderMaterial)
        const mat = mesh.material as THREE.ShaderMaterial
        expect(mat.defines.USE_GOUACHE_ATLAS).toBe(1)
        expect(mesh.layers.isEnabled(1)).toBe(true)
      }
    }
    expect(scene.getObjectsByProperty('name', 'CaveArch')).toHaveLength(2)
    expect(joint(scene, 'CliffLookout').position).toMatchObject({ x: layout.lookout.x, y: layout.lookout.y, z: layout.lookout.z })
    scene.traverse(o => {
      if (o instanceof THREE.Mesh && o.material instanceof THREE.MeshBasicMaterial)
        expect(o.material.color.getHex()).not.toBe(0xd9bc92)
    })
  })

  it('源头岩窟朝向出水口，两岸溪水连续入海，泉眼和每级落点都有水雾', () => {
    const creeks = joint(scene, 'Creeks')
    const source = arch.springSource ?? layout.bambooCreek[0]
    const center = (name: string) => new THREE.Vector3().fromBufferAttribute((joint(creeks, name) as THREE.Mesh).geometry.attributes.position, 0)
    const head = center('SpringSourcePool')
    expect(head.distanceTo(new THREE.Vector3().copy(source))).toBeLessThan(.001)
    expect(head.distanceTo(center('SpringUpwelling'))).toBeLessThan(.1)
    const cave = joint(joint(creeks, 'SpringGrotto'), 'CaveArch')
    const facing = new THREE.Vector3(0, 0, 1).applyQuaternion(cave.quaternion)
    expect(head.clone().sub(cave.position).normalize().dot(facing)).toBeGreaterThan(.99)
    expect(cave.scale.x).toBeGreaterThanOrEqual(.72)
    expect(cave.scale.x).toBeLessThanOrEqual(.85)
    expect(joint(creeks, 'BambooOnsenPipe').children.length).toBeGreaterThan(2)
    expect(center('OnsenSpring').y).toBeGreaterThan(buildings.bath.y + 1.21)
    expect(center('MapleSpringPool').y).toBeCloseTo((arch.mapleSpring ?? layout.mapleCreek[0]).y)
    if (layout.mapleCreek.at(-1)!.y < .5) expect(center('MapleEstuary').y).toBeCloseTo(.03)
    const tiers: typeof waterfallTiers = arch.estuaryTiers ?? []
    const row = (mesh: THREE.Object3D, index: number) => {
      const attr = (mesh as THREE.Mesh).geometry.attributes.position
      return Array.from({ length: 17 }, (_, j) => new THREE.Vector3().fromBufferAttribute(attr, index * 17 + j))
    }
    const above = creeks.getObjectsByProperty('name', 'BambooCreek'), below = creeks.getObjectsByProperty('name', 'Runout')
    expect(above).toHaveLength(waterfallTiers.length)
    expect(below).toHaveLength(waterfallTiers.length)
    for (const i of waterfallTiers.keys()) {
      const fall = joint(creeks, 'WaterfallTier' + (i + 1))
      expect(row(above[i], (above[i] as THREE.Mesh).geometry.attributes.position.count / 19 - 1)).toEqual(row(fall, 0))
      expect(row(below[i], 0)).toEqual(row(fall, 32))
      const direction = new THREE.Vector3().copy(waterfallTiers[i].pool).sub(waterfallTiers[i].foot).setY(0)
      for (let r = 1; r <= 7; r++) for (const side of [0, 16])
        expect(row(below[i], r)[side].sub(row(below[i], r - 1)[side]).dot(direction)).toBeGreaterThan(0)
    }
    if (arch.westEstuary?.length) {
      const west = joint(creeks, 'WestEstuary') as THREE.Mesh
      // Adaptive bank sampling inserts extra rows on the long bends.
      const rows = west.geometry.attributes.position.count / 19
      const start = row(west, 0)[8], end = row(west, rows - 1)[8]
      expect(start.distanceTo(center('KoiPool'))).toBeLessThan(.03)
      expect(end.distanceTo(center('EstuaryLagoon'))).toBeLessThan(.05)
      expect(center('EstuaryLagoon').y).toBeCloseTo(.03)
      expect(scene.getObjectsByProperty('name', 'EstuaryPlungePool')).toHaveLength(tiers.length)
      for (const [i, tier] of tiers.entries()) {
        const curtain = joint(creeks, 'WaterfallTier' + (waterfallTiers.length + i + 1)) as THREE.Mesh
        const pos = curtain.geometry.attributes.position
        expect(pos.getY(0)).toBeCloseTo(tier.lip.y)
        expect(pos.getY(pos.count - 1)).toBeCloseTo(tier.foot.y)
        // Both ends and both banks must coincide, without a second sheet
        // of straight water cutting across the arc.
        const lip = Array.from({ length: rows }, (_, i) => i)
          .findIndex(i => layout.distance(row(west, i)[8], tier.lip) < .001)
        expect(lip).toBeGreaterThan(0)
        expect(row(west, lip)).toEqual(row(curtain, 0))
        expect(row(west, lip + 1)).toEqual(row(curtain, 32))
        expect(west.geometry.index!.count).toBe((rows - 1 - tiers.length) * 18 * 6)
      }
    }
    const spray = joint(scene, 'WaterfallSpray') as THREE.InstancedMesh
    const matrix = new THREE.Matrix4()
    const drops = Array.from({ length: spray.count }, (_, i) => {
      spray.getMatrixAt(i, matrix)
      return new THREE.Vector3().setFromMatrixPosition(matrix)
    })
    for (const p of [source, ...[...waterfallTiers, ...tiers].map(t => t.foot)])
      expect(drops.filter(v => v.distanceTo(new THREE.Vector3().copy(p)) < 2.5).length).toBeGreaterThan(0)
  })

  it('泉潭岸石和花丛落在低岸，干岸下折入土，汇流处沿水面淡出', () => {
    const creeks = joint(scene, 'Creeks')
    const matrix = new THREE.Matrix4(), point = new THREE.Vector3()
    const banks = ['BambooCreek', 'Runout', 'Aqueduct', 'WestEstuary', 'MapleCreek']
    const pools = ['PlungePool', 'EstuaryPlungePool', 'SpringSourcePool', 'MapleSpringPool', 'KoiPool']
    const sources = [archipelago.springSource, archipelago.mapleSpring], counts = [0, 0]
    for (const mesh of creeks.children) {
      if (mesh instanceof THREE.InstancedMesh) {
        for (let i = 0; i < mesh.count; i++) {
          mesh.getMatrixAt(i, matrix)
          const { x, y, z } = point.setFromMatrixPosition(matrix)
          for (const [k, source] of sources.entries()) {
            if (layout.distance(point, source) > source.radius + .8) continue
            counts[k]++
            expect(y, mesh.name).toBeLessThanOrEqual(Math.min(terrainHeight(x, z), source.y + .25) - .139)
          }
        }
      }
      const pool = pools.includes(mesh.name)
      if (!pool && !banks.includes(mesh.name)) continue
      const g = (mesh as THREE.Mesh).geometry, p = g.attributes.position
      const used = new Set(g.index!.array)
      const rows = pool ? 48 : p.count / 19
      if (pool) expect(p.count).toBe(1 + 9 * rows)
      const depths = g.getAttribute('depth')
      expect(depths.count).toBe(p.count)
      expect(Number.isInteger(rows)).toBe(true)
      for (let i = 0; i < (pool ? rows : rows * 2); i++) {
        const rim = pool ? p.count - 2 * rows + i : Math.floor(i / 2) * 17 + (i % 2) * 16
        const edge = (pool ? p.count - rows : rows * 17) + i
        expect(used.has(edge)).toBe(true)
        const x = p.getX(edge), z = p.getZ(edge)
        expect(Math.hypot(p.getX(rim) - x, p.getZ(rim) - z)).toBeCloseTo(.1, 4)
        const drop = p.getY(rim) - p.getY(edge)
        if (terrainHeight(x, z) > p.getY(rim) - .12) {
          expect(drop).toBeCloseTo(.12, 4)
          expect(p.getY(edge)).toBeLessThan(terrainHeight(x, z))
        } else expect(drop).toBeCloseTo(0, 4)
        // Dry banks clip against the bed. In open water the outer UV
        // must reach the transparent end of the shallow-water wash.
        const depth = Math.max(0, p.getY(edge) - terrainHeight(x, z))
        expect(depths.getX(edge)).toBeCloseTo(depth, 4)
        const uv = g.getAttribute('uv')
        expect(pool ? Math.hypot(uv.getX(edge), uv.getY(edge)) : Math.abs(uv.getX(edge))).toBeGreaterThan(1)
      }
    }
    process.stdout.write(`两处泉岸接地实例 ${counts.join(' / ')}\n`)
    for (const count of counts) expect(count).toBeGreaterThan(0)
  })

  it('所有温泉管壁和竹节离地至少 2.5 厘米，八段石阶踏面与路面误差不超过 6 厘米', () => {
    const pipe = joint(scene, 'BambooOnsenPipe')
    pipe.updateWorldMatrix(true, true)
    let clearance = Infinity, error = 0, centerError = 0
    const v = new THREE.Vector3(), matrix = new THREE.Matrix4()
    for (const tube of pipe.children) {
      if (!(tube instanceof THREE.Mesh)) continue
      const p = tube.geometry.attributes.position
      for (let i = 0; i < p.count; i++) {
        v.fromBufferAttribute(p, i).applyMatrix4(tube.matrixWorld)
        clearance = Math.min(clearance, v.y - terrainHeight(v.x, v.z))
      }
    }
    expect(Number.isFinite(clearance)).toBe(true)
    expect(clearance).toBeGreaterThanOrEqual(.025)
    const flow = (joint(scene, 'OnsenFlow') as THREE.Mesh).geometry.attributes.position
    for (let i = 10; i < flow.count; i += 7) expect(flow.getY(i)).toBeLessThan(flow.getY(i - 7))
    const runs = scene.getObjectsByProperty('name', 'StoneStairs')
    for (const [i, run] of runs.entries()) {
      const slabs = run.children[0].children.find(c => c instanceof THREE.InstancedMesh &&
        c.geometry.type === 'RoundedBoxGeometry') as THREE.InstancedMesh
      expect(slabs.count).toBeGreaterThanOrEqual(archipelago.stairsSegments[i].length - 1)
      slabs.geometry.computeBoundingBox()
      for (let j = 0; j < slabs.count; j++) {
        slabs.getMatrixAt(j, matrix)
        for (let across = -10; across <= 10; across++) for (let along = -4; along <= 4; along++) {
          v.set(across * .108, slabs.geometry.boundingBox!.max.y, along * .04).applyMatrix4(matrix)
          const delta = Math.abs(v.y - terrainHeight(v.x, v.z))
          if (across === 0) centerError = Math.max(centerError, delta)
          error = Math.max(error, delta)
        }
      }
    }
    process.stdout.write(`竹管最小离地 ${clearance.toFixed(4)} m，石阶中线/整面最大高差 ${centerError.toFixed(4)} / ${error.toFixed(4)} m\n`)
    expect(error).toBeLessThanOrEqual(.06)
  })

  it('山路石阶、手水钵、营地和攀崖双端路标逐处落地，三个港口均有海滩小景', () => {
    const named = (name: string) => scene.getObjectsByProperty('name', name)
    expect(named('StoneStairs')).toHaveLength((arch.stairsSegments ?? [layout.steps]).length)
    expect(joint(scene, 'ToriiAvenue').children).toHaveLength(arch.toriiAvenue?.length ?? 0)
    expect(named('WaysideSpout')).toHaveLength(arch.waysideSpouts?.length ?? 0)
    expect(named('HikerCamp')).toHaveLength(arch.hikerCamps?.length ?? 0)
    for (const name of ['ShellBeach', 'MooringDriftwood']) {
      expect(named(name)).toHaveLength(docks.length)
      for (const group of named(name)) expect(group.children.length).toBeGreaterThan(0)
    }
    expect(named('HarborDryRack').length).toBeGreaterThanOrEqual(docks.length)
    const feet = named('CliffFootCairn'), tops = named('CliffTopCairn')
    expect(feet).toHaveLength(arch.cliffLedges?.length ?? 0)
    expect(tops).toHaveLength(feet.length)
    for (const [i, foot] of feet.entries()) {
      const top = tops[i], ledge = arch.cliffLedges[i]
      expect(top.position.y - foot.position.y, ledge.label).toBeGreaterThan(ledge.climbHeight * .7)
      for (const marker of [foot, top]) {
        expect(marker.position.y).toBeCloseTo(terrainHeight(marker.position.x, marker.position.z), 4)
        expect(joint(marker, 'TrailRibbon')).toBeDefined()
      }
    }
  })

  function expectClearCanopy(subject: PlayerPhysics, eyes: THREE.Vector3[], target: THREE.Vector3) {
    // Select the close-up GLBs for this group of nearby viewpoints.
    const lens = new THREE.PerspectiveCamera()
    lens.position.copy(eyes[0])
    world.update(subject, 0, lens, subject)
    scene.updateMatrixWorld(true)
    const trees: THREE.InstancedMesh[] = []
    scene.traverse(o => {
      if (o instanceof THREE.InstancedMesh && treeNames.has(o.name)) trees.push(o)
    })
    expect(new Set(trees.map(tree => tree.name))).toEqual(treeNames)
    const blocked: string[] = []
    for (const eye of eyes) {
      const direction = target.clone().sub(eye)
      const ray = new THREE.Raycaster(eye, direction.normalize(), 0, eye.distanceTo(target))
      const [hit] = ray.intersectObjects(trees, false)
      if (hit) blocked.push(`${eye.toArray()} → ${hit.object.name} #${hit.instanceId} at ${hit.distance.toFixed(2)} m`)
    }
    update(0)
    expect(blocked).toEqual([])
  }

  it('雾林营地跟拍机位到黑太头部的实模射线不穿过乔木', () => {
    const kuro = travelers.黑太
    const hiker = new PlayerPhysics({ x: -59.5, y: 123, z: -192.2 })
    hiker.yaw = Math.atan2(kuro.x - hiker.x, hiker.z - kuro.z)
    expectClearCanopy(hiker, [new THREE.Vector3(-62.9, 125.7, -185.1)],
      new THREE.Vector3(kuro.x, kuro.y + 1.35, kuro.z))
  })

  it('紫阳花云梯岩架南侧跟拍机位到攀爬点的实模射线不穿过乔木', () => {
    const ledge = cliffLedges[1], climber = new PlayerPhysics(ledge)
    climber.capacity = climber.fluff = 4
    const uphill = { ...idle(), forward: 1, yaw: ledge.yaw }
    for (let i = 0; i < 600 && climber.y < ledge.y + 3; i++) climber.step(STEP, uphill)
    expect(climber.mode).toBe('climb')
    expect(climber.y).toBeGreaterThanOrEqual(ledge.y + 3)
    const eyes: THREE.Vector3[] = []
    for (let x = 84; x <= 89; x++) for (let y = 50; y <= 53; y++) for (let z = -90; z <= -86; z++)
      eyes.push(new THREE.Vector3(x, y, z))
    expectClearCanopy(climber, eyes, new THREE.Vector3(climber.x, climber.y + .95, climber.z))
  })

  it('全图二十一种原型、乔木间距、八点根圈和实际根尖全数复核', () => {
    const counts: Record<string, number> = {}, faults: string[] = []
    const matrix = new THREE.Matrix4(), tip = new THREE.Vector3()
    const trees: THREE.Vector3[] = []
    const sites = [...Object.values(archipelago.residentSites), archipelago.braveMomo]
    const distanceToBath = (p: THREE.Vector3) => Math.min(layout.distance(p, buildings.bath), layout.distance(p, layout.teaSeat))
    let maxDrop = 0, closest = Infinity
    const cells = new Map<number, THREE.Vector3[]>()
    for (const batch of scene.children) {
      if (!(batch instanceof THREE.InstancedMesh) || !batch.userData.island) continue
      counts[batch.name] = (counts[batch.name] ?? 0) + batch.count
      const tree = treeNames.has(batch.name)
      expect(batch.layers.mask).toBe(tree && camera.position.distanceTo(batch.boundingSphere!.center) <= 56 + batch.boundingSphere!.radius ? 5 : 1)
      const positions = batch.geometry.attributes.position
      const roots: number[] = []
      for (let j = 0; j < positions.count; j++) if (positions.getY(j) <= (batch.name === 'BambooClump' ? -.549 : -.749)) roots.push(j)
      if (tree) expect(roots.length).toBeGreaterThan(0)
      const rootRadius = Math.max(...roots.map(i => Math.hypot(positions.getX(i), positions.getZ(i))))
      let tile = ''
      for (let i = 0; i < batch.count; i++) {
        batch.getMatrixAt(i, matrix)
        const p = new THREE.Vector3().setFromMatrixPosition(matrix), { x, y, z } = p
        const size = batch.name === 'Sunflower' ? 12 : groundCover.includes(batch.name) ? 24 : tree ? 128 : 64
        const key = [size, Math.floor(x / size), Math.floor(z / size)].join(',')
        if (tile && key !== tile) faults.push('mixed tiles')
        tile = key
        const sink = terrainHeight(x, z) - y
        if (batch.name === 'FallenLeaves') {
          if (Math.abs(sink - .0035) > .01002) faults.push('litter plane')
        } else if (batch.name === 'HydrangeaBush' && sampleEcology(x, z).hydrangeaSlope > .24) {
          if (sink < .07998 || sink > .14002) faults.push('hillside bush base')
        } else if (Math.abs(sink) > .00002) faults.push(batch.name + ' base')
        if (batch.name === 'Sunflower' && batch.userData.island !== 'east' && (Math.abs(x - sunflowerMeadow.x) > sunflowerMeadow.halfWidth ||
          Math.abs(z - sunflowerMeadow.z) > sunflowerMeadow.halfDepth)) faults.push('flower outside meadow')
        if (!tree) continue
        trees.push(p)
        if (!layout.obstructed(x, y, z) || !layout.obstructed(x + .28 * matrix.getMaxScaleOnAxis(), y + .5, z))
          faults.push('missing trunk ' + batch.name)
        if (layout.obstructed(x, y + 12, z)) faults.push('blocked over crown ' + batch.name)
        if (distanceToBath(p) <= 10.8) faults.push('bath blocked ' + batch.name)
        if (archipelago.hikerCamps.some(site => layout.distance(site, p) < 7.4) ||
          cliffLedges.some(site => layout.distance(site, p) < 6.2) ||
          [...sites, ...Object.values(buildings)].some(site => layout.distance(site, p) <= 7.4))
          faults.push(`${batch.name} in camera clearance at ${x}, ${z}`)
        const rim = validateGrounding(x, z, .85, .55)
        const radius = Math.max(1.28, rootRadius * matrix.getMaxScaleOnAxis() * 1.15)
        const outer = validateGrounding(x, z, radius, .55)
        maxDrop = Math.max(maxDrop, outer.drop)
        if (!rim.ok || !validateGrounding(x, z, 1, .55).ok || !outer.ok)
          faults.push(JSON.stringify({ x, y, z, rim }))
        if (batch.name === 'SugiCedar' && (y < 92 || y > 174)) faults.push('cedar altitude')
        for (const j of roots) {
          tip.fromBufferAttribute(positions, j).applyMatrix4(matrix)
          if (tip.y >= terrainHeight(tip.x, tip.z)) faults.push('exposed root ' + batch.name)
        }
        const u = Math.floor(x / 4), v = Math.floor(z / 4)
        for (let a = u - 1; a <= u + 1; a++) for (let b = v - 1; b <= v + 1; b++) {
          for (const q of cells.get(a * 512 + b) ?? []) closest = Math.min(closest, Math.hypot(x - q.x, z - q.z))
        }
        const bucket = u * 512 + v
        if (!cells.has(bucket)) cells.set(bucket, [])
        cells.get(bucket)!.push(p)
      }
    }
    process.stdout.write(`乔木 ${trees.length}，最大根圈高差 ${maxDrop.toFixed(3)} m，最小间距 ${closest.toFixed(3)} m\n`)
    const total = groundCover.reduce((n, name) => n + counts[name], 0)
    process.stdout.write(`地被 ${total}，各类实测 ${JSON.stringify(counts)}\n`)
    expect(Object.keys(counts)).toHaveLength(21)
    expect(total).toBeGreaterThanOrEqual(9500)
    expect(total).toBeLessThanOrEqual(13500)
    const grass = scene.children.filter((o): o is THREE.InstancedMesh =>
      o instanceof THREE.InstancedMesh && groundCover.includes(o.name))
    expect(new Set(grass.map(g => g.userData.island))).toEqual(new Set(islandIds))
    const tufts: THREE.Vector3[] = []
    for (const g of grass) {
      expect(g.isInstancedMesh).toBe(true)
      const material = g.material as THREE.ShaderMaterial
      expect(material.uniforms.sway.value).toBeGreaterThan(0)
      expect(material.vertexShader).toContain('smoothstep(swayStart, swayHeight, rawLocalY)')
      const p = g.geometry.attributes.position
      const bottom = Math.min(...Array.from({ length: p.count }, (_, i) => p.getY(i)))
      const roots = Array.from({ length: p.count }, (_, i) => i).filter(i => p.getY(i) <= bottom + .001)
      expect(roots.length).toBeGreaterThan(0)
      for (let i = 0; i < g.count; i++) {
        g.getMatrixAt(i, matrix)
        const pt = new THREE.Vector3().setFromMatrixPosition(matrix)
        tufts.push(pt)
        if (archipelago.waterSurfaceAt(pt.x, pt.z) !== undefined || pt.y < sampleEcology(pt.x, pt.z).waterLevel)
          faults.push('submerged ' + g.name)
        for (const j of roots) {
          tip.fromBufferAttribute(p, j).applyMatrix4(matrix)
          if (tip.y >= terrainHeight(tip.x, tip.z)) faults.push('exposed grass root')
        }
      }
    }
    for (const b of [...layout.blockers, { ...buildings.shrine, width: 11.6, depth: 9.6 }]) {
      const garden = b.x === buildings.shrine.x && b.z === buildings.shrine.z
      const border = tufts.filter(t => {
        const side = garden ? 6.2 : b.width / 2 + .95
        const end = garden ? 5.2 : b.depth / 2 + (t.z >= b.z ? 1.6 : .95)
        const gap = Math.max(Math.abs(t.x - b.x) - side, Math.abs(t.z - b.z) - end)
        if (gap < 0) faults.push('grass in setback ' + JSON.stringify(t))
        return gap >= 0 && gap < .95
      })
      expect(border.length, JSON.stringify(b)).toBeGreaterThan(8)
    }
    expect(trees.length).toBeGreaterThanOrEqual(820)
    expect(trees.length).toBeLessThanOrEqual(1050)
    expect(counts.Sunflower).toBeGreaterThan(400)
    expect(closest).toBeGreaterThanOrEqual(3.8)
    expect(faults.slice(0, 10)).toEqual([])
  }, 15000)

  it('全部地被按水道和池岸实测水位排斥，落叶每簇八片逐顶点贴地', () => {
    const g = (model('flora', 'FallenLeaves') as THREE.Mesh).geometry, leaves = components(g)
    expect(leaves).toHaveLength(8)
    const courses = [layout.bambooCreek, layout.millFeeder, layout.aqueductPath, layout.westEstuary, layout.mapleCreek]
    const m = new THREE.Matrix4(), v = new THREE.Vector3()
    let checked = 0, wet = 0, clusters = 0, autumn = 0, landing = 0, floating = 0, buried = 0
    let highestLow = -Infinity, lowestHigh = Infinity, shortGrass = 0
    scene.updateMatrixWorld()
    // Also project onto the actual water triangles: a curved reach, pool
    // mouth or transition between two cross-sections can miss a line test.
    const ray = new THREE.Raycaster(new THREE.Vector3(), new THREE.Vector3(0, -1, 0))
    const waterMeshes = joint(scene, 'Creeks').children.filter((o): o is THREE.Mesh =>
      o instanceof THREE.Mesh && !!o.geometry.attributes.flow && !!o.geometry.attributes.depth)
      .map(mesh => ({ mesh, box: new THREE.Box3().setFromObject(mesh) }))
    expect(waterMeshes.some(({ mesh }) => mesh.name === 'KoiPool')).toBe(true)
    expect(waterMeshes.some(({ mesh }) => mesh.name === 'MillFeeder')).toBe(true)
    const underwater: string[] = []
    scene.traverse(mesh => {
      if (!(mesh instanceof THREE.InstancedMesh) || !groundCover.includes(mesh.name)) return
      for (let i = 0; i < mesh.count; i++) {
        mesh.getMatrixAt(i, m)
        m.premultiply(mesh.matrixWorld)
        const { x, y, z } = v.setFromMatrixPosition(m)
        let level = archipelago.waterSurfaceAt(x, z) ?? 0
        for (const course of courses) {
          const water = archipelago.channel(x, z, course)
          if (water.distance < 3.6) level = Math.max(level, water.level)
        }
        for (const pool of archipelago.inlandPools) {
          if (Math.hypot((x - pool.x) / (pool.rx + .5), (z - pool.z) / (pool.rz + .5)) <= 1)
            level = Math.max(level, pool.y)
        }
        checked++
        if (y <= level + .02 || y < sampleEcology(x, z).waterLevel) wet++
        for (const { mesh: water, box } of waterMeshes) {
          if (x < box.min.x || x > box.max.x || z < box.min.z || z > box.max.z || y >= box.max.y) continue
          ray.ray.origin.set(x, box.max.y + 1, z)
          const hit = ray.intersectObject(water, false)[0]
          if (hit && hit.point.y > y) underwater.push(`${mesh.name} @ ${x},${z} below ${water.name}`)
        }
        const dx = x - sunflowerMeadow.x, dz = z - sunflowerMeadow.z
        if (['GrassTuftSoft', 'CloverPatch'].includes(mesh.name) && Math.abs(dx) < sunflowerMeadow.halfWidth &&
          Math.abs(dz) < sunflowerMeadow.halfDepth && m.getMaxScaleOnAxis() <= .68) {
          expect(m.getMaxScaleOnAxis()).toBeGreaterThanOrEqual(.45)
          expect(Math.abs(dz - .61 * Math.sin(dx * .22))).toBeGreaterThanOrEqual(1.25)
          shortGrass++
        }
        if (mesh.name !== 'FallenLeaves') continue
        clusters++
        if (mesh.userData.island === 'autumn') autumn++
        if (Math.hypot(x - 272, z - 108.5) < 13) landing++
        for (const part of leaves) {
          let low = Infinity, high = -Infinity
          for (const j of part) {
            v.fromBufferAttribute(mesh.geometry.attributes.position, j).applyMatrix4(m)
            const gap = v.y - terrainHeight(v.x, v.z)
            low = Math.min(low, gap)
            high = Math.max(high, gap)
          }
          highestLow = Math.max(highestLow, low)
          lowestHigh = Math.min(lowestHigh, high)
          if (low > .01) floating++
          if (high < .004) buried++
        }
      }
    })
    console.info('地被、水位违规、落叶片数、悬空、埋没、最高接地点、最低露出点 (m)', checked, wet,
      clusters * leaves.length, floating, buried, highestLow, lowestHigh)
    console.info('秋岛落叶、近港落叶、向日葵田矮草', autumn, landing, shortGrass)
    expect(checked).toBeGreaterThan(12000)
    expect(wet).toBe(0)
    expect(underwater).toEqual([])
    expect(autumn / 1303).toBeGreaterThanOrEqual(1.8)
    expect(autumn / 1303).toBeLessThanOrEqual(2.4)
    expect(landing).toBeGreaterThan(40)
    expect(shortGrass).toBeGreaterThanOrEqual(120)
    expect(shortGrass).toBeLessThanOrEqual(180)
    expect(floating).toBe(0)
    expect(buried).toBe(0)
    expect(highestLow).toBeLessThanOrEqual(.008)
    expect(lowestHigh).toBeGreaterThanOrEqual(.004)
  })

  it('四季林相、紫阳花坡、沙草和湿岸芦苇按实际坐标分布，植被各批次独立染色', () => {
    const matrix = new THREE.Matrix4(), tint = new THREE.Color()
    const counts: Record<string, number> = {}, faults: string[] = []
    const add = (key: string) => { counts[key] = (counts[key] ?? 0) + 1 }
    const winds: Record<string, number[]> = {
      Sunflower: [.34, .08, 1.05], DuneGrass: [.34, .08, 1.05], WatersideReeds: [.34, .08, 1.05],
      SusukiPlume: [.34, .08, 1.05], LushShrub: [.14, .18, 1.05], TeaHedge: [.14, .18, 1.05],
      HydrangeaBush: [.14, .18, 1.05], FallenLeaves: [.02, 0, .06],
    }
    for (const mesh of scene.children) {
      if (!(mesh instanceof THREE.InstancedMesh) || !mesh.userData.island || mesh.name.endsWith('Rock')) continue
      const name = mesh.name, id = mesh.userData.island
      const paint = mesh.material as THREE.ShaderMaterial
      const { sway, swayStart, swayHeight } = paint.uniforms
      expect([sway.value, swayStart.value, swayHeight.value], name).toEqual(
        treeNames.has(name) ? [1, .65, 4.8] : winds[name] ?? [.22, .04, .42])
      expect(paint.defines.CAMERA_OCCLUDER === 1).toBe(treeNames.has(name))
      expect(mesh.instanceColor?.count).toBe(mesh.count)
      if (!treeNames.has(name)) expect(mesh.userData.noReflect).toBe(true)
      const ground = mesh.geometry.getAttribute('instanceGround')
      if (grasses.includes(name)) {
        expect(ground).toBeInstanceOf(THREE.InstancedBufferAttribute)
        expect(ground.count).toBe(mesh.count)
        expect(paint.fragmentShader).toContain('mix(base, vGround, 0.78 * root)')
      }
      for (let i = 0; i < mesh.count; i++) {
        mesh.getMatrixAt(i, matrix)
        mesh.getColorAt(i, tint)
        const { x, y, z } = new THREE.Vector3().setFromMatrixPosition(matrix)
        const field = sampleEcology(x, z)
        add(id + '/' + name)
        if (field.island !== id) faults.push('island ' + name)
        if (name !== 'FallenLeaves' && field.foliageTint.some((v, c) => Math.abs(tint.toArray()[c] - v) > 1e-6))
          faults.push('tint ' + name)
        if (grasses.includes(name) && field.groundPigment.some((v, c) => Math.abs(ground.getComponent(i, c) - v) > 1e-6))
          faults.push('ground ' + name)
        if (name === 'FallenLeaves') {
          if (id === 'spring' && Math.abs(tint.r - 1.06) < 1e-5 && tint.g >= .8 && tint.g <= .92 && tint.b >= .86 && tint.b <= .95) add('pink')
          else if (id === 'autumn' && Math.abs(tint.r - 1.08) < 1e-5) {
            if (tint.g >= .28 && tint.g <= .42 && Math.abs(tint.b - .18) < 1e-5) add('red')
            else if (tint.g >= .82 && tint.g <= .94 && Math.abs(tint.b - .22) < 1e-5) add('gold')
            else faults.push('autumn litter')
          } else faults.push('petals')
        }
        if (name === 'HydrangeaBush' && id === 'main' && x >= 52 && x <= 164 && z >= -164 && z <= -46 && y >= 36 && y <= 68 &&
          field.hydrangeaSlope > .32) {
          add('cliff')
          const gap = layout.road(x, z).distance
          if (x >= 68 && x <= 158 && z >= -158 && z <= -62 && y <= 58 && gap >= 2.35 && gap <= 7.5) {
            add('roadside')
            if (Math.hypot(x - 114, z + 92) < 18) add('nearby')
          }
          const p = mesh.geometry.attributes.position, tip = new THREE.Vector3()
          for (let j = 0; j < p.count; j++) if (p.getY(j) <= -.379) {
            tip.fromBufferAttribute(p, j).applyMatrix4(matrix)
            if (tip.y >= terrainHeight(tip.x, tip.z)) faults.push('exposed hydrangea root')
          }
          if (layout.distance({ x, z }, layout.lookout) < 18) add('lookout')
          if (layout.distance({ x, z }, cliffLedges[1]) < 18) add('ledge')
          if (layout.road(x, z).distance < 2 || (Math.abs(x - layout.lookout.x) < layout.lookout.width / 2 &&
            Math.abs(z - layout.lookout.z) < layout.lookout.depth / 2)) faults.push('blocked lookout')
        }
        if (field.biome === 'coastal_dune' && name === 'DuneGrass') add('sand')
        if (field.biome === 'coastal_dune' && name === 'MeadowGrass') faults.push('beach daisies')
        if (field.biome === 'riparian_moss' && name === 'WatersideReeds') add('bank')
        if (id === 'main' && y >= 122 && name === 'SusukiPlume') add('ridge')
        if (name === 'CoastalPine' && id !== 'main' && field.windExposure <= .68) faults.push('sheltered pine')
        if (treeNames.has(name)) add(id + '/trees')
      }
    }
    process.stdout.write(`东崖紫阳花 ${counts.cliff}，湿岸芦苇 ${counts.bank}，高山芒草 ${counts.ridge}，落樱/枫叶/银杏 ${counts.pink}/${counts.red}/${counts.gold}\n`)
    expect(faults.slice(0, 10)).toEqual([])
    expect(counts.cliff).toBeGreaterThanOrEqual(100)
    expect(counts.cliff).toBeLessThanOrEqual(120)
    console.info('东坡路侧绣球、审片机位 18 m 内绣球', counts.roadside, counts.nearby)
    expect(counts.roadside).toBeGreaterThanOrEqual(30)
    expect(counts.nearby).toBeGreaterThanOrEqual(3)
    expect(counts.lookout).toBeGreaterThan(2)
    expect(counts.ledge).toBeGreaterThan(2)
    for (const name of ['autumn/AutumnMaple', 'autumn/GoldenGinkgo', 'spring/WeepingSakura', 'autumn/SusukiPlume',
      'sand', 'bank', 'ridge', 'pink', 'red', 'gold']) expect(counts[name], name).toBeGreaterThan(25)
    expect(counts['autumn/MeadowGrass'] ?? 0).toBe(0)
    for (const id of ['spring', 'autumn']) expect((counts[id + '/CoastalPine'] ?? 0) / counts[id + '/trees']).toBeLessThanOrEqual(.12)
  })

  it('远处实例降低三角形数，靠近时恢复原型并保留相同根部缓冲', () => {
    const grove = scene.children.find(m => m instanceof THREE.InstancedMesh && m.name === 'WeepingSakura') as THREE.InstancedMesh
    const far = grove.geometry
    camera.position.copy(grove.boundingSphere!.center)
    update(.02)
    const original = grove.geometry
    expect(far.attributes.position).toBe(original.attributes.position)
    expect(far.index!.count).toBeLessThan(original.index!.count * .75)
    expect(grove.visible).toBe(true)
    expect(grove.layers.isEnabled(2)).toBe(true)
    camera.position.y += grove.boundingSphere!.radius + 251
    update(.03)
    expect(grove.layers.isEnabled(2)).toBe(false)
    expect(grove.geometry).toBe(far)
    for (const kind of ['spring', 'autumn', 'steam']) {
      const mesh = joint(scene, 'Particles-' + kind) as THREE.InstancedMesh
      expect(mesh.frustumCulled).toBe(true)
      const m = new THREE.Matrix4()
      for (let i = 0; i < mesh.count; i++) {
        mesh.getMatrixAt(i, m)
        expect(mesh.boundingSphere!.containsPoint(new THREE.Vector3().setFromMatrixPosition(m))).toBe(true)
      }
    }
    camera.position.set(0, 0, 0)
    update(.04)
    expect(grove.geometry === far).toBe(true)
  })

  it('大树分块限制细节半径，草花无投影，跨过可视边界后可恢复', () => {
    for (const [name, limit, range] of [['SugiCedar', 130, Infinity], ['Sunflower', 18, 165], ['GrassTuftSoft', 14, 62],
      ['MeadowGrass', 32, 62], ['TeaHedge', 42, 175], ['LushShrub', 42, 175], ['HydrangeaBush', 42, 175], ['MossRock', 150, 175], ['LayeredCliffRock', 150, Infinity]] as const) {
      const mesh = scene.children.find(o => o.name === name && o.userData.island) as THREE.InstancedMesh
      const sphere = mesh.boundingSphere!
      const radius = name === 'Sunflower' ? 0 : sphere.radius
      const view = (gap: number) => {
        camera.position.copy(sphere.center)
        camera.position.y += gap + radius
        update(.05)
        expect(mesh.layers.mask).toBe(name === 'SugiCedar' && gap + radius <= sphere.radius + 56 ? 5 : 1)
        expect(mesh.visible).toBe(gap + radius <= range + sphere.radius)
        return mesh.geometry
      }
      const full = view(0)
      const threshold = full.hasAttribute('uv1') && limit === 42 ? 130 : limit
      let edge = 0
      if (threshold >= 125) {
        const m = new THREE.Matrix4()
        edge = -Infinity
        for (let i = 0; i < mesh.count; i++) {
          mesh.getMatrixAt(i, m)
          const b = full.boundingSphere!.clone().applyMatrix4(m)
          const h = (threshold + b.radius) ** 2 - (b.center.x - sphere.center.x) ** 2 - (b.center.z - sphere.center.z) ** 2
          if (h >= 0) edge = Math.max(edge, b.center.y + Math.sqrt(h) - sphere.center.y - radius - threshold)
        }
      }
      expect(view(threshold + edge - .01)).toBe(full)
      const far = view(threshold + edge + .01)
      expect(far.index!.count, name).toBeLessThan(full.index!.count)
      expect(far.attributes.position).toBe(full.attributes.position)
      if (grasses.includes(name) || name === 'MossRock') expect(far.attributes.instanceGround).toBe(full.attributes.instanceGround)
      if (name === 'GrassTuftSoft') expect(far.index!.count / 3).toBeLessThanOrEqual(36)
      if (name === 'Sunflower') {
        expect(view(41.99)).toBe(far)
        expect(view(42.01).index!.count).toBeLessThan(far.index!.count)
      }
      if (Number.isFinite(range)) {
        const cutoff = range + (name === 'Sunflower' ? sphere.radius : 0)
        view(cutoff - .01)
        view(cutoff + .01)
      }
      else if (name === 'SugiCedar') {
        view(56.01 + sphere.radius - radius)
        view(55.99 + sphere.radius - radius)
        expect(view(185.01)).toBe(mesh.userData.reflectGeometry)
        expect(view(185.01).index!.count).toBeLessThan(far.index!.count)
      }
      expect(view(0)).toBe(full)
    }
    camera.position.set(0, 0, 0)
    update(.06)
  })

  it('试飞坡向日葵保留降落带，三档株高、泊松间距和双级细节使同屏面数下降六成', () => {
    const lens = new THREE.PerspectiveCamera(54, 16 / 9, .1, 500)
    lens.position.copy(flightHill).add(new THREE.Vector3(-4, 3, 0))
    lens.lookAt(new THREE.Vector3().copy(sunflowerMeadow))
    lens.updateMatrixWorld()
    const view = new THREE.Frustum().setFromProjectionMatrix(new THREE.Matrix4().multiplyMatrices(lens.projectionMatrix, lens.matrixWorldInverse))
    camera.position.copy(lens.position)
    update(.065)
    const matrix = new THREE.Matrix4(), pt = new THREE.Vector3()
    const flowers: THREE.Vector3[] = [], sizes = [0, 0, 0]
    const prototype = (model('flora', 'Sunflower') as THREE.Mesh).geometry
    let full = 0, lod = 0, gap = Infinity
    for (const mesh of scene.getObjectsByProperty('name', 'Sunflower') as THREE.InstancedMesh[]) {
      if (view.intersectsSphere(mesh.boundingSphere!)) {
        full += prototype.index!.count / 3 * mesh.count
        if (mesh.visible) lod += mesh.geometry.index!.count / 3 * mesh.count
      }
      for (let i = 0; i < mesh.count; i++) {
        mesh.getMatrixAt(i, matrix)
        pt.setFromMatrixPosition(matrix)
        const dx = pt.x - sunflowerMeadow.x, dz = pt.z - sunflowerMeadow.z
        expect(Math.abs(dz - .61 * Math.sin(dx * .22))).toBeGreaterThan(1.18)
        for (const p of flowers) gap = Math.min(gap, layout.distance(p, pt))
        flowers.push(pt.clone())
        const size = matrix.getMaxScaleOnAxis()
        if (size >= .58 && size <= .76) sizes[0]++
        if (size >= .82 && size <= 1.02) sizes[1]++
        if (size >= 1.05 && size <= 1.34) sizes[2]++
      }
    }
    process.stdout.write(`试飞坡向日葵面数 ${full} → ${lod}，减少 ${((1 - lod / full) * 100).toFixed(1)}%\n`)
    expect(gap).toBeGreaterThanOrEqual(.739)
    expect(Math.min(...sizes)).toBeGreaterThan(20)
    expect(sizes.reduce((a, b) => a + b)).toBe(flowers.length)
    expect(lod).toBeGreaterThan(0)
    expect(lod).toBeLessThan(full * .4)
    camera.position.set(0, 0, 0)
    update(.066)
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

  it('石垣、茶席与椅腿保留入土段，路牌、灯笼和风铃架接地', () => {
    for (const name of Object.values(houseModels)) {
      const base = joint(scene, name + '_Stone') as THREE.Mesh
      base.geometry.computeBoundingBox()
      expect(base.geometry.boundingBox!.min.y).toBeCloseTo(-1.35, 4)
    }
    const seats = scene.getObjectsByProperty('name', 'ScenicBench')
    expect(seats).toHaveLength(benches.length)
    for (const [i, seat] of seats.entries()) {
      expect(seat.position.y).toBeCloseTo(benches[i].y, 6)
      expect(new THREE.Box3().setFromObject(seat).min.y).toBeCloseTo(benches[i].y - .22, 5)
    }
    expect(joint(scene, 'NodateParasol').position.y).toBeCloseTo(buildings.tea.y)
    const shade = joint(scene, 'NodateParasol')
    expect(new THREE.Box3().setFromObject(shade).min.y).toBeCloseTo(buildings.tea.y - .22, 5)
    const boardCount = signs.length + Object.keys(layout.trialSigns).length
    for (const [name, count, radius] of [['StoneLantern', lanterns.length + layout.prayerLamps.length + 1, .72], ['Signboard', boardCount, .55],
      ['ChimeStand', winds.length, 1.38], ['PinwheelFlower', flowers.length, .55], ['SketchEasel', easels.length, .55]] as const) {
      const nodes = scene.getObjectsByProperty('name', name)
      expect(nodes, name).toHaveLength(count)
      for (const { position: p } of nodes) {
        const sample = validateGrounding(p.x, p.z, radius, .22)
        expect(sample.ok).toBe(true)
        expect(sample.baseY).toBeCloseTo(p.y + (name === 'StoneLantern' ? .02 : 0), 5)
      }
    }
  })

  it('木渠水流、水轮、曲面跌水与可穿行拱门均按地形就位', () => {
    const channel = joint(scene, 'MillAqueduct'), wheel = joint(scene, 'Waterwheel'), arch = joint(scene, 'SeaArch')
    expect(channel.position.toArray()).toEqual([buildings.mill.x, buildings.mill.y, buildings.mill.z])
    expect(arch.position.toArray()).toEqual([seaArch.x, 0, seaArch.z])
    expect(wheel.position.toArray()).toEqual([waterwheel.x, waterwheel.y, waterwheel.z])
    for (const root of [channel, arch]) expect(joint(root, root.name + '_Pigment').layers.isEnabled(1)).toBe(true)
    const current = joint(channel, 'MillCurrent') as THREE.Mesh
    const first = current.morphTargetInfluences!.slice()
    update(.37)
    expect(current.morphTargetInfluences).not.toEqual(first)
    expect(-2.17 * wheel.rotation.z).toBeLessThan(0)
    expect(layout.millFeeder[0]).toEqual(waterfallTiers[2].lip)
    const inlet = layout.millFeeder.at(-1)!
    expect(inlet.x - channel.position.x).toBeCloseTo(7.32)
    expect(inlet.y).toBeCloseTo(74.69)
    expect(inlet.z - waterwheel.z).toBeCloseTo(.245)
    const feeder = (joint(scene, 'MillFeeder') as THREE.Mesh).geometry.attributes.position
    for (let i = 1; i < feeder.count / 7; i++) {
      expect(feeder.getY(i * 7 + 3)).toBeLessThan(feeder.getY((i - 1) * 7 + 3))
    }
    for (const name of ['MossRock', 'LayeredCliffRock']) expect((joint(joint(scene, 'Creeks'), name) as THREE.InstancedMesh).count).toBeGreaterThan(0)
    for (const [i, tier] of waterfallTiers.entries()) {
      const g = (joint(scene, 'WaterfallTier' + (i + 1)) as THREE.Mesh).geometry
      const p = g.attributes.position, mid = (p.count - 1) / 2
      expect(p.getY(0)).toBeCloseTo(tier.lip.y, 1)
      expect(p.getY(p.count - 1)).toBeCloseTo(tier.foot.y, 1)
      expect(p.getY(mid)).toBeCloseTo(.75 * tier.lip.y + .25 * tier.foot.y, 1)
    }
    const rock = (joint(arch, 'SeaArch_Pigment') as THREE.Mesh).geometry.attributes.position
    let half = Infinity
    for (let i = 0; i < rock.count; i++) if (rock.getY(i) <= 7.5) half = Math.min(half, Math.abs(rock.getX(i)))
    expect(half * 2).toBeGreaterThanOrEqual(9.17)
    for (const p of seaArchPillars) expect(Math.abs(p.x - seaArch.x) - p.radius).toBeGreaterThanOrEqual(4.59)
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

  it('红旗、云海、浅滩、故事装置和生灵随世界更新，无旧收集物', () => {
    const flag = joint(scene, 'RedWindPennant') as THREE.Mesh
    expect(flag.parent!.position.toArray()).toEqual([flightHill.x, flightHill.y, flightHill.z])
    const p = flag.geometry.attributes.position, last = p.getZ(p.count - 1)
    const visible = ['SummitChime', 'YunTea', 'LiyinChimes', 'AcheVane', 'FisheryCurtain', 'RallyBanner']
    for (const name of visible) expect(joint(scene, name).visible).toBe(false)
    camera.position.y = 148
    update(11, { summitChimeHung: true, yunParasol: true, liyinChimes: true, momoBrave: true,
      acheVane: true, rallyBanner: true, fisheryCurtain: true })
    for (const name of visible) expect(joint(scene, name).visible).toBe(true)
    expect(joint(joint(scene, 'YunTea'), 'NodateParasol')).toBeDefined()
    expect(world.props.sketches[1].position.x).toBeGreaterThan(layout.originalEasel.x)
    expect(world.props.sketches[1].position).toMatchObject(layout.railEasel)
    expect(p.getZ(0)).toBe(0)
    expect(p.getZ(p.count - 1)).not.toBeCloseTo(last)
    expect(new Set(world.liveSightings.map(s => s.id)).size).toBe(8)
    for (const name of ['SeaGlass', 'AmberPinecone', 'TreasureChest', 'TreasureGlow', 'RegattaBuoy']) {
      expect(scene.getObjectByName(name)).toBeUndefined()
    }
    const plane = (width: number) => scene.children.find(o => o instanceof THREE.Mesh &&
      o.geometry.parameters?.width === width) as THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>
    const veil = plane(1350)
    expect(veil.position.toArray()).toEqual([0, 148, -120])
    expect(veil.material.uniforms.cloudCover.value).toBeGreaterThan(.5)
    const sea = plane(3600).material.uniforms, coast = sea.coast.value.image
    expect([coast.width, coast.height]).toEqual([1280, 1280])
    expect(plane(3600).material.fragmentShader).toContain('point/960.')
    // Each edge must clamp to open water, including the rows west of the new shelf.
    const deep = THREE.DataUtils.toHalfFloat(-12), bed = THREE.DataUtils.toHalfFloat(14)
    let polluted = 0
    for (let i = 0; i < coast.width; i++) {
      for (const cell of [i, coast.width * (coast.height - 1) + i, i * coast.width, (i + 1) * coast.width - 1])
        if (coast.data[2 * cell] !== deep || coast.data[2 * cell + 1] !== bed) polluted++
    }
    expect(polluted).toBe(0)
    expect(sea.coast.value.format).toBe(THREE.RGFormat)
    expect(sea.coast.value.type).toBe(THREE.HalfFloatType)
    expect(sea.gate.value.toArray()).toEqual([layout.seaGate.x, layout.seaGate.z])
    expect(sea.pillars.value.map((v: THREE.Vector3) => v.toArray())).toEqual(seaArchPillars.map(p => [p.x, p.z, p.radius]))
    const pixel = (n: number) => Math.floor(n / .75 + coast.width / 2)
    for (const { x, z } of [...seaArchPillars, ...docks.map(d => ({ x: d.x, z: d.start })), layout.seaGate,
      ...[384, 390, 396, 400, 405, 410, 419, 430].map(x => ({ x, z: islands.east.z }))]) {
      const index = 2 * (pixel(z) * coast.width + pixel(x))
      const p = sampleEcology((pixel(x) + .5 - coast.width / 2) * .75, (pixel(z) + .5 - coast.height / 2) * .75)
      expect(THREE.DataUtils.fromHalfFloat(coast.data[index])).toBeCloseTo(THREE.MathUtils.clamp(p.coastDistance, -12, 12), 1)
      if (p.coastDistance > -12)
        expect(THREE.DataUtils.fromHalfFloat(coast.data[index + 1])).toBeCloseTo(Math.max(0, -p.elevation), 1)
    }
    update(12)
    for (const name of visible) expect(joint(scene, name).visible).toBe(false)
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
    for (const mesh of [petals, ribbons, joint(scene, 'FlowerVortex'), joint(scene, 'PuffFruitAura')])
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

  it('两岛落花落叶有弧度并遍布林冠，雾团面向镜头，港口保留三枚小风铃', () => {
    for (const name of ['Particles-spring', 'Particles-autumn', 'Particles-autumn-ginkgo']) {
      const mesh = joint(scene, name) as THREE.InstancedMesh
      expect(mesh.userData.noReflect).toBe(true)
      expect(mesh.geometry).not.toBeInstanceOf(THREE.IcosahedronGeometry)
      mesh.geometry.computeBoundingBox()
      expect(mesh.geometry.boundingBox!.getSize(new THREE.Vector3()).z).toBeGreaterThan(.1)
      const bounds = new THREE.Box3(), m = new THREE.Matrix4()
      for (let i = 0; i < mesh.count; i++) {
        mesh.getMatrixAt(i, m)
        bounds.expandByPoint(new THREE.Vector3().setFromMatrixPosition(m))
      }
      const span = bounds.getSize(new THREE.Vector3())
      expect(Math.min(span.x, span.z)).toBeGreaterThan(115)
    }
    for (const name of ['Particles-steam', 'CurrySteam', 'WaterfallSpray']) {
      const mesh = joint(scene, name) as THREE.InstancedMesh
      expect(mesh.geometry).toBeInstanceOf(THREE.PlaneGeometry)
      expect(mesh.geometry.getAttribute('age').count).toBe(mesh.count)
      expect(mesh.userData.noReflect).toBe(true)
      const material = mesh.material as THREE.ShaderMaterial
      expect(material.vertexShader).toContain('center.xy += offset')
      expect(material.fragmentShader).toContain('smoothstep')
      expect(material.depthWrite).toBe(false)
    }
    for (const name of ['LightShaft', 'DappledSunlight']) {
      const objects = scene.getObjectsByProperty('name', name)
      expect(objects).toHaveLength(layout.sunbeams.length)
      expect(objects.every(o => o.userData.noReflect)).toBe(true)
    }
    const birds = scene.getObjectsByProperty('name', 'ShimaEnaga')
    expect(birds).toHaveLength(9)
    for (const bird of birds) expect(bird.scale.toArray()).toEqual([.42, .42, .42])
    const bells = joint(scene, 'LiyinChimes').getObjectsByProperty('name', 'EdoChime')
      .filter(bell => Math.abs(bell.position.z - docks[0].start) < .1)
    expect(bells).toHaveLength(3)
    for (const bell of bells) expect(bell.scale.x).toBeCloseTo(.44)
  })
})
