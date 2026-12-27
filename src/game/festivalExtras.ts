import * as THREE from 'three'
import { anchor, buildings, easels, ground, sources, walkingSurface, windSites } from '../world/islandLayout'
import { clamp, distance, terrainHeight, type Position } from '../world/islandTerrain'
import type { Candidate, Expedition } from './expedition'

// All clocks in this module take elapsed seconds. No global RAF or input listeners on import.
export function fireworksEnabled(phase: string, fullResonance = false) {
  return phase === 'night' || (fullResonance && (phase === 'dusk' || phase === 'evening' || phase === 'sunset'))
}

const program = [
  { kind: 'chrysanthemum', x: -56, y: 128, z: 123, outer: 0xff7669, inner: 0xffed94 },
  { kind: 'willow', x: 66, y: 144, z: 139, outer: 0xffbc58, inner: 0xfff7c0 },
  { kind: 'peony', x: 9, y: 93, z: 217, outer: 0xbe94ff, inner: 0x68ffda },
  { kind: 'chrysanthemum', x: -93, y: 97, z: 209, outer: 0x75daff, inner: 0xfff6db },
  { kind: 'peony', x: 88, y: 90, z: 208, outer: 0xff87ad, inner: 0xffdb67 },
  { kind: 'willow', x: -34, y: 122, z: 223, outer: 0xff9254, inner: 0xfff0a6 },
] as const
export type FireworkBurst = typeof program[number]
export type BurstListener = (burst: FireworkBurst) => void
const liftTime = 1.65, interval = 2.85, fadeTime = 3.85
const gold = new THREE.Color(0xffce75), pearl = new THREE.Color(0xfff5cd)

// Precompute a spherical shell. Peonies have a second, delayed heart. The willow
// sends a fan up first, so its longer trails fall like branches over the water.
function planShell(burst: FireworkBurst) {
  const willow = burst.kind === 'willow', peony = burst.kind === 'peony'
  const outer = new THREE.Color(burst.outer), inner = new THREE.Color(burst.inner)
  const stars = Array.from({ length: peony ? 144 : 108 }, (_, i) => {
    const heart = peony && i >= 100
    const n = heart ? i - 100 : i
    const u = (n + .5) / (peony ? heart ? 44 : 100 : 108)
    const y = willow ? .12 + u * .86 : 1 - 2 * u
    const angle = n * 2.39996323 + (heart ? .7 : 0)
    const speed = (heart ? 11 : willow ? 19 : 24) * (1 + .045 * Math.sin(n * 41))
    const radial = Math.sqrt(1 - y * y) * speed
    return { vx: radial * Math.cos(angle), vy: y * speed, vz: radial * Math.sin(angle),
      delay: heart ? .18 : 0, life: (willow ? 3.48 : 2.44) + .25 * Math.sin(i * 7),
      ink: heart || (!peony && i % 6 === 0) ? inner : outer }
  })
  return { burst, willow, stars, outer, inner }
}

export function createFireworksShow(scene: THREE.Scene, onBurst?: BurstListener) {
  const shells = program.map(planShell)
  // At most two overlapping shells, including six samples along each spark.
  const geometry = new THREE.PlaneGeometry()
  const material = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false,
    // A camera-facing quad. The third scale stores opacity, not world depth.
    vertexShader: `
      varying vec2 offset;
      varying vec4 ink;
      void main() {
        offset = uv * 2.0 - 1.0;
        ink = vec4(instanceColor, instanceMatrix[2].z);
        vec4 center = modelViewMatrix * instanceMatrix[3];
        center.xy += position.xy * vec2(instanceMatrix[0].x, instanceMatrix[1].y);
        gl_Position = projectionMatrix * center;
      }`,
    fragmentShader: `
      varying vec2 offset;
      varying vec4 ink;
      void main() {
        float r = dot(offset, offset);
        float a = max(0.0, 1.0 - r);
        gl_FragColor = vec4(ink.rgb, ink.a * a * a * (0.38 + 0.62 * exp(-8.0 * r)));
        #include <colorspace_fragment>
      }`,
  })
  const particles = new THREE.InstancedMesh(geometry, material, 2 * (144 * 6 + 24))
  particles.name = '听澜祭 · 海上花火'
  particles.instanceMatrix.setUsage(THREE.DynamicDrawUsage)
  particles.setColorAt(0, pearl)
  particles.instanceColor!.setUsage(THREE.DynamicDrawUsage)
  particles.count = 0
  particles.frustumCulled = false
  particles.visible = false
  particles.renderOrder = 5
  scene.add(particles)

  const matrix = new THREE.Matrix4(), point = new THREE.Vector3()
  let elapsed = 0, lastBurst = -1, next = 0, disposed = false
  const live: FireworkBurst[] = []
  function dot(x: number, y: number, z: number, width: number, height: number, ink: THREE.Color, alpha: number) {
    const i = particles.count++
    particles.setMatrixAt(i, matrix.makeScale(width, height, alpha).setPosition(x, y, z))
    particles.setColorAt(i, ink)
  }
  function draw(shell: typeof shells[number], time: number) {
    const { burst, stars, willow, outer, inner } = shell
    const { x, y, z } = burst
    const age = time - liftTime
    if (age < 0) {
      for (let i = 0; i < 20; i++) {
        const t = (time - i * .022) / liftTime
        if (t < 0) break
        const k = 1 - i / 20
        dot(x + Math.sin(t * Math.PI) * 2.2, 1 + (y - 1) * t * (1.35 - .35 * t), z,
          i ? 1.22 * k : 2.8, i ? 3.1 * k : 3.8, i ? gold : pearl, k * k)
      }
      return
    }
    live.push(burst)
    const glow = (1 - age / fadeTime) ** 2
    dot(x, y, z, 72 + age * 26, 72 + age * 26, outer, glow * .39)
    dot(x, y, z, 24, 24, inner, Math.exp(-age * 5))
    for (let i = 0; i < 16; i++) {
      const wave = Math.sin(i * 31 + age * 4)
      dot(x + wave * 1.8, .52 + wave * .14, z + (i - 8) * 2.1,
        7 + (wave + 1) * 5, 1.2, outer, glow * (.18 + wave * .08))
    }
    for (let i = 0; i < stars.length; i++) {
      const star = stars[i]
      for (let j = 0; j < 6; j++) {
        const t = age - star.delay - j * (willow ? .095 : .052)
        if (t < 0) break
        if (t >= star.life) continue
        const reach = (1 - Math.exp(-.78 * t)) / .78
        const energy = Math.min(1, (star.life - t) * 1.6) * (1 - j / 6)
        const size = (j ? 1.9 : 3.1) * (.4 + energy * .6)
        dot(x + star.vx * reach + .42 * t * t, y + star.vy * reach - (willow ? 4.1 : 2.5) * t * t,
          z + star.vz * reach, size, size * (willow && j ? 1.65 : 1),
          !j && t < .23 ? pearl : star.ink, energy * (.86 + .14 * Math.sin(i * 7 + t * 16)))
      }
    }
  }
  function clear() {
    next = elapsed = particles.count = live.length = 0
    lastBurst = -1
    particles.visible = false
  }
  function update(dt: number, phase: string, fullResonance = false) {
    if (disposed) return
    if (!fireworksEnabled(phase, fullResonance)) { clear(); return }
    if (!Number.isFinite(dt) || dt < 0) return
    // Skip missed salvos after a suspended tab, never queue a backlog of sounds.
    elapsed += Math.min(dt, interval * program.length)
    next = Math.floor(elapsed / interval)
    particles.count = live.length = 0
    for (let i = Math.max(0, next - 1); i <= next; i++) {
      const time = elapsed - i * interval
      if (time >= liftTime + fadeTime) continue
      const shell = shells[i % shells.length]
      draw(shell, time)
      if (time >= liftTime && i > lastBurst) {
        lastBurst = i
        if (time < liftTime + interval) onBurst?.(shell.burst)
      }
    }
    particles.visible = particles.count > 0
    particles.instanceMatrix.needsUpdate = true
    particles.instanceColor!.needsUpdate = true
  }
  const eye = new THREE.Vector3()
  function visibleFrom(camera: THREE.Camera) {
    if (!live.length) return false
    camera.getWorldPosition(eye)
    return live.some(({ x, y, z }) => {
      point.set(x, y, z).project(camera)
      if (Math.abs(point.x) > 1 || Math.abs(point.y) > 1 || Math.abs(point.z) > 1) return false
      const steps = Math.ceil(Math.hypot(x - eye.x, z - eye.z) * 2)
      for (let i = 1; i < steps; i++) {
        const t = i / steps
        const ground = terrainHeight(eye.x + (x - eye.x) * t, eye.z + (z - eye.z) * t)
        if (ground > eye.y + (y - eye.y) * t) return false
      }
      return true
    })
  }
  function dispose() {
    if (disposed) return
    disposed = true
    clear()
    scene.remove(particles)
    particles.dispose()
    geometry.dispose()
    material.dispose()
  }
  return { particles, update, visibleFrom, dispose,
    get active() { return particles.visible }, get bursting() { return live.length > 0 } }
}

