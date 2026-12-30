import { neighborsBook } from '../game/dialogue'
import type { Expedition } from '../game/expedition'
import { SOUND_POSTCARDS, type MotionCueEvent, type SoundPostcardSpec } from '../game/v25Contracts'
import { SUMMIT_VOICE_PHASES } from '../game/v26Contracts'
import { CLOUD_LINE_V3, SKY_ISLANDS_V3, SLOPE_SURF_CONFIG } from '../game/v30Contracts'
import type { PlayerPhysics } from '../player/playerPhysics'
import { seaBreeze } from '../world/breeze'
import { buildings, bridges, docks, lookout, onPier } from '../world/islandLayout'
import type { Position } from '../world/islandTerrain'
import { clamp, distance, road, smooth, walkingSurface } from '../world/islandTerrain'
import {
  activeChimeOutput, arrangementFor, bindResonanceOutput, GhibliComposer, midiToHz, postcardPhrase, ringCorridorChime,
  ringResonanceChord, type MusicContextState,
} from './ghibliComposer'

export function attenuation(listener: Position, source: Position, range: number) {
  return 1 - smooth(1, range, Math.hypot(listener.x - source.x, listener.y - source.y, listener.z - source.z))
}

/** Clockwise yaw from north (-Z). Project the source onto camera right,
 * retaining a little signal in the far ear even at a full side bearing. */
export function playSecretSonarEcho(dx: number, dz: number, cameraYaw: number, midiNote: number,
  output = activeChimeOutput()) {
  const bus = output?.sfxBus
  const range = Math.hypot(dx, dz)
  if (!output || !bus || !Number.isFinite(range + cameraYaw + midiNote) || range > 95 ||
      midiNote < 0 || midiNote > 127) return
  const audio = bus.context
  const start = audio.currentTime + .38
  const right = dx * Math.cos(cameraYaw) + dz * Math.sin(cameraYaw)
  const pan = .85 * clamp(right / (range || 1), -1, 1)
  const panner = audio.createStereoPanner?.()
  if (panner) {
    panner.pan.setValueAtTime(pan, start)
    panner.connect(bus)
  }
  const hz = midiToHz(midiNote)
  const power = .092 / (1 + (range / 54) ** 2)
  // The fundamental outlives every partial and owns the shared spatial node.
  for (const [ratio, gain, delay, life] of [[1, 1, 0, 2.45], [2.008, .26, 0, .89],
    [3.012, .11, .008, .46], [.997, .23, .063, 1.92]]) {
    const source = audio.createOscillator(), envelope = audio.createGain()
    const at = start + delay
    source.frequency.setValueAtTime(hz * ratio, at)
    envelope.gain.setValueAtTime(0, at)
    envelope.gain.linearRampToValueAtTime(power * gain, at + .014)
    envelope.gain.exponentialRampToValueAtTime(.00005, at + life)
    source.connect(envelope).connect(panner ?? bus)
    output.trackEffect(source, at, envelope, ratio === 1 ? panner : undefined)
    source.start(at)
    source.stop(at + life + .01)
  }
}

type MixSettings = Pick<Expedition, 'muted' | 'volume'> & {
  recordedVoices?: ReadonlySet<string>
  hooks?: Expedition['hooks']
  musicVolume?: number
  ambientVolume?: number
  sfxVolume?: number
}
type Zone = 'harbor' | 'garden' | 'summit'
export type MusicScene = Pick<MusicContextState, 'island' | 'area' | 'season' | 'minigame' | 'resting'> & {
  movementFrozen?: boolean
  speaking?: boolean
  menu?: boolean
  throttle?: number
  footTiming?: 'auto' | 'frames'
  oarTiming?: 'auto' | 'frames'
}
type AcousticWorld = {
  buildings: Pick<typeof buildings, 'post' | 'mill' | 'court' | 'shrine'>
  bridges: typeof bridges
  docks: typeof docks
  lookout: typeof lookout
  road: typeof road
  walkingSurface: typeof walkingSurface
  waterfallTiers?: { pool: Position }[]
}
type Cue = 'flute' | 'spin' | 'rally' | 'ring' | 'fruit' | 'paper' | 'stamp'
const musicLevel = .72
const amplitude = (db: number) => 10 ** (db / 20)
export const TARGET_LUFS = -18
type Stop = (at?: number) => void
type Stream = 'waves' | 'surf' | 'wind' | 'falls' | 'wake' | 'sail' | 'wings'
const footsteps = {
  wood: [420, .106], stone: [1380, .071], grass: [2280, .142],
  sand: [1020, .175], water: [680, .207], rock: [840, .094], snow: [960, .218],
} as const
export type FootSurface = keyof typeof footsteps
const scale = [0, 2, 4, 7, 9]
const pitch = (degree: number) => 146.83 * 2 ** (Math.floor(degree / 5) + scale[(degree % 5 + 5) % 5] / 12)
const chords = [[0, 3, 7, 9], [-1, 2, 5, 8], [-3, 0, 4, 6], [-2, 1, 5, 7]]
const tune = [7, 9, 10, 12, 11, 9, 8, 5, 6, 8, 9, 12, 14, 13, 10, 9, 7, 6, 5]

// A side chain on the stereo programme, before the user's volume control.
// Approximate K weighting, 400 ms blocks and a sliding gated average. Correct
// the score slowly, never amplify a quiet paddle or chase dialogue ducking.
function loudnessControl(audio: AudioContext, programme: AudioNode, trim: GainNode) {
  if (!audio.createAnalyser || !audio.createChannelSplitter) return
  const shelf = audio.createBiquadFilter(), highpass = audio.createBiquadFilter()
  shelf.type = 'highshelf'
  shelf.frequency.value = 1682
  shelf.gain.value = 4
  highpass.type = 'highpass'
  highpass.frequency.value = 38
  highpass.Q.value = -6
  const split = audio.createChannelSplitter(2)
  programme.connect(shelf).connect(highpass).connect(split)
  const meters = [0, 1].map(channel => {
    const meter = audio.createAnalyser()
    meter.fftSize = Math.min(32768, 2 ** Math.ceil(Math.log2(.4 * audio.sampleRate)))
    split.connect(meter, channel)
    return meter
  })
  const samples = new Float32Array(meters[0].fftSize)
  const n = Math.min(samples.length, Math.round(.4 * audio.sampleRate))
  const history: number[] = []
  let next = 0, adjustAt = 0, trimDb = 0
  return (now: number, hold: boolean) => {
    if (hold) {
      history.length = 0
      next = now + .5
      return
    }
    if (now < next) return
    next = now + .1
    let sum = 0
    for (const meter of meters) {
      meter.getFloatTimeDomainData(samples)
      for (let i = samples.length - n; i < samples.length; i++) sum += samples[i] ** 2
    }
    const energy = sum / n
    if (energy < 10 ** ((-70 + .691) / 10)) return
    history.push(energy)
    if (history.length > 100) history.shift()
    if (history.length < 25 || now < adjustAt) return
    adjustAt = now + 1
    const gate = history.reduce((a, b) => a + b, 0) / history.length / 10
    const audible = history.filter(e => e >= gate)
    const lufs = -.691 + 10 * Math.log10(audible.reduce((a, b) => a + b, 0) / audible.length)
    const error = TARGET_LUFS - lufs
    if (Math.abs(error) < .5) return
    trimDb = clamp(trimDb + clamp(error * .15, -1, 1), -6, 18)
    trim.gain.setTargetAtTime(amplitude(trimDb), now, 1.4)
  }
}

