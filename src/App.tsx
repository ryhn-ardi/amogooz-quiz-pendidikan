import React, { useEffect, useRef, useState } from 'react';
import {
  ActiveQuizRequest,
  BackupPayload,
  BulletEvent,
  DEFAULT_SETTINGS,
  DoorState,
  EmoteEvent,
  EmoteId,
  GameSettings,
  HostSnapshot,
  MatchLogEntry,
  MatchResultRecord,
  PLAYER_COLORS,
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
} from './game/types';
import { GAME_MAP } from './game/mapData';
import { GameLoopEngine, HudTelemetry } from './game/loop';
import { soundEngine } from './game/audio';
import { defaultTransport, Unsubscribe } from './net/transport';
import { generateId } from './net/crypto';
import { AuthoritativeHostEngine } from './host/hostEngine';
import { buildStarterQuizPack } from './host/starterQuiz';
import { HomeScreen } from './ui/HomeScreen';
import { StudentLobby } from './ui/StudentLobby';
import { AdminDashboard } from './ui/AdminDashboard';
import { GameHUD } from './ui/GameHUD';
import { RoleRevealOverlay } from './ui/RoleRevealOverlay';
import { DoorMiniGameModal } from './ui/DoorMiniGameModal';
import { QuizModal } from './ui/QuizModal';
import { MatchEndOverlay } from './ui/MatchEndOverlay';
import { FirebaseGuideModal } from './ui/FirebaseGuideModal';

type ViewMode = 'home' | 'student_lobby' | 'admin_panel' | 'game';

const INITIAL_META: RoomMeta = {
  roomCode: 'KELAS1',
  phase: 'lobby',
  winner: null,
  winReason: '',
  taskProgress: 0,
  taskGoal: DEFAULT_SETTINGS.taskGoal,
  revealEndsAt: 0,
  resumeEndsAt: 0,
  roundEndsAt: 0,
  startedAt: 0,
  isTrialMatch: false,
  matchId: '',
  hostSessionId: '',
};

const INITIAL_HUD: HudTelemetry = {
  roomName: 'Aula Utama',
  nearestDoorId: null,
  nearestDoorLabel: null,
  nearestDoorState: null,
  nearestStationId: null,
  nearestStationLabel: null,
  nearestStationBusy: false,
  fps: 60,
  lowFpsSuggested: false,
  x: 1140,
  y: 900,
};

