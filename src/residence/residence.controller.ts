import { Body, Controller, Delete, Get, Patch, Post, UseGuards } from "@nestjs/common";
import { ApiBearerAuth, ApiOperation, ApiTags } from "@nestjs/swagger";
import { JwtAuthGuard } from "../auth/guards/jwt-auth.guard";
import { success } from "../common/api-response";
import { CurrentUser } from "../common/decorators/current-user.decorator";
import { UpsertResidenceDto } from "./dto/upsert-residence.dto";
import { ResidenceService } from "./residence.service";

@ApiTags("Residence")
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller("residence")
export class ResidenceController {
  constructor(private readonly residenceService: ResidenceService) {}

  @Get()
  @ApiOperation({ summary: "Get the authenticated user's residence", description: "Returns the saved delivery residence, or exists=false when none has been saved." })
  async get(@CurrentUser() user: { sub: string }) {
    return success("Residence fetched successfully", await this.residenceService.get(user.sub));
  }

  @Post()
  @ApiOperation({ summary: "Create or replace the authenticated user's residence" })
  async create(@CurrentUser() user: { sub: string }, @Body() dto: UpsertResidenceDto) {
    return success("Residence saved successfully", await this.residenceService.upsert(user.sub, dto));
  }

  @Patch()
  @ApiOperation({ summary: "Update the authenticated user's residence" })
  async update(@CurrentUser() user: { sub: string }, @Body() dto: UpsertResidenceDto) {
    return success("Residence updated successfully", await this.residenceService.upsert(user.sub, dto));
  }

  @Delete()
  @ApiOperation({ summary: "Delete the authenticated user's residence" })
  async remove(@CurrentUser() user: { sub: string }) {
    return success("Residence deleted successfully", await this.residenceService.remove(user.sub));
  }
}
