export type Role = 'survivor' | 'impostor' | 'spectator';
export type MatchPhase = 'lobby' | 'reveal' | 'playing' | 'paused_host' | 'resuming' | 'ended';
export type WrongPenalty = 'none' | 'slow' | 'cooldown';
export type DoorVisualState = 'locked' | 'open' | 'warning' | 'holding';
export type EmoteId = 'thumbs_up' | 'laugh' | 'shock' | 'question' | 'wave' | 'run';

export interface Vec2 {
  x: number;
  y: number;
}

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface RoomDef {
  id: string;
  col: number;
  row: number;
  name: string;
  theme: 'kafetaria' | 'perpustakaan' | 'lab' | 'kelas' | 'aula' | 'uks' | 'gudang' | 'guru' | 'taman';
  bounds: Rect;
  floorColor: string;
  floorAccent: string;
  wallTrim: string;
}

export type PropKind =
  | 'table_wood'
  | 'table_lab'
  | 'counter'
  | 'fridge'
  | 'bookshelf'
  | 'desk'
  | 'teacher_desk'
  | 'board'
  | 'stage'
  | 'pillar'
  | 'bench'
  | 'bed'
  | 'cabinet'
  | 'crate'
  | 'shelf_metal'
  | 'drum'
  | 'sofa'
  | 'pot'
  | 'pond'
  | 'wall';

export interface SolidObject extends Rect {
  id: string;
  roomId: string;
  kind: PropKind;
  label?: string;
  color?: string;
  accent?: string;
  blocksSight: boolean;
  blocksBullets: boolean;
}

export interface DoorDef extends Rect {
  id: string;
  roomA: string;
  roomB: string;
  orientation: 'h' | 'v';
  label: string;
}

export interface DoorState {
  state: 'locked' | 'open';
  openedAt: number;
  openedBy: string;
  closesAt: number;
  lastChangedAt: number;
  holding?: boolean;
}

export interface TaskStationDef {
  id: string;
  roomId: string;
  x: number;
  y: number;
  kind: 'computer' | 'board' | 'panel' | 'microscope' | 'books';
  label: string;
}

export interface StationLockState {
  lockedBy: string | null;
  lockedByName?: string;
  lockedAt: number;
  questionId?: string;
  slotId?: string;
}

export interface MapData {
  width: number;
  height: number;
  playerRadius: number;
  rooms: RoomDef[];
  walls: SolidObject[];
  props: SolidObject[];
  doors: DoorDef[];
  stations: TaskStationDef[];
  spawns: Vec2[];
}

export interface MapValidationResult {
  valid: boolean;
  warnings: string[];
  reachableRooms: number;
  totalRooms: number;
}

export interface PlayerColorOption {
  id: string;
  name: string;
  hex: string;
  visor: string;
}

export const PLAYER_COLORS: PlayerColorOption[] = [
  { id: 'merah', name: 'Merah', hex: '#EF4444', visor: '#BAE6FD' },
  { id: 'biru', name: 'Biru', hex: '#3B82F6', visor: '#E0F2FE' },
  { id: 'hijau', name: 'Hijau', hex: '#10B981', visor: '#ECFDF5' },
  { id: 'kuning', name: 'Kuning', hex: '#F59E0B', visor: '#FEF3C7' },
  { id: 'ungu', name: 'Ungu', hex: '#8B5CF6', visor: '#EDE9FE' },
  { id: 'cyan', name: 'Toska', hex: '#06B6D4', visor: '#CFFAFE' },
  { id: 'jingga', name: 'Jingga', hex: '#F97316', visor: '#FFEDD5' },
  { id: 'merah_muda', name: 'Merah Muda', hex: '#EC4899', visor: '#FCE7F3' },
  { id: 'abu', name: 'Perak', hex: '#94A3B8', visor: '#F1F5F9' },
  { id: 'limau', name: 'Limau', hex: '#84CC16', visor: '#ECFCCB' },
];

export const EMOTE_LIST: { id: EmoteId; symbol: string; label: string }[] = [
  { id: 'thumbs_up', symbol: '👍', label: 'Sip' },
  { id: 'laugh', symbol: '😂', label: 'Haha' },
  { id: 'shock', symbol: '😱', label: 'Kaget' },
  { id: 'question', symbol: '❓', label: 'Apa?' },
  { id: 'wave', symbol: '👋', label: 'Halo' },
  { id: 'run', symbol: '🏃', label: 'Lari!' },
];

export interface PlayerPublic {
  uid: string;
  username: string;
  nama: string;
  kelas: string;
  color: string;
  hp: number;
  maxHp: number;
  alive: boolean;
  online: boolean;
  isBot: boolean;
  isTestAdmin?: boolean;
  shieldUntil: number;
  boostUntil: number;
  boostMult: number;
  slowUntil: number;
  taskCooldownUntil: number;
  tasksSolved: number;
  kills: number;
  joinedAt: number;
}

export interface PlayerPrivate {
  role: Role;
  impostorUids?: string[];
  shootCooldownUntil: number;
  shieldCooldownUntil: number;
  emoteCooldownUntil: number;
  solvedQuestionIds: Record<string, boolean>;
  correctCount: number;
  wrongCount: number;
}

export interface PositionSample {
  x: number;
  y: number;
  vx: number;
  vy: number;
  dir: number;
  t: number;
}

export interface BulletEvent {
  id: string;
  ownerUid: string;
  originX: number;
  originY: number;
  angle: number;
  speed: number;
  maxRange: number;
  damage: number;
  startTime: number;
  hitAt?: number;
  hitReason?: 'wall' | 'door' | 'player' | 'shield' | 'range';
}

