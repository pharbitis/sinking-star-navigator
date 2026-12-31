import mapGroundUrl from '../engine/assets/map-ground.avif';
import mapSkyUrl from '../engine/assets/map-sky.avif';
import mapUnderworldUrl from '../engine/assets/map-underworld.avif';
import type { LayerKey } from '../nav/direction.ts';
import type { NavLevel, NavSnapshot, SpoilerMode } from '../nav/nav-model.ts';
import { getLanguage, translateHint } from './i18n.ts';

const LAYER_URLS: Record<LayerKey, string> = {
    ground: mapGroundUrl,
    sky: mapSkyUrl,
    underworld: mapUnderworldUrl,
};

const MARKER_ORDER: Record<NavLevel['status'], number> = {
    unknown: 0, locked: 0, solved: 1, playable_visited: 2, playable_new: 3,
};

export interface MapCanvasOptions {
    container: HTMLElement;
    onSelectLevel: (levelIndex: number | null) => void;
}

interface Camera {
    /** Map-space X coordinate centered in the viewport. */
    cx: number;
    /** Map-space Y coordinate centered in the viewport. */
    cy: number;
    /** Screen CSS pixels per 1 map grid unit. */
    scale: number;
}

export class MapCanvas {
    private container: HTMLElement;
    private canvas: HTMLCanvasElement;
    private ctx: CanvasRenderingContext2D;
    private tooltip: HTMLDivElement;
    private onSelectLevel: (levelIndex: number | null) => void;

    private images: Partial<Record<LayerKey, HTMLImageElement>> = {};
    private snapshot: NavSnapshot | null = null;
    private activeLayer: LayerKey = 'ground';
    private spoilerMode: SpoilerMode = 'strict';
    private selectedLevelIndex: number | null = null;
    private hoveredLevelIndex: number | null = null;
    private showSolved = true;
    private showTeleporters = true;
    private teleporterBurstStart = 0;

    private camera: Camera = { cx: 95, cy: 78, scale: 5 };
    private targetCamera: Camera | null = null;
    private hasInitialFit = false;

    private dragging = false;
    private dragMoved = false;
    private lastPointer = { x: 0, y: 0 };
    private rafId = 0;
    private resizeObserver: ResizeObserver;
    private viewport = { width: 0, height: 0 };
    private visibleLevels: NavLevel[] = [];

    constructor(options: MapCanvasOptions) {
        this.container = options.container;
        this.onSelectLevel = options.onSelectLevel;

        this.canvas = document.createElement('canvas');
        this.canvas.className = 'map-canvas';
        this.container.appendChild(this.canvas);

        const ctx = this.canvas.getContext('2d');
        if (!ctx) throw new Error('Unable to acquire 2D canvas context');
        this.ctx = ctx;

        this.tooltip = document.createElement('div');
        this.tooltip.className = 'map-tooltip hidden';
        this.container.appendChild(this.tooltip);

        this.loadImages();
        this.bindEvents();

        this.resizeObserver = new ResizeObserver(() => this.resize());
        this.resizeObserver.observe(this.container);
        this.resize();
        this.startLoop();
    }

    private loadImages() {
        (Object.keys(LAYER_URLS) as LayerKey[]).forEach((layer) => {
            const img = new Image();
            img.src = LAYER_URLS[layer];
            img.onload = () => {
                this.images[layer] = img;
            };
        });
    }

    private resize() {
        const rect = this.container.getBoundingClientRect();
        const dpr = Math.min(window.devicePixelRatio || 1, 2);
        const w = Math.max(1, Math.floor(rect.width));
        const h = Math.max(1, Math.floor(rect.height));
        this.viewport = { width: w, height: h };
        this.canvas.width = Math.floor(w * dpr);
        this.canvas.height = Math.floor(h * dpr);
        this.canvas.style.width = `${w}px`;
        this.canvas.style.height = `${h}px`;
        this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

        if (!this.hasInitialFit && this.snapshot && w > 50 && h > 50) {
            this.hasInitialFit = true;
            this.fitToMap(false);
        }
    }

