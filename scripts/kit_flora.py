"""Build and check flora.glb in Blender 4.5. Game metres, Y up, Z towards us.

Run with --background --factory-startup --python scripts/kit_flora.py.
Point BLENDER_USER_CONFIG, TEMP and TMP to .blender-tmp/flora before launch.
"""
from functools import lru_cache
import json
from math import cos, sin, pi, tau, atan2, sqrt, isfinite
from pathlib import Path
import struct

import bpy
from mathutils import Vector


OUT = Path(__file__).resolve().parents[1] / "public" / "models" / "flora.glb"
HEIGHTS = dict(SummerCamphorA=6.2, SummerCamphorB=6.2, WeepingSakura=6.0,
               AutumnMaple=5.8, GoldenGinkgo=6.5, SugiCedar=9.5, BambooClump=8.5,
               LushShrub=1.1, TeaHedge=1.2, Sunflower=1.35, HydrangeaBush=1.05,
               MossRock=1.16)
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


@lru_cache(None)
def cushion(n, rows):
    """Bake a Catmull-Clark cage once per resolution, before sculpting each lobe."""
    levels = [(-1, 1), (1, 1)] if rows == 2 else [(-1, .72), (0, 1.28), (1, .75)]
    pts = [radial(tau*i/n)*r + UP*h for h, r in levels for i in range(n)]
    mesh = bpy.data.meshes.new("Crown cage")
    mesh.from_pydata(pts, [], rings(n, rows))
    obj = bpy.data.objects.new("Crown cage", mesh)
    bpy.context.scene.collection.objects.link(obj)
    sub = obj.modifiers.new("Round canopy", 'SUBSURF')
    sub.levels = sub.render_levels = 1
    ev = obj.evaluated_get(bpy.context.evaluated_depsgraph_get())
    baked = ev.to_mesh()
    vertices = [v.co.copy() for v in baked.vertices]
    faces = [tuple(f.vertices) for f in baked.polygons]
    ev.to_mesh_clear()
    bpy.data.objects.remove(obj, do_unlink=True)
    bpy.data.meshes.remove(mesh)
    return vertices, faces


class Plant:
    """One indexed mesh and one material per root, with no child transforms."""
    def __init__(self, name):
        self.name = name
        self.pts, self.faces, self.colors = [], [], []

    def add(self, pts, faces, colors):
        assert len(pts) == len(colors)
        k = len(self.pts)
        self.faces.extend(tuple(k+i for i in face) for face in faces)
        self.pts.extend(pts)
        self.colors.extend(colors)

    def finish(self, pigment):
        low, high = (op(p[1] for p in self.pts) for op in (min, max))
        sy = HEIGHTS[self.name] / (high-low)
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
        pts = [((x-ox)*sx, -(z-oz)*sz, (y-low)*sy) for x, y, z in self.pts]
        mesh = bpy.data.meshes.new(self.name + "Surface")
        mesh.from_pydata(pts, [], self.faces)
        assert not mesh.validate(verbose=True), self.name
        mesh.materials.append(pigment)
        for face in mesh.polygons:
            face.use_smooth = True
        attr = mesh.color_attributes.new(name="Color", type='FLOAT_COLOR', domain='POINT')
        for v, col in zip(attr.data, self.colors):
            v.color = col
        mesh.color_attributes.active_color_index = 0
        obj = bpy.data.objects.new(self.name, mesh)
        bpy.context.scene.collection.objects.link(obj)


def cloud(plant, center, scale, ramp, seed, detail=(5, 3), lean=0, fan=0, crinkle=1):
    """Offset the crown, scallop its shoulders and paint the cooler reflected light."""
    base, faces = cushion(*detail)
    pts, cols = [], []
    rx, ry, rz = scale
    for v in base:
        x, y, z = v.normalized()
        a = atan2(z, x) + seed
        r = sqrt(x*x+z*z)
        # Shapes with a broad sunlit upper shoulder and an uneven lower skirt.
        lobes = sin(3*a + 1.3*y + seed) + .58*cos(5*a - 1.6*y)
        width = r * (1 + fan*y + .083*crinkle*lobes + .052*r*y)
        u, w = width*cos(a), width*sin(a)
        h = y + .085*r*crinkle*sin(4*a + y + seed) + lean*u + .055*w
        pts.append(V(center) + V((rx*(u+.075*y), ry*h, rz*(w+.065*y*sin(seed)))))
        light = .48 + .43*y - .1*u + .076*w + .101*lobes + .088*sin(6*w+seed+3*u)
        cols.append(shade(ramp, light))
    plant.add(pts, faces, cols)


