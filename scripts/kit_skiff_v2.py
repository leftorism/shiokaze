"""Post skiff, in game metres. Bow -Z, deck +0.84, waterline 0.
Run Blender in background with --python scripts/kit_skiff_v2.py -- --render.
The three pose clips are opt-in. Oar joints remain neutral when no clip plays.
"""
from math import cos, sin, pi, tau, sqrt
from pathlib import Path
import json
import runpy
import struct

import os
import bpy
from mathutils import Vector, Quaternion
import numpy as np

KIT = runpy.run_path(str(Path(__file__).with_name('kit_architecture.py')))
Part, assemble, linear = (KIT[k] for k in ('Part','assemble','linear'))
OUT = Path(__file__).resolve().parents[1]/'public'/'models'/'post_skiff.glb'
DARK, OAK, PINE, GRAIN, BRASS = '54312e','9a4e2f','e5a457','fdc879','c58239'
RED, INK, PAPER, NAVY, TEAL = 'd9352e','352c35','fff0c7','193952','12787c'
ZERO = (0,0,0)
SIDES = (-1,1)
PINS = {'OarL':(-1.124,1.419,.221),'OarR':(1.124,1.419,.221),
        'SailMast':(0,.84,-1.035),'SailCloth':(0,3.642,-.121)}
STATIONS = tuple(k/22 for k in range(-22,23))
PARK = (1.655,-.098,pi/2)
BADGE_RADIUS, BADGE_X, BADGE_DROP = .455,.375,1.305
REEF_LINE = -2.055


def curve(t,s,f):
    beam = (1.082-.833*t*t+.152*t-.043*t**4)
    return (s*beam*(.47+.64*f-.11*f*f),-.423+1.52*f+.445*t**4,2.48*t)


def inside(t,y):
    # The flat sole cuts a rising sheer at a different fraction at every
    # station. Allow for the longitudinal slope as well as the plank seams.
    f = (y+.423-.445*t**4)/1.52
    width = curve(t,1,f)[0]
    return width-max(.048,.075*width)


def joinery(part):
    for j in range(21):
        t = (j-10)*.09
        part.loft(('ebac5b','e69a4c','d98d46')[j%3],
                  [[(s*inside(v,y),y,2.48*v) for s,y in
                    ((-1,.712),(1,.712),(1,.84),(-1,.84))]
                   for v in (t-.0445,t,t+.0445)])
    # Taper both ends of each bench. A rectangular thwart would cut the
    # narrowing bow, even with the centre section at the correct width.
    for t in (-.62,.36):
        part.loft(PINE,[[(s*inside(v,y),y,2.48*v) for s,y in
                         ((-1,.968),(1,.968),(1,1.09),(-1,1.09))]
                        for v in (t-.074,t,t+.074)],.019)
        span = min(inside(v,.84) for v in (t-.074,t+.074))-.077
        for s in SIDES:
            part.box(DARK,(s*span,.913,t*2.48),(.122,.172,.332),.014)
            part.oval(BRASS,(s*span,1.091,t*2.48),(.032,.012,.032),6)
    for s in SIDES:
        for t in (-.48,.73):
            part.tube(DARK,[(s*(inside(t,y)-.073),y,2.48*t) for y in
                            (.72,.84,.96,curve(t,1,.992)[1])],.045)


def gunwale(part):
    for s in SIDES:
        part.tube(GRAIN,[curve(t,s*1.02,1.012) for t in STATIONS],.074,8)
        part.tube(PINE,[curve(s,end,1.011) for end in SIDES],.076,8)


def cage_faces(builder):
    # The bevel operator only removes material from the rectangular seats.
    # Bound the complete, untrimmed cages, including the rib tube sections.
    part = Part('Fit')
    builder(part)
    for points,faces,_ in part.cages.values():
        xyz = np.asarray(points)[:,[0,2,1]]*[1,1,-1]
        for f in faces:
            yield xyz[list(f)]


def clearance(faces,obstacles):
    """Conservative distance between polygons. Test box separation, then
    projection on each obstacle's normal, using all vertices of both faces.
    Each bound covers either diagonal of a non-planar quad."""
    low,high = faces.min(axis=1),faces.max(axis=1)
    gap = np.inf
    for q in obstacles:
        delta = np.maximum(0,np.maximum(low-q.max(axis=0),q.min(axis=0)-high))
        dist = np.linalg.norm(delta,axis=1)
        close = dist<gap
        if close.any():
            n = np.cross(q[2]-q[0],q[3]-q[1])
            n /= np.linalg.norm(n)
            a,b = faces[close]@n,q@n
            plane = np.maximum(a.min(axis=1)-b.max(),b.min()-a.max(axis=1))
            gap = min(gap,np.maximum(dist[close],plane).min())
    return float(gap)


