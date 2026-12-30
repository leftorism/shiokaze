import * as THREE from 'three'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { clone as cloneSkeleton } from 'three/addons/utils/SkeletonUtils.js'
import { gouache, setGouacheAtlas } from './pixelRenderer'

export const libraries = [
  'hefeng', 'post_skiff', 'landmarks', 'neighbors',
  'architecture', 'flora', 'props', 'wildlife', 'expansion', 'sanctuary',
] as const
export type Library = typeof libraries[number]
export const houseModels = {
  post: 'PostOffice', inn: 'TownInn', fishery: 'FisheryHouse', mill: 'WatermillHouse',
  ryokan: 'OnsenRyokan', glass: 'GlassWorkshop',
} as const
const houses = new Set<string>(Object.values(houseModels))
const structures = new Set([...houses, 'Lighthouse', 'TaikoBridge', 'Waterwheel', 'MillAqueduct', 'SeaArch', 'Torii', 'Belfry', 'FishingSkiff',
  'GreatSeaTorii', 'KiyomizuStage', 'GinzanBathhouse', 'GasshoWatermill', 'PetalWindmill', 'WisteriaPergola', 'SkyRuinIsland', 'SanctuaryTemple'])
// Contact tint uses local Y. Elevated decks, submerged walkways, and moving
// parts have a different local zero from ground level.
const planted = new Set(['CC0_AlpineBoulder', 'CC0_SeaStackRock', 'CC0_GorgeCliffRock', 'CC0_HollowSecretTrunk',
  'CC0_JuhyoSnowPine', 'CC0_AncientMotherBough', 'CC0_ForestFern', 'CC0_GinzanGasLamp', 'WindDewNook',
  'GreatSeaTorii', 'GinzanBathhouse', 'GasshoWatermill', 'PetalWindmill', 'WisteriaPergola', 'SanctuaryTemple'])
let originals = new Map<Library, THREE.Group>()

export function joint(root: THREE.Object3D, name: string) {
  const node = root.getObjectByName(name)
  if (!node) throw new Error(`缺少模型关节 ${root.name}/${name}`)
  return node
}

function paintMaterial(source: THREE.MeshStandardMaterial, vertexColors: boolean, occluder: boolean, groundBlend: boolean) {
  if (source.transparent || source.opacity < 1) {
    source.transparent = true
    source.depthWrite = false
    if (!source.emissive.getHex()) source.emissive.set(0x52b8c6)
    return source
  }
  const paint = gouache(source.color.getHex(), vertexColors ? 'painted' : 'solid', occluder, groundBlend)
  if (!source.emissive.getHex()) return paint
  const emissive = source.emissive.clone().multiplyScalar(source.emissiveIntensity)
  return new THREE.ShaderMaterial({
    name: source.name, side: paint.side, vertexColors, defines: paint.defines,
    uniforms: { ...paint.uniforms, emissive: { value: emissive } },
    vertexShader: paint.vertexShader,
    fragmentShader: `
      #define main paintSurface
      ${paint.fragmentShader}
      #undef main
      uniform vec3 emissive;
      void main() {
        paintSurface();
        gl_FragColor.rgb += emissive;
      }`,
  })
}

export function paintModel(root: THREE.Group, library?: Library) {
  root.traverse(mesh => {
    if (!(mesh instanceof THREE.Mesh)) return
    const vertexColors = mesh.geometry.hasAttribute('color')
    let asset: THREE.Object3D = mesh
    while (asset.parent && asset.parent !== root) asset = asset.parent
    const groundBlend = library === 'flora' ||
      (library === 'sanctuary' && planted.has(asset.name) && mesh.parent === asset) ||
      (library === 'landmarks' && asset.name !== 'EdoChime' && !mesh.name.startsWith('GreatBell')) ||
      (library === 'architecture' && asset.name !== 'NodateParasol' && asset.name !== 'Waterwheel' &&
        mesh.name !== 'MillCurrent' && !mesh.name.startsWith('ShishiOdoshiPivot') && !mesh.name.startsWith('ShishiOdoshiTube'))
    // The forest batches replace the original material but retain the geometry
    // and its attributes at both detail levels. Only flora opts into this path.
    if (library === 'flora' && !mesh.geometry.hasAttribute('floraRoot')) {
      const flags = new Uint8Array(mesh.geometry.getAttribute('position').count).fill(1)
      mesh.geometry.setAttribute('floraRoot', new THREE.BufferAttribute(flags, 1))
    }
    const convert = (source: THREE.MeshStandardMaterial) => paintMaterial(source, vertexColors, houses.has(asset.name), groundBlend)
    mesh.material = Array.isArray(mesh.material) ? mesh.material.map(convert) : convert(mesh.material)
    const materials = Array.isArray(mesh.material) ? mesh.material : [mesh.material]
    // The mixed expansion library shares the neighbors' named head/body rig.
    // Keep the small field specimens and transparent props out of the shadow pass.
    const resident = library === 'expansion' && asset.children.some(child => child.name === asset.name + 'Head')
    const caster = resident || library === 'hefeng' || library === 'neighbors' || library === 'post_skiff' || structures.has(asset.name)
    if (caster && materials.every(material => !material.transparent)) mesh.layers.enable(1)
    else mesh.layers.disable(1)
  })
  return root
}

export async function loadModels(
  read?: (name: Library) => ArrayBuffer | Promise<ArrayBuffer>,
  onProgress?: (done: number, total: number, name: Library) => void,
) {
  const loader = new GLTFLoader()
  let completed = 0
  const total = libraries.length
  // Fetch in parallel with the libraries. Reading buffers in Node never constructs an Image.
  const atlas = read ? undefined : new THREE.TextureLoader()
    .loadAsync(`${import.meta.env.BASE_URL}models/gouache_atlas.png`).catch(() => undefined)
  const loaded = await Promise.all(libraries.map(async name => {
    try {
      const gltf = read ? await loader.parseAsync(await read(name), '') :
        await loader.loadAsync(`${import.meta.env.BASE_URL}models/${name}.glb`)
      // GLTFLoader keeps clips outside the scene. Attach them to their own
      // asset so each cloned skiff / mill can bind an independent mixer.
      for (const clip of gltf.animations) {
        const target = THREE.PropertyBinding.parseTrackName(clip.tracks[0].name).nodeName
        const asset = gltf.scene.children.find(child => child.getObjectByName(target))
        asset?.animations.push(clip)
      }
      const painted = [name, paintModel(gltf.scene, name)] as const
      completed++
      onProgress?.(completed, total, name)
      return painted
    } catch (cause) {
      throw new Error(`无法加载 ${name}.glb`, { cause })
    }
  }))
  setGouacheAtlas(await atlas)
  originals = new Map(loaded)
}

export function model(library: Library, name: string, parent?: THREE.Object3D) {
  const source = originals.get(library)
  if (!source) throw new Error(`${library}.glb 尚未加载`)
  const root = cloneSkeleton(joint(source, name))
  parent?.add(root)
  return root
}
