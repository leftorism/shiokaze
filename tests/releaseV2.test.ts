import { createHash } from 'node:crypto'
import { execFileSync, spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { describe, expect, it } from 'vitest'
import { libraries } from '../src/render/models'

const read = (file: string) => readFileSync(file, 'utf8')
const archives = ['shiokaze-3.1.0-web.zip', 'shiokaze-3.1.0-source.zip']
const checkGuide = (guide: string) => {
  for (const term of ['v3.1.0', '蜜袋鼯·禾风', '4800m × 4800m', '460m', '四时天风圣殿', '松伯', '主风铃',
    'W+空格', 'Shift', '巡航滑翔', '主动俯冲', '船铃匙', '竹钓竿', '羽子板', '青芦苇笛', '6 条邻里委托',
    '4 页和纸手账', '四时寄声录', '引路风', '吉卜力水粉原画', '木版浮世绘套色', '淡彩和纸水彩', '和纸写生相机', '山荷叶',
    'shiokaze.journey.2', 'shiokaze.journey.1', '只读继承', '鱼拓',
    '六洲七浮岛', '乘风滑坡', '天风共鸣环', '巡天云鲤', 'F/R 吹笛寻秘', '95m', '强效防晕', '58°',
    '30 枚四时风绒露', '11 种生灵', '自动安全回退'])
    expect(guide).toContain(term)
  expect(guide).not.toMatch(/御朱印|博物|藏宝图|松果|海硝子|松鼠邮差|112\s*(?:米|m)|1\.0\.0|\bW[`\s键]*俯冲/i)
}

describe('v3.1.0 正式发行', () => {
  it('两份归档与独立计算的 SHA256SUMS 完全一致，清单没有历史版本', () => {
    const lock = JSON.parse(read('package-lock.json'))
    expect(JSON.parse(read('package.json')).version).toBe('3.1.0')
    expect(lock.version).toBe('3.1.0')
    expect(lock.packages[''].version).toBe('3.1.0')
    expect(readdirSync('release').filter(f => /^shiokaze-3\.1\.0-.*\.zip$/.test(f)).sort()).toEqual([...archives].sort())
    const sums = archives.map(name => {
      const hash = createHash('sha256').update(readFileSync('release/' + name)).digest('hex')
      return hash + '  ' + name
    })
    expect(read('release/SHA256SUMS.txt').trim().split(/\r?\n/)).toEqual(sums)
  })

  it('独立解压检查两包十套 GLB、水粉图集、入口、启动说明和当前源码，逐字节比对', () => {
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
        assert z.read(prefix+'gouache_atlas.png') == Path('public/models/gouache_atlas.png').read_bytes(), z.filename
    for path in Path('dist').rglob('*'):
        if path.is_file():
            assert w.read(path.relative_to('dist').as_posix()) == path.read_bytes(), path
    for name in ('LICENSE', 'THIRD_PARTY_CC0_MODELS.md'):
        assert w.read(name) == s.read(name) == Path(name).read_bytes()
    if Path('.gitattributes').exists():
        assert s.read('.gitattributes') == Path('.gitattributes').read_bytes()
    assert w.read('index.html') == Path('dist/index.html').read_bytes()
    assert w.read('serve_release.mjs') == Path('scripts/serve_release.mjs').read_bytes()
    assert b'node serve_release.mjs --open' in w.read('启动游戏.cmd')
    for folder in ('src', 'tests'):
        files = {path.as_posix(): path for path in Path(folder).rglob('*') if path.is_file()}
        assert set(files) == {name for name in s.namelist() if name.startswith(folder + '/')}
        for name, path in files.items():
            assert s.read(name) == path.read_bytes(), name
    for name in ('README.md', 'release/RELEASE_NOTES.md', 'package.json', 'package-lock.json', 'scripts/package_release.py',
                 'scripts/gouache_atlas.py', 'scripts/model_fittings.mjs', 'scripts/kit_flora.py'):
        assert s.read(name) == Path(name).read_bytes(), name
    print(json.dumps({'models':[p.stem for p in models], 'guide':w.read('启动说明.txt').decode('utf-8-sig')}))
`
    const result = JSON.parse(execFileSync('python', ['-X', 'utf8', '-c', script, ...archives], { encoding: 'utf8' }))
    expect(result.models).toHaveLength(10)
    expect(result.models).toEqual([...libraries].sort())
    checkGuide(result.guide)
  }, 30000)

  it('便携包实际启动后，HTTP GET 返回原始水粉图集和 PNG 类型', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'shiokaze-web-'))
    try {
      execFileSync('python', ['-X', 'utf8', '-m', 'zipfile', '-e', 'release/' + archives[0], dir])
      // Port 0 asks the OS for a free loopback port, independent of any running game.
      const server = spawn(process.execPath, ['serve_release.mjs', '0'], {
        cwd: dir, windowsHide: true, stdio: ['ignore', 'pipe', 'inherit'],
      })
      const output = createInterface({ input: server.stdout })
      const stopped = once(server, 'close')
      try {
        const signal = AbortSignal.timeout(10000)
        const [line] = await Promise.race([
          once(output, 'line', { signal }),
          stopped.then(([code]) => { throw Error('便携服务提前退出，退出码 ' + code) }),
        ])
        const origin = /^Open (http:\/\/127\.0\.0\.1:\d+)\//.exec(line)?.[1]
        expect(origin).toBeDefined()
        const response = await fetch(origin + '/models/gouache_atlas.png', { method: 'GET', redirect: 'error', signal })
        expect(response.status).toBe(200)
        expect(response.headers.get('content-type')).toBe('image/png')
        const body = Buffer.from(await response.arrayBuffer())
        expect(body.equals(readFileSync('public/models/gouache_atlas.png'))).toBe(true)
      } finally {
        output.close()
        server.kill()
        await stopped
      }
    } finally {
      rmSync(dir, { recursive: true, force: true, maxRetries: 3 })
    }
  }, 30000)

  it('玩家指南、发行说明与打包说明均使用现行玩法和存档规则', () => {
    for (const path of ['README.md', 'release/RELEASE_NOTES.md']) {
      const guide = read(path)
      checkGuide(guide)
      for (const name of archives) expect(guide).toContain(name)
    }
    const instructions = read('scripts/package_release.py').split('INSTRUCTIONS = "' + '""')[1].split('"' + '""')[0]
    checkGuide(instructions.replace('%s', '3.1.0'))
  })
})
