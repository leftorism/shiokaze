import * as THREE from 'three'
import { noiseGLSL, time } from '../render/pixelRenderer'
import { CLOUD_LINE, islandIds, islands, shore } from './islandTerrain'
import type { BoatController } from '../player/boatController'
import { arch, seaGate } from './islandLayout'

const vertexShader = `varying vec3 world;
  void main(){world=(modelMatrix*vec4(position,1.)).xyz;gl_Position=projectionMatrix*viewMatrix*vec4(world,1.);}`

function bathymetry() {
  const size = 1024
  const data = new Uint8Array(size * size)
  data.fill(255)
  for (const id of islandIds) {
    const { x, z, radius } = islands[id]
    const range = Math.ceil((radius + 41) * 2)
    for (let row = 512 + z * 2 - range; row < 512 + z * 2 + range; row++) {
      for (let col = 512 + x * 2 - range; col < 512 + x * 2 + range; col++) {
        const index = row * size + col
        const depth = -shore(id, col * .5 - 255.75, row * .5 - 255.75)
        data[index] = Math.min(data[index], Math.max(0, Math.round(8 * depth + 16)))
      }
    }
  }
  for (const shoal of [arch, seaGate]) {
    for (let south = -18; south <= 18; south++) for (let east = -28; east <= 28; east++) {
      const index = (512 + shoal.z * 2 + south) * size + 512 + shoal.x * 2 + east
      const radius = Math.hypot(east / 28, south / 18)
      data[index] = Math.min(data[index], 26 + Math.round(170 * radius ** 4))
    }
  }
  const texture = new THREE.DataTexture(data, size, size, THREE.RedFormat)
  texture.minFilter = texture.magFilter = THREE.LinearFilter
  texture.needsUpdate = true
  return texture
}

export function atmosphere(scene: THREE.Scene) {
  const sky = new THREE.Mesh(new THREE.SphereGeometry(660, 40, 24), new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false, vertexShader,
    fragmentShader: `varying vec3 world;
      ${noiseGLSL}
      void main(){
        vec3 ray=normalize(world-cameraPosition);
        float high=max(ray.y,0.);
        vec3 color=mix(vec3(.67,.922,.99),vec3(.064,.494,.90),smoothstep(-.08,.36,high));
        color=mix(color,vec3(.04,.25,.72),smoothstep(.28,.84,high));
        vec2 uv=ray.xz/max(.03,high);
        float streak=wash(uv*vec2(1.4,7.))*.7+wash(uv*vec2(2.5,12.))*.3;
        color+=.16*smoothstep(.55,.87,streak)*smoothstep(.05,.35,high);
        color+=vec3(.36,.23,.10)*pow(max(dot(ray,normalize(vec3(.55,.83,.36))),0.),12.);
        gl_FragColor=vec4(color,1.);
      }`,
  }))
  sky.renderOrder = -5
  scene.add(sky)
  const trail = Array.from({ length: 19 }, () => new THREE.Vector2())
  const motion = { value: 0 }
  const vessel = { value: new THREE.Vector4() }
  const gate = { value: new THREE.Vector2(seaGate.x, seaGate.z) }
  const sea = new THREE.Mesh(new THREE.PlaneGeometry(1550, 1550), new THREE.ShaderMaterial({
    uniforms: { time, trail: { value: trail }, motion, vessel, gate, coast: { value: bathymetry() } }, vertexShader,
    fragmentShader: `
      varying vec3 world;
      uniform float time, motion;
      uniform sampler2D coast;
      uniform vec2 trail[19];
      uniform vec4 vessel;
      uniform vec2 gate;
      ${noiseGLSL}
      void main(){
        vec2 point=world.xz;
        float dist=length(world-cameraPosition);
        float depth=texture2D(coast,point/512.+.5).r*31.875-2.;
        float large=wash(point*.115+vec2(.04*time,0.));
        float wave=wash(point*vec2(.74,2.25)+vec2(time*.32,-.52*time));
        float ripple=wash(point*vec2(1.8,6.)+vec2(-time*.72,.24*time));
        float shoal=depth+large*4.-1.5;
        vec3 color=mix(vec3(.25,.93,.72),vec3(.018,.68,.62),smoothstep(0.,8.,shoal));
        color=mix(color,vec3(.012,.32,.66),smoothstep(5.,28.,shoal));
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
        float glitter=smoothstep(.77,.91,wave*.55+ripple*.45);
        float flash=smoothstep(.73,.82,wash(point*vec2(.58,5.)+time*.22))*smoothstep(.49,.74,large);
        color=mix(color,vec3(.94,1.,.96),clamp(foam+(.8*glitter+.82*flash)*(1.-smoothstep(55.,165.,dist)),0.,1.));
        color=mix(color,vec3(.57,.86,.96),smoothstep(62.,470.,length(world.xz-cameraPosition.xz)));
        gl_FragColor=vec4(color,1.);
      }`,
  }))
  sea.rotation.x = -Math.PI / 2
  scene.add(sea)
  const cloudCover = { value: 0 }
  const veil = new THREE.Mesh(new THREE.PlaneGeometry(780, 780), new THREE.ShaderMaterial({
    side: THREE.DoubleSide, transparent: true, depthWrite: false, uniforms: { time, cloudCover }, vertexShader,
    fragmentShader: `varying vec3 world;
      uniform float time,cloudCover;
      ${noiseGLSL}
      void main(){
        vec2 point=world.xz+vec2(time*.54,32.);
        float body=wash(point*.047)*.64+wash(point*.13)*.27+wash(point*.43)*.09;
        float radius=length(world.xz+vec2(0.,32.));
        float density=smoothstep(.27,.63,body)*smoothstep(24.,52.,radius)*(1.-smoothstep(77.,144.,radius));
        gl_FragColor=vec4(mix(vec3(.68,.85,.96),vec3(1.,1.,.98),body),density*cloudCover);
      }`,
  }))
  veil.rotation.x = -Math.PI / 2
  veil.position.y = CLOUD_LINE
  scene.add(veil)
  return (boat: BoatController, camera: THREE.Camera) => {
    sky.position.copy(camera.position)
    cloudCover.value = THREE.MathUtils.smoothstep(camera.position.y, 76, 95) * (.85 - .54 * THREE.MathUtils.smoothstep(camera.position.y, 118, 180))
    veil.visible = cloudCover.value > 0
    motion.value = Math.min(1, Math.abs(boat.speed) * .16)
    vessel.value.set(boat.x, boat.z, Math.sin(boat.yaw), -Math.cos(boat.yaw))
    trail.forEach((point, index) => {
      const past = boat.wake[index] ?? boat.wake.at(-1) ?? boat
      point.set(past.x, past.z)
    })
  }
}
