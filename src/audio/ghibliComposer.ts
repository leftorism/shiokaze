import type { SoundPostcardSpec } from '../game/v25Contracts'
import type { SeasonId } from '../game/v30Contracts'

export type MusicTheme = 'harbor' | 'east' | 'terrace' | 'spring' | 'autumn' | 'summit' | 'minigame'

/** A full snapshot. Both region() labels and the short island IDs are accepted. */
export interface MusicContextState {
  season?: SeasonId
  island?: string | null
  area?: string
  mode?: string
  speed?: number
  gliding?: boolean
  glideSpeed?: number
  minigame?: boolean | string | null
  resting?: boolean
  paused?: boolean
}

// Keep the seven legacy score families stable for callers that enumerate them.
// Snow and sky share the summit family, with independent scores and orchestrations.
type Arrangement = MusicTheme | 'winter'

export function arrangementFor({ island, area = '', season, minigame }: MusicContextState): Arrangement {
  if (minigame && minigame !== 'none') return 'minigame'
  const label = area + ' ' + (island ?? '')
  if (season === 'sky' || island === 'sky' || /浮庭|天风圣殿|云顶|四时回响台/.test(label)) return 'summit'
  if (season && season !== 'summer') return season
  if (!season) {
    if (island === 'spring' || island === 'autumn' || island === 'winter') return island
    if (/银山|雪|树冰|秘汤|圣岳/.test(label)) return 'winter'
    if (/樱|紫藤|浮花|春/.test(label)) return 'spring'
    if (/红叶|清水|鸟居|合掌|银杏|岚山|枯山水/.test(label)) return 'autumn'
    if (/神乐|杉并木|雾林/.test(area)) return 'summit'
  }
  if (island === 'east' || /鸣砂|海风风车/.test(label)) return 'east'
  if (island === 'reef' || /港|镜海|青洞|葵|灯台/.test(area)) return 'harbor'
  if (/茶|紫阳花|风铃|竹溪|竹林|水车|幽泉/.test(area)) return 'terrace'
  return 'harbor'
}

function family(key: Arrangement): MusicTheme { return key === 'winter' ? 'summit' : key }

export function themeFor(state: MusicContextState): MusicTheme {
  return family(arrangementFor(state))
}

export function seasonFor(state: MusicContextState): SeasonId {
  return seasonForArrangement(arrangementFor(state))
}

function seasonForArrangement(key: Arrangement): SeasonId {
  if (key === 'summit') return 'sky'
  if (key === 'spring' || key === 'autumn' || key === 'winter') return key
  return 'summer'
}

export const midiToHz = (midi: number) => 440 * 2 ** ((midi - 69) / 12)

// Keep the field recording's supplied pitches independent of the current
// background score. Water, wood and glass leave different gaps between attacks.
export function postcardPhrase({ timbre, notes }: SoundPostcardSpec) {
  const glass = timbre === 'five_glass' || timbre === 'surf_bell'
  const bronze = timbre === 'temple_bell'
  const start = timbre === 'shishi_odoshi' ? .84 : bronze ? .03 : .18
  const span = glass ? 1.48 : bronze ? .88 : 1.06
  return notes.map((note, i) => {
    const t = i / Math.max(1, notes.length - 1)
    const at = start + span * t + (glass && i % 2 ? .055 : 0)
    const duration = Math.min(2.78 - at, (bronze ? 2.72 : glass ? 1.89 : 1.36) + .24 * t)
    return { hz: midiToHz(note), at, duration, level: (glass ? .063 : .052) * (1 - .23 * t),
      partial: bronze ? 2.73 : glass ? 3.01 : 2.003 }
  })
}

// The corridor is struck one pane at a time by the walker. Its distant
// reply is timed by the journey, so no timer survives a pause or a reset.
const corridorNotes = [76, 79, 81, 84, 86] as const

type TrackEffect = (source: OscillatorNode, start: number, envelope: GainNode, panner?: StereoPannerNode) => void
function glassPartial(bus: AudioNode, hz: number, at: number, level: number, tail: number, attack: number, track?: TrackEffect) {
  const ctx = bus.context
  const osc = ctx.createOscillator(), env = ctx.createGain()
  osc.frequency.setValueAtTime(hz, at)
  env.gain.setValueAtTime(0, at)
  env.gain.linearRampToValueAtTime(level, at + attack)
  env.gain.exponentialRampToValueAtTime(.0001, at + tail)
  osc.connect(env)
  env.connect(bus)
  if (track) track(osc, at, env)
  else osc.onended = () => { osc.onended = null; osc.disconnect(); env.disconnect() }
  osc.start(at)
  osc.stop(at + tail + .01)
}

export function ringCorridorChime(bus: AudioNode | null | undefined, index: number, isEcho = false, track?: TrackEffect, pan?: number) {
  if (!bus || !Number.isInteger(index) || index < 0 || index >= corridorNotes.length) return
  const hz = midiToHz(corridorNotes[index]), at = bus.context.currentTime
  const power = isEcho ? .48 : 1, attack = isEcho ? .068 : .009
  let dest = bus
  const audio = bus.context as AudioContext
  if (pan !== undefined && Number.isFinite(pan) && Math.abs(pan) > .01 && typeof audio.createStereoPanner === 'function') {
    const panner = audio.createStereoPanner()
    panner.pan.setValueAtTime(Math.max(-1, Math.min(1, pan)), at)
    panner.connect(bus)
    dest = panner
  }
  glassPartial(dest, hz, at, .067 * power, isEcho ? 2.76 : 1.73, attack, track)
  glassPartial(dest, hz * 2.008, at, .015 * power, isEcho ? 1.7 : .74, attack, track)
  glassPartial(dest, hz * 3.012, at + .012, .007 * power, isEcho ? .94 : .36, attack, track)
  glassPartial(dest, hz * .997, at + .045, .014 * power, isEcho ? 2.36 : 1.32, .08, track)
}

// Short, in-world resonances share the effects bus, so muting and scene
// changes work even when several bells are still decaying.
export function ringIslandNotes(bus: GainNode | undefined, notes: readonly number[]) {
  if (!bus) return
  const ctx = bus.context
  const start = ctx.currentTime
  notes.forEach((midi, i) => {
    const at = start + i * .23
    for (const [ratio, gain, tail] of [[1, .082, 1.6], [2.71, .022, .53], [4.13, .008, .19]]) {
      glassPartial(bus, midiToHz(midi) * ratio, at, gain, tail, .008)
    }
  })
}

// The no-bus game API uses the unlocked scene's effects channel. Hosts with
// multiple worlds may pass an explicit output. Never create a second context.
export interface ChimeOutput {
  readonly sfxBus?: GainNode
  readonly trackEffect: TrackEffect
}
let chimes: WeakRef<ChimeOutput> | undefined
export function bindResonanceOutput(output: ChimeOutput) {
  if (chimes?.deref() !== output) chimes = new WeakRef(output)
}

export function activeChimeOutput() { return chimes?.deref() }