    public setData(
        snapshot: NavSnapshot,
        activeLayer: LayerKey,
        spoilerMode: SpoilerMode,
        selectedLevelIndex: number | null,
    ) {
        const firstLoad = this.snapshot === null;
        const needsRefresh = this.snapshot !== snapshot || this.activeLayer !== activeLayer || this.spoilerMode !== spoilerMode;
        if (this.spoilerMode !== spoilerMode || this.activeLayer !== activeLayer) this.targetCamera = null;
        this.snapshot = snapshot;
        this.activeLayer = activeLayer;
        this.spoilerMode = spoilerMode;
        this.selectedLevelIndex = selectedLevelIndex;
        if (needsRefresh) this.refreshVisibleLevels();

        if (firstLoad) {
            this.hasInitialFit = true;
            if (snapshot.hero && snapshot.hero.layer === activeLayer) {
                this.camera = {
                    cx: snapshot.hero.mapPos[0],
                    cy: snapshot.hero.mapPos[1],
                    scale: this.computeIdealScale(1.6),
                };
            } else {
                this.fitToMap(false);
            }
        }
    }

    public clear() {
        this.snapshot = null;
        this.selectedLevelIndex = null;
        this.targetCamera = null;
        this.refreshVisibleLevels();
        this.ctx.clearRect(0, 0, this.viewport.width, this.viewport.height);
    }

    public setShowSolved(show: boolean) {
        this.showSolved = show;
        this.refreshVisibleLevels();
    }

    public setShowTeleporters(show: boolean) {
        const turningOn = show && !this.showTeleporters;
        this.showTeleporters = show;
        if (turningOn) {
            this.teleporterBurstStart = performance.now();
        }
    }

    public focusOnHero(animate = true) {
        if (!this.snapshot?.hero) return;
        const [x, y] = this.snapshot.hero.mapPos;
        const targetScale = Math.max(this.camera.scale, this.computeIdealScale(1.8));
        this.moveCamera(x, y, targetScale, animate);
    }

    public focusOnLevel(level: NavLevel, animate = true) {
        const [x, y] = level.mapPos;
        const targetScale = Math.max(this.camera.scale, this.computeIdealScale(2.1));
        this.moveCamera(x, y, targetScale, animate);
    }

    public fitToMap(animate = true) {
        if (!this.snapshot) return;
        const [mw, mh] = this.snapshot.mapSize;
        this.moveCamera(mw / 2, mh / 2, this.computeIdealScale(0.95), animate);
    }

    private computeIdealScale(multiplier: number): number {
        const [mw, mh] = this.snapshot?.mapSize ?? [190, 156];
        const base = Math.min(this.viewport.width / mw, this.viewport.height / mh) || 4;
        return Math.max(0.1, Math.min(28, base * multiplier));
    }

    private moveCamera(cx: number, cy: number, scale: number, animate: boolean) {
        if (!animate) {
            this.camera = { cx, cy, scale };
            this.targetCamera = null;
        } else {
            this.targetCamera = { cx, cy, scale };
        }
    }

    private mapToScreen(mx: number, my: number): [number, number] {
        const sx = (mx - this.camera.cx) * this.camera.scale + this.viewport.width / 2;
        const sy = (my - this.camera.cy) * this.camera.scale + this.viewport.height / 2;
        return [sx, sy];
    }

    private screenToMap(sx: number, sy: number): [number, number] {
        const mx = (sx - this.viewport.width / 2) / this.camera.scale + this.camera.cx;
        const my = (sy - this.viewport.height / 2) / this.camera.scale + this.camera.cy;
        return [mx, my];
    }

