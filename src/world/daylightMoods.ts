import { Color, MathUtils, Matrix4, type Texture, Vector3 } from 'three'

export const MOODS = ['day', 'sunset', 'night'] as const
export type DaylightMood = typeof MOODS[number]
export const MOOD_NAMES = { day: '盛夏晴昼', sunset: '琥珀晚霞', night: '夏祭星宵' } as const

export const TRANSITION_SECONDS = 5
export const CYCLE_SECONDS = 18 * 60

// Linear RGB, in MOODS order. The first column matches the original shader
// literals. Light multipliers can exceed 1 before the gouache highlight rolloff.
const rgb = (r: number, g: number, b: number) => new Color(r, g, b)
const palette = {
  warmTint:       [rgb(1.11, 1.035, .895), rgb(1.26, .84, .48),   rgb(.52, .695, .97)],
  coolShadowTint: [rgb(.36, .60, .79),     rgb(.36, .42, .78),    rgb(.245, .395, .69)],
  shadowLift:     [rgb(.025, .073, .132),  rgb(.045, .052, .155), rgb(.032, .073, .17)],
  warmLift:       [rgb(.035, .024, .009),  rgb(.09, .036, .012), rgb(.038, .078, .155)],
  rimTint:        [rgb(.32, .29, .16),     rgb(.52, .23, .09),   rgb(.17, .32, .48)],
  hazeColor:      [rgb(.49, .81, .92),     rgb(.92, .47, .355),  rgb(.13, .275, .515)],
  skyTop:         [rgb(.04, .25, .72),     rgb(.145, .085, .40), rgb(.012, .027, .12)],
  skyMid:         [rgb(.064, .494, .90),   rgb(.925, .305, .26), rgb(.041, .107, .315)],
  skyHorizon:     [rgb(.67, .922, .99),    rgb(1, .675, .245),   rgb(.174, .36, .565)],
  sunTint:        [rgb(.36, .23, .10),     rgb(.68, .36, .085),  rgb(0, 0, 0)],
  seaShallow:     [rgb(.25, .93, .72),     rgb(.47, .66, .555),  rgb(.066, .435, .485)],
  seaMid:         [rgb(.018, .68, .62),    rgb(.195, .395, .48), rgb(.022, .22, .356)],
  seaDeep:        [rgb(.012, .32, .66),    rgb(.086, .13, .34),  rgb(.009, .064, .19)],
  seaHaze:        [rgb(.57, .86, .96),     rgb(.99, .56, .265),  rgb(.13, .295, .495)],
  foamTint:       [rgb(.94, 1, .96),       rgb(1, .815, .675),   rgb(.435, .815, .91)],
  glitterTint:    [rgb(.94, 1, .96),       rgb(1, .68, .165),    rgb(.64, .94, 1)],
  cloudShadow:    [rgb(.49, .71, .91),     rgb(.44, .235, .405), rgb(.06, .125, .295)],
  cloudDiffuse:   [rgb(.59, .815, .98),    rgb(.705, .415, .545), rgb(.135, .255, .485)],
  cloudBody:      [rgb(.935, .966, .945),  rgb(1, .655, .46),    rgb(.28, .455, .765)],
  cloudHighlight: [rgb(1, .992, .87),      rgb(1, .875, .625),   rgb(.425, .64, .905)],
  beamColor:      [rgb(1, .83, .29),       rgb(1, .53, .18),     rgb(.465, .79, 1)],
} as const

// Dusk runs from 0 to 1 with sunset at .5. Each group is an absolute
// intensity, so a window can light up before the rest of the street.
const ramps = {
  lanternGlow: [.12, .90],
  shojiGlow: [.10, .66],
  stoneLanternGlow: [.20, .73],
  ryokanGlow: [.29, .79],
  glassGlow: [.36, .84],
  lighthouseGlow: [.43, .89],
  fireflyGlow: [.47, .94],
  cloudButterflyGlow: [.59, 1],
  starAlpha: [.37, .97],
  moonGlow: [.52, 1],
} as const

