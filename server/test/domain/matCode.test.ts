import { describe, expect, it } from 'bun:test';
import { EMOJI, allCodes, canonicalCode, pickFreeCode } from '../../src/domain/matCode';

describe('EMOJI', () => {
    it('is the six names in display order', () => {
        expect(EMOJI.map(emoji => emoji.id)).toEqual(['banana', 'whale', 'octopus', 'rocket', 'donut', 'dice']);
    });
});

describe('canonicalCode', () => {
    it('keeps a code already in set order', () => {
        expect(canonicalCode('banana.whale')).toBe('banana.whale');
    });

    it('sorts the names in set order and lowercases them', () => {
        expect(canonicalCode('whale.banana')).toBe('banana.whale');
        expect(canonicalCode('DICE.Octopus')).toBe('octopus.dice');
    });

    it('is null for a repeated name, an unknown name, or the wrong number of parts', () => {
        expect(canonicalCode('banana.banana')).toBeNull();
        expect(canonicalCode('banana.apple')).toBeNull();
        expect(canonicalCode('no.such')).toBeNull();
        expect(canonicalCode('banana')).toBeNull();
        expect(canonicalCode('banana.whale.dice')).toBeNull();
        expect(canonicalCode('')).toBeNull();
    });
});

describe('allCodes', () => {
    it('is the 15 distinct canonical pairs', () => {
        const codes = allCodes();
        expect(codes).toHaveLength(15);
        expect(new Set(codes).size).toBe(15);
        for (const code of codes) expect(canonicalCode(code)).toBe(code);
    });
});

describe('pickFreeCode', () => {
    it('never picks a taken code', () => {
        const codes = allCodes();
        const taken = new Set(codes.slice(0, 13));
        for (let i = 0; i < 50; i++) {
            const code = pickFreeCode(taken);
            expect(code === codes[13] || code === codes[14]).toBe(true);
        }
    });

    it('picks the one free code', () => {
        const codes = allCodes();
        expect(pickFreeCode(new Set(codes.slice(1)))).toBe(codes[0]!);
    });

    it('is null when every code is taken', () => {
        expect(pickFreeCode(new Set(allCodes()))).toBeNull();
    });
});
