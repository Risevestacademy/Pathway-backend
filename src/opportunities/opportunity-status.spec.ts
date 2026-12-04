import { OpportunityVerification } from '../generated/prisma/client';
import {
  ALLOWED_VERIFICATION_TRANSITIONS,
  buildStatusUpdateData,
  isAllowedTransition,
  needsVerifierChecks,
  type OpportunityStatusRow,
  toCompletenessInput,
  toStatusResult,
} from './opportunity-status';

const { DRAFT, VERIFIED, WITHDRAWN } = OpportunityVerification;

describe('opportunity status rules', () => {
  const now = new Date('2026-12-04T12:00:00.000Z');

  describe('isAllowedTransition', () => {
    it.each([
      [DRAFT, VERIFIED],
      [VERIFIED, WITHDRAWN],
      [WITHDRAWN, VERIFIED],
    ])('allows %s to %s', (from, to) => {
      expect(isAllowedTransition(from, to)).toBe(true);
    });

    it.each([
      [DRAFT, WITHDRAWN],
      [DRAFT, DRAFT],
      [VERIFIED, DRAFT],
      [VERIFIED, VERIFIED],
      [WITHDRAWN, DRAFT],
      [WITHDRAWN, WITHDRAWN],
    ])('refuses %s to %s', (from, to) => {
      expect(isAllowedTransition(from, to)).toBe(false);
    });

    it('lists exactly three allowed moves, so a new state cannot slip in', () => {
      const total = Object.values(ALLOWED_VERIFICATION_TRANSITIONS).reduce(
        (sum, targets) => sum + targets.length,
        0,
      );

      expect(total).toBe(3);
    });
  });

  describe('needsVerifierChecks', () => {
    it('applies only to a move to VERIFIED', () => {
      expect(needsVerifierChecks(VERIFIED)).toBe(true);
      expect(needsVerifierChecks(WITHDRAWN)).toBe(false);
      expect(needsVerifierChecks(DRAFT)).toBe(false);
    });
  });

  describe('buildStatusUpdateData', () => {
    it('records the verifier and the time on a move to VERIFIED', () => {
      expect(
        buildStatusUpdateData({
          target: VERIFIED,
          markChecked: false,
          userId: 'reviewer-1',
          now,
        }),
      ).toEqual({
        verification: VERIFIED,
        verifiedById: 'reviewer-1',
        verifiedAt: now,
      });
    });

    it('changes only verification on a withdrawal', () => {
      expect(
        buildStatusUpdateData({
          target: WITHDRAWN,
          markChecked: false,
          userId: 'reviewer-1',
          now,
        }),
      ).toEqual({ verification: WITHDRAWN });
    });

    it('sets only the last-checked time on a check', () => {
      expect(
        buildStatusUpdateData({
          markChecked: true,
          userId: 'reviewer-1',
          now,
        }),
      ).toEqual({ lastCheckedAt: now });
    });

    it('combines a move and a check', () => {
      expect(
        buildStatusUpdateData({
          target: VERIFIED,
          markChecked: true,
          userId: 'reviewer-1',
          now,
        }),
      ).toEqual({
        verification: VERIFIED,
        verifiedById: 'reviewer-1',
        verifiedAt: now,
        lastCheckedAt: now,
      });
    });
  });

  describe('mappers', () => {
    const row: OpportunityStatusRow = {
      id: 'opp-1',
      verification: DRAFT,
      verifiedById: null,
      verifiedAt: null,
      lastCheckedAt: null,
      createdById: 'user-1',
      updatedAt: now,
      organisation: 'Org',
      applyUrl: 'https://example.com/apply',
      location: 'Remote',
      description: 'Description.',
      audience: ['Students'],
      deadline: null,
      deadlineUnknown: true,
      careers: [{ careerId: 'career-1' }, { careerId: 'career-2' }],
    };

    it('maps a row to the completeness input', () => {
      expect(toCompletenessInput(row)).toEqual({
        organisation: 'Org',
        applyUrl: 'https://example.com/apply',
        location: 'Remote',
        description: 'Description.',
        audience: ['Students'],
        careerIds: ['career-1', 'career-2'],
        deadline: null,
        deadlineUnknown: true,
      });
    });

    it('returns only the status fields, never the creator', () => {
      expect(toStatusResult(row)).toEqual({
        id: 'opp-1',
        verification: DRAFT,
        verifiedById: null,
        verifiedAt: null,
        lastCheckedAt: null,
      });
    });
  });
});
