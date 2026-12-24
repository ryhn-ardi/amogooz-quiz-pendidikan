import {
  BulletEvent,
  ClientIntentMap,
  DEFAULT_SETTINGS,
  DoorState,
  EmoteEvent,
  GameSettings,
  HostSnapshot,
  MatchLogEntry,
  MatchResultRecord,
  PLAYER_COLORS,
  PlayerPrivate,
  PlayerPublic,
  PositionSample,
  QuizAnswerKey,
  QuizQuestionPublic,
  Rect,
  RoomMeta,
  StationLockState,
  StudentRecord,
} from '../game/types';
import { GAME_MAP, validateMap } from '../game/mapData';
import { raycastSegmentCircle, raycastSegmentRect } from '../game/collision';
import { DOOR_COOLDOWN_MS, deriveDoorStatus, isAnyPlayerInDoorway } from '../game/doors';
import { InterpolationBuffer } from '../game/interpolation';
import { GameTransport, Unsubscribe } from '../net/transport';
import { generateId, sanitizeUsernameKey, verifyPasswordHash } from '../net/crypto';
import { NavGrid } from './pathfinding';
import { BotController } from './botController';

interface ActiveBulletHost extends BulletEvent {
  lastX: number;
  lastY: number;
}

export interface HostStateCallback {
  onSessionConflict: () => void;
  onResumeAvailable: (snapshot: HostSnapshot) => void;
  onLog?: (entry: MatchLogEntry) => void;
}

const MAX_PLAYERS = 10;
const LOCKOUT_FAILS = 5;
const LOCKOUT_MS = 5 * 60 * 1000;
const REVEAL_MS = 5000;

export class AuthoritativeHostEngine {
  private transport: GameTransport;
  private roomCode: string;
  private callbacks: HostStateCallback;
  private sessionId = generateId('host');
  private nav = new NavGrid(GAME_MAP);
  private botCtrl = new BotController();
  private posHistory = new InterpolationBuffer();

  private running = false;
  private worker: Worker | null = null;
  private fallbackTimer: number | null = null;
  private wakeLock: { release: () => Promise<void> } | null = null;
  private unsubs: Unsubscribe[] = [];

  private meta: RoomMeta;
  private settings: GameSettings = { ...DEFAULT_SETTINGS };
  private students: Record<string, StudentRecord> = {};
  private questions: Record<string, Record<string, QuizQuestionPublic>> = {};
  private answerKeys: Record<string, Record<string, QuizAnswerKey>> = {};

  private playersPublic: Record<string, PlayerPublic> = {};
  private playersPrivate: Record<string, PlayerPrivate> = {};
  private positions: Record<string, PositionSample> = {};
  private onlineMap: Record<string, boolean> = {};
  private doors: Record<string, DoorState> = {};
  private stations: Record<string, StationLockState> = {};
  private bullets: Record<string, ActiveBulletHost> = {};
  private emotes: Record<string, EmoteEvent> = {};
  private usernameToUid = new Map<string, string>();
  private doorLocks = new Set<string>();
  private processedAnswerIds = new Set<string>();

  private lastHeartbeatMs = 0;
  private lastSnapshotMs = 0;
  private lastTickMs = 0;
  private lastPosSyncAt = 0;

  constructor(transport: GameTransport, roomCode: string, callbacks: HostStateCallback) {
    this.transport = transport;
    this.roomCode = roomCode.trim().toUpperCase();
    this.callbacks = callbacks;

    this.meta = {
      roomCode: this.roomCode,
      phase: 'lobby',
      winner: null,
      winReason: '',
      taskProgress: 0,
      taskGoal: this.settings.taskGoal,
      revealEndsAt: 0,
      resumeEndsAt: 0,
      roundEndsAt: 0,
      startedAt: 0,
      isTrialMatch: false,
      matchId: '',
      hostSessionId: this.sessionId,
    };

    this.initDoors(false);
  }

  private initDoors(openInitially: boolean): void {
    const now = this.transport.getServerNow();
    const next: Record<string, DoorState> = {};
    for (const d of GAME_MAP.doors) {
      next[d.id] = {
        state: openInitially ? 'open' : 'locked',
        openedAt: openInitially ? now : 0,
        openedBy: openInitially ? 'system' : '',
        closesAt: openInitially ? now + this.settings.doorOpenSec * 1000 : 0,
        lastChangedAt: now,
        holding: false,
      };
    }
    this.doors = next;
  }

  async start(): Promise<void> {
    if (this.running) return;
    this.running = true;
    this.lastTickMs = performance.now();

    // Validate map geometry on boot
    const val = validateMap(GAME_MAP);
    if (!val.valid) {
      val.warnings.forEach((w) => this.pushLog('info', `Validasi Map: ${w}`));
    }

    // Request Screen Wake Lock to keep teacher screen awake
    try {
      const navAny = navigator as Navigator & {
        wakeLock?: { request: (type: 'screen') => Promise<{ release: () => Promise<void> }> };
      };
      if (navAny.wakeLock) {
        this.wakeLock = await navAny.wakeLock.request('screen');
      }
    } catch {
      // Ignore unsupported Wake Lock
    }

    // Check if an active match snapshot exists for recovery
    try {
      const existingMeta = await this.transport.read<RoomMeta>(`rooms/${this.roomCode}/meta`);
      const existingSnap = await this.transport.subSnapshot(this.roomCode);
      if (existingMeta && (existingMeta.phase === 'playing' || existingMeta.phase === 'reveal') && existingSnap) {
        this.callbacks.onResumeAvailable(existingSnap);
      } else {
        await this.claimHostSession();
        const existingSettings = await this.transport.read<GameSettings>(`rooms/${this.roomCode}/settings`);
        if (existingSettings) this.settings = { ...DEFAULT_SETTINGS, ...existingSettings };
        await this.transport.patch({
          [`rooms/${this.roomCode}/meta`]: this.meta,
          [`rooms/${this.roomCode}/settings`]: this.settings,
          [`rooms/${this.roomCode}/doors`]: this.doors,
        });
      }
    } catch (err) {
      console.error('Gagal mulai host:', err);
    }

    // Load initial quiz & students and subscribe
    this.unsubs.push(
      this.transport.subStudents((v) => {
        this.students = v ?? {};
      }),
      this.transport.subscribe<Record<string, Record<string, QuizQuestionPublic>>>('questions', (v) => {
        this.questions = v ?? {};
      }),
      this.transport.subscribe<Record<string, Record<string, QuizAnswerKey>>>('answerKeys', (v) => {
        this.answerKeys = v ?? {};
      }),
      this.transport.subscribe<Record<string, boolean>>(`rooms/${this.roomCode}/online`, (v) => {
        this.onlineMap = v ?? {};
        this.syncOnlineFlags();
      }),
      this.transport.subscribe<Record<string, PositionSample>>(`rooms/${this.roomCode}/positions`, (v) => {
        if (!v) return;
        const now = this.transport.getServerNow();
        for (const [uid, sample] of Object.entries(v)) {
          if (this.playersPublic[uid]?.isBot) continue;
          const prev = this.positions[uid];
          // Basic anti-cheat speed check during active play (allow >300px only on spawn/admin snap)
          if (prev && this.meta.phase === 'playing' && this.playersPublic[uid]?.alive) {
            const dtSec = Math.max(0.05, (sample.t - prev.t) / 1000);
            const dist = Math.hypot(sample.x - prev.x, sample.y - prev.y);
            const maxAllowed = this.settings.baseSpeed * this.settings.boostMaxMultiplier * dtSec * 2.1 + 95;
            if (dist > Math.max(260, maxAllowed) && dtSec < 1.2) {
              this.pushLog('security', `Koreksi posisi ${this.playersPublic[uid].nama}: lompatan ${Math.round(dist)}px`);
              this.sendFeedback(uid, {
                type: 'cheat_snap',
                message: 'Posisi disinkronkan oleh host.',
                snapX: prev.x,
                snapY: prev.y,
                t: now,
              });
              this.transport.write(`rooms/${this.roomCode}/positions/${uid}`, prev).catch(() => {});
              continue;
            }
          }
          this.positions[uid] = sample;
          this.posHistory.push(uid, sample);
        }
      }),
      this.transport.subscribe<Record<string, ClientIntentMap>>(`rooms/${this.roomCode}/intents`, (v) => {
        if (!v) return;
        for (const [uid, map] of Object.entries(v)) {
          if (map) this.processIntents(uid, map);
        }
      }),
      this.transport.subHeartbeat(this.roomCode, (hb) => {
        if (hb && hb.hostSessionId && hb.hostSessionId !== this.sessionId && hb.t > this.lastHeartbeatMs) {
          this.pushLog('security', 'Tab host lain mengambil alih sesi.');
          this.callbacks.onSessionConflict();
          this.stop();
        }
      })
    );

    // Start unthrottled host loop via Web Worker blob (prevents browser background tab throttling)
    this.startTicker();
    this.pushLog('info', `Host aktif untuk room ${this.roomCode} (sesi ${this.sessionId.slice(-6)}).`);
  }

