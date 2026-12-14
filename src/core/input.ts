import * as THREE from 'three';

export interface InputState {
  aimX: number;
  aimZ: number;
  screenX: number;
  screenY: number;
  hasPointer: boolean;
  isTouch: boolean;
  fireHeld: boolean;
}

export interface InputActions {
  restart: boolean;
  togglePause: boolean;
  toggleMute: boolean;
  confirmPressed: boolean;
}

export function detectTouchDevice(): boolean {
  try {
    return (
      'ontouchstart' in window ||
      (typeof navigator !== 'undefined' && navigator.maxTouchPoints > 0)
    );
  } catch {
    return false;
  }
}

export interface InputProvider {
  updateAim(camera: THREE.Camera): void;
  getState(): Readonly<InputState>;
  consumeActions(): Readonly<InputActions>;
  clearAll(): void;
  onUserGesture(callback: () => void): void;
  dispose(): void;
}

const NDC_SCALE = 2;
const NDC_OFFSET = 1;
const HALF = 0.5;
const DEFAULT_AIM_Z = -5;
const DEFAULT_NDC_Y = 0.3;

function isInteractiveUiTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) {
    return false;
  }
  return target.closest('button') !== null;
}

export class DesktopInputProvider implements InputProvider {
  private readonly domElement: HTMLElement;
  private readonly state: InputState = {
    aimX: 0,
    aimZ: DEFAULT_AIM_Z,
    screenX: window.innerWidth * HALF,
    screenY: window.innerHeight * 0.35,
    hasPointer: false,
    isTouch: false,
    fireHeld: false,
  };

  private readonly actionsScratch: InputActions = {
    restart: false,
    togglePause: false,
    toggleMute: false,
    confirmPressed: false,
  };

  private pendingRestart = false;
  private pendingPause = false;
  private pendingMute = false;
  private pendingConfirm = false;

  private lmbDown = false;
  private spaceDown = false;
  private ndcX = 0;
  private ndcY = DEFAULT_NDC_Y;

  private readonly raycaster = new THREE.Raycaster();
  private readonly pointerNdc = new THREE.Vector2();
  private readonly groundPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
  private readonly hitPoint = new THREE.Vector3();
  private readonly gestureCallbacks: Array<() => void> = [];

  public constructor(domElement: HTMLElement) {
    this.domElement = domElement;
    window.addEventListener('pointermove', this.onPointerMove, { passive: true });
    window.addEventListener('pointerdown', this.onPointerDown);
    window.addEventListener('pointerup', this.onPointerUp);
    window.addEventListener('pointercancel', this.onPointerCancel);
    window.addEventListener('keydown', this.onKeyDown);
    window.addEventListener('keyup', this.onKeyUp);
    window.addEventListener('blur', this.onWindowBlur);
    this.domElement.addEventListener('contextmenu', this.onContextMenu);
  }

  public onUserGesture(callback: () => void): void {
    this.gestureCallbacks.push(callback);
  }

  public updateAim(camera: THREE.Camera): void {
    this.pointerNdc.set(this.ndcX, this.ndcY);
    this.raycaster.setFromCamera(this.pointerNdc, camera);
    const hit = this.raycaster.ray.intersectPlane(this.groundPlane, this.hitPoint);
    if (hit !== null) {
      this.state.aimX = hit.x;
      this.state.aimZ = hit.z;
    }
  }

  public getState(): Readonly<InputState> {
    return this.state;
  }

  public consumeActions(): Readonly<InputActions> {
    this.actionsScratch.restart = this.pendingRestart;
    this.actionsScratch.togglePause = this.pendingPause;
    this.actionsScratch.toggleMute = this.pendingMute;
    this.actionsScratch.confirmPressed = this.pendingConfirm;
    this.pendingRestart = false;
    this.pendingPause = false;
    this.pendingMute = false;
    this.pendingConfirm = false;
    return this.actionsScratch;
  }

  public clearAll(): void {
    this.lmbDown = false;
    this.spaceDown = false;
    this.state.fireHeld = false;
    this.pendingRestart = false;
    this.pendingPause = false;
    this.pendingMute = false;
    this.pendingConfirm = false;
  }

  public dispose(): void {
    window.removeEventListener('pointermove', this.onPointerMove);
    window.removeEventListener('pointerdown', this.onPointerDown);
    window.removeEventListener('pointerup', this.onPointerUp);
    window.removeEventListener('pointercancel', this.onPointerCancel);
    window.removeEventListener('keydown', this.onKeyDown);
    window.removeEventListener('keyup', this.onKeyUp);
    window.removeEventListener('blur', this.onWindowBlur);
    this.domElement.removeEventListener('contextmenu', this.onContextMenu);
  }

  private fireGestureCallbacks(): void {
    for (let i = 0; i < this.gestureCallbacks.length; i++) {
      const cb = this.gestureCallbacks[i];
      if (cb) {
        cb();
      }
    }
  }