def check_interior():
    # The exterior faces are the outer two longitudinal edges of each
    # strake, with the same taper, overlap and station spacing used below.
    outer = [np.asarray([curve(t,s*w,k/6+df) for t,w,df in
                         ((a,1.031,0),(b,1.031,0),(b,1,.17),(a,1,.17))])
             for s in SIDES for a,b in zip(STATIONS,STATIONS[1:]) for k in range(6)]
    faces = list(cage_faces(joinery))
    gap = min(clearance(np.array([f for f in faces if len(f)==n]),outer)
              for n in set(map(len,faces)))
    assert gap>=.018, ('interior to outer hull',gap)
    return gap


def strakes(hull):
    # Clinker planks overlap at each chine. A narrower wet wale darkens the keel.
    for s in SIDES:
        for k,c in enumerate((NAVY,'155b69',TEAL,'ac5735','c9773b','a6542e')):
            f = k/6
            hull.loft(c,[[curve(t,s*w,h) for w,h in ((1.031,f),(.881,f),(.881,f+.17),(1,f+.17))]
                         for t in STATIONS])
            hull.tube(DARK if k>=3 else NAVY,[curve(t,s*1.012,f+.164) for t in STATIONS[1:-1]],.012,5)
            if k>=3:
                for j in range(3):
                    # Short grain follows the full sheer instead of the world Z axis.
                    start = -.93+.39*j+.08*cos(k+j)
                    a = np.linspace(start,start+.63,13)
                    hull.tube(('dc8547','924325','e3924a')[j],
                              [curve(t,s*1.025,f+.067+.017*sin(t*19+j)+.012*cos(7*t+k)) for t in a],
                              tuple(.004+.007*sin(pi*m/12) for m in range(13)),4)
        # End the coloured inlays inside the planks before the transom.
        # Constant-Z rings cannot overshoot the end plane on a steep sheer.
        for h,r,c in ((.939,.033,DARK),(.532,.035,PAPER),(.477,.039,RED)):
            rings = []
            for t in STATIONS[1:-1]:
                fade = max(.46,min(1,(1-abs(t))/.1))
                x,y,z = curve(t,1.02,h)
                rings.append([(s*(x+r*(a*fade-(1-fade)*1.28)),y+b*r*fade,z)
                              for a,b in KIT['circle'](8)])
            hull.loft(c,rings)
        for j in range(11):
            x,y,z = curve((j-5)*.161,s*1.024,.89)
            hull.tube(BRASS,[(x-s*.031,y,z),(x+s*.023,y,z)],.021,6)
    gunwale(hull)
    hull.loft('5c3730',[[curve(t,s*w,h) for s,w,h in ((-1,1.02,0),(1,1.02,0),(1,.98,.117),(-1,.98,.117))]
                         for t in STATIONS])
    hull.tube(INK,[(0,-.421+.457*t**4,2.48*t) for t in STATIONS],.079,8)
    for end in SIDES:
        hull.loft(OAK,[[curve(t,s*1.035,h) for t,s in
                        ((end*.949,-1),(end*.949,1),(end,1),(end,-1))]
                       for h in (0,.167,.333,.5,.667,.833,1.014)])
    hull.tube(DARK,[(0,-.32,-1.91),(0,.096,-2.476),(0,1.51,-2.519),(0,1.74,-2.615)],
              (.111,.104,.089,.077),9)
    joinery(hull)
    for s in SIDES:
        x,y,z = PINS['OarL' if s<0 else 'OarR']
        lock = hull.at((x,y,z))
        lock.box(DARK,(0,-.23,0),(.219,.155,.345),.025)
        lock.box(BRASS,(0,-.144,0),(.186,.047,.283),.012)
        lock.turn(BRASS,ZERO,[(-.132,.069),(-.086,.047),(-.067,.065)],10)
        # The retaining collar turns with the shaft. The aft saddle bears
        # on the rail directly below the parked loom, before the blade.
        yaw,dip,_ = PARK
        d = 1.04
        ax,ay,az = x+s*d*cos(yaw)*cos(dip),y-d*sin(dip),z+d*sin(yaw)*cos(dip)
        heel = curve(az/2.48,s*1.02,1.012)
        hull.tube(DARK,[heel,(ax,ay-.098,az)],(.075,.055),8)
        hull.tube(BRASS,[(ax+i*.043,ay-h,az) for i,h in
                         ((-2,.008),(-1,.069),(0,.074),(1,.069),(2,.008))],.022,7)
    for j in range(4):
        hull.hoop('d49956',(.598,.879+j*.045,.665),.212-.016*j,.027,20,6)
    hull.tube('e6ae69',[(.75,1.02,.65),(.92,1.04,.6),(1.146,1.23,.46),(1.2,.952,.422),
                        (1.19,.734,.419)],.025,6)


