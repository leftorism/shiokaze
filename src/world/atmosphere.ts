import * as THREE from 'three'
import { daylight, daylightSeaGLSL, daylightSkyGLSL } from './daylightMoods'
import { noiseGLSL, time } from '../render/pixelRenderer'
import { CLOUD_LINE, islandIds, islands, shore } from './islandTerrain'
import type { BoatController } from '../player/boatController'
import { seaArchPillars, seaGate } from './islandLayout'

const vertexShader = `varying vec3 world;
  void main(){world=(modelMatrix*vec4(position,1.)).xyz;gl_Position=projectionMatrix*viewMatrix*vec4(world,1.);}`

function bathymetry() {
  const size = 1024
  const data = new Uint8Array(size * size)
  data.fill(255)
  const step = 1280 / size
  function paint(x: number, z: number, radius: number, depthAt: (x: number, z: number) => number) {
    const left = Math.max(0, Math.floor((640 + x - radius) / step))
    const right = Math.min(size, Math.ceil((640 + x + radius) / step))
    const top = Math.max(0, Math.floor((640 + z - radius) / step))
    const bottom = Math.min(size, Math.ceil((640 + z + radius) / step))
    for (let row = top; row < bottom; row++) for (let col = left; col < right; col++) {
      const depth = depthAt((col + .5) * step - 640, (row + .5) * step - 640)
      const index = row * size + col
      data[index] = Math.min(data[index], Math.max(0, Math.round(8 * depth + 16)))
    }
  }
  for (const id of islandIds) {
    const { x, z, radius } = islands[id]
    paint(x, z, radius * 1.08 + 31, (east, south) => -shore(id, east, south))
  }
  for (const { x, z, radius } of seaArchPillars) {
    paint(x, z, 15, (u, v) => {
      const d = Math.hypot(u - x, (v - z) * .88) - radius
      return d * (.74 + .21 * Math.max(0, d))
    })
  }
  for (const side of [-1, 1]) {
    const x = seaGate.x + side * 3.02, z = seaGate.z + side * 1.98
    paint(x, z, 15, (u, v) => .24 * ((u - x) ** 2 + (v - z) ** 2) - .16)
  }
  const texture = new THREE.DataTexture(data, size, size, THREE.RedFormat)
  texture.minFilter = texture.magFilter = THREE.LinearFilter
  texture.needsUpdate = true
  return texture
}

