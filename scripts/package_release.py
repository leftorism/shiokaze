"""Build the portable or source ZIP after validation, or verify both archives."""
import hashlib
import json
import sys
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / 'release'
VERSION = json.loads((ROOT / 'package.json').read_text('utf-8'))['version']
ARCHIVES = {kind: OUT / f'shiokaze-{VERSION}-{kind}.zip' for kind in ('web', 'source')}
BLOCKED = {'.git', 'node_modules', '.npm-cache', '.blender-tmp', 'dist', 'release', '__pycache__'}
INSTRUCTIONS = """汐风巡礼：四时风神之庭 v%s
请先将压缩包完整解压到普通文件夹（切勿在压缩软件预览窗口内直接双击运行）。
需要 Node.js 24 和支持 WebGL 2 的桌面浏览器，无需 npm install。
Windows 双击「启动游戏.cmd」可自动打开浏览器。请保留服务窗口。
也可以在本目录的终端输入 node serve_release.mjs
随后访问 http://127.0.0.1:5280/ 。直接打开 index.html 无法正常加载模型。
若 5280 端口被占用，服务会自动顺延至 5281-5290 空闲端口并打印提示；也可输入 node serve_release.mjs 5291 指定端口。
存档保存在浏览器当前站点，换浏览器或端口会使用不同存档。退出时关闭游戏标签，再按 Ctrl+C 关闭服务。

春水初航
蜜袋鼯·禾风在春洲醒来，开场即可移动。沿折纸风雀完成六幕引导，按 E 向松伯领取主风铃，或直接去码头扬帆。中途离开春渠，回来还能接着学。主动选择「跳过引导」后，本次旅程不再提示。青芦苇笛和船铃匙随身携带。波波会送你竹钓竿，小浪会送你羽子板。6 条邻里委托会改变途中景色。

四季航线
4800m × 4800m 的海域铺开六洲七浮岛。三座跨海长桥连接大陆，350m 千寻镜海漫道在海中大鸟居旁分岔。沿冬洲雪坡乘风滑坡，借跳台离地，穿过 18 座天风共鸣环，跟随巡天云鲤抵达 460m 四时天风圣殿。冬洲 190m 以上会凝霜，出发前可在热源旁暖身。

操作与记录
- WASD 移动，Shift 奔跑，空格跳跃。按住 W+空格巡航滑翔，A/D 转向，Shift 主动俯冲，S 拉升，J 旋尾。E 交谈、登船或上岸。
- F/R 吹笛寻秘，唤醒旋风花、横风带和山荷叶。留心 95m 内传回的风铃声。可钓鱼时 F 优先抛竿，见「！」按 F、空格或 E 提竿，寻路可用 R 召唤引路风。
- 按 Tab 翻开 4 页和纸手账。群岛旅图、邻里书信、和纸鱼拓和《四时寄声录》从开局起常驻，随时可以翻阅。按 F/R 在各地采录 14 景四时旬音，在《四时寄声录》中重听。
- 探访 24 处秘龛，收下 6 份谢礼，集齐 30 枚四时风绒露。P 打开和纸写生相机，记录 11 种生灵，导出盖章明信片。
- Esc 暂停。在「防眩晕与视野 · 舒适度」选择强效防晕或标准灵动，切换 52°、58°、64° 视野和中心稳像点。C 归正镜头，拖动环视，滚轮缩放。T 切换天光，F1 在吉卜力水粉原画、木版浮世绘套色和淡彩和纸水彩之间切换。

存档与迁移
浏览器按站点保存 shiokaze.journey.2。首次创建时只读继承 shiokaze.journey.1 的画风、音量、静音设置和鱼拓。旧版坐标会自动安全回退到春洲，重建分层探索格并保留任务进度。跨端口、跨浏览器不会自动同步。
""" % VERSION

LAUNCHER_CMD = (
    '@echo off\r\n'
    'chcp 65001 >nul\r\n'
    'cd /d "%~dp0"\r\n'
    'if not exist "%~dp0serve_release.mjs" (\r\n'
    '  echo [汐风巡礼] 未找到同目录的 serve_release.mjs。\r\n'
    '  echo 请先将整个 ZIP 压缩包「完整解压」到普通文件夹后，再双击「启动游戏.cmd」！\r\n'
    '  pause\r\n'
    '  exit /b 1\r\n'
    ')\r\n'
    'node serve_release.mjs --open\r\n'
    'if errorlevel 1 pause\r\n'
).encode('utf-8')


