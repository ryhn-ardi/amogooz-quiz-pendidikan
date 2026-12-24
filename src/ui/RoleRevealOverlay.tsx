import React from 'react';
import { Shield, Crosshair } from 'lucide-react';
import { PlayerPublic, Role } from '../game/types';

interface RoleRevealOverlayProps {
  role: Role;
  revealEndsAt: number;
  serverNow: number;
  fellowImpostors: PlayerPublic[];
}

export const RoleRevealOverlay: React.FC<RoleRevealOverlayProps> = ({
  role,
  revealEndsAt,
  serverNow,
  fellowImpostors,
}) => {
  const secs = Math.max(0, Math.ceil((revealEndsAt - serverNow) / 1000));
  const isImp = role === 'impostor';

  return (
    <div className="fixed inset-0 z-50 bg-[#060A14]/95 flex flex-col items-center justify-center px-6 text-center">
      <div
        className={`w-20 h-20 rounded-2xl flex items-center justify-center mb-6 border ${
          isImp
            ? 'bg-red-950/60 border-red-500/60 text-red-400'
            : 'bg-emerald-950/60 border-emerald-500/60 text-emerald-400'
        }`}
      >
        {isImp ? <Crosshair className="w-10 h-10" /> : <Shield className="w-10 h-10" />}
      </div>

      <p className="text-sm text-slate-400 mb-2">Peran Anda di match ini</p>
      <h2
        className={`text-4xl sm:text-5xl font-extrabold tracking-tight mb-4 ${
          isImp ? 'text-red-400' : 'text-emerald-400'
        }`}
      >
        {isImp ? 'IMPOSTOR' : 'SURVIVOR'}
      </h2>

      <p className="text-slate-300 max-w-md leading-relaxed mb-6">
        {isImp
          ? 'Burulah semua Survivor sebelum task selesai! Tembakan spread 3 arah aktif. Anda juga bisa mengerjakan soal untuk boost speed.'
          : 'Selesaikan task soal kuis bersama tim sambil bertahan hidup! Gunakan Shield untuk menahan tembakan Impostor.'}
      </p>

      {isImp && fellowImpostors.length > 0 && (
        <div className="bg-red-950/40 border border-red-900/60 rounded-xl px-5 py-3 mb-6">
          <div className="text-xs text-red-300 mb-1">Rekan Impostor</div>
          <div className="text-sm font-semibold text-white">
            {fellowImpostors.map((p) => p.nama).join(' · ')}
          </div>
        </div>
      )}

      <div className="text-sm text-slate-400 tabular-nums">
        Permainan dimulai dalam <span className="font-mono font-bold text-white">{secs}</span> detik
      </div>
    </div>
  );
};
