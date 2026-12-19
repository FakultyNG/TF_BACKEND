import { HttpStatus, Inject, Injectable, Optional } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { Prisma, TransactionStatus, TransactionType } from "@prisma/client";
import { v4 as uuid } from "uuid";
import { AuthService } from "../auth/auth.service";
import { BiometricsService } from "../biometrics/biometrics.service";
import { ApiException } from "../common/errors/api.exception";
import { FxPayoutProviderService } from "../providers/fx-payout/fx-payout-provider.interface";
import { PricingService } from "../pricing/pricing.service";
import { FX_PAYOUT_PROVIDER, NGN_TRANSFER_PROVIDER } from "../providers/provider.tokens";
import { NgnTransferProviderService } from "../providers/transfers/ngn-transfer-provider.interface";
import { RedisService } from "../redis/redis.service";
import { WalletService } from "../wallet/wallet.service";
import { publicTransactionReference } from "../transactions/public-transaction-reference";
import { CashBreadService } from "../wallet/cash-bread.service";
import { FeeEntitlementsService } from "../daily-bread/fee-entitlements.service";
import { FxTransferQuoteDto } from "./dto/fx-transfer-quote.dto";
import { NgnTransferQuoteDto } from "./dto/ngn-transfer-quote.dto";
import { FxQuote, InternalTransferQuote, NgnQuote } from "./quote.types";
import { RecentBeneficiariesService } from "./recent-beneficiaries.service";
import { PrismaService } from "../prisma/prisma.service";
import { normalizePhoneNumber } from "../common/utils/phone.util";
import { InternalTransferQuoteDto } from "./dto/internal-transfer-quote.dto";

@Injectable()
export class TransfersService {
  private readonly quoteTtlSeconds = 600;
  private bankLoadPromise?: Promise<Array<{ code: string; name: string }>>;

  constructor(
    private readonly redis: RedisService,
    private readonly walletService: WalletService,
    private readonly authService: AuthService,
    private readonly config: ConfigService,
    private readonly pricingService: PricingService,
    private readonly recentBeneficiaries: RecentBeneficiariesService,
    @Inject(NGN_TRANSFER_PROVIDER) private readonly ngnProvider: NgnTransferProviderService,
    @Inject(FX_PAYOUT_PROVIDER) private readonly fxProvider: FxPayoutProviderService,
    @Optional() private readonly biometricsService?: BiometricsService,
    @Optional() private readonly prisma?: PrismaService,
    @Optional() private readonly cashBreadService?: CashBreadService,
    @Optional() private readonly feeEntitlements?: FeeEntitlementsService
  ) {}

  async getBanks() {
    const cached = await this.redis.getJson<Array<{ code: string; name: string }>>("banks:ngn");
    if (cached?.length) return cached;
    if (!this.bankLoadPromise) {
      this.bankLoadPromise = this.ngnProvider.getBanks()
        .then(async (banks) => {
          if (banks.length) await this.redis.setJson("banks:ngn", banks, 86400);
          return banks;
        })
        .finally(() => {
          this.bankLoadPromise = undefined;
        });
    }
    return this.bankLoadPromise;
  }

  async resolveAccount(bankCode: string, accountNumber: string, requesterUserId?: string) {
    const account = await this.resolveProviderAccountCached(bankCode, accountNumber);
    const recipient = await this.findTransfaRecipient(account, requesterUserId);
    return {
      ...account,
      transfaUserMatched: recipient !== null,
      transfaUserId: recipient?.userId ?? null,
      profileImageUrl: recipient?.profileImageUrl ?? null
    };
  }

  async suggestBanksByAccountNumber(accountNumber: string) {
    const cacheKey = `ngn:bank-suggestions:${accountNumber}`;
    const cached = await this.redis.getJson<Awaited<ReturnType<NgnTransferProviderService["suggestBanksByAccountNumber"]>>>(cacheKey);
    const providerSuggestions = cached ?? await this.ngnProvider.suggestBanksByAccountNumber(accountNumber);
    if (!cached) await this.redis.setJson(cacheKey, providerSuggestions, 3600);
    const suggestions = [...providerSuggestions].sort((left, right) => right.confidence - left.confidence).slice(0, 5);
    return { accountNumber, suggestions };
  }

