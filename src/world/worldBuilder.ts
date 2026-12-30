import * as THREE from 'three'
import { seaBreeze } from './breeze'
import { breeze, configureOccluder, gouache, mist, noiseGLSL, ShadowCamera, time } from '../render/pixelRenderer'
import { joint, model } from '../render/models'
import type { PlayerPhysics } from '../player/playerPhysics'
import { atmosphere } from './atmosphere'
import { buildLand, portDetails, skyline, summerThunderhead, vegetation, windPennant } from './landscape'
import { buildProps, buildSkiff, estuaryTiers, houseProportions, springSource } from './propBuilders'
import { batch, beam, box, group, oval, pole, seeded, sheet } from './model'
import { anchor, aqueductPath, buildings, docks, easels, homewardRings, lookout, neighbors, sunbeams, syncStoryFixtures, teaSeat, winds } from './islandLayout'
import { distantFlora, placeGLBSceneUpgrade } from './glbSceneUpgrade'
import { daylight } from './daylightMoods'
import { nightLights } from './nightLights'
import { billowingMist, camp, placeExpansion } from './expansionScene'
import { CLOUD_LINE, FOG_LINE, distance, islands, smooth, terrainHeight, validateGrounding, waterfallTiers } from './islandTerrain'
import type { Point, Position } from './islandTerrain'
import { CLOUD_THERMAL_ORBITS, LOTUS_BOUNCE_SITES, SOUND_POSTCARDS,
  type GuidingWindTarget, type MotionCueEvent } from '../game/v25Contracts'
import { MIRROR_ECHO_SPOTS, queryMirrorCausewayDeck } from '../game/v30Contracts'
import { inThermalExclusionLane } from '../game/v26Contracts'
import { bambooCreek, bridgeDeck, channel, creekWaterAt, effectiveWaterAt, inlandPools, islandIds, mapleCreek, shore, snowHouses, walkingSurface, waterSurfaceAt, westEstuary } from './archipelagoV2'
import { setAnglingView } from '../game/anglingAndGyotaku'
import { finds } from '../game/expedition'

function halo(color: number) {
  return new THREE.Mesh(new THREE.RingGeometry(.956, 1, 56), new THREE.MeshBasicMaterial({ color, side: THREE.DoubleSide, transparent: true, depthWrite: false }))
}

const turn = Math.PI * 2

// One indexed strip, instanced for every active lift, crossing and flute wave.
// The longitudinal coordinate always runs in the direction of travel.
function windStreams(capacity: number) {
  const strip = new THREE.PlaneGeometry(2, 1, 1, 144)
  const stream = new THREE.InstancedBufferAttribute(new Float32Array(capacity * 3), 3).setUsage(THREE.DynamicDrawUsage)
  strip.setAttribute('stream', stream)
  const material = new THREE.ShaderMaterial({
    uniforms: { time, breeze, starAlpha: daylight.uniforms.starAlpha }, transparent: true, depthWrite: false, side: THREE.DoubleSide, forceSinglePass: true,
    vertexShader: `
      uniform float time; uniform vec2 breeze; attribute vec3 stream;
      varying vec2 ribbon; varying vec3 style; varying float visibility;
      void main(){
        float u = uv.y, edge = position.x, phase = stream.y, age = stream.z;
        ribbon = vec2(u, edge);
        style = stream;
        visibility = 1.;
        vec3 p;
        if (stream.x < .5) {
          float h = u * instanceMatrix[1][1];
          float angle = phase + h * .36 - time * 1.65;
          float radius = 1.14 + 1.68 * u + .19 * sin(h * .51 + time) + edge * .14;
          p = vec3(radius * cos(angle), u + edge * (.21 + .21 * u) / instanceMatrix[1][1], radius * sin(angle));
          p.xz += breeze * sin(u * 8. - time * 1.3) * .52 * u;
          if (age < 0.) {
            p.xz *= 1.28 + edge*.15;
            p.y += edge*.37/instanceMatrix[1][1];
          }
        } else if (stream.x < 1.5) {
          float wave = u * 28. - time * 2.2 + phase;
          float bow = sin(3.141593*u);
          p = vec3(1.84 * cos(wave) + edge * .26 + sin(13. * u) + bow * 4.2 * sin(7.*u + phase - time*.28),
                   1.25 * sin(wave) + .58 * sin(18. * u - time) + edge * .41 + 3.6 * bow, u);
          vec3 eye = (modelViewMatrix * instanceMatrix * vec4(p,1.)).xyz;
          vec3 axis = normalize(mat3(modelViewMatrix) * instanceMatrix[2].xyz);
          visibility = (1. - smoothstep(78.,185.,length(eye))) *
                       (1. - smoothstep(.87,.998,abs(dot(axis,normalize(eye)))));
        } else {
          float angle = phase + u * 4.7 + age * 3.4;
          float radius = .39 + age * (3.8 + u * 2.2) + edge * .086;
          p = vec3(cos(angle) * radius, age * (.62 + 1.9 * u) + .18 * sin(angle * 2.) + .116 * edge,
                   sin(angle) * radius);
        }
        gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(p, 1.);
      }`,
    fragmentShader: `
      uniform float time, starAlpha; varying vec2 ribbon; varying vec3 style; varying float visibility;
      void main(){
        float u = ribbon.x, edge = ribbon.y;
        float repeats = style.x < .5 ? 5. : style.x < 1.5 ? 17. : 2.;
        float flow = u * repeats - time * 1.29 + style.y;
        float grain = .5 + .5 * sin(flow * 6.283 + 1.16 * sin(flow * 3.1 + edge * 2.));
        float filament = 1. - smoothstep(.018, .18, abs(edge - .33 * sin(flow * 2.6)));
        float taper = pow(max(0., sin(3.141593 * u)), 1.6);
        if (style.x < 1.5) taper *= 1.0 - 0.75 * starAlpha;
        if (style.x > .5 && style.x < 1.5)
          taper *= .23 + .77 * smoothstep(.12,.86,.5+.5*cos(55.*u - 3.2*time + style.y));
        float alpha = (1. - smoothstep(.18, 1., abs(edge))) * (.11 + .26 * grain) + .37 * filament * grain;
        vec3 ink = mix(vec3(.52, .97, .89), vec3(1., .91, .54), .14 + .68 * filament);
        if (style.z < 0.) {
          ink = mix(style.y < 2. ? vec3(1.,.64,.15) : vec3(.06,.86,.77), vec3(1.,.99,.81), filament*.72);
          taper = smoothstep(0.,.065,u)*(1.-smoothstep(.36,1.,u));
          alpha *= 1.84;
        }
        if (style.x > 1.5) {
          ink = vec3(1., .80 + .18 * grain, .32 + .39 * filament);
          alpha *= 1. - smoothstep(.46, 1., style.z);
        }
        gl_FragColor = vec4(ink, alpha * taper * visibility);
      }`,
  })
  const mesh = new THREE.InstancedMesh(strip, material, capacity)
  mesh.name = 'WindStreamRibbons'
  mesh.userData.noReflect = true
  mesh.frustumCulled = mesh.visible = false
  mesh.count = 0
  mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage)
  const transform = new THREE.Object3D()
  function emit(type: number, site: Position, length: number, yaw = 0, age = 0) {
    transform.position.copy(site)
    if (type === 1) transform.position.y += 3
    transform.rotation.y = yaw
    transform.scale.set(1, type === 0 ? length : 1, type === 1 ? length : 1)
    transform.updateMatrix()
    for (let i = 0; i < 3; i++) {
      stream.setXYZ(mesh.count, type, i * turn / 3, age)
      mesh.setMatrixAt(mesh.count++, transform.matrix)
    }
  }
  return { mesh, emit, stream }
}

// Drape the wash over the local triangles, including the lip of each shelf.
function groundWash(scene: THREE.Scene, site: Position, radius: number, sun: boolean, elevated = false) {
  const geometry = new THREE.PlaneGeometry(radius * 2, radius * 2, 16, 16).rotateX(-Math.PI / 2)
  const p = geometry.attributes.position
  for (let i = 0; i < p.count; i++) {
    p.setY(i, elevated ? .26 : terrainHeight(site.x + p.getX(i), site.z + p.getZ(i)) - site.y + .045)
  }
  const wash = new THREE.Mesh(geometry, new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    uniforms: { time, beamColor: daylight.uniforms.beamColor },
    vertexShader: `varying vec2 point;
      void main(){ point=uv*2.-1.; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.); }`,
    fragmentShader: `uniform float time; uniform vec3 beamColor; varying vec2 point;
      ${noiseGLSL}
      void main(){
        float r = length(point), fade = 1. - smoothstep(.32, 1., r);
        ${sun ? `
          float leaves = wash(point * 5.2 + vec2(.27*sin(time*1.21+point.y), .2*cos(time+.7*point.x)));
          float spots = smoothstep(.19,.76,leaves) * (.48 + .52*wash(point*11.-time*.12));
          gl_FragColor=vec4(beamColor,fade*(.045+.39*spots));` : `
          float curl = .5+.5*sin(atan(point.y, point.x)*3.-time*3.6+10.*r);
          gl_FragColor=vec4(1.,.91,.56,fade*smoothstep(.04,.39,r)*(.07+.29*curl*curl));`}
      }`,
  }))
  wash.name = sun ? 'DappledSunlight' : 'FlowerVortex'
  wash.userData.noReflect = true
  wash.position.copy(site)
  scene.add(wash)
  return wash
}

