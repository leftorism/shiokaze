import * as THREE from 'three'
import { noRoof, type RoofBounds } from '../world/archipelagoV2'
import { daylight } from '../world/daylightMoods'

export const styles = [
  { name: '吉卜力水粉原画', scale: 1 }, { name: '绘本微像素', scale: 2 }, { name: '复古脆像素', scale: 3.5 },
]
export const time = { value: 0 }
export const breeze = { value: new THREE.Vector2() }
export const mist = { value: 0 }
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
  void applyWind(inout vec3 world, float rawLocalY) {
    float windMask = sway * smoothstep(0.65, 4.8, rawLocalY);
    world.xz += windMask * .24 * breeze * sin(world.y*.58 + time*1.7 + world.x*.28 + world.z*.21);
  }`

export function swayDepthMaterial() {
  return new THREE.ShaderMaterial({
    side: THREE.DoubleSide, colorWrite: false,
    uniforms: { time, breeze, sway: { value: 1 } },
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
export function gouache(tint: number, kind: 'solid' | 'land' | 'leaves' | 'cloud' | 'painted' = 'solid', occluder = kind === 'leaves') {
  const key = `${tint}-${kind}-${occluder}`
  const cached = materials.get(key)
  if (cached) return cached
  const material = new THREE.ShaderMaterial({
    vertexColors: kind === 'land' || kind === 'painted',
    side: kind === 'painted' ? THREE.DoubleSide : THREE.FrontSide,
    defines: occluder ? { CAMERA_OCCLUDER: 1 } : {},
    uniforms: { ...daylight.uniforms, time, mist, breeze, shadowMap, lightSpace, subject, playerFootY, standingRoof, sun: { value: sun }, tint: { value: new THREE.Color(tint) },
      sway: { value: kind === 'leaves' ? 1 : 0 }, cloud: { value: kind === 'cloud' ? 1 : 0 } },
    vertexShader: `
      uniform float time, sway, cloud, glitterStrength, moonGlow;
      uniform vec2 breeze;
      uniform vec3 tint;
      varying vec3 world, pigment, norm;
      #include <skinning_pars_vertex>
      #include <morphtarget_pars_vertex>
      ${windGLSL}
      void main(){
        float rawLocalY = position.y;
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
          pigment*=instanceColor;
        #endif
        #if defined(USE_COLOR) || defined(USE_COLOR_ALPHA)
          pigment*=color.rgb;
        #endif
        world=(modelMatrix*local).xyz;
        // A low offshore cloud bank leaves the sunset, stars and fireworks above the horizon.
        if(cloud>.5) world.y*=1.-.48*glitterStrength-.14*moonGlow;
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
      uniform float mist, cloud, moonGlow, playerFootY;
      varying vec3 world, pigment, norm;
      ${noiseGLSL}
      #ifdef CAMERA_OCCLUDER
        float bayer4(vec2 pixel){
          const float thresholds[16]=float[16](0.,8.,2.,10.,12.,4.,14.,6.,3.,11.,1.,9.,15.,7.,13.,5.);
          ivec2 cell=ivec2(mod(floor(pixel),4.));
          return (thresholds[cell.y*4+cell.x]+.5)/16.;
        }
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
        float lambert=dot(normal,sun);
        if(cloud>.5){
          vec3 milk=mix(cloudShadow,cloudHighlight,smoothstep(-.64,.22,lambert+normal.y*.5));
          gl_FragColor=vec4(milk*(1.-.52*moonGlow),1.);return;
        }
        #ifdef CAMERA_OCCLUDER
          vec3 ray=subject-cameraPosition;
          float reach=length(ray);
          vec3 axis=ray/max(reach,.001);
          float along=dot(world-cameraPosition,axis);
          bool support=all(lessThanEqual(abs(world.xz-standingRoof.xy),standingRoof.zw));
          if(!support && world.y > playerFootY + 0.48 && along > 0.35 && along < reach - 0.78){
            float gap=length(world-cameraPosition-axis*along);
            float radius=.36+min(.66,along*.08);
            if(gap<radius*.58) discard;
            if(gap<radius && bayer4(gl_FragCoord.xy)>smoothstep(radius*.58,radius,gap)) discard;
          }
        #endif
        vec2 brush=world.xz+world.y*vec2(.48,.63);
        float paint=wash(brush*1.4)*.055+wash(brush*.33)*.09-.065;
        float light=lambert+paint;
        float bands=(.22*smoothstep(-.32,-.17,light)+.52*smoothstep(.02,.14,light)+.26*smoothstep(.51,.68,light))*sunlight(normal);
        vec3 cool=pigment*coolShadowTint+shadowLift*(.72+normal.y*.23);
        vec3 warm=pigment*warmTint+warmLift;
        vec3 color=mix(cool,warm,bands)*(1.+paint);
        color+=pow(1.-clamp(dot(normal,view),0.,1.),3.)*max(0.,lambert)*rimTint;
        color*=mix(vec3(1.),vec3(.47,.54,.71),moonGlow);
        float peak=max(color.r,max(color.g,color.b));
        if(peak>.76 && dist<58.){
          float shoulder=.76+.22*(1.-exp(-4.55*(peak-.76)));
          color*=mix(shoulder/peak,1.,smoothstep(24.,58.,dist));
        }
        float haze=1.-exp(-max(0.,dist-14.)*(.00265+mist*.013));
        haze*=1.-.65*smoothstep(68.,240.,cameraPosition.y);
        color=mix(color,mix(hazeColor,cloudHighlight,mist*.74),haze);
        gl_FragColor=vec4(color,1.);
      }`,
  })
  materials.set(key, material)
  return material
}

export class ShadowCamera extends THREE.OrthographicCamera {
  constructor() {
    super(-52, 52, 52, -52, 1, 420)
    this.layers.set(1)
  }

  frame(focus: THREE.Vector3) {
    this.position.copy(focus).addScaledVector(daylight.state.sunDirection, 210)
    this.lookAt(focus)
    this.updateMatrixWorld()
  }
}

export class PixelRenderer {
  readonly renderer: THREE.WebGLRenderer
  private target = new THREE.WebGLRenderTarget(1, 1, { depthTexture: new THREE.DepthTexture(1, 1), minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter })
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

  get metrics() {
    const { calls, triangles } = this.renderer.info.render
    return { calls, triangles, mainCalls: calls - this.shadowCalls - 1, mainTriangles: triangles - this.shadowTriangles - 2,
      postCalls: 1, postTriangles: 2, shadowCalls: this.shadowCalls, shadowTriangles: this.shadowTriangles,
      width: this.target.width, height: this.target.height }
  }

  constructor(canvas: HTMLCanvasElement) {
    this.renderer = new THREE.WebGLRenderer({ canvas, powerPreference: 'high-performance' })
    this.renderer.info.autoReset = false
    shadowMap.value = this.shadows.depthTexture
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
          vec3 color=texture2D(image,coord).rgb;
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
    this.uniforms.texel.value.set(1 / this.target.width, 1 / this.target.height)
    this.uniforms.scale.value = pixelScale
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
    this.uniforms.planes.value.set(camera.near, camera.far)
    this.renderer.setRenderTarget(this.target)
    this.renderer.render(scene, camera)
    this.renderer.setRenderTarget(null)
    this.renderer.render(this.screen, this.lens)
  }
}
