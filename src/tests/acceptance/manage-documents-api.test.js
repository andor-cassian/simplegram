// Приёмочные тесты документов. Спецификация: docs/specs/manage-documents.md, US-60…US-63.
// Изменять только по явному запросу инженера (DEV-03). Добавлены с разрешения инженера 2026-12-28.
// Шкала, подтверждения и пометки на странице — в manage-documents.spec.js.

import { reset } from 'cloudflare:test';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ADMIN, ANN, signIn } from '../support/session.js';
import { expectProblem } from './support/api.js';
import {
  DOCUMENTS,
  EMBEDDING_ID,
  SHIPS,
  createTables,
  documentBindings,
  documentsClient,
  failing,
  fakeEmbeddings,
  fakeVectors,
  indexed,
  longDocument,
  storedRows,
} from './support/documents.js';
import { readCalls, readDay, readDays, today } from './support/statistics.js';

let ai;
let vectors;
let cookie;
let client;

// Новые заглушки для того же админа; векторы и база остаются.
function connect(...answers) {
  ai = fakeEmbeddings(...answers);
  client = documentsClient(cookie, documentBindings({ ai, vectors }));
}

beforeEach(async () => {
  for (const method of ['log', 'error']) vi.spyOn(console, method).mockImplementation(() => {});
  await createTables();
  vectors = fakeVectors();
  cookie = await signIn(ADMIN);
  connect();
});
afterEach(async () => {
  vi.restoreAllMocks();
  await reset();
});

const ready = async (name, content, options) => {
  await client.accepted(await client.upload(name, content, options));
  return client.settled(name);
};

