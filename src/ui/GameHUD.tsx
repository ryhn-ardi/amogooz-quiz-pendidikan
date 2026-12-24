import React, { useState } from 'react';
import {
  Crosshair,
  DoorOpen,
  FileQuestion,
  LogOut,
  Shield,
  Smile,
  Volume2,
  VolumeX,
  Zap,
} from 'lucide-react';
import {
  EMOTE_LIST,
  EmoteId,
  GameSettings,
  PlayerPrivate,
  PlayerPublic,
  RoomMeta,
} from '../game/types';
import { HudTelemetry } from '../game/loop';
import { VirtualJoystick } from './VirtualJoystick';

interface GameHUDProps {
  meta: RoomMeta;
  settings: GameSettings;
  localPub: PlayerPublic | null;
  localPriv: PlayerPrivate | null;
  hud: HudTelemetry;
  serverNow: number;
  pingMs: number;
  hostLost: boolean;
  reconnecting: boolean;
  soundOn: boolean;
  liteMode: boolean;
  isSpectatorAdmin: boolean;
  onToggleSound: () => void;
  onToggleLite: () => void;
  onJoystick: (x: number, y: number) => void;
  onInteract: () => void;
  onSkill: () => void;
  onEmote: (id: EmoteId) => void;
  onLeave: () => void;
}

function fmtTime(ms: number): string {
  const s = Math.max(0, Math.ceil(ms / 1000));
  const m = Math.floor(s / 60);
  const r = s % 60;
  return `${m}:${r.toString().padStart(2, '0')}`;
}

