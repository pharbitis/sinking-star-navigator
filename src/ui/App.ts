import {
    fetchSaveFiles,
    fetchSaveSlots,
    subscribeSaveEvents,
    type SaveSlotInfo,
} from '../api/client.ts';
import { parseHistory } from '../engine/history-file.ts';
import { parseStatus } from '../engine/status-file.ts';
import type { History } from '../engine/history-file.ts';
import type { Status } from '../engine/status-file.ts';
import { layerLabelZh, type LayerKey } from '../nav/direction.ts';
import {
    buildNavSnapshot,
    type NavLevel,
    type NavSnapshot,
    type SpoilerMode,
} from '../nav/nav-model.ts';
import { MapCanvas } from './MapCanvas.ts';
import { Sidebar } from './Sidebar.ts';
import { getLanguage, toggleLanguage, type Language } from './i18n.ts';

export class App {
    private root: HTMLElement;
    private mapCanvas!: MapCanvas;
    private sidebar!: Sidebar;

    private slotSelect!: HTMLSelectElement;
    private syncDot!: HTMLElement;
    private syncText!: HTMLElement;
    private refreshBtn!: HTMLButtonElement;
    private heroPill!: HTMLElement;
    private bannerEl!: HTMLElement;
    private toastEl!: HTMLElement;
    private layerTabs!: NodeListOf<HTMLButtonElement>;
    private spoilerBtns!: NodeListOf<HTMLButtonElement>;
    private btnFocusHero!: HTMLButtonElement;
    private btnFitMap!: HTMLButtonElement;
    private btnToggleSolved!: HTMLButtonElement;
    private btnTogglePads!: HTMLButtonElement;
    private btnLanguage!: HTMLButtonElement;

    private slots: SaveSlotInfo[] = [];
    private activeSlot: string | null = null;
    private activeLayer: LayerKey = 'ground';
    private spoilerMode: SpoilerMode = 'strict';
    private selectedLevelIndex: number | null = null;
    private showSolved = true;
    private showTeleporters = true;
    private language: Language = getLanguage();

    private lastStatus: Status | null = null;
    private lastHistory: History | null = null;
    private snapshot: NavSnapshot | null = null;

    private unsubscribeEvents: (() => void) | null = null;
    private retryTimer: ReturnType<typeof setTimeout> | null = null;
    private toastTimer: ReturnType<typeof setTimeout> | null = null;
    private loadGeneration = 0;
    private slotListGeneration = 0;
    private reloadPending = false;
    private destroyed = false;

    constructor(root: HTMLElement) {
        this.root = root;
        this.renderShell();
        this.bindControls();
        this.initialize();
    }

