export interface PokiSDKApi {
  init(): Promise<void>;
  gameLoadingFinished(): void;
  gameplayStart(): void;
  gameplayStop(): void;
  commercialBreak(onAdStart?: () => void): Promise<void>;
  rewardedBreak(onAdStart?: () => void): Promise<boolean>;
  setDebug?(debug: boolean): void;
}

declare global {
  interface Window {
    PokiSDK?: PokiSDKApi;
  }
}

function getSdk(): PokiSDKApi | undefined {
  try {
    return window.PokiSDK;
  } catch {
    return undefined;
  }
}

type SyncSdkMethod = 'gameLoadingFinished' | 'gameplayStart' | 'gameplayStop';

function invokeSdkSync(
  method: SyncSdkMethod,
  fn: (sdk: PokiSDKApi) => void
): void {
  const sdk = getSdk();
  if (sdk === undefined) {
    console.info(`[Poki mock] ${method}`);
    return;
  }
  try {
    fn(sdk);
  } catch (err) {
    console.warn(`[Poki] ${method}() threw`, err);
  }
}

let initPromise: Promise<void> | null = null;
let gameLoadingFinishedSent = false;
let gameplayActive = false;

async function runInit(): Promise<void> {
  const sdk = getSdk();
  if (sdk === undefined) {
    console.info('[Poki mock] SDK not found, using local mock');
    return;
  }
  try {
    await sdk.init();
  } catch (err) {
    console.warn(
      '[Poki] init() rejected (ad blocker detected?) - continuing with the real SDK object',
      err
    );
  }
}

export function init(): Promise<void> {
  if (initPromise === null) {
    initPromise = runInit();
  }
  return initPromise;
}

export function gameLoadingFinished(): void {
  if (gameLoadingFinishedSent) {
    return;
  }
  gameLoadingFinishedSent = true;
  invokeSdkSync('gameLoadingFinished', (sdk) => {
    sdk.gameLoadingFinished();
  });
}

export function gameplayStart(): void {
  if (gameplayActive) {
    return;
  }
  gameplayActive = true;
  invokeSdkSync('gameplayStart', (sdk) => {
    sdk.gameplayStart();
  });
}

export function gameplayStop(): void {
  if (!gameplayActive) {
    return;
  }
  gameplayActive = false;
  invokeSdkSync('gameplayStop', (sdk) => {
    sdk.gameplayStop();
  });
}

export function isGameplayActive(): boolean {
  return gameplayActive;
}

export async function commercialBreak(onAdStart?: () => void): Promise<void> {
  if (gameplayActive) {
    gameplayStop();
  }

  const sdk = getSdk();
  if (sdk === undefined) {
    console.info('[Poki mock] commercialBreak');
    try {
      onAdStart?.();
    } catch (e) {
      console.warn(e);
    }
    return;
  }

  try {
    await sdk.commercialBreak(() => {
      try {
        onAdStart?.();
      } catch (e) {
        console.warn(e);
      }
    });
  } catch (err) {
    console.warn('[Poki] commercialBreak() failed or rejected', err);
  } finally {
    // Always resolve cleanly without throwing or calling gameplayStart()
  }
}

export async function rewardedBreak(
  onAdStart?: () => void
): Promise<boolean> {
  const sdk = getSdk();
  if (sdk === undefined) {
    console.info('[Poki mock] rewardedBreak');
    return false;
  }

  try {
    const rewarded = await sdk.rewardedBreak(() => {
      try {
        onAdStart?.();
      } catch (e) {
        console.warn(e);
      }
    });
    return Boolean(rewarded);
  } catch (err) {
    console.warn('[Poki] rewardedBreak() failed or rejected', err);
    return false;
  }
}

export const poki = {
  init,
  gameLoadingFinished,
  gameplayStart,
  gameplayStop,
  commercialBreak,
  rewardedBreak,
  isGameplayActive,
};