  private updateScreenCoordinates(clientX: number, clientY: number): void {
    this.state.screenX = clientX;
    this.state.screenY = clientY;
    this.state.hasPointer = true;
    const width = Math.max(window.innerWidth, 1);
    const height = Math.max(window.innerHeight, 1);
    this.ndcX = (clientX / width) * NDC_SCALE - NDC_OFFSET;
    this.ndcY = -(clientY / height) * NDC_SCALE + NDC_OFFSET;
  }

  private syncFireHeld(): void {
    this.state.fireHeld = this.lmbDown || this.spaceDown;
  }

  private readonly onPointerMove = (e: PointerEvent): void => {
    if (e.pointerType === 'touch') {
      return;
    }
    this.updateScreenCoordinates(e.clientX, e.clientY);
  };

  private readonly onPointerDown = (e: PointerEvent): void => {
    if (e.pointerType === 'touch') {
      return;
    }
    this.fireGestureCallbacks();
    this.updateScreenCoordinates(e.clientX, e.clientY);
    if (isInteractiveUiTarget(e.target)) {
      return;
    }
    if (e.button === 0) {
      this.lmbDown = true;
      this.pendingConfirm = true;
      this.syncFireHeld();
    }
  };

  private readonly onPointerUp = (e: PointerEvent): void => {
    if (e.pointerType === 'touch') {
      return;
    }
    if (e.button === 0) {
      this.lmbDown = false;
      this.syncFireHeld();
    }
  };

  private readonly onPointerCancel = (e: PointerEvent): void => {
    if (e.pointerType === 'touch') {
      return;
    }
    this.lmbDown = false;
    this.syncFireHeld();
  };

  private readonly onKeyDown = (e: KeyboardEvent): void => {
    this.fireGestureCallbacks();
    if (
      e.code === 'ArrowUp' ||
      e.code === 'ArrowDown' ||
      e.code === 'ArrowLeft' ||
      e.code === 'ArrowRight'
    ) {
      e.preventDefault();
    }
    if (e.code === 'Space') {
      e.preventDefault();
      if (!e.repeat) {
        this.pendingConfirm = true;
      }
      this.spaceDown = true;
      this.syncFireHeld();
      return;
    }
    if (e.repeat) {
      return;
    }
    if (e.code === 'KeyR') {
      this.pendingRestart = true;
    } else if (e.code === 'KeyP' || e.code === 'Escape') {
      e.preventDefault();
      this.pendingPause = true;
    } else if (e.code === 'KeyM') {
      this.pendingMute = true;
    }
  };

  private readonly onKeyUp = (e: KeyboardEvent): void => {
    if (
      e.code === 'ArrowUp' ||
      e.code === 'ArrowDown' ||
      e.code === 'ArrowLeft' ||
      e.code === 'ArrowRight'
    ) {
      e.preventDefault();
    }
    if (e.code === 'Space') {
      e.preventDefault();
      this.spaceDown = false;
      this.syncFireHeld();
    }
  };

  private readonly onWindowBlur = (): void => {
    this.lmbDown = false;
    this.spaceDown = false;
    this.syncFireHeld();
  };

  private readonly onContextMenu = (e: MouseEvent): void => {
    e.preventDefault();
  };
}

export class TouchInputProvider implements InputProvider {
  private readonly state: InputState = {
    aimX: 0,
    aimZ: DEFAULT_AIM_Z,
    screenX: window.innerWidth * HALF,
    screenY: window.innerHeight * HALF,
    hasPointer: false,
    isTouch: true,
    fireHeld: false,
  };

  private readonly actionsScratch: InputActions = {
    restart: false,
    togglePause: false,
    toggleMute: false,
    confirmPressed: false,
  };

  private pendingConfirm = false;
  private ndcX = 0;
  private ndcY = 0;

  private readonly raycaster = new THREE.Raycaster();
  private readonly pointerNdc = new THREE.Vector2();
  private readonly groundPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
  private readonly hitPoint = new THREE.Vector3();
  private readonly gestureCallbacks: Array<() => void> = [];

  public constructor() {
    window.addEventListener('touchstart', this.onTouchStart, { passive: false });
    window.addEventListener('touchmove', this.onTouchMove, { passive: false });
    window.addEventListener('touchend', this.onTouchEnd, { passive: true });
    window.addEventListener('touchcancel', this.onTouchEnd, { passive: true });
  }

  public onUserGesture(callback: () => void): void {
    this.gestureCallbacks.push(callback);
  }

  public updateAim(camera: THREE.Camera): void {
    if (!this.state.hasPointer) {
      return;
    }
    this.pointerNdc.set(this.ndcX, this.ndcY);
    this.raycaster.setFromCamera(this.pointerNdc, camera);
    const hit = this.raycaster.ray.intersectPlane(this.groundPlane, this.hitPoint);
    if (hit !== null) {
      this.state.aimX = hit.x;
      this.state.aimZ = hit.z;
    }
  }

  public getState(): Readonly<InputState> {
    return this.state;
  }

