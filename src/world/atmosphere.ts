import * as THREE from 'three'
import { daylight, daylightSeaGLSL, daylightSkyGLSL } from './daylightMoods'
import { noiseGLSL, time } from '../render/pixelRenderer'
import { CLOUD_LINE, LIMIT, islandIds, islands, shore, terrainHeight } from './islandTerrain'
import type { BoatController } from '../player/boatController'
import { seaArchPillars, seaGate } from './islandLayout'
import { sampleSeaCurrent } from '../game/v26Contracts'
import { seeded } from './model'

const vertexShader = `varying vec3 world;
  void main(){world=(modelMatrix*vec4(position,1.)).xyz;gl_Position=projectionMatrix*viewMatrix*vec4(world,1.);}`

const coastSpan = LIMIT * 2
export function bathymetry() {
  const size = 1024, step = coastSpan / size
  const data = new Uint16Array(size * size * 2), half = THREE.DataUtils.toHalfFloat
  // RG16F stores metres directly. Positive R is inland, G is vertical
  // depth. Piers and gate posts disturb waves, never the beach contour.
  const ocean = half(-12), floor = half(14)
  for (let i = 0; i < data.length; i += 2) { data[i] = ocean; data[i + 1] = floor }
  for (const id of islandIds) {
    const { x, z, radius } = islands[id]
    const extent = radius * 1.08 + 14
    const pixel = (m: number) => Math.floor(m / step + size / 2)
    const lastRow = Math.min(size - 1, pixel(z + extent)), lastCol = Math.min(size - 1, pixel(x + extent))
    for (let row = Math.max(0, pixel(z - extent)); row <= lastRow; row++) {
      for (let col = Math.max(0, pixel(x - extent)); col <= lastCol; col++) {
        const u = (col + .5 - size / 2) * step, v = (row + .5 - size / 2) * step
        const radial = shore(id, u, v)
        if (radial < -14) continue
        const index = 2 * (row * size + col)
        const depth = radial > 24 ? 0 : -terrainHeight(u,v)
        data[index] = half(THREE.MathUtils.clamp(radial, -12, 12))
        data[index+1] = half(THREE.MathUtils.clamp(depth, 0, 24))
      }
    }
  }
  const texture = new THREE.DataTexture(data, size, size, THREE.RGFormat, THREE.HalfFloatType)
  texture.minFilter = texture.magFilter = THREE.LinearFilter
  texture.needsUpdate = true
  return texture
}

export function wakeIntensity(speed: number) {
  const magnitude = Math.abs(speed)
  return .52 * Math.min(1, magnitude / 6.5) + .48 * THREE.MathUtils.clamp((magnitude - 6.5) / 8, 0, 1)
}

