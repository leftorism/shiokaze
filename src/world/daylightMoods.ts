import { SKY_ISLANDS_V3, SKY_KOI_ORBITS, sampleSkyKoiPose } from '../game/v30Contracts'
import { Color, MathUtils, Matrix4, type Texture, Vector2, Vector3, Vector4 } from 'three'
import { CLOUD_THERMAL_ORBITS, cloudThermalPosition } from '../game/v25Contracts'

export const MOODS = ['day', 'sunset', 'night', 'dawn'] as const
export type DaylightMood = typeof MOODS[number]
export const MOOD_NAMES = { day: '盛夏晴昼', sunset: '琥珀晚霞', night: '夏祭星宵', dawn: '朝雾清晓' } as const

export const TRANSITION_SECONDS = 5
export const CYCLE_SECONDS = 18 * 60

// Linear RGB in MOODS order. Light multipliers can exceed 1 before the gouache highlight rolloff.
const rgb = (r: number, g: number, b: number) => new Color(r, g, b)
const palette = {
  warmTint:       [rgb(1.11, 1.035, .895), rgb(1.26, .84, .48),   rgb(.41, .545, .98),  rgb(1.16, .98, .86)],
  coolShadowTint: [rgb(.36, .60, .79),     rgb(.36, .42, .78),    rgb(.205, .37, .84),  rgb(.42, .64, .84)],
  shadowLift:     [rgb(.025, .073, .132),  rgb(.045, .052, .155), rgb(.023, .063, .235), rgb(.074, .096, .18)],
  warmLift:       [rgb(.035, .024, .009),  rgb(.09, .036, .012), rgb(.023, .049, .17),  rgb(.068, .035, .025)],
  rimTint:        [rgb(.32, .29, .16),     rgb(.52, .23, .09),   rgb(.125, .26, .55),   rgb(.51, .32, .24)],
  hazeColor:      [rgb(.44, .79, .96),     rgb(.92, .47, .355),  rgb(.068, .131, .397), rgb(.65, .81, .9)],
  skyTop:         [rgb(.04, .25, .72),     rgb(.145, .085, .40), rgb(.008, .012, .084), rgb(.12, .34, .74)],
  skyMid:         [rgb(.064, .494, .90),   rgb(.925, .305, .26), rgb(.026, .06, .277),  rgb(.42, .68, .92)],
  skyHorizon:     [rgb(.67, .922, .99),    rgb(1, .675, .245),   rgb(.127, .225, .533), rgb(.98, .84, .76)],
  sunTint:        [rgb(.36, .23, .10),     rgb(.68, .36, .085),  rgb(0, 0, 0),          rgb(.56, .31, .2)],
  seaShallow:     [rgb(.25, .93, .72),     rgb(.47, .66, .555),  rgb(.066, .435, .485), rgb(.53, .9, .79)],
  seaMid:         [rgb(.018, .68, .62),    rgb(.195, .395, .48), rgb(.016, .138, .336), rgb(.18, .62, .61)],
  seaDeep:        [rgb(.012, .32, .66),    rgb(.086, .13, .34),  rgb(.006, .031, .169), rgb(.084, .36, .49)],
  seaHaze:        [rgb(.57, .86, .96),     rgb(.99, .56, .265),  rgb(.073, .157, .42),  rgb(.79, .85, .81)],
  foamTint:       [rgb(.94, 1, .96),       rgb(1, .815, .675),   rgb(.435, .815, .91),  rgb(.99, .96, .87)],
  glitterTint:    [rgb(.94, 1, .96),       rgb(1, .68, .165),    rgb(.64, .94, 1),      rgb(1, .86, .72)],
  cloudShadow:    [rgb(.49, .71, .91),     rgb(.68, .414, .357), rgb(.06, .125, .295),  rgb(.44, .56, .77)],
  cloudDiffuse:   [rgb(.59, .815, .98),    rgb(.92, .592, .485), rgb(.135, .255, .485), rgb(.64, .73, .86)],
  cloudBody:      [rgb(.935, .966, .945),  rgb(1, .655, .46),    rgb(.28, .455, .765),  rgb(.96, .83, .79)],
  cloudHighlight: [rgb(1, .992, .87),      rgb(1, .875, .625),   rgb(.425, .64, .905),  rgb(1, .95, .86)],
  beamColor:      [rgb(1, .83, .29),       rgb(1, .53, .18),     rgb(.465, .79, 1),     rgb(1, .81, .65)],
} as const

