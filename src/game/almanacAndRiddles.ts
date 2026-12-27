import { arch, bridges, obstructed, reserved, seaGate, sunbeams, walkingSurface } from '../world/islandLayout'
import { distance, islandAt, smooth, terrainHeight, terrainSlope } from '../world/islandTerrain'
import type { Island, Position } from '../world/islandTerrain'

// Anchors are feet (or a dry vantage point), never the centre of a flying animal.
// The mill, inn, shrine and bath reserve their whole terraces for scenery. Only
// observation and puzzle sites may use those pads. Keep all new actors off them.
function site(island: Island, x: number, z: number, actor = false) {
  const y = walkingSurface(x, z)
  const point = { x, y, z, island }
  if (islandAt(x, z) !== island || y < .65 || y !== terrainHeight(x, z) || obstructed(x, y, z)
    || (actor && (reserved(point, island) || terrainSlope(x, z) > .2))) {
    throw new Error(`离岛落脚点不可用 (${x}, ${z})`)
  }
  return point
}

export const almanacNeighbors = {
  花音: { ...site('main', 28, 63, true), id: 'Hana', animal: '白兔', role: '花坡上的博物学者', pitch: 440,
    note: '花音给每朵向日葵编了号。她想知道，阴天的时候，它们会不会互相看。' },
  五郎: { ...site('reef', -22, 145, true), id: 'Goro', animal: '老海鸥', role: '白鸥灯台的守灯人', pitch: 196,
    note: '五郎的值班簿上，来船一栏空了好多年。今天他划掉「船」，工工整整写了个「鸟」。' },
  栗丸: { ...site('main', -76.2, -41.72, true), id: 'Kuri', animal: '狸猫', role: '水车北坡的竹笋姐姐', pitch: 392,
    note: '栗丸背篓里有两只饭团。大的给弟弟。小的也给弟弟，因为大的那个被她捏散了。' },
  豆豆: { ...site('main', -48, 3, true), id: 'Mame', animal: '小狸猫', role: '树荫里的捉迷藏冠军', pitch: 587,
    note: '竹笋露了尖，尾巴露了梢。路过的时候要假装只看见一丛竹子。' },
  玄伯: { ...site('autumn', 143, 110.5, true), id: 'Gen', animal: '老柴犬', role: '红叶古祠的住持', pitch: 220,
    note: '玄伯把落叶扫成一座小岛，在白砂上留出一条船能靠岸的缝。' },
  猿吉: { ...site('spring', -147.8, 105.75, true), id: 'Saru', animal: '猕猴', role: '顶着白毛巾的泡汤客', pitch: 311,
    note: '猿吉把毛巾叠得方方正正。水豚君顶着的蜜柑一滚过来，就有地方停了。' },
  波波: { ...site('main', -26, 62, true), id: 'Nami', animal: '小水獭', role: '白石拱门的漂流瓶研究员', pitch: 523,
    note: '瓶里那张纸，字迹好眼熟。波波脸一红，说去年夏天海水一定是往回流的。' },
  黑泽: { ...site('main', -4.8, -118.6, true), id: 'Kuro', animal: '黑猫', role: '幽泉秘湾的露营厨师', pitch: 247,
    note: '帐篷只有一顶，锅边却晾着两把勺子。黑泽说，山背面有时候也会来客人。' },
} as const
export type AlmanacNeighbor = keyof typeof almanacNeighbors
export const almanacNames = Object.keys(almanacNeighbors) as AlmanacNeighbor[]

export const outfits = {
  hat: { id: 'Hat', name: '夏日麦秆草帽', hint: '在夏滨球场连拍十八下' },
  foxMask: { id: 'FoxMask', name: '夏祭狐狸半面具', hint: '替栗丸找到豆豆，再捎个口信回来' },
  pinwheelPin: { id: 'PinwheelPin', name: '旋转竹蜻蜓风车头饰', hint: '带五篇观察手记去找花音' },
  furoshiki: { id: 'MapleFuroshiki', name: '红叶唐草纹风吕敷小包袱', hint: '解开任意两张诗笺后拜访波波' },
  starCharm: { id: 'StarChimeCharm', name: '博物流光风铃徽章', hint: '带十篇观察手记去找花音' },
} as const
export type Outfit = keyof typeof outfits
export const outfitIds = Object.keys(outfits) as Outfit[]

// A scene can optionally pass live animal positions as well. The shore anchors
// keep every entry available even without animal animation or a boat.
export const almanacEntries = [
  { id: 'gull', name: '汐见白鸥', habitat: '白鸥灯笼岛 · 灯台礁', ...site('reef', -14, 149), radius: 6,
    note: '白鸥把翅膀搁在风上，好久也不拍一下。我试着把手伸出去，原来风真的托得住。' },
  { id: 'calico', name: '廊下三毛猫', habitat: '汐见港 · 邮便舍东廊', ...site('main', 10.25, 57), radius: 3.4,
    note: '檐下的阴凉往东挪一寸，三毛就把前爪收一寸。等到午饭，整只猫正好团进草帽里。' },
  { id: 'capybara', name: '汤烟蜜柑水豚', habitat: '樱见汤岛 · 桧木汤', ...site('spring', -152.5, 98.5), radius: 3.6,
    note: '蜜柑在热汤上转了半圈，碰到水豚的鼻尖。它睁开一只眼，很慢很慢地把夏天闻了一遍。' },
  { id: 'tit', name: '樱枝雪肥啾', habitat: '樱见汤岛 · 山樱林', ...site('spring', -141.5, 96), radius: 4.8,
    note: '刚数清枝头有七团雪，第八团从我头顶飞了过去。细枝弹了两下，落下来一点粉红。' },
  { id: 'koi', name: '竹溪丹顶锦鲤', habitat: '竹溪 · 桥南清潭', ...site('main', -68, -22.5), radius: 3.5,
    note: '漂在潭心的红印章忽然摆摆尾巴，游进了桥洞。我这封信只好明天再盖戳。' },
  { id: 'crab', name: '浅滩寄居蟹', habitat: '汐风本岛 · 花坡东滩', ...site('main', 42, 60.5), radius: 3.2,
    note: '空螺壳旁边排着一串小脚印。谁刚搬过家，还特意绕回来，看看老房子有没有人住。' },
  { id: 'firefly', name: '海拱星光海萤', habitat: '汐见港 · 白石拱门', ...site('main', -31.5, 62.75), radius: 4,
    note: '浪头一卷，石拱底下就亮起一小截银河。退潮时，星星悄悄钻回了沙里。' },
  { id: 'butterfly', name: '雾林青蓝云蝶', habitat: '杉并木 · 雾线之上', ...site('main', -7, 0), radius: 4.2,
    note: '翅膀合上，雾里只剩一片叶子。翅膀打开，叶子背后藏着两小块晴天。' },
  { id: 'bamboo', name: '竹溪鹿威添水', habitat: '竹溪 · 水车檐前', ...site('main', -71, -33.5), radius: 3.4,
    note: '一滴、两滴，竹筒低头向石头问好。等它抬起头来，刚才那声「空」还在谷里走。' },
  { id: 'torii', name: '海中朱红鸟居', habitat: '汐风本岛 · 东南浅海', ...site('main', 34, 67), radius: 4.5,
    note: '天晴时海上有两扇门。上面那扇借给海鸥，下面那扇给游得很浅很浅的鱼。' },
  { id: 'moss', name: '枯山水青苔石', habitat: '红叶岚岛 · 古祠砂庭', ...site('autumn', 138, 114), radius: 3.2,
    note: '白砂的浪在石头脚边分了岔。蹲下来才看清，石头上还有一整座绿茸茸的小山。' },
  { id: 'light', name: '破云木漏日', habitat: '杉并木 · 高坡云隙', ...site('main', sunbeams[1].x, sunbeams[1].z), radius: 3.3,
    note: '在金色的光柱里拍了一下披风，扬起好多亮晶晶的水珠。今天的雨，有一小阵是往上落的。' },
] as const
export type Observation = typeof almanacEntries[number]['id']
export type Sighting = Position & { id: Observation }

