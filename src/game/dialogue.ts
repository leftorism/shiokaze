import { isTraveler, type Activity, type Expedition, type TalkableResident, type Traveler } from './expedition'
import { islandPrintCount } from './anglingAndGyotaku'
import { SOUND_POSTCARDS } from './v25Contracts'
import { PHOTO_COMMISSIONS, WILDLIFE_SPECIES, type PhotoCommissionId } from '../game/v26Contracts'

export const neighborsBook: Record<TalkableResident, { role: string; note: string; pitch: number }> = {
  松伯: { role: '春洲初航港的老邮差', note: '邮戳上只有日期，没有时辰。松伯说，绕远一点也没关系。', pitch: 262 },
  小浪: { role: '夏滨球场的小队长', note: '他在沙地上画了条歪歪的边线，好把我的脚印也圈进去。', pitch: 494 },
  波波: { role: '东岸渔舍的老渔夫', note: '水獭爷爷的胡须一抖一抖，和浮漂一个节拍。', pitch: 294 },
  茶婶: { role: '石垣茶屋的主人', note: '她把茶叶包了三层，怕海风先偷喝一口。', pitch: 349 },
  云婆婆: { role: '樱见汤屋的主人', note: '她捞起一瓣落樱，轻轻贴在我的手背上。', pitch: 311 },
  墨墨: { role: '见晴台的小画师', note: '画里的海很大，画板却只往栏杆那边挪了一寸。', pitch: 330 },
  阿澈: { role: '秋洲合掌水车坊的发明家', note: '六个竹圈，六种绳结。他说风也要认路。', pitch: 415 },
  璃音: { role: '岚岛的风铃匠', note: '她举起一枚蓝风铃，透过去，远处的船正好装在里面。', pitch: 554 },
  花音: { role: '压花见习生', note: '夹子里有一枚很像翼膜的蒲公英。', pitch: 587 },
  栗婶: { role: '茶坡的采茶人', note: '竹篓上搭着一片遮眉的茶叶。', pitch: 370 },
  豆豆: { role: '雾林小小探险家', note: '笋尖比他的耳朵还高。', pitch: 659 },
  黑太: { role: '橘帽登山客', note: '背包里叮当作响。', pitch: 392 },
  猿吉: { role: '守着柚子桶的汤客', note: '头顶的毛巾纹丝不动。', pitch: 247 },
  玄叔: { role: '岚山古祠守', note: '扫帚靠在桥栏边听风。', pitch: 220 },
  五郎: { role: '白鸥灯台守', note: '三十年没看腻一片海。', pitch: 196 },
  团子: { role: '秘湾营地的三花猫', note: '会数小鱼干。', pitch: 740 },
}
export type Reply = 'chat' | 'ask' | 'more' | 'show' | 'borrow' | 'giveOpener' | 'refill' | 'takeBasket' | 'giveBasket'
  | 'promiseFish' | 'feed' | 'press' | 'launch' | 'rescue' | 'report' | 'focus' | 'bottle' | 'towel' | 'potato' | 'tied' | 'deliverOldPostcard' | 'showCommissionPhoto'
export interface Choice { label: string; action: Reply | Extract<Activity, 'battledore' | 'flightTrial'> }
export interface Conversation { name: TalkableResident; text: string; choices: Choice[] }

const specimens = [
  ['main', '潮音镜海本洲的向日葵金瓣'], ['spring', '吉野千本樱洲的落樱粉瓣'],
  ['autumn', '岚山红叶神洲的红枫叶'], ['east', '鸣砂风琴群礁的金色海麦穗'],
] as const
const missingLeaves = (journey: Expedition) => specimens.filter(([island]) => !journey.visited.has(island)).map(([, leaf]) => leaf)
const hasFish = (journey: Expedition) => Object.keys(journey.gyotaku).length > 0
const choice = (action: Choice['action'], label: string): Choice => ({ action, label })
const serve = choice('battledore', '来，发球吧！')
const fly = choice('flightTrial', '迎风试飞')
const borrow = choice('borrow', '替黑太借一把小开罐器')
const takeBasket = choice('takeBasket', '我顺路爬石垣，帮你把朝露茶篓捎给茶婶吧！')
const press = choice('press', '把沿途收集的四岛花叶夹进压花夹')
const launch = choice('launch', '帮豆豆把折好的竹叶小船放进涌泉口')
const scope = choice('focus', '能帮我调一调青铜远望镜吗？')
const bottle = choice('bottle', '北岸漂流瓶里，谁在用饭盒盖眨眼呀？')

const photoResponses: Record<PhotoCommissionId, string> = {
  'comm-harbor-post': '原来从海上望回来，夏港的青瓦邮便舍这么小呀……难怪每次天快黑时，我总想把门廊那盏灯再拨亮一点。来，这张我就夹在邮局窗边啦。',
  'comm-cloud-sea': '你连那么高的云海都拍下来了！你看云缝里露出的白鸥岛……明天我也把画架再往前挪半步试试。',
  'comm-fish-school': '瞧！最大那尾躲在礁影后头偷看呢，跟我小时候头一回学扎猛子一个样。这张鱼影帖我挂在鱼篓旁咯！',
  'comm-morning-tea': '拍得真好，连第一沸茶烟往哪边飘都看得清。来，席上给你多温了一只青瓷小杯，跑累了随时回来喝。',
  'comm-night-arch': '你把海拱下那些一闪一闪的微光也收进纸里了呀……真奇怪，明明相片不会响，看着却像听见了夜潮。',
  'comm-lit-beacon': '我在塔顶守了这么多年海，还是头一回知道，夜航船上的人远远望见灯塔，是这样安稳的一点暖光。我把它夹进值班日志里了。',
}

function pendingPhoto(journey: Expedition, name: TalkableResident) {
  return PHOTO_COMMISSIONS.find(({ client, id }) => client === name &&
    journey.completedCommissions?.has(id) && !journey.acknowledgedCommissions?.has(id))
}

const handoffs = new Set<Choice['action']>([
  'giveOpener', 'giveBasket', 'deliverOldPostcard', 'borrow', 'rescue', 'report', 'show', 'feed', 'press',
])
const fullAlbum = (j: Expedition) => j.completedCommissions?.size >= PHOTO_COMMISSIONS.length
const fullGuide = (j: Expedition) => j.photographedWildlife?.size >= WILDLIFE_SPECIES.length
const countText = new Intl.NumberFormat('zh-CN-u-nu-hanidec', { useGrouping: false })
const totalName = (n: number) => n < 20 && n >= 10 ? '十' + (n % 10 ? countText.format(n % 10) : '') : String(n)
const wildlifeCount = totalName(WILDLIFE_SPECIES.length)
const voiceCount = totalName(SOUND_POSTCARDS.length)
const fullVoices = (j: Expedition) => j.recordedVoices?.size >= SOUND_POSTCARDS.length