  private async resolveProviderAccountCached(bankCode: string, accountNumber: string) {
    const normalizedBankCode = bankCode.trim();
    const normalizedAccountNumber = accountNumber.trim();
    const cacheKey = `ngn:account-resolution:${normalizedBankCode}:${normalizedAccountNumber}`;
    const cached = await this.redis.getJson<Awaited<ReturnType<NgnTransferProviderService["resolveAccount"]>>>(cacheKey);
    if (cached) return cached;
    const resolved = await this.ngnProvider.resolveAccount(normalizedBankCode, normalizedAccountNumber);
    await this.redis.setJson(cacheKey, resolved, 60);
    return resolved;
  }

  async matchContacts(userId: string, phoneNumbers: string[]) {
    if (!this.prisma) {
      throw new ApiException("Contact matching is unavailable", "CONTACT_MATCH_UNAVAILABLE", HttpStatus.SERVICE_UNAVAILABLE);
    }
    const normalized = [...new Set(phoneNumbers.flatMap((phoneNumber) => {
      try {
        return [normalizePhoneNumber(phoneNumber)];
      } catch {
        return [];
      }
    }))];
    if (!normalized.length) return { items: [] };

    const users = await this.prisma.user.findMany({
      where: { id: { not: userId }, phoneNumber: { in: normalized }, status: "active" },
      select: {
        id: true,
        phoneNumber: true,
        profile: { select: { firstName: true, lastName: true, profileImageUrl: true } },
        cashDropProfile: { select: { profileImageUrl: true } },
        dedicatedVirtualAccounts: {
          where: { status: "active" },
          orderBy: { createdAt: "desc" },
          take: 1,
          select: { accountNumber: true, accountName: true, bankName: true, metadata: true }
        }
      }
    });
    const banks = await this.getBanks();
    return {
      items: users.flatMap((user) => {
        const dva = user.dedicatedVirtualAccounts[0];
        if (!dva) return [];
        const bank = banks.find((candidate) => this.sameBank(candidate.name, dva.bankName));
        const metadata = dva.metadata && typeof dva.metadata === "object" && !Array.isArray(dva.metadata)
          ? dva.metadata as Record<string, unknown>
          : {};
        const bankCode = bank?.code ?? this.stringValue(metadata.bankCode) ?? this.stringValue(metadata.bank_code);
        if (!bankCode) return [];
        const profileName = [user.profile?.firstName, user.profile?.lastName].filter(Boolean).join(" ").trim();
        return [{
          userId: user.id,
          phoneNumber: user.phoneNumber,
          displayName: profileName || dva.accountName,
          profileImageUrl: user.cashDropProfile?.profileImageUrl ?? user.profile?.profileImageUrl ?? null,
          accountNumber: dva.accountNumber,
          accountName: dva.accountName,
          bankName: dva.bankName,
          bankCode
        }];
      })
    };
  }

  async quoteInternal(userId: string, dto: InternalTransferQuoteDto) {
    if (!this.prisma) throw new ApiException("Internal transfers are unavailable", "INTERNAL_TRANSFER_UNAVAILABLE", HttpStatus.SERVICE_UNAVAILABLE);
    const receiverPhoneNumber = normalizePhoneNumber(dto.receiverPhoneNumber);
    const receiver = await this.prisma.user.findUnique({
      where: { phoneNumber: receiverPhoneNumber },
      select: {
        id: true,
        phoneNumber: true,
        status: true,
        role: true,
        walletStatus: true,
        profile: { select: { firstName: true, lastName: true, profileImageUrl: true } },
        cashDropProfile: { select: { profileImageUrl: true, status: true } }
      }
    });
    if (!receiver || receiver.id === userId || receiver.role !== "USER" || receiver.status !== "active") {
      throw new ApiException("Transfer recipient not found", "TRANSFER_RECIPIENT_NOT_FOUND", HttpStatus.NOT_FOUND);
    }
    if (receiver.walletStatus !== "active") {
      throw new ApiException("Transfer recipient wallet is not active", "RECIPIENT_WALLET_NOT_ACTIVE", HttpStatus.BAD_REQUEST);
    }
    await this.walletService.assertDailySendLimit(userId, dto.amount);
    const balance = await this.walletService.getBalance(userId);
    if (balance.balance < dto.amount) throw new ApiException("Insufficient wallet balance", "INSUFFICIENT_BALANCE", HttpStatus.BAD_REQUEST);

    const quoteId = `quote_internal_${uuid().replace(/-/g, "").slice(0, 12)}`;
    const expiresAt = new Date(Date.now() + this.quoteTtlSeconds * 1000).toISOString();
    const receiverName = [receiver.profile?.firstName, receiver.profile?.lastName].filter(Boolean).join(" ").trim() || receiver.phoneNumber;
    const quote: InternalTransferQuote = {
      userId,
      receiverUserId: receiver.id,
      receiverPhoneNumber: receiver.phoneNumber,
      receiverName,
      receiverProfileImageUrl: receiver.cashDropProfile?.status === "active"
        ? receiver.cashDropProfile.profileImageUrl
        : receiver.profile?.profileImageUrl ?? null,
      amount: dto.amount,
      fee: 0,
      totalDebit: dto.amount,
      currency: "NGN",
      narration: dto.narration,
      expiresAt
    };
    await this.redis.setJson(`quote:${quoteId}`, quote, this.quoteTtlSeconds);
    return { quoteId, ...quote };
  }

