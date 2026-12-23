/**
 * `POST /mats` hands out emoji codes from a pool of 15 and takes them back
 * from finished mats when it runs short.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'bun:test';
import * as Http from '../helpers/httpServer';
import { allCodes } from '../../src/domain/matCode';

// Before anything opens a database connection.
Http.useTemporaryDatabase('accord-mat-code-pool');

let booted: { server: any; origin: string; port: number };
let request: ReturnType<typeof Http.makeClient>;

const sql = () => booted.server.db.$client;
const count = (table: string): number => sql().query(`SELECT count(*) AS n FROM ${table}`).get().n;
const codesOf = (matId: string): string[] => sql().query('SELECT code FROM mat_codes WHERE mat_id = ? ORDER BY role').all(matId).map((row: { code: string }) => row.code);

let master: string;

async function createUser(name: string): Promise<string> {
    return (await request('POST', '/users', { body: { name } })).body.data.api_token;
}

async function createMat(name = 'Mat') {
    const res = await request('POST', '/mats', { token: master, body: { name } });
    expect(res.status).toBe(200);
    const mat = res.body.data.mat;
    const code = (role: string) => mat.codes.find((c: { role: string }) => c.role === role).code as string;
    return { id: mat.id as string, adminCode: code('admin'), viewerCode: code('viewer') };
}

async function createMatch(adminCode: string): Promise<string> {
    const res = await request('POST', `/mat/${adminCode}/matches`, { token: master, body: { red: { name: 'R' }, blue: { name: 'B' } } });
    expect(res.status).toBe(200);
    return res.body.data.match.id;
}

function endMatch(matchId: string, endedAt: string) {
    sql().run('UPDATE matches SET started_at = ?, ended_at = ? WHERE id = ?', [endedAt, endedAt, matchId]);
}

beforeAll(async () => {
    await Http.migrate();
    booted = await Http.startServer();
    request = Http.makeClient(booted.origin);
    master = await createUser('master');
}, 30000);

afterAll(() => booted?.server.close());

beforeEach(() => Http.releaseMatCodes());

describe('POST /mats codes', () => {
    it('gives a new mat 2 distinct canonical codes', async () => {
        const mat = await createMat();
        expect(mat.adminCode).not.toBe(mat.viewerCode);
        expect(allCodes()).toContain(mat.adminCode);
        expect(allCodes()).toContain(mat.viewerCode);
    });

    it('finds a mat by its code in either order and any case', async () => {
        const mat = await createMat();
        const [a, b] = mat.adminCode.split('.');
        const judge = await createUser('judge');
        expect((await request('POST', `/mat/${b}.${a}/join`, { token: judge })).status).toBe(200);
        expect((await request('GET', `/mat/${b!.toUpperCase()}.${a}`)).body.data.mat.id).toBe(mat.id);
    });

    it('answers 404 for a code outside the set', async () => {
        await createMat();
        expect((await request('POST', '/mat/banana.banana/join', { body: { name: 'X' } })).status).toBe(404);
        expect((await request('POST', '/mat/banana.apple/join', { body: { name: 'X' } })).status).toBe(404);
    });

    it('7 concurrent creations use 14 distinct codes', async () => {
        const mats  = await Promise.all(Array.from({ length: 7 }, (_, i) => createMat(`Mat ${i}`)));
        const codes = mats.flatMap(mat => [mat.adminCode, mat.viewerCode]);
        expect(new Set(codes).size).toBe(14);
    });

    it('an 8th mat takes the codes of the finished mat whose last match ended first; its members stay', async () => {
        const mats: Awaited<ReturnType<typeof createMat>>[] = [];
        for (let i = 0; i < 7; i++) mats.push(await createMat(`Mat ${i}`));
        const [newer, older, running, empty] = mats;

        const judge = await createUser('judge');
        expect((await request('POST', `/mat/${older!.adminCode}/join`, { token: judge })).status).toBe(200);

        // older: two matches, the last ended at 10:05. newer: one match, ended at 10:10.
        endMatch(await createMatch(older!.adminCode), '2026-01-01T10:00:00.000Z');
        endMatch(await createMatch(older!.adminCode), '2026-01-01T10:05:00.000Z');
        endMatch(await createMatch(newer!.adminCode), '2026-01-01T10:10:00.000Z');
        // running: one ended long ago, one not ended. empty: no match.
        endMatch(await createMatch(running!.adminCode), '2026-01-01T09:00:00.000Z');
        await createMatch(running!.adminCode);

        // Hold the 15th code on a mat with no matches, so the 8th mat must reclaim.
        const free = allCodes().find(code => !sql().query('SELECT 1 FROM mat_codes WHERE code = ?').get(code))!;
        const now = new Date().toISOString();
        sql().run('INSERT INTO mat_codes (id, mat_id, code, role, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)', ['held', 'no-matches', free, 'admin', now, now]);

        const olderCodes = codesOf(older!.id);
        const eighth = await createMat('Eighth');

        expect(codesOf(older!.id)).toEqual([]);
        expect(new Set([eighth.adminCode, eighth.viewerCode])).toEqual(new Set(olderCodes));
        expect(codesOf(newer!.id)).toHaveLength(2);
        expect(codesOf(running!.id)).toHaveLength(2);
        expect(codesOf(empty!.id)).toHaveLength(2);

        const olderMat = (await request('GET', `/mat/${older!.id}`)).body.data.mat;
        expect(olderMat.judges.map((j: { name: string }) => j.name)).toEqual(['judge']);

        // The 9th takes the next finished mat's codes.
        await createMat('Ninth');
        expect(codesOf(newer!.id)).toEqual([]);
    });

    it('answers 400 and writes nothing when no code is free and no mat is finished', async () => {
        const mats: Awaited<ReturnType<typeof createMat>>[] = [];
        for (let i = 0; i < 7; i++) mats.push(await createMat(`Mat ${i}`));
        // One running match; the rest have none. One code is still free.
        await createMatch(mats[0]!.adminCode);
        expect(count('mat_codes')).toBe(14);

        const before = { mats: count('mats'), codes: count('mat_codes') };
        const res = await request('POST', '/mats', { token: master, body: { name: 'One too many' } });

        expect(res.status).toBe(400);
        expect(res.body).toEqual({ data: { errors: { codes: ['no free mat codes'] } }, status: 'bad request' });
        expect({ mats: count('mats'), codes: count('mat_codes') }).toEqual(before);
    });
});
