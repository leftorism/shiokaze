import * as THREE from 'three'
import { noRoof, type RoofBounds } from '../world/archipelagoV2'
import { cloudShadowGLSL, daylight, daylightSkyGLSL } from '../world/daylightMoods'
import { PAINTERLY_STYLES } from '../game/v25Contracts'

export const styles = PAINTERLY_STYLES
export const warmLanterns = { value: new Float32Array(12 * 4) }
export const time = { value: 0 }
export const breeze = { value: new THREE.Vector2() }
export const mist = { value: 0 }
// Shared with the sea shader via the existing daylight uniform bindings.
// The matrix maps world coordinates to mirror clip space (before the UV bias).
export const { seaReflection, seaReflectionMatrix, seaReflectionStrength } = daylight.uniforms
const reflectionClip = { value: 0 }
const occluderEnabled = { value: 1 }
const activeStyle = { value: 0 }

/** Disable the follow-camera cutaway for composed views without recompiling cached materials. */
export function setCameraOccluderEnabled(enabled: boolean) {
  occluderEnabled.value = enabled ? 1 : 0
}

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

// TEXCOORD_1 is independent of the repeating pigment atlas in TEXCOORD_0.
// Three supplies the declaration itself when a texture selects channel 1.
const leafCardVertex = `
  #ifndef USE_UV1
    attribute vec2 uv1;
  #endif
  varying vec2 vLeafCard;`

// Positive inside. All strokes are in card space, so the light and camera
// cut exactly the same holes, with no texture gradients in the shape branches.
export const leafClusterGLSL = `
  varying vec2 vLeafCard;
  vec2 leafFrame(vec2 q, vec2 axis) {
    return vec2(dot(q, vec2(axis.y, -axis.x)), dot(q, axis));
  }
  float ovalLeaf(vec2 p, vec2 base, vec2 tip, float width) {
    vec2 stem = tip - base;
    vec2 q = leafFrame(p - base, stem) / length(stem);
    float t = 2.0 * q.y / length(stem) - 1.0;
    float waist = width * (1.0 - .18 * t - .28 * t * t);
    return width * (1.0 - length(vec2(q.x / max(waist, .01), t)));
  }
  // cos(5 * theta) expanded around the stroke axis. No atan seam at the centre.
  float fiveLobes(vec2 q, vec2 axis) {
    float c = clamp(dot(q, axis) / max(length(q), 1e-5), -1.0, 1.0);
    float c2 = c * c;
    return c * (5.0 + c2 * (16.0 * c2 - 20.0));
  }
  float blossom(vec2 q, vec2 axis, float radius) {
    float petal = fiveLobes(q, axis);
    float notch = .13 * smoothstep(.90, 1.0, petal);
    return radius * (.84 + .18 * petal - notch) - length(q);
  }
  float maple(vec2 q, vec2 axis, float radius) {
    float lobe = .5 + .5 * fiveLobes(q, axis);
    return radius * (.44 + .52 * lobe * lobe) + .12 * dot(q, axis) - length(q);
  }
  float ginkgo(vec2 q, vec2 axis, float radius) {
    vec2 fan = leafFrame(q, axis) / radius;
    float u = abs(fan.x);
    float cleft = .21 * (1.0 - smoothstep(.0, .15, u));
    float rib = fract(4.5 * u + .5) - .5;
    float rim = 1.014 - cleft - .12 * rib * rib - length(fan);
    return radius * min(rim, .89 * fan.y - u + .025);
  }
  float pineNeedle(vec2 p) {
    float r = length(p);
    float a = atan(p.y, p.x + 1e-6);
    float t = smoothstep(.72, 1.0, r);
    float tuft = .5 + .5 * cos(20.0 * a + 1.35 * sin(3.0 * a) + .62 * cos(7.0 * a) - 1.6 * t);
    float pineRadius = .72 + (.16 + .063 * sin(7.0 * a) + .041 * cos(4.0 * a)) * tuft * tuft;
    return pineRadius - r;
  }
  float leafClusterMask(vec2 vLeafCard) {
    float shapeId = floor(vLeafCard.x + 0.5);
    vec2 p = vec2(vLeafCard.x - shapeId, vLeafCard.y - 1.0) / 0.45;
    float d = 1.0;
    if (shapeId == 1.0) {
      d = ovalLeaf(p, vec2(-.10,-.18), vec2(-.91, .28), .20);
      d = max(d, ovalLeaf(p, vec2(-.07,-.13), vec2(-.56, .77), .21));
      d = max(d, ovalLeaf(p, vec2( .02, .02), vec2( .08, .95), .19));
      d = max(d, ovalLeaf(p, vec2( .08,-.11), vec2( .69, .70), .20));
      d = max(d, ovalLeaf(p, vec2( .14,-.14), vec2( .95, .05), .18));
      d = max(d, ovalLeaf(p, vec2( .03,-.08), vec2( .67,-.67), .22));
      d = max(d, ovalLeaf(p, vec2( .06, .02), vec2(-.15,-.88), .23));
      d = max(d, ovalLeaf(p, vec2( .04,-.05), vec2(-.83,-.54), .19));
    } else if (shapeId == 2.0) {
      d = blossom(p - vec2(-.40, .27), vec2(-.28, .96), .44);
      d = max(d, blossom(p - vec2( .23, .46), vec2( .60, .80), .42));
      d = max(d, blossom(p - vec2( .52,-.14), vec2( .00,1.00), .39));
      d = max(d, blossom(p - vec2(-.01,-.44), vec2(-.80, .60), .46));
      d = max(d, blossom(p - vec2(-.17, .00), vec2( .28, .96), .36));
      d = max(d, .36 - length(p - vec2(-.03, .05)));
      d = max(d, ovalLeaf(p, vec2(-.33,-.07), vec2(-.86,-.42), .13));
      d = max(d, ovalLeaf(p, vec2(-.27,-.28), vec2(-.57,-.72), .10));
    } else if (shapeId == 3.0) {
      d = maple(p - vec2(-.38, .12), vec2(-.60, .80), .54);
      d = max(d, maple(p - vec2( .23, .34), vec2( .28, .96), .54));
      d = max(d, maple(p - vec2( .46,-.27), vec2( .96,-.28), .43));
      d = max(d, maple(p - vec2(-.14,-.38), vec2(-.80,-.60), .50));
    } else if (shapeId == 4.0) {
      d = ginkgo(p - vec2(-.10,-.18), vec2(-.80, .60), .80);
      d = max(d, ginkgo(p - vec2( .02, .02), vec2(-.14, .99), .89));
      d = max(d, ginkgo(p - vec2( .12,-.20), vec2( .80, .60), .81));
      d = max(d, ginkgo(p - vec2( .02,-.03), vec2( .60,-.80), .69));
      d = max(d, ginkgo(p - vec2( .04,-.12), vec2(-.60,-.80), .74));
    } else if (shapeId == 5.0) {
      d = pineNeedle(p);
    }
    return d;
  }
  float leafClusterAlpha(vec2 vLeafCard, vec3 worldPos) {
    if (vLeafCard.y <= 0.25) return 1.0;
    float dry = .045 * (wash(worldPos.xz * 7.5 + worldPos.y * 5.3) - .5);
    return smoothstep(-.035, .035, leafClusterMask(vLeafCard) + dry);
  }`

export function swayDepthMaterial() {
  const material = new THREE.ShaderMaterial({
    side: THREE.DoubleSide, colorWrite: false,
    uniforms: { time, breeze, sway: { value: 1 }, ...windRange() },
    vertexShader: `
      uniform float time, sway;
      uniform vec2 breeze;
      ${leafCardVertex}
      varying vec3 vWorld;
      ${windGLSL}
      void main() {
        float rawLocalY = position.y;
        vec4 local = vec4(position, 1.);
        #ifdef USE_INSTANCING
          local = instanceMatrix * local;
        #endif
        vec3 world = (modelMatrix * local).xyz;
        applyWind(world, rawLocalY);
        vWorld = world;
        vLeafCard = uv1;
        gl_Position = projectionMatrix * viewMatrix * vec4(world, 1.);
      }`,
    fragmentShader: `
      varying vec3 vWorld;
      ${noiseGLSL}
      ${leafClusterGLSL}
      void main() {
        if (leafClusterAlpha(vLeafCard, vWorld) < 0.5) discard;
        gl_FragColor = vec4(1.);
      }`,
  })
  material.defaultAttributeValues.uv1 = [0, 0]
  return material
}

