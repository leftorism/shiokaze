import { describe, expect, it } from 'vitest'
import {
  GhibliComposer, createIslandReverb, islandScores, midiToHz, ringIslandNotes, themeFor,
} from '../src/audio/ghibliComposer'
import type { MusicContextState, MusicTheme } from '../src/audio/ghibliComposer'

type Event = { kind: string, value: number, time: number, constant?: number }

class Param {
  value = 1
  events: Event[] = []
  private add(kind: string, value: number, time: number, constant?: number) {
    if (!Number.isFinite(value) || !Number.isFinite(time) || time < 0) throw Error('Invalid automation')
    this.events.push({ kind, value, time, constant })
    return this
  }
  setValueAtTime(v: number, t: number) { return this.add('set', v, t) }
  linearRampToValueAtTime(v: number, t: number) { return this.add('linear', v, t) }
  exponentialRampToValueAtTime(v: number, t: number) {
    if (v <= 0) throw Error('Invalid exponential ramp')
    return this.add('exponential', v, t)
  }
  setTargetAtTime(v: number, t: number, constant: number) {
    if (!(constant > 0)) throw Error('Invalid time constant')
    return this.add('target', v, t, constant)
  }
}

class MockNode {
  outputs: (MockNode | Param)[] = []
  disconnected = 0
  connect<T extends MockNode | Param>(other: T) {
    this.outputs.push(other)
    return other
  }
  disconnect() {
    this.outputs.length = 0
    this.disconnected++
  }
}
class Gain extends MockNode { gain = new Param() }
class Filter extends MockNode { frequency = new Param(); Q = new Param(); type = '' }
class Panner extends MockNode { pan = new Param() }
class Room extends MockNode { buffer?: AudioBuffer; normalize = false }
class Source extends MockNode {
  startAt = -1
  stopAt = Infinity
  stopped = false
  onended: (() => void) | null = null
  start(when: number) {
    if (this.startAt !== -1 || !Number.isFinite(when)) throw Error('Invalid start')
    this.startAt = when
  }
  stop(when?: number) {
    if (this.startAt < 0) throw Error('Stopped before start')
    if (when === undefined) this.stopped = true
    else {
      if (!(when > this.startAt && Number.isFinite(when))) throw Error('Invalid stop')
      this.stopAt = when
    }
  }
}
class Osc extends Source {
  frequency = new Param()
  detune = new Param()
  type = ''
  get hz() { return this.frequency.events[0].value }
}
class Noise extends Source { buffer?: AudioBuffer; loop = false }

class MockAudio {
  currentTime = 0
  sampleRate = 24000
  state = 'running'
  nodes: MockNode[] = []
  active = new Set<Source>()
  private node<T extends MockNode>(n: T) {
    this.nodes.push(n)
    if (n instanceof Source) this.active.add(n)
    return n
  }
  createGain() { return this.node(new Gain()) }
  createOscillator() { return this.node(new Osc()) }
  createStereoPanner() { return this.node(new Panner()) }
  createBufferSource() { return this.node(new Noise()) }
  createBiquadFilter() { return this.node(new Filter()) }
  createConvolver() { return this.node(new Room()) }
  createBuffer(numberOfChannels: number, length: number, sampleRate: number) {
    const channels = Array.from({ length: numberOfChannels }, () => new Float32Array(length))
    return { numberOfChannels, length, sampleRate, duration: length / sampleRate,
      getChannelData: (i: number) => channels[i] }
  }
  get ctx() { return this as unknown as AudioContext }
  get oscillators() { return this.nodes.filter((n): n is Osc => n instanceof Osc) }
  get notes() { return this.nodes.filter((n): n is Panner => n instanceof Panner) }
  get wet() { return (this.nodes.find(n => n instanceof Room)!.outputs[0] as Gain).gain }
  advance(now: number) {
    this.currentTime = now
    this.active.forEach(src => {
      if (!src.stopped && src.stopAt > now) return
      this.active.delete(src)
      src.onended?.()
    })
  }
}

function setup(state: MusicContextState = {}) {
  const audio = new MockAudio(), output = new Gain()
  const composer = new GhibliComposer(audio.ctx, output as unknown as GainNode)
  composer.setContextState(state)
  function playTo(seconds: number) {
    while (audio.currentTime < seconds) {
      composer.tick(audio.currentTime)
      audio.advance(Math.min(seconds, audio.currentTime + .05))
    }
    composer.tick(seconds)
  }
  return { audio, composer, output, playTo }
}