// Discover the current lanes from the physics field once. Each little brush
// stroke drifts along its sampled velocity, then dissolves before wrapping.
function currentRibbons(scene: THREE.Scene) {
  const random = seeded(2617), drops = []
  for (let x = -700; x <= 1200; x += 16) for (let z = -420; z <= 1250; z += 16) {
    const px = x + random() * 10, pz = z + random() * 10
    const flow = sampleSeaCurrent(px, pz)
    if (!flow || Math.hypot(flow.vx, flow.vz) < .55) continue
    if ([-3, 0, 3].some(t => {
      const u = px + t * flow.vx, v = pz + t * flow.vz
      return terrainHeight(u, v) > -.4 || sampleSeaCurrent(u, v)?.label !== flow.label
    })) continue
    drops.push({ x: px, z: pz, flow, phase: random() })
  }
  const shape = new THREE.PlaneGeometry(2, 1, 1, 6)
  const drift = new THREE.InstancedBufferAttribute(new Float32Array(drops.length * 2), 2)
  shape.setAttribute('drift', drift)
  const foam = new THREE.InstancedMesh(shape, new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, side: THREE.DoubleSide, forceSinglePass: true,
    uniforms: { time, foamTint: daylight.uniforms.foamTint },
    vertexShader: `
      uniform float time;
      attribute vec2 drift;
      varying vec2 brush;
      varying float alpha;
      void main(){
        float life = fract(time * .2 + drift.y);
        float u = uv.y;
        vec3 p = vec3(.125 * position.x + .11 * sin(u*4. + life*5.), .045,
          (life - .5)*5.*drift.x + position.y*(.66 + .65*drift.x));
        vec4 eye = modelViewMatrix * instanceMatrix * vec4(p, 1.);
        brush = vec2(position.x, u);
        alpha = sin(3.141593*life) * (1. - smoothstep(48., 119., length(eye.xyz)))
              * smoothstep(.35, 2.2, drift.x);
        gl_Position = projectionMatrix * eye;
      }`,
    fragmentShader: `
      uniform vec3 foamTint;
      varying vec2 brush;
      varying float alpha;
      void main(){
        float lip = 1. - smoothstep(.08,1.,abs(brush.x));
        float taper = sin(3.141593*brush.y);
        gl_FragColor = vec4(foamTint, .53 * alpha * lip * taper * taper);
      }`,
  }), drops.length)
  const pose = new THREE.Object3D()
  drops.forEach(({ x, z, flow, phase }, i) => {
    pose.position.set(x, 0, z)
    pose.rotation.y = Math.atan2(flow.vx, flow.vz)
    pose.updateMatrix()
    foam.setMatrixAt(i, pose.matrix)
    drift.setXY(i, Math.hypot(flow.vx, flow.vz), phase)
  })
  foam.name = 'SeaCurrentRibbons'
  foam.userData.noReflect = true
  foam.computeBoundingSphere()
  foam.boundingSphere!.radius += 9
  scene.add(foam)
}

