import { DailyBreadService } from "../src/daily-bread/daily-bread.service";
import { CashBreadService } from "../src/wallet/cash-bread.service";

describe("Daily Bread Milestones 7–8 hardening", () => {
  it("does not allow opening another user's gift", async () => {
    const prisma = { dailyBreadGift: { findFirst: jest.fn().mockResolvedValue(null) } };
    const notifications = { markDailyBreadGiftRead: jest.fn() };
    const service = new DailyBreadService(prisma as never, notifications as never);
    await expect(service.openForUser("user_1", "gift_owned_by_other_user")).rejects.toMatchObject({ code: "DAILY_BREAD_GIFT_NOT_FOUND" });
    expect(notifications.markDailyBreadGiftRead).not.toHaveBeenCalled();
  });

  it("uses an atomic transaction boundary for mixed main-wallet and Cash Bread funding", async () => {
    const transaction = { id: "txn_1", metadata: {} };
    const tx = {
      appSetting: { findUnique: jest.fn().mockResolvedValue(null) },
      cashBreadWallet: { findUnique: jest.fn().mockResolvedValue({ id: "cash_1", userId: "user_1", balance: 5000, currency: "NGN", status: "active" }), update: jest.fn().mockResolvedValue({ id: "cash_1", balance: 3000 }) },
      wallet: { findUnique: jest.fn().mockResolvedValue({ id: "main_1", userId: "user_1", balance: 4000 }), update: jest.fn().mockResolvedValue({ id: "main_1", balance: 0 }) },
      feeEntitlement: { updateMany: jest.fn().mockResolvedValue({ count: 0 }) },
      transaction: { create: jest.fn().mockResolvedValue(transaction) },
      walletLedger: { create: jest.fn().mockResolvedValue({}) },
      cashBreadLedger: { create: jest.fn().mockResolvedValue({}) }
    };
    const prisma = { appSetting: tx.appSetting, $transaction: jest.fn(async (callback: (value: typeof tx) => unknown) => callback(tx)), cashBreadWallet: tx.cashBreadWallet, wallet: tx.wallet, feeEntitlement: tx.feeEntitlement, transaction: tx.transaction, walletLedger: tx.walletLedger, cashBreadLedger: tx.cashBreadLedger };
    const service = new CashBreadService(prisma as never);
    const result = await service.debitForTransfer({ userId: "user_1", amount: 6000, fee: 100, totalDebit: 6000, type: "ngn_transfer" as never, reference: "ref_1" });
    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
    expect(tx.wallet.update).toHaveBeenCalledWith(expect.objectContaining({ data: { balance: 0 } }));
    expect(tx.cashBreadWallet.update).toHaveBeenCalledWith(expect.objectContaining({ data: { balance: 3000 } }));
    expect(result.transaction).toBe(transaction);
  });
});