    private renderShell() {
        const en = this.language === 'en';
        this.root.innerHTML = `
            <header class="topbar">
                <div class="topbar-left">
                    <div class="brand">
                        <span class="brand-star">✦</span>
                        <span class="brand-name">${en ? 'Sinking Star · Level Navigator' : '沉星之序 · 关卡定位器'}</span>
                    </div>
                    <div class="save-picker">
                        <select id="slot-select" aria-label="${en ? 'Select save slot' : '选择存档槽位'}"></select>
                        <button type="button" id="btn-refresh" class="icon-btn" title="${en ? 'Reload save data' : '立即重新读取存档'}">↻</button>
                    </div>
                    <div class="sync-indicator" id="sync-indicator">
                        <span class="sync-dot" id="sync-dot"></span>
                        <span class="sync-text" id="sync-text">${en ? 'Connecting to local saves...' : '连接本地存档...'}</span>
                    </div>
                </div>

                <div class="topbar-center">
                    <div class="layer-tabs" role="tablist" aria-label="${en ? 'World layers' : '世界层'}">
                        <button type="button" class="layer-tab active" data-layer="ground">
                            <span>${en ? 'Ground' : '地面'}</span>
                            <span class="tab-badge" data-badge="ground">0</span>
                        </button>
                        <button type="button" class="layer-tab" data-layer="sky">
                            <span>${en ? 'Sky' : '天空'}</span>
                            <span class="tab-badge" data-badge="sky">0</span>
                        </button>
                        <button type="button" class="layer-tab" data-layer="underworld">
                            <span>${en ? 'Underworld' : '地下'}</span>
                            <span class="tab-badge" data-badge="underworld">0</span>
                        </button>
                    </div>
                </div>

                <div class="topbar-right">
                    <div class="hero-pill" id="hero-pill">${en ? 'Locating...' : '定位中...'}</div>
                    <div class="spoiler-switch" role="group" aria-label="${en ? 'Spoiler display mode' : '剧透显示模式'}">
                        <button type="button" class="spoiler-btn active" data-spoiler="strict" title="${en ? 'Respect save fog and hide unexplored areas' : '默认：遵循存档迷雾，隐藏未探索区域与未发现关卡'}">${en ? 'Spoiler safe' : '防剧透'}</button>
                        <button type="button" class="spoiler-btn" data-spoiler="map_revealed" title="${en ? 'Show terrain while keeping locked levels hidden' : '去掉底图迷雾方便看地形，仍隐藏未解锁关卡'}">${en ? 'Reveal terrain' : '看底图'}</button>
                        <button type="button" class="spoiler-btn" data-spoiler="full" title="${en ? 'Show all levels and internal names' : '显示全部关卡位置与内部名称'}">${en ? 'Show all' : '全显示'}</button>
                        <button type="button" id="btn-language" class="spoiler-btn" title="${en ? '切换到中文' : 'Switch to English'}">${en ? '中文' : 'EN'}</button>
                    </div>
                </div>
            </header>

            <div class="banner hidden" id="status-banner"></div>

            <main class="workspace">
                <section class="map-pane" id="map-pane">
                    <div class="map-controls">
                        <button type="button" id="btn-focus-hero" class="map-btn" title="${en ? 'Focus on your current position' : '定位到角色当前位置'}">◎ ${en ? 'Focus on me' : '回到我这里'}</button>
                        <button type="button" id="btn-fit-map" class="map-btn" title="${en ? 'Fit the whole map' : '查看整张大地图'}">⊞ ${en ? 'Fit map' : '全图'}</button>
                        <button type="button" id="btn-toggle-solved" class="map-btn active" title="${en ? 'Show or hide cleared levels' : '显示或隐藏已通关关卡点'}">✓ ${en ? 'Cleared' : '已通关'}</button>
                        <button type="button" id="btn-toggle-pads" class="map-btn active" title="${en ? 'Show or hide active teleport pads' : '显示或隐藏已激活传送点'}">✦ ${en ? 'Teleporters' : '传送点'}</button>
                    </div>
                    <div class="map-legend">
                        <span class="legend-item"><i class="dot dot-hero"></i>${en ? 'Current position' : '当前位置'}</span>
                        <span class="legend-item"><i class="dot dot-new"></i>${en ? 'Newly playable' : '新可打'}</span>
                        <span class="legend-item"><i class="dot dot-visited"></i>${en ? 'Visited, uncleared' : '进过未通'}</span>
                        <span class="legend-item"><i class="dot dot-solved"></i>${en ? 'Cleared' : '已通关'}</span>
                        <span class="legend-item"><i class="dot dot-pad"></i>${en ? 'Teleporter' : '传送点'}</span>
                    </div>
                </section>
                <aside class="sidebar" id="sidebar-pane"></aside>
            </main>

            <div class="toast hidden" id="toast"></div>
        `;

        this.slotSelect = this.root.querySelector('#slot-select')!;
        this.syncDot = this.root.querySelector('#sync-dot')!;
        this.syncText = this.root.querySelector('#sync-text')!;
        this.refreshBtn = this.root.querySelector('#btn-refresh')!;
        this.heroPill = this.root.querySelector('#hero-pill')!;
        this.bannerEl = this.root.querySelector('#status-banner')!;
        this.toastEl = this.root.querySelector('#toast')!;
        this.layerTabs = this.root.querySelectorAll('.layer-tab');
        this.spoilerBtns = this.root.querySelectorAll('.spoiler-btn');
        this.btnFocusHero = this.root.querySelector('#btn-focus-hero')!;
        this.btnFitMap = this.root.querySelector('#btn-fit-map')!;
        this.btnToggleSolved = this.root.querySelector('#btn-toggle-solved')!;
        this.btnTogglePads = this.root.querySelector('#btn-toggle-pads')!;
        this.btnLanguage = this.root.querySelector('#btn-language')!;

        const mapPane = this.root.querySelector<HTMLElement>('#map-pane')!;
        const sidebarPane = this.root.querySelector<HTMLElement>('#sidebar-pane')!;

        this.mapCanvas = new MapCanvas({
            container: mapPane,
            onSelectLevel: (idx) => {
                this.selectedLevelIndex = idx;
                this.syncViews();
                if (idx !== null) this.sidebar.scrollToSelected();
            },
        });

        this.sidebar = new Sidebar(sidebarPane, {
            onSelectLevel: (level) => this.handleSelectLevelFromSidebar(level),
            onFilterChange: () => {},
        });
    }

