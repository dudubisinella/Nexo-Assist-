import React, { useState, useEffect, useRef } from 'react';
import { createRoot } from 'react-dom/client';
import { api } from './api';
import '@fontsource-variable/schibsted-grotesk';
import '@fontsource-variable/newsreader';
import '@fontsource/ibm-plex-mono/400.css';
import './style.css';
type User = {
  id: number;
  name: string;
  email: string;
  role: 'employee' | 'analyst';
};
type Message = {
  id: number;
  role: string;
  content: string;
  trace?: {
    intent: string;
    actions: string[];
    reason: string;
    confidence: number;
    details?: Record<string, unknown>;
  };
};
type Conversation = {
  id: number;
  state: string;
  message_count: number;
  draft?: {
    title: string;
    description: string;
    kind: string;
    category: string;
    priority: string;
    affected: string;
    duplicate_id?: number;
    reopen_id?: number;
  };
};
type Ticket = {
  id: number;
  code: string;
  title: string;
  status: string;
  priority: string;
  due_at: string;
  description?: string;
  category?: string;
  created_at?: string;
  updated_at?: string;
};
type Queue = {
  id: number;
  name: string;
  email: string;
  state: string;
  latest?: string;
  summary?: string;
  codes?: string;
  analyst_id?: number;
  updated_at: string;
};
const stateLabel: Record<string, string> = {
  waiting: 'Aguardando atendente',
  analyst: 'Em atendimento',
  agent: 'Com o assistente',
  closed: 'Encerrada',
};
const date = (value: string) =>
  new Date(value).toLocaleString('pt-BR', {
    timeZone: 'America/Sao_Paulo',
    dateStyle: 'short',
    timeStyle: 'short',
  });
const initials = (name: string) =>
  name
    .split(' ')
    .slice(0, 2)
    .map((part) => part[0])
    .join('');
const overdue = (ticket: Ticket) =>
  !['Resolvido', 'Fechado'].includes(ticket.status) &&
  Date.parse(ticket.due_at) < Date.now();
