import * as THREE from 'three';

export interface InputState {
  aimX: number;
  aimZ: number;
  screenX: number;
  screenY: number;
  hasPointer: boolean;
  fireHeld: boolean;
}

export interface InputActions {
  restart: boolean;
  togglePause: boolean;
  toggleMute: boolean;
}

export interface InputProvider {
  updateAim(camera: THREE.Camera): void;
  getState(): Readonly<InputState>;
  consumeActions(): InputActions;
  onUserGesture(callback: () => void): void;
  dispose(): void;
}

const NDC_SCALE = 2;
const NDC_OFFSET = 1;

export class DesktopInputProvider implements InputProvider {
  private readonly domElement: HTMLElement;
  private readonly state: InputState = {
    aimX: 0,
    aimZ: -5,
    screenX: window.innerWidth * 0.5,
    screenY: window.innerHeight * 0.35,
    hasPointer: false,
    fireHeld: false,
  };

  private pendingRestart = false;
  private pendingPause = false;
  private pendingMute = false;

  private lmbDown = false;
  private spaceDown = false;
  private ndcX = 0;
  private ndcY = 0.3;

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

  public consumeActions(): InputActions {
    const actions: InputActions = {
      restart: this.pendingRestart,
      togglePause: this.pendingPause,
      toggleMute: this.pendingMute,
    };
    this.pendingRestart = false;
    this.pendingPause = false;
    this.pendingMute = false;
    return actions;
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
    this.updateScreenCoordinates(e.clientX, e.clientY);
  };

  private readonly onPointerDown = (e: PointerEvent): void => {
    this.fireGestureCallbacks();
    this.updateScreenCoordinates(e.clientX, e.clientY);
    if (e.button === 0) {
      this.lmbDown = true;
      this.syncFireHeld();
    }
  };

  private readonly onPointerUp = (e: PointerEvent): void => {
    if (e.button === 0) {
      this.lmbDown = false;
      this.syncFireHeld();
    }
  };

  private readonly onPointerCancel = (): void => {
    this.lmbDown = false;
    this.syncFireHeld();
  };

  private readonly onKeyDown = (e: KeyboardEvent): void => {
    this.fireGestureCallbacks();
    if (e.code === 'Space') {
      e.preventDefault();
      this.spaceDown = true;
      this.syncFireHeld();
      return;
    }
    if (e.repeat) {
      return;
    }
    if (e.code === 'KeyR') {
      this.pendingRestart = true;
    } else if (e.code === 'KeyP') {
      this.pendingPause = true;
    } else if (e.code === 'KeyM') {
      this.pendingMute = true;
    }
  };

  private readonly onKeyUp = (e: KeyboardEvent): void => {
    if (e.code === 'Space') {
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
