"""Summer visitors, festival accessories and coastal discoveries.

Blender 4.5.9, factory startup. Set TEMP, TMP and BLENDER_USER_CONFIG to
<project>/.blender-tmp/expansion before launching. All modelling coordinates
are local game metres (+Y up, +Z forward). No external assets are needed.
"""
from collections import defaultdict
from contextlib import contextmanager
from functools import lru_cache
from math import cos, sin, tau, pi, sqrt, copysign
from pathlib import Path
import os

import bpy
import bmesh
from mathutils import Vector as V, Euler, Matrix

ROOT = Path(__file__).resolve().parents[1]
TARGET = ROOT / 'public' / 'models' / 'expansion.glb'
TEMP_DIR = ROOT / '.blender-tmp' / 'expansion'
O = (0, 0, 0)
SIDES = (-1, 1)
WHITE, CREAM, INK, COCOA, TEAK = 'fffdf1', 'fff1cc', '352334', '633329', '91452b'
HONEY, STRAW, GOLD, LEMON, BRASS = 'de8b40', 'ffcf79', 'ffbe48', 'fff197', 'bc6326'
RED, VERMILION, PINK, CORAL = 'b52629', 'ed422b', 'ffac99', 'fd8060'
JADE, GREEN, LIME, PINE = '208979', '6ab448', 'c9e868', '164f48'
NAVY, BLUE, SEA, SKY, ICE = '214159', '25627a', '32bebb', '8bdfe8', 'dcfffb'
SILVER, STEEL = 'c4e1e7', '577a91'
GLOW, GLASS = 'PigmentGlow', 'Glass'

# Control cages are batched by modifier, then combined by joint and material.
cages = defaultdict(lambda: ([], [], []))
origin, basis = V(O), Matrix.Identity(3)


@contextmanager
def frame(p=O, rot=O, scale=1):
    global origin, basis
    old = origin, basis
    origin = origin + basis @ V(p)
    basis = (basis @ Euler(rot).to_matrix()) * scale
    try:
        yield
    finally:
        origin, basis = old


@lru_cache(None)
def linear(c):
    def channel(u):
        return u/12.92 if u < .04045 else ((u+.055)/1.055)**2.4
    return tuple(channel(int(c[i:i+2], 16)/255) for i in (0, 2, 4)) + (1.,)


def xyz(p):
    return p[0], -p[2], p[1]


def joint(name, parent=None, pivot=O):
    obj = bpy.data.objects.new(name, None)
    bpy.context.scene.collection.objects.link(obj)
    obj.parent = parent
    obj.location = xyz(pivot)
    return obj


@lru_cache(None)
def angles(n):
    return tuple(tau*i/n for i in range(n))


def cage(q, c, verts, faces, style=None, mat='Pigment'):
    pts, polys, colors = cages[q, mat, style]
    k = len(pts)
    pts.extend(xyz(origin + basis @ V(p)) for p in verts)
    polys.extend(tuple(i+k for i in f) for f in faces)
    colors.extend([linear(c)]*len(verts) if isinstance(c, str) else map(linear, c))
    assert len(pts) == len(colors), q.name


def loft(q, c, rings, style=None, loop=False, mat='Pigment'):
    n, m = len(rings[0]), len(rings)
    assert all(len(r) == n for r in rings)
    faces = []
    for k in range(m if loop else m-1):
        a, b = k*n, ((k+1) % m)*n
        for i in range(n):
            j = (i+1) % n
            faces.append((a+i, a+j, b+j, b+i))
    if not loop:
        faces += [tuple(reversed(range(n))), tuple(range((m-1)*n, m*n))]
    if not isinstance(c, str) and len(c) == m:
        c = [col for col in c for _ in range(n)]
    cage(q, c, [p for r in rings for p in r], faces, style, mat)


def turn(q, c, p, profile, n=16, soft=False, mat='Pigment'):
    x, y, z = p
    loft(q, c, [[(x+r*cos(a), y+h, z+r*sin(a)) for a in angles(n)]
                for h, r in profile], 'soft' if soft else None, mat=mat)


