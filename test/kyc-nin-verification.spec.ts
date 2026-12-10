import { KycStatus } from "@prisma/client";
import { KycService } from "../src/kyc/kyc.service";

function makeService(overrides: Record<string, unknown> = {}) {
  const prisma = {
    user: { findUnique: jest.fn(), update: jest.fn() },
    kycRecord: { findFirst: jest.fn(), findUnique: jest.fn().mockResolvedValue({ metadata: {} }), update: jest.fn() },
    profile: { findUnique: jest.fn().mockResolvedValue({ profileImageUrl: null }), updateMany: jest.fn() },
    auditLog: { create: jest.fn(), findFirst: jest.fn().mockResolvedValue(null) },
    providerLog: { create: jest.fn().mockResolvedValue({ id: "provider_log_1" }) },
    $transaction: jest.fn().mockResolvedValue([]),
    ...overrides
  };
  const redis = {
    setJson: jest.fn(),
    del: jest.fn(),
    incrementWithTtl: jest.fn().mockResolvedValue(1)
  };
  const otp = { sendOtp: jest.fn().mockResolvedValue({ otpReference: "otp_1" }) };
  const notifications = { createNotification: jest.fn().mockResolvedValue({ id: "admin_notification_1" }) };
  const provider = {
    verifyNin: jest.fn().mockResolvedValue({
      provider: "bytid",
      ninVerified: true,
      firstName: "Adebayo",
      lastName: "Mismatch",
      phoneNumber: "08030000000"
    })
  };
  const service = new KycService(
    prisma as never,
    redis as never,
    { get: jest.fn().mockReturnValue("300") } as never,
    { processMoneyLimitHolds: jest.fn().mockResolvedValue(undefined) } as never,
    { matchProfileImages: jest.fn() } as never,
    {} as never,
    otp as never,
    notifications as never,
    {} as never,
    provider as never
  );
  return { service, prisma, redis, otp, provider, notifications };
}

function arrange(serviceParts: ReturnType<typeof makeService>, userOverrides: Record<string, unknown> = {}, resultOverrides: Record<string, unknown> = {}) {
  serviceParts.prisma.user.findUnique.mockResolvedValue({
    id: "user_1",
    phoneNumber: "08011111111",
    accountTier: "citizen",
    profile: { firstName: "Transfer", lastName: "User" },
    ...userOverrides
  });
  serviceParts.prisma.kycRecord.findFirst
    .mockResolvedValueOnce(null)
    .mockResolvedValueOnce({
      id: "kyc_1",
      status: KycStatus.verified,
      bvnVerified: true,
      firstName: "Bvn",
      middleName: "Name",
      lastName: "Holder",
      phoneNumber: "08022222222"
    });
  serviceParts.provider.verifyNin.mockResolvedValue({
    provider: "bytid",
    ninVerified: true,
    firstName: "Adebayo",
    lastName: "Mismatch",
    phoneNumber: "08030000000",
    ...resultOverrides
  });
}

describe("NIN verification priority scoring", () => {
  it("uses phone match first, sends OTP to the NIN phone, and scores 100", async () => {
    const parts = makeService();
    arrange(parts, { phoneNumber: "08030000000" }, { firstName: "No", lastName: "NameMatch", phoneNumber: "08030000000" });

    const result = await parts.service.verifyNin("user_1", "12345678901");

    expect(result).toEqual(expect.objectContaining({ otpRequired: true, otpReference: "otp_1", verificationScore: 100 }));
    expect(parts.otp.sendOtp).toHaveBeenCalledWith("08030000000", "nin_verification");
    expect(parts.redis.setJson).toHaveBeenCalledWith(
      "nin-pending:user_1:otp_1",
      expect.objectContaining({ phoneNumber: "08030000000" }),
      300
    );
  });

  it("uses two NIN/BVN names before the one-name rule, without OTP, and scores 50", async () => {
    const parts = makeService();
    arrange(parts, {}, { firstName: "Holder", lastName: "Bvn", phoneNumber: "08030000001" });

    const result = await parts.service.verifyNin("user_1", "12345678901");

    expect(result).toEqual(expect.objectContaining({ otpRequired: false, verificationScore: 50, verificationRoute: "bvn_two_name_match" }));
    expect(parts.otp.sendOtp).not.toHaveBeenCalled();
    expect(parts.notifications.createNotification).toHaveBeenCalledWith(expect.objectContaining({ type: "nin_verified_warning", color: "yellow" }));
  });

  it("uses one NIN/BVN name only after the two-name rule fails, and scores 30", async () => {
    const parts = makeService();
    arrange(parts, {}, { firstName: "Bvn", lastName: "Unrelated", phoneNumber: "08030000001" });

    const result = await parts.service.verifyNin("user_1", "12345678901");

    expect(result).toEqual(expect.objectContaining({ otpRequired: false, verificationScore: 30, verificationRoute: "bvn_one_name_match" }));
    expect(parts.otp.sendOtp).not.toHaveBeenCalled();
    expect(parts.notifications.createNotification).toHaveBeenCalledWith(expect.objectContaining({ type: "nin_verified_risk", color: "red" }));
  });

  it("uses two Transfer profile names when BVN matching fails", async () => {
    const parts = makeService();
    arrange(parts, {}, { firstName: "Transfer", lastName: "User", phoneNumber: "08030000001" });

    const result = await parts.service.verifyNin("user_1", "12345678901");

    expect(result).toEqual(expect.objectContaining({ otpRequired: false, verificationScore: 30, verificationRoute: "transfer_two_name_match" }));
    expect(parts.otp.sendOtp).not.toHaveBeenCalled();
  });

  it("returns the support preset when all four verification paths fail", async () => {
    const parts = makeService();
    arrange(parts, {}, { firstName: "No", lastName: "Match", phoneNumber: "08030000001" });

    await expect(parts.service.verifyNin("user_1", "12345678901")).rejects.toMatchObject({
      code: "NIN_IDENTITY_MISMATCH",
      response: expect.objectContaining({
        details: expect.objectContaining({
          supportRequired: true,
          supportMessage: "I need help with NIN verification."
        })
      })
    });
    expect(parts.otp.sendOtp).not.toHaveBeenCalled();
  });
});

describe("KYC status NIN exposure", () => {
  it("exposes the NIN state needed to skip the mobile NIN screen", async () => {
    const parts = makeService();
    parts.prisma.kycRecord.findFirst.mockResolvedValue({
      status: KycStatus.verified,
      provider: "bytid",
      bvnVerified: true,
      selfieVerified: true,
      ninHash: "hashed-nin",
      ninMasked: "*******8901"
    });
    parts.prisma.auditLog.findFirst.mockResolvedValue({
      metadata: { verificationScore: 50, verificationRoute: "bvn_two_name_match" }
    });

    await expect(parts.service.getStatus("user_1")).resolves.toEqual(expect.objectContaining({
      ninVerified: true,
      ninMasked: "*******8901",
      ninVerificationScore: 50,
      ninVerificationRoute: "bvn_two_name_match"
    }));
  });
});
