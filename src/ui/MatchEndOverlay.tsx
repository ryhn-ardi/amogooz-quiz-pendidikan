import React from 'react';
import { Trophy, Skull } from 'lucide-react';
import { PlayerPublic, RoomMeta } from '../game/types';

interface MatchEndOverlayProps {
  meta: RoomMeta;
  players: PlayerPublic[];
  isAdmin: boolean;
  onPlayAgain: () => void;
  onReturnLobby: () => void;
}

export const MatchEndOverlay: React.FC<MatchEndOverlayProps> = ({
  meta,
  players,
  isAdmin,
  onPlayAgain,
  onReturnLobby,
}) => {
  const survivorWin = meta.winner === 'survivor';
  const impostorWin = meta.winner === 'impostor';

  return (
    <div className="fixed inset-0 z-50 bg-[#060A14]/92 backdrop-blur-xs flex items-center justify-center p-4">
      <div className="w-full max-w-xl bg-[#131C31] border border-slate-700 rounded-2xl p-6 sm:p-8 text-center shadow-2xl">
        <div
          className={`w-16 h-16 rounded-2xl mx-auto mb-5 flex items-center justify-center border ${
            survivorWin
              ? 'bg-emerald-950/70 border-emerald-500/60 text-emerald-400'
              : impostorWin
                ? 'bg-red-950/70 border-red-500/60 text-red-400'
                : 'bg-slate-800 border-slate-600 text-slate-300'
          }`}
        >
          {impostorWin ? <Skull className="w-8 h-8" /> : <Trophy className="w-8 h-8" />}
        </div>

        <h2
          className={`text-3xl font-extrabold tracking-tight ${
            survivorWin ? 'text-emerald-400' : impostorWin ? 'text-red-400' : 'text-white'
          }`}
        >
          {survivorWin ? 'Survivor Menang!' : impostorWin ? 'Impostor Menang!' : 'Match Berakhir'}
        </h2>
        <p className="text-slate-300 mt-2 text-sm">{meta.winReason}</p>

        {meta.isTrialMatch && (
          <p className="text-xs text-amber-300 mt-2">
            Match uji coba (dengan bot/admin) — nilai tidak disimpan ke tabel nilai siswa.
          </p>
        )}

        <div className="mt-6 border-t border-slate-800 pt-4 text-left max-h-56 overflow-y-auto space-y-2">
          <div className="grid grid-cols-12 text-xs text-slate-400 px-2 pb-1">
            <span className="col-span-6">Nama</span>
            <span className="col-span-3 text-right">Task</span>
            <span className="col-span-3 text-right">Kill</span>
          </div>
          {players.map((p) => (
            <div
              key={p.uid}
              className="grid grid-cols-12 items-center text-sm bg-slate-900/60 rounded-lg px-3 py-2"
            >
              <span className="col-span-6 font-medium text-white truncate">
                {p.isBot ? `BOT · ${p.nama}` : p.nama}
              </span>
              <span className="col-span-3 text-right font-mono tabular-nums text-emerald-300">
                {p.tasksSolved}
              </span>
              <span className="col-span-3 text-right font-mono tabular-nums text-red-300">
                {p.kills}
              </span>
            </div>
          ))}
        </div>

        <div className="mt-6 flex flex-col sm:flex-row gap-3 justify-center">
          {isAdmin ? (
            <>
              <button
                type="button"
                onClick={onPlayAgain}
                className="min-h-[46px] px-6 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold text-sm cursor-pointer"
              >
                Main Lagi
              </button>
              <button
                type="button"
                onClick={onReturnLobby}
                className="min-h-[46px] px-6 rounded-xl bg-slate-800 hover:bg-slate-700 text-white font-semibold text-sm cursor-pointer"
              >
                Kembali ke Lobby
              </button>
            </>
          ) : (
            <div className="text-sm text-slate-400">Menunggu guru memulai ronde berikutnya...</div>
          )}
        </div>
      </div>
    </div>
  );
};
