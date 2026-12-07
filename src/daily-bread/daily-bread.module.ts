import { Module } from "@nestjs/common";
import { AuthModule } from "../auth/auth.module";
import { NotificationsModule } from "../notifications/notifications.module";
import { DailyBreadController } from "./daily-bread.controller";
import { DailyBreadService } from "./daily-bread.service";
import { AdminDailyBreadController } from "./admin-daily-bread.controller";
import { FeeEntitlementsService } from "./fee-entitlements.service";
import { WalletModule } from "../wallet/wallet.module";

@Module({
  imports: [AuthModule, NotificationsModule, WalletModule],
  controllers: [DailyBreadController, AdminDailyBreadController],
  providers: [DailyBreadService, FeeEntitlementsService],
  exports: [DailyBreadService, FeeEntitlementsService]
})
export class DailyBreadModule {}
