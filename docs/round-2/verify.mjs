// Run with Node.js 24. Recheck this capture set without starting a browser or a server.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'

const file = name => readFileSync(new URL(name, import.meta.url))
const json = name => JSON.parse(file(name))
const sha = data => createHash('sha256').update(data).digest('hex')
const { device, scenes, models, summary } = json('measurements.json')
const { samples } = json('frames.json')
const manifest = json('../../scripts/models.sha256.json')
assert.deepEqual(device.buffer, [1920, 1080])
assert.deepEqual(device.view, [1920, 1080, 1])
assert.match(device.version, /^WebGL 2/)
assert.equal(models.length, 9)
for (const m of models) {
  const bytes = file('../../public/models/' + m.name + '.glb')
  assert.equal(bytes.length, m.bytes)
  assert.equal(sha(bytes), m.sourceSHA256)
  assert.equal(m.sourceSHA256, m.rebuiltSHA256)
  assert.equal(m.sourceSHA256, manifest[m.name])
}
const captures = ['rally_1080p', 'waterfall_1080p', 'sunflower_hana', 'north_cove_kuro',
  'regatta_1080p', 'skyglide_1080p', 'summit_1080p', 'journal_almanac', 'journal_riddles', 'treasure_echo']
for (const name of captures) {
  const { capture } = scenes[name]
  assert.equal(capture.file, name + '.png')
  const bytes = file(capture.file)
  assert.equal(bytes.toString('hex', 0, 8), '89504e470d0a1a0a')
  assert.deepEqual([bytes.readUInt32BE(16), bytes.readUInt32BE(20)], [1920, 1080])
  assert.equal(sha(bytes), capture.sha256, name)
}
for (const s of Object.values(scenes)) {
  assert.equal(s.gl, 0)
  assert.deepEqual(s.errors.errors, [])
  assert.deepEqual(s.console.messages, [])
}
const sum = xs => xs.reduce((a, b) => a + b, 0)
function checkStats(values, stats) {
  values.sort((a, b) => a - b)
  assert.equal(+((sum(values) / values.length).toFixed(3)), stats.mean)
  assert.equal(values[Math.ceil(.95 * values.length) - 1], stats.p95)
  assert.equal(values.at(-1), stats.max)
  assert.equal(values[0], stats.min)
}
const expected = [...captures.slice(0, 7), 'harbor_calm', 'harbor_wind']
assert.deepEqual(Object.keys(samples).sort(), expected.sort())
for (const [name, rows] of Object.entries(samples)) {
  const p = scenes[name].performance
  assert.equal(rows.length, 300)
  assert.equal(p.frames, rows.length)
  assert.deepEqual(p.glErrors, [])
  assert.ok(rows.every((r, i) => r[0] > 0 && r[7] === Number(r[6] > 0) && (!i || r[1] === rows[i - 1][1] + 1)))
  const intervals = rows.map(r => r[0])
  assert.equal(+(1000 * rows.length / sum(intervals)).toFixed(4), p.fps)
  checkStats(intervals, p.frameMs)
  checkStats(rows.map(r => r[2]), p.mainCalls)
  checkStats(rows.map(r => r[3]), p.mainTriangles)
  const updated = rows.filter(r => r[4])
  assert.equal(updated.length, p.shadowUpdates)
  checkStats(updated.map(r => r[4]), p.shadowCallsWhenUpdated)
  checkStats(updated.map(r => r[5]), p.shadowTrianglesWhenUpdated)
  checkStats(rows.map(r => r[2] + r[4] + 1), p.totalCalls)
  checkStats(rows.map(r => r[3] + r[5] + 2), p.totalTriangles)
}
const all = Object.values(samples).flat()
assert.equal(all.length, summary.frames)
assert.equal(Math.max(...all.map(r => r[2] + r[4] + 1)), summary.maxTotalCalls)
assert.equal(Math.max(...all.map(r => r[3] + r[5] + 2)), summary.maxTotalTriangles)
assert.equal(Math.max(...all.map(r => r[5])), summary.maxShadowTriangles)
assert.ok(summary.maxShadowTriangles < 550000)
assert.ok(samples.harbor_wind.every(r => r[6] === 112 && r[7] === 1))
assert.ok(samples.harbor_calm.every(r => r[6] === 0 && r[7] === 0))
for (const name of ['regatta_1080p', 'skyglide_1080p']) {
  const { performance, finish, state } = scenes[name]
  const trial = finish[0][1]
  assert.equal(trial.passed, 8)
  assert.ok(trial.finished && trial.record && !trial.failed)
  assert.equal(performance.first.audio.theme, 'minigame')
  assert.equal(performance.last.audio.arranged, 'minigame')
  assert.equal(state.pinecones - performance.first.pinecones, 30)
  assert.equal(state.records[trial.kind], trial.best)
  assert.equal(scenes.north_cove_kuro.state.records[trial.kind], trial.best)
}
assert.deepEqual(scenes.treasure_echo.checks.delta, [9, 2])
assert.deepEqual(scenes.field_trip.checks.b.observed, ['torii', 'crab'])
console.log('Verified 9 GLBs, 10 Full HD PNGs, 9 samples / 2700 frames, two 8-gate finishes and field interactions.')