const colors = Object.keys(palette) as (keyof typeof palette)[]
const glows = Object.keys(ramps) as (keyof typeof ramps)[]
export type DaylightState = Record<keyof typeof palette, Color> & Record<keyof typeof ramps, number> & {
  sunDirection: Vector3
  glitterStrength: number
  lanternTint: Color
  fireflyTint: Color
}
export type DaylightUniforms = { [K in keyof DaylightState]: { readonly value: DaylightState[K] } } & {
  seaReflection: { value: Texture | null }
  seaReflectionMatrix: { value: Matrix4 }
  seaReflectionStrength: { value: number }
}

const stops = { day: new Vector3(1, 0, 0), sunset: new Vector3(0, 1, 0), night: new Vector3(0, 0, 1) }
// Azimuth from +Z towards +X. The shadow camera follows the moon after dusk.
// Blending altitude (sin elevation) separately keeps it away from both poles
// and the horizon, even when a transition is interrupted.
const azimuth = new Vector3(Math.atan2(.55, .36), -1.23, -.34)
const altitude = new Vector3(.83 / Math.hypot(.55, .83, .36), .28, .64)
const next = (mood: DaylightMood) => MOODS[(MOODS.indexOf(mood) + 1) % MOODS.length]

function sample(weights: Vector3, state: DaylightState) {
  const { x: day, y: sunset, z: night } = weights
  const angle = weights.dot(azimuth), y = weights.dot(altitude)
  const radius = Math.sqrt(1 - y * y)
  state.sunDirection.set(radius * Math.sin(angle), y, radius * Math.cos(angle))
  for (const key of colors) {
    const [a, b, c] = palette[key]
    state[key].setRGB(a.r * day + b.r * sunset + c.r * night,
      a.g * day + b.g * sunset + c.g * night, a.b * day + b.b * sunset + c.b * night)
  }
  const dusk = .5 * sunset + night
  for (const key of glows) {
    const [start, end] = ramps[key]
    state[key] = MathUtils.smoothstep(dusk, start, end)
  }
  state.glitterStrength = sunset + .78 * night
}

/** One instance per world. Both state and uniforms are reusable live views.
 * Copy individual colors/vectors if keeping a historical sample. */
export class DaylightController {
  readonly state: DaylightState
  readonly uniforms: DaylightUniforms
  private readonly weights: Vector3
  private readonly from = new Vector3()
  private target: DaylightMood
  private elapsed = 0
  private duration = 0
  private mode: 'fixed' | 'auto' | 'paused' = 'fixed'

  constructor(initial: DaylightMood = 'day') {
    this.target = initial
    this.weights = stops[initial].clone()
    this.from.copy(this.weights)
    const state = { sunDirection: new Vector3(), lanternTint: rgb(1, .465, .09),
      fireflyTint: rgb(.22, .91, 1) } as DaylightState
    for (const key of colors) state[key] = new Color()
    sample(this.weights, state)
    this.state = state
    // Bind once, including scalar uniforms. No material traversal or per-frame allocation.
    const keys = Object.keys(state) as (keyof DaylightState)[]
    const lighting = Object.fromEntries(keys.map(key => [key, {
      get value() { return state[key] },
    }])) as Pick<DaylightUniforms, keyof DaylightState>
    // The sea already spreads this dictionary. Keep render targets out of
    // the interpolated state and save data, with one set of bindings per world.
    this.uniforms = {
      ...lighting, seaReflection: { value: null }, seaReflectionMatrix: { value: new Matrix4() },
      seaReflectionStrength: { value: 0 },
    }
  }

  reset(mood: DaylightMood = 'day', auto = false) {
    this.weights.copy(stops[mood])
    this.begin(mood, 0)
    this.mode = auto ? 'auto' : 'fixed'
    sample(this.weights, this.state)
  }

  snapshot() {
    return { from: this.from.toArray(), target: this.target, mode: this.mode, elapsed: this.elapsed, duration: this.duration }
  }

