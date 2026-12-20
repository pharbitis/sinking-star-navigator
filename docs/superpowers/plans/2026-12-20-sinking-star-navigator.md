# 《沉星之序》可打关卡实时定位导航器 Implementation Plan

> **For agentic workers:** Execute task-by-task following TDD where applicable, verifying each milestone before committing.

**Goal:** Build a local Chinese web application that automatically watches the local *Order of the Sinking Star* save directory, parses live progress/fog/reachability via the MIT-licensed engine core, and renders a spoiler-free 3-layer interactive map with player location, compass direction/distance, and playable level navigation.

**Architecture:** Three cleanly separated layers: (1) Offline game-data extraction (`scripts/`) reading local `levels.package` and `s-cn.localization` into `data/*.json`; (2) Read-only Node HTTP + SSE local watcher server (`server/`) exposing `/api/saves`, `/api/saves/:slot/status`, `/api/saves/:slot/history`, and `/api/events`; (3) Vite + TypeScript browser app with vendored MIT engine (`src/engine/`), bespoke navigation domain model (`src/nav/`), and focused dark-mode map & sidebar UI (`src/ui/`).

**Tech Stack:** Node.js 26 (native TS strip for scripts & server), Vite 6, TypeScript 5, Vitest, HTML5 Canvas + DOM UI.

---

## File Structure

- `package.json`, `tsconfig.json`, `vite.config.ts`, `.gitignore`, `THIRD_PARTY_NOTICES.md` — Project setup, Vite config with `schemaForPage` plugin & dev proxy/middleware to local save watcher, npm scripts (`data`, `dev`, `build`, `start`, `test`).
- `scripts/` + `data/schema.json` — Vendored MIT extraction pipeline from `xPaw/order-of-the-sinking-cost`, with `scripts/build-areas.ts` updated to prioritize `s-cn.localization` (falling back to `en.localization`).
- `src/engine/` — Vendored MIT read-only save parser, fog calculator, walkability & progress model (`data.ts`, `fog.ts`, `history-file.ts`, `status-file.ts`, `save.ts`, `reader.ts`, `blob.ts`, `files.ts`, `schema-types.ts`, `shared.ts`, `types.ts`, `util.ts`, `walk-data.ts`, `world-data.ts`, `level-cells.ts`, `walk/`, `model/`, `assets/map-*.avif`).
- `server/saves-service.ts` — Pure testable save-folder scanner, safe binary reader with retry, and debounced directory watcher.
- `server/index.ts` — Standalone Node HTTP server serving `/api/*` + SSE `/api/events` + static `dist/` in production, plus middleware factory for Vite dev mode.
- `src/nav/direction.ts` — Torus-wrapped `(dx, dy)` computation, Euclidean grid distance, 8-way Chinese compass bearing, cross-layer handling.
- `src/nav/nav-model.ts` — Pure domain transformer from engine `ProgressModel` + `History` → `NavSnapshot` (player position/area/active level, playable/solved/locked levels, 3-tier spoiler filter, layer counts, sorting & search).
- `src/api/client.ts` — Browser client for `/api/saves`, `/api/saves/:slot/{status,history}`, and auto-reconnecting SSE `/api/events` with resilient error retention.
- `src/ui/MapCanvas.ts` — Interactive 3-layer HTML5 Canvas map with pan/zoom, fog mask overlay, shortest torus guide line, player pulse ring, playable/visited/solved/teleporter markers, and hit-testing.
- `src/ui/Sidebar.ts` — Right-hand playable-level navigator with summary counts, sorting (`离我最近` / `按区域分组`), status & layer filters, Chinese search, and clickable level cards.
- `src/ui/App.ts`, `src/main.ts`, `src/styles.css`, `index.html` — Top status bar, state orchestration, keyboard shortcuts, and sleek dark theme.
- `start.bat` — One-click Windows launcher that starts the server and opens the browser.
- `tests/direction.test.ts`, `tests/nav-model.test.ts`, `tests/saves-service.test.ts` — Vitest unit tests.

---

### Task 1: Bootstrap Project & Vendor MIT Engine + Game Data Extraction

**Files:**
- Create: `package.json`, `tsconfig.json`, `vite.config.ts`, `.gitignore`, `THIRD_PARTY_NOTICES.md`
- Create: `data/schema.json`, `scripts/*`, `src/engine/*`, `src/engine/assets/map-*.avif`

