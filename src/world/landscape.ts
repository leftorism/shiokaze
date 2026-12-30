import * as THREE from 'three'
import { mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js'
import { gouache } from '../render/pixelRenderer'
import { buildings, docks, flightHill, islandIds, islands, mix, reefRadius, road, shore, smooth, terrainHeight, validateGrounding,
  skiAxis, skiStartZ, type Island, type Point } from './islandTerrain'
import { batch, beam, cluster, group, part, pole, seeded, sheet } from './model'
import { seaBreeze } from './breeze'
import { MEGA_BRIDGES, MIRROR_CAUSEWAY } from '../game/v30Contracts'
import type { Parent, XYZ } from './model'

// Interpolate the same four pigment samples on either side of a tile seam.
function washNoise(x: number, z: number) {
  const i = Math.floor(x), j = Math.floor(z), u = smooth(0, 1, x - i), v = smooth(0, 1, z - j)
  function tap(a: number, b: number) {
    const n = Math.imul(a, 73856093) ^ Math.imul(b, 19349663)
    return Math.imul(n ^ (n >>> 13), 0x45d9f3b) / 2147483648
  }
  return mix(mix(tap(i, j), tap(i + 1, j), u), mix(tap(i, j + 1), tap(i + 1, j + 1), u), v)
}


const paints = {
  spring: [0x78ae68,0xc8d982,0xf6b8bc], summer: [0x64a450,0xb3ce5d,0xf4d187],
  autumn: [0x9c472e,0xe59639,0xffc658], winter: [0x8498c1,0xf8fbff,0xd1def2],
}
const sand=new THREE.Color(0xf0cf8e), cliff=new THREE.Color(0x85786c), rut=new THREE.Color(0xd4a165)
const mossSlate=new THREE.Color(0x657e74)

// Keep the first boards flush with the bank even in the distant index.
const landings: Point[] = [
  ...docks.map(d => ({ x: d.x, z: d.start })),
  ...MEGA_BRIDGES.flatMap(b => [b.from, b.to]),
  { x: MIRROR_CAUSEWAY.x, z: MIRROR_CAUSEWAY.zStart },
  { x: MIRROR_CAUSEWAY.x, z: MIRROR_CAUSEWAY.zEnd },
]
function byLanding(x: number, z: number) {
  return landings.some(p => Math.abs(x-p.x) < 16 && Math.abs(z-p.z) < 16)
}

// Classify 8 m cells before triangulation. At a density transition the
// coarse cell fans out to the exact fine-edge vertices (no skirts or cracks).
function spacing(id:Island,x:number,z:number) {
  const d=shore(id,x,z)
  if(Math.abs(d)<60 && byLanding(x,z)) return 1
  if(d< -16) return 0
  if(id==='reef' && Math.abs(Math.hypot(x-islands.reef.x,z-islands.reef.z)-reefRadius)<8) return 2
  if(id==='spring' && x>=-764 && x<=-560 && Math.abs(z-432)<36) return 1
  if(id==='winter' && (Math.abs(x+40)<32 && Math.abs(z+615)<64 ||
    Math.abs(x+116)<32 && Math.abs(z+886)<32 || Math.abs(x-125)<14 && Math.abs(z+1020)<16 || Math.abs(x-skiAxis(z))<32 && Math.abs(z+1044)<32)) return 1
  if(id==='winter' && Math.abs(x+116)<88 && Math.abs(z+886)<86) return 4
  if(id==='autumn' && Math.abs(x-690)<46 && Math.abs(z-401)<32) return 1
  if(id==='autumn' && (Math.abs(x-940)<36 && Math.abs(z-430)<28 ||
    Math.abs(x-690)<40 && Math.abs(z-399)<24 || Math.abs(x-995)<18 && Math.abs(z-500)<32)) return 2
  if(id==='autumn' && Math.abs(x-940)<174 && Math.abs(z-430)<148) return 4
  if(id==='main' && (Math.abs(x-70)<12 && Math.abs(z-490)<12 || Math.abs(x-3)<12 && Math.abs(z-476)<14)) return 1
  if(id==='main' && (Math.abs(x+26)<56 && Math.abs(z-550)<28 || Math.abs(x-183)<32 && Math.abs(z-380)<24)) return 2
  if(id==='winter' && z>skiStartZ-12 && z< -1030 && Math.abs(x-skiAxis(z))<36) return 4
  if(Math.abs(d)<13) return 4
  const r=road(x,z)
  if(r.distance<7) return 2
  if(r.distance<18) return 4
  const c=terrainHeight(x,z)
  const curve=Math.abs(terrainHeight(x+4,z)+terrainHeight(x-4,z)+terrainHeight(x,z+4)+terrainHeight(x,z-4)-4*c)
  return curve>1.45 ? 4 : 8
}
type Surface = (x:number,z:number)=>number | undefined
const terrainSurfaces = new WeakMap<Parent,Surface[]>()
export function meshHeight(scene:Parent,x:number,z:number) {
  const surfaces=terrainSurfaces.get(scene)
  if(!surfaces) return terrainHeight(x,z)
  for(const surface of surfaces){
    const height=surface(x,z)
    if(height!==undefined) return height
  }
  return -Infinity
}
export function rootHeight(scene:Parent,x:number,z:number,maxDrop=1.65) {
  const base=terrainHeight(x,z)
  if(base<.45 || Math.abs(meshHeight(scene,x,z)-base)>.17) return
  let low=base,high=base
  for(const sign of [-1,1]){
    const east=terrainHeight(x+1.4*sign,z), south=terrainHeight(x,z+1.4*sign)
    const eastFace=meshHeight(scene,x+1.4*sign,z),southFace=meshHeight(scene,x,z+1.4*sign)
    low=Math.min(low,east,south,eastFace,southFace)
    high=Math.max(high,east,south,eastFace,southFace)
  }
  if(high-low>maxDrop || base-low>.94 || low<0) return
  // A flat root pad can sit on a knife edge between distant grid samples.
  // Reject the 8 m crest and bury smaller shoulders into the lower chord.
  let drop=0
  for(const r of [8,6,10]){
    const coarseAvg=.25*(terrainHeight(x+r,z)+terrainHeight(x-r,z)+terrainHeight(x,z+r)+terrainHeight(x,z-r))
    if(base-coarseAvg>1.05) return
    drop=Math.max(drop,base-coarseAvg)
  }
  return base-Math.max(.5+.18*(base-low),drop+.12)
}
export function buildLand(scene:Parent) {
  const surfaces:Surface[]=[]
  terrainSurfaces.set(scene,surfaces)
  // The mineral wash overlays most of the cliff vertex colour. Tint both
  // together, and omit the relief samples once their weight reaches zero.
  const source=gouache(0xffffff,'land'),landPaint=source.clone()
  landPaint.uniforms=source.uniforms
  landPaint.fragmentShader=source.fragmentShader
    .replace('vec3 rock = mix(vec3(.32, .29, .23), vec3(.49, .43, .32), facet);',
      `vec3 rock = mix(vec3(.244,.279,.236), vec3(.346,.363,.29), facet);
       float autumnRegion = 1. - smoothstep(460., 680., length(world.xz - vec2(1010., 430.)));
       vec3 autumnEarth = mix(vec3(.33, .21, .14), vec3(.49, .33, .19), facet);
       rock = mix(rock, autumnEarth, autumnRegion * smoothstep(.06, .52, geometricNormal.y) * .86);
       float portMoss=(1.-smoothstep(15.,29.,abs(world.x+622.)))*(1.-smoothstep(5.,11.,abs(world.z-432.)));
       rock=mix(rock,mix(vec3(.12,.225,.133),vec3(.246,.355,.147),dry),portMoss*.83);`)
  const chunks: { mesh:THREE.Mesh; nearCount:number; farCount:number; isFar:boolean }[]=[]
  let triangles=0
  for (const id of islandIds) {
    const island=islands[id], size=Math.ceil((island.radius+40)/8)*2
    const ox=Math.round(island.x/8)*8-4*size, oz=Math.round(island.z/8)*8-4*size
    const steps=new Uint8Array(size*size)
    const firstIndex=new Uint32Array(steps.length), indexCount=new Uint16Array(steps.length)
    const tileIndices=new Map<number,THREE.BufferAttribute>()
    for(let i=0;i<steps.length;i++) steps[i]=spacing(id,ox+(i%size)*8+4,oz+Math.floor(i/size)*8+4)
    const pos:number[]=[], lookup=new Map<number,number>()
    const tiles=new Map<number,{ fine:number[]; coarse:number[] }>()
    function vertex(x:number,z:number) {
      const key=(x-ox)*4096+z-oz
      let n=lookup.get(key)
      if(n===undefined){
        n=pos.length/3
        lookup.set(key,n)
        pos.push(x,terrainHeight(x,z),z)
      }
      return n
    }
    for(let i=0;i<steps.length;i++){
      const step=steps[i]
      if(!step) continue
      const col=i%size,row=Math.floor(i/size),x=ox+col*8,z=oz+row*8
      const key=(col>>5)*64+(row>>5)
      let tile=tiles.get(key)
      if(!tile) tiles.set(key,tile={fine:[],coarse:[]})
      const {fine,coarse}=tile
      const left=Math.min(step,steps[i-1]||8), bottom=Math.min(step,steps[i+size]||8)
      const right=Math.min(step,steps[i+1]||8),top=Math.min(step,steps[i-size]||8)
      const first = fine.length
      for(let a=x;a<x+8;a+=step) for(let b=z;b<z+8;b+=step){
        const l=a===x?left:step, r=a+step===x+8?right:step
        const t=b===z?top:step, s=b+step===z+8?bottom:step
        if(Math.min(l,r,t,s)===step){
          const A=vertex(a,b),B=vertex(a,b+step),C=vertex(a+step,b+step),D=vertex(a+step,b)
          fine.push(A,B,C,A,C,D)
        }else{
          const m=vertex(a+step/2,b+step/2)
          for(let j=0;j<step;j+=l) fine.push(m,vertex(a,b+j),vertex(a,b+j+l))
          for(let j=0;j<step;j+=s) fine.push(m,vertex(a+j,b+step),vertex(a+j+s,b+step))
          for(let j=0;j<step;j+=r) fine.push(m,vertex(a+step,b+j+r),vertex(a+step,b+j))
          for(let j=0;j<step;j+=t) fine.push(m,vertex(a+j+t,b),vertex(a+j,b))
        }
      }
      firstIndex[i]=first
      indexCount[i]=fine.length-first
      // Preserve all connecting strips in the distant mesh. Transition
      // fans in the adjacent 8 m cells must retain their shared edges too.
      if (step === 1 && byLanding(x+4,z+4)) {
        for(let j=first;j<fine.length;j++) coarse.push(fine[j])
        continue
      }
      // Keep all chunk boundary vertices for independent hysteretic swaps.
      const l=col%32===0 || (left===1 && byLanding(x-4,z+4)) ? left : 8
      const r=col%32===31 || (right===1 && byLanding(x+12,z+4)) ? right : 8
      const t=row%32===0 || (top===1 && byLanding(x+4,z-4)) ? top : 8
      const s=row%32===31 || (bottom===1 && byLanding(x+4,z+12)) ? bottom : 8
      if(Math.min(l,r,t,s)===8){
        coarse.push(vertex(x,z),vertex(x,z+8),vertex(x+8,z+8),vertex(x,z),vertex(x+8,z+8),vertex(x+8,z))
      } else {
        const m=vertex(x+4,z+4)
        for(let j=0;j<8;j+=l) coarse.push(m,vertex(x,z+j),vertex(x,z+j+l))
        for(let j=0;j<8;j+=s) coarse.push(m,vertex(x+j,z+8),vertex(x+j+s,z+8))
        for(let j=0;j<8;j+=r) coarse.push(m,vertex(x+8,z+j+r),vertex(x+8,z+j))
        for(let j=0;j<8;j+=t) coarse.push(m,vertex(x+j+t,z),vertex(x+j,z))
      }
    }
    const geo=new THREE.BufferGeometry()
    geo.setAttribute('position',new THREE.Float32BufferAttribute(pos,3))
    geo.setIndex(Array.from(tiles.values()).flatMap(t=>t.fine))
    geo.computeVertexNormals()
    // Smooth steep cliff vertex normals across adjacent triangles so coarse
    // heightmap facets never produce 6-star or 45-deg Gouraud cel creases.
    {
      const nAttr=geo.getAttribute('normal'), nArr=nAttr.array as Float32Array
      const idxArr=geo.index!.array, vTotal=pos.length/3
      const acc=new Float32Array(pos.length), deg=new Uint16Array(vTotal)
      for(let pass=0;pass<3;pass++){
        acc.fill(0); deg.fill(0)
        for(let t=0;t<idxArr.length;t+=3){
          const a=idxArr[t], b=idxArr[t+1], c=idxArr[t+2]
          const a3=a*3, b3=b*3, c3=c*3
          acc[a3]+=nArr[b3]+nArr[c3]; acc[a3+1]+=nArr[b3+1]+nArr[c3+1]; acc[a3+2]+=nArr[b3+2]+nArr[c3+2]; deg[a]+=2
          acc[b3]+=nArr[a3]+nArr[c3]; acc[b3+1]+=nArr[a3+1]+nArr[c3+1]; acc[b3+2]+=nArr[a3+2]+nArr[c3+2]; deg[b]+=2
          acc[c3]+=nArr[a3]+nArr[b3]; acc[c3+1]+=nArr[a3+1]+nArr[b3+1]; acc[c3+2]+=nArr[a3+2]+nArr[b3+2]; deg[c]+=2
        }
        for(let v=0;v<vTotal;v++){
          const cnt=deg[v]; if(!cnt) continue
          const v3=v*3, ny=nArr[v3+1]
          if(ny>=.82) continue
          const w=.76*(1-smooth(.46,.82,ny))
          const ax=acc[v3]/cnt, ay=acc[v3+1]/cnt, az=acc[v3+2]/cnt
          const mx=nArr[v3]*(1-w)+ax*w, my=ny*(1-w)+ay*w, mz=nArr[v3+2]*(1-w)+az*w
          const len=Math.hypot(mx,my,mz)||1
          nArr[v3]=mx/len; nArr[v3+1]=my/len; nArr[v3+2]=mz/len
        }
      }
      nAttr.needsUpdate=true
    }
    const normals=geo.getAttribute('normal'), colors=new Float32Array(pos.length)
    const [dark,light,accent]=paints[island.season].map(n=>new THREE.Color(n)), shade=new THREE.Color()
    const winter=id==='winter', autumn=id==='autumn'
    const autumnLoam=new THREE.Color(0x824d2c), autumnMoss=new THREE.Color(0x5e6838)
    for(let i=0;i<pos.length;i+=3){
      const x=pos[i],y=pos[i+1],z=pos[i+2], up=normals.getY(i/3)
      const steep=smooth(.78,.54,up), contrast=1-.4*steep
      const patch=washNoise(x/46,z/46)*contrast, stroke=washNoise(x/9,z/9)*contrast
      shade.copy(dark).lerp(light,Math.min(1,Math.max(0,.22+.53*up+.25*patch+.1*stroke)))
      shade.lerp(accent,smooth(.25,.97,stroke*.6+patch*.6)*(winter?.29:.73))
      if(autumn && y>4.5) shade.lerp(autumnLoam,.58*(1-smooth(.34,.84,up))).lerp(autumnMoss,.34*steep).lerp(cliff,.46*(1-smooth(.20,.44,up)))
      else if(!winter) shade.lerp(cliff,1-smooth(.38,.83,up)).lerp(mossSlate,.45*steep)
      if(!winter) shade.lerp(sand,1-smooth(.5,5,y))
      const track=road(x,z)
      if(track.distance<3 && y>.1) shade.lerp(winter?accent:rut,.78*(1-smooth(1,3,track.distance)))
      shade.toArray(colors,i)
    }
    geo.setAttribute('color',new THREE.BufferAttribute(colors,3))
    const land=group(scene)
    land.name=island.name
    const posArr=geo.getAttribute('position').array as Float32Array
    const normArr=normals.array as Float32Array
    const stamp=new Int32Array(posArr.length/3).fill(-1)
    const remap=new Uint32Array(posArr.length/3)
    let tileSeq=0
    for(const [key,tile] of tiles){
      const seq=tileSeq++
      const fineLen=tile.fine.length, coarseLen=tile.coarse.length
      tileIndices.set(key,new THREE.Uint32BufferAttribute(tile.fine,1))
      let vCount=0
      const mergedIdx=new Uint32Array(fineLen+coarseLen)
      for(let pass=0;pass<2;pass++){
        const src=pass===0?tile.fine:tile.coarse
        const offset=pass===0?0:fineLen
        for(let k=0;k<src.length;k++){
          const oldV=src[k]
          if(stamp[oldV]!==seq){
            stamp[oldV]=seq
            remap[oldV]=vCount++
          }
          mergedIdx[offset+k]=remap[oldV]
        }
      }
      const lPos=new Float32Array(vCount*3), lNorm=new Float32Array(vCount*3), lCol=new Float32Array(vCount*3)
      for(let pass=0;pass<2;pass++){
        const src=pass===0?tile.fine:tile.coarse
        for(let k=0;k<src.length;k++){
          const oldV=src[k]
          if(stamp[oldV]===seq){
            stamp[oldV]=-2
            const d3=remap[oldV]*3, s3=oldV*3
            lPos[d3]=posArr[s3]; lPos[d3+1]=posArr[s3+1]; lPos[d3+2]=posArr[s3+2]
            lNorm[d3]=normArr[s3]; lNorm[d3+1]=normArr[s3+1]; lNorm[d3+2]=normArr[s3+2]
            lCol[d3]=colors[s3]; lCol[d3+1]=colors[s3+1]; lCol[d3+2]=colors[s3+2]
          }
        }
      }
      const g=new THREE.BufferGeometry()
      g.setAttribute('position',new THREE.BufferAttribute(lPos,3))
      g.setAttribute('normal',new THREE.BufferAttribute(lNorm,3))
      g.setAttribute('color',new THREE.BufferAttribute(lCol,3))
      g.setIndex(vCount<=65535
        ? new THREE.Uint16BufferAttribute(new Uint16Array(mergedIdx),1)
        : new THREE.Uint32BufferAttribute(mergedIdx,1))
      g.setDrawRange(0,fineLen)
      triangles+=fineLen/3
      const box=new THREE.Box3(), point=new THREE.Vector3()
      for(let vi=0;vi<lPos.length;vi+=3) box.expandByPoint(point.fromArray(lPos,vi))
      g.boundingBox=box
      g.boundingSphere=box.getBoundingSphere(new THREE.Sphere())
      const mesh=new THREE.Mesh(g,landPaint)
      mesh.name=id+'-land-'+key
      mesh.layers.enable(1)
      land.add(mesh)
      chunks.push({mesh,nearCount:fineLen,farCount:coarseLen,isFar:false})
    }
    const vertices=posArr
    surfaces.push((x,z)=>{
      const col=Math.floor((x-ox)/8),row=Math.floor((z-oz)/8)
      if(col<0 || row<0 || col>=size || row>=size) return
      const cell=row*size+col, start=firstIndex[cell], end=start+indexCount[cell]
      if(start===end) return
      const indices=tileIndices.get((col>>5)*64+(row>>5))!.array
      for(let index=start;index<end;index+=3){
        const origin=3*indices[index], east=3*indices[index+1], south=3*indices[index+2]
        const dx=x-vertices[origin],dz=z-vertices[origin+2]
        const ex=vertices[east]-vertices[origin],ez=vertices[east+2]-vertices[origin+2]
        const sx=vertices[south]-vertices[origin],sz=vertices[south+2]-vertices[origin+2]
        const det=ex*sz-ez*sx, u=(dx*sz-dz*sx)/det, v=(dz*ex-dx*ez)/det
        if(u>=-1e-6 && v>=-1e-6 && u+v<=1.000001)
          return (1-u-v)*vertices[origin+1]+u*vertices[east+1]+v*vertices[south+1]
      }
    })
  }
  scene.userData.terrainTriangles=triangles
  return (eye:Point & {y:number})=>{
    for(const chunk of chunks){
      const g=chunk.mesh.geometry, c=g.boundingSphere!.center
      const d2=(eye.x-c.x)**2+(eye.y-c.y)**2+(eye.z-c.z)**2
      if(d2>880**2 && !chunk.isFar){ chunk.isFar=true; g.setDrawRange(chunk.nearCount,chunk.farCount) }
      else if(d2<810**2 && chunk.isFar){ chunk.isFar=false; g.setDrawRange(0,chunk.nearCount) }
    }
  }
}

function sculptedCoastalBoulder() {
  const raw = new THREE.IcosahedronGeometry(1, 2)
  raw.deleteAttribute('uv')
  raw.deleteAttribute('normal')
  const g = mergeVertices(raw, 1e-4)
  raw.dispose()
  const p = g.getAttribute('position')
  const v = new THREE.Vector3()
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i)
    const dir = v.clone().normalize()
    const lobe = 1
      + .14 * Math.sin(dir.x * 2.7 + dir.z * 1.9)
      + .10 * Math.cos(dir.y * 3.1 - dir.x * 2.2)
      + .06 * Math.sin((dir.x - dir.z) * 4.3 + dir.y * 2.5)
    const flatten = dir.y < 0 ? .76 : .92
    p.setXYZ(i, dir.x * lobe * 1.08, dir.y * lobe * flatten, dir.z * lobe * 1.04)
  }
  g.computeVertexNormals()
  g.computeBoundingBox()
  g.computeBoundingSphere()
  return g
}

