import 'dotenv/config';
import express, {
  type Request,
  type Response,
  type NextFunction,
} from 'express';
import { pathToFileURL, fileURLToPath } from 'node:url';
import path from 'node:path';
import { existsSync } from 'node:fs';
import { z } from 'zod';
import { store } from './store.js';
import { deadline } from './policy.js';
import { classifyDraft } from './ticket-rules.js';
import { LegacyUnavailable, ticketService } from './ticket-service.js';
import { httpError } from './chat.js';
import { enhanceKnowledge, runServiceDeskTurn } from './mastra.js';
import { issueSession, verifySession, sessionCookie } from './auth.js';
export const app = express();
app.disable('x-powered-by');
app.use((_req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'no-referrer');
  next();
});
app.use('/api', (_req, res, next) => {
  res.setHeader('Cache-Control', 'no-store');
  next();
});
app.use(express.json({ limit: '16kb' }));
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ui = path.join(root, 'dist-ui');
app.use(
  express.static(
    existsSync(path.join(ui, 'index.html')) ? ui : path.join(root, 'public'),
  ),
);
function user(req: Request, role: 'employee' | 'analyst' = 'employee') {
  const u = store.user(verifySession(req.headers.cookie) ?? -1);
  if (!u || u.role !== role)
    throw Object.assign(new Error('Acesso não autorizado'), { status: 401 });
  return u;
}
function wrap(fn: (req: Request, res: Response) => void | Promise<void>) {
  return (req: Request, res: Response, next: NextFunction) => {
    Promise.resolve()
      .then(() => fn(req, res))
      .catch(next);
  };
}
app.post(
  '/api/login',
  wrap((req, res) => {
    if (
      process.env.NODE_ENV === 'production' &&
      process.env.ENABLE_DEMO_LOGIN !== 'true'
    )
      throw httpError(503, 'Login demonstrativo desabilitado');
    const input = z
      .object({
        email: z.string().trim().email().max(254),
        password: z.string().min(1).max(1024),
      })
      .parse(req.body);
    const found = store.email(input.email);
    if (!found)
      throw Object.assign(new Error('Funcionário não encontrado'), {
        status: 401,
      });
    res.setHeader('Set-Cookie', sessionCookie(issueSession(found.id)));
    res.json(found);
  }),
);
app.get('/api/health', (_req, res) => res.json({ ok: true }));
app.get(
  '/api/session',
  wrap((req, res) => {
    const found = store.user(verifySession(req.headers.cookie) ?? -1);
    if (!found) {
      res.status(401).json({ error: 'Sessão expirada' });
      return;
    }
    res.json(found);
  }),
);
app.post(
  '/api/logout',
  wrap((_req, res) => {
    res.setHeader('Set-Cookie', sessionCookie('', 0));
    res.json({ ok: true });
  }),
);
app.get(
  '/api/tickets',
  wrap((req, res) => {
    const u = user(req);
    res.json(ticketService.list(u.id));
  }),
);
app.get(
  '/api/conversations/current',
  wrap((req, res) => {
    const u = user(req),
      c = store.atomic(() => store.active(u.id) ?? store.newConversation(u.id));
    res.json({ conversation: c, messages: store.messages(c.id) });
  }),
);
app.post(
  '/api/conversations',
  wrap((req, res) => {
    const u = user(req);
    const next = store.atomic(() => {
      const current = store.active(u.id);
      if (current?.state === 'waiting' || current?.state === 'analyst')
        throw httpError(409, 'Atendimento humano em andamento');
      if (current) store.change(current.id, { state: 'closed', draft: null });
      return store.newConversation(u.id);
    });
    res.status(201).json(next);
  }),
);
app.patch(
  '/api/conversations/:id/draft',
  wrap((req, res) => {
    const u = user(req),
      id = z.coerce.number().int().positive().parse(req.params.id);
    const { title, description } = z
      .object({
        title: z.string().trim().min(3).max(100),
        description: z.string().trim().min(3).max(2000),
      })
      .parse(req.body);
    const updated = store.atomic(() => {
      const c = store.conversation(id, u.id);
      if (!c) throw httpError(404, 'Conversa não encontrada');
      if (c.state !== 'agent' || !c.draft)
        throw httpError(409, 'Rascunho indisponível');
      const linked = Boolean(c.draft.duplicate_id || c.draft.reopen_id);
      if (!linked && description.length < 12)
        throw httpError(400, 'Detalhe o problema na descrição');
      const draft = linked
        ? { ...c.draft, description }
        : classifyDraft(title, description, ticketService.list(u.id));
      if (draft.priority === 'Crítica' || draft.category === 'Outros')
        throw httpError(
          422,
          'O caso exige um analista. Cancele o rascunho e solicite atendimento humano.',
        );
      store.change(id, { draft });
      const targetId = draft.duplicate_id ?? draft.reopen_id;
      const target = targetId ? ticketService.get(targetId, u.id) : undefined;
      const operation = draft.reopen_id
        ? 'reabrir'
        : linked
          ? 'atualizar'
          : target
            ? 'atualizar'
            : 'criar';
      store.message(
        id,
        'agent',
        `Rascunho editado. Revise os dados para ${operation}${target ? ' ' + target.code : ''}.`,
        {
          intent: 'draft_edit',
          actions: [
            'validar dados',
            'revisar classificação',
            'preservar confirmação',
          ],
          reason: 'A operação continua pendente.',
          confidence: 1,
          details: {
            operation,
            code: target?.code,
            dueAt: deadline(new Date(), draft.priority).toISOString(),
          },
        },
      );
      return store.conversation(id, u.id);
    });
    res.json(updated);
  }),
);
app.post(
  '/api/conversations/:id/messages',
  wrap(async (req, res) => {
    const u = user(req),
      id = z.coerce.number().int().positive().parse(req.params.id);
    const { content } = z
      .object({ content: z.string().trim().min(1).max(2000) })
      .parse(req.body);
    const result = await runServiceDeskTurn(id, u.id, content);
    const message = result.message;
    const article = message?.trace?.details?.article;
    if (message?.trace && typeof article === 'string') {
      const text = await enhanceKnowledge(article, message.content);
      if (text !== message.content) {
        const trace = {
          ...message.trace,
          actions: [...message.trace.actions, 'resumir artigo com Mastra'],
        };
        store.reviseMessage(message.id, text, trace);
        res.json({ ...result, message: { ...message, content: text, trace } });
        return;
      }
    }
    res.json(result);
  }),
);
app.get(
  '/api/analyst/queue',
  wrap((req, res) => {
    user(req, 'analyst');
    res.json(store.queue());
  }),
);
app.get(
  '/api/analyst/conversations/:id',
  wrap((req, res) => {
    user(req, 'analyst');
    const c = store.analyst(Number(req.params.id));
    if (!c)
      throw Object.assign(new Error('Conversa não encontrada'), {
        status: 404,
      });
    res.json(c);
  }),
);
app.post(
  '/api/analyst/conversations/:id/state',
  wrap((req, res) => {
    const analyst = user(req, 'analyst'),
      id = z.coerce.number().int().positive().parse(req.params.id);
    const { state } = z
      .object({ state: z.enum(['analyst', 'agent', 'closed']) })
      .parse(req.body);
    store.atomic(() => {
      const c = store.analyst(id);
      if (!c) throw httpError(404, 'Conversa não encontrada');
      const owns = c.analyst_id === null || c.analyst_id === analyst.id;
      if (!(
        (c.state === 'waiting' && (state === 'analyst' || state === 'agent')) ||
        (owns && c.state === 'analyst' && state !== 'analyst')
      ))
        throw httpError(409, 'Transição inválida');
      store.change(id, {
        state,
        analyst_id: state === 'analyst' ? analyst.id : null,
      });
      const content =
        state === 'analyst'
          ? `${analyst.name} assumiu o atendimento.`
          : state === 'agent'
            ? 'Atendimento devolvido ao Nexo Assist.'
            : 'Atendimento encerrado.';
      store.message(id, 'analyst', content, {
        intent: 'analyst_state',
        actions: ['alterar estado do atendimento'],
        reason: content,
        confidence: 1,
        details: { analystId: analyst.id, state },
      });
    });
    res.json({ ok: true, state });
  }),
);
app.post(
  '/api/analyst/conversations/:id/messages',
  wrap((req, res) => {
    const analyst = user(req, 'analyst'),
      id = z.coerce.number().int().positive().parse(req.params.id);
    const { content } = z
      .object({ content: z.string().trim().min(1).max(2000) })
      .parse(req.body);
    const message = store.atomic(() => {
      const c = store.analyst(id);
      if (
        !c ||
        c.state !== 'analyst' ||
        (c.analyst_id !== null && c.analyst_id !== analyst.id)
      )
        throw httpError(409, 'Atendimento indisponível');
      return store.message(id, 'analyst', content);
    });
    res.json(message);
  }),
);
app.use((error: unknown, _req: Request, res: Response, _next: NextFunction) => {
  if (error instanceof LegacyUnavailable) {
    res
      .status(503)
      .setHeader('Retry-After', '3')
      .json({ error: error.message });
    return;
  }
  if (error instanceof z.ZodError) {
    res.status(400).json({ error: 'Dados inválidos', details: error.issues });
    return;
  }
  const e = error as { status?: number; message?: string };
  res
    .status(e.status ?? 500)
    .json({ error: e.status ? e.message : 'Erro interno da aplicação' });
});
if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  const port = Number(process.env.PORT ?? 3000);
  app.listen(port, () => console.log('Nexo Assist: http://localhost:' + port));
}
