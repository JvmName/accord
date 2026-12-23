/**
 * Mat membership routes: join or leave a mat with a mat code, list its judges
 * and viewers. The admin code makes the caller a judge (of the mat, and of the
 * match in progress if there is one); the viewer code makes them a viewer.
 */
import * as MatCodes from '../../domain/matCode';
import { present } from '../../domain/present';
import { logger } from '../../../lib/logger';
import { routeResponses } from '../../contract/responses';
import { joinMatRequestSchema } from '../../contract/requests';
import { addMatchJudge, findMatchJudges, removeMatchJudge } from '../../db/repositories/matches';
import {
    addMatJudge,
    addMatViewer,
    findIncompleteMatchesForMat,
    findMatJudges,
    findMatViewers,
    removeMatJudge,
    removeMatViewer,
} from '../../db/repositories/mats';
import { findMatchRounds } from '../../db/repositories/rounds';
import { insertUser } from '../../db/repositories/users';
import { findOpenVoteForJudge } from '../../db/repositories/votes';
import type { DbOrTx } from '../../db/repositories/internal';
import type { Mat, MatCode, User } from '../../db/types';
import { serializeMat, serializeUser, serializeUsers } from '../../serialize';
import { endVote } from '../../services/ridingTimeVotes';
import type { Rendered } from '../envelope';
import type { Subject } from '../permissions';
import { defineRoute } from '../route';
import type { ContextHelpers } from '../types';
import { joinMatBody, matCodeParams, matJudgeParams } from './requests';

/** The part of a handler context the membership commands use. */
export type MembershipContext = Pick<ContextHelpers, 'db' | 'authorize' | 'renderErrors'> & {
    currentMat: Mat;
    currentMatCode: MatCode | null;
};

/** The first started match among the mat's incomplete matches, in insertion order (not by `created_at`). */
async function matchInProgress(db: DbOrTx, mat: Mat) {
    const incompleteMatches = await findIncompleteMatchesForMat(db, mat.id);
    return incompleteMatches.find(match => Boolean(match.started_at));
}

/**
 * Makes `user` a judge of the mat and of the match in progress. A match in
 * progress with exactly one judge refuses a second one (it would change the
 * consensus threshold from 1 to 2 mid-match), but only AFTER the user was
 * added to the mat's judges, and that addition stays.
 */
export async function addAsJudge(ctx: MembershipContext, user: User): Promise<Rendered | null> {
    const mat = ctx.currentMat;
    // The permission is evaluated for the user being added, who may have just
    // been created for this request.
    const subject: Subject = { user, matCode: ctx.currentMatCode };
    await ctx.authorize('assign',            { kind: 'mat', mat } as const, subject);
    await ctx.authorize('be assigned judge', { kind: 'mat', mat } as const, subject);

    const judges = await findMatJudges(ctx.db, mat.id);
    if (!judges.some(judge => judge.id == user.id)) {
        await addMatJudge(ctx.db, mat.id, user.id);
        logger.info(`Judge added: user=${user.id} mat=${mat.id}`);
    }

    const activeMatch = await matchInProgress(ctx.db, mat);
    if (activeMatch) {
        const matchJudges = await findMatchJudges(ctx.db, activeMatch.id);
        if (matchJudges.length === 1) {
            return ctx.renderErrors({ matCode: ['cannot join a solo match in progress'] });
        }
        if (!matchJudges.some(judge => judge.id == user.id)) {
            await addMatchJudge(ctx.db, activeMatch.id, user.id);
        }
    }
    return null;
}

/** Makes `user` a viewer of the mat; a second join with the viewer code is refused. */
export async function addAsViewer(ctx: MembershipContext, user: User): Promise<Rendered | null> {
    const mat = ctx.currentMat;
    const viewers = await findMatViewers(ctx.db, mat.id, { userId: user.id });
    if (viewers.length) {
        return ctx.renderErrors({ matCode: ['user is already a viewer'] });
    }
    await addMatViewer(ctx.db, mat.id, user.id);
    logger.info(`Viewer added: user=${user.id} mat=${mat.id}`);
    return null;
}

/**
 * Removes a judge from the mat. While a match is in progress, the judge's open
 * riding-time vote in the open round is ended first, then they are removed
 * from that match's judges.
 */
async function removeJudge(db: DbOrTx, mat: Mat, userId: string): Promise<void> {
    const currentMatch = await matchInProgress(db, mat);
    if (currentMatch) {
        const rounds = await findMatchRounds(db, currentMatch.id);
        const openRound = rounds.find(round => !round.ended_at);
        if (openRound) {
            const activeVote = await findOpenVoteForJudge(db, openRound.id, userId);
            if (activeVote) await endVote(db, activeVote);
        }
        await removeMatchJudge(db, currentMatch.id, userId);
    }

    await removeMatJudge(db, mat.id, userId);
    logger.info(`Judge removed: user=${userId} mat=${mat.id}`);
}

