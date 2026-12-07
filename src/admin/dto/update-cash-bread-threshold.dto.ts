import { ApiProperty } from "@nestjs/swagger";
import { IsNumber, Min } from "class-validator";

export class UpdateCashBreadThresholdDto {
  @ApiProperty({ example: 5000, description: "Main-wallet balance below which Cash Bread can automatically fund the shortfall" })
  @IsNumber()
  @Min(0)
  threshold: number;
}
