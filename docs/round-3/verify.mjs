// Run with Node.js, no dependencies or browser required.
import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import assert from 'node:assert/strict'

const read = file => readFileSync(new URL(file, import.meta.url))
const report = JSON.parse(read('measurements.json'))
const hd = [1920, 1080]
const byNumber = (a, b) => a - b
const stats = numbers => {
  const sorted = [...numbers].sort(byNumber)
  const rank = p => sorted[Math.ceil(sorted.length * p) - 1]
  return { min: sorted[0], p50: rank(.5), p95: rank(.95), max: sorted.at(-1) }
}

assert.deepEqual(report.device.view, [...hd, 1])
assert.deepEqual(report.device.buffer, hd)
for (const phase of ['day', 'sunset', 'night']) {
  const { samples, firstFrame, lastFrame, fps, frameMs, calls, triangles, particles, burstFrames } = report.performance[phase]
  assert.equal(samples.length, 300)
  for (const [i, sample] of samples.entries()) {
    assert.equal(sample.length, report.columns.length)
    assert.equal(sample[1], firstFrame + i)
    assert.ok(sample[0] > 0)
  }
  assert.equal(firstFrame + samples.length - 1, lastFrame)
  assert.equal(fps, +(1000 * samples.length / samples.reduce((sum, row) => sum + row[0], 0)).toFixed(4))
  assert.deepEqual(stats(samples.map(r => r[0])), frameMs)
  assert.deepEqual(stats(samples.map(r => r[2] + r[4] + 1)), calls)
  assert.deepEqual(stats(samples.map(r => r[3] + r[5] + 2)), triangles)
  assert.deepEqual(stats(samples.map(r => r[6])), particles)
  assert.equal(burstFrames, samples.filter(r => r[7]).length)
  assert.equal(burstFrames, phase === 'night' ? 300 : 0)
  assert.equal(report.performance[phase].glErrors.length, 0)
  console.log(phase, fps.toFixed(2), 'FPS, P95', frameMs.p95, 'ms')
}
for (const check of Object.values(report.diagnostics)) {
  assert.deepEqual(check.console.messages, [])
  assert.deepEqual(check.errors.errors, [])
  assert.equal(check.gl, 0)
}
for (const group of Object.values(report.photo.checks)) {
  assert.deepEqual(group.map(record => record.style.scale), [1, 2, 3.5])
  for (const record of group) {
    assert.ok(record.signature.startsWith('data:image/png;base64,iVBORw0KGgo'))
    for (const size of [record.png, record.buffer, record.unchanged]) assert.deepEqual(size, hd)
    assert.equal(record.diff, 0)
    assert.equal(record.comparedPixels, 1560 * 800)
    assert.equal(record.gl, 0)
  }
}
const tabs = report.journal
assert.equal(tabs.length, 9)
assert.equal(new Set(tabs.map(tab => tab.box[0])).size, 1)
for (const { nav, content } of tabs) {
  assert.equal(nav[0], nav[1])
  assert.equal(content[0], content[1])
  assert.equal(content[2], content[3])
}
assert.equal(tabs.find(tab => tab.page === 'gyotaku').figures, 10)
assert.equal(tabs.find(tab => tab.page === 'stamps').figures, 24)
for (const stem of ['sunset_harbor', 'night_fireworks', 'night_onsen', 'angling_catch', 'ema_wishes',
  'photo_mode', 'journal_gyotaku', 'journal_stamps', 'postcard_export', 'postcard_night']) {
  assert.ok(report.images[stem + '_1080p.png'])
}
for (const [file, meta] of Object.entries(report.images)) {
  const data = read(file)
  assert.equal(data.subarray(0, 8).toString('hex'), '89504e470d0a1a0a', file)
  assert.deepEqual([data.readUInt32BE(16), data.readUInt32BE(20)], hd, file)
  assert.equal(data.length, meta.bytes, file)
  assert.equal(createHash('sha256').update(data).digest('hex'), meta.sha256, file)
}
console.log(Object.keys(report.images).length, 'PNG files, 900 frames, journal and postcard checks passed')