def parcels(hull):
    # Lacquered postal locker with corner bands and mail slot facing the stern.
    chest = hull.at((0,.838,1.496))
    chest.box(RED,(0,.326,0),(1.137,.643,.73),.074)
    chest.box(DARK,(0,.617,0),(1.193,.077,.794),.023)
    chest.box('e95130',(0,.71,0),(1.202,.146,.8),.046)
    chest.box(PAPER,(0,.516,.363),(.581,.147,.031),.012)
    chest.box(INK,(0,.527,.391),(.46,.053,.028),.009)
    KIT['post_mark'](chest.at((0,.263,.378)),.329)
    for s in SIDES:
        chest.box(BRASS,(s*.484,.321,.37),(.071,.548,.033),.009)
        chest.box('f1b34e',(s*.485,.782,0),(.071,.03,.681),.008)
    for j in range(2):
        parcel = chest.at((.154-j*.314,.804+.202*j,-.035),yaw=.19-j*.57)
        parcel.box(('d89250','ffdb93')[j],(0,.103,0),(.633,.201,.478),.021)
        parcel.box(PAPER,(0,.103,0),(.03,.214,.493))
        parcel.box(PAPER,(0,.103,0),(.642,.218,.026))
        parcel.oval(RED,(0,.212,0),(.048,.017,.048),7)
        parcel.box('fff6df',(.153,.207,.105),(.161,.016,.086))
    for s in SIDES:
        # Bow stays terminate on the hull, clear of the independent yard.
        hull.tube('aa6c40',[(s*.79,1.179,-1.26),(s*.081,2.56,-1.04),(s*.033,4.376,-.982)],.018,5)
    hoop = hull.at((0,1.517,-2.37))
    hoop.tube(DARK,[(0,-.21,.06),(0,.868,.06),(0,1.037,-.076),(0,1.037,-.396)],.039)
    hoop.tube(BRASS,[(0,1.03,-.335),(0,.849,-.335)],.019)
    lamp = hoop.at((0,.581,-.335))
    lamp.turn('ffab37',ZERO,[(-.258,.118),(-.219,.172),(-.125,.211),(.114,.211),(.218,.173),(.262,.117)],12)
    for s in SIDES:
        lamp.turn(DARK,ZERO,[(.236*s,.137),(.289*s,.142)],12)
        lamp.turn(RED,ZERO,[(.168*s,.202),(.197*s,.19)],12)
        KIT['post_mark'](lamp.at((0,0,.212*s),yaw=pi if s<0 else 0),.216,'ac3024')
    lamp.tube(RED,[(0,-.28,0),(0,-.418,0)],(.018,.051))
    for j in range(4):
        hull.hoop(GRAIN,(0,1.551+j*.044,-2.314),.053,.021,12,5)


def mast(part):
    part.turn('915131',ZERO,[(-.028,.148),(.11,.16),(.29,.091),(3.95,.072),(4.41,.057)],12)
    for h in (.107,.303,1.005,3.636,4.354):
        part.turn(BRASS,ZERO,[(h-.041,.114 if h<.5 else .088),(h+.036,.107 if h<.5 else .092)],10)
    part.oval('edb948',(0,4.425,0),(.116,.122,.116),10)
    for k in range(4):
        part.hoop(GRAIN,(0,.41+.047*k,0),.097,.024,14)
    part.tube(DARK,[(0,1.67,0),(.433,1.67,0)],.048,7)
    bell = part.at((.363,1.469,0))
    bell.tube(DARK,[(0,.113,0),(0,.216,0)],.017)
    bell.turn('e8a73c',ZERO,[(-.146,.164),(-.113,.175),(-.066,.127),(.076,.109),(.143,.063)],12)
    bell.oval('7f4430',(0,-.167,0),(.042,.06,.042),7)
    # A split-tailed pennant, curved in depth.
    def point(t,h,z):
        return (.031+1.476*t,4.318-.537*h+.099*sin(5.23*t)-.037*t,.09*sin(t*7.91)+z)
    for end in SIDES:
        part.loft(RED if end==1 else 'f45132',[[point(t*(1-.22*u),.5+end*.5*(1-u),z)
                  for u,z in ((0,-.018),(1,-.018),(1,.018),(0,.018))]
                  for t in (.029,.21,.46,.71,.87,1)])
    for j in range(2):
        part.turn(PAPER,ZERO,[(3.79+j*.49,.085),(3.853+j*.49,.086)],10)


