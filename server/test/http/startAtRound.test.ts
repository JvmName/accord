/**
 * POST /match/:matchId/start with `completed_rounds`: a recreated match
 * starting at a later round, over real HTTP.
 */
import { afterAll, beforeAll, describe, expect, it } from 'bun:test';

/* eslint-disable @typescript-eslint/no-require-imports */
import * as Http from '../helpers/httpServer';
// Before anything opens a database connection.
Http.useTemporaryDatabase('accord-start-at-round');
/* eslint-enable @typescript-eslint/no-require-imports */

let booted: { server: any; origin: string; port: number };
let request: (method: string, path: string, options?: { token?: string; body?: unknown }) => Promise<{ status: number; body: any }>;

async function newMatch() {
    const master = (await request('POST', '/users', { body: { name: 'master' } })).body.data.api_token;
    const mat = (await request('POST', '/mats', { token: master, body: { name: 'Mat' } })).body.data.mat;
    const adminCode = mat.codes.find((c: { role: string }) => c.role === 'admin').code;
    const match = (await request('POST', `/mat/${adminCode}/matches`, { token: master, body: { red: { name: 'Red' }, blue: { name: 'Blue' } } })).body.data.match;
    return { master, match };
}

const start = (token: string, matchId: string, body?: unknown) => request('POST', `/match/${matchId}/start`, { token, body });

beforeAll(async () => {
    await Http.migrate();
    booted = await Http.startServer();
    request = Http.makeClient(booted.origin);
}, 30000);

afterAll(() => booted?.server.close());

describe('POST /match/:matchId/start', () => {
    it('with no body starts at round 1', async () => {
        const { master, match } = await newMatch();
        const res = await start(master, match.id);
        expect(res.status).toBe(200);
        expect(res.body.data.match.rounds).toHaveLength(1);
        expect(res.body.data.match.rounds[0].ended_at).toBeNull();
    });

    it('with completed rounds records their results and opens the next round', async () => {
        const { master, match } = await newMatch();
        const res = await start(master, match.id, { completed_rounds: [{ winner: 'red' }, { red_score: 2, blue_score: 5 }] });
        expect(res.status).toBe(200);

        const rounds = res.body.data.match.rounds;
        const red  = { id: match.red_competitor.id, name: 'Red' };
        const blue = { id: match.blue_competitor.id, name: 'Blue' };
        expect(rounds.map((r: any) => r.result)).toEqual([
            { winner: red,  method: { type: 'submission', value: null } },
            { winner: blue, method: { type: 'points', value: '5' } },
            { winner: null, method: { type: null, value: null } },
        ]);
        expect(rounds[1].score).toEqual({ [red.id]: 2, [blue.id]: 5 });
        expect(rounds[2]).toMatchObject({ ended_at: null, max_duration: 60 });
        expect(res.body.data.match.break_started_at).toBeNull();
    });

    it('refuses 3 completed rounds with 400, and leaves the match unstarted', async () => {
        const { master, match } = await newMatch();
        const res = await start(master, match.id, { completed_rounds: [{}, {}, {}] });
        expect(res).toEqual({ status: 400, body: { data: { errors: { completed_rounds: ['must have at most 2 rounds'] } }, status: 'bad request' } });
        expect((await request('GET', `/match/${match.id}`, { token: master })).body.data.match.started_at).toBeNull();
    });

    it('refuses a stoppage without a winner, and a score out of range, with 400', async () => {
        const { master, match } = await newMatch();
        const res = await start(master, match.id, { completed_rounds: [{ stoppage: true }, { winner: 'red', blue_score: 100 }] });
        expect(res).toEqual({ status: 400, body: { data: { errors: {
            'completed_rounds.0.stoppage':   ['needs a winner'],
            'completed_rounds.1.blue_score': ['must be an integer from 0 to 99'],
        } }, status: 'bad request' } });
    });
});
