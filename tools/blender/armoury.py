# Prépare les modèles Poly Haven et le bouclier de SHIELD : blender -b -P armoury.py -- <ph> <out>
import bpy,sys,math,os
from mathutils import Vector,noise
src,out=sys.argv[sys.argv.index('--')+1:][:2]
def clean():
    bpy.ops.wm.read_factory_settings(use_empty=True)
def load(n):
    before=set(bpy.data.objects); bpy.ops.import_scene.gltf(filepath=f'{src}/{n}/{n}.gltf')
    return [o for o in set(bpy.data.objects)-before]
def join(objs,name):
    ms=[o for o in objs if o.type=='MESH']
    for o in ms:
        mw=o.matrix_world.copy(); o.parent=None; o.matrix_world=mw
    for o in objs:
        if o.type!='MESH': bpy.data.objects.remove(o)
    bpy.ops.object.select_all(action='DESELECT')
    for o in ms:o.select_set(True)
    bpy.context.view_layer.objects.active=ms[0]
    if len(ms)>1: bpy.ops.object.join()
    o=bpy.context.object; bpy.ops.object.transform_apply(location=True,rotation=True,scale=True); o.name=name; return o
def bbox(o):
    c=[Vector(v.co) for v in o.data.vertices]
    return Vector([min(v[i] for v in c) for i in range(3)]),Vector([max(v[i] for v in c) for i in range(3)])
def decimate(o,tris):
    o.data.calc_loop_triangles(); n=len(o.data.loop_triangles)
    if n>tris:
        m=o.modifiers.new('d','DECIMATE'); m.ratio=tris/n; bpy.context.view_layer.objects.active=o; bpy.ops.object.modifier_apply(modifier='d')
