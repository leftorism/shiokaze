'''Build the island architecture in game metres, Y up and Z towards the street.'''

from collections import defaultdict
from functools import lru_cache
from math import atan, atan2, cos, pi, sin, sqrt, tau
from pathlib import Path

import bmesh
import os
import runpy
import bpy
from mathutils import Euler, Matrix, Vector


OUTPUT = Path(__file__).resolve().parents[1] / 'public' / 'models' / 'architecture.glb'
HOUSES = ('PostOffice', 'TownInn', 'FisheryHouse', 'WatermillHouse', 'OnsenRyokan', 'GlassWorkshop')
ROOTS = HOUSES + ('Lighthouse', 'TaikoBridge', 'Waterwheel', 'ShishiOdoshi', 'HinokiBath',
                  'NodateParasol', 'ScenicBench', 'MillAqueduct', 'SeaArch')
SIDES = (-1, 1)
INK, WALNUT, TIMBER, CEDAR, HONEY = '382738', '66392c', '995130', 'c2743c', 'e69a4a'
PINE, PAPER, GOLD, BRASS, RICE = 'f8c67b', 'fff1c9', 'ffc457', 'ba773c', 'fff9e8'
RED, SCARLET, WINE, PINK = 'e64124', 'ff6436', '982738', 'e66c74'
BLUE, NAVY, TILE, SEA, JADE = '295a76', '203e55', '306675', '53c4c0', '318475'
STONE, SLATE, MIST = '8d9990', '566771', 'bdc6af'
BAMBOO, LEAF, REED = '96af47', '537f3e', 'd3c865'
ORIGIN = (0, 0, 0)


@lru_cache(None)
def linear(color):
    def channel(offset):
        value = int(color[offset:offset + 2], 16) / 255
        return value / 12.92 if value < .04045 else ((value + .055) / 1.055) ** 2.4
    return tuple(channel(offset) for offset in (0, 2, 4)) + (1,)


@lru_cache(None)
def circle(count):
    return [(cos(tau * index / count), sin(tau * index / count)) for index in range(count)]


def geometry():
    return [], [], []


class Part:
    def __init__(self, name, matrix=None, cages=None):
        self.name = name
        self.matrix = matrix if matrix is not None else Matrix.Identity(4)
        self.cages = cages if cages is not None else defaultdict(geometry)

    def at(self, pos=ORIGIN, *, tilt=0, yaw=0, roll=0):
        rotation = Euler((tilt, yaw, roll)).to_matrix().to_4x4()
        return Part(self.name, self.matrix @ Matrix.Translation(pos) @ rotation, self.cages)

    def loft(self, color, rings, style=None, material='Pigment', loop=False):
        points, faces, colors = self.cages[material, style]
        start = len(points)
        count = len(rings[0])
        for ring in rings:
            assert len(ring) == count
            for vertex in ring:
                east, up, south = self.matrix @ Vector(vertex)
                points.append((east, -south, up))
        colors.extend([linear(color)] * (len(points) - start))
        for row in range(len(rings) if loop else len(rings) - 1):
            lower = start + row * count
            upper = start + (row + 1) % len(rings) * count
            for index in range(count):
                nxt = (index + 1) % count
                faces.append((lower + index, lower + nxt, upper + nxt, upper + index))
        if not loop:
            faces.extend((tuple(reversed(range(start, start + count))),
                          tuple(range(len(points) - count, len(points)))))

    def box(self, color, pos, size, bevel=None, *, material='Pigment'):
        east, up, south = pos
        width, height, depth = (length / 2 for length in size)
        self.loft(color, [[(east + width * side, up + height * level, south + depth * end)
                           for side, end in ((-1, -1), (1, -1), (1, 1), (-1, 1))]
                          for level in SIDES], bevel, material)

    def turn(self, color, pos, profile, count=12, *, soft=False, loop=False, material='Pigment'):
        east, up, south = pos
        rings = [[(east + radius * lateral, up + level, south + radius * forward)
                  for lateral, forward in circle(count)] for level, radius in profile]
        self.loft(color, rings, 'soft' if soft else None, material, loop)

    def oval(self, color, pos, scale, count=8, *, soft=False, material='Pigment'):
        east, up, south = pos
        width, height, depth = scale
        self.loft(color, [[(east + width * lateral * cos(angle), up + height * sin(angle),
                            south + depth * forward * cos(angle)) for lateral, forward in circle(count)]
                          for angle in (-1.4, -.77, 0, .77, 1.4)], 'soft' if soft else None, material)

    def tube(self, color, path, radius, count=7, *, material='Pigment'):
        path = list(map(Vector, path))
        guide = Vector((0, 0, 1))
        rings = []
        for index, center in enumerate(path):
            tangent = (path[min(index + 1, len(path) - 1)] - path[max(0, index - 1)]).normalized()
            if abs(tangent.dot(guide)) > .98:
                guide = Vector((1, 0, 0))
            across = tangent.cross(guide).normalized()
            guide = across.cross(tangent).normalized()
            width = radius[index] if isinstance(radius, tuple) else radius
            rings.append([center + width * (across * lateral + guide * normal)
                          for lateral, normal in circle(count)])
        self.loft(color, rings, material=material)

    def hoop(self, color, pos, radius, thickness, count=24, sides=5):
        self.turn(color, pos, [(thickness * vertical, radius + thickness * horizontal)
                               for horizontal, vertical in circle(sides)], count, loop=True)


# Shared by all three generators via run_path. Nothing is built at import time.
# All measurements below are taken from the binary, in the game's Y-up basis.
import json
import struct
import sys
import hashlib
import numpy as np