  async confirmInternal(userId: string, quoteId: string, passcode?: string, narration?: string, biometricDeviceId?: string) {
    await this.authorizeTransfer(userId, passcode, biometricDeviceId);
    const quote = await this.getQuote<InternalTransferQuote>(quoteId, userId);
    const reference = `txn_internal_${uuid().replace(/-/g, "").slice(0, 12)}`;
    const result = await this.walletService.transferWalletToWallet({
      senderUserId: userId,
      receiverUserId: quote.receiverUserId,
      amount: quote.amount,
      reference,
      idempotencyKey: `confirm:${quoteId}`,
      narration: narration || quote.narration,
      metadata: {
        quoteId,
        transferType: "cashdrop_wallet",
        receiverPhoneNumber: quote.receiverPhoneNumber,
        fee: 0
      }
    });
    await this.redis.del(`quote:${quoteId}`);
    return {
      transactionId: result.transaction.id,
      displayReference: publicTransactionReference(result.transaction.id),
      status: result.transaction.status,
      amount: quote.amount,
      fee: 0,
      totalDebit: quote.amount,
      currency: "NGN",
      reference: result.transaction.reference,
      receiverName: quote.receiverName,
      receiverPhoneNumber: quote.receiverPhoneNumber,
      duplicate: result.duplicate
    };
  }

  async quoteNgn(userId: string, dto: NgnTransferQuoteDto) {
    await this.walletService.assertDailySendLimit(userId, dto.amount);
    const feeEntitlement = this.feeEntitlements ? await this.feeEntitlements.findAvailable(userId, TransactionType.ngn_transfer) : null;
    const fee = feeEntitlement ? 0 : await this.pricingService.calculateNgnTransferFee(dto.amount);
    const totalDebit = dto.amount + fee;
    const cashBread = this.cashBreadService ? await this.cashBreadService.eligibility(userId, totalDebit, fee) : null;
    const mainBalance = (await this.walletService.getBalance(userId)).balance;
    if (mainBalance < totalDebit && !cashBread?.cashBreadEligible) {
      throw new ApiException("Insufficient wallet balance", "INSUFFICIENT_BALANCE", HttpStatus.BAD_REQUEST);
    }
    const account = await this.resolveProviderAccountCached(dto.bankCode, dto.accountNumber);
    const quoteId = `quote_ngn_${uuid().replace(/-/g, "").slice(0, 12)}`;
    const expiresAt = new Date(Date.now() + this.quoteTtlSeconds * 1000).toISOString();
    const quote: NgnQuote = {
      userId,
      bankCode: dto.bankCode,
      bankName: account.bankName,
      accountNumber: dto.accountNumber,
      accountName: account.accountName,
      nameEnquiryReference: account.providerReference,
      amount: dto.amount,
      fee,
      totalDebit,
      feeEntitlementId: feeEntitlement?.id,
      feeWaived: Boolean(feeEntitlement),
      cashBreadEligible: cashBread?.cashBreadEligible ?? false,
      cashBreadReason: cashBread?.cashBreadReason ?? "CASH_BREAD_UNAVAILABLE",
      cashBreadBalance: cashBread?.cashBreadBalance ?? 0,
      currency: "NGN",
      narration: dto.narration,
      expiresAt
    };
    await this.redis.setJson(`quote:${quoteId}`, quote, this.quoteTtlSeconds);
    return {
      amount: quote.amount,
      fee: quote.fee,
      totalDebit: quote.totalDebit,
      feeWaived: quote.feeWaived ?? false,
      cashBreadEligible: quote.cashBreadEligible ?? false,
      cashBreadReason: quote.cashBreadReason ?? null,
      cashBreadBalance: quote.cashBreadBalance ?? 0,
      currency: quote.currency,
      quoteId,
      narration: quote.narration,
      expiresAt
    };
  }

