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

### Aiming down sights — every weapon
Aiming is a real state, not a zoom toggle. `WeaponDef` carries three fields per
weapon — `adsFov`, `adsTime` and `adsMove` — so a Glock snaps up in 0.18 s into
a 70° lens while the AWP heaves into place over 0.42 s at 16° and slows the
player to 55 % speed.

* **Time-based, eased transition.** The aim key fills `adsT` at `1 / adsTime`
  per second and the pose, the FOV, the sensitivity, the spread, the movement
  speed and the depth-of-field aperture all read the *same* eased value, so
  nothing pops.
* **Sights that line up.** Each weapon model declares a `sight` marker (the rear
  sight / optic centre in model space). `setViewModel()` solves the view-model
  offset that places that exact point on the camera axis at a class-specific
  standoff, so iron sights, the AUG's integrated optic and the sniper scopes all
  sit dead centre — verified numerically for all 15 weapons in `.check/ads.mjs`.
* **Interactions.** Firing keeps the sights up (the kick is applied on top),
  reloading and weapon switches drop them for their duration, and the knife
  keeps the aim button as a heavy slash. Bolt-action snipers now get a hard kick
  instead of losing the scope, which no longer exists as a separate state.
* **HUD.** The crosshair fades out with the sight raise and the sniper scope
  fades in over the same curve; mouse sensitivity divides by the live lens FOV
  so the same mouse travel always turns the same amount of the visible world.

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

### Bevels — why nothing reads as a box any more
`Merger.addBox()` routes every box whose smallest side is at least 6 cm through
`chamferGeo()`: a **beveled box** built as the convex hull of 24 inset corner
points, which cuts all 12 edges at 45° and all 8 corners to triangles. 26 faces
and 44 indexed triangles against 12 for a plain box, and the outer dimensions
are preserved *exactly* (the rounding is inset), so collision boxes, shadows and
the level layout are untouched.

That single rule is what removes the "primitive" look: real objects never have a
mathematically sharp 90° edge, and the bevel catches a specular highlight along
every silhouette. It applies automatically to walls, crates, barriers, vehicles,
props, weapon receivers, gloves and soldier bodies. Thin details — sights,
rails, straps, decals — stay sharp because they are under the threshold.

Extra geometry detail is merged into the same batches, so it costs triangles and
no draw calls: recessed stone courses and proud blocks along every wall face,
individual plank decks with joists instead of one giant crate, modelled
first-person gloves (rounded palm, four fingers with two phalanges each, a
thumb) rebuilt from a `Merger` so a detailed hand is still two draw calls.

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
* **Sparks and debris chips** — a second pooled point buffer (520 particles, one
  draw call) with ballistic motion, drag, gravity, a ground bounce and cooling:
  colour is authored above 1.0 so hot fragments genuinely bloom, while the red
  blood mist from body hits is spawned cooler, slower and shorter lived. Wall
  hits, body hits and explosions all draw from the same pool instead of
  allocating a mesh and a material per burst.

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
                  → SSR (ultra)
                  → depth of field (background gather)
                  → camera motion blur (per-pixel reprojection)
                  → bloom
                  → ACES tone map + sRGB (OutputPass)
                  → grade (curve, split tone, tint, vignette, CA, grain, feedback)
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

### Camera motion blur
`MOTION_BLUR_FRAG` rebuilds every pixel's world position from the depth buffer
and projects it with **last frame's view-projection matrix** — so the smear
comes from real camera movement (translation *and* rotation) rather than from a
blanket radial blur. Each pixel is then sampled along its own velocity vector
with 8 taps, and a tap is discarded when the depth ratio between it and the
centre pixel falls below 0.72, which stops geometry from ghosting through
silhouettes. Sky pixels are reprojected as points at infinity along their view
ray, so panning across the sky smears correctly instead of exploding through
the far plane. The vector length is clamped (2.8 % of the frame) so a whip turn,
a respawn or a scene cut can never smear the screen, and any frame where the
camera jumps more than 2.5 m skips reprojection entirely. The view model is
rigidly attached to the camera, so it reprojects to zero velocity and stays
perfectly sharp — the blur is a camera effect, not a weapon effect.

### Depth of field
`DOF_FRAG` is a single-pass golden-angle gather (12 taps) driven by the
crosshair: the engine ray-casts the map every third frame and focuses the lens
on whatever the player is aiming at, so the background falls away while
everything from the muzzle to the target stays readable. The circle of
confusion is **background-biased** — surfaces nearer than the focus plane get a
CoC of zero — and a tap only contributes when it is out of focus too, so sharp
foreground is never dragged into the blur. Aiming down sights tightens the
aperture, and a scoped shot drops it to 0.3 so the optic never costs clarity.

