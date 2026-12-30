import { deepStrictEqual, strictEqual } from 'node:assert'
import { readFile } from 'node:fs/promises'
import { modelBuilds } from '../scripts/build_models.mjs'
import { libraries, loadModels } from '../src/render/models'

deepStrictEqual(modelBuilds.flatMap(job => job.files).sort(), [...libraries].sort())
strictEqual(new Set(libraries).size, 10)
await loadModels(async name => {
  const bytes = await readFile(new URL(`../public/models/${name}.glb`, import.meta.url))
  return Uint8Array.from(bytes).buffer
})
