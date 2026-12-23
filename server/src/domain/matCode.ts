/**
 * Mat codes: the emoji set, the canonical code, and the code-vs-id discrimination.
 *
 * A code is an unordered pair of distinct emoji from `EMOJI`, sent as their
 * names joined with a dot and sorted in set order (`banana.whale`).
 *
 * Pure: no DB, no imports outside `src/domain` but `crypto`.
 */
import { randomInt } from 'crypto';

/** The emoji set, in display order. The client hardcodes the same names in the same order. */
const EMOJI = [
    { id: 'banana',  glyph: '🍌' },
    { id: 'whale',   glyph: '🐳' },
    { id: 'octopus', glyph: '🐙' },
    { id: 'rocket',  glyph: '🚀' },
    { id: 'donut',   glyph: '🍩' },
    { id: 'dice',    glyph: '🎲' },
] as const;

const EMOJI_INDEX: ReadonlyMap<string, number> = new Map(EMOJI.map((emoji, index) => [emoji.id, index]));

/**
 * Whether a `:matId` segment is routed as a mat code rather than a mat id.
 * Broader than the set on purpose: an unknown name answers "not found" from
 * the code lookup. A UUID has no dot, so it never matches.
 */
const CODE_REGEXP = /^[a-z]+\.[a-z]+$/i;

const ROLES = { ADMIN: 'admin', VIEWER: 'viewer' } as const;

/**
 * Whether `s` is routed as a mat code rather than a mat id
 * (`CODE_REGEXP.test(s)`, so non-strings are coerced the same way).
 */
function isMatCode(s: string): boolean {
    return CODE_REGEXP.test(s);
}

function codeOf(a: number, b: number): string {
    return `${EMOJI[a]!.id}.${EMOJI[b]!.id}`;
}

/** The stored form of `input` (case and order ignored), or null unless it names 2 distinct emoji of the set. */
function canonicalCode(input: string): string | null {
    const parts = input.toLowerCase().split('.');
    if (parts.length !== 2) return null;
    const a = EMOJI_INDEX.get(parts[0]!);
    const b = EMOJI_INDEX.get(parts[1]!);
    if (a === undefined || b === undefined || a === b) return null;
    return a < b ? codeOf(a, b) : codeOf(b, a);
}

/** Every canonical code: each unordered pair of the set once. */
function allCodes(): string[] {
    const codes: string[] = [];
    for (let i = 0; i < EMOJI.length; i++) {
        for (let j = i + 1; j < EMOJI.length; j++) codes.push(codeOf(i, j));
    }
    return codes;
}

/** A random code not in `taken`, or null when every code is taken. */
function pickFreeCode(taken: ReadonlySet<string>): string | null {
    const free = allCodes().filter(code => !taken.has(code));
    if (free.length === 0) return null;
    return free[randomInt(free.length)]!;
}

function isAdminCode(code: { role: string }): boolean {
    return code.role == ROLES.ADMIN;
}

function isViewerCode(code: { role: string }): boolean {
    return code.role == ROLES.VIEWER;
}

export { CODE_REGEXP, EMOJI, ROLES, allCodes, canonicalCode, isMatCode, isAdminCode, isViewerCode, pickFreeCode };