// The first sound reaches each island before news of the postman's return.
const chimeGreetings: Record<Exclude<TalkableResident, '松伯' | '黑太'>, [string, string]> = {
  小浪: ['山顶风铃一响，球落地了，谁也没顾上捡！', '你回来啦！那天听见风铃，大家就把你那边的沙地耙平了。'],
  波波: ['云顶那声铃传到渔舍，我这浮漂也点了点头。', '听见归港的船铃，我就知道，挂风铃的小家伙回来喽。'],
  茶婶: ['山上的风铃一响，茶叶梗就竖起来啦。', '打从听见云顶的风铃，这只杯子就没收过。等到你啦。'],
  云婆婆: ['云顶的铃声过海时，一池子人都把耳朵露出来了。', '风铃响过以后，天天有人问我，送铃的孩子回港了没有。'],
  墨墨: ['云顶的风铃响了，我在画上点了一小笔红绳。', '那幅画添了最后一笔。风铃底下，往家飞的你。'],
  阿澈: ['山顶铃响那会儿，我把水车停了一小会儿。', '铃声从云顶到水车坊只用一眨眼。你绕了好远才到家呀。'],
  璃音: ['云顶的主风铃响了。我手里这只，还没系舌头呢，也在颤。', '主风铃的回声都散了，才听见你上台阶。脚步声也好听。'],
  花音: ['云顶铃响的时候，蒲公英一下子全出发了！', '风铃替你报了平安。这朵蒲公英，等你回来才肯开。'],
  栗婶: ['山上铃声落到茶垄里，我这把老腰也跟着直了直。', '风铃响那天留的嫩芽，刚好够给归港的小邮差泡一杯。'],
  豆豆: ['笋说山顶的风铃响了！我爬到它头上，也听见啦！', '你回港啦！我跟笋打赌，风铃和你谁先到，输了一颗糖。'],
  猿吉: ['山上的风铃一响，我一抬头……嘘，别告诉毛巾。', '风铃捎话说你回家了。我把最香的柚子捞回来啦。'],
  玄叔: ['云顶传来一声铃，我把扫帚搁下，等它过完桥。', '铃声先过了桥，脚步声后到。两回我都认得是你。'],
  五郎: ['云顶的风铃传到塔上，我朝山尖眨了两下灯。', '风铃响过那晚，日志上添了一行小字。小邮差，平安归港。'],
  团子: ['咪？（云顶的风铃响过，团子的两只耳朵还朝着山尖。）', '喵呜！（山顶风铃一响就竖起来的那只耳朵，这会儿正贴着你的脚背。）'],
}

// The innkeeper writes from the summer harbour. Only cite places actually
// sketched, even when the first three postcards came from the same season.
export function innkeeperNote(j: Expedition) {
  if (!j.quests.momoBrave || !j.postcards.size) return ''
  const first = j.postcards.values().next().value
  return `夏港旅舍老板的留言　「墨墨寄来的四时明信片，我贴在了房门背面。昨晚的客人认出《${first}》，说推开这扇门，就能回趟家。」`
}

function islandMemory(j: Expedition, name: TalkableResident) {
  switch (name) {
    case '猿吉': return j.quests.ginzanWarmth ? '夜里过银山桥，认准汤屋那扇亮窗。门阶下的木屐烘得暖暖的，挑双合脚的吧。' : ''
    case '墨墨': return j.quests.koiCompanion ? '双鲤浮庭那道金色的旋风，我画了三遍。最后添上你的小翅膀，才看出是两尾金鲤在陪你飞。' : ''
    case '松伯':
      if (j.quests.leafBoatFound && !j.quests.bellDelivered)
        return '咦，这封秋洲水车坊的回信，怎么在你口袋里响？快送到涌泉口去，豆豆天天来问我呢。'
      if (j.quests.bellDelivered && !fullAlbum(j))
        return '豆豆给我听了秋洲水车坊的回信。干了一辈子邮差，头一回听见一封信笑出声来。'
      return fullAlbum(j) ? '六张委托都拍齐啦！我把窗台上的天竺葵挪开了，正好摆得下。' : ''
    case '团子': return fullGuide(j) ? '喵！（' + wildlifeCount + '种生灵都拍齐了。团子把图鉴从头翻到尾，又翻回三花猫那页，呼噜声大了一倍。）' : ''
    case '花音': return fullGuide(j) ? wildlifeCount + '种生灵，一页都没空着！我把凤蝶那页挨着压花夹放，好像它又飞回来采蜜了。' : ''
    case '璃音': return fullVoices(j) ? '你的风铃里，群岛的' + voiceCount + '道旬音都齐啦！仔细听，竹笕一停，杉林里的小雨蛙就接上了。' : ''
    case '波波':
      if (j.bestRegatta > 0) return '帆船赛那天，你的白帆一穿过海蚀拱门，我才想起把咬钩的鱼提起来！'
      return j.bestSkyglide > 0 ? '你在云海上穿过风圈，鱼群跟着你的影子游了好远。老头子我也跟着划了两桨。' : ''
    case '阿澈':
      if (j.bestSkyglide > 0) return '云海滑翔那趟，你的翼尖从云里划下来，我举着秒表，竟忘了按停。'
      return j.bestRegatta > 0 ? '你的白帆从海拱底下闪出来那一刻，我才看懂那阵风怎么转弯。借我一张纸！' : ''
    case '小浪':
      if (j.bestRegatta > 0 && j.bestSkyglide > 0) return '白帆穿海拱，翅膀划过云海，两场比赛我都看啦！这回换你看我发球！'
      if (j.bestRegatta > 0) return '你的白帆钻出海拱那会儿，我举着球拍在岸上挥，你看见没？'
      return j.bestSkyglide > 0 ? '你从云海滑翔下来的时候，影子正好压线！我判你得一分！' : ''
    default: return ''
  }
}

export function travelerNews(journey: Expedition, name: Traveler) {
  const story = journey.quests
  switch (name) {
    case '黑太': return story.canOpener || story.cocoaShared
    case '栗婶': return story.teaBasket || story.firstBuds
    case '团子': return story.catPromise || story.luckyShell || hasFish(journey) || fullGuide(journey)
    case '花音': return story.flowersPressed || !missingLeaves(journey).length || fullGuide(journey)
    case '豆豆': return story.leafBoatLaunched
    case '五郎': return story.telescope || story.bottleRead || journey.completedCommissions?.has('comm-lit-beacon')
    case '猿吉': return story.footbath || story.summerEma || story.towelSecret
    case '玄叔': return story.sweetPotato || story.galleryHeard || story.autumnStory
  }
}

