import { describe, expect, it, vi } from 'vitest'
import * as THREE from 'three'
import { joint, libraries, model } from '../src/render/models'
import { isTraveler } from '../src/game/expedition'
import { KIYOMIZU_STAGE_DECK, MIRROR_CAUSEWAY, RESONANCE_CHIME_RINGS, SANCTUARY_MODEL_NODES, SKY_KOI_ORBITS } from '../src/game/v30Contracts'
import { islanders, residentModels, residentNames, residentSites } from '../src/entities/npcs'
import { sugarGliderAvatar } from '../src/player/sugarGliderAvatar'
import { PlayerPhysics } from '../src/player/playerPhysics'
import { buildSkiff } from '../src/world/propBuilders'
import { gouache, renderSize } from '../src/render/pixelRenderer'
import { batch, cluster } from '../src/world/model'
import { createGLBPropsFactory, glbLibraries } from '../src/world/glbSceneUpgrade'

describe('Blender GLB → 水粉着色器', () => {
  it('十库保留顶点色，透明件和小道具不进阴影层', () => {
    expect(libraries).toEqual(['hefeng', 'post_skiff', 'landmarks', 'neighbors', ...glbLibraries, 'expansion', 'sanctuary'])
    const glass = new Set<string>()
    for (const library of libraries) {
      const scene = model(library, 'Scene')
      let meshes = 0
      scene.traverse(node => {
        if (!(node instanceof THREE.Mesh)) return
        meshes++
        const { geometry, material, name } = node
        expect(geometry.getAttribute('color').count, name).toBe(geometry.getAttribute('position').count)
        expect(material.vertexColors, name).toBe(true)
        expect(node.layers.isEnabled(0), name).toBe(true)
        if (name.endsWith('_Glass')) {
          glass.add(name)
          expect(material, name).toBeInstanceOf(THREE.MeshStandardMaterial)
          expect(material, name).toMatchObject({ transparent: true, depthWrite: false })
          expect(material.opacity, name).toBeCloseTo(name === 'SeaGlass_Glass' ? .55 : .38)
          expect(node.layers.isEnabled(1), name).toBe(false)
        } else {
          expect(material, name).toBeInstanceOf(THREE.ShaderMaterial)
          expect(material, name).toMatchObject({ transparent: false, depthWrite: true })
          expect(material.uniforms.shadowMap, name).toBe(gouache(0xffffff, 'painted').uniforms.shadowMap)
          let asset = node as THREE.Object3D
          while (asset.parent && asset.parent !== scene) asset = asset.parent
          const caster = ['hefeng', 'post_skiff', 'neighbors'].includes(library) ||
            (library === 'expansion' && !!asset.getObjectByName(asset.name + 'Head')) ||
            ['Torii', 'Belfry', 'PostOffice', 'TownInn', 'FisheryHouse', 'WatermillHouse', 'OnsenRyokan', 'GlassWorkshop',
              'Lighthouse', 'TaikoBridge', 'Waterwheel', 'MillAqueduct', 'SeaArch', 'FishingSkiff', 'GreatSeaTorii',
              'KiyomizuStage', 'GinzanBathhouse', 'GasshoWatermill', 'PetalWindmill', 'WisteriaPergola',
              'SkyRuinIsland', 'SanctuaryTemple'].includes(asset.name)
          expect(node.layers.isEnabled(1), name).toBe(caster)
        }
      })
      expect(meshes, library).toBeGreaterThan(0)
    }
    expect(glass).toEqual(new Set(['EdoChime_Glass', 'GlassWorkshop_Glass', 'Lighthouse_Glass',
      'OnsenRyokan_Glass', 'ShishiOdoshi_Glass', 'HinokiBath_Glass', 'SeaGlass_Glass', 'DriftBottle_Glass']))
  })

  it('神域库的 22 个独立根节点与契约一致，动画支点可单独克隆', () => {
    const scene = model('sanctuary', 'Scene')
    expect(scene.children).toHaveLength(22)
    expect(scene.children.map(node => node.name)).toEqual(SANCTUARY_MODEL_NODES)
    for (const name of SANCTUARY_MODEL_NODES) {
      const source = joint(scene, name)
      expect(source.parent).toBe(scene)
      const copy = model('sanctuary', name)
      expect(copy.parent).toBeNull()
      expect(new THREE.Box3().setFromObject(copy, true).isEmpty(), name).toBe(false)
      copy.traverse(node => {
        if (!(node instanceof THREE.Mesh)) return
        const position = node.geometry.getAttribute('position')
        expect(node.geometry.getAttribute('uv').count, node.name).toBe(position.count)
        expect(node.geometry.getAttribute('normal').count, node.name).toBe(position.count)
        expect(node.geometry.index.count, node.name).toBeGreaterThan(0)
      })
    }
    for (const [parent, children] of Object.entries({
      PetalWindmill: ['PetalWheel'], SkyRuinIsland: ['AstrolabeRing'], SanctuaryTemple: ['SanctuaryBell'],
      SkyKoiSpirit: ['SkyKoiHead', 'SkyKoiMid'], SkyKoiMid: ['SkyKoiTail', 'SkyKoiFinL', 'SkyKoiFinR'],
      OrigamiGuideBird: ['OrigamiBody'], OrigamiBody: ['OrigamiWingL', 'OrigamiWingR'],
    })) {
      for (const name of children) {
        const pivot = joint(scene, name)
        expect(pivot.parent?.name).toBe(parent)
        expect(joint(pivot, name + '_Pigment')).toBeInstanceOf(THREE.Mesh)
        const copy = model('sanctuary', parent)
        joint(copy, name).rotation.z = .35
        expect(pivot.rotation.z).toBeCloseTo(0)
      }
    }
    const material = (name: string) =>
      (joint(scene, name) as THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>).material
    for (const name of ['CC0_GinzanGasLamp', 'GinzanBathhouse', 'WisteriaPergola', 'WindDewNook'])
      expect(material(name + '_PigmentGlow').uniforms.emissive.value.r, name).toBeCloseTo(.52)
    expect(material('PetalWindmill_Pigment').defines.GROUND_BLEND).toBe(1)
    for (const name of ['PetalWheel', 'KiyomizuStage', 'SkyRuinIsland', 'SanctuaryBell', 'SkyKoiTail', 'OrigamiWingR'])
      expect(material(name + '_Pigment').defines.GROUND_BLEND, name).toBeUndefined()
  })

  it('神域库按米对齐镜海净空、悬台、浮岛、云鲤和风雀', () => {
    const scene = model('sanctuary', 'Scene')
    scene.updateMatrixWorld(true)
    const bounds = (name: string) => new THREE.Box3().setFromObject(joint(scene, name), true)
    const height = (name: string, x: number, from: number, direction: number) =>
      new THREE.Raycaster(new THREE.Vector3(x, from, 0), new THREE.Vector3(0, direction, 0))
        .intersectObject(joint(scene, name), true)[0]?.point.y
    const gate = MIRROR_CAUSEWAY.torii
    expect(bounds('GreatSeaTorii').max.y).toBeCloseTo(gate.height)
    expect(bounds('GreatSeaTorii').min.y).toBeLessThan(0)
    for (const x of [-5, 0, 5]) expect(height('GreatSeaTorii', x, 0, 1)).toBeCloseTo(gate.clearHeight)
    for (const x of [-gate.pillarHalfSpan, gate.pillarHalfSpan])
      expect(height('GreatSeaTorii', x, -4, 1)).toBeLessThan(0)
    const ring = RESONANCE_CHIME_RINGS.find(site => site.x === gate.x && site.z === gate.z)!
    const hoop = bounds('ResonanceBellRing')
    const scale = ring.radius / 6.68
    expect(Math.max(-hoop.min.x, hoop.max.x) * scale).toBeLessThan(gate.pillarHalfSpan - gate.pillarRadius)
    expect(ring.y + hoop.max.y * scale).toBeLessThan(gate.clearHeight)
    const bell = bounds('SanctuaryBell')
    for (const side of [-1, 1]) {
      for (const x of [bell.min.x, 0, bell.max.x]) {
        const ray = new THREE.Raycaster(new THREE.Vector3(x, 4, side * 12), new THREE.Vector3(0, 0, -side))
        expect(ray.intersectObject(joint(scene, 'SanctuaryTemple_Pigment'))).toHaveLength(0)
      }
    }
    const stage = bounds('KiyomizuStage')
    expect(stage.max.x).toBeCloseTo(KIYOMIZU_STAGE_DECK.halfWidthX)
    expect(stage.max.z).toBeCloseTo(KIYOMIZU_STAGE_DECK.halfDepthZ)
    expect(stage.min.y).toBeCloseTo(-18)
    expect(height('KiyomizuStage', 0, 2, -1)).toBeCloseTo(0)
    expect(height('SkyRuinIsland', 9.8, 2, -1)).toBeCloseTo(0)
    expect(bounds('SkyKoiSpirit').getSize(new THREE.Vector3()).z).toBeCloseTo(SKY_KOI_ORBITS[0].lengthMeters, 0)
    expect(bounds('SkyKoiHead').min.z).toBeLessThan(-12)
    expect(bounds('SkyKoiTail').max.z).toBeGreaterThan(12)
    expect(bounds('OrigamiGuideBird').getSize(new THREE.Vector3()).x).toBeCloseTo(.85 * 1.45)
    expect(bounds('WindDewNook').max.y).toBeCloseTo(1.1, 1)
  })

  it('植物库包含二十一种独立原型，地表草本保留入土段和轻量面数', () => {
    const root = model('flora', 'Scene')
    expect(root.children).toHaveLength(21)
    for (const name of ['GrassTuftSoft', 'CloverPatch', 'DuneGrass', 'WatersideReeds', 'SusukiPlume', 'FallenLeaves']) {
      const mesh = joint(root, name) as THREE.Mesh
      expect(mesh.parent).toBe(root)
      // Budget the authored blades and seed heads independently of runtime LOD.
      expect(mesh.geometry.index!.count / 3, name).toBeLessThanOrEqual(name === 'GrassTuftSoft' ? 105 : 185)
      mesh.geometry.computeBoundingBox()
      expect(mesh.geometry.boundingBox!.min.y).toBeLessThan(0)
      expect(mesh.geometry.hasAttribute('instanceGround')).toBe(false)
    }
  })

  it('扩充库保留生灵、营地和波波，海萤发光件使用独立材质', () => {
    const root = model('expansion', 'Scene')
    for (const id of ['CloudButterfly', 'HermitCrab', 'SeaFireflyCluster', 'CampfirePot', 'Nami'])
      expect(joint(root, id).parent).toBe(root)
    const glow = joint(root, 'SeaFireflyCluster_PigmentGlow') as THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>
    expect(glow.material.uniforms.emissive.value.b).toBeCloseTo(.32)
    expect(glow.material.uniforms.shadowMap).toBe(gouache(0xffffff, 'painted').uniforms.shadowMap)
  })

  it('建筑玻璃保留暖光，灯果内芯发光不影响普通水粉材质', () => {
    const glass = model('architecture', 'Lighthouse_Glass') as THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial>
    expect(glass.material.emissive.r).toBeCloseTo(.12)
    expect(glass.material.emissive.b).toBeCloseTo(.0864, 4)
    const fruit = model('props', 'PuffFruit')
    const core = joint(fruit, 'PuffFruit_PigmentGlow') as THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>
    const shell = joint(fruit, 'PuffFruit_Pigment') as THREE.Mesh
    expect(core.material.uniforms.emissive.value.r).toBeCloseTo(.57)
    expect(core.material.fragmentShader).toContain('gl_FragColor.rgb += emissive')
    expect(shell.material).toBe(gouache(0xffffff, 'painted'))
    expect(gouache(0xffffff, 'painted').uniforms.emissive).toBeUndefined()
  })

  it('model 可直接传给道具工厂，重挂花瓣不改变原型和带父节点的副本', () => {
    const flower = createGLBPropsFactory(model).pinwheel()
    expect(flower.root.parent).toBeNull()
    expect(flower.petals).toHaveLength(7)
    const parent = new THREE.Group()
    const copy = model('props', 'PinwheelFlower', parent)
    expect(copy.parent).toBe(parent)
    expect(joint(copy, 'PinwheelPetal').parent).toBe(copy)
    expect(joint(copy, 'PinwheelPetal')).not.toBe(flower.petals[0])
    flower.update(2, false)
    expect(flower.root.quaternion.toArray().every(Number.isFinite)).toBe(true)
    flower.update(2.01, true)
    const start = flower.rotor.rotation.y
    flower.update(2.21, true)
    const peak = flower.petals[0].rotation.x
    const disk = joint(flower.root, 'PinwheelStem_Pigment') as THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>
    expect(disk.material.uniforms.spin.value).toBe(flower.rotor.rotation.y)
    expect(Math.abs(flower.root.rotation.z)).toBeGreaterThan(.001)
    expect(flower.rotor.rotation.y - start).toBeGreaterThan(.65)
    flower.update(3.51, true)
    expect(peak).toBeGreaterThan(flower.petals[0].rotation.x + .1)
    expect(flower.petals[0].rotation.x).toBeCloseTo(1.27, 2)
    expect(flower.root.rotation.z).toBeCloseTo(0, 3)
    flower.update(5, false)
    expect(flower.petals[0].rotation.x).toBeCloseTo(.17, 2)
  })

  it('读档时已领取的灯果不重播吸收动画', () => {
    const player = new PlayerPhysics()
    const site = { id: 'fruit-1', x: player.x, y: player.y + .94, z: player.z }
    const props = createGLBPropsFactory(model).place(new THREE.Scene(), { finds: [site] })
    props.update(0, { player, rewards: new Set([site.id]) })
    expect(props.pickups[0].root.visible).toBe(false)
    expect(props.pickups[0].progress).toBe(1)
  })

  it('禾风只切换模型自带的草帽，集合与布尔输入都不会挂载额外模型', () => {
    const avatar = sugarGliderAvatar(new THREE.Scene()), player = new PlayerPhysics()
    const hat = joint(avatar.animal, 'Hat')
    expect(avatar.hat).toBe(hat)
    expect(hat.visible).toBe(false)
    const count = avatar.root.getObjectsByProperty('isObject3D', true).length
    avatar.setOutfits(new Set(['hat']))
    expect(hat.visible).toBe(true)
    avatar.setOutfits(false)
    expect(hat.visible).toBe(false)
    avatar.setOutfits(true)
    player.mode = 'glide'
    for (let i = 0; i < 30; i++) avatar.update(player, i / 60)
    expect(avatar.state.wing).toBeGreaterThan(.99)
    expect(hat.visible).toBe(true)
    expect(avatar.root.getObjectsByProperty('name', 'Hat')).toEqual([hat])
    avatar.setOutfits(new Set())
    expect(hat.visible).toBe(false)
    expect(avatar.root.getObjectsByProperty('isObject3D', true)).toHaveLength(count)
    avatar.dispose()
  })

  it('禾风落座时卷尾，七节尾骨起身后恢复，腕部只挂一根竹竿', () => {
    const avatar = sugarGliderAvatar(new THREE.Scene()), player = new PlayerPhysics()
    const tail = avatar.rig.tail
    expect(tail).toHaveLength(7)
    for (let i = 0; i < 60; i++) avatar.update(player, i / 60, { seated: true })
    const curl = tail[0].quaternion.clone(), height = avatar.rig.pelvis.position.y
    for (let i = 60; i < 120; i++) avatar.update(player, i / 60, { fishing: { tension: 1 } })
    expect(tail[0].quaternion.angleTo(curl)).toBeGreaterThan(.7)
    expect(avatar.rig.pelvis.position.y).toBeGreaterThan(height + .2)
    const rod = joint(avatar.toolSocket, 'FishingRod')
    expect(rod.visible).toBe(true)
    expect(joint(rod, 'RodTip').position.z).toBeGreaterThan(.4)
    expect(avatar.root.getObjectsByProperty('name', 'FishingRod')).toHaveLength(1)
    avatar.dispose()
  })

  it('入道云使用独立的细分球面和径向法线', () => {
    const root = new THREE.Group()
    const cloud = cluster(root, 0xffffff, 0, 0, 0, 1, 1, 1, true)
    const leaves = cluster(root, 0xffffff, 0, 0, 0, 1, 1, 1)
    const positions = cloud.geometry.getAttribute('position')
    expect(positions.count).toBe(540)
    expect(positions.count).toBeGreaterThan(leaves.geometry.getAttribute('position').count)
    expect(cloud.geometry.getAttribute('normal').array).toEqual(positions.array)
  })

  it('三种画风均为 1×，高 DPI 和超宽屏保比例限幅', () => {
    expect(renderSize(1280, 720, 1, 0)).toEqual({ width: 1280, height: 720 })
    for (const [width, height, density] of [[1920, 1080, 1], [2560, 1440, 1], [1920, 1080, 2], [3840, 2160, 2]]) {
      expect(renderSize(width, height, density, 0)).toEqual({ width: 1920, height: 1080 })
      for (const style of [1, 2]) expect(renderSize(width, height, density, style)).toEqual({ width: 1920, height: 1080 })
    }
    for (const [width, height] of [[3440, 1440], [1440, 3120], [2657, 1639]]) {
      const result = renderSize(width, height, 2.5, 0)
      expect(result.width * result.height).toBeLessThanOrEqual(2073600)
      expect(result.width / result.height).toBeCloseTo(width / height, 2)
    }
  })

  it('船身按实际材质组统计批次，顶点色完整且没有非有限顶点', () => {
    const skiff = buildSkiff(new THREE.Scene())
    let draws = 0
    skiff.traverse(node => {
      if (!(node instanceof THREE.Mesh)) return
      draws += Array.isArray(node.material) ? node.geometry.groups.length : 1
      const position = node.geometry.getAttribute('position'), colors = node.geometry.getAttribute('color')
      expect(colors.count).toEqual(position.count)
      expect(new Set(colors.array).size).toBeGreaterThan(12)
      expect(position.array.every(Number.isFinite)).toBe(true)
      expect(node.layers.isEnabled(1)).toBe(true)
      expect(node.material).toBe(gouache(0xffffff, 'painted'))
    })
    expect(draws).toBeGreaterThan(0)
    expect(draws).toBeLessThan(12)
    expect(new THREE.Box3().setFromObject(skiff).max.y).toBeGreaterThan(5)
  })

  it('十五位邻里和旅人各有独立身体、头部、手臂。地标含清透玻璃、短册及活动钟', () => {
    const scene = new THREE.Scene()
    expect(new Set(Object.values(residentModels)).size).toBe(16)
    for (const name of residentNames) {
      const id = residentModels[name]
      if (name === '团子') {
        expect(joint(model('wildlife', id), 'CatTail').parent?.name).toBe('CalicoCat')
        continue
      }
      const root = model(isTraveler(name) || name === '波波' ? 'expansion' : 'neighbors', id, scene)
      for (const part of ['Head','Body','ArmL','ArmR']) expect(joint(root, id + part).children.length).toBeGreaterThan(0)
    }
    for (const name of ['Torii','EdoChime','StoneLantern','Jizo','Belfry']) model('landmarks', name, scene)
    expect(joint(scene, 'GreatBell').parent?.name).toBe('Belfry')
    expect(joint(scene, 'Tanzaku').parent?.name).toBe('EdoChime')
    const glass = joint(scene, 'EdoChime_Glass') as THREE.Mesh
    expect(glass.material).toMatchObject({ transparent: true, depthWrite: false })
    scene.traverse(node => {
      if (!(node instanceof THREE.Mesh) || node === glass) return
      let asset = node as THREE.Object3D
      while (asset.parent && asset.parent !== scene) asset = asset.parent
      expect(node.layers.isEnabled(1)).toBe(!['EdoChime', 'StoneLantern', 'Jizo'].includes(asset.name))
      expect(node.material.vertexColors).toBe(true)
      expect(node.material.defines.CAMERA_OCCLUDER).toBeUndefined()
    })
  })

  it('十六处注视与气泡，松伯转头呼吸，玄叔扫地，团子摆尾，远离后隐藏', () => {
    const bubbles: { textContent: string; hidden: boolean }[] = []
    vi.stubGlobal('document', { createElement: () => ({ style: {} }), getElementById: () => ({ append: (item: typeof bubbles[number]) => bubbles.push(item) }) })
    try {
      const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera(52, 16 / 9, .1, 100)
      const update = islanders(scene), site = residentSites.松伯
      expect(residentNames).toHaveLength(16)
      expect(scene.children).toHaveLength(16)
      expect(bubbles).toHaveLength(16)
      const player = new PlayerPhysics({ ...site, x: site.x + 2 })
      camera.position.set(site.x, site.y + 2, site.z + 6)
      camera.lookAt(site.x, site.y + 1, site.z)
      update(player, .1, camera, site, false)
      const bubble = bubbles.find(item => item.textContent?.startsWith('松伯'))
      expect(bubble?.hidden).toBe(false)
      const head = joint(scene, 'SongboHead'), before = head.position.y
      expect(head.rotation.y).toBeGreaterThan(.1)
      update(player, .6, camera, site, false)
      expect(head.position.y).not.toBe(before)
      update(player, 1, camera, residentSites.云婆婆, false)
      expect(bubble?.hidden).toBe(true)
      expect(joint(scene, 'Songbo').visible).toBe(false)
      let time = 1
      for (const name of residentNames) {
        const p = residentSites[name]
        Object.assign(player, p)
        camera.position.set(p.x, p.y + 2, p.z + 6)
        camera.lookAt(p.x, p.y + 1, p.z)
        update(player, ++time, camera, p, false)
        const root = joint(scene, residentModels[name])
        expect(root.visible, name).toBe(true)
        const foot = new THREE.Box3().setFromObject(root, true).min.y
        expect(Math.abs(foot - p.y), name + ' 脚底偏移 ' + (foot - p.y)).toBeLessThan(.1)
        expect(root.position).toMatchObject({ x: p.x, y: p.y, z: p.z })
        expect(bubbles.find(item => item.textContent === name + '  ···')?.hidden, name).toBe(false)
        if (name === '玄叔' || name === '团子') {
          const rotation = joint(root, name === '玄叔' ? 'GenArmR' : 'CatTail').rotation
          const initial = rotation.clone()
          update(player, time + .38, camera, p, false)
          expect(rotation.equals(initial)).toBe(false)
        }
      }
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('P1-11 树冠经分批后仍有独立片元裁切宏，不污染同色非植被', () => {
    const root = new THREE.Group()
    cluster(root, 0x00ff00, 0, 0, 0, 1, 1, 1)
    batch(root, true, true)
    const leaves = (root.children[0] as THREE.Mesh).material as THREE.ShaderMaterial
    expect(leaves.defines.CAMERA_OCCLUDER).toBe(1)
    expect(leaves.fragmentShader).not.toContain('gl_FragCoord')
    expect(leaves.fragmentShader).toContain('world.y > playerFootY + 0.48')
    expect(leaves.fragmentShader).not.toContain('if(dist<3.4) discard;')
    expect(leaves.fragmentShader).toContain('if (reflectionClip < 0.5 && occluderEnabled > 0.5)')
    expect(leaves.fragmentShader).toContain('if (dist < 0.85) discard;')
    expect(leaves.fragmentShader).toContain('if (keep < 0.18) discard;')
    expect(leaves.fragmentShader).not.toContain('USE_INSTANCING')
    expect(gouache(0xffffff, 'leaves', false)).not.toBe(leaves)
    expect(gouache(0xffffff).defines.CAMERA_OCCLUDER).toBeUndefined()
  })
})
