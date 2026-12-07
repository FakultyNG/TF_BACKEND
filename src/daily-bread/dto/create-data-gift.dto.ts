import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import { IsArray, IsEnum, IsNotEmpty, IsOptional, IsString, MaxLength, ValidateIf } from "class-validator";
import { GiftAudience } from "./create-grocery-gift.dto";

export class CreateDataGiftDto {
  @ApiProperty({ example: "demo_2gb_30d" })
  @IsString()
  @IsNotEmpty()
  dataPlanId: string;

  @ApiPropertyOptional({ example: "To create new memories." })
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

  @ValidateIf((dto: CreateDataGiftDto) => dto.audience === GiftAudience.specific_users)
  @IsArray()
  @IsString({ each: true })
  userIds?: string[];
}
