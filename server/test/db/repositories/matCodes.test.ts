import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
/**
 * matCodes repository + src/domain/matCode.ts, real in-memory SQLite.
 * Also the require() smoke test for the module format.
 */
import { CODE, ID, freshDb, seedBase } from './support';
import * as MatCodes from '../../../src/db/repositories/matCodes';
const matCode = require('../../../src/domain/matCode');

let db;
beforeEach(() => { db = freshDb(); seedBase(db); });
afterEach(() => db.$client.close());

describe('module format (require() smoke test)', () => {
    it('src/domain/matCode.ts exports exactly its constants and predicates', () => {
        expect(Object.keys(matCode).sort()).toEqual(['CODE_REGEXP', 'EMOJI', 'ROLES', 'allCodes', 'canonicalCode', 'isAdminCode', 'isMatCode', 'isViewerCode', 'pickFreeCode']);
    });

    it('every repository module and transaction.ts load through require()', () => {
        for (const name of ['users', 'mats', 'matCodes', 'matches', 'rounds', 'votes']) {
            const mod = require(`../../../src/db/repositories/${name}`);
            expect(Object.values(mod).some((v) => typeof v === 'function')).toBe(true);
        }
        expect(typeof require('../../../src/db/transaction').transaction).toBe('function');
    });
});

describe('CODE_REGEXP (anchored)', () => {
    it('is exactly two dotted letter runs, any case', () => {
        expect(matCode.CODE_REGEXP.source).toBe('^[a-z]+\\.[a-z]+$');
        expect(matCode.CODE_REGEXP.flags).toBe('i');
    });

    it('routes name pairs as codes and UUIDs as ids', () => {
        expect(matCode.isMatCode('banana.whale')).toBe(true);
        expect(matCode.isMatCode(ID.matMain)).toBe(false);
    });

    it('does not match a pair embedded in a longer string, or another number of parts', () => {
        expect(matCode.isMatCode('!!banana.whale!!')).toBe(false);
        expect(matCode.isMatCode('a.b.c')).toBe(false);
        expect(matCode.isMatCode('1.2')).toBe(false);
        expect(matCode.isMatCode('_._')).toBe(false);
        expect(matCode.isMatCode('a')).toBe(false);
        expect(matCode.isMatCode('a..b')).toBe(false);
    });

    it('ROLES and the role predicates are right', () => {
        expect(matCode.ROLES).toEqual({ ADMIN: 'admin', VIEWER: 'viewer' });
        expect(matCode.isAdminCode({ role: 'admin' })).toBe(true);
        expect(matCode.isAdminCode({ role: 'viewer' })).toBe(false);
        expect(matCode.isViewerCode({ role: 'viewer' })).toBe(true);
    });
});

describe('findMatCodeByCode', () => {
    it('finds by exact code', async () => {
        const row = await MatCodes.findMatCodeByCode(db, CODE.mainAdmin);
        expect(row).toMatchObject({ mat_id: ID.matMain, code: CODE.mainAdmin, role: 'admin' });
        expect(row!.created_at).toBeInstanceOf(Date);
    });

    it('returns null when not found, including near-misses the regexp would accept', async () => {
        expect(await MatCodes.findMatCodeByCode(db, 'no.such')).toBeNull();
        expect(await MatCodes.findMatCodeByCode(db, `!!${CODE.mainAdmin}!!`)).toBeNull();
        expect(await MatCodes.findMatCodeByCode(db, CODE.mainAdmin.toUpperCase())).toBeNull();
    });

    it('null -> null; undefined throws', async () => {
        expect(await MatCodes.findMatCodeByCode(db, null)).toBeNull();
        await expect(MatCodes.findMatCodeByCode(db, undefined)).rejects.toThrow('WHERE parameter "code"');
    });
});

describe('findMatCodesForMat', () => {
    it('orders by role, not insertion', async () => {
        // seedBase inserts the viewer code first
        const rows = await MatCodes.findMatCodesForMat(db, ID.matMain);
        expect(rows.map((c) => c.role)).toEqual(['admin', 'viewer']);
    });

    it('returns [] for a mat without codes', async () => {
        expect(await MatCodes.findMatCodesForMat(db, ID.matEmpty)).toEqual([]);
    });
});

describe('insertMatCode', () => {
    it('inserts with generated id and timestamps', async () => {
        const row = await MatCodes.insertMatCode(db, { mat_id: ID.matEmpty, code: 'donut.dice', role: 'admin' });
        expect(row.id).toBeString();
        expect(row.updated_at).toEqual(row.created_at);
        expect(await MatCodes.findMatCodeByCode(db, 'donut.dice')).toEqual(row);
    });

    it('rejects a duplicate code and a duplicate (mat, role)', async () => {
        await expect(MatCodes.insertMatCode(db, { mat_id: ID.matEmpty, code: CODE.mainAdmin, role: 'admin' })).rejects.toThrow(/UNIQUE/);
        await expect(MatCodes.insertMatCode(db, { mat_id: ID.matMain, code: 'whale.dice', role: 'admin' })).rejects.toThrow(/UNIQUE/);
    });
});
