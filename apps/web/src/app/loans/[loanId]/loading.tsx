/**
 * Streaming skeleton for /loans/[loanId] — single loan detail page.
 */

import { Skeleton } from '@/components/ui/skeleton';
import { Card, CardContent, CardHeader } from '@/components/ui/card';
import { surfacePremium } from '@/lib/chrome';

export default function LoanDetailLoading() {
  return (
    <div className="mx-auto max-w-3xl space-y-6 pb-20">
      <div className="reveal-section reveal-d-1 space-y-3">
        <Skeleton className="h-3 w-24" />
        <Skeleton className="h-10 w-56" />
        <Skeleton className="h-3 w-72" />
      </div>
      <Card className={`reveal-section reveal-d-2 ${surfacePremium}`}>
        <CardHeader className="pb-4">
          <Skeleton className="h-5 w-40" />
        </CardHeader>
        <CardContent className="grid grid-cols-2 gap-6 px-6 pb-6 pt-0">
          {Array.from({ length: 6 }).map((_, i) => (
            <div key={i} className="space-y-2">
              <Skeleton className="h-3 w-24" />
              <Skeleton className="h-5 w-32" />
            </div>
          ))}
        </CardContent>
      </Card>
      <Card className={`reveal-section reveal-d-3 ${surfacePremium}`}>
        <CardHeader className="pb-4">
          <Skeleton className="h-5 w-32" />
        </CardHeader>
        <CardContent className="space-y-3 px-6 pb-6 pt-0">
          <Skeleton className="h-4 w-full" />
          <Skeleton className="h-4 w-5/6" />
          <Skeleton className="h-11 w-full max-w-xs rounded-full" />
        </CardContent>
      </Card>
    </div>
  );
}
