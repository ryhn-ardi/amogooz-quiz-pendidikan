import React, { useMemo, useRef, useState } from 'react';
import * as XLSX from 'xlsx';
import {
  AlertTriangle,
  Bot,
  Database,
  Download,
  Eye,
  FileSpreadsheet,
  FileText,
  LogOut,
  Play,
  Plus,
  Square,
  Trash2,
  Upload,
} from 'lucide-react';
import {
  BackupPayload,
  DEFAULT_SETTINGS,
  GameSettings,
  HostSnapshot,
  MatchLogEntry,
  MatchResultRecord,
  PlayerPublic,
  QuizAnswerKey,
  QuizQuestionPublic,
  RoomMeta,
  StudentRecord,
  SubjectSlot,
} from '../game/types';
import { GAME_MAP, validateMap } from '../game/mapData';
import { generateSalt, hashPassword, sanitizeUsernameKey } from '../net/crypto';
import { buildStarterQuizPack } from '../host/starterQuiz';
import { buildBatchPayload, parseDocxFile, ParsedWordQuestion } from '../host/wordQuizParser';
import { WordImportModal } from './WordImportModal';

interface AdminDashboardProps {
  roomCode: string;
  meta: RoomMeta;
  settings: GameSettings;
  players: PlayerPublic[];
  students: Record<string, StudentRecord>;
  subjects: Record<string, SubjectSlot>;
  questionsBySlot: Record<string, Record<string, QuizQuestionPublic>>;
  answerKeysBySlot: Record<string, Record<string, QuizAnswerKey>>;
  results: MatchResultRecord[];
  logs: MatchLogEntry[];
  pingMs: number;
  tabActive: boolean;
  hostConflict: boolean;
  resumeSnapshot: HostSnapshot | null;
  onResumeMatch: () => void;
  onDiscardResume: () => void;
  onUpdateSettings: (next: GameSettings) => Promise<void>;
  onAddBot: () => Promise<void>;
  onFillBots: () => Promise<void>;
  onRemoveBots: () => Promise<void>;
  onStartMatch: () => Promise<string | null>;
  onEndMatch: () => Promise<void>;
  onWatchCanvas: () => void;
  onJoinAsTestPlayer: () => Promise<void>;
  onSaveStudents: (records: Record<string, StudentRecord>) => Promise<void>;
  onDeleteStudent: (key: string) => Promise<void>;
  onLoadStarterQuiz: () => Promise<void>;
  onSaveQuestion: (q: QuizQuestionPublic, correctIndex: number) => Promise<void>;
  onSaveQuestionsBatch: (
    slotId: string,
    questions: Record<string, QuizQuestionPublic>,
    answerKeys: Record<string, QuizAnswerKey>,
    mode: 'append' | 'overwrite'
  ) => Promise<void>;
  onDeleteQuestion: (slotId: string, qid: string) => Promise<void>;
  onRestoreBackup: (payload: BackupPayload, mode: 'merge' | 'overwrite') => Promise<void>;
  onLogout: () => void;
  onOpenGuide: () => void;
}

type AdminTab = 'lobby' | 'settings' | 'students' | 'quiz' | 'results' | 'backup' | 'logs';

const LAST_BACKUP_KEY = 'qs_last_backup_at';
const SLOT_IDS = ['slot1', 'slot2', 'slot3', 'slot4', 'slot5', 'slot6', 'slot7', 'slot8', 'slot9', 'slot10'];