### HDR, bloom and grading
Emissives are authored **above 1.0 in linear space** (`glow()` in
`materials.ts`), so `UnrealBloomPass` grows halos around lanterns, muzzle
flashes and fire while ordinary lit surfaces stay crisp. Tone mapping moved
from the renderer into `OutputPass` (ACES + sRGB), and a final display-referred
grade adds a soft S-curve, cool shadows / warm highlights and a gentle vignette
so the image reads like a graded frame instead of a raw render.

The grade also carries the **lens and the feedback**:

* **lateral chromatic aberration** that grows toward the edges (weighted by the
  squared radius, so the centre of the frame — where the crosshair and the
  target are — stays clean) and spikes on damage;
* **film grain**, luminance-weighted so highlights stay clean, with a per-frame
  hash and a 1/255 dither that removes banding from the sky and the haze
  gradients;
* **muzzle flash lift**: the bloom strength and the whole frame warm up for a
  few frames after each shot;
* **damage punch**: a hot red wash, a tightening vignette and the CA spike,
  all decaying with the same timer as the health vignette;
* **camera shake**: a sub-degree, fast oscillation on top of the player's own
  aim, distance-attenuated for explosions and triggered on taking damage. It is
  layered *after* the aim so it never fights input.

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

### Effect settings and presets
Every effect has its own switch or slider in **تنظیمات → تصویر** (Settings →
Video) and every one of them defaults from the quality preset, so a player can
run the `ultra` chain with the motion blur off, or `medium` with the DOF on:

| setting | type | what it does |
| --- | --- | --- |
| `motionBlur` | 0–1 | camera motion blur strength (off = pass skipped) |
| `dof` | 0–1 | background blur radius and aperture (off = pass skipped) |
| `bloom` | 0–1 | HDR bloom multiplier (off = pass skipped) |
| `grain` | 0–1 | film grain amount |
| `ssao` | on/off | ambient occlusion term |
| `ssr` | on/off | screen-space reflections |
| `rays` | on/off | volumetric sun shafts |
| `lens` | on/off | chromatic aberration |
| `grade` | on/off | colour grading (curve, split tone, tint) |

Picking a tier button applies `withQuality(settings, tier)`, which copies that
tier's `FX_PRESETS` entry into `settings.fx`; the individual controls then patch
single keys on top of it. A disabled pass is removed from the chain
(`pass.enabled = false`), not just faded out, so switching one off actually
returns the fill rate. `low` disables the whole chain regardless of the flags.

### Cost and fallbacks
| preset | HDR chain | SSAO | SSR | rays | DOF | motion blur | bloom | grade | AA | shadow map |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| low | – (direct render) | – | – | – | – | – | – | – | – | 1024, no IBL |
| medium | ✓ | – | – | – | – | 0.28 | 0.70 | lens only | FXAA | 1024 |
| high | ✓ | ✓ | – | ✓ | 0.30 | 0.50 | 0.85 | ✓ | MSAA + SMAA | 2048 |
| ultra | ✓ | ✓ | ✓ | ✓ | 0.50 | 0.68 | 1.00 | ✓ | MSAA + SMAA | 4096 |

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

![character and weapon detail pass](docs/assets-preview.png)

*Offline geometry render of the shipped meshes (software rasteriser, flat
material albedo, no engine lighting) — see `tools/asset-render.mjs`.*

* **Weapons** are rebuilt part by part, and each of the fifteen is built from its
  own code path rather than a recoloured base mesh: receivers, dust covers, gas
  tubes, muzzle devices, sights and optics, magazines with floorplates and a
  visible top round, trigger guards and shoes, charging handles, sling points,
  rails, and socket-head screws/pins on every receiver. Parts are grouped by
  material — blued steel, polymer, walnut, brass — and merged, so a detailed gun
  still costs only 3–6 draw calls (548–1,168 triangles each).
  Puttees apart, the silhouettes are specific: the Uzi's squared receiver and
  top-cover latch, the MP5's rotary selector and slim magazine well, the P90's
  bullpup magazine lying along the top, the AK's riveted receiver and cleaning
  rod, the M4's buffer tube, collapsing stock, forward assist and QD mount, the
  AUG's integrated optic and folding foregrip, and three genuinely different
  precision rifles (slim forward-scout with folded bipod, thumbhole magnum with
  fluted barrel and muzzle brake, and a long DMR with side rail and curved
  20-round magazine).