export class Soundscape {
  private context?: AudioContext
  private master!: GainNode
  private volume!: GainNode
  private musicBus!: GainNode
  private ambienceBus!: GainNode
  private foleyBus!: GainNode
  private voiceBus!: GainNode
  private uiBus!: GainNode
  private cinematicBus!: GainNode
  private meter?: ReturnType<typeof loudnessControl>
  private composer?: GhibliComposer
  private noise!: AudioBuffer
  private water!: AudioBuffer
  private readonly steps = new Map<FootSurface, AudioBuffer>()
  private lastMotion?: MotionCueEvent
  private readonly nextMotion = new Map<MotionCueEvent['kind'], number>()
  private voices = new Map<Stop, { bus: GainNode; start: number }>()
  private loops = new Map<Stream, { gain: GainNode; filter: BiquadFilterNode; sheen?: BiquadFilterNode; stop: Stop }>()
  private settings?: MixSettings
  private musicVolume = 1
  private ambientVolume = 1
  private sfxVolume = 1
  private tails = new Map<Stop, GainNode>()
  private ambientAt = [0, 0, 0, 0]
  private openingBus?: GainNode
  private ensemble?: GainNode
  private backgrounded = false
  private menu = false
  private speaking = false
  private frozen = false
  private reading = false
  private zone: Zone = 'harbor'
  private area = ''
  private region?: Pick<MusicScene, 'island' | 'area' | 'season'>
  private pending?: { theme: ReturnType<typeof arrangementFor>; since: number }
  private high?: boolean
  private hushUntil = 0
  private skyBellAt = 0
  private skyNote = 0
  private insectAt = 0
  private snowy = false
  private surfing = false
  private surfRelease = 0
  private ringMidi = 0
  private ringTimer = 0
  private drafting = false
  private resonanceAt = -Infinity
  private combo = 0
  private foot = 0
  private lastAutoFoot = -Infinity
  private nextDip = 0
  private frameDips = false
  private rowing = false
  private note = 0
  private flying = false
  private keys = new Set<string>()
  private input?: AbortController

  constructor(private readonly world: AcousticWorld = { buildings, bridges, docks, lookout, road, walkingSurface }) {}
  get sfxBus(): GainNode | undefined { return this.silent ? undefined : this.foleyBus }
  get musicSeason() { return this.composer?.activeSeason ?? null }
  get musicTheme() { return this.composer?.getActiveTheme() ?? null }
  get arrangedTheme() { return this.composer?.arrangedTheme ?? null }
  get seasonScore() { return this.composer?.seasonScore ?? null }
  get musicNotes() { return this.composer?.scheduled ?? 0 }
  get scheduled() { return this.voices.size + this.musicNotes }
  get ensembleVoices() {
    return [...this.voices.values()].filter(v => v.bus === this.ensemble).length
  }
  get state() { return this.context?.state ?? 'locked' }
  private get silent() { return this.menu || this.backgrounded }

  unlock(journey: MixSettings) {
    if (!window.AudioContext) return
    if (!this.context) {
      const audio = this.context = new window.AudioContext()
      this.master = audio.createGain()
      const bus = () => {
        const node = audio.createGain()
        node.connect(this.master)
        return node
      }
      this.musicBus = bus()
      this.musicBus.gain.value = musicLevel
      this.ambienceBus = bus()
      this.foleyBus = bus()
      this.voiceBus = bus()
      this.uiBus = bus()
      this.cinematicBus = bus()
      const limiter = audio.createDynamicsCompressor()
      limiter.threshold.value = -3
      limiter.knee.value = 12
      limiter.ratio.value = 4
      limiter.attack.value = .003
      limiter.release.value = .26
      this.volume = audio.createGain()
      this.volume.gain.value = 0
      this.master.connect(limiter).connect(this.volume).connect(audio.destination)
      const trim = audio.createGain()
      trim.connect(this.musicBus)
      this.meter = loudnessControl(audio, limiter, trim)
      this.composer = new GhibliComposer(audio, trim)
      this.noise = audio.createBuffer(1, audio.sampleRate * 3, audio.sampleRate)
      const samples = this.noise.getChannelData(0)
      for (let index = 0; index < samples.length; index++) samples[index] = Math.random() * 2 - 1
      // Slow irregular wave groups keep the bow washing gently at anchor.
      // The envelope never exceeds unity, including the small hull slaps.
      this.water = audio.createBuffer(1, audio.sampleRate * 11, audio.sampleRate)
      const water = this.water.getChannelData(0)
      let ripple = 0
      for (let i = 0; i < water.length; i++) {
        const t = i / audio.sampleRate
        if (Math.random() < 2.1 / audio.sampleRate) ripple = Math.random()
        ripple *= 1 - 6 / audio.sampleRate
        const swell = .53 + .15 * Math.sin(t * 1.7) + .1 * Math.sin(t * 4.63) + .22 * ripple
        water[i] = (Math.random() * 2 - 1) * swell
      }
      this.adjust(journey)
    }
    bindResonanceOutput(this)
    // A host can provide its own synchronized animation/audio callback.
    // Otherwise bind the walking notes here, leaving the manual peal intact.
    if (journey.hooks) journey.hooks.corridorChime ??= (index, echo) =>
      ringCorridorChime(this.sfxBus, index, echo, this.trackEffect)
    if (this.backgrounded) {
      this.backgrounded = false
      if (!this.menu) this.restore()
    }
    this.syncContext()
    this.bindControls()
  }

