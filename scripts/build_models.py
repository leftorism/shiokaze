"""The archipelago's model kit. Author in game metres (+Y up, +Z faces the viewer)."""
from pathlib import Path
from math import sin, cos, pi, tau
from collections import defaultdict
import bpy
import bmesh
from mathutils import Vector, Euler

OUT = Path(__file__).resolve().parents[1] / 'public' / 'models'
OUT.mkdir(parents=True, exist_ok=True)
assert bpy.app.version[:3] == (4, 5, 9), bpy.app.version
print("Model workshop:", bpy.app.version_string)
bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene
buffers = defaultdict(lambda: ([], [], []))
ink, ivory, red, gold, tea, teak = '352334','fff1cc','e54229','ffbe48','208979','844127'
fur, amber, chestnut, blush = 'c36a31','f59b45','703626','fa9773'
tile, navy, wood, white, moss = '306472','214159','ce8545','fffdf1','719746'
def linear(value):
    def channel(i):
        t = int(value[i:i+2], 16) / 255
        return t / 12.92 if t < .04045 else ((t+.055)/1.055)**2.4
    return (channel(0), channel(2), channel(4), 1)
def xyz(v):
    return (v[0], -v[2], v[1])
def joint(name, parent=None, p=(0,0,0)):
    obj = bpy.data.objects.new(name, None)
    scene.collection.objects.link(obj)
    obj.parent = parent
    obj.location = xyz(p)
    return obj

# Disconnected control cages in each moving part share modifiers. Colours stay
# on their own islands, so even a multicoloured skiff is one glTF primitive.
def cage(node, color, verts, faces, style='soft', material='Pigment'):
    points, polys, colors = buffers[node, material, style]
    offset = len(points)
    points.extend(xyz(v) for v in verts)
    polys.extend(tuple(i+offset for i in f) for f in faces)
    colors.extend([linear(color)] * len(verts))

def loft(node, color, rings, style='soft', material='Pigment', caps=True):
    n = len(rings[0])
    faces = []
    for k in range(len(rings)-1):
        for i in range(n):
            j = (i+1)%n
            faces.append((k*n+i,k*n+j,(k+1)*n+j,(k+1)*n+i))
    if caps:
        faces.extend((tuple(reversed(range(n))), tuple(range((len(rings)-1)*n,len(rings)*n))))
    cage(node, color, sum(rings, []), faces, style, material)

def lathe(node, color, p, profile, n=16, style='soft', material='Pigment'):
    x,y,z = p
    loft(node, color, [[(x+r*cos(a*tau/n), y+h, z+r*sin(a*tau/n)) for a in range(n)]
                       for h,r in profile], style, material)

def oval(node, color, p, scale, roll=0, tilt=0, detail=10, material='Pigment'):
    m = Euler((tilt,0,roll)).to_matrix()
    def point(a,b):
        return Vector(p)+m @ Vector((scale[0]*1.08*cos(a)*cos(b),scale[1]*1.04*sin(b),scale[2]*1.08*sin(a)*cos(b)))
    loft(node, color, [[point(tau*i/detail,b) for i in range(detail)] for b in (-1.47,-1.05,-.55,0,.55,1.05,1.47)],'soft',material)

def box(node, color, p, size, roll=0, tilt=0, bevel=.025):
    m = Euler((tilt,0,roll)).to_matrix()
    loft(node,color,[[Vector(p)+m @ Vector((x*size[0]/2,y*size[1]/2,z*size[2]/2))
                     for x,z in ((-1,-1),(1,-1),(1,1),(-1,1))] for y in (-1,1)], min(bevel,min(size)*.24))

def tube(node, color, path, r, n=8, smooth=False):
    path = list(map(Vector,path))
    axis = Vector((0,0,1))
    rings = []
    for k,p in enumerate(path):
        tangent = (path[min(k+1,len(path)-1)]-path[max(k-1,0)]).normalized()
        if abs(tangent.dot(axis))>.98: axis=Vector((1,0,0))
        u = tangent.cross(axis).normalized()
        axis = u.cross(tangent).normalized()
        size = r[k] if isinstance(r,list) else r
        rings.append([p+size*(u*cos(tau*i/n)+axis*sin(tau*i/n)) for i in range(n)])
    loft(node,color,rings,'soft' if smooth else 'round')

