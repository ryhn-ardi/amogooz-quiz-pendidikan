import { Vec2 } from './types';

export interface InputSnapshot {
  moveX: number;
  moveY: number;
  aimAngle: number | null;
}

export class InputController {
  private keys = new Set<string>();
  private joyX = 0;
  private joyY = 0;
  private mouseScreenX: number | null = null;
  private mouseScreenY: number | null = null;
  private lastDir = 0;
  private onInteract?: () => void;
  private onSkill?: () => void;
  private onCancel?: () => void;

  private boundKeyDown = (e: KeyboardEvent) => {
    const tag = (e.target as HTMLElement | null)?.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;

    const code = e.code;
    if (
      code === 'ArrowUp' ||
      code === 'ArrowDown' ||
      code === 'ArrowLeft' ||
      code === 'ArrowRight' ||
      code === 'Space'
    ) {
      e.preventDefault();
    }

    if (!this.keys.has(code)) {
      if (code === 'KeyE') this.onInteract?.();
      if (code === 'Space' || code === 'KeyQ') this.onSkill?.();
      if (code === 'Escape') this.onCancel?.();
    }
    this.keys.add(code);
  };

  private boundKeyUp = (e: KeyboardEvent) => {
    this.keys.delete(e.code);
  };

  private boundBlur = () => {
    this.keys.clear();
    this.joyX = 0;
    this.joyY = 0;
  };

  attach(callbacks: { onInteract?: () => void; onSkill?: () => void; onCancel?: () => void }): void {
    this.onInteract = callbacks.onInteract;
    this.onSkill = callbacks.onSkill;
    this.onCancel = callbacks.onCancel;
    window.addEventListener('keydown', this.boundKeyDown);
    window.addEventListener('keyup', this.boundKeyUp);
    window.addEventListener('blur', this.boundBlur);
  }

  detach(): void {
    window.removeEventListener('keydown', this.boundKeyDown);
    window.removeEventListener('keyup', this.boundKeyUp);
    window.removeEventListener('blur', this.boundBlur);
    this.keys.clear();
  }

  setJoystick(x: number, y: number): void {
    const mag = Math.hypot(x, y);
    if (mag > 1) {
      this.joyX = x / mag;
      this.joyY = y / mag;
    } else if (mag < 0.08) {
      this.joyX = 0;
      this.joyY = 0;
    } else {
      this.joyX = x;
      this.joyY = y;
    }
  }

  setMouseScreen(x: number | null, y: number | null): void {
    this.mouseScreenX = x;
    this.mouseScreenY = y;
  }

  getMoveVector(): Vec2 {
    let kx = 0;
    let ky = 0;
    if (this.keys.has('KeyA') || this.keys.has('ArrowLeft')) kx -= 1;
    if (this.keys.has('KeyD') || this.keys.has('ArrowRight')) kx += 1;
    if (this.keys.has('KeyW') || this.keys.has('ArrowUp')) ky -= 1;
    if (this.keys.has('KeyS') || this.keys.has('ArrowDown')) ky += 1;

    // Gamepad API support
    let gx = 0;
    let gy = 0;
    const pads = navigator.getGamepads?.();
    if (pads && pads[0]) {
      const p = pads[0];
      if (Math.abs(p.axes[0] ?? 0) > 0.16) gx = p.axes[0];
      if (Math.abs(p.axes[1] ?? 0) > 0.16) gy = p.axes[1];
    }

    let vx = kx + this.joyX + gx;
    let vy = ky + this.joyY + gy;
    const mag = Math.hypot(vx, vy);
    if (mag > 1) {
      vx /= mag;
      vy /= mag;
    } else if (mag > 0.01 && kx !== 0 && ky !== 0) {
      // Strictly normalize diagonal keyboard movement
      vx /= mag;
      vy /= mag;
    }

    if (Math.hypot(vx, vy) > 0.1) {
      this.lastDir = Math.atan2(vy, vx);
    }

    return { x: vx, y: vy };
  }

  getAimAngle(playerScreenX: number, playerScreenY: number): number {
    if (this.mouseScreenX !== null && this.mouseScreenY !== null) {
      return Math.atan2(this.mouseScreenY - playerScreenY, this.mouseScreenX - playerScreenX);
    }
    return this.lastDir;
  }

  getLastDir(): number {
    return this.lastDir;
  }

  setLastDir(angle: number): void {
    this.lastDir = angle;
  }
}
