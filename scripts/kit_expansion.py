"""Blender 4.5.9 | summer islanders, festival wear and field specimens.

Game metres (+Y up, +Z front). Set BLENDER_USER_CONFIG, TEMP and TMP to
.blender-tmp/v21_assets/expansion before running blender --background --factory-startup
--python scripts/kit_expansion.py. The only asset written is expansion.glb.
"""
import math
import os
from collections import defaultdict
from contextlib import contextmanager
from functools import lru_cache
from math import cos, sin, pi, tau, sqrt
from pathlib import Path

import runpy
import bpy
import bmesh
from mathutils import Vector as V, Euler, Matrix

ROOT = Path(__file__).resolve().parents[1]
TARGET = ROOT / 'public' / 'models' / 'expansion.glb'
TEMP_DIR = ROOT / '.blender-tmp' / 'v21_assets' / 'expansion'
ZERO = (0, 0, 0)
SIDES = (-1, 1)
INK, INDIGO, BLUE, JADE = '392533', '193e53', '216979', '228676'
DARK, TEAK, HONEY, MAPLE = '603127', '914524', 'ee9b46', 'ffca76'
PEARL, CREAM, GOLD, BRASS = 'fffef2', 'ffedbf', 'ffbe3b', 'c47524'
RED, SCARLET, SEA = 'c32924', 'f24429', '35beb6'
LEAF, LIME = '70b54a', 'c6ea65'

# Batch control cages by modifier, then bake all detail into one mesh per part.
cages = defaultdict(lambda: ([], [], []))
parts = {}
origin, basis = V(ZERO), Matrix.Identity(3)


@contextmanager
def frame(p=ZERO, rot=ZERO, scale=1):
    global origin, basis
    old = origin, basis
    origin = origin + basis @ V(p)
    basis = basis @ Euler(rot).to_matrix() * scale
    try:
        yield
    finally:
        origin, basis = old


@lru_cache(None)
def rgb(hexcode):
    def channel(v):
        return v / 12.92 if v < .04045 else ((v + .055) / 1.055)**2.4
    return tuple(channel(int(hexcode[k:k+2], 16) / 255) for k in (0, 2, 4)) + (1.,)


def game(p):
    return p[0], -p[2], p[1]


def joint(name, parent=None, pivot=ZERO):
    obj = bpy.data.objects.new(name, None)
    bpy.context.scene.collection.objects.link(obj)
    obj.parent = parts[parent] if parent else None
    obj.location = game(pivot)
    parts[name] = obj
    return name


def cage(part, color, verts, faces, style=None, mat='Pigment'):
    pts, polys, cols = cages[part, mat, style]
    start = len(pts)
    pts.extend(game(origin + basis @ V(v)) for v in verts)
    polys.extend(tuple(start + i for i in f) for f in faces)
    if isinstance(color, str):
        cols.extend([rgb(color)] * len(verts))
    else:
        assert len(color) == len(verts)
        cols.extend(map(rgb, color))


def loft(part, color, rings, style=None, closed=False, mat='Pigment'):
    n, m = len(rings[0]), len(rings)
    assert all(len(r) == n for r in rings)
    faces = []
    for k in range(m if closed else m-1):
        a, b = k*n, ((k+1) % m)*n
        for i in range(n):
            j = (i + 1) % n
            faces.append((a+i, a+j, b+j, b+i))
    if not closed:
        faces += [tuple(reversed(range(n))), tuple(range(n*(m-1), n*m))]
    if not isinstance(color, str) and len(color) == m:
        color = [c for c in color for _ in range(n)]
    cage(part, color, [p for ring in rings for p in ring], faces, style, mat)


def angles(n):
    return [i*tau/n for i in range(n)]


def lathe(part, c, p, profile, n=16, style=None, closed=False, mat='Pigment'):
    x, y, z = p
    loft(part, c, [[(x+r*sin(a), y+h, z+r*cos(a)) for a in angles(n)]
                   for h, r in profile], style, closed, mat)


def panel(part, c, outline, z, depth, bevel=0, mat='Pigment'):
    loft(part, c, [[(x, y, z+s*depth*.5) for x, y in outline] for s in SIDES],
         bevel or None, mat=mat)


def block(part, c, p, size, bevel=.018, rot=ZERO):
    x, y, z = (s*.5 for s in size)
    with frame(p, rot):
        panel(part, c, [(-x,-y), (x,-y), (x,y), (-x,y)], 0, z*2, min(bevel, min(size)*.28))


def oval(part, c, p, radii, rot=ZERO, n=12, m=8, mat='Pigment'):
    # Explicit poles avoid slivers and overlapping end caps on very small beads.
    x, y, z = radii
    with frame(p, rot):
        pts, faces = [(0,-y,0)], []
        for k in range(1,m):
            b = (k/m-.5)*pi
            pts.extend((x*sin(a)*cos(b), y*sin(b), z*cos(a)*cos(b)) for a in angles(n))
        pts.append((0,y,0))
        for i in range(n):
            j = (i+1) % n
            faces.append((0,1+j,1+i))
            for k in range(m-2):
                a, b = 1+k*n+i, 1+k*n+j
                faces.append((a,b,b+n,a+n))
            faces.append((1+(m-2)*n+i,1+(m-2)*n+j,len(pts)-1))
        if not isinstance(c,str):
            c = [c[0]] + [c[round(k*(len(c)-1)/m)] for k in range(1,m) for _ in range(n)] + [c[-1]]
        cage(part, c, pts, faces, mat=mat)


def bead(part, c, p, r, n=8):
    oval(part, c, p, (r,)*3, n=n, m=4 if n == 8 else 6)


def tube(part, c, path, r, n=7, soft=False, closed=False, mat='Pigment'):
    path = list(map(V, path))
    rings, axis = [], V((0,0,1))
    for i, p in enumerate(path):
        a = path[i-1] if i or closed else p
        b = path[(i+1) % len(path)] if closed or i+1 < len(path) else p
        tangent = (b-a).normalized()
        if abs(axis.dot(tangent)) > .98:
            axis = tangent.orthogonal().normalized()
        side = tangent.cross(axis).normalized()
        axis = side.cross(tangent).normalized()
        w = r[i] if isinstance(r, (list,tuple)) else r
        rings.append([p + w*(side*cos(t)+axis*sin(t)) for t in angles(n)])
    loft(part, c, rings, 'soft' if soft else None, closed, mat)


def loop(part, c, p, rx, ry, wire, steps=20, n=6):
    with frame(p):
        tube(part, c, [(rx*cos(a),ry*sin(a),0) for a in angles(steps)], wire, n, closed=True)


def collar(part, c, p, r, w, n=16):
    lathe(part, c, p, [(w*sin(a), r+w*cos(a)) for a in angles(6)], n, closed=True)


# Rounded, gently squared forms keep a broad face for the painted details.
def plush(q, c, p, size, roll=0, power=.86, n=12):
    def sp(x):
        return (-1 if x < 0 else 1)*abs(x)**power
    w,h,d = size
    if not isinstance(c,str):
        c = [c[round(i*(len(c)-1)/6)] for i in range(7)]
    with frame(p,(0,0,roll)):
        loft(q,c,[[(1.065*w*sp(cos(t)*sin(a)), 1.043*h*sp(sin(t)),
                    1.065*d*sp(cos(t)*cos(a))) for a in angles(n)]
                  for t in (-1.44,-1.04,-.54,0,.54,1.04,1.44)],'soft')


def fleck(q,c,p,size,roll=0,tilt=0,yaw=0):
    oval(q,c,p,size,(tilt,yaw,roll),10,6)


def ring(q,c,p,w,d,r,steps=18):
    x,y,z = p
    tube(q,c,[(x+w*sin(t),y,z+d*cos(t)) for t in angles(steps)],r,5,closed=True)


def spike(q,c,p,stations,rot=ZERO,n=8,soft=True):
    # Each station carries its centre and two independent cross-section radii.
    with frame(p,rot):
        loft(q,c,[[(x+w*cos(a), y, z+d*sin(a)) for a in angles(n)]
                  for x,y,z,w,d in stations], 'soft' if soft else None)


def sprig(q,p,rot,length,width,colors=(JADE,LEAF,LIME),bend=.05):
    with frame(p,rot):
        spike(q,[colors[0],colors[1],colors[1],colors[2],colors[2]],ZERO,
              [(0,t*length,bend*t*t,w*width,(.03+.22*w)*width)
               for t,w in ((0,.05),(.27,.98),(.5,1.14),(.87,.48),(1,.018))],n=6)
        tube(q,colors[-1],[(0,0,0),(0,.32*length,.23*width+bend*.1),
                            (0,.62*length,.22*width+bend*.38),(0,.96*length,bend*.94)],
             [width*.046,width*.068,width*.042,width*.01],5)


def star(q,p,r,c,mat='Pigment',points=5):
    with frame(p,scale=r):
        outline = []
        for k in range(points*2):
            a = k*pi/points
            t = .44 if k%2 else 1
            outline.append((t*sin(a),t*cos(a),0))
        n = len(outline)
        cage(q,c,outline+[(0,0,.36),(0,0,-.36)],
             [(i,(i+1)%n,j) for i in range(n) for j in (n,n+1)],mat=mat)


def face_eye(q,x,y,z,s=1,iris=INK):
    oval(q,iris,(x,y,z),(.067*s,.089*s,.045*s),n=12,m=8)
    fleck(q,PEARL,(x-.017*s,y+.031*s,z+.039*s),(.022*s,.026*s,.013*s))