const [bridge] = bridges
export const riddleBottles = [
  { id: 2, name: '竹节塞的小瓶', ...site('main', bridge.x + 5.75, bridge.z - 1.5) },
  { id: 3, name: '系樱色丝线的小瓶', ...site('spring', -143, 124.5) },
] as const

export const treasureRadius = 4.5
export const treasureRiddles = [
  // The straight arch–torii chord is open sea. Sight both from the pebble
  // strand in the gap between the breakwater and the foot of the pier.
  { id: 1, title: '两扇海门', source: '白石拱门 · 波波', ...site('main', -6, 70.5),
    poem: '沿栈桥回岸，往防波堤走。脚下浅礁还湿着，回头望海，白石的月洞和朱红的门，各牵住一边衣袖。',
    pinecones: 9, seaGlass: 2, keepsake: '浪花螺钿扣' },
  // ground() returns the deck within one metre of the centre line. Stand
  // immediately outside its northern lip on the stream bed, under the crown.
  { id: 2, title: '弯月的肚皮', source: '竹溪 · 朱桥东头的漂流瓶', ...site('main', bridge.x, bridge.z - 1.8),
    poem: '水车咿呀，朱桥弯弯。别踩桥上的月亮，去水车这一边，沿着苔岸走到桥洞正中，听听月亮的肚皮。',
    pinecones: 11, seaGlass: 3, keepsake: '竹节小水车' },
  { id: 3, title: '落樱寄灯', source: '樱见汤岛 · 南岸漂流瓶', ...site('spring', -133.5, 124.5),
    poem: '沿汤岛南岸向东，走到樱花只剩一树的崖角。把白色灯台搁在最矮的枝杈上，替落花吹一口气。',
    pinecones: 14, seaGlass: 3, keepsake: '樱染灯芯书签' },
  { id: 4, title: '枫根听潮', source: '红叶古祠 · 玄伯', ...site('autumn', 164, 111),
    poem: '背向白砂庭，往朝阳升起的海边下山。老枫把根伸向浪里，留一方平石给远客。坐也好，吹笛也好。',
    pinecones: 16, seaGlass: 4, keepsake: '古枫琥珀叶' },
] as const
export type Riddle = typeof treasureRiddles[number]['id']

const gap = (a: Position, b: Position) => Math.hypot(a.x - b.x, a.z - b.z, a.y - b.y)
type Entry = typeof almanacEntries[number]

function observationDistance(player: Position, entry: Entry, live: readonly Sighting[]) {
  if (entry.id === 'butterfly' && player.y < 68) return Infinity
  let best = gap(player, entry)
  const sea = entry.id === 'torii' ? seaGate : entry.id === 'firefly' ? arch : undefined
  if (sea) best = Math.min(best, gap(player, { ...sea, y: 0 }))
  if (entry.id === 'light') for (const beam of sunbeams) {
    const height = player.y - beam.y
    if (height >= -1.5 && height <= 25)
      best = Math.min(best, distance(player, { x: beam.x + height * .23, z: beam.z }))
  }
  for (const animal of live) {
    if (animal.id === entry.id && (animal.id !== 'butterfly' || animal.y >= 68))
      best = Math.min(best, gap(player, animal))
  }
  return best
}
export function canObserve(player: Position, entry: Entry, live: readonly Sighting[] = []) {
  return observationDistance(player, entry, live) <= entry.radius
}

type Target = { label: string; distance: number } & (
  | { kind: 'talk'; name: AlmanacNeighbor }
  | { kind: 'bottle'; bottle: typeof riddleBottles[number] }
  | { kind: 'chest'; chest: typeof treasureRiddles[number] }
  | { kind: 'observe'; entry: Entry }
)

/** Expedition already satisfies this interface. The extension never imports it at runtime. */
export interface AlmanacJourney {
  player: Position & { dew: number; fluff: number; readonly available: number }
  pinecones: number
  seaGlass: number
  summitPlayed: boolean
  rewards: { has(key: 'hat'): boolean }
  wearingHat: boolean
  save?(): unknown
}

export type AlmanacReply = 'poem'
export interface AlmanacConversation {
  kind: 'talk'
  name: AlmanacNeighbor
  pitch: number
  text: string
  choices: { label: string; action: AlmanacReply }[]
}
export type AlmanacEvent = AlmanacConversation
  | { kind: 'observe'; id: Observation; text: string }
  | { kind: 'bottle'; id: 2 | 3; text: string }
  | { kind: 'chest'; id: Riddle; text: string }
export interface AlmanacSave {
  version: 1
  met: AlmanacNeighbor[]
  observed: Observation[]
  clues: Riddle[]
  solved: Riddle[]
  owned: Outfit[]
  worn: Outfit[]
  recited: boolean
}

type Store = Pick<Storage, 'getItem' | 'setItem'>
export const almanacSaveKey = 'shiokaze.almanac.1'
const record = (value: unknown): Record<string, unknown> =>
  value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}
const includes = (items: unknown, key: string | number) => Array.isArray(items) && items.includes(key)
const clock = () => performance.now() / 1000

/**
 * Integrated save: construct with the parsed journey, then include { almanac }
 * in Expedition.save(). Add earnings to the two collected totals BEFORE the
 * exchange/repair deductions. Never re-grant them on returnToPort. Start a new
 * instance on newJourney. load/save below are for a separate storage slot.
 */
