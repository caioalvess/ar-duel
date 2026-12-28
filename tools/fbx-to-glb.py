# Convert an FBX viewmodel to a game-ready .glb, through Blender, headless.
#
#   "C:\Program Files\Blender Foundation\Blender 5.2\blender.exe" --background \
#       --python tools/fbx-to-glb.py -- in.fbx out.glb [--drop A,B] [--keep clip1,clip2]
#
# Why Blender and not the browser: three.js can read an FBX and write a glTF,
# and for a rigid model that works. For a SKINNED one it does not. Exporting
# this pack's hands through GLTFExporter detached every leaf bone into its own
# scene root, which silently breaks the pose — the arms come out splayed
# apart instead of joined on the grip, and nothing errors. Blender's FBX
# importer and glTF exporter keep the armature intact.
#
# What this also does, because an FBX from a DCC tool is never just the model:
#   - deletes the lights, cameras and scene props the author left in
#   - keeps only the animations asked for
#   - leaves textures alone; they are resized and attached separately, since
#     the FBX points at absolute paths from the author's own machine

import sys
import os
import bpy

argv = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else []
if len(argv) < 2:
    print('uso: ... -- entrada.fbx saida.glb [--drop A,B] [--keep clipe1,clipe2]')
    sys.exit(1)

src, dst = argv[0], argv[1]
drop = []
keep = []
tex_spec = None
for i, a in enumerate(argv):
    if a == '--drop' and i + 1 < len(argv):
        drop = [x.strip() for x in argv[i + 1].split(',') if x.strip()]
    if a == '--keep' and i + 1 < len(argv):
        keep = [x.strip() for x in argv[i + 1].split(',') if x.strip()]
    if a == '--tex' and i + 1 < len(argv):
        import json
        tex_spec = json.load(open(argv[i + 1], encoding='utf-8'))

bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.fbx(filepath=src)
print(f'importado: {len(bpy.data.objects)} objetos')

# Scene furniture. Lights and cameras come through as objects and would be
# exported as glTF lights and cameras; the props are someone's turntable.
removed = []
for ob in list(bpy.data.objects):
    bare = ob.name.replace('.', '')
    if ob.type in {'LIGHT', 'CAMERA'} or ob.name in drop or bare in drop             or any(ob.name.startswith(d.rstrip('0123456789')) for d in drop):
        removed.append(f'{ob.name}({ob.type})')
        bpy.data.objects.remove(ob, do_unlink=True)
print('removido:', ', '.join(removed) or 'nada')

# Animations. An FBX carries one action per track and the exporter writes all
# of them; most are one-frame junk from the author's scene setup.
# Matched on the SUFFIX, and this matters: Blender prefixes every imported
# action with the object it belongs to, so the clip an FBX viewer calls
# `Hands|Shot` arrives as `Hands|Hands|Shot`. Matching on the full name found
# nothing, every action was deleted including the one the armature was using,
# and the export came out with zero animations and no error.
#
# Survivors are renamed to the short name the game asks for, and one is left
# assigned to the armature so the exporter has something to walk.
if keep:
    # Deduplicated too: the same clip is imported once per object that
    # referenced it, so `Shot` arrives as both `Hands|Hands|Shot` and
    # `Camera|Hands|Shot`. Keeping both exports the animation twice and the
    # game picks whichever it meets first, which may be the camera's copy.
    # The armature's own copy wins.
    armature_names = [o.name for o in bpy.data.objects if o.type == 'ARMATURE']
    ordered = sorted(
        bpy.data.actions,
        key=lambda a: 0 if any(a.name.startswith(n + '|') for n in armature_names) else 1,
    )
    kept, dropped, taken = [], [], set()
    for act in ordered:
        match = next((k for k in keep if act.name.endswith(k)), None)
        short = match.split('|')[-1] if match else None
        if match and short not in taken:
            taken.add(short)
            act.name = short
            kept.append(short)
        else:
            dropped.append(act.name)
            bpy.data.actions.remove(act)
    print('clipes mantidos:', ', '.join(kept))
    print('clipes descartados:', len(dropped))

    # Bake every kept action down onto every bone.
    #
    # This rig is driven by IK: the keys live on control bones named l_IK,
    # r_IK, l_pole and camera_target, and the arm bones follow through
    # constraints that Blender evaluates. glTF has no constraints — only
    # per-bone keyframes — so exporting as imported ships the controllers
    # and leaves the arms in their rest pose. On screen that reads as two
    # forearms splayed apart that never move, with no error anywhere.
    #
    # Visual keying evaluates the constraints and writes the result onto the
    # bones themselves, which is what glTF can carry.
    no_bake = '--nobake' in argv
    arm = next((o for o in bpy.data.objects if o.type == 'ARMATURE'), None)
    if arm:
        bpy.context.view_layer.objects.active = arm
        arm.select_set(True)
        if not arm.animation_data:
            arm.animation_data_create()

        def assign(action):
            # Blender 4.4 introduced slotted actions: assigning .action alone
            # binds nothing, the action has no effect, and frame_range reads
            # as a single frame. The bake then produces two identical keys per
            # track and every clip comes out frozen — which is exactly what
            # happened, with no warning from anything.
            arm.animation_data.action = action
            slots = getattr(action, 'slots', None)
            if slots and hasattr(arm.animation_data, 'action_slot'):
                for slot in slots:
                    if slot.target_id_type in {'OBJECT', 'ARMATURE', ''}:
                        arm.animation_data.action_slot = slot
                        break
                else:
                    arm.animation_data.action_slot = slots[0]

        baked = []
        for act in ([] if no_bake else list(bpy.data.actions)):
            assign(act)
            start, end = (int(round(v)) for v in act.frame_range)
            if end <= start:
                end = start + 1
            print(f'  {act.name}: quadros {start}..{end}')
            bpy.context.scene.frame_start = start
            bpy.context.scene.frame_end = end
            bpy.ops.object.mode_set(mode='POSE')
            bpy.ops.pose.select_all(action='SELECT')
            bpy.ops.nla.bake(
                frame_start=start,
                frame_end=end,
                # Not only_selected: selection state is a UI concept and
                # bpy.ops.pose.select_all does nothing reliable with no
                # window, so the bake silently covered no bones and wrote two
                # identical keys per track.
                only_selected=False,
                visual_keying=True,
                clear_constraints=False,
                clear_parents=False,
                use_current_action=False,
                bake_types={'POSE'},
            )
            new_act = arm.animation_data.action
            try:
                fc = sum(len(c.keyframe_points) for c in new_act.fcurves)
                print(f'    bake -> {new_act.name}: {len(new_act.fcurves)} curvas, {fc} chaves')
            except Exception as e:
                print('    bake sem fcurves:', e)
            new_act.name = act.name + '_baked'
            baked.append((act, new_act))
            bpy.ops.object.mode_set(mode='OBJECT')

        for old_act, new_act in baked:
            name = old_act.name
            bpy.data.actions.remove(old_act)
            new_act.name = name
        print('assadas:', ', '.join(n for _, n in [(a, b.name) for a, b in baked]))

        # One NLA track per action, each holding a single strip.
        #
        # export_animation_mode='ACTIONS' looked like the obvious choice and
        # it silently exported only two of the four clips as two identical
        # keyframes — no warning, no error, just a frozen viewmodel. NLA
        # strips are what the exporter walks reliably: each strip becomes one
        # named glTF animation.
        arm.animation_data.action = None
        for track in list(arm.animation_data.nla_tracks):
            arm.animation_data.nla_tracks.remove(track)
        for act in sorted(bpy.data.actions, key=lambda a: a.name):
            track = arm.animation_data.nla_tracks.new()
            track.name = act.name
            strip = track.strips.new(act.name, int(act.frame_range[0]), act)
            strip.name = act.name
        print('faixas NLA:', ', '.join(t.name for t in arm.animation_data.nla_tracks))

