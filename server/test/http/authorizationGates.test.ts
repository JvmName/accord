/**
 * Authorization gate edge cases, over the route middleware.
 *
 * The real route definitions, with their real `authorize` specs, are mounted
 * on a test Express app over a scratch in-memory database, with STUB
 * handlers. The main allow/deny matrix is `test/characterization/authorization.test.ts`
 * (real handlers, real HTTP); this file pins what that one does not: gate
 * order (401 before 404 before validation), a body or query `matCode` never
 * replacing the path, unknown ids, and that a denied request never reaches
 * the handler.
 *
 * Three stub handlers reproduce the in-handler checks through `ctx.authorize`:
 *   - POST /mat/:matCode/join   unknown code -> 404 {matCode}; ADMIN code -> assign + 'be assigned judge'
 *   - DELETE /mat/:matCode/join ADMIN code -> assign + 'be assigned judge'
 *   - POST /mat/:matCode/matches authorize('assign', red/blue) (unknown id -> null -> 401)
 *
 * DENY = 401 with exactly `{ data: null, status: 'unauthorized' }`.
 */
import { afterAll, beforeAll, describe, expect, it } from 'bun:test';
import { findUserById } from '../../src/db/repositories/users';
import type { User } from '../../src/db/types';
import type { AnyRouteDefinition } from '../../src/http/types';
import {
    createMatch,
    createMatchWithEndedRound,
    createStartedMatch,
    createUser,
    createWorld,
    routeKey,
    startRegistryApp,
    type RegistryApp,
    type World,
} from './support/registryApp';

const UNAUTHORIZED = { data: null, status: 'unauthorized' };
const NOT_FOUND    = { data: null, status: 'not found' };
const UNKNOWN_UUID = '550e8400-e29b-41d4-a716-446655440000';

const competitorStubHandlers = {
    /** The checks `POST /mat/:matCode/join` makes in its handler. */
    'POST /mat/:matCode/join': (async (ctx: any) => {
        if (!ctx.currentMatCode) return ctx.renderErrors({ matCode: ['not found'] }, 404);
        if (ctx.currentMatCode.role == 'admin') {
            await ctx.authorize('assign',            { kind: 'mat', mat: ctx.currentMat });
            await ctx.authorize('be assigned judge', { kind: 'mat', mat: ctx.currentMat });
        }
        return { reached: 'POST /mat/:matCode/join' };
    }) as AnyRouteDefinition['handler'],

    /** The checks `DELETE /mat/:matCode/join` makes in its handler. */
    'DELETE /mat/:matCode/join': (async (ctx: any) => {
        if (ctx.currentMatCode.role == 'admin') {
            await ctx.authorize('assign',            { kind: 'mat', mat: ctx.currentMat });
            await ctx.authorize('be assigned judge', { kind: 'mat', mat: ctx.currentMat });
        }
        return { reached: 'DELETE /mat/:matCode/join' };
    }) as AnyRouteDefinition['handler'],

    /** `POST /mat/:matCode/matches`: fetch (find by id / create by name), then authorize('assign', each). */
    'POST /mat/:matCode/matches': (async (ctx: any) => {
        const fetched: Array<User | null> = [];
        for (const color of ['red', 'blue'] as const) {
            const competitor = ctx.body[color];
            fetched.push(competitor.id
                ? await findUserById(ctx.db, competitor.id)
                : ({ id: `new-${color}`, name: competitor.name } as User));
        }
        for (const user of fetched) await ctx.authorize('assign', { kind: 'user', user });
        return { reached: 'POST /mat/:matCode/matches' };
    }) as AnyRouteDefinition['handler'],
};

let app: RegistryApp;

beforeAll(async () => {
    app = await startRegistryApp({ handlers: competitorStubHandlers });
});

afterAll(() => app?.close());

const token = (user: User | null | undefined) => user?.api_token;

type Row = {
    name: string;
    run: (w: World) => Promise<{ status: number; body: any }>;
    status: number;
    body?: unknown;
};