  restore(value: unknown) {
    if (!value || typeof value !== 'object') return false
    const { from, target, mode, elapsed, duration } = value as ReturnType<DaylightController['snapshot']>
    if (!MOODS.includes(target) || !['auto', 'fixed', 'paused'].includes(mode) ||
        !Array.isArray(from) || from.length !== 3 || !from.every(n => Number.isFinite(n) && n >= 0 && n <= 1) ||
        Math.abs(from[0] + from[1] + from[2] - 1) > 1e-8 ||
        ![0, TRANSITION_SECONDS, CYCLE_SECONDS / MOODS.length].includes(duration) ||
        !Number.isFinite(elapsed) || elapsed < 0 || elapsed > duration) return false
    this.from.fromArray(from)
    this.mode = mode
    this.target = target
    this.elapsed = elapsed
    this.duration = duration
    this.weights.lerpVectors(this.from, stops[target], duration ? MathUtils.smoothstep(elapsed, 0, duration) : 1)
    sample(this.weights, this.state)
    return true
  }

  get changing() { return this.auto || (this.mode === 'fixed' && this.elapsed < this.duration) }

  get auto() { return this.mode === 'auto' }

  /** Selected menu item, or the dominant mood during the natural cycle. */
  get mood(): DaylightMood {
    if (this.mode === 'fixed') return this.target
    const { x, y, z } = this.weights
    return x >= y && x >= z ? 'day' : y >= z ? 'sunset' : 'night'
  }

  private begin(mood: DaylightMood, duration: number) {
    this.from.copy(this.weights)
    this.target = mood
    this.elapsed = 0
    this.duration = duration
  }

  setMood(mood: DaylightMood) {
    if (this.mode === 'fixed' && this.target === mood) return
    this.mode = 'fixed'
    this.begin(mood, TRANSITION_SECONDS)
  }

  nextMood() {
    const mood = next(this.mood)
    this.setMood(mood)
    return mood
  }

  /** Pause/resume at the exact mix. Finish any pending manual fade before cycling. */
  setAuto(enabled: boolean) {
    if (enabled !== this.auto) this.mode = enabled ? 'auto' : 'paused'
  }

  /** Seconds of active play. Discard long tab-suspension gaps to avoid a visible cut. */
  step(dt: number): DaylightState {
    if (!Number.isFinite(dt) || dt <= 0 || this.mode === 'paused') return this.state
    if (this.elapsed >= this.duration) {
      if (!this.auto) return this.state
      this.begin(next(this.target), CYCLE_SECONDS / MOODS.length)
    }
    this.elapsed = Math.min(this.duration, this.elapsed + Math.min(dt, .1))
    const t = MathUtils.smoothstep(this.elapsed, 0, this.duration)
    this.weights.lerpVectors(this.from, stops[this.target], t)
    sample(this.weights, this.state)
    return this.state
  }
}

// Materials are cached across the scene, so keep their live uniform references stable.
export const daylight = new DaylightController()

// Optional fragment chunks. Insert after noiseGLSL in the respective materials.
// Feed the existing time uniform in seconds. Twinkling stays local to each star
// so the global night envelope and the light in the village remain steady.
export const daylightSkyGLSL = `
  uniform vec3 skyHorizon, skyMid, skyTop, sunDirection, sunTint;
  uniform float starAlpha, moonGlow;
  vec3 daylightSky(vec3 ray, float seconds) {
    float high=max(ray.y,0.);
    vec3 color=mix(skyHorizon,skyMid,smoothstep(-.08,.36,high));
    color=mix(color,skyTop,smoothstep(.28,.84,high));
    // A bounded dome mapping avoids the radial stretch of a plane at the horizon.
    vec2 uv=ray.xz/(.72+high) + vec2(.89,-.45) * seconds * 0.008;
    vec2 downwind=mat2(.94,.342,-.342,.94)*uv;
    vec2 crosswind=mat2(.866,-.5,.5,.866)*uv;
    float streak=.58*wash(downwind*vec2(2.3,5.6))+.42*wash(crosswind*vec2(3.1,7.2)+13.);
    color+=.105*(1.-.86*starAlpha)*smoothstep(.42,.85,streak)*smoothstep(.07,.42,high);
    color+=sunTint*pow(max(dot(ray,sunDirection),0.),12.);
    if(starAlpha>0. && high>0.) {
      vec2 grid=ray.xz/(1.+high)*84.;
      vec2 cell=floor(grid);
      float seed=hash21(cell);
      vec2 center=.18+.64*vec2(hash21(cell+7.),hash21(cell+19.));
      float dotSize=mix(.045,.11,hash21(cell+33.));
      float star=1.-smoothstep(0.,dotSize,length(fract(grid)-center));
      star*=step(.885,seed)*(.8+.2*sin(seconds*(1.1+seed)+seed*350.));
      color+=vec3(.82,.925,1.)*star*starAlpha*smoothstep(.04,.3,high);
    }
    float d=length(ray-sunDirection);
    float dusk=smoothstep(.39,.66,sunTint.r);
    color+=vec3(.42,.39,.18)*dusk*exp(-17.*d);
    color=mix(color,vec3(1.,.95,.63),dusk*(1.-smoothstep(.048,.052,d)));
    color+=vec3(.25,.46,.7)*moonGlow*exp(-12.*d);
    return mix(color,vec3(.94,.99,1.),moonGlow*(1.-smoothstep(.043,.047,d)));
  }`