- [ ] **Step 1: Initialize `package.json`, `tsconfig.json`, `.gitignore`, and `THIRD_PARTY_NOTICES.md`**
  Install `vite`, `typescript`, `vitest`, `@types/node`.
- [ ] **Step 2: Fetch MIT engine core, `data/schema.json`, `scripts/`, and 3 map AVIF assets from `xPaw/order-of-the-sinking-cost`**
  Use a clean temporary shallow clone outside the project (in scratch dir) to copy only the needed MIT engine modules into `src/engine/`, `scripts/`, `data/schema.json`, and `src/engine/assets/`.
- [ ] **Step 3: Adapt `scripts/build-areas.ts` for official Simplified Chinese (`s-cn.localization`)**
  Load `s-cn.localization` first and fall back to `en.localization` for any missing key so every area has official Simplified Chinese names.
- [ ] **Step 4: Run `npm run data` against local Steam install**
  Verify `data/progress.json`, `data/walk.json`, `data/level-cells.json`, and Chinese area names in `data/level_areas.json`.
- [ ] **Step 5: Commit bootstrapped engine & scripts (excluding generated large `data/*.json` via `.gitignore` except `schema.json`)**

---

### Task 2: Local Read-Only Save Watcher Service (`server/`)

**Files:**
- Create: `server/saves-service.ts`
- Create: `server/index.ts`
- Test: `tests/saves-service.test.ts`

