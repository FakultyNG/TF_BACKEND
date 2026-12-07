import { ApiPropertyOptional } from "@nestjs/swagger";
import { IsEnum, IsOptional } from "class-validator";
import { DailyBreadGiftType } from "@prisma/client";

export class DailyBreadQueryDto {
  @ApiPropertyOptional({ enum: DailyBreadGiftType })
  @IsOptional()
  @IsEnum(DailyBreadGiftType)
  type?: DailyBreadGiftType;
}