def oval(q, c, p, size, roll=0, tilt=0, yaw=0, n=10, m=6, power=1, mat='Pigment'):
    # Superellipsoids with explicit poles, including for tiny glints and stitches.
    def f(t):
        return copysign(abs(t)**power, t)
    x, y, z = size
    with frame(p, (tilt, yaw, roll)):
        pts, faces = [(0, -y, 0)], []
        for k in range(1, m):
            t = pi*(k/m-.5)
            pts += [(x*f(cos(t))*f(cos(a)), y*f(sin(t)), z*f(cos(t))*f(sin(a)))
                    for a in angles(n)]
        pts.append((0, y, 0))
        for i in range(n):
            j = (i+1) % n
            faces.append((0, i+1, j+1))
            for k in range(m-2):
                a, b = 1+k*n+i, 1+k*n+j
                faces.append((a, a+n, b+n, b))
            faces.append((len(pts)-1, 1+(m-2)*n+j, 1+(m-2)*n+i))
        if not isinstance(c, str):
            c = [c[0]] + [c[round(k*(len(c)-1)/m)] for k in range(1, m)
                          for _ in range(n)] + [c[-1]]
        cage(q, c, pts, faces, mat=mat)


def bead(q, c, p, r, mat='Pigment'):
    oval(q, c, p, (r,)*3, n=8, m=4, mat=mat)


def tube(q, c, path, r, n=6, soft=False, loop=False, mat='Pigment'):
    path = list(map(V, path))
    rings, axis = [], V((0, 0, 1))
    for i, p in enumerate(path):
        before = path[i-1] if loop or i else p
        after = path[(i+1) % len(path)] if loop or i+1 < len(path) else p
        tangent = (after-before).normalized()
        if abs(axis.dot(tangent)) > .985:
            axis = tangent.orthogonal().normalized()
        u = tangent.cross(axis).normalized()
        axis = u.cross(tangent).normalized()
        w = r if isinstance(r, (float, int)) else r[i]
        rings.append([p+w*(u*cos(a)+axis*sin(a)) for a in angles(n)])
    loft(q, c, rings, 'soft' if soft else None, loop, mat)


def hoop(q, c, p, r, w, steps=16, horizontal=False, mat='Pigment'):
    x, y, z = p
    tube(q, c, [(x+r*cos(a), y, z+r*sin(a)) if horizontal
                else (x+r*cos(a), y+r*sin(a), z) for a in angles(steps)],
         w, 5, loop=True, mat=mat)


def panel(q, c, outline, z, depth, bevel=0, mat='Pigment'):
    loft(q, c, [[(x, y, z+s*depth/2) for x, y in outline] for s in SIDES],
         bevel or None, mat=mat)


def box(q, c, p, size, bevel=.018, roll=0, tilt=0, yaw=0):
    x, y, z = (a/2 for a in size)
    with frame(p, (tilt, yaw, roll)):
        panel(q, c, [(-x,-y), (x,-y), (x,y), (-x,y)], 0, z*2, min(bevel, min(size)*.32))


def star(q, c, p, r, count=5, ratio=.48, mat='Pigment'):
    outline = [(sin(a)*r*w, cos(a)*r*w) for i, a in enumerate(angles(2*count))
               for w in [ratio if i%2 else 1]]
    with frame(p):
        panel(q, c, outline, 0, .26*r, mat=mat)


def leaf(q, p, rot, length, width, curl, shades=(PINE,GREEN,LIME), vein=True):
    with frame(p, rot):
        rings, line = [], []
        for t, w in ((0,.09),(.26,.85),(.48,1),(.76,.62),(1,.025)):
            y, z, h = t*length, curl*t*t, width*(.24*w+.055)
            rings.append([(width*w*cos(a), y, z+h*(sin(a)+.6*abs(cos(a))))
                          for a in angles(6)])
            line.append((0,y,z+h))
        loft(q, [shades[0],shades[1],shades[1],shades[2],shades[2]], rings, 'soft')
        if vein:
            tube(q, shades[-1], line, [width*k for k in (.065,.075,.052,.04,.01)], 5)


def enamel():
    for name in ('Pigment', GLASS, GLOW):
        mat = bpy.data.materials.new(name)
        mat.diffuse_color = (1,1,1,1)
        mat.use_backface_culling = False
        mat.use_nodes = True
        bsdf = mat.node_tree.nodes.get('Principled BSDF')
        bsdf.inputs['Base Color'].default_value = (1,1,1,1)
        bsdf.inputs['Roughness'].default_value = .72
        if name == GLASS:
            bsdf.inputs['Alpha'].default_value = .38
            bsdf.inputs['Roughness'].default_value = .14
            mat.surface_render_method = 'BLENDED'
        if name == GLOW:
            bsdf.inputs['Emission Color'].default_value = (.21,.84,1,1)
            bsdf.inputs['Emission Strength'].default_value = .47