export function ringResonanceChord(midiNote: number, comboIndex = 0, output = activeChimeOutput()) {
  const bus = output?.sfxBus
  if (!output || !bus || !Number.isFinite(midiNote) || midiNote < 0 || midiNote > 127) return
  const combo = Number.isFinite(comboIndex) ? Math.max(0, Math.min(3, Math.floor(comboIndex))) : 0
  const intervals = [0, 2, 4, 7, 9, 12, 16, 19]
  const start = bus.context.currentTime
  for (let i = 0; i < 5 + combo; i++) {
    const hz = midiToHz(midiNote + intervals[i])
    if (hz > bus.context.sampleRate * .44) break
    const at = start + i * (.084 - combo * .009)
    const power = .064 / (1 + .26 * i)
    glassPartial(bus, hz, at, power, 1.65 + .17 * combo, .009, output.trackEffect)
    if (hz * 2.007 < bus.context.sampleRate * .44)
      glassPartial(bus, hz * 2.007, at, power * .24, .56, .005, output.trackEffect)
    if (i <= combo) glassPartial(bus, hz * .998, at + .045, power * .25, 2.1, .075, output.trackEffect)
  }
}

// Bass first, followed by the actual inner voices. Keep the ninth above the third.
const voicings = {
  Cmaj9: 'C3 G3 B3 D4 E4', 'G/B': 'B2 G3 B3 D4', Am7: 'A2 E3 G3 C4',
  Em7: 'E3 G3 B3 D4', Fmaj7: 'F2 C3 A3 C4 E4', 'C/E': 'E3 G3 C4 E4',
  Dm7: 'D3 A3 C4 F4', G13: 'G2 F3 B3 D4 E4', Cmaj7: 'C3 G3 B3 E4',
  Dm9: 'D3 F3 A3 C4 E4', Em9: 'E3 G3 B3 D4 F#4', Am9: 'A2 E3 G3 B3 C4',
  E7sus4: 'E2 B2 D3 A3 B3', E7: 'E2 B2 D3 G#3 B3', 'Am/C': 'C3 E3 A3 C4',
  Fmaj9: 'F2 C3 A3 E4 G4', Gsus4: 'G2 D3 G3 C4', 'F/G': 'G2 F3 A3 C4',
  C69: 'C3 G3 A3 D4 E4', 'C/G': 'G2 E3 G3 C4', 'Fm/Ab': 'Ab2 F3 Ab3 C4',
  Gmaj9: 'G2 D3 A3 B3 F#4', 'D/F#': 'F#2 D3 A3 D4', Bm7: 'B2 F#3 A3 D4',
  'G/D': 'D3 G3 B3 D4', D7sus4: 'D3 G3 A3 C4', D7: 'D3 F#3 A3 C4',
  G6: 'G2 D3 G3 B3 E4', 'Gadd9/B': 'B2 D3 G3 A3', B7: 'B2 F#3 A3 D#4',
  A7sus4: 'A2 E3 G3 D4', A7: 'A2 E3 G3 C#4', Dadd9: 'D3 A3 D4 E4 F#4',
  Dsus2: 'D3 A3 D4 E4', 'G6/D': 'D3 B3 D4 E4 G4', Asus4: 'A2 E3 A3 D4',
  'Em/A': 'A2 E3 G3 B3', 'G/A': 'A2 G3 B3 D4', 'D5/B': 'B2 D3 A3 D4',
  'Em7/B': 'B2 E3 G3 D4', Gadd9: 'G2 D3 G3 A3 B3', Dsus4: 'D3 G3 A3 D4',
  'D6sus2': 'D3 A3 B3 D4 E4', Dmaj9: 'D3 A3 C#4 E4 F#4', 'A/C#': 'C#3 A3 C#4 E4',
  Bm9: 'B2 F#3 A3 C#4 D4', 'F#m7': 'F#2 C#3 A3 E4', 'D/A': 'A2 F#3 A3 D4',
  'Gmaj7/B': 'B2 G3 D4 F#4', Aadd9: 'A2 E3 B3 C#4', 'Em/G': 'G2 E3 G3 B3',
  'F/A': 'A2 F3 A3 C4', Bbmaj7: 'Bb2 F3 A3 D4', Gm7: 'G2 D3 F3 Bb3',
  C13: 'C3 G3 Bb3 D4 A4', 'Bb/C': 'C3 F3 Bb3 D4', 'F/C': 'C3 F3 A3 C4',
  'C7/E': 'E3 G3 Bb3 C4', A7b9: 'A2 G3 Bb3 C#4', Bb6: 'Bb2 F3 G3 D4',
  F69: 'F2 C3 A3 D4 G4', C7: 'C3 G3 Bb3 E4', G7: 'G2 D3 F3 B3',
}

export interface ScoreEvent {
  /** Offset and duration in eighth notes (0.5 is a sixteenth). Null is a written rest. */
  readonly at: number
  readonly length: number
  readonly midi: number | null
}
export interface ScoreBar {
  readonly chord: keyof typeof voicings
  readonly voicing: readonly number[]
  readonly melody: readonly ScoreEvent[]
  readonly answer: readonly ScoreEvent[]
}
export interface IslandScore {
  readonly title: string
  /** Quarter notes per minute, including in compound time. */
  readonly bpm: number
  readonly meter: '4/4' | '6/8'
  readonly bars: readonly ScoreBar[]
}