def bead(plant, p, scale, ramp, n=5, axis=UP, bend=0):
    """Small plump shapes. Two staggered rings and two poles cost 4*n triangles."""
    t = V(axis).normalized()
    u = t.cross(Z if abs(t.z) < .9 else X).normalized()
    w = u.cross(t)
    rx, ry, rz = scale
    pts, cols = [], []
    for h, r in ((-1, 0), (-.4, .85), (.41, .94), (1, 0)):
        for i in range(n if r else 1):
            a = tau*i/n + .44*h
            d = (u*(rx*r*cos(a)+bend*(1-h*h)) + w*(rz*r*sin(a)) + t*ry*h)
            pts.append(V(p)+d)
            cols.append(shade(ramp, .53+.42*h+.12*r*cos(a)))
    plant.add(pts, rings(n, 2, True), cols)


def stem(plant, path, ramp, n=6, rooted=False):
    """Parallel-transport a polygonal section around a curving, tapered limb."""
    line = [V(k[:3]) for k in path]
    pts, cols = [], []
    w = Z
    for j, p in enumerate(line):
        t = (line[min(j+1, len(line)-1)] - line[max(0, j-1)]).normalized()
        if rooted and j == 0:
            t = UP
        u = t.cross(w if abs(t.dot(w)) < .96 else X).normalized()
        w = u.cross(t)
        for i in range(n):
            a = tau*i/n
            d = u*cos(a) + w*sin(a)
            pts.append(p + d*path[j][3]*(1+.05*cos(3*a+.45*j)))
            light = .41 + .21*d.z - .15*d.x + .105*sin(4*a+.37*j)
            cols.append(shade(ramp, light + .24*min(p.y, 1.2) - .19))
    plant.add(pts, rings(n, len(path)), cols)


def trunk(plant, path, ramp, roots=4, seed=.1):
    """A fluted trunk with triangular plank-like spurs running into the soil."""
    stem(plant, path, ramp, 8, True)
    size = path[0][3]
    for i in range(roots):
        a = seed + tau*i/roots + .18*sin(i*5)
        d, w = radial(a), radial(a+pi/2)
        length = size*(2.05+.4*cos(i*4))
        pts, cols = [], []
        for s, h, width in ((.2, 1.8, .46), (.59, .61, .32), (1, .08, .09)):
            p = d*(length*s) + w*(size*.23*sin(s*4+i))
            for side, high in ((-1, 0), (-.18, .94), (.33, .76), (1, 0)):
                pts.append(p+size*(w*side*width+UP*h*high))
                cols.append(shade(ramp, .12+.45*high+.15*sin(a)))
        # Sections advance radially with the two ridges uppermost.
        plant.add(pts, [f[::-1] for f in rings(4, 3)], cols)


BARK = ('482b31', '845038', 'c2844e')
CHERRY = ('322332', '644042', 'a5634b')
REDWOOD = ('4f2e30', '924934', 'd18448')
GREEN = ('115b53', '36994e', '90ce48')
LIME = ('276d44', '77b73a', 'c7e656')
JADE = ('114f4c', '23855a', '79bd48')
LEAF = ('176040', '59a23a', 'b2d741')
CREAM = ('f5a54a', 'fff2ba', 'fffdec')