function windEffects(scene: THREE.Scene, props: ReturnType<typeof placeGLBSceneUpgrade>['props']) {
  const buds = props.buds.map(({ site }) => {
    const star=site.id.startsWith('star-')
    const vortex = groundWash(scene, site, star ? 3.49 : 2.8, false, star)
    if(star){
      const shaft=new THREE.Mesh(new THREE.CylinderGeometry(1.57,.72,12,24,1,true),new THREE.ShaderMaterial({
        uniforms:{time},transparent:true,depthWrite:false,side:THREE.DoubleSide,forceSinglePass:true,
        blending:THREE.AdditiveBlending,
        vertexShader:`varying vec2 q;
          void main(){q=uv;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}`,
        fragmentShader:`varying vec2 q;uniform float time;
          void main(){
            float shaft=pow(.5+.5*cos(q.x*50.265+q.y*4.-time*1.4),6.);
            float trail=pow(.5+.5*sin(21.*q.y-4.6*time),3.);
            gl_FragColor=vec4(mix(vec3(.24,.84,.73),vec3(1.,.81,.29),shaft),
              (.07+.24*shaft+.09*trail)*(1.-smoothstep(.0,1.,q.y)));
          }`,
      }))
      shaft.name='StarSpringLight'
      shaft.position.y=6
      vortex.add(shaft)
    }
    vortex.visible = false
    return { site, vortex }
  })
  const tunnels = winds.map(site => {
    const dx = site.to.x - site.x, dz = site.to.z - site.z
    return { site, dx, dz, length: Math.hypot(dx, dz), yaw: Math.atan2(dx, dz) }
  })
  const { mesh: ribbons, emit, stream } = windStreams((buds.length + tunnels.length + 1) * 3)
  const capacity = buds.length * 21 + tunnels.length * 48 + 24
  const motes = new THREE.InstancedMesh(foldedLeaf('seed'), new THREE.MeshBasicMaterial({
    color: 0xffe68a, side: THREE.DoubleSide, transparent: true, opacity: .91, depthWrite: false, forceSinglePass: true,
  }), capacity)
  motes.name = 'WindPetals'
  motes.userData.noReflect = true
  motes.instanceMatrix.setUsage(THREE.DynamicDrawUsage)
  motes.frustumCulled = motes.visible = false
  motes.count = 0
  scene.add(ribbons, motes)
  const pose = new THREE.Object3D()
  function fleck(x: number, y: number, z: number, angle: number, size: number) {
    pose.position.set(x, y, z)
    pose.rotation.set(angle * .79, angle, Math.sin(angle))
    pose.scale.setScalar(size)
    pose.updateMatrix()
    motes.setMatrixAt(motes.count++, pose.matrix)
  }
  function update(player: PlayerPhysics, seconds: number) {
    ribbons.count = motes.count = 0
    for (const { site, vortex } of buds) {
      vortex.visible = player.awake.has(site.id) && (!site.id.startsWith('star-') ||
        Math.hypot(player.x-site.x,player.y-site.y,player.z-site.z)<155)
      if (!vortex.visible) continue
      const height = player.flowerLift(site)
      emit(0, site, height, 0, site.id.startsWith('star-') ? -1 : 0)
      for (let i = 0; i < 21; i++) {
        const t = (i / 21 + seconds * (6 + i % 4) / height) % 1
        const angle = i * turn / 3 + t * height * .36 - seconds * 1.65 + .28 * Math.sin(i * 5)
        const r = 1.14 + 1.68 * t + .35 * Math.sin(i + seconds)
        fleck(site.x + r * Math.cos(angle), site.y + t * height, site.z + r * Math.sin(angle),
          angle + i, (.063 + .055 * (i % 3)) * Math.sin(Math.PI * t))
      }
    }
    for (const { site, dx, dz, length, yaw } of tunnels) {
      if (!player.awake.has(site.id)) continue
      emit(1, site, length, yaw)
      for (let i = 0; i < 48; i++) {
        const t = (i / 48 + seconds * 22 / length) % 1, wave = t * 28 - seconds * 2.2 + i * turn / 3
        const bow = Math.sin(Math.PI * t)
        const offset = 1.84 * Math.cos(wave) + Math.sin(13 * t) + 4.2 * bow * Math.sin(7 * t + i * turn / 3 - seconds * .28)
        fleck(site.x + dx * t + offset * dz / length, site.y + 3 + 3.6 * bow + 1.25 * Math.sin(wave) + .58 * Math.sin(18 * t - seconds),
          site.z + dz * t - offset * dx / length, wave, .18 * bow * (1 - .75 * daylight.state.starAlpha))
      }
    }
    if (player.song > 0) {
      const age = 1 - player.song / 1.6, p = player.songAt
      emit(2, p, 1, 0, age)
      for (let i = 0; i < 24; i++) {
        const a = i * 2.4 + age * 3.4, r = .39 + age * (3.8 + (i % 5) * .55)
        fleck(p.x + r * Math.cos(a), p.y + age * (.62 + i % 6 * .35), p.z + r * Math.sin(a),
          a, .129 * Math.sin(Math.PI * age))
      }
    }
    ribbons.visible = ribbons.count > 0
    motes.visible = motes.count > 0
    if (ribbons.visible) ribbons.instanceMatrix.needsUpdate = stream.needsUpdate = true
    if (motes.visible) motes.instanceMatrix.needsUpdate = true
  }
  return { ribbons, update }
}

// nightLights owns the lamp position, animation and glow. Keep its original
// open cone, but evaluate the soft edges per fragment instead of interpolating
// the two end rings of the mesh over the whole sweep.
function softenBeacon(scene: THREE.Scene) {
  const beam = scene.getObjectByName('LighthouseBeam')
  if (!(beam instanceof THREE.Mesh && beam.material instanceof THREE.ShaderMaterial)) return
  beam.userData.noReflect = true
  beam.rotation.order = 'YXZ'
  beam.rotation.x = .29
  beam.scale.set(1.48, 1.48, 2.12)
  beam.material.vertexShader = `
    varying float reach;
    varying vec3 eye, surface, axis;
    void main() {
      reach = 1. - uv.y;
      vec4 p = modelViewMatrix * vec4(position,1.);
      eye = -p.xyz;
      axis = normalize(modelViewMatrix[2].xyz);
      surface = normalMatrix * normal;
      gl_Position = projectionMatrix * p;
    }`
  beam.material.fragmentShader = `
    uniform float glow;
    varying float reach;
    varying vec3 eye, surface, axis;
    void main(){
      vec3 view = normalize(eye);
      float edge = abs(dot(normalize(surface),view));
      float ends = smoothstep(0.,.055,reach) * (1. - smoothstep(.18,1.,reach));
      float grazing = 1. - smoothstep(.88,.998,abs(dot(axis,view)));
      float range = 1. - smoothstep(195.,365.,length(eye));
      float alpha = smoothstep(.15,.25,glow) * (.41 + .59*glow);
      gl_FragColor = vec4(1.,.69,.32, .165*alpha*ends*edge*edge*grazing*range);
    }`
}

function lightShaft(scene: THREE.Scene, site: Position) {
  const shaft = new THREE.Mesh(new THREE.CylinderGeometry(2.32, 3.45, 26, 24, 1, true), new THREE.ShaderMaterial({
    transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, forceSinglePass: true,
    uniforms: { time, beamColor: daylight.uniforms.beamColor, starAlpha: daylight.uniforms.starAlpha },
    vertexShader: `varying vec2 coord; varying vec3 normalV,eye;
      void main(){ coord=uv;normalV=normalMatrix*normal;
        vec4 view=modelViewMatrix*vec4(position,1.);eye=-view.xyz;gl_Position=projectionMatrix*view; }`,
    fragmentShader: `varying vec2 coord; varying vec3 normalV,eye;uniform float time, starAlpha;uniform vec3 beamColor;
      void main(){
        float edge = pow(clamp(abs(dot(normalize(normalV), normalize(eye))), 0.0, 1.0), 3.4);
        float ray=.72+.17*sin(75.398*coord.x+time*.46)+.11*sin(31.416*coord.x-time*.68+coord.y*4.);
        float ends = smoothstep(0.0, 0.26, coord.y) * (1.0 - smoothstep(0.42, 1.0, coord.y));
        float dist = length(eye);
        float range = 1.0 - smoothstep(42.0, 105.0, dist);
        // A low summit camera can still be within 27 m of a high shaft's foot.
        // Keep nearby clearings lit, and suppress distant shafts over the cloud sea.
        range *= 1.0 - smoothstep(172.0, 180.0, cameraPosition.y) * smoothstep(30.0, 46.0, dist);
        float belowCam = 1.0 - smoothstep(15.0, 27.0, cameraPosition.y - ${site.y.toFixed(2)});
        vec3 champagne = mix(beamColor, vec3(1.0, 0.90, 0.62), 0.45);
        gl_FragColor = vec4(champagne, .26 * ray * edge * ends * range * belowCam * (1.0 - starAlpha * 0.85));
      }`,
  }))
  shaft.name = 'LightShaft'
  shaft.userData.noReflect = true
  groundWash(scene, site, 3.57, true)
  shaft.position.set(site.x + 2.8, site.y + 11.8, site.z)
  shaft.rotation.z = -.226
  scene.add(shaft)
}

// Each blade fans out from a raised midrib. Notches in the rim keep the
// silhouettes readable at gliding height, even when a leaf turns edge-on.
function foldedLeaf(kind: 'spring' | 'maple' | 'ginkgo' | 'seed') {
  const rim: number[][] = []
  if (kind === 'spring') {
    for (let i = 0; i < 5; i++) for (const [offset, radius] of [[-.5, .38], [-.27, .85], [-.09, 1], [0, .85], [.09, 1], [.27, .85]]) {
      const angle = (i + offset) * turn / 5
      rim.push([Math.cos(angle) * radius, Math.sin(angle) * radius])
    }
  } else if (kind === 'maple') {
    const half = [[.05, -.96], [.08, -.21], [.61, -.41], [.42, -.13], [1, .23], [.55, .25],
      [.7, .79], [.24, .45], [.27, .69]]
    rim.push(...half, [0, 1.15], ...half.reverse().map(([x, y]) => [-x, y]))
  } else if (kind === 'ginkgo') {
    rim.push([-.045, -.95], [-.1, -.15])
    for (let i = -8; i <= 8; i++) {
      const a = i * .157
      rim.push([Math.sin(a), Math.cos(a) - (i === 0 ? .25 : i % 2 ? .11 : .06)])
    }
    rim.push([.1, -.15], [.045, -.95])
  } else rim.push([0, -1], [-.31, .1], [-.23, .67], [0, 1], [.29, .48], [.23, -.23])
  const vertices = [0, 0, .13], triangles: number[] = [], colors = [1, .97, .8]
  rim.forEach(([x, y], i) => {
    vertices.push(x, y, -.27 * x * x + .12 * y * y)
    colors.push(1, .79 + .2 * y * y, .83 + .16 * x * x)
    triangles.push(0, i + 1, (i + 1) % rim.length + 1)
  })
  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(vertices, 3))
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3))
  geometry.setIndex(triangles)
  return geometry
}

