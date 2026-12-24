import {
  get,
  onDisconnect,
  onValue,
  ref,
  remove,
  set,
  update,
} from 'firebase/database';
import {
  signInAnonymously,
  signInWithEmailAndPassword,
  signOut,
} from 'firebase/auth';
import {
  BulletEvent,
  ClientIntentMap,
  DoorState,
  EmoteEvent,
  GameSettings,
  HostHeartbeat,
  HostSnapshot,
  MatchLogEntry,
  MatchResultRecord,
  PlayerFeedback,
  PlayerPrivate,
  PlayerPublic,
  PositionSample,
  QuizAnswerKey,
  QuizQuestionPublic,
  RoomMeta,
  StationLockState,
  StudentRecord,
  SubjectSlot,
} from '../game/types';
import { ADMIN_EMAIL, getFirebaseBundle, isFirebaseConfigured } from './firebaseClient';
import { generateId } from './crypto';

export type TransportMode = 'firebase' | 'local';
export type Unsubscribe = () => void;

const LOCAL_STORAGE_PREFIX = 'qs_db_v1_';
const LOCAL_CHANNEL_NAME = 'quiz_survivor_rtdb_v1';

/**
 * Helper to deep-get / deep-set / deep-update in a JSON tree (for LocalTransport).
 */
function splitPath(path: string): string[] {
  return path.split('/').filter(Boolean);
}

function clone<T>(v: T): T {
  return v === undefined ? v : JSON.parse(JSON.stringify(v));
}

function getAtPath(root: Record<string, unknown>, path: string): unknown {
  const parts = splitPath(path);
  let cur: unknown = root;
  for (const p of parts) {
    if (cur === null || typeof cur !== 'object') return null;
    cur = (cur as Record<string, unknown>)[p];
  }
  return cur === undefined ? null : clone(cur);
}

function setAtPath(root: Record<string, unknown>, path: string, val: unknown): void {
  const parts = splitPath(path);
  if (parts.length === 0) return;
  let cur: Record<string, unknown> = root;
  for (let i = 0; i < parts.length - 1; i++) {
    const p = parts[i];
    if (!cur[p] || typeof cur[p] !== 'object') {
      cur[p] = {};
    }
    cur = cur[p] as Record<string, unknown>;
  }
  const last = parts[parts.length - 1];
  if (val === null || val === undefined) {
    delete cur[last];
  } else {
    cur[last] = clone(val);
  }
}

export class GameTransport {
  public readonly mode: TransportMode;
  private serverTimeOffset = 0;
  private currentUid = '';
  private pingMs = 12;
  private pingListeners = new Set<(ms: number) => void>();

  // Local mode backing store + cross-tab BroadcastChannel
  private localDb: Record<string, unknown> = {};
  private localChannel: BroadcastChannel | null = null;
  private localSubs = new Map<string, Set<(val: unknown) => void>>();
  private localUidKey = 'qs_local_uid';
  private saveDebounce: number | null = null;

  constructor(forcedMode?: TransportMode) {
    this.mode = forcedMode ?? (isFirebaseConfigured() ? 'firebase' : 'local');
    if (this.mode === 'local') {
      this.initLocalStore();
    } else {
      this.initFirebaseClock();
    }
  }

  private initLocalStore(): void {
    try {
      const saved = localStorage.getItem(`${LOCAL_STORAGE_PREFIX}root`);
      if (saved) {
        this.localDb = JSON.parse(saved);
      }
    } catch {
      this.localDb = {};
    }

    if (typeof BroadcastChannel !== 'undefined') {
      this.localChannel = new BroadcastChannel(LOCAL_CHANNEL_NAME);
      this.localChannel.onmessage = (ev) => {
        const msg = ev.data as { kind: string; path?: string; val?: unknown; updates?: Record<string, unknown>; ts?: number };
        if (msg.kind === 'set' && msg.path !== undefined) {
          setAtPath(this.localDb, msg.path, msg.val);
          this.notifyLocal(msg.path);
          if (msg.ts) this.recordPing(Date.now() - msg.ts);
        } else if (msg.kind === 'update' && msg.updates) {
          for (const [p, v] of Object.entries(msg.updates)) {
            setAtPath(this.localDb, p, v);
            this.notifyLocal(p);
          }
          if (msg.ts) this.recordPing(Date.now() - msg.ts);
        } else if (msg.kind === 'ping_req') {
          this.localChannel?.postMessage({ kind: 'ping_res', ts: msg.ts });
        } else if (msg.kind === 'ping_res' && msg.ts) {
          this.recordPing(Date.now() - msg.ts);
        }
      };
    }

    let uid = sessionStorage.getItem(this.localUidKey);
    if (!uid) {
      uid = generateId('local');
      sessionStorage.setItem(this.localUidKey, uid);
    }
    this.currentUid = uid;
  }

