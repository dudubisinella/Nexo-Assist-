import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

let server: Server;
let origin: string;
let dir: string;

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), 'nexo-integration-'));
  vi.stubEnv('DATABASE_PATH', join(dir, 'test.db'));
  vi.stubEnv('SESSION_SECRET', 'integration-test-secret-for-nexo');
  vi.stubEnv('OPENAI_API_KEY', '');
  vi.stubEnv('LEGACY_FAILURE_RATE', '0');
  const { app } = await import('./server.js');
  server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  origin = 'http://127.0.0.1:' + (server.address() as AddressInfo).port;
}, 15_000);

afterAll(async () => {
  if (server) {
    server.close();
    await once(server, 'close');
  }
  vi.unstubAllEnvs();
  if (dir) await rm(dir, { recursive: true, force: true });
});

function request(path: string, cookie = '', method = 'GET', body?: unknown) {
  return fetch(origin + '/api' + path, {
    method,
    headers: { Cookie: cookie, 'Content-Type': 'application/json' },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
}

async function login(name: string) {
  const response = await request('/login', '', 'POST', {
    email: name + '@nexo.com.br',
    password: 'demo',
  });
  expect(response.status).toBe(200);
  expect(response.headers.get('cache-control')).toBe('no-store');
  const cookie = response.headers.get('set-cookie')!;
  expect(cookie).toContain('HttpOnly');
  expect(cookie).toContain('SameSite=Strict');
  return cookie.split(';')[0]!;
}

async function newChat(cookie: string) {
  const response = await request('/conversations', cookie, 'POST');
  expect(response.status).toBe(201);
  return (await response.json()).id as number;
}

function send(id: number, cookie: string, content: string) {
  return request('/conversations/' + id + '/messages', cookie, 'POST', {
    content,
  });
}

const tickets = async (cookie: string) =>
  (await request('/tickets', cookie)).json();

describe('API de atendimento', () => {
  it('autentica, isola chamados e conversa por proprietário e protege a fila por papel', async () => {
    const ana = await login('ana');
    const bruno = await login('bruno');
    expect((await request('/session', ana + 'tampered')).status).toBe(401);
    expect((await request('/analyst/queue', ana)).status).toBe(401);
    const id = await newChat(ana);
    expect((await send(id, bruno, 'Oi')).status).toBe(404);
    const list = await tickets(ana);
    expect(
      list.every((ticket: { owner_id: number }) => ticket.owner_id === 1),
    ).toBe(true);
    const result = await (await send(id, ana, 'INC20401')).json();
    expect(result.message.content).toContain('Não encontrei chamados seus');
    expect(result.message.content).not.toContain('VPN sem conexão');
  });

  it('usa a central, redireciona RH e mantém contexto até gravar apenas uma confirmação', async () => {
    const cookie = await login('carla');
    const id = await newChat(cookie);
    const article = await (
      await send(id, cookie, 'Como resolver VPN erro 809?')
    ).json();
    expect(article.message.trace.details.article).toBe('VPN erro 809');
    expect(article.message.content).toContain('Windows 11');
    const scope = await (
      await send(id, cookie, 'Qual o horário do RH?')
    ).json();
    expect(scope.message.trace.intent).toBe('out_of_scope');
    const before = (await tickets(cookie)).length;
    const question = await (
      await send(id, cookie, 'Minha impressora está com falha na bandeja')
    ).json();
    expect(question.message.trace.details.options).toContain('Só eu');
    const draft = await (
      await send(id, cookie, 'Só eu. Tenho reunião hoje.')
    ).json();
    expect(draft.conversation.draft).toMatchObject({
      category: 'Hardware',
      priority: 'Alta',
    });
    expect((await tickets(cookie)).length).toBe(before);
    const edited = await request(
      '/conversations/' + id + '/draft',
      cookie,
      'PATCH',
      {
        title: 'Falha na bandeja da impressora',
        description: 'A impressora falhou. Só eu. Tenho reunião hoje.',
      },
    );
    expect(edited.status).toBe(200);
    const confirmations = await Promise.all([
      send(id, cookie, 'confirmar'),
      send(id, cookie, 'confirmar'),
    ]);
    const results = await Promise.all(
      confirmations.map((response) => response.json()),
    );
    expect(
      results.filter(
        (result) => result.message.trace.intent === 'ticket_write',
      ),
    ).toHaveLength(1);
    expect(await tickets(cookie)).toHaveLength(before + 1);
  });

  it('reutiliza um chamado aberto e reabre resolvidos na janela de sete dias', async () => {
    const cookie = await login('ana');
    const id = await newChat(cookie);
    const count = (await tickets(cookie)).length;
    const existing = await (
      await send(
        id,
        cookie,
        'Meu notebook lento após atualização do Windows, só eu',
      )
    ).json();
    expect(existing.message.trace.details).toMatchObject({
      code: 'INC-20311',
      operation: 'atualizar',
    });
    expect(
      (await (await send(id, cookie, 'confirmar')).json()).message.content,
    ).toContain('atualizado');
    const reopens = await (
      await send(id, cookie, 'Minha senha do SAP bloqueada, somente eu')
    ).json();
    expect(reopens.message.trace.details).toMatchObject({
      code: 'INC-20150',
      operation: 'reabrir',
    });
    expect(
      (await (await send(id, cookie, 'confirmar')).json()).message.content,
    ).toContain('reaberto');
    expect(await tickets(cookie)).toHaveLength(count);
  });

  it('preserva rascunho se o legado falhar e permite cancelar', async () => {
    const cookie = await login('carla');
    const id = await newChat(cookie);
    const draft = await (
      await send(id, cookie, 'Preciso de um teclado para meu trabalho')
    ).json();
    expect(draft.conversation.draft).toBeTruthy();
    const clock = vi.spyOn(Date, 'now').mockReturnValue(Date.now() - 4000);
    vi.stubEnv('LEGACY_FAILURE_RATE', '1');
    const response = await (await send(id, cookie, 'confirmar')).json();
    clock.mockRestore();
    expect(response.message.trace.intent).toBe('legacy_unavailable');
    expect(response.conversation.draft).toEqual(draft.conversation.draft);
    vi.stubEnv('LEGACY_FAILURE_RATE', '0');
    const cancelled = await (await send(id, cookie, 'cancelar')).json();
    expect(cancelled.conversation.draft).toBeNull();
    const next = await (await send(id, cookie, 'confirmar')).json();
    expect(next.message.trace.intent).toBe('confirm');
  });

  it('oferece transferência por atraso, mantém o contexto e permite assumir, devolver e encerrar', async () => {
    const employee = await login('ana');
    const analyst = await login('marcos');
    const id = await newChat(employee);
    const selection = await (
      await send(id, employee, 'status do meu chamado')
    ).json();
    expect(selection.message.trace.details.codes).toContain('REQ-10442');
    const late = await (await send(id, employee, 'REQ-10442')).json();
    expect(late.message.trace.details.options).toContain(
      'Falar com um analista',
    );
    const waiting = await (
      await send(id, employee, 'Falar com um analista')
    ).json();
    expect(waiting.conversation.state).toBe('waiting');
    expect(waiting.conversation.summary).toContain('REQ-10442');
    expect((await request('/conversations', employee, 'POST')).status).toBe(
      409,
    );
    const path = '/analyst/conversations/' + id;
    expect(
      (await request(path + '/messages', analyst, 'POST', { content: 'Olá' }))
        .status,
    ).toBe(409);
    expect(
      (await request(path + '/state', analyst, 'POST', { state: 'analyst' }))
        .status,
    ).toBe(200);
    expect(
      (
        await send(id, employee, 'O notebook está ligado.').then((r) =>
          r.json(),
        )
      ).message.role,
    ).toBe('user');
    expect(
      (
        await request(path + '/messages', analyst, 'POST', {
          content: 'Vou verificar.',
        })
      ).status,
    ).toBe(200);
    expect(
      (await request(path + '/state', analyst, 'POST', { state: 'agent' }))
        .status,
    ).toBe(200);
    const critical = await (
      await send(id, employee, 'A rede parou para toda a empresa')
    ).json();
    expect(critical.conversation.state).toBe('waiting');
    expect(
      (await request(path + '/state', analyst, 'POST', { state: 'analyst' }))
        .status,
    ).toBe(200);
    expect(
      (await request(path + '/state', analyst, 'POST', { state: 'closed' }))
        .status,
    ).toBe(200);
    expect((await send(id, employee, 'Oi')).status).toBe(409);
  });

  it('mantém o complemento quando o número do chamado chega em outro turno', async () => {
    const employee = await login('bruno');
    const id = await newChat(employee);
    const question = await (await send(id, employee, 'Complementar: testei a VPN em outra rede.')).json();
    expect(question.message.trace.intent).toBe('clarify_update');
    const draft = await (await send(id, employee, 'INC-20401')).json();
    expect(draft.conversation.draft.description).toBe('testei a VPN em outra rede');
    const before = (await tickets(employee))[0].description;
    await send(id, employee, 'confirmar');
    expect((await tickets(employee))[0].description).toBe(before + '\n\nAtualização: testei a VPN em outra rede');
  });

  it('limita a sessão do agente a 30 mensagens', async () => {
    const cookie = await login('bruno');
    const id = await newChat(cookie);
    for (let count = 0; count < 30; count++)
      expect((await send(id, cookie, 'Olá')).status).toBe(200);
    expect((await send(id, cookie, 'Olá')).status).toBe(429);
  });
});
