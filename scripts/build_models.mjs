import { createHash } from 'node:crypto'
import { accessSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { checkFittings } from './model_fittings.mjs'
import { SANCTUARY_MODEL_NODES } from '../src/game/v30Contracts.ts'

const cwd = fileURLToPath(new URL('..', import.meta.url))
const staging = resolve(cwd, '.blender-tmp/v21_assets')
const atlas = 'scripts/gouache_atlas.py'
export const modelBuilds = [
  { kit: 'sugar_glider', script: 'scripts/kit_sugar_glider.py', files: ['hefeng'] },
  { kit: 'skiff', script: 'scripts/kit_skiff_v2.py', files: ['post_skiff'] },
  { kit: 'core', script: 'scripts/build_models.py', files: ['landmarks', 'neighbors'] },
  ...['architecture', 'flora', 'props', 'wildlife', 'expansion', 'sanctuary'].map(kit => ({
    kit, script: `scripts/kit_${kit}.py`, files: [kit],
  })),
]

function build({ kit, script }) {
  const tmp = resolve(staging, kit)
  mkdirSync(tmp, { recursive: true })
  const env = { ...process.env, BLENDER_USER_CONFIG: tmp, BLENDER_USER_SCRIPTS: tmp, TEMP: tmp, TMP: tmp, PYTHONDONTWRITEBYTECODE: '1' }
  // The bridge joint layout must be checked before the architecture kit
  // applies its bevels. Offline --check still inspects only the published GLBs.
  const validation = kit === 'architecture' ? ['scripts/build_models.py','--','--verify-bridge'] : [script]
  const result = spawnSync(process.env.BLENDER_PATH || 'D:\\Blender\\blender.exe', [
    '--background', '--factory-startup', '--python-exit-code', '1', '--python', ...validation,
  ], { cwd, env, stdio: 'inherit', windowsHide: true })
  if (result.error) throw result.error
  if (result.status !== 0) throw new Error(`${script}: Blender exited with ${result.status ?? result.signal}`)
}

function prepareAtlas(check) {
  accessSync(resolve(cwd, atlas))
  if (!check) build({ kit: 'atlas', script: atlas })
  else {
    // Full CRC, extension margins and channel means, with no Blender or NumPy.
    const result = spawnSync(process.env.PYTHON || (process.platform === 'win32' ? 'python' : 'python3'),
      ['-B', atlas, '--check'], { cwd, stdio: 'inherit', windowsHide: true })
    if (result.error && result.error.code !== 'ENOENT') throw result.error
    if (!result.error && result.status !== 0) throw new Error('Gouache atlas validation failed')
  }
  const png = readFileSync(resolve(cwd, 'public/models/gouache_atlas.png'))
  if (png.length < 33 || png.toString('hex', 0, 16) !== '89504e470d0a1a0a0000000d49484452' ||
      png.readUInt32BE(16) !== 2048 || png.readUInt32BE(20) !== 1024) throw new Error('Invalid 2048 × 1024 atlas')
}

const glassNodes = new Set(['EdoChime_Glass', 'GlassWorkshop_Glass', 'Lighthouse_Glass', 'OnsenRyokan_Glass',
  'ShishiOdoshi_Glass', 'HinokiBath_Glass', 'SeaGlass_Glass', 'DriftBottle_Glass'])
const amberSources = ['CC0_GinzanGasLamp', 'GinzanBathhouse', 'WisteriaPergola', 'WindDewNook']
const glowNodes = new Map([['SeaFireflyCluster_PigmentGlow', [.1376, .2592, .32]],
  ['PuffFruit_PigmentGlow', [.57, .23256, .01197]],
  ...amberSources.map(root => [root + '_PigmentGlow', [.52, .2444, .0416]])])

const groundCoverBudgets = new Map([
  ['GrassTuftSoft', [72, 105]], ['CloverPatch', [115, 165]], ['DuneGrass', [90, 135]],
  ['WatersideReeds', [130, 185]], ['SusukiPlume', [130, 185]], ['FallenLeaves', [75, 115]],
])

// A UV cut can duplicate both ends of an edge. Compare the two normals at
// each matching position across the cut, never the normals along a curved leaf.
function checkFoliage(name, positions, normals, uv, index, fail) {
  const budget = groundCoverBudgets.get(name)
  const count = index.length / 3
  if (budget && (count < budget[0] || count > budget[1])) fail(`${name}: ${count} triangles outside ${budget.join('..')}`)
  const keys = Array.from({ length: positions.length / 3 }, (_, i) =>
    `${positions[i*3]},${positions[i*3+1]},${positions[i*3+2]}`)
  const edges = new Map()
  const dot = (a, b) => normals[3*a]*normals[3*b] + normals[3*a+1]*normals[3*b+1] + normals[3*a+2]*normals[3*b+2]
  let shared = 0
  for (let i = 0; i < index.length; i += 3) {
    const tile = Math.floor(uv[index[i]*2] / 32)
    if (tile !== 3 && tile !== 5) continue // exclude wood and stone
    for (let j = 0; j < 3; j++) {
      let a = index[i+j], b = index[i+(j+1)%3]
      if (keys[a] > keys[b]) [a,b] = [b,a]
      const key = keys[a] + '/' + keys[b]
      const other = edges.get(key)
      if (!other) edges.set(key, [a,b])
      else {
        shared++
        if (Math.min(dot(a, other[0]), dot(b, other[1])) < Math.SQRT1_2)
          fail(`${name}: foliage normal split over 45 degrees at ${key}`)
      }
    }
  }
  if (!shared) fail('missing shared foliage edges on ' + name)
  console.log(`  ${name}: ${count} triangles, 0/${shared} foliage edges split over 45 degrees`)
}

// Check the exported triangles, including faces on *opposite* sides of a joint.
// Sweep along X, then use all six separating axes in the dominant projection.
// Merely sharing an edge, even across a UV split, is not an overlap.
function checkJoinery(name, positions, index, fail) {
  const sub = (a,b) => a.map((v,i) => v-b[i])
  const dot = (a,b) => a[0]*b[0]+a[1]*b[1]+a[2]*b[2]
  const cross = ([a,b,c],[d,e,f]) => [b*f-c*e,c*d-a*f,a*e-b*d]
  const faces = []
  let tiny = 0, same = 0, opposite = 0, fence = 0
  for (let i = 0; i < index.length; i += 3) {
    const p = [0,1,2].map(j => Array.from(positions.subarray(index[i+j]*3, index[i+j]*3+3)))
    const normal = cross(sub(p[1],p[0]),sub(p[2],p[0]))
    const length = Math.hypot(...normal)
    if (length < 1e-10) fail(`degenerate triangle in ${name}`)
    if (length < .004) tiny++ // area < 20 cm²
    const bounds = op => [0,1,2].map(k => op(...p.map(v => v[k])))
    faces.push({p, n:normal.map(v => v/length), lo:bounds(Math.min), hi:bounds(Math.max)})
  }
  faces.sort((a,b) => a.lo[0]-b.lo[0])
  const gap = .0015
  for (let i = 0; i < faces.length; i++) {
    const a = faces[i], abs = a.n.map(Math.abs), k = abs.indexOf(Math.max(...abs))
    const u = (k+1)%3, v = (k+2)%3
    for (let j = i+1; j < faces.length && faces[j].lo[0] < a.hi[0]+gap; j++) {
      const b = faces[j], d = dot(a.n,b.n)
      if (Math.abs(d) < .99999 || [1,2].some(t => a.hi[t]+gap < b.lo[t] || b.hi[t]+gap < a.lo[t])) continue
      if (b.p.some(p => Math.abs(dot(a.n,sub(p,a.p[0]))) >= gap)) continue
      const separates = f => f.p.some((p,t) => {
        const q = f.p[(t+1)%3], x = p[v]-q[v], y = q[u]-p[u]
        const project = r => x*r[u]+y*r[v]
        const A = a.p.map(project), B = b.p.map(project)
        return Math.min(Math.max(...A),Math.max(...B))-Math.max(Math.min(...A),Math.min(...B)) <= 1e-7*Math.hypot(x,y)
      })
      if (separates(a) || separates(b)) continue
      if (d > 0) same++
      else opposite++
      if (Math.min(a.hi[1],b.hi[1]) > .05) fence++
    }
  }
  console.log(`  ${name}: <1.5mm overlaps same=${same}, opposite=${opposite}, above 5cm=${fence}, <20cm² triangles=${tiny}`)
  if (same || opposite) fail(`overlapping joinery on ${name}`)
  if (name !== 'CliffLookout_Pigment') return
  if (tiny) fail('subpixel bevels on lookout')
  const rails = faces.filter(f => f.lo[1] > .05)
  if (rails.some(f => f.lo[0] < -4.1 && f.hi[2] > -.6599 || f.hi[2] > 2.1 && f.lo[0] < 2.0299))
    fail('blocked west or south lookout entrance')
  // Sample the upper handrail through all nine bays, skipping the posts.
  for (const [axis,fixed,start,count,step] of [[0,-2.31,-4.28,4,2.14],[2,4.28,-2.31,3,1.54],
      [2,-4.28,-2.31,1,1.54],[0,2.31,2.14,1,2.14]]) {
    for (let i=0; i<count; i++) {
      const a = start+i*step, b = a+step
      if (!rails.some(f => f.lo[1] >= .85 && f.hi[1] <= 1 && f.lo[axis] < a+.11 &&
          f.hi[axis] > b-.11 && Math.abs(f.lo[2-axis]-fixed) < .09 && Math.abs(f.hi[2-axis]-fixed) < .09))
        fail(`missing lookout rail at ${fixed}, bay ${i}`)
    }
  }
}

function checkPergola(name, positions, uv, index, fail) {
  // Local Z follows the bridge. Test triangle extents so even a broad
  // face with all three vertices outside the corridor cannot span it.
  const curtains = new Set()
  for (let i = 0; i < index.length; i += 3) {
    const a = 3*index[i], b = 3*index[i+1], c = 3*index[i+2]
    const left = Math.min(positions[a], positions[b], positions[c])
    const right = Math.max(positions[a], positions[b], positions[c])
    const low = Math.min(positions[a+1], positions[b+1], positions[c+1])
    const tile = Math.floor(uv[2*index[i]]/32)
    if (left <= 1.9 && right >= -1.9 && (low < 3.7 || tile !== 0))
      fail('pergola camera corridor obstructed')
    // Paper in the non-emissive mesh is blossom, the lanterns are separate.
    if (name === 'WisteriaPergola_Pigment' && tile === 3) {
      if (left < 3.35 && right > -3.35) fail('wisteria inside the outer post line')
      if (low < 2.5) curtains.add(Math.sign(left))
    }
  }
  if (name === 'WisteriaPergola_Pigment' && curtains.size !== 2) fail('missing wisteria curtain')
}

function checkSnowDrift(positions, rgba, channels, fail) {
  const slope = Math.tan(35*Math.PI/180)
  const sectors = new Set()
  for (let i = 0; i < positions.length; i += 3) {
    const x = positions[i], y = positions[i+1], z = positions[i+2]
    if (y >= .55) continue
    const j = i/3*channels
    // Linear vertex colors after the atlas bake, including ambient occlusion.
    if (rgba[j+1] < .3 || rgba[j+2] < .45) fail('unfrosted pine base')
    if (y < -1.551) fail('snow drift below the buried toe')
    if (y <= -1.549) {
      const radius = Math.hypot(x,z)
      if (radius < 1.5 || radius*slope >= -y) fail('snow drift foot exposed on a 35 degree slope')
      sectors.add(Math.floor((Math.atan2(z,x) + Math.PI)*8/Math.PI) % 16)
    }
  }
  if (sectors.size !== 16) fail('incomplete snow drift skirt at -1.55 m')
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
  const { scene, scenes, nodes, meshes, materials, accessors, bufferViews, buffers, skins = [], animations = [], images, textures } =
    JSON.parse(bytes.toString('utf8', 20, end))
  const fail = reason => { throw new Error(`${file}: ${reason}`) }
  if (images?.length || textures?.length) fail('texture data must stay in the shared atlas')
  const bin = bytes.subarray(end + 8)
  if (buffers.length !== 1 || buffers[0].uri || !Number.isSafeInteger(buffers[0].byteLength) ||
      buffers[0].byteLength > bin.length ||
      bin.length - buffers[0].byteLength > 3) fail('invalid embedded buffer')

  // Blender emits sparse Reef deltas, dense MillCurrent deltas, and both
  // normalized integer and floating-point attributes. Decode with the
  // accessor's own offsets and stride, checking ranges before every read.
  const unsigned = [5121, 5123, 5125], floats = [5126]
  const widths = { 5121: 1, 5123: 2, 5125: 4, 5126: 4 }
  const dimensions = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT4: 16 }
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
  const byName = new Map(nodes.map(n => [n.name, n]))
  function child(parent, childName) {
    const node = byName.get(childName)
    if (!node || !byName.get(parent)?.children?.some(i => nodes[i] === node)) fail(`missing ${parent}/${childName}`)
    return node
  }
  if (name === 'sanctuary') {
    if (bytes.length > 4_600_000) fail('over 4.6 MB')
    if (scenes.length !== 1 || byName.size !== nodes.length || roots.length !== 22 ||
        roots.map(i => nodes[i].name).join() !== SANCTUARY_MODEL_NODES.join()) fail('invalid sanctuary roots')
    for (const [parent, joints] of Object.entries({
      PetalWindmill: ['PetalWheel'], SkyRuinIsland: ['AstrolabeRing'], SanctuaryTemple: ['SanctuaryBell'],
      SkyKoiSpirit: ['SkyKoiHead', 'SkyKoiMid'], SkyKoiMid: ['SkyKoiTail', 'SkyKoiFinL', 'SkyKoiFinR'],
      OrigamiGuideBird: ['OrigamiBody'], OrigamiBody: ['OrigamiWingL', 'OrigamiWingR'],
    })) {
      for (const joint of joints) {
        child(parent, joint)
        if (child(joint, joint + '_Pigment').mesh === undefined) fail('empty joint ' + joint)
      }
    }
    for (const root of SANCTUARY_MODEL_NODES) {
      if (!['SkyKoiSpirit', 'OrigamiGuideBird'].includes(root) &&
          child(root, root + '_Pigment').mesh === undefined) fail('empty asset ' + root)
    }
    for (const root of amberSources) child(root, root + '_PigmentGlow')
  }
  if (name === 'landmarks') {
    for (const key of ['TimberPierModule', 'CaveArch', 'CliffLookout', 'KaresansuiGarden', 'StoneLantern', 'Jizo'])
      if (!roots.some(i => nodes[i].name === key)) fail('missing root ' + key)
    child('Belfry', 'GreatBell')
    child('Torii', 'Cypress')
    child('EdoChime', 'Tanzaku')
  }
  if (name === 'flora') {
    const expected = new Set([
      'SummerCamphorA', 'SummerCamphorB', 'WeepingSakura', 'AutumnMaple', 'GoldenGinkgo',
      'SugiCedar', 'BambooClump', 'LushShrub', 'TeaHedge', 'Sunflower', 'HydrangeaBush',
      'MossRock', 'CoastalPine', 'LayeredCliffRock', 'MeadowGrass', 'GrassTuftSoft',
      'CloverPatch', 'DuneGrass', 'WatersideReeds', 'SusukiPlume', 'FallenLeaves',
    ])
    if (roots.length !== expected.size || new Set(nodes.map(n => n.mesh)).size !== roots.length)
      fail('expected 21 distinct flora meshes')
    for (const id of roots) {
      const n = nodes[id]
      if (!expected.delete(n.name) || meshes[n.mesh]?.primitives?.length !== 1 || n.children?.length ||
          n.matrix || n.translation || n.rotation || n.scale) fail('invalid flora root ' + n.name)
    }
  }
  if (name === 'neighbors') child('XiaolangHead', 'SummerHat')
  const residents = name === 'neighbors' ? ['Songbo', 'Xiaolang', 'Chashen', 'Ache', 'Momo', 'Yun', 'Liyin']
    : name === 'expansion' ? ['Goro', 'Kuri', 'Mame', 'Gen', 'Saru', 'Nami', 'Kuro', 'Hana'] : []
  if (residents.length) {
    const expected = name === 'neighbors' ? residents : [...residents, 'FoxMask', 'PinwheelPin',
      'MapleFuroshiki', 'StarChimeCharm', 'CloudButterfly', 'HermitCrab', 'SeaFireflyCluster',
      'DriftBottle', 'CampfirePot', 'RegattaBuoy']
    if (roots.map(i => nodes[i].name).join() !== expected.join()) fail('resident kit roots changed')
    // Freeze all original pivots, joint names and parenting as well as the
    // detachable hat. Geometry and material accessors remain free to change.
    const graph = name === 'neighbors' ? 'fb49c3bcc1d738b365195f1cd016e0362098fe2701314149c71b9d72fdaae4ad'
      : '299ffe7cd1bcc93d230f9f9a85557d191e2d678e7bafe07aaccf216f80dc8b81'
    if (createHash('sha256').update(JSON.stringify(nodes)).digest('hex') !== graph)
      fail('resident graph changed')
    console.log(`  ${residents.length} resident rigs, node graph and pivots unchanged`)
  }
  for (const id of residents) for (const part of ['Body', 'Head', 'ArmL', 'ArmR']) {
    const n = child(part.startsWith('Arm') ? id + 'Body' : id, id + part)
    if (!n.children?.some(i => nodes[i].mesh !== undefined)) fail(`empty joint ${n.name}`)
  }
  if (name === 'hefeng') {
    child('Hefeng', 'Hat')
    if (skins.length !== 1 || skins[0].joints.length !== 46 || bytes.length > 1_200_000) fail('invalid courier')
    // Frozen from the original Blender 4.5.9 export, including TRS, hierarchy,
    // the seven mesh nodes and the exact little-endian inverse bind data.
    const digest = b => createHash('sha256').update(b).digest('hex')
    const bind = read(skins[0].inverseBindMatrices, 'MAT4', floats, 46)
    if (digest(bytes.toString('utf8', 20, end).match(/"nodes":(\[\{.*?\}\]),"materials"/)?.[1] ?? '') !== '01a023bab318039a95e9665d73b1cff997dede882bb47d84008004dec9e7df7d' ||
        digest(Buffer.from(Float32Array.from(bind).buffer)) !== 'eb9cbf03c270f924ccc88b18d02316363e63e8621a55c6a6a385238eff4ff735' ||
        skins[0].joints.join() !== '45,27,20,9,0,1,2,3,4,5,6,7,8,14,13,12,11,10,19,18,17,16,15,22,21,23,24,25,26,31,30,29,28,32,36,35,34,33,37,44,43,42,41,40,39,38')
      fail('courier bind pose changed')
  }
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
  const fittings = new Map()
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
      const positions = read(attributes.POSITION, 'VEC3', floats)
      const count = positions.length / 3
      const normals = read(attributes.NORMAL, 'VEC3', floats, count)
      const color = accessors[attributes.COLOR_0]
      if (!['VEC3', 'VEC4'].includes(color?.type)) fail(`missing vertex colors on ${node.name}`)
      const rgba = read(attributes.COLOR_0, color.type, [5121, 5123, 5126], count, color.componentType !== 5126)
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
      if (['CliffLookout_Pigment','TimberPierModule_Pigment','TaikoBridge_Pigment'].includes(node.name))
        checkJoinery(node.name, positions, index, fail)
      if (residents.length && /^(AcheBody|AcheArmR|XiaolangHead|SummerHat|MomoArmR|YunHead|Liyin(Body|Arm[LR])|Nami(Head|Body|Arm[LR]))_Pigment$/.test(node.name)) {
        const part = node.name.split('_')[0]
        // Ear/hat and hairpin comparisons are head-local. All other parts
        // are compared in body space, including Nami's whiskers and cape.
        const origin = ['XiaolangHead', 'YunHead'].includes(part) ? [0,0,0] : byName.get(part).translation ?? [0,0,0]
        fittings.set(part, { positions, index, origin })
      }
      const uv = read(attributes.TEXCOORD_0, 'VEC2', floats, count)
      if (name === 'sanctuary' && node.name.startsWith('WisteriaPergola_'))
        checkPergola(node.name, positions, uv, index, fail)
      if (node.name === 'CC0_JuhyoSnowPine_Pigment') checkSnowDrift(positions, rgba, dimensions[color.type], fail)
      if (node.name === 'WeepingSakura') {
        let pink = 0
        for (let i=0; i<count; i++) {
          const study = Math.floor(uv[2*i]/32)
          if (study === 4) continue // cherry bark
          if (study !== 3) fail('unexpected sakura petal study')
          const j = i*dimensions[color.type]
          if (rgba[j] < .48 || rgba[j] < rgba[j+1]*1.08 || rgba[j] < rgba[j+2])
            fail('cool or grey pigment in sakura petal shadows')
          pink++
        }
        if (!pink) fail('missing sakura petals')
        console.log(`  WeepingSakura: ${pink} warm blossom vertices`)
      }
      for (let i = 0; i < uv.length; i += 2) {
        const u = uv[i], v = uv[i+1]
        if (u < 2 || u > 254 || u % 32 < 2 || u % 32 > 30 || v < 2 || v > 30) fail('UV out of bounds on ' + node.name)
      }
      for (let i = 0; i < index.length; i += 3) {
        if (name === 'sanctuary') {
          const a = index[i]*3, b = index[i+1]*3, c = index[i+2]*3
          const x = positions[b]-positions[a], y = positions[b+1]-positions[a+1], z = positions[b+2]-positions[a+2]
          const u = positions[c]-positions[a], v = positions[c+1]-positions[a+1], w = positions[c+2]-positions[a+2]
          if (Math.hypot(y*w-z*v, z*u-x*w, x*v-y*u) <= 2e-10) fail('degenerate triangle on ' + node.name)
        }
        const tile = Math.floor(uv[2*index[i]]/32)
        if (tile !== Math.floor(uv[2*index[i+1]]/32) || tile !== Math.floor(uv[2*index[i+2]]/32))
          fail('triangle crosses atlas tiles on ' + node.name)
      }
      if (name === 'flora') checkFoliage(node.name, positions, normals, uv, index, fail)
      if (node.name === 'MeadowGrass' && (mesh.primitives.length !== 1 || index.length < 270 || index.length > 450))
        fail('meadow geometry budget')
      const bounds = {
        TimberPierModule_Pigment: [-2, -3.2, -2, 2, 0, 2],
        CliffLookout_Pigment: [-4.5, -3.8, -2.5, 4.5, null, 2.5],
        KaresansuiGarden_Pigment: [-5.8, -.18, -4.8, 5.8, null, 4.8],
        CaveArch_Pigment: [null, -1.2, null, null, null, null],
        MeadowGrass: [null, -.09, null, null, .54, null],
        FallenLeaves: [null, -.04, null, null, .035, null],
      }[node.name]
      if (bounds) {
        const min = [Infinity, Infinity, Infinity], max = min.map(x => -x)
        let clear = Infinity, deck = -Infinity, peaks = -Infinity
        for (let i = 0; i < positions.length; i += 3) {
          const x = positions[i], y = positions[i+1], z = positions[i+2]
          for (let j = 0; j < 3; j++) {
            min[j] = Math.min(min[j], positions[i+j])
            max[j] = Math.max(max[j], positions[i+j])
          }
          if (Math.abs(x) < .1) clear = Math.min(clear, y)
          if (Math.abs(x) < 4.1 && Math.abs(z) < 2.1) deck = Math.max(deck, y)
          if (Math.floor(uv[i/3*2]/32) === 3) peaks = Math.max(peaks, y)
        }
        const actual = [...min, ...max]
        if (bounds.some((v, i) => v !== null && Math.abs(actual[i] - v) > .001))
          fail(`${node.name} bounds ${actual.join(', ')}`)
        if (node.name === 'CaveArch_Pigment' && (Math.abs(max[0]-min[0]-7.6) > .3 || Math.abs(clear-4.5) > .1))
          fail(`cave opening or span: ${clear}, ${max[0]-min[0]}`)
        if (node.name === 'CliffLookout_Pigment' && Math.abs(deck) > .001) fail('lookout deck height')
        if (node.name === 'KaresansuiGarden_Pigment' && Math.abs(peaks-.08) > .001) fail('sand ridge height')
        console.log(`  ${node.name}: ${index.length/3} triangles, bounds ${actual.map(v => v.toFixed(3)).join(' ')}`)
      }
      const mat = materials[material]
      if (name === 'sanctuary' && mat.emissiveFactor?.some(v => v !== 0) && !glowNodes.has(node.name))
        fail('unregistered emission on ' + node.name)
      if (mat.alphaMode === 'BLEND') {
        const alpha = mat.pbrMetallicRoughness?.baseColorFactor?.[3]
        if (!glassNodes.delete(node.name) || !Number.isFinite(alpha) ||
            Math.abs(alpha - (node.name === 'SeaGlass_Glass' ? .55 : .38)) > 1e-6) fail('unexpected glass ' + node.name)
      }
      if (glowNodes.has(node.name)) {
        if (!mat.emissiveFactor || glowNodes.get(node.name).some((v, i) => Math.abs(v - mat.emissiveFactor[i]) > 1e-6))
          fail('changed emission on ' + node.name)
        glowNodes.delete(node.name)
      }
      triangles += index.length / 3
      if (materials[material].alphaMode === 'BLEND') glass++
      batches++
    }
  }
  if (residents.length) checkFittings(name, fittings)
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
  prepareAtlas(args.length !== 0)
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
  if (glassNodes.size || glowNodes.size) throw new Error('Missing glass or luminous meshes')
  if (!args.length) {
    const tmp = resolve(staging, 'models.sha256.json')
    writeFileSync(tmp, JSON.stringify(hashes, null, 2) + '\n')
    renameSync(tmp, manifest)
  }
  console.log(`Verified ${files.length} GLB files and SHA-256 digests.`)
}
