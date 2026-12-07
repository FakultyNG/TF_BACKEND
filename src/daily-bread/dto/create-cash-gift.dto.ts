import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import { IsArray, IsEnum, IsInt, IsNotEmpty, IsOptional, IsString, MaxLength, Min, ValidateIf } from "class-validator";
import { GiftAudience } from "./create-grocery-gift.dto";

export class CreateCashGiftDto {
  @ApiProperty({ example: 2300 })
  @IsInt()
  @Min(1)
  amount: number;

  @ApiPropertyOptional({ example: "Available when you’re broke, stuck, or running." })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  subtitle?: string;

  @ApiProperty({ example: "Keep using CashDrop every day." })
  @IsString()
  @IsNotEmpty()
  @MaxLength(5000)
  description: string;

  @ApiProperty({ enum: GiftAudience })
  @IsEnum(GiftAudience)
  audience: GiftAudience;

  @ValidateIf((dto: CreateCashGiftDto) => dto.audience === GiftAudience.specific_users)
  @IsArray()
  @IsString({ each: true })
  userIds?: string[];
}