// The mirror and the main camera each see the exact sky behind their cloud.
// Keep this program separate so opaque props never evaluate the sky or stars.
const cloudFragment = `
  uniform float time, mist, glitterStrength;
  uniform vec3 cloudShadow, cloudDiffuse, cloudBody, cloudHighlight;
  varying vec3 world, norm;
  ${noiseGLSL}
  ${daylightSkyGLSL}
  void main() {
    vec3 ray = normalize(world - cameraPosition);
    vec3 skyBg = daylightSky(ray, time);
    vec3 normal = normalize(norm);
    float facing = abs(dot(normal, ray));
    float dist = distance(world, cameraPosition);
    // Pigment is attached to the billows, independent of screen resolution.
    vec2 sheet = vec2(dot(world.xz, vec2(.78, -.63)), world.y + dot(world.xz, vec2(.17, .21)));
    float pooling = wash(sheet * vec2(.024, .041)) - .5;
    vec2 crossSheet = vec2(dot(world.xz, vec2(.63, .78)), world.y + dot(world.xz, vec2(-.12, .1)));
    float stroke = wash(crossSheet * vec2(.077, .128) + 1.65 * pooling) - .5;
    float grain = wash(world.zy * vec2(.18, .29) + world.x * vec2(.23, -.09)) - .5;
    float light = dot(normal, sunDirection) * .68 + normal.y * .46
                + .23 * pooling + .17 * stroke + .085 * grain;
    vec3 milk = mix(cloudShadow, cloudDiffuse, smoothstep(-.65, -.24, light));
    milk = mix(milk, cloudBody, smoothstep(-.14, .26, light));
    float rim = 1. - smoothstep(.04, .42, facing);
    milk = mix(milk, cloudHighlight, smoothstep(.54, .87, light + .22 * rim));
    // A thin sunlit crest over the cold, high-altitude stratus.
    float summit = smoothstep(430., 446., world.y) * (1. - smoothstep(466., 475., world.y))
                 * (1. - smoothstep(580., 720., length(world.xz)));
    float shelter = smoothstep(.25, .74, -normal.y + .29 * pooling + .12 * stroke);
    milk = mix(milk, vec3(.43,.36,.42), summit * (.14 + .38 * shelter));
    milk = mix(milk, mix(cloudBody, vec3(1., .83, .52), .56 + .16 * pooling),
      summit * (.2 + .38 * rim) * (1. - moonGlow));
    // The summer storm rises beyond the northern range. Cool reflected
    // sea light under the anvil gives way to brilliant sun on its turrets.
    float storm = (1. - smoothstep(-1200., -850., world.z)) * (1. - smoothstep(2700.,3000., length(world.xz)));
    vec3 cumulus = mix(vec3(.28,.62,.78), vec3(1.,.994,.928), smoothstep(-.54,.53,light+.22*pooling));
    milk = mix(milk,cumulus,storm*(1.-glitterStrength)*.92);
    milk *= (1. + .032 * stroke + .019 * grain) * (1. - .52 * moonGlow);

    float base = smoothstep(18.0, 68.0, world.y + 5. * pooling);
    float haze = smoothstep(580., 1450., dist) * (.23 + .22 * rim);
    float feather = 1. - smoothstep(.0, .26 + .09 * grain, facing);
    float coverage = base * (1. - haze) * (1. - .55 * mist) * (1. - .55 * feather);
    const float outlineWeight = 0.0;
    gl_FragColor = vec4(mix(skyBg, milk, coverage), outlineWeight);
  }`

// MSAA consumes the shader's alpha as sample coverage. Store the material's
// ink weight separately via the alpha blend factor, leaving RGB opaque.
// Forest batches copy the shader and defines into their own material.
export function configureOccluder(material: THREE.Material) {
  if (!(material instanceof THREE.ShaderMaterial) || !material.defines.CAMERA_OCCLUDER || material.alphaToCoverage) return
  material.alphaToCoverage = true
  material.blending = THREE.CustomBlending
  material.blendSrc = THREE.OneFactor
  material.blendDst = THREE.ZeroFactor
  material.blendSrcAlpha = THREE.ConstantAlphaFactor
  material.blendDstAlpha = THREE.ZeroFactor
  material.blendAlpha = material.defines.LEAF_LIGHTING ? .03 : material.defines.USE_GOUACHE_ATLAS ? .68 : .60
  material.needsUpdate = true
}

