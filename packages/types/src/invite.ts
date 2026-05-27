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

export interface CreateInviteRequest {
  email: string;
  invitedBy?: string;
  allowedAddress?: string;
  inviteCode?: string;
}