// Six invitations on each shore. The two tea notes are deliberately an ocean apart.
export const EMA_RACKS = [
  { id: 'summit', name: '天风神乐台', ...anchor(-4.65, -35.85), yaw: 0 },
  { id: 'shrine', name: '红叶岚岛古祠', ...anchor(140.65, 110.8), yaw: -Math.PI / 2 },
] as const
export type EmaRackId = typeof EMA_RACKS[number]['id']
export const EMA_PLAQUES = [
  { id: 'oar', rack: 'summit', author: '松伯', mark: '桨', detail: '木纹里嵌着一点蓝漆',
    text: '十七岁那年，我划船去送第一封信。逆潮划了半日，回头还看得清邮局的钟。愿那只替我叼走半块饭团的鸥，今年也认得我。' },
  { id: 'brim', rack: 'summit', author: '小浪', mark: '夏', detail: '帽绳打了十八个小结',
    text: '想赢一顶新草帽！旧的有个洞，第十八拍太阳就从那里钻进来。等赢到了，把旧的倒过来，给场边的小麻雀当窝。' },
  { id: 'pencil', rack: 'summit', author: '墨墨', mark: '雲', detail: '最下面有一道摇摇晃晃的银线',
    text: '今天把脚伸出了见晴台。手还在抖，就顺着它画下去，第一笔云海居然有了浪。愿明天也能坐在今天这个位置。' },
  { id: 'tea', rack: 'summit', author: '茶婶', mark: '茶', detail: '红绳上穿着一截焙茶梗',
    text: '跟阿云约好，等茶树高过红伞，就歇一天去泡汤。年年都把树剪矮了。今年，求风把伞吹低一点吧。' },
  { id: 'wheel', rack: 'summit', author: '阿澈', mark: '輪', detail: '背面是六个大小不一的圆',
    text: '愿水车今晚少转一圈。我在第六只竹环上系了铃，想听清禾风飞过时，是风先响，还是铃先响。' },
  { id: 'sunflower', rack: 'summit', author: '花音', mark: '葵', detail: '角落粘着金色的花粉',
    text: '我把最后一粒葵花籽埋在路牌背后。愿明年看不懂字的小旅客，也知道该朝哪边走。' },
  { id: 'cup', rack: 'shrine', author: '云婆婆', mark: '湯', detail: '一片樱花压在茶渍里',
    text: '阿茶，旧红伞的柄是能拧短的，我知道。愿你今年空着两只手来。炉上那壶水，从咱们扎辫子时就等着了。' },
  { id: 'camp', rack: 'shrine', author: '黑猫黑泽', mark: '炊', detail: '右下角有四枚小爪印',
    text: '环岛露营食谱第三页：饭团两面烤黄，抹味噌，撒海苔。愿明晚也有人循着香味来。一个人的火，老是要拨到很晚。' },
  { id: 'glass', rack: 'shrine', author: '璃音', mark: '鈴', detail: '迎光能看到一块淡蓝色玻璃',
    text: '第八片海硝子透出来的光，正好够照亮门槛。愿夜里回家的人，掏钥匙的时候少摸一个口袋。' },
  { id: 'beacon', rack: 'shrine', author: '五郎', mark: '燈', detail: '字迹每隔几行就淡下去一次',
    text: '灯扫过海峡一趟，刚好写七个字。愿今晚那条晚归的小船，也一明一暗地，给我回一句。' },
  { id: 'bento', rack: 'shrine', author: '栗丸', mark: '米', detail: '竹叶折成了一只小狐狸',
    text: '豆豆说他不饿，尾巴却一直在饭盒旁边扫。愿明天我能记得，把第三个饭团也捏成他喜欢的三角形。' },
  { id: 'bottle', rack: 'shrine', author: '波波', mark: '潮', detail: '木牌边缘画着一小段虚线',
    text: '从前把宝藏埋得太好，自己也找不到。愿捡到瓶子的人在地图背面添一笔，画下他停下来吃西瓜的地方。' },
] as const
export const EMA_WISHES = [
  { id: 'return', text: '愿每一封绕了远路的信，都赶得上晚饭。' },
  { id: 'courage', text: '愿明天的我，敢把脚尖再往云外挪一点。' },
  { id: 'company', text: '愿明年听花火时，长椅另一头也坐着人。' },
  { id: 'rest', text: '愿忙着给别人送夏天的我，也有一个午睡的下午。' },
] as const
export type EmaWishId = typeof EMA_WISHES[number]['id']
export interface HangingWish { readonly rack: EmaRackId; readonly wish: EmaWishId }

// These observations belong to the host's boat, wildlife, fishing and almanac
// systems. Supply distinct entries, never a lifetime catch/interaction count.
export interface FestivalObservations {
  sailing?: boolean
  bathingWithCapybara?: boolean
  poemCount?: number
  fishCount?: number
  almanacCount?: number
}
export interface RallyState extends FestivalObservations {
  player?: Position & { settled: boolean; mode?: string; capacity?: number; awake?: ReadonlySet<string> }
  bestRally?: number
  bestFlight?: number
  bestRegatta?: number
  bestSkyglide?: number
  rewards?: ReadonlySet<string>
  mailDelivered?: ReadonlySet<string>
  postcards?: ReadonlySet<string>
  summitPlayed?: boolean
  fullResonance?: boolean
  phase?: string
  watchingFireworks?: boolean
  readPlaques?: ReadonlySet<string>
  wish?: HangingWish
  photoTaken?: boolean
}

function enough(value: number | undefined, target: number) {
  return value !== undefined && Number.isSafeInteger(value) && value >= target
}
function finished(time: number | undefined) {
  return time !== undefined && Number.isFinite(time) && time > 0
}
function drying({ player }: RallyState) {
  if (player?.mode !== 'glide' || player.settled) return false
  return sources.some(source => {
    const up = player.y - source.y
    return source.height > 4 && up > 0 && up <= source.height &&
      Math.hypot(player.x - source.x - up * .23, player.z - source.z) <= source.radius
  })
}
function lighthouse({ player }: RallyState) {
  return !!player?.settled && distance(player, buildings.lighthouse) <= 1.84 &&
    Math.abs(player.y - walkingSurface(player.x, player.z)) <= .15
}

function seal<Id extends string>(id: Id, title: string, glyph: string, hint: string, haiku: string,
  motif: string, test: (state: Readonly<RallyState>) => boolean) {
  const svg = `<svg viewBox="0 0 88 88" width="88" height="88" role="img" aria-label="${title}御朱印"
    xmlns="http://www.w3.org/2000/svg" fill="none" stroke="#b63723" stroke-linecap="round" stroke-linejoin="round">
    <rect x="5" y="5" width="78" height="78" rx="15" stroke-width="3.8" stroke-dasharray="91 1 48 2 67 1"/>
    <rect x="10" y="10" width="68" height="68" rx="11" stroke-width="1.6"/>
    <path stroke-width="3.3" d="${motif}"/>
    <path d="M16 61h6m44 0h6M18 66h4m44 0h4" stroke-width="2"/>
    <text x="44" y="71" stroke="none" fill="#b63723" font-size="18" font-weight="bold" text-anchor="middle" font-family="KaiTi, STKaiti, serif">${glyph}</text>
  </svg>`
  return { id, title, hint, haiku, svg, test }
}