    private bindControls() {
        this.slotSelect.addEventListener('change', () => {
            const slot = this.slotSelect.value;
            if (slot && slot !== this.activeSlot) {
                ++this.slotListGeneration;
                this.switchSlot(slot);
                void this.loadSlot(slot, true);
            }
        });

        this.refreshBtn.addEventListener('click', () => {
            void this.refreshSlotList(true);
        });

        this.layerTabs.forEach((tab) => {
            tab.addEventListener('click', () => {
                const layer = tab.dataset.layer as LayerKey;
                this.setActiveLayer(layer);
            });
        });

        this.spoilerBtns.forEach((btn) => {
            btn.addEventListener('click', () => {
                const mode = btn.dataset.spoiler as SpoilerMode;
                if (mode === this.spoilerMode) return;
                this.spoilerMode = mode;
                this.spoilerBtns.forEach((b) => b.classList.toggle('active', b === btn));
                this.rebuildSnapshot();
            });
        });

        this.btnFocusHero.addEventListener('click', () => {
            if (!this.snapshot?.hero) {
                this.showToast(this.language === 'en' ? 'The save has no overworld position for the hero.' : '当前存档缺少角色大地图位置');
                return;
            }
            if (this.snapshot.hero.layer !== this.activeLayer) {
                this.setActiveLayer(this.snapshot.hero.layer);
            }
            this.mapCanvas.focusOnHero(true);
        });

        this.btnFitMap.addEventListener('click', () => {
            this.mapCanvas.fitToMap(true);
        });

        this.btnToggleSolved.addEventListener('click', () => {
            this.showSolved = !this.showSolved;
            this.btnToggleSolved.classList.toggle('active', this.showSolved);
            this.mapCanvas.setShowSolved(this.showSolved);
        });

        this.btnTogglePads.addEventListener('click', () => {
            this.showTeleporters = !this.showTeleporters;
            this.btnTogglePads.classList.toggle('active', this.showTeleporters);
            this.mapCanvas.setShowTeleporters(this.showTeleporters);
        });

        this.btnLanguage.addEventListener('click', () => {
            toggleLanguage();
            window.location.reload();
        });
    }

    private initialize() {
        this.unsubscribeEvents = subscribeSaveEvents({
            onDisconnected: () => {
                this.setSyncState('warn', this.language === 'en' ? 'Watcher disconnected, reconnecting...' : '监听断开，重连中...');
            },
            onSaveChanged: (slot) => {
                // Removing a status file may produce a file event without a directory event.
                void this.refreshSlotList(slot === this.activeSlot, true);
            },
            onSlotsChanged: (forceReload = false) => {
                void this.refreshSlotList(forceReload);
            },
        });
        void this.refreshSlotList(true);
    }