const routes: [MusicContextState, MusicTheme][] = [
  [{ island: 'main', area: '汐见渔港' }, 'harbor'],
  [{ island: '汐风内海', area: '青岚海峡' }, 'harbor'],
  [{ island: 'reef', area: '白鸥灯台' }, 'harbor'],
  [{ area: '夏滨球场' }, 'harbor'],
  [{ island: 'east' }, 'east'],
  [{ island: '鸣砂东岛', area: '鸣砂浅湾' }, 'east'],
  [{ area: '白垩海风风车塔' }, 'east'],
  [{ area: '石垣茶畑' }, 'terrace'],
  [{ area: '紫阳花崖' }, 'terrace'],
  [{ area: '风铃山道' }, 'terrace'],
  [{ area: '竹溪水车', minigame: false }, 'terrace'],
  [{ area: '幽泉秘湾' }, 'terrace'],
  [{ island: 'spring', area: '汐见渔港' }, 'spring'],
  [{ island: '樱见汤岛' }, 'spring'],
  [{ area: '山樱露天汤' }, 'spring'],
  [{ island: 'autumn' }, 'autumn'],
  [{ island: '红叶岚岛' }, 'autumn'],
  [{ area: '枯山水古祠' }, 'autumn'],
  [{ area: '杉并木雾林' }, 'summit'],
  [{ area: '天风神乐台' }, 'summit'],
  [{ area: '夏滨球场', minigame: 'rally' }, 'minigame'],
  [{ area: '竹溪水车', minigame: 'rings' }, 'minigame'],
  [{ island: 'autumn', minigame: true }, 'minigame'],
]

describe('regional scores', () => {
  it('rings five glass bells in order, then releases each fundamental and overtone', () => {
    const audio = new MockAudio()
    const bus = Object.assign(audio.createGain(), { context: audio.ctx }) as unknown as GainNode
    const scale = [76, 79, 81, 84, 86]
    ringIslandNotes(undefined, scale)
    expect(audio.active.size).toBe(0)
    ringIslandNotes(bus, scale)
    expect(audio.oscillators).toHaveLength(15)
    scale.forEach((note, i) => {
      const tone = audio.oscillators[3 * i]
      expect(tone.hz).toBeCloseTo(midiToHz(note))
      expect(tone.startAt).toBeCloseTo(i * .23)
    })
    audio.advance(2.8)
    expect(audio.active.size).toBe(0)
    expect(audio.oscillators.every(o => o.disconnected === 1 && !o.onended)).toBe(true)
  })
  it('selects by region and island, with both games taking precedence', () => {
    const { composer } = setup()
    for (const [state, expected] of routes) {
      composer.setContextState(state)
      expect(themeFor(state)).toBe(expected)
      expect(composer.getActiveTheme()).toBe(expected)
    }
    composer.setContextState({ area: '竹溪水车', minigame: 'none' })
    expect(composer.getActiveTheme()).toBe('terrace')
  })

  it('has seven distinct themes and correctly tuned reference pitches', () => {
    expect(Object.keys(islandScores).sort()).toEqual(['autumn', 'east', 'harbor', 'minigame', 'spring', 'summit', 'terrace'])
    expect(new Set(Object.values(islandScores).map(s => s.title)).size).toBe(7)
    expect(midiToHz(69)).toBe(440)
    expect(midiToHz(60)).toBeCloseTo(261.626, 3)
    expect(islandScores.harbor.bars[0].voicing).toEqual([48, 55, 59, 62, 64])
  })

  for (const [theme, score] of Object.entries(islandScores)) {
    it(theme + ' has three complete eight-bar phrases, singable notes and aligned parts', () => {
      expect(score.bars).toHaveLength(24)
      expect(score.bpm).toBeGreaterThan(0)
      expect(new Set(score.bars.map(b => b.chord)).size).toBeGreaterThanOrEqual(8)
      const duration = score.meter === '6/8' ? 6 : 8
      const notes: number[] = []
      const phrases = [0, 8, 16].map(start => score.bars.slice(start, start + 8).flatMap(b => b.melody))
      for (const phrase of phrases) {
        expect(phrase.some(e => e.midi === null)).toBe(true)
        expect(phrase.filter(e => e.midi !== null).length).toBeGreaterThan(10)
      }
      expect(phrases[0]).not.toEqual(phrases[1])
      expect(phrases[0]).not.toEqual(phrases[2])
      for (const [index, bar] of score.bars.entries()) {
        expect(bar.voicing.length).toBeGreaterThanOrEqual(4)
        notes.push(...bar.voicing)
        expect(bar.melody.length).toBeGreaterThan(0)
        for (const part of [bar.melody, bar.answer]) {
          if (!part.length) continue
          let end = 0
          for (const e of part) {
            expect(e.at).toBe(end)
            expect(Number.isInteger(e.length * 2) && e.length > 0).toBe(true)
            if (e.midi !== null) notes.push(e.midi)
            end += e.length
          }
          expect(end, theme + ' bar ' + (index + 1)).toBe(duration)
        }
      }
      expect(notes.every(n => Number.isInteger(n) && midiToHz(n) >= 65 && midiToHz(n) <= 2000)).toBe(true)
      if (theme === 'spring') expect(notes.every(n => [2, 4, 7, 9, 11].includes(n % 12))).toBe(true)
    })
  }
})