export const STAMP_RALLY_24 = [
  seal('sail', '初次扬帆出海', '初帆', '离岸，让帆吃饱风', '松开缆绳／一角白云先走／港口小了',
    'M20 40h48l-9 9H29ZM42 36V15L24 36ZM48 19v17h15Z', s => s.sailing === true),
  seal('sun', '木漏日空中晒翼', '晴羽', '在杉林的金色光柱里飞一会儿', '杉叶漏金／披风兜着太阳／露珠先落',
    'M43 43Q28 45 19 25q22 0 24 18Q49 24 69 25Q61 46 43 43ZM44 15v9M30 17l4 5M58 17l-4 5M44 43v6', drying),
  seal('tower', '登临白鸥孤塔', '白鷗', '在灯台顶上站稳脚跟', '海到天边／只比我高一寸／白鸥飞过',
    'M26 49h36M32 48l5-19h14l5 19M32 28h24L44 16ZM21 19l8 3m30 0 8-3M39 37h10', lighthouse),
  seal('bath', '与水豚同泡樱汤', '櫻湯', '和水豚一起入汤', '一池春水／花瓣停在鼻尖／一同闭眼',
    'M17 44q7 6 14 0t14 0t14 0t12 0M25 41q1-17 19-17t19 17M27 30l-3-8 9 3m22 0 9-3-3 8M35 35h2m14 0h2M43 38h2',
    s => s.bathingWithCapybara === true),
  seal('rally', '羽子板十八连击', '十八', '和小浪连拍十八下', '晚霞一拍／帽檐下数到几／又是夏天',
    'M23 45l10-10-7-8 13-12 13 13-12 13-7-6M56 32l8-11m-8 11 11-4m-11 4 1-13M51 37a4 4 0 1 0 8 0a4 4 0 1 0-8 0',
    s => enough(s.bestRally, 18)),
  seal('mill', '竹溪六环', '竹風', '飞完阿澈的试飞航线', '竹圈轻响／水车转过身来／送我到海',
    'M19 33a15 15 0 1 0 30 0a15 15 0 1 0-30 0M38 33a12 12 0 1 0 24 0a12 12 0 1 0-24 0M46 33h24l-5-5',
    s => finished(s.bestFlight)),
  seal('regatta', '青岚逐浪', '青嵐', '完成一趟海峡帆船赛', '浪追红标／风把起点的旗／送到终点',
    'M22 46V17q12-6 22 0t21 0v18q-11 6-21 0t-22 0M23 26q12-6 21 0t21 0M44 17v18M33 15v18m22-13v18',
    s => finished(s.bestRegatta)),
  seal('skyglide', '樱岚跨海滑翔', '渡空', '随八圈木漏日抵达彼岸', '风里的桥／不见一枚木钉／落满樱花',
    'M16 26l28-9 28 9-28 22ZM16 26l28 8 28-8M44 17v31M23 42l-5 5m47-5 5 5',
    s => finished(s.bestSkyglide)),
  seal('mail', '两封平安信', '寄聲', '把松伯的两封信都送到', '隔海两家／今日拆开同一／小片晴空',
    'M20 18h48v30H20ZM20 18l24 19 24-19M20 48l16-16m16 0 16 16',
    s => !!s.mailDelivered?.has('墨墨') && s.mailDelivered.has('云婆婆')),
  seal('sketch', '墨墨的第一笔云', '雲筆', '翻开写生帖给墨墨看', '铅笔发颤／画纸最边沿处／云有了浪',
    'M21 45q-7-10 6-13 0-13 14-8M34 43l4-11 21-17 6 7-21 17ZM51 22l6 6M22 49h39',
    s => !!s.rewards?.has('silver-1')),
  seal('tea', '红伞下的焙茶', '茶寮', '在茶屋换到两颗灯果', '松果裂开／焙茶微微发响／山里落星',
    'M22 30h36q0 18-18 18T22 30ZM58 33q17-2 4 10h-7M33 24q-5-4 0-9m12 9q-5-4 0-9M24 49h34',
    s => !!s.rewards?.has('fruit-3') && s.rewards.has('fruit-4')),
  seal('reed', '八色琉璃灯', '聽瀾', '帮璃音修好彩玻风灯', '夜色浸透／八个小小海湾／同住一盏',
    'M44 15l20 10-6 18-14 6-14-6-6-18ZM24 25h40M30 43h28M44 15l-8 10 8 24 8-24Z',
    s => !!s.rewards?.has('reed')),
  seal('album', '六景写生帖', '六景', '在六处画架前留下水彩', '画纸未干／合上六处远方／掌心有潮',
    'M18 18h52v30H18ZM19 44l14-12 9 8 11-13 17 17M29 25a3 3 0 1 0 6 0a3 3 0 1 0-6 0',
    s => easels.every(site => s.postcards?.has(site.name))),
  seal('wind', '十一道风的名字', '風路', '唤醒八朵旋风花与三串风铃', '沿途的花／一朵接着一朵／替风指路',
    'M18 28h32q14 0 9-9t-11 2M26 35h35q13 0 5 9t-10-1M18 42h20q8 0 4 7',
    s => windSites.every(site => s.player?.awake?.has(site.id))),
  seal('summit', '天风初奏', '神樂', '在神乐台吹响苇笛', '山高一笛／余音歇脚之处／正是云端',
    'M17 17q27 6 54 0M21 26h46M29 20v28m30-28v28M44 21v11l-5 5h10l-5-5M44 40v7',
    s => s.summitPlayed === true || s.fullResonance === true),
  seal('resonance', '四岛风铃大共鸣', '四音', '归还古铜音簧，让四岛合奏', '最后一声／从四个方向来／落在耳边',
    'M28 36q3-18 16-18t16 18ZM44 15v3m0 18v13M36 44l8 5 8-5M21 24q-8 8 0 16m46-16q8 8 0 16',
    s => s.fullResonance === true),
  seal('poems', '四张藏宝诗笺', '藏詩', '拾齐四张不同的诗笺', '旧纸摊开／折痕溪流一样／汇到宝箱',
    'M18 23l17-6 18 6 17-6v25l-17 6-18-6-17 6ZM35 17v25m18-19v25M40 28l8 8m0-8-8 8',
    s => enough(s.poemCount, 4)),
  seal('fish', '十景鱼拓满贯', '魚拓', '收下十种不同的鱼拓', '鱼跃回海／留一道浅墨痕／还在游动',
    'M19 33Q35 9 58 32l12-10v23L58 34Q35 56 19 33ZM31 31h1M37 23q8 10 0 20M40 22l7-6 3 10',
    s => enough(s.fishCount, 10)),
  seal('almanac', '十二风物图鉴', '風物', '记下十二样岛上风物', '翻动书页／一粒小小砂糖／原来是沙',
    'M44 49q-12-9-25-5V19q13-4 25 5 12-9 25-5v25q-13-4-25 5V24M26 27l10 2m-10 5 10 2m16-7 10-2m-10 9 10-2',
    s => enough(s.almanacCount, 12)),
  seal('fluff', '十一颗风绒圆满', '滿羽', '让风绒容量达到十一格', '衣袋鼓鼓／数来十颗灯果／还有初风',
    'M21 49l34-26M28 43Q21 19 65 16 65 44 33 43M39 35l1-11m8 5 11 2',
    s => enough(s.player?.capacity, 11)),
  seal('fireworks', '夜海仰望夏花火', '花火', '入夜后，让一朵花火落进视野', '烟花散尽／海上还有一朵／摇到脚边',
    'M44 22v-8m0 22v12M36 29H24m28 0h12M38 23l-7-7m19 7 7-7M38 35l-8 8m20-8 8 8M18 48q6-5 12 0m28 0q6-5 12 0',
    s => s.phase === 'night' && s.watchingFireworks === true),
  seal('neighbors', '十二声悄悄话', '結緣', '读过两座架上的十二枚绘马', '一串木牌／风替沉默的人／轻轻叩门',
    'M17 27l16-10 16 10v18H17ZM39 20l15-5 16 11v19H55V27ZM28 34l5 5 9-9',
    s => EMA_PLAQUES.every(p => s.readPlaques?.has(p.id))),
  seal('wish', '禾风的夏祭心愿', '祈願', '系上自己的朱印绘马', '打一个结／把明年的夏天／留在檐下',
    'M22 31l22-12 22 12v17H22ZM44 27Q20 12 39 15l5 8 5-8q19-3-5 12ZM34 37h20m-10-5v11',
    s => EMA_WISHES.some(w => w.id === s.wish?.wish) && EMA_RACKS.some(r => r.id === s.wish?.rack)),
  seal('photo', '汐風郵便', '留夏', '用随身暗房印一张明信片', '按下快门／浪尖那滴海水／不再落下',
    'M18 25h14l4-7h16l4 7h14v23H18ZM35 36a9 9 0 1 0 18 0a9 9 0 1 0-18 0M60 30h4',
    s => s.photoTaken === true),
] as const
export type StampId = typeof STAMP_RALLY_24[number]['id']
export function earnedStamps(state: Readonly<RallyState>): StampId[] {
  return STAMP_RALLY_24.filter(stamp => stamp.test(state)).map(stamp => stamp.id)
}

