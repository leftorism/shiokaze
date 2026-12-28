// Measurements in game metres, using the published triangles. Weld the UV
// seams by position to recover the individual closed pieces of each joint.
function pieces({ positions, index, origin }) {
  const vertices = new Map(), parents = new Map()
  const points = Array.from({ length: positions.length / 3 }, (_, i) => {
    const v = origin.map((o, k) => o + positions[3*i+k]), key = v.join()
    if (!vertices.has(key)) vertices.set(key, v)
    return vertices.get(key)
  })
  function root(p) {
    while (parents.has(p)) p = parents.get(p)
    return p
  }
  for (let i = 0; i < index.length; i += 3) {
    const a = root(points[index[i]])
    for (const j of [i+1, i+2]) {
      const b = root(points[index[j]])
      if (a !== b) parents.set(b, a)
    }
  }
  const groups = new Map()
  for (const p of vertices.values()) {
    const id = root(p)
    if (!groups.has(id)) groups.set(id, { pts: [], triangles: [] })
    groups.get(id).pts.push(p)
  }
  for (let i=0; i<index.length; i+=3) {
    const tri = [points[index[i]], points[index[i+1]], points[index[i+2]]]
    groups.get(root(tri[0])).triangles.push({ pts: tri })
  }
  return [...groups.values()].map(({pts, triangles}) => {
    const min = origin.map((_, i) => Math.min(...pts.map(p => p[i])))
    const max = origin.map((_, i) => Math.max(...pts.map(p => p[i])))
    const [x,y,z] = min.map((n, i) => (n+max[i])*.5)
    return { pts, triangles, min, max, x, y, z }
  })
}

const dot = (a,b) => a[0]*b[0]+a[1]*b[1]+a[2]*b[2]
const sub = (a,b) => [a[0]-b[0],a[1]-b[1],a[2]-b[2]]
function extreme(points, axis, sign) {
  let best = points[0], d = sign*dot(axis,best)
  for (const p of points) {
    const t = sign*dot(axis,p)
    if (t > d) { best = p; d = t }
  }
  return best
}

// A positive separation along ANY unit axis proves a lower bound for the
// whole pair of convex hulls, including triangle interiors. Refine the axis
// toward the closest pair, keeping only certified lower bounds.
function separation(a,b) {
  let v = sub(a[0],b[0]), best = 0
  for (let i = 0; i < 128; i++) {
    const length = Math.hypot(...v)
    if (length - best < .00001) break
    const s = sub(extreme(a,v,-1),extreme(b,v,1))
    best = Math.max(best, dot(v,s)/length)
    const d = sub(v,s), step = Math.min(1, dot(v,d)/Math.max(1e-20,dot(d,d)))
    v = v.map((x,k) => x-step*d[k])
  }
  return best
}