def smile(q,y,z,w=.079):
    for s in SIDES:
        tube(q,INK,[(0,y,z),(.031*s,y-.029,z-.002),(.061*s,y-.028,z-.006),
                    (w*s,y-.013,z-.011)],[.009,.011,.01,.006],5)


def muzzle(q,y,z,c=CREAM,nose=INK,w=.205):
    oval(q,c,(0,y,z-.102),(w,.127,.108),n=14,m=8)
    smile(q,y-.017,z+.008)
    oval(q,nose,(0,y+.044,z+.012),(.069,.045,.043))
    fleck(q,'ac8081',(-.018,y+.06,z+.047),(.014,.008,.007))


def whiskers(q,x,y,z,span,c):
    for s in SIDES:
        for j in (-1,1):
            tube(q,c,[(s*x,y+j*.021,z),(s*(x+span*.45),y+.009+j*.044,z-.032),
                      (s*(x+span),y+.012+j*.094,z-.103)],[.009,.011,.003],5)


def rig(name,foot,shoulder=.48,head_y=1.38,arm_y=1.013,shoe=.155):
    root = joint(name)
    body = joint(name+'Body',root)
    head = joint(name+'Head',root,(0,head_y,0))
    arms = {}
    for s,side in ((-1,'L'),(1,'R')):
        pivot = (s*shoulder,arm_y,0)
        arms[s] = (joint(name+'Arm'+side,body,pivot),pivot)
        oval(body,foot,(s*shoe*1.23,.126,.073),(shoe,.126,shoe*1.38),n=16,m=8)
    return body,head,arms


def arm(arms,s,cloth,paw,elbow,hand,r=.158):
    q,p = arms[s]
    a,b,d = V(p),V(elbow),V(hand)
    with frame(-a):
        tube(q,cloth,[a+V((-.04*s,.058,0)),a,b,b.lerp(d,.6),b.lerp(d,.86)],
             [r*.57,r,r*1.14,r*1.02,r*.64],9,soft=True)
        oval(q,paw,d,(r*.88,r*.92,r*.94))


def sash(q,c,y,w,d,h=.07):
    def shape(t):
        return (-1 if t<0 else 1)*abs(t)**.84
    loft(q,c,[[(w*r*shape(sin(t)),y+dy*h,d*r*shape(cos(t))) for t in angles(20)]
              for dy,r in ((-1,.89),(-.98,1),(-.72,1.012),(.72,1.012),(.98,1),(1,.89))],
         'soft')


def pointed_ear(h,s,hair,inner,top):
    for i,c in enumerate((hair,inner)):
        with frame((s*.37,.235,.006+i*.104),(0,0,-s*.24),1 if not i else .69):
            spike(h,c,ZERO,[(0,.01,0,.245,.142),(0,.19,0,.206,.142),
                           (0,top*.8,0,.088,.072),(0,top,-.015,.017,.02)],n=9)


def goro():
    b,h,arms = rig('Goro','ed922e',.446,1.445)
    marine,cap = '2176a3','193457'
    plush(b,['b4d4e2',PEARL,PEARL],(0,.671,0),(.477,.56,.411))
    plush(h,['d8e8ee',PEARL,PEARL],ZERO,(.568,.5,.466),n=16)
    for s in SIDES:
        oval(b,PEARL,(s*.116,.505,-.43),(.157,.1,.334),(.37,s*.22,0))
        q,p = arms[s]
        oval(q,'cee1ef',(s*.036,-.276,0),(.144,.297,.206),(0,0,.19*s))
        for j in range(3):
            oval(q,('577d9c','8eafc9','bad0df')[j],(.101*s,-.463+.027*j,-.126+j*.112),
                 (.124,.181,.087),(.35,0,.19*s))
        # Crescent eyes, down and little smile lines.
        tube(h,INDIGO,[(s*x,y,z) for x,y,z in
             ((.152,.011,.46),(.19,.048,.453),(.241,.052,.436),(.283,.022,.417),
              (.298,.005,.401))],[.013,.022,.024,.019,.007],7)
        fleck(h,'a2b5c9',(s*.239,.14,.415),(.087,.036,.032),-.23*s,yaw=.34*s)
        fleck(h,'ffb38f',(s*.325,-.065,.382),(.084,.036,.026),yaw=s*.55)
        for i in range(2):
            fleck(h,'e0ecf4',(s*(.494+.027*i),-.158+i*.069,.126),
                  (.124,.047,.125),s*(.26+.15*i))
    for c,y,w in (('df7622',-.144,.148),(GOLD,-.082,.176)):
        loft(h,c,[[(w*r*cos(a),y+dy+r*.081*sin(a),z) for a in angles(10)]
                  for r,z,dy in ((.77,.369,.01),(1.12,.488,.01),(.89,.621,.015),
                                 (.54,.689,-.014),(.14,.715,-.086))],'soft')
    fleck(h,SCARLET,(0,-.159,.69),(.054,.031,.029))
    # A wide sailor's cape, white piping and knotted ends.
    spike(b,['144963',marine,marine,'43b9ce'],ZERO,
          [(0,.786,0,.706,.494),(0,.84,0,.717,.513),(0,1.117,0,.578,.45),
           (0,1.23,0,.315,.358)],n=18)
    ring(b,PEARL,(0,.852,0),.694,.492,.018,32)
    for s in SIDES:
        fleck(b,('b8282a' if s<0 else SCARLET),(s*.082,.73,.502),
              (.074,.184,.045),s*.42)
    oval(b,GOLD,(0,.898,.505),(.089,.083,.039))
    star(b,(0,.901,.546),.058,PEARL)
    with frame((-.027,.359,0),(0,0,.067)):
        lathe(h,cap,ZERO,[(-.058,.429),(.027,.49),(.1,.503),(.225,.363)],20,'soft')
        oval(h,'14283f',(0,-.011,.31),(.472,.048,.325),(-.106,0,0),18)
        lathe(h,['2b5277','254a74',cap,cap],(0,.067,-.024),
              [(-.021,.484),(.132,.598),(.217,.504),(.248,.283)],20,'soft')
        ring(h,GOLD,(0,.066,0),.482,.488,.016,24)
        oval(h,cap,(0,.139,.495),(.111,.106,.043))
        loop(h,GOLD,(0,.181,.541),.021,.021,.009,10,5)
        tube(h,GOLD,[(0,.17,.54),(0,.078,.54)],.011)
        tube(h,GOLD,[(-.068,.132,.535),(-.048,.099,.54),(0,.082,.54),
                     (.048,.099,.54),(.068,.132,.535)],.012)


def tanuki_head(h,young):
    fur,bib,patch = ('d78d4e','ffe3b6','673439') if young else ('af663c','ffdda9','563038')
    plush(h,[bib,fur,fur],ZERO,(.592,.493,.47),power=.87,n=16)
    oval(h,bib,(0,-.149,.269),(.508,.224,.234),n=16,m=8)
    for s in SIDES:
        with frame((s*.438,.326,-.016),(0,0,-s*.54)):
            oval(h,patch,ZERO,(.192,.211,.142),n=12)
            oval(h,'ed9375',(0,.026,.066),(.127,.14,.102))
        oval(h,patch,(s*.243,.022,.378),(.184,.154,.099),(0,s*.41,-s*.41),14,8)
        face_eye(h,.226*s,.031,.477,1.09 if young else .96,'261c30')
        fleck(h,'ff9376',(s*.341,-.108,.423),(.071,.031,.032),yaw=s*.56)
        fleck(h,bib,(s*.177,.202,.415),(.067,.032,.033),s*.31,yaw=s*.3)
        if not young:
            tube(h,INK,[(s*.263,.069,.495),(s*.307,.111,.47)], [.016,.005],5)
    muzzle(h,-.105,.566,bib,INK,.194)
    if young:
        oval(h,'883e30',(.033,.429,.154),(.06,.137,.054),(0,0,-.67))


