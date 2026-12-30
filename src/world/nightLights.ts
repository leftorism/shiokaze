import * as THREE from 'three'
import { houseModels } from '../render/models'
import { daylight } from './daylightMoods'
import { gouache, warmLanterns } from '../render/pixelRenderer'
import { breakwater, buildings, DECK, docks, islandStops, lanterns, prayerLamps } from './islandLayout'
import { terrainHeight, validateGrounding, type Position } from './islandTerrain'
import { farmhouses, snowHouses } from './archipelagoV2'
import { houseProportions } from './propBuilders'

type Channel = 'shojiGlow' | 'ryokanGlow' | 'glassGlow' | 'stoneLanternGlow' | 'lighthouseGlow' | 'lanternGlow'
const channels: Channel[] = ['shojiGlow', 'ryokanGlow', 'glassGlow', 'stoneLanternGlow', 'lighthouseGlow', 'lanternGlow']

export type Lantern = Position & { radius: number; channel: Channel }

// Insertion into a bounded, packed buffer. All cached gouache materials, including
// skinned meshes, keep the same vec4 array across dusk, night and dawn.
const distances = new Float64Array(12)
export function selectWarmLanterns(sites: readonly Lantern[], center: Position) {
  const packed = warmLanterns.value, state = daylight.state
  packed.fill(0)
  if (state.lanternGlow <= .05) return
  distances.fill(Infinity)
  for (let i = 0; i < sites.length; i++) {
    const lamp = sites[i], strength = state[lamp.channel]
    if (strength <= .05) continue
    const d = (center.x - lamp.x) ** 2 + (center.y - lamp.y) ** 2 + (center.z - lamp.z) ** 2
    let slot = distances.length - 1
    if (d >= distances[slot]) continue
    while (slot && d < distances[slot - 1]) {
      distances[slot] = distances[slot - 1]
      const dst = slot * 4
      for (let j = 0; j < 4; j++) packed[dst + j] = packed[dst + j - 4]
      slot--
    }
    distances[slot] = d
    const offset = slot * 4
    packed[offset] = lamp.x
    packed[offset + 1] = lamp.y
    packed[offset + 2] = lamp.z
    packed[offset + 3] = lamp.radius * Math.min(1, strength / state.lanternGlow)
  }
}

