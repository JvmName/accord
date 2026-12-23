/**
 * `mat_codes` repository. Picking a code is not data access and is not here;
 * the emoji set, the regexp and the roles are in `src/domain/matCode.ts`.
 */
import { asc, eq, inArray, sql } from 'drizzle-orm';
import { mat_codes, matches } from '../schema';
import type { MatCode } from '../types';
import { assertDefined, insertStamps, orNull, type DbOrTx, inserted } from './internal';

/**
 * Exact, case-sensitive equality on the unique `code` column (no regexp check
 * here; the caller discriminates with `isMatCode`). Returns the row or `null`.
 * `undefined` throws; the only caller guards with `if (matCode)`.
 */
export async function findMatCodeByCode(db: DbOrTx, code: string | null | undefined): Promise<MatCode | null> {
    assertDefined(code, 'code');
    if (code === null) return null; // `code IS NULL` — the column is NOT NULL, so never a match
    return orNull(await db.query.mat_codes.findFirst({ where: eq(mat_codes.code, code) }));
}

/**
 * A mat's codes, by `role` (`admin` before `viewer`), not by insertion
 * (SQLite walks the unique index `(mat_id, role)`).
 */
export async function findMatCodesForMat(db: DbOrTx, matId: string): Promise<MatCode[]> {
    return await db.query.mat_codes.findMany({
        where:   eq(mat_codes.mat_id, matId),
        orderBy: [asc(mat_codes.role)],
    });
}

export interface InsertMatCodeValues {
    mat_id: string;
    code: string;
    role: string;
    id?: string;
}

/** `MatCode.create({ code, role, mat_id })`. Throws on a duplicate `code` or `(mat_id, role)` (unique indexes). */
export async function insertMatCode(db: DbOrTx, values: InsertMatCodeValues): Promise<MatCode> {
    const [row] = await db.insert(mat_codes).values({
        ...(values.id ? { id: values.id } : {}),
        mat_id: values.mat_id,
        code:   values.code,
        role:   values.role,
        ...insertStamps(),
    }).returning();
    return inserted(row);
}

/** Every code in use. */
export async function findAllCodes(db: DbOrTx): Promise<string[]> {
    const rows = await db.select({ code: mat_codes.code }).from(mat_codes);
    return rows.map(row => row.code);
}

/**
 * Deletes both codes of the finished mat (at least one match, every match
 * ended) whose last match ended longest ago, and returns whether there was
 * one. A mat with no matches is never finished. ISO timestamps sort as text.
 */
export async function releaseCodesOfOldestFinishedMat(db: DbOrTx): Promise<boolean> {
    const [oldest] = await db.select({ mat_id: matches.mat_id })
        .from(matches)
        .where(inArray(matches.mat_id, db.select({ mat_id: mat_codes.mat_id }).from(mat_codes)))
        .groupBy(matches.mat_id)
        .having(sql`sum(${matches.ended_at} IS NULL) = 0`)
        .orderBy(sql`max(${matches.ended_at})`, asc(matches.mat_id))
        .limit(1);
    if (!oldest) return false;
    await db.delete(mat_codes).where(eq(mat_codes.mat_id, oldest.mat_id));
    return true;
}