* **Soldiers** — two characters, one rig (`makeSoldier(color, name, scale, variant)`).
  Geometry is cached per variant only, so every player of the same variant
  shares the same buffers; the team colour lives in the material.
  * `"mp"` — the standard multiplayer soldier, shared by every player: olive
    field shirt with collar, placket and chest pockets, webbing vest with
    magazine/radio/admin pouches and MOLLE rows, compact assault pack with a
    bedroll on top, netted steel helmet with a rolled rim and camo band, chin
    strap and ear cups, cream leather boots with laces and dark soles, bare
    hands with a wristwatch. Teams are told apart by a coloured armband and the
    name plate — never by a different body. **22 meshes / 8,092 triangles.**
  * `"infinite"` — the survival raider: sand field jacket with the sleeves
    rolled to the elbow (bare forearms, leather wrist wraps), shemagh pulled over
    the mouth and knotted at the throat with a tail down the chest, short hair,
    black plate carrier with a shingle pouch and radio over the jacket, sand
    trousers, drop-leg holster, gaiters, dusty boots and a bedroll on the pack.
    **23 meshes / 7,788 triangles.** (was 2,010 triangles before the pass)
  * Both share **one sculpted head** (`sculptHeadGeo()`): a 26×20 sphere
    displaced analytically into a brow ridge, recessed eye sockets under a
    heavy brow, a nose bridge flaring into a tip, cheekbones, a mouth crease,
    a tapering jaw and a chin, with the normals recomputed after the sculpt.
    Eyes, lids, brows and ears are the only added pieces — glued-on primitive
    cheekbones and jaw blocks (which read as a mannequin) are gone. Both
    variants keep the exact joint positions the animation solver drives, so
    `soldierPose()`, the hit boxes and the weapon holder are untouched.

  ![character variants](docs/characters.png)
  ![character close-ups](docs/characters-detail.png)
  ![characters in the map](docs/characters-ingame.png)
* **Material separation** is the point of the exercise: skin is a dielectric
  with a pore normal map and a warm sheen stand-in for subsurface scatter;
  cordura has a woven ripstop normal + packed roughness/metalness map; leather
  is pebbled and semi-gloss; team fabric uses a coarse sheen-mapped burlap;
  a dedicated **three-tone camouflage** map (macro patches, micro blotches,
  flecks, fabric weave) covers the helmet and body armour; goggle glass is a
  smoked clearcoat dielectric that mirrors the sky.
* **Texture resolution** was raised in this pass, because the close-ups were
  visibly soft: burlap / cordura / leather / camo are now baked at **512²**
  (previously 256²) and skin at **320²** (was 192²), each still a full
  albedo + normal + packed-roughness/metalness set. The extra bake costs about
  0.2 s of start-up in total (≈300 ms for the five character maps, still baked
  during the menu), and nothing changes per frame.
* **First-person view model** (`viewmodel.ts`) is built from the weapon's own
  muzzle, sight and grip data — see *First-person view model and ADS* below.
* **Performance**: the detail pass roughly tripled character triangles, so
  soldiers beyond 38 m stop casting into the sun shadow map (cached per actor,
  one traverse on change). Close-up shading and shadows are untouched, and the
  environment budget is unchanged (66 meshes, 67,464 triangles, 52 shadow
  casters, 51 materials).

#### Reproducing the preview
`tools/asset-render.mjs` and `tools/fp-preview.mjs` share
`tools/raster.mjs`, a dependency-free software rasteriser (perspective
projection, z-buffer, per-pixel albedo maps, directional shadow map, lambert +
rim shading, Reinhard tone curve) that walks the real merged meshes:
soldiers posed through `soldierPose()`, weapons through `makeWeapon()`, and the
environment through `buildMap()`. It writes `docs/characters.png`,
`docs/characters-detail.png`, `docs/characters-ingame.png` and
`docs/assets-preview.png`; `tools/fp-preview.mjs` writes `docs/fp-view.png`
and prints the ADS measurement table.
It is a development tool only and is not part of the bundle:
```
npx esbuild tools/asset-render.mjs --bundle --format=esm --platform=node \
  --outfile=.check/asset-render.bundle.mjs --external:three --external:@napi-rs/canvas \
  && node .check/asset-render.bundle.mjs   # needs dev-only @napi-rs/canvas
```

### First-person view model and ADS — `src/game/viewmodel.ts`

![first-person view model](docs/fp-view.png)

*Offline render of the shipped view model over the real map geometry: hip AK-47,
then ADS with a rifle, an SMG and a pistol. Measured by `tools/fp-preview.mjs`;
the same numbers are printed by that command.*

