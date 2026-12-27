import { neighborsBook } from '../game/dialogue'
import type { Expedition } from '../game/expedition'
import type { PlayerPhysics } from '../player/playerPhysics'
import { seaBreeze } from '../world/breeze'
import { buildings, bridges, docks, lookout, onPier } from '../world/islandLayout'
import type { Position } from '../world/islandTerrain'
import { clamp, distance, road, smooth } from '../world/islandTerrain'
import { GhibliComposer } from './ghibliComposer'
import type { MusicContextState } from './ghibliComposer'

export function attenuation(listener: Position, source: Position, range: number) {
  return 1 - smooth(1, range, Math.hypot(listener.x - source.x, listener.y - source.y, listener.z - source.z))
}

type Zone = 'harbor' | 'garden' | 'summit'
type MusicScene = Pick<MusicContextState, 'island' | 'area' | 'minigame' | 'resting'> & { movementFrozen?: boolean }
type Cue = 'flute' | 'spin' | 'pinecone' | 'glass' | 'rally' | 'ring' | 'fruit' | 'paper' | 'stamp'
const musicLevel = .72
type Stop = (until?: number) => void
const scale = [0, 2, 4, 7, 9]
const pitch = (degree: number) => 146.83 * 2 ** (Math.floor(degree / 5) + scale[(degree % 5 + 5) % 5] / 12)
const chords = [[0, 3, 7, 9], [-1, 2, 5, 8], [-3, 0, 4, 6], [-2, 1, 5, 7]]
const tune = [7, 9, 10, 12, 11, 9, 8, 5, 6, 8, 9, 12, 14, 13, 10, 9, 7, 6, 5]

export class Soundscape {
  private context?: AudioContext
  private backgrounded = false
  private master!: GainNode
  private effects?: GainNode
  get sfxBus() {
    if (!this.effects && this.context) {
      this.effects = this.context.createGain()
      this.effects.connect(this.master)
    }
    return this.effects
  }
  private music!: GainNode
  private ambientBus!: GainNode
  private ambientPaused = false
  private composer?: GhibliComposer
  private noise!: AudioBuffer
  private surf!: GainNode
  private wind!: GainNode
  private waterfall!: GainNode
  private voices = new Map<Stop, GainNode>()
  private loops = new Set<Stop>()
  private draining = new Map<Stop, GainNode | undefined>()
  private ambientAt = [0, 0, 0, 0]
  private openingBus?: GainNode
  get musicTheme() { return this.composer?.getActiveTheme() ?? null }
  get arrangedTheme() { return this.composer?.arrangedTheme ?? null }
  get musicNotes() { return this.composer?.scheduled ?? 0 }
  get scheduled() { return this.voices.size + this.musicNotes }
  get ensembleVoices() {
    return [...this.voices.values()].filter(bus => bus === this.ensemble).length
  }
  private zone: Zone = 'harbor'
  private area = ''
  private foot = 0
  private note = 0
  private ensemble?: GainNode
  private flying = false

