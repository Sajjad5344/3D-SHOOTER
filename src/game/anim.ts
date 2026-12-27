import * as THREE from "three";

/* ------------------------------------------------------------------ *
 * small math kit — every curve here is frame-rate independent so the
 * animation looks identical at 30, 60 or 144 fps
 * ------------------------------------------------------------------ */

export const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);
export const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
export const mix = (a: number, b: number, t: number) => a + (b - a) * clamp01(t);

/** exponential approach — the workhorse for "smooth but responsive" */
export const damp = (a: number, b: number, lambda: number, dt: number) =>
  a + (b - a) * (1 - Math.exp(-lambda * Math.max(dt, 0)));

/** shortest signed angle from a to b */
export const shortAngle = (a: number, b: number) => {
  let d = (b - a) % (Math.PI * 2);
  if (d > Math.PI) d -= Math.PI * 2;
  if (d < -Math.PI) d += Math.PI * 2;
  return d;
};

export const dampAngle = (a: number, b: number, lambda: number, dt: number) =>
  a + shortAngle(a, b) * (1 - Math.exp(-lambda * Math.max(dt, 0)));

export const smoothstep = (t: number) => {
  const x = clamp01(t);
  return x * x * (3 - 2 * x);
};

/** smooth 0..1 ramp between two edges */
export const ramp = (v: number, a: number, b: number) => smoothstep((v - a) / (b - a || 1e-5));

const hash = (n: number) => {
  const s = Math.sin(n * 127.1 + 311.7) * 43758.5453;
  return s - Math.floor(s);
};

/** smooth 1d value noise in −1..1 (deterministic) */
export function noise1(x: number, seed = 0) {
  const x0 = x + seed * 17.13;
  const i = Math.floor(x0);
  const f = x0 - i;
  const u = f * f * (3 - 2 * f);
  return lerp(hash(i), hash(i + 1), u) * 2 - 1;
}

/** damped spring — used for recoil, landing dips and other fast settle motion */
export class Spring {
  value = 0;
  vel = 0;
  constructor(public k = 130, public c = 15) {}
  set(v: number) {
    this.value = v;
    this.vel = 0;
  }
  impulse(v: number) {
    this.vel += v;
  }
  step(dt: number, target = 0) {
    const steps = Math.max(1, Math.min(5, Math.ceil(dt / 0.008)));
    const h = Math.max(dt, 0) / steps;
    for (let i = 0; i < steps; i++) {
      const a = -this.k * (this.value - target) - this.c * this.vel;
      this.vel += a * h;
      this.value += this.vel * h;
    }
    if (!Number.isFinite(this.value) || !Number.isFinite(this.vel)) {
      this.value = target;
      this.vel = 0;
    }
    return this.value;
  }
}

/* ------------------------------------------------------------------ *
 * wind — shared uniforms drive a vertex shader patch so grass, shrubs,
 * palm fronds and awnings move on the GPU for free.  The gust envelope
 * is evaluated on the CPU once per frame.
 * ------------------------------------------------------------------ */

export const windUniforms = {
  uWindTime: { value: 0 },
  uWindGust: { value: 1 },
  uWindDir: { value: new THREE.Vector2(0.86, 0.5) },
};

export const wind = {
  time: 0,
  gust: 1,
  /** weather multiplier: 1 = calm, >1 = gust front (see atmosphere.ts) */
  scale: 1,
  dir: new THREE.Vector2(0.86, 0.5),
};

export function updateWind(dt: number) {
  wind.time += dt;
  // slow breathing gust + occasional stronger sweep, scaled by the weather
  const base =
    0.55 + 0.45 * (0.5 + 0.5 * noise1(wind.time * 0.19, 3)) + 0.35 * Math.max(0, noise1(wind.time * 0.061, 11));
  const g = base * wind.scale;
  wind.gust = g;
  wind.dir.set(
    0.86 + noise1(wind.time * 0.05, 21) * 0.18,
    0.5 + noise1(wind.time * 0.047, 33) * 0.18,
  ).normalize();
  windUniforms.uWindTime.value = wind.time;
  windUniforms.uWindGust.value = g;
  windUniforms.uWindDir.value.copy(wind.dir);
}

export interface WindOpts {
  /** peak displacement in metres at full bend */
  amp?: number;
  /** glsl expression (0..1) for how much this vertex may move */
  expr?: string;
  /** angular speed multiplier */
  speed?: number;
}

/**
 * Patch a material so its vertices sway in world space.  Instanced and plain
 * meshes both work, and every patched material shares the same uniforms.
 */