function pitch(name: string) {
  const match = /^([A-G])([b#]?)([0-8])$/.exec(name)
  if (!match) throw new Error('Invalid score pitch ' + name)
  const offset = 'C D EF G A B'.indexOf(match[1])
  return 12 * (1 + Number(match[3])) + offset + (match[2] === '#' ? 1 : match[2] === 'b' ? -1 : 0)
}

// A bare pitch lasts an eighth. A suffix extends it, e.g. A4:3 is a dotted quarter.
function line(text: string): ScoreEvent[] {
  let at = 0
  return text.split(' ').map(token => {
    const [name, count = '1'] = token.split(':')
    const event = { at, length: Number(count), midi: name === '-' ? null : pitch(name) }
    at += event.length
    return event
  })
}

function score(title: string, bpm: number, meter: IslandScore['meter'],
  bars: [ScoreBar['chord'], string, string?][]): IslandScore {
  return {
    title, bpm, meter,
    bars: bars.map(([chord, melody, answer]) => ({
      chord, voicing: voicings[chord].split(' ').map(pitch),
      melody: line(melody), answer: answer ? line(answer) : [],
    })),
  }
}

/** Original scores. Each group of eight bars is one phrase (A, B, A′). */
export const islandScores: Readonly<Record<MusicTheme, IslandScore>> = {
  east: score('风车借了半面帆', 108, '6/8', [
    ['Dadd9', '- A4 E5 F#5:2 E5'],
    ['G6/D', 'B4:2 D5 A4:2 -'],
    ['Bm7', 'F#4 A4 D5:2 B4 A4'],
    ['Asus4', 'E5:3 -:2 D5', '-:3 A4 B4 A4'],
    ['Gmaj9', 'B4 D5:2 A5:2 G5'],
    ['D/F#', 'F#5 E5 D5 A4:3'],
    ['Em7', '- G4 B4 E5:2 D5'],
    ['A7', 'C#5:2 A4 -:3', '-:3 E5 B4 A4'],

    ['Bm9', 'D5:2 C#5 F#5:2 -'],
    ['F#m7', 'A5:2 E5 C#5:3'],
    ['G6', 'B4 G4 D5 E5:2 G5'],
    ['D/A', 'F#5:3 - A4 D5'],
    ['Em/G', 'G5:2 E5 B4 D5:2'],
    ['Gadd9', 'A4:2 B4 G4:2 -'],
    ['Em/A', 'E4 B4:2 D5:2 B4'],
    ['A7sus4', 'A4:3 -:3', '-:2 E5 D5 B4 A4'],

    ['Dmaj9', '- A4 E5 F#5 A5:2'],
    ['G6/D', 'G5:2 E5 D5:2 -'],
    ['Bm7', 'A4 D5 F#5:2 E5 B4'],
    ['A/C#', 'C#5:3 - E5 A4'],
    ['Gmaj9', 'B4 D5:2 G5 F#5 E5'],
    ['D/F#', 'D5:2 A4 F#4:3'],
    ['G/A', 'G4 B4 E5:2 - A4'],
    ['D6sus2', 'D5:3 -:3', '-:3 E4 A4 B4'],
  ]),
  harbor: score('晴海与白帆', 88, '4/4', [
    ['Cmaj9', '- E4 G4:2 D5:3 C5'],
    ['G/B', 'B4:3 G4 A4:2 D4 -'],
    ['Am7', '- E4 A4:2 E5:2 D5 C5'],
    ['Em7', 'B4:4 - G4 B4 D5'],
    ['Fmaj7', 'C5:3 A4 G4 A4:2 -'],
    ['C/E', 'G4:2 E4 C4 D4:2 E4 G4'],
    ['Dm7', 'F4:3 A4 C5:2 E5 D5'],
    ['G13', 'B4:2 A4 G4 -:2 D4 G4', '-:4 E5:2 D5:2'],

    ['Am9', 'C5:2 B4 C5 E5:3 G5'],
    ['Em7', 'F#5 E5:3 B4:2 -:2'],
    ['Fmaj9', 'A4 C5 E5:2 G5:3 E5'],
    ['C/G', 'D5:2 C5:3 - G4 C5'],
    ['Dm9', 'F5:3 E5 D5:2 C5 A4'],
    ['Am/C', 'E5:3 C5 A4:2 G4 -'],
    ['F/G', '- A4 C5 D5 F5:2 E5 D5'],
    ['G13', 'E5:2 D5:3 -:3', '-:4 B4 A4 G4 D4'],

    ['Cmaj9', '- E4 G4:2 D5:2 E5 C5'],
    ['G/B', 'B4:3 D5 G5:2 - G4'],
    ['Am9', 'A4:2 C5 E5 B4:2 C5:2'],
    ['C/E', 'G4:4 - E4 G4 C5'],
    ['Fmaj7', 'A4:3 G4 E4 F4 A4 C5'],
    ['Fm/Ab', 'D5:2 C5 Ab4 G4:2 F4 -'],
    ['C/G', 'E4 G4 C5:3 G4 D5:2'],
    ['C69', 'C5:5 -:3', '-:3 E4 G4 D4 C4:2'],
  ]),

  terrace: score('茶垄与紫阳花坡', 99, '6/8', [
    ['Gmaj9', 'B4:2 A4 D5:2 B4'],
    ['D/F#', 'A4:3 - D4 F#4'],
    ['Em7', 'G4 B4:2 E5 D5 B4'],
    ['Bm7', 'A4:2 F#4 -:3'],
    ['Cmaj9', 'E4 G4 A4 B4:2 G4'],
    ['G/B', 'D5:2 B4 G4:2 -'],
    ['Am7', 'A4:2 E4 G4 A4 C5'],
    ['D7sus4', 'D5:3 -:3', '-:3 A4 G4 D4'],

    ['Em9', 'B4 E5:2 F#5 E5 D5'],
    ['B7', 'D#5:3 B4:2 -'],
    ['Cmaj7', 'E5:2 D5 G5:2 E5'],
    ['G/D', 'D5:3 B4 G4 -'],
    ['Am9', 'C5 B4 A4 E5:2 C5'],
    ['Em/G', 'B4:2 G4 E4:2 -'],
    ['A7', 'A4 B4 C#5 E5:2 G5'],
    ['D7', 'F#5 E5 D5 -:3', '-:3 F#4 A4 C5'],

    ['Gmaj9', 'B4:2 A4 D5:2 G5'],
    ['D/F#', 'F#5 E5 D5 A4:2 -'],
    ['Em7', 'B4 G4 B4 E5:2 D5'],
    ['Gadd9/B', 'A4:3 - B4 A4'],
    ['Cmaj9', 'G4 E4:2 A4:2 B4'],
    ['Am7', 'C5:2 E5 D5 C5 A4'],
    ['D7', 'F#4 A4:2 G4 F#4 D4'],
    ['G6', 'G4:4 -:2', '-:3 D5 B4 G4'],
  ]),

  spring: score('落樱汤烟', 68, '4/4', [
    ['Dsus2', '-:2 A4 B4 E5:3 D5'],
    ['G6/D', 'B4:4 A4:2 -:2', '-:5 E5 G5 D5'],
    ['Em7', 'G4:3 A4 B4:3 D5'],
    ['Asus4', 'A4:5 -:3', '-:4 E4 A4 B4 E5'],
    ['D5/B', '- D5 E5:2 A5:2 G5 E5'],
    ['Gadd9', 'D5:3 B4 A4:2 G4 -'],
    ['Em/A', 'E4:2 G4 A4 B4:3 G4'],
    ['Dsus2', 'A4:4 -:4', '-:3 E5 D5 A4 E4:2'],

    ['Em7/B', 'B4 D5 G5:4 E5 D5'],
    ['G6', 'E5:3 - G5:2 A5:2'],
    ['D6sus2', 'B5:3 A5 E5:2 D5 E5'],
    ['G/A', 'G5:4 -:4', '-:3 D5 B4 G4 A4 B4'],
    ['Em7', '- B4 D5 E5 B5:2 A5 G5'],
    ['D5/B', 'A5:3 E5 D5:2 B4 -'],
    ['Gadd9', 'G4 A4 B4 D5 E5:3 D5'],
    ['A7sus4', 'A4:5 -:3', '-:5 G5 E5 A4'],

    ['Dsus2', '-:2 A4 B4 E5:2 D5 A4'],
    ['G6/D', 'B4:3 D5 G5:2 -:2'],
    ['Em7/B', 'E5:2 D5 B4 G4:3 A4'],
    ['Asus4', 'E4:4 - A4 D5 E5'],
    ['G6', 'G5:3 E5 D5:2 B4 G4'],
    ['Dsus4', 'A4:2 G4 E4 D4:3 -'],
    ['Em/A', '- E4 G4 A4 B4:2 A4 E4'],
    ['D6sus2', 'D4:5 -:3', '-:2 A4 D5 E5 A5:2 -'],
  ]),

  autumn: score('岚山晚钟', 64, '4/4', [
    ['Am9', 'E5:3 B4 C5:2 A4 -', '-:4 E4:2 C4 B3'],
    ['Fmaj7', 'G4 A4:3 -:2 C5 E5', 'A3:3 C4 E4:2 -:2'],
    ['G6', 'D5:2 B4 G4 E4:3 G4'],
    ['Cmaj7', 'B4:4 -:4', '-:2 E4 G4:2 E4 D4 B3'],
    ['Dm9', '- F4 A4 C5 E5:3 C5'],
    ['E7sus4', 'D5:3 A4 B4:2 -:2', '-:4 D4 E4 B3:2'],
    ['E7', 'B4 G#4:2 E4 D5:2 C5 B4'],
    ['Am7', 'A4:5 -:3', '-:4 E5:2 C5 B4'],

    ['Fmaj9', 'A4:2 C5 G5 E5:3 C5'],
    ['G6', 'B4:2 D5 E5 B5:2 A5 G5'],
    ['Em7', 'D5:3 E5 G5:2 -:2', '-:5 B3 D4 G4'],
    ['Am9', 'E5:4 C5 B4 A4 -'],
    ['Dm9', 'F4:2 E4 F4 A4:2 C5 E5'],
    ['Am/C', 'C5:3 A4 E4:2 -:2', '-:4 B4:2 C5 E5'],
    ['B7', 'D#5:2 B4 A4 F#4:3 B4'],
    ['E7', 'G#4:4 -:4', '-:3 E5 B4 G#4 E4 D4'],

    ['Am9', 'E5:3 B4 C5:2 E5 A5'],
    ['Fmaj7', 'G5 E5:3 C5:2 -:2', '-:4 A3 C4 E4 G4'],
    ['G6', 'D5:2 B4 G4 E4 G4 B4 D5'],
    ['Cmaj7', 'B4:4 - G4 E4 D4'],
    ['Dm7', 'F4:3 A4 C5:2 A4 F4'],
    ['E7sus4', 'E4:2 A4 B4 D5:2 C5 A4'],
    ['E7', 'G#4:3 E4 B4:2 - E4'],
    ['Am9', 'A4:5 -:3', '-:2 E4 C4 B3:2 A3:2'],
  ]),

  summit: score('云海之上的风铃', 58, '4/4', [
    ['Dmaj9', 'A5:2 -:2 E6:3 -'],
    ['A/C#', '-:3 C#6:2 B5 -:2'],
    ['Bm9', 'F#5:4 -:4', '-:5 D6:2 A5'],
    ['Gmaj9', '-:6 B4 D5'],
    ['D/A', 'A5:3 -:2 F#5:2 E5'],
    ['Em9', 'B5:3 -:5'],
    ['G/A', '-:2 G5:2 D5:3 -'],
    ['Asus4', '-:8', '-:2 E6:2 - A5:2 -'],

    ['Gmaj7/B', 'D6:3 B5 -:2 F#5:2'],
    ['F#m7', '- A5 C#6:3 -:3'],
    ['Em9', 'B5:2 - E6 G6:3 -'],
    ['Aadd9', '-:3 E6:2 C#6:2 -'],
    ['Bm9', 'F#6:4 -:4', '-:3 A5:2 D5:2 -'],
    ['Gmaj9', 'E6:2 D6 B5 -:2 G5:2'],
    ['Em7', '-:2 E5 B5 D6:3 -'],
    ['A7sus4', 'A5:3 -:5', '-:4 G5:2 E5:2'],

    ['Dmaj9', 'A5:2 -:2 E6:2 F#6 -'],
    ['A/C#', '-:2 E6 C#6 B5:3 -'],
    ['Bm7', 'F#5:3 -:5', '-:4 A5:2 D6:2'],
    ['G6', '-:5 E5 G5 B5'],
    ['D/A', 'A5:3 F#5 -:2 D5:2'],
    ['G/A', '-:2 B4 D5 G5:2 -:2'],
    ['Aadd9', 'E5:2 - B4 C#5:2 -:2'],
    ['Dadd9', 'D5:4 -:4', '-:3 A5:2 E6 -:2'],
  ]),

  minigame: score('夏滨追风曲', 132, '4/4', [
    ['F69', 'A4 C5 - D5:2 C5 A4 F4', '-:2 F5:2 - A5 G5 -'],
    ['C7/E', 'G4:1.5 E4:0.5 G4 C5:2 Bb4 G4 -', 'E5:2 -:2 E5 G5:2 -'],
    ['Dm7', 'A4 D5 - E5:2 F5 E5 C5', '- A5 F5 -:2 A5:2 -'],
    ['F/A', 'A4:2 - F4 A4 C5:2 -', 'C5 - F5:2 E5 - A5 G5'],
    ['Bbmaj7', 'D5:1.5 C5:0.5 D5 F5:2 A5 G5 F5', '-:2 A4 Bb4 - D5:2 -'],
    ['Gm7', 'Bb4 D5 - G5:2 F5 D5 Bb4', 'D5:2 -:2 Bb5 - G5 -'],
    ['Bb/C', 'C5:2 D5 F5 - D5:2 C5', '- Bb4 -:2 F5:2 - D5'],
    ['C13', 'A4 G4:2 -:2 E4 G4 Bb4', 'E5 G5 - C6:2 Bb5 G5 -'],

    ['Dm9', 'A4:2 - D5 F5:1.5 E5:0.5 D5 A4', '- E5 F5 A5 -:2 C6:2'],
    ['A7b9', 'C#5 E5 - A5:2 G5 E5 C#5', 'Bb4:2 - E5 -:2 G5 -'],
    ['Bb6', 'D5:2 F5 G5 Bb5:2 A5 G5', '- D5 -:2 F5 D5 Bb4 -'],
    ['F/C', 'A5:1.5 G5:0.5 F5 C5:2 A4 C5 -', 'F5 - A4:2 - F5 A5 C6'],
    ['Gm7', 'D5 G5 - Bb5:2 A5 G5 D5', '-:2 Bb4:2 D5 - F5 -'],
    ['G7', 'B4 D5 G5:2 - F5 D5 B4', 'F5 -:2 B5 D6:2 - G5'],
    ['C7', 'C5:1.5 E5:0.5 G5 Bb5:2 A5 G5 E5', '-:2 E5 - G5 - C6 -'],
    ['Bb/C', 'F5 D5:2 -:2 Bb4 C5 D5', 'Bb5:2 - F5 D5 C5:2 -'],

    ['F69', 'A4 C5 - D5:2 F5 C5 A4', '-:2 F5:2 - A5 C6 -'],
    ['C7/E', 'G4 E4 G4 C5:2 E5 G5 -', 'C5:2 - G5 -:2 Bb5 G5'],
    ['Dm7', 'A5:1.5 G5:0.5 F5 D5:2 C5 A4 -', '- F5:2 - A4 D5 F5 -'],
    ['F/A', 'C5 A4 - F4 A4:2 C5 F5', 'E5 - F5:2 - C6:2 -'],
    ['Bbmaj7', 'D5 F5 - G5:2 A5 F5 D5', '- A4 Bb4 - D5:2 - F5'],
    ['Gm7', 'Bb4 D5:2 G5 F5 D5 Bb4 -', 'G5 - Bb5:2 - A5 G5 -'],
    ['C13', 'G4:1.5 A4:0.5 Bb4 C5:2 G5 E5 C5', '- E5 G5 - A5:2 - G5'],
    ['F69', 'F5:3 -:3 C5 A4', 'A5:2 - G5 F5 C5 -:2'],
  ]),
}

// A small music box in compound time. The replies enter in the gaps between
// strikes while the strings carry the third and seventh across the bar.
export const winterScore = score('雪灯归巷', 72, '6/8', [
  ['Gmaj9', '- D5 B5:2 A5 -'],
  ['Bm7', 'F#5:3 - D5 B4'],
  ['Em9', '- G5 F#5 E5:2 -'],
  ['Cmaj9', 'D5:3 -:3', '-:3 E4 G4 B4'],
  ['G/B', 'B4 D5 G5:2 B5 A5'],
  ['Am7', 'E5:2 C5 A4:2 -'],
  ['D7sus4', '- G5:2 A5:2 E5'],
  ['D7', 'F#5:3 -:3', '-:3 A4 C5 D5'],

  ['Em7', 'B5:2 D6 G5:2 -'],
  ['B7', 'F#5 D#5:2 - B4 D#5'],
  ['Cmaj7', 'E5:2 G5 B5:2 D6'],
  ['G/D', 'B5:3 -:3', '-:3 G4 A4 B4'],
  ['Am9', '- E5 C5 B4:2 A4'],
  ['Em/G', 'G4 B4 E5:2 D5 -'],
  ['A7', 'C#5:2 E5 G5:2 B5'],
  ['D7', 'A5:3 -:3', '-:3 D5 C5 A4'],

  ['Gmaj9', '- D5 B5:2 D6 A5'],
  ['Bm7', 'F#5:3 - B4 D5'],
  ['Em9', 'G5 F#5 E5:2 - B4'],
  ['Cmaj9', 'D5:2 E5 -:3', '-:3 B4 G4 E4'],
  ['G/B', 'D5 B4 G4:2 D5 -'],
  ['Am7', 'C5:2 E5 G5:2 E5'],
  ['D7', 'F#5 A5:2 - C5 A4'],
  ['G6', 'G4:4 -:2', '-:4 B4 D5'],
])
const scores: Record<Arrangement, IslandScore> = { ...islandScores, winter: winterScore }

// Reuse the samples after stopAll, never a convolver with an old tail in it.
const rooms = new WeakMap<AudioContext, AudioBuffer>()
function noiseGenerator(seed: number) {
  return () => {
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0
    return seed / 2147483648 - 1
  }
}

export function createIslandReverb(ctx: AudioContext): ConvolverNode {
  const convolver = ctx.createConvolver()
  let ir = rooms.get(ctx)
  if (!ir) {
    const rate = ctx.sampleRate, delay = Math.round(.018 * rate)
    ir = ctx.createBuffer(2, Math.round(1.88 * rate), rate)
    for (let ear = 0; ear < 2; ear++) {
      const samples = ir.getChannelData(ear)
      const random = noiseGenerator(371 + ear * 1031)
      // A diffuse late field loses treble faster than bass. Low-pass the
      // impulse itself so no extra filter needs to outlive the convolver.
      let low = 0
      for (let i = delay; i < samples.length; i++) {
        const t = (i - delay) / rate
        const cutoff = 1250 + 5100 * Math.exp(-2.6 * t)
        low += (random() - low) * (1 - Math.exp(-2 * Math.PI * cutoff / rate))
        samples[i] = low * Math.min(1, t * 85) * Math.exp(-3.85 * t)
      }
      // Stagger the first reflections by a few milliseconds between ears.
      for (const [ms, level] of [[4 + ear, 2.8], [17 - ear * 2, -1.9], [31 + ear * 3, 1.2]]) {
        const i = delay + Math.round(ms * rate / 1000)
        samples[i] += level * .5
        samples[i + 1] += level
        samples[i + 2] += level * .5
      }
    }
    rooms.set(ctx, ir)
  }
  convolver.normalize = true
  convolver.buffer = ir
  return convolver
}

function makeMixer(ctx: AudioContext, output: GainNode) {
  const lead = ctx.createGain(), backing = ctx.createGain(), flight = ctx.createGain()
  const dry = ctx.createGain(), room = createIslandReverb(ctx), wet = ctx.createGain()
  const warmth = ctx.createBiquadFilter(), master = ctx.createGain()
  dry.gain.value = .86
  wet.gain.value = .46
  flight.gain.value = 0
  warmth.type = 'lowpass'
  warmth.frequency.value = Math.min(6500, ctx.sampleRate * .44)
  warmth.Q.value = -.8
  for (const part of [lead, backing, flight]) {
    part.connect(dry)
    part.connect(room)
  }
  dry.connect(warmth)
  room.connect(wet).connect(warmth)
  warmth.connect(master).connect(output)
  const noise = ctx.createBuffer(1, Math.ceil(ctx.sampleRate * .83), ctx.sampleRate)
  const samples = noise.getChannelData(0), random = noiseGenerator(413)
  for (let i = 0; i < samples.length; i++) samples[i] = random()
  return {
    lead, backing, flight, wet, master, noise,
    disconnect() {
      for (const node of [lead, backing, flight, dry, room, wet, warmth, master]) node.disconnect()
    },
  }
}

type Instrument = 'feltPiano' | 'acousticGuitar' | 'sakuraKoto' | 'shakuhachi' | 'celestaBell'
  | 'marimba' | 'pipa' | 'bronzeBell' | 'strings' | 'choir' | 'glassBell'

/** One musical note owns all of its partials, modulation, filters and transients. */
class Voice {
  private readonly ctx: AudioContext
  private readonly noise: AudioBuffer
  readonly start: number
  private readonly hz: number
  private readonly held: number
  private readonly done: (voice: Voice) => void
  private readonly sources = new Set<AudioScheduledSourceNode>()
  private readonly nodes: AudioNode[] = []
  private readonly level: GainNode
  private input: AudioNode

  constructor(ctx: AudioContext, noise: AudioBuffer, start: number, hz: number, held: number,
    volume: number, pan: number, output: GainNode, done: (voice: Voice) => void) {
    this.ctx = ctx
    this.noise = noise
    this.start = start
    this.hz = hz
    this.held = held
    this.done = done
    this.level = this.own(ctx.createGain())
    this.level.gain.value = volume
    const stereo = this.own(ctx.createStereoPanner())
    stereo.pan.value = pan
    this.level.connect(stereo).connect(output)
    this.input = this.level
  }

  private own<T extends AudioNode>(node: T): T {
    this.nodes.push(node)
    return node
  }

  private run(source: AudioScheduledSourceNode, duration: number) {
    this.sources.add(source)
    source.onended = () => {
      source.onended = null
      source.disconnect()
      this.sources.delete(source)
      if (!this.sources.size) this.dispose()
    }
    source.start(this.start)
    source.stop(this.start + duration + .008)
  }

  enter(amount: number) {
    const level = this.level.gain.value
    this.level.gain.value = level * amount
    this.level.gain.setTargetAtTime(level, this.start, .18)
  }

  fade(at: number) {
    // This gain has no note envelope on it. Tails already in the room can ring out.
    this.level.gain.setTargetAtTime(0, at, .23)
  }

  stop() {
    this.sources.forEach(source => {
      source.onended = null
      source.stop()
      source.disconnect()
    })
    this.sources.clear()
    this.dispose()
  }

  private dispose() {
    for (const node of this.nodes) node.disconnect()
    this.done(this)
  }

  private soundboard(bright: number, dark: number, seconds: number) {
    const filter = this.own(this.ctx.createBiquadFilter())
    filter.type = 'lowpass'
    filter.Q.value = -.7
    const limit = this.ctx.sampleRate * .44
    filter.frequency.setValueAtTime(Math.min(limit, bright), this.start)
    filter.frequency.exponentialRampToValueAtTime(Math.min(limit, dark), this.start + seconds)
    filter.connect(this.level)
    this.input = filter
  }

  private oscillator(hz: number, detune = 0) {
    const osc = this.ctx.createOscillator()
    osc.type = 'sine'
    osc.frequency.setValueAtTime(hz, this.start)
    osc.detune.setValueAtTime(detune, this.start)
    return osc
  }

  // Two-stage decay: the strike subsides quickly, leaving a much quieter string.
  private string(ratio: number, amplitude: number, attack: number, life: number, cents = 0) {
    if (this.hz * ratio >= this.ctx.sampleRate * .46) return
    const osc = this.oscillator(this.hz * ratio, cents)
    const envelope = this.own(this.ctx.createGain())
    const a = envelope.gain, t = this.start
    a.setValueAtTime(0, t)
    a.linearRampToValueAtTime(amplitude, t + attack)
    a.exponentialRampToValueAtTime(amplitude * .36, t + life * .24)
    a.exponentialRampToValueAtTime(amplitude * .006, t + life * .93)
    a.linearRampToValueAtTime(0, t + life)
    osc.connect(envelope).connect(this.input)
    this.run(osc, life)
    return osc
  }

  private air(center: number, level: number, duration: number, attack: number) {
    const source = this.ctx.createBufferSource()
    source.buffer = this.noise
    source.loop = true
    const band = this.own(this.ctx.createBiquadFilter())
    band.type = 'bandpass'
    band.frequency.value = Math.min(this.ctx.sampleRate * .42, center)
    band.Q.value = .85
    const envelope = this.own(this.ctx.createGain())
    const a = envelope.gain, t = this.start
    a.setValueAtTime(0, t)
    a.linearRampToValueAtTime(level, t + attack)
    a.exponentialRampToValueAtTime(level * .23, t + duration * .5)
    a.linearRampToValueAtTime(0, t + duration)
    source.connect(band).connect(envelope).connect(this.input)
    this.run(source, duration)
  }

  feltPiano() {
    const life = Math.min(4.2, .88 + this.held * 1.12)
    this.soundboard(2900 + 3 * this.hz, 490 + this.hz * 1.28, life * .64)
    this.string(1, .54, .012, life, -2.5)
    this.string(1, .45, .016, life * .94, 2.5)
    this.string(2, .21, .008, life * .61)
    this.string(3, .084, .006, life * .32, 3)
    this.air(1150, .18, .044, .003)
  }

  acousticGuitar() {
    const life = Math.min(2.6, .56 + this.held)
    this.soundboard(4100, 680 + this.hz, life * .45)
    this.string(1, .86, .006, life, 5)?.detune.linearRampToValueAtTime(0, this.start + .055)
    this.string(2, .32, .004, life * .64)
    this.string(3.005, .17, .003, life * .39)
    this.string(4.012, .067, .002, life * .22)
    this.air(2050, .11, .036, .002)
    // A short, broad body resonance excited by the pick, independent of fret.
    this.air(158, .52, .19, .007)
  }

  sakuraKoto() {
    const life = Math.min(3.3, .96 + this.held)
    for (const [ratio, level, decay] of [[1, .9, 1], [2.002, .34, .64], [3.01, .19, .4], [5.02, .08, .19]]) {
      const string = this.string(ratio, level, .004, life * decay, 10)
      if (!string) continue
      const bend = string.detune, t = this.start
      bend.linearRampToValueAtTime(0, t + .048)
      if (decay > .5) {
        bend.linearRampToValueAtTime(0, t + .19)
        bend.linearRampToValueAtTime(13, t + .29)
        bend.linearRampToValueAtTime(-3, t + .41)
        bend.linearRampToValueAtTime(0, t + .54)
      }
    }
    this.air(3200, .09, .028, .002)
  }

  marimba() {
    const life = Math.min(1.32, .64 + this.held * .55)
    // A tuned wooden bar has a much wider first mode than a plucked string.
    this.string(1, .89, .009, life)
    this.string(3.98, .19, .004, life * .21)
    this.string(9.2, .055, .003, life * .09)
    this.air(850, .16, .048, .004)
  }

  pipa() {
    this.soundboard(4600, 910 + this.hz, .23)
    const life = Math.min(1.65, .39 + this.held)
    this.string(1, .84, .004, life, 13)?.detune.linearRampToValueAtTime(0, this.start + .038)
    this.string(2.004, .36, .003, life * .49)
    this.string(3.011, .24, .002, life * .33)
    this.string(4.02, .14, .001, life * .15)
    this.air(2700, .2, .027, .002)
  }

  bronzeBell() {
    const life = Math.min(5.2, 2.6 + this.held)
    this.string(1, .61, .019, life)
    this.string(1, .17, .024, life * .86, -5)
    this.string(2.73, .14, .008, life * .4)
    this.string(5.41, .052, .004, life * .14)
  }

  glassBell() {
    const life = Math.min(5.6, 2.8 + this.held)
    this.string(1, .67, .027, life)
    this.string(1.003, .19, .039, life * .88)
    this.string(2.008, .14, .009, life * .39)
    this.string(3.012, .062, .005, life * .24)
  }

  // Slow bow changes and vowel-like formants share a single swell envelope.
  private swell(choir: boolean) {
    const t = this.start, life = this.held + .72
    const envelope = this.own(this.ctx.createGain())
    const a = envelope.gain
    a.setValueAtTime(0, t)
    a.linearRampToValueAtTime(1, t + this.held * (choir ? .48 : .25))
    a.linearRampToValueAtTime(.72, t + this.held)
    a.linearRampToValueAtTime(0, t + life)
    envelope.connect(this.input)
    this.input = envelope
    for (const [ratio, level, cents] of [[1, .48, -4], [1, .42, 4], [2, .23, 1],
      [3, choir ? .08 : .16, -2], [4, choir ? .12 : .065, 2]]) {
      const osc = this.oscillator(this.hz * ratio, cents)
      osc.detune.linearRampToValueAtTime(-cents * .58, t + this.held)
      const gain = this.own(this.ctx.createGain())
      gain.gain.value = level
      osc.connect(gain).connect(envelope)
      this.run(osc, life)
    }
    this.air(choir ? 940 : 1800, choir ? .14 : .046, life, .24)
  }

  strings() { this.swell(false) }
  choir() { this.swell(true) }

  shakuhachi() {
    const t = this.start, life = this.held + .13
    const attack = Math.min(.092, this.held * .33)
    this.air(1100 + this.hz, .14, life, attack * .55)
    this.air(2450, .15, .15, .022)
    let vibrato: GainNode | undefined
    if (this.held > .25) {
      const lfo = this.oscillator(5.06)
      vibrato = this.own(this.ctx.createGain())
      vibrato.gain.value = 0
      vibrato.gain.setValueAtTime(0, t + .2)
      vibrato.gain.linearRampToValueAtTime(11, t + Math.min(.62, this.held))
      lfo.connect(vibrato)
      this.run(lfo, life)
    }
    for (const [ratio, level] of [[1, .76], [2, .116], [3, .042]]) {
      if (this.hz * ratio >= this.ctx.sampleRate * .46) continue
      const osc = this.oscillator(this.hz * ratio, -16)
      osc.detune.linearRampToValueAtTime(0, t + attack)
      vibrato?.connect(osc.detune)
      const volume = this.own(this.ctx.createGain())
      const a = volume.gain
      a.setValueAtTime(0, t)
      a.linearRampToValueAtTime(level, t + attack)
      a.linearRampToValueAtTime(level * .85, t + this.held * .65)
      a.linearRampToValueAtTime(level * .64, t + this.held)
      a.linearRampToValueAtTime(0, t + life)
      osc.connect(volume).connect(this.input)
      this.run(osc, life)
    }
  }

  celestaBell() {
    const life = this.held < .2 ? .56 : Math.min(3.8, 1.14 + this.held)
    this.string(1, .84, .009, life)
    this.string(2.018, .19, .006, life * .48)
    this.string(2.73, .18, .003, life * .23)
    this.string(5.41, .067, .002, life * .115)
  }
}

// Each stroke is [eighth, ...voicing indices]. Multiple strings roll together.
type Pattern = readonly [number, number, ...number[]][]
const picking: Record<Arrangement, [Pattern, Pattern]> = {
  winter: [[[0, 0], [3, 2]], [[0, 0], [3, 1]]],
  east: [
    [[0, 0], [1, 2], [2.5, 3], [3, 1, 4], [5, 2]],
    [[0, 0, 1], [1.5, 3], [3, 2], [4, 1], [5, 4]],
  ],
  harbor: [
    [[0, 0], [1, 1], [2, 2, 3], [3, 1], [4, 0], [5, 2], [6, 4, 1], [7, 2]],
    [[0, 0, 1], [1, 2], [2.5, 4], [3, 2], [4, 1], [5, 2, 3], [7, 1]],
  ],
  terrace: [
    [[0, 0], [1, 1], [2, 3], [3, 1, 2], [5, 2]],
    [[0, 0, 1], [2, 2], [3, 3], [4, 2], [5, 1]],
  ],
  spring: [
    [[0, 0], [1, 1], [1.5, 2], [2, 3], [4, 1], [5.5, 4], [6, 2]],
    [[0, 0, 2], [2, 1], [3, 2], [4, 4], [6, 3], [6.5, 2], [7, 1]],
  ],
  autumn: [
    [[0, 1], [2, 2], [4, 3], [6, 1]],
    [[0, 1], [3, 4], [4, 2], [5, 1]],
  ],
  summit: [[[0, 1], [4, 4]], [[2, 2]]],
  minigame: [
    [[0, 0], [1.5, 2, 3], [3, 1, 2], [4, 0], [5, 2, 3], [6.5, 1, 2]],
    [[0, 0, 1], [1, 2], [2.5, 3, 2], [4, 1], [5.5, 2, 3], [7, 1]],
  ],
}

const accompaniment: Record<Arrangement, Instrument> = {
  harbor: 'acousticGuitar', east: 'acousticGuitar', terrace: 'acousticGuitar', spring: 'sakuraKoto',
  autumn: 'pipa', winter: 'strings', summit: 'choir', minigame: 'acousticGuitar',
}

function soloist(theme: Arrangement, bar: number): Instrument {
  switch (theme) {
    case 'spring': return 'shakuhachi'
    case 'winter': return 'celestaBell'
    case 'summit': return 'glassBell'
    case 'autumn': return bar % 4 === 0 ? 'bronzeBell' : 'pipa'
    case 'east': case 'terrace': return 'marimba'
    case 'harbor': return bar % 4 === 0 ? 'feltPiano' : 'marimba'
    case 'minigame': return 'feltPiano'
  }
}

const phraseShape = [.9, .86, .98, .83, .95, .87, 1, .76]
const windFigure = [1, 2, 3, 4, 3, 2, 4, 2]

/**
 * Feed setContextState a snapshot and tick with AudioContext.currentTime each
 * frame. Skip ticks and call stopAll() for exclusive cutscenes or teardown.
 * The next unpaused tick can start a fresh performance on the same output.
 */
export class GhibliComposer {
  private readonly ctx: AudioContext
  private readonly output: GainNode
  private readonly voices = new Set<Voice>()
  private mix?: ReturnType<typeof makeMixer>
  private selected: Arrangement = 'harbor'
  private playing?: Arrangement
  private nextAt?: number
  private pausedAt = 0
  private readonly upcoming: { at: number, step: number, tempo: number, playing?: Arrangement,
    enteredAt: number, chord?: readonly number[] }[] = []
  private enteredAt = -Infinity
  private step = 0
  private tempo = 1
  private resting = false
  private paused = false
  private lift = 0
  private takeoff = false
  private launchAt = -Infinity
  private lastChord?: readonly number[]
  // arrange() runs ahead of the DAC. Keep bar onsets on the audio clock,
  // including the outgoing harmony during a quantized theme handoff.
  private readonly harmony: { at: number; measure: ScoreBar }[] = []

  getHarmonyAt(audioTime = this.ctx.currentTime): { rootMidi: number; scaleOffsets: readonly number[] } {
    let measure = this.harmony[0]?.measure ?? scores[this.playing ?? this.selected].bars[0]
    for (let i = this.harmony.length - 1; i >= 0; i--) {
      if (this.harmony[i].at <= audioTime) { measure = this.harmony[i].measure; break }
    }
    // The bass is not necessarily the chord root (e.g. D/F#).
    const root = pitch(/^[A-G][#b]?/.exec(measure.chord)![0] + '2')
    const rootMidi = measure.voicing.find(note => (note - root) % 12 === 0) ?? root
    const tones = measure.voicing.map(note => (note - rootMidi + 120) % 12)
    return { rootMidi, scaleOffsets: [...new Set([0, ...tones])].sort((a, b) => a - b) }
  }

  constructor(ctx: AudioContext, output: GainNode) {
    this.ctx = ctx
    this.output = output
  }

  /** Logical destination. The audible handoff occurs on the next musical beat. */
  getActiveTheme() { return family(this.selected) }
  get activeSeason() { return seasonForArrangement(this.selected) }
  get arrangedTheme() { return this.playing ? family(this.playing) : null }
  // Follow the scheduled arrangement across beat-aligned handoffs, before family() merges snow and sky.
  get seasonScore() {
    if (!this.playing || this.playing === 'minigame') return null
    const season = seasonForArrangement(this.playing)
    return season === 'summer' ? 'harbor' : season
  }
  get scheduled() { return this.voices.size }

  setContextState(state: MusicContextState) {
    this.selected = arrangementFor(state)
    const resting = !!state.resting, paused = !!state.paused
    const gliding = state.gliding ?? state.mode === 'glide'
    const speed = state.glideSpeed ?? state.speed ?? 0
    const dive = Number.isFinite(speed) ? Math.min(1, Math.max(0, (speed - 8) / 16)) : 0
    // Quantize control updates, not note pitches. Avoid scheduling ramps every frame.
    const lift = gliding && !resting && !paused ? .35 + .65 * Math.round(dive * 32) / 32 : 0
    if (resting === this.resting && paused === this.paused && lift === this.lift) return
    if (paused && !this.paused) {
      const now = this.pausedAt = this.ctx.currentTime
      const cursor = this.upcoming.find(event => event.at > now)
      if (cursor) {
        this.nextAt = cursor.at
        this.step = cursor.step
        this.tempo = cursor.tempo
        this.playing = cursor.playing
        this.enteredAt = cursor.enteredAt
        this.lastChord = cursor.chord
      }
      while (this.harmony.length && this.harmony[this.harmony.length - 1].at > now) this.harmony.pop()
      this.upcoming.length = 0
      this.voices.forEach(voice => voice.start > now ? voice.stop() : voice.fade(now))
    } else if (this.paused && !paused && this.nextAt !== undefined) {
      const duration = this.ctx.currentTime - this.pausedAt
      this.nextAt += duration
      this.enteredAt += duration
    }
    if (!lift || !this.lift) this.takeoff = !!lift
    this.resting = resting
    this.paused = paused
    this.lift = lift
    this.balance()
  }

  private balance() {
    if (!this.mix) return
    const now = this.ctx.currentTime
    const { master, lead, backing, flight, wet } = this.mix
    master.gain.setTargetAtTime(this.paused ? 0 : .94, now, .075)
    lead.gain.setTargetAtTime(this.resting ? .83 : 1, now, .21)
    backing.gain.setTargetAtTime(this.resting ? .32 : .88, now, .28)
    flight.gain.setTargetAtTime(this.lift, now, this.lift ? .12 : .28)
    wet.gain.setTargetAtTime(.46 + .39 * this.lift, now, .29)
  }

  tick(nowSeconds = this.ctx.currentTime) {
    if (this.paused || this.ctx.state !== 'running' || !Number.isFinite(nowSeconds)) return
    if (!this.mix) {
      this.mix = makeMixer(this.ctx, this.output)
      this.balance()
    }
    const now = Math.max(this.ctx.currentTime, nowSeconds)
    while (this.upcoming.length && this.upcoming[0].at <= now) this.upcoming.shift()
    // Opening the cape is a gesture, not a metrical event. Answer immediately
    // even between slow summit pulses, then rejoin the existing subdivision.
    if (this.takeoff) {
      const chord = this.lastChord ?? scores[this.selected].bars[0].voicing
      this.play('celestaBell', chord[1] + 24, now + .016, .64, .043, .08, this.mix.flight)
      this.launchAt = now
      this.takeoff = false
    }
    // Recover from a background tab or a slow frame without replaying missed notes.
    if (this.nextAt === undefined || this.nextAt < now - .08) this.nextAt = now + .012
    while (this.nextAt < now + .15) {
      const at = Math.max(now + .004, this.nextAt)
      this.upcoming.push({ at, step: this.step, tempo: this.tempo, playing: this.playing,
        enteredAt: this.enteredAt, chord: this.lastChord })
      const beat = this.playing && scores[this.playing].meter === '6/8' ? 6 : 4
      if (this.playing !== this.selected && this.step % beat === 0) {
        this.voices.forEach(voice => voice.fade(at))
        this.enteredAt = this.playing ? at : -Infinity
        this.playing = this.selected
        this.step = 0
      }
      const theme = this.playing ?? this.selected, score = scores[theme]
      const stepsPerBar = score.meter === '6/8' ? 12 : 16
      const bar = Math.floor(this.step / stepsPerBar)
      const eighth = (this.step % stepsPerBar) / 2
      this.tempo += ((this.resting ? .78 : 1) - this.tempo) * .2
      const unit = 30 / (score.bpm * this.tempo)
      this.arrange(theme, bar, eighth, at, unit)
      this.step = (this.step + 1) % (score.bars.length * stepsPerBar)
      this.nextAt += unit / 2
    }
  }

  private arrange(theme: Arrangement, bar: number, eighth: number, at: number, unit: number) {
    const mix = this.mix!, measure = scores[theme].bars[bar]
    const chord = measure.voicing
    if (eighth === 0) {
      this.harmony.push({ at, measure })
      if (this.harmony.length > 32) this.harmony.shift()
    }
    this.lastChord = chord
    const dynamic = phraseShape[bar % 8] * (bar >= 8 && bar < 16 ? 1.08 : 1)
    const lead = soloist(theme, bar)
    const solo = this.resting && lead !== 'shakuhachi' ? 'feltPiano' : lead
    for (const note of measure.melody) {
      if (note.at !== eighth || note.midi === null) continue
      const accent = eighth === 0 || note.length >= 2 ? 1 : .87
      this.play(solo, note.midi, at, note.length * unit * (theme === 'minigame' ? .66 : .92),
        .091 * dynamic * accent, .09, mix.lead)
    }
    if (eighth === 0 && (theme === 'autumn' || theme === 'winter' || theme === 'summit')) {
      const sky = theme === 'summit'
      const steps = theme === 'winter' ? 6 : 8
      this.play(sky ? 'choir' : 'strings', theme === 'winter' ? chord[1] : chord[0],
        at, unit * steps, .042 * dynamic, .24, mix.backing)
      if (theme === 'winter' || sky)
        this.play(sky ? 'choir' : 'strings', chord[3], at, unit * steps, .024 * dynamic, -.42, mix.backing)
    }
    if (!this.resting) {
      // Re-articulate one upper string with alternating fingers before the cadence.
      if (theme === 'autumn' && bar % 2 === 0 && eighth >= 4 && eighth < 5.5) {
        for (let finger = 0; finger < 2; finger++) {
          if (eighth === 4 && !finger) continue
          this.play('pipa', chord[3], at + finger * unit / 4, .12,
            (finger ? .018 : .025) * dynamic, -.14, mix.backing)
        }
      }
      if (theme === 'harbor' && bar % 4 === 0 && (eighth === 1.5 || eighth === 4.5 || eighth === 6.5))
        this.play('marimba', chord[eighth === 4.5 ? 2 : 1] + 12, at, unit, .043 * dynamic, .33, mix.backing)
      const answer = theme === 'spring' ? 'sakuraKoto' : theme === 'autumn' ? 'pipa'
        : theme === 'summit' ? 'glassBell' : lead === 'marimba' ? 'acousticGuitar' : 'celestaBell'
      for (const note of measure.answer) {
        if (note.at !== eighth || note.midi === null) continue
        this.play(answer, note.midi, at + .011, note.length * unit * .8, .052 * dynamic, .32, mix.backing)
      }
    }

    const pattern = picking[theme][bar % 2]
    for (const stroke of pattern) {
      if (stroke[0] !== eighth || (this.resting && eighth !== 0 && eighth !== 3 && eighth !== 4)) continue
      // At phrase ends, leave the last beat open for the soloist's pickup.
      if (bar % 8 === 7 && eighth >= (scores[theme].meter === '6/8' ? 4 : 6)) continue
      const spacing = .015 + ((bar * 7 + eighth * 2) % 11) * .001
      for (let i = 1; i < stroke.length; i++) {
        if (this.resting && i > 1) break
        const index = Math.min(chord.length - 1, stroke[i])
        const volume = (index === 0 ? .057 : .037) * dynamic / Math.sqrt(stroke.length - 1)
        const held = theme === 'minigame' ? .15 : unit * (theme === 'summit' ? 5 : index === 0 ? 3.4 : 1.74)
        this.play(accompaniment[theme], chord[index], at + (i - 1) * spacing, held,
          volume, -.27 + .043 * index, mix.backing)
      }
    }

    if (this.lift && at - this.launchAt >= .1) {
      const pulse = Math.floor(eighth)
      const subdivision = this.lift > .72 && pulse % 2 === 1
      if (Number.isInteger(eighth) || subdivision) {
        const turn = (pulse + (bar % 2) * 3 + (Number.isInteger(eighth) ? 0 : 2)) % windFigure.length
        const index = Math.min(chord.length - 1, windFigure[turn])
        const bell = turn % 4 === 0
        this.play(bell ? 'celestaBell' : 'sakuraKoto', chord[index] + 24, at + .009,
          unit * 1.28, bell ? .043 : .029, Math.sin(turn * 1.7) * .63, mix.flight)
      }
    }
  }

  private play(instrument: Instrument, midi: number, at: number, held: number,
    volume: number, pan: number, bus: GainNode) {
    const voice = new Voice(this.ctx, this.mix!.noise, at, midiToHz(midi), held,
      volume, pan, bus, finished => this.voices.delete(finished))
    this.voices.add(voice)
    const elapsed = at - this.enteredAt
    if (elapsed < .64) voice.enter(.36 + elapsed)
    voice[instrument]()
  }

  stopAll() {
    this.voices.forEach(voice => voice.stop())
    this.mix?.disconnect()
    this.mix = undefined
    this.playing = undefined
    this.enteredAt = this.launchAt = -Infinity
    this.lastChord = undefined
    this.harmony.length = 0
    this.nextAt = undefined
    this.upcoming.length = 0
    this.step = 0
    this.tempo = 1
    this.takeoff = !!this.lift
  }
}
