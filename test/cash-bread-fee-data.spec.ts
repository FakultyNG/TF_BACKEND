import { CashBreadService, CASH_BREAD_THRESHOLD } from "../src/wallet/cash-bread.service";
import { DailyBreadService } from "../src/daily-bread/daily-bread.service";
import { FeeEntitlementsService } from "../src/daily-bread/fee-entitlements.service";

describe("Cash Bread, fee gifts, and demo data", () => {
  it("enables automatic Cash Bread fallback below the main-wallet threshold, including fees", async () => {
    const prisma = {
      wallet: { findUnique: jest.fn().mockResolvedValue({ balance: CASH_BREAD_THRESHOLD - 1 }) },
      cashBreadWallet: { findUnique: jest.fn().mockResolvedValue({ balance: 5000 }) }
    };
    const service = new CashBreadService(prisma as never);

    await expect(service.eligibility("user_1", 2000, 0)).resolves.toMatchObject({ cashBreadEligible: true, cashBreadBalance: 5000 });
    await expect(service.eligibility("user_1", 2000, 100)).resolves.toMatchObject({ cashBreadEligible: true, cashBreadAmountAvailable: 0 });
    prisma.wallet.findUnique.mockResolvedValue({ balance: CASH_BREAD_THRESHOLD });
    await expect(service.eligibility("user_1", 2000, 0)).resolves.toMatchObject({ cashBreadEligible: false, cashBreadReason: "MAIN_WALLET_BALANCE_NOT_BELOW_THRESHOLD" });
  });

  it("returns stable demo data plans for manual frontend integration", () => {
    const service = new DailyBreadService({} as never, {} as never);
    expect(service.listDataPlans().plans).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: "demo_2gb_30d", sizeMb: 2048, provider: "DEMO" })
    ]));
  });

  it("finds only positive remaining fee entitlements", async () => {
    const prisma = { feeEntitlement: { findFirst: jest.fn().mockResolvedValue({ id: "fee_1", remainingUses: 2 }) } };
    const service = new FeeEntitlementsService(prisma as never);
    await expect(service.findAvailable("user_1", "ngn_transfer" as never)).resolves.toMatchObject({ id: "fee_1" });
    expect(prisma.feeEntitlement.findFirst).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({ remainingUses: { gt: 0 } }) }));
  });
});