  private async claimHostSession(): Promise<void> {
    const now = this.transport.getServerNow();
    this.meta.hostSessionId = this.sessionId;
    this.lastHeartbeatMs = now;
    await this.transport.write(`rooms/${this.roomCode}/hostHeartbeat`, {
      hostSessionId: this.sessionId,
      t: now,
    });
  }

  private startTicker(): void {
    try {
      const code = `setInterval(() => postMessage(1), 33);`;
      const blob = new Blob([code], { type: 'application/javascript' });
      const url = URL.createObjectURL(blob);
      this.worker = new Worker(url);
      this.worker.onmessage = () => this.tick();
      URL.revokeObjectURL(url);
    } catch {
      this.fallbackTimer = window.setInterval(() => this.tick(), 33);
    }
  }

  stop(): void {
    this.running = false;
    if (this.worker) {
      this.worker.terminate();
      this.worker = null;
    }
    if (this.fallbackTimer !== null) {
      clearInterval(this.fallbackTimer);
      this.fallbackTimer = null;
    }
    for (const u of this.unsubs) u();
    this.unsubs = [];
    this.wakeLock?.release().catch(() => {});
    this.wakeLock = null;
  }

  async resumeFromSnapshot(snap: HostSnapshot): Promise<void> {
    await this.claimHostSession();
    const now = this.transport.getServerNow();
    const downtime = Math.max(0, now - snap.savedAt);

    this.settings = { ...DEFAULT_SETTINGS, ...snap.settings };
    this.playersPublic = snap.playersPublic ?? {};
    this.playersPrivate = snap.playersPrivate ?? {};
    this.positions = snap.positions ?? {};
    this.stations = snap.stations ?? {};
    this.doors = snap.doors ?? {};

    // Shift all active timers forward by downtime
    for (const ds of Object.values(this.doors)) {
      if (ds.state === 'open' && ds.closesAt > 0) ds.closesAt += downtime;
    }
    for (const pub of Object.values(this.playersPublic)) {
      if (pub.shieldUntil > snap.savedAt) pub.shieldUntil += downtime;
      if (pub.boostUntil > snap.savedAt) pub.boostUntil += downtime;
      if (pub.slowUntil > snap.savedAt) pub.slowUntil += downtime;
      if (pub.taskCooldownUntil > snap.savedAt) pub.taskCooldownUntil += downtime;
      if (pub.username) this.usernameToUid.set(sanitizeUsernameKey(pub.username), pub.uid);
    }

    this.meta = {
      ...snap.meta,
      hostSessionId: this.sessionId,
      roundEndsAt: snap.meta.roundEndsAt > 0 ? snap.meta.roundEndsAt + downtime : 0,
      phase: 'resuming',
      resumeEndsAt: now + 3000,
    };

    const updates: Record<string, unknown> = {
      [`rooms/${this.roomCode}/meta`]: this.meta,
      [`rooms/${this.roomCode}/doors`]: this.doors,
      [`rooms/${this.roomCode}/playersPublic`]: this.playersPublic,
      [`rooms/${this.roomCode}/stations`]: this.stations,
      [`rooms/${this.roomCode}/positions`]: this.positions,
    };
    for (const [uid, priv] of Object.entries(this.playersPrivate)) {
      updates[`rooms/${this.roomCode}/playersPrivate/${uid}`] = priv;
    }
    await this.transport.patch(updates);
    this.pushLog('info', `Match dilanjutkan dari snapshot (jeda ${Math.round(downtime / 1000)} dtk).`);
  }

  async updateSettings(next: GameSettings): Promise<void> {
    this.settings = { ...next };
    this.meta.taskGoal = next.taskGoal;
    await this.transport.patch({
      [`rooms/${this.roomCode}/settings`]: this.settings,
      [`rooms/${this.roomCode}/meta/taskGoal`]: next.taskGoal,
    });
  }

