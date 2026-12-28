"""Landmarks and neighbours. Author in game metres (+Y up, +Z faces the viewer)."""
from pathlib import Path
from math import sin, cos, pi, tau
from collections import defaultdict
import os
import runpy
import sys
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
blush = 'fa9773'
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

# Disconnected control cages in each moving part share modifiers and colours.
def cage(node, color, verts, faces, style='soft', material='Pigment'):
    points, polys, colors = buffers[node, material, style]
    offset = len(points)
    points.extend(xyz(v) for v in verts)
    polys.extend(tuple(i+offset for i in f) for f in faces)
    if isinstance(color, str):
        colors.extend([linear(color)] * len(verts))
    else:
        assert len(color) == len(verts)
        colors.extend(map(linear, color))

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
            bev.segments=1 if node.name in ("TimberPierModule","CliffLookout","KaresansuiGarden") else 2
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
        if node.name in ('TimberPierModule','CliffLookout','KaresansuiGarden','CaveArch'):
            mesh.set_sharp_from_angle(angle=.73)
        layer=mesh.color_attributes.new(name='Color', type='FLOAT_COLOR',domain='POINT')
        for v,c in zip(layer.data,colors): v.color=c
        mesh.color_attributes.active_color_index=0
        obj=bpy.data.objects.new(node.name+'_'+material,mesh)
        scene.collection.objects.link(obj)
        obj.parent=node
    final_path = OUT/(file+'.glb')
    tmp_path = Path(__file__).resolve().parents[1] / '.blender-tmp' / 'v21_assets' / final_path.name
    tmp_path.parent.mkdir(parents=True, exist_ok=True)
    runpy.run_path(str(Path(__file__).with_name('gouache_atlas.py')))['bake_scene'](file)
    status = bpy.ops.export_scene.gltf(filepath=str(tmp_path), export_format='GLB', export_yup=True,
        export_animations=False, export_cameras=False, export_lights=False, export_vertex_color='ACTIVE',
        export_texcoords=True, export_extras=False)
    assert status == {'FINISHED'}
    os.replace(tmp_path, final_path)
    buffers.clear()
    for obj in list(scene.objects): bpy.data.objects.remove(obj,do_unlink=True)

def seal(node,p,r):
    x,y,z=p
    for t in (.31,.06):
        box(node,ivory,(x,y+r*t,z),(r,.126*r,.025))
    box(node,ivory,(x,y-.22*r,z),(.128*r,.55*r,.024))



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
    lathe(lamp,'ffce62',(0,2.12,0),[(-.34,.178),(-.24,.293),(.26,.293),(.34,.184)],12)
    for s in (-1,1):
        for d in (-1,1): box(lamp,'626960',(s*.43,2.12,d*.43),(.126,.91,.126))
    lathe(lamp,'63756d',(0,0,0),[(2.49,1.12),(2.61,1.14),(2.72,.73),(3,.29)],8)
    lathe(lamp,'7e8675',(0,0,0),[(2.94,.283),(3.02,.298),(3.073,.156),(3.18,.259),(3.33,.186),(3.51,.025)],16)
    for i in range(8): oval(lamp,moss,(.69*cos(i),2.712,.64*sin(i)),(.241,.084,.21))
    statue=joint('Jizo')
    stone='9b9d8c'
    oval(statue,stone,(0,.46,0),(.417,.57,.373))
    oval(statue,stone,(0,1.054,0),(.484,.448,.443))
    oval(statue,red,(0,.756,.175),(.402,.138,.288))
    oval(statue,red,(0,.623,.317),(.328,.238,.113))
    for s in (-1,1):
        oval(statue,stone,(.072*s,.585,.433),(.073,.174,.087),s*.24)
        tube(statue,ink,[(s*.101,1.067,.439),(s*.158,1.037,.421),(s*.217,1.062,.39)],.014)
        oval(statue,blush,(s*.246,.98,.367),(.053,.022,.024))
    tube(statue,ink,[(-.057,.97,.437),(0,.949,.442),(.057,.97,.437)],.012)
    oval(statue,moss,(-.136,1.451,0),(.243,.081,.232))
    embellish(gate, beams, tower, bell, chime, paper, lamp, statue)
    timber_pier()
    lookout()
    cave_arch()
    sand_garden()
    export('landmarks')




def pebble(q, c, p, size, phase=0, n=8):
    x,y,z = p
    w,h,d = size
    loft(q,c,[[(x+w*r*cos(a)*(1+.105*sin(3*a+phase)),
                y+h*(t+.085*cos(a+phase)),z+d*r*sin(a)*(1+.09*sin(4*a)))
               for a in (tau*k/n for k in range(n))]
              for t,r in ((-.86,.55),(-.24,1),(.53,.87),(.95,.42))], 'round')


def loop_y(q,c,p,r,w,n=20):
    x,y,z=p
    tube(q,c,[(x+r*cos(k*tau/n),y,z+r*sin(k*tau/n)) for k in range(n+1)],w,6)


