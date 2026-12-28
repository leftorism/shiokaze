"""Shared, deterministic pigment studies and Blender corner-UV / vertex-light bake.

The PNG stores linear multipliers (no sRGB chunk). Rows are in PNG order. No
image datablock is needed in any production scene. --check needs only Python.
"""
from pathlib import Path
import math
import os
import struct
import sys
import zlib

ROOT = Path(__file__).resolve().parents[1]
TEMP = ROOT / '.blender-tmp' / 'v21_assets'
PNG = ROOT / 'public' / 'models' / 'gouache_atlas.png'
MAGIC = b'\x89PNG\r\n\x1a\n'
WOOD_GRAIN, ROOF_TILE, STONE_MORTAR, PLASTER_WALL, BARK_MOSS, FOLIAGE_DAB, WOVEN_CLOTH, SOFT_FUR = range(8)
SCALE = (.89, .82, .76, 1.02, 1.25, 1.39, 1.66, 1.77)


def chunk(kind, data):
    return struct.pack('>I', len(data)) + kind + data + struct.pack('>I', zlib.crc32(kind + data))


def study(tile):
    """A torus of cold-pressed paper. Every field, warp and stroke wraps at 256."""
    import numpy as np
    rng = np.random.default_rng(4509128 + tile)
    y, x = np.mgrid[:256, :256].astype(float)
    a, b = x*math.tau/256, y*math.tau/256
    sin, cos, exp = np.sin, np.cos, np.exp

    def wash(w, h):
        # Periodic lattice with C1 interpolation and anisotropic fibre lengths.
        field = rng.standard_normal((h, w))
        u, v = x*w/256, y*h/256
        i, j = u.astype(int), v.astype(int)
        u -= i
        v -= j
        u, v = u*u*(3-2*u), v*v*(3-2*v)
        return sum(field[(j+t) % h, (i+s) % w]*(u if s else 1-u)*(v if t else 1-v)
                   for t in range(2) for s in range(2))

    def strokes(count, length, width, angle, spread, vein=False):
        # Load each bristle bundle separately, taper both ends and break up
        # the rim. Index only its bounding square, wrapping the stamp itself.
        out = np.zeros_like(x)
        for _ in range(count):
            cx, cy = rng.integers(256, size=2)
            phi = angle + rng.normal()*spread + .32*math.sin(math.tau*(cx+cy)/256)
            c, s = math.cos(phi), math.sin(phi)
            l, w = rng.uniform(.48, 1.32, 2)*(length, width)
            dx, dy = math.ceil(abs(c)*l+abs(s)*w*1.6), math.ceil(abs(s)*l+abs(c)*w*1.6)
            j, i = np.mgrid[-dy:dy+1, -dx:dx+1]
            u = (i*c+j*s)/l
            v = (j*c-i*s)/w + .32*u*u
            dry = .14*sin(v*18+4*u)+.07*sin(v*39-u)
            load = np.clip((1-u*u-v*v+dry)*3.8, 0, 1)*(.85+.15*u+dry)
            if vein:
                load *= 1-.66*exp(-110*v*v)
            out[(cy+j) % 256, (cx+i) % 256] += load*rng.uniform(-1, .87)
        return out

    def line(t, spacing, sigma):
        return exp(-(((t + spacing*.5) % spacing - spacing*.5)/sigma)**2)

    paper = .006*wash(89, 85) + .004*rng.standard_normal(x.shape)
    cloud = wash(6, 7)
    flecks = wash(42, 46)
    cool = .004*cloud
    if tile == WOOD_GRAIN:
        knot = (1+cos(a-1.3))**8/256 * (1+cos(2*b+.7))**6/64
        v = y + 1.6*sin(2*a+b) + 1.9*sin(a-3*b) + knot*5*sin(6*b+2)
        grain = v + .55*wash(7, 17)
        ink = (.013*sin(grain*math.tau/8) - .045*line(grain, 8, .86)
               + .016*wash(5, 99) - .063*line(y+.38*sin(a), 64, 1.04)
               + .026*line(y-1, 64, 1.12) - .022*knot + .023*strokes(330, 20, 1.1, 0, .06))
    elif tile == ROOF_TILE:
        u = (x+.52*cloud)*math.tau/32
        v = y + 2.3*cos(u) + .31*flecks
        ink = (.047*cos(u) + .034*sin(u) - .063*line(x+.38*cloud-12, 32, 2.8)
               - .098*line(v, 64, 2.3) + .055*line(v-3, 64, 1.8) + .012*wash(44, 8)
               + .022*strokes(210, 8, 1.7, 1.57, .23))
        cool -= .012*cos(u)
    elif tile == STONE_MORTAR:
        # Scattered mineral inclusions on a warped torus. The two nearest
        # sites give a broken fissure with a wet lip, independent of courses.
        u = x + 5.7*wash(5, 4) + .83*flecks
        v = y + 4.1*wash(6, 5) + .65*wash(33, 28) + 8*sin(a+b)
        near = second = np.full_like(x, np.inf)
        ochre = np.zeros_like(x)
        for cx, cy in rng.uniform(0, 256, (19, 2)):
            dx, dy = (u-cx+128) % 256-128, (v-cy+128) % 256-128
            dist = np.hypot(dx+.37*dy, dy*1.14)
            ochre = np.where(dist < near, rng.uniform(-.019,.019), ochre)
            second = np.minimum(second, np.maximum(near, dist))
            near = np.minimum(near, dist)
        gap = second-near
        seam = np.clip(.39+.46*wash(9, 8)+.11*flecks, 0, 1)
        moss = np.clip(.62*wash(5, 7)+.22*flecks-.36, 0, 1)
        grit = np.maximum(0, wash(106, 97)-.98)
        ink = (ochre*np.tanh(gap*.16) + seam*(-.071*exp(-(gap/2.7)**2)
               + .021*exp(-((gap-5.2)/2.4)**2)) + .018*cloud + .012*flecks
               - .028*grit - .021*moss + .032*strokes(460, 8, 1.75, -.57, .39))
        cool += .008*wash(12, 11)
    elif tile == PLASTER_WALL:
        ink = (.013*cloud + .014*wash(21, 18) + .023*strokes(112, 23, 6.4, -.3, .44)
               + .034*strokes(740, 6, .7, .2, 1.32))
    elif tile == BARK_MOSS:
        u = x+3*sin(b+3*a)+1.8*wash(17, 6)+.53*flecks
        scar = line(u, 16, 1.45)*np.clip(.84+wash(22, 7), 0, 1)
        moss = np.maximum(0, cloud+flecks*.5-.48)
        ink = (.036*wash(29, 7) - .13*scar + .042*line(u-2.4, 16, 1.72)
               + .043*strokes(420, 12, 1.52, 1.57, .15) - .037*moss)
        cool += .032*moss
    elif tile == FOLIAGE_DAB:
        ink = (.034*cloud + .064*strokes(420, 10, 5.1, -.67, .9, True)
               + .058*strokes(1150, 4.8, 2.3, .48, .68, True) + .015*flecks)
        cool -= .016*cloud
    elif tile == WOVEN_CLOTH:
        u, v = (x+.39*cloud)*math.tau/5.12, (y+.53*wash(6, 6))*math.tau/5.12
        over = sin(u*.5)*sin(v*.5)
        ink = (.02*(cos(u)+cos(v)) + .034*over + .014*wash(73, 8) + .014*wash(7, 81)
               + .022*strokes(250, 8, .86, .04, .09))
    else:
        # Short overlapping undercoat with a few longer, gently combed tips.
        ink = (.012*cloud + .032*strokes(4000, 5.7, 1.23, 1.54, .16)
               + .036*strokes(3900, 3.3, .81, 1.56, .21) + .011*wash(88, 21))
    ink += paper
    # UNORM cannot store >1. Keep light bristles at paper white and reserve
    # headroom for deep dry-brush cuts instead of clipping the whole wash.
    gain = 1.34 if tile in (WOOD_GRAIN, BARK_MOSS, FOLIAGE_DAB) else 1.1
    if tile == SOFT_FUR:
        # Match the original tile's 0.03068 RMS contrast at 68% after
        # quantization and the two soft clipping shoulders.
        gain = .0212/ink.std()
    value = .962 + (ink - ink.mean())*gain
    colors = np.stack((value+.004-cool, value+.001, value-.006+cool), axis=-1)
    if tile == STONE_MORTAR:
        colors += moss[:, :, None]*[-.019, .018, -.027]
    floor = 227/255 if tile == SOFT_FUR else .78
    for _ in range(4):
        colors += .951-np.clip(colors, floor, 1).mean(axis=(0, 1))
    return np.rint(255*np.clip(colors, floor, 1)).astype('uint8')


