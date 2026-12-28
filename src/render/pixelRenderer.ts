import * as THREE from 'three'
import { noRoof, type RoofBounds } from '../world/archipelagoV2'
import { daylight } from '../world/daylightMoods'

export const styles = [
  { name: '吉卜力水粉原画', scale: 1 }, { name: '绘本微像素', scale: 2 }, { name: '复古脆像素', scale: 3.5 },
]
export const time = { value: 0 }
export const breeze = { value: new THREE.Vector2() }
export const mist = { value: 0 }
// Shared with the sea shader via the existing daylight uniform bindings.
// The matrix maps world coordinates to mirror clip space (before the UV bias).
export const { seaReflection, seaReflectionMatrix, seaReflectionStrength } = daylight.uniforms
const reflectionClip = { value: 0 }
export const MAX_BASE_PIXELS = 2_073_600
export function renderSize(width: number, height: number, dpr: number, style: number) {
  const effectiveDpr = Math.min(dpr, Math.sqrt(MAX_BASE_PIXELS / (width * height))) / styles[style].scale
  const columns = Math.max(1, Math.floor(width * effectiveDpr))
  const rows = Math.max(1, Math.floor(height * effectiveDpr))
  return { width: columns, height: rows }
}
const sun = new THREE.Vector3(.55, .83, .36).normalize()
const shadowMap = { value: null as THREE.DepthTexture | null }
const lightSpace = { value: new THREE.Matrix4() }
const standingRoof = { value: new THREE.Vector4(...noRoof) }
const playerFootY = { value: 0 }
const subject = { value: new THREE.Vector3() }

// Each 16px slot repeats its 8px study twice, including the same half-period
// guard on all four sides as the 512px production slots.
function createFallbackGouacheAtlas() {
  const bytes = new Uint8Array(64 * 32 * 4)
  for (let y = 0; y < 32; y++) for (let x = 0; x < 64; x++) {
    const tile = (y >> 4) * 4 + (x >> 4)
    const u = (x % 8) * Math.PI / 4, v = (y % 8) * Math.PI / 4
    const stroke = Math.sin(u + tile + 2 * Math.cos(v)) * Math.cos(v * 2 - u)
    const dry = Math.sin((tile % 3 + 1) * u + 3 * v + tile)
    const value = Math.round(243 + 8 * stroke + 4 * dry)
    bytes.set([value, value, value - 2, 255], (y * 64 + x) * 4)
  }
  return prepareAtlas(new THREE.DataTexture(bytes, 64, 32))
}

function prepareAtlas(texture: THREE.Texture) {
  // The PNG stores linear pigment multipliers in top-to-bottom row order.
  texture.colorSpace = THREE.NoColorSpace
  texture.flipY = false
  texture.wrapS = texture.wrapT = THREE.ClampToEdgeWrapping
  texture.minFilter = THREE.LinearMipmapLinearFilter
  texture.magFilter = THREE.LinearFilter
  texture.generateMipmaps = true
  texture.needsUpdate = true
  return texture
}
const fallbackAtlas = createFallbackGouacheAtlas()
const gouacheAtlas = { value: fallbackAtlas }
export function setGouacheAtlas(texture: THREE.Texture = fallbackAtlas) {
  gouacheAtlas.value = texture === fallbackAtlas ? fallbackAtlas : prepareAtlas(texture)
}

export const noiseGLSL = `
  float hash21(vec2 point){
    vec3 cell=fract(vec3(point.xyx)*vec3(.1031,.1030,.0973));
    cell+=dot(cell,cell.yzx+33.33);
    return fract((cell.x+cell.y)*cell.z);
  }
  float wash(vec2 point){
    vec2 base=floor(point), offset=fract(point);
    offset=offset*offset*(3.-2.*offset);
    return mix(mix(hash21(base),hash21(base+vec2(1,0)),offset.x),
      mix(hash21(base+vec2(0,1)),hash21(base+1.),offset.x),offset.y);
  }`

// One displacement function for the colour and depth passes. The root mask
// must be evaluated in mesh space, even on a tree high up the mountain.
const windGLSL = `
  uniform float swayStart, swayHeight;
  void applyWind(inout vec3 world, float rawLocalY) {
    // Older meadow batches specialize this default expression for 54 cm daisies.
    float windMask = sway * smoothstep(0.65, 4.8, rawLocalY);
    if (swayStart != 0.65 || swayHeight != 4.8)
      windMask = sway * smoothstep(swayStart, swayHeight, rawLocalY);
    world.xz += windMask * .24 * breeze * sin(world.y*.58 + time*1.7 + world.x*.28 + world.z*.21);
  }`

const windRange = () => ({ swayHeight: { value: 4.8 }, swayStart: { value: 0.65 } })

