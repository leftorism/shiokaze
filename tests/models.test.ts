import { describe, expect, it, vi } from 'vitest'
import * as THREE from 'three'
import { joint, libraries, model } from '../src/render/models'
import { islanders, residentModels, residentNames, residentSites } from '../src/entities/npcs'
import { almanacNames, almanacNeighbors, outfitIds, outfits } from '../src/game/almanacAndRiddles'
import { squirrelAvatar } from '../src/player/squirrelAvatar'
import { PlayerPhysics } from '../src/player/playerPhysics'
import { buildSkiff } from '../src/world/propBuilders'
import { gouache, renderSize } from '../src/render/pixelRenderer'
import { batch, cluster } from '../src/world/model'
import { createGLBPropsFactory, glbLibraries } from '../src/world/glbSceneUpgrade'

describe('Blender GLB → 水粉着色器', () => {
  it('九库保留顶点色，透明件和小道具不进阴影层', () => {
    expect(libraries).toEqual(['hefeng', 'post_skiff', 'landmarks', 'neighbors', ...glbLibraries, 'expansion'])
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
            almanacNames.some(name => almanacNeighbors[name].id === asset.name) ||
            ['Torii', 'Belfry', 'PostOffice', 'TownInn', 'FisheryHouse', 'WatermillHouse', 'OnsenRyokan', 'GlassWorkshop', 'Lighthouse', 'TaikoBridge', 'Waterwheel', 'FishingSkiff'].includes(asset.name)
          expect(node.layers.isEnabled(1), name).toBe(caster)
        }
      })
      expect(meshes, library).toBeGreaterThan(0)
    }
    expect(glass).toEqual(new Set(['EdoChime_Glass', 'GlassWorkshop_Glass', 'Lighthouse_Glass',
      'ShishiOdoshi_Glass', 'HinokiBath_Glass', 'SeaGlass_Glass', 'DriftBottle_Glass']))
  })

  it('扩充库十八个根节点齐全，海萤、徽章与浮标的发光内嵌件独立保留', () => {
    const roots = model('expansion', 'Scene').children.map(child => child.name)
    expect(roots.sort()).toEqual([...almanacNames.map(name => almanacNeighbors[name].id),
      'FoxMask', 'PinwheelPin', 'MapleFuroshiki', 'StarChimeCharm', 'CloudButterfly',
      'HermitCrab', 'SeaFireflyCluster', 'DriftBottle', 'CampfirePot', 'RegattaBuoy'].sort())
    for (const id of ['SeaFireflyCluster', 'StarChimeCharm', 'RegattaBuoy']) {
      const glow = model('expansion', id + '_PigmentGlow') as THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>
      expect(glow.material.uniforms.emissive.value.b).toBeCloseTo(.32)
      expect(glow.material.uniforms.shadowMap).toBe(gouache(0xffffff, 'painted').uniforms.shadowMap)
    }
    const bottle = model('expansion', 'DriftBottle_Glass') as THREE.Mesh
    expect(bottle.material).toMatchObject({ transparent: true, depthWrite: false, roughness: expect.closeTo(.14) })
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
  })

  it('禾风保留相对枢轴，姿态直接驱动细分模型', () => {
    const avatar = squirrelAvatar(new THREE.Scene()), player = new PlayerPhysics()
    for (const name of ['Torso','Head','EarL','EarR','ArmL','ArmR','LegL','LegR','TailPivot','Tail','Cape','Satchel','Hat','Flute']) {
      expect(joint(avatar.root, name).children.length).toBeGreaterThan(0)
    }
    expect(joint(avatar.root, 'Tail').parent?.name).toBe('TailPivot')
    expect(joint(avatar.root, 'Hat').parent?.name).toBe('Head')
    expect(joint(avatar.root, 'Torso').position.y).toBeCloseTo(.69)
    expect(avatar.hat.visible).toBe(false)
    player.mode = 'glide'
    avatar.update(player, 1)
    expect(joint(avatar.root, 'Cape').scale.x).toBe(1)
    expect(joint(avatar.root, 'ArmR').rotation.z).toBeGreaterThan(1.4)
    player.mode = 'walk'
    avatar.update(player, 1, true)
    expect(joint(avatar.root, 'LegR').rotation.x).toBeLessThan(-1)
    expect(joint(avatar.root, 'Torso').position.y).toBeLessThan(.55)
  })

  it('五件外观自由混搭，面具露出双眼，风车旋转时与帽檐隔开', () => {
    const avatar = squirrelAvatar(new THREE.Scene()), player = new PlayerPhysics()
    const pieces = outfitIds.map(id => joint(avatar.root, outfits[id].id))
    expect(pieces.every(piece => !piece.visible)).toBe(true)
    avatar.setOutfits(new Set(outfitIds))
    expect(pieces.every(piece => piece.visible)).toBe(true)
    expect(pieces.map(piece => piece.parent?.name)).toEqual(['Head', 'Head', 'Head', 'Torso', 'Torso'])
    const head = joint(avatar.root, 'Head'), rotor = joint(avatar.root, 'PinRotor')
    const inHead = (part: THREE.Object3D) => {
      const mesh = part.children[0] as THREE.Mesh, pos = mesh.geometry.getAttribute('position')
      const local = head.matrixWorld.clone().invert().multiply(mesh.matrixWorld)
      const bounds = new THREE.Box3(), v = new THREE.Vector3()
      for (let i = 0; i < pos.count; i++) bounds.expandByPoint(v.fromBufferAttribute(pos, i).applyMatrix4(local))
      return bounds
    }
    const turns = new Set<number>()
    for (let i = 0; i < 20; i++) {
      avatar.update(player, i / 10)
      avatar.root.updateMatrixWorld(true)
      const mask = inHead(pieces[1])
      expect(mask.min.x).toBeGreaterThan(.335)
      expect(mask.max.y).toBeLessThan(inHead(avatar.hat).min.y)
      expect(inHead(rotor).min.y).toBeGreaterThan(.56)
      turns.add(rotor.rotation.z)
    }
    expect(turns.size).toBe(20)
    avatar.setOutfits(new Set(['pinwheelPin', 'starCharm']))
    expect(pieces.map(piece => piece.visible)).toEqual([false, false, true, false, true])
  })

  it('风吕敷随披风展开移到肩后，避开叶面、邮包和大尾巴', () => {
    const avatar = squirrelAvatar(new THREE.Scene()), player = new PlayerPhysics()
    avatar.setOutfits(new Set(outfitIds))
    const bag = joint(avatar.root, 'MapleFuroshiki'), vertex = new THREE.Vector3()
    // In bundle space the cloth has ellipsoidal radii .378 × .298 × .254 m,
    // plus the embroidery. Check the full sweep of the tail and open cape.
    const radii = new THREE.Vector3(.378, .298, .267)
    let closest = Infinity
    for (const mode of ['walk', 'air', 'glide'] as const) {
      player.mode = mode
      for (let i = 0; i < 32; i++) {
        player.spin = mode === 'air' ? .42 * (i + 1) / 32 : 0
        avatar.update(player, i * .38)
        avatar.root.updateMatrixWorld(true)
        for (const id of ['Cape', 'Tail', 'Satchel']) {
          const mesh = joint(avatar.root, id + '_Pigment') as THREE.Mesh
          const pos = mesh.geometry.getAttribute('position')
          const local = bag.matrixWorld.clone().invert().multiply(mesh.matrixWorld)
          for (let j = 0; j < pos.count; j++) {
            vertex.fromBufferAttribute(pos, j).applyMatrix4(local).divide(radii)
            closest = Math.min(closest, vertex.length())
          }
        }
      }
    }
    expect(closest).toBeGreaterThan(1)
  })

  it('落座后全周期尾巴顶点避开靠背，起身还原枢轴', () => {
    const avatar = squirrelAvatar(new THREE.Scene()), player = new PlayerPhysics({ x: 0, y: .52, z: 0 })
    player.yaw = Math.PI
    const pivot = joint(avatar.root, 'TailPivot'), base = pivot.position.clone()
    const point = new THREE.Vector3()
    let nearest = Infinity, samples = 0
    for (let index = 0; index < 32; index++) {
      avatar.update(player, index * Math.PI / 64, true)
      avatar.root.updateMatrixWorld(true)
      joint(pivot, 'Tail').traverse(mesh => {
        if (!(mesh instanceof THREE.Mesh)) return
        const vertices = mesh.geometry.getAttribute('position')
        for (let slot = 0; slot < vertices.count; slot++) {
          point.fromBufferAttribute(vertices, slot).applyMatrix4(mesh.matrixWorld)
          if (point.y > 1.04 || Math.abs(point.x) > .95) continue
          nearest = Math.min(nearest, point.z)
          samples++
        }
      })
    }
    expect(samples).toBeGreaterThan(0)
    expect(nearest).toBeGreaterThan(-.14)
    avatar.update(player, 2)
    expect(pivot.position).toEqual(base)
    expect(pivot.rotation.y).toBe(0)
    expect(joint(avatar.root, 'Torso').position.z).toBe(0)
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

  it('1× 在 1080p 以下不降采样，高 DPI 和超宽屏保比例限幅且像素档继续缩放', () => {
    expect(renderSize(1280, 720, 1, 0)).toEqual({ width: 1280, height: 720 })
    for (const [width, height, density] of [[1920, 1080, 1], [2560, 1440, 1], [1920, 1080, 2], [3840, 2160, 2]]) {
      expect(renderSize(width, height, density, 0)).toEqual({ width: 1920, height: 1080 })
      expect(renderSize(width, height, density, 1)).toEqual({ width: 960, height: 540 })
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

  it('十五位邻里独立身体、头部、手臂。地标含清透玻璃、短册及活动钟', () => {
    const scene = new THREE.Scene()
    for (const id of Object.values(residentModels)) {
      const root = model('neighbors', id, scene)
      for (const part of ['Head','Body','ArmL','ArmR']) expect(joint(root, id + part).children.length).toBeGreaterThan(0)
    }
    for (const name of almanacNames) {
      const id = almanacNeighbors[name].id, root = model('expansion', id, scene)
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

  it('十五位岛民共用注视与气泡，花音靠近时转头呼吸，远离后隐藏', () => {
    const bubbles: { textContent: string; hidden: boolean }[] = []
    vi.stubGlobal('document', { createElement: () => ({ style: {} }), getElementById: () => ({ append: (item: typeof bubbles[number]) => bubbles.push(item) }) })
    try {
      const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera(52, 16 / 9, .1, 100)
      const update = islanders(scene), site = residentSites.花音
      expect(residentNames).toHaveLength(15)
      expect(scene.children).toHaveLength(15)
      expect(bubbles).toHaveLength(15)
      const player = new PlayerPhysics({ ...site, x: site.x + 2 })
      camera.position.set(site.x, site.y + 2, site.z + 6)
      camera.lookAt(site.x, site.y + 1, site.z)
      update(player, .1, camera, site, false)
      const bubble = bubbles.find(item => item.textContent?.startsWith('花音'))
      expect(bubble?.hidden).toBe(false)
      const head = joint(scene, 'HanaHead'), before = head.position.y
      expect(head.rotation.y).toBeGreaterThan(.1)
      update(player, .6, camera, site, false)
      expect(head.position.y).not.toBe(before)
      update(player, 1, camera, residentSites.黑泽, false)
      expect(bubble?.hidden).toBe(true)
      expect(joint(scene, 'Hana').visible).toBe(false)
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
    expect(leaves.fragmentShader).toContain('gl_FragCoord')
    expect(leaves.fragmentShader).toContain('if(dist<3.4) discard;')
    expect(leaves.fragmentShader).toContain('bayer4(gl_FragCoord.xy)')
    expect(leaves.fragmentShader).toContain('smoothstep(radius*.58,radius,gap)')
    expect(leaves.fragmentShader).not.toContain('USE_INSTANCING')
    expect(gouache(0xffffff, 'leaves', false)).not.toBe(leaves)
    expect(gouache(0xffffff).defines.CAMERA_OCCLUDER).toBeUndefined()
  })
})