def kuri():
    b,h,arms = rig('Kuri','603330')
    tanuki_head(h,False)
    plush(b,['145464','238b83','44aca2'],(0,.686,0),(.506,.58,.421))
    sash(b,'e89c37',.614,.536,.452,.085)
    tube(b,CREAM,[(.531*math.copysign(abs(sin(t))**.84,sin(t)),.633,
                       .449*math.copysign(abs(cos(t))**.84,cos(t))) for t in angles(24)],.013,5,closed=True)
    for s in SIDES:
        arm(arms,s,JADE,'69382f',(s*.588,.782,.058),(s*.526,.585,.226))
        tube(b,'cc7a36',[(s*.334,.554,-.485),(s*.456,.717,-.17),
                         (s*.391,1.016,.189),(s*.304,1.077,.028),(s*.233,1.01,-.438)],.046)
        tube(b,CREAM,[(s*.303,1.114,.276),(s*.229,1.011,.337),(-s*.16,.734,.425),(-s*.194,.676,.395)],.033)
    oval(b,SCARLET,(.198,.625,.426),(.072,.068,.028))
    # Split bamboo basket, alternating weavers and upright ribs.
    with frame((0,.414,-.489),(-.16,0,0)):
        lathe(b,'ce833c',ZERO,[(0,.242),(.08,.324),(.609,.396),(.612,.346),
                              (.094,.277),(.066,.21)],16)
        for i in range(7):
            collar(b,(MAPLE,'f8be5f')[i%2],(0,.093+i*.083,0),.319+.011*i,.023,16)
        for t in angles(11):
            tube(b,'925527',[(r*sin(t),y,r*cos(t)) for r,y in ((.286,.042),(.4,.6))],.016,5)
        collar(b,'825127',(0,.608,0),.385,.035)
        oval(b,'754229',(0,.544,0),(.359,.069,.358),n=16)
        for i in (-1,0,1):
            sprig(b,(.105*i,.561,-.064),(-.31-.32*i,.3*i,-i*.69),.53-.106*i,.096)
            with frame((.154*i,.572,-.185+.05*abs(i)),(-.28,0,-i*.244)):
                lathe(b,'7c982e',ZERO,[(0,.079),(.157-.047*i,.08)],10)
                collar(b,'cce368',(0,.151-.047*i,0),.076,.012,10)
                lathe(b,'ffe29b',(0,.158-.047*i,0),[(0,.063),(.006,.062)],10)
    # A single, folded bamboo blade shades her brow.
    with frame((.013,.476,.102),(.28,-.122,-.184)):
        loft(h,['247346','42b24d','7ed440','4ead47','1c7849'],
             [[(x,y+v*.047,z+u*w) for u,v in ((-1,0),(-.4,.76),(0,1.3),(.55,.59),
                                              (1,0),(.48,-.17),(0,.48),(-.51,-.12))]
              for x,y,z,w in ((-.652,-.071,-.062,.013),(-.31,.045,.018,.195),
                              (.017,.068,.029,.269),(.36,.031,.047,.213),(.647,-.164,.191,.012))],
             'soft')
        tube(h,'ceef71',[(-.566,.018,-.05),(-.31,.089,.014),(0,.125,.031),
                         (.34,.078,.054),(.588,-.079,.168)],[.006,.015,.016,.012,.003],5)
        tube(h,'679036',[(-.46,.047,0),(-.583,.111,-.024),(-.651,.177,-.055)],.019)
    oval(b,'703530',(-.316,.437,-.431),(.202,.217,.377),(.05,.72,0))


def mame():
    b,h,arms = rig('Mame','653931',.386,1.067,.764,.135)
    with frame(scale=.87):
        tanuki_head(h,True)
    plush(b,['bd4b22','f78a32','ffb940'],(0,.552,0),(.444,.436,.381))
    sash(b,INDIGO,.408,.462,.398)
    # A curved brush tail with broad dark rings.
    tube(b,['87432f','c6763d','dc8e4c','603235','5c3033','e39854','e39854',
            '69383b','512c35','f6ce90','ffdfac'],
         [(0,.39,-.241),(-.23,.341,-.469),(-.356,.324,-.536),(-.423,.337,-.568),
          (-.521,.38,-.591),(-.572,.433,-.595),(-.633,.526,-.582),
          (-.663,.592,-.563),(-.678,.681,-.51),(-.67,.751,-.446),(-.621,.854,-.338)],
         [.1,.149,.193,.209,.22,.22,.207,.201,.182,.141,.03],10,True)
    for s in SIDES:
        arm(arms,s,'e76a2a','69362f',(s*.457,.588,.202),(s*.237,.537,.466),.143)
    with frame((0,.248,.431),(.105,-.19,-.12)):
        lathe(b,['c58d36','ffe394','ffcc62','83b445','347344'],ZERO,
              [(0,.144),(.073,.277),(.299,.249),(.549,.133),(.68,.022)],14,'soft')
        for j in range(3):
            y=.018+.151*j
            for k in range(4):
                with frame((0,y,0),(0,k*pi/2+j*.81,0)):
                    spike(b,[('bc722b','cd9027','899429')[j],('ffd76b','ffcc53','bccc37')[j],
                             ('fff0a2','e1eb65','94d647')[j]],
                          ZERO,[(0,0,.118-.014*j,.159-.019*j,.088),
                                (0,.118,.202-.033*j,.231-.028*j,.091),
                                (0,.33,.238-.044*j,.012,.021)],n=7)
        for s in SIDES:
            sprig(b,(0,.46,0),(.31,s*.15,s*.287),.245,.076)


def gen():
    fur,robe = 'd3682f','174f49'
    b,h,arms = rig('Gen','fff0d7',.473,1.414)
    plush(h,[CREAM,fur,fur],ZERO,(.578,.517,.48),n=16)
    plush(b,['13303a',robe,'347666'],(0,.68,0),(.522,.592,.432))
    for s in SIDES:
        pointed_ear(h,s,fur,'ffb589',.514)
        oval(h,'fff1d7',(s*.233,-.164,.302),(.297,.179,.179),(0,.38*s,.216*s),12)
        face_eye(h,s*.231,.024,.448,.842)
        oval(h,PEARL,(s*.244,.153,.424),(.144,.063,.049),(0,s*.413,-.243*s),12)
        fleck(h,'f78969',(s*.369,-.097,.397),(.061,.029,.039),yaw=s*.612)
        for i in range(2):
            fleck(h,'ffeac1',(s*.463,-.172+i*.072,.241),(.111,.06,.079),s*(.22+i*.25))
    muzzle(h,-.112,.59,'fff1d7',INK,.245)
    # Turned-up Shiba tail, white tip tucked back over the curl.
    tube(b,[fur,fur,fur,fur,'ffda98',CREAM,PEARL],
         [(0,.35,-.313),(.207,.343,-.576),(.342,.59,-.668),(.182,.826,-.689),
          (-.098,.831,-.657),(-.221,.637,-.629),(-.051,.545,-.646)],
         [.112,.152,.162,.172,.166,.126,.045],10,True)
    sash(b,'102e38',.493,.541,.45,.087)
    tube(b,CREAM,[(-.33,1.089,.147),(-.217,.974,.349),(.257,.564,.38)],.053)
    # Woven kesa follows the round chest instead of cutting through it.
    def stole(t,u):
        a = 1.04-2.19*t+.364*u
        w = 1.052-.168*(2*t-1)**2
        return (.557*w*sin(a),1.096-.617*t-.053*u,.483*w*cos(a))
    for j,(v1,v2,c) in enumerate(((-1,-.75,GOLD),(-.75,.75,'d98922'),(.75,1,'ffda67'))):
        loft(b,c,[[(x,y,z+d) for u,d in ((v1,0),(v1,.024),(v2,.024),(v2,0))
                   for x,y,z in [stole(i/12,u)]] for i in range(13)])
    for i in range(6):
        x,y,z = stole(.19+i*.112,0)
        fleck(b,'ffe290',(x,y,z+.026),(.033,.043,.019),-.66)
    rosary = [(.478*sin(i*.194),1.044-.263*cos(i*.194),.563*cos(i*.194))
              for i in range(-6,7)]
    tube(b,'532534',rosary,.013,6)
    for i,p in enumerate(rosary):
        bead(b,'78352a' if i!=6 else GOLD,p,.042)
    tube(b,RED,[(0,.768,.564),(0,.71,.552),(0,.622,.531)],[.014,.018,.041],8)
    arm(arms,-1,robe,CREAM,(-.553,.767,.076),(-.492,.623,.29),.187)
    arm(arms,1,robe,CREAM,(.566,.794,.193),(.567,.74,.424),.18)
    tool,pivot = arms[1]
    with frame(V((.584,.729,.426))-V(pivot),(0,0,.209)):
        tube(tool,'b68439',[(0,-.442,0),(0,.457,0)],.038,10)
        for i in (-.34,.165,.391):
            collar(tool,'75572b',(0,i,0),.038,.01,10)
        for i in range(-5,6):
            tube(tool,('eeb651','f9d97e','c89137')[i%3],
                 [(.011*i,-.312,0),(.023*i,-.505,.012*cos(i)),
                  (.04*i,-.696+.011*sin(3*i)-.008*i,.02*sin(i))],[.023,.042,.032],6)
        for y,r in ((-.363,.087),(-.435,.113)):
            oval(tool,RED,(0,y,0),(r,.035,.059))


def saru():
    fur,face = '968071','ffae91'
    b,h,arms = rig('Saru','d98770',.462,1.334)
    plush(h,['796363',fur,'b19980'],ZERO,(.586,.53,.48),power=.79,n=16)
    plush(b,['1b4969','3d829c','5bafbb'],(0,.662,0),(.498,.568,.415))
    for s in SIDES:
        oval(h,fur,(s*.56,-.008,0),(.183,.198,.138),n=12)
        oval(h,'f98d7b',(s*.591,.002,.064),(.116,.139,.094))
        oval(h,face,(s*.162,.046,.341),(.29,.272,.165),(0,s*.27,0),14,8)
        oval(h,'fa7772',(s*.313,-.106,.394),(.141,.115,.076),(0,s*.406,0),12)
        tube(h,INK,[(s*x,y,z) for x,y,z in ((.128,.054,.516),(.17,.032,.515),
             (.222,.027,.504),(.269,.048,.481),(.281,.065,.473))],[.009,.017,.018,.016,.008],6)
        fleck(h,'86545a',(s*.183,.145,.487),(.063,.024,.021),s*.157,yaw=s*.4)
        arm(arms,s,'337c99','f69b82',(s*.526,.78,.181),(s*.285,.65,.421))
        for i in range(3):
            x=.115*i
            tube(b,'9bd5d5',[(s*(.058+x),.407,.396-.06*i),
                             (s*(.11+x),.455,.4-.062*i),(s*(.169+x),.407,.372-.062*i)],.013,5)
    oval(h,'ffb498',(0,-.129,.373),(.34,.211,.181),n=16,m=8)
    for s in SIDES:
        fleck(h,'b95051',(.043*s,-.073,.544),(.021,.014,.014),s*.31)
    tube(h,'79373a',[(-.077,-.162,.545),(-.036,-.183,.553),(0,-.19,.555),
                      (.049,-.181,.55),(.077,-.16,.543)],[.006,.011,.012,.011,.006],6)
    sash(b,'163859',.561,.536,.435,.067)
    for s in SIDES:
        tube(b,PEARL,[(s*.287,1.056,.234),(s*.217,.935,.354),(-s*.183,.617,.415)],.031)
    # Slatted hinoki bath pail cupped between both palms.
    with frame((0,.513,.453)):
        lathe(b,'ebac63',ZERO,[(0,.157),(.219,.198),(.219,.16),(.06,.136)],14)
        for y in (.042,.176):
            collar(b,'986038',(0,y,0),.166+y*.126,.013,14)
        oval(b,'a8eee3',(0,.194,0),(.165,.014,.165))
        bead(b,'ffa82d',(0,.214,0),.089)
        fleck(b,JADE,(.049,.287,0),(.056,.021,.028),.341)
    oval(b,fur,(0,.479,-.408),(.143,.157,.148))
    # Two folded layers with rounded selvages and twin spa-blue woven stripes.
    with frame((.024,.523,.022),(.016,-.187,-.077)):
        for i in range(2):
            y = .089*i
            block(h,('e1f1f3',PEARL)[i],(.012*i,y,0),(.553-.021*i,.107,.392-.03*i),.03)
            for x in (-.181,-.145):
                block(h,'76c9d4',(x,y,.002),(.016,.116,.396-.03*i),.004)
            tube(h,'b4d8df',[(-.206,y-.017,.199-.015*i),(.206,y-.017,.199-.015*i)],.006,5)


