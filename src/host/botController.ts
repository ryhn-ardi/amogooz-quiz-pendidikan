import {
  DoorState,
  GameSettings,
  MapData,
  PlayerPrivate,
  PlayerPublic,
  PositionSample,
  Rect,
  Vec2,
} from '../game/types';
import { hasLineOfSight, moveWithCollision } from '../game/collision';
import { deriveDoorStatus, findNearestDoor } from '../game/doors';
import { NavGrid } from './pathfinding';

export interface BotBrain {
  uid: string;
  path: Vec2[];
  goalStationId: string | null;
  lastMovedAt: number;
  lastCheckX: number;
  lastCheckY: number;
  actionBusyUntil: number;
  doorOpeningId: string | null;
  doorFinishAt: number;
  taskFinishAt: number;
  replanAt: number;
  lastEmitAt: number;
}

export interface BotTickContext {
  map: MapData;
  nav: NavGrid;
  settings: GameSettings;
  serverNow: number;
  dt: number;
  playersPublic: Record<string, PlayerPublic>;
  playersPrivate: Record<string, PlayerPrivate>;
  positions: Record<string, PositionSample>;
  doors: Record<string, DoorState>;
  solids: Rect[];
  sightBlockers: Rect[];
  openDoor: (doorId: string, byUid: string) => void;
  shoot: (uid: string, angle: number) => void;
  completeBotTask: (uid: string, stationId: string, correct: boolean) => void;
  emitBotPosition: (uid: string, sample: PositionSample) => void;
}

export class BotController {
  private brains = new Map<string, BotBrain>();

  reset(): void {
    this.brains.clear();
  }

  private getBrain(uid: string, pos: PositionSample, now: number): BotBrain {
    let b = this.brains.get(uid);
    if (!b) {
      b = {
        uid,
        path: [],
        goalStationId: null,
        lastMovedAt: now,
        lastCheckX: pos.x,
        lastCheckY: pos.y,
        actionBusyUntil: 0,
        doorOpeningId: null,
        doorFinishAt: 0,
        taskFinishAt: 0,
        replanAt: 0,
        lastEmitAt: 0,
      };
      this.brains.set(uid, b);
    }
    return b;
  }

