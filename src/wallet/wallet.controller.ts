import { Body, Controller, Get, Post, Query, UseGuards } from "@nestjs/common";
import { ApiBearerAuth, ApiOperation, ApiTags } from "@nestjs/swagger";
import { JwtAuthGuard } from "../auth/guards/jwt-auth.guard";
import { success } from "../common/api-response";
import { CurrentUser } from "../common/decorators/current-user.decorator";
import { CreateDvaDto } from "./dto/create-dva.dto";
import { WalletService } from "./wallet.service";
import { CashBreadService } from "./cash-bread.service";
import { CashBreadQueryDto } from "./dto/cash-bread-query.dto";

@ApiTags("Wallet")
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller("wallet")
export class WalletController {
  constructor(private readonly walletService: WalletService, private readonly cashBreadService: CashBreadService) {}

  @Post("dva/create")
  async createDva(@CurrentUser() user: { sub: string }, @Body() dto: CreateDvaDto) {
    const data = await this.walletService.createDva(user.sub, dto.preferredBank || "auto");
    return success("Dedicated virtual account created successfully", data);
  }

  @Post("add-money/clicked")
  async markAddMoneyClicked(@CurrentUser() user: { sub: string }) {
    const data = await this.walletService.markAddMoneyClicked(user.sub);
    return success("Add Money prompt dismissed successfully", data);
  }

  @Get("dva")
  async getDva(@CurrentUser() user: { sub: string }) {
    const data = await this.walletService.getDva(user.sub);
    return success("Dedicated virtual account fetched successfully", data);
  }

  @Get("balance")
  async balance(@CurrentUser() user: { sub: string }) {
    const data = await this.walletService.getBalance(user.sub);
    return success("Wallet balance fetched successfully", data);
  }

  @Get("summary")
  async summary(@CurrentUser() user: { sub: string }) {
    const data = await this.walletService.getSummary(user.sub);
    return success("Wallet summary fetched successfully", data);
  }

  @Get("cash-bread")
  @ApiOperation({ summary: "Get the authenticated user's Cash Bread wallet" })
  async cashBread(@CurrentUser() user: { sub: string }) {
    return success("Cash Bread wallet fetched successfully", await this.cashBreadService.getBalance(user.sub));
  }

  @Get("cash-bread/ledger")
  @ApiOperation({ summary: "Get the authenticated user's Cash Bread ledger" })
  async cashBreadLedger(@CurrentUser() user: { sub: string }, @Query() query: CashBreadQueryDto) {
    return success("Cash Bread ledger fetched successfully", await this.cashBreadService.getLedger(user.sub, query.take ?? 50, query.skip ?? 0));
  }
}
