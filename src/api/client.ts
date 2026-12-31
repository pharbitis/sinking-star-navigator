export interface SaveSlotInfo {
    id: string;
    name: string;
    updatedAt: number;
    hasHistory: boolean;
}

export interface SavesListResponse {
    savesDir: string;
    exists: boolean;
    slots: SaveSlotInfo[];
}

export interface SaveFilesPayload {
    slot: string;
    statusBytes: Uint8Array;
    historyBytes: Uint8Array | null;
    fetchedAt: number;
}

export async function fetchSaveSlots(): Promise<SavesListResponse> {
    const res = await fetch('/api/saves', { cache: 'no-store' });
    if (!res.ok) throw new Error(`读取存档列表失败 (HTTP ${res.status})`);
    return (await res.json()) as SavesListResponse;
}

export async function fetchSaveFiles(slot: string): Promise<SaveFilesPayload> {
    const enc = encodeURIComponent(slot);
    const [statusRes, historyRes] = await Promise.all([
        fetch(`/api/saves/${enc}/status`, { cache: 'no-store' }),
        fetch(`/api/saves/${enc}/history`, { cache: 'no-store' }),
    ]);

    if (!statusRes.ok) {
        throw new Error(`读取 Status.sokoban_status 失败 (HTTP ${statusRes.status})`);
    }
    const statusBytes = new Uint8Array(await statusRes.arrayBuffer());

    let historyBytes: Uint8Array | null = null;
    if (historyRes.ok) {
        historyBytes = new Uint8Array(await historyRes.arrayBuffer());
    } else if (historyRes.status !== 404) {
        throw new Error(`读取 overworld.history 失败 (HTTP ${historyRes.status})`);
    }

    return {
        slot,
        statusBytes,
        historyBytes,
        fetchedAt: Date.now(),
    };
}

export interface SaveEventsCallbacks {
    onConnected?: () => void;
    onDisconnected?: () => void;
    onSaveChanged?: (slot: string, updatedAt: number) => void;
    onSlotsChanged?: (forceReload?: boolean) => void;
}

export function subscribeSaveEvents(callbacks: SaveEventsCallbacks): () => void {
    let source: EventSource | null = null;
    let closed = false;
    let hasConnectedOnce = false;

    const connect = () => {
        if (closed) return;
        source = new EventSource('/api/events');

        source.addEventListener('connected', () => {
            const isReconnect = hasConnectedOnce;
            hasConnectedOnce = true;
            callbacks.onConnected?.();
            if (isReconnect) {
                callbacks.onSlotsChanged?.(true);
            }
        });

        source.addEventListener('save-changed', (ev) => {
            try {
                const data = JSON.parse((ev as MessageEvent).data) as { slot?: string; updatedAt?: number };
                if (data.slot) callbacks.onSaveChanged?.(data.slot, data.updatedAt ?? Date.now());
            } catch {
                callbacks.onSlotsChanged?.();
            }
        });

        source.addEventListener('slots-changed', () => {
            callbacks.onSlotsChanged?.();
        });

        source.onerror = () => {
            callbacks.onDisconnected?.();
        };
    };

    connect();

    return () => {
        closed = true;
        source?.close();
        source = null;
    };
}