  step(ctx: BotTickContext): void {
    const {
      map,
      nav,
      settings,
      serverNow,
      dt,
      playersPublic,
      playersPrivate,
      positions,
      doors,
      solids,
      sightBlockers,
    } = ctx;

    for (const [uid, pub] of Object.entries(playersPublic)) {
      if (!pub.isBot || !pub.alive) continue;
      const priv = playersPrivate[uid];
      const pos = positions[uid];
      if (!priv || !pos) continue;

      const brain = this.getBrain(uid, pos, serverNow);

      // Stuck detection (> 2 seconds without meaningful displacement)
      if (Math.hypot(pos.x - brain.lastCheckX, pos.y - brain.lastCheckY) > 10) {
        brain.lastCheckX = pos.x;
        brain.lastCheckY = pos.y;
        brain.lastMovedAt = serverNow;
      } else if (brain.actionBusyUntil < serverNow && serverNow - brain.lastMovedAt > 2000) {
        brain.path = [];
        brain.goalStationId = null;
        brain.replanAt = 0;
        brain.lastMovedAt = serverNow;
        // Small nudge toward center of nearest room
        const room = map.rooms[Math.floor(Math.random() * map.rooms.length)];
        const nudgeX = pos.x + Math.sign(room.bounds.x + room.bounds.w / 2 - pos.x) * 28;
        const nudgeY = pos.y + Math.sign(room.bounds.y + room.bounds.h / 2 - pos.y) * 28;
        const unstuck = moveWithCollision(pos.x, pos.y, nudgeX - pos.x, nudgeY - pos.y, map.playerRadius, solids, map.width, map.height);
        pos.x = unstuck.x;
        pos.y = unstuck.y;
      }

      // Check if opening a locked door
      const nearDoor = findNearestDoor(pos.x, pos.y, map.doors, 80);
      if (nearDoor) {
        const ds = deriveDoorStatus(doors[nearDoor.id], serverNow);
        if (ds.visual === 'locked') {
          if (brain.doorOpeningId === nearDoor.id) {
            if (serverNow >= brain.doorFinishAt) {
              ctx.openDoor(nearDoor.id, uid);
              brain.doorOpeningId = null;
              brain.actionBusyUntil = 0;
            } else {
              this.emitIfReady(ctx, brain, pos);
              continue;
            }
          } else {
            brain.doorOpeningId = nearDoor.id;
            brain.doorFinishAt = serverNow + 900 + Math.random() * 1400;
            brain.actionBusyUntil = brain.doorFinishAt;
            pos.vx = 0;
            pos.vy = 0;
            this.emitIfReady(ctx, brain, pos);
            continue;
          }
        } else {
          brain.doorOpeningId = null;
        }
      }

      // Check if completing task at station
      if (brain.taskFinishAt > 0) {
        if (serverNow >= brain.taskFinishAt) {
          const stId = brain.goalStationId;
          brain.taskFinishAt = 0;
          brain.actionBusyUntil = 0;
          brain.goalStationId = null;
          brain.path = [];
          if (stId) {
            const correct = Math.random() < settings.botAccuracy;
            ctx.completeBotTask(uid, stId, correct);
          }
        } else {
          pos.vx = 0;
          pos.vy = 0;
          this.emitIfReady(ctx, brain, pos);
          continue;
        }
      }

      const reactionMs = Math.max(250, settings.botReactionMs);

      if (priv.role === 'impostor') {
        // Find nearest alive survivor
        let target: { uid: string; pos: PositionSample; dist: number; visible: boolean } | null = null;
        for (const [oid, opub] of Object.entries(playersPublic)) {
          if (!opub.alive || oid === uid) continue;
          if (playersPrivate[oid]?.role !== 'survivor') continue;
          const opos = positions[oid];
          if (!opos) continue;
          const dist = Math.hypot(opos.x - pos.x, opos.y - pos.y);
          const visible = dist < 440 && hasLineOfSight(pos.x, pos.y, opos.x, opos.y, sightBlockers);
          if (!target || (visible && !target.visible) || (visible === target.visible && dist < target.dist)) {
            target = { uid: oid, pos: opos, dist, visible };
          }
        }

        if (target) {
          if (target.visible && target.dist < settings.bulletMaxRange * 0.9 && priv.shootCooldownUntil <= serverNow) {
            const angle = Math.atan2(target.pos.y - pos.y, target.pos.x - pos.x);
            pos.dir = angle;
            ctx.shoot(uid, angle);
          }
          if (serverNow >= brain.replanAt || brain.path.length === 0) {
            brain.path = nav.findPath(pos.x, pos.y, target.pos.x, target.pos.y);
            brain.replanAt = serverNow + reactionMs + 350;
          }
        }
      } else {
        // Survivor bot: evade visible impostor if close
        let dangerPos: PositionSample | null = null;
        let dangerDist = 280;
        for (const [oid, opub] of Object.entries(playersPublic)) {
          if (!opub.alive || oid === uid) continue;
          if (playersPrivate[oid]?.role !== 'impostor') continue;
          const opos = positions[oid];
          if (!opos) continue;
          const dist = Math.hypot(opos.x - pos.x, opos.y - pos.y);
          if (dist < dangerDist && hasLineOfSight(pos.x, pos.y, opos.x, opos.y, sightBlockers)) {
            dangerDist = dist;
            dangerPos = opos;
          }
        }

        if (dangerPos) {
          const fleeAngle = Math.atan2(pos.y - dangerPos.y, pos.x - dangerPos.x);
          const fx = Math.max(80, Math.min(map.width - 80, pos.x + Math.cos(fleeAngle) * 260));
          const fy = Math.max(80, Math.min(map.height - 80, pos.y + Math.sin(fleeAngle) * 260));
          if (serverNow >= brain.replanAt) {
            brain.path = nav.findPath(pos.x, pos.y, fx, fy);
            brain.replanAt = serverNow + reactionMs;
            brain.goalStationId = null;
          }
        } else {
          // Head to a task station
          if (!brain.goalStationId || brain.path.length === 0) {
            const st = map.stations[Math.floor(Math.random() * map.stations.length)];
            brain.goalStationId = st.id;
            brain.path = nav.findPath(pos.x, pos.y, st.x, st.y);
            brain.replanAt = serverNow + 2500;
          } else {
            const st = map.stations.find((s) => s.id === brain.goalStationId);
            if (st && Math.hypot(st.x - pos.x, st.y - pos.y) < 52) {
              brain.taskFinishAt = serverNow + 1600 + reactionMs * 1.5;
              brain.actionBusyUntil = brain.taskFinishAt;
              pos.vx = 0;
              pos.vy = 0;
              this.emitIfReady(ctx, brain, pos);
              continue;
            }
          }
        }
      }

      // Follow next waypoint
      const speedMult =
        (pub.boostUntil > serverNow ? pub.boostMult || 1.5 : 1) * (pub.slowUntil > serverNow ? 0.8 : 1);
      const speed = settings.baseSpeed * 0.92 * speedMult;

      if (brain.path.length > 0) {
        const wp = brain.path[0];
        const dx = wp.x - pos.x;
        const dy = wp.y - pos.y;
        const d = Math.hypot(dx, dy);
        if (d < 22) {
          brain.path.shift();
          pos.vx = 0;
          pos.vy = 0;
        } else {
          const vx = (dx / d) * speed;
          const vy = (dy / d) * speed;
          pos.vx = vx;
          pos.vy = vy;
          pos.dir = Math.atan2(vy, vx);
          const moved = moveWithCollision(pos.x, pos.y, vx * dt, vy * dt, map.playerRadius, solids, map.width, map.height);
          pos.x = moved.x;
          pos.y = moved.y;
        }
      } else {
        pos.vx = 0;
        pos.vy = 0;
      }

      this.emitIfReady(ctx, brain, pos);
    }
  }

  private emitIfReady(ctx: BotTickContext, brain: BotBrain, pos: PositionSample): void {
    if (ctx.serverNow - brain.lastEmitAt >= 66) {
      brain.lastEmitAt = ctx.serverNow;
      pos.t = ctx.serverNow;
      ctx.emitBotPosition(brain.uid, {
        x: Math.round(pos.x * 10) / 10,
        y: Math.round(pos.y * 10) / 10,
        vx: Math.round(pos.vx * 10) / 10,
        vy: Math.round(pos.vy * 10) / 10,
        dir: Math.round(pos.dir * 100) / 100,
        t: ctx.serverNow,
      });
    }
  }
}
