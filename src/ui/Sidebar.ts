import { layerLabelZh, type LayerKey } from '../nav/direction.ts';
import { getLanguage, layerLabel, type Language } from './i18n.ts';
import {
    filterAndSortPlayableLevels,
    type FilterOptions,
    type LayerScope,
    type NavLevel,
    type NavSnapshot,
    type SortMode,
    type SpoilerMode,
    type StatusFilter,
} from '../nav/nav-model.ts';

export interface SidebarCallbacks {
    onSelectLevel: (level: NavLevel) => void;
    onFilterChange: () => void;
}

export class Sidebar {
    private root: HTMLElement;
    private callbacks: SidebarCallbacks;

    private summaryEl: HTMLElement;
    private searchInput: HTMLInputElement;
    private sortSelect: HTMLSelectElement;
    private statusBtns: NodeListOf<HTMLButtonElement>;
    private scopeBtns: NodeListOf<HTMLButtonElement>;
    private listEl: HTMLElement;

    private sortMode: SortMode = 'nearest';
    private statusFilter: StatusFilter = 'playable_all';
    private layerScope: LayerScope = 'all';
    private query = '';

    private lastSnapshot: NavSnapshot | null = null;
    private lastActiveLayer: LayerKey = 'ground';
    private lastSpoilerMode: SpoilerMode = 'strict';
    private selectedLevelIndex: number | null = null;
    private language: Language = getLanguage();

    constructor(root: HTMLElement, callbacks: SidebarCallbacks) {
        this.root = root;
        this.callbacks = callbacks;
        const en = this.language === 'en';

        this.root.innerHTML = `
            <div class="sidebar-header">
                <div class="sidebar-title-row">
                    <h2>${en ? 'Playable levels' : '当前可打关卡'}</h2>
                    <span class="sidebar-summary" id="sb-summary">加载中...</span>
                </div>
                <div class="sidebar-search-row">
                    <input type="search" id="sb-search" placeholder="${en ? 'Search area or level...' : '搜索中文区域名或关卡...'}" autocomplete="off" />
                    <select id="sb-sort" title="${en ? 'Sort order' : '排序方式'}">
                        <option value="nearest">${en ? 'Same layer first · direct distance' : '同层优先 · 直线距离'}</option>
                        <option value="area">${en ? 'Group by area' : '按区域分组'}</option>
                    </select>
                </div>
                <div class="sidebar-filter-row">
                    <div class="pill-group" role="group" aria-label="${en ? 'Status filter' : '状态筛选'}">
                        <button type="button" class="pill active" data-status="playable_all">${en ? 'All playable' : '全部可打'}</button>
                        <button type="button" class="pill" data-status="playable_new">${en ? 'New' : '新可打'}</button>
                        <button type="button" class="pill" data-status="playable_visited">${en ? 'Visited' : '进过未通'}</button>
                    </div>
                    <div class="pill-group" role="group" aria-label="${en ? 'Layer scope' : '层级范围'}">
                        <button type="button" class="pill active" data-scope="all">${en ? 'All layers' : '全部三层'}</button>
                        <button type="button" class="pill" data-scope="current">${en ? 'Current layer' : '仅当前层'}</button>
                    </div>
                </div>
            </div>
            <div class="sidebar-list" id="sb-list"></div>
        `;

        this.summaryEl = this.root.querySelector('#sb-summary')!;
        this.searchInput = this.root.querySelector('#sb-search')!;
        this.sortSelect = this.root.querySelector('#sb-sort')!;
        this.statusBtns = this.root.querySelectorAll('[data-status]');
        this.scopeBtns = this.root.querySelectorAll('[data-scope]');
        this.listEl = this.root.querySelector('#sb-list')!;

        this.bindEvents();
    }

    private bindEvents() {
        this.searchInput.addEventListener('input', () => {
            this.query = this.searchInput.value;
            this.renderList();
            this.callbacks.onFilterChange();
        });

        this.sortSelect.addEventListener('change', () => {
            this.sortMode = this.sortSelect.value as SortMode;
            this.renderList();
        });

        this.statusBtns.forEach((btn) => {
            btn.addEventListener('click', () => {
                this.statusFilter = btn.dataset.status as StatusFilter;
                this.statusBtns.forEach((b) => b.classList.toggle('active', b === btn));
                this.renderList();
            });
        });

        this.scopeBtns.forEach((btn) => {
            btn.addEventListener('click', () => {
                this.layerScope = btn.dataset.scope as LayerScope;
                this.scopeBtns.forEach((b) => b.classList.toggle('active', b === btn));
                this.renderList();
            });
        });
    }

    public update(
        snapshot: NavSnapshot,
        activeLayer: LayerKey,
        spoilerMode: SpoilerMode,
        selectedLevelIndex: number | null,
    ) {
        this.lastSnapshot = snapshot;
        this.lastActiveLayer = activeLayer;
        this.lastSpoilerMode = spoilerMode;
        this.selectedLevelIndex = selectedLevelIndex;

        this.renderList();
    }