export function swayDepthMaterial() {
  return new THREE.ShaderMaterial({
    side: THREE.DoubleSide, colorWrite: false,
    uniforms: { time, breeze, sway: { value: 1 }, ...windRange() },
    vertexShader: `
      uniform float time, sway;
      uniform vec2 breeze;
      ${windGLSL}
      void main() {
        float rawLocalY = position.y;
        vec4 local = vec4(position, 1.);
        #ifdef USE_INSTANCING
          local = instanceMatrix * local;
        #endif
        vec3 world = (modelMatrix * local).xyz;
        applyWind(world, rawLocalY);
        gl_Position = projectionMatrix * viewMatrix * vec4(world, 1.);
      }`,
    fragmentShader: 'void main(){ gl_FragColor = vec4(1.); }',
  })
}

const materials = new Map<string, THREE.ShaderMaterial>()
export function gouache(tint: number, kind: 'solid' | 'land' | 'leaves' | 'cloud' | 'painted' = 'solid',
  occluder = kind === 'leaves', groundBlend = false) {
  const key = `${tint}-${kind}-${occluder}-${groundBlend}`
  const cached = materials.get(key)
  if (cached) return cached
  const useAtlas = kind === 'painted' || kind === 'leaves' || kind === 'land'
  const material = new THREE.ShaderMaterial({
    vertexColors: kind === 'land' || kind === 'painted',
    side: kind === 'painted' ? THREE.DoubleSide : THREE.FrontSide,
    defines: {
      ...(occluder && { CAMERA_OCCLUDER: 1 }),
      ...(useAtlas && { USE_GOUACHE_ATLAS: 1 }),
      ...(kind === 'land' && { LAND_GOUACHE: 1 }),
      ...(kind === 'leaves' && { LEAF_LIGHTING: 1 }),
      ...(groundBlend && { GROUND_BLEND: 1 }),
    },
    uniforms: { ...daylight.uniforms, time, mist, breeze, shadowMap, lightSpace, subject, playerFootY, standingRoof, reflectionClip,
      sun: { value: sun }, tint: { value: new THREE.Color(tint) }, ...windRange(),
      ...(useAtlas && { gouacheAtlas }),
      sway: { value: kind === 'leaves' ? 1 : 0 }, cloud: { value: kind === 'cloud' ? 1 : 0 } },
    vertexShader: `
      uniform float time, sway, cloud, glitterStrength, moonGlow;
      uniform vec2 breeze;
      uniform vec3 tint;
      varying vec3 world, pigment, norm;
      #if defined(USE_GOUACHE_ATLAS) && !defined(LAND_GOUACHE)
        varying vec2 vAtlasUv;
        #ifdef USE_INSTANCING
          attribute float floraRoot;
        #endif
      #endif
      #if defined(GROUND_BLEND) || (defined(USE_GOUACHE_ATLAS) && !defined(LAND_GOUACHE))
        attribute vec3 instanceGround;
        varying vec3 vGround;
        varying float vRawLocalY;
      #endif
      #include <skinning_pars_vertex>
      #include <morphtarget_pars_vertex>
      ${windGLSL}
      void main(){
        float rawLocalY = position.y;
        #if defined(USE_GOUACHE_ATLAS) && !defined(LAND_GOUACHE)
          vAtlasUv = uv;
        #endif
        #if defined(GROUND_BLEND) || (defined(USE_GOUACHE_ATLAS) && !defined(LAND_GOUACHE))
          vGround = instanceGround;
          #ifdef GROUND_BLEND
            vRawLocalY = rawLocalY;
          #else
            // An explicit ground sample also opts in meshes without floraRoot.
            vRawLocalY = dot(instanceGround, instanceGround) > 0.001 ? rawLocalY : 1.0;
            #ifdef USE_INSTANCING
              if (floraRoot > .5) vRawLocalY = rawLocalY;
            #endif
          #endif
        #endif
        #include <morphinstance_vertex>
        #include <beginnormal_vertex>
        #include <morphnormal_vertex>
        #ifdef USE_SKINNING
          #include <skinbase_vertex>
          #include <skinnormal_vertex>
        #endif
        #include <begin_vertex>
        #include <morphtarget_vertex>
        #ifdef USE_SKINNING
          #include <skinning_vertex>
        #endif
        vec4 local = vec4(transformed, 1.);
        vec3 normalObject = objectNormal;
        pigment=tint;
        #ifdef USE_INSTANCING
          local=instanceMatrix*local;
          normalObject=mat3(instanceMatrix)*(normalObject/vec3(dot(instanceMatrix[0].xyz,instanceMatrix[0].xyz),dot(instanceMatrix[1].xyz,instanceMatrix[1].xyz),dot(instanceMatrix[2].xyz,instanceMatrix[2].xyz)));
        #endif
        #ifdef USE_INSTANCING_COLOR
          #if defined(USE_GOUACHE_ATLAS) && !defined(LAND_GOUACHE)
            float tileId = floor(vAtlasUv.x / 32.0);
            bool woody = abs(tileId - 4.0) < 0.5 || abs(tileId - 2.0) < 0.5;
            pigment *= mix(vec3(1.0), instanceColor, woody ? 0.20 : 1.0);
          #else
            pigment*=instanceColor;
          #endif
        #endif
        #if defined(USE_COLOR) || defined(USE_COLOR_ALPHA)
          pigment*=color.rgb;
        #endif
        world=(modelMatrix*local).xyz;
        if(cloud>.5) world.y*=1.-.22*glitterStrength-.14*moonGlow;
        applyWind(world, rawLocalY);
        norm=normalize(vec3(vec4(normalMatrix*normalObject,0.)*viewMatrix));
        gl_Position=projectionMatrix*viewMatrix*vec4(world,1.);
      }`,
    fragmentShader: `
      uniform vec4 standingRoof;
      uniform mat4 lightSpace;
      uniform sampler2D shadowMap;
      uniform vec3 sun, subject, warmTint, coolShadowTint, shadowLift, warmLift;
      uniform vec3 rimTint, hazeColor, cloudShadow, cloudHighlight;
      uniform float mist, cloud, moonGlow, playerFootY, reflectionClip;
      varying vec3 world, pigment, norm;
      ${noiseGLSL}
      #if defined(GROUND_BLEND) || (defined(USE_GOUACHE_ATLAS) && !defined(LAND_GOUACHE))
        varying vec3 vGround;
        varying float vRawLocalY;
      #endif
      #ifdef USE_GOUACHE_ATLAS
        uniform sampler2D gouacheAtlas;
        vec3 sampleBrush(float tileId, vec2 localUv, float coverage) {
          float col = mod(tileId, 4.0);
          float row = floor(tileId / 4.0);
          vec2 slotOrigin = vec2(col * 0.25, row * 0.5);
          vec2 slotScale = vec2(0.25, 0.5);
          vec2 wrapped = fract(localUv);
          vec2 atlasUv = slotOrigin + (0.25 + 0.5 * wrapped) * slotScale;
          // Differentiate the continuous coordinates across every repeat.
          vec2 dUx = dFdx(localUv) * 0.5 * slotScale;
          vec2 dUy = dFdy(localUv) * 0.5 * slotScale;
          // Keep derivatives outside divergent branches. Skip unused axes and
          // distant fibres without making the remaining mip levels unstable.
          if (coverage <= 0.0) return vec3(0.951);
          return textureGrad(gouacheAtlas, atlasUv, dUx, dUy).rgb;
        }
        void brushRelief(inout vec3 normal, float height, float strength) {
          // Convert the screen-space height derivative to a surface gradient.
          // Bound its slope at silhouettes and keep the shadow bias geometric.
          vec3 dx = dFdx(world), dy = dFdy(world);
          vec3 across = cross(dy, normal), along = cross(normal, dx);
          float area = dot(dx, across);
          vec3 slope = (across * dFdx(height) + along * dFdy(height)) * sign(area);
          slope *= .024 / max(abs(area), 1e-7);
          normal = normalize(normal - strength * slope / (1.0 + 6.0 * length(slope)));
        }
        #ifdef LAND_GOUACHE
        const float STONE_MORTAR = 2.0, PLASTER_WALL = 3.0, FOLIAGE_DAB = 5.0;
        // Weights correspond to the planes normal to X, Y and Z respectively.
        // Blend sampled paint, never the UVs, across a corner of the cliff.
        vec3 landBrush(float tile, float period, vec3 weights, vec2 warp) {
          mat2 tilt = mat2(.981, .194, -.194, .981);
          vec3 top = sampleBrush(tile, world.xz / period + warp, weights.y);
          vec3 east = sampleBrush(tile, tilt * world.zy / period + warp, weights.x);
          vec3 south = sampleBrush(tile, tilt * world.xy / period + warp, weights.z);
          return top * weights.y + east * weights.x + south * weights.z;
        }
        vec3 landGouache(vec3 base, vec3 geometricNormal, inout vec3 normal, float dist) {
          float steepness = 1.0 - abs(geometricNormal.y);
          float side = smoothstep(0.22, 0.62, steepness);
          vec2 axes = geometricNormal.xz * geometricNormal.xz;
          axes *= side / max(axes.x + axes.y, 1e-5);
          vec3 weights = vec3(axes.x, 1.0 - side, axes.y);
          float cliff = 1.0 - smoothstep(0.55, 0.77, geometricNormal.y);
          float meadow = smoothstep(.032, .16, base.g - base.r) * (1.0 - cliff);
          float trail = 1.0 - cliff - meadow;

          // The atlas has a linear mean of .951. Centre each wash so stacked
          // layers do not progressively grey the sunlit sand.
          vec2 field = (world.xz + world.y * vec2(.48, -.63)) / 14.0;
          vec2 drift = vec2(wash(field), wash(field * 1.73 + 8.4)) - 0.5;
          float broad = landBrush(FOLIAGE_DAB, 14.0, weights, drift * .32).g - .951;
          float dry = smoothstep(-.38, .38, drift.x + .38 * drift.y + 1.65 * broad);
          vec3 grass = base * mix(vec3(.76, .85, 1.12), vec3(1.04, .96, .89), dry);
          grass += vec3(.006, .009, .054) * (1.0 - dry);
          base = mix(base, grass, meadow);

          // Break up the alternating vertex-colour courses with tilted,
          // interlocking planes.
          float bed = world.y + dot(world.xz, vec2(.19, -.13)) + 2.2 * drift.y;
          float joint = wash(vec2(dot(world.xz, vec2(.31, .24)), bed * .64) + drift);
          float facet = smoothstep(.32, .68, joint + .18 * drift.x);
          vec3 rock = mix(vec3(.32, .29, .23), vec3(.49, .43, .32), facet);
          base = mix(base, rock, .74 * cliff);
          base *= 1.0 + .65 * broad + .095 * drift.x;

          vec2 warp = drift * .72;
          vec3 dab = landBrush(FOLIAGE_DAB, 1.6, weights * meadow, warp)
                   + landBrush(PLASTER_WALL, 1.6, weights * trail, warp)
                   + landBrush(STONE_MORTAR, 1.6, weights * cliff, warp);
          float detail = 1.0 - smoothstep(52.0, 118.0, dist);
          brushRelief(normal, dot(dab, vec3(.2126, .7152, .0722)), detail * (.62 + .55 * cliff));
          base *= 1.0 + (dab - .951) * (1.35 * detail);
          float nearPaper = 1.0 - smoothstep(8.0, 28.0, dist);
          vec3 paper = landBrush(PLASTER_WALL, 0.32, weights * nearPaper, warp.yx);
          return base * (1.0 + (paper - .951 * nearPaper) * .64);
        }
        #else
        varying vec2 vAtlasUv;
        vec3 paintBrush(inout vec3 normal, float camDist) {
          // ShaderMaterial supplies (0,0) when a procedural mesh has no UVs.
          if (abs(vAtlasUv.x) + abs(vAtlasUv.y) < 1e-4) return vec3(1.0);
          float tileId = clamp(floor(vAtlasUv.x / 32.0), 0.0, 7.0);
          vec2 localUv = vec2(vAtlasUv.x - tileId * 32.0, vAtlasUv.y);
          vec3 texBrush = sampleBrush(tileId, localUv, 1.0);
          float distant = smoothstep(85.0, 140.0, camDist);
          brushRelief(normal, dot(texBrush, vec3(.2126, .7152, .0722)), 1.0 - distant);
          return mix(texBrush, vec3(1.0), distant);
        }
        #endif
      #endif
      float sunlight(vec3 normal){
        vec3 coord=(lightSpace*vec4(world+normal*.085,1.)).xyz*.5+.5;
        float border=max(abs(coord.x-.5),abs(coord.y-.5));
        if(border>.5 || coord.z>1. || coord.z<0.)return 1.;
        float bias = max(0.00034, 0.00115 * (1.0 - abs(dot(normal, sun))));
        float visibility=0.;
        // Golden-angle disk, rotated in light space to keep the pattern stable on camera turns.
        const vec2 disk[9]=vec2[9](vec2(0.),vec2(-.26,.24),vec2(.04,-.50),
          vec2(.37,.49),vec2(-.70,-.12),vec2(.67,-.42),vec2(-.22,.84),vec2(-.43,-.83),vec2(.94,.34));
        float angle=hash21(floor(coord.xy*2048.))*6.283185;
        vec2 dir=vec2(cos(angle),sin(angle));
        mat2 turn=mat2(dir,vec2(-dir.y,dir.x));
        for(int i=0;i<9;i++){
          visibility+=step(coord.z-bias,textureLod(shadowMap,coord.xy+turn*disk[i]*(1.65/2048.),0.).r);
        }
        return mix(visibility/9.,1.,smoothstep(.43,.5,border));
      }
      void main(){
        vec3 normal=normalize(norm);
        vec3 view=normalize(cameraPosition-world);
        float dist=length(cameraPosition-world);
        vec3 base=pigment, geometricNormal=normal;
        #ifdef LAND_GOUACHE
          base = landGouache(base, geometricNormal, normal, dist);
        #elif defined(USE_GOUACHE_ATLAS)
          base *= paintBrush(normal, dist);
        #endif
        if (reflectionClip > 0.5 && world.y < -0.12) discard;
        if(cloud>.5){
          vec3 milk=mix(cloudShadow,cloudHighlight,smoothstep(-.64,.22,dot(normal,sun)+normal.y*.5));
          gl_FragColor=vec4(milk*(1.-.52*moonGlow),0.0);return;
        }
        #ifdef CAMERA_OCCLUDER
          if (reflectionClip < 0.5) {
            vec3 ray=subject-cameraPosition;
            float reach=length(ray);
            vec3 axis=ray/max(reach,.001);
            float along=dot(world-cameraPosition,axis);
            bool support=all(lessThanEqual(abs(world.xz-standingRoof.xy),standingRoof.zw));
            if(!support && world.y > playerFootY + 0.48 && along < reach - 0.78){
              float gap=length(world-cameraPosition-axis*along);
              float radius=.62 + min(1.05, along * .13);
              float keep = along > 0.35 ? smoothstep(radius, radius + .58, gap) : 1.0;
              if (dist < 3.05) keep *= smoothstep(1.15, 3.05, dist);
              float noise = fract(52.9829189 * fract(dot(floor(gl_FragCoord.xy), vec2(0.06711056, 0.00583715))));
              if (noise >= keep) discard;
            }
          }
        #endif
        float contactAO = 1.0;
        #if defined(GROUND_BLEND) || (defined(USE_GOUACHE_ATLAS) && !defined(LAND_GOUACHE))
          if (dot(vGround, vGround) > 0.001) {
            float root = 1.0 - smoothstep(0.0, 0.26, vRawLocalY);
            base = mix(base, vGround, 0.78 * root);
            normal = normalize(mix(normal, vec3(0.0, 1.0, 0.0), 0.60 * root));
          } else if (vRawLocalY < .75) {
            float stain = wash(world.xz * 1.85);
            float rootY = vRawLocalY + (stain - .5) * .34;
            float root = 1.0 - smoothstep(-0.35, 0.58, rootY);
            vec3 shore = vec3(0.86, 0.69, 0.42);
            vec3 moss = mix(vec3(.107,.402,.175), vec3(.279,.584,.076), stain);
            float inland = smoothstep(2.4, 3.5, world.y);
            vec3 earth = mix(shore, moss, inland);
            base = mix(base, earth, root * (.36 + stain * .18));
            contactAO = 1.0 - mix(.055, .24, inland) * (1.0 - smoothstep(-.19, .27, rootY));
          }
        #endif
        float lambert=dot(normal,sun);
        float sunlightFactor = sunlight(geometricNormal);
        vec2 brush=world.xz+world.y*vec2(.48,.63);
        float paint=wash(brush*1.4)*.055+wash(brush*.33)*.09-.065;
        #ifdef LEAF_LIGHTING
          float wrapped = clamp((lambert + 0.44) / 1.44, 0.0, 1.0);
          float wet = 0.30 * smoothstep(0.04, 0.40, wrapped)
                    + 0.45 * smoothstep(0.28, 0.74, wrapped)
                    + 0.25 * smoothstep(0.62, 0.97, wrapped);
          float bands = (0.52 * wrapped + 0.48 * wet) * mix(.20, 1.0, sunlightFactor);
        #elif defined(LAND_GOUACHE)
          float bands = (.24 * smoothstep(-.38, -.11, lambert) + .48 * smoothstep(-.05, .28, lambert)
                        + .28 * smoothstep(.42, .78, lambert)) * sunlightFactor;
        #else
          float light=lambert+paint;
          float bands=(.22*smoothstep(-.32,-.17,light)+.52*smoothstep(.02,.14,light)+.26*smoothstep(.51,.68,light))*sunlightFactor;
        #endif
        vec3 cool=base*coolShadowTint+shadowLift*(.72+normal.y*.23);
        vec3 warm=base*warmTint+warmLift;
        vec3 color=mix(cool,warm,bands)*(1.+paint);
        #ifdef LEAF_LIGHTING
          vec3 transmit = pow(clamp(dot(-view, sun), 0.0, 1.0), 3.0) * 0.16 * warmTint * sunlightFactor;
          // Bark painted into the crown catches warm bounce instead of leaf transmission.
          bool woody = floor(vAtlasUv.x / 32.0) == 4.0;
          if (woody) color += vec3(.096, .048, .062) * (1.0 - smoothstep(.0, .56, bands));
          else color += transmit * vec3(.94, 1.0, .36) + vec3(.012, .039, .058) * (1.0 - bands);
        #else
          color+=pow(1.-clamp(dot(normal,view),0.,1.),3.)*max(0.,lambert)*rimTint;
        #endif
        color *= contactAO;
        color*=mix(vec3(1.),vec3(.47,.54,.71),moonGlow);
        float peak=max(color.r,max(color.g,color.b));
        if(peak>.76 && dist<58.){
          float shoulder=.76+.22*(1.-exp(-4.55*(peak-.76)));
          color*=mix(shoulder/peak,1.,smoothstep(24.,58.,dist));
        }
        float haze=1.-exp(-max(0.,dist-14.)*(.00265+mist*.013));
        haze*=1.-.65*smoothstep(68.,240.,cameraPosition.y);
        color=mix(color,mix(hazeColor,cloudHighlight,mist*.74),haze);
        #ifdef LEAF_LIGHTING
          const float outlineWeight = 0.16;
        #elif defined(LAND_GOUACHE)
          const float outlineWeight = 0.10;
        #else
          const float outlineWeight = 0.95;
        #endif
        gl_FragColor=vec4(color,outlineWeight);
      }`,
  })
  Object.assign(material.defaultAttributeValues, { floraRoot: [0], instanceGround: [0, 0, 0] })
  materials.set(key, material)
  return material
}