- [ ] **Step 1: Write failing tests in `tests/saves-service.test.ts`**
  Cover:
  - Scanning a temp saves directory with multiple slots (`默认`, `slot2`), sorting newest-first, ignoring folders without `Status.sokoban_status`, reporting `hasHistory`.
  - Safe path traversal prevention (rejecting `../`, `\`, unknown slots).
  - Reading binary status/history buffers and returning `null` when `overworld.history` is missing.
  - Debounced watcher emitting `save-changed` once after rapid back-to-back writes.
- [ ] **Step 2: Run `npx vitest run tests/saves-service.test.ts` and verify failure**
- [ ] **Step 3: Implement `server/saves-service.ts` and `server/index.ts`**
  - Export `resolveSavesDir()`, `listSaveSlots(dir)`, `readSaveFile(dir, slot, fileName)` (with retry on EBUSY/0-byte truncation), and `createSaveWatcher(dir, onChange)` (300ms debounce).
  - Export `createApiMiddleware(savesDir)` usable by both Vite dev server and standalone Node HTTP production server (serving `dist/` + `/api/*` + SSE `/api/events`).
- [ ] **Step 4: Run `npx vitest run tests/saves-service.test.ts` and verify PASS**
- [ ] **Step 5: Commit `server/` and tests**

---

### Task 3: Torus Direction & Distance Calculator (`src/nav/direction.ts`)

**Files:**
- Create: `src/nav/direction.ts`
- Test: `tests/direction.test.ts`

- [ ] **Step 1: Write failing tests in `tests/direction.test.ts`**
  Cover:
  - Direct non-wrapped displacements for all 8 compass bearings (`正东`, `东北`, `正北`, `西北`, `正西`, `西南`, `正南`, `东南`).
  - Nearby threshold (`distance <= 3` → `就在附近`).
  - Torus wrapping on `190 × 156` grid (e.g. hero at `x = 160`, target at `x = -20` wraps to `dx = +10`, bearing `正东`, distance `10`).
  - Formatting helper for same-layer vs cross-layer labels (e.g. `东北方 · 约 24 格` vs `天空层 · 西北方 约 18 格`).
- [ ] **Step 2: Run `npx vitest run tests/direction.test.ts` and verify failure**
- [ ] **Step 3: Implement `src/nav/direction.ts`**
  Export `computeRelativeDirection(from, to, mapSize)`, `bearingLabel(dx, dy, distance)`, `formatDirectionHint(rel, sameLayer, targetLayer)`.
- [ ] **Step 4: Run `npx vitest run tests/direction.test.ts` and verify PASS**
- [ ] **Step 5: Commit `src/nav/direction.ts` and tests**

---

### Task 4: Navigation Domain Model & Spoiler Filter (`src/nav/nav-model.ts`)

**Files:**
- Create: `src/nav/nav-model.ts`
- Test: `tests/nav-model.test.ts`

- [ ] **Step 1: Write failing tests in `tests/nav-model.test.ts`**
  Cover:
  - Mapping engine `LevelState` (`unlocked`, `visited`, `partial`, `solved`, `blocked`, `locked`) into `NavLevelStatus` (`playable_new`, `playable_visited`, `solved`, `locked`).
  - Spoiler modes:
    - `strict`: hides fogged levels and fogged area names from both map markers and sidebar search/filter.
    - `map_revealed`: keeps fog off visually while still hiding `locked` levels.
    - `full`: shows all levels including `locked`.
  - Sorting by nearest (same-layer prioritized over cross-layer) and grouping by Chinese area name.
  - Layer badge counts (`ground`, `sky`, `underworld` playable totals).
  - Fallback when `hero` is null (missing `overworld.history`).
- [ ] **Step 2: Run `npx vitest run tests/nav-model.test.ts` and verify failure**
- [ ] **Step 3: Implement `src/nav/nav-model.ts`**
  Export `buildNavSnapshot(status, history, spoilerMode)` and pure helpers `classifyLevelStatus(...)`, `filterAndSortNavLevels(...)`, `layerLabelZh(layer)`.
- [ ] **Step 4: Run `npx vitest run tests/nav-model.test.ts` and verify PASS**
- [ ] **Step 5: Commit `src/nav/nav-model.ts` and tests**

---

### Task 5: Live API Client & Interactive Map + Sidebar UI (`src/api/`, `src/ui/`)

**Files:**
- Create: `src/api/client.ts`
- Create: `src/ui/MapCanvas.ts`
- Create: `src/ui/Sidebar.ts`
- Create: `src/ui/App.ts`
- Create: `src/main.ts`, `src/styles.css`, `index.html`, `start.bat`

- [ ] **Step 1: Implement `src/api/client.ts`**
  Fetch slots, download binary `Status.sokoban_status` & `overworld.history`, subscribe to SSE `/api/events` with reconnect + automatic refresh.
- [ ] **Step 2: Implement `src/ui/MapCanvas.ts`**
  - Load `map-ground.avif`, `map-sky.avif`, `map-underworld.avif` offscreen and render onto DPR-aware HTML5 Canvas.
  - Smooth pan & cursor-anchored wheel zoom, `focusOn(mapX, mapY, zoom?)`, `resetView()`.
  - Fog-of-war mask rendering in `strict` mode using engine `fog` bitgrid (dark mist over unvisited cells, crisp revealed terrain for explored cells).
  - Render active teleporters (subtle diamond), solved levels (toggleable small muted dots), playable visited levels (cyan ring), playable new levels (amber/gold pulsing beacon), player current position (bright blue-white pulsing locator + area tag), and selected target dashed torus guide line with directional arrow.
  - Canvas pointer hit-testing for hover tooltips and click-to-select.
- [ ] **Step 3: Implement `src/ui/Sidebar.ts` and `src/ui/App.ts`**
  - Top bar: save slot dropdown, live SSE green badge + last sync time + manual refresh, 3-layer tabs (`地面` / `天空` / `地下`) with playable count badges, hero current position & active level pill, 3-mode spoiler toggle (`防剧透` / `看底图` / `全显示`).
  - Right sidebar: playable summary (`新可打` / `进过未通`), sort (`离我最近` / `按区域分组`), status filter (`全部可打` / `仅新可打` / `仅进过未通`), layer scope (`全部三层` / `仅当前层`), Chinese search input, clickable level list cards that switch layer & smoothly fly map to target.
- [ ] **Step 4: Wire `src/main.ts`, `src/styles.css`, `index.html`, and `start.bat`**
- [ ] **Step 5: Run `npx tsc --noEmit` and `npm run build` and verify clean build**
- [ ] **Step 6: Commit UI & launcher**

---

### Task 6: End-to-End Verification Against Local Real Save

- [ ] **Step 1: Run full unit test suite (`npm test`) and verify all pass**
- [ ] **Step 2: Start local server (`npm start` / production preview) and test live API against `C:\Users\Alyui\Saved Games\Order of the Sinking Star\默认`**
  Verify `/api/saves`, `/api/saves/%E9%BB%98%E8%AE%A4/status`, `/api/saves/%E9%BB%98%E8%AE%A4/history`, and computed navigation summary (hero coordinates, Chinese area name, playable counts per layer, sample nearest playable levels with bearings).
- [ ] **Step 3: Launch built app in browser / verify zero console errors, visual map + fog + markers + Chinese sidebar + live SSE connection**
- [ ] **Step 4: Clean up any temporary scratch files and confirm `git status` is clean**