def nami():
    fur = 'a95a34'
    b,h,arms = rig('Nami','623334',.408,1.321,.974)
    plush(h,['854328','b86836','d08542'],ZERO,(.561,.451,.454),n=16)
    plush(b,['123951','246576','348d92'],(0,.68,0),(.444,.472,.396))
    oval(b,'ffc883',(0,.762,.227),(.291,.258,.189),n=20,m=12)
    tube(b,['804127',fur,fur,'60332b'],[(0,.359,-.208),(-.129,.231,-.488),
          (-.437,.142,-.918),(-.867,.144,-1.026)],[.155,.228,.148,.021],10,True)
    for s in SIDES:
        oval(h,fur,(s*.517,.073,-.03),(.122,.137,.113))
        fleck(h,'f49369',(s*.537,.079,.062),(.066,.079,.053))
        oval(h,'ffdb98',(s*.183,-.134,.325),(.292,.186,.157),(0,.304*s,.131*s),12)
        face_eye(h,.232*s,.035,.427,.968)
        fleck(h,CREAM,(.221*s,.16,.408),(.064,.024,.024),s*.33,yaw=.32*s)
        fleck(h,'f98457',(s*.352,-.092,.423),(.063,.031,.029),yaw=s*.522)
        for i in range(3):
            bead(h,'9c5c3c',(s*(.142+.046*i),-.094-.032*(i%2),.528-.032*i),.011,6)
    muzzle(h,-.103,.555,'ffe2ad','482732',.232)
    whiskers(h,.258,-.133,.472,.316,CREAM)
    # Blunt white whisker pads and a split, curling salt-and-pepper moustache.
    for side in SIDES:
        for j in range(3):
            tube(h,('f3dbb9','fff5ce','ffffeb')[j],[(side*.031,-.132,.568),
                 (side*.108,-.124-j*.014,.575),(side*.196,-.111-j*.023,.552),
                 (side*(.32-.03*j),-.062-.036*j,.516)],
                 [.014,.023,.021,.003],6,True)
        for j in range(3):
            tube(h,PEARL,[(side*.228,-.112,.502),(side*.45,-.105-j*.033,.492),
                 (side*(.63-j*.032),-.072-j*.054,.437)],[.007,.009,.002],5)
        fleck(h,CREAM,(side*.236,.159,.428),(.107,.037,.036),-.19*side)
        tube(b,'264d69',[(side*.184,.14,0),(side*.19,.358,-.018),(side*.155,.474,0)],
             [.132,.177,.171],10)
        lathe(b,'719396',(side*.19,.249,.048),[(-.04,.155),(-.038,.173),(.048,.186),(.06,.174)],12)
    # The broad woven kasa has a shadowed underside, doubled binding and
    # twisted ribs climbing to the knot at the crown.
    with frame((0,.30,-.073),(-.095,.015,-.059)):
        lathe(h,['8e552e','c78a43','ffcd74','e6a851','f4bd63','c98c38'],ZERO,
              [(-.045,.19),(-.038,.756),(.006,.792),(.048,.712),(.34,.168),(.375,.039)],32)
        for k in range(5):
            r = .773-.123*k
            collar(h,'ad6c34' if not k else 'd29849',(0,.012+.066*k,0),r,.012,32)
        for k,a in enumerate(angles(32)):
            tube(h,'ffdc88' if k%3 else 'bd803d',
                 [(r*sin(a+.09*r),y,r*cos(a+.09*r)) for r,y in ((.777,.018),(.413,.217),(.114,.358))],
                 [.009,.012,.006],5)
        lathe(h,INDIGO,ZERO,[(.322,.172),(.357,.136),(.394,.054)],16)
        bead(h,RED,(0,.396,0),.046)
    # Overlapping straw rain cape, tied at the chest with indigo cord.
    for k in range(36):
        a = .56+(tau-1.12)*k/35
        tip = .74+.038*cos(k*2.45)
        tube(b,('c59245','eeb359','ebb866','ad753a')[k%4],
             [(r*sin(a),y,r*.8*cos(a)) for y,r in ((1.104,.322),(.99,.497),(.884,.563),(tip,.608))],
             [.036,.069,.063,.024],6)
    ring(b,'996130',(0,.96,0),.536,.421,.023,32)
    sash(b,'294255',.536,.456,.434,.061)
    for side in SIDES:
        tube(b,INDIGO,[(side*.323,1.009,.32),(side*.21,.898,.394),(0,.852,.448)],.023)
    bead(b,RED,(0,.852,.447),.051)
    # Willow creel with an open throat, alternating wicker hoops and staves.
    # Move the wicker 38 mm aft, cant it out from the trouser cuff and
    # stitch a low carrying loop to the sash below the raised fishing hand.
    tube(b,TEAK,[(.392,.551,.246),(.468,.573,.244),(.544,.57,.236)],.021)
    with frame((.591,.429,.245),(.046,-.21,-.082),.82):
        lathe(b,'bc7330',ZERO,[(-.182,.143),(-.141,.197),(.057,.214),(.136,.136),
              (.174,.142),(.174,.105),(.082,.102),(.037,.151)],16)
        for i in range(7):
            y = -.144+i*.048
            collar(b,('f8c86c','d9953d')[i%2],(0,y,0),.201+.011*sin(i*.82)-max(0,i-4)*.032,.016)
        for a in angles(12):
            tube(b,'f5b552',[(sin(a)*r,y,cos(a)*r) for y,r in
                 ((-.172,.167),(-.087,.214),(.045,.219),(.168,.126))],.011,5)
        collar(b,'f9cd73',(0,.174,0),.136,.021)
        tube(b,TEAK,[(-.122,.153,0),(-.09,.204,0),(0,.23,0),(.094,.211,0),(.123,.15,0)],.018)
    arm(arms,-1,BLUE,'723931',(-.51,.751,.116),(-.431,.575,.288))
    arm(arms,1,BLUE,'723931',(.56,.814,.066),(.604,.84,.334))
    tool,pivot = arms[1]
    with frame(V((.604,.84,.334))-V(pivot),(.08,-.12,-.178)):
        tube(tool,'b57b38',[(0,-.177,0),(0,.55,0),(0,.89,0)],[.037,.029,.013])
        for v in (-.161,.23,.53,.78):
            collar(tool,CREAM,(0,v,0),.031,.008,10)
        tube(tool,CREAM,[(0,.886,0),(.094,.697,.014),(.131,.333,.018)],.006,5)
        fleck(tool,RED,(.131,.313,.018),(.026,.061,.026))