  async addBotsToFill(): Promise<number> {
    const existing = Object.keys(this.playersPublic).length;
    const toAdd = Math.max(0, MAX_PLAYERS - existing);
    let added = 0;
    const now = this.transport.getServerNow();

    for (let i = 0; i < toAdd; i++) {
      const botNum = this.countBots() + 1;
      const uid = `bot_${botNum}_${generateId('b').slice(-4)}`;
      const color = PLAYER_COLORS[(existing + i) % PLAYER_COLORS.length].id;
      const sp = GAME_MAP.spawns[(existing + i) % GAME_MAP.spawns.length];

      const pub: PlayerPublic = {
        uid,
        username: `bot${botNum}`,
        nama: `Bot ${botNum}`,
        kelas: 'UJI',
        color,
        hp: this.settings.maxHp,
        maxHp: this.settings.maxHp,
        alive: true,
        online: true,
        isBot: true,
        shieldUntil: 0,
        boostUntil: 0,
        boostMult: 1,
        slowUntil: 0,
        taskCooldownUntil: 0,
        tasksSolved: 0,
        kills: 0,
        joinedAt: now,
      };
      const priv: PlayerPrivate = {
        role: 'survivor',
        shootCooldownUntil: 0,
        shieldCooldownUntil: 0,
        emoteCooldownUntil: 0,
        solvedQuestionIds: {},
        correctCount: 0,
        wrongCount: 0,
      };
      this.playersPublic[uid] = pub;
      this.playersPrivate[uid] = priv;
      this.positions[uid] = { x: sp.x, y: sp.y, vx: 0, vy: 0, dir: 0, t: now };
      added++;
    }

    await this.pushAllPlayers();
    this.pushLog('info', `Menambahkan ${added} bot uji.`);
    return added;
  }

  async addSingleBot(): Promise<void> {
    if (Object.keys(this.playersPublic).length >= MAX_PLAYERS) return;
    const now = this.transport.getServerNow();
    const botNum = this.countBots() + 1;
    const idx = Object.keys(this.playersPublic).length;
    const uid = `bot_${botNum}_${generateId('b').slice(-4)}`;
    const sp = GAME_MAP.spawns[idx % GAME_MAP.spawns.length];

    this.playersPublic[uid] = {
      uid,
      username: `bot${botNum}`,
      nama: `Bot ${botNum}`,
      kelas: 'UJI',
      color: PLAYER_COLORS[idx % PLAYER_COLORS.length].id,
      hp: this.settings.maxHp,
      maxHp: this.settings.maxHp,
      alive: true,
      online: true,
      isBot: true,
      shieldUntil: 0,
      boostUntil: 0,
      boostMult: 1,
      slowUntil: 0,
      taskCooldownUntil: 0,
      tasksSolved: 0,
      kills: 0,
      joinedAt: now,
    };
    this.playersPrivate[uid] = {
      role: 'survivor',
      shootCooldownUntil: 0,
      shieldCooldownUntil: 0,
      emoteCooldownUntil: 0,
      solvedQuestionIds: {},
      correctCount: 0,
      wrongCount: 0,
    };
    this.positions[uid] = { x: sp.x, y: sp.y, vx: 0, vy: 0, dir: 0, t: now };
    await this.pushAllPlayers();
  }

  async removeAllBots(): Promise<void> {
    for (const [uid, pub] of Object.entries(this.playersPublic)) {
      if (pub.isBot) {
        delete this.playersPublic[uid];
        delete this.playersPrivate[uid];
        delete this.positions[uid];
        await this.transport.del(`rooms/${this.roomCode}/playersPublic/${uid}`);
        await this.transport.del(`rooms/${this.roomCode}/playersPrivate/${uid}`);
        await this.transport.del(`rooms/${this.roomCode}/positions/${uid}`);
      }
    }
    this.botCtrl.reset();
    this.pushLog('info', 'Semua bot dihapus dari lobby.');
  }

  async joinTestAdminPlayer(uid: string): Promise<void> {
    if (this.playersPublic[uid]) return;
    const now = this.transport.getServerNow();
    const idx = Object.keys(this.playersPublic).length;
    const sp = GAME_MAP.spawns[idx % GAME_MAP.spawns.length];

    this.playersPublic[uid] = {
      uid,
      username: 'admin_uji',
      nama: 'Guru (Uji)',
      kelas: 'UJI',
      color: 'kuning',
      hp: this.settings.maxHp,
      maxHp: this.settings.maxHp,
      alive: true,
      online: true,
      isBot: false,
      isTestAdmin: true,
      shieldUntil: 0,
      boostUntil: 0,
      boostMult: 1,
      slowUntil: 0,
      taskCooldownUntil: 0,
      tasksSolved: 0,
      kills: 0,
      joinedAt: now,
    };
    this.playersPrivate[uid] = {
      role: 'survivor',
      shootCooldownUntil: 0,
      shieldCooldownUntil: 0,
      emoteCooldownUntil: 0,
      solvedQuestionIds: {},
      correctCount: 0,
      wrongCount: 0,
    };
    this.positions[uid] = { x: sp.x, y: sp.y, vx: 0, vy: 0, dir: 0, t: now };
    await this.pushAllPlayers();
    this.pushLog('info', 'Admin bergabung sebagai pemain uji (nilai tidak disimpan).');
  }

  async startMatch(): Promise<{ ok: boolean; error?: string }> {
    const uids = Object.keys(this.playersPublic);
    if (uids.length < 2) {
      return { ok: false, error: 'Minimal 2 pemain (siswa atau bot) diperlukan untuk memulai match.' };
    }

    const now = this.transport.getServerNow();
    const impCount = Math.min(Math.max(1, this.settings.impostorCount), Math.max(1, Math.min(3, uids.length - 1)));
    const shuffled = [...uids].sort(() => Math.random() - 0.5);
    const impSet = new Set(shuffled.slice(0, impCount));
    const impList = Array.from(impSet);

    const hasBotOrAdmin = uids.some((u) => this.playersPublic[u].isBot || this.playersPublic[u].isTestAdmin);

    this.bullets = {};
    this.emotes = {};
    this.stations = {};
    this.processedAnswerIds.clear();
    this.botCtrl.reset();
    this.initDoors(this.settings.initialOpenDoors);

    uids.forEach((uid, idx) => {
      const pub = this.playersPublic[uid];
      const sp = GAME_MAP.spawns[idx % GAME_MAP.spawns.length];
      pub.hp = this.settings.maxHp;
      pub.maxHp = this.settings.maxHp;
      pub.alive = true;
      pub.shieldUntil = 0;
      pub.boostUntil = 0;
      pub.boostMult = 1;
      pub.slowUntil = 0;
      pub.taskCooldownUntil = 0;
      pub.tasksSolved = 0;
      pub.kills = 0;

      const isImp = impSet.has(uid);
      this.playersPrivate[uid] = {
        role: isImp ? 'impostor' : 'survivor',
        impostorUids: isImp ? impList : undefined,
        shootCooldownUntil: 0,
        shieldCooldownUntil: 0,
        emoteCooldownUntil: 0,
        solvedQuestionIds: {},
        correctCount: 0,
        wrongCount: 0,
      };
      this.positions[uid] = { x: sp.x, y: sp.y, vx: 0, vy: 0, dir: 0, t: now };
    });

    this.meta = {
      roomCode: this.roomCode,
      phase: 'reveal',
      winner: null,
      winReason: '',
      taskProgress: 0,
      taskGoal: this.settings.taskGoal,
      revealEndsAt: now + REVEAL_MS,
      resumeEndsAt: 0,
      roundEndsAt: this.settings.roundTimerEnabled ? now + this.settings.roundTimerSec * 1000 : 0,
      startedAt: now,
      isTrialMatch: hasBotOrAdmin,
      matchId: generateId('match'),
      hostSessionId: this.sessionId,
    };

    const updates: Record<string, unknown> = {
      [`rooms/${this.roomCode}/meta`]: this.meta,
      [`rooms/${this.roomCode}/settings`]: this.settings,
      [`rooms/${this.roomCode}/doors`]: this.doors,
      [`rooms/${this.roomCode}/stations`]: this.stations,
      [`rooms/${this.roomCode}/bullets`]: {},
      [`rooms/${this.roomCode}/emotes`]: {},
      [`rooms/${this.roomCode}/playersPublic`]: this.playersPublic,
      [`rooms/${this.roomCode}/positions`]: this.positions,
    };
    for (const uid of uids) {
      updates[`rooms/${this.roomCode}/playersPrivate/${uid}`] = this.playersPrivate[uid];
    }

    await this.transport.patch(updates);
    this.pushLog('info', `Match dimulai (${uids.length} pemain, ${impCount} impostor${hasBotOrAdmin ? ' · UJI COBA' : ''}).`);
    return { ok: true };
  }