def embellish(gate, beams, tower, bell, chime, paper, lamp, statue):
    # Wedges lock the nuki in place. Dark stone boots, iron bands and kelp
    # distinguish the high-water line from the unpainted timber variant.
    for s in (-1,1):
        for k in (-1,1):
            box(beams,white,(s*2.42+.44*k,5.528,0),(.47,.118,.34),-.067*k)
            box(gate,teak,(s*2.42+.674*k,5.512,0),(.054,.128,.36))
            box(gate,gold,(s*.359,5.95+k*.531,.398),(.089,.107,.053))
        lathe(gate,'607372',(s*2.62,0,0),[(-.18,.632),(.06,.61),(.141,.568),(.187,.48)],12,'round')
        for h,r in ((.196,.467),(.787,.406),(.922,.369)):
            loop_y(gate,'425663',(s*2.62,h,0),r,.036)
        for j in range(13):
            a=tau*j/13
            pebble(gate,('44695d','739446','497753')[j%3],
                   (s*2.62+.486*cos(a),.135+.065*cos(j*4),.486*sin(a)),(.101,.107,.112),j)
        for j in range(6):
            x=s*(2.15+j*.158)
            tube(gate,'30614e',[(x,.16,.408),(x+.056,.015,.517),(x-.039,-.189,.552)],
                 [.034,.051,.009],5)
        for j in range(7):
            x=(j-3)*.72
            box(tower,('667575','788984','82918a')[(j+s)%3],(x,.071,1.829*s),(.708,.266,.512),bevel=.045)
        for d in (-1,1):
            x,z=1.71*s,1.37*d
            for k in (-1,1):
                # Layered bracket arms with upturned shoulders, exposed end grain.
                for y,l in ((3.94,.61),(4.213,.806)):
                    tube(tower,'a85d34',[(x,y-.15,z),(x+k*l*.7,y-.118,z),(x+k*l,y+.047,z)],
                         [.116,.106,.129],6)
                    box(tower,'d78e4c',(x+k*l,y+.136,z),(.283,.154,.428))
                box(tower,wood,(x,4.25,z+.39*k),(.33,.219,.531),tilt=k*-.23)
            for y,c,w in ((.153,'566963',.771),(.312,'87958b',.636),(.447,'adb09a',.535)):
                box(tower,c,(x,y,z),(w,.159,w))
        for k in range(-9,10):
            x=k*.3
            y=4.65+.4*(x/2.7)**4
            tube(tower,'26475d',[(x,y,2.394*s),(x,y,2.502*s)],.152,12)
            tube(tower,'709790',[(x,y,2.5*s),(x,y,2.519*s)],.098,10)
            tube(tower,'315d68',[(x,y,2.512*s),(x,y,2.535*s)],.055,7)
        for j in range(8):
            box(tower,'85543e',(s*2.146,.061,(j-3.5)*.394),(.41,.188,.383))
    for j in range(8):
        box(tower,('ac6739','a95d32')[j%2],(0,.08,(j-3.5)*.39),(3.99,.21,.384))
    for j in range(3):
        box(tower,'81908a',(0,-.065+j*.066,2.83-j*.351),(2.42,.15,.374))
    for j in range(3):
        for k in range(16):
            a=tau*k/16
            r=.738+.014*j
            pebble(bell,'d99640',(r*cos(a),-1.013-.108*j,r*sin(a)),(.048,.046,.048),k,6)
    for h,r in ((-2.174,.874),(-1.817,.798)):
        loop_y(bell,'87472a',(0,h,0),r,.023,26)
    # A copper cage with a round aperture and narrow muntins on all sides.
    for s in (-1,1):
        band(lamp,'53635b',(0,2.12,s*.436),.278,.037)
        tube(lamp,'576b63',[(s*.436,2.12+.278*cos(t*pi/12),.278*sin(t*pi/12)) for t in range(25)],.036)
        for d in (-1,1):
            box(lamp,'576960',(.302*d,2.12,.432*s),(.048,.725,.059))
            box(lamp,'576960',(.432*s,2.12,.302*d),(.059,.725,.048))
        for j in range(6):
            pebble(lamp,('567444','739c49')[j%2],(.55*cos(j),.172,.51*sin(j)),(.181,.095,.17),j)
    lathe(lamp,'7a897c',(0,0,0),[(1.601,.587),(1.692,.817),(1.758,.818),(1.79,.654)],8,'round')
    lathe(lamp,'647468',(0,0,0),[(2.442,.703),(2.473,.818),(2.534,.838)],8,'round')
    for j in range(3):
        loop_y(lamp,'919787',(0,.511+.113*j,0),.354-.012*j,.024)
    for j in range(12):
        a=tau*j/12
        pebble(statue,('637572','a8aa98','838f83')[j%3],(.419*cos(a),.059,.371*sin(a)),
               (.15,.109+.042*cos(2*j),.124),j)
    for j in range(3):
        pebble(statue,'abab97',(.465,.173+.098*j,.132),(.144-j*.029,.061,.112),j)
    for s in (-1,1):
        oval(statue,"9b9d8c",(s*.432,1.008,.042),(.089,.154,.089))
        tube(statue,'ff9e64',[(0,.437,.369),(s*.138,.455,.394),(s*.244,.518,.376),
             (s*.306,.68,.338)],.014,6)
    oval(statue,'d8d0a5',(0,1.217,.419),(.031,.039,.023))
    oval(statue,'aba890',(0,1.011,.444),(.033,.032,.031))
    for j in range(7):
        a=tau*j/7
        pebble(statue,'ffd45b',(.028*cos(a),.738+.028*sin(a),.461),(.016,.017,.012),j,6)
    for h,r in ((-.76,.341),(-.253,.108)):
        loop_y(chime,'a6edda',(0,h,0),r,.014)
    band(chime,'96703b',(0,-.179,0),.058,.015)
    for i in range(5):
        a=tau*i/5
        pebble(chime,'ff795b',(.069*cos(a),-.481+.071*sin(a),.315),(.03,.042,.021),i)
    tube(paper,navy,[(-.095,-.672,.024),(.035,-.445,.024),(-.061,-.128,.024)],.009,5)
    for s in (-1,1):
        box(paper,gold,(0,-.351+s*.318,.018),(.227,.017,.011))


def timber_pier():
    q=joint('TimberPierModule')
    # Set each board from its two stations, keeping both end planes exactly ±2.
    stations=[-2]+[-2+k*.25+.046*sin(k*3.9) for k in range(1,16)]+[2]
    for k,(a,b) in enumerate(zip(stations,stations[1:])):
        h=.163+.012*cos(k*1.17)
        box(q,('b57441','c48a56','dfa161','b97545','cd8e55')[k%5],
            (0,-h/2-.006,(a+b)/2),(3.66,h,b-a-.012),bevel=.017)
        for s in (-1,1):
            lathe(q,'6c4436',(1.542*s,0,(a+b)/2),[(-.02,.032),(0,.031)],7,'round')
            if k%3==1:
                tube(q,'75462f',[(1.81*s,-.009,a+.062),(1.57*s,-.008,a+.078),(1.285*s,-.009,a+.063)],
                     [.008,.006,.001],5)
    for s in (-1,1):
        box(q,'895032',(s*1.919,-.112,0),(.162,.224,4),bevel=.022)
        box(q,'6f4837',(s*1.55,-.289,0),(.316,.297,4))
        for sign in (-1,1):
            x,z=s*1.552,sign*1.414
            lathe(q,'734730',(x,0,z),[(-3.193,.177),(-2,.199),(-.409,.208)],12,'round')
            lathe(q,'445b50',(x,0,z),[(-3.2,.193),(-1.194,.214),(-.962,.219)],12,'round')
            for j in range(3):
                loop_y(q,('65755a','b0915d','9c7548')[j],(x,-.948+.082*j,z),.212,.033,12)
            for j in range(14):
                a=2.4*j
                pebble(q,('9fa17e','d8c996','a59973')[j%3],
                       (x+.211*sin(a),-1.12+.234*cos(2*j),z+.213*cos(a)),(.039,.056,.042),j,5)
            tube(q,'885238',[(x,-1.66,z),(x,-.375,-.062*sign)],.127,6)
            tube(q,'985934',[(x,-1.255,z),(.39*s,-.245,z)],.105,6)
        box(q,'955834',(0,-.41,s*1.414),(3.85,.231,.229))
    box(q,'8d5131',(0,-.274,0),(.21,.261,4))


