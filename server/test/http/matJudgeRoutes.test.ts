/**
 * DELETE /mat/:matCode/judges/:userId: the mat's creator removes a judge.
 */
import { afterAll, beforeAll, describe, expect, it } from 'bun:test';

import * as Http from '../helpers/httpServer';
// Before anything opens a database connection.
Http.useTemporaryDatabase('accord-mat-judge-routes');

const UNAUTHORIZED = { status: 401, body: { data: null, status: 'unauthorized' } };

let booted: { server: any; origin: string; port: number };
let request: (method: string, path: string, options?: { token?: string; body?: unknown }) => Promise<{ status: number; body: any }>;

async function createUser(name: string): Promise<{ id: string; token: string }> {
    const res = await request('POST', '/users', { body: { name } });
    expect(res.status).toBe(200);
    return { id: res.body.data.user.id, token: res.body.data.api_token };
}

/** A mat created by `master` with two judges who joined with the admin code. */
async function createMat() {
    const master = await createUser('master');
    const judges = [await createUser('judge a'), await createUser('judge b')];
    const mat = (await request('POST', '/mats', { token: master.token, body: { name: 'Mat', judge_count: 2 } })).body.data.mat;
    const adminCode  = mat.codes.find((c: { role: string }) => c.role === 'admin').code;
    const viewerCode = mat.codes.find((c: { role: string }) => c.role === 'viewer').code;
    for (const judge of judges) expect((await request('POST', `/mat/${adminCode}/join`, { token: judge.token })).status).toBe(200);
    return { master, judges, mat, adminCode, viewerCode };
}

const ids = (users: Array<{ id: string }>) => users.map(user => user.id).sort();

beforeAll(async () => {
    await Http.migrate();
    booted = await Http.startServer();
    request = Http.makeClient(booted.origin);
}, 30000);

afterAll(() => booted?.server.close());

describe('DELETE /mat/:matCode/judges/:userId', () => {
    const openVotes = (userId: string) => booted.server.db.$client
        .query('SELECT count(*) AS n FROM riding_time_votes WHERE judge_id = ? AND ended_at IS NULL').get(userId).n;

    it('removes the judge from the mat and the match in progress, ending their open vote', async () => {
        const { master, judges, adminCode } = await createMat();
        const [removed, kept] = judges;
        const created = await request('POST', `/mat/${adminCode}/matches`, { token: master.token, body: { red: { name: 'Red' }, blue: { name: 'Blue' } } });
        const matchId = created.body.data.match.id;
        expect((await request('POST', `/match/${matchId}/start`, { token: master.token })).status).toBe(200);
        expect((await request('POST', `/match/${matchId}/ridingTime`, { token: removed.token, body: { rider: 'red' } })).status).toBe(200);
        expect(openVotes(removed.id)).toBe(1);

        const res = await request('DELETE', `/mat/${adminCode}/judges/${removed.id}`, { token: master.token });

        expect(res.status).toBe(200);
        expect(res.body).toEqual({ data: { judges: [{ id: kept.id, name: 'judge b' }] }, status: 'ok' });
        expect(openVotes(removed.id)).toBe(0);
        const match = (await request('GET', `/match/${matchId}`, { token: master.token })).body.data.match;
        expect(ids(match.judges)).toEqual([kept.id]);
        const matJudges = (await request('GET', `/mat/${adminCode}/judges`, { token: master.token })).body.data.judges;
        expect(ids(matJudges)).toEqual([kept.id]);
    });

    it('removes the judge from the mat when no match is in progress', async () => {
        const { master, judges, adminCode } = await createMat();

        const res = await request('DELETE', `/mat/${adminCode}/judges/${judges[0].id}`, { token: master.token });

        expect(res.status).toBe(200);
        expect(ids(res.body.data.judges)).toEqual([judges[1].id]);
    });

    it('accepts the viewer code too: the creator, not the code, is what is checked', async () => {
        const { master, judges, viewerCode } = await createMat();

        const res = await request('DELETE', `/mat/${viewerCode}/judges/${judges[0].id}`, { token: master.token });

        expect(res.status).toBe(200);
        expect(ids(res.body.data.judges)).toEqual([judges[1].id]);
    });

    it('refuses a judge holding the admin code with 401 and removes nobody', async () => {
        const { master, judges, adminCode } = await createMat();

        const res = await request('DELETE', `/mat/${adminCode}/judges/${judges[1].id}`, { token: judges[0].token });

        expect(res).toEqual(UNAUTHORIZED);
        const matJudges = (await request('GET', `/mat/${adminCode}/judges`, { token: master.token })).body.data.judges;
        expect(ids(matJudges)).toEqual(ids(judges));
    });

    it('refuses a judge removing themselves with 401: leaving is DELETE /mat/:matCode/join', async () => {
        const { judges, adminCode } = await createMat();
        expect(await request('DELETE', `/mat/${adminCode}/judges/${judges[0].id}`, { token: judges[0].token })).toEqual(UNAUTHORIZED);
    });

    it('refuses a request without a token with 401, whether or not the code exists', async () => {
        const { judges, adminCode } = await createMat();
        expect(await request('DELETE', `/mat/${adminCode}/judges/${judges[0].id}`)).toEqual(UNAUTHORIZED);
        expect(await request('DELETE', `/mat/no.such.code/judges/${judges[0].id}`)).toEqual(UNAUTHORIZED);
    });

    it('answers 404 for a code that names no mat', async () => {
        const { master, judges } = await createMat();
        const res = await request('DELETE', `/mat/no.such.code/judges/${judges[0].id}`, { token: master.token });
        expect(res).toEqual({ status: 404, body: { data: null, status: 'not found' } });
    });

    it('answers 404 for a user who is not a judge of the mat', async () => {
        const { master, adminCode } = await createMat();
        const stranger = await createUser('stranger');

        for (const userId of [stranger.id, master.id, 'not-a-user']) {
            const res = await request('DELETE', `/mat/${adminCode}/judges/${userId}`, { token: master.token });
            expect(res).toEqual({ status: 404, body: { data: { errors: { userId: ['not a judge of this mat'] } }, status: 'not found' } });
        }
    });
});
