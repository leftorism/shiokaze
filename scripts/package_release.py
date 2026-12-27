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
INSTRUCTIONS = """汐风风铃群岛：夏云寄声 v%s
请先完整解压。需要 Node.js 24 和支持 WebGL 2 的桌面浏览器，无需 npm install。
Windows 双击「启动游戏.cmd」可自动打开浏览器。请保留服务窗口。
也可以在本目录的终端输入 node serve_release.mjs
随后访问 http://127.0.0.1:5280/ 。直接打开 index.html 无法正常加载模型。
若端口被占用，输入 node serve_release.mjs 5281 再打开 http://127.0.0.1:5281/
存档保存在浏览器当前站点，换浏览器或端口会使用不同存档。退出时关闭游戏标签，再按 Ctrl+C 关闭服务。

WASD 移动，Shift 奔跑，拖动鼠标环视。空格跳跃，长按滑翔，J 旋尾。
E 对话、登船或互动，R 吹笛。Tab 手账，Esc 暂停、返回或收竿，F1 切画风。
T 切天光，面朝水面按 F 抛竿，见「！」后按 F、空格或 E 提竿。
P 摄影，Q 摆姿势，F 换画框，Enter 印制 PNG。手账里还有博物、藏宝、鱼拓和御朱印提示。
""" % VERSION


def contents(kind):
    if kind == 'web':
        base = ROOT / 'dist'
        for path in sorted(base.rglob('*')):
            if path.is_file():
                yield path.relative_to(base).as_posix(), path.read_bytes()
        yield 'serve_release.mjs', (ROOT / 'scripts/serve_release.mjs').read_bytes()
        yield '启动说明.txt', INSTRUCTIONS.replace('\n', '\r\n').encode('utf-8-sig')
        yield '启动游戏.cmd', b'@echo off\r\ncd /d "%~dp0"\r\nnode serve_release.mjs --open\r\nif errorlevel 1 pause\r\n'
    else:
        for folder in ('src', 'public', 'scripts', 'tests', 'docs'):
            for path in sorted((ROOT / folder).rglob('*')):
                rel = path.relative_to(ROOT)
                if path.is_file() and not BLOCKED.intersection(rel.parts) and path.suffix not in {'.pyc', '.log', '.tmp'}:
                    yield rel.as_posix(), path.read_bytes()
        for name in ('index.html', 'package.json', 'package-lock.json', 'tsconfig.json', 'vite.config.ts',
                     'vitest.config.ts', 'README.md', '.gitignore'):
            yield name, (ROOT / name).read_bytes()


def verify(kind):
    with zipfile.ZipFile(ARCHIVES[kind]) as archive:
        names = archive.namelist()
        assert len(names) == len(set(names))
        assert sum(name.endswith('.glb') for name in names) == 9
        assert 'index.html' in names
        assert not any(BLOCKED.intersection(Path(name).parts) for name in names)
        expected = set()
        for name, data in contents(kind):
            assert archive.read(name) == data, name
            expected.add(name)
        assert set(names) == expected
        print(kind, len(names), 'entries, 9 GLBs, all files byte-verified')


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
            (OUT / 'SHA256SUMS.txt').write_text(checksums(), 'ascii', newline='\n')
