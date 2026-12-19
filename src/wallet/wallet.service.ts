import { HttpStatus, Inject, Injectable, OnModuleDestroy, OnModuleInit } from "@nestjs/common";
import {
  AccountTier,
  DvaStatus,
  LedgerEntryType,
  Prisma,
  TransactionStatus,
  TransactionType,
  WalletStatus
} from "@prisma/client";
import { v4 as uuid } from "uuid";
import { ApiException } from "../common/errors/api.exception";
import { PrismaService } from "../prisma/prisma.service";
import { DvaProviderService } from "../providers/dva/dva-provider.interface";
import { NgnTransferProviderService } from "../providers/transfers/ngn-transfer-provider.interface";
import { DVA_PROVIDER, NGN_TRANSFER_PROVIDER } from "../providers/provider.tokens";
import { publicTransactionReference } from "../transactions/public-transaction-reference";

@Injectable()
export class WalletService implements OnModuleInit, OnModuleDestroy {
  private holdSweep?: NodeJS.Timeout;

  constructor(
    private readonly prisma: PrismaService,
    @Inject(DVA_PROVIDER) private readonly dvaProvider: DvaProviderService,
    @Inject(NGN_TRANSFER_PROVIDER) private readonly ngnProvider: NgnTransferProviderService
  ) {}

  onModuleInit() {
    if (process.env.MONEY_LIMIT_HOLD_SWEEP_ENABLED === "false") return;
    const intervalMs = Math.max(30_000, Number(process.env.MONEY_LIMIT_HOLD_SWEEP_MS ?? 60_000));
    this.holdSweep = setInterval(
      () => void this.processMoneyLimitHolds().catch(() => undefined),
      intervalMs
    );
    this.holdSweep.unref();
    void this.processMoneyLimitHolds().catch(() => undefined);
  }

  onModuleDestroy() {
    if (this.holdSweep) clearInterval(this.holdSweep);
  }

  async getOrCreateWallet(userId: string, status: WalletStatus = WalletStatus.inactive) {
    const existing = await this.prisma.wallet.findUnique({ where: { userId } });
    if (existing) return existing;
    return this.prisma.wallet.create({ data: { userId, status } });
  }

  async activateWallet(userId: string) {
    await this.prisma.$transaction([
      this.prisma.wallet.upsert({
        where: { userId },
        create: { userId, status: WalletStatus.active },
        update: { status: WalletStatus.active }
      }),
      this.prisma.user.update({ where: { id: userId }, data: { walletStatus: WalletStatus.active } })
    ]);
  }