def export(path,sz):
    for im in bpy.data.images:
        if im.size[0]>sz: im.scale(sz,sz)
    bpy.ops.export_scene.gltf(filepath=path,export_format='GLB',export_image_format='WEBP',export_image_quality=82,export_apply=True,export_yup=True)
    print('GLB',path,os.path.getsize(path)//1024,'Ko')
# --- armes : lame vers +Z, longueur 1, origine au centre de masse visuel
clean()
W=[('ornate_medieval_dagger','dagger',1400),('antique_estoc','sword',1800),('wooden_axe_03','axe',1400),('ornate_medieval_mace','mace',2000),('ornate_war_hammer','hammer',1800)]
for f,n,t in W:
    ob=load(f); print(f,[(x.name,[round(v,2) for v in x.location]) for x in ob])
    if n=='dagger':
        for x in [x for x in ob if 'heath' in x.name or 'cabbard' in x.name]: ob.remove(x); bpy.data.objects.remove(x)
    o=join(ob,n)
    if n=='axe':
        o.rotation_euler.z=math.pi/2; bpy.ops.object.transform_apply(rotation=True)
    decimate(o,t); a,b=bbox(o); L=max(b-a); c=(a+b)/2
    ax=max(range(3),key=lambda i:(b-a)[i]); print(n,'axe',ax,'dims',[round(x,3) for x in (b-a)])
    for v in o.data.vertices: v.co=(v.co-c)/L
    if ax!=2: raise SystemExit('axe inattendu '+n)
    # le côté lourd (tête ou lame) : écart latéral moyen de chaque moitié
    hi=[math.hypot(v.co.x,v.co.y) for v in o.data.vertices if v.co.z>.25]; lo=[math.hypot(v.co.x,v.co.y) for v in o.data.vertices if v.co.z<-.25]
    print(n,'haut',round(max(hi),3),'bas',round(max(lo),3))
export(out+'/weapons.glb',512)
# --- décor
clean()
P=[('brass_goblets','goblets',2200),('wooden_candlestick','candlestick',1400),('wooden_stool_01','stool',1200),('wine_barrel_01','barrel',3600)]
for f,n,t in P:
    ob=load(f)
    if n=='goblets':
        n='goblet'; ms=sorted([x for x in ob if x.type=='MESH'],key=lambda x:x.name); print('gobelets',[x.name for x in ms])
        for x in ms[1:]: ob.remove(x); bpy.data.objects.remove(x)
    o=join(ob,n); decimate(o,t); a,b=bbox(o); L=max(b-a); c=(a+b)/2
    for v in o.data.vertices: v.co=Vector((v.co.x-c.x,v.co.y-c.y,v.co.z-a.z))/L
export(out+'/props.glb',512)
# --- écu : face bombée, chant de fer, dos de bois ; puis 7 éclats
clean()
import bmesh,random
def half(t): # t : 0 en haut, 1 à la pointe ; demi-largeur de l'écu
    return .5*(1 if t<.32 else math.cos((t-.32)/.68*math.pi/2)**.62)
R,C=16,12
def mat(n,c,r,m):
    x=bpy.data.materials.new(n); x.use_nodes=True; b=x.node_tree.nodes['Principled BSDF']; b.inputs['Base Color'].default_value=(*c,1); b.inputs['Roughness'].default_value=r; b.inputs['Metallic'].default_value=m; return x
face,back,rim=mat('Face',(.8,.8,.8),.6,0),mat('Back',(.23,.13,.07),.85,0),mat('Rim',(.42,.4,.38),.38,1)
H=1.2
def P3(i,j,off):
    t=min(i/R,.9995); w=half(t); u=j/C*2-1; x=u*w; z=H/2-t*H
    top=.035*(1-abs(u)*1.0)*(1-min(1,t*6)) # légère pointe au sommet
    y=-(.17*(1-(x/.5)**2)+.03*math.sin(t*math.pi)) # bombé vers -Y (l'avant)
    return Vector((x,y+off,z+top))
def body(name):
    me=bpy.data.meshes.new(name); bm=bmesh.new(); uv=bm.loops.layers.uv.new('UVMap')
    F=[[bm.verts.new(P3(i,j,0)) for j in range(C+1)] for i in range(R+1)]
    B=[[bm.verts.new(P3(i,j,.05)) for j in range(C+1)] for i in range(R+1)]
    def q(vs,mi):
        f=bm.faces.new(vs); f.material_index=mi; f.smooth=True
        for l in f.loops: l[uv].uv=(l.vert.co.x+.5,(l.vert.co.z+H/2)/(H+.04))
    for i in range(R):
        for j in range(C):
            q([F[i][j],F[i+1][j],F[i+1][j+1],F[i][j+1]],0); q([B[i][j],B[i][j+1],B[i+1][j+1],B[i+1][j]],1)
    e=[(0,j) for j in range(C)]+[(i,C) for i in range(R)]+[(R,j) for j in range(C,0,-1)]+[(i,0) for i in range(R,0,-1)]
    for k in range(len(e)):
        a,b=e[k],e[(k+1)%len(e)]; q([F[a[0]][a[1]],F[b[0]][b[1]],B[b[0]][b[1]],B[a[0]][a[1]]],1)
    bmesh.ops.remove_doubles(bm,verts=bm.verts,dist=1e-4); bm.normal_update(); bm.to_mesh(me); bm.free()
    for m in(face,back,rim): me.materials.append(m)
    o=bpy.data.objects.new(name,me); bpy.context.scene.collection.objects.link(o); return o
def tube(name,pts,r,seg=6):
    me=bpy.data.meshes.new(name); bm=bmesh.new(); rings=[]; n=len(pts)
    for k,p in enumerate(pts):
        d=(pts[(k+1)%n]-pts[k-1]).normalized(); y=Vector((0,1,0)); s=d.cross(y).normalized(); y=s.cross(d)
        rings.append([bm.verts.new(p+s*r*math.cos(a)*1.25+y*r*math.sin(a)) for a in [2*math.pi*q/seg for q in range(seg)]])
    for k in range(n):
        for q in range(seg):
            f=bm.faces.new([rings[k][q],rings[k][(q+1)%seg],rings[(k+1)%n][(q+1)%seg],rings[(k+1)%n][q]]); f.smooth=True
    bm.normal_update(); bmesh.ops.recalc_face_normals(bm,faces=bm.faces); bm.to_mesh(me); bm.free(); me.materials.append(rim)
    o=bpy.data.objects.new(name,me); bpy.context.scene.collection.objects.link(o); return o
edge=[P3(0,j,.022) for j in range(C)]+[P3(i,C,.022) for i in range(R)]+[P3(R,C//2,.022)]+[P3(i,0,.022) for i in range(R-1,0,-1)]
b=body('shield'); r=tube('shield_rim',edge,.024)
# rivets
riv=[]
for k in range(0,len(edge),4):
    p=edge[k]*1; c=Vector((0,p.y,.05)); q=p+(c-p).normalized()*.055; q.y-=.03+.03
    bpy.ops.mesh.primitive_uv_sphere_add(segments=6,ring_count=4,radius=.017,location=q); s=bpy.context.object; s.data.materials.append(rim); riv.append(s)
bpy.ops.object.select_all(action='DESELECT')
for s in riv: s.select_set(True)
r.select_set(True); bpy.context.view_layer.objects.active=r; bpy.ops.object.join(); r.name='shield_rim'
# éclats : cellules de Voronoï découpées dans l'écu plein
random.seed(5); seeds=[Vector((0,0,.05)),Vector((-.3,0,.38)),Vector((.28,0,.42)),Vector((-.27,0,-.02)),Vector((.3,0,.02)),Vector((-.1,0,-.36)),Vector((.14,0,-.25))]
for k,s in enumerate(seeds):
    o=body(f'shard_{k}'); bm=bmesh.new(); bm.from_mesh(o.data)
    for j,t in enumerate(seeds):
        if j==k: continue
        n=(t-s); n.y=0; m=(s+t)/2
        g=bm.verts[:]+bm.edges[:]+bm.faces[:]
        x=bmesh.ops.bisect_plane(bm,geom=g,plane_co=m,plane_no=n.normalized(),clear_outer=True)
        ed=[e for e in x['geom_cut'] if isinstance(e,bmesh.types.BMEdge)]
        if ed:
            y=bmesh.ops.edgeloop_fill(bm,edges=ed,mat_nr=1)
    c=sum((v.co for v in bm.verts),Vector())/len(bm.verts)
    for v in bm.verts: v.co-=c
    bm.to_mesh(o.data); bm.free(); o.location=c; print('éclat',k,len(o.data.polygons))
export(out+'/shield.glb',512)
