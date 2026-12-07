import { describe, expect, it } from '@jest/globals';
import { ContentType } from '../../generated/prisma/client';
import { summarizeChanges } from './career-history';

describe('summarizeChanges', () => {
  it('counts each content type, in a fixed order, with plurals', () => {
    expect(
      summarizeChanges([
        ContentType.PATHWAY_STEP,
        ContentType.CAREER,
        ContentType.PATHWAY_STEP,
        ContentType.OUTLOOK,
      ]),
    ).toBe('1 career, 2 steps, 1 outlook entry published');
  });

  it('labels every content type', () => {
    const summary = summarizeChanges(Object.values(ContentType));

    expect(summary).not.toMatch(/undefined/);
    expect(summary.split(', ')).toHaveLength(Object.values(ContentType).length);
  });

  it('says nothing was published for no revisions', () => {
    expect(summarizeChanges([])).toBe('Nothing published');
  });
});
