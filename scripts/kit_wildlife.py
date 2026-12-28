"""Build the island wildlife kit with Blender 4.5. Game metres, +Y up, +Z forward.

Place the skiff and capybara at the waterline, the gull and koi at their
centres, and the remaining groups on their perch, veranda or quay.
"""
from collections import defaultdict
from functools import lru_cache
from math import cos, sin, pi, tau, copysign
from pathlib import Path

import bmesh
import os
import runpy
import bpy
from mathutils import Euler, Vector


OUT = Path(__file__).resolve().parents[1] / 'public' / 'models' / 'wildlife.glb'
bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene
cages = defaultdict(lambda: ([], [], []))
ink, cocoa, cream, white = '352334', '603327', 'fff1cf', 'fffdf1'
gold, orange, red, rose = 'ffc448', 'f08a35', 'e84429', 'fa9980'
teak, cedar, honey, straw = '85432a', 'c6793c', 'e9a551', 'ffda88'
navy, marine, jade = '214159', '266576', '208979'
sides = (-1, 1)


@lru_cache(None)
def linear(hex_rgb):
    def channel(i):
        value = int(hex_rgb[i:i+2], 16) / 255
        return value / 12.92 if value < .04045 else ((value + .055) / 1.055) ** 2.4
    return (channel(0), channel(2), channel(4), 1.)


def xyz(p):
    return (p[0], -p[2], p[1])


def joint(name, parent=None, pivot=(0, 0, 0)):
    obj = bpy.data.objects.new(name, None)
    scene.collection.objects.link(obj)
    obj.parent = parent
    obj.location = xyz(pivot)
    return obj


def cage(node, color, points, faces, style=None):
    verts, polys, colors = cages[node, style]
    offset = len(verts)
    verts.extend(xyz(p) for p in points)
    polys.extend(tuple(i+offset for i in f) for f in faces)
    if isinstance(color, str):
        colors.extend([linear(color)] * len(points))
    else:
        colors.extend(map(linear, color))
    assert len(colors) == len(verts)


def loft(node, color, rings, style=None, loop=False):
    n, m = len(rings[0]), len(rings)
    faces = []
    for k in range(m if loop else m-1):
        a, b = k*n, (k+1) % m*n
        for i in range(n):
            j = (i+1) % n
            faces.append((a+i, a+j, b+j, b+i))
    if not loop:
        faces.extend((tuple(reversed(range(n))), tuple(range((m-1)*n, m*n))))
    if isinstance(color, (tuple, list)) and len(color) == m:
        color = [c for c in color for _ in range(n)]
    cage(node, color, [p for ring in rings for p in ring], faces, style)


def circle(n):
    return [tau*i/n for i in range(n)]