function particles(scene: THREE.Scene) {
  const rand = seeded(883), transform = new THREE.Object3D()
  type Effect = (seconds: number, songAt: Position, song: number, eye: Point) => void
  const effects: Effect[]=[]
  const specs=[
    ['spring',0xffd6e0,foldedLeaf('spring'),184],
    ['summer',0xffe49e,new THREE.OctahedronGeometry(1),98],
    ['autumn',0xe7572a,foldedLeaf('maple'),117],
    ['autumn',0xffc338,foldedLeaf('ginkgo'),92],
    ['winter',0xeef7ff,new THREE.CircleGeometry(1,6),310],
  ] as const
  let previous=-1
  const pools=specs.map(([season,color,shape,count],index)=>{
    const mesh=effectBatch(scene,'Particles-'+season+(index===3?'-ginkgo':''),shape,color,0,count)
    const drops=Array.from({length:count},()=>({x:rand()*32,z:rand()*32,h:rand(),speed:.8+rand()*.4}))
    return {mesh,drops,season}
  })
  effects.push((seconds,_,song,eye)=>{
    const p=eye as Position, air=seaBreeze(seconds)
    const dt=previous<0?1:Math.max(0,seconds-previous)
    previous=seconds
    let active:typeof islands.main.season='summer', best=65
    for(const site of Object.values(islands)){
      const d=distance(site,p)-site.radius
      if(d<best){best=d;active=site.season}
    }
    const wrap=(n:number)=>n-32*Math.floor((n+16)/32)
    for(const {mesh,drops,season} of pools){
      const snow=season==='winter',gold=season==='summer'
      const goal=season===active?(gold?.63:.92):0
      mesh.material.opacity=THREE.MathUtils.damp(mesh.material.opacity,goal,2.3,dt)
      mesh.count=0
      if(mesh.material.opacity>.012) drops.forEach((drop,i)=>{
        const a=seconds*drop.speed+i*2.39
        const t=(drop.h+seconds*(gold?.077:snow?.124:.15)*drop.speed)%1
        const x=wrap(drop.x-p.x+Math.sin(a)+air.x*t*3),z=wrap(drop.z-p.z+.5*Math.cos(a)+air.z*t*3)
        const envelope=smooth(0,.12,t)*(1-smooth(.83,1,t))*(1-smooth(12,16,Math.hypot(x,z)))
        if(envelope<.01) return
        transform.position.set(p.x+x,p.y+(gold?t:1-t)*13-3+.27*Math.cos(a*2)+song*.32,p.z+z)
        transform.scale.setScalar((gold?.029:snow?.048:.1)*drop.speed*envelope)
        transform.rotation.set(-.92+.73*Math.sin(a),.52*Math.cos(a*.87),a*.58)
        transform.updateMatrix()
        mesh.setMatrixAt(mesh.count++,transform.matrix)
      })
      commitBatch(mesh)
    }
  })
  // Dust follows the tilt of the four shafts. Only nearby pools of sunlight
  // need visible flecks, and a single draw covers all four.
  const grains = effectBatch(scene, 'KomorebiDust', new THREE.IcosahedronGeometry(1), 0xffedaf, .72, sunbeams.length * 42)
  const tint = new THREE.Color()
  effects.push((seconds, _songAt, _song, eye) => {
    grains.count = 0
    for (const site of sunbeams) {
      const visible = (1 - smooth(24, 72, distance(site, eye))) * (1 - daylight.state.starAlpha)
      if (visible <= .01) continue
      for (let i = 0; i < 42; i++) {
        const phase = (i * .618034 + seconds * (.045 + (i % 5) * .006)) % 1
        const angle = i * 2.4 + seconds * .23, radius = .4 + (i % 10) * .22
        const h = .48 + phase * 13
        transform.position.set(site.x + h * .23 + radius * Math.cos(angle), site.y + h,
          site.z + radius * Math.sin(angle) + .26 * Math.sin(seconds + i))
        const glint = .65 + .35 * Math.sin(seconds * 1.8 + i * 7)
        transform.scale.setScalar((.024 + .016 * (i % 3)) * glint * Math.sin(Math.PI * phase) * visible)
        transform.updateMatrix()
        grains.setColorAt(grains.count, tint.setRGB(1, .84 + .16 * glint, .66 + .34 * glint))
        grains.setMatrixAt(grains.count++, transform.matrix)
      }
    }
    commitBatch(grains)
  })
  const steam = billowingMist('Particles-steam', 128, 0xfffaf1, .274)
  const sources = Array.from({ length: steam.mesh.count }, (_, i) => {
    if (i >= 64) return {
      x: -40 + (rand() - .5) * 5.8, z: -666 + (i - 64) * 1.6,
      y: 52.16, phase: rand(), speed: .19 + .12 * rand(),
    }
    const source = i >= 22, origin = source ? inlandPools[0] : buildings.bath, spread = source ? 8.4 : 3.8
    const x = origin.x + (rand() - .5) * spread, z = origin.z + (rand() - .5) * spread
    const y = source ? origin.y : terrainHeight(x, z)
    return { x, z, y, phase: rand(), speed: .22 + .13 * rand() }
  })
  steam.mesh.frustumCulled=false
  steam.mesh.userData.noReflect=true
  scene.add(steam.mesh)
  const impacts = [...waterfallTiers, ...estuaryTiers].map(t => t.foot).concat(springSource)
  const spray = billowingMist('WaterfallSpray', impacts.length * 32, 0xedffff, .53)
  const bounds = new THREE.Box3()
  for (const foot of impacts) bounds.expandByPoint(new THREE.Vector3().copy(foot))
  spray.mesh.boundingSphere = bounds.expandByScalar(4).getBoundingSphere(new THREE.Sphere())
  scene.add(spray.mesh)
  effects.push((seconds,_songAt,_song,eye) => {
    const air = seaBreeze(seconds)
    let vapors=0
    for(const {x,z,y,phase,speed} of sources){
      if((eye.x-x)**2+(eye.z-z)**2>210**2) continue
      const t = (phase + seconds * speed) % 1
      steam.puff(vapors++, x + air.x * t * t * 2.2, y + .36 + t * 3.3, z + air.z * t * t * 2, .44 + 1.18 * t, t)
    }
    steam.mesh.count=vapors
    steam.mesh.visible=vapors>0
    if(vapors) steam.commit()
    let drops=0
    for(let j=0;j<impacts.length;j++){
      const foot=impacts[j],spring=foot===springSource
      if((eye.x-foot.x)**2+(eye.z-foot.z)**2>240**2) continue
      for(let k=0;k<32;k++){
        const i=j+k*impacts.length
        const t = (seconds * (1.14 + .19 * Math.sin(i)) + .618 * i) % 1
        const a = i * 2.4, r = spring ? .18 + .83 * t : 1 + t
        const lift = (spring ? 2.2 : 4) * t * (1 - t) * (.74 + .32 * Math.sin(i))
        spray.puff(drops++, foot.x + r * Math.cos(a), foot.y + lift, foot.z + r * Math.sin(a), .09 + (spring ? .31 : .52) * t, t)
      }
    }
    spray.mesh.count=drops
    spray.mesh.visible=drops>0
    if(drops) spray.commit()
  })
  return effects
}

export interface WorldStoryState {
  summitChimeHung?: boolean
  homecoming?: boolean
  rallyBanner?: boolean
  fisheryCurtain?: boolean
  yunParasol?: boolean
  momoBrave?: boolean
  firstBuds?: boolean
  acheVane?: boolean
  liyinChimes?: boolean
  leafBoatLaunched?: boolean
  leafBoatFound?: boolean
  ginzanWarmth?: boolean
  cocoaShared?: boolean
  towelSecret?: boolean
  koiCompanion?: boolean
}

export interface WorldOptions extends WorldStoryState {
  onOarDip?: () => void
}
type Journey = WorldStoryState & {
  mirrorEchoCount?: number
  quests?: WorldStoryState
  postcards?: ReadonlySet<string>
  worldStory?: WorldStoryState
  rewards?: ReadonlySet<string>
  recordedVoices?: ReadonlySet<string>
  bestRally?: number
  lotusAwake?: ReadonlySet<string>
}

function animateSkiff(root: THREE.Object3D, state: { paddlePhase: number; grips: { L: THREE.Vector3; R: THREE.Vector3 } }, onOarDip?: () => void) {
  const mixer = new THREE.AnimationMixer(root)
  function action(name: string) {
    const clip = THREE.AnimationClip.findByName(root.animations, name)
    if (!clip) throw new Error(`缺少邮船动作 ${name}`)
    return mixer.clipAction(clip).play()
  }
  const row = action('Row'), stow = action('Stow'), wind = action('Wind')
  const oars = ['OarL', 'OarR'].map(name => joint(root, name) as THREE.Mesh)
  const drips = ['DripL', 'DripR'].map(name => joint(root, name))
  for (const drip of drips) drip.userData.noReflect = true
  const cloth = joint(root, 'SailCloth') as THREE.Mesh
  // Mirror the stroke about each rowlock when backing up. Preserve the
  // recovery timing so the sprays still fall off the emerging blades.
  const reverseClip = row.getClip().clone()
  for (const track of reverseClip.tracks) {
    const v = track.values
    if (track.name.endsWith('.quaternion')) {
      for (let i = 0; i < v.length; i += 4) { v[i] *= -1; v[i + 1] *= -1 }
    } else if (track.name.endsWith('.position')) {
      for (let i = 2; i < v.length; i += 3) v[i] = 2 * oars[0].position.z - v[i]
    }
  }
  const back = mixer.clipAction(reverseClip).play()
  const blades = oars.map(oar => {
    const blade = oar.geometry.getAttribute('position'), ends: THREE.Vector3[] = []
    for (let i = 0; i < blade.count; i++) {
      if (Math.abs(blade.getX(i)) > 1.8) ends.push(new THREE.Vector3().fromBufferAttribute(blade, i))
    }
    return { oar, ends }
  })
  const point = new THREE.Vector3()
  let last: number | undefined, furled = 1, stowed = 1, reverse = 0, phase = 0, immersed = false
  return (seconds: number, speed: number, sailing: boolean, rowing: boolean) => {
    const dt = last === undefined ? 0 : Math.max(0, seconds - last)
    const move = (value: number, target: number, rate: number) =>
      last === undefined ? target : THREE.MathUtils.clamp(target, value - dt * rate, value + dt * rate)
    stowed = move(stowed, Number(!rowing), rowing ? 3.4 : 1 / stow.getClip().duration)
    furled = move(furled, Number(!sailing), 1.25)
    reverse = move(reverse, Number(speed < 0), 4)
    last = seconds
    if (rowing) phase = (phase + dt * (.84 + .146 * Math.abs(speed))) % row.getClip().duration
    state.paddlePhase = phase * Math.PI * 2 / row.getClip().duration
    row.time = back.time = phase
    const windWeight = smooth(.72, 1, stowed) * (1 - furled)
    const tuck = smooth(0, .48, stowed)
    row.setEffectiveWeight((1 - tuck) * (1 - reverse))
    back.setEffectiveWeight((1 - tuck) * reverse)
    stow.time = stowed * stow.getClip().duration
    stow.setEffectiveWeight(tuck - windWeight)
    wind.time = seconds % wind.getClip().duration
    wind.setEffectiveWeight(windWeight)
    mixer.update(0)
    // Wind animates SailMast and the inflated cloth. The rowing and dock
    // states share a half-reefed sail even though the oars have different poses.
    cloth.morphTargetInfluences![0] = furled
    if (furled > 0) cloth.scale.set(1 - .053 * furled, 1 - .357 * furled, 1 - .431 * furled)
    for (const drip of drips) drip.visible = rowing && drip.scale.x > .015 && stowed < .02
    // Detect the first actual water contact of the pair, including hull roll.
    root.updateMatrix()
    for (const [i, oar] of oars.entries()) {
      oar.updateMatrix()
      const grip = i ? state.grips.R : state.grips.L
      grip.set(i ? -.71 : .71, 0, 0).applyMatrix4(oar.matrix).applyMatrix4(root.matrix)
    }
    const wet = rowing && blades.some(({ oar, ends }) => {
      return ends.some(tip => point.copy(tip).applyMatrix4(oar.matrix).applyMatrix4(root.matrix).y <= 0)
    })
    if (wet && !immersed) onOarDip?.()
    immersed = wet
  }
}

function bambooLeafBoat(scene: THREE.Scene) {
  // Sit inside the lowered coping, on the open stretch just before the wheel.
  const site = { ...aqueductPath[0], x: aqueductPath[0].x + .18, z: aqueductPath[0].z + .095 }
  const boat = group(scene, site.x, site.y, site.z)
  boat.name = 'BambooLeafBoat'
  boat.scale.setScalar(2.14)
  boat.userData.noReflect = true
  oval(boat, 0xc7f5ee, 0, .06, 0, .62, .016, .27)
  for (const side of [-1, 1]) {
    sheet(boat, side > 0 ? 0x86c446 : 0x4f9a52, [
      [-.58, .31, 0], [-.3, .045, 0], [.31, .045, 0], [.6, .34, 0],
      [-.26, .22, .22 * side], [.25, .22, .22 * side],
    ], [0, 1, 4, 1, 2, 4, 4, 2, 5, 2, 3, 5])
    beam(boat, 0xd9e378, [-.26, .22, .22 * side], [.25, .22, .22 * side], .018)
    beam(boat, 0xc5dc6c, [-.05, .09, 0], [.25, .22, .22 * side], .015)
  }
  // Fly the pennant upstream, away from the descending paddle sweep.
  beam(boat, 0xecc66c, [-.13, .08, 0], [-.16, 1.24, 0], .025)
  sheet(boat, 0xf23b1b, [[-.16,1.21,0],[-.86,.99,.095],[-.15,.74,0]], [0,1,2])
  oval(boat,0xffe27a,-.35,.98,.03,.094,.094,.026)
  // Suspend the reply bell above the gunwale, clear of the stone coping.
  beam(boat,0xd62d21,[-.15,.76,0],[-.34,.59,0],.026)
  beam(boat,0xd62d21,[-.34,.59,0],[-.34,.52,0],.023)
  oval(boat,0xe8a231,-.34,.45,0,.098,.098,.098)
  pole(boat,0xffd369,-.34,.38,0,.108,.036)
  oval(boat,0x694331,-.34,.33,0,.032,.042,.032)
  batch(boat)
  return (seconds: number, story: WorldStoryState, player?: PlayerPhysics) => {
    boat.visible = !!story.leafBoatLaunched && !story.leafBoatFound &&
      (!player || boat.position.distanceToSquared(player) < 120 ** 2)
    if (!boat.visible) return
    boat.position.set(site.x + .12 * Math.sin(seconds * .83), site.y + .012 + .021 * Math.sin(seconds * 2.1), site.z)
    boat.rotation.set(.086 * Math.sin(seconds * 2.3), .14 * Math.cos(seconds), .052 * Math.sin(seconds * 1.63))
  }
}

