import * as THREE from 'three'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { beforeAll, describe, expect, it, vi } from 'vitest'
import { CameraRig } from '../src/player/cameraRig'
import { PlayerPhysics, STEP } from '../src/player/playerPhysics'
import { joint, paintModel } from '../src/render/models'
import { breeze, gouache, time } from '../src/render/pixelRenderer'
import * as layout from '../src/world/islandLayout'
import { distance, terrainNormalY } from '../src/world/islandTerrain'
import {
  createGLBPropsFactory, glbLibraries, placeGLBArchitecture, placeGLBInstancedFlora,
  placeGLBSceneUpgrade, placeGLBWildlifeAndHarbor,
} from '../src/world/glbSceneUpgrade'
import type { GLBLibrary } from '../src/world/glbSceneUpgrade'

const kits = {} as Record<GLBLibrary, THREE.Group>
const spawn = (library: GLBLibrary, name: string) => joint(kits[library], name).clone()
const bounds = (root: THREE.Object3D) => new THREE.Box3().setFromObject(root, true)
const { buildings } = layout

beforeAll(async () => {
  const fileSystem: string = 'node:fs'
  const fs: { readFileSync(path: URL): Uint8Array } = await import(fileSystem)
  const loader = new GLTFLoader()
  await Promise.all(glbLibraries.map(async name => {
    const bytes = fs.readFileSync(new URL(`../public/models/${name}.glb`, import.meta.url))
    const gltf = await loader.parseAsync(Uint8Array.from(bytes).buffer, '')
    kits[name] = paintModel(gltf.scene)
  }))
})

function surface(root: THREE.Object3D, x: number, z: number) {
  const ray = new THREE.Raycaster(new THREE.Vector3(x, 200, z), new THREE.Vector3(0, -1, 0))
  return ray.intersectObject(root)[0].point.y
}

