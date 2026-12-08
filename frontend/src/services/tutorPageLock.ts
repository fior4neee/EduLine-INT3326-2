import { useSyncExternalStore } from "react";

// Pages where the AI tutor is switched off (an assignment page), so the floating
// widget can say why. The server enforces the real rules (docs/ai-tutor.md):
// this only keeps the tutor out of sight where students do graded work.

export type TutorPageLock = { kind: "assignment"; title: string } | null;

let current: TutorPageLock = null;
const listeners = new Set<() => void>();

export function setTutorPageLock(lock: TutorPageLock) {
  current = lock;
  listeners.forEach((l) => l());
}

export function useTutorPageLock(): TutorPageLock {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => current,
  );
}
