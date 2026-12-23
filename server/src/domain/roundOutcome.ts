/**
 * A round's score and result from already-loaded rows: the vote score, the
 * master's adjustments on top, and the winner they decide.
 *
 * Pure: no imports outside `src/domain`. Callers do the loading.
 */
import { present } from './present';
import { RDojoKombatRules } from './rules';
import { getRoundResult } from './scoring';
import type { Competitor, Id, Judge, PauseInput, RoundResult, RoundScore, ScoredVoteInput } from './types';

const rules = RDojoKombatRules;

/** What scoring a round reads from its match. */
export interface ScoredMatch<C extends Competitor> {
    redCompetitor: C | null | undefined;
    blueCompetitor: C | null | undefined;
    judges: readonly Judge[];
    /** All of the match's rounds, in order. */
    rounds: ReadonlyArray<{ id: Id }>;
}

/** What scoring reads from a round. A vote's `created_at` is when it started. */
export interface ScoredRound {
    id: Id;
    ended_at: Date | null;
    declared_winner_id: Id | null;
    stoppage: boolean | null;
    red_adjustment: number;
    blue_adjustment: number;
    ridingTimeVotes: ReadonlyArray<Omit<ScoredVoteInput, 'started_at'> & { created_at: Date }>;
    pauses: readonly PauseInput[];
}

export interface RoundOutcome<C extends Competitor> extends RoundScore, RoundResult<C> {}

/** The last open pause, or null. */
export function currentPause<P extends { resumed_at?: Date | null }>(pauses: readonly P[]): P | null {
    return pauses.slice().reverse().find((p) => !p.resumed_at) || null;
}

/**
 * The round's score from votes alone, without the master's adjustments. An
 * open control period closes at `ended_at`, or at `now` while the round is open.
 */
export function roundVoteScore<C extends Competitor>(match: Omit<ScoredMatch<C>, 'rounds'>,
                                                     round: Pick<ScoredRound, 'ended_at' | 'ridingTimeVotes' | 'pauses'>,
                                                     now: Date): RoundScore {
    const red   = present(match.redCompetitor, 'the red competitor');
    const blue  = present(match.blueCompetitor, 'the blue competitor');
    const votes = round.ridingTimeVotes.map((vote) => ({ ...vote, started_at: vote.created_at }));
    return rules.scoreRound(red, blue, match.judges, votes, round.pauses, round.ended_at ?? now);
}

/**
 * The score (votes plus adjustments) and the result it decides. The score also
 * decides the tech fall, and through the round winners the match winner.
 */
export function roundOutcome<C extends Competitor>(match: ScoredMatch<C>, round: ScoredRound, now: Date): RoundOutcome<C> {
    const red         = present(match.redCompetitor, 'the red competitor');
    const blue        = present(match.blueCompetitor, 'the blue competitor');
    const roundNumber = match.rounds.findIndex((r) => r.id == round.id) + 1;

    const votesOnly = roundVoteScore(match, round, now);
    const redScore  = votesOnly.redScore + round.red_adjustment;
    const blueScore = votesOnly.blueScore + round.blue_adjustment;
    const { winner, method } = getRoundResult(rules, red, blue, redScore, blueScore, roundNumber, {
        ended:              Boolean(round.ended_at),
        declared_winner_id: round.declared_winner_id,
        stoppage:           round.stoppage,
    });
    return { redScore, blueScore, winner, method };
}