def check_shells(name,points,triangles):
    """Weld split normals, check directed edge pairing, and test signed volume
    of each closed island. Only the two-sided leaf/petal sheets may be open.
    """
    p, index = np.unique(points,axis=0,return_inverse=True)
    faces = index.reshape(-1)[triangles].astype(np.int64)
    ends = np.roll(faces,-1,axis=1)
    a,b = faces.ravel(),ends.ravel()
    labels = np.arange(len(p))
    while True:
        old = labels.copy()
        np.minimum.at(labels,a,old[b])
        np.minimum.at(labels,b,old[a])
        labels = labels[labels]
        if np.array_equal(labels,old):
            break
    islands = labels[faces[:,0]]
    unmatched = np.setdiff1d(a*len(p)+b,b*len(p)+a)
    sheets = np.unique(labels[unmatched//len(p)])
    if '_' in name or name in ('OarL','OarR','SailCloth','DripL','DripR','ShishiOdoshiTube'):
        assert not len(sheets), (name,'open shell')
        assert np.array_equal(np.sort(a*len(p)+b),np.sort(b*len(p)+a)),name
    closed = np.setdiff1d(islands,sheets)
    a,b,c = p[faces].transpose(1,0,2)
    volumes = np.bincount(islands,weights=np.sum(a*np.cross(b,c),axis=1)/6,minlength=len(p))
    inverted = closed[volumes[closed]<=0]
    assert not len(inverted), (name,'inward shell',len(inverted),p[inverted[:3]],volumes[inverted[:3]])
    return len(closed),len(sheets)


def read_model(path, names, max_bytes):
    raw = path.read_bytes()
    magic, ver, size, length, tag = struct.unpack_from('<4sIII4s', raw)
    assert (magic, ver, size, tag) == (b'glTF', 2, len(raw), b'JSON')
    assert 50_000 < size <= max_bytes, size
    doc = json.loads(raw[20:20 + length])
    assert struct.unpack_from('<I4s', raw, 20 + length) == (size - 28 - length, b'BIN\0')
    nodes = doc['nodes']
    roots = doc['scenes'][doc['scene']]['nodes']
    assert sorted(nodes[i]['name'] for i in roots) == sorted(names)
    seen, meshes, report = set(), {}, {}
    stats = dict(bytes=size, sha256=hashlib.sha256(raw).hexdigest(), triangles=0, draws=0,
                 roots=report, blender=bpy.app.version_string, unit='m', up='+Y')

    def data(index):
        a = doc['accessors'][index]
        dtype = np.dtype({5126:'<f4', 5125:'<u4', 5123:'<u2', 5121:'u1'}[a['componentType']])
        fields = {'VEC3':3, 'VEC4':4, 'SCALAR':1}[a['type']]
        def block(src,count,width,dt):
            view = doc['bufferViews'][src['bufferView']]
            stride = view.get('byteStride',width*dt.itemsize)
            off = src.get('byteOffset',0)
            assert off+(count-1)*stride+width*dt.itemsize<=view['byteLength']
            return np.ndarray((count,width),dt,raw,
                              28+length+view.get('byteOffset',0)+off,(stride,dt.itemsize))
        result = (block(a,a['count'],fields,dtype) if 'bufferView' in a else
                  np.zeros((a['count'],fields),dtype))
        # glTF may store only the moving portion of a large morph as deltas.
        if 'sparse' in a:
            sparse = a['sparse']
            indices = sparse['indices']
            dt = np.dtype({5125:'<u4',5123:'<u2',5121:'u1'}[indices['componentType']])
            ids = block(indices,sparse['count'],1,dt).reshape(-1).astype(np.int64)
            assert (np.diff(ids)>0).all() and ids[-1]<len(result)
            result = result.copy()
            result[ids] = block(sparse['values'],sparse['count'],fields,dtype)
        if a.get('normalized'):
            return result / np.iinfo(dtype).max
        return result

    def visit(index, parent, origin, entry):
        n = nodes[index]
        name = n['name']
        assert name not in seen and not {'matrix','rotation','scale'}.intersection(n), name
        seen.add(name)
        shift = n.get('translation', [0,0,0])
        center = origin + shift
        item = dict(parent=parent, pivot=shift)
        entry['nodes'][name] = item
        if 'mesh' in n:
            prim, = doc['meshes'][n['mesh']]['primitives']
            assert prim.get('mode',4)==4
            attrs = prim['attributes']
            p, norm, c = [data(attrs[k]) for k in ('POSITION','NORMAL','COLOR_0')]
            tri = data(prim['indices']).reshape(-1,3).astype(np.int32)
            assert len(c)==len(p)==len(norm) and len(tri) and 0<=tri.min()<=tri.max()<len(p)
            assert np.isfinite(p).all() and np.allclose(np.linalg.norm(norm,axis=1),1,atol=1e-4)
            assert np.isfinite(c).all() and c.min()>=0 and c.max()<=1 and np.ptp(c[:,:3])>.01
            a,b,d = p[tri].transpose(1,0,2)
            normals = np.cross(b-a,d-a)
            area2 = np.linalg.norm(normals,axis=1)
            assert area2.min()>1e-10, (name, 'zero area', int(area2.argmin()))
            facing = (norm[tri]*normals[:,None]).sum(axis=2)/area2[:,None]
            bad = np.where(facing.min(axis=1)<=0)[0]
            assert not len(bad), (name,'reversed normals',len(bad),p[tri[bad[:2]]])
            item['closedShells'],item['twoSidedSheets'] = check_shells(name,p,tri)
            item.update(triangles=len(tri), vertices=len(p), minNormalDot=round(float(facing.min()),6),
                        colors=len(np.unique(c[:,:3],axis=0)), material=doc['materials'][prim['material']]['name'])
            # Blender can export nonzero bind weights. Measure exactly what
            # GLTFLoader draws on frame zero, including the moving foam.
            source = doc['meshes'][n['mesh']]
            rest = p+center
            targets = prim.get('targets',[])
            weights = n.get('weights',source.get('weights',[0.]*len(targets)))
            for weight,target in zip(weights,targets,strict=True):
                delta = data(target['POSITION'])
                assert delta.shape==p.shape and np.isfinite(delta).all()
                rest += weight*delta
            if targets:
                item['bindWeights']=weights
            meshes[name] = (rest,tri,c)
            entry['triangles'] += len(tri)
            stats['triangles'] += len(tri)
            stats['draws'] += 1
        for child in n.get('children',[]):
            visit(child,name,center,entry)

    for index in roots:
        root = nodes[index]['name']
        entry = report[root] = dict(nodes={}, triangles=0)
        visit(index,None,np.zeros(3),entry)
        q = np.concatenate([meshes[k][0] for k in entry['nodes'] if k in meshes])
        entry.update(min=q.min(axis=0).round(5).tolist(),max=q.max(axis=0).round(5).tolist())
        print('%-22s %6d tris   y = %7.3f .. %7.3f' % (root, entry['triangles'],entry['min'][1],entry['max'][1]))
    assert len(seen)==len(nodes)
    print('GLB',len(roots),'roots,',stats['draws'],'draws,',stats['triangles'],'triangles,',size,'bytes')
    return stats, meshes, doc


def publish(path, tmp, build_fn, check_fn, views):
    """Stage, audit and atomically publish. --review never writes to public/."""
    tmp.mkdir(parents=True, exist_ok=True)
    stage = tmp / path.name
    args = sys.argv[sys.argv.index('--')+1:] if '--' in sys.argv else []
    if '--review' in args:
        stats = check_fn(path)
    else:
        build_fn(stage)
        stats = check_fn(stage)
        path.parent.mkdir(exist_ok=True,parents=True)
        os.replace(stage, path)
    assert hashlib.sha256(path.read_bytes()).hexdigest() == stats['sha256']
    stats['previewFiles']=[v[0]+'.png' for v in views]
    stats['vertexColor']='Color -> COLOR_0'
    (tmp/'spec.json').write_text(json.dumps(stats,indent=2,ensure_ascii=False),encoding='utf-8')
    if '--render' in args:
        studio(path,tmp,views,args)
    print('PASS',path.name,stats['sha256'])


def studio(path,tmp,views,args):
    """Proofs use a fresh glTF import. No backdrop, sun or test pose is exported."""
    bpy.ops.wm.read_factory_settings(use_empty=True)
    assert bpy.ops.import_scene.gltf(filepath=str(path)) == {'FINISHED'}
    companion = path.with_name('post_skiff.glb')
    if path.name=='architecture.glb' and companion.exists():
        assert bpy.ops.import_scene.gltf(filepath=str(companion)) == {'FINISHED'}
    scene = bpy.context.scene
    scene.render.engine = 'CYCLES'
    scene.render.threads_mode = 'FIXED'
    scene.render.threads = 8
    scene.cycles.samples = 6 if '--quick' in args else 12
    scene.cycles.use_denoising = True
    scene.cycles.max_bounces = 3
    scene.cycles.diffuse_bounces = 2
    scene.render.resolution_percentage = 65 if '--quick' in args else 100
    scene.render.image_settings.file_format = 'PNG'
    scene.view_settings.view_transform = 'Khronos PBR Neutral'
    scene.view_settings.exposure = -.22
    scene.world = bpy.data.worlds.new('Sky')
    scene.world.use_nodes = True
    scene.world.node_tree.nodes.get('Background').inputs[0].default_value = (.74,.87,1,1)
    scene.world.node_tree.nodes.get('Background').inputs[1].default_value = .84
    for obj in scene.objects:
        if obj.type=='MESH':
            assert len(obj.data.color_attributes), obj.name
    for mat in bpy.data.materials:
        if mat.use_nodes:
            shader = mat.node_tree.nodes.get('Principled BSDF')
            if shader and 'Glass' not in mat.name:
                shader.inputs['Specular IOR Level'].default_value = .15
    def game(p):
        return Vector((p[0],-p[2],p[1]))
    def place(obj, offset):
        obj.location = game(offset)
        obj.rotation_euler = (0,0,0)
        obj.scale = (1,1,1)
    bpy.ops.object.light_add(type='SUN')
    sun = bpy.context.object
    sun.rotation_euler = game((.53,-1,-.42)).to_track_quat('-Z','Y').to_euler()
    sun.data.energy, sun.data.angle, sun.data.color = 3.4,.19,(1,.88,.70)
    bpy.ops.object.camera_add()
    camera = scene.camera = bpy.context.object
    camera.data.type = 'ORTHO'
    camera.data.clip_end = 500
    bpy.ops.mesh.primitive_plane_add(size=500)
    floor = bpy.context.object
    paint = bpy.data.materials.new('Ground')
    floor.data.materials.append(paint)
    roots = {o.name:o for o in scene.objects if o.parent is None and o not in (camera,sun,floor)}
    for label, layout, target, vector, span, resolution, ground, *options in views:
        if any(k.startswith('view=') for k in args) and 'view='+label not in args:
            continue
        for name, obj in roots.items():
            obj.hide_render = name not in layout
            for child in obj.children_recursive:
                child.hide_render = obj.hide_render
            if not obj.hide_render:
                place(obj,layout[name])
        if 'PostSkiff' in layout and 'SeaArch' in layout:
            roots['PostSkiff'].rotation_euler.z = pi
        if options:
            options[0]()
        floor.hide_render = ground is None
        if ground:
            height, slope, tint = ground
            place(floor,(0,height,0))
            floor.rotation_euler.y = slope
            paint.diffuse_color = linear(tint)
        camera.location = game(target)+game(vector).normalized()*max(24,span*2)
        camera.rotation_euler = (-game(vector)).to_track_quat('-Z','Y').to_euler()
        camera.data.ortho_scale = span
        scene.render.resolution_x,scene.render.resolution_y = resolution
        scene.render.filepath = str(tmp/(label+'.png'))
        bpy.ops.render.render(write_still=True)


def post_mark(part, size, color=PAPER):
    for level in (.33, .045):
        part.box(color, (0, level * size, 0), (size, size * .14, .018))
    part.box(color, (0, -.232 * size, 0), (.15 * size, .46 * size, .019))


def lantern(part, color):
    part.tube(INK, [(0, .38, 0), (0, .73, 0)], .023)
    part.turn(color, ORIGIN, [(-.41, .15), (-.36, .245), (-.23, .29), (.23, .29),
                              (.36, .245), (.41, .15)], 8, soft=True)
    for side in SIDES:
        part.turn(INK, (0, side * .397, 0), [(-.05, .182), (.05, .182)], 10)
        part.turn(WINE, (0, side * .24, 0), [(-.018, .273), (.018, .273)], 10)
    part.oval(PAPER, (0, 0, .264), (.113, .136, .022))
    part.tube(GOLD, [(0, -.43, 0), (0, -.56, 0)], (.018, .047))


def mailbox(part):
    part.turn(SLATE, ORIGIN, [(0, .46), (.12, .46), (.2, .38)], 16)
    part.turn(RED, ORIGIN, [(.14, .41), (.25, .41), (.29, .37), (1.79, .37), (1.86, .43),
                            (1.89, .48), (1.98, .48), (2.09, .39), (2.16, .22), (2.17, .08)], 20)
    for level, radius in ((.3, .38), (1.78, .383), (1.9, .488)):
        part.turn(WINE, ORIGIN, [(level, radius), (level + .039, radius)], 20)
    part.box(WINE, (0, 1.546, .356), (.58, .31, .148), .035)
    part.box(INK, (0, 1.545, .436), (.472, .103, .035), .012)
    part.box(SCARLET, (0, 1.687, .433), (.63, .075, .185), .022)
    post_mark(part.at((0, 1.154, .381)), .37)
    part.box(WINE, (0, .671, .352), (.413, .42, .067), .024)
    part.box(PAPER, (0, .683, .395), (.3, .19, .018))
    for level in (.648, .712):
        part.box(TIMBER, (0, level, .406), (.213, .023, .01))
    part.tube(GOLD, [(.15, .512, .38), (.15, .512, .413)], .031)


def roof(part, half, front, eaves, tiles, trim):
    mill = part.name == 'WatermillHouse'
    bark = part.name == 'OnsenRyokan'
    edge, reach = half + .8, front + .85
    peak = eaves + reach * .52
    stations = [-edge, -half - .47, -half, half, half + .47, edge]

    def lift(east):
        return .27 * (max(0, abs(east) - half) / .8) ** 2

    street_reach = front + .225 if mill else reach
    for shade, inset, bottom, top in ((WALNUT, .078, -.226, .002), (tiles, 0, -.008, .2)):
        back, street = -reach + inset, street_reach - inset
        section = ((back, bottom), (0, bottom), (street, bottom), (street, top), (0, top), (back, top))
        part.loft(shade, [[(east, peak + lift(east) - .52 * abs(forward) + offset, forward)
                           for forward, offset in section] for east in stations])
    for side in SIDES:
        run = street_reach if side == 1 else reach

        def strip(color, start, stop, bottom, top):
            part.loft(color, [[(east, peak + lift(east) - .52 * distance + offset, side * distance)
                               for distance, offset in ((start, bottom), (start, top),
                                                        (stop, top), (stop, bottom))] for east in stations])

        strip(TIMBER, run - .146, run - .068, -.176, -.105)
        strip(trim, run - .042, run + .012, .018, .142)
        for course in range(1, round(run / .41)):
            distance = course * .41
            strip(trim if bark or course % 3 == 0 else tiles, distance - .065, distance, .175, .229)
        rows = round(2 * edge / (.73 if bark else .384))
        for index in range(rows + 1):
            east = edge * (2 * index / rows - 1)
            level = peak + lift(east) + .163
            shade = trim if index % 4 == 1 else tiles
            if bark:
                part.at((east, level - .26 * run, side * run / 2), tilt=side * atan(.52)).box(
                    shade, (0, .036, 0), (.105, .114, run * 1.127), .022)
            else:
                part.tube(shade, [(east, level, 0), (east, level - .52 * run, side * run)], .095, 8)
                if index % 4 == 1:
                    part.tube(NAVY, [(east, level - .52 * run, side * (run - .02)),
                                     (east, level - .52 * run, side * (run + .044))], .057, 6)
            if index % 2 == 1:
                part.box(CEDAR, (east, level - .52 * run - .38, side * (run - .27)), (.121, .143, .43))
        for end in SIDES:
            east = end * edge
            part.at((east, peak + lift(east) - .26 * run - .129, side * run / 2),
                    tilt=side * atan(.52)).box(WALNUT, ORIGIN, (.148, .303, run * 1.126), .035)
    part.tube(tiles, [(east, peak + .086 + lift(east), 0) for east in stations], .184, 12)
    for end in SIDES:
        tip = part.at((end * edge, peak + lift(edge) + .096, 0), yaw=end * pi / 2)
        tip.tube(trim, [(0, 0, -.22), (0, .077, .085), (0, .148, .19)], (.2, .255, .248), 10)
        tip.tube(NAVY if not bark else WALNUT, [(0, .144, .168), (0, .144, .242)], .175, 10)
        tip.tube(GOLD, [(0, .144, .217), (0, .144, .266)], .086, 8)


def window(part, width, height, shade, columns=4, crystal=False):
    part.box(WALNUT, ORIGIN, (width + .17, height + .16, .105))
    part.box(shade, (0, 0, .061), (width, height, .041))
    if crystal:
        part.box('8ce8ed', (0, 0, .104), (width, height, .032), material='Glass')
        for index in range(columns):
            center = width * ((index + .5) / columns - .5)
            part.at((center, height * .23, .124), roll=-.42).box('c0fff5', ORIGIN, (.057, .52, .012))
    for index in range(1, columns):
        part.box(TIMBER, (width * (index / columns - .5), 0, .116), (.052, height, .06))
    for offset in ((-.18, .18) if height > 1 else (0,)):
        part.box(TIMBER, (0, height * offset, .121), (width, .054, .069))
    part.box(CEDAR, (0, -height / 2 - .069, .089), (width + .28, .107, .231), .022)


def noren(part, color):
    part.tube(WALNUT, [(-1.302, .533, 0), (1.302, .533, 0)], .05, 8)
    for index in (-1, 0, 1):
        flap = part.at((index * .721, 0, 0), roll=index * .033)
        flap.loft(color, [[(east, level, forward + ripple) for east, forward in
                           ((-.336, -.031), (-.336, .031), (.336, .031), (.336, -.031))]
                          for level, ripple in ((-.47, .054), (-.25, .015), (.27, .005), (.531, .044))], .017)
        flap.box(PAPER, (0, -.367, .087), (.659, .032, .023))
        if part.name == 'PostOffice':
            post_mark(flap.at((0, .066, .057)), .369)
        elif part.name == 'OnsenRyokan':
            flap.tube(PAPER, [(-.196, -.044, .065), (-.119, -.121, .067), (0, -.147, .068),
                              (.119, -.121, .067), (.196, -.044, .065)], .026, 5)
            for offset in (-.11, 0, .11):
                flap.tube(PAPER, [(offset + delta, level, .065) for delta, level in
                                  ((.014, -.02), (-.018, .064), (.024, .155), (0, .24))], .02, 5)
        elif part.name == 'FisheryHouse':
            flap.oval(PAPER, (-.032, .046, .065), (.174, .094, .027))
            flap.tube(PAPER, [(.094, .046, .061), (.219, .046, .061)], (.018, .099), 4)
            flap.oval(NAVY, (-.112, .068, .093), (.022, .022, .012), 5)
        else:
            flap.at((0, .061, .077), roll=pi / 4).box(PAPER, ORIGIN, (.294, .294, .025), .012)
            flap.tube(color, [(0, .061, .088), (0, .061, .117)], .087, 8)


def fishery(part):
    net = part.at((-2.13, 2.91, 1.04))

    def knot(column, row):
        offset = (column - 4) * .226
        return offset, -.37 * (1 - offset ** 2) - row * .19, .14 * sin(pi * row / 8)

    for side in SIDES:
        for start in range(-8, 9, 2):
            strand = [knot(4 + side * (row + start - 4), row) for row in range(9) if 0 <= row + start <= 8]
            if len(strand) > 1:
                net.tube('dfb77a', strand, .022, 5)
    net.tube(TIMBER, [knot(column, 0) for column in range(0, 9, 2)], .046, 6)
    for column in (0, 8):
        net.tube(TIMBER, [knot(column, 0), ((column - 4) * .226, .281, 0)], .037, 6)
    for column in range(0, 9, 2):
        net.oval(RED if column % 4 else PAPER, knot(column, 0), (.093, .145, .09), 6)
    for east, level, angle in ((1.756, .371, .08), (2.725, .371, -.135), (2.57, .971, .032)):
        crate = part.at((east, level, .736), yaw=angle)
        crate.box(TIMBER, (0, .25, 0), (.8, .49, .66), .026)
        for side in SIDES:
            for height in (.115, .305, .495):
                crate.box(HONEY, (0, height, side * .333), (.848, .16, .06))
            crate.box(CEDAR, (side * .39, .302, 0), (.092, .595, .794))
        crate.box(NAVY, (0, .53, 0), (.666, .07, .607))
        for offset in (-.15, .15):
            crate.oval('92d7d3', (-.04, .585, offset), (.231, .083, .098))
            crate.tube(BLUE, [(.123, .574, offset), (.29, .59, offset)], (.021, .113), 5)
            crate.oval(INK, (-.16, .646, offset), (.029, .019, .026), 5)


def workshop(part):
    for index, color in enumerate((SEA, GOLD, PINK, JADE, SEA)):
        chime = part.at(((index - 2) * .407 + 2.13, 3.157 - (index % 2) * .139, .985))
        chime.tube(WALNUT, [(0, .143, 0), (0, -.602, 0)], .012, 5)
        chime.turn(color, ORIGIN, [(-.382, .166), (-.24, .192), (-.153, .159), (-.078, .072)],
                   10, material='Glass')
        chime.turn(color, ORIGIN, [(-.395, .171), (-.35, .176)], 10)
        chime.oval(RICE, (.079, -.209, .141), (.036, .059, .025), 6)
        chime.oval(GOLD, (0, -.432, 0), (.046, .06, .046), 6)
        chime.at((.033, -.721, 0), roll=.18).box(color, ORIGIN, (.133, .384, .025))
    table = part.at((-2.077, .365, .743))
    table.box(CEDAR, (0, .833, 0), (1.89, .137, .776), .035)
    for side in SIDES:
        table.box(WALNUT, (.743 * side, .409, 0), (.147, .82, .63), .026)
    table.box(TIMBER, (0, .27, 0), (1.5, .124, .532))
    for index, color in enumerate((JADE, BLUE, PINK, SEA)):
        level = (.35, .62, .47, .52)[index]
        bottle = table.at((index * .411 - .613, .89, (-1) ** index * .095))
        bottle.turn(color, ORIGIN, [(0, .105), (.054, .143), (level * .5, .153),
                                    (level * .72, .074), (level, .068), (level + .022, .088)], 10)
        bottle.oval(RICE, (.063, level * .43, .132), (.024, .077, .017), 6)
        bottle.turn(GOLD, ORIGIN, [(level, .084), (level + .034, .083)], 8)


def balcony(part):
    for side in SIDES:
        window(part.at((side * 1.464, 3.704, .035)), 2.421, .914, 'ffd695', 6)
        for offset in (.205, .54, .876):
            part.box(WALNUT, (side * 3.04, 3.51, offset), (.086, .759, .086))
        part.box(TIMBER, (side * 3.04, 3.887, .553), (.124, .135, 1.084), .022)
    part.box(WALNUT, (0, 3.087, .475), (6.39, .214, 1.109), .035)
    part.box(CEDAR, (0, 3.211, .481), (6.43, .085, 1.141), .017)
    for index in range(-10, 11):
        width = .129 if index % 5 == 0 else .071
        part.box(WALNUT, (index * .304, 3.57, 1), (width, .807, width))
    part.box(TIMBER, (0, 3.883, 1), (6.342, .14, .16), .035)
    part.box(CEDAR, (0, 3.346, 1), (6.18, .086, .104))
    for side in SIDES:
        part.box(BLUE, (side * 2.228, 3.595, 1.1), (.737, .726, .058), .017)
        part.box(PAPER, (side * 2.228, 3.354, 1.134), (.728, .051, .023))


def mill_front(part):
    for index in range(-9, 10):
        part.box(CEDAR if index % 3 else HONEY, (index * .327, 2.212, .053), (.304, 3.605, .079))
    for side in SIDES:
        part.at((side * 1.46, 1.628, .129), roll=side * .861).box(WALNUT, ORIGIN, (.245, 3.55, .153))
        window(part.at((side * 2.31, 3.217, .1)), 1.148, .876, 'ffca69', 4)
    part.box(WALNUT, (0, 2.6, .14), (1.42, 1.335, .229), .035)
    part.tube(SLATE, [(0, 2.6, .18), (0, 2.6, .39)], .58, 12)
    entry = part.at((3.301, 0, -2.3), yaw=pi / 2)
    entry.box(WALNUT, (0, 1.62, .083), (1.91, 2.75, .223))
    for index in range(-3, 4):
        entry.box(TIMBER, (index * .241, 1.517, .196), (.207, 2.33, .1))
    entry.box(TIMBER, (0, .143, .392), (2.58, .286, .866), .035)
    entry.at((0, 3.192, .4), tilt=.203).box(TILE, ORIGIN, (2.637, .163, 1.06), .035)
    for index in range(2):
        sack = entry.at((-1.35 - index * .413, 0, .616 + index * .434), roll=index * -.141)
        sack.turn(PINE, ORIGIN, [(0, .267), (.087, .348), (.576, .36), (.809, .113),
                                 (.886, .097), (.964, .193)], 8, soft=True)
        sack.turn(TIMBER, ORIGIN, [(.78, .167), (.859, .143)], 9)


QUARRY = ('748481','8b9283','657777','657774','7f8982','929787','65716d','9b9d87')


def ashlar(part,x,y,z,w,h,d,i,base=False,shade=None):
    """Riven block with skew bed joints and chipped arrises."""
    outline = ((-1,-.73),(-.76,-1),(.71,-1),(1,-.68),(1,.72),(.8,1),(-.81,1),(-1,.75))
    rings = []
    for t,f in ((0,.87),(.14,1),(.84,.99),(1,.86)):
        ring = []
        for j,(u,v) in enumerate(outline):
            wobble = sin(j*4.2+i*.77)
            skew = 0 if base and t==0 else min(.037,.024/h)*sin(i*5+j*.86)
            ring.append((x+w*(u*f*.5+.025*wobble+.057*(t-.5)*sin(i)),
                         y+h*(t+skew),z+d*(.5*v*f+.034*wobble+.047*(.5-t))))
        rings.append(ring)
    part.loft(shade or QUARRY[i%len(QUARRY)],rings)


def plinth(part,x,z,width,depth,level=.017):
    """A battered continuous rubble core plus three offset courses of facing stones."""
    center = part.at((x,0,z))
    center.loft('465756', [[(sx*(width/2+out),y,sz*(depth/2+out))
                            for sx,sz in ((-1,-1),(1,-1),(1,1),(-1,1))]
                           for y,out in ((-1.35,.146),(level,-.055))])
    # Each retaining wall returns round its corners. The top row keys into the sill.
    for side in range(4):
        length,reach = (width,depth) if side%2==0 else (depth,width)
        face = center.at(yaw=side*pi/2)
        for row,(y,top) in enumerate(((-1.35,-.86),(-.875,-.414),(-.436,level))):
            n = max(2,round(length/(1.05-.08*row)))
            cuts = [-length*.5]+[length*(j/n-.5)+.18*sin(j*2.72+side+2.78*row) for j in range(1,n)]+[length*.5]
            for j,(a,b) in enumerate(zip(cuts,cuts[1:])):
                i = 29*side+13*row+j
                front = reach*.5+.093-.077*row+.02*cos(i)
                ashlar(face,(a+b)*.5,y,front,b-a+.025,top-y,.34,i,row==0)
                if row and i%5==1:
                    face.oval('617744',((a+b)*.5,y+.057,front+.135),
                              ((b-a)*.31,.064,.073),6)


def footing(part,x,z,wide=.34):
    part.box(WALNUT,(x,-.08,z),(wide*.44,.28,.144),.016)
    ashlar(part,x,-.22,z,wide,.241,.34,8,True,'839287')


def footing_house(part,half,front):
    stone = part.foundation = Part(part.name+'_Stone')
    mill = part.name=='WatermillHouse'
    # The mill porch turns east. Keep the wheel pit clear on the south side.
    extension = 0 if mill else 1.25
    plinth(stone,0,extension/2,half*2+.59,front*2+extension+.166)
    if mill:
        plinth(stone,half+.59,0,1.52,4.35)
        plinth(stone,half+1.39,0,.85,3.01)
        for k in range(2):
            part.box(CEDAR if k==0 else TIMBER,(half+1.019+k*.37,.055*(2-k),0),(.437,.11*(2-k),2.56),.024)
    else:
        plinth(stone,0,front+1.47,3.95,.938)
    if part.name=='PostOffice':
        stone.turn(SLATE,(3.15,0,front+1.59),[(-1.35,.57),(-.27,.48),(.019,.461)],12)


def ropes_and_logs(part):
    # Driveshaft behind the rotating rim, with an exposed wooden pinion to its left.
    for x,y,r,count,phase in [(0,2.6,.96,24,0),(-1.55,2.29,.512,13,.13)]:
        gear = part.at((x,y,2.481),roll=phase)
        gear.at(tilt=pi/2).turn(WALNUT,ORIGIN,[(-.08,.71*r),(-.08,r),(.08,r),(.08,.71*r)],count,loop=True)
        for j in range(count):
            cog = gear.at(roll=j*tau/count)
            cog.box(CEDAR,(0,r+.038,0),(.119,.17,.145),.014)
            if j%4==0:
                cog.box(TIMBER,(0,.43*r,0),(.116,.78*r,.124))
        gear.tube(BRASS,[(0,0,-.16),(0,0,.135)],r*.23,12)
    part.tube(INK,[(0,2.6,2.31),(0,2.6,3.24)],.197,12)
    shed = part.at((-3.65,0,-.27),yaw=-pi/2)
    plinth(part.foundation,-3.84,-.27,1.24,3.27)
    for s in SIDES:
        shed.box(WALNUT,(s*1.42,1.09,.32),(.13,2.18,.14),.016)
    shed.at((0,2.14,.14),tilt=.23).box('595746',ORIGIN,(3.36,.144,1.59),.034)
    for j in range(5):
        for k in range(8-j//2):
            x,y = .322*(k-3.5+j*.25),.195+.304*j
            z = .69+.09*sin(j*5+k)
            shed.tube((WALNUT,TIMBER,'734531')[(j+k)%3],[(x,y,-.48),(x,y,z)],.17,8)
            shed.tube(PINE,[(x,y,z-.01),(x,y,z+.018)],.135,8)
            shed.tube('bc7b42',[(x+.012,y,z+.013),(x+.012,y,z+.021)],.057,7)
    for k in range(2):
        pot = part.at((4.037,0,-1.26-.68*k))
        pot.turn('aa743c',ORIGIN,[(0,.235),(.32,.314),(.63,.33),(.67,.34),(.67,.29),(.09,.2)],12)
        for j in range(10):
            pot.turn(REED,ORIGIN,[(.08+.059*j,.269+.009*j),(.103+.059*j,.27+.009*j)],12)
        for j in range(9):
            pot.at(yaw=j*tau/9).tube(HONEY,[(0,.02,.24),(0,.34,.321),(0,.67,.346)],.021,5)


def gable_dormer(part,x,y,z,width,depth,tiles):
    g = part.at((x,y,z))
    g.loft(PAPER, [[(-width,0,t),(width,0,t),(width,.47,t),(0,1.41,t),(-width,.47,t)]
                   for t in (-depth,.04)])
    g.box(WALNUT,(0,.38,.078),(width*2+.1,.136,.149))
    for j in range(-3,4):
        h = .91-.176*abs(j)
        g.box(CEDAR,(j*width/5,.41+h/2,.088),(.074,h,.094))
    for side in SIDES:
        for j in range(7):
            x0 = side*width*1.14*j/6
            h = 1.48-abs(x0)*.94/width
            g.tube(tiles,[(x0,h,-depth),(x0,h,.29)],.082,7)
        g.loft(tiles,[[(side*u*width,1.42-.94*u+off,t) for u,off in ((0,0),(1.17,0),(1.17,-.151),(0,-.151))]
                      for t in (-depth,.25)])
        g.tube(WALNUT,[(0,1.37,.26),(side*width*1.17,.27,.26)],.093,6)
    g.tube(tiles,[(0,1.48,-depth),(0,1.48,.34)],.134,9)


def ryokan(part):
    # Upper guest rooms recede behind the veranda, leaving a second line of eaves.
    high = part.at((-.54,4.38,-.36))
    high.box('f8deae', (0,1.015,0),(5.31,2.8,3.91))
    for s in SIDES:
        face = high.at((0,0,s*1.965),yaw=0 if s>0 else pi)
        for x in (-2.52,-.09,2.52):
            face.box(WALNUT,(x,1.05,.053),(.147,2.55,.164))
        for x in (-1.28,1.24):
            window(face.at((x,1.36,.076)),1.958,1.18,'ffbc66',6)
        face.box(CEDAR,(0,.54,.306),(5.74,.147,.84),.026)
        for j in range(-12,13):
            face.box(WALNUT,(j*.222,.901,.626),(.072,.696,.07))
        face.box(TIMBER,(0,1.22,.626),(5.55,.111,.108),.016)
        portal = high.at((s*2.665,1.446,0),yaw=s*pi/2)
        portal.tube(WALNUT,[(0,0,0),(0,0,.12)],.758,28)
        portal.tube('ffbe6a',[(0,0,.11),(0,0,.145)],.657,28)
        for j in range(-2,3):
            portal.box(TIMBER,(.222*j,0,.152),(.048,2*sqrt(.656**2-(j*.222)**2),.06))
        portal.box(TIMBER,(0,0,.161),(1.36,.068,.074))
        lantern(face.at((s*2.31,1.49,.509)),'ff953e')
    high.loft(PAPER,[[(s*2.655,h,z) for z,h in ((-1.96,2.15),(0,3.57),(1.96,2.15))] for s in SIDES])
    roof(high,2.65,1.96,2.164,'644843','926551')
    garden = part.at((4.29,0,.21))
    plinth(part.foundation,4.29,.21,1.99,4.79)
    garden.box('7c8c6d', (0,.092,0),(1.95,.167,4.75))
    for j in range(26):
        z = (j-12.5)*.176
        garden.turn(('909546','b4aa58','cfb866')[j%3],(.932,0,z),[(.16,.079),(1.68+.089*sin(5*j),.076)],7)
    for y in (.47,1.31):
        garden.tube(WALNUT,[(1.006,y,-2.34),(1.006,y,2.34)],.06)
    for j in range(9):
        garden.turn(REED,(-.72+.193*j,0,2.28),[(0,.097),(1.26+.047*sin(j),.088)],7)
    garden.turn(TIMBER,(0,0,.35),[(.16,.813),(.77,.89),(.77,.794),(.38,.748)],20)
    garden.turn(SEA,(0,0,.35),[(.55,.78),(.695,.814)],20)
    for j in range(3):
        garden.tube('dcf6df',[(.36*(j-1)+.111*sin(k*1.4+j),.68+k*.176,.46+.12*cos(k+j))
                               for k in range(8)],(.036,.048,.061,.069,.088,.075,.045,.01),6,material='Glass')


def glass_kiln(part):
    # Climbing kiln and offset brick chimney. The rose window is set into the gable.
    kiln = part.at((-3.52,0,-.74))
    plinth(part.foundation,-3.82,-.74,1.84,2.31)
    kiln.turn('9b4832',ORIGIN,[(0,1.18),(.88,1.14),(1.72,.77),(2.42,.57)],12)
    kiln.box('914837',(0,4.33,0),(1.07,5.11,1.07),.072)
    for j in range(12):
        kiln.box('c56c45' if j%3 else 'a05846',(0,2.54+.392*j,0),(1.115,.134,1.126),.018)
    kiln.box(WALNUT,(0,7.11,0),(1.316,.202,1.3),.026)
    kiln.box('523e40',(0,7.216,0),(.8,.041,.8))
    kiln.tube(INK,[(0,.72,.84),(0,.72,1.185)],.492,16)
    kiln.tube('f57429',[(0,.72,1.14),(0,.72,1.199)],.349,16)
    for j in range(-2,3):
        kiln.box(SLATE,(j*.122,.721,1.212),(.041,.65,.054))
    rose = part.at((3.46,2.187,.13),yaw=pi/2)
    for r,c,z in ((1.403,WALNUT,.03),(1.304,'38979e',.08),(.9,'82d9d4',.116)):
        rose.tube(c,[(0,0,z),(0,0,z+.055)],r,32)
    for j in range(12):
        petal = rose.at(roll=j*tau/12)
        petal.oval((SEA,'8cadd5','ec9959','68bcad')[j%4],(0,.78,.21),(.183,.434,.052),8)
        petal.box(NAVY,(0,.64,.24),(.031,1.28,.031))
    rose.tube(GOLD,[(0,0,.17),(0,0,.34)],.323,16)
    gable_dormer(part,1.16,4.51,2.34,1.24,2.52,TILE)


def hip_roof(part,half,front,eaves):
    """Irimoya. Short vertical gables, swept lower hips and ceramic ridge caps."""
    reach = front+.85
    peak = eaves+.52*reach
    hip = 1.44
    def roof_edge(t):
        return half+.226+max(0,t-hip)*.621
    def surface(x,t):
        return peak-.52*t+.204*(max(0,abs(x)-half)/1.56)**2
    for end in SIDES:
        # The four ends share the hip line at every sample.
        for color,base,top in [(WALNUT,-.22,.018),('276178',0,.184)]:
            def section(t):
                return [(roof_edge(t)*x,surface(roof_edge(t)*x,t)+y,end*t)
                        for x,y in ((-1,base),(-.735,base),(.735,base),(1,base),
                                    (1,top),(.735,top),(-.735,top),(-1,top))]
            part.loft(color,[section(t) for t in (0,hip,2.43,reach)])
            part.loft(color,[[(end*roof_edge(t),surface(roof_edge(t),t)+y,w*t)
                              for w,y in ((-1,base),(1,base),(1,top),(-1,top))]
                              for t in (hip,2.43,reach)])
        for k in range(-15,16):
            x = k*roof_edge(reach)/15
            t0 = max(0,hip+(abs(x)-half-.226)/.621) if abs(x)>half+.226 else 0
            if t0+.04<reach:
                part.tube('3e8191' if k%4==0 else '256278',[(x,surface(x,t)+.177,end*t) for t in (t0,reach)],.096,7)
                part.tube(NAVY,[(x,surface(x,reach)+.17,end*t) for t in (reach-.02,reach+.063)],.071,7)
        for k in range(-8,9):
            z = .389*k
            part.tube(TILE,[(end*roof_edge(t),surface(roof_edge(t),t)+.185,z)
                            for t in (max(hip,abs(z)),reach)],.096,7)
        for sign in SIDES:
            line = [(end*roof_edge(t),surface(roof_edge(t),t)+.203,sign*t) for t in (hip,2.43,reach)]
            part.tube('418399',line,.162,9)
            part.tube('2b5367',[(end*roof_edge(0),peak+.14,0),line[0]],.143,8)
            part.oval(GOLD,line[-1],(.108,.124,.117),7)
        part.tube(TILE,[(end*x,peak+h,0) for x,h in ((0,.21),(half-.36,.21),(half+.29,.39),(half+.43,.63))],.167,10)
        part.oval(BRASS,(end*(half+.43),peak+.64,0),(.16,.15,.153),9)
    for x in (-2.02,2.02):
        chime = part.at((x,3.097,3.738))
        chime.tube(WALNUT,[(0,.27,0),(0,-.39,0)],.018)
        chime.turn(GOLD,ORIGIN,[(-.237,.149),(-.2,.142),(-.153,.11),(.011,.094),(.043,.041)],10)
        chime.oval(BRASS,(0,-.277,0),(.043,.063,.043),8)
        chime.at((.023,-.548,0),roll=.143).box(PAPER,ORIGIN,(.134,.375,.019))


def house(part):
    post = part.name == 'PostOffice'
    inn = part.name == 'TownInn'
    mill = part.name == 'WatermillHouse'
    glass = part.name == 'GlassWorkshop'
    half, front, eaves = (4.1, 2.7, 4.9) if post else (3.3, 2.3, 4.1)
    footing_house(part,half,front)
    wall, tiles, trim, curtain, light = {
        'PostOffice': (RICE, TILE, '4e8993', RED, 'ffda80'),
        'TownInn': ('f3bf85', '314e6a', '497589', '224379', 'ffbd68'),
        'FisheryHouse': ('e9c18a', '267b7c', '469797', JADE, '8bcaca'),
        'WatermillHouse': ('c98845', '3c6063', '628278', TIMBER, 'ffd77d'),
        'OnsenRyokan': (PAPER, '745348', '936e58', 'ac3856', 'ffcf82'),
        'GlassWorkshop': ('ffe1ad', '24606a', '43868c', '328f9a', '459eae'),
    }[part.name]
    width, depth = half * 2, front * 2
    peak = eaves + (front + .85) * (.299 if part.name=='OnsenRyokan' else .52)
    part.box(STONE, (0, .19, 0), (width + .306, .38, depth + .267), .06)
    part.loft(wall, [[(side * half, level, forward) for level, forward in
                      ((.34, -front), (.34, front), (eaves + .281, front),
                       (peak - .161, 0), (eaves + .281, -front))] for side in SIDES])
    for side in SIDES:
        face = part.at((0, 0, side * front), yaw=0 if side > 0 else pi)
        face.box(TIMBER, (0, .72, .029), (width, .681, .094))
        for level in (.433, 1.063, 3.041, eaves - .136):
            face.box(WALNUT, (0, level, .062), (width + .259, .144, .167))
        for east in (-half, -1.168, 1.168, half):
            face.box(WALNUT, (east, eaves / 2 + .086, .037), (.176, eaves, .217), .022)
        if side < 0:
            window(face.at((0, 2.066, .038)), 1.735, 1.293, light, 5)
        if not (mill and side > 0):
            for end in SIDES:
                window(face.at((end * (half + 1.168) / 2, 2.008, .037)), half - 1.694,
                       1.526, light if side > 0 else 'ddab73', 5 if post else 4, glass)
        gable = part.at((side * half, 0, 0), yaw=side * pi / 2)
        gable.box(TIMBER, (0, .733, .032), (depth, .74, .085))
        for level in (.432, 1.073, 3.037, eaves - .117):
            gable.box(WALNUT, (0, level, .063), (depth + .194, .176, .185))
        for index in range(-2, 3):
            height = peak - eaves - abs(index) * (.23 if part.name=="OnsenRyokan" else .397)
            gable.box(TIMBER, (index * .763, eaves + height / 2 - .138, .061), (.139, height, .146))
        gable.at((0, eaves + .556, .166), roll=pi / 4).box(tiles, ORIGIN, (.68, .68, .106), .035)
        gable.tube(GOLD, [(0, eaves + .556, .213), (0, eaves + .556, .246)], .142, 8)
        if not (mill and side > 0):
            window(gable.at((0, 2.061, .049)), front * 1.06, 1.397, light, 6, glass)
        for end in SIDES:
            gable.box(WALNUT, (end * front * .675, eaves / 2 + .119, .027), (.137, eaves, .165))
    if post:
        hip_roof(part,half,front,eaves)
    elif part.name=='OnsenRyokan':
        lower = Part(part.name,Matrix.Translation((0,eaves*.43,0)) @ Matrix.Diagonal((1,.57,1,1)),part.cages)
        roof(lower,half,front,eaves,tiles,trim)
    else:
        roof(part,half,front,eaves,tiles,trim)
    if inn:
        gable_dormer(part,-.34,4.49,2.41,1.69,2.6,tiles)
    if part.name=='FisheryHouse':
        for s in SIDES:
            part.tube(WALNUT,[(s*2.42,4.64,.7),(s*2.42,6.86,.7)],.072)
            for k in range(3):
                part.tube(PAPER if k%2 else RED,[(s*2.42,6.09+.21*k,.7),(s*2.42+.79-.074*k,6.06+.21*k,.79)],.114-.018*k,5)
    if part.name=='OnsenRyokan':
        ryokan(part)
    if glass:
        glass_kiln(part)
    street = part.at((0, 0, front))
    if mill:
        mill_front(street)
        ropes_and_logs(part)
        return
    street.box(WALNUT, (0, 1.663, .106), (2.307, 2.747, .205))
    for index in range(-4, 5):
        street.box(TIMBER, (index * .233, 1.618, .213), (.195, 2.427, .081))
    for level in (.751, 1.842):
        street.box(CEDAR, (0, level, .249), (2.084, .095, .092))
    for side in SIDES:
        street.box(BRASS, (side * .148, 1.453, .273), (.085, .343, .068), .017)
    street.box(WALNUT, (0, .185, .49), (width + .122, .353, 1.13), .035)
    for index in range(4):
        street.box(CEDAR if index % 2 else 'b36837', (0, .342, .155 + index * .291),
                   (width + .186, .07, .282), .017)
    for index in range(2):
        street.box(TIMBER if index else CEDAR, (0, .061 * (2 - index), 1.221 + index * .277),
                   (3.123 + index * .39, .122 * (2 - index), .402), .035)
    awning = 3.103 if inn else (3.537 if post else 3.347)
    noren(street.at((0, awning - .69, .439)), curtain)
    if inn:
        balcony(street)
    else:
        canopy = street.at((0, awning, .523), tilt=.193)
        canopy.box(WALNUT, (0, -.101, 0), (width + .305, .175, 1.415), .035)
        canopy.box(tiles, (0, .014, 0), (width + .494, .156, 1.541), .035)
        for index in range(-8, 9):
            canopy.box(trim, (index * half / 8, .098, 0), (.086, .071, 1.529), .017)
    for end in SIDES:
        street.box(WALNUT, (end * (half - .148), awning / 2, .924), (.157, awning - .291, .177), .022)
        if part.name not in ('FisheryHouse', 'GlassWorkshop'):
            lantern(street.at((end * (half - .874), awning - .831, .918)), RED if post else 'ff9148')
    if post:
        street.box(WALNUT, (0, 4.279, .187), (1.707, 1.224, .206), .06)
        street.box(RED, (0, 4.279, .298), (1.513, 1.047, .09), .035)
        post_mark(street.at((0, 4.313, .346)), .955)
        mailbox(street.at((3.15, 0, 1.59)))
    elif part.name == 'FisheryHouse':
        fishery(street)
    elif glass:
        workshop(street)
    elif part.name == 'OnsenRyokan':
        for end in SIDES:
            pot = street.at((end * 2.674, .37, .713))
            pot.turn(JADE, ORIGIN, [(0, .213), (.355, .311), (.464, .343)], 10)
            for index in range(5):
                sprig = pot.at((0, .372, 0), yaw=index * 2.39, roll=.122 * index)
                sprig.oval(LEAF if index % 2 else BAMBOO, (0, .426, 0), (.095, .553, .116), 6)


def lighthouse(part):
    part.turn(SLATE, ORIGIN, [(0, 1.87), (.081, 1.9), (.424, 1.9), (.503, 1.846)], 32)
    part.turn(RICE, ORIGIN, [(.43, 1.827), (.55, 1.867), (.683, 1.824), (.75, 1.78),
                             (7.62, 1.192), (7.837, 1.234), (8.16, 1.606)], 32)
    part.turn(RED, ORIGIN, [(6.138, 1.339), (6.184, 1.354), (7.238, 1.264), (7.27, 1.239)], 32)
    part.turn(BLUE, ORIGIN, [(8, 1.474), (8.154, 1.884), (8.29, 1.891), (8.345, 1.84)], 32)
    part.turn(NAVY, ORIGIN, [(8.33, 1.847), (8.404, 1.847)], 32)
    part.turn(PAPER, ORIGIN, [(8.4, 1.167), (8.561, 1.167), (8.635, 1.074)], 24)
    for index in range(16):
        strut = part.at(yaw=index * tau / 16)
        strut.tube(NAVY, [(0, 8.379, 1.746), (0, 9.238, 1.746)], .041, 6)
        if index % 2 == 0:
            strut.tube(BLUE, [(0, 7.651, 1.149), (0, 8.152, 1.713)], .073, 6)
            strut.oval(GOLD, (0, 9.244, 1.746), (.068, .081, .068), 6)
            strut.box(NAVY, (0, 9.289, 1.062), (.091, 1.502, .13), .017)
    for level, radius in ((8.705, .029), (9.217, .051)):
        part.hoop(NAVY, (0, level, 0), 1.746, radius, 32)
    part.turn('fff19a', ORIGIN, [(8.592, 1.057), (9.989, 1.057)], 16, material='Glass')
    part.turn(BRASS, ORIGIN, [(8.58, .552), (8.751, .334), (9.827, .334), (9.971, .552)], 16)
    part.turn('fff4a1', ORIGIN, [(8.729, .41), (8.935, .67), (9.22, .749),
                                (9.47, .749), (9.74, .635), (9.891, .38)], 16)
    for index in range(5):
        level = 8.936 + index * .183
        radius = .794 - .026 * (index - 2) ** 2
        part.turn('ffcf56' if index % 2 else RICE, ORIGIN,
                  [(level - .062, radius), (level, radius + .063), (level + .054, radius)], 16)
    part.turn(NAVY, ORIGIN, [(9.937, 1.149), (10.049, 1.232), (10.126, 1.502)], 24)
    part.turn(RED, ORIGIN, [(10.103, 1.494), (10.17, 1.546), (10.244, 1.523), (10.352, 1.312),
                            (10.628, 1.227), (10.877, 1.065), (11.095, .843), (11.247, .575)], 32)
    part.turn(SCARLET, ORIGIN, [(10.171, 1.553), (10.245, 1.539)], 32)
    for index in range(8):
        part.at(yaw=index * pi / 4).tube(WINE, [(0, 10.241, 1.51), (0, 10.353, 1.316),
                                                (0, 10.631, 1.23), (0, 10.88, 1.069),
                                                (0, 11.1, .848), (0, 11.239, .562)], .03, 6)
    part.turn(BRASS, ORIGIN, [(11.222, .613), (11.278, .607), (11.3, .542)], 24)
    for index in range(4):
        level = 3.569 + (index % 2) * 1.016
        radius = 1.78 - (level - .75) * .588 / 6.87
        portal = part.at(yaw=index * pi / 2).at((0, level, radius), tilt=.0854)
        portal.tube(NAVY, [(0, 0, -.101), (0, 0, .093)], .401, 16)
        portal.tube('6fcad5', [(0, 0, .073), (0, 0, .116)], .302, 16)
        portal.at((0, 0, .116), tilt=pi / 2).hoop(GOLD, ORIGIN, .31, .038, 16)
        portal.box(BLUE, (0, 0, .128), (.055, .566, .046))
        portal.box(BLUE, (0, 0, .129), (.566, .055, .046))
    for index, color in enumerate((PAPER, NAVY, BLUE)):
        radius = .677 - .094 * index
        arch = [(-radius, .256), (radius, .256)] + [
            (radius * cos(angle * pi / 10), 1.926 + radius * sin(angle * pi / 10)) for angle in range(11)]
        part.loft(color, [[(east, level, forward + index * .074 - .085 * level)
                           for east, level in arch] for forward in (1.515, 1.902)])
    part.tube(GOLD, [(0, 1.89, 1.868), (0, 1.89, 1.955)], .227, 12)
    part.tube(SEA, [(0, 1.89, 1.948), (0, 1.89, 1.969)], .157, 12)
    part.oval(GOLD, (.312, 1.198, 1.961), (.082, .082, .076))
    for step in range(2):
        part.box(STONE if step else MIST, (0, .079 * (2 - step), 2.084 + step * .329),
                 (1.508 + step * .277, .158 * (2 - step), .506), .035)


def bridge_rise(east):
    return .95 * (1 - (east / 5) ** 2)


def bridge(part):
    def arc(color, stations, forward, width, low, high, bevel=None):
        part.loft(color, [[(east, bridge_rise(east) + level, forward + side * width / 2)
                           for level, side in ((low, -1), (low, 1), (high, 1), (high, -1))]
                          for east in stations], bevel)

    stations = [index / 3 for index in range(-15, 16)]
    joints = [east for east in stations if abs(east) > .36] + [-.17, .17]
    joints.sort()
    for index, (start, end) in enumerate(zip(joints, joints[1:])):
        plank = [start, 0, end] if start < 0 < end else [start, end]
        arc((TIMBER, 'ad5931', 'bd6936', 'ab5533')[index % 4], plank, 0, 2.2, -.182, 0, .017)
    for side in SIDES:
        forward = side * .958
        arc(RED, stations, forward, .206, -.408, -.09, .035)
        arc(WINE, stations, forward, .181, -.44, -.348)
        arc(RED, stations, forward, .106, .302, .398, .017)
        arc(RED, stations, forward, .168, .795, .946, .035)
        arc(SCARLET, stations, forward, .115, .936, .97, .012)
        for index in range(-9, 10):
            east = 4.856 * index / 9
            post = part.at((east, bridge_rise(east), forward))
            if index % 3:
                post.box(RED, (0, .591, 0), (.079, .486, .079), .012)
                continue
            post.box(RED, (0, .348, 0), (.194, 1.555, .207), .022)
            post.box(WINE, (0, .113, 0), (.237, .178, .237), .022)
            post.box(NAVY, (0, 1.061, 0), (.232, .151, .228), .022)
            post.turn(BRASS, ORIGIN, [(1.126, .135), (1.173, .142), (1.211, .086)], 10)
            post.turn(GOLD, ORIGIN, [(1.196, .081), (1.232, .123), (1.307, .129),
                                     (1.355, .098), (1.409, .041), (1.483, .017)], 10)
            post.tube(BRASS, [(0, -.183, side * .079), (0, -.183, side * .129)], .054, 6)


def wheel(part):
    hub = part.at(tilt=pi / 2)
    hub.turn(TIMBER, ORIGIN, [(-.881, .302), (-.814, .362), (.814, .362), (.881, .302)], 16)
    for side in SIDES:
        cheek = hub.at((0, side * .443, 0))
        cheek.turn(WALNUT, ORIGIN, [(-.088, 2.49), (-.088, 2.764), (.088, 2.764), (.088, 2.49)], 48, loop=True)
        cheek.turn(CEDAR, (0, side * .084, 0), [(-.018, 2.532), (-.018, 2.71),
                                               (.018, 2.71), (.018, 2.532)], 48, loop=True)
        cheek.turn(WALNUT, ORIGIN, [(-.102, .487), (-.073, .562), (.084, .562), (.124, .498)], 16)
        cheek.turn(SLATE, (0, side * .278, 0), [(-.093, .405), (.093, .405)], 16)
        cheek.turn(HONEY, (0, side * .432, 0), [(-.035, .217), (.035, .217)], 12)
        cheek.box(WALNUT, (0, side * .476, 0), (.185, .074, .185), .017)
    for index in range(16):
        spoke = part.at(roll=index * tau / 16)
        for side in SIDES:
            spoke.box(CEDAR if index % 2 else TIMBER, (0, 1.519, side * .382), (.147, 2.344, .166), .022)
            spoke.box(WALNUT, (0, 2.844, side * .461), (.215, .527, .157), .022)
            spoke.tube(GOLD, [(0, 2.62, side * .521), (0, 2.62, side * .576)], .063, 7)
            spoke.tube(BRASS, [(0, .454, side * .531), (0, .454, side * .577)], .044, 6)
        blade = spoke.at((0, 2.868, 0), roll=.156)
        blade.box(HONEY if index % 2 else 'd5843c', ORIGIN, (.144, .459, 1.17), .022)
        blade.box(PINE, (-.011, .194, 0), (.167, .079, 1.18), .017)
        spoke.at(roll=pi / 16).box(TIMBER, (0, 2.526, 0), (.162, .146, .912), .022)


def bamboo(part, length, radius, slant=0):
    part.loft(BAMBOO, [[(east * width, level + east * cut, forward * width)
                       for east, forward in circle(12)] for level, width, cut in
                      ((0, radius, 0), (length, radius, slant), (length, radius * .74, slant * .74),
                       (length - radius * 1.6, radius * .74, 0))])
    part.turn(LEAF, ORIGIN, [(length - radius * 1.63, radius * .796),
                             (length - radius * 1.54, radius * .796)], 12)
    for junction in (.218, .718):
        part.turn(REED, (0, length * junction, 0), [(-.028, radius), (-.019, radius * 1.129),
                                                   (.017, radius * 1.129), (.028, radius)], 12)


def fountain(part, height, reach, floor):
    bamboo(part, height, .126, .034)
    outlet = part.at((0, height - .194, 0), tilt=pi / 2 + .172)
    bamboo(outlet, reach, .087, .036)
    for offset in (-.31, -.083):
        part.turn(WALNUT, (0, height + offset, 0), [(0, .138), (.049, .138)], 12)
    tip = height - .194 - sin(.172) * reach
    forward = cos(.172) * reach
    flow = [(0, tip, forward - .021), (0, tip - .038, forward + .063),
            (0, tip - .123, forward + .104), (0, floor, forward + .145)]
    part.tube('7ae8e8', flow, (.037, .034, .027, .023), 7, material='Glass')
    part.tube('cffff5', flow, .014, 5)


def garden(part):
    basin = part.at((.341, 0, 0))
    basin.turn(STONE, ORIGIN, [(0, .485), (.103, .587), (.397, .753), (.59, .726),
                               (.64, .671), (.638, .47), (.53, .403), (.356, .31)], 14, soft=True)
    basin.turn(SLATE, ORIGIN, [(.034, .525), (.121, .603), (.189, .609)], 14)
    basin.turn(JADE, ORIGIN, [(.456, .376), (.5, .405)], 20)
    basin.turn('83ddd4', ORIGIN, [(.502, .396), (.568, .437)], 20, material='Glass')
    basin.hoop('b4fff1', (0, .571, 0), .192, .012, 16)
    fountain(part.at((-1.995, 0, 0), yaw=pi / 2), 1.753, .446, 1.067)
    for side in SIDES:
        post = part.at((-.893, 0, side * .195))
        bamboo(post, 1.107, .081, .053)
        for level in (.808, .854, .994):
            post.turn(TIMBER, ORIGIN, [(level, .09), (level + .036, .09)], 10)
    part.tube(WALNUT, [(-.893, .91, -.347), (-.893, .91, .347)], .048, 8)
    rocker = Part('ShishiOdoshiTube').at(roll=pi / 2 - .319).at((0, -.782, 0))
    bamboo(rocker, 1.412, .133, -.131)
    rocker.turn(WALNUT, ORIGIN, [(.718, .146), (.837, .146)], 12)
    part.rocker = rocker
    for index, (east, forward, radius) in enumerate(((-1.873, .213, .294), (-1.577, -.266, .329),
                                                    (-.36, -.427, .244), (-.232, .516, .196),
                                                    (.992, -.278, .236), (-1.112, .379, .216))):
        pebble = part.at((east, radius * .278, forward), yaw=index * 1.94)
        pebble.oval(SLATE if index % 2 else STONE, ORIGIN, (radius, radius * .65, radius * .849), 7, soft=True)
        if index % 2 == 0:
            pebble.oval(LEAF, (0, radius * .418, 0), (radius * .807, radius * .248, radius * .51), 6)


def bath(part):
    part.turn(WALNUT, ORIGIN, [(0, 1.449), (.385, 1.449), (.39, 1.36), (.08, 1.36)], 32)
    for index in range(32):
        stave = part.at(yaw=index * tau / 32)
        stave.box((HONEY, 'e79a50', PINE, 'e9a15c')[index % 4], (0, .228, 1.409), (.279, .456, .154), .017)
    part.turn(PINE, ORIGIN, [(.396, 1.49), (.451, 1.5), (.47, 1.474), (.47, 1.348),
                             (.451, 1.315), (.402, 1.323)], 48, loop=True)
    for level in (.081, .313):
        part.turn(SLATE, (0, level, 0), [(0, 1.482), (0, 1.498), (.052, 1.498), (.052, 1.482)], 48, loop=True)
    part.turn('38adba', ORIGIN, [(.093, 1.353), (.176, 1.353)], 40)
    part.turn('78ebe6', ORIGIN, [(.183, 1.331), (.247, 1.331)], 40, material='Glass')
    for index in range(3):
        part.at((.024 * index, 0, 1.644 + index * .293), yaw=.083 - .064 * index).box(
            (STONE, MIST, SLATE)[index], (0, .057 * (3 - index), 0),
            (1.132 + .177 * index, .114 * (3 - index), .414), .035)
    tap = part.at(yaw=-.767).at((0, 0, -1.574))
    fountain(tap, 1.217, .734, .24)
    for radius in (.121, .254):
        tap.hoop('befbf5', (0, .251, .867), radius, .011, 18)
    for side in SIDES:
        tap.oval(STONE, (side * .216, .097, -.1), (.314, .198, .247), 8, soft=True)
    bucket = part.at((-.416, .218, .124), tilt=.076, yaw=.634, roll=-.061)
    bucket.turn(HONEY, ORIGIN, [(0, .192), (.219, .235), (.245, .23), (.245, .196),
                                (.22, .192), (.036, .163)], 16)
    for level in (.041, .158):
        bucket.hoop(WALNUT, (0, level, 0), .201 + .19 * level, .014, 16)
    bucket.tube(PINE, [(.219 * cos(index * pi / 10), .182 + .221 * sin(index * pi / 10), 0)
                       for index in range(11)], .02, 6)
    bucket.box(RICE, (.09, .267, 0), (.168, .053, .467), .017)
    bucket.box(PAPER, (.09, .207, .231), (.168, .163, .052), .017)
    bucket.box(SEA, (.09, .156, .256), (.171, .023, .015))


def cup(part):
    part.turn(TIMBER, ORIGIN, [(0, .112), (.023, .136), (.034, .131)], 12)
    part.turn(RICE, ORIGIN, [(.029, .059), (.054, .074), (.171, .089), (.186, .085),
                             (.186, .074), (.132, .068)], 12)
    part.turn(JADE, ORIGIN, [(.079, .079), (.115, .085)], 12)
    part.turn('85a33c', ORIGIN, [(.139, .069), (.164, .072)], 12)


def tea_service(part):
    part.box(INK, (0, .037, 0), (.759, .074, .937), .035)
    part.box(WINE, (0, .079, 0), (.689, .031, .863), .012)
    pot = part.at((-.046, .095, -.126), yaw=-.189)
    pot.turn(JADE, ORIGIN, [(0, .134), (.069, .206), (.192, .202), (.276, .135)], 12, soft=True)
    pot.turn(TILE, ORIGIN, [(.235, .144), (.268, .178), (.287, .154), (.313, .048)], 12)
    pot.oval(GOLD, (0, .332, 0), (.051, .046, .051))
    pot.tube(JADE, [(-.115, .093, 0), (-.232, .142, 0), (-.275, .267, 0)], (.085, .056, .046), 8)
    pot.tube(TILE, [(.143, .145, 0), (.355, .207, 0)], (.047, .072), 9)
    for side in SIDES:
        cup(part.at((side * .168, .096, .239)))


def sweets(part):
    part.turn(WINE, ORIGIN, [(0, .287), (.061, .353), (.079, .346)], 16)
    part.turn(PAPER, ORIGIN, [(.073, .26), (.084, .293)], 16)
    for side in SIDES:
        skewer = part.at((side * .096, .165, 0), yaw=-.216 * side)
        skewer.tube(BRASS, [(0, 0, -.311), (0, 0, .409)], .014, 6)
        for index, color in enumerate(('f48d9b', RICE, '9ac758')):
            skewer.oval(color, (0, 0, (index - 1) * .157), (.088, .086, .087), 8)


def parasol(part):
    part.turn(SLATE,ORIGIN,[(-.22,.396),(.023,.5)],16)
    part.turn(SLATE, ORIGIN, [(0, .51), (.102, .525), (.206, .431), (.236, .241)], 16)
    part.turn(WALNUT, ORIGIN, [(.2, .106), (4.699, .097)], 12)
    part.turn(GOLD, ORIGIN, [(3.279, .146), (3.342, .189), (3.473, .179), (3.531, .14)], 12)

    def silk(color, profile):
        part.loft(color, [[(radius * east, level - (index % 2) * radius * .014, radius * forward)
                           for index, (east, forward) in enumerate(circle(48))]
                          for radius, level in profile], loop=True)

    silk('db2c31', [(.136, 4.688), (1.593, 4.354), (3.16, 3.862), (3.624, 3.627),
                    (3.624, 3.563), (3.16, 3.806), (1.593, 4.298), (.136, 4.628)])
    silk('ffb96a', [(3.213, 3.851), (3.294, 3.81), (3.294, 3.774), (3.213, 3.815)])
    silk(WINE, [(3.552, 3.682), (3.635, 3.642), (3.635, 3.545), (3.552, 3.586)])
    for index in range(24):
        rib = part.at(yaw=index * tau / 24)
        rib.tube('ff7851', [(0, 4.663, .106), (0, 4.352, 1.593), (0, 3.857, 3.16),
                            (0, 3.616, 3.637)], .026, 5)
        rib.tube(PINE, [(0, 4.591, .147), (0, 4.292, 1.588), (0, 3.789, 3.16),
                        (0, 3.565, 3.66)], .03, 6)
        rib.tube(HONEY, [(0, 3.396, .138), (0, 4.298, 1.578)], .029, 6)
    part.turn(WINE, ORIGIN, [(4.524, .397), (4.652, .458), (4.722, .277), (4.748, .157)], 24)
    part.turn(GOLD, ORIGIN, [(4.712, .157), (4.792, .152), (4.88, .079)], 12)
    for side in SIDES:
        seat = part.at((side * 1.59, 0, 0))
        seat.box(TIMBER, (0, .485, 0), (.89, .163, 3.6), .035)
        seat.box('dc2437', (0, .585, 0), (.924, .1, 3.377), .035)
        seat.box(WALNUT, (0, .216, 0), (.132, .119, 2.901), .017)
        for end in SIDES:
            footing(seat,0,end*1.424,.817)
            seat.box(WALNUT, (0, .215, end * 1.424), (.707, .43, .164), .022)
            seat.box(RED, (0, .637, end * 1.548), (.92, .014, .105))
            seat.box(WINE, (end * .451, .467, 0), (.054, .282, 3.336), .017)
            seat.box('ffbd74', (end * .481, .374, 0), (.014, .025, 3.292))
        if side < 0:
            sweets(seat.at((0, .635, 1.053), yaw=.124))
        else:
            tea_service(seat.at((0, .635, -1.037)))


def bench(part):
    for end in SIDES:
        foot = part.at((end * .696, 0, 0))
        foot.box(WALNUT, (0, .311, 0), (.167, .126, .627), .022)
        for side in SIDES:
            footing(foot,0,side*.211)
            foot.at((0, .171, side * .192), tilt=-side * .117).box(TIMBER, ORIGIN, (.129, .349, .137), .022)
        foot.at((0, .558, -.267), tilt=-.14).box(WALNUT, ORIGIN, (.104, .831, .103), .017)
    part.box(CEDAR, (0, .217, 0), (1.511, .102, .108), .017)
    for index, shade in enumerate((HONEY, 'd78842', 'ebb05c')):
        part.box(shade, (0, .417, (index - 1) * .181 + .037), (1.9, .086, .169), .022)
    for index, shade in enumerate((CEDAR, HONEY)):
        plank = part.at((0, .68 + index * .187, -.209 - index * .027), tilt=-.14)
        plank.box(shade, ORIGIN, (1.9, .161, .084), .022)
        for side in SIDES:
            plank.tube(BRASS, [(side * .696, 0, .032), (side * .696, 0, .053)], .022, 8)
    tray = part.at((.724, .46, .058), yaw=-.113)
    tray.box(WALNUT, (0, .023, 0), (.377, .046, .339), .012)
    cup(tray.at((0, .046, 0)))


def aqueduct(part):
    """Co-locate with WatermillHouse. Wheel rotates about +Z at (0,2.6,3.22)."""
    channel = part.at((0,0,3.22))
    current = part.current = Part('MillCurrent')
    # Bridge the whole pit, bearing on the banks beyond both the blade sweep
    # and the gable ends. The outlet cantilevers from the upper cross rails.
    for x in (-4.59,4.59,6.89):
        bent = channel.at((x,0,0))
        for s in SIDES:
            z = s*1.037
            ashlar(bent,0,-2.04,z,.58,2.38,.44,6,True)
            bent.box(WALNUT,(0,3.095,z),(.2,5.97,.176),.018)
            for h in (.48,5.10,5.83):
                bent.box('494144',(0,h,z),(.222,.139,.21),.014)
            for side in SIDES:
                if -4.8 < x+side < 7.4:
                    heel = -.48 if s<0 and abs(x+side)<4 else z
                    bent.tube(TIMBER,[(0,4.75,z),(side*1.085,6.01,heel)],.095,5)
        bent.box(TIMBER,(0,6.035,0),(.319,.243,2.46),.022)
        bent.box(HONEY,(0,6.077,0),(.334,.051,2.45),.016)
    # Raise the back board clear of the tiles and bring the chute forward.
    flume = channel.at((3.13,6.32,.245),roll=.027)
    flume.box(WALNUT,ORIGIN,(8.51,.157,1.19),.024)
    for side in SIDES:
        flume.box(CEDAR,(0,.218,side*.518),(8.49,.449,.125),.018)
        flume.tube('c5a455',[(-4.26,.443,side*.518),(4.264,.443,side*.518)],.064,8)
        for j in range(15):
            x = .582*j-4.139
            flume.box(TIMBER,(x,.167,side*.618),(.108,.608,.092),.012)
            flume.tube(BRASS,[(x,.115,side*.641),(x,.115,side*.691)],.031,6)
    flume.box('369c9d',(0,.172,0),(8.51,.177,.951))
    for k in range(16):
        Part('MillCurrent',flume.matrix,current.cages).oval('98e3d7' if k%3 else 'effff1',(-3.93+k*.486,.261,.31*sin(k*4.12)),
                   (.324+.139*cos(k*5),.009,.027),6)
    for side in SIDES:
        flume.box(WALNUT,(1.49,.557,side*.68),(.167,1.67,.151),.013)
    flume.box(TIMBER,(1.49,1.27,0),(.233,.18,1.84),.015)
    flume.box(CEDAR,(1.456,.671,0),(.102,.714,.96),.017)
    flume.tube(INK,[(1.45,.63,0),(1.45,1.58,0)],.044)
    flume.hoop(BRASS,(1.45,1.51,0),.277,.034)
    for j in range(3):
        flume.at((1.45,1.51,0),yaw=j*pi/3).box(BRASS,ORIGIN,(.57,.031,.031))
    for side in SIDES:
        channel.box(WALNUT,(1.27,6.057,side*1.037),(12.23,.216,.175),.018)
    for x in (-3.505,-1.02,.82,2.66,3.505,5.72):
        channel.box(TIMBER,(x,6.119,0),(.187,.171,2.38),.014)
    for z in (-.50,.99):
        channel.loft(WALNUT,[[(x,6.1+h+.027*(x+1.1),z+d) for h,d in
                              ((-.104,-.077),(.071,-.077),(.071,.077),(-.104,.077))]
                             for x in (-1.12,7.37)])
    # A sheet of water follows a ballistic fall onto the descending paddles.
    curtain = [(-1.11,6.47,.245),(-1.41,6.4,.225),(-1.67,6.14,.19),
               (-1.91,5.62,.13),(-2.17,4.82,.065)]
    channel.loft('56c3be',[[(x+offset,y+h,z+shift) for offset,h,z in
                            ((0,0,-.435),(0,0,.435),(.083,-.131,.421),(.083,-.131,-.421))]
                           for x,y,shift in curtain])
    for j in range(6):
        channel.tube('c3f4ed',[(x-.004,y+.019,j*.152-.397+shift) for x,y,shift in curtain],
                     (.017,.02,.03,.034,.017),5)
    for j in range(17):
        a = 2.42*j
        channel.oval('cef8e8',(-2.16+.26*cos(a),4.86+.107*sin(a*4),.487*sin(a)),(.069,.096,.058),5)
    # Curved bed below the wheel sweep. A continuous open tailrace bends out to the stream.
    def bed(x):
        return -.814+.023*x*x
    channel.loft('435d5d',[[(x,bed(x)+y,z) for z,y in ((-1.02,-.49),(1.02,-.49),(1.02,0),(-1.02,0))]
                           for x in (j*.49 for j in range(-7,8))])
    # Follow the V2 stream in mill-local coordinates, +X upstream. Its water
    # datum at the axle is -0.30 m. A 12 mm surface offset avoids Z fighting.
    course = [(7.8,0),(6.55,0),(5.28,0),(4,0),(2.7,0),(1.38,0),(0,0),
              (-1.39,0),(-2.77,0),(-4.08,0),(-4.895,.1925),(-5.5,.77),
              (-6.17,1.8),(-6.72,2.704),(-7,3.998),(-7,5.45)]
    levels = [-.288+.01*x for x,_ in course[:10]]+[-.339,-.3505,-.3672,-.3824,-.411,-.447]
    banks = []
    for j,(x,z) in enumerate(course):
        a,b = course[max(0,j-1)],course[min(j+1,len(course)-1)]
        angle = atan2(b[1]-a[1],b[0]-a[0])
        banks.append(channel.at((x,0,z),yaw=-angle))
    def race_point(j,w,h):
        # Move each inner bank 16 cm out through the straight reach. Keep
        # the water, masonry and bottom keyed together back to the outlet.
        w += (1 if w>0 else -1)*.16*min(1,(len(course)-1-j)/5)
        x,y,z = banks[j].matrix @ Vector((0,h,w))
        return x,y,z
    part.loft('338f92',[[race_point(j,w,levels[j]+h) for w,h in
                       ((-.881,-.53),(.881,-.53),(.881,0),(-.881,0))] for j in range(len(course))])
    # Through-stones close the underside even in the deepest part of the cut.
    part.loft('435d5d',[[race_point(j,w,h) for w,h in
                     ((-.91,-2.04),(.91,-2.04),(.91,-.728),(-.91,-.728))] for j in range(len(course))])
    for k in SIDES:
        wall = [[race_point(j,k*w,y) for w,y in
                 ((.814,-2.04),(1.13,-2.04),(1.13,levels[j]+.411),(.814,levels[j]+.411))]
                for j in range(len(banks))]
        part.loft('526663',wall)
        for j,(lo,hi) in enumerate(zip(wall,wall[1:])):
            segment = Vector(hi[3])-Vector(lo[3])
            center = (Vector(lo[3])+Vector(hi[3]))*.5
            face = part.at(center,yaw=-atan2(segment.z,segment.x))
            ashlar(face,0,-.31,.153*k,segment.length+.055,.475,.49,3*j+k)
            face.oval('678543',(0,.124,.146*k),(segment.length*.39,.076,.223),7)
            if j%3!=1:
                face.oval('99ae4c',(.142,.133,.073*k),(segment.length*.19,.088,.18),6)
    for j in range(64):
        cell = (j*7)%(len(course)-1)
        t = (j*.618)%1
        x,z = [a+(b-a)*t for a,b in zip(course[cell],course[cell+1])]
        w = .634*sin(j*2.73)
        dx,dz = course[cell+1][0]-course[cell][0],course[cell+1][1]-course[cell][1]
        face = channel.at((x,levels[cell]*(1-t)+levels[cell+1]*t+.002,z),yaw=-atan2(dz,dx))
        Part('MillCurrent',face.matrix,current.cages).oval('e6fff0' if j%4 else '76d6c9',(0,0,w),(.15+.11*cos(j),.014,.044),6)
    for j in range(39):
        a = 2.41*j
        Part('MillCurrent',channel.matrix,current.cages).oval('e3ffed' if j%4 else 'a4eddb',(.37*cos(a)+(-1)**j*.987,-.277+.051*sin(j*3),
                     .716*sin(a)),(.123+.064*sin(7*a),.09,.089),6)
    for j in range(6):
        part.tube('94dcd5',[(-7.57+.228*j,-.446,8.648),(-7.57+.228*j,-.479,8.88),
                              (-7.58+.228*j,-.585,8.987)],.064,6)


def arch(part):
    """One closed, swept limestone body. Each station pairs intrados with outer cliff.
    Ripple both banks independently and carry a salt line around the entire foot."""
    left = [(4.85,-2.8,7.43,-2.8),(4.87,-.53,7.69,-.53),(4.95,-.13,7.57,-.13),
            (5.07,.17,7.46,.22),(5.11,.49,7.42,.53),(5.06,.69,7.51,.75),
            (4.91,.85,7.65,.94),(4.82,1.46,7.71,1.56),(4.98,1.59,7.47,1.72),
            (4.86,1.74,7.57,1.89),(4.71,2.91,7.48,3.01),(4.82,3.06,7.27,3.22),
            (4.69,3.22,7.42,3.37),(4.82,4.08,7.16,4.32),(4.97,4.47,7.21,4.68),
            (4.87,4.69,7.43,4.84),(4.98,5.53,7.58,5.71),(4.84,5.72,7.37,5.95),
            (4.77,6.41,7.45,6.68),(4.83,7.12,7.26,7.59),(4.78,7.979,7.17,8.62),
            (4.09,8.01,6.93,9.02),(3.79,8.23,6.66,9.89),(3.22,8.32,6.08,10.51),
            (2.63,8.73,5.09,10.68),(2.11,8.84,4.15,10.74),(1.52,9.12,3.47,10.56),
            (1.18,9.04,2.37,10.71),(.5,9.16,1.13,10.69)]
    stations = [(-a,b,-c,d) for a,b,c,d in left]+[(0,9.28,0,10.94)]
    for j,(a,b,c,d) in enumerate(reversed(left)):
        v = min(1,(b+2.8)/2)
        stations.append((a+.17*v*sin(.78*j),b+.125*v*sin(.52*j),
                         c+.26*v*cos(.71*j),d+v*(.09*sin(.45*j)+.55*max(0,(d-8)/3))))
    # Unequal shoulders and a dipping bed on the windward side.
    for j,(xi,yi,xo,yo) in enumerate(stations):
        lift = max(0,min(1,(yo-8.47)/1.87))
        hump = 1.04*max(0,1-abs(xo-4.2)/3.6)+.53*max(0,1-abs(xo+5)/2.31)
        stations[j] = xi,yi,xo,yo+lift*(hump+.156*cos(2.46*xo))
    # Matched overhangs run along the cliff. Vary cross sections in depth so the
    # doorway is never a planar extrusion or a necklace of separate rocks.
    contour = [(0,-.34),(.034,-.68),(.145,-.91),(.29,-.98),(.52,-1.04),(.75,-.94),(.92,-.8),
               (1,-.49),(1,.02),(.971,.53),(.86,.84),(.736,1.01),(.58,.989),(.39,1.07),
               (.24,1.0),(.094,.87),(.029,.64),(0,.35),(0,.03)]
    rings, dyes = [],[]
    for j,(xi,yi,xo,yo) in enumerate(stations):
        layer = min(j,len(stations)-1-j)
        seam = layer in ((4,8,14,17) if xi<0 else (4,11,17))
        ring = []
        for k,(u,v) in enumerate(contour):
            f = .068*sin(j*.83+.37*k)+.057*cos(j*1.73+k*.91)
            exposure = max(0,min(1,(yi-.56)/1.21))*min(1,max(0,(9.1-yi)*.73))
            x = xi+(xo-xi)*u+f
            x += exposure*u*(.26*sin(j*.53+.39*k)+.13*cos(k*2.7))
            y = yi+(yo-yi)*u
            if layer:
                y += min(1,layer*.37)*(.12*sin(k*.68+j*.13)+.038*cos(5*k+j*.59))
                y += exposure*min(1,2.3*u)*(.26*sin(k*.45-.1*j)+.177*sin(.36*j)+.104*cos(1.57*k))
            wide = (2.23+.21*cos(.29*j)+.135*sin(j*1.91)+.112*sin(k*4.3+j*.61))
            z = v*(wide-(.21 if seam else 0))+.26*sin(.24*j)+.1*cos(k*2.62)
            ring.append((x,y,z))
            if layer<4:
                palette = ('435b59','59736e','7c9284','a5a899')
                dye = palette[layer]
            elif layer==4:
                dye = 'ece0ba'
            elif layer==5:
                dye = 'c3b599'
            else:
                shade = .42*u+.2*sin(k*3.92+j*.76)+.17*cos(j*1.94)+.19
                dye = ('9b9081','b5aa97','cbbda4','dbd0b4','ede0c1','fbefd1')[max(0,min(5,int(shade*5)+1))]
                if seam and u>.15:
                    dye = '988d76' if k%5 else '867e68'
                if layer>=19 and u<.09:
                    dye = ('9e8775','a49886','b4a48e')[(k+j)%3]
                # Grow the moss on the limestone vertices. The irregular
                # edge curls down both faces and around the outer shoulders.
                edge = .70+.058*sin(2.43*j+.9*k)+.055*cos(j-k)
                if layer>=21 and u>edge:
                    turf = min(1,(u-edge)*5)*min(1,(layer-20)*.52)
                    x,y,z = ring[-1]
                    ring[-1] = (x+.085*turf*(1 if x>0 else -1),y+turf*(.126+.067*sin(j*3+k)),
                                z+.12*turf*v)
                    dye = ('64823f','8fa846','99b64e','76983e')[(k+3*j)%4]
            dyes.append(linear(dye))
        rings.append(ring)
    part.loft(PAPER,rings)
    part.cages['Pigment',None][2][-len(dyes):] = dyes
    # Water-cut notches on one side are offset from the other, like exposed
    # sedimentary shelves. The ledge follows the actual stone surface.
    for j in (6,10,15,19,40,46,51):
        for face in (3,12):
            run = []
            # Sink lip ends in the rock before the contour turns into the
            # passage. No exposed end cap on the inside edge of the pier.
            for k in range(face-1,face+3):
                p = Vector(rings[j][k])
                up = Vector((0,.12+.044*sin(j+k),0))
                lip = Vector((.086*sin(k+j),0,(-1 if face==3 else 1)*(.24+.09*sin(k*5))))
                if k in (face-1,face+2):
                    p -= lip*1.12
                run.append([p-lip*.39-up*.88,p+lip-up*.44,p+lip*.86+up*.36,p-lip*.41+up])
            part.loft(('b7a384','d0bfa1','c5b69d')[j%3],run)
    # Low marine shelves lean into the abutments, beyond the navigation envelope.
    for s in SIDES:
        for j in range(8):
            x = s*(5.84+.31*(j%4)+.26*sin(2*j))
            z = (-1 if j<4 else 1)*(1.42+.67*sin(3*j+s)+.34*(j%4))
            block = part.at((x,0,z),yaw=.79*j)
            h = (.86+.55*cos(3*j+s))*(1.32 if s<0 else .79)
            block.loft(('888c7d','b4ad94','989a86')[j%3],
                       [[(u*r*.94,y+.13*u if y>0 else y,v*r*.86)
                         for u,v in circle(8)] for y,r in ((-2.8,.72),(-.21,1.19),(.18,1.07),(h*.79,.94),(h,.67))])
            block.loft('637d65',[[(u*r*.966,y+.064*u,v*r*.896) for u,v in circle(8)]
                                  for y,r in ((-.36,1.25),(.13,1.17),(.28,1.03))])
    # Tufts and hanging vines start at the actual raised turf surface.
    for j in range(22,len(stations)-22):
        for k in (-1,0,1):
            top = part.at(rings[j][8+k],yaw=j*1.37+k)
            for l in range(3):
                top.tube('a7bd5a' if l%2 else '729742',[(0,-.08,0),(.11*(l-1),.18,.07),
                         (.27*(l-1),.376+.106*cos(4*j+l),.16)],(.054,.048,.004),4)
            if k and j%3!=1:
                p = Vector(rings[j][11 if k>0 else 5])
                q = Vector(rings[j][12 if k>0 else 4])
                for a in range(3):
                    start = p.lerp(q,a/3)
                    end = start+Vector((.174*sin(j+a),-.63-.51*cos(2*j+a),.091*k))
                    part.tube('728743',[start,end],(.064,.017),5)
                    for idx in range(4):
                        leaf = start.lerp(end,idx/3)
                        shoot = part.at(leaf,roll=(-1)**idx*.83)
                        shoot.oval(('a3b34e','698443')[(a+idx)%2],(.036,-.035,0),(.121,.209,.073),5)


def enamel(name):
    if name in bpy.data.materials:
        return bpy.data.materials[name]
    material = bpy.data.materials.new(name)
    material.diffuse_color = (1, 1, 1, 1)
    material.roughness = .77
    material.use_backface_culling = False
    if name == 'Glass':
        material.use_nodes = True
        shader = material.node_tree.nodes.get('Principled BSDF')
        shader.inputs['Base Color'].default_value = (1, 1, 1, 1)
        shader.inputs['Alpha'].default_value = .38
        shader.inputs['Roughness'].default_value = .14
        shader.inputs['Emission Color'].default_value = (1, .92, .72, 1)
        shader.inputs['Emission Strength'].default_value = .12
        material.surface_render_method = 'BLENDED'
    return material


def add_color(mesh, colors):
    layer = mesh.color_attributes.new(name='Color', type='FLOAT_COLOR', domain='POINT')
    for attr, color in zip(layer.data, colors, strict=True):
        attr.color = color
    mesh.color_attributes.active_color_index = 0


def bake(data, style, destination):
    points, faces, colors = data
    source = bpy.data.meshes.new('Cages')
    source.from_pydata(points, [], faces)
    edit = bmesh.new()
    edit.from_mesh(source)
    bmesh.ops.recalc_face_normals(edit, faces=list(edit.faces))
    edit.to_mesh(source)
    edit.free()
    add_color(source, colors)
    obj = bpy.data.objects.new('Finish', source)
    bpy.context.scene.collection.objects.link(obj)
    if style == 'soft':
        modifier = obj.modifiers.new('Catmull-Clark', 'SUBSURF')
        modifier.subdivision_type = 'CATMULL_CLARK'
        modifier.levels = 1
    elif style:
        modifier = obj.modifiers.new('Soft arrises', 'BEVEL')
        modifier.width = style
        modifier.segments = 2 if style >= .06 else 1
        modifier.limit_method = 'ANGLE'
    evaluated = obj.evaluated_get(bpy.context.evaluated_depsgraph_get())
    mesh = evaluated.to_mesh()
    result, polygons, shades = destination
    start = len(result)
    result.extend(tuple(vertex.co) for vertex in mesh.vertices)
    polygons.extend(tuple(index + start for index in face.vertices) for face in mesh.polygons)
    shades.extend(tuple(attr.color) for attr in mesh.color_attributes['Color'].data)
    evaluated.to_mesh_clear()
    bpy.data.objects.remove(obj, do_unlink=True)
    bpy.data.meshes.remove(source)


def assemble(part, pivot=None):
    root = pivot or bpy.data.objects.new(part.name, None)
    if pivot is None:
        bpy.context.scene.collection.objects.link(root)
    merged = defaultdict(geometry)
    for (material, style), data in part.cages.items():
        bake(data, style, merged[material])
    for material, (points, faces, colors) in merged.items():
        name = part.name if pivot else part.name + '_' + material
        mesh = bpy.data.meshes.new(name)
        mesh.from_pydata(points, [], faces)
        assert not mesh.validate(), name
        edit = bmesh.new()
        edit.from_mesh(mesh)
        assert all(edge.is_manifold and edge.is_contiguous for edge in edit.edges), name
        assert all(face.calc_area() > 1e-10 for face in edit.faces), name
        edit.free()
        for face in mesh.polygons:
            face.use_smooth = True
        mesh.set_sharp_from_angle(angle=.85 if part.name=='SeaArch' else 1.23)
        mesh.materials.append(enamel(material))
        add_color(mesh, colors)
        obj = bpy.data.objects.new(name, mesh)
        obj.parent = root
        bpy.context.scene.collection.objects.link(obj)
    if hasattr(part,'current'):
        assemble(part.current,root)
    if hasattr(part,'foundation'):
        assemble(part.foundation,root)
    if part.name == 'ShishiOdoshi':
        hinge = bpy.data.objects.new('ShishiOdoshiPivot', None)
        hinge.location = (-.893, 0, .91)
        hinge.parent = root
        bpy.context.scene.collection.objects.link(hinge)
        assemble(part.rocker, hinge)


def animate_current():
    """Cyclic travelling foam. Each crest returns below the surface, so the
    bright side of its orbit moves downstream on every frame, without a jump."""
    foam = bpy.data.objects['MillCurrent']
    foam.shape_key_add(name='Basis')
    mesh = foam.data
    # The bevel-free foam mesh retains the insertion order of the individual
    # ellipsoids. Find components by topology so the path is independent of tessellation.
    groups = []
    graph = defaultdict(set)
    for edge in mesh.edges:
        a,b = edge.vertices
        graph[a].add(b)
        graph[b].add(a)
    pending = set(graph)
    while pending:
        todo = [pending.pop()]
        seen = set(todo)
        while todo:
            for index in graph[todo.pop()]:
                if index in pending:
                    pending.remove(index)
                    todo.append(index)
                    seen.add(index)
        center = sum((mesh.vertices[i].co for i in seen),Vector())/len(seen)
        groups.append((center,seen))
    # Four positions describe the surface, falling arc and submerged return.
    # All shape keys are relative to the static, non-animated pose.
    keys = []
    for k in range(4):
        key = foam.shape_key_add(name='Current%02d'%k)
        keys.append(key)
        for center,indices in groups:
            x,zneg,y = center
            angle = tau*k/4+3.25*x-5.6*zneg+1.3*y
            if y>5.8:
                move = Vector((-.29,0,-.008))
                sink = .039
            else:
                bend = max(0,min(1,(-x-4.08)/2.92))*pi/2
                move = Vector((-.217*cos(bend),-.217*sin(bend),-.004))
                sink = .074 if abs(x)<2.2 else .039
            shift = move*sin(angle)+Vector((0,0,sink*(cos(angle)-.73)))
            for i in indices:
                key.data[i].co += shift
    scene = bpy.context.scene
    scene.frame_start,scene.frame_end = 1,49
    for j in range(5):
        for k,key in enumerate(keys):
            key.value = float(j%4==k)
            key.keyframe_insert('value',frame=1+j*12)
    foam.data.shape_keys.animation_data.action.name = 'MillFlow'
    scene.frame_set(1)


def build(output):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    builders = dict.fromkeys(HOUSES, house)
    builders.update(Lighthouse=lighthouse, TaikoBridge=bridge, Waterwheel=wheel, ShishiOdoshi=garden,
                    HinokiBath=bath, NodateParasol=parasol, ScenicBench=bench, MillAqueduct=aqueduct, SeaArch=arch)
    for name in ROOTS:
        part = Part(name)
        builders[name](part)
        assemble(part)
    animate_current()
    OUTPUT.parent.mkdir(exist_ok=True, parents=True)
    runpy.run_path(str(Path(__file__).with_name('gouache_atlas.py')))['bake_scene']('architecture')
    status = bpy.ops.export_scene.gltf(filepath=str(output), export_format='GLB', export_yup=True,
        export_animations=True, export_morph=True, export_morph_normal=False, export_animation_mode='ACTIONS',
        export_cameras=False, export_lights=False, export_vertex_color='ACTIVE',
        export_normals=True, export_texcoords=True, export_extras=False)
    assert status == {'FINISHED'}, status
    print('Exported:', output, output.stat().st_size, 'bytes')


def check_surface(name, points, triangles):
    from mathutils.bvhtree import BVHTree

    tree = BVHTree.FromPolygons(points.tolist(), triangles.tolist(), all_triangles=True)

    def height(east, forward):
        hit = tree.ray_cast((east, 15, forward), (0, -1, 0))[0]
        assert hit is not None, (name, east, forward)
        return hit.y

    if name == 'TaikoBridge':
        assert abs(height(0, 0) - .95) < .0001
        assert abs(max(points[:, 0]) - 5) < .0001 and abs(max(points[:, 2]) - 1.1) < .0001
        for index in range(-99, 100):
            assert abs(height(index / 20, 0) - bridge_rise(index / 20)) < .021, index
    elif name == 'Lighthouse':
        assert abs(points[:, 1].max() - 11.3) < .0001
        assert abs(height(0, 0) - 11.3) < .0001
    elif name == 'ScenicBench':
        assert abs(height(0, 0) - .46) < .0001 and abs(max(points[:, 0]) - .95) < .0001
    elif name == 'HinokiBath':
        assert abs(max(points[np.isclose(points[:, 1], .451), 0]) - 1.5) < .0001
    elif name == 'Waterwheel':
        assert abs(max(sqrt(east ** 2 + up ** 2) for east, up, _ in points) - 3.1) < .025
        assert all(abs(points[:, axis].max() + points[:, axis].min()) < .001 for axis in range(3))


def check_wheel_sweep(meshes):
    """Check the rim and blades through one full spoke pitch. Only flowing
    water may intersect these moving parts. The hub seats on the fixed shaft."""
    from mathutils.bvhtree import BVHTree
    w, faces, _ = meshes['Waterwheel_Pigment']
    rim = faces[np.linalg.norm(w[faces][:,:,:2],axis=-1).max(axis=1)>.81]
    obstacles = []
    # Every rotated triangle is inside this cylinder, including the ends of
    # the blade pins. Distance to a triangle's bounding box is a lower bound
    # throughout a full turn, including between the BVH samples below.
    radius = np.linalg.norm(w[:,:2],axis=1).max()
    half = np.abs(w[:,2]).max()
    blade_half = np.abs(w[rim,2]).max()
    def cylinder_gap(faces,depth):
        bounds = faces-[0,2.6,3.22]
        near = np.maximum(0,np.maximum(bounds.min(axis=1),-bounds.max(axis=1)))
        return np.hypot(np.maximum(0,np.linalg.norm(near[:,:2],axis=1)-radius),
                        np.maximum(0,near[:,2]-depth)).min()
    for name in ('MillAqueduct_Pigment','WatermillHouse_Stone','WatermillHouse_Pigment'):
        p,t,c = meshes[name]
        if name=='MillAqueduct_Pigment':
            liquids = ['338f92','369c9d','56c3be','c3f4ed','cef8e8','94dcd5']
            wet = np.zeros(len(c),bool)
            for tint in liquids:
                wet |= np.all(np.abs(c[:,:3]-linear(tint)[:3])<.0001,axis=1)
            assert wet.any()
            t = t[~wet[t].all(axis=1)]
            wood = p[t,1].max(axis=1)>.4
            wooden = t[wood]
            gap = cylinder_gap(p[wooden],half)
            # Banks and race bed pass under the paddles, clear of the hub.
            bank_gap = cylinder_gap(p[t[~wood]],blade_half)
            assert gap>=.18, ('aqueduct timber sweep',gap)
            assert bank_gap>=.16, ('wheel to masonry',bank_gap)
            frame = BVHTree.FromPolygons(p.tolist(),wooden.tolist(),all_triangles=True,epsilon=.04)
        elif name=='WatermillHouse_Pigment':
            roof = t[p[t,1].max(axis=1)>4]
            assert not frame.overlap(BVHTree.FromPolygons(p.tolist(),roof.tolist(),all_triangles=True,
                                                         epsilon=.04)), 'flume touches eaves'
        obstacles.append((name,p,t,BVHTree.FromPolygons(p.tolist(),t.tolist(),all_triangles=True)))
    samples = 16
    for sample in range(samples):
        a = sample*tau/(16*samples)
        spin = np.array([[cos(a),sin(a),0],[-sin(a),cos(a),0],[0,0,1]])
        turned = w@spin+[0,2.6,3.22]
        rotor = BVHTree.FromPolygons(turned.tolist(),rim.tolist(),all_triangles=True)
        for name,p,t,solid in obstacles:
            hits = rotor.overlap(solid)
            assert not hits, (name,sample,len(hits),p[t[hits[0][1]]],turned[rim[hits[0][0]]])
    print('Waterwheel timber clearance >= %.4f m for 360 degrees' % gap)
    print('Waterwheel race clearance >= %.4f m for 360 degrees' % bank_gap)
    return dict(sweptPosesPerPitch=samples,timberClearanceLowerBoundM=float(gap),
                masonryClearanceLowerBoundM=float(bank_gap))


def verify(path):
    from mathutils.bvhtree import BVHTree
    stats, meshes, doc = read_model(path,ROOTS,13_800_000)
    roots = stats['roots']
    assert {m['name'] for m in doc['materials']}=={'Pigment','Glass'}
    assert next(m for m in doc['materials'] if m['name']=='Glass')['alphaMode']=='BLEND'
    for name in ROOTS:
        key = name+'_Pigment'
        assert key in roots[name]['nodes']
        p,t,c = meshes[key]
        if name in ('Waterwheel','Lighthouse','TaikoBridge','HinokiBath','ScenicBench'):
            check_surface(name,p,t)
        if name in HOUSES:
            v,f,_ = meshes[name+'_Stone']
            assert v[:,1].min()<=-1.349
            tree = BVHTree.FromPolygons(v.tolist(),f.tolist(),all_triangles=True)
            front = 2.7 if name=='PostOffice' else 2.3
            samples = [(0,0),(2,0),(-2,0)]
            if name=='WatermillHouse':
                samples.extend((x,z) for x in (3.71,4.39,4.91) for z in (-1.30,0,1.30))
            else:
                half = 4.1 if name=='PostOffice' else 3.3
                samples.extend((x,front+z) for x in (-1.76,0,1.76) for z in (.85,1.23,1.70))
                samples.extend((s*(half+.095),front+z) for s in SIDES for z in (0,.6,1.17))
            for x,z in samples:
                top = tree.ray_cast((x,.34,z),(0,-1,0))[0]
                bottom = tree.ray_cast((x,-2,z),(0,1,0))[0]
                assert top is not None and top.y>=0 and bottom.y<=-1.349,(name,x,z,top,bottom)
            roots[name]['plinthRays'] = len(samples)
        if name in ('ScenicBench','NodateParasol'):
            assert -.24<roots[name]['min'][1]<=-.22
    hinge = roots['ShishiOdoshi']['nodes']
    assert hinge['ShishiOdoshiTube']['parent']=='ShishiOdoshiPivot'
    assert np.allclose(hinge['ShishiOdoshiPivot']['pivot'],[-.893,.91,0])
    p,t,_ = meshes['SeaArch_Pigment']
    assert p[:,1].min()<=-2.799
    # A triangle can only enter the reserved navigation box if its axis-aligned
    # bounds do. This is conservative and covers the full thickness of the arch.
    q = p[t]
    lower,upper = q.min(axis=1),q.max(axis=1)
    wall = (lower[:,1]<7.5)&(upper[:,1]>-.55)
    half = np.maximum(lower[wall,0],-upper[wall,0]).min()
    top = lower[(lower[:,0]<=0)&(upper[:,0]>=0),1].min()
    assert half>=4.3 and top>=7.5,(half,top)
    roots['SeaArch'].update(throughWidthAt7_5m=round(2*half,4),centerHeightLowerBound=round(top,4),
                            passageAxis='Z',draft=.55)
    assert roots['MillAqueduct']['nodes']['MillCurrent']['parent']=='MillAqueduct'
    clip, = doc['animations']
    assert clip['name']=='MillFlow' and len(clip['channels'])==1,clip
    target = clip['channels'][0]['target']
    assert doc['nodes'][target['node']]['name']=='MillCurrent' and target['path']=='weights'
    roots['MillAqueduct']['foamClip']=clip['name']
    roots['MillAqueduct'].update(check_wheel_sweep(meshes))
    roots['MillAqueduct'].update(origin='WatermillHouse',wheelCenter=[0,2.6,3.22],wheelAxis='+Z',
                                 waterY=-.288,outlet=[-7,-.447,8.67])
    return stats


if __name__ == '__main__':
    lawn = (0,0,'a6b578')
    sea = (0,0,'60b6b7')
    slope = (-.54,.125,'9ca976')
    wide = (1480,1060)
    mill = {'WatermillHouse':ORIGIN,'MillAqueduct':ORIGIN,'Waterwheel':(0,2.6,3.22)}
    views = [
        ('mill',mill,(-.35,2.64,2.41),(-4,5,12),20.9,wide,(-.61,0,'94a766')),
        ('wheel',mill,(-.01,3.04,3.65),(-5,4.4,11),11.37,(1320,1120),(-.58,0,'97a86c')),
        ('sluice',mill,(-2.96,.58,4.16),(-6,11,4),11.35,(1460,970),(-.61,0,'9aab73')),
        ('post',{'PostOffice':ORIGIN},(0,3.21,.55),(5,3,10),16.4,wide,slope),
        ('plinth',{'PostOffice':ORIGIN},(.58,.82,3.72),(4,2,9),9.9,(1430,860),(-1.1,.074,'99aa72')),
        ('arch',{'SeaArch':ORIGIN},(0,6.04,0),(1.6,1.3,12),23.26,(1620,1120),sea),
        ('passage',{'SeaArch':ORIGIN},(.5,5.86,0),(-7,.76,12),23.85,(1610,1120),sea),
        ('crossing',{'SeaArch':ORIGIN,'PostSkiff':(0,0,1.3)},(0,6.05,.2),(-4,1.55,13),24.24,(1720,1140),sea),
        ('ryokan',{'OnsenRyokan':ORIGIN},(.1,4.06,0),(7,3.6,11),16.7,wide,lawn),
        ('kiln',{'GlassWorkshop':ORIGIN},(-.4,3.41,0),(-7,3.3,11),15.2,wide,lawn),
        ('workshop',{'GlassWorkshop':ORIGIN},(.31,3.2,0),(9,3.2,9),13.9,wide,lawn),
        ('village',{'TownInn':(-5.51,0,0),'FisheryHouse':(5.51,0,0)},(0,2.75,0),(3,3.4,11),23,(1700,762),slope),
        ('tea',{'ScenicBench':(-4.38,0,2),'NodateParasol':(.42,0,0)},(-.71,2,0),(3,3,10),12.3,wide,(-.14,0,'9eaf77'))]
    publish(OUTPUT,OUTPUT.parents[2]/'.blender-tmp'/'v21_assets'/'arch',build,verify,views)
