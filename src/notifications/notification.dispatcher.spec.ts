import { jest } from '@jest/globals';
import { Test, TestingModule } from '@nestjs/testing';
import {
  NotificationCategory,
  NotificationTargetType,
  NotificationType,
  Prisma,
} from '../generated/prisma/client';
import { NotificationService } from './notification.service';
import { NOTIFICATION_EVENT_CATEGORY } from './notification-events';
import {
  NOTIFICATION_CATEGORY_DEFAULTS,
  type ChannelPreference,
  type NotificationPreferenceMap,
} from './notification-preferences';
import { NotificationPreferencesService } from './notification-preferences.service';
import {
  NotificationDispatcher,
  type PendingEmail,
} from './notification.dispatcher';
import { UserNotificationsService } from './user-notifications.service';

describe('NOTIFICATION_EVENT_CATEGORY', () => {
  it('gives every notification type a category', () => {
    expect(Object.keys(NOTIFICATION_EVENT_CATEGORY).sort()).toEqual(
      Object.values(NotificationType).sort(),
    );
  });

  it('files both feedback types under replies to your feedback and roadmap updates under roadmap updates', () => {
    expect(NOTIFICATION_EVENT_CATEGORY).toEqual({
      FEEDBACK_REPLIED: NotificationCategory.FEEDBACK_REPLIES,
      FEEDBACK_RESOLVED: NotificationCategory.FEEDBACK_REPLIES,
      ROADMAP_UPDATED: NotificationCategory.ROADMAP_UPDATES,
    });
  });
});