type Detail = Queue & {
  email: string;
  summary: string;
  messages: Message[];
  tickets: Ticket[];
};
function App() {
  const [user, setUser] = useState<User | null>(null),
    [view, setView] = useState('chat'),
    [error, setError] = useState(''),
    [busy, setBusy] = useState(false),
    [conv, setConv] = useState<Conversation | null>(null),
    [messages, setMessages] = useState<Message[]>([]),
    [tickets, setTickets] = useState<Ticket[]>([]),
    [queue, setQueue] = useState<Queue[]>([]),
    [detail, setDetail] = useState<Detail | null>(null),
    [input, setInput] = useState('');
  const [editing, setEditing] = useState(false);
  const end = useRef<HTMLDivElement>(null);
  const analystEnd = useRef<HTMLDivElement>(null);
  const [filter, setFilter] = useState('');
  const [queueFilter, setQueueFilter] = useState('all');
  useEffect(() => {
    end.current?.scrollIntoView({ block: 'nearest' });
  }, [messages.length, view]);
  useEffect(() => {
    analystEnd.current?.scrollIntoView({ block: 'nearest' });
  }, [detail?.id, detail?.messages.length, view]);
  useEffect(() => {
    let active = true;
    api<User>('/session')
      .then((u) => {
        if (active) {
          setView(u.role === 'analyst' ? 'analyst' : 'chat');
          setUser(u);
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);
  const report = (e: unknown) =>
    setError(e instanceof Error ? e.message : String(e));
  async function loadChat(signal?: AbortSignal) {
    const d = await api<{ conversation: Conversation; messages: Message[] }>(
      '/conversations/current',
      'GET',
      undefined,
      signal,
    );
    if (signal?.aborted) return;
    setConv(d.conversation);
    setMessages(d.messages);
    const list = await api<Ticket[]>('/tickets', 'GET', undefined, signal);
    if (!signal?.aborted) setTickets(list);
  }
  async function refresh(signal?: AbortSignal) {
    if (view === 'chat') await loadChat(signal);
    if (view === 'tickets') {
      const list = await api<Ticket[]>('/tickets', 'GET', undefined, signal);
      if (!signal?.aborted) setTickets(list);
    }
    if (view === 'analyst') {
      const list = await api<Queue[]>(
        '/analyst/queue',
        'GET',
        undefined,
        signal,
      );
      if (!signal?.aborted) setQueue(list);
      if (detail) {
        const selected = await api<Detail>(
          '/analyst/conversations/' + detail.id,
          'GET',
          undefined,
          signal,
        );
        if (!signal?.aborted) setDetail(selected);
      }
    }
  }
  useEffect(() => {
    if (!user || busy) return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    const poll = async () => {
      try {
        await refresh(controller.signal);
      } catch (error) {
        if (!controller.signal.aborted) report(error);
      }
      if (!controller.signal.aborted) timer = setTimeout(poll, 2000);
    };
    void poll();
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [user, view, detail?.id, busy]);
  async function run(fn: () => Promise<void>) {
    setBusy(true);
    setError('');
    try {
      await fn();
    } catch (e) {
      report(e);
    } finally {
      setBusy(false);
    }
  }
  async function send(content: string) {
    if (
      !conv ||
      conv.state === 'closed' ||
      (conv.state === 'agent' && conv.message_count >= 30) ||
      !content.trim() ||
      busy
    )
      return;
    await run(async () => {
      await api('/conversations/' + conv.id + '/messages', 'POST', { content });
      setInput('');
      await loadChat();
    });
  }
  const currentOptions = messages.at(-1)?.trace?.details?.options;
  const draftDetails = [...messages]
    .reverse()
    .find((message) =>
      ['ticket_draft', 'draft_edit'].includes(message.trace?.intent ?? ''),
    )?.trace?.details;
  const history = (items: Message[]) =>
    items.map((m) => {
      const codes = m.trace?.details?.codes;
      const related = Array.isArray(codes)
        ? tickets.filter((ticket) => codes.includes(ticket.code))
        : [];
      const specific = typeof m.trace?.details?.code === 'string';
      const options =
        view === 'chat' &&
        m.id === items.at(-1)?.id &&
        conv?.state === 'agent' &&
        Array.isArray(currentOptions)
          ? currentOptions.filter(
              (option): option is string => typeof option === 'string',
            )
          : [];
      return (
        <article key={m.id} className={'message ' + m.role}>
          <div className="message-author">
            {m.role === 'user'
              ? view === 'analyst'
                ? detail?.name
                : 'Você'
              : m.role === 'analyst'
                ? 'Analista de TI'
                : 'Nexo Assist'}
          </div>
          {m.trace && (
            <details>
              <summary>{m.trace.actions.join(' · ') || 'Ver decisão'}</summary>
              <p>
                {m.trace.intent} · {Math.round(m.trace.confidence * 100)}%
              </p>
              <p>{m.trace.reason}</p>
            </details>
          )}
          <div>
            {m.content
              .split(/(\*\*[^*]+\*\*)/g)
              .map((part, i) =>
                part.startsWith('**') && part.endsWith('**') ? (
                  <strong key={i}>{part.slice(2, -2)}</strong>
                ) : (
                  part
                ),
              )}
          </div>
          {related.length > 0 && (
            <div className="query-cards">
              {related.map((ticket) =>
                specific ? (
                  <section className="query-ticket" key={ticket.id}>
                    <strong>{ticket.code}</strong>
                    <h3>{ticket.title}</h3>
                    <span>{ticket.description}</span>
                    <small>
                      {ticket.status} · {ticket.category} · {ticket.priority}
                    </small>
                    <small>Prazo: {date(ticket.due_at)}</small>
                    {ticket.updated_at && (
                      <small>
                        Última atualização: {date(ticket.updated_at)}
                      </small>
                    )}
                    {overdue(ticket) && (
                      <span className="overdue">Prazo vencido</span>
                    )}
                  </section>
                ) : (
                  <button
                    type="button"
                    disabled={busy || m.id !== items.at(-1)?.id}
                    className="query-ticket"
                    key={ticket.id}
                    onClick={() => void send(ticket.code)}
                  >
                    <strong>{ticket.code}</strong>
                    <span>{ticket.title}</span>
                    <small>
                      {ticket.status} · {ticket.priority}
                    </small>
                    {overdue(ticket) && (
                      <span className="overdue">Prazo vencido</span>
                    )}
                  </button>
                ),
              )}
            </div>
          )}
          {options.length > 0 && (
            <div className="quick-options">
              {options.map((option) => (
                <button
                  key={option}
                  disabled={busy}
                  onClick={() => void send(option)}
                >
                  {option}
                </button>
              ))}
            </div>
          )}
        </article>
      );
    });
  const relatedTicket = detail?.tickets.find(ticket => detail.summary.startsWith(ticket.code + ' · '));
  const ticketCards = (items: Ticket[]) =>
    items.map((t) => (
      <article className="ticket" key={t.id}>
        <small>{t.code}</small>
        <h3>{t.title}</h3>
        <p>
          {t.status} · {t.priority}
        </p>
        <p>Prazo: {date(t.due_at)}</p>
        {overdue(t) && <span className="overdue">Prazo vencido</span>}
      </article>
    ));
  if (!user)
    return (
      <div className="login">
        <section>
          <div className="brand">
            <span className="brand-icon">✳</span>Nexo Assist
          </div>
          <div className="login-story">
            <small>Service desk de TI da Nexo</small>
            <h1>Seu problema de TI, resolvido em uma conversa.</h1>
            <p>
              Descreva o que está acontecendo. O assistente consulta seus
              chamados, busca na central de ajuda e chama um analista quando
              precisa.
            </p>
          </div>
          <div className="login-preview" aria-label="Exemplo de atendimento">
            <p>Meu notebook não conecta na VPN. Erro 809.</p>
            <div>
              <strong>Nexo Assist</strong>
              <small>Consultou chamados · Buscou na central de ajuda</small>
              <p>
                Encontrei um artigo sobre o erro 809. Qual versão do Windows
                você usa?
              </p>
            </div>
          </div>
        </section>
        <div className="sign-in">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              const data = Object.fromEntries(new FormData(e.currentTarget));
              void run(async () => {
                const u = await api<User>('/login', 'POST', data);
                setView(u.role === 'analyst' ? 'analyst' : 'chat');
                setUser(u);
              });
            }}
          >
            <h2>Entrar</h2>
            <p>Use seu e-mail corporativo e a senha da rede Nexo.</p>
            <label>
              E-mail corporativo
              <input
                name="email"
                type="email"
                autoComplete="username"
                required
              />
            </label>
            <label>
              Senha
              <input
                name="password"
                type="password"
                autoComplete="current-password"
                required
              />
            </label>
            <button disabled={busy}>Entrar</button>
            <p role="alert">{error}</p>
          </form>
          <footer>© 2026 Nexo · Service desk de TI</footer>
        </div>
      </div>
    );
  return (
    <div
      className={'layout ' + (user.role === 'analyst' ? 'analyst-layout' : '')}
    >
      <aside>
        <div className="brand">
          <span className="brand-icon" aria-label="Nexo Assist">
            ✳
          </span>
          <strong>
            Nexo <em>Assist</em>
          </strong>
        </div>
        {(user.role === 'employee'
          ? ['chat', 'tickets', 'profile']
          : ['analyst', 'profile']
        ).map((v) => (
          <button
            key={v}
            className={view === v ? 'active' : ''}
            onClick={() => {
              setView(v);
              setError('');
            }}
          >
            {
              {
                chat: 'Atendimento',
                tickets: 'Meus chamados',
                profile: 'Meu perfil',
                analyst: 'Conversas',
              }[v]
            }
          </button>
        ))}
        <div className="account">
          <span className="avatar">{initials(user.name || user.email)}</span>
          <div>
            <strong>{user.name || user.email}</strong>
            <small>{user.email}</small>
          </div>
        </div>
        <button
          onClick={() =>
            void run(async () => {
              await api('/logout', 'POST');
              setUser(null);
              setDetail(null);
              setConv(null);
              setMessages([]);
              setTickets([]);
              setQueue([]);
              setInput('');
            })
          }
        >
          Sair
        </button>
      </aside>
      <main>
        <header hidden={view === 'analyst'}>
          <div>
            <small>Service desk de TI</small>
            <strong>
              {view === 'chat'
                ? 'Atendimento'
                : view === 'tickets'
                  ? 'Meus chamados'
                  : view === 'profile'
                    ? 'Meu perfil'
                    : 'Conversas'}
            </strong>
          </div>
          <span className="online">
            {view === 'chat' && conv?.state === 'waiting'
              ? '● Aguardando atendente'
              : view === 'chat' && conv?.state === 'analyst'
                ? '● Atendimento humano'
                : '● Assistente online'}
          </span>
        </header>
        {error && <p role="alert">{error}</p>}
        {view === 'profile' && (
          <section className="profile-panel">
            <h2>Meu perfil</h2>
            <p>Seus dados de acesso ao service desk de TI.</p>
            <div>
              <small>Nome</small>
              <strong>{user.name}</strong>
            </div>
            <div>
              <small>E-mail corporativo</small>
              <strong>{user.email}</strong>
              <small>Gerenciado pela TI</small>
            </div>
            <div>
              <small>Senha</small>
              <p>
                Redefinição de senha ainda indisponível neste ambiente
                demonstrativo.
              </p>
            </div>
          </section>
        )}
        {view === 'tickets' && (
          <section>
            <h2>Meus chamados</h2>
            {ticketCards(tickets)}
          </section>
        )}
        {view === 'chat' && (
          <section className="chat-panel">
            <div className="chat-top">
              <span className="brand-icon">✳</span>
              <div>
                <strong>Nexo Assist</strong>
                <small>
                  {conv?.state === 'waiting'
                    ? 'Aguardando analista'
                    : conv?.state === 'analyst'
                      ? 'Atendimento humano'
                      : 'Assistente virtual de TI'}
                </small>
              </div>
              <button
                disabled={
                  busy || conv?.state === 'waiting' || conv?.state === 'analyst'
                }
                onClick={() =>
                  void run(async () => {
                    setEditing(false);
                    await api('/conversations', 'POST');
                    await loadChat();
                  })
                }
              >
                + Nova conversa
              </button>
            </div>
            <div className="history">
              {messages.length ? (
                history(messages)
              ) : (
                <div className="welcome">
                  <span className="brand-icon large">✳</span>
                  <h2>Como posso ajudar hoje?</h2>
                  <p>
                    Consulte seus chamados, tire dúvidas ou solicite suporte de
                    TI.
                  </p>
                  <div className="suggestions">
                    {[
                      'Quero consultar meus chamados',
                      'Como redefinir minha senha?',
                      'Preciso de um novo monitor para meu trabalho',
                    ].map((s) => (
                      <button key={s} onClick={() => void send(s)}>
                        {s}
                      </button>
                    ))}
                  </div>
                </div>
              )}
              {busy && (
                <p className="thinking" role="status">
                  Processando sua solicitação…
                </p>
              )}
              {conv?.draft && (
                <article className="draft-card">
                  <small>
                    {conv.draft.reopen_id
                      ? 'Reabertura'
                      : conv.draft.duplicate_id
                        ? 'Atualização'
                        : 'Novo chamado'}
                    {typeof draftDetails?.code === 'string'
                      ? ' · ' + draftDetails.code
                      : ''}{' '}
                    · Aguardando confirmação
                  </small>
                  {editing ? (
                    <form
                      onSubmit={(e) => {
                        e.preventDefault();
                        const data = Object.fromEntries(
                          new FormData(e.currentTarget),
                        );
                        void run(async () => {
                          await api(
                            '/conversations/' + conv.id + '/draft',
                            'PATCH',
                            data,
                          );
                          setEditing(false);
                          await loadChat();
                        });
                      }}
                    >
                      <label>
                        Título
                        <input
                          name="title"
                          defaultValue={conv.draft.title}
                          readOnly={Boolean(
                            conv.draft.duplicate_id || conv.draft.reopen_id,
                          )}
                          required
                          minLength={3}
                          maxLength={100}
                        />
                      </label>
                      <label>
                        Descrição
                        <textarea
                          name="description"
                          defaultValue={conv.draft.description}
                          required
                          minLength={
                            conv.draft.duplicate_id || conv.draft.reopen_id
                              ? 3
                              : 12
                          }
                          maxLength={2000}
                        />
                      </label>
                      <button disabled={busy}>Salvar edição</button>
                      <button type="button" onClick={() => setEditing(false)}>
                        Voltar
                      </button>
                    </form>
                  ) : (
                    <>
                      <h3>{conv.draft.title}</h3>
                      <p>{conv.draft.description}</p>
                    </>
                  )}
                  <div className="draft-fields">
                    <span>
                      Categoria
                      <strong>
                        {conv.draft.category} · {conv.draft.kind}
                      </strong>
                    </span>
                    <span>
                      Prioridade<strong>{conv.draft.priority}</strong>
                      {typeof draftDetails?.dueAt === 'string' && (
                        <small>Resposta até {date(draftDetails.dueAt)}</small>
                      )}
                    </span>
                    <span>
                      Afetados<strong>{conv.draft.affected}</strong>
                    </span>
                  </div>
                  <button
                    disabled={busy || editing}
                    onClick={() => void send('confirmar')}
                  >
                    Confirmar
                  </button>
                  <button
                    disabled={busy || editing}
                    onClick={() => setEditing(true)}
                  >
                    Editar
                  </button>
                  <button
                    disabled={busy}
                    onClick={() => {
                      setEditing(false);
                      void send('cancelar');
                    }}
                  >
                    Cancelar
                  </button>
                </article>
              )}
              <div ref={end} />
            </div>
            <form
              className="composer"
              onSubmit={(e) => {
                e.preventDefault();
                void send(input);
              }}
            >
              <textarea
                value={input}
                onChange={(e) => setInput(e.target.value)}
                disabled={busy || !conv || conv.state === 'closed'}
                aria-label="Mensagem"
                maxLength={2000}
                placeholder="Escreva para o Nexo…"
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.shiftKey) {
                    e.preventDefault();
                    void send(input);
                  }
                }}
              />
              <button
                disabled={
                  busy ||
                  !conv ||
                  conv.state === 'closed' ||
                  (conv?.state === 'agent' && (conv?.message_count ?? 0) >= 30)
                }
              >
                Enviar
              </button>
            </form>
            <div className="chat-footer">
              <small>
                As decisões do assistente podem ser consultadas nas respostas.
              </small>
              <small>
                {Math.min(conv?.message_count ?? 0, 30)}/30 mensagens com o
                assistente
              </small>
            </div>
          </section>
        )}
        {view === 'analyst' && (
          <section className="analyst">
            <div className="queue-list">
              <div className="queue-heading">
                <h2>Conversas</h2>
                <span className="online">● Disponível</span>
              </div>
              <input
                aria-label="Pesquisar conversa"
                placeholder="Pesquisar conversa ou chamado"
                value={filter}
                onChange={(e) => setFilter(e.target.value)}
              />
              <div className="queue-filters" aria-label="Filtrar conversas">
                {Object.entries({
                  all: 'Todas',
                  waiting: 'Para você',
                  agent: 'Com o assistente',
                  analyst: 'Minhas',
                }).map(([state, label]) => (
                  <button
                    key={state}
                    aria-pressed={queueFilter === state}
                    onClick={() => setQueueFilter(state)}
                  >
                    {label}
                  </button>
                ))}
              </div>
              {queue
                .filter(
                  (q) =>
                    (queueFilter === 'all' ||
                      (q.state === queueFilter &&
                        (queueFilter !== 'analyst' ||
                          q.analyst_id === user.id))) &&
                    [q.name, q.email, q.latest, q.codes, q.summary]
                      .join(' ')
                      .toLowerCase()
                      .includes(filter.trim().toLowerCase()),
                )
                .map((q) => (
                  <button
                    className="queue-item"
                    aria-pressed={detail?.id === q.id}
                    key={q.id}
                    onClick={() =>
                      void run(async () => {
                        setInput('');
                        setDetail(
                          await api<Detail>('/analyst/conversations/' + q.id),
                        );
                      })
                    }
                  >
                    <span className="avatar">{initials(q.name)}</span>
                    <span>
                      <strong>{q.name}</strong>
                      <small>{q.latest || q.email}</small>
                      <small className="state-pill">
                        {stateLabel[q.state]}
                      </small>
                    </span>
                  </button>
                ))}
              {queue.length === 0 && <p>Nenhuma conversa disponível.</p>}
            </div>
            {detail ? (
              <>
                <div className="analyst-conversation">
                  <div className="analyst-title">
                    <span className="avatar">{initials(detail.name)}</span>
                    <div>
                      <strong>{detail.name}</strong>
                      <small>{detail.email}</small>
                    </div>
                    <span className="state-pill">
                      {stateLabel[detail.state]}
                    </span>
                  </div>
                  <div className="analyst-history">
                    {detail.summary && (
                      <p className="case-summary">{detail.summary}</p>
                    )}
                    {history(detail.messages)}
                    <div ref={analystEnd} />
                  </div>
                  {(detail.state === 'waiting' ||
                    detail.state === 'analyst') && (
                    <div className="analyst-actions">
                      <div>
                        <strong>
                          {detail.state === 'waiting'
                            ? 'Aguardando atendimento'
                            : 'Atendimento humano'}
                        </strong>
                        <small>Assistente pausado</small>
                      </div>
                      {(detail.state === 'waiting'
                        ? ['agent', 'analyst']
                        : ['agent', 'closed']
                      ).map((state) => (
                        <button
                          key={state}
                          disabled={busy}
                          onClick={() =>
                            void run(async () => {
                              await api(
                                '/analyst/conversations/' +
                                  detail.id +
                                  '/state',
                                'POST',
                                { state },
                              );
                              setDetail(
                                state === 'closed'
                                  ? null
                                  : await api<Detail>(
                                      '/analyst/conversations/' + detail.id,
                                    ),
                              );
                              setQueue(await api<Queue[]>('/analyst/queue'));
                            })
                          }
                        >
                          {
                            {
                              analyst: 'Assumir atendimento',
                              agent: 'Devolver ao assistente',
                              closed: 'Encerrar atendimento',
                            }[state]
                          }
                        </button>
                      ))}
                    </div>
                  )}
                  {detail.state === 'analyst' &&
                    (!detail.analyst_id || detail.analyst_id === user.id) && (
                      <form
                        className="composer"
                        onSubmit={(e) => {
                          e.preventDefault();
                          void run(async () => {
                            await api(
                              '/analyst/conversations/' +
                                detail.id +
                                '/messages',
                              'POST',
                              { content: input },
                            );
                            setInput('');
                            await refresh();
                          });
                        }}
                      >
                        <textarea
                          aria-label="Responder ao funcionário"
                          placeholder="Responder ao funcionário…"
                          value={input}
                          onChange={(e) => setInput(e.target.value)}
                          maxLength={2000}
                        />
                        <button disabled={busy || !input.trim()}>Enviar</button>
                      </form>
                    )}
                </div>
                <div className="ticket-history">
                  <h3>Chamados de {detail.name.split(' ')[0]}</h3>
                  <small>
                    {
                      detail.tickets.filter(
                        (t) => !['Resolvido', 'Fechado'].includes(t.status),
                      ).length
                    }{' '}
                    abertos ·{' '}
                    {
                      detail.tickets.filter((t) =>
                        ['Resolvido', 'Fechado'].includes(t.status),
                      ).length
                    }{' '}
                    encerrados
                  </small>
                  {relatedTicket && (
                    <section>
                      <h4>Desta conversa</h4>
                      {ticketCards([relatedTicket])}
                    </section>
                  )}
                  <h4>{relatedTicket ? 'Outros chamados' : 'Histórico de chamados'}</h4>
                  {ticketCards(detail.tickets.filter(ticket => ticket.id !== relatedTicket?.id))}
                </div>
              </>
            ) : (
              <div className="analyst-empty">
                Selecione uma conversa para ver o atendimento.
              </div>
            )}
          </section>
        )}
      </main>
    </div>
  );
}
createRoot(document.getElementById('root')!).render(<App />);
