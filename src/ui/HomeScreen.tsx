import React, { useState } from 'react';
import { BookOpen, Shield, Users, Wifi, WifiOff } from 'lucide-react';
import { TransportMode } from '../net/transport';

interface HomeScreenProps {
  mode: TransportMode;
  onStudentLogin: (username: string, password: string, roomCode: string) => Promise<void>;
  onAdminLogin: (username: string, password: string, roomCode: string) => Promise<void>;
  onQuickPlayDemo: () => Promise<void>;
  authError: string | null;
  authLoading: boolean;
  onShowSetupGuide: () => void;
}

export const HomeScreen: React.FC<HomeScreenProps> = ({
  mode,
  onStudentLogin,
  onAdminLogin,
  onQuickPlayDemo,
  authError,
  authLoading,
  onShowSetupGuide,
}) => {
  const [tab, setTab] = useState<'siswa' | 'admin'>('siswa');
  const [roomCode, setRoomCode] = useState('KELAS1');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const rc = roomCode.trim().toUpperCase() || 'KELAS1';
    if (tab === 'siswa') {
      await onStudentLogin(username, password, rc);
    } else {
      await onAdminLogin(username || 'admin', password, rc);
    }
  };

  return (
    <div className="min-h-screen w-full bg-[#0B1120] text-slate-100 flex flex-col">
      {/* Clean 3-zone top bar */}
      <header className="w-full max-w-6xl mx-auto px-6 py-4 flex items-center justify-between gap-6 border-b border-slate-800/80">
        <div className="font-bold text-lg tracking-tight text-white whitespace-nowrap shrink-0">
          Quiz Survivor
        </div>
        <div className="flex items-center gap-5 text-sm text-slate-400">
          <button
            type="button"
            onClick={onShowSetupGuide}
            className="hover:text-white transition-colors whitespace-nowrap shrink-0 cursor-pointer flex items-center gap-1.5"
          >
            <BookOpen className="w-4 h-4" />
            Panduan Firebase
          </button>
        </div>
        <button
          type="button"
          onClick={onQuickPlayDemo}
          disabled={authLoading}
          className="px-4 py-2 text-sm font-semibold rounded-lg bg-amber-500 text-slate-950 hover:bg-amber-400 transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
        >
          Coba Cepat
        </button>
      </header>

      {/* Main split layout with strong viewport presence */}
      <main className="flex-1 w-full max-w-6xl mx-auto px-6 py-8 lg:py-12 grid grid-cols-1 lg:grid-cols-12 gap-10 items-center">
        {/* Left: Hero copy & game summary */}
        <section className="lg:col-span-7 space-y-6">
          <div className="text-sm text-amber-400 font-medium flex items-center gap-2">
            {mode === 'firebase' ? (
              <>
                <Wifi className="w-4 h-4" />
                <span>Terhubung ke Firebase Realtime Database</span>
              </>
            ) : (
              <>
                <WifiOff className="w-4 h-4 text-slate-400" />
                <span className="text-slate-300">Mode Lokal (Uji Offline / Multi-Tab)</span>
              </>
            )}
          </div>

          <h1 className="text-4xl sm:text-5xl font-extrabold tracking-tight text-white leading-[1.1] text-balance">
            Quiz Survivor: Impostor Hunt
          </h1>

          <p className="text-base sm:text-lg text-slate-300 max-w-xl leading-relaxed">
            Game bertahan hidup multiplayer untuk kelas. Survivor menyelesaikan soal kuis di 9 ruangan
            sambil menghindari buruan Impostor, membuka pintu terkunci lewat mini-game, dan meraih
            boost kecepatan dari setiap jawaban benar.
          </p>

          <div className="grid grid-cols-3 gap-6 pt-4 border-t border-slate-800/80 max-w-xl">
            <div>
              <div className="text-2xl font-bold text-white tabular-nums">9</div>
              <div className="text-xs text-slate-400 mt-0.5">Ruangan terhubung</div>
            </div>
            <div>
              <div className="text-2xl font-bold text-white tabular-nums">10</div>
              <div className="text-xs text-slate-400 mt-0.5">Pemain maks per room</div>
            </div>
            <div>
              <div className="text-2xl font-bold text-white tabular-nums">60 Hz</div>
              <div className="text-xs text-slate-400 mt-0.5">Loop Canvas mulus</div>
            </div>
          </div>

          <div className="text-xs text-slate-400 flex flex-wrap items-center gap-2 pt-2">
            <span>WASD / Panah atau Joystick HP</span>
            <span aria-hidden="true">·</span>
            <span>E untuk pintu &amp; soal</span>
            <span aria-hidden="true">·</span>
            <span>Spasi untuk Shield / Tembak</span>
          </div>
        </section>

        {/* Right: Login card */}
        <section className="lg:col-span-5">
          <div className="bg-[#131C31] border border-slate-800 rounded-2xl p-6 sm:p-7 shadow-xl">
            {/* Segmented mode switch */}
            <div className="grid grid-cols-2 gap-1 p-1 bg-slate-900/90 rounded-lg mb-6">
              <button
                type="button"
                onClick={() => {
                  setTab('siswa');
                  setUsername('');
                  setPassword('');
                }}
                className={`min-h-[44px] text-sm font-semibold rounded-md transition-colors flex items-center justify-center gap-2 cursor-pointer ${
                  tab === 'siswa' ? 'bg-slate-800 text-white' : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                <Users className="w-4 h-4" />
                Siswa
              </button>
              <button
                type="button"
                onClick={() => {
                  setTab('admin');
                  setUsername('admin');
                  setPassword('');
                }}
                className={`min-h-[44px] text-sm font-semibold rounded-md transition-colors flex items-center justify-center gap-2 cursor-pointer ${
                  tab === 'admin' ? 'bg-slate-800 text-white' : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                <Shield className="w-4 h-4" />
                Panel Host (Admin)
              </button>
            </div>

            <form onSubmit={handleSubmit} className="space-y-4">
              <div>
                <label className="block text-xs font-medium text-slate-300 mb-1.5">
                  Kode Room
                </label>
                <input
                  type="text"
                  value={roomCode}
                  onChange={(e) => setRoomCode(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 10))}
                  placeholder="KELAS1"
                  required
                  className="w-full min-h-[44px] px-3.5 rounded-lg bg-slate-900 border border-slate-700 text-white font-mono tracking-wider focus:outline-none focus:border-amber-500"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-300 mb-1.5">
                  {tab === 'siswa' ? 'Username Siswa (dari daftar guru)' : 'Username Admin'}
                </label>
                <input
                  type="text"
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  placeholder={tab === 'siswa' ? 'contoh: budi01' : 'admin'}
                  required
                  autoComplete="username"
                  className="w-full min-h-[44px] px-3.5 rounded-lg bg-slate-900 border border-slate-700 text-white focus:outline-none focus:border-amber-500"
                />
              </div>

              {(tab === 'siswa' || mode === 'firebase') && (
                <div>
                  <label className="block text-xs font-medium text-slate-300 mb-1.5">
                    Password
                  </label>
                  <input
                    type="password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="Masukkan password"
                    required={tab === 'siswa' || mode === 'firebase'}
                    autoComplete="current-password"
                    className="w-full min-h-[44px] px-3.5 rounded-lg bg-slate-900 border border-slate-700 text-white focus:outline-none focus:border-amber-500"
                  />
                </div>
              )}

              {tab === 'admin' && mode === 'local' && (
                <p className="text-xs text-slate-400 leading-relaxed">
                  Dalam Mode Lokal, Panel Host langsung berjalan di tab browser ini tanpa password
                  Firebase. Untuk keamanan kelas online, aktifkan Firebase pada Panduan Setup.
                </p>
              )}

              {authError && (
                <div className="text-sm text-red-300 bg-red-950/50 border border-red-800/70 rounded-lg px-3.5 py-2.5">
                  {authError}
                </div>
              )}

              <button
                type="submit"
                disabled={authLoading}
                className="w-full min-h-[48px] rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold text-sm transition-colors cursor-pointer disabled:opacity-50"
              >
                {authLoading
                  ? 'Memproses...'
                  : tab === 'siswa'
                    ? 'Masuk ke Room'
                    : 'Buka Panel Host'}
              </button>
            </form>

            {tab === 'siswa' && mode === 'local' && (
              <div className="mt-5 pt-4 border-t border-slate-800 text-xs text-slate-400 leading-relaxed">
                Belum punya akun siswa? Klik <strong className="text-slate-200">Coba Cepat</strong>{' '}
                di kanan atas untuk langsung mencoba game bersama bot, atau buka tab kedua sebagai{' '}
                <strong className="text-slate-200">Panel Host</strong> untuk mengimpor Excel siswa.
              </div>
            )}
          </div>
        </section>
      </main>
    </div>
  );
};
