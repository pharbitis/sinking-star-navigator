import { PROG } from '../engine/data.ts';
import { fogFromHistory, NO_FOG, type FogRect } from '../engine/fog.ts';
import type { History } from '../engine/history-file.ts';
import { mapXY } from '../engine/map/torus.ts';
import { activePins, areaName as engineAreaName, heroAreaAt, levelAreaOf } from '../engine/model/areas.ts';
import { FOG_LAYER_KEYS, mapLayerOf } from '../engine/model/layers.ts';
import { computeProgress } from '../engine/model/progress.ts';
import { isEntered, type LevelState } from '../engine/model/unlocking.ts';
import type { Status } from '../engine/status-file.ts';
import {
    computeRelativeDirection,
    formatDirectionHint,
    type LayerKey,
    type RelativeDirection,
} from './direction.ts';

export type NavLevelStatus = 'playable_new' | 'playable_visited' | 'solved' | 'locked';
export type SpoilerMode = 'strict' | 'map_revealed' | 'full';
export type SortMode = 'nearest' | 'area';
export type StatusFilter = 'playable_all' | 'playable_new' | 'playable_visited';
export type LayerScope = 'all' | 'current';

export interface NavLevel {
    index: number;
    id: string;
    displayName: string;
    rawName: string;
    areaName: string;
    areaRevealed: boolean;
    layer: LayerKey;
    worldPos: [number, number, number];
    mapPos: [number, number];
    status: NavLevelStatus;
    isPartial: boolean;
    isTower: boolean;
    fogged: boolean;
    visibleOnMap: boolean;
    relative: RelativeDirection | null;
    sameLayerAsHero: boolean;
    directionHint: string;
}

export interface NavTeleporter {
    index: number;
    layer: LayerKey;
    mapPos: [number, number];
    active: boolean;
    fogged: boolean;
}

export interface NavHero {
    worldPos: [number, number, number];
    mapPos: [number, number];
    layer: LayerKey;
    areaName: string;
    inFastTravelRoom: boolean;
}

export interface NavSnapshot {
    hasHistory: boolean;
    hero: NavHero | null;
    currentLevelName: string | null;
    currentLevelIndex: number | null;
    mapSize: [number, number];
    mapCorner: [number, number];
    levels: NavLevel[];
    teleporters: NavTeleporter[];
    fogRectsByLayer: Record<LayerKey, FogRect[]>;
    playableCountsByLayer: Record<LayerKey, number>;
    totals: {
        playableNew: number;
        playableVisited: number;
        solved: number;
        locked: number;
    };
}

export interface FilterOptions {
    spoilerMode: SpoilerMode;
    statusFilter: StatusFilter;
    layerScope: LayerScope;
    activeLayer: LayerKey;
    sortMode: SortMode;
    query: string;
}

export function classifyLevelStatus(state: LevelState): NavLevelStatus {
    if (state === 'unlocked') return 'playable_new';
    if (state === 'visited' || state === 'partial') return 'playable_visited';
    if (state === 'solved') return 'solved';
    return 'locked';
}

export function isLevelVisibleOnMap(
    status: NavLevelStatus,
    fogged: boolean,
    spoilerMode: SpoilerMode,
): boolean {
    if (spoilerMode === 'full') return true;
    if (status === 'locked') return false;
    if (spoilerMode === 'map_revealed') return true;
    // strict mode: solved levels are always visible; other levels must be uncovered by fog
    return status === 'solved' || !fogged;
}

function normalizeLayer(key: string): LayerKey {
    if (key === 'sky' || key === 'underworld') return key;
    return 'ground';
}

/**
 * Maps a game ground-layer index (0=ground, 1=underworld, 2=sky) to an overworld LayerKey.
 * Returns null for fast-travel map rooms (layers 3, 4, 5 at z >= 75.157).
 */
export function resolveOverworldLayer(layerIndex: number): LayerKey | null {
    const key = FOG_LAYER_KEYS[layerIndex];
    if (key === 'ground' || key === 'sky' || key === 'underworld') return key;
    return null;
}

function resolveHeroLayer(z: number): { layer: LayerKey; inFastTravelRoom: boolean } {
    const layers = PROG.map.layers;
    // Fast travel map rooms sit above sky z >= 75.157
    const skyLayer = layers.find((l) => l.key === 'sky');
    if (skyLayer && z >= skyLayer.z[1]) {
        return { layer: 'ground', inFastTravelRoom: true };
    }
    return { layer: normalizeLayer(mapLayerOf(z)), inFastTravelRoom: false };
}

