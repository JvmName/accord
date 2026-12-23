/**
 * Competitor roster routes: list, add (CSV), remove. A roster belongs to the
 * caller and is shared across all of their mats; every query is scoped to the
 * current user. Entries are ordinary users, created on import.
 */
import { logger } from '../../../lib/logger';
import { routeResponses } from '../../contract/responses';
import { addCompetitorsRequestSchema } from '../../contract/requests';
import { addToRoster, findRoster, findRosterByNames, removeFromRoster } from '../../db/repositories/competitors';
import { insertUser } from '../../db/repositories/users';
import { transaction } from '../../db/transaction';
import { parseRosterCsv, RosterCsvError, rosterNameKey, type RosterCsv } from '../../domain/rosterCsv';
import { serializeUsers } from '../../serialize';
import { defineRoute } from '../route';
import { addCompetitorsBody, competitorIdParams } from './requests';

type Skipped = { row: number; value: string; reason: RosterCsv['skipped'][number]['reason'] | 'already in roster' };

/** The caller's roster, sorted by name. The client filters it locally. */
export const getCompetitors = defineRoute({
    method:    'get',
    path:      '/competitors',
    authorize: { scope: 'user', level: 'self' },
    response:  routeResponses['GET /competitors'],
    tags:      ['competitors'],
    openapi:   { description: 'List the caller\'s competitor roster, sorted by name' },
    handler:   async ctx => ({ competitors: serializeUsers(await findRoster(ctx.db, ctx.currentUser.id)) }),
});

/**
 * Adds the names in `csv` to the caller's roster, creating a user for each.
 * Names already in the roster are skipped, so posting the same text twice
 * adds nothing. Unreadable text answers 400 `{ csv: [message] }`.
 */
export const postCompetitors = defineRoute({
    method:    'post',
    path:      '/competitors',
    authorize: { scope: 'user', level: 'self' },
    request:   { body: addCompetitorsBody },
    response:  routeResponses['POST /competitors'],
    tags:      ['competitors'],
    openapi:   { description: 'Add competitors to the caller\'s roster from CSV text or a paste of spreadsheet cells', body: addCompetitorsRequestSchema },
    handler: async ctx => {
        let parsed: RosterCsv;
        try {
            parsed = parseRosterCsv(ctx.body.csv);
        } catch (err) {
            if (err instanceof RosterCsvError) return ctx.renderErrors({ csv: [err.message] });
            throw err;
        }

        const ownerId = ctx.currentUser.id;
        const skipped: Skipped[] = [...parsed.skipped];
        const added = await transaction(ctx.db, async tx => {
            const existing = await findRosterByNames(tx, ownerId, parsed.names.map(entry => entry.name));
            const existingKeys = new Set(existing.map(user => rosterNameKey(user.name)));
            const rows: { row: number; id: string; name: string }[] = [];
            for (const { row, name } of parsed.names) {
                if (existingKeys.has(rosterNameKey(name))) {
                    skipped.push({ row, value: name, reason: 'already in roster' });
                    continue;
                }
                const user = await insertUser(tx, { name });
                await addToRoster(tx, ownerId, user.id);
                rows.push({ row, id: user.id, name: user.name });
            }
            return rows;
        }, { behavior: 'immediate' });

        logger.info(`Roster import: user=${ownerId} added=${added.length} skipped=${skipped.length}`);
        return { added, skipped: skipped.sort((a, b) => a.row - b.row) };
    },
});

/**
 * Removes an entry from the caller's roster. The user is kept: old matches
 * reference it. Answers the remaining roster, or 404 when the id is not in
 * the caller's roster.
 */
export const deleteCompetitor = defineRoute({
    method:    'delete',
    path:      '/competitors/:competitorId',
    authorize: { scope: 'user', level: 'self' },
    request:   { params: competitorIdParams },
    response:  routeResponses['DELETE /competitors/{competitorId}'],
    tags:      ['competitors'],
    openapi:   { description: 'Remove a competitor from the caller\'s roster', errors: [404] },
    handler: async ctx => {
        const ownerId = ctx.currentUser.id;
        if (!await removeFromRoster(ctx.db, ownerId, ctx.params.competitorId)) return ctx.renderNotFound();
        return { competitors: serializeUsers(await findRoster(ctx.db, ownerId)) };
    },
});

export const competitorRoutes = [getCompetitors, postCompetitors, deleteCompetitor] as const;
