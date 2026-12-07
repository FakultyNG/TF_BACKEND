import { forwardRef, Module } from "@nestjs/common";
import { AuthModule } from "../auth/auth.module";
import { ProvidersModule } from "../providers/providers.module";
import { UsersModule } from "../users/users.module";
import { FundingController } from "./funding.controller";
import { WalletController } from "./wallet.controller";
import { WalletService } from "./wallet.service";
import { CashBreadService } from "./cash-bread.service";

@Module({
  imports: [forwardRef(() => AuthModule), ProvidersModule, UsersModule],
  controllers: [WalletController, FundingController],
  providers: [WalletService, CashBreadService],
  exports: [WalletService, CashBreadService]
})
export class WalletModule {}