export function windMaterial<T extends THREE.Material>(mat: T, opt: WindOpts = {}): T {
  const amp = opt.amp ?? 0.08;
  const speed = opt.speed ?? 1;
  const expr = opt.expr ?? "clamp(position.y * 1.4, 0.0, 1.0)";
  const m = mat as THREE.Material & { onBeforeCompile?: unknown };
  const key = `wind|${expr}|${amp}|${speed}`;
  m.onBeforeCompile = (shader: THREE.WebGLProgramParametersWithUniforms) => {
    shader.uniforms.uWindTime = windUniforms.uWindTime;
    shader.uniforms.uWindGust = windUniforms.uWindGust;
    shader.uniforms.uWindDir = windUniforms.uWindDir;
    shader.uniforms.uWindAmp = { value: amp };
    shader.uniforms.uWindSpeed = { value: speed };
    shader.vertexShader =
      "uniform float uWindTime;\nuniform float uWindGust;\nuniform vec2 uWindDir;\nuniform float uWindAmp;\nuniform float uWindSpeed;\n" +
      shader.vertexShader.replace(
        "#include <project_vertex>",
        `
        vec4 mvPosition = vec4(transformed, 1.0);
        #ifdef USE_INSTANCING
          mvPosition = instanceMatrix * mvPosition;
        #endif
        vec4 windWorld = modelMatrix * mvPosition;
        float windBend = ${expr};
        float windPhase = windWorld.x * 0.29 + windWorld.z * 0.37 + uWindTime * uWindSpeed;
        float windSway = sin(windPhase) * 0.62 + sin(windPhase * 2.27 + 1.9) * 0.28 + sin(windPhase * 0.41) * 0.1;
        float windSway2 = cos(windPhase * 0.81 + 0.7) * 0.7 + sin(windPhase * 1.63) * 0.3;
        float windK = uWindAmp * uWindGust * windBend;
        windWorld.x += (windSway * uWindDir.x - windSway2 * uWindDir.y * 0.4) * windK;
        windWorld.z += (windSway * uWindDir.y + windSway2 * uWindDir.x * 0.4) * windK;
        mvPosition = viewMatrix * windWorld;
        gl_Position = projectionMatrix * mvPosition;
        `,
      );
  };
  m.customProgramCacheKey = () => key;
  (mat as THREE.Material).needsUpdate = true;
  return mat;
}

/* ------------------------------------------------------------------ *
 * character gait — pure function, no three objects, so it can be
 * unit tested and reused for both bots and network players
 * ------------------------------------------------------------------ */

export interface GaitIn {
  /** planar speed in m/s */
  speed: number;
  /** gait phase in radians (advanced by distance travelled) */
  gait: number;
  /** 0 = walk, 1 = sprint */
  run: number;
  crouch: number;
  air: number;
  /** per-actor time so nothing marches in lockstep */
  t: number;
  flinch: number;
  recoil: number;
  /** 0 alive → 1 fully collapsed */
  dead: number;
  lookYaw: number;
  lookPitch: number;
  /** −1..1 lateral/rotational lean into a turn */
  turn: number;
}

export interface GaitPose {
  rootY: number;
  rootPitch: number;
  hipY: number;
  /** vertical offset shared by the pelvis and the leg roots */
  legY: number;
  hipRoll: number;
  hipPitch: number;
  hipYaw: number;
  spinePitch: number;
  spineRoll: number;
  spineYaw: number;
  headPitch: number;
  headYaw: number;
  headRoll: number;
  thighL: number;
  thighR: number;
  kneeL: number;
  kneeR: number;
  spreadL: number;
  spreadR: number;
  gunPitch: number;
  gunYaw: number;
  gunRoll: number;
  gunZ: number;
}

const LIMIT = (v: number, lo: number, hi: number) => (v < lo ? lo : v > hi ? hi : v);

