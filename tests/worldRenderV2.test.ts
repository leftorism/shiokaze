import * as THREE from 'three'
import { beforeAll, describe, expect, it, vi } from 'vitest'
import { houseModels, joint, model } from '../src/render/models'
import { gouache, PixelRenderer, ShadowCamera, swayDepthMaterial } from '../src/render/pixelRenderer'
import { idle, PlayerPhysics, STEP } from '../src/player/playerPhysics'
import { CameraRig } from '../src/player/cameraRig'
import { buildWorld, type WorldStoryState } from '../src/world/worldBuilder'
import { distantFlora } from '../src/world/glbSceneUpgrade'
import * as archipelago from '../src/world/archipelagoV2'
import * as terrain from '../src/world/islandTerrain'
import * as layout from '../src/world/islandLayout'
import {
  benches, buildings, cliffLedges, docks, easels, flightHill, flowers, islandIds, islands, lanterns, seaArch, seaArchPillars,
  signs, sunflowerMeadow, terrainHeight, travelers, validateGrounding, waterfallTiers, waterwheel, winds,
} from '../src/world/archipelagoV2'

const arch = archipelago as Record<string, any>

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

  it('所有 discard 均受脚下瓦片和胸口射线保护，掠射角使用坡度偏移', () => {
    const s = gouache(0xffffff, 'painted', true).fragmentShader
    const guard = 'if(!support && world.y > playerFootY + 0.48 && along > 0.35 && along < reach - 0.78){'
    expect(s).toContain(guard)
    expect(s).toContain('lessThanEqual(abs(world.xz-standingRoof.xy),standingRoof.zw)')
    expect(s).toContain('.36+min(.66,along*.08)')
    expect(s).toContain('turn*disk[i]')
    const block = s.split(guard)[1].split('}')[0]
    expect(block).toContain('bayer4(')
    expect(block.match(/discard;/g)).toHaveLength(2)
    expect(s.replace(block, '')).not.toContain('discard')
    expect(s).toContain('max(0.00034, 0.00115 * (1.0 - abs(dot(normal, sun))))')
    expect(s).toContain('step(coord.z-bias,')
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
  const dip = vi.fn(), player = new PlayerPhysics(), camera = new THREE.PerspectiveCamera()
  const update = (seconds: number, story: WorldStoryState = {}) =>
    world.update(player, seconds, camera, player, { worldStory: story })
  beforeAll(() => {
    world = buildWorld({ onOarDip: dip })
    scene = world.scene
    update(0)
  }, 30000)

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
        expect(g.boundingBox!.getSize(v).x).toBeLessThanOrEqual(64)
        expect(g.boundingBox!.getSize(v).z).toBeLessThanOrEqual(64)
        let radiusSq = 0
        for (const i of g.index!.array) radiusSq = Math.max(radiusSq, v.fromBufferAttribute(g.attributes.position, i).distanceToSquared(g.boundingSphere!.center))
        expect(Math.sqrt(radiusSq)).toBeCloseTo(g.boundingSphere!.radius, 6)
      }
    }
  })

  it('手绘码头按模数覆盖三段步行面，石窟、庭院和见晴台保留贴图及投影', () => {
    const decks = scene.getObjectsByProperty('name', 'TimberPierModule') as THREE.InstancedMesh[]
    expect(decks).toHaveLength(1)
    const [deck] = decks
    expect(deck.isInstancedMesh).toBe(true)
    expect(deck.count).toBe(19)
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
      expect(row(above[i], 12)).toEqual(row(fall, 0))
      expect(row(below[i], 0)).toEqual(row(fall, 32))
      const direction = new THREE.Vector3().copy(waterfallTiers[i].pool).sub(waterfallTiers[i].foot).setY(0)
      for (let r = 1; r <= 7; r++) for (const side of [0, 16])
        expect(row(below[i], r)[side].sub(row(below[i], r - 1)[side]).dot(direction)).toBeGreaterThan(0)
    }
    if (arch.westEstuary?.length) {
      const west = joint(creeks, 'WestEstuary') as THREE.Mesh
      const start = row(west, 0)[8], end = row(west, arch.westEstuary.length - 1)[8]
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
        const lip = (arch.westEstuary as typeof layout.bambooCreek).findIndex(a => layout.distance(a, tier.lip) < .001)
        expect(lip).toBeGreaterThan(0)
        expect(row(west, lip)).toEqual(row(curtain, 0))
        expect(row(west, lip + 1)).toEqual(row(curtain, 32))
        expect(west.geometry.index!.count).toBe((arch.westEstuary.length - 1 - tiers.length) * 18 * 6)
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

  it('泉潭岸石和花丛落在低岸，溪流与潭水外沿下折入土', () => {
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
      expect(Number.isInteger(rows)).toBe(true)
      for (let i = 0; i < (pool ? rows : rows * 2); i++) {
        const rim = pool ? i + 1 : Math.floor(i / 2) * 17 + (i % 2) * 16
        const edge = (pool ? 49 : rows * 17) + i
        expect(used.has(edge)).toBe(true)
        const x = p.getX(edge), z = p.getZ(edge)
        expect(Math.hypot(p.getX(rim) - x, p.getZ(rim) - z)).toBeCloseTo(.28, 4)
        expect(p.getY(edge)).toBeLessThanOrEqual(p.getY(rim) - .379)
        expect(p.getY(edge)).toBeLessThan(terrainHeight(x, z))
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

  it('全图十五种原型、乔木间距、八点根圈和实际根尖全数复核', () => {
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
        const key = [Math.floor(x / 64), Math.floor(z / 64)].join(',')
        if (tile && key !== tile) faults.push('mixed tiles')
        tile = key
        if (Math.abs(y - terrainHeight(x, z)) > .00002) faults.push(batch.name + ' base')
        if (batch.name === 'Sunflower' && (Math.abs(x - sunflowerMeadow.x) > sunflowerMeadow.halfWidth ||
          Math.abs(z - sunflowerMeadow.z) > sunflowerMeadow.halfDepth)) faults.push('flower outside meadow')
        if (!tree) continue
        trees.push(p)
        if (!layout.obstructed(x, y, z) || !layout.obstructed(x + .28 * matrix.getMaxScaleOnAxis(), y + .5, z))
          faults.push('missing trunk ' + batch.name)
        if (layout.obstructed(x, y + 12, z)) faults.push('blocked over crown ' + batch.name)
        if (distanceToBath(p) <= 10.8) faults.push('bath blocked ' + batch.name)
        if (archipelago.hikerCamps.some(site => layout.distance(site, p) < 7.4) ||
          cliffLedges.some(site => layout.distance(site, p) < 6.2) ||
          sites.some(site => layout.distance(site, p) <= (y >= 110 ? 7.4 : 6.5)))
          faults.push(`${batch.name} in camera clearance at ${x}, ${z}`)
        const rim = validateGrounding(x, z, .85, .55)
        const radius = Math.max(1.28, rootRadius * matrix.getMaxScaleOnAxis() * 1.15)
        const outer = validateGrounding(x, z, radius, .55)
        maxDrop = Math.max(maxDrop, outer.drop)
        if (!rim.ok || !validateGrounding(x, z, 1, .55).ok || !outer.ok)
          faults.push(JSON.stringify({ x, y, z, rim }))
        if (batch.name === 'SugiCedar' && (y < 115 || y > 174)) faults.push('cedar altitude')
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
    expect(Object.keys(counts)).toHaveLength(15)
    expect(counts.MeadowGrass).toBeGreaterThanOrEqual(2800)
    expect(counts.MeadowGrass).toBeLessThanOrEqual(4000)
    const grass = scene.getObjectsByProperty('name', 'MeadowGrass') as THREE.InstancedMesh[]
    expect(new Set(grass.map(g => g.userData.island))).toEqual(new Set(islandIds))
    const tufts: THREE.Vector3[] = []
    for (const g of grass) {
      expect(g.isInstancedMesh).toBe(true)
      const material = g.material as THREE.ShaderMaterial
      expect(material.uniforms.sway.value).toBeGreaterThan(0)
      expect(material.vertexShader).toContain('smoothstep(0.10, 0.48, rawLocalY)')
      const p = g.geometry.attributes.position
      const roots = Array.from({ length: p.count }, (_, i) => i).filter(i => p.getY(i) < -.089)
      expect(roots.length).toBeGreaterThan(0)
      for (let i = 0; i < g.count; i++) {
        g.getMatrixAt(i, matrix)
        tufts.push(new THREE.Vector3().setFromMatrixPosition(matrix))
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
    expect(trees.length).toBeGreaterThan(1000)
    expect(counts.Sunflower).toBeGreaterThan(400)
    expect(closest).toBeGreaterThanOrEqual(3.8)
    expect(faults.slice(0, 10)).toEqual([])
  }, 15000)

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
    camera.position.y += 250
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

  it('按包围球边缘切换杉树和向日葵，草花无投影，跨过可视边界后可恢复', () => {
    for (const [name, limit, range] of [['SugiCedar', 108, Infinity], ['Sunflower', 44, 165], ['MeadowGrass', 85, 86]] as const) {
      const mesh = joint(scene, name) as THREE.InstancedMesh
      const sphere = mesh.boundingSphere!
      const view = (gap: number) => {
        camera.position.copy(sphere.center)
        camera.position.y += sphere.radius + gap
        update(.05)
        expect(mesh.layers.mask).toBe(name === 'SugiCedar' && gap <= 56 ? 5 : 1)
        expect(mesh.visible).toBe(gap <= range)
        return mesh.geometry
      }
      const full = view(0)
      expect(view(limit - .01)).toBe(full)
      const far = view(limit + .01)
      expect(far.index!.count).toBeLessThan(full.index!.count)
      expect(far.attributes.position).toBe(full.attributes.position)
      if (Number.isFinite(range)) { view(range - .01); view(range + .01) }
      else {
        view(56.01)
        view(55.99)
        expect(view(185.01).index!.count).toBeLessThan(far.index!.count)
      }
      expect(view(0)).toBe(full)
    }
    camera.position.set(0, 0, 0)
    update(.06)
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
          former += (gap <= (tree ? 155 : 85) ? full : far) * mesh.count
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
    for (const [name, count, radius] of [['StoneLantern', lanterns.length + 1, .72], ['Signboard', signs.length, .55],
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
    expect(world.props.sketches[1].position.x).toBeGreaterThan(easels[1].x)
    expect(p.getZ(0)).toBe(0)
    expect(p.getZ(p.count - 1)).not.toBeCloseTo(last)
    expect(new Set(world.liveSightings.map(s => s.id)).size).toBe(8)
    for (const name of ['SeaGlass', 'AmberPinecone', 'DriftBottle', 'TreasureChest', 'TreasureGlow', 'RegattaBuoy']) {
      expect(scene.getObjectByName(name)).toBeUndefined()
    }
    const plane = (width: number) => scene.children.find(o => o instanceof THREE.Mesh &&
      o.geometry.parameters?.width === width) as THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>
    const veil = plane(1350)
    expect(veil.position.toArray()).toEqual([0, 148, -120])
    expect(veil.material.uniforms.cloudCover.value).toBeGreaterThan(.5)
    const coast = plane(3600).material.uniforms.coast.value.image
    expect([coast.width, coast.height]).toEqual([1024, 1024])
    const pixel = (n: number) => Math.floor((n + 640) / 1.25)
    for (const { x, z } of [...seaArchPillars, ...docks.map(d => ({ x: d.x, z: d.start })), layout.seaGate]) {
      expect(coast.data[pixel(z) * 1024 + pixel(x)]).toBeLessThan(100)
    }
    update(12)
    for (const name of visible) expect(joint(scene, name).visible).toBe(false)
  })
})