def camphor(second=False):
    plant = Plant("SummerCamphorB" if second else "SummerCamphorA")
    if second:
        line = [(0,0,0,.46), (.04,.43,.02,.36), (.3,1.29,.05,.31),
                (.26,1.92,.1,.28), (-.26,2.76,.11,.23), (-.51,3.68,.1,.16),
                (-.43,4.47,.15,.075)]
        # Branches start at a point on the main leader, then arch into the crown.
        limbs = [(2, (.88,1.96,.11), (1.53,2.29,.43), (2.06,3.51,.58)),
                 (3, (-.3,2.27,-.39), (-1.65,2.74,-.71), (-2.23,3.66,-.72)),
                 (4, (-.68,3.17,.73), (-.77,3.36,1.31), (-.8,4.08,1.77)),
                 (4, (.47,3.29,-.63), (.78,3.6,-1.24), (1.14,4.34,-1.63))]
        masses = [((-2,3.76,-.64),(1.67,1.12,1.49),GREEN,.16),
                  ((1.11,4,-1.16),(1.97,1.32,1.68),JADE,-.13),
                  ((2.11,3.51,.67),(1.5,1.04,1.47),LIME,.2),
                  ((-.85,4,1.34),(1.85,1.32,1.47),JADE,-.12),
                  ((.65,4.62,.68),(1.61,1.41,1.65),GREEN,-.31),
                  ((-1.04,4.99,-.14),(1.9,1.25,1.64),LIME,.19)]
    else:
        line = [(0,0,0,.51), (-.02,.42,0,.4), (-.18,1.27,-.01,.33),
                (-.09,2.06,.02,.31), (.21,2.69,.05,.253), (.38,3.49,.01,.18),
                (.25,4.6,-.08,.081)]
        limbs = [(2, (-.66,2.04,.14), (-1.25,2.47,.49), (-1.7,3.67,.77)),
                 (3, (.56,2.43,-.35), (1.47,2.73,-.64), (1.93,3.69,-.68)),
                 (4, (.58,2.99,.7), (.89,3.18,1.22), (.93,4.03,1.65)),
                 (3, (-.43,2.67,-.53), (-1,3.12,-1.32), (-1.19,4.21,-1.49))]
        masses = [((-1.17,4.03,-1.21),(1.85,1.22,1.65),GREEN,.13),
                  ((1.56,3.72,-.86),(1.75,1.19,1.59),JADE,-.18),
                  ((-1.66,3.47,.69),(1.59,1.12,1.5),JADE,.18),
                  ((.64,3.83,1.44),(1.74,1.31,1.52),GREEN,-.14),
                  ((1.56,4.69,.07),(1.46,1.12,1.51),LIME,-.21),
                  ((-.94,4.46,.61),(1.65,1.23,1.58),GREEN,.18),
                  ((-.27,5.05,-.44),(1.96,1.24,1.75),LIME,.07)]
    trunk(plant, line, BARK, 5, .73 if second else 0)
    for j, a, b, c in limbs:
        stem(plant, [(*line[j][:3],.195), (*a,.157), (*b,.11), (*c,.052)], BARK, 5)
    if second:
        masses.append(((-2.07,3.59,.86),(.94,.73,1.13),GREEN,.22))
    for i, (p, scale, ramp, lean) in enumerate(masses):
        detail = (5,2) if second and i==6 else (6,3) if i==5 else (5,3)
        cloud(plant, p, scale, ramp, i*2.4+second, detail, lean, crinkle=1.16)
    return plant


