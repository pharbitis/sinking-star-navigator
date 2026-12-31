import { afterEach, expect, it, vi } from 'vitest';
import { parseStatus } from '../src/engine/status-file.ts';
import { buildNavSnapshot } from '../src/nav/nav-model.ts';
import { MapCanvas } from '../src/ui/MapCanvas.ts';

afterEach(() => vi.unstubAllGlobals());

it('conceals missing terrain, drops hidden guide lines, and does not measure each marker on every frame', () => {
    const measure = vi.fn(() => ({ width: 320, height: 230 }));
    const drawImage = vi.fn();
    const setLineDash = vi.fn();
    const context = new Proxy<Record<string, unknown>>({
        drawImage, setLineDash, measureText: () => ({ width: 80 }),
    }, { get: (target, key: string) => target[key] ?? (() => {}) });
    let frame!: FrameRequestCallback;
    vi.stubGlobal('requestAnimationFrame', (next: FrameRequestCallback) => { frame = next; return 1; });
    vi.stubGlobal('cancelAnimationFrame', vi.fn());
    vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
    vi.stubGlobal('window', { devicePixelRatio: 1 });
    vi.stubGlobal('Image', class {
        complete = true;
        naturalWidth = 800;
        set onload(fn: () => void) { fn(); }
    });
    vi.stubGlobal('document', { createElement: () => ({
        style: {}, classList: { add: vi.fn() }, addEventListener: vi.fn(), getContext: () => context,
    }) });
    const map = new MapCanvas({
        container: { appendChild: vi.fn(), getBoundingClientRect: measure } as unknown as HTMLElement,
        onSelectLevel: vi.fn(),
    });
    const status = parseStatus(Uint8Array.from([5, ...Array(47).fill(0)]));
    const missing = buildNavSnapshot(status, null, 'strict');
    map.setData(missing, 'ground', 'strict', null);
    frame(0);
    expect(drawImage).not.toHaveBeenCalled();
    const history = { version: 73, types: [], actions: [], hero: [0, 0, 0] as [number, number, number], heroKey: 0 };
    const full = buildNavSnapshot(status, history, 'full');
    const locked = full.levels.find(l => l.status === 'locked' && l.layer === 'ground')!;
    map.setData(full, 'ground', 'full', locked.index);
    frame(16);
    expect(drawImage).toHaveBeenCalledOnce();
    expect(drawImage.mock.calls[0][3]).toBeLessThanOrEqual(320);
    expect(drawImage.mock.calls[0][4]).toBeLessThanOrEqual(230);
    expect(setLineDash).toHaveBeenCalled();
    setLineDash.mockClear();
    map.setData(buildNavSnapshot(status, history, 'strict'), 'ground', 'strict', locked.index);
    frame(32);
    expect(setLineDash).not.toHaveBeenCalled();
    expect(measure).toHaveBeenCalledOnce();
    map.destroy();
});