    private bindEvents() {
        this.canvas.addEventListener('pointerdown', (e) => {
            if (e.button !== 0) return;
            this.dragging = true;
            this.dragMoved = false;
            this.targetCamera = null;
            this.lastPointer = { x: e.clientX, y: e.clientY };
            this.canvas.setPointerCapture(e.pointerId);
            this.canvas.classList.add('grabbing');
        });

        this.canvas.addEventListener('pointermove', (e) => {
            const rect = this.canvas.getBoundingClientRect();
            const sx = e.clientX - rect.left;
            const sy = e.clientY - rect.top;

            if (this.dragging) {
                const dx = e.clientX - this.lastPointer.x;
                const dy = e.clientY - this.lastPointer.y;
                if (Math.abs(dx) > 2 || Math.abs(dy) > 2) this.dragMoved = true;
                this.camera.cx -= dx / this.camera.scale;
                this.camera.cy -= dy / this.camera.scale;
                this.lastPointer = { x: e.clientX, y: e.clientY };
                this.hideTooltip();
                return;
            }

            const hit = this.hitTestLevel(sx, sy);
            this.hoveredLevelIndex = hit ? hit.index : null;
            this.canvas.style.cursor = hit ? 'pointer' : 'grab';
            if (hit) {
                this.showTooltip(hit, sx, sy);
            } else {
                this.hideTooltip();
            }
        });

        const endDrag = (e: PointerEvent) => {
            if (!this.dragging) return;
            this.dragging = false;
            this.canvas.classList.remove('grabbing');
            try {
                this.canvas.releasePointerCapture(e.pointerId);
            } catch {}

            if (!this.dragMoved) {
                const rect = this.canvas.getBoundingClientRect();
                const hit = this.hitTestLevel(e.clientX - rect.left, e.clientY - rect.top);
                this.onSelectLevel(hit ? hit.index : null);
            }
        };

        this.canvas.addEventListener('pointerup', endDrag);
        this.canvas.addEventListener('pointercancel', endDrag);
        this.canvas.addEventListener('pointerleave', () => {
            this.hoveredLevelIndex = null;
            this.hideTooltip();
        });

        this.canvas.addEventListener(
            'wheel',
            (e) => {
                e.preventDefault();
                this.targetCamera = null;
                const rect = this.canvas.getBoundingClientRect();
                const sx = e.clientX - rect.left;
                const sy = e.clientY - rect.top;
                const [beforeX, beforeY] = this.screenToMap(sx, sy);

                const zoomFactor = e.deltaY < 0 ? 1.18 : 1 / 1.18;
                const minScale = Math.min(1.8, this.computeIdealScale(0.95));
                const nextScale = Math.max(minScale, Math.min(34, this.camera.scale * zoomFactor));
                this.camera.scale = nextScale;

                // Keep cursor-anchored map coordinate fixed
                this.camera.cx = beforeX - (sx - rect.width / 2) / nextScale;
                this.camera.cy = beforeY - (sy - rect.height / 2) / nextScale;
            },
            { passive: false },
        );
    }

    private refreshVisibleLevels() {
        this.hideTooltip();
        this.hoveredLevelIndex = null;
        this.visibleLevels = (this.snapshot?.levels ?? [])
            .filter((level) => level.layer === this.activeLayer && level.visibleOnMap &&
                (this.showSolved || level.status !== 'solved'))
            .sort((a, b) => MARKER_ORDER[a.status] - MARKER_ORDER[b.status]);
    }

    private hitTestLevel(sx: number, sy: number): NavLevel | null {
        let best: NavLevel | null = null;
        let bestDist = 14; // hit radius in CSS pixels

        // Prefer playable levels over solved/locked when overlapping
        for (const level of this.visibleLevels) {
            const [lx, ly] = this.mapToScreen(level.mapPos[0], level.mapPos[1]);
            const d = Math.hypot(lx - sx, ly - sy);
            const priorityBias =
                level.status === 'playable_new' || level.status === 'playable_visited' ? -3 : 0;
            if (d < 14 && d + priorityBias < bestDist) {
                bestDist = d + priorityBias;
                best = level;
            }
        }
        return best;
    }

