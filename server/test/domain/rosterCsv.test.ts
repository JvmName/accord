import { describe, expect, it } from 'bun:test';
/**
 * The roster CSV parser. The fixtures in test/fixtures/roster are hand-written
 * byte for byte to match what Google Sheets emits: the CSV download (comma,
 * CRLF, quotes only where needed, `""` escapes, no BOM, no final line break,
 * trailing empty cells kept) and a copy of the same cells (tab, `\n`, quotes
 * only around a cell holding a line break).
 */
import fs from 'fs';
import path from 'path';
import { parseRosterCsv, RosterCsvError, rosterNameKey, type RosterCsv } from '../../src/domain/rosterCsv';

const fixture = (name: string) => fs.readFileSync(path.join(__dirname, '..', 'fixtures', 'roster', name), 'utf8');
const LONG = 'A'.repeat(50) + ' ' + 'B'.repeat(50);

const SHEET_RESULT: RosterCsv = {
    names: [
        { row: 2,  name: 'Jane Doe' },
        { row: 3,  name: 'Smith, John' },
        { row: 4,  name: 'Ana Lima' },
        { row: 6,  name: 'Kim "KJ" Park' },
        { row: 7,  name: 'Lee Min' },
        { row: 11, name: 'Ömer Çelik' },
    ],
    skipped: [
        { row: 8,  value: 'jane doe', reason: 'duplicate' },
        { row: 10, value: LONG,       reason: 'too long' },
    ],
};

function errorOf(fn: () => unknown): RosterCsvError {
    try {
        fn();
    } catch (err) {
        expect(err).toBeInstanceOf(RosterCsvError);
        return err as RosterCsvError;
    }
    throw new Error('expected a RosterCsvError');
}

describe('parseRosterCsv: Sheets output', () => {
    it('reads a CSV download', () => {
        expect(parseRosterCsv(fixture('sheets-export.csv'))).toEqual(SHEET_RESULT);
    });

    it('reads a paste of the same cells, with the same rows', () => {
        expect(parseRosterCsv(fixture('sheets-paste.tsv'))).toEqual(SHEET_RESULT);
    });

    it('strips a BOM from a single column without a header', () => {
        expect(parseRosterCsv(fixture('bom-single-column.csv')).names)
            .toEqual([{ row: 1, name: 'Jane Doe' }, { row: 2, name: 'Ana Lima' }, { row: 3, name: 'Ömer Çelik' }]);
    });

    it('reports the row where an unclosed quote opens', () => {
        expect(errorOf(() => parseRosterCsv(fixture('unterminated-quote.csv'))).message).toBe('row 4: a quote is never closed');
    });
});

describe('parseRosterCsv: line breaks and quoting', () => {
    it('accepts CRLF, LF and CR', () => {
        const expected = [{ row: 1, name: 'A' }, { row: 2, name: 'B' }, { row: 3, name: 'C' }];
        expect(parseRosterCsv('A\r\nB\r\nC\r\n').names).toEqual(expected);
        expect(parseRosterCsv('A\nB\nC').names).toEqual(expected);
        expect(parseRosterCsv('A\rB\rC').names).toEqual(expected);
    });

    it('keeps a quoted comma and unescapes doubled quotes', () => {
        expect(parseRosterCsv('"Smith, John"\n"Kim ""KJ"" Park",x').names)
            .toEqual([{ row: 1, name: 'Smith, John' }, { row: 2, name: 'Kim "KJ" Park' }]);
    });

    it('counts a quoted line break as one row and collapses it to a space', () => {
        expect(parseRosterCsv('"Lee\r\nMin",x\nAna').names).toEqual([{ row: 1, name: 'Lee Min' }, { row: 2, name: 'Ana' }]);
    });

    it('treats a quote inside an unquoted field as a character', () => {
        expect(parseRosterCsv('Jane "JJ" Doe').names).toEqual([{ row: 1, name: 'Jane "JJ" Doe' }]);
    });

    it('reads only the first column', () => {
        expect(parseRosterCsv('Jane,Atos,"61, maybe"').names).toEqual([{ row: 1, name: 'Jane' }]);
    });

    it('picks the delimiter from the first non-blank line', () => {
        expect(parseRosterCsv('\n\nSmith, John\tAtos').names).toEqual([{ row: 3, name: 'Smith, John' }]);
        expect(parseRosterCsv('\n\nSmith, John').names).toEqual([{ row: 3, name: 'Smith' }]);
    });
});

