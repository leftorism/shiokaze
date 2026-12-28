"""Build and check flora.glb in Blender 4.5. Game metres, Y up, Z towards us.

Run with --background --factory-startup --python scripts/kit_flora.py.
Point BLENDER_USER_CONFIG, TEMP and TMP to .blender-tmp/v21_assets/flora before launch.
"""
from functools import lru_cache
import runpy
from math import cos, sin, pi, tau, atan2, sqrt
from pathlib import Path

import os
import bpy
from mathutils import Vector


OUT = Path(__file__).resolve().parents[1] / "public" / "models" / "flora.glb"
HEIGHTS = dict(SummerCamphorA=6.2, SummerCamphorB=6.2, WeepingSakura=6.0,
               AutumnMaple=5.8, GoldenGinkgo=6.5, SugiCedar=9.5, BambooClump=8.5,
               LushShrub=1.1, TeaHedge=1.2, Sunflower=1.35, HydrangeaBush=1.05,
               MossRock=1.16, CoastalPine=4.9, LayeredCliffRock=2.34, MeadowGrass=.54)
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

    def add(self, pts, faces, colors, tile=5):
        assert len(pts) == len(colors)
        k = len(self.pts)
        self.faces.extend(tuple(k+i for i in face) for face in faces)
        self.studies.extend([tile]*len(faces))
        self.pts.extend(pts)
        self.colors.extend(colors)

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
        study = mesh.attributes.new('Study', 'INT', 'FACE')
        study.data.foreach_set('value', self.studies)
        for face in mesh.polygons:
            face.use_smooth = True
        mesh.set_sharp_from_angle(angle=.78 if "Rock" in self.name else 1.22)
        if self.dome_normals:
            # Only the rounded crowns use the ellipsoid normal field. Keep
            # bark, folded leaves and petals on their original split normals.
            normals = [V(n.vector) for n in mesh.corner_normals]
            for i,loop in enumerate(mesh.loops):
                if loop.vertex_index in self.dome_normals:
                    x,y,z = self.dome_normals[loop.vertex_index]
                    normals[i] = normals[i].lerp(V((x,-z,y/sy)).normalized(),.76).normalized()
            mesh.normals_split_custom_set(normals)
        attr = mesh.color_attributes.new(name="Color", type='FLOAT_COLOR', domain='POINT')
        for v, col, (_,_,y) in zip(attr.data,self.colors,pts,strict=True):
            # Soft occlusion gradient in the damp collar and the earth below.
            f = min(1,max(0,(.35-y)/.4)) if self.name != 'MeadowGrass' else 0.
            ao = f*f*(3-2*f)*(.58+.22*min(1,max(0,-y/.55)))
            v.color = tuple(b*ao+a*(1-ao) for a,b in zip(col,linear('20352f')))
        mesh.color_attributes.active_color_index = 0
        obj = bpy.data.objects.new(self.name, mesh)
        bpy.context.scene.collection.objects.link(obj)


