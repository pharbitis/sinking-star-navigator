import { spawn } from 'node:child_process';
import { existsSync, createReadStream, statSync } from 'node:fs';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { extname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
    createSaveWatcher,
    listSaveSlots,
    readSaveFile,
    resolveSavesDir,
    type AllowedSaveFile,
    type SaveChangeEvent,
} from './saves-service.ts';

const MIME_TYPES: Record<string, string> = {
    '.html': 'text/html; charset=utf-8',
    '.js': 'text/javascript; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.json': 'application/json; charset=utf-8',
    '.avif': 'image/avif',
    '.png': 'image/png',
    '.svg': 'image/svg+xml',
    '.ico': 'image/x-icon',
    '.woff2': 'font/woff2',
};

export interface ApiMiddlewareHandle {
    handler: (req: IncomingMessage, res: ServerResponse, next: () => void) => void;
    close: () => void;
}

export function createApiMiddleware(savesDir = resolveSavesDir()): ApiMiddlewareHandle {
    const sseClients = new Set<ServerResponse>();

    const broadcast = (event: SaveChangeEvent) => {
        const payload = `event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`;
        for (const client of sseClients) {
            try {
                client.write(payload);
            } catch {
                sseClients.delete(client);
            }
        }
    };

    const watcher = createSaveWatcher(savesDir, broadcast, { debounceMs: 300 });
    const heartbeat = setInterval(() => {
        for (const client of sseClients) {
            try {
                client.write(': ping\n\n');
            } catch {
                sseClients.delete(client);
            }
        }
    }, 25000);
    heartbeat.unref?.();

    const handler = (req: IncomingMessage, res: ServerResponse, next: () => void) => {
        const url = new URL(req.url ?? '/', 'http://127.0.0.1');
        if (!url.pathname.startsWith('/api/')) {
            next();
            return;
        }

        if (req.method !== 'GET' && req.method !== 'HEAD') {
            res.statusCode = 405;
            res.setHeader('Allow', 'GET, HEAD');
            res.end();
            return;
        }

        if (url.pathname === '/api/events') {
            res.writeHead(200, {
                'Content-Type': 'text/event-stream; charset=utf-8',
                'Cache-Control': 'no-cache, no-transform',
                Connection: 'keep-alive',
                'X-Accel-Buffering': 'no',
            });
            res.write(`event: connected\ndata: ${JSON.stringify({ savesDir })}\n\n`);
            sseClients.add(res);
            req.on('close', () => {
                sseClients.delete(res);
            });
            return;
        }

        if (url.pathname === '/api/saves') {
            listSaveSlots(savesDir)
                .then((slots) => {
                    const body = JSON.stringify({
                        savesDir,
                        exists: existsSync(savesDir),
                        slots,
                    });
                    res.writeHead(200, {
                        'Content-Type': 'application/json; charset=utf-8',
                        'Cache-Control': 'no-store',
                    });
                    res.end(req.method === 'HEAD' ? undefined : body);
                })
                .catch((err) => {
                    res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8' });
                    res.end(JSON.stringify({ error: String(err) }));
                });
            return;
        }

        const fileMatch = /^\/api\/saves\/([^/]+)\/(status|history)$/.exec(url.pathname);
        if (fileMatch) {
            const slot = decodeURIComponent(fileMatch[1]);
            const kind = fileMatch[2];
            const fileName: AllowedSaveFile = kind === 'status' ? 'Status.sokoban_status' : 'overworld.history';

            readSaveFile(savesDir, slot, fileName)
                .then((buf) => {
                    if (!buf) {
                        res.writeHead(404, { 'Content-Type': 'application/json; charset=utf-8' });
                        res.end(JSON.stringify({ error: `${fileName} not found` }));
                        return;
                    }
                    res.writeHead(200, {
                        'Content-Type': 'application/octet-stream',
                        'Content-Length': String(buf.length),
                        'Cache-Control': 'no-store',
                    });
                    res.end(req.method === 'HEAD' ? undefined : buf);
                })
                .catch((err) => {
                    const msg = err instanceof Error ? err.message : String(err);
                    const status = msg.includes('Invalid') || msg.includes('escapes') || msg.includes('Disallowed') ? 400 : 500;
                    res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
                    res.end(JSON.stringify({ error: msg }));
                });
            return;
        }

        res.writeHead(404, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ error: 'Not found' }));
    };

    return {
        handler,
        close: () => {
            clearInterval(heartbeat);
            watcher.close();
            for (const client of sseClients) client.end();
            sseClients.clear();
        },
    };
}

function serveStatic(distDir: string, req: IncomingMessage, res: ServerResponse) {
    const url = new URL(req.url ?? '/', 'http://127.0.0.1');
    let rel = decodeURIComponent(url.pathname);
    if (rel === '/') rel = '/index.html';

    const base = resolve(distDir);
    let target = resolve(base, '.' + rel);
    if (!target.startsWith(base + sep) && target !== base) {
        res.writeHead(403);
        res.end('Forbidden');
        return;
    }
    if (!existsSync(target) || statSync(target).isDirectory()) {
        target = join(base, 'index.html');
    }
    if (!existsSync(target)) {
        res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('未找到构建产物 dist/index.html，请先运行 npm run build。');
        return;
    }

    const ext = extname(target).toLowerCase();
    const mime = MIME_TYPES[ext] ?? 'application/octet-stream';
    const fileStat = statSync(target);
    res.writeHead(200, {
        'Content-Type': mime,
        'Content-Length': String(fileStat.size),
        'Cache-Control': ext === '.html' ? 'no-cache' : 'public, max-age=31536000, immutable',
    });
    if (req.method === 'HEAD') {
        res.end();
        return;
    }
    createReadStream(target).pipe(res);
}

function openInBrowser(url: string) {
    if (process.env.SOKO_NO_OPEN === '1') return;
    try {
        if (process.platform === 'win32') {
            const child = spawn('cmd.exe', ['/c', 'start', '', url], {
                detached: true,
                stdio: 'ignore',
            });
            child.unref();
        }
    } catch {
        // Ignore browser launch failures; URL is already printed to console
    }
}

const isMain = process.argv[1] && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url));
if (isMain) {
    const rootDir = resolve(fileURLToPath(new URL('..', import.meta.url)));
    const distDir = join(rootDir, 'dist');
    const port = Number(process.env.PORT ?? 4173);
    const host = process.env.HOST ?? '127.0.0.1';
    const shouldOpen = process.argv.includes('--open');
    const url = `http://${host}:${port}/`;
    const savesDir = resolveSavesDir();
    const api = createApiMiddleware(savesDir);

    const server = createServer((req, res) => {
        api.handler(req, res, () => serveStatic(distDir, req, res));
    });

    server.on('error', (err: NodeJS.ErrnoException) => {
        api.close();
        if (err.code === 'EADDRINUSE') {
            console.error(`端口 ${port} 已被占用，导航器可能已经在运行中：${url}`);
            if (shouldOpen) openInBrowser(url);
            process.exit(0);
        }
        console.error('启动服务失败：', err.message);
        process.exit(1);
    });

    server.listen(port, host, () => {
        console.log(`《沉星之序》可打关卡导航器已启动: ${url}`);
        console.log(`正在实时监听存档目录: ${savesDir}`);
        console.log('保持此窗口开启即可持续同步存档，关闭窗口即停止服务。');
        if (shouldOpen) openInBrowser(url);
    });

    const shutdown = () => {
        api.close();
        server.close(() => process.exit(0));
    };
    process.on('SIGINT', shutdown);
    process.on('SIGTERM', shutdown);
}