export function renderStampRally(stamps: ReadonlySet<string>) {
  const count = STAMP_RALLY_24.filter(s => stamps.has(s.id)).length
  return `<section aria-label="汐风巡礼" style="padding:1em;color:#574531;background:repeating-linear-gradient(93deg,#fcf5e3,#faf1da 7px,#fcf5e3 9px)">
    <header style="text-align:center;letter-spacing:.16em">汐风巡礼　御朱印帳　·　${count} / 24</header>
    <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,156px),1fr));gap:.65em;margin-top:1em">
    ${STAMP_RALLY_24.map((s, i) => {
      const has = stamps.has(s.id)
      return `<figure data-stamp="${s.id}" style="margin:0;padding:12px 6px;text-align:center;border:1px solid #ab805544;border-radius:4px">
        <div style="height:88px;display:grid;place-items:center;transform:rotate(${(i * 7) % 11 - 5}deg)">
        ${has ? s.svg : `<span style="border:1px dashed #ab805588;border-radius:50%;line-height:68px;width:68px;color:#987d5a">${String(i + 1).padStart(2, '0')}</span>`}</div>
        <figcaption style="margin-top:.5em;font:600 15px serif">${s.title}<small style="display:block;margin-top:.5em;font:13px/1.6 serif;color:#795f43">${has ? s.haiku.split('／').join('<br>') : s.hint}</small></figcaption></figure>`
    }).join('')}</div></section>`
}

export const FESTIVAL_SAVE_KEY = 'shiokaze.festival.1'
export function createFestivalProgress(owner?: Pick<Expedition, 'save' | 'saved'>) {
  const read = new Set<string>(), stamps = new Set<StampId>()
  let wish: HangingWish | undefined
  function restore(raw: { read?: unknown; stamps?: unknown; wish?: Partial<HangingWish> }) {
    reset()
    for (const p of EMA_PLAQUES) if (Array.isArray(raw.read) && raw.read.includes(p.id)) read.add(p.id)
    for (const s of STAMP_RALLY_24) if (Array.isArray(raw.stamps) && raw.stamps.includes(s.id)) stamps.add(s.id)
    const rack = EMA_RACKS.find(r => r.id === raw.wish?.rack)
    const choice = EMA_WISHES.find(w => w.id === raw.wish?.wish)
    if (rack && choice) wish = { rack: rack.id, wish: choice.id }
  }
  const toJSON = () => ({ read: [...read], stamps: [...stamps], wish })
  function update(state: Readonly<RallyState>, changed = false) {
    const fresh: StampId[] = []
    const snapshot = { ...state, readPlaques: read, wish }
    for (const stamp of STAMP_RALLY_24) {
      if (!stamps.has(stamp.id) && stamp.test(snapshot)) {
        stamps.add(stamp.id)
        fresh.push(stamp.id)
      }
    }
    if (changed || fresh.length) owner?.save()
    for (const id of fresh) progress.onStamp?.(id)
    return fresh
  }
  function readPlaque(id: string) {
    const plaque = EMA_PLAQUES.find(p => p.id === id)
    if (plaque && !read.has(id)) {
      read.add(id)
      update({}, true)
    }
    return plaque
  }
  function hangWish(rack: EmaRackId, choice: EmaWishId) {
    if (wish || !EMA_RACKS.some(r => r.id === rack) || !EMA_WISHES.some(w => w.id === choice)) return false
    wish = { rack, wish: choice }
    update({}, true)
    return true
  }
  function reset() {
    wish = undefined
    read.clear()
    stamps.clear()
  }
  const progress = { update, readPlaque, hangWish, reset, restore, toJSON,
    onStamp: undefined as ((id: StampId) => void) | undefined,
    get saved() { return owner?.saved ?? false }, get wish() { return wish },
    get read(): ReadonlySet<string> { return read }, get stamps(): ReadonlySet<StampId> { return stamps },
    render: () => renderStampRally(stamps) }
  return progress
}
export type FestivalProgress = ReturnType<typeof createFestivalProgress>

function disposeModel(root: THREE.Object3D) {
  const materials = new Set<THREE.Material>(), shapes = new Set<THREE.BufferGeometry>()
  root.traverse(node => {
    if (!(node instanceof THREE.Mesh)) return
    if (node instanceof THREE.InstancedMesh) node.dispose()
    shapes.add(node.geometry)
    for (const mat of Array.isArray(node.material) ? node.material : [node.material]) materials.add(mat)
  })
  for (const shape of shapes) shape.dispose()
  for (const mat of materials) {
    if (mat instanceof THREE.MeshBasicMaterial) mat.map?.dispose()
    mat.dispose()
  }
  root.removeFromParent()
}

// One transparent sheet for the brush lettering, with a separate visitor seal.
// The carved tablets and cords also work in a headless Three scene.
function brushwork(parent: THREE.Group, inscriptions: { x: number; y: number; label: string }[], visitor: boolean) {
  if (typeof document === 'undefined') return
  const canvas = document.createElement('canvas')
  canvas.width = 768
  canvas.height = 576
  const ctx = canvas.getContext('2d')
  if (!ctx) return
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  for (const { x, y, label } of inscriptions) {
    const u = 384 + x * 240, v = 576 - y * 240
    ctx.fillStyle = visitor ? '#ffedbd' : '#612f24'
    ctx.font = 'bold 48px KaiTi, STKaiti, serif'
    ctx.fillText(label, u, v + 6)
    ctx.strokeStyle = visitor ? '#ffedbd' : '#ba3621'
    ctx.lineWidth = 4
    if (visitor) ctx.strokeRect(u - 57, v - 23, 114, 58)
    else {
      ctx.strokeRect(u + 39, v + 10, 15, 18)
      ctx.fillStyle = '#ba3621'
      ctx.fillRect(u + 44, v + 14, 5, 9)
    }
  }
  const ink = new THREE.CanvasTexture(canvas)
  ink.colorSpace = THREE.SRGBColorSpace
  const writing = new THREE.Mesh(new THREE.PlaneGeometry(3.2, 2.4),
    new THREE.MeshBasicMaterial({ map: ink, alphaTest: .3, toneMapped: false }))
  writing.position.set(0, 1.2, .223)
  parent.add(writing)
}

