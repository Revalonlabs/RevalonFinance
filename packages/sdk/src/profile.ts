import type { RevalonClient } from './client';

export type UserProfileResponse = {
  displayName: string | null;
};

export async function getProfile(client: RevalonClient): Promise<UserProfileResponse> {
  return client.get<UserProfileResponse>('/api/v1/me/profile');
}

export async function putProfile(
  client: RevalonClient,
  body: { displayName: string },
): Promise<UserProfileResponse> {
  return client.put<UserProfileResponse>('/api/v1/me/profile', body);
}
