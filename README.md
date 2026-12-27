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

## Atmosphere, weather and particles — `atmosphere.ts`, `particles.ts`, `sky.ts`

The basin the game is set in has its own air. A single atmosphere model
(`Atmosphere`) owns the live state — haze loading, wind strength, sun colour and
intensity, fog distances, exposure, grade tint, cloud cover — and every other
system reads from it, so the sky, the dust, the shadows and the colour grade can
never drift out of agreement.

### Weather
Three states cycle slowly and blend over ~10 s with frame-rate independent
damping:

| state | air | sun | fog far | wind | what it looks like |
| --- | --- | --- | --- | --- | --- |
| `clear` | thin, cool | 3.4 lux, warm white | 305 m | calm | crisp desert morning, long visibility |
| `haze` | warm dust haze | 2.95 lux, amber | 215 m | light | horizon packed in, softer shadows |
| `dust` | thick, gusty | 2.35 lux, ochre | 168 m | gust front | sand moving in the light, low sun |

Fog never closes in past ~160 m, which is well beyond the playable area, so
visibility never becomes a gameplay problem. Even in `clear` the world breathes:
a slow multi-period wobble moves the sun strength, exposure and hemisphere fill,
so no frame is a frozen snapshot.

### Volumetric light and aerial depth
* **God rays** (`post.ts`): the sky around the sun is masked, streaked radially in
  two quarter-resolution blur passes and added back before bloom, so shafts pour
  through palms, awnings and the wall. The effect fades out as the sun leaves the
  frame and is disabled below `high`.
* **Aerial perspective**: the composite pass reconstructs world position from the
  depth buffer and blends a haze with a real exponential height falloff — thicker
  in the basin, thin up high — scattering warm toward the sun. That is what gives
  the far mesas their distance and keeps them in the same air as the near crates.
* Fog colour and the sky's horizon are the same value, so geometry dissolves into
  the horizon band instead of ending on a grey wall.

### Sky
The visible sky is a shader dome (`makeSkyDome`) that follows the camera: a
compressed zenith-to-horizon gradient, a HDR sun disc with a Mie forward-scatter
halo, and two layers of fbm clouds drifting at different speeds and lit from the
sun side. Weather pushes its haze, coverage, zenith and horizon colours. The
PMREM-filtered canvas sky is still what feeds image based lighting — one draw
call for the backdrop, no cost in the IBL.

### Particles
All batched, all cheap:

* **Air dust** — one `Points` draw call whose motion is evaluated entirely in the
  vertex shader (wind advection + turbulence + modulo wrap inside a 26 m box that
  follows the camera), with per-mote size, distance fade and extra brightness when
  backlit by the sun.
* **Ground mist** and **floating debris** — instanced camera-facing quads that
  wrap around the player in the ground plane; the mist floats in a low 3 m band at
  3-8 m across, the debris tumbles and foreshortens like paper or dry leaves.
* **Smoke** — a single pooled point buffer with per-particle lifetime, size
  growth, buoyancy, wind drag, turbulence and a ragged soft edge. Muzzle puffs,
  impact dust along the surface normal, explosion columns and footsteps all draw
  from it, so a firefight costs one draw call instead of dozens of sprites.

Everything is trimmed by quality tier (240-1600 dust motes, no clouds on `low`,
god rays and SMAA on `high`/`ultra`).

### Colour grade
The grade pass adds a soft S-curve, cool shadows / warm highlights, a weather
driven saturation and tint, and a gentle vignette — so a dust front actually
desaturates and warms the frame, not just the fog.

---

## Real-time rendering pipeline — `src/game/post.ts`, `engine.ts`

The frame is no longer drawn straight to the canvas. The scene (and then the
first-person view model into a cleared depth buffer, exactly as before) is
rendered once into a **half-float HDR render target that carries a depth
texture**, and a small chain of passes turns that into the final image. Every
pass is either a three.js addon that ships with the library or a shader in
`post.ts` — no extra rendering dependencies were added.

```
scene + viewmodel → HDR target (MSAA, depth texture)
                  → SSAO (half res) → depth-aware blur
                  → composite: AO × scene, then aerial perspective
                  → god rays (mask + 2 radial blurs, quarter res)
                  → SSR (ultra) → bloom
                  → ACES tone map + sRGB (OutputPass)
                  → grade (curve, split tone, tint, vignette)
                  → SMAA / FXAA → canvas
```

