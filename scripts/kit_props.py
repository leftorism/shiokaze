"""Island workshop, in metres. Coordinates are Y up, Z towards the player.

Run Blender 4.5 in background, factory startup, with TEMP, TMP and
BLENDER_USER_CONFIG set to <project>/.blender-tmp/v21_assets/props. No dependency on
the other kit generators or on a .blend file. The export is checked on disk.
"""
import json
import math
import os
import struct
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
TARGET = ROOT / 'public' / 'models' / 'props.glb'
TEMP_DIR = ROOT / '.blender-tmp' / 'v21_assets' / 'props'
MODELS = ('Signboard', 'SketchEasel', 'DockBell', 'PinwheelFlower', 'ChimeStand',
          'PuffFruit', 'SilverPlume', 'AmberPinecone', 'SeaGlass', 'TreasureChest',
          'HagoitaPaddle', 'Shuttlecock', 'BreezeRing')
ZERO = (0, 0, 0)
SIDES = (-1, 1)
INK, INDIGO, BLUE, JADE = '392533', '193e53', '216979', '228676'
DARK, TEAK, OAK, HONEY, MAPLE = '603127', '914524', 'be6630', 'ee9b46', 'ffca76'
PEARL, CREAM, YOLK, GOLD, BRASS = 'fffef2', 'ffedbf', 'fff09a', 'ffbe3b', 'c47524'
RED, SCARLET, CORAL, SEA, MINT = 'c32924', 'f24429', 'ff8862', '35beb6', 'adf5cc'
SKY, LEAF, LIME = '8ddfeb', '70b54a', 'c6ea65'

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


def lathe(part, c, p, profile, n=16, style=None, closed=False):
    x, y, z = p
    loft(part, c, [[(x+r*sin(a), y+h, z+r*cos(a)) for a in angles(n)]
                   for h, r in profile], style, closed)


def panel(part, c, outline, z, depth, bevel=0, mat='Pigment'):
    loft(part, c, [[(x, y, z+s*depth*.5) for x, y in outline] for s in SIDES],
         bevel or None, mat=mat)


def block(part, c, p, size, bevel=.018, rot=ZERO):
    x, y, z = (s*.5 for s in size)
    with frame(p, rot):
        panel(part, c, [(-x,-y), (x,-y), (x,y), (-x,y)], 0, z*2, min(bevel, min(size)*.28))


def timber(part, c, a, b, width, depth=None, bevel=.018):
    a, b = V(a), V(b)
    v = b-a
    with frame((a+b)*.5, V((0,1,0)).rotation_difference(v).to_euler()):
        block(part, c, ZERO, (width, v.length, depth or width), bevel)


def oval(part, c, p, radii, rot=ZERO, n=10, m=6, mat='Pigment'):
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


def tube(part, c, path, r, n=7, soft=False, closed=False):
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
    loft(part, c, rings, 'soft' if soft else None, closed)


def loop(part, c, p, rx, ry, wire, steps=20, n=6):
    with frame(p):
        tube(part, c, [(rx*cos(a),ry*sin(a),0) for a in angles(steps)], wire, n, closed=True)


def collar(part, c, p, r, w, n=16):
    lathe(part, c, p, [(w*sin(a), r+w*cos(a)) for a in angles(6)], n, closed=True)


def leaf(part, p, rot, length, width, curl, colors=(JADE,LEAF,LIME), vein=True):
    with frame(p,rot):
        rings, pigment, line = [], [], []
        for t, w in ((0,.08),(.22,.71),(.54,1),(.84,.55),(1,.04)):
            y, z = t*length, curl*t*t
            h = width*(.26*w+.03)
            rings.append([(width*w*cos(a), y, z+h*sin(a)+abs(cos(a))*.52*h) for a in angles(6)])
            pigment.append(colors[0 if t < .25 else 1 if t < .8 else 2])
            line.append((0,y,z+h*.91))
        loft(part,pigment,rings,'soft')
        if vein:
            tube(part,colors[-1],line,[width*k for k in (.06,.076,.058,.04,.009)],5)


def plum(part, p, r, paint, heart=YOLK):
    with frame(p,scale=r):
        for t in angles(5):
            oval(part,paint,(-.55*sin(t),.55*cos(t),0),(.383,.495,.108),(0,0,t),8,4)
        oval(part,heart,(0,0,.097),(.26,.26,.096),n=8,m=4)


def pin(part, p, r=.037):
    x,y,z = p
    oval(part, DARK, p, (r*1.13,r*1.13,r*.42), n=8,m=4)
    oval(part, GOLD, (x,y,z+r*.24), (r*.85,r*.85,r*.44), n=8,m=4)


