# ARENA STRIKE — 3D Shooter

A tactical browser FPS built with **React + Vite + Three.js**. Two modes: an endless
survival wave mode and team deathmatch over a LAN server, with a buy menu, weapon
upgrades, equipment and bots.

```bash
npm install
npm run dev          # http://localhost:5173
npm run build        # single-file build in dist/
node lan-server.mjs  # optional LAN match server (multiplayer)
```

Controls: `WASD` move · `Space` jump · `C` crouch · `Shift` walk · `LMB` fire ·
`RMB` aim · `R` reload · `B` shop · `G` grenade · `1/2/3` weapons · `Q` last
weapon · `Tab` scoreboard (all rebindable in Settings).

---

## Animation system

Everything that moves is driven procedurally from the simulation state, so
animations stay in sync with gameplay instead of playing on a timer. All the
curve math lives in `src/game/anim.ts` as pure functions (damped springs,
noise, easing, gait solving) which makes it frame-rate independent and testable
outside the browser.

### Characters — `soldierPose()`
Each soldier is a small rig: pelvis → spine → neck, hip and knee joints per leg.
The pose solver blends five layers by weight:

* **idle** – breathing, a slow weight shift, knee softening, head drift
* **locomotion** – the gait phase advances with *distance travelled*, so the
  feet never skate; thigh swing and pelvis roll scale with speed, the knees flex
  through the swing phase and straighten at contact, and the shoulders counter
  rotate against the hips
* **crouch / airborne** – separate blends that fold or tuck the legs
* **reactions** – hit flinches (torso recoil, head snap) and rifle kick per shot
* **death** – knees buckle, the body folds and tips over with an eased fall

Head look-at is solved from the bot's live aim target (clamped and damped), so
enemies actually watch what they shoot at. Feet are planted by a two-bone
forward-kinematics solve: the pelvis and leg roots are lowered or raised until
the lowest boot corner touches the ground, which produces the natural
double-support bob for free and keeps crouch and death poses grounded.

### First person weapon — `viewPose()`
One pose is composed from: hip position, a figure-eight walk bob, **look sway**
(the weapon lags behind the camera using the smoothed mouse velocity), a
spring-driven recoil kick, an ADS blend, a reload animation (dip, roll, magazine
out, insert punch), a draw/holster arc when switching slots, crouch/jump
offsets, a landing dip, and the knife swing arc. A detachable magazine prop and
the support hand follow the reload timings.

Firing also spawns a brass casing with a small ballistic sim (pooled, bounces off
the floor), a randomised muzzle flash sprite and a world light pulse.

### Camera
Subtle head bob (vertical at twice the stride rate, lateral once), a roll that
leans into strafes, a damped landing dip scaled by fall speed, aim-in FOV
smoothing and recoil kick that both the camera and the aim ray share.

### Environment — wind, cloth, particles
`wind` is a global gust envelope that drives a **vertex shader patch**
(`windMaterial`) applied to grass, shrubs and palms, so the vegetation sways on
the GPU for free — amplitude grows with vertex height, palms bend from the base
so the crown stays attached to the trunk. Flags on the walls are small
CPU-animated cloth grids pinned at the pole edge. Dust motes drift with the wind
direction and gusts, and the lantern glass flickers with per-lantern phases.

Cost: characters went from 9 to 19 draw calls each for a fully articulated
rig, and the world stayed at ~51 static meshes thanks to the merged batching.

---

## Visual overhaul

The gameplay, physics, networking, AI, economy and controls are untouched. What
changed is how the world is *built and shaded*: a procedural PBR content
pipeline replaced the flat-colour boxes it started with.

### Procedural PBR texture library — `src/game/textures.ts`
Every surface is generated at start-up from layered tileable value noise and
hand-drawn details, then cached. Each material gets a real three-map PBR set:

| map | contents |
| --- | --- |
| albedo | sRGB surface colour with grime, chips, stains, grain |
| normal | derived from a per-pixel height field (Sobel, wrap-around) |
| `rm` | packed **r/g = roughness**, **b = metalness**, fed to both `roughnessMap` and `metalnessMap` |

Material families: wind-rippled desert sand, sandstone ashlar (per-block colour
variation, recessed mortar, bevelled joints, chipped corners), terracotta brick,
weathered plaster with exposed brick and hairline cracks, cast concrete with
form lines and rust bleed, nailed wooden planks, olive-drab enamel with bare
steel scratches, layered rust, desert rock with strata, blued gunmetal, matte
polymer, varnished walnut, brass and burlap. Burlap, palm fronds, grass tufts
and shrubs are alpha-tested cards; decals (bullet impacts, cracks, stains,
scorch marks, contact shadows) are separate alpha sheets.

Texture cost: ~0.7 s once, baked while the player is still in the menu, so a
match never hitches on first draw.

### Models — `src/game/models.ts`
* **Weapons** are rebuilt part by part (slide + serrations, ejection port, sights,
  rails, trigger groups, magazines, gas tubes, muzzle devices, scopes with bells
  and rings, bolt handles, wooden furniture, suppressors, katana wrap). Parts are
  grouped by material — blued steel, polymer, walnut, brass — and merged, so a
  detailed gun still costs only 3–5 draw calls.
* **Soldiers** get plate carriers, pouches, belts, shoulder pads, radio and
  antenna, kneepads, helmets with brims and goggles, gloved hands that actually
  meet on the weapon, and a two-joint arm chain per hand.

### Environment — `src/game/map.ts`, `props.ts`, `geo.ts`
* Sandstone boundary walls with plinths, coping stones, crenellations, stone
  string courses, conduit runs and lit lanterns.
* Brick compound buildings with parapets, shuttered windows, doorways, canvas
  awnings, plaster repair patches and wall lanterns.
* Crates with steel corner brackets and lids, oil drums with rolling hoops,
  jersey barriers with a proper profile, pallets, tyres, ammo boxes, sandbag
  emplacements, rubble piles, planks.
* Instanced palm groves (segmented leaning trunks, bent fronds, coconuts),
  dry grass, shrubs, boulders and gravel; distant dunes and mesas on the horizon.
* Surface storytelling: stains, cracks, scorch marks, battle damage (bullet holes
  and wall cracks), soft contact occlusion under every solid object, and drifting
  dust motes lit by the sun.

### Lighting, sky and effects — `src/game/sky.ts`, `engine.ts`
* Procedural equirectangular sky (zenith→horizon gradient, sun disc, cirrus)
  used both as the backdrop and, through `PMREMGenerator`, as the environment
  map that makes the metals and varnished wood read properly.
* ACES filmic tone mapping, warm key sun with soft shadows, hemisphere fill,
  tuned per quality level; alpha-tested foliage casts cut-out shadows.
* Muzzle flash sprite + a real point light on the environment per shot, additive
  sparks, dust puffs, smoke, expanding fireballs, scorch decals and a ring-buffer
  of persistent bullet-impact decals oriented by the surface normal.
* First-person view model gets its own three-point rig (key, rim, bounce) plus
  the sky IBL, and gloved hands with fabric sleeves.

### Keeping the frame rate
Visual detail is nearly free in draw calls: `Merger` (`geo.ts`) collapses each
model to one mesh per material, and `mergeStatic` collapses the entire
battlefield — walls, buildings, crates, props, rubble — into ~40 meshes plus a
handful of instanced scatters. The whole level renders in about **52k triangles
and ~55 draw calls**, and every tiling surface scales its UVs to its real size,
so nothing stretches.

A `low` quality preset drops the IBL, shadows, denser scatters and shadow
resolution; `ultra` raises shadow map size, pixel ratio and IBL intensity.
