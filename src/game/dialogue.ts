import type { Activity, Expedition, Neighbor } from './expedition'
import { almanacNeighbors, type AlmanacNeighbor, type AlmanacReply } from './almanacAndRiddles'

type Speaker = Neighbor | AlmanacNeighbor
export const neighborsBook: Record<Speaker, { role: string; note: string; pitch: number }> = {
  ...almanacNeighbors,
  松伯: { role: '戴老花镜的邮便局长', note: '松伯说，绕远一点也没关系。邮戳上只有日期，没有时辰。', pitch: 262 },
  小浪: { role: '夏滨球场的小队长', note: '小浪把草帽按得低低的，说第十八拍的时候，太阳刚好照进眼睛里。', pitch: 494 },
  茶婶: { role: '石垣茶屋的主人', note: '茶婶的茶梗都朝东南浮着。那夜云顶的脆响，会不会也飘去了红叶岚岛？', pitch: 349 },
  阿澈: { role: '水车小屋的发明家', note: '阿澈在竹圈上系了六种结，说风也要认路。最后一圈看得见港湾。', pitch: 415 },
  墨墨: { role: '见晴台的小画师', note: '墨墨不太敢往下看。要是把三处远方夹进画册，他坐在这里也能旅行。', pitch: 330 },
  云婆婆: { role: '樱见汤屋的主人', note: '婆婆用翅膀试了试水温。她说杉林的金色光柱，是开在天上的小小汤池。', pitch: 294 },
  璃音: { role: '海湾的风铃匠', note: '璃音把八块颜色不同的海水拼在一起。她的围裙里还有一声小小的叮当。', pitch: 554 },
}

type Reply = AlmanacReply | 'tea' | 'trade' | 'show' | 'repair'
export interface Choice { label: string; action: Reply | Activity }
export interface Conversation { name: Speaker; text: string; choices: Choice[] }

const isNewResident = (name: Speaker): name is AlmanacNeighbor => name in almanacNeighbors

export function talk(journey: Expedition, name: Speaker, reply?: Reply): Conversation {
  if (isNewResident(name)) return journey.almanac.talk(journey, name, reply === 'poem' ? reply : undefined)
  const first = !journey.met.has(name)
  if (first) { journey.met.add(name); journey.save() }
  const say = (text: string, ...choices: Choice[]) => ({ name, text, choices })
  const sketches = journey.postcards.size
  switch (name) {
    case '松伯':
      if (journey.summitPlayed) {
        const sent = [...journey.mailDelivered]
        const friends = [...journey.met].filter(person => person !== '松伯' && !sent.includes(person))
        const post = sent.length ? `${sent.join('、')}的回信都在你那本手账里啦。` : '两张明信片，明早再上路也好。'
        const echo = journey.fullResonance ? '四座岛都听见啦，最高的那一声回家了。' : '最后空着的那一拍，我替你数着呢。'
        const news = friends.length ? `${friends.join('、')}也来打听你到家没有。` : ''
        const hat = journey.wearingHat ? '瞧，帽檐上还挂着一小团云。' : '披风借我晒一晒吧。'
        return say(`欢迎回港，禾风！${echo}${post}${news}${sketches ? `这 ${sketches} 幅画，咱们慢慢看。` : ''}${hat}${first ? '我这里还有两张明信片，捎给墨墨和云婆婆吧。' : ''}`)
      }
      if (first) return say('哎哟，我这只脚先放暑假啦。邮包里两张明信片，一张给紫阳花崖的墨墨，一张给樱见汤岛的云婆婆。船钥匙、苇笛和写生帖都带好。绕点远路，替我去云顶听听大风铃橹吧！')
      return say(journey.mailDelivered.size === 2 ? '两枚邮戳，两份好天气。听说杉并木上头的云，比邮局新晒的棉被还软。' : '墨墨在东崖的见晴台。云婆婆那儿，坐船往西南，跟着粉红色的山走就好。')
    case '小浪':
      return say(`去汐见港栈桥东侧找红浮标，就能开船比赛。先来一局羽子板热热身？看准沙地上的亮圈，等球落低了再拍！${journey.rewards.has('hat') ? '帽檐往上推推，今天咱们破纪录！' : '连拍十下送你灯果，十八下，咱俩就戴一样的草帽！'}`, { label: '接过羽子板', action: 'battledore' })
    case '茶婶': {
      const traded = reply === 'trade' && journey.exchange()
      const left = Number(!journey.rewards.has('fruit-3')) + Number(!journey.rewards.has('fruit-4'))
      const hint = '前天夜里，大风掠过云顶，我听见叮当一声脆响。大风铃橹上有枚古铜音簧，好像顺风飘去东南的红叶岚岛那边喽。'
      const greeting = traded ? '这颗灯果烘得正好，趁热揣进披风里。' : reply === 'tea' ? hint : '来，喝口焙茶。松果烤热了会噼啪响，我拿它们烘灯果。'
      const options: Choice[] = reply === 'tea' ? [] : [{ label: '捧杯听风', action: 'tea' }]
      if (left && journey.pinecones >= 15) options.push({ label: '用 15 枚松果换灯果', action: 'trade' })
      return say(greeting + (left ? ` 还留着 ${left} 颗，十五枚松果换一颗。你带了 ${journey.pinecones} 枚。` : ' 今天的灯果全都出炉啦。'), ...options)
    }
    case '阿澈':
      if (journey.bestFlight) return say('六圈都穿过啦！山顶鸟居南边那串风铃，也是我系的。披风一展，穿过八圈木漏日，就能到樱见汤岛喝一杯凉茶。', { label: '再飞一趟竹溪', action: 'flightTrial' })
      return say('嘘——水车转一圈，我的竹风车能转六圈！去试试竹溪御风航线吧？风会托住披风，左右掌舵，穿过六个亮圈，终点就在汐见港。', { label: '迎风起飞', action: 'flightTrial' })
    case '墨墨': {
      const delivered = journey.deliver('墨墨')
      const letter = delivered ? '松伯画的海鸥！邮票都贴倒了，哈哈。给你六枚琥珀松果当回礼。' : ''
      if (reply === 'show' && sketches >= 3 && journey.grant('silver-1')) return say(letter + '原来从上头看，海也像一张画纸……明天，我想把画板往外挪一步。这株银辉风铃草送你，替我再飞远一点。')
      if (journey.rewards.has('silver-1')) return say(letter + '今天我把两只脚都伸到台子外边啦。你看，鞋底沾了一点云。')
      return say(letter + `我有点怕高，不敢去外岛和云顶。能给我看看三处不同的风景吗？你的写生帖里已有 ${sketches} 幅啦。`, ...sketches >= 3 ? [{ label: '翻开写生帖', action: 'show' as const }] : [])
    }
    case '云婆婆': {
      const letter = journey.deliver('云婆婆') ? '啊，松伯的信！他还记得这池汤。快泡泡脚，带上这颗暖烘烘的灯果。' : '慢慢来，樱花落进池子里也要漂好一阵呢。'
      return say(letter + '本岛杉并木里有几束金色的木漏日。滑进光里，露湿的风绒就晒干啦，一鼓作气飞上云海吧。')
    }
    case '璃音':
      if (reply === 'repair' && journey.repairLamp()) return say('看，八片海硝子，亮成一盏听澜祭的灯！这颗灯果给你。还有……我在红叶礁石边捡到这枚刻纹古铜音簧。请你把它带回云顶，让最高的那一声回家。')
      if (journey.hasCopperReed) return say(journey.fullResonance ? '刚才，檐下的灯跟着最高的那个音，轻轻晃了一下。' : '古铜音簧的刻纹像一道小浪。云顶的大风铃橹，正等着它呢。')
      return say(`这盏彩玻风灯还缺八片海硝子。朱红鸟居、白石拱门和这片浅岸都找得到。你带来了 ${journey.seaGlass} 片。`, ...journey.seaGlass >= 8 ? [{ label: '递上 8 片海硝子', action: 'repair' as const }] : [])
  }
}