describe('US-60. Загрузка', () => {
  it('AC-255 документ принят, обработан в фоне и попал в базу', async () => {
    const accepted = await client.accepted(await client.upload('ships.md', SHIPS));

    expect(accepted).toMatchObject({
      name: 'ships.md',
      sizeBytes: SHIPS.length,
      status: 'processing',
      chunkSize: 300,
      overlap: 50,
    });
    expect(Date.now() - Date.parse(accepted.uploadedAt)).toBeLessThan(10_000);
    const document = await client.settled('ships.md');
    expect(document).toMatchObject({ id: accepted.id, chunkCount: 2, vectorCount: 2 });
    expect([...vectors.stored.keys()]).toEqual([`${document.id}-1`, `${document.id}-2`]);
    expect(ai.run.mock.calls[0][0]).toBe(EMBEDDING_ID);
    expect(await indexed('shields')).toEqual([{ id: `${document.id}-2` }]);
  });

  it.each([
    ['пустой', 'empty.md', ' \n', /empty/],
    ['другой тип', 'ships.pdf', 'text', /\.md and \.txt/],
    ['не UTF-8', 'latin.txt', new Uint8Array([0x63, 0xe9, 0x20]), /UTF-8/],
    ['больше 500 КБ', 'big.txt', 'a'.repeat(500 * 1024 + 1), /500 KB/],
    ['намного больше 500 КБ', 'huge.txt', 'a'.repeat(700 * 1024), /500 KB/],
  ])('AC-256 неподходящий файл: %s', async (_, name, content, reason) => {
    const problem = await expectProblem(
      await client.upload(name, content),
      400,
      'VALIDATION_ERROR',
    );

    expect(problem.detail).toMatch(reason);
    expect((await client.list()).documents).toEqual([]);
    expect(ai.run).not.toHaveBeenCalled();
  });

  it('AC-257 замена: прежние чанки на месте, пока новые не готовы', async () => {
    const old = await ready('ships.md', SHIPS);
    await expectProblem(await client.upload('ships.md', '# New'), 409, 'DOCUMENT_EXISTS');

    let release;
    const held = new Promise((resolve) => (release = resolve));
    connect(async () => {
      await held;
      return { data: [new Array(1024).fill(0.2)] };
    });
    const text = '# New\n\n## Venator\n\nThe Venator is a carrier.';
    const next = await client.accepted(await client.upload('ships.md', text, { replace: true }));
    await vi.waitFor(() => expect(ai.run).toHaveBeenCalled());

    expect((await client.list()).documents).toMatchObject([
      { id: next.id, status: 'processing', hasPreviousVersion: true },
    ]);
    expect(await indexed('shields')).toHaveLength(1);
    expect(vectors.stored.has(`${old.id}-1`)).toBe(true);

    release();
    expect(await client.settled('ships.md')).toMatchObject({ id: next.id, chunkCount: 1 });
    await vi.waitFor(() => expect([...vectors.stored.keys()]).toEqual([`${next.id}-1`]));
    expect(await indexed('shields')).toEqual([]);
    expect(await storedRows('documents')).toHaveLength(1);
    expect(await storedRows('chunks')).toHaveLength(1);
  });

  it('AC-257 новую версию не удалось обработать: прежняя остаётся', async () => {
    await ready('ships.md', SHIPS);
    connect(failing('4006: you have used up your daily free allocation'));
    await client.accepted(await client.upload('ships.md', '# New\n\nText.', { replace: true }));

    expect(await client.settled('ships.md', 'failed')).toMatchObject({ hasPreviousVersion: true });
    expect(await indexed('shields')).toHaveLength(1);
    expect(vectors.stored.size).toBe(2);
  });

  it('AC-258 удаление стирает текст, чанки и векторы', async () => {
    const { id } = await ready('ships.md', SHIPS);
    await ready('other.txt', 'Another text.');

    expect((await client.remove(id)).status).toBe(204);

    expect((await client.list()).documents.map(({ name }) => name)).toEqual(['other.txt']);
    expect(await storedRows('documents')).toHaveLength(1);
    expect(await storedRows('chunks')).toHaveLength(1);
    expect(vectors.stored.size).toBe(1);
    expect(await indexed('shields')).toEqual([]);
    await expectProblem(await client.remove(id), 404, 'DOCUMENT_NOT_FOUND');
    await expectProblem(await client.send(`/${id}`), 404, 'DOCUMENT_NOT_FOUND');
    await expectProblem(await client.process(id), 404, 'DOCUMENT_NOT_FOUND');
  });

  it('AC-258 документ удалён во время обработки: лишних векторов не остаётся', async () => {
    let release;
    const held = new Promise((resolve) => (release = resolve));
    connect(async () => {
      await held;
      return { data: [new Array(1024).fill(0.2)] };
    });
    const { id } = await client.accepted(await client.upload('one.txt', 'One text.'));
    await vi.waitFor(() => expect(ai.run).toHaveBeenCalled());
    expect((await client.remove(id)).status).toBe(204);
    release();

    await vi.waitFor(() => expect(vectors.deleteByIds).toHaveBeenCalledWith([`${id}-1`]));
    await vi.waitFor(() => expect(vectors.upsert).toHaveBeenCalled());
    await vi.waitFor(() => expect(vectors.stored.size).toBe(0));
    expect(await storedRows('chunks')).toEqual([]);
  });

  it('AC-258 векторы не удалились: документ остаётся в списке, повтор удаляет его', async () => {
    const { id } = await ready('ships.md', SHIPS);
    vectors.deleteByIds.mockRejectedValueOnce(new Error('index is down'));

    await expectProblem(await client.remove(id), 500, 'INTERNAL_ERROR');
    expect((await client.list()).documents).toHaveLength(1);
    expect((await client.remove(id)).status).toBe(204);
  });

  it('AC-259 не админ получает 403 на всех операциях, гость — 401', async () => {
    const id = 'a'.repeat(32);
    const ann = documentsClient(await signIn(ANN), documentBindings({ ai, vectors }));
    const guest = documentsClient('', documentBindings({ ai, vectors }));
    for (const [who, status, code] of [
      [ann, 403, 'FORBIDDEN'],
      [guest, 401, 'UNAUTHENTICATED'],
    ]) {
      await expectProblem(await who.send(''), status, code);
      await expectProblem(await who.upload('ships.md', SHIPS), status, code);
      await expectProblem(await who.send(`/${id}`), status, code);
      await expectProblem(await who.remove(id), status, code);
      await expectProblem(await who.process(id), status, code);
      await expectProblem(await who.saveChunking({ chunkSize: 200, overlap: 40 }), status, code);
    }
    expect(await storedRows('documents')).toEqual([]);
  });

  it('AC-259 запрос с другого сайта отклонён', async () => {
    const response = await client.send('', {
      method: 'POST',
      headers: { Origin: 'https://evil.example' },
    });
    await expectProblem(response, 403, 'FORBIDDEN');
    expect(DOCUMENTS).toContain('/admin/');
  });
});