def crown(plant, p, radii, colors, seed, n=11, rows=3, yaw=0, lift=0, tilt=0):
    """Scalloped canopy quilt. Flat cool underside, broken rim, offset sun-facing dome."""
    rx,ry,rz = radii
    blossom = plant.name=='WeepingSakura'
    rounded = blossom or (plant.name in ('CoastalPine','AutumnMaple') and p[1]>HEIGHTS[plant.name]*.68)
    if rounded:
        ry *= 1.09 if blossom else 1.34
    along,back = radial(yaw), radial(yaw+pi/2)
    pts, cols = [],[]
    levels = {1:[(.06,1,.53)],2:[(-.32,1,.31),(.49,.82,.72)],
              3:[(-.48,.79,.13),(-.04,1,.42),(.62,.71,.77)]}[rows]
    if rounded:
        levels = ([(-.56,.79,.21),(.34,.94,.66)] if rows==2 else
                  [(-.61,.72,.15),(-.04,1,.42),(.64,.77,.79)])
    for h,r,light in [(-.91 if rounded else -.68,0,.02),*levels,(1,0,.96)]:
        for i in range(n if r else 1):
            a = tau*i/n+seed+.14*h
            fold = sin(3*a+seed)+.56*cos(5*a+seed-h)+.34*sin(7*a+2*h)
            if rounded:
                fold *= .42
            radius = r*(1+.12*fold+.044*cos(2*a+seed))
            u,v = radius*cos(a),radius*sin(a)
            x,z = u-.18*h+.09*sin(seed)*h, v+.14*h*cos(seed)
            y = h+.115*r*sin(4*a+2*seed+h)+.07*r*cos(3*a)+lift*x+tilt*z
            if rounded:
                x,z = u-.058*h,v+.041*h*cos(seed)
                y = h+.042*r*sin(4*a+2*seed+h)+lift*x+tilt*z
                plant.dome_normals[len(plant.pts)+len(pts)] = (
                    along*((u-h*lift)/rx)+back*((v-h*tilt)/rz)+UP*(h/ry))
            pts.append(V(p)+along*(x*rx)+back*(z*rz)+UP*(ry*y))
            cols.append(shade(colors,light+.114*fold*r+.128*sin(seed+x*4+v*3)-.10*u+.063*cos(7*a+seed)))
    plant.add(pts,rings(n,rows,True),cols)
    return pts


def cloud(plant, center, scale, ramp, seed, detail=(5,3), lean=0):
    return crown(plant,center,scale,ramp,seed,detail[0]*2,detail[1],lift=lean)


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
CRIMSON = ('6c2935','b83425','ee5423','ffad38')
FIRE = ('8c2a2d','e34e1e','ff8929','ffd45e')
OCHRE = ('924424','d97a13','ffbe13','fff189')
GOLDEN = ('a45414','e89914','ffdb28','fff9a1')
NEEDLE = ('102f3b','15504c','307559','7ab166')


def trunk(plant, path, ramp, count=6):
    """A single corrugated collar. The same bark continues into every rooted fold."""
    r = path[0][3]
    n = 4*count
    pts,cols = [],[]
    cap = V(path[1][:3])
    # Levels share azimuth but their ridges bend and decay individually.
    for j,(h,core,amplitude,turn) in enumerate([(-.75,.55,1.02,-.12),(-.29,.86,.77,-.113),
                    (-.04,.94,.58,-.042),(.19,.89,.33,.03),(.345,.827,.16,.087)]):
        for i in range(n):
            a = tau*i/n
            crest = (1+cos(count*a))*.5
            strength = (.84+.16*cos(3*a-.45)+.09*cos(5*a))
            bulge = crest**2*strength
            radius = min(1.07,r*(core+amplitude*bulge+.072*cos(3*a+.41*j)))
            center = cap*(max(0,h)/cap.y)
            center.y = h
            d = radial(a+turn+.088*sin(3*a+.3*j))
            p = center+radius*d
            p.y += (.048*sin(3*a+.33)+.034*cos(5*a+1))*min(1,max(0,(h+.75)*2))
            pts.append(p)
            light = .28+.22*crest+.16*d.z-.115*d.x+.063*cos(4*a+j*.39)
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


def spray(plant,p,d,ramp,length,count=3,wide=.26):
    """Loose brush tips which break the outline, each with a folded midrib."""
    for i in range(count):
        angle = d+.55*(i-(count-1)/2)
        v = radial(angle)
        end = p+(v+UP*(.24+.33*sin(4*i+d)))*length*(1+.21*cos(i*5+d))
        blade(plant,p,end,length*wide,ramp,(UP+v*.58).normalized(),length*.23)