    private showTooltip(level: NavLevel, sx: number, sy: number) {
        const en = getLanguage() === 'en';
        const badgeText =
            level.status === 'playable_new'
                ? (en ? 'New' : '新可打')
                : level.status === 'playable_visited'
                  ? level.isPartial
                      ? (en ? 'Partial' : '部分完成')
                      : (en ? 'Visited' : '进过未通')
                  : level.status === 'solved'
                    ? (en ? 'Cleared' : '已通关')
                    : level.status === 'unknown' ? (en ? 'Reachability unknown' : '可达性未知') : (en ? 'Locked' : '未解锁');

        const extraId =
            this.spoilerMode === 'full' || level.status === 'solved'
                ? `<div class="tt-raw">${escapeHtml(level.rawName)}</div>`
                : '';

        this.tooltip.innerHTML = `
            <div class="tt-head">
                <span class="tt-badge status-${level.status}">${badgeText}</span>
                <span class="tt-title">${escapeHtml(level.displayName)}</span>
            </div>
            <div class="tt-meta">${escapeHtml(translateHint(level.directionHint))}</div>
            ${extraId}
        `;
        this.tooltip.classList.remove('hidden');

        const rect = this.container.getBoundingClientRect();
        const ttRect = this.tooltip.getBoundingClientRect();
        let left = sx + 14;
        let top = sy - ttRect.height - 12;
        if (left + ttRect.width > rect.width - 10) left = sx - ttRect.width - 14;
        if (top < 10) top = sy + 16;
        this.tooltip.style.left = `${Math.max(8, left)}px`;
        this.tooltip.style.top = `${Math.max(8, top)}px`;
    }

    private hideTooltip() {
        this.tooltip.classList.add('hidden');
    }

    private startLoop() {
        const frame = (now: number) => {
            this.stepCamera();
            this.render(now);
            this.rafId = requestAnimationFrame(frame);
        };
        this.rafId = requestAnimationFrame(frame);
    }

    private stepCamera() {
        if (!this.targetCamera) return;
        const t = 0.16;
        this.camera.cx += (this.targetCamera.cx - this.camera.cx) * t;
        this.camera.cy += (this.targetCamera.cy - this.camera.cy) * t;
        this.camera.scale += (this.targetCamera.scale - this.camera.scale) * t;

        if (
            Math.abs(this.targetCamera.cx - this.camera.cx) < 0.05 &&
            Math.abs(this.targetCamera.cy - this.camera.cy) < 0.05 &&
            Math.abs(this.targetCamera.scale - this.camera.scale) < 0.02
        ) {
            this.camera = { ...this.targetCamera };
            this.targetCamera = null;
        }
    }