def kuro():
    fur,night,coat = '28253a','191929','375867'
    b,h,arms = rig('Kuro',PEARL,.456,1.405)
    plush(h,[night,fur,'423d53'],ZERO,(.55,.473,.461),power=.81,n=16)
    plush(b,['1b3241',coat,'487987'],(0,.69,0),(.47,.573,.419))
    for s in SIDES:
        pointed_ear(h,s,fur,'bd7779',.529)
        oval(h,'ffe44e',(s*.22,.015,.431),(.112,.099,.046),(0,.301*s,s*.136),14)
        oval(h,night,(s*.213,.016,.471),(.031,.081,.021))
        fleck(h,PEARL,(s*.205-.016,.055,.489),(.022,.023,.009))
        fleck(h,'50435b',(s*.325,-.084,.38),(.083,.035,.036),yaw=s*.52)
        arm(arms,s,coat,PEARL,(s*.546,.753,.066),(s*.504,.559,.144),.143)
        tube(b,'834125',[(s*.291,.482,-.433),(s*.443,.66,.193),(s*.323,.849,.324),
                          (s*.3,1.097,.22),(s*.322,1.187,-.34)],.057)
        block(b,GOLD,(s*.318,.831,.359),(.088,.085,.039),.011)
    smile(h,-.128,.465)
    fleck(h,'ff997e',(0,-.094,.467),(.049,.031,.032))
    whiskers(h,.27,-.135,.411,.341,'ffe6c2')
    # Ribbed turned cuff, asymmetric crown, leather maker's patch.
    with frame((-.03,.349,-.02),(0,.062,.091)):
        spike(h,['c87a22','ee9825','ffb635','f79821'],ZERO,
              [(0,-.094,0,.491,.454),(0,.089,0,.508,.44),(-.041,.274,-.036,.303,.315),
               (-.087,.316,-.051,.102,.117)],n=16)
        spike(h,['cc771e','ffbb36','ffb532','ffd052'],ZERO,
              [(0,-.119,0,.516,.447),(0,-.101,0,.559,.483),
               (0,.064,0,.546,.464),(0,.083,0,.515,.449)],n=18)
        for t in angles(26):
            tube(h,'e9931f',[(.541*sin(t),-.086,.472*cos(t)),
                              (.536*sin(t),.054,.454*cos(t))],.012,5)
        block(h,'854228',(.103,-.014,.46),(.157,.128,.035),.009,(0,.173,0))
        panel(h,CREAM,[(.05,-.047),(.095,.029),(.148,-.047)],.484,.014)
        oval(h,'f6a325',(-.081,.331,-.066),(.106,.093,.11))
    tube(b,fur,[(0,.287,-.297),(-.251,.188,-.562),(-.671,.233,-.68),
                (-.892,.436,-.622),(-.935,.743,-.523),(-.803,.839,-.489)],
         [.069,.082,.086,.085,.094,.043],9,True)
    tube(b,PEARL,[(-.916,.73,-.534),(-.868,.824,-.5),(-.791,.842,-.484)],
         [.083,.088,.032],8,True)
    # Canvas rucksack with rolled sleeping mat, lash tabs and two canteens.
    with frame((0,.747,-.506),(-.083,0,0)):
        block(b,'536436',ZERO,(.894,.925,.429),.112)
        block(b,'8d963d',(0,.166,-.198),(.917,.418,.219),.059)
        block(b,'b9a047',(0,-.214,-.248),(.664,.282,.17),.045)
        for s in SIDES:
            block(b,'6c3826',(.254*s,.047,-.309),(.094,.501,.061),.016)
            block(b,MAPLE,(.254*s,-.037,-.343),(.115,.091,.032),.009)
            lathe(b,'668637',(s*.468,-.382,-.042),[(0,.103),(.31,.137),(.371,.079)],10)
        with frame((0,.468,-.051),(0,0,pi*.5)):
            lathe(b,'ca602c',ZERO,[(-.556,.135),(-.543,.171),(.543,.171),(.556,.135)],14)
            for s in SIDES:
                lathe(b,DARK,(0,s*.298,0),[(-.048,.179),(.048,.179)],14)
                collar(b,'ffad48',(0,s*.557,0),.097,.016,12)
    tube(b,'fac950',[(0,.31,.326),(0,.57,.412),(0,.773,.427),(0,1.026,.356)],.017)
    sash(b,'d85528',1.014,.477,.448,.096)
    fleck(b,SCARLET,(.091,.899,.439),(.086,.154,.035),.47)


def hana():
    b,h,arms = rig('Hana',PEARL,.423,1.348,.979)
    plush(h,['ffe7dc',PEARL,PEARL],ZERO,(.543,.468,.458),n=16)
    for s in SIDES:
        with frame((.219*s,.284,-.057),(-.111,.028,s*(-.205 if s>0 else -.326))):
            for k,c in enumerate((PEARL,'ffb4b2')):
                spike(h,c,(0,.087*k,.082*k),
                      [(0,.014,0,.111-.049*k,.078-.046*k),(0,.369,0,.168-.055*k,.107-.055*k),
                       (0,.767-.176*k,.063,.138-.045*k,.101-.052*k),
                       (0,.851-.181*k,.107,.046-.019*k,.057-.034*k)],n=10)
        face_eye(h,.207*s,.021,.437,.886)
        fleck(h,'ffaca0',(s*.313,-.113,.391),(.072,.044,.036),yaw=.427*s)
        loop(h,'e39a28',(s*.207,.015,.503),.156,.156,.016,24)
        tube(h,BRASS,[(s*.357,.043,.506),(s*.477,.056,.279),(s*.51,.089,.025)],.013,6)
    tube(h,GOLD,[(-.062,.038,.503),(0,.06,.513),(.062,.038,.503)],.014,6)
    smile(h,-.115,.459,.071)
    fleck(h,'c55f61',(0,-.081,.464),(.046,.033,.03))
    # Pressed daisy by one ear.
    with frame((-.383,.442,.102),(.07,-.16,.24)):
        for t in angles(7):
            fleck(h,'ffcc36',(-.076*sin(t),.076*cos(t),0),(.038,.067,.025),t)
        bead(h,'995729',(0,0,.026),.052)
    plush(b,'fff1ce',(0,.725,0),(.445,.526,.378))
    spike(b,['295b3f','509047','80ba49','90c755'],ZERO,
          [(0,.234,0,.563,.482),(0,.281,0,.575,.49),
           (0,.591,0,.497,.422),(0,.754,0,.438,.389)],n=16)
    ring(b,'fce68b',(0,.302,0),.547,.466,.023,24)
    block(b,'68aa46',(0,.763,.332),(.514,.356,.138),.038)
    for s in SIDES:
        tube(b,'558d37',[(s*.193,.801,.385),(s*.255,1.059,.232),
                          (s*.263,1.124,-.102),(s*.179,1.009,-.282),
                          (s*.048,.886,-.369),(-s*.083,.762,-.394),(-s*.189,.649,-.371)],.045)
        bead(b,GOLD,(s*.198,.859,.407),.035)
        arm(arms,s,PEARL,PEARL,(s*.527,.737,.163),(s*.26,.61,.504),.14)
    oval(b,PEARL,(0,.427,-.421),(.188,.183,.162))
    with frame((0,.574,.494),(.115,-.018,.121)):
        block(b,'71392b',ZERO,(.513,.407,.106),.026)
        block(b,CREAM,(.02,0,.025),(.48,.375,.085),.016)
        block(b,'24534b',(0,0,.071),(.523,.408,.038),.009)
        block(b,'aa592b',(-.219,0,.086),(.062,.404,.028),.007)
        block(b,GOLD,(.024,.021,.093),(.268,.256,.017),.004)
        block(b,'fff1bf',(.024,.021,.102),(.246,.234,.011),.003)
        for s in SIDES:
            fleck(b,JADE if s<0 else LEAF,(.027+.052*s,.03,.112),(.035,.076,.012),-.63*s)
        tube(b,JADE,[(.021,-.053,.118),(.04,.064,.118)],.007,5)
        block(b,SCARLET,(.122,-.172,.044),(.039,.173,.02),.005)
        tube(b,HONEY,[(.274,-.137,.021),(.274,.241,.021)],.021)
        tube(b,INK,[(.274,.233,.021),(.274,.294,.021)],[.021,.002])


# Wearable origins are local mount points, never world or avatar coordinates.
def fox_mask():
    q = joint('FoxMask')
    # Domed porcelain with a thin red lacquer return at the back.
    contour = [(0,-.218),(.105,-.187),(.222,-.1),(.279,-.011),(.281,.094),
               (.268,.254),(.241,.283),(.207,.272),(.112,.168),(0,.191)]
    contour += [(-x,y) for x,y in contour[-2:0:-1]]
    def depth(x,y):
        return .096-.848*x*x-.56*y*y
    loft(q,['972837','e64f36','fff1d6',PEARL,PEARL,PEARL],
         [[(x*r,y*r,depth(x*r,y*r)+d) for x,y in contour]
          for r,d in ((.82,-.062),(.98,-.045),(1.018,-.017),(1,0),(.65,.004),(.27,.005))],
         'soft')
    def mark(c,path,widths,lift=.006):
        tube(q,c,[(x,y,depth(x,y)+lift) for x,y in path],widths,7)
    for s in SIDES:
        def mirrored(p):
            return [(s*x,y) for x,y in p]
        # Tapered eye sweeps, brow dots and paired whisker marks.
        mark(SCARLET,mirrored([(.048,.003),(.104,.045),(.164,.061),(.214,.078),
                               (.245,.117)]),[.008,.028,.033,.02,.003])
        mark('511c2c',mirrored([(.061,-.006),(.118,.02),(.166,.032),(.214,.058)]),
             [.003,.017,.019,.003],.023)
        for j in range(2):
            mark(SCARLET,mirrored([(.111+j*.014,-.101+j*.043),
                                   (.174+j*.019,-.084+j*.047),(.224+j*.018,-.046+j*.044)]),
                 [.004,.014,.003])
        mark(SCARLET,mirrored([(.158,.137),(.204,.167),(.237,.229)]),[.009,.032,.005],.004)
        mark(GOLD,mirrored([(.073,.082),(.103,.1),(.13,.105)]),[.004,.013,.004])
        mark(SCARLET,mirrored([(0,-.137),(.034,-.154),(.066,-.132)]),[.007,.01,.002],.008)
    mark(SCARLET,[(0,.038),(0,.104),(0,.167)],[.004,.026,.004])
    fleck(q,INK,(0,-.102,.108),(.038,.024,.024))
    # A braided cord, two beads and a silk tassel on the outer temple.
    loop(q,GOLD,(.266,.009,.007),.034,.034,.008,14,5)
    for s in SIDES:
        tube(q,PEARL if s<0 else SCARLET,
             [(.296+.006*s*cos(i*pi/2),.012-i*.016,.021+.006*s*sin(i*pi/2)) for i in range(10)],
             .006,5)
    bead(q,RED,(.296,-.128,.021),.03)
    collar(q,GOLD,(.296,-.154,.021),.021,.006,10)
    for i in range(-2,3):
        tube(q,SCARLET if i%2==0 else PEARL,[(.296+.007*i,-.155,.021),
             (.297+.014*i,-.208,.024),(.305+.019*i,-.269+.004*abs(i),.033)],
             [.008,.013,.01],6)