describe('US-61. Ход и итог', () => {
  it('AC-260 список показывает, сколько чанков обработано', async () => {
    let release;
    const held = new Promise((resolve) => (release = resolve));
    const answer = (count) => ({
      data: Array.from({ length: count }, () => new Array(1024).fill(0)),
    });
    connect(
      () => answer(20),
      async () => {
        await held;
        return answer(5);
      },
    );
    await client.accepted(await client.upload('long.md', longDocument(25)));
    await vi.waitFor(() => expect(ai.run).toHaveBeenCalledTimes(2));

    const [document] = (await client.list()).documents;
    expect(document).toMatchObject({ status: 'processing', chunkCount: 25, vectorCount: 20 });
    expect(document.processingMs).toBeNull();
    release();
    expect(await client.settled('long.md')).toMatchObject({ chunkCount: 25, vectorCount: 25 });
  });

  it('AC-261 итог: чанки, векторы, время, нейроны; расход виден в Statistics без текста', async () => {
    const document = await ready('ships.md', SHIPS);
    const { chunks } = await client.read(document.id);
    // Все тексты вызова оплачиваются по самому длинному, 1,13 — поправка на словарь bge-m3 (FR-246).
    const longest = Math.max(...chunks.map((chunk) => chunk.tokens));
    const tokens = Math.ceil(chunks.length * longest * 1.13);

    expect(document.neurons).toBeCloseTo((tokens * 1075) / 1_000_000, 2);
    expect(document.processingMs).toBeGreaterThanOrEqual(0);

    const { calls } = await readCalls(cookie, today());
    expect(calls).toMatchObject([
      { kind: 'embed', model: 'BGE-M3', outcome: 'ok', inputTokens: tokens, email: ADMIN.email },
    ]);
    expect((await readDay(cookie, today())).kinds).toMatchObject([{ kind: 'embed', calls: 1 }]);
    expect((await readDays(cookie)).days).toMatchObject([{ messages: 0, calls: 1 }]);
  });

  it('AC-262 три сбоя подряд — Failed, Retry продолжает с места остановки', async () => {
    const first = () => ({ data: Array.from({ length: 20 }, () => new Array(1024).fill(0)) });
    connect(first, failing(), failing(), failing());
    const { id } = await client.accepted(await client.upload('long.md', longDocument(25)));

    const failed = await client.settled('long.md', 'failed');
    expect(failed).toMatchObject({ failure: 'model', vectorCount: 20, chunkCount: 25 });
    expect(ai.run).toHaveBeenCalledTimes(4);

    connect();
    expect(await client.accepted(await client.process(id))).toMatchObject({
      id,
      status: 'processing',
      failure: null,
    });
    expect(await client.settled('long.md')).toMatchObject({ id, vectorCount: 25 });
    expect(ai.run.mock.calls.map(([, { text }]) => text.length)).toEqual([5]);
  }, 20_000);

  it('AC-262 один сбой не останавливает обработку', async () => {
    connect(failing());
    expect(await ready('ships.md', SHIPS)).toMatchObject({ vectorCount: 2 });
    expect(ai.run).toHaveBeenCalledTimes(2);
  }, 10_000);

  it('AC-262 дневной лимит нейронов — отдельная причина, без повторов', async () => {
    connect(failing('4006: you have used up your daily free allocation of 10,000 neurons'));
    await client.accepted(await client.upload('ships.md', SHIPS));

    expect(await client.settled('ships.md', 'failed')).toMatchObject({ failure: 'neuronLimit' });
    expect(ai.run).toHaveBeenCalledTimes(1);
  });

  it('AC-262 векторы не записались — причина storage', async () => {
    vectors.upsert.mockRejectedValue(new Error('index is down'));
    await client.accepted(await client.upload('ships.md', SHIPS));

    expect(await client.settled('ships.md', 'failed')).toMatchObject({
      failure: 'storage',
      vectorCount: 0,
    });
  }, 20_000);
});

describe('US-62. Параметры разбиения', () => {
  it('AC-263 новые значения действуют на следующие документы, Process again пересчитывает прежний', async () => {
    const old = await ready('ships.md', SHIPS);
    const chunking = { chunkSize: 200, overlap: 40 };
    expect((await client.saveChunking(chunking)).status).toBe(200);

    expect(await ready('other.md', SHIPS)).toMatchObject(chunking);
    const list = await client.list();
    expect(list.chunking).toEqual(chunking);
    expect(list.documents.find(({ id }) => id === old.id)).toMatchObject({ chunkSize: 300 });

    const next = await client.accepted(await client.process(old.id));
    expect(next).toMatchObject({ ...chunking, status: 'processing', hasPreviousVersion: true });
    expect(await client.settled('ships.md')).toMatchObject({ id: next.id, ...chunking });
    expect((await client.list()).documents).toHaveLength(2);
  });

  it.each([
    ['перекрытие больше половины', { chunkSize: 200, overlap: 101 }],
    ['размер меньше 100', { chunkSize: 99, overlap: 0 }],
    ['размер больше 800', { chunkSize: 801, overlap: 50 }],
    ['нет перекрытия', { chunkSize: 300 }],
  ])('AC-263 неверные значения: %s', async (_, body) => {
    await expectProblem(await client.saveChunking(body), 400, 'VALIDATION_ERROR');
    expect((await client.list()).chunking).toEqual({ chunkSize: 300, overlap: 50 });
  });
});

describe('US-63. Чанки', () => {
  it('AC-264 в каждом чанке свой раздел, разделы не смешаны', async () => {
    const { id } = await ready('ships.md', SHIPS);
    const { text, chunks } = await client.read(id);

    expect(text).toBe(SHIPS);
    expect(chunks.map(({ position, section }) => [position, section])).toEqual([
      [1, 'Imperial I'],
      [2, 'Imperial II'],
    ]);
    expect(chunks[0].text).toMatch(/^Imperial ships\nImperial I\n\nThe Imperial I is/);
    expect(chunks[0].text).not.toContain('shields');
    expect(chunks[1].text).toMatch(/^Imperial ships\nImperial II\n\n/);
    expect(chunks[1].text).not.toContain('1,600');
    expect(chunks[0].keywords).toContain('TIE/ln');
  });
});
