import * as THREE from 'three'
import { houseModels } from '../render/models'
import { daylight } from './daylightMoods'
import { breakwater, buildings, lanterns } from './islandLayout'
import { terrainHeight, validateGrounding, type Position } from './islandTerrain'

type Channel = 'shojiGlow' | 'ryokanGlow' | 'glassGlow' | 'stoneLanternGlow' | 'lighthouseGlow' | 'lanternGlow'
const channels: Channel[] = ['shojiGlow', 'ryokanGlow', 'glassGlow', 'stoneLanternGlow', 'lighthouseGlow', 'lanternGlow']

// All static panes, terrain-following light pools and camera-facing halos share one draw.
// Vertices stay on layer 0. The shadow camera sees only the original architecture.
export function nightLights(scene: THREE.Scene, camp: Position) {
  const vertices: number[] = [], coords: number[] = [], lamps: number[] = [], indices: number[] = []
  function patch(channel: Channel, strength: number, radius: number, origin: Position,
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
      lamps.push(channels.indexOf(channel), strength, radius, Number(ground))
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
        patch(channel, .64, 1.36, { x: site.x + sign * (half - .874), y: site.y + y, z: site.z + front + .918 })
      }
    }
  }
  for (const site of [breakwater, ...lanterns]) {
    if (!validateGrounding(site.x, site.z, site === breakwater ? .75 : .72, .22).ok) continue
    const scale = site === breakwater ? 1 : .9, y = site.y + 2.12 * scale - .02
    for (let i = 0; i < 4; i++) {
      const yaw = i * Math.PI / 2
      patch('stoneLanternGlow', 1.1, 0, { x: site.x + Math.sin(yaw) * .453 * scale, y,
        z: site.z + Math.cos(yaw) * .453 * scale }, .78 * scale, .72 * scale, yaw)
    }
    patch('stoneLanternGlow', .55, 2.35, { ...site, y })
    patch('stoneLanternGlow', .52, 0, site, 5, 5, 0, true)
  }
  patch('lanternGlow', .92, 1.86, { ...camp, y: camp.y + .42 })
  patch('lanternGlow', .54, 0, camp, 4.5, 4.5, 0, true)
  const tower = buildings.lighthouse, beacon = { ...tower, y: tower.y + 9.3 }
  patch('lighthouseGlow', 1.15, 4.8, beacon)
  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(vertices, 3))
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(coords, 2))
  geometry.setAttribute('lamp', new THREE.Float32BufferAttribute(lamps, 4))
  geometry.setIndex(indices)
  const levels = new Float32Array(channels.length)
  const material = new THREE.ShaderMaterial({
    transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide,
    uniforms: { levels: { value: levels } },
    vertexShader: `
      attribute vec4 lamp;
      uniform float levels[6];
      varying vec2 local;
      varying vec3 light;
      varying float soft;
      void main(){
        local=uv;
        vec4 eye=modelViewMatrix*vec4(position,1.);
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
  return (seconds: number) => {
    const state = daylight.state
    channels.forEach((key, index) => { levels[index] = state[key] })
    levels[5] *= .88 + .08 * Math.sin(seconds * 9) + .04 * Math.sin(seconds * 17)
    lights.visible = state.shojiGlow > 0
    beam.visible = state.lighthouseGlow > 0
    beam.rotation.y = seconds * .36
  }
}
