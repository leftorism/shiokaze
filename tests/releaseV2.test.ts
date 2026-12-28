import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { readFileSync, readdirSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { libraries } from '../src/render/models'

const read = (file: string) => readFileSync(file, 'utf8')
const archives = ['web', 'source'].map(kind => 'shiokaze-2.0.0-' + kind + '.zip')
const checkGuide = (guide: string) => {
  for (const term of ['v2.0.0', '蜜袋鼯·禾风', '1100m × 1100m', '180m', '云顶天风台', '松伯', '主风铃',
    'W+空格', 'Shift', '巡航滑翔', '主动俯冲', '船铃匙', '竹钓竿', '羽子板', '青芦苇笛', '6 条邻里委托',
    '3 页和纸手账', 'shiokaze.journey.2', 'shiokaze.journey.1', '只读继承', '鱼拓']) expect(guide).toContain(term)
  expect(guide).not.toMatch(/摄影|御朱印|博物|藏宝图|松果|海硝子|松鼠邮差|112\s*(?:米|m)|1\.0\.0|\bP\b|\bW[`\s键]*俯冲/i)
}

describe('v2.0.0 正式发行', () => {
  it('两份归档与独立计算的 SHA256SUMS 完全一致，清单没有历史版本', () => {
    expect(JSON.parse(read('package.json')).version).toBe('2.0.0')
    expect(readdirSync('release').filter(f => /^shiokaze-.*\.zip$/.test(f)).sort()).toEqual([...archives].sort())
    const sums = archives.map(name => {
      const hash = createHash('sha256').update(readFileSync('release/' + name)).digest('hex')
      return hash + '  ' + name
    })
    expect(read('release/SHA256SUMS.txt').trim().split(/\r?\n/)).toEqual(sums)
  })

  it('独立解压检查两包九套 GLB、入口、启动说明和当前源码，逐字节比对', () => {
    const script = `
import json, sys, zipfile
from pathlib import Path
web, source = [Path('release') / name for name in sys.argv[1:]]
models = sorted(Path('public/models').glob('*.glb'))
with zipfile.ZipFile(web) as w, zipfile.ZipFile(source) as s:
    for z, prefix in ((w,'models/'), (s,'public/models/')):
        names = z.namelist()
        assert len(names) == len(set(names)) and z.testzip() is None
        assert sorted(k for k in names if k.endswith('.glb')) == [prefix+p.name for p in models]
        for p in models:
            assert z.read(prefix+p.name) == p.read_bytes(), p.name
    assert w.read('index.html') == Path('dist/index.html').read_bytes()
    assert w.read('serve_release.mjs') == Path('scripts/serve_release.mjs').read_bytes()
    assert b'node serve_release.mjs --open' in w.read('启动游戏.cmd')
    for name in ('README.md', 'release/RELEASE_NOTES.md', 'scripts/package_release.py', 'tests/releaseV2.test.ts', 'src/main.ts'):
        assert s.read(name) == Path(name).read_bytes()
    print(json.dumps({'models':[p.stem for p in models], 'guide':w.read('启动说明.txt').decode('utf-8-sig')}))
`
    const result = JSON.parse(execFileSync('python', ['-X', 'utf8', '-c', script, ...archives], { encoding: 'utf8' }))
    expect(result.models).toHaveLength(9)
    expect(result.models).toEqual([...libraries].sort())
    checkGuide(result.guide)
  }, 30000)

  it('玩家指南、发行说明与打包说明均使用现行玩法和存档规则', () => {
    checkGuide(read('README.md'))
    checkGuide(read('release/RELEASE_NOTES.md'))
    const instructions = read('scripts/package_release.py').split('INSTRUCTIONS = "' + '""')[1].split('"' + '""')[0]
    checkGuide(instructions.replace('%s', '2.0.0'))
  })
})