// Keep the existing wake, shoals and foam masks. The reflected path follows
// the horizontal bearing of the key light, leaving nearby foam untinted.
export const daylightSeaGLSL = `
  uniform vec3 seaShallow, seaMid, seaDeep, seaHaze, foamTint, glitterTint, sunDirection;
  uniform vec3 skyHorizon, skyMid, skyTop;
  uniform float glitterStrength, seaReflectionStrength;
  uniform mat4 seaReflectionMatrix;
  uniform sampler2D seaReflection;
  vec3 daylightSeaBase(float shoal) {
    vec3 water=mix(seaShallow,seaMid,smoothstep(0.,8.,shoal));
    return mix(water,seaDeep,smoothstep(5.,28.,shoal));
  }
  vec3 daylightSeaSurfaceReflect(vec3 water, vec3 offset, float foam, float wave, float ripple, float flash,
                                 vec3 waterNormal, vec3 reflectedColor, float hasReflection) {
    vec3 viewDir = -offset / max(length(offset), .001);
    float fresnel = clamp(0.08 + 0.78 * pow(1.0 - clamp(dot(waterNormal, viewDir), 0.0, 1.0), 3.6), 0.0, 0.84);
    float high = max(0.0, reflect(-viewDir, waterNormal).y);
    vec3 sky = mix(skyHorizon, skyMid, smoothstep(-.08, .36, high));
    sky = mix(sky, skyTop, smoothstep(.28, .84, high));
    vec3 reflection = mix(sky, reflectedColor, .88 * clamp(hasReflection, 0.0, 1.0));
    water = mix(water, reflection, fresnel);
    float dist=length(offset.xz);
    float facing=max(0.,dot(offset.xz/max(.001,dist),normalize(sunDirection.xz)));
    float path=glitterStrength*pow(facing,38.);
    float fleck=smoothstep(.77-.22*path,.91-.18*path,wave*.55+ripple*.45);
    float glint=(.8*fleck+.82*flash)*(1.-smoothstep(55.,165.,length(offset)));
    water=mix(water,glitterTint,clamp(glint*(1.-.65*glitterStrength+1.25*path),0.,1.));
    water=mix(water,foamTint,clamp(foam,0.,1.));
    return mix(water,seaHaze,smoothstep(62.,470.,dist));
  }
  vec3 daylightSeaSurface(vec3 water, vec3 offset, float foam, float wave, float ripple, float flash) {
    vec3 waterNormal = normalize(vec3((wave - .5) * .18, 1., (ripple - .5) * .14));
    vec4 clip = seaReflectionMatrix * vec4(cameraPosition + offset, 1.);
    vec2 uv = clip.xy / max(clip.w, .001) * .5 + .5;
    uv += waterNormal.xz * vec2(.045, .095);
    vec2 border = min(uv, 1.0 - uv);
    float weight = seaReflectionStrength * step(.001, clip.w) * smoothstep(0., .024, min(border.x, border.y));
    vec3 reflectedColor = weight > 0.0 ? textureLod(seaReflection, uv, 0.0).rgb : vec3(0.0);
    return daylightSeaSurfaceReflect(water, offset, foam, wave, ripple, flash, waterNormal, reflectedColor, weight);
  }`