function makeRack(site: typeof EMA_RACKS[number]) {
  const root = new THREE.Group(), visitor = new THREE.Group(), bell = new THREE.Group()
  root.name = site.name + ' · 风铃绘马架'
  root.position.set(site.x, site.y, site.z)
  root.rotation.y = site.yaw
  visitor.name = '禾风的朱印绘马'
  visitor.visible = false
  root.add(visitor, bell)
  const cedar = 0x8d4330, trim = 0xe6974b, twine = 0xb63123
  const cube = new THREE.BoxGeometry(), wood = new THREE.MeshStandardMaterial({ roughness: .85 })
  const transforms: { matrix: THREE.Matrix4; color: THREE.Color }[] = []
  const block = (x: number, y: number, z: number, w: number, h: number, d: number, color: number, angle = 0) => {
    const matrix = new THREE.Matrix4().makeRotationZ(angle).scale(new THREE.Vector3(w, h, d)).setPosition(x, y, z)
    transforms.push({ matrix, color: new THREE.Color(color) })
  }
  for (const side of [-1, 1]) {
    const foot = side * 1.55
    const floor = ground(site.x + foot * Math.cos(site.yaw), site.z - foot * Math.sin(site.yaw)) - site.y
    block(foot, (floor + 2.55) / 2, 0, .17, 2.55 - floor, .21, cedar)
    block(foot, floor + .12, 0, .38, .24, .52, 0x847e72)
    block(foot, 2.32, 0, .37, .1, .35, trim)
    block(side * .96, 2.61, 0, 2.01, .17, .81, 0x334b4d, side * .065)
    block(side * .96, 2.51, 0, 2.03, .065, .85, trim, side * .065)
  }
  for (const y of [.75, 1.48, 2.21]) block(0, y, .02, 3.44, .09, .12, cedar)
  const tablet = new THREE.Shape()
  tablet.moveTo(-.36, -.22)
  tablet.lineTo(.36, -.22)
  tablet.lineTo(.36, .13)
  tablet.lineTo(0, .29)
  tablet.lineTo(-.36, .13)
  tablet.closePath()
  const carving = new THREE.ExtrudeGeometry(tablet, { depth: .065, bevelEnabled: false })
  const plaques = EMA_PLAQUES.filter(p => p.rack === site.id)
  const boards = new THREE.InstancedMesh(carving, wood, plaques.length)
  const lettering = plaques.map(({ mark, id }, i) => {
    const x = (i % 3 - 1) * .92, y = i < 3 ? 1.81 : 1.08
    boards.setMatrixAt(i, new THREE.Matrix4().makeRotationZ(.046 * Math.sin(i * 9)).setPosition(x, y, .15))
    boards.setColorAt(i, new THREE.Color([0xffd193, 0xf8bc74, 0xffdeaa][i % 3]))
    for (const sign of [-1, 1]) block(x + sign * .045, y + .307, .195, .021, .208, .02, twine, -sign * .48)
    block(x, y + .2, .22, .049, .045, .023, cedar)
    boards.userData[i] = id
    return { x, y, label: mark }
  })
  root.add(boards)
  brushwork(root, lettering, false)
  const frame = new THREE.InstancedMesh(cube, wood, transforms.length)
  transforms.forEach(({ matrix, color }, i) => { frame.setMatrixAt(i, matrix); frame.setColorAt(i, color) })
  root.add(frame)
  const own = new THREE.Mesh(carving, new THREE.MeshStandardMaterial({ color: twine }))
  own.position.set(0, .36, .15)
  const knot = new THREE.Mesh(new THREE.TorusGeometry(.09, .014, 5, 12), new THREE.MeshStandardMaterial({ color: 0xfcc764 }))
  knot.position.set(0, .69, .175)
  visitor.add(own, knot)
  brushwork(visitor, [{ x: 0, y: .36, label: '禾風' }], true)

  bell.position.set(1.78, 2.55, .24)
  const glass = new THREE.Mesh(new THREE.SphereGeometry(.135, 14, 9, 0, Math.PI * 2, 0, 1.85),
    new THREE.MeshStandardMaterial({ color: 0x74d3cf, roughness: .25, side: THREE.DoubleSide }))
  glass.position.y = -.2
  const string = new THREE.Mesh(cube, new THREE.MeshStandardMaterial({ color: twine }))
  string.scale.set(.013, .45, .013)
  string.position.y = -.225
  const ribbon = new THREE.Mesh(cube, new THREE.MeshStandardMaterial({ color: 0xffe2a4 }))
  ribbon.scale.set(.11, .36, .014)
  ribbon.position.y = -.57
  bell.add(glass, string, ribbon)
  return { site, root, bell, visitor }
}

export function createEmaRacks(scene: THREE.Scene, progress = createFestivalProgress()) {
  const racks = EMA_RACKS.map(site => makeRack(site))
  for (const rack of racks) scene.add(rack.root)
  let dialog: HTMLDialogElement | undefined, disposed = false
  function update(seconds: number) {
    racks.forEach(({ site, visitor, bell }, i) => {
      visitor.visible = progress.wish?.rack === site.id
      if (Number.isFinite(seconds)) bell.rotation.z = .17 * Math.sin(seconds * 2.3 + i) + .06 * Math.sin(seconds * 4.7)
    })
  }
  update(0)
  function close() {
    dialog?.close()
    dialog?.remove()
    dialog = undefined
  }
  function hangWish(rack: EmaRackId, id: EmaWishId) {
    if (disposed || !progress.hangWish(rack, id)) return false
    update(0)
    return true
  }
  function open(id: EmaRackId) {
    const site = EMA_RACKS.find(r => r.id === id)
    if (!site || disposed || dialog || typeof document === 'undefined') return false
    const rack = site
    const plaques = EMA_PLAQUES.filter(p => p.rack === id)
    const page = document.createElement('dialog')
    dialog = page
    page.setAttribute('aria-label', site.name + '绘马架')
    page.style.cssText = 'width:min(31rem,88vw);max-height:85dvh;padding:clamp(14px,4vw,30px);border:0;border-radius:16px;background:#fff6df;color:#513826;font:19px/1.8 KaiTi,STKaiti,serif;box-shadow:0 20px 80px #15283655'
    const button = (action: string, text: string) => `<button type="button" data-action="${action}" style="font:inherit;color:#863723;background:#ffeac8;border:1px solid #c5885266;border-radius:10px;padding:.24em .7em;margin:3px">${text}</button>`
    let index = Math.max(0, plaques.findIndex(p => !progress.read.has(p.id)))
    function paint() {
      const p = plaques[index]
      progress.readPlaque(p.id)
      const own = EMA_WISHES.find(w => w.id === progress.wish?.wish)
      const location = EMA_RACKS.find(r => r.id === progress.wish?.rack)
      page.innerHTML = `<div style="display:flex;align-items:center;justify-content:space-between"><small>${rack.name}　·　絵馬掛け</small>${button('close', '合上 ×')}</div>
        <section aria-live="polite" style="background:repeating-linear-gradient(3deg,#ffe0af,#ffdda6 9px,#ffe0af 12px);padding:1em 1.3em;border-radius:30% 30% 6px 6px / 13% 13% 6px 6px">
        <div style="text-align:center;color:#a33922">◉　${p.author}　·　${index + 1} / ${plaques.length}</div>
        <p style="margin:.5em 0;font-size:1.14em">${p.text}</p><small>${p.detail}</small></section>
        <div style="display:flex;align-items:center;justify-content:space-between">${button('prev', '← 上一枚')}<small>已读 ${progress.read.size} / 12</small>${button('next', '下一枚 →')}</div>
        ${own ? `<p style="color:#a42f24"><span class="wish-seal">禾風</span>　· ${location?.name}<br>${own.text}</p>` :
          `<details><summary style="cursor:pointer">系上禾风的绘马 · 两岛共选一句</summary>${EMA_WISHES.map(w => button(w.id, w.text)).join('')}</details>`}
        ${progress.saved ? '' : '<small role="status">浏览器无法存档，心愿暂留在本次旅途。</small>'}`
    }
    function flip(delta: number) {
      index = (index + delta + plaques.length) % plaques.length
      paint()
      page.querySelector<HTMLButtonElement>(delta < 0 ? '[data-action=prev]' : '[data-action=next]')?.focus()
    }
    page.onclick = event => {
      const action = (event.target as HTMLElement).closest('button')?.dataset.action
      if (action === 'close') close()
      else if (action === 'prev' || action === 'next') flip(action === 'next' ? 1 : -1)
      else {
        const choice = EMA_WISHES.find(w => w.id === action)
        if (choice && hangWish(id, choice.id)) paint()
      }
    }
    page.onkeydown = event => {
      if (event.code === 'Tab') event.preventDefault()
      event.stopPropagation()
      if (event.code === 'ArrowLeft' || event.code === 'KeyA') flip(-1)
      else if (event.code === 'ArrowRight' || event.code === 'KeyD') flip(1)
      else if (event.code === 'KeyE') {
        if (!event.repeat && document.activeElement instanceof HTMLElement) document.activeElement.click()
      } else return
      event.preventDefault()
    }
    page.onclose = () => { page.remove(); if (dialog === page) dialog = undefined }
    document.body.append(page)
    paint()
    page.showModal()
    page.querySelector<HTMLButtonElement>('[data-action=next]')?.focus()
    return true
  }
  const candidates: Candidate[] = racks.map(({ site }) => ({
    site, radius: 2.35, label: '翻阅风铃绘马 · ' + site.name,
    enabled: () => !disposed && !dialog, start: () => { open(site.id) },
  }))
  function dispose() {
    if (disposed) return
    disposed = true
    close()
    for (const rack of racks) disposeModel(rack.root)
  }
  return { progress, racks, candidates, update, hangWish, open, close, dispose, get isOpen() { return !!dialog } }
}

