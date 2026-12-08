import { useCallback, useState } from "react";

// The order of a page's sections, chosen by the user with up/down buttons and
// kept in this browser (localStorage), per user. A display preference only:
// nothing is sent to the server. Unknown ids are dropped and new sections are
// appended, so a saved order keeps working when the page changes.
export function useSectionOrder<Id extends string>(storageKey: string, defaults: readonly Id[]) {
  const read = (): Id[] => {
    try {
      const saved = JSON.parse(localStorage.getItem(storageKey) ?? "null") as unknown;
      if (!Array.isArray(saved)) return [...defaults];
      const known = saved.filter((id): id is Id => defaults.includes(id as Id));
      const unique = [...new Set(known)];
      return [...unique, ...defaults.filter((id) => !unique.includes(id))];
    } catch {
      return [...defaults];
    }
  };
  const [order, setOrder] = useState<Id[]>(read);

  const save = useCallback(
    (next: Id[]) => {
      setOrder(next);
      try {
        localStorage.setItem(storageKey, JSON.stringify(next));
      } catch {
        // Storage full or blocked: the order still applies until the page reloads.
      }
    },
    [storageKey],
  );

  const move = useCallback(
    (id: Id, step: -1 | 1) => {
      const i = order.indexOf(id);
      const j = i + step;
      if (i < 0 || j < 0 || j >= order.length) return;
      const next = [...order];
      [next[i], next[j]] = [next[j], next[i]];
      save(next);
    },
    [order, save],
  );

  const reset = useCallback(() => {
    try {
      localStorage.removeItem(storageKey);
    } catch {
      // ignore
    }
    setOrder([...defaults]);
  }, [storageKey, defaults]);

  const isDefault = order.every((id, i) => id === defaults[i]);
  return { order, move, reset, isDefault };
}
