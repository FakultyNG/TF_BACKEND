import { Module } from "@nestjs/common";
import { NotificationsModule } from "../notifications/notifications.module";
import { DailyBreadController } from "./daily-bread.controller";
import { DailyBreadService } from "./daily-bread.service";
import { AdminDailyBreadController } from "./admin-daily-bread.controller";

@Module({
  imports: [NotificationsModule],
  controllers: [DailyBreadController, AdminDailyBreadController],
  providers: [DailyBreadService],
  exports: [DailyBreadService]
})
export class DailyBreadModule {}
