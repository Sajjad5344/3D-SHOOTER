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
