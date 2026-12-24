import {
  BulletEvent,
  DoorState,
  EmoteEvent,
  GameSettings,
  MapData,
  PlayerPrivate,
  PlayerPublic,
  PositionSample,
  Rect,
  Role,
  StationLockState,
} from './types';
import { GAME_MAP, getRoomAt } from './mapData';
import { moveWithCollision } from './collision';
import { InterpolationBuffer } from './interpolation';
import { deriveDoorStatus, findNearestDoor } from './doors';
import { InputController } from './input';
import { GameRenderer, Particle, RenderPlayer } from './renderer';

export interface HudTelemetry {
  roomName: string;
  nearestDoorId: string | null;
  nearestDoorLabel: string | null;
  nearestDoorState: 'locked' | 'open' | 'warning' | 'holding' | null;
  nearestStationId: string | null;
  nearestStationLabel: string | null;
  nearestStationBusy: boolean;
  fps: number;
  lowFpsSuggested: boolean;
  x: number;
  y: number;
}

export interface GameLoopCallbacks {
  getServerNow: () => number;
  emitPosition: (sample: PositionSample) => void;
  onInteract: (target: { type: 'door'; doorId: string } | { type: 'station'; stationId: string; label: string }) => void;
  onSkill: (aimAngle: number) => void;
  onCancel: () => void;
  onHudUpdate: (hud: HudTelemetry) => void;
  onVisibilityReconnect?: () => Promise<Record<string, PositionSample> | null>;
}

const FIXED_DT = 1 / 60;
const MAX_FRAME_DT = 0.05; // Clamp dt max 50ms
const NET_EMIT_INTERVAL_MS = 66; // ~15 Hz

export class GameLoopEngine {
  private map: MapData = GAME_MAP;
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private renderer = new GameRenderer();
  private input = new InputController();
  private interp = new InterpolationBuffer();
  private callbacks: GameLoopCallbacks;

  private rafId: number | null = null;
  private running = false;
  private lastFrameMs = 0;
  private accumulator = 0;

  // Mutable world state (NEVER React state!)
  private localUid = '';
  private isSpectatorAdmin = false;
  private frozen = false;
  private modalOpen = false;
  private liteMode = false;
  private lowFpsCounter = 0;
  private lowFpsSuggested = false;

  private localX = GAME_MAP.width / 2;
  private localY = GAME_MAP.height / 2 + 95;
  private localVx = 0;
  private localVy = 0;
  private localDir = 0;

  private camX = 0;
  private camY = 0;
  private zoom = 1;

  private lastEmitMs = 0;
  private lastEmittedX = -1;
  private lastEmittedY = -1;
  private lastEmittedDir = -999;

  private settings: GameSettings | null = null;
  private playersPublic: Record<string, PlayerPublic> = {};
  private localPrivate: PlayerPrivate | null = null;
  private doors: Record<string, DoorState> = {};
  private stations: Record<string, StationLockState> = {};
  private bullets: BulletEvent[] = [];
  private emotes: Record<string, EmoteEvent> = {};
  private particles: Particle[] = [];

  private fpsFrames = 0;
  private fpsTimer = 0;
  private currentFps = 60;
  private lastHudPushMs = 0;

  private nearestDoorId: string | null = null;
  private nearestStationId: string | null = null;

  private boundResize = () => this.resizeCanvas();
  private boundMouseMove = (e: MouseEvent) => {
    const rect = this.canvas.getBoundingClientRect();
    this.input.setMouseScreen(e.clientX - rect.left, e.clientY - rect.top);
  };
  private boundMouseLeave = () => this.input.setMouseScreen(null, null);
  private boundVisibility = () => {
    if (document.visibilityState === 'visible' && this.running) {
      this.interp.flushAll();
      this.callbacks.onVisibilityReconnect?.().then((snap) => {
        if (snap) {
          this.interp.snapAfterReconnect(snap);
        }
      });
    }
  };