export function talk(journey: Expedition, name: TalkableResident, reply?: Reply): Conversation {
  const hadFlute = journey.tools.reedFlute
  const first = journey.meet(name)
  const story = journey.quests
  const greeting = !reply || reply === 'chat'
  const photo = pendingPhoto(journey, name)
  if (reply === 'showCommissionPhoto' && photo && !(first && name === '松伯')) {
    if (journey.acknowledgeCommission) journey.acknowledgeCommission(photo.id)
    else {
      journey.acknowledgedCommissions ??= new Set()
      journey.acknowledgedCommissions.add(photo.id)
      journey.save?.()
    }
    return { name, text: photoResponses[photo.id], choices: [] }
  }
  const receivingTea = name === '云婆婆' && story.teaParcel
  const greetingOnly = !first && !reply && isTraveler(name) && !travelerNews(journey, name)
  const say = (text: string, ...choices: Choice[]): Conversation => {
    if (greeting) {
      // Keep hand-offs, tool instructions and the first dispatch in their original order.
      const handoff = receivingTea || choices.some(c => handoffs.has(c.action) || (c.action === 'bottle' && !story.captainStory))
      if ((story.summitChimeHung || story.homecoming) && name !== '松伯' && name !== '黑太' && !handoff)
        text = chimeGreetings[name][story.homecoming ? 1 : 0] + text
      if (!first || name !== '松伯') text += islandMemory(journey, name)
      if (photo) choices.push(choice('showCommissionPhoto', '给你看刚拍下的《' + photo.title + '》'))
    }
    return { name, text, choices: greetingOnly ? [] : choices }
  }
  const record = (changes: Partial<typeof story>) => {
    Object.assign(story, changes)
    if (changes.towelSecret || changes.luckyShell || changes.waterfallPostcardDelivered) journey.reconcile()
    journey.save()
  }
  const flute = hadFlute ? '' : '这支青芦苇笛送你。'
  const needsOpener = journey.metTravelers.has('黑太') && !story.canOpener && !story.cocoaShared
  if (needsOpener && reply === 'borrow' && (name === '松伯' || name === '阿澈')) {
    record({ canOpener: true })
    return say(name === '松伯' ? '原来是他的！一早就在码头捡到这把便携开罐器。我还纳闷，谁给它织了顶小橘帽？'
      : '工具卷第三格。拿去吧，这把便携开罐器连左撇子也能用。黑太呀，上回拿着罐子来借，倒是忘了带走罐子。',
    choice('tied', '我把它拴在邮包带上，这回丢不了！'))
  }
  if (reply === 'tied' && story.canOpener && (name === '松伯' || name === '阿澈'))
    return say('记得跟黑太说，喝完别急着走，等雾散一点再上云顶。')
  switch (name) {
    case '黑太': {
      const summit = story.homecoming ? '恭喜登顶！风铃都响到港口了，你还肯回山里来坐坐。' : journey.summitChimeHung ? '听见了！恭喜登顶！' : ''
      const hand = choice('giveOpener', '把开罐器递给黑太')
      if (reply === 'giveOpener' && story.canOpener && !story.cocoaShared) {
        journey.warmUp()
        record({ canOpener: false, cocoaShared: true })
        return say('铛——噗！快，把杯子凑过来。咱俩碰一个！哎呀，你翅尖的露珠都化了。风绒满满，暖身 180 秒！',
          choice('more', '一罐给你，一罐给我，那第三罐呢？'))
      }
      if (reply === 'refill' && story.cocoaShared) {
        journey.warmUp()
        return say('半杯，照旧。还有半杯的地方，给你放了满满的奶泡。风绒回满，又能暖和 180 秒啦！', choice('more', '那第三罐，还留着吗？'))
      }
      if (reply === 'more') return say(story.cocoaShared ? story.homecoming ? '第三罐已经分出去啦。现在轮到那位没带杯子的朋友，往山上背可可了。' : '第三罐留在这儿。等哪天，另一个忘带东西的家伙也爬上来。'
        : '你往山下跑，我就在这儿看着罐子。放心，没开罐器，我一口也偷喝不着。')
      if (reply === 'ask') return say(story.cocoaShared ? '你听，空罐子也能唱歌。对着山谷敲一下，过一会儿，山就给咱俩回个礼。'
        : '我在汐见夏港系了回鞋带，大概就落在那儿了。松伯常去码头，秋洲合掌水车坊的阿澈也有个工具卷。',
      story.canOpener ? hand : choice('more', story.cocoaShared ? '那第三罐，是留给大山的？' : '替我看好那罐奶泡最多的！'))
      if (story.cocoaShared) return say(summit + '听脚步就知道是你。杯子一直搁在背包最上头呢。',
        choice('refill', '再讨半杯热可可暖身'), choice('ask', '空罐子怎么还背着呀？'))
      return say(summit + (story.canOpener ? '你邮包上叮叮当当的，该不会是……' : first
        ? '睡垫，带了。热可可，一、二、三罐。开罐器……在汐见夏港。我背着三罐热乎乎的石头爬了半天！'
        : '手倒是捂暖了，肚子还在咕噜。要是能借到一把小开罐器就好啦。'),
      ...story.canOpener ? [hand] : [], choice('ask', '我耳朵尖，帮你听听开罐器落哪儿了？'))
    }
    case '栗婶': {
      if (reply === 'takeBasket' && !story.teaBasket && !story.firstBuds) {
        record({ teaBasket: true })
        return say('嘘，千万别说我还坐在这块石头上喘气呀。朝露都挂在头道芽上，篓子别斜了。', choice('more', '那我就说，您在数石阶！'))
      }
      if (reply === 'more') return say(story.firstBuds ? '可不！她说不等我，杯子倒是每年都烫两只。' : '好主意。要是她问数了几级……就说我老数到第三块，得重来。')
      if (reply === 'ask') return say(story.firstBuds ? '我才爬到一半，她就端着两杯茶下来接我。偏说是下山洗杯子。'
        : '石垣上头穿过茶垄，就见着茶屋的伞了。你闻闻，第一篓芽，连露水都是甜的。',
      story.firstBuds || story.teaBasket ? choice('more', story.firstBuds ? '她还给您温着杯子呀？' : '我就说您在数石阶。') : takeBasket)
      if (story.firstBuds) return say('我说她怎么知道我坐哪儿。原来每年第三块青石上的苔，都被我坐成了个圆！', choice('ask', '您怎么比我还快呀？'))
      return say(story.teaBasket ? '一路小心，朝露茶篓就交给你了。我再歇……半口气。' : first
        ? '呼……茶篓里这群小家伙，一级台阶也没爬，倒比我先出了一身汗。' : '来，分你半块青石坐。再往上就是老姐妹的茶屋啦。',
      ...story.teaBasket ? [] : [takeBasket], choice('ask', '茶叶的汗也有茶香吗？'))
    }
    case '团子': {
      if (reply === 'feed' && hasFish(journey) && !story.luckyShell) {
        record({ luckyShell: true, catPromise: false })
        return say('呼噜噜……（团子眯眼舔净鱼尾，把碟子一翻，从猫窝边扒拉出一枚温润发亮的猫爪幸运贝，推到你掌心。贝壳背面，别着一枚潮音海螺徽章。）', choice('more', '这是我的邮资吗？郑重签收！'))
      }
      if (reply === 'promiseFish' && !hasFish(journey) && !story.luckyShell) {
        if (!story.catPromise) record({ catPromise: true })
        return say('喵！（一只爪子往东岸渔舍的方向一指，另一只搭在你的鞋尖上。）', choice('more', '拉过爪了，不许反悔。'))
      }
      if (reply === 'more') return say(story.luckyShell ? '咪。（粉爪垫在手账上按了一下。章也盖好了。）' : '喵呜。（尾巴尖勾成一枚小小的鱼钩。）')
      const fish = hasFish(journey) ? choice('feed', '从鱼篓分一条新鲜小鱼给团子') : journey.tools.fishingRod
        ? choice('promiseFish', '竹钓竿有啦，第一条小鱼就给你！') : choice('promiseFish', '等我去向波波爷爷讨根竹钓竿，给你钓条真小鱼！')
      if (reply === 'ask') return say(story.luckyShell ? '呼噜。（团子把肚皮挪开一点，给你留了块晒热的毯子。）'
        : '喵、喵。（团子把碟子翻给你看。背面画着两条。）', story.luckyShell ? choice('more', '借我一只爪子当邮戳吧。') : fish)
      if (story.luckyShell) return say('呼噜噜。（团子拿鼻子碰了碰邮包上的贝壳。）', choice('ask', '我能在你旁边晒一会儿吗？'))
      return say(first ? '喵？（三花猫把篝火旁的空碟推到你脚边。碟底画着一条小鱼干。）' : '喵。（团子瞅瞅鱼篓，又瞅瞅你，轻轻敲了敲空碟。）',
        fish, choice('ask', '一条呀？我可要记进手账的。'))
    }
    case '花音': {
      const missing = missingLeaves(journey)
      if (reply === 'press' && !missing.length && !story.flowersPressed) {
        record({ flowersPressed: true })
        return say('轻点儿合上……好了！你翻翻手账，《群岛四季压花笺》就夹在里面。海麦穗的尖尖，正好搭在樱花瓣上。', choice('more', '夹子中间还空了一小块呢。'))
      }
      if (reply === 'more') return say(story.flowersPressed ? '拿手对着光看。那块没压花的地方，像不像你张开翼膜，正从四座岛上飞过去？'
        : '不用专程去摘。落在邮包褶子里的就很好。每到一座岛，记得替我带一阵风回来。')
      if (reply === 'ask') return say(story.flowersPressed ? '有一片金瓣卷了边。压了三天，它还是想朝着太阳。'
        : '本岛的向日葵金瓣，吉野千本樱洲的落樱粉瓣，岚山红叶神洲的红枫叶，还有鸣砂风琴群礁的金色海麦穗。你瞧，正好四格！',
      !story.flowersPressed && !missing.length ? press : choice('more', story.flowersPressed ? '咦，中间怎么空着？' : '我要带一把小剪子吗？'))
      if (story.flowersPressed) return say('你一来，压花夹就被风翻到咱们那一页了。', choice('ask', '哪一片最难压平？'))
      return say(first ? '咦，刚才从红旗那儿飘下来的是你呀！我都摊开压花夹了，还以为是好大一朵蒲公英。' :
        missing.length ? '让我看看邮包……还差' + missing.join('、') + '。' : '四种都到了！连麦芒上都沾着细细的金沙。',
      ...missing.length ? [] : [press], choice('ask', '这四个小方格，给谁留的呀？'))
    }
    case '豆豆': {
      if (reply === 'launch' && !story.leafBoatLaunched) {
        record({ leafBoatLaunched: true })
        return say('一、二、松爪！哇，转了个圈就出洞了！小船会顺着春洲竹溪漂向东海湾，请邮差捎去秋洲合掌水车坊阿澈那儿。禾风，你说他还认得船头那面小红旗吗？', choice('more', '船长不跟着下山吗？'))
      }
      if (reply === 'report' && story.leafBoatFound && !story.bellDelivered) {
        record({ bellDelivered: true })
        return say('叮！秋洲的水车真的把我的「咕嘟」捞起来啦！这枚小铜铃，阿澈以前来找我玩时总带着。我把它系在笋尖上，他就能听见我开门了。', choice('more', '下一趟，捎什么下去？'))
      }
      if (reply === 'more') return say(story.bellDelivered ? '一张船票。请阿澈上来，咱们一起听泉水打嗝。' : '船长得守着泉眼。万一它又打个嗝，把我也送下去怎么办？')
      if (reply === 'ask') return say(story.leafBoatLaunched ? '我跟邮差约好了，东海湾见着小红旗，就把小船抱上邮船。过了海，再放进阿澈的水渠里。'
        : '船底写着「给水车坊的阿澈」。他总说隔着海听不见泉水打嗝，我要寄个咕嘟给他。', story.leafBoatLaunched ? choice('more', '那船长呢？') : launch)
      if (story.bellDelivered) return say('咕嘟，叮！笋跟泉水也能聊天了。', choice('ask', '小船是怎么过海的呀？'))
      return say(story.leafBoatLaunched ? '邮船过海了吧？不知道那面小红旗，有没有在阿澈的水车边打转。' : first
        ? '咕嘟！听到了吗？这口涌泉会打嗝！我折了只竹叶小船，可我得抱着笋，腾不出爪子来。' : '船头朝外，船尾朝我。小红旗是笋挑的。',
      ...!story.leafBoatLaunched ? [launch] : story.leafBoatFound ? [choice('report', '阿澈收到啦！听，这是他的铜铃回信。')] : [],
      choice('ask', story.leafBoatLaunched ? '竹叶船怎么过海呀？' : '船上写了谁的名字？'))
    }
    case '五郎': {
      if (reply === 'bottle' && story.bottleRead) {
        if (!story.captainStory) record({ captainStory: true })
        return say('是老船长！三十年前我头一回守夜，他怕我一个人害怕，拿饭盒盖晃了一路。那封信是他装进瓶里，趁退潮寄的。',
          story.keeperFocus ? choice('more', '现在换我朝他眨眨眼。') : scope)
      }
      if (reply === 'focus') {
        if (!story.keeperFocus || !story.telescope) record({ telescope: true, keeperFocus: true })
        return say('下巴搁稳，咔哒。东北边，鸣砂风琴群礁的风车把云搅散啦！没找到的风绒露和没醒的旋风花，都替你在旅图上圈好了。',
          story.bottleRead && !story.captainStory ? bottle : choice('more', '转到海面上，怎么有一点光在眨眼？'))
      }
      if (reply === 'more') return say(story.captainStory ? '好。你眨一下，我眨两下。他认得这个暗号，意思是「饭还热着」。'
        : '去北岸找找，有只漂流瓶。里面有个比我这盏灯还管用的老办法。')
      if (reply === 'ask') return say('白石拱门的两墩当中，有条给船走的小路。夜里从那儿过，海萤会给船尾点灯。', scope)
      return say(story.captainStory ? '今天带饭盒了吗？我借个盖子，给老朋友回信。' : story.bottleRead
        ? '你手里这瓶子上的细绳……只有老船长打这种结。' : first
          ? '守了三十年灯，远望镜的焦距还是照我的眼睛调的。来，给小邮差往低处挪挪。' : '远望镜擦干净啦。今儿连风车叶片上的红边都看得清。',
      ...story.bottleRead ? [bottle] : [], scope, choice('ask', '白石拱门底下也有路吗？'))
    }
    case '猿吉': {
      if (reply === 'towel') {
        if (!story.towelSecret) record({ towelSecret: true })
        return say(story.footbath ? '脚步这样轻，准是泡过滨海暖足汤了。来，给你也叠条小手巾，蓝杠朝前。' : '先去海边的滨海暖足汤，把脚底板泡热乎。脚一舒服，就舍不得走快了。再从山樱绘马架前慢慢走过来……',
          choice('more', story.summerEma ? '那块说会留晚饭的绘马，是你挂的？' : '然后，毛巾就不掉啦？'))
      }
      if (reply === 'more') return say(story.summerEma ? '是呀。瞧，多亏你把两块牌子系在一起，我终于知道晚饭该留几碗了。'
        : '然后嘛，掉了就捡起来。秘诀的下半截，可别写进手账啊。')
      if (reply === 'ask') return say('这一桶柚子，挑一只喜欢的吧。最小的那只不行，给毛巾留的。它也走了一路。', choice('towel', '毛巾一路都没歪，怎么做到的？'))
      const applause = (story.footbath ? '瞧这步子，泡过足汤了吧！头顶放碗茶都行。' : '') +
        (story.summerEma ? '山樱架上那对绘马，是你系的吧？一看就是邮包结。' : '')
      return say(applause || (first ? '慢点儿，慢点儿。头上这条毛巾，从码头到这儿，一条蓝杠都没歪。' : '你看毛巾上这一滴水。打出门起，它就坐在这儿看海。'),
        choice('towel', '头顶毛巾走山路不歪，有什么秘诀？'), choice('ask', '柚子也要排队泡汤吗？'))
    }
    case '玄叔': {
      if (reply === 'potato') {
        if (!story.autumnStory) record({ autumnStory: true })
        return say(story.sweetPotato ? '你埋回灰里的那半个，刚好够我扫完桥，坐下来吃。掰口那边，蜜都淌出来了。'
          : '顺着枫溪找那堆篝火。拨开最上面一层灰，挑皮上冒蜜的。剩下半个，再给它盖上叶子。', choice('more', '留给下一位过桥的人？'))
      }
      if (reply === 'more') return say(story.galleryHeard ? '嗯。回廊里五只风铃，往往是前一个人走远了，最后一声才落在后一个人耳朵里。'
        : '嗯。等红薯凉的工夫，去走走五音琉璃风铃廊。走到头再回头听听。')
      if (reply === 'ask') return say(story.galleryHeard ? '听见最后一声了？璃音原先嫌它慢，我说，慢一点好，等得着走在后头的人。'
        : '过桥，沿红鸟居上去是古祠。风铃廊里有五声，山上那口晚钟，有时会添上一声。', choice('potato', '听玄叔说完都闻到烤红薯香啦'))
      const thanks = (story.sweetPotato ? '嘴角这点金黄，是枫溪边的蜜红薯吧？' : '') + (story.galleryHeard ? '你拂过的五声风铃，扫帚跟着慢了五下。' : '')
      return say(thanks || (first ? '刚扫净半边桥，风又铺满了。干红叶我都拢去枫溪边煨蜜红薯，湿的留着，给晚归的人踩着听响。' : '沙沙，沙沙。昨天扫的叶子，今天就有了红薯的甜味。'),
        choice('potato', '听玄叔说完都闻到烤红薯香啦'), choice('ask', '扫到桥这头，能听见几声铃？'))
    }
    case '松伯': {
      if (journey.summitChimeHung && !story.homecoming) record({ homecoming: true })
      const oldMail = story.waterfallPostcardFound && !story.waterfallPostcardDelivered
      if (oldMail && reply === 'deliverOldPostcard') {
        record({ waterfallPostcardDelivered: true })
        return say('这个「潮」字，最后一撇总拖得像条小船……是我老朋友的笔迹。三十年前那个夏天，我们约好水车一转，就在港口挂铃。禾风，替我把这枚潮音海螺徽章别上吧。你走到哪儿，他就能听到哪儿的海。')
      }
      if (reply === 'more') return say(story.homecoming ? '好，寄到青瓦屋檐下。收信人就写「今天肯歇一歇的禾风」。' : '算。信封上写的是「四时」，又没写几点几分。')
      if (reply === 'ask') return say(story.homecoming ? '海上的金光淡下去，就剩檐下这盏灯了。你小时候也是，远远瞧见它，就知道该收起翅膀，慢慢走回来。'
        : '那就劳驾你把第一阵风也捎上吧。沿栈桥向东跑，到断桥边跳起来，长按空格就能接住它。',
      choice('more', story.homecoming ? '我也想给自己寄一封信。' : '绕去海边吃口点心，也算顺路吧？'))
      const home = story.homecoming ? replies(journey).filter(note => note.name !== '松伯').map(note => note.name) : []
      return say(story.homecoming ? '禾风，回来啦！主风铃一响，我就把门口的灯点亮了。' + (home.length ? home.join('、') + '都捎了信来，等你拆呢。' : '茶还热着，来讲讲云上的事吧。') : first
        ? '早呀，禾风！把这枚系着朱红长绳的四时主风铃，挂到 460 米高的四时天风圣殿吧。邮船铜铃匙也放进邮包啦。跟上那只折纸风雀，前面的断桥正好试飞。'
        : '主风铃在包里安安稳稳的。越过断桥，攀上青苔紫藤壁，朝风车吹声笛子吧。我在春洲初航港等你。',
      ...oldMail ? [choice('deliverOldPostcard', '把飞瀑岩龛里拾到的陈年明信片交给松伯')] : [],
      ...needsOpener ? [borrow] : [], choice('ask', story.homecoming ? '在云上，我看见一盏好亮的小灯。' : '包在我身上！翼膜已经热好身啦'))
    }
    case '小浪':
      if (reply === 'more') return say('那就说好，尾巴接的那一拍，咱们三个都得欢呼！', serve)
      if (reply === 'ask') return say('可以！不过得先给尾巴取个队名。它一摇，我都分不清球要往哪儿飞。', serve, choice('more', '就叫「再来一拍」队！'))
      return say((first ? '这副彩绘羽子板，挑一块喜欢的吧！' : '') + (story.rallyBanner ? '旗子在给咱们打拍子呢！今天能打破你的纪录吗？'
        : '站到亮圈边，等球落到手边再按空格。连拍十下送风绒露，十八下咱俩就戴一样的草帽！'), serve, choice('ask', '十八拍？我的尾巴也能帮忙接球吗？'))
    case '波波': {
      const fishing = choice('more', '离岛的大鱼都藏在哪片海呀？')
      if (reply === 'more') return say('去吉野千本樱洲和岚山红叶神洲的栈桥尽头试试。再搭船往海峡里走，夜里船舷边的银光，可不全是月亮。')
      if (reply === 'ask') return say(story.catPromise ? '嘘，别抖！上次团子跟着我的胡须扑，把我半边脸都扑进水里了。先在港口钓一条给它吧。'
        : '胡须比眼睛早醒半拍。你可别跟着它提竿，等浮漂上冒出「！」再动手。', fishing)
      return say((first ? '这根手作竹钓竿，昨天刚缠好线。朝水面按 F 抛竿，瞧见「！」再提竿。' : '') +
        (story.catPromise ? '秘湾那只小馋猫又派人来啦？港口就有它爱吃的小鱼。' : story.luckyShell ? '那枚猫爪幸运贝，团子可宝贝了好多年呢。' : '') +
        (story.fisheryCurtain ? '风帘挂上喽！一吹风，纸上的鱼又游起来了。' : '我想用三种离岛鱼拓做风帘，手里已有 ' + islandPrintCount(journey.gyotaku) + ' 种啦。'), choice('ask', '刚才看你的胡须和浮漂一起动了！'), fishing)
    }
    case '茶婶': {
      const deliver = choice('giveBasket', '递上栗婶托捎的朝露头道茶篓')
      if (reply === 'giveBasket' && journey.deliverBasket()) {
        return say('噗嗤，她又在第三块青石上歇脚吧？年年都说快到了。瞧，人这不就来了！' +
          (story.yunParasol ? '再包一小包头道芽，捎给云婆婆续杯。' : '这篓头道芽，我一并揉进给云婆婆的新茶包里。'), choice('more', '我可没说是哪块石头呀！'))
      }
      if (reply === 'more') return say(story.firstBuds ? '我知道。那块石头，还是我俩年轻时一起挪到树荫底下的。' : '第一层挡潮，第二层锁香。第三层嘛，留给云婆婆写回信。')
      if (reply === 'ask') return say(story.firstBuds ? '栗婶说她只是去听蝉。我把杯子一递，她连蝉在哪棵树上都忘了。' : '海风嘴馋得很。茶包要裹三层，少一层，它都要先喝一口。',
        choice('more', story.firstBuds ? '您怎么知道她在哪儿听蝉？' : '我记一下，三层都有什么讲究？'))
      return say(flute + (story.firstBuds ? '栗婶刚坐下就说，明天咱俩换换，让我去歇第三块青石。' : '') + (story.yunParasol && !story.teaParcel ? '红伞撑开啦！隔着海，也能喝同一壶茶。'
        : '向西南走几步，朝旋风花按 F 或 R 吹笛就有风来。顺路捎上' + (story.yunParasol ? '头道芽' : '新焙夏茶和绯红野点伞') + '，送到吉野千本樱洲的露天汤吧。'),
      ...story.teaBasket ? [deliver] : [], choice('ask', story.firstBuds ? '栗婶上来时，还喘气吗？' : '茶包怎么比我的信还厚？'))
    }
    case '云婆婆': {
      const buds = story.firstBuds ? '这股清香，准是栗婶采的头道芽！喝到杯底，还有第三块青石上那点太阳味。' : ''
      if (reply === 'more') return say(story.yunParasol ? '你坐下就知道啦。茶气往上飘，恰好给两只耳朵也泡个汤。' : '那就这么约好。你带茶来，我给你留第一瓣落樱。')
      if (reply === 'ask') return say(story.yunParasol ? '茶婶总嘱咐我，把背风的位子让给送茶的人。你看，垫子一直空着呢。' : '石垣茶屋有个老朋友。她焙茶的那几天，海风吹过来都是甜的。',
        choice('more', story.yunParasol ? '我翅尖还湿着，能坐吗？' : '下回我把那阵风装进邮包。'))
      const refill = story.yunParasol
      const delivered = journey.deliverTea()
      return say(delivered ? (refill ? '哎呀，还有续杯！' : '来，把红伞撑在池边。这滴风绒露给你！') + (buds || '翅尖有露，去杉林里晒晒金色的木漏日就好。')
        : story.yunParasol ? buds + '红伞底下空了个座，来歇歇？' : '这块石头正好摆一壶茶。脚往水里一放，就等花落了。', choice('ask', story.yunParasol ? '那只小垫子是给谁的？' : '您在等谁的茶呀？'))
    }
    case '墨墨': {
      const show = choice('show', '翻开写生夹')
      if (reply === 'show' && journey.showSketches()) return say('这些远方，原来都连着同一片海呀。能帮我拿一下画板吗？我想去栏杆边画。这滴四时风绒露送给你。', choice('more', '我按住纸角，不催你。'))
      if (reply === 'more') return say(story.momoBrave ? '先别松手。好……现在松开一只爪子。我画到海平线了。' : '那就先画脚尖吧。等画完一只，说不定另一只已经往前挪了。')
      if (reply === 'ask') return say(story.momoBrave ? '今天我把脚伸到台子外边啦。看，鞋底沾了一点云。' : '我知道风很软。可我一低头，铅笔就开始画波浪线，连山也跟着晃。',
        !story.momoBrave && journey.postcards.size >= 3 ? show : choice('more', story.momoBrave ? '我帮你压住画纸。' : '咱们从脚尖这一小块开始画？'))
      return say(story.momoBrave ? '夏港旅舍老板问，四时明信片上那一小块空白留给谁。我说，留给住过那间房的人，画一画窗外今天的海。' : '我有一点怕高。你在路边画架上画的风景，可以挑三幅给我看吗？',
        ...!story.momoBrave && journey.postcards.size >= 3 ? [show] : [], choice('ask', story.momoBrave ? '今天往前走了多远？' : '崖边的风超软的！要一起试试吗？'))
    }
    case '阿澈': {
      const arrived = story.leafBoatLaunched && !story.leafBoatFound
      if (arrived && reply === 'rescue') {
        record({ leafBoatFound: true })
        return say('红旗！快搭把手……捞着了！船底写着「咕嘟」。我在船头系枚小铜铃，你带回涌泉口，替我跟豆豆说，隔着海也听得清清楚楚！', choice('more', '回信只写一声「叮」？'))
      }
      if (reply === 'more') return say(story.leafBoatFound ? '他听得懂。小时候我俩隔着瀑布喊破嗓子，还不如一颗铃响。' : '对！把翅膀往下压一点，瞄准圈心。最后一圈就在红叶峡，记得抬头看看清水舞台。', fly)
      if (reply === 'ask') return say(story.leafBoatFound ? '这枚小铃原本挂在我的工具卷上。豆豆说，听见叮的一声，就知道我来找他玩了。' : '六个圈就像六个邮戳。风飞得太急，得请你替它挨个盖齐。',
        choice('more', story.leafBoatFound ? '不用写字，他也认得？' : '那我得低头钻过去？'), fly)
      return say(flute + (arrived ? '邮差刚往水渠里放了只小船。咦，水车旁那点红，一直在打转。' : story.bellDelivered ? '豆豆把小铜铃系在笋尖上了？怪不得今早水车歇下时，我听见有人开门。下趟邮船，我自己去敲门。'
          : story.leafBoatFound ? '豆豆的竹叶船晾干啦。瞧，红旗还立着。我把它搁在水车窗边，给回涌泉口的那枚小铜铃送行。' : '') +
        (story.acheVane ? '屋顶的风车转起来了！桥边的旋风花，能一口气把你送到杉林上方。' : '朝旋风花按 R 吹笛就有风来。来试飞吧？从合掌水车上空出发，穿过六个竹圈，飞到红叶溪谷。'),
      ...arrived ? [choice('rescue', '水车潭里漂来一只竹叶小船！')] : [], ...needsOpener ? [borrow] : [], fly, choice('ask', story.leafBoatFound ? '小铜铃是从哪儿来的？' : '为什么偏偏是六个圈？'))
    }
    case '璃音':
      if (reply === 'more') return say(story.liyinChimes ? '等你回港，把耳朵凑近一点。蓝风铃里装着我没来得及说的那声「谢谢」。' : '不用使劲。你敲一下，剩下的路，交给风。')
      if (reply === 'ask') return say(story.galleryHeard ? '回廊里的第五只，我特意留得长了些。玄叔说它响得慢，刚好够他扫完一座桥。' : '我把海装进了玻璃里。可我站在工坊这头，听不见港口那头的回音。',
        choice('more', story.liyinChimes ? '回港后，我帮你听。' : '晚钟要敲多响才够？'))
      return say(story.liyinChimes ? '听见了吗？工坊和汐见夏港的蓝风铃，隔着一道海峡在应答。' : '听澜琉璃风铃就差最后一次试音了。请上岚山古祠，替我敲响秋风晚钟吧。我想让海那边也听得清。',
        choice('ask', story.galleryHeard ? '回廊里最后一声，怎么慢了半拍？' : '你举着风铃，在看什么？'))
  }
}