// Dusk runs from 0 to 1 with sunset at .5. Each group is an absolute
// intensity, so a window can light up before the rest of the street.
const ramps = {
  lanternGlow: [.12, .90],
  shojiGlow: [.10, .66],
  stoneLanternGlow: [.20, .73],
  ryokanGlow: [.29, .79],
  glassGlow: [.36, .84],
  lighthouseGlow: [.38, .76],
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
  dawnMist: number
  lanternTint: Color
  fireflyTint: Color
}
export type DaylightUniforms = { [K in keyof DaylightState]: { readonly value: DaylightState[K] } } & {
  thermalCenters: { value: Vector2[] }
  koiShadows: { value: Vector4[] }
  seaReflection: { value: Texture | null }
  seaReflectionMatrix: { value: Matrix4 }
  seaReflectionStrength: { value: number }
}

const stops = {
  day: new Vector4(1, 0, 0, 0), sunset: new Vector4(0, 1, 0, 0),
  night: new Vector4(0, 0, 1, 0), dawn: new Vector4(0, 0, 0, 1),
}
// Azimuth from +Z towards +X. The shadow camera follows the moon after dusk.
// Blending altitude (sin elevation) separately keeps it away from both poles
// and the horizon, even when a transition is interrupted.
const azimuth = new Vector4(Math.atan2(.55, .36), -1.23, -.34, 1.18)
const altitude = new Vector4(.83 / Math.hypot(.55, .83, .36), .28, .64, .31)
const next = (mood: DaylightMood) => MOODS[(MOODS.indexOf(mood) + 1) % MOODS.length]

function sample(weights: Vector4, state: DaylightState) {
  const { x: day, y: sunset, z: night, w: dawn } = weights
  const angle = weights.dot(azimuth), y = weights.dot(altitude)
  const radius = Math.sqrt(1 - y * y)
  state.sunDirection.set(radius * Math.sin(angle), y, radius * Math.cos(angle))
  for (const key of colors) {
    const [a, b, c, d] = palette[key]
    state[key].setRGB(a.r * day + b.r * sunset + c.r * night + d.r * dawn,
      a.g * day + b.g * sunset + c.g * night + d.g * dawn,
      a.b * day + b.b * sunset + c.b * night + d.b * dawn)
  }
  const dusk = .5 * sunset + night
  for (const key of glows) {
    const [start, end] = ramps[key]
    state[key] = MathUtils.smoothstep(dusk, start, end)
  }
  state.glitterStrength = sunset + .78 * night + .31 * dawn
  state.dawnMist = dawn
}

/** One instance per world. Both state and uniforms are reusable live views.
 * Copy individual colors/vectors if keeping a historical sample. */
export class DaylightController {
  readonly state: DaylightState
  readonly uniforms: DaylightUniforms
  private readonly weights: Vector4
  private readonly from = new Vector4()
  private target: DaylightMood
  private elapsed = 0
  private duration = 0
  private mode: 'fixed' | 'auto' | 'paused' = 'fixed'

  constructor(initial: DaylightMood = 'day') {
    this.target = initial
    this.weights = stops[initial].clone()
    this.from.copy(this.weights)
    const state = { sunDirection: new Vector3(), lanternTint: rgb(1, .385, .066),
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
      koiShadows: { value: SKY_KOI_ORBITS.map(()=>new Vector4()) },
      ...lighting, thermalCenters: { value: CLOUD_THERMAL_ORBITS.map(() => new Vector2()) },
      seaReflection: { value: null }, seaReflectionMatrix: { value: new Matrix4() }, seaReflectionStrength: { value: 0 },
    }
    this.updateThermalCenters(0)
  }