export function replies(journey: Expedition) {
  const notes: { name: Speaker; paper: string; text: string }[] = []
  const has = (id: Parameters<typeof journey.grant>[number]) => journey.rewards.has(id)
  if (journey.mailDelivered.has('墨墨')) notes.push({ name: '墨墨', paper: '铅笔速写', text: '那只邮票上倒着飞的海鸥，我又画了一遍。你看，它正好接住了往下掉的太阳。' })
  if (has('silver-1')) notes.push({ name: '墨墨', paper: '画板背面', text: '今天我坐到了台子的最外边。画里的海，终于有地方放下你的三处远方了。' })
  if (journey.mailDelivered.has('云婆婆')) notes.push({ name: '云婆婆', paper: '樱花茶笺', text: '信封里夹了两片花。用热水泡开，一片是你的，一片替我捎给松伯。' })
  if (has('reed')) notes.push({ name: '璃音', paper: '琉璃谢卡', text: '你捡的第八片海硝子，天黑才显出蓝来。今夜经过海湾，认准那一点蓝光就是家。' })
  if (has('fruit-2')) notes.push({ name: '小浪', paper: '印着沙粒的球票', text: '第十下我差点没接住！明天退潮，老地方。帽子飞了算海风得一分。' })
  if (has('fruit-3')) notes.push({ name: '茶婶', paper: '焙茶纸', text: '你带来的松果还剩两枚。我种在红伞旁了，往后每年来量一量吧。' })
  if (has('fruit-5')) notes.push({ name: '阿澈', paper: '竹溪航线图', text: '最后一个圈轻轻响了六次。水车旁的风柱已经调高，来试试一口气飞到云上吧！' })
  const book = journey.almanac
  if (book.owned.has('foxMask')) notes.push({ name: '栗丸', paper: '饭团的竹叶', text: '今晚豆豆自己钻出来了。他说，远远看见一只小狐狸，脸上写着「饭好了」。第三个饭团在你那边。' })
  if (book.owned.has('starCharm')) notes.push({ name: '花音', paper: '向日葵拓印', text: '你记下的第十样风物，我今天也去看了。回来时才发现，一路上我都在找你的脚印。' })
  if (book.hasRecited) notes.push({ name: '五郎', paper: '灯台值夜簿', text: '昨夜灯下真有一船星。我把咱们那首小诗念给它们听，船尾亮了好一会儿。' })
  if (book.owned.has('furoshiki')) notes.push({ name: '波波', paper: '一角旧海图', text: '两处宝藏都让你找到啦。我又寄出一只瓶子，里面是包袱的系法。要是先收到这封信，就先打个蝴蝶结吧。' })
  return notes
}
