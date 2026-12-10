import { describe, expect, it } from 'vitest';
import { createSendQueue } from './send-queue.js';

const deferred = () => {
  let resolve;
  let reject;
  const promise = new Promise((done, fail) => {
    resolve = done;
    reject = fail;
  });
  return { promise, resolve, reject };
};

describe('send queue (FR-25)', () => {
  it('starts the next task only after the previous one finished', async () => {
    const queue = createSendQueue();
    const first = deferred();
    const started = [];

    const firstRun = queue.enqueue(() => {
      started.push('first');
      return first.promise;
    });
    const secondRun = queue.enqueue(() => started.push('second'));
    await Promise.resolve();
    await Promise.resolve();
    expect(started).toEqual(['first']);

    first.resolve();
    await firstRun;
    await secondRun;
    expect(started).toEqual(['first', 'second']);
  });

  it('frees itself when a task fails (FM-011)', async () => {
    const queue = createSendQueue();
    const failed = queue.enqueue(() => Promise.reject(new Error('network')));

    await expect(failed).rejects.toThrow('network');
    await expect(queue.enqueue(() => 'next')).resolves.toBe('next');
  });
});