class AppErrorBoundary extends React.Component<
  { children: React.ReactNode },
  { hasError: boolean; message: string }
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, message: '' };
  }
  static getDerivedStateFromError(error: Error) {
    return { hasError: true, message: error?.message || 'Terjadi kesalahan tidak terduga.' };
  }
  render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen bg-[#0B1120] text-slate-100 flex items-center justify-center p-6 text-center">
          <div className="max-w-md bg-[#131C31] border border-red-800/60 rounded-2xl p-6 space-y-4">
            <h2 className="text-xl font-bold text-red-400">Aplikasi mengalami kendala</h2>
            <p className="text-sm text-slate-300">{this.state.message}</p>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="min-h-[44px] px-5 rounded-xl bg-amber-500 text-slate-950 font-bold text-sm cursor-pointer"
            >
              Muat Ulang
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

function QuizSurvivorApp() {
  const [view, setView] = useState<ViewMode>('home');
  const [roomCode, setRoomCode] = useState('KELAS1');
  const [isAdmin, setIsAdmin] = useState(false);
  const [isQuickDemo, setIsQuickDemo] = useState(false);
  const [localUid, setLocalUid] = useState('');
  const [authError, setAuthError] = useState<string | null>(null);
  const [authLoading, setAuthLoading] = useState(false);
  const [showGuide, setShowGuide] = useState(false);

  // Live synced states for UI overlays
  const [meta, setMeta] = useState<RoomMeta>(INITIAL_META);
  const [settings, setSettings] = useState<GameSettings>(DEFAULT_SETTINGS);
  const [playersPublic, setPlayersPublic] = useState<Record<string, PlayerPublic>>({});
  const [localPrivate, setLocalPrivate] = useState<PlayerPrivate | null>(null);
  const [doors, setDoors] = useState<Record<string, DoorState>>({});
  const [stations, setStations] = useState<Record<string, StationLockState>>({});
  const [bullets, setBullets] = useState<Record<string, BulletEvent>>({});
  const [emotes, setEmotes] = useState<Record<string, EmoteEvent>>({});
  const [pingMs, setPingMs] = useState(12);
  const [hostLost, setHostLost] = useState(false);
  const [reconnecting, setReconnecting] = useState(false);
  const [tabActive, setTabActive] = useState(true);
  const [hostConflict, setHostConflict] = useState(false);
  const [resumeSnapshot, setResumeSnapshot] = useState<HostSnapshot | null>(null);

  // Admin-only collections
  const [students, setStudents] = useState<Record<string, StudentRecord>>({});
  const [subjects, setSubjects] = useState<Record<string, SubjectSlot>>({});
  const [questionsBySlot, setQuestionsBySlot] = useState<Record<string, Record<string, QuizQuestionPublic>>>({});
  const [answerKeysBySlot, setAnswerKeysBySlot] = useState<Record<string, Record<string, QuizAnswerKey>>>({});
  const [results, setResults] = useState<MatchResultRecord[]>([]);
  const [logs, setLogs] = useState<MatchLogEntry[]>([]);

  // Active modals during gameplay
  const [doorModal, setDoorModal] = useState<{ doorId: string; label: string } | null>(null);
  const [quizModal, setQuizModal] = useState<ActiveQuizRequest | null>(null);
  const [quizResult, setQuizResult] = useState<{ correct: boolean; message: string } | null>(null);
  const [soundOn, setSoundOn] = useState(true);
  const [liteMode, setLiteMode] = useState(false);
  const [hud, setHud] = useState<HudTelemetry>(INITIAL_HUD);
  const [clockTick, setClockTick] = useState(0);

  // Engine refs
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const loopRef = useRef<GameLoopEngine | null>(null);
  const hostRef = useRef<AuthoritativeHostEngine | null>(null);
  const roomUnsubsRef = useRef<Unsubscribe[]>([]);
  const adminUnsubsRef = useRef<Unsubscribe[]>([]);
  const lastHbRef = useRef<number>(Date.now());
  const localUidRef = useRef<string>('');
  const roomCodeRef = useRef<string>('KELAS1');
  const activeSlotRef = useRef<string>('slot1');
  const questionsRef = useRef<Record<string, Record<string, QuizQuestionPublic>>>({});
  const quizModalRef = useRef<ActiveQuizRequest | null>(null);
  const prevHpRef = useRef<number | null>(null);

  useEffect(() => {
    localUidRef.current = localUid;
  }, [localUid]);
  useEffect(() => {
    roomCodeRef.current = roomCode;
  }, [roomCode]);
  useEffect(() => {
    activeSlotRef.current = settings.activeSlotId || 'slot1';
  }, [settings.activeSlotId]);
  useEffect(() => {
    questionsRef.current = questionsBySlot;
  }, [questionsBySlot]);
  useEffect(() => {
    quizModalRef.current = quizModal;
  }, [quizModal]);

  // Ping monitor & UI clock tick (for reveal / countdown overlays)
  useEffect(() => {
    const unsub = defaultTransport.onPing(setPingMs);
    const t = window.setInterval(() => {
      setClockTick((c) => c + 1);
      if (view !== 'home' && !isAdmin) {
        if (Date.now() - lastHbRef.current > 6500 && meta.phase === 'playing') {
          setHostLost(true);
        } else {
          setHostLost(false);
        }
      }
      if (view !== 'home') {
        defaultTransport.measurePing(roomCodeRef.current).catch(() => {});
      }
    }, 500);
    return () => {
      unsub();
      clearInterval(t);
    };
  }, [view, isAdmin, meta.phase]);

  // Track admin tab visibility for big red warning banner
  useEffect(() => {
    const onVis = () => {
      const visible = document.visibilityState === 'visible';
      setTabActive(visible);
      if (visible && view === 'game' && !isAdmin) {
        setReconnecting(true);
        setTimeout(() => setReconnecting(false), 1200);
      }
    };
    document.addEventListener('visibilitychange', onVis);
    return () => document.removeEventListener('visibilitychange', onVis);
  }, [view, isAdmin]);

  // Keep canvas engine fed with mutable world references
  useEffect(() => {
    loopRef.current?.updateWorldData({
      settings,
      playersPublic,
      localPrivate,
      doors,
      stations,
      bullets: Object.values(bullets),
      emotes,
    });

    // Hit sound when local player HP drops
    const me = localUid ? playersPublic[localUid] : undefined;
    if (me) {
      if (prevHpRef.current !== null && me.hp < prevHpRef.current) {
        soundEngine.hit();
        const lp = loopRef.current?.getLocalPosition();
        if (lp) loopRef.current?.spawnParticles(lp.x, lp.y, '#EF4444', 10);
      }
      prevHpRef.current = me.hp;
    }
  }, [settings, playersPublic, localPrivate, doors, stations, bullets, emotes, localUid]);

  useEffect(() => {
    loopRef.current?.setModalOpen(!!doorModal || !!quizModal || meta.phase === 'reveal' || meta.phase === 'ended');
  }, [doorModal, quizModal, meta.phase]);

  useEffect(() => {
    loopRef.current?.setFrozen(hostLost || meta.phase === 'resuming' || meta.phase === 'ended' || meta.phase === 'reveal');
  }, [hostLost, meta.phase]);

  // Auto switch students to Canvas view when match starts
  useEffect(() => {
    if (!isAdmin && view === 'student_lobby' && (meta.phase === 'reveal' || meta.phase === 'playing')) {
      setView('game');
    }
    if (!isAdmin && view === 'game' && meta.phase === 'lobby') {
      setView('student_lobby');
    }
  }, [meta.phase, view, isAdmin]);

  // Mount/unmount decoupled 60 Hz Canvas game loop when entering/leaving game view
  useEffect(() => {
    if (view !== 'game' || !canvasRef.current || !localUid) return;
    const isSpectatorAdmin = isAdmin && !isQuickDemo && !playersPublic[localUid];
    const engine = new GameLoopEngine(canvasRef.current, {
      getServerNow: () => defaultTransport.getServerNow(),
      emitPosition: (sample: PositionSample) => {
        if (!isSpectatorAdmin) {
          defaultTransport.emitPosition(roomCodeRef.current, localUidRef.current, sample).catch(() => {});
        }
      },
      onInteract: (target) => {
        if (target.type === 'door') {
          const d = GAME_MAP.doors.find((item) => item.id === target.doorId);
          setDoorModal({ doorId: target.doorId, label: d?.label ?? 'Pintu' });
        } else {
          openQuizAtStation(target.stationId, target.label);
        }
      },
      onSkill: (aimAngle) => {
        const priv = localPrivate;
        if (priv?.role === 'impostor') {
          soundEngine.shoot();
          defaultTransport
            .sendIntent(roomCodeRef.current, localUidRef.current, 'shoot', {
              angle: aimAngle,
              t: defaultTransport.getServerNow(),
            })
            .catch(() => {});
        } else {
          soundEngine.shield();
          defaultTransport
            .sendIntent(roomCodeRef.current, localUidRef.current, 'shield', {
              t: defaultTransport.getServerNow(),
            })
            .catch(() => {});
        }
      },
      onCancel: () => {
        setDoorModal(null);
        closeQuizModal();
      },
      onHudUpdate: (h) => setHud(h),
      onVisibilityReconnect: async () => {
        try {
          return await defaultTransport.read<Record<string, PositionSample>>(
            `rooms/${roomCodeRef.current}/positions`
          );
        } catch {
          return null;
        }
      },
    });

    engine.setLiteMode(liteMode);
    engine.updateWorldData({
      settings,
      playersPublic,
      localPrivate,
      doors,
      stations,
      bullets: Object.values(bullets),
      emotes,
    });

    // Seed initial local position from DB
    defaultTransport
      .read<PositionSample>(`rooms/${roomCodeRef.current}/positions/${localUid}`)
      .then((pos) => {
        if (pos) engine.setLocalPosition(pos.x, pos.y);
      })
      .catch(() => {});

    engine.start(localUid, isSpectatorAdmin);
    loopRef.current = engine;

    return () => {
      engine.stop();
      loopRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [view, localUid, isAdmin, isQuickDemo]);

  // Helper: subscribe to room paths
  const subscribeRoom = (code: string, uid: string) => {
    roomUnsubsRef.current.forEach((u) => u());
    roomUnsubsRef.current = [
      defaultTransport.subRoomMeta(code, (v) => v && setMeta(v)),
      defaultTransport.subSettings(code, (v) => v && setSettings({ ...DEFAULT_SETTINGS, ...v })),
      defaultTransport.subPlayersPublic(code, (v) => setPlayersPublic(v ?? {})),
      defaultTransport.subPlayerPrivate(code, uid, (v) => setLocalPrivate(v)),
      defaultTransport.subDoors(code, (v) => setDoors(v ?? {})),
      defaultTransport.subStations(code, (v) => setStations(v ?? {})),
      defaultTransport.subBullets(code, (v) => setBullets(v ?? {})),
      defaultTransport.subEmotes(code, (v) => setEmotes(v ?? {})),
      defaultTransport.subHeartbeat(code, (hb) => {
        if (hb) lastHbRef.current = Date.now();
      }),
      defaultTransport.subPositions(code, (v) => {
        if (!v || !loopRef.current) return;
        for (const [puid, sample] of Object.entries(v)) {
          loopRef.current.pushRemotePosition(puid, sample);
        }
      }),
      defaultTransport.subscribe<Record<string, Record<string, QuizQuestionPublic>>>('questions', (v) => {
        if (v) setQuestionsBySlot(v);
      }),
      defaultTransport.subFeedback(code, uid, (fb: PlayerFeedback | null) => {
        if (!fb) return;
        if (fb.type === 'login_ok') {
          setAuthLoading(false);
          setAuthError(null);
          setView('student_lobby');
        } else if (fb.type === 'login_err') {
          setAuthLoading(false);
          setAuthError(fb.message);
        } else if (fb.type === 'quiz_result') {
          if (fb.correct) soundEngine.quizCorrect();
          else soundEngine.quizWrong();
          setQuizResult({ correct: !!fb.correct, message: fb.message });
        } else if (fb.type === 'cheat_snap' && fb.snapX !== undefined && fb.snapY !== undefined) {
          loopRef.current?.setLocalPosition(fb.snapX, fb.snapY);
        } else if (fb.type === 'kicked') {
          setAuthError(fb.message);
          handleLeave();
        }
      }),
    ];
  };

  const subscribeAdminCollections = (code: string) => {
    adminUnsubsRef.current.forEach((u) => u());
    adminUnsubsRef.current = [
      defaultTransport.subStudents((v) => setStudents(v ?? {})),
      defaultTransport.subSubjects((v) => setSubjects(v ?? {})),
      defaultTransport.subscribe<Record<string, Record<string, QuizQuestionPublic>>>('questions', (v) => {
        setQuestionsBySlot(v ?? {});
      }),
      defaultTransport.subscribe<Record<string, Record<string, QuizAnswerKey>>>('answerKeys', (v) => {
        setAnswerKeysBySlot(v ?? {});
      }),
      defaultTransport.subResults((v) => {
        const list = Object.values(v ?? {}).sort((a, b) => b.endedAt - a.endedAt);
        setResults(list);
      }),
      defaultTransport.subMatchLogs(code, (v) => {
        const list = Object.values(v ?? {}).sort((a, b) => a.t - b.t);
        setLogs(list.slice(-120));
      }),
    ];
  };

  const openQuizAtStation = (stationId: string, label: string) => {
    const slot = activeSlotRef.current;
    const pool = Object.values(questionsRef.current[slot] ?? {});
    if (pool.length === 0) {
      // Fallback check any available slot
      const anyPool = Object.values(questionsRef.current).flatMap((s) => Object.values(s));
      if (anyPool.length === 0) return;
      const picked = anyPool[Math.floor(Math.random() * anyPool.length)];
      setQuizResult(null);
      setQuizModal({ stationId, stationLabel: label, question: picked, openedAt: Date.now() });
      defaultTransport
        .sendIntent(roomCodeRef.current, localUidRef.current, 'stationLock', {
          stationId,
          action: 'open',
          slotId: picked.slotId,
          questionId: picked.id,
          t: defaultTransport.getServerNow(),
        })
        .catch(() => {});
      return;
    }

    const picked = pool[Math.floor(Math.random() * pool.length)];
    setQuizResult(null);
    setQuizModal({ stationId, stationLabel: label, question: picked, openedAt: Date.now() });
    defaultTransport
      .sendIntent(roomCodeRef.current, localUidRef.current, 'stationLock', {
        stationId,
        action: 'open',
        slotId: picked.slotId,
        questionId: picked.id,
        t: defaultTransport.getServerNow(),
      })
      .catch(() => {});
  };

  const closeQuizModal = () => {
    const cur = quizModalRef.current;
    if (cur) {
      defaultTransport
        .sendIntent(roomCodeRef.current, localUidRef.current, 'stationLock', {
          stationId: cur.stationId,
          action: 'close',
          t: defaultTransport.getServerNow(),
        })
        .catch(() => {});
    }
    setQuizModal(null);
    setQuizResult(null);
  };

  const handleStudentLogin = async (username: string, password: string, code: string) => {
    setAuthError(null);
    setAuthLoading(true);
    try {
      const uid = await defaultTransport.ensureAnonymousAuth();
      setLocalUid(uid);
      setRoomCode(code);
      setIsAdmin(false);
      setIsQuickDemo(false);
      defaultTransport.setupPresence(code, uid);
      subscribeRoom(code, uid);
      await defaultTransport.sendIntent(code, uid, 'loginRequest', {
        username: username.trim(),
        password,
        roomCode: code,
        t: defaultTransport.getServerNow(),
      });

      // Inform if no host responds within 6s
      setTimeout(() => {
        setAuthLoading((still) => {
          if (still) {
            setAuthError('Host belum merespons. Pastikan guru sudah membuka Panel Host untuk kode room ini.');
          }
          return false;
        });
      }, 6000);
    } catch (err) {
      console.error(err);
      setAuthLoading(false);
      setAuthError('Gagal terhubung. Periksa koneksi internet dan konfigurasi Firebase.');
    }
  };

  const startHostEngine = async (code: string) => {
    hostRef.current?.stop();
    const host = new AuthoritativeHostEngine(defaultTransport, code, {
      onSessionConflict: () => setHostConflict(true),
      onResumeAvailable: (snap) => setResumeSnapshot(snap),
      onLog: (entry) => setLogs((prev) => [...prev.slice(-119), entry]),
    });
    hostRef.current = host;
    await host.start();
  };

  const handleAdminLogin = async (username: string, password: string, code: string) => {
    setAuthError(null);
    setAuthLoading(true);
    try {
      const res = await defaultTransport.signInAdmin(username, password);
      if (!res.ok || !res.uid) {
        setAuthError(res.error ?? 'Login admin gagal.');
        setAuthLoading(false);
        return;
      }
      setLocalUid(res.uid);
      setRoomCode(code);
      setIsAdmin(true);
      setIsQuickDemo(false);
      setHostConflict(false);
      subscribeRoom(code, res.uid);
      subscribeAdminCollections(code);
      await startHostEngine(code);
      setView('admin_panel');
    } catch (err) {
      console.error(err);
      setAuthError('Gagal membuka Panel Host.');
    } finally {
      setAuthLoading(false);
    }
  };

  const handleQuickPlayDemo = async () => {
    setAuthError(null);
    if (defaultTransport.mode === 'firebase') {
      setAuthError('Firebase aktif — silakan login lewat tab Panel Host (Admin), lalu klik Gabung Pemain Uji atau Isi Bot (10) untuk bermain.');
      return;
    }
    setAuthLoading(true);
    try {
      const demoCode = 'DEMO01';
      const adminRes = await defaultTransport.signInAdmin('admin', '');
      const uid = adminRes.uid || 'admin_demo';
      setLocalUid(uid);
      setRoomCode(demoCode);
      setIsAdmin(true);
      setIsQuickDemo(true);
      setHostConflict(false);

      // Load starter quiz bank if empty
      const existingQ = await defaultTransport.read('questions/slot1');
      if (!existingQ) {
        const pack = buildStarterQuizPack();
        await defaultTransport.patch({
          subjects: pack.subjects,
          questions: pack.questions,
          answerKeys: pack.answerKeys,
        });
      }

      subscribeRoom(demoCode, uid);
      subscribeAdminCollections(demoCode);
      await startHostEngine(demoCode);
      await hostRef.current?.joinTestAdminPlayer(uid);
      await hostRef.current?.addSingleBot();
      await hostRef.current?.addSingleBot();
      await hostRef.current?.addSingleBot();
      await hostRef.current?.addSingleBot();
      await hostRef.current?.addSingleBot();
      await hostRef.current?.startMatch();
      setView('game');
    } catch (err) {
      console.error(err);
      setAuthError('Gagal memulai mode coba cepat.');
    } finally {
      setAuthLoading(false);
    }
  };

  const handleLeave = () => {
    if (isAdmin && !isQuickDemo && view === 'game') {
      setView('admin_panel');
      return;
    }
    loopRef.current?.stop();
    hostRef.current?.stop();
    roomUnsubsRef.current.forEach((u) => u());
    roomUnsubsRef.current = [];
    adminUnsubsRef.current.forEach((u) => u());
    adminUnsubsRef.current = [];
    setDoorModal(null);
    setQuizModal(null);
    setQuizResult(null);
    setView('home');
    setIsAdmin(false);
    setIsQuickDemo(false);
    setPlayersPublic({});
    setLocalPrivate(null);
    setMeta(INITIAL_META);
    setHostLost(false);
    defaultTransport.signOutUser().catch(() => {});
  };

  // --- Render ---
  void clockTick;
  const serverNow = defaultTransport.getServerNow();
  const playerList = Object.values(playersPublic);
  const localPub = localUid ? playersPublic[localUid] ?? null : null;
  const isSpectatorAdmin = isAdmin && !isQuickDemo && !localPub;
  const fellowImpostors =
    localPrivate?.role === 'impostor' && localPrivate.impostorUids
      ? localPrivate.impostorUids.filter((u) => u !== localUid).map((u) => playersPublic[u]).filter(Boolean)
      : [];

  return (
    <div className="w-full h-full min-h-screen bg-[#0B1120] text-slate-100">
      {view === 'home' && (
        <HomeScreen
          mode={defaultTransport.mode}
          onStudentLogin={handleStudentLogin}
          onAdminLogin={handleAdminLogin}
          onQuickPlayDemo={handleQuickPlayDemo}
          authError={authError}
          authLoading={authLoading}
          onShowSetupGuide={() => setShowGuide(true)}
        />
      )}

      {view === 'student_lobby' && (
        <StudentLobby
          roomCode={roomCode}
          localUid={localUid}
          players={playerList}
          pingMs={pingMs}
          hostLost={hostLost}
          onSelectColor={(colorId) => {
            defaultTransport
              .sendIntent(roomCode, localUid, 'color', {
                color: colorId,
                t: defaultTransport.getServerNow(),
              })
              .catch(() => {});
          }}
          onLeave={handleLeave}
        />
      )}

      {view === 'admin_panel' && (
        <AdminDashboard
          roomCode={roomCode}
          meta={meta}
          settings={settings}
          players={playerList}
          students={students}
          subjects={subjects}
          questionsBySlot={questionsBySlot}
          answerKeysBySlot={answerKeysBySlot}
          results={results}
          logs={logs}
          pingMs={pingMs}
          tabActive={tabActive}
          hostConflict={hostConflict}
          resumeSnapshot={resumeSnapshot}
          onResumeMatch={async () => {
            if (resumeSnapshot) {
              await hostRef.current?.resumeFromSnapshot(resumeSnapshot);
              setResumeSnapshot(null);
            }
          }}
          onDiscardResume={async () => {
            setResumeSnapshot(null);
            await hostRef.current?.endMatchToLobby('Match lama diakhiri admin.');
          }}
          onUpdateSettings={async (next) => {
            await hostRef.current?.updateSettings(next);
          }}
          onAddBot={async () => {
            await hostRef.current?.addSingleBot();
          }}
          onFillBots={async () => {
            await hostRef.current?.addBotsToFill();
          }}
          onRemoveBots={async () => {
            await hostRef.current?.removeAllBots();
          }}
          onStartMatch={async () => {
            const res = await hostRef.current?.startMatch();
            return res && !res.ok ? res.error ?? 'Gagal memulai match.' : null;
          }}
          onEndMatch={async () => {
            await hostRef.current?.endMatchToLobby();
          }}
          onWatchCanvas={() => setView('game')}
          onJoinAsTestPlayer={async () => {
            await hostRef.current?.joinTestAdminPlayer(localUid);
            setView('game');
          }}
          onSaveStudents={async (records) => {
            const patch: Record<string, unknown> = {};
            for (const [k, v] of Object.entries(records)) {
              patch[`students/${k}`] = v;
            }
            await defaultTransport.patch(patch);
          }}
          onDeleteStudent={async (key) => {
            await defaultTransport.del(`students/${key}`);
          }}
          onLoadStarterQuiz={async () => {
            const pack = buildStarterQuizPack();
            await defaultTransport.patch({
              subjects: pack.subjects,
              questions: pack.questions,
              answerKeys: pack.answerKeys,
            });
          }}
          onSaveQuestion={async (q, correctIndex) => {
            await defaultTransport.patch({
              [`questions/${q.slotId}/${q.id}`]: q,
              [`answerKeys/${q.slotId}/${q.id}`]: {
                questionId: q.id,
                slotId: q.slotId,
                correctIndex,
              },
            });
          }}
          onSaveQuestionsBatch={async (slotId, questions, answerKeys, mode) => {
            if (mode === 'overwrite') {
              await defaultTransport.patch({
                [`questions/${slotId}`]: questions,
                [`answerKeys/${slotId}`]: answerKeys,
              });
            } else {
              const updates: Record<string, unknown> = {};
              for (const [qid, q] of Object.entries(questions)) {
                updates[`questions/${slotId}/${qid}`] = q;
              }
              for (const [qid, k] of Object.entries(answerKeys)) {
                updates[`answerKeys/${slotId}/${qid}`] = k;
              }
              await defaultTransport.patch(updates);
            }
          }}
          onDeleteQuestion={async (slotId, qid) => {
            await defaultTransport.del(`questions/${slotId}/${qid}`);
            await defaultTransport.del(`answerKeys/${slotId}/${qid}`);
          }}
          onRestoreBackup={async (payload: BackupPayload, mode) => {
            if (mode === 'overwrite') {
              await defaultTransport.patch({
                subjects: payload.subjects ?? {},
                questions: payload.questions ?? {},
                answerKeys: payload.answerKeys ?? {},
                students: payload.students ?? {},
                ...(payload.results ? { results: payload.results } : {}),
              });
            } else {
              const updates: Record<string, unknown> = {};
              for (const [k, v] of Object.entries(payload.subjects ?? {})) updates[`subjects/${k}`] = v;
              for (const [sl, qs] of Object.entries(payload.questions ?? {})) {
                for (const [qid, q] of Object.entries(qs)) updates[`questions/${sl}/${qid}`] = q;
              }
              for (const [sl, ks] of Object.entries(payload.answerKeys ?? {})) {
                for (const [qid, k] of Object.entries(ks)) updates[`answerKeys/${sl}/${qid}`] = k;
              }
              for (const [k, v] of Object.entries(payload.students ?? {})) updates[`students/${k}`] = v;
              await defaultTransport.patch(updates);
            }
          }}
          onLogout={handleLeave}
          onOpenGuide={() => setShowGuide(true)}
        />
      )}

      {view === 'game' && (
        <div className="relative w-full h-screen overflow-hidden bg-[#0B1120]">
          <canvas
            ref={canvasRef}
            className="block w-full h-full touch-none-select"
          />

          <GameHUD
            meta={meta}
            settings={settings}
            localPub={localPub}
            localPriv={localPrivate}
            hud={hud}
            serverNow={serverNow}
            pingMs={pingMs}
            hostLost={hostLost}
            reconnecting={reconnecting}
            soundOn={soundOn}
            liteMode={liteMode}
            isSpectatorAdmin={isSpectatorAdmin}
            onToggleSound={() => {
              const next = !soundOn;
              soundEngine.enabled = next;
              setSoundOn(next);
            }}
            onToggleLite={() => {
              const next = !liteMode;
              setLiteMode(next);
              loopRef.current?.setLiteMode(next);
            }}
            onJoystick={(x, y) => loopRef.current?.setJoystick(x, y)}
            onInteract={() => loopRef.current?.triggerInteract()}
            onSkill={() => loopRef.current?.triggerSkill()}
            onEmote={(id: EmoteId) => {
              defaultTransport
                .sendIntent(roomCode, localUid, 'emote', {
                  emoteId: id,
                  t: defaultTransport.getServerNow(),
                })
                .catch(() => {});
            }}
            onLeave={handleLeave}
          />

          {meta.phase === 'reveal' && !isSpectatorAdmin && (
            <RoleRevealOverlay
              role={localPrivate?.role ?? 'survivor'}
              revealEndsAt={meta.revealEndsAt}
              serverNow={serverNow}
              fellowImpostors={fellowImpostors}
            />
          )}

          {doorModal && (
            <DoorMiniGameModal
              doorId={doorModal.doorId}
              doorLabel={doorModal.label}
              onSuccess={(doorId) => {
                soundEngine.doorOpen();
                setDoorModal(null);
                defaultTransport
                  .sendIntent(roomCode, localUid, 'doorOpen', {
                    doorId,
                    t: defaultTransport.getServerNow(),
                  })
                  .catch(() => {});
              }}
              onCancel={() => setDoorModal(null)}
            />
          )}

          {quizModal && (
            <QuizModal
              request={quizModal}
              result={quizResult}
              onSubmitAnswer={(selectedIndex) => {
                const answerId = generateId('ans');
                defaultTransport
                  .sendIntent(roomCode, localUid, 'quizAnswer', {
                    answerId,
                    stationId: quizModal.stationId,
                    slotId: quizModal.question.slotId,
                    questionId: quizModal.question.id,
                    selectedIndex,
                    t: defaultTransport.getServerNow(),
                  })
                  .catch(() => {});
              }}
              onCancel={closeQuizModal}
            />
          )}

          {meta.phase === 'ended' && (
            <MatchEndOverlay
              meta={meta}
              players={playerList}
              isAdmin={isAdmin}
              onPlayAgain={() => hostRef.current?.startMatch()}
              onReturnLobby={() => {
                if (isQuickDemo) {
                  handleLeave();
                } else {
                  hostRef.current?.returnToLobby().then(() => setView('admin_panel'));
                }
              }}
            />
          )}
        </div>
      )}

      {showGuide && <FirebaseGuideModal onClose={() => setShowGuide(false)} />}
    </div>
  );
}

// Keep unused PLAYER_COLORS reference tidy for future color previews
void PLAYER_COLORS;

export default function App() {
  return (
    <AppErrorBoundary>
      <QuizSurvivorApp />
    </AppErrorBoundary>
  );
}