def oar(part,s):
    def along(x,r):
        return [(s*x,cos(tau*k/10)*r,sin(tau*k/10)*r) for k in range(10)]
    part.loft('d08a46',[along(x,r) for x,r in ((-.79,.044),(-.751,.068),(-.536,.057),
                       (-.43,.048),(-.115,.056),(.29,.061),(1.29,.045),(1.58,.034))])
    for j,(x,w,c) in enumerate([(-.764,.202,DARK),(-.221,.42,'805038'),(-.239,.049,BRASS),
                                (.182,.052,BRASS),(1.236,.082,'af6737')]):
        part.loft(c,[along(x,.069),along(x+w,.069)])
    part.loft(BRASS,[along(x,r) for x,r in ((-.062,.072),(-.036,.089),(.036,.089),(.062,.072))])
    for j in range(5):
        part.loft('f4c070',[along(-.737+j*.035,.07),along(-.724+j*.035,.07)])
    def blade(x,h,d):
        return [(s*x,h*cos(k*tau/10),d*sin(k*tau/10)) for k in range(10)]
    part.loft(PINE,[blade(x,h,d) for x,h,d in [(1.26,.067,.051),(1.464,.118,.057),(1.72,.166,.051),
                      (2.015,.219,.043),(2.24,.203,.037),(2.342,.127,.031),(2.37,.046,.023)]])
    for a,b,ha,hb,c in [(1.861,1.923,.202,.212,PAPER),(1.938,2.062,.213,.224,TEAL),
                         (2.065,2.113,.223,.22,RED)]:
        part.loft(c,[blade(a,ha,.053),blade(b,hb,.05)])
    for end in SIDES:
        part.tube('a96237',[(s*x,y,end*z) for x,y,z in ((1.32,0,.032),(1.647,.011,.055),
                  (1.88,-.027,.044),(2.2,.014,.037),(2.296,.03,.025))],(.023,.02,.017,.012,.004),5)