def signboard():
    q = joint('Signboard')
    for s in SIDES:
        x = s*.695
        block(q,TEAK,(x,1.045,0),(.152,2.09,.19),.026)
        block(q,INDIGO,(x,.117,0),(.186,.234,.22))
        block(q,BRASS,(x,.251,0),(.177,.045,.203))
        timber(q,OAK,(x,1.69,0),(x+s*.31,2.04,0),.093)
        for h in (1.93,1.99):
            block(q,RED,(x,h,0),(.205,.051,.242),.013)
        block(q,MAPLE,(x,.59,.094),(.015,.43,.008),.002)
    block(q,DARK,(0,2.055,0),(2.37,.137,.38))
    block(q,HONEY,(0,2.095,0),(2.45,.065,.42))
    # Lapped wooden shingles, curved eave, and a red ridge cap.
    for s in SIDES:
        for i in range(-6,7):
            x = .192*i
            h = 2.192 + .031*(i/6)**4
            block(q, (TEAK,OAK,'a85229')[(i+s)%3],(x,h,s*.204),
                  (.19,.087,.531),.014,(s*.49,0,0))
            block(q, ('e18a43','cd6b32',HONEY)[i%3],(x,h+.102,s*.11),
                  (.189,.063,.332),.014,(s*.49,0,0))
        tube(q,DARK,[(.205*i,2.064+.031*(i/6)**4,s*.431) for i in range(-6,7)],.042,8)
        block(q,RED,(s*1.236,2.357,0),(.104,.121,.19))
        pin(q,(s*1.236,2.36,.095),.031)
    block(q,SCARLET,(0,2.355,0),(2.476,.099,.176),.032)
    for s in SIDES:
        y = 1.371+s*.281
        with frame((0,y,.181),(0,0,-s*.021)):
            # Ema shoulders and two through-pins. Symbols can be read from a distance.
            outline = [(-1.045,-.227),(1.045,-.227),(1.045,.105),
                       (.876,.236),(-.876,.236),(-1.045,.105)]
            panel(q,DARK,outline,-.019,.142,.027)
            panel(q,HONEY if s>0 else OAK,[(x*.982,h*.936) for x,h in outline],.05,.04,.01)
            for i in SIDES:
                pin(q,(i*.909,-.116,.072),.031)
                block(q,TEAK,(i*.84,.116,.074),(.151,.014,.009),.002)
                for k in range(2):
                    tube(q,CREAM if k else RED,[(i*.795+.034*k,.17,.088),
                         (i*.795+.034*k,.256,.013),(i*.795+.034*k,.248,-.112)],
                         .016,6)
            with frame(rot=(0,0,0 if s>0 else pi)):
                panel(q,JADE if s>0 else RED,
                      [(-.386,-.153),(.526,-.153),(.754,0),(.526,.153),(-.386,.153),(-.29,0)],
                      .075,.017,.005)
                panel(q,PEARL,[(-.194,-.037),(.36,-.037),(.311,-.109),(.574,0),
                               (.311,.109),(.36,.037),(-.194,.037)],.089,.015)
            with frame((-.602*s,0,.08)):
                oval(q,INDIGO,ZERO,(.182,.18,.018),n=18,m=4)
                if s>0:
                    oval(q,SCARLET,(.048,.061,.018),(.068,.068,.011),n=12,m=4)
                    panel(q,MINT,[(-.149,-.079),(-.043,.093),(.017,.004),(.073,.05),(.152,-.079)],.029,.008)
                    panel(q,PEARL,[(-.103,0),(-.043,.093),(.018,0),(-.04,.026)],.036,.008)
                else:
                    panel(q,CREAM,[(-.115,-.034),(.116,-.034),(.063,-.096),(-.06,-.096)],.027,.012)
                    panel(q,CORAL,[(-.104,-.012),(.006,.127),(.006,-.012)],.027,.012)
                    panel(q,PEARL,[(.025,-.012),(.025,.087),(.106,-.012)],.027,.012)


def seascape(q):
    # Small cut-paper washes on the artist's sheet, from sky to foreground.
    panel(q,['ffdfac','ffdfac','73d4ef','73d4ef']*2,
          [(-.62,-.394),(.62,-.394),(.62,.395),(-.62,.395)],.005,.012)
    oval(q,'ff9652',(.303,.168,.014),(.141,.14,.01),n=22,m=4)
    for x,y,w in ((-.427,.257,.148),(-.294,.288,.087),(.427,.128,.125),(.469,.16,.059)):
        oval(q,CREAM,(x,y,.027),(w,.015,.005),n=8,m=4)
    panel(q,'75b5bd',[(-.62,-.121),(-.62,.012),(-.45,.081),(-.278,.224),
                      (-.087,.085),(.018,.096),(.26,-.121)],.028,.009)
    panel(q,PEARL,[(-.399,.122),(-.278,.224),(-.11,.103),(-.208,.133),
                   (-.23,.107),(-.305,.148),(-.351,.116)],.036,.006)
    panel(q,'419497',[(-.62,-.119),(-.62,.064),(-.548,.087),(-.378,.017),
                      (-.286,.054),(-.151,.016),(.072,-.119)],.04,.008)
    panel(q,['2589ac','2589ac','7eefdb','7eefdb']*2,
          [(-.62,-.394),(.62,-.394),(.62,-.064),(-.62,-.064)],.045,.008)
    panel(q,JADE,[(.234,-.094),(.429,.011),(.522,-.007),(.62,.07),(.62,-.094)],.05,.006)
    for i,(x,y,w) in enumerate(((.295,-.099,.144),(.263,-.142,.083),(.348,-.192,.09),
                                 (.29,-.247,.056),(.47,-.319,.074),(-.293,-.13,.151),
                                 (-.325,-.225,.081),(-.031,-.34,.168),(.525,-.151,.067))):
        oval(q,YOLK if i<4 else MINT,(x,y,.054),(w,.009,.005),n=8,m=4)
    # One little red-sailed skiff and its wake.
    panel(q,INDIGO,[(-.182,-.236),(.153,-.236),(.097,-.287),(-.132,-.287)],.062,.006)
    panel(q,SCARLET,[(-.153,-.209),(-.028,-.016),(-.036,-.209)],.062,.006)
    panel(q,PEARL,[(-.012,-.209),(-.012,-.059),(.115,-.209)],.062,.006)
    oval(q,CREAM,(-.105,-.29,.065),(.191,.008,.005),n=8,m=4)
    for x,y,k in ((.031,.213,1),(.142,.287,.64)):
        tube(q,INDIGO,[(x+u*k,y+v*k,.035) for u,v in
             ((-.084,.027),(-.027,.03),(0,0),(.028,.03),(.076,.043))],
             [.003,.011,.01,.011,.003],5,True)
    block(q,RED,(.632,-.4,.018),(.054,.058,.009),.002)
    block(q,PEARL,(.63,-.397,.023),(.027,.011,.005),.001)


