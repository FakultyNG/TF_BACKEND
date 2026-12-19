import { HttpStatus, Injectable } from "@nestjs/common";
import { CashDropProfileStatus, DvaStatus, KycStatus, WalletStatus } from "@prisma/client";
import { ConfigService } from "@nestjs/config";
import { ApiException } from "../common/errors/api.exception";
import { offset, pagination } from "../common/dto/pagination-query.dto";
import { PrismaService } from "../prisma/prisma.service";
import { RedisService } from "../redis/redis.service";
import { CashDropFingerprintService } from "./cash-drop-fingerprint.service";

@Injectable()
export class CashDropService {
  private readonly kycLivenessSettingKey = "kyc.bytid_liveness_enabled";

  constructor(
    private readonly prisma: PrismaService,
    private readonly fingerprintService: CashDropFingerprintService,
    private readonly redis: RedisService,
    private readonly config: ConfigService
  ) {}

  isEnabled() {
    return ["1", "true", "yes", "on"].includes(this.config.get<string>("CASH_DROP_ENABLED", "true").toLowerCase());
  }

  isKycSelfieRequired() {
    return true;
  }

  isSelfieCountdownEnabled() {
    return ["1", "true", "yes", "on"].includes(
      this.config.get<string>("KYC_SELFIE_COUNTDOWN_ENABLED", "true").toLowerCase()
    );
  }

  async getKycSelfieMode() {
    return (await this.getKycLivenessConfig()).mode;
  }

  async getKycLivenessConfig() {
    const setting = await this.prisma.appSetting.findUnique({ where: { key: this.kycLivenessSettingKey } });
    const environmentEnabled = this.config.get<string>("KYC_SELFIE_MODE", "bytid_liveness").trim().toLowerCase() !== "static";
    const enabled = setting ? setting.value === "true" : environmentEnabled;
    return {
      enabled,
      mode: enabled ? "bytid_liveness" as const : "static" as const,
      source: setting ? "admin" as const : "environment" as const,
      updatedAt: setting?.updatedAt ?? null,
      updatedById: setting?.updatedById ?? null
    };
  }

  async updateKycLiveness(adminId: string, enabled: boolean) {
    const setting = await this.prisma.appSetting.upsert({
      where: { key: this.kycLivenessSettingKey },
      create: {
        key: this.kycLivenessSettingKey,
        value: String(enabled),
        description: "Require BytID liveness before matching a registration face shot with the BVN image",
        updatedById: adminId
      },
      update: { value: String(enabled), updatedById: adminId }
    });
    await this.prisma.auditLog.create({
      data: {
        actorId: adminId,
        actorType: "admin",
        action: "KYC_LIVENESS_SETTING_UPDATED",
        entityType: "AppSetting",
        entityId: this.kycLivenessSettingKey,
        metadata: {
          enabled,
          mode: enabled ? "bytid_liveness" : "static",
          faceMatchRequired: true
        }
      }
    });
    return {
      enabled,
      mode: enabled ? "bytid_liveness" as const : "static" as const,
      source: "admin" as const,
      updatedAt: setting.updatedAt,
      updatedById: setting.updatedById
    };
  }

  getSelfieCountdownSeconds() {
    const configured = Number(this.config.get<string>("KYC_SELFIE_COUNTDOWN_SECONDS", "5"));
    return Number.isFinite(configured) ? Math.min(10, Math.max(1, Math.round(configured))) : 5;
  }

