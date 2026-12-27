import { describe, expect, it } from 'vitest'
import * as THREE from 'three'
import { joint, libraries, model } from '../src/render/models'
import { residentModels } from '../src/entities/npcs'
import { squirrelAvatar } from '../src/player/squirrelAvatar'
import { PlayerPhysics } from '../src/player/playerPhysics'
import { buildSkiff } from '../src/world/propBuilders'
import { gouache } from '../src/render/pixelRenderer'
import { batch, cluster } from '../src/world/model'
import { createGLBPropsFactory, glbLibraries } from '../src/world/glbSceneUpgrade'

describe('Blender GLB → 水粉着色器', () => {
  it('八库保留顶点色，透明件只进主画面，不透明件同时进阴影层', () => {
    expect(libraries).toEqual(['hefeng', 'post_skiff', 'landmarks', 'neighbors', ...glbLibraries])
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
          expect(node.layers.isEnabled(1), name).toBe(true)
        }
      })
      expect(meshes, library).toBeGreaterThan(0)
    }
    expect(glass).toEqual(new Set(['EdoChime_Glass', 'GlassWorkshop_Glass', 'Lighthouse_Glass',
      'ShishiOdoshi_Glass', 'HinokiBath_Glass', 'SeaGlass_Glass']))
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

  it('七位邻里独立身体、头部、手臂。地标含清透玻璃、短册及活动钟', () => {
    const scene = new THREE.Scene()
    for (const id of Object.values(residentModels)) {
      const root = model('neighbors', id, scene)
      for (const part of ['Head','Body','ArmL','ArmR']) expect(joint(root, id + part).children.length).toBeGreaterThan(0)
    }
    for (const name of ['Torii','EdoChime','StoneLantern','Jizo','Belfry']) model('landmarks', name, scene)
    expect(joint(scene, 'GreatBell').parent?.name).toBe('Belfry')
    expect(joint(scene, 'Tanzaku').parent?.name).toBe('EdoChime')
    const glass = joint(scene, 'EdoChime_Glass') as THREE.Mesh
    expect(glass.material).toMatchObject({ transparent: true, depthWrite: false })
    scene.traverse(node => {
      if (!(node instanceof THREE.Mesh) || node === glass) return
      expect(node.layers.isEnabled(1)).toBe(true)
      expect(node.material.vertexColors).toBe(true)
      expect(node.material.defines.CAMERA_OCCLUDER).toBeUndefined()
    })
  })

  it('P1-11 树冠经分批后仍有独立片元裁切宏，不污染同色非植被', () => {
    const root = new THREE.Group()
    cluster(root, 0x00ff00, 0, 0, 0, 1, 1, 1)
    batch(root, true, true)
    const leaves = (root.children[0] as THREE.Mesh).material as THREE.ShaderMaterial
    expect(leaves.defines.CAMERA_OCCLUDER).toBe(1)
    expect(leaves.fragmentShader).toContain('gl_FragCoord')
    expect(leaves.fragmentShader).not.toContain('USE_INSTANCING')
    expect(gouache(0xffffff, 'leaves', false)).not.toBe(leaves)
    expect(gouache(0xffffff).defines.CAMERA_OCCLUDER).toBeUndefined()
  })
})