def easel():
    q = joint('SketchEasel')
    for s in SIDES:
        timber(q,OAK,(s*.562,.015,.153),(s*.026,1.968,-.104),.111,.116)
        timber(q,DARK,(s*.562,.012,.153),(s*.532,.126,.138),.123,.122)
        pin(q,(s*.417,.538,.146),.032)
    timber(q,TEAK,(0,.017,-.726),(0,1.822,-.114),.113)
    block(q,TEAK,(0,.516,.075),(.92,.093,.089))
    block(q,DARK,(0,1.795,-.096),(.32,.096,.234))
    for s in SIDES:
        tube(q,HONEY,[(s*.406,.527,.062),(s*.216,.443,-.25),(0,.532,-.545)],.012,6)
    with frame((0,1.292,.061),(-.136,0,0)):
        block(q,DARK,ZERO,(1.482,1.034,.103),.026)
        block(q,MAPLE,(0,0,.054),(1.445,1.014,.036))
        block(q,PEARL,(0,0,.077),(1.369,.938,.018),.004)
        with frame((0,0,.088)):
            seascape(q)
        for s in SIDES:
            block(q,'f6d799',(s*.587,.448,.109),(.163,.052,.009),.002,(0,0,-.17*s))
        block(q,OAK,(0,.55,.039),(.263,.124,.213))
        block(q,INDIGO,(0,.494,.157),(.195,.103,.045))
        pin(q,(0,.51,.178),.028)
        block(q,HONEY,(0,-.571,.107),(1.526,.091,.33))
        block(q,TEAK,(0,-.547,.265),(1.536,.101,.058))
        block(q,TEAK,(0,-.453,.206),(.616,.042,.042),.009)
        block(q,CREAM,(.27,-.453,.207),(.139,.043,.045),.005)
    # The palette has a real thumb hole, offset towards the artist's hand.
    block(q,OAK,(.882,.686,.317),(.663,.069,.608))
    timber(q,TEAK,(.413,.474,.094),(.977,.672,.226),.065)
    with frame((.895,.817,.462),(.396,0,0)):
        profile = [(.053,-.021),(.276,-.021),(.287,-.012),(.287,.011),(.275,.023),(.053,.023)]
        rings = []
        for a in angles(32):
            rings.append([((-.118 if r<.1 else 0)+r*cos(a),h,r*sin(a)) for r,h in profile])
        loft(q,MAPLE,rings,closed=True)
        for i,paint in enumerate((RED,SCARLET,'ffdb42',LEAF,SEA,'4169b5','974789')):
            t = (i-3)*.733
            oval(q,paint,(.212*cos(t),.033,.212*sin(t)),(.044,.023,.052),(0,-t,0),9,4)
    # Glazed water cup, with a paint-loaded brush visible over the mixing board.
    with frame((.954,.719,.139)):
        lathe(q,[INDIGO,BLUE,JADE,SEA,INDIGO],ZERO,
              [(0,.078),(.033,.093),(.183,.085),(.212,.095),(.217,.077)],14)
        collar(q,MAPLE,(0,.208,0),.09,.012,14)
        with frame((.02,.263,0),(-.06,0,-.316)):
            lathe(q,RED,ZERO,[(-.246,.012),(-.176,.018),(.128,.022)],9)
            lathe(q,GOLD,ZERO,[(.126,.025),(.198,.024)],9)
            lathe(q,[DARK,TEAK,SEA,JADE],ZERO,[(.195,.023),(.231,.041),(.278,.031),(.339,.003)],9,'soft')


def temple_beam(q, span, height):
    # Cambered cap carried by a through-tenon lintel.
    block(q,TEAK,(0,height-.167,0),(span-.107,.172,.244))
    for c,h,w,d in ((RED,.088,.045,.304),(INDIGO,.043,.075,.34)):
        loft(q,c,[[(span*.5*t,height-h-.047*(1-t**4)+a*w/2,b*d/2)
                 for a,b in ((-1,-1),(-1,1),(1,1),(1,-1))]
                  for t in (i/7 for i in range(-7,8))],.012)
    for s in SIDES:
        block(q,BRASS,(s*(span/2-.095),height-.175,0),(.059,.185,.255),.009)


def pillar(q, x, h, d):
    block(q,TEAK,(x,h/2,0),(d,h,d),.022)
    block(q,OAK,(x,h*.482,d*.49),(d*.69,h*.746,.027),.008)
    block(q,INDIGO,(x,.154,0),(d+.063,.308,d+.068),.021)
    block(q,DARK,(x,.045,0),(d+.119,.09,d+.124),.014)
    for y in (.299,h-.29,h-.38):
        block(q,BRASS if y<1 else RED,(x,y,0),(d+.039,.056,d+.047),.011)
    pin(q,(x,.203,d/2+.034),.03)
    block(q,MAPLE,(x,h-.13,0),(d+.172,.087,d+.106))
    pin(q,(x,h+.038,.126),.041)


def bronze(q, p, scale, hue):
    # Continuous inner wall, turned lip, dark bore and a closed crown.
    with frame(p,scale=scale):
        loop(q,BRASS,(0,-.076,0),.071,.085,.024,16)
        lathe(q,[DARK,'5e452e','654134','97502a',BRASS,GOLD,GOLD,'df8d32',hue,
                 hue,'af6535','cd813c',BRASS,'f4ae3e',GOLD],ZERO,
              [(-.215,.045),(-.27,.186),(-.39,.236),(-.631,.272),
               (-.716,.351),(-.733,.364),(-.726,.38),(-.704,.38),(-.624,.332),
               (-.55,.303),(-.351,.284),(-.258,.249),(-.191,.18),
               (-.166,.083),(-.118,.077)],24)
        for h,r,w,c in ((-.686,.363,.024,GOLD),(-.625,.33,.014,BRASS),
                         (-.528,.3,.014,GOLD),(-.341,.28,.012,BRASS),(-.208,.18,.017,GOLD)):
            collar(q,c,(0,h,0),r,w,16)
        # Cast bosses on the upper register and raised pendants below.
        for i,a in enumerate(angles(12)):
            with frame(rot=(0,a,0)):
                oval(q,MAPLE,(0,-.304,.269),(.024,.022,.018),n=6,m=4)
                if i%2:
                    panel(q,GOLD,[(-.039,-.431),(0,-.37),(.039,-.431),(0,-.495)],.291,.026,.005)
                else:
                    oval(q,BRASS,(0,-.433,.287),(.079,.081,.023),n=10,m=4)
                    oval(q,hue,(0,-.433,.304),(.056,.057,.019),n=8,m=4)
                    bead(q,GOLD,(0,-.433,.321),.026)
        tube(q,DARK,[(0,-.235,0),(0,-.852,0)],.021)
        oval(q,[BRASS,GOLD,YOLK],(0,-.771,0),(.084,.122,.084),n=10,m=6)


def dock_bell():
    q = joint('DockBell')
    pillar(q,-.431,2.418,.186)
    temple_beam(q,1.433,2.652)
    timber(q,OAK,(-.431,2.06,0),(-.074,2.427,0),.111,.143)
    for i in range(3):
        block(q,CREAM,(-.431,.805+i*.06,0),(.228,.049,.228),.013)
    bronze(q,(.209,2.422,0),1.146,'307468')
    # Suspended wooden striker with a red and white twisted cord.
    for j,c in enumerate((SCARLET,CREAM)):
        tube(q,c,[(.209+.023*cos(t),1.503-.592*i/36,.023*sin(t))
                for i in range(37) for t in (i*pi/4+j*pi,)],.021,6)
    with frame((.199,.864,0),(.03,0,-.207)):
        with frame(rot=(0,0,-pi/2)):
            lathe(q,[DARK,TEAK,HONEY,OAK,TEAK,DARK],ZERO,
                  [(-.344,.047),(-.32,.087),(-.283,.092),(.199,.09),(.219,.122),(.357,.11)],12)
            for t in (-.264,-.034,.024,.262):
                collar(q,RED if t<.2 else BRASS,(0,t,0),.092 if t<.2 else .114,.022,12)
        bead(q,SCARLET,(0,.108,0),.057)
        tube(q,RED,[(0,0,0),(.013,-.213,.057)],.026)
        lathe(q,[RED,SCARLET,RED,GOLD],(.012,-.242,.056),
              [(-.116,.074),(-.018,.04),(.026,.047),(.068,.032)],10)