def broadleaf(name, line, forks, bark, palette, shape):
    plant = Plant(name)
    trunk(plant,line,bark)
    pink,fan,flat = shape=='blossom',shape=='fan',shape in ('palm','wind')
    for i,(j,elbow,knee,tip,span) in enumerate(forks):
        start = V(line[j][:3])
        elbow,knee,tip = map(V,(elbow,knee,tip))
        angle = atan2(tip.z-start.z,tip.x-start.x)
        ray,side = radial(angle),radial(angle+pi/2)
        s = (-1)**i
        height = span*{'palm':.46,'wind':.485,'blossom':.565,'fan':.76,'fork':.67,'spreading':.61}[shape]
        fullness = {'palm':1.16,'wind':1.22,'blossom':1.108,'fork':1.055}.get(shape,1)
        ramp = palette[i%len(palette)]
        # The ridge of a branch crosses the gap to the next mass of foliage.
        limb(plant,[start,elbow,knee,tip],min(line[j][3]*.92,.204),bark,6)
        shell = crown(plant,tip,(span*fullness,height,span*.82*fullness),ramp,1.73*i,9 if pink else 12,3,angle,.18*s,.16)
        for j in range(3 if pink else 4):
            d = radial(1.63*j+i*.71)
            pos = max(shell,key=lambda p:(p-tip).dot(d+UP*(.49+.27*cos(j))))
            if pink:
                flower(plant,pos,(d+UP*.72).normalized(),.144+.049*sin(i+j),3,
                       ('ed8393','ffebdf'),'efa46d',j*2.36)
            else:
                spray(plant,pos-d*.072,1.63*j+i*.71,ramp,span*(.19+.049*sin(i+j)),1,.44)
        if pink:
            for k in (-1,1):
                c = tip+side*.46*k*span+UP*(.37*height)+ray*.18
                crown(plant,c,(.61*span,.72*height,.53*span),SAKURA,i+k,6,2,angle)
        for k in (-1,1):
            a = angle+k*(1.03+.22*sin(3*i))
            offset = side*k*(.79+.17*sin(i*4+k))+ray*(.32+.33*k*s)
            branch = tip+span*offset+UP*height*(.37*k*s-.51)
            origin = elbow.lerp(knee,.27 if k<0 else .84)
            joint = origin.lerp(branch,.58)-UP*(.21+.11*cos(i))
            limb(plant,[origin,joint,branch],.094 if not pink else .069,bark,4)
            shade1 = palette[(i+k)%len(palette)]
            crown(plant,branch,(span*.67*fullness,height*.72,span*.48*fullness),shade1,
                  2.64*i+k,8 if pink else 9,2,a,.34*k,-.13)
            fringe = branch+radial(a)*span*.43
            if pink:
                # Small irregular curtains of blossom follow the arc of the twig.
                curl = .63+.31*(1+sin(i*5+k*2))
                def droop(f):
                    return (fringe+radial(a)*(.48*f*(2-f)) + side*(.082*k*sin(pi*f))
                            + UP*(.08-(curl+.08)*f**1.63))
                strand = [branch]+[droop(t/3) for t in range(4)]
                limb(plant,strand,.032,bark,3)
                for t in range(4):
                    f = t/3
                    c = droop(f)+side*(.028*sin(4.3*t+i+k)) + UP*(.025*cos(3*t+i))
                    size = (.382-.181*f)*(.85+.2*cos(i+t*4.1))
                    face = (radial(a+sin(i+t)*1.13)+UP*(.36+.69*cos(4*t+i))).normalized()
                    # Lobed sprays with a second blush tone on the folded centres.
                    flower(plant,c,face,size,3,SAKURA,'eb8190',i+t*2.3)
            else:
                c = fringe+UP*(.12*s-.09)
                crown(plant,c,(span*.45*fullness,height*.55,span*.38*fullness),shade1,
                      3.3*i+k,7,2,a,.22*k)
                for u in (-1,1):
                    q = branch+radial(a+u*.83)*(.4*span)
                    if fan:
                        # Flared, notched fans in the silhouette of the maidenhair.
                        d = radial(a+.86*u)
                        w = d.cross(UP)
                        pts = [q]+[q+(d*(.38-.04*abs(m))+UP*(.41-.047*m*m-.105*(m==0))
                                     + w*.124*m)*span for m in range(-2,3)]
                        plant.add(pts,[(0,m,m+1) for m in range(1,5)],
                                  [shade(shade1,v) for v in (.34,.75,.98,.82,.97,.7)])
                    else:
                        spray(plant,q,a+u*.83,shade1,span*(.54 if flat else .43))
        # Perched tufts sit on the lit shoulder rather than on the axis.
        if not pink:
            tuft = tip+side*(.31*span)+UP*height*.57-ray*.19
            crown(plant,tuft,(span*.54,height*.61,span*.46),ramp,2.34*i,8,2,angle)
            spray(plant,tip+ray*.78*span,angle,ramp,span*.41,4)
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
            BARK,[GREEN,JADE,GREEN],'fork')
    return broadleaf('SummerCamphorA',
        [(0,0,0,.51),(-.1,.69,.06,.37),(.11,1.49,.09,.34),(.07,2.1,.07,.3),
         (.44,2.88,.04,.205),(.3,3.67,-.23,.15),(.61,4.52,-.13,.09)],
        [(2,(-.67,2.45,.26),(-1.79,2.77,.47),(-2.24,3.42,.95),1.22),
         (3,(.83,2.44,.34),(1.98,2.79,.55),(2.38,3.57,.72),1.19),
         (4,(.96,3.24,-.81),(1.19,3.72,-1.55),(1.61,4.22,-1.69),1.34),
         (3,(-.53,3.26,-.51),(-1.51,3.7,-.83),(-1.69,4.53,-.91),1.33),
         (5,(.48,4.32,.05),(.14,4.75,.16),(.13,5.23,.43),1.64)],
        BARK,[GREEN,JADE,GREEN,GREEN,LIME],'spreading')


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
        REDWOOD,[NEEDLE,JADE,NEEDLE],'wind')