export const PHOTO_POSES = ['元气挥手', '吹奏苇笛', '乖巧端坐', '张开披风'] as const
export const PHOTO_FRAMES = ['和纸白边邮戳', '复古胶片暖框', '纯净全屏无框'] as const
export type PhotoPose = typeof PHOTO_POSES[number]
export type PhotoFrame = typeof PHOTO_FRAMES[number]
export interface PhotoState {
  active: boolean
  pose: PhotoPose
  frame: PhotoFrame
  yaw: number
  pitch: number
  distance: number
  fov: number
}
export function initialPhotoState(): PhotoState {
  return { active: false, pose: PHOTO_POSES[0], frame: PHOTO_FRAMES[0], yaw: 0, pitch: .15, distance: 5, fov: 48 }
}
export function adjustPhoto(state: PhotoState, yaw: number, pitch: number, zoom: number) {
  if (!state.active || ![yaw, pitch, zoom].every(Number.isFinite)) return
  state.yaw = (state.yaw + yaw) % (2 * Math.PI)
  state.pitch = clamp(state.pitch + pitch, -1.45, 1.45)
  state.fov = clamp(state.fov + zoom, 16, 85)
}
export function cyclePhoto(state: PhotoState, key: 'pose' | 'frame') {
  if (!state.active) return
  if (key === 'pose') state.pose = PHOTO_POSES[(PHOTO_POSES.indexOf(state.pose) + 1) % PHOTO_POSES.length]
  else state.frame = PHOTO_FRAMES[(PHOTO_FRAMES.indexOf(state.frame) + 1) % PHOTO_FRAMES.length]
}

// Optional local rig adapter. Point these at the avatar's joints after normal
// animation. Each pose is relative to the saved local rest transforms.
export interface PhotoRig {
  seated?: () => boolean
  body: THREE.Object3D
  leftWing: THREE.Object3D
  rightWing: THREE.Object3D
  head?: THREE.Object3D
  cape?: THREE.Object3D
  flute?: THREE.Object3D
  legs?: THREE.Object3D[]
}
export function createPhotoPoser(rig: PhotoRig) {
  const joints = [rig.body, rig.leftWing, rig.rightWing, rig.head, rig.cape, rig.flute, ...(rig.legs ?? [])]
  const rest = new Map<THREE.Object3D, { position: THREE.Vector3; rotation: THREE.Quaternion; scale: THREE.Vector3; visible: boolean }>()
  function restore() {
    for (const [joint, saved] of rest) {
      joint.position.copy(saved.position)
      joint.quaternion.copy(saved.rotation)
      joint.scale.copy(saved.scale)
      joint.visible = saved.visible
    }
  }
  function reset() { restore(); rest.clear() }
  function apply(pose: PhotoPose, time = 0) {
    if (!rest.size) {
      for (const joint of joints) if (joint) rest.set(joint, {
        position: joint.position.clone(), rotation: joint.quaternion.clone(), scale: joint.scale.clone(), visible: joint.visible,
      })
    }
    restore()
    const { body, leftWing, rightWing, head, cape, flute, legs } = rig
    if (flute) flute.visible = pose === '吹奏苇笛'
    switch (pose) {
      case '元气挥手':
        rightWing.rotateZ(2.37 + .23 * Math.sin(time * 5))
        leftWing.rotateZ(-.36)
        head?.rotateZ(.12)
        break
      case '吹奏苇笛':
        // Align the mouthpiece with the muzzle, even when the idle animation turned the head.
        if (head) head.rotation.set(.055, 0, 0)
        if (flute) { flute.position.x -= .09; flute.position.y -= .035 }
        leftWing.rotation.set(-1.74, 0, .54)
        rightWing.rotation.set(-1.74, 0, .07)
        break
      case '乖巧端坐':
        if (!rig.seated?.()) {
          body.position.y -= .28
          body.rotateX(.09)
          for (const leg of legs ?? []) leg.rotateX(-1.34)
        }
        leftWing.rotateX(-.51)
        rightWing.rotateX(-.51)
        head?.rotateZ(-.09)
        break
      case '张开披风':
        leftWing.rotateZ(-1.49)
        rightWing.rotateZ(1.49)
        if (cape) { cape.scale.x *= 1.55; cape.rotateX(.5) }
        head?.rotateX(-.16)
        break
    }
  }
  return { apply, reset }
}

function paintFrame(ctx: CanvasRenderingContext2D, w: number, h: number, frame: PhotoFrame) {
  const short = Math.min(w, h), unit = short / 1000
  const film = frame === PHOTO_FRAMES[1]
  ctx.save()
  if (frame !== PHOTO_FRAMES[2]) {
    const inset = (film ? 36 : 27) * unit, bottom = (film ? 55 : 82) * unit
    if (film) {
      ctx.fillStyle = 'rgba(255,151,53,.13)'
      ctx.fillRect(0, 0, w, h)
    }
    ctx.fillStyle = film ? '#37251e' : '#fff8e7'
    ctx.fillRect(0, 0, w, inset)
    ctx.fillRect(0, h - bottom, w, bottom)
    ctx.fillRect(0, inset, inset, h - bottom - inset)
    ctx.fillRect(w - inset, inset, inset, h - bottom - inset)
    ctx.fillStyle = film ? '#efba72' : '#7c6653'
    if (film) {
      for (let y = inset; y < h - bottom - 20 * unit; y += 42 * unit) {
        ctx.fillRect(9 * unit, y, 18 * unit, 24 * unit)
        ctx.fillRect(w - 27 * unit, y, 18 * unit, 24 * unit)
      }
    } else {
      ctx.strokeStyle = '#b09a7055'
      ctx.lineWidth = unit
      for (let i = 0; i < 95; i++) {
        const x = (i * 127.3 * unit) % w
        const y = h - (i * 31 % 76) * unit
        ctx.beginPath()
        ctx.moveTo(x, y)
        ctx.lineTo(x + unit * 8, y - 2 * unit)
        ctx.stroke()
      }
    }
    ctx.textAlign = 'left'
    ctx.textBaseline = 'middle'
    ctx.font = `${(film ? 21 : 27) * unit}px serif`
    ctx.fillText(film ? 'SHIOKAZE   35 mm    ·    夏祭夜行' : '汐 風 群 島　　夏 の 便 り', inset * 1.35, h - bottom / 2)
  }
  // The clean edition is full bleed. Only the tiny postal seal remains.
  ctx.translate(w - 104 * unit, h - 105 * unit)
  ctx.scale(unit, unit)
  ctx.rotate(-.12)
  ctx.strokeStyle = ctx.fillStyle = '#c23822'
  ctx.lineWidth = 6
  ctx.strokeRect(-54, -54, 108, 108)
  ctx.lineWidth = 2
  ctx.strokeRect(-47, -47, 94, 94)
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.font = 'bold 41px KaiTi, STKaiti, serif'
  for (const [i, char] of [...'汐風郵便'].entries()) ctx.fillText(char, i < 2 ? 22 : -22, i % 2 ? 23 : -21)
  ctx.restore()
}