def tanzaku(q, p, s, paint, swing):
    with frame(p, (0,0,swing), s):
        tube(q,RED,[(0,0,0),(0,-.157,0)],.014)
        bead(q,GOLD,(0,-.157,0),.04)
        rings = []
        for i in range(9):
            t = i/8
            rings.append([(.044*t*t+x, -.16-.694*t, z+.059*sin(5*t)+x*t*.38)
                          for x,z in ((-.117,-.012),(.117,-.012),(.117,.012),(-.117,.012))])
        loft(q,[BRASS,paint,paint,paint,paint,paint,paint,CREAM,paint],rings)
        with frame((.01,-.436,.073),(.154,-.14,0)):
            plum(q,ZERO,.091,CREAM,GOLD)
        for i in range(2):
            tube(q,CREAM,[(x,-.64-.032*i,-.003+.29*x) for x in (-.041,.097)],.008,5)


def chime_stand():
    q = joint('ChimeStand')
    temple_beam(q,3.5,3.354)
    for s in SIDES:
        pillar(q,1.33*s,3.12,.217)
        block(q,DARK,(1.33*s,.071,0),(.335,.142,.77),.026)
        for j in SIDES:
            timber(q,TEAK,(1.33*s,.134,j*.293),(1.33*s,.537,0),.088)
        timber(q,OAK,(1.33*s,2.672,0),(.993*s,3.115,0),.136,.133)
    for x,y,scale,c,paint,tilt in ((-.808,2.89,.83,'26736c',JADE,.119),
                                   (0,3.023,1.21,'88482c',SCARLET,-.084),
                                   (.818,2.8,.692,'34655a',BLUE,.211)):
        tube(q,DARK,[(x,3.159,0),(x,y-.055,0)],.022)
        block(q,RED,(x,3.176,0),(.069,.195,.27))
        bead(q,GOLD,(x,y,0),.038)
        bronze(q,(x,y,0),scale,c)
        tanzaku(q,(x,y-.847*scale,0),scale,paint,tilt)


def pinwheel():
    root = joint('PinwheelFlower')
    q = joint('PinwheelStem',root)
    tube(q,['196c51',JADE,LEAF,'79c33e',LIME,LIME],
         [(.008,0,0),(-.008,.073,0),(-.154,.365,-.044),
          (-.054,.69,-.023),(0,.88,0),(0,1.126,0)],
         [.097,.089,.071,.067,.092,.085],10,True)
    for i,a in enumerate(angles(5)):
        leaf(q,(-.042,.098,0),(.86+(i%2)*.224,a,0),.484-.05*(i%2),.153,.122)
    leaf(q,(-.093,.383,0),(.13,.27,1.038),.51,.16,-.145)
    leaf(q,(-.106,.519,0),(-.28,.07,-.958),.475,.144,.127)
    lathe(q,[JADE,LEAF,LIME,LEAF],(0,.88,0),
          [(-.129,.069),(-.012,.19),(.059,.231),(.135,.128)],14,'soft')
    oval(q,['ed7317','ff9d16',GOLD,'ffe76b',YOLK],(0,1.135,0),(.256,.257,.256),n=18,m=10)
    for i,a in enumerate(angles(10)):
        with frame((0,1.135,0),(0,a,0)):
            bead(q,YOLK if i%2 else MAPLE,(0,.078,.233),.043)
    # One hinged blade only. Spin copies about Y; pitch each copy about local X.
    q = joint('PinwheelPetal',root,(0,.88,0))
    rings, colors = [], []
    for x,y,z,w,h in ((0,-.027,.068,.045,.023),(-.018,.073,.149,.088,.044),
                      (-.066,.234,.285,.15,.062),(-.061,.431,.374,.209,.087),
                      (.032,.622,.378,.19,.079),(.154,.736,.322,.113,.046),
                      (.216,.75,.283,.019,.012)):
        rings.append([(x+w*cos(a),y-.032*cos(a)*w/.2,z+h*sin(a)+w*.29*cos(a))
                      for a in angles(8)])
        colors.extend([('57dec0' if y>.1 else '1cac90') if i in (0,1,7)
                       else ('fffde1' if y>.2 else 'acffda') for i in range(8)])
    loft(q,colors,rings,'soft')
    tube(q,PEARL,[(-.04,.113,.229),(-.079,.271,.368),(-.053,.45,.454),
                  (.032,.582,.459),(.131,.694,.402)],[.007,.017,.015,.012,.004],6,True)


def puff():
    q = joint('PuffFruit')
    # An airy seed head over a luminous berry. The equator stays visible
    # through a whole turn, including when the player sees the pickup edge-on.
    oval(q,['ef7315','ff9711','ffc318','ffdc38','fff396'],ZERO,
         (.282,.295,.276),n=20,m=12,mat='PigmentGlow')
    oval(q,'fff8a9',(-.102,.112,.232),(.052,.076,.016),(.0,-.31,-.38),10,6)
    bead(q,PEARL,(-.028,.173,.217),.022)
    for i in range(26):
        a = i*pi*(3-sqrt(5))+.13
        pitch = math.acos(1-(i+.33)*1.19/26)
        radius = .346+.016*cos(7.1*i)
        with frame(rot=(pitch,a,0)):
            with frame((0,radius,0),(0,i*.977,.171*sin(i)),.91+.111*cos(5.2*i)):
                tube(q,YOLK,[(0,-.131,0),(0,.003,0)],[.009,.014],5)
                oval(q,['ffd986',CREAM,PEARL],ZERO,(.09,.076,.088),n=8,m=6)
                for s in SIDES:
                    oval(q,PEARL if s==1 else 'fff8dd',(s*.055,.018,s*.02),
                         (.052,.06,.052),(0,0,-.54*s),7,4)
                if i%3==1:
                    tube(q,CREAM,[(0,.042,0),(.025,.112,0)],.005,5)
                    oval(q,PEARL,(.026,.111,0),(.024,.018,.023),n=7,m=4)
    for i,a in enumerate(angles(6)):
        leaf(q,(0,-.317,0),(1.21,a+.16,0),.359-.036*(i%2),.138,-.103,(JADE,LEAF,LIME))
    tube(q,LEAF,[(0,-.293,0),(.011,-.361,.003),(-.037,-.428,0)],[.06,.042,.015],8,True)


