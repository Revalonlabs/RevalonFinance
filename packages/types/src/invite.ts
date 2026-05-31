export interface InviteRecord {
  id: string;
  email: string;
  inviteCode: string;
  invitedBy: string;
  allowedAddress?: string;
  used: boolean;
  usedByAddress?: string;
  expiresAt: string;
  createdAt: string;
  /** Set only on the create response when an email was attempted. */
  emailed?: boolean;
  /** Set only on the create response when email delivery failed. */
  emailError?: string;
}

export interface RedeemInviteRequest {
  code: string;
  walletAddress: string;
}

export interface RedeemInviteResponse {
  betaAccessToken: string;
  walletAddress: string;
  onchainTxHash?: string;
}

export interface RestoreBetaAccessRequest {
  walletAddress: string;
}

export interface CreateInviteRequest {
  /** Optional — omit to mint a code-only invite to share by link/DM. */
  email?: string;
  invitedBy?: string;
  allowedAddress?: string;
  inviteCode?: string;
}

export interface CreateBulkInviteRequest {
  count: number;
}

export interface InviteListResponse {
  invites: InviteRecord[];
  /** Whether the backend has Resend configured for email delivery. */
  emailEnabled: boolean;
}
