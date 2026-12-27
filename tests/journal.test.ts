import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { almanacEntries, almanacNames, outfitIds, treasureRiddles } from '../src/game/almanacAndRiddles'
import { Expedition, names } from '../src/game/expedition'
import { PlayerPhysics } from '../src/player/playerPhysics'
import { journal } from '../src/ui/journal'

// Minimal dialog surface. Tabs and wardrobe controls come from the rendered markup.
function open(journey: Expedition, showCard = false) {
  const doc = { activeElement: null as unknown }
  vi.stubGlobal('document', doc)
  function button(key: string) {
    return {
      dataset: { outfit: key }, onclick: () => {}, setAttribute: vi.fn(),
      focus() { doc.activeElement = this }, click() { this.onclick() },
    }
  }
  const tabs = new Map<string, ReturnType<typeof button>>()
  let markup = '', outfits: ReturnType<typeof button>[] = []
  const article = {
    get innerHTML() { return markup },
    set innerHTML(value: string) {
      markup = value
      outfits = [...markup.matchAll(/data-outfit="(\w+)"/g)].map(match => button(match[1]))
    },
    setAttribute: vi.fn(),
    querySelectorAll: () => outfits,
  }
  const dialog = {
    innerHTML: '', showModal() {},
    querySelector: (selector: string) => selector === 'article' ? article : {},
    querySelectorAll() {
      for (const [, key] of this.innerHTML.matchAll(/data-page="(\w+)"/g)) tabs.set(key, button(key))
      return [...tabs.values()]
    },
    onkeydown: (_event: Partial<KeyboardEvent>) => {},
  }
  journal(dialog as unknown as HTMLDialogElement, journey, showCard)
  return {
    tabs,
    page(key: string) { tabs.get(key)!.click(); return article.innerHTML },
    read: () => article.innerHTML,
    press: (code: string) => dialog.onkeydown({ code, preventDefault() {} }),
  }
}

describe('风语邮差手账', () => {
  let journey: Expedition
  beforeEach(() => {
    vi.stubGlobal('localStorage', { getItem: () => null, setItem() {} })
    journey = new Expedition(new PlayerPhysics())
  })
  afterEach(() => vi.unstubAllGlobals())

  it('未遇白兔只显示拜访提示，未获的诗笺不透露诗句和藏品', () => {
    const book = open(journey)
    expect(book.tabs.size).toBe(8)
    expect(book.page('almanac')).toContain('白兔')
    expect(book.page('riddles').match(/未拆的诗笺/g)).toHaveLength(4)
    for (const entry of treasureRiddles) {
      expect(book.read()).not.toContain(entry.poem)
      expect(book.read()).not.toContain(entry.keepsake)
    }
  })

  it('翻页时按当前进度显示十二枚邮票、四幅地图和已开箱的纪念物', () => {
    const book = open(journey)
    journey.almanac.met.add('花音')
    for (const { id } of almanacEntries) journey.almanac.observed.add(id)
    expect(book.page('almanac').match(/role="img"/g)).toHaveLength(12)
    for (const { id } of treasureRiddles) journey.almanac.clues.add(id)
    journey.almanac.solved.add(2)
    expect(book.page('riddles').match(/role="img"/g)).toHaveLength(4)
    expect(book.read()).toContain(treasureRiddles[1].keepsake)
    expect(book.read().match(/已珍藏/g)).toHaveLength(1)
  })

  it('装备方向键跳过锁定款，逐件穿脱和重复翻页都保持当前穿戴', () => {
    journey.rally(18)
    journey.almanac.owned.add('starCharm')
    const book = open(journey)
    expect(book.read().match(/data-outfit=/g)).toHaveLength(2)
    book.press('ArrowUp')
    book.press('KeyE')
    expect(journey.almanac.worn).toEqual(new Set(['hat', 'starCharm']))
    book.press('ArrowDown')
    book.press('KeyE')
    expect(journey.wearingHat).toBe(false)
    expect(journey.almanac.worn).toEqual(new Set(['starCharm']))
    for (const id of outfitIds) journey.almanac.owned.add(id)
    book.page('album')
    expect(book.page('bag').match(/data-outfit=/g)).toHaveLength(5)
    expect(book.read().match(/aria-pressed="true"/g)).toHaveLength(1)
  })

  it('成绩页列出四项记录和两枚首胜勋章', () => {
    journey.rally(27)
    journey.finishFlight(21.376)
    for (const kind of ['regatta', 'skyglide'] as const) {
      const elapsed = kind === 'regatta' ? 33.14 : 26.99
      journey.finishTrial({ kind, elapsed, best: elapsed, firstWin: true, record: true, pinecones: 30 })
    }
    const bag = open(journey).read()
    for (const word of ['27 拍', '21.38 秒', '33.14 秒', '26.99 秒', '青岚掌舵手', '樱岚追风翼']) expect(bag).toContain(word)
  })

  it('风闻合并十五位已结识岛民，回信以四项任务的完成状态为准', () => {
    const book = open(journey)
    for (const name of names) journey.met.add(name)
    for (const name of almanacNames) journey.almanac.met.add(name)
    expect(book.page('rumors').match(/<section>/g)).toHaveLength(15)
    expect(book.page('letters')).toContain('信袋里还空着')
    for (const { id } of almanacEntries.slice(0, 10)) journey.almanac.observed.add(id)
    journey.almanac.solved.add(1)
    journey.almanac.solved.add(3)
    for (const name of ['花音', '栗丸', '波波'] as const) journey.almanac.talk(journey, name)
    journey.almanac.talk(journey, '五郎', 'poem')
    const letters = book.page('letters')
    expect(letters.match(/<section>/g)).toHaveLength(4)
    for (const name of ['花音', '栗丸', '波波', '五郎']) expect(letters).toContain(name)
  })

  it('鱼拓与巡礼位于诗笺和风闻之间，展出十景与二十四枚印位', () => {
    const book = open(journey)
    expect([...book.tabs.keys()]).toEqual(['bag', 'album', 'almanac', 'riddles', 'gyotaku', 'stamps', 'rumors', 'letters'])
    expect(book.page('gyotaku').match(/景 · 待拓/g)).toHaveLength(10)
    expect(book.page('stamps').match(/data-stamp=/g)).toHaveLength(24)
  })

  it('共鸣贺卡仅在结局解锁，新增两页后仍能从合奏直接打开', () => {
    expect(open(journey, true).tabs.has('keepsake')).toBe(false)
    journey.fullResonance = true
    const book = open(journey, true)
    expect(book.tabs.size).toBe(9)
    expect(book.read()).toContain('听澜祭 · 旅途纪念')
  })
})
