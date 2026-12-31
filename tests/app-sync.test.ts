import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as api from '../src/api/client.ts';
import { App } from '../src/ui/App.ts';
import type { NavSnapshot } from '../src/nav/nav-model.ts';

// Keep the real App, SSE subscription, parsers and navigation engine. Only stub I/O and the two views.
const view = vi.hoisted(() => ({
    setData: vi.fn(), clear: vi.fn(), destroy: vi.fn(),
    select: (_level: number) => {},
}));
vi.mock('../src/ui/MapCanvas.ts', () => ({
    MapCanvas: class {
        constructor(options: { onSelectLevel: (level: number) => void }) {
            view.select = options.onSelectLevel;
            return view;
        }
    },
}));
vi.mock('../src/ui/Sidebar.ts', () => ({
    Sidebar: class {
        update() {}
        clear() {}
        scrollToSelected() {}
    },
}));

const slots = (...ids: string[]): api.SavesListResponse => ({
    savesDir: 'test', exists: true,
    slots: ids.map(id => ({ id, name: id, updatedAt: 1, hasHistory: false })),
});
const payload = (slot: string, historyBytes: Uint8Array | null = null): api.SaveFilesPayload => ({
    slot, historyBytes, fetchedAt: Date.now(),
    // Minimal v5 status without any entries.
    statusBytes: Uint8Array.from([5, ...Array(47).fill(0)]),
});

class Control extends EventTarget {
    classList = { remove: vi.fn(), add: vi.fn(), toggle: vi.fn() };
    dataset: Record<string, string> = {};
    value = '';
    textContent = '';
}

describe('save synchronization', () => {
    let events: EventTarget;
    let app: App;
    let controls: Map<string, Control>;
    const el = (selector: string) => {
        if (!controls.has(selector)) controls.set(selector, new Control());
        return controls.get(selector)!;
    };
    const start = async () => {
        const modes = ['strict', 'full'].map(spoiler => {
            const button = el(spoiler);
            button.dataset = { spoiler };
            return button;
        });
        app = new App({
            querySelector: el, querySelectorAll: (selector: string) => selector === '.spoiler-btn' ? modes : [],
        } as unknown as HTMLElement);
        events.dispatchEvent(new Event('connected'));
        await vi.advanceTimersByTimeAsync(0);
    };
    beforeEach(() => {
        vi.useFakeTimers();
        controls = new Map();
        events = new EventTarget();
        vi.stubGlobal('EventSource', class {
            addEventListener = events.addEventListener.bind(events);
            close() {}
        });
        vi.spyOn(api, 'fetchSaveSlots').mockResolvedValue(slots('A', 'B'));
        vi.spyOn(api, 'fetchSaveFiles').mockImplementation(async (slot) => payload(slot));
    });
    afterEach(() => {
        app?.destroy();
        vi.unstubAllGlobals();
        vi.clearAllMocks();
        vi.restoreAllMocks();
        vi.useRealTimers();
    });

    it('ignores a late A response after manually choosing B', async () => {
        let resolveA!: (value: api.SaveFilesPayload) => void;
        vi.mocked(api.fetchSaveFiles).mockReturnValueOnce(new Promise(resolve => { resolveA = resolve; }));
        await start();
        el('#slot-select').value = 'B';
        el('#slot-select').dispatchEvent(new Event('change'));
        await vi.advanceTimersByTimeAsync(0);
        expect(api.fetchSaveFiles).toHaveBeenLastCalledWith('B');
        expect(view.setData).toHaveBeenCalledTimes(1);
        resolveA(payload('A'));
        await vi.advanceTimersByTimeAsync(0);
        expect(view.setData).toHaveBeenCalledTimes(1);
    });

    it('clears a deleted slot before loading its replacement, retries only three times, and rereads on reconnect', async () => {
        vi.spyOn(console, 'warn').mockImplementation(() => {});
        await start();
        view.clear.mockClear();
        vi.mocked(api.fetchSaveSlots).mockResolvedValue(slots('B'));
        vi.mocked(api.fetchSaveFiles).mockRejectedValue(new Error('writing'));
        events.dispatchEvent(new Event('slots-changed'));
        await vi.advanceTimersByTimeAsync(0);
        expect(view.clear).toHaveBeenCalledOnce();
        expect(el('#hero-pill').textContent).toBe('定位中…');
        await vi.advanceTimersByTimeAsync(10000);
        expect(vi.mocked(api.fetchSaveFiles).mock.calls.flat()).toEqual(['A', 'B', 'B', 'B', 'B']);
        expect(el('#sync-text').textContent).toBe('存档读取失败');
        vi.mocked(api.fetchSaveFiles).mockResolvedValue(payload('B'));
        events.dispatchEvent(new Event('connected'));
        await vi.advanceTimersByTimeAsync(0);
        expect(view.setData).toHaveBeenCalledTimes(2);
        events.dispatchEvent(new Event('connected'));
        events.dispatchEvent(new Event('slots-changed'));
        await vi.advanceTimersByTimeAsync(0);
        expect(view.setData).toHaveBeenCalledTimes(3);
        vi.mocked(api.fetchSaveSlots).mockResolvedValue(slots());
        events.dispatchEvent(new Event('slots-changed'));
        await vi.advanceTimersByTimeAsync(0);
        expect(el('#hero-pill').textContent).toBe('暂无存档');
        expect(view.clear).toHaveBeenCalledTimes(2);
    });

    it('reports partial history and clears the formerly visible selection in strict mode', async () => {
        // Valid history header and first record, missing the final 16-byte trailer.
        const history = new Uint8Array(102);
        history[0] = 73;
        vi.mocked(api.fetchSaveFiles).mockResolvedValue(payload('A', history));
        await start();
        expect(el('#sync-text').textContent).toBe('历史读取不完整');
        el('full').dispatchEvent(new Event('click'));
        const snap: NavSnapshot = view.setData.mock.lastCall![0];
        expect(snap.hasHistory).toBe(false);
        const index = snap.levels.find(level => level.status === 'unknown')!.index;
        view.select(index);
        expect(view.setData.mock.lastCall![3]).toBe(index);
        el('strict').dispatchEvent(new Event('click'));
        expect(view.setData.mock.lastCall![3]).toBeNull();
    });
});