  get state() { return this.context?.state ?? 'locked' }
  unlock(journey: Expedition) {
    if (!window.AudioContext) return
    if (!this.context) {
      const audio = this.context = new window.AudioContext()
      this.master = audio.createGain()
      this.master.gain.value = 0
      const compressor = audio.createDynamicsCompressor()
      this.master.connect(compressor).connect(audio.destination)
      this.music = audio.createGain()
      this.music.gain.value = musicLevel
      this.music.connect(this.master)
      this.ambientBus = audio.createGain()
      this.ambientBus.connect(this.master)
      this.composer = new GhibliComposer(audio, this.music)
      this.noise = audio.createBuffer(1, audio.sampleRate * 3, audio.sampleRate)
      const samples = this.noise.getChannelData(0)
      for (let index = 0; index < samples.length; index++) samples[index] = Math.random() * 2 - 1
      this.adjust(journey)
    }
    this.setBackground(false)
  }
  private setBackground(hidden: boolean) {
    this.backgrounded = hidden
    const audio = this.context
    if (!audio) return
    const transition = hidden ? audio.state === 'running' && audio.suspend() : audio.state === 'suspended' && audio.resume()
    if (transition) void transition.then(() => {
      if (this.backgrounded !== hidden) this.setBackground(this.backgrounded)
    }).catch(() => {})
  }
  adjust(journey: Expedition) {
    if (this.context) this.master.gain.setTargetAtTime(journey.muted ? 0 : journey.volume, this.context.currentTime, .045)
  }
  trackAnglingCue = (source: OscillatorNode, start: number, envelope: GainNode) => {
    this.track(source, start, this.sfxBus, envelope)
  }
  private track(source: AudioScheduledSourceNode, start: number, bus: GainNode | undefined, ...nodes: AudioNode[]) {
    const release = () => {
      source.onended = null
      source.disconnect()
      for (const node of nodes) node.disconnect()
      this.voices.delete(stop)
      this.loops.delete(stop)
      if (this.draining.delete(stop)) {
        if (bus && ![...this.draining.values()].includes(bus)) bus.disconnect()
        if (this.backgrounded && !this.draining.size) this.setBackground(true)
      }
    }
    const stop: Stop = until => {
      if (until && start < this.context!.currentTime) {
        this.voices.delete(stop)
        this.loops.delete(stop)
        this.draining.set(stop, bus)
        source.stop(until)
        return
      }
      source.stop()
      release()
    }
    source.onended = release
    if (bus) this.voices.set(stop, bus)
    else this.loops.add(stop)
  }
  private breath(frequency: number, type: BiquadFilterType, length?: number, amount = 0) {
    const audio = this.context!, noise = audio.createBufferSource(), filter = audio.createBiquadFilter(), gain = audio.createGain()
    filter.type = type
    filter.frequency.value = frequency
    noise.buffer = this.noise
    noise.loop = !length
    gain.gain.value = 0
    noise.connect(filter).connect(gain).connect(length ? this.master : this.ambientBus)
    const now = audio.currentTime
    this.track(noise, now, length ? this.master : undefined, filter, gain)
    noise.start(now, Math.random() * 2)
    if (length) {
      gain.gain.linearRampToValueAtTime(amount, now + length * .14)
      gain.gain.exponentialRampToValueAtTime(.0001, now + length)
      noise.stop(now + length)
    }
    return gain
  }
  private tone(frequency: number, delay: number, duration: number, level: number, type: OscillatorType = 'sine', bend = 1, output = this.master) {
    const audio = this.context!, sound = audio.createOscillator(), gain = audio.createGain()
    const start = audio.currentTime + delay, attack = Math.min(.06, duration * .09)
    sound.type = type
    sound.frequency.setValueAtTime(frequency * bend, start)
    sound.frequency.exponentialRampToValueAtTime(frequency, start + attack * 1.7)
    gain.gain.setValueAtTime(0, start)
    gain.gain.linearRampToValueAtTime(level, start + attack)
    gain.gain.exponentialRampToValueAtTime(.00004, start + duration)
    sound.connect(gain).connect(output)
    this.track(sound, start, output, gain)
    sound.start(start)
    sound.stop(start + duration + .01)
  }
  private pluck(degree: number, offset: number, zone: Zone, output: GainNode, power = 1) {
    const bell = zone === 'summit', garden = zone === 'garden'
    const frequency = pitch(degree) * (bell ? 2 : 1)
    this.tone(frequency, offset, bell ? 3.7 : garden ? 2.6 : 1.6, .079 * power, bell ? 'sine' : 'triangle', garden ? .978 : 1, output)
    this.tone(frequency * (bell ? 2.73 : 2.003), offset, bell ? 2.21 : .56, .023 * power, 'sine', 1, output)
    this.tone(frequency * .999, offset + .16, 2, .016 * power, 'sine', 1, output)
  }
  score(area: string, mode: PlayerPhysics['mode']) {
    this.flying = mode === 'glide'
    if (this.area === area) return
    this.area = area
    this.zone = /云顶|神乐|杉并木/.test(area) ? 'summit' : /渔港|海峡|夏滨|灯台/.test(area) ? 'harbor' : 'garden'
  }
  private landscape(player: PlayerPhysics, now: number, gust: number) {
    const places = [buildings.post, buildings.mill, buildings.court, buildings.shrine]
    const falls = attenuation(player, { x: -68, y: 31, z: -30 }, 32)
    this.waterfall.gain.setTargetAtTime(falls * .18, now, .36)
    if (this.ensemble || this.openingBus) return
    places.forEach((at, index) => {
      if (now < this.ambientAt[index]) return
      const amp = attenuation(player, at, [32, 25, 35, 49][index])
      if (amp < .01) return
      this.ambientAt[index] = now + [3.6 - gust, 2.21, 1.48, 11.4][index]
      if (index === 0) {
        this.tone(1460, 0, 1.38, amp * gust * .106)
        this.tone(2196, .123, 1.36, amp * gust * .056)
      } else if (index === 1) {
        this.tone(174, 0, .58, amp * .043, 'triangle', .63)
        this.breath(730, 'bandpass', .34, amp * .085)
      } else if (index === 2) {
        this.tone(417, 0, .103, amp * .081, 'triangle', 1.72)
        this.breath(1980, 'bandpass', .067, amp * .139)
      } else {
        for (const [f, level] of [[176, .126], [352.8, .053], [493, .021]]) this.tone(f, 0, 7, amp * level)
      }
    })
  }

