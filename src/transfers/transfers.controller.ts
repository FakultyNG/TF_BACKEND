import { Body, Controller, Get, Post, UseGuards } from "@nestjs/common";
import { ApiBearerAuth, ApiOkResponse, ApiOperation, ApiTags } from "@nestjs/swagger";
import { JwtAuthGuard } from "../auth/guards/jwt-auth.guard";
import { success } from "../common/api-response";
import { CurrentUser } from "../common/decorators/current-user.decorator";
import { ConfirmTransferDto } from "./dto/confirm-transfer.dto";
import { FxTransferQuoteDto } from "./dto/fx-transfer-quote.dto";
import { NgnTransferQuoteDto } from "./dto/ngn-transfer-quote.dto";
import { ResolveAccountDto } from "./dto/resolve-account.dto";
import { SuggestNgnBanksDto } from "./dto/suggest-ngn-banks.dto";
import { MatchContactsDto } from "./dto/match-contacts.dto";
import { InternalTransferQuoteDto } from "./dto/internal-transfer-quote.dto";
import { TransfersService } from "./transfers.service";

@ApiTags("Transfers")
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller("transfers")
export class TransfersController {
  constructor(private readonly transfersService: TransfersService) {}

  @Get("ngn/banks")
  async banks() {
    const data = await this.transfersService.getBanks();
    return success("Banks fetched successfully", data);
  }

  @Post("ngn/resolve-account")
  async resolve(@CurrentUser() user: { sub: string }, @Body() dto: ResolveAccountDto) {
    const data = await this.transfersService.resolveAccount(dto.bankCode, dto.accountNumber, user.sub);
    return success("Account resolved successfully", data);
  }

  @Post("ngn/suggest-banks")
  @ApiOperation({
    summary: "Suggest NGN banks by account number",
    description: "Returns up to 5 possible NGN bank/account matches sorted by highest confidence first."
  })
  @ApiOkResponse({
    description: "Bank suggestions fetched successfully",
    schema: {
      example: {
        success: true,
        message: "Bank suggestions fetched successfully",
        data: {
          accountNumber: "0123456789",
          suggestions: [
            {
              accountName: "JOHN DOE",
              accountNumber: "0123456789",
              bankCode: "044",
              bankName: "Access Bank",
              confidence: 95
            },
            {
              accountName: "JOHN DOE",
              accountNumber: "0123456789",
              bankCode: "058",
              bankName: "GTBank",
              confidence: 88
            },
            {
              accountName: "JOHN DOE",
              accountNumber: "0123456789",
              bankCode: "035",
              bankName: "Wema Bank",
              confidence: 80
            }
          ]
        }
      }
    }
  })
  async suggestBanks(@Body() dto: SuggestNgnBanksDto) {
    const data = await this.transfersService.suggestBanksByAccountNumber(dto.accountNumber);
    return success("Bank suggestions fetched successfully", data);
  }

  @Post("contacts/match")
  @ApiOperation({ summary: "Match device phone numbers to active Transfa recipients" })
  async matchContacts(@CurrentUser() user: { sub: string }, @Body() dto: MatchContactsDto) {
    const data = await this.transfersService.matchContacts(user.sub, dto.phoneNumbers);
    return success("Transfa contacts matched successfully", data);
  }

  @Post("internal/quote")
  @ApiTags("CashDrop", "Transfers")
  @ApiOperation({
    summary: "Generate a fee-free Transfer-to-Transfer quote",
    description: "Resolves an active Transfer recipient by phone number and prepares a main-wallet-to-main-wallet quote. CashDrop flows should use the phone number returned by /cash-drop/resolve."
  })
  async internalQuote(@CurrentUser() user: { sub: string }, @Body() dto: InternalTransferQuoteDto) {
    const data = await this.transfersService.quoteInternal(user.sub, dto);
    return success("Transfer-to-Transfer quote generated successfully", data);
  }

  @Post("internal/confirm")
  @ApiTags("CashDrop", "Transfers")
  @ApiOperation({
    summary: "Confirm a fee-free Transfer-to-Transfer payment",
    description: "Atomically debits the sender's main wallet and credits the recipient's main wallet. No DVA, provider, or transfer fee is used."
  })
  async internalConfirm(@CurrentUser() user: { sub: string }, @Body() dto: ConfirmTransferDto) {
    const data = await this.transfersService.confirmInternal(user.sub, dto.quoteId, dto.passcode, dto.narration, dto.biometricDeviceId);
    return success("Transfer-to-Transfer payment completed successfully", data);
  }

  @Post("ngn/quote")
  @ApiOperation({ summary: "Generate an NGN transfer quote", description: "The response includes fee-waiver status and automatic Cash Bread fallback information. The mobile app does not need to show Cash Bread as a payment option." })
  async ngnQuote(@CurrentUser() user: { sub: string }, @Body() dto: NgnTransferQuoteDto) {
    const data = await this.transfersService.quoteNgn(user.sub, dto);
    return success("Transfer quote generated successfully", data);
  }

  @Post("ngn/confirm")
  @ApiOperation({ summary: "Confirm an NGN transfer", description: "Funding is selected automatically by the backend. The deprecated paymentSource field is ignored." })
  async ngnConfirm(@CurrentUser() user: { sub: string }, @Body() dto: ConfirmTransferDto) {
    const data = await this.transfersService.confirmNgn(user.sub, dto.quoteId, dto.passcode, dto.narration, dto.biometricDeviceId, dto.paymentSource);
    return success("Transfer submitted successfully", data);
  }

  @Post("usd/quote")
  @ApiOperation({ summary: "Generate a USD transfer quote", description: "The response includes fee-waiver status and Cash Bread eligibility." })
  async usdQuote(@CurrentUser() user: { sub: string }, @Body() dto: FxTransferQuoteDto) {
    const data = await this.transfersService.quoteFx(user.sub, "USD", dto);
    return success("USD transfer quote generated successfully", data);
  }

  @Post("usd/confirm")
  @ApiOperation({ summary: "Confirm a USD transfer" })
  async usdConfirm(@CurrentUser() user: { sub: string }, @Body() dto: ConfirmTransferDto) {
    const data = await this.transfersService.confirmFx(user.sub, "USD", dto.quoteId, dto.passcode, dto.purpose, dto.biometricDeviceId, dto.paymentSource);
    return success("USD transfer submitted successfully", data);
  }

  @Post("cny/quote")
  @ApiOperation({ summary: "Generate a CNY transfer quote", description: "The response includes fee-waiver status and Cash Bread eligibility." })
  async cnyQuote(@CurrentUser() user: { sub: string }, @Body() dto: FxTransferQuoteDto) {
    const data = await this.transfersService.quoteFx(user.sub, "CNY", dto);
    return success("CNY transfer quote generated successfully", data);
  }

  @Post("cny/confirm")
  @ApiOperation({ summary: "Confirm a CNY transfer" })
  async cnyConfirm(@CurrentUser() user: { sub: string }, @Body() dto: ConfirmTransferDto) {
    const data = await this.transfersService.confirmFx(user.sub, "CNY", dto.quoteId, dto.passcode, dto.purpose, dto.biometricDeviceId, dto.paymentSource);
    return success("CNY transfer submitted successfully", data);
  }
}
