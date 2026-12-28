"""Hefeng • Blender 4.5.9.  All patterns and skin fields are authored in metres,
Y up, +Z forward. L is the animal's own left (+X), not the viewer's left.
Run with --background --factory-startup --python scripts/kit_sugar_glider.py.
"""
from math import pi, tau, sin, cos, sqrt, exp
from pathlib import Path
from functools import lru_cache
import json
import os
import sys
import runpy
import bpy
import bmesh
from mathutils import Vector as V, Euler, Matrix

ROOT = Path(__file__).resolve().parents[1]
TMP = ROOT / '.blender-tmp' / 'v21_assets' / 'sugar_glider'
TMP.mkdir(exist_ok=True, parents=True)
OUT = ROOT / 'public' / 'models' / 'hefeng.glb'
assert bpy.app.version[:3] == (4, 5, 9), bpy.app.version
bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.context.preferences.filepaths.temporary_directory = str(TMP)
scene = bpy.context.scene
basis = Matrix.Rotation(pi/2, 4, 'X')
def xyz(p):
    return (p[0], -p[2], p[1])

def sat(x):
    return max(0., min(1., x))

def fade(a, b, x):
    t = sat((x-a)/(b-a))
    return t*t*(3-2*t)

@lru_cache(None)
def pigment(h):
    def linear(x):
        return x/12.92 if x < .04045 else ((x+.055)/1.055)**2.4
    return tuple(linear(int(h[i:i+2], 16)/255) for i in (0, 2, 4)) + (1.,)

def rgb(c):
    return pigment(c) if isinstance(c, str) else c

def mix(a, b, t):
    return tuple(x+(y-x)*sat(t) for x,y in zip(rgb(a),rgb(b)))

def blend(*terms):
    # Blend skin fields, combining shared joints before selecting the four
    # influences allowed by the runtime's JOINTS_0/WEIGHTS_0 shader.
    d = {}
    for w, field in terms:
        if isinstance(field, str):
            field = {field: 1}
        for k,v in field.items():
            d[k] = d.get(k,0)+w*v
    d = dict(sorted(((k,v) for k,v in d.items() if v>1e-6),
                    key=lambda kv: -kv[1])[:4])
    assert d
    total = sum(d.values())
    return {k:v/total for k,v in d.items()}

def between(a,b,t):
    return blend((1-t,a),(t,b))

fur, light, coal, cream, white = 'AC998B','D0BCAB','392B34','FFF0D4','FFFCED'
warm, cocoa, palm, pink = '78615D','58414A','68454A','F29988'
teal, jade, brass, red = '087779','38C2AB','FFBC4F','D63530'
sides = [(1,'L'),(-1,'R')]
rig = bpy.data.objects.new('Hefeng', bpy.data.armatures.new('Courier'))
scene.collection.objects.link(rig)
bpy.context.view_layer.objects.active = rig
rig.select_set(True)
bpy.ops.object.mode_set(mode='EDIT')
joints = {}
def bone(name, parent, p, end=None):
    b = rig.data.edit_bones.new(name)
    b.head, b.tail = xyz(p), xyz(end or (V(p)+V((0,.062,0))))
    if parent:
        b.parent = rig.data.edit_bones[parent]
        b.use_connect = (b.parent.tail-b.head).length < 1e-5
    joints[name] = V(p)

bone('Pelvis', None, (0,.50,0), (0,.67,0))
bone('Spine','Pelvis',(0,.67,0),(0,.88,0))
bone('Chest','Spine',(0,.88,0),(0,1.035,.042))
bone('Head','Chest',(0,1.035,.042),(0,1.535,.042))
bone('FluteGrip','Head',(0,1.121,.594))
bone('Satchel','Spine',(0,.785,-.246),(0,.57,-.31))
bone('Chime','Satchel',(-.21,.723,-.423),(-.21,.51,-.423))
for s,k in sides:
    bone('Ear'+k,'Head',(s*.322,1.51,.01),(s*.52,1.827,.005))
    for lid in ('Eyelid','LowerLid','Smile'):
        bone(lid+k,'Head',(s*.223,1.316,.456))
    for names, parent, pts in [
        (['Shoulder','UpperArm','Forearm','Wrist','HandTool'], 'Chest',
         [(.19,.9,0),(.307,.943,0),(.672,.943,0),(1.027,.943,0),(1.109,.943,.01)]),
        (['Thigh','Shin','Ankle','Foot'], 'Pelvis',
         [(.15,.50,0),(.36,.30,.044),(.56,.105,0),(.56,.066,.081)])]:
        pts = [(s*x,y,z) for x,y,z in pts]
        for i,name in enumerate(names):
            bone(name+k,parent,pts[i],pts[i+1] if i+1<len(pts) else None)
            parent = name+k
    bone('PatagiumMid'+k,'Spine',(s*.463,.617,-.058))
    bone('PatagiumEdge'+k,'Spine',(s*.739,.528,-.045))
    bone('PatagiumFold'+k,'Pelvis',(s*.562,.318,-.034))
for i in range(7):
    bone('Tail'+str(i+1),'Tail'+str(i) if i else 'Pelvis',
         (0,.49,-.187-.238*i),(0,.49,-.187-.238*(i+1)))
bpy.ops.object.mode_set(mode='OBJECT')

