/**
 * Parses a competitor roster from CSV text: a Google Sheets CSV export, a
 * paste of Sheets cells (tab-separated), or a single typed name.
 *
 * Only the first column is read. A header row (`name`, `names`, `competitor`,
 * `competitors`, any case) is skipped, as are blank rows and rows whose first
 * cell is blank. Row numbers are 1-based and count the header and blank rows,
 * so they match the row numbers in the spreadsheet.
 *
 * Pure: no imports.
 */

export const MAX_ROSTER_ROWS = 500;
export const MAX_ROSTER_BYTES = 64 * 1024;
export const MAX_NAME_LENGTH = 100;

const HEADERS = new Set(['name', 'names', 'competitor', 'competitors']);

export type RosterSkipReason = 'duplicate' | 'too long';

export interface RosterCsv {
    names: { row: number; name: string }[];
    skipped: { row: number; value: string; reason: RosterSkipReason }[];
}

/** Input the parser cannot make sense of; `message` is shown to the user. */
export class RosterCsvError extends Error {
    constructor(message: string) {
        super(message);
        this.name = 'RosterCsvError';
    }
}

/** Trims and collapses inner whitespace. */
export function normalizeRosterName(value: string): string {
    return value.replace(/\s+/g, ' ').trim();
}

/** The key two names are compared by: normalized and lowercased. */
export function rosterNameKey(value: string): string {
    return normalizeRosterName(value).toLowerCase();
}

export function parseRosterCsv(input: string): RosterCsv {
    if (new TextEncoder().encode(input).length > MAX_ROSTER_BYTES) {
        throw new RosterCsvError(`the list is larger than ${MAX_ROSTER_BYTES / 1024} KB`);
    }
    const text = input.startsWith('\uFEFF') ? input.slice(1) : input;
    const firstLine = text.split(/\r\n|\n|\r/).find(line => line.trim() !== '') ?? '';
    const records = parseRecords(text, firstLine.includes('\t') ? '\t' : ',');

    const result: RosterCsv = { names: [], skipped: [] };
    const seen = new Set<string>();
    let headerChecked = false;
    let rows = 0;

    records.forEach((fields, index) => {
        const row = index + 1;
        const name = normalizeRosterName(fields[0] ?? '');
        if (name === '') return;
        if (!headerChecked) {
            headerChecked = true;
            if (HEADERS.has(name.toLowerCase())) return;
        }
        if (++rows > MAX_ROSTER_ROWS) {
            throw new RosterCsvError(`the list has more than ${MAX_ROSTER_ROWS} names`);
        }
        const key = name.toLowerCase();
        if ([...name].length > MAX_NAME_LENGTH) {
            result.skipped.push({ row, value: name, reason: 'too long' });
        } else if (seen.has(key)) {
            result.skipped.push({ row, value: name, reason: 'duplicate' });
        } else {
            seen.add(key);
            result.names.push({ row, name });
        }
    });
    return result;
}

/**
 * RFC 4180 records. A field that starts with `"` is quoted: it may hold the
 * delimiter, line breaks and `""` for a quote. A quote anywhere else is a
 * literal character. Line breaks are `\r\n`, `\n` or `\r`.
 */
function parseRecords(text: string, delimiter: string): string[][] {
    const records: string[][] = [];
    let record: string[] = [];
    let field = '';
    // start: at a field's first character; plain: in an unquoted field;
    // quoted: inside quotes; quote: just read a quote inside quotes.
    let state: 'start' | 'plain' | 'quoted' | 'quote' = 'start';
    let quoteRow = 0;

    const endField = () => { record.push(field); field = ''; state = 'start'; };
    const endRecord = () => { endField(); records.push(record); record = []; };

    for (let i = 0; i < text.length; i++) {
        const c = text[i];
        if (state === 'quoted') {
            if (c === '"') state = 'quote';
            else field += c;
            continue;
        }
        if (state === 'quote') {
            if (c === '"') { field += '"'; state = 'quoted'; continue; }
            state = 'plain';
        }
        if (c === delimiter) {
            endField();
        } else if (c === '\n' || c === '\r') {
            if (c === '\r' && text[i + 1] === '\n') i++;
            endRecord();
        } else if (c === '"' && state === 'start') {
            state = 'quoted';
            quoteRow = records.length + 1;
        } else {
            field += c;
            state = 'plain';
        }
    }
    if (state === 'quoted') throw new RosterCsvError(`row ${quoteRow}: a quote is never closed`);
    if (state !== 'start' || record.length > 0) endRecord();
    return records;
}
