import { afterEach, beforeEach, describe, expect, it, setSystemTime } from 'bun:test';
/**
 * `startMatch` with rounds recorded as already played (a recreated match).
 */
import * as H from './support';
import { findMatchGraph, insertMatch } from '../../src/db/repositories/matches';
import { insertMat } from '../../src/db/repositories/mats';
import { insertUser } from '../../src/db/repositories/users';
import { startMatch } from '../../src/services/matchLifecycle';
import { serializeMatch } from '../../src/serialize';

const NOW = new Date('2026-01-01T12:00:00.000Z');
let db;

beforeEach(() => {
    setSystemTime(NOW);
    db = H.modernDb();
});

afterEach(() => {
    setSystemTime();
    db.$client.close();
});

async function newMatch() {
    const creator = await insertUser(db, { name: 'creator' });
    const red     = await insertUser(db, { name: 'red' });
    const blue    = await insertUser(db, { name: 'blue' });
    const mat     = await insertMat(db, { name: 'mat', creator_id: creator.id });
    return await insertMatch(db, { mat_id: mat.id, creator_id: creator.id, red_competitor_id: red.id, blue_competitor_id: blue.id });
}

describe('startMatch with completed rounds', () => {
    it('records each completed round as ended, in order, and opens the next round', async () => {
        const match = await newMatch();
        await startMatch(db, match, { completedRounds: [{ winner: 'red' }, { red_score: 2, blue_score: 5 }] });

        const graph = (await findMatchGraph(db, match.id))!;
        expect(graph.started_at).toEqual(NOW);
        expect(graph.rounds.map((r) => [r.created_at.toISOString(), r.ended_at?.toISOString() ?? null])).toEqual([
            ['2026-01-01T11:59:59.998Z', '2026-01-01T11:59:59.998Z'],
            ['2026-01-01T11:59:59.999Z', '2026-01-01T11:59:59.999Z'],
            ['2026-01-01T12:00:00.000Z', null],
        ]);
        expect(graph.rounds[0]).toMatchObject({ declared_winner_id: match.red_competitor_id, stoppage: false, red_adjustment: 0, blue_adjustment: 0 });
        expect(graph.rounds[1]).toMatchObject({ declared_winner_id: null, stoppage: null, red_adjustment: 2, blue_adjustment: 5 });

        const rounds = serializeMatch(graph, { includeRounds: true }).rounds!;
        expect(rounds.map((r) => [(r.result.winner as { id: string } | null)?.id ?? null, r.result.method.type])).toEqual([
            [match.red_competitor_id, 'submission'],
            [match.blue_competitor_id, 'points'],
            [null, null],
        ]);
        expect(rounds[2]).toMatchObject({ max_duration: 60, time_remaining: 60 });
    });

    it('a stoppage, a tie and a tech fall from scores', async () => {
        const match = await newMatch();
        await startMatch(db, match, { completedRounds: [{ winner: 'blue', stoppage: true }, {}] });
        const rounds = serializeMatch((await findMatchGraph(db, match.id))!, { includeRounds: true }).rounds!;
        expect(rounds.map((r) => r.result.method.type)).toEqual(['stoppage', 'tie', null]);

        const other = await newMatch();
        await startMatch(db, other, { completedRounds: [{ red_score: 24 }] });
        const [first] = serializeMatch((await findMatchGraph(db, other.id))!, { includeRounds: true }).rounds!;
        expect(first.result.method).toEqual({ type: 'tech-fall', value: '24' });
    });

    it('with no completed rounds opens round 1, as before', async () => {
        const match = await newMatch();
        await startMatch(db, match);
        const graph = (await findMatchGraph(db, match.id))!;
        expect(graph.rounds).toHaveLength(1);
        expect(graph.rounds[0].ended_at).toBeNull();
    });
});