def lookout():
    """Game north is -Z. Follow the cliff in one continuous run from NW to SE."""
    q=joint('CliffLookout')
    xs=[-4.28,-2.14,0,2.14,4.28]
    zs=[-2.31,-.77,.77,2.31]
    # Square-sawn joinery. No bevel modifier on small members or plank ends.
    def timber(color,p,size):
        box(q,color,p,size,bevel=0)

    for k in range(20):
        join=xs[1+(2*k)%3]
        z0=-2.5+k*.25+(.004 if k else 0)
        z1=-2.5+(k+1)*.25-(.004 if k<19 else 0)
        for j,(a,b) in enumerate(((-4.5,join-.005),(join+.005,4.5))):
            timber(('c98c58','d69f69','c58955','d1985f','ce9259')[(k+2*j)%5],
                   ((a+b)/2,-.08,(z0+z1)/2),(b-a,.16,z1-z0))

    # Each post is one continuous solid. A hipped end grain sheds rain.
    path=[(xs[0],zs[1])]+[(x,zs[0]) for x in xs]+[(xs[-1],z) for z in zs[1:]]+[(xs[-2],zs[-1])]
    for x,z in path:
        loft(q,[c for c in ('75452e','a1643e','674735','455854','71857a') for _ in range(4)],
             [[(x+u*r,y,z+v*r) for u,v in ((-1,-1),(1,-1),(1,1),(-1,1))]
              for y,r in ((-.034,.11),(.98,.11),(1.033,.11),(1.095,.11),(1.143,.069))],'square')

    for (x0,z0),(x1,z1) in zip(path,path[1:]):
        side=x0==x1
        x,z=(x0+x1)/2,(z0+z1)/2
        length=abs(x1-x0)+abs(z1-z0)
        half=length/2-.095  # tenon extends 15 mm past the post face
        def at(t,y,w=0):
            return (x+w,y,z+t) if side else (x+t,y,z+w)
        # Extrude a broad eased top profile only along the run. Fan the buried
        # end caps from the bottom corners to avoid tiny chamfer triangles.
        profile=[(-.082,-.065),(.082,-.065),(.082,.031),(.037,.065),(-.037,.065),(-.082,.031)]
        verts=[at(t,.92+dy,w) for t in (-half,half) for w,dy in profile]
        faces=[(k,(k+1)%6,6+(k+1)%6,6+k) for k in range(6)]
        faces += [tuple(j+i for i in f) for j in (0,6) for f in ((0,1,3),(1,2,3),(0,3,4),(0,4,5))]
        cage(q,['995c36','995c36','c18550','e1a966','e1a966','c18550']*2,verts,faces,'square')
        timber('a06239',at(0,.24),(.105,.095,2*half) if side else (2*half,.095,.105))
        count=4 if side else 6
        bottom,top=.2875-.012,.855+.012
        for i in range(1,count+1):
            t=(length-.22)*(i/(count+1)-.5)
            timber(('b57343','b97b49','b27642')[i%3],at(t,(top+bottom)/2),(.088,top-bottom,.088))

    # Ties and piers sit on the south bank. The braces travel north, their
    # plumb and level cuts buried inside the posts and the soffit respectively.
    for x in (-4.15,-2.14,0,2.14,4.15):
        timber('805036',(x,-.369,0),(.336,.402,4.94))
        for z,end in ((1.93,.43),(-.17,-2.16)):
            timber('784930',(x,-2.035,z),(.354,2.414,.368))
            timber('59665f',(x,-3.593,z),(.643,.414,.659))
            timber('94a08c',(x,-3.308,z),(.533,.188,.551))
            loft(q,'915638',[[(x+dx,y,d) for y,d in
                 ((-3.036,z-.165),(-2.623,z-.165),(-.552,end+.165),(-.552,end-.165))]
                 for dx in (-.13,.13)],'square')
    for z in (1.93,-.17):
        timber('84472e',(0,-.694,z),(8.96,.284,.396))


def outcrop(q,p,w,h,d,phase,green=True):
    """Fractured planes, weathered shelves and moss on the shaded shoulder."""
    x,y,z=p
    garden=q.name=='KaresansuiGarden'
    n=17
    steps=[(0,.76),(.158,.949),(.25,1),(.284,.968),(.446,.989),(.478,.885),
           (.52,.926),(.712,.816),(.78,.678),(.925,.617),(1,.301)]
    colors=['44575a','566b68','617576','6a7d79','768583','51645f',
            '758681','85918b','809088','98a397','b4b395']
    if garden:
        steps=[(0,.79),(.107,.974),(.23,1),(.298,.918),(.317,.892),(.427,.912),
               (.536,.762),(.571,.771),(.811,.717),(.964,.42),(1,.12)]
        colors=['39494b','4d5b58','52605c','687573','536360','687572',
                '78817a','6c7972','879185','879581','b3ae94']
    rings=[]
    for j,(t,r) in enumerate(steps):
        row=[]
        for k in range(n):
            a=tau*k/n
            f=r*(1+.126*sin(3*a+.7+phase+t)+.074*sin(7*a+phase+t*4)+.04*sin(11*a+2*phase))
            dy=(.078*cos(a+phase)+.042*sin(3*a+phase)+.031*sin(2*a+4*t))*min(1,5*t)
            lean=(.56 if garden else .261)*t*cos(phase)+.09*sin(6*t+phase)
            row.append((x+w*(f*cos(a)+lean),y+h*(t+dy),z+d*(f*sin(a)+.184*t)))
        rings.append(row)
    loft(q,[c for c in colors for i in range(n)],rings,'round')
    if green:
        for k in range(11):
            a=tau*k/n
            cx,cy,cz=rings[9][k]
            pebble(q,('4f793f','7d9d43','98af55')[k%3],
                   (cx,cy-.016,cz),(w*.267,h*.061,d*.325),phase+k)


def cave_arch():
    q=joint('CaveArch')
    # Horizontal bedding cut through by an asymmetric, continuous sea tunnel.
    # Cross sections wrap from the soffit to the front, over the bluff and
    # back down its rear. All strata share vertices, including the two feet.
    n=42
    def section(i):
        u=2*i/n-1
        v=abs(u)
        flank=max(0,(v-.72)/.28)
        t=min(1,v/.72)
        x=(1 if u>=0 else -1)*(2.356*sin(t*pi/2)-.261*flank)
        y=4.5-2.468*(1-cos(t*pi/2))**.74-3.232*flank
        y+=sin(i*1.04)*.146*sin(pi*v)+.15*sin(12*u)*sin(pi*v)
        ox=3.609*sin(u*pi*.65)+.102*sin(13*u)
        oy=5.87-.931*v-.41*t*t-5.329*flank
        oy+=(.252*sin(i*.728)+.15*sin(.418*i)+.107*cos(.97*i))*(1-flank)
        row=[]
        for r,z in ((0,-.87),(0,.042),(0,.723),(.074,1.164),(.232,1.327),(.258,1.217),
                    (.306,1.336),(.502,1.293),(.607,1.126),(.644,1.189),
                    (.854,1.118),(1,.741),(1,-.51),(.881,-1.137),(.414,-1.358)):
            erode=(.193*sin(.739*i+1.7*r)+.114*cos(i*1.876+r*2.6)+.098*sin(3.2*i+r))
            ridge=.101*sin(14*u+r*4)*sin(pi*v)
            row.append((x+(ox-x)*r+ridge, max(-1.2,y+(oy-y)*r+ridge),z+erode))
        return row
    rows=[section(i) for i in range(n+1)]
    palette=('465c60','506a69','5b7473','778579','819082','5c7068','818d81',
             '849184','677b75','869183','8c998d','a8ac92','829179','61786f','4e6666')
    loft(q,list(palette)*(n+1),rows,'round')
    for side in (-1,1):
        outcrop(q,(2.85*side,-1.2,1.056),.753,3.56 if side<0 else 2.711,.976,side*4)
        outcrop(q,(1.983*side,-1.2,1.417),.527,1.507 if side<0 else 1.992,.687,side*2)
        outcrop(q,(3.041*side,-1.2,-.683),.697,4.47,.987,side*2.42,False)
        for j in range(9):
            pebble(q,('617770','758479','4b615f')[j%3],
                   (side*(2.59+.68*sin(j*2.32)),-.437+.32*sin(j),1.9+.39*cos(j*1.327)),
                   (.402,.401+.177*sin(j*2.75),.395),j)
    for i in range(7,36):
        if 14<=i<17 or i in (25,26):
            continue
        x,y,z=rows[i][11]
        for j in range(3):
            pebble(q,('4c733e','719840','96ad4f')[j],(x+.119*sin(i*2+j),y-.116+.068*j,z-.321*j),
                   (.316+.121*sin(i*3),.196+.076*sin(i*2.77+j),.562),i+j)
        if i%3==0:
            for j in range(5):
                tube(q,'81a64c',[(x,y,z),(x+.091*j,y+.239+.149*cos(j),z-.216),
                     (x+.199*j-.381,y+.47+.187*sin(j+i),z-.283)],[.033,.056,.005],5)
    for i in (6,7,8,10,11,13,15,16,18,24,25,27,29,30,31,32,33,35,36):
        x,y,z=rows[i][4]
        count=4+(i*7)%8
        path=[(x+.079*sin(i+t*.91),y+.186-t*.137,z+.033+.072*cos(t*.52)) for t in range(count+1)]
        tube(q,'496441',path,[.027-.019*k/count for k in range(count+1)],5)
        for k,(xx,yy,zz) in enumerate(path[1:]):
            side=(-1)**k
            tube(q,('59904b','81a447','719946')[(i+k)%3],
                 [(xx,yy,zz),(xx+.077*side,yy-.045,zz+.037),(xx+.148*side,yy-.16,zz+.04)],
                 [.013,.071,.004],5)
    # Fit the whole weathered silhouette, including the small foreshore rocks.
    data=[pts for (node,mat,style),(pts,_,_) in buffers.items() if node==q]
    half=max(abs(x) for pts in data for x,_,_ in pts)
    for pts in data:
        pts[:]=[(x*3.8/half,y,max(-1.2,z)) for x,y,z in pts]


