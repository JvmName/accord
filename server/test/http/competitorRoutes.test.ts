/**
 * Competitor roster routes over real HTTP, and the roster entries match
 * creation adds.
 */
import { afterAll, beforeAll, describe, expect, it } from 'bun:test';
import fs from 'fs';
import path from 'path';

import * as Http from '../helpers/httpServer';
// Before anything opens a database connection.
Http.useTemporaryDatabase('accord-competitor-routes');

let booted: { server: any; origin: string; port: number };
let request: (method: string, path: string, options?: { token?: string; body?: unknown }) => Promise<{ status: number; body: any }>;

const fixture = (name: string) => fs.readFileSync(path.join(__dirname, '..', 'fixtures', 'roster', name), 'utf8');
const SHEET_NAMES = ['Ana Lima', 'Jane Doe', 'Kim "KJ" Park', 'Lee Min', 'Smith, John', 'Ömer Çelik'];

async function createUser(name = 'master'): Promise<string> {
    const res = await request('POST', '/users', { body: { name } });
    expect(res.status).toBe(200);
    return res.body.data.api_token;
}

async function roster(token: string): Promise<{ id: string; name: string }[]> {
    const res = await request('GET', '/competitors', { token });
    expect(res.status).toBe(200);
    return res.body.data.competitors;
}

const names = (entries: { name: string }[]) => entries.map(entry => entry.name);
const add = (token: string, csv: string) => request('POST', '/competitors', { token, body: { csv } });
const userCount = () => booted.server.db.$client.query('SELECT count(*) AS n FROM users').get().n;

beforeAll(async () => {
    await Http.migrate();
    booted = await Http.startServer();
    request = Http.makeClient(booted.origin);
}, 30000);

afterAll(() => booted?.server.close());

describe('POST /competitors', () => {
    for (const file of ['sheets-export.csv', 'sheets-paste.tsv']) {
        it(`imports ${file} with the rows Sheets shows`, async () => {
            const token = await createUser();
            const res = await add(token, fixture(file));
            expect(res.status).toBe(200);
            expect(res.body.data.added.map(({ row, name }) => ({ row, name }))).toEqual([
                { row: 2, name: 'Jane Doe' },
                { row: 3, name: 'Smith, John' },
                { row: 4, name: 'Ana Lima' },
                { row: 6, name: 'Kim "KJ" Park' },
                { row: 7, name: 'Lee Min' },
                { row: 11, name: 'Ömer Çelik' },
            ]);
            expect(res.body.data.skipped.map(({ row, reason }) => ({ row, reason })))
                .toEqual([{ row: 8, reason: 'duplicate' }, { row: 10, reason: 'too long' }]);
            expect(names(await roster(token)).sort()).toEqual(SHEET_NAMES);
        });
    }

    it('adds nothing when the same text is posted again, nor when a name differs only in case or spacing', async () => {
        const token = await createUser();
        await add(token, fixture('bom-single-column.csv'));
        const before = userCount();

        const again = await add(token, fixture('bom-single-column.csv'));
        expect(again.body.data).toEqual({
            added: [],
            skipped: [
                { row: 1, value: 'Jane Doe', reason: 'already in roster' },
                { row: 2, value: 'Ana Lima', reason: 'already in roster' },
                { row: 3, value: 'Ömer Çelik', reason: 'already in roster' },
            ],
        });
        const variant = await add(token, 'name\n  JANE   doe ,x\nNew Person');
        expect(variant.body.data.skipped).toEqual([{ row: 2, value: 'JANE doe', reason: 'already in roster' }]);
        expect(names(variant.body.data.added)).toEqual(['New Person']);
        expect(userCount()).toBe(before + 1);
    });

    it('adds one typed name', async () => {
        const token = await createUser();
        const res = await add(token, 'Jane Doe');
        expect(res.status).toBe(200);
        expect(res.body.data.added).toEqual([{ row: 1, id: expect.any(String), name: 'Jane Doe' }]);
        expect(await roster(token)).toEqual([{ id: res.body.data.added[0].id, name: 'Jane Doe' }]);
    });

    it('answers 400 with the row of an unclosed quote, and adds nothing', async () => {
        const token = await createUser();
        const before = userCount();
        const res = await add(token, fixture('unterminated-quote.csv'));
        expect(res).toEqual({ status: 400, body: { data: { errors: { csv: ['row 4: a quote is never closed'] } }, status: 'bad request' } });
        expect(userCount()).toBe(before);
    });

    it('answers 400 over 500 names and for a blank or non-string csv', async () => {
        const token = await createUser();
        const many = Array.from({ length: 501 }, (_, i) => `P${i}`).join('\n');
        expect((await add(token, many)).body.data.errors).toEqual({ csv: ['the list has more than 500 names'] });
        expect((await add(token, '')).body.data.errors).toEqual({ csv: ['required'] });
        expect((await request('POST', '/competitors', { token, body: { csv: 5 } })).body.data.errors).toEqual({ csv: ['must be a string'] });
    });

    it('answers 200 with nothing added for a header alone', async () => {
        const token = await createUser();
        expect((await add(token, 'name,team\r\n')).body).toEqual({ data: { added: [], skipped: [] }, status: 'ok' });
    });

    it('answers 401 without a user', async () => {
        expect(await request('POST', '/competitors', { body: { csv: 'Jane' } })).toEqual({ status: 401, body: { data: null, status: 'unauthorized' } });
    });
});

