/**
 * PATCH /match/:matchId/rounds/score over real HTTP: the window, the stored
 * adjustment, and its effect on round and match winners.
 */
import { afterAll, beforeAll, describe, expect, it } from 'bun:test';

/* eslint-disable @typescript-eslint/no-require-imports */
import * as Http from '../helpers/httpServer';
// Before anything opens a database connection.
Http.useTemporaryDatabase('accord-round-score');
/* eslint-enable @typescript-eslint/no-require-imports */

let booted: { server: any; origin: string; port: number };
let request: (method: string, path: string, options?: { token?: string; body?: unknown }) => Promise<{ status: number; body: any }>;

async function createUser(name: string): Promise<string> {
    const res = await request('POST', '/users', { body: { name } });
    expect(res.status).toBe(200);
    return res.body.data.api_token;
}

/** A started one-judge match: round 1 is open. */
async function startedMatch() {
    const master = await createUser('master');
    const judge  = await createUser('judge');
    const mat = (await request('POST', '/mats', { token: master, body: { name: 'Mat' } })).body.data.mat;
    const adminCode = mat.codes.find((c: { role: string }) => c.role === 'admin').code;
    expect((await request('POST', `/mat/${adminCode}/join`, { token: judge })).status).toBe(200);
    const created = (await request('POST', `/mat/${adminCode}/matches`, { token: master, body: { red: { name: 'Red' }, blue: { name: 'Blue' } } })).body.data.match;
    const started = await request('POST', `/match/${created.id}/start`, { token: master });
    expect(started.status).toBe(200);
    return { master, judge, match: started.body.data.match };
}

async function call(master: string, matchId: string, path: string) {
    const res = await request('POST', `/match/${matchId}${path}`, { token: master });
    expect(res.status).toBe(200);
    return res.body.data.match;
}

function setScore(token: string | undefined, matchId: string, body: object) {
    return request('PATCH', `/match/${matchId}/rounds/score`, { token, body });
}

/** `score` of a rendered round as `[red, blue]`. */
function scoreOf(match: any, roundIndex: number): [number, number] {
    const score = match.rounds[roundIndex].score;
    return [score[match.red_competitor.id], score[match.blue_competitor.id]];
}

beforeAll(async () => {
    await Http.migrate();
    booted = await Http.startServer();
    request = Http.makeClient(booted.origin);
}, 30000);

afterAll(() => booted?.server.close());

