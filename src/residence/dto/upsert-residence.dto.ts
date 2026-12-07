import { ApiProperty } from "@nestjs/swagger";
import { IsNotEmpty, IsString, MaxLength } from "class-validator";

export class UpsertResidenceDto {
  @ApiProperty({ example: "12 Example Street" })
  @IsString()
  @IsNotEmpty()
  @MaxLength(200)
  addressLine: string;

  @ApiProperty({ example: "100001" })
  @IsString()
  @IsNotEmpty()
  @MaxLength(32)
  postalCode: string;

  @ApiProperty({ example: "Ikeja" })
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  city: string;

  @ApiProperty({ example: "Lagos" })
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  state: string;

  @ApiProperty({ example: "Near the market" })
  @IsString()
  @IsNotEmpty()
  @MaxLength(200)
  landmark: string;

  @ApiProperty({ example: "Nigeria" })
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  country: string;
}
