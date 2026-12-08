import { KycStatus } from "@prisma/client";
import { KycService } from "../src/kyc/kyc.service";

function makeService(overrides: Record<string, unknown> = {}) {
  const prisma = {
    user: { findUnique: jest.fn() },
    kycRecord: { findFirst: jest.fn() },
    ...overrides
  };
  const redis = {
    setJson: jest.fn(),
    incrementWithTtl: jest.fn().mockResolvedValue(1)
  };
  const otp = { sendOtp: jest.fn().mockResolvedValue({ otpReference: "otp_1" }) };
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
    {} as never,
    { matchProfileImages: jest.fn() } as never,
    {} as never,
    otp as never,
    {} as never,
    provider as never
  );
  return { service, prisma, redis, otp, provider };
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

describe("NIN verification OTP eligibility", () => {
  it("sends OTP to the phone returned by NIN when any BVN name matches", async () => {
    const parts = makeService();
    arrange(parts, {}, { firstName: "Bvn", lastName: "Unrelated" });

    const result = await parts.service.verifyNin("user_1", "12345678901");

    expect(result).toEqual(expect.objectContaining({ otpRequired: true, otpReference: "otp_1" }));
    expect(parts.otp.sendOtp).toHaveBeenCalledWith("08030000000", "nin_verification");
    expect(parts.redis.setJson).toHaveBeenCalledWith(
      "nin-pending:user_1:otp_1",
      expect.objectContaining({ phoneNumber: "08030000000" }),
      300
    );
  });

  it("sends OTP when the NIN phone matches the Transfer phone, without face matching", async () => {
    const parts = makeService();
    arrange(parts, { phoneNumber: "08030000000" }, { firstName: "No", lastName: "NameMatch", phoneNumber: "08030000000" });

    const result = await parts.service.verifyNin("user_1", "12345678901");

    expect(result).toEqual(expect.objectContaining({ otpRequired: true }));
    expect(parts.otp.sendOtp).toHaveBeenCalledWith("08030000000", "nin_verification");
  });

  it("rejects when neither a name nor phone matches", async () => {
    const parts = makeService();
    arrange(parts);

    await expect(parts.service.verifyNin("user_1", "12345678901")).rejects.toMatchObject({
      code: "NIN_IDENTITY_MISMATCH"
    });
    expect(parts.otp.sendOtp).not.toHaveBeenCalled();
  });
});