The atmosphere that feeds the composite and the grade is described in
[Atmosphere, weather and particles](#atmosphere-weather-and-particles--atmosphereparticlesptsskyts).

### Screen space ambient occlusion
A custom 16-sample hemisphere kernel in `AO_FRAG`: view-space normals are
reconstructed from the depth buffer, samples that fall outside the screen or
behind the surface are discarded, and the occlusion is range-weighted so it
does not bleed across silhouettes. It runs at **half resolution** (a quarter of
the pixels), is cleaned by a depth-aware 3×3 blur, and is multiplied back into
the HDR image at 0.85 strength — that is what darkens crate seams, wall
corners and the gap under every prop. Sky pixels (`d ≈ 1`) and the view model
(everything closer than 1.1 m, which is drawn with its own camera) are skipped.

### Screen space reflections
`SSR_FRAG` marches 18 steps along the reflection vector, thickness-tested
against the depth buffer, with a Fresnel gate so only grazing angles reflect.
It is restricted to the `ultra` preset because it is the most expensive pass
here; on the other tiers metal and glass still reflect through the PMREM
environment map.

### HDR, bloom and grading
Emissives are authored **above 1.0 in linear space** (`glow()` in
`materials.ts`), so `UnrealBloomPass` grows halos around lanterns, muzzle
flashes and fire while ordinary lit surfaces stay crisp. Tone mapping moved
from the renderer into `OutputPass` (ACES + sRGB), and a final display-referred
grade adds a soft S-curve, cool shadows / warm highlights and a gentle vignette
so the image reads like a graded frame instead of a raw render.

### Anti-aliasing
The HDR target is multisampled (4× up to ~2 MP, 2× up to ~4.6 MP, off above
that so the memory cost stays bounded), and a post-AA pass cleans up shading
aliasing: SMAA on `high`/`ultra`, FXAA on `medium`.

### Materials
`materials.ts` now returns `MeshPhysicalMaterial` for the surfaces that need a
second specular lobe:
* **metal** — `gunmetal`, `brass`, `rustedMetal`, `paintedMetal`: a thin
  clearcoat film (oil, paint, varnish) over a metalness=1 base, with a high ior.
* **plastic** — `polymer`: heavy, very smooth clearcoat like injection-moulded
  polymer.
* **wood** — `gunWood`: light lacquer over the grain.
* **cloth / organic** — `cloth`, `teamFabric`, `burlap`, uniforms, skin and the
  foliage shaders use *sheen*, the soft grazing-angle rim that fabric and waxy
  leaf surfaces actually have.
* **glass** — `glass()`: an almost mirror-smooth dielectric with a strong ior
  and a 2.6× environment intensity, used for window panes, lantern panes and
  goggle lenses.
* **emissive** — `glow()` returns an HDR `MeshBasicMaterial`; lanterns flicker
  in the 2.6–3.2 range and bloom for free. All of it is cached and shared, so
  the shader program count stays at one variant per material type.

### Lighting
A warm key sun (PCF soft shadows with a per-tier radius), a sky/ground
hemisphere fill, a cool sky-side rim light that separates silhouettes from the
background, and a PMREM environment map for image based ambient. Dynamic lights
use physical decay (`PointLight(…, distance 16, decay 2)`). Sun colour and
intensity, fill, environment intensity and exposure are driven by the weather
model in `atmosphere.ts`, so the lighting changes with the air.

### Cost and fallbacks
| preset | HDR chain | SSAO | SSR | bloom | grade | AA | shadow map |
| --- | --- | --- | --- | --- | --- | --- | --- |
| low | – (direct render) | – | – | – | – | – | 1024, no IBL |
| medium | ✓ | – | – | ✓ | – | FXAA | 1024 |
| high | ✓ | ✓ | – | ✓ | ✓ | MSAA + SMAA | 2048 |
| ultra | ✓ | ✓ | ✓ | ✓ | ✓ | MSAA + SMAA | 4096 |

If the driver cannot provide float render targets, or anything in the chain
throws, `Post` reports it, the engine switches back to the plain forward path
and gameplay is untouched. Choosing the `low` preset also skips the whole
chain.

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
handful of instanced scatters. The whole level renders in about **53.5k triangles
and ~66 draw calls**, and every tiling surface scales its UVs to its real size,
so nothing stretches.

A `low` quality preset drops the IBL, shadows, denser scatters and shadow
resolution; `ultra` raises shadow map size, pixel ratio and IBL intensity.
