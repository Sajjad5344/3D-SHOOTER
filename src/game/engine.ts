/* eslint-disable @typescript-eslint/no-explicit-any */
import * as THREE from "three";
import {
  WEAPONS, EQUIPMENT, MAX_LEVEL, stats, upgradeCost, waveMoney,
  SURVIVAL_START_MONEY, SURVIVAL_KILL_RATIO, REST_TIME,
  DM_START_MONEY, DM_ROUND_MONEY, DM_KILL_RATIO, DM_ROUND_TIME,
  type EquipDef, type Slot,
} from "./config";
import {
  buildMap, buildShopZones, rayMap, rayBox, moveBody, floorHeight, findPath, nearestSurfaceNormal,
  BOXES, SPAWNS, SHOP_ZONES, ENEMY_SPAWNS, HALF,
} from "./map";
import { makeSoldier, makeWeapon, HIP_Y, LEG_Y, type SoldierParts } from "./models";
import { Merger } from "./geo";
import { makeGrenade } from "./props";
import { setupSky, makeSkyDome, SUN_DIR, type SkyDome, type SkyEnv } from "./sky";
import { Atmosphere } from "./atmosphere";
import { AirDust, BillboardField, SmokePool, SparksPool } from "./particles";
import { bulletHoleTex, burlapTex, cloneTex, compositeTex, flashTex, leatherTex, scorchTex, setTextureAnisotropy, softCircleTex } from "./textures";
import { decalMaterial } from "./materials";
import { sound } from "./audio";
import type { Action, Settings } from "./settings";
import type { Msg, Net } from "./net";
import { Post } from "./post";
import {
  clamp01, damp, dampAngle, shortAngle, smoothstep, lerp as mixv, Spring,
  soldierPose, viewPose, updateWind, wind, advanceAds, type ViewAim,
} from "./anim";

export type Mode = "survival" | "dm";
export interface DmOptions { killTarget: number; roundsToWin: number }
export interface RosterEntry { id: string; name: string; team: number; bot?: boolean; kills?: number; deaths?: number }
export interface MatchConfig {
  mode: Mode;
  net: Net | null;
  myId: string;
  roster: RosterEntry[];
  options: DmOptions;
}
export type Overlay = "none" | "shop" | "pause" | "over";

interface AI {
  speed: number; damage: number; accuracy: number; fireRate: number; range: number;
  path: [number, number][]; repath: number; fire: number; react: number; strafe: number; strafeT: number; melee: boolean;
}

/** per-actor animation state, driven entirely from the simulation */
interface AnimState {
  gait: number; speed: number; run: number; crouch: number; air: number;
  flinch: number; recoil: number; dead: number; turn: number; prevYaw: number;
  lookYaw: number; lookPitch: number; t: number;
}

interface Actor {
  id: string; name: string; team: number; bot: boolean; owned: boolean;
  pos: THREE.Vector3; target: THREE.Vector3; yaw: number;
  hp: number; maxHp: number; alive: boolean; weapon: string; scale: number;
  parts: SoldierParts | null; kills: number; deaths: number;
  walk: number; respawn: number; deadTime: number; ai?: AI;
  anim: AnimState; lookAt: THREE.Vector3 | null;
  /** cached shadow-caster state, so the distance LOD only walks the rig on change */
  shadowOn?: boolean;
}

const newAnim = (): AnimState => ({
  gait: Math.random() * 6.28, speed: 0, run: 0, crouch: 0, air: 0,
  flinch: 0, recoil: 0, dead: 0, turn: 0, prevYaw: 0, lookYaw: 0, lookPitch: 0,
  t: Math.random() * 20,
});

interface Grenade { mesh: THREE.Object3D; vel: THREE.Vector3; time: number; mine: boolean }

type FxMat = THREE.SpriteMaterial | THREE.MeshBasicMaterial | THREE.LineBasicMaterial;

/* scratch objects: the per frame atmosphere path must not allocate */
const SIZE_TMP = new THREE.Vector2();
const WIND_TMP = new THREE.Vector2();
const MIST_TMP = new THREE.Vector2();
const DEBRIS_TMP = new THREE.Vector2();
const SMOKE_TMP = new THREE.Vector2();
const puff = new THREE.Vector3();
interface FxBurst {
  objs: THREE.Object3D[];
  mat: FxMat | null;
  life: number;
  max: number;
  vels: THREE.Vector3[] | null;
  grow?: number;
  gravity?: number;
  maxOpacity?: number;
}

export interface Hud {
  overlay: Overlay; mode: Mode; hp: number; armor: number; helmet: boolean; boots: boolean; money: number;
  grenades: number; current: Slot; slots: Record<Slot, string | null>;
  owned: string[]; levels: Record<string, number>; ammo: Record<string, { mag: number; reserve: number }>;
  reloading: number; alive: boolean; respawnIn: number; scoped: boolean; zoomed: boolean;
  /** 0..1 sight raise, used by the HUD to fade the crosshair out */
  ads: number;
  phase: string; wave: number; restLeft: number; enemiesLeft: number; kills: number;
  scores: number[]; wins: number[]; round: number; timeLeft: number; winner: number; team: number;
  options: DmOptions; canShop: boolean;
  feed: { key: number; killer: string; weapon: string; victim: string; mine: boolean }[];
  banner: { title: string; sub: string } | null;
  toast: string;
  hitmarker: number; headshot: boolean; damage: number; fps: number; showScores: boolean;
  roster: RosterEntry[]; myId: string; fallbackMouse: boolean;
  radar: { x: number; z: number; yaw: number; dots: { x: number; z: number; enemy: boolean }[] };
}

const EYE = 1.65;
const CROUCH_EYE = 1.1;
const TEAM_COLORS = [0x2563eb, 0xea580c];
const rand = (a: number, b: number) => a + Math.random() * (b - a);
const clamp = THREE.MathUtils.clamp;
const r2 = (n: number) => Math.round(n * 100) / 100;

export class Game {
  onHud: (h: Hud) => void = () => {};
  onExit: (reason: string) => void = () => {};

  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera = new THREE.PerspectiveCamera(75, 1, 0.05, 400);
  private vmScene = new THREE.Scene();
  private vmCamera = new THREE.PerspectiveCamera(60, 1, 0.01, 10);
  private vm = new THREE.Group();
  private vmHolder = new THREE.Group();
  private vmId = "";
  private flash: THREE.Sprite;
  private vmSleeve: THREE.MeshStandardMaterial;
  private vmMagMat: THREE.MeshStandardMaterial;
  private vmGloveLeather!: THREE.MeshPhysicalMaterial;
  private vmKnuckle!: THREE.MeshPhysicalMaterial;
  private vmMag: THREE.Mesh | null = null;
  private vmSupport: THREE.Group | null = null;
  private vmSupportBase = new THREE.Vector3(-0.03, -0.072, -0.2);
  private sun = new THREE.DirectionalLight(0xfff1d6, 2.2);
  private post: Post | null = null;
  private postActive = false;
  private raf = 0;
  private last = performance.now();
  private settings: Settings;
  private cfg: MatchConfig;

  // input
  private down = new Set<string>();
  private pressed = new Set<string>();
  private everLocked = false;
  private fallback = false;
  private releasing = false;
  private overlay: Overlay = "none";
  private cleanup: (() => void)[] = [];

  // player
  private me: Actor;
  private actors = new Map<string, Actor>();
  private velY = 0;
  private vel = new THREE.Vector2();
  private yaw = 0;
  private pitch = 0;
  private kick = 0;
  private eye = EYE;
  private grounded = true;
  private armor = 0;
  private helmet = false;
  private boots = false;
  private money = 0;
  private grenades = 0;
  private owned = new Set(["glock", "knife"]);
  private levels: Record<string, number> = {};
  private ammo: Record<string, { mag: number; reserve: number }> = {};
  private slots: Record<Slot, string | null> = { 1: null, 2: "glock", 3: "knife" };
  private current: Slot = 2;
  private prevSlot: Slot = 3;
  private cooldown = 0;
  private reloading = 0;
  /** raw ADS progress (linear in time) and its eased companion */
  private adsT = 0;
  /** set when a reload or a death forces the sights down; cleared on release */
  private adsSuppressed = false;
  private adsPose: ViewAim = { x: 0, y: -0.1, z: -0.36, rx: 0, ry: 0, rz: 0 };
  private swing = 0;
  private bob = 0;
  private stepAcc = 0;
  // ---- animation state (camera, view model, environment) ----
  private dt = 1 / 60;
  private bobAmt = 0;
  private camRoll = 0;
  private crouchAmt = 0;
  private airAmt = 0;
  private landSpring = new Spring(150, 17);
  private recoilSpring = new Spring(115, 15);
  private adsAmt = 0;
  private reloadAmt = 0;
  private drawAmt = 0;
  private swapT = 0;
  private swapId = "";
  private swayX = 0;
  private swayY = 0;
  private mouseDX = 0;
  private mouseDY = 0;
  private shells: { mesh: THREE.Mesh; vel: THREE.Vector3; spin: THREE.Vector3; life: number }[] = [];
  private shellIdx = 0;

  // match
  private phase: "rest" | "live" | "end" | "over" = "rest";
  private wave = 0;
  private restLeft = REST_TIME;
  private queue = 0;
  private spawnT = 0;
  private enemySeq = 0;
  private totalKills = 0;
  private scores = [0, 0];
  private wins = [0, 0];
  private round = 1;
  private timeLeft = DM_ROUND_TIME;
  private endTimer = 0;
  private winner = -1;
  private phaseKey = "";

  private grenadeList: Grenade[] = [];
  private fx: FxBurst[] = [];
  private skyEnv: SkyEnv | null = null;
  private dome: SkyDome | null = null;
  private atmo!: Atmosphere;
  private dust: AirDust | null = null;
  private mist: BillboardField | null = null;
  private debris: BillboardField | null = null;
  private smoke!: SmokePool;
  private sparks!: SparksPool;
  private particleTier = "";
  /** decaying camera shake magnitude (explosions, damage) */
  private shake = 0;
  /** decaying muzzle flash feedback for the bloom / grade lift */
  private flashFx = 0;
  /** remaining muzzle flash time (s) — a fixed duration, not one frame */
  private flashT = 0;
  private focusDist = 30;
  private focusTick = 0;
  private envUpdate: ((dt: number) => void) | null = null;
  private muzzleLight!: THREE.PointLight;
  private impacts: THREE.Mesh[] = [];
  private impactIdx = 0;
  private scorches: THREE.Mesh[] = [];
  private scorchIdx = 0;
  private feed: (Hud["feed"][number] & { until: number })[] = [];
  private feedSeq = 0;
  private banner: { title: string; sub: string; until: number } | null = null;
  private toast = { text: "", until: 0 };
  private hitT = 0;
  private headshot = false;
  private damageT = 0;
  private netT = 0;
  private stateT = 0;
  private hudT = 0;
  private fps = 60;
  private time = 0;