describe('Blender island libraries', () => {
  it('邮便舍屋檐下环绕 360°，所有命中主角中心线的实模都使用无摇摆的核心裁切', () => {
    const scene = new THREE.Scene(), player = new PlayerPhysics({ x: 6, y: 3.6, z: 61.25 })
    const { structures } = placeGLBArchitecture(scene, kits)
    scene.updateMatrixWorld(true)
    for (const root of structures.slice(0, 6)) root.traverse(mesh => {
      if (!(mesh instanceof THREE.Mesh) || mesh.material.transparent) return
      expect(mesh.material.defines.CAMERA_OCCLUDER).toBe(1)
      expect(mesh.material.uniforms.sway.value).toBe(0)
    })
    vi.stubGlobal('innerWidth', 1920)
    vi.stubGlobal('innerHeight', 1080)
    let blocked = 0
    try {
      for (let angle = 0; angle < 360; angle += 5) {
        const rig = new CameraRig()
        rig.yaw = angle * Math.PI / 180
        rig.update(player, STEP)
        const eye = rig.camera.position, center = new THREE.Vector3(6, 4.65, 61.25)
        const ray = new THREE.Raycaster(eye, center.clone().sub(eye).normalize(), rig.camera.near, eye.distanceTo(center))
        const hits = ray.intersectObject(structures[0])
        if (hits.length) blocked++
        for (const hit of hits) {
          const paint = (hit.object as THREE.Mesh).material as THREE.ShaderMaterial
          expect(paint.defines.CAMERA_OCCLUDER).toBe(1)
          expect(paint.fragmentShader).toContain('if(gap<radius*.58) discard;')
          const axis = rig.focus.clone().add(new THREE.Vector3(0, -1.13, 0)).sub(eye)
          const reach = axis.length(), offset = hit.point.clone().sub(eye)
          const along = offset.dot(axis.normalize())
          expect(along).toBeGreaterThan(0)
          expect(along).toBeLessThan(reach)
          expect(offset.addScaledVector(axis, -along).length()).toBeLessThan(.58 * (.56 + Math.min(1.28, along * .14)))
        }
      }
    } finally { vi.unstubAllGlobals() }
    expect(blocked).toBeGreaterThan(0)
  })

  it('matches the seven physical pads and ridge heights without shrinking roofs or mutating the originals', () => {
    const scene = new THREE.Scene()
    const original = bounds(kits.architecture)
    const { structures } = placeGLBArchitecture(scene, kits, layout)
    const expected = ['PostOffice', 'TownInn', 'FisheryHouse', 'WatermillHouse', 'OnsenRyokan', 'GlassWorkshop', 'Lighthouse']
    expect(structures.map(root => root.name)).toEqual(expected)
    scene.updateMatrixWorld()
    for (const [index, site] of layout.blockers.entries()) {
      const root = structures[index], box = bounds(root)
      expect(root.position.toArray()).toEqual([site.x, site.y, site.z])
      expect(box.min.y).toBeCloseTo(site.y, 5)
      expect(box.max.y).toBeCloseTo(layout.walkingSurface(site.x, site.z), 5)
      expect(surface(root, site.x, site.z)).toBeCloseTo(box.max.y, 4)
      if (root.name === 'Lighthouse') {
        expect(box.max.y - box.min.y).toBeCloseTo(11.3, 5)
        expect(root.rotation.y).toBe(Math.PI)
        continue
      }
      expect(root.rotation.y).toBe(0)
      expect(layout.ground(site.x, site.z + 5)).toBeLessThanOrEqual(site.y + .1)
      expect(layout.obstructed(site.x, site.y + 1, site.z)).toBe(true)
      expect(layout.obstructed(site.x, box.max.y, site.z)).toBe(false)
      for (const offset of [-.48, -.25, .25, .48]) {
        const z = site.z + offset * site.depth
        const tiles = [0, .195, .35].map(dx => surface(root, site.x + dx, z))
        const level = layout.walkingSurface(site.x, z)
        expect(Math.abs(Math.max(...tiles) - level)).toBeLessThan(.0025)
        expect(level - Math.min(...tiles)).toBeLessThan(.071)
      }
    }
    expect(bounds(kits.architecture).equals(original)).toBe(true)
    expect(bounds(joint(kits.architecture, 'PostOffice')).max.y).toBeGreaterThan(7.45)
    expect(joint(scene, 'GlassWorkshop_Glass')).toBeInstanceOf(THREE.Mesh)
  })

  it('preserves the bridge deck parabola, rail height, seat directions and moving joints', () => {
    const scene = new THREE.Scene()
    const result = placeGLBArchitecture(scene, spawn)
    scene.updateMatrixWorld()
    expect(result.bridges).toHaveLength(2)
    for (const [index, site] of layout.bridges.entries()) {
      const bridge = result.bridges[index], box = bounds(bridge)
      expect(box.min.x).toBeCloseTo(site.x - site.span / 2, 5)
      expect(box.max.x).toBeCloseTo(site.x + site.span / 2, 5)
      expect(box.min.y).toBeCloseTo(site.y - .44, 5)
      expect(box.max.y).toBeCloseTo(site.y + 2.433, 5)
      expect(surface(bridge, site.x, site.z)).toBeCloseTo(layout.walkingSurface(site.x, site.z), 5)
      const bevel = .017
      for (let sample = 1; sample < 120; sample++) {
        const x = site.x + (sample / 120 - .5) * site.span
        const deviation = layout.walkingSurface(x, site.z) - surface(bridge, x, site.z)
        expect(deviation).toBeGreaterThanOrEqual(-.00001)
        expect(deviation).toBeLessThan(bevel + .00001)
      }
    }
    expect(result.benches).toHaveLength(4)
    for (const [index, site] of layout.benches.entries()) {
      const bench = result.benches[index]
      const forward = bench.getWorldDirection(new THREE.Vector3())
      expect(forward.x).toBeCloseTo(Math.sin(site.yaw))
      expect(forward.z).toBeCloseTo(-Math.cos(site.yaw))
      expect(bounds(bench).min.y).toBeCloseTo(site.y, 5)
    }
    expect(result.bath.position.y).toBe(buildings.bath.y)
    expect(result.parasol.position.y).toBe(buildings.tea.y)
    expect(result.wheel.position.y).toBeCloseTo(buildings.mill.y + 2.6)
    const frame = joint(result.shishi, 'ShishiOdoshi_Pigment') as THREE.Mesh
    const moving = joint(result.tube, 'ShishiOdoshiTube') as THREE.Mesh
    expect(result.tube.name).toBe('ShishiOdoshiPivot')
    expect(moving.parent).toBe(result.tube)
    expect(moving.geometry).toBe((joint(kits.architecture, 'ShishiOdoshiTube') as THREE.Mesh).geometry)
    expect(result.tube.position.distanceTo(new THREE.Vector3(-.893, .91, 0))).toBeLessThan(.00001)
    const fixed = frame.matrixWorld.clone()
    result.update(4.6)
    scene.updateMatrixWorld()
    expect(result.wheel.rotation.z).toBeCloseTo(4.6 * .47)
    expect(result.tube.rotation.z).toBeGreaterThan(.7)
    expect(frame.matrixWorld.equals(fixed)).toBe(true)
    result.update(5.6)
    expect(result.tube.rotation.z).toBeCloseTo(0)
  })

  it('batches all 12 colored species deterministically and avoids paths and landmarks', () => {
    const meshes = placeGLBInstancedFlora(new THREE.Scene(), kits.flora)
    const again = placeGLBInstancedFlora(new THREE.Scene(), spawn)
    const counts: Record<string, number> = {}
    const blocked: string[] = []
    const matrix = new THREE.Matrix4(), point = new THREE.Vector3()
    expect(meshes.length).toBeLessThan(250)
    expect(new Set(meshes.map(mesh => mesh.userData.island))).toEqual(new Set(['main', 'spring', 'autumn', 'reef']))
    expect(meshes).toHaveLength(again.length)
    for (const [index, mesh] of meshes.entries()) {
      expect(mesh).toBeInstanceOf(THREE.InstancedMesh)
      expect(mesh.instanceMatrix.array).toEqual(again[index].instanceMatrix.array)
      expect(mesh.geometry).toBe((joint(kits.flora, mesh.name) as THREE.Mesh).geometry)
      expect(mesh.geometry.hasAttribute('color')).toBe(true)
      const low = ['MossRock', 'HydrangeaBush', 'TeaHedge', 'LushShrub', 'Sunflower'].includes(mesh.name)
      expect(mesh.layers.isEnabled(1)).toBe(!low)
      const cells = new Set<string>()
      expect(mesh.boundingSphere!.radius).toBeLessThan(40)
      const material = mesh.material as THREE.ShaderMaterial
      expect(material.vertexColors).toBe(true)
      if (!low) {
        expect(material.defines.CAMERA_OCCLUDER).toBe(1)
        expect(material.uniforms.sway.value).toBe(1)
        expect(material.uniforms.time).toBe(time)
        expect(material.uniforms.breeze).toBe(breeze)
      }
      counts[mesh.name] = (counts[mesh.name] ?? 0) + mesh.count
      for (let slot = 0; slot < mesh.count; slot++) {
        mesh.getMatrixAt(slot, matrix)
        point.setFromMatrixPosition(matrix)
        cells.add(`${Math.floor(point.x / 28)}:${Math.floor(point.z / 28)}`)
        if (mesh.name !== 'MossRock') {
          expect(distance(point, buildings.court)).toBeGreaterThanOrEqual(16.5)
          const east = point.x - buildings.court.x
          expect(east > 0 && east < 26 && Math.abs(point.z - buildings.court.z) < 6).toBe(false)
          expect(terrainNormalY(point.x, point.z)).toBeGreaterThanOrEqual(['LushShrub', 'HydrangeaBush'].includes(mesh.name) ? .62 : .72)
        }
        if (layout.reserved(point, mesh.userData.island)) blocked.push(mesh.name)
        if (mesh.name === 'TeaHedge') {
          expect(matrix.getMaxScaleOnAxis()).toBeGreaterThanOrEqual(.96)
          expect(matrix.getMaxScaleOnAxis()).toBeLessThanOrEqual(1.04)
          expect(Math.abs(Math.atan2(matrix.elements[8], matrix.elements[0]))).toBeLessThanOrEqual(.03)
          for (const east of [-.74, .74]) for (const south of [-.6, .6]) {
            expect(layout.ground(point.x + east, point.z + south)).toBeCloseTo(point.y, 2)
          }
        }
        if (mesh.name === 'BambooClump') {
          const vertices = mesh.geometry.getAttribute('position')
          for (let index = 0; index < vertices.count; index++) {
            if (vertices.getY(index) >= .001) continue
            const root = new THREE.Vector3().fromBufferAttribute(vertices, index).applyMatrix4(matrix)
            expect(root.y).toBeLessThanOrEqual(layout.ground(root.x, root.z))
          }
        }
      }
      expect(cells.size).toBe(1)
    }
    const fields = meshes.filter(mesh => mesh.name === 'Sunflower')
    expect(new Set(fields.map(mesh => Math.sign(mesh.boundingSphere!.center.x)))).toEqual(new Set([-1, 1]))
    const camera = new THREE.PerspectiveCamera(52, 16 / 9, .16, 950)
    camera.position.set(136, 46, 122)
    camera.lookAt(136, 30, 110)
    camera.updateMatrixWorld()
    const frustum = new THREE.Frustum().setFromProjectionMatrix(camera.projectionMatrix.clone().multiply(camera.matrixWorldInverse))
    expect(fields.every(mesh => mesh.frustumCulled && !frustum.intersectsObject(mesh))).toBe(true)
    expect(blocked).toEqual([])
    for (const mesh of meshes) {
      if (mesh.name === 'WeepingSakura') expect(mesh.userData.island).toBe('spring')
      if (mesh.name === 'GoldenGinkgo' || mesh.name === 'AutumnMaple') expect(mesh.userData.island).toBe('autumn')
    }
    expect(gouache(0xffffff, 'leaves', true).vertexColors).toBe(false)
    expect(Object.keys(counts).sort()).toEqual(kits.flora.children.map(child => child.name).sort())
    expect(Object.keys(counts)).toHaveLength(12)
    expect(Object.values(counts).reduce((sum, count) => sum + count, 0)).toBeGreaterThan(1400)
    expect(counts.TeaHedge).toBeGreaterThanOrEqual(50)
    expect(counts.HydrangeaBush).toBeGreaterThanOrEqual(35)
    expect(counts.Sunflower).toBeGreaterThan(150)
    for (const name of ['WeepingSakura', 'GoldenGinkgo', 'AutumnMaple', 'SugiCedar', 'BambooClump']) {
      expect(counts[name]).toBeGreaterThan(20)
    }
  })

  it('places interaction props, opens individual pinwheels and compacts the collectible batch', () => {
    const scene = new THREE.Scene()
    const factory = createGLBPropsFactory({ scene: kits.props })
    const cones = Array.from({ length: 96 }, (_, index) => ({
      x: index, y: 5, z: 0, id: `cone-${index}`, pile: index === 0 ? 'leaves' : undefined,
    }))
    const props = factory.place(scene, {
      finds: [{ ...layout.spawn, id: 'fruit-1' }, { ...buildings.cave, id: 'silver-2' }],
      shards: [{ ...buildings.glass, id: 'glass' }], chests: [buildings.shrine], cones,
    })
    expect(props.boards).toHaveLength(5)
    expect(props.sketches).toHaveLength(6)
    expect(props.bells).toHaveLength(3)
    expect(props.chimes).toHaveLength(3)
    expect(props.chests).toHaveLength(2)
    expect(props.chests[0].position.z).toBeCloseTo(buildings.cave.z + .9)
    expect(props.chests[1].position.x).toBe(buildings.shrine.x)
    expect(props.pickups.map(item => item.root.name)).toEqual(['PuffFruit', 'SilverPlume', 'SeaGlass'])
    expect(props.buds).toHaveLength(layout.flowers.length)
    for (const bud of props.buds) {
      expect(bud.root.getObjectsByProperty('name', 'PinwheelPetal')).toHaveLength(7)
      expect(new Set(bud.petals.map(petal => petal.rotation.y)).size).toBe(7)
      expect(bud.rotor.position.y).toBeCloseTo(.88)
    }
    expect(kits.props.getObjectsByProperty('name', 'PinwheelPetal')).toHaveLength(1)
    const batch = props.cones!.mesh
    expect(batch.layers.isEnabled(1)).toBe(false)
    expect(batch).toBeInstanceOf(THREE.InstancedMesh)
    expect(batch.count).toBe(95)
    props.update(1, { awake: new Set([layout.flowers[0].id]), rewards: new Set(['silver-2']),
      collected: new Set(['glass']), opened: new Set(['leaves']), popAge: () => .325 })
    expect(batch.count).toBe(96)
    const matrix = new THREE.Matrix4()
    batch.getMatrixAt(0, matrix)
    expect(matrix.elements[13]).toBeGreaterThan(6.5)
    expect(props.buds[0].petals[0].rotation.x).toBeCloseTo(1.27)
    expect(props.buds[1].petals[0].rotation.x).toBeCloseTo(.17)
    expect(props.buds[0].rotor.rotation.y).toBeGreaterThan(props.buds[1].rotor.rotation.y)
    expect(props.pickups.map(item => item.root.visible)).toEqual([true, false, false])
    props.update(2, { collected: new Set(['cone-1']), focus: { x: 0, z: 0 } })
    expect(batch.count).toBe(50)
    expect(props.buds[0].petals[0].rotation.x).toBeCloseTo(.17)
    expect(factory.create('HagoitaPaddle').name).toBe('HagoitaPaddle')
    expect(factory.create('Shuttlecock').name).toBe('Shuttlecock')
    const ring = factory.breezeRing(scene, { ...layout.spawn, yaw: .7, radius: 4 })
    expect(ring.rotation.y).toBe(-.7)
    expect(ring.scale.x).toBe(4)
  })

  it('animates independent wildlife joints, reacts to a nearby song and keeps fish in the water', () => {
    const scene = new THREE.Scene()
    const update = placeGLBWildlifeAndHarbor(scene, kits.wildlife)
    const all = (name: string) => scene.getObjectsByProperty('name', name)
    const gulls = all('Seagull'), cats = all('CalicoCat'), fish = all('KoiFish')
    expect(gulls).toHaveLength(18)
    expect(cats).toHaveLength(2)
    expect(all('ShimaEnaga')).toHaveLength(8)
    expect(all('OnsenCapybara')).toHaveLength(1)
    expect(fish).toHaveLength(6)
    expect(all('FishingSkiff')).toHaveLength(2)
    all('FishingSkiff').forEach((boat, index) => {
      expect(distance(boat.position, layout.fishingBerths[index])).toBeCloseTo(0)
      expect(boat.rotation.y).toBeCloseTo(layout.fishingBerths[index].yaw)
    })
    expect(all('HarborDryRack')).toHaveLength(1)
    const wing = joint(gulls[0], 'SeagullWingL'), other = joint(gulls[0], 'SeagullWingR')
    const tail = joint(cats[0], 'CatTail'), capybara = joint(scene, 'OnsenCapybara')
    const boat = joint(scene, 'FishingSkiff'), bird = joint(scene, 'ShimaEnaga')
    const before = [wing.rotation.z, tail.rotation.y, cats[0].scale.y, capybara.position.y, bird.position.y, boat.position.y]
    update(.19, layout.spawn, 0)
    const after = [wing.rotation.z, tail.rotation.y, cats[0].scale.y, capybara.position.y, bird.position.y, boat.position.y]
    after.forEach((value, index) => expect(value).not.toBeCloseTo(before[index], 5))
    expect(wing.rotation.z).toBe(-other.rotation.z)
    expect(joint(kits.wildlife, 'SeagullWingL').rotation.z).toBe(0)
    const resting = gulls[0].position.y, remote = gulls[12].position.y
    update(.19, layout.spawn, 1)
    expect(gulls[0].position.y).toBeGreaterThan(resting + 2)
    expect(gulls[12].position.y).toBe(remote)
    expect(wing.rotation.z).not.toBeCloseTo(after[0])
    const start = fish[0].position.clone()
    for (let frame = 0; frame < 120; frame++) {
      update(frame * .21, buildings.bath, 0)
      for (const [index, { position }] of fish.entries()) {
        if (index < 3) {
          expect(position.y).toBeGreaterThan(30)
          expect(position.y).toBeLessThan(30.2)
          expect(Math.hypot(position.x + 72, position.z + 27)).toBeLessThan(4.6)
        } else {
          expect(position.y).toBeLessThan(0)
          expect(layout.ground(position.x, position.z)).toBeLessThan(position.y)
        }
      }
    }
    expect(fish[0].position.distanceTo(start)).toBeGreaterThan(.1)
  })

  it('assembles the four libraries with one callback and advances a full scene without reallocating nodes', () => {
    const scene = new THREE.Scene()
    const upgrade = placeGLBSceneUpgrade(scene, (library, name) => {
      const root = spawn(library, name)
      scene.add(root)
      return root
    }, { cones: [{ ...layout.spawn, id: 'one' }] })
    for (const name of [...kits.flora.children.map(child => child.name), 'AmberPinecone']) {
      const objects = scene.getObjectsByProperty('name', name)
      expect(objects.length).toBeGreaterThan(0)
      expect(objects.every(object => object instanceof THREE.InstancedMesh)).toBe(true)
    }
    const count = scene.children.length
    const birds = scene.getObjectsByProperty('name', 'ShimaEnaga')
    for (const bird of birds.slice(4, 6)) {
      const { x, y, z } = bird.position
      expect(y).toBeGreaterThan(layout.ground(x, z) + 2)
    }
    for (const seconds of [0, .1, 3.5, 4.5, 5.04, 5.7, 123.45]) {
      upgrade.update(seconds, layout.spawn, 1, { awake: new Set(['flower-1']) })
      scene.updateMatrixWorld()
      expect(scene.children.length).toBe(count)
      scene.traverse(node => expect(node.matrixWorld.elements.every(Number.isFinite)).toBe(true))
    }
    for (const root of Object.values(kits)) expect(root.parent).toBeNull()
  })
})