def oval(node, color, center, radii, roll=0, tilt=0, yaw=0, n=8, power=1, soft=False,
         pattern=None, floor=None):
    # Squared cheeks and backs use a superellipse. Small details need no subdivision.
    rotation = Euler((tilt, yaw, roll)).to_matrix()
    rx, ry, rz = radii
    def signed(t):
        return copysign(abs(t)**power, t)
    def point(a, b):
        h = signed(cos(b))
        return Vector(center) + rotation @ Vector((rx*h*signed(cos(a)), ry*signed(sin(b)), rz*h*signed(sin(a))))
    if soft or pattern:
        rx, ry, rz = rx*1.05, ry*1.035, rz*1.05
        rings = [[point(a, b) for a in circle(n)] for b in (-1.44, -1.05, -.56, 0, .56, 1.05, 1.44)]
        loft(node, color, rings, (pattern, floor) if pattern else 'soft')
    else:
        m = max(3, n//2)
        pts = [point(a, pi*(j/m-.5)) for j in range(1, m) for a in circle(n)]
        last = len(pts)
        pts.extend([point(0, -pi/2), point(0, pi/2)])
        faces = []
        for i in range(n):
            j = (i+1) % n
            faces.extend([(last, i, j), (last+1, last-n+j, last-n+i)])
            for a in range(0, last-n, n):
                faces.append((a+i, a+n+i, a+n+j, a+j))
        cage(node, color, pts, faces)


def box(node, color, center, size, bevel=.015, roll=0, tilt=0, yaw=0):
    rotation = Euler((tilt, yaw, roll)).to_matrix()
    w, h, d = (s/2 for s in size)
    loft(node, color, [[Vector(center)+rotation @ Vector((x*w, y*h, z*d))
                        for x, z in ((-1,-1), (1,-1), (1,1), (-1,1))] for y in sides],
         min(bevel, min(size)*.24))


def tube(node, color, path, radius, n=6, soft=False, loop=False):
    points = list(map(Vector, path))
    axis = Vector((0, 0, 1))
    rings = []
    for i, p in enumerate(points):
        before = points[i-1 if loop else max(0, i-1)]
        after = points[(i+1) % len(points) if loop else min(len(points)-1, i+1)]
        tangent = (after-before).normalized()
        if abs(axis.dot(tangent)) > .985:
            axis = Vector((1, 0, 0)) if abs(tangent.x) < .9 else Vector((0, 1, 0))
        u = tangent.cross(axis).normalized()
        axis = u.cross(tangent).normalized()
        r = radius[i] if isinstance(radius, (list, tuple)) else radius
        rings.append([p+r*(u*cos(a)+axis*sin(a)) for a in circle(n)])
    loft(node, color, rings, 'soft' if soft else None, loop)


def lathe(node, color, p, profile, n=14, soft=False):
    x, y, z = p
    loft(node, color, [[(x+r*cos(a), y+h, z+r*sin(a)) for a in circle(n)]
                       for h, r in profile], 'soft' if soft else None)


def hoop(node, color, p, radius, rope, segments=16, n=4):
    x, y, z = p
    tube(node, color, [(x+radius*cos(a), y, z+radius*sin(a)) for a in circle(segments)],
         rope, n, loop=True)


def eye(node, p, r, side):
    x, y, z = p
    oval(node, ink, p, (r, r*1.09, r))
    oval(node, white, (x+side*r*.43, y+r*.44, z+r*.72), (r*.32,)*3, n=6)


def seagull():
    gull = joint('Seagull')
    oval(gull, white, (0, 0, -.013), (.14, .135, .327), tilt=-.11, n=16)
    oval(gull, white, (0, .074, .258), (.12, .134, .143), n=16)
    # Two mandibles and a vermilion spot at the bill's hooked tip.
    for y, color in ((.041, 'ec812b'), (.069, gold)):
        loft(gull, color, [[(w*cos(a), y+dy+h*sin(a), z) for a in circle(6)]
                           for z, w, h, dy in ((.348,.073,.042,0), (.427,.059,.035,0),
                                                (.516,.031,.023,-.008), (.538,.01,.009,-.024))], 'soft')
    oval(gull, red, (0, .026, .487), (.035,.017,.016))
    for i in range(-2, 3):
        oval(gull, ('c4d5e3' if abs(i) == 2 else white), (.048*i, .004, -.338),
             (.061,.028,.171-.012*abs(i)), tilt=.08, yaw=-.14*i)
    for s, name in ((-1, 'SeagullWingL'), (1, 'SeagullWingR')):
        eye(gull, (s*.093, .095, .329), .024, s)
        oval(gull, orange, (s*.061,-.078,-.253), (.03,.019,.079), tilt=-.18)
        wing = joint(name, gull, (s*.096,.035,.012))
        # Arched elbow, swept wrist and a fan of individually tapered primaries.
        def feather(colors, stations):
            loft(wing, colors, [[(s*x, y+h*sin(a), z+d*cos(a)) for a in circle(6)]
                                for x, y, z, d, h in stations], 'soft')
        feather([white, white, 'f7f8f1', 'd5e4eb', '9ebad0', '526d8c'],
                [(-.05,0,0,.14,.065), (.13,.048,0,.205,.064), (.40,.145,.055,.206,.057),
                 (.59,.156,.073,.17,.044), (.83,.095,-.005,.133,.035), (1.07,-.026,-.118,.027,.012)])
        for i in range(3):
            feather(['c2d6e4','7e9bb9','405879','344968'],
                    [(.61,.128,.034-.053*i,.069,.03), (.79,.108,-.034-.064*i,.092,.038),
                     (.995-.046*i,.035,-.106-.076*i,.064,.024),
                     (1.155-.082*i,-.065+.006*i,-.182-.063*i,.009,.008)])
        for i in range(3):
            oval(wing, ('eef3f5','dce8ef','cddfe9')[i], (s*(.31+.113*i),.105+.017*i,-.097),
                 (.097,.029,.074), roll=s*.12)


def calico():
    cat = joint('CalicoCat')
    milk, ginger, coffee = 'fff4da', 'ed8a36', '593128'
    def coat(x, y, z):
        if ((x-.212)/.163)**2 + ((z+.135)/.18)**2 + .22*sin(27*x+17*z) < 1:
            return coffee
        if ((x+.063)/.152)**2 + ((z+.16)/.166)**2 + .23*cos(25*x-14*z) < 1 or (
                (x-.202)**2 + (z-.13)**2 < .099**2 and y > .093):
            return ginger
        return milk
    # Paint on the limit surface, so the patches stay flush with the coat.
    oval(cat, milk, (.036,.136,-.042), (.31,.166,.225), power=.86, n=16, pattern=coat, floor=.004)
    cx, cy, cz = -.174, .141, .094
    def face(x, y, z):
        return (cx+x*.993-y*.118, cy+x*.118+y*.993, cz+z)
    def mask(x, y, z):
        u, v = x-cx, y-cy
        if u < -.027-.019*sin(16*v) and v > -.006-.27*u+.012*cos(47*u):
            return ginger
        if u > .042 and v > .119-.53*u+.012*sin(47*u):
            return coffee
        return milk
    oval(cat, milk, (cx,cy,cz), (.169,.135,.15), roll=.118, power=.91, n=16, pattern=mask)
    for s, color in ((-1,ginger), (1,coffee)):
        # Rounded triangular ear shell and recessed pink pinna.
        for inset, c in ((False,color), (True,'ff9a91')):
            rings = []
            for h, w, d in ((0,.072,.05), (.037,.061,.044), (.127,.013,.013), (.134,.005,.005)):
                scale = .64 if inset else 1
                rings.append([face(s*(.108+.29*h)+w*cos(a)*scale, .06+h*scale+(.015 if inset else 0),
                                   .001+d*sin(a)*scale+(.023 if inset else 0)) for a in circle(6)])
            loft(cat, c, rings, 'soft')
        tube(cat, ink, [face(s*x, y, z) for x,y,z in
                         ((.034,.009,.144), (.057,-.002,.14), (.082,-.002,.131), (.108,.009,.115))],
             [.002,.006,.006,.002], 6)
        oval(cat, 'ffac8b', face(s*.102,-.021,.116), (.025,.009,.007), yaw=s*.56)
        oval(cat, milk, face(s*.022,-.038,.14), (.036,.024,.017))
        tube(cat, cocoa, [face(s*x,y,z) for x,y,z in
                          ((0,-.035,.157),(.011,-.045,.157),(.024,-.043,.157),(.03,-.038,.155))], .0027, 5)
        for i in range(2):
            tube(cat, '976247', [face(s*.089,-.043-i*.012,.119), face(s*.139,-.036-i*.022,.114),
                                 face(s*.184,-.03-i*.033,.097)], [.002,.002,.0007], 4)
    oval(cat, 'ba6053', face(0,-.028,.156), (.014,.01,.007))
    for x,z in ((-.212,.19), (-.109,.205)):
        oval(cat, milk, (x,.036,z), (.068,.036,.054), n=10)
        for d in (-.013,.013):
            tube(cat, 'e4b98f', [(x+d,.027,z+.052),(x+d,.043,z+.051),(x+d,.051,z+.045)], .0019, 4)
    pivot = Vector((.267,.105,-.068))
    tail = joint('CatTail', cat, pivot)
    sweep = [pivot, (.334,.084,-.015), (.341,.069,.087), (.308,.062,.159), (.259,.061,.201),
             (.211,.06,.232), (.149,.059,.249), (.097,.059,.245), (.049,.065,.223),
             (.028,.078,.185), (.044,.1,.156), (.066,.105,.152)]
    tube(tail, [coffee,coffee,coffee,ginger,ginger,coffee,coffee,ginger,ginger,milk,milk,milk],
         [Vector(p)-pivot for p in sweep], [.048,.057,.059,.062,.061,.061,.059,.059,.056,.052,.034,.008], 8, True)


def capybara():
    capy = joint('OnsenCapybara')
    fur, nose = 'bd7645', '865036'
    oval(capy, 'ad6038', (0,-.048,-.163), (.308,.269,.391), tilt=.08, power=.83, n=14, soft=True)
    oval(capy, fur, (0,.163,.179), (.254,.225,.239), power=.66, n=16, soft=True)
    oval(capy, nose, (0,.105,.392), (.187,.122,.107), power=.78, n=12, soft=True)
    for s in sides:
        oval(capy, '844427', (s*.199,.334,.094), (.057,.073,.045), roll=-s*.48, n=12)
        oval(capy, '512e28', (s*.199,.34,.127), (.037,.044,.02), roll=-s*.48)
        oval(capy, '41272a', (s*.054,.164,.485), (.026,.012,.01), roll=s*.4)
        tube(capy, ink, [(s*x,y,z) for x,y,z in
                         ((.081,.246,.404),(.117,.233,.402),(.139,.231,.397),(.158,.234,.388),(.189,.248,.363))],
             [.003,.01,.011,.01,.003])
        oval(capy, 'ec905d', (s*.2,.19,.367), (.041,.016,.012), yaw=s*.64)
        tube(capy, ink, [(s*x,y,z) for x,y,z in
                         ((0,.113,.496),(0,.081,.495),(.025,.064,.492),(.065,.062,.488),(.092,.079,.485))],
             [.005,.006,.006,.006,.003])
        oval(capy, '925638', (s*.215,-.003,.35), (.065,.042,.081), yaw=s*.3)
        for i in range(3):
            oval(capy, '603b2a', (s*(.191+.024*i),.013,.419-.006*i), (.01,.011,.02), yaw=s*.3, n=6)
        for i in range(3):
            oval(capy, 'd99858', (s*(.07+.044*i),(.224,.214,.195)[i],-.207+.033*i), (.011,.007,.034),
                 tilt=-.12, yaw=-s*.22, n=6)
    # Slightly flattened mikan, dimple, calyx and a folded green leaf.
    lathe(capy, 'ffa018', (0,.434,.163), [(-.063,.029),(-.057,.072),(-.023,.088),
          (.025,.089),(.057,.064),(.066,.033),(.058,.014)], 16)
    oval(capy, 'ffda50', (-.039,.473,.22), (.017,.009,.009), roll=.5)
    oval(capy, '649335', (0,.495,.163), (.022,.007,.022))
    tube(capy, '677532', [(0,.495,.163),(.006,.52,.16)], [.008,.005])
    loft(capy, '56ad39', [[(x,y+.012*r*sin(a),.16+.042*r*cos(a)) for a in circle(6)]
          for x,y,r in ((.003,.507,.13),(.044,.536,1),(.092,.535,.83),(.12,.514,.04))], 'soft')
    tube(capy, 'aad849', [(.004,.511,.16),(.05,.541,.16),(.107,.528,.16)], [.003,.003,.001], 5)


def enaga():
    bird = joint('ShimaEnaga')
    for s in sides:
        tube(bird, cocoa, [(s*.047,.049,0),(s*.047,.009,.028)], .009)
        for i in sides:
            tube(bird, ink, [(s*.047,.009,.024),(s*.047+i*.013,.008,.065),
                             (s*.047+i*.019,.002,.074)], [.007,.005,.002], 5)
        oval(bird, '43343a', (s*.022,.159,-.204), (.032,.018,.16), tilt=.46, yaw=-s*.045)
        oval(bird, cream, (s*.039,.17,-.206), (.011,.011,.148), tilt=.46, yaw=-s*.045)
    oval(bird, white, (0,.169,.005), (.147,.149,.145), power=.90, n=12, soft=True)
    for s in sides:
        oval(bird, '483239', (s*.124,.143,-.052), (.038,.073,.103), tilt=.32, yaw=-s*.06, n=12)
        oval(bird, 'ad6844', (s*.132,.165,-.009), (.033,.057,.069), tilt=.46)
        oval(bird, cream, (s*.153,.143,-.049), (.01,.014,.059), tilt=.54)
        eye(bird, (s*.061,.205,.131), .015, s)
        oval(bird, gold, (s*.061,.221,.125), (.011,.003,.005), yaw=s*.35, n=6)
        oval(bird, 'ffb5a1', (s*.084,.175,.12), (.022,.009,.006), yaw=s*.61)
    tube(bird, '372832', [(0,.191,.136),(0,.189,.161),(0,.184,.177)], [.017,.011,.002])
    for i in range(2):
        oval(bird, white, (-.009+.022*i,.308,-.004), (.012,.02-.004*i,.02), roll=-.74, tilt=-.64)


def koi():
    fish = joint('KoiFish')
    # The spine bends into the tail. White breaks separate the red islands.
    stations = [(.244,.012,.012),(.224,.044,.035),(.179,.063,.056),(.132,.072,.071),
                (.074,.074,.079),(.012,.071,.076),(-.056,.057,.062),(-.121,.036,.043),
                (-.166,.02,.024),(-.194,.014,.019)]
    def bend(z):
        return -.014*sin(12*z) + .008
    def spots(x, y, z):
        u = x-bend(z)
        if y > .022 and (u/.046)**2+((z-.155)/.048)**2 < 1:
            return 'ef3722'
        if y > -.015 and ((z-.022+.32*u+.011*sin(58*u))/.052)**2 + ((u+.024)/.094)**2 < 1:
            return red
        if y > .004 and ((z+.098-.34*u)/.036)**2 + ((u-.019)/.059)**2 < 1:
            return 'f45028'
        return white
    loft(fish, white, [[(bend(z)+w*cos(a),h*sin(a),z) for a in circle(12)]
                       for z,w,h in stations], (spots, None))
    for s in sides:
        eye(fish, (bend(.178)+s*.053,.012,.178), .01, s)
        tube(fish, 'ed9954', [(bend(.224)+s*.022,-.014,.229), (s*.041,-.031,.226),
                               (s*.051,-.04,.203)], [.003,.002,.0006], 5)
        # Translucent-looking apricot roots fade into ivory fin tips.
        loft(fish, ['ff9b4e','ffd496',cream,white],
             [[(bend(z)+s*x+.01*sin(a),y+.008*r*sin(a),z+.041*r*cos(a)) for a in circle(6)]
              for x,y,z,r in ((.042,-.012,.104,.55),(.085,-.027,.069,1),(.124,-.031,.025,.78),
                              (.131,-.025,-.003,.08))], 'soft')
        oval(fish, 'ffca81', (bend(-.061)+s*.055,-.023,-.061), (.02,.008,.051), yaw=-s*.53)
        loft(fish, ['ec8a47','ffc886',cream,white],
             [[(x+.021*r*sin(a)+.15*s*y,s*y+.037*r*cos(a),z) for a in circle(6)]
              for x,y,z,r in ((.017,.005,-.159,.36),(.019,.015,-.213,.9),
                              (.004,.056,-.263,1),(-.018,.084,-.312,.08))], 'soft')
    oval(fish, 'f98543', (.01,.067,-.004), (.009,.024,.078), tilt=.14)
    tube(fish, rose, [(-.021,-.01,.234),(0,-.014,.243),(.02,-.01,.235)], .003, 5)


def creel(node, p, r, height):
    """Open split-bamboo basket with woven bands, stakes and a raised lip."""
    x, y, z = p
    profile = [(0,.69),(.12,.78),(.32,.92),(.52,1),(.73,.97),(.92,.85),
               (.98,.85),(.98,.76),(.75,.84),(.54,.87),(.15,.64)]
    lathe(node, [teak,cedar,honey,'d58035','edb755','bb7332',straw,honey,teak,'9f5829',cocoa],
          p, [(h*height, w*r) for h,w in profile], 16)
    for j, a in enumerate(circle(12)):
        tube(node, (straw,'efb354')[j%2],
             [(x+w*r*cos(a),y+h*height,z+w*r*sin(a)) for h,w in
              ((.06,.75),(.32,.919),(.53,.994),(.75,.96),(.95,.842))], r*.035, 4)
    for i,(h,w) in enumerate(((.09,.764),(.29,.914),(.49,.99),(.69,.98),(.9,.879),(.985,.816))):
        hoop(node, (honey,'b9692f',honey,'b9692f',teak,straw)[i],
             (x,y+height*h,z), r*w, r*(.07 if i == 5 else .033))
    for s in sides:
        tube(node, honey, [(x+s*.76*r,y+.94*height,z-.25*r),(x+s*.84*r,y+height+.21*r,z-.23*r),
                           (x+s*.85*r,y+height+.24*r,z+.23*r),(x+s*.76*r,y+.94*height,z+.25*r)], r*.043)


def skiff():
    hull = joint('FishingSkiff')
    # Flat-bottomed fishing boat. The stern is broad and the stem rakes forward.
    def plank(t, side, h, inset=0):
        width = .71*(1-.635*t*t-.315*t)*(1-.38*(1-h)**2)
        return (side*max(.012,width-inset), -.31+.78*h+(.09+.18*h)*t**4+.075*t,
                t*(1.89+.16*h)+.035*(h-1))
    steps = [i/8 for i in range(-8,9)]
    for s in sides:
        for i, (bottom, top, color) in enumerate(((-.02,.39,marine),(.39,.47,cream),(.47,.68,'b65b30'),
                                                  (.68,.857,cedar),(.857,1,'d89149'))):
            loft(hull, color, [[plank(t,s,h,w) for h,w in
                                ((bottom,0),(top,0),(top,.058),(bottom,.058))] for t in steps])
            if i in (2,3):
                tube(hull, teak, [plank(t,s,top) for t in steps], .009, 5)
        for h, r, color in ((1,.052,teak),(1.043,.024,honey),(.48,.017,red)):
            tube(hull, color, [plank(t,s,h,.018) for t in steps], r, 7)
        for t in (-.78,-.47,-.11,.23,.55,.82):
            tube(hull, teak, [plank(t,s,h,.064) for h in (.44,.69,.97)], .035, 5)
    for t in (-1,1):
        loft(hull, teak, [[(s*plank(t,1,h)[0],plank(t,1,h)[1],plank(t,1,h)[2]+k*.041)
                           for s,k in ((-1,-1),(1,-1),(1,1),(-1,1))] for h in (0,.5,1.035)])
        tube(hull, honey, [plank(t,s,1.026) for s in sides], .039)
    loft(hull, marine, [[plank(t,s,h,.006) for s,h in ((-1,0),(1,0),(1,.075),(-1,.075))]
                         for t in steps])
    tube(hull, teak, [(0,-.119,1.845),(0,.72,2.04),(0,.924,2.063)], [.07,.054,.04], 8)
    tube(hull, red, [(0,.836,2.056),(0,.904,2.062)], .048, 8)
    # Separate floorboards, thwarts and a forward working platform.
    for i in range(16):
        t = -.9375+i*.117
        # Taper the ends to the inside of the strakes. Leave just a fine
        # reveal between boards, with the entire sole above the waterline.
        ends = []
        for u in (t-.058, t+.058):
            half = plank(u,1,.515,.051)[0]
            ends.append([(s*half,.084+.19*u**4+.075*u+h*.033,u*1.967-.012)
                         for s,h in ((-1,-1),(1,-1),(1,1),(-1,1))])
        loft(hull, ('b96e37','cb8442','d9904c')[i%3], ends, .009)
    for z, width, y in ((-1.46,1.119,.433),(-.22,1.35,.343),(.755,.995,.384)):
        box(hull, teak, (0,y-.045,z), (width,.083,.286))
        box(hull, honey, (0,y,z), (width+.012,.045,.314), .01)
        for s in sides:
            oval(hull, cocoa, (s*(width/2-.079),y+.024,z), (.023,.007,.023), n=6)
    for i in range(5):
        t = .52+i*.089
        box(hull, ('e4a155','cf803a')[i%2], (0,.398+.17*t**4+.075*t,2*t),
            (2*plank(t,1,.831,.029)[0],.072,.18), .011, tilt=-(.075+.68*t**3)*.5)
    creel(hull, (-.173,.119,-.873), .311,.50)
    # A long sculling oar along the gunwale, with a pale bound grip.
    tube(hull, teak, [(.298,.503,-1.834),(.346,.49,-1.36),(.477,.365,.478)], [.031,.039,.026], 8)
    tube(hull, straw, [(.463,.378,.29),(.477,.365,.495)], .032, 8)
    loft(hull, honey, [[(.34+rx*cos(a),.502+.028*sin(a),z) for a in circle(8)]
                      for z,rx in ((-1.933,.084),(-1.901,.133),(-1.515,.092),(-1.351,.04))], 'soft')
    # A continuous loose coil on the centre seat.
    rope = []
    for j in range(59):
        a, r = j*tau/16, .062+.00264*j
        rope.append((-.156+r*cos(a),.388+.004*cos(3*a),-.216+.575*r*sin(a)))
    rope.extend([(-.348,.394,-.369),(-.457,.317,-.384),(-.48,.125,-.506)])
    tube(hull, straw, rope, .016, 5)
    # Sea glass float in a knotted net and two smaller marker buoys.
    for k, (t,r,color) in enumerate(((.44,.137,'32c8bb'),(.251,.087,'fc6940'),(-.31,.105,'51c9dd'))):
        s = 1 if k == 2 else -1
        x,y,z = plank(t,s,1)
        x += s*r*.82
        y -= .25
        tube(hull, straw, [plank(t,s,.97,.081), (x-s*r*.49,y+.31,z),(x,y+r,z)], .014)
        oval(hull, color, (x,y,z), (r,r,r), n=12)
        for a in (0,pi/2):
            tube(hull, 'eed18c', [(x+r*cos(b)*cos(a),y+r*sin(b),z+r*cos(b)*sin(a)) for b in circle(12)],
                 .009, 4, loop=True)
        hoop(hull, straw, (x,y,z), r,.008,12,4)
        oval(hull, 'e6fff4', (x+s*.63*r,y+.54*r,z+.52*r), (.16*r,.17*r,.11*r))
        lathe(hull, teak, (x,y+r*.93,z), [(0,.035),(.044,.029)], 8)
    # Warm ribbed chōchin suspended from a bent bamboo crook.
    tube(hull, teak, [(0,.55,1.64),(0,1.38,1.62),(0,1.542,1.56),(0,1.58,1.42),
                      (0,1.559,1.153)], [.038,.031,.028,.025,.023], 8)
    tube(hull, navy, [(0,1.566,1.242),(0,1.421,1.242)], .013)
    p = (0,1.195,1.242)
    lathe(hull, ['b62e2a',red,'ff9c35','ffd66a','ff9933',red,'b62e2a'],p,
          [(-.188,.089),(-.167,.137),(-.107,.175),(0,.19),(.107,.175),(.167,.137),(.188,.089)],12,True)
    for s in sides:
        lathe(hull, navy, p, [(.176*s,.103),(.223*s,.1)],12)
        hoop(hull, 'cc4e26', (0,1.195+.098*s,1.242), .165,.008)
    tube(hull, red, [(0,.985,1.242),(0,.932,1.242),(0,.821,1.252)], [.015,.021,.041])


def sake_barrel(node, p, r=.292):
    x, y, z = p
    h = 1.86*r
    profile = [(0,.81),(.044,.844),(.26,.951),(.51,1),(.74,.956),(.963,.847),(1,.819)]
    lathe(node, ['99542d','ba6935','e49548','f1ae5b','e49548','c07939','9c552e'], p,
          [(t*h,w*r) for t,w in profile], 16)
    for a in circle(16):
        tube(node, 'ad5e32', [(x+w*r*cos(a),y+h*t,z+w*r*sin(a)) for t,w in profile[1:-1]], .005, 4)
    for t,w in ((.12,.891),(.236,.952),(.764,.952),(.88,.891)):
        hoop(node, navy if .2 < t < .8 else straw, (x,y+t*h,z), w*r,.019)
    lathe(node, honey, (x,y+h,z), [(-.011,.76*r),(.006,.76*r)],16)
    hoop(node, teak, (x,y+h,z),r*.806,.014)
    # Round vermilion sake seal with a white mountain and a rising sun.
    oval(node, cream, (x,y+h*.5,z+r), (.129,.123,.019), n=12)
    oval(node, red, (x,y+h*.5,z+r+.011), (.106,.101,.013), n=12)
    tube(node, cream, [(x-.077,y+h*.439,z+r+.026),(x-.019,y+h*.564,z+r+.026),
                       (x+.018,y+h*.465,z+r+.026),(x+.051,y+h*.512,z+r+.026),
                       (x+.078,y+h*.439,z+r+.026)], .01, 5)
    oval(node, gold, (x+.039,y+h*.59,z+r+.024), (.016,.016,.006))


def sardine(node, p, scale, angle, shade):
    # Tails tied upwards. A bright belly, blue dorsum and a turned side fin
    # keep the silhouette legible from the beach as well as from the pier.
    basis = Euler((.06,angle*2,angle)).to_matrix()
    def at(x,y,z):
        return Vector(p)+basis @ Vector((scale*x,scale*y,scale*z))
    rows = [(-.432,.013),(-.402,.043),(-.337,.064),(-.226,.069),(-.14,.045),(-.077,.017),(-.05,.019)]
    rings = [[at(w*cos(a),h,.57*w*sin(a)) for a in circle(8)] for h,w in rows]
    colors = [c for _ in rows for c in (shade,'82b5c9','d1e8e7',white,cream,white,'d1e8e7','82b5c9')]
    loft(node, colors, rings)
    for s in sides:
        loft(node, 'ecaa56', [[at(s*x+w*cos(a),y,.012*sin(a)) for a in circle(4)]
                                for x,y,w in ((.004,-.09,.015),(.023,-.047,.021),(.055,.008,.006))])
        oval(node, navy, at(.002,-.373,s*.029), (.012*scale,)*3, n=6)
    tube(node, 'f4b35f', [at(.003,-.314,.034),at(-.02,-.27,.049),at(-.041,-.221,.046)],
         [.013*scale,.016*scale,.002*scale], 5)


def harbor():
    rack = joint('HarborDryRack')
    # Paired splayed legs, darker bamboo nodes and square lashings.
    for s in sides:
        x = 1.13*s
        for d in sides:
            def leg(t):
                return (x+s*(.04-.04*t),1.91*t,d*(.467-.533*t))
            tube(rack, 'ca8a42', [leg(0),leg(1)], [.061,.048], 9)
            for t in (.046,.24,.46,.68,.946):
                tube(rack, '9d632d', [leg(t),leg(t+.014)], .063-.012*t, 8)
        tube(rack, teak, [(x,.348,-.397),(x,.348,.397)], .035)
        for y in (1.62,1.67,1.72):
            hoop(rack, cocoa, (x,y,0), .075,.023,10)
        tube(rack, straw, [(x-.075,1.569,.068),(x+.073,1.758,.067)], .021)
    for row, (height,z) in enumerate(((1.71,.047),(1.014,.219))):
        tube(rack, 'dca553', [(-1.385,height,z),(1.385,height,z)], .049,10)
        for j in range(-3,4):
            tube(rack, '945830', [(j*.386-.017,height,z),(j*.386+.017,height,z)], .054,8)
        for s in sides:
            tube(rack, cocoa, [(s*1.385,height,z),(s*1.39,height,z)], .033,8)
            for i in sides:
                tube(rack, straw, [(s*1.13+.044*i,height+.034,z-.055),
                                   (s*1.13+.044*i,height+.048,z+.04),
                                   (s*1.13-.044*i,height-.053,z+.049),
                                   (s*1.13-.044*i,height-.05,z-.047)], .017,5)
        for j in range(8-row):
            x = (j-(7-row)*.5)*.245
            a = sin(j*3.61+row)*.144
            size = .886+.115*cos(j*4.812+row)
            y = height-.109+.026*sin(2.9*j+row)
            tube(rack, cocoa, [(x-.018,height-.012,z-.048),(x,height+.049,z),
                               (x+.013,height,z+.049),(x+.007,y-.067*size,z+.027)], .008,4)
            sardine(rack,(x,y,z+.018),size,a,('466d91','449697','507b9d')[(row+j)%3])
    # A small indigo tenugui folded over the end of the bamboo.
    loft(rack, [navy,marine,'338d99',cream,marine],
         [[(1.281+u*w,y,z+v*.014) for u,v in ((-1,-1),(1,-1),(1,1),(-1,1))]
          for y,z,w in ((1.635,-.023,.081),(1.773,.026,.091),(1.448,.124,.092),
                        (1.397,.129,.092),(1.34,.144,.096))])
    for p in ((1.488,.006,.403),(2.079,.006,.403),(1.783,.563,.403)):
        sake_barrel(rack,p)
    creel(rack, (-1.579,.004,.353), .359,.452)
    creel(rack, (-.877,.004,.658), .219,.262)


def patch_edges(surface, start, pts, polys, cols, face_colors, pattern):
    """Trace fur and scale markings on the actual subdivided skin.

    Neighbours share cut vertices and normals. Only the pigment changes at
    the seam. This avoids floating decals and dense all-over subdivision.
    """
    cuts = {}

    def crossing(a, b):
        key = (min(a,b), max(a,b))
        if key not in cuts:
            lo, hi = Vector(pts[a]), Vector(pts[b])
            for _ in range(6):
                mid = (lo+hi)*.5
                if linear(pattern(mid.x,mid.z,-mid.y)) == cols[a]:
                    lo = mid
                else:
                    hi = mid
            cuts[key] = len(pts)
            pts.append(tuple((lo+hi)*.5))
            cols.append(cols[a])
        return cuts[key]

    for tri in surface.loop_triangles:
        vertices = [start+i for i in tri.vertices]
        palette = list(dict.fromkeys(cols[i] for i in vertices))
        if len(palette) == 1:
            polys.append(vertices)
            continue
        if len(palette) == 3:
            center = len(pts)
            pts.append(tuple(sum((Vector(pts[i]) for i in vertices),Vector())/3))
            cols.append(palette[0])
        for color in palette:
            part = []
            for j,a in enumerate(vertices):
                b = vertices[(j+1)%3]
                if cols[a] == color:
                    part.append(a)
                    if cols[b] != color:
                        part.append(crossing(a,b))
                elif cols[b] == color:
                    part.append(crossing(a,b))
                elif len(palette) == 3:
                    part.append(center)
            face_colors[len(polys)] = color
            polys.append(part)


def export():
    merged = defaultdict(lambda: ([], [], [], {}))
    for (node, style), (vertices, faces, colors) in cages.items():
        mesh = bpy.data.meshes.new('Control')
        mesh.from_pydata(vertices, [], faces)
        bm = bmesh.new()
        bm.from_mesh(mesh)
        bmesh.ops.recalc_face_normals(bm, faces=list(bm.faces))
        bm.to_mesh(mesh)
        bm.free()
        layer = mesh.color_attributes.new(name='Color', type='FLOAT_COLOR', domain='POINT')
        for v, c in zip(layer.data, colors):
            v.color = c
        obj = bpy.data.objects.new('Control', mesh)
        scene.collection.objects.link(obj)
        if style == 'soft' or isinstance(style, tuple):
            sub = obj.modifiers.new('Catmull-Clark', 'SUBSURF')
            sub.subdivision_type = 'CATMULL_CLARK'
            sub.levels = 1
        elif isinstance(style, float):
            bevel = obj.modifiers.new('Edge rounding', 'BEVEL')
            bevel.width = style
            bevel.segments = 1 if style < .01 else 2
            bevel.limit_method = 'ANGLE'
        ev = obj.evaluated_get(bpy.context.evaluated_depsgraph_get())
        surface = ev.to_mesh()
        pts, polys, cols, face_colors = merged[node]
        start = len(pts)
        for v, attr in zip(surface.vertices, surface.color_attributes['Color'].data):
            x, z, y = v.co
            if isinstance(style, tuple):
                pattern, floor = style
                if floor is not None:
                    y = max(y, floor)
                cols.append(linear(pattern(x, y, -z)))
            else:
                cols.append(tuple(attr.color))
            pts.append((x,z,y))
        if isinstance(style, tuple):
            patch_edges(surface, start, pts, polys, cols, face_colors, pattern)
        else:
            polys.extend(tuple(i+start for i in f.vertices) for f in surface.polygons)
        ev.to_mesh_clear()
        bpy.data.objects.remove(obj, do_unlink=True)
        bpy.data.meshes.remove(mesh)

    pigment = bpy.data.materials.new('Pigment')
    pigment.use_backface_culling = False
    pigment.diffuse_color = (1,1,1,1)
    for node, (pts, polys, cols, face_colors) in merged.items():
        mesh = bpy.data.meshes.new(node.name+'Surface')
        mesh.from_pydata(pts, [], polys)
        mesh.materials.append(pigment)
        for face in mesh.polygons:
            face.use_smooth = True
        if face_colors:
            layer = mesh.color_attributes.new(name='Color', type='FLOAT_COLOR', domain='CORNER')
            for face in mesh.polygons:
                for i in face.loop_indices:
                    layer.data[i].color = face_colors.get(face.index, cols[mesh.loops[i].vertex_index])
        else:
            layer = mesh.color_attributes.new(name='Color', type='FLOAT_COLOR', domain='POINT')
            for v, c in zip(layer.data, cols):
                v.color = c
        mesh.color_attributes.active_color_index = 0
        obj = bpy.data.objects.new(node.name+'_Pigment',mesh)
        scene.collection.objects.link(obj)
        obj.parent = node
    final_path = OUT
    tmp_path = Path(__file__).resolve().parents[1] / '.blender-tmp' / 'v21_assets' / final_path.name
    tmp_path.parent.mkdir(parents=True, exist_ok=True)
    runpy.run_path(str(Path(__file__).with_name('gouache_atlas.py')))['bake_scene']('wildlife')
    result = bpy.ops.export_scene.gltf(
        filepath=str(tmp_path), export_format='GLB', export_yup=True,
        export_animations=False, export_cameras=False, export_lights=False,
        export_vertex_color='ACTIVE', export_texcoords=True, export_extras=False)
    assert result == {'FINISHED'}, result
    os.replace(tmp_path, final_path)
    print('Wildlife:', OUT, OUT.stat().st_size, 'bytes')


if __name__ == '__main__':
    seagull()
    calico()
    capybara()
    enaga()
    koi()
    skiff()
    harbor()
    export()
