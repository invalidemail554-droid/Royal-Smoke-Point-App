import { useEffect, useRef } from 'react';

type BackEntry = {
  id: number;
  handler: () => void;
};

let nextId = 1;
const stack: BackEntry[] = [];

/**
 * Registers a LIFO back-button handler while `active` is true.
 * When Android back button or gesture fires, the most recently opened
 * modal / nested screen handles it first.
 */
export function useBackHandler(active: boolean, handler: () => void): void {
  const handlerRef = useRef(handler);
  handlerRef.current = handler;

  useEffect(() => {
    if (!active) return;
    const entry: BackEntry = {
      id: nextId++,
      handler: () => handlerRef.current(),
    };
    stack.push(entry);
    return () => {
      const idx = stack.findIndex((e) => e.id === entry.id);
      if (idx !== -1) stack.splice(idx, 1);
    };
  }, [active]);
}

/** Runs the topmost registered back handler, if any. */
export function runTopBackHandler(): boolean {
  if (stack.length === 0) return false;
  const top = stack[stack.length - 1];
  top.handler();
  return true;
}
