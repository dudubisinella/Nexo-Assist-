import { decide } from './agent.js';
import { store } from './store.js';

export function httpError(status: number, message: string) {
  return Object.assign(new Error(message), { status });
}

export function processTurn(id: number, owner: number, content: string) {
  return store.atomic(() => {
    const conversation = store.conversation(id, owner);
    if (!conversation) throw httpError(404, 'Conversa não encontrada');
    if (conversation.state === 'closed')
      throw httpError(409, 'Conversa encerrada');
    if (conversation.state === 'agent' && conversation.message_count >= 30) {
      throw httpError(429, 'Limite de 30 mensagens atingido');
    }
    const employeeMessage = store.message(id, 'user', content);
    if (conversation.state !== 'agent')
      return {
        message: employeeMessage,
        conversation: store.conversation(id, owner),
      };

    const decision = decide(content, conversation);
    if (decision.draft !== undefined)
      store.change(id, { draft: decision.draft });
    if (decision.transfer) {
      const subjects = store
        .messages(id)
        .filter((message) => message.role === 'user')
        .slice(-4)
        .map((message) => message.content.slice(0, 200))
        .join(' · ');
      const code = decision.trace.details?.code;
      const summary = [
        typeof code === 'string' ? code : '',
        decision.trace.reason,
        subjects,
      ]
        .filter(Boolean)
        .join(' · ');
      store.change(id, { state: 'waiting', summary });
    }
    const message = store.message(id, 'agent', decision.text, decision.trace);
    return { message, conversation: store.conversation(id, owner) };
  });
}
