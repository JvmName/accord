import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
/** competitors repository: the per-user roster. Real in-memory SQLite. */
import { ID, at, freshDb, insertRows, seedBase, stampsAt, uuid } from './support';
import * as Competitors from '../../../src/db/repositories/competitors';

let db;
beforeEach(() => { db = freshDb(); seedBase(db); });
afterEach(() => db.$client.close());

const ids = (rows) => rows.map((r) => r.id);
const count = (table) => db.$client.query(`SELECT count(*) AS n FROM ${table}`).get().n;

describe('addToRoster / findRoster', () => {
    it('lists the owner\'s competitors by name, ignoring case, then by id', async () => {
        insertRows(db, 'users', [
            { id: uuid('d3'), name: 'rory red', api_token: uuid('a1d3'), ...stampsAt(8) },
            { id: uuid('d2'), name: 'Rory Red', api_token: uuid('a1d2'), ...stampsAt(8) },
        ]);
        for (const id of [ID.red, uuid('d3'), ID.blue, uuid('d2')]) await Competitors.addToRoster(db, ID.creator, id);
        expect(ids(await Competitors.findRoster(db, ID.creator))).toEqual([ID.blue, ID.red, uuid('d2'), uuid('d3')]);
    });

    it('returns full User rows (stripping api_token is serialization)', async () => {
        await Competitors.addToRoster(db, ID.creator, ID.red);
        const [user] = await Competitors.findRoster(db, ID.creator);
        expect(Object.keys(user).sort()).toEqual(['api_token', 'created_at', 'id', 'name', 'updated_at']);
    });

    it('adding twice is a no-op and keeps the first timestamps', async () => {
        insertRows(db, 'user_competitors', [{ owner_id: ID.creator, competitor_id: ID.red, ...stampsAt(14) }]);
        await Competitors.addToRoster(db, ID.creator, ID.red);
        expect(count('user_competitors')).toBe(1);
        expect(db.$client.query('SELECT created_at FROM user_competitors').get().created_at).toBe(at(14).toISOString());
    });

    it('keeps each owner\'s roster separate', async () => {
        await Competitors.addToRoster(db, ID.creator, ID.red);
        await Competitors.addToRoster(db, ID.judgeA, ID.blue);
        expect(ids(await Competitors.findRoster(db, ID.creator))).toEqual([ID.red]);
        expect(ids(await Competitors.findRoster(db, ID.judgeA))).toEqual([ID.blue]);
        expect(await Competitors.findRoster(db, ID.viewer)).toEqual([]);
    });

    it('skips an entry whose user is missing', async () => {
        await Competitors.addToRoster(db, ID.creator, 'ghost');
        expect(await Competitors.findRoster(db, ID.creator)).toEqual([]);
    });
});

describe('isInRoster / removeFromRoster', () => {
    it('removes the link only, never the user', async () => {
        await Competitors.addToRoster(db, ID.creator, ID.red);
        await Competitors.addToRoster(db, ID.judgeA, ID.red);
        expect(await Competitors.isInRoster(db, ID.creator, ID.red)).toBe(true);

        expect(await Competitors.removeFromRoster(db, ID.creator, ID.red)).toBe(true);
        expect(await Competitors.isInRoster(db, ID.creator, ID.red)).toBe(false);
        expect(await Competitors.isInRoster(db, ID.judgeA, ID.red)).toBe(true);
        expect(db.$client.query('SELECT count(*) AS n FROM users WHERE id = ?').get(ID.red).n).toBe(1);
    });

    it('reports false when there was nothing to remove', async () => {
        expect(await Competitors.removeFromRoster(db, ID.creator, ID.red)).toBe(false);
    });
});

describe('findRosterByNames', () => {
    beforeEach(async () => {
        insertRows(db, 'users', [{ id: uuid('d4'), name: '  Ömer   Çelik ', api_token: uuid('a1d4'), ...stampsAt(8) }]);
        for (const id of [ID.red, ID.blue, uuid('d4')]) await Competitors.addToRoster(db, ID.creator, id);
    });

    it('matches ignoring case and whitespace, including non-ASCII', async () => {
        expect(ids(await Competitors.findRosterByNames(db, ID.creator, ['rory RED', 'ömer çelik', 'Nobody'])))
            .toEqual([uuid('d4'), ID.red]);
    });

    it('looks only at the owner\'s roster', async () => {
        expect(await Competitors.findRosterByNames(db, ID.judgeA, ['Rory Red'])).toEqual([]);
        // Casey Creator is a user, but not in anyone's roster.
        expect(await Competitors.findRosterByNames(db, ID.creator, ['Casey Creator'])).toEqual([]);
    });

    it('returns nothing for no names', async () => {
        expect(await Competitors.findRosterByNames(db, ID.creator, [])).toEqual([]);
    });
});