const materials = new Map<string, THREE.ShaderMaterial>()
// A GLB's pigment may be shared with unrelated props. Keep its live light,
// wind and camera uniforms, but never enable cutout on the shared original.
const passagePaint = new WeakMap<THREE.ShaderMaterial, THREE.ShaderMaterial>()
export function setCameraOccluderRecursive(root: THREE.Object3D) {
  function enable(source: THREE.Material) {
    if (!(source instanceof THREE.ShaderMaterial) || source.defines.PASSAGE_CUTOUT) return source
    let paint = passagePaint.get(source)
    if (!paint) {
      paint = source.clone()
      paint.uniforms = source.uniforms
      paint.defines = { ...source.defines, CAMERA_OCCLUDER: 1, PASSAGE_CUTOUT: 1 }
      configureOccluder(paint)
      passagePaint.set(source, paint)
    }
    return paint
  }
  root.traverse(node => {
    node.userData.cameraOccluder = true
    if (node instanceof THREE.Mesh)
      node.material = Array.isArray(node.material) ? node.material.map(enable) : enable(node.material)
  })
}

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
    uniforms: { ...daylight.uniforms, time, mist, breeze, shadowMap, lightSpace, subject, playerFootY, standingRoof, reflectionClip, occluderEnabled, warmLanterns, activeStyle,
      sun: { value: sun }, tint: { value: new THREE.Color(tint) }, ...windRange(),
      ...(useAtlas && { gouacheAtlas }),
      sway: { value: kind === 'leaves' ? 1 : 0 }, cloud: { value: kind === 'cloud' ? 1 : 0 } },
    vertexShader: `
      uniform float time, sway, cloud, glitterStrength, moonGlow;
      uniform vec2 breeze;
      uniform vec3 tint;
      varying vec3 world, pigment, norm;
      #ifdef LEAF_LIGHTING
        ${leafCardVertex}
        varying vec2 vCrownShade;
      #endif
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
        #ifdef LEAF_LIGHTING
          vLeafCard = uv1;
          // Use unscaled tree coordinates. Short grasses and flowers share
          // this program but never reach the first fork.
          float fork = smoothstep(1.55, 3.45, rawLocalY);
          float inner = 1. - smoothstep(1.1, 3.4, length(position.xz));
          vCrownShade = vec2(fork, fork * inner * (1. - smoothstep(3.2, 4.85, rawLocalY)));
        #endif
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
          // Measure the contact band in metres along the planted up axis.
          // The same reef mesh is used for pebbles and crags up to 8x taller.
          if (dot(instanceGround, instanceGround) > 0.001) {
            #ifdef USE_INSTANCING
              vRawLocalY *= length(mat3(modelMatrix) * instanceMatrix[1].xyz);
            #else
              vRawLocalY *= length(modelMatrix[1].xyz);
            #endif
          }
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
        applyWind(world, rawLocalY);
        norm=normalize(vec3(vec4(normalMatrix*normalObject,0.)*viewMatrix));
        if(cloud>.5 && world.y>428. && world.y<470. && dot(world.xz,world.xz)<500000.) {
          world.y += 1.08*sin(time*.34 + world.x*.046 + world.z*.019)
                   + .53*sin(time*.51 - world.z*.083);
        }
        if(cloud>.5 && dot(world.xz,world.xz)>9000000.) {
          float compression = 1.-.22*glitterStrength-.14*moonGlow;
          #ifdef USE_INSTANCING
            // Compress around each lobe's own centre, keeping its sky line.
            world.y = instanceMatrix[3].y + .42 * (world.y - instanceMatrix[3].y);
            norm.y /= .42;
          #endif
          world.y *= compression;
          norm.y /= compression;
        }
        gl_Position=projectionMatrix*viewMatrix*vec4(world,1.);
      }`,
    fragmentShader: kind === 'cloud' ? cloudFragment : `
      uniform vec4 standingRoof;
      uniform mat4 lightSpace;
      uniform highp sampler2DShadow shadowMap;
      uniform vec3 sun, subject, warmTint, coolShadowTint, shadowLift, warmLift;
      uniform int activeStyle;
      uniform vec3 rimTint, hazeColor, cloudHighlight;
      uniform float mist, dawnMist, playerFootY, reflectionClip, occluderEnabled, time, lanternGlow;
      uniform vec3 lanternTint;
      uniform vec4 warmLanterns[12];
      varying vec3 world, pigment, norm;
      ${noiseGLSL}
      ${daylightSkyGLSL}
      ${cloudShadowGLSL}
      float lanternWrap(vec4 lamp, vec3 normal) {
        vec3 ray = lamp.xyz - world;
        float d2 = dot(ray, ray);
        float radius2 = lamp.w * lamp.w;
        if (d2 >= radius2) return 0.;
        float falloff = 1. - d2 / radius2;
        float facing = dot(normal, ray) * inversesqrt(max(.015, d2));
        return falloff * falloff * (.22 + .78 * max(0., .36 + .64 * facing));
      }
      float localBounce(vec3 normal) {
        float total = 0.;
        ${Array.from({ length: 12 }, (_, i) => `total += lanternWrap(warmLanterns[${i}], normal);`).join('\n        ')}
        return lanternGlow * (1. - exp(-1.5 * total));
      }
      #ifdef LEAF_LIGHTING
        varying vec2 vCrownShade;
        ${kind === 'leaves' ? leafClusterGLSL : ''}
      #endif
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
          // Suppress relief on sharp interpolated normals, edge-on slivers and
          // distant brushwork. All derivatives run before any fragment discard.
          float edgeJump = length(fwidth(norm));
          float facing = abs(dot(normal, normalize(cameraPosition - world)));
          strength *= (1.0 - smoothstep(0.06, 0.22, edgeJump)) * smoothstep(0.12, 0.35, facing);
          strength *= 1.0 - smoothstep(18.0, 58.0, distance(cameraPosition, world));
          vec3 dx = dFdx(world), dy = dFdy(world);
          vec3 across = cross(dy, normal), along = cross(normal, dx);
          float area = dot(dx, across);
          // A hard, flat rail can have zero normal variation. Compare its
          // projected area with the squared span, with a sub-mm lower bound.
          float spanSq = dot(dx, dx) + dot(dy, dy);
          strength *= smoothstep(.04, .19, abs(area) / max(spanSq, 2.5e-6));
          // A regularized signed reciprocal goes to zero even as a projected
          // footprint collapses or changes orientation. Scale it with the footprint.
          float softArea = .08 * spanSq + 1e-9;
          vec3 slope = across * dFdx(height) + along * dFdy(height);
          slope *= .024 * area / (area * area + softArea * softArea);
          normal = normalize(normal - strength * slope / (1.0 + 6.0 * length(slope)));
        }
        const float FOLIAGE_DAB = 5.0;
        #ifdef LAND_GOUACHE
        const float STONE_MORTAR = 2.0, PLASTER_WALL = 3.0;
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
          float cliff = 1.0 - smoothstep(0.46, 0.80, geometricNormal.y);
          float meadow = smoothstep(.032, .16, base.g - base.r) * (1.0 - cliff);
          float trail = 1.0 - cliff - meadow;

          // The atlas has a linear mean of .951. Centre each wash so stacked
          // layers do not progressively grey the sunlit sand.
          vec2 field = (world.xz + world.y * vec2(.48, -.63)) / 14.0;
          vec2 drift = vec2(wash(field), wash(field * 1.73 + 8.4)) - 0.5;
          vec2 macroField = (world.xz + world.y * vec2(-.37, .54)) / 52.0;
          float macroWash = (wash(macroField) - 0.5) * 0.7 + (wash(macroField * 0.39 + 4.7) - 0.5) * 0.45;
          float broad = landBrush(FOLIAGE_DAB, 14.0, weights, drift * .32).g - .951;
          float dry = smoothstep(-.38, .38, drift.x + .38 * drift.y + 1.65 * broad + 0.58 * macroWash);
          vec3 grass = base * mix(vec3(.76, .85, 1.12), vec3(1.04, .96, .89), dry);
          grass += vec3(.006, .009, .054) * (1.0 - dry);
          float farCanopyDapple = smoothstep(55.0, 190.0, dist) * (1.0 - smoothstep(900.0, 1850.0, dist));
          grass *= 1.0 + farCanopyDapple * (0.14 * macroWash + 0.08 * sin(dot(world.xz, vec2(.071, -.053)) + 2.6 * drift.x));
          base = mix(base, grass, meadow);

          // Break up the alternating vertex-colour courses with tilted,
          // interlocking sedimentary planes and moss ledges in world space.
          float bed = world.y + dot(world.xz, vec2(.19, -.13)) + 2.2 * drift.y;
          float joint = wash(vec2(dot(world.xz, vec2(.31, .24)), bed * .64) + drift);
          float facet = smoothstep(.32, .68, joint + .18 * drift.x + .14 * macroWash);
          vec3 rock = mix(vec3(.32, .29, .23), vec3(.49, .43, .32), facet);
          float strataFade = 1.0 - smoothstep(115.0, 255.0, dist);
          float strataCourse = world.y * .72 + dot(world.xz, vec2(.14, -.11)) + 1.45 * drift.y + .62 * macroWash;
          float ledgeWave = .5 + .5 * sin(strataCourse * 6.28318);
          float crevice = smoothstep(.78, .97, ledgeWave) * (.55 + .45 * wash(world.xz * .65 + world.y * .32));
          float shelfMoss = smoothstep(.58, .88, wash(world.xz * .34 + drift * 1.4) + .25 * geometricNormal.y);
          rock = mix(rock, rock * vec3(1.12, 1.05, .91) + vec3(.032, .024, .012), smoothstep(.42, .78, ledgeWave) * .46 * strataFade);
          rock = mix(rock, vec3(.19, .30, .17), shelfMoss * (1.0 - crevice * strataFade) * .34);
          rock *= 1.0 - .24 * crevice * strataFade;
          float snow=1.-smoothstep(741.,806.,length(world.xz-vec2(-40.,-1060.)));
          vec3 ice=mix(vec3(.38,.49,.66),vec3(.83,.90,.98),.47+.32*geometricNormal.y+.25*drift.x);
          base = mix(base, mix(rock,ice,snow), .94 * cliff);
          normal = normalize(normal + cliff * strataFade * vec3(.19 * drift.x, .24 * sin(strataCourse * 6.28318) - .18 * crevice, .19 * drift.y));
          base *= 1.0 + (.65 * broad + .095 * drift.x + .075 * macroWash)*mix(1.,.38,snow);

          vec2 warp = drift * .72;
          vec3 dab = landBrush(FOLIAGE_DAB, 1.6, weights * meadow, warp)
                   + landBrush(PLASTER_WALL, 1.6, weights * trail, warp)
                   + landBrush(STONE_MORTAR, 1.6, weights * cliff, warp);
          float detail = 1.0 - smoothstep(88.0, 195.0, dist);
          brushRelief(normal, dot(dab, vec3(.2126, .7152, .0722)), detail * (.62 + .55 * cliff));
          base *= 1.0 + (dab - .951) * (1.35 * detail);
          float nearPaper = 1.0 - smoothstep(8.0, 28.0, dist);
          vec3 paper = landBrush(PLASTER_WALL, 0.32, weights * nearPaper, warp.yx);
          return base * (1.0 + (paper - .951 * nearPaper) * .64);
        }
        #else
        varying vec2 vAtlasUv;
        vec3 paintBrush(inout vec3 normal, float camDist, float tileId) {
          // ShaderMaterial supplies (0,0) when a procedural mesh has no UVs.
          bool unpainted = abs(vAtlasUv.x) + abs(vAtlasUv.y) < 1e-4;
          vec2 localUv = vec2(vAtlasUv.x - tileId * 32.0, vAtlasUv.y);
          vec3 texBrush = sampleBrush(tileId, localUv, unpainted ? 0.0 : 1.0);
          float distant = smoothstep(185.0, 360.0, camDist);
          brushRelief(normal, dot(texBrush, vec3(.2126, .7152, .0722)), unpainted ? 0.0 : 1.0 - distant);
          if (unpainted) return vec3(1.0);
          return mix(texBrush, vec3(1.0), distant);
        }
        #endif
      #endif
      float shadowTap(vec2 center, float cmp, vec2 offset) {
        const mat2 turn = mat2(.8, .6, -.6, .8);
        vec2 tap = center + turn * offset * (2.2 / 2048.);
        return textureLod(shadowMap, vec3(tap, cmp), 0.);
      }
      float sunlight(vec3 normal){
        vec3 coord=(lightSpace*vec4(world+normal*.085,1.)).xyz*.5+.5;
        float border=max(abs(coord.x-.5),abs(coord.y-.5));
        if(border>.5 || coord.z>1. || coord.z<0.)return 1.;
        float bias = max(0.00034, 0.00115 * (1.0 - abs(dot(normal, sun))));
        // Unroll the fixed golden-angle disk. ANGLE/D3D11 treats shadow
        // comparisons in a loop after divergent exits as gradients (X3595).
        float cmp = coord.z - bias;
        float visibility = shadowTap(coord.xy, cmp, vec2(0., 0.))
                         + shadowTap(coord.xy, cmp, vec2(-.26, .24))
                         + shadowTap(coord.xy, cmp, vec2(.04, -.50))
                         + shadowTap(coord.xy, cmp, vec2(.37, .49))
                         + shadowTap(coord.xy, cmp, vec2(-.70, -.12))
                         + shadowTap(coord.xy, cmp, vec2(.67, -.42))
                         + shadowTap(coord.xy, cmp, vec2(-.22, .84))
                         + shadowTap(coord.xy, cmp, vec2(-.43, -.83))
                         + shadowTap(coord.xy, cmp, vec2(.94, .34));
        float coverage = (1. - smoothstep(.43,.5,border)) * smoothstep(0.,.01,coord.z)
                       * smoothstep(coord.z-bias,coord.z-bias+.01,1.);
        return mix(1.,visibility/9.,coverage);
      }
      float mineralBands(float light) {
        return .24 * smoothstep(-.38, -.11, light) + .48 * smoothstep(-.05, .28, light)
             + .28 * smoothstep(.42, .78, light);
      }
      void main(){
        vec3 normal=normalize(norm);
        vec3 view=normalize(cameraPosition-world);
        float dist=length(cameraPosition-world);
        vec3 base=pigment, geometricNormal=normal;
        vec2 brush=world.xz+world.y*vec2(.48,.63);
        #if defined(USE_GOUACHE_ATLAS) && !defined(LAND_GOUACHE)
          float tileId = clamp(floor(vAtlasUv.x / 32.0), 0.0, 7.0);
          bool isStone = abs(tileId - 2.0) < 0.5;
          base *= paintBrush(normal, dist, tileId);
        #else
          const bool isStone = false;
        #endif
        #ifdef LAND_GOUACHE
          base = landGouache(base, geometricNormal, normal, dist);
        #endif
        #ifdef LEAF_LIGHTING
          bool woody = abs(tileId - 4.0) < 0.5;
          float foliageDetail = 1. - smoothstep(96., 245., dist);
          float leafDetail = 1. - smoothstep(36., 96., dist);
          // Cross the two projections so a vertical face never stretches
          // both the broad masses and the broken tips into the same stripe.
          vec2 leafSheet = vec2(.8 * world.x - .6 * world.z, world.y + dot(world.xz, vec2(.27, .36)));
          vec2 clusterUV = leafSheet / 1.4, tipUV = brush / .45;
          float tipWash = wash(tipUV) - .5;
          clusterUV += vec2(.18, -.15) * tipWash;
          float foliagePaint = sampleBrush(FOLIAGE_DAB, clusterUV, foliageDetail).g - .951;
          float tipPaint = sampleBrush(FOLIAGE_DAB, tipUV, leafDetail).g - .951;
          float leafAlpha = leafClusterAlpha(vLeafCard, world);
          if (leafAlpha < 0.5) discard;
        #endif
        if (reflectionClip > 0.5 && world.y < -0.12) discard;
        #ifdef CAMERA_OCCLUDER
          float cutCoverage = 1.;
          if (reflectionClip < 0.5 && occluderEnabled > 0.5) {
            if (dist < 0.85) discard;
            vec3 ray = subject - cameraPosition;
            float reach = length(ray);
            vec3 axis = ray / max(reach, .001);
            float along = dot(world - cameraPosition, axis);
            #ifdef PASSAGE_CUTOUT
              // Recede all overhead racemes close to the lens. Beyond that,
              // feather a capsule around the full silhouette, including feet.
              float gap = length(world - cameraPosition - axis * along);
              float keep = smoothstep(1.35, 3.75, dist);
              if (along > 0. && along < reach - .18 && world.y > playerFootY - .04) {
                float span = mix(1.35, 1.02, clamp(along / max(reach, .01), 0., 1.));
                keep = min(keep, smoothstep(span, span + .82, gap));
              }
              // Let MSAA dither sample coverage instead of crawling screen noise.
              if (keep < .08) discard;
              cutCoverage = keep;
            #else
            bool support = all(lessThanEqual(abs(world.xz - standingRoof.xy), standingRoof.zw));
            if (!support && world.y > playerFootY + 0.48 && along > 0.25 && along < reach - 0.65 &&
                (world.y - (cameraPosition.y + axis.y * along)) < 0.72) {
              float gap = length(world - cameraPosition - axis * along);
              float radius = 0.42 + min(0.52, along * 0.075);
              float keep = smoothstep(radius - .05, radius + .12, gap);
              if (keep < 0.18) discard;
              // Only the outer ten centimetres share samples with the backdrop.
              cutCoverage = smoothstep(radius - .005, radius + .095, gap);
            }
            #endif
          }
        #endif
        float contactAO = 1.0;
        #if defined(GROUND_BLEND) || (defined(USE_GOUACHE_ATLAS) && !defined(LAND_GOUACHE))
          if (dot(vGround, vGround) > 0.001) {
            float root = 1.0 - smoothstep(0.0, 0.36, vRawLocalY);
            base = mix(base, vGround, 0.78 * root);
            normal = normalize(mix(normal, vec3(0.0, 1.0, 0.0), 0.60 * root));
            contactAO = 1.0 - .14 * root * root;
            contactAO *= 1.0 - .22 * root;
          } else if (vRawLocalY < .75) {
            float stain = wash(world.xz * 1.85);
            float rootY = vRawLocalY + (stain - .5) * .34;
            float root = 1.0 - smoothstep(-0.35, 0.58, rootY);
            vec3 shore = vec3(0.86, 0.69, 0.42);
            vec3 moss = mix(vec3(.107,.402,.175), vec3(.279,.584,.076), stain);
            float inland = smoothstep(2.4, 3.5, world.y);
            vec3 earth = mix(shore, moss, inland);
            base = mix(base, earth, root * (.44 + stain * .20));
            contactAO = 1.0 - mix(.055, .24, inland) * (1.0 - smoothstep(-.19, .27, rootY));
            contactAO *= 1.0 - .16 * inland * (1.0 - smoothstep(-.12, .38, rootY));
          }
        #endif
        #ifdef LEAF_LIGHTING
          if (!woody && !isStone) {
            vec3 dome = normalize(vec3(normal.x * .45, max(.42, normal.y + .58), normal.z * .45));
            normal = normalize(mix(normal, dome, .30));
          }
        #endif
        float lambert=dot(normal,sun);
        float cloudShade = cloudShadowAt(world.xz, time);
        if(world.y<238.) cloudShade=max(cloudShade,floatingShadow(world.xz,time));
        float sunlightFactor = sunlight(geometricNormal) * (1. - .48 * cloudShade);
        float paint=wash(brush*1.4)*.055+wash(brush*.33)*.09-.065;
        #ifdef LEAF_LIGHTING
          float leafDab = .76 * (wash(clusterUV) - .5) + 2.25 * foliagePaint
                        + leafDetail * (.58 * tipWash + 1.55 * tipPaint);
          if (!woody && !isStone) lambert += foliageDetail * clamp(leafDab, -.52, .52);
          float wrapped = clamp((lambert + 0.44) / 1.44, 0.0, 1.0);
          float tips = smoothstep(.78, .88, wrapped);
          float wet = .30 * smoothstep(.18, .28, wrapped)
                    + .44 * smoothstep(.46, .57, wrapped) + .26 * tips;
          float bands = (woody ? wrapped : mix(wet, wrapped, .16)) * mix(.20, 1.0, sunlightFactor);
        #elif defined(LAND_GOUACHE)
          float snowLight=1.-smoothstep(741.,806.,length(world.xz-vec2(-40.,-1060.)));
          float landLight = lambert + paint * (1.0 + 1.65 * (1.0 - abs(geometricNormal.y)));
          float bands = mix(mineralBands(landLight),.32+.66*smoothstep(-.57,1.,landLight),snowLight)*sunlightFactor;
        #else
          float light=lambert+paint;
          float bands=(.22*smoothstep(-.35,-.13,light)+.52*smoothstep(-.04,.22,light)+.26*smoothstep(.47,.73,light))*sunlightFactor;
        #endif
        if (isStone) bands = mineralBands(lambert) * sunlightFactor;
        vec3 cool=base*coolShadowTint+shadowLift*(.72+normal.y*.23);
        vec3 warm=base*warmTint+warmLift;
        vec3 color=mix(cool,warm,bands)*(1.+paint);
        #ifdef LEAF_LIGHTING
          vec3 transmit = pow(clamp(dot(-view, sun), 0.0, 1.0), 3.0) * 0.16 * warmTint * sunlightFactor;
          // Bark painted into the crown catches warm bounce instead of leaf transmission.
          if (woody) {
            color += vec3(.096, .048, .062) * (1.0 - smoothstep(.0, .56, bands));
            color *= mix(vec3(1.), vec3(.69, .76, .83), vCrownShade.x);
          } else if (!isStone) {
            color += transmit * vec3(.94, 1.0, .36);
            // Translucent maple and ginkgo leaves glow even when viewed
            // against the sun. Preserve the cooler bark in the same atlas.
            float autumn = 1. - smoothstep(265.,325.,length(world.xz-vec2(940.,430.)));
            color += autumn * base * vec3(.54,.39,.09) * (.47+.53*max(0.,-lambert));
            color += vec3(.069, .058, .006) * warmTint * tips * sunlightFactor;
            color = mix(color, hazeColor, .105 * (1.0 - bands));
            float pocket = vCrownShade.y * (1. - smoothstep(-.65, .35, geometricNormal.y));
            color *= mix(vec3(1.), vec3(.75, .81, .89), pocket);
            // Resolved alpha stores ink weight. Keep the cut edge in RGB only.
            color = mix(color * 1.06, color, smoothstep(0.48, 0.68, leafAlpha));
          }
        #elif !defined(LAND_GOUACHE)
          float rimStrength = isStone ? 0.0 : 1.0;
          color+=pow(1.-clamp(dot(normal,view),0.,1.),3.)*max(0.,lambert)*rimTint*rimStrength;
        #endif
        color *= mix(vec3(1.), vec3(.83, .97, 1.04), cloudShade);
        color*=mix(vec3(1.),vec3(.47,.54,.71),moonGlow);
        #if defined(USE_GOUACHE_ATLAS) && !defined(LAND_GOUACHE) && !defined(LEAF_LIGHTING)
          // SOFT_FUR is atlas tile 7 on Hefeng and the neighbours. Preserve
          // black eyes and the light muzzle when the woodblock tones compress.
          float furLift = 0.;
          if (tileId == 7. && dist < 42.) {
            float pigmentLum = dot(base, vec3(.2126,.7152,.0722));
            float darkFur = smoothstep(.005,.024,pigmentLum) * (1. - smoothstep(.13,.46,pigmentLum));
            furLift = darkFur * (1. - smoothstep(20.,42.,dist))
                    * (.72 * moonGlow + (activeStyle == 1 ? .38 : 0.));
            float softRim = pow(1. - clamp(abs(dot(normal,view)),0.,1.), 2.);
            color += furLift * (vec3(.023,.026,.037) + softRim * vec3(.058,.076,.094));
          }
        #endif
        if (lanternGlow > .05 && dist < 64.)
          color += lanternTint * (base * 1.16 + .19) * localBounce(normal) * (1. - smoothstep(48.,64.,dist));
        color *= contactAO;
        float peak=max(color.r,max(color.g,color.b));
        if(peak>.76 && dist<58.){
          float shoulder=.76+.22*(1.-exp(-4.55*(peak-.76)));
          color*=mix(shoulder/peak,1.,smoothstep(24.,58.,dist));
        }
        float altitude=smoothstep(168.,460.,cameraPosition.y);
        float haze=smoothstep(mix(150.,600.,altitude),mix(2600.,5600.,altitude),dist);
        haze=mix(haze,1.,mist*.72*smoothstep(8.,245.,dist));
        // Keep the subject and the silhouettes of distant painted buildings legible
        // before any of the three paper finishes is applied.
        #if !defined(LAND_GOUACHE) && !defined(LEAF_LIGHTING)
          haze *= .78 + .22 * smoothstep(270., 540., dist);
        #endif
        color=mix(color,mix(hazeColor,cloudHighlight,mist*.48),haze);
        if (dawnMist > 0. && world.y < 34. && dist > 12.) {
          float drift = wash(world.xz * .019 + vec2(time * .008, -.004 * time));
          float valley = 1. - smoothstep(5. + 9. * drift, 34., world.y);
          vec3 vapor = mix(vec3(.61,.84,.82), vec3(1.,.79,.68), .22 + .53 * drift);
          color = mix(color, vapor, dawnMist * valley * smoothstep(12.,128.,dist) * (.26 + .22 * drift));
        }
        #ifdef LEAF_LIGHTING
          float outlineWeight = 0.03;
        #elif defined(LAND_GOUACHE)
          float outlineWeight = 0.10;
        #elif defined(USE_GOUACHE_ATLAS)
          float outlineWeight = tileId == 0.0 ? 0.36 : 0.68;
        #else
          float outlineWeight = 0.60;
        #endif
        if (isStone) outlineWeight = 0.22;
        float portAir = (1. - smoothstep(34., 98., distance(cameraPosition.xz, vec2(-26.,558.))))
                      * (1. - smoothstep(8., 38., abs(cameraPosition.y))) * smoothstep(.2, .6, view.z);
        if (portAir > 0. && dist > 54. && world.y < 285.) {
          float bank = wash(world.xz * .012);
          float depth = smoothstep(54., 88., dist) * portAir * (1. - smoothstep(205.,285.,world.y));
          float mistLine = .036 + .055 * bank;
          float ridge = smoothstep(mistLine - .06, mistLine, -view.y);
          vec3 blue = mix(hazeColor * vec3(.32,.57,.68), skyHorizon * vec3(.64,.81,.9), ridge);
          color = mix(color, blue, depth * (.54 + .32 * ridge));
          float veil = depth * smoothstep(mistLine, mistLine + .048, -view.y);
          // Only ground and tree silhouettes form the port's misty ridge.
          // A fully dissolved ridge reveals the real, shaded cloud behind it.
          ${kind === 'land' || kind === 'leaves' ? 'if (veil > .985) discard;' : ''}
          if (veil > 0.) color = mix(color, daylightSky(-view,time), veil);
          outlineWeight *= 1. - veil;
        }
        #if defined(USE_GOUACHE_ATLAS) && !defined(LAND_GOUACHE) && !defined(LEAF_LIGHTING)
          outlineWeight *= 1. - .28 * furLift;
        #endif
        #if defined(CAMERA_OCCLUDER) && defined(ALPHA_TO_COVERAGE)
          gl_FragColor = vec4(color, cutCoverage);
        #else
          gl_FragColor=vec4(color,outlineWeight);
        #endif
      }`,
  })
  Object.assign(material.defaultAttributeValues, { uv1: [0, 0], floraRoot: [0], instanceGround: [0, 0, 0] })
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
    // Derive orientation from the sun alone. Rebuild the position from
    // snapped light-space coordinates so even depth stays bit-stable.
    this.position.copy(daylight.state.sunDirection)
    this.lookAt(0, 0, 0)
    const texel = (this.right - this.left) / 2048
    this.position.set(0, 0, 0)
    for (let i = 0; i < 3; i++) {
      const axis = this.axis.set(0, 0, 0).setComponent(i, 1).applyQuaternion(this.quaternion)
      const offset = focus.dot(axis) + (i === 2 ? 210 : 0)
      this.position.addScaledVector(axis, Math.round(offset / texel) * texel)
    }
    this.updateMatrixWorld()
  }
}