  async endMatchToLobby(reason = 'Match diakhiri oleh admin.'): Promise<void> {
    if (this.meta.phase === 'playing' || this.meta.phase === 'reveal' || this.meta.phase === 'resuming') {
      await this.finishMatch('draw', reason);
    } else {
      this.meta.phase = 'lobby';
      this.meta.winner = null;
      this.meta.winReason = '';
      this.bullets = {};
      this.stations = {};
      await this.transport.patch({
        [`rooms/${this.roomCode}/meta`]: this.meta,
        [`rooms/${this.roomCode}/bullets`]: {},
        [`rooms/${this.roomCode}/stations`]: {},
      });
    }
  }

  async returnToLobby(): Promise<void> {
    this.meta.phase = 'lobby';
    this.meta.winner = null;
    this.meta.winReason = '';
    this.meta.taskProgress = 0;
    this.bullets = {};
    this.emotes = {};
    this.stations = {};
    this.initDoors(this.settings.initialOpenDoors);

    const now = this.transport.getServerNow();
    Object.values(this.playersPublic).forEach((pub, idx) => {
      pub.hp = this.settings.maxHp;
      pub.maxHp = this.settings.maxHp;
      pub.alive = true;
      pub.shieldUntil = 0;
      pub.boostUntil = 0;
      pub.slowUntil = 0;
      pub.taskCooldownUntil = 0;
      const sp = GAME_MAP.spawns[idx % GAME_MAP.spawns.length];
      this.positions[pub.uid] = { x: sp.x, y: sp.y, vx: 0, vy: 0, dir: 0, t: now };
    });

    await this.transport.patch({
      [`rooms/${this.roomCode}/meta`]: this.meta,
      [`rooms/${this.roomCode}/doors`]: this.doors,
      [`rooms/${this.roomCode}/bullets`]: {},
      [`rooms/${this.roomCode}/emotes`]: {},
      [`rooms/${this.roomCode}/stations`]: {},
      [`rooms/${this.roomCode}/playersPublic`]: this.playersPublic,
      [`rooms/${this.roomCode}/positions`]: this.positions,
    });
  }

  private countBots(): number {
    return Object.values(this.playersPublic).filter((p) => p.isBot).length;
  }

  private async pushAllPlayers(): Promise<void> {
    const updates: Record<string, unknown> = {
      [`rooms/${this.roomCode}/playersPublic`]: this.playersPublic,
      [`rooms/${this.roomCode}/positions`]: this.positions,
    };
    for (const [uid, priv] of Object.entries(this.playersPrivate)) {
      updates[`rooms/${this.roomCode}/playersPrivate/${uid}`] = priv;
    }
    await this.transport.patch(updates);
  }

  private syncOnlineFlags(): void {
    let changed = false;
    for (const [uid, pub] of Object.entries(this.playersPublic)) {
      if (pub.isBot) continue;
      const online = this.onlineMap[uid] !== false;
      if (pub.online !== online) {
        pub.online = online;
        changed = true;
        if (!online) {
          // Release any station lock held by disconnected player
          for (const [stId, st] of Object.entries(this.stations)) {
            if (st.lockedBy === uid) {
              delete this.stations[stId];
              this.transport.del(`rooms/${this.roomCode}/stations/${stId}`).catch(() => {});
            }
          }
        }
      }
    }
    if (changed) {
      this.transport.write(`rooms/${this.roomCode}/playersPublic`, this.playersPublic).catch(() => {});
    }
  }