export function soldierPose(i: GaitIn): GaitPose {
  const t = i.t;
  const amp = clamp01(i.speed / 3.2);
  const run = clamp01(i.run);
  const idle = 1 - amp;

  // stride amplitudes grow with speed; the gait phase already tracks distance
  const swingAmp = lerp(0.36, 0.58, run) * amp;
  const kneeAmp = lerp(0.55, 1.12, run) * amp;
  const sL = Math.sin(i.gait);
  const sR = Math.sin(i.gait + Math.PI);
  // smooth knee flexion bump: peaks at mid-swing, zero at heel strike
  const bend = (ph: number) => {
    const c = Math.cos(ph);
    return c > 0 ? c * c * Math.sqrt(c) : 0;
  };

  const br = Math.sin(t * 1.42);
  const br2 = Math.sin(t * 1.42 + 1.1);
  const shift = Math.sin(t * 0.31);
  const shift2 = Math.cos(t * 0.27 + 2.1);

  const p: GaitPose = {
    rootY: 0,
    rootPitch: 0,
    hipY: 0,
    legY: 0,
    hipRoll: 0,
    hipPitch: 0,
    hipYaw: 0,
    spinePitch: -0.03,
    spineRoll: 0,
    spineYaw: 0,
    headPitch: 0,
    headYaw: 0,
    headRoll: 0,
    thighL: 0,
    thighR: 0,
    kneeL: 0.035,
    kneeR: 0.035,
    spreadL: 0.05,
    spreadR: 0.05,
    gunPitch: 0,
    gunYaw: 0,
    gunRoll: 0,
    gunZ: 0,
  };

  /* ---------------- idle: breathing + weight shift ---------------- */
  p.hipY += br * 0.005 * idle;
  p.spinePitch += br * 0.016 * idle;
  p.spineRoll += shift * 0.02 * idle;
  p.hipRoll += shift * 0.014 * idle;
  p.hipYaw += shift2 * 0.02 * idle;
  p.headYaw += Math.sin(t * 0.26 + 1.3) * 0.11 * idle;
  p.headPitch += Math.sin(t * 0.37 + 0.4) * 0.035 * idle + br * 0.01 * idle;
  p.headRoll += shift * 0.02 * idle;
  p.gunPitch += br2 * 0.022 * idle;
  p.gunRoll += Math.sin(t * 0.47) * 0.014 * idle;
  p.kneeL += idle * 0.02;
  p.kneeR += idle * 0.02;

  /* ---------------- locomotion ---------------- */
  p.thighL -= sL * swingAmp;
  p.thighR -= sR * swingAmp;
  // knees flex through the swing phase, straight at contact
  p.kneeL += bend(i.gait) * kneeAmp + Math.abs(sL) * 0.06 * amp;
  p.kneeR += bend(i.gait + Math.PI) * kneeAmp + Math.abs(sR) * 0.06 * amp;
  p.hipRoll += Math.sin(i.gait) * 0.035 * amp;
  p.hipPitch -= 0.05 * amp;
  p.hipYaw += sL * 0.1 * amp;
  p.spineYaw -= sL * 0.085 * amp;
  p.spinePitch -= (0.05 + 0.1 * run) * amp;
  p.spreadL += 0.02 * amp;
  p.spreadR += 0.02 * amp;
  // head stays level while the body works underneath it
  p.headPitch -= p.spinePitch * 0.55;
  p.headYaw -= p.spineYaw * 0.6;
  p.headRoll -= p.hipRoll * 0.5;
  // rifle rides with the chest, dips slightly on each footfall
  p.gunPitch += Math.sin(i.gait * 2) * 0.03 * amp - 0.06 * (1 - amp) * 0;
  p.gunZ += Math.sin(i.gait * 2 + 0.6) * 0.012 * amp;
  p.gunRoll += Math.sin(i.gait) * 0.04 * amp;

  /* ---------------- crouch ---------------- */
  const c = clamp01(i.crouch);
  if (c > 0.001) {
    p.thighL -= 0.82 * c;
    p.thighR -= 0.72 * c;
    p.kneeL += 1.45 * c;
    p.kneeR += 1.32 * c;
    p.spreadL += 0.1 * c;
    p.spreadR += 0.1 * c;
    p.spinePitch -= 0.26 * c;
    p.headPitch += 0.24 * c;
    p.hipYaw += 0.06 * c;
    p.gunPitch += 0.12 * c;
  }

  /* ---------------- airborne ---------------- */
  const a = clamp01(i.air);
  if (a > 0.001) {
    p.thighL = lerp(p.thighL, -0.28, a);
    p.thighR = lerp(p.thighR, 0.16, a);
    p.kneeL = lerp(p.kneeL, 0.85, a);
    p.kneeR = lerp(p.kneeR, 0.42, a);
    p.spinePitch += 0.06 * a;
    p.hipY += 0.02 * a;
    p.gunPitch -= 0.18 * a;
    p.headPitch += 0.05 * a;
  }

  /* ---------------- hit reaction ---------------- */
  const f = clamp01(i.flinch);
  if (f > 0.001) {
    p.spinePitch += 0.2 * f;
    p.spineRoll += 0.11 * f;
    p.headPitch += 0.3 * f;
    p.headRoll += 0.14 * f;
    p.hipY -= 0.03 * f;
    p.kneeL += 0.18 * f;
    p.kneeR += 0.12 * f;
    p.gunPitch += 0.3 * f;
    p.gunRoll += 0.2 * f;
  }

  /* ---------------- shot recoil on the rifle ---------------- */
  const r = clamp01(i.recoil);
  if (r > 0.001) {
    p.gunZ += 0.055 * r;
    p.gunPitch -= 0.26 * r;
    p.spinePitch += 0.045 * r;
    p.headPitch += 0.02 * r;
  }

  /* ---------------- turning lean ---------------- */
  p.spineRoll -= i.turn * 0.06;
  p.hipRoll -= i.turn * 0.03;

  /* ---------------- head aim (clamped so it never snaps) ---------------- */
  p.headYaw += LIMIT(i.lookYaw, -0.85, 0.85) * (1 - 0.45 * amp);
  p.headPitch += LIMIT(i.lookPitch, -0.5, 0.5) * (1 - 0.3 * amp);

  /* ---------------- death collapse ---------------- */
  const d = clamp01(i.dead);
  if (d > 0.001) {
    p.thighL = lerp(p.thighL, -0.95, d);
    p.thighR = lerp(p.thighR, -0.45, d);
    p.kneeL = lerp(p.kneeL, 1.55, d);
    p.kneeR = lerp(p.kneeR, 1.15, d);
    p.spinePitch = lerp(p.spinePitch, 0.42, d);
    p.spineRoll = lerp(p.spineRoll, 0.22, d);
    p.headPitch = lerp(p.headPitch, 0.55, d);
    p.gunPitch += 0.8 * d;
    p.rootPitch = 0;
  }

  /* ---------------- foot planting ---------------- */
  // forward kinematics of the two bone leg (thigh pivot is 0.85 m above the
  // soles, knee 0.38 m down the thigh, boot sole 0.47 m below the knee)
  const soleY = (thigh: number, knee: number) => {
    const ts = thigh + knee;
    const kneeY = -0.38 * Math.cos(thigh);
    const toe = -0.47 * Math.cos(ts) + 0.165 * Math.sin(ts);
    const heel = -0.47 * Math.cos(ts) - 0.085 * Math.sin(ts);
    return 0.85 + kneeY + Math.min(toe, heel);
  };
  const lift = LIMIT(-Math.min(soleY(p.thighL, p.kneeL), soleY(p.thighR, p.kneeR)), -0.34, 0.06);
  p.legY = lift;
  p.hipY += lift;

  // keep everything inside a believable envelope
  p.hipY = LIMIT(p.hipY, -0.34, 0.05);
  p.spinePitch = LIMIT(p.spinePitch, -0.7, 0.7);
  p.spineRoll = LIMIT(p.spineRoll, -0.45, 0.45);
  p.spineYaw = LIMIT(p.spineYaw, -0.5, 0.5);
  p.headPitch = LIMIT(p.headPitch, -0.7, 0.7);
  p.headYaw = LIMIT(p.headYaw, -1.1, 1.1);
  p.thighL = LIMIT(p.thighL, -1.5, 0.75);
  p.thighR = LIMIT(p.thighR, -1.5, 0.75);
  p.kneeL = LIMIT(p.kneeL, 0, 1.75);
  p.kneeR = LIMIT(p.kneeR, 0, 1.75);
  p.gunPitch = LIMIT(p.gunPitch, -0.6, 0.9);
  return p;
}