def sakura():
    plant = Plant("WeepingSakura")
    rose = ('aa4968', 'f48fa8', 'ffd0d9')
    blush = ('ce667e', 'ffb5c4', 'ffe6e7')
    shell = ('e78396', 'ffd5d7', 'fff5e7')
    line = [(0,0,0,.44), (-.09,.46,.02,.35), (-.4,1.2,0,.292),
            (-.36,1.92,-.06,.24), (.34,2.88,.03,.203), (.64,3.75,.16,.142),
            (.51,4.99,.02,.07)]
    trunk(plant, line, CHERRY, 4, .55)
    for j, a, b, c in [(2,(-.81,2.3,.18),(-1.75,2.95,.12),(-2.37,4.14,.16)),
                       (3,(.44,2.37,-.33),(1.79,2.84,-.57),(2.52,4.09,-.51)),
                       (4,(.05,3.32,.93),(-.68,3.47,1.53),(-.87,4.23,1.82)),
                       (4,(-.41,3.38,-.7),(-.93,3.67,-1.28),(-1.25,4.6,-1.71))]:
        stem(plant, [(*line[j][:3],.17), (*a,.143), (*b,.09), (*c,.041)], CHERRY, 5)
    # The outer bouquets carry pairs of unequal, tapering pendants.
    for i, (x,y,z,rx,ry,rz,ramp) in enumerate([
            (-2,4.02,.1,1.51,1.03,1.56,blush), (-.92,4.23,-1.52,1.92,1.05,1.46,rose),
            (1.74,4.15,-.89,1.65,1.17,1.6,blush), (1.84,4.09,1.06,1.46,.96,1.59,shell),
            (-.57,4.16,1.54,1.83,1.11,1.39,blush), (-.79,4.93,-.32,1.84,.96,1.75,shell),
            (.61,5.02,.14,1.91,1.06,1.72,blush)]):
        cloud(plant, (x,y,z), (rx,ry,rz), ramp, .29+2.4*i, (5,2), -.14*x, crinkle=1.27)
    for j, (x,y,z,length,width) in enumerate([
            (-2.93,4.12,.27,2.17,.46), (-2.37,4,1.06,1.45,.5),
            (-2.41,4.23,-.92,2.48,.39), (-1.38,4.3,-2.31,1.66,.56),
            (.29,4.23,-2.05,1.37,.41), (2.28,4.26,-1.83,2.45,.43),
            (2.85,4.18,-.62,1.67,.6), (2.76,4.2,1.29,2.41,.4),
            (2.2,4.13,1.94,1.73,.49), (.41,4.14,2.15,1.47,.53),
            (-.87,4.21,2.44,2.29,.45), (-1.62,4.21,2.01,1.55,.39)]):
        pts, cols = [], []
        out = V((x,0,z)).normalized()
        profile = ([(1,0),(.929,.51),(.78,.72),(.65,.66),(.48,1.02),(.22,1.13),(0,0)]
                   if length>1.9 else [(1,0),(.79,.82),(.4,1.1),(0,0)])
        for t,r in profile:
            p = V((x,y-t*length,z)) + out*(.43*sin(t*2.45)) + X*(.14*t*sin(5*t+j))
            for k in range(4 if r else 1):
                a = tau*k/4 + .7*j + 2.57*t
                pts.append(p + radial(a)*r*width + UP*(.083*r*sin(a*3)))
                cols.append(shade((blush, rose, blush)[j%3], .75-.28*t+.21*sin(a)+.15*sin(10*t)))
        plant.add(pts, rings(4,len(profile)-2,True), cols)
        if j in (0, 5):
            q = V((x,y-.53*length,z))+out*.43+radial(atan2(z,x)+pi/2)*.31
            bead(plant, q, (.24,.46,.24), shell, 3, UP+out*.23)
    return plant


def maple():
    plant = Plant("AutumnMaple")
    wine = ('831f3a', 'd92b27', 'ff6940')
    red = ('ac2034', 'ef3921', 'ff8b25')
    flame = ('c13521', 'ff7518', 'ffc23b')
    gold = ('dc481c', 'ff9d20', 'ffe15a')
    line = [(0,0,0,.35), (.12,.52,-.02,.26), (.07,1.06,.03,.23),
            (-.39,1.84,.11,.201), (-.51,2.33,.03,.17), (.14,3.32,-.11,.146),
            (.21,4,.04,.105), (-.37,5.25,0,.045)]
    trunk(plant, line, CHERRY, 4, .19)
    for j,a,b,c in [(2,(.58,1.97,.05),(1.83,2.22,.51),(2.56,3.14,.78)),
                    (3,(-1.19,2.16,-.17),(-1.79,2.94,-.66),(-2.44,3.34,-.7)),
                    (4,(-.94,3.04,.84),(-1.66,3.27,1.39),(-1.72,3.71,1.71)),
                    (4,(-.22,2.93,-.96),(.7,3.38,-1.52),(.88,4.18,-1.72)),
                    (5,(.84,3.83,.25),(1.49,3.94,.05),(2.18,4.57,-.29))]:
        stem(plant, [(*line[j][:3],.128), (*a,.095), (*b,.065), (*c,.023)], CHERRY, 5)
    for a,b,c in [((1.72,2.2,.46),(1.87,2.51,1.17),(1.76,3.34,1.59)),
                  ((-1.28,2.31,-.26),(-2.19,2.63,.09),(-3.03,3.08,.37)),
                  ((.12,3.34,-.1),(.18,3.73,1.1),(.08,4.04,1.86))]:
        stem(plant, [(*a,.071),(*b,.05),(*c,.021)], CHERRY, 4)
    for i, (x,y,z,rx,ry,rz,ramp,lean) in enumerate([
            (2.46,3.15,.43,1.56,.71,1.4,wine,-.23), (1.47,3.32,1.71,1.27,.68,1.1,red,.27),
            (-2.23,3.38,-.86,1.65,.84,1.29,flame,.15), (-2.82,3.04,.37,1.14,.57,1.13,red,.16),
            (-1.63,3.78,1.43,1.61,.71,1.37,wine,-.12), (.07,4,1.87,1.41,.71,1.12,flame,-.31),
            (.58,4.1,-1.55,1.92,.93,1.41,red,-.18), (1.68,4.63,-.03,1.68,.77,1.39,red,-.22),
            (-1.02,4.67,-.41,1.87,.9,1.61,red,.27), (-.29,5.17,.36,1.56,.71,1.35,gold,.09)]):
        cloud(plant, (x,y,z), (rx,ry,rz), ramp, i*2.17, (5,3) if i==9 else (5,2),
              lean, fan=.18, crinkle=1.45)
    return plant


