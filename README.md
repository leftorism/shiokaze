# 汐风巡礼：四时风神之庭 v3.1.0

[![在线游玩](https://img.shields.io/badge/%E5%9C%A8%E7%BA%BF%E7%9B%B4%E7%8E%A9-GitHub_Pages-2ea44f)](https://leftorism.github.io/shiokaze/)
[![MIT License](https://img.shields.io/badge/License-MIT-f59f00)](./LICENSE)
[![LINUX DO](https://img.shields.io/badge/LINUX_DO-%E7%A4%BE%E5%8C%BA%E8%AE%A4%E5%8F%AF%E4%B8%8E%E5%8F%8B%E9%93%BE-1c7ed6)](https://linux.do/)

- **浏览器直接游玩（无需下载安装）**：https://leftorism.github.io/shiokaze/
- **社区认可与友链**：感谢 [LINUX DO 社区](https://linux.do/)（真诚、友善、团结、专业，共建你我引以为荣之社区）佬友们的试玩反馈与支持。

## 春水初航
蜜袋鼯·禾风在春洲醒来，开场即可移动。沿折纸风雀完成六幕引导，按 E 向松伯领取主风铃，或直接去码头扬帆。中途离开春渠，回来还能接着学。主动选择「跳过引导」后，本次旅程不再提示。青芦苇笛和船铃匙随身携带。波波会送你竹钓竿，小浪会送你羽子板。6 条邻里委托会改变途中景色。

## 四季航线
4800m × 4800m 的海域铺开六洲七浮岛。三座跨海长桥连接大陆，350m 千寻镜海漫道在海中大鸟居旁分岔。沿冬洲雪坡乘风滑坡，借跳台离地，穿过 18 座天风共鸣环，跟随巡天云鲤抵达 460m 四时天风圣殿。冬洲 190m 以上会凝霜，出发前可在热源旁暖身。

## 操作与记录

- WASD 移动，Shift 奔跑，空格跳跃。按住 W+空格巡航滑翔，A/D 转向，Shift 主动俯冲，S 拉升，J 旋尾。E 交谈、登船或上岸。
- F/R 吹笛寻秘，唤醒旋风花、横风带和山荷叶。留心 95m 内传回的风铃声。可钓鱼时 F 优先抛竿，见「！」按 F、空格或 E 提竿，寻路可用 R 召唤引路风。
- 按 Tab 翻开 4 页和纸手账。群岛旅图、邻里书信、和纸鱼拓和《四时寄声录》从开局起常驻，随时可以翻阅。按 F/R 在各地采录 14 景四时旬音，在《四时寄声录》中重听。
- 探访 24 处秘龛，收下 6 份谢礼，集齐 30 枚四时风绒露。P 打开和纸写生相机，记录 11 种生灵，导出盖章明信片。
- Esc 暂停。在「防眩晕与视野 · 舒适度」选择强效防晕或标准灵动，切换 52°、58°、64° 视野和中心稳像点。C 归正镜头，拖动环视，滚轮缩放。T 切换天光，F1 在吉卜力水粉原画、木版浮世绘套色和淡彩和纸水彩之间切换。

## 存档与迁移
浏览器按站点保存 shiokaze.journey.2。首次创建时只读继承 shiokaze.journey.1 的画风、音量、静音设置和鱼拓。旧版坐标会自动安全回退到春洲，重建分层探索格并保留任务进度。跨端口、跨浏览器不会自动同步。

## 下载与启动

- [shiokaze-3.1.0-web.zip](./release/shiokaze-3.1.0-web.zip) 可解压后直接使用，无需安装项目依赖。准备 Node.js 24 和支持 WebGL 2 的浏览器。Windows 双击「启动游戏.cmd」，其他平台在解压目录运行 `node serve_release.mjs`，然后打开终端打印的地址。默认使用 http://127.0.0.1:5280/ 。请勿直接双击 HTML 文件。
- [shiokaze-3.1.0-source.zip](./release/shiokaze-3.1.0-source.zip) 包含源码、模型、测试和构建脚本。校验文件见 [SHA256SUMS.txt](./release/SHA256SUMS.txt)。

## 本地开发

用 Node.js 24、npm 和 Python 3.11 或更高版本，在项目根目录运行 `npm ci` 和 `npm run dev`。发行测试会直接解压并比对当前构建产物。首次运行或修改源码后，按以下顺序更新两份归档再运行全套测试。

```sh
npx tsc --noEmit
node scripts/build_models.mjs --check
npm run build
python scripts/package_release.py web
python scripts/package_release.py source
python scripts/package_release.py verify
npx vitest run
```

## 许可与致谢

项目代码按 [MIT](./LICENSE) 许可发布。感谢 [Poly Haven](https://polyhaven.com/models) 提供 CC0 模型。各项素材来源及处理记录见 [第三方 CC0 模型清单](./THIRD_PARTY_CC0_MODELS.md)。十套 GLB 库与 2048 × 1024 水粉图集 `gouache_atlas.png` 已随游戏提供。
