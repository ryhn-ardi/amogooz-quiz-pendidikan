import { DoorDef, DoorState, DoorVisualState } from './types';
import { circleIntersectsRect } from './collision';

export const DOOR_WARNING_MS = 3000;
export const DOOR_COOLDOWN_MS = 1000;

export interface DerivedDoorStatus {
  visual: DoorVisualState;
  solid: boolean;
  remainingMs: number;
  blinkOn: boolean;
}

/**
 * Deterministic visual/collision state derived from serverTimeNow and authoritative closesAt.
 * Clients never decide door state from local player position!
 */
export function deriveDoorStatus(doorState: DoorState | undefined, serverNow: number): DerivedDoorStatus {
  if (!doorState || doorState.state === 'locked') {
    return { visual: 'locked', solid: true, remainingMs: 0, blinkOn: false };
  }

  if (doorState.holding) {
    return {
      visual: 'holding',
      solid: false,
      remainingMs: 0,
      blinkOn: Math.floor(serverNow / 180) % 2 === 0,
    };
  }

  const remainingMs = Math.max(0, doorState.closesAt - serverNow);
  if (remainingMs <= 0) {
    // Still visually open with warning pulse until host closes (prevents premature desync if player stands in doorway)
    return {
      visual: 'warning',
      solid: false,
      remainingMs: 0,
      blinkOn: Math.floor(serverNow / 150) % 2 === 0,
    };
  }

  if (remainingMs <= DOOR_WARNING_MS) {
    return {
      visual: 'warning',
      solid: false,
      remainingMs,
      blinkOn: Math.floor(serverNow / 220) % 2 === 0,
    };
  }

  return { visual: 'open', solid: false, remainingMs, blinkOn: false };
}

export function isAnyPlayerInDoorway(
  door: DoorDef,
  positions: { x: number; y: number }[],
  playerRadius: number
): boolean {
  const pad = 10;
  const expanded = {
    x: door.x - pad,
    y: door.y - pad,
    w: door.w + pad * 2,
    h: door.h + pad * 2,
  };
  for (let i = 0; i < positions.length; i++) {
    if (circleIntersectsRect(positions[i].x, positions[i].y, playerRadius + 4, expanded)) {
      return true;
    }
  }
  return false;
}

export function findNearestDoor(
  px: number,
  py: number,
  doors: DoorDef[],
  maxDist: number = 88
): DoorDef | null {
  let best: DoorDef | null = null;
  let bestDist = maxDist;
  for (const d of doors) {
    const cx = d.x + d.w / 2;
    const cy = d.y + d.h / 2;
    const dist = Math.hypot(px - cx, py - cy);
    if (dist < bestDist) {
      bestDist = dist;
      best = d;
    }
  }
  return best;
}
