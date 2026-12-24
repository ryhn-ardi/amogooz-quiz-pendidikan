import { Rect, Vec2 } from './types';
import { castRay } from './collision';

export class FogRenderer {
  private offscreen: HTMLCanvasElement;
  private offCtx: CanvasRenderingContext2D;
  private cachedPolygon: Vec2[] = [];
  private lastX = -9999;
  private lastY = -9999;
  private lastRadius = -1;
  private lastRayCount = -1;
  private lastUpdateAt = 0;
  private lastDoorSig = '';

  constructor() {
    this.offscreen = document.createElement('canvas');
    this.offCtx = this.offscreen.getContext('2d')!;
  }

  private ensureSize(w: number, h: number): void {
    if (this.offscreen.width !== w || this.offscreen.height !== h) {
      this.offscreen.width = w;
      this.offscreen.height = h;
    }
  }

  invalidate(): void {
    this.lastX = -9999;
  }

  render(
    mainCtx: CanvasRenderingContext2D,
    viewportW: number,
    viewportH: number,
    camX: number,
    camY: number,
    originX: number,
    originY: number,
    radius: number,
    blockers: Rect[],
    doorSig: string,
    liteMode: boolean
  ): void {
    this.ensureSize(viewportW, viewportH);

    const rayCount = liteMode ? 36 : 78;
    const now = performance.now();
    const moved = Math.hypot(originX - this.lastX, originY - this.lastY) > 1.5;
    const changedConfig = radius !== this.lastRadius || rayCount !== this.lastRayCount || doorSig !== this.lastDoorSig;

    // Recompute visibility polygon max 30 times/sec when moving or door state changes
    if ((moved || changedConfig || this.cachedPolygon.length === 0) && (changedConfig || now - this.lastUpdateAt >= 33)) {
      const poly: Vec2[] = new Array(rayCount);
      for (let i = 0; i < rayCount; i++) {
        const angle = (i / rayCount) * Math.PI * 2;
        poly[i] = castRay(originX, originY, angle, radius, blockers);
      }
      this.cachedPolygon = poly;
      this.lastX = originX;
      this.lastY = originY;
      this.lastRadius = radius;
      this.lastRayCount = rayCount;
      this.lastDoorSig = doorSig;
      this.lastUpdateAt = now;
    }

    const ctx = this.offCtx;
    ctx.globalCompositeOperation = 'source-over';
    ctx.clearRect(0, 0, viewportW, viewportH);
    ctx.fillStyle = 'rgba(7, 11, 20, 0.88)';
    ctx.fillRect(0, 0, viewportW, viewportH);

    if (this.cachedPolygon.length === 0) return;

    const sx = originX - camX;
    const sy = originY - camY;

    ctx.globalCompositeOperation = 'destination-out';
    ctx.save();
    ctx.beginPath();
    ctx.moveTo(this.cachedPolygon[0].x - camX, this.cachedPolygon[0].y - camY);
    for (let i = 1; i < this.cachedPolygon.length; i++) {
      ctx.lineTo(this.cachedPolygon[i].x - camX, this.cachedPolygon[i].y - camY);
    }
    ctx.closePath();
    ctx.clip();

    const grad = ctx.createRadialGradient(sx, sy, radius * 0.25, sx, sy, radius);
    grad.addColorStop(0, 'rgba(0,0,0,1)');
    grad.addColorStop(0.75, 'rgba(0,0,0,0.92)');
    grad.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = grad;
    ctx.fillRect(sx - radius - 4, sy - radius - 4, radius * 2 + 8, radius * 2 + 8);
    ctx.restore();

    // Subtle soft ambient visibility right around player center
    const core = ctx.createRadialGradient(sx, sy, 8, sx, sy, 52);
    core.addColorStop(0, 'rgba(0,0,0,1)');
    core.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = core;
    ctx.fillRect(sx - 56, sy - 56, 112, 112);

    ctx.globalCompositeOperation = 'source-over';
    mainCtx.drawImage(this.offscreen, 0, 0);
  }
}