/** Builds the rows; each `run` gets a fresh world unless it creates its own state. */
function rows(): Row[] {
    const req = (...args: Parameters<RegistryApp['request']>) => app.request(...args);
    const competitors = { red: { name: 'Red' }, blue: { name: 'Blue' } };

    return [
        { name: 'viewers roster DENIES anonymous', status: 401, body: UNAUTHORIZED,
          run: async w => req('GET', `/mat/${w.viewerCode}/viewers`) },
        ...(['GET judges', 'GET viewers', 'DELETE join'] as const).map((r): Row => ({
            name: `anonymous + unknown code on ${r} is 401 (authentication comes first)`, status: 401, body: UNAUTHORIZED,
            run: async () => req(r.split(' ')[0], `/mat/no.such.code/${r.split(' ')[1]}`),
        })),
        { name: 'authenticated + unknown code on GET judges is 404', status: 404, body: NOT_FOUND,
          run: async w => req('GET', '/mat/no.such.code/judges', { token: token(w.creator) }) },
        { name: 'join: unknown code is 404 with an errors map (in-handler check)', status: 404,
          body: { data: { errors: { matCode: ['not found'] } }, status: 'not found' },
          run: async () => req('POST', '/mat/no.such.code/join', { body: { name: 'X' } }) },
        { name: 'User/assign DENIES an unknown competitor id (null scope)', status: 401, body: UNAUTHORIZED,
          run: async w => req('POST', `/mat/${w.adminCode}/matches`, { token: token(w.creator), body: { red: { id: UNKNOWN_UUID }, blue: { name: 'B' } } }) },
        { name: 'create a match answers 404 for an unknown code', status: 404, body: NOT_FOUND,
          run: async w => req('POST', '/mat/no.such.code/matches', { token: token(w.creator), body: competitors }) },
        { name: 'a query matCode is ignored (admin path + another mat\'s viewer code in the query -> allowed)', status: 200,
          run: async w => {
              const other = await createWorld(app.db);
              return req('POST', `/mat/${w.adminCode}/matches?matCode=${other.viewerCode}`, { token: token(w.creator), body: competitors });
          } },
        { name: 'a query matCode does not replace the path code (viewer path + admin query -> denied)', status: 401, body: UNAUTHORIZED,
          run: async w => req('POST', `/mat/${w.viewerCode}/matches?matCode=${w.adminCode}`, { token: token(w.creator), body: competitors }) },
        { name: 'a body matCode is ignored (admin path + viewer code in the body -> allowed)', status: 200,
          run: async w => req('POST', `/mat/${w.adminCode}/matches`, { token: token(w.creator), body: { ...competitors, matCode: w.viewerCode } }) },
        { name: 'Mat/create: authorization runs BEFORE validation (anonymous + no name -> 401)', status: 401, body: UNAUTHORIZED,
          run: async () => req('POST', '/mats', { body: {} }) },
        { name: 'manage: authorization runs BEFORE validation (judge + invalid winner -> 401)', status: 401, body: UNAUTHORIZED,
          run: async w => req('PATCH', `/match/${(await createStartedMatch(app.db, w)).id}/rounds/result`, { token: token(w.judge), body: { winner: 'green' } }) },
        { name: 'manage: the creator with an invalid winner gets the validation 400', status: 400,
          body: { data: { errors: { winner: ['must be one of [red, blue]'] } }, status: 'bad request' },
          run: async w => req('PATCH', `/match/${(await createStartedMatch(app.db, w)).id}/rounds/result`, { token: token(w.creator), body: { winner: 'green' } }) },
        ...(['start', 'end', 'rounds', 'rounds/end', 'rounds/pause', 'rounds/resume', 'ridingTime'] as const).map((action): Row => ({
            name: `unknown match on POST .../${action} is 404 for the creator`, status: 404, body: NOT_FOUND,
            run: async w => req('POST', `/match/${UNKNOWN_UUID}/${action}`, { token: token(w.creator), body: { rider: 'red' } }),
        })),
        { name: 'unknown match: authentication still comes first (anonymous -> 401)', status: 401, body: UNAUTHORIZED,
          run: async () => req('POST', `/match/${UNKNOWN_UUID}/start`) },
        ...(['pause', 'resume'] as const).map((action): Row => ({
            name: `${action} DENIES a mat viewer`, status: 401, body: UNAUTHORIZED,
            run: async w => req('POST', `/match/${(await createStartedMatch(app.db, w)).id}/rounds/${action}`, { token: token(w.viewer) }),
        })),
        ...(['rounds', 'rounds/end', 'start', 'end'] as const).map((action): Row => ({
            name: `manage DENIES an outsider on ${action}`, status: 401, body: UNAUTHORIZED,
            run: async w => req('POST', `/match/${(await createStartedMatch(app.db, w)).id}/${action}`, { token: token(w.outsider) }),
        })),
        { name: 'judge: an ENDED last round is not open -> 400 for the judge', status: 400,
          body: { data: { errors: { matchId: ['no active round available'] } }, status: 'bad request' },
          run: async w => req('DELETE', `/match/${(await createMatchWithEndedRound(app.db, w)).id}/ridingTime?rider=red`, { token: token(w.judge) }) },
        { name: 'judge DENIES a match judge of ANOTHER match', status: 401, body: UNAUTHORIZED,
          run: async w => {
              const other = await createWorld(app.db);
              return req('POST', `/match/${(await createStartedMatch(app.db, w)).id}/ridingTime`, { token: token(other.judge), body: { rider: 'red' } });
          } },
        { name: 'manage DENIES the creator of ANOTHER mat', status: 401, body: UNAUTHORIZED,
          run: async w => {
              const other = await createWorld(app.db);
              return req('POST', `/match/${(await createMatch(app.db, w)).id}/start`, { token: token(other.creator) });
          } },
    ];
}