describe('PATCH /match/:matchId/rounds/score', () => {
    it('sets the totals of a paused round, and answers with the full match', async () => {
        const { master, match } = await startedMatch();
        await call(master, match.id, '/rounds/pause');

        const res = await setScore(master, match.id, { round_id: match.rounds[0].id, red: 3, blue: 1 });
        expect(res.status).toBe(200);
        expect(scoreOf(res.body.data.match, 0)).toEqual([3, 1]);
        expect(res.body.data.match.judges).toHaveLength(1);
        expect(res.body.data.match.rounds[0].paused).toBe(true);
    });

    it('stores the difference from the vote score; repeating the body changes nothing', async () => {
        const { master, match } = await startedMatch();
        const db = booted.server.db.$client;
        const roundId = match.rounds[0].id;
        // A closed 9 s control period for red (3 points): the round started a minute ago.
        const ago = (s: number) => new Date(Date.now() - s * 1000).toISOString();
        db.query('UPDATE rounds SET created_at = ? WHERE id = ?').run(ago(60), roundId);
        const judgeId = db.query('SELECT user_id FROM judges_matches WHERE match_id = ?').get(match.id).user_id;
        db.query(`INSERT INTO riding_time_votes (id, round_id, judge_id, competitor_id, ended_at, created_at, updated_at)
                  VALUES ('vote-1', ?, ?, ?, ?, ?, ?)`).run(roundId, judgeId, match.red_competitor.id, ago(21), ago(30), ago(21));
        await call(master, match.id, '/rounds/pause');

        const first = await setScore(master, match.id, { round_id: roundId, red: 5, blue: 2 });
        expect(scoreOf(first.body.data.match, 0)).toEqual([5, 2]);
        expect(db.query('SELECT red_adjustment, blue_adjustment FROM rounds WHERE id = ?').get(roundId))
            .toEqual({ red_adjustment: 2, blue_adjustment: 2 });

        const second = await setScore(master, match.id, { round_id: roundId, red: 5, blue: 2 });
        expect(scoreOf(second.body.data.match, 0)).toEqual([5, 2]);
        expect(db.query('SELECT red_adjustment, blue_adjustment FROM rounds WHERE id = ?').get(roundId))
            .toEqual({ red_adjustment: 2, blue_adjustment: 2 });

        const lower = await setScore(master, match.id, { round_id: roundId, red: 0, blue: 0 });
        expect(scoreOf(lower.body.data.match, 0)).toEqual([0, 0]);
        expect(db.query('SELECT red_adjustment FROM rounds WHERE id = ?').get(roundId)).toEqual({ red_adjustment: -3 });
    });

    it('refuses a running round with 400', async () => {
        const { master, match } = await startedMatch();
        const res = await setScore(master, match.id, { round_id: match.rounds[0].id, red: 1, blue: 0 });
        expect(res).toEqual({ status: 400, body: { data: { errors: { round_id: ['pause the round first'] } }, status: 'bad request' } });
    });

    it('sets an ended round during the break, and the result flips at once', async () => {
        const { master, match } = await startedMatch();
        const ended = await call(master, match.id, '/rounds/end');
        expect(ended.rounds[0].result.method.type).toBe('tie');

        const res = await setScore(master, match.id, { round_id: match.rounds[0].id, red: 0, blue: 4 });
        expect(res.status).toBe(200);
        expect(res.body.data.match.rounds[0].result).toEqual({
            winner: { id: match.blue_competitor.id, name: 'Blue' },
            method: { type: 'points', value: '4' },
        });
    });

    it('sets round 1 while round 2 is paused', async () => {
        const { master, match } = await startedMatch();
        await call(master, match.id, '/rounds/end');
        await call(master, match.id, '/rounds');
        await call(master, match.id, '/rounds/pause');

        const res = await setScore(master, match.id, { round_id: match.rounds[0].id, red: 2, blue: 0 });
        expect(res.status).toBe(200);
        expect(scoreOf(res.body.data.match, 0)).toEqual([2, 0]);
        expect(scoreOf(res.body.data.match, 1)).toEqual([0, 0]);
    });

    it('sets rounds after the match ended, and the match winner flips', async () => {
        const { master, match } = await startedMatch();
        for (let i = 0; i < 2; i++) {
            await call(master, match.id, '/rounds/end');
            await call(master, match.id, '/rounds');
        }
        const done = await call(master, match.id, '/rounds/end');
        expect(done.ended_at).not.toBeNull();
        expect(done.winner).toBeNull();

        const [r1, r2, r3] = done.rounds.map((r: { id: string }) => r.id);
        await setScore(master, match.id, { round_id: r1, red: 2, blue: 0 });
        await setScore(master, match.id, { round_id: r2, red: 0, blue: 2 });
        const redWins = await setScore(master, match.id, { round_id: r3, red: 1, blue: 0 });
        expect(redWins.body.data.match.winner).toEqual({ id: match.red_competitor.id, name: 'Red' });

        const blueWins = await setScore(master, match.id, { round_id: r3, red: 1, blue: 3 });
        expect(blueWins.status).toBe(200);
        expect(blueWins.body.data.match.winner).toEqual({ id: match.blue_competitor.id, name: 'Blue' });
    });

    it('answers 404 for a round of another match', async () => {
        const { master, match } = await startedMatch();
        const other = await startedMatch();
        await call(master, match.id, '/rounds/pause');
        const res = await setScore(master, match.id, { round_id: other.match.rounds[0].id, red: 1, blue: 0 });
        expect(res).toEqual({ status: 404, body: { data: { errors: { round_id: ['not found'] } }, status: 'not found' } });
    });

    it('refuses a judge and a request without a token with 401', async () => {
        const { master, judge, match } = await startedMatch();
        await call(master, match.id, '/rounds/pause');
        const body = { round_id: match.rounds[0].id, red: 1, blue: 0 };
        for (const token of [judge, undefined]) {
            expect(await setScore(token, match.id, body)).toEqual({ status: 401, body: { data: null, status: 'unauthorized' } });
        }
    });

    it('validates the body', async () => {
        const { master, match } = await startedMatch();
        const roundId = match.rounds[0].id;
        const errorsOf = async (body: object) => (await setScore(master, match.id, body)).body.data.errors;

        expect(await errorsOf({ red: 1, blue: 1 })).toEqual({ round_id: ['required'] });
        expect(await errorsOf({ round_id: roundId, blue: 1 })).toEqual({ red: ['required'] });
        for (const bad of [-1, 100, 1.5, '3', null]) {
            expect(await errorsOf({ round_id: roundId, red: 1, blue: bad })).toEqual({ blue: ['must be an integer from 0 to 99'] });
        }
    });
});