export class ShadowCamera extends THREE.OrthographicCamera {
  private axis = new THREE.Vector3()

  constructor() {
    super(-52, 52, 52, -52, 1, 420)
    this.layers.set(1)
  }

  frame(focus: THREE.Vector3) {
    this.position.copy(focus).addScaledVector(daylight.state.sunDirection, 210)
    this.lookAt(focus)
    // Quantize translation along the light's right and up axes only. A
    // second lookAt would undo the snap by rotating back toward the focus.
    const texel = (this.right - this.left) / 2048
    for (let i = 0; i < 2; i++) {
      const axis = this.axis.set(1 - i, i, 0).applyQuaternion(this.quaternion)
      const offset = this.position.dot(axis)
      this.position.addScaledVector(axis, Math.round(offset / texel) * texel - offset)
    }
    this.updateMatrixWorld()
  }
}

export class PixelRenderer {
  readonly renderer: THREE.WebGLRenderer
  private target = new THREE.WebGLRenderTarget(1, 1, { depthTexture: new THREE.DepthTexture(1, 1), minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter })
  private reflectionTarget = new THREE.WebGLRenderTarget(1, 1, { minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter })
  private mirrorCamera = new THREE.PerspectiveCamera()
  private hiddenFromMirror: THREE.Object3D[] = []
  private mirrorOriginals = new Map<THREE.Mesh, THREE.BufferGeometry>()
  private mainFrustum = new THREE.Frustum()
  private viewProjection = new THREE.Matrix4()
  private frustumBounds = new THREE.Box3()
  private seaBounds = new THREE.Box3()
  private shadows = new THREE.WebGLRenderTarget(2048, 2048, { depthTexture: new THREE.DepthTexture(2048, 2048) })
  private depth = new THREE.MeshDepthMaterial({ side: THREE.DoubleSide, colorWrite: false })
  private depthSway = swayDepthMaterial()
  private light = new ShadowCamera()
  private screen = new THREE.Scene()
  private lens = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1)
  private uniforms = {
    image: { value: this.target.texture }, zBuffer: { value: this.target.depthTexture },
    texel: { value: new THREE.Vector2() }, planes: { value: new THREE.Vector2() }, scale: { value: 1 },
  }
  style = 0
  private shadowCalls = 0
  private shadowTriangles = 0
  private reflectionCalls = 0
  private reflectionTriangles = 0

  get metrics() {
    const { calls, triangles } = this.renderer.info.render
    return { calls, triangles, mainCalls: calls - this.shadowCalls - this.reflectionCalls - 1,
      mainTriangles: triangles - this.shadowTriangles - this.reflectionTriangles - 2,
      reflectionCalls: this.reflectionCalls, reflectionTriangles: this.reflectionTriangles,
      postCalls: 1, postTriangles: 2, shadowCalls: this.shadowCalls, shadowTriangles: this.shadowTriangles,
      width: this.target.width, height: this.target.height }
  }

  constructor(canvas: HTMLCanvasElement) {
    this.renderer = new THREE.WebGLRenderer({ canvas, powerPreference: 'high-performance' })
    this.renderer.info.autoReset = false
    shadowMap.value = this.shadows.depthTexture
    // All layer-2 meshes share the override. Read the active species' range
    // per draw so the wind silhouette follows its colour pass.
    this.depthSway.onBeforeRender = (_renderer, _scene, _camera, _geometry, object) => {
      const source = (object as THREE.Mesh).material
      const wind = source instanceof THREE.ShaderMaterial ? source.uniforms : undefined
      const depth = this.depthSway.uniforms
      depth.sway.value = wind?.sway?.value ?? 1
      depth.swayStart.value = wind?.swayStart?.value ?? .65
      depth.swayHeight.value = wind?.swayHeight?.value ?? 4.8
      this.depthSway.uniformsNeedUpdate = true
    }
    this.screen.add(new THREE.Mesh(new THREE.PlaneGeometry(2, 2), new THREE.ShaderMaterial({
      uniforms: this.uniforms, depthTest: false, depthWrite: false,
      vertexShader: `varying vec2 screenUV; void main(){screenUV=uv;gl_Position=vec4(position.xy,0.,1.);}`,
      fragmentShader: `
        varying vec2 screenUV;
        uniform sampler2D image,zBuffer;
        uniform vec2 texel, planes;
        uniform float scale;
        ${noiseGLSL}
        float linearDepth(vec2 coord){
          float depth=texture2D(zBuffer,coord).r;
          return planes.x*planes.y/(planes.y-depth*(planes.y-planes.x));
        }
        float ink(vec2 coord,vec2 axis,float depth){
          float left=linearDepth(coord-axis)-depth, right=linearDepth(coord+axis)-depth;
          return smoothstep(.013,.048,(left+right)/max(depth,2.)) * step(0.,max(left,right));
        }
        void main(){
          vec2 coord=(floor(screenUV/texel)+.5)*texel;
          float depth=linearDepth(coord);
          float edge=max(ink(coord,vec2(texel.x,0.),depth),ink(coord,vec2(0.,texel.y),depth));
          vec4 surface=texture2D(image,coord);
          vec3 color=surface.rgb;
          // Unmarked opaque passes (sky and sea) write 1.0. Only gouache
          // encodes ink coverage, with a maximum of .95.
          float outlineWeight = surface.a;
          if (outlineWeight > .99) outlineWeight = 0.0;
          edge *= outlineWeight;
          if(scale<1.5){
            vec3 neighbors=texture2D(image,coord+vec2(texel.x,0.)).rgb+texture2D(image,coord-vec2(texel.x,0.)).rgb
              +texture2D(image,coord+vec2(0.,texel.y)).rgb+texture2D(image,coord-vec2(0.,texel.y)).rgb;
            color=mix(color,neighbors*.25,.19);
          }
          color=mix(color,color*vec3(.18,.32,.44)+vec3(.011,.025,.038),edge*(.31+.025*scale)*(1.-smoothstep(50.,170.,depth)));
          color*=1.+(hash21(coord/texel)-.5)*.036;
          color+=vec3(.012,.008,.002)*smoothstep(.38,.94,color.g);
          gl_FragColor=vec4(color,1.);
          #include <colorspace_fragment>
        }`,
    })))
    this.resize()
  }

  resize(style = this.style) {
    this.style = style
    const pixelScale = styles[style].scale
    const base = renderSize(innerWidth, innerHeight, devicePixelRatio, 0)
    const target = renderSize(innerWidth, innerHeight, devicePixelRatio, style)
    this.renderer.setSize(base.width, base.height, false)
    this.target.setSize(target.width, target.height)
    const half = Math.min(.5, 960 / target.width, 540 / target.height)
    this.reflectionTarget.setSize(Math.max(1, Math.floor(target.width * half)), Math.max(1, Math.floor(target.height * half)))
    this.uniforms.texel.value.set(1 / this.target.width, 1 / this.target.height)
    this.uniforms.scale.value = pixelScale
  }

  private seaInView(scene: THREE.Scene, camera: THREE.PerspectiveCamera) {
    let marked = false
    // Include hidden subtrees in the inventory. An unmarked scene can still
    // have consumers of the mirror texture. Stop at the first visible sea.
    const visit = (node: THREE.Object3D, parentVisible: boolean): boolean => {
      const visible = parentVisible && node.visible
      if (node.userData.isSeaSurface === true && node instanceof THREE.Mesh) {
        if (!marked) {
          marked = true
          this.viewProjection.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse)
          this.mainFrustum.setFromProjectionMatrix(this.viewProjection)
          // Also test the world axes. When looking up at an angle, a huge
          // plane can straddle all six frustum planes yet lie below every corner.
          this.frustumBounds.min.set(-1, -1, -1)
          this.frustumBounds.max.set(1, 1, 1)
          this.frustumBounds.applyMatrix4(this.viewProjection.invert())
        }
        if (visible && camera.layers.test(node.layers)) {
          node.updateWorldMatrix(true, false)
          this.seaBounds.setFromObject(node)
          if (this.frustumBounds.intersectsBox(this.seaBounds) && this.mainFrustum.intersectsBox(this.seaBounds)) return true
        }
      }
      for (const child of node.children) if (visit(child, visible)) return true
      return false
    }
    return visit(scene, true) || !marked
  }

  private reflectSea(scene: THREE.Scene, camera: THREE.PerspectiveCamera) {
    this.reflectionCalls = this.reflectionTriangles = 0
    // Never bind last frame's colour attachment as a sampler while writing it.
    seaReflection.value = null
    seaReflectionStrength.value = 0
    if (!this.target || this.target.width < 4 || this.target.height < 4 || !this.reflectionTarget) return
    const context = this.renderer.getContext?.()
    if (!context || context.isContextLost()) return

    const mirror = this.mirrorCamera
    camera.getWorldQuaternion(mirror.quaternion)
    mirror.position.setFromMatrixPosition(camera.matrixWorld)
    if (mirror.position.y <= -.5 || !this.seaInView(scene, camera)) return
    mirror.position.y *= -1
    // Reflect world Y and camera-local Y together to retain a right-handed
    // camera. This mirrors pitch and roll, including a tilted horizon.
    const q = mirror.quaternion
    q.set(-q.x, q.y, -q.z, q.w)
    mirror.layers.mask = camera.layers.mask
    mirror.near = camera.near
    mirror.far = camera.far
    mirror.projectionMatrix.copy(camera.projectionMatrix)
    mirror.projectionMatrixInverse.copy(camera.projectionMatrixInverse)
    mirror.updateMatrixWorld()
    seaReflectionMatrix.value.multiplyMatrices(mirror.projectionMatrix, mirror.matrixWorldInverse)

    const hidden = this.hiddenFromMirror, originals = this.mirrorOriginals
    try {
      scene.traverseVisible(object => {
        if (object.userData.noReflect === true) {
          hidden.push(object)
          object.visible = false
        } else if (object instanceof THREE.Mesh && object.userData.reflectGeometry instanceof THREE.BufferGeometry) {
          originals.set(object, object.geometry)
          object.geometry = object.userData.reflectGeometry
        }
      })
      reflectionClip.value = 1
      this.renderer.setRenderTarget(this.reflectionTarget)
      this.renderer.render(scene, mirror)
      this.reflectionCalls = this.renderer.info.render.calls - this.shadowCalls
      this.reflectionTriangles = this.renderer.info.render.triangles - this.shadowTriangles
      seaReflection.value = this.reflectionTarget.texture
      seaReflectionStrength.value = 1
    } finally {
      reflectionClip.value = 0
      for (const [mesh, geometry] of originals) mesh.geometry = geometry
      originals.clear()
      for (const object of hidden) object.visible = true
      hidden.length = 0
    }
  }

  draw(scene: THREE.Scene, camera: THREE.PerspectiveCamera, focus: THREE.Vector3, footY = focus.y - 2.18, roof: RoofBounds = noRoof) {
    this.renderer.info.reset()
    this.shadowCalls = this.shadowTriangles = 0
    standingRoof.value.set(...roof)
    playerFootY.value = footY
    subject.value.set(focus.x, footY + 0.95, focus.z)
    sun.copy(daylight.state.sunDirection)
    this.light.frame(focus)
    lightSpace.value.multiplyMatrices(this.light.projectionMatrix, this.light.matrixWorldInverse)
    const previous = scene.overrideMaterial, background = scene.background, autoClear = this.renderer.autoClear
    this.renderer.setRenderTarget(this.shadows)
    try {
      // A solid scene background forces a clear even when autoClear is off.
      scene.background = null
      this.renderer.autoClear = false
      this.renderer.clearDepth()
      this.light.layers.set(1)
      scene.overrideMaterial = this.depth
      this.renderer.render(scene, this.light)
      this.light.layers.set(2)
      scene.overrideMaterial = this.depthSway
      this.renderer.render(scene, this.light)
    } finally {
      this.light.layers.set(1)
      this.renderer.autoClear = autoClear
      scene.overrideMaterial = previous
      scene.background = background
    }
    this.shadowCalls = this.renderer.info.render.calls
    this.shadowTriangles = this.renderer.info.render.triangles
    try {
      this.reflectSea(scene, camera)
      this.uniforms.planes.value.set(camera.near, camera.far)
      this.renderer.setRenderTarget(this.target)
      this.renderer.render(scene, camera)
    } finally {
      this.renderer.setRenderTarget(null)
    }
    this.renderer.render(this.screen, this.lens)
  }
}