def silver():
    q = joint('SilverPlume')
    tube(q,[JADE,'1e916e','49bf91','82e2a7','c2ffc5','74dfa1','6ecdae'],
         [(-.106,-.364,0),(-.138,-.194,0),(-.147,.126,0),
          (-.078,.344,0),(.122,.392,0),(.295,.35,0),(.322,.208,0)],
         [.024,.023,.02,.017,.014,.012,.009],8,True)
    for i,(x,y,z,angle,sz) in enumerate(((-.118,.153,.067,0,1.06),
                                          (.104,.264,-.023,.046,.944),(.32,.223,0,-.19,.782))):
        if i<2:
            anchor = (-.113,.228,0) if i==0 else (.023,.354,0)
            tube(q,LEAF,[anchor,(x+.025,y+.073,z*.52),
                         (x+.021,y+.039,z),(x,y-.012,z)],[.012,.011,.009,.011],7,True)
        with frame((x,y,z),(-.16,0,angle),sz):
            # Scalloped, recurved tips. The underside returns up inside the bloom.
            prof = [(0,.018,0),(-.023,.061,0),(-.079,.097,0),(-.143,.091,.007),
                    (-.183,.083,.015),(-.197,.132,.026),(-.218,.128,.03),
                    (-.201,.089,.02),(-.155,.066,.008),(-.071,.07,0),(-.03,.019,0)]
            rings = [[((r+w*.42*cos(5*a))*sin(a),h+w*cos(5*a),(r+w*.42*cos(5*a))*cos(a))
                      for a in angles(20)] for h,r,w in prof]
            loft(q,['56bebc','a2eddf','efffff','ffffff','cbfbff','99efef',
                    PEARL,'c1f6ff','71cacc','54abae','447a91'],rings,'soft')
            for a in angles(5):
                with frame(rot=(0,a,0)):
                    oval(q,MINT,(0,-.019,.043),(.021,.05,.013),(-.903,0,0),7,4)
            for s in (-1,0,1):
                end = (s*.042,-.235-.029*(1-abs(s)),.008)
                tube(q,YOLK,[(0,-.081,0),end],.006,5)
                bead(q,GOLD,end,.019)
    for a,b,l,w,c in ((.31,.61,.446,.092,.062),(-.38,-1.049,.47,.087,.11),
                      (.5,-.487,.334,.084,.077),(-.21,.944,.279,.058,.087)):
        leaf(q,(-.108,-.358,0),(a,0,b),l,w,c,('117263','39b89a','a3f4c8'))


def pinecone():
    q = joint('AmberPinecone')
    lathe(q,[DARK,TEAK,OAK,HONEY,MAPLE],ZERO,
          [(-.163,.018),(-.124,.075),(-.016,.093),(.104,.051),(.168,.012)],12,'soft')
    lathe(q,[TEAK,DARK,OAK],ZERO,[(-.194,.027),(-.168,.036),(-.134,.023)],9)
    # Golden-angle phyllotaxis. Each scale is a cupped shield, dark
    # where it disappears under the next whorl, translucent honey at its tip.
    for i in range(42):
        t = i/41
        h = -.12+.263*t
        r = .033+.082*sin(pi*(.237+.733*t))**.79
        w = .019+.04*sin(pi*(.206+.76*t))**.82
        lift = .042+.019*sin(pi*t)
        with frame((0,h,0),(0,i*pi*(3-sqrt(5)),0)):
            rings = []
            for a,b,d,f in ((-.8,.559,.27,.009),(-.343,.802,.737,.017),
                            (.236,.96,.915,.021),(.611,1.057,.785,.016),
                            (.846,1.119,.471,.011),(.973,1.148,.087,.003)):
                rings.append([(w*d*cos(v),lift*a-.007*d*abs(cos(v)),r*b+f*sin(v))
                              for v in angles(8)])
            tone = int(t*3.99)
            loft(q,[[DARK,TEAK,'c75d14','e37e1c','fda027','ffb638'],
                    [TEAK,'ae4814','ed8211','ffac1b','ffc441','ffda57'],
                    ['aa4e17','d66314','fa9616','ffc032','ffd452','ffe176'],
                    ['b75c18','e27e18','ffad24','ffda54','ffea7a','fff196']][tone],rings)


def glass():
    q = joint('SeaGlass')
    # Tumbled shard with uneven crown, broad triangular facets and softened girdle.
    outline = [(-.174,-.073),(-.109,-.188),(.018,-.215),(.156,-.119),
               (.18,.016),(.071,.191),(-.038,.211),(-.146,.113)]
    pts = [(x,y,z) for (x,y),z in zip(outline,(-.01,.002,.018,-.016,.017,.0,.014,-.014))]
    pts += [(-.071,-.056,.086),(.06,-.085,.09),(.072,.058,.073),(-.036,.141,.066),
            (-.088,.041,-.089),(-.02,-.119,-.073),(.084,-.011,-.096),(.014,.119,-.073)]
    faces = [(0,1,8),(1,2,9),(1,9,8),(2,3,9),(3,4,9),(4,10,9),(4,5,10),
             (5,11,10),(5,6,11),(6,7,11),(7,8,11),(7,0,8),(8,9,10),(10,11,8),
             (0,1,13),(0,13,12),(0,12,7),(1,2,13),(2,3,13),(3,14,13),(3,4,14),
             (4,5,15),(4,15,14),(5,6,15),(6,7,12),(6,12,15),(12,13,14),(14,15,12)]
    cage(q,['40f7d6','21cca9','098fa8','1abdd3','52f4e2','b4ffed','e4ffff','6fffe0',
            '24d7db','13afd0','5cfbfc','d5ffef','1ccec6','118698','18afcb','95ffef'],
         pts,faces,.016,'Glass')
    # Align both specular flecks with the broad upper-left polished face.
    a,b,c = (V(pts[i]) for i in (7,8,11))
    normal = (b-a).cross(c-a).normalized()
    tangent = (c-b+(c-a)*.398).normalized()
    rot = Matrix((tangent.cross(normal),tangent,normal)).transposed().to_euler()
    for u,v,w in ((.29,.247,.032),(.329,.493,.011)):
        center = u*a+v*b+(1-u-v)*c + normal*.0008
        oval(q,'edffff',center,(w*.286,w,.0027),rot,8,4)


