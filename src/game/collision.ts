import { Rect, Vec2 } from './types';

export function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

export function circleIntersectsRect(cx: number, cy: number, r: number, rect: Rect): boolean {
  const closestX = clamp(cx, rect.x, rect.x + rect.w);
  const closestY = clamp(cy, rect.y, rect.y + rect.h);
  const dx = cx - closestX;
  const dy = cy - closestY;
  return dx * dx + dy * dy < r * r;
}

export function pointInRect(x: number, y: number, rect: Rect): boolean {
  return x >= rect.x && x <= rect.x + rect.w && y >= rect.y && y <= rect.y + rect.h;
}

/**
 * Push a circle out of a single AABB along the minimum penetration axis.
 */
function resolveCircleRect(pos: Vec2, r: number, rect: Rect): boolean {
  const closestX = clamp(pos.x, rect.x, rect.x + rect.w);
  const closestY = clamp(pos.y, rect.y, rect.y + rect.h);
  const dx = pos.x - closestX;
  const dy = pos.y - closestY;
  const distSq = dx * dx + dy * dy;

  if (distSq >= r * r) return false;

  if (distSq > 0.0001) {
    const dist = Math.sqrt(distSq);
    const push = r - dist;
    pos.x += (dx / dist) * push;
    pos.y += (dy / dist) * push;
  } else {
    // Circle center is inside the rect — push out via nearest edge
    const leftPen = pos.x - rect.x;
    const rightPen = rect.x + rect.w - pos.x;
    const topPen = pos.y - rect.y;
    const bottomPen = rect.y + rect.h - pos.y;
    const minPen = Math.min(leftPen, rightPen, topPen, bottomPen);
    if (minPen === leftPen) pos.x = rect.x - r;
    else if (minPen === rightPen) pos.x = rect.x + rect.w + r;
    else if (minPen === topPen) pos.y = rect.y - r;
    else pos.y = rect.y + rect.h + r;
  }
  return true;
}

/**
 * Axis-separated circle-vs-AABB resolution with sub-stepping so fast boosts
 * or low FPS ticks never tunnel through thin walls or doors.
 */
export function moveWithCollision(
  x: number,
  y: number,
  dx: number,
  dy: number,
  radius: number,
  solids: Rect[],
  worldW: number,
  worldH: number
): Vec2 {
  const pos: Vec2 = { x, y };
  const totalDist = Math.hypot(dx, dy);
  const maxStep = Math.max(4, radius * 0.5);
  const steps = Math.max(1, Math.ceil(totalDist / maxStep));
  const stepX = dx / steps;
  const stepY = dy / steps;

  for (let i = 0; i < steps; i++) {
    // Resolve X axis
    pos.x = clamp(pos.x + stepX, radius, worldW - radius);
    for (let j = 0; j < solids.length; j++) {
      resolveCircleRect(pos, radius, solids[j]);
    }

    // Resolve Y axis
    pos.y = clamp(pos.y + stepY, radius, worldH - radius);
    for (let j = 0; j < solids.length; j++) {
      resolveCircleRect(pos, radius, solids[j]);
    }
  }

  return unstuckCircle(pos, radius, solids, worldW, worldH);
}

/**
 * If a player gets pinned inside a closing door or solid prop, push out to nearest free point.
 */
export function unstuckCircle(
  pos: Vec2,
  radius: number,
  solids: Rect[],
  worldW: number,
  worldH: number
): Vec2 {
  let collided = false;
  for (let j = 0; j < solids.length; j++) {
    if (circleIntersectsRect(pos.x, pos.y, radius - 0.1, solids[j])) {
      collided = true;
      break;
    }
  }
  if (!collided) return pos;

  const out = { x: pos.x, y: pos.y };
  // First try iterative push-out
  for (let iter = 0; iter < 5; iter++) {
    let any = false;
    for (let j = 0; j < solids.length; j++) {
      if (resolveCircleRect(out, radius, solids[j])) any = true;
    }
    out.x = clamp(out.x, radius, worldW - radius);
    out.y = clamp(out.y, radius, worldH - radius);
    if (!any) return out;
  }

  // Fallback spiral search for nearest free point
  const dirs = 16;
  for (let dist = radius * 0.5; dist <= 160; dist += radius * 0.5) {
    for (let k = 0; k < dirs; k++) {
      const a = (k / dirs) * Math.PI * 2;
      const cx = clamp(pos.x + Math.cos(a) * dist, radius, worldW - radius);
      const cy = clamp(pos.y + Math.sin(a) * dist, radius, worldH - radius);
      let blocked = false;
      for (let j = 0; j < solids.length; j++) {
        if (circleIntersectsRect(cx, cy, radius, solids[j])) {
          blocked = true;
          break;
        }
      }
      if (!blocked) return { x: cx, y: cy };
    }
  }

  return out;
}

/**
 * Liang-Barsky segment-vs-AABB intersection returning earliest t in [0, 1] or null.
 */
export function raycastSegmentRect(
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  rect: Rect
): number | null {
  const dx = x2 - x1;
  const dy = y2 - y1;
  let t0 = 0;
  let t1 = 1;

  const checks: [number, number][] = [
    [-dx, x1 - rect.x],
    [dx, rect.x + rect.w - x1],
    [-dy, y1 - rect.y],
    [dy, rect.y + rect.h - y1],
  ];

  for (let i = 0; i < 4; i++) {
    const p = checks[i][0];
    const q = checks[i][1];
    if (Math.abs(p) < 1e-8) {
      if (q < 0) return null;
    } else {
      const t = q / p;
      if (p < 0) {
        if (t > t1) return null;
        if (t > t0) t0 = t;
      } else {
        if (t < t0) return null;
        if (t < t1) t1 = t;
      }
    }
  }
  return t0 <= t1 ? t0 : null;
}

/**
 * Swept line segment vs circle returning earliest t in [0, 1] or null.
 */
export function raycastSegmentCircle(
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  cx: number,
  cy: number,
  r: number
): number | null {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const fx = x1 - cx;
  const fy = y1 - cy;

  const a = dx * dx + dy * dy;
  if (a < 1e-8) {
    return fx * fx + fy * fy <= r * r ? 0 : null;
  }
  const b = 2 * (fx * dx + fy * dy);
  const c = fx * fx + fy * fy - r * r;
  let disc = b * b - 4 * a * c;
  if (disc < 0) return null;
  disc = Math.sqrt(disc);
  const t1 = (-b - disc) / (2 * a);
  const t2 = (-b + disc) / (2 * a);
  if (t1 >= 0 && t1 <= 1) return t1;
  if (t2 >= 0 && t2 <= 1) return t2;
  return null;
}

export function hasLineOfSight(
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  blockers: Rect[]
): boolean {
  for (let i = 0; i < blockers.length; i++) {
    const t = raycastSegmentRect(x1, y1, x2, y2, blockers[i]);
    if (t !== null && t > 0 && t < 1) return false;
  }
  return true;
}

export function castRay(
  ox: number,
  oy: number,
  angle: number,
  maxDist: number,
  blockers: Rect[]
): Vec2 {
  const ex = ox + Math.cos(angle) * maxDist;
  const ey = oy + Math.sin(angle) * maxDist;
  let bestT = 1;
  for (let i = 0; i < blockers.length; i++) {
    const t = raycastSegmentRect(ox, oy, ex, ey, blockers[i]);
    if (t !== null && t < bestT) bestT = t;
  }
  return {
    x: ox + Math.cos(angle) * maxDist * bestT,
    y: oy + Math.sin(angle) * maxDist * bestT,
  };
}