mat = bpy.data.materials.new('Pigment')
mat.diffuse_color = (1,1,1,1)
mat.use_backface_culling = False
mat.use_nodes = True
bsdf = mat.node_tree.nodes.get('Principled BSDF')
bsdf.inputs['Roughness'].default_value = .83
color_node = mat.node_tree.nodes.new('ShaderNodeVertexColor')
color_node.layer_name = 'Color'
mat.node_tree.links.new(color_node.outputs[0],bsdf.inputs['Base Color'])

class Skin:
    def __init__(self,name):
        self.name = name
        self.pts, self.faces, self.colors, self.weights = [],[],[],[]
        self.islands = 0

    def v(self,p,c,w):
        i = len(self.pts)
        self.pts.append(xyz(p))
        self.colors.append(rgb(c))
        self.weights.append({w:1.} if isinstance(w,str) else w)
        return i

    def strip(self,a,b,loop=True):
        n = len(a)
        for i in range(n if loop else n-1):
            j = (i+1)%n
            self.faces.append((a[i],a[j],b[j],b[i]))

    def loft(self,rings):
        self.islands += 1
        for a,b in zip(rings,rings[1:]):
            self.strip(a,b)
        self.faces.extend([tuple(reversed(rings[0])),tuple(rings[-1])])

    def finish(self):
        mesh = bpy.data.meshes.new(self.name+'Surface')
        mesh.from_pydata(self.pts,[],self.faces)
        assert not mesh.validate(), self.name
        bm = bmesh.new()
        bm.from_mesh(mesh)
        bmesh.ops.recalc_face_normals(bm,faces=list(bm.faces))
        assert all(e.is_manifold and e.is_contiguous for e in bm.edges), self.name
        # Each loft and each double-wall wing is a closed oriented component.
        # Check signed volume per component (large pieces can't mask small ones).
        for f in bm.faces:
            f.tag = False
        count = 0
        for seed in bm.faces:
            if seed.tag:
                continue
            count += 1
            todo,part = [seed],[]
            seed.tag = True
            while todo:
                f = todo.pop()
                part.append(f)
                for e in f.edges:
                    for other in e.link_faces:
                        if not other.tag:
                            other.tag = True
                            todo.append(other)
            vol = sum(f.normal.dot(f.calc_center_median())*f.calc_area() for f in part)
            assert abs(vol)>1e-11, self.name
            if vol<0:
                bmesh.ops.reverse_faces(bm,faces=part)
        assert count==self.islands and all(v.is_manifold for v in bm.verts), (count,self.islands)
        bm.to_mesh(mesh)
        bm.free()
        layer = mesh.color_attributes.new(name='Color',type='FLOAT_COLOR',domain='POINT')
        for v,c in zip(layer.data,self.colors):
            v.color = c
        mesh.color_attributes.active_color_index = 0
        mesh.materials.append(mat)
        for f in mesh.polygons:
            f.use_smooth = True
        obj = bpy.data.objects.new(self.name,mesh)
        scene.collection.objects.link(obj)
        obj.parent = rig
        groups = {}
        for i,field in enumerate(self.weights):
            for name,w in field.items():
                assert w>0 and name in joints
                if name not in groups:
                    groups[name] = obj.vertex_groups.new(name=name)
                groups[name].add([i], w, 'REPLACE')
        for v in mesh.vertices:
            assert 1<=len(v.groups)<=4 and abs(sum(g.weight for g in v.groups)-1)<1e-5
        obj.modifiers.new('Courier skin','ARMATURE').object = rig
        print(self.name,len(mesh.vertices),'weighted vertices,',count,'closed components')
        return obj

def oval(m,p,r,c,w,n=12,h=8,rot=(0,0,0)):
    R = Euler(rot).to_matrix()
    rings = []
    for j in range(h+1):
        b = (j/h-.5)*3.045
        rings.append([m.v(V(p)+R@V((r[0]*cos(b)*sin(a),r[1]*sin(b),r[2]*cos(b)*cos(a))),
                          c(b,a) if callable(c) else c, w(b,a) if callable(w) else w)
                      for a in (tau*i/n for i in range(n))])
    m.loft(rings)

def tube(m,points,r,c,w,n=8):
    path = list(map(V,points))
    rings, axis = [], V((0,0,1))
    for j,p in enumerate(path):
        t = (path[min(j+1,len(path)-1)]-path[max(j-1,0)]).normalized()
        if abs(t.dot(axis))>.98:
            axis = V((1,0,0))
        a = t.cross(axis).normalized()
        axis = a.cross(t).normalized()
        size = r[j] if isinstance(r,list) else r
        rings.append([m.v(p+size*(cos(i*tau/n)*a+sin(i*tau/n)*axis),
                        c[j] if isinstance(c,list) else c,w[j] if isinstance(w,list) else w) for i in range(n)])
    m.loft(rings)

