import type { Activity, Expedition, Neighbor, TalkableResident } from './expedition'
import { islandPrintCount } from './anglingAndGyotaku'

export const neighborsBook: Record<TalkableResident, { role: string; note: string; pitch: number }> = {
  松伯: { role: '青瓦邮便舍的老局长', note: '邮戳上只有日期，没有时辰。松伯说，绕远一点也没关系。', pitch: 262 },
  小浪: { role: '夏滨球场的小队长', note: '他在沙地上画了条歪歪的边线，好把我的脚印也圈进去。', pitch: 494 },
  波波: { role: '东岸渔舍的老渔夫', note: '水獭爷爷的胡须一抖一抖，和浮漂一个节拍。', pitch: 294 },
  茶婶: { role: '石垣茶屋的主人', note: '她把茶叶包了三层，怕海风先偷喝一口。', pitch: 349 },
  云婆婆: { role: '樱见汤屋的主人', note: '她捞起一瓣落樱，轻轻贴在我的手背上。', pitch: 311 },
  墨墨: { role: '见晴台的小画师', note: '画里的海很大，画板却只往栏杆那边挪了一寸。', pitch: 330 },
  阿澈: { role: '竹溪水车坊的发明家', note: '六个竹圈，六种绳结。他说风也要认路。', pitch: 415 },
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
type Reply = 'show'
export interface Choice { label: string; action: Reply | Activity }
export interface Conversation { name: TalkableResident; text: string; choices: Choice[] }

export function talk(journey: Expedition, name: TalkableResident, reply?: Reply): Conversation {
  const hadFlute = journey.tools.reedFlute
  const first = journey.meet(name)
  const say = (text: string, ...choices: Choice[]) => ({ name, text, choices })
  const q = journey.quests
  const flute = hadFlute ? '' : '这支青芦苇笛送你。'
  switch (name) {
    case '花音':
      return say(first
        ? '咦，刚从红旗那儿飘下来的是你呀。我连压花夹都摊开了，还以为是好大一朵蒲公英。对了，北面海崖底下有个海蚀洞，顺着咖喱香就能找到秘湾。'
        : '我在找一种闻起来像咖喱的花。走了半天，找到了锅。')
    case '栗婶':
      return say(first
        ? '我歇一歇。篓里的新茶倒好，一步石阶也没爬，就抢先出了汗。你看旁边凸出来的石垣？抓着它往上爬，穿过茶垄就是茶屋。'
        : '抄近道上去啦？要是看见茶婶，就说我也快到了。别说我还坐在这儿。')
    case '豆豆':
      return say(first
        ? '嘘，听！咕嘟，咕嘟。原来底下那么大一条瀑布，全是从这口长苔藓的石洞里冒出来的！我抱着笋跑上来，它比我先看见。'
        : '水过了水车，进锦鲤潭，再往西跳两下就到海里了。我数的。笋也数了。')
    case '黑太':
      if (journey.summitChimeHung) return say('听见了！恭喜登顶！我拿热可可跟你碰个杯吧。铛！……隔着罐头碰也挺响的。')
      return say(first
        ? '呼……睡垫带了，热可可带了三罐。开罐器嘛，在汐见港。背后那排岩台直通金色的木漏日，攒三四格风绒，分段爬比绕路快多啦。'
        : '每层都站稳了喘口气，风绒就回来了。要是弄湿了，去杉树底下那片金光里晒晒。')
    case '猿吉':
      return say(first
        ? '慢点儿，慢点儿。头上这条毛巾，从码头到这儿，一条蓝杠都没歪。上头露天汤的水，是拿竹笕从后山火山岩的苔缝里接来的。'
        : '泡汤的柚子，一人一个。这个留给毛巾。它也走了一路。')
    case '玄叔':
      return say(first
        ? '刚扫干净半边桥，一阵风又铺满了。算啦，留给客人踩着听响吧。过桥顺着那排红鸟居走，就能听见古祠的钟。'
        : '沙沙，沙沙。你踩的是昨天的叶子。今天这批还没干透。')
    case '五郎':
      return say(first
        ? '我守了三十年灯，白石大拱门底下的海流还是比我熟路。把船头对准两墩正中，顺着水过，别急着拐。天黑再去瞧瞧船尾。'
        : '夜里那一道蓝光是海萤。你划一下桨，它们就替你的船点一盏小灯。')
    case '团子':
      return say(first
        ? '喵？（三花猫嗅嗅你的邮包，把篝火旁的小碟子往你脚边推了推。碟底画着一条小鱼干。）'
        : '喵、喵。（团子翻过碟子。背面画着两条。）')
    case '松伯': {
      if (journey.summitChimeHung) {
        if (!q.homecoming) { q.homecoming = true; journey.save() }
        const home = replies(journey).filter(n => n.name !== '松伯').map(n => n.name)
        return say('禾风，回来啦！主风铃一响，我就把门口的灯点亮了。' +
          (home.length ? home.join('、') + '都捎了信来，等你拆呢。' : '茶还热着，来讲讲云上的事吧。'))
      }
      if (first) return say('早呀，禾风！把这枚系着朱红长绳的夏祭主风铃，挂到 180 米高的云顶天风台吧。邮船铜铃匙也放进邮包啦。先绕到屋后东北边，看见那面红旗了吗？去草坡上试试翅膀。')
      return say('主风铃在包里安安稳稳的。沿屋后红旗北边的石阶上山，慢慢走，我在港口等你。')
    }
    case '小浪':
      return say((first ? '这副彩绘羽子板，挑一块喜欢的吧！' : '') +
        (q.rallyBanner ? '你瞧，旗子在给咱们打拍子呢！' : '站到亮圈边，等球落到手边再按空格。连拍十下送灯果，十八下咱俩就戴一样的草帽！'),
      { label: '来，发球吧', action: 'battledore' })
    case '波波':
      return say((first ? '这根手作竹钓竿，昨天刚缠好线。朝水面按 F 抛竿，瞧见「！」再提竿。翻翻手账，我夹了几张和纸。' : '') +
        (q.fisheryCurtain ? '风帘挂上喽！一吹风，纸上的鱼又游起来了。灯果收好呀。' :
          '带回三种离岛鱼拓吧，我想给渔舍做一挂风帘。手里已有 ' + islandPrintCount(journey.gyotaku) + ' 种啦。'))
    case '茶婶':
      if (q.yunParasol) return say('海那头的红伞撑开了。今天咱俩喝的，是同一壶夏茶。')
      return say(flute + '转身往东走五步，朝旋风花按 R 吹一声，风就来托你了。顺路的话，捎上新焙夏茶和这把绯红野点伞，送到樱见汤岛的露天汤去吧。')
    case '云婆婆':
      if (journey.deliverTea()) return say('这茶一闻就知道是谁焙的。来，帮我把红伞撑在池边。这颗灯果给你！杉木雾林里有金色的木漏日，往光里一站，翅尖的露珠就晒干啦。')
      return say(q.yunParasol ? '红伞下还有个空位，坐一会儿？要是翅尖沾了露，记得去杉林里晒晒金色的木漏日。' : '池边这块石头正好摆一壶茶。热了就把脚泡进水里，慢慢等花落。')
    case '墨墨':
      if (reply === 'show' && journey.showSketches()) return say('这些远方，原来都连着同一片海呀。能帮我拿一下画板吗？我想去栏杆边画。这颗风绒灯果送给你。')
      if (q.momoBrave) return say('今天我把两只脚都伸到台子外边啦。你看，鞋底沾了一点云。')
      return say('我有一点怕高。你在路边画架上画的风景，可以挑三幅给我看吗？',
        ...journey.postcards.size >= 3 ? [{ label: '翻开写生夹', action: 'show' as const }] : [])
    case '阿澈':
      return say(flute + (q.acheVane ? '屋顶的风车转起来了！桥边的旋风花，能把你一口气送到杉木林上方。' :
        '朝旋风花按 R 吹笛就有风来。来替我试飞吧？顺着竹溪一路穿过六个圈，最后一个圈能看见汐见港。'),
      { label: '迎风试飞', action: 'flightTrial' })
    case '璃音':
      return say(q.liyinChimes ? '听见了吗？工坊和汐见港的蓝风铃，隔着一道海峡在应答。' :
        '听澜琉璃风铃就差最后一次试音了。请上岚山古祠，替我敲响秋风晚钟吧。我想让海那边也听得清。')
  }
}

export function neighborWish(journey: Expedition, name: Neighbor) {
  const q = journey.quests
  switch (name) {
    case '松伯': return journey.wish
    case '小浪': return q.rallyBanner ? '球场的优胜旗迎风飘了起来。' : '和我再打几拍吧。最好的一回，连拍了 ' + journey.bestRally + ' 下。'
    case '波波': return q.fisheryCurtain ? '渔舍的风帘上，鱼群还在游。' : '想用三种离岛鱼拓做风帘。已拓了 ' + islandPrintCount(journey.gyotaku) + ' 种。'
    case '茶婶': return q.yunParasol ? '新焙的茶已经泡开了。' : '把夏茶和野点伞送到樱见汤岛的露天汤。'
    case '云婆婆': return q.yunParasol ? '红伞下留了个座位给你。' : '等樱花落满汤池。'
    case '墨墨': return q.momoBrave ? '现在，站在栏杆前也敢往下看了。' : '想看三幅写生。画夹里已有 ' + journey.postcards.size + ' 幅。'
    case '阿澈': return q.acheVane ? '水车坊的风柱能送你越过杉林。' : '沿着竹溪，穿过六个风圈回港。'
    case '璃音': return q.liyinChimes ? '工坊和港口都挂起了蓝风铃。' : '去山顶古祠，敲一声秋风晚钟。'
  }
}
export function replies(journey: Expedition) {
  const notes: { name: Neighbor; paper: string; text: string }[] = []
  const q = journey.quests
  const add = (done: boolean, name: Neighbor, paper: string, text: string) => {
    if (done && journey.met.has(name)) notes.push({ name, paper, text })
  }
  add(q.summitChimeHung, '松伯', '夏云寄声', '致小邮差禾风，今天四座岛一起替你签了收。')
  add(q.rallyBanner, '小浪', '沾着沙粒的球票', '第十八下我差点没接住！明天退潮，老地方。帽子飞了算海风得一分。')
  add(q.fisheryCurtain, '波波', '渔舍门帘小样', '小鱼的尾巴朝外，潮来就替我招呼客人。')
  add(q.yunParasol, '云婆婆', '樱花茶笺', '信封里夹了两片花。用热水泡开，一片是你的，一片留着待客。')
  add(q.momoBrave, '墨墨', '铅笔速写', '今天我坐到了台子的最外边。画里的海，终于有地方放下你的三处远方了。')
  add(q.acheVane, '阿澈', '竹溪航线图', '最后一个圈轻轻响了六次。风车的第一阵风，我寄给你啦。')
  add(q.liyinChimes, '璃音', '琉璃谢卡', '今晚经过海湾，认准那一点蓝光就是家。')
  return notes
}