export function atmosphere(scene: THREE.Scene) {
  currentRibbons(scene)
  const sky = new THREE.Mesh(new THREE.SphereGeometry(1680, 40, 24), new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false,
    vertexShader: `varying vec3 world;
      void main(){
        world=cameraPosition+position;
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
  // Fixed-length world-space samples. The moving head is separate so at
  // low speed the history does not creep or shrink towards the stern.
  const trail = Array.from({ length: 33 }, () => new THREE.Vector2())
  const wake = { value: 0 }, sternWake = { value: new THREE.Vector2() }
  let lastFrame = -Infinity, crestAt = -Infinity, crestStrength = 0, direction = 1
  const vessel = { value: new THREE.Vector4() }
  const gate = { value: new THREE.Vector2(seaGate.x, seaGate.z) }
  const pillars = seaArchPillars.map(p => new THREE.Vector3(p.x, p.z, p.radius))
  const sea = new THREE.Mesh(new THREE.PlaneGeometry(10000, 10000), new THREE.ShaderMaterial({
    transparent: true, depthWrite: true,
    uniforms: { ...daylight.uniforms, time, trail: { value: trail }, wake, sternWake, vessel, gate,
      pillars: { value: pillars }, coast: { value: bathymetry() } }, vertexShader,
    fragmentShader: `
      varying vec3 world;
      uniform float time, wake;
      uniform sampler2D coast;
      uniform vec2 trail[33], sternWake;
      uniform vec4 vessel;
      uniform vec2 gate;
      uniform vec3 pillars[2];
      ${daylightSeaGLSL}
      ${noiseGLSL}
      // xy = analytic height gradient, z = crest. Bend the phase along the
      // wavefront and differentiate that bend as well as the travelling wave.
      vec3 swell(vec2 point,vec2 axis,float wavelength,float speed,float slope){
        vec2 across=vec2(-axis.y,axis.x);
        vec2 p=point*(6.2831853/wavelength);
        float bend=dot(p,across)*.54+time*speed*.31;
        float phase=dot(p,axis)-time*speed+.91*sin(bend);
        return vec3(slope*cos(phase)*(axis+.4914*cos(bend)*across),.5+.5*sin(phase));
      }
      void main(){
        vec2 point=world.xz;
        vec3 offset=world-cameraPosition;
        float dist=length(offset);
        vec2 bed=texture2D(coast,point/${coastSpan}.+.5).rg;
        float offshore=-bed.r, depth=bed.g;
        float pixel=length(fwidth(point));
        float detail=(1.-smoothstep(22.,75.,dist))*(1.-smoothstep(.12,.42,pixel));
        float windBand=1.-smoothstep(.55,1.9,pixel);
        // Advect two independent washes through the phase field. Keep the
        // bathymetry, shoreline and boat wake in unwarped world coordinates.
        float large=wash(point*.096+vec2(.04*time,0.));
        vec2 warp=vec2(large,wash(point.yx*.137+vec2(7.3,-.057*time)))-.5;
        vec3 longWave=swell(point+4.2*warp,vec2(.951057,.309017),18.,1.18,.042);
        vec3 crossWave=swell(point+3.1*warp.yx,vec2(.798636,-.601815),3.8,2.36,.063);
        vec3 fine=swell(point+.83*warp,vec2(.438371,.898794),.62,3.7,.038);
        vec3 chop=swell(point+warp.yx*1.8,vec2(-.7071,.7071),1.67,2.91,.048);
        vec3 backwash=swell(point+warp*2.6,vec2(-.25882,-.965926),4.93,1.72,.046);
        float patchiness=smoothstep(.21,.8,large);
        vec2 slope=longWave.xy+windBand*mix(crossWave.xy,backwash.xy,patchiness)
          +detail*(fine.xy+chop.xy*(.5+patchiness));
        slope*=mix(.38,1.,smoothstep(0.,1.35,depth))*(1.-smoothstep(180.,410.,dist));
        slope *= 1. - .36 * dawnMist;
        vec2 delta=point-vessel.xy;
        vec2 local=vec2(dot(delta,vessel.zw),dot(delta,vec2(-vessel.w,vessel.z)));
        float wakeWash=0., bowWash=0., blueWash=0., pigment=0.;
        if(dot(delta,delta)<1225. && (sternWake.x>0. || wake>0.)){
          float best=1e5, along=0., arc=0., lateral=0.;
          vec2 tangent=-vessel.zw;
          for(int i=1;i<33;i++){
            vec2 segment=trail[i]-trail[i-1];
            float len=length(segment);
            if(len<.001) continue;
            vec2 axis=segment/len;
            vec2 rel=point-trail[i-1];
            float u=clamp(dot(rel,axis),0.,len);
            vec2 diff=rel-axis*u;
            float sq=dot(diff,diff);
            if(sq<best){
              best=sq; tangent=axis; along=arc+u;
              lateral=dot(diff,vec2(-axis.y,axis.x));
            }
            arc+=len;
          }
          float spread=sqrt(best);
          float paper=wash(point*.51+warp*1.8+time*.13);
          float grain=wash(point*1.76+warp.yx*2.3-vec2(.16,.29)*time);
          float ink=.62*paper+.38*grain;
          // Kelvin half-angle asin(1/3). Let the transverse wave train
          // interfere with a shorter oblique wave on each side of the track.
          float edge=.82+along*.35355+.64*(ink-.5);
          float width=.51+.058*along+.36*grain;
          float ridge=(spread-edge)/width;
          float band=exp(-ridge*ridge);
          float inner=ridge+1.82+.52*paper;
          float echo=exp(-1.45*inner*inner);
          float inside=1.-smoothstep(edge*.45,edge+1.5,spread);
          float envelope=sternWake.x*smoothstep(.6,2.8,along)*
            (1.-smoothstep(.48,1.,along/max(.01,arc)))*(1.-smoothstep(.25,.85,pixel));
          float trans=cos(along*2.32-time*3.06+ink*1.5+spread*.41);
          float fan=sin(3.8*(spread-edge)-time*2.61+ink*2.);
          vec2 side=vec2(-tangent.y,tangent.x)*tanh(lateral*1.6);
          vec2 kelvin=.55*inside*trans*tangent+(.89*band-.47*echo)*fan*side;
          slope+=envelope*mix(.071,.129,sternWake.y)*kelvin/max(1.,length(kelvin));
          float nib=local.x-2.34-.32*wake+local.y*local.y/(.8+.51*wake)+.41*(ink-.5);
          float bow=exp(-nib*nib/(.11+.23*wake))*smoothstep(-1.89,.72,local.x);
          bowWash=wake*bow*(.62+.32*paper);
          pigment=smoothstep(.13,.89,.67*ink+.33*(.5+.5*fan));
          float density=mix(.38,.52,pigment)*envelope;
          wakeWash=density*(band+.58*echo+.19*inside*(.5+.5*trans));
          blueWash=density*(.76*exp(-.29*ridge*ridge)+.36*inside);
        }
        vec3 waterNormal=normalize(vec3(-slope.x,1.,-slope.y));
        float wave=mix(.45,.55*mix(crossWave.z,backwash.z,patchiness)+.45*large,windBand);
        float ripple=mix(.42,.34*fine.z+.29*chop.z+.37*wash(point*1.6-time*.32),detail);
        vec3 color=daylightSeaBase(depth*2.05);
        vec3 glass=mix(seaShallow,skyHorizon,.24)*vec3(1.16,.99,.86);
        color=mix(glass,color,smoothstep(.08,1.75,depth));
        color+=vec3(.016,.053,.045)*(large+wave-.93);

        // The advancing lace and the retreating wet trace share the actual
        // zero contour. Fade both before they can hard-cut the dry triangles.
        float surge=.5+.5*sin(time*1.17+large*4.3+warp.x*.82);
        float lace=wash(point*.83+vec2(time*.19,-time*.1));
        // The two crossed 6.7 / 7.2 m phases echo the wet sand. Let the
        // moving lip drift across the last run-up and break into short curls.
        float cusp=sin(dot(point,vec2(.91,.24))+1.12*sin(dot(point,vec2(-.28,.83)))+.32*time+.8*warp.x);
        float curl=sin(dot(point,vec2(2.24,-1.17))+.83*time+3.1*lace);
        float tongue=offshore-mix(1.5,2.8,clamp(surge+.19*cusp+.071*curl+.18*(lace-.5),0.,1.));
        float flecks=smoothstep(.22,.74,lace+.45*(ripple-.5));
        float foam=(1.-smoothstep(.052,.58,abs(tongue)))*(.29+.37*lace+.26*flecks)*mix(.76,1.,surge);
        foam+=.24*(1.-smoothstep(.03,.43,abs(tongue+.92+.36*wave)))*smoothstep(.23,.71,lace);
        foam*=1.-smoothstep(85.,188.,dist);
        color+=foamTint*.065*(1.-smoothstep(.04,.85,abs(tongue+.28)))*(1.-surge);
        for(int side=-1;side<=1;side+=2){
          vec2 leg=point-gate-float(side)*vec2(6.8,0.);
          float ring=length(leg)+.09*sin(time*1.7)+.14*wave;
          foam+=.31*(1.-smoothstep(.02,.28,abs(ring-1.02)))*(.48+.52*lace);
          color*=mix(vec3(.56,.79,.86),vec3(1.),smoothstep(.62,1.73,ring));
        }
        for(int i=0;i<2;i++){
          float margin=length((point-pillars[i].xy)*vec2(1.,.88))-pillars[i].z;
          foam+=.44*(1.-smoothstep(.05,.48,abs(margin-.33*wave)))*(.4+.6*lace);
          color=mix(color,seaMid,.55*(1.-smoothstep(0.,5.,margin)));
        }
        vec4 clip=seaReflectionMatrix*vec4(world,1.);
        vec2 uv=clip.xy/max(.001,clip.w)*.5+.5;
        vec2 bearing=offset.xz/max(.001,length(offset.xz));
        vec2 drift=vec2(dot(waterNormal.xz,vec2(-bearing.y,bearing.x)),dot(waterNormal.xz,bearing));
        uv+=drift*vec2(.056,.116);
        vec2 brush=drift*vec2(.022,.043)+vec2(.00046,.0011);
        vec2 border=min(uv,1.-uv)-abs(brush);
        float weight=seaReflectionStrength*step(.001,clip.w)*smoothstep(0.,.024,min(border.x,border.y));
        vec3 reflectedColor=vec3(0.);
        if(weight>0.){
          reflectedColor=.5*textureLod(seaReflection,uv,0.).rgb
            +.25*textureLod(seaReflection,uv+brush,0.).rgb
            +.25*textureLod(seaReflection,uv-brush,0.).rgb;
        }
        float sun=max(0.,dot(reflect(offset/max(.001,dist),waterNormal),sunDirection));
        float flash=detail*(.54*pow(sun,128.)+.18*smoothstep(.79,.98,ripple)*smoothstep(.5,.88,wave));
        // Dampen both inputs to the daylight glitter mask at the same distance.
        color=daylightSeaSurfaceReflect(color,offset,foam,mix(.4,wave,detail),mix(.4,ripple,detail),
          flash,waterNormal,reflectedColor,weight);
        vec3 dye=mix(vec3(.053,.175,.42),vec3(.064,.67,.66),pigment);
        color=mix(color,dye*(.42+.58*foamTint),blueWash);
        color=mix(color,mix(foamTint,skyHorizon,.13),min(.52,wakeWash));
        color=mix(color,foamTint*vec3(1.08,1.025,.94),bowWash);
        float alpha=smoothstep(0.,.55,depth)*mix(.53,1.,smoothstep(.45,1.75,depth));
        // At grazing angles the seabed drops out of view well before the
        // vertical depth reaches 1.75 m. Hide its edge under the moving wash.
        float swash=offshore+.25*cusp+.075*curl;
        float grazing=1.-smoothstep(.48,.85,abs(offset.y)/max(.001,dist));
        alpha=mix(alpha,1.,smoothstep(0.,1.25,swash)*grazing);
        alpha=mix(alpha,1.,clamp(foam*.78,0.,1.))*smoothstep(0.,.40,offshore);
        gl_FragColor=vec4(color,alpha);
      }`,
  }))
  sea.rotation.x = -Math.PI / 2
  sea.name = 'Sea'
  sea.userData.isSeaSurface = true
  sea.userData.noReflect = true
  sea.renderOrder = -2
  scene.add(sea)
  const cloudCover = { value: 0 }
  const veils = [0, 1].map(layer => {
    const geometry = new THREE.PlaneGeometry(5600, 5600, 120, 120)
    const points = geometry.getAttribute('position')
    const valley = new THREE.BufferAttribute(new Float32Array(points.count), 1)
    for (let i = 0; i < points.count; i++) {
      const x = points.getX(i), z = -points.getY(i)
      const hollow = 1 - THREE.MathUtils.smoothstep(terrainHeight(x, z), 45, CLOUD_LINE)
      valley.setX(i, hollow)
      points.setZ(i, -hollow * (layer ? 5 : 9))
    }
    geometry.setAttribute('valley', valley)
    const veil = new THREE.Mesh(geometry, new THREE.ShaderMaterial({
      side: THREE.DoubleSide, transparent: true, depthWrite: false, forceSinglePass: true,
      uniforms: { ...daylight.uniforms, time, cloudCover, layer: { value: layer } },
      vertexShader: `uniform float time,layer;
        attribute float valley;
        varying vec3 world;
        varying float hollow;
        ${noiseGLSL}
        void main(){
          world=(modelMatrix*vec4(position,1.)).xyz;
          hollow=valley;
          vec2 wind=world.xz+vec2(time*(.63+.29*layer),time*.16)+layer*74.;
          world.y+=10.*(wash(wind*.016)-.5)+3.*(wash(wind*.035)-.5);
          gl_Position=projectionMatrix*viewMatrix*vec4(world,1.);
        }`,
      fragmentShader: `varying vec3 world;
        varying float hollow;
        uniform float time,cloudCover,layer;
        uniform vec3 cloudShadow,cloudHighlight;
        ${noiseGLSL}
        void main(){
          vec2 point=world.xz+vec2(time*(.63+.29*layer),time*.16)+layer*74.;
          float body=wash(point*.016)*.46+wash(point*.047)*.38+wash(point*.13)*.16;
          float radius=length(world.xz-vec2(-20.,120.));
          float density=smoothstep(.36,.76,body+.14*hollow-.1*layer);
          density*=smoothstep(85.,430.,radius)*(1.-smoothstep(2240.,2760.,radius));
          vec3 view = world - cameraPosition;
          float range = length(view);
          // Grazing rays can cross a folded veil many times. Dissolve its
          // silhouette well before those overlaps become a straight horizon.
          density *= smoothstep(5.,30.,range) * (1. - smoothstep(1800.,4100.,range));
          density *= smoothstep(.028,.17,abs(view.y)/max(.01,range));
          gl_FragColor=vec4(mix(cloudShadow,cloudHighlight,.16+.57*body+.2*layer),
            density*cloudCover*(.88-.21*layer));
        }`,
    }))
    veil.name = layer ? 'HighValleyMist' : 'LowValleyMist'
    veil.userData.noReflect = true
    veil.rotation.x = -Math.PI / 2
    veil.position.set(0, CLOUD_LINE + layer * 16, 0)
    scene.add(veil)
    return veil
  })
  return (boat: Pick<BoatController,'x'|'z'|'yaw'|'speed'>, camera: THREE.Camera) => {
    sky.position.copy(camera.position)
    sea.position.set(camera.position.x,0,camera.position.z)
    let inland=0
    for(const id of islandIds) inland=Math.max(inland,shore(id,camera.position.x,camera.position.z))
    scene.userData.coastReflection=1-THREE.MathUtils.smoothstep(inland,52,142)
    cloudCover.value = THREE.MathUtils.smoothstep(camera.position.y, 148, CLOUD_LINE) *
      (.82 - .25 * THREE.MathUtils.smoothstep(camera.position.y, CLOUD_LINE, 350))
    for (const veil of veils) veil.visible = cloudCover.value > 0
    const heading=Math.abs(boat.speed)>.12?Math.sign(boat.speed):direction
    vessel.value.set(boat.x, boat.z, heading*Math.sin(boat.yaw), -heading*Math.cos(boat.yaw))
    const now=time.value, energy=wakeIntensity(boat.speed)
    if (heading!==direction || !Number.isFinite(lastFrame) || now<lastFrame || now-lastFrame>.6 ||
        Math.hypot(boat.x-trail[0].x,boat.z-trail[0].y)>16) {
      crestStrength=0
      for(const sample of trail) sample.set(boat.x,boat.z)
    }
    direction=heading
    lastFrame=now
    wake.value=THREE.MathUtils.smoothstep(Math.abs(boat.speed),.25,2)*(.54+.46*energy)
    const retained=crestStrength*(1-THREE.MathUtils.smoothstep(now-crestAt,0,2.5))
    if(wake.value>0 && wake.value>=retained){
      crestStrength=wake.value
      crestAt=now
      sternWake.value.y=energy
    }
    sternWake.value.x=Math.max(wake.value,retained)
    if (!wake.value) return
    trail[0].set(boat.x,boat.z)
    // Interpolate every 75 cm even if a frame crosses multiple stations.
    for(let gap=trail[1].distanceTo(trail[0]); gap>=.75; gap-=.75) {
      for(let j=trail.length-1;j>1;j--) trail[j].copy(trail[j-1])
      trail[1].lerp(trail[0],.75/gap)
    }
  }
}
