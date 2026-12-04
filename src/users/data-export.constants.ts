/**
 * The ONLY source of export content. Adding a model here is the only change
 * needed to include it in a user's data export.
 */
export const EXPORTED_MODELS = [
  'profile',
  'identities',
  'userSkills',
  'pathways',
  'pathwayProgress',
  'activityLedger',
  'badges',
  'savedCareers',
  'savedOpportunities',
  'submittedFeedback',
  'notifications',
  'notificationPreferences',
] as const;

export type ExportedModel = (typeof EXPORTED_MODELS)[number];

/**
 * Models that must NEVER appear in an export. Not used at runtime — the builder
 * only reads EXPORTED_MODELS. Exists so a reviewer sees the exclusion is
 * deliberate, and so a unit test can assert every user-linked model is either
 * exported or explicitly excluded with a reason.
 */
export const EXCLUDED_MODELS: Record<string, string> = {
  refreshToken: 'credential',
  passwordResetToken: 'credential',
  passwordResetOtp: 'credential',
  emailVerificationOtp: 'credential',
  emailChangeOtp: 'credential',
  contentRevision: 'staff-only',
  staffInvite: 'staff-only',
  feedbackNote: 'staff-only',
  revisionSession: 'staff-only',
};
