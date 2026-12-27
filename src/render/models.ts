import * as THREE from 'three'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { gouache } from './pixelRenderer'

export const libraries = [
  'hefeng', 'post_skiff', 'landmarks', 'neighbors',
  'architecture', 'flora', 'props', 'wildlife',
] as const
export type Library = typeof libraries[number]
let originals = new Map<Library, THREE.Group>()

export function joint(root: THREE.Object3D, name: string) {
  const node = root.getObjectByName(name)
  if (!node) throw new Error(`缺少模型关节 ${root.name}/${name}`)
  return node
}

function paintMaterial(source: THREE.MeshStandardMaterial, vertexColors: boolean) {
  if (source.transparent || source.opacity < 1) {
    source.transparent = true
    source.depthWrite = false
    if (!source.emissive.getHex()) source.emissive.set(0x52b8c6)
    return source
  }
  const paint = gouache(source.color.getHex(), vertexColors ? 'painted' : 'solid')
  if (!source.emissive.getHex()) return paint
  const emissive = source.emissive.clone().multiplyScalar(source.emissiveIntensity)
  return new THREE.ShaderMaterial({
    name: source.name, side: paint.side, vertexColors,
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

export function paintModel(root: THREE.Group) {
  root.traverse(mesh => {
    if (!(mesh instanceof THREE.Mesh)) return
    const vertexColors = mesh.geometry.hasAttribute('color')
    const convert = (source: THREE.MeshStandardMaterial) => paintMaterial(source, vertexColors)
    mesh.material = Array.isArray(mesh.material) ? mesh.material.map(convert) : convert(mesh.material)
    const materials = Array.isArray(mesh.material) ? mesh.material : [mesh.material]
    if (materials.every(material => !material.transparent)) mesh.layers.enable(1)
    else mesh.layers.disable(1)
  })
  return root
}

export async function loadModels(read?: (name: Library) => ArrayBuffer | Promise<ArrayBuffer>) {
  const loader = new GLTFLoader()
  const loaded = await Promise.all(libraries.map(async name => {
    try {
      const gltf = read ? await loader.parseAsync(await read(name), '') :
        await loader.loadAsync(`${import.meta.env.BASE_URL}models/${name}.glb`)
      return [name, paintModel(gltf.scene)] as const
    } catch (cause) {
      throw new Error(`无法加载 ${name}.glb`, { cause })
    }
  }))
  originals = new Map(loaded)
}

export function model(library: Library, name: string, parent?: THREE.Object3D) {
  const source = originals.get(library)
  if (!source) throw new Error(`${library}.glb 尚未加载`)
  const root = joint(source, name).clone()
  parent?.add(root)
  return root
}