def pinwheel():
    root = joint('PinwheelPin')
    b = joint('PinBase',root)
    # Full-turn clearance: blade z >= .081, pin base z <= .069.
    r = joint('PinRotor',root,(0,.232,.115))
    oval(b,RED,ZERO,(.108,.041,.069))
    oval(b,GOLD,(0,.026,0),(.073,.031,.046))
    tube(b,'d7a04a',[(0,.017,0),(0,.232,0)],.016,8)
    tube(b,BRASS,[(0,.232,-.027),(0,.232,.163)],.019,8)
    for i,(light,dark) in enumerate((('ff6543','c52239'),('ffde54','f09a23'),
                                      ('5bddad','15876e'),('66cffa','2368b1'))):
        with frame(rot=(0,0,-i*pi/2)):
            # A strip of paper folds back over itself, showing its lighter reverse.
            loft(r,[dark,dark,light,light,light],
                 [[(x+v*w,y+v*dy,z+k*.004) for v,k in ((-1,-1),(1,-1),(1,1),(-1,1))]
                  for x,y,z,w,dy in ((0,.012,0,.012,0),(.043,.083,-.017,.054,.014),
                     (.048,.158,-.03,.091,.025),(.003,.147,.022,.063,.022),
                     (-.017,.035,.039,.014,.01))])
            fleck(r,PEARL,(.002,.116,.029),(.012,.012,.006),tilt=-.16)
    oval(r,'9e4b22',(0,0,.045),(.046,.046,.022))
    oval(r,GOLD,(0,0,.062),(.034,.034,.021))
    fleck(r,PEARL,(-.008,.011,.079),(.012,.012,.006))


def furoshiki():
    q = joint('MapleFuroshiki')
    # Follow the rounded bundle in both directions so it can mount facing either way.
    oval(q,['9c1933','c82736','eb4130','fa6341'],ZERO,(.378,.298,.254),n=32,m=18)
    def on_cloth(x,y,side,d=.003):
        return (x,y,side*(d+.254*sqrt(max(.001,1-(x/.378)**2-(y/.298)**2))))
    for s in SIDES:
        for j,(cx,cy,sc,angle) in enumerate(((-.202,.063,.078,.38),(.037,-.103,.095,-.35),
                                              (.208,.093,.078,-.51),(.005,.121,.056,.32))):
            def leaf_pt(x,y):
                return on_cloth(cx+sc*(x*cos(angle)-y*sin(angle)),
                                cy+sc*(x*sin(angle)+y*cos(angle)),s)
            c = ('ffcc60','ffdfa4','ffb345','ffdf86')[j]
            for i in (-2,-1,0,1,2):
                a = i*.786
                length = 1-.111*abs(i)
                path = [leaf_pt(t*length*sin(a),t*length*cos(a)) for t in (0,.57,1)]
                tube(q,c,path,[sc*.057,sc*.167,sc*.012],5)
            tube(q,c,[leaf_pt(0,0),leaf_pt(-.14,-.51)],.005,5)
        for i in (-1,1):
            path = []
            for k in range(19):
                a = .431*k
                r = .107-.00465*k
                path.append(on_cloth(i*(.215+r*cos(a)),-.074+r*sin(a),s,.005))
            tube(q,'ffbf77',path,.006,5)
        for i in SIDES:
            tube(q,'ffc06e',[on_cloth(i*(.303-.012*k),-.101-.094*sin(k*.111),s,.006)
                             for k in range(17)],.006,5)
            # Half-folds gathered up into the central knot.
            for j in range(2):
                fold = [on_cloth(i*(.044+.021*k+j*.017),.287-.008*k-.007*j,s,0)
                        for k in range(7)]
                tube(q,('fa7853','b92733')[j],fold,[.012,.016,.017,.016,.012,.009,.002],6)
            for x,y in ((.092,.029),(.117,.004),(.123,.048),(.301,.071),(.28,.098)):
                fleck(q,'ffbd63',on_cloth(x*i,y,s),(.009,.009,.009))
    for s in SIDES:
        with frame((s*.025,.276,0),(.241*s,0,-s*.92)):
            spike(q,['b41830','ec3930','ff7850','ffad64'],ZERO,
                  [(0,0,0,.05,.045),(0,.081,0,.092,.064),
                   (0,.19,-.015,.111,.061),(0,.303,.029,.009,.014)],n=9)
            tube(q,'ffc36b',[(0,.029,-.046),(.015,.109,-.058),(0,.211,-.051)],
                 [.005,.011,.003],5)
    plush(q,'f04832',(0,.28,0),(.104,.085,.109),-.177,n=8)
    tube(q,'ffbc6c',[(-.066,.33,-.053),(-.021,.314,-.104),(.035,.257,-.105),
                       (.066,.226,-.06)],.009,6)


def charm():
    q = joint('StarChimeCharm')
    loop(q,'8aabbc',(0,.122,0),.041,.045,.01,16)
    bead(q,GOLD,(0,.083,0),.029)
    lathe(q,['41618c','8dbcd1','edfaff','abcddd','ffffff'],ZERO,
          [(-.034,.112),(-.006,.091),(.054,.076),(.081,.044),(.09,.021)],20,'soft')
    collar(q,'e5fbff',(0,-.033,0),.1,.011,20)
    for a in angles(7):
        bead(q,'4b88a5',(.084*sin(a),.009,.084*cos(a)),.014,6)
    star(q,(0,.019,.092),.042,'fff8af','PigmentGlow')
    tube(q,INDIGO,[(0,-.027,0),(0,-.192,0)],.007)
    oval(q,'44cacc',(0,-.097,0),(.045,.054,.044))
    star(q,(0,-.093,.041),.036,'ffef8c','PigmentGlow')
    with frame((.014,-.242,0),(-.17,0,.181)):
        block(q,'1a7393',ZERO,(.083,.157,.015),.004)
        star(q,(0,.014,.011),.033,PEARL,points=4)
        fleck(q,GOLD,(0,-.035,.008),(.009,.009,.005))


def butterfly():
    q = joint('CloudButterfly')
    oval(q,'16375f',ZERO,(.027,.027,.14),n=12)
    oval(q,'4163a2',(0,.007,.051),(.036,.034,.065))
    bead(q,'203263',(0,.011,.124),.037)
    for s,side in ((-1,'L'),(1,'R')):
        tube(q,INDIGO,[(s*.011,.022,.135),(s*.036,.049,.192),(s*.076,.062,.216)],.004,5)
        bead(q,'73faff',(s*.076,.062,.216),.011,6)
        # Wing roots lie along the body axis. Both lobes move with the same hinge.
        w = joint('ButterflyWing'+side,q,(s*.022,.006,0))
        upper = [(0,.015),(.018,.111),(.139,.215),(.265,.24),(.359,.209),(.333,.134),
                 (.351,.089),(.285,.035),(.272,-.012),(.185,-.032),(.094,-.046)]
        lower = [(0,.023),(.13,.017),(.249,-.022),(.302,-.113),(.249,-.154),
                 (.213,-.221),(.184,-.172),(.128,-.193),(.083,-.157),(.025,-.128)]
        def pt(x,z,t=0):
            return (s*x,t+.27*x+.042*sin(7*x)+.086*z,z)
        for outline,z0,off in ((upper,.096,.01),(lower,-.081,-.006)):
            loft(w,['93ffff','29bbde','2358a7','28428a','3479d1','2fdbf7','bafff6'],
                 [[pt(.157+(x-.157)*r,z0+(z-z0)*r,off+dy) for x,z in outline]
                  for r,dy in ((.22,-.014),(.76,-.012),(.977,-.007),(1,0),
                               (.901,.009),(.69,.013),(.24,.016))])
        for x,z,r in ((.293,.171,.025),(.289,.091,.016),(.236,.045,.011),
                      (.206,-.102,.035),(.128,-.132,.014),(.246,-.064,.011)):
            oval(w,'9efbff',pt(x,z,.019 if z>0 else .005),(r,.009,r),(.0,0,s*.28),
                 10,4,'PigmentGlow')
        for j in range(2):
            curve = [(.029,.062),(.092,.099),(.131,.142),(.173,.139),(.214,.168),(.241,.163)]
            if j:
                curve = [(.036,-.021),(.089,-.069),(.119,-.071),(.146,-.042),(.178,-.036)]
            tube(w,'c9fff6',[pt(x,z,.026 if j==0 else .011) for x,z in curve],
                 [.003]+[.008]*(len(curve)-2)+[.002],6,mat='PigmentGlow')
        tube(w,'1c559a',[pt(.017,.024,.021),pt(.107,.003,.026),pt(.229,.009,.027)],
             [.009,.005,.002],5)