  constructor(private container: HTMLElement, cfg: MatchConfig, settings: Settings) {
    this.cfg = cfg;
    this.settings = settings;
    this.renderer = new THREE.WebGLRenderer({ antialias: settings.quality !== "low", powerPreference: "high-performance" });
    this.renderer.autoClear = false;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.1;
    this.renderer.domElement.style.display = "block";
    container.appendChild(this.renderer.domElement);

    // ---- sky, image based lighting and the warm desert sun ----
    this.skyEnv = setupSky(this.scene, this.renderer, settings.quality);
    this.sun.color.set(0xfff3da);
    this.sun.intensity = 3.4;
    this.sun.position.copy(SUN_DIR).multiplyScalar(80);
    const sc = this.sun.shadow.camera;
    sc.left = sc.bottom = -56;
    sc.right = sc.top = 56;
    sc.near = 10;
    sc.far = 210;
    this.sun.shadow.bias = -0.00035;
    this.sun.shadow.normalBias = 0.03;
    this.sun.shadow.radius = 2.2;
    this.scene.add(this.sun);

    // sky/ground bounce. The hemisphere light approximates the irradiance that
    // the bright sand and the blue dome scatter back into shadowed surfaces.
    const hemi = new THREE.HemisphereLight(0xc4dcf7, 0x7a5f3d, 0.62);
    hemi.position.set(0, 40, 0);
    this.scene.add(hemi);

    // weather model: owns the live atmosphere the sky, particles and post
    // processing all read from
    this.atmo = new Atmosphere(this.scene, this.sun, hemi, this.renderer);
    this.atmo.setQuality(settings.quality);

    // the visible sky is a shader dome (drifting clouds, HDR sun) that follows
    // the camera; the PMREM canvas sky is kept purely for image based lighting
    this.dome = makeSkyDome();
    this.scene.add(this.dome.mesh);

    // cool sky-side rim: separates silhouettes from the background without
    // costing a shadow map
    const skyRim = new THREE.DirectionalLight(0x9fc4ef, 0.42);
    skyRim.position.set(-SUN_DIR.x * 60, 26, -SUN_DIR.z * 60);
    this.scene.add(skyRim);
    this.scene.add(skyRim.target);
    const env = buildMap(this.scene, settings.quality);
    this.envUpdate = env.update;

    // ambient particle layers + the pooled smoke used by weapons and impacts
    this.smoke = new SmokePool(280);
    this.scene.add(this.smoke.points);
    this.sparks = new SparksPool(520);
    this.scene.add(this.sparks.points);
    this.setupParticles(settings.quality);

    // world space muzzle flash light, always present so no shader recompiles
    this.muzzleLight = new THREE.PointLight(0xffcf8a, 0, 16, 2);
    this.muzzleLight.position.set(0, 2, 0);
    this.scene.add(this.muzzleLight);

    // pools for bullet impact and explosion decals
    const impactGeo = new THREE.PlaneGeometry(1, 1);
    const impactMat = decalMaterial(bulletHoleTex(), 1);
    for (let i = 0; i < 28; i++) {
      const m = new THREE.Mesh(impactGeo, impactMat);
      m.visible = false;
      m.renderOrder = 3;
      this.scene.add(m);
      this.impacts.push(m);
    }
    const scorchMat = decalMaterial(scorchTex(), 0.85);
    const scorchGeo = new THREE.PlaneGeometry(1, 1);
    for (let i = 0; i < 6; i++) {
      const m = new THREE.Mesh(scorchGeo, scorchMat);
      m.visible = false;
      m.renderOrder = 2;
      this.scene.add(m);
      this.scorches.push(m);
    }

    // ejected brass casings (small pool, driven by a light ballistic sim)
    const caseGeo = new THREE.BoxGeometry(0.016, 0.016, 0.044);
    const caseMat = new THREE.MeshStandardMaterial({ color: 0xc9a227, roughness: 0.34, metalness: 0.95 });
    for (let i = 0; i < 12; i++) {
      const m = new THREE.Mesh(caseGeo, caseMat);
      m.visible = false;
      m.castShadow = false;
      this.scene.add(m);
      this.shells.push({ mesh: m, vel: new THREE.Vector3(), spin: new THREE.Vector3(), life: 0 });
    }

    // ---- view model lighting (studio style so the gun reads clearly) ----
    this.vmScene.environment = this.skyEnv?.envMap ?? null;
    this.vmScene.environmentIntensity = 0.8;
    this.vmScene.add(new THREE.HemisphereLight(0xdce9ff, 0x5a4632, 1.4));
    const key = new THREE.DirectionalLight(0xfff2dc, 2.4);
    key.position.set(1.1, 2.2, 1.2);
    this.vmScene.add(key);
    const rim = new THREE.DirectionalLight(0xa9c8ff, 1.1);
    rim.position.set(-1.4, 0.6, -1.2);
    this.vmScene.add(rim);
    const bounce = new THREE.DirectionalLight(0xffd9ab, 0.45);
    bounce.position.set(0.2, -1.2, 0.8);
    this.vmScene.add(bounce);
    this.vmScene.add(this.vm);
    this.vm.add(this.vmHolder);
    // HDR tint so the flash blooms instead of clipping to a flat white blob
    this.flash = new THREE.Sprite(new THREE.SpriteMaterial({
      map: flashTex(), color: new THREE.Color(0xffe2ae).multiplyScalar(2.6), transparent: true, opacity: 0.95,
      blending: THREE.AdditiveBlending, depthWrite: false, depthTest: false,
    }));
    this.flash.scale.setScalar(0.4);
    this.flash.visible = false;
    this.vm.add(this.flash);

    // hands / gloves for the first person view
    this.vmMagMat = new THREE.MeshStandardMaterial({ color: 0x26282a, roughness: 0.52, metalness: 0.45 });
    // first-person gloves: pebbled leather with a hard composite knuckle plate
    const lg = leatherTex();
    this.vmGloveLeather = new THREE.MeshPhysicalMaterial({
      map: cloneTex(lg.map, 3, 3),
      normalMap: cloneTex(lg.normalMap, 3, 3),
      roughnessMap: cloneTex(lg.rm, 3, 3),
      metalnessMap: cloneTex(lg.rm, 3, 3),
      color: 0x4a3a2c, roughness: 1, metalness: 0.12,
      sheen: 0.18, sheenRoughness: 0.5, sheenColor: new THREE.Color(0xa98f6f),
      envMapIntensity: 1.0,
    });
    const cg = compositeTex();
    this.vmKnuckle = new THREE.MeshPhysicalMaterial({
      map: cloneTex(cg.map, 4, 4),
      normalMap: cloneTex(cg.normalMap, 4, 4),
      roughnessMap: cloneTex(cg.rm, 4, 4),
      metalnessMap: cloneTex(cg.rm, 4, 4),
      color: 0x2f332c, roughness: 1, metalness: 0.2,
      clearcoat: 0.4, clearcoatRoughness: 0.5,
    });
    this.vmSleeve = new THREE.MeshStandardMaterial({
      map: cloneTex(burlapTex().map, 2.5, 2.5),
      normalMap: cloneTex(burlapTex().normalMap, 2.5, 2.5),
      color: TEAM_COLORS[cfg.roster.find((r) => r.id === cfg.myId)?.team ?? 0] ?? 0x3a4034,
      roughness: 0.94,
      metalness: 0,
    });

    // ---- actors ----
    const mine = cfg.roster.find((r) => r.id === cfg.myId) ?? { id: cfg.myId, name: settings.playerName, team: 0 };
    this.me = this.createActor(mine, true);
    if (cfg.mode === "dm") {
      buildShopZones(this.scene, [0, 1]);
      this.money = DM_START_MONEY;
      this.phase = "live";
      for (const r of cfg.roster) if (r.id !== cfg.myId) this.createActor(r, !!r.bot && this.isHost);
      this.respawnLocal(this.me);
      for (const a of this.actors.values()) if (a.bot && a.owned) this.respawnLocal(a);
      this.showBanner("دث‌مچ تیمی", `تیم شما: ${this.teamName(this.me.team)} — اولین تیم با ${cfg.options.killTarget} کیل دست را می‌برد`);
      if (this.isHost) this.phaseKey = "live1";
    } else {
      this.money = SURVIVAL_START_MONEY;
      this.me.pos.set(0, 0, 22);
      this.showBanner("مود بی‌نهایت", "۱۰ ثانیه تا موج اول — با کلید فروشگاه خرید کنید");
    }
    for (const id of this.owned) this.fillAmmo(id);
    this.setViewModel();

    if (cfg.net) {
      cfg.net.onMessage = (m) => this.onNet(m);
      cfg.net.onClose = () => this.onExit("ارتباط با سرور قطع شد");
    }

    this.bindInput();
    this.applySettings(settings);
    this.requestLock();
    this.raf = requestAnimationFrame(this.loop);
    if (cfg.net) this.startBackgroundTicker();
  }

  /** rAF stops in hidden tabs; a worker timer keeps the LAN match (and host bots) running */
  private startBackgroundTicker() {
    const url = URL.createObjectURL(new Blob(["setInterval(()=>postMessage(0),50)"], { type: "text/javascript" }));
    const worker = new Worker(url);
    worker.onmessage = () => {
      if (!document.hidden) return;
      const now = performance.now();
      const dt = Math.min(0.1, (now - this.last) / 1000);
      this.last = now;
      this.update(dt);
    };
    this.cleanup.push(() => {
      worker.terminate();
      URL.revokeObjectURL(url);
    });
  }

  private get isHost() {
    return !this.cfg.net || this.cfg.net.isHost;
  }

  private teamName(t: number) {
    return t === 0 ? "آبی" : "نارنجی";
  }

  private createActor(r: RosterEntry, owned: boolean): Actor {
    const isMe = r.id === this.cfg.myId;
    const a: Actor = {
      id: r.id, name: r.name, team: r.team, bot: !!r.bot, owned,
      pos: new THREE.Vector3(), target: new THREE.Vector3(), yaw: 0,
      hp: 100, maxHp: 100, alive: true, weapon: "glock", scale: 1,
      parts: null, kills: r.kills ?? 0, deaths: r.deaths ?? 0, walk: 0, respawn: 0, deadTime: 0,
      anim: newAnim(), lookAt: null,
    };
    if (!isMe) {
      /* every multiplayer player is the same character; the team colour is
         carried by the armband and the name plate, not by a different body */
      a.parts = makeSoldier(TEAM_COLORS[r.team] ?? 0x888888, r.name, 1, "mp");
      this.scene.add(a.parts.group);
      const [x, z] = SPAWNS[r.team][0];
      a.pos.set(x, 0, z);
      a.target.copy(a.pos);
      if (a.bot) {
        a.weapon = ["mp5", "ak47", "m4a1", "uzi"][Math.floor(Math.random() * 4)];
        a.ai = this.newAI(3.8, WEAPONS[a.weapon].damage * 0.55, 0.45, Math.max(0.2, WEAPONS[a.weapon].rate * 2.5), 45, false);
      }
      a.parts.setWeapon(a.weapon);
    }
    this.actors.set(a.id, a);
    return a;
  }

  private newAI(speed: number, damage: number, accuracy: number, fireRate: number, range: number, melee: boolean): AI {
    return { speed, damage, accuracy, fireRate, range, melee, path: [], repath: 0, fire: rand(0.3, 1), react: 0, strafe: 1, strafeT: 0 };
  }

  private respawnLocal(a: Actor) {
    const list = SPAWNS[a.team];
    // pick the spawn point furthest from enemies
    let best = list[0];
    let bestD = -1;
    for (const s of list) {
      let d = 999;
      for (const o of this.actors.values())
        if (o !== a && o.alive) d = Math.min(d, Math.hypot(o.pos.x - s[0], o.pos.z - s[1]) * (o.team === a.team ? 4 : 1));
      d += Math.random() * 3;
      if (d > bestD) { bestD = d; best = s; }
    }
    a.pos.set(best[0], 0, best[1]);
    a.target.copy(a.pos);
    a.alive = true;
    a.hp = a.maxHp;
    a.respawn = 0;
    a.deadTime = 0;
    a.anim.dead = 0;
    a.anim.gait = 0;
    a.anim.speed = 0;
    a.anim.flinch = 0;
    a.anim.recoil = 0;
    if (a === this.me) {
      this.yaw = a.team === 0 ? 0 : Math.PI;
      this.pitch = 0;
      this.velY = 0;
      this.vel.set(0, 0);
      this.reloading = 0;
      this.adsT = 0;
      this.adsAmt = 0;
      this.adsSuppressed = true;
      const pistol = this.slots[2]!;
      const am = this.ammo[pistol];
      if (am && am.mag + am.reserve === 0) am.mag = stats(pistol, this.level(pistol)).mag;
    }
  }

  // =============== settings / input ===============
  applySettings(s: Settings) {
    this.settings = s;
    sound.volume = s.volume;
    const q = s.quality;
    const ratio = { low: 0.65, medium: 1, high: Math.min(devicePixelRatio, 1.5), ultra: Math.min(devicePixelRatio, 2) }[q];
    this.renderer.setPixelRatio(ratio);
    // the atmosphere owns the exposure (weather breathes it), so the tier only
    // supplies the base value
    const exposure = q === "low" ? 1.14 : 1.1;
    this.renderer.toneMappingExposure = exposure;
    setTextureAnisotropy(Math.min(8, this.renderer.capabilities.getMaxAnisotropy()));
    const shadows = q !== "low";
    this.renderer.shadowMap.enabled = shadows;
    // PCF honours shadow.radius, which is what gives the soft penumbra; the
    // higher tiers spend their resolution on a wider, smoother kernel
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.sun.castShadow = shadows;
    this.sun.shadow.radius = q === "ultra" ? 4.2 : q === "high" ? 3 : q === "medium" ? 2 : 1.2;
    const size = q === "ultra" ? 4096 : q === "high" ? 2048 : 1024;
    this.sun.shadow.mapSize.set(size, size);
    this.sun.shadow.map?.dispose();
    this.sun.shadow.map = null;
    this.scene.traverse((o) => {
      const m = (o as THREE.Mesh).material as THREE.Material | undefined;
      if (m) m.needsUpdate = true;
    });
    this.renderer.domElement.style.filter = `brightness(${s.brightness})`;
    this.atmo.setQuality(q);
    this.atmo.setExposureBase(exposure);
    this.setupParticles(q);
    this.resize();
    this.setupPost();
    this.post?.updateFx(s.fx);
  }