def chest():
    q = joint('TreasureChest')
    block(q,DARK,(0,.315,0),(1.422,.531,.871),.033)
    for s in SIDES:
        for k in SIDES:
            block(q,TEAK,(s*.558,.05,k*.332),(.239,.1,.208),.021)
        for i in range(3):
            y = .187+i*.142
            block(q,(TEAK,'b25423',OAK)[i],(0,y,.431*s),(1.429,.136,.058),.014)
            block(q,OAK,(s*.711,y,0),(.048,.132,.849),.013)
        for x in (-.683,.683):
            block(q,BRASS,(x,.159,s*.427),(.137,.159,.107))
            pin(q,(x,.17,s*.485),.025)
        for x in (-.419,.419):
            block(q,GOLD,(x,.338,s*.453),(.112,.475,.063))
            for y in (.218,.439):
                pin(q,(x,y,s*.485),.025)
    for y,h,c in ((.098,.085,BRASS),(.535,.052,BRASS),(.592,.046,GOLD)):
        block(q,c,(0,y,0),(1.495,h,.972),.014)
    # Barrel-vault lid. All staves and hoops follow the same elliptical section.
    def vault(c,x,w,a,b,r,depth,count,rounding):
        rings = []
        for k in range(count+1):
            t = a+(b-a)*k/count
            rings.append([(x+u*w/2,.594+(.397*r+v*depth)*sin(t),(.46*r+v*depth)*cos(t))
                          for u,v in ((-1,0),(1,0),(1,-1),(-1,-1))])
        loft(q,c,rings,rounding)
    for s in SIDES:
        with frame((s*.69,.594,0),(0,pi/2,0)):
            panel(q,TEAK,[(.449*cos(i*pi/20),.382*sin(i*pi/20)) for i in range(21)],0,.063,.009)
            panel(q,OAK,[(.357*cos(i*pi/16),.282*sin(i*pi/16)+.027) for i in range(17)],
                  s*.034,.029,.008)
            with frame((0,-.187,s*.062)):
                loop(q,BRASS,(0,-.03,0),.124,.103,.024)
                block(q,BRASS,(0,.061,0),(.297,.076,.058))
    for i in range(9):
        vault(('b15025',OAK,'db7933')[i%3],0,1.387,(i+.016)*pi/9,
              (i+.984)*pi/9,1,.063,3,.009)
    vault(DARK,0,1.388,0,pi,.925,.036,22,.004)
    for s in SIDES:
        vault(BRASS,s*.694,.086,0,pi,1.033,.058,24,.009)
        vault(GOLD,s*.419,.113,0,pi,1.056,.041,24,.009)
        for t in (.33,.969,1.57,2.172,2.811):
            bead(q,BRASS,(s*.419,.594+.418*sin(t),.487*cos(t)),.029)
    # Vermilion cord across the seam and a brass escutcheon with a keyhole.
    for s in SIDES:
        for i in range(2):
            tube(q,RED if not i else SCARLET,[(s*x,y+.028*i,.497) for x,y in
                 ((.73,.514),(.528,.488),(.345,.448),(.223,.469),(.107,.532))],.018,7,True)
        with frame((s*.113,.54,.509),(0,0,s*.546)):
            loop(q,SCARLET,(s*.083,0,0),.094,.053,.018,16)
        tube(q,RED,[(s*.127,.529,.512),(s*.232,.447,.543),(s*.191,.26,.52)],.017)
        lathe(q,[RED,SCARLET,GOLD,GOLD],(s*.192,.257,.521),
              [(-.112,.047),(-.019,.027),(0,.033),(.027,.026)],8)
    for s in SIDES:
        with frame((0,.531,.509*s),(0,0 if s>0 else pi,0)):
            panel(q,BRASS,[(-.116,.142),(0,.195),(.116,.142),(.132,-.073),
                           (0,-.184),(-.132,-.073)],0,.062,.012)
            block(q,GOLD,(0,.087,.032),(.226,.053,.052))
            oval(q,GOLD,(0,-.039,.043),(.099,.104,.025),n=14,m=6)
            oval(q,INK,(0,-.011,.067),(.036,.036,.009),n=10,m=4)
            panel(q,INK,[(-.032,-.096),(0,-.011),(.032,-.096)],.068,.008)


def paddle():
    q = joint('HagoitaPaddle')
    lathe(q,[TEAK,OAK,HONEY,TEAK],ZERO,[(-.087,.054),(-.054,.069),(.282,.059),(.364,.073)],12)
    for i in range(6):
        collar(q,RED if i%2 else SCARLET,(0,-.019+.049*i,0),.058,.012,12)
    collar(q,GOLD,(0,.257,0),.063,.015,12)
    shape = [(-.079,.271),(.079,.271),(.165,.34),(.265,.974),(.231,1.049),
             (-.231,1.049),(-.265,.974),(-.165,.34)]
    panel(q,HONEY,shape,0,.094,.022)
    for s in SIDES:
        with frame(rot=(0,0 if s>0 else pi,0)):
            panel(q,RED,[(x*.95,.646+(y-.646)*.967) for x,y in shape],.048,.013,.004)
            panel(q,INDIGO,[(-.128,.37),(.128,.37),(.224,.966),(-.224,.966)],.056,.008)
            oval(q,'ff9e41',(.044,.77,.064),(.135,.135,.009),n=20,m=4)
            # Two overlapping seigaiha rows; the front and reverse are both lacquered.
            for y,xs,r in ((.562,(-.083,.083),.088),(.47,(0,),.134)):
                for x in xs:
                    panel(q,JADE,[(x+r*cos(i*pi/12),y+r*sin(i*pi/12)) for i in range(13)],
                          .074 if y>.5 else .09,.009)
                    for j in (1,2):
                        t = r*(.43*j)
                        tube(q,MINT if j==1 else CREAM,
                             [(x+t*cos(a*pi/12),y+t*sin(a*pi/12),.082 if y>.5 else .098)
                              for a in range(13)],.009,5)
            panel(q,JADE,[(-.14,.458),(.14,.458),(.129,.376),(-.129,.376)],.067,.01)
            tube(q,MAPLE,[(-.199,.688,.078),(-.118,.768,.078),(-.076,.93,.078)],.011)
            plum(q,(-.091,.78,.091),.092,SCARLET)
            plum(q,(-.067,.902,.085),.047,CREAM,RED)
            plum(q,(.121,.656,.089),.054,PEARL,RED)
            for i in range(-2,3):
                pin(q,(i*.083,.996,.057),.013)


