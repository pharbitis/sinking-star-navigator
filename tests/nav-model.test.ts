import { describe, it, expect } from 'vitest';
import {
    buildNavSnapshot,
    classifyLevelStatus,
    filterAndSortPlayableLevels,
    isLevelVisibleOnMap,
    resolveOverworldLayer,
    type NavLevel,
} from '../src/nav/nav-model.ts';
import { computeRelativeDirection } from '../src/nav/direction.ts';
import { parseStatus } from '../src/engine/status-file.ts';
import { PROG } from '../src/engine/data.ts';
import type { History } from '../src/engine/history-file.ts';

function makeLevel(overrides: Partial<NavLevel> = {}): NavLevel {
    const rel = computeRelativeDirection([0, 0], [10, 0], [190, 156]);
    return {
        index: 0,
        id: 'mirror_1',
        displayName: '光随镜转 · 谜题 #1',
        rawName: 'mirror_1',
        areaName: '光随镜转',
        areaRevealed: true,
        layer: 'ground',
        worldPos: [10, 0, 0],
        mapPos: [34.5, 153.5],
        status: 'playable_new',
        isPartial: false,
        isTower: false,
        fogged: false,
        visibleOnMap: true,
        relative: rel,
        sameLayerAsHero: true,
        directionHint: '正东方 · 约 10 格',
        ...overrides,
    };
}

