export interface RequestQueue {
  run<T>(task: () => Promise<T>): Promise<T>;
}

export function createRequestQueue(getGapMs: () => number): RequestQueue {
  let tail: Promise<void> = Promise.resolve();
  let lastStartAt: number | null = null;

  return {
    run<T>(task: () => Promise<T>): Promise<T> {
      const execute = async (): Promise<T> => {
        if (lastStartAt !== null) {
          const gap = Math.max(0, getGapMs());
          const wait = lastStartAt + gap - Date.now();
          if (wait > 0) {
            await new Promise<void>((resolve) => setTimeout(resolve, wait));
          }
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
