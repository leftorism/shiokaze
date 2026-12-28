"""Build and check flora.glb in Blender 4.5. Game metres, Y up, Z towards us.

Run with --background --factory-startup --python scripts/kit_flora.py.
Append -- --render to proof the exported meshes in .blender-tmp/v22_flora.
Use -- --sync-hash for a standalone flora rebuild with manifest update.
"""
from functools import lru_cache
import runpy
import sys
import tempfile
from math import cos, sin, pi, tau, atan2, sqrt, exp, cosh, sinh
from pathlib import Path

import hashlib
import json
import os
import shutil
import bpy
from mathutils import Vector


OUT = Path(__file__).resolve().parents[1] / "public" / "models" / "flora.glb"
HEIGHTS = dict(SummerCamphorA=6.2, SummerCamphorB=6.2, WeepingSakura=6.0,
               AutumnMaple=5.8, GoldenGinkgo=6.5, SugiCedar=9.5, BambooClump=8.5,
               LushShrub=1.1, TeaHedge=1.2, Sunflower=1.35, HydrangeaBush=1.05,
               MossRock=1.16, CoastalPine=4.9, LayeredCliffRock=2.34, MeadowGrass=.54,
               GrassTuftSoft=.38, CloverPatch=.22, DuneGrass=.62, WatersideReeds=.88,
               SusukiPlume=.96, FallenLeaves=.035)
DEPTH = dict.fromkeys(HEIGHTS,.75)
DEPTH.update(BambooClump=.55, TeaHedge=.38, Sunflower=.38, LushShrub=.38,
             HydrangeaBush=.38, MossRock=.55, LayeredCliffRock=.55, MeadowGrass=.09,
             GrassTuftSoft=.09, CloverPatch=.08, DuneGrass=.14, WatersideReeds=.18,
             SusukiPlume=.16, FallenLeaves=.04)
GROUNDCOVER = dict(GrassTuftSoft=(72,105), CloverPatch=(115,165), DuneGrass=(90,135),
                   WatersideReeds=(130,185), SusukiPlume=(130,185), FallenLeaves=(75,115))
V = Vector
UP = V((0, 1, 0))
X = V((1, 0, 0))
Z = V((0, 0, 1))


def radial(a):
    return V((cos(a), 0, sin(a)))


@lru_cache(None)
def linear(code):
    def channel(t):
        return t / 12.92 if t < .04045 else ((t + .055) / 1.055) ** 2.4
    return tuple(channel(int(code[k:k+2], 16) / 255) for k in (0, 2, 4)) + (1.,)


def shade(ramp, t):
    """Interpolate shadow, local hue and sunlit tips in linear light."""
    f = min(1., max(0., t)) * (len(ramp) - 1)
    i = min(int(f), len(ramp) - 2)
    return tuple(a + (b - a) * (f - i) for a, b in zip(linear(ramp[i]), linear(ramp[i+1])))


def rings(n, count, poles=False):
    """Connect horizontal rings. First and last points can be single poles."""
    faces = []
    start = int(poles)
    end = start + (count - 1) * n
    for k in range(start, end, n):
        for i in range(n):
            a, b = k + i, k + (i + 1) % n
            faces.append((a, a+n, b+n, b))
    if poles:
        for i in range(n):
            j = (i+1) % n
            faces.extend(((0, i+1, j+1), (end+n, end+j, end+i)))
    else:
        faces.extend((tuple(range(n)), tuple(reversed(range(end, end+n)))))
    return faces


class Plant:
    """One indexed mesh and one material per root, with no child transforms."""
    def __init__(self, name):
        self.name = name
        self.pts, self.faces, self.colors = [], [], []
        self.studies = []
        self.dome_normals = {}
        self.leaf_normals = {}

    def add(self, pts, faces, colors, tile=5, *, dome=None, leaf=None):
        assert len(pts) == len(colors)
        k = len(self.pts)
        if dome is not None or leaf is not None:
            field = self.dome_normals if dome is not None else self.leaf_normals
            directions = dome if dome is not None else leaf
            assert len(pts) == len(directions) and tile in (3,5)
            field.update((k+i, v.normalized()) for i,v in enumerate(directions))
        self.faces.extend(tuple(k+i for i in face) for face in faces)
        self.studies.extend([tile]*len(faces))
        self.pts.extend(pts)
        self.colors.extend(colors)

    def light_canopy(self, mesh, sx, sy, sz):
        """One direction per painted vertex, even across UV and sharp-edge splits."""
        field = self.leaf_normals.copy()
        if self.dome_normals:
            # Measure the envelope from foliage alone, including windward offsets.
            bounds = [tuple(op(self.pts[i][axis] for i in self.dome_normals)
                            for axis in range(3)) for op in (min,max)]
            lo, hi = map(V,bounds)
            center, radii = (lo+hi)*.5, (hi-lo)*.5
            for i,local in self.dome_normals.items():
                delta = self.pts[i]-center
                macro = V(tuple(x/(r*r) for x,r in zip(delta,radii))).normalized()
                x,y,z = (3*x/r for x,r in zip(delta,radii))
                wave = V((sin(x+1.7*z),cos(y-1.2*x),sin(z-1.4*y)))
                wash = (local+.52*wave).normalized()
                field[i] = .28*macro + .58*local + .14*wash

        # Transform by the inverse transpose of the actual fit. On a rolled
        # rim the analytic normal may graze a triangle. Constrain it against
        # *all* incident planes together so no new split is introduced there.
        planes = {i:[] for i in field}
        for tri in mesh.loop_triangles:
            for i in tri.vertices:
                if i in field:
                    planes[i].append(tri.normal.copy())
        for i,(x,y,z) in field.items():
            v = V((x/sx,-z/sz,y/sy)).normalized()
            for _ in range(12):
                plane = min(planes[i], key=v.dot)
                dot = v.dot(plane)
                if dot >= .025:
                    break
                v = (v+plane*(.045-dot)).normalized()
            field[i] = v
        for edge in mesh.edges:
            if edge.vertices[0] in field:
                edge.use_edge_sharp = False
        # A zero vector tells Blender to retain its original split normal.
        mesh.normals_split_custom_set([field.get(loop.vertex_index, (0,0,0)) for loop in mesh.loops])

    def finish(self, pigment):
        high = max(p[1] for p in self.pts)
        sy = HEIGHTS[self.name]/high
        depth = DEPTH[self.name]
        below = -min(p[1] for p in self.pts)
        assert below > 0
        sx = sz = 1.
        ox = oz = 0.
        if self.name == "TeaHedge":
            def fit(axis, size):
                a, b = (op(p[axis] for p in self.pts) for op in (min, max))
                return size/(b-a), (a+b)/2
            sx, ox = fit(0, 1.55)
            sz, oz = fit(2, 1.3)
        if self.name == "MossRock":
            sx = sz = 1 / max(sqrt(x*x+z*z) for x, _, z in self.pts)
        pts = [((x-ox)*sx, -(z-oz)*sz, y*sy if y>0 else y*depth/below) for x, y, z in self.pts]
        mesh = bpy.data.meshes.new(self.name + "Surface")
        mesh.from_pydata(pts, [], self.faces)
        assert not mesh.validate(verbose=True), self.name
        mesh.materials.append(pigment)
        for face in mesh.polygons:
            face.use_smooth = True
        mesh.set_sharp_from_angle(angle=.47 if "Rock" in self.name else 1.22)
        if "Rock" in self.name:
            # Let the wash cross an arris, but stop the moss grain at the cut.
            for f in mesh.polygons:
                if self.studies[f.index]==5 and any(mesh.edges[mesh.loops[j].edge_index].use_edge_sharp
                                                    for j in f.loop_indices):
                    self.studies[f.index] = 2
        study = mesh.attributes.new('Study', 'INT', 'FACE')
        study.data.foreach_set('value', self.studies)
        if self.dome_normals or self.leaf_normals:
            self.light_canopy(mesh,sx,sy,sz)
        attr = mesh.color_attributes.new(name="Color", type='FLOAT_COLOR', domain='POINT')
        for v, col, (_,_,y) in zip(attr.data,self.colors,pts,strict=True):
            # Soft occlusion gradient in the damp collar and the earth below.
            f = 0. if self.name in GROUNDCOVER or self.name in ('MeadowGrass','MossRock','LayeredCliffRock') else min(1,max(0,(.35-y)/.4))
            ao = f*f*(3-2*f)*(.58+.22*min(1,max(0,-y/.55)))
            v.color = tuple(b*ao+a*(1-ao) for a,b in zip(col,linear('20352f')))
        mesh.color_attributes.active_color_index = 0
        obj = bpy.data.objects.new(self.name, mesh)
        bpy.context.scene.collection.objects.link(obj)


def crown(plant, p, radii, colors, seed, n=20, rows=5, yaw=0, lift=0, tilt=0,
          *, fan=0, bow=0, fringe=0, kind='spreading', reach=.34):
    """Broad skirt, scalloped shoulder and offset summit. Return the rim anchors."""
    rx,ry,rz = radii
    along,back = radial(yaw),radial(yaw+pi/2)
    center = V(p)
    pts,cols,normals = [],[],[]
    belts = {4: [(-.54,.69,.13),(-.15,1,.37),(.43,.89,.66),(.81,.52,.87)],
             5: [(-.57,.62,.11),(-.29,.96,.29),(.13,1,.49),(.57,.82,.72),(.86,.48,.89)]}
    needle = kind in ('wind','cedar')
    for h,r,light in [(-.69,0,.025),*belts[rows],(1.04,0,.98)]:
        for i in range(n if r else 1):
            a = tau*i/n+seed+.12*h+(.59*pi/n if abs(h)<.3 else 0)
            swell = sin(3*a+.77*seed+.46*h)
            scallop = cos(5*a-seed+.35*h)
            tip = sin(8*a+1.7*seed-.57*h)
            wave = .094*swell+.106*scallop+.048*tip-.041*scallop**2
            radius = r*(1+wave+.046*cos(2*a+seed))
            u,v = radius*cos(a),radius*sin(a)
            width = 1+fan*u
            z = v*width
            # High points along a billow are offset from its widest section.
            y = h+r*(.135*swell+.163*cos(5*a-seed+.92)+.058*tip)+lift*u+tilt*z-bow*u*u
            x = u+.136*h*cos(seed)
            if kind=='fan':
                x += .23*h
                z *= 1+.31*h
            pts.append(center+along*(rx*x)+back*(rz*z)+UP*(ry*y))
            slope = h+.08 if r else h
            du = u-fan*v*v/width-slope*(lift-2*bow*u)
            normal = along*(du/rx)+back*((v/width-slope*tilt)/rz)+UP*(slope/ry)
            normals.append(normal.normalized())
            cols.append(shade(colors,light+.96*r*wave+.084*sin(seed+3*u+2*v)-.042*u))
    faces = rings(n,rows,True)
    plant.add(pts,faces,cols,dome=normals)
    shell = None
    if fringe and plant.name in ('GoldenGinkgo','AutumnMaple','SummerCamphorA','SummerCamphorB'):
        from mathutils.bvhtree import BVHTree
        shell = BVHTree.FromPolygons(pts,faces)
    # Sample actual shoulder vertices. Every spray shares its host's lighting
    # field, with a small curl towards the sky at the end of each leaf.
    anchors = []
    for k in range(fringe):
        a = tau*k/fringe+seed*.57+.21*sin(seed+3*k)
        if fringe==2 and center.x**2+center.z**2>.8:
            a = atan2(center.z,center.x)+(k-.5)*1.97+.47*sin(seed+3*k)
        d = radial(a)
        ring = (2 if rows==5 else 1)+(k%3==0 and not needle)
        belt = range(1+n*ring,1+n*(ring+1))
        j = max(belt,key=lambda idx: (pts[idx]-center).dot(d))
        outward = pts[j]-center
        outward.y = 0
        axis = (outward.normalized()*.68+d*.32).normalized()
        anchors.append((pts[j],axis,normals[j]))
        size = reach*(1.32+.27*sin(seed+3.7*k))
        phase = seed+2.4*k
        if shell is not None:
            # Follow the actual rolled shoulder, including its wind and scallops.
            i = j-belt.start
            arc = pts[belt[(i+1)%n]]-pts[belt[i-1]]
            surface = (pts[j+n]-pts[j-n]).cross(arc).normalized()
            soft_sprig(plant,pts[j],surface,normals[j],cols[j],colors,size,phase,shell)
        else:
            sprig(plant,pts[j],axis,normals[j],colors,size,kind,phase)
    return anchors


