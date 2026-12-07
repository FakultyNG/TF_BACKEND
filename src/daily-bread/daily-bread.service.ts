import { HttpStatus, Injectable, Optional } from "@nestjs/common";
import { DailyBreadGiftStatus, DailyBreadGiftType, NotificationAudience, Prisma, UserRole } from "@prisma/client";
import { ApiException } from "../common/errors/api.exception";
import { NotificationsService } from "../notifications/notifications.service";
import { PrismaService } from "../prisma/prisma.service";
import { CashBreadService } from "../wallet/cash-bread.service";
import { CreateGroceryGiftDto, GiftAudience } from "./dto/create-grocery-gift.dto";
import { DailyBreadQueryDto } from "./dto/daily-bread-query.dto";
import { CreateCashGiftDto } from "./dto/create-cash-gift.dto";
import { CreateDataGiftDto } from "./dto/create-data-gift.dto";
import { CreateFeeGiftDto } from "./dto/create-fee-gift.dto";
import { FeeEntitlementsService } from "./fee-entitlements.service";

export const DEMO_DATA_PLANS = [
  { id: "demo_1gb_30d", code: "1GB_30D", name: "1GB Data", sizeMb: 1024, validityDays: 30, network: "all", provider: "DEMO", isActive: true },
  { id: "demo_2gb_30d", code: "2GB_30D", name: "2GB Data", sizeMb: 2048, validityDays: 30, network: "all", provider: "DEMO", isActive: true },
  { id: "demo_5gb_30d", code: "5GB_30D", name: "5GB Data", sizeMb: 5120, validityDays: 30, network: "all", provider: "DEMO", isActive: true }
] as const;

const activeStatuses: DailyBreadGiftStatus[] = [
  DailyBreadGiftStatus.available,
  DailyBreadGiftStatus.address_required,
  DailyBreadGiftStatus.address_confirmed,
  DailyBreadGiftStatus.processing,
  DailyBreadGiftStatus.delivered
];