export class AlmanacAndRiddles {
  readonly met = new Set<AlmanacNeighbor>()
  readonly observed = new Set<Observation>()
  readonly clues = new Set<Riddle>()
  readonly solved = new Set<Riddle>()
  readonly owned = new Set<Outfit>()
  readonly worn = new Set<Outfit>()
  private recited = false
  private readonly openedAt = new Map<Riddle, number>()
  saved = true

  constructor(raw?: unknown) {
    const root = record(raw)
    // In an old journey, "met" belongs to the original seven neighbours.
    const data = record(root.almanac ?? (root.version === 1 ? root : undefined))
    for (const name of almanacNames) if (includes(data.met, name)) this.met.add(name)
    for (const { id } of almanacEntries) if (includes(data.observed, id)) this.observed.add(id)
    for (const { id } of treasureRiddles) {
      if (includes(data.solved, id)) this.solved.add(id)
      if (this.solved.has(id) || includes(data.clues, id)) this.clues.add(id)
    }
    this.recited = this.met.has('五郎') && data.recited === true
    if (this.met.has('波波')) this.clues.add(1)
    if (this.met.has('玄伯')) this.clues.add(4)
    for (const id of outfitIds) {
      if (id === 'hat' && Array.isArray(root.rewards)) {
        if (includes(root.rewards, 'hat')) {
          this.owned.add(id)
          if (root.wearingHat !== false) this.worn.add(id)
        }
      } else if (includes(data.owned, id)) {
        this.owned.add(id)
        if (includes(data.worn, id)) this.worn.add(id)
      }
    }
  }

  toJSON(): AlmanacSave {
    return { version: 1, met: [...this.met], observed: [...this.observed], clues: [...this.clues],
      solved: [...this.solved], owned: [...this.owned], worn: [...this.worn], recited: this.recited }
  }

  static load(storage?: Store) {
    try {
      const raw = (storage ?? localStorage).getItem(almanacSaveKey)
      return new AlmanacAndRiddles(raw ? JSON.parse(raw) : undefined)
    } catch {
      const blank = new AlmanacAndRiddles()
      blank.saved = false
      return blank
    }
  }

  save(storage?: Store) {
    try {
      (storage ?? localStorage).setItem(almanacSaveKey, JSON.stringify(this))
      this.saved = true
    } catch { this.saved = false }
    return this.saved
  }

  get hasRecited() { return this.recited }
  get hasHandbook() { return this.met.has('花音') }

  get earnings() {
    let pinecones = (this.recited ? 8 : 0) + (this.owned.has('starCharm') ? 12 : 0)
    let seaGlass = 0
    for (const chest of treasureRiddles) if (this.solved.has(chest.id)) {
      pinecones += chest.pinecones
      seaGlass += chest.seaGlass
    }
    return { pinecones, seaGlass }
  }

  // Call also after 小浪 grants the old hat or the original journal toggles it.
  syncHat(journey: AlmanacJourney) {
    if (journey.rewards.has('hat')) this.owned.add('hat')
    else this.owned.delete('hat')
    if (this.owned.has('hat') && journey.wearingHat) this.worn.add('hat')
    else this.worn.delete('hat')
  }

  toggleOutfit(id: Outfit, journey?: AlmanacJourney) {
    if (journey) this.syncHat(journey)
    if (!this.owned.has(id)) return false
    if (this.worn.has(id)) this.worn.delete(id)
    else this.worn.add(id)
    if (journey) {
      if (id === 'hat') journey.wearingHat = this.worn.has('hat')
      journey.save?.()
    }
    return true
  }

