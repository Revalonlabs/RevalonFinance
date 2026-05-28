'use client';

import { useEffect, useState } from 'react';
import { usePrivy } from '@privy-io/react-auth';
import { useWalletAddress } from '@/hooks/useWallet';
import { useThemePreference } from '@/hooks/useThemePreference';
import { useUserProfile, useUpdateUserProfile } from '@/hooks/useUserProfile';
import { getPrivyWeb2DisplayHint } from '@/lib/privy-web2-display';
import { timeOfDayGreeting } from '@/lib/time-greeting';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Toggle } from '@/components/ui/toggle';
import { Label } from '@/components/ui/label';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Bell, Palette, Shield, UserRound, Wallet } from 'lucide-react';

const NAV: { id: string; label: string }[] = [
  { id: 'profile', label: 'Profile' },
  { id: 'wallet', label: 'Wallet & identity' },
  { id: 'integrations', label: 'Integrations' },
  { id: 'zerodev', label: 'ZeroDev / smart wallet' },
  { id: 'notifications', label: 'Notifications' },
  { id: 'display', label: 'Display' },
  { id: 'risk', label: 'Risk preferences' },
  { id: 'security', label: 'Security' },
];

export default function SettingsPage() {
  const wallet = useWalletAddress();
  const { theme, setTheme } = useThemePreference();
  const { user, authenticated } = usePrivy();
  const profile = useUserProfile();
  const updateProfile = useUpdateUserProfile();
  const [tab, setTab] = useState('profile');
  const [draftName, setDraftName] = useState('');

  useEffect(() => {
    const fromApi = profile.data?.displayName?.trim() ?? '';
    queueMicrotask(() => {
      setDraftName(fromApi);
    });
  }, [profile.data?.displayName]);

  useEffect(() => {
    const raw = window.location.hash.replace(/^#/, '');
    queueMicrotask(() => {
      if (raw && NAV.some((n) => n.id === raw)) setTab(raw);
    });
  }, []);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    window.history.replaceState(null, '', tab ? `#${tab}` : '');
  }, [tab]);

  const web2Hint = user ? getPrivyWeb2DisplayHint(user) : null;
  const previewGreeting =
    draftName.trim() || web2Hint || (wallet ? `${wallet.slice(0, 6)}…` : 'trader');

  const dirty = draftName.trim() !== (profile.data?.displayName?.trim() ?? '');
  const saveDisabled = !authenticated || updateProfile.isPending || !dirty || !draftName.trim();

  return (
    <Tabs value={tab} onValueChange={setTab} className="space-y-5">
      <header className="space-y-1.5">
        <h1 className="text-2xl font-semibold tracking-tight text-[var(--text)] sm:text-3xl">
          Settings
        </h1>
        <p className="text-sm text-[var(--text-muted)]">
          Profile, wallet, integrations, and preferences.
        </p>
      </header>

      <div className="grid gap-4 lg:grid-cols-[220px_1fr]">
        {/* Tab nav — horizontal scroll strip on mobile, vertical sidebar on desktop. */}
        <TabsList className="-mx-1 flex h-auto w-[calc(100%+0.5rem)] items-stretch gap-1 overflow-x-auto rounded-xl bg-[var(--surface)] p-1 lg:mx-0 lg:w-full lg:flex-col lg:overflow-visible [&::-webkit-scrollbar]:hidden">
          {NAV.map((item) => (
            <TabsTrigger
              key={item.id}
              value={item.id}
              className="shrink-0 justify-center whitespace-nowrap rounded-lg px-3 py-2 text-sm font-normal lg:w-full lg:justify-start"
            >
              {item.label}
            </TabsTrigger>
          ))}
        </TabsList>

        <div className="space-y-4">
          <TabsContent value="profile" className="mt-0 outline-none">
            <Card>
              <CardHeader>
                <CardTitle className="text-xl inline-flex gap-2 items-center">
                  <UserRound className="h-4 w-4" />
                  Profile
                </CardTitle>
              </CardHeader>
              <CardContent className="space-y-4">
                <p className="text-sm text-[var(--text-muted)]">
                  Choose how Revalon greets you in the dashboard and header. Saved here and keyed to
                  your Revalon account (Privy user id); your wallet address stays separate.
                </p>
                {!authenticated ? (
                  <p className="text-sm text-[var(--text-muted)]">
                    Sign in to load and save your display name.
                  </p>
                ) : null}
                <div className="grid md:grid-cols-2 gap-3">
                  <div>
                    <Label
                      htmlFor="settings-display-name"
                      className="eyebrow mb-1 block text-[var(--text-muted)]"
                    >
                      Display name
                    </Label>
                    <Input
                      id="settings-display-name"
                      value={draftName}
                      onChange={(e) => setDraftName(e.target.value)}
                      placeholder="e.g. Alex"
                      maxLength={64}
                      className="font-medium tracking-tight"
                      disabled={!authenticated || (authenticated && profile.isPending)}
                      autoComplete="nickname"
                    />
                  </div>
                  <div>
                    <Label className="eyebrow mb-1 block text-[var(--text-muted)]">Preview</Label>
                    <p className="rounded-xl border border-[var(--line)] bg-[var(--surface)] px-3 py-2.5 text-sm text-[var(--text)]">
                      {timeOfDayGreeting()},{' '}
                      <span className="font-semibold">{previewGreeting}</span>
                    </p>
                  </div>
                </div>
                {web2Hint ? (
                  <p className="text-xs text-[var(--text-faint)]">
                    Signed in with a social or email account? Until you save a name here, we may
                    show “{web2Hint}” from your login provider.
                  </p>
                ) : null}
                <div className="flex flex-wrap items-center gap-2">
                  <Button
                    type="button"
                    disabled={saveDisabled}
                    onClick={() => void updateProfile.mutateAsync(draftName.trim())}
                  >
                    {updateProfile.isPending ? 'Saving…' : 'Save display name'}
                  </Button>
                  {profile.isError ? (
                    <span className="text-xs text-[var(--text-muted)]">
                      Could not load profile. Check connection and try again.
                    </span>
                  ) : null}
                  {updateProfile.isError ? (
                    <span className="text-xs text-[var(--text-muted)]">
                      Save failed — try again.
                    </span>
                  ) : null}
                </div>
              </CardContent>
            </Card>
          </TabsContent>

          <TabsContent value="wallet" className="mt-0 outline-none">
            <Card>
              <CardHeader>
                <CardTitle className="text-xl inline-flex gap-2 items-center">
                  <Wallet className="h-4 w-4" />
                  Wallet & identity
                </CardTitle>
              </CardHeader>
              <CardContent className="grid md:grid-cols-2 gap-3">
                <div>
                  <Label className="eyebrow mb-1 block text-[var(--text-muted)]">
                    Connected address
                  </Label>
                  <Input value={wallet ?? 'Not connected'} readOnly className="mono" />
                </div>
                <div>
                  <Label className="eyebrow mb-1 block text-[var(--text-muted)]">Notes</Label>
                  <p className="rounded-xl border border-[var(--line)] bg-[var(--surface)] px-3 py-2.5 text-xs leading-relaxed text-[var(--text-muted)]">
                    On-chain identity is your wallet. Use Profile for how we address you in the
                    product.
                  </p>
                </div>
                <div>
                  <Label className="eyebrow mb-1 block text-[var(--text-muted)]">
                    ZeroDev smart account
                  </Label>
                  <Input value="Not configured" readOnly className="mono" />
                </div>
                <div className="self-end">
                  <Button variant="secondary" className="w-full">
                    Connect ZeroDev
                  </Button>
                </div>
              </CardContent>
            </Card>
          </TabsContent>

          <TabsContent value="integrations" className="mt-0 outline-none">
            <Card>
              <CardHeader>
                <CardTitle className="text-xl">Integrations</CardTitle>
              </CardHeader>
              <CardContent>
                <p className="text-sm text-[var(--text-muted)]">Coming soon.</p>
              </CardContent>
            </Card>
          </TabsContent>

          <TabsContent value="zerodev" className="mt-0 outline-none">
            <Card>
              <CardHeader>
                <CardTitle className="text-xl inline-flex gap-2 items-center">
                  <Wallet className="h-4 w-4" />
                  ZeroDev / smart wallet
                </CardTitle>
              </CardHeader>
              <CardContent className="space-y-3">
                <Badge variant="info" className="w-fit">
                  Cross-chain
                </Badge>
                <p className="text-sm text-[var(--text-muted)]">
                  Receive assets from ETH, Base, Arbitrum, Optimism, and route to Polygon lending
                  position.
                </p>
                <div className="grid md:grid-cols-2 gap-3">
                  <div>
                    <Label className="eyebrow mb-1 block text-[var(--text-muted)]">
                      Smart account address
                    </Label>
                    <Input value="Not deployed" readOnly className="mono" />
                  </div>
                  <div>
                    <Label className="eyebrow mb-1 block text-[var(--text-muted)]">
                      Supported chains
                    </Label>
                    <Input value="ETH · Base · Arb · OP · Polygon" readOnly className="mono" />
                  </div>
                </div>
                <div className="flex flex-wrap gap-2">
                  <Button>Deploy smart account</Button>
                  <Button variant="ghost">
                    <Bell className="h-4 w-4 mr-1" />
                    Notify me when ready
                  </Button>
                  <Button variant="ghost">
                    <Shield className="h-4 w-4 mr-1" />
                    Security docs
                  </Button>
                </div>
              </CardContent>
            </Card>
          </TabsContent>

          <TabsContent value="notifications" className="mt-0 outline-none">
            <Card>
              <CardHeader>
                <CardTitle className="text-xl">Notifications</CardTitle>
              </CardHeader>
              <CardContent>
                <p className="text-sm text-[var(--text-muted)]">Coming soon.</p>
              </CardContent>
            </Card>
          </TabsContent>

          <TabsContent value="display" className="mt-0 outline-none">
            <Card>
              <CardHeader>
                <CardTitle className="text-xl inline-flex gap-2 items-center">
                  <Palette className="h-4 w-4" />
                  Display
                </CardTitle>
              </CardHeader>
              <CardContent className="space-y-3">
                <p className="text-sm text-[var(--text-muted)]">
                  Theme is controlled at settings level only, and applies to desktop + mobile.
                </p>
                <div className="inline-flex rounded-lg border border-[var(--line)] overflow-hidden">
                  <Toggle
                    pressed={theme === 'dark'}
                    onClick={() => setTheme('dark')}
                    variant="outline"
                    className="rounded-none border-0 px-4 mono"
                  >
                    Dark
                  </Toggle>
                  <Toggle
                    pressed={theme === 'light'}
                    onClick={() => setTheme('light')}
                    variant="outline"
                    className="rounded-none border-0 border-l border-[var(--line)] px-4 mono"
                  >
                    Light
                  </Toggle>
                </div>
              </CardContent>
            </Card>
          </TabsContent>

          <TabsContent value="risk" className="mt-0 outline-none">
            <Card>
              <CardHeader>
                <CardTitle className="text-xl">Risk preferences</CardTitle>
              </CardHeader>
              <CardContent>
                <p className="text-sm text-[var(--text-muted)]">Coming soon.</p>
              </CardContent>
            </Card>
          </TabsContent>

          <TabsContent value="security" className="mt-0 outline-none">
            <Card>
              <CardHeader>
                <CardTitle className="text-xl">Security</CardTitle>
              </CardHeader>
              <CardContent>
                <p className="text-sm text-[var(--text-muted)]">Coming soon.</p>
              </CardContent>
            </Card>
          </TabsContent>
        </div>
      </div>
    </Tabs>
  );
}
