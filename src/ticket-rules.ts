import { classify, duplicate } from './policy.js';
import type { Ticket, TicketDraft } from './types.js';

export const isOpen = (ticket: Ticket) =>
  !['Resolvido', 'Fechado'].includes(ticket.status);
export const canReopen = (ticket: Ticket, now = Date.now()) =>
  ticket.status === 'Resolvido' &&
  now - Date.parse(ticket.updated_at) <= 7 * 86400000;
export const isOverdue = (ticket: Ticket, now = Date.now()) =>
  isOpen(ticket) && Date.parse(ticket.due_at) < now;

export function matchTicket(draft: TicketDraft, tickets: Ticket[]) {
  const matches = tickets.filter(
    (ticket) =>
      ticket.kind === draft.kind &&
      ticket.category === draft.category &&
      duplicate(
        draft.title + ' ' + draft.description,
        ticket.title + ' ' + ticket.description,
      ),
  );
  return matches.find(isOpen) ?? matches.find((ticket) => canReopen(ticket));
}

export function classifyDraft(
  title: string,
  description: string,
  tickets: Ticket[],
): TicketDraft {
  const draft = { title, description, ...classify(title + ' ' + description) };
  const ticket = matchTicket(draft, tickets);
  if (!ticket) return draft;
  return {
    ...draft,
    ...(isOpen(ticket)
      ? { duplicate_id: ticket.id }
      : { reopen_id: ticket.id }),
  };
}

export function ticketCode(text: string) {
  const match = text.match(/\b(INC|REQ)[ -]?(\d+)\b/i);
  return match ? match[1]!.toUpperCase() + '-' + match[2] : undefined;
}
