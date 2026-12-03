/**
 * Tiny persisted-state hook on top of AsyncStorage (works offline).
 * Every component using the same key stays in sync, so a change made on one
 * screen shows up immediately on the screens beneath it in the stack.
 */
import AsyncStorage from '@react-native-async-storage/async-storage';
import { useCallback, useState, useSyncExternalStore } from 'react';

type Listener = () => void;
const listeners = new Map<string, Set<Listener>>();
const cache = new Map<string, unknown>();
const loading = new Set<string>();

function emit(key: string, value: unknown) {
  cache.set(key, value);
  listeners.get(key)?.forEach((l) => l());
}

/** Read a key from storage once, however many components ask for it. */
function load(key: string, fallback: unknown) {
  if (cache.has(key) || loading.has(key)) return;
  loading.add(key);
  AsyncStorage.getItem(key)
    .then((raw) => {
      // A write that happened while loading wins over the stored value.
      if (!cache.has(key)) emit(key, raw != null ? JSON.parse(raw) : fallback);
    })
    .catch(() => {
      if (!cache.has(key)) emit(key, fallback);
    })
    .finally(() => loading.delete(key));
}

/**
 * Subscribes through useSyncExternalStore, so a component that mounts while the
 * value is still loading always sees it arrive (a plain effect subscription can
 * miss a load that lands between render and effect, leaving the default stuck).
 */
export function useStoredState<T>(key: string, initial: T) {
  // `initial` is only a fallback for first load; keep the first one so snapshots stay stable.
  const [fallback] = useState(initial);
  const subscribe = useCallback(
    (onChange: Listener) => {
      if (!listeners.has(key)) listeners.set(key, new Set());
      const set = listeners.get(key)!;
      set.add(onChange);
      load(key, fallback);
      return () => {
        set.delete(onChange);
      };
    },
    [key, fallback],
  );
  const value = useSyncExternalStore(subscribe, () => (cache.has(key) ? (cache.get(key) as T) : fallback));
  const ready = useSyncExternalStore(subscribe, () => cache.has(key));

  const update = useCallback(
    (next: T | ((prev: T) => T)) => {
      const prev = (cache.has(key) ? cache.get(key) : fallback) as T;
      const resolved = typeof next === 'function' ? (next as (p: T) => T)(prev) : next;
      emit(key, resolved);
      AsyncStorage.setItem(key, JSON.stringify(resolved)).catch(() => {});
    },
    [key, fallback],
  );

  return [value, update, ready] as const;
}

/** Test helper: forget cached values so each test starts from storage. */
export function resetStoredStateCache() {
  cache.clear();
  listeners.clear();
  loading.clear();
}

export const uid = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;
