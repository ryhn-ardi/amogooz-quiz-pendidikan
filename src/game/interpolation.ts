import { PositionSample } from './types';

export const INTERP_DELAY_MS = 100;
export const MAX_EXTRAPOLATION_MS = 150;
export const TELEPORT_SNAP_THRESHOLD = 300;
const MAX_BUFFER_LEN = 12;

export interface InterpolatedState {
  x: number;
  y: number;
  vx: number;
  vy: number;
  dir: number;
  snapped?: boolean;
}

export class InterpolationBuffer {
  private buffers = new Map<string, PositionSample[]>();
  private lastRendered = new Map<string, InterpolatedState>();
  private fadeUntil = new Map<string, number>();

  push(uid: string, sample: PositionSample): void {
    let buf = this.buffers.get(uid);
    if (!buf) {
      buf = [];
      this.buffers.set(uid, buf);
    }
    // Deduplicate out-of-order or identical timestamp samples
    if (buf.length > 0 && sample.t <= buf[buf.length - 1].t) {
      if (sample.t === buf[buf.length - 1].t) {
        buf[buf.length - 1] = sample;
      }
      return;
    }

    // Check giant jump (>300px) -> snap immediately with brief fade
    const prev = this.lastRendered.get(uid);
    if (prev && Math.hypot(sample.x - prev.x, sample.y - prev.y) > TELEPORT_SNAP_THRESHOLD) {
      buf.length = 0;
      buf.push(sample);
      this.lastRendered.set(uid, {
        x: sample.x,
        y: sample.y,
        vx: sample.vx,
        vy: sample.vy,
        dir: sample.dir,
        snapped: true,
      });
      this.fadeUntil.set(uid, performance.now() + 180);
      return;
    }

    buf.push(sample);
    if (buf.length > MAX_BUFFER_LEN) {
      buf.shift();
    }
  }

  /**
   * Sample remote player position at (serverNow - 100ms).
   * If buffer is exhausted, extrapolate using velocity up to 150ms then stop.
   */
  sample(uid: string, serverNow: number): InterpolatedState | null {
    const buf = this.buffers.get(uid);
    if (!buf || buf.length === 0) return null;

    if (buf.length === 1) {
      const s = buf[0];
      const age = Math.max(0, serverNow - s.t);
      const ex = Math.min(age, MAX_EXTRAPOLATION_MS) / 1000;
      const state: InterpolatedState = {
        x: s.x + s.vx * ex,
        y: s.y + s.vy * ex,
        vx: age > MAX_EXTRAPOLATION_MS ? 0 : s.vx,
        vy: age > MAX_EXTRAPOLATION_MS ? 0 : s.vy,
        dir: s.dir,
      };
      this.lastRendered.set(uid, state);
      return state;
    }

    const renderTime = serverNow - INTERP_DELAY_MS;

    // Trim old snapshots safely keeping at least 2 when possible
    while (buf.length > 3 && buf[1].t < renderTime) {
      buf.shift();
    }

    // Before earliest snapshot
    if (renderTime <= buf[0].t) {
      const s = buf[0];
      const state: InterpolatedState = { x: s.x, y: s.y, vx: s.vx, vy: s.vy, dir: s.dir };
      this.lastRendered.set(uid, state);
      return state;
    }

    // Between two snapshots
    for (let i = 0; i < buf.length - 1; i++) {
      const a = buf[i];
      const b = buf[i + 1];
      if (renderTime >= a.t && renderTime <= b.t) {
        const span = Math.max(1, b.t - a.t);
        const alpha = (renderTime - a.t) / span;
        const x = a.x + (b.x - a.x) * alpha;
        const y = a.y + (b.y - a.y) * alpha;
        const state: InterpolatedState = {
          x,
          y,
          vx: a.vx + (b.vx - a.vx) * alpha,
          vy: a.vy + (b.vy - a.vy) * alpha,
          dir: lerpAngle(a.dir, b.dir, alpha),
        };
        this.lastRendered.set(uid, state);
        return state;
      }
    }

    // Beyond latest snapshot — extrapolate up to MAX_EXTRAPOLATION_MS
    const last = buf[buf.length - 1];
    const dtMs = Math.max(0, renderTime - last.t);
    const clampedMs = Math.min(dtMs, MAX_EXTRAPOLATION_MS);
    const ex = clampedMs / 1000;
    const state: InterpolatedState = {
      x: last.x + last.vx * ex,
      y: last.y + last.vy * ex,
      vx: dtMs > MAX_EXTRAPOLATION_MS ? 0 : last.vx,
      vy: dtMs > MAX_EXTRAPOLATION_MS ? 0 : last.vy,
      dir: last.dir,
    };
    this.lastRendered.set(uid, state);
    return state;
  }

  /**
   * Sample historical position for host lag compensation (clamped max 150ms back).
   */
  sampleAtTime(uid: string, targetTime: number): PositionSample | null {
    const buf = this.buffers.get(uid);
    if (!buf || buf.length === 0) return null;
    if (buf.length === 1 || targetTime <= buf[0].t) return buf[0];
    for (let i = 0; i < buf.length - 1; i++) {
      const a = buf[i];
      const b = buf[i + 1];
      if (targetTime >= a.t && targetTime <= b.t) {
        const alpha = (targetTime - a.t) / Math.max(1, b.t - a.t);
        return {
          x: a.x + (b.x - a.x) * alpha,
          y: a.y + (b.y - a.y) * alpha,
          vx: a.vx + (b.vx - a.vx) * alpha,
          vy: a.vy + (b.vy - a.vy) * alpha,
          dir: lerpAngle(a.dir, b.dir, alpha),
          t: targetTime,
        };
      }
    }
    return buf[buf.length - 1];
  }

  getFadeAlpha(uid: string): number {
    const until = this.fadeUntil.get(uid);
    if (!until) return 1;
    const rem = until - performance.now();
    if (rem <= 0) {
      this.fadeUntil.delete(uid);
      return 1;
    }
    return Math.min(1, 1 - rem / 180 + 0.35);
  }

  remove(uid: string): void {
    this.buffers.delete(uid);
    this.lastRendered.delete(uid);
    this.fadeUntil.delete(uid);
  }

  flushAll(): void {
    this.buffers.clear();
    this.lastRendered.clear();
    const nowFade = performance.now() + 260;
    this.fadeUntil.clear();
    void nowFade;
  }

  snapAfterReconnect(latest: Record<string, PositionSample>): void {
    this.buffers.clear();
    this.lastRendered.clear();
    const now = performance.now();
    for (const [uid, sample] of Object.entries(latest)) {
      this.buffers.set(uid, [sample]);
      this.lastRendered.set(uid, {
        x: sample.x,
        y: sample.y,
        vx: 0,
        vy: 0,
        dir: sample.dir,
      });
      this.fadeUntil.set(uid, now + 220);
    }
  }
}

export function lerpAngle(a: number, b: number, t: number): number {
  let diff = ((b - a + Math.PI * 3) % (Math.PI * 2)) - Math.PI;
  return a + diff * t;
}