  // Fallback for callers that don't supply throttle in the scene.
  private bindControls() {
    if (this.input || this.silent || !window.addEventListener) return
    this.input = new AbortController()
    const { signal } = this.input
    window.addEventListener('keydown', e => {
      if (!this.silent && (e.code === 'KeyW' || e.code === 'KeyS')) this.keys.add(e.code)
    }, { signal })
    window.addEventListener('keyup', e => this.keys.delete(e.code), { signal })
    window.addEventListener('blur', () => this.keys.clear(), { signal })
  }
  private syncContext() {
    const audio = this.context
    if (!audio) return
    const silent = this.silent
    const transition = silent ? audio.state === 'running' && audio.suspend() : audio.state === 'suspended' && audio.resume()
    if (transition) void transition.then(() => {
      if (silent !== this.silent) this.syncContext()
    }).catch(() => {})
  }
  adjust(journey: MixSettings) {
    this.settings = journey
    if (!this.context) return
    const now = this.context.currentTime
    this.volume.gain.setTargetAtTime(journey.muted ? 0 : journey.volume, now, .045)
    const music = journey.musicVolume ?? 1, ambient = journey.ambientVolume ?? 1, sfx = journey.sfxVolume ?? 1
    if (music !== this.musicVolume || ambient !== this.ambientVolume) {
      this.musicVolume = music
      this.ambientVolume = ambient
      this.cinematicBus.gain.setTargetAtTime(music, now, .045)
      this.balance(.045)
    }
    if (sfx !== this.sfxVolume) {
      this.sfxVolume = sfx
      for (const bus of [this.foleyBus, this.uiBus, this.voiceBus]) bus.gain.setTargetAtTime(sfx, now, .045)
    }
  }
  readonly trackEffect = (source: OscillatorNode, start: number, envelope: GainNode, panner?: StereoPannerNode) => {
    this.track(source, start, this.foleyBus, panner ? [envelope, panner] : [envelope])
  }
  readonly playSecretSonarEcho = (dx: number, dz: number, cameraYaw: number, midiNote: number) =>
    playSecretSonarEcho(dx, dz, cameraYaw, midiNote, this)

  readonly ringResonanceChord = (midiNote: number, comboIndex = 0) =>
    ringResonanceChord(midiNote, comboIndex, this)
  trackAnglingCue = this.trackEffect
  private track(source: AudioScheduledSourceNode, start: number, bus: GainNode, nodes: AudioNode[], stream?: Stream) {
    const release = () => {
      source.onended = null
      source.disconnect()
      for (const node of nodes) node.disconnect()
      this.voices.delete(stop)
      if (stream) this.loops.delete(stream)
      if (this.tails.delete(stop) && ![...this.tails.values()].includes(bus)) bus.disconnect()
    }
    const stop = (at?: number) => {
      if (at !== undefined) { source.stop(at); return }
      source.stop()
      release()
    }
    source.onended = release
    if (!stream) this.voices.set(stop, { bus, start })
    return stop
  }
  private breath(frequency: number, type: BiquadFilterType, length: number, amount: number, bus = this.foleyBus, stream?: Stream, delay = 0, sample?: AudioBuffer) {
    const audio = this.context!, noise = audio.createBufferSource(), filter = audio.createBiquadFilter(), gain = audio.createGain()
    filter.type = type
    filter.frequency.value = frequency
    filter.Q.value = .65
    noise.buffer = sample ?? (stream === 'wake' ? this.water : this.noise)
    if (sample) filter.gain.value = 3
    noise.loop = !!stream
    gain.gain.value = 0
    noise.connect(filter).connect(gain).connect(bus)
    const now = audio.currentTime + delay
    // One continuous source feeds both the broad rush and a quiet whistling
    // overtone. Stopping the wing loop releases both branches together.
    const sheen = stream === 'wings' ? audio.createBiquadFilter() : undefined
    const nodes: AudioNode[] = [filter, gain]
    if (sheen) {
      const level = audio.createGain()
      sheen.type = 'bandpass'
      sheen.Q.value = 11
      sheen.frequency.value = frequency * 2
      level.gain.value = .28
      noise.connect(sheen).connect(level).connect(gain)
      nodes.push(sheen, level)
    }
    const stop = this.track(noise, now, bus, nodes, stream)
    noise.start(now, sample ? 0 : Math.random() * Math.min(2, Math.max(0, 3 - length)))
    if (stream) this.loops.set(stream, { gain, filter, sheen, stop })
    else {
      gain.gain.setValueAtTime(0, now)
      gain.gain.linearRampToValueAtTime(amount, now + length * (sample ? .045 : .14))
      if (sample) gain.gain.setValueAtTime(amount, now + length * .66)
      gain.gain.exponentialRampToValueAtTime(.0001, now + length)
      noise.stop(now + length)
    }
    return gain
  }
  private stream(key: Stream, hz: number, type: BiquadFilterType, level: number, fade: number, bus = this.ambienceBus) {
    const gain = this.loops.get(key)?.gain ?? this.breath(hz, type, 0, 0, bus, key)
    gain.gain.setTargetAtTime(level, this.context!.currentTime, fade)
  }
  private tone(frequency: number, delay: number, duration: number, level: number, type: OscillatorType = 'sine', bend = 1, output = this.foleyBus) {
    const audio = this.context!, sound = audio.createOscillator(), gain = audio.createGain()
    const start = audio.currentTime + delay, attack = Math.min(.06, duration * .09)
    sound.type = type
    sound.frequency.setValueAtTime(frequency * bend, start)
    sound.frequency.exponentialRampToValueAtTime(frequency, start + attack * 1.7)
    gain.gain.setValueAtTime(0, start)
    gain.gain.linearRampToValueAtTime(level, start + attack)
    gain.gain.exponentialRampToValueAtTime(.00004, start + duration)
    sound.connect(gain).connect(output)
    this.track(sound, start, output, [gain])
    sound.start(start)
    sound.stop(start + duration + .01)
  }
  mirrorEcho(midiNote: number) {
    if (!this.context || !this.sfxBus) return
    // Two quiet reflections trail the direct note. All partials share the
    // normal effects bus, including its mute, pause and cancellation rules.
    const pentatonic = [72, 74, 76, 79, 81, 84, 86, 88, 91, 93]
    const start = pentatonic.indexOf(midiNote)
    if (start < 0 || start + 4 >= pentatonic.length) return
    for (const [i, step] of [0, 2, 1, 4, 3].entries()) {
      const hz = midiToHz(pentatonic[start + step])
      const delay = i * .165 + (i > 2 ? .19 : 0)
      const level = .082 * .78 ** i
      this.tone(hz, delay, 2.5, level)
      this.tone(hz * 2.004, delay + .012, .94, level * .21)
      this.tone(hz * .998, delay + .27, 2.8, level * .32)
    }
  }
  private pluck(degree: number, offset: number, zone: Zone, output: GainNode, power = 1,
    frequency = pitch(degree) * (zone === 'summit' ? 2 : 1)) {
    const bell = zone === 'summit', garden = zone === 'garden'
    this.tone(frequency, offset, bell ? 3.7 : garden ? 2.6 : 1.6, .079 * power, bell ? 'sine' : 'triangle', garden ? .978 : 1, output)
    this.tone(frequency * (bell ? 2.73 : 2.003), offset, bell ? 2.21 : .56, .023 * power, 'sine', 1, output)
    this.tone(frequency * .999, offset + .16, 2, .016 * power, 'sine', 1, output)
  }
  score(area: string, mode: PlayerPhysics['mode']) {
    this.flying = mode === 'glide'
    if (this.area === area) return
    this.area = area
    this.zone = /浮庭|天风圣殿|云顶|神乐|杉并木/.test(area) ? 'summit' :
      /港|镜海|海峡|夏滨|青洞|灯台|鸣砂/.test(area) ? 'harbor' : 'garden'
  }
  // Use the audio clock, including on slow frames. Keep a small descent band
  // so bobbing in one updraft cannot repeatedly restart the quiet interval.
  private cloudLayer(player: PlayerPhysics, now: number) {
    const { y, mode, vy } = player
    const airborne = mode === 'glide' || mode === 'air'
    const crossing = y >= CLOUD_LINE_V3 && y <= 225 && Math.abs(vy) > 1
    const garden = y >= SKY_ISLANDS_V3[0].deckY - 2 &&
      SKY_ISLANDS_V3.some(s => y >= s.deckY - 2 && distance(player, s) <= s.radius + 4)
    // A deck overhead is not support. Pass the foot height through to the multi-level terrain query.
    const aloft = airborne && (this.high ? y >= CLOUD_LINE_V3 - 2 : y >= 205 || crossing)
    const agl = aloft && !garden ? y - this.world.walkingSurface(player.x, player.z, y) : 0
    const high = garden || (aloft && agl > 16)
    if (high && this.high === false) {
      this.hushUntil = now + 1.2
      this.skyBellAt = this.hushUntil
      this.balance(.13)
    }
    this.high = high
    if (this.hushUntil && (!high || now >= this.hushUntil)) {
      this.hushUntil = 0
      this.balance(.65)
    }
    if (!high) this.skyBellAt = this.skyNote = 0
  }