def sail(part):
    # Top pivot at the yard. Port and starboard bolt ropes follow the same
    # billow surface as the cloth, as does the postal insignia on both faces.
    def cloth(u,t,offset=0):
        x = u*(.86+.431*t-.038*sin(t*pi))
        y = -2.724*t+.118*u*u*(.22+.78*t)
        z = -.081-.088*u-.414*sin(t*pi)*(.74+.26*(1-u*u))-.238*(1-u*u)+.028*sin(13*t+u)+offset
        return (x,y,z)
    # A single watertight cloth. The dial and lettering are boundaries in
    # its own topology, with discontinuous corner colours on BOTH surfaces.
    # There is no decal depth to tune, even at intermediate morph weights.
    radius, cx, cy = BADGE_RADIUS,BADGE_X,BADGE_DROP
    steps = [-.995,-.968,-.91,-.83,-.73,-.63,-.48,-.32,-.16,-.034,
             .135,.24,.32,.50,.59,.68,.77,.85,.92,.97,.995]
    rows = [0,.045,.063,.125,.1875,.252,.287]
    rows += [(cy-radius*j)/2.724 for j in reversed(steps)]
    rows += [.686,.76,.82,.88,.932,.95,1.]
    pts,faces,colors = part.cages['Pigment',None]
    paint = {}
    grid = []
    for t in rows:
        v = (2.724*t-cy)/radius
        half = radius*sqrt(1-min(abs(v),.995)**2)
        # Continue the grid smoothly into the blank bands above and below.
        half += min(.24,max(0,abs(v)-1)*.32)
        w = cloth(1,t)[0]
        line = min(half*.84,.635*radius)
        stem = min(line*.41,.103*radius)
        cuts = [-w,-.97*w,-.904*w,cx-half,cx-line,cx-stem,cx+stem,cx+line,
                cx+half,.904*w,.97*w,w]
        xs = [x for a,b,n in zip(cuts,cuts[1:],(1,1,13,2,4,2,4,2,5,1,1))
              for x in np.linspace(a,b,n,endpoint=False)]+[w]
        assert min(np.diff(xs))>0
        grid.append([])
        for sign in SIDES:
            row = []
            for x in xs:
                east,up,south = cloth(x/w,t,.013*sign)
                row.append(len(pts))
                pts.append((east,-south,up))
                colors.append(linear('fff3cf'))
            grid[-1].append(row)
    def panel(a,b,i,t,ink=True):
        face = (a[i],a[i+1],b[i+1],b[i])
        faces.append(face)
        dye = ('fff3cf','ffedc4','ffedc4','ffefcd')[int(t*16)%4]
        if i in (1,34):
            dye = RED
        elif .045<t<.063 or .932<t<.95:
            dye = TEAL
        elif ink and 15<=i<29:
            v = (2.724*t-cy)/radius
            if abs(v)<.995:
                bar = 17<=i<27 and (-.50<v<-.32 or -.135<v<.034)
                stem = 21<=i<23 and .034<v<.63
                dye = 'fff6de' if bar or stem else RED
        paint[frozenset(face)] = linear(dye)
    for j,(a,b) in enumerate(zip(grid,grid[1:])):
        for side in (0,1):
            for i in range(len(a[side])-1):
                panel(a[side],b[side],i,(rows[j]+rows[j+1])/2)
        for i in (0,-1):
            faces.append((a[0][i],a[1][i],b[1][i],b[0][i]))
    for a,b in (grid[0],grid[-1]):
        for i in range(len(a)-1):
            panel(a,b,i,0,False)
    for s in SIDES:
        part.tube('b37b3e',[cloth(s,t) for t in np.linspace(0,1,21)],.025,6)
        for j in range(8):
            part.oval('d69944',cloth(s*.975,j/7),(.042,.04,.034),6)
    for t,c in ((0,OAK),(.252,'dcb676'),(.76,'dcb676'),(1,OAK)):
        part.tube(c,[cloth(u,t,.015) for u in np.linspace(-1.081,1.081,23)],.05 if t in (0,1) else .022,7)
    for s in SIDES:
        part.tube(GRAIN,[cloth(s*.727,0),(.563*s,.08,.069),(0,.392,.124)],.02,6)
    for k in range(7):
        u = (k-3)/3
        part.oval('d8a966',cloth(u,1),(.065,.071,.074),6)
    return paint


def paint_sail(mesh,paint):
    source = mesh.color_attributes['Color']
    colors = [tuple(c.color) for c in source.data]
    mesh.color_attributes.remove(source)
    corners = mesh.color_attributes.new(name='Color',type='FLOAT_COLOR',domain='CORNER')
    for face in mesh.polygons:
        pigment = paint.pop(frozenset(face.vertices),None)
        for i in face.loop_indices:
            corners.data[i].color = pigment or colors[mesh.loops[i].vertex_index]
    assert not paint
    mesh.color_attributes.active_color_index = 0
    mesh.color_attributes.render_color_index = 0


def reef_key():
    # Roll the lower canvas onto the foot rope. Vertex deltas are measured
    # relative to the curved cloth, so the bolt ropes wrap with the hem.
    obj = bpy.data.objects['SailCloth']
    obj.shape_key_add(name='Basis')
    key = obj.shape_key_add(name='Reef')
    def canvas(x,y):
        t = -y/2.724
        for _ in range(3):
            u = x/(.86+.431*t-.038*sin(t*pi))
            t = (.118*u*u*(.22+.78*t)-y)/2.724
        return .081+.088*u+.414*sin(t*pi)*(.74+.26*(1-u*u))+.238*(1-u*u)-.028*sin(13*t+u)
    crest = REEF_LINE
    for vert in key.data:
        x,depth,y = vert.co
        if y>=REEF_LINE:
            continue
        distance = REEF_LINE-y
        angle = distance/.168
        offset = depth-canvas(x,y)
        radius = .168+offset+.054*distance
        vert.co = (x,canvas(x,REEF_LINE)-.168+radius*cos(angle),REEF_LINE-radius*sin(angle))
        crest = max(crest,vert.co.z)
    # The interpolation is linear in Reef and the billow scales stay
    # positive. If both endpoints are below the dial, every mixture is too.
    margin = -BADGE_DROP-BADGE_RADIUS-crest
    assert margin>.012, ('rolled hem to badge',margin)
    print('Reef vertical separation >= %.4f m before scaling' % margin)