export function vegetation(scene:Parent) {
  const boulder=sculptedCoastalBoulder(), random=seeded(412)
  for(const id of islandIds) {
    const site=islands[id], rocks=new THREE.InstancedMesh(boulder,gouache(id==='winter'?0xbac9db:0x756657),92)
    const pose=new THREE.Object3D()
    rocks.name='CoastalOutcrops'
    rocks.count=0
    for(let i=0;i<(id==='winter'?23:92);i++){
      const a=i*2.4, r=site.radius*(.83+random()*.15)
      const x=site.x+Math.cos(a)*r,z=site.z+Math.sin(a)*r,y=terrainHeight(x,z)
      if(y<.5 || road(x,z).distance<6 || Math.abs(z-420)<33 && id==='spring') continue
      const dx=terrainHeight(x+.5,z)-terrainHeight(x-.5,z), dz=terrainHeight(x,z+.5)-terrainHeight(x,z-.5)
      if(1/Math.hypot(1,Math.hypot(dx,dz))<.78) continue
      const bed=rootHeight(scene,x,z,1.85)
      if(bed===undefined) continue
      pose.position.set(x,bed+.2,z)
      pose.scale.set(.7+random()*2,.55+random(),.7+random()*1.8)
      pose.rotation.y=a
      pose.updateMatrix()
      rocks.setMatrixAt(rocks.count++,pose.matrix)
    }
    rocks.userData.noReflect=true
    scene.add(rocks)
  }
}

