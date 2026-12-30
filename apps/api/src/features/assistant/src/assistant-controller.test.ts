import { ServiceUnavailableException } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import type { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DB } from '../../../shared/db/create-db.ts';
import { createTestDb, insertUser } from '../../../shared/db/test-db.ts';
import { AUTH, AuthGuard } from '../../auth/index.ts';
import { AssistantAiService, type ChatEvent } from './assistant-ai-service.ts';
import { AssistantController } from './assistant-controller.ts';
import { AssistantSettingsService } from './assistant-settings-service.ts';

const fakeAuth = {
  api: {
    getSession: async ({ headers }: { headers: Headers }) => {
      const id = headers.get('x-test-user');
      return id ? { user: { id } } : null;
    },
  },
};

const body = { today: '2026-12-22', timeZone: 'UTC', history: [{ role: 'user', parts: [{ text: 'Hello' }] }] };
const lines = (text: string) => text.trim().split('\n').map((line) => JSON.parse(line));

describe('assistant API', () => {
  let app: NestExpressApplication;
  let fakeAi: { enabled: boolean; chat: ReturnType<typeof vi.fn<(input: unknown) => AsyncGenerator<ChatEvent>>>; liveToken: ReturnType<typeof vi.fn> };
  const as = (user: string, method: 'get' | 'post' | 'put', path: string) => request(app.getHttpServer())[method](`/api/assistant${path}`).set('x-test-user', user);

  beforeEach(async () => {
    const db = await createTestDb();
    for (const id of ['u1', 'u2']) await insertUser(db, id);
    fakeAi = {
      enabled: true,
      chat: vi.fn(async function* () {
        yield { type: 'text', text: 'Hi' } as const;
        yield { type: 'done', parts: [] } as const;
      }),
      liveToken: vi.fn(async () => ({ token: 'auth_tokens/abc', model: 'live-model' })),
    };
    const moduleRef = await Test.createTestingModule({
      controllers: [AssistantController],
      providers: [AssistantSettingsService, { provide: AssistantAiService, useValue: fakeAi }, AuthGuard, { provide: DB, useValue: db }, { provide: AUTH, useValue: fakeAuth }],
    }).compile();
    app = moduleRef.createNestApplication<NestExpressApplication>();
    app.useBodyParser('json', { limit: '2mb' }); // as main.ts
    app.setGlobalPrefix('api');
    await app.init();
  });

  afterEach(() => app.close());

  it('starts with every tool on', async () => {
    expect((await as('u1', 'get', '/settings').expect(200)).body).toEqual({ offTools: [] });
  });

  it('saves the tools switched off, per person, without repeats', async () => {
    await as('u1', 'put', '/settings').send({ offTools: ['budget', 'jobs', 'budget'] }).expect(200);
    expect((await as('u1', 'get', '/settings')).body).toEqual({ offTools: ['budget', 'jobs'] });
    expect((await as('u2', 'get', '/settings')).body).toEqual({ offTools: [] });
  });

  it('refuses the vault and unknown tools', async () => {
    await as('u1', 'put', '/settings').send({ offTools: ['vault'] }).expect(400);
    await as('u1', 'put', '/settings').send({ offTools: ['nope'] }).expect(400);
  });

  it('needs a session', async () => {
    await request(app.getHttpServer()).get('/api/assistant/settings').expect(401);
    await request(app.getHttpServer()).post('/api/assistant/chat').send(body).expect(401);
  });

  it('streams NDJSON without buffering', async () => {
    const response = await as('u1', 'post', '/chat').send(body).expect(200);
    expect(response.headers['content-type']).toContain('application/x-ndjson');
    expect(response.headers['cache-control']).toBe('no-cache, no-transform');
    expect(response.headers['x-accel-buffering']).toBe('no');
    expect(lines(response.text)).toEqual([{ type: 'text', text: 'Hi' }, { type: 'done', parts: [] }]);
  });

  it('passes the spaces the browser sent, and refuses a malformed one', async () => {
    const spaces = [{ id: 's1', name: 'Today', tool: 'list', shared: false, locked: false }];
    await as('u1', 'post', '/chat').send({ ...body, spaces }).expect(200);
    expect(fakeAi.chat).toHaveBeenCalledWith(expect.objectContaining({ spaces }));
    await as('u1', 'post', '/chat').send({ ...body, spaces: [{ id: 's1', name: 'Safe', tool: 'vault', shared: false, locked: false }] }).expect(400);
  });

  it('passes the person’s switched-off tools to the model', async () => {
    await as('u1', 'put', '/settings').send({ offTools: ['jobs'] });
    await as('u1', 'post', '/chat').send(body);
    expect(fakeAi.chat).toHaveBeenCalledWith(expect.objectContaining({ offTools: ['jobs'], today: '2026-12-22' }));
  });

  it('accepts a replayed model turn with thought signatures', async () => {
    const history = [
      { role: 'user', parts: [{ text: 'What is on today?' }] },
      { role: 'model', parts: [{ functionCall: { id: 'c1', name: 'list_spaces', args: {} }, thoughtSignature: 'sig'.repeat(2000) }] },
      { role: 'user', parts: [{ functionResponse: { id: 'c1', name: 'list_spaces', response: { spaces: [] } } }] },
    ];
    await as('u1', 'post', '/chat').send({ ...body, history }).expect(200);
    expect(fakeAi.chat).toHaveBeenCalledWith(expect.objectContaining({ history }));
  });

  it('refuses an oversized or malformed history', async () => {
    const turn = { role: 'user', parts: [{ text: 'x' }] };
    await as('u1', 'post', '/chat').send({ ...body, history: Array.from({ length: 41 }, () => turn) }).expect(400);
    await as('u1', 'post', '/chat').send({ ...body, history: [{ role: 'user', parts: [{ text: 'x'.repeat(300_000) }] }] }).expect(400);
    await as('u1', 'post', '/chat').send({ ...body, history: [{ role: 'system', parts: [{ text: 'x' }] }] }).expect(400);
  });

  it('turns a failure mid-stream into an error line', async () => {
    fakeAi.chat.mockImplementationOnce(async function* () {
      yield { type: 'text', text: 'Hi' } as const;
      throw new Error('boom');
    });
    const response = await as('u1', 'post', '/chat').send(body).expect(200);
    expect(lines(response.text)).toEqual([{ type: 'text', text: 'Hi' }, { type: 'error', message: "The assistant couldn't answer just now." }]);
  });

  it('answers 503 as JSON when AI is off', async () => {
    fakeAi.chat.mockImplementationOnce(async function* () {
      throw new ServiceUnavailableException('AI features are off. Set GEMINI_API_KEY on the server to turn them on.');
    });
    const response = await as('u1', 'post', '/chat').send(body).expect(503);
    expect(response.body.message).toMatch(/GEMINI_API_KEY/);
  });

  it('answers a Live token for the person, with their switched-off tools', async () => {
    await request(app.getHttpServer()).post('/api/assistant/live-token').send({ today: '2026-12-22', timeZone: 'UTC' }).expect(401);
    await as('u1', 'put', '/settings').send({ offTools: ['focus'] });
    const response = await as('u1', 'post', '/live-token').send({ today: '2026-12-22', timeZone: 'UTC' }).expect(201);
    expect(response.body).toEqual({ token: 'auth_tokens/abc', model: 'live-model' });
    expect(fakeAi.liveToken).toHaveBeenCalledWith({ today: '2026-12-22', timeZone: 'UTC', offTools: ['focus'], spaces: [] });
    await as('u1', 'post', '/live-token').send({ today: 'soon', timeZone: 'UTC' }).expect(400);
  });
});
