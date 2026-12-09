export interface NgnQuote {
  userId: string;
  bankCode: string;
  bankName: string;
  accountNumber: string;
  accountName: string;
  nameEnquiryReference?: string;
  amount: number;
  fee: number;
  totalDebit: number;
  feeEntitlementId?: string;
  feeWaived?: boolean;
  cashBreadEligible?: boolean;
  cashBreadReason?: string | null;
  cashBreadBalance?: number;
  currency: "NGN";
  narration?: string;
  expiresAt: string;
}

export interface FxQuote {
  userId: string;
  payoutCurrency: "USD" | "CNY";
  payoutAmount: number;
  purpose: string;
  recipientName: string;
  recipientCountry: string;
  paymentReference: string;
  beneficiary: Record<string, unknown>;
  fxRate: number;
  providerFee: number;
  tfFee: number;
  totalNgnDebit: number;
  feeEntitlementId?: string;
  feeWaived?: boolean;
  cashBreadEligible?: boolean;
  cashBreadReason?: string | null;
  cashBreadBalance?: number;
  estimatedSettlementTime: string;
  expiresAt: string;
}

export interface InternalTransferQuote {
  userId: string;
  receiverUserId: string;
  receiverPhoneNumber: string;
  receiverName: string;
  receiverProfileImageUrl?: string | null;
  amount: number;
  fee: 0;
  totalDebit: number;
  currency: "NGN";
  narration?: string;
  expiresAt: string;
}
