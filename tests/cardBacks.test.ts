import { describe, expect, it } from 'vitest';
import { BACK_ID, backKind, fileKey, matcher } from '../src/data/artSync';

describe('card back files', () => {
  it('names a spellbook or atlas back', () => {
    expect(backKind(fileKey('cardback.png'))).toBe('spellbook');
    expect(backKind(fileKey('Card Back.jpg'))).toBe('spellbook');
    expect(backKind(fileKey('spellbook-back.png'))).toBe('spellbook');
    expect(backKind(fileKey('atlas_back.png'))).toBe('atlas');
    expect(backKind(fileKey('Site Card Back.webp'))).toBe('atlas');
    expect(backKind(fileKey('backs/cardbacks.png'))).toBe('spellbook');
  });
  it('leaves card images alone', () => {
    for (const f of ['008-trappers_rest-pd-s.png', 'backstab.png', 'Feedback Loop.png', 'apprentice_wizard.png']) expect(backKind(fileKey(f))).toBeNull();
  });
  it('the matcher files a back under its own id, before any card name', () => {
    const m = matcher([]);
    expect(m(fileKey('atlas_back.png'))).toEqual({ id: BACK_ID.atlas, variant: 'base', exact: true });
    expect(m(fileKey('cardback.png'))).toEqual({ id: BACK_ID.spellbook, variant: 'base', exact: true });
  });
});