  private persistLocal(): void {
    if (this.saveDebounce !== null) return;
    this.saveDebounce = window.setTimeout(() => {
      this.saveDebounce = null;
      try {
        // Persist non-ephemeral data (skip high-frequency positions/bullets to keep localStorage fast)
        const copy = clone(this.localDb);
        const rooms = copy.rooms as Record<string, Record<string, unknown>> | undefined;
        if (rooms) {
          for (const code of Object.keys(rooms)) {
            delete rooms[code].positions;
            delete rooms[code].bullets;
          }
        }
        localStorage.setItem(`${LOCAL_STORAGE_PREFIX}root`, JSON.stringify(copy));
      } catch {
        // Ignore storage quota errors
      }
    }, 450);
  }

  private notifyLocal(changedPath: string): void {
    for (const [subPath, listeners] of this.localSubs.entries()) {
      if (
        changedPath === subPath ||
        changedPath.startsWith(`${subPath}/`) ||
        subPath.startsWith(`${changedPath}/`)
      ) {
        const val = getAtPath(this.localDb, subPath);
        for (const cb of listeners) {
          try {
            cb(val);
          } catch (err) {
            console.error('Local listener error:', err);
          }
        }
      }
    }
  }

  private initFirebaseClock(): void {
    const fb = getFirebaseBundle();
    if (!fb) return;
    const offsetRef = ref(fb.db, '.info/serverTimeOffset');
    onValue(offsetRef, (snap) => {
      const val = snap.val();
      if (typeof val === 'number') {
        this.serverTimeOffset = val;
      }
    });
  }

  private recordPing(ms: number): void {
    this.pingMs = Math.max(1, Math.min(9999, Math.round(ms)));
    for (const cb of this.pingListeners) cb(this.pingMs);
  }

  getPing(): number {
    return this.pingMs;
  }

  onPing(cb: (ms: number) => void): Unsubscribe {
    this.pingListeners.add(cb);
    cb(this.pingMs);
    return () => this.pingListeners.delete(cb);
  }

  async measurePing(roomCode: string): Promise<number> {
    const start = performance.now();
    if (this.mode === 'local') {
      const ms = Math.max(1, Math.round(performance.now() - start + 2));
      this.recordPing(ms);
      return ms;
    }
    try {
      await this.read(`rooms/${roomCode}/hostHeartbeat`);
      const ms = Math.round(performance.now() - start);
      this.recordPing(ms);
      return ms;
    } catch {
      return this.pingMs;
    }
  }

  getServerNow(): number {
    return Date.now() + this.serverTimeOffset;
  }

  getUid(): string {
    return this.currentUid;
  }

  async ensureAnonymousAuth(): Promise<string> {
    if (this.mode === 'local') {
      if (!this.currentUid) {
        this.currentUid = generateId('stu');
        sessionStorage.setItem(this.localUidKey, this.currentUid);
      }
      return this.currentUid;
    }

    const fb = getFirebaseBundle();
    if (!fb) throw new Error('Konfigurasi Firebase belum diisi.');
    if (fb.auth.currentUser && fb.auth.currentUser.isAnonymous) {
      this.currentUid = fb.auth.currentUser.uid;
      return this.currentUid;
    }
    const cred = await signInAnonymously(fb.auth);
    this.currentUid = cred.user.uid;
    return this.currentUid;
  }