def band(node,color,p,r,w):
    x,y,z=p
    tube(node,color,[(x+r*cos(a*pi/12),y+r*sin(a*pi/12),z) for a in range(25)],w)
def enamel(name):
    mat = bpy.data.materials.get(name) or bpy.data.materials.new(name)
    mat.diffuse_color = (1, 1, 1, 1)
    mat.use_backface_culling = False
    if name == 'Glass':
        mat.use_nodes = True
        bsdf = mat.node_tree.nodes.get('Principled BSDF')
        bsdf.inputs['Alpha'].default_value = .38
        bsdf.inputs['Roughness'].default_value = .14
        mat.surface_render_method = 'BLENDED'
    return mat

def export(file):
    merged = defaultdict(lambda: ([], [], []))
    for (node, material, style), (verts, faces, cols) in buffers.items():
        mesh = bpy.data.meshes.new('Cage')
        mesh.from_pydata(verts, [], faces)
        bm = bmesh.new()
        bm.from_mesh(mesh)
        bmesh.ops.recalc_face_normals(bm, faces=list(bm.faces))
        bm.to_mesh(mesh)
        bm.free()
        layer = mesh.color_attributes.new(name='Color',type='FLOAT_COLOR',domain='POINT')
        for vert,col in zip(layer.data,cols): vert.color=col
        obj = bpy.data.objects.new('Modifier stack', mesh)
        scene.collection.objects.link(obj)
        if style=='soft':
            sub=obj.modifiers.new('Catmull-Clark','SUBSURF')
            sub.levels=1
        elif isinstance(style,float):
            bev=obj.modifiers.new('Rounded edges','BEVEL')
            bev.width=style
            bev.segments=3
            bev.limit_method='ANGLE'
        ev = obj.evaluated_get(bpy.context.evaluated_depsgraph_get())
        result = ev.to_mesh()
        points,polys,colors = merged[node,material]
        start = len(points)
        points.extend(tuple(v.co) for v in result.vertices)
        polys.extend(tuple(i+start for i in face.vertices) for face in result.polygons)
        colors.extend(tuple(attr.color) for attr in result.color_attributes['Color'].data)
        ev.to_mesh_clear()
        bpy.data.objects.remove(obj,do_unlink=True)
        bpy.data.meshes.remove(mesh)
    for (node,material),(pts,polys,colors) in merged.items():
        mesh=bpy.data.meshes.new(node.name+'Surface')
        mesh.from_pydata(pts,[],polys)
        mesh.materials.append(enamel(material))
        for f in mesh.polygons: f.use_smooth=True
        layer=mesh.color_attributes.new(name='Color', type='FLOAT_COLOR',domain='POINT')
        for v,c in zip(layer.data,colors): v.color=c
        mesh.color_attributes.active_color_index=0
        obj=bpy.data.objects.new(node.name+'_'+material,mesh)
        scene.collection.objects.link(obj)
        obj.parent=node
    bpy.ops.export_scene.gltf(filepath=str(OUT/(file+'.glb')), export_format='GLB', export_yup=True,
        export_animations=False, export_cameras=False, export_lights=False, export_vertex_color='ACTIVE',
        export_texcoords=False, export_extras=False)
    buffers.clear()
    for obj in list(scene.objects): bpy.data.objects.remove(obj,do_unlink=True)