    public clear(message: string) {
        this.lastSnapshot = null;
        this.selectedLevelIndex = null;
        this.summaryEl.textContent = '';
        this.listEl.innerHTML = '<div class="sidebar-empty"></div>';
        this.listEl.firstElementChild!.textContent = message;
    }

    public scrollToSelected() {
        if (this.selectedLevelIndex === null) return;
        const el = this.listEl.querySelector(`[data-level-index="${this.selectedLevelIndex}"]`);
        el?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    }

    private renderList() {
        if (!this.lastSnapshot) return;

        const opts: FilterOptions = {
            spoilerMode: this.lastSpoilerMode,
            statusFilter: this.statusFilter,
            layerScope: this.layerScope,
            activeLayer: this.lastActiveLayer,
            sortMode: this.sortMode,
            query: this.query,
        };

        const items = filterAndSortPlayableLevels(this.lastSnapshot.levels, opts);
        const { playableNew, playableVisited } = this.lastSnapshot.totals;
        const total = playableNew + playableVisited;
        this.summaryEl.innerHTML = items.length !== total
            ? (this.language === 'en' ? `Showing <strong>${items.length}</strong> / ${total}` : `筛选出 <strong>${items.length}</strong> / ${total} 关`)
            : (this.language === 'en'
                ? `Total <strong>${total}</strong> · <span class="c-new">new ${playableNew}</span> / <span class="c-visited">visited ${playableVisited}</span>`
                : `共 <strong>${total}</strong> 关 · <span class="c-new">新 ${playableNew}</span> / <span class="c-visited">未通 ${playableVisited}</span>`);

        if (items.length === 0) {
            const emptyMsg = this.language === 'en'
                ? (this.query.trim() !== ''
                    ? 'No matching discovered playable levels.'
                    : this.layerScope === 'current'
                      ? 'No playable levels match this layer. Try all layers or another tab.'
                      : 'No playable levels match the current filters.')
                :
                this.query.trim() !== ''
                    ? '没有匹配的已发现可打关卡。'
                    : this.layerScope === 'current'
                      ? '当前世界层暂无符合条件的可打关卡，可切换到「全部三层」或查看其他层。'
                      : '当前筛选下暂无可打关卡。';
            this.listEl.innerHTML = `<div class="sidebar-empty">${emptyMsg}</div>`;
            return;
        }

        const frag = document.createDocumentFragment();
        let currentGroupArea: string | null = null;

        for (const level of items) {
            if (this.sortMode === 'area' && level.areaName !== currentGroupArea) {
                currentGroupArea = level.areaName;
                const heading = document.createElement('div');
                heading.className = 'area-group-header';
                heading.textContent = currentGroupArea;
                frag.appendChild(heading);
            }

            const card = document.createElement('button');
            card.type = 'button';
            card.className = `level-card status-${level.status}`;
            if (level.index === this.selectedLevelIndex) card.classList.add('selected');
            card.dataset.levelIndex = String(level.index);

            const statusBadge =
                level.status === 'playable_new'
                    ? `<span class="card-badge badge-new">${this.language === 'en' ? 'New' : '新可打'}</span>`
                    : level.isPartial
                      ? `<span class="card-badge badge-visited">${this.language === 'en' ? 'Partial' : '部分完成'}</span>`
                      : `<span class="card-badge badge-visited">${this.language === 'en' ? 'Visited' : '进过未通'}</span>`;

            const layerTag = `<span class="card-layer layer-${level.layer}">${this.language === 'en' ? layerLabel(level.layer, this.language) : layerLabelZh(level.layer).replace('层', '')}</span>`;
            const currentPill =
                this.lastSnapshot.currentLevelIndex === level.index
                    ? `<span class="card-playing">${this.language === 'en' ? 'Playing' : '游玩中'}</span>`
                    : '';

            const rawSub =
                this.lastSpoilerMode === 'full'
                    ? `<span class="card-raw">${escapeHtml(level.rawName)}</span>`
                    : '';

            card.innerHTML = `
                <div class="card-top">
                    <span class="card-title">${escapeHtml(level.displayName)}</span>
                    ${currentPill}
                    ${statusBadge}
                </div>
                <div class="card-bottom">
                    <span class="card-direction">${escapeHtml(level.directionHint)}</span>
                    <span class="card-tags">${layerTag}${rawSub}</span>
                </div>
            `;

            card.addEventListener('click', () => {
                this.callbacks.onSelectLevel(level);
            });

            frag.appendChild(card);
        }

        this.listEl.replaceChildren(frag);
    }
}

function escapeHtml(text: string): string {
    return text
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;');
}