def exit_spray(root):
    # Separate droplets are only visible during blade recovery. In the bind
    # pose they sit below the deck inside the closed hull.
    for side,name in zip(SIDES,('DripL','DripR')):
        drops = Part(name)
        for j,c in enumerate(('dcfff1','8ed7dc','a1e9e4','fff9da','6fcad0','b0fefa')):
            r = .019+.008*cos(2*j)
            drops.oval(c,(side*.134*cos(j*4),.094*sin(5*j),.168*sin(j)),(r,r*1.67,r),5)
        assemble(drops,root)
        bpy.data.objects[name].location=(0,0,-.21)


def rotation(s,yaw,dip,feather):
    q = Quaternion((0,1,0),-s*yaw) @ Quaternion((0,0,1),-s*dip) @ Quaternion((1,0,0),feather)
    return [q.x,q.y,q.z,q.w]


# Time, horizontal sweep angle, immersion, blade feather. Endpoints join exactly.
ROW = [(0,-.46,.32,.74),(.16,-.55,.53,.18),(.31,-.48,.773,0),
       (.56,-.19,.8,0),(.86,.31,.788,0),(1.02,.51,.718,.07),
       (1.16,.57,.445,.51),(1.37,.38,.27,1.19),(1.65,-.14,.21,1.33),(1.84,-.46,.32,.74)]
STOW = [(0,-.46,.32,.74),(.34,.27,.12,1.19),(.73,1.21,-.07,1.54),(1.03,*PARK)]


def add_clips(path):
    """Write independent glTF tracks in Y-up directly onto the exported pivots.
    No implicit autoplay, baked world matrices or extra primitives per pose.
    """
    data = path.read_bytes()
    size = struct.unpack_from('<I',data,12)[0]
    doc = json.loads(data[20:20+size])
    buf = bytearray(data[28+size:])
    ids = {node['name']:i for i,node in enumerate(doc['nodes'])}
    def array(values,kind):
        a = np.asarray(values,dtype='<f4')
        view = len(doc['bufferViews'])
        doc['bufferViews'].append(dict(buffer=0,byteOffset=len(buf),byteLength=a.nbytes))
        buf.extend(a.tobytes())
        spec = dict(bufferView=view,componentType=5126,count=len(values),type=kind)
        if kind=='SCALAR':
            spec.update(min=[float(a.min())],max=[float(a.max())])
        doc['accessors'].append(spec)
        return len(doc['accessors'])-1
    doc['animations']=[]
    for name,poses in [('Row',ROW),('Stow',STOW),('Wind',None)]:
        channels,samplers = [],[]
        def track(node,prop,values):
            output = array(values,{'rotation':'VEC4','weights':'SCALAR'}.get(prop,'VEC3'))
            channels.append(dict(sampler=len(samplers),target=dict(node=ids[node],path=prop)))
            samplers.append(dict(input=times,output=output,interpolation='LINEAR'))
        if poses:
            times = array([p[0] for p in poses],'SCALAR')
            for s,node in zip(SIDES,('OarL','OarR')):
                track(node,'rotation',[rotation(s,*p[1:]) for p in poses])
            if name=='Row':
                track('SailCloth','scale',[(.947,.643,.569) for _ in poses])
                track('SailCloth','weights',[1. for _ in poses])
                times = array([0,.98,1.095,1.16,1.23,1.32,1.44,1.84],'SCALAR')
                for s,node in zip(SIDES,('DripL','DripR')):
                    track(node,'translation',[(s*x,y,z) for x,y,z in
                          [(2.69,-.33,1.18),(2.69,-.27,1.18),(2.76,.018,1.23),(2.84,.152,1.29),
                           (2.91,.181,1.33),(3.01,.073,1.4),(3.06,-.236,1.46),(2.69,-.33,1.18)]])
                    track(node,'scale',[(a,a,a) for a in (.001,.001,.58,.95,1,.67,.001,.001)])
            else:
                track('SailCloth','scale',[(.947,.643,.569),(.96,.69,.61),(.98,.84,.87),(1,1,1)])
                track('SailCloth','weights',[1.,.83,.21,0.])
        else:
            times = array([0,1.2,2.2,3.4,5.1],'SCALAR')
            for s,node in zip(SIDES,('OarL','OarR')):
                track(node,'rotation',[rotation(s,*STOW[-1][1:])]*5)
            track('SailMast','rotation',[[0,sin(u/2),0,cos(u/2)] for u in (0,.132,.088,-.077,0)])
            track('SailCloth','scale',[(1,1,1),(1,.986,1.14),(1,1,.95),(1,.994,.89),(1,1,1)])
        doc['animations'].append(dict(name=name,samplers=samplers,channels=channels))
    doc['buffers'][0]['byteLength']=len(buf)
    meta = json.dumps(doc,separators=(',',':')).encode()
    meta += b' '*(-len(meta)%4)
    path.write_bytes(struct.pack('<4sIII4s',b'glTF',2,28+len(meta)+len(buf),len(meta),b'JSON')+
                     meta+struct.pack('<I4s',len(buf),b'BIN\0')+buf)


