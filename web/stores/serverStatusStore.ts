/**
 * Whether the API is slow to answer, which almost always means it is starting
 * up: the server sleeps after a quiet spell and takes up to a minute or two to
 * wake. lib/api.ts reports slow requests here; ServerWakeNotice shows a note.
 */

import { create } from 'zustand';

interface ServerStatusState {
  /** Requests waiting on the server longer than expected */
  slowRequests: number;
  beginSlow: () => void;
  endSlow: () => void;
}

export const useServerStatus = create<ServerStatusState>((set) => ({
  slowRequests: 0,
  beginSlow: () => set((s) => ({ slowRequests: s.slowRequests + 1 })),
  endSlow: () => set((s) => ({ slowRequests: Math.max(0, s.slowRequests - 1) })),
}));
