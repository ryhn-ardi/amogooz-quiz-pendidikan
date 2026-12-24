import {
  BulletEvent,
  DoorState,
  EMOTE_LIST,
  EmoteEvent,
  MapData,
  PLAYER_COLORS,
  PlayerPublic,
  Rect,
  Role,
  SolidObject,
  StationLockState,
  TaskStationDef,
} from './types';
import { deriveDoorStatus } from './doors';
import { evaluateBulletAt } from './bullets';
import { hasLineOfSight } from './collision';
import { FogRenderer } from './fog';

export interface RenderPlayer {
  pub: PlayerPublic;
  x: number;
  y: number;
  vx: number;
  vy: number;
  dir: number;
  alpha: number;
  isLocal: boolean;
  roleForLabel?: Role;
  isFellowImpostor?: boolean;
}

export interface Particle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  color: string;
  size: number;
  life: number;
  maxLife: number;
}

export interface WorldRenderState {
  map: MapData;
  serverNow: number;
  camX: number;
  camY: number;
  zoom: number;
  localUid: string;
  localRole: Role;
  isSpectatorAdmin: boolean;
  fogEnabled: boolean;
  fogRadius: number;
  liteMode: boolean;
  players: RenderPlayer[];
  doors: Record<string, DoorState>;
  stations: Record<string, StationLockState>;
  bullets: BulletEvent[];
  emotes: Record<string, EmoteEvent>;
  nearestDoorId: string | null;
  nearestStationId: string | null;
  sightBlockers: Rect[];
  bulletBlockers: Rect[];
  doorSig: string;
  particles: Particle[];
}

function getColorHex(colorId: string): { hex: string; visor: string } {
  const found = PLAYER_COLORS.find((c) => c.id === colorId || c.hex === colorId);
  return found ?? { hex: '#3B82F6', visor: '#E0F2FE' };
}

function drawRoundedRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number): void {
  const rad = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rad, y);
  ctx.arcTo(x + w, y, x + w, y + h, rad);
  ctx.arcTo(x + w, y + h, x, y + h, rad);
  ctx.arcTo(x, y + h, x, y, rad);
  ctx.arcTo(x, y, x + w, y, rad);
  ctx.closePath();
}

export class GameRenderer {
  private fog = new FogRenderer();

  invalidateFog(): void {
    this.fog.invalidate();
  }

