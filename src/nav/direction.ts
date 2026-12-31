export type LayerKey = 'ground' | 'sky' | 'underworld';

export type CompassBearing =
    | '就在附近'
    | '正东'
    | '东北'
    | '正北'
    | '西北'
    | '正西'
    | '西南'
    | '正南'
    | '东南';

export interface RelativeDirection {
    dx: number;
    dy: number;
    distance: number;
    bearing: CompassBearing;
    wrappedX: boolean;
    wrappedY: boolean;
}

const LAYER_LABELS: Record<LayerKey, string> = {
    ground: '地面层',
    sky: '天空层',
    underworld: '地下层',
};

const COMPASS_SECTORS: readonly CompassBearing[] = [
    '正东',
    '东北',
    '正北',
    '西北',
    '正西',
    '西南',
    '正南',
    '东南',
];

/** Shortest signed displacement on a periodic ring of length `size`, in (-size/2, size/2]. */
export function wrapDelta(delta: number, size: number): number {
    if (!size) return delta;
    return delta - Math.ceil(delta / size - 0.5) * size;
}

/**
 * Maps a world displacement (+X East, +Y North) to one of the 8 Chinese compass bearings,
 * or '就在附近' if within 3 grid squares.
 */
export function bearingLabel(dx: number, dy: number, distance: number): CompassBearing {
    if (distance <= 3) return '就在附近';
    const angle = Math.atan2(dy, dx); // 0 = East, +PI/2 = North, PI = West, -PI/2 = South
    const normalized = ((angle % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2);
    const sector = Math.floor((normalized + Math.PI / 8) / (Math.PI / 4)) % 8;
    return COMPASS_SECTORS[sector];
}

export function computeRelativeDirection(
    from: readonly [number, number],
    to: readonly [number, number],
    mapSize: readonly [number, number],
): RelativeDirection {
    const rawDx = to[0] - from[0];
    const rawDy = to[1] - from[1];
    const dx = wrapDelta(rawDx, mapSize[0]);
    const dy = wrapDelta(rawDy, mapSize[1]);
    const distance = Math.round(Math.hypot(dx, dy));
    return {
        dx,
        dy,
        distance,
        bearing: bearingLabel(dx, dy, distance),
        wrappedX: Math.abs(dx - rawDx) > 1e-6,
        wrappedY: Math.abs(dy - rawDy) > 1e-6,
    };
}

export function layerLabelZh(layer: LayerKey): string {
    return LAYER_LABELS[layer];
}

export function formatDirectionHint(
    rel: RelativeDirection,
    sameLayer: boolean,
    targetLayer: LayerKey,
): string {
    if (sameLayer) {
        if (rel.bearing === '就在附近') return '就在附近';
        return `${rel.bearing}方 · 约 ${rel.distance} 格`;
    }
    const layerText = layerLabelZh(targetLayer);
    if (rel.bearing === '就在附近') {
        const vertical = targetLayer === 'sky' ? '正上方附近' : targetLayer === 'underworld' ? '正下方附近' : '同一水平位置附近';
        return `需换至${layerText} · ${vertical}`;
    }
    return `需换至${layerText} · ${rel.bearing}方水平约 ${rel.distance} 格`;
}