def leather(m,p,size,c,w,rot=(0,0,0),bevel=.022):
    x,y,z = [v/2 for v in size]
    b = min(bevel,x*.8,y*.8,z*.8)
    R = Euler(rot).to_matrix()
    rings = []
    for h,d in [(-z,b),(-z+b*.38,b*.18),(-z+b,0),(z-b,0),(z,b)]:
        rings.append([m.v(V(p)+R@V((sx*(x-b*1.25+(b*1.25-d)*cos(a)),sy*(y-b*1.25+(b*1.25-d)*sin(a)),h)),c,w)
                      for sx,sy,rev in [(1,1,0),(-1,1,1),(-1,-1,0),(1,-1,1)]
                      for a in ([pi/2,pi/4,0] if rev else [0,pi/4,pi/2])])
    m.loft(rings)

def trunk(y):
    return between('Pelvis','Spine',fade(.47,.685,y)) if y<.685 else between('Spine','Chest',fade(.685,.925,y))

body = Skin('Pelage')
# Pear-shaped torso. The back stripe shares the actual skin, even on the nape.
rings = []
TORSO = [(.262,.056,.07,-.016),(.293,.172,.156,-.02),(.36,.252,.225,-.015),
                   (.451,.295,.269,0),(.555,.31,.282,0),(.68,.304,.277,0),(.8,.293,.25,0),
                   (.89,.284,.23,.006),(.956,.246,.206,.02),(1.046,.204,.185,.034),(1.12,.134,.132,.045)]
for y,rx,rz,z in TORSO:
    row = []
    for i in range(36):
        a = tau*i/36
        color = mix(mix(fur,light,cos(a)*.8+.29),cream,fade(.34,.56,cos(a)))
        if cos(a)<0:
            color = mix(color,coal,fade(.084,.045,abs(rx*sin(a))))
        row.append(body.v((rx*sin(a),y,z+rz*cos(a)),color,trunk(y)))
    rings.append(row)
body.loft(rings)

# Longitudinal sections over the brow and down the nape keep the dark blaze
# continuous across the crown, with a taper just above the nose.
rings = []
for i in range(49):
    a = tau*i/49
    row = []
    for j in range(45):
        t = j/22-1
        b = 1.563*(.44*t+.56*t*abs(t))
        x = .478*sin(b)*(1-.072*cos(a)*cos(b))
        y = 1.355+.414*cos(a)*cos(b)
        z = .059+.419*sin(a)*cos(b)
        snout = exp(-((x/.203)**2+((y-1.251)/.137)**2))
        z += .108*snout*max(0,sin(a))
        y -= .016*snout
        cheek = fade(1.45,1.213,y+.035*cos(12*x))*fade(-.19,.13,z)
        col = mix(mix(fur,light,.22+.47*sin(a)),cream,cheek)
        width = .071+.025*max(0,cos(a))
        if z>.15:
            width *= .22+.78*fade(1.285,1.61,y)
        if z<.10 or y>1.28:
            col = mix(col,coal,fade(width+.017,width-.013,abs(x))*max(fade(1.281,1.413,y),fade(.1,0,z)))
        row.append(body.v((x,y,z),col,'Head'))
    rings.append(row)
# This loft closes in longitude rather than across the facial meridians.
body.islands += 1
for i,row in enumerate(rings):
    body.strip(row,rings[(i+1)%len(rings)],False)
for j in (0,-1):
    body.faces.append(tuple(row[j] for row in rings))

for s,k in sides:
    # Cupped double-wall pinna with rolled dark velvet rim and warm concha.
    rings = []
    for radius,depth,c in [(.055,-.091,warm),(.48,-.077,warm),(.84,-.046,cocoa),
                           (.98,.002,coal),(1,.039,coal),(.94,.073,cocoa),(.83,.089,light),
                           (.77,.082,'FEC3A1'),(.70,.06,pink),(.53,.018,'D86E66'),
                           (.29,-.004,'9D4952'),(.046,-.007,'A45052')]:
        row = []
        for i in range(22):
            a = tau*i/22
            dx = .169*radius*sin(a)*(1+.13*cos(a))
            dy = .221*radius*cos(a)
            p = (s*(.423+dx+.41*dy),1.639+dy-.235*dx,.014+depth-.30*dx)
            row.append(body.v(p,c,between('Head','Ear'+k,fade(1.426,1.585,p[1]))))
        rings.append(row)
    body.loft(rings)
    # Cream sideburn, mahogany eye mask and tapered temple stripe.
    oval(body,(s*.291,1.213,.301),(.183,.138,.145),cream,'Head',16,9,(0,s*.43,s*.08))
    oval(body,(s*.247,1.337,.375),(.178,.184,.096),cocoa,
         between('Eyelid'+k,'LowerLid'+k,.5),18,10,(0,s*.49,-s*.25))
    tube(body,[(s*.295,1.387,.358),(s*.326,1.435,.319),(s*.365,1.493,.227),(s*.365,1.537,.143)],
         [.065,.051,.037,.008],cocoa,'Eyelid'+k,10)
    oval(body,(s*.191,1.512,.383),(.090,.029,.032),cream,'Head',12,6,(0,s*.45,-s*.18))
    # Split the lids through a shared equator. Both catchlights ride the
    # appropriate lid so neither hangs in the air during a blink.
    def lids(b,a):
        return between('LowerLid'+k,'Eyelid'+k,fade(-.13,.13,b))
    def eye(b,a):
        return mix('151323','774238',fade(-.32,-1.24,b))
    oval(body,(s*.223,1.316,.451),(.136,.145,.093),eye,lids,24,14,(0,s*.395,0))
    for dx,dy,r,side,col in [(-.044,.059,.038,'Eyelid',white),(.041,-.048,.016,'LowerLid','FFE4BA')]:
        # Intersect the eye ellipsoid along the viewer ray. Both glints
        # retain a fixed screen offset despite opposite socket inclinations.
        lo,hi = 0,.16
        for _ in range(16):
            dz = (lo+hi)/2
            v = Euler((0,-s*.395,0)).to_matrix()@V((dx,dy,dz))
            if (v.x/.136)**2+(v.y/.145)**2+(v.z/.093)**2<1:
                lo = dz
            else:
                hi = dz
        oval(body,(s*.223+dx,1.316+dy,.452+lo),(r,r,r*.47),col,side+k,14,8,(0,s*.28,0))
    tube(body,[(s*.223+.113*u,1.347-.049*u*u,.497-.060*u*s-.027*u*u) for u in [-1,-.66,-.33,0,.33,.66,1]],
         [.004,.012,.014,.014,.014,.012,.004],coal,'Smile'+k,7)
    oval(body,(s*.33,1.19,.429),(.068,.027,.02),'F6937F','Head',12,6,(0,s*.53,s*.12))
    for i in range(2):
        oval(body,(s*(.312+i*.032),1.192,.449-.017*i),(.006,.014,.006),'FFD2AC','Head',6,4,(0,0,-.38))
    oval(body,(s*.067,1.203,.474),(.112,.083,.082),white,'Head',14,8)
    tube(body,[(0,1.216,.558),(s*.027,1.19,.556),(s*.062,1.187,.557),(s*.089,1.202,.552)],
         [.008,.009,.008,.003],coal,'Head',7)
    for j in range(2):
        oval(body,(s*(.116+j*.024),1.232-j*.022,.545-j*.009),(.007,)*3,warm,'Head',6,4)