  async register(userId: string, sourceImageBase64?: string) {
    this.enforceEnabled();
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      include: {
        profile: true,
        kycRecords: { orderBy: { createdAt: "desc" }, take: 1 },
        dedicatedVirtualAccounts: { where: { status: DvaStatus.active }, take: 1 }
      }
    });
    const dva = user?.dedicatedVirtualAccounts[0];
    if (
      !user ||
      user.kycRecords[0]?.status !== KycStatus.verified ||
      user.walletStatus !== WalletStatus.active ||
      !user.profile?.profileImageUrl
    ) {
      throw new ApiException("CashDrop registration failed", "CASH_DROP_REGISTRATION_FAILED", HttpStatus.BAD_REQUEST);
    }
    try {
      const fingerprint = sourceImageBase64
        ? await this.fingerprintService.fingerprintFromBase64(sourceImageBase64)
        : await this.fingerprintService.fingerprintFromImageUrl(user.profile.profileImageUrl);
      const cashDrop = await this.prisma.cashDropProfile.upsert({
        where: { userId },
        create: {
          userId,
          dvaId: dva?.id,
          profileImageUrl: user.profile.profileImageUrl,
          fingerprint: fingerprint.fingerprint,
          fingerprintHash: fingerprint.fingerprintHash,
          status: CashDropProfileStatus.active
        },
        update: {
          dvaId: dva?.id,
          profileImageUrl: user.profile.profileImageUrl,
          fingerprint: fingerprint.fingerprint,
          fingerprintHash: fingerprint.fingerprintHash,
          status: CashDropProfileStatus.active,
          disabledAt: null,
          registeredAt: new Date()
        }
      });
      return {
        CashDropId: cashDrop.id,
        userId: cashDrop.userId,
        status: cashDrop.status,
        linkedToDva: Boolean(dva),
        linkedToTransferPhone: true,
        phoneNumber: user.phoneNumber
      };
    } catch {
      throw new ApiException("CashDrop registration failed", "CASH_DROP_REGISTRATION_FAILED", HttpStatus.BAD_REQUEST);
    }
  }

  async status(userId: string) {
    const featureEnabled = this.isEnabled();
    const profile = await this.prisma.cashDropProfile.findUnique({ where: { userId } });
    return {
      featureEnabled,
      enabled: featureEnabled && profile?.status === CashDropProfileStatus.active,
      CashDropId: profile?.id ?? null,
      profileImageUrl: profile?.profileImageUrl ?? null,
      status: featureEnabled ? profile?.status ?? "not_registered" : "disabled_by_config"
    };
  }

  async disable(userId: string, reason?: string) {
    await this.prisma.cashDropProfile.updateMany({
      where: { userId },
      data: { status: CashDropProfileStatus.disabled, disabledAt: new Date() }
    });
    await this.prisma.auditLog.create({
      data: {
        actorId: userId,
        actorType: "user",
        action: "CASH_DROP_DISABLED",
        entityType: "CashDropProfile",
        metadata: { reason }
      }
    });
    return { enabled: false, status: CashDropProfileStatus.disabled };
  }

  async resolve(userId: string, scannedImageBase64: string) {
    this.enforceEnabled();
    await this.enforceResolveRateLimit(userId);
    let scanned;
    try {
      scanned = await this.fingerprintService.fingerprintFromBase64(scannedImageBase64);
    } catch {
      await this.auditResolve(userId, false, 0);
      throw new ApiException("Could not safely identify this profile image", "CASH_DROP_NO_SAFE_MATCH", HttpStatus.NOT_FOUND);
    }
    const candidates = await this.prisma.cashDropProfile.findMany({
      where: { status: CashDropProfileStatus.active },
      include: {
        user: { include: { profile: true } },
        dva: true
      }
    });
    let best: { candidate: (typeof candidates)[number]; confidence: number } | null = null;
    let secondBest: { candidate: (typeof candidates)[number]; confidence: number } | null = null;
    for (const candidate of candidates) {
      if (candidate.status !== CashDropProfileStatus.active) continue;
      let candidateFingerprint = candidate.fingerprint;
      // Recompute from the current profile image when possible so profiles
      // registered with the older full-frame algorithm remain scannable.
      if (candidate.profileImageUrl) {
        try {
          candidateFingerprint = (await this.fingerprintService.fingerprintFromImageUrl(candidate.profileImageUrl)).fingerprint;
        } catch {
          // Keep the stored fingerprint as a safe fallback if the image host
          // is temporarily unavailable.
        }
      }
      const confidence = this.fingerprintService.compare(scanned.fingerprint, candidateFingerprint);
      if (!best || confidence > best.confidence) {
        secondBest = best;
        best = { candidate, confidence };
      } else if (!secondBest || confidence > secondBest.confidence) {
        secondBest = { candidate, confidence };
      }
    }
    // The comparison is against a face image displayed on another phone, not
    // the original upload. Screen glare, moire, and camera exposure make a
    // strict threshold unreliable for an otherwise clear centered capture.
    const threshold = Number(this.config.get<string>("CASH_DROP_MATCH_THRESHOLD", "50"));
    const ambiguityMargin = Number(this.config.get<string>("CASH_DROP_AMBIGUITY_MARGIN", "1"));
    const ambiguous = Boolean(secondBest && secondBest.confidence >= threshold && best && best.confidence - secondBest.confidence <= ambiguityMargin);
    if (!best || best.confidence < threshold || ambiguous) {
      await this.auditResolve(userId, false, best?.confidence ?? 0);
      throw new ApiException("Could not safely identify this profile image", "CASH_DROP_NO_SAFE_MATCH", HttpStatus.NOT_FOUND);
    }
    await this.auditResolve(userId, true, best.confidence, best.candidate.userId);
    return {
      receiverId: best.candidate.userId,
      phoneNumber: best.candidate.user.phoneNumber,
      displayName: this.displayName(best.candidate.user.profile),
      profileImageUrl: best.candidate.profileImageUrl,
      paymentMethod: "transfer_wallet",
      transferQuoteEndpoint: "/api/v1/transfers/internal/quote",
      bankName: best.candidate.dva?.bankName ?? null,
      accountNumber: best.candidate.dva?.accountNumber ?? null,
      accountName: best.candidate.dva?.accountName ?? null,
      currency: "NGN",
      matchConfidence: best.confidence
    };
  }

  async listAdmin(query: { page?: number; limit?: number; status?: CashDropProfileStatus; userId?: string }) {
    const page = query.page ?? 1;
    const limit = query.limit ?? 20;
    const where = { status: query.status, userId: query.userId };
    const [items, total] = await this.prisma.$transaction([
      this.prisma.cashDropProfile.findMany({
        where,
        take: limit,
        skip: offset(page, limit),
        orderBy: { updatedAt: "desc" },
        select: {
          id: true,
          userId: true,
          dvaId: true,
          profileImageUrl: true,
          algorithm: true,
          status: true,
          registeredAt: true,
          disabledAt: true,
          createdAt: true,
          updatedAt: true,
          user: { select: { phoneNumber: true, profile: true, walletStatus: true } },
          dva: { select: { bankName: true, accountNumber: true, accountName: true, status: true } }
        }
      }),
      this.prisma.cashDropProfile.count({ where })
    ]);
    return { items, pagination: pagination(page, limit, total) };
  }

  async getAdmin(id: string) {
    const profile = await this.prisma.cashDropProfile.findUnique({
      where: { id },
      select: {
        id: true,
        userId: true,
        dvaId: true,
        profileImageUrl: true,
        algorithm: true,
        status: true,
        registeredAt: true,
        disabledAt: true,
        createdAt: true,
        updatedAt: true,
        user: { select: { phoneNumber: true, profile: true, walletStatus: true, kycRecords: { orderBy: { createdAt: "desc" }, take: 1 } } },
        dva: { select: { bankName: true, accountNumber: true, accountName: true, status: true } }
      }
    });
    if (!profile) throw new ApiException("CashDrop profile not found", "CASH_DROP_PROFILE_NOT_FOUND", HttpStatus.NOT_FOUND);
    return profile;
  }

  async adminDisable(adminId: string, id: string, reason?: string) {
    const updated = await this.prisma.cashDropProfile.update({
      where: { id },
      data: { status: CashDropProfileStatus.disabled, disabledAt: new Date() }
    });
    await this.prisma.auditLog.create({
      data: { actorId: adminId, actorType: "admin", action: "ADMIN_CASH_DROP_DISABLED", entityType: "CashDropProfile", entityId: id, metadata: { reason } }
    });
    return { CashDropId: updated.id, enabled: false, status: updated.status };
  }

  async adminEnable(adminId: string, id: string) {
    const updated = await this.prisma.cashDropProfile.update({
      where: { id },
      data: { status: CashDropProfileStatus.active, disabledAt: null }
    });
    await this.prisma.auditLog.create({
      data: { actorId: adminId, actorType: "admin", action: "ADMIN_CASH_DROP_ENABLED", entityType: "CashDropProfile", entityId: id, metadata: {} }
    });
    return { CashDropId: updated.id, enabled: true, status: updated.status };
  }

  private async enforceResolveRateLimit(userId: string) {
    const ttl = Number(this.config.get<string>("CASH_DROP_RESOLVE_TTL_SECONDS", "60"));
    const max = Number(this.config.get<string>("CASH_DROP_RESOLVE_MAX_ATTEMPTS", "30"));
    const attempts = await this.redis.incrementWithTtl(`cash-drop-resolve:${userId}`, ttl);
    if (attempts > max) {
      throw new ApiException("Too many CashDrop resolve attempts", "CASH_DROP_RATE_LIMITED", HttpStatus.TOO_MANY_REQUESTS);
    }
  }

  async matchRegisteredFace(userId: string, faceImageBase64: string) {
    this.enforceEnabled();
    const profile = await this.prisma.cashDropProfile.findFirst({
      where: { userId, status: CashDropProfileStatus.active }
    });
    if (!profile) return { matched: false, confidence: 0, threshold: this.matchThreshold() };

    try {
      const scanned = await this.fingerprintService.fingerprintFromBase64(faceImageBase64);
      const confidence = this.fingerprintService.compare(scanned.fingerprint, profile.fingerprint);
      const threshold = this.matchThreshold();
      return { matched: confidence >= threshold, confidence, threshold };
    } catch {
      return { matched: false, confidence: 0, threshold: this.matchThreshold() };
    }
  }

  async matchProfileImages(firstImageUrl: string, secondImageUrl: string, threshold = 50) {
    const safeThreshold = Number.isFinite(threshold) ? Math.min(100, Math.max(0, threshold)) : 50;
    try {
      const [first, second] = await Promise.all([
        this.fingerprintService.fingerprintFromImageUrl(firstImageUrl),
        this.fingerprintService.fingerprintFromImageUrl(secondImageUrl)
      ]);
      const confidence = this.fingerprintService.compare(first.fingerprint, second.fingerprint);
      return { matched: confidence >= safeThreshold, confidence, threshold: safeThreshold };
    } catch {
      return { matched: false, confidence: 0, threshold: safeThreshold };
    }
  }

  private enforceEnabled() {
    if (!this.isEnabled()) {
      throw new ApiException("CashDrop is disabled", "CASH_DROP_DISABLED", HttpStatus.FORBIDDEN);
    }
  }

  private matchThreshold() {
    const configured = Number(this.config.get<string>("CASH_DROP_MATCH_THRESHOLD", "50"));
    return Number.isFinite(configured) ? Math.min(100, Math.max(0, configured)) : 92;
  }

  private async auditResolve(actorId: string, matched: boolean, confidence: number, receiverId?: string) {
    await this.prisma.auditLog.create({
      data: {
        actorId,
        actorType: "user",
        action: "CASH_DROP_RESOLVE_ATTEMPT",
        entityType: "CashDropProfile",
        entityId: receiverId,
        metadata: { matched, confidence, receiverId }
      }
    });
  }

  private displayName(profile: { firstName: string | null; lastName: string | null } | null) {
    const name = [profile?.firstName, profile?.lastName].filter(Boolean).join(" ").trim();
    return name || "Transfa User";
  }
}
