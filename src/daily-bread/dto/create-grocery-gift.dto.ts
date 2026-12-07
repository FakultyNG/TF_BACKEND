import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import { IsArray, IsEnum, IsNotEmpty, IsOptional, IsString, MaxLength, ValidateIf } from "class-validator";

export enum GiftAudience {
  specific_users = "specific_users",
  all_users = "all_users"
}

export class CreateGroceryGiftDto {
  @ApiProperty({ example: "10kg Rice" })
  @IsString()
  @IsNotEmpty()
  @MaxLength(160)
  title: string;

  @ApiPropertyOptional({ example: "For another day to try again." })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  subtitle?: string;

  @ApiProperty({ example: "We’ll deliver to your home. Keep using CashDrop every day." })
  @IsString()
  @IsNotEmpty()
  @MaxLength(5000)
  description: string;

  @ApiProperty({ enum: GiftAudience, example: GiftAudience.specific_users })
  @IsEnum(GiftAudience)
  audience: GiftAudience;

  @ApiPropertyOptional({ example: ["user_1", "user_2"], type: [String] })
  @ValidateIf((dto: CreateGroceryGiftDto) => dto.audience === GiftAudience.specific_users)
  @IsArray()
  @IsString({ each: true })
  @IsNotEmpty({ each: true })
  userIds?: string[];
}