/* ------------------------------------------------------------------ *
 * first person weapon pose — bob, sway, recoil, reload, draw, knife
 * ------------------------------------------------------------------ */

export interface ViewIn {
  t: number;
  /** gait phase */
  gait: number;
  /** 0..1 how much the player is moving */
  move: number;
  run: number;
  ads: number;
  /** 0..1 reload progress */
  reload: number;
  /** 0..1 how far the weapon is lowered (draw / holster) */
  draw: number;
  recoil: number;
  swayX: number;
  swayY: number;
  land: number;
  swing: number;
  knife: boolean;
  crouch: number;
  air: number;
  sniper: boolean;
  /**
   * Weapon specific sight picture: the view-model offset that puts this
   * weapon's rear sight exactly on the camera axis. Hip pose is blended into
   * this by `ads`.
   */
  aim?: ViewAim;
}

/**
 * ADS progress: linear in time so the transition takes exactly `adsTime`
 * seconds regardless of frame rate, and slightly faster on the way down.
 */
export function advanceAds(t: number, want: boolean, adsTime: number, dt: number) {
  const rate = 1 / Math.max(0.08, adsTime);
  return want ? Math.min(1, t + rate * dt) : Math.max(0, t - rate * 1.15 * dt);
}

export interface ViewAim {
  x: number;
  y: number;
  z: number;
  rx: number;
  ry: number;
  rz: number;
}