  public consumeActions(): Readonly<InputActions> {
    this.actionsScratch.restart = false;
    this.actionsScratch.togglePause = false;
    this.actionsScratch.toggleMute = false;
    this.actionsScratch.confirmPressed = this.pendingConfirm;
    this.pendingConfirm = false;
    return this.actionsScratch;
  }

  public clearAll(): void {
    this.state.fireHeld = false;
    this.pendingConfirm = false;
  }

  public dispose(): void {
    window.removeEventListener('touchstart', this.onTouchStart);
    window.removeEventListener('touchmove', this.onTouchMove);
    window.removeEventListener('touchend', this.onTouchEnd);
    window.removeEventListener('touchcancel', this.onTouchEnd);
  }

  private updateFromTouch(touch: Touch): void {
    this.state.screenX = touch.clientX;
    this.state.screenY = touch.clientY;
    this.state.hasPointer = true;
    const width = Math.max(window.innerWidth, 1);
    const height = Math.max(window.innerHeight, 1);
    this.ndcX = (touch.clientX / width) * NDC_SCALE - NDC_OFFSET;
    this.ndcY = -(touch.clientY / height) * NDC_SCALE + NDC_OFFSET;
  }

  private readonly onTouchStart = (e: TouchEvent): void => {
    for (let i = 0; i < this.gestureCallbacks.length; i++) {
      const cb = this.gestureCallbacks[i];
      if (cb) {
        cb();
      }
    }

    if (isInteractiveUiTarget(e.target)) {
      return;
    }

    const first = e.touches[0];
    if (first) {
      e.preventDefault();
      this.updateFromTouch(first);
      this.state.fireHeld = true;
      this.pendingConfirm = true;
    }
  };

  private readonly onTouchMove = (e: TouchEvent): void => {
    if (!this.state.fireHeld) {
      return;
    }
    const first = e.touches[0];
    if (first) {
      e.preventDefault();
      this.updateFromTouch(first);
    }
  };

  private readonly onTouchEnd = (e: TouchEvent): void => {
    if (e.touches.length === 0) {
      this.state.fireHeld = false;
    } else {
      const first = e.touches[0];
      if (first) {
        this.updateFromTouch(first);
      }
    }
  };
}

export class HybridInputProvider implements InputProvider {
  private readonly desktop: DesktopInputProvider;
  private readonly touch: TouchInputProvider;
  private preferTouch = false;

  private readonly mergedState: InputState = {
    aimX: 0,
    aimZ: DEFAULT_AIM_Z,
    screenX: window.innerWidth * HALF,
    screenY: window.innerHeight * 0.35,
    hasPointer: false,
    isTouch: false,
    fireHeld: false,
  };

  private readonly mergedActions: InputActions = {
    restart: false,
    togglePause: false,
    toggleMute: false,
    confirmPressed: false,
  };

  public constructor(domElement: HTMLElement) {
    this.desktop = new DesktopInputProvider(domElement);
    this.touch = new TouchInputProvider();
  }

  public onUserGesture(callback: () => void): void {
    this.desktop.onUserGesture(callback);
    this.touch.onUserGesture(callback);
  }

  public updateAim(camera: THREE.Camera): void {
    const tState = this.touch.getState();
    const dState = this.desktop.getState();

    if (tState.fireHeld) {
      this.preferTouch = true;
    } else if (dState.fireHeld) {
      this.preferTouch = false;
    }

    this.desktop.updateAim(camera);
    this.touch.updateAim(camera);

    const active = this.preferTouch ? this.touch.getState() : this.desktop.getState();
    this.mergedState.aimX = active.aimX;
    this.mergedState.aimZ = active.aimZ;
    this.mergedState.screenX = active.screenX;
    this.mergedState.screenY = active.screenY;
    this.mergedState.hasPointer = dState.hasPointer || tState.hasPointer;
    this.mergedState.isTouch = this.preferTouch;
    this.mergedState.fireHeld = dState.fireHeld || tState.fireHeld;
  }

  public getState(): Readonly<InputState> {
    return this.mergedState;
  }

  public consumeActions(): Readonly<InputActions> {
    const da = this.desktop.consumeActions();
    const ta = this.touch.consumeActions();
    if (ta.confirmPressed) {
      this.preferTouch = true;
    } else if (da.confirmPressed) {
      this.preferTouch = false;
    }
    this.mergedActions.restart = da.restart || ta.restart;
    this.mergedActions.togglePause = da.togglePause || ta.togglePause;
    this.mergedActions.toggleMute = da.toggleMute || ta.toggleMute;
    this.mergedActions.confirmPressed = da.confirmPressed || ta.confirmPressed;
    return this.mergedActions;
  }

  public clearAll(): void {
    this.desktop.clearAll();
    this.touch.clearAll();
    this.mergedState.fireHeld = false;
  }

  public dispose(): void {
    this.desktop.dispose();
    this.touch.dispose();
  }
}