oval(body,(0,1.252,.553),(.06,.04,.032),palm,'Head',14,8)
oval(body,(0,1.263,.568),(.054,.032,.025),pink,'Head',14,7)
oval(body,(-.014,1.275,.59),(.019,.007,.004),'FFD8C0','Head',8,4)

def arm_skin(k,u):
    # Shared exactly by the leading seam of the patagium and forelimb.
    if u<.195:
        return between('Shoulder'+k,'UpperArm'+k,fade(.0,.185,u))
    if u<.78:
        return between('UpperArm'+k,'Forearm'+k,fade(.432,.682,u))
    return between('Forearm'+k,'Wrist'+k,fade(.836,1.02,u))

def leg_skin(k,u):
    if u<.245:
        return between('Pelvis','Thigh'+k,fade(-.125,.237,u))
    if u<.765:
        return between('Thigh'+k,'Shin'+k,fade(.32,.69,u))
    return between('Shin'+k,'Ankle'+k,fade(.807,1.02,u))

for s,k in sides:
    for leg in (False,True):
        rings = []
        for u in [-.05,0,.085,.18,.3,.405,.485,.55,.64,.735,.825,.917,1,1.025]:
            row = []
            if leg:
                p = V((s*(.15+.41*u),.50-.395*u,.044*sin(pi*u)))
                r = .145-.082*u+.013*sin(tau*u)
                a,b = V((s*.694,.72,0)),V((0,0,1))
                w = leg_skin(k,u)
            else:
                p = V((s*(.211+.816*u),.943,0))
                r = .113-.056*u+.008*sin(tau*u+.91)
                a,b = V((0,1,0)),V((0,0,1))
                w = arm_skin(k,u)
            if u>1 or u<0:
                r *= .55
            for i in range(12):
                t = tau*i/12
                c = mix(mix(warm,fur,.6+.4*cos(t)),cream,fade(.17,.86,sin(t)))
                row.append(body.v(p+r*(cos(t)*a+sin(t)*b),mix(c,palm,fade(.76,.98,u)),w))
            rings.append(row)
        body.loft(rings)
    oval(body,(s*1.081,.944,0),(.107,.077,.065),palm,'Wrist'+k,12,7)
    oval(body,(s*.56,.074,.077),(.102,.074,.149),palm,'Foot'+k,14,8)
    for j in range(4):
        q = j-1.5
        x = 1.208-.024*q*q
        tube(body,[(s*1.119,.943+.029*q,.021),(s*(x-.023),.943+.039*q,.042),
                   (s*x,.938+.042*q,.047),(s*(x+.009),.936+.042*q,.043)],
             [.024,.026,.018,.004],[palm,'A76760','EDA189','FFD9A9'],'Wrist'+k,7)
        z = .252-.017*q*q
        tube(body,[(s*(.56+.035*q),.066,.136),(s*(.56+.044*q),.058,z-.037),
                   (s*(.56+.047*q),.049,z-.008),(s*(.56+.047*q),.035,z)],
             [.029,.032,.022,.006],[palm,'8F5351','D58070','FFCF99'],'Foot'+k,7)

    # A single connected double skin, 18 chordwise by 14 spanwise cells.
    # The last three columns tighten into a rolled cream guard-hair fringe.
    wing = Skin('Patagium'+k)
    us = [i/12 for i in range(12)]+[.947,.976,1.]
    sheets = []
    for face in (-1,1):
        rows = []
        for j in range(19):
            v = j/18
            row = []
            for u in us:
                ax,ay = .211+.816*u,.943
                lx,ly = .15+.41*u,.50-.395*u
                x = ax+(lx-ax)*v+sin(pi*v)*(.069*(1-u)-.050*u)
                y = ay+(ly-ay)*v
                drape = sin(pi*u)*sin(pi*v)
                z = .044*v*sin(pi*u)-.047*sin(pi*v)*u-.055*drape
                z += .009*sin(5*pi*u+v)*drape + face*(.009+.009*drape+.005*fade(.93,.98,u))
                # Exact arm/leg locks on the boundaries. Rib, sail and free
                # edge form three smoothly overlapping longitudinal bands.
                mid = between('PatagiumMid'+k,'PatagiumEdge'+k,fade(.49,1,u))
                inside = between(trunk(y),mid,fade(.0,.45,u))
                # A lower pleat tucks into the haunch. Restrict the control
                # to the free web so both anatomical seams remain exact.
                pleat = fade(.49,.78,v)*fade(.22,.81,u)
                inside = between(inside,'PatagiumFold'+k,pleat)
                w = between(inside,arm_skin(k,u),fade(.36,0,v)) if v<.5 else between(inside,leg_skin(k,u),fade(.724,1,v))
                c = mix('77605A','473741',.33*u+.5*drape) if face<0 else mix('F2D6B4','BA8978',.74*drape)
                c = mix(c,'DBAE88',fade(.816,.96,u))
                c = mix(c,cream,fade(.94,.976,u))
                row.append(wing.v((s*x,y,z),c,w))
            if rows:
                wing.strip(rows[-1],row,False)
            rows.append(row)
        sheets.append(rows)
    for end in [0,-1]:
        wing.strip(sheets[0][end],sheets[1][end],False)
        wing.strip(*[[r[end] for r in sheet] for sheet in sheets],False)
    wing.islands = 1
    wing.finish()

