/**
 * The route table, and the authorization each route declares.
 *
 * `test/fixtures/route-table.txt` (`{param}` form) is the list of routes. The
 * typed registry must declare exactly those (`liveRoutes.test.ts` checks the
 * running application's router). The per-route authorization table is a SECURITY BOUNDARY: a route
 * declared with a weaker level would be a silent downgrade.
 */
import { describe, expect, it } from 'bun:test';
import fs from 'fs';
import path from 'path';
import { routeResponses } from '../../src/contract/responses';
import { NotImplementedError } from '../../src/http/errors';
import { isPlaceholder, notImplemented } from '../../src/http/route';
import { assertImplemented } from '../../src/http/router';
import { routes } from '../../src/http/routes';
import type { AuthorizeSpec } from '../../src/http/types';

const ARTIFACT = path.join(__dirname, '..', 'fixtures', 'route-table.txt');

const toOpenApiPath = (p: string) => p.replace(/:(\w+)/g, '{$1}');
const key = (r: { method: string; path: string }) => `${r.method.toUpperCase()} ${r.path}`;

function artifactLines(): string[] {
    return fs.readFileSync(ARTIFACT, 'utf8')
        .split('\n')
        .map(l => l.trim())
        .filter(l => l && !l.startsWith('TOTAL:'))
        .sort();
}

/**
 * THE per-route authorization table. See `src/http/types.ts` (AuthorizeSpec)
 * for the expansion of each variant.
 */
const EXPECTED_AUTHORIZATION: Record<string, { authorize: AuthorizeSpec }> = {
    'GET /':                               { authorize: { scope: 'none', level: 'public' } },
    'GET /system/healthCheck':             { authorize: { scope: 'none', level: 'public' } },
    'GET /docs':                           { authorize: { scope: 'none', level: 'public' } },
    'GET /docs.json':                      { authorize: { scope: 'none', level: 'public' } },
    'GET /async-docs.json':                { authorize: { scope: 'none', level: 'public' } },
    'POST /users':                         { authorize: { scope: 'none', level: 'public' } },
    'POST /mats':                          { authorize: { scope: 'newMat', level: 'create' } },
    'GET /mat/:matId':                     { authorize: { scope: 'mat', level: 'view' } },
    'POST /mat/:matCode/join':             { authorize: { scope: 'matCode', level: 'public' } },
    'DELETE /mat/:matCode/join':           { authorize: { scope: 'matCode', level: 'view' } },
    'GET /mat/:matCode/judges':            { authorize: { scope: 'matCode', level: 'view' } },
    'GET /mat/:matCode/viewers':           { authorize: { scope: 'matCode', level: 'view' } },
    'POST /mat/:matCode/matches':          { authorize: { scope: 'matCode', level: 'create a match' } },
    'GET /match/:matchId':                 { authorize: { scope: 'match', level: 'view' } },
    'POST /match/:matchId/start':          { authorize: { scope: 'match', level: 'manage' } },
    'POST /match/:matchId/end':            { authorize: { scope: 'match', level: 'manage' } },
    'POST /match/:matchId/rounds':         { authorize: { scope: 'match', level: 'manage' } },
    'POST /match/:matchId/rounds/end':     { authorize: { scope: 'match', level: 'manage' } },
    'PATCH /match/:matchId/rounds/result': { authorize: { scope: 'match', level: 'manage' } },
    'POST /match/:matchId/rounds/pause':   { authorize: { scope: 'match', level: 'pause' } },
    'POST /match/:matchId/rounds/resume':  { authorize: { scope: 'match', level: 'pause' } },
    'POST /match/:matchId/ridingTime':     { authorize: { scope: 'match', level: 'judge', round: 'open' } },
    'DELETE /match/:matchId/ridingTime':   { authorize: { scope: 'match', level: 'judge', round: 'open' } },
};

describe('route registry: route table', () => {
    const declared = routes.map(key).sort();

    it('declares exactly the baseline (23 routes, `{param}` form)', () => {
        expect(routes.map(r => `${r.method.toUpperCase()} ${toOpenApiPath(r.path)}`).sort()).toEqual(artifactLines());
        expect(routes).toHaveLength(23);
    });

    it('declares the docs routes, and only those, as development-only', () => {
        expect(routes.filter(r => r.devOnly).map(key).sort())
            .toEqual(['GET /async-docs.json', 'GET /docs', 'GET /docs.json']);
    });

    it('has no duplicate (method, path) pairs', () => {
        expect(new Set(declared).size).toBe(declared.length);
    });

    it('uses literal Express paths whose params schema declares exactly the path parameters', () => {
        for (const route of routes) {
            const pathParams = [...route.path.matchAll(/:(\w+)/g)].map(m => m[1]).sort();
            const schemaKeys = Object.keys((route.request.params as { shape?: object }).shape ?? {}).sort();
            expect({ route: key(route), params: schemaKeys }).toEqual({ route: key(route), params: pathParams });
        }
    });
});

