import { MapData, Rect, Vec2 } from '../game/types';
import { circleIntersectsRect } from '../game/collision';

const CELL = 40;

export class NavGrid {
  readonly cols: number;
  readonly rows: number;
  private blocked: Uint8Array;
  private map: MapData;

  constructor(map: MapData) {
    this.map = map;
    this.cols = Math.ceil(map.width / CELL);
    this.rows = Math.ceil(map.height / CELL);
    this.blocked = new Uint8Array(this.cols * this.rows);
    this.buildStatic();
  }

  private buildStatic(): void {
    const solids: Rect[] = [...this.map.walls, ...this.map.props.filter((p) => p.kind !== 'stage')];
    const r = this.map.playerRadius * 0.9;
    for (let gy = 0; gy < this.rows; gy++) {
      for (let gx = 0; gx < this.cols; gx++) {
        const cx = gx * CELL + CELL / 2;
        const cy = gy * CELL + CELL / 2;
        for (let i = 0; i < solids.length; i++) {
          if (circleIntersectsRect(cx, cy, r, solids[i])) {
            this.blocked[gy * this.cols + gx] = 1;
            break;
          }
        }
      }
    }
  }

  private idx(gx: number, gy: number): number {
    return gy * this.cols + gx;
  }

  private toGrid(x: number, y: number): { gx: number; gy: number } {
    return {
      gx: Math.max(0, Math.min(this.cols - 1, Math.floor(x / CELL))),
      gy: Math.max(0, Math.min(this.rows - 1, Math.floor(y / CELL))),
    };
  }

  private findNearestFree(gx: number, gy: number): { gx: number; gy: number } {
    if (!this.blocked[this.idx(gx, gy)]) return { gx, gy };
    for (let rad = 1; rad <= 5; rad++) {
      for (let dy = -rad; dy <= rad; dy++) {
        for (let dx = -rad; dx <= rad; dx++) {
          const nx = gx + dx;
          const ny = gy + dy;
          if (nx >= 0 && nx < this.cols && ny >= 0 && ny < this.rows && !this.blocked[this.idx(nx, ny)]) {
            return { gx: nx, gy: ny };
          }
        }
      }
    }
    return { gx, gy };
  }

  findPath(startX: number, startY: number, goalX: number, goalY: number): Vec2[] {
    const s = this.findNearestFree(this.toGrid(startX, startY).gx, this.toGrid(startX, startY).gy);
    const g = this.findNearestFree(this.toGrid(goalX, goalY).gx, this.toGrid(goalX, goalY).gy);

    const startKey = this.idx(s.gx, s.gy);
    const goalKey = this.idx(g.gx, g.gy);
    if (startKey === goalKey) return [{ x: goalX, y: goalY }];

    const total = this.cols * this.rows;
    const gScore = new Float32Array(total);
    gScore.fill(1e9);
    const cameFrom = new Int32Array(total);
    cameFrom.fill(-1);
    const closed = new Uint8Array(total);

    // Lightweight open list (grid is small: 57 x 45 = 2565 cells)
    const openKeys: number[] = [startKey];
    const openF: number[] = [Math.hypot(g.gx - s.gx, g.gy - s.gy)];
    gScore[startKey] = 0;

    const dirs = [
      [1, 0, 1],
      [-1, 0, 1],
      [0, 1, 1],
      [0, -1, 1],
      [1, 1, 1.414],
      [-1, 1, 1.414],
      [1, -1, 1.414],
      [-1, -1, 1.414],
    ];

    let iterations = 0;
    while (openKeys.length > 0 && iterations++ < 900) {
      let bestI = 0;
      for (let i = 1; i < openF.length; i++) {
        if (openF[i] < openF[bestI]) bestI = i;
      }
      const cur = openKeys.splice(bestI, 1)[0];
      openF.splice(bestI, 1);

      if (cur === goalKey) {
        const path: Vec2[] = [];
        let k = cur;
        while (k !== -1 && k !== startKey) {
          const cx = (k % this.cols) * CELL + CELL / 2;
          const cy = Math.floor(k / this.cols) * CELL + CELL / 2;
          path.push({ x: cx, y: cy });
          k = cameFrom[k];
        }
        path.reverse();
        if (path.length > 0) path[path.length - 1] = { x: goalX, y: goalY };
        return path;
      }

      if (closed[cur]) continue;
      closed[cur] = 1;

      const cx = cur % this.cols;
      const cy = Math.floor(cur / this.cols);

      for (const [dx, dy, cost] of dirs) {
        const nx = cx + dx;
        const ny = cy + dy;
        if (nx < 0 || nx >= this.cols || ny < 0 || ny >= this.rows) continue;
        const nk = this.idx(nx, ny);
        if (closed[nk] || this.blocked[nk]) continue;
        // Avoid corner cutting
        if (dx !== 0 && dy !== 0 && (this.blocked[this.idx(cx + dx, cy)] || this.blocked[this.idx(cx, cy + dy)])) {
          continue;
        }
        const tentative = gScore[cur] + cost;
        if (tentative < gScore[nk]) {
          cameFrom[nk] = cur;
          gScore[nk] = tentative;
          const h = Math.hypot(g.gx - nx, g.gy - ny);
          openKeys.push(nk);
          openF.push(tentative + h);
        }
      }
    }

    return [{ x: goalX, y: goalY }];
  }
}