def mesh_data(label, pts, faces, cols):
    mesh = bpy.data.meshes.new(label)
    mesh.from_pydata(pts, [], faces)
    assert not mesh.validate(), label
    layer = mesh.color_attributes.new(name='Color', type='FLOAT_COLOR', domain='POINT')
    for v, c in zip(layer.data, cols):
        v.color = c
    mesh.color_attributes.active_color_index = 0
    return mesh


def bake():
    enamel()
    scene = bpy.context.scene
    merged = defaultdict(lambda: ([], [], []))
    for (q, mat, style), data in cages.items():
        mesh = mesh_data('Cage', *data)
        bm = bmesh.new()
        bm.from_mesh(mesh)
        bmesh.ops.recalc_face_normals(bm, faces=list(bm.faces))
        assert all(e.is_manifold and e.is_contiguous for e in bm.edges), q.name
        bm.to_mesh(mesh)
        bm.free()
        obj = bpy.data.objects.new('Control', mesh)
        scene.collection.objects.link(obj)
        if style == 'soft':
            sub = obj.modifiers.new('Catmull-Clark', 'SUBSURF')
            sub.subdivision_type = 'CATMULL_CLARK'
            sub.levels = sub.render_levels = 1
        elif isinstance(style, float):
            bev = obj.modifiers.new('Rounded edges', 'BEVEL')
            bev.width = style
            bev.segments = 3
            bev.limit_method = 'ANGLE'
        ev = obj.evaluated_get(bpy.context.evaluated_depsgraph_get())
        result = ev.to_mesh()
        pts, polys, colors = merged[q, mat]
        k = len(pts)
        pts.extend(tuple(v.co) for v in result.vertices)
        polys.extend(tuple(i+k for i in f.vertices) for f in result.polygons)
        colors.extend(tuple(v.color) for v in result.color_attributes['Color'].data)
        ev.to_mesh_clear()
        bpy.data.objects.remove(obj, do_unlink=True)
        bpy.data.meshes.remove(mesh)
    for (q, mat), data in merged.items():
        name = q.name + '_' + mat
        mesh = mesh_data(name, *data)
        mesh.materials.append(bpy.data.materials[mat])
        for f in mesh.polygons:
            f.use_smooth = True
        obj = bpy.data.objects.new(name, mesh)
        scene.collection.objects.link(obj)
        obj.parent = q

# Body and head are siblings, with both shoulder pivots under Body as in neighbors().
def resident(name, fur, clothes, shoe, width=.576, height=1.38, ry=.491, depth=.465,
             body_width=.525, shoulder=1.013, chest=.429, head_colors=None):
    root = joint(name)
    b = joint(name+'Body', root)
    h = joint(name+'Head', root, (0,height,0))
    arms = []
    for s, suffix in ((-1,'L'),(1,'R')):
        arms.append(joint(name+'Arm'+suffix, b, (s*width*.84,shoulder,0)))
        oval(b, shoe, (s*.184,.127,.079), (.157,.127,.219), yaw=s*.1, n=12, power=.87)
    oval(b, clothes, (0,(height-.06)/2,0), (body_width,(height-.30)/2,chest),
         n=20, m=12, power=.85)
    oval(h, head_colors or fur, O, (width,ry,depth), n=24, m=14, power=.9)
    return b, h, list(zip(SIDES, arms))


def sleeve(a, s, coat, paw, hold=False):
    if hold:
        tube(a, coat, [(0,.055,0),(s*.047,-.088,.063),(s*.055,-.245,.175),
                       (-s*.04,-.313,.318),(-s*.155,-.328,.439)],
             [.105,.191,.186,.16,.128], 9, True)
        oval(a, paw, (-s*.188,-.335,.49), (.148,.132,.138), -.24*s)
    else:
        oval(a, coat, (s*.055,-.182,.03), (.169,.307,.195), .245*s, n=12, m=8)
        oval(a, paw, (s*.097,-.412,.094), (.138,.15,.155), .18*s)


