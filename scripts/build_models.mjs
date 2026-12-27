import { createHash } from 'node:crypto'
import { accessSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const cwd = fileURLToPath(new URL('..', import.meta.url))
export const modelBuilds = [
  { kit: 'core', script: 'scripts/build_models.py', files: ['hefeng', 'post_skiff', 'landmarks', 'neighbors'] },
  ...['architecture', 'flora', 'props', 'wildlife', 'expansion'].map(kit => ({
    kit, script: `scripts/kit_${kit}.py`, files: [kit],
  })),
]

function build({ kit, script }) {
  const tmp = resolve(cwd, '.blender-tmp', kit)
  mkdirSync(tmp, { recursive: true })
  const env = { ...process.env, BLENDER_USER_CONFIG: tmp, BLENDER_USER_SCRIPTS: tmp, TEMP: tmp, TMP: tmp }
  const result = spawnSync(process.env.BLENDER_PATH || 'D:\\Blender\\blender.exe', [
    '--background', '--factory-startup', '--python-exit-code', '1', '--python', script,
  ], { cwd, env, stdio: 'inherit', windowsHide: true })
  if (result.error) throw result.error
  if (result.status !== 0) throw new Error(`${script}: Blender exited with ${result.status ?? result.signal}`)
}

function checkModel(name) {
  const file = `${name}.glb`
  const bytes = readFileSync(resolve(cwd, 'public/models', file))
  if (bytes.length < 28 || bytes.toString('ascii', 0, 4) !== 'glTF' || bytes.readUInt32LE(4) !== 2 ||
      bytes.readUInt32LE(8) !== bytes.length || bytes.toString('ascii', 16, 20) !== 'JSON') {
    throw new Error(`${file}: invalid GLB header`)
  }
  const end = 20 + bytes.readUInt32LE(12)
  if (end + 8 > bytes.length || bytes.toString('ascii', end + 4, end + 8) !== 'BIN\0' ||
      end + 8 + bytes.readUInt32LE(end) !== bytes.length) throw new Error(`${file}: invalid binary chunk`)
  const { scene, scenes, nodes, meshes, materials, accessors, bufferViews } = JSON.parse(bytes.toString('utf8', 20, end))
  const roots = scenes[scene].nodes, seen = new Set()
  function visit(id) {
    if (!nodes[id] || seen.has(id)) throw new Error(`${file}: invalid or shared node ${id}`)
    seen.add(id)
    nodes[id].children?.forEach(visit)
  }
  roots.forEach(visit)
  if (seen.size !== nodes.length || (name === 'expansion' && roots.length !== 18)) throw new Error(`${file}: invalid scene graph`)
  let batches = 0, glass = 0, triangles = 0
  for (const node of nodes) {
    if (node.mesh === undefined) continue
    for (const { attributes, material, indices, mode = 4 } of meshes[node.mesh].primitives) {
      const count = accessors[attributes.POSITION]?.count
      if (!count || accessors[attributes.NORMAL]?.count !== count || accessors[attributes.COLOR_0]?.count !== count ||
          !materials[material]) throw new Error(`${file}: invalid geometry or material on ${node.name}`)
      const index = accessors[indices], view = bufferViews[index?.bufferView]
      const width = { 5121: 1, 5123: 2, 5125: 4 }[index?.componentType]
      if (mode !== 4 || !width || index.type !== 'SCALAR' || !index.count || index.count % 3 ||
          !view || (index.byteOffset ?? 0) + index.count * width > view.byteLength) {
        throw new Error(`${file}: invalid triangle data on ${node.name}`)
      }
      const offset = end + 8 + (view.byteOffset ?? 0) + (index.byteOffset ?? 0)
      for (let i = 0; i < index.count; i++) {
        if (bytes.readUIntLE(offset + i * width, width) >= count) throw new Error(`${file}: index out of bounds on ${node.name}`)
      }
      triangles += index.count / 3
      if (materials[material].alphaMode === 'BLEND') glass++
      batches++
    }
  }
  if (!batches) throw new Error(`${file}: no mesh primitives`)
  if (name === 'post_skiff' && batches >= 12) throw new Error('Skiff batch budget exceeded')
  const hash = createHash('sha256').update(bytes).digest('hex')
  console.log(`${file}: ${bytes.length} bytes, ${roots.length} roots, ${nodes.length} nodes, ${batches} primitives, ${triangles} triangles, ${glass} transparent, SHA-256 ${hash}`)
  return hash
}

if (import.meta.main) {
  const args = process.argv.slice(2)
  if (args.length && (args.length !== 1 || args[0] !== '--check')) {
    throw new Error('Usage: node scripts/build_models.mjs [--check]')
  }
  for (const { script } of modelBuilds) accessSync(resolve(cwd, script))
  // Keep --check usable on machines without Blender. A complete, validated
  // rebuild produces the baseline for the next committed set of assets.
  const manifest = resolve(cwd, 'scripts/models.sha256.json')
  const hashes = args.length ? JSON.parse(readFileSync(manifest, 'utf8')) : {}
  for (const job of modelBuilds) {
    console.log(job.script)
    if (!args.length) build(job)
    for (const name of job.files) {
      const hash = checkModel(name)
      if (args.length && hashes[name] !== hash) throw new Error(`${name}.glb: SHA-256 mismatch`)
      hashes[name] = hash
    }
  }
  if (!args.length) writeFileSync(manifest, JSON.stringify(hashes, null, 2) + '\n')
}