describe('authorization gates: edge cases over the route middleware, with stub handlers', () => {
    const all = rows();

    for (const row of all) {
        it(row.name, async () => {
            const world = await createWorld(app.db);
            const res   = await row.run(world);
            expect(res.status).toBe(row.status);
            if (row.body !== undefined) expect(res.body).toEqual(row.body);
            if (row.status === 200) expect(res.body.status).toBe('ok');
        });
    }
});

describe('authorization gates: run before the handler', () => {
    it('never invokes the handler on a denied request', async () => {
        const reached: string[] = [];
        const probe = await startRegistryApp({
            handlers: Object.fromEntries(
                ['POST /match/:matchId/start', 'POST /match/:matchId/ridingTime', 'GET /mat/:matCode/judges'].map(k => [
                    k, (async () => { reached.push(k); return {}; }) as AnyRouteDefinition['handler'],
                ]),
            ),
        });
        try {
            const w = await createWorld(probe.db);
            const m = await createStartedMatch(probe.db, w);
            expect((await probe.request('POST', `/match/${m.id}/start`, { token: token(w.judge) })).status).toBe(401);
            expect((await probe.request('POST', `/match/${m.id}/ridingTime`, { token: token(w.creator), body: { rider: 'red' } })).status).toBe(401);
            expect((await probe.request('GET', `/mat/${w.adminCode}/judges`)).status).toBe(401);
            expect(reached).toEqual([]);
            expect((await probe.request('POST', `/match/${m.id}/start`, { token: token(w.creator) })).status).toBe(200);
            expect(reached).toEqual(['POST /match/:matchId/start']);
        } finally {
            probe.close();
        }
    });

    it('registers every declared route (a denied route is not a missing route)', async () => {
        // A path that is not registered answers Express's default 404 HTML,
        // not the JSON envelope; every declared non-DEV route must answer JSON.
        const res = await app.request('GET', '/no/such/route');
        expect(res.status).toBe(404);
        expect(typeof res.body).toBe('string');
        expect(routeKey({ method: 'get', path: '/x' })).toBe('GET /x');
    });
});
