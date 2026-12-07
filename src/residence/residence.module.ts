import { Module } from "@nestjs/common";
import { AuthModule } from "../auth/auth.module";
import { ResidenceController } from "./residence.controller";
import { ResidenceService } from "./residence.service";

@Module({
  imports: [AuthModule],
  controllers: [ResidenceController],
  providers: [ResidenceService],
  exports: [ResidenceService]
})
export class ResidenceModule {}