// Construct a keepsake only after its quest has actually unlocked it.
// The scene owns the node across save reloads. Hidden pieces never tick.
function harborMemories(scene:THREE.Scene,sketches:THREE.Object3D[]){
  const pier=docks[0]
  function memory(build:()=>{root:THREE.Group; tick?:(seconds:number)=>void},range=146){
    let item:ReturnType<typeof build>|undefined
    return (show:boolean,seconds:number,player?:PlayerPhysics)=>{
      if(!show && !item) return
      item??=build()
      const {root,tick}=item
      root.userData.noReflect=true
      root.visible=show && (!player || root.position.distanceToSquared(player)<range*range)
      if(root.visible) tick?.(seconds)
    }
  }
  const greeting=memory(()=>{
    const root=group(scene,pier.x+1.79,buildings.post.y,pier.start+1)
    root.name='SpringRallyPennant'
    pole(root,0x97522c,0,2.13,0,.093,4.51)
    oval(root,0xdd9d37,0,4.42,0,.16,.15,.16)
    const flag=group(root,0,4.22,0)
    sheet(flag,0xd9412d,[[0,0,0],[2.52,.075,.05],[2.09,-.69,.18],[2.54,-1.37,.1],[0,-1.34,0]],
      [0,1,2,0,2,4,2,3,4])
    oval(flag,0xffc457,.92,-.59,.04,.4,.4,.13)
    for(const side of [-1,1]){
      for(let i=0;i<8;i++){
        const x=i*.23
        beam(flag,0xfff0be,[x,-1+.07*Math.cos(x*7),side*.18],[x+.23,-1+.07*Math.cos((x+.23)*7),side*.18],.047)
      }
      sheet(flag,0xfff4d4,[[.46,-.35,side*.18],[.9,-.55,side*.18],[1.53,-.24,side*.18],[.92,-.74,side*.18]],[0,1,3,1,2,3])
    }
    batch(flag)
    return {root,tick(t){flag.rotation.set(.08*Math.cos(t*2),.18+.25*Math.sin(t*3.2),.056*Math.sin(t*4))}}
  })
  const inn=buildings.inn,wall=group(scene,inn.x,inn.y+2.36,inn.z+3.33)
  wall.name='MomoSeasonPostcards'
  wall.userData.noReflect=true
  wall.scale.setScalar(1.04)
  const clips=group(wall)
  beam(clips,0x6d4131,[-1.42,.22,0],[1.42,.22,0],.03)
  beam(clips,0x6d4131,[-1.12,-.36,0],[1.12,-.36,0],.03)
  const prints=sketches.map(sketch=>{
    const art=joint(sketch,'RegionalCanvas') as THREE.Mesh
    const i=art.userData.easelIndex, name=easels[i].name
    const row=i<5?0:1, col=row===0?i:i-5, rowCount=row===0?5:4
    const x=(col-(rowCount-1)/2)*.595, y=(row===0?-.07:-.65)-.028*Math.cos(4*i)
    const card=group(wall,x,y,0)
    card.rotation.z=.07*Math.cos(2*i)
    box(card,0xffefd0,0,0,0,.584,.455,.041)
    box(card,0xb48754,0,.235,.033,.056,.205,.06)
    batch(card)
    const image=new THREE.Mesh(art.geometry,art.material)
    image.name='MomoPostcard'
    image.userData.postcard=name
    image.position.set(0,.013,.024)
    image.scale.setScalar(.414)
    card.add(image)
    return {card,image,name}
  })
  batch(clips)
  const warmth=memory(()=>{
    const house=snowHouses[0],scale=houseProportions(0)
    const root=group(scene,house.x,house.y,house.z)
    root.name='GinzanWarmthKeepsake'
    root.rotation.y=house.yaw
    root.scale.set(scale.x,house.heightScale,scale.z)
    const trim=group(root)
    const amber=new THREE.MeshBasicMaterial({color:0xffba52})
    box(root,amber,2.8,2.29,4.21,2.44,2.26,.048)
    for(let j=-3;j<=3;j++) box(trim,0x73412c,2.8+j*.4,2.29,4.26,.048,2.31,.052)
    for(let j=-2;j<=2;j++) box(trim,0x73412c,2.8,2.29+j*.56,4.26,2.48,.051,.054)
    oval(root,amber,2.23,2.83,5.48,.29,.44,.29)
    pole(trim,0x583327,2.23,3.43,5.48,.026,.47)
    for(const y of [2.46,3.2]) pole(trim,0x733c28,2.23,y,5.48,.185,.083)
    box(trim,0x97572f,1.58,.18,5.81,2.73,.36,1.29)
    for(const x of [.69,1.04]){
      for(const z of [5.66,5.96]) box(trim,0x603b29,x,.403,z,.24,.092,.074)
      box(trim,0xdca666,x,.49,5.8,.261,.088,.576)
      for(const side of [-1,1]) beam(trim,0xad3520,[x,.636,5.65],[x+side*.11,.538,5.9],.035)
    }
    pole(trim,0xce894d,2.05,.684,5.86,.49,.65,1.13,16)
    for(const y of [.47,.92]) pole(trim,0x775044,2.05,y,5.86,y>.5?.56:.517,.052,1,16)
    pole(trim,0x8dc1ad,2.05,1.012,5.86,.505,.015,1,16)
    batch(trim)
    const steam=billowingMist('HinokiFootSteam',15,0xffedcb,.52)
    steam.mesh.boundingSphere=new THREE.Sphere(new THREE.Vector3(2,1.76,5.86),2.4)
    root.add(steam.mesh)
    return {root,tick(t){
      for(let i=0;i<15;i++){
        const u=(i*.618+t*.41)%1
        steam.puff(i,2.05+.22*Math.sin(i*2.4)+u*.24*Math.cos(t+u*4),1.02+u*1.44,
          5.86+.22*Math.cos(i*2.4),.16+.38*u,u)
      }
      steam.commit()
    }}
  },128)
  const tea=memory(()=>{
    const root=group(scene,neighbors.松伯.x+1.79,neighbors.松伯.y,424.11)
    root.name='SongboFirstBuds'
    for(const x of [-.94,.94]){
      pole(root,0x744630,x,1.24,.6,.076,2.55)
      box(root,0x77432b,x,.33,0,.12,.66,.65)
    }
    box(root,0x46726a,0,2.48,.24,2.41,.16,1.72).rotation.x=-.16
    box(root,0xb86f3d,0,.69,0,2.16,.13,.83)
    for(const x of [-.53,.53]){
      pole(root,0x397775,x,.87,0,.122,.22,1.28)
      pole(root,0xb4ba49,x,.985,0,.137,.013)
    }
    oval(root,0x685041,0,.95,0,.28,.24,.24)
    beam(root,0x79503b,[.12,.95,0],[.36,1.12,0],.065)
    pole(root,0xcd9751,0,1.18,0,.17,.055)
    batch(root)
    const plume=billowingMist('FirstTeaSteam',18,0xfff1ce,.54)
    plume.mesh.boundingSphere=new THREE.Sphere(new THREE.Vector3(0,1.55,0),1.75)
    root.add(plume.mesh)
    return {root,tick(t){
      for(let i=0;i<18;i++){
        const u=(t*.53+i*.618)%1
        plume.puff(i,(i%2?.53:-.53)+u*.125*Math.sin(7*u+t),1+u*1.12,.066*Math.cos(i+t),.081+.25*u,u)
      }
      plume.commit()
    }}
  },78)
  const lamp=memory(()=>{
    const root=group(scene,pier.x-1.66,buildings.post.y,pier.end-.55)
    root.name='HomecomingLantern'
    pole(root,0x734833,0,1.38,0,.091,2.96)
    beam(root,0x754528,[0,2.76,0],[.81,2.76,0],.078)
    const handle=new THREE.Mesh(new THREE.TorusGeometry(.214,.032,6,16),gouache(0x8a6336))
    handle.position.set(.59,2.55,0)
    root.add(handle)
    oval(root,new THREE.MeshBasicMaterial({color:0xffba41}),.59,1.95,0,.36,.51,.36)
    for(const y of [1.5,2.4]) pole(root,0x713d25,.59,y,0,.248,.103)
    const glow=new THREE.Mesh(new THREE.PlaneGeometry(5.2,5.2),new THREE.ShaderMaterial({
      blending:THREE.AdditiveBlending,transparent:true,depthWrite:false,uniforms:{time},
      vertexShader:`varying vec2 q;void main(){
        q=uv*2.-1.;vec4 v=modelViewMatrix*vec4(0.,0.,0.,1.);
        v.xy+=position.xy;gl_Position=projectionMatrix*v;}`,
      fragmentShader:`varying vec2 q;uniform float time;
        void main(){float r=length(q);float halo=pow(max(0.,1.-r),3.);
        gl_FragColor=vec4(1.,.46,.085,halo*(.86+.08*sin(time*4.)));}`,
    }))
    glow.position.set(.59,1.95,0)
    root.add(glow)
    return {root}
  },510)
  return (s:WorldStoryState,t:number,p?:PlayerPhysics,postcards?:ReadonlySet<string>)=>{
    greeting(!!s.rallyBanner,t,p)
    let anyPostcard=false
    for(const {card,image,name} of prints){
      const shown=Boolean(s.momoBrave) && !!postcards?.has(name)
      card.visible=image.visible=shown
      if(shown) anyPostcard=true
    }
    wall.visible=anyPostcard && (!p || wall.position.distanceToSquared(p)<92**2)
    warmth(Boolean(s.ginzanWarmth || s.cocoaShared || s.towelSecret),t,p)
    tea(!!s.firstBuds,t,p)
    lamp(!!s.summitChimeHung && !s.homecoming,t,p)
  }
}

function mirrorEchoes(scene:THREE.Scene){
  const film=joint(scene,'MirrorWaterFilm') as THREE.Mesh<THREE.BufferGeometry,THREE.ShaderMaterial>
  const spots:THREE.Vector4[]=film.material.uniforms.echoSpots.value
  const answered=spots.map(()=>-Infinity)
  let previous=0,since=0,charging=false
  return (p:PlayerPhysics,t:number,solvedCount=0)=>{
    const deck=queryMirrorCausewayDeck(p.x,p.z),next=MIRROR_ECHO_SPOTS[solvedCount]
    const still=!!next && !p.riding && p.mode==='walk' && deck!==undefined &&
      Math.abs(p.y-deck)<=.12 && Math.hypot(p.vx,p.vz)<=.3 && distance(p,next)<=next.radius
    if(!still || !charging || previous!==solvedCount || t<since) since=t
    charging=still
    for(let i=0;i<spots.length;i++){
      if(i<solvedCount){
        if(i>=previous || t<answered[i]) answered[i]=t
        const age=t-answered[i]
        spots[i].w=age<3.35?age:1.04+.18*Math.sin(age*.84)
      } else spots[i].w=i===solvedCount && still ? -1.9+.8*Math.min(1,(t-since)/1.2) : -1
    }
    previous=solvedCount
  }
}