def ginkgo():
    plant = Plant("GoldenGinkgo")
    honey = ('bb581c', 'f4a11a', 'ffdf37')
    gold = ('d57c16', 'ffcb22', 'ffef69')
    straw = ('e6a219', 'ffdf3a', 'fff796')
    line = [(0,0,0,.39), (.04,.43,0,.32), (.1,1.62,0,.245), (.04,2.16,.01,.211),
            (-.11,3.01,.02,.172), (-.04,4.44,.06,.111), (-.18,5.9,.02,.044)]
    trunk(plant, line, BARK, 4, .67)
    # Ascending leaders spread outward in the shape of a folding fan.
    for i, (x,y,z,rx,ry,rz,ramp) in enumerate([
            (-1.62,4.18,-.14,1.16,1.48,1.33,honey), (1.65,4.33,-.27,1.27,1.49,1.31,gold),
            (-.54,4.52,-1.35,1.32,1.6,1.14,gold), (.44,4.13,1.25,1.36,1.52,1.11,honey),
            (-.86,4.95,.78,1.26,1.12,1.17,gold), (.03,5.36,-.22,1.55,1.21,1.5,straw)]):
        if i < 5:
            k = 2+i%3
            y0 = line[k][1]
            stem(plant, [(*line[k][:3],.132),(.52*x,y0+.56,.52*z,.102),
                         (.79*x,y-.68,.79*z,.064),(x,y+.09,z,.025)], BARK, 5)
        start = len(plant.pts)
        cloud(plant, (x,y,z), (rx,ry,rz), ramp, .89+1.75*i, (5,3), -.13*x, fan=.54)
        for pt in plant.pts[start:]:
            h = (pt.y-y)/ry
            pt.x += .27*h*x
            pt.z += .24*h*z
            pt.y += ry*(.115*sin(3*h)-.08*h)
    cloud(plant, (1.04,5.26,.77), (1.16,.96,.98), gold, .84, (5,3), -.16, fan=.42)
    return plant


