# Kickback Arena — Agent Rules & Project Map

## Execution & Token-Saving Rules
- NEVER open a browser, launch browser/testing subagents, or run `npm run dev` / `npm run preview`.
- Read ONLY the files relevant to the requested task; do not audit unrelated modules.
- Verify changes strictly via `npm run build` (must pass with 0 TypeScript errors) and `dist/` inspection (< 2 MB total).
- Keep responses concise (short bullet report only).
- After a clean build, run `git add .`, create one descriptive commit, and `git push`.

## Code & Platform Constraints (Poki + GitHub Pages)
- Stack: TypeScript (`strict`, zero `: any`, `as any`, `@ts-ignore`, or non-null assertions on SDK/DOM), Vite (`base: './'`), Three.js.
- ZERO external runtime requests (only the synchronous Poki SDK `<script>` in `index.html` is allowed). All assets/audio must use relative `./` paths.
- Persistence: NEVER access raw `localStorage` or `sessionStorage` outside `src/core/storage.ts`. Always use its safe helpers.
- Poki SDK (`src/sdk/poki.ts`): keep dynamic `window.PokiSDK` lookup, mock-only-when-`undefined`, `gameLoadingFinished()`, and `gameplayStart()`/`gameplayStop()` deduplication intact.
- Audio (`src/audio/synth.ts`): route all sounds/samples through `masterGain`, respect both `userMuted` and `adMuted`, and keep `setSkid()` gated when muted.
- Put all tuning numbers in `src/config.ts` (`CFG`). Preserve fixed-timestep loop (`SIM_DT = 1/60`) and object pools.

## File Map
- `index.html`, `vite.config.ts` — synchronous Poki SDK v2 `<script>`, relative `./` entry and build config.
- `src/config.ts` — all game balance, physics, audio gain, sector, and unlock constants (`CFG`).
- `src/main.ts` — state machine (`BOOT → MENU → PLAYING → DYING → GAME_OVER`), fixed-timestep loop, ad-break lifecycle.
- `src/core/storage.ts` — cross-origin iframe / Incognito safe storage with RAM fallback.
- `src/core/input.ts` — mouse, keyboard (`Escape`/`P` pause, `Space`/arrows `preventDefault`), touch detection.
- `src/sdk/poki.ts` — Poki SDK v2 typed wrapper (`init`, `gameLoadingFinished`, `gameplayStart`, `gameplayStop`, `commercialBreak`, `rewardedBreak`).
- `src/audio/synth.ts` — Web Audio procedural synth, ice-skid loop, `./sfx/*.mp3` loader/playback, `setMuted`/`setAdMuted`.
- `src/ui/hud.ts` — DOM HUD, menus, adaptive desktop/touch hints, countdowns, toasts.
- `src/game/` — `player.ts`, `weapons.ts`, `enemies.ts`, `waves.ts`, `scoring.ts`, `pickups.ts`, `particles.ts`, `cosmetics.ts`.
- `src/render/` — `scene.ts`, `materials.ts`, `camera.ts`.