function storyScenery(scene: THREE.Scene, sketches: THREE.Object3D[]) {
  const memories=harborMemories(scene,sketches)
  const drift = bambooLeafBoat(scene)
  const beacons = homewardRings.map((p, i) => {
    const from = homewardRings[i - 1] ?? buildings.tower
    const ring = halo(0xffda67)
    ring.name = 'HomewardRing' + (i + 1)
    ring.userData.noReflect = true
    ring.position.copy(p)
    ring.rotation.y = Math.atan2(p.x - from.x, p.z - from.z)
    ring.scale.setScalar(i === 4 ? 2.9 : 9)
    const glow = halo(0xffe8a4)
    glow.scale.setScalar(1.055)
    glow.material.blending = THREE.AdditiveBlending
    ring.add(glow)
    const bell = model('landmarks', 'EdoChime', ring)
    bell.position.y = .97
    bell.scale.setScalar(.32)
    scene.add(ring)
    return { ring, glow, bell }
  })
  const summit = joint(scene, 'SanctuaryTemple')
  const bronze = summit.getObjectByName('SanctuaryBell')
  const festival = group(summit, 0, bronze?.position.y ?? 7.57, 0)
  festival.name = 'SummitChime'
  const main = model('landmarks', 'EdoChime', festival)
  main.scale.setScalar(1.76)
  const strip = joint(main, 'Tanzaku')
  strip.scale.y = 1.38
  const paper = joint(strip, 'Tanzaku_Pigment') as THREE.Mesh
  paper.material = gouache(0xed381c)

  // The parasol asset includes the tea tray, kettle, cups and red cushions.
  const teaSite = teaSeat
  const tea = group(scene, teaSite.x, teaSite.y, teaSite.z)
  tea.name = 'YunTea'
  if (validateGrounding(teaSite.x, teaSite.z, 1.2, .2).ok) {
    const parasol = model('architecture', 'NodateParasol', tea)
    parasol.rotation.y = -.6
    parasol.scale.setScalar(.84)
  }

  const easel = sketches.find(node => distance(node.position, easels[1]) < .1)
  const rail = anchor(lookout.x + lookout.width / 2 - .96, lookout.z - .76)
  const railSafe = validateGrounding(rail.x, rail.z, .82, .22).ok
  const mill = buildings.mill
  const vane = group(scene, mill.x - 1.6, mill.y + 5.8, mill.z)
  vane.name = 'AcheVane'
  pole(vane, 0x976135, 0, .97, 0, .073, 2.16)
  const rotor = group(vane, 0, 1.88, .16)
  rotor.name = 'BambooRotor'
  for (let i = 0; i < 6; i++) {
    const blade = group(rotor)
    blade.rotation.z = i * Math.PI / 3
    beam(blade, 0xd89f4c, [0, 0, 0], [0, 1.17, 0], .034)
    sheet(blade, i % 2 ? 0xffc247 : 0xaad349, [[0, .11, 0], [0, 1.18, 0], [.36, 1, .15], [.24, .39, .12]], [0, 1, 2, 0, 2, 3])
  }
  oval(rotor, 0xd14b1f, 0, 0, .09, .16, .16, .15)
  batch(rotor, true)

  const blue = group(scene)
  blue.name = 'LiyinChimes'
  const pier = docks[0], glass = buildings.glass
  const tint = new THREE.MeshStandardMaterial({ color: 0x198bda, emissive: 0x128adf, emissiveIntensity: .92,
    transparent: true, opacity: .88, depthWrite: false, side: THREE.DoubleSide })
  const chains: THREE.Object3D[] = []
  for (const [x, y, z] of [[glass.x, glass.y + 3.37, glass.z + 3.12], [pier.x, buildings.post.y + 3.66, pier.start]]) {
    if (!validateGrounding(x, z, .55, .22).ok) continue
    const dock = x === pier.x
    if (dock) {
      for (const side of [-1, 1]) pole(blue, 0x864b31, x + side * 1.91, y - 1.87, z, .087, 3.8)
    }
    beam(blue, 0x8b5132, [x - 2.1, y, z], [x + 2.1, y, z], .067)
    const half = dock ? 1 : 2
    for (let i = -half; i <= half; i++) {
      const bell = model('landmarks', 'EdoChime', blue)
      bell.position.set(x + i * (dock ? 1.18 : .75), y, z)
      bell.scale.setScalar(dock ? .44 : .63 + .064 * Math.cos(i * 3))
      const glassMesh = joint(bell, 'EdoChime_Glass') as THREE.Mesh
      glassMesh.material = tint
      chains.push(bell)
    }
  }

  const { court, fishery } = buildings
  const banner = group(scene, court.x - 6.85, court.y, court.z - 3.8)
  banner.name = 'RallyBanner'
  pole(banner, 0xa06032, 0, 1.92, 0, .067, 3.93)
  const flag = group(banner, 0, 3.76, 0)
  sheet(flag, 0xe8391f, [[0, 0, 0], [1.95, 0, 0], [1.55, -.5, 0], [1.95, -1, 0], [0, -1, 0]], [0, 1, 2, 0, 2, 4, 2, 3, 4])
  oval(flag, 0xffcf46, .71, -.5, 0, .32, .32, .044)
  const curtain = group(scene, fishery.x, fishery.y + 3.23, fishery.z + 3.16)
  curtain.name = 'FisheryCurtain'
  beam(curtain, 0x85462b, [-1.84, 0, 0], [1.84, 0, 0], .048)
  const panels = [-1, 0, 1].map(i => {
    const panel = group(curtain, i * 1.08, 0, 0)
    box(panel, 0xffeed1, 0, -.58, 0, 1.035, 1.16, .027)
    oval(panel, 0x235f78, .078, -.56, .02, .32, .17, .028)
    sheet(panel, 0x235f78, [[-.19, -.56, .023], [-.4, -.39, .023], [-.4, -.73, .023]], [0, 1, 2])
    oval(panel, 0xffedcb, .23, -.52, .05, .035, .035, .018)
    batch(panel)
    return panel
  })
  for (const prop of [tea, vane, blue, banner, curtain]) prop.userData.noReflect = true
  return (seconds: number, story: WorldStoryState, player?: PlayerPhysics, postcards?:ReadonlySet<string>) => {
    memories(story,seconds,player,postcards)
    drift(seconds, story, player)
    const wind = seaBreeze(seconds)
    beacons.forEach(({ ring, glow, bell }, i) => {
      ring.visible = !!story.summitChimeHung && !story.homecoming
      if (!ring.visible) return
      const pulse = Math.sin(seconds * 2 - i)
      const guide = !player || player.mode === 'glide' || player.y >= 168 ? 1 :
        1 - smooth(48, 65, ring.position.distanceTo(player))
      ring.material.opacity = guide * (.72 + .13 * pulse)
      glow.material.opacity = guide * (.31 + .18 * pulse)
      ring.material.visible = glow.material.visible = bell.visible = guide > 0
      bell.scale.setScalar(.32 * guide)
      bell.rotation.z = .18 * pulse
    })
    festival.visible = !!story.summitChimeHung
    if (bronze) bronze.visible = !festival.visible
    festival.rotation.z = .13 * wind.x * Math.sin(seconds * 2.6)
    strip.rotation.set(-.41 * wind.z, Math.sin(seconds * 2.2) * .28, wind.x * (.4 + .23 * Math.sin(seconds * 3)))
    tea.visible = !!story.yunParasol
    const brave = !!story.momoBrave && railSafe
    syncStoryFixtures(brave, tea.visible, !!story.firstBuds)
    if (easel) {
      easel.position.copy(easels[1])
      easel.rotation.y = brave ? -Math.PI / 2 : 0
    }
    vane.visible = !!story.acheVane
    rotor.rotation.z = seconds * 7 + 5 * wind.travel
    blue.visible = !!story.liyinChimes
    if (blue.visible) chains.forEach((bell, i) => {
      bell.rotation.z = wind.x * (.31 + .21 * Math.sin(seconds * 3.3 + i * .84))
      bell.rotation.x = -.28 * wind.z
    })
    banner.visible = !!story.rallyBanner && (!player || banner.position.distanceToSquared(player) < 180 ** 2)
    if (banner.visible) flag.rotation.y = -.24 * wind.z + .14 * Math.sin(seconds * 4)
    curtain.visible = !!story.fisheryCurtain
    panels.forEach((panel, i) => { panel.rotation.x = -.09 - wind.z * (.19 + .13 * Math.sin(seconds * 3 + i)) })
  }
}

function effectBatch(scene: THREE.Scene, name: string, shape: THREE.BufferGeometry, color: number, opacity: number, count: number) {
  const mesh = new THREE.InstancedMesh(shape, new THREE.MeshBasicMaterial({
    color, transparent: true, opacity, depthWrite: false, side: THREE.DoubleSide, forceSinglePass: true,
  }), count)
  mesh.name = name
  mesh.frustumCulled = mesh.visible = false
  mesh.userData.noReflect = true
  mesh.count = 0
  mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage)
  scene.add(mesh)
  return mesh
}

function commitBatch(mesh: THREE.InstancedMesh) {
  mesh.visible = mesh.count > 0
  if (!mesh.visible) return
  mesh.instanceMatrix.needsUpdate = true
  if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true
}

function supportHeight(x: number, z: number) {
  return Math.max(effectiveWaterAt(x, z) ?? 0, walkingSurface(x, z))
}

function guidingWind(scene: THREE.Scene) {
  const segments = 320, duration = 3.2
  let nearEnd = 0
  const strip = new THREE.PlaneGeometry(2, 1, 1, segments)
  const loft = new THREE.BufferAttribute(new Float32Array((segments + 1) * 2), 1)
  strip.setAttribute('loft', loft)
  const path = Array.from({ length: segments + 1 }, () => new THREE.Vector3())
  const progress = { value: 0 }
  const ribbon = new THREE.Mesh(strip, new THREE.ShaderMaterial({
    uniforms: { progress }, transparent: true, depthWrite: false, side: THREE.DoubleSide, forceSinglePass: true,
    vertexShader: `
      uniform float progress;
      attribute float loft;
      varying vec2 local;
      void main() {
        local = vec2(1. - uv.y, 2.*uv.x-1.);
        vec3 p = position;
        p.y += mix(.06, .13, loft) * (2.*sin(local.x*24.-progress*15.) + sin(local.x*49.+progress*9.));
        gl_Position = projectionMatrix * modelViewMatrix * vec4(p,1.);
      }`,
    fragmentShader: `
      uniform float progress;
      varying vec2 local;
      void main() {
        float u=local.x, edge=local.y, phase=u*34.-progress*17.;
        float head=1.35*progress;
        float trail=smoothstep(head-.72,head-.22,u)*(1.-smoothstep(head-.08,head,u));
        float envelope=trail*(1.-smoothstep(.78,1.,progress))*smoothstep(0.,.04,u);
        float stroke=1.-smoothstep(.02,.22,abs(edge-.29*sin(phase)));
        float thread=1.-smoothstep(.0,.095,abs(edge+.53*cos(phase*.6)));
        float mist=(1.-smoothstep(.12,1.,abs(edge)))*.19;
        gl_FragColor=vec4(mix(vec3(1.,.69,.18),vec3(1.,.99,.83),stroke),
          (.59*stroke+.31*thread+mist)*envelope);
      }`,
  }))
  ribbon.name = 'GuidingWindRibbon'
  ribbon.userData.noReflect = true
  ribbon.visible = ribbon.frustumCulled = false
  scene.add(ribbon)
  const petals = effectBatch(scene, 'GuidingWindPetals', foldedLeaf('seed'), 0xffda6d, .92, 36)
  const leaf = new THREE.Object3D()
  let start = -Infinity
  function triggerGuidingWind(from: Position, target: GuidingWindTarget, seconds = time.value) {
    start = seconds
    const dx = target.x - from.x, dz = target.z - from.z, length = Math.max(.01, Math.hypot(dx, dz))
    nearEnd = Math.min(1, 30 / length)
    const nx = -dz / length, nz = dx / length, points = strip.getAttribute('position')
    for (let i = 0; i <= segments; i++) {
      const u = i / segments, arch = Math.sin(Math.PI * u)
      const bend = arch * Math.min(6.8, length * .17) * Math.sin(u * 8.2)
      const x = from.x + dx * u + nx * bend, z = from.z + dz * u + nz * bend
      const floor = supportHeight(x, z)
      const rise = smooth(30, Math.max(65, length), u * length)
      const y = floor + 1.65 + rise * (Math.max(0, target.y - floor) + 2.4 * arch)
      path[i].set(x, y, z)
      const width = .25 + .69 * arch
      for (let side = 0; side < 2; side++) {
        const w = width * (side ? 1 : -1)
        const sx = Math.fround(x + nx * w), sz = Math.fround(z + nz * w)
        // Reserve ±18 cm for the wave and <3 cm for cross-slope tilt over the first 22 m.
        const lift = smooth(22, 30, Math.hypot(sx - from.x, sz - from.z))
        const tilt = w * (.03 + .09 * lift + rise * (.4 + .26 * Math.sin(u * 21)))
        const support = supportHeight(sx, sz)
        const high = Math.max(support + 1.65, y + (support - floor) * (1 - rise))
        const index = i * 2 + side
        loft.setX(index, lift)
        points.setXYZ(index, sx, THREE.MathUtils.lerp(support + 1.035, high, lift) + tilt, sz)
      }
    }
    points.needsUpdate = loft.needsUpdate = true
  }
  function update(seconds: number) {
    const t = progress.value = (seconds - start) / duration
    ribbon.visible = t >= 0 && t < 1
    petals.count = 0
    if (ribbon.visible) for (let i = 0; i < 36; i++) {
      const u = 1.35 * t - .012 * i
      if (u < 0 || u >= 1) continue
      const k = Math.floor(segments * u), a = t * 18 + i * 2.4
      leaf.position.lerpVectors(path[k], path[k + 1], u * segments - k)
      leaf.position.x += Math.cos(a) * .72
      leaf.position.z += Math.sin(a) * .72
      if (u <= nearEnd) leaf.position.y = supportHeight(leaf.position.x, leaf.position.z) + 1.68
      leaf.position.y += Math.sin(a * 1.38) * .36
      leaf.rotation.set(a, i + t * 12, a * .59)
      leaf.scale.setScalar((.065 + .017 * (i % 4)) * (1 - smooth(.83, 1, t)))
      leaf.updateMatrix()
      petals.setMatrixAt(petals.count++, leaf.matrix)
    }
    commitBatch(petals)
    return ribbon.visible
  }
  return { triggerGuidingWind, update }
}