  private tick(): void {
    if (!this.running) return;
    const nowPerf = performance.now();
    const dt = Math.min(0.05, Math.max(0.005, (nowPerf - this.lastTickMs) / 1000));
    this.lastTickMs = nowPerf;
    const serverNow = this.transport.getServerNow();

    // Heartbeat every 2s
    if (serverNow - this.lastHeartbeatMs >= 2000) {
      this.lastHeartbeatMs = serverNow;
      this.transport
        .write(`rooms/${this.roomCode}/hostHeartbeat`, {
          hostSessionId: this.sessionId,
          t: serverNow,
        })
        .catch(() => {});
    }

    // Snapshot every 5s during active match
    if (
      (this.meta.phase === 'playing' || this.meta.phase === 'reveal') &&
      serverNow - this.lastSnapshotMs >= 5000
    ) {
      this.lastSnapshotMs = serverNow;
      const snap: HostSnapshot = {
        savedAt: serverNow,
        meta: this.meta,
        settings: this.settings,
        playersPublic: this.playersPublic,
        playersPrivate: this.playersPrivate,
        positions: this.positions,
        doors: this.doors,
        stations: this.stations,
      };
      this.transport.write(`rooms/${this.roomCode}/hostSnapshot`, snap).catch(() => {});
    }

    // Phase transitions
    if (this.meta.phase === 'reveal' && serverNow >= this.meta.revealEndsAt) {
      this.meta.phase = 'playing';
      this.transport.write(`rooms/${this.roomCode}/meta`, this.meta).catch(() => {});
    }
    if (this.meta.phase === 'resuming' && serverNow >= this.meta.resumeEndsAt) {
      this.meta.phase = 'playing';
      this.transport.write(`rooms/${this.roomCode}/meta`, this.meta).catch(() => {});
    }

    if (this.meta.phase !== 'playing') return;

    // Build solid/blocker arrays for authoritative physics
    const solids: Rect[] = [...GAME_MAP.walls];
    const sightBlockers: Rect[] = [...GAME_MAP.walls];
    const bulletBlockers: Rect[] = [...GAME_MAP.walls];
    for (const p of GAME_MAP.props) {
      if (p.kind !== 'stage') solids.push(p);
      if (p.blocksSight) sightBlockers.push(p);
      if (p.blocksBullets) bulletBlockers.push(p);
    }

    // Door authoritative auto-close + hold-open if someone is inside doorway
    let doorsDirty = false;
    const allPosList = Object.values(this.positions);
    for (const d of GAME_MAP.doors) {
      const ds = this.doors[d.id];
      if (!ds) continue;
      if (ds.state === 'open') {
        if (serverNow >= ds.closesAt) {
          const occupied = isAnyPlayerInDoorway(d, allPosList, GAME_MAP.playerRadius);
          if (occupied) {
            if (!ds.holding) {
              ds.holding = true;
              doorsDirty = true;
            }
          } else if (serverNow - ds.lastChangedAt >= DOOR_COOLDOWN_MS) {
            ds.state = 'locked';
            ds.holding = false;
            ds.lastChangedAt = serverNow;
            doorsDirty = true;
          }
        }
      }
      if (deriveDoorStatus(ds, serverNow).solid) {
        solids.push(d);
        sightBlockers.push(d);
        bulletBlockers.push(d);
      }
    }
    if (doorsDirty) {
      this.transport.write(`rooms/${this.roomCode}/doors`, this.doors).catch(() => {});
    }

    // HP regen if enabled
    if (this.settings.hpRegenEnabled) {
      let regenDirty = false;
      for (const [uid, pub] of Object.entries(this.playersPublic)) {
        if (!pub.alive || this.playersPrivate[uid]?.role !== 'survivor') continue;
        if (pub.hp < pub.maxHp) {
          pub.hp = Math.min(pub.maxHp, pub.hp + this.settings.hpRegenPerSec * dt);
          regenDirty = true;
        }
      }
      if (regenDirty && serverNow - this.lastPosSyncAt >= 900) {
        this.lastPosSyncAt = serverNow;
        this.transport.write(`rooms/${this.roomCode}/playersPublic`, this.playersPublic).catch(() => {});
      }
    }

    // Step Bots
    this.botCtrl.step({
      map: GAME_MAP,
      nav: this.nav,
      settings: this.settings,
      serverNow,
      dt,
      playersPublic: this.playersPublic,
      playersPrivate: this.playersPrivate,
      positions: this.positions,
      doors: this.doors,
      solids,
      sightBlockers,
      openDoor: (doorId, byUid) => this.handleDoorOpen(byUid, doorId),
      shoot: (uid, angle) => this.handleShoot(uid, angle),
      completeBotTask: (uid, stId, correct) => this.handleBotTaskResult(uid, stId, correct),
      emitBotPosition: (uid, sample) => {
        this.transport.emitPosition(this.roomCode, uid, sample).catch(() => {});
      },
    });

    // Authoritative swept bullet hit detection
    this.stepBullets(serverNow, bulletBlockers);

    // Expire old emotes
    for (const [uid, em] of Object.entries(this.emotes)) {
      if (em.expiresAt <= serverNow) {
        delete this.emotes[uid];
        this.transport.del(`rooms/${this.roomCode}/emotes/${uid}`).catch(() => {});
      }
    }

    // Check Win / Loss conditions (including edge cases)
    this.checkWinConditions(serverNow);
  }

  private stepBullets(serverNow: number, bulletBlockers: Rect[]): void {
    for (const [bid, b] of Object.entries(this.bullets)) {
      if (b.hitAt) {
        if (serverNow > b.hitAt + 250) {
          delete this.bullets[bid];
          this.transport.del(`rooms/${this.roomCode}/bullets/${bid}`).catch(() => {});
        }
        continue;
      }

      const elapsed = Math.max(0, (serverNow - b.startTime) / 1000);
      const dist = b.speed * elapsed;
      const nx = b.originX + Math.cos(b.angle) * dist;
      const ny = b.originY + Math.sin(b.angle) * dist;

      // 1. Check wall / closed door swept segment
      let wallHitT: number | null = null;
      for (let i = 0; i < bulletBlockers.length; i++) {
        const t = raycastSegmentRect(b.lastX, b.lastY, nx, ny, bulletBlockers[i]);
        if (t !== null && (wallHitT === null || t < wallHitT)) wallHitT = t;
      }

      // 2. Check survivor hits with light lag compensation (max 150ms back)
      let hitUid: string | null = null;
      let hitT = wallHitT ?? 2;
      const lagCheckTime = serverNow - Math.min(150, Math.max(0, this.transport.getPing()));

      for (const [uid, pub] of Object.entries(this.playersPublic)) {
        if (!pub.alive || uid === b.ownerUid) continue;
        if (this.playersPrivate[uid]?.role !== 'survivor') continue;

        const targetPos = this.posHistory.sampleAtTime(uid, lagCheckTime) ?? this.positions[uid];
        if (!targetPos) continue;
        const t = raycastSegmentCircle(b.lastX, b.lastY, nx, ny, targetPos.x, targetPos.y, GAME_MAP.playerRadius + 5);
        if (t !== null && t < hitT) {
          hitT = t;
          hitUid = uid;
        }
      }

      if (hitUid) {
        const target = this.playersPublic[hitUid];
        const shielded = target.shieldUntil > serverNow;
        b.hitAt = serverNow;
        b.hitReason = shielded ? 'shield' : 'player';
        this.transport.write(`rooms/${this.roomCode}/bullets/${bid}/hitAt`, serverNow).catch(() => {});
        this.transport.write(`rooms/${this.roomCode}/bullets/${bid}/hitReason`, b.hitReason).catch(() => {});

        if (shielded) {
          this.pushLog('combat', `Shield ${target.nama} memblokir peluru.`);
        } else {
          target.hp = Math.max(0, target.hp - b.damage);
          if (target.hp <= 0) {
            target.alive = false;
            const shooter = this.playersPublic[b.ownerUid];
            if (shooter) shooter.kills += 1;
            this.pushLog('combat', `${target.nama} gugur ditembak oleh ${shooter?.nama ?? 'Impostor'}!`);
          }
          this.transport.write(`rooms/${this.roomCode}/playersPublic`, this.playersPublic).catch(() => {});
        }
        continue;
      }

      if (wallHitT !== null) {
        b.hitAt = serverNow;
        b.hitReason = 'wall';
        this.transport.write(`rooms/${this.roomCode}/bullets/${bid}/hitAt`, serverNow).catch(() => {});
        continue;
      }

      if (dist >= b.maxRange) {
        b.hitAt = serverNow;
        b.hitReason = 'range';
        continue;
      }

      b.lastX = nx;
      b.lastY = ny;
    }
  }