  render(ctx: CanvasRenderingContext2D, viewW: number, viewH: number, state: WorldRenderState): void {
    ctx.save();
    ctx.fillStyle = '#0B1120';
    ctx.fillRect(0, 0, viewW, viewH);

    // Apply camera transform
    ctx.save();
    ctx.scale(state.zoom, state.zoom);
    ctx.translate(-state.camX, -state.camY);

    const effW = viewW / state.zoom;
    const effH = viewH / state.zoom;
    const viewRect: Rect = { x: state.camX - 60, y: state.camY - 60, w: effW + 120, h: effH + 120 };

    // 1. Rooms & floor tiles
    this.drawRooms(ctx, state.map, viewRect, state.liteMode);

    // 2. Non-blocking floor props (stage, pond)
    for (const p of state.map.props) {
      if (p.kind === 'stage' || p.kind === 'pond') {
        if (this.inView(p, viewRect)) this.drawProp(ctx, p, state.serverNow);
      }
    }

    // 3. Task stations
    for (const st of state.map.stations) {
      if (st.x < viewRect.x || st.x > viewRect.x + viewRect.w || st.y < viewRect.y || st.y > viewRect.y + viewRect.h) {
        continue;
      }
      this.drawStation(
        ctx,
        st,
        state.stations[st.id],
        state.nearestStationId === st.id,
        state.serverNow,
        state.localUid
      );
    }

    // 4. Solid props
    for (const p of state.map.props) {
      if (p.kind !== 'stage' && p.kind !== 'pond' && this.inView(p, viewRect)) {
        this.drawProp(ctx, p, state.serverNow);
      }
    }

    // 5. Walls
    this.drawWalls(ctx, state.map, viewRect);

    // 6. Doors
    this.drawDoors(ctx, state);

    // Find local player coords for LOS filtering
    const localPlayer = state.players.find((p) => p.isLocal);
    const applyFog = state.fogEnabled && !state.isSpectatorAdmin && !!localPlayer && state.localRole !== 'spectator';

    // 7. Bullets (hidden if outside fog/LOS)
    for (const b of state.bullets) {
      const ev = evaluateBulletAt(b, state.serverNow, state.bulletBlockers);
      if (!ev) continue;
      if (applyFog && localPlayer) {
        const dist = Math.hypot(ev.x - localPlayer.x, ev.y - localPlayer.y);
        if (dist > state.fogRadius) continue;
        if (!hasLineOfSight(localPlayer.x, localPlayer.y, ev.x, ev.y, state.sightBlockers)) continue;
      }
      ctx.save();
      const grad = ctx.createLinearGradient(ev.prevX, ev.prevY, ev.x, ev.y);
      grad.addColorStop(0, 'rgba(248,113,113,0)');
      grad.addColorStop(1, '#FDE047');
      ctx.strokeStyle = grad;
      ctx.lineWidth = 5;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(ev.prevX, ev.prevY);
      ctx.lineTo(ev.x, ev.y);
      ctx.stroke();

      ctx.fillStyle = '#FFFFFF';
      ctx.beginPath();
      ctx.arc(ev.x, ev.y, 4, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    // 8. Players (sorted by Y for clean depth overlap)
    const sortedPlayers = [...state.players].sort((a, b) => a.y - b.y);
    for (const rp of sortedPlayers) {
      if (!rp.pub.alive && !rp.isLocal && !state.isSpectatorAdmin && state.localRole !== 'spectator') {
        continue;
      }
      if (applyFog && !rp.isLocal && localPlayer) {
        const dist = Math.hypot(rp.x - localPlayer.x, rp.y - localPlayer.y);
        if (dist > state.fogRadius + 14) continue;
        if (!hasLineOfSight(localPlayer.x, localPlayer.y, rp.x, rp.y, state.sightBlockers)) continue;
      }
      this.drawPlayer(ctx, rp, state.emotes[rp.pub.uid], state.serverNow, state.liteMode);
    }

    // 9. Particles
    if (!state.liteMode && state.particles.length > 0) {
      for (const pt of state.particles) {
        ctx.globalAlpha = Math.max(0, pt.life / pt.maxLife);
        ctx.fillStyle = pt.color;
        ctx.beginPath();
        ctx.arc(pt.x, pt.y, pt.size, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.globalAlpha = 1;
    }

    ctx.restore();

    // 10. Fog of War overlay (drawn in zoomed screen space for crispness)
    if (applyFog && localPlayer) {
      ctx.save();
      ctx.scale(state.zoom, state.zoom);
      this.fog.render(
        ctx,
        Math.ceil(effW),
        Math.ceil(effH),
        state.camX,
        state.camY,
        localPlayer.x,
        localPlayer.y,
        state.fogRadius,
        state.sightBlockers,
        state.doorSig,
        state.liteMode
      );
      ctx.restore();
    }

    // 11. Subtle compact minimap in top-right (desktop) or small corner
    this.drawMinimap(ctx, viewW, viewH, state, applyFog);

    ctx.restore();
  }

  private inView(r: Rect, view: Rect): boolean {
    return r.x + r.w >= view.x && r.x <= view.x + view.w && r.y + r.h >= view.y && r.y <= view.y + view.h;
  }

  private drawRooms(ctx: CanvasRenderingContext2D, map: MapData, view: Rect, liteMode: boolean): void {
    for (const room of map.rooms) {
      const b = room.bounds;
      if (!this.inView(b, view)) continue;

      ctx.fillStyle = room.floorColor;
      ctx.fillRect(b.x, b.y, b.w, b.h);

      // Subtle architectural tile pattern
      if (!liteMode) {
        ctx.strokeStyle = room.floorAccent;
        ctx.lineWidth = 1;
        const step = 64;
        ctx.beginPath();
        for (let x = b.x + step; x < b.x + b.w; x += step) {
          ctx.moveTo(x, b.y);
          ctx.lineTo(x, b.y + b.h);
        }
        for (let y = b.y + step; y < b.y + b.h; y += step) {
          ctx.moveTo(b.x, y);
          ctx.lineTo(b.x + b.w, y);
        }
        ctx.stroke();
      }

      // Colored room accent border stripe near perimeter
      ctx.strokeStyle = `${room.wallTrim}44`;
      ctx.lineWidth = 3;
      ctx.strokeRect(b.x + 28, b.y + 28, b.w - 56, b.h - 56);

      // Floor room title watermark (clean architectural stencil)
      ctx.save();
      ctx.fillStyle = 'rgba(241, 245, 249, 0.14)';
      ctx.font = '700 22px "Plus Jakarta Sans", sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(room.name.toUpperCase(), b.x + b.w / 2, b.y + b.h - 46);
      ctx.restore();
    }
  }

  private drawWalls(ctx: CanvasRenderingContext2D, map: MapData, view: Rect): void {
    for (const w of map.walls) {
      if (!this.inView(w, view)) continue;
      ctx.fillStyle = '#0F172A';
      ctx.fillRect(w.x, w.y, w.w, w.h);
      ctx.fillStyle = '#1E293B';
      ctx.fillRect(w.x + 3, w.y + 3, Math.max(0, w.w - 6), Math.max(0, w.h - 6));
      ctx.strokeStyle = '#334155';
      ctx.lineWidth = 1;
      ctx.strokeRect(w.x + 0.5, w.y + 0.5, w.w - 1, w.h - 1);
    }
  }

  private drawDoors(ctx: CanvasRenderingContext2D, state: WorldRenderState): void {
    for (const d of state.map.doors) {
      const ds = state.doors[d.id];
      const status = deriveDoorStatus(ds, state.serverNow);
      const isNear = state.nearestDoorId === d.id;

      ctx.save();
      if (status.visual === 'locked') {
        // Solid steel bulkhead door
        ctx.fillStyle = '#475569';
        ctx.fillRect(d.x, d.y, d.w, d.h);
        // Hazard stripes
        ctx.fillStyle = '#DC2626';
        if (d.orientation === 'v') {
          for (let yy = d.y + 10; yy < d.y + d.h - 10; yy += 24) {
            ctx.fillRect(d.x + 4, yy, d.w - 8, 10);
          }
        } else {
          for (let xx = d.x + 10; xx < d.x + d.w - 10; xx += 24) {
            ctx.fillRect(xx, d.y + 4, 10, d.h - 8);
          }
        }
        ctx.strokeStyle = isNear ? '#FBBF24' : '#94A3B8';
        ctx.lineWidth = isNear ? 3 : 1.5;
        ctx.strokeRect(d.x, d.y, d.w, d.h);
      } else {
        // Open doorway threshold + blinking warning during last 3 seconds or holding
        const isWarn = status.visual === 'warning' || status.visual === 'holding';
        ctx.fillStyle = isWarn
          ? status.blinkOn
            ? 'rgba(245, 158, 11, 0.35)'
            : 'rgba(239, 68, 68, 0.16)'
          : 'rgba(16, 185, 129, 0.18)';
        ctx.fillRect(d.x, d.y, d.w, d.h);

        // Side door leaves retracted
        ctx.fillStyle = isWarn ? '#F59E0B' : '#10B981';
        if (d.orientation === 'v') {
          ctx.fillRect(d.x + 3, d.y, d.w - 6, 10);
          ctx.fillRect(d.x + 3, d.y + d.h - 10, d.w - 6, 10);
        } else {
          ctx.fillRect(d.x, d.y + 3, 10, d.h - 6);
          ctx.fillRect(d.x + d.w - 10, d.y + 3, 10, d.h - 6);
        }

        // Countdown label on open door
        const secs = Math.ceil(status.remainingMs / 1000);
        const text = status.visual === 'holding' ? 'TAHAN' : `${secs}d`;
        ctx.font = '700 11px "JetBrains Mono", monospace';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillStyle = isWarn ? '#FDE68A' : '#A7F3D0';
        ctx.fillText(text, d.x + d.w / 2, d.y + d.h / 2);
      }

      if (isNear && status.visual === 'locked') {
        const cx = d.x + d.w / 2;
        const cy = d.y + d.h / 2;
        ctx.fillStyle = '#0F172A';
        drawRoundedRect(ctx, cx - 42, cy - 34, 84, 22, 6);
        ctx.fill();
        ctx.strokeStyle = '#F59E0B';
        ctx.lineWidth = 1.5;
        ctx.stroke();
        ctx.fillStyle = '#FDE68A';
        ctx.font = '700 11px "DM Sans", sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText('BUKA [E]', cx, cy - 23);
      }
      ctx.restore();
    }
  }

  private drawProp(ctx: CanvasRenderingContext2D, p: SolidObject, serverNow: number): void {
    ctx.save();
    // Soft ground shadow for solid furniture
    if (p.kind !== 'stage' && p.kind !== 'pond') {
      ctx.fillStyle = 'rgba(0, 0, 0, 0.28)';
      drawRoundedRect(ctx, p.x + 4, p.y + 6, p.w, p.h, 8);
      ctx.fill();
    }

    let fill = '#475569';
    let stroke = '#1E293B';
    switch (p.kind) {
      case 'table_wood':
        fill = '#784F32';
        stroke = '#4E311E';
        break;
      case 'counter':
        fill = '#9A6B46';
        stroke = '#5C3D26';
        break;
      case 'fridge':
        fill = '#CBD5E1';
        stroke = '#64748B';
        break;
      case 'bookshelf':
        fill = '#5D4037';
        stroke = '#3E2723';
        break;
      case 'table_lab':
        fill = '#CBD5E1';
        stroke = '#475569';
        break;
      case 'cabinet':
        fill = '#64748B';
        stroke = '#334155';
        break;
      case 'board':
        fill = '#14532D';
        stroke = '#78350F';
        break;
      case 'desk':
        fill = '#85583A';
        stroke = '#4E311E';
        break;
      case 'teacher_desk':
        fill = '#6D442B';
        stroke = '#3B2314';
        break;
      case 'stage':
        fill = '#473C56';
        stroke = '#F59E0B';
        break;
      case 'pillar':
        fill = '#94A3B8';
        stroke = '#475569';
        break;
      case 'bed':
        fill = '#E2E8F0';
        stroke = '#64748B';
        break;
      case 'crate':
        fill = '#A16207';
        stroke = '#713F12';
        break;
      case 'shelf_metal':
        fill = '#52525B';
        stroke = '#27272A';
        break;
      case 'drum':
        fill = '#B91C1C';
        stroke = '#7F1D1D';
        break;
      case 'sofa':
        fill = '#9D174D';
        stroke = '#500724';
        break;
      case 'pot':
        fill = '#9A3412';
        stroke = '#431407';
        break;
      case 'pond':
        fill = '#0E7490';
        stroke = '#64748B';
        break;
      case 'bench':
        fill = '#7C5333';
        stroke = '#452C1B';
        break;
    }

    if (p.kind === 'drum' || p.kind === 'pot') {
      const cx = p.x + p.w / 2;
      const cy = p.y + p.h / 2;
      const rad = Math.min(p.w, p.h) / 2;
      ctx.fillStyle = fill;
      ctx.beginPath();
      ctx.arc(cx, cy, rad, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = stroke;
      ctx.lineWidth = 3;
      ctx.stroke();

      if (p.kind === 'pot') {
        // Lush plant leaves
        ctx.fillStyle = '#16A34A';
        for (let i = 0; i < 6; i++) {
          const a = (i / 6) * Math.PI * 2;
          ctx.beginPath();
          ctx.ellipse(cx + Math.cos(a) * 10, cy + Math.sin(a) * 10, 12, 7, a, 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.fillStyle = '#4ADE80';
        ctx.beginPath();
        ctx.arc(cx, cy, 7, 0, Math.PI * 2);
        ctx.fill();
      }
    } else {
      ctx.fillStyle = fill;
      drawRoundedRect(ctx, p.x, p.y, p.w, p.h, p.kind === 'pond' ? 28 : 8);
      ctx.fill();
      ctx.strokeStyle = stroke;
      ctx.lineWidth = p.kind === 'stage' ? 2 : 2.5;
      ctx.stroke();

      // Detail motifs
      if (p.kind === 'bookshelf') {
        const colors = ['#EF4444', '#3B82F6', '#F59E0B', '#10B981', '#A855F7'];
        for (let xx = p.x + 8; xx < p.x + p.w - 14; xx += 14) {
          ctx.fillStyle = colors[Math.floor(xx / 14) % colors.length];
          ctx.fillRect(xx, p.y + 8, 9, p.h - 16);
        }
      } else if (p.kind === 'bed') {
        ctx.fillStyle = '#38BDF8';
        drawRoundedRect(ctx, p.x + 28, p.y + 6, p.w - 34, p.h - 12, 4);
        ctx.fill();
        ctx.fillStyle = '#FFFFFF';
        drawRoundedRect(ctx, p.x + 6, p.y + 8, 18, p.h - 16, 4);
        ctx.fill();
      } else if (p.kind === 'crate') {
        ctx.strokeStyle = '#713F12';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(p.x + 6, p.y + 6);
        ctx.lineTo(p.x + p.w - 6, p.y + p.h - 6);
        ctx.moveTo(p.x + p.w - 6, p.y + 6);
        ctx.lineTo(p.x + 6, p.y + p.h - 6);
        ctx.stroke();
      } else if (p.kind === 'table_lab') {
        ctx.fillStyle = '#06B6D4';
        ctx.beginPath();
        ctx.arc(p.x + 32, p.y + p.h / 2, 7, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#22C55E';
        ctx.beginPath();
        ctx.arc(p.x + 56, p.y + p.h / 2 - 4, 6, 0, Math.PI * 2);
        ctx.fill();
      } else if (p.kind === 'pond') {
        const wave = Math.sin(serverNow / 650) * 6;
        ctx.strokeStyle = 'rgba(186, 230, 253, 0.35)';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.ellipse(p.x + p.w / 2, p.y + p.h / 2, 52 + wave, 28 + wave * 0.5, 0, 0, Math.PI * 2);
        ctx.stroke();
      }
    }

    if (p.label) {
      ctx.fillStyle = p.kind === 'board' || p.kind === 'stage' || p.kind === 'pond' ? '#F8FAFC' : 'rgba(255,255,255,0.75)';
      ctx.font = '600 10px "DM Sans", sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(p.label, p.x + p.w / 2, p.y + p.h / 2);
    }
    ctx.restore();
  }

  private drawStation(
    ctx: CanvasRenderingContext2D,
    st: TaskStationDef,
    lock: StationLockState | undefined,
    isNear: boolean,
    serverNow: number,
    localUid: string
  ): void {
    const busy = !!lock?.lockedBy && lock.lockedBy !== localUid;
    const pulse = 0.5 + 0.5 * Math.sin(serverNow / 340);

    ctx.save();
    // Interactive halo ring
    ctx.strokeStyle = busy
      ? 'rgba(239, 68, 68, 0.65)'
      : isNear
        ? '#FBBF24'
        : `rgba(16, 185, 129, ${0.35 + pulse * 0.35})`;
    ctx.lineWidth = isNear ? 3.5 : 2;
    ctx.beginPath();
    ctx.arc(st.x, st.y, isNear ? 28 + pulse * 4 : 23, 0, Math.PI * 2);
    ctx.stroke();

    // Terminal icon base
    ctx.fillStyle = busy ? '#7F1D1D' : '#0F172A';
    ctx.beginPath();
    ctx.arc(st.x, st.y, 17, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = busy ? '#EF4444' : isNear ? '#F59E0B' : '#10B981';
    ctx.lineWidth = 2.5;
    ctx.stroke();

    // Clean glyph inside
    ctx.fillStyle = busy ? '#FCA5A5' : '#FDE68A';
    ctx.font = '700 14px "Plus Jakarta Sans", sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const glyph = st.kind === 'computer' ? 'PC' : st.kind === 'microscope' ? 'LAB' : st.kind === 'books' ? 'BUK' : '?';
    ctx.font = '700 9px "JetBrains Mono", monospace';
    ctx.fillText(glyph, st.x, st.y + 0.5);

    if (isNear && !busy) {
      ctx.fillStyle = '#0F172A';
      drawRoundedRect(ctx, st.x - 52, st.y - 50, 104, 22, 6);
      ctx.fill();
      ctx.strokeStyle = '#10B981';
      ctx.lineWidth = 1.5;
      ctx.stroke();
      ctx.fillStyle = '#A7F3D0';
      ctx.font = '700 10px "DM Sans", sans-serif';
      ctx.fillText('KERJAKAN [E]', st.x, st.y - 39);
    } else if (busy) {
      ctx.fillStyle = '#FCA5A5';
      ctx.font = '600 10px "DM Sans", sans-serif';
      ctx.fillText('DIPAKAI', st.x, st.y - 29);
    }
    ctx.restore();
  }

  private drawPlayer(
    ctx: CanvasRenderingContext2D,
    rp: RenderPlayer,
    emote: EmoteEvent | undefined,
    serverNow: number,
    liteMode: boolean
  ): void {
    const { pub, x, y, dir } = rp;
    const c = getColorHex(pub.color);
    const r = 18;
    const moving = Math.hypot(rp.vx, rp.vy) > 12;
    const bob = moving && !liteMode ? Math.sin(serverNow / 85) * 2 : 0;
    const boosted = pub.boostUntil > serverNow;
    const shielded = pub.shieldUntil > serverNow;

    ctx.save();
    ctx.globalAlpha = !pub.alive ? 0.38 : rp.alpha;

    // Speed boost aura
    if (boosted) {
      ctx.strokeStyle = 'rgba(250, 204, 21, 0.75)';
      ctx.lineWidth = 3;
      ctx.setLineDash([6, 4]);
      ctx.beginPath();
      ctx.arc(x, y, r + 8, serverNow / 200, serverNow / 200 + Math.PI * 2);
      ctx.stroke();
      ctx.setLineDash([]);
    }

    // Shadow
    ctx.fillStyle = 'rgba(0,0,0,0.34)';
    ctx.beginPath();
    ctx.ellipse(x, y + r - 1, r * 0.85, r * 0.38, 0, 0, Math.PI * 2);
    ctx.fill();

    // Body (stylized crew-member silhouette with backpack & visor)
    ctx.save();
    ctx.translate(x, y + bob);

    const facingLeft = Math.cos(dir) < -0.15;
    // Backpack
    ctx.fillStyle = c.hex;
    ctx.strokeStyle = '#0F172A';
    ctx.lineWidth = 2.5;
    drawRoundedRect(ctx, facingLeft ? r - 5 : -r - 4, -10, 9, 20, 4);
    ctx.fill();
    ctx.stroke();

    // Main body
    ctx.fillStyle = c.hex;
    ctx.beginPath();
    ctx.arc(0, 0, r, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    // Visor
    const vx = Math.cos(dir) * 7;
    const vy = Math.sin(dir) * 5;
    ctx.fillStyle = c.visor;
    drawRoundedRect(ctx, vx - 9, vy - 6, 18, 11, 5);
    ctx.fill();
    ctx.strokeStyle = '#0F172A';
    ctx.lineWidth = 2;
    ctx.stroke();

    // Subtle specular visor highlight
    ctx.fillStyle = 'rgba(255,255,255,0.75)';
    ctx.beginPath();
    ctx.ellipse(vx - 3, vy - 2.5, 4, 2, -0.2, 0, Math.PI * 2);
    ctx.fill();

    // Shield dome
    if (shielded) {
      ctx.fillStyle = 'rgba(56, 189, 248, 0.22)';
      ctx.strokeStyle = '#38BDF8';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.arc(0, 0, r + 9, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }

    // Impostor aim indicator arrow for local impostor
    if (rp.isLocal && rp.roleForLabel === 'impostor') {
      ctx.strokeStyle = 'rgba(248, 113, 113, 0.75)';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(Math.cos(dir) * (r + 5), Math.sin(dir) * (r + 5));
      ctx.lineTo(Math.cos(dir) * (r + 20), Math.sin(dir) * (r + 20));
      ctx.stroke();
    }
    ctx.restore();

    // Player Nameplate
    const nameY = y - r - 12;
    ctx.font = '700 11px "DM Sans", sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'bottom';

    const label = pub.isBot ? `BOT · ${pub.nama}` : pub.nama;
    const isImpText = rp.isFellowImpostor || rp.roleForLabel === 'impostor';
    ctx.fillStyle = 'rgba(15, 23, 42, 0.78)';
    const tw = ctx.measureText(label).width + 10;
    drawRoundedRect(ctx, x - tw / 2, nameY - 14, tw, 16, 4);
    ctx.fill();
    ctx.fillStyle = isImpText ? '#FCA5A5' : '#F1F5F9';
    ctx.fillText(label, x, nameY);

    // HP bar for survivors
    if (pub.alive && rp.roleForLabel !== 'impostor' && pub.maxHp > 0 && (pub.hp < pub.maxHp || rp.isLocal)) {
      const bw = 38;
      const bh = 4;
      const ratio = Math.max(0, Math.min(1, pub.hp / pub.maxHp));
      ctx.fillStyle = '#0F172A';
      ctx.fillRect(x - bw / 2, nameY + 2, bw, bh);
      ctx.fillStyle = ratio > 0.5 ? '#10B981' : ratio > 0.25 ? '#F59E0B' : '#EF4444';
      ctx.fillRect(x - bw / 2, nameY + 2, bw * ratio, bh);
    }

    // Active quick emote bubble
    if (emote && emote.expiresAt > serverNow) {
      const em = EMOTE_LIST.find((e) => e.id === emote.emoteId);
      if (em) {
        const ey = nameY - 30;
        ctx.fillStyle = '#FFFFFF';
        drawRoundedRect(ctx, x - 16, ey - 16, 32, 26, 8);
        ctx.fill();
        ctx.strokeStyle = '#334155';
        ctx.lineWidth = 1.5;
        ctx.stroke();
        ctx.font = '15px sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(em.symbol, x, ey - 3);
      }
    }

    ctx.restore();
  }

  private drawMinimap(
    ctx: CanvasRenderingContext2D,
    viewW: number,
    _viewH: number,
    state: WorldRenderState,
    applyFog: boolean
  ): void {
    const scale = viewW < 640 ? 0.052 : 0.072;
    const mw = state.map.width * scale;
    const mh = state.map.height * scale;
    const pad = 12;
    const mx = viewW - mw - pad;
    const my = 62;

    ctx.save();
    ctx.fillStyle = 'rgba(11, 17, 32, 0.8)';
    drawRoundedRect(ctx, mx - 4, my - 4, mw + 8, mh + 8, 8);
    ctx.fill();
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.28)';
    ctx.lineWidth = 1;
    ctx.stroke();

    // Room boxes
    for (const r of state.map.rooms) {
      ctx.fillStyle = `${r.floorColor}CC`;
      ctx.fillRect(mx + r.bounds.x * scale, my + r.bounds.y * scale, r.bounds.w * scale - 1, r.bounds.h * scale - 1);
    }

    // Doors
    for (const d of state.map.doors) {
      const ds = deriveDoorStatus(state.doors[d.id], state.serverNow);
      ctx.fillStyle = ds.visual === 'locked' ? '#EF4444' : ds.visual === 'open' ? '#10B981' : '#F59E0B';
      ctx.fillRect(mx + d.x * scale, my + d.y * scale, Math.max(2, d.w * scale), Math.max(2, d.h * scale));
    }

    // Task stations
    ctx.fillStyle = '#FBBF24';
    for (const st of state.map.stations) {
      ctx.fillRect(mx + st.x * scale - 1.5, my + st.y * scale - 1.5, 3, 3);
    }

    // Players (only local or all if spectator admin or fog off)
    for (const rp of state.players) {
      if (!rp.pub.alive) continue;
      if (applyFog && !rp.isLocal) continue;
      ctx.fillStyle = rp.isLocal ? '#FFFFFF' : rp.roleForLabel === 'impostor' ? '#EF4444' : '#38BDF8';
      ctx.beginPath();
      ctx.arc(mx + rp.x * scale, my + rp.y * scale, rp.isLocal ? 3.5 : 2.6, 0, Math.PI * 2);
      ctx.fill();
    }

    ctx.restore();
  }
}
