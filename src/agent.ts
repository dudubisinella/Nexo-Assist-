import { classify, deadline, normalize } from './policy.js';
import { store } from './store.js';
import { ticketService, LegacyUnavailable } from './ticket-service.js';
import {
  canReopen,
  classifyDraft,
  isOpen,
  isOverdue,
  matchTicket,
  ticketCode,
} from './ticket-rules.js';
import type { Conversation, Ticket, TicketDraft, Trace } from './types.js';

interface Decision {
  text: string;
  trace: Trace;
  draft?: TicketDraft | null;
  transfer?: boolean;
}

const answer = (
  text: string,
  intent: string,
  actions: string[],
  reason: string,
  confidence = 1,
  details?: Record<string, unknown>,
  change?: Pick<Decision, 'draft' | 'transfer'>,
): Decision => ({
  text,
  trace: { intent, actions, reason, confidence, details },
  ...change,
});

const formatDate = (date: Date) =>
  date.toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo' });
const ticketLine = (ticket: Ticket) =>
  `${ticket.code} — ${ticket.title} | ${ticket.status} | Prioridade ${ticket.priority} | Prazo ${formatDate(new Date(ticket.due_at))}${isOverdue(ticket) ? ' (VENCIDO)' : ''}`;

export function searchArticles(text: string) {
  const words = new Set(
    normalize(text)
      .split(' ')
      .filter((word) => word.length >= 3),
  );
  return store
    .articles()
    .map((article) => ({
      ...article,
      score: [
        ...new Set(
          normalize(article.title + ' ' + article.keywords).split(' '),
        ),
      ].filter((word) => words.has(word)).length,
    }))
    .sort((a, b) => b.score - a.score)
    .find((article) => article.score > 0);
}

function handoff(
  text: string,
  reason: string,
  confidence = 1,
  details?: Record<string, unknown>,
) {
  return answer(
    text,
    'transfer',
    ['registrar contexto', 'enfileirar transferência', 'pausar assistente'],
    reason,
    confidence,
    details,
    { transfer: true, draft: null },
  );
}

function propose(draft: TicketDraft, ticket?: Ticket) {
  const operation = draft.reopen_id
    ? 'reabrir'
    : draft.duplicate_id
      ? 'atualizar'
      : 'criar';
  const target = ticket ? ` ${ticket.code}` : '';
  const due = deadline(new Date(), draft.priority);
  return answer(
    `Revise o rascunho para ${operation}${target}. Prazo estimado: ${formatDate(due)} (horário de Brasília). Digite **confirmar** ou **cancelar**.`,
    'ticket_draft',
    [
      'classificar solicitação',
      'verificar duplicidade',
      'calcular SLA',
      'montar rascunho',
    ],
    'A gravação depende da confirmação explícita.',
    1,
    { operation, code: ticket?.code, dueAt: due.toISOString() },
    { draft },
  );
}

function confirm(c: Conversation) {
  const draft = c.draft;
  if (!draft)
    return answer(
      'Nenhum rascunho aguarda confirmação.',
      'confirm',
      [],
      'Rascunho ausente.',
    );
  const targetId = draft.duplicate_id ?? draft.reopen_id;
  const target = targetId ? ticketService.get(targetId, c.user_id) : undefined;
  if (
    targetId &&
    (!target || (draft.reopen_id ? !canReopen(target) : !isOpen(target)))
  ) {
    return answer(
      'O chamado mudou desde a revisão. Descreva a solicitação novamente para revisar os dados atuais.',
      'ticket_changed',
      ['verificar estado atual'],
      'O estado do chamado mudou depois da proposta.',
      1,
      undefined,
      { draft: null },
    );
  }
  if (!target) {
    const match = matchTicket(draft, ticketService.list(c.user_id));
    if (match) {
      return propose(
        {
          ...draft,
          ...(isOpen(match)
            ? { duplicate_id: match.id }
            : { reopen_id: match.id }),
        },
        match,
      );
    }
  }
  const ticket = target
    ? ticketService.update(target, draft.description, Boolean(draft.reopen_id))
    : ticketService.create(c.user_id, draft);
  const action = draft.reopen_id
    ? 'reaberto'
    : target
      ? 'atualizado'
      : 'criado';
  return answer(
    `Chamado ${action} com sucesso.\n${ticketLine(ticket)}`,
    'ticket_write',
    ['validar confirmação e propriedade', `chamado ${action}`],
    'Operação confirmada pelo funcionário autenticado.',
    1,
    { code: ticket.code },
    { draft: null },
  );
}