export function skyline(parent: Parent) {
  const random=seeded(904)
  for(let i=0;i<18;i++){
    const angle=i*2.4
    for(let k=-3;k<=3;k++){
      const a=angle+k*.024
      cluster(parent,0xc4d4e3,5400*Math.cos(a),110+random()*120,5400*Math.sin(a),
        (175+random()*108)*1.85,100+(4-Math.abs(k))*55,302,true)
    }
  }
}

// A low anvil, receding shoulders and a single bright convective tower.
// Set it beyond the winter range so the flight corridor stays unobstructed.
export function summerThunderhead(scene: Parent) {
  const bank=group(scene,-455,0,-1810)
  bank.scale.set(1.18,1.22,1)
  bank.name='SummerCumulonimbus'
  const rand=seeded(7701)
  for(const [x,y,width,height] of [[0,156,660,69],[-143,237,376,116],[117,305,282,164],
    [-64,392,219,146],[43,468,153,152],[24,534,172,85],[192,430,118,104]]) {
    cluster(bank,0xfff9ec,x,y,0,width,height,width*.63,true)
    for(let i=0;i<6;i++){
      const a=i*2.4, r=.32+rand()*.26
      cluster(bank,0xfff9ec,x+width*.71*Math.sin(a),y+height*.72*Math.cos(a),width*(.29+rand()*.23),
        width*r,height*(r+.13),width*r*.7,true)
    }
  }
  batch(bank)
}