  private landscape(player: PlayerPhysics, now: number, gust: number) {
    const { buildings, waterfallTiers } = this.world
    const places = [buildings.post, buildings.mill, buildings.court, buildings.shrine]
    const falls = this.high ? 0 : waterfallTiers
      ? Math.max(0, ...waterfallTiers.map(({ pool }) => attenuation(player, pool, 44)))
      : attenuation(player, { x: buildings.mill.x + 4, y: buildings.mill.y, z: buildings.mill.z + 7 }, 32)
    this.stream('falls', 1550, 'lowpass', falls * .085, this.high ? .15 : .36)
    const wind = .012 + gust * .023 + (this.high ? .031 : this.zone === 'summit' ? .025 : 0)
    this.stream('wind', 495, 'bandpass', wind, .46)
    const waves = this.zone === 'harbor' ? .053 + .018 * Math.sin(now * .87) : .006
    this.stream('waves', 740, 'lowpass', this.high ? 0 : waves, this.high ? .15 : .88)
    if (this.ensemble || this.openingBus) return
    const bus = this.ambienceBus
    if (this.high) {
      if (now >= this.skyBellAt && !this.hushUntil) {
        const hz = midiToHz([81, 88, 83, 86, 78][this.skyNote++ % 5])
        const level = this.skyNote === 1 ? .018 : .025
        this.tone(hz, 0, 3.6, level, 'sine', 1, bus)
        this.tone(hz * 2.008, .045, 1.42, level * .26, 'sine', 1, bus)
        this.tone(hz * .997, .132, 3.1, level * .42, 'sine', 1, bus)
        this.skyBellAt = now + 5.7 + 3 * gust
      }
      return
    }
    if (!this.insectAt) this.insectAt = now + 4
    if (this.zone === 'garden' && !this.snowy && now >= this.insectAt) {
      for (let i = 0; i < 3; i++) this.breath(3280 - 90 * i, 'bandpass', .12, .008, bus, undefined, i * .132)
      this.insectAt = now + 6.3 + gust * 4
    }
    places.forEach((at, index) => {
      if (now < this.ambientAt[index]) return
      const amp = attenuation(player, at, [32, 25, 35, 49][index])
      if (amp < .01) return
      this.ambientAt[index] = now + [3.6 - gust, 2.21, 1.48, 11.4][index]
      if (index === 0) {
        this.tone(1460, 0, 1.38, amp * gust * .054, 'sine', 1, bus)
        this.tone(2196, .123, 1.36, amp * gust * .026, 'sine', 1, bus)
      } else if (index === 1) {
        this.tone(174, 0, .58, amp * .035, 'triangle', .63, bus)
        this.breath(730, 'bandpass', .34, amp * .048, bus)
      } else if (index === 2) {
        this.tone(417, 0, .103, amp * .056, 'triangle', 1.72, bus)
        this.breath(1980, 'bandpass', .067, amp * .043, bus)
      } else {
        for (const [f, level] of [[176, .081], [352.8, .035], [493, .017]]) this.tone(f, 0, 7, amp * level, 'sine', 1, bus)
      }
    })
  }

  callBell(listener: Position, at: Position) {
    if (!this.context || this.silent) return
    const gain = attenuation(listener, at, 14)
    for (const [f, level] of [[702, .106], [1429, .046], [1931, .031]]) this.tone(f, 0, 2.25, gain * level)
  }

  private balance(fade: number) {
    const cinematic = this.ensemble || this.openingBus
    const duck = this.reading ? amplitude(-6) : this.speaking ? amplitude(-4.5) : 1
    const music = musicLevel * (cinematic ? .18 : 1) * duck * (this.hushUntil ? .04 : 1)
    const now = this.context!.currentTime
    this.musicBus.gain.setTargetAtTime(music * this.musicVolume, now, fade)
    this.ambienceBus.gain.setTargetAtTime((this.speaking ? amplitude(-2) : 1) * this.ambientVolume, now, fade)
  }
  private dialogue(active: boolean) {
    if (this.speaking === active) return
    this.speaking = active
    const fade = active ? .12 : .5
    this.balance(fade)
  }
  private foregroundBus() {
    const bus = this.context!.createGain()
    bus.connect(this.cinematicBus)
    return bus
  }

  opening(elapsed: number) {
    if (!this.context || this.silent || this.openingBus || this.ensemble || elapsed >= 6) return
    const bus = this.openingBus = this.foregroundBus()
    this.balance(.06)
    // Leave the top note unanswered while the summit fills the frame.
    for (const [at, degree] of [[.15, 8], [.59, 10], [1.14, 11], [1.83, 13], [2.52, 14]]) {
      if (elapsed <= at + .1) this.pluck(degree, Math.max(0, at - elapsed), 'summit', bus, 1.45)
    }
  }

  private selectRegion(scene: MusicScene, now: number) {
    const next = { island: scene.island, area: scene.area ?? (scene.island ? '' : this.area), season: scene.season }
    const theme = arrangementFor(next)
    this.snowy = theme === 'winter'
    if (!this.region || theme === arrangementFor(this.region)) {
      this.region = next
      this.pending = undefined
    } else if (theme !== this.pending?.theme) {
      this.pending = { theme, since: now }
    } else if (now >= this.pending.since + 2.4) {
      this.region = next
      this.pending = undefined
    }
    return this.region
  }

