export interface HistoryStack<T> {
  readonly current: T;
  readonly canUndo: boolean;
  readonly canRedo: boolean;
  push(snapshot: T): void;
  undo(): T;
  redo(): T;
}

function cloneSnapshot<T>(value: T): T {
  return structuredClone(value);
}

/**
 * Immutable snapshot undo/redo stack with bounded history capacity.
 * Deeply clones entries on write and read so callers cannot mutate history state.
 */
export function createHistoryStack<T>(initial: T, maxEntries = 40): HistoryStack<T> {
  const limit = Number.isFinite(maxEntries) ? Math.max(1, Math.floor(maxEntries)) : 40;
  const entries: T[] = [cloneSnapshot(initial)];
  let index = 0;

  return {
    get current(): T {
      return cloneSnapshot(entries[index]);
    },
    get canUndo(): boolean {
      return index > 0;
    },
    get canRedo(): boolean {
      return index < entries.length - 1;
    },
    push(snapshot: T): void {
      if (index < entries.length - 1) {
        entries.length = index + 1;
      }
      entries.push(cloneSnapshot(snapshot));
      if (entries.length > limit) {
        const overflow = entries.length - limit;
        entries.splice(0, overflow);
      }
      index = entries.length - 1;
    },
    undo(): T {
      if (index > 0) {
        index -= 1;
      }
      return cloneSnapshot(entries[index]);
    },
    redo(): T {
      if (index < entries.length - 1) {
        index += 1;
      }
      return cloneSnapshot(entries[index]);
    },
  };
}