export interface EmoteEvent {
  uid: string;
  emoteId: EmoteId;
  expiresAt: number;
}

export interface GameSettings {
  impostorCount: number;
  maxHp: number;
  taskGoal: number;
  roundTimerEnabled: boolean;
  roundTimerSec: number;
  doorOpenSec: number;
  initialOpenDoors: boolean;
  fogEnabled: boolean;
  fogRadius: number;
  baseSpeed: number;
  boostMultiplier: number;
  boostDurationSec: number;
  boostStackable: boolean;
  boostMaxMultiplier: number;
  wrongPenalty: WrongPenalty;
  hpRegenEnabled: boolean;
  hpRegenPerSec: number;
  shootSpreadDeg: number;
  shootCooldownSec: number;
  bulletSpeed: number;
  bulletMaxRange: number;
  bulletDamage: number;
  shieldDurationSec: number;
  shieldCooldownSec: number;
  shieldCanMove: boolean;
  emotesEnabled: boolean;
  activeSlotId: string;
  botAccuracy: number; // 0..1
  botReactionMs: number;
}

export const DEFAULT_SETTINGS: GameSettings = {
  impostorCount: 1,
  maxHp: 100,
  taskGoal: 12,
  roundTimerEnabled: true,
  roundTimerSec: 600,
  doorOpenSec: 30,
  initialOpenDoors: false,
  fogEnabled: true,
  fogRadius: 230,
  baseSpeed: 210,
  boostMultiplier: 1.5,
  boostDurationSec: 8,
  boostStackable: false,
  boostMaxMultiplier: 2.0,
  wrongPenalty: 'slow',
  hpRegenEnabled: false,
  hpRegenPerSec: 1.5,
  shootSpreadDeg: 20,
  shootCooldownSec: 6,
  bulletSpeed: 560,
  bulletMaxRange: 420,
  bulletDamage: 15,
  shieldDurationSec: 3,
  shieldCooldownSec: 20,
  shieldCanMove: true,
  emotesEnabled: false,
  activeSlotId: 'slot1',
  botAccuracy: 0.6,
  botReactionMs: 650,
};

export interface RoomMeta {
  roomCode: string;
  phase: MatchPhase;
  winner: 'survivor' | 'impostor' | 'draw' | null;
  winReason: string;
  taskProgress: number;
  taskGoal: number;
  revealEndsAt: number;
  resumeEndsAt: number;
  roundEndsAt: number;
  startedAt: number;
  isTrialMatch: boolean;
  matchId: string;
  hostSessionId: string;
  pausedAt?: number;
}

export interface HostHeartbeat {
  hostSessionId: string;
  t: number;
}

export interface StudentRecord {
  usernameKey: string;
  username: string;
  nama: string;
  kelas: string;
  passHash: string;
  salt: string;
  aktif: boolean;
  lockedUntil: number;
  failCount: number;
}

export interface QuizQuestionPublic {
  id: string;
  slotId: string;
  prompt: string;
  options: string[];
  subject: string;
}

export interface QuizAnswerKey {
  questionId: string;
  slotId: string;
  correctIndex: number;
}

export interface SubjectSlot {
  slotId: string;
  name: string;
  subject: string;
}

export interface MatchResultRecord {
  id: string;
  matchId: string;
  roomCode: string;
  endedAt: number;
  winner: 'survivor' | 'impostor' | 'draw';
  winReason: string;
  isTrialMatch: boolean;
  scores: {
    username: string;
    nama: string;
    kelas: string;
    role: Role;
    correct: number;
    wrong: number;
    tasksSolved: number;
    kills: number;
    alive: boolean;
    score: number;
  }[];
}

export interface MatchLogEntry {
  id: string;
  t: number;
  type: 'info' | 'login' | 'door' | 'combat' | 'quiz' | 'emote' | 'win' | 'security';
  message: string;
}

export interface PlayerFeedback {
  type: 'login_ok' | 'login_err' | 'quiz_result' | 'door_result' | 'info' | 'kicked' | 'cheat_snap';
  message: string;
  correct?: boolean;
  stationId?: string;
  answerId?: string;
  boostUntil?: number;
  snapX?: number;
  snapY?: number;
  t: number;
}

export interface BackupPayload {
  version: number;
  exportedAt: number;
  subjects: Record<string, SubjectSlot>;
  questions: Record<string, Record<string, QuizQuestionPublic>>;
  answerKeys: Record<string, Record<string, QuizAnswerKey>>;
  students: Record<string, StudentRecord>;
  presets: Record<string, GameSettings>;
  results?: Record<string, MatchResultRecord>;
}

export interface HostSnapshot {
  savedAt: number;
  meta: RoomMeta;
  settings: GameSettings;
  playersPublic: Record<string, PlayerPublic>;
  playersPrivate: Record<string, PlayerPrivate>;
  positions: Record<string, PositionSample>;
  doors: Record<string, DoorState>;
  stations: Record<string, StationLockState>;
}

export interface ClientIntentMap {
  loginRequest?: { username: string; password: string; roomCode: string; t: number };
  shoot?: { angle: number; t: number };
  shield?: { t: number };
  doorOpen?: { doorId: string; t: number };
  stationLock?: { stationId: string; action: 'open' | 'close'; slotId?: string; questionId?: string; t: number };
  quizAnswer?: {
    answerId: string;
    stationId: string;
    slotId: string;
    questionId: string;
    selectedIndex: number;
    t: number;
  };
  color?: { color: string; t: number };
  emote?: { emoteId: EmoteId; t: number };
}

export interface ActiveQuizRequest {
  stationId: string;
  stationLabel: string;
  question: QuizQuestionPublic;
  openedAt: number;
}
