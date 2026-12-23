import bpy, numpy as np, math, os
from mathutils import Quaternion
from math import radians as rad
b=bpy
o=b.context.object
o.name='Pidun'
x,y,z=np.array([v.co[:] for v in o.data.vertices]).T
def ramp(a,l,h):
    t=np.clip((a-l)/(h-l),0,1)
    return t*t*(3-2*t)
b.ops.object.armature_add(enter_editmode=True)
r=b.context.object
r.name='PidunRig'
r.show_in_front=True
r.data.display_type='STICK'
bones=r.data.edit_bones
bones.remove(bones[0])
weights={}
def bone(name,p,q,parent=None,w=None):
    a=bones.new(name)
    a.head=p
    a.tail=q
    if parent: a.parent=bones[parent]
    if w is not None: weights[name]=w
head=ramp(z,.267,.424)*(1-ramp(y,.049,.148))
tail=ramp(z,.315,.39)*ramp(y,.27,.35)*(1-ramp(abs(x),.043,.086))
body=1-head-tail
leg=ramp(abs(x),.046,.116)*(1-ramp(z,.063,.238))*ramp(abs(y),.045,.138)
hip=ramp(y,.06,.22)*ramp(abs(x),.012,.15)*.8
ear=ramp(z,.608,.807)*ramp(abs(x),.037,.105)
trunk=body*(1-leg)
chest=1-ramp(y,-.17,.19)
bone('Root',(0,0,0),(0,0,.09))
bone('Pelvis',(0,.225,.19),(0,.1,.24),'Root',trunk*(1-hip)*(1-chest))
bone('Spine',(0,.1,.24),(0,-.157,.262),'Pelvis',trunk*(1-hip)*chest)
bone('Head',(0,-.145,.335),(0,-.145,.596),'Spine',head*(1-ear))
bone('Tail',(0,.327,.35),(0,.405,.419),'Pelvis',tail)
for s,side in [(1,'.L'),(-1,'.R')]:
    mask=(x>=0) if s==1 else (x<0)
    bone('Ear'+side,(s*.16,0,.685),(s*.185,0,.91),'Head',head*ear*mask)
    bone('Hip'+side,(s*.09,.19,.219),(s*.17,.325,.22),'Pelvis',trunk*hip*mask)
    for tag,cy,parent in [('Front',-.191,'Spine'),('Hind',.235,'Pelvis')]:
        w=body*leg*mask*(y*cy>0)
        upper=ramp(z,.068,.156)
        foot=1-ramp(z,.02,.078)
        a=s*.152
        bone(tag+side,(a,cy,.21),(a,cy+.015,.107),parent,w*upper)
        bone(tag+'Shin'+side,(a,cy+.015,.107),(a,cy,.046),tag+side,w*(1-upper)*(1-foot))
        bone(tag+'Paw'+side,(a,cy,.046),(a,cy-.064,.031),tag+'Shin'+side,w*(1-upper)*foot)
b.ops.object.mode_set(mode='OBJECT')
o.parent=r
o.modifiers.new('Skin','ARMATURE').object=r
W=np.stack(list(weights.values()),1)
assert np.allclose(W.sum(1),1)
W[W<1e-4]=0
ids=np.argsort(W,axis=1)[:,-4:]
W/=np.take_along_axis(W,ids,axis=1).sum(1)[:,None]
groups=[o.vertex_groups.new(name=n) for n in weights]
for i,row in enumerate(ids):
    for j in row:
        if W[i,j]: groups[j].add([i],float(W[i,j]),'REPLACE')
scene=b.context.scene
scene.frame_start=1
scene.frame_end=97
scene.render.fps=24
def key(frame,angles):
    for p in r.pose.bones:
        axis,d=angles.get(p.name,('X',0))
        q=p.bone.matrix_local.to_quaternion()
        p.rotation_quaternion=q.inverted() @ Quaternion(tuple(int(c==axis) for c in "XYZ"),rad(d)) @ q
        p.keyframe_insert('rotation_quaternion',frame=frame)
key(1,{})
key(17,{'Head':('Z',24),'Ear.L':('Y',18),'Ear.R':('Y',-9),'Tail':('X',-28),'Front.L':('X',-32),'FrontShin.L':('X',12)})
key(33,{})
key(49,{'Hip.L':('Z',13),'Hip.R':('Z',-13),'Tail':('Y',30),'Hind.R':('X',24)})
key(65,{})
key(81,{'Spine':('X',-35),'Head':('X',29),'Front.L':('X',-27),'Front.R':('X',-27)})
key(97,{})
r.animation_data.action.name='RigCheck'
scene.frame_set(1)
b.context.preferences.filepaths.save_version=0
b.ops.wm.save_as_mainfile(filepath=os.path.abspath('pidun-C-rig.blend'))
b.ops.export_scene.gltf(filepath=os.path.abspath('pidun-C-rig.glb'),export_animation_mode='ACTIVE_ACTIONS',export_frame_range=True)
