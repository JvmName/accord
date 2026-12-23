/**
 * `user_competitors` repository: each user's competitor roster. Entries are
 * links to `users` rows; removing one never deletes the user, because old
 * matches still reference it.
 */
import { and, asc, eq, getTableColumns, sql } from 'drizzle-orm';
import { rosterNameKey } from '../../domain/rosterCsv';
import { user_competitors, users } from '../schema';
import type { User } from '../types';
import { insertStamps, type DbOrTx } from './internal';

/** The owner's roster, ordered by name (ASCII case-insensitive), then id. */
export async function findRoster(db: DbOrTx, ownerId: string): Promise<User[]> {
    return await db.select(getTableColumns(users))
        .from(user_competitors)
        .innerJoin(users, eq(users.id, user_competitors.competitor_id))
        .where(eq(user_competitors.owner_id, ownerId))
        .orderBy(sql`${users.name} COLLATE NOCASE`, asc(users.id));
}

/** Whether `competitorId` is in the owner's roster. */
export async function isInRoster(db: DbOrTx, ownerId: string, competitorId: string): Promise<boolean> {
    const row = await db.select({ id: user_competitors.competitor_id })
        .from(user_competitors)
        .where(and(eq(user_competitors.owner_id, ownerId), eq(user_competitors.competitor_id, competitorId)))
        .get();
    return row !== undefined;
}

/** Adds a competitor. Idempotent: an existing entry is left untouched, timestamps included. */
export async function addToRoster(db: DbOrTx, ownerId: string, competitorId: string): Promise<void> {
    await db.insert(user_competitors)
        .values({ owner_id: ownerId, competitor_id: competitorId, ...insertStamps() })
        .onConflictDoNothing();
}

/** Removes the entry (not the user). Returns whether an entry was removed. */
export async function removeFromRoster(db: DbOrTx, ownerId: string, competitorId: string): Promise<boolean> {
    const removed = await db.delete(user_competitors)
        .where(and(eq(user_competitors.owner_id, ownerId), eq(user_competitors.competitor_id, competitorId)))
        .returning({ id: user_competitors.competitor_id });
    return removed.length > 0;
}

/**
 * Roster entries whose name matches one of `names`, ignoring case and
 * surrounding or repeated whitespace. Compared in JS, not SQL, so the case
 * folding covers non-ASCII names too.
 */
export async function findRosterByNames(db: DbOrTx, ownerId: string, names: readonly string[]): Promise<User[]> {
    if (names.length === 0) return [];
    const wanted = new Set(names.map(rosterNameKey));
    const roster = await findRoster(db, ownerId);
    return roster.filter(user => wanted.has(rosterNameKey(user.name)));
}