def straw_hat(node):
    lathe(node,'fbd275',(0,0,0),[(-.04,.76),(-.02,.82),(.03,.82),(.07,.49),(.13,.46),(.29,.42),(.34,.31)],28)
    lathe(node,red,(0,0,0),[(.074,.49),(.09,.49),(.16,.47),(.17,.46)],28)
    for i in range(3):
        r=.59+i*.092
        tube(node,'e8a146',[(r*cos(j*pi/16),.065-i*.012,r*sin(j*pi/16)) for j in range(33)],.008,5)
    oval(node,gold,(.36,.14,.31),(.065,.065,.034))
    oval(node,moss,(.41,.21,.3),(.045,.132,.034),-.76)

def eyes(node,x,y,z,s=1):
    for side in (-1,1):
        oval(node,ink,(x*side,y,z),(.079*s,.108*s,.052*s))
        oval(node,white,(x*side-.018*s,y+.041*s,z+.045*s),(.027*s,.033*s,.015*s))
        oval(node,blush,((x+.104*s)*side,y-.118*s,z-.058*s),(.082*s,.037*s,.03*s))
def snout(node,z):
    for s in (-1,1):
        oval(node,ivory,(s*.084,-.135,z-.052),(.117,.087,.079))
        tube(node,ink,[(0,-.123,z+.025),(s*.038,-.159,z+.03),(s*.084,-.15,z+.03)],.009)
    oval(node,ink,(0,-.079,z+.033),(.067,.047,.046))
def satchel(node):
    for s in (-1,1):
        tube(node,chestnut,[(-.33,.31,.18*s),(-.12,.16,.37*s),(.13,-.035,.36*s),(.41,-.19,.215*s)],.047)
    bag=joint('Satchel',node,(.39,-.159,-.23))
    bag.rotation_euler.z=.55
    box(bag,chestnut,(0,0,0),(.55,.45,.21),-.11,bevel=.08)
    box(bag,'db8231',(0,0,-.04),(.53,.421,.22),-.11,bevel=.08)
    box(bag,'ffc461',(.01,.072,-.151),(.56,.246,.09),-.11)
    oval(bag,red,(0,-.028,-.215),(.087,.089,.035))
    oval(bag,gold,(0,-.028,-.244),(.037,.04,.012))
    for s in (-1,1):
        tube(bag,teak,[(s*.233,.15-.024*s,-.199),(s*.05,.007,-.21)],.009)