def soft_sprig(plant,p,surface,normal,tint,ramp,size,phase,shell):
    """Set a shallow, round-edged fan into the tangent plane of its host."""
    golden = plant.name=='GoldenGinkgo'
    size *= .60 if golden else .66
    along = UP.cross(surface).normalized()
    climb = surface.cross(along)
    sweep = (.58 if golden else -1.21)+.29*sin(phase)
    run = along*((1 if cos(phase)>0 else -1)*cos(sweep))+climb*sin(sweep)
    side = surface.cross(run)
    # A shallow central cleft separates the two ginkgo lobes. On maple and
    # camphor, three overlapping arcs share a broad, gently vaulted belly.
    outline = (
        ((.04,-.18),(.32,-.39),(.58,-.61),(.78,-.66),(.95,-.58),
         (1.04,-.39),(1.03,-.19),(.93,0),(1.02,.16),(1.04,.34),
         (.96,.54),(.80,.64),(.59,.61),(.32,.40),(.04,.18),(0,0))
        if golden else
        ((.08,-.38),(.18,-.60),(.38,-.74),(.58,-.72),(.73,-.57),
         (.74,-.34),(.90,-.21),(.96,.01),(.89,.22),(.74,.31),
         (.75,.50),(.63,.69),(.41,.75),(.20,.65),(.07,.43),(0,.05)))
    pts,cols,normals = [],[],[]
    for u,v in ((.48,0),*outline):
        # Lift about 19 degrees off the tangent, rolling the sides back in.
        h = .35*(u-.42)+.05*u*(1-u)-(.045 if golden else .15)*v*v
        pts.append(p+size*(run*(u-.42)+side*v+surface*h))
        light = .58+.19*u+.04*sin(phase+v*3)
        if golden:
            cols.append(shade(GOLDEN,light))
        else:
            cols.append(tuple(.68*a+.32*b for a,b in zip(tint,shade(ramp,light))))
        normals.append(normal+UP*(.14*u)+side*(.32*v))
    # A plane tangent to a convex scallop can leave the entire fan in air.
    # Embed the belly, compensating for how sharply the host rolls away
    # under the rim without distorting the lobes or tilting the blade.
    gaps = []
    for q in pts:
        hit = shell.ray_cast(q+surface*size,-surface,3*size)[0]
        assert hit is not None or gaps, plant.name
        if hit is not None:
            gaps.append((q-hit).dot(surface))
    inset = max(gaps[0]+.055*size,.63*sorted(gaps)[len(gaps)//2])
    pts = [q-surface*inset for q in pts]
    faces = [(0,i,i%len(outline)+1) for i in range(1,len(outline)+1)]
    plant.add(pts,faces,cols,dome=normals)


def sprig(plant,p,d,normal,ramp,size,kind,phase):
    """Eight triangles per curved spray. The contour is measured along diverging rays."""
    profile,pitch,width = {
        'wind': ((.47,.93,.32,1.15,.51,.97,.39,.8,.3),-.07,.89),
        'cedar': ((.51,.86,.35,1.09,.44,1,.33,.84,.37),-.36,.72),
        'blossom': ((.52,.89,.86,.5,1.03,.92,.48,.86,.68),-.26,.76),
    }.get(kind,((.54,.87,.85,.48,1.04,.96,.47,.88,.65),-.12,1.06))
    pitch += .32*sin(phase)
    w = d.cross(UP)
    base = p-size*(d*.32+normal*.075)
    pts,cols,normals = [base],[shade(ramp,.32)],[normal]
    for j,length in enumerate(profile):
        a = (j-4)*.29
        u,v = length*cos(a),length*sin(a)*width
        h = pitch*u+.12*sin(pi*length)-.13*v*v+.48*v*cos(phase)
        pts.append(base+size*(d*u+w*v+UP*h))
        cols.append(shade(ramp,.45+.44*length+.076*sin(phase+j)))
        normals.append(normal+UP*(.32*length)+w*(.24*v))
    faces = [(0,i+1,i) for i in range(1,9)]
    if (UP-d*pitch).dot(normal)<0:
        faces = [f[::-1] for f in faces]
    plant.add(pts,faces,cols,dome=normals)


def hydrangea_head(plant, p, radii, colors, seed, n=12, rows=3, yaw=0, lift=0, tilt=0,
          *, fan=0, bow=0, relief=1):
    """Keep the approved flower heads and the low hydrangea cushion unchanged."""
    rx,ry,rz = radii
    along,back = radial(yaw), radial(yaw+pi/2)
    pts, cols, normals = [],[],[]
    levels = {2: [(-.47,.86,.23),(.44,.89,.72)],
              3: [(-.63,.76,.16),(-.03,1,.45),(.65,.76,.79)],
              4: [(-.76,.63,.11),(-.31,.96,.32),(.29,.97,.65),(.77,.65,.87)]}
    for h,r,light in [(-.96,0,.035),*levels[rows],(1,0,.96)]:
        for i in range(n if r else 1):
            a = tau*i/n+seed+.085*h+(.82*pi/n if abs(h)<.4 else 0)
            fold = .65*sin(3*a+seed)+.35*cos(5*a+seed-h)
            radius = r*(1+relief*(.073*fold+.033*cos(2*a+seed)))
            u,v = radius*cos(a),radius*sin(a)
            width = 1+fan*u
            z = v*width
            y = h+relief*.043*r*sin(3*a+2*seed+h)+lift*u+tilt*z-bow*u*u
            pts.append(V(p)+along*(rx*u)+back*(rz*z)+UP*(ry*y))
            # Gradient of the ellipsoid after the fan sweep and downward arc.
            du = u-fan*v*v/width-h*(lift-2*bow*u)
            normals.append(along*(du/rx)+back*((v/width-h*tilt)/rz)+UP*(h/ry))
            cols.append(shade(colors,light+.079*r*fold+.077*sin(seed+3*u+2*v)-.045*u))
    plant.add(pts,rings(n,rows,True),cols,dome=normals)
    return pts


def stroke(plant, points, ramp, n=5, rooted=False):
    """Transport the cross section along a tapered, calligraphic branch."""
    line = [V(k[:3]) for k in points]
    pts, cols, w = [], [], Z
    for j,p in enumerate(line):
        t = (line[min(j+1,len(line)-1)]-line[max(0,j-1)]).normalized()
        if rooted and j<=2:
            t = UP
        u = t.cross(w if abs(t.dot(w))<.96 else X).normalized()
        w = u.cross(t)
        for i in range(n):
            a = tau*i/n
            d = u*cos(a)+w*sin(a)
            pt = p+d*points[j][3]*(1+.079*cos(3*a+.45*j)+.04*sin(5*a))
            if p.y<-.7:
                pt.y = -.75
            pts.append(pt)
            light = .46+.21*d.z-.17*d.x+.122*sin(4*a+.37*j)+.09*d.y
            cols.append(shade(ramp, light))
    plant.add(pts,rings(n,len(line)),cols,4)


stem = stroke
BARK = ('352c33','714331','bd8047')
CHERRY = ('302636','60383b','a76a59')
REDWOOD = ('492a30','954a32','d8864e')
GREEN = ('114f51','237e56','6cad43','ccdf5a')
LIME = ('1e6046','63a43e','cce669')
JADE = ('123f48','196b52','55a351','a1cd57')
LEAF = ('175341','579638','badd4b')
CREAM = ('f5a54a','fff2ba','fffdec')
BLUSH = ('ec82a0','ff9eac','ffc0bf','ffe3de')
SAKURA = ('f08eac','ffadbd','ffcad1','ffe8e5')
CRIMSON = ('60223b','9f2430','dd4124','ff9a34')
FIRE = ('8c2a2d','e34e1e','ff8929','ffd45e')
OCHRE = ('924424','d97a13','ffbe13','fff189')
GOLDEN = ('a45414','e89914','ffdb28','fff9a1')
NEEDLE = ('163b43','205849','397c54','85ad64')
CAMPHOR = ('1d514c','387851','71a051','c8d765')
SHADE = ('1a4346','2d6450','59914f','a6bf5f')


def trunk(plant, path, ramp):
    """Unequal buttresses bend into the lean of the tree and fade up the trunk."""
    r = path[0][3]
    n = 24
    pts,cols = [],[]
    cap = V(path[1][:3])
    lean = atan2(cap.z,cap.x)
    roots = [(.13,.42,1.23,.26),(1.86,.49,.95,-.23),(3.69,.34,1.14,.19)]
    if plant.name not in ('CoastalPine','SummerCamphorB','GoldenGinkgo'):
        roots.append((5.08,.37,.78,-.32))
    for j,(h,core,amplitude,turn) in enumerate([(-.75,.71,.73,-.1),(-.29,.85,1.07,-.09),
                    (-.04,.86,1.43,-.06),(.19,.87,.59,.02),(.345,.827,.23,.073)]):
        for i in range(n):
            a = tau*i/n
            bulge = sum(power*exp((cos(a-lean-angle-twist*(j-2)*.54)-1)/(spread**2))
                        for angle,spread,power,twist in roots)
            radius = min(1.1,r*(core+amplitude*bulge+.063*cos(3*a+.41*j)))
            center = cap*(max(0,h)/cap.y)
            center.y = h
            d = radial(a+turn+.056*sin(3*a+.3*j))
            p = center+radius*d
            p.y += (.048*sin(3*a+.33)+.034*cos(5*a+1))*min(1,max(0,(h+.75)*2))
            pts.append(p)
            light = .28+.22*bulge+.16*d.z-.115*d.x+.063*cos(4*a+j*.39)
            tint = shade(ramp,light)
            moss = .64*max(0,cos(2*a-1.5))*max(0,1-abs(h+.021)/.41)*(.34+.66*bulge)
            cols.append(tuple(a*(1-moss)+b*moss for a,b in zip(tint,linear('739142'))))
    # Stitch the flutes directly into the coarser upper trunk, without a cap
    # or a second overlapping cylinder at the shoulder.
    faces = rings(n,5)[:-2]
    nd = 10
    for j,(x,y,z,width) in enumerate(path[1:]):
        for k in range(nd):
            a = tau*k/nd+.095+.08*sin(j)
            d = radial(a)
            pts.append(V((x,y,z))+width*d*(1+.073*cos(3*a+.7*j)))
            cols.append(shade(ramp,.43+.21*d.z-.14*d.x+.142*cos(5*a+.48*j)))
    start = len(pts)
    pts.append(V((0,-.75,0)))
    cols.append(shade(ramp,.17))
    for k in range(n):
        faces.append((start,k,(k+1)%n))
    a = b = 0
    while a<n or b<nd:
        lo,hi = 4*n+a%n,5*n+b%nd
        if (a+1)*nd <= (b+1)*n:
            faces.append((lo,hi,4*n+(a+1)%n))
            a += 1
        else:
            faces.append((lo,hi,5*n+(b+1)%nd))
            b += 1
    faces.extend(tuple(5*n+i for i in face) for face in rings(nd,len(path)-1)[:-2])
    faces.append(tuple(reversed(range(start-nd,start))))
    plant.add(pts,faces,cols,4)


def limb(plant, route, width, ramp, n=5):
    stroke(plant,[(*V(p), width*(1-.87*i/(len(route)-1))**1.2)
                  for i,p in enumerate(route)],ramp,n)


def broadleaf(name, line, forks, bark, palette, shape):
    plant = Plant(name)
    trunk(plant,line,bark)
    pink,wind,fan = shape=='blossom',shape=='wind',shape=='fan'
    # A continuous central mass behind the five main forks closes the hollow
    # heart of a broad crown. The pine leaves open sky between its shelves.
    if not wind:
        middle = V(line[-2][:3]).lerp(V(forks[-1][3]),.32)
        size = (1.32,1.11,1.23) if fan else (2.16,1.23,1.85)
        crown(plant,middle,size,palette[0],.71,20,5,.29,.09,-.16,kind=shape)
    for i,(j,elbow,knee,tip,span) in enumerate(forks):
        start = V(line[j][:3])
        elbow,knee,tip = map(V,(elbow,knee,tip))
        angle = atan2(tip.z-start.z,tip.x-start.x)
        ray,side = radial(angle),radial(angle+pi/2)
        sign = (-1)**i
        height = span*{'palm':.63,'wind':.41,'blossom':.77,'fan':.94,'fork':.81,'spreading':.74}[shape]
        width = span*{'palm':1.23,'wind':1.44,'blossom':1.21,'fan':1.03,'fork':1.19,'spreading':1.24}[shape]
        ramp = palette[i%len(palette)]
        limb(plant,[start,elbow,knee,tip],min(line[j][3]*.92,.204),bark,6)
        yaw = .14*sin(i) if wind else angle
        mass = tip+X*(.19*span) if wind else tip-ray*(.1*span)
        depth = span*(.93 if wind else 1.09)
        crown(plant,mass,(width,height,depth),ramp,1.73*i+.61,20 if pink else 22,
              4 if pink else 5,yaw,.32 if fan else .12*sign,.09,
              fan=.18 if fan else .07,bow=.17 if wind else .06,fringe=2,kind=shape,reach=span*.31)
        # Two flanking sprays recede into the main skirt. Carry the arc of
        # each branch inside its spray instead of perching it on a stick.
        for k in (-1,1):
            a = angle+k*(.95+.21*sin(3*i))
            offset = side*k*(.76+.11*sin(i*4+k))+ray*(.31+.24*k*sign)
            branch = mass+span*offset+UP*height*(.35*k*sign-.26)
            if wind:
                branch = mass+span*V((.71*k+.28,.14*k*sign-.1,.58*k*sign))
            origin = elbow.lerp(knee,.26 if k<0 else .7)
            joint = origin.lerp(branch,.61)-UP*(.18+.087*cos(i))
            limb(plant,[origin,joint,branch],.076 if pink else .094,bark,4)
            tint = palette[(i+(k>0))%len(palette)]
            anchors = crown(plant,branch,(width*.78,height*.77,depth*.73),tint,
                            2.64*i+k,18,4,yaw if wind else a,.36 if fan else .15*k,-.12,
                            fan=.23 if fan else .1,bow=.19 if wind else .03,
                            fringe=2,kind=shape,reach=span*(.38 if wind else .31))
            if pink and (i+k)%3:
                # Curl out from the actual rim, then droop under the weight of
                # the blossom. Different lengths leave windows between sprays.
                p,d,_ = max(anchors,key=lambda t: t[1].dot(radial(a)))
                curl = .86+.37*sin(i*5+k*2)
                strand = [p-d*.115]+[p+d*(.31*t*(2-t))+side*(.09*k*sin(pi*t))-
                                     UP*(curl*t**1.53) for t in (.2,.49,.77,1)]
                limb(plant,strand,.031,bark,3)
                for m,c in enumerate(strand[1:]):
                    face = (d+side*(.61*sin(m*4+i))+UP*(.37*cos(m*4+i))).normalized()
                    flower(plant,c,face,.254-.037*m,3,SAKURA,'eb8190',i+m*2.3)
    return plant


def camphor(second=False):
    if second:
        return broadleaf('SummerCamphorB',
            [(0,0,0,.43),(.08,.78,.02,.32),(-.13,1.47,-.08,.3),
             (-.52,2.3,-.09,.22),(-.39,3.13,-.28,.19),(-.74,4.43,-.25,.095)],
            [(1,(.75,1.68,.09),(.94,3.25,.32),(1.29,4.31,.31),1.13),
             (3,(-1.08,2.73,.22),(-1.73,2.94,.78),(-2.02,3.5,1),1.01),
             (4,(-.91,3.74,-.79),(-1.33,4.02,-1.26),(-1.37,4.53,-1.41),1.19),
             (2,(.49,2.17,-.47),(1.49,2.72,-.82),(2.02,3.18,-1.04),.94),
             (4,(-.81,4.12,-.22),(-.72,4.61,-.09),(-.34,5.32,.13),1.34)],
            BARK,[CAMPHOR,SHADE,CAMPHOR],'fork')
    return broadleaf('SummerCamphorA',
        [(0,0,0,.51),(-.1,.69,.06,.37),(.11,1.49,.09,.34),(.07,2.1,.07,.3),
         (.44,2.88,.04,.205),(.3,3.67,-.23,.15),(.61,4.52,-.13,.09)],
        [(2,(-.67,2.45,.26),(-1.79,2.77,.47),(-2.24,3.42,.95),1.22),
         (3,(.83,2.44,.34),(1.98,2.79,.55),(2.38,3.57,.72),1.19),
         (4,(.96,3.24,-.81),(1.19,3.72,-1.55),(1.61,4.22,-1.69),1.34),
         (3,(-.53,3.26,-.51),(-1.51,3.7,-.83),(-1.69,4.53,-.91),1.33),
         (5,(.48,4.32,.05),(.14,4.75,.16),(.13,5.23,.43),1.64)],
        BARK,[CAMPHOR,SHADE,CAMPHOR,SHADE,CAMPHOR],'spreading')


def sakura():
    return broadleaf('WeepingSakura',
        [(0,0,0,.43),(.11,.57,-.04,.36),(-.22,1.4,.08,.29),(-.42,2.1,.13,.25),
         (-.08,2.91,.08,.18),(.51,3.68,-.04,.144),(.49,4.59,.12,.083)],
        [(2,(-.74,2.02,.33),(-1.98,2.51,.58),(-2.39,3.24,.93),1.12),
         (3,(.13,2.49,.38),(1.55,2.72,.85),(2.11,3.64,1.22),1.17),
         (4,(-.94,3.53,-.22),(-1.35,4.39,-.51),(-1.94,4.58,-.39),1.26),
         (5,(1.17,4.16,-.5),(1.78,4.29,-1.33),(1.97,4.66,-1.61),1.27),
         (5,(.48,4.35,.03),(.02,4.79,-.06),(-.08,5.33,.27),1.48)],
        CHERRY,[BLUSH,SAKURA,SAKURA],'blossom')


def maple():
    return broadleaf('AutumnMaple',
        [(0,0,0,.36),(.05,.51,-.07,.28),(-.34,1.68,.1,.24),(-.29,2.42,.12,.208),
         (.19,3.27,.09,.158),(.04,4.34,-.07,.113),(-.58,4.83,-.05,.06)],
        [(2,(-.58,2.1,.32),(-1.76,2.28,.57),(-2.4,2.68,.79),1.19),
         (3,(.49,2.53,.42),(1.19,3.06,1.17),(1.49,3.45,1.52),1.34),
         (3,(-.77,3.19,-.31),(-1.34,3.37,-.72),(-1.68,3.8,-1.03),1.31),
         (4,(1.19,3.66,-.33),(1.74,4.31,-.38),(2.05,4.54,-.61),1.12),
         (5,(-.29,4.72,.12),(-.78,4.89,.18),(-.82,5.13,.27),1.52)],
        CHERRY,[CRIMSON,CRIMSON,FIRE],'palm')


def ginkgo():
    return broadleaf('GoldenGinkgo',
        [(0,0,0,.41),(-.05,.83,.05,.31),(.07,1.84,.04,.26),(.02,2.69,.04,.22),
         (-.15,3.68,-.02,.19),(.05,4.37,-.03,.14),(.01,5.61,.05,.069)],
        [(2,(-.74,2.62,.39),(-1.32,2.84,.62),(-1.56,3.43,.76),.98),
         (2,(.54,2.62,-.21),(1.15,3.06,-.44),(1.58,3.73,-.55),1.08),
         (3,(-.46,3.41,-.77),(-1.06,4.03,-1.07),(-1.03,4.65,-1.23),1.04),
         (4,(.41,4.02,.57),(.77,4.57,1.08),(.88,4.89,1.24),1.04),
         (5,(.06,4.92,-.07),(-.17,5.4,-.11),(-.24,5.82,-.14),1.1)],
        BARK,[OCHRE,GOLDEN,GOLDEN],'fan')


def pine():
    return broadleaf('CoastalPine',
        [(0,0,0,.43),(-.12,.62,.02,.33),(.35,1.28,.05,.294),(.53,2.02,-.14,.25),
         (1.32,2.38,-.13,.202),(1.74,3.22,.04,.15),(2.63,3.61,-.25,.083)],
        [(2,(-.31,1.72,.13),(-1.17,1.75,.21),(-1.42,2.07,.5),.81),
         (3,(.91,2.13,.57),(1.87,1.89,1),(2.56,2.28,1.08),1.08),
         (4,(1.93,2.49,-.52),(2.92,2.6,-1.13),(3.4,2.94,-1.26),.93),
         (4,(.99,3.11,.24),(.44,3.32,.55),(.17,3.61,.69),.98),
         (5,(2.38,3.43,-.21),(2.79,3.97,-.01),(3.12,4.21,-.07),1.32)],
        REDWOOD,[NEEDLE,SHADE,NEEDLE],'wind')


def cedar():
    plant = Plant('SugiCedar')
    trunk(plant,[(0,0,0,.39),(-.03,1,.01,.31),(.04,2.62,0,.255),(.02,4.6,0,.19),
                 (-.04,6.8,.05,.14),(.05,8.42,.03,.087),(.02,9.32,0,.016)],REDWOOD)
    for j in range(18):
        a = j*2.402+.21*sin(4*j)
        length = (1.87-1.23*(j/17)**1.65)*(.98+.091*sin(j*4))
        start = V((0,3.03+.32*j+.11*cos(4*j),0))
        d = radial(a)
        joint = start+length*d*.45-UP*.19
        end = joint+length*d*.47+UP*(.09+.063*cos(j))
        limb(plant,[start,joint,end],.086,REDWOOD,4)
        # Long backs sweep down to the eaves, the leading sprays turn up.
        h = .37+.126*length
        crown(plant,joint+UP*.21,(length*.86,h,length*.71),NEEDLE if j%3 else SHADE,
              j+.6,18,4,a,-.54,.08*sin(j),fan=.22,bow=.29,
              fringe=2 if j%2==0 else 1,kind='cedar',reach=.22*length)
    for j,(y,span,h) in enumerate(((8.64,.83,.6),(9.12,.62,.51),(9.53,.36,.49))):
        crown(plant,(.03,y,0),(span,h,.86*span),SHADE,1.27+j,18,4,2.39*j,-.21,
              fan=.19,bow=.45,fringe=1,kind='cedar',reach=.18)
    return plant


def bamboo_leaf(plant, p, end, width, ramp, normal):
    """A supple lanceolate leaf, rolled slightly about its long axis."""
    v = end-p
    w = normal.cross(v).normalized()
    pts, cols, normals = [], [], []
    for t,r in ((0,0),(.22,.76),(.48,1),(.76,.65),(1,0)):
        center = p+v*t+UP*(.235*sin(pi*t))
        tangent = v+UP*(.235*pi*cos(pi*t))
        for side in ((-1,1) if r else (0,)):
            pts.append(center+w*(width*r*side))
            cols.append(shade(ramp,.17+.72*t+.084*side))
            normals.append(tangent.cross(w).normalized()+w*(.17*side))
    plant.add(pts,[(0,1,2),(1,3,4,2),(3,5,6,4),(5,7,6)],cols,leaf=normals)


def bamboo():
    plant = Plant('BambooClump')
    cane = [('315735','76a141','cddb75'),('28533d','5c953b','c2cf68'),('3d6444','8cad43','d8df74')]
    for i,(x,z,dx,dz,h) in enumerate([(-.46,.1,-1.06,.17,6.68),(.03,-.29,.43,-.64,8.33),
            (.39,.23,.86,.41,6.97),(-.22,-.49,-.48,-.93,7.56),(.53,-.19,1.18,-.62,6.25),
            (.09,.31,-.22,.73,7.82),(-.39,.34,-1,.82,5.87),(.18,-.04,.54,.18,5.32)]):
        def at(t):
            return V((x+dx*max(0,t)**1.5,t*h,z+dz*t+.083*sin(pi*t)))
        ramp = cane[i%3]
        count = 5 if h>7 else 4
        profile = [(-.55/h,.88,.16),(0,1,.39)]
        knots = [k/(count+1) for k in range(1,count+1)]
        for t in knots:
            profile.extend([(t-.008,1,.17),(t,1.29,.86),(t+.007,1.05,.52)])
        profile.append((1,.71,.67))
        pts,cols = [],[]
        for t,r,light in profile:
            for j in range(5):
                a = tau*j/5+i
                pts.append(at(t)+radial(a)*(.075+.015*sin(i*4)-.029*t)*r)
                cols.append(shade(ramp,light-.21*cos(a)+.103*sin(a)))
        plant.add(pts,rings(5,len(profile)),cols,4)
        for k,t in enumerate(knots[-2:]+[1.]):
            a = 2.71*k+i*2.21+.21
            p = at(t)
            tip = p+radial(a)*(.71+.17*sin(3.83*k+i))+UP*.33
            limb(plant,[p,tip],.033,ramp,3)
            for j in range(8):
                side = (-1)**j
                base = p.lerp(tip,.18+.115*j)
                d = radial(a+side*(1.32-.20*j))
                dst = base+d*(1.01+.219*sin(3.7*j+i+k))+UP*(.31-.145*j+.15*cos(i+j))
                bamboo_leaf(plant,base,dst,.12+.033*sin(j+k),(JADE,LEAF,GREEN)[(i+j+k)%3],
                            (UP+radial(a+pi/2)*(1.25*side)).normalized())
    return plant


def flower(plant, p, normal, r, count, color, eye, angle, *, globe=None):
    """A little cupped corolla with a contrasting throat and scalloped petals."""
    normal = normal.normalized()
    u = normal.cross(Z if abs(normal.z)<.92 else X).normalized()
    w = normal.cross(u)
    profile = ((-.5,.38),(-.29,.93),(0,1),(.29,.91))
    if globe is not None:
        profile = ((-.5,.42),(-.34,.78),(-.21,.96),(.012,1),(.23,.957),(.34,.77))
    pts, cols, normals = [p], [linear(eye)], [normal]
    for i in range(count):
        for t, size in profile:
            a = (i+t)*tau/count + angle
            ray = u*cos(a)+w*sin(a)
            cup = .14*size+.038*sin(i+angle)
            q = p + r*size*ray
            outward = (q-globe).normalized() if globe is not None else normal
            pts.append(q+normal*(r*size*cup))
            cols.append(shade(color, .14+.79*size+.073*sin(i*3+angle)))
            normals.append(outward-ray*(.23*size))
    n = len(profile)*count
    plant.add(pts,[(0,j+1,(j+1)%n+1) for j in range(n)],cols,tile=3,dome=normals)


def shrub():
    plant = Plant("LushShrub")
    for i,(x,y,z,rx,ry,rz,ramp) in enumerate([
            (-.47,.34,-.12,.65,.48,.64,JADE), (.37,.39,-.28,.73,.53,.68,LEAF),
            (.56,.32,.31,.56,.37,.56,GREEN), (-.16,.34,.43,.77,.44,.58,GREEN),
            (-.11,.61,-.08,.81,.53,.74,LIME)]):
        p = V((x,y,z))
        anchors = crown(plant,p,(rx,ry,rz),ramp,i*1.31,20,5,lift=.17*cos(i),
                        fringe=6,reach=.165)
        for j,(pos,d,normal) in enumerate(anchors[::2]):
            flower(plant,pos,(normal+d*.24+UP*.43).normalized(),.059+.014*sin(i*3+j),
                   5,CREAM,'f7ab27',i+j)
    return plant


def hedge():
    plant = Plant("TeaHedge")
    # A staggered dry wall, broader at its foot. The through stones show on both sides.
    stone = [('3f5257','79847d','c1b799'), ('4d5149','998e76','d1bd97'),
             ('394d50','657976','9ba88a'), ('53544c','8a8472','c0b393')]
    outline = [(-1,-.74),(-.73,-1),(.8,-1),(1,-.78),(1,.79),(.74,1),(-.77,1),(-1,.72)]
    core = [V((x*f,y,z*f)) for y,f in ((-.38,.617),(-.09,.94),(.05,1),(.5,1))
            for x,z in ((-.732,-.434),(.732,-.434),(.732,.434),(-.732,.434))]
    plant.add(core,rings(4,4),[linear('4f5549')]*len(core),tile=2)
    for row, cuts in enumerate([[-.775,-.38,.048,.49,.775], [-.755,-.16,.31,.755]]):
        for k, (left,right) in enumerate(zip(cuts,cuts[1:])):
            pts, cols = [], []
            s = 3*row + k
            for t, scale in ((0,.85),(.15,1),(.8,1),(1,.86)):
                for j,(u,w) in enumerate(outline):
                    x = (left+right)/2 + u*scale*(right-left)*.507 + .042*(t-.5)*sin(4*s)
                    z = (.57-.039*row)*w*scale+.018*sin(j*2+s)
                    y = .243*row+.249*t+.013*sin(j+s)*min(1,row+t)
                    pts.append(V((x,y,z)))
                    cols.append(shade(stone[s%4], .15+.63*t+.15*cos(5*j+3*s)))
            plant.add(pts,rings(8,4),cols,tile=2)
    # Rounded tea plucking table. Short, nearly planar end sections allow tiling.
    section = [(0,.409),(-.42,.42),(-.594,.54),(-.655,.74),(-.585,.947),
               (-.39,1.095),(-.175,1.146),(0,1.156),(.215,1.127),(.43,1.071),
               (.604,.937),(.655,.72),(.601,.549),(.4,.423)]
    # Raise the shoots in the plucking surface itself. Each broad flush of
    # new growth shares both vertices and gradients with the older leaves.
    shoots = [(-.59+.233*i+.032*sin(i*4), side*(.23+.095*cos(4*i+side)),
               .046+.016*sin(4*i+side)) for i in range(6) for side in (-1,1)]
    def flush(x,z):
        return sum(h*exp(-((x-cx)/.175)**2-((z-cz)/.233)**2) for cx,cz,h in shoots)

    xs = (-.774,-.726,-.49,-.19,.15,.45,.727,.774)
    pts, cols, normals, faces, bands = [], [], [], [], []
    ramp = ('0e5543','38913d','82c12e','b9de48')
    # Retain the original underside, collar and fitting extents so the
    # masonry has exactly the same world positions and baked occlusion.
    for k,(z,y) in enumerate(section):
        top = 4 <= k <= 10
        steps = 4 if top else 1
        band = []
        for i in range(7*steps+1):
            j = min(i//steps,6)
            t = i/steps-j
            x = xs[j]+t*(xs[j+1]-xs[j])
            scale = .84+.16*min(1,i/steps,7-i/steps)
            noise = sin(3.6*(j+t)+2.35*k)
            q = V((x,.79+(y-.79)*scale+.023*noise,z*scale))
            light = (y-.43)*1.21+.116*noise-.09*abs(x)
            normal = V(((x/.77)**11,(y-.79)/.37,z/.65))
            if top:
                bud = flush(x,z)
                q.y = .79+(y-.79)*scale + bud + .009*sin(7*x+5*z)
                q.x -= .014926*(1-min(1,i/steps))*max(0,1-abs(z)*2)
                dx = (flush(x+.001,z)-flush(x-.001,z))*500
                dz = (flush(x,z+.001)-flush(x,z-.001))*500
                normal += V((-.72*dx,0,-.72*dz))
                light = .998*(y-.43)+2.53*bud+.033*noise-.046*abs(x)
            band.append(len(pts))
            pts.append(q)
            normals.append(normal)
            cols.append(shade(ramp,light))
        bands.append(band)
    offset = 1.207-max(p.y for p in pts)
    for band in bands[4:11]:
        for idx in band:
            pts[idx].y += offset
    for a,b in zip(bands,bands[1:]+bands[:1]):
        if len(a)==len(b):
            faces.extend((b[j],b[j+1],a[j+1],a[j]) for j in range(len(a)-1))
        else:
            # Fan out only at the two shoulders of the dense upper strip.
            lo,hi = (a,b) if len(a)<len(b) else (b,a)
            for j in range(7):
                u,v = lo[j:j+2]
                l,m,c,n,r = hi[4*j:4*j+5]
                seam = [(l,m,u),(m,c,u),(c,v,u),(c,n,v),(n,r,v)]
                faces.extend(seam if lo is a else [f[::-1] for f in seam])
    # Keep the lower end planar where the outside shoots overhang the wall.
    left = [b[0] for b in bands]
    faces.extend((tuple(reversed(left[:5]+left[10:])),tuple(reversed(left[4:11])),
                  tuple(b[-1] for b in bands)))
    plant.add(pts,faces,cols,dome=normals)
    return plant


def heart_leaf(plant, p, a, size, lift=0):
    """Paired basal lobes and a broad midrib arching down to a soft point."""
    d, side = radial(a), radial(a+pi/2)
    pts, cols, normals, faces = [], [], [], []
    for j,(t,width) in enumerate(((0,.17),(.096,.345),(.29,.412),(.51,.36),(.73,.248),(.9,.114))):
        for k in (-1,0,1):
            u = t-.071*abs(k) if not j else t
            w = k*width
            y = .25*sin(3.64*u)-.72*w*w+.2*w*sin(4*a)+lift*u-.09*u*u
            pts.append(p+size*(d*u+side*w+UP*y))
            slope = .91*cos(3.64*u)+lift-.18*u
            normals.append(UP-d*slope+side*(1.44*w-.2*sin(4*a)))
            cols.append(shade(LEAF,.28+.37*t+.09*k+(.23 if not k else 0)))
        if j:
            for b in (3*j-3,3*j-2):
                faces.append((b,b+1,b+4,b+3))
    pts.append(p+size*(d+UP*(lift-.21)))
    normals.append(UP+d*(.83-lift))
    cols.append(shade(LEAF,.8))
    faces.extend([(15,16,18),(16,17,18)])
    if plant.name=='HydrangeaBush':
        plant.add(pts,faces,cols,dome=normals)
    else:
        plant.add(pts,faces,cols,leaf=normals)


def ray_petal(plant, p, face, d, reach, width, curl, ramp):
    """Three longitudinal rails keep both edges curled around a shallow channel."""
    w = face.cross(d)
    pts, cols, normals = [p+d*.085], [shade(ramp,.04)], [face]
    faces = [(0,1,2),(0,2,3)]
    for j,(t,r) in enumerate(((.24,.69),(.53,1),(.81,.85),(.945,.44))):
        q = p+d*(.085+(reach-.085)*t)+face*(.072*t*t+curl*t**5)
        slope = (.144*t+5*curl*t**4)/(reach-.085)
        for k in (-1,0,1):
            pts.append(q+w*(width*r*k)+face*(.012*r*k*k))
            normals.append(face-d*slope-w*(.28*k))
            cols.append(shade(ramp,.11+.79*t+.085*k*k))
        if j:
            for b in (3*j-2,3*j-1):
                faces.append((b,b+3,b+4,b+1))
    pts.append(p+d*reach+face*(.072+curl))
    normals.append(face-d*((.144+5*curl)/(reach-.085)))
    cols.append(shade(ramp,1))
    plant.add(pts,faces+[(10,13,11),(11,13,12)],cols,tile=3,leaf=normals)


def sunflower():
    plant = Plant("Sunflower")
    line = [(0,0,0,.033),(-.025,.21,-.01,.032),(-.072,.44,0,.028),
            (-.056,.63,.01,.024),(.021,.79,0,.022),(.058,.96,.027,.019),(.061,1.04,.144,.017)]
    stem(plant, [(0,-.38,0,.023),*line], LEAF, 7, True)
    for j,a,size in [(1,.34,.45),(2,2.87,.44),(3,-1.18,.36),(4,-.27,.33),(5,3.69,.236)]:
        base = V(line[j][:3])
        p = base + radial(a)*(.33*size) + UP*((.26 if j<4 else .052)*size)
        stem(plant, [(*base,.014), (*p,.009)], LEAF, 4)
        heart_leaf(plant, p, a, size, -.22 if j>3 else -.08)
    p = V(line[-1][:3])
    face = V((.1,.326,1)).normalized()
    u = UP.cross(face).normalized()
    v = face.cross(u)
    for i in range(8):
        d = u*cos(i*pi/4)+v*sin(i*pi/4)
        w = face.cross(d)
        pts = [p-face*.021]+[p+d*t+w*.052*k-face*h for t,h in ((.11,.064),(.18,.069))
                              for k in (-1,1)]+[p+d*.217-face*.055]
        plant.add(pts,[(0,2,1),(1,2,4,3),(3,4,5)],
                  [shade(GREEN,t) for t in (.17,.35,.47,.68,.77,.85)],leaf=[-face]*6)
    for tier,count,ramp in [(0,11,('bd5412','f8930c','ffcd32')),
                            (1,14,('de6b0d','ffca12','fff175'))]:
        for i in range(count):
            a = tau*(i+.42*tier)/count
            d = u*cos(a)+v*sin(a)
            ray_petal(plant,p+face*(.029*tier),face,d,.305+.011*tier+.018*sin(5*a),
                      .057-.01*tier,-.032+.022*cos(3*a+tier),ramp)
    pts, cols, normals = [], [], []
    profile = [(-.054,0,'477c28'),(-.021,.113,'82702a'),(.035,.144,'aa5d21'),
               (.071,.122,'a56430'),(.098,.074,'7b4227'),(.107,0,'542e24')]
    for h,r,c in profile:
        for k in range(18 if r else 1):
            a = tau*k/18
            ray = u*cos(a)-v*sin(a)
            pts.append(p+face*h+ray*r)
            normals.append(ray*(r/.144)+face*((h-.028)/.079))
            cols.append(linear(c))
    plant.add(pts,rings(18,4,True),cols,tile=3,leaf=normals)
    # Phyllotaxis on the actual faceted cap. Small flush, warm discs instead
    # of raised cones, with deeper ochre towards the centre.
    from mathutils.bvhtree import BVHTree
    disc = BVHTree.FromPolygons(pts,rings(18,4,True))
    for i in range(33):
        a,r = 2.399963*i,.119*sqrt((i+.5)/33)
        ray = u*cos(a)+v*sin(a)
        q,normal,_,_ = disc.ray_cast(p+ray*r+face*.2,-face)
        right = normal.cross(ray).normalized()
        along = right.cross(normal)
        radius = .006+.004*r/.12
        dots = [q+normal*.0006+radius*(right*sin(b)+along*cos(b)*.81)
                for b in (tau*k/7 for k in range(7))]
        pigment = ('71361e','ad6028','dc9843')
        plant.add(dots,[tuple(range(7))],
                  [shade(pigment,.38+.29*r/.12+.16*sin(tau*k/7)) for k in range(7)],
                  tile=3,leaf=[q-p+face*.082]*7)
    return plant


def hydrangea():
    from mathutils.bvhtree import BVHTree
    plant = Plant("HydrangeaBush")
    blue = ('444696','657bcd','a3cbff')
    violet = ('594799','9278d3','dac6ff')
    pink = ('8c518e','ca85c8','ffd7ee')
    cyan = ('375a99','6eabe0','bdeffc')
    hydrangea_head(plant,(0,.32,.01),(.736,.42,.663),JADE,1.51,14,3)
    for j in range(12):
        a = tau*j/12
        start = radial(a)*.345+UP*.21
        heart_leaf(plant, start, a, .62+.087*cos(5*a), .38+.18*cos(5*a))
    for j in range(7):
        a = tau*j/7+.26
        heart_leaf(plant,radial(a)*.38+UP*.139,a,.51+.07*sin(j),.122)
    for i,(x,y,z,r,ramp) in enumerate([(-.49,.62,.09,.325,blue),(-.24,.67,-.37,.321,pink),
            (.34,.62,-.34,.328,cyan),(.49,.6,.21,.305,violet),(-.061,.62,.44,.321,cyan),
            (.02,.833,.013,.342,violet)]):
        p = V((x,y,z))
        shell = hydrangea_head(plant,p,(r,r*.93,r),ramp,1.28*i,12,3,relief=.15)
        surface = BVHTree.FromPolygons(shell,rings(12,3,True))
        # Stagger one summit and two rings of florets over the exposed half.
        axis = (radial(atan2(z,x))+UP*.78).normalized() if i<5 else UP
        u = axis.cross(X if abs(axis.x)<.9 else Z).normalized()
        w = axis.cross(u)
        for j in range(18):
            ring = 0 if not j else 1 if j<=6 else 2
            a = (j-1)*tau/(6 if ring==1 else 11)+1.31*i+.31*ring
            angle = ring*.62+.07*cos(3*j+i)
            normal = axis*cos(angle)+(u*cos(a)+w*sin(a))*sin(angle)
            pos,plane,_,_ = surface.ray_cast(p,normal)
            # A cup spans several triangles. Support its entire base on one
            # tangent plane so a high vertex can't cut through the petals.
            normal = normal.lerp(plane,.52).normalized()
            pos += normal*max((q-pos).dot(normal) for q in shell)
            tint = (ramp[1],(blue,violet,cyan,pink)[(i+j)%4][2] if j%4==2 else ramp[2])
            flower(plant,pos+normal*.002,normal,r*(.356+.029*sin(4*j+i)),
                   4,tint,'ffedae',i*1.3+j*2.4,globe=p)
    return plant


def fracture(plant, center, axes, yaw, slope, lean, seed, bed=False):
    """Intersect an icosphere with nine oblique half-spaces in its local frame.

    Along each ray d, 1/r = max(1, dot(d,n)/offset). A short quadratic
    transition rounds only the arrises. The broad cut faces stay planar.
    """
    import bmesh
    from mathutils.bvhtree import BVHTree
    bm = bmesh.new()
    bmesh.ops.create_icosphere(bm, subdivisions=4, radius=1)
    planes = [(UP,.668+.063*cos(seed)),(-UP,.71),
              ((radial(seed)+UP*.91).normalized(),.647)]
    for j,a in enumerate((.07,.92,1.97,3.24,4.03,5.25)):
        normal = radial(a+.23*sin(seed+j*4))+UP*(.18+.37*cos(seed*3+j*1.37))
        planes.append((normal.normalized(),.73+.116*sin(seed+2.4*j)))
    rx,ry,rz = axes
    for vert in bm.verts:
        d = vert.co.normalized()
        inv = 1.
        for direction,limit in planes:
            plane = direction.dot(d)/limit
            inv = max(inv,plane)+max(0,.073-abs(inv-plane))**2/(4*.073)
        u,h,v = d/inv
        local = radial(yaw)*(rx*u)+radial(yaw+pi/2)*(rz*v)
        # A shallow oblique fault pinches one side more than the other.
        joint = h+.25*u+.16*v-.12*sin(seed)
        local *= 1-(.049+.033*cos(seed+2*v))*exp(-65*joint*joint)
        rise = h*ry+slope[0]*local.x+slope[1]*local.z
        local += radial(lean[0])*(lean[1]*h)
        if bed and rise<0:
            # Carry the buried foot into the hillside, even on a 32° slope.
            local *= 1-.54*min(1,-rise/.62)**2
            rise = h*ry+min(1,max(0,1+2*h))*(rise-h*ry)
        vert.co = V(center)+local+UP*rise
    bm.normal_update()
    # Collapse redundant samples on the cut planes before triangulation.
    bmesh.ops.dissolve_limit(bm,angle_limit=.092,verts=list(bm.verts),edges=list(bm.edges))
    bmesh.ops.triangulate(bm,faces=list(bm.faces))
    bm.verts.index_update()
    bm.normal_update()
    ramp = ('555856','8f8879','cfc4ad') if plant.name=='MossRock' else ('414c4e','807e72','c4b597')
    pts,cols = [],[]
    for vert in bm.verts:
        p = vert.co.copy()
        normal = vert.normal
        strata = sin(4*p.x+3*p.z+seed)+.65*cos(8*p.y-3*p.z)
        value = .43+.31*normal.y-.063*normal.x+.066*strata+.055*cos(seed)
        value += .24*max(-1,min(1,(p.y-center[1])/ry))
        value -= .124*exp(-35*((p.y-center[1])/ry+.19*p.x-.12*p.z)**2)
        if plant.name=='LayeredCliffRock':
            value += .062*(p.y-1)+.059*sin(18*(p.y+.17*p.x-.09*p.z))
        pts.append(p)
        cols.append(shade(ramp,value))
    faces = [tuple(v.index for v in f.verts) for f in bm.faces]
    normals = [v.normal.copy() for v in bm.verts]
    bm.free()
    start = len(plant.pts)
    plant.add(pts,faces,cols,tile=2)
    return start,normals,BVHTree.FromPolygons(pts,faces,all_triangles=True)


def moss_seams(plant, blocks):
    """Wash the stone itself where two walls face each other or meet the soil."""
    radius = .145 if plant.name=='MossRock' else .23
    damp = []
    for start,normals,own in blocks:
        for i,n in enumerate(normals,start):
            p = plant.pts[i]
            foot = .56*exp(-(p.y/radius)**2)
            seam = 0.
            for _,_,other in blocks:
                if other is own:
                    continue
                # Close, opposing walls retain moisture. Parallel shoulders
                # and exposed summits keep their original stone pigment.
                _,wall,_,gap = other.find_nearest(p,2*radius)
                if wall is not None:
                    facing = min(1,max(0,.74-n.dot(wall)))
                    seam = max(seam,facing*exp(-(gap/radius)**2))
            wet = max(foot,.88*seam)*(.91+.09*sin(6*p.x-4*p.z+2*p.y))
            damp.append(wet)
            moss = shade(('5a6b4c','687854'),.5+.5*n.y)
            plant.colors[i] = tuple(a+(b-a)*wet for a,b in zip(plant.colors[i],moss))

    # The densest moss takes the leaf grain on the original facets. No
    # overlay, added thickness or change to the fracture silhouette.
    for i,face in enumerate(plant.faces):
        if min(damp[j] for j in face)>.47 and max(plant.pts[j].y for j in face)>0:
            plant.studies[i] = 5


def rock():
    plant = Plant('MossRock')
    moss_seams(plant,[
        fracture(plant,(-.21,.16,-.115),(1.01,1.04,.88),-.29,(-.29,.081),(.36,-.16),.45),
        fracture(plant,(.532,.117,.122),(.552,.791,.687),.36,(-.44,.12),(.27,-.158),2.31),
        fracture(plant,(-.05,.03,.63),(.604,.397,.36),.18,(.24,-.31),(1.6,-.07),4.84),
    ])
    return plant


def rootball(plant,rx,rz):
    pts,cols = [],[]
    for y,r,t in [(-.38,.62,0),(-.13,.91,.2),(.04,1,.46),(.26,.87,.77),(.4,.56,.72)]:
        for i in range(14):
            a = tau*i/14
            f = 1+.07*cos(4*a+.3)+.08*sin(3*a)
            pts.append(V((rx*r*f*cos(a), y, rz*r*f*sin(a))))
            cols.append(shade(('253932','4d5033','567331','7c9d3c'),t+.1*sin(6*a)))
    plant.add(pts,rings(14,5),cols,leaf=[V((x/rx,y/.39,z/rz)) for x,y,z in pts])


def cliff():
    """A broad submerged plinth, a dipping ledge and a split double summit."""
    plant = Plant('LayeredCliffRock')
    moss_seams(plant,[
        fracture(plant,(0,.014,0),(2.32,.91,1.78),.19,(-.099,.071),(.27,.026),.83,bed=True),
        fracture(plant,(.103,.722,-.021),(2.16,.781,1.63),-.11,(-.224,.093),(.35,-.17),2.96),
        fracture(plant,(-.633,1.46,-.207),(1.307,1.212,1.364),.29,(-.36,.149),(.21,-.3),4.32),
        fracture(plant,(.87,1.069,.127),(1.03,.93,1.079),-.24,(-.287,.26),(2.95,.21),1.77),
    ])
    return plant


def meadow():
    """Eleven leaning two-sided ribbons, three little daisies, one draw."""
    plant = Plant('MeadowGrass')
    for i in range(11):
        a = i*2.39996
        out, across = radial(a), radial(a+pi/2)
        height = .29+.086*sin(i*7)+.056*cos(a*2)
        bend = .21+.13*cos(i*4.1)
        origin = out*(.072+.031*sin(i*3))
        width = .021+.012*(1+sin(3.1*i+.8))
        colors, pts = [], []
        for t, w in ((0,.52),(.43,1),(.77,.62),(1,0)):
            center = origin+out*(bend*t*t)+UP*(-.09+(height+.09)*(1.52*t-.52*t*t))
            for side in ((-1,1) if w else (0,)):
                pts.append(center+across*(width*w*side+.038*t*t*sin(i)))
                colors.append(shade((JADE, LEAF, LIME)[i % 3], .12+.8*t+.058*side))
        plant.add(pts, [(0,1,3,2),(2,3,5,4),(4,5,6)], colors)
    for j, a in enumerate((.18, 2.29, 4.62)):
        out, across = radial(a), radial(a+pi/2)
        head = out*(.14+.041*j)+UP*(.41,.51,.333)[j]
        verts = [p+across*.009*s for p in (out*.06-UP*.068, head*.56-out*.04, head) for s in (-1,1)]
        plant.add(verts, [(0,1,3,2),(2,3,5,4)], [shade(LEAF, i/6) for i in range(6)])
        axis = (out*.42+UP+Z*.62).normalized()
        u = axis.cross(X).normalized()
        v = axis.cross(u)
        rim = [head+.025*(u*cos(t)+v*sin(t)) for t in (k*tau/6 for k in range(6))]
        plant.add([head+axis*.018]+rim, [(0,k+1,(k+1)%6+1) for k in range(6)],
                  [linear('fff494')]+[linear('eb9625')]*6)
        for k in range(6):
            t = k*tau/6+j*.22
            ray, edge = u*cos(t)+v*sin(t), v*cos(t)-u*sin(t)
            p = head+ray*.048+axis*.009
            end = head+ray*(.07+.009*sin(4*k+j))+axis*.021
            plant.add([head+ray*.011,p-edge*.023,end-edge*.013,end+edge*.013,p+edge*.023],
                      [(0,1,4),(1,2,3,4)], [linear('ffda6b')]+[linear('fffef0' if j != 2 else 'fff39b')]*4)
    return plant


def strip(plant, rails, ramp, *, tile=5, camber=None, dome=False):
    """Sweep (center, half span, shading normal, wash) rails into one leaf.
    A raised interior vertex on a broad span gives it a convex cross section.
    Narrower sections carry the same roll in their interpolated normals."""
    pts, cols, normals, faces = [], [], [], []
    for j,(p,w,n,light) in enumerate(rails):
        left = len(pts)
        for sign in ((-1,1) if w.length_squared else (0,)):
            pts.append(p+w*sign)
            cols.append(shade(ramp,light+.041*sign))
            normals.append(n+w.normalized()*(sign*.19))
        right = len(pts)-1
        if j:
            if a==b:
                faces.append((a,right,left))
            elif left==right:
                faces.append((a,b,left))
            elif j==camber:
                q,v,m,f = rails[j-1]
                mid = len(pts)
                pts.append((p+q)*.5+(n+m).normalized()*(.083*(v.length+w.length)))
                cols.append(shade(ramp,(light+f)*.5+.064))
                normals.append(m+n)
                faces.extend(((a,b,mid),(b,right,mid),(right,left,mid),(left,a,mid)))
            else:
                faces.append((a,b,right,left))
        a,b = left,right
    if dome:
        plant.add(pts,faces,cols,tile,dome=normals)
    else:
        plant.add(pts,faces,cols,tile,leaf=normals)


def blade(plant, base, d, reach, rise, fall, width, roll, ramp, segments=5):
    """Sample a quadratic arch more densely where its tangent turns fastest."""
    depth = DEPTH[plant.name]
    start = base-UP*depth
    end = base+d*reach+UP*(rise-fall)
    # The control point sets the height of the apex, independent of droop.
    control = base+d*(.087*reach)+UP*(rise+sqrt(fall*(rise+depth)))
    u,v = control-start,end-control
    rails = []
    # Split the angle as well as time so a strongly recurved tip never
    # inherits the entire turn of the arch in its last two triangles.
    alpha,beta = (atan2(r.dot(d),r.y) for r in (u,v))
    for j in range(segments+1):
        f = j/segments
        a = alpha+(beta-alpha)*f
        ray = d*cos(a)-UP*sin(a)
        t = f if j in (0,segments) else .2*f+.8*u.dot(ray)/(u-v).dot(ray)
        p = start*(1-t)**2+control*(2*t*(1-t))+end*t*t
        tangent = u.lerp(v,t).normalized()
        side = d.cross(UP)
        twist = roll*(.87+.13*t)+.11*sin(pi*t)
        w = side*cos(twist)+tangent.cross(side)*sin(twist)
        normal = w.cross(tangent).lerp(UP,.38-.18*t).normalized()
        r = width*(1-t**2.45)*(.88+.31*sin(pi*t)) if 0<j<segments else 0
        rails.append((p,w*r,normal,.045+.908*t**.82))
    strip(plant,rails,ramp,camber=3 if plant.name=='GrassTuftSoft' else None,dome=True)


def stalk(plant, base, head, d, width, bend, ramp):
    """Two narrow crossed rushes stay visible from every viewing direction."""
    for sign in (-1,1):
        w = (d*sign+d.cross(UP)).normalized()
        rails = []
        for t in ((0,.53,1) if bend else (0,1)):
            p = base.lerp(head,t)-d*(4*bend*t*(1-t))
            tangent = head-base-d*(4*bend*(1-2*t))
            normal = w.cross(tangent).normalized().lerp(UP,.22)
            rails.append((p,w*(width*(1-.37*t)),normal,.15+.53*t))
        strip(plant,rails,ramp)


def seed_head(plant, origin, axis, radius, n, ramp, *, rush=False, phase=0):
    """Closed, inclined inflorescences with two staggered rings and round caps."""
    up = axis.normalized()
    u = up.cross(Z).normalized()
    w = u.cross(up)
    if rush:
        profile = ((.088,1,.21),(.916,.96,.73))
    else:
        profile = ((.33,.97,.38),(.64,.84,.78))
    pts,cols,normals = [origin],[shade(ramp,.04)],[-up]
    for j,(t,r,light) in enumerate(profile):
        for k in range(n):
            a = tau*(k+(.09 if rush else .48)*j)/n+phase
            out = u*cos(a)+w*sin(a)
            pts.append(origin+axis*t+out*(radius*r))
            slope = (.34 if rush else .19)*(2*j-1)
            normals.append(out+up*slope)
            cols.append(shade(ramp,light+.08*sin(a*3+phase)-.074*out.x))
    pts.append(origin+axis)
    normals.append(up)
    cols.append(shade(ramp,1))
    plant.add(pts,rings(n,2,True),cols,5 if rush else 3,leaf=normals)


def frond(plant, angle, span, rise, tilt, ramp):
    """Five opposite pinna pairs along a shared, hanging midrib.
    Each pair spans one interval of the rachis. Scallop the two margins
    directly, leaving no free-standing shaft or extra paper underneath."""
    d,w = radial(angle),radial(angle+pi/2)
    def curve(t,b):
        # An inverted catenary, with a shallow transverse vault and twist.
        s = 2.62*(t-.615)
        y = rise*(1-(cosh(s)-1)/(cosh(2.62*.615)-1))-.016
        return d*(.022+span*t)+w*b+UP*(y+tilt*b-1.95*b*b)
    def normal(t,b):
        dy = -2.62*rise*sinh(2.62*(t-.615))/(cosh(2.62*.615)-1)
        return (UP-d*(dy/span)-w*(tilt-3.9*b)).normalized().lerp(UP,.28)
    pts,cols,normals,faces = [],[],[],[]
    def point(t,b,light):
        pts.append(curve(t,b))
        cols.append(shade(ramp,light))
        normals.append(normal(t,b))
        return len(pts)-1
    knots = (0,.21,.397,.567,.72,.855)
    spine = [point(t,0,.38+.59*t) for t in knots]
    for j,(a,b) in enumerate(zip(knots,knots[1:])):
        for sign in (-1,1):
            size = span*(.125,.227,.234,.185,.126)[j]*(1+.075*sign*cos(j+angle))
            # Sweep the pinna forward. The high shoulder and the rolled end
            # are lit by the same continuous field as its mate across the rib.
            l = .17+.51*b+.033*sign
            ids = [point(a+(b-a)*f,size*sign*r,l+c) for f,r,c in
                   ((.67,.81,.068),(1.09,1,.21),(1.37,.81,.15))]
            m,n,o = ids
            tris = [(spine[j],m,spine[j+1]),(m,n,spine[j+1]),(n,o,spine[j+1])]
            faces.extend(tris if sign>0 else [tri[::-1] for tri in tris])
    tip = point(1.07,0,.96)
    for sign in (-1,1):
        edge = point(.968,sign*span*.054,.84)
        faces.append((spine[-1],edge,tip) if sign>0 else (spine[-1],tip,edge))
    plant.add(pts,faces,cols,leaf=normals)


def silvergrass(plant, base, d, length, phase):
    """Four offset silk sprays curl out of a common spindle in different planes."""
    side = d.cross(UP)
    ramp = ('ae793b','e5b869','f8e8bc','fffef4')
    for k in range(4):
        a = phase+tau*k/4+.096*sin(k+phase)
        extent = (1,.855,.912,.732)[k]
        spread = (.041,.077,.079,.067)[k]
        rails = []
        spans = 4 if k else 5
        for j in range(spans+1):
            f = j/spans
            t = extent*f
            center = base+length*(d*(.39*t+.47*t*t)+UP*(1.28*t-.74*t*t))
            tangent = (d*(.39+.94*t)+UP*(1.28-1.48*t)).normalized()
            arch = side.cross(tangent)
            radial_dir = arch*cos(a)+side*sin(a)
            p = center+radial_dir*(spread*f*(1.72-.78*f))
            w = tangent.cross(radial_dir)+radial_dir*(.17*sin(pi*f+phase))
            # The four lobes share an ellipsoidal lighting envelope, while
            # alternating widths and lengths keep their flyaway tips visible.
            n = (radial_dir+tangent*((t-.39)*.93)).normalized().lerp(UP,.4)
            width = (.004*(1-f)+.016*sin(pi*f)**1.25)*(1-.09*cos(phase+k)) if j<spans else 0
            rails.append((p,w*width,n,.32+.68*f+.064*cos(a)))
        strip(plant,rails,ramp,tile=3)


def grasses(name):
    plant = Plant(name)
    summer = name=='GrassTuftSoft'
    beach = name=='DuneGrass'
    reed = name=='WatersideReeds'
    depth = DEPTH[name]
    palette = {'GrassTuftSoft':('205d3e','66a43b','c7de61'),
               'DuneGrass':('426858','8ea778','efd794'),
               'WatersideReeds':('15483f','308565','a4c954'),
               'SusukiPlume':('556332','a39b45','f8d882')}[name]
    # Azimuth, reach, apex height, fall, half-width, axial roll. Alternate
    # short outer leaves with taller inner blades and leave air between tips.
    if summer:
        leaves = [(.27,.297,.179,.071,.031,.63),(2.68,.252,.229,.051,.032,-.53),
                  (3.98,.148,.365,.003,.021,.14),(.94,.206,.154,.061,.028,1.32),
                  (5.77,.246,.305,.032,.028,.48),(3.28,.205,.29,.025,.026,-.69),
                  (2.33,.228,.137,.052,.026,-1.14),(.58,.217,.262,.021,.024,1.09)]
    elif beach:
        leaves = [(-.24,.57,.256,.117,.031,.63),(-.86,.297,.29,.059,.024,.44),
                  (.67,.466,.258,.101,.028,1.23),(.12,.436,.346,.054,.032,.97),
                  (-.44,.388,.359,.045,.024,.65),(.93,.308,.181,.061,.025,1.37)]
    elif reed:
        leaves = [(-.18,.346,.539,.063,.032,.51),(3.26,.297,.607,.056,.031,-.38),
                  (.71,.31,.417,.055,.03,1.28),(5.14,.19,.674,.022,.022,.18)]
    else:
        leaves = [(.18,.509,.35,.147,.026,.71),(3.52,.362,.433,.126,.028,-.59),
                  (-.82,.368,.537,.082,.032,.26),(1.02,.376,.29,.112,.024,1.22),
                  (2.67,.24,.568,.049,.025,-1.06),(.62,.419,.479,.104,.029,1.06),
                  (4.11,.269,.594,.04,.022,-.41)]
    for i,(a,reach,h,drop,width,roll) in enumerate(leaves):
        base = radial(2.4*i+.53)*(depth*(.36+.21*sin(3.7*i)))
        blade(plant,base,radial(a),reach,h,drop,width,roll,palette,5 if reed else 6)
    if summer:
        return plant
    for j in range(2 if reed or beach else 3):
        d = radial((-.26,.26,-.05)[j])
        base = V(((-.101,.093,-.014)[j],-depth,(-.041,.028,.078)[j]))
        h = (.609,.706)[j] if reed else (.436,.49)[j] if beach else (.685,.768,.492)[j]
        lean = (.24,.36)[j] if beach else (.015,.095)[j] if reed else (.022,.337,.052)[j]
        head = base+UP*(h+depth)+d*lean
        stalk(plant,base,head,d,.009 if reed else .007,0 if reed else .04,palette)
        if reed:
            seed_head(plant,head-UP*.01,(UP+d*(.046+.07*j))*(.171+.017*j),
                      .029,6,('573126','965431','d89b5a'),rush=True,phase=j)
        elif beach:
            seed_head(plant,head-(d+UP)*.011,(d*(.69+.084*j)+UP*(.81-.16*j))*.222,
                      .026,7,('8d572a','d19940','ffe9a0'),phase=j)
        else:
            silvergrass(plant,head,d,.347+.033*cos(3*j),(.47,.63,.52)[j])
    if reed:
        frond(plant,.09,.49,.248,-.35,('14564a','389357','acd955'))
        frond(plant,2.97,.46,.265,.34,('104737','4b9950','c2db5e'))
        frond(plant,1.43,.371,.17,-.08,JADE)
    return plant


def clover_head(plant, base, r, phase):
    """A globe of cream florets. Spend more vertices at the equator than
    near the poles, with small alternating rises in the upper calyx."""
    ramp = ('ab793b','dbb97c','fff0c7','fffff5')
    pts,cols,normals,faces = [],[],[],[]
    center = base+UP*r*.94
    belts = []
    for j,(h,n) in enumerate(((-1,1),(-.68,5),(0,8),(.68,5),(1,1))):
        belt = []
        for i in range(n):
            a = tau*i/n+phase+.27*j
            petal = .046*sin(3*a+j) if n>1 else 0
            ray = radial(a)*sqrt(1-h*h)+UP*h
            belt.append(len(pts))
            pts.append(center+r*(ray*(1+petal)+UP*(petal-.06*h)))
            normals.append(ray+UP*(.12+petal))
            cols.append(shade(ramp,.54+.46*h+2.7*petal))
        belts.append(belt)
    # Advance the nearer meridian first, stitching the irregular parallels
    # without a polar seam. The two caps share the end vertices of each fan.
    for low,high in zip(belts,belts[1:]):
        m,n = len(low),len(high)
        i = j = 0
        while i<m or j<n:
            a,b = low[i%m],high[j%n]
            if j==n or (i<m and (i+.5)/m < (j+.5)/n+.27/tau):
                if m>1:
                    faces.append((a,b,low[(i+1)%m]))
                i += 1
            else:
                if n>1:
                    faces.append((a,b,high[(j+1)%n]))
                j += 1
    plant.add(pts,faces,cols,tile=3,leaf=normals)


def clover():
    plant = Plant('CloverPatch')
    # Each leaflet has two rounded lobes sharing a vein from stem to notch.
    # Triangulate each half separately to keep the notch open at every yaw.
    for j,(a,h,size) in enumerate(((.29,.069,.137),(2.5,.055,.122),(4.52,.092,.121))):
        p = radial(a)*.111+UP*h
        base = radial(a)*.066-UP*.08
        strip(plant,[(base,radial(a+1.27)*(.005 if not j else 0),UP,.15),
                     (p,radial(a+1.27)*.003,UP,.53)],JADE)
        lobe = ((.36,.348,.53),(.651,.461,.77),(.896,.395,.68),(1,.221,.73),(.967,.089,.79))
        if j==2:
            lobe = ((.44,.395,.56),(.744,.455,.77),(.974,.32,.69),(.98,.12,.78))
        for k in range(3):
            yaw = a-.51+k*tau/3+.23*sin(j*4)
            d,w = radial(yaw),radial(yaw+pi/2)
            length = size*(1+.07*cos(k+j*3))
            slope,roll = .23+.107*cos(4*k+j),.14*sin(k+j*5)
            pts,cols,normals,faces = [],[],[],[]
            def vertex(t,b,light):
                y = slope*t+.085*sin(pi*t)+roll*b-.33*b*b
                pts.append(p+length*(d*t+w*b+UP*y))
                normals.append(UP-d*(slope+.085*pi*cos(pi*t))-w*(roll-.66*b))
                cols.append(shade((LEAF,GREEN,JADE)[j],light+.045*sin(yaw)+.092*b))
            vertex(0,0,.24)
            vertex(.854,0,.82)
            for sign in (-1,1):
                prev = 0
                for t,b,light in lobe:
                    i = len(pts)
                    vertex(t,sign*b,light)
                    faces.append((prev,i,1) if sign>0 else (prev,1,i))
                    prev = i
            plant.add(pts,faces,cols,leaf=normals)
    for i,a in enumerate((1.19,3.91)):
        p = radial(a)*.099+UP*(.141+.019*i)
        base = radial(a)*.052-UP*.08
        w = radial(a+pi/2)
        strip(plant,[(base,w*.005,UP-radial(a),.27),
                     (p,w*.003,UP-radial(a),.72)],LEAF)
        clover_head(plant,p-UP*.005,.045-.005*i,i+.33)
    return plant


def litter():
    """A few rolled leaf tips among lightly cupped, notched petals."""
    plant = Plant('FallenLeaves')
    for i in range(8):
        a = 2.4*i+.41
        d = radial(a+.86*sin(i*4)+1.1)
        w = d.cross(UP)
        p = radial(a)*(.116*sqrt(i))
        petal = i in (1,2,4,5,7)
        length = (.112 if petal else .159)+.025*cos(i*2)
        width = (.042 if petal else .036)+.007*sin(3*i)
        arch = .024 if not i else .009+.006*(.5+.5*sin(5*i))
        curl = .004+.006*(.5+.5*cos(4*i))
        ramp = (('c88962','efdbae','fff2d6'),('cd8b76','f7c9b3','fff3e6'),
                ('be9062','edd5a1','fff5d8'))[i%3]
        contour = ((.23,.53),(.5,.89),(.735,1),(.921,.843),(1,.49),(.988,.215)) if petal else (
                   (.123,.42),(.294,.85),(.466,1),(.643,.886),(.797,.562),(.936,.173))
        pts,colors,normals = [],[],[]
        def vertex(t,b,light):
            bow = .009*sin(pi*t+i*.14)*t
            y = .001+arch*sin(pi*t)+curl*b*b+.003*b*sin(a)+.006*t**4
            if not t:
                y = -.04 if not i else -.001
            pts.append(p+d*(length*t)+w*(width*b+bow)+UP*y)
            colors.append(shade(ramp,light+.063*b+.05*sin(a)))
            dx = (arch*pi*cos(pi*t)+.024*t**3)/length
            dz = (2*curl*b+.003*sin(a))/width
            normals.append(UP-.49*(d*dx+w*dz))
        vertex(.51,0,.81)
        vertex(0,0,.13)
        for sign in (1,-1):
            if sign<0:
                vertex(.865 if petal else 1.045,0,.78)
            for t,b in (contour if sign>0 else reversed(contour)):
                vertex(t,sign*b*(1+.105*sign*sin(i+t*3)),.3+.61*t+.046*sin(t*7))
        faces = [(0,k,1+k%14) for k in range(1,15)]
        if not i:
            # Bend the short buried petiole into the surface before the
            # blade widens. This avoids a V-shaped cutout at ground level.
            vertex(.055,0,.26)
            faces = faces[1:-1]+[(0,15,2),(15,1,2),(0,14,15),(15,14,1)]
        plant.add(pts,faces,colors,tile=3,leaf=normals)
    return plant


TOOLS = runpy.run_path(str(Path(__file__).with_name('kit_architecture.py')))


def canopy_gaps(p,t,base):
    """Sky fraction inside a convex crown silhouette, across four side views.
    Include exposed branches in the occlusion mask. Exclude the lower stem."""
    from mathutils.bvhtree import BVHTree
    import numpy as np
    tree = BVHTree.FromPolygons(p.tolist(),t.tolist(),all_triangles=True)
    gaps = []
    for a in (0,pi/4,pi/2,3*pi/4):
        axis = radial(a)
        view = axis.cross(UP)
        u = p@np.array(axis)
        cols = np.linspace(u.min(),u.max(),96)
        rows = np.linspace(base,p[:,1].max(),64)
        hits = []
        for y in rows:
            scan = [i for i,x in enumerate(cols) if tree.ray_cast(axis*x+UP*y-view*12,view)[0] is not None]
            if scan:
                hits.append((scan[0],scan[-1],len(scan)))
        # Integrate between the two taut outlines of the silhouette.
        def envelope(sign,idx):
            hull = []
            for i,row in enumerate(hits):
                v = row[idx]*sign
                while len(hull)>1:
                    (a,b),(c,d) = hull[-2:]
                    if (d-b)*(i-c)>(v-d)*(c-a):
                        break
                    hull.pop()
                hull.append((i,v))
            return np.interp(np.arange(len(hits)),*zip(*hull))
        area = sum(envelope(1,1)+envelope(-1,0)+1)
        gaps.append(round(100*(1-sum(r[2] for r in hits)/area),2))
    return gaps


def check_glb(path):
    import numpy as np
    stats, meshes, doc = TOOLS['read_model'](path,HEIGHTS,2_800_000)
    assert len(doc['nodes'])==len(HEIGHTS) and doc['materials'][0]['doubleSided']
    assert all('translation' not in node and 'mesh' in node for node in doc['nodes'])
    budgets = {**GROUNDCOVER,'Sunflower':(750,1024),'MeadowGrass':(90,150)}
    for name,entry in stats['roots'].items():
        assert abs(entry['min'][1]+DEPTH[name])<.0001 and abs(entry['max'][1]-HEIGHTS[name])<.0001
        p,tri,c = meshes[name]
        assert entry['nodes'][name]['colors']>=24
        if name in budgets:
            low,high = budgets[name]
            assert low<=len(tri)<=high,(name,len(tri))
        if name=='TeaHedge':
            assert abs(np.ptp(p[:,0])-1.55)<.0001 and abs(np.ptp(p[:,2])-1.3)<.0001
        if name=='MossRock':
            assert abs(max(sqrt(x*x+z*z) for x,_,z in p)-1)<.0001
        buried = p[p[:,1]<=-DEPTH[name]+.0001]
        clearance = min(-y-.62487*sqrt(x*x+z*z) for x,y,z in buried)
        assert clearance>0,(name,clearance)
        entry['rootTipCoverAt32deg']=round(clearance,4)
        if DEPTH[name]==.75 or name=='BambooClump':
            assert 1500<=len(tri)<=4000,(name,len(tri))
            gaps = canopy_gaps(p,tri,HEIGHTS[name]*(.32 if name=='SugiCedar' else .418))
            entry['crownSkyPercent_0_45_90_135'] = gaps
            entry['meanCrownSkyPercent'] = round(sum(gaps)/4,2)
            print('Sky',name,gaps,entry['meanCrownSkyPercent'])
    return stats


def build(output):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    mat = bpy.data.materials.new('Pigment')
    mat.use_backface_culling = False
    mat.diffuse_color = (1,1,1,1)
    mat.roughness = .92
    for plant in (camphor(),camphor(True),sakura(),maple(),ginkgo(),cedar(),bamboo(),
                  shrub(),hedge(),sunflower(),hydrangea(),rock(),pine(),cliff(),meadow(),
                  grasses('GrassTuftSoft'),clover(),grasses('DuneGrass'),grasses('WatersideReeds'),
                  grasses('SusukiPlume'),litter()):
        if plant.name in ('LushShrub','HydrangeaBush'):
            rootball(plant,.72,.6)
        plant.finish(mat)
    runpy.run_path(str(Path(__file__).with_name('gouache_atlas.py')))['bake_scene']('flora')
    status = bpy.ops.export_scene.gltf(filepath=str(output), export_format='GLB',
        export_yup=True, export_vertex_color='ACTIVE', export_normals=True,
        export_animations=False, export_cameras=False, export_lights=False,
        export_texcoords=True, export_extras=False)
    assert 'FINISHED' in status


if __name__=='__main__':
    ground = (0,0,'aab879')
    origin = (0,0,0)
    views = [
        ('camphor',{'SummerCamphorA':origin},(.17,3.91,0),(2,1.6,10),9.86,(1920,1200),None),
        ('cedar',{'SugiCedar':origin},(0,5.84,0),(3,1.7,10),7.83,(1520,1800),None),
        ('hydrangea',{'HydrangeaBush':origin},(0,.48,0),(-3,4.6,10),2.34,(1920,1360),(0,0,'879862')),
        ('sunflower',{'Sunflower':origin},(0,.673,0),(2.7,3.8,10),1.64,(1560,1800),(0,0,'a5b882')),
        ('tuft',{'GrassTuftSoft':origin},(.02,.164,0),(1,3.7,10),.75,(1600,1180),(0,0,'9da960')),
        ('clover',{'CloverPatch':origin},(0,.09,0),(-2,8,10),.59,(1600,1200),(0,0,'82974e')),
        ('dune',{'DuneGrass':origin},(.245,.29,0),(3,5.5,10),1.18,(1600,1200),(0,0,'dbc28e')),
        ('reeds',{'WatersideReeds':origin},(.03,.415,0),(2.7,6.5,10),1.43,(1600,1320),(0,0,'749987')),
        ('susuki',{'SusukiPlume':origin},(.145,.44,0),(-1.5,4.3,10),1.54,(1600,1320),(0,0,'b9a36a')),
        ('fallen',{'FallenLeaves':origin},(0,.02,0),(1,15,10),1.02,(1600,1280),(0,0,'80874d')),
        ('tea',{'TeaHedge':origin},(0,.61,0),(4,3,10),2.28,(1600,1240),ground),
        ('collar',{'SummerCamphorA':origin},(.08,.42,0),(6,1.7,7),2.93,(1180,960),(0,.5585,'90a666')),
        ('canopy',{'SummerCamphorB':origin},(0,3.71,0),(-7,-2,8),8.4,(1200,980),None),
        ('sakura',{'WeepingSakura':origin},(0,3.16,0),(-3,1,10),10.6,(1260,1024),ground),
        ('autumn',{'AutumnMaple':(-3.59,0,0),'GoldenGinkgo':(3.4,0,-.7)},
         (0,3.1,0),(1,2.5,10),17.55,(1580,890),ground),
        ('grove',{'CoastalPine':(-6,0,1),'BambooClump':(.2,0,-1),'SugiCedar':(5.5,0,0),
                  'LayeredCliffRock':(-3,0,2.5),'MossRock':(-.85,0,2.8)},
         (0,4.46,0),(1,2,10),19.7,(1680,1080),ground),
        ('pine',{'CoastalPine':(-1.31,0,0),'LayeredCliffRock':(2.45,0,-1.4)},
         (0,2.27,0),(-4,2,10),10.4,(1390,945),ground),
        ('garden',{'LushShrub':(-3.3,0,0),'TeaHedge':(-1.28,0,0),'Sunflower':(0,0,0),
                   'HydrangeaBush':(1.57,0,0),'MossRock':(3.74,0,0)},
         (0,.55,0),(2,3.3,10),10.2,(1600,570),ground)]
    args = sys.argv[sys.argv.index('--')+1:] if '--' in sys.argv else []
    if '--review' in args:
        stats = check_glb(OUT)
    else:
        # Keep staging and Blender scratch data out of the proof directory.
        with tempfile.TemporaryDirectory() as tmp:
            stage = Path(tmp)/OUT.name
            build(stage)
            stats = check_glb(stage)
            if '--sync-hash' in args:
                manifest = Path(__file__).with_name('models.sha256.json')
                hashes = json.loads(manifest.read_bytes())
                assert hashes['flora'] == hashlib.sha256(OUT.read_bytes()).hexdigest()
                hashes['flora'] = stats['sha256']
                updated = (json.dumps(hashes,indent=2)+'\n').encode()
            OUT.parent.mkdir(parents=True, exist_ok=True)
            if stage.drive == OUT.drive:
                os.replace(stage,OUT)
            else:
                shutil.copyfile(stage,OUT)
            if '--sync-hash' in args:
                manifest.write_bytes(updated)
            assert hashlib.sha256(OUT.read_bytes()).hexdigest()==stats['sha256']
    print('PASS',OUT.name,stats['sha256'])
    if '--render' in args:
        proofs = OUT.parents[2]/'.blender-tmp'/'v22_flora'
        proofs.mkdir(parents=True,exist_ok=True)
        TOOLS['studio'](OUT,proofs,views,args)