const destinations: Record<MusicTheme, MusicContextState> = {
  harbor: { area: '汐见渔港' }, terrace: { area: '风铃山道' },
  spring: { island: 'spring' }, autumn: { island: 'autumn' }, east: { island: 'east' },
  summit: { area: '杉并木雾林' }, minigame: { minigame: 'rings' },
}

describe('Web Audio instruments and space', () => {
  it('leaves 18 ms of pre-delay, decorrelates the ears and decays into silence', () => {
    const audio = new MockAudio(), room = createIslandReverb(audio.ctx)
    const ir = room.buffer!
    expect(room.normalize).toBe(true)
    expect(ir.numberOfChannels).toBe(2)
    expect(ir.duration).toBeGreaterThanOrEqual(1.7)
    expect(ir.duration).toBeLessThanOrEqual(2)
    const delay = Math.round(audio.sampleRate * .018)
    const left = ir.getChannelData(0), right = ir.getChannelData(1)
    expect(left[delay + 35]).not.toBe(right[delay + 35])
    const energy = (data: Float32Array) => data.reduce((sum, x) => sum + x * x, 0)
    for (const side of [left, right]) {
      expect(energy(side.subarray(0, delay))).toBe(0)
      const early = energy(side.subarray(delay, delay + 4800))
      expect(early).toBeGreaterThan(1)
      expect(energy(side.subarray(-4800))).toBeLessThan(early * .001)
    }
  })

  it('rolls nylon strings by 15–25 ms, doubles the piano and closes the low-pass envelope', () => {
    const { audio, playTo } = setup()
    playTo(.74)
    const strings = audio.oscillators.filter(o => o.hz === midiToHz(64))
    expect(strings.map(o => o.detune.events[0].value)).toEqual([-2.5, 2.5])
    const closing = audio.nodes.filter((n): n is Filter => n instanceof Filter && n.type === 'lowpass')
    expect(closing.some(n => n.frequency.events[1]?.value < n.frequency.events[0]?.value)).toBe(true)
    const rolled = audio.oscillators.filter(o => o.startAt > .68 && [59, 62].some(m => midiToHz(m) === o.hz))
    expect(rolled).toHaveLength(2)
    expect(rolled[1].startAt - rolled[0].startAt).toBeGreaterThanOrEqual(.015)
    expect(rolled[1].startAt - rolled[0].startAt).toBeLessThanOrEqual(.025)
  })

  it('adds the koto bend, breath noise and delayed flute vibrato in cents', () => {
    const { audio, playTo } = setup(destinations.spring)
    playTo(.98)
    expect(audio.oscillators.some(o => o.detune.events.some(e => e.value === 13))).toBe(true)
    expect(audio.nodes.some(n => n instanceof Noise && n.stopAt - n.startAt > .4)).toBe(true)
    const lfo = audio.oscillators.find(o => o.hz > 4.9 && o.hz < 5.2)!
    const depth = lfo.outputs[0] as Gain
    expect(depth.gain.value).toBe(0)
    expect(depth.gain.events[0].time - lfo.startAt).toBeCloseTo(.2)
    expect(depth.gain.events[1].value).toBeGreaterThan(0)
    expect(depth.outputs).toContain(audio.oscillators.find(o => o.hz === 440)!.detune)
  })

  it('gives the celesta inharmonic partials with shorter tails than its fundamental', () => {
    const { audio, composer } = setup(destinations.autumn)
    composer.tick()
    const fundamental = audio.oscillators.find(o => o.hz === midiToHz(76))!
    for (const ratio of [2.73, 5.41]) {
      const partial = audio.oscillators.find(o => o.hz === fundamental.hz * ratio)!
      expect(partial.stopAt).toBeLessThan(fundamental.stopAt)
    }
  })
})