function query(input: string, owner: number) {
  const code = ticketCode(input);
  const ticket = code ? ticketService.byCode(code, owner) : undefined;
  const open = code
    ? ticket
      ? [ticket]
      : []
    : ticketService.list(owner).filter(isOpen);
  if (!open.length)
    return answer(
      'Não encontrei chamados seus para esta consulta.',
      'ticket_query',
      ['consultar chamados do proprietário'],
      'Nenhum registro autorizado encontrado.',
    );
  if (!ticket)
    return answer(
      'Selecione o chamado que deseja consultar:',
      'ticket_query',
      ['consultar chamados abertos'],
      'Listagem limitada ao funcionário autenticado.',
      1,
      { codes: open.map((item) => item.code) },
    );
  const overdue = isOverdue(ticket);
  return answer(
    ticketLine(ticket) +
      (overdue ? '\nO prazo venceu. Quer que eu chame um analista?' : ''),
    'ticket_query',
    ['consultar chamado do proprietário', 'verificar SLA'],
    overdue
      ? 'Chamado vencido pode ser encaminhado ao analista.'
      : 'Status e prazo recuperados do serviço.',
    1,
    {
      code,
      codes: [code],
      ...(overdue
        ? { options: ['Falar com um analista', `Complementar ${code}`] }
        : {}),
    },
  );
}

function update(
  input: string,
  owner: number,
  context?: Record<string, unknown>,
) {
  const code =
    ticketCode(input) ??
    (typeof context?.code === 'string' ? context.code : undefined);
  const parseDetails = (text: string) =>
    text
      .replace(/\b(?:INC|REQ)[ -]?\d+\b/i, '')
      .replace(
        /^(?:(?:quero |preciso )?(?:atualizar|complementar|reabrir|adicionar informações?)(?:\s+(?:o )?chamado)?)(?=\s|[,:.]|$)/i,
        '',
      )
      .replace(/^[\s,:.]+|[\s,:.]+$/g, '');
  const details =
    parseDetails(input) ||
    (typeof context?.pendingDetails === 'string' ? context.pendingDetails : '');
  if (!code)
    return answer(
      'Informe o número do chamado e a informação a acrescentar.',
      'clarify_update',
      ['solicitar número'],
      'Identificador obrigatório para atualização.',
      1,
      { pendingDetails: details },
    );
  const ticket = ticketService.byCode(code, owner);
  if (!ticket)
    return answer(
      'Esse chamado não foi encontrado entre os seus.',
      'ticket_update',
      ['validar propriedade'],
      'Nenhum registro autorizado encontrado.',
    );
  if (!isOpen(ticket) && !canReopen(ticket)) {
    return answer(
      'O chamado está encerrado ou fora da janela de reabertura de 7 dias.',
      'ticket_update',
      ['verificar janela de reabertura'],
      'O chamado não pode ser alterado.',
    );
  }
  if (!details)
    return answer(
      'Qual informação deseja acrescentar?',
      'clarify_update',
      ['solicitar complemento'],
      'A descrição da atualização é obrigatória.',
      1,
      { code },
    );
  return propose(
    {
      title: ticket.title,
      description: details,
      kind: ticket.kind,
      category: ticket.category,
      priority: ticket.priority,
      affected: ticket.affected,
      ...(isOpen(ticket)
        ? { duplicate_id: ticket.id }
        : { reopen_id: ticket.id }),
    },
    ticket,
  );
}