  private async processIntents(uid: string, map: ClientIntentMap): Promise<void> {
    if (map.loginRequest) {
      const req = map.loginRequest;
      // Delete login intent immediately so password never lingers in DB
      await this.transport.del(`rooms/${this.roomCode}/intents/${uid}/loginRequest`);
      await this.handleLoginRequest(uid, req.username, req.password);
    }

    if (map.color) {
      const col = map.color.color;
      await this.transport.del(`rooms/${this.roomCode}/intents/${uid}/color`);
      if (this.playersPublic[uid] && this.meta.phase === 'lobby') {
        this.playersPublic[uid].color = col;
        await this.transport.write(`rooms/${this.roomCode}/playersPublic/${uid}/color`, col);
      }
    }

    if (map.doorOpen) {
      const doorId = map.doorOpen.doorId;
      await this.transport.del(`rooms/${this.roomCode}/intents/${uid}/doorOpen`);
      this.handleDoorOpen(uid, doorId);
    }

    if (map.shoot) {
      const angle = map.shoot.angle;
      await this.transport.del(`rooms/${this.roomCode}/intents/${uid}/shoot`);
      this.handleShoot(uid, angle);
    }

    if (map.shield) {
      await this.transport.del(`rooms/${this.roomCode}/intents/${uid}/shield`);
      this.handleShield(uid);
    }

    if (map.stationLock) {
      const req = map.stationLock;
      await this.transport.del(`rooms/${this.roomCode}/intents/${uid}/stationLock`);
      this.handleStationLock(uid, req.stationId, req.action, req.slotId, req.questionId);
    }

    if (map.quizAnswer) {
      const req = map.quizAnswer;
      await this.transport.del(`rooms/${this.roomCode}/intents/${uid}/quizAnswer`);
      this.handleQuizAnswer(uid, req);
    }

    if (map.emote) {
      const emoteId = map.emote.emoteId;
      await this.transport.del(`rooms/${this.roomCode}/intents/${uid}/emote`);
      this.handleEmote(uid, emoteId);
    }
  }

  private async handleLoginRequest(uid: string, rawUsername: string, rawPassword: string): Promise<void> {
    const now = this.transport.getServerNow();
    const key = sanitizeUsernameKey(rawUsername);

    if (!key || !rawPassword) {
      await this.sendFeedback(uid, { type: 'login_err', message: 'Username dan password wajib diisi.', t: now });
      return;
    }

    const stu = this.students[key];
    if (!stu || !stu.aktif) {
      await this.sendFeedback(uid, { type: 'login_err', message: 'Username tidak ditemukan atau tidak aktif.', t: now });
      return;
    }

    if (stu.lockedUntil && stu.lockedUntil > now) {
      const sisa = Math.ceil((stu.lockedUntil - now) / 1000);
      await this.sendFeedback(uid, {
        type: 'login_err',
        message: `Akun dikunci sementara karena terlalu banyak salah password. Coba lagi dalam ${sisa} detik.`,
        t: now,
      });
      return;
    }

    const valid = await verifyPasswordHash(rawPassword, stu.salt, stu.passHash);
    if (!valid) {
      stu.failCount = (stu.failCount ?? 0) + 1;
      if (stu.failCount >= LOCKOUT_FAILS) {
        stu.lockedUntil = now + LOCKOUT_MS;
        stu.failCount = 0;
        await this.transport.write(`students/${key}`, stu);
        this.pushLog('security', `Username ${stu.username} dikunci 5 menit (5x salah password).`);
        await this.sendFeedback(uid, {
          type: 'login_err',
          message: 'Password salah 5 kali. Username dikunci selama 5 menit.',
          t: now,
        });
      } else {
        await this.transport.write(`students/${key}`, stu);
        await this.sendFeedback(uid, {
          type: 'login_err',
          message: `Password salah (${stu.failCount}/${LOCKOUT_FAILS}).`,
          t: now,
        });
      }
      return;
    }

    // Success: reset fail count
    stu.failCount = 0;
    stu.lockedUntil = 0;
    await this.transport.write(`students/${key}`, stu);

    // Reconnect by USERNAME (detach old uid if device changed)
    const oldUid = this.usernameToUid.get(key);
    let carriedPub: PlayerPublic | undefined;
    let carriedPriv: PlayerPrivate | undefined;
    let carriedPos: PositionSample | undefined;

    if (oldUid && oldUid !== uid && this.playersPublic[oldUid]) {
      carriedPub = { ...this.playersPublic[oldUid], uid, online: true };
      carriedPriv = this.playersPrivate[oldUid];
      carriedPos = this.positions[oldUid];
      delete this.playersPublic[oldUid];
      delete this.playersPrivate[oldUid];
      delete this.positions[oldUid];
      await this.transport.del(`rooms/${this.roomCode}/playersPublic/${oldUid}`);
      await this.transport.del(`rooms/${this.roomCode}/playersPrivate/${oldUid}`);
      await this.sendFeedback(oldUid, { type: 'kicked', message: 'Akun ini login dari perangkat lain.', t: now });
      this.pushLog('login', `${stu.nama} pindah perangkat (${oldUid.slice(-4)} -> ${uid.slice(-4)}).`);
    } else if (!this.playersPublic[uid] && Object.keys(this.playersPublic).length >= MAX_PLAYERS) {
      await this.sendFeedback(uid, { type: 'login_err', message: 'Room penuh (maksimal 10 pemain).', t: now });
      return;
    }

    const idx = Object.keys(this.playersPublic).length;
    const sp = GAME_MAP.spawns[idx % GAME_MAP.spawns.length];

    const pub: PlayerPublic = carriedPub ?? {
      uid,
      username: stu.username,
      nama: stu.nama,
      kelas: stu.kelas,
      color: PLAYER_COLORS[idx % PLAYER_COLORS.length].id,
      hp: this.settings.maxHp,
      maxHp: this.settings.maxHp,
      alive: true,
      online: true,
      isBot: false,
      shieldUntil: 0,
      boostUntil: 0,
      boostMult: 1,
      slowUntil: 0,
      taskCooldownUntil: 0,
      tasksSolved: 0,
      kills: 0,
      joinedAt: now,
    };
    const priv: PlayerPrivate = carriedPriv ?? {
      role: 'survivor',
      shootCooldownUntil: 0,
      shieldCooldownUntil: 0,
      emoteCooldownUntil: 0,
      solvedQuestionIds: {},
      correctCount: 0,
      wrongCount: 0,
    };
    const pos: PositionSample = carriedPos ?? { x: sp.x, y: sp.y, vx: 0, vy: 0, dir: 0, t: now };

    this.usernameToUid.set(key, uid);
    this.playersPublic[uid] = pub;
    this.playersPrivate[uid] = priv;
    this.positions[uid] = pos;

    await this.transport.patch({
      [`rooms/${this.roomCode}/playersPublic/${uid}`]: pub,
      [`rooms/${this.roomCode}/playersPrivate/${uid}`]: priv,
      [`rooms/${this.roomCode}/positions/${uid}`]: pos,
    });
    await this.sendFeedback(uid, {
      type: 'login_ok',
      message: `Selamat datang, ${stu.nama} (${stu.kelas})!`,
      t: now,
    });
    this.pushLog('login', `${stu.nama} (${stu.kelas}) bergabung ke room.`);
  }