  constructor(canvas: HTMLCanvasElement, callbacks: GameLoopCallbacks) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d')!;
    this.callbacks = callbacks;
  }

  start(localUid: string, isSpectatorAdmin: boolean): void {
    if (this.running) return;
    this.localUid = localUid;
    this.isSpectatorAdmin = isSpectatorAdmin;
    this.running = true;

    this.resizeCanvas();
    window.addEventListener('resize', this.boundResize);
    this.canvas.addEventListener('mousemove', this.boundMouseMove);
    this.canvas.addEventListener('mouseleave', this.boundMouseLeave);
    document.addEventListener('visibilitychange', this.boundVisibility);

    this.input.attach({
      onInteract: () => this.triggerInteract(),
      onSkill: () => this.triggerSkill(),
      onCancel: () => this.callbacks.onCancel(),
    });

    this.lastFrameMs = performance.now();
    this.rafId = requestAnimationFrame((t) => this.tick(t));
  }

  stop(): void {
    this.running = false;
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    window.removeEventListener('resize', this.boundResize);
    this.canvas.removeEventListener('mousemove', this.boundMouseMove);
    this.canvas.removeEventListener('mouseleave', this.boundMouseLeave);
    document.removeEventListener('visibilitychange', this.boundVisibility);
    this.input.detach();
  }

  resizeCanvas(): void {
    const dpr = Math.min(window.devicePixelRatio || 1, this.liteMode ? 1 : 2);
    const w = this.canvas.clientWidth || window.innerWidth;
    const h = this.canvas.clientHeight || window.innerHeight;
    if (this.canvas.width !== Math.floor(w * dpr) || this.canvas.height !== Math.floor(h * dpr)) {
      this.canvas.width = Math.floor(w * dpr);
      this.canvas.height = Math.floor(h * dpr);
    }
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    // Responsive camera zoom: comfortable on Android phones & full tactical view on desktop
    if (this.isSpectatorAdmin) {
      this.zoom = Math.max(0.32, Math.min(w / this.map.width, h / this.map.height) * 0.96);
    } else if (w < 640) {
      this.zoom = 0.78;
    } else if (w < 1024) {
      this.zoom = 0.88;
    } else {
      this.zoom = 1.0;
    }
  }

  setJoystick(x: number, y: number): void {
    this.input.setJoystick(x, y);
  }

  setModalOpen(open: boolean): void {
    this.modalOpen = open;
    if (open) {
      this.input.setJoystick(0, 0);
      this.localVx = 0;
      this.localVy = 0;
    }
  }

  setFrozen(frozen: boolean): void {
    this.frozen = frozen;
  }

  setLiteMode(lite: boolean): void {
    this.liteMode = lite;
    this.lowFpsSuggested = false;
    this.renderer.invalidateFog();
    this.resizeCanvas();
  }

  setLocalUid(uid: string): void {
    this.localUid = uid;
  }

  setLocalPosition(x: number, y: number): void {
    this.localX = x;
    this.localY = y;
    this.localVx = 0;
    this.localVy = 0;
    this.renderer.invalidateFog();
  }

  getLocalPosition(): { x: number; y: number; dir: number } {
    return { x: this.localX, y: this.localY, dir: this.localDir };
  }

  updateWorldData(data: {
    settings?: GameSettings;
    playersPublic?: Record<string, PlayerPublic>;
    localPrivate?: PlayerPrivate | null;
    doors?: Record<string, DoorState>;
    stations?: Record<string, StationLockState>;
    bullets?: BulletEvent[];
    emotes?: Record<string, EmoteEvent>;
  }): void {
    if (data.settings) this.settings = data.settings;
    if (data.playersPublic) this.playersPublic = data.playersPublic;
    if (data.localPrivate !== undefined) this.localPrivate = data.localPrivate;
    if (data.doors) this.doors = data.doors;
    if (data.stations) this.stations = data.stations;
    if (data.bullets) this.bullets = data.bullets;
    if (data.emotes) this.emotes = data.emotes;
  }

  pushRemotePosition(uid: string, sample: PositionSample): void {
    if (uid === this.localUid && !this.isSpectatorAdmin) return;
    this.interp.push(uid, sample);
  }

  spawnParticles(x: number, y: number, color: string, count = 8): void {
    if (this.liteMode) return;
    for (let i = 0; i < count; i++) {
      const a = Math.random() * Math.PI * 2;
      const spd = 40 + Math.random() * 110;
      this.particles.push({
        x,
        y,
        vx: Math.cos(a) * spd,
        vy: Math.sin(a) * spd,
        color,
        size: 2 + Math.random() * 3,
        life: 0.32 + Math.random() * 0.25,
        maxLife: 0.55,
      });
    }
  }

  triggerInteract(): void {
    if (this.frozen || this.modalOpen || this.isSpectatorAdmin) return;
    const localPub = this.playersPublic[this.localUid];
    if (!localPub || !localPub.alive) return;

    if (this.nearestStationId) {
      const st = this.map.stations.find((s) => s.id === this.nearestStationId);
      if (st) {
        this.callbacks.onInteract({ type: 'station', stationId: st.id, label: st.label });
        return;
      }
    }
    if (this.nearestDoorId) {
      const ds = deriveDoorStatus(this.doors[this.nearestDoorId], this.callbacks.getServerNow());
      if (ds.visual === 'locked') {
        this.callbacks.onInteract({ type: 'door', doorId: this.nearestDoorId });
      }
    }
  }

  triggerSkill(): void {
    if (this.frozen || this.modalOpen || this.isSpectatorAdmin) return;
    const localPub = this.playersPublic[this.localUid];
    if (!localPub || !localPub.alive) return;
    const viewW = this.canvas.clientWidth || window.innerWidth;
    const viewH = this.canvas.clientHeight || window.innerHeight;
    const sx = (this.localX - this.camX) * this.zoom;
    const sy = (this.localY - this.camY) * this.zoom;
    const aim = this.input.getAimAngle(sx || viewW / 2, sy || viewH / 2);
    this.localDir = aim;
    this.input.setLastDir(aim);
    this.callbacks.onSkill(aim);
  }

  private getCollisionBlockers(serverNow: number): {
    solids: Rect[];
    sightBlockers: Rect[];
    bulletBlockers: Rect[];
    doorSig: string;
  } {
    const solids: Rect[] = [...this.map.walls];
    const sightBlockers: Rect[] = [...this.map.walls];
    const bulletBlockers: Rect[] = [...this.map.walls];

    for (const p of this.map.props) {
      if (p.kind !== 'stage') solids.push(p);
      if (p.blocksSight) sightBlockers.push(p);
      if (p.blocksBullets) bulletBlockers.push(p);
    }

    let doorSig = '';
    for (const d of this.map.doors) {
      const status = deriveDoorStatus(this.doors[d.id], serverNow);
      doorSig += status.solid ? '1' : '0';
      if (status.solid) {
        solids.push(d);
        sightBlockers.push(d);
        bulletBlockers.push(d);
      }
    }

    return { solids, sightBlockers, bulletBlockers, doorSig };
  }

  private tick(nowMs: number): void {
    if (!this.running) return;
    const rawDt = (nowMs - this.lastFrameMs) / 1000;
    this.lastFrameMs = nowMs;
    const clampedDt = Math.max(0, Math.min(rawDt, MAX_FRAME_DT));

    // FPS tracking & auto lite-mode recommendation
    this.fpsFrames++;
    this.fpsTimer += rawDt;
    if (this.fpsTimer >= 1.0) {
      this.currentFps = Math.round(this.fpsFrames / this.fpsTimer);
      this.fpsFrames = 0;
      this.fpsTimer = 0;
      if (!this.liteMode && this.currentFps < 34) {
        this.lowFpsCounter++;
        if (this.lowFpsCounter >= 4) this.lowFpsSuggested = true;
      } else {
        this.lowFpsCounter = 0;
      }
    }

    const serverNow = this.callbacks.getServerNow();
    const { solids, sightBlockers, bulletBlockers, doorSig } = this.getCollisionBlockers(serverNow);

    // Fixed-timestep 60 Hz physics accumulator
    this.accumulator += clampedDt;
    while (this.accumulator >= FIXED_DT) {
      this.stepPhysics(FIXED_DT, serverNow, solids);
      this.accumulator -= FIXED_DT;
    }

    // 15 Hz dirty-only position emit for local player
    if (!this.isSpectatorAdmin && !this.frozen && nowMs - this.lastEmitMs >= NET_EMIT_INTERVAL_MS) {
      const moved =
        Math.hypot(this.localX - this.lastEmittedX, this.localY - this.lastEmittedY) > 0.7 ||
        Math.abs(this.localDir - this.lastEmittedDir) > 0.08;
      if (moved) {
        this.lastEmitMs = nowMs;
        this.lastEmittedX = this.localX;
        this.lastEmittedY = this.localY;
        this.lastEmittedDir = this.localDir;
        this.callbacks.emitPosition({
          x: Math.round(this.localX * 10) / 10,
          y: Math.round(this.localY * 10) / 10,
          vx: Math.round(this.localVx * 10) / 10,
          vy: Math.round(this.localVy * 10) / 10,
          dir: Math.round(this.localDir * 100) / 100,
          t: serverNow,
        });
      }
    }

    // Update camera smoothly
    const viewW = this.canvas.clientWidth || window.innerWidth;
    const viewH = this.canvas.clientHeight || window.innerHeight;
    const effW = viewW / this.zoom;
    const effH = viewH / this.zoom;
    if (this.isSpectatorAdmin) {
      this.camX = (this.map.width - effW) / 2;
      this.camY = (this.map.height - effH) / 2;
    } else {
      const targetX = this.localX - effW / 2;
      const targetY = this.localY - effH / 2;
      this.camX = Math.max(-40, Math.min(this.map.width - effW + 40, targetX));
      this.camY = Math.max(-40, Math.min(this.map.height - effH + 40, targetY));
    }

    // Build render player list
    const renderPlayers: RenderPlayer[] = [];
    const fellowImps = new Set(this.localPrivate?.impostorUids ?? []);
    const localRole: Role = this.isSpectatorAdmin ? 'spectator' : (this.localPrivate?.role ?? 'survivor');

    for (const [uid, pub] of Object.entries(this.playersPublic)) {
      if (uid === this.localUid && !this.isSpectatorAdmin) {
        renderPlayers.push({
          pub,
          x: this.localX,
          y: this.localY,
          vx: this.localVx,
          vy: this.localVy,
          dir: this.localDir,
          alpha: 1,
          isLocal: true,
          roleForLabel: localRole,
        });
      } else {
        const s = this.interp.sample(uid, serverNow);
        if (!s) continue;
        renderPlayers.push({
          pub,
          x: s.x,
          y: s.y,
          vx: s.vx,
          vy: s.vy,
          dir: s.dir,
          alpha: this.interp.getFadeAlpha(uid),
          isLocal: false,
          roleForLabel: this.isSpectatorAdmin ? (fellowImps.has(uid) ? 'impostor' : undefined) : undefined,
          isFellowImpostor: localRole === 'impostor' && fellowImps.has(uid),
        });
      }
    }

    // Render Canvas frame
    this.renderer.render(this.ctx, viewW, viewH, {
      map: this.map,
      serverNow,
      camX: this.camX,
      camY: this.camY,
      zoom: this.zoom,
      localUid: this.localUid,
      localRole,
      isSpectatorAdmin: this.isSpectatorAdmin,
      fogEnabled: this.settings?.fogEnabled ?? true,
      fogRadius: this.settings?.fogRadius ?? 230,
      liteMode: this.liteMode,
      players: renderPlayers,
      doors: this.doors,
      stations: this.stations,
      bullets: this.bullets,
      emotes: this.emotes,
      nearestDoorId: this.nearestDoorId,
      nearestStationId: this.nearestStationId,
      sightBlockers,
      bulletBlockers,
      doorSig,
      particles: this.particles,
    });

    // Push throttled telemetry (~8 Hz) to React HUD overlay
    if (nowMs - this.lastHudPushMs >= 120) {
      this.lastHudPushMs = nowMs;
      const room = getRoomAt(this.localX, this.localY, this.map);
      const nearDoor = this.nearestDoorId ? this.map.doors.find((d) => d.id === this.nearestDoorId) : null;
      const nearDoorSt = nearDoor ? deriveDoorStatus(this.doors[nearDoor.id], serverNow).visual : null;
      const nearStation = this.nearestStationId ? this.map.stations.find((s) => s.id === this.nearestStationId) : null;
      const busy = !!(nearStation && this.stations[nearStation.id]?.lockedBy && this.stations[nearStation.id]?.lockedBy !== this.localUid);

      this.callbacks.onHudUpdate({
        roomName: this.isSpectatorAdmin ? 'Kamera Pengawas' : (room?.name ?? 'Aula Utama'),
        nearestDoorId: this.nearestDoorId,
        nearestDoorLabel: nearDoor?.label ?? null,
        nearestDoorState: nearDoorSt,
        nearestStationId: this.nearestStationId,
        nearestStationLabel: nearStation?.label ?? null,
        nearestStationBusy: busy,
        fps: this.currentFps,
        lowFpsSuggested: this.lowFpsSuggested,
        x: Math.round(this.localX),
        y: Math.round(this.localY),
      });
    }

    this.rafId = requestAnimationFrame((t) => this.tick(t));
  }

  private stepPhysics(dt: number, serverNow: number, solids: Rect[]): void {
    // Update particles
    for (let i = this.particles.length - 1; i >= 0; i--) {
      const p = this.particles[i];
      p.life -= dt;
      if (p.life <= 0) {
        this.particles.splice(i, 1);
      } else {
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        p.vx *= 0.94;
        p.vy *= 0.94;
      }
    }

    if (this.isSpectatorAdmin || this.frozen) {
      this.localVx = 0;
      this.localVy = 0;
      return;
    }

    const pub = this.playersPublic[this.localUid];
    const baseSpeed = this.settings?.baseSpeed ?? 210;
    let speedMult = 1;
    if (pub) {
      if (pub.boostUntil > serverNow) speedMult = Math.max(speedMult, pub.boostMult || 1.5);
      if (pub.slowUntil > serverNow) speedMult *= 0.8;
      if (pub.shieldUntil > serverNow && this.settings && !this.settings.shieldCanMove) {
        speedMult = 0;
      }
    }

    const mv = this.modalOpen ? { x: 0, y: 0 } : this.input.getMoveVector();
    const speed = baseSpeed * speedMult;
    this.localVx = mv.x * speed;
    this.localVy = mv.y * speed;

    if (Math.hypot(mv.x, mv.y) > 0.08) {
      this.localDir = Math.atan2(mv.y, mv.x);
    }

    const next = moveWithCollision(
      this.localX,
      this.localY,
      this.localVx * dt,
      this.localVy * dt,
      this.map.playerRadius,
      solids,
      this.map.width,
      this.map.height
    );
    this.localX = next.x;
    this.localY = next.y;

    // Nearest interactable door / station
    if (pub && pub.alive) {
      let bestStation: string | null = null;
      let bestStDist = 72;
      for (const st of this.map.stations) {
        const d = Math.hypot(this.localX - st.x, this.localY - st.y);
        if (d < bestStDist) {
          bestStDist = d;
          bestStation = st.id;
        }
      }
      this.nearestStationId = bestStation;

      const nearDoor = findNearestDoor(this.localX, this.localY, this.map.doors, 88);
      this.nearestDoorId = nearDoor ? nearDoor.id : null;
    } else {
      this.nearestStationId = null;
      this.nearestDoorId = null;
    }
  }
}
