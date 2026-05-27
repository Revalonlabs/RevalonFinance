import type {
  CreateInviteRequest,
  InviteRecord,
  RedeemInviteRequest,
  RedeemInviteResponse,
} from '@revalon/types';
import type { RevalonClient } from './client';

export function redeemInvite(client: RevalonClient, body: RedeemInviteRequest) {
  return client.post<RedeemInviteResponse>('/api/v1/invites/redeem', body);
}

export function verifyBetaToken(client: RevalonClient, token: string) {
  return client.post<{ wallet: string; exp: number }>('/api/v1/invites/verify', { token });
}

export function createInvite(client: RevalonClient, body: CreateInviteRequest) {
  return client.post<InviteRecord>('/api/v1/admin/invites', body);
}

export function listInvites(client: RevalonClient) {
  return client.get<{ invites: InviteRecord[] }>('/api/v1/admin/invites');
}