tail = Skin('BrushTail')
rings = []
for i in range(44):
    t = i/43
    r = (.081+.073*sin(pi*t)**.69+.021*t)*sqrt(1-fade(.855,1.007,t)**2)
    a = 7*t-.5
    w = between('Tail'+str(max(1,int(a)+1)),'Tail'+str(min(7,max(1,int(a)+2))),
                fade(0,1,a-int(a)) if a>0 else 0)
    if t<.085:
        w = between('Pelvis',w,.5+.5*fade(0,.085,t))
    row = []
    for j in range(20):
        b = tau*j/20
        v = t+.009*sin(b*5)
        col = mix('8D776E',light,.56-.44*cos(b))
        col = mix(col,coal,fade(.72,1,cos(b))*(1-fade(.02,.30,t)))
        col = mix(col,'E2CFB6',.56*fade(.619,.683,v))
        col = mix(col,coal,fade(.69,.748,v))
        row.append(tail.v((r*sin(b),.49+r*cos(b),-.187-t*1.666),col,w))
    rings.append(row)
tail.loft(rings)
tail.finish()

# A thin, fitted leather ribbon. Sample the same angular facets and the
# same interpolation of trunk weights as the fur, including the buckle.
def saddle_vertex(a,y,relief,color):
    j = next(i for i,row in enumerate(TORSO) if row[0]>=y)
    lo,hi = TORSO[j-1][0],TORSO[j][0]
    t = (y-lo)/(hi-lo)
    u = (a%tau)*36/tau
    i = int(u)
    def surface(row):
        def point(k):
            x,zneg,h = body.pts[row*36+k%36]
            return V((x,h,-zneg))
        return point(i).lerp(point(i+1),u-i)
    p = surface(j-1).lerp(surface(j),t)
    return body.v(p+V((sin(a),0,cos(a)))*relief,color,between(trunk(lo),trunk(hi),t))


def saddle():
    # Pass below the trailing edge of the membrane at the haunch before
    # turning up the back. Both ends disappear under the scarf or flap.
    guide = [(-.80,.957),(-.49,.882),(0,.776),(.408,.636),(.426,.44),
             (.55,.319),(.93,.279),(1.57,.271),(2.19,.285),(2.52,.398),(2.73,.566),(2.94,.635)]
    def section(i,t):
        # Cubic Hermite with shared tangents at the guide points.
        a,b,c,d = [V(guide[max(0,min(len(guide)-1,k))]) for k in range(i-1,i+3)]
        return b+(c-a)*(.5*t)+(a*2-b*5+c*4-d)*(.5*t*t)+(d-a+(b-c)*3)*(.5*t**3)
    route = [section(i,k/8) for i in range(len(guide)-1) for k in range(8)]+[V(guide[-1])]
    def fitted(j,w,h,c):
        da,dy = route[min(len(route)-1,j+1)]-route[max(0,j-1)]
        length = sqrt((.29*da)**2+dy**2)
        a,y = route[j]
        w *= .21+.79*fade(.27,.44,y)
        return saddle_vertex(a-w*dy/(length*.29),y+w*.29*da/length,h,c)
    rings = []
    for j in range(len(route)):
        rings.append([fitted(j,w,h,c) for w,h,c in (
            (-.029,-.002,'683327'),(-.029,.005,'733823'),(-.025,.010,'A45430'),
            (-.022,.011,'E19350'),(-.019,.011,'83442A'),(.019,.011,'83442A'),
            (.023,.010,'AE5A34'),(.029,.005,'733823'),(.029,-.002,'683327'))])
    body.loft(rings)
    underside = [r[i] for r in rings for i in (0,-1)]
    for first,last,left,right in ((18,19,-.036,.036),(22,23,-.036,.036),
                                  (19,22,-.036,-.024),(19,22,.024,.036)):
        body.loft([[fitted(j,w,h,brass) for w,h in
                    ((left,.007),(left,.019),(right,.019),(right,.007))]
                   for j in range(first,last+1)])
    return underside