describe('musical transport', () => {
  for (const theme of Object.keys(destinations) as MusicTheme[]) {
    it('performs every ' + theme + ' lead note in time through the loop and reclaims finished voices', () => {
      const { audio, composer, playTo } = setup(destinations[theme])
      const score = islandScores[theme], unit = 30 / score.bpm
      const barSize = score.meter === '6/8' ? 6 : 8
      const end = score.bars.length * barSize * unit
      playTo(end + 1)
      const oscillators = audio.oscillators
      expect(oscillators.every(o => (o.hz === 5.06 || o.hz >= 65) && o.hz < audio.sampleRate / 2)).toBe(true)
      const key = (at: number, hz: number) => Math.round(at * 1000) + '/' + hz.toFixed(3)
      const performed = new Set(oscillators.map(o => key(o.startAt, o.hz)))
      const first = Math.min(...oscillators.map(o => o.startAt))
      const missing: string[] = []
      for (const [i, bar] of [...score.bars, score.bars[0]].entries()) {
        for (const note of bar.melody) {
          const when = first + (i * barSize + note.at) * unit
          if (note.midi === null || when > end + 1) continue
          const event = key(when, midiToHz(note.midi))
          if (!performed.has(event)) missing.push(event)
        }
      }
      expect(missing).toEqual([])
      expect(composer.scheduled).toBeGreaterThan(0)
      expect(composer.scheduled).toBeLessThan(45)
      audio.advance(end + 10)
      expect(composer.scheduled).toBe(0)
      expect(audio.active.size).toBe(0)
      expect(audio.notes.every(p => p.disconnected === 1)).toBe(true)
      expect(oscillators.every(o => !o.stopped && o.disconnected === 1 && !o.onended)).toBe(true)
      composer.stopAll()
      expect(audio.nodes.every(n => n.disconnected === 1)).toBe(true)
    })
  }

  it('finishes the current beat before a handoff and lets the old room decay', () => {
    const { audio, composer, playTo } = setup()
    playTo(.05)
    const original = audio.oscillators[0]
    composer.setContextState(destinations.autumn)
    // Harbor's E4 piano already has an E5 partial. Identify the new bell by
    // its inharmonic mode instead of mistaking that overtone for the handoff.
    const bellMode = midiToHz(76) * 2.73
    playTo(.28)
    expect(audio.oscillators.some(n => n.hz === bellMode)).toBe(false)
    playTo(.72)
    const bell = audio.oscillators.find(n => n.hz === bellMode)!
    expect(bell.startAt - original.startAt).toBeCloseTo(60 / islandScores.harbor.bpm)
    expect(original.stopped).toBe(false)
    expect(original.disconnected).toBe(0)
    const ramps = audio.nodes.filter((n): n is Gain => n instanceof Gain)
      .flatMap(n => n.gain.events).filter(e => e.kind === 'target' && e.time === bell.startAt)
    expect(ramps.some(e => e.value === 0)).toBe(true)
    expect(ramps.some(e => e.value > 0)).toBe(true)
    expect(audio.nodes.filter(n => n instanceof Room)).toHaveLength(1)
  })

  it('lifts into chord tones, adds notes and increases the wet return as speed rises', () => {
    const walk = setup(), glide = setup({ mode: 'glide', speed: 8 })
    const dive = setup({ gliding: true, glideSpeed: 24 })
    for (const run of [walk, glide, dive]) run.playTo(2.4)
    expect(glide.audio.notes.length).toBeGreaterThan(walk.audio.notes.length)
    expect(dive.audio.notes.length).toBeGreaterThan(glide.audio.notes.length)
    expect(glide.audio.wet.events[0].value).toBeGreaterThan(walk.audio.wet.events[0].value)
    expect(dive.audio.wet.events[0].value).toBeGreaterThan(glide.audio.wet.events[0].value)
    expect(dive.audio.oscillators.some(o => o.hz === midiToHz(55 + 24))).toBe(true)
    dive.composer.setContextState({ mode: 'glide', speed: 24, resting: true })
    expect(dive.audio.wet.events.at(-1)?.value).toBe(walk.audio.wet.events[0].value)
    expect(dive.audio.wet.events.at(-1)?.kind).toBe('target')
    expect(dive.composer.getActiveTheme()).toBe('harbor')
  })

  it('answers a mid-beat takeoff immediately without shifting the next summit pulse', () => {
    const { audio, composer, playTo } = setup(destinations.summit)
    playTo(.02)
    const before = audio.notes.length
    const settings = { ...destinations.summit, mode: 'glide', speed: 12 }
    composer.setContextState(settings)
    composer.tick()
    composer.setContextState(settings)
    composer.tick()
    expect(audio.notes).toHaveLength(before + 1)
    const launch = audio.oscillators.find(o => o.startAt >= .02)!
    expect(launch.startAt - .02).toBeLessThan(.03)
    expect(launch.hz).toBe(midiToHz(islandScores.summit.bars[0].voicing[1] + 24))
    playTo(.55)
    const next = audio.oscillators.find(o => o.startAt > .1)!
    expect(next.startAt).toBeCloseTo(.012 + 30 / islandScores.summit.bpm + .009)
  })

  it('thins the accompaniment, broadens the pulse and brings the piano forward while seated', () => {
    const walk = setup(), bench = setup({ resting: true })
    walk.playTo(3)
    bench.playTo(3)
    expect(bench.audio.notes.length).toBeLessThan(walk.audio.notes.length)
    const firstPiano = (audio: MockAudio) => audio.oscillators.find(o => o.detune.events[0].value === -2.5)!
    expect(firstPiano(bench.audio).startAt).toBeGreaterThan(firstPiano(walk.audio).startAt)
    const autumn = setup({ ...destinations.autumn, resting: true })
    autumn.composer.tick()
    expect(firstPiano(autumn.audio).hz).toBe(midiToHz(76))
    expect(autumn.audio.oscillators.some(o => o.hz === midiToHz(76) * 2.73)).toBe(false)
  })

  it.each([.04, 12])('撤回 0.32 秒后尚未发声的音符，暂停 %s 秒后按原拍序和相位恢复', duration => {
    const { audio, composer, playTo } = setup(), reference = setup()
    reference.playTo(1.1)
    playTo(.32)
    const queued = [...audio.active].filter(source => source.startAt > .32)
    expect(queued.length).toBeGreaterThan(0)
    composer.setContextState({ paused: true })
    expect(queued.every(source => source.stopped && source.disconnected === 1 && !source.onended)).toBe(true)
    audio.advance(.32 + duration)
    composer.setContextState({})
    playTo(1.1 + duration)
    const played = audio.oscillators.filter(source => !source.stopped)
    expect(played).toHaveLength(reference.audio.oscillators.length)
    reference.audio.oscillators.forEach((source, index) => {
      expect(played[index].hz).toBeCloseTo(source.hz)
      expect(played[index].startAt).toBeCloseTo(source.startAt + (source.startAt > .32 ? duration : 0), 6)
    })
  })

  it('handles pause, suspended contexts, duplicate ticks and long frame gaps without catch-up bursts', () => {
    const { audio, composer } = setup({ paused: true })
    composer.tick()
    expect(audio.nodes).toHaveLength(0)
    composer.setContextState({})
    audio.state = 'suspended'
    composer.tick()
    expect(audio.nodes).toHaveLength(0)
    audio.state = 'running'
    composer.tick()
    const initial = audio.notes.length
    composer.tick()
    expect(audio.notes).toHaveLength(initial)
    composer.setContextState({ paused: true })
    audio.advance(60)
    composer.tick()
    expect(audio.notes).toHaveLength(initial)
    expect(composer.scheduled).toBe(0)
    composer.setContextState({ mode: 'glide', speed: NaN })
    composer.tick()
    audio.advance(120)
    composer.tick()
    expect(audio.notes.length).toBeLessThan(initial + 8)
    expect(audio.notes.length).toBeGreaterThan(initial)
  })

  it('synchronously stops even pending sources, disconnects every owned node and can restart', () => {
    const { audio, composer, output, playTo } = setup({ ...destinations.spring, mode: 'glide', speed: 24 })
    playTo(.81)
    expect(audio.active.size).toBeGreaterThan(0)
    expect([...audio.active].some(src => src.startAt > audio.currentTime)).toBe(true)
    expect([...audio.active].some(src => src instanceof Noise)).toBe(true)
    composer.stopAll()
    composer.stopAll()
    expect(composer.scheduled).toBe(0)
    expect([...audio.active].every(src => src.stopped && !src.onended)).toBe(true)
    expect(audio.nodes.every(n => n.disconnected === 1 && !n.outputs.length)).toBe(true)
    expect(output.disconnected).toBe(0)
    audio.advance(1)
    composer.tick()
    expect(composer.scheduled).toBeGreaterThan(0)
    expect(audio.nodes.filter(n => n instanceof Room)).toHaveLength(2)
    composer.stopAll()
    expect(audio.nodes.every(n => n.disconnected === 1)).toBe(true)
  })
})