export function checkFittings(kit, parts) {
  const cache = new Map()
  function piecesOf(part) {
    if (!cache.has(part)) cache.set(part, pieces(parts.get(part)))
    return cache.get(part)
  }
  const pick = (part, filter = () => true) => {
    const result = piecesOf(part).filter(filter)
    if (!result.length) throw new Error('No fitting found on ' + part)
    return result
  }
  function gap(label, a, b, threshold = 0, scale = 1) {
    let distance = Infinity
    for (const p of a) for (const q of b) {
      distance = Math.min(distance, scale*separation(p.pts,q.pts))
    }
    console.log(`  ${label}: guaranteed clearance >= ${Math.floor(distance*10000)/10} mm`)
    if (!(distance > threshold)) throw new Error(label + ': clearance insufficient')
  }
  if (kit === 'expansion') {
    const basket = pick('NamiBody', p => p.x > .37 && p.y < .65 && p.z > .05)
    if (basket.length < 23) throw new Error('Incomplete creel or wicker')
    gap('Nami creel / arms and rod', basket, [...pick('NamiArmR'), ...pick('NamiArmL')])
    gap('Nami creel / trousers', basket, pick('NamiBody', p => p.x > .1 && p.x < .29 && p.max[1] < .54))
    const whiskers = pick('NamiHead', p => p.z > .42 && p.y < 1.32 && Math.abs(p.x) > .09 && p.max[0]-p.min[0] > .2)
    gap('Nami whiskers / cape', whiskers, pick('NamiBody', p => p.min[1] > .6 && p.max[1] > .86))
    return
  }
  const tools = pick('AcheBody', p => p.x > .32 && p.z < -.25 && p.y < .85)
  const arm = parts.get('AcheArmR')
  if (tools.length < 10) throw new Error('Incomplete mallet or pouch')
  gap('Ache mallet and pouch / resting arm', tools, pick('AcheArmR'), .025, .975)
  // Bound a continuous +/-20 degree shoulder swing. Enclose each circular
  // arc by its tangent triangle, then include the 2.5% breathing squash.
  const theta = Math.PI/9
  const swept = pick('AcheArmR').map(({ pts }) => ({
    pts: pts.flatMap(p => {
      const [x,y,z] = sub(p,arm.origin)
      return [-1,0,1].map(side => {
        const c = side ? Math.cos(theta) : 1/Math.cos(theta), s = side*Math.sin(theta)
        return [x+arm.origin[0], c*y-s*z+arm.origin[1], s*y+c*z+arm.origin[2]]
      })
    }),
  }))
  gap('Ache tools / swept arm (+/-20 deg)', tools, swept, .025, .975)
  const ears = pick('XiaolangHead', p => p.max[1] > .65 && Math.abs(p.x) > .3)
  if (ears.length !== 4) throw new Error('Missing ear or ear lining')
  // The brim is concave. Check each triangle, including hole linings and
  // decorative reeds, against each convex ear and inner ear separately.
  gap('Xiaolang ears / hat', ears, pick('SummerHat').flatMap(p => p.triangles))
  // The entire narrow end cap must lie inside the bun's closed convex shell.
  const [pin] = pick('YunHead', p => p.min[0] < -.2 && p.max[0] > .36 && p.min[1] > .49)
  const [bun] = pick('YunHead', p => p.max[1] > .735 && p.z < -.18 && p.x < 0)
  const tip = pin.pts.filter(p => p[0] < pin.min[0]+.04)
  for (const { pts: [a,b,c] } of bun.triangles) {
    const [x,y,z] = sub(b,a), [u,v,w] = sub(c,a)
    const normal = [y*w-z*v, z*u-x*w, x*v-y*u]
    const center = dot(normal,sub([bun.x,bun.y,bun.z],a))
    if (tip.some(p => dot(normal,sub(p,a))*center <= 0)) throw new Error('Exposed hairpin tip')
  }
  console.log('  Yun: hairpin end inside bun')
  const shaft = pick('MomoArmR', p => p.max[1]-p.min[1] > .52 && p.z > .3)
  const paw = pick('MomoArmR', p => p.min[1] > .46 && p.max[1] < .75)
  if (shaft.length !== 1 || paw.length !== 4) throw new Error('Incomplete brush grip')
  gap('Liyin cord and chime / sleeves', pick('LiyinBody', p => p.x > .145 && p.z > .38 && p.y < .66),
      [...pick('LiyinArmL'), ...pick('LiyinArmR')])
  // Bound the entire cylindrical shaft, including the space between its
  // facets. Project the paw onto the plane normal to the measured grip axis.
  const rod = shaft[0]
  const cap = side => {
    const ring = rod.pts.filter(v => Math.abs(v[1]-side[1]) < .02)
    return [0,1,2].map(k => ring.reduce((s,p) => s+p[k],0)/ring.length)
  }
  const start = cap(rod.min), line = sub(cap(rod.max),start)
  function radial(p) {
    const d = sub(p,start), t = dot(d,line)/dot(line,line)
    return d.map((x,i) => x-t*line[i])
  }
  const radius = Math.max(...rod.pts.map(p => Math.hypot(...radial(p))))
  const margins = paw.map(p => Math.min(...p.triangles.map(t =>
    separation([[0,0,0]], t.pts.map(radial)))) - radius)
  console.log('  Momo grip / shaft margins (mm):', margins.map(d => Math.floor(d*10000)/10))
  if (!margins.every(d => d>0 && d<.01)) throw new Error('Brush grip does not fit shaft')
}