  private handleDoorOpen(uid: string, doorId: string): void {
    const pub = this.playersPublic[uid];
    if (!pub || !pub.alive || this.meta.phase !== 'playing') return;
    if (this.doorLocks.has(doorId)) return; // Per-door lock: ignore simultaneous second request

    const ds = this.doors[doorId];
    if (!ds) return;
    const now = this.transport.getServerNow();
    if (ds.state === 'open') return;
    if (now - ds.lastChangedAt < DOOR_COOLDOWN_MS) return;

    this.doorLocks.add(doorId);
    ds.state = 'open';
    ds.openedAt = now;
    ds.openedBy = uid;
    ds.closesAt = now + this.settings.doorOpenSec * 1000;
    ds.lastChangedAt = now;
    ds.holding = false;

    this.transport
      .write(`rooms/${this.roomCode}/doors/${doorId}`, ds)
      .finally(() => this.doorLocks.delete(doorId));
    this.pushLog('door', `${pub.nama} membuka ${doorId} selama ${this.settings.doorOpenSec} dtk.`);
  }

  private handleShoot(uid: string, angle: number): void {
    if (this.meta.phase !== 'playing') return;
    const pub = this.playersPublic[uid];
    const priv = this.playersPrivate[uid];
    const pos = this.positions[uid];
    if (!pub || !priv || !pos || !pub.alive || priv.role !== 'impostor') return;

    const now = this.transport.getServerNow();
    if (priv.shootCooldownUntil > now) return;

    priv.shootCooldownUntil = now + this.settings.shootCooldownSec * 1000;
    const spreadRad = (this.settings.shootSpreadDeg * Math.PI) / 180;
    const angles = [angle - spreadRad, angle, angle + spreadRad];

    const bulletUpdates: Record<string, unknown> = {
      [`rooms/${this.roomCode}/playersPrivate/${uid}/shootCooldownUntil`]: priv.shootCooldownUntil,
    };

    for (const a of angles) {
      const bid = generateId('blt');
      const ox = pos.x + Math.cos(a) * 20;
      const oy = pos.y + Math.sin(a) * 20;
      const ev: BulletEvent = {
        id: bid,
        ownerUid: uid,
        originX: ox,
        originY: oy,
        angle: a,
        speed: this.settings.bulletSpeed,
        maxRange: this.settings.bulletMaxRange,
        damage: this.settings.bulletDamage,
        startTime: now,
      };
      this.bullets[bid] = { ...ev, lastX: ox, lastY: oy };
      bulletUpdates[`rooms/${this.roomCode}/bullets/${bid}`] = ev;
    }

    this.transport.patch(bulletUpdates).catch(() => {});
  }

  private handleShield(uid: string): void {
    if (this.meta.phase !== 'playing') return;
    const pub = this.playersPublic[uid];
    const priv = this.playersPrivate[uid];
    if (!pub || !priv || !pub.alive || priv.role !== 'survivor') return;

    const now = this.transport.getServerNow();
    if (priv.shieldCooldownUntil > now) return;

    pub.shieldUntil = now + this.settings.shieldDurationSec * 1000;
    priv.shieldCooldownUntil = now + this.settings.shieldCooldownSec * 1000;

    this.transport
      .patch({
        [`rooms/${this.roomCode}/playersPublic/${uid}/shieldUntil`]: pub.shieldUntil,
        [`rooms/${this.roomCode}/playersPrivate/${uid}/shieldCooldownUntil`]: priv.shieldCooldownUntil,
      })
      .catch(() => {});
  }

  private handleStationLock(
    uid: string,
    stationId: string,
    action: 'open' | 'close',
    slotId?: string,
    questionId?: string
  ): void {
    const now = this.transport.getServerNow();
    const cur = this.stations[stationId];
    if (action === 'open') {
      if (cur && cur.lockedBy && cur.lockedBy !== uid && now - cur.lockedAt < 60000) return;
      const next: StationLockState = {
        lockedBy: uid,
        lockedByName: this.playersPublic[uid]?.nama ?? '',
        lockedAt: now,
        slotId,
        questionId,
      };
      this.stations[stationId] = next;
      this.transport.write(`rooms/${this.roomCode}/stations/${stationId}`, next).catch(() => {});
    } else if (cur && cur.lockedBy === uid) {
      delete this.stations[stationId];
      this.transport.del(`rooms/${this.roomCode}/stations/${stationId}`).catch(() => {});
    }
  }

  private handleQuizAnswer(
    uid: string,
    req: NonNullable<ClientIntentMap['quizAnswer']>
  ): void {
    if (this.meta.phase !== 'playing') return;
    if (this.processedAnswerIds.has(req.answerId)) return; // Idempotent!
    this.processedAnswerIds.add(req.answerId);

    const pub = this.playersPublic[uid];
    const priv = this.playersPrivate[uid];
    if (!pub || !priv || !pub.alive) return;

    const now = this.transport.getServerNow();
    // Release station lock
    if (this.stations[req.stationId]?.lockedBy === uid) {
      delete this.stations[req.stationId];
      this.transport.del(`rooms/${this.roomCode}/stations/${req.stationId}`).catch(() => {});
    }

    const key = this.answerKeys[req.slotId]?.[req.questionId];
    const correct = !!key && key.correctIndex === req.selectedIndex;

    if (correct) {
      priv.correctCount += 1;
      priv.solvedQuestionIds[req.questionId] = true;
      this.applySpeedBoost(pub, now);

      if (priv.role === 'survivor') {
        pub.tasksSolved += 1;
        this.meta.taskProgress = Math.min(this.meta.taskGoal, this.meta.taskProgress + 1);
      }

      this.pushLog('quiz', `${pub.nama} menjawab BENAR${priv.role === 'survivor' ? ` (Task ${this.meta.taskProgress}/${this.meta.taskGoal})` : ' (Boost Impostor)'}.`);
      this.sendFeedback(uid, {
        type: 'quiz_result',
        correct: true,
        stationId: req.stationId,
        answerId: req.answerId,
        boostUntil: pub.boostUntil,
        message: `Benar! Kecepatan meningkat selama ${this.settings.boostDurationSec} detik.`,
        t: now,
      });
    } else {
      priv.wrongCount += 1;
      let penaltyText = 'Coba lagi di stasiun lain.';
      if (this.settings.wrongPenalty === 'slow') {
        pub.slowUntil = now + 5000;
        penaltyText = 'Salah! Kecepatan turun 0.8x selama 5 detik.';
      } else if (this.settings.wrongPenalty === 'cooldown') {
        pub.taskCooldownUntil = now + 10000;
        penaltyText = 'Salah! Cooldown task selama 10 detik.';
      }
      this.pushLog('quiz', `${pub.nama} menjawab SALAH.`);
      this.sendFeedback(uid, {
        type: 'quiz_result',
        correct: false,
        stationId: req.stationId,
        answerId: req.answerId,
        message: penaltyText,
        t: now,
      });
    }

    this.transport
      .patch({
        [`rooms/${this.roomCode}/playersPublic/${uid}`]: pub,
        [`rooms/${this.roomCode}/playersPrivate/${uid}`]: priv,
        [`rooms/${this.roomCode}/meta`]: this.meta,
      })
      .catch(() => {});
  }

