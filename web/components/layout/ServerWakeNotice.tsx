'use client';

import { Loader2 } from 'lucide-react';
import { useServerStatus } from '@/stores/serverStatusStore';

/** Shown while a request waits on the server, which usually means it is starting up */
export function ServerWakeNotice() {
  const waiting = useServerStatus((s) => s.slowRequests > 0);
  if (!waiting) return null;
  return (
    <div role="status" className="border-b border-amber-200 bg-amber-50">
      <div className="container mx-auto flex items-center gap-2 px-4 py-2 text-sm text-amber-800">
        <Loader2 className="h-4 w-4 shrink-0 animate-spin" aria-hidden />
        <span>
          <span className="font-medium">Starting the server…</span> It sleeps after a quiet spell and can take up to a
          minute to wake. The figures will appear when it answers.
        </span>
      </div>
    </div>
  );
}
