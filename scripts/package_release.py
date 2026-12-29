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
请先将压缩包完整解压到普通文件夹（切勿在压缩软件预览窗口内直接双击运行）。
需要 Node.js 24 和支持 WebGL 2 的桌面浏览器，无需 npm install。
Windows 双击「启动游戏.cmd」可自动打开浏览器。请保留服务窗口。
也可以在本目录的终端输入 node serve_release.mjs
随后访问 http://127.0.0.1:5280/ 。直接打开 index.html 无法正常加载模型。
若 5280 端口被占用，服务会自动顺延至 5281-5290 空闲端口并打印提示；也可输入 node serve_release.mjs 5291 指定端口。
存档保存在浏览器当前站点，换浏览器或端口会使用不同存档。退出时关闭游戏标签，再按 Ctrl+C 关闭服务。

蜜袋鼯·禾风的五倍四季群岛覆盖 1100m × 1100m。按 E 与松伯交谈，领主风铃与船铃匙。
沿着溪水，从高山涌泉岩窟经五级飞瀑走到西峡入海口。本岛有 5 处悬崖攀爬捷径，第六处在红叶岚岛。
五岛上有 16 位岛民与旅人，散落与馈赠共 15 枚风绒灯果、8 座水彩写生画架与 6 处声波唤醒的山荷叶高弹台。
把栗婶的朝露茶篓捎给茶婶，再带着头道新茶去樱见汤岛泡足汤；在飞瀑岩龛还能拾到三十年前的油布旧明信片。
到白鸥灯台岛看青铜远望镜，到红叶岚岛听风铃廊，再循着白垩风车塔的帆翼去鸣砂东岛找第九枚风绒灯果。
近看脚边的草苔，水彩晕染来自随游戏提供的 2048 × 1024 手绘水粉图集 gouache_atlas.png。
F1 可在「吉卜力水粉原画」「木版浮世绘套色」「淡彩和纸水彩」3 种原生 1× 日系画风间实时切换。
四大工具逐步获赠。小浪送羽子板，波波送竹钓竿，茶婶或阿澈送青芦苇笛；还可挑战青岚扬帆乘风赛与云海掠浪长翔。
6 条邻里委托会改变岛上风景，180m 云顶天风台挂铃时最多能听到七声部合奏。
随时按 R 可召唤引路风指明方向，并在 12 处海岛风物点采录旬音记入《夏云寄声录》；领笛后按 R 还能唤醒旋风花、横风带与山荷叶。
旅途中可领悟三大自然法则：流云积云暖柱、贴海 1.8 米内的掠海气垫滑行，以及星宵夜萤共鸣。
WASD 移动，地面按 Shift 奔跑。空格跳跃，按住 W+空格巡航滑翔，A/D 转向，Shift 主动俯冲，S 拉升（优先于俯冲），J 旋尾。
加速时，禾风从前倾小跑转为四足弹跳奔跑。攀岩时对角伸爪、尾巴随重心摆动，浮水时身体舒展成流线，身后溅起浪花。
左上角常驻风绒体力读数。攀岩或旋尾时，留意身旁的环形体力轮，回满后它会渐隐。
挂铃后沿五枚金环盘旋滑翔回汐见港。E 互动、登船或上岸，F 抛竿，见「！」按 F、空格或 E 提竿。
按 P 开启和纸写生相机，自由取景、切换画风并盖朱印导出 PNG 明信片；按 C 镜头归正，兼容标准手柄即插即用。
Tab 翻开 4 页和纸手账，内有群岛旅图（可固定引路风目标与穿戴 4 件纪念装扮）、邻里书信与自然法则、和纸鱼拓及夏云寄声录。方向键翻页，Esc 返回或暂停。
新旅程的旅图只标出汐风本岛。每登上一座外岛，旅图就会添上它的名字。
菜单和对话用 Tab 或 Shift+Tab 移动焦点，T 切天光，F1 切画风。拖动鼠标环视，滚轮调整远近。
进度写入 shiokaze.journey.2。首次建立时只读继承 v1 的 shiokaze.journey.1 画风、音量、静音设置和鱼拓，保留原档。
继续已有的 v2 旅程时，旧版地图坐标会自动安全回退到附近已到访的外岛码头或汐见港，保留工具和故事进度。
切后台或退出时记住探索格和最近安全位置。看到另一标签页已更新的提示时，请刷新本页。
""" % VERSION

LAUNCHER_CMD = (
    '@echo off\r\n'
    'chcp 65001 >nul\r\n'
    'cd /d "%~dp0"\r\n'
    'if not exist "%~dp0serve_release.mjs" (\r\n'
    '  echo [汐风风铃群岛] 未找到同目录的 serve_release.mjs。\r\n'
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
                     'vitest.config.ts', 'README.md', 'LICENSE', '.gitignore'):
            yield name, (ROOT / name).read_bytes()


def verify(kind):
    with zipfile.ZipFile(ARCHIVES[kind]) as archive:
        names = archive.namelist()
        assert len(names) == len(set(names))
        assert sum(name.endswith('.glb') for name in names) == 9
        assert 'index.html' in names
        prefix = 'models/' if kind == 'web' else 'public/models/'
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
        print(kind, len(names), 'entries, 9 GLBs + gouache atlas, all files byte-verified')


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