export function buildNavSnapshot(
    status: Status,
    history: History | null,
    spoilerMode: SpoilerMode,
): NavSnapshot {
    const progress = computeProgress(status, history);
    const fogData = fogFromHistory(history);
    const fog = fogData ?? NO_FOG;
    const hideFog = spoilerMode === 'strict';

    const mapSize: [number, number] = [PROG.map.size[0], PROG.map.size[1]];
    const mapCorner: [number, number] = [PROG.map.corner[0], PROG.map.corner[1]];

    const areas = PROG.areas || [];
    const pinsOn = activePins(history);
    const allPins = new Set(areas.map((a) => a.pin));
    const effectivePins = hideFog ? pinsOn : allPins;

    // Determine currently active puzzle level if player saved inside a puzzle
    const currentIdx =
        status.currentLevel && status.currentLevel !== 'overworld'
            ? PROG.levels.findIndex((l) => l.n === status.currentLevel)
            : -1;
    const currentLevelIndex = currentIdx >= 0 ? currentIdx : null;

    // Hero position from overworld.history
    let hero: NavHero | null = null;
    if (history?.hero) {
        const [hx, hy, hz] = history.hero;
        const { layer, inFastTravelRoom } = resolveHeroLayer(hz);
        const heroAreaIdx = heroAreaAt([hx, hy, hz], effectivePins);
        const heroAreaName =
            heroAreaIdx !== null && areas[heroAreaIdx]
                ? engineAreaName(areas[heroAreaIdx])
                : inFastTravelRoom
                  ? '传送大厅'
                  : '大地图荒野';
        hero = {
            worldPos: [hx, hy, hz],
            mapPos: mapXY(hx, hy),
            layer,
            areaName: heroAreaName,
            inFastTravelRoom,
        };
    }

    // Pre-assign stable per-area numbering so unsolved levels have readable Chinese names without leaking raw filenames
    const areaCounters = new Map<string, number>();

    const playableCountsByLayer: Record<LayerKey, number> = {
        ground: 0,
        sky: 0,
        underworld: 0,
    };
    const totals = {
        playableNew: 0,
        playableVisited: 0,
        solved: 0,
        locked: 0,
    };

    const levels: NavLevel[] = PROG.levels.map((level, index) => {
        const state = progress.state[index];
        const navStatus = classifyLevelStatus(state);
        const layer = normalizeLayer(mapLayerOf(level.p[2]));
        const isCurrent = index === currentLevelIndex;

        // Fogged check (matching engine spoiler semantics)
        let fogged = false;
        if (!isCurrent && navStatus !== 'solved') {
            if (fogData) {
                fogged = fog.levelHidden(level.n, level.p);
            } else {
                fogged = !isEntered(state);
            }
        }

        // Area resolution respecting spoiler mode
        const exactAreaIdx = levelAreaOf(level, effectivePins);
        let resolvedAreaName = '未命名区域';
        let areaRevealed = false;

        if (exactAreaIdx !== null && areas[exactAreaIdx]) {
            resolvedAreaName = engineAreaName(areas[exactAreaIdx]);
            areaRevealed = true;
        } else if (level.area !== undefined && areas[level.area]) {
            const area = areas[level.area];
            const canShowFallback = !hideFog || pinsOn.has(area.pin);
            if (canShowFallback) {
                const baseName = engineAreaName(area);
                resolvedAreaName = level.areaNear ? `邻近 · ${baseName}` : baseName;
                areaRevealed = true;
            } else {
                resolvedAreaName = '未探索区域';
            }
        }

        const countKey = `${layer}:${resolvedAreaName}`;
        const seq = (areaCounters.get(countKey) ?? 0) + 1;
        areaCounters.set(countKey, seq);

        const prefix = level.tower ? '塔关 · ' : '';
        const displayName = `${prefix}${resolvedAreaName} #${seq}`;

        const visibleOnMap = isLevelVisibleOnMap(navStatus, fogged, spoilerMode);

        // Count playable levels visible under current spoiler mode
        const isPlayable = navStatus === 'playable_new' || navStatus === 'playable_visited';
        const countedVisible = !hideFog || !fogged;
        if (countedVisible) {
            if (navStatus === 'playable_new') {
                totals.playableNew++;
                playableCountsByLayer[layer]++;
            } else if (navStatus === 'playable_visited') {
                totals.playableVisited++;
                playableCountsByLayer[layer]++;
            } else if (navStatus === 'solved') {
                totals.solved++;
            } else {
                totals.locked++;
            }
        } else if (navStatus === 'solved') {
            totals.solved++;
        } else if (!isPlayable) {
            totals.locked++;
        }

        const relative = hero
            ? computeRelativeDirection([hero.worldPos[0], hero.worldPos[1]], [level.p[0], level.p[1]], mapSize)
            : null;
        const sameLayerAsHero = hero ? hero.layer === layer : true;
        const directionHint = relative ? formatDirectionHint(relative, sameLayerAsHero, layer) : '需要大地图历史记录以计算方位';

        return {
            index,
            id: level.n,
            displayName,
            rawName: level.n,
            areaName: resolvedAreaName,
            areaRevealed,
            layer,
            worldPos: [level.p[0], level.p[1], level.p[2]],
            mapPos: mapXY(level.p[0], level.p[1]),
            status: navStatus,
            isPartial: state === 'partial',
            isTower: Boolean(level.tower),
            fogged,
            visibleOnMap,
            relative,
            sameLayerAsHero,
            directionHint,
        };
    });

    const currentLevelName =
        currentLevelIndex !== null ? levels[currentLevelIndex].displayName : status.currentLevel !== 'overworld' ? status.currentLevel : null;

    // Teleporters on the 3 overworld layers only (exclude fast-travel map rooms at layer >= 3)
    const teleporters: NavTeleporter[] = [];
    (PROG.teleporters || []).forEach((pad, index) => {
        const layerKey = resolveOverworldLayer(pad.l);
        if (!layerKey) return;
        const padFogged = fogData ? fog.at(layerKey, pad.p[0], pad.p[1], pad.p[2]) : false;
        const tState = progress.tst[index];
        const active = Boolean(tState && tState.en && tState.disc);
        teleporters.push({
            index,
            layer: layerKey,
            mapPos: mapXY(pad.p[0], pad.p[1]),
            active,
            fogged: padFogged,
        });
    });

    const fogRectsByLayer: Record<LayerKey, FogRect[]> = {
        ground: fogData ? fog.rects('ground') : [],
        sky: fogData ? fog.rects('sky') : [],
        underworld: fogData ? fog.rects('underworld') : [],
    };

    return {
        hasHistory: Boolean(history),
        hero,
        currentLevelName,
        currentLevelIndex,
        mapSize,
        mapCorner,
        levels,
        teleporters,
        fogRectsByLayer,
        playableCountsByLayer,
        totals,
    };
}