The arms in the player's hands are no longer slabs of the character mesh: the
view model is assembled from the weapon itself plus purpose-built gloved arms.

* **Built from the weapon, not offsets.** `buildViewModel(id)` returns the
  merged weapon, the muzzle point, the rear **sight** point, the support-hand
  point on the handguard and the magazine well. The support hand sits on the
  real handguard point of that specific weapon (foregrip, magazine shroud or
  rail) and the reload beat moves it down to the real magazine well.
* **Arms:** a chamfered glove palm, four two-phalanx fingers curled to the
  surface they hold, an opposed thumb, a composite knuckle plate, a rolled
  cuff and a separate **forearm group** rotated down and outboard
  (`drop` / `swing`) so the sleeve runs out of frame instead of pointing at the
  camera. Materials: cordura sleeve, ribbed cuff, pebbled leather glove,
  knuckle plate and a skin strip at the wrist.
* **The stock is clipped, not pushed away.** The first version "fixed" the
  ADS framing by holding the rifle further from the eye — which put the butt
  stock *behind the near plane*, smearing the gun across the screen
  (measured nearest vertex z = −0.048 m, i.e. behind the eye). `trimWeapon()`
  now clips the view-model copy of each weapon with Sutherland–Hodgman against
  the plane `sight.z + 0.105` (per-mesh private buffers, `userData.keepFull`
  opt-out), so the player sees a shortened rifle the way retail shooters show
  it, and the butt stock can never reach the eye. Nearest vertex is now
  **+0.174 … +0.264 m** and screen coverage **9.8 – 10.4 %**.