export function safePng(canvas: Pick<HTMLCanvasElement, 'toDataURL'>): string | null {
  try {
    const url = canvas.toDataURL('image/png')
    return /^data:image\/png;base64,iVBORw0KGgo[A-Za-z0-9+/]+={0,2}$/.test(url) ? url : null
  } catch { return null }
}
export type PhotoRenderer = Pick<THREE.WebGLRenderer, 'domElement' | 'render' | 'getSize' | 'getPixelRatio' | 'setDrawingBufferSize'> & {
  getContext?: () => Pick<WebGLRenderingContext, 'isContextLost'>
}
export interface PhotoCapture {
  renderer: PhotoRenderer
  /** Draw a complete host frame at its native buffer size, including post-processing. */
  renderFrame?: () => void
  scene: THREE.Scene
  camera: THREE.PerspectiveCamera
  frame: PhotoFrame
  /** Optional injection for non-browser hosts or a custom compositing surface. */
  makeCanvas?: () => HTMLCanvasElement
  longEdge?: number
}

// Render immediately before drawImage, even with preserveDrawingBuffer=false.
// Changing only the drawing buffer keeps the page layout and CSS size intact.
export function capturePostcard(options: PhotoCapture): string | null {
  try { return renderPostcard(options) } catch { return null }
}

function renderPostcard({ renderer, renderFrame, scene, camera, frame, makeCanvas, longEdge = 2560 }: PhotoCapture) {
  let resized = false, ratio = 1
  const size = new THREE.Vector2()
  try {
    const gl = renderer.getContext?.()
    if (gl?.isContextLost()) return null
    if (renderFrame) renderFrame()
    else {
      renderer.getSize(size)
      ratio = renderer.getPixelRatio()
      if (![size.x, size.y, ratio, longEdge].every(n => Number.isFinite(n) && n > 0)) return null
      const edge = Math.max(size.x, size.y)
      const scale = Math.min(4096, Math.max(longEdge, edge * ratio)) / edge
      if (Math.abs(scale - ratio) > .00001) {
        resized = true
        renderer.setDrawingBufferSize(size.x, size.y, scale)
      }
      renderer.render(scene, camera)
    }
    const source = renderer.domElement
    if (gl?.isContextLost() || !source.width || !source.height) return null
    const output = makeCanvas ? makeCanvas() : document.createElement('canvas')
    output.width = source.width
    output.height = source.height
    const ctx = output.getContext('2d')
    if (!ctx) return null
    ctx.drawImage(source, 0, 0)
    paintFrame(ctx, output.width, output.height, frame)
    return safePng(output)
  } finally {
    if (resized) {
      renderer.setDrawingBufferSize(size.x, size.y, ratio)
      renderer.render(scene, camera)
    }
  }
}
export function downloadPostcard(url: string) {
  if (!url.startsWith('data:image/png;base64,iVBORw0KGgo') || typeof document === 'undefined') return false
  const link = document.createElement('a')
  try {
    link.href = url
    link.download = `汐風郵便-${new Date().toISOString().replace(/[:.]/g, '-')}.png`
    document.body.append(link)
    link.click()
    return true
  } catch { return false }
  finally { link.remove() }
}

export interface PhotoOptions extends Omit<PhotoCapture, 'frame'> {
  /** World-space point at the traveler's chest, including in a boat or on a bench. */
  target: () => Position
  rig?: PhotoRig
  onPose?: (pose: PhotoPose | null) => void
  onActive?: (active: boolean) => void
  onPhoto?: (png: string) => void
  canOpen?: () => boolean
  /** Set false if the host forwards KeyP and other keys to handleKey itself. */
  bindKeys?: boolean
}