def eyes(h, x=.227, y=.025, z=.433, scale=1, color=INK, cheeks=True):
    for s in SIDES:
        with frame((x*s,y,z), (0,.22*s,0), scale):
            oval(h, color, O, (.073,.095,.049), n=12, m=8)
            oval(h, WHITE, (-.018,.037,.043), (.024,.029,.012), n=8, m=4)
            if cheeks:
                oval(h, PINK, (s*.113,-.119,-.04), (.077,.034,.028), yaw=.37*s, n=10,m=4)


def muzzle(h, p, r=1, nose=INK, cheeks=CREAM):
    with frame(p, scale=r):
        for s in SIDES:
            oval(h, cheeks, (s*.08,-.038,0), (.121,.091,.079))
            tube(h, INK, [(0,-.013,.077),(s*.04,-.047,.077),(s*.075,-.051,.08),
                          (s*.105,-.033,.077)], [.011,.011,.01,.004], 5)
        oval(h, nose, (0,.019,.064), (.07,.05,.049))
        oval(h, WHITE, (-.017,.04,.106), (.016,.01,.008), n=6,m=4)


def round_ears(h, fur, inner, x, y, w, size=1):
    for s in SIDES:
        with frame((s*x,y,-.012), (0,.15*s,-.49*s), size):
            oval(h, fur, O, (w,.208,.125), n=12,m=8)
            oval(h, inner, (0,.012,.075), (w*.69,.14,.082))


def point_ears(h, fur, lining):
    for s in SIDES:
        with frame((s*.363,.298,.008), (0,.13*s,-.24*s)):
            for k, (c,y,z) in enumerate(((fur,0,0),(lining,.059,.097))):
                with frame((0,y,z), scale=1 if not k else .62):
                    loft(h, c, [[(w*cos(a),t,zoff+d*sin(a)) for a in angles(9)]
                                for t,w,d,zoff in ((-.093,.21,.147,0),(.053,.23,.161,0),
                                                  (.23,.135,.101,-.012),(.394,.038,.029,-.041),
                                                  (.401,.018,.016,-.044))], 'soft')


def scarf(b, c, stripe, y=1.024):
    oval(b, c, (0,y,0), (.531,.151,.45), n=16,m=8)
    for s in SIDES:
        tube(b, stripe, [(s*.51,y-.018,.1),(s*.419,y-.064,.284),
                         (s*.214,y-.092,.396),(0,y-.097,.429)], .018)


def goro():
    b,h,arms = resident('Goro', WHITE, [NAVY,BLUE,BLUE,WHITE], GOLD, height=1.48,
                        width=.557, head_colors=['d4e4ea',WHITE,WHITE,WHITE])
    for s,a in arms:
        oval(a, WHITE, (s*.052,-.183,.015), (.183,.317,.205), s*.205, n=12,m=8)
        for j in range(3):
            oval(a, [STEEL,'a9c1ce',WHITE,WHITE], (s*(.132-.039*j),-.398+.035*j,.128-.123*j),
                 (.088,.214,.097), s*.15, -.3)
        oval(h, 'dde8ea', (s*.253,.147,.386), (.109,.045,.056), s*-.24)
        for j in range(2):
            oval(h, WHITE, (s*(.462+.014*j),-.158+j*.084,.064),
                 (.158,.078,.14), .31*s)
        oval(b, WHITE, (s*.104,.508,-.459), (.137,.1,.322), tilt=.4, yaw=-s*.23)
    eyes(h,.235,.014,.428,.9)
    for color,y,w in (('ed842b',-.154,.137),(GOLD,-.091,.158)):
        loft(h, color, [[(r*w*cos(a),y+dy+r*.079*sin(a),z) for a in angles(10)]
                        for z,r,dy in ((.391,1,0),(.507,1.18,0),(.687,.72,-.005),
                                       (.736,.46,-.053),(.745,.105,-.107))], 'soft')
    oval(h, VERMILION, (0,-.214,.72), (.043,.029,.032))
    # Lacquered peaked cap, anchor badge, braided cord and brass buttons.
    turn(h, [NAVY,NAVY,'173457',BLUE,NAVY], (0,.335,0),
         [(0,.422),(.116,.483),(.195,.577),(.31,.501),(.336,.27)], 24, True)
    oval(h, '162640', (0,.384,.352), (.459,.051,.296), tilt=-.13, n=18)
    hoop(h, GOLD, (0,.427,0), .47,.016,24,True)
    oval(h, NAVY, (0,.531,.494), (.124,.112,.03))
    hoop(h, GOLD, (0,.577,.531), .027,.01,10)
    tube(h, GOLD, [(0,.565,.53),(0,.464,.53)], .013)
    tube(h, GOLD, [(-.071,.503,.53),(-.052,.476,.53),(0,.461,.53),(.052,.476,.53),
                   (.071,.503,.53)], .012)
    for s in SIDES:
        bead(h, STRAW, (s*.428,.42,.224), .035)
    oval(b, '238cac', (0,1.021,0), (.628,.214,.497), n=20,m=8)
    for s in SIDES:
        tube(b, SKY, [(s*.584,.984,.161),(s*.461,.917,.315),
                      (s*.247,.878,.423),(0,.862,.465)], .022)
        oval(b, '23799d', (s*.082,.778,.446), (.082,.181,.041), .45*s)
        for y in (.41,.586):
            bead(b, GOLD, (s*.16,y,.413 if y>.5 else .373), .033)
    bead(b, GOLD, (0,.879,.475), .071)