export function portDetails(parent: Parent) {
  const { post } = buildings
  const cord = (i: number): XYZ => [post.x + (i - 8) * 1.37, post.y + 7.4 - Math.sin(i * Math.PI / 16) * 2, post.z + 5.6 - i * .04]
  // Triangular lattice, with one vertex at the tip. Share one double-sided
  // piece of cloth across all colours so scenery batching can instance it.
  const vertices: XYZ[] = [], triangles: number[] = []
  for (let row = 0; row <= 7; row++) {
    const v = row / 7, width = 7 - row
    for (let col = 0; col <= width; col++) {
      const u = (2 * col - width) / 7, i = vertices.length
      vertices.push([.38 * u + .19 * v * v, -.92 * v - .08 * Math.sin(Math.PI * v) * (1 - u * u),
        v * (.24 + .13 * Math.sin(5 * u + 3 * v) + .14 * v)])
      if (!row) continue
      triangles.push(i - width - 2, i, i - width - 1)
      if (col) triangles.push(i - 1, i, i - width - 2)
    }
  }
  let cloth: THREE.BufferGeometry | undefined
  for (let index = 0; index <= 16; index++) {
    const [x, y, z] = cord(index)
    if (!index || index === 16) {
      const base = validateGrounding(x, z, .2, .14)
      if (base.ok) pole(parent, 0x904827, x, (base.baseY + y) / 2, z, .118, y - base.baseY + .4)
    } else {
      const color = [0xf65830, 0xfab539, 0xffffd5, 0x268b99][index % 4]
      const flag = cloth ? part(parent, cloth, color, [x, y, z], [1, 1, 1]) : sheet(parent, color, vertices, triangles)
      cloth = flag.geometry
      flag.position.set(x, y, z)
      flag.rotation.set(0, Math.atan2(.04, 1.37), Math.atan2(cord(index + 1)[1] - cord(index - 1)[1], 2.74), 'YXZ')
      flag.scale.z = .89 + .34 * Math.sin(index * 1.73)
    }
    if (index < 16) beam(parent, 0x694930, cord(index), cord(index + 1), .024)
  }
}

