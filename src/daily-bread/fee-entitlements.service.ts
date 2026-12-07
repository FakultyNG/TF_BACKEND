import { HttpStatus, Injectable } from "@nestjs/common";
import { Prisma, TransactionType } from "@prisma/client";
import { ApiException } from "../common/errors/api.exception";
import { PrismaService } from "../prisma/prisma.service";

@Injectable()
export class FeeEntitlementsService {
  constructor(private readonly prisma: PrismaService) {}

  async findAvailable(userId: string, transactionType: TransactionType) {
    return this.prisma.feeEntitlement.findFirst({
      where: {
        userId,
        remainingUses: { gt: 0 },
        OR: [{ transactionTypes: { isEmpty: true } }, { transactionTypes: { has: transactionType } }]
      },
      orderBy: { createdAt: "asc" }
    });
  }

  async createGift(userId: string, uses: number, subtitle: string | undefined, description: string | undefined, giftId: string, adminId: string) {
    if (!Number.isInteger(uses) || uses <= 0) throw new ApiException("Free transaction count must be greater than zero", "INVALID_FEE_GIFT_COUNT", HttpStatus.BAD_REQUEST);
    return this.prisma.feeEntitlement.create({ data: { userId, originalUses: uses, remainingUses: uses, subtitle, description, dailyBreadGiftId: giftId, createdById: adminId, transactionTypes: [] } });
  }

  async listForUser(userId: string) {
    return this.prisma.feeEntitlement.findMany({ where: { userId }, orderBy: { createdAt: "desc" } });
  }
}
