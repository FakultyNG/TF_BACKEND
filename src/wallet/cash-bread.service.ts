import { HttpStatus, Injectable } from "@nestjs/common";
import { DailyBreadGiftType, LedgerEntryType, Prisma, TransactionStatus, TransactionType, WalletStatus } from "@prisma/client";
import { v4 as uuid } from "uuid";
import { ApiException } from "../common/errors/api.exception";
import { PrismaService } from "../prisma/prisma.service";

export const CASH_BREAD_THRESHOLD = 5000;
export const CASH_BREAD_THRESHOLD_SETTING = "cash_bread_threshold";

@Injectable()
export class CashBreadService {
  constructor(private readonly prisma: PrismaService) {}

  async getBalance(userId: string) {
    const wallet = await this.getOrCreate(userId);
    return { walletId: wallet.id, balance: wallet.balance, currency: wallet.currency, status: wallet.status, threshold: await this.getThreshold() };
  }

  async getLedger(userId: string, take = 50, skip = 0) {
    return this.prisma.cashBreadLedger.findMany({ where: { userId }, take, skip, orderBy: { createdAt: "desc" } });
  }

  async eligibility(userId: string, amount: number, fee: number) {
    const [main, cash, threshold] = await Promise.all([
      this.prisma.wallet.findUnique({ where: { userId }, select: { balance: true } }),
      this.prisma.cashBreadWallet.findUnique({ where: { userId }, select: { balance: true } }),
      this.getThreshold()
    ]);
    const mainWalletBalance = main?.balance ?? 0;
    const cashBreadBalance = cash?.balance ?? 0;
    let reason: string | null = null;
    if (mainWalletBalance >= threshold) reason = "MAIN_WALLET_BALANCE_NOT_BELOW_THRESHOLD";
    else if (cashBreadBalance < Math.max(0, amount - mainWalletBalance)) reason = "CASH_BREAD_BALANCE_INSUFFICIENT";
    return { mainWalletBalance, cashBreadBalance, threshold, cashBreadEligible: reason === null, cashBreadReason: reason, cashBreadAmountAvailable: Math.max(0, amount - mainWalletBalance) };
  }

  async getThreshold() {
    const setting = await this.prisma.appSetting?.findUnique({ where: { key: CASH_BREAD_THRESHOLD_SETTING }, select: { value: true } });
    const value = Number(setting?.value ?? CASH_BREAD_THRESHOLD);
    return Number.isFinite(value) && value >= 0 ? value : CASH_BREAD_THRESHOLD;
  }

  async updateThreshold(adminId: string, threshold: number) {
    if (!Number.isFinite(threshold) || threshold < 0) throw new ApiException("Cash Bread threshold must be zero or greater", "INVALID_CASH_BREAD_THRESHOLD", HttpStatus.BAD_REQUEST);
    const updated = await this.prisma.appSetting.upsert({
      where: { key: CASH_BREAD_THRESHOLD_SETTING },
      create: { key: CASH_BREAD_THRESHOLD_SETTING, value: String(threshold), description: "Main-wallet balance below which Cash Bread may automatically fund transfers", updatedById: adminId },
      update: { value: String(threshold), updatedById: adminId }
    });
    await this.prisma.auditLog.create({ data: { actorId: adminId, actorType: "admin", action: "CASH_BREAD_THRESHOLD_UPDATED", entityType: "AppSetting", entityId: CASH_BREAD_THRESHOLD_SETTING, metadata: { threshold } } });
    return { key: updated.key, threshold: Number(updated.value) };
  }

  async creditGift(userId: string, amount: number, giftId: string, adminId: string) {
    if (!Number.isInteger(amount) || amount <= 0) throw new ApiException("Cash Bread amount must be greater than zero", "INVALID_CASH_BREAD_AMOUNT", HttpStatus.BAD_REQUEST);
    const reference = `cashbread:gift:${giftId}`;
    return this.prisma.$transaction(async (tx) => {
      const existing = await tx.cashBreadLedger.findUnique({ where: { reference } });
      if (existing) return existing;
      const wallet = await tx.cashBreadWallet.upsert({
        where: { userId },
        create: { userId, status: WalletStatus.active },
        update: { status: WalletStatus.active }
      });
      const balanceBefore = wallet.balance;
      const balanceAfter = balanceBefore + amount;
      await tx.cashBreadWallet.update({ where: { id: wallet.id }, data: { balance: balanceAfter } });
      const ledger = await tx.cashBreadLedger.create({
        data: { walletId: wallet.id, userId, entryType: LedgerEntryType.credit, amount, balanceBefore, balanceAfter, reference, description: "Daily Bread Cash gift", metadata: { giftId, adminId, giftType: DailyBreadGiftType.cash } }
      });
      return ledger;
    });
  }