  async signInAdmin(username: string, password: string): Promise<{ ok: boolean; error?: string; uid?: string }> {
    const clean = username.trim().toLowerCase();
    if (clean !== 'admin') {
      return { ok: false, error: 'Username admin harus "admin".' };
    }

    if (this.mode === 'local') {
      this.currentUid = 'admin_host_local';
      sessionStorage.setItem(this.localUidKey, this.currentUid);
      return { ok: true, uid: this.currentUid };
    }

    const fb = getFirebaseBundle();
    if (!fb) return { ok: false, error: 'Konfigurasi Firebase belum diisi.' };
    if (!password) return { ok: false, error: 'Password admin wajib diisi.' };

    try {
      const cred = await signInWithEmailAndPassword(fb.auth, ADMIN_EMAIL, password);
      this.currentUid = cred.user.uid;
      return { ok: true, uid: this.currentUid };
    } catch (err: unknown) {
      const code = (err as { code?: string })?.code ?? '';
      if (code === 'auth/invalid-credential' || code === 'auth/wrong-password' || code === 'auth/user-not-found') {
        return { ok: false, error: 'Password salah atau akun admin@quizsurvivor.app belum dibuat di Firebase Console.' };
      }
      return { ok: false, error: 'Gagal login admin ke Firebase Auth. Periksa koneksi internet Anda.' };
    }
  }

  async signOutUser(): Promise<void> {
    if (this.mode === 'firebase') {
      const fb = getFirebaseBundle();
      if (fb) {
        try {
          await signOut(fb.auth);
        } catch {
          // ignore
        }
      }
    }
  }

  async read<T = unknown>(path: string): Promise<T | null> {
    if (this.mode === 'local') {
      return getAtPath(this.localDb, path) as T | null;
    }
    const fb = getFirebaseBundle();
    if (!fb) throw new Error('Firebase belum siap.');
    const snap = await get(ref(fb.db, path));
    return snap.exists() ? (snap.val() as T) : null;
  }

  async write(path: string, value: unknown): Promise<void> {
    if (this.mode === 'local') {
      setAtPath(this.localDb, path, value);
      this.notifyLocal(path);
      this.localChannel?.postMessage({ kind: 'set', path, val: value, ts: Date.now() });
      if (!path.includes('/positions/') && !path.includes('/bullets')) {
        this.persistLocal();
      }
      return;
    }
    const fb = getFirebaseBundle();
    if (!fb) throw new Error('Firebase belum siap.');
    await set(ref(fb.db, path), value);
  }

  async patch(updates: Record<string, unknown>): Promise<void> {
    if (this.mode === 'local') {
      let shouldPersist = false;
      for (const [p, v] of Object.entries(updates)) {
        setAtPath(this.localDb, p, v);
        this.notifyLocal(p);
        if (!p.includes('/positions/') && !p.includes('/bullets')) shouldPersist = true;
      }
      this.localChannel?.postMessage({ kind: 'update', updates, ts: Date.now() });
      if (shouldPersist) this.persistLocal();
      return;
    }
    const fb = getFirebaseBundle();
    if (!fb) throw new Error('Firebase belum siap.');
    await update(ref(fb.db), updates);
  }

  async del(path: string): Promise<void> {
    if (this.mode === 'local') {
      setAtPath(this.localDb, path, null);
      this.notifyLocal(path);
      this.localChannel?.postMessage({ kind: 'set', path, val: null, ts: Date.now() });
      this.persistLocal();
      return;
    }
    const fb = getFirebaseBundle();
    if (!fb) throw new Error('Firebase belum siap.');
    await remove(ref(fb.db, path));
  }

  subscribe<T = unknown>(path: string, cb: (val: T | null) => void): Unsubscribe {
    if (this.mode === 'local') {
      let setRef = this.localSubs.get(path);
      if (!setRef) {
        setRef = new Set();
        this.localSubs.set(path, setRef);
      }
      const wrapped = (v: unknown) => cb(v as T | null);
      setRef.add(wrapped);
      // Emit initial snapshot asynchronously to mirror RTDB behavior
      queueMicrotask(() => {
        if (setRef?.has(wrapped)) {
          cb(getAtPath(this.localDb, path) as T | null);
        }
      });
      return () => {
        setRef?.delete(wrapped);
        if (setRef && setRef.size === 0) this.localSubs.delete(path);
      };
    }

    const fb = getFirebaseBundle();
    if (!fb) return () => {};
    const dbRef = ref(fb.db, path);
    return onValue(
      dbRef,
      (snap) => {
        cb(snap.exists() ? (snap.val() as T) : null);
      },
      (err) => {
        console.error(`RTDB listen error pada ${path}:`, err);
      }
    );
  }