def cedar():
    plant = Plant("SugiCedar")
    trunk(plant, [(0,0,0,.43), (0,.48,0,.313), (.04,2.21,0,.235),
                  (-.04,4.04,.04,.174), (.06,7.7,0,.062)], REDWOOD, 4)
    spruce = [('113f44','1c6b5b','42995f'), ('104e4b','237963','5aa95c'),
              ('13534e','268a67','66ad5f'), ('175b4e','37956b','7cbd65'),
              ('196250','3b9e6b','9bce65')]
    for i in range(5):
        start, r, h = 2.08+i*1.29, 2.12-.29*i, 3.26-.245*i
        pts, cols = [], []
        for t, size in ((.21,0), (.155,.62), (.045,.96), (.19,.93),
                        (.395,.67), (.68,.29), (1,0)):
            for k in range(16 if size else 1):
                a = tau*k/16+i*2.058+.19*t
                tip = (-1)**k*.63 + .37*sin(3*a+.8*i)
                width = r*size*(1+.104*tip+.054*sin(5*a+i))
                y = start + h*t - size**2*(.25*tip+.093*cos(4*a))
                pts.append(radial(a)*width + V((.055*sin(i+t),y,.064*cos(i))))
                light = .13 + .75*t + .24*size + .123*tip - .061*cos(a)
                if t == .155:
                    light -= .21
                cols.append(shade(spruce[i], light))
        plant.add(pts, rings(16,5,True), cols)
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
    plant = Plant("BambooClump")
    cane = [('355f34','78a73d','c8d969'), ('285c38','609934','b7cf52'),
            ('396a35','8cae39','d1e06f')]
    for i, (x,z,dx,dz,h,count) in enumerate([(-.38,.04,-.79,-.18,7.51,5),
                                             (.01,-.23,.22,-.28,8.33,6),
                                             (.39,.23,.86,.41,6.97,5)]):
        def at(t):
            return V((x+dx*t**1.4, t*h, z+dz*t+.075*sin(pi*t)))

        knots = [k/(count+1) for k in range(1,count+1)]
        profile = [(0,1,.45)]
        for t in knots:
            profile.extend([(t-.006,1,.26), (t,1.32,.82), (t+.008,1.12,.68)])
        profile.append((1,.7,.57))
        pts, cols = [], []
        for t,r,light in profile:
            for j in range(6):
                a = tau*j/6+i
                pts.append(at(t)+radial(a)*(.112-.047*t)*r)
                cols.append(shade(cane[i], light-.16*cos(a)+.084*sin(a)))
        plant.add(pts, rings(6,len(profile)), cols)
        for k,t in enumerate(knots[2:]+[1.]):
            a = 2.71*k + i*2.21 + .21
            d = radial(a)
            p = at(t)
            length = .61 + .17*sin(3.83*k+i)
            tip = p+d*length+UP*(.32 if t<1 else .25)
            stem(plant, [(*p,.033), (*tip,.012)], cane[i], 3)
            for j in range(6):
                side = (-1)**j
                u = .27+.14*j
                base = p.lerp(tip, u)
                direction = radial(a+side*(1.23-.216*j))
                dst = base + direction*(.79+.19*sin(3.7*j+i+k)) + UP*(.36-.155*j+.15*cos(i+j))
                blade(plant, base, dst, .141+.037*sin(j+k), (JADE, LEAF, GREEN)[(i+j+k)%3],
                      (UP + radial(a+pi/2)*(1.25*side)).normalized(), .21)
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
        cloud(plant, p, (rx,ry,rz), ramp, i*1.31, (5,3), .17*cos(i), crinkle=1.44)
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
    plant.add([V((x,y,z)) for y in (.012,.5) for x,z in
               ((-.732,-.434),(.732,-.434),(.732,.434),(-.732,.434))],
              rings(4,2), [linear('4f5549')]*8)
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
    stem(plant, line, LEAF, 7, True)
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
        cloud(plant, p, (r,r*.93,r), ramp, 1.28*i, (5,2), crinkle=1.32)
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
        return V((r*f*cos(a)-.16*y, y*(1+.153*r*cos(a+.5)+.056*r*sin(4*a)),
                  r*.88*f*sin(a)+.07*y))
    pts, cols = [], []
    for y,r in [(0,.75),(.097,.965),(.37,1.028),(.656,.909),(.806,.685),(.896,.32)]:
        for i in range(18):
            pts.append(surface(i,y,r))
            cols.append(shade(stone, .12+.8*y+.128*sin(2.13*i)+.08*cos(y*10+i)))
    plant.add(pts, rings(18,6), cols)
    pts, cols = [], []
    for j,(y,r) in enumerate([(.687,.72),(.732,.914),(.824,.856),(.948,.619),(1.032,.36)]):
        for i in range(18):
            drip = .11*(1+sin(1.4*i))+.048*cos(2.41*i)
            fall = drip*(1,.99,.48,.17,0)[j]
            pts.append(surface(i,y-fall,r+fall*.74))
            cols.append(shade(moss, .18*j+.12*sin(1.91*i+j)+.14))
    plant.add(pts, rings(18,5), cols)
    for i in range(5):
        a = i*2.41
        p = surface(i*3,.97,.367)
        for j in (-1,0,1):
            tip = p+radial(a+.68*j)*(.16+.069*j)+UP*(.255-.075*abs(j))
            blade(plant, p, tip, .051, LEAF, (UP+radial(a)).normalized(), .033)
    return plant