  async createDva(userId: string, preferredBank = "auto") {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      include: { profile: true, kycRecords: { orderBy: { createdAt: "desc" }, take: 1 } }
    });
    if (!user) throw new ApiException("User not found", "USER_NOT_FOUND", HttpStatus.NOT_FOUND);
    if (user.kycRecords[0]?.status !== "verified") {
      throw new ApiException("KYC verification required", "KYC_NOT_VERIFIED", HttpStatus.FORBIDDEN);
    }
    const activeDva = await this.prisma.dedicatedVirtualAccount.findFirst({
      where: { userId, status: DvaStatus.active }
    });
    if (activeDva) {
      return this.toDvaResponse(activeDva);
    }
    await this.activateWallet(userId);
    const result = await this.dvaProvider.createDedicatedVirtualAccount({
      userId,
      phoneNumber: user.phoneNumber,
      firstName: user.profile?.firstName,
      lastName: user.profile?.lastName,
      email: user.profile?.email,
      dateOfBirth: user.profile?.dateOfBirth,
      preferredBank
    });
    const dva = await this.prisma.dedicatedVirtualAccount.create({
      data: {
        userId,
        provider: result.provider,
        bankName: result.bankName,
        accountNumber: result.accountNumber,
        accountName: result.accountName,
        preferredBank,
        status: result.status,
        providerReference: result.providerReference,
        metadata: result.raw as Prisma.InputJsonValue
      }
    });
    await this.logProvider(result.provider, "create_dva", userId, result.providerReference, "successful", { preferredBank }, result.raw);
    return this.toDvaResponse(dva);
  }

  async markAddMoneyClicked(userId: string) {
    const user = await this.prisma.user.update({
      where: { id: userId },
      data: { addMoneyClickedAt: new Date() },
      select: { addMoneyClickedAt: true }
    });
    return { showAddMoney: false, addMoneyClickedAt: user.addMoneyClickedAt };
  }

  async assertDailySendLimit(userId: string, amount: number) {
    const user = await this.prisma.user.findUnique({ where: { id: userId }, select: { accountTier: true } });
    if (!user) throw new ApiException("User not found", "USER_NOT_FOUND", HttpStatus.NOT_FOUND);
    const limits = this.tierLimits(user.accountTier);
    const sent = await this.prisma.transaction.aggregate({
      where: {
        userId,
        type: { in: [TransactionType.wallet_transfer, TransactionType.ngn_transfer, TransactionType.usd_transfer, TransactionType.cny_transfer] },
        status: { in: [TransactionStatus.pending, TransactionStatus.processing, TransactionStatus.successful] },
        createdAt: { gte: startOfUtcDay() }
      },
      _sum: { totalDebit: true }
    });
    if ((sent._sum.totalDebit ?? 0) + amount > limits.dailySend) {
      throw new ApiException(
        `This transfer exceeds your ${user.accountTier} daily send limit`,
        "ACCOUNT_TIER_DAILY_SEND_LIMIT_EXCEEDED",
        HttpStatus.UNPROCESSABLE_ENTITY,
        { accountTier: user.accountTier, dailyLimit: limits.dailySend, usedToday: sent._sum.totalDebit ?? 0 }
      );
    }
  }

  async recreateDva(adminId: string, userId: string) {
    await this.prisma.dedicatedVirtualAccount.updateMany({
      where: { userId, status: DvaStatus.active },
      data: { status: DvaStatus.inactive }
    });
    const data = await this.createDva(userId, "auto");
    await this.prisma.auditLog.create({
      data: {
        actorId: adminId,
        actorType: "admin",
        action: "ADMIN_DVA_RECREATED",
        entityType: "DedicatedVirtualAccount",
        metadata: { userId }
      }
    });
    return data;
  }

  async getDva(userId: string) {
    const dva = await this.prisma.dedicatedVirtualAccount.findFirst({ where: { userId, status: DvaStatus.active } });
    if (!dva) throw new ApiException("Dedicated virtual account not found", "DVA_NOT_FOUND", HttpStatus.NOT_FOUND);
    return this.toDvaResponse(dva);
  }

  async getBalance(userId: string) {
    const wallet = await this.getOrCreateWallet(userId);
    return { balance: wallet.balance, currency: wallet.currency, status: wallet.status };
  }

  async getSummary(userId: string) {
    const wallet = await this.getOrCreateWallet(userId);
    const inflow = await this.prisma.walletLedger.aggregate({
      where: { userId, entryType: LedgerEntryType.credit },
      _sum: { amount: true }
    });
    const outflow = await this.prisma.walletLedger.aggregate({
      where: { userId, entryType: LedgerEntryType.debit },
      _sum: { amount: true }
    });
    const pendingTransactions = await this.prisma.transaction.count({
      where: { userId, status: { in: [TransactionStatus.pending, TransactionStatus.processing] } }
    });
    return {
      balance: wallet.balance,
      currency: wallet.currency,
      totalInflow: inflow._sum.amount ?? 0,
      totalOutflow: outflow._sum.amount ?? 0,
      pendingTransactions
    };
  }

  async verifyFunding(userId: string, reference: string) {
    const existing = await this.prisma.transaction.findUnique({ where: { reference } });
    if (existing) {
      return {
        transactionId: existing.id,
        displayReference: publicTransactionReference(existing.id),
        amount: existing.amount,
        currency: existing.currency,
        status: existing.status
      };
    }
    const funding = await this.dvaProvider.verifyFunding(reference);
    if (funding.status !== "successful") {
      throw new ApiException("Funding could not be verified", "FUNDING_NOT_SUCCESSFUL", HttpStatus.BAD_REQUEST);
    }
    const result = await this.creditWallet({
      userId,
      amount: funding.amount,
      type: TransactionType.wallet_funding,
      reference,
      description: "Wallet funding",
      provider: funding.provider,
      providerReference: funding.providerReference,
      idempotencyKey: `funding:${reference}`,
      metadata: funding.raw as Prisma.InputJsonValue
    });
    await this.logProvider(funding.provider, "verify_funding", reference, funding.providerReference, funding.status, { reference }, funding.raw);
    return {
      transactionId: result.transaction.id,
      displayReference: publicTransactionReference(result.transaction.id),
      amount: result.transaction.amount,
      currency: result.transaction.currency,
      status: result.transaction.status
    };
  }

  async creditWallet(input: WalletMutationInput) {
    return this.prisma.$transaction(async (tx) => {
      const wallet = await this.ensureWalletTx(tx, input.userId, WalletStatus.active);
      const user = await tx.user.findUnique({ where: { id: input.userId }, select: { accountTier: true } });
      if (!user) throw new ApiException("User not found", "USER_NOT_FOUND", HttpStatus.NOT_FOUND);
      if ((input.entryType ?? LedgerEntryType.credit) === LedgerEntryType.credit) {
        const limits = this.tierLimits(user.accountTier);
        const received = await tx.walletLedger.aggregate({
          where: { userId: input.userId, entryType: LedgerEntryType.credit, createdAt: { gte: startOfUtcDay() } },
          _sum: { amount: true }
        });
        if ((received._sum.amount ?? 0) + input.amount > limits.dailyReceive) {
          throw new ApiException(`This credit exceeds your ${user.accountTier} daily receive limit`, "ACCOUNT_TIER_DAILY_RECEIVE_LIMIT_EXCEEDED", HttpStatus.UNPROCESSABLE_ENTITY, {
            accountTier: user.accountTier, dailyLimit: limits.dailyReceive, usedToday: received._sum.amount ?? 0
          });
        }
        if (wallet.balance + input.amount > limits.maxBalance) {
          throw new ApiException(`This credit exceeds your ${user.accountTier} maximum balance`, "ACCOUNT_TIER_MAX_BALANCE_EXCEEDED", HttpStatus.UNPROCESSABLE_ENTITY, {
            accountTier: user.accountTier, maxBalance: limits.maxBalance, currentBalance: wallet.balance
          });
        }
      }
      const transaction = await tx.transaction.create({
        data: {
          userId: input.userId,
          type: input.type,
          status: input.status ?? TransactionStatus.successful,
          amount: input.amount,
          fee: input.fee ?? 0,
          totalDebit: input.amount + (input.fee ?? 0),
          currency: "NGN",
          reference: input.reference,
          provider: input.provider,
          providerReference: input.providerReference,
          description: input.description,
          narration: input.narration,
          idempotencyKey: input.idempotencyKey,
          metadata: input.metadata
        }
      });
      const balanceBefore = wallet.balance;
      const balanceAfter = balanceBefore + input.amount;
      const updatedWallet = await tx.wallet.update({
        where: { id: wallet.id },
        data: { balance: balanceAfter, status: WalletStatus.active }
      });
      const ledger = await tx.walletLedger.create({
        data: {
          walletId: wallet.id,
          userId: input.userId,
          transactionId: transaction.id,
          entryType: input.entryType ?? LedgerEntryType.credit,
          amount: input.amount,
          balanceBefore,
          balanceAfter,
          reference: input.reference,
          description: input.description,
          metadata: input.metadata
        }
      });
      await tx.user.update({ where: { id: input.userId }, data: { walletStatus: WalletStatus.active } });
      return { transaction, wallet: updatedWallet, ledger };
    });
  }

  async assessIncomingCredit(userId: string, amount: number): Promise<IncomingCreditAssessment> {
    const [user, wallet, received] = await Promise.all([
      this.prisma.user.findUnique({ where: { id: userId }, select: { accountTier: true } }),
      this.getOrCreateWallet(userId),
      this.prisma.walletLedger.aggregate({
        where: { userId, entryType: LedgerEntryType.credit, createdAt: { gte: startOfUtcDay() } },
        _sum: { amount: true }
      })
    ]);
    if (!user) throw new ApiException("User not found", "USER_NOT_FOUND", HttpStatus.NOT_FOUND);
    const usedToday = received._sum.amount ?? 0;
    const canReceiveAt = (tier: AccountTier) => {
      const limits = this.tierLimits(tier);
      return usedToday + amount <= limits.dailyReceive && wallet.balance + amount <= limits.maxBalance;
    };
    if (canReceiveAt(user.accountTier)) return { allowed: true, currentTier: user.accountTier };
    const requiredTier = canReceiveAt(AccountTier.captain) ? AccountTier.captain : AccountTier.prime;
    return { allowed: false, currentTier: user.accountTier, requiredTier };
  }

  async holdIncomingCredit(input: WalletMutationInput, requiredTier: AccountTier) {
    const existing = input.idempotencyKey
      ? await this.prisma.transaction.findUnique({ where: { idempotencyKey: input.idempotencyKey } })
      : null;
    if (existing) return existing;
    const holdExpiresAt = new Date(Date.now() + Number(process.env.MONEY_LIMIT_HOLD_HOURS ?? 24) * 60 * 60 * 1000);
    const originalMetadata = jsonRecord(input.metadata);
    return this.prisma.transaction.create({
      data: {
        userId: input.userId,
        type: input.type,
        status: TransactionStatus.pending,
        amount: input.amount,
        fee: 0,
        totalDebit: input.amount,
        currency: "NGN",
        reference: input.reference,
        provider: input.provider,
        providerReference: input.providerReference,
        description: input.description,
        narration: input.narration,
        idempotencyKey: input.idempotencyKey,
        metadata: this.toSafeJson({
          ...originalMetadata,
          moneyLimitHold: true,
          holdStatus: "pending",
          holdExpiresAt: holdExpiresAt.toISOString(),
          requiredTier
        })
      }
    });
  }

  async processMoneyLimitHolds(userId?: string) {
    const holds = await this.prisma.transaction.findMany({
      where: {
        ...(userId ? { userId } : {}),
        type: TransactionType.wallet_funding,
        status: TransactionStatus.pending,
        metadata: { path: ["moneyLimitHold"], equals: true }
      },
      orderBy: { createdAt: "asc" },
      take: 100
    });
    for (const hold of holds) {
      const metadata = jsonRecord(hold.metadata);
      const expiresAt = new Date(String(metadata.holdExpiresAt ?? hold.createdAt));
      if (expiresAt.getTime() <= Date.now()) {
        await this.reverseExpiredMoneyLimitHold(hold.id);
        continue;
      }
      const assessment = await this.assessIncomingCredit(hold.userId, hold.amount);
      if (assessment.allowed) await this.releaseMoneyLimitHold(hold.id);
    }
  }

  private async releaseMoneyLimitHold(transactionId: string) {
    return this.prisma.$transaction(async (tx) => {
      const hold = await tx.transaction.findUnique({ where: { id: transactionId } });
      if (!hold || hold.status !== TransactionStatus.pending) return null;
      const claimed = await tx.transaction.updateMany({
        where: { id: transactionId, status: TransactionStatus.pending },
        data: { status: TransactionStatus.successful, completedAt: new Date(), metadata: this.holdMetadata(hold.metadata, "released") }
      });
      if (!claimed.count) return null;
      const wallet = await this.ensureWalletTx(tx, hold.userId, WalletStatus.active);
      const balanceBefore = wallet.balance;
      const balanceAfter = balanceBefore + hold.amount;
      await tx.wallet.update({ where: { id: wallet.id }, data: { balance: balanceAfter, status: WalletStatus.active } });
      await tx.walletLedger.create({
        data: {
          walletId: wallet.id,
          userId: hold.userId,
          transactionId: hold.id,
          entryType: LedgerEntryType.credit,
          amount: hold.amount,
          balanceBefore,
          balanceAfter,
          reference: hold.reference,
          description: hold.description,
          metadata: hold.metadata ?? undefined
        }
      });
      await tx.user.update({ where: { id: hold.userId }, data: { walletStatus: WalletStatus.active } });
      return hold;
    });
  }

  private async reverseExpiredMoneyLimitHold(transactionId: string) {
    const hold = await this.prisma.transaction.findUnique({ where: { id: transactionId } });
    if (!hold || hold.status !== TransactionStatus.pending) return;
    const metadata = jsonRecord(hold.metadata);
    const accountNumber = String(metadata.accountNumber ?? "");
    const bankName = String(metadata.bankName ?? "");
    if (!accountNumber || !bankName) {
      await this.prisma.transaction.update({
        where: { id: hold.id },
        data: { metadata: this.holdMetadata(hold.metadata, "reversal_needs_support", "Sender bank details are incomplete") }
      });
      return;
    }
    try {
      const banks = await this.ngnProvider.getBanks();
      const normalizedBank = normalizeText(bankName);
      const bank = banks.find((item) => normalizeText(item.name) === normalizedBank)
        ?? banks.find((item) => normalizeText(item.name).includes(normalizedBank) || normalizedBank.includes(normalizeText(item.name)));
      if (!bank) throw new Error(`Sender bank '${bankName}' is unavailable`);
      const resolved = await this.ngnProvider.resolveAccount(bank.code, accountNumber);
      const reversalReference = `limit_reversal_${hold.id}`;
      const result = await this.ngnProvider.submitTransfer({
        amount: hold.amount,
        accountNumber,
        bankCode: bank.code,
        narration: `Reversal of ${hold.reference}`,
        reference: reversalReference,
        nameEnquiryReference: resolved.providerReference
      });
      const reversalFee = providerFee(result.raw)
        ?? Number(process.env.MONEY_LIMIT_REVERSAL_FEE ?? 0);
      await this.prisma.$transaction([
        this.prisma.transaction.update({
          where: { id: hold.id },
          data: {
            status: result.status === "failed" ? TransactionStatus.pending : TransactionStatus.reversed,
            providerStatus: result.status,
            completedAt: result.status === "failed" ? null : new Date(),
            metadata: this.holdMetadata(hold.metadata, result.status === "failed" ? "reversal_failed" : "reversed")
          }
        }),
        this.prisma.transaction.upsert({
          where: { idempotencyKey: reversalReference },
          create: {
            userId: hold.userId,
            type: TransactionType.reversal,
            status: result.status as TransactionStatus,
            amount: hold.amount,
            fee: reversalFee,
            totalDebit: hold.amount + reversalFee,
            currency: hold.currency,
            reference: reversalReference,
            provider: result.provider,
            providerReference: result.providerReference,
            description: "Money limit reversal",
            idempotencyKey: reversalReference,
            metadata: this.toSafeJson({ category: "money_limit_reversal", heldTransactionId: hold.id, providerResponse: result.raw })
          },
          update: { status: result.status as TransactionStatus, providerStatus: result.status, providerReference: result.providerReference }
        })
      ]);
    } catch (error) {
      await this.prisma.transaction.update({
        where: { id: hold.id },
        data: { metadata: this.holdMetadata(hold.metadata, "reversal_failed", error instanceof Error ? error.message : "Reversal failed") }
      });
    }
  }

  async moneyLimitReversalSummary() {
    const where: Prisma.TransactionWhereInput = {
      type: TransactionType.reversal,
      metadata: { path: ["category"], equals: "money_limit_reversal" }
    };
    const [aggregate, count, items] = await Promise.all([
      this.prisma.transaction.aggregate({ where, _sum: { amount: true, fee: true, totalDebit: true } }),
      this.prisma.transaction.count({ where }),
      this.prisma.transaction.findMany({ where, orderBy: { createdAt: "desc" }, take: 50 })
    ]);
    return { count, reversalAmount: aggregate._sum.amount ?? 0, providerCharges: aggregate._sum.fee ?? 0, totalSpend: aggregate._sum.totalDebit ?? 0, items };
  }

  private holdMetadata(value: Prisma.JsonValue | null, holdStatus: string, error?: string): Prisma.InputJsonValue {
    return this.toSafeJson({ ...jsonRecord(value), holdStatus, ...(error ? { reversalError: error } : {}) });
  }

  async debitWallet(input: WalletMutationInput) {
    return this.prisma.$transaction(async (tx) => {
      const wallet = await this.ensureWalletTx(tx, input.userId, WalletStatus.active);
      const debitAmount = input.totalDebit ?? input.amount;
      if (wallet.balance < debitAmount) {
        throw new ApiException("Insufficient wallet balance", "INSUFFICIENT_BALANCE", HttpStatus.BAD_REQUEST);
      }
      if (input.feeEntitlementId) {
        const consumed = await tx.feeEntitlement.updateMany({
          where: { id: input.feeEntitlementId, userId: input.userId, remainingUses: { gt: 0 } },
          data: { remainingUses: { decrement: 1 } }
        });
        if (!consumed.count) throw new ApiException("Fee gift is no longer available", "FEE_GIFT_UNAVAILABLE", HttpStatus.CONFLICT);
      }
      const transaction = await tx.transaction.create({
        data: {
          userId: input.userId,
          type: input.type,
          status: input.status ?? TransactionStatus.processing,
          amount: input.amount,
          fee: input.fee ?? 0,
          totalDebit: input.totalDebit ?? input.amount,
          currency: "NGN",
          payoutAmount: input.payoutAmount,
          payoutCurrency: input.payoutCurrency,
          reference: input.reference,
          provider: input.provider,
          providerReference: input.providerReference,
          description: input.description,
          narration: input.narration,
          idempotencyKey: input.idempotencyKey,
          metadata: input.metadata
        }
      });
      const balanceBefore = wallet.balance;
      const balanceAfter = balanceBefore - debitAmount;
      const updatedWallet = await tx.wallet.update({ where: { id: wallet.id }, data: { balance: balanceAfter } });
      const ledger = await tx.walletLedger.create({
        data: {
          walletId: wallet.id,
          userId: input.userId,
          transactionId: transaction.id,
          entryType: input.entryType ?? LedgerEntryType.debit,
          amount: debitAmount,
          balanceBefore,
          balanceAfter,
          reference: input.reference,
          description: input.description,
          metadata: input.metadata
        }
      });
      return { transaction, wallet: updatedWallet, ledger };
    });
  }

  async transferWalletToWallet(input: WalletTransferInput) {
    if (input.senderUserId === input.receiverUserId) {
      throw new ApiException("You cannot transfer to your own wallet", "SELF_TRANSFER_NOT_ALLOWED", HttpStatus.BAD_REQUEST);
    }
    if (!Number.isInteger(input.amount) || input.amount < 1) {
      throw new ApiException("Transfer amount must be a positive whole naira amount", "INVALID_TRANSFER_AMOUNT", HttpStatus.BAD_REQUEST);
    }

    return this.prisma.$transaction(async (tx) => {
      if (input.idempotencyKey) {
        const existing = await tx.transaction.findUnique({ where: { idempotencyKey: input.idempotencyKey } });
        if (existing) return { transaction: existing, duplicate: true };
      }
      const [senderWallet, receiverWallet] = await Promise.all([
        tx.wallet.findUnique({ where: { userId: input.senderUserId } }),
        tx.wallet.findUnique({ where: { userId: input.receiverUserId } })
      ]);
      if (!senderWallet || senderWallet.status !== WalletStatus.active) {
        throw new ApiException("Sender wallet is not active", "WALLET_NOT_ACTIVE", HttpStatus.FORBIDDEN);
      }
      if (!receiverWallet || receiverWallet.status !== WalletStatus.active) {
        throw new ApiException("Recipient wallet is not active", "RECIPIENT_WALLET_NOT_ACTIVE", HttpStatus.BAD_REQUEST);
      }
      if (senderWallet.balance < input.amount) {
        throw new ApiException("Insufficient wallet balance", "INSUFFICIENT_BALANCE", HttpStatus.BAD_REQUEST);
      }

      const transaction = await tx.transaction.create({
        data: {
          userId: input.senderUserId,
          type: TransactionType.wallet_transfer,
          status: TransactionStatus.successful,
          amount: input.amount,
          fee: 0,
          totalDebit: input.amount,
          currency: "NGN",
          reference: input.reference,
          provider: "internal_wallet",
          description: "Transfer-to-Transfer wallet payment",
          narration: input.narration,
          idempotencyKey: input.idempotencyKey,
          completedAt: new Date(),
          metadata: input.metadata
        }
      });
      const senderAfter = senderWallet.balance - input.amount;
      const receiverAfter = receiverWallet.balance + input.amount;
      await tx.wallet.update({ where: { id: senderWallet.id }, data: { balance: senderAfter } });
      await tx.wallet.update({ where: { id: receiverWallet.id }, data: { balance: receiverAfter } });
      await tx.walletLedger.createMany({
        data: [
          {
            walletId: senderWallet.id,
            userId: input.senderUserId,
            transactionId: transaction.id,
            entryType: LedgerEntryType.debit,
            amount: input.amount,
            balanceBefore: senderWallet.balance,
            balanceAfter: senderAfter,
            reference: input.reference,
            description: "Transfer-to-Transfer payment sent",
            metadata: input.metadata
          },
          {
            walletId: receiverWallet.id,
            userId: input.receiverUserId,
            transactionId: transaction.id,
            entryType: LedgerEntryType.credit,
            amount: input.amount,
            balanceBefore: receiverWallet.balance,
            balanceAfter: receiverAfter,
            reference: input.reference,
            description: "Transfer-to-Transfer payment received",
            metadata: input.metadata
          }
        ]
      });
      return {
        transaction,
        duplicate: false,
        senderBalance: senderAfter,
        receiverBalance: receiverAfter
      };
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
  }

  async reverseTransaction(adminId: string | undefined, transactionId: string, reason: string) {
    const transaction = await this.prisma.transaction.findUnique({ where: { id: transactionId } });
    if (!transaction) throw new ApiException("Transaction not found", "TRANSACTION_NOT_FOUND", HttpStatus.NOT_FOUND);
    if (transaction.status === TransactionStatus.reversed) {
      throw new ApiException("Transaction already reversed", "TRANSACTION_ALREADY_REVERSED", HttpStatus.BAD_REQUEST);
    }
    const reversal = await this.creditWallet({
      userId: transaction.userId,
      amount: transaction.totalDebit,
      type: TransactionType.reversal,
      status: TransactionStatus.successful,
      reference: `rev_${uuid().replace(/-/g, "").slice(0, 16)}`,
      description: reason,
      idempotencyKey: `reverse:${transaction.id}`,
      entryType: LedgerEntryType.reversal,
      metadata: { originalTransactionId: transaction.id, reason } as Prisma.InputJsonObject
    });
    await this.prisma.transaction.update({ where: { id: transaction.id }, data: { status: TransactionStatus.reversed } });
    await this.prisma.auditLog.create({
      data: {
        actorId: adminId,
        actorType: adminId ? "admin" : "system",
        action: "TRANSACTION_REVERSED",
        entityType: "Transaction",
        entityId: transactionId,
        metadata: { reversalTransactionId: reversal.transaction.id, reason }
      }
    });
    return reversal.transaction;
  }

  async adminAdjustWallet(adminId: string, userId: string, direction: "credit" | "debit", amount: number, reason: string) {
    const reference = `adj_${uuid().replace(/-/g, "").slice(0, 16)}`;
    const operation = direction === "credit" ? this.creditWallet.bind(this) : this.debitWallet.bind(this);
    const result = await operation({
      userId,
      amount,
      type: TransactionType.wallet_adjustment,
      status: TransactionStatus.successful,
      reference,
      description: reason,
      idempotencyKey: `adjust:${reference}`,
      entryType: LedgerEntryType.adjustment
    });
    await this.prisma.auditLog.create({
      data: {
        actorId: adminId,
        actorType: "admin",
        action: "ADMIN_WALLET_ADJUSTED",
        entityType: "Wallet",
        entityId: result.wallet.id,
        metadata: { userId, direction, amount, reason }
      }
    });
    return result;
  }

  listDvas(params: { take: number; skip: number; search?: string; provider?: string; status?: DvaStatus }) {
    return this.prisma.dedicatedVirtualAccount.findMany({
      take: params.take,
      skip: params.skip,
      where: {
        provider: params.provider,
        status: params.status,
        OR: params.search
          ? [
              { accountNumber: { contains: params.search, mode: "insensitive" } },
              { accountName: { contains: params.search, mode: "insensitive" } },
              { bankName: { contains: params.search, mode: "insensitive" } }
            ]
          : undefined
      },
      orderBy: { createdAt: "desc" }
    });
  }

  getDvaById(id: string) {
    return this.prisma.dedicatedVirtualAccount.findUnique({ where: { id } });
  }

  getUserWallet(userId: string) {
    return this.prisma.wallet.findUnique({ where: { userId } });
  }

  getUserLedger(userId: string, take = 50, skip = 0) {
    return this.prisma.walletLedger.findMany({ where: { userId }, take, skip, orderBy: { createdAt: "desc" } });
  }

  listTransactions(params: { take: number; skip: number; type?: TransactionType; status?: TransactionStatus; userId?: string; currency?: string; dateFrom?: Date; dateTo?: Date }) {
    return this.prisma.transaction.findMany({
      take: params.take,
      skip: params.skip,
      where: {
        type: params.type,
        status: params.status,
        userId: params.userId,
        currency: params.currency,
        createdAt: params.dateFrom || params.dateTo ? { gte: params.dateFrom, lte: params.dateTo } : undefined
      },
      orderBy: { createdAt: "desc" }
    });
  }

  async getTransaction(id: string, role?: string) {
    const transaction = await this.prisma.transaction.findUnique({ where: { id }, include: { ledger: true, giftCardPurchase: true } });
    if (!transaction) return null;
    if (role === "SUPER_ADMIN" || role === "FINANCE") return transaction;
    const { metadata, providerReference, ...safe } = transaction;
    return safe;
  }

  updateTransactionProvider(id: string, providerReference: string, status?: TransactionStatus) {
    return this.prisma.transaction.update({ where: { id }, data: { providerReference, status } });
  }

  updateTransactionProviderMetadata(id: string, provider: string, providerReference: string, status?: TransactionStatus) {
    return this.prisma.transaction.update({
      where: { id },
      data: { provider, providerReference, providerStatus: status, status }
    });
  }

  private async ensureWalletTx(tx: Prisma.TransactionClient, userId: string, status: WalletStatus) {
    return tx.wallet.upsert({
      where: { userId },
      create: { userId, status },
      update: {}
    });
  }

  async logProvider(provider: string, operation: string, requestReference: string, providerReference: string | undefined, status: string, requestPayload: unknown, responsePayload: unknown) {
    await this.prisma.providerLog.create({
      data: {
        provider,
        operation,
        requestReference,
        providerReference,
        status,
        requestPayload: this.toSafeJson(requestPayload),
        responsePayload: this.toSafeJson(responsePayload)
      }
    });
  }

  private toDvaResponse(dva: { bankName: string; accountNumber: string; accountName: string; provider: string; status: string }) {
    return {
      bankName: dva.bankName,
      accountNumber: dva.accountNumber,
      accountName: dva.accountName,
      provider: dva.provider,
      status: dva.status
    };
  }

  private toSafeJson(value: unknown): Prisma.InputJsonValue {
    return this.stripUndefined(this.maskSensitive(value)) as Prisma.InputJsonValue;
  }

  private maskSensitive(value: unknown): unknown {
    if (Array.isArray(value)) return value.map((item) => this.maskSensitive(item));
    if (!value || typeof value !== "object") return value;
    const output: Record<string, unknown> = {};
    for (const [key, child] of Object.entries(value)) {
      output[key] = this.isSensitiveKey(key) ? "***MASKED***" : this.maskSensitive(child);
    }
    return output;
  }

  private stripUndefined(value: unknown): unknown {
    if (Array.isArray(value)) return value.map((item) => this.stripUndefined(item));
    if (!value || typeof value !== "object") return value;
    const output: Record<string, unknown> = {};
    for (const [key, child] of Object.entries(value)) {
      if (child !== undefined) output[key] = this.stripUndefined(child);
    }
    return output;
  }

  private isSensitiveKey(key: string) {
    const lower = key.toLowerCase();
    return ["bvn", "nin", "token", "secret", "authorization", "password", "passcode"].some((part) => lower.includes(part));
  }

  private tierLimits(tier: AccountTier) {
    const prefix = tier.toUpperCase();
    const defaults = tier === AccountTier.citizen
      ? { dailySend: 50000, dailyReceive: 300000, maxBalance: 300000 }
      : tier === AccountTier.captain
        ? { dailySend: 200000, dailyReceive: 500000, maxBalance: 500000 }
        : { dailySend: 5000000, dailyReceive: 1000000000, maxBalance: 1000000000000 };
    return {
      dailySend: Number(process.env[`${prefix}_DAILY_SEND_LIMIT`] ?? defaults.dailySend),
      dailyReceive: Number(process.env[`${prefix}_DAILY_RECEIVE_LIMIT`] ?? defaults.dailyReceive),
      maxBalance: Number(process.env[`${prefix}_MAX_BALANCE`] ?? defaults.maxBalance)
    };
  }
}

function startOfUtcDay() {
  const now = new Date();
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
}

function jsonRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

function normalizeText(value: string) {
  return value.toLowerCase().replace(/[^a-z0-9]/g, "");
}

function providerFee(value: unknown): number | undefined {
  const root = jsonRecord(value);
  const data = jsonRecord(root.data);
  for (const candidate of [data.fee, data.transferFee, data.transactionFee, root.fee, root.transferFee, root.transactionFee]) {
    const parsed = Number(candidate);
    if (Number.isFinite(parsed) && parsed >= 0) return parsed;
  }
  return undefined;
}

export interface WalletMutationInput {
  userId: string;
  amount: number;
  fee?: number;
  totalDebit?: number;
  type: TransactionType;
  status?: TransactionStatus;
  reference: string;
  provider?: string;
  providerReference?: string;
  description?: string;
  narration?: string;
  idempotencyKey?: string;
  entryType?: LedgerEntryType;
  payoutAmount?: number;
  payoutCurrency?: string;
  metadata?: Prisma.InputJsonValue;
  feeEntitlementId?: string;
}

export interface WalletTransferInput {
  senderUserId: string;
  receiverUserId: string;
  amount: number;
  reference: string;
  idempotencyKey?: string;
  narration?: string;
  metadata?: Prisma.InputJsonValue;
}

type IncomingCreditAssessment =
  | { allowed: true; currentTier: AccountTier; requiredTier?: never }
  | { allowed: false; currentTier: AccountTier; requiredTier: AccountTier };