* **ADS is centred on the model's own rear sight,** not a class constant:
  `adsPoseFromSight(category, sight, standoff)` derives the pose so the sight
  lands on the reticle, then the engine tweaks per weapon (`AIM_LIFT`, the
  sniper's scope overlay path is unchanged). Measured sight position at ADS
  across 16:9, 4:3 and 21:9 — the sight stays inside **±0.02 NDC** of centre:

| weapon | category | sight NDC (x, y) 16:9 | 4:3 | 21:9 | coverage | nearest z |
| --- | --- | --- | --- | --- | --- | --- |
| AK-47 | rifle | 0.009, 0.016 | 0.012, 0.016 | 0.007, 0.016 | 9.8 % | 0.174 m |
| AUG | rifle | 0.009, 0.017 | 0.012, 0.017 | 0.007, 0.017 | 9.9 % | 0.264 m |
| MP5 | SMG | 0.010, 0.018 | 0.013, 0.018 | 0.008, 0.018 | 10.1 % | 0.254 m |
| Glock | pistol | 0.012, 0.022 | 0.016, 0.022 | 0.009, 0.022 | 10.4 % | 0.239 m |
| AK-47 (hip) | rifle | 0.282, −0.288 | — | — | 7.6 % | 0.316 m |

  Firing, movement, switching and the sniper scope overlay are untouched: the
  view model is drawn in the existing `autoClear = false` overlay pass, so
  `scene` → `clearDepth()` → `vmScene` still renders exactly as before.

### Environment — `src/game/map.ts`, `props.ts`, `geo.ts`, `architecture.ts`

![environment views](docs/env-views.png)

*Six fixed vantages of the shipped level, rendered offline with
`tools/env-preview.mjs`; the live dev preview is the in-engine check.*

Same camera before and after the overhaul (`ENV_SHEET=compare`; the "before"
frame is the previous commit's geometry rendered through the identical
rasteriser):

| before | after |
| --- | --- |
| ![before](docs/env-before.png) | ![after](docs/env-after.png) |

Close-ups of the new vocabulary — arcade bay, compound doorway, crate stencils
and paving, roofline with cables:

![environment details](docs/env-details.png)

The level was rebuilt from "axis-aligned boxes with a texture" into masonry with
profiles, arcs and a dressing pass. **Collision, layout, spawns, shop rings,
navigation and every gameplay number are unchanged** — every addition is
non-collidable decoration merged into the existing static batches.

#### Architectural vocabulary — `src/game/architecture.ts`
A small kit of *motifs* instead of more boxes: `archRingGeo` /
`archNicheGeo` (extruded semicircular arch bands and the recess behind them),
`addCornice` (stepped string courses and cornices), `addBlindArch` (recessed
arcade bays), `addLoophole` (arrow loops with dressed surrounds), `addPier` /
`addButtress` (battered, two-stage buttresses with weathered caps),
`addMerlon`, `addStairs` (treads + stringers), `addRailing`, `addQuoins`
(alternating corner stones), `tubePathGeo` / `cableSagGeo` (pipes and catenary
cables), `addDish` / `addTank` / `addACUnit` (roof kit). Everything writes into
the existing `Merger`, so detail costs triangles rather than draw calls.

#### Walls
Battered two-step plinth → shaft with engaged pilasters, capitals and corbels →
a projecting cornice → coping → chamfered merlons with embrasure floors. The
arena-facing side carries a **blind arcade** of recessed arches with stone
rings, sills and jambs, arrow loops above, and two string courses tied into the
pilasters. The outer face gets buttresses and a plinth band so the wall still
reads from outside. Per-wall stone tints stop neighbouring walls looking like
one extruded shape.

#### Buildings
Battered plinth, dressed quoins on all four corners, string course, corniced
parapet with merlons, **recessed windows** (dark reveal, stone jambs, lintel,
sill, folding shutters), an **arched doorway** with a keystone, stone threshold
and steps, downpipe with brackets, an external stair to the roof, and rooftop
clutter: water tank, wall-mounted AC unit, satellite dish, aerial mast, a crate.

#### Image assets — `src/assets/env/*.png` + `src/game/envAssets.ts`
Signage, posters, spray tags, crate stencils, a hanging banner and climbing
vines are real RGBA PNG files (generated by `tools/gen-env-png.mjs`, seeded, so
re-running is byte-identical) — not geometry and not flat "decal" noise:

| asset | use |
| --- | --- |
| `poster-a`, `poster-b` | faction recruitment posters on walls and beside doors |
| `sign-hazard` | hazard plates next to arcade bays and doors |
| `sign-wayfinding` | wayfinding plates on walls |
| `graffiti-a`, `graffiti-b` | spray tags at knee height |
| `stencil-crate` | stencilled supply crates (four sides + top) |
| `hazard-stripes` | tileable painted band on the jersey barriers |
| `banner` | hanging cloth banner on the compound buildings |
| `vine` | climbing vegetation cards at wall feet |

They are imported through a typed manifest (`src/assets/env/index.ts`), so Vite
bundles and inlines them (single-file build stays self-contained), and the
materials are **alpha-tested rather than blended** so they sort correctly
against merged walls and survive the static batching pass.

#### Ground
A worn stone apron (330+ individually chamfered slabs, 11 % missing, three
tones) inside a kerbed ring, wind-blown sand drifts (`driftGeo` — noise-ruffled
domes, not smooth blobs) banked against every wall and out in the open, five
reflective puddles, tyre ruts and the existing pebbles/grass/shrubs.

#### Beyond the walls
`distantTown()`: a hazy low-rise town at 50-80 m — flat-roofed blocks with
parapets, stair bulkheads and water tanks, a domed hall, a minaret, a radio
mast and ruined shells, all fogged into the horizon.

#### Services and storytelling
Conduit runs on brackets with junction boxes, catenary cables with insulators
strung between buildings and the wall tops, drainpipes, lanterns on wrought
arms — plus the poster/stencil/tag pass above, so surfaces tell you whose
compound this is.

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
battlefield — walls, buildings, crates, props, rubble, the new architectural
detail and every image decal — into one mesh per material. After the
environment overhaul the whole level renders in about **204k triangles in 96
meshes with 80 materials and 77 shadow casters** (was 67k / 66 / 51), and every
tiling surface scales its UVs to its real size, so nothing stretches. The build
itself takes ~1.3 s, once, behind the loading screen.

Measured work that was removed rather than traded away:

* **Repeated prop hulls are cached.** `chamferGeo` memoises by dimensions, so
  the map build went from 966 ms back to ~780 ms while adding the bevels.
* **Weapon models are built once and cloned.** `makeWeapon` keeps a prototype
  per weapon; every later request clones it, sharing geometry and materials
  (bots re-arming, the player buying, respawns).
* **`stats()` is memoised.** It was allocating a fresh 20-field object several
  times per frame (movement, spread, recoil, HUD, view pose).
* **The motion-blur pass is skipped when the camera is still** — standing on an
  angle no longer pays for a full-resolution gather.
* **The muzzle flash lasts a fixed 45 ms** instead of exactly one frame, so it
  reads the same at 30 fps as at 144 fps (a correctness fix that also removes
  the per-frame flash pop).
* **Spark bursts are pooled** — an explosion used to allocate 34 meshes and a
  material; it is now one additive `Points` draw call.
* **Character part geometry is shared per team**, and the bots' animation runs
  off pure damped springs with no per-frame allocation.

A `low` quality preset drops the IBL, shadows, denser scatters and shadow
resolution; `ultra` raises shadow map size, pixel ratio and IBL intensity.