export const GameHUD: React.FC<GameHUDProps> = ({
  meta,
  settings,
  localPub,
  localPriv,
  hud,
  serverNow,
  pingMs,
  hostLost,
  reconnecting,
  soundOn,
  liteMode,
  isSpectatorAdmin,
  onToggleSound,
  onToggleLite,
  onJoystick,
  onInteract,
  onSkill,
  onEmote,
  onLeave,
}) => {
  const [emoteOpen, setEmoteOpen] = useState(false);

  const isImp = localPriv?.role === 'impostor';
  const taskPct = meta.taskGoal > 0 ? Math.min(100, (meta.taskProgress / meta.taskGoal) * 100) : 0;
  const roundLeft = meta.roundEndsAt > 0 ? Math.max(0, meta.roundEndsAt - serverNow) : null;
  const shootCd = isImp ? Math.max(0, Math.ceil(((localPriv?.shootCooldownUntil ?? 0) - serverNow) / 1000)) : 0;
  const shieldCd = !isImp ? Math.max(0, Math.ceil(((localPriv?.shieldCooldownUntil ?? 0) - serverNow) / 1000)) : 0;
  const boostLeft = localPub && localPub.boostUntil > serverNow ? Math.ceil((localPub.boostUntil - serverNow) / 1000) : 0;
  const slowLeft = localPub && localPub.slowUntil > serverNow ? Math.ceil((localPub.slowUntil - serverNow) / 1000) : 0;

  const canInteractDoor = hud.nearestDoorId && hud.nearestDoorState === 'locked';
  const canInteractStation = hud.nearestStationId && !hud.nearestStationBusy;
  const taskCdLeft = localPub && localPub.taskCooldownUntil > serverNow ? Math.ceil((localPub.taskCooldownUntil - serverNow) / 1000) : 0;

  return (
    <div className="pointer-events-none fixed inset-0 z-30 flex flex-col justify-between p-2.5 sm:p-4">
      {/* TOP BAR (compact, <= 12% viewport on mobile) */}
      <div className="flex items-start justify-between gap-2">
        {/* Left: Task progress + HP/Role */}
        <div className="pointer-events-auto bg-[#0B1120]/82 backdrop-blur-xs border border-slate-700/70 rounded-xl px-3 py-2 flex flex-col gap-1.5 min-w-[170px] sm:min-w-[230px]">
          <div className="flex items-center justify-between gap-3 text-xs">
            <span className={`font-bold ${isSpectatorAdmin ? 'text-amber-400' : isImp ? 'text-red-400' : 'text-emerald-400'}`}>
              {isSpectatorAdmin ? 'PENGAWAS' : localPub && !localPub.alive ? 'SPECTATOR' : isImp ? 'IMPOSTOR' : 'SURVIVOR'}
            </span>
            <span className="text-slate-300 font-mono tabular-nums">
              Task {meta.taskProgress}/{meta.taskGoal}
            </span>
          </div>
          <div className="w-full h-2 bg-slate-800 rounded-full overflow-hidden">
            <div
              className="h-full bg-emerald-500 transition-all duration-200"
              style={{ width: `${taskPct}%` }}
            />
          </div>
          {!isSpectatorAdmin && localPub && !isImp && (
            <div className="flex items-center gap-2 text-[11px] font-mono tabular-nums text-slate-300">
              <span>HP {Math.round(localPub.hp)}/{localPub.maxHp}</span>
              <div className="flex-1 h-1.5 bg-slate-800 rounded-full overflow-hidden">
                <div
                  className={`h-full transition-all duration-150 ${
                    localPub.hp / localPub.maxHp > 0.5 ? 'bg-emerald-400' : localPub.hp / localPub.maxHp > 0.25 ? 'bg-amber-400' : 'bg-red-500'
                  }`}
                  style={{ width: `${Math.max(0, (localPub.hp / localPub.maxHp) * 100)}%` }}
                />
              </div>
            </div>
          )}
          {(boostLeft > 0 || slowLeft > 0) && (
            <div className="text-[11px] font-mono tabular-nums flex items-center gap-2">
              {boostLeft > 0 && <span className="text-amber-300">Boost {boostLeft}d</span>}
              {slowLeft > 0 && <span className="text-red-300">Slow {slowLeft}d</span>}
            </div>
          )}
        </div>

        {/* Center/Right: Room, Timer, Ping, Quick toggles */}
        <div className="pointer-events-auto flex items-center gap-1.5">
          <div className="hidden sm:flex items-center gap-2.5 bg-[#0B1120]/82 backdrop-blur-xs border border-slate-700/70 rounded-xl px-3 py-2 text-xs text-slate-200">
            <span className="font-semibold">{hud.roomName}</span>
            {roundLeft !== null && (
              <>
                <span className="text-slate-600">·</span>
                <span className={`font-mono tabular-nums font-bold ${roundLeft < 60000 ? 'text-red-400' : 'text-amber-300'}`}>
                  {fmtTime(roundLeft)}
                </span>
              </>
            )}
            <span className="text-slate-600">·</span>
            <span className={`font-mono tabular-nums ${pingMs > 180 ? 'text-red-400' : pingMs > 90 ? 'text-amber-300' : 'text-emerald-300'}`}>
              {pingMs} ms
            </span>
          </div>

          <button
            type="button"
            onClick={onToggleLite}
            title="Mode Grafis Ringan"
            className={`min-w-[40px] min-h-[40px] rounded-xl border flex items-center justify-center cursor-pointer transition-colors ${
              liteMode
                ? 'bg-amber-500/25 border-amber-400 text-amber-300'
                : 'bg-[#0B1120]/82 border-slate-700/70 text-slate-300 hover:text-white'
            }`}
          >
            <Zap className="w-4 h-4" />
          </button>

          <button
            type="button"
            onClick={onToggleSound}
            title={soundOn ? 'Matikan Suara' : 'Nyalakan Suara'}
            className="min-w-[40px] min-h-[40px] rounded-xl bg-[#0B1120]/82 border border-slate-700/70 text-slate-300 hover:text-white flex items-center justify-center cursor-pointer"
          >
            {soundOn ? <Volume2 className="w-4 h-4" /> : <VolumeX className="w-4 h-4" />}
          </button>

          <button
            type="button"
            onClick={onLeave}
            title="Keluar"
            className="min-w-[40px] min-h-[40px] rounded-xl bg-[#0B1120]/82 border border-slate-700/70 text-slate-300 hover:text-red-300 flex items-center justify-center cursor-pointer"
          >
            <LogOut className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Low FPS recommendation banner */}
      {hud.lowFpsSuggested && !liteMode && (
        <div className="pointer-events-auto self-center bg-amber-950/90 border border-amber-500/60 rounded-xl px-4 py-2 text-xs text-amber-100 flex items-center gap-3">
          <span>FPS terdeteksi rendah ({hud.fps}). Aktifkan Mode Grafis Ringan agar lebih mulus?</span>
          <button
            type="button"
            onClick={onToggleLite}
            className="px-3 py-1 rounded-lg bg-amber-500 text-slate-950 font-bold cursor-pointer"
          >
            Aktifkan
          </button>
        </div>
      )}

      {/* Resuming countdown banner */}
      {meta.phase === 'resuming' && (
        <div className="self-center bg-slate-900/92 border border-amber-400 rounded-2xl px-6 py-4 text-center">
          <div className="text-sm text-amber-300 font-semibold">Admin kembali — melanjutkan match</div>
          <div className="text-3xl font-mono font-bold text-white tabular-nums mt-1">
            {Math.max(1, Math.ceil((meta.resumeEndsAt - serverNow) / 1000))}
          </div>
        </div>
      )}

      {/* BOTTOM CONTROLS: Virtual Joystick + Action Buttons */}
      {!isSpectatorAdmin && localPub?.alive && (
        <div className="flex items-end justify-between gap-4 pb-1">
          <div className="pointer-events-auto">
            <VirtualJoystick onChange={onJoystick} />
          </div>

          <div className="pointer-events-auto flex flex-col items-end gap-2">
            {/* Emotes popup drawer */}
            {settings.emotesEnabled && emoteOpen && (
              <div className="bg-[#0B1120]/90 border border-slate-700 rounded-xl p-1.5 grid grid-cols-3 gap-1">
                {EMOTE_LIST.map((e) => (
                  <button
                    key={e.id}
                    type="button"
                    onClick={() => {
                      onEmote(e.id);
                      setEmoteOpen(false);
                    }}
                    className="min-w-[46px] min-h-[46px] rounded-lg hover:bg-slate-800 text-xl flex items-center justify-center cursor-pointer"
                    title={e.label}
                  >
                    {e.symbol}
                  </button>
                ))}
              </div>
            )}

            <div className="flex items-center gap-2.5">
              {settings.emotesEnabled && (
                <button
                  type="button"
                  onClick={() => setEmoteOpen((o) => !o)}
                  className="min-w-[48px] min-h-[48px] rounded-full bg-slate-900/80 border border-slate-600 text-slate-200 flex items-center justify-center cursor-pointer"
                  aria-label="Emote"
                >
                  <Smile className="w-5 h-5" />
                </button>
              )}

              {/* Context interact button (Door or Task Station) */}
              <button
                type="button"
                onClick={onInteract}
                disabled={(!canInteractDoor && !canInteractStation) || (!!canInteractStation && taskCdLeft > 0)}
                className={`min-w-[74px] min-h-[74px] rounded-full border-2 font-bold text-[11px] flex flex-col items-center justify-center gap-1 transition-all cursor-pointer ${
                  canInteractStation && taskCdLeft === 0
                    ? 'bg-emerald-600/90 border-emerald-300 text-white active:scale-95'
                    : canInteractDoor
                      ? 'bg-amber-500/90 border-amber-200 text-slate-950 active:scale-95'
                      : 'bg-slate-900/60 border-slate-700 text-slate-500 cursor-default'
                }`}
              >
                {canInteractStation ? (
                  <>
                    <FileQuestion className="w-6 h-6" />
                    <span>{taskCdLeft > 0 ? `${taskCdLeft}d` : 'SOAL'}</span>
                  </>
                ) : (
                  <>
                    <DoorOpen className="w-6 h-6" />
                    <span>BUKA</span>
                  </>
                )}
              </button>

              {/* Primary Skill button: Shoot (Impostor) or Shield (Survivor) */}
              <button
                type="button"
                onClick={onSkill}
                disabled={isImp ? shootCd > 0 : shieldCd > 0}
                className={`min-w-[78px] min-h-[78px] rounded-full border-2 font-bold text-[11px] flex flex-col items-center justify-center gap-1 transition-all cursor-pointer ${
                  isImp
                    ? shootCd > 0
                      ? 'bg-slate-900/70 border-red-900 text-red-300/70 cursor-default'
                      : 'bg-red-600/90 border-red-300 text-white active:scale-95'
                    : shieldCd > 0
                      ? 'bg-slate-900/70 border-sky-900 text-sky-300/70 cursor-default'
                      : 'bg-sky-600/90 border-sky-300 text-white active:scale-95'
                }`}
              >
                {isImp ? (
                  <>
                    <Crosshair className="w-6 h-6" />
                    <span className="font-mono tabular-nums">{shootCd > 0 ? `${shootCd}d` : 'TEMBAK'}</span>
                  </>
                ) : (
                  <>
                    <Shield className="w-6 h-6" />
                    <span className="font-mono tabular-nums">{shieldCd > 0 ? `${shieldCd}d` : 'SHIELD'}</span>
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Spectator notice */}
      {!isSpectatorAdmin && localPub && !localPub.alive && (
        <div className="pointer-events-auto self-center bg-slate-900/85 border border-slate-700 rounded-xl px-5 py-2.5 text-sm text-slate-200">
          Anda gugur — Mode Spectator aktif (pergerakan bebas untuk menonton).
        </div>
      )}

      {/* Host disconnected overlay */}
      {hostLost && !isSpectatorAdmin && (
        <div className="pointer-events-auto fixed inset-0 z-50 bg-[#060A14]/88 backdrop-blur-xs flex flex-col items-center justify-center p-6 text-center">
          <h3 className="text-2xl font-bold text-amber-400 mb-2">
            Host terputus, menunggu admin kembali...
          </h3>
          <p className="text-sm text-slate-300 max-w-md">
            Permainan dibekukan sementara. Timer, peluru, dan boost tidak berjalan sampai guru
            membuka kembali Panel Host.
          </p>
        </div>
      )}

      {/* Reconnecting after tab switch */}
      {reconnecting && (
        <div className="fixed top-16 left-1/2 -translate-x-1/2 z-50 bg-slate-900/92 border border-amber-400/70 rounded-xl px-4 py-2 text-xs font-semibold text-amber-200">
          Menyambung kembali...
        </div>
      )}
    </div>
  );
};