def shuttle():
    q = joint('Shuttlecock')
    oval(q,['9c151b','e2241b','ff4825','ff9364'],ZERO,(.173,.179,.173),n=18,m=10)
    oval(q,PEARL,(-.058,.037,.157),(.021,.034,.01),(-.13,-.291,-.4),8,4)
    collar(q,GOLD,(0,.129,0),.112,.017)
    collar(q,RED,(0,.153,0),.099,.015)
    for i,a in enumerate(angles(6)):
        with frame((0,.104,0),(0,a,0)):
            rings = []
            for y,z,w,h in ((.022,.046,.013,.009),(.132,.095,.067,.023),
                             (.273,.168,.106,.031),(.383,.224,.068,.024),(.431,.247,.009,.006)):
                rings.append([(w*cos(v)+.121*y,y,z+h*sin(v)+.207*w*cos(v)) for v in angles(8)])
            loft(q,[BRASS,GOLD if i%2 else 'ffdb6e',YOLK if i%2 else CREAM,PEARL,PEARL],
                 rings,'soft')
            tube(q,CREAM,[(.003,.037,.063),(.016,.157,.135),(.033,.283,.203),
                          (.049,.386,.244)],[.009,.008,.006,.0015],5,True)


def shide(q,p,roll,s):
    with frame(p,(0,0,roll),s):
        for i,c in enumerate((RED,PEARL)):
            with frame((.041*i,0,-.022*i),(0,0,.14*i)):
                # A folded zigzag with alternating faces set forward in Z.
                path = [(0,0),(.018,-.084),(-.029,-.083),(-.005,-.17),(-.056,-.168),(-.021,-.269)]
                outline = [(x-.022,y) for x,y in path]+[(x+.022,y) for x,y in reversed(path)]
                panel(q,c,outline,0,.01,.002)
        bead(q,GOLD,(.018,0,.001),.031)