// A pleated, notched canopy with pale radial veins. The bud folds upward by
// reducing its horizontal span while retaining the dewdrops on the rim.
function mountainLotus(scene: THREE.Scene) {
  const p: number[] = [0, 0, 0], triangles: number[] = [], colors = [.61, .87, .17]
  const steps = 48
  for (let i = 0; i <= steps; i++) {
    const angle = .105 + i / steps * (turn - .21)
    const rib = i % 4 === 0
    for (let layer = 1; layer <= 2; layer++) {
      const r = layer * .6 * (1 - .048 * Math.cos(angle * 12))
      p.push(Math.cos(angle) * r, layer * .14 + .045 * Math.cos(12 * angle) + .065 * Math.cos(3 * angle), Math.sin(angle) * r)
      colors.push(rib ? .26 : .027, rib ? .72 : .43 - layer * .055, rib ? .18 : .125)
    }
    if (i) {
      const a = i * 2 - 1
      triangles.push(0, a + 2, a, a, a + 2, a + 3, a, a + 3, a + 1)
    }
  }
  const blade = new THREE.BufferGeometry()
  blade.setAttribute('position', new THREE.Float32BufferAttribute(p, 3))
  blade.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3))
  blade.setIndex(triangles)
  blade.computeVertexNormals()
  const material = gouache(0xffffff, 'painted')
  const sites = LOTUS_BOUNCE_SITES.map(site => {
    const y = Math.max(0, walkingSurface(site.x, site.z))
    const root = group(scene, site.x, y, site.z)
    root.name = site.id
    root.userData.noReflect = true
    const stalk = group(root)
    pole(stalk, 0x6f9939, 0, .08, 0, .087, .85, .78)
    for (let i = 0; i < 5; i++) {
      const a = i * turn / 5
      const leaf = oval(stalk, i % 2 ? 0x207457 : 0x399b54, .39 * Math.cos(a), .17, .39 * Math.sin(a), .46, .085, .26)
      leaf.rotation.set(0, -a, .33, 'YXZ')
    }
    batch(stalk, true)
    const crown = group(root, 0, .47, 0)
    const canopy = new THREE.Mesh(blade, material)
    canopy.name = 'FukiCanopy'
    canopy.layers.enable(1)
    crown.add(canopy)
    const dew = group(crown)
    for (let i = 0; i < 5; i++) {
      const k = (i * 9 + 1) * 6
      oval(dew, 0xc4f6ce, p[k], p[k + 1] + .025, p[k + 2], .045, .038, .045)
    }
    batch(dew)
    crown.scale.set(.17, 2.8, .17)
    return { site, crown, open: false, changed: -Infinity, bounce: -Infinity }
  })
  function bounce(at: Point, seconds: number) {
    for (const pad of sites) if (distance(at, pad.site) < 2) pad.bounce = seconds
  }
  function update(player: PlayerPhysics & { lotusAwake?: ReadonlySet<string> }, seconds: number, journey: Journey) {
    for (const pad of sites) {
      const { site, crown } = pad
      const awake = player.awake.has(site.id) || !!player.lotusAwake?.has(site.id) || !!journey.lotusAwake?.has(site.id)
      if (awake !== pad.open) {
        pad.open = awake
        pad.changed = seconds
      }
      const age = seconds - pad.bounce
      const squash = age >= 0 && age < .86 ? Math.sin(age * 19) * Math.exp(-5 * age) : 0
      const spread = awake ? smooth(0, .59, seconds - pad.changed) : 0
      const radius = (.17 + .83 * spread) * (1 + .19 * squash)
      crown.scale.set(radius, 2.8 - 1.8 * spread - .65 * squash, radius)
      crown.position.y = .47 - .25 * squash
      crown.rotation.z = .048 * Math.sin(1.65 * seconds + site.x)
    }
  }
  return { update, bounce }
}

// Fixed storage for three helical strokes per orbit. Index only contiguous
// valid pairs: a missing section must never draw a chord across a safe lane.
function cloudThermals(scene: THREE.Scene, bead: THREE.BufferGeometry) {
  const perColumn = 72, steps = 48, strands = CLOUD_THERMAL_ORBITS.length * 3
  const motes = effectBatch(scene, 'CloudThermalMotes', bead, 0xffedaa, .84, CLOUD_THERMAL_ORBITS.length * perColumn)
  const stroke = new THREE.Object3D()
  const shape = new THREE.BufferGeometry()
  const positions = new THREE.BufferAttribute(new Float32Array(strands * (steps + 1) * 6), 3).setUsage(THREE.DynamicDrawUsage)
  const wisps = new THREE.BufferAttribute(new Float32Array(positions.array.length), 3).setUsage(THREE.DynamicDrawUsage)
  const triangles = new THREE.BufferAttribute(new Uint16Array(strands * steps * 6), 1).setUsage(THREE.DynamicDrawUsage)
  shape.setIndex(triangles)
  shape.setAttribute('position', positions)
  shape.setAttribute('wisp', wisps)
  const ribbons = new THREE.Mesh(shape, new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, side: THREE.DoubleSide, forceSinglePass: true,
    uniforms: { time, starAlpha: daylight.uniforms.starAlpha },
    vertexShader: `
      attribute vec3 wisp;
      varying vec3 brush;
      void main(){
        brush = wisp;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.);
      }`,
    fragmentShader: `
      varying vec3 brush;
      uniform float time, starAlpha;
      void main(){
        float u = brush.x, edge = brush.y;
        float plume = .5 + .5*sin(u*25. - time*1.64 + .76*sin(u*47. - time));
        float core = 1. - smoothstep(.04,.55,abs(edge - .2*sin(19.*u - time)));
        float taper = pow(max(0.,sin(3.141593*u)),1.6);
        float soft = 1. - smoothstep(.15,1.,abs(edge));
        float alpha = (.33*soft + .39*core) * (.32 + .68*plume) * taper * brush.z;
        gl_FragColor = vec4(mix(vec3(.62,.94,1.),vec3(1.,.92,.63),core), alpha*(1. - .75*starAlpha));
      }`,
  }))
  ribbons.name = 'CloudThermalRibbons'
  ribbons.userData.noReflect = true
  ribbons.frustumCulled = ribbons.visible = false
  scene.add(ribbons)
  return (player: Point, seconds: number) => {
    motes.count = 0
    let vertex = 0, index = 0
    const centers = daylight.updateThermalCenters(seconds)
    for (let column = 0; column < centers.length; column++) {
      const orbit = CLOUD_THERMAL_ORBITS[column], { x: cx, y: cz } = centers[column]
      const visibility = 1 - smooth(190, 255, Math.hypot(cx - player.x, cz - player.z))
      if (!visibility) continue
      for (let i = 0; i < perColumn; i++) {
        const phase = (seconds * .056 + i * .618034) % 1
        const a = phase * turn + i * 2.4, r = orbit.radius * (.15 + .7 * ((i * .73) % 1))
        // These disjoint orbits generate only inside 85% radius and below the
        // ceiling, where sampleCloudThermal always has lift. Check the lane and
        // support at the actual Float32 coordinates without resampling all five orbits.
        const x = Math.fround(cx + Math.sin(a) * r), z = Math.fround(cz + Math.cos(a) * r)
        if (inThermalExclusionLane(x, z)) continue
        const supportY = supportHeight(x, z)
        const base = Math.max(1.2, supportY + .61)
        if (base >= orbit.ceiling) continue
        const y = base + phase * (orbit.ceiling - base)
        const scale = (.16 + .08 * (i % 3)) * visibility * smooth(0, .055, phase) * (1 - smooth(.89, 1, phase))
        // The whole seed, including its bright rim, stays outside the protected lane.
        if (inThermalExclusionLane(x - Math.sign(x) * scale, z + scale)) continue
        stroke.position.set(x, y, z)
        stroke.scale.set(scale, scale * 1.42, scale)
        stroke.updateMatrix()
        motes.setMatrixAt(motes.count++, stroke.matrix)
      }
      const base = Math.max(1.2, supportHeight(cx, cz) + .61)
      if (base >= orbit.ceiling) continue
      for (let strand = 0; strand < 3; strand++) {
        let join = false
        for (let k = 0; k <= steps; k++) {
          const u = k / steps, y = base + u * (orbit.ceiling - base)
          const a = turn * (2.16*u + strand/3) - seconds*.83 + orbit.phase
          const radius = orbit.radius * (.34 + .24*u + .05*Math.sin(13*u - seconds))
          const dx = Math.cos(a), dz = Math.sin(a)
          const x = cx + radius * dx, z = cz + radius * dz
          const half = 1.03 + .52 * u
          const x0 = Math.fround(x - half*dx), x1 = Math.fround(x + half*dx)
          const z0 = Math.fround(z - half*dz), z1 = Math.fround(z + half*dz)
          // Break the strip at a bank or roof, including either edge of the brush.
          if (inThermalExclusionLane(x0, z0) || inThermalExclusionLane(x1, z1) ||
              y < supportHeight(x, z) + .61 || y < supportHeight(x0, z0) + .61 ||
              y < supportHeight(x1, z1) + .61) { join = false; continue }
          positions.setXYZ(vertex, x0, y, z0)
          positions.setXYZ(vertex + 1, x1, y, z1)
          wisps.setXYZ(vertex, u, -1, visibility)
          wisps.setXYZ(vertex + 1, u, 1, visibility)
          if (join) {
            triangles.setXYZ(index, vertex - 2, vertex - 1, vertex)
            triangles.setXYZ(index + 3, vertex, vertex - 1, vertex + 1)
            index += 6
          }
          join = true
          vertex += 2
        }
      }
    }
    commitBatch(motes)
    shape.setDrawRange(0, index)
    ribbons.visible = index > 0
    if (index) positions.needsUpdate = wisps.needsUpdate = triangles.needsUpdate = true
  }
}