export const AdminDashboard: React.FC<AdminDashboardProps> = (props) => {
  const {
    roomCode,
    meta,
    settings,
    players,
    students,
    subjects,
    questionsBySlot,
    answerKeysBySlot,
    results,
    logs,
    pingMs,
    tabActive,
    hostConflict,
    resumeSnapshot,
  } = props;

  const [tab, setTab] = useState<AdminTab>('lobby');
  const [notice, setNotice] = useState<string | null>(null);
  const [draftSettings, setDraftSettings] = useState<GameSettings>(settings);
  const [activeSlot, setActiveSlot] = useState<string>(settings.activeSlotId || 'slot1');

  // Add student manual state
  const [stuUser, setStuUser] = useState('');
  const [stuNama, setStuNama] = useState('');
  const [stuKelas, setStuKelas] = useState('');
  const [stuPass, setStuPass] = useState('');
  const excelInputRef = useRef<HTMLInputElement>(null);

  // Add question & Word import state
  const [qPrompt, setQPrompt] = useState('');
  const [qSubject, setQSubject] = useState('Umum');
  const [qOpts, setQOpts] = useState(['', '', '', '', '']);
  const [qCorrect, setQCorrect] = useState(0);
  const wordInputRef = useRef<HTMLInputElement>(null);
  const [wordPreview, setWordPreview] = useState<{
    fileName: string;
    questions: ParsedWordQuestion[];
    warnings: string[];
  } | null>(null);

  // Backup state
  const [lastBackupAt, setLastBackupAt] = useState<number>(() => Number(localStorage.getItem(LAST_BACKUP_KEY) || 0));
  const [pendingBackup, setPendingBackup] = useState<BackupPayload | null>(null);
  const [backupIncludeResults, setBackupIncludeResults] = useState(true);
  const backupInputRef = useRef<HTMLInputElement>(null);

  const mapValidation = useMemo(() => validateMap(GAME_MAP), []);
  const backupOverdue = lastBackupAt === 0 || Date.now() - lastBackupAt > 7 * 24 * 60 * 60 * 1000;

  const showNotice = (msg: string) => {
    setNotice(msg);
    setTimeout(() => setNotice(null), 4000);
  };

  const handleExcelImport = async (file: File) => {
    try {
      const buf = await file.arrayBuffer();
      const wb = XLSX.read(buf, { type: 'array' });
      const sheet = wb.Sheets[wb.SheetNames[0]];
      const rows = XLSX.utils.sheet_to_json<Record<string, unknown>>(sheet);
      const next: Record<string, StudentRecord> = {};
      let count = 0;

      for (const row of rows) {
        const rawU = String(row.username ?? row.Username ?? row.USER ?? '').trim();
        const rawP = String(row.password ?? row.Password ?? row.PASS ?? '').trim();
        const rawN = String(row.nama ?? row.Nama ?? row.NAMA ?? rawU).trim();
        const rawK = String(row.kelas ?? row.Kelas ?? row.KELAS ?? '-').trim();
        if (!rawU || !rawP) continue;
        const key = sanitizeUsernameKey(rawU);
        if (!key) continue;
        const salt = generateSalt(12);
        const passHash = await hashPassword(rawP, salt);
        next[key] = {
          usernameKey: key,
          username: rawU,
          nama: rawN,
          kelas: rawK,
          passHash,
          salt,
          aktif: true,
          lockedUntil: 0,
          failCount: 0,
        };
        count++;
      }

      if (count === 0) {
        showNotice('Tidak ada baris valid. Pastikan kolom Excel: username, password, nama, kelas.');
        return;
      }
      await props.onSaveStudents(next);
      showNotice(`Berhasil mengimpor ${count} siswa (password telah di-hash SHA-256 + salt).`);
    } catch (err) {
      console.error(err);
      showNotice('Gagal membaca file Excel. Gunakan format .xlsx atau .csv.');
    }
  };

  const handleAddSingleStudent = async (e: React.FormEvent) => {
    e.preventDefault();
    const key = sanitizeUsernameKey(stuUser);
    if (!key || !stuPass || !stuNama) return;
    const salt = generateSalt(12);
    const passHash = await hashPassword(stuPass, salt);
    await props.onSaveStudents({
      [key]: {
        usernameKey: key,
        username: stuUser.trim(),
        nama: stuNama.trim(),
        kelas: stuKelas.trim() || '-',
        passHash,
        salt,
        aktif: true,
        lockedUntil: 0,
        failCount: 0,
      },
    });
    setStuUser('');
    setStuNama('');
    setStuKelas('');
    setStuPass('');
    showNotice(`Siswa ${stuNama} ditambahkan.`);
  };

  const handleAddQuestion = async (e: React.FormEvent) => {
    e.preventDefault();
    const opts = qOpts.map((o) => o.trim()).filter(Boolean);
    if (!qPrompt.trim() || opts.length < 2) return;
    const qid = `q_${Date.now().toString(36)}`;
    await props.onSaveQuestion(
      {
        id: qid,
        slotId: activeSlot,
        subject: qSubject.trim() || 'Umum',
        prompt: qPrompt.trim(),
        options: opts,
      },
      Math.min(qCorrect, opts.length - 1)
    );
    setQPrompt('');
    setQOpts(['', '', '', '', '']);
    setQCorrect(0);
    showNotice(`Soal ditambahkan ke ${activeSlot}.`);
  };

  const handleWordImportFile = async (file: File) => {
    try {
      const result = await parseDocxFile(file, qSubject.trim() || 'Umum');
      if (result.questions.length === 0) {
        showNotice(
          result.warnings[0] ||
            'Tidak ada soal yang terbaca. Pastikan format Word memakai nomor (1. ...), opsi (A. B. C. D.), dan Jawaban: B.'
        );
        return;
      }
      setWordPreview({
        fileName: file.name,
        questions: result.questions,
        warnings: result.warnings,
      });
    } catch (err) {
      console.error(err);
      showNotice('Gagal membaca file MS Word. Pastikan file berformat .docx (bukan .doc lama).');
    }
  };

  const handleExportResults = () => {
    const flat = results.flatMap((r) =>
      r.scores.map((s) => ({
        Tanggal: new Date(r.endedAt).toLocaleString('id-ID'),
        Room: r.roomCode,
        Pemenang: r.winner,
        Username: s.username,
        Nama: s.nama,
        Kelas: s.kelas,
        Peran: s.role,
        Benar: s.correct,
        Salah: s.wrong,
        Task: s.tasksSolved,
        Kill: s.kills,
        Skor: s.score,
      }))
    );
    if (flat.length === 0) {
      showNotice('Belum ada data nilai match resmi untuk diekspor.');
      return;
    }
    const ws = XLSX.utils.json_to_sheet(flat);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Nilai Quiz Survivor');
    const dateStr = new Date().toISOString().slice(0, 10);
    XLSX.writeFile(wb, `nilai_quiz_survivor_${dateStr}.xlsx`);
  };

  const handleExportBackup = () => {
    const payload: BackupPayload = {
      version: 1,
      exportedAt: Date.now(),
      subjects,
      questions: questionsBySlot,
      answerKeys: answerKeysBySlot,
      students,
      presets: { default: settings },
      ...(backupIncludeResults
        ? {
            results: Object.fromEntries(results.map((r) => [r.id, r])),
          }
        : {}),
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `backup_quiz_survivor_${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
    const now = Date.now();
    localStorage.setItem(LAST_BACKUP_KEY, String(now));
    setLastBackupAt(now);
    showNotice('File backup JSON berhasil diunduh.');
  };

  const handleReadBackupFile = async (file: File) => {
    try {
      const txt = await file.text();
      const parsed = JSON.parse(txt) as BackupPayload;
      if (!parsed || typeof parsed !== 'object' || !parsed.questions || !parsed.students) {
        showNotice('Struktur JSON backup tidak valid.');
        return;
      }
      setPendingBackup(parsed);
    } catch {
      showNotice('Gagal membaca file JSON backup.');
    }
  };

  const studentList = Object.values(students);
  const slotQuestions = Object.values(questionsBySlot[activeSlot] ?? {});
  const slotKeys = answerKeysBySlot[activeSlot] ?? {};

  return (
    <div className="min-h-screen w-full bg-[#0B1120] text-slate-100 flex flex-col">
      {/* Critical Warning Banners */}
      {hostConflict && (
        <div className="bg-red-700 text-white px-4 py-3 text-sm font-bold text-center">
          Host dipindah ke tab lain — tab ini berhenti menjalankan logika otoritatif.
        </div>
      )}
      {!tabActive && (
        <div className="bg-red-600 text-white px-4 py-3 text-sm font-bold text-center flex items-center justify-center gap-2">
          <AlertTriangle className="w-4 h-4" />
          PERINGATAN: Tab admin tidak aktif! Segera kembali ke tab ini agar game tidak melambat.
        </div>
      )}

      {/* Header */}
      <header className="w-full border-b border-slate-800 bg-[#0F172A]">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 py-3 flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <h1 className="text-lg font-bold text-white whitespace-nowrap">Panel Host</h1>
            <span className="text-xs text-slate-400 font-mono tabular-nums">
              Room {roomCode} · {players.length}/10 · {pingMs} ms
            </span>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={props.onWatchCanvas}
              className="min-h-[40px] px-3.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs font-semibold text-white flex items-center gap-1.5 cursor-pointer"
            >
              <Eye className="w-4 h-4" />
              Pantau Peta
            </button>
            <button
              type="button"
              onClick={props.onOpenGuide}
              className="min-h-[40px] px-3.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs font-medium text-slate-200 cursor-pointer"
            >
              Setup Firebase
            </button>
            <button
              type="button"
              onClick={props.onLogout}
              className="min-h-[40px] px-3 rounded-lg bg-slate-800 hover:bg-red-950 text-xs font-medium text-slate-300 hover:text-red-300 flex items-center gap-1.5 cursor-pointer"
            >
              <LogOut className="w-4 h-4" />
              Keluar
            </button>
          </div>
        </div>
        <div className="max-w-7xl mx-auto px-4 sm:px-6 pb-2.5 text-xs text-amber-300/90">
          Tab admin harus tetap terbuka dan berada di depan selama siswa login dan match berlangsung.
        </div>
      </header>

      {/* Navigation Tabs */}
      <nav className="w-full border-b border-slate-800 bg-[#0B1120] overflow-x-auto">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 flex items-center gap-1 py-1.5">
          {(
            [
              ['lobby', 'Lobby & Bot'],
              ['settings', 'Pengaturan'],
              ['students', `Siswa (${studentList.length})`],
              ['quiz', 'Bank Soal'],
              ['results', `Nilai (${results.length})`],
              ['backup', 'Backup'],
              ['logs', 'Log & Map'],
            ] as [AdminTab, string][]
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => setTab(id)}
              className={`min-h-[40px] px-3.5 rounded-lg text-xs sm:text-sm font-semibold whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                tab === id ? 'bg-amber-500 text-slate-950' : 'text-slate-400 hover:text-white hover:bg-slate-800/60'
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </nav>

      {/* Notice toast */}
      {notice && (
        <div className="max-w-7xl w-full mx-auto px-4 sm:px-6 pt-4">
          <div className="bg-emerald-950/60 border border-emerald-700 text-emerald-200 rounded-xl px-4 py-2.5 text-sm">
            {notice}
          </div>
        </div>
      )}

      {/* Main Content */}
      <main className="flex-1 w-full max-w-7xl mx-auto px-4 sm:px-6 py-6">
        {backupOverdue && tab === 'lobby' && (
          <div className="mb-5 bg-amber-950/40 border border-amber-700/60 rounded-xl px-4 py-3 text-xs text-amber-200 flex flex-wrap items-center justify-between gap-2">
            <span>Pengingat: belum ada backup JSON dalam 7 hari terakhir.</span>
            <button
              type="button"
              onClick={() => setTab('backup')}
              className="underline font-semibold cursor-pointer"
            >
              Buka menu Backup
            </button>
          </div>
        )}

        {/* TAB: LOBBY */}
        {tab === 'lobby' && (
          <div className="space-y-6">
            <div className="flex flex-wrap items-center justify-between gap-4 bg-[#131C31] border border-slate-800 rounded-2xl p-5">
              <div>
                <div className="text-xs text-slate-400">Status Match</div>
                <div className="text-2xl font-bold text-white capitalize mt-0.5">
                  {meta.phase === 'lobby'
                    ? 'Menunggu Pemain'
                    : meta.phase === 'playing'
                      ? `Berjalan · Task ${meta.taskProgress}/${meta.taskGoal}`
                      : meta.phase === 'reveal'
                        ? 'Menampilkan Peran'
                        : meta.phase === 'ended'
                          ? `Selesai (${meta.winner ?? '-'})`
                          : meta.phase}
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2.5">
                {meta.phase === 'lobby' || meta.phase === 'ended' ? (
                  <>
                    <button
                      type="button"
                      onClick={props.onAddBot}
                      className="min-h-[44px] px-4 rounded-xl bg-slate-800 hover:bg-slate-700 text-sm font-semibold flex items-center gap-2 cursor-pointer"
                    >
                      <Bot className="w-4 h-4" />
                      Tambah 1 Bot
                    </button>
                    <button
                      type="button"
                      onClick={props.onFillBots}
                      className="min-h-[44px] px-4 rounded-xl bg-slate-800 hover:bg-slate-700 text-sm font-semibold flex items-center gap-2 cursor-pointer"
                    >
                      <Plus className="w-4 h-4" />
                      Isi Bot (10)
                    </button>
                    <button
                      type="button"
                      onClick={props.onRemoveBots}
                      className="min-h-[44px] px-4 rounded-xl bg-slate-800 hover:bg-red-950 text-sm font-medium text-slate-300 hover:text-red-200 cursor-pointer"
                    >
                      Hapus Bot
                    </button>
                    <button
                      type="button"
                      onClick={props.onJoinAsTestPlayer}
                      className="min-h-[44px] px-4 rounded-xl bg-sky-700 hover:bg-sky-600 text-sm font-semibold text-white cursor-pointer"
                    >
                      Gabung Pemain Uji
                    </button>
                    <button
                      type="button"
                      onClick={async () => {
                        const err = await props.onStartMatch();
                        if (err) showNotice(err);
                      }}
                      className="min-h-[44px] px-6 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 text-sm font-bold flex items-center gap-2 cursor-pointer"
                    >
                      <Play className="w-4 h-4" />
                      Mulai Match
                    </button>
                  </>
                ) : (
                  <button
                    type="button"
                    onClick={props.onEndMatch}
                    className="min-h-[44px] px-5 rounded-xl bg-red-600 hover:bg-red-500 text-white text-sm font-bold flex items-center gap-2 cursor-pointer"
                  >
                    <Square className="w-4 h-4" />
                    Akhiri Match
                  </button>
                )}
              </div>
            </div>

            <div className="bg-[#131C31] border border-slate-800 rounded-2xl overflow-hidden">
              <div className="px-5 py-3.5 border-b border-slate-800 flex items-center justify-between">
                <h2 className="text-sm font-bold text-white">Daftar Pemain di Room ({players.length}/10)</h2>
                <span className="text-xs text-slate-400">
                  Kode room: <strong className="font-mono text-amber-300">{roomCode}</strong>
                </span>
              </div>
              {players.length === 0 ? (
                <div className="p-8 text-center text-sm text-slate-400">
                  Belum ada pemain. Minta siswa login dengan kode room <strong className="font-mono text-white">{roomCode}</strong> atau klik <strong>Isi Bot (10)</strong> untuk uji coba.
                </div>
              ) : (
                <div className="divide-y divide-slate-800/80">
                  {players.map((p) => (
                    <div key={p.uid} className="px-5 py-3 flex items-center justify-between text-sm">
                      <div className="flex items-center gap-3">
                        <span className="font-semibold text-white">
                          {p.isBot ? `BOT · ${p.nama}` : p.nama}
                        </span>
                        <span className="text-xs text-slate-400">
                          {p.username} · {p.kelas}
                        </span>
                      </div>
                      <div className="flex items-center gap-4 text-xs font-mono tabular-nums">
                        <span className={p.alive ? 'text-emerald-400' : 'text-red-400'}>
                          {p.alive ? `HP ${Math.round(p.hp)}` : 'Gugur'}
                        </span>
                        <span className="text-slate-300">Task {p.tasksSolved}</span>
                        <span className={p.online || p.isBot ? 'text-emerald-300' : 'text-slate-500'}>
                          {p.online || p.isBot ? 'Online' : 'Offline'}
                        </span>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}

        {/* TAB: SETTINGS */}
        {tab === 'settings' && (
          <div className="bg-[#131C31] border border-slate-800 rounded-2xl p-6 space-y-6">
            <div className="flex items-center justify-between">
              <h2 className="text-lg font-bold text-white">Pengaturan Match &amp; Aturan</h2>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => setDraftSettings({ ...DEFAULT_SETTINGS })}
                  className="min-h-[40px] px-4 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs font-semibold cursor-pointer"
                >
                  Reset Default
                </button>
                <button
                  type="button"
                  onClick={async () => {
                    await props.onUpdateSettings(draftSettings);
                    showNotice('Pengaturan disimpan.');
                  }}
                  className="min-h-[40px] px-5 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs font-bold cursor-pointer"
                >
                  Simpan Pengaturan
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4 text-sm">
              <NumField label="Jumlah Impostor (1-3)" value={draftSettings.impostorCount} min={1} max={3} onChange={(v) => setDraftSettings({ ...draftSettings, impostorCount: v })} />
              <NumField label="HP Maksimal Survivor" value={draftSettings.maxHp} min={30} max={300} onChange={(v) => setDraftSettings({ ...draftSettings, maxHp: v })} />
              <NumField label="Target Total Task" value={draftSettings.taskGoal} min={2} max={50} onChange={(v) => setDraftSettings({ ...draftSettings, taskGoal: v })} />
              <NumField label="Durasi Ronde (detik)" value={draftSettings.roundTimerSec} min={60} max={1800} onChange={(v) => setDraftSettings({ ...draftSettings, roundTimerSec: v })} />
              <NumField label="Durasi Pintu Terbuka (detik)" value={draftSettings.doorOpenSec} min={5} max={120} onChange={(v) => setDraftSettings({ ...draftSettings, doorOpenSec: v })} />
              <NumField label="Radius Fog of War (px)" value={draftSettings.fogRadius} min={120} max={520} onChange={(v) => setDraftSettings({ ...draftSettings, fogRadius: v })} />
              <NumField label="Damage Peluru" value={draftSettings.bulletDamage} min={5} max={100} onChange={(v) => setDraftSettings({ ...draftSettings, bulletDamage: v })} />
              <NumField label="Cooldown Tembak (detik)" value={draftSettings.shootCooldownSec} min={1} max={30} onChange={(v) => setDraftSettings({ ...draftSettings, shootCooldownSec: v })} />
              <NumField label="Sudut Spread Tembak (°)" value={draftSettings.shootSpreadDeg} min={5} max={45} onChange={(v) => setDraftSettings({ ...draftSettings, shootSpreadDeg: v })} />
              <NumField label="Durasi Shield (detik)" value={draftSettings.shieldDurationSec} min={1} max={10} onChange={(v) => setDraftSettings({ ...draftSettings, shieldDurationSec: v })} />
              <NumField label="Cooldown Shield (detik)" value={draftSettings.shieldCooldownSec} min={5} max={60} onChange={(v) => setDraftSettings({ ...draftSettings, shieldCooldownSec: v })} />
              <NumField label="Durasi Speed Boost (detik)" value={draftSettings.boostDurationSec} min={2} max={30} onChange={(v) => setDraftSettings({ ...draftSettings, boostDurationSec: v })} />
              <NumField label="Multiplier Boost (x)" value={draftSettings.boostMultiplier} step={0.1} min={1.1} max={2.5} onChange={(v) => setDraftSettings({ ...draftSettings, boostMultiplier: v })} />
              <NumField label="Akurasi Bot (%)" value={Math.round(draftSettings.botAccuracy * 100)} min={10} max={100} onChange={(v) => setDraftSettings({ ...draftSettings, botAccuracy: v / 100 })} />
              <div>
                <label className="block text-xs text-slate-400 mb-1">Slot Soal Aktif</label>
                <select
                  value={draftSettings.activeSlotId}
                  onChange={(e) => setDraftSettings({ ...draftSettings, activeSlotId: e.target.value })}
                  className="w-full min-h-[42px] px-3 rounded-lg bg-slate-900 border border-slate-700 text-white"
                >
                  {SLOT_IDS.map((s) => (
                    <option key={s} value={s}>{s} {subjects[s] ? `· ${subjects[s].name}` : ''}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs text-slate-400 mb-1">Penalti Jawaban Salah</label>
                <select
                  value={draftSettings.wrongPenalty}
                  onChange={(e) => setDraftSettings({ ...draftSettings, wrongPenalty: e.target.value as GameSettings['wrongPenalty'] })}
                  className="w-full min-h-[42px] px-3 rounded-lg bg-slate-900 border border-slate-700 text-white"
                >
                  <option value="none">Tidak ada</option>
                  <option value="slow">Slow 0.8x (5 detik)</option>
                  <option value="cooldown">Cooldown task (10 detik)</option>
                </select>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 pt-4 border-t border-slate-800 text-sm">
              <ToggleField label="Fog of War (Vision)" checked={draftSettings.fogEnabled} onChange={(v) => setDraftSettings({ ...draftSettings, fogEnabled: v })} />
              <ToggleField label="Timer Ronde Aktif" checked={draftSettings.roundTimerEnabled} onChange={(v) => setDraftSettings({ ...draftSettings, roundTimerEnabled: v })} />
              <ToggleField label="Pintu Awal Terbuka" checked={draftSettings.initialOpenDoors} onChange={(v) => setDraftSettings({ ...draftSettings, initialOpenDoors: v })} />
              <ToggleField label="Boleh Gerak Saat Shield" checked={draftSettings.shieldCanMove} onChange={(v) => setDraftSettings({ ...draftSettings, shieldCanMove: v })} />
              <ToggleField label="Regenerasi HP Aktif" checked={draftSettings.hpRegenEnabled} onChange={(v) => setDraftSettings({ ...draftSettings, hpRegenEnabled: v })} />
              <ToggleField label="Emote Cepat Aktif" checked={draftSettings.emotesEnabled} onChange={(v) => setDraftSettings({ ...draftSettings, emotesEnabled: v })} />
              <ToggleField label="Speed Boost Bisa Stack" checked={draftSettings.boostStackable} onChange={(v) => setDraftSettings({ ...draftSettings, boostStackable: v })} />
            </div>
          </div>
        )}

        {/* TAB: STUDENTS */}
        {tab === 'students' && (
          <div className="space-y-6">
            <div className="bg-[#131C31] border border-slate-800 rounded-2xl p-5 flex flex-wrap items-center justify-between gap-4">
              <div>
                <h2 className="text-base font-bold text-white">Impor Roster Siswa dari Excel / CSV</h2>
                <p className="text-xs text-slate-400 mt-1">
                  Kolom: <code className="font-mono text-slate-200">username, password, nama, kelas</code>. Password di-hash SHA-256 + salt di browser Anda (tidak disimpan polos).
                </p>
              </div>
              <div>
                <input
                  ref={excelInputRef}
                  type="file"
                  accept=".xlsx,.xls,.csv"
                  className="hidden"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) handleExcelImport(f);
                    e.target.value = '';
                  }}
                />
                <button
                  type="button"
                  onClick={() => excelInputRef.current?.click()}
                  className="min-h-[44px] px-4 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-sm font-bold flex items-center gap-2 cursor-pointer"
                >
                  <FileSpreadsheet className="w-4 h-4" />
                  Impor File Excel
                </button>
              </div>
            </div>

            <form onSubmit={handleAddSingleStudent} className="bg-[#131C31] border border-slate-800 rounded-2xl p-5 grid grid-cols-1 sm:grid-cols-5 gap-3 items-end">
              <input value={stuUser} onChange={(e) => setStuUser(e.target.value)} placeholder="username" required className="min-h-[42px] px-3 rounded-lg bg-slate-900 border border-slate-700 text-sm text-white" />
              <input value={stuNama} onChange={(e) => setStuNama(e.target.value)} placeholder="Nama lengkap" required className="min-h-[42px] px-3 rounded-lg bg-slate-900 border border-slate-700 text-sm text-white" />
              <input value={stuKelas} onChange={(e) => setStuKelas(e.target.value)} placeholder="Kelas (7A)" className="min-h-[42px] px-3 rounded-lg bg-slate-900 border border-slate-700 text-sm text-white" />
              <input value={stuPass} onChange={(e) => setStuPass(e.target.value)} placeholder="Password" type="password" required className="min-h-[42px] px-3 rounded-lg bg-slate-900 border border-slate-700 text-sm text-white" />
              <button type="submit" className="min-h-[42px] px-4 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold text-sm cursor-pointer">
                Tambah Siswa
              </button>
            </form>

            <div className="bg-[#131C31] border border-slate-800 rounded-2xl overflow-hidden">
              <div className="px-5 py-3 border-b border-slate-800 text-sm font-bold text-white">
                Roster Tersimpan ({studentList.length})
              </div>
              {studentList.length === 0 ? (
                <div className="p-8 text-center text-sm text-slate-400">Belum ada data siswa.</div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-sm text-left">
                    <thead className="text-xs text-slate-400 border-b border-slate-800">
                      <tr>
                        <th className="px-5 py-3">Username</th>
                        <th className="px-5 py-3">Nama</th>
                        <th className="px-5 py-3">Kelas</th>
                        <th className="px-5 py-3">Status</th>
                        <th className="px-5 py-3 text-right">Aksi</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-800/70">
                      {studentList.map((s) => (
                        <tr key={s.usernameKey}>
                          <td className="px-5 py-3 font-mono text-xs text-amber-300">{s.username}</td>
                          <td className="px-5 py-3 text-white font-medium">{s.nama}</td>
                          <td className="px-5 py-3 text-slate-300">{s.kelas}</td>
                          <td className="px-5 py-3 text-xs">
                            {s.lockedUntil > Date.now() ? (
                              <span className="text-red-400">Terkunci</span>
                            ) : (
                              <span className="text-emerald-400">Aktif</span>
                            )}
                          </td>
                          <td className="px-5 py-3 text-right">
                            <button
                              type="button"
                              onClick={() => props.onDeleteStudent(s.usernameKey)}
                              className="p-2 rounded-lg hover:bg-red-950 text-slate-400 hover:text-red-300 cursor-pointer"
                              aria-label="Hapus"
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </div>
        )}

        {/* TAB: QUIZ BANK */}
        {tab === 'quiz' && (
          <div className="space-y-6">
            <div className="bg-[#131C31] border border-slate-800 rounded-2xl p-5 flex flex-wrap items-center justify-between gap-4">
              <div className="flex items-center gap-3">
                <label className="text-xs text-slate-400">Pilih Slot:</label>
                <select
                  value={activeSlot}
                  onChange={(e) => setActiveSlot(e.target.value)}
                  className="min-h-[42px] px-3 rounded-lg bg-slate-900 border border-slate-700 text-sm text-white"
                >
                  {SLOT_IDS.map((s) => (
                    <option key={s} value={s}>
                      {s} {subjects[s] ? `· ${subjects[s].name}` : ''}
                    </option>
                  ))}
                </select>
              </div>
              <div className="flex flex-wrap items-center gap-2.5">
                <input
                  ref={wordInputRef}
                  type="file"
                  accept=".docx"
                  className="hidden"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) handleWordImportFile(f);
                    e.target.value = '';
                  }}
                />
                <button
                  type="button"
                  onClick={() => wordInputRef.current?.click()}
                  className="min-h-[42px] px-4 rounded-xl bg-sky-600 hover:bg-sky-500 text-xs font-bold text-white flex items-center gap-2 cursor-pointer"
                >
                  <FileText className="w-4 h-4" />
                  Impor Word (.docx)
                </button>
                <button
                  type="button"
                  onClick={async () => {
                    await props.onLoadStarterQuiz();
                    showNotice('Paket soal contoh (IPA, Matematika, IPS, B. Indonesia) dimuat ke slot1–slot3.');
                  }}
                  className="min-h-[42px] px-4 rounded-xl bg-slate-800 hover:bg-slate-700 text-xs font-semibold text-white cursor-pointer"
                >
                  Muat Paket Soal Contoh
                </button>
              </div>
            </div>

            <div className="bg-[#131C31] border border-slate-800 rounded-2xl p-4 text-xs text-slate-300 leading-relaxed">
              <div className="font-semibold text-white mb-1">Format MS Word (.docx) yang didukung (4 atau 5 pilihan):</div>
              <pre className="font-mono text-[11px] text-slate-300 whitespace-pre-wrap bg-slate-950/70 border border-slate-800 rounded-lg p-3">
{`1. Planet terdekat dari Matahari adalah?
A. Venus
B. Merkurius
C. Mars
D. Bumi
E. Jupiter   (opsional jika 5 pilgan)

2. Hasil dari 12 x 8 adalah?
A. 84
B. 90
C. 96
D. 108

Kunci Jawaban
1. b
2. c`}
              </pre>
              <p className="text-slate-400 mt-1.5">
                Mendukung <strong>auto-numbering Word</strong> maupun ketik manual (<code className="font-mono text-slate-200">1.</code>, <code className="font-mono text-slate-200">2.</code>), 4 atau 5 pilihan ganda (A–E), dan pemisah <code className="font-mono text-slate-200">Kunci Jawaban</code> di bagian paling bawah dengan format vertikal (<code className="font-mono text-slate-200">1. a</code>, <code className="font-mono text-slate-200">2. c</code>, dst). File dibaca langsung di browser.
              </p>
            </div>

            <form onSubmit={handleAddQuestion} className="bg-[#131C31] border border-slate-800 rounded-2xl p-5 space-y-3">
              <h3 className="text-sm font-bold text-white">Tambah Soal Baru ke {activeSlot}</h3>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <input value={qPrompt} onChange={(e) => setQPrompt(e.target.value)} placeholder="Pertanyaan..." required className="sm:col-span-2 min-h-[42px] px-3 rounded-lg bg-slate-900 border border-slate-700 text-sm text-white" />
                <input value={qSubject} onChange={(e) => setQSubject(e.target.value)} placeholder="Mata pelajaran" className="min-h-[42px] px-3 rounded-lg bg-slate-900 border border-slate-700 text-sm text-white" />
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                {qOpts.map((opt, idx) => (
                  <div key={idx} className="flex items-center gap-2">
                    <input
                      type="radio"
                      name="qCorrect"
                      checked={qCorrect === idx}
                      onChange={() => setQCorrect(idx)}
                      className="accent-emerald-500 w-4 h-4 shrink-0"
                    />
                    <input
                      value={opt}
                      onChange={(e) => setQOpts((prev) => prev.map((v, i) => (i === idx ? e.target.value : v)))}
                      placeholder={`Pilihan ${['A', 'B', 'C', 'D', 'E'][idx]}${idx === 4 ? ' (opsional)' : ''}`}
                      className="flex-1 min-h-[40px] px-3 rounded-lg bg-slate-900 border border-slate-700 text-sm text-white"
                    />
                  </div>
                ))}
              </div>
              <button type="submit" className="min-h-[42px] px-5 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold text-sm cursor-pointer">
                Simpan Soal (kunci disimpan terpisah)
              </button>
            </form>

            <div className="bg-[#131C31] border border-slate-800 rounded-2xl divide-y divide-slate-800/80">
              {slotQuestions.length === 0 ? (
                <div className="p-8 text-center text-sm text-slate-400">
                  Slot ini masih kosong. Tambahkan soal atau klik <strong>Muat Paket Soal Contoh</strong>.
                </div>
              ) : (
                slotQuestions.map((q) => (
                  <div key={q.id} className="p-4 flex items-start justify-between gap-4">
                    <div>
                      <div className="text-xs text-amber-400">{q.subject}</div>
                      <div className="text-sm font-semibold text-white mt-0.5">{q.prompt}</div>
                      <div className="text-xs text-slate-400 mt-1.5 flex flex-wrap gap-3">
                        {q.options.map((o, i) => (
                          <span key={i} className={slotKeys[q.id]?.correctIndex === i ? 'text-emerald-400 font-semibold' : ''}>
                            {['A', 'B', 'C', 'D', 'E'][i] ?? i + 1}. {o}
                          </span>
                        ))}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => props.onDeleteQuestion(activeSlot, q.id)}
                      className="p-2 rounded-lg hover:bg-red-950 text-slate-400 hover:text-red-300 cursor-pointer shrink-0"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                ))
              )}
            </div>
          </div>
        )}

        {/* TAB: RESULTS */}
        {tab === 'results' && (
          <div className="bg-[#131C31] border border-slate-800 rounded-2xl overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-800 flex items-center justify-between">
              <h2 className="text-base font-bold text-white">Hasil &amp; Nilai Match Resmi</h2>
              <button
                type="button"
                onClick={handleExportResults}
                className="min-h-[40px] px-4 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold flex items-center gap-2 cursor-pointer"
              >
                <Download className="w-4 h-4" />
                Ekspor Excel (.xlsx)
              </button>
            </div>
            {results.length === 0 ? (
              <div className="p-8 text-center text-sm text-slate-400">
                Belum ada match resmi selesai. Match uji coba (dengan bot/admin) tidak dimasukkan ke tabel nilai.
              </div>
            ) : (
              <div className="divide-y divide-slate-800">
                {results.map((r) => (
                  <div key={r.id} className="p-5 space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-400">
                      <span>{new Date(r.endedAt).toLocaleString('id-ID')} · Room {r.roomCode}</span>
                      <span className="font-semibold text-amber-300">Pemenang: {r.winner}</span>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
                      {r.scores.map((s) => (
                        <div key={s.username} className="bg-slate-900/70 rounded-lg px-3 py-2 flex items-center justify-between text-xs">
                          <span className="text-white font-medium">{s.nama} ({s.kelas})</span>
                          <span className="font-mono tabular-nums text-emerald-300">
                            {s.correct}B/{s.wrong}S · {s.score} pt
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* TAB: BACKUP */}
        {tab === 'backup' && (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            <div className="bg-[#131C31] border border-slate-800 rounded-2xl p-6 space-y-4">
              <div className="flex items-center gap-2 text-white font-bold">
                <Database className="w-5 h-5 text-amber-400" />
                Ekspor Backup JSON
              </div>
              <p className="text-xs text-slate-400 leading-relaxed">
                Menyimpan mata pelajaran, slot soal, kunci jawaban, roster siswa (hanya hash),
                preset pengaturan, dan opsional hasil nilai.
              </p>
              <label className="flex items-center gap-2 text-sm text-slate-200 cursor-pointer">
                <input
                  type="checkbox"
                  checked={backupIncludeResults}
                  onChange={(e) => setBackupIncludeResults(e.target.checked)}
                  className="accent-amber-500 w-4 h-4"
                />
                Sertakan tabel hasil/nilai
              </label>
              <button
                type="button"
                onClick={handleExportBackup}
                className="min-h-[46px] w-full rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold text-sm flex items-center justify-center gap-2 cursor-pointer"
              >
                <Download className="w-4 h-4" />
                Unduh Backup JSON
              </button>
              {lastBackupAt > 0 && (
                <p className="text-xs text-slate-400">
                  Backup terakhir: {new Date(lastBackupAt).toLocaleString('id-ID')}
                </p>
              )}
            </div>

            <div className="bg-[#131C31] border border-slate-800 rounded-2xl p-6 space-y-4">
              <div className="flex items-center gap-2 text-white font-bold">
                <Upload className="w-5 h-5 text-emerald-400" />
                Pulihkan dari Backup JSON
              </div>
              <input
                ref={backupInputRef}
                type="file"
                accept=".json"
                className="hidden"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) handleReadBackupFile(f);
                  e.target.value = '';
                }}
              />
              <button
                type="button"
                onClick={() => backupInputRef.current?.click()}
                className="min-h-[46px] w-full rounded-xl bg-slate-800 hover:bg-slate-700 text-white font-semibold text-sm cursor-pointer"
              >
                Pilih File Backup JSON
              </button>

              {pendingBackup && (
                <div className="bg-slate-900 border border-slate-700 rounded-xl p-4 space-y-3 text-xs">
                  <div className="text-white font-semibold">Pratinjau Backup</div>
                  <div className="text-slate-300 space-y-1">
                    <div>Mata pelajaran: {Object.keys(pendingBackup.subjects ?? {}).length}</div>
                    <div>
                      Total soal:{' '}
                      {Object.values(pendingBackup.questions ?? {}).reduce(
                        (sum, sl) => sum + Object.keys(sl).length,
                        0
                      )}
                    </div>
                    <div>Roster siswa: {Object.keys(pendingBackup.students ?? {}).length}</div>
                  </div>
                  <div className="flex gap-2">
                    <button
                      type="button"
                      onClick={async () => {
                        await props.onRestoreBackup(pendingBackup, 'merge');
                        setPendingBackup(null);
                        showNotice('Backup berhasil digabungkan.');
                      }}
                      className="flex-1 min-h-[40px] rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white font-bold cursor-pointer"
                    >
                      Gabungkan
                    </button>
                    <button
                      type="button"
                      onClick={async () => {
                        await props.onRestoreBackup(pendingBackup, 'overwrite');
                        setPendingBackup(null);
                        showNotice('Backup berhasil menimpa data lama.');
                      }}
                      className="flex-1 min-h-[40px] rounded-lg bg-red-600 hover:bg-red-500 text-white font-bold cursor-pointer"
                    >
                      Timpa Semua
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>
        )}

        {/* TAB: LOGS & MAP VALIDATION */}
        {tab === 'logs' && (
          <div className="space-y-6">
            <div className="bg-[#131C31] border border-slate-800 rounded-2xl p-5">
              <h2 className="text-sm font-bold text-white mb-2">Validasi Map (9 Ruangan)</h2>
              <div className="text-xs text-slate-300">
                Ruangan terjangkau: <strong className="font-mono text-emerald-400">{mapValidation.reachableRooms}/{mapValidation.totalRooms}</strong>
                {' · '}
                Status: <strong className={mapValidation.valid ? 'text-emerald-400' : 'text-amber-300'}>
                  {mapValidation.valid ? 'Semua aman' : `${mapValidation.warnings.length} peringatan`}
                </strong>
              </div>
              {mapValidation.warnings.map((w, i) => (
                <div key={i} className="text-xs text-amber-300 mt-1">{w}</div>
              ))}
            </div>

            <div className="bg-[#131C31] border border-slate-800 rounded-2xl p-5">
              <h2 className="text-sm font-bold text-white mb-3">Log Aktivitas Room ({logs.length})</h2>
              <div className="max-h-96 overflow-y-auto space-y-1.5 font-mono text-xs">
                {logs.length === 0 ? (
                  <div className="text-slate-500">Belum ada log.</div>
                ) : (
                  logs.slice().reverse().map((l) => (
                    <div key={l.id} className="flex gap-3 py-1 border-b border-slate-800/50">
                      <span className="text-slate-500 shrink-0 tabular-nums">
                        {new Date(l.t).toLocaleTimeString('id-ID')}
                      </span>
                      <span className="text-amber-300 uppercase w-16 shrink-0">{l.type}</span>
                      <span className="text-slate-200">{l.message}</span>
                    </div>
                  ))
                )}
              </div>
            </div>
          </div>
        )}
      </main>

      {/* Word Import Preview Modal */}
      {wordPreview && (
        <WordImportModal
          fileName={wordPreview.fileName}
          slotId={activeSlot}
          initialQuestions={wordPreview.questions}
          warnings={wordPreview.warnings}
          onConfirm={async (parsedList, mode) => {
            const batch = buildBatchPayload(parsedList, activeSlot);
            await props.onSaveQuestionsBatch(activeSlot, batch.questions, batch.answerKeys, mode);
            setWordPreview(null);
            showNotice(
              `Berhasil mengimpor ${parsedList.length} soal ke ${activeSlot} (kunci jawaban disimpan terpisah).`
            );
          }}
          onClose={() => setWordPreview(null)}
        />
      )}

      {/* Resume Snapshot Modal */}
      {resumeSnapshot && (
        <div className="fixed inset-0 z-50 bg-black/80 flex items-center justify-center p-4">
          <div className="w-full max-w-md bg-[#131C31] border border-amber-500/60 rounded-2xl p-6 space-y-4">
            <h3 className="text-lg font-bold text-white">Match sebelumnya belum selesai</h3>
            <p className="text-sm text-slate-300">
              Ditemukan snapshot aktif dari sesi sebelumnya ({Object.keys(resumeSnapshot.playersPublic ?? {}).length} pemain). Lanjutkan atau Akhiri?
            </p>
            <div className="flex gap-3">
              <button
                type="button"
                onClick={props.onResumeMatch}
                className="flex-1 min-h-[46px] rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold text-sm cursor-pointer"
              >
                Lanjutkan
              </button>
              <button
                type="button"
                onClick={props.onDiscardResume}
                className="flex-1 min-h-[46px] rounded-xl bg-slate-800 hover:bg-red-950 text-white font-semibold text-sm cursor-pointer"
              >
                Akhiri
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

const NumField: React.FC<{
  label: string;
  value: number;
  min?: number;
  max?: number;
  step?: number;
  onChange: (v: number) => void;
}> = ({ label, value, min, max, step = 1, onChange }) => (
  <div>
    <label className="block text-xs text-slate-400 mb-1">{label}</label>
    <input
      type="number"
      value={value}
      min={min}
      max={max}
      step={step}
      onChange={(e) => onChange(Number(e.target.value))}
      className="w-full min-h-[42px] px-3 rounded-lg bg-slate-900 border border-slate-700 text-white font-mono tabular-nums"
    />
  </div>
);

const ToggleField: React.FC<{ label: string; checked: boolean; onChange: (v: boolean) => void }> = ({
  label,
  checked,
  onChange,
}) => (
  <label className="flex items-center justify-between gap-3 bg-slate-900/70 border border-slate-800 rounded-xl px-4 py-3 cursor-pointer">
    <span className="text-slate-200">{label}</span>
    <input
      type="checkbox"
      checked={checked}
      onChange={(e) => onChange(e.target.checked)}
      className="accent-amber-500 w-5 h-5"
    />
  </label>
);

export { buildStarterQuizPack };