export function filterAndSortPlayableLevels(
    levels: readonly NavLevel[],
    options: FilterOptions,
): NavLevel[] {
    const query = options.query.trim().toLowerCase();

    const filtered = levels.filter((level) => {
        // Sidebar focuses exclusively on currently playable unsolved levels
        if (options.statusFilter === 'playable_all') {
            if (level.status !== 'playable_new' && level.status !== 'playable_visited') return false;
        } else if (level.status !== options.statusFilter) {
            return false;
        }

        // Strict spoiler boundary: never show or match fogged levels
        if (options.spoilerMode === 'strict' && level.fogged) return false;

        if (options.layerScope === 'current' && level.layer !== options.activeLayer) return false;

        if (query) {
            const searchable = [level.displayName, level.areaName];
            if (options.spoilerMode === 'full') searchable.push(level.rawName);
            const hay = searchable.join(' ').toLowerCase();
            if (!hay.includes(query)) return false;
        }

        return true;
    });

    return filtered.sort((a, b) => {
        if (options.sortMode === 'area') {
            const areaCmp = a.areaName.localeCompare(b.areaName, 'zh-Hans-CN');
            if (areaCmp !== 0) return areaCmp;
        } else {
            // Nearest mode: same-layer levels always come before cross-layer levels
            if (a.sameLayerAsHero !== b.sameLayerAsHero) {
                return a.sameLayerAsHero ? -1 : 1;
            }
        }

        const distA = a.relative ? a.relative.distance : Number.MAX_SAFE_INTEGER;
        const distB = b.relative ? b.relative.distance : Number.MAX_SAFE_INTEGER;
        if (distA !== distB) return distA - distB;

        return a.index - b.index;
    });
}
