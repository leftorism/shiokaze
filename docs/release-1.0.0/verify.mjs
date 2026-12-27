// From the root of the source archive: node docs/release-1.0.0/verify.mjs
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync, existsSync } from 'node:fs'

const file = name => new URL(name, import.meta.url)
const hash = bytes => createHash('sha256').update(bytes).digest('hex')
const data = JSON.parse(readFileSync(file('measurements.json'), 'utf8'))
const log = readFileSync(file('validation.txt'), 'utf8')
assert.equal(log.match(/^Exit 0$/gm)?.length, 5)
assert.equal(log.match(/431 passed \(431\)/g)?.length, 2)
assert.equal(log.match(/\.glb: .*SHA-256/g)?.length, 9)
const web = file('../../release/shiokaze-1.0.0-web.zip')
if (existsSync(web)) assert.equal(hash(readFileSync(web)), data.webSha256)

const { harbor, summit, ui, saveproof: proof } = data
for (const session of [harbor, summit, ui, proof]) {
  assert.equal(session.mode.name, 'background')
  assert.deepEqual(session.console.messages, [])
  assert.deepEqual(session.errors.errors, [])
  assert.deepEqual(session.gl, { error: 0, lost: false })
  if (!session.device) continue
  const d = session.device
  assert.deepEqual(d.viewport, [1920, 1080])
  assert.deepEqual(d.buffer, d.viewport)
  assert.equal(d.style.scale, 1)
  assert.equal(d.audio, 'running')
  assert.deepEqual(d.gl, session.gl)
  const models = d.files.filter(([name]) => name.endsWith('.glb'))
  assert.equal(new Set(models.map(entry => entry[0])).size, 9)
  assert(d.files.every(([name, status, bytes]) => status === 200 && bytes > 0 && log.includes(name)))
  for (const [name,, bytes] of models) {
    const model = readFileSync(file('../../public/models/' + name))
    assert.equal(model.length, bytes)
    assert(log.includes(hash(model)))
  }
}
assert.deepEqual(harbor.sample.errors, [])
assert.deepEqual(summit.sample.errors, [])
const ranges = [...harbor.sample.results, ...summit.sample.results]
assert.deepEqual(ranges.map(s => s.name), ['day-sunset', 'sunset', 'sunset-night', 'ensemble'])
const summary = []
function stats(name, rows) {
  const dt = rows.map(f => f[0]).sort((a, b) => a - b)
  const ms = dt.reduce((a, b) => a + b, 0)
  const shadow = rows.filter(f => f[4] > 0).map(f => f[5])
  const peak = Math.max(...shadow)
  assert(shadow.length && peak > 0 && peak < 550000)
  if (name === 'sunset') assert(peak < 450000)
  summary.push({ name, frames: rows.length, seconds: (ms / 1000).toFixed(4), fps: (rows.length * 1000 / ms).toFixed(2),
    p95: dt[Math.ceil(dt.length * .95)-1], maxMs: dt.at(-1), refreshes: shadow.length, shadowPeak: peak })
}
for (const { name, start, end, rows } of ranges) {
  assert(rows.every((r, i) => r.length === data.columns.length && r[0] > 0 && r[1] === start.frames + i + 1))
  assert.equal(end.frames, rows.at(-1)[1])
  assert(end.seconds - start.seconds >= 4.99)
  assert(rows.every((r, i) => !i || r[7] >= rows[i-1][7]))
  stats(name, rows)
}
assert.equal(ranges[0].start.daylight.lanternGlow, 0)
assert.equal(ranges[0].end.daylight.lanternGlow, ranges[1].start.daylight.lanternGlow)
assert.equal(ranges[1].end.daylight.mood, 'sunset')
assert.equal(ranges[2].end.daylight.lanternGlow, 1)
const ensemble = ranges.at(-1).rows
assert(ensemble.every(r => r[12] > 0 && r[13] > 0 && r[7] === 1))
const together = ensemble.filter(r => r[8] === 1800 && r[9] && r[10] && r[11] > 0)
assert(together.length > 0)
stats('ensemble + petals + visible fireworks', together)
for (const s of [summit.ensemble.before, summit.ensemble.after]) {
  assert(s.performance.full && s.festival.fireworksInView && s.festival.petals === 1800)
}
assert.equal(summit.card.page, 'keepsake')
assert(['summit','resonance'].every(id => summit.card.stamps.includes(id)))
assert.deepEqual(ui.fishing, { before:'casting', after:'casting', tab:false, hidden:true, mood:'day', paused:false })
assert.deepEqual(ui.photo, [true, '退出 P', false])
assert.deepEqual([ui.layout.columns, ui.layout.rows, ui.layout.seals, ui.layout.titles.length], [8, 3, 24, 24])
assert(ui.layout.titles.every(([, lines, width, cell, offset]) => lines === 1 && width < cell && offset <= 1))
assert.equal(ui.layout.titles[20][0], '夜海仰望夏花火')
assert.equal(ui.rally.bubbles, 0)
assert(ui.rally.score.includes('准备，接好啦！'))
assert(Math.abs(ui.compass.yaw - Math.PI/2) < .02 && ui.compass.minTickDistance > 30)
assert.equal(proof.first[0], proof.second[0])
assert.equal(proof.first[1]+1, proof.second[1])
assert.deepEqual(proof.stale[0], [...proof.second.slice(0,4), false])
assert(proof.stale[2])
assert.deepEqual(proof.reloaded, proof.second)
assert.notEqual(proof.reset[0], proof.second[0])
assert.equal(proof.reset[1], 1)
assert.equal(proof.reset[3], 0)
assert.deepEqual(proof.noRevive[0], [...proof.reset.slice(0,4), false])
assert.deepEqual(proof.corrupt, ['{broken', false, true])
assert.equal(proof.recovery[0], '{broken')
assert.equal(proof.recovery[1][1], 1)
assert(proof.recovery[1][4])
assert(proof.afterRefresh[0].auto && proof.afterRefresh[1].elapsed >= 155)
assert(Math.abs(proof.afterRefresh[0].lanternGlow-proof.beforeRefresh.lanternGlow) < .01)
assert.deepEqual(proof.otherErrors.errors, [])
assert.deepEqual(proof.otherConsole.messages, [])
assert(data.close.closed)
assert.equal(Object.keys(data.pictures).length, 5)
for (const [name, digest] of Object.entries(data.pictures)) {
  const bytes = readFileSync(file(name))
  assert.equal(bytes.readUInt32BE(0), 0x89504e47)
  assert.equal(bytes.readUInt32BE(16), 1920)
  assert.equal(bytes.readUInt32BE(20), 1080)
  assert.equal(hash(bytes), digest)
}
console.table(summary)
console.log('PASS: release checks, raw frames, HUD, two-tab storage, WebGL, 9 models and 5 full-HD captures')
