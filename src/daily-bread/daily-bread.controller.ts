import { Controller, Get, Param, Patch, Post, Query, UseGuards } from "@nestjs/common";
import { ApiBearerAuth, ApiOperation, ApiTags } from "@nestjs/swagger";
import { JwtAuthGuard } from "../auth/guards/jwt-auth.guard";
import { success } from "../common/api-response";
import { CurrentUser } from "../common/decorators/current-user.decorator";
import { DailyBreadQueryDto } from "./dto/daily-bread-query.dto";
import { DailyBreadService } from "./daily-bread.service";

@ApiTags("Daily Bread")
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller("daily-bread")
export class DailyBreadController {
  constructor(private readonly dailyBreadService: DailyBreadService) {}

  @Get()
  @ApiOperation({ summary: "List the authenticated user's Daily Bread gifts", description: "Returns gifts, residence availability, and grouped Daily Bread sections. Use type=grocery to filter." })
  async list(@CurrentUser() user: { sub: string }, @Query() query: DailyBreadQueryDto) {
    return success("Daily Bread gifts fetched successfully", await this.dailyBreadService.listForUser(user.sub, query));
  }

  @Get("unread-counts")
  @ApiOperation({ summary: "Get Daily Bread unread counts by gift type" })
  async unreadCounts(@CurrentUser() user: { sub: string }) {
    return success("Daily Bread unread counts fetched successfully", await this.dailyBreadService.unreadCounts(user.sub));
  }

  @Get("data-plans")
  @ApiOperation({ summary: "List demo data plans available for Daily Bread" })
  async dataPlans() {
    return success("Demo data plans fetched successfully", this.dailyBreadService.listDataPlans());
  }

  @Get(":id")
  @ApiOperation({ summary: "Get one Daily Bread gift belonging to the authenticated user" })
  async get(@CurrentUser() user: { sub: string }, @Param("id") id: string) {
    return success("Daily Bread gift fetched successfully", await this.dailyBreadService.getForUser(user.sub, id));
  }

  @Patch(":id/open")
  @ApiOperation({ summary: "Mark a Daily Bread gift as opened", description: "Marks the gift and its related Daily Bread notification as read, then returns the refreshed gift and unread counts." })
  async open(@CurrentUser() user: { sub: string }, @Param("id") id: string) {
    return success("Daily Bread gift opened successfully", await this.dailyBreadService.openForUser(user.sub, id));
  }

  @Post(":id/confirm-residence")
  @ApiOperation({ summary: "Confirm the saved residence for a grocery gift", description: "Copies the current residence into the grocery gift as a delivery-address snapshot." })
  async confirmResidence(@CurrentUser() user: { sub: string }, @Param("id") id: string) {
    return success("Grocery delivery residence confirmed successfully", await this.dailyBreadService.confirmResidence(user.sub, id));
  }
}
