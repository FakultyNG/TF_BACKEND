import { NotificationAudience, NotificationStatus } from "@prisma/client";
import { NotificationsService } from "../src/notifications/notifications.service";

describe("notification visibility", () => {
  it("does not expose an older all-users notification to a newly registered user", async () => {
    const userCreatedAt = new Date("2026-12-07T12:00:00.000Z");
    const prisma = {
      user: { findUnique: jest.fn().mockResolvedValue({ createdAt: userCreatedAt }) },
      notification: {
        findMany: jest.fn().mockResolvedValue([]),
        count: jest.fn().mockResolvedValue(0)
      },
      $transaction: jest.fn().mockImplementation((queries: Promise<unknown>[]) => Promise.all(queries))
    };
    const service = new NotificationsService(prisma as never, {} as never);

    await service.listUserNotifications("new_user", {});

    const where = prisma.notification.findMany.mock.calls[0][0].where;
    expect(where.OR).toEqual(expect.arrayContaining([
      expect.objectContaining({
        audience: NotificationAudience.all_users,
        createdAt: { gte: userCreatedAt }
      })
    ]));
    expect(where.status).toBe(NotificationStatus.published);
  });

  it("keeps targeted notifications visible regardless of account age", async () => {
    const userCreatedAt = new Date("2026-12-07T12:00:00.000Z");
    const prisma = {
      user: { findUnique: jest.fn().mockResolvedValue({ createdAt: userCreatedAt }) },
      notification: {
        findMany: jest.fn().mockResolvedValue([]),
        count: jest.fn().mockResolvedValue(0)
      },
      $transaction: jest.fn().mockImplementation((queries: Promise<unknown>[]) => Promise.all(queries))
    };
    const service = new NotificationsService(prisma as never, {} as never);

    await service.listUserNotifications("new_user", {});

    const where = prisma.notification.findMany.mock.calls[0][0].where;
    expect(where.OR).toEqual(expect.arrayContaining([
      { audience: NotificationAudience.specific_user, targetUserId: "new_user" }
    ]));
  });
});