  update(player: PlayerPhysics, paused: boolean, seconds: number, scene: MusicScene = {}) {
    // Discard attacks heard while locked or paused instead of replaying them on resume.
    const motion = player.lastAcousticCue && player.drainAcousticCues()
    const audio = this.context
    if (!audio || !this.composer || this.backgrounded) return
    const modal = (id: string) => typeof document === 'undefined' ? undefined :
      (document.getElementById(id) as HTMLDialogElement | null)?.open
    const speaking = scene.speaking ?? (paused && (modal('conversation') ?? this.speaking))
    const menu = scene.menu ?? (paused && (modal('menu') ?? !speaking))
    if (menu !== this.menu) {
      this.menu = menu
      if (menu) this.silence()
      else this.restore()
      this.syncContext()
    }
    if (this.silent) return
    if (!this.input) this.bindControls()
    const reading = paused && !menu && !speaking
    if (reading !== this.reading) {
      this.reading = reading
      this.balance(reading ? .14 : .35)
    }
    this.dialogue(speaking)
    this.frozen = !!(paused || speaking || this.ensemble || this.openingBus || scene.resting || scene.movementFrozen)
    this.score(scene.area ?? this.area, player.mode)
    const now = audio.currentTime
    this.cloudLayer(player, now)
    const region = this.selectRegion(scene, now)
    this.composer.setContextState({
      ...region, season: this.high ? 'sky' : region.season,
      minigame: scene.minigame, resting: scene.resting,
      mode: player.mode, speed: player.speed, paused: reading,
    })
    if (audio.state !== 'running') return
    this.composer.tick(now)
    const ring = this.resonance(player, now)
    if (motion) for (const cue of motion) {
      if (ring && cue.kind === 'thermal_enter') continue
      this.playMotionCue(cue)
    }
    this.meter?.(now, !!(speaking || this.ensemble || this.openingBus || scene.resting || this.hushUntil))
    this.landscape(player, now, seaBreeze(seconds).gust)
    this.sailing(player, scene, now)
    this.slopeWind(player, now)
    if (this.flying && !this.frozen) {
      const speed = clamp((player.speed - 8) / 16, 0, 1)
      const flare = player.flaring ? .64 : 1
      const hz = (430 + 790 * speed + (player.seaSkimming ? 345 : player.inThermal ? -105 : 0)) * flare
      this.stream('wings', hz, 'bandpass', .04 * Math.max(.24, speed) * flare, .24, this.foleyBus)
      const wing = this.loops.get('wings')!
      wing.filter.frequency.setTargetAtTime(hz, now, .095)
      wing.sheen?.frequency.setTargetAtTime(hz * (player.inThermal ? 3 : 2), now, .16)
    } else this.loops.get('wings')?.stop()
    if (this.frozen || player.riding || this.surfing || now < this.foot || scene.footTiming === 'frames') return
    const speed = Math.hypot(player.vx, player.vz)
    if (speed < .9 && player.mode !== 'climb') return
    if (player.mode !== 'swim' && player.mode !== 'walk' && player.mode !== 'climb') return
    const { docks, bridges, lookout, road } = this.world
    const wood = docks.some(dock => onPier(dock, player.x, player.z)) || bridges.some(site =>
      Math.abs(site.z - player.z) <= 1 && Math.abs(site.x - player.x) <= site.span / 2) || distance(player, lookout) < 4
    const material = player.mode === 'swim' ? 'water' : player.mode === 'climb' ? 'rock' : wood ? 'wood' :
      road(player.x, player.z).stairs ? 'stone' : player.y <= 2.4 ? 'sand' : 'grass'
    this.playFoot(material, speed)
    this.lastAutoFoot = now
    this.foot = now + (player.mode === 'swim' ? .48 : clamp(1.64 / speed, .19, .42))
  }
  private resonance(player: PlayerPhysics, now: number) {
    // Physics resets the boost countdown on a new gate, even for repeated pitches.
    const gate = player.resonanceBoostTimer > 0 && player.lastResonanceMidi > 0 &&
      (player.resonanceBoostTimer > this.ringTimer || player.lastResonanceMidi !== this.ringMidi)
    this.ringMidi = player.lastResonanceMidi
    const koi = player.koiDrafting && !this.drafting
    this.ringTimer = player.resonanceBoostTimer
    this.drafting = player.koiDrafting
    if (!this.frozen && (gate || koi) && now - this.resonanceAt > .24) {
      this.combo = now - this.resonanceAt < 5.5 ? Math.min(3, this.combo + 1) : 0
      this.resonanceAt = now
      this.ringResonanceChord(gate ? player.lastResonanceMidi : 81, this.combo)
    }
    return gate
  }

  private slopeWind(player: PlayerPhysics, now: number) {
    this.surfing = player.surfing && !this.frozen && !player.riding
    const loop = this.loops.get('surf')
    if (!this.surfing) {
      if (!loop) return
      if (!this.surfRelease) {
        loop.gain.gain.setTargetAtTime(0, now, .055)
        this.surfRelease = now + .32
      } else if (now >= this.surfRelease) loop.stop()
      return
    }
    this.surfRelease = 0
    // PlayerPhysics.speed tracks gliding. Use the slope velocity on foot.
    const pace = Math.hypot(player.vx, player.vz) || player.speed
    const rush = smooth(3, SLOPE_SURF_CONFIG.maxSurfSpeed, pace)
    const hz = this.snowy ? 520 + 720 * rush : 710 + 1020 * rush
    const rustle = 1 + .065 * Math.sin(now * 7.3) + .045 * Math.sin(now * 11.6)
    this.stream('surf', hz, 'lowpass', (.012 + .044 * rush) * rustle, .13, this.foleyBus)
    this.loops.get('surf')!.filter.frequency.setTargetAtTime(hz, now, .11)
  }