def cedar():
    plant = Plant('SugiCedar')
    trunk(plant,[(0,0,0,.39),(-.03,1,.01,.31),(.04,2.62,0,.255),(.02,4.6,0,.19),
                 (-.04,6.8,.05,.14),(.05,8.42,.03,.087),(.02,9.32,0,.016)],REDWOOD,5)
    for j in range(19):
        a = j*2.402+.22*sin(4*j)
        length = (1.86-1.08*(j/18)**1.62)*(.92+.12*sin(j*4))
        start = V((0,3.1+.305*j+.12*cos(4*j),0))
        d = radial(a)
        joint = start+length*d*.58-UP*.235
        end = joint+length*d*.42+UP*(.21+.081*cos(j))
        limb(plant,[start,joint,end],.086,REDWOOD,4)
        colors = NEEDLE if j%3 else JADE
        crown(plant,joint+UP*.21,(length*.74,.48,length*.45),colors,j,9,2,a,-.56)
        for k in (-1,1):
            p = joint+d*length*.21+radial(a+k*1.46)*length*.28
            crown(plant,p,(length*.44,.282,length*.21),colors,j+k,6,1,a+.54*k,-.59)
            spray(plant,p,a+k*.57,colors,length*.49,2,.19)
    crown(plant,(.03,8.76,0),(.58,1.08,.53),JADE,.77,10,3)
    return plant


def blade(plant, p, end, width, ramp, normal=UP, arc=.05):
    """A tapering leaf with a folded midrib and two swept shoulders."""
    p, end = V(p), V(end)
    v = end-p
    w = v.cross(normal).normalized()*width
    center = p + .45*v + normal*arc
    pts = [p, center-w, center+normal*(width*.44), center+w, end]
    plant.add(pts, [(0,2,1), (0,3,2), (1,2,4), (2,3,4)],
              [shade(ramp,t) for t in (.18,.51,.85,.35,.94)])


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
                blade(plant,base,dst,.135+.041*sin(j+k),(JADE,LEAF,GREEN)[(i+j+k)%3],
                      (UP+radial(a+pi/2)*(1.25*side)).normalized(),.22)
    return plant


def flower(plant, p, normal, r, count, color, eye, angle):
    """A little cupped corolla with a contrasting throat and scalloped petals."""
    normal = normal.normalized()
    u = normal.cross(Z if abs(normal.z)<.92 else X).normalized()
    w = normal.cross(u)
    pts, cols = [p - normal*(r*.14)], [linear(eye)]
    for i in range(count):
        for t, size in ((-.5,.39), (-.285,1), (.285,.96)):
            a = (i+t)*tau/count + angle
            pts.append(p + r*size*(u*cos(a)+w*sin(a)+normal*.145))
            cols.append(shade(color, .95 if size>.5 else .23))
    plant.add(pts, [(0,j+1,(j+1)%(3*count)+1) for j in range(3*count)], cols)