  async debitForTransfer(input: CashBreadDebitInput) {
    return this.prisma.$transaction(async (tx) => {
      const mainWallet = await tx.wallet.findUnique({ where: { userId: input.userId } });
      const wallet = await tx.cashBreadWallet.findUnique({ where: { userId: input.userId } });
      const threshold = await this.getThreshold();
      const totalDebit = input.totalDebit ?? input.amount;
      const mainBalance = mainWallet?.balance ?? 0;
      const useCashBread = mainBalance < threshold;
      const mainContribution = useCashBread ? Math.min(mainBalance, totalDebit) : totalDebit;
      const cashContribution = totalDebit - mainContribution;
      if (!mainWallet || mainBalance < mainContribution) throw new ApiException("Insufficient wallet balance", "INSUFFICIENT_BALANCE", HttpStatus.BAD_REQUEST);
      if (cashContribution > 0 && (!wallet || wallet.balance < cashContribution)) throw new ApiException("Insufficient Cash Bread balance", "CASH_BREAD_INSUFFICIENT_BALANCE", HttpStatus.BAD_REQUEST);
      if (input.feeEntitlementId) {
        const consumed = await tx.feeEntitlement.updateMany({ where: { id: input.feeEntitlementId, userId: input.userId, remainingUses: { gt: 0 } }, data: { remainingUses: { decrement: 1 } } });
        if (!consumed.count) throw new ApiException("Fee gift is no longer available", "FEE_GIFT_UNAVAILABLE", HttpStatus.CONFLICT);
      }
      const fundingBreakdown = { mainWallet: mainContribution, cashBread: cashContribution, threshold };
      const transaction = await tx.transaction.create({
        data: {
          userId: input.userId,
          type: input.type,
          status: input.status ?? TransactionStatus.processing,
          amount: input.amount,
          fee: input.fee ?? 0,
          totalDebit,
          currency: "NGN",
          payoutAmount: input.payoutAmount,
          payoutCurrency: input.payoutCurrency,
          reference: input.reference,
          provider: input.provider,
          description: input.description,
          narration: input.narration,
          idempotencyKey: input.idempotencyKey,
          metadata: { ...(input.metadata && typeof input.metadata === "object" ? input.metadata : {}), paymentSource: cashContribution > 0 ? (mainContribution > 0 ? "mixed" : "cash_bread") : "main_wallet", fundingBreakdown } as Prisma.InputJsonObject
        }
      });
      const updatedMain = await tx.wallet.update({ where: { id: mainWallet.id }, data: { balance: mainBalance - mainContribution } });
      const mainLedger = await tx.walletLedger.create({ data: { walletId: mainWallet.id, userId: input.userId, transactionId: transaction.id, entryType: LedgerEntryType.debit, amount: mainContribution, balanceBefore: mainBalance, balanceAfter: updatedMain.balance, reference: input.reference, description: input.description, metadata: fundingBreakdown } });
      let cashLedger: Prisma.CashBreadLedgerGetPayload<{}> | null = null;
      let updatedCash = wallet;
      if (cashContribution > 0 && wallet) {
        const balanceAfter = wallet.balance - cashContribution;
        updatedCash = await tx.cashBreadWallet.update({ where: { id: wallet.id }, data: { balance: balanceAfter } });
        cashLedger = await tx.cashBreadLedger.create({ data: { walletId: wallet.id, userId: input.userId, transactionId: transaction.id, entryType: LedgerEntryType.debit, amount: cashContribution, balanceBefore: wallet.balance, balanceAfter, reference: `cashbread:debit:${transaction.id}`, description: input.description, metadata: fundingBreakdown } });
      }
      return { transaction, wallet: updatedCash, mainWallet: updatedMain, ledger: cashLedger, mainLedger };
    });
  }

  async refundTransaction(transactionId: string, reason: string) {
    return this.prisma.$transaction(async (tx) => {
      const transaction = await tx.transaction.findUnique({ where: { id: transactionId } });
      if (!transaction || transaction.metadata === null || typeof transaction.metadata !== "object" || Array.isArray(transaction.metadata)) return null;
      const metadata = transaction.metadata as Record<string, unknown>;
      if (metadata.paymentSource !== "cash_bread" && metadata.paymentSource !== "mixed") return null;
      const existing = await tx.cashBreadLedger.findUnique({ where: { reference: `cashbread:refund:${transactionId}` } });
      if (existing) return existing;
      const wallet = await tx.cashBreadWallet.findUnique({ where: { userId: transaction.userId } });
      if (!wallet) return null;
      const funding = metadata.fundingBreakdown as { cashBread?: number; mainWallet?: number } | undefined;
      const cashAmount = funding?.cashBread ?? transaction.amount;
      const balanceAfter = wallet.balance + cashAmount;
      await tx.cashBreadWallet.update({ where: { id: wallet.id }, data: { balance: balanceAfter } });
      if ((funding?.mainWallet ?? 0) > 0) {
        const main = await tx.wallet.findUnique({ where: { userId: transaction.userId } });
        if (main) await tx.wallet.update({ where: { id: main.id }, data: { balance: main.balance + (funding?.mainWallet ?? 0) } });
      }
      const ledger = await tx.cashBreadLedger.create({
        data: { walletId: wallet.id, userId: transaction.userId, transactionId, entryType: LedgerEntryType.reversal, amount: cashAmount, balanceBefore: wallet.balance, balanceAfter, reference: `cashbread:refund:${transactionId}`, description: reason, metadata: { originalTransactionId: transactionId, fundingBreakdown: funding } }
      });
      await tx.transaction.update({ where: { id: transactionId }, data: { status: TransactionStatus.reversed, completedAt: new Date() } });
      return ledger;
    });
  }

  private getOrCreate(userId: string) {
    return this.prisma.cashBreadWallet.upsert({ where: { userId }, create: { userId, status: WalletStatus.active }, update: {} });
  }
}

export interface CashBreadDebitInput {
  userId: string;
  amount: number;
  fee?: number;
  totalDebit?: number;
  type: TransactionType;
  status?: TransactionStatus;
  reference: string;
  provider?: string;
  description?: string;
  narration?: string;
  idempotencyKey?: string;
  payoutAmount?: number;
  payoutCurrency?: string;
  metadata?: Prisma.InputJsonValue;
  feeEntitlementId?: string;
}