    private switchSlot(slot: string | null) {
        ++this.loadGeneration;
        this.reloadPending = false;
        if (this.retryTimer) clearTimeout(this.retryTimer);
        this.retryTimer = null;
        this.activeSlot = slot;
        this.lastStatus = null;
        this.lastHistory = null;
        this.snapshot = null;
        this.selectedLevelIndex = null;
        this.mapCanvas.clear();
        this.sidebar.clear(slot ? (this.language === 'en' ? 'Reading save…' : '读取存档中…') : (this.language === 'en' ? 'No usable save found.' : '未找到可用存档。'));
        this.heroPill.textContent = slot ? (this.language === 'en' ? 'Locating…' : '定位中…') : (this.language === 'en' ? 'No save' : '暂无存档');
        this.layerTabs.forEach((tab) => {
            const badge = tab.querySelector<HTMLElement>('[data-badge]');
            if (badge) {
                badge.textContent = '0';
                badge.classList.remove('has-items');
            }
        });
        this.hideBanner();
        this.toastEl.classList.add('hidden');
    }

    private async refreshSlotList(autoLoad: boolean, fromWatchEvent = false) {
        if (this.destroyed) return;
        // Overlapping directory events may supersede an in-flight refresh requested by a reconnect.
        this.reloadPending ||= autoLoad;
        const listGeneration = ++this.slotListGeneration;
        try {
            const resp = await fetchSaveSlots();
            if (listGeneration !== this.slotListGeneration) return;
            this.slots = resp.slots;

            if (!resp.exists || resp.slots.length === 0) {
                this.slotSelect.innerHTML = `<option value="">${this.language === 'en' ? 'No save found' : '未找到存档'}</option>`;
                this.switchSlot(null);
                this.showBanner(
                    `未在目录 <code>${escapeHtml(resp.savesDir)}</code> 中检测到《沉星之序》存档（需包含 Status.sokoban_status）。若存档位于其他路径，请通过环境变量 <code>SOKO_SAVES</code> 指定后重启。`,
                );
                this.setSyncState('warn', this.language === 'en' ? 'No save detected' : '未检测到存档');
                return;
            }

            const previousSlot = this.activeSlot;
            const currentValid = this.activeSlot && this.slots.some((s) => s.id === this.activeSlot);
            const selectedSlot = currentValid ? this.activeSlot! : this.slots[0].id;
            if (selectedSlot !== previousSlot) this.switchSlot(selectedSlot);

            this.slotSelect.innerHTML = this.slots
                .map(
                    (s) =>
                        `<option value="${escapeHtml(s.id)}" ${s.id === selectedSlot ? 'selected' : ''}>${this.language === 'en' ? 'Save: ' : '存档：'}${escapeHtml(s.name)}</option>`,
                )
                .join('');

            if (this.reloadPending || !this.snapshot) {
                this.reloadPending = false;
                await this.loadSlot(selectedSlot, !this.snapshot, fromWatchEvent && selectedSlot === previousSlot);
            }
        } catch (err) {
            if (listGeneration !== this.slotListGeneration) return;
            this.setSyncState('error', this.language === 'en' ? 'Cannot connect to local service' : '无法连接本地服务');
            this.showToast(err instanceof Error ? err.message : (this.language === 'en' ? 'Failed to read save directory' : '读取存档目录失败'));
        }
    }