describe('route registry: per-route authorization (SECURITY BOUNDARY)', () => {
    it('has an expected authorization for every declared route and no extra rows', () => {
        expect(Object.keys(EXPECTED_AUTHORIZATION).sort()).toEqual(routes.map(key).sort());
    });

    it('declares on every route exactly the expected authorization', () => {
        for (const route of routes) {
            expect({ route: key(route), authorize: route.authorize })
                .toEqual({ route: key(route), authorize: EXPECTED_AUTHORIZATION[key(route)].authorize });
        }
    });

    it('leaves only the intended public routes unauthenticated', () => {
        // Routes that run NO user check before the handler. POST /mat/:matCode/join
        // and GET /mat/:matId are public on purpose.
        const unauthenticated = routes
            .filter(r => r.authorize.level === 'public' || (r.authorize.scope === 'mat' && r.authorize.level === 'view'))
            .map(key)
            .sort();
        expect(unauthenticated).toEqual([
            'GET /',
            'GET /async-docs.json',
            'GET /docs',
            'GET /docs.json',
            'GET /mat/:matId',
            'GET /system/healthCheck',
            'POST /mat/:matCode/join',
            'POST /users',
        ]);
    });
});

describe('route registry: response schemas and placeholders', () => {
    it('uses the success envelope from `routeResponses` for every envelope route', () => {
        for (const route of routes.filter(r => r.render === 'envelope')) {
            const contractKey = `${route.method.toUpperCase()} ${toOpenApiPath(route.path)}` as keyof typeof routeResponses;
            expect(routeResponses[contractKey]).toBeDefined();
            expect(route.response === routeResponses[contractKey]).toBe(true);
        }
    });

    it('renders the DEV-only docs routes raw (json/html), not enveloped', () => {
        expect(Object.fromEntries(routes.filter(r => r.render !== 'envelope').map(r => [key(r), r.render]))).toEqual({
            'GET /async-docs.json': 'json',
            'GET /docs':            'html',
            'GET /docs.json':       'json',
        });
    });

    it('has a real handler on every route, and refuses to mount a placeholder', async () => {
        for (const route of routes) {
            expect({ route: key(route), placeholder: isPlaceholder(route.handler) }).toEqual({ route: key(route), placeholder: false });
        }
        expect(() => assertImplemented(routes)).not.toThrow();

        const halfWritten = { ...routes[0], handler: notImplemented('14') };
        expect(() => assertImplemented([...routes, halfWritten])).toThrow('GET / has no handler');
        let thrown: unknown;
        try {
            await halfWritten.handler();
        } catch (err) {
            thrown = err;
        }
        expect(thrown).toBeInstanceOf(NotImplementedError);
    });
});

describe('route registry: no reflection', () => {
    function sourceFiles(dir: string): string[] {
        return fs.readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
            const full = path.join(dir, entry.name);
            return entry.isDirectory() ? sourceFiles(full) : full.endsWith('.ts') ? [full] : [];
        });
    }

    it('src/http has no readdirSync, prototype scanning or string-keyed method dispatch', () => {
        const files = sourceFiles(path.join(__dirname, '..', '..', 'src', 'http'));
        expect(files.length).toBeGreaterThan(5);
        for (const file of files) {
            const code = fs.readFileSync(file, 'utf8')
                // comments may NAME the old mechanisms; only code is checked
                .replace(/\/\*[\s\S]*?\*\//g, '')
                .replace(/^\s*\/\/.*$/gm, '');
            expect({ file, readdir: /readdir/.test(code) }).toEqual({ file, readdir: false });
            expect({ file, proto: /getOwnPropertyNames|\.prototype\b/.test(code) }).toEqual({ file, proto: false });
            expect({ file, dispatch: /\[\s*['"`]_['"`]\s*\+|app\[\s*\w+\s*\]/.test(code) }).toEqual({ file, dispatch: false });
        }
    });
});

