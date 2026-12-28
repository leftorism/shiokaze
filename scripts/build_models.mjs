import { createHash } from 'node:crypto'
import { accessSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const cwd = fileURLToPath(new URL('..', import.meta.url))
export const modelBuilds = [
  { kit: 'sugar_glider', script: 'scripts/kit_sugar_glider.py', files: ['hefeng'] },
  { kit: 'skiff', script: 'scripts/kit_skiff_v2.py', files: ['post_skiff'] },
  { kit: 'core', script: 'scripts/build_models.py', files: ['landmarks', 'neighbors'] },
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
  const { scene, scenes, nodes, meshes, materials, accessors, bufferViews, buffers, skins = [], animations = [] } =
    JSON.parse(bytes.toString('utf8', 20, end))
  const fail = reason => { throw new Error(`${file}: ${reason}`) }
  const bin = bytes.subarray(end + 8)
  if (buffers.length !== 1 || buffers[0].uri || !Number.isSafeInteger(buffers[0].byteLength) ||
      buffers[0].byteLength > bin.length ||
      bin.length - buffers[0].byteLength > 3) fail('invalid embedded buffer')

  // Blender emits sparse Reef deltas, dense MillCurrent deltas, and both
  // normalized integer and floating-point attributes. Decode with the
  // accessor's own offsets and stride, checking ranges before every read.
  const unsigned = [5121, 5123, 5125], floats = [5126]
  const widths = { 5121: 1, 5123: 2, 5125: 4, 5126: 4 }
  const dimensions = { SCALAR: 1, VEC3: 3, VEC4: 4, MAT4: 16 }
  const natural = x => Number.isSafeInteger(x) && x >= 0
  function block({ bufferView, byteOffset = 0 }, rows, columns, type, packed = false) {
    const view = bufferViews[bufferView]
    if (!view || view.buffer !== 0 || !natural(view.byteLength)) fail(`invalid buffer view ${bufferView}`)
    const size = widths[type], start = view.byteOffset ?? 0, stride = view.byteStride ?? size * columns
    if (!natural(start) || !natural(byteOffset) || (start + byteOffset) % size || !natural(stride) ||
        stride < size * columns || stride % size || (packed && view.byteStride !== undefined) ||
        start + view.byteLength > buffers[0].byteLength ||
        byteOffset + (rows - 1) * stride + columns * size > view.byteLength) fail(`invalid range in view ${bufferView}`)
    return (i, j) => {
      const p = start + byteOffset + i * stride + j * size
      return type === 5126 ? bin.readFloatLE(p) : bin.readUIntLE(p, size)
    }
  }
  const cache = new Map()
  function read(id, format, types, count, normalized = false) {
    const a = accessors[id]
    if (!a || a.type !== format || !types.includes(a.componentType) || !natural(a.count) || !a.count ||
        (count !== undefined && a.count !== count) || !!a.normalized !== normalized) fail(`invalid accessor ${id} (${format})`)
    if (cache.has(id)) return cache.get(id)
    const n = dimensions[format], type = a.componentType
    const base = a.bufferView === undefined ? null : block(a, a.count, n, type)
    if (!base && (!a.sparse || a.byteOffset || a.count > bin.length)) fail(`invalid base for accessor ${id}`)
    const values = new Float64Array(a.count * n)
    function copy(get, row, dest) {
      for (let j = 0; j < n; j++) {
        const v = get(row, j)
        if (!Number.isFinite(v)) fail(`non-finite value in accessor ${id}`)
        values[dest * n + j] = normalized ? v / (2 ** (8 * widths[type]) - 1) : v
      }
    }
    if (base) for (let i = 0; i < a.count; i++) copy(base, i, i)
    if (a.sparse) {
      const { count: length, indices, values: deltas } = a.sparse
      if (!natural(length) || !length || length > a.count || !unsigned.includes(indices.componentType)) fail(`invalid sparse accessor ${id}`)
      const index = block(indices, length, 1, indices.componentType, true)
      const data = block(deltas, length, n, type, true)
      let last = -1
      for (let i = 0; i < length; i++) {
        const dest = index(i, 0)
        if (dest <= last || dest >= a.count) fail(`invalid sparse index in accessor ${id}`)
        copy(data, i, dest)
        last = dest
      }
    }
    cache.set(id, values)
    return values
  }
  const roots = scenes[scene].nodes, seen = new Set()
  function visit(id) {
    if (!nodes[id] || seen.has(id)) throw new Error(`${file}: invalid or shared node ${id}`)
    seen.add(id)
    nodes[id].children?.forEach(visit)
  }
  roots.forEach(visit)
  if (seen.size !== nodes.length || (name === 'expansion' && roots.length !== 18)) throw new Error(`${file}: invalid scene graph`)
  for (const { joints, inverseBindMatrices, skeleton } of skins) {
    if (!joints.length || new Set(joints).size !== joints.length || joints.some(id => !seen.has(id)) ||
        (skeleton !== undefined && !seen.has(skeleton))) fail('invalid joint palette')
    if (inverseBindMatrices !== undefined || name === 'hefeng') read(inverseBindMatrices, 'MAT4', floats, joints.length)
  }
  function checkSkin(node, attrs, count) {
    const skin = skins[node.skin]
    if (!skin) {
      if (node.skin !== undefined || 'JOINTS_0' in attrs || 'WEIGHTS_0' in attrs || name === 'hefeng')
        fail(`missing skin on ${node.name}`)
      return
    }
    const joints = read(attrs.JOINTS_0, 'VEC4', [5121, 5123], count)
    const type = accessors[attrs.WEIGHTS_0]?.componentType
    const weights = read(attrs.WEIGHTS_0, 'VEC4', [5121, 5123, 5126], count, type !== 5126)
    for (let i = 0; i < weights.length; i += 4) {
      let sum = 0
      for (let j = i; j < i + 4; j++) {
        if (joints[j] >= skin.joints.length || weights[j] < 0 || weights[j] > 1) fail(`invalid influence on ${node.name}`)
        sum += weights[j]
      }
      if (Math.abs(sum - 1) > 1e-5) fail(`unnormalized skin on ${node.name}`)
    }
  }
  let batches = 0, glass = 0, triangles = 0, morphs = 0
  const targetCounts = new Map()
  for (const node of nodes) {
    if (node.mesh === undefined) continue
    const mesh = meshes[node.mesh]
    if (!mesh?.primitives?.length) fail(`missing mesh on ${node.name}`)
    const n = mesh.primitives[0].targets?.length ?? 0
    targetCounts.set(node, n)
    for (const weights of [mesh.weights, node.weights]) {
      if (weights && (weights.length !== n || !weights.every(Number.isFinite))) fail(`invalid default weights on ${node.name}`)
    }
    if (mesh.extras?.targetNames && mesh.extras.targetNames.length !== n) fail(`invalid target names on ${node.name}`)
    for (const { attributes, material, indices, mode = 4, targets = [] } of mesh.primitives) {
      if (mode !== 4 || !materials[material]) fail(`invalid primitive on ${node.name}`)
      const count = read(attributes.POSITION, 'VEC3', floats).length / 3
      read(attributes.NORMAL, 'VEC3', floats, count)
      const color = accessors[attributes.COLOR_0]
      if (!['VEC3', 'VEC4'].includes(color?.type)) fail(`missing vertex colors on ${node.name}`)
      read(attributes.COLOR_0, color.type, [5121, 5123, 5126], count, color.componentType !== 5126)
      checkSkin(node, attributes, count)
      if (targets.length !== n) fail(`inconsistent morph count on ${node.name}`)
      for (const target of targets) {
        read(target.POSITION, 'VEC3', floats, count)
        if (target.NORMAL !== undefined) read(target.NORMAL, 'VEC3', floats, count)
        if (target.TANGENT !== undefined) read(target.TANGENT, 'VEC3', floats, count)
        morphs++
      }
      const index = read(indices, 'SCALAR', unsigned)
      if (index.length % 3 || index.some(i => i >= count)) fail(`invalid triangles on ${node.name}`)
      triangles += index.length / 3
      if (materials[material].alphaMode === 'BLEND') glass++
      batches++
    }
  }
  for (const clip of animations) {
    const tracks = new Set()
    for (const { sampler, target } of clip.channels) {
      const node = nodes[target.node], path = target.path, source = clip.samplers[sampler]
      const format = { translation: 'VEC3', scale: 'VEC3', rotation: 'VEC4', weights: 'SCALAR' }[path]
      const components = path === 'weights' ? targetCounts.get(node) : 1
      const key = node?.name + '/' + path
      if (!node || !format || !components || !source || tracks.has(key)) fail(`invalid track ${clip.name}/${key}`)
      tracks.add(key)
      const times = read(source.input, 'SCALAR', floats)
      if (times[0] < 0 || times.some((t, i) => i > 0 && t <= times[i - 1])) fail(`invalid times in ${clip.name}`)
      if (!['LINEAR', 'STEP', 'CUBICSPLINE'].includes(source.interpolation ?? 'LINEAR')) fail(`invalid interpolation in ${clip.name}`)
      const factor = source.interpolation === 'CUBICSPLINE' ? 3 : 1
      read(source.output, format, floats, times.length * components * factor)
    }
    if (name === 'post_skiff' && (!tracks.has('OarL/rotation') || !tracks.has('OarR/rotation') ||
        (clip.name !== 'Wind' && !tracks.has('SailCloth/weights')))) fail(`incomplete skiff clip ${clip.name}`)
    if (name === 'architecture' && !tracks.has('MillCurrent/weights')) fail('missing water flow')
  }
  if (name === 'post_skiff' && (morphs !== 1 || animations.map(c => c.name).join() !== 'Row,Stow,Wind'))
    fail('missing v2 skiff animation')
  if (name === 'architecture' && (morphs !== 4 || animations[0]?.name !== 'MillFlow')) fail('missing MillFlow')
  if (!batches) throw new Error(`${file}: no mesh primitives`)
  if (name === 'post_skiff' && batches >= 12) throw new Error('Skiff batch budget exceeded')
  const hash = createHash('sha256').update(bytes).digest('hex')
  console.log(`${file}: ${bytes.length} bytes, ${roots.length} roots, ${nodes.length} nodes, ${batches} primitives, ${triangles} triangles, ${glass} transparent, ${skins.length} skins, ${morphs} morph targets, SHA-256 ${hash}`)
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
  const files = modelBuilds.flatMap(job => job.files)
  if (new Set(files).size !== files.length) throw new Error('Duplicate model output')
  if (args.length && Object.keys(hashes).length !== files.length) throw new Error('Model manifest size mismatch')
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
  console.log(`Verified ${files.length} GLB files and SHA-256 digests.`)
}