  async confirmNgn(userId: string, quoteId: string, passcode?: string, narration?: string, biometricDeviceId?: string, paymentSource: "main_wallet" | "cash_bread" = "main_wallet") {
    await this.authorizeTransfer(userId, passcode, biometricDeviceId);
    const quote = await this.getQuote<NgnQuote>(quoteId, userId);
    if (this.cashBreadService) {
      const current = await this.cashBreadService.eligibility(userId, quote.totalDebit, quote.fee);
      if ((await this.walletService.getBalance(userId)).balance < quote.totalDebit && !current.cashBreadEligible) throw new ApiException("Insufficient wallet balance", "INSUFFICIENT_BALANCE", HttpStatus.BAD_REQUEST);
    } else if ((await this.walletService.getBalance(userId)).balance < quote.totalDebit) throw new ApiException("Insufficient wallet balance", "INSUFFICIENT_BALANCE", HttpStatus.BAD_REQUEST);
    const senderName = await this.getSenderName(userId);
    const reference = `txn_ngn_${uuid().replace(/-/g, "").slice(0, 12)}`;
    const debit = this.cashBreadService
      ? await this.cashBreadService.debitForTransfer({
        userId, amount: quote.amount, fee: quote.fee, totalDebit: quote.totalDebit, type: TransactionType.ngn_transfer, status: TransactionStatus.processing, reference, provider: "pending", description: "NGN transfer", narration: narration || quote.narration, idempotencyKey: `confirm:${quoteId}`, feeEntitlementId: quote.feeEntitlementId, metadata: quote as unknown as Prisma.InputJsonValue
      })
      : await this.walletService.debitWallet({
      userId,
      amount: quote.amount,
      fee: quote.fee,
      totalDebit: quote.totalDebit,
      type: TransactionType.ngn_transfer,
      status: TransactionStatus.processing,
      reference,
      provider: "pending",
      description: "NGN transfer",
      narration: narration || quote.narration,
      idempotencyKey: `confirm:${quoteId}`,
      metadata: quote as unknown as Prisma.InputJsonValue
      ,feeEntitlementId: quote.feeEntitlementId
    });
    try {
      const providerResult = await this.ngnProvider.submitTransfer({
        amount: quote.amount,
        accountNumber: quote.accountNumber,
        bankCode: quote.bankCode,
        narration: narration || quote.narration,
        reference,
        nameEnquiryReference: quote.nameEnquiryReference,
        senderName
      });
      const provider = providerResult.provider ?? "mock_lync";
      await this.updateTransactionProvider(
        debit.transaction.id,
        provider,
        providerResult.providerReference,
        providerResult.status as TransactionStatus
      );
      await this.walletService.logProvider(provider, "ngn_transfer", reference, providerResult.providerReference, providerResult.status, quote, providerResult.raw);
      await this.recentBeneficiaries.saveOrUpdateNgnBeneficiary(userId, quote, debit.transaction.id);
      await this.redis.del(`quote:${quoteId}`);
      return {
        transactionId: debit.transaction.id,
        displayReference: publicTransactionReference(debit.transaction.id),
        status: providerResult.status,
        amount: quote.amount,
        fee: quote.fee,
        totalDebit: quote.totalDebit,
        currency: "NGN",
        narration: narration || quote.narration,
        reference,
        accountName: quote.accountName,
        accountNumber: quote.accountNumber,
        bankName: quote.bankName
      };
    } catch (error) {
      await this.reverseProviderFailure(debit.transaction.id, "Provider failed before NGN transfer submission");
      throw error;
    }
  }