def hefeng():
    root=joint('Hefeng')
    body=joint('Torso',root,(0,.69,0))
    head=joint('Head',body,(0,.55,.036))
    oval(body,fur,(0,-.03,0),(.395,.51,.332))
    oval(body,ivory,(0,-.05,.19),(.303,.384,.18))
    satchel(body)
    oval(body,tea,(0,.293,0),(.46,.153,.388))
    oval(body,'77c644',(-.28,.18,-.275),(.137,.24,.08),-.63)
    oval(body,'4baf52',(-.085,.18,-.34),(.098,.26,.075),.24)
    oval(head,amber,(0,.06,0),(.561,.509,.483),detail=16)
    oval(head,fur,(0,.113,-.09),(.54,.488,.431),detail=16)
    oval(head,ivory,(0,-.107,.19),(.54,.338,.348),detail=16)
    eyes(head,.245,.029,.479,1.13)
    snout(head,.555)
    for s,key in ((-1,'L'),(1,'R')):
        ear=joint('Ear'+key,head,(s*.42,.376,-.015))
        oval(ear,chestnut,(0,0,0),(.222,.287,.15),-s*.34)
        oval(ear,'ffa18f',(0,.01,.065),(.16,.211,.103),-s*.34)
        oval(head,ivory,(s*.364,-.132,.29),(.194,.188,.153))
        tube(head,'9e4928',[(s*.128,.494,-.216),(s*.16,.432,-.346),(s*.173,.302,-.438),(s*.171,.153,-.493),(s*.158,.024,-.482)],[.017,.051,.057,.047,.004],8,True)
        leg=joint('Leg'+key,root,(s*.178,.421,0))
        oval(leg,fur,(0,-.145,0),(.139,.2,.144))
        oval(leg,chestnut,(0,-.303,.062),(.143,.113,.192))
        arm=joint('Arm'+key,body,(s*.31,.22,.04))
        oval(arm,amber,(0,-.174,0),(.134,.239,.13))
        oval(arm,chestnut,(0,-.365,0),(.118,.124,.114))
    oval(head,amber,(-.086,.531,0),(.083,.16,.062),.72)
    straw_hat(joint('Hat',head,(0,.49,0)))
    tail=joint('Tail',joint('TailPivot',body,(-.06,-.21,-.26)))
    sweep=[(0,0,0),(0,-.04,-.25),(0,0,-.63),(0,.28,-.846),(0,.68,-.85),(0,1,-.72),(0,1.21,-.463)]
    tube(tail,fur,sweep,[.11,.156,.23,.34,.368,.315,.05],14,True)
    tube(tail,amber,[(0,.45,-.876),(0,.86,-.853),(0,1.13,-.68),(0,1.22,-.44)], [.337,.37,.292,.042],14,True)
    tube(tail,ivory,[(0,.94,-.816),(0,1.14,-.704),(0,1.29,-.48),(0,1.23,-.23)], [.288,.31,.2,.01],14,True)
    for s in (-1,1):
        tube(tail,chestnut,[(s*.08,.06,-.75),(s*.15,.28,-1.16),(s*.15,.62,-1.195),(s*.135,.93,-1.08)],[.016,.07,.08,.012],7,True)
    cape=joint('Cape',body,(0,.247,-.15))
    for s in (-1,1):
        edge=[(0,0),(1.53,.09),(1.18,-.42),(1.36,-.88),(.77,-.8),(.51,-1.32),(0,-.96)]
        def leaf(u,v,t):
            x,z=u*t,v*t
            return (s*x,.18*sin(pi*t)-.12*t+.09*x,z)
        for i in range(1,len(edge)-1):
            a,b=edge[i:i+2]
            pts=[leaf(*v,t/8) for t in range(1,9) for v in (a,b)] + [(0,0,0)]
            cage(cape, ['278e73','299d72','50ae62','248e67','237f61'][i-1], pts,
                 [(16,0,1)]+[(j,j+1,j+3,j+2) for j in range(0,14,2)],'round')
        for i in (1,3,5):
            tube(cape,'c6e778',[leaf(*edge[i],t/8) for t in range(9)],.017,6)
    flute=joint('Flute',body,(.19,.36,.61))
    tube(flute,gold,[(-.25,.069,0),(.57,-.069,0)],.048,12)
    for i in range(5): oval(flute,chestnut,(.07+i*.084,.02-i*.014,.045),(.018,.018,.011))
    for x in (-.21,.51): tube(flute,red,[(x,.027-x*.168,0),(x+.035,.021-x*.168,0)],.055)
    export('hefeng')

def seal(node,p,r):
    x,y,z=p
    for t in (.31,.06):
        box(node,ivory,(x,y+r*t,z),(r,.126*r,.025))
    box(node,ivory,(x,y-.22*r,z),(.128*r,.55*r,.024))