def build(output):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    hull = Part('PostSkiff')
    strakes(hull)
    parcels(hull)
    assemble(hull)
    root = bpy.data.objects['PostSkiff']
    spar = Part('SailMast')
    mast(spar)
    assemble(spar)
    shaft = bpy.data.objects['SailMast']
    shaft.parent = root
    for name,hinge,s in [('SailCloth',shaft,0),('OarL',root,-1),('OarR',root,1)]:
        part = Part(name)
        if s:
            oar(part,s)
        else:
            paint = sail(part)
        assemble(part,hinge)
        if not s:
            paint_sail(bpy.data.objects[name].data,paint)
    exit_spray(root)
    reef_key()
    for key,(x,y,z) in PINS.items():
        bpy.data.objects[key].location=(x,-z,y)
    runpy.run_path(str(Path(__file__).with_name('gouache_atlas.py')))['bake_scene']('post_skiff')
    status = bpy.ops.export_scene.gltf(filepath=str(output),export_format='GLB',export_yup=True,
             export_vertex_color='ACTIVE',export_normals=True,export_animations=False,
             export_texcoords=True,export_extras=False,export_lights=False,export_cameras=False,
             export_morph=True,export_morph_normal=True)
    assert status=={'FINISHED'}
    add_clips(output)


def verify(path):
    stats,meshes,doc = KIT['read_model'](path,['PostSkiff'],2_750_000)
    nodes = stats['roots']['PostSkiff']['nodes']
    assert set(nodes)=={'PostSkiff','PostSkiff_Pigment','SailMast_Pigment','DripL','DripR',*PINS}
    assert stats['draws']<12
    for name,pin in PINS.items():
        assert nodes[name]['parent']==('SailMast' if name=='SailCloth' else 'PostSkiff')
        assert np.allclose(nodes[name]['pivot'],pin)
    assert all(len(np.unique(c))>12 for p,t,c in meshes.values())
    assert [clip['name'] for clip in doc['animations']]==['Row','Stow','Wind']
    raw = path.read_bytes()
    offset = 28+struct.unpack_from('<I',raw,12)[0]
    def values(index):
        acc = doc['accessors'][index]
        block = doc['bufferViews'][acc['bufferView']]
        assert acc['componentType']==5126
        width = {'VEC4':4,'VEC3':3,'SCALAR':1}[acc['type']]
        p = offset + block.get('byteOffset',0) + acc.get('byteOffset',0)
        v = np.frombuffer(raw,'<f4',count=acc['count']*width,offset=p).reshape(-1,width)
        assert np.isfinite(v).all()
        return v
    tracks = {}
    for clip in doc['animations']:
        for channel in clip['channels']:
            sampler = clip['samplers'][channel['sampler']]
            times,track = values(sampler['input']),values(sampler['output'])
            assert np.all(np.diff(times.ravel())>0) and len(times)==len(track)
            target = channel['target']
            key = (clip['name'],doc['nodes'][target['node']]['name'],target['path'])
            assert key not in tracks
            tracks[key] = track
            if key[2]=='rotation':
                assert np.allclose(np.linalg.norm(track,axis=1),1)
    assert tracks['Row','SailCloth','weights'].min()==1
    assert tracks['Stow','SailCloth','weights'][-1,0]==0
    cloth = next(n for n in doc['nodes'] if n['name']=='SailCloth')
    assert doc['meshes'][cloth['mesh']]['extras']['targetNames']==['Reef']
    assert len(doc['meshes'][cloth['mesh']]['primitives'][0]['targets'])==1
    p,f,c = meshes['SailCloth']
    # Verify the exported corner colours after the glTF vertex splits.
    # The two sides must contain the same complete white glyph in XY.
    ink = np.all(np.abs(c[:,:3]-linear('fff6de')[:3])<.0001,axis=1)
    glyph = p[f[ink[f].all(axis=1)]]
    dz = np.cross(glyph[:,1]-glyph[:,0],glyph[:,2]-glyph[:,0])[:,2]
    front,back = [np.unique(glyph[dz*s>0,:,:2].reshape(-1,2),axis=0) for s in SIDES]
    assert len(front)>50 and np.array_equal(front,back), 'incomplete two-sided stamp'
    stats['stampVerticesPerFace'] = len(front)
    stats['clips'] = {'Row':1.84,'Stow':1.03,'Wind':5.1}
    # Sample the real exported blade points, including their off-axis tips.
    stats['hullClearanceLowerBoundM'] = check_interior()
    rails = list(cage_faces(gunwale))
    for name,s in [('OarL',-1),('OarR',1)]:
        v = meshes[name][0]-PINS[name]
        assert np.linalg.norm(v,axis=1).min()<.125
        levels = []
        recovery = tracks['Stow',name,'rotation'][-1]
        assert np.allclose(tracks['Wind',name,'rotation'],recovery)
        for x,y,z,w in [*tracks['Row',name,'rotation'],recovery]:
            rotated = v@np.array(Quaternion((w,x,y,z)).to_matrix()).T+PINS[name]
            levels.append(round(float(rotated[:,1].min()),4))
        assert min(levels)<-.19 and levels[0]>.24 and levels[-1]>1.05
        nodes[name]['lowestYPerRowKey']=levels[:-1]
        nodes[name]['stowedMinY']=levels[-1]
        gap = clearance(rotated[meshes[name][1]],rails)
        assert gap>=.012, (name,'parked oar to gunwale',gap)
        nodes[name]['railClearanceLowerBoundM']=gap
        print(name,'rail clearance >= %.4f m, hull clearance >= %.4f m' %
              (gap,stats['hullClearanceLowerBoundM']))
    stats['sailTargets']=['Reef']
    stats['deck']=.84
    stats['bow']='-Z'
    assert stats['roots']['PostSkiff']['max'][1]>5
    return stats


