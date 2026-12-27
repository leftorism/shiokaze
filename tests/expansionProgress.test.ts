import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { Expedition } from '../src/game/expedition'
import { PlayerPhysics } from '../src/player/playerPhysics'
import { talk, replies } from '../src/game/dialogue'
import { almanacEntries, almanacNeighbors, treasureRiddles } from '../src/game/almanacAndRiddles'
import { trialAwards, type TrialResult } from '../src/game/seaAndSkyTrials'

const load = () => new Expedition(new PlayerPhysics())
let data: string | null
beforeEach(() => {
  data = null
  vi.stubGlobal('localStorage', { getItem: () => data, setItem: (_: string, value: string) => { data = value } })
})
afterEach(() => { vi.unstubAllGlobals() })

it('按首次完赛和有效刷新各记一次，含消费的存档回港、读回和重置', () => {
  const trip = load()
  const win: TrialResult = { kind: 'regatta', elapsed: 34, best: 34, firstWin: true, record: true, pinecones: 30, medal: trialAwards.regatta }
  expect(trip.finishTrial(win)).toBe(30)
  expect(trip.finishTrial(win)).toBe(0)
  expect(trip.finishTrial({ ...win, kind: 'skyglide', medal: trialAwards.skyglide })).toBe(30)
  const improved = { ...win, elapsed: 33, best: 33, firstWin: false, pinecones: 12, medal: undefined }
  expect(trip.finishTrial(improved)).toBe(12)
  expect(trip.finishTrial(win)).toBe(0)
  for (const chest of treasureRiddles) {
    Object.assign(trip.player, chest)
    trip.almanac.clues.add(chest.id)
    trip.almanac.interact(trip, 'R')
  }
  trip.exchange()
  trip.exchange()
  trip.repairLamp()
  const fresh = load()
  const book = fresh.almanac
  fresh.returnToPort()
  fresh.returnToPort()
  expect(fresh.almanac).toBe(book)
  expect(fresh).toMatchObject({ bestRegatta: 33, bestSkyglide: 34, pinecones: 92, seaGlass: 4 })
  expect([...fresh.medals]).toEqual([trialAwards.regatta, trialAwards.skyglide])
  fresh.newJourney()
  expect(fresh.almanac).not.toBe(book)
  const reset = load()
  expect(reset).toMatchObject({ bestRegatta: 0, bestSkyglide: 0, pinecones: 0, seaGlass: 0 })
  expect(reset.medals.size + reset.almanac.solved.size).toBe(0)
})

it('旧存档中收起的草帽保持收起，新岛民的四封回信和所得跨刷新保留', () => {
  data = JSON.stringify({ rewards: ['hat'], wearingHat: false, met: ['松伯'] })
  const trip = load()
  expect(trip.almanac.owned.has('hat')).toBe(true)
  expect(trip.almanac.worn.size).toBe(0)
  talk(trip, '花音')
  for (const entry of almanacEntries) trip.almanac.observed.add(entry.id)
  talk(trip, '花音')
  talk(trip, '豆豆')
  talk(trip, '栗丸')
  talk(trip, '五郎')
  talk(trip, '五郎', 'poem')
  for (const chest of treasureRiddles.slice(0, 2)) {
    Object.assign(trip.player, chest)
    trip.almanac.clues.add(chest.id)
    trip.almanac.interact(trip, 'R')
  }
  talk(trip, '波波')
  trip.almanac.toggleOutfit('foxMask', trip)
  const fresh = load()
  expect(fresh.almanac.worn).toEqual(new Set(['foxMask']))
  expect(fresh.pinecones).toBe(40)
  expect(replies(fresh).map(r => r.name)).toEqual(['栗丸', '花音', '五郎', '波波'])
})

it('旧交互、实时生灵和新岛民按三维距离统一选取，观察后自动换到下一项', () => {
  const trip = load()
  talk(trip, '花音')
  const site = almanacNeighbors.栗丸
  Object.assign(trip.player, site, { x: site.x + 1.5 })
  const other = [{ site: { ...site, x: site.x + .5 }, label: '看板', radius: 2 }]
  const birds = [{ ...site, id: 'gull' as const, x: site.x + 1 }]
  expect(trip.nearbyEvent(other, birds)?.label).toBe('静静观察')
  trip.nearbyEvent(other, birds)?.start?.()
  expect(trip.nearbyEvent(other, birds)?.label).toBe('看板')
  Object.assign(trip.player, site)
  expect(trip.nearbyEvent(other, birds)?.label).toBe('与栗丸交谈')
})