  /** build / reconfigure the HDR post-processing chain */
  private setupPost() {
    const q = this.settings.quality;
    if (q === "low") {
      // no post at all on the low preset: release the HDR buffers
      this.post?.dispose();
      this.post = null;
      this.postActive = false;
      return;
    }
    const w = this.container.clientWidth || window.innerWidth;
    const h = this.container.clientHeight || window.innerHeight;
    // the chain owns a lot of fixed-size state (MSAA sample count, bloom mips,
    // AO half-res buffers), so a tier change simply rebuilds it
    if (this.post && this.post.quality !== q) {
      this.post.dispose();
      this.post = null;
    }
    if (!this.post) {
      try {
        this.post = new Post({
          renderer: this.renderer,
          scene: this.scene,
          camera: this.camera,
          vmScene: this.vmScene,
          vmCamera: this.vmCamera,
          quality: q,
          width: w,
          height: h,
        });
        this.postActive = !this.post.failed;
      } catch (err) {
        console.warn("HDR pipeline unavailable, using forward rendering", err);
        this.post = null;
        this.postActive = false;
        return;
      }
    }
    this.post.setSize(w, h);
  }

  private resize = () => {
    const w = this.container.clientWidth || window.innerWidth;
    const h = this.container.clientHeight || window.innerHeight;
    this.renderer.setSize(w, h);
    this.camera.aspect = this.vmCamera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.vmCamera.updateProjectionMatrix();
    this.post?.setSize(w, h);
  };

  private bindInput() {
    const on = (t: Window | Document, ev: string, fn: any, opt?: AddEventListenerOptions) => {
      t.addEventListener(ev, fn, opt);
      this.cleanup.push(() => t.removeEventListener(ev, fn, opt));
    };
    on(window, "resize", this.resize);
    on(window, "keydown", (e: KeyboardEvent) => {
      // keep the game's own keys from scrolling/activating browser UI, but let
      // function keys, tab and devtools through: a game must never trap the tab
      const sys = /^F\d{1,2}$/.test(e.key) || e.key === "Tab" || e.metaKey || e.ctrlKey || e.altKey;
      if (this.overlay === "none" && !sys) e.preventDefault();
      if (e.repeat) return;
      if (e.code === "Escape") {
        if (this.overlay === "shop") this.closeShop();
        else if (this.overlay === "none" && this.fallback) this.setOverlay("pause");
        else if (this.overlay === "pause" && this.fallback) this.resume();
        return;
      }
      this.keyDown(e.code);
    });
    on(window, "keyup", (e: KeyboardEvent) => this.down.delete(e.code));
    on(window, "mousedown", (e: MouseEvent) => {
      if (this.overlay !== "none") return;
      e.preventDefault();
      if (!this.fallback && document.pointerLockElement !== this.renderer.domElement) {
        this.requestLock();
        return;
      }
      this.keyDown("Mouse" + e.button);
    });
    on(window, "mouseup", (e: MouseEvent) => this.down.delete("Mouse" + e.button));
    on(window, "contextmenu", (e: Event) => e.preventDefault());
    on(window, "mousemove", (e: MouseEvent) => {
      if (this.overlay !== "none" || !this.me.alive) return;
      if (!this.fallback && document.pointerLockElement !== this.renderer.domElement) return;
      // sensitivity follows the live lens: aiming (and sprinting) zooms, so the
      // same mouse travel turns the same amount of the visible world
      const k = 0.0022 * this.settings.sensitivity * (this.camera.fov / this.settings.fov);
      this.mouseDX += clamp(e.movementX, -300, 300);
      this.mouseDY += clamp(e.movementY, -300, 300);
      this.yaw -= clamp(e.movementX, -300, 300) * k;
      this.pitch = clamp(this.pitch - clamp(e.movementY, -300, 300) * k * (this.settings.invertY ? -1 : 1), -1.5, 1.5);
    });
    on(window, "wheel", (e: WheelEvent) => {
      if (this.overlay !== "none") return;
      const order = ([1, 2, 3] as Slot[]).filter((s) => this.slots[s]);
      const i = order.indexOf(this.current);
      this.equip(order[(i + (e.deltaY > 0 ? 1 : -1) + order.length) % order.length]);
    }, { passive: true });
    on(window, "blur", () => this.down.clear());
    on(document, "pointerlockchange", () => {
      if (document.pointerLockElement === this.renderer.domElement) {
        this.everLocked = true;
        this.fallback = false;
      } else {
        this.down.clear();
        if (!this.releasing && this.overlay === "none") this.setOverlay("pause");
        this.releasing = false;
      }
    });
    on(document, "pointerlockerror", () => {
      const act = (navigator as any).userActivation;
      if (this.everLocked || (act && !act.isActive)) this.setOverlay("pause");
      else {
        this.fallback = true;
        this.toastMsg("قفل ماوس در دسترس نیست — حالت ماوس آزاد (Esc = توقف)");
      }
    });
  }

  private requestLock() {
    const el = this.renderer.domElement;
    if (this.fallback) return;
    try {
      const p = el.requestPointerLock() as unknown as Promise<void> | undefined;
      p?.catch?.(() => {});
    } catch {
      this.fallback = true;
    }
  }

  private releaseLock() {
    if (document.pointerLockElement) {
      this.releasing = true;
      document.exitPointerLock();
    }
  }

  private setOverlay(o: Overlay) {
    this.overlay = o;
    this.down.clear();
    this.pressed.clear();
    if (o !== "none") this.releaseLock();
    this.emit();
  }

  resume() {
    if (this.phase === "over") return;
    this.setOverlay("none");
    this.requestLock();
  }

  closeShop() {
    if (this.overlay === "shop") this.resume();
  }

  private is(a: Action) {
    return this.down.has(this.settings.keys[a]);
  }
  private was(a: Action) {
    return this.pressed.has(this.settings.keys[a]);
  }

  private keyDown(code: string) {
    const k = this.settings.keys;
    if (code === k.shop) {
      if (this.overlay === "shop") return this.closeShop();
      if (this.overlay === "none") {
        if (this.canShop()) this.setOverlay("shop");
        else this.toastMsg(this.cfg.mode === "survival" ? "فروشگاه فقط در زمان استراحت باز است" : "برای خرید وارد منطقه فروشگاه تیم خود شوید");
      }
      return;
    }
    if (code === k.skip && this.cfg.mode === "survival" && this.phase === "rest" && this.overlay !== "pause") {
      this.restLeft = 0;
      return;
    }
    this.down.add(code);
    this.pressed.add(code);
  }

  // =============== inventory / shop ===============
  private level(id: string) {
    return this.levels[id] ?? 1;
  }
  private maxReserve(id: string) {
    const d = WEAPONS[id];
    return d.mag ? Math.round(d.reserve * (stats(id, this.level(id)).mag / d.mag)) : 0;
  }
  private fillAmmo(id: string) {
    this.ammo[id] = { mag: stats(id, this.level(id)).mag, reserve: WEAPONS[id].reserve };
  }
  private get weaponId() {
    return this.slots[this.current] ?? "knife";
  }

  equip(slot: Slot) {
    if (!this.slots[slot] || slot === this.current) return;
    this.prevSlot = this.current;
    this.current = slot;
    this.reloading = 0;
    this.adsSuppressed = true;
    this.cooldown = 0.3;
    // the view model holsters, swaps at the bottom of the arc and comes back up
    this.swapId = "";
    this.swapT = 0;
  }

  canShop() {
    if (!this.me.alive || this.phase === "over") return false;
    if (this.cfg.mode === "survival") return this.phase === "rest";
    const z = SHOP_ZONES[this.me.team];
    return Math.hypot(this.me.pos.x - z.x, this.me.pos.z - z.z) <= z.r;
  }

  private spend(cost: number) {
    if (!this.canShop()) return false;
    if (this.money < cost) {
      sound.deny();
      this.toastMsg("پول کافی ندارید");
      return false;
    }
    this.money -= cost;
    sound.buy();
    return true;
  }

  buyWeapon(id: string) {
    const d = WEAPONS[id];
    if (!this.owned.has(id)) {
      if (!this.spend(d.price)) return this.emit();
      this.owned.add(id);
      this.fillAmmo(id);
    } else sound.click();
    this.slots[d.slot] = id;
    this.current = d.slot;
    this.reloading = 0;
    this.adsSuppressed = true;
    this.setViewModel();
    this.emit();
  }

  upgrade(id: string) {
    const lv = this.level(id);
    if (this.owned.has(id) && lv < MAX_LEVEL && this.spend(upgradeCost(WEAPONS[id], lv))) {
      this.levels[id] = lv + 1;
      const a = this.ammo[id];
      if (a) a.mag = Math.max(a.mag, stats(id, lv + 1).mag);
    }
    this.emit();
  }

  buyAmmo(id: string) {
    const d = WEAPONS[id];
    const a = this.ammo[id];
    if (!a || !d.mag || !this.owned.has(id)) return;
    const max = this.maxReserve(id);
    if (a.reserve >= max) this.toastMsg("تیر این سلاح پر است");
    else if (this.spend(d.ammoPrice)) a.reserve = Math.min(max, a.reserve + stats(id, this.level(id)).mag);
    this.emit();
  }

  buyEquipment(id: EquipDef["id"]) {
    const e = EQUIPMENT.find((x) => x.id === id)!;
    const full =
      (id === "kevlar" && this.armor >= 100) || (id === "helmet" && this.helmet) || (id === "medkit" && this.me.hp >= 100) ||
      (id === "grenade" && this.grenades >= 3) || (id === "boots" && this.boots);
    if (full) this.toastMsg("نیازی به خرید نیست");
    else if (this.spend(e.price)) {
      if (id === "kevlar") this.armor = 100;
      if (id === "helmet") this.helmet = true;
      if (id === "medkit") this.me.hp = 100;
      if (id === "grenade") this.grenades++;
      if (id === "boots") this.boots = true;
    }
    this.emit();
  }

  private setViewModel() {
    const id = this.weaponId;
    const cat = WEAPONS[id].cat;
    this.vmHolder.clear();
    const g = makeWeapon(id);

    const arms = new THREE.Group();
    // A gloved hand: leather palm, four fingers with two phalanges each curled
    // around the grip, a thumb, a hard composite knuckle guard and a fabric
    // cuff/forearm. Merged per material, so a fully modelled hand costs three
    // draw calls instead of the four boxes it used to.
    const addArm = (x: number, y: number, z: number, ry: number, rx: number, curl = 1) => {
      const a = new THREE.Group();
      const m = new Merger();
      m.addChamfer(0.076, 0.092, 0.1, 0.017, this.vmGloveLeather, { z: 0.004 }, 7);
      m.addChamfer(0.07, 0.052, 0.055, 0.014, this.vmGloveLeather, { y: 0.006, z: -0.055 }, 9);
      for (let i = 0; i < 4; i++) {
        const t = (i - 1.5) * 0.0192;
        m.addChamfer(0.0175, 0.03, 0.05, 0.006, this.vmGloveLeather, { x: t, y: 0.012, z: -0.062, rx: 0.28 * curl }, 9);
        m.addChamfer(0.0165, 0.026, 0.042, 0.005, this.vmGloveLeather, { x: t, y: 0.028, z: -0.082, rx: 0.95 * curl }, 10);
        m.addChamfer(0.019, 0.012, 0.024, 0.004, this.vmKnuckle, { x: t, y: 0.046, z: -0.04, rx: 0.2 }, 11);
      }
      m.addChamfer(0.024, 0.028, 0.058, 0.009, this.vmGloveLeather, { x: -0.038, y: 0.022, z: -0.026, rz: 0.5, rx: -0.2 * curl }, 9);
      m.addChamfer(0.088, 0.098, 0.046, 0.014, this.vmSleeve, { z: 0.072 }, 5);
      m.addCyl(0.04, 0.052, 0.32, 10, this.vmSleeve, { z: 0.26, rx: Math.PI / 2 }, 4);
      m.finish(a, false, false);
      a.position.set(x, y, z);
      a.rotation.set(rx, ry, 0);
      arms.add(a);
      return a;
    };
    // trigger hand on the grip, support hand forward on the handguard — both
    // placed from the weapon's own muzzle length so every gun is held where a
    // person would actually hold it
    const muzzleZ = (g.userData.muzzle as number) ?? -0.4;
    const trigZ = cat === "pistol" ? 0.0 : cat === "sniper" ? 0.05 : 0.055;
    addArm(0.028, -0.072, trigZ, 0.22, 0.34, 1);
    let support: THREE.Group | null = null;
    if (cat !== "knife") {
      const z = cat === "pistol" ? -0.05 : muzzleZ * (cat === "sniper" ? 0.5 : 0.42);
      const sy = cat === "pistol" ? -0.06 : -0.05;
      addArm(cat === "pistol" ? -0.016 : -0.028, sy, z, -0.5, 0.3, cat === "pistol" ? 1.2 : 1);
      support = arms.children[arms.children.length - 1] as THREE.Group;
      this.vmSupportBase.set(cat === "pistol" ? -0.016 : -0.028, sy, z);
    }
    this.vmSupport = support;
    g.add(arms);

    // detachable magazine prop: only visible while reloading
    if (cat !== "knife") {
      const mag = new THREE.Mesh(new THREE.BoxGeometry(0.048, 0.15, 0.08), this.vmMagMat);
      mag.visible = false;
      g.add(mag);
      this.vmMag = mag;
    } else this.vmMag = null;

    this.vmHolder.add(g);
    this.vmId = id;
    this.flash.position.set(0, 0.015, (g.userData.muzzle as number) - 0.05);

    // ---- sight picture: centre this model's own rear sight on the camera axis
    // the model carries a `sight` marker in its local space; placing the group
    // at -sight puts that point exactly on the view ray, at a standoff that is
    // tuned per weapon class so long guns and pistols both read correctly
    const sight = (g.userData.sight as { x?: number; y: number; z: number } | undefined) ?? { y: 0.07, z: -0.02 };
    const standoff = cat === "pistol" ? 0.30 : cat === "smg" ? 0.33 : cat === "sniper" ? 0.36 : 0.34;
    this.adsPose = {
      x: -(sight.x ?? 0),
      y: -sight.y,
      z: -standoff - sight.z,
      rx: 0,
      ry: 0,
      rz: 0,
    };
  }