def tanuki(small):
    fur, mask = ('b97442','553432') if small else ('995331','482b2a')
    b,h,arms = resident('Mame' if small else 'Kuri', fur,
                        ['e48029','ffb934','ffcd66'] if small else [PINE,JADE,'64b670'],
                        mask, width=.542 if small else .585, height=1.153 if small else 1.391,
                        ry=.457 if small else .491, shoulder=.824 if small else 1.013,
                        body_width=.472 if small else .525, chest=.399 if small else .429,
                        head_colors=[COCOA,fur,fur,'cf8143'])
    round_ears(h, mask, CORAL, .407 if small else .44, .329,.194,.88 if small else 1)
    for s,a in arms:
        sleeve(a,s,fur,mask,small)
        oval(h, CREAM, (s*.218,-.152,.29), (.281,.179,.133), roll=.172*s)
        oval(h, mask, (s*.242,.011,.371), (.238,.174,.118),roll=-.49*s,
             yaw=.25*s,n=14,m=8)
        oval(h, STRAW, (s*.175,.211,.406), (.071,.029,.028), .22*s)
        oval(h, PINK, (s*.345,-.118,.435), (.061,.029,.021), yaw=.28*s,n=8,m=4)
    eyes(h,.21,.014,.483,1.05 if small else .91,'211921',False)
    muzzle(h,(0,-.103,.477),.91 if small else 1)
    # A single swept tail with tightly spaced guard rings defining each stripe.
    side = 1 if small else -1
    tail = [(side*x,y,z) for x,y,z in ((.18,.377,-.19),(.38,.342,-.386),
            (.491,.363,-.462),(.523,.37,-.478),(.642,.42,-.51),(.664,.439,-.519),
            (.762,.556,-.512),(.779,.588,-.505),(.822,.744,-.47),(.819,.81,-.45),(.797,.855,-.426))]
    tube(b, [fur,fur,fur,mask,mask,fur,fur,mask,mask,mask,mask], tail,
         [.095,.152,.19,.197,.221,.227,.223,.219,.155,.08,.023], 12,True)
    if small:
        # Bamboo sprout cradled in the crook of both arms.
        oval(b, CREAM, (0,.458,.308), (.317,.247,.137))
        turn(b, [TEAK,HONEY,STRAW,LEMON,LIME], (0,.244,.466),
             [(0,.103),(.053,.196),(.24,.245),(.42,.126),(.584,.016)], 14,True)
        for j in range(3):
            for s in SIDES:
                oval(b, [TEAK,HONEY,STRAW] if not j else [BRASS,STRAW,LEMON],
                     (s*(.094-.018*j),.392+.122*j,.593-.027*j),
                     (.083-.01*j,.168-.016*j,.059),-.52*s)
        for s in SIDES:
            leaf(b, (0,.712,.461), (.37,0,-.318*s),.192,.065,.017)
        oval(h, fur, (-.041,.439,0), (.069,.109,.065),.64)
        return
    scarf(b, 'f48f3f', LEMON)
    # Broad nodding bamboo leaf, midrib, and a small red-berry hairpin.
    leaf(h, (.362,.427,-.074), (1.32,.15,1.38),.94,.229,.193,
         ('147252','35ae53','a2dd4a'))
    for j in range(2):
        bead(h, (RED,VERMILION)[j], (.317+j*.082,.449-.029*j,.094),.064)
    for s in SIDES:
        tube(b, STRAW, [(s*.274,.405,-.461),(s*.423,.737,-.238),
                         (s*.372,1.088,.039),(s*.349,.867,.331),(s*.323,.549,.35)],.032)
    with frame((0,.311,-.535)):
        turn(b, [TEAK,HONEY,'db8536',STRAW,HONEY,COCOA,TEAK], O,
             [(0,.227),(.12,.299),(.43,.338),(.681,.323),(.682,.281),(.55,.282),(.091,.21)])
        for a in angles(12):
            tube(b, STRAW, [(r*cos(a),y,r*sin(a)) for r,y in
                            ((.24,.012),(.304,.122),(.342,.44),(.321,.679))],.012,4)
        for y,r in ((.067,.27),(.213,.318),(.354,.337),(.498,.338),(.676,.312)):
            hoop(b, TEAK if y<.6 else STRAW,(0,y,0),r,.014 if y<.6 else .034,16,True)
        for j in range(3):
            leaf(b, (0,.537,-.08),(-.59,.21,(j-1)*.61),.504,.117,-.082,vein=False)


