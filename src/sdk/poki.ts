import { CFG } from '../config';

export interface PokiSDKGlobal {
  init: () => Promise<void>;
  gameLoadingFinished: () => void;
  gameplayStart: () => void;
  gameplayStop: () => void;
  commercialBreak: (onStart?: () => void) => Promise<void>;
}

declare global {
  interface Window {
    PokiSDK?: PokiSDKGlobal;
  }
}

function withTimeout(promise: Promise<unknown>, timeoutMs: number): Promise<void> {
  return new Promise<void>((resolve) => {
    let settled = false;
    const timer = window.setTimeout(() => {
      if (!settled) {
        settled = true;
        resolve();
      }
    }, timeoutMs);

    promise
      .then(() => {
        if (!settled) {
          settled = true;
          window.clearTimeout(timer);
          resolve();
        }
      })
      .catch(() => {
        if (!settled) {
          settled = true;
          window.clearTimeout(timer);
          resolve();
        }
      });
  });
}

export class PokiWrapper {
  private useMock = false;
  private initialized = false;
  private gameplayActive = false;

  public async init(): Promise<void> {
    if (this.initialized) {
      return;
    }

    const sdk = window.PokiSDK;
    if (!sdk || typeof sdk.init !== 'function') {
      this.useMock = true;
      this.initialized = true;
      console.info(
        '[PokiSDK Mock] SDK unavailable or blocked — running with safe mock fallback (init resolved)'
      );
      return;
    }

    try {
      await withTimeout(sdk.init(), CFG.sdk.initTimeoutMs);
      this.useMock = false;
      this.initialized = true;
      console.info('[PokiSDK] init() resolved');
    } catch {
      this.useMock = true;
      this.initialized = true;
      console.info(
        '[PokiSDK Mock] init() rejected (adblock detected) — continuing cleanly'
      );
    }
  }

  public loadingFinished(): void {
    const sdk = window.PokiSDK;
    if (this.useMock || !sdk || typeof sdk.gameLoadingFinished !== 'function') {
      console.info('[PokiSDK Mock] gameLoadingFinished()');
      return;
    }
    try {
      sdk.gameLoadingFinished();
      console.info('[PokiSDK] gameLoadingFinished()');
    } catch {
      console.info('[PokiSDK Mock] gameLoadingFinished() fallback');
    }
  }

  public gameplayStart(): void {
    if (this.gameplayActive) {
      return;
    }
    this.gameplayActive = true;

    const sdk = window.PokiSDK;
    if (this.useMock || !sdk || typeof sdk.gameplayStart !== 'function') {
      console.info('[PokiSDK Mock] gameplayStart()');
      return;
    }
    try {
      sdk.gameplayStart();
      console.info('[PokiSDK] gameplayStart()');
    } catch {
      console.info('[PokiSDK Mock] gameplayStart() fallback');
    }
  }

  public gameplayStop(): void {
    if (!this.gameplayActive) {
      return;
    }
    this.gameplayActive = false;

    const sdk = window.PokiSDK;
    if (this.useMock || !sdk || typeof sdk.gameplayStop !== 'function') {
      console.info('[PokiSDK Mock] gameplayStop()');
      return;
    }
    try {
      sdk.gameplayStop();
      console.info('[PokiSDK] gameplayStop()');
    } catch {
      console.info('[PokiSDK Mock] gameplayStop() fallback');
    }
  }

  public async commercialBreak(): Promise<void> {
    const sdk = window.PokiSDK;
    if (this.useMock || !sdk || typeof sdk.commercialBreak !== 'function') {
      console.info('[PokiSDK Mock] commercialBreak() resolved immediately');
      return;
    }

    try {
      console.info('[PokiSDK] commercialBreak() starting');
      await withTimeout(sdk.commercialBreak(), CFG.sdk.commercialTimeoutMs);
      console.info('[PokiSDK] commercialBreak() finished');
    } catch {
      console.info('[PokiSDK Mock] commercialBreak() error fallback — continuing');
    }
  }
}

export const poki = new PokiWrapper();
