"""Sanctuary • Blender 4.5.9. Game metres, +Y up, buildings face +Z.
CC0 geometry from the local Poly Haven cache (see THIRD_PARTY_CC0_MODELS.md).
Only named POSITION/index ranges are read. Never import the tree scenes.
"""
from pathlib import Path
from math import atan2, cos, sin, sqrt, pi, tau
from functools import lru_cache
from time import perf_counter
import json
import os
import runpy

import bpy
import bmesh
import numpy as np
from mathutils import Euler, Matrix, Vector

ROOT = Path(__file__).resolve().parents[1]
CACHE = Path(os.environ.get('CC0_CACHE', ROOT / '.blender-tmp' / 'cc0_cache'))
OUT = ROOT / 'public' / 'models' / 'sanctuary.glb'
WOOD, TILE, STONE, PAPER, BARK, LEAF, CLOTH, FUR = range(8)
RED, FLAME, WINE = 'dc3926', 'ff6935', '802731'
CEDAR, OAK, HONEY, STRAW = '854332', 'b56537', 'e9964a', 'ffd68b'
INK, BLUE, JADE, AQUA = '242139', '1e4059', '247675', '69d7bf'
BRONZE, GOLD, LIGHT, MILK = '99552e', 'ffbc42', 'ffe89b', 'fff8df'
SLATE, ROCK, SAGE, MOSS = '45566a', '9a9984', 'aed36b', '59863d'
PINK, ROSE, BLUSH = 'ff99a6', 'e74370', 'ffd7c8'
SNOW = ('7789c1', 'c4e1ff', 'fffced')
SIDES = (-1, 1)
ZERO = (0, 0, 0)


@lru_cache(None)
def rgb(code):
    def channel(x):
        v = x/255
        return v/12.92 if v < .04045 else ((v+.055)/1.055)**2.4
    return tuple(map(channel, bytes.fromhex(code))) + (1.,)


@lru_cache(None)
def circle(n):
    return [(cos(i*tau/n), sin(i*tau/n)) for i in range(n)]


def xyz(p):
    return p[0], -p[2], p[1]


def wash(colors, t):
    """Interpolate a ramp in linear light."""
    stops = np.array([rgb(c) for c in colors])
    u = np.clip(t, 0, 1)*(len(colors)-1)
    i = np.minimum(u.astype(int), len(colors)-2)
    return stops[i] + (stops[i+1]-stops[i])*(u-i)[:, None]


def joint(name, parent=None, pivot=ZERO):
    obj = bpy.data.objects.new(name, None)
    bpy.context.scene.collection.objects.link(obj)
    obj.parent, obj.location = parent, xyz(pivot)
    return obj


class Part:
    """One batch per moving part. The Study attribute follows faces through triangulation."""
    def __init__(self, name, parent=None, pivot=ZERO, glow=False):
        self.node = joint(name, parent, pivot) if name else parent
        self.glow = glow
        self.frame = Matrix.Identity(4)
        self.points, self.faces, self.colors, self.tiles, self.soft = [], [], [], [], []
        parts.append(self)

    def at(self, pos=ZERO, tilt=0, yaw=0, roll=0):
        view = object.__new__(Part)
        view.__dict__.update(self.__dict__)
        view.frame = self.frame @ Matrix.Translation(pos) @ Euler((tilt, yaw, roll)).to_matrix().to_4x4()
        return view

    def add(self, c, points, faces, study, smooth=False):
        offset = len(self.points)
        self.points.extend(xyz(self.frame @ Vector(p)) for p in points)
        self.faces.extend(tuple(offset+int(i) for i in f) for f in faces)
        self.colors.extend([rgb(c)]*len(points) if isinstance(c, str) else c)
        self.tiles.extend([study]*len(faces))
        self.soft.extend([smooth]*len(faces))

    def loft(self, c, rings, study=WOOD, smooth=False, loop=False, caps=True):
        n, m = len(rings[0]), len(rings)
        f = []
        for k in range(m if loop else m-1):
            a, b = k*n, ((k+1) % m)*n
            for j in range(n):
                s = (j+1) % n
                f.append((a+j, a+s, b+s, b+j))
        if caps and not loop:
            f += [tuple(reversed(range(n))), tuple(range((m-1)*n, m*n))]
        if not isinstance(c, (str, np.ndarray)):
            c = np.repeat(wash(c, np.linspace(0, 1, m)), n, axis=0)
        self.add(c, [v for row in rings for v in row], f, study, smooth)

    def box(self, c, p, size, study=WOOD):
        x, y, z = p
        w, h, d = (v*.5 for v in size)
        self.loft(c, [[(x+w*i, y+j*h, z+d*k) for i, k in ((-1,-1),(1,-1),(1,1),(-1,1))]
                      for j in SIDES], study)

    def turn(self, c, p, profile, n=12, study=WOOD, smooth=False, loop=False):
        x, y, z = p
        self.loft(c, [[(x+r*i, y+h, z+r*k) for i, k in circle(n)] for h, r in profile],
                  study, smooth, loop)

    def ball(self, c, p, radii, n=8, study=PAPER, ripple=0):
        x, y, z = p
        w, h, d = radii
        rings = []
        profile = (-1.19, -.17, .61, 1.25) if ripple else (-1.31, -.62, .06, .74, 1.34)
        for j, b in enumerate(profile):
            row = []
            for i, (u, v) in enumerate(circle(n)):
                r = cos(b)*(1+ripple*sin(11*i+4*j+x))
                row.append((x+w*u*r, y+h*(sin(b)+ripple*cos(i*4+z)*r), z+d*v*r))
            rings.append(row)
        self.loft(c, rings, study, True)

    def tube(self, c, path, radius, n=6, study=WOOD):
        path = list(map(Vector, path))
        guide = Vector((0, 0, 1))
        rings = []
        for k, p in enumerate(path):
            tangent = (path[min(k+1, len(path)-1)]-path[max(k-1, 0)]).normalized()
            if abs(tangent.dot(guide)) > .97:
                guide = Vector((1, 0, 0))
            u = tangent.cross(guide).normalized()
            guide = u.cross(tangent).normalized()
            r = radius[k] if isinstance(radius, (list, tuple)) else radius
            rings.append([p+r*(u*i+guide*j) for i, j in circle(n)])
        self.loft(c, rings, study, True)

    def hoop(self, c, p, r, width, n=32, sides=5, study=TILE):
        self.turn(c, p, [(width*j, r+width*i) for i, j in circle(sides)], n, study, True, True)

    def finish(self):
        if not self.points:
            return
        name = self.node.name + ('_PigmentGlow' if self.glow else '_Pigment')
        mesh = bpy.data.meshes.new(name)
        mesh.from_pydata(self.points, [], self.faces)
        mat = 'Amber' if self.glow else 'Pigment'
        material = bpy.data.materials.get(mat)
        if material is None:
            material = bpy.data.materials.new(mat)
            material.diffuse_color = (1, 1, 1, 1)
            material.use_backface_culling = False
            if self.glow:
                material.use_nodes = True
                shader = material.node_tree.nodes.get('Principled BSDF')
                shader.inputs['Base Color'].default_value = (1, 1, 1, 1)
                shader.inputs['Emission Color'].default_value = (1, .47, .08, 1)
                shader.inputs['Emission Strength'].default_value = .52
        mesh.materials.append(material)
        mesh.polygons.foreach_set('use_smooth', np.array(self.soft, dtype=bool))
        mesh.attributes.new('Study', 'INT', 'FACE').data.foreach_set('value', np.array(self.tiles, np.int32))
        layer = mesh.color_attributes.new(name='Color', type='FLOAT_COLOR', domain='POINT')
        layer.data.foreach_set('color', np.asarray(self.colors, np.float32).ravel())
        bm = bmesh.new()
        bm.from_mesh(mesh)
        bmesh.ops.recalc_face_normals(bm, faces=list(bm.faces))
        bm.to_mesh(mesh)
        bm.free()
        mesh.validate()
        mesh.color_attributes.active_color_index = 0
        mesh.update()
        obj = bpy.data.objects.new(name, mesh)
        bpy.context.scene.collection.objects.link(obj)
        obj.parent = self.node


def read_scan(asset, material, mesh=0):
    folder = CACHE / asset
    doc = json.loads((folder/(asset+'.gltf')).read_bytes())
    prim = next(p for p in doc['meshes'][mesh]['primitives']
                if doc['materials'][p['material']]['name'] == material)

    def read(index, dim):
        a = doc['accessors'][index]
        b = doc['bufferViews'][a['bufferView']]
        assert a['type'] == ('VEC3' if dim == 3 else 'SCALAR') and 'sparse' not in a
        dtype = np.dtype({5121:'u1', 5123:'<u2', 5125:'<u4', 5126:'<f4'}[a['componentType']])
        stride = b.get('byteStride', dim*dtype.itemsize)
        start = a.get('byteOffset', 0)
        length = (a['count']-1)*stride + dim*dtype.itemsize
        assert start+length <= b['byteLength']
        with (folder/doc['buffers'][b['buffer']]['uri']).open('rb') as src:
            src.seek(b.get('byteOffset', 0)+start)
            return np.ndarray((a['count'], dim), dtype, src.read(length), strides=(stride, dtype.itemsize))

    return read(prim['attributes']['POSITION'], 3), read(prim['indices'], 1).reshape(-1, 3)