  // =============== main loop ===============
  private loop = (now: number) => {
    this.raf = requestAnimationFrame(this.loop);
    const dt = Math.min(0.05, (now - this.last) / 1000);
    this.fps = this.fps * 0.95 + (1000 / Math.max(1, now - this.last)) * 0.05;
    this.last = now;
    const paused = this.cfg.mode === "survival" && !this.cfg.net && (this.overlay === "pause" || this.overlay === "over");
    if (!paused) this.update(dt);
    this.render();
    this.pressed.clear();
    this.hudT -= dt;
    if (this.hudT <= 0) {
      this.hudT = 0.06;
      this.emit();
    }
  };

  private update(dt: number) {
    this.dt = dt;
    this.time += dt;
    this.hitT = Math.max(0, this.hitT - dt);
    this.damageT = Math.max(0, this.damageT - dt);
    // feedback decays: shake and the muzzle flash lift on the grade
    this.shake = Math.max(0, this.shake - dt * 2.4);
    this.flashFx *= Math.exp(-dt * 15);
    // weather first: it sets the wind scale the foliage and particles read
    this.atmo.update(dt);
    updateWind(dt);
    this.envUpdate?.(dt);
    this.muzzleLight.intensity *= Math.exp(-dt * 26);
    this.landSpring.step(dt);
    this.recoilSpring.step(dt);
    this.updateShells(dt);
    this.updatePlayer(dt);
    this.updateWeapon(dt);
    for (const a of this.actors.values()) if (a !== this.me) this.updateActor(a, dt);
    this.updateGrenades(dt);
    this.updateFx(dt);
    if (this.cfg.mode === "survival") this.updateSurvival(dt);
    else this.updateDm(dt);
    this.updateNet(dt);
  }

  private updatePlayer(dt: number) {
    const me = this.me;
    if (!me.alive) {
      this.eye = THREE.MathUtils.lerp(this.eye, 0.35, dt * 4);
      if (this.cfg.mode === "dm" && this.phase === "live") {
        me.respawn -= dt;
        if (me.respawn <= 0) this.respawnLocal(me);
      }
      return;
    }
    const input = this.overlay === "none";
    const crouch = input && this.is("crouch");
    this.crouchAmt = damp(this.crouchAmt, crouch ? 1 : 0, 11, dt);
    this.eye = damp(this.eye, crouch ? CROUCH_EYE : EYE, 12, dt);
    let fx = 0, fz = 0;
    if (input) {
      if (this.is("forward")) fz -= 1;
      if (this.is("back")) fz += 1;
      if (this.is("left")) fx -= 1;
      if (this.is("right")) fx += 1;
    }
    const len = Math.hypot(fx, fz) || 1;
    const speed =
      5.8 * WEAPONS[this.weaponId].moveSpeed * (this.boots ? 1.15 : 1) * (crouch ? 0.5 : 1) *
      (input && this.is("walk") ? 0.55 : 1) * (1 - this.adsAmt * (1 - WEAPONS[this.weaponId].adsMove));
    const s = Math.sin(this.yaw), c = Math.cos(this.yaw);
    const tx = ((fx * c + fz * s) / len) * speed;
    const tz = ((-fx * s + fz * c) / len) * speed;
    const acc = Math.min(1, dt * (this.grounded ? 14 : 3));
    this.vel.x += (tx - this.vel.x) * acc;
    this.vel.y += (tz - this.vel.y) * acc;
    moveBody(me.pos, this.vel.x * dt, this.vel.y * dt, 0.4, 1.7);
    if (input && this.was("jump") && this.grounded) {
      this.velY = 6.3;
      this.grounded = false;
    }
    this.velY -= 18 * dt;
    me.pos.y += this.velY * dt;
    const floor = floorHeight(me.pos, 0.38);
    const wasGrounded = this.grounded;
    if (me.pos.y <= floor && this.velY <= 0) {
      const impact = Math.min(1, -this.velY / 9);
      me.pos.y = floor;
      this.velY = 0;
      this.grounded = true;
      if (!wasGrounded && impact > 0.12) {
        // landing dip on the camera and the weapon
        this.landSpring.set(impact);
        if (impact > 0.35) sound.step();
      }
    } else this.grounded = me.pos.y - floor < 0.05;
    this.airAmt = damp(this.airAmt, this.grounded ? 0 : 1, 9, dt);

    const moving = this.vel.length();
    this.bobAmt = damp(this.bobAmt, this.grounded ? clamp01(moving / 5.4) : 0, 9, dt);
    if (this.grounded && moving > 1) {
      // the gait phase tracks distance travelled, so feet never skate
      this.bob += dt * moving * 1.55 * (0.96 - Math.min(0.2, moving * 0.02));
      this.stepAcc += dt * moving;
      if (this.stepAcc > 2.4) {
        this.stepAcc = 0;
        if (moving > 3.5) sound.step();
        if (moving > 2.2) {
          puff.set(me.pos.x, me.pos.y + 0.08, me.pos.z);
          this.smoke.spawn(puff, {
            count: 3, size: [0.14, 0.72], life: [0.5, 1.05], spread: 0.16, rise: 0.22, speed: 0.55, tint: 0.1,
          });
        }
      }
    }
    me.yaw = this.yaw;
    me.weapon = this.weaponId;
  }

  private updateWeapon(dt: number) {
    this.cooldown -= dt;
    this.swing = Math.max(0, this.swing - dt * 3.5);
    this.kick *= Math.exp(-dt * 9);
    // the flash lives for a fixed 45 ms instead of a single frame, so it reads
    // the same at 30 fps and at 200 fps
    this.flashT = Math.max(0, this.flashT - dt);
    this.flash.visible = this.flashT > 0;

    // ---- look sway: the weapon lags behind the camera, smoothed over time
    const sens = 0.0022 * this.settings.sensitivity * (this.camera.fov / this.settings.fov);
    const yawRate = (this.mouseDX * sens) / Math.max(dt, 0.004);
    const pitchRate = (this.mouseDY * sens) / Math.max(dt, 0.004);
    this.mouseDX = 0;
    this.mouseDY = 0;
    this.swayX = damp(this.swayX, clamp(yawRate * 0.55, -1.2, 1.2), 14, dt);
    this.swayY = damp(this.swayY, clamp(pitchRate * 0.55, -1.2, 1.2), 14, dt);

    // ---- aiming: a per-weapon, time based raise, so a Deagle snaps up while
    //      an AWP heaves into place; the eased value drives pose and FOV
    {
      const wd = stats(this.weaponId, this.level(this.weaponId));
      const held = this.is("aim");
      if (!held) this.adsSuppressed = false;
      const want = held && !this.adsSuppressed && this.me.alive && this.overlay === "none" &&
        wd.cat !== "knife" && this.swapId === "" && wd.adsFov > 0;
      this.adsT = advanceAds(this.adsT, want, wd.adsTime, dt);
      this.adsAmt = smoothstep(this.adsT);
    }

    // ---- weapon draw / holster when the slot changes
    if (this.vmId !== this.weaponId) {
      if (this.swapId !== this.weaponId) {
        this.swapId = this.weaponId;
        this.swapT = 0;
      }
      this.swapT += dt;
      if (this.swapT >= 0.15 && this.vmId !== this.weaponId) this.setViewModel();
      this.drawAmt =
        this.swapT < 0.15
          ? smoothstep(this.swapT / 0.15)
          : 1 - smoothstep(clamp01((this.swapT - 0.15) / 0.2));
    } else {
      this.swapId = "";
      this.swapT = 0;
      this.drawAmt = damp(this.drawAmt, 0, 16, dt);
    }

    if (!this.me.alive) {
      this.reloadAmt = damp(this.reloadAmt, 0, 8, dt);
      return;
    }
    const id = this.weaponId;
    const w = stats(id, this.level(id));
    const am = this.ammo[id];
    // reload pose progress, eased out when the animation ends
    if (this.reloading > 0 && w.reload > 0) this.reloadAmt = clamp01(1 - this.reloading / w.reload);
    else this.reloadAmt = damp(this.reloadAmt, 0, 12, dt);
    if (this.reloading > 0) {
      this.reloading -= dt;
      if (this.reloading <= 0 && am) {
        const n = Math.min(w.mag - am.mag, am.reserve);
        am.mag += n;
        am.reserve -= n;
      }
    }
    if (this.overlay !== "none") return;
    if (this.was("slot1")) this.equip(1);
    if (this.was("slot2")) this.equip(2);
    if (this.was("slot3")) this.equip(3);
    if (this.was("lastWeapon")) this.equip(this.prevSlot);
    // the aim button raises the sights (above); on a knife it is a slash
    if (this.was("aim") && w.cat === "knife" && this.cooldown <= 0) this.fire(true);
    if (this.was("reload")) this.startReload();
    if (this.was("grenade")) this.throwGrenade();
    if ((w.auto ? this.is("fire") : this.was("fire")) && this.cooldown <= 0 && this.phase !== "over") this.fire(false);
  }

  private startReload() {
    const id = this.weaponId;
    const w = stats(id, this.level(id));
    const am = this.ammo[id];
    if (!w.mag || !am || this.reloading > 0 || am.mag >= w.mag) return;
    if (am.reserve <= 0) {
      this.toastMsg("تیر تمام شده! از فروشگاه تیر بخرید");
      return;
    }
    this.reloading = w.reload;
    // the weapon is tipped out of the sight line while reloading
    this.adsSuppressed = true;
    sound.reload();
  }

  private eyePos() {
    return new THREE.Vector3(this.me.pos.x, this.me.pos.y + this.eye, this.me.pos.z);
  }