export function neighborWish(journey: Expedition, name: TalkableResident) {
  const story = journey.quests
  switch (name) {
    case '松伯': return story.waterfallPostcardDelivered ? journey.wish + '。檐下那串铃，替老朋友留了一声。'
      : story.waterfallPostcardFound ? '飞瀑岩龛里的旧明信片，收信人是春洲初航港的松伯。' : journey.wish
    case '小浪': return story.rallyBanner ? '球场的优胜旗迎风飘了起来。' : '和我再打几拍吧。最好的一回，连拍了 ' + journey.bestRally + ' 下。'
    case '波波': return story.fisheryCurtain ? '渔舍的风帘上，鱼群还在游。' : '想用三种离岛鱼拓做风帘。已拓了 ' + islandPrintCount(journey.gyotaku) + ' 种。'
    case '茶婶': return story.teaBasket ? '把栗婶的朝露茶篓交给茶婶。' : story.firstBuds && story.teaParcel ? '把揉进头道芽的新茶捎给云婆婆。'
      : story.yunParasol ? '新焙的茶已经泡开了。' : '把夏茶和野点伞送到吉野千本樱洲的露天汤。'
    case '云婆婆': return story.yunParasol ? '红伞下留了个座位给你。' : '等樱花落满汤池。'
    case '墨墨': return story.momoBrave ? '现在，站在栏杆前也敢往下看了。' : '想看三幅写生。画夹里已有 ' + journey.postcards.size + ' 幅。'
    case '阿澈': return story.leafBoatLaunched && !story.leafBoatFound ? '告诉阿澈，水车边有面小红旗！' : story.acheVane ? '水车坊的风柱能送你越过杉林。' : '从合掌水车出发，穿过六个风圈到红叶溪谷。'
    case '璃音': return story.liyinChimes ? '工坊和港口都挂起了蓝风铃。' : '去山顶古祠，敲一声秋风晚钟。'
    case '黑太': return story.cocoaShared ? '杉林里的热可可，随时能再讨半杯暖身。' : story.canOpener ? '把便携开罐器带回杉木雾林。' : '向港口的松伯或水车坊的阿澈借把开罐器。'
    case '栗婶': return story.firstBuds ? story.teaParcel ? '人到茶屋了，头道芽还要跟我去吉野千本樱洲。' : '老姐妹喝上了茶，海那头也尝到了头道芽。'
      : story.teaBasket ? '穿过茶垄，把朝露茶篓捎给茶婶。' : '石垣脚下，第一篓新芽比她还想上山。'
    case '团子': return story.luckyShell ? '空碟换来猫爪幸运贝，邮资已付。' : hasFish(journey) ? '回秘湾，给团子分一条小鱼。'
      : journey.tools.fishingRod ? '在水边钓条小鱼，记得留给三花猫。' : '去东岸渔舍找波波爷爷讨根竹钓竿。'
    case '花音': {
      const missing = missingLeaves(journey)
      return story.flowersPressed ? '四岛的风，都压在这页纸上了。' : missing.length ? `花叶 ${4 - missing.length} / 4，还差${missing.join('、')}。` : '花叶 4 / 4，去试飞坡下找花音合上压花夹。'
    }
    case '豆豆': return story.bellDelivered ? '山下回了一声叮，山上回了一个咕嘟。' : story.leafBoatFound ? '带着阿澈的小铜铃回涌泉口，告诉豆豆船到了。'
      : story.leafBoatLaunched ? '到秋洲合掌水车坊找阿澈，看看船头的小红旗。' : '在山上的涌泉口，帮忙放一只竹叶小船。'
    case '五郎': return !story.keeperFocus ? '请灯台守调一调青铜远望镜。' : story.captainStory ? '老船长的饭盒盖，闪了三十年。'
      : story.bottleRead ? '问五郎，谁在海上用饭盒盖眨眼？' : '灯台北岸，有只漂流瓶等着被读到。'
    case '猿吉': return !story.towelSecret ? '打听毛巾一路不歪的秘诀。' : !story.footbath ? '先去海边泡泡暖足汤。' : !story.summerEma ? '去山樱绘马架，看看谁留了晚饭。' : '脚暖了，晚饭也有人留了。'
    case '玄叔': return !story.autumnStory ? '问问玄叔，桥上的干红叶去了哪儿。' : !story.sweetPotato ? '去枫溪篝火边，挑个冒蜜的红薯。' : !story.galleryHeard ? '走过五音琉璃风铃廊，再回头听听。' : '半个红薯，最后一声铃，都留给后来的人。'
  }
}