    private render(now: number) {
        const ctx = this.ctx;
        const { width: w, height: h } = this.viewport;

        ctx.clearRect(0, 0, w, h);
        ctx.fillStyle = '#070b13';
        ctx.fillRect(0, 0, w, h);

        if (!this.snapshot) return;

        const [mw, mh] = this.snapshot.mapSize;
        const [ox, oy] = this.mapToScreen(0, 0);
        const mapScreenW = mw * this.camera.scale;
        const mapScreenH = mh * this.camera.scale;

        // 1. Base map terrain image
        const img = this.images[this.activeLayer];
        ctx.save();
        const concealTerrain = this.spoilerMode === 'strict' && !this.snapshot.hasHistory;
        if (!concealTerrain && img && img.complete && img.naturalWidth > 0) {
            ctx.imageSmoothingEnabled = true;
            ctx.imageSmoothingQuality = 'high';
            ctx.drawImage(img, ox, oy, mapScreenW, mapScreenH);
        } else {
            ctx.fillStyle = '#111827';
            ctx.fillRect(ox, oy, mapScreenW, mapScreenH);
        }

        // Subtle boundary frame for torus map edges
        ctx.strokeStyle = 'rgba(148, 163, 184, 0.28)';
        ctx.lineWidth = 1;
        ctx.strokeRect(ox, oy, mapScreenW, mapScreenH);

        // 2. Fog-of-war mask (strict mode only)
        if (this.spoilerMode === 'strict') {
            this.drawFog(ctx, ox, oy, mw, mh);
        }
        ctx.restore();

        // 3. Active teleporter landmarks (animated astral beacons)
        if (this.showTeleporters) {
            const burstElapsed = now - this.teleporterBurstStart;
            const burstProgress =
                this.teleporterBurstStart > 0 && burstElapsed >= 0 && burstElapsed < 1100
                    ? burstElapsed / 1100
                    : null;

            for (const pad of this.snapshot.teleporters) {
                if (pad.layer !== this.activeLayer || !pad.active) continue;
                if (this.spoilerMode === 'strict' && pad.fogged) continue;
                const [px, py] = this.mapToScreen(pad.mapPos[0], pad.mapPos[1]);
                if (px < -32 || py < -32 || px > w + 32 || py > h + 32) continue;
                this.drawTeleporterMarker(ctx, px, py, now, pad.index, burstProgress);
            }
        }

        // 4. Shortest torus guide line from hero to selected level
        const selected =
            this.selectedLevelIndex !== null ? this.snapshot.levels[this.selectedLevelIndex] : null;
        if (
            selected &&
            selected.visibleOnMap &&
            (this.showSolved || selected.status !== 'solved') &&
            selected.layer === this.activeLayer &&
            this.snapshot.hero &&
            selected.relative
        ) {
            this.drawGuideLine(ctx, this.snapshot.hero.mapPos, selected.mapPos, selected.relative.dx, selected.relative.dy, mw, mh, now);
        }

        // 5. Level markers (layered: locked -> solved -> visited -> new -> selected)
        const pulse = 0.5 + 0.5 * Math.sin(now / 360);
        for (const level of this.visibleLevels) {
            const [lx, ly] = this.mapToScreen(level.mapPos[0], level.mapPos[1]);
            if (lx < -24 || ly < -24 || lx > w + 24 || ly > h + 24) continue;
            const isSelected = level.index === this.selectedLevelIndex;
            const isHovered = level.index === this.hoveredLevelIndex;
            this.drawLevelMarker(ctx, lx, ly, level, isSelected, isHovered, pulse);
        }

        // 6. Hero current location marker (drawn on top)
        if (this.snapshot.hero && this.snapshot.hero.layer === this.activeLayer) {
            const [hx, hy] = this.mapToScreen(this.snapshot.hero.mapPos[0], this.snapshot.hero.mapPos[1]);
            this.drawHeroMarker(ctx, hx, hy, this.snapshot.hero.areaName, pulse);
        }

        // 7. Compass rose in top-right corner of map
        this.drawCompassRose(ctx, w - 36, 40);
    }