export const painterlyPostGLSL = `
varying vec2 screenUV;
uniform sampler2D image,zBuffer;
uniform vec2 texel, planes;
uniform int styleMode;
${noiseGLSL}
float linearDepth(vec2 coord){
  float depth=texture2D(zBuffer,coord).r;
  return planes.x*planes.y/(planes.y-depth*(planes.y-planes.x));
}
float ink(vec2 coord,vec2 axis,float depth){
  float left=linearDepth(coord-axis)-depth, right=linearDepth(coord+axis)-depth;
  // Both neighbours recede on a single-pixel rail. Let multisample
  // coverage describe its width instead of inking it twice.
  float thin = smoothstep(.006,.035,min(left,right)/max(depth,2.));
  return smoothstep(.013,.048,(left+right)/max(depth,2.)) * (1. - .82 * thin);
}
void main(){
  vec2 coord = screenUV;
  float depth=linearDepth(coord);
  float edge=max(ink(coord,vec2(texel.x,0.),depth),ink(coord,vec2(0.,texel.y),depth));
  vec4 surface=texture2D(image,coord);
  vec3 color=surface.rgb;
  // Unmarked opaque passes (sky and sea) write 1.0. Only gouache
  // encodes ink coverage.
  float outlineWeight = surface.a;
  if (outlineWeight > .99) outlineWeight = 0.0;
  edge *= outlineWeight;
  vec2 halfPixel = .5 * texel;
  vec3 neighbors=(texture2D(image,coord+halfPixel).rgb+texture2D(image,coord-halfPixel).rgb
    +texture2D(image,coord+vec2(halfPixel.x,-halfPixel.y)).rgb+texture2D(image,coord+vec2(-halfPixel.x,halfPixel.y)).rgb)*.25;
  vec2 paper = gl_FragCoord.xy;
  float grain = hash21(paper) - .5;
  float nearInk = 1. - smoothstep(72., 195., depth);
  float lum = dot(color, vec3(.2126,.7152,.0722));
  if (styleMode == 1) {
    // Five bokashi values, with the paper grain running across the block.
    float quantizedLum = floor(lum * 4. + .5) * .25;
    float tone = mix(lum, quantizedLum, 0.42);
    color *= (tone + .035) / (lum + .035);
    color = mix(color, color * vec3(.55,.84,1.10) + vec3(.003,.012,.031),
      .68 * (1. - smoothstep(.035,.42,lum)));
    color += vec3(.087,.017,.003) * smoothstep(.48,.91,lum);
    color = mix(color, vec3(.007,.019,.034), min(.92,edge*1.16)*nearInk);
    float baren = wash(paper * vec2(.019,.56) + .68 * wash(paper*.013)) - .5;
    color *= 1. + .072 * baren + .018 * grain;
  } else if (styleMode == 2) {
    float pooling = max(edge, .58 * smoothstep(.025,.19,length(color-neighbors))) * nearInk;
    color = mix(color, neighbors, .32);
    color = mix(color, vec3(1.,.992,.949), .029 + .19*smoothstep(.09,.86,lum));
    color = mix(vec3(dot(color,vec3(.2126,.7152,.0722))), color, 1. + .32 * pooling);
    color *= 1. - .28 * pooling;
    float fiber = wash(paper * vec2(.43,.083)) + wash(vec2(paper.x+.37*paper.y,paper.y)*vec2(.089,.55)) - 1.;
    color *= 1. + .068 * fiber + .031 * grain;
  } else {
    color=mix(color,neighbors,.19 + .16 * edge);
    color=mix(color,color*vec3(.18,.32,.44)+vec3(.011,.025,.038),edge*.335*nearInk);
    color*=1.+grain*.036;
    color+=vec3(.018,.012,.004)*smoothstep(.38,.94,lum);
  }
  color=max(vec3(0.),color);
  gl_FragColor=vec4(color,1.);
  #include <colorspace_fragment>
}`

