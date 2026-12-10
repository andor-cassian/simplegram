// Очередь отправки: сообщения разговора уходят на сервер строго по одному (FR-25, AC-36).
// Иначе первые сообщения нового разговора, ещё без идентификатора, создали бы два разговора.
// Очередь освобождается при любом исходе задачи, в том числе при исключении (FM-011).

export function createSendQueue() {
  let tail = Promise.resolve();
  return {
    enqueue(task) {
      const run = tail.then(task);
      tail = run.catch(() => {});
      return run;
    },
  };
}