def hermit():
    q = joint('HermitCrab')
    oval(q,'f36a44',(0,.094,.063),(.132,.077,.128),n=14,m=8)
    # The shell is wound in 3-D. Its taper comes forward towards the apex.
    with frame((.008,.177,-.063),(-.473,.786,-.135),.914):
        oval(q,['9187d2','f7a7cc','98dcf4','b3f8ff'],ZERO,(.151,.135,.134),n=20,m=12)
        for s in SIDES:
            def spiral(i):
                a = i*.287-.85
                r = .124-.00291*i
                z = .134*sqrt(1-(r/.145)**2)
                return (r*cos(a),r*sin(a),s*z)
            tube(q,['f597ab' if k<10 else 'ffbdd9' if k<25 else 'ffd1df' for k in range(39)],
                 [spiral(i) for i in range(39)],[.025-.00033*i for i in range(39)],8)
            tube(q,'fff2db',[(x,y,z+s*(.021-.00028*i)) for i in range(37)
                 for x,y,z in [spiral(i)]],.004,5)
        for i in range(9):
            a = i*.29+.37
            bead(q,PEARL,(.149*cos(a),.134*sin(a),.008),.008,6)
    for s in SIDES:
        tube(q,'ef6235',[(s*.052,.123,.148),(s*.061,.19,.166)],.015)
        oval(q,'ffdcb3',(s*.063,.196,.17),(.031,.037,.03))
        face_eye(q,s*.064,.2,.194,.276)
        fleck(q,'fe9991',(s*.085,.131,.16),(.023,.012,.009))
        for i in range(3):
            z=.082-.067*i
            tube(q,['bd3c30','fc7846','ff9a58','b43932'],
                 [(s*.073,.097,z),(s*(.167+.015*i),.097,z-.014),
                  (s*(.195+.009*i),.04,z-.035),(s*(.228+.002*i),.002,z-.043)],
                 [.023,.024,.016,.004],7)
        tube(q,RED,[(s*.082,.081,.089),(s*.167,.077,.107),(s*.176,.111,.166)],.024)
        with frame((s*.172,.118,.178),(.0,.16*s,-s*.356),1 if s>0 else .78):
            oval(q,'ff6436',ZERO,(.054,.055,.048))
            for i in SIDES:
                tube(q,['ff7543','ff963b','ffdb9e'],
                     [(.026*i,.013,.006),(.041*i,.067,.024),(.013*i,.101,.053)],
                     [.033,.026,.006],7,True)
    tube(q,INK,[(-.023,.112,.189),(0,.104,.191),(.023,.112,.189)],.004,5)


def fireflies():
    q = joint('SeaFireflyCluster')
    # Uneven islands of light with a few long diffraction points.
    for i in range(29):
        x = .435*cos(i*2.4)*(.61+.39*cos(i*.77)**2)
        y = .094*sin(i*4.24)+.034*cos(i*2.41)
        z = .246*sin(i*2.4)*(.72+.28*sin(i*13.1))
        r = .007+.012*(.5+.5*sin(i*5.39))
        if i==17:
            x=-.43
        oval(q,('63eafe','afffff','89ccff')[i%3],(x,y,z),(r,r,r),n=8,m=4,mat='PigmentGlow')
        if i%5==1:
            star(q,(x,y,z),r*2.6,'acffff','PigmentGlow',4)
            with frame((x,y,z),(0,pi/2,0)):
                star(q,ZERO,r*1.8,'72ecff','PigmentGlow',4)


def bottle():
    q = joint('DriftBottle')
    # A single closed transparent shell keeps the scroll legible through the tint.
    lathe(q,['2b9c9b','63d9d9','b3ffed','c3fff8','a3f5ec','72d3dd','6bdfd4',
             'bcfff7','5bbecb','9fe9e3'],ZERO,
          [(0,.136),(.01,.176),(.045,.202),(.481,.202),(.551,.192),(.623,.104),
           (.678,.079),(.768,.079),(.786,.097),(.816,.097)],24,'soft',mat='Glass')
    for y,r in ((.034,.181),(.79,.091),(.811,.09)):
        ring(q,'389e9e',(0,y,0),r,r,.009,24)
    lathe(q,['713a26','ad6136','e59c52','ffc67e'],ZERO,
          [(.743,.066),(.811,.077),(.897,.082),(.905,.073)],16)
    for i in range(12):
        a=i*2.4
        fleck(q,'965023',(.079*cos(a),.842+.037*sin(i*4.781),.079*sin(a)),
              (.008,.007,.006))
    for i in range(3):
        collar(q,'e7af60',(0,.697+.017*i,0),.082,.011,18)
    # Curled parchment, ink lines, red binding, letter seal and a bow.
    with frame((0,.294,0),(.181,-.201,-.244)):
        lathe(q,['d9843e','ffd482','ffe4a6','fff3c4','ffce7d'],ZERO,
              [(-.241,.089),(-.218,.101),(-.054,.096),(.21,.1),(.235,.096)],18)
        for s in SIDES:
            tube(q,'ba6a32',[((.09-.0021*i)*cos(.39*i),s*.236,
                               (.09-.0021*i)*sin(.39*i)) for i in range(36)],.006,5)
            for i in range(3):
                a0 = -.76+.138*i
                tube(q,'975131',[(.1*sin(a0+j*.21),s*(.093+i*.032),.1*cos(a0+j*.21))
                                  for j in range(7-i%2)],.005,5)
        for i in (-1,0,1):
            with frame((0,.017*i,0),(.043*i,0,-.039*i)):
                collar(q,RED if i else SCARLET,ZERO,.099,.012,18)
        for s in SIDES:
            with frame((s*.042,.026,.103),(.0,0,-.62*s)):
                loop(q,SCARLET,ZERO,.023,.041,.008,12,5)
            tube(q,RED,[(0,0,.108),(.04*s,-.037,.11),(.061*s,-.078,.095)],.009,5)
        bead(q,'ad1e26',(0,0,.11),.037)
        star(q,(0,0,.147),.022,GOLD)
    for a,y,h in ((-.826,.361,.129),(-.826,.184,.021),(.913,.243,.05)):
        oval(q,'e8fff9',(.199*sin(a),y,.199*cos(a)),(.015,h,.006),(0,a,0),8,6)
    tube(q,'e8fff9',[(-.131,.547,.134),(-.104,.58,.116),(-.075,.613,.091)],
         [.008,.014,.006],6)


def campfire():
    q = joint('CampfirePot')
    iron,steel = '242737','576475'
    lathe(q,'553936',ZERO,[(.006,.65),(.056,.624)],18)
    for i,a in enumerate(angles(12)):
        oval(q,['4a4143',('8a7b70','756769','9a8b77')[i%3],'b0a290'],
             (.696*sin(a),.116,.696*cos(a)),(.215,.121+.021*sin(i*5),.152),
             (0,a,.134*cos(i*2)),10,6)
    for i,a in enumerate(angles(6)):
        with frame((0,.146,0),(0,a,0)):
            tube(q,'713726',[(0,.079,-.139),(0,-.022,.533)],[.084,.102],9)
            tube(q,'d18946',[(0,-.022,.53),(0,-.026,.554)],.081,9)
            for k in (-1,1):
                tube(q,DARK,[(k*.079,.096,.067),(k*.074,.046,.5)],.014,5)
        with frame((.207*sin(a),.153,.207*cos(a)),(.128,a,-.117)):
            h=.354+.087*cos(i*4)
            spike(q,['b52a20','ff5f20','ffbc26','ffdf58'],ZERO,
                  [(0,0,0,.098,.082),(.044,.123,0,.169,.154),
                   (-.009,h*.71,0,.11,.078),(-.078,h,0,.012,.01)],n=7)
            spike(q,['ff9928','ffe247','fff695'],(0,0,.094),
                  [(0,.016,0,.062,.04),(.044,.132,0,.086,.056),(.026,h*.7,0,.014,.021)],
                  n=6)
    # Splayed poles cross above a lashed joint, leaving the serving side open.
    for i,a in enumerate((pi,-1.13,1.13)):
        def pole(y):
            r=1.033-y*.541
            return (r*sin(a)+.063*cos(a),y,r*cos(a)-.063*sin(a))
        tube(q,('8d4526','ac6435','b87537')[i],[pole(.031),pole(2.223+.059*i)],[.061,.045],10)
        tube(q,MAPLE,[pole(2.221+.059*i),pole(2.24+.059*i)],.043,9)
        tube(q,DARK,[pole(.05),pole(.174)],.066)
    for i in range(5):
        collar(q,'e8b36b',(0,1.84+i*.032,0),.124+.01*abs(i-2),.021,14)
    tube(q,iron,[(0,1.84,0),(0,1.527,0),(-.048,1.486,0),(-.044,1.443,0),
                 (0,1.426,0),(.04,1.473,0)],.017)
    tube(q,steel,[(.443*cos(t*pi/16),.811+.631*sin(t*pi/16),0) for t in range(17)],.021,7)
    lathe(q,[iron,iron,'3c4451',iron,iron,steel,'212431',iron],ZERO,
          [(.536,.193),(.544,.292),(.628,.394),(.806,.408),(.888,.37),
           (.925,.421),(.938,.344),(.74,.323)],24,'soft')
    collar(q,steel,(0,.91,0),.392,.028,24)
    for s in SIDES:
        oval(q,iron,(s*.404,.833,0),(.069,.077,.079))
        bead(q,BRASS,(s*.456,.845,0),.027)
    oval(q,'d07a22',(0,.877,0),(.368,.039,.368),n=22)
    for i in range(13):
        r=.057+.218*sqrt(i/13)
        with frame((r*cos(i*2.4),.906,r*sin(i*2.4)),(.164,i*2.4,.174)):
            if i%3==2:
                fleck(q,'86ae38',ZERO,(.067,.026,.035))
            else:
                block(q,'f9892c' if i%3 else 'ffe39b',ZERO,(.074,.052,.076),.012)


