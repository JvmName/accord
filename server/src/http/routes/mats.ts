/**
 * Mat routes: create a mat, read a mat.
 */
import { routeResponses } from '../../contract/responses';
import { createMatRequestSchema } from '../../contract/requests';
import { findAllCodes, findMatCodesForMat, insertMatCode, releaseCodesOfOldestFinishedMat } from '../../db/repositories/matCodes';
import { transaction } from '../../db/transaction';
import type { DbOrTx } from '../../db/repositories/internal';
import { findMatchGraphsByIds } from '../../db/repositories/matches';
import { findIncompleteMatchesForMat, findMatJudges, insertMat } from '../../db/repositories/mats';
import type { MatchGraph } from '../../db/repositories/matches';
import * as MatCodes from '../../domain/matCode';
import { serializeMat } from '../../serialize';
import { defineRoute } from '../route';
import { createMatBody, matIdParams } from './requests';

/** A mat created without a `judge_count` gets one judge. */
const DEFAULT_JUDGE_COUNT = 1;

class NoFreeMatCodes extends Error {}

/**
 * Two free codes (admin, viewer). When the pool runs short, the oldest
 * finished mats give theirs back. Throws `NoFreeMatCodes` when none is
 * finished; the caller's transaction rolls back.
 */
async function claimTwoCodes(tx: DbOrTx): Promise<[string, string]> {
    const picked: string[] = [];
    let taken = new Set(await findAllCodes(tx));
    while (picked.length < 2) {
        const code = MatCodes.pickFreeCode(taken);
        if (code) {
            picked.push(code);
            taken.add(code);
        } else if (await releaseCodesOfOldestFinishedMat(tx)) {
            taken = new Set([...await findAllCodes(tx), ...picked]);
        } else {
            throw new NoFreeMatCodes();
        }
    }
    return [picked[0]!, picked[1]!];
}

/**
 * Any authenticated user may create a mat. The mat row and its two codes are
 * written in one IMMEDIATE transaction, which serializes creations.
 */
export const postMats = defineRoute({
    method:    'post',
    path:      '/mats',
    authorize: { scope: 'newMat', level: 'create' },
    request:   { body: createMatBody },
    response:  routeResponses['POST /mats'],
    tags:      ['mats'],
    openapi:   { description: 'Create a new mat', body: createMatRequestSchema },
    handler: async ctx => {
        const { name, judge_count: judgeCount } = ctx.body;

        let mat;
        try {
            mat = await transaction(ctx.db, async tx => {
                const [adminCode, viewerCode] = await claimTwoCodes(tx);
                const created = await insertMat(tx, {
                    creator_id:  ctx.currentUser.id,
                    name,
                    judge_count: judgeCount ?? DEFAULT_JUDGE_COUNT,
                });
                await insertMatCode(tx, { mat_id: created.id, code: adminCode,  role: MatCodes.ROLES.ADMIN });
                await insertMatCode(tx, { mat_id: created.id, code: viewerCode, role: MatCodes.ROLES.VIEWER });
                return created;
            }, { behavior: 'immediate' });
        } catch (err) {
            if (err instanceof NoFreeMatCodes) return ctx.renderErrors({ codes: ['no free mat codes'] });
            throw err;
        }

        const judges = await findMatJudges(ctx.db, mat.id);
        const codes  = await findMatCodesForMat(ctx.db, mat.id);
        return { mat: serializeMat(mat, { judges, codes }) };
    },
});

/**
 * `:matId` is a mat id or a mat code (`requestState.ts` tells them apart).
 * Public on purpose: anyone who knows a mat id or code may read the mat, its
 * judges and its matches. An unknown mat answers 404.
 */
export const getMat = defineRoute({
    method:    'get',
    path:      '/mat/:matId',
    authorize: { scope: 'mat', level: 'view' },
    request:   { params: matIdParams },
    response:  routeResponses['GET /mat/{matId}'],
    tags:      ['mats'],
    openapi:   { description: 'Get a mat by ID or mat code' },
    handler: async ctx => {
        const mat     = ctx.currentMat;
        const judges  = await findMatJudges(ctx.db, mat.id);
        const matches = await findIncompleteMatchesForMat(ctx.db, mat.id);
        const graphs  = await findMatchGraphsByIds(ctx.db, matches.map(match => match.id));
        const incompleteMatches = matches.map(match => graphs.get(match.id)).filter((graph): graph is MatchGraph => graph !== undefined);
        return { mat: serializeMat(mat, { judges, incompleteMatches }) };
    },
});

export const matRoutes = [postMats, getMat] as const;