export function atmosphere(scene: THREE.Scene) {
  const sky = new THREE.Mesh(new THREE.SphereGeometry(1680, 40, 24), new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false,
    vertexShader: `varying vec3 world;
      void main(){
        world=(modelMatrix*vec4(position,1.)).xyz;
        gl_Position=(projectionMatrix*viewMatrix*vec4(world,1.)).xyww;
      }`, uniforms: { ...daylight.uniforms, time },
    fragmentShader: `varying vec3 world;
      uniform float time;
      ${noiseGLSL}
      ${daylightSkyGLSL}
      void main(){
        gl_FragColor=vec4(daylightSky(normalize(world-cameraPosition),time),1.);
      }`,
  }))
  sky.renderOrder = -5
  scene.add(sky)
  const trail = Array.from({ length: 19 }, () => new THREE.Vector2())
  const motion = { value: 0 }
  const vessel = { value: new THREE.Vector4() }
  const gate = { value: new THREE.Vector2(seaGate.x, seaGate.z) }
  const sea = new THREE.Mesh(new THREE.PlaneGeometry(3600, 3600), new THREE.ShaderMaterial({
    uniforms: { ...daylight.uniforms, time, trail: { value: trail }, motion, vessel, gate, coast: { value: bathymetry() } }, vertexShader,
    fragmentShader: `
      varying vec3 world;
      uniform float time, motion;
      uniform sampler2D coast;
      uniform vec2 trail[19];
      uniform vec4 vessel;
      uniform vec2 gate;
      ${daylightSeaGLSL}
      ${noiseGLSL}
      void main(){
        vec2 point=world.xz;
        float depth=texture2D(coast,point / 1280. + .5).r*31.875-2.;
        float large=wash(point*.115+vec2(.04*time,0.));
        float wave=wash(point*vec2(.74,2.25)+vec2(time*.32,-.52*time));
        float ripple=wash(point*vec2(1.8,6.)+vec2(-time*.72,.24*time));
        float shoal=depth+large*4.-1.5;
        vec3 color=daylightSeaBase(shoal);
        color+=vec3(.016,.074,.065)*(large+wave-.84);
        float crest=depth+.4*wave+.42*large+.18*sin(time*1.8+point.x*1.2);
        float foam=1.-smoothstep(.7,1.05,crest);
        foam+= (1.-smoothstep(.024,.16,abs(crest-1.6-.36*sin(time*1.5+point.y))))*smoothstep(.2,.6,wave);
        foam+= (1.-smoothstep(.028,.105,abs(crest-3.2+.45*sin(time+large*4.))))*smoothstep(.43,.73,wave);
        vec2 delta=point-vessel.xy;
        vec2 local=vec2(dot(delta,vessel.zw),dot(delta,vec2(-vessel.w,vessel.z)));
        float hull=length(local/vec2(2.42,.92));
        color*=mix(vec3(.34,.68,.8),vec3(1.),smoothstep(.67,1.64,hull));
        foam+=.64*(1.-smoothstep(.02,.12,abs(hull-1.+wave*.12)));
        for(int side=-1;side<=1;side+=2){
          vec2 leg=point-gate-float(side)*vec2(3.02,1.98);
          float ring=length(leg)+.086*sin(time*1.7)+.19*wave;
          foam+=1.-smoothstep(.035,.15,abs(ring-.94));
          color*=mix(vec3(.38,.7,.83),vec3(1.),smoothstep(.64,1.77,ring));
        }
        if(motion>.04 && length(delta)<16.){
          for(int index=1;index<19;index++){
            vec2 segment=trail[index]-trail[index-1];
            vec2 relative=point-trail[index-1];
            float t=clamp(dot(relative,segment)/max(.001,dot(segment,segment)),0.,1.);
            float ratio=(float(index)-1.+t)/18.;
            float spread=length(relative-segment*t);
            float width=.78+ratio*3.1+wave*.38;
            float crestLine=1.-smoothstep(.036,.38,abs(spread-width));
            float churn=(1.-smoothstep(.22,width,spread))*smoothstep(.26,.76,ripple);
            float strength=(1.-ratio)*smoothstep(.0,.13,ratio)*motion;
            foam=max(foam,(crestLine+churn)*strength);
          }
        }
        float flash=smoothstep(.73,.82,wash(point*vec2(.58,5.)+time*.22))*smoothstep(.49,.74,large);
        color=daylightSeaSurface(color,world-cameraPosition,foam,wave,ripple,flash);
        gl_FragColor=vec4(color,1.);
      }`,
  }))
  sea.rotation.x = -Math.PI / 2
  scene.add(sea)
  const cloudCover = { value: 0 }
  const veil = new THREE.Mesh(new THREE.PlaneGeometry(1350, 1350), new THREE.ShaderMaterial({
    side: THREE.DoubleSide, transparent: true, depthWrite: false, uniforms: { ...daylight.uniforms, time, cloudCover }, vertexShader,
    fragmentShader: `varying vec3 world;
      uniform float time,cloudCover;
      uniform vec3 cloudShadow,cloudHighlight;
      ${noiseGLSL}
      void main(){
        vec2 point=world.xz+vec2(time*.54,120.);
        float body=wash(point*.047)*.64+wash(point*.13)*.27+wash(point*.43)*.09;
        float radius=length(world.xz+vec2(0.,120.));
        float density=smoothstep(.27,.63,body)*smoothstep(36.,88.,radius)*(1.-smoothstep(233.,470.,radius));
        gl_FragColor=vec4(mix(cloudShadow,cloudHighlight,.28+.72*body),density*cloudCover);
      }`,
  }))
  veil.rotation.x = -Math.PI / 2
  veil.position.set(islands.main.x, CLOUD_LINE, islands.main.z)
  scene.add(veil)
  return (boat: BoatController, camera: THREE.Camera) => {
    sky.position.copy(camera.position)
    cloudCover.value = THREE.MathUtils.smoothstep(camera.position.y, 112, CLOUD_LINE) *
      (.81 - .53 * THREE.MathUtils.smoothstep(camera.position.y, CLOUD_LINE, 185))
    veil.visible = cloudCover.value > 0
    motion.value = Math.min(1, Math.abs(boat.speed) * .16)
    vessel.value.set(boat.x, boat.z, Math.sin(boat.yaw), -Math.cos(boat.yaw))
    trail.forEach((point, index) => {
      const past = boat.wake[index] ?? boat.wake.at(-1) ?? boat
      point.set(past.x, past.z)
    })
  }
}