// All static panes, terrain-following light pools and camera-facing halos share one draw.
// Vertices stay on layer 0. The shadow camera sees only the original architecture.
export function nightLights(scene: THREE.Scene, camp: Position, skiff?: THREE.Object3D) {
  const sources: Lantern[] = []
  const bow = new THREE.Vector3()
  const boatLamp: Lantern = { x: 0, y: 0, z: 0, radius: 6.6, channel: 'lanternGlow' }
  function source(site: Position, radius: number, channel: Channel = 'lanternGlow') {
    sources.push({ ...site, radius, channel })
  }
  const vertices: number[] = [], coords: number[] = [], lamps: number[] = [], indices: number[] = []
  function patch(channel: Channel | 'keepsake', strength: number, radius: number, origin: Position,
    width = 0, height = 0, yaw = 0, ground = false) {
    const n = ground ? 12 : 1
    for (let j = 0; j <= n; j++) for (let i = 0; i <= n; i++) {
      const u = i / n - .5, v = j / n - .5
      const x = origin.x + width * u * Math.cos(yaw)
      const z = origin.z + (ground ? height * v : -width * u * Math.sin(yaw))
      const y = ground ? terrainHeight(x, z) + .058 : origin.y + height * v
      const p = vertices.length / 3
      vertices.push(x, y, z)
      coords.push(u * 2, v * 2)
      lamps.push(channel==='keepsake'?channels.length:channels.indexOf(channel), strength, radius, origin === boatLamp ? -1 : Number(ground))
      if (i && j) indices.push(p - n - 2, p - n - 1, p, p, p - 1, p - n - 2)
    }
  }
  for (const key of Object.keys(houseModels) as (keyof typeof houseModels)[]) {
    const site = buildings[key], post = key === 'post', mill = key === 'mill'
    const half = post ? 4.1 : 3.3, front = post ? 2.7 : 2.3
    const channel = key === 'ryokan' ? 'ryokanGlow' : key === 'glass' ? 'glassGlow' : 'shojiGlow'
    // Match the inset panels in kit_architecture.py. Leave the timber lattice in front.
    function pane(x: number, y: number, z: number, w: number, h: number, yaw = 0) {
      const center = { x: site.x + x, y: site.y + y, z: site.z + z }
      patch(channel, .86, 0, center, w, h, yaw)
      patch(channel, .21, w * 1.1, center)
    }
    pane(0, 2.066, -front - .127, 1.735, 1.293, Math.PI)
    for (const sign of [-1, 1]) {
      const x = sign * (half + 1.168) / 2
      pane(x, 2.008, -front - .126, half - 1.694, 1.526, Math.PI)
      if (!mill || sign < 0) pane(sign * (half + .138), 2.061, 0, front * 1.06, 1.397, sign * Math.PI / 2)
      if (mill) pane(sign * 2.31, 3.217, front + .19, 1.148, .876)
      else pane(x, 2.008, front + .126, half - 1.694, 1.526)
      if (post || key === 'inn' || key === 'ryokan') {
        const y = (post ? 3.537 : key === 'inn' ? 3.103 : 3.347) - .831
        const lantern = { x: site.x + sign * (half - .874), y: site.y + y, z: site.z + front + .918 }
        patch(channel, .64, 1.36, lantern)
        source(lantern, 7.2, channel)
      }
    }
  }
  // The gas mantle is above the brass stem. The illuminated shoji face
  // the river on both banks, one warm pool of reflected light per floor.
  for(const lamp of lanterns){
    const mantle={...lamp,y:lamp.y+3.1}
    source(mantle,8,'stoneLanternGlow')
    patch('stoneLanternGlow',.61,2.65,mantle)
    patch('stoneLanternGlow',.48,0,lamp,5.9,6.7,0,true)
  }
  for(const [index,house] of snowHouses.entries()) for(let floor=0;floor<3;floor++){
    const scale=houseProportions(index)
    const pane={x:house.x+Math.sin(house.yaw)*(4.54-floor*.33)*scale.z,y:house.y+(2.24+floor*3.85)*house.heightScale,z:house.z}
    for(let bay=-2;bay<=2;bay++){
      const width=(11.6-floor*.85)*scale.x/5
      const light=(index*11+floor*7+bay*3+20)%9
      patch('ryokanGlow',light<2?.055:.26+.058*light,0,{...pane,z:pane.z+bay*width},
        width-.09,1.48*house.heightScale,house.yaw)
    }
    if(!floor) source(pane,8,'ryokanGlow')
  }
  for(const [index,h] of farmhouses.entries()){
    for(const side of [-1,1]){
      const scale=houseProportions(index)
      const near=2.26*side*h.scale*scale.x,front=5.31*h.scale*scale.z
      const pane={x:h.x+Math.cos(h.yaw)*near+Math.sin(h.yaw)*front,y:h.y+2.22*h.scale,
        z:h.z+Math.cos(h.yaw)*front-Math.sin(h.yaw)*near}
      patch('shojiGlow',(index+side+1)%3===0?.19:.69,0,pane,2.63*scale.x,1.21,h.yaw)
    }
  }
  for (const site of [breakwater]) {
    if (!validateGrounding(site.x, site.z, site === breakwater ? .75 : .72, .22).ok) continue
    const scale = site === breakwater ? 1 : .9, y = site.y + 2.12 * scale - .02
    for (let i = 0; i < 4; i++) {
      const yaw = i * Math.PI / 2
      patch('stoneLanternGlow', 1.1, 0, { x: site.x + Math.sin(yaw) * .453 * scale, y,
        z: site.z + Math.cos(yaw) * .453 * scale }, .78 * scale, .72 * scale, yaw)
    }
    source({ ...site, y }, 6.9, 'stoneLanternGlow')
    patch('stoneLanternGlow', .55, 2.35, { ...site, y })
    patch('stoneLanternGlow', .52, 0, site, 5, 5, 0, true)
  }
  for (const fire of [camp, islandStops.potato]) {
    const heart = { ...fire, y: fire.y + .42 }
    source(heart, 6.4)
    patch('lanternGlow', .92, 1.86, heart)
    patch('lanternGlow', .54, 0, fire, 4.5, 4.5, 0, true)
  }
  for (const site of prayerLamps) {
    const lamp = { ...site, y: site.y + 2.12 * .65 - .02 }
    source(lamp, 5.6, 'stoneLanternGlow')
    patch('stoneLanternGlow', .64, 1.65, lamp)
  }
  // Brass caps and short stems join the shades to the bollards, even where
  // the hand-built mooring posts vary slightly in height.
  const paper: Position[] = []
  for (const dock of docks) {
    const length = Math.abs(dock.end - dock.start)
    for (let run = 0; run < length; run += 8) {
      paper.push({ x: dock.x - 1.91, y: DECK + 1.02, z: dock.start + dock.direction * run })
    }
    paper.push({ x: dock.x + 1.91, y: DECK + 1.02, z: dock.end })
  }
  const bollards = paper.length
  for (const site of [buildings.bath, islandStops.bath, buildings.shrine]) for (const sign of [-1, 1])
    paper.push({ x: site.x + sign * 2.6, y: site.y + 2.36, z: site.z + 1.9 })
  const casings = new THREE.InstancedMesh(new THREE.CylinderGeometry(.15, .15, .38, 10),
    new THREE.MeshBasicMaterial({ color: 0xffc460 }), paper.length)
  casings.name = 'PaperLanterns'
  const mounts = new THREE.InstancedMesh(new THREE.CylinderGeometry(1, 1, 1, 10), gouache(0x643c28), paper.length * 3)
  mounts.name = 'LanternFrames'
  const matrix = new THREE.Matrix4()
  paper.forEach((lamp, i) => {
    casings.setMatrixAt(i, matrix.makeTranslation(lamp.x, lamp.y, lamp.z))
    const foot = i < bollards ? DECK + .7 : terrainHeight(lamp.x, lamp.z) - .12
    const height = lamp.y - .17 - foot
    mounts.setMatrixAt(i * 3, matrix.makeScale(.054, height, .054).setPosition(lamp.x, foot + height * .5, lamp.z))
    mounts.setMatrixAt(i * 3 + 1, matrix.makeScale(.167, .056, .167).setPosition(lamp.x, lamp.y - .18, lamp.z))
    mounts.setMatrixAt(i * 3 + 2, matrix.makeScale(.18, .065, .18).setPosition(lamp.x, lamp.y + .186, lamp.z))
    source(lamp, 6.8)
    patch('lanternGlow', .72, 1.46, lamp)
  })
  scene.add(casings, mounts)
  if (skiff) {
    sources.push(boatLamp)
    patch('lanternGlow', .83, 1.56, boatLamp)
  }
  const tower = buildings.lighthouse, beacon = { ...tower, y: tower.y + 9.3 }
  patch('lighthouseGlow', 1.15, 4.8, beacon)
  const first=snowHouses[0],scale=houseProportions(0)
  const porch=new THREE.Matrix4().makeRotationY(first.yaw)
    .scale(new THREE.Vector3(scale.x,first.heightScale,scale.z)).setPosition(first.x,first.y,first.z)
  const glow=new THREE.Vector3(2.23,2.83,5.48).applyMatrix4(porch)
  const keepsake:Lantern={x:glow.x,y:glow.y,z:glow.z,radius:10,channel:'lanternGlow'}
  const withKeepsake=[...sources,keepsake]
  patch('keepsake',.96,2.39,glow)
  patch('keepsake',.53,2.8,new THREE.Vector3(2.8,2.29,4.28).applyMatrix4(porch))
  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(vertices, 3))
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(coords, 2))
  geometry.setAttribute('lamp', new THREE.Float32BufferAttribute(lamps, 4))
  geometry.setIndex(indices)
  const levels = new Float32Array(channels.length+1)
  const material = new THREE.ShaderMaterial({
    transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide,
    uniforms: { levels: { value: levels }, bowLamp: { value: bow } },
    vertexShader: `
      attribute vec4 lamp;
      uniform float levels[7];
      uniform vec3 bowLamp;
      varying vec2 local;
      varying vec3 light;
      varying float soft;
      void main(){
        local=uv;
        vec4 eye=modelViewMatrix*vec4(lamp.w < 0. ? bowLamp : position,1.);
        float radius=lamp.z;
        soft=max(step(.01,radius),lamp.w);
        eye.xy+=radius*uv;
        eye.z+=min(radius*.32,1.2);
        vec3 tint=lamp.x==2.?vec3(1.,.62,.19):vec3(1.,.36,.058);
        light=tint*lamp.y*levels[int(lamp.x)];
        gl_Position=projectionMatrix*eye;
      }`,
    fragmentShader: `
      varying vec2 local;
      varying vec3 light;
      varying float soft;
      void main(){
        float falloff=max(0.,1.-dot(local,local));
        gl_FragColor=vec4(light,mix(.75+.25*falloff,falloff*falloff*falloff,soft));
      }`,
  })
  material.forceSinglePass = true
  const lights = new THREE.Mesh(geometry, material)
  lights.name = 'IslandWindowLights'
  lights.frustumCulled = false
  const cone = new THREE.CylinderGeometry(.54, 5.6, 52, 28, 1, true)
  cone.translate(0, -26, 0).rotateX(-Math.PI / 2)
  const beam = new THREE.Mesh(cone, new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
    uniforms: { glow: daylight.uniforms.lighthouseGlow },
    vertexShader: `
      varying float intensity;
      void main(){
        vec4 eye=modelViewMatrix*vec4(position,1.);
        intensity=uv.y*uv.y*abs(dot(normalMatrix*normal,normalize(eye.xyz)));
        gl_Position=projectionMatrix*eye;
      }`,
    fragmentShader: `
      varying float intensity;
      uniform float glow;
      void main(){gl_FragColor=vec4(1.,.67,.21,.28*glow*intensity);}`,
  }))
  beam.material.forceSinglePass = true
  beam.name = 'LighthouseBeam'
  beam.position.copy(beacon)
  scene.add(lights, beam)
  return (seconds: number, player: Position = buildings.post, warmth=false) => {
    const state = daylight.state
    if (skiff && state.lanternGlow > 0) {
      // kit_skiff_v2.parcels places the paper globe under the bow hoop.
      skiff.localToWorld(bow.set(0, 2.098, -2.705))
      boatLamp.x = bow.x
      boatLamp.y = bow.y
      boatLamp.z = bow.z
    }
    const lit=warmth && (first.x-player.x)**2+(first.y-player.y)**2+(first.z-player.z)**2<128**2
    selectWarmLanterns(lit?withKeepsake:sources, player)
    casings.material.color.setRGB(.94 + .06 * state.lanternGlow, .32 + .31 * state.lanternGlow, .05 + .11 * state.lanternGlow)
    for (let i = 0; i < channels.length; i++) levels[i] = state[channels[i]]
    levels[5] *= .88 + .08 * Math.sin(seconds * 9) + .04 * Math.sin(seconds * 17)
    levels[6]=lit?state.lanternGlow*(.95+.05*Math.sin(seconds*3)):0
    lights.visible = state.shojiGlow > 0
    beam.visible = state.lighthouseGlow > 0
    beam.rotation.y = seconds * .36
  }
}