  private sailing(player: PlayerPhysics, scene: MusicScene, now: number) {
    this.rowing = false
    if (!player.riding) {
      this.loops.get('wake')?.stop()
      this.loops.get('sail')?.stop()
      this.nextDip = 0
      return
    }
    const speed = Math.abs(player.boat.speed)
    const wake = .008 + .024 * smooth(0, 14, speed)
    this.stream('wake', 570, 'lowpass', wake, .24, this.foleyBus)
    if (player.boat.sailing) {
      this.stream('sail', 960, 'bandpass', .004 + .006 * smooth(6.5, 14, speed), .5, this.foleyBus)
      return
    }
    this.loops.get('sail')?.stop()
    const throttle = scene.throttle ?? (Number(this.keys.has('KeyW')) - Number(this.keys.has('KeyS')))
    this.frameDips = scene.oarTiming === 'frames'
    this.rowing = !this.frozen && (this.frameDips ? player.boat.rowing : !!throttle)
    if (this.rowing && scene.oarTiming !== 'frames' && now >= this.nextDip) this.onOarDip()
  }
  onOarDip = () => {
    const audio = this.context
    if (!audio || this.silent || this.speaking || !this.rowing || this.frozen || audio.currentTime < this.nextDip) return
    this.breath(610 + 120 * Math.random(), 'lowpass', .43, .068)
    this.nextDip = audio.currentTime + (this.frameDips ? .35 : 1.35)
  }
  // Combine transients and resonances in a single short mono buffer per
  // material. Each paw still owns exactly one source, filter and envelope.
  private footSample(surface: FootSurface) {
    const cached = this.steps.get(surface)
    if (cached) return cached
    const audio = this.context!, rate = audio.sampleRate
    const buffer = audio.createBuffer(1, Math.ceil(rate * footsteps[surface][1] * 1.04), rate)
    const pcm = buffer.getChannelData(0)
    const wave = (frequency: number, time: number) => Math.sin(2 * Math.PI * frequency * time)
    const grain = (t: number, c: number, width: number) => Math.exp(-(((t - c) / width) ** 2))
    let dust = 0, last = 0
    for (let i = 0; i < pcm.length; i++) {
      const t = i / rate, noise = Math.random() * 2 - 1
      dust += (noise - dust) * (1 - Math.exp(-5200 / rate))
      switch (surface) {
        case 'wood':
          pcm[i] = .43 * dust * Math.exp(-46 * t) + (.39 * wave(216, t) + .18 * wave(432, t)) * Math.exp(-24 * t)
          break
        case 'sand':
          pcm[i] = (.8 * dust + .11 * noise) * (grain(t, .021, .018) + .73 * grain(t, .09, .026))
          break
        case 'snow': {
          // The heel compresses a soft bed, then the crust crumbles under the toe.
          const crust = grain(t, .052, .026) + .68 * grain(t, .13, .037)
          const crunch = .65 + .22 * wave(76, t) + .13 * wave(133, t)
          pcm[i] = .52 * dust * grain(t, .032, .031) + (.63 * dust + .074 * noise) * crust * crunch +
            .065 * wave(670 + 900 * t, t) * grain(t, .097, .032)
          break
        }
        case 'stone':
          pcm[i] = .68 * noise * Math.exp(-153 * t) + .36 * wave(1430, t) * Math.exp(-67 * t)
          break
        case 'grass':
          pcm[i] = (.13 * (noise - last) + .26 * dust) * (grain(t, .032, .027) + .55 * grain(t, .084, .032))
          break
        case 'water':
          pcm[i] = (.43 * wave(153 - 345 * t, t) + .65 * dust) * Math.exp(-23 * t) +
            .22 * grain(t, .066, .013) * wave(710 + 1860 * t, t) + .15 * grain(t, .117, .015) * wave(1130 + 2400 * t, t)
          break
        case 'rock':
          pcm[i] = (.63 * dust + .18 * noise) * Math.exp(-34 * t) + .13 * wave(834, t) * grain(t, .033, .016)
      }
      last = noise
    }
    this.steps.set(surface, buffer)
    return buffer
  }
  private playFoot(surface: FootSurface, speed: number, side?: 'L' | 'R') {
    if (this.snowy && (surface === 'grass' || surface === 'sand')) surface = 'snow'
    const [center, duration] = footsteps[surface]
    const frequency = center * (.91 + .18 * Math.random())
    const peak = .045 + .01 * clamp(Math.abs(speed) / 8.6, 0, 1)
    this.breath(frequency, 'peaking', duration * (side === 'L' ? .97 : side === 'R' ? 1.03 : 1),
      peak, this.foleyBus, undefined, 0, this.footSample(surface))
  }
  stepFoot = (surface: FootSurface, side?: 'L' | 'R', speed = 5.8) => {
    const audio = this.context
    if (!audio || this.silent || this.speaking || this.frozen || this.surfing || this.ensemble || this.openingBus || this.loops.has('wake')) return
    // Leave a grace window for the next animation frame. Do not double a
    // contact which arrived in the same frame as a legacy automatic step.
    this.foot = audio.currentTime + .62
    if (audio.currentTime - this.lastAutoFoot >= .09) this.playFoot(surface, speed, side)
  }
  speak(name: keyof typeof neighborsBook, text: string) {
    if (!this.context || this.silent || !text) return
    this.dialogue(true)
    for (const [stop, v] of this.voices) if (v.bus === this.voiceBus) stop()
    const base = neighborsBook[name].pitch
    for (let i = 0; i < (text.length > 12 ? 3 : 2); i++) {
      const pitch = base * (.94 + text.charCodeAt(i % text.length) % 7 * .018)
      this.tone(pitch, i * .165, .23, .052, 'sine', i % 2 ? .96 : 1.04, this.voiceBus)
    }
  }
  firework(listener: Position, source: Position) {
    const bus = this.cinematicBus
    if (!bus || this.silent) return
    const range = Math.hypot(listener.x - source.x, listener.y - source.y, listener.z - source.z)
    const delay = range / 343, power = .155 / (1 + (range / 170) ** 2)
    // Stagger the low thump and quieter, longer reflections from the surrounding cliffs.
    for (const [lag, frequency, gain, tail] of [[0, 63, 1, .82], [.086, 84, .46, 1.05],
      [.24, 58, .35, 1.28], [.39, 71, .19, 1.5], [.57, 52, .09, 1.75]]) {
      this.tone(frequency, delay + lag, tail, power * gain, 'sine', 1.76, bus)
    }
  }
  private harmonyTone(index: number, delay = 0, octave = 0) {
    const { rootMidi, scaleOffsets } = this.composer!.getHarmonyAt(this.context!.currentTime + delay)
    const degree = scaleOffsets[index % scaleOffsets.length]
    return midiToHz(60 + rootMidi % 12 + degree + 12 * (octave + Math.floor(index / scaleOffsets.length)))
  }

  private pickupPitch(degree: number, delay: number, previous: number) {
    // Keep the original arpeggio's register and contour. The chord can
    // change between attacks, including during a regional handoff.
    const target = pitch(degree) * 2
    if (!this.composer) return target
    const { rootMidi, scaleOffsets } = this.composer.getHarmonyAt(this.context!.currentTime + delay)
    const midi = 69 + 12 * Math.log2(target / 440)
    let nearest = Infinity
    for (const offset of scaleOffsets) {
      const tone = rootMidi + offset
      let candidate = tone + 12 * Math.round((midi - tone) / 12)
      if (midiToHz(candidate) <= previous) candidate += 12
      if (Math.abs(candidate - midi) < Math.abs(nearest - midi)) nearest = candidate
    }
    return midiToHz(nearest)
  }