def contents(kind):
    if kind == 'web':
        base = ROOT / 'dist'
        for path in sorted(base.rglob('*')):
            if path.is_file():
                yield path.relative_to(base).as_posix(), path.read_bytes()
        for name in ('THIRD_PARTY_CC0_MODELS.md', 'LICENSE'):
            yield name, (ROOT / name).read_bytes()
        yield 'serve_release.mjs', (ROOT / 'scripts/serve_release.mjs').read_bytes()
        yield '启动说明.txt', INSTRUCTIONS.replace('\n', '\r\n').encode('utf-8-sig')
        yield '启动游戏.cmd', LAUNCHER_CMD
    else:
        # Historic review screenshots and milestone drafts stay in the repository.
        yield 'release/RELEASE_NOTES.md', (OUT / 'RELEASE_NOTES.md').read_bytes()
        for folder in ('src', 'public', 'scripts', 'tests'):
            for path in sorted((ROOT / folder).rglob('*')):
                rel = path.relative_to(ROOT)
                if path.is_file() and not BLOCKED.intersection(rel.parts) and path.suffix not in {'.pyc', '.log', '.tmp'}:
                    yield rel.as_posix(), path.read_bytes()
        for name in ('index.html', 'package.json', 'package-lock.json', 'tsconfig.json', 'vite.config.ts',
                     'vitest.config.ts', 'README.md', 'LICENSE', '.gitignore', 'THIRD_PARTY_CC0_MODELS.md', '.gitattributes'):
            if name == '.gitattributes' and not (ROOT / name).is_file():
                continue
            yield name, (ROOT / name).read_bytes()


def verify(kind):
    with zipfile.ZipFile(ARCHIVES[kind]) as archive:
        names = archive.namelist()
        assert len(names) == len(set(names))
        assert sum(name.endswith('.glb') for name in names) == 10
        assert 'index.html' in names
        prefix = 'models/' if kind == 'web' else 'public/models/'
        assert prefix + 'sanctuary.glb' in names
        for model in (ROOT / 'public/models').glob('*.glb'):
            assert archive.read(prefix + model.name) == model.read_bytes(), model.name
        assert archive.read(prefix + 'gouache_atlas.png') == (ROOT / 'public/models/gouache_atlas.png').read_bytes(), 'gouache_atlas.png'
        assert not any(BLOCKED.intersection(Path(name).parts) for name in names
                       if name != 'release/RELEASE_NOTES.md')
        expected = set()
        for name, data in contents(kind):
            assert archive.read(name) == data, name
            expected.add(name)
        assert set(names) == expected
        print(kind, len(names), 'entries, 10 GLBs + gouache atlas, all files byte-verified')


def checksums():
    lines = []
    for path in ARCHIVES.values():
        with path.open('rb') as stream:
            lines.append(hashlib.file_digest(stream, 'sha256').hexdigest() + '  ' + path.name + '\n')
    return ''.join(lines)


if __name__ == '__main__':
    command, = sys.argv[1:]
    if command == 'verify':
        for kind in ARCHIVES:
            verify(kind)
        assert checksums() == (OUT / 'SHA256SUMS.txt').read_text('ascii')
        print(checksums())
    else:
        if command not in ARCHIVES:
            raise SystemExit('Usage: python scripts/package_release.py web|source|verify')
        OUT.mkdir(exist_ok=True)
        with zipfile.ZipFile(ARCHIVES[command], 'w') as archive:
            for key, block in contents(command):
                archive.writestr(zipfile.ZipInfo(key, (2026, 12, 28, 0, 0, 0)), block, zipfile.ZIP_DEFLATED, 9)
        verify(command)
        if command == 'source':
            verify('web')
            sums = OUT / 'SHA256SUMS.txt'
            sums.unlink(missing_ok=True)
            sums.write_bytes(checksums().encode('ascii'))