describe('GET and DELETE /competitors', () => {
    it('keeps rosters private: another user can neither see nor delete an entry', async () => {
        const owner = await createUser('owner');
        const other = await createUser('other');
        const id = (await add(owner, 'Jane Doe')).body.data.added[0].id;

        expect(await roster(other)).toEqual([]);
        expect(await request('DELETE', `/competitors/${id}`, { token: other })).toEqual({ status: 404, body: { data: null, status: 'not found' } });
        expect(names(await roster(owner))).toEqual(['Jane Doe']);
    });

    it('removes the entry, keeps the user, and answers the remaining roster', async () => {
        const token = await createUser();
        const { added } = (await add(token, 'Ana\nBea')).body.data;
        const before = userCount();

        const res = await request('DELETE', `/competitors/${added[0].id}`, { token });
        expect(res).toEqual({ status: 200, body: { data: { competitors: [{ id: added[1].id, name: 'Bea' }] }, status: 'ok' } });
        expect(userCount()).toBe(before);
        expect((await request('DELETE', `/competitors/${added[0].id}`, { token })).status).toBe(404);
    });

    it('answers 401 without a user', async () => {
        const unauthorized = { status: 401, body: { data: null, status: 'unauthorized' } };
        expect(await request('GET', '/competitors')).toEqual(unauthorized);
        expect(await request('DELETE', '/competitors/anything')).toEqual(unauthorized);
    });
});

describe('match creation adds both competitors to the creator\'s roster', () => {
    async function createMat(master: string): Promise<string> {
        const mat = (await request('POST', '/mats', { token: master, body: { name: 'Mat' } })).body.data.mat;
        return mat.codes.find((c: { role: string }) => c.role === 'admin').code;
    }

    it('lists new names, and creating again with the same ids adds no duplicates', async () => {
        const master = await createUser();
        const adminCode = await createMat(master);
        const created = await request('POST', `/mat/${adminCode}/matches`, { token: master, body: { red: { name: 'New Red' }, blue: { name: 'New Blue' } } });
        expect(created.status).toBe(200);
        const { red_competitor: red, blue_competitor: blue } = created.body.data.match;
        expect(await roster(master)).toEqual([{ id: blue.id, name: 'New Blue' }, { id: red.id, name: 'New Red' }]);

        const again = await request('POST', `/mat/${adminCode}/matches`, { token: master, body: { red: { id: red.id }, blue: { id: blue.id } } });
        expect(again.status).toBe(200);
        expect(await roster(master)).toEqual([{ id: blue.id, name: 'New Blue' }, { id: red.id, name: 'New Red' }]);
    });

    it('adds a user picked by id from someone else\'s roster, and only to the creator\'s roster', async () => {
        const owner = await createUser('owner');
        const pickedId = (await add(owner, 'Shared Person')).body.data.added[0].id;
        const master = await createUser();
        const adminCode = await createMat(master);

        await request('POST', `/mat/${adminCode}/matches`, { token: master, body: { red: { id: pickedId }, blue: { name: 'Other' } } });
        expect(names(await roster(master))).toEqual(['Other', 'Shared Person']);
        expect(names(await roster(owner))).toEqual(['Shared Person']);
    });

    it('adds nothing when match creation is refused', async () => {
        const master = await createUser();
        await createMat(master);
        const viewerMat = (await request('POST', '/mats', { token: master, body: { name: 'M2' } })).body.data.mat;
        const viewerCode = viewerMat.codes.find((c: { role: string }) => c.role === 'viewer').code;
        expect((await request('POST', `/mat/${viewerCode}/matches`, { token: master, body: { red: { name: 'a' }, blue: { name: 'b' } } })).status).toBe(401);
        expect(await roster(master)).toEqual([]);
    });
});