def skiff():
    hull=joint('PostSkiff')
    def curve(t,s,h):
        return (s*(.775+.225*h)*(1.075-.84*t*t+.162*t),-.37+h*1.45+.42*t**4,2.45*t)
    # Open hull with four curved strakes on either side of the deck.
    for s in (-1,1):
        for i,c in enumerate((navy,'1e9390',wood,teak)):
            loft(hull,c,[[curve(t/12,s*k,h) for k,h in ((1,i/4),(.89,i/4),(.89,(i+1)/4),(1,(i+1)/4))]
                         for t in range(-12,13)],'round')
        for h,r,c in ((1,.079,'ffca74'),(.52,.031,ivory)):
            tube(hull,c,[curve(t/12,s,h) for t in range(-12,13)],r,8,True)
        tube(hull,teak,[(s*.81,1.24,-.61),(s*1.28,.68,1.65)],.054)
        oval(hull,wood,(s*1.26,.726,1.55),(.165,.084,.49),tilt=.21)
        box(hull,teak,(0,.51,2.44*s),(abs(curve(s,1,1)[0])*2,1.87,.128))
    for i in range(20):
        t=(i-9.5)/10
        box(hull,('edb467','dc9550')[i%2],(0,.77,2.45*t),(1.86*curve(t,1,1)[0],.14,.241))
    tube(hull,teak,[(0,.79,-1.14),(0,5.24,-1.14)],.078,12)
    oval(hull,gold,(0,5.24,-1.14),(.117,.117,.117))
    def sail(t,u):
        return (u*(1.06-.42*t),1.73+t*2.5+.068*u*u,-1.27-.37*sin(t*pi)-.21*(1-u*u)+.27*u)
    for j in range(8):
        pts=[sail(t/8,i/6) for t in (j,j+1) for i in range(-6,7)]
        cage(hull,('fff3cc','ffe2a6')[j%2],pts,[(k,k+1,k+14,k+13) for k in range(12)],'round')
    for j in range(5):
        tube(hull,wood,[sail(j/4,i/6) for i in range(-7,8)],.042 if j in (0,4) else .021)
    # Paint directly on the curved canvas instead of floating a rigid badge.
    for side in (-1,1):
        def decal(x,y,depth):
            t = (y+1.25)/2.5
            a,b,c = sail(t,x/(1.06-.42*t))
            return a,b,c+side*depth
        circle = [decal(.459*cos(i*pi/16),.459*sin(i*pi/16),.054) for i in range(32)]
        cage(hull,red,[decal(0,0,.054)]+circle,[(0,1+i,1+(i+1)%32) for i in range(32)],'round')
        for x0,x1,y0,y1 in ((-.276,.276,.14,.223),(-.276,.276,-.014,.069),(-.044,.044,-.294,.02)):
            cage(hull,ivory,[decal(x,y,.076) for x,y in ((x0,y0),(x1,y0),(x1,y1),(x0,y1))],[(0,1,2,3)],'round')
    cage(hull,red,[(0,5.11,-1.14),(.66,5.13,-1),(1.41,5,-1.18),(1.05,4.8,-1.09),(1.32,4.57,-1.13),(.66,4.54,-1),(0,4.5,-1.14)],[(0,1,5,6),(1,2,3,5),(3,4,5)],'round')
    box(hull,red,(0,1.36,-1.89),(.94,.78,.77),bevel=.096)
    box(hull,ivory,(0,1.73,-1.89),(1.03,.126,.85),bevel=.047)
    box(hull,ink,(0,1.545,-2.28),(.56,.056,.046))
    seal(hull,(0,1.31,-2.291),.475)
    export('post_skiff')