    private drawTeleporterMarker(
        ctx: CanvasRenderingContext2D,
        x: number,
        y: number,
        now: number,
        padIndex: number,
        burstProgress: number | null,
    ) {
        const scaleBoost = Math.max(0.9, Math.min(1.35, this.camera.scale / 7));
        const breathe = 0.5 + 0.5 * Math.sin(now / 420 + (padIndex % 5) * 0.7);
        const ripple = ((now / 1600) + (padIndex % 7) * 0.14) % 1;
        const coreR = 5.2 * scaleBoost;

        ctx.save();
        ctx.translate(x, y);

        // 1. Soft radial glow backdrop for strong terrain contrast
        const auraR = (12 + breathe * 3.5) * scaleBoost;
        const grad = ctx.createRadialGradient(0, 0, 1, 0, 0, auraR);
        grad.addColorStop(0, `rgba(192, 132, 252, ${0.52 + breathe * 0.16})`);
        grad.addColorStop(0.55, `rgba(168, 85, 247, ${0.22 + breathe * 0.08})`);
        grad.addColorStop(1, 'rgba(168, 85, 247, 0)');
        ctx.fillStyle = grad;
        ctx.beginPath();
        ctx.arc(0, 0, auraR, 0, Math.PI * 2);
        ctx.fill();

        // 2. Continuous expanding diamond ripple ring
        const rippleSize = coreR + ripple * 11.5 * scaleBoost;
        const rippleAlpha = (1 - ripple) * 0.82;
        ctx.save();
        ctx.rotate(Math.PI / 4);
        ctx.strokeStyle = `rgba(216, 180, 254, ${rippleAlpha.toFixed(3)})`;
        ctx.lineWidth = 1.6;
        ctx.strokeRect(-rippleSize * 0.75, -rippleSize * 0.75, rippleSize * 1.5, rippleSize * 1.5);
        ctx.restore();

        // 3. Extra bright sonar burst when user toggles teleporters ON
        if (burstProgress !== null) {
            const ease = 1 - Math.pow(1 - burstProgress, 3);
            const burstR = coreR + ease * 24 * scaleBoost;
            const burstAlpha = (1 - burstProgress) * 0.95;
            ctx.beginPath();
            ctx.arc(0, 0, burstR, 0, Math.PI * 2);
            ctx.strokeStyle = `rgba(243, 232, 255, ${burstAlpha.toFixed(3)})`;
            ctx.lineWidth = 2.4;
            ctx.stroke();
        }

        // 4. Crisp 4-point astral star with dark contrast rim + bright white core
        const outer = (coreR + 1.4) * (0.94 + breathe * 0.12);
        const inner = outer * 0.42;
        ctx.beginPath();
        for (let i = 0; i < 8; i++) {
            const r = i % 2 === 0 ? outer : inner;
            const angle = (i * Math.PI) / 4;
            const px = Math.cos(angle) * r;
            const py = Math.sin(angle) * r;
            if (i === 0) ctx.moveTo(px, py);
            else ctx.lineTo(px, py);
        }
        ctx.closePath();

        ctx.lineWidth = 3.2;
        ctx.strokeStyle = 'rgba(24, 10, 48, 0.85)';
        ctx.stroke();

        ctx.fillStyle = '#a855f7';
        ctx.fill();
        ctx.lineWidth = 1.4;
        ctx.strokeStyle = '#f3e8ff';
        ctx.stroke();

        // Gleaming center dot
        ctx.beginPath();
        ctx.arc(0, 0, 1.8 * scaleBoost, 0, Math.PI * 2);
        ctx.fillStyle = '#ffffff';
        ctx.fill();

        ctx.restore();
    }

    private drawFog(
        ctx: CanvasRenderingContext2D,
        ox: number,
        oy: number,
        mw: number,
        mh: number,
    ) {
        if (!this.snapshot) return;
        const rects = this.snapshot.fogRectsByLayer[this.activeLayer];
        if (!rects.length) return;

        const [cornerX, cornerY] = this.snapshot.mapCorner;
        const scale = this.camera.scale;

        ctx.save();
        // Clip strictly inside the map frame
        ctx.beginPath();
        ctx.rect(ox, oy, mw * scale, mh * scale);
        ctx.clip();

        ctx.fillStyle = '#070b14';
        for (const [wx, wy, rw, rh] of rects) {
            const baseLeft = wx - cornerX;
            const baseTop = mh - (wy + rh - cornerY);
            for (let ky = -1; ky <= 1; ky++) {
                for (let kx = -1; kx <= 1; kx++) {
                    const mx = baseLeft + kx * mw;
                    const my = baseTop + ky * mh;
                    if (mx + rw <= 0 || mx >= mw || my + rh <= 0 || my >= mh) continue;
                    // Slight 0.6px bleed prevents hairline gaps between adjacent fog screens
                    ctx.fillRect(ox + mx * scale - 0.3, oy + my * scale - 0.3, rw * scale + 0.6, rh * scale + 0.6);
                }
            }
        }
        ctx.restore();
    }