export function livingWorldEffects(scene: THREE.Scene) {
  const wind = guidingWind(scene), lotus = mountainLotus(scene)
  const bead = new THREE.IcosahedronGeometry(1)
  const ring = new THREE.RingGeometry(.947, 1, 32).rotateX(-Math.PI / 2)
  const thermals = cloudThermals(scene, bead)
  const echoes = effectBatch(scene, 'SoundPostcardRipples', ring, 0xfff3b1, .37, SOUND_POSTCARDS.length * 2)
  const dust = effectBatch(scene, 'MotionPuffs', bead, 0xffffff, .68, 128)
  const rings = effectBatch(scene, 'MotionRippleRings', ring.clone(), 0xffffff, .55, 24)
  const strength = new THREE.InstancedBufferAttribute(new Float32Array(24), 1).setUsage(THREE.DynamicDrawUsage)
  rings.geometry.setAttribute('strength', strength)
  // Share the impact queue and draw call. Fade each wave independently, even
  // when a water landing and two notes overlap.
  rings.material.onBeforeCompile = shader => {
    shader.vertexShader = 'attribute float strength; varying float waveAlpha;\n' +
      shader.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\n waveAlpha = strength;')
    shader.fragmentShader = 'varying float waveAlpha;\n' +
      shader.fragmentShader.replace('#include <opaque_fragment>', 'diffuseColor.a *= waveAlpha;\n #include <opaque_fragment>')
  }
  const sites = SOUND_POSTCARDS.map(site => ({
    ...site, y: Math.max(0, walkingSurface(site.x, site.z)), recorded: undefined as boolean | undefined,
  }))
  const stroke = new THREE.Object3D(), pigment = new THREE.Color()
  // Fixed-size event queue. One slot owns at most ten grains and two rings.
  const pool = Array.from({ length: 12 }, () => ({
    x: 0, y: 0, z: 0, slopeX: 0, slopeZ: 0, size: 0, at: -Infinity, note: undefined as number | undefined,
    water: false, spores: false, sand: false, burst: false,
  }))
  let cursor = 0, now = 0, lastStep = -Infinity, lastSong = 0, footstepContacts = false
  function useFootstepContacts() {
    footstepContacts = true
  }
  function recentNote(center: Point, radius: number) {
    return pool.some(cue => cue.note !== undefined && now >= cue.at && now - cue.at < .1 && distance(cue, center) <= radius)
  }
  function triggerSoundRipple(center: Position, color = 0xffe69b) {
    const cue = pool[cursor++ % pool.length]
    cue.x = center.x
    cue.y = Math.max(center.y, effectiveWaterAt(center.x, center.z) ?? 0)
    cue.z = center.z
    cue.at = now
    cue.note = color
    cue.slopeX = cue.slopeZ = 0
    cue.water = cue.spores = cue.sand = false
    cue.burst = true
    cue.size = 1
  }
  function renderPool(seconds: number) {
    dust.count = rings.count = 0
    for (const cue of pool) {
      const note = cue.note !== undefined
      const age = (seconds - cue.at) / (note ? 1.8 : cue.spores ? 1.05 : cue.burst ? .79 : .58)
      if (age < 0 || age >= 1) continue
      const size = cue.size, spread = note ? .25 + 6.2 * age * (1.6 - .6 * age) : size * (.18 + age * (cue.burst ? 1.72 : 1.08))
      if (note || cue.water || cue.spores) {
        pigment.setHex(cue.note ?? (cue.spores ? 0xffe271 : 0xc1faff))
        for (let i = 0; i < 2; i++) {
          const radius = spread * (1 - i * .29)
          stroke.position.set(cue.x, cue.y + .042 + (note ? .18 + age*.42 : cue.spores ? .39 + age : 0), cue.z)
          const fade = cue.water && !cue.burst ? (1 - smooth(.35, 1, age)) * (1 - .28 * i) : 1
          strength.setX(rings.count, note ? (1 - smooth(.24, 1, age)) * (1 - .34 * i) : fade)
          stroke.scale.setScalar(radius)
          stroke.updateMatrix()
          stroke.matrix.elements[1] = radius * cue.slopeX
          stroke.matrix.elements[9] = radius * cue.slopeZ
          rings.setColorAt(rings.count, pigment)
          rings.setMatrixAt(rings.count++, stroke.matrix)
        }
      }
      const count = cue.burst ? 10 : 4
      for (let j = 0; j < count; j++) {
        const a = j * turn / count + cue.at, r = spread * (.6 + .35 * Math.sin(j * 7.8))
        const lift = note ? age * (.72 + .28 * (j % 4)) : cue.spores ? age * (1.4 + .22 * (j % 4)) : 4 * age * (1 - age) * size * (.23 + (j % 4) * .17)
        stroke.position.set(cue.x + Math.cos(a) * r, cue.y + .07 + lift, cue.z + Math.sin(a) * r)
        const width = (.045 + (j % 3) * .025) * (1 - age) * size
        stroke.scale.set(width, width * (cue.water ? 1.86 : .87), width)
        stroke.updateMatrix()
        pigment.setHex(cue.note ?? (cue.spores ? 0xffed89 : cue.water ? 0xe2ffff : cue.sand ? 0xffdc9f : 0xe2efc8))
        dust.setColorAt(dust.count, pigment)
        dust.setMatrixAt(dust.count++, stroke.matrix)
      }
    }
    commitBatch(dust)
    if (rings.count) strength.needsUpdate = true
    commitBatch(rings)
  }
  function emitMotionCue(event: MotionCueEvent) {
    const cue = pool[cursor++ % pool.length]
    cue.note = undefined
    cue.slopeX = cue.slopeZ = 0
    cue.x = event.x
    cue.y = event.y
    cue.z = event.z
    cue.at = now
    cue.size = .25 + .75 * THREE.MathUtils.clamp(event.intensity, 0, 1)
    cue.spores = event.kind === 'lotus_bounce'
    cue.water = event.surface === 'water' || event.kind === 'water_splash' || event.kind === 'sea_skim'
    cue.sand = event.surface === 'sand' || (!event.surface && event.y < 2.4)
    cue.burst = event.kind === 'land_heavy' || event.kind === 'water_splash' || cue.spores
    if (event.kind === 'land_soft' && (cue.water || cue.sand)) lastStep = now
    if (cue.spores) lotus.bounce(event, now)
    if (cue.water) {
      const { x, z } = event
      const still = waterSurfaceAt(x, z)
      const creek = bridgeDeck(x, z) === undefined ? creekWaterAt(x, z) : undefined
      const onCreek = creek !== undefined && (still === undefined || creek > still)
      cue.y = onCreek ? creek : (still ?? Math.max(0, event.y))
      if (onCreek && event.kind === 'land_soft') {
        // Tilt both rings with the local water sheet so the uphill arc stays visible.
        const course = x < 0 ? (x < -113 ? westEstuary : bambooCreek) : mapleCreek
        cue.slopeX = channel(x + .5, z, course).level - channel(x - .5, z, course).level
        cue.slopeZ = channel(x, z + .5, course).level - channel(x, z - .5, course).level
      }
    }
    renderPool(now)
  }
  function update(player: PlayerPhysics, seconds: number, journey: Journey = {}) {
    now = seconds
    // The first sample may be a loaded save. Only a new local recording
    // should ring, and an explicit ceremony cue takes precedence over this fallback.
    for (const site of sites) {
      const recorded = journey.recordedVoices?.has(site.id)
      if (recorded && site.recorded === false && distance(player, site) <= site.radius &&
          !recentNote(player, site.radius)) triggerSoundRipple(player)
      site.recorded = recorded
    }
    if (player.song > lastSong && !recentNote(player.songAt, 1)) triggerSoundRipple(player.songAt, 0xb8fff0)
    lastSong = player.song
    const guidingWindActive = wind.update(seconds)
    lotus.update(player, seconds, journey)
    const stride = Math.hypot(player.vx, player.vz)
    if (!footstepContacts && player.mode === 'walk' && stride > .95 && seconds - lastStep > Math.max(.19, 1.33 / stride)) {
      const { x, y, z } = player
      const still = waterSurfaceAt(x, z)
      const creek = bridgeDeck(x, z) === undefined ? creekWaterAt(x, z) : undefined
      const onCreek = creek !== undefined && (still === undefined || creek > still)
      const water = onCreek ? creek : still
      const wet = onCreek ? creek > y && creek - y < .54 : still !== undefined && still > y - .14 && still - y < .54
      if (wet || (y > 0 && y < 2.4 && Math.abs(terrainHeight(x, z) - y) < .1)) {
        lastStep = seconds
        emitMotionCue({ kind: 'land_soft', surface: wet ? 'water' : 'sand', intensity: Math.min(.46, stride / 16),
          x, y: wet ? water! : y, z })
      }
    }
    renderPool(seconds)
    thermals(player, seconds)
    echoes.count = 0
    for (const site of sites) {
      if (site.recorded || distance(site, player) > site.radius + 38) continue
      for (let i = 0; i < 2; i++) {
        const phase = (seconds * .53 + i * .5) % 1
        stroke.position.set(site.x, site.y + 1.21 + .58 * phase, site.z)
        stroke.scale.setScalar(.16 + .84 * phase)
        stroke.updateMatrix()
        pigment.setScalar(.21 + .79 * Math.sin(phase * Math.PI))
        echoes.setColorAt(echoes.count, pigment)
        echoes.setMatrixAt(echoes.count++, stroke.matrix)
      }
    }
    commitBatch(echoes)
    return guidingWindActive
  }
  return { triggerGuidingWind: wind.triggerGuidingWind, triggerSoundRipple, emitMotionCue, useFootstepContacts, update }
}

// Keep the painted attributes and cutout materials on distant architecture.
// Only static meshes are eligible, never wheels, joints or morph targets.
function architecturalDetail(scene:THREE.Scene){
  const rules:Record<string,[number,number]>={
    Torii:[115,.095],Torii_Pigment:[115,.095],Cypress_Pigment:[115,.095],
    TimberPierModule:[145,.065],WisteriaPergola_Pigment:[185,.13],
    CC0_ForestFern:[46,.09],StoneLantern_Pigment:[88,.065],
    EdoChime_Pigment:[54,.03],Tanzaku_Pigment:[54,.03],
    HarborDryRack_Pigment:[68,.05],SkyRuinIsland_Pigment:[480,.24],
    GinzanBathhouse_Pigment:[225,.15],PostSkiff_Pigment:[185,.10],
    Signboard_Pigment:[72,.045],GasshoWatermill_Pigment:[168,.12],
  }
  const cache=new Map<THREE.BufferGeometry,THREE.BufferGeometry>()
  const pieces:{mesh:THREE.Mesh;full:THREE.BufferGeometry;far:THREE.BufferGeometry;
    center:THREE.Vector3;limit:number;gate:boolean}[]=[]
  scene.traverse(mesh=>{
    if(!(mesh instanceof THREE.Mesh) || !rules[mesh.name] || !mesh.geometry.index) return
    const [limit,step]=rules[mesh.name],full=mesh.geometry
    const gate=mesh.name==='Torii' || mesh.name==='Torii_Pigment' || mesh.name==='Cypress_Pigment'
    if(!cache.has(full)) cache.set(full,distantFlora(full,step,true))
    const center=new THREE.Vector3().setFromMatrixPosition(mesh.matrixWorld)
    if(mesh instanceof THREE.InstancedMesh){
      if(!mesh.boundingSphere) mesh.computeBoundingSphere()
      center.copy(mesh.boundingSphere!.center).applyMatrix4(mesh.matrixWorld)
    }
    pieces.push({mesh,center,limit,gate,full,far:cache.get(full)!})
    if(gate || mesh.name==='TimberPierModule' || mesh.name==='StoneLantern_Pigment') mesh.userData.reflectGeometry=cache.get(full)
  })
  return (eye:THREE.Vector3)=>{
    for(const {mesh,center,limit,gate,full,far} of pieces){
      const d2=center.distanceToSquared(eye)
      mesh.geometry=d2<=limit*limit?full:far
      if(gate){
        if(d2<=34**2) mesh.layers.enable(1)
        else mesh.layers.disable(1)
      }
    }
  }
}