@Injectable()
export class DailyBreadService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly notifications: NotificationsService,
    @Optional() private readonly cashBread?: CashBreadService,
    @Optional() private readonly feeEntitlements?: FeeEntitlementsService
  ) {}

  async listForUser(userId: string, query: DailyBreadQueryDto = {}) {
    const gifts = await this.prisma.dailyBreadGift.findMany({
      where: { userId, status: { in: activeStatuses }, type: query.type },
      orderBy: { createdAt: "desc" }
    });
    const items = gifts.map((gift) => this.toGiftResponse(gift));
    const [residence, cashBread, feeEntitlements] = await Promise.all([
      this.prisma.residence.findUnique({ where: { userId } }),
      this.cashBread?.getBalance(userId) ?? Promise.resolve({ walletId: null, balance: 0, currency: "NGN", status: "active", threshold: 5000 }),
      this.feeEntitlements?.listForUser(userId) ?? Promise.resolve([])
    ]);
    return {
      residence: residence ? { exists: true, id: residence.id } : { exists: false, id: null },
      cashBread,
      feeEntitlements,
      items,
      sections: this.sections(items, cashBread.balance, feeEntitlements.reduce((sum, item) => sum + item.remainingUses, 0))
    };
  }

  async unreadCounts(userId: string) {
    const grouped = await this.prisma.dailyBreadGift.groupBy({
      by: ["type"],
      where: { userId, openedAt: null, status: { in: [DailyBreadGiftStatus.available, DailyBreadGiftStatus.address_required] } },
      _count: { _all: true }
    });
    return Object.values(DailyBreadGiftType).reduce<Record<string, number>>((result, type) => {
      result[type] = grouped.find((item) => item.type === type)?._count._all ?? 0;
      return result;
    }, {});
  }

  listDataPlans() {
    return { plans: DEMO_DATA_PLANS };
  }

  async getForUser(userId: string, id: string) {
    const gift = await this.prisma.dailyBreadGift.findFirst({ where: { id, userId } });
    if (!gift) throw new ApiException("Daily Bread gift not found", "DAILY_BREAD_GIFT_NOT_FOUND", HttpStatus.NOT_FOUND);
    return this.toGiftResponse(gift);
  }

  async openForUser(userId: string, id: string) {
    const gift = await this.prisma.dailyBreadGift.findFirst({ where: { id, userId } });
    if (!gift) throw new ApiException("Daily Bread gift not found", "DAILY_BREAD_GIFT_NOT_FOUND", HttpStatus.NOT_FOUND);
    const updated = await this.prisma.dailyBreadGift.update({ where: { id }, data: { openedAt: gift.openedAt ?? new Date() } });
    await this.notifications.markDailyBreadGiftRead(userId, id);
    return { gift: this.toGiftResponse(updated), unreadCounts: await this.unreadCounts(userId) };
  }

  async confirmResidence(userId: string, id: string) {
    const gift = await this.prisma.dailyBreadGift.findFirst({ where: { id, userId, type: DailyBreadGiftType.grocery } });
    if (!gift) throw new ApiException("Grocery gift not found", "GROCERY_GIFT_NOT_FOUND", HttpStatus.NOT_FOUND);
    if (gift.status === DailyBreadGiftStatus.cancelled || gift.status === DailyBreadGiftStatus.expired) {
      throw new ApiException("This grocery gift is no longer available", "GROCERY_GIFT_UNAVAILABLE", HttpStatus.CONFLICT);
    }
    const residence = await this.prisma.residence.findUnique({ where: { userId } });
    if (!residence) throw new ApiException("Save a residence before confirming grocery delivery", "RESIDENCE_REQUIRED", HttpStatus.BAD_REQUEST);
    const updated = await this.prisma.dailyBreadGift.update({
      where: { id: gift.id },
      data: {
        status: DailyBreadGiftStatus.address_confirmed,
        addressConfirmedAt: new Date(),
        residenceSnapshot: this.residenceSnapshot(residence)
      }
    });
    return this.toGiftResponse(updated);
  }

  async createGroceryGift(adminId: string, dto: CreateGroceryGiftDto) {
    const userIds = await this.resolveRecipients(dto.audience, dto.userIds);
    const created = await this.prisma.$transaction(async (tx) => {
      const gifts: Array<Awaited<ReturnType<typeof tx.dailyBreadGift.create>>> = [];
      for (const userId of userIds) {
        const residence = await tx.residence.findUnique({ where: { userId } });
        gifts.push(await tx.dailyBreadGift.create({
          data: {
            userId,
            createdById: adminId,
            type: DailyBreadGiftType.grocery,
            status: residence ? DailyBreadGiftStatus.available : DailyBreadGiftStatus.address_required,
            title: dto.title.trim(),
            subtitle: dto.subtitle?.trim(),
            description: dto.description.trim(),
            metadata: { audience: dto.audience }
          }
        }));
      }
      await tx.auditLog.create({
        data: {
          actorId: adminId,
          actorType: "admin",
          action: "ADMIN_DAILY_BREAD_GROCERY_ISSUED",
          entityType: "DailyBreadGift",
          metadata: { audience: dto.audience, recipientCount: userIds.length, giftType: DailyBreadGiftType.grocery } as Prisma.InputJsonObject
        }
      });
      return gifts;
    });

    return { issued: created.length, gifts: created.map((gift) => this.toGiftResponse(gift)), notificationsAttempted: await this.notifyGiftRecipients(adminId, created, "grocery") };
  }

  async createCashGift(adminId: string, dto: CreateCashGiftDto) {
    const userIds = await this.resolveRecipients(dto.audience, dto.userIds);
    const created = await this.prisma.$transaction(async (tx) => {
      const gifts = [] as Array<Awaited<ReturnType<typeof tx.dailyBreadGift.create>>>;
      for (const userId of userIds) {
        gifts.push(await tx.dailyBreadGift.create({ data: { userId, createdById: adminId, type: DailyBreadGiftType.cash, title: `₦${dto.amount.toLocaleString("en-NG")}`, subtitle: dto.subtitle?.trim(), description: dto.description.trim(), metadata: { audience: dto.audience, amount: dto.amount } } }));
      }
      await tx.auditLog.create({ data: { actorId: adminId, actorType: "admin", action: "ADMIN_DAILY_BREAD_CASH_ISSUED", entityType: "DailyBreadGift", metadata: { recipientCount: userIds.length, amount: dto.amount } as Prisma.InputJsonObject } });
      return gifts;
    });
    if (!this.cashBread) throw new ApiException("Cash Bread is unavailable", "CASH_BREAD_UNAVAILABLE", HttpStatus.SERVICE_UNAVAILABLE);
    for (const gift of created) await this.cashBread.creditGift(gift.userId, dto.amount, gift.id, adminId);
    return { issued: created.length, gifts: created.map((gift) => this.toGiftResponse(gift)), notificationsAttempted: await this.notifyGiftRecipients(adminId, created, "cash") };
  }

  async createFeeGift(adminId: string, dto: CreateFeeGiftDto) {
    const userIds = await this.resolveRecipients(dto.audience, dto.userIds);
    const created = await this.prisma.$transaction(async (tx) => {
      const gifts = [] as Array<Awaited<ReturnType<typeof tx.dailyBreadGift.create>>>;
      for (const userId of userIds) gifts.push(await tx.dailyBreadGift.create({ data: { userId, createdById: adminId, type: DailyBreadGiftType.fees, title: `${dto.freeTransactionCount} Fees`, subtitle: dto.subtitle?.trim(), description: dto.description.trim(), metadata: { audience: dto.audience, freeTransactionCount: dto.freeTransactionCount } } }));
      await tx.auditLog.create({ data: { actorId: adminId, actorType: "admin", action: "ADMIN_DAILY_BREAD_FEES_ISSUED", entityType: "DailyBreadGift", metadata: { recipientCount: userIds.length, freeTransactionCount: dto.freeTransactionCount } as Prisma.InputJsonObject } });
      return gifts;
    });
    if (!this.feeEntitlements) throw new ApiException("Fee gifts are unavailable", "FEE_GIFTS_UNAVAILABLE", HttpStatus.SERVICE_UNAVAILABLE);
    for (const gift of created) await this.feeEntitlements.createGift(gift.userId, dto.freeTransactionCount, dto.subtitle, dto.description, gift.id, adminId);
    return { issued: created.length, gifts: created.map((gift) => this.toGiftResponse(gift)), notificationsAttempted: await this.notifyGiftRecipients(adminId, created, "fees") };
  }

  async createDataGift(adminId: string, dto: CreateDataGiftDto) {
    const plan = DEMO_DATA_PLANS.find((item) => item.id === dto.dataPlanId);
    if (!plan) throw new ApiException("Data plan not found", "DATA_PLAN_NOT_FOUND", HttpStatus.NOT_FOUND);
    const userIds = await this.resolveRecipients(dto.audience, dto.userIds);
    const created = await this.prisma.$transaction(async (tx) => {
      const gifts = [] as Array<Awaited<ReturnType<typeof tx.dailyBreadGift.create>>>;
      for (const userId of userIds) gifts.push(await tx.dailyBreadGift.create({ data: { userId, createdById: adminId, type: DailyBreadGiftType.data, title: plan.name, subtitle: dto.subtitle?.trim(), description: dto.description.trim(), metadata: { audience: dto.audience, dataPlan: plan, provider: "DEMO", fulfillmentStatus: "SIMULATED" } } }));
      await tx.auditLog.create({ data: { actorId: adminId, actorType: "admin", action: "ADMIN_DAILY_BREAD_DATA_ISSUED", entityType: "DailyBreadGift", metadata: { recipientCount: userIds.length, dataPlanId: plan.id, provider: "DEMO" } as Prisma.InputJsonObject } });
      return gifts;
    });
    return { issued: created.length, gifts: created.map((gift) => this.toGiftResponse(gift)), notificationsAttempted: await this.notifyGiftRecipients(adminId, created, "data") };
  }

  async listAdmin(take = 50, skip = 0) {
    const [items, total] = await this.prisma.$transaction([
      this.prisma.dailyBreadGift.findMany({ take, skip, orderBy: { createdAt: "desc" }, include: { user: { select: { id: true, phoneNumber: true, profile: true } } } }),
      this.prisma.dailyBreadGift.count()
    ]);
    return { items, total, take, skip };
  }

  async getAdmin(id: string) {
    const gift = await this.prisma.dailyBreadGift.findUnique({
      where: { id },
      include: { user: { select: { id: true, phoneNumber: true, profile: true } } }
    });
    if (!gift) throw new ApiException("Daily Bread gift not found", "DAILY_BREAD_GIFT_NOT_FOUND", HttpStatus.NOT_FOUND);
    return gift;
  }

  async cancel(adminId: string, id: string) {
    const gift = await this.prisma.dailyBreadGift.findUnique({ where: { id } });
    if (!gift) throw new ApiException("Daily Bread gift not found", "DAILY_BREAD_GIFT_NOT_FOUND", HttpStatus.NOT_FOUND);
    if (gift.status === DailyBreadGiftStatus.delivered || gift.status === DailyBreadGiftStatus.cancelled) {
      throw new ApiException("This gift cannot be cancelled", "DAILY_BREAD_GIFT_CANNOT_CANCEL", HttpStatus.CONFLICT);
    }
    const updated = await this.prisma.dailyBreadGift.update({ where: { id }, data: { status: DailyBreadGiftStatus.cancelled, cancelledAt: new Date() } });
    await this.prisma.auditLog.create({ data: { actorId: adminId, actorType: "admin", action: "ADMIN_DAILY_BREAD_CANCELLED", entityType: "DailyBreadGift", entityId: id } });
    return this.toGiftResponse(updated);
  }

  private async resolveRecipients(audience: GiftAudience, userIdsInput?: string[]) {
    const users = audience === GiftAudience.all_users
      ? await this.prisma.user.findMany({ where: { role: UserRole.USER, status: "active" }, select: { id: true } })
      : await this.prisma.user.findMany({ where: { id: { in: userIdsInput ?? [] }, role: UserRole.USER, status: "active" }, select: { id: true } });
    const ids = users.map((user) => user.id);
    if (audience === GiftAudience.specific_users && ids.length !== (userIdsInput ?? []).length) {
      throw new ApiException("One or more recipients were not found or are inactive", "DAILY_BREAD_RECIPIENTS_INVALID", HttpStatus.BAD_REQUEST);
    }
    if (!ids.length) throw new ApiException("At least one recipient is required", "DAILY_BREAD_RECIPIENTS_EMPTY", HttpStatus.BAD_REQUEST);
    return ids;
  }

  private async notifyGiftRecipients(adminId: string, gifts: Array<{ id: string; userId: string; title: string }>, type: string) {
    const results = await Promise.all(gifts.map(async (gift) => {
      try {
        await this.notifications.createAndPushNotification({ title: "You just received a Daily Bread", message: gift.title, category: "daily_bread", type: "daily_bread_received", priority: "normal", deepLink: `transfa://daily-bread/${type}/${gift.id}`, ctaText: "View gift", audience: NotificationAudience.specific_user, targetUserId: gift.userId, createdById: adminId });
        return true;
      } catch {
        return false;
      }
    }));
    return results.length;
  }

  private sections(gifts: Array<{ type: DailyBreadGiftType }>, cashBalance: number, feeCount: number) {
    return Object.values(DailyBreadGiftType).reduce<Record<string, { count: number; items: unknown[] }>>((result, type) => {
      const items = gifts.filter((gift) => gift.type === type);
      result[type] = { count: items.length, items };
      if (type === DailyBreadGiftType.cash) (result[type] as typeof result[string] & { balance?: number }).balance = cashBalance;
      if (type === DailyBreadGiftType.fees) (result[type] as typeof result[string] & { remaining?: number }).remaining = feeCount;
      return result;
    }, {});
  }

  private residenceSnapshot(residence: { id: string; addressLine: string; postalCode: string; city: string; state: string; landmark: string; country: string }) {
    return { residenceId: residence.id, addressLine: residence.addressLine, postalCode: residence.postalCode, city: residence.city, state: residence.state, landmark: residence.landmark, country: residence.country };
  }

  private toGiftResponse(gift: { id: string; userId: string; type: DailyBreadGiftType; status: DailyBreadGiftStatus; title: string; subtitle: string | null; description: string; metadata: Prisma.JsonValue | null; residenceSnapshot: Prisma.JsonValue | null; addressConfirmedAt: Date | null; openedAt: Date | null; createdAt: Date; updatedAt: Date }) {
    return { id: gift.id, userId: gift.userId, type: gift.type, status: gift.status, title: gift.title, subtitle: gift.subtitle, description: gift.description, metadata: gift.metadata, residenceSnapshot: gift.residenceSnapshot, addressConfirmedAt: gift.addressConfirmedAt, openedAt: gift.openedAt, createdAt: gift.createdAt, updatedAt: gift.updatedAt };
  }
}
