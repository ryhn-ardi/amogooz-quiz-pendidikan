import React, { useEffect, useMemo, useState } from 'react';
import { X } from 'lucide-react';

interface DoorMiniGameModalProps {
  doorId: string;
  doorLabel: string;
  onSuccess: (doorId: string) => void;
  onCancel: () => void;
}

type MiniType = 'simon' | 'slider' | 'wires' | 'timing';

const SYMBOLS = [
  { id: 0, label: '1 ▲', bg: 'bg-red-600 hover:bg-red-500', activeBg: 'bg-red-300 scale-105' },
  { id: 1, label: '2 ●', bg: 'bg-blue-600 hover:bg-blue-500', activeBg: 'bg-blue-300 scale-105' },
  { id: 2, label: '3 ■', bg: 'bg-emerald-600 hover:bg-emerald-500', activeBg: 'bg-emerald-300 scale-105' },
  { id: 3, label: '4 ◆', bg: 'bg-amber-600 hover:bg-amber-500', activeBg: 'bg-amber-300 scale-105' },
];

export const DoorMiniGameModal: React.FC<DoorMiniGameModalProps> = ({
  doorId,
  doorLabel,
  onSuccess,
  onCancel,
}) => {
  const miniType = useMemo<MiniType>(() => {
    const list: MiniType[] = ['simon', 'slider', 'wires', 'timing'];
    return list[Math.floor(Math.random() * list.length)];
  }, []);

  const [timeLeft, setTimeLeft] = useState(10);
  const [failMsg, setFailMsg] = useState<string | null>(null);
  const [cooldown, setCooldown] = useState(false);

  // Overall 10s timer
  useEffect(() => {
    const t = setInterval(() => {
      setTimeLeft((prev) => {
        if (prev <= 1) {
          onCancel();
          return 0;
        }
        return prev - 1;
      });
    }, 1000);
    return () => clearInterval(t);
  }, [onCancel]);

  const triggerFail = (msg: string) => {
    setFailMsg(msg);
    setCooldown(true);
    setTimeout(() => {
      setFailMsg(null);
      setCooldown(false);
    }, 2000);
  };

  // --- 1. SIMON ---
  const [simonSeq] = useState<number[]>(() => [0, 1, 2].map(() => Math.floor(Math.random() * 4)));
  const [simonInput, setSimonInput] = useState<number[]>([]);
  const [simonLit, setSimonLit] = useState<number | null>(null);
  const [simonShowing, setSimonShowing] = useState(true);

  useEffect(() => {
    if (miniType !== 'simon') return;
    let alive = true;
    const play = async () => {
      setSimonShowing(true);
      await new Promise((r) => setTimeout(r, 350));
      for (const s of simonSeq) {
        if (!alive) return;
        setSimonLit(s);
        await new Promise((r) => setTimeout(r, 420));
        setSimonLit(null);
        await new Promise((r) => setTimeout(r, 200));
      }
      if (alive) setSimonShowing(false);
    };
    play();
    return () => {
      alive = false;
    };
  }, [miniType, simonSeq]);

  const handleSimonTap = (idx: number) => {
    if (simonShowing || cooldown) return;
    const next = [...simonInput, idx];
    if (simonSeq[next.length - 1] !== idx) {
      setSimonInput([]);
      triggerFail('Urutan salah! Tunggu 2 detik lalu ulangi.');
      return;
    }
    setSimonInput(next);
    if (next.length === simonSeq.length) {
      onSuccess(doorId);
    }
  };

  // --- 2. SLIDER ---
  const [targetRange] = useState(() => {
    const start = 35 + Math.floor(Math.random() * 30);
    return { start, end: start + 18 };
  });
  const [sliderVal, setSliderVal] = useState(10);

  const checkSlider = () => {
    if (cooldown) return;
    if (sliderVal >= targetRange.start && sliderVal <= targetRange.end) {
      onSuccess(doorId);
    } else {
      triggerFail('Belum tepat di zona hijau!');
    }
  };

  // --- 3. WIRES (accessible symbol + number matching) ---
  const wireDefs = useMemo(
    () => [
      { id: 'A', label: 'A ▲', color: 'bg-red-500' },
      { id: 'B', label: 'B ●', color: 'bg-blue-500' },
      { id: 'C', label: 'C ■', color: 'bg-emerald-500' },
    ],
    []
  );
  const rightOrder = useMemo(() => [...wireDefs].sort(() => Math.random() - 0.5), [wireDefs]);
  const [selectedLeft, setSelectedLeft] = useState<string | null>(null);
  const [matched, setMatched] = useState<Record<string, boolean>>({});

  const handleWireRight = (id: string) => {
    if (cooldown || !selectedLeft) return;
    if (selectedLeft === id) {
      const next = { ...matched, [id]: true };
      setMatched(next);
      setSelectedLeft(null);
      if (Object.keys(next).length === wireDefs.length) {
        onSuccess(doorId);
      }
    } else {
      setSelectedLeft(null);
      triggerFail('Kabel tidak cocok!');
    }
  };

  // --- 4. TIMING BAR ---
  const [barPos, setBarPos] = useState(0);
  const [barZone] = useState(() => ({ start: 42, end: 68 }));
  useEffect(() => {
    if (miniType !== 'timing') return;
    let dir = 1;
    let val = 0;
    const id = setInterval(() => {
      val += dir * 3.4;
      if (val >= 100) {
        val = 100;
        dir = -1;
      } else if (val <= 0) {
        val = 0;
        dir = 1;
      }
      setBarPos(val);
    }, 25);
    return () => clearInterval(id);
  }, [miniType]);

  const checkTiming = () => {
    if (cooldown) return;
    if (barPos >= barZone.start && barPos <= barZone.end) {
      onSuccess(doorId);
    } else {
      triggerFail('Meleset dari zona target!');
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-xs flex items-center justify-center p-4">
      <div className="w-full max-w-md bg-[#131C31] border border-slate-700 rounded-2xl p-6 shadow-2xl">
        <div className="flex items-center justify-between mb-4">
          <div>
            <h3 className="text-lg font-bold text-white">Buka {doorLabel}</h3>
            <p className="text-xs text-slate-400 tabular-nums">Sisa waktu: {timeLeft} detik</p>
          </div>
          <button
            type="button"
            onClick={onCancel}
            className="min-w-[44px] min-h-[44px] rounded-lg bg-slate-800 hover:bg-slate-700 flex items-center justify-center text-slate-300 cursor-pointer"
            aria-label="Batal"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {miniType === 'simon' && (
          <div className="space-y-4">
            <p className="text-sm text-slate-300">
              {simonShowing ? 'Perhatikan urutan tombol...' : `Tekan urutan (${simonInput.length}/${simonSeq.length})`}
            </p>
            <div className="grid grid-cols-2 gap-3">
              {SYMBOLS.map((s) => (
                <button
                  key={s.id}
                  type="button"
                  onClick={() => handleSimonTap(s.id)}
                  className={`min-h-[72px] rounded-xl font-bold text-xl text-white transition-all cursor-pointer ${
                    simonLit === s.id ? s.activeBg : s.bg
                  }`}
                >
                  {s.label}
                </button>
              ))}
            </div>
          </div>
        )}

        {miniType === 'slider' && (
          <div className="space-y-5">
            <p className="text-sm text-slate-300">Geser penunjuk ke dalam zona hijau lalu tekan Kunci.</p>
            <div className="relative h-10 bg-slate-900 rounded-xl border border-slate-700 overflow-hidden">
              <div
                className="absolute top-0 bottom-0 bg-emerald-500/45 border-x-2 border-emerald-400"
                style={{ left: `${targetRange.start}%`, width: `${targetRange.end - targetRange.start}%` }}
              />
              <div
                className="absolute top-0 bottom-0 w-1.5 bg-amber-400"
                style={{ left: `${sliderVal}%` }}
              />
            </div>
            <input
              type="range"
              min={0}
              max={100}
              value={sliderVal}
              onChange={(e) => setSliderVal(Number(e.target.value))}
              className="w-full h-11 accent-amber-500 cursor-pointer"
            />
            <button
              type="button"
              onClick={checkSlider}
              disabled={cooldown}
              className="w-full min-h-[48px] rounded-xl bg-emerald-600 hover:bg-emerald-500 font-bold text-white cursor-pointer disabled:opacity-50"
            >
              Buka Pintu
            </button>
          </div>
        )}

        {miniType === 'wires' && (
          <div className="space-y-4">
            <p className="text-sm text-slate-300">Pilih kabel kiri, lalu pasangkan ke simbol yang sama di kanan.</p>
            <div className="grid grid-cols-2 gap-6">
              <div className="space-y-3">
                {wireDefs.map((w) => (
                  <button
                    key={w.id}
                    type="button"
                    disabled={matched[w.id]}
                    onClick={() => setSelectedLeft(w.id)}
                    className={`w-full min-h-[52px] rounded-xl font-bold text-white flex items-center justify-center gap-2 border-2 transition-all cursor-pointer ${
                      matched[w.id]
                        ? 'opacity-35 border-emerald-400 bg-slate-800'
                        : selectedLeft === w.id
                          ? `border-amber-300 scale-105 ${w.color}`
                          : `border-transparent ${w.color}`
                    }`}
                  >
                    {w.label}
                  </button>
                ))}
              </div>
              <div className="space-y-3">
                {rightOrder.map((w) => (
                  <button
                    key={w.id}
                    type="button"
                    disabled={matched[w.id]}
                    onClick={() => handleWireRight(w.id)}
                    className={`w-full min-h-[52px] rounded-xl font-bold text-white flex items-center justify-center gap-2 border-2 transition-all cursor-pointer ${
                      matched[w.id]
                        ? 'opacity-35 border-emerald-400 bg-slate-800'
                        : `border-slate-600 ${w.color}`
                    }`}
                  >
                    {w.label}
                  </button>
                ))}
              </div>
            </div>
          </div>
        )}

        {miniType === 'timing' && (
          <div className="space-y-5">
            <p className="text-sm text-slate-300">Tekan tombol tepat saat garis kuning berada di zona hijau!</p>
            <div className="relative h-12 bg-slate-900 rounded-xl border border-slate-700 overflow-hidden">
              <div
                className="absolute top-0 bottom-0 bg-emerald-500/45 border-x-2 border-emerald-400"
                style={{ left: `${barZone.start}%`, width: `${barZone.end - barZone.start}%` }}
              />
              <div
                className="absolute top-0 bottom-0 w-2 bg-amber-400 shadow-lg"
                style={{ left: `calc(${barPos}% - 4px)` }}
              />
            </div>
            <button
              type="button"
              onClick={checkTiming}
              disabled={cooldown}
              className="w-full min-h-[52px] rounded-xl bg-amber-500 hover:bg-amber-400 font-bold text-slate-950 text-base cursor-pointer disabled:opacity-50"
            >
              Tekan Sekarang
            </button>
          </div>
        )}

        {failMsg && (
          <div className="mt-4 text-sm text-red-300 bg-red-950/50 border border-red-800/60 rounded-lg px-3 py-2">
            {failMsg}
          </div>
        )}
      </div>
    </div>
  );
};