  talk(journey: AlmanacJourney, name: AlmanacNeighbor, reply?: AlmanacReply): AlmanacConversation {
    this.syncHat(journey)
    const first = !this.met.has(name)
    this.met.add(name)
    const before = this.earnings
    const gifts = this.owned.size
    const say = (text: string, ...choices: AlmanacConversation['choices']): AlmanacConversation => {
      const after = this.earnings
      journey.pinecones += after.pinecones - before.pinecones
      if (first || gifts !== this.owned.size || after.pinecones !== before.pinecones) journey.save?.()
      return { kind: 'talk', name, pitch: almanacNeighbors[name].pitch, text, choices }
    }
    const wearing = (id: Outfit) => this.worn.has(id)
    switch (name) {
      case '花音': {
        if (first) return say('嘘，禾风，脚边这片叶子刚才打了个哈欠。送你《离岛生灵与风物观察手帖》！靠近小家伙或奇景，按 R 吹苇笛，或按 E 静静观察。记满五种、十种，都回来给我瞧瞧吧。')
        const count = this.observed.size
        const presents: string[] = []
        if (count >= 5 && !this.owned.has('pinwheelPin')) {
          this.owned.add('pinwheelPin')
          presents.push('五篇啦！这枚竹蜻蜓风车别在头上，连停在原地也知道风往哪儿走。')
        }
        if (count >= 10 && !this.owned.has('starCharm')) {
          this.owned.add('starCharm')
          presents.push('十篇的谢礼也在这儿。流光风铃徽章，还有十二枚琥珀松果。最小的那一枚是寄居蟹替我挑的。')
        }
        if (presents.length) return say(presents.join(''))
        const greeting = wearing('starCharm') ? '听，徽章一响，花都朝你转过来了。' : wearing('pinwheelPin') ? '别动，有只小虫子在搭你的风车！' : ''
        if (count === almanacEntries.length) return say(greeting + '十二篇，刚好装满一本。封底我留白了，想请你画画趴在地上看蚂蚁的我。')
        return say(greeting + `今天记下了 ${count} 种。来，把耳朵也借给手帖用一用。` +
          (this.observed.has('bamboo') ? '灯笼岛上，有谁一边飞一边喊自己的名字呢？' : '水车屋前，有根竹筒会向石头鞠躬。'))
      }
      case '五郎':
        if (!this.recited && !first && reply === 'poem') {
          this.recited = true
          return say('「一盏灯，捞起一船星。」合上了！八枚琥珀松果，算咱俩的稿费。外海看白鸥，翅尖偏哪边，风就往哪边送。汤岛南岬的孤樱，把我这盏白灯夹在枝杈里呢。')
        }
        if (this.recited) return say((wearing('hat') ? '帽绳打个双结，今天风大。' : '今天白鸥都朝着汤岛斜飞。') +
          (this.solved.has(3) ? '你在孤樱下吹的那句，我隔海接上了。' : '南岬的瓶子还在等着收信人哪。'))
        return say('咦，小邮差？这孤礁连个码头也没有，你从那么高的地方滑翔来的？好，接我一句。「一阵风，翻过一页海——」',
          { label: '一盏灯，捞起一船星。', action: 'poem' })
      case '栗丸':
        if (this.owned.has('foxMask')) return say(wearing('foxMask') ? '狐狸大人！劳您高抬贵手，把尾巴后面那只偷饭团的小狸猫放出来。' : '豆豆回家时说，竹笋把他领丢了。我罚竹笋今晚下锅。')
        if (this.met.has('豆豆')) {
          this.owned.add('foxMask')
          return say('原来他在树荫里等我喊「找到啦」……我都喊成「吃饭啦」了。谢谢你捎信！这副夏祭狐狸半面具给你，下回一起躲。')
        }
        return say((first ? '禾风，你见过一根长尾巴的竹笋吗？唉，是我弟弟豆豆，抱着笋跑没影了。' : '饭团都凉了，他还没玩够呀。') +
          '从水车往东南，沿去茶畑的山腰找找。过了竹林，留意大树底下那片会动的阴凉。')
      case '豆豆':
        if (wearing('foxMask')) return say('狐狸姐姐好。禾风？没见过。你俩的鞋倒是一直穿同一双。')
        if (this.owned.has('foxMask')) return say('这回姐姐当鬼。我负责躲。竹笋……竹笋负责晚饭。')
        if (!first) return say('我在等姐姐说「找到啦」。请去水车屋背后的北坡提醒她，别把我这份饭团也吃了。')
        return say('你看不见我。我是一根竹笋。……尾巴？那是根。劳驾告诉水车北坡的栗丸，根饿了，可以来找了。')
      case '玄伯': {
        this.clues.add(4)
        const verse = first ? '「扫尽庭前叶，回身一看，肩上秋。」第四张藏宝诗笺，夹在这片叶子底下。' : wearing('furoshiki') ? '你那包袱抖一抖，够我再扫半天。' : '沙上的水纹，昨夜让一只蜗牛改了几笔。'
        return say(verse + (journey.summitPlayed ? '山巅风铃橹响过了。愿你往后走到寂静处，也有一声清响陪你回家。' : '去吧，山巅还空着一声铃。'))
      }
      case '猿吉':
        if (this.solved.has(3)) return say('孤樱那边的笛声是你呀？水豚君听得一激灵，蜜柑滚到我毛巾上了。')
        return say((wearing('hat') ? '草帽借我盛几只蜜柑？' : '看我头顶这方白毛巾，') +
          '水豚君拿它当果盘。南岸有只系粉线的瓶子，从那儿往东就是孤樱。滑翔想拉高，先顺风滑一截，等披风鼓满再抬头。')
      case '波波': {
        this.clues.add(1)
        const bottle = first ? '这瓶子绕了海湾一整圈！第一张藏宝诗笺给你。照着画找地方，按 R 或 E 吹笛，风之木宝箱就会冒出来。' : ''
        if (this.solved.size >= 2 && !this.owned.has('furoshiki')) {
          this.owned.add('furoshiki')
          return say(bottle + '咦！连两处都找到了？！我得把珍藏的红叶唐草纹风吕敷送你，打个小包袱，宝贝就不会漏进沙子里啦！')
        }
        if (wearing('furoshiki')) return say('包袱鼓鼓的！给我留个角，寄一瓶今年的潮声给明年的我。')
        if (this.solved.size === 4) return say('四只箱子，四种回声。明年轮到我藏啦。')
        return say(bottle || (this.solved.has(1) ? '水车的朱桥东头也卡着一只瓶子，竹节当的瓶塞。' : '看得见两扇海门的浅礁，就在栈桥和防波堤之间。'))
      }
      case '黑泽':
        journey.player.dew = 0
        journey.player.fluff = journey.player.available
        return say((first ? '真有人翻过山背来啊！还好我多带了把勺子。' : wearing('starCharm') ? '徽章叮一声，咖喱刚好开锅。' : '给你留了锅底那层脆饭。') +
          '趁热，海鲜咖喱！露水全干，风绒也蓬起来了。北壁的洞口就在锅边往东。' +
          (this.observed.has('butterfly') ? '原来你也见过那双蓝翅膀。' : '再往高处走，杉林透光的地方有蓝色云蝶。'))
    }
  }

  private target(player: Position, key: 'E' | 'R', live: readonly Sighting[]) {
    let best: Target | undefined
    if (key === 'E') {
      for (const name of almanacNames) {
        const distance = gap(player, almanacNeighbors[name])
        if (distance <= 2.3 && (!best || distance < best.distance))
          best = { kind: 'talk', name, label: `与${name}交谈`, distance }
      }
      for (const bottle of riddleBottles) {
        if (this.clues.has(bottle.id)) continue
        const distance = gap(player, bottle)
        if (distance <= 2.3 && (!best || distance < best.distance))
          best = { kind: 'bottle', bottle, label: '捡起漂流瓶', distance }
      }
    }
    for (const chest of treasureRiddles) {
      if (!this.clues.has(chest.id) || this.solved.has(chest.id)) continue
      const distance = gap(player, chest)
      if (distance <= treasureRadius && (!best || distance < best.distance))
        best = { kind: 'chest', chest, label: '吹响苇笛', distance }
    }
    // A deliberate whistle always solves a held clue in range, even if a
    // passing animal is closer. E competes with every other nearby action.
    if (!this.hasHandbook || (key === 'R' && best)) return best
    for (const entry of almanacEntries) {
      if (this.observed.has(entry.id)) continue
      const distance = observationDistance(player, entry, live)
      if (distance <= entry.radius && (!best || distance < best.distance))
        best = { kind: 'observe', entry, label: '静静观察', distance }
    }
    return best
  }

  /** Optional E prompt, shaped like Expedition.nearbyEvent(). Recheck on keydown. */
  nearbyEvent(journey: AlmanacJourney, live: readonly Sighting[] = []) {
    const target = this.target(journey.player, 'E', live)
    if (target) return { label: target.label, distance: target.distance,
      start: (seconds?: number) => this.interact(journey, 'E', live, seconds) }
  }

  interact(journey: AlmanacJourney, key: 'R' | 'E', live: readonly Sighting[] = [], seconds = clock()): AlmanacEvent | undefined {
    const target = this.target(journey.player, key, live)
    if (!target) return
    switch (target.kind) {
      case 'talk': return this.talk(journey, target.name)
      case 'bottle': {
        const { id, name } = target.bottle
        this.clues.add(id)
        journey.save?.()
        return { kind: 'bottle', id, text: `${name}里藏着一张藏宝诗笺。摊开手账，墨迹还带着海盐的味道。` }
      }
      case 'observe': {
        const { id, name, note } = target.entry
        this.observed.add(id)
        journey.save?.()
        return { kind: 'observe', id, text: `${name} · ${note}` }
      }
      case 'chest': {
        const { id, pinecones, seaGlass, keepsake } = target.chest
        this.solved.add(id)
        this.openedAt.set(id, seconds)
        journey.pinecones += pinecones
        journey.seaGlass += seaGlass
        journey.save?.()
        return { kind: 'chest', id, text: `风之木宝箱破土而出！琥珀松果 × ${pinecones} · 海硝子 × ${seaGlass} · ${keepsake}` }
      }
    }
  }

