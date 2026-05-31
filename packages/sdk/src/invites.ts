import type {
  CreateBulkInviteRequest,
  CreateInviteRequest,
  InviteListResponse,
  InviteRecord,
  RedeemInviteRequest,
  RedeemInviteResponse,
  RestoreBetaAccessRequest,
} from '@revalon/types';
import type { RevalonClient } from './client';

export function redeemInvite(client: RevalonClient, body: RedeemInviteRequest) {
  return client.post<RedeemInviteResponse>('/api/v1/invites/redeem', body);
}

export function verifyBetaToken(client: RevalonClient, token: string) {
  return client.post<{ wallet: string; exp: number }>('/api/v1/invites/verify', { token });
}

export function restoreBetaAccess(client: RevalonClient, body: RestoreBetaAccessRequest) {
  return client.post<RedeemInviteResponse>('/api/v1/invites/restore', body);
}

export function createInvite(client: RevalonClient, body: CreateInviteRequest) {
  return client.post<InviteRecord>('/api/v1/admin/invites', body);
}

export function createInvitesBulk(client: RevalonClient, body: CreateBulkInviteRequest) {
  return client.post<{ invites: InviteRecord[] }>('/api/v1/admin/invites/bulk', body);
}

export function resendInvite(client: RevalonClient, code: string, email: string) {
  return client.post<{ ok: boolean }>(`/api/v1/admin/invites/${encodeURIComponent(code)}/resend`, {
    email,
  });
}

export function listInvites(client: RevalonClient) {
  return client.get<InviteListResponse>('/api/v1/admin/invites');
}