    private async loadSlot(
        slot: string,
        isInitialOrSwitch: boolean,
        fromWatchEvent = false,
        attempt = 0,
    ) {
        if (this.destroyed || slot !== this.activeSlot) return;
        const requestGeneration = ++this.loadGeneration;
        if (this.retryTimer) {
            clearTimeout(this.retryTimer);
            this.retryTimer = null;
        }
        this.setSyncState('syncing', this.language === 'en' ? 'Syncing save...' : '正在同步存档...');

        try {
            const payload = await fetchSaveFiles(slot);
            if (requestGeneration !== this.loadGeneration || slot !== this.activeSlot) return;
            const parsedStatus = parseStatus(payload.statusBytes);
            let parsedHistory: History | null = null;
            let historyError: string | null = null;
            if (payload.historyBytes) {
                try {
                    const history = parseHistory(payload.historyBytes);
                    if (history.error) historyError = history.error;
                    else parsedHistory = history;
                } catch (err) {
                    historyError = err instanceof Error ? err.message : '历史数据格式无效';
                }
            }

            const prevPlayable = this.snapshot
                ? this.snapshot.totals.playableNew + this.snapshot.totals.playableVisited
                : null;

            this.lastStatus = parsedStatus;
            this.lastHistory = parsedHistory;

            this.rebuildSnapshot(isInitialOrSwitch);
            if (historyError) {
                this.setSyncState('warn', this.language === 'en' ? 'History is incomplete' : '历史读取不完整');
                this.showBanner(
                    `overworld.history 读取不完整（${escapeHtml(historyError)}）。仅统计已进入的关卡，请在保存完成后刷新。`,
                );
            } else if (!parsedHistory) {
                this.setSyncState('warn', this.language === 'en' ? 'Map history is missing' : '缺少地图历史');
                this.showBanner('缺少 overworld.history，暂无法定位角色或判断新关卡是否可达。仅统计已进入的关卡。');
            } else {
                this.setSyncState('live', this.formatSyncTime(payload.fetchedAt));
                this.hideBanner();
            }

            if (fromWatchEvent && this.snapshot && parsedHistory) {
                const nextPlayable = this.snapshot.totals.playableNew + this.snapshot.totals.playableVisited;
                if (prevPlayable !== null && nextPlayable !== prevPlayable) {
                    const diff = nextPlayable - prevPlayable;
                    this.showToast(
                        diff > 0
                            ? `存档已更新：新发现 ${diff} 个可打关卡`
                            : `存档已更新：剩余 ${nextPlayable} 个可打关卡`,
                    );
                } else {
                    this.showToast(this.language === 'en' ? 'Save synced automatically' : '存档已自动同步');
                }
            }
        } catch (err) {
            if (requestGeneration !== this.loadGeneration || slot !== this.activeSlot) return;
            console.warn('Save sync transient error:', err);
            if (attempt < 3) {
                this.setSyncState('warn', `同步重试中（${attempt + 1}/3）...`);
                this.showToast('存档正在写入，1 秒后自动重试同步...');
                this.retryTimer = setTimeout(() => {
                    this.retryTimer = null;
                    if (this.activeSlot === slot && requestGeneration === this.loadGeneration) {
                        void this.loadSlot(slot, isInitialOrSwitch, false, attempt + 1);
                    }
                }, 1000);
            } else {
                this.setSyncState('error', this.language === 'en' ? 'Failed to read save' : '存档读取失败');
                if (!this.snapshot) this.sidebar.clear(this.language === 'en' ? 'Failed to read save. Refresh and try again.' : '存档读取失败，请刷新重试。');
                this.showToast(err instanceof Error ? err.message : (this.language === 'en' ? 'Failed to read save. Try again later.' : '读取存档失败，请稍后手动重试'));
            }
        }
    }