strap_start = len(body.pts)
strap_lining = saddle()
strap_end = len(body.pts)
# Turquoise neckerchief.
scarf = []
for h,r,c in [(.906,.26,teal),(.932,.309,teal),(.968,.315,'149D94'),(.993,.306,jade),(1.04,.247,teal)]:
    scarf.append([body.v((r*sin(a),h-.024*cos(a+.52),.016+r*.89*cos(a)),c,'Chest')
                  for a in [tau*i/28 for i in range(28)]])
body.loft(scarf)
oval(body,(-.209,.909,.223),(.081,.069,.064),teal,'Chest',10,6)
oval(body,(-.216,.91,.278),(.046,.046,.021),brass,'Chest',12,6)
for i in range(2):
    oval(body,(-.222-.045*i,.834,.231-i*.051),(.05,.116-.018*i,.024),[teal,jade][i],'Chest',10,6,(.1,-.39,-.12-i*.48))
# A face tag survives UV projection without mistaking coral inner ears for fabric.
pelage = body.finish().data
study = pelage.attributes.new('Study', 'INT', 'FACE')
study.data.foreach_set('value', [6 if f.vertices[0] >= strap_start else 7 for f in pelage.polygons])

bag = Skin('LetterBag')
B = 'Satchel'
leather(bag,(0,.69,-.332),(.482,.337,.168),'73392A',B,bevel=.061)
leather(bag,(0,.681,-.38),(.452,.297,.124),'C16530',B,bevel=.048)
leather(bag,(.081,.84,-.399),(.333,.216,.033),'FFE4AD',B,(0,0,.225),.011)
tube(bag,[(-.093,.908,-.42),(.061,.849,-.422),(.217,.98,-.422)],.007,'C87A4B',B,6)
leather(bag,(.184,.933,-.428),(.047,.052,.011),teal,B,(0,0,.225),.003)
leather(bag,(0,.752,-.448),(.469,.169,.068),'E99042',B,bevel=.029)
tube(bag,[(-.216,.718,-.478),(-.164,.693,-.483),(0,.684,-.484),(.164,.693,-.483),(.216,.718,-.478)],
     .009,'9D4825',B,7)
for i in range(8):
    x = (i-3.5)*.048
    tube(bag,[(x-.011,.565,-.442),(x+.011,.565,-.442)],.004,'FFE5A9',B,5)
leather(bag,(0,.682,-.495),(.09,.135,.028),'914225',B,bevel=.011)
for y,z,r,c in [(.668,-.512,.048,'773829'),(.671,-.52,.04,brass),(.68,-.534,.021,'FFE189')]:
    oval(bag,(0,y,z),(r,r,r*.48),c,B,12,6)
for s,k in sides:
    oval(bag,(s*.192,.786,-.483),(.014,.014,.008),brass,B,8,5)
C = 'Chime'
tube(bag,[(-.19,.786,-.493),(-.249,.735,-.475),(-.267,.667,-.466),(-.246,.624,-.47),
          (-.226,.669,-.461),(-.226,.713,-.465),(-.25,.733,-.472)],.009,red,C,7)
oval(bag,(-.247,.621,-.467),(.022,.022,.022),red,C,8,5)
rings = []
for y,r,c in [(.61,.016,brass),(.597,.043,jade),(.567,.057,'35A7AB'),(.54,.059,teal),(.525,.064,brass),(.517,.06,'FEDE86')]:
    rings.append([bag.v((-.247+r*cos(a),y,-.467+r*sin(a)),c,C) for a in [tau*i/12 for i in range(12)]])
bag.loft(rings)
tube(bag,[(-.247,.526,-.467),(-.247,.451,-.467)],.006,red,C,6)
leather(bag,(-.247,.441,-.467),(.046,.10,.009),red,C,(0,0,-.162),.003)
leather(bag,(-.247,.441,-.474),(.021,.021,.007),brass,C,(0,0,.6),.002)
bag.finish()

hat = Skin('Hat')
def brim(r,a,y):
    # Recess the brim around the pinnae, keeping the visor wide at the front.
    x = (r-.93*max(0,r-.249)*(1-fade(.22,.69,abs(sin(a)))))*cos(a)
    return (x,y+.045*x,.051+.92*r*sin(a))

rings = []
for y,r,c in [(1.707,.421,'BA712E'),(1.72,.465,'E4A341'),(1.74,.461,'FED279'),(1.754,.385,'F7BB52'),
              (1.766,.302,'FFDA77'),(1.782,.281,red),(1.823,.269,'EC4832'),(1.83,.265,'FFC863'),
              (1.88,.227,'E8A445'),(1.91,.175,'F7BE54'),(1.917,.066,'FFDD85')]:
    rings.append([hat.v(brim(r,a,y),c,'Head') for a in [tau*i/48 for i in range(48)]])