def generate():
    import numpy as np
    pix = np.empty((1024, 2048, 3), 'uint8')
    for i in range(8):
        y, x = (i//4)*512, (i % 4)*512
        pix[y:y+512, x:x+512] = np.tile(np.roll(study(i), (128, 128), axis=(0, 1)), (2, 2, 1))
    rows = b''.join(b'\0'+row.tobytes() for row in pix)
    TEMP.mkdir(parents=True, exist_ok=True)
    PNG.parent.mkdir(parents=True, exist_ok=True)
    temp = TEMP / ('atlas-%s.png' % os.getpid())
    temp.write_bytes(MAGIC + chunk(b'IHDR', struct.pack('>IIBBBBB', 2048, 1024, 8, 2, 0, 0, 0))
                     + chunk(b'IDAT', zlib.compress(rows, 9)) + chunk(b'IEND', b''))
    check(temp)
    os.replace(temp, PNG)


def check(path):
    raw = path.read_bytes()
    assert raw.startswith(MAGIC)
    pos, data = 8, bytearray()
    while pos < len(raw):
        size, name = struct.unpack_from('>I4s', raw, pos)
        part = raw[pos+8:pos+8+size]
        assert raw[pos:pos+size+12] == chunk(name, part), 'bad PNG CRC'
        if pos == 8:
            assert name == b'IHDR' and struct.unpack('>IIBBBBB', part) == (2048, 1024, 8, 2, 0, 0, 0)
        if name == b'IDAT':
            data.extend(part)
        pos += 12+size
    assert name == b'IEND' and pos == len(raw)
    flat = zlib.decompress(data)
    assert len(flat) == 6145*1024
    assert not any(flat[::6145]), 'expected unfiltered RGB rows'
    means = []
    for i in range(8):
        start = (i//4)*512*6145 + (i % 4)*1536
        lines = [flat[k+1:k+1537] for k in range(start, start+512*6145, 6145)]
        assert lines[:256] == lines[256:] and all(row[:768] == row[768:] for row in lines)
        buf = b''.join(row[:768] for row in lines[:256])
        rgb = [sum(buf[c::3])/(65536*255) for c in range(3)]
        assert all(.94 <= m <= .98 for m in rgb) and min(buf) >= 199 and max(buf)-min(buf) > 24
        if i == SOFT_FUR:
            assert min(buf) >= 227, 'fur multiplier below 0.89'
            rms = math.sqrt(sum((v/255-rgb[1])**2 for v in buf[1::3])/65536)
            assert .020 < rms < .022, 'unexpected fur contrast'
            print('SOFT_FUR range: %.3f .. %.3f, RMS %.5f' % (min(buf)/255, max(buf)/255, rms))
        means.append(round(sum(rgb)/3, 4))
    print('gouache_atlas.png: 2048 x 1024, 8 periodic studies, means', means)


if __name__ == '__main__':
    if '--check' in sys.argv:
        check(PNG)
    else:
        generate()


def classify(kit, obj, centers, pigment):
    """Choose once per polygon, before splitting corners, in the original palette."""
    import numpy as np
    name = obj.name.split('_')[0]
    tile = np.full(len(centers), WOOD_GRAIN, np.int32)
    tag = obj.data.attributes.get('Study')
    if tag:
        tag.data.foreach_get('value', tile)
        # The light paper wash also used for raked sand keeps the petal
        # normals soft. Strong leaf veins read as grey pits on pale blossom.
        if kit == 'flora' and name == 'WeepingSakura':
            tile[tile == FOLIAGE_DAB] = PLASTER_WALL
        return tile
    h = centers[:, 2]
    rgb = np.rint(255*np.where(pigment <= .0031308, 12.92*pigment,
                              1.055*np.maximum(pigment, 0)**(1/2.4)-.055)).astype(int)
    r, g, b = rgb.T
    code = r*65536+g*256+b

    def swatches(names):
        return np.isin(code, [int(hexcode, 16) for hexcode in names.split()])

    if kit == 'hefeng':
        tile[:] = {'Hat': 6, 'LetterBag': 6, 'Flute': 0}.get(name, SOFT_FUR)
    elif kit == 'neighbors' or (kit == 'expansion' and name.endswith(('Head', 'Body', 'ArmL', 'ArmR'))):
        tile[:] = WOVEN_CLOTH
        if name.endswith('Head'):
            tile[:] = SOFT_FUR
            tile[(b > r*1.18) | (g > r*1.17) | ((r > 150) & (g < 94))] = WOVEN_CLOTH
            if name == 'NamiHead':
                tile[h > 1.61] = WOVEN_CLOTH
        else:
            tile[(h < .27) | ((r > g*1.15) & (g > b*1.18) & (h < .68))] = SOFT_FUR
            if name.startswith('Liyin'):
                tile[h > 1.27] = SOFT_FUR
            if name.startswith('Nami'):
                tile[(h > .48) & (h < 1.19)] = WOVEN_CLOTH
            if name == 'AcheBody':
                tile[swatches('e6ac63 b37640 634237 cf8d4e')] = WOOD_GRAIN
            if name == 'MomoArmR':
                tile[swatches('844127')] = WOOD_GRAIN
    elif kit == 'architecture':
        if '_Stone' in obj.name or name == 'SeaArch':
            tile[:] = STONE_MORTAR
            if name == 'SeaArch':
                tile[(g > r*1.06) & (g > b*1.24)] = FOLIAGE_DAB
        elif name == 'NodateParasol':
            tile[h > 1.8] = WOVEN_CLOTH
        elif name == 'Lighthouse':
            tile[(r > 180) | (g > 170)] = PLASTER_WALL
            tile[(h < 1.0) & (abs(r-g) < 35)] = STONE_MORTAR
        else:
            tile[swatches('8d9990 566771 bdc6af')] = STONE_MORTAR
            tile[swatches('fff9e8 f3bf85 e9c18a c98845 fff1c9 ffe1ad')] = PLASTER_WALL
            tile[swatches('e64124 224379 318475 ac3856 328f9a') & (h < 3.4)] = WOVEN_CLOTH
            tile[(h > 3) & (swatches('306675 4e8993 314e6a 497589 267b7c 469797 3c6063 628278 745348 936e58 24606a 43868c 644843 926551')
                           | ((b > r) & (g > r) & (b < 172)))] = ROOF_TILE
            if name.startswith('ShishiOdoshi'):
                tile[(g > b*1.3) & (g > r*.85)] = BARK_MOSS
    elif kit == 'landmarks':
        if name in ('StoneLantern', 'CaveArch', 'Jizo'):
            tile[:] = STONE_MORTAR
            tile[(g > r*1.12) & (g > b*1.18)] = FOLIAGE_DAB
            if name == 'Jizo':
                tile[r > g*1.6] = WOVEN_CLOTH
        elif name == 'KaresansuiGarden':
            tile[:] = STONE_MORTAR
            tile[(r > 193) & (g > 181)] = PLASTER_WALL
            tile[(g > r*1.11) & (g > b*1.24)] = FOLIAGE_DAB
            tile[(r > g*1.3) & (r < 180)] = WOOD_GRAIN
        elif name == 'CliffLookout':
            tile[swatches('566561 98a38e 545653')] = STONE_MORTAR
        elif name == 'Belfry':
            tile[(h > 4.4) & (g > r)] = ROOF_TILE
            tile[h < .41] = STONE_MORTAR
        elif name == 'Tanzaku':
            tile[:] = WOVEN_CLOTH
        elif name != 'Cypress':
            tile[(h < .6) & (abs(r-g) < 29)] = STONE_MORTAR
    elif kit == 'wildlife' and name not in ('FishingSkiff', 'HarborDryRack'):
        tile[:] = SOFT_FUR
    elif name in ('SailCloth', 'MapleFuroshiki', 'PinwheelPetal', 'StarChimeCharm', 'Shuttlecock'):
        tile[:] = WOVEN_CLOTH
    elif name in ('PuffFruit', 'ButterflyWingL', 'ButterflyWingR', 'CloudButterfly'):
        tile[:] = FOLIAGE_DAB
    elif name in ('SeaGlass', 'DriftBottle', 'HermitCrab'):
        tile[:] = STONE_MORTAR
    elif name in ('AmberPinecone', 'SilverPlume'):
        tile[:] = BARK_MOSS
    return tile


def array(items, prop, columns=1, integer=False):
    import numpy as np
    v = np.empty(len(items)*columns, np.int32 if integer else np.float32)
    items.foreach_get(prop, v)
    return v if columns == 1 else v.reshape(-1, columns)


def project(mesh, vertices, normals, indices, starts, faces, tile, soft=False, outcrop=False):
    """Project in rest-world metres, translating whole polygons by integer periods."""
    import numpy as np
    axis = np.abs(normals).argmax(axis=1)
    x, y, z = vertices[indices].T
    # Blender axes X, Y, Z = game east, north, height. V increases down the image.
    u = np.where(axis[faces] == 0, -y, x)
    v = np.where(axis[faces] == 2, -y, -z)
    # Grain follows the long edge of posts, never the long edge of a triangle.
    coords = np.column_stack((u, v))
    if outcrop:
        # Use a larger, sloping wash across the exposed rock. Leave moss,
        # raked sand, edging and other studies in their own coordinates.
        stone = tile[faces] == STONE_MORTAR
        coords[stone] = coords[stone] @ np.array([[.59, -.17], [.23, .78]])
    extent = np.maximum.reduceat(coords, starts)-np.minimum.reduceat(coords, starts)
    upright = (tile == WOOD_GRAIN) & (axis != 2) & (extent[:, 1] > 2.2*extent[:, 0])
    coords[upright[faces]] = coords[upright[faces], ::-1]
    if soft:
        # The courier has hundreds of tiny closed tufts. Blend the incident
        # box planes only at shared corners of each smooth chart. Use a local
        # origin per shell so a change of axis cannot drag the texture by the
        # distance to the rig origin. No skin weights or normals are repacked.
        links = array(mesh.edges, 'vertices', 2, True)
        labels = np.arange(len(vertices))
        while True:
            old = labels.copy()
            np.minimum.at(labels, links[:, 0], old[links[:, 1]])
            np.minimum.at(labels, links[:, 1], old[links[:, 0]])
            labels = labels[labels]
            if np.array_equal(old, labels):
                break
        center = np.zeros_like(vertices)
        np.add.at(center, labels, vertices)
        center = center[labels]/np.bincount(labels)[labels, None]
        cx, cy, cz = center[indices].T
        coords -= np.column_stack((np.where(axis[faces] == 0, -cy, cx),
                                   np.where(axis[faces] == 2, -cy, -cz)))
        weight = np.max(abs(normals), axis=1)[faces]**4
        total = np.zeros((len(vertices), 2))
        np.add.at(total, indices, coords*weight[:, None])
        coords = total[indices]/np.maximum(1e-10, np.bincount(indices, weight)[indices, None])
        coords += .5/np.asarray(SCALE)[tile[faces], None]
    scale = np.minimum(np.asarray(SCALE)[tile], 23.999/np.maximum(.01, extent.max(axis=1)))
    coords *= scale[faces, None]
    coords -= (np.floor(np.minimum.reduceat(coords, starts))-2)[faces]
    coords[:, 0] += tile[faces]*32
    coords[:, 1] = 1-coords[:, 1]
    uv = mesh.uv_layers.active or mesh.uv_layers.new(name='Gouache', do_init=False)
    uv.data.foreach_set('uv', np.ascontiguousarray(coords, dtype=np.float32).ravel())


def creases(mesh, centers, normals, faces):
    """Signed fold angle on each shared edge. The second face is above the
    first face's supporting plane at a valley, below it at a convex ridge."""
    import numpy as np
    ids = array(mesh.loops, 'edge_index', integer=True)
    order = np.argsort(ids)
    same = np.flatnonzero(np.diff(ids[order]) == 0)
    lo, hi = faces[order[same]], faces[order[same+1]]
    dot = lambda a, b: np.einsum('ij,ij->i', a, b)
    angle = np.arccos(np.clip(dot(normals[lo], normals[hi]), -1, 1))
    fold = np.clip((angle-.045)/1.52, 0, 1)
    fold *= np.sign(dot(normals[lo]-normals[hi], centers[hi]-centers[lo]))
    ends = array(mesh.edges, 'vertices', 2, True)[ids[order[same]]].ravel()
    positive = np.zeros(len(mesh.vertices))
    negative = np.zeros_like(positive)
    np.maximum.at(positive, ends, fold.repeat(2))
    np.maximum.at(negative, ends, -fold.repeat(2))
    return positive, negative


def occlusion(tree, points, normals, reach):
    import numpy as np
    from mathutils import Vector
    field = np.zeros(len(points))
    # Deterministic, cosine-weighted hemisphere in a tangent frame. Short
    # falloff keeps the underside of a roof readable even in a deep porch.
    samples = []
    for k in range(9):
        r = math.sqrt((k+.5)/9)
        samples.append((r*math.cos(2.399963*k), r*math.sin(2.399963*k), math.sqrt(1-r*r)))
    for i, (p, normal) in enumerate(zip(points.tolist(), normals.tolist())):
        n = Vector(normal).normalized()
        if n.length_squared < .5:
            continue
        t = n.orthogonal().normalized()
        b = n.cross(t)
        start = Vector(p)+n*(reach*.003)
        hits = 0.
        for x, y, z in samples:
            dist = tree.ray_cast(start, t*x+b*y+n*z, reach)[3]
            if dist is not None:
                hits += (1-dist/reach)**1.45
        field[i] = hits/len(samples)
    return field


def bake_scene(kit):
    """One BVH per independent asset, including neighbouring articulated parts."""
    import bpy
    import numpy as np
    from collections import defaultdict
    from mathutils.bvhtree import BVHTree
    bpy.context.view_layer.update()
    assets = defaultdict(list)
    for obj in bpy.context.scene.objects:
        if obj.type != 'MESH':
            continue
        root = obj
        while root.parent:
            root = root.parent
        assets[root.name].append(obj)
    for root, group in assets.items():
        points, polys, parts = [], [], []
        for obj in group:
            mesh = obj.data
            world = np.array(obj.matrix_world)
            vertices = array(mesh.vertices, 'co', 3) @ world[:3, :3].T + world[:3, 3]
            parts.append((obj, vertices, np.linalg.inv(world[:3, :3])))
            if not obj.name.endswith('_Glass'):
                offset = len(points)
                points.extend(vertices.tolist())
                polys.extend((array(mesh.loop_triangles, 'vertices', 3, True)+offset).tolist())
        tree = BVHTree.FromPolygons(points, polys, all_triangles=True)
        static = kit in ('architecture', 'landmarks', 'flora') and root not in ('EdoChime', 'Waterwheel', 'MeadowGrass')
        reach = min(.85, max(.055, np.ptp(points, axis=0).max()*(.12 if static else .073)))
        for obj, verts, normal_matrix in parts:
            mesh = obj.data
            attr = mesh.color_attributes.active_color
            color = array(attr.data, 'color', 4)
            idx = array(mesh.loops, 'vertex_index', integer=True)
            starts = array(mesh.polygons, 'loop_start', integer=True)
            counts = np.diff(np.append(starts, len(idx)))
            faces = np.repeat(np.arange(len(starts)), counts)
            centers = np.add.reduceat(verts[idx], starts)/counts[:, None]
            corner = attr.domain == 'CORNER'
            cols = color if corner else color[idx]
            pigment = np.add.reduceat(cols[:, :3], starts)/counts[:, None]
            normals = array(mesh.polygons, 'normal', 3) @ normal_matrix
            normals /= np.maximum(1.e-10, np.linalg.norm(normals, axis=1, keepdims=True))
            tiles = classify(kit, obj, centers, pigment)
            rock = root in ('CaveArch', 'KaresansuiGarden', 'SeaArch', 'LayeredCliffRock', 'MossRock')
            project(mesh, verts, normals, idx, starts, faces, tiles, kit == 'hefeng', rock)
            if obj.name.endswith(('_Glass', '_PigmentGlow')):
                continue
            cavity, rim = creases(mesh, centers, normals, faces)
            ao = occlusion(tree, verts, array(mesh.vertices, 'normal', 3) @ normal_matrix, reach)
            ground = np.clip(1-verts[:, 2]/.86, 0, 1) if static else np.zeros(len(verts))
            if kit == 'flora' and root not in ('MossRock', 'LayeredCliffRock'):
                ground *= .3
            strength = .64 if kit == 'hefeng' else 1.
            shade = strength*(ao*.31 + cavity*.14 + .13*ground**2*(3-2*ground))
            dry = rim*.054*(1-ao)*strength
            factor = 1 - shade[:, None]*[1.1, .94, .74] + dry[:, None]*[1.13, 1., .77]
            tint = factor[idx] if corner else factor
            if kit == 'flora':
                # Read the original linear pigment, before cool AO. Include
                # near-white sakura tips by their face study, excluding bark.
                r, g, b = color[:, :3].T
                petals = (r > .48) & (r > 1.08*g) & (b > .9*g)
                if root == 'WeepingSakura':
                    bloom = tiles[faces] == PLASTER_WALL
                    petals[idx[bloom] if not corner else bloom] = True
                if petals.any():
                    ids = idx[petals] if corner else petals
                    tint[petals] = (1 - shade[ids, None]*[0., .76, .44]
                                    + dry[ids, None]*[1.05, .83, .9])
            # Preserve the postage stamp and the simulation's water mask exactly.
            if obj.name in ('SailCloth', 'MillAqueduct_Pigment'):
                exempt = ('fff6de',) if obj.name == 'SailCloth' else (
                    '338f92', '369c9d', '56c3be', 'c3f4ed', 'cef8e8', '94dcd5')
                for code in exempt:
                    rgb = np.array(list(bytes.fromhex(code)))/255
                    tint[np.max(abs(color[:, :3]-((rgb+.055)/1.055)**2.4), axis=1) < .0001] = 1
            color[:, :3] = np.clip(color[:, :3]*tint, 0, 1)
            mesh.color_attributes.active_color.data.foreach_set('color', color.ravel())
            mesh.update()
    print('Baked', kit, len(assets), 'independent occlusion volumes', flush=True)

