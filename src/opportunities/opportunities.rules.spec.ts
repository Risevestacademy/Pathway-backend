import {
  canVerify,
  deriveStatus,
  findCompletenessProblems,
  findDeadlineProblem,
  isVisible,
  type CompletenessProblemCode,
  type OpportunityCompletenessInput,
} from './opportunities.rules';

describe('Opportunity Rules', () => {
  // Fixed 'now' for deterministic tests
  const now = new Date('2026-11-04T12:00:00.000Z');
  const dayMs = 24 * 60 * 60 * 1000;

  const baseOpportunity = {
    verification: 'VERIFIED' as const,
    deadlineUnknown: false,
    deadline: null as Date | null,
  };

  describe('isVisible', () => {
    it('is false for DRAFT', () => {
      expect(
        isVisible({ ...baseOpportunity, verification: 'DRAFT' }, now),
      ).toBe(false);
    });

    it('is false for WITHDRAWN', () => {
      expect(
        isVisible({ ...baseOpportunity, verification: 'WITHDRAWN' }, now),
      ).toBe(false);
    });

    it('is true if deadline is in the future', () => {
      const opp = {
        ...baseOpportunity,
        deadline: new Date(now.getTime() + dayMs),
      };
      expect(isVisible(opp, now)).toBe(true);
    });

    it('is false if deadline passed 1 minute ago', () => {
      const opp = {
        ...baseOpportunity,
        deadline: new Date(now.getTime() - 60000),
      };
      expect(isVisible(opp, now)).toBe(false);
    });

    it('is true when there is no deadline, regardless of deadlineUnknown', () => {
      expect(
        isVisible(
          { ...baseOpportunity, deadline: null, deadlineUnknown: false },
          now,
        ),
      ).toBe(true);
      expect(
        isVisible(
          { ...baseOpportunity, deadline: null, deadlineUnknown: true },
          now,
        ),
      ).toBe(true);
    });

    it('is true for a verified rolling listing', () => {
      const opp = {
        ...baseOpportunity,
        deadline: null,
        deadlineUnknown: true,
      };
      expect(deriveStatus(opp, now)).toBe('ROLLING');
      expect(isVisible(opp, now)).toBe(true);
    });

    it('is false for a rolling listing that is not verified', () => {
      expect(
        isVisible(
          {
            verification: 'DRAFT',
            deadline: null,
            deadlineUnknown: true,
          },
          now,
        ),
      ).toBe(false);
    });
  });

  describe('deriveStatus', () => {
    it('returns CLOSED if deadline passed a minute ago', () => {
      const opp = {
        ...baseOpportunity,
        deadline: new Date(now.getTime() - 60000),
      };
      expect(deriveStatus(opp, now)).toBe('CLOSED');
    });

    it('returns CLOSED at exactly the deadline', () => {
      expect(deriveStatus({ ...baseOpportunity, deadline: now }, now)).toBe(
        'CLOSED',
      );
    });

    it('returns CLOSING_SOON a minute before the deadline', () => {
      const opp = {
        ...baseOpportunity,
        deadline: new Date(now.getTime() + 60000),
      };
      expect(deriveStatus(opp, now)).toBe('CLOSING_SOON');
    });

    it('returns CLOSING_SOON at exactly 7 days', () => {
      const opp = {
        ...baseOpportunity,
        deadline: new Date(now.getTime() + 7 * dayMs),
      };
      expect(deriveStatus(opp, now)).toBe('CLOSING_SOON');
    });

    it('returns OPEN a minute past 7 days', () => {
      const opp = {
        ...baseOpportunity,
        deadline: new Date(now.getTime() + 7 * dayMs + 60000),
      };
      expect(deriveStatus(opp, now)).toBe('OPEN');
    });

    it('returns OPEN at 8 days', () => {
      const opp = {
        ...baseOpportunity,
        deadline: new Date(now.getTime() + 8 * dayMs),
      };
      expect(deriveStatus(opp, now)).toBe('OPEN');
    });

    it('returns ROLLING when there is no deadline, regardless of deadlineUnknown', () => {
      expect(
        deriveStatus(
          { ...baseOpportunity, deadline: null, deadlineUnknown: true },
          now,
        ),
      ).toBe('ROLLING');
      expect(
        deriveStatus(
          { ...baseOpportunity, deadline: null, deadlineUnknown: false },
          now,
        ),
      ).toBe('ROLLING');
    });

    it('only ever returns one of the four public statuses', () => {
      const allowed = ['OPEN', 'CLOSING_SOON', 'CLOSED', 'ROLLING'];
      const offsets = [
        null,
        -dayMs,
        -60000,
        0,
        60000,
        7 * dayMs,
        7 * dayMs + 60000,
        8 * dayMs,
        365 * dayMs,
      ];

      for (const offset of offsets) {
        for (const deadlineUnknown of [true, false]) {
          for (const verification of [
            'DRAFT',
            'VERIFIED',
            'WITHDRAWN',
          ] as const) {
            const status = deriveStatus(
              {
                verification,
                deadlineUnknown,
                deadline:
                  offset === null ? null : new Date(now.getTime() + offset),
              },
              now,
            );

            expect(allowed).toContain(status);
          }
        }
      }
    });
  });

  describe('completeness', () => {
    type TextField = 'organisation' | 'applyUrl' | 'location' | 'description';

    const complete: OpportunityCompletenessInput = {
      organisation: 'Example Tech Ltd',
      applyUrl: 'https://example.com/apply',
      location: 'Lagos, Nigeria',
      description: 'A three-month internship.',
      audience: ['Students'],
      careerIds: ['career-1'],
      deadline: new Date(now.getTime() + 30 * dayMs),
      deadlineUnknown: false,
    };

    const codes = (input: OpportunityCompletenessInput) =>
      findCompletenessProblems(input).map((problem) => problem.code);

    it('has no problems for a complete dated listing', () => {
      expect(findCompletenessProblems(complete)).toEqual([]);
    });

    it('has no problems for a complete rolling listing', () => {
      expect(
        findCompletenessProblems({
          ...complete,
          deadline: null,
          deadlineUnknown: true,
        }),
      ).toEqual([]);
    });

    it.each<[TextField, CompletenessProblemCode]>([
      ['organisation', 'MISSING_ORGANISATION'],
      ['applyUrl', 'MISSING_APPLY_URL'],
      ['location', 'MISSING_LOCATION'],
      ['description', 'MISSING_DESCRIPTION'],
    ])('reports a blank %s as %s', (field, code) => {
      const input: OpportunityCompletenessInput = { ...complete };
      input[field] = '';

      expect(findCompletenessProblems(input)).toEqual([
        expect.objectContaining({ code, field }),
      ]);
    });

    it('treats whitespace-only text as missing', () => {
      expect(codes({ ...complete, organisation: '   ' })).toEqual([
        'MISSING_ORGANISATION',
      ]);
    });

    it('reports a listing with no career link', () => {
      expect(codes({ ...complete, careerIds: [] })).toEqual([
        'MISSING_CAREER_LINK',
      ]);
    });

    it('reports a listing with no audience entry', () => {
      expect(codes({ ...complete, audience: [] })).toEqual([
        'MISSING_AUDIENCE',
      ]);
    });

    it('treats an audience of blank entries as missing', () => {
      expect(codes({ ...complete, audience: ['', '  '] })).toEqual([
        'MISSING_AUDIENCE',
      ]);
    });

    it('accepts an audience with one real entry among blanks', () => {
      expect(codes({ ...complete, audience: ['', 'Students'] })).toEqual([]);
    });

    it('fails a listing with no deadline and deadlineUnknown false', () => {
      expect(
        codes({ ...complete, deadline: null, deadlineUnknown: false }),
      ).toEqual(['DEADLINE_REQUIRED']);
    });

    it('fails a listing with both a deadline and deadlineUnknown', () => {
      expect(codes({ ...complete, deadlineUnknown: true })).toEqual([
        'DEADLINE_AND_UNKNOWN',
      ]);
    });

    it('reports every problem at once, in a fixed order', () => {
      expect(
        codes({
          organisation: '',
          applyUrl: '',
          location: '',
          description: '',
          audience: [],
          careerIds: [],
          deadline: null,
          deadlineUnknown: false,
        }),
      ).toEqual([
        'MISSING_ORGANISATION',
        'MISSING_APPLY_URL',
        'MISSING_LOCATION',
        'MISSING_DESCRIPTION',
        'MISSING_CAREER_LINK',
        'MISSING_AUDIENCE',
        'DEADLINE_REQUIRED',
      ]);
    });

    describe('findDeadlineProblem', () => {
      it('accepts a deadline alone', () => {
        expect(
          findDeadlineProblem({ deadline: now, deadlineUnknown: false }),
        ).toBeNull();
      });

      it('accepts deadlineUnknown alone', () => {
        expect(
          findDeadlineProblem({ deadline: null, deadlineUnknown: true }),
        ).toBeNull();
      });

      it('rejects neither', () => {
        expect(
          findDeadlineProblem({ deadline: null, deadlineUnknown: false }),
        ).toMatchObject({ code: 'DEADLINE_REQUIRED' });
      });

      it('rejects both', () => {
        expect(
          findDeadlineProblem({ deadline: now, deadlineUnknown: true }),
        ).toMatchObject({ code: 'DEADLINE_AND_UNKNOWN' });
      });
    });
  });

  describe('canVerify (creator rule)', () => {
    it('blocks the creator from verifying their own listing', () => {
      expect(
        canVerify(
          { createdById: 'user-1' },
          { id: 'user-1', role: 'REVIEWER' },
        ),
      ).toBe(false);
    });

    it('allows a different reviewer', () => {
      expect(
        canVerify(
          { createdById: 'user-1' },
          { id: 'user-2', role: 'REVIEWER' },
        ),
      ).toBe(true);
    });

    it('allows an ADMIN to verify their own listing', () => {
      expect(
        canVerify({ createdById: 'admin-1' }, { id: 'admin-1', role: 'ADMIN' }),
      ).toBe(true);
    });

    it('allows anyone to verify a listing with no recorded creator', () => {
      expect(
        canVerify({ createdById: null }, { id: 'user-1', role: 'REVIEWER' }),
      ).toBe(true);
    });
  });
});
