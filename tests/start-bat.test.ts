import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { once } from 'node:events';
import { resolve } from 'node:path';

const ROOT = resolve(import.meta.dirname, '..');
const START_BAT = resolve(ROOT, 'start.bat');

describe('start.bat launcher', () => {
    it('uses Windows CRLF line endings and pure ASCII so cmd.exe never corrupts parsing', () => {
        const buf = readFileSync(START_BAT);
        const text = buf.toString('utf8');

        // Must contain CRLF and no bare LF
        expect(text.includes('\r\n')).toBe(true);
        const stripped = text.replace(/\r\n/g, '');
        expect(stripped.includes('\n')).toBe(false);

        // Pure ASCII avoids Windows cmd.exe UTF-8 / chcp 65001 block-offset bugs
        for (let i = 0; i < buf.length; i++) {
            expect(buf[i]).toBeLessThan(128);
        }
    });

    it('actually launches server via cmd.exe /c start.bat and serves /api/saves', async () => {
        if (process.platform !== 'win32') return;

        // Do not collide with another test runner or a live navigator.
        const probe = createServer().listen(0, '127.0.0.1');
        await once(probe, 'listening');
        const address = probe.address();
        probe.close();
        await once(probe, 'close');
        if (!address || typeof address === 'string') throw new Error('No local test port allocated');
        const port = address.port;
        const child = spawn('cmd.exe', ['/c', START_BAT], {
            cwd: ROOT,
            env: {
                ...process.env,
                HOST: '127.0.0.1',
                PORT: String(port),
                SOKO_NO_OPEN: '1',
                SOKO_SAVES: resolve(ROOT, 'tests', 'empty-saves'),
            },
            stdio: ['ignore', 'pipe', 'pipe'],
        });

        let stderr = '';
        child.stderr?.on('data', (d) => {
            stderr += d.toString('utf8');
        });

        try {
            let ok = false;
            for (let attempt = 0; attempt < 25; attempt++) {
                await new Promise((r) => setTimeout(r, 150));
                try {
                    const res = await fetch(`http://127.0.0.1:${port}/api/saves`);
                    if (res.ok) {
                        const body = await res.json();
                        ok = body.savesDir === resolve(ROOT, 'tests', 'empty-saves');
                        break;
                    }
                } catch {
                    // Server still starting
                }
            }
            expect(stderr).toBe('');
            expect(ok).toBe(true);
        } finally {
            // Kill cmd.exe and its spawned node child process tree
            if (child.pid && child.exitCode === null) {
                const cleanup = spawn('taskkill', ['/pid', String(child.pid), '/t', '/f'], { stdio: 'ignore' });
                await once(cleanup, 'exit');
            }
        }
    });
});