def breeze():
    q = joint('BreezeRing')
    # The two bamboo centrelines straddle the gameplay radius; +Z is the flight axis.
    for r,c,w in ((.964,JADE,.031),(1.036,'7fbd51',.031),(1.,YOLK,.012)):
        loop(q,c,ZERO,r,r,w,80,8)
    for k in SIDES:
        tube(q,'e0ba59' if k>0 else MINT,
             [((1+k*.055*cos(12*a))*cos(a),(1+k*.055*cos(12*a))*sin(a),
               k*.037*sin(12*a)) for a in angles(144)],.009,5,closed=True)
    for i,a in enumerate(angles(24)):
        with frame(rot=(0,0,a)):
            for x in (-.015,.015):
                loop_radius = .071
                tube(q,TEAK if i%3 else RED,
                     [(x+.012*cos(t),1+loop_radius*cos(t),.038*sin(t)) for t in angles(10)],
                     .009,5,closed=True)
            if i%4:
                continue
            # Six miniature spirals around the rim, with folded, swept sails.
            with frame((0,1.073,.049),(0,0,a*.5)):
                for j,t in enumerate(angles(4)):
                    with frame(rot=(0,0,t)):
                        rings = []
                        for x,y,z,w,h in ((0,0,0,.014,.009),(-.028,.043,.013,.033,.016),
                                          (-.013,.091,.023,.051,.021),(.033,.134,.01,.043,.016),
                                          (.064,.143,-.008,.009,.006)):
                            rings.append([(x+w*cos(v),y,z+h*sin(v)+w*.38*cos(v)) for v in angles(6)])
                        loft(q,([RED,RED,SCARLET,CORAL,GOLD] if (i//4+j)%2 else
                                [SEA,MINT,PEARL,CREAM,PEARL]),rings)
                bead(q,GOLD,(0,0,.029),.04)
                bead(q,RED,(0,0,.061),.018)
    for s in SIDES:
        shide(q,(s*1.033,-.056,.021),s*.24,1.01)
        shide(q,(s*.748,-.728,.022),s*.326,.89)


def materials():
    for name in ('Pigment','Glass','PigmentGlow'):
        mat = bpy.data.materials.new(name)
        mat.use_backface_culling = False
        mat.use_nodes = True
        bsdf = mat.node_tree.nodes.get('Principled BSDF')
        bsdf.inputs['Base Color'].default_value = (1,1,1,1)
        bsdf.inputs['Roughness'].default_value = .72
        if name == 'Glass':
            bsdf.inputs['Alpha'].default_value = .55
            bsdf.inputs['Roughness'].default_value = .14
            mat.surface_render_method = 'BLENDED'
        elif name == 'PigmentGlow':
            # Emission in glTF is per material, so isolate just the fruit's heart.
            bsdf.inputs['Emission Color'].default_value = (1,.408,.021,1)
            bsdf.inputs['Emission Strength'].default_value = .57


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


def glass_facets(mesh, colors):
    # Color the bevel support vertices from the largest adjacent plane. This
    # keeps the glTF primary color set on POINT, like the rest of the library.
    attr = mesh.color_attributes['Color']
    areas = [-1.] * len(colors)
    for f in mesh.polygons:
        x,_,y = f.normal
        light = max(0, min(1, .41 + .94*y - .85*x))
        tint = (.4+.6*light, .44+.56*light, .76+.24*light)
        for k in f.vertices:
            if f.area > areas[k]:
                areas[k] = f.area
                attr.data[k].color = tuple(min(1, colors[k][j]*tint[j]+.17*light**4)
                                           for j in range(3))+(1.,)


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
            bev.angle_limit = .42 if mat!='Glass' else .12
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
        if mat=='Glass':
            glass_facets(mesh,colors)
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


def verify(path):
    """Read actual GLB chunks and walk the exported scene, independently of bpy."""
    data = path.read_bytes()
    magic,version,total,size,kind = struct.unpack_from('<4sIIII',data)
    assert (magic,version,total,kind) == (b'glTF',2,len(data),0x4e4f534a)
    doc = json.loads(data[20:20+size])
    length,kind = struct.unpack_from('<II',data,20+size)
    binary = memoryview(data)[28+size:]
    assert kind == 0x004e4942 and len(binary)==length
    nodes = doc['nodes']
    roots = doc['scenes'][doc['scene']]['nodes']
    by_name = {n['name']:i for i,n in enumerate(nodes)}
    assert len(by_name)==len(nodes)
    assert {nodes[i]['name'] for i in roots} == set(MODELS)
    flower = nodes[by_name['PinwheelFlower']]
    assert {nodes[i]['name'] for i in flower['children']} == {'PinwheelStem','PinwheelPetal'}
    assert (V(nodes[by_name['PinwheelPetal']]['translation'])-V((0,.88,0))).length < 1e-5
    mats = {mat['name']:mat for mat in doc['materials']}
    assert set(mats) == {'Pigment','Glass','PigmentGlow'}
    assert mats['Glass']['alphaMode']=='BLEND'
    assert 0 < mats['Glass']['pbrMetallicRoughness']['baseColorFactor'][3] < 1
    assert mats['PigmentGlow']['emissiveFactor'][0] > .5

    def values(index):
        a = doc['accessors'][index]
        view = doc['bufferViews'][a['bufferView']]
        count = {'SCALAR':1,'VEC3':3,'VEC4':4}[a['type']]
        typ = {5121:'B',5123:'H',5125:'I',5126:'f'}[a['componentType']]
        fmt = struct.Struct('<'+typ*count)
        base = view.get('byteOffset',0)+a.get('byteOffset',0)
        stride = view.get('byteStride',fmt.size)
        assert base+(a['count']-1)*stride+fmt.size <= view.get('byteOffset',0)+view['byteLength']
        return [fmt.unpack_from(binary,base+i*stride) for i in range(a['count'])]

    visited = set()
    def walk(i,offset):
        assert i not in visited
        visited.add(i)
        node = nodes[i]
        assert not {'rotation','scale','matrix'}.intersection(node)
        offset = offset+V(node.get('translation',ZERO))
        points, tris = [], 0
        if 'mesh' in node:
            for primitive in doc['meshes'][node['mesh']]['primitives']:
                assert primitive.get('mode',4)==4
                attr = primitive['attributes']
                pos,norm,col = (values(attr[key]) for key in ('POSITION','NORMAL','COLOR_0'))
                m = doc['materials'][primitive['material']]['name']
                assert (m=='Glass') == node['name'].startswith('SeaGlass_Glass')
                assert (m=='PigmentGlow') == node['name'].startswith('PuffFruit_PigmentGlow')
                assert len(pos)==len(norm)==len(col)>2
                if m=='Glass':
                    assert len(set(col))>24 and any(g>2*r and b>2*r for r,g,b,*_ in col)
                elif node['name']!='SeaGlass_Pigment':
                    assert len(set(col))>=4,node['name']
                assert all(math.isfinite(v) for array in (pos,norm,col) for row in array for v in row)
                assert all(abs(V(n).length-1)<.001 for n in norm)
                idx = [a[0] for a in values(primitive['indices'])]
                assert len(idx)%3==0 and set(idx)==set(range(len(pos)))
                # A glTF vertex may be split at a shading seam. Weld only identical
                # positions for the topology check, never nearby independent details.
                verts = [V(v) for v in pos]
                edges,triangles = defaultdict(int),set()
                for j in range(0,len(idx),3):
                    a,b,c = idx[j:j+3]
                    area2 = (verts[b]-verts[a]).cross(verts[c]-verts[a]).length
                    assert area2>1e-12,(node['name'],'degenerate',j,verts[a],verts[b],verts[c])
                    key = tuple(sorted((pos[a],pos[b],pos[c])))
                    assert key not in triangles,(node['name'],'duplicate',key)
                    triangles.add(key)
                    for u,v in ((a,b),(b,c),(c,a)):
                        edges[pos[u],pos[v]] += 1
                assert all(count==1 and edges.get((v,u))==1 for (u,v),count in edges.items()), (
                    node['name'],'unpaired or coincident edge',
                    next(((u,v,k) for (u,v),k in edges.items() if k!=1 or edges.get((v,u))!=1),None))
                tris += len(idx)//3
                points.extend(offset+p for p in verts)
        for child in node.get('children',[]):
            verts,count = walk(child,offset)
            points.extend(verts)
            tris += count
        assert points,node['name']
        return points,tris

    expected = {'Signboard':(1,2.4),'SketchEasel':(1,2),'DockBell':(1,2.65),
                'PinwheelFlower':(1,1.6),'ChimeStand':(1,3.35),'SilverPlume':(1,.75),
                'AmberPinecone':(1,.38),'SeaGlass':(1,.42),'TreasureChest':(0,1.5)}
    total_tris = 0
    for name in MODELS:
        pts,tris = walk(by_name[name],V(ZERO))
        ext = [max(x)-min(x) for x in zip(*pts)]
        total_tris += tris
        print(f'{name:18} {tris:6} triangles    {ext[0]:.3f} x {ext[1]:.3f} x {ext[2]:.3f} m')
        if name in expected:
            axis,target = expected[name]
            assert abs(ext[axis]-target) < .07*target,(name,ext)
        if name=='TreasureChest':
            assert abs(ext[1]-1) < .07
        if name=='ChimeStand':
            assert abs(ext[0]-3.5) < .06
        if name=='PuffFruit':
            assert .425 < max(p.length for p in pts) < .49
        if name=='BreezeRing':
            assert .91 < min(math.hypot(p.x,p.y) for p in pts) < .945
    assert len(visited)==len(nodes)
    print(f'VERIFIED {len(roots)} roots / {len(nodes)} nodes / {len(doc["meshes"])} meshes / '
          f'{total_tris} triangles / {len(data):,} bytes; Y-up, vertex colors, materials, '
          'pivots, dimensions, finite data, unit normals, closed oriented edges, unique nonzero triangles.')


def main():
    for var in ('BLENDER_USER_CONFIG','TEMP','TMP'):
        assert Path(os.environ[var]).resolve()==TEMP_DIR.resolve(), f'Set {var} to {TEMP_DIR}'
    bpy.ops.wm.read_factory_settings(use_empty=True)
    for builder in (signboard,easel,dock_bell,pinwheel,chime_stand,puff,silver,
                    pinecone,glass,chest,paddle,shuttle,breeze):
        builder()
    bake()
    final_path = TARGET
    tmp_path = Path(__file__).resolve().parents[1] / '.blender-tmp' / 'v21_assets' / final_path.name
    tmp_path.parent.mkdir(parents=True, exist_ok=True)
    runpy.run_path(str(Path(__file__).with_name('gouache_atlas.py')))['bake_scene']('props')
    result = bpy.ops.export_scene.gltf(
        filepath=str(tmp_path),export_format='GLB',export_yup=True,
        export_animations=False,export_cameras=False,export_lights=False,
        export_vertex_color='ACTIVE',export_texcoords=True,export_extras=False)
    assert result=={'FINISHED'}
    verify(tmp_path)
    os.replace(tmp_path, final_path)


if __name__=='__main__':
    main()