export function replies(journey: Expedition) {
  const notes: { name: TalkableResident; paper: string; text: string }[] = []
  const story = journey.quests
  const add = (done: boolean, name: TalkableResident, paper: string, text: string) => {
    if (done && (isTraveler(name) ? story.homecoming && journey.metTravelers.has(name) : journey.met.has(name))) notes.push({ name, paper, text })
  }
  add(story.summitChimeHung, '松伯', '四时寄声', '致小邮差禾风，今天六座岛一起替你签了收。')
  add(story.waterfallPostcardDelivered, '松伯', '油布旧明信片 · 又及', '三十年啦，风铃终于挂上了。今早水车转了头一圈，檐下就响了一声。我回了两声，告诉他，信收到了。')
  add(story.rallyBanner, '小浪', '沾着沙粒的球票', '第十八下我差点没接住！明天退潮，老地方。帽子飞了算海风得一分。')
  add(story.fisheryCurtain, '波波', '渔舍门帘小样', '小鱼的尾巴朝外，潮来就替我招呼客人。')
  add(story.yunParasol, '云婆婆', '樱花茶笺', '信封里夹了两片花。用热水泡开，一片是你的，一片留着待客。')
  add(story.momoBrave, '墨墨', '铅笔速写', '今天我坐到了台子的最外边。画里的海，终于有地方放下你的三处远方了。')
  add(story.acheVane, '阿澈', '竹溪航线图', '最后一个圈轻轻响了六次。风车的第一阵风，我寄给你啦。')
  add(story.liyinChimes, '璃音', '琉璃谢卡', '今晚经过海湾，认准那一点蓝光就是家。')
  add(story.cocoaShared, '黑太', '画着可可罐碰杯的信', '铛！今天第三罐也开了。来的是个忘带杯子的家伙，幸好你的杯子还在。')
  add(story.firstBuds, '栗婶', '沾着茶香的篓签', '明年还在第三块青石碰头。带两块点心，茶婶说她也想来歇歇。')
  add(story.luckyShell, '团子', '梅花猫爪印明信片', '喵。（一朵小梅花盖在收信人旁边，另一朵，正好按在那条小鱼上。）')
  add(story.flowersPressed, '花音', '花瓣信封', '今天翻开压花夹，掉出一粒金沙。现在我桌上也有一座小小的鸣砂风琴群礁了。')
  add(story.leafBoatFound, '豆豆', '竹叶船票', story.bellDelivered ? '叮！阿澈的回信收到了。这张船票给你，笋说你可以坐船头。' : '我听见水车停了一拍。是阿澈在捞船吗？等你回来告诉我。')
  add(story.keeperFocus && story.captainStory, '五郎', '灯台值夜簿的一角', '天黑以后，港口有盏灯眨了两下。放心，我也吃过饭了。')
  add(story.towelSecret && story.footbath && story.summerEma, '猿吉', '一角蓝格布', '回程毛巾掉了。低头捡时，刚好看见一瓣樱花搭在脚背上。')
  add(story.autumnStory && story.sweetPotato && story.galleryHeard, '玄叔', '枫叶短笺', '今日无风，桥上干干净净。扫帚休假，我也去回廊等最后那一声。')
  // Put the later memories on the same sheet so a sender is read out just once at the port.
  const postscript = (name: TalkableResident, paper: string, text: string) => {
    const letter = notes.find(note => note.name === name)
    if (letter) letter.text += '　又及，' + text
    else add(true, name, paper, text)
  }
  const shown = journey.acknowledgedCommissions
  if (story.ginzanWarmth && story.homecoming)
    postscript(story.cocoaShared ? '黑太' : '猿吉', '银山桥头的便笺', '银山桥头的汤屋给夜归的客人留了盏暖灯。台阶下烘着一双小木屐，照着你留在雪地里的脚印挑的。')
  if (story.koiCompanion && story.homecoming)
    postscript('松伯', '沾着金粉的信笺', '你归港那天，双鲤浮庭的小金鲤一路送你到云边。你收了翅膀，它们还在屋檐上头绕了两圈。')
  if (fullAlbum(journey))
    postscript('松伯', '相片角贴夹着的便笺', '六张委托相片都拍齐啦。窗边给你留了第七个空位，等你也站到镜头前头去。')
  else if (shown?.has('comm-harbor-post')) postscript('松伯', '窗边的小字条', '今天有个头一回出海的孩子来取信。我指着你的相片，教他认了认回家的屋檐。')
  if (shown?.has('comm-cloud-sea')) postscript('墨墨', '画架脚下的半张纸', '照着你的云海相片找白鸥岛，回过神来，画架已经挪出了半步。')
  if (shown?.has('comm-fish-school')) postscript('波波', '鱼篓上的纸签', '今早又见着相片里那尾大鱼了。这回换我躲在礁石后头。')
  if (shown?.has('comm-morning-tea')) postscript('茶婶', '青瓷杯下的茶笺', '把相片搁在茶炉旁，今早的茶烟竟拐了个弯，往你那只杯子去了。')
  if (shown?.has('comm-lit-beacon')) postscript('五郎', '值班日志的夹页', '老船长来看相片，指着那点灯光说，认得，快到家时就是这样。')
  if (fullVoices(journey)) postscript('璃音', '系着' + voiceCount + '个小结的铃签', (shown?.has('comm-night-arch') ? '我对着海拱的相片，重听了一遍。' : '') +
    '那' + voiceCount + '道旬音里，最静的一小段，我听见你屏住呼吸，等下一只雨蛙开口。')
  else if (shown?.has('comm-night-arch')) postscript('璃音', '蓝玻璃压着的相纸', '照着你拍的海拱，我在铃身点了三颗小星。夜潮一来就亮。')
  if (fullGuide(journey)) {
    postscript('花音', '夹着蝶形花瓣的图鉴书签', wildlifeCount + '种生灵都到齐了。翻到凤蝶那一页，记得把这片花瓣放在它脚下。')
    postscript('团子', '沾着绒毛的相片背面', `咪。（${wildlifeCount}张小像旁各有一个爪印，三花猫那张，盖了两个。）`)
  }
  if (story.bellDelivered)
    postscript('阿澈', '水车坊的回信', '小船安稳地停在窗台。今早我把工具卷翻了三遍，才想起来，最响亮的那件工具已经回到豆豆身边了。')
  if (story.regattaCleared && journey.bestRegatta > 0)
    postscript('波波', '系着吹流彩带的船签', `那天见你的白帆从海拱下掠过去（${journey.bestRegatta.toFixed(1)} 秒），连浅湾的鱼群都追着船尾浪跑了一程。`)
  if (story.skyglideCleared && journey.bestSkyglide > 0)
    postscript('阿澈', '云海风圈记分笺', `从天风台一路掠到浪尖那趟（${journey.bestSkyglide.toFixed(1)} 秒），水车坊的风叶听见破风声都多转了两圈！`)
  return notes
}