describe('nav-model', () => {
    it('only calls an open level newly playable when reachability is known', () => {
        expect(classifyLevelStatus('unlocked')).toBe('playable_new');
        expect(classifyLevelStatus('unlocked', false)).toBe('unknown');
        expect(classifyLevelStatus('visited', false)).toBe('playable_visited');
        expect(classifyLevelStatus('visited')).toBe('playable_visited');
        expect(classifyLevelStatus('partial')).toBe('playable_visited');
        expect(classifyLevelStatus('solved')).toBe('solved');
        expect(classifyLevelStatus('blocked')).toBe('locked');
        expect(classifyLevelStatus('locked')).toBe('locked');
    });

    it('enforces spoiler visibility rules on map markers', () => {
        // strict: fogged levels hidden (unless solved), locked levels hidden
        expect(isLevelVisibleOnMap('playable_new', false, 'strict')).toBe(true);
        expect(isLevelVisibleOnMap('playable_new', true, 'strict')).toBe(false);
        expect(isLevelVisibleOnMap('solved', true, 'strict')).toBe(true);
        expect(isLevelVisibleOnMap('locked', false, 'strict')).toBe(false);

        // map_revealed: shows unlocked/playable/solved even if fogged, still hides locked
        expect(isLevelVisibleOnMap('playable_new', true, 'map_revealed')).toBe(true);
        expect(isLevelVisibleOnMap('locked', false, 'map_revealed')).toBe(false);

        // full: everything visible
        expect(isLevelVisibleOnMap('locked', true, 'full')).toBe(true);

        // A save without overworld.history cannot prove an unsolved level is reachable.
        expect(isLevelVisibleOnMap('unknown', false, 'map_revealed')).toBe(false);
        expect(isLevelVisibleOnMap('unknown', true, 'full')).toBe(true);
    });

    it('never leaks fogged levels or fogged area names in strict mode search', () => {
        const visible = makeLevel({ index: 1, areaName: '飞石成径', fogged: false, status: 'playable_new' });
        const hiddenFog = makeLevel({ index: 2, areaName: '隐藏星域', fogged: true, status: 'playable_new' });
        const solvedLevel = makeLevel({ index: 3, areaName: '飞石成径', fogged: false, status: 'solved' });

        const list = filterAndSortPlayableLevels([visible, hiddenFog, solvedLevel], {
            spoilerMode: 'strict',
            statusFilter: 'playable_all',
            layerScope: 'all',
            activeLayer: 'ground',
            sortMode: 'nearest',
            query: '隐藏',
        });
        expect(list).toHaveLength(0);

        const listAll = filterAndSortPlayableLevels([visible, hiddenFog, solvedLevel], {
            spoilerMode: 'strict',
            statusFilter: 'playable_all',
            layerScope: 'all',
            activeLayer: 'ground',
            sortMode: 'nearest',
            query: '',
        });
        expect(listAll.map((l) => l.index)).toEqual([1]);
    });

    it('sorts nearest with same-layer prioritized over cross-layer', () => {
        const skyClose = makeLevel({
            index: 1,
            layer: 'sky',
            sameLayerAsHero: false,
            relative: computeRelativeDirection([0, 0], [2, 0], [190, 156]),
        });
        const groundFar = makeLevel({
            index: 2,
            layer: 'ground',
            sameLayerAsHero: true,
            relative: computeRelativeDirection([0, 0], [40, 0], [190, 156]),
        });
        const groundClose = makeLevel({
            index: 3,
            layer: 'ground',
            sameLayerAsHero: true,
            relative: computeRelativeDirection([0, 0], [8, 0], [190, 156]),
        });

        const sorted = filterAndSortPlayableLevels([skyClose, groundFar, groundClose], {
            spoilerMode: 'strict',
            statusFilter: 'playable_all',
            layerScope: 'all',
            activeLayer: 'ground',
            sortMode: 'nearest',
            query: '',
        });
        expect(sorted.map((l) => l.index)).toEqual([3, 2, 1]);
    });

    it('filters by playable status subtype and active layer scope', () => {
        const newGround = makeLevel({ index: 1, status: 'playable_new', layer: 'ground' });
        const visitedGround = makeLevel({ index: 2, status: 'playable_visited', layer: 'ground' });
        const newSky = makeLevel({ index: 3, status: 'playable_new', layer: 'sky' });

        const onlyNewCurrent = filterAndSortPlayableLevels([newGround, visitedGround, newSky], {
            spoilerMode: 'strict',
            statusFilter: 'playable_new',
            layerScope: 'current',
            activeLayer: 'ground',
            sortMode: 'nearest',
            query: '',
        });
        expect(onlyNewCurrent.map((l) => l.index)).toEqual([1]);

        const onlyVisited = filterAndSortPlayableLevels([newGround, visitedGround, newSky], {
            spoilerMode: 'strict',
            statusFilter: 'playable_visited',
            layerScope: 'all',
            activeLayer: 'ground',
            sortMode: 'nearest',
            query: '',
        });
        expect(onlyVisited.map((l) => l.index)).toEqual([2]);
    });

    const emptyStatus = () => parseStatus(Uint8Array.from([5, ...Array(47).fill(0)]));
    const emptyHistory: History = { version: 73, hero: [0, 0, 0], heroKey: 0, actions: [], types: [] };
    const modes = ['strict', 'map_revealed', 'full'] as const;
    const allFilters = {
        statusFilter: 'playable_all', layerScope: 'all', activeLayer: 'ground', sortMode: 'nearest', query: '',
    } as const;

    it.each(modes)('preserves only confirmed visits when history is missing or partial in %s', (spoilerMode) => {
        const status = emptyStatus();
        status.levels = [{ name: PROG.levels[0].n, flags: 0 }, { name: PROG.levels[1].n, flags: 1 }];
        for (const history of [null, { ...emptyHistory, error: 'truncated' }]) {
            const snap = buildNavSnapshot(status, history, spoilerMode);
            expect(snap.hasHistory).toBe(false);
            expect(snap.hero).toBeNull();
            expect(snap.totals).toMatchObject({ playableNew: 0, playableVisited: 1, solved: 1 });
            const unknown = snap.levels.filter(l => l.status === 'unknown');
            expect(unknown.length).toBeGreaterThan(0);
            expect(unknown.every(l => l.visibleOnMap === (spoilerMode === 'full'))).toBe(true);
            expect(snap.levels[0].visibleOnMap && snap.levels[1].visibleOnMap).toBe(true);
            const list = filterAndSortPlayableLevels(snap.levels, { ...allFilters, spoilerMode });
            expect(list.map(l => l.index)).toEqual([0]);
            for (const rects of Object.values(snap.fogRectsByLayer)) {
                expect(rects).toEqual(spoilerMode === 'strict' ? [[...snap.mapCorner, ...snap.mapSize]] : []);
            }
            if (spoilerMode === 'strict') expect(snap.levels.every(l => !l.areaRevealed)).toBe(true);
        }
    });

    it('keeps counts, sidebar results and markers consistent when revealing the terrain', () => {
        const status = emptyStatus();
        for (const spoilerMode of modes) {
            const snap = buildNavSnapshot(status, emptyHistory, spoilerMode);
            const list = filterAndSortPlayableLevels(snap.levels, { ...allFilters, spoilerMode });
            const visible = snap.levels.filter(l => l.visibleOnMap && l.status === 'playable_new');
            expect(list).toEqual(visible);
            expect(list.length).toBe(snap.totals.playableNew);
            for (const [layer, count] of Object.entries(snap.playableCountsByLayer)) {
                expect(list.filter(l => l.layer === layer)).toHaveLength(count);
            }
            if (spoilerMode === 'strict') expect(list.every(l => !l.fogged)).toBe(true);
            else expect(list.some(l => l.fogged)).toBe(true);
        }
    });

    it('maps only overworld layers 0..2 and excludes fast-travel map rooms (layers 3..5)', () => {
        expect(resolveOverworldLayer(0)).toBe('ground');
        expect(resolveOverworldLayer(1)).toBe('underworld');
        expect(resolveOverworldLayer(2)).toBe('sky');
        expect(resolveOverworldLayer(3)).toBeNull();
        expect(resolveOverworldLayer(4)).toBeNull();
        expect(resolveOverworldLayer(5)).toBeNull();
    });
});