hat.loft(rings)
for i in range(2):
    r = .348+i*.065
    tube(hat,[brim(r,a,1.766-i*.012) for a in [tau*j/48 for j in range(49)]],
         .005,'DA9039','Head',5)
for i in range(2):
    oval(hat,(-.198-.052*i,1.838,.236),(.026,.087,.017),[teal,jade][i],'Head',8,5,(0,-.52,.2+i*.84))
oval(hat,(-.17,1.8,.265),(.037,.037,.023),brass,'Head',10,6)
hat_obj = hat.finish()

flute = Skin('Flute')
tube(flute,[(-.352,1.121,.594),(.49,1.121,.594)],.033,'E5A138','FluteGrip',12)
for x in [-.318,-.274,.422,.454]:
    tube(flute,[(x,1.121,.594),(x+.017,1.121,.594)],.037,red,'FluteGrip',10)
for i in range(5):
    oval(flute,(.057+i*.065,1.13,.625),(.011,.011,.006),coal,'FluteGrip',7,4)
flute_obj = flute.finish()

# No preview cameras, poses or lighting are exported.
bpy.context.view_layer.update()
runpy.run_path(str(Path(__file__).with_name('gouache_atlas.py')))['bake_scene']('hefeng')
status = bpy.ops.export_scene.gltf(filepath=str(TMP/'hefeng.glb'),export_format='GLB',export_skins=True,
    export_yup=True,export_vertex_color='ACTIVE',export_texcoords=True,export_animations=False,
    export_cameras=False,export_lights=False,export_all_influences=False,export_extras=False)
assert status == {'FINISHED'}
data = (TMP/'hefeng.glb').read_bytes()
print('GLB:',len(data),'bytes',flush=True)
assert len(data)<=1_200_000, len(data)

# Preview the actual modifier stack, with the same neutral-axis joint convention
# and two-link pole-vector solve used in sugarGliderAvatar.ts.
def pose(name, rot=(0,0,0), offset=(0,0,0), scale=(1,1,1)):
    p = joints[name]
    local = Matrix.Translation(p+V(offset)) @ (rot if isinstance(rot,Matrix) else Euler(rot).to_matrix()).to_4x4()
    delta = local @ Matrix.Diagonal((*scale,1)) @ Matrix.Translation(-p)
    b = rig.pose.bones[name]
    rest = b.bone.matrix_local
    b.matrix_basis = rest.inverted() @ basis @ delta @ basis.inverted() @ rest

def limb(a,b,c,target,pole,finish):
    A,B,C = joints[a],joints[b],joints[c]
    d = V(target)-A
    x,y = (B-A).length,(C-B).length
    dist = min(d.length,x+y-.0002)
    d.normalize()
    m = (x*x-y*y+dist*dist)/(2*dist)
    n = (V(pole)-d*V(pole).dot(d)).normalized()
    elbow = d*m+n*sqrt(max(0,x*x-m*m))
    r = (B-A).rotation_difference(elbow).to_matrix()
    q = (C-B).rotation_difference(d*dist-elbow).to_matrix()
    pose(a,r)
    pose(b,r.inverted()@q)
    pose(c,q.inverted()@Euler(finish).to_matrix())

hat_obj.hide_render = flute_obj.hide_render = True
scene.render.engine = 'CYCLES'
scene.cycles.samples = 6
scene.cycles.max_bounces = 3
scene.cycles.use_denoising = True
scene.render.resolution_x = scene.render.resolution_y = 760
scene.render.resolution_percentage = 100
scene.render.image_settings.file_format = 'PNG'
scene.view_settings.view_transform = 'AgX'
scene.view_settings.look = 'AgX - Medium High Contrast'
scene.world = bpy.data.worlds.new('Harbour sky')
scene.world.use_nodes = True
scene.world.node_tree.nodes.get('Background').inputs['Color'].default_value = (.46,.65,.74,1)
scene.world.node_tree.nodes.get('Background').inputs['Strength'].default_value = .74
def aim(obj,p,target):
    obj.location = xyz(p)
    obj.rotation_euler = (V(xyz(target))-obj.location).to_track_quat('-Z','Y').to_euler()
for p,power,col,r in [((-3,5,4),360,(1,.87,.73),4),((3,3,-4),460,(1,.81,.6),3),((1,1,3),60,(.74,.88,1),3)]:
    lamp = bpy.data.lights.new('Silk','AREA')
    lamp.energy, lamp.color, lamp.shape, lamp.size = power,col,'DISK',r
    o = bpy.data.objects.new('Silk',lamp)
    scene.collection.objects.link(o)
    aim(o,p,(0,.9,0))
camera = bpy.data.objects.new('Portrait',bpy.data.cameras.new('Portrait'))
scene.collection.objects.link(camera)
scene.camera = camera
camera.data.type = 'ORTHO'
bpy.ops.mesh.primitive_plane_add(size=200,location=(0,0,-.016))
ground = bpy.context.object
ground.location.z = -.002
ground.data.materials.append(bpy.data.materials.new('Sea glass'))
ground.data.materials[0].diffuse_color = (.24,.48,.49,1)
views = [('stand',(0,1.43,6),(0,.948,0),2.16),
         ('glide',(1.94,6,2.0),(0,.76,-.23),3.48),
         ('run',(5,1.6,1.52),(0,.79,-.36),2.96)]