/** Removes `user` from the mat in the role of the code used. */
export async function removeUser(ctx: MembershipContext, user: User, role: string): Promise<void> {
    const mat = ctx.currentMat;
    if (role == MatCodes.ROLES.ADMIN) {
        await ctx.authorize('assign',            { kind: 'mat', mat } as const);
        await ctx.authorize('be assigned judge', { kind: 'mat', mat } as const);

        await removeJudge(ctx.db, mat, user.id);
    } else {
        await removeMatViewer(ctx.db, mat.id, user.id);
        logger.info(`Viewer removed: user=${user.id} mat=${mat.id}`);
    }
}

/**
 * No authentication: a caller without a (valid) token is created as a user,
 * named `name` or "Anonymous", and gets that user's api token back. Unknown
 * code -> 404 with an `errors` object.
 */
export const postMatJoin = defineRoute({
    method:    'post',
    path:      '/mat/:matCode/join',
    authorize: { scope: 'matCode', level: 'public' },
    request:   { params: matCodeParams, body: joinMatBody },
    response:  routeResponses['POST /mat/{matCode}/join'],
    tags:      ['mat/users'],
    openapi:   { description: 'Join a mat as a viewer or judge using a mat code', body: joinMatRequestSchema, errors: [400, 404] },
    handler: async ctx => {
        const matCode = ctx.currentMatCode;
        const mat     = ctx.currentMat;
        // A code whose mat row is gone is as unknown as a code that does not exist.
        if (!matCode || !mat) return ctx.renderErrors({ matCode: ['not found'] }, 404);
        const membership = { ...ctx, currentMat: mat };

        let user = ctx.currentUser;
        if (!user) {
            // A blank or missing name joins as Anonymous.
            user = await insertUser(ctx.db, { name: ctx.body.name || 'Anonymous' });
        }

        const refused = matCode.role == MatCodes.ROLES.ADMIN
            ? await addAsJudge(membership, user)
            : await addAsViewer(membership, user);
        if (refused) return refused;

        const judges = await findMatJudges(ctx.db, mat.id);
        return { mat: serializeMat(mat, { judges }), user: serializeUser(user), api_token: user.api_token };
    },
});

/**
 * Authenticated. An unknown code answers 404 even without a token; a known
 * code without a token answers 401.
 */
export const deleteMatJoin = defineRoute({
    method:    'delete',
    path:      '/mat/:matCode/join',
    authorize: { scope: 'matCode', level: 'view' },
    request:   { params: matCodeParams },
    response:  routeResponses['DELETE /mat/{matCode}/join'],
    tags:      ['mat/users'],
    openapi:   { description: 'Leave a mat (remove self as viewer or judge)' },
    handler: async ctx => {
        // Validation only lets a mat code through, so the code is resolved.
        const matCode = present(ctx.currentMatCode, 'the mat code');
        await removeUser(ctx, ctx.currentUser, matCode.role);

        const judges = await findMatJudges(ctx.db, ctx.currentMat.id);
        return { mat: serializeMat(ctx.currentMat, { judges }) };
    },
});

/** Any authenticated user. */
export const getMatJudges = defineRoute({
    method:    'get',
    path:      '/mat/:matCode/judges',
    authorize: { scope: 'matCode', level: 'view' },
    request:   { params: matCodeParams },
    response:  routeResponses['GET /mat/{matCode}/judges'],
    tags:      ['mat/users'],
    openapi:   { description: 'Get the list of judges for a mat' },
    handler: async ctx => ({ judges: serializeUsers(await findMatJudges(ctx.db, ctx.currentMat.id)) }),
});

/**
 * The mat's creator removes a judge, as if the judge had left. Any of the
 * mat's codes names the mat; judges hold the admin code too, so the code
 * grants nothing here.
 */
export const deleteMatJudge = defineRoute({
    method:    'delete',
    path:      '/mat/:matCode/judges/:userId',
    authorize: { scope: 'matCode', level: 'manage' },
    request:   { params: matJudgeParams },
    response:  routeResponses['DELETE /mat/{matCode}/judges/{userId}'],
    tags:      ['mat/users'],
    openapi:   { description: 'Remove a judge from a mat (mat creator only)' },
    handler: async ctx => {
        const mat    = ctx.currentMat;
        const judges = await findMatJudges(ctx.db, mat.id);
        if (!judges.some(judge => judge.id == ctx.params.userId)) {
            return ctx.renderErrors({ userId: ['not a judge of this mat'] }, 404);
        }
        await removeJudge(ctx.db, mat, ctx.params.userId);
        return { judges: serializeUsers(await findMatJudges(ctx.db, mat.id)) };
    },
});

/** Any authenticated user. */
export const getMatViewers = defineRoute({
    method:    'get',
    path:      '/mat/:matCode/viewers',
    authorize: { scope: 'matCode', level: 'view' },
    request:   { params: matCodeParams },
    response:  routeResponses['GET /mat/{matCode}/viewers'],
    tags:      ['mat/users'],
    openapi:   { description: 'Get the list of viewers for a mat' },
    handler: async ctx => ({ viewers: serializeUsers(await findMatViewers(ctx.db, ctx.currentMat.id)) }),
});

export const matUserRoutes = [postMatJoin, deleteMatJoin, getMatJudges, deleteMatJudge, getMatViewers] as const;