function decideInternal(text: string, c: Conversation): Decision {
  const input = text.trim();
  const normalized = normalize(input);
  const previous = store.messages(c.id).at(-2);
  const lastTrace = previous?.role === 'agent' ? previous.trace : undefined;
  const context =
    lastTrace?.intent === 'legacy_unavailable'
      ? (lastTrace.details?.previous as Trace | undefined)
      : lastTrace;
  if (
    /^(confirmar|confirmo|sim|pode criar|pode atualizar|pode abrir)$/.test(
      normalized,
    )
  )
    return confirm(c);
  if (
    /^(cancelar|nao|nao confirmar|nao obrigado|nao obrigada)$/.test(normalized)
  ) {
    return answer(
      c.draft
        ? 'Rascunho descartado. Nenhum chamado foi alterado.'
        : 'Tudo bem. Como mais posso ajudar?',
      'cancel',
      ['encerrar confirmação'],
      'O funcionário recusou a ação.',
      1,
      undefined,
      { draft: null },
    );
  }
  if (
    /\b(analista|atendente|humano)\b/.test(normalized) &&
    /^(analista|atendente|humano)$|falar|chame|chamar|quero|transfira|atendimento/.test(
      normalized,
    )
  ) {
    return handoff(
      'Encaminhei sua conversa para um analista. O assistente ficará pausado.',
      'Transferência solicitada pelo funcionário.',
      1,
      { code: context?.details?.code },
    );
  }
  if (
    /\b(rh|salario|ferias|financeiro|beneficios|limpeza|facilities)\b/.test(
      normalized,
    ) &&
    !/\b(acesso|senha|sistema|software|sharepoint|chamado)\b/.test(normalized)
  ) {
    return answer(
      'Esse assunto está fora do escopo de TI. Entre em contato com o setor responsável.',
      'out_of_scope',
      ['verificar escopo'],
      'Solicitação de outro setor.',
    );
  }
  if (/^(oi|ola|bom dia|boa tarde|boa noite|ajuda)$/.test(normalized)) {
    return answer(
      'Olá! Posso consultar chamados, tirar dúvidas e registrar solicitações de TI.',
      'greeting',
      ['identificar saudação'],
      'Nenhuma consulta externa necessária.',
    );
  }
  if (c.draft) {
    return answer(
      'Revise o rascunho pendente. Digite **confirmar** ou **cancelar**.',
      'pending_confirmation',
      ['preservar rascunho'],
      'A decisão de escrita ainda está pendente.',
    );
  }
  if (
    /\b(atualizar|complementar|adicionar informa|reabrir)/.test(normalized) ||
    context?.intent === 'clarify_update'
  ) {
    return update(input, c.user_id, context?.details);
  }
  if (
    /\b(status|andamento|meus chamados|meu chamado|consultar chamado|chamados abertos)\b/.test(
      normalized,
    ) ||
    /^\s*(inc|req)[ -]?\d+/i.test(input)
  ) {
    return query(input, c.user_id);
  }
  if (
    /^(como|onde|qual|duvida|ajuda com)\b|horario|o que fazer/.test(normalized)
  ) {
    const article = searchArticles(input);
    return article
      ? answer(
          `${article.title}\n\n${article.content}\n\nSe precisar de suporte, descreva o problema.`,
          'knowledge',
          ['buscar artigo', 'responder com base documental'],
          `Artigo selecionado: ${article.title}.`,
          Math.min(0.95, 0.65 + article.score * 0.1),
          { article: article.title },
        )
      : handoff(
          'Não encontrei uma orientação na central de ajuda. Encaminhei sua conversa para um analista.',
          'A busca na base de conhecimento não retornou evidência suficiente.',
          0.3,
        );
  }

  const priorIssue =
    context?.intent === 'clarify' ? context.details?.issue : undefined;
  const issue =
    typeof priorIssue === 'string' ? priorIssue + ' — ' + input : input;
  const classification = classify(issue);
  if (classification.priority === 'Crítica') {
    return handoff(
      'Identifiquei um incidente crítico. Encaminhei o caso para atendimento humano.',
      'Uma equipe ou a empresa está impedida de trabalhar.',
      1,
      { classification },
    );
  }
  if (/^(nao sei|desconheco)$/.test(normalized) && priorIssue) {
    return handoff(
      'Encaminhei para um analista avaliar o impacto.',
      'O impacto não pôde ser confirmado.',
      0.4,
    );
  }
  if (issue.length < 12 || classification.category === 'Outros') {
    if (priorIssue)
      return handoff(
        'Vou chamar um analista para ajudar a entender o caso.',
        'Classificação inconclusiva após pedir mais informações.',
        0.4,
        { classification },
      );
    return answer(
      'Qual sistema ou equipamento está envolvido e o que está acontecendo?',
      'clarify',
      ['solicitar detalhes'],
      'Descrição insuficiente para classificar.',
      0.5,
      { issue },
    );
  }
  if (
    !/\b(so eu|somente eu|apenas eu|minha equipe|equipe|setor|departamento|toda a empresa|meu trabalho)\b/.test(
      normalize(issue),
    )
  ) {
    return answer(
      'Quem está sendo afetado? Se houver um compromisso em risco, informe também quando.',
      'clarify',
      ['coletar impacto e urgência'],
      'Esses dados definem a prioridade e o SLA.',
      1,
      {
        issue,
        options: ['Só eu', 'Minha equipe', 'Toda a empresa', 'Não sei'],
      },
    );
  }
  const tickets = ticketService.list(c.user_id);
  const draft = classifyDraft(
    (typeof priorIssue === 'string' ? priorIssue : input).slice(0, 100),
    issue,
    tickets,
  );
  return propose(
    draft,
    tickets.find(
      (ticket) => ticket.id === (draft.duplicate_id ?? draft.reopen_id),
    ),
  );
}

export function decide(text: string, conversation: Conversation): Decision {
  try {
    return decideInternal(text, conversation);
  } catch (error) {
    if (!(error instanceof LegacyUnavailable)) throw error;
    const last = store.messages(conversation.id).at(-2)?.trace;
    const previous =
      last?.intent === 'legacy_unavailable' ? last.details?.previous : last;
    return answer(
      'O serviço de chamados está temporariamente indisponível. Aguarde alguns segundos e tente novamente.',
      'legacy_unavailable',
      ['consultar serviço legado', 'preservar contexto'],
      'A falha ocorreu antes da gravação do chamado.',
      1,
      { previous },
    );
  }
}
