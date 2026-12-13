# Kickback Arena

**Kickback Arena** is a fast-paced, recoil-propelled top-down 3D arena shooter built with **TypeScript (strict)**, **Vite**, and **Three.js** for web portals (**Poki**) and static hosts (**GitHub Pages**).

Your capsule has **no engine** — Newton's 3rd law is your only propulsion. Every shot blasts you backward across low-friction ice inside a bouncy neon-lit octagonal rink while waves of Chasers, Snipers, Bruisers, and proximity mines close in.

---

## Features

- **100% Procedural & Zero External Assets**: All 3D geometry, the `1024×1024` hockey-rink ice texture (cracks, skate scratches, frost noise, markings), radial blob shadows, additive sprites, and Web Audio API sound effects are generated at runtime (`dist/` < 650 KB).
- **Custom 60 Hz 2D XZ-Plane Physics**: Fixed-timestep accumulator loop (`1/60`s) with render interpolation, exponential linear damping, quadratic drag, inverse-mass circle–circle collisions, and frictionless tangential octagon wall bounces.
- **3 Recoil Weapons**:
  - **Shotgun** (*infinite ammo*): Instant high-impulse burst (`20` recoil, `7` pellets) for sharp dashes and close-quarters clears.
  - **Minigun** (*pickup, 90 ammo*): Sustained rapid-fire micro-impulses (`11/s`) acting like a controllable jet thruster across the ice.
  - **Railgun** (*pickup, 4 ammo*): `0.25s` charge glow followed by a massive `40`-impulse fling and an `80m` piercing hitscan beam (`+4°` FOV kick & heavy camera trauma).
- **Escalating Waves, Enemies & Hazards**:
  - **Chaser**: Fast pyramid rusher with contact damage & knockback.
  - **Sniper** (*Wave 2+*): Mid-range octahedron with a `0.9s` red telegraph laser and high-speed bolts.
  - **Bruiser** (*Wave 4+*): Heavy dark cube that shoves hard on contact and chain-explodes on death with `28ms` hit-stop.
  - **Proximity Mines**: `0.4s` blinking fuse, radial AoE impulse/damage, and `0.1s` staggered chain detonations.
- **Poki SDK Ready**: Typed `window.PokiSDK` wrapper (`src/sdk/poki.ts`) with automatic adblock/offline mock fallback, `commercialBreak()` pause/mute lifecycle handling, and `localStorage` persistence (`kickback.best`, `kickback.muted`).

---

## Controls

| Input | Action |
| --- | --- |
| **Mouse Move** | Aim crosshair (recoil arrow points opposite aim) |
| **Hold Left Click / Space** | Fire equipped weapon & propel opposite aim |
| **Touch & Hold** *(Mobile/Touch)* | Aim and fire toward touch point (propels away from touch) |
| **P** | Pause / Resume |
| **M** | Mute / Unmute synthesized audio |
| **R** | Instant restart (`0ms` pool reset & respawn) |

---

## Quick Start

```bash
npm i && npm run dev
```

To expose on all interfaces:

```bash
npm run dev -- --host 0.0.0.0
```

---

## Build, Preview & Subpath Verification

Type-check (`tsc --noEmit`) and bundle for production (`dist/` with relative `./` asset paths):

```bash
npm run build
```

Preview the production bundle locally:

```bash
npm run preview
```

Test subpath hosting compatibility (simulating `https://<user>.github.io/<repo>/`):

```bash
mkdir -p /tmp/subpath-test/kickback-arena && cp -r dist/* /tmp/subpath-test/kickback-arena/
npx serve /tmp/subpath-test
```

---

## Deployment

### GitHub Pages
1. Push to the `main` branch.
2. In your GitHub repository **Settings → Pages**, set **Build and deployment → Source** to **GitHub Actions**.
3. [`.github/workflows/deploy.yml`](./.github/workflows/deploy.yml) automatically runs `npm ci && npm run build` and deploys `dist/` via `actions/configure-pages`, `actions/upload-pages-artifact`, and `actions/deploy-pages`.
4. `vite.config.ts` uses `base: './'` so all bundled scripts and styles resolve cleanly from any repository subpath.

### Poki Portal
1. Verify the Poki SDK script URL in [`index.html`](./index.html) against the latest official Poki documentation.
2. Run `npm run build` and zip the contents of `dist/` (`index.html` at the archive root).