describe('parseRosterCsv: rows', () => {
    it('skips a header in any of its spellings and cases', () => {
        for (const header of ['name', 'Names', 'COMPETITOR', ' competitors ']) {
            expect(parseRosterCsv(`${header},team\nJane,x`).names).toEqual([{ row: 2, name: 'Jane' }]);
        }
    });

    it('treats the first non-blank row as the header candidate only', () => {
        expect(parseRosterCsv('\nname\nJane\nname').names).toEqual([{ row: 3, name: 'Jane' }, { row: 4, name: 'name' }]);
    });

    it('skips blank rows and blank first cells silently', () => {
        expect(parseRosterCsv('Jane\n\n   \n,Atos\n"  ",x\nAna')).toEqual({
            names: [{ row: 1, name: 'Jane' }, { row: 6, name: 'Ana' }],
            skipped: [],
        });
    });

    it('returns nothing for a header alone or blank text', () => {
        expect(parseRosterCsv('name,team\r\n')).toEqual({ names: [], skipped: [] });
        expect(parseRosterCsv('')).toEqual({ names: [], skipped: [] });
        expect(parseRosterCsv(' \n\t\n')).toEqual({ names: [], skipped: [] });
    });

    it('trims and collapses whitespace', () => {
        expect(parseRosterCsv('  Jane    Doe  ,x').names).toEqual([{ row: 1, name: 'Jane Doe' }]);
    });

    it('reports duplicates, ignoring case and spacing, after the first', () => {
        expect(parseRosterCsv('Jane Doe\nJANE  DOE\njane doe').skipped).toEqual([
            { row: 2, value: 'JANE DOE', reason: 'duplicate' },
            { row: 3, value: 'jane doe', reason: 'duplicate' },
        ]);
    });

    it('accepts 100 characters and skips 101', () => {
        const ok = 'x'.repeat(100);
        expect(parseRosterCsv(`${ok}\n${ok}y`)).toEqual({
            names: [{ row: 1, name: ok }],
            skipped: [{ row: 2, value: `${ok}y`, reason: 'too long' }],
        });
    });

    it('counts characters, not UTF-16 units', () => {
        expect(parseRosterCsv('🥋'.repeat(100)).names).toHaveLength(1);
    });

    it('reads one typed name', () => {
        expect(parseRosterCsv('Jane Doe')).toEqual({ names: [{ row: 1, name: 'Jane Doe' }], skipped: [] });
    });
});

describe('parseRosterCsv: limits', () => {
    it('accepts 500 names after a header and refuses 501', () => {
        const rows = (n: number) => ['name', ...Array.from({ length: n }, (_, i) => `Person ${i}`)].join('\n');
        expect(parseRosterCsv(rows(500)).names).toHaveLength(500);
        expect(errorOf(() => parseRosterCsv(rows(501))).message).toBe('the list has more than 500 names');
    });

    it('does not count blank rows toward the limit', () => {
        const text = Array.from({ length: 500 }, (_, i) => `Person ${i}\n,,`).join('\n');
        expect(parseRosterCsv(text).names).toHaveLength(500);
    });

    it('refuses more than 64 KB, measured in UTF-8 bytes', () => {
        expect(errorOf(() => parseRosterCsv('x'.repeat(64 * 1024 + 1))).message).toBe('the list is larger than 64 KB');
        expect(errorOf(() => parseRosterCsv('é'.repeat(32 * 1024 + 1))).message).toBe('the list is larger than 64 KB');
        expect(() => parseRosterCsv(`a\n${' '.repeat(64 * 1024 - 2)}`)).not.toThrow();
    });
});

describe('rosterNameKey', () => {
    it('ignores case, surrounding and repeated whitespace', () => {
        expect(rosterNameKey('  ÖMER   Çelik ')).toBe(rosterNameKey('ömer çelik'));
    });
});

describe('module boundary', () => {
    it('imports nothing', () => {
        const source = fs.readFileSync(path.join(__dirname, '..', '..', 'src', 'domain', 'rosterCsv.ts'), 'utf8');
        expect(source).not.toMatch(/^\s*import\s/m);
        expect(source).not.toMatch(/require\(/);
    });
});