def sand_garden():
    q=joint('KaresansuiGarden')
    box(q,'736559',(0,-.104,0),(11.6,.152,9.6),bevel=.039)
    for s in (-1,1):
        box(q,'604134',(s*5.68,-.028,0),(.231,.206,9.6))
        box(q,'604134',(0,-.028,s*4.68),(11.162,.206,.231))
        for k in range(17):
            box(q,('7b8680','98a18d','a4a48b')[k%3],((k-8)*.655,-.014,s*4.452),(.641,.154,.221),bevel=.032)
        for k in range(14):
            box(q,('79847a','8d9985','a5aa97')[k%3],(s*5.456,-.014,(k-6.5)*.619),(.216,.152,.607),bevel=.032)
    rocks=[(-2.33,-.74,1.056,2.625,.742),(2.182,.782,.762,1.79,.831)]
    for j,(x,z,w,h,d) in enumerate(rocks):
        outcrop(q,(x,-.026,z),w,h,d,j*1.43+.9)
        for k in range(10):
            a=k*tau/10
            pebble(q,('607c42','8a9e54','96b359')[k%3],
                   (x+.84*w*cos(a),.074,z+.84*d*sin(a)),(.364,.123,.304),k)
    # One continuous displaced sand bed. Fade the straight furrows into the
    # circular rake paths rather than layering intersecting transparent rings.
    points, polys = [], []
    nx,nz=160,128
    for j in range(nz+1):
        z=8.735*(j/nz-.5)
        for i in range(nx+1):
            x=10.746*(i/nx-.5)
            wave=cos(tau*(z+.059*sin(.82*x))/.344)
            for cx,cz,w,h,d in rocks:
                dist=((x-cx)**2+(z-cz)**2)**.5
                weight=min(1,max(0,(2.317-dist)/.35))
                wave+=(cos(tau*dist/.342)-wave)*weight**2*(3-2*weight)
            points.append((x,.034+.046*wave,z))
            if i and j:
                k=len(points)-1
                polys.append((k-nx-2,k-1,k,k-nx-1))
    cage(q,'f3e4c7',points,polys,'sand')



def straw_hat(w,hat):
    """Closed straw brim with two through-holes and bound, rolled edges."""
    verts,faces,lookup=[],[],{}
    def vertex(x,z,top):
        y=(.031 if top else -.012)-.058*((x/.86)**2+(z/.74)**2)
        p=(x,y,z)
        if p not in lookup:
            lookup[p]=len(verts)
            verts.append(p)
        return lookup[p]

    # Each D-shaped half shares its straight edge with the other half.
    # Run a ray from the ear to each outline point to sample its oval.
    arc=[(.86*sin(pi*j/32),.74*cos(pi*j/32)) for j in range(1,32)]
    outline=[(0,.74),*arc,(0,-.74)]+[(0,.74*(j/8-1)) for j in range(1,16)]
    for s in (-1,1):
        sections=[]
        for x,z in outline:
            dx,dz=x-.482,z-.014
            r=((dx/.193)**2+(dz/.177)**2)**.5
            u,v=.482+dx/r,.014+dz/r
            sections.append([vertex(s*x,z,0),vertex(s*x,z,1),
                             vertex(s*u,v,1),vertex(s*u,v,0)])
        for i,row in enumerate(sections):
            prev=sections[i-1]
            for k in range(4):
                if k==0 and outline[i][0]==outline[i-1][0]==0:
                    continue
                j=(k+1)%4
                faces.append((prev[k],row[k],row[j],prev[j]))
        w.tube(hat,'d8933a',[(s*(.482+.195*cos(a)),.031-.058*(
               ((.482+.195*cos(a))/.86)**2+((.014+.179*sin(a))/.74)**2),
               .014+.179*sin(a)) for a in w.angles(36)],.009,6,closed=True)
    w.cage(hat,'efb852',verts,faces,.007)
    for i,r in enumerate((.99,.924,.865)):
        w.ring(hat,'ca8335' if i==0 else 'ffd471',(0,.031-.058*r*r,0),
               .86*r,.74*r,.012 if i==0 else .007,48)
    def crown(c,profile):
        w.loft(hat,c,[[(rx*sin(a),y,rz*cos(a)) for a in w.angles(32)]
                      for y,rx,rz in profile],'soft')
    crown('edb552',[(.009,.256,.47),(.047,.256,.461),(.166,.245,.414),
                    (.24,.23,.381),(.278,.171,.272)])
    crown('bc422c',[(.055,.258,.467),(.061,.263,.473),(.129,.255,.442),(.134,.248,.438)])
    w.sprig(hat,(.173,.121,.341),(.24,0,-.84),.196,.044)
    w.bead(hat,red,(.177,.119,.35),.049)