// A pier batch spans all five islands. A single visible piling (or crown in
// a grove) otherwise submits the entire batch to both auxiliary cameras.
// Compact only static batches, preserving instance order and per-instance
// pigments. Three uploads changed attributes once per renderer.render call.
class AuxiliaryInstances {
  private frustum = new THREE.Frustum()
  private matrix = new THREE.Matrix4()
  private sphere = new THREE.Sphere()
  private saved = new WeakMap<THREE.InstancedBufferAttribute, THREE.BufferAttribute>()
  private edited: THREE.InstancedBufferAttribute[] = []
  private batches: THREE.InstancedMesh[] = []
  private counts: number[] = []

  frame(camera: THREE.Camera) {
    this.frustum.setFromProjectionMatrix(this.matrix.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse))
  }

  private save(attribute: THREE.InstancedBufferAttribute) {
    let copy = this.saved.get(attribute)
    if (!copy) {
      copy = attribute.clone()
      this.saved.set(attribute, copy)
    } else copy.array.set(attribute.array)
    this.edited.push(attribute)
    attribute.needsUpdate = true
  }

  compact(mesh: THREE.InstancedMesh) {
    if (mesh.count < 2 || !mesh.frustumCulled || !(mesh.userData.cullMainInstances === true || mesh.userData.reflectGeometry ||
        mesh.name === 'TimberPierModule' || mesh.name === 'LayeredCliffRock' || mesh.name === 'MossRock')) return
    mesh.updateWorldMatrix(true, false)
    if (!this.frustum.intersectsObject(mesh)) return
    const geometry = mesh.geometry
    if (!geometry.boundingSphere) geometry.computeBoundingSphere()
    const ground = geometry.getAttribute('instanceGround')
    const matrix = mesh.instanceMatrix, tint = mesh.instanceColor
    let kept = 0, packed = false
    for (let i = 0; i < mesh.count; i++) {
      mesh.getMatrixAt(i, this.matrix)
      this.sphere.copy(geometry.boundingSphere!).applyMatrix4(this.matrix.premultiply(mesh.matrixWorld))
      this.sphere.radius += .3 // covers the maximum .24 m wind displacement
      if (!this.frustum.intersectsSphere(this.sphere)) continue
      if (kept !== i) {
        if (!packed) {
          this.save(matrix)
          if (tint) this.save(tint)
          if (ground instanceof THREE.InstancedBufferAttribute) this.save(ground)
          packed = true
        }
        matrix.copyAt(kept, matrix, i)
        tint?.copyAt(kept, tint, i)
        if (ground instanceof THREE.InstancedBufferAttribute) ground.copyAt(kept, ground, i)
      }
      kept++
    }
    if (kept === mesh.count) return
    this.batches.push(mesh)
    this.counts.push(mesh.count)
    mesh.count = kept
  }

  restore() {
    for (const attribute of this.edited) {
      attribute.array.set(this.saved.get(attribute)!.array)
      attribute.needsUpdate = true
    }
    for (let i = 0; i < this.batches.length; i++) this.batches[i].count = this.counts[i]
    this.edited.length = this.batches.length = this.counts.length = 0
  }
}

