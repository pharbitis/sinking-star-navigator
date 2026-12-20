import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
    listSaveSlots,
    readSaveFile,
    createSaveWatcher,
    type SaveChangeEvent,
} from '../server/saves-service.ts';

describe('saves-service', () => {
    let root: string;

    beforeEach(() => {
        root = mkdtempSync(join(tmpdir(), 'sinking-star-saves-'));
    });

    afterEach(() => {
        rmSync(root, { recursive: true, force: true });
    });

    it('lists valid save slots sorted newest-first and detects overworld.history', async () => {
        const slotA = join(root, 'slot_old');
        const slotB = join(root, '默认');
        const emptyDir = join(root, 'not_a_save');
        mkdirSync(slotA);
        mkdirSync(slotB);
        mkdirSync(emptyDir);

        writeFileSync(join(slotA, 'Status.sokoban_status'), Buffer.from([1, 2, 3]));
        await new Promise((r) => setTimeout(r, 30));
        writeFileSync(join(slotB, 'Status.sokoban_status'), Buffer.from([4, 5, 6]));
        writeFileSync(join(slotB, 'overworld.history'), Buffer.from([7, 8, 9, 10]));

        const slots = await listSaveSlots(root);
        expect(slots.map((s) => s.id)).toEqual(['默认', 'slot_old']);
        expect(slots[0].hasHistory).toBe(true);
        expect(slots[1].hasHistory).toBe(false);
    });

    it('reads status and history binary files and rejects path traversal', async () => {
        const slotDir = join(root, '默认');
        mkdirSync(slotDir);
        writeFileSync(join(slotDir, 'Status.sokoban_status'), Buffer.from([0xaa, 0xbb]));

        const statusBuf = await readSaveFile(root, '默认', 'Status.sokoban_status');
        expect(statusBuf).not.toBeNull();
        expect([...statusBuf!]).toEqual([0xaa, 0xbb]);

        const missingHistory = await readSaveFile(root, '默认', 'overworld.history');
        expect(missingHistory).toBeNull();

        await expect(readSaveFile(root, '../escape', 'Status.sokoban_status')).rejects.toThrow();
        await expect(readSaveFile(root, '默认', 'other.txt' as 'Status.sokoban_status')).rejects.toThrow();
    });

    it('debounces rapid save writes and emits save-changed', async () => {
        const slotDir = join(root, '默认');
        mkdirSync(slotDir);
        writeFileSync(join(slotDir, 'Status.sokoban_status'), Buffer.from([1]));

        const events: SaveChangeEvent[] = [];
        const watcher = createSaveWatcher(root, (ev) => events.push(ev), { debounceMs: 80 });
        try {
            // Rapid back-to-back writes should coalesce
            writeFileSync(join(slotDir, 'Status.sokoban_status'), Buffer.from([1, 2]));
            await new Promise((r) => setTimeout(r, 20));
            writeFileSync(join(slotDir, 'overworld.history'), Buffer.from([3, 4]));

            await new Promise((r) => setTimeout(r, 220));
            expect(events.length).toBe(1);
            expect(events[0].type).toBe('save-changed');
            expect(events[0].slot).toBe('默认');
        } finally {
            watcher.close();
        }
    });
});
