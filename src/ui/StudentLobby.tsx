import React from 'react';
import { LogOut } from 'lucide-react';
import { PLAYER_COLORS, PlayerPublic } from '../game/types';

interface StudentLobbyProps {
  roomCode: string;
  localUid: string;
  players: PlayerPublic[];
  pingMs: number;
  hostLost: boolean;
  onSelectColor: (colorId: string) => void;
  onLeave: () => void;
}

export const StudentLobby: React.FC<StudentLobbyProps> = ({
  roomCode,
  localUid,
  players,
  pingMs,
  hostLost,
  onSelectColor,
  onLeave,
}) => {
  const me = players.find((p) => p.uid === localUid);

  return (
    <div className="min-h-screen w-full bg-[#0B1120] text-slate-100 flex flex-col">
      <header className="w-full max-w-5xl mx-auto px-6 py-4 flex items-center justify-between border-b border-slate-800">
        <div>
          <h1 className="text-lg font-bold text-white">Room {roomCode}</h1>
          <div className="text-xs text-slate-400 font-mono tabular-nums">
            {players.length}/10 pemain · {pingMs} ms
          </div>
        </div>
        <button
          type="button"
          onClick={onLeave}
          className="min-h-[42px] px-4 rounded-xl bg-slate-800 hover:bg-slate-700 text-xs font-semibold text-slate-200 flex items-center gap-2 cursor-pointer"
        >
          <LogOut className="w-4 h-4" />
          Keluar
        </button>
      </header>

      <main className="flex-1 w-full max-w-5xl mx-auto px-6 py-8 grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
        <section className="lg:col-span-5 bg-[#131C31] border border-slate-800 rounded-2xl p-6 space-y-5">
          <div>
            <h2 className="text-base font-bold text-white">Pilih Warna Karakter</h2>
            <p className="text-xs text-slate-400 mt-1">
              Menunggu guru (admin) memulai permainan...
            </p>
          </div>
          <div className="grid grid-cols-5 gap-2.5">
            {PLAYER_COLORS.map((c) => {
              const active = me?.color === c.id;
              return (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => onSelectColor(c.id)}
                  title={c.name}
                  className={`aspect-square rounded-xl border-2 transition-transform cursor-pointer flex items-center justify-center ${
                    active ? 'border-white scale-105' : 'border-transparent hover:scale-105'
                  }`}
                  style={{ backgroundColor: c.hex }}
                  aria-label={c.name}
                />
              );
            })}
          </div>
          {hostLost && (
            <div className="text-xs text-amber-300 bg-amber-950/50 border border-amber-700/60 rounded-xl px-4 py-3">
              Host terputus, menunggu admin kembali...
            </div>
          )}
        </section>

        <section className="lg:col-span-7 bg-[#131C31] border border-slate-800 rounded-2xl overflow-hidden">
          <div className="px-5 py-3.5 border-b border-slate-800 text-sm font-bold text-white">
            Pemain Bergabung ({players.length}/10)
          </div>
          <div className="divide-y divide-slate-800/80">
            {players.map((p) => {
              const colorObj = PLAYER_COLORS.find((c) => c.id === p.color);
              return (
                <div key={p.uid} className="px-5 py-3 flex items-center justify-between text-sm">
                  <div className="flex items-center gap-3">
                    <span
                      className="w-4 h-4 rounded-full shrink-0 border border-white/25"
                      style={{ backgroundColor: colorObj?.hex ?? '#3B82F6' }}
                    />
                    <span className="font-semibold text-white">
                      {p.isBot ? `BOT · ${p.nama}` : p.nama}
                      {p.uid === localUid ? ' (Anda)' : ''}
                    </span>
                  </div>
                  <span className="text-xs text-slate-400">{p.kelas}</span>
                </div>
              );
            })}
          </div>
        </section>
      </main>
    </div>
  );
};