def scan(asset, target, mesh=0, suffix='', grid=0):
    """Weld texture seams and bin dense scans before Blender's quadric edge collapse."""
    v, f = read_scan(asset, asset+suffix, mesh)
    if grid:
        # Shore surveys are open height fields. Keep the uppermost measured
        # point of each column. 3-D binning would glue overhangs into fins
        # that the manifold decimator cannot collapse.
        x, z = np.rint((v-v.min(0))*grid/np.ptp(v, axis=0)).astype(np.int32)[:, [0, 2]].T
        n = grid+1
        h = np.full(n*n, -np.inf)
        np.maximum.at(h, z*n+x, v[:, 1])
        # Remove scan spikes without bridging the gaps between outcrops.
        h = h.reshape(n, n)
        valid = np.isfinite(h)
        for _ in range(4):
            padded = np.pad(h, 1, constant_values=-np.inf)
            samples = np.stack([padded[j:j+n,i:i+n] for j in range(3) for i in range(3)])
            h[valid] = np.nanmean(np.where(np.isfinite(samples), samples, np.nan)[:,valid],axis=0)
        h = h.ravel()
        points = np.arange(n*n).reshape(n, n)
        a = points[:-1, :-1].ravel()
        f = np.vstack([np.column_stack((a,a+n,a+1)), np.column_stack((a+n,a+n+1,a+1))])
        f = f[np.isfinite(h[f]).all(axis=1)]
        ids, f = np.unique(f, return_inverse=True)
        y = (h[ids]-h[ids].min())/np.ptp(h[ids])
        v = np.column_stack(((ids % n)/grid, y*.34, (ids//n)/grid))
        f = f.reshape(-1, 3)
    else:
        v, remap = np.unique(v, axis=0, return_inverse=True)
        f = remap.reshape(-1)[f]
        a, b, c = np.sort(f, axis=1).T
        keep = (a != b) & (b != c)
        key = (a[keep].astype(np.int64)*len(v)+b[keep])*len(v)+c[keep]
        f = f[keep][np.unique(key, return_index=True)[1]]
    raw = bpy.data.meshes.new(asset)
    raw.from_pydata(v.tolist(), [], f.tolist())
    obj = bpy.data.objects.new(asset, raw)
    bpy.context.scene.collection.objects.link(obj)
    modifier = obj.modifiers.new('Silhouette', 'DECIMATE')
    modifier.ratio = min(1, target/len(f))
    modifier.use_collapse_triangulate = True
    result = obj.evaluated_get(bpy.context.evaluated_depsgraph_get())
    reduced = result.to_mesh()
    v = np.array([p.co[:] for p in reduced.vertices])
    f = np.array([p.vertices[:] for p in reduced.loop_triangles])
    result.to_mesh_clear()
    bpy.data.objects.remove(obj, do_unlink=True)
    bpy.data.meshes.remove(raw)
    a, b, c = v[f].transpose(1, 0, 2)
    f = f[np.linalg.norm(np.cross(b-a, c-a), axis=1) > 1.e-8]
    used, f = np.unique(f, return_inverse=True)
    print('CC0', asset+suffix, len(f.ravel())//3, 'triangles', flush=True)
    budget = (400, 800) if '_trunk_' in suffix or suffix == '_trunk' else (250, 1200)
    assert budget[0] <= f.size//3 <= budget[1], (asset, f.size//3)
    return v[used], f.reshape(-1, 3)


def normalize(v, size, base=0):
    return ((v-v.min(0))/np.ptp(v, axis=0)-[.5, 0, .5])*size + [0, base, 0]


def rocks():
    for name, source, res, size, base, palette in [
        ('AlpineBoulder', 'boulder_01', 0, (3.1, 2.6, 3.6), -.38, ('334357','638487','bdb69a','efd9a7')),
        ('SeaStackRock', 'coast_rocks_01', 92, (9, 5.3, 7), -1.35, ('132f4c','28576a','835c51','ddae7e')),
        ('GorgeCliffRock', 'coast_land_rocks_02', 90, (6, 4.72, 11), -1.04, ('503449','8b4036','c46240','f5be82')),
    ]:
        v, f = scan(source, 740, grid=res)
        v = normalize(v, size, base)
        if name == 'GorgeCliffRock':
            v = v[:, [2,1,0]] * [1,1,-1]
        x, y, z = v.T
        h = (y-base)/size[1]
        if res:
            # Rounded mass under a terraced crest, with local dip along the bedding.
            h = np.clip(1-(1-h)**1.46, 0, 1)
            h -= .024*np.sin(h*tau*4+.41*x+.21*z)
            y[:] = h*size[1]+base
        band = np.sin(5*y+.6*x+.31*z)
        t = h + .063*np.sin(2*x-z) + (.11 if name == 'GorgeCliffRock' else .027)*band
        colors = wash(palette, t)
        if res:
            # Exposed ochre ledges, cool tidal shadows and discontinuous moss on the cap.
            moss = np.clip((h-.76)*4.8 + .56*np.sin(2*x+z) + .41*np.cos(3*z), 0, 1)[:, None]
            colors += moss*(wash(('365d46','639e40','b6d665'), .63*t+.25*np.sin(x+z))-colors)
        p = Part('CC0_'+name)
        p.add(colors, v, f, STONE, True)
        if res:
            # Close the visible perimeter down to the tide / soil.
            edges = np.sort(np.vstack([f[:,[0,1]], f[:,[1,2]], f[:,[2,0]]]), axis=1)
            edges, counts = np.unique(edges, axis=0, return_counts=True)
            indices, border = np.unique(edges[counts == 1], return_inverse=True)
            feet = v[indices].copy()
            feet[:,1] = base-.16
            feet[:,[0,2]] *= 1.09
            k = len(indices)
            p.add(np.vstack((colors[indices], wash(palette, np.zeros(k)))), np.vstack((v[indices],feet)),
                  [(a,b,b+k,a+k) for a,b in border.reshape(-1,2)], STONE, True)


def hollow():
    p = Part('CC0_HollowSecretTrunk')
    v, f = scan('dead_tree_trunk', 1090)
    # Stand the log on end. Unbend the scanned centreline, flare the roots and
    # cut away both end caps and an arched opening towards the path (+Z).
    u, a, b = v.T
    y = (u+1.52)*1.9
    x = (a-.078-.028*u*u)*18
    z = (b+.019-.016*u)*18
    r = np.hypot(x, z)
    scale = (1.84 + .77*np.exp(-y*1.7) + .48*(r-1.8))/np.maximum(.01, r)
    v = np.column_stack([x*scale, y-.32, z*scale])
    x, y, z = v.T
    keep = (r > 1.14) & (y < 4.75+.28*np.sin(4*x+z)) & ~(
        (z > .4) & (x*x + np.maximum(0, y-1.55)**2 < 1.06))
    f = f[keep[f].all(axis=1)]
    used, indices = np.unique(f, return_inverse=True)
    p.add(wash(('483039','743a26','b76936','d59754'), .42+.16*np.sin(x*6+z*9)+.075*y)[used],
          v[used], indices.reshape(-1,3), BARK, True)
    # Return the cut edge into an amber inner wall, including the arched lintel.
    for i in range(22):
        a = .78 + (tau-1.56)*i/22
        b = .78 + (tau-1.56)*(i+1)/22
        p.loft(('512335','a25732','ffd078'), [
            [(r*sin(t), h+.13*sin(t*7)*h, r*cos(t)) for t,r in ((a,r0),(b,r0),(b,r1),(a,r1))]
            for h,r0,r1 in [(-.21,1.54,2.26),(1.8,1.47,1.86),(4.48,1.38,1.87)]], BARK)
    for s in SIDES:
        p.tube(('6d3429','e4964c','884129'), [(s*1.45,-.1,2),(s*1.32,1.55,1.38),
               (s*1.03,2.46,1.33),(s*.61,2.93,1.5),(0,3.17,1.66)], [.53,.41,.36,.28,.23], 9, BARK)
    for i, (a,b) in enumerate(circle(9)):
        if b < .74:
            p.tube(('854229','59302a'), [(1.57*a,1.7,1.57*b),(2.16*a,.49,2.16*b),
                   (3.3*a,-.16,3.3*b)], [.25,.48,.1], 7, BARK)
        p.ball(('476739',MOSS,SAGE), (1.6*a,4.46+.23*sin(7*i*tau/9),1.6*b), (.79,.42,.75), 7, LEAF, .15)
    for s in SIDES:
        for i in range(5):
            p.ball(('395735',MOSS,SAGE),(s*(1.62-.34*i),2.42+.74*sin(i*.36),1.55),
                   (.31,.27,.32),6,LEAF,.14)
    pedestal(p, .78)


def snow_mantle(pine):
    height, angle = np.meshgrid(np.linspace(0, 1, 40), np.arange(32)*tau/32, indexing='ij')
    along, across = np.cos(angle), np.sin(angle)
    envelope = np.interp(height, [0,.035,.11,.28,.52,.78,.91,.97,1],
                         [.51,1.38,1.75,1.6,1.31,.97,.64,.44,.09])
    flutes = .13*np.sin(5*angle+7*height)+.081*np.cos(9*angle-11*height)
    crust = .055*np.sin(13*angle+29*height)*np.cos(6*angle-27*height)
    load = np.zeros_like(height)
    for index in range(31):
        azimuth = index*2.4+.37*sin(index*4.3)
        level = .074+index*.028+.043*sin(index*1.73)
        pitch = (height-level)/(.048+.012*cos(index*5))
        flank = angle-azimuth+.15*pitch*sin(azimuth)
        load += (.57+.23*sin(3.7*index))*np.exp(13*(np.cos(flank)-1)-pitch**2*.78)
    radius = envelope*(1+flutes+crust)+load*(1.43-.78*height)
    sweep = .18*height+1.54*height**2+.63*height**9
    hem = (.51*np.sin(3*angle+.4)+.26*np.sin(7*angle))*(1-height)**5
    points = np.stack((sweep+radius*along+.39*load,
                       1.26+10.37*height+hem-.52*load+.14*np.sin(4*angle+height*9)*(1-height),
                       .24*np.sin(5*height)+.88*radius*across), axis=2)
    # One continuous drift. Even its widest buried toe is inside the cone
    # r < 1.55 / tan(35 degrees), regardless of the tree's yaw on the slope.
    a = angle[0]
    scallop = .09*np.sin(3*a+.4)+.055*np.cos(7*a)
    bank = []
    for y, r, wind, lip in [(-1.55,1.89,0,0),(-1.12,2.12,.12,.13),(-.54,2.28,.19,.4),
                            (-.08,2.31,.23,.67),(.31,2.22,.19,.84),(.61,2.01,.12,1)]:
        edge = r+scallop+.08*lip*np.sin(5*a+1.8*y)
        bank.append(np.stack((wind+edge*np.cos(a),y+lip*.19*np.sin(3*a),.96*edge*np.sin(a)),axis=1))
    blend = np.minimum(height/.135,1)
    blend = blend**2*(3-2*blend)
    shoulder = 1.78+scallop-.23*np.sin(4*angle+height*9)
    drift = np.stack((.08+shoulder*along,.9+11*height+.17*np.sin(3*angle),.94*shoulder*across),axis=2)
    points = np.concatenate((bank, drift+(points-drift)*blend[:,:,None]))
    normals = np.cross(np.gradient(points, axis=0), np.roll(points,-1,1)-np.roll(points,1,1))
    normals /= np.maximum(1e-8, np.linalg.norm(normals, axis=2, keepdims=True))
    light = np.pad(.451+.21*height+.29*flutes+.55*crust, ((len(bank),0),(0,0)), mode='edge')
    light += normals @ [-.197,.435,.136]
    light = np.maximum(light,.64-.33*np.maximum(0,points[:,:,1]-.7))
    pigment = wash(('403978','6771ba','91c5ec','ddf3ff','fff5d9'), light.ravel())
    pine.loft(pigment, points, PAPER, True)


def trees():
    pine = Part('CC0_JuhyoSnowPine')
    trunk, faces = scan('fir_tree_01', 530, 2, '_trunk_c')
    trunk = normalize(trunk, (1.07, 10.8, 1.1), -.23)
    trunk[:,0] += 1.65*(trunk[:,1]/11.6)**2
    bark = wash(('384965','50687b','638389'), trunk[:,1]/8)
    bark[trunk[:,1] < .86] = rgb('c4e1ff')
    pine.add(bark, trunk, faces, BARK, True)
    for index in range(9):
        bough = pine.at((0,2.38+.32*sin(index*4),0), yaw=index*2.4)
        reach = 1.72+.33*sin(index*1.6)
        bough.tube(('405269','738f9c'), [ZERO,(.95,-.24,0),(reach,-.76,0)], [.16,.13,.06], 6, BARK)
        for spray in range(3):
            side = (-1)**spray
            start = .49+.11*spray
            spread = .47-.076*spray
            bough.loft(('3f506a','547782','96b6d2','d4eeff'), [
                [(reach*distance,drop+rise*width,side*(offset+width*depth))
                 for depth,rise in ((-1,0),(0,.82),(1,0),(0,-.45))]
                for distance,drop,offset,width in ((start,-start*.51,0,.102),(start+.16,-start*.73,spread*.59,.237),
                      (start+.32,-.32-start*.64,spread,.16),(start+.37,-.43-start*.64,spread,.066))], LEAF, True)
    snow_mantle(pine)

    p = Part('CC0_AncientMotherBough')
    v, f = scan('jacaranda_tree', 760, suffix='_trunk')
    v += (0,0,.38)
    p.add(wash(('40253a','884339','cd8046'), .27+.055*v[:,1]+.1*np.sin(v[:,0]*13)), v, f, BARK, True)
    # Grow from the nearest *actual* fork, not from a floating radial crown.
    for i in range(13):
        a = i*2.4
        outward = Vector((cos(a),0,sin(a)))
        reach = 8.3-.37*i + .73*sin(4*a)
        end = outward*reach + Vector((.6,6.2+.4*i+1.21*sin(a*3),0))
        start = Vector(v[np.argmin(np.linalg.norm(v-(np.array(end)*.59), axis=1))])
        elbow = start.lerp(end, .55)+Vector((-.6*sin(a),-.25,.6*cos(a)))
        p.tube(('603035','98553e'), [start, elbow, end, end+outward], [.31,.26,.14,.045], 7, BARK)
        petal = ('e34a71', 'ff93a5', 'ffd9c4') if i%2 else ('e94261','ff8495','ffc6b7')
        for j in range(3):
            center = end + Vector((1.55*sin(a+j*2.09), .64*cos(j*2+a), 1.44*cos(a+j*2.09)))
            p.ball(petal, center, (2.58,1.72,2.35), 7, PAPER, .19)
        if i < 9:
            for j in range(3):
                tip = end+outward*(1.96+j*.52)+Vector((sin(a)*j*.52,0,-cos(a)*j*.52))
                drop = 2.62+.81*sin(a+j)
                p.tube(petal, [tip, tip+Vector((.24,-drop*.49,0)), tip+Vector((.45,-drop,0))],
                       [.51,.31,.068], 5, PAPER)
                for k in range(3):
                    p.ball(petal, tip+Vector((.22*k,-drop*(.45+.23*k),.19*cos(j+k))),
                           (.55-.11*k,.59-.08*k,.56-.12*k),6,PAPER,.17)


def fittings():
    p = Part('CC0_ForestFern')
    v, f = scan('fern_02', 1024)
    v *= 1.7
    p.add(wash(('154738','3c923c','96d343','dfef76'), v[:,1]*1.25+.17*np.sin(v[:,0]*11)+.09),
          v, f, LEAF, True)

    p = Part('CC0_GinzanGasLamp')
    v, f = scan('Lantern_01', 710, suffix='_brass')
    p.add(wash((BLUE,BRONZE,GOLD,INK), v[:,1]*3.6), v*6.7+[0,2.45,0], f, TILE, True)
    p.turn((INK,BLUE,JADE), ZERO, [(-.18,.34),(.22,.33),(.35,.24),(.76,.22),(.91,.125),
           (2.14,.086),(2.29,.18),(2.42,.39),(2.48,.39)], 10, TILE)
    for y, r in ((.27,.31),(.83,.21),(2.31,.24)):
        p.turn(GOLD, (0,y,0), [(0,r),(.064,r)], 10, TILE)
    p.turn(SNOW, (0,3.57,0), [(0,.46),(.1,.51),(.22,.34),(.33,.14)], 10, PAPER, True)
    core = Part(None, p.node, glow=True)
    core.turn(('ed7125','fff7a3',GOLD), (0,2.85,0), [(0,.153),(.12,.225),(.29,.226),(.53,.16)], 12, PAPER, True)

    p = Part('CC0_CausewayTimber')
    v, f = scan('modular_wooden_pier', 790, 1, '_planks')
    v = normalize(v, (4, .17, 4), -.17)
    p.add(wash(('4e3433','aa6a45','da9653'), .76+v[:,1]*3+.14*np.sin(v[:,2]*8)), v, f, WOOD)
    for s in SIDES:
        p.box(CEDAR, (1.54*s,-.28,0), (.36,.38,4))
        for t in SIDES:
            p.turn((SLATE,ROCK), (s*1.54,0,1.45*t), [(-2.15,.41),(-.67,.3),(-.43,.39)], 7, STONE)


def pedestal(p, h):
    p.turn((SLATE,ROCK,STRAW), ZERO, [(-.12,.49),(.18,.62),(h-.16,.44),(h,.59)], 9, STONE)
    p.turn((MOSS,SAGE), ZERO, [(h-.08,.61),(h+.025,.57)], 10, LEAF)
    for j, (a,b) in enumerate(circle(7)):
        p.ball(('396337',SAGE), (.49*a,h-.06,.49*b), (.23,.145,.21), 6, LEAF, .12)


def shide(frame, length):
    folds = [(0,0,0),(-.09,.26,.03),(.098,.356,.09),(-.028,.57,.09),(.16,.662,.14),(.04,1,.21)]
    frame.add(wash(('e1dcff',MILK,'ffffff'), np.repeat(np.linspace(0,1,len(folds)),2)),
              [(length*(offset+side*.105),-length*drop,length*depth)
               for offset,drop,depth in folds for side in SIDES],
              [(index,index+1,index+3,index+2) for index in range(0,10,2)], PAPER)


def gilt_blossom(frame, radius):
    for petal in range(8):
        frame.at(roll=petal*pi/4).add([rgb(tint) for tint in (GOLD,LIGHT,GOLD,BRONZE)],
            [(east*radius,rise*radius,depth*radius) for east,rise,depth in
             ((0,.13,0),(-.174,.52,.12),(0,1,.016),(.174,.52,.12))],[(0,1,2),(2,3,0)],TILE)
    frame.at(tilt=pi/2).turn((BRONZE,LIGHT),ZERO,[(0,.282*radius),(.21*radius,.175*radius)],10,TILE,True)


def torii():
    gate = Part('GreatSeaTorii')
    for side in SIDES:
        axis = 6.8*side
        for depth in (0,-3.55,3.55):
            scale = .55 if depth else 1
            height = 9.38 if depth else 19.29
            post = gate.at((axis,0,depth))
            post.turn((SLATE,'716974',ROCK), ZERO, [(-2.65,1.56*scale),(-.24,1.56*scale),
                      (.17,1.38*scale),(.29,1.23*scale)], 12, STONE, True)
            post.turn((WINE,RED,'fa4822',RED), ZERO, [(.28,1.05*scale),(4,1.04*scale),
                      (height*.76,.99*scale),(height,.93*scale)], 16, WOOD, True)
            post.turn(('101127','2d2937','141626'),ZERO,[(.26,1.19*scale),(.48,1.19*scale),
                      (.64,1.12*scale),(2.36*scale,1.1*scale)],16,TILE,True)
            post.turn((BRONZE,GOLD),ZERO,[(2.36*scale,1.13*scale),(2.52*scale,1.13*scale)],16,TILE,True)
            post.turn((WINE,INK,BLUE),ZERO,[(height-.44,1.01*scale),(height-.17,1.18*scale),
                      (height,1.18*scale)],12,TILE,True)
            if depth:
                post.turn((GOLD,BRONZE),ZERO,[(height,.58),(height+.17,.43),(height+.31,.12)],10,TILE)
        for level in (3.67,8.45):
            gate.box((WINE,RED,FLAME), (axis,level,0), (.79,.69,9.44))
            for end in SIDES:
                gate.box(INK, (axis,level,end*4.69), (.83,.73,.36), TILE)
                gate.box(GOLD, (axis,level,end*4.89), (.66,.56,.06), TILE)
        gate.box((WINE,RED), (axis,19.39,0), (2.2,.43,2.18))
    gate.box((RED,FLAME), (0,16.85,0), (21.94,1.3,1.16))
    for side in SIDES:
        gate.box(INK,(10.96*side,16.85,0),(.53,1.36,1.24),TILE)
        gate.box(GOLD,(11.24*side,16.85,0),(.08,1.12,1.02),TILE)
    for width,base,thickness,depth,pigment in [(13.2,19.5,.87,2.08,RED),(13.52,20.37,.14,2.32,GOLD),
                                                (13.78,20.51,.4,2.63,INK),(14,20.91,.19,2.85,BLUE)]:
        gate.loft(pigment, [[(position*width,base+.9*(position*width/14)**4+rise,sign*depth/2)
                              for rise,sign in ((0,-1),(0,1),(thickness,1),(thickness,-1))]
                             for position in np.linspace(-1,1,17)], TILE if base>20 else WOOD)
    gate.box(WINE,(0,18.52,0),(1.46,2.06,1.12))
    for facing in (0,pi):
        front = gate.at(yaw=facing)
        front.box((BRONZE,GOLD,LIGHT),(0,18.49,.66),(1.89,2.69,.25),TILE)
        front.box('103e4a',(0,18.49,.81),(1.61,2.42,.08),TILE)
        gilt_blossom(front.at((0,18.49,.864)),.549)
        for level in (-.779,.757):
            front.tube(GOLD,[(offset,18.46+level+rise,.88) for offset,rise in
                       ((-.5,-.04),(-.12,-.04),(.26,-.04),(.44,.08),(.33,.24),(.16,.16))],
                       [.03,.066,.077,.068,.05,.017],5,TILE)
        for strand,tint in enumerate((HONEY,STRAW,'d18838')):
            braid = []
            for offset in np.linspace(-6.62,6.62,81):
                phase = offset*5.1+strand*tau/3
                braid.append((offset,17.1+1.47*(offset/6.62)**2+.113*cos(phase),1.06+.113*sin(phase)))
            front.tube(tint,braid,.138,5,CLOTH)
        for side in SIDES:
            front.turn((BRONZE,STRAW,BRONZE), (6.8*side,18.53,0), [(-.27,1.06),(0,1.14),(.29,1.06)],16,CLOTH)
            for offset in (1.08,2.86,4.69):
                level = 17.1+1.47*(offset/6.62)**2
                shide(front.at((offset*side,level,1.17),roll=.07*side), .86+offset*.08)
            for offset in (1.94,3.84,5.53):
                level = 17.1+1.47*(offset/6.62)**2
                front.turn((HONEY,STRAW,BRONZE), (offset*side,level,1.07),
                           [(-.83-.094*offset,.226),(-.39,.12),(-.31,.18),(-.22,.14),(0,.14)], 7, CLOTH)


def stage():
    p = Part('KiyomizuStage')
    xs, zs = range(-14,15,4), range(-10,11,4)
    for x in xs:
        for z in zs:
            p.box((INK,CEDAR,OAK), (x,-9.47,z), (.81,17.06,.81))
            p.box((SLATE,ROCK), (x,-17.5,z), (1.08,1,1.08), STONE)
            p.box(HONEY, (x,-1.83,z), (1.67,.54,1.18))
        p.box(OAK, (x,-1.21,0), (.91,.84,21.85))
    for y in (-15,-11.32,-7.65,-4,-2.21):
        for z in zs:
            p.box((CEDAR,OAK), (0,y,z), (31.62,.44,.39))
        for x in xs:
            p.box((CEDAR,OAK), (x,y+.37,0), (.41,.37,21.89))
    for z in range(-10,11):
        p.box(CEDAR, (0,-.64,z), (31.9,.52,.36))
    pitch = 22/45
    for i in range(-22,23):
        p.box(('c8773f',HONEY,'db8849')[i%3], (0,-.145,i*pitch), (32,.29,pitch))
    # The landward central bays are left open to enter from the cliff.
    for s in SIDES:
        for count, half, edge in [(10,15.7,p.at((0,0,10.72*s))), (7,10.72,p.at((15.7*s,0,0),yaw=pi/2))]:
            gap = 2*half/count
            for i in range(count+1):
                if count == 7 and i in (0,count) or count == 10 and s < 0 and i == 5:
                    continue
                post = edge.at((i*gap-half,0,0))
                post.box(OAK, (0,.63,0), (.27,1.26,.27))
                post.turn((BLUE,JADE,GOLD), ZERO, [(1.22,.21),(1.32,.15),(1.44,.175),(1.64,.03)], 7, TILE)
            for y,w in ((.21,.18),(.65,.117),(1.06,.18)):
                if count == 10 and s < 0:
                    for t in SIDES:
                        edge.box(HONEY, (t*gap*3,y,0), (gap*4,w,w))
                else:
                    edge.box(HONEY, (0,y,0), (2*half,w,w))


def lantern(p, x, y, z, scale=1, glow=None):
    lamp = p.at((x,y,z))
    paper = lamp if glow is None else glow.at((x,y,z))
    paper.turn(('ef5321','ffbf4a','fff2a3','ff992e'), ZERO,
               [(scale*level,scale*radius) for level,radius in
                ((-.53,.22),(-.31,.38),(.04,.42),(.37,.36),(.53,.22))], 9, PAPER, True)
    for side in SIDES:
        lamp.turn(INK, (0,side*.54*scale,0), [(-.068*scale,.24*scale),(.068*scale,.24*scale)], 8, WOOD, True)
    lamp.tube(GOLD, [(0,-.54*scale,0),(0,-.94*scale,0)], [.035*scale,.09*scale], 5, CLOTH)


def snow_eaves(house, level, width, depth, top):
    outline = [(-1,-1),(-.76,-1),(-.48,-1),(-.22,-1),(0,-1),(.22,-1),(.48,-1),(.76,-1),
               (1,-1),(1,-.54),(1,0),(1,.54),(1,1),(.76,1),(.48,1),(.22,1),
               (0,1),(-.22,1),(-.48,1),(-.76,1),(-1,1),(-1,.54),(-1,0),(-1,-.54)]
    def contour(inset, rise, curl, drift=0):
        return [(east*(width-inset),level+rise+curl*(east*south)**4+drift*sin(index*2.41+level),
                 south*(depth-inset)) for index,(east,south) in enumerate(outline)]
    house.loft((INK,BLUE,'2d7e82'),[contour(.09,-.29,.44),contour(0,-.09,.44),
               contour(.03,.008,.44),contour(1.42,.37,.022)], TILE)
    snow = [contour(.015,-.012,.45,.063),contour(-.064,.115,.45,.056),contour(.15,.246,.42,.042)]
    if top:
        snow.extend([contour(1.61,.55,.21),contour(depth-1.25,1.72,.05),contour(depth-.18,2.14,0)])
        house.box(BLUE,(0,level+2.16,0),((width-depth)*2+1.21,.31,.69),TILE)
        house.box(SNOW,(0,level+2.39,0),((width-depth)*2+1.38,.21,.73),PAPER)
    else:
        snow.append(contour(1.42,.48,.022))
    house.loft(SNOW,snow,PAPER,True)
    for side in SIDES:
        for index in range(-10,11):
            fraction = index/10.4
            house.at((fraction*width,level-.136+.44*fraction**4,side*depth),tilt=pi/2).turn(
                (BLUE,'40898a'),ZERO,[(-.105,.109),(.105,.109)],6,TILE,True)


def shoji(p, x, y, z, w, h, count, glow=None, upper=False):
    pane = p.at((x,y,z))
    if glow is None:
        pane.box(('f89742','fff6ae'), ZERO, (w,h,.1), PAPER)
    else:
        low, high = ('dc7136','ffe6a4') if upper else ('ed7326','ffde77')
        glow.add([rgb(tint) for tint in (low,low,high,high)],
                 [(x+east*w/2,y+rise*h/2,z+.05) for east,rise in ((-1,-1),(1,-1),(1,1),(-1,1))],
                 [(0,1,2,3)], PAPER)
    def inlay(c, x, y, z, a, b):
        pane.add(c, [(x-a,y-b,z),(x+a,y-b,z),(x+a,y+b,z),(x-a,y+b,z)], [(0,1,2,3)], WOOD)
    for index in range(count+1):
        if upper and index*2 == count:
            continue  # the wider meeting stile covers this line
        fine = upper and index not in (0,count)
        inlay('b66b42' if fine else CEDAR,w*(index/count-.5),0,.065,.022 if fine else .036,h/2)
    for fraction in ((-.5,-.25,0,.25,.38,.5) if upper else (-.5,-.22,.28,.5)):
        fine = upper and abs(fraction) < .5
        inlay('c17a4a' if fine else OAK,0,h*fraction,.073,w/2,.019 if fine else .045)
    if upper:
        # Recessed paper, a heavier meeting stile and a fine double transom.
        inlay(CEDAR,0,0,.082,.039,h/2)
        inlay(HONEY,.021,0,.085,.009,h/2)
        inlay(CEDAR,0,h*.349,.09,w/2,.016)


def veranda(face, half, level, depth, bays):
    edge = face.at((0,level,depth+1.09))
    for index in range(bays*4+1):
        offset = (index/(bays*2)-1)*(half+1.09)
        if index%4 == 0:
            edge.box((WINE,RED),(offset,.56,0),(.167,1.21,.17))
        else:
            edge.add(OAK,[(offset+side*.043,rise,0) for side,rise in ((-1,.26),(1,.26),(1,1),(-1,1))],
                     [(0,1,2,3)],WOOD)
    for rise in (.26,1.02):
        edge.box((WINE,'dc5032'),(0,rise,0),(half*2+2.32,.133,.158))


def firewood(rack):
    rack.box((CEDAR,OAK),(0,.067,0),(1.96,.134,.79))
    for s in SIDES:
        rack.box((CEDAR,HONEY),(s*.907,.53,.21),(.096,1.03,.12))
    # Stagger the bark, sapwood and heartwood across the cut ends.
    for row in range(3):
        for i in range(6-row):
            a = row*3.6+i*2.46
            log = rack.at(((i-2.5+row*.5)*.286,.272+row*.247,.05*cos(a)),tilt=pi/2,yaw=.04*sin(a))
            sap = ('ebb778','ffcf87','d99152')[(i+row)%3]
            log.turn((CEDAR,'643733',sap,BRONZE),ZERO,
                     [(-.36,.139),(.37,.141),(.379,.118),(.384,.044)],7,BARK,True)


def hinoki_pail(pail):
    pail.turn(('aa532c','ffc16b','ffdb8c','85452b','61312a'),ZERO,
              [(0,.287),(.47,.342),(.491,.30),(.437,.283),(.075,.244)],12,WOOD,True)
    for h,r in ((.09,.308),(.372,.344)):
        pail.turn(('48303a','976142'),ZERO,[(h-.022,r),(h+.022,r+.006)],12,TILE,True)
    pail.tube(HONEY,[(-.3,.41,0),(-.31,.61,0),(-.21,.75,0),(.21,.75,0),(.31,.61,0),(.3,.41,0)],.028,5)


def bath_sign(house, glow):
    # Hang the backlit crest directly above the entrance. The lower bays
    # are shared with the street stalls and their projecting parasols.
    pos = (0,6.48,4.54)
    sign = house.at(pos)
    glow.at(pos).box(('f39437','ffdf8b'),ZERO,(1.22,1.57,.35),PAPER)
    for side in SIDES:
        sign.box((WINE,OAK),(0,.79*side,0),(1.51,.122,.57))
        sign.box(CEDAR,(.58*side,0,0),(.089,1.57,.44))
        sign.box(BRONZE,(.426*side,0,.19),(.039,1.49,.057))
        sign.box(INK,(.42*side,.997,0),(.055,.34,.065))
        for i in range(-3,4):
            sign.add(CEDAR,[(side*x,i*.2+y,.208) for x,y in
                     ((.42,-.018),(.56,-.018),(.56,.018),(.42,.018))],[(0,1,2,3)],WOOD)
    for y in (-.59,.59):
        sign.box(OAK,(0,y,.19),(1.09,.046,.054))
    sign.tube(WINE,[(-.31,-.19,.201),(-.21,-.353,.201),(0,-.384,.201),
                    (.21,-.353,.201),(.31,-.19,.201)],.041,6)
    for i in (-1,0,1):
        sign.tube(WINE,[(i*.182+.034*sin(j*1.73),-.16+.135*j+.066*(1-abs(i)),.213)
                         for j in range(5)],[.023,.043,.041,.034,.012],5)


def bathhouse():
    house = Part('GinzanBathhouse')
    glow = Part(None,house.node,glow=True)
    house.box((SLATE,ROCK), ZERO, (14.5,1.1,8.7), STONE)
    for floor in range(3):
        level, width, depth = floor*3.85+.54, 7-.48*floor, 4-.33*floor
        house.box(('452539',CEDAR), (0,level+1.83,0), (2*width,3.66,2*depth))
        house.box((INK,OAK), (0,level+.025,0), (2*width+2.38,.24,2*depth+2.38))
        for yaw,half,wall,bays in [(0,width,depth,5),(pi,width,depth,5),
                                   (pi/2,depth,width,3),(-pi/2,depth,width,3)]:
            face, light = house.at(yaw=yaw),glow.at(yaw=yaw)
            for index in range(bays):
                offset = ((index+.5)*2/bays-1)*half
                entry = floor == 0 and yaw == 0 and index == 2
                shoji(face,offset,level+(1.53 if entry else 1.77),wall+.023,
                      2*half/bays-.226,2.76 if entry else 2.47,10 if entry else (6 if floor else 5),
                      light,upper=floor>0)
            for index in range(bays+1):
                offset = (2*index/bays-1)*half
                face.box(('492436',OAK),(offset,level+1.73,wall+.128),(.21,3.28,.255))
            face.box((WINE,CEDAR),(0,level+3.064,wall+.17),(2*half+.42,.19,.34))
            if floor:
                veranda(face,half,level,wall,bays)
        for side in SIDES:
            offset = (width-.44)*side
            lantern(house,offset,level+2.53,depth+.69,.84,glow)
            house.tube(INK,[(offset,level+2.98,depth+.69),(offset,level+3.36,depth+.69)],.033,5)
        snow_eaves(house,level+3.31,width+1.71,depth+1.77,floor==2)
    for index in range(-2,3):
        cloth = house.at((index*.661,3.37,4.83))
        cloth.loft((WINE,'ef3324','b21d23'), [[(side*.319,rise+side*bias,billow+thick*.026)
                  for side,thick in ((-1,-1),(1,-1),(1,1),(-1,1))]
                  for rise,billow,bias in ((-1.04+.043*cos(index*2),.14,.046*sin(index)),(-.6,.04,0),(0,0,0))],CLOTH)
        cloth.tube(MILK,[(-.176,-.59,.116),(-.11,-.684,.116),(.102,-.684,.116),(.176,-.59,.116)],.025,4,PAPER)
        for offset in (-.09,0,.09):
            cloth.tube(MILK,[(offset,-.536,.11),(offset+.027,-.42,.099),(offset-.022,-.302,.094)],.017,4,PAPER)
    house.box((CEDAR,OAK),(0,3.42,4.7),(4.6,.23,1.64))
    for side in SIDES:
        house.box((WINE,RED),(side*2.11,1.98,5.02),(.24,2.72,.26))
        lantern(house,side*2.56,2.54,4.81,1.07,glow)
        house.tube(INK,[(side*2.56,3.11,4.81),(side*2.56,3.77,4.81)],.029,5)
    for index in range(3):
        house.box(ROCK,(0,.1+index*.2,5.98-index*.36),(4.74,.23,.38),STONE)
    bath_sign(house,glow)
    firewood(house.at((-5.29,.685,4.59)))
    for x,z,yaw in ((3.46,4.67,-.37),(4.26,4.58,.76),(-3.38,4.56,.29)):
        hinoki_pail(house.at((x,.685,z),yaw=yaw))
    for offset,height in ((-4.4,15.52),(3.1,14.78)):
        stack = house.at((offset,height,-1.42))
        stack.box(('493037',OAK), (0,-1.92,0), (1.23,3.84,1.23))
        for rise in (-1.48,-.15):
            stack.box(BLUE,(0,rise,0),(1.42,.21,1.42),TILE)
        for side in SIDES:
            stack.box(SNOW,(side*.641,0,0),(.21,.164,1.48),PAPER)
            stack.box(SNOW,(0,0,side*.64),(1.08,.164,.2),PAPER)
            phase = .46*offset+side*.68
            stack.tube(('a9bada','f1fafc','c8deef'),
                       [(side*.231+.024*step**2+.31*sin(step*1.17+phase),step*(.394+side*.073),
                         .29*sin(step*.83+phase)) for step in range(9)],
                       [.047,.137,.215,.157,.236,.219,.124,.051,.008], 6, PAPER)


def harvest(side):
    # A pole tied to the projecting gable, with paired ears in split husks.
    side.tube((CEDAR,HONEY),[(-4.64,3.75,5.48),(4.64,3.75,5.48)],.069,7)
    for s in SIDES:
        side.box(OAK,(s*4.49,3.72,5.29),(.161,.165,.63))
        for j in range(5):
            phase = j*3.71+s
            braid = side.at((s*(1.34+j*.67),3.76,5.48),roll=.095*sin(phase))
            drop = .45+.104*cos(phase)
            braid.tube(STRAW,[(0,.057,0),(0,-drop,0)],[.038,.074],5,LEAF)
            for leaf in SIDES:
                ear = braid.at((0,-drop,0),roll=leaf*(.21+.099*cos(phase)))
                ear.turn(('b7561c','ffad24','ffe570'),ZERO,
                         [(-.73,.039),(-.58,.122),(-.2,.14),(-.06,.096)],7,LEAF,True)
                ear.add([rgb(c) for c in ('c78a3e','ecba52','fff09a','d7a643','b4853a')],
                        [(0,.14,0),(-.115,-.12,.127),(.081,-.195,.135),
                         (.235*leaf,-.46,.18),(.029,-.036,.16)],[(0,1,4),(4,1,2),(0,4,2),(1,3,2)],LEAF)
            braid.turn(WINE,(0,-drop+.065,0),[(-.04,.091),(.04,.087)],6,CLOTH,True)


def gassho():
    p = Part('GasshoWatermill')
    p.box((SLATE,ROCK), ZERO, (10.5,.96,10.28), STONE)
    p.box((CEDAR,OAK), (0,2.18,0), (10,3.65,10))
    for s in SIDES:
        side = p.at(yaw=pi if s<0 else 0)
        side.loft((OAK,CEDAR), [[(a*x,h,z) for a,z in ((-1,4.72),(1,4.72),(1,5),(-1,5))]
                                for x,h in ((5,3.91),(.14,12.63))])
        for i in range(-3,4):
            side.box(CEDAR, (i*1.5,2,5.11), (.18,3.75,.24))
        for x in (-2.26,2.26):
            shoji(side,x,2.22,5.12,3.63,1.74,7)
        for y,w in ((5.53,5.8),(8.05,3.24),(10.36,1.14)):
            shoji(side,0,y,5.07,w,1.48,int(w*2))
            side.box(CEDAR,(0,y-.88,5.13),(w+1.22,.24,.36))
        for z in range(-4,5,2):
            side.box(CEDAR,(5.04,2,z),(.24,3.86,.25))
        harvest(side)
        roof = p.at((s*2.8,8.23,0),roll=s*.542)
        roof.box(('663331','c77b32','ffe483'), ZERO,(1.2,11.46,12.82),LEAF)
        for z in range(-6,7):
            roof.box(('854524','e2a849'),(s*.596,0,z),(.088,11.54,.14),LEAF)
        for y in (-4.86,-2.24,1.24,4.46):
            roof.box('a06631',(s*.61,y,0),(.18,.17,12.91))
    p.box(CEDAR,(0,13.28,0),(1.61,.46,13.36))
    for z in range(-6,7,2):
        for s in SIDES:
            p.at((0,13.39,z),roll=s*.72).box(OAK,ZERO,(.21,2.2,.21))
    # The street racks use both window bays. Stack logs at the gable return.
    p.box((SLATE,ROCK),(-5.52,.2,5.64),(2.12,.46,1.04),STONE)
    firewood(p.at((-5.52,.43,5.64)))
    # farmhouseShell() hides everything from the axle to the end of this batch.
    # Two rims straddle individual buckets and share a through axle along X.
    wheel = p.at((6.48,2.63,.17),yaw=pi/2)
    wheel.tube(CEDAR,[(0,0,-1.96),(0,0,1.49)],.28,10)
    for s in SIDES:
        wheel.at((0,0,.58*s),tilt=pi/2).hoop(OAK,ZERO,2.74,.18,28,6,WOOD)
    for i in range(18):
        arm = wheel.at(roll=i*tau/18)
        arm.box(HONEY,(0,2.78,0),(.2,.69,1.4))
        if i%2 == 0:
            arm.box(OAK,(0,1.38,0),(.23,2.77,.28))
    p.box(CEDAR,(6.52,5.85,-4.2),(1.49,.22,6.75))
    for x in (5.81,7.23):
        p.box(OAK,(x,6.04,-4.2),(.15,.54,6.75))
    p.box(AQUA,(6.52,6.09,-4.2),(1.31,.04,6.75),PAPER)


def windmill():
    p = Part('PetalWindmill')
    p.turn((SLATE,ROCK,'ffe9bd'), ZERO, [(-.63,4.56),(.52,4.38),(2,4.16),(10,3.08),(15.74,2.62)], 8, STONE)
    for i in range(8):
        side = p.at(yaw=(i+.5)*pi/4)
        side.tube(CEDAR,[(1.63,.47,3.99),(1.05,15.55,2.44)],.157)
        for y,z in ((4,3.59),(9,2.99),(13,2.68)):
            shoji(side,0,y,z,1.1,1.59,3)
    for y,r in ((.6,4.53),(6.53,3.84),(11,3.29),(15.24,3.16)):
        p.turn(OAK,(0,y,0),[(0,r),(.38,r)],8)
    p.turn((WINE,RED,ROSE), ZERO, [(15.64,4.38),(16.09,4.22),(18.84,1.22),(20,.24)], 8,TILE)
    p.ball((BRONZE,GOLD,LIGHT),(0,20,0),(.42,.63,.42))
    p.tube(OAK, [(0,12.36,2.14),(0,12.36,5.4)], .4,12)
    wheel = Part('PetalWheel',p.node,(0,12.36,4.9))
    wheel.at(tilt=pi/2).hoop(GOLD,ZERO,3.04,.094)
    for i in range(6):
        blade = wheel.at(roll=tau*i/6)
        blade.tube((OAK,HONEY),[(0,.43,0),(0,8.96,0)], [.19,.096])
        # Cambered, bifid petals with a central gold vein and curled tips.
        for s in SIDES:
            blade.loft((ROSE,PINK,BLUSH,MILK), [
                [(u*w*s,h+lift*u,z+t+u*s*.48) for u,t in ((0,0),(1,0),(1,.08),(0,.08))]
                for h,w,lift,z in [(1.12,.13,0,0),(4.6,1.42,0,.06),(7.2,2.05,0,.18),
                                   (8.82,1.36,.42,.12),(9.18,.64,.71,.08)]], CLOTH)
            blade.tube(GOLD,[(0,2,.2),(s*.52,5.61,.29+s*.17),(s*.82,8.94,.23+s*.31)], [.08,.063,.02], 5)
    wheel.ball((WINE,RED,FLAME),ZERO,(1.17,1.17,.73),12)
    wheel.ball((BRONZE,GOLD,LIGHT),(0,0,.58),(.63,.63,.42),10)


WISTERIA = [('52268b','9c53dc','e39beb','fff8df'), ('6b388e','bb67da','ffb7e6','fff9e8'),
            ('603aa6','986fe9','e0b8fd','fffbe9')]


def raceme(stem, length, seed, palette):
    """Stagger rounded florets around a drooping axis, with a few paired shoulders."""
    count = max(4,round(length/.264))
    pitch = length/count
    stem.tube(('4d6033','9965bb','f1d1ea'),
              [ZERO,(.026,-length*.5,.062*cos(seed)),(.1,-length+.52*pitch,.124*cos(seed))],
              [.027,.021,.012],3,BARK)
    for j in range(count):
        t = j/(count-1)
        angle = seed+j*2.4
        sway = .102*t*t+.042*sin(6*t+seed)
        for side in (SIDES if j == 1 or (j == 3 and count>6) else (1,)):
            r = (.201+.023*cos(3*angle))*(1-.45*t**2)
            x = sway+side*r*.48*cos(angle)
            z = .124*t*cos(seed)+side*r*.61*sin(angle)
            y = -pitch*(j+.48)+.026*side*sin(angle)
            # Broad equator and softly capped poles. Pink highlights curl
            # around each bell independently of the violet-to-cream wash.
            h = pitch*(.743-.13*t)
            light = t+.053*sin(angle*3+side)
            tones = wash(palette,np.array([light-.085,light+.061,light+.14]))
            stem.at((x,y,z),yaw=angle).loft(np.repeat(tones,6,axis=0),[
                [(size*r*cos(a+twist),rise*h,size*r*sin(a+twist)) for a in np.arange(6)*tau/6]
                for rise,size,twist in ((-1,.626,.44),(-.09,1,0),(1,.576,.44))],PAPER,True)


def vine_canopy(arch, side):
    # The foliage and both curtains grow on the outboard purlins only.
    # Even the inner racemes clear the outer face of the posts (|x|=3.35).
    for lane, axis, y, n in [(0,3.82,4.24,14),(1,4.24,3.93,9)]:
        trail = []
        for index in range(n):
            seed = 3.67*index+side+2.21*lane
            z = (index/(n-1)-.5)*12.96+.129*sin(seed)
            x = side*(axis+.054*cos(seed))
            top = y+.085*sin(seed*1.36)
            trail.append((x,top,z))
            length = 1.61+.56*cos(1.79*seed)+lane*.41+.17*sin(z)
            raceme(arch.at((x,top,z)),length,seed,WISTERIA[(index+lane)%3])
        arch.tube(('385633','73a146','3b5b36'),trail,.084,5,BARK)
    for j in range(23):
        z = (j-11)*.59
        phase = j*2.4+side
        x = 3.52+.28*cos(phase)
        y = 5.88-.108*x*x
        arch.ball(('25504a','548e42','a5cc61'), (side*x,y,z),(.58,.232,.58),6,LEAF,.16)
        # Paired leaflets over the lip, with lighter folded tips.
        shoot = arch.at((3.86*side,4.33+.09*sin(phase),z),yaw=side*pi/2)
        for s in SIDES:
            shoot.add([rgb(c) for c in ('396b42','76aa3c','c6db69','548e40','91c944')],
                      [ZERO,(.22*s,.07,.24),(.41*s,-.19,.62),(.04*s,-.12,.38),(.18*s,.09,.36)],
                      [(0,1,4),(1,2,4),(2,3,4),(3,0,4)],LEAF,True)


def pergola():
    arch = Part('WisteriaPergola')
    glow = Part(None,arch.node,glow=True)
    # Local Z follows the bridge. Leave headroom for the rising deck at
    # either end of a bay, as well as the camera on the central axis.
    def crown(x):
        return 5.84-.108*x*x

    for depth in (-6,-3,0,3,6):
        for side in SIDES:
            axis = 3.18*side
            arch.box((CEDAR,RED), (axis,2.23,depth), (.34,5,.35))
            arch.turn((SLATE,ROCK), (axis,0,depth),
                      [(-.48-.22*abs(depth),.36),(.32,.39),(.67,.26)], 8, STONE)
            arch.tube(OAK,[(axis,3.08,depth),(side*2.23,crown(2.23),depth)],.112)
            arch.box((WINE,HONEY),(axis,4.57,depth),(.66,.138,.48))
            lantern(arch,2.58*side,3.19,depth,.87,glow)
            arch.tube(INK,[(2.58*side,3.61,depth),(2.58*side,crown(2.58),depth)],.032)
            if depth%6 == 0:
                arch.tube(('4d4b29','718138'),[(axis+.218*cos(step),step*.28,.224*sin(step)+depth)
                          for step in range(18)],.056,5,BARK)
        arch.loft((CEDAR,HONEY,CEDAR), [[(x,crown(x)+dy,depth+dz) for dy,dz in
                  ((-.088,-.087),(.088,-.087),(.088,.087),(-.088,.087))]
                  for x in np.linspace(-4.28,4.28,17)])
    for side in SIDES:
        for x,w in ((1.26,.087),(2.56,.112),(3.18,.22),(3.82,.142),(4.24,.118)):
            arch.box((CEDAR,HONEY), (side*x,crown(x),0), (w,.13,13.44))
        vine_canopy(arch,side)


def ruin_paving(p):
    # Keep the whole walking surface flush. A single dark bed shows through
    # the recessed joints, so the inlays need no hidden backs or partitions.
    p.turn((SLATE,'7b8275','64675a'), ZERO, [(-1.38,9.45),(-.41,9.98),(-.04,10)], 40, STONE)
    p.turn(('bb9c77','e0cfa6'),ZERO,[(-.12,2.44),(0,2.44)],40,STONE)
    for r0,r1,bond,colors in [
        (2.44,2.71,1,(JADE,)), (2.71,5.59,2,('cfb696','d4b992','dfc69f','d0b996')),
        (5.59,5.81,1,(BRONZE,)), (5.81,8.69,1,('d1c6a5','d6c4a7','ddcda9','cac3a6')),
        (8.69,8.88,1,(GOLD,))]:
        for i in range(40):
            start,end = i*tau/40,(i+1)*tau/40
            if len(colors)>1:
                if i%bond == 0:
                    start += .004
                if (i+1)%bond == 0:
                    end -= .004
            p.add(colors[(i//bond)%len(colors)],
                  [(r*cos(a),0,r*sin(a)) for a,r in ((start,r0),(end,r0),(end,r1),(start,r1))],
                  [(0,1,2,3)],STONE)


def ruin_coping(p):
    # Individually chipped coping stones. Their lips break into two lower
    # courses at the old stairheads, outside the radius-10 playable disk.
    for i in range(40):
        block = p.at(yaw=-tau*i/40)
        phase = i*2.4
        nose = 10.11+.084*cos(phase)
        chip = .19+.134*sin(phase)
        foot = -.38+.067*sin(phase*4)
        # Tangential coordinates on each side follow the radial joints.
        outline = [(8.87,-.72),(9.03,-.97),(nose-chip,-.97),(nose,chip*1.4-.97),
                   (nose,.81),(nose-.115,.97),(9.01,.97),(8.87,.82)]
        face = ('a8ac92','ada891','b7b396','999f91','bab799')[i%5]
        wet = .42+.38*sin(phase*.76)
        rings, tint = [], []
        for y, inset, shade in [(foot,-.10,'515d67'),(-.091,0,'848473'),(0,-.064,face)]:
            row = []
            for j,(r,v) in enumerate(outline):
                x = r+inset*(1 if r>9.5 else -1)
                row.append((x,y,v*(x*.0787+inset)))
                moss = wet+.25*cos(phase+2*j)+.21*(r-9.45)
                tint.append(rgb(shade if moss<.65 else ('406153' if y<0 else '7d9a53')))
            rings.append(row)
        block.loft(np.array(tint),rings,STONE,True)
        if i%10 in (9,0,1):
            for step in range(2):
                reach = 10.24+.207*step+.042*sin(phase)
                top = -.192-.226*step
                block.loft(('525964','8f8e78','b9b598'),
                           [[(r,y,s*w) for r,s in ((9.81,-1),(end,-1),(end,1),(9.81,1))]
                            for y,end,w in [(top-.25,reach-.058,.761),(top-.049,reach,.778),
                                            (top,reach-.037,.736)]],STONE,True)
        elif wet>.47:
            for j in range(3):
                size = .19+.057*sin(phase+j*4)
                block.ball(('3e6046','759643','b5c766'),(nose-.018,-.14,-.37+j*.29),
                           (size,size*.77,size*1.3),5,LEAF,.12)
            for j in range(2):
                z = .29*j-.23
                block.tube(('91ae50','597a3e','405739'),
                           [(nose,.004,z),(nose+.071,-.22,z+.035),(9.97,-.64-.26*cos(phase+j),z+.12)],
                           [.086,.099,.017],5,LEAF)


def island():
    p = Part('SkyRuinIsland')
    ruin_paving(p)
    ruin_coping(p)
    p.hoop(GOLD, (0,-.58,0), 9.88,.074,40)
    for i,(x,z) in enumerate(circle(15)):
        j = i*tau/15
        cliff = p.at((x*6.73,-.72,z*6.73), yaw=-j)
        h = 3.87+1.7*cos(j*5)+.95*sin(j*3)
        cliff.loft(('2f405b','64657a','bfa179','6b983b'), [
            [(dx+r*a,y,r*b) for a,b in circle(6)]
            for y,r,dx in [(-h-2,.44,-2.58),(-h,1.88,-1.03),(-1.44,2.83,.07),(-.13,2.44,.32)]], STONE)
        if i%2 == 0:
            p.tube(('86a341','54472d','483349'), [(x*r,y,z*r+dz) for r,y,dz in [
                   (9.69,-.41,0),(9.96,-1.92,.13),(8.8,-3.27,.59),(7.7,-4.61,.28),
                   (6.84,-h-1,-.37),(5.82,-h-4.46,.41)]],[.36,.33,.24,.26,.15,.025],6,BARK)
    p.loft(('354165','414457','908371','b19c83'), [
        [(x*r*(1+.16*cos(i*7))+dx,y+.63*sin(i*4),r*z) for i,(x,z) in enumerate(circle(13))]
        for y,r,dx in [(-14.12,.44,-1.77),(-10.43,3.36,-.41),(-5.14,6.65,.26),(-.92,7.15,0)]], STONE)
    disc = Part('AstrolabeRing',p.node,(0,-6.34,0))
    disc.hoop((BRONZE,GOLD,JADE), ZERO, 9.27,.243,40)
    disc.hoop(GOLD, ZERO, 10.16,.08,40,4)
    for i in range(24):
        mark = disc.at(yaw=i*tau/24)
        mark.box(GOLD,(9.69,0,0),(1.16,.11,.122))
        if i%3 == 0:
            mark.at((10.25,0,0),roll=pi/4).box(JADE,ZERO,(.85,.85,.24),TILE)


TEMPLE_POSTS = [(-4.08,6.36),(4.08,6.36),(7.12,2.56),(7.12,-2.56),
                (4.08,-6.36),(-4.08,-6.36),(-7.12,-2.56),(-7.12,2.56)]


def temple_roof(hall, base, rim, crown, rise):
    profile = [(rim,0,1.21),(rim*.75+crown*.25,.1*rise,.45),
               (rim*.43+crown*.57,.33*rise,.11),(crown,rise,0)]
    sections = [(rim*.82,-.308,0),(rim,-.36,1.21),*profile]
    rings = [[] for section in sections]
    for index, (east,south) in enumerate(TEMPLE_POSTS):
        next_east,next_south = TEMPLE_POSTS[(index+1)%8]
        def ridge(scale, height, lift, fraction):
            return (scale*(east+(next_east-east)*fraction),base+height+lift*(2*fraction-1)**2,
                    scale*(south+(next_south-south)*fraction))
        edge = [ridge(*row,0) for row in profile]
        hall.tube((LIGHT,GOLD,BRONZE),edge,[.161,.145,.125,.097],6,TILE)
        hall.at(edge[0],yaw=atan2(east,south),tilt=.39).turn((BRONZE,GOLD,LIGHT),ZERO,
                [(-.1,.22),(.19,.237),(.62,.036)],7,TILE,True)
        for fraction in (.25,.5,.75):
            hall.tube(('5fbcb2','1d777b',BLUE),[ridge(*row,fraction) for row in profile],.068,5,TILE)
        lip = [ridge(*profile[0],fraction) for fraction in (0,.25,.5,.75,1)]
        hall.tube(GOLD,[(eastward,level-.174,southward) for eastward,level,southward in lip],.088,5,TILE)
        for ring,section in zip(rings,sections):
            ring.extend(ridge(*section,fraction) for fraction in (0,.25,.5,.75))
    hall.loft(('492738',INK,'287f84','329998','196975',BLUE),rings,TILE,caps=False)
    for ring,tint in ((rings[0],CEDAR),(rings[-1],BLUE)):
        hall.add(tint,ring[::4],[tuple(range(8))],TILE)


def temple():
    hall = Part('SanctuaryTemple')
    hall.loft((SLATE,ROCK,'d8c397'), [[(east*scale,level,south*scale) for east,south in TEMPLE_POSTS]
              for level,scale in ((-.59,1.37),(.18,1.37),(.24,1.29),(.49,1.29),(.56,1.215),(.77,1.215))],STONE)
    for index, (east,south) in enumerate(TEMPLE_POSTS):
        next_east,next_south = TEMPLE_POSTS[(index+1)%8]
        span = sqrt((next_east-east)**2+(next_south-south)**2)
        yaw = atan2(south-next_south,next_east-east)
        midpoint = Vector(((east+next_east)/2,0,(south+next_south)/2))
        post = hall.at((east,0,south),yaw=atan2(east,south))
        post.turn((WINE,RED,'fc572d',RED),ZERO,[(.76,.51),(1.52,.51),(5.88,.436),(6.94,.436)],12,WOOD,True)
        post.turn((SLATE,BLUE,JADE),ZERO,[(.77,.74),(1.12,.7),(1.26,.56)],8,STONE)
        for level in (1.26,6.55):
            post.turn((BRONZE,GOLD),ZERO,[(level,.548),(level+.17,.548)],12,TILE,True)
        for level,width,depth,tint in ((6.85,1.22,1.22,WINE),(7.11,2.12,1.08,RED),
                                        (7.37,1.58,2.35,GOLD),(7.63,2.76,1.76,WINE)):
            post.box(tint,(0,level,0),(width,.26,depth))
        bay = hall.at(midpoint,yaw=yaw)
        bay.box((WINE,RED),(0,7.98,0),(span+.12,.53,.67))
        bay.box(GOLD,(0,7.8,.35),(span,.085,.074),TILE)
        lantern(post,0,7.57,2.11,.85)
        post.tube(BRONZE,[(0,8,2.11),(0,8.88,2.11)],.043,5)
        upper = hall.at((east*.565,0,south*.565),yaw=atan2(east,south))
        upper.turn((RED,FLAME),ZERO,[(11.25,.317),(13.01,.297)],8)
        upper.box(GOLD,(0,13.1,0),(1.18,.24,1.18))
        upper.box(WINE,(0,13.37,0),(1.82,.31,1.46))
        gallery = hall.at(midpoint*.565,yaw=yaw)
        gallery.box((WINE,RED),(0,13.72,0),(span*.565+.09,.45,.57))
        gallery.box((INK,JADE),(0,11.43,0),(span*.565,.44,.38))
        if index in (0,4):
            continue
        rail = hall.at(midpoint*1.154,yaw=yaw)
        length = span*1.154
        rail.box((SLATE,'b4ad90'),(0,1.22,0),(length,.66,.28),STONE)
        rail.box(GOLD,(0,1.56,0),(length,.086,.34),TILE)
        rail.box((BLUE,JADE),(0,1.69,0),(length,.18,.42),STONE)
        for side in SIDES:
            rail.turn((SLATE,ROCK,STRAW),(.465*length*side,0,0),[(.76,.31),(1.76,.27),(1.93,.34),(2.11,.11)],6,STONE)
            rail.tube(GOLD,[(side*fraction*length,level,.156) for fraction,level in
                      ((.012,1.1),(.16,1.1),(.28,1.38),(.34,1.38),(.365,1.22),(.33,1.13),(.303,1.23))],
                      [.021,.047,.054,.052,.047,.036,.012],4,TILE)
    temple_roof(hall,8.53,1.51,.59,2.73)
    temple_roof(hall,14.21,1.13,.063,4.96)
    hall.turn((BRONZE,GOLD,LIGHT), (0,19.1,0), [(0,.73),(.55,.45),(.9,.68),(1.35,.44),(2.91,.06)],10,TILE)
    hall.box((CEDAR,WINE),(0,7.96,0),(14.24,.7,.81))
    sanctuary_bell(Part('SanctuaryBell',hall.node,(0,7.57,0)))


def sanctuary_bell(bell):
    bell.at(tilt=pi/2).hoop(GOLD,(0,0,.36),.61,.19,18)
    bell.turn((INK,'714331','c48840','a9753b','39746a','215657','a87939',GOLD),ZERO,
              [(-3.92,1.94),(-5.46,2.31),(-5.85,2.61),(-5.85,2.93),(-5.58,2.96),(-5.34,2.68),(-4.79,2.43),
               (-4.46,2.33),(-2.56,2.23),(-1.87,2.18),(-1.32,1.94),(-.96,1.48),(-.76,.56)],
              24,TILE,True)
    for level,radius,width in ((-5.65,2.94,.094),(-5.26,2.65,.064),(-4.74,2.44,.077),
                               (-2.62,2.26,.085),(-1.85,2.19,.081),(-1.23,1.89,.061)):
        bell.hoop(GOLD,(0,level,0),radius,width,24,5)
    for index in range(24):
        rib = bell.at(yaw=index*tau/24)
        rib.at((0,-2.22,2.198),tilt=pi/2).turn((BRONZE,GOLD,LIGHT),ZERO,
               [(-.05,.139),(.054,.136),(.146,.054)],6,TILE,True)
        if index%3 == 0:
            rib.tube(GOLD,[(0,-4.73,2.42),(0,-4.46,2.33),(0,-2.6,2.24)],.057,5,TILE)
    for index in range(4):
        badge = bell.at((0,-3.65,0),yaw=index*pi/2)
        badge.at((0,0,2.215),tilt=pi/2).turn((BRONZE,'316761',JADE),ZERO,
                 [(-.12,.83),(.16,.82),(.21,.67)],16,TILE,True)
        badge.at((0,0,2.39),tilt=pi/2).hoop(GOLD,ZERO,.766,.075,16)
        gilt_blossom(badge.at((0,0,2.452)),.656)
    bell.turn((INK,BRONZE),ZERO,[(-5.75,.16),(-3.91,.123)],10,TILE,True)
    bell.ball((INK,BRONZE,GOLD),(0,-5.83,0),(.48,.56,.48))



def koi_skin(p, profile):
    # Each row is (distance back from the joint, spine height, width, height).
    # Wash from rice-paper belly to a turquoise lateral line and a lapis back.
    points, colors, faces = [], [], []
    n = 20
    for j,(z,cy,w,h) in enumerate(profile):
        for i,(x,y) in enumerate(circle(n)):
            points.append((x*w,cy+y*h,z))
            t = (y+1)*.5 + .084*cos(1.61*z+3*x)
            colors.append(t)
            if j:
                a, b = (j-1)*n+i, (j-1)*n+(i+1)%n
                faces.append((a,b,b+n,a+n))
    faces += [tuple(reversed(range(n))),tuple(range(len(points)-n,len(points)))]
    pigment = wash(('70bdd4','fff9df','e4ffff','29bebb','144c79'), np.array(colors))
    for i,(x,y,z) in enumerate(points):
        if y > .57 and sin(1.28*z+.7*x)+.63*cos(x*2.2) > .72:
            pigment[i] = rgb(LIGHT if y > 2.08 else GOLD)
    p.add(pigment, points, faces, PAPER, True)


def koi():
    # Nose -Z. The tail and paired pectoral fins inherit the mid-body turn.
    root = joint('SkyKoiSpirit')
    head = Part('SkyKoiHead',root,(0,0,-6))
    mid = Part('SkyKoiMid',root,(0,0,-6))
    tail = Part('SkyKoiTail',mid.node,(0,0,10.65))
    koi_skin(head,[(-6.94,-.44,.61,.34),(-6.55,-.26,1.25,.85),(-5.6,-.12,1.93,1.56),
                   (-4.23,.06,2.23,2.07),(-2,.11,2.54,2.54),(.15,0,2.49,2.58),(.69,0,2.28,2.34)])
    koi_skin(mid,[(-.63,0,2.29,2.35),(0,0,2.45,2.55),(1.6,.03,2.63,2.77),(3.8,.08,2.52,2.75),
                  (6.24,.1,2.15,2.37),(8.48,.04,1.56,1.76),(10.64,.06,1.11,1.29),(11.22,.06,.89,1.06)])
    koi_skin(tail,[(-.57,.04,.87,1.06),(0,.06,1.13,1.31),(1.86,.11,.71,.9),(3.43,.31,.43,.65)])
    for s in SIDES:
        head.tube((GOLD,LIGHT,GOLD),[(s*2.53*cos(t),2.58*sin(t),.025+.28*cos(t))
                  for t in np.linspace(-1.45,1.48,15)],.083,6)
        tail.tube((GOLD,MILK,GOLD),[(s*1.134*cos(t),.06+1.31*sin(t),.01+.18*cos(t))
                  for t in np.linspace(-1.55,1.55,11)],.076,5)
    head.tube(BRONZE,[(-.69,-.51,-6.88),(0,-.58,-6.99),(.69,-.51,-6.88)],.073)
    for s,side in zip(SIDES,'LR'):
        for x,y,z,r,c in [(1.92,.34,-5.17,.55,GOLD),(2.11,.37,-5.23,.394,INK),(2.29,.53,-5.39,.135,MILK)]:
            head.ball(c,(s*x,y,z),(.72*r,r,r),8)
        head.tube((GOLD,LIGHT,MILK),[(s*.83,-.32,-6.69),(s*2.18,-.88,-6.25),
                  (s*3.31,-1.18,-4.71),(s*3.48,-.73,-2.19),(s*4.12,.13,.93),(s*4.58,.53,1.37)],
                  [.132,.14,.13,.091,.06,.018],6)
        head.tube(GOLD,[(s*1.67,1.87,-2.5),(s*2.46,.95,-1.15),(s*2.56,-.51,-1.19),
                        (s*1.89,-1.61,-2.14)],[.046,.15,.12,.02])
        for j in range(5):
            z = 1.81+1.41*j
            r = (2.64,2.6,2.46,2.18,1.86)[j]
            mid.tube((LIGHT,GOLD),[(s*r*.91,.96,z-.41),(s*r,.38,z+.29),(s*r,-.19,z+.36),
                                   (s*r*.95,-.76,z-.41)],[.028,.085,.086,.021],5)
        fin = Part('SkyKoiFin'+side,mid.node,(s*2.23,-.54,.56))
        fin.loft((JADE,AQUA,MILK,GOLD), [
            [(s*x,y+u*.21+v*.13,z+u*d) for u,v in circle(8)]
            for x,y,z,d in [(0,0,0,.67),(1.64,-.17,1.22,1.66),(3.42,-.12,2.44,1.78),
                            (4.81,.31,3.52,1.1),(5.74,1.06,5.75,.1)]], PAPER,True)
        fin.tube(GOLD,[(s*x,y,z) for x,y,z in [(0,.03,-.59),(1.64,-.33,-.42),(3.42,-.29,.72),
                 (4.81,.12,2.52),(5.74,1,5.67)]],[.122,.115,.09,.07,.017])
        tail.loft((BLUE,AQUA,'d0fffa',LIGHT), [
            [(x*w,s*(y+v*d),z) for x,v in circle(10)]
            for z,y,w,d in [(2.04,.31,.49,.59),(3.26,.83,.38,1.16),(5.06,1.79,.29,1.39),
                            (6.78,3.18,.23,1.01),(8.35,4.23,.05,.12)]],PAPER,True)
        tail.tube(GOLD,[(0,s*.87,2.1),(0,s*2,3.24),(0,s*3.2,5),(0,s*4.2,6.81),(0,s*4.29,8.31)],
                  [.15,.108,.114,.088,.028])
    mid.loft((BLUE,JADE,AQUA,LIGHT), [[(x*.16,y+u*h,z) for x,u in circle(6)]
             for z,y,h in [(0,2.41,.17),(2.39,3.11,.62),(4.83,3.18,.95),
                           (6.1,2.73,.84),(8.03,2.22,.82),(10.41,1.76,.11)]],PAPER,True)


def bird():
    root = joint('OrigamiGuideBird')
    body = Part('OrigamiBody',root)
    for sign,side in zip(SIDES,'LR'):
        cheek = (sign*.078,.116,-.181)
        breast = (sign*.096,.046,-.075)
        keel = (0,-.068,-.046)
        rump = (0,.065,.231)
        crown = (0,.207,-.166)
        brow = (0,.118,-.302)
        body.add([rgb(tint) for tint in (MILK,'fffef7',LIGHT,'ffa848','fffbe4',MILK)],
                 [cheek,breast,keel,rump,crown,brow],[(0,1,4),(1,2,3),(1,3,4),(2,1,0),(5,0,4),(5,2,0)],PAPER)
        body.add(FLAME,[crown,(0,.156,-.268),(sign*.041,.163,-.176)],[(0,1,2)],PAPER)
        body.add(RED,[brow,(0,.084,-.4),(sign*.049,.07,-.252),(0,.035,-.23)],[(0,1,2),(2,1,3)],PAPER)
        body.ball(INK,(sign*.067,.131,-.188),(.016,.02,.02),6)
        fork = (sign*.185,.189,.537)
        ridge = (sign*.09,.122,.331)
        body.add([rgb(tint) for tint in (FLAME,RED,'ffc064',MILK,WINE)],
                 [breast,rump,fork,ridge,(sign*.048,.015,.221)],[(0,3,2),(3,1,2),(4,0,2),(1,4,2)],PAPER)
        wing = Part('OrigamiWing'+side,body.node,(sign*.06,.064,-.041))
        shoulder,heel = (0,0,-.058),(0,.022,.188)
        ridge = (sign*.301,.211,.083)
        tip = (sign*.55625,.286,.234)
        valley = (sign*.277,.098,.204)
        notch = (sign*.312,.129,.305)
        wing.add([rgb(tint) for tint in (MILK,'fffefb',MILK,'ffe4ad','fcac66')],
                 [shoulder,ridge,tip,heel,valley],[(0,1,2),(0,3,1),(1,3,4)],PAPER)
        wing.add([rgb(GOLD),rgb(FLAME),rgb(RED)],[ridge,valley,tip],[(0,1,2)],PAPER)
        wing.add([rgb(tint) for tint in (WINE,FLAME,RED,'ffab35',LIGHT)],
                 [valley,tip,notch,heel,(sign*.137,.064,.286)],[(0,1,2),(0,2,4),(0,4,3)],PAPER)


def monkey():
    p = Part('SnowMonkey')
    fur, face = ('554047','977867','d3b591'), ('c94349','f68c82','ffb493')
    p.ball(fur,(0,.45,.012),(.47,.51,.42),11,FUR,.05)
    p.ball(('937263','e5ccaa'),(0,.39,.234),(.31,.37,.25),9,FUR)
    p.ball(fur,(0,.943,.072),(.47,.44,.43),12,FUR,.044)
    for s in SIDES:
        p.ball(face,(s*.401,.946,.134),(.134,.151,.147),7,FUR)
        p.ball(face,(s*.12,.997,.418),(.183,.192,.107),9,FUR)
        p.ball(('d85855','ff9d8e'),(s*.187,.898,.448),(.102,.077,.065),7,FUR)
        p.ball(fur,(s*.31,.246,.248),(.234,.264,.281),8,FUR)
        p.ball(face,(s*.249,.103,.457),(.132,.107,.19),7,FUR)
        p.tube(fur,[(s*.334,.728,.14),(s*.426,.553,.315),(s*.196,.443,.47)],[.161,.133,.107],9,FUR)
        p.ball(face,(s*.14,.442,.488),(.111,.078,.082),7,FUR)
        p.tube(INK,[(s*.065,1.014,.519),(s*.133,.998,.532),(s*.187,1.02,.518)],.014,5)
    p.ball(('d96554','ffb999'),(0,.863,.475),(.209,.15,.116),9,FUR)
    p.ball('773436',(0,.917,.58),(.055,.034,.024),7)
    p.tube(WINE,[(-.062,.842,.581),(0,.826,.589),(.062,.842,.581)],.009,5)
    towel = p.at((0,1.347,.105),roll=-.12)
    for j in range(2):
        towel.box(MILK,(0,j*.062,0),(.53-j*.045,.065,.36),CLOTH)
        towel.box(JADE,(-.153,j*.062,.184),(.049,.065,.012),CLOTH)
    towel.ball(SNOW,(.037,.129,-.023),(.18,.109,.16),8,PAPER,.11)


def gate():
    p = Part('ResonanceBellRing')
    outer_radius = 7.41+.088
    clear_radius = (16.2-12-.21)*6.68/7.5
    p.frame = Matrix.Scale(clear_radius/outer_radius, 4)
    ring = p.at(tilt=pi/2)
    ring.hoop((BRONZE,JADE,GOLD),ZERO,6.68,.19,48,6)
    ring.hoop(GOLD,ZERO,7.41,.088,48,4)
    for i in range(12):
        curl = p.at(roll=i*tau/12)
        curl.tube((GOLD,BRONZE,JADE),[(0,6.69,0),(.51,6.97,0),(.99,7.28,0),(1.44,7.14,0),
                  (1.57,6.86,0),(1.35,6.74,0),(1.11,6.91,0)],.104,5,TILE)
        curl.at((0,7.08,0),roll=pi/4).box(GOLD,ZERO,(.54,.54,.27),TILE)
    for i,c in enumerate((PINK,AQUA,FLAME,'97c7ff')):
        x = (i-1.5)*3.15
        bell = p.at((x,-sqrt(7.41**2-x*x),0))
        bell.tube(GOLD,[ZERO,(0,-.53,0)],.045)
        bell.turn((GOLD,JADE,BRONZE),ZERO,[(-1.14,.47),(-1.02,.41),(-.61,.32),(-.43,.12)],9,TILE,True)
        bell.ball(GOLD,(0,-1.16,0),(.14,.16,.14),6)
        bell.loft((MILK,c,c), [[(x+.174*u,y,z+.024*v) for u,v in ((-1,-1),(1,-1),(1,1),(-1,1))]
                  for x,y,z in [(0,-1.28,0),(.06,-1.84,.12),(.23,-2.37,.05),(.51,-2.86-.3*sin(i),-.29)]], CLOTH)


def nook():
    shrine = Part('WindDewNook')
    glow = Part(None,shrine.node,glow=True)
    shrine.turn((SLATE,'8e9786','c6b497'),ZERO,[(-.12,.55),(.114,.593),(.22,.51),(.286,.568)],8,STONE)
    shrine.turn(('285238',MOSS,'92bc54'),ZERO,[(.218,.557),(.298,.624),(.334,.49)],12,LEAF,True)
    shrine.box((CEDAR,OAK),(0,.371,0),(.802,.085,.618))
    shrine.box(('482733',HONEY),(0,.578,-.21),(.62,.394,.079))
    shrine.box((WINE,HONEY),(0,.767,0),(.86,.078,.611))
    for side in SIDES:
        for depth in (-.22,.204):
            shrine.box((WINE,RED),(.296*side,.57,depth),(.072,.35,.081))
            shrine.box(GOLD,(.296*side,.697,depth),(.085,.041,.093),TILE)
        shrine.box((CEDAR,OAK),(.276*side,.578,0),(.045,.316,.39))
        shrine.loft((BLUE,JADE,'23454f'), [[(side*offset,rise+curl*abs(depth)**3+under,depth*.394)
                    for under in (0,-.056) for depth in ((-1,0,1) if not under else (1,0,-1))]
                    for offset,rise,curl in ((0,1.013,.012),(.24,.866,.031),(.427,.798,.048),(.535,.824,.064))], TILE)
        shrine.tube(GOLD,[(0,.988,.397),(.24*side,.857,.397),(.427*side,.816,.397),(.535*side,.858,.397)],
                    [.024,.019,.018,.022],5,TILE)
        for channel in (-.32,-.16,0,.16,.32):
            shrine.tube(('316d74','458c82',BLUE),[(offset*side,rise+curl*abs(channel/.394)**3,channel)
                        for offset,rise,curl in ((0,1.013,.012),(.24,.866,.031),(.427,.798,.048),(.535,.824,.064))],
                        .013,5,TILE)
        shide(shrine.at((side*.205,.716,.322),roll=.09*side),.187)
        for index in range(4):
            offset = (.37+.072*sin(index*3.4))*side
            depth = -.29+.182*index
            shrine.ball(('204839','598c38','b1d757'),(offset,.301,depth),(.174,.139,.164),7,LEAF,.19)
    shrine.tube((BLUE,JADE,GOLD),[(0,1.056,-.428),(0,1.027,0),(0,1.056,.428)],.047,8,TILE)
    shrine.at((0,.856,.329),tilt=pi/2).turn(BLUE,ZERO,[(-.129,.091),(.04,.091)],10,TILE,True)
    gilt_blossom(shrine.at((0,.856,.372)),.077)
    shrine.tube(STRAW,[(-.356,.766,.316),(-.205,.722,.316),(0,.705,.316),(.205,.722,.316),(.356,.766,.316)],.018,6,CLOTH)
    shrine.turn((INK,BRONZE,GOLD),ZERO,[(.412,.144),(.448,.097),(.477,.135),(.51,.106)],10,TILE,True)
    glow.turn(('db5524','ffd055',MILK,'ffac36'),ZERO,[(.502,.046),(.549,.073),(.592,.058),(.687,.008)],9,PAPER,True)
    for index in range(15):
        angle = index*2.4
        offset,depth = .497*cos(angle),.48*sin(angle)
        flower = shrine.at((offset,.326+.078*abs(cos(angle))**3,depth),tilt=.22*cos(angle),yaw=angle)
        for petal in range(5 if index%3==0 else 1):
            flower.at(yaw=petal*tau/5).add([rgb(ROSE),rgb(PINK),rgb(BLUSH),rgb(PINK)],
                [(0,0,0),(.035,.008,-.021),(.061,.018,0),(.035,.008,.021)],[(0,1,2,3)],PAPER)


def soften_charts(mesh, scales):
    """Join UV seams on smooth shells, leaving planar joinery and its grain alone.

    As in the courier bake, bring the three box projections back to a common
    shell origin before blending them. Only translate by whole atlas periods.
    """
    def get(items, prop, n=1, dtype=np.int32):
        result = np.empty(len(items)*n, dtype)
        items.foreach_get(prop, result)
        return result.reshape(len(items), n) if n > 1 else result

    smooth = get(mesh.polygons, 'use_smooth', dtype=bool)
    if not smooth.any():
        return
    loops = get(mesh.loops, 'vertex_index')
    faces = np.repeat(np.arange(len(smooth)), get(mesh.polygons, 'loop_total'))
    pick = smooth[faces]
    idx, face = loops[pick], faces[pick]
    tile = get(mesh.attributes['Study'].data, 'value')[face]
    pts = get(mesh.vertices, 'co', 3, np.float32)
    norms = get(mesh.polygons, 'normal', 3, np.float32)[face]
    # Each smooth surface in this kit has its own vertices and a single Study.
    edges = get(mesh.edges, 'vertices', 2)
    labels = np.arange(len(pts))
    while True:
        previous = labels.copy()
        np.minimum.at(labels, edges[:,0], previous[edges[:,1]])
        np.minimum.at(labels, edges[:,1], previous[edges[:,0]])
        labels = labels[labels]
        if np.array_equal(previous,labels):
            break
    center = np.zeros_like(pts)
    np.add.at(center, labels, pts)
    local = pts-center[labels]/np.bincount(labels)[labels,None]
    x,y,z = local[idx].T
    axis = np.argmax(abs(norms),axis=1)
    delta = np.stack([np.where(axis==0,-y,x),np.where(axis==2,y,z)],axis=1)
    origin = np.stack([32*tile+16,-15*np.ones_like(tile)],axis=1)
    uv = get(mesh.uv_layers.active.data, 'uv', 2, np.float32)
    value = uv[pick].astype(float)
    value += np.rint(origin+delta*np.asarray(scales)[tile,None]-value)
    weight = np.max(abs(norms),axis=1)**4
    sums = np.zeros((len(pts),2))
    np.add.at(sums, idx, value*weight[:,None])
    joined = sums[idx]/np.maximum(1e-9,np.bincount(idx,weight)[idx,None])
    if np.max(abs(joined-origin)) < 13.99:
        uv[pick] = joined
        mesh.uv_layers.active.data.foreach_set('uv', uv.ravel())


def build():
    start = perf_counter()
    assert bpy.app.version[:3] == (4, 5, 9), bpy.app.version
    bpy.ops.wm.read_factory_settings(use_empty=True)
    rocks()
    hollow()
    trees()
    fittings()
    torii()
    stage()
    bathhouse()
    gassho()
    windmill()
    pergola()
    island()
    temple()
    koi()
    bird()
    monkey()
    gate()
    nook()
    for p in parts:
        p.finish()
    atlas = runpy.run_path(str(Path(__file__).with_name('gouache_atlas.py')))
    atlas['bake_scene']('sanctuary')
    for obj in bpy.context.scene.objects:
        if obj.type == 'MESH':
            soften_charts(obj.data, atlas['SCALE'])
    OUT.parent.mkdir(exist_ok=True, parents=True)
    status = bpy.ops.export_scene.gltf(filepath=str(OUT), export_format='GLB', export_yup=True,
        export_animations=False, export_cameras=False, export_lights=False, export_vertex_color='ACTIVE',
        export_texcoords=True, export_extras=False)
    assert status == {'FINISHED'}
    print(f'Sanctuary: {OUT.stat().st_size:,} bytes in {perf_counter()-start:.2f}s', flush=True)


parts = []
if __name__ == '__main__':
    build()
