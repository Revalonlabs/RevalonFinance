'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { usePrivy } from '@privy-io/react-auth';
import { Profile } from '@revalon/sdk';
import { getClient } from '@/lib/api';
import { useHasUsableAccessToken } from '@/hooks/usePrivyAccessToken';

export const USER_PROFILE_QUERY_KEY = ['user-profile'] as const;

export function useUserProfile() {
  const { authenticated, ready } = usePrivy();
  const hasToken = useHasUsableAccessToken();
  return useQuery({
    queryKey: USER_PROFILE_QUERY_KEY,
    enabled: ready && authenticated && hasToken,
    queryFn: () => Profile.getProfile(getClient()),
    staleTime: 60_000,
  });
}

export function useUpdateUserProfile() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (displayName: string) => Profile.putProfile(getClient(), { displayName }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: USER_PROFILE_QUERY_KEY });
    },
  });
}