export function windPennant(scene: Parent) {
  const { x, y, z } = flightHill
  const mast = group(scene, x, y, z)
  mast.name = 'FlightHill'
  pole(mast, 0x844427, 0, 2.05, 0, .102, 4.44, .72).layers.enable(1)
  for (const h of [3.12, 4.11]) pole(mast, 0xffda93, 0, h, 0, .115, .094)
  const cloth = new THREE.PlaneGeometry(1, 1, 18, 2)
  const { uniforms, vertexShader, fragmentShader } = gouache(0xff341c)
  const flag = new THREE.Mesh(cloth, new THREE.ShaderMaterial({
    uniforms, vertexShader, fragmentShader, side: THREE.DoubleSide,
  }))
  flag.name = 'RedWindPennant'
  mast.add(flag)
  flag.layers.enable(1)
  const uv = cloth.getAttribute('uv'), vertices = cloth.getAttribute('position')
  const buffer = vertices instanceof THREE.BufferAttribute ? vertices : vertices.data
  buffer.setUsage(THREE.DynamicDrawUsage)
  cloth.boundingSphere = new THREE.Sphere(new THREE.Vector3(1.5, 3.6, 0), 2.1)
  function update(seconds: number) {
    const wind = seaBreeze(seconds)
    for (let i = 0; i < vertices.count; i++) {
      const u = uv.getX(i), v = uv.getY(i) - .5, wave = 8 * u - seconds * 6
      vertices.setXYZ(i, .06 + u * (2.58 + .43 * wind.gust),
        3.61 + v * (1 - .985 * u) - .33 * u * (1 - wind.gust) + .085 * u * Math.sin(wave),
        u * (.48 * wind.z + .27 * Math.sin(wave + v * .6)))
    }
    vertices.needsUpdate = true
    cloth.computeVertexNormals()
  }
  update(0)
  return update
}