def check_glb(path):
    """Read the shipped accessors, including the exporter's normalized RGB(A)."""
    raw = path.read_bytes()
    magic, version, size, jslen, tag = struct.unpack_from('<4sIII4s', raw)
    assert (magic,version,size,tag) == (b'glTF',2,len(raw),b'JSON')
    doc = json.loads(raw[20:20+jslen])
    length, tag = struct.unpack_from('<I4s',raw,20+jslen)
    data = memoryview(raw)[28+jslen:]
    assert tag == b'BIN\0' and len(data) == length

    def read(index):
        acc = doc['accessors'][index]
        view = doc['bufferViews'][acc['bufferView']]
        start = view.get('byteOffset',0) + acc.get('byteOffset',0)
        fmt = {5121:'B',5123:'H',5125:'I',5126:'f'}[acc['componentType']]
        n = {'SCALAR':1,'VEC3':3,'VEC4':4}[acc['type']]
        item = struct.Struct('<'+str(n)+fmt)
        step = view.get('byteStride',item.size)
        rows = [item.unpack_from(data,start+k*step) for k in range(acc['count'])]
        if acc.get('normalized'):
            den = (1 << (8*struct.calcsize(fmt))) - 1
            return [tuple(x/den for x in row) for row in rows]
        return rows

    scene = doc['scenes'][doc.get('scene',0)]
    nodes = [doc['nodes'][i] for i in scene['nodes']]
    assert len(nodes) == len(doc['nodes']) == len(doc['meshes']) == len(HEIGHTS)
    assert {n['name'] for n in nodes} == set(HEIGHTS)
    assert [m['name'] for m in doc['materials']] == ['Pigment']
    assert doc['materials'][0]['doubleSided']
    totals = [0,0]
    print('Prototype           Vertices   Tris  Colours   Width x Height x Depth (m)')
    for node in sorted(nodes,key=lambda n: list(HEIGHTS).index(n['name'])):
        name = node['name']
        assert not set(node).intersection(('children','matrix','scale','rotation','translation')), name
        prim, = doc['meshes'][node['mesh']]['primitives']
        assert prim.get('mode',4)==4 and prim['material']==0, name
        a = prim['attributes']
        pos, norm, colors = (read(a[key]) for key in ('POSITION','NORMAL','COLOR_0'))
        idx = [v[0] for v in read(prim['indices'])]
        nv, nt = len(pos), len(idx)//3
        assert len(idx)%3==0 and set(idx)==set(range(nv)), name
        assert len(norm)==len(colors)==nv and 0<nv<=1100, (name,nv)
        assert all(isfinite(x) for p in pos for x in p), name
        assert all(abs(V(n).length-1)<.001 for n in norm), name
        assert all(0<=x<=1 for c in colors for x in c), name
        assert all(len(c)==3 or c[3]==1 for c in colors), name
        count = len({tuple(round(x*255) for x in c[:3]) for c in colors})
        assert count>=24, (name,count)
        for i in range(0,len(idx),3):
            p,q,r = (V(pos[k]) for k in idx[i:i+3])
            assert (q-p).cross(r-p).length > 1e-9, (name,'degenerate',i//3)
        width, height, depth = [max(axis)-min(axis) for axis in zip(*pos)]
        assert abs(min(p[1] for p in pos))<1e-5 and abs(height-HEIGHTS[name])<1e-4, name
        if name=='TeaHedge':
            assert abs(width-1.55)<1e-4 and abs(depth-1.3)<1e-4
        if name=='MossRock':
            assert abs(max(sqrt(x*x+z*z) for x,_,z in pos)-1)<1e-4
        print(f'{name:20} {nv:6} {nt:7} {count:7}    {width:5.2f} x {height:5.2f} x {depth:5.2f}')
        assert 350<=nt<=1100, (name,nt)
        totals[0] += nv
        totals[1] += nt
    print(f'Flora OK: {len(nodes)} roots, one primitive each. {totals[0]} vertices, '
          f'{totals[1]} triangles, {len(raw)} bytes.')


def main():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    mat = bpy.data.materials.new("Pigment")
    mat.use_backface_culling = False
    mat.diffuse_color = (1,1,1,1)
    mat.roughness = .92
    for plant in (camphor(), camphor(True), sakura(), maple(), ginkgo(), cedar(), bamboo(),
                  shrub(), hedge(), sunflower(), hydrangea(), rock()):
        plant.finish(mat)
    OUT.parent.mkdir(parents=True, exist_ok=True)
    status = bpy.ops.export_scene.gltf(filepath=str(OUT), export_format='GLB',
        export_yup=True, export_vertex_color='ACTIVE', export_normals=True,
        export_animations=False, export_cameras=False, export_lights=False,
        export_texcoords=False, export_extras=False)
    assert 'FINISHED' in status
    check_glb(OUT)


if __name__ == '__main__':
    main()