def buoy():
    q = joint('RegattaBuoy')
    # Origin is the waterline. Total extent, including the short keel, is 3.4 m.
    lathe(q,INDIGO,ZERO,[(-.125,.25),(-.112,.488),(-.026,.591),(.117,.612)],24,'soft')
    for i,(y0,r0,y1,r1) in enumerate(((.032,.579,.207,.606),(.207,.606,.397,.532),
                                     (.397,.532,.562,.397),(.562,.397,.645,.228))):
        lathe(q,SCARLET if i%2==0 else PEARL,ZERO,[(y0,r0),(y1,r1)],24)
    collar(q,RED,(0,.202,0),.597,.028,24)
    collar(q,'f5be67',(0,.038,0),.589,.026,24)
    lathe(q,INDIGO,ZERO,[(.604,.256),(.676,.252),(.722,.142),(.856,.126)],16)
    collar(q,GOLD,(0,.735,0),.138,.021)
    for a in angles(6):
        oval(q,INDIGO,(.564*sin(a),.301,.564*cos(a)),(.062,.061,.02),(0,a,0),10,4)
        oval(q,GOLD,(.58*sin(a),.301,.58*cos(a)),(.037,.036,.018),(0,a,0),8,4)
    tube(q,'dc963d',[(0,.729,0),(0,3.018,0)],[.074,.054],12)
    for y in (.897,1.319,1.753,2.204,2.683,2.895):
        collar(q,'914425',(0,y,0),.072-.008*y,.014,12)
    # Koinobori pennant. The pattern and eyes ride the same ripples as the cloth.
    def flag(u,v,side=0):
        w=.34-.235*u+.108*max(0,(u-.78)/.22)
        return (.112+1.555*u+.216*max(0,(u-.78)/.22)*abs(v),
                2.389+.148*u+.091*sin(u*6.1)+v*w,
                .15*sin(7*u-.3)+.046*v*sin(9*u)+side*(.019+.08*(1-u)*(1-v*v)))
    knots = (0,.049,.12,.22,.298,.335,.409,.506,.614,.703,.78,.873,1)
    loft(q,[INDIGO,SEA,'23afc2','229cb1',BLUE,PEARL,'65e4dd','139db3','1882ad',
            '4edac9',PEARL,'21a8b6',BLUE],
         [[flag(u,v,s) for s in SIDES for v in (-s,-s*.56,0,s*.56,s)] for u in knots])
    for s in SIDES:
        for layer,(c,r) in enumerate(((PEARL,.119),(GOLD,.087),(INDIGO,.063))):
            x,y,z=flag(.167,.16,s)
            oval(q,c,(x,y,z+s*(.008+.016*layer)),(r,r,.021),(0,-.25,.0),16,4)
        x,y,z=flag(.167,.16,s)
        bead(q,PEARL,(x-.023,y+.022,z+.057*s),.018)
        for i in range(3):
            for j in (-1,1):
                path=[]
                for k in range(7):
                    a=pi*(k/6-.5)
                    x,y,z=flag(.382+.129*i+.068*cos(a),.415*j+.328*sin(a),s)
                    path.append((x,y,z+s*.015))
                tube(q,CREAM if i==0 else 'aaffed',path,.015,5)
        tube(q,PEARL,[flag(u,s) for u in knots],.015,5)
        tube(q,TEAK,[(0,2.387+s*.324,0),flag(0,s)],.021)
        collar(q,RED,(0,2.387+s*.324,0),.073,.023,12)
    lathe(q,INDIGO,ZERO,[(2.896,.079),(2.95,.167),(3.005,.174)],16)
    lathe(q,['ffbe2e','ffeb71','fffcbd','fff0a6'],ZERO,
          [(2.987,.132),(3.054,.149),(3.209,.131),(3.224,.1)],16,'soft',mat='PigmentGlow')
    lathe(q,RED,ZERO,[(3.188,.164),(3.224,.167),(3.272,.065)],16)
    for t in angles(4):
        tube(q,INDIGO,[(.138*cos(t),y,.138*sin(t)) for y in (2.99,3.205)],.014,6)


def materials():
    for name in ('Pigment','Glass','PigmentGlow'):
        mat = bpy.data.materials.new(name)
        mat.use_backface_culling = False
        mat.use_nodes = True
        bsdf = mat.node_tree.nodes.get('Principled BSDF')
        bsdf.inputs['Base Color'].default_value = (1,1,1,1)
        bsdf.inputs['Roughness'].default_value = .72
        if name == 'Glass':
            bsdf.inputs['Alpha'].default_value = .38
            bsdf.inputs['Roughness'].default_value = .14
            mat.surface_render_method = 'BLENDED'
        elif name == 'PigmentGlow':
            # Restrict the shared emissive tint to the luminous inlays.
            bsdf.inputs['Emission Color'].default_value = (.43,.81,1,1)
            bsdf.inputs['Emission Strength'].default_value = .32


def geometry(name,pts,polys,colors):
    mesh = bpy.data.meshes.new(name)
    mesh.from_pydata(pts,[],polys)
    assert not mesh.validate(verbose=True), name
    layer = mesh.color_attributes.new(name='Color',type='FLOAT_COLOR',domain='POINT')
    for v,c in zip(layer.data,colors):
        v.color = c
    mesh.color_attributes.active_color_index = 0
    return mesh


def inspect_mesh(mesh, name, orient):
    bm = bmesh.new()
    bm.from_mesh(mesh)
    if orient:
        bmesh.ops.recalc_face_normals(bm,faces=list(bm.faces))
        bm.to_mesh(mesh)
    assert all(e.is_manifold and e.is_contiguous for e in bm.edges), (name,'open edge or winding')
    assert all(v.is_manifold for v in bm.verts), (name,'non-manifold vertex')
    assert all(f.calc_area()>1e-12 for f in bm.faces), (name,'collapsed face')
    bm.free()


def bake():
    materials()
    merged = defaultdict(lambda: ([],[],[],[]))
    scene = bpy.context.scene
    for (part,mat,style),(pts,polys,colors) in cages.items():
        label = f'{part}/{mat}/{style}'
        mesh = geometry(label,pts,polys,colors)
        inspect_mesh(mesh,label,True)
        obj = bpy.data.objects.new('Control cage',mesh)
        scene.collection.objects.link(obj)
        if style == 'soft':
            sub = obj.modifiers.new('Catmull-Clark','SUBSURF')
            sub.subdivision_type = 'CATMULL_CLARK'
            sub.levels = 1
            sub.render_levels = 1
        elif isinstance(style,float):
            bev = obj.modifiers.new('Hand-rounded edges','BEVEL')
            bev.width = style
            bev.segments = 2
            bev.limit_method = 'ANGLE'
            bev.angle_limit = .42
        ev = obj.evaluated_get(bpy.context.evaluated_depsgraph_get())
        result = ev.to_mesh()
        points,faces,cols,weighted = merged[part,mat]
        start = len(points)
        points.extend(tuple(v.co) for v in result.vertices)
        faces.extend(tuple(i+start for i in f.vertices) for f in result.polygons)
        cols.extend(tuple(c.color) for c in result.color_attributes['Color'].data)
        if isinstance(style,float):
            weighted.extend(range(start,len(points)))
        ev.to_mesh_clear()
        bpy.data.objects.remove(obj,do_unlink=True)
        bpy.data.meshes.remove(mesh)
    for (part,mat),(pts,polys,colors,weighted) in merged.items():
        mesh = geometry(part+'_'+mat,pts,polys,colors)
        inspect_mesh(mesh,mesh.name,False)
        mesh.materials.append(bpy.data.materials[mat])
        for face in mesh.polygons:
            face.use_smooth = True
        if weighted:
            # Preserve broad planes on the hand-painted panels, with smooth bevels.
            sums = {i: V(ZERO) for i in weighted}
            for f in mesh.polygons:
                if f.vertices[0] in sums:
                    normal = f.normal * sqrt(f.area)
                    for i in f.vertices:
                        sums[i] += normal
            mesh.normals_split_custom_set_from_vertices(
                [sums[v.index].normalized() if v.index in sums else v.normal for v in mesh.vertices])
        obj = bpy.data.objects.new(part+'_'+mat,mesh)
        scene.collection.objects.link(obj)
        obj.parent = parts[part]


def main():
    assert bpy.app.version[:3] == (4,5,9), bpy.app.version
    for key in ('BLENDER_USER_CONFIG','TEMP','TMP'):
        assert Path(os.environ[key]).resolve() == TEMP_DIR.resolve(), key
    bpy.ops.wm.read_factory_settings(use_empty=True)
    for build in (goro,kuri,mame,gen,saru,nami,kuro,hana,
                  fox_mask,pinwheel,furoshiki,charm,butterfly,hermit,fireflies,bottle,campfire,buoy):
        build()
    assert sum(p.parent is None for p in parts.values()) == 18
    bake()
    final_path = TARGET
    tmp_path = Path(__file__).resolve().parents[1] / '.blender-tmp' / 'v21_assets' / final_path.name
    tmp_path.parent.mkdir(parents=True, exist_ok=True)
    runpy.run_path(str(Path(__file__).with_name('gouache_atlas.py')))['bake_scene']('expansion')
    result = bpy.ops.export_scene.gltf(
        filepath=str(tmp_path),export_format='GLB',export_yup=True,
        export_animations=False,export_cameras=False,export_lights=False,
        export_vertex_color='ACTIVE',export_texcoords=True,export_extras=False)
    assert result == {'FINISHED'}, result
    assert tmp_path.stat().st_size < 6_000_000
    os.replace(tmp_path, final_path)
    print('Expansion:', TARGET, TARGET.stat().st_size, 'bytes')


if __name__ == '__main__':
    main()
