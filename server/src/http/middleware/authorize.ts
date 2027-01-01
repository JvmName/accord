/**
 * Authentication + authorization gates.
 *
 * SECURITY BOUNDARY. Each `AuthorizeSpec` variant expands to a fixed check
 * sequence, in a fixed order, because the order is observable: whichever check
 * fails first decides between 401, 404 and 400. Proven by
 * `test/characterization/authorization.test.ts` (the allow/deny matrix over
 * real HTTP), `test/http/authorizationGates.test.ts` (gate order and edge
 * cases) and `test/http/permissions.test.ts`.
 *
 * A gate either passes (returns `null`), returns a `Rendered` (404 / 400), or
 * throws `AuthorizationError` (401).
 *
 * Viewing a mat or a match is unconditionally allowed for a non-null scope, so
 * those checks can never deny and are not repeated here.
 */
import type { NextFunction, Request, Response } from 'express';
import type { DbOrTx } from '../../db/repositories/internal';
import { Rendered, renderErrors, renderNotFound, renderUnauthorized, sendRendered } from '../envelope';
import { AuthorizationError } from '../errors';
import { can, repositoryLoaders, type ActionFor, type PermissionLoaders, type Scope, type Subject } from '../permissions';
import type { AuthorizeSpec } from '../types';
import { getRequestState, type RequestState } from './requestState';

/** Throws `AuthorizationError` when `subject` may not do `action` to `scope`. */
export async function assertCan<S extends Scope>(
    subject: Subject,
    action: ActionFor<S>,
    scope: S,
    loaders: PermissionLoaders,
): Promise<void> {
    const authorized = await can(subject, action, scope, loaders);
    if (!authorized) throw new AuthorizationError();
}

function subjectOf(state: RequestState): Subject {
    return { user: state.currentUser, matCode: state.currentMatCode };
}

/**
 * Runs the gate sequence for `spec`. Exported for tests; the registry uses
 * `authorizeMiddleware`.
 */
export async function runGates(spec: AuthorizeSpec, state: RequestState, loaders: PermissionLoaders): Promise<Rendered | null> {
    const subject = subjectOf(state);

    switch (spec.scope) {
        case 'none':
            // System/Docs controllers and `POST /users` (`except: 'postIndex'`):
            // no callbacks, no authorize().
            return null;

        case 'newMat':
            // Creating a mat needs only a user: the scope is the Mat class, so
            // `can` answers Boolean(currentUser) and the 401 comes from the
            // AuthorizationError.
            await assertCan(subject, 'create', { kind: 'matClass' }, loaders);
            return null;

        case 'mat':
            // Unauthenticated BY DESIGN: a mat's page is public. A missing mat
            // is a 404.
            if (!state.currentMat) return renderNotFound();
            await assertCan(subject, 'view', { kind: 'mat', mat: state.currentMat }, loaders);
            return null;

        case 'matCode':
            switch (spec.level) {
                case 'public':
                    // `POST /mat/:matCode/join` takes no token. Its unknown-code
                    // 404 and its role-dependent assign/'be assigned judge' checks
                    // live in the handler (`addUser`), so nothing is checked here.
                    return null;

                case 'view':
                    // Authentication first (401), then the mat (404): an anonymous
                    // caller gets 401 whether or not the code exists.
                    if (!state.currentUser) return renderUnauthorized();
                    if (!state.currentMat) return renderNotFound();
                    return null;

                case 'create a match':
                    // 401 without a user, 404 for a missing mat, then 'create a
                    // match' (the ADMIN code OF THIS MAT, held by the mat's
                    // creator) and 'assign' (the admin code alone).
                    if (!state.currentUser) return renderUnauthorized();
                    if (!state.currentMat) return renderNotFound();
                    await assertCan(subject, 'create a match', { kind: 'mat', mat: state.currentMat }, loaders);
                    await assertCan(subject, 'assign',         { kind: 'mat', mat: state.currentMat }, loaders);
                    return null;

                case 'manage':
                    // 401 without a user, 404 for a missing mat, then 401 unless
                    // the caller created the mat. Any of the mat's codes
                    // resolves it; the code's role is irrelevant.
                    if (!state.currentUser) return renderUnauthorized();
                    if (!state.currentMat) return renderNotFound();
                    await assertCan(subject, 'manage', { kind: 'mat', mat: state.currentMat }, loaders);
                    return null;
            }
            break;

        case 'match':
            // The common prefix of every match route: 401, then 404.
            if (!state.currentUser) return renderUnauthorized();
            if (!state.currentMatch) {
                return renderNotFound();
            }

            switch (spec.level) {
                case 'view':
                    // getMatch: no further authorize() beyond authenticateRequest's
                    // (always-true) 'view'.
                    return null;

                case 'manage':
                    // Starting or ending a match, and every rounds action.
                    await assertCan(subject, 'manage', { kind: 'match', match: state.currentMatch }, loaders);
                    return null;

                case 'pause':
                    // 'manage' is checked FIRST, then 'pause' (= manage || judge).
                    // The judge branch of 'pause' is therefore unreachable: judges
                    // get 401 here. Only the master may pause, on purpose.
                    await assertCan(subject, 'manage', { kind: 'match', match: state.currentMatch }, loaders);
                    await assertCan(subject, 'pause',  { kind: 'match', match: state.currentMatch }, loaders);
                    return null;

                case 'judge':
                    // The open-round check comes BEFORE the judge check, so a
                    // non-judge gets 400 (not 401) when there is no active round.
                    if (!state.currentRound) return renderErrors({ matchId: ['no active round available'] });
                    await assertCan(subject, 'judge', { kind: 'match', match: state.currentMatch }, loaders);
                    return null;
            }
            break;
    }

    // Unreachable for a well-typed spec. Fail CLOSED.
    throw new AuthorizationError();
}

/** Express middleware: runs the gates; on a `Rendered` it responds and stops. */
export function authorizeMiddleware(db: DbOrTx, spec: AuthorizeSpec) {
    const loaders = repositoryLoaders(db);
    return async function authorizeRequest(_req: Request, res: Response, next: NextFunction): Promise<void> {
        const state = getRequestState(res);
        let rendered: Rendered | null;
        try {
            rendered = await runGates(spec, state, loaders);
        } catch (err) {
            next(err);
            return;
        }
        if (rendered) {
            sendRendered(res, rendered);
            return;
        }
        next();
    };
}