  async quoteFx(userId: string, payoutCurrency: "USD" | "CNY", dto: FxTransferQuoteDto) {
    const providerQuote = await this.fxProvider.quote({ payoutCurrency, amount: dto.amount });
    await this.walletService.assertDailySendLimit(userId, providerQuote.totalNgnDebit);
    const transactionType = payoutCurrency === "USD" ? TransactionType.usd_transfer : TransactionType.cny_transfer;
    const feeEntitlement = this.feeEntitlements ? await this.feeEntitlements.findAvailable(userId, transactionType) : null;
    const providerFee = feeEntitlement ? 0 : providerQuote.providerFee;
    const tfFee = feeEntitlement ? 0 : providerQuote.tfFee;
    const totalNgnDebit = providerQuote.payoutAmount * providerQuote.fxRate + providerFee + tfFee;
    const cashBread = this.cashBreadService ? await this.cashBreadService.eligibility(userId, totalNgnDebit, providerFee + tfFee) : null;
    if ((await this.walletService.getBalance(userId)).balance < totalNgnDebit && !cashBread?.cashBreadEligible) {
      throw new ApiException("Insufficient wallet balance", "INSUFFICIENT_BALANCE", HttpStatus.BAD_REQUEST);
    }
    const quoteId = `quote_${payoutCurrency.toLowerCase()}_${uuid().replace(/-/g, "").slice(0, 12)}`;
    const expiresAt = new Date(Date.now() + this.quoteTtlSeconds * 1000).toISOString();
    const recipientName = String(dto.beneficiary.accountName || dto.beneficiary.recipientName || "");
    const quote: FxQuote = {
      userId,
      payoutCurrency,
      payoutAmount: dto.amount,
      purpose: dto.purpose,
      recipientName,
      recipientCountry: dto.recipientCountry,
      paymentReference: dto.paymentReference,
      beneficiary: dto.beneficiary,
      fxRate: providerQuote.fxRate,
      providerFee,
      tfFee,
      totalNgnDebit,
      feeEntitlementId: feeEntitlement?.id,
      feeWaived: Boolean(feeEntitlement),
      cashBreadEligible: cashBread?.cashBreadEligible ?? false,
      cashBreadReason: cashBread?.cashBreadReason ?? "CASH_BREAD_UNAVAILABLE",
      cashBreadBalance: cashBread?.cashBreadBalance ?? 0,
      estimatedSettlementTime: providerQuote.estimatedSettlementTime,
      expiresAt
    };
    await this.redis.setJson(`quote:${quoteId}`, quote, this.quoteTtlSeconds);
    return { quoteId, ...this.toFxQuoteResponse(quote) };
  }