  private handleBotTaskResult(uid: string, _stationId: string, correct: boolean): void {
    const pub = this.playersPublic[uid];
    const priv = this.playersPrivate[uid];
    if (!pub || !priv || !pub.alive || this.meta.phase !== 'playing') return;
    const now = this.transport.getServerNow();

    if (correct) {
      priv.correctCount += 1;
      this.applySpeedBoost(pub, now);
      if (priv.role === 'survivor') {
        pub.tasksSolved += 1;
        this.meta.taskProgress = Math.min(this.meta.taskGoal, this.meta.taskProgress + 1);
      }
      this.transport
        .patch({
          [`rooms/${this.roomCode}/playersPublic/${uid}`]: pub,
          [`rooms/${this.roomCode}/meta`]: this.meta,
        })
        .catch(() => {});
    } else if (this.settings.wrongPenalty === 'slow') {
      pub.slowUntil = now + 5000;
      this.transport.write(`rooms/${this.roomCode}/playersPublic/${uid}/slowUntil`, pub.slowUntil).catch(() => {});
    }
  }

  private applySpeedBoost(pub: PlayerPublic, now: number): void {
    const durMs = this.settings.boostDurationSec * 1000;
    if (this.settings.boostStackable && pub.boostUntil > now) {
      pub.boostMult = Math.min(this.settings.boostMaxMultiplier, pub.boostMult + (this.settings.boostMultiplier - 1));
      pub.boostUntil = Math.max(pub.boostUntil, now + durMs);
    } else {
      pub.boostMult = Math.min(this.settings.boostMaxMultiplier, this.settings.boostMultiplier);
      pub.boostUntil = now + durMs;
    }
  }

  private handleEmote(uid: string, emoteId: EmoteEvent['emoteId']): void {
    if (!this.settings.emotesEnabled || this.meta.phase !== 'playing') return;
    const pub = this.playersPublic[uid];
    const priv = this.playersPrivate[uid];
    if (!pub || !priv || !pub.alive) return;
    const now = this.transport.getServerNow();
    if (priv.emoteCooldownUntil > now) return;

    priv.emoteCooldownUntil = now + 3000;
    const ev: EmoteEvent = { uid, emoteId, expiresAt: now + 2000 };
    this.emotes[uid] = ev;
    this.transport.write(`rooms/${this.roomCode}/emotes/${uid}`, ev).catch(() => {});
    this.pushLog('emote', `${pub.nama} mengirim emote ${emoteId}.`);
  }

  private checkWinConditions(serverNow: number): void {
    const entries = Object.entries(this.playersPublic);
    if (entries.length === 0) {
      this.finishMatch('draw', 'Tidak ada pemain tersisa di room.');
      return;
    }

    const survivors = entries.filter(([uid]) => this.playersPrivate[uid]?.role === 'survivor');
    const impostors = entries.filter(([uid]) => this.playersPrivate[uid]?.role === 'impostor');

    const aliveSurvivors = survivors.filter(([, p]) => p.alive);
    const onlineAliveSurvivors = aliveSurvivors.filter(([, p]) => p.online || p.isBot);
    const onlineImpostors = impostors.filter(([, p]) => p.alive && (p.online || p.isBot));

    // Edge case: task completed at same moment as all survivors down
    if (this.meta.taskProgress >= this.meta.taskGoal) {
      if (aliveSurvivors.length >= 1) {
        this.finishMatch('survivor', 'Semua task selesai dengan survivor masih bertahan!');
      } else {
        this.finishMatch('impostor', 'Task selesai tepat setelah seluruh survivor gugur.');
      }
      return;
    }

    if (aliveSurvivors.length === 0 && survivors.length > 0) {
      this.finishMatch('impostor', 'Seluruh survivor telah gugur!');
      return;
    }

    if (this.settings.roundTimerEnabled && this.meta.roundEndsAt > 0 && serverNow >= this.meta.roundEndsAt) {
      this.finishMatch('impostor', 'Waktu ronde habis sebelum task selesai.');
      return;
    }

    // Edge case: all survivors offline
    if (survivors.length > 0 && onlineAliveSurvivors.length === 0) {
      this.finishMatch('impostor', 'Seluruh survivor terputus dari koneksi.');
      return;
    }

    // Edge case: all impostors offline
    if (impostors.length > 0 && onlineImpostors.length === 0) {
      this.finishMatch('survivor', 'Seluruh impostor terputus dari koneksi.');
    }
  }

  private async finishMatch(winner: 'survivor' | 'impostor' | 'draw', reason: string): Promise<void> {
    if (this.meta.phase === 'ended') return;
    const now = this.transport.getServerNow();
    this.meta.phase = 'ended';
    this.meta.winner = winner;
    this.meta.winReason = reason;

    await this.transport.write(`rooms/${this.roomCode}/meta`, this.meta);
    this.pushLog('win', `Match selesai — Pemenang: ${winner.toUpperCase()} (${reason})`);

    // Save result record ONLY if not a trial match with bots/admin
    if (!this.meta.isTrialMatch) {
      const result: MatchResultRecord = {
        id: this.meta.matchId,
        matchId: this.meta.matchId,
        roomCode: this.roomCode,
        endedAt: now,
        winner,
        winReason: reason,
        isTrialMatch: false,
        scores: Object.values(this.playersPublic).map((pub) => {
          const priv = this.playersPrivate[pub.uid];
          const correct = priv?.correctCount ?? 0;
          const wrong = priv?.wrongCount ?? 0;
          const winBonus =
            (winner === 'survivor' && priv?.role === 'survivor') ||
            (winner === 'impostor' && priv?.role === 'impostor')
              ? 30
              : 0;
          return {
            username: pub.username,
            nama: pub.nama,
            kelas: pub.kelas,
            role: priv?.role ?? 'survivor',
            correct,
            wrong,
            tasksSolved: pub.tasksSolved,
            kills: pub.kills,
            alive: pub.alive,
            score: correct * 10 + pub.kills * 15 + winBonus - wrong * 2,
          };
        }),
      };
      await this.transport.write(`results/${result.id}`, result);
    }
  }

  private async sendFeedback(uid: string, fb: Parameters<GameTransport['write']>[1]): Promise<void> {
    await this.transport.write(`rooms/${this.roomCode}/feedback/${uid}`, fb).catch(() => {});
  }

  private pushLog(type: MatchLogEntry['type'], message: string): void {
    const entry: MatchLogEntry = {
      id: generateId('log'),
      t: this.transport.getServerNow(),
      type,
      message,
    };
    this.callbacks.onLog?.(entry);
    this.transport.write(`matchLogs/${this.roomCode}/${entry.id}`, entry).catch(() => {});
  }
}