def neighbors():
    """Use the same closed-cage workshop as the festival cast and Nami."""
    from types import SimpleNamespace
    bpy.ops.wm.read_factory_settings(use_empty=True)
    w=SimpleNamespace(**runpy.run_path(str(Path(__file__).with_name('kit_expansion.py'))))
    sides=(-1,1)
    zero=(0,0,0)
    silk='fff3d9'
    def mark(q,p,r):
        x,y,z=p
        for dy in (.31,.06):
            w.block(q,ivory,(x,y+r*dy,z),(r,.127*r,.012),.002)
        w.block(q,ivory,(x,y-.222*r,z),(.137*r,.562*r,.012),.002)

    def crescent(q,x,y,z,s):
        w.tube(q,ink,[(x+s*t,y+dy,z-.021*abs(t/.087)) for t,dy in
               ((-.083,-.013),(-.045,.024),(0,.037),(.061,.019),(.091,-.019))],
               [.007,.017,.02,.016,.006],6)

    def eyes_and_cheeks(h,x,z,smiling=False,scale=1,eye_y=.024):
        for s in sides:
            if smiling:
                crescent(h,s*x,eye_y,z,s)
            else:
                w.face_eye(h,x*s,eye_y,z,scale)
                w.fleck(h,'97644d',(s*x+.012,eye_y-.042*scale,z+.037*scale),(.024,.013,.011))
            w.fleck(h,'f49778',((x+.119)*s,eye_y-.111,z-.042),(.073,.035,.024),-.12*s,yaw=.47*s)
            for j in range(2):
                w.fleck(h,'ffca97',((x+.102+.03*j)*s,eye_y-.111,z-.036-.011*j),
                        (.006,.019,.005),-.371)

    def ears(h,fur,inner,at=.445):
        for s in sides:
            w.oval(h,fur,(at*s,.301,-.026),(.177,.201,.132),(0,.22*s,-s*.37))
            w.oval(h,inner,((at+.019)*s,.322,.046),(.114,.138,.089),(0,.22*s,-s*.37))

    def tunic(name, coat, shade, trim, paw, width=.462, shoulder=.453, neck=1.414,
              cuff=None, shoes='673833', kimono=False, long=False):
        b,h,arms=w.rig(name,shoes,shoulder,neck,1.004,shoe=.142 if long else .15)
        # Fitted hem, flared obi and gathered shoulders with two cloth folds.
        profile=[(.211 if kimono else .317,1,.394),(.24 if kimono else .356,1.042,.412),
                 (.516,1.017,.415),(.656,.943,.386),(.826,.983,.405),(1.019,.96,.341),
                 (1.131,.693,.284),(1.165,.528,.218)]
        w.loft(b,[shade,coat,coat,shade,coat,coat,coat,shade],
               [[(width*r*sin(a)*(1+.049*cos(7*a)),y+.018*cos(3*a),
                  d*cos(a)*(1+.042*cos(7*a))) for a in w.angles(22)] for y,r,d in profile],'soft')
        w.sash(b,trim,.609,width*.983,.418,.094 if kimono else .061)
        w.ring(b,shade,(0,.279 if kimono else .366,0),width*1.007,.414,.015,26)
        for s in sides:
            w.tube(b,shade,[(s*.189,.16,.018),(s*.191,.319,0),(s*.144,.493,0)],[.117,.154,.141],10)
            if long:
                w.tube(b,ink,[(s*.183,.163,.015),(s*.178,.42,.031)],[.053,.071],9)
            w.fleck(b,trim,(s*.188,.184,.203),(.112,.028,.057),tilt=-.28)
            q,p=arms[s]
            elbow=Vector((s*(shoulder+.103),.778,.047))
            end=Vector((s*(shoulder+.093),.605+.042*s,.216))
            with w.frame(-Vector(p)):
                w.tube(q,[shade,coat,coat,coat,shade],
                       [(s*(shoulder-.071),1.064,-.026),p,elbow,elbow.lerp(end,.673),end],
                       [.114,.171,.219 if kimono else .183,.203 if kimono else .159,.13],10,True)
                w.tube(q,cuff or trim,[elbow.lerp(end,.599),elbow.lerp(end,.78),elbow.lerp(end,.92)],
                       [.197 if kimono else .168,.19 if kimono else .161,.17 if kimono else .147],10)
                hand=end+Vector((-.024*s,-.041,.041))
                w.oval(q,paw,hand,(.123,.118,.131))
                if name!='Momo' or s<0:
                    w.fleck(q,paw,hand+Vector((-.089*s,.028,.066)),(.056,.072,.061),-.33*s)
                if kimono:
                    w.tube(q,shade,[(s*(shoulder+.174),.891,.138),(s*(shoulder+.202),.768,.212),
                                    (s*(shoulder+.198),.673,.271)],[.009,.022,.005],5)
            # Cut the inner lapel at the overlap. Carry the outer one down to
            # the obi, using a flat folded strip with a narrow rice-silk lining.
            if kimono:
                levels=[(.253,1.061,.269),(.171,.952,.366),(.076,.874,.415),(-.012,.802,.436)]
                if long:
                    levels=[(.155,1.147,.061),(.158,1.119,.178),(.115,1.057,.305),
                            (.061,.959,.372),(-.012,.874,.406)]
                if s>0:
                    levels += ([(-.097,.776,.406),(-.167,.665,.322)] if long else
                               [(-.109,.724,.443),(-.191,.653,.407)])
                for color,left,right in ((ivory,-.075,-.031),(trim,-.034,.063)):
                    rows=[]
                    for xx,y,z in levels:
                        rows.append([(s*(xx+dx*.69),y-.724*dx,z+dz+.028*(s>0))
                                     for dx,dz in ((left,-.014),(right,-.014),(right,.017),(left,.017))])
                    w.loft(b,color,rows,.006)
            for j in range(2):
                t=s*width*(.53+.109*j)
                w.tube(b,shade,[(t,.55,.316-j*.049),(t*1.04,.438,.338-j*.041),
                                (t*1.1,.361,.297-j*.054)],[.007,.015,.004],5)
        return b,h,arms

    def apron(b,c,edge):
        # A cut bib follows the coat, widens into the skirt and curls at the hem.
        for s in sides:
            w.tube(b,edge,[(s*.23,1.058,.258),(s*.21,.922,.376),(s*.168,.821,.445)],.034,8)
        cuts=[(.293,.303,.434),(.317,.322,.449),(.565,.341,.464),
              (.628,.336,.459),(.739,.229,.458),(.902,.197,.417)]
        w.loft(b,c,[[(x*t,y+.012*t*t,z-.084*t*t+dz) for dz,ts in
                     ((0,(-1,-.5,0,.5,1)),(-.026,(1,.5,0,-.5,-1))) for t in ts]
                    for y,x,z in cuts],'soft')
        for s in sides:
            w.tube(b,edge,[(s*x,y+.013,z-.081) for y,x,z in cuts],.012,5)
        w.tube(b,edge,[(.309*t,.321,.451-.081*t*t) for t in (-1,-.5,0,.5,1)],.012,5)

    # Songbo — white badger blaze, wire spectacles, brass buttons and a worn satchel.
    b,h,arms=tunic('Songbo','20616a','193f51','d39847','574347',width=.475,cuff='163b49')
    w.plush(h,['695047','987459','b99870'],zero,(.589,.486,.477),power=.852,n=18)
    ears(h,'59444a','d68c6e')
    for s in sides:
        w.oval(h,'49343c',(s*.267,.054,.345),(.16,.346,.134),(.071,s*.399,-s*.481),16)
        w.oval(h,'fce6c1',(s*.137,.184,.409),(.074,.245,.078),(.21,.187*s,-s*.267))
        w.fleck(h,'fff0c9',(s*.242,.155,.489),(.136,.046,.051),-.121*s)
        w.fleck(h,'f1d6ac',(s*.324,-.144,.346),(.211,.136,.111),s*.16,yaw=s*.522)
    w.oval(h,ivory,(0,-.105,.411),(.241,.213,.169),n=18)
    w.muzzle(h,-.141,.632,ivory,ink,.18)
    eyes_and_cheeks(h,.227,.483,scale=.861)
    for s in sides:
        w.loop(h,'5a3930',(.231*s,.017,.549),.163,.147,.019,28)
        w.loop(h,'e5af58',(.231*s,.017,.555),.151,.136,.008,28)
        w.tube(h,'895537',[(.391*s,.029,.536),(.521*s,.057,.301),(.534*s,.122,.024)],.016)
    w.tube(h,'c98938',[(-.08,.026,.554),(0,.078,.568),(.08,.026,.554)],.017)
    w.lathe(h,'154051',zero,[(.347,.464),(.389,.498),(.461,.503)],28)
    w.lathe(h,'236271',zero,[(.446,.497),(.491,.573),(.614,.514),(.645,.27)],28,'soft')
    w.collar(h,'eca846',(0,.45,0),.504,.014,28)
    w.oval(h,'1b3748',(0,.367,.33),(.454,.042,.329),(-.04,0,0),n=20)
    w.block(h,red,(0,.526,.541),(.196,.143,.048),.023)
    mark(h,(0,.521,.572),.131)
    w.lathe(b,'124250',zero,[(.917,.363),(.974,.389),(1.078,.381),(1.115,.349)],20)
    w.collar(b,'dfa251',(0,.973,0),.388,.012,24)
    for i in range(4):
        w.bead(b,gold,(-.056,.479+.127*i,.435),.031)
    w.tube(b,'643627',[(-.431,1.055,.208),(-.271,.979,.387),(-.064,.827,.469),
        (.204,.691,.481),(.437,.51,.365)],.053,9)
    with w.frame((.354,.532,.392),(0,.28,-.121)):
        w.block(b,'7d402a',zero,(.51,.393,.187),.051)
        w.block(b,'bc6732',(0,.076,.096),(.514,.202,.077),.038)
        for s in sides:
            w.block(b,'633124',(.16*s,.016,.145),(.066,.218,.031),.011)
            w.bead(b,gold,(.16*s,-.039,.167),.028)
        for i in range(7):
            w.block(b,'ffce7e',(-.18+i*.06,.139,.137),(.028,.009,.01),.002)
    w.oval(b,'63483e',(-.308,.528,-.432),(.195,.227,.419),(.41,-.43,.2))

    # Xiaolang — a curled two-tone tail, festival happi and a removable sun hat.
    b,h,arms=tunic('Xiaolang','314d97','1d305d','ffd26c','ffda9a',.428,cuff='e9ecdb',neck=1.406)
    w.plush(h,['cb6733','eb8c37','ffb34d'],zero,(.565,.467,.464),n=18)
    for s in sides:
        # The full ears stay on the head, also when the hat is removed.
        for c,profile in (
            ('e98232',[(.371,.218,-.012,.178,.117),(.456,.407,0,.157,.122),
                       (.517,.603,-.005,.116,.095),(.556,.79,-.032,.032,.036),
                       (.552,.815,-.038,.009,.012)]),
            ('ffbf96',[(.431,.302,.09,.093,.048),(.474,.446,.095,.103,.058),
                       (.518,.586,.073,.072,.046),(.547,.741,.009,.01,.013)])):
            w.spike(h,c,zero,[(s*x,y,z,rx,rz) for x,y,z,rx,rz in profile],n=12)
        w.oval(h,'ffe5b8',(.227*s,-.148,.332),(.266,.167,.149),(0,.414*s,.22*s))
        w.fleck(h,'fff2cb',(.209*s,.177,.417),(.078,.046,.042),s*.16)
        w.tube(b,'e6e8db',[(s*.295,1.096,.248),(s*.201,.913,.396),(s*.122,.683,.443),
                 (s*.124,.364,.421)],.038)
        for i in range(3):
            w.block(b,ivory,(s*.28,.748+i*.067,.348),(.094,.026,.042),.006,(0,s*.567,.153*s))
    eyes_and_cheeks(h,.214,.446,scale=1.08)
    w.oval(h,ivory,(0,-.116,.442),(.232,.151,.122))
    w.oval(h,ink,(0,-.145,.556),(.084,.074,.023))
    w.fleck(h,'f47767',(0,-.182,.572),(.053,.048,.014))
    w.muzzle(h,-.091,.567,ivory,ink,.161)
    w.tube(b,'e95033',[(-.282,1.051,.322),(0,.916,.457),(.282,1.051,.322)],.067,9)
    w.fleck(b,red,(.011,.831,.467),(.069,.147,.061),-.48)
    w.bead(b,'f35e39',(0,.91,.489),.079)
    path=[(-.21,.442,-.294)]+[(-.461-.321*cos(a),.656+.324*sin(a),-.468-.083*cos(a))
          for a in (-1.94,-1.23,-.57,.12,.78,1.46,2.08,2.84,3.44)]
    w.tube(b,['bd5c2c','bd5c2c','de772e','e88237','ffa94c','ffbc65','ffe2a7','fff1c8','fff3ce','fff9dd'],
           path,[.108,.13,.148,.177,.192,.204,.194,.165,.135,.033],10,True)
    hat=w.joint('SummerHat','XiaolangHead',(0,.456,-.043))
    with w.frame((0,0,.043)):
        straw_hat(w,hat)

    # Chashen — a striped tanuki tail, tied kerchief, folded tea towel and apron.
    b,h,arms=tunic('Chashen','719846','395d46','e6ba69','684339',.495,.474,kimono=True)
    w.plush(h,['89523a','b67a4b','dba76f'],zero,(.603,.494,.476),n=18)
    ears(h,'58343a','dd976d',.487)
    for s in sides:
        w.oval(h,'5a3735',(.249*s,.014,.359),(.244,.183,.118),(.07,.46*s,s*.36))
        w.oval(h,'ffdfac',(s*.224,-.161,.347),(.261,.163,.129),(0,.42*s,.19*s))
        w.fleck(h,'ffe6b0',(s*.206,.173,.448),(.077,.029,.026),-.24*s)
    eyes_and_cheeks(h,.221,.498,True)
    w.muzzle(h,-.131,.545,'ffe7bc',ink,.202)
    w.oval(h,'543439',(.051,.484,-.207),(.27,.219,.231))
    w.oval(h,'c14f38',(0,.368,-.026),(.561,.164,.451))
    w.ring(h,'f28b50',(0,.339,0),.511,.441,.041,28)
    for i in range(10):
        a=(i-4.5)*.283
        w.bead(h,ivory,(.548*sin(a),.382,.448*cos(a)-.016),.019)
    for s in sides:
        w.fleck(h,red,(-.339+s*.083,.495,.281),(.071,.135,.067),-s*.69)
    apron(b,'fff1d0','d9aa69')
    w.fleck(b,'3b8458',(-.038,.571,.482),(.061,.122,.015),.82)
    w.fleck(b,'80ac39',(.073,.581,.483),(.039,.091,.015),-.74)
    with w.frame((.382,.498,.292),(0,.21,-.114)):
        w.block(b,'f1e0a5',zero,(.174,.391,.106),.029)
        for j in range(2):
            w.block(b,tea,(0,-.156+j*.043,.052),(.173,.018,.014),.003)
    for i in range(5):
        w.oval(b,('623934','cd8249')[i%2],(-.191-.128*i,.399+.077*i,-.358-.086*i),
               (.189,.18,.205),(.16,-.5,-.48))


    # Ache — pushed-up brass goggles, boot welts and a mallet on the belt.
    b,h,arms=tunic('Ache','287c7b','174958','c67a37','8f4f34',.445,cuff='9bc9b5',shoes='4b302e')
    w.plush(h,['7e412d','a36336','d09255'],zero,(.555,.457,.463),n=16)
    ears(h,'865038','d28a5a',.431)
    w.oval(h,'f7d297',(0,-.147,.353),(.417,.211,.157))
    w.muzzle(h,-.125,.558,'ffe0a6',ink,.226)
    w.whiskers(h,.227,-.132,.478,.334,ivory)
    eyes_and_cheeks(h,.223,.436,scale=.99)
    w.ring(h,'603527',(0,.245,-.009),.508,.406,.055)
    for s in sides:
        x=.208*s
        w.oval(h,'74412a',(x,.304,.373),(.198,.186,.091))
        w.oval(h,'348a94',(x,.314,.443),(.165,.149,.051))
        w.loop(h,'edaa44',(x,.313,.466),.167,.151,.029,24)
        w.fleck(h,'a8eee1',(x-.041,.345,.496),(.031,.079,.013),-.648)
        w.bead(h,ivory,(x+.057,.382,.491),.021)
        w.lathe(b,'60342c',(s*.185,0,0),[(.11,.141),(.233,.151),(.281,.154)],12)
        w.collar(b,'975d36',(s*.185,.267,0),.148,.023)
        w.oval(b,'372732',(s*.184,.047,.081),(.159,.042,.218))
    w.block(h,'e49939',(0,.303,.423),(.131,.062,.078))
    apron(b,'99522f','d88a41')
    w.block(b,'683521',(-.059,.516,.482),(.374,.181,.061),.029)
    for k in range(3):
        w.block(b,'bb6832',(-.155+k*.106,.531,.514),(.093,.171,.032),.015)
        w.bead(b,gold,(-.155+k*.106,.558,.531),.013)
    # Leather hanger folds over the back of the sash. The mallet lies
    # tangentially behind the elbow, including the forward-facing end cap.
    w.tube(b,'713a27',[(.307,.644,-.298),(.381,.641,-.361),(.49,.578,-.39)],
           [.044,.048,.053],8)
    with w.frame((.536,.535,-.391),(-.071,-.69,-.154)):
        w.block(b,'653527',(0,-.048,-.07),(.241,.202,.111),.027)
        w.block(b,'a05b30',(0,-.049,.014),(.212,.135,.103),.016)
        for s in sides:
            w.bead(b,gold,(s*.076,-.043,.067),.015)
        w.tube(b,'e6ac63',[(0,-.257,0),(0,.162,0)],.038)
        w.tube(b,'b37640',[(-.13,.161,0),(.13,.161,0)],.092,10)
        for s in sides:
            w.tube(b,'634237',[(s*.13,.161,0),(s*.156,.161,0)],.098,10)
            w.tube(b,'cf8d4e',[(s*.156,.161,0),(s*.164,.161,0)],.088,10)
    w.oval(b,'924d30',(0,.31,-.592),(.196,.138,.403),(-.215,.23,0))

    # Momo — small spiral horns among softly curling locks and paint-flecked linen.
    b,h,arms=tunic('Momo','688c94','304c6a','e29b46','765348',.412,.425,neck=1.384,cuff='e9d8b9')
    w.plush(h,['ae8169','d6a87b','f0c890'],zero,(.486,.444,.431),n=16)
    for j in range(15):
        a=j*tau/15
        w.oval(h,('f4deb0','fff2d0','fce9bf')[j%3],(.458*sin(a),.381*cos(a),.029),
               (.17+.019*cos(j),.146+.029*sin(3*j),.267),n=10,m=6)
    for j in range(5):
        w.oval(h,'ffeed1',((j-2)*.148,.292+.026*cos(j*2),.309),
               (.126,.142+.023*sin(j),.129),n=10,m=6)
    for s in sides:
        w.oval(h,'a86f51',(s*.543,.071,.018),(.214,.104,.105),(0,0,-s*.47))
        w.fleck(h,'f3aa89',(s*.587,.064,.096),(.126,.061,.036),-.49*s)
        w.tube(h,['a26844','d99754','f1bb68','d68d49','aa7240'],
               [(s*x,y,z) for x,y,z in ((.314,.322,.026),(.471,.449,.076),
                       (.589,.376,.145),(.541,.241,.219),(.454,.271,.214))],
               [.083,.106,.084,.061,.022],9,True)
        w.fleck(h,'795249',(.199*s,.119,.397),(.067,.019,.024),-.29*s)
    eyes_and_cheeks(h,.186,.416,scale=.987,eye_y=-.008)
    w.muzzle(h,-.133,.495,'ffe4bb','8f594e',.168)
    with w.frame((-.083,.454,-.028),(.022,0,.171)):
        w.oval(h,'193359',zero,(.528,.159,.428),n=20)
        w.oval(h,'305296',(-.061,.047,.011),(.507,.164,.401),n=20)
        w.tube(h,navy,[(-.061,.186,0),(-.087,.258,.027)],.038)
        w.fleck(h,'f5ba38',(.26,.049,.373),(.069,.04,.018),.222)
    apron(b,'ffdeb0','ab6438')
    for j,c in enumerate(('ce4531','388194','ed9042','658c43','ab5577','e2a622','41896c')):
        x=.204*sin(j*4)
        y=.442+.106*cos(j*2.5)+.027*j
        w.fleck(b,c,(x,y,.478-.057*(x/.238)**2),(.031+.014*sin(j),.047,.013),j)
        w.bead(b,c,(x+.046,y+.043,.475-.058*(x/.238)**2),.011)
    for s in sides:
        w.fleck(b,'b33637',(.102*s,.907,.447),(.118,.076,.053),.367*s)
    w.bead(b,'e86839',(0,.904,.469),.066)
    with w.frame((.049,.912,-.481),(.02,-.036,-.156)):
        w.block(b,'804326',zero,(1.191,1.308,.117),.038)
        w.block(b,'ffecb7',(0,0,-.067),(1.068,1.178,.038),.018)
        w.block(b,'bc853f',(0,.571,-.1),(.303,.141,.046),.022)
        for i in range(4):
            w.fleck(b,('759849','71a493','286979','427057')[i],
                    (-.369+.231*i,-.235,-.095-.008*i),(.144,.21,.012),-.41)
    # Tangent to the inside of the palm. Thumb, two curled digits and the
    # brush share a grip frame on ArmR, so the shaft cannot slide on a wave.
    q,p=arms[1]
    with w.frame(Vector((.494,.606,.257))-Vector(p),(.12,0,-.31)):
        with w.frame((-.055,0,.144)):
            w.tube(q,teak,[(0,-.195,0),(0,.411,0)],.0254,12)
            w.tube(q,'765348',[(-.031,.046,-.077),(-.064,.048,-.029),
                   (-.059,.046,.021),(-.027,.041,.054)],[.044,.037,.034,.031],9)
            for y in (-.052,-.006):
                w.tube(q,'765348',[(.109,y,-.059),(.074,y,-.007),(.053,y,.035),
                       (.014,y,.056)],[.046,.036,.029,.028],9)
            w.lathe(q,gold,zero,[(.405,.039),(.51,.045)],12)
            w.spike(q,['295d7f','387ba3','59b5b1'],zero,
                    [(0,.491,0,.04,.037),(.012,.583,0,.071,.044),(.055,.725,0,.005,.006)])

    # Yun — feathered facial discs, a jade hairpin and a folded bath towel.
    b,h,arms=tunic('Yun','d1a0aa','9c6f83','8f5775','f4e5c9',.502,.495,1.488,kimono=True)
    w.plush(h,['dbc6ad','f3e7cf','fff9e5'],zero,(.628,.532,.484),n=18)
    for s in sides:
        w.oval(h,'b79b8f',(s*.263,.027,.285),(.351,.357,.194),(0,s*.223,0),16)
        w.oval(h,'fff6db',(s*.243,.009,.341),(.321,.318,.161),(0,s*.203,0),16)
        crescent(h,s*.228,.011,.513,s)
        w.fleck(h,blush,(s*.353,-.093,.469),(.084,.034,.021),yaw=.32*s)
        for j in range(3):
            w.fleck(h,'f9ecd5',(s*(.381+.071*j),.229+.051*j,.321-.059*j),
                    (.098,.185,.091),-s*(.55+j*.104))
        w.fleck(h,'a5806a',(s*.248,.134,.492),(.111,.023,.019),s*.103)
        for j in range(3):
            w.fleck(b,'f2bdc1',(s*(.296+.031*j),.379+.103*j,.333-.047*j),
                    (.042,.081,.019),s*.577)
        w.oval(b,'883f62',(.163*s,.649,-.413),(.219,.126,.122),(0,.14*s,s*.335))
    w.tube(h,'ca7838',[(0,-.058,.468),(0,-.099,.586),(0,-.222,.607)],[.107,.083,.009],10)
    w.oval(h,'bcb0a2',(-.108,.493,-.199),(.296,.249,.21))
    w.oval(h,'eae3d5',(-.106,.526,-.164),(.259,.214,.196))
    w.ring(h,'956076',(-.109,.483,-.199),.276,.221,.021)
    w.tube(h,'a86839',[(-.221,.538,-.148),(.384,.692,-.039)],[.014,.022])
    w.bead(h,'418c7b',(.394,.697,-.042),.082,12)
    for k in range(5):
        a=k*tau/5
        w.fleck(h,'eb8d99',(.418+.073*cos(a),.323+.073*sin(a),.411),(.061,.061,.031))
    w.bead(h,gold,(.418,.323,.441),.042)
    w.sash(b,'85466a',.592,.507,.445,.113)
    w.ring(b,'efc27a',(0,.601,0),.542,.47,.021)
    w.bead(b,'45857b',(0,.601,.469),.069)
    for s in sides:
        x=.336*s
        w.loft(b,'fff2dc',[[(s*(x0+dx),y,z+dz) for dx,dz in
                      ((-.072,-.027),(.072,-.027),(.072,.027),(-.072,.027))]
               for x0,y,z in ((.336,.483,.497),(.336,.502,.498),(.314,.786,.454),
                               (.333,.993,.344),(.342,1.083,.119),(.347,1.074,-.213))],.012)
        for j in range(2):
            w.block(b,'86adb0',(x-.007*s,.535+.042*j,.519-.007*j),(.147,.017,.014),.003,(.151,0,0))

    # Liyin — thin egret plumes, cream turned cuffs and a sea-glass bell.
    b,h,arms=tunic('Liyin','304f80','20355a','6595a4','fff5dd',.384,.379,1.949,'ecdfbf','c77c31',True,True)
    w.tube(b,['dedbc8','f9eacb','fff4d8','fffaed','fdf6df'],
           [(0,1.046,0),(0,1.17,.026),(0,1.381,.092),(0,1.657,-.073),(0,1.928,0)],
           [.233,.179,.147,.134,.226],16,True)
    # A rolled nape falls into the two crossed lapels at the throat.
    w.loft(b,['20355a','304f80','6595a4',ivory,ivory],
           [[(rx*sin(a),h-.068*cos(a),.022+rz*cos(a)) for a in w.angles(28)]
            for h,rx,rz in ((1.099,.234,.253),(1.159,.224,.232),(1.221,.204,.209),
                            (1.231,.177,.182),(1.158,.165,.161))],'soft',closed=True)
    w.plush(h,['e2dfcb','fff6da','fffdef'],zero,(.426,.369,.429),n=16)
    for s in sides:
        for j in range(3):
            w.tube(h,('e4e4d1','fff6dc','fffefa')[j],
                [(s*.097,.199,-.17),(s*(.133+.014*j),.311,-.358),
                 (s*(.147+.054*j),.392+.062*j,-.634),(s*(.164+.067*j),.259+.109*j,-.949)],
                [.059,.073,.049,.005],7,True)
        w.fleck(h,'2d5062',(s*.223,.061,.343),(.118,.084,.051),s*.371,yaw=s*.42)
        w.fleck(h,'ba8550',(s*.221,.14,.331),(.078,.016,.024),s*.31)
        w.oval(b,'e5e6d3',(s*.104,.548,-.442),(.135,.115,.371),(.26,s*.121,0))
    eyes_and_cheeks(h,.196,.395,scale=.945,eye_y=.041)
    for y,c in ((-.095,'b45b2b'),(-.061,'ffb444')):
        w.loft(h,c,[[(r*cos(a),y-.074*t+.533*r*sin(a),z) for a in w.angles(12)]
                    for t,z,r in ((0,.343,.119),(.24,.489,.101),(1,.945,.009))],'soft')
    w.tube(h,'399b96',[(.285,.173,.241),(.442,.427,.161)],.016)
    for j in range(3):
        w.bead(h,('86e4d5','3ca99e','e69a3c')[j],(.394+.039*j,.336+.068*j,.177),.039)
    # A braided tab fixed to the outer face of the obi, clear of the sleeve.
    w.loop(b,'bd6832',(.174,.604,.39),.034,.045,.012,16)
    w.bead(b,gold,(.174,.607,.399),.024)
    w.tube(b,'bd6832',[(.174,.569,.398),(.189,.559,.446),(.216,.499,.515)],.012)
    with w.frame((.216,.488,.515)):
        w.lathe(b,['327984','5cbccc','9ee7e0','5cb7c0'],zero,
               [(-.176,.116),(-.099,.119),(-.019,.089),(.013,.024)],16,'soft')
        w.collar(b,'eaf9e1',(0,-.165,0),.112,.011)
        w.fleck(b,'f5fffc',(-.042,-.073,.094),(.015,.039,.011),-.28)
        w.bead(b,gold,(0,-.189,0),.027)
        w.block(b,'76cdc1',(.018,-.282,-.006),(.068,.162,.017),.004,(0,0,.181))
    w.bake()
    runpy.run_path(str(Path(__file__).with_name('gouache_atlas.py')))['bake_scene']('neighbors')
    tmp_path = Path(__file__).resolve().parents[1]/'.blender-tmp'/'v21_assets'/'neighbors.glb'
    status = bpy.ops.export_scene.gltf(filepath=str(tmp_path), export_format='GLB', export_yup=True,
        export_animations=False, export_cameras=False, export_lights=False, export_vertex_color='ACTIVE',
        export_texcoords=True, export_extras=False)
    assert status == {'FINISHED'}
    os.replace(tmp_path, OUT/'neighbors.glb')