  playMotionCue(cue: MotionCueEvent) {
    if (cue === this.lastMotion) return
    this.lastMotion = cue
    if (!this.context || this.silent || this.frozen || this.ensemble || this.openingBus) return
    const now = this.context.currentTime
    if (now < (this.nextMotion.get(cue.kind) ?? -Infinity)) return
    // Limit repeated contacts independently so a flare can still end in a splash.
    this.nextMotion.set(cue.kind, now + (cue.kind === 'sea_skim' ? .22 : .34))
    const power = .45 + .55 * clamp(cue.intensity, 0, 1)
    switch (cue.kind) {
      case 'wing_open':
        this.breath(560, 'lowpass', .16, .07 * power)
        this.breath(1450, 'bandpass', .39, .037 * power, this.foleyBus, undefined, .026)
        break
      case 'land_heavy':
        this.breath(310, 'lowpass', .21, .13 * power)
        this.tone(86, 0, .2, .058 * power, 'sine', 1.56)
        break
      case 'water_splash':
        this.breath(620, 'lowpass', .46, .123 * power)
        this.breath(2250, 'bandpass', .32, .046 * power, this.foleyBus, undefined, .049)
        break
      case 'flare_pull':
        this.breath(520, 'bandpass', .4, .048 * power)
        this.breath(1140, 'bandpass', .58, .033 * power, this.foleyBus, undefined, .105)
        break
      case 'sea_skim':
        this.tone(this.harmonyTone(1), 0, .43, .023 * power, 'sine', .985)
        this.tone(this.harmonyTone(2, .04, 1), .04, .29, .012 * power)
        break
      case 'thermal_enter':
        this.breath(670, 'bandpass', 1.21, .054 * power)
        for (const i of [0, 1, 2]) this.tone(this.harmonyTone(i, .115 * i), .115 * i, 1.32, .04 * power, 'sine', .97)
        break
      case 'lotus_bounce':
        this.breath(920, 'bandpass', .085, .062 * power)
        this.tone(this.harmonyTone(0, 0, -1), 0, .29, .095 * power, 'triangle', 1.5)
        this.tone(this.harmonyTone(2, .065), .065, .34, .046 * power, 'sine', .62)
        break
    }
  }

  playGuidingWind() {
    if (!this.context || this.silent) return
    this.breath(820, 'bandpass', 1.78, .044, this.ambienceBus)
    for (const [degree, at] of [0, .19, .46].entries()) {
      const hz = this.harmonyTone(degree, at, 1)
      this.tone(hz, at, 1.62, .057, 'sine', 1, this.uiBus)
      this.tone(hz * 2.006, at + .012, .74, .013, 'sine', 1, this.uiBus)
    }
  }

  private bronzeBell(hz: number, bus: GainNode, delay: number, power: number) {
    const audio = this.context!, now = audio.currentTime + delay
    const carrier = audio.createOscillator(), mallet = audio.createOscillator()
    const depth = audio.createGain(), envelope = audio.createGain()
    carrier.frequency.setValueAtTime(hz, now)
    mallet.frequency.setValueAtTime(hz * 2.73, now)
    depth.gain.setValueAtTime(hz * .84, now)
    depth.gain.exponentialRampToValueAtTime(.01, now + 1.56)
    mallet.connect(depth).connect(carrier.frequency)
    envelope.gain.setValueAtTime(0, now)
    envelope.gain.linearRampToValueAtTime(.106 * power, now + .024)
    envelope.gain.exponentialRampToValueAtTime(.0001, now + 2.8)
    carrier.connect(envelope).connect(bus)
    this.track(mallet, now, bus, [depth])
    this.track(carrier, now, bus, [envelope])
    mallet.start(now)
    carrier.start(now)
    mallet.stop(now + 1.57)
    carrier.stop(now + 2.81)
  }

  playSoundPostcard(spec: SoundPostcardSpec) {
    if (!this.context || this.silent) return
    this.fieldVoice(spec, 0, 1, this.uiBus, this.ambienceBus)
  }

  private fieldVoice(spec: SoundPostcardSpec, delay: number, power: number, bus: GainNode, room: GainNode) {
    const phrase = postcardPhrase(spec)
    if (!phrase.length) return

    const air = (hz: number, duration: number, level: number, at = 0, type: BiquadFilterType = 'bandpass') =>
      this.breath(hz, type, duration, level * power, room, undefined, delay + at)
    const tone = (hz: number, at: number, duration: number, level: number, shape: OscillatorType, bend: number) =>
      this.tone(hz, delay + at, duration, level * power, shape, bend, bus)
    const drop = (hz: number, at: number, level = .032) => tone(hz, at, .14, level, 'sine', .6)
    const root = phrase[0].hz
    switch (spec.timbre) {
      case 'shishi_odoshi':
        air(1730, 1.1, .05)
        for (const t of [.03, .21, .28, .46]) drop(root * 2.5, t, .019)
        tone(root * .5, .69, .31, .111, 'triangle', 1.18)
        tone(root * 1.47, .69, .132, .05, 'sine', 1.04)
        break
      case 'cicada_breeze':
        air(540, 2.7, .052)
        for (let i = 0; i < 9; i++) air(3980 + 220 * Math.sin(i), .28, .017 + .008 * Math.sin(i * .82), i * .244)
        break
      case 'surf_bell':
        air(790, 2.6, .089, 0, 'lowpass')
        air(2200, 1.4, .023, .78)
        break
      case 'temple_bell':
        this.bronzeBell(root / 2, bus, delay, power)
        tone(root * .502, .06, 2.73, .039, 'sine', 1)
        break
      case 'five_glass':
        air(1750, 2.36, .022)
        phrase.forEach(({ hz, at }) => tone(hz * 1.004, at + .04, 1.02, .022, 'sine', 1))
        break
      case 'singing_sand':
        for (let i = 0; i < 12; i++) air(670 + (i % 4) * 112, .36, .034, .19 * i)
        for (const t of [.26, .34, 1.56, 1.68]) air(2140, .12, .045, t)
        break
      case 'starry_frogs':
        air(435, 2.68, .06)
        for (const t of [0, .12, .82, 1, 1.67, 1.81, 1.97])
          tone(root * (t < .8 ? 1.6 : 1.25), t, .13, .034, 'triangle', 1.47)
        break
      case 'mill_creak':
        air(1200, 2.6, .058)
        for (const t of [.09, 1.22]) {
          tone(root * .55, t, .57, .047, 'triangle', .68)
          air(775, .24, .064, t + .32)
        }
        break
      case 'waterfall_thunder':
        air(2000, 2.53, .099, 0, 'lowpass')
        air(240, 2.29, .16, .43, 'lowpass')
        tone(root / 4, .55, 1.86, .05, 'sine', 1.16)
        break
      case 'onsen_spring':
        air(930, 2.44, .044)
        for (const t of [.08, .28, .36, 1.1, 1.49, 2.1]) drop(root * (.7 + t * .36), t, .054)
        break
      case 'footbath_tide':
        air(580, 2.62, .085, 0, 'lowpass')
        for (const t of [.19, .31, 1.38, 1.55]) drop(root * 1.64, t)
        break
      case 'lighthouse_gulls':
        air(1020, 2.65, .067, 0, 'lowpass')
        for (const t of [.12, .88]) tone(root * 3, t, .49, .037, 'sine', 1.52)
        break
    }
    for (const { hz, at, duration, level, partial } of phrase) {
      tone(hz, at, duration, level, 'sine', 1)
      tone(hz * partial, at, .58, level * .23, 'sine', 1)
    }
  }

