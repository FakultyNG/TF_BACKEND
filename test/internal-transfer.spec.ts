import { TransfersService } from "../src/transfers/transfers.service";

describe("CashDrop phone wallet transfers", () => {
  const makeService = (overrides: Record<string, unknown> = {}) => {
    const redis = {
      getJson: jest.fn(),
      setJson: jest.fn().mockResolvedValue(undefined),
      del: jest.fn().mockResolvedValue(undefined)
    };
    const walletService = {
      assertDailySendLimit: jest.fn().mockResolvedValue(undefined),
      getBalance: jest.fn().mockResolvedValue({ balance: 10000 }),
      transferWalletToWallet: jest.fn().mockResolvedValue({
        duplicate: false,
        transaction: { id: "txn-1", status: "successful", reference: "txn_internal_1" }
      })
    };
    const prisma = {
      user: {
        findUnique: jest.fn().mockResolvedValue({
          id: "receiver-1",
          phoneNumber: "2348012345678",
          status: "active",
          role: "USER",
          walletStatus: "active",
          profile: { firstName: "Ada", lastName: "Okafor", profileImageUrl: "profile.jpg" },
          cashDropProfile: { profileImageUrl: "cashdrop.jpg", status: "active" }
        })
      }
    };
    const service = new TransfersService(
      redis as never,
      walletService as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      undefined,
      prisma as never
    );
    Object.assign(service, overrides);
    return { service, redis, walletService, prisma };
  };

  it("quotes a zero-fee transfer by the recipient's Transfer phone number", async () => {
    const { service, redis } = makeService();

    const quote = await service.quoteInternal("sender-1", {
      receiverPhoneNumber: "0801 234 5678",
      amount: 2500,
      narration: "CashDrop payment"
    });

    expect(quote).toEqual(expect.objectContaining({
      receiverUserId: "receiver-1",
      receiverPhoneNumber: "2348012345678",
      receiverName: "Ada Okafor",
      amount: 2500,
      fee: 0,
      totalDebit: 2500,
      currency: "NGN"
    }));
    expect(redis.setJson).toHaveBeenCalledWith(expect.stringMatching(/^quote:quote_internal_/), expect.any(Object), 600);
  });

  it("confirms the transfer through the atomic wallet service without a provider or fee", async () => {
    const { service, redis, walletService } = makeService();
    (redis.getJson as jest.Mock).mockResolvedValue({
      userId: "sender-1",
      receiverUserId: "receiver-1",
      receiverPhoneNumber: "2348012345678",
      receiverName: "Ada Okafor",
      amount: 2500,
      fee: 0,
      totalDebit: 2500,
      currency: "NGN",
      expiresAt: new Date(Date.now() + 60000).toISOString()
    });
    (service as any).authorizeTransfer = jest.fn().mockResolvedValue(undefined);

    const result = await service.confirmInternal("sender-1", "quote_internal_1");

    expect(walletService.transferWalletToWallet).toHaveBeenCalledWith(expect.objectContaining({
      senderUserId: "sender-1",
      receiverUserId: "receiver-1",
      amount: 2500,
      idempotencyKey: "confirm:quote_internal_1",
      metadata: expect.objectContaining({ transferType: "cashdrop_wallet", fee: 0 })
    }));
    expect(result).toEqual(expect.objectContaining({ transactionId: "txn-1", fee: 0, totalDebit: 2500 }));
    expect(redis.del).toHaveBeenCalledWith("quote:quote_internal_1");
  });
});