def landmarks():
    gate=joint('Torii')
    beams=joint('Cypress',gate)
    for s in (-1,1):
        tube(beams,white,[(s*2.62,0,0),(s*2.37,6.6,0)],[.346,.304],18)
        lathe(gate,navy,(s*2.62,0,0),[(0,.43),(.14,.46),(.88,.4),(.92,.362)])
        box(beams,white,(s*2.38,6.35,0),(1.22,.28,.91))
        box(gate,gold,(s*2.38,6.54,0),(1.25,.065,.94))
    box(beams,white,(0,5.27,0),(7.65,.41,.48))
    def arc(node,c,y,w,h,d):
        loft(node,c,[[(w*t,y+dy*h+.48*t**4,d*dz) for dy,dz in ((-.5,-.5),(-.5,.5),(.5,.5),(.5,-.5))]
                      for t in (i/12 for i in range(-12,13))],.055)
    arc(beams,white,6.79,4.56,.52,.88)
    arc(gate,navy,7.13,4.78,.23,1.25)
    box(gate,teak,(0,5.95,.27),(.88,1.26,.19))
    box(gate,gold,(0,5.95,.38),(.64,.99,.074))
    box(gate,navy,(0,5.95,.43),(.51,.86,.044))
    seal(gate,(0,5.95,.47),.32)
    tube(gate,'dfa751',[(2.42*i/10,4.25+.65*(i/10)**2,.1) for i in range(-10,11)],.082)
    for i in (-3,-1,1,3):
        for j in range(3): box(gate,white,(i*.56+.081*(j%2),4.22+.037*i*i-j*.172,.1),(.189,.263,.045),.29)
    tower=joint('Belfry')
    for s in (-1,1):
        for d in (-1,1):
            x,z=1.71*s,1.37*d
            box(tower,teak,(x,2.33,z),(.41,4.66,.41))
            for h,width,c in ((.24,.59,navy),(3.78,.56,red),(4,.74,wood),(4.23,.93,teak)):
                box(tower,c,(x,h,z),(width,.27 if h>1 else .48,width))
            tube(tower,wood,[(x,2.98,z),(x*.41,4.21,z)],.153)
        box(tower,wood,(0,4.41,s*1.38),(4.93,.29,.41))
        for k in range(19):
            x=(k-9)*.3
            tube(tower,tile if k%3 else '538788',[(x,6.18-1.53*(j/8)**.74+.4*(x/2.7)**4*j/8,s*2.42*j/8) for j in range(9)],.162)
        for j in range(8):
            def tile_line(t):
                return [(x,6.16-1.53*t**.74+.4*(x/2.7)**4*t,s*2.42*t) for x in (k*.3 for k in range(-9,10))]
            cage(tower,navy,tile_line(j/8)+tile_line((j+1)/8),[(k,k+1,k+20,k+19) for k in range(18)],'round')
        tube(tower,teak,tile_line(1),.189)
    tube(tower,navy,[(-2.97,6.35,0),(2.97,6.35,0)],.205,12)
    bell=joint('GreatBell',tower,(0,4.46,0))
    tube(bell,teak,[(0,0,0),(0,-.62,0)],.102)
    lathe(bell,'b36a2f',(0,0,0),[(-2.41,.94),(-2.35,1),(-2.19,.86),(-1.82,.78),(-.97,.71),(-.66,.54),(-.54,.15)],24)
    for h,r in ((-2.33,.997),(-2,.85),(-1.18,.768),(-.91,.725)):
        lathe(bell,gold,(0,h,0),[(-.058,r),(.058,r)],24,'round')
    for i in range(14): oval(bell,gold,(.785*sin(i*pi/7),-1.566,.785*cos(i*pi/7)),(.062,.102,.062))
    tube(bell,red,[(0,-2.27,0),(0,-3.28,0)],.048)
    oval(bell,gold,(0,-2.53,0),(.18,.24,.18))
    box(bell,red,(0,-3.39,0),(.358,.89,.068),.09)
    seal(bell,(0,-3.39,.04),.26)
    chime=joint('EdoChime')
    tube(chime,teak,[(0,0,0),(0,-1.06,0)],.015)
    lathe(chime,'91ebed',(0,0,0),[(-.74,.323),(-.63,.355),(-.37,.29),(-.24,.098),(-.22,.038)],24,'soft','Glass')
    lathe(chime,'44afbd',(0,0,0),[(-.766,.341),(-.716,.34)],24,'round')
    for i in range(8):
        oval(chime,red if i%2 else white,(.315*sin(i*pi/4),-.58+.042*(i%2),.315*cos(i*pi/4)),(.043,.055,.039))
    oval(chime,white,(-.149,-.41,.235),(.032,.077,.021),-.41)
    oval(chime,gold,(0,-.777,0),(.073,.105,.073))
    paper=joint('Tanzaku',chime,(0,-1,0))
    box(paper,'27acb3',(0,-.356,0),(.25,.74,.033))
    for i in range(3): oval(paper,ivory,(.051*sin(i*3.8),-.19-i*.19,.022),(.058,.058,.014))
    lamp=joint('StoneLantern')
    lathe(lamp,'898b79',(0,0,0),[(0,.69),(.2,.73),(.37,.48),(.51,.36),(1.38,.3),(1.63,.69),(1.77,.76)],10)
    box(lamp,'ffe185',(0,2.12,0),(.89,.8,.89))
    for s in (-1,1):
        for d in (-1,1): box(lamp,'626960',(s*.43,2.12,d*.43),(.126,.91,.126))
    lathe(lamp,'63756d',(0,0,0),[(2.49,1.12),(2.61,1.14),(2.72,.73),(3,.29)],8)
    oval(lamp,'76806e',(0,3.039,0),(.209,.216,.209))
    for i in range(8): oval(lamp,moss,(.69*cos(i),2.712,.64*sin(i)),(.241,.084,.21))
    statue=joint('Jizo')
    stone='9b9d8c'
    oval(statue,stone,(0,.46,0),(.417,.57,.373))
    oval(statue,stone,(0,1.054,0),(.484,.448,.443))
    oval(statue,red,(0,.756,.175),(.402,.138,.288))
    oval(statue,red,(0,.641,.317),(.267,.212,.111))
    for s in (-1,1):
        oval(statue,stone,(.072*s,.585,.433),(.073,.174,.087),s*.24)
        tube(statue,ink,[(s*.101,1.067,.439),(s*.158,1.037,.421),(s*.217,1.062,.39)],.014)
        oval(statue,blush,(s*.246,.98,.367),(.053,.022,.024))
    tube(statue,ink,[(-.057,.97,.437),(0,.949,.442),(.057,.97,.437)],.012)
    oval(statue,moss,(-.136,1.451,0),(.243,.081,.232))
    export('landmarks')