    private rebuildSnapshot(autoSwitchHeroLayer = false) {
        if (!this.lastStatus) return;

        const nextSnapshot = buildNavSnapshot(this.lastStatus, this.lastHistory, this.spoilerMode);
        this.snapshot = nextSnapshot;

        if (
            this.selectedLevelIndex !== null &&
            (!nextSnapshot.levels[this.selectedLevelIndex] ||
                (this.spoilerMode !== 'full' && !nextSnapshot.levels[this.selectedLevelIndex].visibleOnMap))
        ) {
            this.selectedLevelIndex = null;
        }

        if (autoSwitchHeroLayer && nextSnapshot.hero) {
            this.activeLayer = nextSnapshot.hero.layer;
        }

        // Update layer tab active state & playable counts
        this.layerTabs.forEach((tab) => {
            const layer = tab.dataset.layer as LayerKey;
            tab.classList.toggle('active', layer === this.activeLayer);
            const badge = tab.querySelector<HTMLElement>(`[data-badge="${layer}"]`);
            if (badge) {
                const count = nextSnapshot.playableCountsByLayer[layer];
                badge.textContent = String(count);
                badge.classList.toggle('has-items', count > 0);
            }
        });

        // Update hero pill
        if (nextSnapshot.hero) {
            const layerShort = layerLabelZh(nextSnapshot.hero.layer).replace('层', '');
            const playing = nextSnapshot.currentLevelName
                ? ` · 游玩中：${escapeHtml(nextSnapshot.currentLevelName)}`
                : '';
            this.heroPill.innerHTML = `<span class="hero-dot"></span>${layerShort} · <strong>${escapeHtml(nextSnapshot.hero.areaName)}</strong>${playing} <span class="solved-mini">（已通 ${nextSnapshot.totals.solved}）</span>`;
        } else {
            this.heroPill.innerHTML = `已通关 <strong>${nextSnapshot.totals.solved}</strong> 关`;
        }

        this.syncViews();
    }

    private setActiveLayer(layer: LayerKey) {
        this.activeLayer = layer;
        this.layerTabs.forEach((tab) => {
            tab.classList.toggle('active', tab.dataset.layer === layer);
        });
        this.syncViews();
    }

    private handleSelectLevelFromSidebar(level: NavLevel) {
        this.selectedLevelIndex = level.index;
        if (level.layer !== this.activeLayer) {
            this.setActiveLayer(level.layer);
        } else {
            this.syncViews();
        }
        this.mapCanvas.focusOnLevel(level, true);
    }

    private syncViews() {
        if (!this.snapshot) return;
        this.mapCanvas.setData(this.snapshot, this.activeLayer, this.spoilerMode, this.selectedLevelIndex);
        this.sidebar.update(this.snapshot, this.activeLayer, this.spoilerMode, this.selectedLevelIndex);
    }

    private setSyncState(mode: 'live' | 'syncing' | 'warn' | 'error', text: string) {
        this.syncDot.className = `sync-dot state-${mode}`;
        this.syncText.textContent = text;
    }

    private formatSyncTime(ts: number): string {
        const d = new Date(ts);
        const hh = String(d.getHours()).padStart(2, '0');
        const mm = String(d.getMinutes()).padStart(2, '0');
        const ss = String(d.getSeconds()).padStart(2, '0');
        return `实时监听中 · ${hh}:${mm}:${ss}`;
    }

    private showBanner(html: string) {
        this.bannerEl.innerHTML = html;
        this.bannerEl.classList.remove('hidden');
    }

    private hideBanner() {
        this.bannerEl.classList.add('hidden');
    }

    private showToast(text: string) {
        this.toastEl.textContent = text;
        this.toastEl.classList.remove('hidden');
        if (this.toastTimer) clearTimeout(this.toastTimer);
        this.toastTimer = setTimeout(() => {
            this.toastEl.classList.add('hidden');
        }, 2600);
    }

    public destroy() {
        this.destroyed = true;
        ++this.loadGeneration;
        ++this.slotListGeneration;
        this.unsubscribeEvents?.();
        if (this.retryTimer) clearTimeout(this.retryTimer);
        if (this.toastTimer) clearTimeout(this.toastTimer);
        this.mapCanvas.destroy();
    }
}

function escapeHtml(text: string): string {
    return text
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;');
}