export interface GpuStageSample {
  seq: number
  shadowMs: number
  reflectionMs: number
  mainMs: number
  postMs: number
  totalMs: number
}

export interface GpuQuerySlot {
  shadow: WebGLQuery
  reflect: WebGLQuery
  main: WebGLQuery
  post: WebGLQuery
  pending: boolean
  tainted?: boolean
}

export interface GpuTimerState {
  gpuShadowMs: number | null
  gpuReflectionMs: number | null
  gpuMainMs: number | null
  gpuPostMs: number | null
  gpuMs: number | null
  gpuSampleSeq: number
  gpuRawAvailableCount: number
  gpuValidCompletedCount: number
  gpuDiscardedCount: number
  gpuCompletedQueue: GpuStageSample[]
  gpuQueries: GpuQuerySlot[]
}

export interface GpuTimerGlLike {
  readonly QUERY_RESULT_AVAILABLE: number
  readonly QUERY_RESULT: number
  isContextLost(): boolean
  getParameter(pname: number): unknown
  getQueryParameter(query: WebGLQuery, pname: number): unknown
  createQuery(): WebGLQuery | null
}

const isRawNonNegFinite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v >= 0

export function buildFramePerfSnapshot(
  rawWorkMs: unknown,
  m: Record<string, unknown> | null | undefined,
  camYaw: unknown,
) {
  const numOrNullOrUndef = (v: unknown) =>
    typeof v === 'number' && Number.isFinite(v) ? v : v === null ? null : undefined
  return {
    workMs: isRawNonNegFinite(rawWorkMs) ? Math.round(rawWorkMs * 1000) / 1000 : undefined,
    shadowMs: isRawNonNegFinite(m?.shadowMs) ? m.shadowMs : undefined,
    reflectionMs: isRawNonNegFinite(m?.reflectionMs) ? m.reflectionMs : undefined,
    mainMs: isRawNonNegFinite(m?.mainMs) ? m.mainMs : undefined,
    postMs: isRawNonNegFinite(m?.postMs) ? m.postMs : undefined,
    gpuTimerSupported: typeof m?.gpuTimerSupported === 'boolean' ? m.gpuTimerSupported : undefined,
    gpuShadowMs: numOrNullOrUndef(m?.gpuShadowMs),
    gpuReflectionMs: numOrNullOrUndef(m?.gpuReflectionMs),
    gpuMainMs: numOrNullOrUndef(m?.gpuMainMs),
    gpuPostMs: numOrNullOrUndef(m?.gpuPostMs),
    gpuMs: numOrNullOrUndef(m?.gpuMs),
    gpuSampleSeq: isRawNonNegFinite(m?.gpuSampleSeq) ? m.gpuSampleSeq : undefined,
    gpuRawAvailableCount: isRawNonNegFinite(m?.gpuRawAvailableCount) ? m.gpuRawAvailableCount : undefined,
    gpuValidCompletedCount: isRawNonNegFinite(m?.gpuValidCompletedCount) ? m.gpuValidCompletedCount : undefined,
    gpuDiscardedCount: isRawNonNegFinite(m?.gpuDiscardedCount) ? m.gpuDiscardedCount : undefined,
    gpuCompletedQueue: Array.isArray(m?.gpuCompletedQueue) ? m.gpuCompletedQueue : undefined,
    calls: isRawNonNegFinite(m?.calls) ? m.calls : undefined,
    triangles: isRawNonNegFinite(m?.triangles) ? m.triangles : undefined,
    camYaw: typeof camYaw === 'number' && Number.isFinite(camYaw) ? camYaw : undefined,
  }
}

export function pollAndAcquireGpuQuerySlot(
  state: GpuTimerState,
  gl: GpuTimerGlLike,
  ext: { TIME_ELAPSED_EXT: number; GPU_DISJOINT_EXT: number },
  queueCap = 256,
): GpuQuerySlot | undefined {
  if (gl.isContextLost()) return undefined
  const disjoint = Boolean(gl.getParameter(ext.GPU_DISJOINT_EXT))
  if (disjoint) {
    for (const s of state.gpuQueries) {
      if (s.pending) s.tainted = true
    }
  }
  for (const slot of state.gpuQueries) {
    if (!slot.pending) continue
    const available = Boolean(gl.getQueryParameter(slot.post, gl.QUERY_RESULT_AVAILABLE))
    if (!available) continue
    state.gpuRawAvailableCount++
    if (!disjoint && !slot.tainted) {
      const rawS = gl.getQueryParameter(slot.shadow, gl.QUERY_RESULT)
      const rawR = gl.getQueryParameter(slot.reflect, gl.QUERY_RESULT)
      const rawM = gl.getQueryParameter(slot.main, gl.QUERY_RESULT)
      const rawP = gl.getQueryParameter(slot.post, gl.QUERY_RESULT)
      if (isRawNonNegFinite(rawS) && isRawNonNegFinite(rawR) && isRawNonNegFinite(rawM) && isRawNonNegFinite(rawP)) {
        const sNs = rawS, rNs = rawR, mNs = rawM, pNs = rawP
        const shadowMs = Math.round(sNs / 1e3) / 1e3
        const reflectionMs = Math.round(rNs / 1e3) / 1e3
        const mainMs = Math.round(mNs / 1e3) / 1e3
        const postMs = Math.round(pNs / 1e3) / 1e3
        const totalMs = Math.round((sNs + rNs + mNs + pNs) / 1e3) / 1e3
        state.gpuShadowMs = shadowMs
        state.gpuReflectionMs = reflectionMs
        state.gpuMainMs = mainMs
        state.gpuPostMs = postMs
        state.gpuMs = totalMs
        state.gpuSampleSeq++
        state.gpuValidCompletedCount++
        state.gpuCompletedQueue.push({
          seq: state.gpuSampleSeq,
          shadowMs,
          reflectionMs,
          mainMs,
          postMs,
          totalMs,
        })
        if (state.gpuCompletedQueue.length > queueCap) state.gpuCompletedQueue.shift()
      } else {
        state.gpuDiscardedCount++
      }
    } else {
      state.gpuDiscardedCount++
    }
    slot.pending = false
    slot.tainted = false
  }
  let freeSlot = state.gpuQueries.find(s => !s.pending)
  if (!freeSlot && state.gpuQueries.length < 6) {
    const qs = gl.createQuery(), qr = gl.createQuery(), qm = gl.createQuery(), qp = gl.createQuery()
    if (qs && qr && qm && qp) {
      freeSlot = { shadow: qs, reflect: qr, main: qm, post: qp, pending: false, tainted: false }
      state.gpuQueries.push(freeSlot)
    }
  }
  if (freeSlot) freeSlot.tainted = false
  return freeSlot
}