# Textures. The FBX names them with absolute paths from the author's machine,
# so Blender imports the material with empty image slots. Rebuild each named
# material as a clean Principled BSDF with the maps given on the command line;
# anything the FBX half-wired is replaced rather than patched.
if tex_spec:
    for mat_name, maps in tex_spec.items():
        mat = bpy.data.materials.get(mat_name)
        if not mat:
            print(f'material ausente: {mat_name}')
            continue
        mat.use_nodes = True
        nt = mat.node_tree
        nt.nodes.clear()
        out = nt.nodes.new('ShaderNodeOutputMaterial')
        bsdf = nt.nodes.new('ShaderNodeBsdfPrincipled')
        nt.links.new(bsdf.outputs['BSDF'], out.inputs['Surface'])

        def hook(path, socket, non_colour=False, normal=False):
            if not path or not os.path.exists(path):
                print(f'  textura nao encontrada: {path}')
                return
            tex = nt.nodes.new('ShaderNodeTexImage')
            tex.image = bpy.data.images.load(path)
            if non_colour:
                tex.image.colorspace_settings.name = 'Non-Color'
            if normal:
                nm = nt.nodes.new('ShaderNodeNormalMap')
                nt.links.new(tex.outputs['Color'], nm.inputs['Color'])
                nt.links.new(nm.outputs['Normal'], bsdf.inputs['Normal'])
            else:
                nt.links.new(tex.outputs['Color'], bsdf.inputs[socket])

        hook(maps.get('base'), 'Base Color')
        hook(maps.get('rough'), 'Roughness', non_colour=True)
        hook(maps.get('metal'), 'Metallic', non_colour=True)
        hook(maps.get('normal'), None, non_colour=True, normal=True)
        print(f'material refeito: {mat_name}')

for ob in bpy.data.objects:
    if ob.type == 'ARMATURE':
        print(f'armature: {ob.name}, {len(ob.data.bones)} ossos')
    if ob.type == 'MESH':
        print(f'malha: {ob.name}, {len(ob.data.polygons)} faces, '
              f'materiais: {[m.name for m in ob.data.materials if m]}')

bpy.ops.export_scene.gltf(
    filepath=dst,
    export_format='GLB',
    export_animations=True,
    # Every action becomes its own named clip rather than one merged timeline,
    # which is how the game asks for them: fire, reload, idle.
    export_nla_strips=True,
    export_animation_mode='NLA_TRACKS',
    export_skins=True,
    export_morph=False,
    export_apply=False,          # modifiers on a skinned mesh would freeze it
    export_yup=True,
    export_cameras=False,
    export_lights=False,
    export_materials='EXPORT',
    export_image_format='AUTO',
)
print('escrito:', dst, os.path.getsize(dst), 'bytes')
