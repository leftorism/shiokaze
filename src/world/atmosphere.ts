import * as THREE from 'three'
import { daylight, daylightSeaGLSL, daylightSkyGLSL } from './daylightMoods'
import { noiseGLSL, time } from '../render/pixelRenderer'
import { CLOUD_LINE, islandIds, islands, shore, terrainHeight } from './islandTerrain'
import { sampleEcology } from './ecologyField'
import type { BoatController } from '../player/boatController'
import { seaArchPillars, seaGate } from './islandLayout'
import { sampleSeaCurrent } from '../game/v26Contracts'
import { seeded } from './model'

const vertexShader = `varying vec3 world;
  void main(){world=(modelMatrix*vec4(position,1.)).xyz;gl_Position=projectionMatrix*viewMatrix*vec4(world,1.);}`

// Leave deep water beyond all five shelves, preserving 75 cm texels.
const coastSpan = 960
function bathymetry() {
  const size = 1280, step = coastSpan / size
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
        const distance = Math.abs(radial) < 14 ? sampleEcology(u, v).coastDistance : Math.sign(radial) * 12
        data[index] = half(THREE.MathUtils.clamp(distance, -12, 12))
        data[index + 1] = half(THREE.MathUtils.clamp(-terrainHeight(u, v), 0, 24))
      }
    }
  }
  // Bilinear filtering rounds off tight headlands. Compensate for local
  // curvature within a texel of the contour, capped at two centimetres.
  const source = data.slice(), read = (i: number) => THREE.DataUtils.fromHalfFloat(source[i])
  for (let i = 2 * size; i < data.length - 2 * size; i += 2) {
    const d = read(i)
    if (Math.abs(d) > 1.1) continue
    const curvature = 4 * d - read(i - 2) - read(i + 2) - read(i - 2 * size) - read(i + 2 * size)
    data[i] = half(d + THREE.MathUtils.clamp(.075 * curvature, -.02, .02))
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
  for (let x = -320; x <= 320; x += 10) for (let z = -180; z <= 300; z += 10) {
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
  const motion = { value: 0 }, planing = { value: 0 }, wake = { value: 0 }
  // The stern keeps its last world-space track and speed envelope as the bow settles.
  const sternWake = { value: new THREE.Vector2() }
  let crestAt = -Infinity, crestStrength = 0, lastFrame = -Infinity
  const spray = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(1),
    new THREE.MeshBasicMaterial({ color: 0xe2fff6, transparent: true, opacity: .77, depthWrite: false }), 32)
  spray.name = 'PlaningBowSpray'
  spray.userData.noReflect = true
  spray.frustumCulled = spray.visible = false
  spray.instanceMatrix.setUsage(THREE.DynamicDrawUsage)
  scene.add(spray)
  const drop = new THREE.Object3D()
  const vessel = { value: new THREE.Vector4() }
  const gate = { value: new THREE.Vector2(seaGate.x, seaGate.z) }
  const pillars = seaArchPillars.map(p => new THREE.Vector3(p.x, p.z, p.radius))
  const sea = new THREE.Mesh(new THREE.PlaneGeometry(3600, 3600), new THREE.ShaderMaterial({
    transparent: true, depthWrite: true,
    uniforms: { ...daylight.uniforms, time, trail: { value: trail }, motion, planing, wake, sternWake, vessel, gate,
      pillars: { value: pillars }, coast: { value: bathymetry() } }, vertexShader,
    fragmentShader: `
      varying vec3 world;
      uniform float time, wake;
      uniform sampler2D coast;
      uniform vec2 trail[19], sternWake;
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
        vec3 waterNormal=normalize(vec3(-slope.x,1.,-slope.y));
        float wave=mix(.45,.55*mix(crossWave.z,backwash.z,patchiness)+.45*large,windBand);
        float ripple=mix(.42,.34*fine.z+.29*chop.z+.37*wash(point*1.6-time*.32),detail);
        vec3 color=daylightSeaBase(depth*2.05);
        vec3 glass=mix(seaShallow,skyHorizon,.24)*vec3(1.16,.99,.86);
        color=mix(glass,color,smoothstep(.08,1.75,depth));
        color+=vec3(.016,.053,.045)*(large+wave-.93);

        // The advancing lace and the retreating wet trace share the actual
        // zero contour. Fade both before they can hard-cut the dry triangles.
        float surge=.5+.5*sin(time*1.17+large*4.3+offshore*1.28);
        float lace=wash(point*.83+vec2(time*.19,-time*.1));
        // The two crossed 6.7 / 7.2 m phases echo the wet sand. Let the
        // moving lip drift across the last run-up and break into short curls.
        float cusp=sin(dot(point,vec2(.91,.24))+1.12*sin(dot(point,vec2(-.28,.83)))+.32*time+.8*warp.x);
        float curl=sin(dot(point,vec2(2.24,-1.17))+.83*time+3.1*lace);
        float tongue=offshore-(.24+.68*surge+.42*large+.49*cusp+.11*curl+.18*(lace-.5));
        float flecks=smoothstep(.22,.74,lace+.45*(ripple-.5));
        float foam=(1.-smoothstep(.025,.39,abs(tongue)))*(.14+.35*lace+.19*flecks)*mix(.68,1.,surge);
        foam+=.16*(1.-smoothstep(.03,.32,abs(tongue-.86-.48*wave)))*smoothstep(.31,.74,lace);
        foam*=1.-smoothstep(56.,136.,dist);
        color+=foamTint*.065*(1.-smoothstep(.04,.85,abs(tongue+.28)))*(1.-surge);
        vec2 delta=point-vessel.xy;
        vec2 local=vec2(dot(delta,vessel.zw),dot(delta,vec2(-vessel.w,vessel.z)));
        float hull=length(local/vec2(2.42,.92));
        color*=mix(vec3(.34,.68,.8),vec3(1.),smoothstep(.67,1.64,hull));
        foam+=.64*(1.-smoothstep(.02,.12,abs(hull-1.+wave*.12)));
        for(int side=-1;side<=1;side+=2){
          vec2 leg=point-gate-float(side)*vec2(3.02,1.98);
          float ring=length(leg)+.09*sin(time*1.7)+.14*wave;
          foam+=.31*(1.-smoothstep(.02,.28,abs(ring-1.02)))*(.48+.52*lace);
          color*=mix(vec3(.56,.79,.86),vec3(1.),smoothstep(.62,1.73,ring));
        }
        for(int i=0;i<2;i++){
          float margin=length((point-pillars[i].xy)*vec2(1.,.88))-pillars[i].z;
          foam+=.44*(1.-smoothstep(.05,.48,abs(margin-.33*wave)))*(.4+.6*lace);
          color=mix(color,seaMid,.55*(1.-smoothstep(0.,5.,margin)));
        }
        if(wake > 0. && dot(delta,delta) < 12.){
          float bow=1.-smoothstep(.045,.42,abs(abs(local.y)-(.97-.32*(local.x-1.)+.12*warp.x)));
          foam+=wake*bow*smoothstep(-.8,.9,local.x)*(1.-smoothstep(1.8,2.7,local.x))*(.75+.61*lace);
        }
        float turquoise = 0.;
        vec2 astern = point - trail[0];
        if (sternWake.x > 0. && dot(astern, astern) < 1296.) {
          // Resolve the closest point first. Accumulating all the segment end
          // caps would fill the V with overlapping rings, especially at launch.
          float stretch = 1. + .94 * sternWake.y;
          vec2 samplePoint = trail[0] + astern / stretch;
          float best=1000., along=0.;
          #pragma unroll_loop_start
          for ( int i = 1; i < 19; i ++ ) {
            {
              const int index=UNROLLED_LOOP_INDEX;
              vec2 segment=trail[index]-trail[index-1];
              vec2 relative=samplePoint-trail[index-1];
              float t=clamp(dot(relative,segment)/max(.001,dot(segment,segment)),0.,1.);
              vec2 side=relative-segment*t;
              float sq=dot(side,side);
              if(sq<best){best=sq; along=(float(index)-1.+t)/18.;}
            }
          }
          #pragma unroll_loop_end
          float spread=sqrt(best)*stretch;
          float width = .68 + along * (4.55 + 2.9 * sternWake.y) + .32*warp.x + .14*sin(21.*along-time*3.);
          float edge = abs(spread - width);
          float crest = 1. - smoothstep(.105, .47 + .32*along, edge);
          float laceLine = 1. - smoothstep(.045, .29, abs(spread - width + .61 + .36*wave));
          float bubbles = wash(point*2.3 + warp*3.4 + vec2(.4,-.61)*time);
          float churn = (1. - smoothstep(.28, width, spread)) * (.38 + .62*bubbles);
          float strength = sternWake.x * smoothstep(.012,.096,along) * (1. - smoothstep(.58,1.,along));
          float arms = crest * (1.24 + .49*lace) + laceLine * (.35 + .63*flecks);
          float froth = churn * smoothstep(.48,.78,.53*bubbles + .47*ripple);
          foam = max(foam, strength * (arms + .95*froth));
          turquoise = strength * churn;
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
        // Aerated water sits over the reflection, underneath the white crests.
        color = mix(color, foamTint * vec3(.16,.94,.87), turquoise * (1. - smoothstep(.12,.86,foam)));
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
    const geometry = new THREE.PlaneGeometry(1350, 1350, 112, 112)
    const points = geometry.getAttribute('position')
    const valley = new THREE.BufferAttribute(new Float32Array(points.count), 1)
    for (let i = 0; i < points.count; i++) {
      const x = islands.main.x + points.getX(i), z = islands.main.z - points.getY(i)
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
          float radius=length(world.xz+vec2(0.,120.));
          float density=smoothstep(.36,.76,body+.14*hollow-.1*layer);
          density*=smoothstep(28.,83.,radius)*(1.-smoothstep(230.,465.,radius));
          vec3 view = world - cameraPosition;
          float range = length(view);
          // Grazing rays can cross a folded veil many times. Dissolve its
          // silhouette well before those overlaps become a straight horizon.
          density *= smoothstep(5.,30.,range) * (1. - smoothstep(290.,490.,range));
          density *= smoothstep(.028,.17,abs(view.y)/max(.01,range));
          gl_FragColor=vec4(mix(cloudShadow,cloudHighlight,.16+.57*body+.2*layer),
            density*cloudCover*(.88-.21*layer));
        }`,
    }))
    veil.name = layer ? 'HighValleyMist' : 'LowValleyMist'
    veil.userData.noReflect = true
    veil.rotation.x = -Math.PI / 2
    veil.position.set(islands.main.x, CLOUD_LINE + layer * 8, islands.main.z)
    scene.add(veil)
    return veil
  })
  return (boat: BoatController, camera: THREE.Camera) => {
    sky.position.copy(camera.position)
    cloudCover.value = THREE.MathUtils.smoothstep(camera.position.y, 112, CLOUD_LINE) *
      (.81 - .53 * THREE.MathUtils.smoothstep(camera.position.y, CLOUD_LINE, 185))
    for (const veil of veils) veil.visible = cloudCover.value > 0
    motion.value = wakeIntensity(boat.speed)
    planing.value = Math.max(0, (motion.value - .52) / .48)
    // Give even rowing speeds a readable crest. Reserve the tallest spray for planing.
    wake.value = THREE.MathUtils.smoothstep(Math.abs(boat.speed), .55, 2) * (.69 + .31 * motion.value)
    spray.visible = wake.value > 0
    if (spray.visible) {
      spray.position.set(boat.x, 0, boat.z)
      spray.rotation.y = -boat.yaw
      for (let i = 0; i < spray.count; i++) {
        const life = (time.value * (1.78 + i % 4 * .19) + i * .618) % 1
        const side = i % 2 ? -1 : 1
        drop.position.set(side * (.63 + life * (1 + planing.value)), .08 + life * (1 - life) *
          (1.38 + .55 * (i % 5)) * wake.value * (.65 + .35 * planing.value), -1.87 + life * (2.8 + i % 3))
        drop.scale.set(.042, .083, .14).multiplyScalar((1 - life) * wake.value)
        drop.rotation.set(life * 1.8 - .84, side * .4, 0)
        drop.updateMatrix()
        spray.setMatrixAt(i, drop.matrix)
      }
      spray.instanceMatrix.needsUpdate = true
    }
    vessel.value.set(boat.x, boat.z, Math.sin(boat.yaw), -Math.cos(boat.yaw))
    const now = time.value
    if (now < lastFrame || Math.hypot(boat.x - trail[0].x, boat.z - trail[0].y) > 32) {
      crestStrength = 0
    }
    lastFrame = now
    const retained = crestStrength * (1 - THREE.MathUtils.smoothstep(now - crestAt, 0, 2.5))
    if (wake.value > 0 && wake.value >= retained) {
      crestAt = now
      crestStrength = wake.value
    }
    sternWake.value.x = Math.max(wake.value, retained)
    // Freeze the V's width as well as its track. A fading wake must not run back into the hull.
    if (!spray.visible) {
      if (!retained) sternWake.value.y = 0
      return
    }
    sternWake.value.y = planing.value
    trail.forEach((point, index) => {
      const past = index === 0 ? boat : boat.wake[index]
      if (past) point.set(past.x, past.z)
      else {
        // Extend the short launch history along the last valid tangent.
        const end = boat.wake.at(-1) ?? boat, prior = boat.wake.at(-2)
        const direction = boat.speed < 0 ? 1 : -1
        const dx = prior ? end.x - prior.x : direction * vessel.value.z
        const dz = prior ? end.z - prior.z : direction * vessel.value.w
        const extra = Math.max(0, index - Math.max(0, boat.wake.length - 1)) * .66 / Math.max(.001, Math.hypot(dx, dz))
        point.set(end.x + dx * extra, end.z + dz * extra)
      }
    })
  }
}