def shrub():
    plant = Plant("LushShrub")
    for i,(x,y,z,rx,ry,rz,ramp) in enumerate([
            (-.46,.38,-.12,.56,.48,.61,JADE), (.37,.39,-.26,.6,.51,.57,LEAF),
            (.56,.32,.27,.49,.37,.47,GREEN), (-.12,.34,.42,.67,.44,.52,GREEN),
            (-.11,.63,-.08,.67,.51,.64,LIME)]):
        start = len(plant.pts)
        p = V((x,y,z))
        cloud(plant, p, (rx,ry,rz), ramp, i*1.31, (5,3), .17*cos(i))
        shell = plant.pts[start:]
        for j in range(3):
            d = radial(atan2(z,x)+j*.94-1)+UP*(.5+.45*j)
            pos = max(shell, key=lambda v: d.dot(v-p))
            flower(plant, pos, (pos-p).normalized(), .057+.015*sin(i*3+j),
                   5, CREAM, 'f7ab27', i+j)
    for i in range(14):
        a = i*2.4
        p = radial(a)*(.46+.08*cos(a*2))+UP*.19
        reach = .63+.067*sin(i)+.15*max(0,sin(a))**6
        for j in (-1,1):
            tip = p+radial(a+j*.42)*reach+UP*(.24+.15*cos(i*3+j))
            blade(plant, p, tip, .129, LEAF if j==1 else GREEN, (UP+radial(a)).normalized(), .092)
    return plant