def fitted_architecture():
    """Apply the joinery pass to TaikoBridge while the architecture cages are editable."""
    import tempfile
    import shutil
    kit = runpy.run_path(str(Path(__file__).with_name('kit_architecture.py')))

    def fitted_bridge(part):
        kit['bridge'](part)
        # Each plank's bottom end extends 7 mm into a tapered joint.
        # Leave the walking edges exactly on the sampled bridge curve.
        joints = posts = ends = 0
        for (_,bevel),(verts,_,_) in part.cages.items():
            for i,(x,y,h) in enumerate(verts):
                rise = kit['bridge_rise'](x)
                if abs(abs(y)-1.1)<1e-5:
                    if abs(h-rise+.182)<1e-5 and .001<abs(x)<4.999:
                        # The low pair starts the first or last ring of a plank.
                        first = i<4 or abs(verts[i-4][0]-x)<.01
                        x += -.007 if first else .007
                        joints += 1
                elif abs(x)>4.999:
                    # Recess beam and trim ends independently under the deck.
                    depth = .006 if bevel==.035 else .012
                    x *= (5-depth)/5
                    ends += 1
                elif bevel==.022 and abs(abs(abs(y)-.958)-.1035)<1e-5:
                    # Rebate the main post on both stringer faces.
                    y += (.006 if abs(y)<.958 else -.006)*(1 if y>0 else -1)
                    if h-rise>1:
                        h -= .007
                        posts += 1
                verts[i] = (x,y,h)

        # Reject a changed cage layout before exporting any unrelated geometry.
        assert (joints,posts,ends)==(28*4,14*4,10*8), (joints,posts,ends)

    # The kit resolves its builders from its own run_path namespace. Preserve
    # the remaining architecture, waterwheel clearance and animation checks.
    build = kit['build']
    build.__globals__['bridge'] = fitted_bridge
    with tempfile.TemporaryDirectory() as tmp:
        path = Path(tmp)/'architecture.glb'
        build(path)
        kit['verify'](path)
        shutil.copyfile(path,OUT/path.name)


if __name__ == '__main__':
    if '--verify-bridge' in sys.argv:
        fitted_architecture()
    else:
        landmarks()
        if '--landmarks-only' not in sys.argv:
            neighbors()

