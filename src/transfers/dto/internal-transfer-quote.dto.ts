import { Type } from "class-transformer";
import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import { IsInt, IsNotEmpty, IsOptional, IsString, Min } from "class-validator";

export class InternalTransferQuoteDto {
  @ApiProperty({ example: "08012345678", description: "Recipient Transfer phone number returned by CashDrop resolution." })
  @IsString()
  @IsNotEmpty()
  receiverPhoneNumber!: string;

  @ApiProperty({ example: 2500 })
  @Type(() => Number)
  @IsInt()
  @Min(1)
  amount!: number;

  @ApiPropertyOptional({ example: "CashDrop payment" })
  @IsOptional()
  @IsString()
  narration?: string;
}