def hedge():
    plant = Plant("TeaHedge")
    # A staggered dry wall, broader at its foot. The through stones show on both sides.
    stone = [('3f5257','79847d','c1b799'), ('4d5149','998e76','d1bd97'),
             ('394d50','657976','9ba88a'), ('53544c','8a8472','c0b393')]
    outline = [(-1,-.74),(-.73,-1),(.8,-1),(1,-.78),(1,.79),(.74,1),(-.77,1),(-1,.72)]
    core = [V((x*f,y,z*f)) for y,f in ((-.38,.617),(-.09,.94),(.05,1),(.5,1))
            for x,z in ((-.732,-.434),(.732,-.434),(.732,.434),(-.732,.434))]
    plant.add(core,rings(4,4),[linear('4f5549')]*len(core))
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
            plant.add(pts, rings(8,4), cols)
    # Rounded tea plucking table. Short, nearly planar end sections allow tiling.
    section = [(0,.409),(-.42,.42),(-.594,.54),(-.655,.74),(-.585,.947),
               (-.39,1.095),(-.175,1.146),(0,1.156),(.215,1.127),(.43,1.071),
               (.604,.937),(.655,.72),(.601,.549),(.4,.423)]
    pts, cols = [], []
    for j,x in enumerate((-.774,-.726,-.49,-.19,.15,.45,.727,.774)):
        scale = .84 if j in (0,7) else 1
        for k,(z,y) in enumerate(section):
            noise = sin(3.6*j + 2.35*k)
            pts.append(V((x, .79 + (y-.79)*scale + .023*noise, z*scale)))
            cols.append(shade(('0e5543','38913d','82c12e','b9de48'),
                              (y-.43)*1.21+.116*noise-.09*abs(x)))
    plant.add(pts, [f[::-1] for f in rings(len(section),8)], cols)
    for i in range(6):
        s = (-1)**i
        cloud(plant, (-.475+.471*(i//2), .901+.047*cos(i*2), s*.344),
              (.31,.226,.272), ('287536','78b732','b8db46'), i*.51, (4,2))
    for j in range(9):
        x = -.61 + j*.152
        z = .36*sin(2.38*j)
        base = V((x,1.105-.48*z*z,z))
        for s in (-1,1):
            blade(plant, base, base+V((s*.095,.09+.035*cos(j+s),.065*s)), .064, LIME, arc=.038)
    return plant


def heart_leaf(plant, p, a, size, lift=0):
    d, side = radial(a), radial(a+pi/2)
    # The two basal lobes fold back past the petiole, then narrow to a curled tip.
    outline = [(0,0),(-.07,.19),(.08,.36),(.31,.404),(.61,.306),(.83,.16),
               (1,0),(.83,-.16),(.61,-.306),(.31,-.404),(.08,-.36),(-.07,-.19)]
    def at(t,w,raise_by=0):
        y = .258*sin(3.76*t) - .39*abs(w) + .31*w*sin(4*a) + raise_by + lift*t
        return p + size*(d*t+side*w+UP*y)
    pts = [at(t,w) for t,w in outline] + [at(.28,0,.046),at(.61,0,.032)]
    faces = [(0,1,12), (1,2,12), (2,3,12), (3,4,12), (4,13,12), (4,5,13), (5,6,13)]
    faces += [tuple(12-k if 0<k<12 else k for k in reversed(f)) for f in faces]
    plant.add(pts, faces, [shade(LEAF,.25+.46*t+.3*w) for t,w in outline] +
              [shade(LEAF,.88), shade(LEAF,.98)])


def sunflower():
    plant = Plant("Sunflower")
    line = [(0,0,0,.033),(-.025,.21,-.01,.032),(-.072,.44,0,.028),
            (-.056,.63,.01,.024),(.021,.79,0,.022),(.058,.96,.027,.019),(.061,1.04,.08,.017)]
    stem(plant, [(0,-.38,0,.023),*line], LEAF, 7, True)
    for j,a,size in [(1,.34,.45),(2,2.87,.44),(3,-1.32,.36),(4,.55,.33),(5,2.89,.236)]:
        base = V(line[j][:3])
        p = base + radial(a)*(.33*size) + UP*(.26*size)
        stem(plant, [(*base,.014), (*p,.009)], LEAF, 4)
        heart_leaf(plant, p, a, size)
    p = V(line[-1][:3])
    face = V((.1,.326,1)).normalized()
    u = UP.cross(face).normalized()
    v = face.cross(u)
    for i in range(8):
        d = u*cos(i*pi/4)+v*sin(i*pi/4)
        blade(plant, p-face*.021, p+d*.211-face*.058, .056, GREEN, -face, .023)
    # The two whorls cup towards the viewer, with amber showing in the gaps.
    for tier,count,ramp in [(0,11,('c7540d','ff9907','ffcf10')),
                            (1,14,('ec7606','ffd015','fff064'))]:
        for i in range(count):
            a = tau*(i+.33*tier)/count
            d = u*cos(a)+v*sin(a)
            w = face.cross(d)
            reach = (.304+.014*tier+.018*sin(5*a))
            pts, cols = [], []
            for t,r in ((0,0),(.36,.9),(.77,1),(1,0)):
                center = p+d*(.085+(reach-.085)*t)+face*(tier*.028+.051*t*t-.018*sin(4*t))
                for k in range(5 if r else 1):
                    b = tau*k/5
                    pts.append(center+r*(w*(.061*cos(b))-face*(.024*sin(b))))
                    cols.append(shade(ramp, .14+.73*t+.14*cos(b)))
            plant.add(pts, rings(5,2,True), cols)
    pts, cols = [], []
    for h,r,c in [(-.054,0,'477c28'),(-.021,.115,'8a7023'),(.039,.144,'bc6716'),
                  (.066,.129,'71331b'),(.088,.091,'984c19'),(.092,0,'4e2722')]:
        for k in range(16 if r else 1):
            a = tau*k/16
            pts.append(p+face*h+u*(r*cos(a))-v*(r*sin(a)))
            cols.append(linear(c))
    plant.add(pts, rings(16,4,True), cols)
    for i in range(14):
        a,r = 2.4*i,.035+.076*(i/13)**.5
        # Match the shallow dome of the seed head.
        h = .092-.004*r/.091 if r<.091 else .088-.022*(r-.091)/.038
        center = p+face*(h-.00039)+r*(u*cos(a)+v*sin(a))
        flower(plant, center, face, .011, 3, ('a95d12','ffb32b'), '51252a', a)
    return plant


def hydrangea():
    plant = Plant("HydrangeaBush")
    blue = ('383d99','5571db','83dffc')
    violet = ('653a95','9570de','e5aeff')
    pink = ('973c92','ce70c8','ffc6f0')
    cyan = ('244e94','53a3e6','a0f6f8')
    cloud(plant, (0,.32,.01), (.736,.42,.663), JADE, 1.51, (6,3))
    for j in range(12):
        a = tau*j/12
        start = radial(a)*.345+UP*.21
        heart_leaf(plant, start, a, .62+.087*cos(5*a), .28+.21*cos(5*a))
    for i,(x,y,z,r,ramp) in enumerate([(-.49,.62,.09,.325,blue),(-.24,.67,-.37,.321,pink),
            (.34,.62,-.34,.328,cyan),(.49,.6,.21,.305,violet),(-.061,.62,.44,.321,cyan),
            (.02,.833,.013,.342,violet)]):
        p = V((x,y,z))
        start = len(plant.pts)
        cloud(plant, p, (r,r*.93,r), ramp, 1.28*i, (5,2))
        shell = plant.pts[start:]
        for j in range(6):
            a = atan2(z,x)+(j-2.5)*(.69 if i<5 else pi/3)
            d = radial(a)+UP*(.23 if j%2 else 1.28)
            pos = max(shell, key=lambda v: (v-p).dot(d))
            shell.remove(pos)
            flower(plant, pos, (pos-p).normalized(), r*(.27+.045*sin(j+2*i)),
                   4, (ramp[1],ramp[2]), 'fff3bd', i*1.3+j)
    return plant


def rock():
    plant = Plant("MossRock")
    # A single asymmetric boulder. The overhanging lip of moss follows the same
    # radial field as the stone, with a different drip depth round each edge.
    stone = ('5f5350','978774','bcaf96','e1d6bd')
    moss = ('305c3c','6a9737','b4cd4a')
    def surface(i, y, r):
        a = tau*i/18
        f = 1+.08*cos(3*a+.67*y)+.085*sin(5*a+1)+.035*cos(8*a)
        return V((r*f*cos(a)-.16*y, y if y<0 else y*(1+.153*r*cos(a+.5)+.056*r*sin(4*a)),
                  r*.88*f*sin(a)+.07*y))
    pts, cols = [], []
    for y,r in [(-.55,.55),(0,.75),(.097,.965),(.37,1.028),(.656,.909),(.806,.685),(.896,.32)]:
        for i in range(18):
            pts.append(surface(i,y,r))
            cols.append(shade(stone, .12+.8*y+.128*sin(2.13*i)+.08*cos(y*10+i)))
    plant.add(pts, rings(18,7), cols,2)
    pts, cols = [], []
    for j,(y,r) in enumerate([(.687,.72),(.732,.914),(.824,.856),(.948,.619),(1.032,.36)]):
        for i in range(18):
            drip = .11*(1+sin(1.4*i))+.048*cos(2.41*i)
            fall = drip*(1,.99,.48,.17,0)[j]
            pts.append(surface(i,y-fall if j else .547,r+fall*.74 if j else .69))
            cols.append(shade(moss, .18*j+.12*sin(1.91*i+j)+.14))
    plant.add(pts, rings(18,5), cols)
    for i in range(5):
        a = i*2.41
        p = surface(i*3,.97,.367)
        for j in (-1,0,1):
            tip = p+radial(a+.68*j)*(.16+.069*j)+UP*(.255-.075*abs(j))
            blade(plant, p, tip, .051, LEAF, (UP+radial(a)).normalized(), .033)
    return plant


def rootball(plant,rx,rz):
    pts,cols = [],[]
    for y,r,t in [(-.38,.62,0),(-.13,.91,.2),(.04,1,.46),(.26,.87,.77),(.4,.56,.72)]:
        for i in range(14):
            a = tau*i/14
            f = 1+.07*cos(4*a+.3)+.08*sin(3*a)
            pts.append(V((rx*r*f*cos(a), y, rz*r*f*sin(a))))
            cols.append(shade(('253932','4d5033','567331','7c9d3c'),t+.1*sin(6*a)))
    plant.add(pts,rings(14,5),cols)


def cliff():
    """Fractured, tilted bedding planes in one contiguous stone, with hanging moss."""
    plant = Plant('LayeredCliffRock')
    n = 23
    pts,cols = [],[]
    levels = [(-.55,.286,0),(-.14,.87,.22),(.08,1.00,.35),(.41,1,.48),
              (.48,.91,.23),(.57,.96,.57),(.84,.94,.66),(.92,.84,.35),
              (1.01,.91,.56),(1.22,.91,.74),(1.37,.81,.48),(1.43,.77,.28),
              (1.48,.82,.53),(1.83,.78,.76),(2.01,.68,.86),(2.04,.38,.79)]
    for j,(h,r,t) in enumerate(levels):
        for i in range(n):
            a = i*tau/n
            f = 1+.092*sin(3*a+.29*h)+.084*cos(5*a)+.032*sin(11*a)
            x,z = 1.93*r*f*cos(a)-.24*h, 1.41*r*f*sin(a)+.086*h
            y = h+min(1,max(0,1.9*(h+.55)))*(.13*x-.08*z+.033*cos(6*a))
            pts.append(V((x,y,z)))
            cols.append(shade(('294342','50635e','908b77','d0c5a5'),t+.069*sin(j+i*3)+.093*cos(4*a)))
    plant.add(pts,rings(n,len(levels)),cols,2)
    for j in range(9):
        a = j*tau/9
        p = V((-.46+1.02*cos(a),1.97+.134*cos(a)-.075*sin(a),.17+.74*sin(a)))
        crown(plant,p,(.62,.22+.057*cos(j*3),.47),LEAF,j,9,3,a+.7)
        spray(plant,p+UP*.1,a,LIME,.39,4)
    crown(plant,(-.48,2.07,.12),(.93,.23,.83),LEAF,3,13,3)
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


DEPTH = {name:.75 for name in HEIGHTS}
DEPTH['MeadowGrass'] = .09
DEPTH.update(BambooClump=.55, TeaHedge=.38, Sunflower=.38, LushShrub=.38,
             HydrangeaBush=.38, MossRock=.55, LayeredCliffRock=.55)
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
    stats, meshes, doc = TOOLS['read_model'](path,HEIGHTS,2_200_000)
    assert len(doc['nodes'])==len(HEIGHTS) and doc['materials'][0]['doubleSided']
    for name,entry in stats['roots'].items():
        assert abs(entry['min'][1]+DEPTH[name])<.0001 and abs(entry['max'][1]-HEIGHTS[name])<.0001
        p,tri,c = meshes[name]
        assert entry['nodes'][name]['colors']>=24
        if name=='TeaHedge':
            assert abs(np.ptp(p[:,0])-1.55)<.0001 and abs(np.ptp(p[:,2])-1.3)<.0001
        if name=='MossRock':
            assert abs(max(sqrt(x*x+z*z) for x,_,z in p)-1)<.0001
        buried = p[p[:,1]<=-DEPTH[name]+.0001]
        clearance = min(-y-.62487*sqrt(x*x+z*z) for x,y,z in buried)
        assert clearance>0,(name,clearance)
        entry['rootTipCoverAt32deg']=round(clearance,4)
        if DEPTH[name]==.75 or name=='BambooClump':
            assert 1500<=len(tri)<=2400,(name,len(tri))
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
                  shrub(),hedge(),sunflower(),hydrangea(),rock(),pine(),cliff(),meadow()):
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
        ('camphor',{'SummerCamphorA':origin},(0,3.2,0),(3,1.3,10),10.6,(1240,1024),ground),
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
    TOOLS['publish'](OUT,OUT.parents[2]/'.blender-tmp'/'v21_assets'/'flora',build,check_glb,views)
