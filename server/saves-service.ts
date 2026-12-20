import { existsSync, watch, type FSWatcher } from 'node:fs';
import { readdir, readFile, stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join, resolve, sep } from 'node:path';

export type AllowedSaveFile = 'Status.sokoban_status' | 'overworld.history';

const ALLOWED_FILES = new Set<AllowedSaveFile>(['Status.sokoban_status', 'overworld.history']);

export interface SaveSlotInfo {
    id: string;
    name: string;
    updatedAt: number;
    hasHistory: boolean;
}

export interface SaveChangeEvent {
    type: 'save-changed' | 'slots-changed';
    slot?: string;
    updatedAt: number;
}

export function resolveSavesDir(): string {
    if (process.env.SOKO_SAVES) return resolve(process.env.SOKO_SAVES);
    return join(homedir(), 'Saved Games', 'Order of the Sinking Star');
}

function isSafeSlotName(slot: string): boolean {
    if (!slot || slot === '.' || slot === '..') return false;
    if (slot.includes('/') || slot.includes('\\') || slot.includes('\0')) return false;
    return true;
}

async function statOrNull(filePath: string) {
    try {
        return await stat(filePath);
    } catch {
        return null;
    }
}

export async function listSaveSlots(savesDir: string): Promise<SaveSlotInfo[]> {
    if (!existsSync(savesDir)) return [];

    const slots: SaveSlotInfo[] = [];
    const entries = await readdir(savesDir, { withFileTypes: true });

    for (const entry of entries) {
        if (!entry.isDirectory()) continue;
        const slotPath = join(savesDir, entry.name);
        const statusStat = await statOrNull(join(slotPath, 'Status.sokoban_status'));
        if (!statusStat || !statusStat.isFile()) continue;

        const historyStat = await statOrNull(join(slotPath, 'overworld.history'));
        const hasHistory = Boolean(historyStat && historyStat.isFile());
        const updatedAt = Math.max(statusStat.mtimeMs, historyStat ? historyStat.mtimeMs : 0);

        slots.push({
            id: entry.name,
            name: entry.name,
            updatedAt: Math.round(updatedAt),
            hasHistory,
        });
    }

    slots.sort((a, b) => b.updatedAt - a.updatedAt || a.name.localeCompare(b.name, 'zh-Hans-CN'));
    return slots;
}

async function readWithRetry(filePath: string, retries = 3, delayMs = 150): Promise<Buffer | null> {
    for (let attempt = 0; attempt <= retries; attempt++) {
        try {
            const buf = await readFile(filePath);
            if (buf.length > 0 || attempt === retries) return buf;
        } catch (err) {
            const code = (err as NodeJS.ErrnoException)?.code;
            if (code === 'ENOENT') return null;
            if (attempt === retries) throw err;
        }
        await new Promise((r) => setTimeout(r, delayMs));
    }
    return null;
}

export async function readSaveFile(
    savesDir: string,
    slot: string,
    fileName: AllowedSaveFile,
): Promise<Buffer | null> {
    if (!ALLOWED_FILES.has(fileName)) {
        throw new Error(`Disallowed save file: ${fileName}`);
    }
    if (!isSafeSlotName(slot)) {
        throw new Error(`Invalid save slot name: ${slot}`);
    }

    const base = resolve(savesDir);
    const target = resolve(base, slot, fileName);
    if (!target.startsWith(base + sep)) {
        throw new Error(`Path escapes saves directory: ${slot}`);
    }

    return readWithRetry(target);
}

export interface SaveWatcherHandle {
    close: () => void;
}

export function createSaveWatcher(
    savesDir: string,
    onChange: (event: SaveChangeEvent) => void,
    options: { debounceMs?: number } = {},
): SaveWatcherHandle {
    const debounceMs = options.debounceMs ?? 300;
    let watcher: FSWatcher | null = null;
    const timers = new Map<string, ReturnType<typeof setTimeout>>();

    const schedule = (key: string, event: SaveChangeEvent) => {
        const prev = timers.get(key);
        if (prev) clearTimeout(prev);
        timers.set(
            key,
            setTimeout(() => {
                timers.delete(key);
                onChange(event);
            }, debounceMs),
        );
    };

    if (existsSync(savesDir)) {
        try {
            watcher = watch(savesDir, { recursive: true }, (eventType, rawFilename) => {
                if (!rawFilename) {
                    schedule('__all__', { type: 'slots-changed', updatedAt: Date.now() });
                    return;
                }
                const normalized = String(rawFilename).replace(/\\/g, '/');
                const parts = normalized.split('/').filter(Boolean);
                const leaf = parts[parts.length - 1] ?? '';

                // Ignore game atomic save temp files (_temp_Status.sokoban_status etc.)
                if (leaf.startsWith('_temp_')) return;

                if (parts.length >= 2 && ALLOWED_FILES.has(leaf as AllowedSaveFile)) {
                    const slot = parts[0];
                    if (isSafeSlotName(slot)) {
                        const allTimer = timers.get('__all__');
                        if (allTimer) {
                            clearTimeout(allTimer);
                            timers.delete('__all__');
                        }
                        schedule(`slot:${slot}`, {
                            type: 'save-changed',
                            slot,
                            updatedAt: Date.now(),
                        });
                    }
                    return;
                }

                if (parts.length === 1 && eventType === 'rename') {
                    schedule('__all__', { type: 'slots-changed', updatedAt: Date.now() });
                }
            });
            watcher.on('error', () => {
                // Keep server alive if OS watcher emits transient error
            });
        } catch {
            // Recursive watch unavailable; client can still poll/refresh manually
        }
    }

    return {
        close: () => {
            for (const timer of timers.values()) clearTimeout(timer);
            timers.clear();
            watcher?.close();
            watcher = null;
        },
    };
}
