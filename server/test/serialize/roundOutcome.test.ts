import { describe, expect, it } from 'bun:test';
import { matchWinner, roundOutcome, roundVoteScore } from '../../src/serialize';
import { hasReachedTechFallThreshold } from '../../src/workers/techFallTrackerWorker';

const T = (seconds: number) => new Date(Date.UTC(2026, 0, 1, 10, 0, seconds));

const red   = { id: 'red',   name: 'Red' } as any;
const blue  = { id: 'blue',  name: 'Blue' } as any;
const judge = { id: 'judge' };

function match(...rounds: object[]) {
    return { red_competitor_id: red.id, blue_competitor_id: blue.id, redCompetitor: red, blueCompetitor: blue, judges: [judge], rounds: rounds as { id: string }[] } as any;
}

/** One judge votes red from 0 to `voteEnd` (null = still open). */
function round(endedAt: Date | null, extra: object = {}, voteEnd: Date | null = null, id = 'r') {
    const vote = { id: `v-${id}`, round_id: id, judge_id: judge.id, competitor_id: red.id, created_at: T(0), ended_at: voteEnd };
    return {
        id, created_at: T(0), ended_at: endedAt, declared_winner_id: null, stoppage: null,
        red_adjustment: 0, blue_adjustment: 0, ridingTimeVotes: [vote], pauses: [], ...extra,
    } as any;
}

describe('roundOutcome', () => {
    it('scores an open round up to now', () => {
        const open = round(null);
        expect(roundOutcome(match(open), open, T(12)).redScore).toBe(4);
    });

    it('stops an ended round with a vote still open at its ended_at, however late it is read', () => {
        const ended = round(T(9));
        expect(roundOutcome(match(ended), ended, T(12)).redScore).toBe(3);
        expect(roundOutcome(match(ended), ended, T(600)).redScore).toBe(3);
    });
});

describe('roundOutcome with adjustments', () => {
    // Red has 3 points from votes, blue 0.
    it('adds the adjustments to the vote score; roundVoteScore leaves them out', () => {
        const ended = round(T(9), { red_adjustment: -1, blue_adjustment: 2 });
        expect(roundOutcome(match(ended), ended, T(9))).toMatchObject({ redScore: 2, blueScore: 2 });
        expect(roundVoteScore(match(ended), ended, T(9))).toEqual({ redScore: 3, blueScore: 0 });
    });

    it('an adjustment flips a points winner', () => {
        const ended = round(T(9), { blue_adjustment: 5 });
        const outcome = roundOutcome(match(ended), ended, T(9));
        expect(outcome.winner).toBe(blue);
        expect(outcome.method).toEqual({ type: 'points', value: '5' });
    });

    it('a tie becomes a win', () => {
        const tied = round(T(9), { blue_adjustment: 3 });
        expect(roundOutcome(match(tied), tied, T(9)).method.type).toBe('tie');
        const won = round(T(9), { blue_adjustment: 4 });
        expect(roundOutcome(match(won), won, T(9)).winner).toBe(blue);
    });

    it('a declared winner is unaffected', () => {
        const ended = round(T(9), { declared_winner_id: red.id, blue_adjustment: 20 });
        const outcome = roundOutcome(match(ended), ended, T(9));
        expect(outcome.winner).toBe(red);
        expect(outcome.method.type).toBe('submission');
        expect(outcome.blueScore).toBe(20);
    });

    it('an adjustment past the threshold reports a tech fall and trips the tech-fall check on an open round', () => {
        const ended = round(T(9), { blue_adjustment: 24 });
        expect(roundOutcome(match(ended), ended, T(9)).method).toEqual({ type: 'tech-fall', value: '24' });

        const open = round(null, { blue_adjustment: 23 }, T(0));
        expect(hasReachedTechFallThreshold(match(open), open, T(1))).toBe(false);
        const over = round(null, { blue_adjustment: 24 }, T(0));
        expect(hasReachedTechFallThreshold(match(over), over, T(1))).toBe(true);
    });

    it('an adjustment to an ended match flips the match winner', () => {
        const rounds = ['r1', 'r2', 'r3'].map((id) => round(T(9), {}, null, id));
        expect(matchWinner(match(...rounds), T(60))).toBe(red);
        rounds[1].blue_adjustment = 4;
        rounds[2].blue_adjustment = 4;
        expect(matchWinner(match(...rounds), T(60))).toBe(blue);
    });
});