  /** World renderer samples this in seconds. A restored chest is already open. */
  chestPose(id: Riddle, seconds = clock()) {
    if (!this.solved.has(id)) return
    const age = seconds - (this.openedAt.get(id) ?? -Infinity)
    const rise = smooth(0, .55, age)
    const open = smooth(.48, 1.08, age)
    return { offsetY: -.95 * (1 - rise) + .12 * Math.sin(Math.PI * rise),
      lidRadians: open * 1.92, glow: open * (1 - smooth(1.08, 2.4, age)) }
  }
}

// Watercolour plates use a little displaced pigment under a fine, dry outline.
// Everything is local SVG; the paper edges, captions and hit targets stay sharp.
const repeat = (count: number, paint: (i: number) => string) => Array.from({ length: count }, (_, i) => paint(i)).join('')
const ink = '#3e5151', cream = '#fff9e7', cinnabar = '#c64d35'
function paper(key: string, title: string, palette: readonly [string, string], art: string, map = false) {
  const w = map ? 288 : 160, h = map ? 156 : 108
  const wash = 'shiokaze-wash-' + key, grain = 'shiokaze-grain-' + key
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" width="100%" role="img" aria-label="${title}">
    <title>${title}</title><defs>
    <linearGradient id="${wash}" x2=".15" y2="1"><stop stop-color="${palette[0]}"/><stop offset="1" stop-color="${palette[1]}"/></linearGradient>
    <filter id="${grain}" color-interpolation-filters="sRGB" x="0" y="0" width="100%" height="100%">
      <feTurbulence baseFrequency=".13 .32" numOctaves="3" seed="17" result="grain"/>
      <feDisplacementMap in="SourceGraphic" in2="grain" scale="3" xChannelSelector="R" yChannelSelector="G" result="ink"/>
      <feColorMatrix in="grain" type="saturate" values="0"/><feComponentTransfer><feFuncA type="linear" slope=".3"/></feComponentTransfer>
      <feBlend mode="soft-light" in2="ink"/>
    </filter></defs>
    <rect x="3" y="3" width="${w - 6}" height="${h - 6}" rx="4" fill="${cream}" stroke="#947956" stroke-opacity=".55" stroke-width="2" stroke-dasharray="${map ? '14 2 5 1' : '2 4'}"/>
    <svg x="8" y="8" width="${w - 16}" height="${h - 16}" overflow="hidden">
      <g stroke-linecap="round" stroke-linejoin="round" filter="url(#${grain})">
        <rect width="100%" height="100%" fill="url(#${wash})"/>${art}
      </g>
    </svg></svg>`
}

const ripple = (y: number, color = cream) => `<g fill="none" stroke="${color}" stroke-width="1.6" opacity=".63">${repeat(13,
  i => `<path d="M${i * 53 % 139} ${y + i * 17 % 25}q5 2 ${6 + i % 6 * 2} 0"/>`)}</g>`
const blossom = (x: number, y: number, size: number) => `<g transform="translate(${x} ${y}) scale(${size})">
  ${repeat(5, i => `<ellipse cy="-4" rx="3.2" ry="4.5" fill="${i % 2 ? '#fff5ee' : '#f9c1c2'}" transform="rotate(${i * 72})"/>`)}
  <circle r="2" fill="#d79342"/></g>`
const maple = (x: number, y: number, s: number) => `<g transform="translate(${x} ${y}) rotate(17) scale(${s})">
  <path fill="#bd4025" d="M0 6L-12 3 -6 1 -13 -6 -4 -3 -5 -11 0 -6 3 -16 5 -5 13 -9 9 -1 15 1 4 6Z"/>
  <path stroke="#923c24" fill="none" d="M-2 12L3 -8M0 4L-6 -2M1 3L8 -2"/></g>`
const seaBird = (x: number, y: number) => `<path d="M${x} ${y}q8 -3 12 5q5 -9 13 -8" stroke="${ink}" stroke-width="1.8" fill="none"/>`
const gate = `<path d="M29 79L34 19M83 79L78 19M19 36H92" stroke="#ac3928" stroke-width="7"/>
  <path d="M9 12Q54 20 103 12L95 24H17Z" fill="${cinnabar}"/><path d="M7 11Q55 18 105 11" stroke="${ink}" stroke-width="5" fill="none"/>
  <path d="M52 22H60V35H52Z" fill="#9f4b32"/><path d="M35 44Q55 53 78 44" stroke="#a87538" stroke-width="2" fill="none"/>`
const butterflies = `<path d="M0 2Q-33 -42 -36 -21Q-38 -1 -19 4Q-33 14 -18 23Q-4 26 0 8Q12 31 22 19Q30 8 17 3Q41 -5 32 -26Q21 -37 0 2Z" fill="#275169"/>
  <path fill="#60c8d4" d="M-4 1Q-35 -34 -31 -17Q-28 -1 -4 1M4 0Q27 -33 29 -22Q34 -8 4 0M-3 6Q-23 4 -21 15Q-12 24 -3 6M3 6Q16 23 21 14Q23 6 3 6"/>
  <path stroke="${cream}" stroke-width="2" d="M-27 -13l4 3M24 -18l-3 4M-15 15l2 1M16 12l2 -1"/>
  <path stroke="${ink}" fill="none" stroke-width="2" d="M0 11V-5Q-1 -11 -7 -13M0 -4Q4 -12 7 -12"/>`

const stampArt: Record<Observation, [string, string, string]> = {
  gull: ['#75bdcf', '#fdf2c4', `<circle cx="106" cy="21" r="15" fill="#ffecaf"/>
    <path fill="#418f9a" d="M0 67Q26 58 64 66T144 65V94H0Z"/>${ripple(69)}
    <path fill="#58716b" d="M0 91V76L20 65 45 73 60 92Z"/><path fill="${cream}" d="M19 70L22 40H31L35 71Z"/>
    <path fill="${cinnabar}" d="M17 42L26 32 36 42ZM21 49H32V56H21Z"/>
    <path fill="${cream}" stroke="#648181" d="M76 45Q44 23 11 24Q51 34 61 51L47 58Q75 58 92 49Q99 43 107 46Q103 36 94 40L86 42Q102 19 131 10Q99 10 76 45Z"/>
    <path fill="#e5a33a" d="M104 42L114 46 105 47Z"/><circle cx="100" cy="43" r="1.5" fill="${ink}"/>`],
  calico: ['#f6c882', '#faedc7', `<path stroke="#b6805c" stroke-width="3" d="M0 54H144M0 72H144M34 54L14 92M119 54L133 92"/>
    <ellipse cx="72" cy="74" rx="55" ry="10" fill="#926044" opacity=".33"/>
    <path d="M26 62Q18 33 58 26T110 59Q112 80 65 77Q25 77 26 62Z" fill="${cream}"/>
    <path fill="#cc7034" d="M28 46Q30 29 58 26Q74 47 53 55Z"/><path fill="${ink}" d="M71 25Q98 22 106 46L85 50Z"/>
    <path d="M78 57L80 27 94 37Q102 35 110 39L124 30 121 57Q118 72 98 71T78 57Z" fill="${cream}"/>
    <path fill="${ink}" d="M79 27L99 38Q97 51 78 51Z"/><path fill="#dc863f" d="M124 30L121 53 109 40Z"/>
    <path stroke="${ink}" fill="none" stroke-width="2" d="M86 55q4 4 8 0M105 55q4 4 8 0M98 60l2 2 2 -2"/>
    <path d="M31 48Q6 82 74 69" stroke="#c76635" stroke-width="12" fill="none"/><path d="M54 71l15 -1" stroke="${ink}" stroke-width="12"/>`],
  capybara: ['#edb0a7', '#f8e8c1', `<ellipse cx="71" cy="76" rx="85" ry="25" fill="#92644c"/><ellipse cx="71" cy="71" rx="78" ry="20" fill="#65b5ad"/>
    <path d="M37 69Q34 40 55 36Q82 27 95 49Q115 58 105 73Z" fill="#a56e49"/>
    <circle cx="49" cy="39" r="7" fill="#704735"/><ellipse cx="94" cy="63" rx="17" ry="12" fill="#754839"/>
    <path stroke="#392f2b" stroke-width="2.5" fill="none" d="M59 52q5 4 10 0M94 58l3 1M103 58l2 1"/>
    <circle cx="72" cy="26" r="10" fill="#ee8428"/><path fill="#597348" d="M71 17Q68 6 83 12L72 18Z"/>
    <path stroke="${cream}" opacity=".7" stroke-width="5" fill="none" d="M20 62q14 -12 3 -24t1 -23M122 65q-12 -9 -2 -20t-2 -22"/>${ripple(70)}`],
  tit: ['#87bcca', '#ffe3cd', `<path stroke="#754c40" stroke-width="5" fill="none" d="M-5 87Q54 56 99 65L150 55M105 64L131 25M28 73L12 36"/>
    <path d="M76 53L137 71 130 78 68 60Z" fill="${ink}"/><ellipse cx="64" cy="42" rx="26" ry="23" fill="${cream}"/>
    <path fill="#646268" d="M77 30Q95 39 88 57Q69 52 77 30Z"/>
    <circle cx="48" cy="37" r="2.4" fill="#443c34"/><circle cx="63" cy="36" r="2.4" fill="#443c34"/>
    <path d="M55 42h5l-3 3Z" fill="#936134"/>${blossom(20, 53, 1.3)}${blossom(9, 33, .9)}${blossom(118, 43, 1.45)}${blossom(132, 25, .95)}`],
  koi: ['#5b9c95', '#aed5ac', `<g fill="none" stroke="${cream}" opacity=".68"><ellipse cx="87" cy="41" rx="47" ry="26"/><ellipse cx="87" cy="41" rx="54" ry="33"/></g>
    <path fill="#efe2c0" d="M56 52Q21 38 19 17Q43 19 53 33Q68 19 86 15L72 40Z"/>
    <path fill="${cream}" d="M32 69Q49 65 58 42Q65 22 93 23Q130 31 108 49Q94 59 78 55Q57 75 32 69Z"/>
    <path d="M47 64Q21 51 13 61L25 70 19 84Q39 84 47 64M74 53Q68 70 86 72L90 54Z" fill="#fff1cf"/>
    <ellipse cx="94" cy="35" rx="11" ry="9" fill="#d84a31"/><circle cx="105" cy="45" r="2.2" fill="${ink}"/>
    <path d="M9 6Q-4 33 32 25L16 16 36 16Q32 -1 9 6" fill="#578552"/><circle cx="122" cy="59" r="3" fill="none" stroke="${cream}"/>`],
  crab: ['#88c9c4', '#f9dda2', `<path d="M-5 32Q41 15 88 30T151 28V97H-5Z" fill="#efcf95" stroke="${cream}" stroke-width="4"/>
    <path d="M21 74Q25 37 52 27Q73 18 85 39L91 63Z" fill="#c58354"/>
    <path d="M30 64Q41 23 67 33Q88 47 64 59Q47 64 49 47Q56 38 64 47" stroke="#ffe3aa" stroke-width="5" fill="none"/>
    <g stroke="#ad452c" stroke-width="4" fill="none"><path d="M70 63l-15 7 -3 9M79 64l-11 10 1 6M87 64l5 13M91 61l21 6 3 8M92 57l10 -15M84 55l2 -16"/></g>
    <ellipse cx="86" cy="59" rx="19" ry="10" fill="#df6032"/><circle cx="102" cy="42" r="4" fill="${ink}"/><circle cx="86" cy="39" r="4" fill="${ink}"/>
    <path fill="#e3673e" d="M100 60Q107 44 122 49L116 56 128 55Q122 71 100 60Z"/>`],
  firefly: ['#354d72', '#349997', `<path d="M-4 72Q11 -5 77 7Q125 5 149 75L114 71Q97 19 63 32Q39 35 28 73Z" fill="#8ca4ad"/>
    <path d="M4 58Q29 0 83 12Q107 14 138 51" stroke="#e9deca" stroke-width="5" fill="none"/>${ripple(70, '#91e6df')}
    ${repeat(25, i => `<g transform="translate(${(i * 43) % 132 + 6} ${51 + i * 23 % 37})"><circle r="${3 + i % 5}" fill="#51efde" opacity=".23"/><circle r="${1 + i % 2}" fill="#cfffea"/></g>`)}`],
  butterfly: ['#548581', '#f1e4af', `<path d="M102 0H130L73 92H23Z" fill="#fff2b9" opacity=".56"/>
    <path d="M14 96L26 -4M127 95L118 -3" stroke="#477264" stroke-width="9" opacity=".75"/>
    <g transform="translate(75 49) rotate(-12)">${butterflies}</g><g transform="translate(27 27) rotate(22) scale(.39)">${butterflies}</g>`],
  bamboo: ['#93bd85', '#fbe2a4', `<path d="M9 77Q32 54 65 76T145 68V94H0Z" fill="#639e96"/><path d="M63 94Q63 58 101 67L130 94Z" fill="#706e59"/>
    <path stroke="#546638" stroke-width="11" d="M67 43V84M20 57V8L52 17"/><path d="M46 36L115 58" stroke="#879139" stroke-width="17"/>
    <path d="M46 32L113 54" stroke="#d3c968" stroke-width="4"/><ellipse cx="45" cy="36" rx="5" ry="8" fill="#4a5032" stroke="#e3da91" stroke-width="2"/>
    <path stroke="#f4e3af" stroke-width="3" d="M78 40L73 54M55 40V39M121 48l6 -8M125 55l10 -2"/>
    <path stroke="#ebfffa" stroke-width="3" d="M51 21l-3 7M40 44l-1 4"/>${ripple(78)}`],
  torii: ['#f7b58b', '#fff3c0', `<circle cx="108" cy="29" r="17" fill="#fff5cb"/><path d="M0 62L31 51 64 60 126 45 146 51V92H0Z" fill="#719595"/>
    <path d="M0 63H144V92H0Z" fill="#519da6"/><g transform="translate(14 0) scale(.94)">${gate}</g>
    <path d="M43 75l4 3 -5 5 6 8M92 74l-4 5 6 5 -4 7" stroke="#d6694c" stroke-width="5" fill="none"/>${ripple(69)}`],
  moss: ['#f7d694', '#f7eacb', `<g fill="none" stroke="#b09c77" stroke-width="1.4" opacity=".8">${repeat(7, i =>
    `<ellipse cx="70" cy="60" rx="${32 + i * 9}" ry="${11 + i * 4}"/>`)}</g>
    <path d="M30 60Q29 37 48 35L60 17Q94 12 99 38L111 62Q77 78 30 60Z" fill="#626863"/>
    <path d="M29 54Q28 32 47 33Q54 9 80 17Q100 19 103 45Q91 38 83 48Q60 34 54 53Q41 46 29 54Z" fill="#668542"/>
    <path d="M43 39L59 23 82 22" stroke="#a6ae50" stroke-width="6" fill="none"/>${maple(80, 31, .77)}${maple(119, 69, .56)}`],
  light: ['#4f8085', '#f2c170', `${repeat(10, i => `<path d="M${i * 17} 96l${i % 3 * 5 - 4} -101" stroke="#2f5557" opacity="${.3 + i % 3 * .2}" stroke-width="${4 + i % 4}"/>`)}
    <path d="M87 0H108L64 92H15ZM115 0H123L89 92H79Z" fill="#fff4af" opacity=".77"/>
    <path d="M0 90Q31 68 72 81T144 68V94H0Z" fill="#567454"/>${repeat(15, i => `<circle cx="${30 + i * 43 % 79}" cy="${12 + i * 17 % 63}" r="1.4" fill="${cream}"/>`)}`],
}

export function observationStamp(id: Observation) {
  const [sky, ground, art] = stampArt[id]
  return paper(id, almanacEntries.find(entry => entry.id === id)!.name, [sky, ground], art)
}

const pathTo = (d: string, x: number, y: number) => `<path d="${d}" fill="none" stroke="#794931" stroke-width="2.3" stroke-dasharray="3 6"/>
  <g transform="translate(${x} ${y}) rotate(-12)"><circle r="12" fill="#fff4ca" opacity=".8"/>
    <path d="M-6 -7L7 6M-6 7L6 -6" stroke="#b63021" stroke-width="4"/></g>`
const seaWash = `<path d="M-5 52Q35 49 70 53T160 52T275 54V144H-5Z" fill="#66a8a2" opacity=".78"/>
  ${ripple(58)}<g transform="translate(135 11)">${ripple(50)}</g>`
const oldTree = (autumn: boolean) => `<path d="M-14 4Q-3 -6 -8 -33L-32 -53 -7 -42 -2 -64 4 -39 40 -63 13 -36Q0 -16 10 -6L34 4 4 2 -5 8Z" fill="#76523d"/>
  <path d="M-5 -3L-2 -29 25 -48M-4 -35L-32 -63" stroke="#976842" stroke-width="3" fill="none"/>
  ${repeat(26, i => {
    const x = i * 53 % 93 - 46, y = -72 + i * 13 % 31 + Math.abs(x) * .25
    const paint = (autumn ? ['#b63925', '#db6529', '#e1902f'] : ['#f5b7b2', '#e69598', '#ffdfcd'])[i % 3]
    return `<ellipse cx="${x}" cy="${y}" rx="${9 + i % 8}" ry="${7 + i % 6}" fill="${paint}" opacity=".78"/>`
  })}`
const mapArt: Record<Riddle, string> = {
  1: `${seaWash}${seaBird(64, 21)}${seaBird(114, 28)}
    <path d="M-5 77Q1 30 42 31Q80 29 94 77L70 80Q63 46 42 49Q19 49 18 76Z" fill="#fff9e5" stroke="#86998b" stroke-width="2"/>
    <path d="M7 56L26 38 51 37M70 48L85 72" stroke="#d4d3b7" stroke-width="4" fill="none"/>
    <g transform="translate(177 10) scale(.82)">${gate}</g>
    <path d="M-4 107Q64 83 128 115L190 112 276 98V149H-5Z" fill="#efd591"/>
    <path d="M69 111L78 89 105 90 114 111ZM105 113L122 100 148 104 154 117Z" fill="#7b8275"/>
    <path d="M168 121L182 63 193 63 200 121Z" fill="#a16a45" stroke="#744734" stroke-width="2"/>
    ${repeat(6, i => `<path d="M${180 - i * 2} ${70 + i * 9}h${14 + i * 3}" stroke="#edc68d" stroke-width="2"/>`)}
    ${pathTo('M187 72Q204 142 140 121L126 112', 123, 108)}`,
  2: `<path fill="#95b57c" d="M0 46Q73 -10 124 31T272 20V140H0Z"/>
    <path fill="#72b2a5" d="M114 32Q179 51 163 76Q156 102 235 142H37Q141 102 131 80T114 32Z"/>
    <path fill="#f5ddaa" d="M16 59V22H85V59Z"/><path fill="#53695a" d="M1 25L26 3H74L96 25Z"/>
    <g stroke="#795039" stroke-width="3" fill="none"><circle cx="84" cy="45" r="24"/><circle cx="84" cy="45" r="18"/>
      ${repeat(8, i => `<path d="M84 45v23" transform="rotate(${i * 45} 84 45)"/>`)}</g>
    <path d="M33 101Q135 7 242 101" stroke="#833d2f" stroke-width="12" fill="none"/>
    <path d="M33 95Q135 1 242 95M34 79Q135 -16 242 79" stroke="#da502a" stroke-width="5" fill="none"/>
    ${repeat(9, i => `<path d="M${37 + i * 25} ${27 + (i - 4) ** 2 * 2.9}v19" stroke="#ba3824" stroke-width="4"/>`)}
    <path d="M83 104Q92 73 128 85L151 103Z" fill="#708453"/>${ripple(104)}
    ${pathTo('M248 114Q215 140 172 112T140 95', 137, 89)}`,
  3: `<circle cx="185" cy="28" r="19" fill="#fff1b2"/>${seaWash}
    <path fill="#738b78" d="M182 70L204 58 226 55 255 62 269 72Z"/>
    <path fill="${cream}" stroke="#6d7e70" stroke-width="1.5" d="M213 60L218 26H229L234 60Z"/>
    <path fill="${cinnabar}" d="M211 27L223 18 236 27ZM216 33H231V39H216Z"/>
    <path fill="#896650" d="M0 92L95 77 164 92 136 135 113 144H0Z"/>
    <path fill="#a6b26d" d="M0 79Q47 68 94 77L176 93 145 106 0 132Z"/>
    <g transform="translate(85 91)">${oldTree(false)}</g>
    ${blossom(57, 31, 1.3)}${blossom(97, 37, 1)}${blossom(148, 57, .65)}${blossom(177, 76, .5)}
    ${pathTo('M9 104Q46 77 83 99T130 98', 140, 93)}`,
  4: `<circle cx="222" cy="30" r="18" fill="#f9ab53"/>${seaWash}
    <path d="M0 49L50 49 202 112 245 144H0Z" fill="#edd09b"/>
    <path d="M12 59V27H61V57Z" fill="#b26135"/><path d="M0 29Q24 23 35 8Q55 27 78 27L65 33H5Z" fill="#5a6153"/>
    <path d="M25 60V36H47V60Z" fill="#74432d"/>
    ${repeat(4, i => `<path d="M-4 ${67 + i * 7}q35 -15 79 2" stroke="#b79a6d" stroke-width="1.5" fill="none"/>`)}
    <path d="M117 101L151 78 195 90 228 109 203 129 124 123Z" fill="#766f60"/>
    <path d="M117 101L151 78 195 90 228 109 152 112Z" fill="#aaa27f"/>
    <g transform="translate(139 91)">${oldTree(true)}</g>
    ${maple(104, 40, .8)}${maple(164, 26, .7)}${maple(212, 79, .65)}${maple(244, 116, .5)}
    ${pathTo('M36 58C4 139 80 96 108 114Q140 127 176 100', 179, 98)}`,
}

export function treasureMap(id: Riddle) {
  const clue = treasureRiddles.find(item => item.id === id)!
  return paper('map-' + id, clue.title + ' · ' + clue.poem, ['#e3d7ac', '#fff1cb'], mapArt[id], true)
}

function cards(content: string, width: number) {
  return `<div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,${width}px),1fr));gap:1em;align-items:start">${content}</div>`
}