  private lookDir(yaw = this.yaw, pitch = this.pitch + this.kick) {
    return new THREE.Vector3(-Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), -Math.cos(yaw) * Math.cos(pitch));
  }

  private rayActor(o: THREE.Vector3, d: THREE.Vector3, a: Actor): { t: number; head: boolean } | null {
    const s = a.scale;
    const hx = a.pos.x - o.x, hy = a.pos.y + 1.66 * s - o.y, hz = a.pos.z - o.z;
    const proj = hx * d.x + hy * d.y + hz * d.z;
    const dist2 = hx * hx + hy * hy + hz * hz - proj * proj;
    if (proj > 0 && dist2 < (0.22 * s) ** 2) return { t: proj, head: true };
    const t = rayBox(o, d, a.pos.x - 0.36 * s, a.pos.y, a.pos.z - 0.36 * s, a.pos.x + 0.36 * s, a.pos.y + 1.5 * s, a.pos.z + 0.36 * s);
    return t < Infinity ? { t, head: false } : null;
  }

  private fire(heavy: boolean) {
    const id = this.weaponId;
    const w = stats(id, this.level(id));
    const origin = this.eyePos();
    if (w.cat === "knife") {
      this.cooldown = w.rate * (heavy ? 2 : 1);
      this.swing = 1;
      sound.shot("knife");
      const fwd = this.lookDir();
      for (const a of this.actors.values()) {
        if (a.team === this.me.team || !a.alive) continue;
        const to = new THREE.Vector3(a.pos.x - origin.x, 0, a.pos.z - origin.z);
        const dist = to.length();
        if (dist > w.range || Math.abs(a.pos.y - this.me.pos.y) > 1.6) continue;
        if (to.normalize().dot(new THREE.Vector3(fwd.x, 0, fwd.z).normalize()) < 0.7) continue;
        const back = to.dot(this.lookDir(a.yaw, 0)) > 0.6;
        this.hitActor(a, w.damage * (heavy ? 1.8 : 1) * (back ? 2 : 1), false, id);
        this.spawnSparks(new THREE.Vector3(a.pos.x, origin.y - 0.3, a.pos.z), 0xb91c1c, 8);
        break;
      }
      return;
    }
    const am = this.ammo[id];
    if (!am) {
      // no ammo record (weapon granted outside the shop): repair it defensively
      this.fillAmmo(id);
      return;
    }
    if (am.mag <= 0) {
      this.cooldown = 0.25;
      sound.empty();
      this.startReload();
      return;
    }
    if (this.reloading > 0) return;
    am.mag--;
    this.cooldown = w.rate;
    sound.shot(w.cat);
    const moving = Math.min(1, this.vel.length() / 5);
    let spread = w.spread * (this.eye < 1.3 ? 0.6 : 1) + moving * 0.025 + (this.grounded ? 0 : 0.06);
    // no-scope inaccuracy eases away as the sights come up; every other
    // weapon tightens by the same 40 % it always did, now blended smoothly
    if (w.cat === "sniper") spread += 0.05 * (1 - this.adsAmt);
    else spread *= 1 - this.adsAmt * 0.4;
    const dir = this.lookDir();
    dir.x += rand(-spread, spread);
    dir.y += rand(-spread, spread);
    dir.z += rand(-spread, spread);
    dir.normalize();

    const wall = rayMap(origin, dir, w.range);
    let best: Actor | null = null;
    let bestT = Math.min(wall, w.range);
    let head = false;
    for (const a of this.actors.values()) {
      if (a.team === this.me.team || !a.alive) continue;
      const h = this.rayActor(origin, dir, a);
      if (h && h.t < bestT) { best = a; bestT = h.t; head = h.head; }
    }
    const end = origin.clone().addScaledVector(dir, bestT);
    if (best) {
      const fall = w.cat === "sniper" ? 1 : clamp(1 - Math.max(0, bestT - 25) / w.range, 0.6, 1);
      this.hitActor(best, w.damage * fall * (head ? 3 : 1), head, id);
      this.spawnSparks(end, 0xb91c1c, head ? 12 : 6);
    } else if (bestT === wall) {
      this.spawnSparks(end, 0xffe2a8, 4);
      this.addImpact(end);
    }

    const start = origin.clone()
      .addScaledVector(dir, 0.8)
      .add(new THREE.Vector3(Math.cos(this.yaw) * 0.15, -0.14, -Math.sin(this.yaw) * 0.15));
    this.tracer(start, end);
    this.netShot(id, start, end);
    this.flash.material.rotation = rand(0, 6);
    const flashSize = 0.26 + Math.random() * 0.16 + w.recoil * 3;
    this.flash.scale.setScalar(flashSize);
    this.flash.material.opacity = 0.75 + Math.random() * 0.25;
    // mechanical kick on the view model — scaled by the weapon's punch
    const punch = clamp(w.recoil * 42, 0.45, 2.4);
    this.recoilSpring.impulse(5.4 * punch);
    this.ejectShell(punch);
    this.muzzleLight.position.copy(this.eyePos()).addScaledVector(dir, 0.9);
    this.muzzleLight.position.y -= 0.12;
    this.muzzleLight.intensity = 30;
    this.flashFx = Math.min(1.5, this.flashFx + 0.95);
    this.flashT = 0.045;
    // a short puff of burnt powder, drifting with the wind
    this.smoke.spawnMuzzle(this.muzzleLight.position, dir);
    this.kick += w.recoil * (1 - this.adsAmt * 0.2);
    this.pitch = clamp(this.pitch + w.recoil * 0.25, -1.5, 1.5);
    this.yaw += rand(-w.recoil, w.recoil) * 0.2;
    this.swing = Math.min(1, this.swing + w.recoil * 8);
    // bolt action snipers get kicked hard off target instead of losing the
    // scope, which no longer exists as a separate state
    if (w.cat === "sniper") this.kick += w.recoil * 0.5 * this.adsAmt;
    if (am.mag === 0) this.startReload();
  }

  private netShot(w: string, a: THREE.Vector3, b: THREE.Vector3) {
    this.cfg.net?.send({ t: "shot", w, a: a.toArray().map(r2), b: b.toArray().map(r2) });
  }

  private hitActor(a: Actor, dmg: number, head: boolean, weapon: string) {
    this.hitT = 0.18;
    this.headshot = head;
    sound.hit(head);
    this.damageActor(a, dmg, this.me.id, weapon, head);
  }

  private damageActor(a: Actor, dmg: number, attacker: string, weapon: string, head: boolean) {
    if (!a.alive || this.phase === "end" || this.phase === "over") return;
    if (!a.owned) {
      const owner = a.bot ? this.cfg.net?.hostId : a.id;
      this.cfg.net?.send({ t: "dmg", to: owner, target: a.id, amount: Math.round(dmg), attacker, weapon, head });
      return;
    }
    if (a === this.me) {
      if (head && this.helmet) dmg *= 0.5;
      if (this.armor > 0) {
        const absorbed = Math.min(this.armor, dmg * 0.5);
        this.armor -= absorbed;
        dmg -= absorbed;
      }
      this.damageT = 0.5;
      this.shake = Math.min(1, this.shake + 0.5);
      sound.hurt();
    }
    if (a !== this.me && a.parts) {
      // flinch + a shove on the rifle so hits read instantly
      a.anim.flinch = Math.min(1.5, a.anim.flinch + 0.5 + (head ? 0.45 : 0) + clamp(dmg / 90, 0, 0.5));
      a.anim.recoil = Math.min(1, a.anim.recoil + 0.25);
    }
    a.hp -= dmg;
    if (a.hp <= 0) {
      a.hp = 0;
      a.alive = false;
      a.respawn = 3;
      a.deadTime = 0;
      if (a === this.me) {
        this.adsSuppressed = true;
        this.reloading = 0;
        if (this.overlay === "shop") this.resume();
      }
      this.cfg.net?.send({ t: "died", victim: a.id, killer: attacker, weapon, head });
      this.processDeath(a, attacker, weapon, head);
    }
  }

  private processDeath(victim: Actor, killerId: string, weapon: string, head: boolean) {
    const killer = this.actors.get(killerId);
    const wname = weapon === "grenade" ? "💣" : WEAPONS[weapon]?.name ?? "";
    this.feed.push({
      key: this.feedSeq++,
      killer: killer?.name ?? "؟",
      weapon: wname + (head ? " 🎯" : ""),
      victim: victim.name,
      mine: killerId === this.me.id || victim === this.me,
      until: this.time + 4.5,
    });
    if (this.feed.length > 5) this.feed.shift();
    if (killerId === this.me.id && victim !== this.me) {
      const reward = this.cfg.mode === "survival"
        ? Math.round(waveMoney(Math.max(1, this.wave)) * SURVIVAL_KILL_RATIO)
        : Math.round(DM_ROUND_MONEY * DM_KILL_RATIO);
      this.money += reward;
      this.totalKills++;
      this.toastMsg(`+$${reward}`);
      sound.kill();
    }
    if (this.cfg.mode === "dm" && this.isHost) {
      victim.deaths++;
      if (killer && killer !== victim) {
        killer.kills++;
        this.scores[killer.team]++;
      }
      this.stateT = 0;
    }
  }

  // =============== actors & AI ===============
  /** toss a spent brass case out of the ejection port */
  private ejectShell(punch: number) {
    if (!this.shells.length) return;
    const sh = this.shells[this.shellIdx++ % this.shells.length];
    const eye = this.eyePos();
    const cy = Math.cos(this.yaw), sy = Math.sin(this.yaw);
    const rx = cy, rz = -sy, fx = -sy, fz = -cy;
    sh.mesh.position.set(eye.x + rx * 0.15 + fx * 0.3, eye.y - 0.11, eye.z + rz * 0.15 + fz * 0.3);
    sh.vel.set(rx * rand(1.1, 2.1) + fx * rand(-0.25, 0.25), 0, rz * rand(1.1, 2.1) + fz * rand(-0.25, 0.25));
    sh.vel.y = rand(1.1, 2.0) * Math.min(1.4, 0.75 + punch * 0.18);
    sh.spin.set(rand(-13, 13), rand(-13, 13), rand(-13, 13));
    sh.mesh.rotation.set(rand(0, 3), rand(0, 3), rand(0, 3));
    sh.life = 1.6;
    sh.mesh.visible = true;
  }

  private updateShells(dt: number) {
    for (const sh of this.shells) {
      if (sh.life <= 0) continue;
      sh.life -= dt;
      if (sh.life <= 0) {
        sh.mesh.visible = false;
        continue;
      }
      sh.vel.y -= 16 * dt;
      sh.mesh.position.addScaledVector(sh.vel, dt);
      sh.mesh.rotation.x += sh.spin.x * dt;
      sh.mesh.rotation.y += sh.spin.y * dt;
      sh.mesh.rotation.z += sh.spin.z * dt;
      if (sh.mesh.position.y < 0.02) {
        sh.mesh.position.y = 0.02;
        sh.vel.y = Math.abs(sh.vel.y) * 0.32;
        sh.vel.x *= 0.55;
        sh.vel.z *= 0.55;
        sh.spin.multiplyScalar(0.55);
      }
    }
  }

  private updateActor(a: Actor, dt: number) {
    const p = a.parts!;
    const an = a.anim;
    const prevX = a.pos.x, prevZ = a.pos.z;
    if (a.alive) {
      if (a.owned && a.ai) this.updateAI(a, dt);
      else {
        if (a.pos.distanceTo(a.target) > 6) a.pos.copy(a.target);
        else a.pos.lerp(a.target, Math.min(1, dt * 12));
      }
    } else {
      a.deadTime += dt;
      if (a.owned && this.cfg.mode === "dm" && this.phase === "live") {
        a.respawn -= dt;
        if (a.respawn <= 0) this.respawnLocal(a);
      }
    }

    /* ---- shadow LOD: the detailed body costs ~3x the triangles of the old
       blockout, so soldiers well outside the area anyone watches stop casting
       into the sun map. Close-up shading and shadows are untouched. ---- */
    if (p.group) {
      const camD = Math.hypot(a.pos.x - this.camera.position.x, a.pos.z - this.camera.position.z);
      const wantShadow = camD < 38;
      if (wantShadow !== a.shadowOn) {
        a.shadowOn = wantShadow;
        p.group.traverse((o) => {
          const mesh = o as THREE.Mesh;
          if (mesh.isMesh) mesh.castShadow = wantShadow;
        });
      }
    }

    /* ---- drive the animation state from what actually happened ---- */
    const planar = Math.hypot(a.pos.x - prevX, a.pos.z - prevZ) / Math.max(dt, 0.001);
    an.t += dt;
    an.speed = damp(an.speed, Math.min(planar, 9), 12, dt);
    an.run = damp(an.run, clamp01((an.speed - 2.6) / 2.8), 6, dt);
    // gait phase advances with distance, so the feet never skate on the floor
    an.gait += planar * dt * mixv(4.1, 2.45, an.run);
    const dyaw = shortAngle(an.prevYaw, a.yaw);
    an.prevYaw = a.yaw;
    an.turn = damp(an.turn, clamp((dyaw / Math.max(dt, 0.001)) * 0.22, -1, 1), 9, dt);
    an.crouch = damp(an.crouch, a.alive && a.ai && !a.ai.melee ? 0.12 : 0, 6, dt);
    const above = a.pos.y - floorHeight(a.pos, 0.3);
    an.air = damp(an.air, a.alive ? clamp01((above - 0.06) / 0.3) : 0, 9, dt);
    an.dead = a.alive ? damp(an.dead, 0, 9, dt) : Math.min(1, an.dead + dt * 2.3);
    an.flinch = Math.max(0, an.flinch - dt * 2.2);
    an.recoil = Math.max(0, an.recoil - dt * 6.5);
    if (a.lookAt && a.alive) {
      const dx = a.lookAt.x - a.pos.x;
      const dz = a.lookAt.z - a.pos.z;
      const dy = a.lookAt.y - (a.pos.y + 1.55 * a.scale);
      const want = Math.atan2(-dx, -dz);
      an.lookYaw = dampAngle(an.lookYaw, clamp(shortAngle(a.yaw, want), -0.8, 0.8), 7, dt);
      an.lookPitch = damp(an.lookPitch, clamp(Math.atan2(dy, Math.hypot(dx, dz)), -0.45, 0.45), 7, dt);
    } else {
      an.lookYaw = damp(an.lookYaw, 0, 4, dt);
      an.lookPitch = damp(an.lookPitch, 0, 4, dt);
    }

    /* ---- apply the pose ---- */
    const fall = smoothstep(an.dead);
    p.group.position.copy(a.pos);
    p.group.position.y += fall * 0.06;
    p.group.rotation.set(fall * (Math.PI / 2 - 0.06), a.yaw, 0, "YXZ");
    p.group.visible = a.alive || a.deadTime < 2.5;

    const pose = soldierPose({
      speed: an.speed, gait: an.gait, run: an.run, crouch: an.crouch, air: an.air,
      t: an.t, flinch: an.flinch, recoil: an.recoil, dead: an.dead,
      lookYaw: an.lookYaw, lookPitch: an.lookPitch, turn: an.turn,
    });
    p.hip.position.y = HIP_Y + pose.hipY;
    p.legL.position.y = LEG_Y + pose.legY;
    p.legR.position.y = LEG_Y + pose.legY;
    p.hip.rotation.set(pose.hipPitch, pose.hipYaw, pose.hipRoll);
    p.spine.rotation.set(pose.spinePitch, pose.spineYaw, pose.spineRoll);
    p.head.rotation.set(pose.headPitch, pose.headYaw, pose.headRoll);
    p.legL.rotation.set(pose.thighL, 0, -pose.spreadL);
    p.legR.rotation.set(pose.thighR, 0, pose.spreadR);
    p.kneeL.rotation.x = pose.kneeL;
    p.kneeR.rotation.x = pose.kneeR;
    p.gunHolder.position.z = -0.45 + pose.gunZ;
    p.gunHolder.rotation.set(pose.gunPitch, pose.gunYaw, pose.gunRoll);
    p.setWeapon(a.weapon);
  }

  private updateAI(a: Actor, dt: number) {
    const ai = a.ai!;
    let target: Actor | null = null;
    let dist = Infinity;
    for (const o of this.actors.values()) {
      if (o.team === a.team || !o.alive) continue;
      const d = Math.hypot(o.pos.x - a.pos.x, o.pos.z - a.pos.z);
      if (d < dist) { dist = d; target = o; }
    }
    if (!target || this.phase === "end" || this.phase === "over") {
      a.lookAt = null;
      return;
    }
    const eye = new THREE.Vector3(a.pos.x, a.pos.y + 1.55 * a.scale, a.pos.z);
    const to = new THREE.Vector3(target.pos.x, target.pos.y + (target === this.me ? this.eye - 0.2 : 1.35), target.pos.z).sub(eye);
    const d3 = to.length();
    to.normalize();
    const los = rayMap(eye, to, d3) === Infinity && d3 < ai.range + 5;
    let mx = 0, mz = 0;
    const face = (x: number, z: number) => {
      const want = Math.atan2(-x, -z);
      const diff = Math.atan2(Math.sin(want - a.yaw), Math.cos(want - a.yaw));
      a.yaw += diff * Math.min(1, dt * 9);
    };
    const dx = target.pos.x - a.pos.x, dz = target.pos.z - a.pos.z;

    // keep a live aim point so the head tracks what the bot is shooting at
    if (!a.lookAt) a.lookAt = new THREE.Vector3();
    a.lookAt.set(target.pos.x, target.pos.y + (target === this.me ? this.eye - 0.25 : 1.3), target.pos.z);

    if (los && (!ai.melee || dist < 6)) {
      ai.react += dt;
      face(dx, dz);
      ai.strafeT -= dt;
      if (ai.strafeT <= 0) {
        ai.strafeT = rand(0.6, 1.8);
        ai.strafe = [-1, 0, 1][Math.floor(Math.random() * 3)];
      }
      const n = 1 / (dist || 1);
      if (ai.melee) {
        if (dist > 1.3) { mx = dx * n; mz = dz * n; }
      } else {
        const want = dist > ai.range * 0.45 ? 1 : dist < 5 ? -0.7 : 0;
        mx = dx * n * want - dz * n * ai.strafe * 0.6;
        mz = dz * n * want + dx * n * ai.strafe * 0.6;
      }
      ai.fire -= dt;
      if (ai.fire <= 0 && ai.react > 0.45) {
        if (ai.melee) {
          if (dist < 1.9 && Math.abs(target.pos.y - a.pos.y) < 1.6) {
            ai.fire = ai.fireRate;
            a.anim.recoil = 1;
            this.damageActor(target, ai.damage, a.id, "knife", false);
          }
        } else {
          const sniper = WEAPONS[a.weapon].cat === "sniper";
          a.anim.recoil = 1;
          ai.fire = ai.fireRate * rand(0.8, 1.5) + (Math.random() < 0.12 ? 0.7 : 0);
          const moving = target === this.me ? clamp(this.vel.length() / 6, 0, 1) : 0.4;
          const chance = ai.accuracy * clamp(1.15 - dist / (sniper ? 150 : 55), 0.2, 1) * (1 - moving * 0.35);
          const hit = Math.random() < chance;
          const end = eye.clone().addScaledVector(to, d3);
          if (!hit) end.add(new THREE.Vector3(rand(-1.2, 1.2), rand(-0.6, 0.9), rand(-1.2, 1.2)));
          const muzzle = eye.clone().addScaledVector(to, 0.8);
          muzzle.y -= 0.25;
          this.tracer(muzzle, end);
          sound.shot(WEAPONS[a.weapon].cat, a.pos.distanceTo(this.me.pos));
          this.netShot(a.weapon, muzzle, end);
          if (hit) {
            const head = Math.random() < 0.08;
            this.damageActor(target, ai.damage * (head ? 2 : 1), a.id, a.weapon, head);
          }
        }
      }
    } else {
      ai.react = Math.max(0, ai.react - dt);
      ai.repath -= dt;
      if (ai.repath <= 0) {
        ai.repath = rand(0.7, 1.3);
        ai.path = findPath(a.pos.x, a.pos.z, target.pos.x, target.pos.z);
      }
      while (ai.path.length && Math.hypot(ai.path[0][0] - a.pos.x, ai.path[0][1] - a.pos.z) < 0.45) ai.path.shift();
      const next = ai.path[0] ?? [target.pos.x, target.pos.z];
      const nx = next[0] - a.pos.x, nz = next[1] - a.pos.z;
      const l = Math.hypot(nx, nz) || 1;
      if (dist > 1.2) { mx = nx / l; mz = nz / l; }
      face(mx, mz);
    }
    // keep bots apart
    for (const o of this.actors.values()) {
      if (o === a || !o.alive) continue;
      const ox = a.pos.x - o.pos.x, oz = a.pos.z - o.pos.z;
      const d = Math.hypot(ox, oz);
      if (d < 0.8 && d > 0.01) { mx += (ox / d) * 0.6; mz += (oz / d) * 0.6; }
    }
    if (mx || mz) moveBody(a.pos, mx * ai.speed * dt, mz * ai.speed * dt, 0.35, 1.7);
    a.pos.y = floorHeight(a.pos, 0.3);
  }

  // =============== survival ===============
  private spawnEnemy() {
    const w = this.wave;
    const roll = Math.random();
    let type: "runner" | "gunner" | "rifle" | "heavy" | "sniper" = "gunner";
    if (roll < 0.25) type = "runner";
    else if (w >= 7 && roll < 0.33) type = "sniper";
    else if (w >= 4 && roll < 0.47) type = "heavy";
    else if (w >= 3 && roll < 0.75) type = "rifle";
    const T = {
      runner: { hp: 60, speed: 4.8, dmg: 16, acc: 1, rate: 0.9, range: 30, weapon: "knife", color: 0x7f1d1d, scale: 1, name: "مهاجم" },
      gunner: { hp: 75, speed: 3.1, dmg: 7, acc: 0.34, rate: 0.75, range: 35, weapon: "glock", color: 0x57534e, scale: 1, name: "سرباز" },
      rifle: { hp: 100, speed: 3.0, dmg: 9, acc: 0.38, rate: 0.4, range: 45, weapon: "ak47", color: 0x3f4f2a, scale: 1, name: "تکاور" },
      heavy: { hp: 260, speed: 2.1, dmg: 7, acc: 0.34, rate: 0.16, range: 35, weapon: "p90", color: 0x1f2937, scale: 1.2, name: "زره‌پوش" },
      sniper: { hp: 80, speed: 2.6, dmg: 35, acc: 0.6, rate: 2.6, range: 70, weapon: "awp", color: 0x4c1d95, scale: 1, name: "تک‌تیرانداز" },
    }[type];
    const far = ENEMY_SPAWNS.filter(([x, z]) => Math.hypot(x - this.me.pos.x, z - this.me.pos.z) > 22);
    const list = far.length ? far : ENEMY_SPAWNS;
    const [x, z] = list[Math.floor(Math.random() * list.length)];
    const id = "e" + this.enemySeq++;
    /* survival enemies use the infinite-mode variant */
    const parts = makeSoldier(T.color, undefined, T.scale, "infinite");
    parts.setWeapon(T.weapon);
    this.scene.add(parts.group);
    const hp = Math.round(T.hp * (1 + 0.14 * (w - 1)));
    const pos = new THREE.Vector3(x + rand(-1, 1), 0, z + rand(-1, 1));
    this.actors.set(id, {
      id, name: T.name, team: 1, bot: true, owned: true, pos, target: pos.clone(), yaw: 0, hp, maxHp: hp, alive: true,
      weapon: T.weapon, scale: T.scale, parts, kills: 0, deaths: 0, walk: 0, respawn: 0, deadTime: 0,
      anim: newAnim(), lookAt: null,
      ai: this.newAI(
        T.speed * Math.min(1.35, 1 + 0.025 * (w - 1)), T.dmg * (1 + 0.09 * (w - 1)),
        Math.min(0.75, T.acc + 0.02 * (w - 1)), T.rate, T.range, type === "runner",
      ),
    });
  }

  private aliveEnemies() {
    let n = 0;
    for (const a of this.actors.values()) if (a !== this.me && a.alive) n++;
    return n;
  }

  private updateSurvival(dt: number) {
    if (this.phase === "over") return;
    if (!this.me.alive) {
      this.phase = "over";
      this.setOverlay("over");
      return;
    }
    for (const [id, a] of this.actors)
      if (a !== this.me && !a.alive && a.deadTime > 2.5) {
        this.scene.remove(a.parts!.group);
        this.actors.delete(id);
      }
    if (this.phase === "rest") {
      this.restLeft -= dt;
      if (this.restLeft <= 0) {
        this.wave++;
        this.phase = "live";
        this.queue = 3 + this.wave * 2;
        this.spawnT = 0.5;
        const reward = waveMoney(this.wave);
        this.money += reward;
        sound.wave();
        this.showBanner(`موج ${this.wave}`, `+$${reward} دریافت کردید — ${this.queue} دشمن`);
        if (this.overlay === "shop") this.resume();
      }
      return;
    }
    this.spawnT -= dt;
    const alive = this.aliveEnemies();
    if (this.queue > 0 && this.spawnT <= 0 && alive < Math.min(4 + this.wave, 16)) {
      this.spawnT = Math.max(0.35, 1.3 - this.wave * 0.08);
      this.queue--;
      this.spawnEnemy();
    } else if (this.queue === 0 && alive === 0) {
      this.phase = "rest";
      this.restLeft = REST_TIME;
      this.me.hp = Math.min(100, this.me.hp + 20);
      this.showBanner(`موج ${this.wave} پاک‌سازی شد!`, "۱۰ ثانیه استراحت — فروشگاه باز است (+۲۰ جان)");
    }
  }

  // =============== team deathmatch ===============
  private updateDm(dt: number) {
    if (this.isHost && this.phase !== "over") {
      const target = this.cfg.options.killTarget;
      if (this.phase === "live") {
        this.timeLeft -= dt;
        if (this.scores[0] >= target || this.scores[1] >= target || this.timeLeft <= 0) {
          this.winner = this.scores[0] === this.scores[1] ? -1 : this.scores[0] > this.scores[1] ? 0 : 1;
          if (this.winner >= 0) this.wins[this.winner]++;
          this.phase = "end";
          this.endTimer = 6;
          this.stateT = 0;
        }
      } else if (this.phase === "end") {
        this.endTimer -= dt;
        if (this.endTimer <= 0) {
          if (Math.max(...this.wins) >= this.cfg.options.roundsToWin) this.phase = "over";
          else {
            this.phase = "live";
            this.round++;
            this.scores = [0, 0];
            this.timeLeft = DM_ROUND_TIME;
          }
          this.stateT = 0;
        }
      }
    }
    this.syncPhase();
  }

  /** react to phase transitions (runs on every client) */
  private syncPhase() {
    const key = this.phase + this.round;
    if (key === this.phaseKey) return;
    const first = this.phaseKey === "";
    this.phaseKey = key;
    if (first) return;
    if (this.phase === "end") {
      const won = this.winner === this.me.team;
      if (won) this.money += DM_ROUND_MONEY;
      this.showBanner(
        this.winner < 0 ? "دست مساوی شد" : `تیم ${this.teamName(this.winner)} دست را برد!`,
        won ? `+$${DM_ROUND_MONEY} پاداش تیم برنده` : "دست بعدی به زودی...",
      );
      if (won) sound.wave();
    } else if (this.phase === "live") {
      this.respawnLocal(this.me);
      for (const a of this.actors.values()) if (a !== this.me && a.owned) this.respawnLocal(a);
      this.showBanner(`دست ${this.round}`, "شروع شد!");
    } else if (this.phase === "over") {
      this.setOverlay("over");
    }
  }

  private rosterList(): RosterEntry[] {
    return [...this.actors.values()].map((a) => ({ id: a.id, name: a.name, team: a.team, bot: a.bot, kills: a.kills, deaths: a.deaths }));
  }

  private removeActor(id: string) {
    const a = this.actors.get(id);
    if (!a || a === this.me) return;
    if (a.parts) this.scene.remove(a.parts.group);
    this.actors.delete(id);
  }

  // =============== network ===============
  private updateNet(dt: number) {
    const net = this.cfg.net;
    if (!net) return;
    this.netT -= dt;
    if (this.netT <= 0) {
      this.netT = 0.05;
      const list = [...this.actors.values()]
        .filter((a) => a.owned)
        .map((a) => ({ id: a.id, p: [r2(a.pos.x), r2(a.pos.y), r2(a.pos.z)], yaw: r2(a.yaw), w: a.weapon, hp: Math.round(a.hp), alive: a.alive }));
      net.send({ t: "snap", list });
    }
    if (this.isHost) {
      this.stateT -= dt;
      if (this.stateT <= 0) {
        this.stateT = 0.4;
        net.send({
          t: "state", phase: this.phase, round: this.round, timeLeft: this.timeLeft, scores: this.scores,
          wins: this.wins, winner: this.winner, roster: this.rosterList(),
        });
      }
    }
  }

  private onNet(m: Msg) {
    switch (m.t) {
      case "snap":
        for (const s of m.list) {
          const a = this.actors.get(s.id);
          if (!a || a.owned) continue;
          a.target.fromArray(s.p);
          if (!a.alive && s.alive) { a.pos.copy(a.target); a.deadTime = 0; }
          if (a.alive && !s.alive) a.deadTime = 0;
          a.alive = s.alive;
          a.yaw = s.yaw;
          a.weapon = s.w;
          a.hp = s.hp;
        }
        break;
      case "shot": {
        const a = new THREE.Vector3().fromArray(m.a);
        this.tracer(a, new THREE.Vector3().fromArray(m.b));
        sound.shot(WEAPONS[m.w]?.cat ?? "pistol", a.distanceTo(this.me.pos));
        break;
      }
      case "nade":
        this.spawnGrenade(new THREE.Vector3().fromArray(m.p), new THREE.Vector3().fromArray(m.v), false);
        break;
      case "dmg": {
        const a = this.actors.get(m.target);
        if (a?.owned) this.damageActor(a, m.amount, m.attacker, m.weapon, m.head);
        break;
      }
      case "died": {
        const v = this.actors.get(m.victim);
        if (v && !v.owned) {
          v.alive = false;
          v.deadTime = 0;
          this.processDeath(v, m.killer, m.weapon, m.head);
        }
        break;
      }
      case "state": {
        if (this.isHost || m.from !== this.cfg.net?.hostId) break;
        this.phase = m.phase;
        this.round = m.round;
        this.timeLeft = m.timeLeft;
        this.scores = m.scores;
        this.wins = m.wins;
        this.winner = m.winner;
        const ids = new Set<string>();
        for (const r of m.roster as RosterEntry[]) {
          ids.add(r.id);
          const a = this.actors.get(r.id) ?? this.createActor(r, false);
          a.kills = r.kills ?? 0;
          a.deaths = r.deaths ?? 0;
        }
        for (const id of [...this.actors.keys()]) if (!ids.has(id)) this.removeActor(id);
        break;
      }
      case "hello": {
        // late joiner
        if (!this.isHost || this.actors.has(m.from!)) break;
        const count = [0, 0];
        for (const a of this.actors.values()) count[a.team]++;
        const entry = { id: m.from!, name: String(m.name).slice(0, 16), team: count[0] <= count[1] ? 0 : 1 };
        this.createActor(entry, false);
        this.cfg.net!.send({ t: "start", to: m.from, options: this.cfg.options, roster: this.rosterList() });
        this.stateT = 0;
        break;
      }
      case "left":
        this.removeActor(m.from!);
        this.stateT = 0;
        break;
      case "hostLeft":
        this.onExit("میزبان بازی را ترک کرد");
        break;
    }
  }

  // =============== grenades & fx ===============
  private throwGrenade() {
    if (this.grenades <= 0) {
      this.toastMsg("نارنجک ندارید");
      return;
    }
    this.grenades--;
    const dir = this.lookDir();
    const p = this.eyePos().addScaledVector(dir, 0.3);
    const v = dir.multiplyScalar(17);
    v.y += 3;
    this.spawnGrenade(p, v, true);
    this.cfg.net?.send({ t: "nade", p: p.toArray(), v: v.toArray() });
  }

  private spawnGrenade(p: THREE.Vector3, v: THREE.Vector3, mine: boolean) {
    const mesh = makeGrenade();
    mesh.position.copy(p);
    this.scene.add(mesh);
    this.grenadeList.push({ mesh, vel: v, time: 1.8, mine });
  }

  private updateGrenades(dt: number) {
    const inside = (p: THREE.Vector3) =>
      p.y < 0.12 || BOXES.some((o) => p.y < o.h && Math.abs(p.x - o.x) < o.w / 2 && Math.abs(p.z - o.z) < o.d / 2);
    for (let i = this.grenadeList.length - 1; i >= 0; i--) {
      const g = this.grenadeList[i];
      g.time -= dt;
      g.vel.y -= 16 * dt;
      for (const axis of ["x", "y", "z"] as const) {
        const prev = g.mesh.position[axis];
        g.mesh.position[axis] += g.vel[axis] * dt;
        if (inside(g.mesh.position)) {
          g.mesh.position[axis] = prev;
          g.vel[axis] *= -0.45;
          if (axis === "y") { g.vel.x *= 0.75; g.vel.z *= 0.75; }
        }
      }
      if (g.time <= 0) {
        this.explode(g.mesh.position.clone(), g.mine);
        this.scene.remove(g.mesh);
        this.grenadeList.splice(i, 1);
      }
    }
  }

  private explode(p: THREE.Vector3, mine: boolean) {
    const dist = p.distanceTo(this.me.pos);
    sound.explosion(dist);
    // distance attenuated blast shake: felt, never disorienting
    if (dist < 18) this.shake = Math.min(1, Math.max(this.shake, clamp01(1 - dist / 18) * 0.85));

    // fireball core
    const fire = new THREE.Sprite(new THREE.SpriteMaterial({
      map: softCircleTex(), color: 0xffb347, transparent: true, opacity: 0.95,
      blending: THREE.AdditiveBlending, depthWrite: false,
    }));
    fire.position.copy(p);
    fire.scale.setScalar(1.2);
    this.scene.add(fire);
    this.fx.push({ objs: [fire], mat: fire.material, life: 0.34, max: 0.34, vels: null, grow: 8, maxOpacity: 0.95 });

    this.spawnSparks(p, 0xffa326, 34, 10);
    this.smoke.spawn(p, {
      count: 18, size: [0.5, 2.9], life: [1.6, 3.4], spread: 0.9, rise: 1.1, speed: 2.4, tint: 0.62,
    });
    this.addScorch(p);

    if (!mine) return;
    const src = p.clone();
    src.y += 0.4;
    for (const a of this.actors.values()) {
      if (!a.alive || (a.team === this.me.team && a !== this.me)) continue;
      const to = new THREE.Vector3(a.pos.x, a.pos.y + 1, a.pos.z).sub(src);
      const d = to.length();
      if (d > 7 || rayMap(src, to.normalize(), d) < Infinity) continue;
      const dmg = 150 * (1 - d / 8);
      if (a === this.me) this.damageActor(a, dmg * 0.4, this.me.id, "grenade", false);
      else this.hitActor(a, dmg, false, "grenade");
    }
  }

  private tracer(a: THREE.Vector3, b: THREE.Vector3) {
    const geo = new THREE.BufferGeometry().setFromPoints([a, b]);
    const mat = new THREE.LineBasicMaterial({
      color: 0xfff0b8, transparent: true, opacity: 0.8,
      blending: THREE.AdditiveBlending, depthWrite: false,
    });
    const line = new THREE.Line(geo, mat);
    this.scene.add(line);
    this.fx.push({ objs: [line], mat, life: 0.06, max: 0.06, vels: null });
  }

  /** impact sparks: pooled, additive and HDR so hot fragments bloom */
  private spawnSparks(p: THREE.Vector3, color: number, n: number, power = 3) {
    const blood = color === 0xb91c1c;
    this.sparks.spawn(p, n, {
      color,
      speed: power * (blood ? 0.7 : 1),
      heat: blood ? 1.15 : 2.6,
      size: [0.012, 0.032],
      life: blood ? [0.2, 0.45] : [0.26, 0.62],
      up: blood ? 0.05 : 0.4,
      gravity: blood ? 4.5 : 9.5,
    });
  }

  private addImpact(p: THREE.Vector3) {
    const n = nearestSurfaceNormal(p);
    const m = this.impacts[this.impactIdx++ % this.impacts.length];
    m.visible = true;
    m.position.copy(p).addScaledVector(n, 0.015);
    m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), n);
    m.scale.setScalar(0.17 + Math.random() * 0.09);
    // surface dust kicked off the wall, biased along the normal
    this.smoke.spawnImpact(p, n);
  }

  private addScorch(p: THREE.Vector3) {
    const m = this.scorches[this.scorchIdx++ % this.scorches.length];
    m.visible = true;
    m.position.set(p.x, 0.022, p.z);
    m.rotation.set(-Math.PI / 2, 0, Math.random() * 6);
    m.scale.setScalar(1.9 + Math.random() * 1.3);
  }

  private updateFx(dt: number) {
    for (let i = this.fx.length - 1; i >= 0; i--) {
      const f = this.fx[i];
      f.life -= dt;
      const k = Math.max(0, f.life / f.max);
      if (f.mat) f.mat.opacity = (f.maxOpacity ?? 1) * k;
      for (let j = 0; j < f.objs.length; j++) {
        const o = f.objs[j];
        const v = f.vels?.[j];
        if (v) {
          v.y -= (f.gravity ?? 9) * dt;
          o.position.addScaledVector(v, dt);
        }
        if (f.grow) o.scale.setScalar(o.scale.x + f.grow * dt);
      }
      if (f.life <= 0) {
        for (const o of f.objs) {
          this.scene.remove(o);
          if (o instanceof THREE.Line) o.geometry.dispose();
        }
        f.mat?.dispose();
        this.fx.splice(i, 1);
      }
    }
  }

  // =============== render & HUD ===============
  private render() {
    const w = WEAPONS[this.weaponId];
    // sprinting opens the lens a little: reads as speed without touching aim
    const sprint = clamp01((this.vel.length() - 4.2) / 1.8) * 3.4;
    // aiming narrows the lens to this weapon's sight FOV; both are blended, so
    // the transition is a smooth zoom instead of a snap
    const hipFov = this.settings.fov + sprint;
    const fov = w.adsFov > 0 ? THREE.MathUtils.lerp(hipFov, w.adsFov, this.adsAmt) : hipFov;
    if (Math.abs(this.camera.fov - fov) > 0.01) {
      this.camera.fov = damp(this.camera.fov, fov, 13, this.dt);
      this.camera.updateProjectionMatrix();
    }

    /* ---- camera: bob, weight, landing and strafe roll ---- */
    const eye = this.eyePos();
    const bob = this.bobAmt;
    const bobY = (0.5 - 0.5 * Math.cos(this.bob * 2)) * 0.026 * bob;
    const bobX = Math.cos(this.bob) * 0.016 * bob;
    const land = this.landSpring.value;
    const cy = Math.cos(this.yaw), sy = Math.sin(this.yaw);
    const lateral = this.vel.x * cy - this.vel.y * sy;
    const targetRoll = Math.sin(this.bob) * 0.008 * bob - lateral * 0.0075;
    this.camRoll = damp(this.camRoll, targetRoll, 9, this.dt);
    this.camera.position.set(
      eye.x + cy * bobX,
      eye.y + bobY - land * 0.08,
      eye.z - sy * bobX,
    );
    // shake: a fast, tiny oscillation layered under the player's own aim so it
    // never fights input and never exceeds a degree or so
    const sh = this.shake * this.shake;
    const st = this.time * 47;
    if (sh > 0.0001) {
      this.camera.position.x += Math.cos(st * 3.1) * 0.013 * sh;
      this.camera.position.y += Math.sin(st * 2.7) * 0.013 * sh;
    }
    this.camera.rotation.set(
      this.pitch + this.kick + land * 0.028 + (sh > 0.0001 ? Math.sin(st * 1.7) * 0.017 * sh : 0),
      this.yaw + (sh > 0.0001 ? Math.cos(st * 2.3) * 0.017 * sh : 0),
      (this.me.alive ? this.camRoll : 0.5) + (sh > 0.0001 ? Math.sin(st * 1.3) * 0.022 * sh : 0),
      "YXZ",
    );

    /* ---- first person weapon ---- */
    const scoped = this.me.alive && w.cat === "sniper" && this.adsAmt > 0.6;
    this.vm.visible = this.me.alive && !scoped;
    const speed = this.vel.length();
    const pose = viewPose({
      t: this.time,
      gait: this.bob,
      move: this.bobAmt,
      run: clamp01((speed - 3.4) / 2.4),
      ads: this.adsAmt,
      reload: this.reloadAmt,
      draw: this.drawAmt,
      recoil: this.recoilSpring.value,
      swayX: this.swayX,
      swayY: this.swayY,
      land,
      swing: this.swing,
      knife: w.cat === "knife",
      crouch: this.crouchAmt,
      air: this.airAmt,
      sniper: w.cat === "sniper",
      aim: this.adsPose,
    });
    this.vm.position.set(pose.px, pose.py, pose.pz);
    this.vm.rotation.set(pose.rx, pose.ry, pose.rz);

    // magazine swap + support hand follow-through during a reload
    const rl = this.reloadAmt;
    if (this.vmMag) {
      if (rl > 0.02 && rl < 0.94) {
        const out = clamp01((rl - 0.04) / 0.3);   // old magazine drops clear
        const back = clamp01((rl - 0.48) / 0.34); // fresh one rises into the well
        const drop = rl < 0.48 ? out : 1 - back;
        this.vmMag.visible = true;
        this.vmMag.position.set(0.004, -0.11 - drop * 0.24, -0.15);
        this.vmMag.rotation.set(0.18 - drop * 0.55, 0, drop * 0.25);
      } else this.vmMag.visible = false;
    }
    if (this.vmSupport) {
      const dip = rl > 0.04 && rl < 0.94 ? (rl < 0.48 ? clamp01((rl - 0.04) / 0.3) : 1 - clamp01((rl - 0.48) / 0.34)) : 0;
      this.vmSupport.position.set(
        this.vmSupportBase.x - dip * 0.012,
        this.vmSupportBase.y - dip * 0.12,
        this.vmSupportBase.z + dip * 0.03,
      );
      this.vmSupport.rotation.set(0.3 + dip * 0.45, -0.5 + dip * 0.2, dip * 0.2);
    }

    /* ---- atmosphere: sky, air and the particle layer ---- */
    this.updateAtmosphere();

    if (this.postActive && this.post && !this.post.failed) {
      this.postActive = this.post.render(this.dt);
    }
    if (!this.postActive) {
      this.renderer.setRenderTarget(null);
      this.renderer.clear();
      this.renderer.render(this.scene, this.camera);
      this.renderer.clearDepth();
      this.renderer.render(this.vmScene, this.vmCamera);
    }
  }

  /**
   * Per frame atmosphere step: move the sky dome with the camera, advect the
   * particle fields with the wind and hand the live weather to the pipeline.
   */
  private updateAtmosphere() {
    const look = this.atmo.look;
    const cam = this.camera.position;
    const t = this.time;

    this.dome?.update(t, {
      haze: look.haze,
      cloud: look.cloud,
      sunI: look.sunI,
      zenith: look.zenith,
      horizon: look.horizon,
      ground: look.ground,
      sunColor: look.sunColor,
      detail: this.settings.quality === "low" ? 0 : 1,
    }, this.camera);

    // the gun is lit by the same sky as the world; keep the two in step
    this.vmScene.environmentIntensity = 0.85 * look.env;

    const buf = this.renderer.getDrawingBufferSize(SIZE_TMP);
    const projScale = 0.5 * buf.y * this.camera.projectionMatrix.elements[5];

    // wind in metres/second, shared by every particle layer
    const strength = 0.8 + wind.gust * 1.15;
    WIND_TMP.copy(wind.dir).multiplyScalar(strength);

    this.dust?.update({
      time: t,
      camPos: cam,
      wind: WIND_TMP,
      sunDir: SUN_DIR,
      projScale,
      density: 0.3 + look.dust * 0.7,
      alpha: 0.42 + 0.16 * look.haze,
    });

    if (this.mist) {
      MIST_TMP.copy(WIND_TMP).multiplyScalar(0.4);
      this.mist.update({ time: t, camPos: cam, wind: MIST_TMP, alpha: 0.035 + 0.045 * look.haze });
    }
    if (this.debris) {
      DEBRIS_TMP.copy(WIND_TMP).multiplyScalar(1.25);
      this.debris.update({ time: t, camPos: cam, wind: DEBRIS_TMP });
    }
    SMOKE_TMP.copy(WIND_TMP).multiplyScalar(0.5);
    this.smoke.update(this.dt, SMOKE_TMP, projScale, 0.66);
    this.sparks.update(this.dt, projScale);

    if (this.post) {
      // depth of field focuses on whatever the crosshair is pointing at, and a
      // scoped shot stays crisp so the optics never cost clarity
      if ((this.focusTick = (this.focusTick + 1) % 3) === 0) {
        const hit = rayMap(this.eyePos(), this.lookDir(), 90);
        // never focus closer than 10 m: a wall right in front of the player must
        // not throw the whole street out of focus
        this.focusDist = Number.isFinite(hit) ? Math.min(Math.max(hit, 10), 90) : 55;
      }
      this.post.setFocus(this.focusDist, this.adsAmt > 0.6 && WEAPONS[this.weaponId].cat === "sniper" ? 0.3 : 1 + this.adsAmt * 0.35);
      this.post.setFeedback({
        flash: Math.min(1, this.flashFx),
        impact: this.damageT > 0 ? clamp01(this.damageT / 0.5) : 0,
      });
    }

    this.post?.setLook({
      fogColor: look.fogColor,
      sunHaze: look.sunHaze,
      sunDir: SUN_DIR,
      air: look.air,
      airNear: Math.max(18, look.fogNear * 0.45),
      airFar: look.fogFar * 0.95,
      heightFalloff: 0.055 * (1 - look.haze * 0.45),
      ray: look.ray,
      sat: look.sat,
      tint: look.tint,
      vignette: look.vignette,
      contrast: look.contrast,
    });
  }

  /** build the ambient particle layers for a quality tier */
  private setupParticles(q: string) {
    if (this.particleTier === q) return;
    this.particleTier = q;
    if (this.dust) {
      this.scene.remove(this.dust.points);
      this.dust.dispose();
      this.dust = null;
    }
    if (this.mist) {
      this.scene.remove(this.mist.mesh);
      this.mist.dispose();
      this.mist = null;
    }
    if (this.debris) {
      this.scene.remove(this.debris.mesh);
      this.debris.dispose();
      this.debris = null;
    }

    const cfg = {
      low: { dust: 240, mist: 12, debris: 10 },
      medium: { dust: 620, mist: 20, debris: 20 },
      high: { dust: 1100, mist: 28, debris: 32 },
      ultra: { dust: 1600, mist: 38, debris: 44 },
    }[q] ?? { dust: 1100, mist: 28, debris: 32 };

    this.dust = new AirDust(cfg.dust, 26);
    this.mist = new BillboardField({
      count: cfg.mist, box: 62, ySpan: 3.2, minSize: 3.4, maxSize: 8.5,
      color: 0xd6ccb6, alpha: 0.05, shape: 0,
    });
    this.debris = new BillboardField({
      count: cfg.debris, box: 34, ySpan: 7.5, minSize: 0.05, maxSize: 0.13,
      color: 0xd8c8a0, alpha: 0.6, aspect: 0.45, flutter: 1, shape: 1,
    });
    this.scene.add(this.dust.points);
    this.scene.add(this.mist.mesh);
    this.scene.add(this.debris.mesh);
  }

  private showBanner(title: string, sub: string) {
    this.banner = { title, sub, until: this.time + 3.5 };
  }
  private toastMsg(text: string) {
    this.toast = { text, until: this.time + 1.8 };
  }

  private emit() {
    this.feed = this.feed.filter((f) => f.until > this.time);
    const dots: Hud["radar"]["dots"] = [];
    const eye = this.eyePos();
    for (const a of this.actors.values()) {
      if (a === this.me || !a.alive) continue;
      const enemy = a.team !== this.me.team;
      if (enemy && this.cfg.mode === "dm") {
        const to = new THREE.Vector3(a.pos.x, a.pos.y + 1.4, a.pos.z).sub(eye);
        const d = to.length();
        if (rayMap(eye, to.normalize(), d) < Infinity) continue;
      }
      dots.push({ x: a.pos.x / HALF, z: a.pos.z / HALF, enemy });
    }
    const id = this.weaponId;
    this.onHud({
      overlay: this.overlay, mode: this.cfg.mode, hp: Math.ceil(this.me.hp), armor: Math.ceil(this.armor), helmet: this.helmet,
      boots: this.boots, money: this.money, grenades: this.grenades, current: this.current, slots: { ...this.slots },
      owned: [...this.owned], levels: { ...this.levels }, ammo: JSON.parse(JSON.stringify(this.ammo)),
      reloading: Math.max(0, this.reloading), alive: this.me.alive, respawnIn: Math.max(0, this.me.respawn),
      scoped: this.me.alive && WEAPONS[id].cat === "sniper" && this.adsAmt > 0.6,
      zoomed: this.adsAmt > 0.5, ads: this.adsAmt, phase: this.phase, wave: this.wave,
      restLeft: Math.max(0, this.restLeft), enemiesLeft: this.queue + (this.cfg.mode === "survival" ? this.aliveEnemies() : 0),
      kills: this.totalKills, scores: [...this.scores], wins: [...this.wins], round: this.round,
      timeLeft: Math.max(0, this.timeLeft), winner: this.winner, team: this.me.team, options: this.cfg.options,
      canShop: this.canShop(), feed: [...this.feed], banner: this.banner && this.banner.until > this.time ? this.banner : null,
      toast: this.toast.until > this.time ? this.toast.text : "", hitmarker: this.hitT, headshot: this.headshot,
      damage: this.damageT, fps: Math.round(this.fps), showScores: this.is("scoreboard"),
      roster: this.cfg.mode === "dm" ? this.rosterList() : [], myId: this.me.id, fallbackMouse: this.fallback,
      radar: { x: this.me.pos.x / HALF, z: this.me.pos.z / HALF, yaw: this.yaw, dots },
    });
  }

  dispose() {
    cancelAnimationFrame(this.raf);
    this.releaseLock();
    this.cleanup.forEach((f) => f());
    this.post?.dispose();
    this.post = null;
    this.skyEnv?.dispose();
    this.dome?.dispose();
    this.dome = null;
    this.dust?.dispose();
    this.mist?.dispose();
    this.debris?.dispose();
    this.smoke?.dispose();
    this.sparks?.dispose();
    this.scene.traverse((o) => {
      const m = o as THREE.Mesh;
      m.geometry?.dispose?.();
    });
    this.renderer.dispose();
    this.renderer.forceContextLoss();
    this.renderer.domElement.remove();
  }
}