// In the render loop the root is fixed at identity. Offscreen subtrees are
// posed when they re-enter the view, before the first shadow draw. Explicit
// full updates (including scene queries) still visit every child.
class WorldScene extends THREE.Scene {
  override updateMatrixWorld(force = false) {
    if (force || this.matrixAutoUpdate || this.matrixWorldNeedsUpdate) {
      super.updateMatrixWorld(force)
      return
    }
    for (const node of this.children) if (node.visible) node.updateMatrixWorld()
  }
}

export function buildWorld(options: WorldOptions = {}) {
  const scene = new WorldScene()
  // Direct light only affects transparent glTF glass. Opaque models use gouache.
  const glint = new THREE.DirectionalLight(0xffecd2, 2.3)
  glint.position.set(5, 8, 3)
  scene.add(glint, new THREE.HemisphereLight(0xbceaff, 0xffd98a, 1.35))
  const ocean = atmosphere(scene)
  // The sky sits exactly on the far plane and never writes depth. Shade it
  // last so covered pixels can fail depth before evaluating the sky gradient.
  const sky=scene.children.find(node=>node.renderOrder===-5)
  if(sky) sky.renderOrder=10
  const updateLand=buildLand(scene)
  const structures = group(scene), scenery = group(scene)
  const { chimeWind } = buildProps(structures, scene, scenery)
  batch(structures, true, true)
  portDetails(scenery)
  vegetation(scene)
  batch(scenery, false, true)
  const horizon=group(scene)
  skyline(horizon)
  batch(horizon)
  summerThunderhead(scene)
  const summitClouds=joint(scene,'SummitCloudSea')
  const pennant = windPennant(scene)
  const skiff = buildSkiff(scene)
  const skiffState = { paddlePhase: 0, grips: { L: new THREE.Vector3(), R: new THREE.Vector3() } }
  const row = animateSkiff(skiff, skiffState, options.onOarDip)
  skiff.position.set(docks[0].berth.x, 0, docks[0].berth.z)
  skiff.rotation.y = -Math.PI
  row(0, 0, false, false)
  const upgrade = placeGLBSceneUpgrade(scene, model, { finds })
  const storySceneryUpdate = storyScenery(scene, upgrade.props.sketches)
  storySceneryUpdate(0, options)
  const expansion = placeExpansion(scene)
  const living = livingWorldEffects(scene)
  const echoes=mirrorEchoes(scene)
  const lights = nightLights(scene, camp, skiff)
  softenBeacon(scene)
  const wind = windEffects(scene, upgrade.props)
  const drifting = particles(scene)
  const nearby: {node:THREE.Object3D; center:THREE.Vector3; enter2:number; exit2:number}[]=[]
  const localRange:Record<string,number>={
    MossRock:155, LayeredCliffRock:320, GinzanBathhouse:780, CC0_GinzanGasLamp:220,
    CC0_HollowSecretTrunk:360,CC0_AncientMotherBough:460,SnowMonkey:125,Secret:165,
    GasshoWatermill:520,WindDewNook:85,WisteriaPergola:520,CliffStrata:155,
    WaysideSpout:115,HikerCamp:165,MooringDriftwood:115,WindLetter:175,SandSketchMat:125,
    LotusMargin:115,ReedMatShade:225,WoodenFlipScoreboard:135,GlassChimeGallery:290,
    SummerEmaRack:155,SweetPotatoCamp:155,KeeperWatchHut:380,CoastalFootbath:290,
    HarborDryRack:135,ScenicBench:135,DockBell:155,SketchEasel:125,ChimeStand:165,
    PinwheelFlower:125,FishingSkiff:340,Signboard:125,ShimaEnaga:75,StoneLantern:175,
    CalicoCat:135,Jizo:160,OnsenCapybara:155,BronzeTelescope:135,
    KeeperStairway:680,TideOrgan:380,WindmillTower:960,CliffFootCairn:75,CliffTopCairn:75,
    DeepSeaFishingPlatform:620,PostalDoorstep:120,FlightHill:380,ShellBeach:240,
    EdoChime:115,KaresansuiGarden:185,MillAqueduct:340,Waterwheel:360,ShishiOdoshi:115,
    PostOffice:760,TownInn:680,FisheryHouse:680,GlassWorkshop:680,OnsenRyokan:820,
    WatermillHouse:680,CaveArch:620,TaikoBridge:520,NodateParasol:240,CliffLookout:520,
    SeaArch:780,GreatSeaTorii:1450,Lighthouse:1950,
  }
  scene.updateMatrixWorld()
  // Only the instance attributes change in these static, world-space batches.
  // Do not propagate a forced transform update from the identity scene root.
  scene.matrixAutoUpdate=false
  for(const root of [structures,scenery,horizon]) root.traverse(node=>{node.matrixAutoUpdate=false})
  for(const cloud of horizon.children) cloud.renderOrder=6
  // Three updates the world matrices *before* onBeforeRender. The first depth
  // pass thus includes actors posed after world.update(). Reuse those transforms
  // through the wind depth pass, sea reflection and final colour pass.
  let mainCamera:THREE.Camera | undefined
  scene.onBeforeRender=(_renderer,_scene,view)=>{
    if(view instanceof ShadowCamera) scene.matrixWorldAutoUpdate=false
    else if(view===mainCamera) scene.matrixWorldAutoUpdate=true
  }
  const updateArchitecture=architecturalDetail(scene)
  const managedFlora=new Set<THREE.Object3D>(upgrade.flora)
  scene.traverse(node=>{
    // The foliage selector already owns the ground-cover and rock cutoffs.
    // A second distance test would override them when the camera holds still.
    if(managedFlora.has(node)) return
    if(node instanceof THREE.Mesh && node.name.includes('-land-')){
      node.renderOrder=1
      node.matrixAutoUpdate=false
      if(node.parent) node.parent.matrixAutoUpdate=false
    }
    if(node.name==='WisteriaPergola' || node.name==='CC0_GinzanGasLamp' || node.name==='SnowMonkey' ||
       node.name==='SkyRuinIsland' || node.name==='SanctuaryTemple' || node.name==='WindDewNook') node.userData.noReflect=true
    const range=node.userData.cutoff ?? localRange[node.name.split('-')[0]] ??
      (node instanceof THREE.InstancedMesh && !node.name && (node.parent===structures || node.parent===scenery) ? 205 : 0)
    if(!range || node.name==='Cairn' || node.userData.moving) return
    const center=new THREE.Vector3().setFromMatrixPosition(node.matrixWorld)
    if(node instanceof THREE.InstancedMesh) {
      // Before the first draw Three has not computed per-tile bounds yet.
      // The transform of a partitioned batch itself is always at the origin.
      if(!node.boundingSphere) node.computeBoundingSphere()
      center.copy(node.boundingSphere!.center).applyMatrix4(node.matrixWorld)
    }
    if(node.name==='KeeperStairway') center.set(islands.reef.x,38,islands.reef.z)
    if(node.name==='TideOrgan') center.set(islands.east.x,65,islands.east.z)
    nearby.push({node,center,enter2:range*range,exit2:(range*1.12)**2})
  })
  sunbeams.forEach(site => lightShaft(scene, site))
  // Only the main world uses a multisampled colour target. Leave unbound
  // library materials and the depth pass on their ordinary coverage path.
  const smallDecor = new Set(['GrassTuftSoft', 'MeadowGrass', 'CloverPatch', 'DuneGrass',
    'FallenLeaves', 'SusukiPlume', 'WatersideReeds', 'LushShrub', 'TeaHedge', 'HydrangeaBush',
    'MossRock', 'LayeredCliffRock', 'CC0_ForestFern', 'CC0_AlpineBoulder', 'CourtPetals',
    'StoneLantern', 'PaperLanterns', 'LanternFrames', 'CC0_GinzanGasLamp'])
  scene.traverse(node => {
    if (node instanceof THREE.Mesh) {
      if (Array.isArray(node.material)) node.material.forEach(configureOccluder)
      else configureOccluder(node.material)
    }
    // The custom depth renderer selects layers independently of castShadow.
    if (!(node instanceof THREE.InstancedMesh) || !smallDecor.has(node.name)) return
    node.castShadow = false
    node.layers.disable(1)
    node.layers.disable(2)
    // Keep lanterns along the canals in the water's reflection.
    if (!node.name.includes('Lantern') && node.name !== 'CC0_GinzanGasLamp') node.userData.noReflect = true
  })
  function update(player: PlayerPhysics, seconds: number, camera: THREE.Camera, focus: Point, journey: Journey = {},
    hull: Point & { yaw: number } = player.boat) {
    mainCamera=camera
    scene.matrixWorldAutoUpdate=true
    setAnglingView(scene, camera)
    updateLand(camera.position)
    // Keep the cloud deck above the last approach from hiding the launch
    // ring or casting a band of dark ellipses across lowland sunsets.
    summitClouds.userData.setHeight(camera.position.y)
    updateArchitecture(camera.position)
    for(const {node,center,enter2,exit2} of nearby)
      node.visible=center.distanceToSquared(camera.position)<(node.visible?exit2:enter2)
    const story={...options,...(journey.quests ?? journey.worldStory ?? journey),...journey.worldStory}
    const companion=!!(story.koiCompanion || journey.quests?.koiCompanion)
    expansion.spirits(seconds,player,journey.rewards,player.awake,companion,!!story.summitChimeHung && !story.homecoming)
    storySceneryUpdate(seconds,story,player,journey.postcards)
    echoes(player,seconds,journey.mirrorEchoCount ?? 0)
    pennant(seconds)
    time.value = seconds
    glint.position.copy(daylight.state.sunDirection)
    const air = seaBreeze(seconds)
    breeze.value.set(air.x, air.z)
    chimeWind(seconds)
    mist.value = smooth(FOG_LINE - 4, FOG_LINE + 5, player.y) * (1 - smooth(CLOUD_LINE - 6, CLOUD_LINE + 6, player.y))
    upgrade.update(seconds, player.songAt, player.song, {
      awake: player.awake, player, focus, eye: camera.position, camera, rewards: journey.rewards,
    })
    const guidingWindActive = living.update(player, seconds, journey)
    expansion.update(seconds, focus, player, guidingWindActive, journey.bestRally)
    const boat = player.boat
    const swell = player.riding ? 1 : smooth(3, 6, distance(player, boat))
    skiff.position.set(hull.x, player.riding ? 0 : swell * .048 * Math.sin(seconds * 2), hull.z)
    skiff.rotation.set(0, -hull.yaw, swell * Math.sin(seconds * 1.6) * .029, 'YXZ')
    row(seconds, boat.speed, boat.sailing, boat.rowing)
    lights(seconds,player,!!(story.ginzanWarmth || story.cocoaShared || story.towelSecret))
    wind.update(player, seconds)
    ocean({x:hull.x,z:hull.z,yaw:hull.yaw,speed:boat.speed}, camera)
    // Canal and mill water have their own ink shaders. Fade the *ocean*
    // reflection sooner inland, while retaining it for elevated coastal views.
    if(scene.userData.coastReflection>0 && camera.position.y<80){
      const {x,y,z}=camera.position
      let inland=0
      for(const id of islandIds) inland=Math.max(inland,shore(id,x,z))
      scene.userData.coastReflection*=1-smooth(48,80+Math.max(0,y),inland)
    }
    for (const update of drifting) update(seconds, player.songAt, player.song, player)
  }
  return { scene, skiff, skiffState, props: upgrade.props, factory: upgrade.factory, liveSightings: expansion.liveSightings, ringGallery: expansion.ringGallery, windRings: wind.ribbons,
    triggerGuidingWind: living.triggerGuidingWind, triggerSoundRipple: living.triggerSoundRipple, emitMotionCue: living.emitMotionCue, useFootstepContacts: living.useFootstepContacts, update }
}