  async confirmFx(userId: string, payoutCurrency: "USD" | "CNY", quoteId: string, passcode?: string, purpose?: string, biometricDeviceId?: string, paymentSource: "main_wallet" | "cash_bread" = "main_wallet") {
    await this.authorizeTransfer(userId, passcode, biometricDeviceId);
    const quote = await this.getQuote<FxQuote>(quoteId, userId);
    if (quote.payoutCurrency !== payoutCurrency) {
      throw new ApiException("Invalid transfer quote", "INVALID_QUOTE", HttpStatus.BAD_REQUEST);
    }
    if (this.cashBreadService) {
      const current = await this.cashBreadService.eligibility(userId, quote.totalNgnDebit, quote.providerFee + quote.tfFee);
      if ((await this.walletService.getBalance(userId)).balance < quote.totalNgnDebit && !current.cashBreadEligible) throw new ApiException("Insufficient wallet balance", "INSUFFICIENT_BALANCE", HttpStatus.BAD_REQUEST);
    } else if ((await this.walletService.getBalance(userId)).balance < quote.totalNgnDebit) throw new ApiException("Insufficient wallet balance", "INSUFFICIENT_BALANCE", HttpStatus.BAD_REQUEST);
    const reference = `txn_${payoutCurrency.toLowerCase()}_${uuid().replace(/-/g, "").slice(0, 12)}`;
    const debit = this.cashBreadService
      ? await this.cashBreadService.debitForTransfer({ userId, amount: quote.payoutAmount, fee: quote.providerFee + quote.tfFee, totalDebit: quote.totalNgnDebit, type: payoutCurrency === "USD" ? TransactionType.usd_transfer : TransactionType.cny_transfer, status: TransactionStatus.processing, reference, provider: "pending", description: `${payoutCurrency} transfer`, narration: quote.paymentReference, idempotencyKey: `confirm:${quoteId}`, payoutAmount: quote.payoutAmount, payoutCurrency, feeEntitlementId: quote.feeEntitlementId, metadata: quote as unknown as Prisma.InputJsonValue })
      : await this.walletService.debitWallet({
      userId,
      amount: quote.totalNgnDebit,
      fee: quote.providerFee + quote.tfFee,
      totalDebit: quote.totalNgnDebit,
      type: payoutCurrency === "USD" ? TransactionType.usd_transfer : TransactionType.cny_transfer,
      status: TransactionStatus.processing,
      reference,
      provider: "pending",
      description: `${payoutCurrency} transfer`,
      narration: quote.paymentReference,
      idempotencyKey: `confirm:${quoteId}`,
      payoutAmount: quote.payoutAmount,
      payoutCurrency,
      metadata: quote as unknown as Prisma.InputJsonValue
      ,feeEntitlementId: quote.feeEntitlementId
    });
    try {
      const providerResult = await this.fxProvider.submitPayout({
        reference,
        payoutCurrency,
        payoutAmount: quote.payoutAmount,
        beneficiary: quote.beneficiary
      });
      const provider = providerResult.provider ?? "mock_lync";
      await this.updateTransactionProvider(
        debit.transaction.id,
        provider,
        providerResult.providerReference,
        providerResult.status as TransactionStatus
      );
      await this.walletService.logProvider(provider, `${payoutCurrency.toLowerCase()}_payout`, reference, providerResult.providerReference, providerResult.status, quote, providerResult.raw);
      await this.recentBeneficiaries.saveOrUpdateSupplierBeneficiary(
        userId,
        payoutCurrency === "USD" ? TransactionType.usd_transfer : TransactionType.cny_transfer,
        quote,
        debit.transaction.id
      );
      await this.redis.del(`quote:${quoteId}`);
      return {
        transactionId: debit.transaction.id,
        displayReference: publicTransactionReference(debit.transaction.id),
        status: providerResult.status,
        payoutAmount: quote.payoutAmount,
        purpose: purpose || quote.purpose,
        payoutCurrency: quote.payoutCurrency,
        totalNgnDebit: quote.totalNgnDebit
      };
    } catch (error) {
      await this.reverseProviderFailure(debit.transaction.id, `Provider failed before ${payoutCurrency} payout submission`);
      throw error;
    }
  }

  listTransfers(type: TransactionType, take = 50, skip = 0) {
    return this.walletService.listTransactions({ type, take, skip });
  }

  private async getQuote<T extends { expiresAt: string; userId: string }>(quoteId: string, userId: string) {
    const quote = await this.redis.getJson<T>(`quote:${quoteId}`);
    if (!quote || quote.userId !== userId) {
      throw new ApiException("Transfer quote not found", "QUOTE_NOT_FOUND", HttpStatus.NOT_FOUND);
    }
    if (new Date(quote.expiresAt).getTime() < Date.now()) {
      await this.redis.del(`quote:${quoteId}`);
      throw new ApiException("Transfer quote expired", "QUOTE_EXPIRED", HttpStatus.BAD_REQUEST);
    }
    return quote;
  }

  private toFxQuoteResponse(quote: FxQuote) {
    return {
      payoutCurrency: quote.payoutCurrency,
      payoutAmount: quote.payoutAmount,
      purpose: quote.purpose,
      recipientName: quote.recipientName,
      recipientCountry: quote.recipientCountry,
      fxRate: quote.fxRate,
      providerFee: quote.providerFee,
      tfFee: quote.tfFee,
      totalNgnDebit: quote.totalNgnDebit,
      feeWaived: quote.feeWaived ?? false,
      cashBreadEligible: quote.cashBreadEligible ?? false,
      cashBreadReason: quote.cashBreadReason ?? null,
      cashBreadBalance: quote.cashBreadBalance ?? 0,
      estimatedSettlementTime: quote.estimatedSettlementTime,
      expiresAt: quote.expiresAt
    };
  }