samples = {}
if os.getenv('VITE_HEFENG_PREVIEW')=='1':
    samples = json.loads((TMP/'poses.json').read_text())
    views += [('dive',(-2,4,-4),(0,.79,-.29),3.3),('flute',(2,2.4,6),(-.15,.86,0),2.48)]
elif '--render' not in sys.argv:
    views = []


def check_strap(mode):
    from mathutils.bvhtree import BVHTree
    deps = bpy.context.evaluated_depsgraph_get()
    def surface(name,keep=None):
        mesh = bpy.data.objects[name].evaluated_get(deps).data
        triangles = [tuple(f.vertices) for f in mesh.loop_triangles
                     if keep is None or all(i in keep for i in f.vertices)]
        assert triangles
        return BVHTree.FromPolygons([v.co[:] for v in mesh.vertices],triangles,all_triangles=True),mesh
    belt,mesh = surface('Pelage',range(strap_start,strap_end))
    fur,_ = surface('Pelage',range(len(TORSO)*36))
    distance = max(fur.find_nearest(mesh.vertices[i].co)[3] for i in strap_lining)
    assert distance < .005, (mode,'strap lining distance',distance)
    for _,k in sides:
        wing,_ = surface('Patagium'+k)
        hits = belt.overlap(wing)
        assert not hits,(mode,k,'belt/wing',len(hits))
    print(mode,'no belt/wing overlap, max lining distance %.2f mm' % (1000*distance))


for mode,eye,look,size in views:
    for b in rig.pose.bones:
        b.matrix_basis = Matrix.Identity(4)
    fly, run = mode=='glide', mode=='run'
    ground.hide_render = fly
    pitch = 1.37 if fly else .76 if run else 0.
    pose('Pelvis',(pitch,0,0),(0,.35 if fly else -.058 if run else 0,0))
    pose('Head',(-pitch*.81,0,0))
    for s,k in sides:
        pose('Ear'+k,(-.48 if fly else -.21 if run else 0,0,0))
        target = (s*1.017,1.013,.03) if fly else (s*.428,.436,.188)
        if run:
            target = V((0,.50,0))+Matrix.Rotation(-pitch,3,'X')@V((s*.356,-.235+.084*(s+1),.44-.24*s))
        limb('UpperArm'+k,'Forearm'+k,'Wrist'+k,target,(s*.26,-.41,-1),(0,0,-s*(.05 if fly else 1.24)))
        foot = (s*.56,.105,0) if fly else (s*.197,.106+.09*(s+1)/2,(-.24*s if run else 0)) if run else (s*.197,.106,0)
        if run:
            foot = V((0,.50,0))+Matrix.Rotation(-pitch,3,'X')@(V(foot)-V((0,.442,0)))
        limb('Thigh'+k,'Shin'+k,'Ankle'+k,foot,(s*.27,0,1),(.6 if fly else -pitch,0,0))
        if not fly:
            p = V((s*.164,.422,-.011))
            pose('PatagiumFold'+k,offset=p-joints['PatagiumFold'+k],scale=(.18,.33,.45))
        for edge in (True,False):
            name = ('PatagiumEdge' if edge else 'PatagiumMid')+k
            if fly:
                pose(name,offset=(0,.027,-.047 if edge else -.099))
            else:
                p = (s*.314,.481,-.125) if edge else (s*.282,.552,-.112)
                pose(name,offset=V(p)-joints[name],scale=(.23,.72,1))
    for i in range(7):
        curve = [-.12,.22,.32,.34,.29,.23,.18] if run else [-.09,.09,.32,.35,.35,.34,.35]
        pose('Tail'+str(i+1),((-pitch if i==0 else 0)+(.053*cos(i) if fly else curve[i]),
                              .082*sin(i-1) if fly else -.26 if i<3 else .061,0))
    if mode in samples:
        # Transform runtime local matrices from parallel game axes into each
        # joint's authored Blender bind basis; no pose is baked into the GLB.
        for name,values in samples[mode].items():
            b = rig.pose.bones[name]
            local = Matrix([values[i:i+4] for i in range(0,16,4)]).transposed()
            parent = joints[b.parent.name] if b.parent else V((0,0,0))
            delta = Matrix.Translation(parent) @ local @ Matrix.Translation(-joints[name])
            rest = b.bone.matrix_local
            b.matrix_basis = rest.inverted() @ basis @ delta @ basis.inverted() @ rest
        ground.hide_render = mode in ('glide','dive')
        hat_obj.hide_render = flute_obj.hide_render = mode!='flute'
        check_strap(mode)
    if any(arg.startswith('view=') for arg in sys.argv) and 'view='+mode not in sys.argv:
        continue
    aim(camera,eye,look)
    camera.data.ortho_scale = size
    scene.render.filepath = str(TMP/(mode+'.png'))
    bpy.ops.render.render(write_still=True)

OUT.parent.mkdir(parents=True,exist_ok=True)
os.replace(TMP/'hefeng.glb', OUT)
