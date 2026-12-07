import { DailyBreadGiftStatus, DailyBreadGiftType } from "@prisma/client";
import { DailyBreadService } from "../src/daily-bread/daily-bread.service";
import { GiftAudience } from "../src/daily-bread/dto/create-grocery-gift.dto";
import { ResidenceService } from "../src/residence/residence.service";

describe("Residence and Daily Bread", () => {
  it("upserts a residence for the authenticated user", async () => {
    const residence = {
      id: "res_1",
      userId: "user_1",
      addressLine: " 12 Example Street ",
      postalCode: "100001",
      city: "Ikeja",
      state: "Lagos",
      landmark: "Market",
      country: "Nigeria",
      isDefault: true,
      createdAt: new Date(),
      updatedAt: new Date()
    };
    const prisma = { residence: { upsert: jest.fn().mockResolvedValue(residence) } };
    const service = new ResidenceService(prisma as never);

    await expect(service.upsert("user_1", {
      addressLine: " 12 Example Street ",
      postalCode: "100001",
      city: "Ikeja",
      state: "Lagos",
      landmark: "Market",
      country: "Nigeria"
    })).resolves.toMatchObject({ exists: true, residence: { addressLine: " 12 Example Street " } });
    expect(prisma.residence.upsert).toHaveBeenCalledWith(expect.objectContaining({
      where: { userId: "user_1" },
      create: expect.objectContaining({ addressLine: "12 Example Street" }),
      update: expect.objectContaining({ addressLine: "12 Example Street" })
    }));
  });

  it("creates grocery gifts for selected active users and notifies each recipient", async () => {
    const gift = {
      id: "gift_1",
      userId: "user_1",
      type: DailyBreadGiftType.grocery,
      status: DailyBreadGiftStatus.address_required,
      title: "10kg Rice",
      subtitle: "For another day to try again.",
      description: "We’ll deliver to your home.",
      metadata: { audience: "specific_users" },
      residenceSnapshot: null,
      addressConfirmedAt: null,
      createdAt: new Date(),
      updatedAt: new Date()
    };
    const tx = {
      residence: { findUnique: jest.fn().mockResolvedValue(null) },
      dailyBreadGift: { create: jest.fn().mockResolvedValue(gift) },
      auditLog: { create: jest.fn().mockResolvedValue({}) }
    };
    const prisma = {
      user: { findMany: jest.fn().mockResolvedValue([{ id: "user_1" }]) },
      $transaction: jest.fn((callback: (client: typeof tx) => Promise<unknown>) => callback(tx))
    };
    const notifications = { createAndPushNotification: jest.fn().mockResolvedValue({ notification: { id: "n_1" } }) };
    const service = new DailyBreadService(prisma as never, notifications as never);

    await expect(service.createGroceryGift("admin_1", {
      title: "10kg Rice",
      subtitle: "For another day to try again.",
      description: "We’ll deliver to your home.",
      audience: GiftAudience.specific_users,
      userIds: ["user_1"]
    })).resolves.toMatchObject({ issued: 1 });
    expect(tx.dailyBreadGift.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        userId: "user_1",
        status: DailyBreadGiftStatus.address_required,
        type: DailyBreadGiftType.grocery
      })
    }));
    expect(notifications.createAndPushNotification).toHaveBeenCalledWith(expect.objectContaining({
      type: "daily_bread_received",
      targetUserId: "user_1",
      deepLink: "transfa://daily-bread/grocery/gift_1"
    }));
  });

  it("confirms grocery delivery using a saved residence snapshot", async () => {
    const gift = { id: "gift_1", userId: "user_1", type: DailyBreadGiftType.grocery, status: DailyBreadGiftStatus.address_required };
    const updated = { ...gift, status: DailyBreadGiftStatus.address_confirmed, title: "10kg Rice", subtitle: null, description: "Home delivery", metadata: null, residenceSnapshot: {}, addressConfirmedAt: new Date(), createdAt: new Date(), updatedAt: new Date() };
    const prisma = {
      dailyBreadGift: { findFirst: jest.fn().mockResolvedValue(gift), update: jest.fn().mockResolvedValue(updated) },
      residence: { findUnique: jest.fn().mockResolvedValue({ id: "res_1", addressLine: "12 Example Street", postalCode: "100001", city: "Ikeja", state: "Lagos", landmark: "Market", country: "Nigeria" }) }
    };
    const service = new DailyBreadService(prisma as never, {} as never);

    await expect(service.confirmResidence("user_1", "gift_1")).resolves.toMatchObject({ status: DailyBreadGiftStatus.address_confirmed });
    expect(prisma.dailyBreadGift.update).toHaveBeenCalledWith(expect.objectContaining({
      where: { id: "gift_1" },
      data: expect.objectContaining({ status: DailyBreadGiftStatus.address_confirmed, residenceSnapshot: expect.objectContaining({ residenceId: "res_1" }) })
    }));
  });
});