  private updateTransactionProvider(id: string, provider: string, providerReference: string, status?: TransactionStatus) {
    const wallet = this.walletService as WalletService & {
      updateTransactionProviderMetadata?: (id: string, provider: string, providerReference: string, status?: TransactionStatus) => Promise<unknown>;
      updateTransactionProvider?: (id: string, providerReference: string, status?: TransactionStatus) => Promise<unknown>;
    };
    if (typeof wallet.updateTransactionProviderMetadata === "function") {
      return wallet.updateTransactionProviderMetadata(id, provider, providerReference, status);
    }
    return wallet.updateTransactionProvider?.(id, providerReference, status);
  }

  private async reverseProviderFailure(transactionId: string, reason: string) {
    if (this.cashBreadService) {
      const refunded = await this.cashBreadService.refundTransaction(transactionId, reason);
      if (refunded) return refunded;
    }
    const wallet = this.walletService as WalletService & {
      reverseTransaction?: (adminId: string | undefined, transactionId: string, reason: string) => Promise<unknown>;
    };
    return wallet.reverseTransaction?.(undefined, transactionId, reason);
  }

  private sameBank(left: string, right: string) {
    const normalize = (value: string) => value.toLowerCase().replace(/[^a-z0-9]/g, "").replace(/(plc|limited|ltd|bank)/g, "");
    const a = normalize(left);
    const b = normalize(right);
    return Boolean(a && b && (a === b || a.includes(b) || b.includes(a)));
  }

  private async findTransfaRecipient(
    account: { accountName: string; accountNumber: string; bankName: string },
    requesterUserId?: string
  ) {
    if (!this.prisma) return null;
    const candidates = await this.prisma.dedicatedVirtualAccount.findMany({
      where: {
        status: "active",
        ...(requesterUserId ? { userId: { not: requesterUserId } } : {}),
        OR: [
          { accountNumber: account.accountNumber },
          { accountName: { equals: account.accountName, mode: "insensitive" } }
        ]
      },
      take: 25,
      select: {
        userId: true,
        accountNumber: true,
        accountName: true,
        bankName: true,
        user: {
          select: {
            status: true,
            cashDropProfile: {
              select: { status: true, profileImageUrl: true }
            }
          }
        }
      }
    });
    const active = candidates.filter((candidate) => candidate.user.status === "active");
    const sameBank = (candidate: (typeof active)[number]) => this.sameBank(candidate.bankName, account.bankName);
    const match =
      active.find((candidate) => candidate.accountNumber === account.accountNumber && sameBank(candidate)) ??
      active.find(
        (candidate) =>
          this.exactName(candidate.accountName) === this.exactName(account.accountName) && sameBank(candidate)
      );
    if (!match) return null;
    return {
      userId: match.userId,
      profileImageUrl:
        match.user.cashDropProfile?.status === "active"
          ? match.user.cashDropProfile.profileImageUrl
          : null
    };
  }

  private exactName(value: string) {
    return value.trim().replace(/\s+/g, " ").toLocaleLowerCase("en-NG");
  }

  private async getSenderName(userId: string) {
    if (!this.prisma) return undefined;
    const profile = await this.prisma.profile.findUnique({
      where: { userId },
      select: { firstName: true, lastName: true }
    });
    const name = [profile?.firstName, profile?.lastName].filter(Boolean).join(" ").trim();
    return name ? `Transfa | ${name}` : "Transfa";
  }

  private stringValue(value: unknown) {
    return typeof value === "string" && value.trim() ? value.trim() : undefined;
  }

  private authorizeTransfer(userId: string, passcode?: string, biometricDeviceId?: string) {
    if (passcode && biometricDeviceId) {
      throw new ApiException("Choose either biometric authorization or passcode", "MULTIPLE_TRANSFER_AUTH_METHODS", HttpStatus.BAD_REQUEST);
    }
    if (biometricDeviceId) {
      if (!this.biometricsService) {
        throw new ApiException("Biometric authorization is unavailable", "BIOMETRIC_UNAVAILABLE", HttpStatus.SERVICE_UNAVAILABLE);
      }
      return this.biometricsService.authorizeTransfer(userId, biometricDeviceId);
    }
    if (passcode) return this.authService.verifyUserPasscode(userId, passcode);
    throw new ApiException("Transfer authorization is required", "TRANSFER_AUTHORIZATION_REQUIRED", HttpStatus.UNAUTHORIZED);
  }
}
