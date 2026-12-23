"""Run in Blender 4.4 with pidun-C-rig.blend open."""
import bpy as b
import numpy as np
import os
from math import radians, sin, cos, pi
from mathutils import Euler

root = os.path.dirname(b.data.filepath)
scene = b.context.scene
rig = b.data.objects['PidunRig']
dog = b.data.objects['Pidun']
scene.frame_set(0)
rig.animation_data_clear()
b.data.actions.remove(b.data.actions['RigCheck'])
shader = next(n for n in dog.active_material.node_tree.nodes if n.type=='BSDF_PRINCIPLED')
shader.inputs['Coat Weight'].default_value = .42
shader.inputs['Coat Roughness'].default_value = .18
scene.render.fps = 36
scene.frame_start, scene.frame_end = 0, 80
basis = dog.shape_key_add(name='Basis')
xyz = np.array([v.co[:] for v in basis.data])
x, y, z = xyz.T
a = abs(x)

def smooth(t, low, high):
    f = np.clip((t-low)/(high-low), 0, 1)
    return f*f*(3-2*f)

def shape(name, dx=0, dy=0, dz=0):
    k = dog.shape_key_add(name=name)
    coords = xyz + np.stack(np.broadcast_arrays(dx,dy,dz,x)[:3],axis=1)
    k.data.foreach_set('co', coords.astype('f').ravel())
    return k

face = 1-smooth(y,-.25,-.13)
eye = face*smooth(a,.026,.055)*(1-smooth(a,.135,.174))
lid = .548 + .12*(a-.09)
fold = .98*eye*(1-smooth(abs(z-lid),.043,.092))
blink = shape('Blink', dy=(z-lid)*.42*fold, dz=np.clip(lid-z,-.043,.043)*fold)
brow = shape('Surprise', dz=eye*.032*np.exp(-((z-.581)/.031)**2))
smile = shape('Smile', dz=.024*face*np.exp(-((a-.083)/.052)**2-((z-.451)/.044)**2))
free = smooth(z,.035,.18)
squash = shape('Squash', .12*x*free, .075*y*free, -.135*z*free)
stretch = shape('Rebound', -.06*x*free, -.04*y*free, .072*z*free)
rump = smooth(y,.055,.29)*free*(1-smooth(z,.35,.45))
lift = shape('Squeeze', -.17*x*rump, -.018*rump, .043*rump)
sway = shape('Wiggle', dx=.065*rump)
sway.slider_min = -1
keys = dog.data.shape_keys
tracks = []
def pose(t, angles, values):
    for p in rig.pose.bones:
        q = p.bone.matrix_local.to_quaternion()
        e = Euler(tuple(map(radians,angles.get(p.name,(0,0,0)))))
        p.rotation_quaternion = q.inverted() @ e.to_quaternion() @ q
        p.keyframe_insert('rotation_quaternion',frame=t)
    for k in list(keys.key_blocks)[1:]:
        k.value = values.get(k.name,0)
        k.keyframe_insert('value',frame=t)

def clip(name):
    for obj in [rig,keys]:
        ad = obj.animation_data
        action = ad.action
        action.name = name + '.' + obj.name
        ad.action = None
        track = ad.nla_tracks.new()
        track.name = name
        track.strips.new(name,0,action)
        track.mute = True
        tracks.append(track)

for t in range(145):
    u = 2*pi*t/144
    breath = (1-cos(2*u))/2
    pose(t,{'Head':(2*breath,5*sin(u),8*sin(u)),
            'Ear.L':(0,6*sin(2*u),0),'Ear.R':(0,-5*sin(2*u),0),
            'Tail':(0,22*sin(6*u),0)},
         {'Rebound':.23*breath,'Smile':.42*breath,
          'Blink':max(0,1-abs(t-46)/4,1-abs(t-119)/4)})
clip('Idle')

for t in range(55):
    u = np.interp(t,[0,4,10,24,39,54],[0,0,1,.92,.23,0])
    pose(t,{'Head':(9*u,-10*u,30*u),'Front.L':(-46*u,0,0),
            'FrontShin.L':(18*u,0,0),'Tail':(0,32*u*sin(t*.52),0),
            'Ear.L':(-15*u,12*u,0),'Ear.R':(-15*u,-12*u,0)},
         {'Surprise':u,'Smile':u,'Blink':max(0,1-abs(t-4)/4),
          'Squash':np.interp(t,[0,4,9,31,37,46,54],[0,.85,0,0,.48,0,0]),
          'Rebound':np.interp(t,[0,4,9,16,37,42,54],[0,0,1,0,0,.42,0])})
clip('Poke')

# Four beats at 108 BPM. Both rear paws stay planted.
for t in range(81):
    u = 2*pi*t/80
    phase = t%40
    pulse = np.interp(phase,[0,4,9,16,20,24,30,36,40],[0,1,.84,.81,.4,0,0,0,0])
    bounce = np.interp(phase,[0,5,16,24,30,37,40],[0,1,.38,0,.26,0,0])
    pose(t,{'Spine':(-26-6*pulse,0,0),'Head':(23+5*pulse,6*sin(u),13*sin(u)),
            'Front.L':(-30-17*sin(u),0,0),'Front.R':(-30+17*sin(u),0,0),
            'Hip.L':(0,0,6*pulse),'Hip.R':(0,0,-6*pulse),
            'Tail':(-14*pulse,28*sin(2*u),0),'Ear.L':(0,9*sin(2*u-.6),0),
            'Ear.R':(0,-9*sin(2*u-.6),0)},
         {'Wiggle':.82*sin(u),'Squeeze':pulse,'Rebound':bounce*.68,
          'Squash':.52*max(0,1-abs(phase-24)/6),'Smile':.8,
          'Blink':max(0,1-abs(t-24)/4)})
clip('Rhythm108')

for track in tracks:
    track.mute = False
scene.frame_set(0)
b.context.preferences.filepaths.save_version = 0
b.ops.export_scene.gltf(filepath=os.path.join(root,'pidun-C-motion.glb'),
    export_animation_mode='ACTIONS',export_merge_animation='NLA_TRACK',export_frame_range=False,export_morph_normal=False)
for track in tracks:
    track.mute = track.name != 'Rhythm108'
scene.frame_set(0)
b.ops.wm.save_as_mainfile(filepath=os.path.join(root,'pidun-C-motion.blend'))