export function renderAlmanac(book: AlmanacAndRiddles) {
  if (!book.hasHandbook) return '<p>向日葵花坡旁，有只白兔正趴在地上，拿放大镜看一片叶子。</p>'
  return `<h3>离岛生灵与风物观察图鉴 · ${book.observed.size} / ${almanacEntries.length}</h3>
    <p>靠近生灵或风物，按 R 吹苇笛，或按 E 观察。记下五种、十种时，记得回花坡找花音。</p>` +
    cards(almanacEntries.map(({ id, name, habitat, note }, index) => {
      const seen = book.observed.has(id)
      return `<figure style="margin:0">${seen ? observationStamp(id) :
        `<div style="aspect-ratio:160/108;display:grid;place-items:center;border:2px dashed #bda67e;border-radius:6px;opacity:.7">拾景 · ${index + 1}</div>`}
        <figcaption><b>${seen ? name : '待观察'}</b><br><small>${habitat}</small>${seen ? `<p>${note}</p>` : ''}</figcaption></figure>`
    }).join(''), 156)
}

export function renderRiddles(book: AlmanacAndRiddles) {
  return `<h3>离岛藏宝诗笺 · ${book.solved.size} / ${treasureRiddles.length}</h3>
    <p>画里藏着吹笛的地方。到那里按 R 或 E，让风捎来箱子。</p>` +
    cards(treasureRiddles.map(({ id, source, title, poem, keepsake }) => {
      if (!book.clues.has(id)) return `<section><h4>未拆的诗笺 · ${id}</h4><small>${source}</small></section>`
      return `<figure style="margin:0">${treasureMap(id)}<figcaption><small>${source}</small>
        <h4>${title}</h4>${poem}${book.solved.has(id) ? `<p><b>已珍藏 · ${keepsake}</b></p>` : ''}</figcaption></figure>`
    }).join(''), 245)
}