  // Shared by the plumes and all three colour passes, including off-camera columns.
  updateThermalCenters(seconds: number) {
    const centers = this.uniforms.thermalCenters.value
    for (let i = 0; i < centers.length; i++) {
      const { x, z } = cloudThermalPosition(CLOUD_THERMAL_ORBITS[i], seconds)
      centers[i].set(x, z)
    }
    SKY_KOI_ORBITS.forEach((orbit,i)=>{
      const p=sampleSkyKoiPose(orbit,seconds)
      this.uniforms.koiShadows.value[i].set(p.x,p.z,Math.sin(p.yaw),-Math.cos(p.yaw))
    })
    return centers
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
    const { from, target, mode, elapsed, duration } = value as
      Omit<ReturnType<DaylightController['snapshot']>, 'from'> & { from: number[] }
    if (!MOODS.includes(target) || !['auto', 'fixed', 'paused'].includes(mode) ||
        !Array.isArray(from) || (from.length !== 3 && from.length !== 4) ||
        ![0, TRANSITION_SECONDS, CYCLE_SECONDS / MOODS.length, CYCLE_SECONDS / 3].includes(duration) ||
        !Number.isFinite(elapsed) || elapsed < 0 || elapsed > duration) return false
    // Finish a legacy 360 s leg at its original pace, even after re-saving mid-fade.
    const weights = from.length === 3 ? [...from, 0] : [...from]
    if (!weights.every(n => Number.isFinite(n) && n >= 0 && n <= 1) ||
        Math.abs(weights.reduce((sum, n) => sum + n, 0) - 1) > 1e-8) return false
    this.from.fromArray(weights)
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
    const { x, y, z, w } = this.weights
    const strongest = Math.max(x, y, z, w)
    return x === strongest ? 'day' : y === strongest ? 'sunset' : z === strongest ? 'night' : 'dawn'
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
  // On the same stereographic dome as the small stars. The two short rays
  // soften into a pinprick instead of aliasing into long screen-space lines.
  float summerStar(vec2 delta, float beat) {
    vec2 q = abs(delta);
    float core = 1. - smoothstep(.025,.21,length(q));
    float crossRay = (1. - smoothstep(.01,.065,min(q.x,q.y))) *
                     (1. - smoothstep(.07,.59,max(q.x,q.y)));
    return (core + .61 * crossRay) * (.86 + .14 * sin(beat));
  }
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
    // At the summit the nearby three-dimensional banks merge into two
    // successively paler layers at infinity. Sample the unit circle so
    // there is no north-facing seam as the camera turns through 360°.
    float highSea = smoothstep(438.,461.,cameraPosition.y);
    if (highSea>0. && ray.y<.19) {
      vec2 bearing = ray.xz * 5.6 + vec2(seconds*.012,seconds*.005);
      float swell = wash(bearing) * .081 + wash(bearing*2.4) * .044;
      float wisp = wash(bearing*5.2+ray.y*14.)*.022 + wash(bearing*11.2)*.009;
      float farRim = swell + wisp + .019;
      float nearRim = .025 + .056*wash(bearing*1.81+6.4) + .74*wisp;
      vec3 gold = mix(vec3(1.,.77,.45),vec3(.29,.4,.58),moonGlow);
      vec3 pearl = mix(vec3(1.,.96,.82),vec3(.38,.48,.64),moonGlow);
      vec3 shadow = mix(vec3(.58,.49,.5),vec3(.075,.09,.21),moonGlow);
      vec3 distant = mix(gold,pearl,smoothstep(farRim-.063,farRim,ray.y));
      color=mix(color,distant,highSea*.62*(1.-smoothstep(farRim-.007,farRim+.006,ray.y)));
      vec3 bank=mix(shadow,pearl,smoothstep(nearRim-.049,nearRim,ray.y));
      color=mix(color,bank,highSea*.82*(1.-smoothstep(nearRim-.004,nearRim+.004,ray.y)));
    }
    color+=sunTint*pow(max(dot(ray,sunDirection),0.),12.);
    if(starAlpha>0. && high>0.) {
      vec2 grid=ray.xz/(1.+high)*84.;
      vec2 cell=floor(grid);
      float seed=hash21(cell);
      vec2 center=.18+.64*vec2(hash21(cell+7.),hash21(cell+19.));
      float dotSize=mix(.045,.11,hash21(cell+33.));
      float star=1.-smoothstep(0.,dotSize,length(fract(grid)-center));
      star*=step(.885,seed)*(.8+.2*sin(seconds*(1.1+seed)+seed*350.));
      float night = starAlpha * smoothstep(.04,.3,high);
      color+=vec3(.82,.925,1.)*star*night;
      if (starAlpha > .1) {
        // A tilted great circle, fixed to the sky rather than the drifting cirrus.
        float lane = dot(ray, vec3(.71,.43,-.556));
        float dust = .62 * wash(grid*.16) + .38 * wash(grid*.47 + 8.);
        float milkyWay = 1. - smoothstep(.018,.29,abs(lane + .12 * (dust - .5)));
        float rift = smoothstep(.006,.057,abs(lane - .065 * (dust - .4)));
        vec3 nebula = mix(vec3(.033,.064,.146),vec3(.16,.093,.19),dust);
        float triangle = summerStar(grid-vec2(1.8,29.3),seconds*1.4)
                       + summerStar(grid-vec2(-23.5,49.1),seconds*1.7+2.)
                       + summerStar(grid-vec2(-13.1,16.8),seconds*1.1+5.);
        color += (nebula * milkyWay * (.24 + .76*rift) * dust + vec3(.83,.94,1.) * triangle)
                 * night * smoothstep(.1,.38,starAlpha);
      }
    }
    float d=length(ray-sunDirection);
    float dusk=smoothstep(.39,.66,sunTint.r);
    color+=vec3(.42,.39,.18)*dusk*exp(-17.*d);
    color=mix(color,vec3(1.,.95,.63),dusk*(1.-smoothstep(.048,.052,d)));
    color+=vec3(.25,.46,.7)*moonGlow*exp(-12.*d);
    return mix(color,vec3(.94,.99,1.),moonGlow*(1.-smoothstep(.043,.047,d)));
  }`

// Keep the broad v25 drift. Within a column's neighbourhood replace even a
// fully overcast background with a sunlit opening and a three-lobed shadow.
export const cloudShadowGLSL = `
  uniform vec4 koiShadows[2];
  float floatingShadow(vec2 p,float clockTime) {
    float s=0.;
    if(abs(p.x)<440. && p.y<360. && p.y> -1050.) {
      vec2 wind=vec2(sin(clockTime*.18),cos(clockTime*.13))*5.;
      ${SKY_ISLANDS_V3.map(isle=>
        `s=max(s, .84*(1.-smoothstep(${(isle.radius*.5).toFixed(1)},${(isle.radius*1.5).toFixed(1)},length(p-vec2(${isle.x}.,${isle.z}.)-wind))));`).join('\n      ')}
    }
    for(int i=0;i<2;i++){
      vec4 fish=koiShadows[i];
      vec2 d=p-fish.xy;
      vec2 q=vec2(dot(d,fish.zw),dot(d,vec2(-fish.w,fish.z)));
      q.y+=sin(clockTime*2.+q.x*.25)*smoothstep(0.,12.,-q.x)*2.;
      float body=length(q/vec2(11.,4.3));
      float fin=length(vec2((q.x+11.)*.34,abs(q.y)*.33-.62));
      s=max(s,1.-smoothstep(.42,1.42,min(body,fin)));
    }
    return s;
  }
  uniform vec2 thermalCenters[${CLOUD_THERMAL_ORBITS.length}];
  vec2 closerColumn(vec2 a, vec2 b, vec2 center) {
    if (abs(center.x+26.) < 25. && center.y > 548. && center.y < 858.) return a;
    return dot(a,a) < dot(b,b) ? a : b;
  }
  float cloudShadowAt(vec2 point, float seconds) {
    if (moonGlow >= 1.) return 0.;
    float u = (point.x + seconds * 2.6) * .0095;
    float v = (point.y - seconds * 1.4) * .0095;
    float w1 = sin(u * 1.7 + cos(v * 1.3)) * .5 + .5;
    float w2 = cos(u * .9 - v * 1.6 + sin(u + v) * .7) * .5 + .5;
    float shade = smoothstep(.58, .80, w1 * .58 + w2 * .42);
    vec2 delta = (abs(thermalCenters[0].x+26.) < 25. && thermalCenters[0].y > 548. && thermalCenters[0].y < 858.) ? vec2(1e4) : (point - thermalCenters[0]);
    ${CLOUD_THERMAL_ORBITS.slice(1).map((_, i) =>
      `delta = closerColumn(delta, point - thermalCenters[${i + 1}], thermalCenters[${i + 1}]);`).join('\n    ')}
    float d2 = dot(delta, delta);
    if (d2 < 48. * 48.) {
      vec2 sunward = normalize(sunDirection.xz);
      vec2 q = vec2(dot(delta, sunward) + 18., dot(delta, vec2(-sunward.y, sunward.x)));
      float core = length(q * vec2(1., .81));
      float lobe = min(length(q - vec2(-2., 13.)) + 4., length(q - vec2(1., -11.)) + 5.);
      float cumulus = 1. - smoothstep(8., 18., min(core, lobe));
      shade = mix(cumulus, shade, smoothstep(29. * 29., 48. * 48., d2));
    }
    return shade * (1. - smoothstep(.5, 1., moonGlow));
  }`

// Keep the existing wake, shoals and foam masks. The reflected path follows
// the horizontal bearing of the key light, leaving nearby foam untinted.
export const daylightSeaGLSL = `
  uniform vec3 seaShallow, seaMid, seaDeep, seaHaze, foamTint, glitterTint, sunDirection;
  uniform vec3 skyHorizon, skyMid, skyTop;
  uniform float glitterStrength, seaReflectionStrength, moonGlow, dawnMist;
  ${cloudShadowGLSL}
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
    float shade = max(cloudShadowAt(cameraPosition.xz + offset.xz, time), floatingShadow(cameraPosition.xz+offset.xz,time));
    water *= mix(vec3(1.), vec3(.58, .77, .92), shade);
    // Retain the shadow cue at grazing angles where the sky fills most of the water.
    reflection *= mix(vec3(1.), vec3(.78, .87, .96), shade);
    water = mix(water, reflection, fresnel);
    float dist=length(offset.xz);
    float facing=max(0.,dot(offset.xz/max(.001,dist),normalize(sunDirection.xz)));
    float path=glitterStrength*pow(facing,38.);
    float fleck=smoothstep(.77-.22*path,.91-.18*path,wave*.55+ripple*.45);
    float glint=(.8*fleck+.82*flash)*(1.-.72*shade)*(1.-smoothstep(55.,165.,length(offset)));
    water=mix(water,glitterTint,clamp(glint*(1.-.65*glitterStrength+1.25*path),0.,1.));
    water=mix(water,foamTint,clamp(foam,0.,1.));
    float altitude=smoothstep(168.,460.,cameraPosition.y);
    float haze=smoothstep(mix(150.,600.,altitude),mix(2600.,5600.,altitude),dist);
    // Only the square's axis-aligned edges are nearer than the high fog horizon.
    float edge=max(abs(offset.x),abs(offset.z));
    return mix(water,seaHaze,max(haze,smoothstep(4600.,5000.,edge)));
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