def neighbors():
    palette=[
        ('Songbo','9f7157',tile,red),('Xiaolang','ea903c','35a7ac',ivory),
        ('Chashen','ffefd3','ab4246',gold),('Ache','995338','446dae','ed8429'),
        ('Momo','705762','659e76','f7c844'),('Yun',white,'9b6ca2','f19bac'),('Liyin',white,tea,'93ede2')]
    for name,hair,coat,sash in palette:
        root=joint(name)
        body=joint(name+'Body',root)
        heron=name=='Liyin'
        owl=name=='Yun'
        bird=heron or owl
        head=joint(name+'Head',root,(0,1.96 if heron else 1.38,0))
        width=.416 if heron else .695 if owl else .576
        for s,key in ((-1,'L'),(1,'R')):
            oval(body,gold if bird else hair,(.184*s,.135,.074),(.159,.13,.219))
            if heron: tube(body,ink,[(.18*s,.155,0),(.179*s,.914,0)],.048)
            arm=joint(name+'Arm'+key,body,(s*width*.84,1.013,0))
            oval(arm,hair,(s*.054,-.234,.046),(.166,.342,.209),.24*s)
            if not bird:
                if name=='Xiaolang':
                    tube(head,hair,[(.368*s,.24,0),(.396*s,.441,0),(.464*s,.778,.024)],[.251,.21,.026],10,True)
                else: oval(head,hair,(s*.449,.33,0),(.189,.234,.135),-s*.52)
                oval(head,blush,(s*.452,.37,.081),(.108,.147,.082),-s*.52)
        oval(body,coat,(0,.94 if heron else .72,0),(width*.908,.448 if heron else .598,.429))
        oval(body,sash,(0,.64,0),(width*.935,.11,.445))
        oval(body,sash,(0,1.069,0),(width*.89,.151,.425))
        oval(head,hair,(0,0,0),(width,.491 if not heron else .389,.465),detail=14)
        if heron:
            tube(body,hair,[(0,1.073,0),(0,1.37,.11),(0,1.77,-.13),(0,2.02,0)],[.21,.16,.135,.213],12,True)
            for s in (-1,1): oval(head,hair,(s*.108,.343,-.29),(.072,.101,.462),tilt=.48)
            tube(head,gold,[(0,-.057,.389),(0,-.095,.63),(0,-.142,1.12)],[.124,.093,.006])
            for i,c in enumerate(('34cfba',red,gold)): oval(body,c,((i-1)*.169,.96,.438),(.061,.094,.054))
        elif owl:
            for s in (-1,1):
                oval(head,'bb9d92',(s*.27,.046,.298),(.346,.342,.156))
                oval(head,ivory,(s*.26,.031,.347),(.315,.296,.157))
                for k in range(3): oval(body,ivory,(s*.437,.62+k*.142,.239),(.113,.137,.085))
            tube(head,gold,[(0,-.068,.494),(0,-.214,.628)],[.112,.012])
            for i in range(5): oval(head,blush,(.438+.117*sin(tau*i/5),.293+.117*cos(tau*i/5),.287),(.081,.082,.063))
            oval(head,gold,(.438,.293,.347),(.063,.063,.047))
        else:
            oval(head,ivory,(0,-.139,.317),(.382,.223,.231))
            snout(head,.53)
        for s in (-1,1):
            x=s*width*.405
            if name=='Momo': oval(head,ink,(x,.024,.375),(.155,.277,.125),s*.4)
            if name in ('Xiaolang','Songbo'): oval(head,ivory,(x,.181,.396),(.1,.049,.055),s*.24)
            if name in ('Songbo','Ache'):
                lens=name=='Ache'
                band(head,gold if lens else ink,(x,.288 if lens else .015,.511),.158,.035 if lens else .017)
                if lens: oval(head,'63dae7',(x,.288,.487),(.156,.156,.036))
            if name=='Chashen':
                tube(head,'aa784a',[(s*.276,.324,0),(s*.396,.642,-.064),(s*.394,.77,-.19),(s*.279,.81,-.235)],[.129,.107,.068,.014],9,True)
                oval(head,white,(.176*s,.345,.219),(.245,.18,.183))
        eyes(head,width*.405,.033,.509 if owl or name=='Momo' else .428,1.27 if owl else .87)
        if name=='Songbo':
            tube(head,ink,[(-.081,.016,.511),(.081,.016,.511)],.019)
            lathe(head,tile,(0,.392,0),[(0,.414),(.12,.524),(.234,.461),(.254,.212)])
            oval(head,navy,(0,.409,.35),(.449,.048,.285))
            box(head,red,(0,.526,.483),(.181,.13,.046))
            seal(head,(0,.524,.514),.121)
            oval(body,hair,(-.387,.765,-.502),(.382,.72,.303),.376)
            box(body,wood,(.352,.61,.285),(.513,.439,.241),bevel=.082)
            tube(body,teak,[(-.379,1.082,.283),(.046,.813,.471),(.362,.61,.429)],.045)
        if name=='Xiaolang':
            straw_hat(joint('SummerHat',head,(0,.462,0)))
            band(body,ivory,(0,.693,-.442),.228,.151)
        if name=='Chashen':
            box(body,ivory,(0,.626,.421),(.536,.537,.064))
            oval(body,moss,(0,.656,.465),(.119,.054,.028),.65)
        if name=='Momo':
            oval(head,navy,(-.078,.457,0),(.514,.182,.438),.19)
            oval(head,sash,(-.157,.617,0),(.064,.071,.071))
            box(body,wood,(.047,.935,-.463),(1.271,1.417,.122),-.169)
            box(body,ivory,(.047,.935,-.541),(1.15,1.286,.044),-.169)
            tube(body,teak,[(-.479,.386,.203),(-.686,1.293,.316)],.04)
            oval(body,'425aba',(-.697,1.356,.328),(.075,.154,.072))
            cage(body,tea,[(-.427,.48,-.57),(.132,1.16,-.57),(.557,.48,-.57)],[(0,1,2)],'round')
        if name=='Ache':
            oval(body,hair,(0,.361,-.596),(.217,.179,.53))
            tube(head,teak,[(-.09,.293,.496),(.09,.293,.496)],.032)
            for s in (-1,1):
                for j in range(3): tube(head,ivory,[(.25*s,-.136,.48),(.597*s,-.208+j*.077,.471)],.011)
    export('neighbors')

hefeng()
skiff()
landmarks()
neighbors()