/** Append inside the existing .rumors container. */
export function renderAlmanacRumors(book: AlmanacAndRiddles) {
  return almanacNames.filter(name => book.met.has(name)).map(name => {
    const person = almanacNeighbors[name]
    return `<section><h3>${name}</h3><small>${person.role}</small><p>${person.note}</p></section>`
  }).join('')
}

const wearLabel = (on: boolean) => on ? '穿戴中 · 取下' : '已收好 · 穿戴'
export function renderOutfits(book: AlmanacAndRiddles, journey?: AlmanacJourney) {
  if (journey) book.syncHat(journey)
  return outfitIds.map(id => {
    const { name, hint } = outfits[id], on = book.worn.has(id)
    return `<div class="mail">${name}${book.owned.has(id)
      ? `<button type="button" data-outfit="${id}" aria-label="${name}" aria-pressed="${on}">${wearLabel(on)}</button>`
      : `<small>${hint}</small>`}</div>`
  }).join('')
}

/** Run after inserting renderOutfits. Rebinding replaces handlers, preserving focus. */
export function bindOutfits(root: ParentNode, book: AlmanacAndRiddles, journey?: AlmanacJourney) {
  root.querySelectorAll<HTMLButtonElement>('button[data-outfit]').forEach(button => {
    const id = outfitIds.find(key => key === button.dataset.outfit)
    if (!id) return
    button.onclick = () => {
      if (!book.toggleOutfit(id, journey)) return
      if (!journey) book.save()
      const on = book.worn.has(id)
      button.setAttribute('aria-pressed', String(on))
      button.textContent = wearLabel(on)
    }
  })
}