    private drawGuideLine(
        ctx: CanvasRenderingContext2D,
        heroMap: [number, number],
        targetMap: [number, number],
        dxWorld: number,
        dyWorld: number,
        mw: number,
        mh: number,
        now: number,
    ) {
        // World +Y is North = negative map Y
        const mdx = dxWorld;
        const mdy = -dyWorld;

        const [hx, hy] = this.mapToScreen(heroMap[0], heroMap[1]);
        const endMapX = heroMap[0] + mdx;
        const endMapY = heroMap[1] + mdy;
        const [ex, ey] = this.mapToScreen(endMapX, endMapY);

        const wrapped =
            endMapX < 0 || endMapX > mw || endMapY < 0 || endMapY > mh;

        ctx.save();
        ctx.strokeStyle = 'rgba(251, 191, 36, 0.9)';
        ctx.lineWidth = 2.2;
        ctx.setLineDash([7, 5]);
        ctx.lineDashOffset = -(now / 45) % 12;

        // Primary segment from hero
        ctx.beginPath();
        ctx.moveTo(hx, hy);
        ctx.lineTo(ex, ey);
        ctx.stroke();

        // If shortest route wraps around torus boundary, also draw incoming ray into target
        if (wrapped) {
            const [tx, ty] = this.mapToScreen(targetMap[0], targetMap[1]);
            const [startTx, startTy] = this.mapToScreen(targetMap[0] - mdx, targetMap[1] - mdy);
            ctx.beginPath();
            ctx.moveTo(startTx, startTy);
            ctx.lineTo(tx, ty);
            ctx.stroke();
        }
        ctx.restore();
    }

    private drawLevelMarker(
        ctx: CanvasRenderingContext2D,
        x: number,
        y: number,
        level: NavLevel,
        isSelected: boolean,
        isHovered: boolean,
        pulse: number,
    ) {
        const scaleBoost = Math.max(0.85, Math.min(1.4, this.camera.scale / 7));

        if (level.status === 'playable_new') {
            const r = (level.isTower ? 7.2 : 5.8) * scaleBoost;
            // Pulsing beacon ring
            ctx.beginPath();
            ctx.arc(x, y, r + 3 + pulse * 5, 0, Math.PI * 2);
            ctx.strokeStyle = `rgba(245, 158, 11, ${0.55 - pulse * 0.42})`;
            ctx.lineWidth = 2;
            ctx.stroke();

            ctx.beginPath();
            ctx.arc(x, y, r, 0, Math.PI * 2);
            ctx.fillStyle = '#f59e0b';
            ctx.fill();
            ctx.lineWidth = isSelected || isHovered ? 2.5 : 1.5;
            ctx.strokeStyle = isSelected ? '#ffffff' : '#fef3c7';
            ctx.stroke();
        } else if (level.status === 'playable_visited') {
            const r = (level.isTower ? 7.0 : 5.6) * scaleBoost;
            ctx.beginPath();
            ctx.arc(x, y, r + 2.5 + pulse * 3.5, 0, Math.PI * 2);
            ctx.strokeStyle = `rgba(56, 189, 248, ${0.48 - pulse * 0.35})`;
            ctx.lineWidth = 1.8;
            ctx.stroke();

            ctx.beginPath();
            ctx.arc(x, y, r, 0, Math.PI * 2);
            ctx.fillStyle = '#0284c7';
            ctx.fill();
            ctx.lineWidth = isSelected || isHovered ? 2.5 : 1.8;
            ctx.strokeStyle = isSelected ? '#ffffff' : '#7dd3fc';
            ctx.stroke();

            // Inner ring to distinguish visited from untouched new
            ctx.beginPath();
            ctx.arc(x, y, r * 0.4, 0, Math.PI * 2);
            ctx.fillStyle = '#e0f2fe';
            ctx.fill();
        } else if (level.status === 'solved') {
            const r = 3.2 * scaleBoost;
            ctx.beginPath();
            ctx.arc(x, y, r, 0, Math.PI * 2);
            ctx.fillStyle = 'rgba(52, 211, 153, 0.58)';
            ctx.fill();
            if (isSelected || isHovered) {
                ctx.lineWidth = 1.8;
                ctx.strokeStyle = '#ffffff';
                ctx.stroke();
            }
        } else {
            const r = 2.8 * scaleBoost;
            ctx.beginPath();
            ctx.arc(x, y, r, 0, Math.PI * 2);
            ctx.fillStyle = 'rgba(148, 163, 184, 0.45)';
            ctx.fill();
            if (isSelected || isHovered) {
                ctx.lineWidth = 1.5;
                ctx.strokeStyle = '#e2e8f0';
                ctx.stroke();
            }
        }

        if (isSelected) {
            ctx.beginPath();
            ctx.arc(x, y, 13 * scaleBoost, 0, Math.PI * 2);
            ctx.strokeStyle = '#ffffff';
            ctx.lineWidth = 2;
            ctx.stroke();
        }
    }

