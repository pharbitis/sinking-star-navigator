import { defineConfig, type Plugin } from 'vite';
import { FOG_TYPE, LATEST_TYPES, PAGE_ENUMS } from './src/engine/schema-types.ts';
import type { Schema, SchemaField } from './src/engine/types.ts';
import { createApiMiddleware } from './server/index.ts';

interface PageField {
    n: string;
    v: SchemaField['v'];
    k: SchemaField['k'];
    sz?: number;
    t: string;
    e?: PageField;
}

interface PageType {
    version: number;
    fields?: PageField[];
    missing?: boolean;
}

/** Trim schema.json to only the types/enums needed in browser save decoding. */
function schemaForPage(): Plugin {
    const pageTypes = new Set([...LATEST_TYPES, FOG_TYPE]);
    const pageEnums = new Set(PAGE_ENUMS);

    function pageField(field: SchemaField): PageField {
        const kept: PageField = { n: field.n, v: field.v, k: field.k, t: field.t };
        if (field.sz !== undefined) kept.sz = field.sz;
        if (field.e) kept.e = pageField(field.e);
        return kept;
    }

    return {
        name: 'soko:schema',
        enforce: 'pre',
        transform(code, id) {
            if (!id.replace(/\\/g, '/').endsWith('/data/schema.json')) return null;
            const schema: Schema = JSON.parse(code);
            const types: Record<string, PageType> = {};
            for (const [name, type] of Object.entries(schema.types)) {
                if (!pageTypes.has(name)) continue;
                const pageType: PageType = { version: type.version };
                if (type.fields) pageType.fields = type.fields.map(pageField);
                if (type.missing) pageType.missing = type.missing;
                types[name] = pageType;
            }
            const enums: Schema['enums'] = {};
            for (const [name, schemaEnum] of Object.entries(schema.enums)) {
                if (pageEnums.has(name)) enums[name] = schemaEnum;
            }
            const base = { name: schema.base.name, fields: schema.base.fields.map(pageField) };
            return { code: JSON.stringify({ base, types, enums }), map: null };
        },
    };
}

/** Mount local save-watcher API & SSE inside Vite dev server. */
function localSavesApi(): Plugin {
    let api: ReturnType<typeof createApiMiddleware> | null = null;
    return {
        name: 'soko:local-saves-api',
        apply: 'serve',
        configureServer(server) {
            if (process.env.VITEST) return;
            api = createApiMiddleware();
            server.middlewares.use((req, res, next) => {
                api!.handler(req, res, next);
            });
            server.httpServer?.once('close', () => {
                api?.close();
                api = null;
            });
        },
    };
}

export default defineConfig({
    plugins: [schemaForPage(), localSavesApi()],
    server: {
        host: '127.0.0.1',
        port: 4173,
    },
    build: {
        target: 'es2022',
        outDir: 'dist',
    },
});
