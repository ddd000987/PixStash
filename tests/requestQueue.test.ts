import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createRequestQueue } from '../src/lib/requestQueue';

describe('createRequestQueue', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-11-26T00:00:00Z'));
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('runs tasks sequentially in FIFO order with at least gap ms between starts', async () => {
    const queue = createRequestQueue(() => 1000);
    const starts: Array<{ id: number; at: number }> = [];
    const t0 = Date.now();

    const p1 = queue.run(async () => {
      starts.push({ id: 1, at: Date.now() - t0 });
      await new Promise((r) => setTimeout(r, 200));
      return 'one';
    });

    const p2 = queue.run(async () => {
      starts.push({ id: 2, at: Date.now() - t0 });
      return 'two';
    });

    const p3 = queue.run(async () => {
      starts.push({ id: 3, at: Date.now() - t0 });
      return 'three';
    });

    await vi.advanceTimersByTimeAsync(0);
    expect(starts).toEqual([{ id: 1, at: 0 }]);

    await vi.advanceTimersByTimeAsync(999);
    expect(starts).toEqual([{ id: 1, at: 0 }]);

    await vi.advanceTimersByTimeAsync(1);
    expect(starts).toEqual([
      { id: 1, at: 0 },
      { id: 2, at: 1000 },
    ]);

    await vi.advanceTimersByTimeAsync(1000);
    expect(starts).toEqual([
      { id: 1, at: 0 },
      { id: 2, at: 1000 },
      { id: 3, at: 2000 },
    ]);

    expect(await Promise.all([p1, p2, p3])).toEqual(['one', 'two', 'three']);
  });

  it('waits for slow tasks to finish before starting the next task', async () => {
    const queue = createRequestQueue(() => 500);
    const events: string[] = [];

    const p1 = queue.run(async () => {
      events.push('start1');
      await new Promise((r) => setTimeout(r, 1200));
      events.push('end1');
    });

    const p2 = queue.run(async () => {
      events.push('start2');
    });

    await vi.advanceTimersByTimeAsync(1199);
    expect(events).toEqual(['start1']);

    await vi.advanceTimersByTimeAsync(1);
    await Promise.all([p1, p2]);
    expect(events).toEqual(['start1', 'end1', 'start2']);
  });

  it('continues processing after a rejected task', async () => {
    const queue = createRequestQueue(() => 500);

    const p1 = queue.run(async () => {
      throw new Error('boom');
    });
    const p2 = queue.run(async () => 'recovered');

    const rejection = expect(p1).rejects.toThrow('boom');
    await vi.advanceTimersByTimeAsync(500);
    await rejection;
    expect(await p2).toBe('recovered');
  });

  it('respects dynamic gap changes', async () => {
    let gap = 1000;
    const queue = createRequestQueue(() => gap);
    const starts: number[] = [];
    const t0 = Date.now();

    const p1 = queue.run(async () => {
      starts.push(Date.now() - t0);
    });
    await vi.advanceTimersByTimeAsync(0);
    await p1;

    gap = 250;
    const p2 = queue.run(async () => {
      starts.push(Date.now() - t0);
    });

    await vi.advanceTimersByTimeAsync(250);
    await p2;
    expect(starts).toEqual([0, 250]);
  });

  it('pauseUntil delays the next task and a shorter pause does not shorten a longer one', async () => {
    const queue = createRequestQueue(() => 100);
    const starts: number[] = [];
    const t0 = Date.now();

    const p1 = queue.run(async () => {
      starts.push(Date.now() - t0);
    });
    await vi.advanceTimersByTimeAsync(0);
    await p1;

    queue.pauseUntil(t0 + 5000);
    queue.pauseUntil(t0 + 1000); // shorter -> must NOT shorten the 5000ms pause

    const p2 = queue.run(async () => {
      starts.push(Date.now() - t0);
    });

    await vi.advanceTimersByTimeAsync(4999);
    expect(starts).toEqual([0]);

    await vi.advanceTimersByTimeAsync(1);
    await p2;
    expect(starts).toEqual([0, 5000]);
  });

  it("runNow starts at once, ignoring the gap and queued tasks, but waits out a pause", async () => {
    const queue = createRequestQueue(() => 1000);
    const t0 = Date.now();
    const starts: Array<{ id: string; at: number }> = [];

    void queue.run(async () => {
      starts.push({ id: "q1", at: Date.now() - t0 });
    });
    void queue.run(async () => {
      starts.push({ id: "q2", at: Date.now() - t0 });
    });
    const now = queue.runNow(async () => {
      starts.push({ id: "now", at: Date.now() - t0 });
      return "fast";
    });
    await expect(now).resolves.toBe("fast");
    expect(starts.find((s) => s.id === "now")?.at).toBe(0);

    queue.pauseUntil(Date.now() + 5000);
    let pausedStarted = false;
    const paused = queue.runNow(async () => {
      pausedStarted = true;
    });
    await vi.advanceTimersByTimeAsync(4000);
    expect(pausedStarted).toBe(false);
    await vi.advanceTimersByTimeAsync(1500);
    await paused;
    expect(pausedStarted).toBe(true);
  });
});
