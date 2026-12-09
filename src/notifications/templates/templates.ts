export interface NotificationTemplateDefinition {
  subject: string;
  /** Base file name in this folder: `<file>.hbs` and `<file>.txt` */
  file: string;
}

export const NOTIFICATION_TEMPLATES = {
  welcome: {
    subject: 'Welcome to Pathway',
    file: 'welcome',
  },
  'password-reset': {
    subject: 'Reset your Pathway password',
    file: 'password-reset',
  },
  'email-verification-otp': {
    subject: 'Your Pathway verification code',
    file: 'email-verification-otp',
  },
  'password-reset-otp': {
    file: 'password-reset-otp',
    subject: 'Your Pathway password reset code',
  },
  'staff-invite': {
    file: 'staff-invite',
    subject: "You've been invited to join Pathway's editorial team",
  },
  'feedback-replied': {
    file: 'feedback-replied',
    subject: 'We replied to your feedback',
  },
  'feedback-resolved': {
    file: 'feedback-resolved',
    subject: 'Your feedback was resolved',
  },
  'roadmap-updated': {
    file: 'roadmap-updated',
    subject: 'A roadmap you saved was updated',
  },
  'email-change-otp': {
    file: 'email-change-otp',
    subject: 'Your Pathway email change verification code',
  },
  'email-change-attempt': {
    file: 'email-change-attempt',
    subject: 'A request was made to change your Pathway email',
  },
  'data-export-ready': {
    file: 'data-export-ready',
    subject: 'Your Pathway data export is ready',
  },
  'account-deleted': {
    file: 'account-deleted',
    subject: 'Your Pathway Account has been deleted',
  },
} as const satisfies Record<string, NotificationTemplateDefinition>;

export type NotificationTemplateName = keyof typeof NOTIFICATION_TEMPLATES;
