export interface RequestQueue {
  run<T>(task: () => Promise<T>): Promise<T>;
  pauseUntil(timestampMs: number): void;
}

export function createRequestQueue(getGapMs: () => number): RequestQueue {
  let tail: Promise<void> = Promise.resolve();
  let lastStartAt: number | null = null;
  let pausedUntil = 0;

  return {
    pauseUntil(timestampMs: number): void {
      if (Number.isFinite(timestampMs) && timestampMs > pausedUntil) {
        pausedUntil = timestampMs;
      }
    },
    run<T>(task: () => Promise<T>): Promise<T> {
      const execute = async (): Promise<T> => {
        while (true) {
          const gap = Math.max(0, getGapMs());
          const gapUntil = lastStartAt !== null ? lastStartAt + gap : 0;
          const earliest = Math.max(gapUntil, pausedUntil);
          const wait = earliest - Date.now();
          if (wait <= 0) break;
          await new Promise<void>((resolve) => setTimeout(resolve, wait));
        }
        lastStartAt = Date.now();
        return await task();
      };

      const result = tail.then(execute, execute);
      tail = result.then(
        () => undefined,
        () => undefined,
      );
      return result;
    },
  };
}