def gen():
    fur = 'cf642e'
    b,h,arms = resident('Gen',fur,[PINE,'245548','406654'],CREAM, height=1.402)
    point_ears(h,fur,'ffb18e')
    for s,a in arms:
        sleeve(a,s,PINE,CREAM)
        oval(h, CREAM, (s*.249,-.161,.26), (.281,.178,.165),roll=.314*s)
        oval(h, WHITE, (s*.223,.159,.425), (.131,.058,.048),roll=-.23*s)
        tube(h, INK, [(s*.139,.004,.46),(s*.18,.038,.452),(s*.235,.045,.443),
                      (s*.285,.034,.414),(s*.319,.009,.389)],[.009,.02,.024,.018,.007])
        oval(h, CORAL, (s*.343,-.079,.417), (.073,.03,.021),yaw=.39*s)
    muzzle(h,(0,-.098,.467),1.23)
    oval(h, WHITE, (0,-.244,.386), (.142,.14,.094))
    # Crossed robe, checked kesa and a loop of sandalwood beads.
    oval(b, '163f38', (0,.468,0), (.537,.101,.439),n=16)
    for s in SIDES:
        tube(b, CREAM, [(s*.308,1.125,.138),(s*.219,.928,.349),
                        (-s*.032,.742,.424),(-s*.268,.55,.36)],.041,8)
    tube(b, ['bd6024',GOLD,GOLD,'d49527',GOLD,GOLD],
         [(-.45,1.087,.077),(-.354,.96,.291),(-.189,.758,.409),(.066,.59,.422),
          (.309,.479,.325),(.469,.433,.161)], [.101,.133,.133,.127,.119,.094],10)
    for i in range(11):
        t = (i-5)/5
        bead(b, COCOA if i!=5 else VERMILION, (.335*t,.735+.266*t*t,.547-.206*t*t),.041)
    oval(b, fur, (-.237,.589,-.452), (.281,.279,.21))
    oval(b, CREAM, (-.39,.628,-.531), (.157,.175,.158))
    # Broom follows the right wrist, including its bound, splayed straw.
    with frame((.158,-.371,.188),(0,0,-.129)):
        a = arms[1][1]
        tube(a, HONEY, [(0,-.32,0),(0,.695,0)],.037,9)
        for y in (-.23,.207,.513,.681):
            hoop(a, STRAW,(0,y,0),.037,.009,10,True)
        turn(a, [BRASS,STRAW,HONEY,STRAW], O,
             [(-.574,.18),(-.518,.167),(-.317,.078),(-.243,.049)],12)
        for t in angles(10):
            tube(a, LEMON, [(.067*cos(t),-.292,.067*sin(t)),
                           (.184*cos(t),-.577,.184*sin(t))],.008,4)
        for y,r in ((-.302,.077),(-.352,.097)):
            hoop(a, RED,(0,y,0),r,.019,12,True)