export function createPhotoMode(options: PhotoOptions) {
  const { camera, renderer } = options
  const state = initialPhotoState()
  const poser = options.rig && createPhotoPoser(options.rig)
  const savedPosition = new THREE.Vector3(), savedOrientation = new THREE.Quaternion()
  const pivot = new THREE.Vector3(), orbit = new THREE.Vector3()
  let savedFov = 0, savedZoom = 1, elapsed = 0, disposed = false
  let overlay: HTMLDivElement | undefined, border: HTMLCanvasElement | undefined
  let poseButton: HTMLButtonElement | undefined, frameButton: HTMLButtonElement | undefined
  let notice: HTMLElement | undefined

  function refresh() {
    if (!overlay || !border) return
    const rect = renderer.domElement.getBoundingClientRect()
    Object.assign(overlay.style, { left: rect.left + 'px', top: rect.top + 'px', width: rect.width + 'px', height: rect.height + 'px' })
    const ratio = Math.min(2, window.devicePixelRatio || 1)
    border.width = Math.max(1, Math.round(rect.width * ratio))
    border.height = Math.max(1, Math.round(rect.height * ratio))
    const ctx = border.getContext('2d')
    if (ctx) paintFrame(ctx, border.width, border.height, state.frame)
    if (poseButton) poseButton.textContent = 'Q　' + state.pose
    if (frameButton) frameButton.textContent = 'F　' + state.frame
  }
  function update(dt = 0) {
    if (!state.active) return
    if (Number.isFinite(dt) && dt > 0) elapsed += dt
    const target = options.target()
    pivot.set(target.x, target.y, target.z)
    orbit.setFromSphericalCoords(state.distance, Math.PI / 2 - state.pitch, state.yaw).add(pivot)
    orbit.y = Math.max(orbit.y, Math.max(0, walkingSurface(orbit.x, orbit.z)) + .65, .72)
    if (camera.parent) camera.parent.worldToLocal(orbit)
    camera.position.copy(orbit)
    camera.lookAt(pivot)
    camera.fov = state.fov
    camera.zoom = 1
    camera.updateProjectionMatrix()
    camera.updateMatrixWorld()
    poser?.apply(state.pose, elapsed)
  }
  function change(yaw: number, pitch: number, zoom: number) {
    adjustPhoto(state, yaw, pitch, zoom)
    update()
  }
  function shoot() {
    if (!state.active) return null
    update()
    const png = capturePostcard({ ...options, frame: state.frame })
    if (png) options.onPhoto?.(png)
    return png
  }
  function print() {
    const url = shoot()
    const ok = !!url && downloadPostcard(url)
    if (notice) notice.textContent = ok ? '明信片已印好 · 已请求下载 PNG' : '未能下载，请检查画布权限与浏览器下载设置'
    return ok
  }
  function mount() {
    if (typeof document === 'undefined') return
    overlay = document.createElement('div')
    overlay.setAttribute('role', 'region')
    overlay.setAttribute('aria-label', '随身明信片暗房')
    overlay.style.cssText = 'position:fixed;z-index:10000;overflow:hidden;touch-action:none;user-select:none;cursor:grab;color:#fffbe8;font:15px/1.5 serif;letter-spacing:.08em'
    border = document.createElement('canvas')
    border.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;pointer-events:none;background:transparent'
    const bar = document.createElement('div')
    bar.style.cssText = 'position:absolute;left:5%;right:5%;bottom:10%;display:flex;gap:7px;align-items:center;flex-wrap:wrap;justify-content:center'
    notice = document.createElement('div')
    notice.style.cssText = 'position:absolute;top:7%;left:50%;transform:translateX(-50%);text-align:center;background:#183335aa;border-radius:16px;padding:5px 15px;pointer-events:none'
    notice.setAttribute('role', 'status')
    notice.textContent = '汐風郵便　·　拖动环绕，滚轮变焦'
    function button(label: string, key: string) {
      const b = document.createElement('button')
      b.type = 'button'
      b.style.cssText = 'font:inherit;cursor:pointer;color:#fff9e5;border:1px solid #fff7dc99;border-radius:22px;background:#213d40d9;padding:.4em .9em'
      b.textContent = label
      b.onclick = () => { handleKey(key) }
      bar.append(b)
      return b
    }
    poseButton = button('', 'KeyQ')
    frameButton = button('', 'KeyF')
    button('拉远 −', 'Minus')
    button('推近 ＋', 'Equal')
    button('印制 PNG ↵', 'Enter').style.background = '#a93824'
    button('退出 P', 'KeyP')
    overlay.append(border, notice, bar)
    let pointer = -1, x = 0, y = 0
    overlay.onpointerdown = e => {
      if (e.target !== overlay || !e.isPrimary) return
      pointer = e.pointerId
      x = e.clientX
      y = e.clientY
      overlay?.setPointerCapture(pointer)
    }
    overlay.onpointermove = e => {
      if (pointer !== e.pointerId) return
      change((x - e.clientX) * .007, (e.clientY - y) * .006, 0)
      x = e.clientX
      y = e.clientY
    }
    overlay.onlostpointercapture = () => { pointer = -1 }
    overlay.onwheel = e => { e.preventDefault(); change(0, 0, Math.sign(e.deltaY) * 3) }
    document.body.append(overlay)
    window.addEventListener('resize', refresh)
    window.addEventListener('scroll', refresh, true)
    refresh()
  }
  function open() {
    if (disposed || state.active || options.canOpen?.() === false) return false
    const target = options.target()
    savedPosition.copy(camera.position)
    savedOrientation.copy(camera.quaternion)
    savedFov = camera.fov
    savedZoom = camera.zoom
    camera.getWorldPosition(orbit).sub(pivot.set(target.x, target.y, target.z))
    const length = orbit.length()
    state.distance = length > .5 ? length : 5
    state.yaw = Math.atan2(orbit.x, orbit.z)
    state.pitch = length > .5 ? clamp(Math.asin(clamp(orbit.y / length, -1, 1)), -1.45, 1.45) : .15
    state.fov = clamp(camera.getEffectiveFOV(), 16, 85)
    elapsed = 0
    state.active = true
    options.onActive?.(true)
    options.onPose?.(state.pose)
    update()
    mount()
    return true
  }
  function close() {
    if (!state.active) return
    state.active = false
    if (typeof window !== 'undefined') {
      window.removeEventListener('resize', refresh)
      window.removeEventListener('scroll', refresh, true)
    }
    overlay?.remove()
    overlay = border = notice = poseButton = frameButton = undefined
    camera.position.copy(savedPosition)
    camera.quaternion.copy(savedOrientation)
    camera.fov = savedFov
    camera.zoom = savedZoom
    camera.updateProjectionMatrix()
    camera.updateMatrixWorld()
    poser?.reset()
    options.onPose?.(null)
    options.onActive?.(false)
  }
  function handleKey(code: string, repeat = false, target?: EventTarget | null) {
    if (disposed) return false
    if (code === 'Enter' && overlay && target instanceof HTMLButtonElement && overlay.contains(target)) return false
    if (code === 'KeyP') {
      if (repeat) return state.active
      if (!state.active) return open()
      close()
      return true
    }
    if (!state.active) return false
    switch (code) {
      case 'Escape': close(); break
      case 'ArrowLeft': change(.07, 0, 0); break
      case 'ArrowRight': change(-.07, 0, 0); break
      case 'ArrowUp': change(0, .05, 0); break
      case 'ArrowDown': change(0, -.05, 0); break
      case 'Minus': change(0, 0, 3); break
      case 'Equal': change(0, 0, -3); break
      case 'KeyQ':
      case 'KeyF':
        if (!repeat) {
          cyclePhoto(state, code === 'KeyQ' ? 'pose' : 'frame')
          if (code === 'KeyQ') options.onPose?.(state.pose)
          update()
          refresh()
        }
        break
      case 'Enter': if (!repeat) print(); break
      default: return false
    }
    return true
  }
  function keydown(e: KeyboardEvent) {
    if (e.altKey || e.metaKey || e.ctrlKey || e.isComposing || e.defaultPrevented) return
    if (e.target instanceof HTMLElement && (e.target.isContentEditable || e.target.closest('input,textarea,select,dialog[open]'))) return
    if (handleKey(e.code, e.repeat, e.target)) {
      e.preventDefault()
      e.stopImmediatePropagation()
    }
  }
  if (options.bindKeys !== false && typeof window !== 'undefined') window.addEventListener('keydown', keydown, true)
  function dispose() {
    close()
    disposed = true
    if (typeof window !== 'undefined') window.removeEventListener('keydown', keydown, true)
  }
  return { state, open, close, handleKey, update, shoot, print, dispose, get active() { return state.active } }
}

export interface FestivalOptions extends Omit<PhotoOptions, 'target'> {
  journey: Expedition
  target?: () => Position
  onBurst?: BurstListener
  onStamp?: (id: StampId) => void
}

/**
 * Call update after the normal camera/actor update and before the scene render.
 * Include candidates in journey.nearbyEvent for E. Put journal() in the book.
 * Pair reset() with journey.newJourney(), and dispose() with scene teardown.
 */
export function createFestivalExtras(options: FestivalOptions) {
  const { scene, camera, journey } = options
  const progress = journey.festival
  progress.onStamp = options.onStamp
  const fireworks = createFireworksShow(scene, options.onBurst)
  const ema = createEmaRacks(scene, progress)
  const photo = createPhotoMode({
    ...options,
    target: options.target ?? (() => {
      const { x, y, z } = journey.player
      return { x, y: y + .9, z }
    }),
    canOpen: () => !ema.isOpen && options.canOpen?.() !== false,
    onPhoto(png) { progress.update({ photoTaken: true }); options.onPhoto?.(png) },
  })
  for (const candidate of ema.candidates) {
    const available = candidate.enabled
    candidate.enabled = () => !photo.active && available?.() !== false
  }
  let seconds = 0, disposed = false
  function update(dt: number, phase: string, observations: FestivalObservations = {}) {
    if (disposed || !Number.isFinite(dt) || dt < 0) return []
    seconds += dt
    ema.update(seconds)
    photo.update(dt)
    fireworks.update(dt, phase, journey.fullResonance)
    return progress.update({
      ...observations, phase, player: journey.player, rewards: journey.rewards,
      bestRally: journey.bestRally, bestFlight: journey.bestFlight, bestRegatta: journey.bestRegatta,
      bestSkyglide: journey.bestSkyglide, mailDelivered: journey.mailDelivered, postcards: journey.postcards,
      summitPlayed: journey.summitPlayed, fullResonance: journey.fullResonance,
      watchingFireworks: !ema.isOpen && !progress.stamps.has('fireworks') && fireworks.visibleFrom(camera),
    })
  }
  function reset() {
    photo.close()
    ema.close()
    progress.reset()
    Object.assign(photo.state, initialPhotoState())
    seconds = 0
    ema.update(0)
    fireworks.update(0, 'day')
  }
  function dispose() {
    disposed = true
    progress.onStamp = undefined
    photo.dispose()
    ema.dispose()
    fireworks.dispose()
  }
  return { progress, fireworks, ema, photo, candidates: ema.candidates, journal: progress.render, update, reset, dispose }
}
