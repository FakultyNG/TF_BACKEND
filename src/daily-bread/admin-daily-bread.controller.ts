import { Body, Controller, Get, Param, Post, Query, UseGuards } from "@nestjs/common";
import { ApiBearerAuth, ApiOperation, ApiTags } from "@nestjs/swagger";
import { UserRole } from "@prisma/client";
import { AdminJwtAuthGuard } from "../auth/guards/admin-jwt-auth.guard";
import { AdminPermissionsGuard } from "../auth/guards/admin-permissions.guard";
import { RolesGuard } from "../auth/guards/roles.guard";
import { success } from "../common/api-response";
import { AdminPermissions } from "../common/decorators/admin-permissions.decorator";
import { CurrentUser } from "../common/decorators/current-user.decorator";
import { Roles } from "../common/decorators/roles.decorator";
import { AdminPaginationDto } from "../admin/dto/admin-pagination.dto";
import { CreateGroceryGiftDto } from "./dto/create-grocery-gift.dto";
import { CreateCashGiftDto } from "./dto/create-cash-gift.dto";
import { CreateDataGiftDto } from "./dto/create-data-gift.dto";
import { CreateFeeGiftDto } from "./dto/create-fee-gift.dto";
import { DailyBreadService } from "./daily-bread.service";

@ApiTags("Admin Daily Bread")
@ApiBearerAuth()
@UseGuards(AdminJwtAuthGuard, RolesGuard, AdminPermissionsGuard)
@Roles(UserRole.ADMIN, UserRole.FINANCE, UserRole.SUPER_ADMIN)
@Controller("admin/daily-bread")
export class AdminDailyBreadController {
  constructor(private readonly dailyBreadService: DailyBreadService) {}

  @AdminPermissions("daily_bread.view")
  @Get()
  @ApiOperation({ summary: "List Daily Bread gifts for operations" })
  async list(@Query() query: AdminPaginationDto) {
    return success("Daily Bread gifts fetched successfully", await this.dailyBreadService.listAdmin(query.take ?? 50, query.skip ?? 0));
  }

  @AdminPermissions("daily_bread.view")
  @Get("data-plans")
  @ApiOperation({ summary: "List the demo data plans available for Daily Bread issuance" })
  async dataPlans() {
    return success("Demo data plans fetched successfully", this.dailyBreadService.listDataPlans());
  }

  @AdminPermissions("daily_bread.view")
  @Get(":id")
  @ApiOperation({ summary: "Get one Daily Bread gift for operations" })
  async get(@Param("id") id: string) {
    return success("Daily Bread gift fetched successfully", await this.dailyBreadService.getAdmin(id));
  }

  @AdminPermissions("daily_bread.manage")
  @Post("grocery")
  @ApiOperation({ summary: "Issue a grocery Daily Bread gift", description: "Creates one gift per selected active user, or one gift for every active customer when audience=all_users, and sends a Daily Bread notification." })
  async createGrocery(@CurrentUser() admin: { sub: string }, @Body() dto: CreateGroceryGiftDto) {
    return success("Grocery Daily Bread gifts issued successfully", await this.dailyBreadService.createGroceryGift(admin.sub, dto));
  }

  @AdminPermissions("daily_bread.manage")
  @Post("cash")
  @ApiOperation({ summary: "Issue a Cash Bread gift" })
  async createCash(@CurrentUser() admin: { sub: string }, @Body() dto: CreateCashGiftDto) {
    return success("Cash Bread gifts issued successfully", await this.dailyBreadService.createCashGift(admin.sub, dto));
  }

  @AdminPermissions("daily_bread.manage")
  @Post("data")
  @ApiOperation({ summary: "Issue a demo data Daily Bread gift" })
  async createData(@CurrentUser() admin: { sub: string }, @Body() dto: CreateDataGiftDto) {
    return success("Data Daily Bread gifts issued successfully", await this.dailyBreadService.createDataGift(admin.sub, dto));
  }

  @AdminPermissions("daily_bread.manage")
  @Post("fees")
  @ApiOperation({ summary: "Issue a free-transaction fee gift" })
  async createFees(@CurrentUser() admin: { sub: string }, @Body() dto: CreateFeeGiftDto) {
    return success("Fee Daily Bread gifts issued successfully", await this.dailyBreadService.createFeeGift(admin.sub, dto));
  }

  @AdminPermissions("daily_bread.manage")
  @Post(":id/cancel")
  @ApiOperation({ summary: "Cancel an unfulfilled Daily Bread gift" })
  async cancel(@CurrentUser() admin: { sub: string }, @Param("id") id: string) {
    return success("Daily Bread gift cancelled successfully", await this.dailyBreadService.cancel(admin.sub, id));
  }
}