  callBell(listener: Position, at: Position) {
    if (!this.context || this.backgrounded) return
    const gain = attenuation(listener, at, 14)
    for (const [f, level] of [[702, .22], [1429, .077], [1931, .055]]) this.tone(f, 0, 2.25, gain * level)
  }

  private foregroundBus() {
    const audio = this.context!
    this.music.gain.setTargetAtTime(musicLevel * .18, audio.currentTime, .06)
    const bus = audio.createGain()
    bus.connect(this.master)
    return bus
  }

  opening(elapsed: number) {
    if (!this.context || this.backgrounded || this.openingBus || this.ensemble || elapsed >= 6) return
    const bus = this.openingBus = this.foregroundBus()
    // Leave the top note unanswered while the summit fills the frame.
    for (const [at, degree] of [[.15, 8], [.59, 10], [1.14, 11], [1.83, 13], [2.52, 14]]) {
      if (elapsed <= at + .1) this.pluck(degree, Math.max(0, at - elapsed), 'summit', bus, 1.45)
    }
  }

  update(player: PlayerPhysics, paused: boolean, seconds: number, scene: MusicScene = {}) {
    const audio = this.context
    if (!audio || !this.composer || this.backgrounded) return
    this.score(scene.area ?? this.area, player.mode)
    const exclusive = !!this.ensemble || !!this.openingBus
    this.composer.setContextState({
      island: scene.island, area: this.area, minigame: scene.minigame, resting: scene.resting,
      mode: player.mode, speed: player.speed, paused,
    })
    if (paused !== this.ambientPaused) {
      this.ambientPaused = paused
      this.ambientBus.gain.setTargetAtTime(paused ? 0 : 1, audio.currentTime, .025)
    }
    if (paused || audio.state !== 'running') return
    this.composer.tick(audio.currentTime)
    if (!this.loops.size) {
      this.surf = this.breath(740, 'lowpass')
      this.wind = this.breath(495, 'bandpass')
      this.waterfall = this.breath(1900, 'lowpass')
    }
    const now = audio.currentTime, dive = this.flying ? clamp((player.speed - 8) / 16, .24, 1) : 0
    const { gust } = seaBreeze(seconds)
    this.landscape(player, now, gust)
    this.wind.gain.setTargetAtTime(.012 + gust * .023 + .16 * dive + .06 * Number(this.zone === 'summit'), now, .46)
    this.surf.gain.setTargetAtTime(this.zone === 'harbor' ? .076 + .035 * Math.sin(now * .87) : .006, now, .88)
    if (exclusive || scene.resting || scene.movementFrozen || now < this.foot) return
    const speed = player.riding ? Math.abs(player.boat.speed) : Math.hypot(player.vx, player.vz)
    if (speed < .9) return
    if (player.riding || player.mode === 'swim') {
      this.breath(1200, 'lowpass', .52, .32)
      this.tone(221, .08, .215, .056, 'sine', .47)
      this.foot = now + (player.riding ? .68 : .48)
    } else if (player.mode === 'walk' || player.mode === 'climb') {
      const wood = docks.some(dock => onPier(dock, player.x, player.z)) || bridges.some(site => Math.abs(site.z - player.z) <= 1 && Math.abs(site.x - player.x) <= site.span / 2) || distance(player, lookout) < 4
      const stone = road(player.x, player.z).stairs || player.mode === 'climb'
      this.breath(wood ? 610 : stone ? 2100 : 3400, 'bandpass', wood ? .08 : stone ? .066 : .155, .132)
      this.tone(wood ? 203 : stone ? 120 : 85, 0, .127, wood ? .106 : .048, 'sine', 1.51)
      this.foot = now + clamp(1.64 / speed, .19, .42)
    }
  }
  speak(name: keyof typeof neighborsBook, text: string) {
    if (!this.context || this.backgrounded) return
    const base = neighborsBook[name].pitch
    for (let index = 0; index < 5; index++) {
      const tone = base * (1 + text.charCodeAt(index % text.length) % 6 / 16)
      this.tone(tone, index * .109, .16, .086, 'triangle', index % 2 ? .91 : 1.13)
      this.tone(tone * 2, index * .109, .085, .034)
    }
  }
  firework(listener: Position, source: Position) {
    const bus = this.sfxBus
    if (!bus || this.backgrounded) return
    const range = Math.hypot(listener.x - source.x, listener.y - source.y, listener.z - source.z)
    const delay = range / 343, power = .155 / (1 + (range / 170) ** 2)
    // Stagger the low thump and quieter, longer reflections from the surrounding cliffs.
    for (const [lag, frequency, gain, tail] of [[0, 63, 1, .82], [.086, 84, .46, 1.05],
      [.24, 58, .35, 1.28], [.39, 71, .19, 1.5], [.57, 52, .09, 1.75]]) {
      this.tone(frequency, delay + lag, tail, power * gain, 'sine', 1.76, bus)
    }
  }
  cue(cue: Cue) {
    if (!this.context || this.backgrounded) return
    switch (cue) {
      case 'rally':
        this.breath(2040, 'bandpass', .067, .37)
        this.tone(346, 0, .182, .29, 'sine', 1.63)
        this.tone(754, 0, .091, .14, 'triangle')
        break
      case 'spin':
        this.breath(1900, 'bandpass', .33, .226)
        this.tone(612, 0, .31, .085, 'sine', .44)
        break
      case 'stamp':
        this.breath(940, 'bandpass', .085, .22)
        this.tone(168, .012, .14, .12, 'sine', 1.55, this.sfxBus)
        break
      case 'paper': this.breath(2700, 'bandpass', .24, .175); break
      case 'flute': {
        const frequency = pitch(10 + this.note++ % 5)
        this.breath(1260, 'bandpass', .48, .055)
        for (const partial of [1,2,3]) this.tone(frequency * partial, 0, 1.34, .157 / partial ** 2, 'sine', .965)
        break
      }
      default: {
        const notes = { pinecone: [7,10], glass: [10,14,17], ring: [7,10,12], fruit: [5,7,9,12,15] }[cue]
        notes.forEach((note, index) => this.pluck(note, index * .073, cue === 'pinecone' ? 'garden' : 'summit', this.master, 1.27))
      }
    }
  }
  perform(full: boolean) {
    if (!this.context || this.backgrounded || this.ensemble || this.openingBus) return
    const bus = this.ensemble = this.foregroundBus()
    if (full) this.pluck(12, .94, 'summit', bus)
    const start = full ? 1.45 : .36
    tune.slice(0, full ? tune.length : 12).forEach((degree, index) => {
      const delay = start + index * .55
      this.tone(pitch(degree), delay, 1.59, .143, 'sine', .96, bus)
      this.pluck(degree, delay + .04, 'summit', bus, .73)
      if (!full) return
      const chord = chords[Math.floor(index / 4) % chords.length]
      this.pluck(chord[index % 4], delay, 'garden', bus, 1.35)
      this.pluck(chord[(index + 2) % 4], delay + .275, 'harbor', bus)
      if (index % 4 === 0) for (const note of chord) this.tone(pitch(note - 5), delay, 3.8, .068, 'triangle', 1, bus)
    })
    if (full) for (const note of [0,3,7,10,15]) this.pluck(note, 12 + note * .035, 'summit', bus, 1.25)
  }
  end(all = false) {
    const bus = this.ensemble ?? this.openingBus
    const now = this.context?.currentTime ?? 0
    const until = !all && this.context?.state === 'running' ? now + .025 : undefined
    if (bus && until) {
      bus.gain.setValueAtTime(bus.gain.value, now)
      bus.gain.linearRampToValueAtTime(0, until)
    }
    if (all) {
      this.composer?.stopAll()
      if (!this.backgrounded) for (const stop of this.draining.keys()) stop()
      for (const stop of this.loops) stop()
      this.ambientAt.fill(0)
      this.foot = 0
    }
    for (const [stop, output] of this.voices) {
      if (all || output === bus) stop(until)
    }
    if (this.context && (this.ensemble || this.openingBus)) {
      this.music.gain.setTargetAtTime(musicLevel, this.context.currentTime, .42)
    }
    if (bus && ![...this.draining.values()].includes(bus)) bus.disconnect()
    this.ensemble = this.openingBus = undefined
  }
  background() {
    if (this.backgrounded || !this.context) return
    this.backgrounded = true
    this.end()
    if (this.context.state === 'running') {
      const now = this.context.currentTime
      this.ambientPaused = true
      this.ambientBus.gain.setTargetAtTime(0, now, .005)
      for (const stop of this.loops) stop(now + .025)
    }
    this.end(true)
    if (!this.draining.size) this.setBackground(true)
  }
}