describe('NotificationDispatcher', () => {
  let dispatcher: NotificationDispatcher;

  const mockPreferences = {
    getForUser:
      jest.fn<
        (userId: string, tx?: unknown) => Promise<NotificationPreferenceMap>
      >(),
    getCategoryForUsers:
      jest.fn<
        (
          userIds: readonly string[],
          category: NotificationCategory,
          tx?: unknown,
        ) => Promise<Map<string, ChannelPreference>>
      >(),
  };
  const mockNotificationService = {
    send: jest.fn<
      (
        to: string,
        template: string,
        data: Record<string, unknown>,
      ) => Promise<void>
    >(),
  };
  const mockUserNotifications = {
    createMany: jest.fn<(rows: unknown, tx: unknown) => Promise<number>>(),
  };
  const tx = {
    user: {
      findUnique: jest.fn<(args: unknown) => Promise<unknown>>(),
      findMany: jest.fn<(args: unknown) => Promise<unknown>>(),
    },
  };
  const txClient = tx as unknown as Prisma.TransactionClient;

  const input = {
    feedbackId: 'feedback-1',
    recipientUserId: 'user-1',
    actorUserId: 'admin-1',
  };

  const withFeedbackPreference = (preference: ChannelPreference) =>
    mockPreferences.getForUser.mockResolvedValue({
      ...NOTIFICATION_CATEGORY_DEFAULTS,
      FEEDBACK_REPLIES: preference,
    });

  beforeEach(async () => {
    jest.clearAllMocks();
    withFeedbackPreference({ inAppEnabled: true, emailEnabled: true });
    mockUserNotifications.createMany.mockResolvedValue(1);
    tx.user.findUnique.mockResolvedValue({ email: 'user@example.com' });
    mockNotificationService.send.mockResolvedValue(undefined);

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        NotificationDispatcher,
        { provide: NotificationPreferencesService, useValue: mockPreferences },
        { provide: NotificationService, useValue: mockNotificationService },
        { provide: UserNotificationsService, useValue: mockUserNotifications },
      ],
    }).compile();

    dispatcher = module.get(NotificationDispatcher);
  });

  describe('feedbackReplied', () => {
    it('writes one row with the feedback category and target through the transaction', async () => {
      await dispatcher.feedbackReplied(input, txClient);

      expect(mockPreferences.getForUser).toHaveBeenCalledWith(
        'user-1',
        txClient,
      );
      expect(mockUserNotifications.createMany).toHaveBeenCalledWith(
        [
          {
            userId: 'user-1',
            type: NotificationType.FEEDBACK_REPLIED,
            category: NotificationCategory.FEEDBACK_REPLIES,
            title: 'We replied to your feedback',
            body: 'Our team replied to feedback you sent. Open it to read the reply.',
            targetType: NotificationTargetType.FEEDBACK,
            targetId: 'feedback-1',
          },
        ],
        txClient,
      );
    });

    it('writes nothing when in-app is off', async () => {
      withFeedbackPreference({ inAppEnabled: false, emailEnabled: true });

      await dispatcher.feedbackReplied(input, txClient);

      expect(mockUserNotifications.createMany).not.toHaveBeenCalled();
    });

    it('returns a pending email when email is on', async () => {
      const pending = await dispatcher.feedbackReplied(input, txClient);

      expect(tx.user.findUnique).toHaveBeenCalledWith({
        where: { id: 'user-1' },
        select: { email: true },
      });
      expect(pending).toEqual([
        {
          userId: 'user-1',
          type: NotificationType.FEEDBACK_REPLIED,
          to: 'user@example.com',
          template: 'feedback-replied',
          data: {},
        },
      ]);
    });

    it('returns no email, and reads no address, when email is off', async () => {
      withFeedbackPreference({ inAppEnabled: true, emailEnabled: false });

      const pending = await dispatcher.feedbackReplied(input, txClient);

      expect(pending).toEqual([]);
      expect(tx.user.findUnique).not.toHaveBeenCalled();
      expect(mockUserNotifications.createMany).toHaveBeenCalled();
    });

    it('produces nothing when the recipient is the actor', async () => {
      const pending = await dispatcher.feedbackReplied(
        { ...input, actorUserId: 'user-1' },
        txClient,
      );

      expect(pending).toEqual([]);
      expect(mockPreferences.getForUser).not.toHaveBeenCalled();
      expect(mockUserNotifications.createMany).not.toHaveBeenCalled();
    });

    it('sends nothing itself', async () => {
      await dispatcher.feedbackReplied(input, txClient);

      expect(mockNotificationService.send).not.toHaveBeenCalled();
    });
  });

  describe('feedbackResolved', () => {
    it('writes one row of the resolved type, with its own copy, through the transaction', async () => {
      await dispatcher.feedbackResolved(input, txClient);

      expect(mockPreferences.getForUser).toHaveBeenCalledWith(
        'user-1',
        txClient,
      );
      expect(mockUserNotifications.createMany).toHaveBeenCalledWith(
        [
          {
            userId: 'user-1',
            type: NotificationType.FEEDBACK_RESOLVED,
            category: NotificationCategory.FEEDBACK_REPLIES,
            title: 'Your feedback was resolved',
            body: 'Our team resolved feedback you sent. Open it to see the outcome.',
            targetType: NotificationTargetType.FEEDBACK,
            targetId: 'feedback-1',
          },
        ],
        txClient,
      );
    });

    it('has different copy from the reply notification', async () => {
      await dispatcher.feedbackReplied(input, txClient);
      await dispatcher.feedbackResolved(input, txClient);

      const [[replied], [resolved]] = mockUserNotifications.createMany.mock
        .calls as unknown as [
        [Array<{ type: string; title: string; body: string }>],
        [Array<{ type: string; title: string; body: string }>],
      ];

      expect(replied[0].type).not.toBe(resolved[0].type);
      expect(replied[0].title).not.toBe(resolved[0].title);
      expect(replied[0].body).not.toBe(resolved[0].body);
    });

    it('writes nothing when in-app is off', async () => {
      withFeedbackPreference({ inAppEnabled: false, emailEnabled: true });

      await dispatcher.feedbackResolved(input, txClient);

      expect(mockUserNotifications.createMany).not.toHaveBeenCalled();
    });

    it('returns a pending email with its own template when email is on', async () => {
      const pending = await dispatcher.feedbackResolved(input, txClient);

      expect(pending).toEqual([
        {
          userId: 'user-1',
          type: NotificationType.FEEDBACK_RESOLVED,
          to: 'user@example.com',
          template: 'feedback-resolved',
          data: {},
        },
      ]);
    });

    it('returns no email, and reads no address, when email is off', async () => {
      withFeedbackPreference({ inAppEnabled: true, emailEnabled: false });

      const pending = await dispatcher.feedbackResolved(input, txClient);

      expect(pending).toEqual([]);
      expect(tx.user.findUnique).not.toHaveBeenCalled();
      expect(mockUserNotifications.createMany).toHaveBeenCalled();
    });

    it('produces nothing when the recipient is the actor', async () => {
      const pending = await dispatcher.feedbackResolved(
        { ...input, actorUserId: 'user-1' },
        txClient,
      );

      expect(pending).toEqual([]);
      expect(mockPreferences.getForUser).not.toHaveBeenCalled();
      expect(mockUserNotifications.createMany).not.toHaveBeenCalled();
    });

    it('sends nothing itself', async () => {
      await dispatcher.feedbackResolved(input, txClient);

      expect(mockNotificationService.send).not.toHaveBeenCalled();
    });
  });

  describe('roadmapUpdated', () => {
    const roadmapInput = {
      careerId: 'career-1',
      careerTitle: 'Frontend Engineer',
      pathwayId: 'pathway-1',
      recipientUserIds: ['user-1', 'user-2', 'user-3'],
    };
    const on = { inAppEnabled: true, emailEnabled: true };

    const withRoadmapPreferences = (
      preferences: Record<string, ChannelPreference>,
    ) =>
      mockPreferences.getCategoryForUsers.mockResolvedValue(
        new Map(Object.entries(preferences)),
      );

    beforeEach(() => {
      withRoadmapPreferences({ 'user-1': on, 'user-2': on, 'user-3': on });
      tx.user.findMany.mockResolvedValue([
        { id: 'user-1', email: 'one@example.com' },
      ]);
    });

    it('reads every recipient in one preference query through the transaction', async () => {
      await dispatcher.roadmapUpdated(roadmapInput, txClient);

      expect(mockPreferences.getCategoryForUsers).toHaveBeenCalledWith(
        roadmapInput.recipientUserIds,
        NotificationCategory.ROADMAP_UPDATES,
        txClient,
      );
      expect(mockPreferences.getForUser).not.toHaveBeenCalled();
    });

    it('writes one row per recipient targeting the pathway, with the career in metadata', async () => {
      await dispatcher.roadmapUpdated(roadmapInput, txClient);

      const [rows] = mockUserNotifications.createMany.mock.calls[0];
      expect(rows).toHaveLength(3);
      expect((rows as unknown[])[0]).toEqual({
        userId: 'user-1',
        type: NotificationType.ROADMAP_UPDATED,
        category: NotificationCategory.ROADMAP_UPDATES,
        title: 'Frontend Engineer roadmap updated',
        body: 'We updated this roadmap. Your progress is saved.',
        targetType: NotificationTargetType.PATHWAY,
        targetId: 'pathway-1',
        metadata: { careerId: 'career-1' },
      });
    });

    it('skips a user who turned the category off, in app and by email', async () => {
      withRoadmapPreferences({
        'user-1': on,
        'user-2': { inAppEnabled: false, emailEnabled: false },
        'user-3': { inAppEnabled: true, emailEnabled: false },
      });

      await dispatcher.roadmapUpdated(roadmapInput, txClient);

      const [rows] = mockUserNotifications.createMany.mock.calls[0];
      expect((rows as { userId: string }[]).map((r) => r.userId)).toEqual([
        'user-1',
        'user-3',
      ]);
      expect(tx.user.findMany).toHaveBeenCalledWith({
        where: { id: { in: ['user-1'] } },
        select: { id: true, email: true },
      });
    });

    it('returns a pending email per email-enabled recipient', async () => {
      const pending = await dispatcher.roadmapUpdated(roadmapInput, txClient);

      expect(pending).toEqual([
        {
          userId: 'user-1',
          type: NotificationType.ROADMAP_UPDATED,
          to: 'one@example.com',
          template: 'roadmap-updated',
          data: { careerTitle: 'Frontend Engineer' },
        },
      ]);
    });

    it('reads no emails when nobody has email on', async () => {
      withRoadmapPreferences({
        'user-1': { inAppEnabled: true, emailEnabled: false },
      });

      const pending = await dispatcher.roadmapUpdated(roadmapInput, txClient);

      expect(pending).toEqual([]);
      expect(tx.user.findMany).not.toHaveBeenCalled();
    });
  });

  describe('sendPendingEmails', () => {
    const email = (userId: string): PendingEmail => ({
      userId,
      type: NotificationType.FEEDBACK_REPLIED,
      to: `${userId}@example.com`,
      template: 'feedback-replied',
      data: {},
    });

    it('sends each pending email', async () => {
      await dispatcher.sendPendingEmails([email('user-1'), email('user-2')]);

      expect(mockNotificationService.send).toHaveBeenCalledTimes(2);
      expect(mockNotificationService.send).toHaveBeenCalledWith(
        'user-1@example.com',
        'feedback-replied',
        {},
      );
    });

    it('keeps sending after a failure and does not reject', async () => {
      mockNotificationService.send
        .mockRejectedValueOnce(new Error('provider down'))
        .mockResolvedValueOnce(undefined);

      await expect(
        dispatcher.sendPendingEmails([email('user-1'), email('user-2')]),
      ).resolves.toBeUndefined();
      expect(mockNotificationService.send).toHaveBeenCalledTimes(2);
    });
  });
});