export class PixelRenderer {
  private auxiliary?: AuxiliaryInstances
  readonly renderer: THREE.WebGLRenderer
  private target = new THREE.WebGLRenderTarget(1, 1, {
    depthTexture: new THREE.DepthTexture(1, 1), samples: 4, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter,
  })
  private reflectionTarget = new THREE.WebGLRenderTarget(1, 1, { minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter })
  private mirrorCamera = new THREE.PerspectiveCamera()
  private hiddenFromMirror: THREE.Object3D[] = []
  private reflectionBounds = new THREE.Sphere()
  private mirrorOriginals = new Map<THREE.Mesh, THREE.BufferGeometry>()
  private mainFrustum = new THREE.Frustum()
  private viewProjection = new THREE.Matrix4()
  private frustumBounds = new THREE.Box3()
  private seaBounds = new THREE.Box3()
  private shadows = new THREE.WebGLRenderTarget(2048, 2048, { depthTexture: new THREE.DepthTexture(2048, 2048) })
  private depth = new THREE.MeshDepthMaterial({ side: THREE.DoubleSide, colorWrite: false })
  private depthSway = swayDepthMaterial()
  private light = new ShadowCamera()
  private disposed = false
  private screen = new THREE.Scene()
  private quad: THREE.Mesh<THREE.PlaneGeometry, THREE.ShaderMaterial>
  private lens = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1)
  private uniforms = {
    image: { value: this.target.texture }, zBuffer: { value: this.target.depthTexture },
    texel: { value: new THREE.Vector2() }, planes: { value: new THREE.Vector2() }, styleMode: { value: 0 },
  }
  style = 0
  private shadowCalls = 0
  private shadowTriangles = 0
  private reflectionCalls = 0
  private reflectionTriangles = 0
  private shadowMs = 0
  private reflectionMs = 0
  private mainMs = 0
  private postMs = 0
  private gpuTimer: GpuTimerState = {
    gpuShadowMs: null,
    gpuReflectionMs: null,
    gpuMainMs: null,
    gpuPostMs: null,
    gpuMs: null,
    gpuSampleSeq: 0,
    gpuRawAvailableCount: 0,
    gpuValidCompletedCount: 0,
    gpuDiscardedCount: 0,
    gpuCompletedQueue: [],
    gpuQueries: [],
  }
  private gpuTimerExt: { TIME_ELAPSED_EXT: number; GPU_DISJOINT_EXT: number } | null | undefined = undefined

  private resolveGpuTimerExt() {
    if (this.gpuTimerExt !== undefined) return this.gpuTimerExt
    const gl = this.renderer.getContext?.() as WebGL2RenderingContext | undefined
    if (gl && typeof gl.createQuery === 'function') {
      this.gpuTimerExt = (gl.getExtension('EXT_disjoint_timer_query_webgl2') as { TIME_ELAPSED_EXT: number; GPU_DISJOINT_EXT: number } | null) ?? null
    } else if (gl) {
      this.gpuTimerExt = null
    }
    return this.gpuTimerExt ?? null
  }

  get metrics() {
    const { calls, triangles } = this.renderer.info.render
    const gt = this.gpuTimer
    return { calls, triangles, mainCalls: calls - this.shadowCalls - this.reflectionCalls - 1,
      mainTriangles: triangles - this.shadowTriangles - this.reflectionTriangles - 2,
      reflectionCalls: this.reflectionCalls, reflectionTriangles: this.reflectionTriangles,
      postCalls: 1, postTriangles: 2, shadowCalls: this.shadowCalls, shadowTriangles: this.shadowTriangles,
      shadowMs: this.shadowMs, reflectionMs: this.reflectionMs, mainMs: this.mainMs, postMs: this.postMs,
      gpuTimerSupported: Boolean(this.resolveGpuTimerExt()),
      gpuShadowMs: gt.gpuShadowMs, gpuReflectionMs: gt.gpuReflectionMs, gpuMainMs: gt.gpuMainMs, gpuPostMs: gt.gpuPostMs,
      gpuMs: gt.gpuMs, gpuSampleSeq: gt.gpuSampleSeq,
      gpuRawAvailableCount: gt.gpuRawAvailableCount,
      gpuValidCompletedCount: gt.gpuValidCompletedCount,
      gpuDiscardedCount: gt.gpuDiscardedCount,
      gpuCompletedQueue: gt.gpuCompletedQueue,
      width: this.target.width, height: this.target.height }
  }

  constructor(canvas: HTMLCanvasElement) {
    this.renderer = new THREE.WebGLRenderer({ canvas, powerPreference: 'high-performance' })
    this.renderer.info.autoReset = false
    const depthTexture = this.shadows.depthTexture!
    depthTexture.compareFunction = THREE.LessEqualCompare
    depthTexture.minFilter = depthTexture.magFilter = THREE.LinearFilter
    shadowMap.value = depthTexture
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
    this.quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), new THREE.ShaderMaterial({
      uniforms: this.uniforms, depthTest: false, depthWrite: false,
      vertexShader: `varying vec2 screenUV; void main(){screenUV=uv;gl_Position=vec4(position.xy,0.,1.);}`,
      fragmentShader: painterlyPostGLSL,
    }))
    this.screen.add(this.quad)
    this.resize()
  }

  dispose() {
    if (this.disposed) return
    this.disposed = true
    // A replacement renderer may already own the shared world bindings.
    if (shadowMap.value === this.shadows.depthTexture) shadowMap.value = null
    if (seaReflection.value === this.reflectionTarget.texture) {
      seaReflection.value = null
      seaReflectionStrength.value = 0
    }
    this.screen.remove(this.quad)
    this.quad.geometry.dispose()
    this.quad.material.dispose()
    this.depth.dispose()
    this.depthSway.dispose()
    this.target.dispose()
    this.shadows.dispose()
    this.reflectionTarget.dispose()
    this.auxiliary = undefined
    this.renderer.dispose()
  }

  resize(style = this.style) {
    if (this.disposed) return
    this.style = style
    const target = renderSize(innerWidth, innerHeight, devicePixelRatio, style)
    this.renderer.setSize(target.width, target.height, false)
    this.target.setSize(target.width, target.height)
    const half = Math.min(.5, 768 / target.width, 432 / target.height)
    this.reflectionTarget.setSize(Math.max(1, Math.floor(target.width * half)), Math.max(1, Math.floor(target.height * half)))
    this.uniforms.texel.value.set(1 / this.target.width, 1 / this.target.height)
    this.uniforms.styleMode.value = styles[style].index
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
    const coastline=scene.userData.coastReflection ?? 1
    if(coastline<=0) return
    if (!this.target || this.target.width < 4 || this.target.height < 4 || !this.reflectionTarget) return
    const context = this.renderer.getContext?.()
    if (!context || context.isContextLost()) return

    const mirror = this.mirrorCamera
    camera.getWorldQuaternion(mirror.quaternion)
    mirror.position.setFromMatrixPosition(camera.matrixWorld)
    if (mirror.position.y <= -.5 || mirror.position.y >= 108 || !this.seaInView(scene, camera)) return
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
    const bounds=this.reflectionBounds ??= new THREE.Sphere()
    const instances = this.auxiliary ??= new AuxiliaryInstances()
    instances.frame(mirror)
    try {
      scene.traverseVisible(object => {
        let omit=object.userData.noReflect===true
        if(!omit && object instanceof THREE.Mesh && object.frustumCulled){
          const source=object instanceof THREE.InstancedMesh?object:object.geometry
          if(!source.boundingSphere) source.computeBoundingSphere()
          bounds.copy(source.boundingSphere!).applyMatrix4(object.matrixWorld)
          const radius=bounds.radius, distance=bounds.center.distanceToSquared(mirror.position)
          omit=bounds.center.y+radius<-.16 || distance>(radius+640)**2 ||
            (radius<38 && (distance>(radius*82+56)**2 || bounds.center.y-radius>105))
        }
        if (omit) {
          hidden.push(object)
          object.visible = false
        } else if (object instanceof THREE.Mesh && object.userData.reflectGeometry instanceof THREE.BufferGeometry) {
          originals.set(object, object.geometry)
          object.geometry = object.userData.reflectGeometry
        }
        if (object.visible && object instanceof THREE.InstancedMesh) instances.compact(object)
      })
      reflectionClip.value = 1
      this.renderer.setRenderTarget(this.reflectionTarget)
      this.renderer.render(scene, mirror)
      this.reflectionCalls = this.renderer.info.render.calls - this.shadowCalls
      this.reflectionTriangles = this.renderer.info.render.triangles - this.shadowTriangles
      seaReflection.value = this.reflectionTarget.texture
      seaReflectionStrength.value = coastline*(1 - THREE.MathUtils.smoothstep(camera.position.y,68,108))
    } finally {
      reflectionClip.value = 0
      instances.restore()
      for (const [mesh, geometry] of originals) mesh.geometry = geometry
      originals.clear()
      for (const object of hidden) object.visible = true
      hidden.length = 0
    }
  }

  draw(scene: THREE.Scene, camera: THREE.PerspectiveCamera, focus: THREE.Vector3, footY = focus.y - 2.18, roof: RoofBounds = noRoof) {
    if (this.disposed) return
    if(camera.far !== 7200) {
      camera.far=7200
      camera.updateProjectionMatrix()
    }
    this.renderer.info.reset()
    activeStyle.value = this.uniforms.styleMode?.value ?? 0
    if (this.shadows) shadowMap.value = this.shadows.depthTexture
    this.shadowCalls = this.shadowTriangles = 0
    standingRoof.value.set(...roof)
    playerFootY.value = footY
    subject.value.set(focus.x, footY + 0.95, focus.z)
    sun.copy(daylight.state.sunDirection)
    this.light.frame(focus)
    lightSpace.value.multiplyMatrices(this.light.projectionMatrix, this.light.matrixWorldInverse)
    const gl = this.renderer.getContext?.() as WebGL2RenderingContext | undefined
    const ext = this.resolveGpuTimerExt()
    let activeGpuSlot: GpuQuerySlot | undefined
    if (ext && gl && !gl.isContextLost()) {
      activeGpuSlot = pollAndAcquireGpuQuerySlot(this.gpuTimer, gl, ext)
    }
    const beginStage = (q?: WebGLQuery) => { if (q && ext && gl && !gl.isContextLost()) gl.beginQuery(ext.TIME_ELAPSED_EXT, q) }
    const endStage = (q?: WebGLQuery) => { if (q && ext && gl && !gl.isContextLost()) gl.endQuery(ext.TIME_ELAPSED_EXT) }

    const tShadow0 = performance.now()
    beginStage(activeGpuSlot?.shadow)
    const previous = scene.overrideMaterial, background = scene.background, autoClear = this.renderer.autoClear
    this.renderer.setRenderTarget(this.shadows)
    const instances = this.auxiliary ??= new AuxiliaryInstances()
    instances.frame(this.light)
    try {
      scene.traverseVisible(object => {
        if (object instanceof THREE.InstancedMesh && (object.layers.isEnabled(1) || object.layers.isEnabled(2)))
          instances.compact(object)
      })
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
      instances.restore()
      this.light.layers.set(1)
      this.renderer.autoClear = autoClear
      scene.overrideMaterial = previous
      scene.background = background
    }
    endStage(activeGpuSlot?.shadow)
    this.shadowCalls = this.renderer.info.render.calls
    this.shadowTriangles = this.renderer.info.render.triangles
    const tReflect0 = performance.now()
    this.shadowMs = Math.round((tReflect0 - tShadow0) * 1000) / 1000
    let tMain0 = tReflect0
    let mainStageOpen = false
    try {
      beginStage(activeGpuSlot?.reflect)
      this.reflectSea(scene, camera)
      endStage(activeGpuSlot?.reflect)
      tMain0 = performance.now()
      this.reflectionMs = Math.round((tMain0 - tReflect0) * 1000) / 1000
      beginStage(activeGpuSlot?.main)
      mainStageOpen = true
      instances.frame(camera)
      scene.traverseVisible(object => {
        if (object instanceof THREE.InstancedMesh && object.userData.cullMainInstances === true)
          instances.compact(object)
      })
      this.uniforms.planes.value.set(camera.near, camera.far)
      this.renderer.setRenderTarget(this.target)
      this.renderer.render(scene, camera)
    } finally {
      instances.restore()
      if (mainStageOpen) endStage(activeGpuSlot?.main)
      this.renderer.setRenderTarget(null)
    }
    const tPost0 = performance.now()
    this.mainMs = Math.round((tPost0 - tMain0) * 1000) / 1000
    beginStage(activeGpuSlot?.post)
    this.renderer.render(this.screen, this.lens)
    endStage(activeGpuSlot?.post)
    this.postMs = Math.round((performance.now() - tPost0) * 1000) / 1000
    if (activeGpuSlot && ext && gl && !gl.isContextLost()) {
      activeGpuSlot.pending = true
    }
  }

  warmPipelines(scene: THREE.Scene) {
    if (this.disposed) return
    // Force ANGLE D3D11 to compile final DXBC PSOs for every unique Mesh / InstancedMesh / SkinnedMesh
    // material into shadows, 0x-MSAA reflectionTarget, and 4x-MSAA target via 1-triangle draws before gameplay.
    const warmScene = new THREE.Scene()
    const warmCam = new THREE.PerspectiveCamera(58, 16 / 9, .1, 50)
    warmCam.position.set(0, 0, 0)
    warmCam.lookAt(0, 0, -3)
    warmCam.updateMatrixWorld()
    warmCam.updateProjectionMatrix()
    const seen = new Set<string>()
    const savedRanges = new Map<THREE.BufferGeometry, { start: number; count: number }>()
    const tempInstanced: THREE.InstancedMesh[] = []
    scene.traverse(obj => {
      if (!(obj instanceof THREE.Mesh)) return
      const inst = obj instanceof THREE.InstancedMesh
      const skin = obj instanceof THREE.SkinnedMesh
      const mats = Array.isArray(obj.material) ? obj.material : [obj.material]
      for (const mat of mats) {
        if (!mat) continue
        const key = `${mat.uuid}:${inst ? 'I' : skin ? 'S' : 'M'}:${obj.geometry.hasAttribute('color') ? 'C' : ''}:${Boolean((obj as THREE.InstancedMesh).instanceColor) ? 'IC' : ''}`
        if (seen.has(key)) continue
        seen.add(key)
        const geo = obj.geometry
        if (!savedRanges.has(geo)) {
          savedRanges.set(geo, { start: geo.drawRange.start, count: geo.drawRange.count })
          geo.setDrawRange(0, 3)
        }
        if (inst) {
          const proxy = new THREE.InstancedMesh(geo, mat, 1)
          proxy.setMatrixAt(0, new THREE.Matrix4().makeTranslation(0, 0, -3))
          if ((obj as THREE.InstancedMesh).instanceColor) {
            proxy.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array([1, 1, 1]), 3)
          }
          proxy.frustumCulled = false
          proxy.layers.enable(1)
          if (geo.hasAttribute('uv')) proxy.layers.enable(2)
          warmScene.add(proxy)
          tempInstanced.push(proxy)
        } else if (skin && obj.skeleton) {
          obj.skeleton.update()
          const proxy = new THREE.SkinnedMesh(geo, mat)
          proxy.bind(obj.skeleton, obj.bindMatrix)
          proxy.position.set(0, 0, -3)
          proxy.frustumCulled = false
          proxy.layers.enable(1)
          warmScene.add(proxy)
        } else if (!skin) {
          const proxy = new THREE.Mesh(geo, mat)
          proxy.position.set(0, 0, -3)
          proxy.frustumCulled = false
          proxy.layers.enable(1)
          warmScene.add(proxy)
        }
      }
    })
    const prevOverride = warmScene.overrideMaterial, prevAutoClear = this.renderer.autoClear
    try {
      if (this.shadows) {
        this.renderer.setRenderTarget(this.shadows)
        this.light.layers.set(1)
        warmScene.overrideMaterial = this.depth
        this.renderer.render(warmScene, warmCam)
        this.light.layers.set(2)
        warmScene.overrideMaterial = this.depthSway
        this.renderer.render(warmScene, warmCam)
        warmScene.overrideMaterial = prevOverride
        this.light.layers.set(1)
      }
      if (this.reflectionTarget) {
        reflectionClip.value = 1
        this.renderer.setRenderTarget(this.reflectionTarget)
        this.renderer.render(warmScene, warmCam)
        reflectionClip.value = 0
      }
      if (this.target) {
        this.renderer.setRenderTarget(this.target)
        this.renderer.render(warmScene, warmCam)
      }
    } finally {
      this.renderer.autoClear = prevAutoClear
      this.renderer.setRenderTarget(null)
      for (const [geo, r] of savedRanges) geo.setDrawRange(r.start, r.count)
      for (const inst of tempInstanced) inst.dispose()
    }
  }
}