    private drawHeroMarker(
        ctx: CanvasRenderingContext2D,
        x: number,
        y: number,
        areaName: string,
        pulse: number,
    ) {
        // Outer luminous aura
        ctx.beginPath();
        ctx.arc(x, y, 11 + pulse * 7, 0, Math.PI * 2);
        ctx.strokeStyle = `rgba(96, 165, 250, ${0.72 - pulse * 0.5})`;
        ctx.lineWidth = 2.4;
        ctx.stroke();

        // Crisp bullseye
        ctx.beginPath();
        ctx.arc(x, y, 6.8, 0, Math.PI * 2);
        ctx.fillStyle = '#2563eb';
        ctx.fill();
        ctx.lineWidth = 2.4;
        ctx.strokeStyle = '#ffffff';
        ctx.stroke();

        ctx.beginPath();
        ctx.arc(x, y, 2.5, 0, Math.PI * 2);
        ctx.fillStyle = '#ffffff';
        ctx.fill();

        // Floating pill label
        const label = `你在这里 · ${areaName}`;
        ctx.font = '600 12px "Microsoft YaHei", "PingFang SC", system-ui, sans-serif';
        const tw = ctx.measureText(label).width;
        const padX = 8;
        const boxW = tw + padX * 2;
        const boxH = 22;
        const bx = x - boxW / 2;
        const by = y - 34;

        ctx.fillStyle = 'rgba(15, 23, 42, 0.92)';
        ctx.strokeStyle = 'rgba(96, 165, 250, 0.85)';
        ctx.lineWidth = 1;
        roundRect(ctx, bx, by, boxW, boxH, 6);
        ctx.fill();
        ctx.stroke();

        ctx.fillStyle = '#e0f2fe';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(label, x, by + boxH / 2 + 0.5);
    }

    private drawCompassRose(ctx: CanvasRenderingContext2D, cx: number, cy: number) {
        ctx.save();
        ctx.beginPath();
        ctx.arc(cx, cy, 20, 0, Math.PI * 2);
        ctx.fillStyle = 'rgba(15, 23, 42, 0.78)';
        ctx.fill();
        ctx.strokeStyle = 'rgba(148, 163, 184, 0.35)';
        ctx.lineWidth = 1;
        ctx.stroke();

        // North pointer triangle
        ctx.beginPath();
        ctx.moveTo(cx, cy - 13);
        ctx.lineTo(cx - 4, cy - 3);
        ctx.lineTo(cx + 4, cy - 3);
        ctx.closePath();
        ctx.fillStyle = '#f59e0b';
        ctx.fill();

        ctx.fillStyle = '#e2e8f0';
        ctx.font = '700 10px "Microsoft YaHei", system-ui, sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText('北', cx, cy + 7);
        ctx.restore();
    }

    public destroy() {
        cancelAnimationFrame(this.rafId);
        this.resizeObserver.disconnect();
    }
}

function roundRect(
    ctx: CanvasRenderingContext2D,
    x: number,
    y: number,
    w: number,
    h: number,
    r: number,
) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.lineTo(x + w - r, y);
    ctx.quadraticCurveTo(x + w, y, x + w, y + r);
    ctx.lineTo(x + w, y + h - r);
    ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
    ctx.lineTo(x + r, y + h);
    ctx.quadraticCurveTo(x, y + h, x, y + h - r);
    ctx.lineTo(x, y + r);
    ctx.quadraticCurveTo(x, y, x + r, y);
    ctx.closePath();
}

function escapeHtml(text: string): string {
    return text
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;');
}