export interface ViewPose {
  px: number;
  py: number;
  pz: number;
  rx: number;
  ry: number;
  rz: number;
  /** support hand offset during reload (0 = gripping) */
  hand: number;
}

export function viewPose(i: ViewIn): ViewPose {
  const t = i.t;
  const mv = clamp01(i.move);
  const ads = clamp01(i.ads);
  const breathe = Math.sin(t * 1.35);

  // --- base: hip position, blended into this weapon's sight picture when
  //     aiming (the aim pose is computed from the model's own rear sight, so
  //     every gun lines its sights up on the camera axis)
  const aim = i.aim ?? { x: 0, y: -0.1, z: -0.36, rx: 0, ry: 0, rz: 0 };
  let px = lerp(0.17, aim.x, ads);
  let py = lerp(-0.165, aim.y, ads);
  let pz = lerp(-0.48, aim.z, ads);
  let rx = lerp(0, aim.rx, ads);
  let ry = lerp(0.09, aim.ry, ads);
  let rz = lerp(0, aim.rz, ads);

  // --- idle breathing (stronger when aiming so the sight breathes)
  const brAmp = 0.0016 + ads * 0.0035;
  py += breathe * brAmp;
  px += Math.sin(t * 0.83) * brAmp * 0.8;
  rz += Math.sin(t * 0.61) * 0.004 * (1 - ads * 0.5);

  // --- walk / run bob: figure-eight, twice per stride
  const bobScale = (1 - ads * 0.72) * mv;
  const bx = Math.cos(i.gait) * 0.016 * bobScale;
  const by = (0.5 - 0.5 * Math.cos(i.gait * 2)) * 0.016 * bobScale;
  px += bx;
  py -= by;
  rz += Math.sin(i.gait) * 0.022 * bobScale;
  rx -= Math.sin(i.gait * 2) * 0.01 * bobScale;
  // shoulders open up when sprinting
  ry += i.run * 0.05 * mv;
  rx -= i.run * 0.05 * mv;

  // --- look sway: the weapon lags behind the camera
  px -= i.swayX * 0.045 * (1 - ads * 0.6);
  py += i.swayY * 0.04 * (1 - ads * 0.6);
  rz -= i.swayX * 0.075 * (1 - ads * 0.5);
  ry += i.swayX * 0.03;
  rx += i.swayY * 0.05;

  // --- recoil kick (spring driven): back, up, muzzle climb, slight roll
  const rc = Math.max(-0.4, Math.min(1.5, i.recoil));
  pz += rc * 0.06;
  py += rc * 0.012;
  rx -= rc * 0.16;
  rz += rc * 0.05;

  // --- reload: roll the weapon inboard, dip, and time a magazine beat.
  //     Never stacked on top of a draw, they can overlap for a frame.
  const dr = clamp01(i.draw);
  const rl = clamp01(i.reload) * (1 - dr);
  if (rl > 0.0001) {
    const beat = Math.sin(Math.PI * rl); // 0 → 1 → 0
    const punch = Math.sin(Math.PI * clamp01((rl - 0.42) / 0.3)); // mag insert
    rx += beat * 0.55 - punch * 0.18;
    rz += beat * 0.62;
    ry += beat * 0.3;
    py -= beat * 0.13 + punch * 0.03;
    pz += beat * 0.05;
    px -= beat * 0.07;
  }

  // --- crouch / jump
  py -= i.crouch * 0.02;
  rx += i.crouch * 0.04;
  py += i.air * 0.03;
  rx -= i.air * 0.05;

  // --- landing dip
  py -= i.land * 0.045;
  rx += i.land * 0.08;

  // --- draw / holster (weapon switching)
  py -= dr * 0.34;
  rx += dr * 0.95;
  rz += dr * 0.28;
  px += dr * 0.03;

  // --- knife swing arc
  if (i.knife) {
    const s = clamp01(i.swing);
    const arc = Math.sin(s * Math.PI);
    pz -= arc * 0.17;      // thrust away from the camera
    px -= arc * 0.11;      // and across the body
    py += arc * 0.05;
    ry += arc * 0.55 + s * 0.18;
    rx -= arc * 0.75;
    rz += arc * 0.45;
    if (s > 0) rx += Math.sin(s * Math.PI * 2) * 0.1;
  }

  rx = Math.max(-1.15, Math.min(1.15, rx));
  rz = Math.max(-0.9, Math.min(0.9, rz));
  py = Math.max(-0.62, Math.min(0.08, py));
  return { px, py, pz, rx, ry, rz, hand: rl };
}