  cue(cue: Cue) {
    if (!this.context || this.silent) return
    switch (cue) {
      case 'rally':
        this.breath(2040, 'bandpass', .067, .069)
        this.tone(346, 0, .182, .089, 'sine', 1.63)
        this.tone(754, 0, .091, .051, 'triangle')
        break
      case 'spin':
        this.breath(1900, 'bandpass', .33, .061)
        this.tone(612, 0, .31, .085, 'sine', .44)
        break
      case 'stamp':
        this.breath(940, 'bandpass', .085, .065, this.uiBus)
        this.tone(168, .012, .14, .06, 'sine', 1.55, this.uiBus)
        break
      case 'paper': this.breath(2700, 'bandpass', .24, .048, this.uiBus); break
      case 'flute': {
        const frequency = this.harmonyTone(this.note++ % 5)
        this.breath(1260, 'bandpass', .48, .055)
        for (const partial of [1,2,3]) this.tone(frequency * partial, 0, 1.34, .095 / partial ** 2, 'sine', .965)
        break
      }
      default: {
        const notes = cue === 'ring' ? [7,10,12] : [5,7,9,12,15]
        let frequency = 0
        notes.forEach((note, index) => {
          const at = index * .073
          frequency = this.pickupPitch(note, at, frequency)
          this.pluck(note, at, 'summit', this.uiBus, .87, frequency)
        })
      }
    }
  }
  perform(full: boolean, voices = 7, recordedVoices?: ReadonlySet<string>) {
    if (!this.context || this.silent || this.ensemble || this.openingBus) return
    const bus = this.ensemble = this.foregroundBus()
    const layers = clamp(Math.floor(voices), 1, 7)
    this.balance(.06)
    // Preserve the signature of each collected recording. A staggered
    // entrance leaves room for the preceding field sound to decay.
    recordedVoices ??= full ? this.settings?.recordedVoices : undefined
    if (recordedVoices?.size) for (const phase of SUMMIT_VOICE_PHASES) {
      const memories = phase.voiceIds.filter(id => recordedVoices.has(id))
      memories.forEach((id, i) => {
        const spec = SOUND_POSTCARDS.find(voice => voice.id === id)
        if (spec) this.fieldVoice(spec, phase.startSec + i * .24, .78 / Math.sqrt(memories.length), bus, bus)
      })
    }
    if (full) this.pluck(12, .94, 'summit', bus)
    const start = full ? 1.45 : .36
    tune.slice(0, full ? tune.length : 12).forEach((degree, index) => {
      const delay = start + index * .55
      // Leave breath between four-note phrases as the island voices join.
      const phraseEnd = index % 4 === 3
      const lead = .143 / Math.sqrt(1 + (full ? layers - 1 : 0) * .085)
      this.tone(pitch(degree), delay, phraseEnd ? 1.28 : 1.59, lead, 'sine', .96, bus)
      this.pluck(degree, delay + .04, 'summit', bus, .73)
      if (!full) return
      const chord = chords[Math.floor(index / 4) % chords.length]
      if (layers >= 2) this.pluck(chord[index % 4], delay, 'garden', bus, 1.35)
      if (layers >= 3) this.pluck(chord[(index + 2) % 4], delay + .275, 'harbor', bus)
      if (layers >= 4 && index % 4 === 0) this.tone(pitch(chord[0] - 5), delay, 3.8, .068, 'triangle', 1, bus)
      if (layers >= 5 && index % 4 === 0) for (const note of chord.slice(1))
        this.tone(pitch(note - 5), delay, 3.8, .052, 'triangle', 1, bus)
      if (layers >= 6 && index % 2 === 0) this.tone(pitch(chord[2]), delay + .14, 1.1, .038, 'sine', 1, bus)
      if (layers >= 7 && index % 4 === 3) this.pluck(degree + 5, delay + .275, 'summit', bus, .38)
    })
    if (full) for (const note of [0,3,7,10,15]) this.pluck(note, 12 + note * .035, 'summit', bus, 1.25)
  }
  end(all = false) {
    const bus = this.ensemble ?? this.openingBus
    const now = this.context?.currentTime ?? 0
    const keepTail = !all && this.context?.state === 'running'
    const restoreMusic = all && this.hushUntil > 0
    if (bus && keepTail && bus === this.openingBus) {
      bus.gain.setValueAtTime(bus.gain.value, now)
      bus.gain.linearRampToValueAtTime(0, now + .025)
    }
    for (const [stop, v] of this.voices) {
      if (!all && v.bus !== bus) continue
      if (bus && keepTail && v.start < now) {
        // Only the opening can be skipped with a short fade. Summit partials
        // retain their original release envelopes and scheduled stop times.
        this.voices.delete(stop)
        this.tails.set(stop, bus)
        if (bus === this.openingBus) stop(now + .025)
      } else stop()
    }
    if (all) {
      this.composer?.stopAll()
      for (const stop of this.tails.keys()) stop()
      for (const loop of this.loops.values()) loop.stop()
      this.ambientAt.fill(0)
      this.high = undefined
      this.hushUntil = this.skyBellAt = this.skyNote = this.insectAt = this.surfRelease = 0
      this.snowy = this.surfing = false
      this.combo = 0
      // A menu suspension retains contact with the current hoop/slipstream.
      if (!this.silent) {
        this.drafting = false
        this.ringTimer = 0
      }
      this.resonanceAt = -Infinity
      this.foot = this.nextDip = 0
      this.lastAutoFoot = -Infinity
      this.nextMotion.clear()
      this.region = this.pending = undefined
      this.frozen = this.rowing = false
      this.input?.abort()
      this.input = undefined
      this.keys.clear()
      this.meter?.(now, true)
    }
    if (bus && ![...this.tails.values()].includes(bus)) bus.disconnect()
    this.ensemble = this.openingBus = undefined
    if (all && this.speaking) this.dialogue(false)
    else if (bus || restoreMusic) this.balance(.5)
  }
  private silence() {
    const now = this.context!.currentTime
    this.end(true)
    for (const bus of [this.master, this.musicBus, this.ambienceBus]) {
      bus.gain.cancelScheduledValues(now)
      bus.gain.setValueAtTime(0, now)
    }
  }
  private restore() {
    const now = this.context!.currentTime
    this.master.gain.setTargetAtTime(1, now, .025)
    this.balance(.12)
  }
  background() {
    if (this.backgrounded || !this.context) return
    this.backgrounded = true
    this.silence()
    this.syncContext()
  }
}
