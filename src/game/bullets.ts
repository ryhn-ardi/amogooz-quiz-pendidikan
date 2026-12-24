import { BulletEvent, Rect, Vec2 } from './types';
import { raycastSegmentRect } from './collision';

export interface ActiveBulletRender {
  id: string;
  ownerUid: string;
  x: number;
  y: number;
  angle: number;
  prevX: number;
  prevY: number;
  lifeRatio: number;
}

/**
 * Deterministic client-side position for bullet event {origin, angle, startTime}.
 * Returns null if expired, out of range, or blocked by a solid wall/closed door.
 */
export function evaluateBulletAt(
  bullet: BulletEvent,
  serverNow: number,
  blockers: Rect[]
): ActiveBulletRender | null {
  const elapsedSec = (serverNow - bullet.startTime) / 1000;
  if (elapsedSec < 0) return null;

  if (bullet.hitAt && serverNow >= bullet.hitAt) {
    return null;
  }

  const dist = bullet.speed * elapsedSec;
  if (dist > bullet.maxRange) return null;

  const endX = bullet.originX + Math.cos(bullet.angle) * dist;
  const endY = bullet.originY + Math.sin(bullet.angle) * dist;

  // Check if bullet path from origin to current position hits a wall or closed door
  for (let i = 0; i < blockers.length; i++) {
    const t = raycastSegmentRect(bullet.originX, bullet.originY, endX, endY, blockers[i]);
    if (t !== null && t < 1) {
      return null;
    }
  }

  const tailDist = Math.max(0, dist - 22);
  const prevX = bullet.originX + Math.cos(bullet.angle) * tailDist;
  const prevY = bullet.originY + Math.sin(bullet.angle) * tailDist;

  return {
    id: bullet.id,
    ownerUid: bullet.ownerUid,
    x: endX,
    y: endY,
    angle: bullet.angle,
    prevX,
    prevY,
    lifeRatio: dist / bullet.maxRange,
  };
}

export function getBulletWorldPos(bullet: BulletEvent, serverNow: number): Vec2 {
  const elapsedSec = Math.max(0, (serverNow - bullet.startTime) / 1000);
  const dist = Math.min(bullet.maxRange, bullet.speed * elapsedSec);
  return {
    x: bullet.originX + Math.cos(bullet.angle) * dist,
    y: bullet.originY + Math.sin(bullet.angle) * dist,
  };
}