  setupPresence(roomCode: string, uid: string): void {
    if (this.mode === 'local') {
      this.write(`rooms/${roomCode}/online/${uid}`, true).catch(() => {});
      const onUnload = () => {
        this.write(`rooms/${roomCode}/online/${uid}`, false).catch(() => {});
      };
      window.addEventListener('beforeunload', onUnload);
      return;
    }
    const fb = getFirebaseBundle();
    if (!fb) return;
    const onlineRef = ref(fb.db, `rooms/${roomCode}/online/${uid}`);
    set(onlineRef, true).catch(() => {});
    onDisconnect(onlineRef).set(false).catch(() => {});
  }

  // Typed convenience shortcuts
  emitPosition(roomCode: string, uid: string, sample: PositionSample): Promise<void> {
    return this.write(`rooms/${roomCode}/positions/${uid}`, sample);
  }

  sendIntent<K extends keyof ClientIntentMap>(
    roomCode: string,
    uid: string,
    key: K,
    payload: ClientIntentMap[K]
  ): Promise<void> {
    return this.write(`rooms/${roomCode}/intents/${uid}/${key}`, payload);
  }

  // Typed subscription helpers for clarity
  subRoomMeta(code: string, cb: (v: RoomMeta | null) => void) {
    return this.subscribe<RoomMeta>(`rooms/${code}/meta`, cb);
  }
  subSettings(code: string, cb: (v: GameSettings | null) => void) {
    return this.subscribe<GameSettings>(`rooms/${code}/settings`, cb);
  }
  subPlayersPublic(code: string, cb: (v: Record<string, PlayerPublic> | null) => void) {
    return this.subscribe<Record<string, PlayerPublic>>(`rooms/${code}/playersPublic`, cb);
  }
  subPlayerPrivate(code: string, uid: string, cb: (v: PlayerPrivate | null) => void) {
    return this.subscribe<PlayerPrivate>(`rooms/${code}/playersPrivate/${uid}`, cb);
  }
  subPositions(code: string, cb: (v: Record<string, PositionSample> | null) => void) {
    return this.subscribe<Record<string, PositionSample>>(`rooms/${code}/positions`, cb);
  }
  subDoors(code: string, cb: (v: Record<string, DoorState> | null) => void) {
    return this.subscribe<Record<string, DoorState>>(`rooms/${code}/doors`, cb);
  }
  subStations(code: string, cb: (v: Record<string, StationLockState> | null) => void) {
    return this.subscribe<Record<string, StationLockState>>(`rooms/${code}/stations`, cb);
  }
  subBullets(code: string, cb: (v: Record<string, BulletEvent> | null) => void) {
    return this.subscribe<Record<string, BulletEvent>>(`rooms/${code}/bullets`, cb);
  }
  subEmotes(code: string, cb: (v: Record<string, EmoteEvent> | null) => void) {
    return this.subscribe<Record<string, EmoteEvent>>(`rooms/${code}/emotes`, cb);
  }
  subHeartbeat(code: string, cb: (v: HostHeartbeat | null) => void) {
    return this.subscribe<HostHeartbeat>(`rooms/${code}/hostHeartbeat`, cb);
  }
  subFeedback(code: string, uid: string, cb: (v: PlayerFeedback | null) => void) {
    return this.subscribe<PlayerFeedback>(`rooms/${code}/feedback/${uid}`, cb);
  }
  subStudents(cb: (v: Record<string, StudentRecord> | null) => void) {
    return this.subscribe<Record<string, StudentRecord>>('students', cb);
  }
  subSubjects(cb: (v: Record<string, SubjectSlot> | null) => void) {
    return this.subscribe<Record<string, SubjectSlot>>('subjects', cb);
  }
  subQuestions(slotId: string, cb: (v: Record<string, QuizQuestionPublic> | null) => void) {
    return this.subscribe<Record<string, QuizQuestionPublic>>(`questions/${slotId}`, cb);
  }
  subAnswerKeys(slotId: string, cb: (v: Record<string, QuizAnswerKey> | null) => void) {
    return this.subscribe<Record<string, QuizAnswerKey>>(`answerKeys/${slotId}`, cb);
  }
  subResults(cb: (v: Record<string, MatchResultRecord> | null) => void) {
    return this.subscribe<Record<string, MatchResultRecord>>('results', cb);
  }
  subMatchLogs(code: string, cb: (v: Record<string, MatchLogEntry> | null) => void) {
    return this.subscribe<Record<string, MatchLogEntry>>(`matchLogs/${code}`, cb);
  }
  subSnapshot(code: string) {
    return this.read<HostSnapshot>(`rooms/${code}/hostSnapshot`);
  }
}

export const defaultTransport = new GameTransport();