def pose(state):
    def apply():
        # Use the actual imported NLA actions for the proof, including their
        # conversion back from glTF Y-up to Blender Z-up.
        clip,time = state
        for name in (*PINS,'DripL','DripR'):
            obj = bpy.data.objects[name]
            anim = obj.animation_data
            if anim:
                anim.action = None
                for t in anim.nla_tracks:
                    t.mute = t.name!=clip
            obj.rotation_mode='QUATERNION'
            obj.rotation_quaternion = (1,0,0,0)
            obj.scale = (1,1,1)
        keys = bpy.data.objects['SailCloth'].data.shape_keys
        if keys and keys.animation_data:
            keys.animation_data.action = None
            for track in keys.animation_data.nla_tracks:
                track.mute = track.name!=clip
        scene = bpy.context.scene
        scene.frame_set(round(time*scene.render.fps))
    return apply


if __name__=='__main__':
    boat = {'PostSkiff':ZERO}
    water = (0,0,'5bb7bc')
    def proof(name,target,direction,span,clip,frame,size=(1360,1080)):
        return (name,boat,target,direction,span,size,water,pose((clip,frame)))
    views = [proof('bow',(0,2.62,0),(.38,.26,-10),8.18,'Stow',1.03),
             proof('stern',(0,2.5,0),(5.5,3,10),8.92,'Wind',1.2),
             proof('rowing',(0,2.34,0),(6,6,11),8.74,'Row',.56),
             proof('oarlock',(1.16,1.13,.25),(7,4,6),3.4,'Row',.56),
             proof('release',(2.58,.531,1.09),(3,2.6,9),2.94,'Row',1.23),
             proof('mail',(0,1.19,.98),(3,5,7),4.8,'Stow',1.03)]
    KIT['publish'](OUT,OUT.parents[2]/'.blender-tmp'/'v21_assets'/'skiff',build,verify,views)
