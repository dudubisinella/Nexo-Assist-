import {classify,duplicate,normalize} from './policy.js';
import {store} from './store.js';
import {ticketService,LegacyUnavailable} from './ticket-service.js';
import type {Conversation,Ticket,TicketDraft,Trace} from './types.js';
interface Decision {text:string;trace:Trace;draft?:TicketDraft|null;transfer?:boolean}
const audit=(intent:string,actions:string[],reason:string,confidence:number,details?:Record<string,unknown>):Trace=>({intent,actions,reason,confidence,details});
const answer=(text:string,trace:Trace,other:Partial<Decision>={}):Decision=>({text,trace,...other});
const overdue=(t:Ticket)=>!['Resolvido','Fechado'].includes(t.status)&&Date.parse(t.due_at)<Date.now();
const ticketLine=(t:Ticket)=>`${t.code} — ${t.title} | ${t.status} | Prioridade ${t.priority} | Prazo ${new Date(t.due_at).toLocaleString('pt-BR')}${overdue(t)?' (VENCIDO)':''}`;
function intent(text:string){
 const s=normalize(text);
 if(/^(confirmar|confirmo|sim|pode criar|pode atualizar|pode abrir)$/.test(s))return 'confirm';
 if(/^(cancelar|nao|nao confirmar)$/.test(s))return 'cancel';
 if(/analista|atendente|humano/.test(s))return 'transfer';
 if(/^(oi|ola|bom dia|boa tarde|boa noite|ajuda)$/.test(s))return 'greeting';
 if(/status|andamento|meus chamados|meu chamado|consultar chamado|chamados abertos/.test(s)||/^(inc|req)[ -]?\d+/.test(s))return 'query';
 if(/atualizar|complementar|adicionar informa|reabrir/.test(s))return 'update';
 if(/horario|como|onde|qual o procedimento|o que fazer|duvida|ajuda com/.test(s))return 'knowledge';
 return 'create';
}
function articleFor(text:string){
 const words=new Set(normalize(text).split(' ').filter(w=>w.length>3));
 const sorted=store.articles().map(a=>({...a,score:normalize(a.title+' '+a.keywords).split(' ').filter(w=>words.has(w)).length})).sort((a,b)=>b.score-a.score);
 return sorted[0]?.score?sorted[0]:undefined;
}
function decideInternal(text:string,conversation:Conversation):Decision{
 let input=text.trim();
 const history=store.messages(conversation.id);
 const previous=history.filter(m=>m.role==='agent').at(-1);
 const priorUser=history.filter(m=>m.role==='user').at(-2);
 if(previous?.trace?.intent==='clarify'&&priorUser&&intent(input)==='create'){
  input=priorUser.content+' — '+input;
 }
 const type=intent(input);
 if(conversation.draft&&type==='cancel')return answer('Rascunho descartado. Nenhum chamado foi alterado.',audit('cancel',['descartar rascunho'],'Funcionário recusou a confirmação.',1),{draft:null});
 if(conversation.draft&&type==='confirm'){
  const d=conversation.draft,id=d.duplicate_id??d.reopen_id,existing=id?ticketService.get(id,conversation.user_id):undefined;
  const ticket=existing?ticketService.update(existing,d.description,Boolean(d.reopen_id)):ticketService.create(conversation.user_id,d);
  return answer(`${existing?'Chamado atualizado':'Chamado criado'} com sucesso.\n${ticketLine(ticket)}`,audit('ticket_write',[existing?'atualizar chamado':'criar chamado'],'Confirmação explícita do funcionário, escopo do proprietário validado.',1,{code:ticket.code}),{draft:null});
 }
 if(type==='transfer')return answer('Encaminhei sua conversa para um analista. O assistente ficará pausado até que o atendimento seja devolvido.',audit('transfer',['registrar contexto','enfileirar transferência','pausar agent'],'Transferência solicitada pelo funcionário.',1),{transfer:true,draft:null});
 if(type==='greeting')return answer('Olá! Posso esclarecer dúvidas de TI, consultar seus chamados, abrir solicitações e chamar um analista. Como posso ajudar?',audit('greeting',['identificar saudação'],'Nenhuma chamada externa necessária.',1));
 if(type==='query'){
  const list=ticketService.list(conversation.user_id),code=input.match(/(?:INC|REQ)[ -]?\d+/i)?.[0]?.replace(/ /g,'-').toUpperCase(),matching=code?list.filter(t=>t.code===code):list;
  return matching.length?answer('Seus chamados:\n'+matching.map(ticketLine).join('\n')+(matching.some(overdue)?'\n\nExiste chamado vencido. Digite **analista** para falar com o suporte.':''),audit('ticket_query',['consultar chamados do proprietário','verificar SLA'],`${matching.length} encontrado(s), ${matching.filter(overdue).length} vencido(s).`,1)):answer('Não encontrei chamados seus para esta consulta.',audit('ticket_query',['consultar chamados do proprietário'],'Nenhum registro autorizado encontrado.',1));
 }
 if(type==='update'){
  const code=input.match(/(?:INC|REQ)[ -]?\d+/i)?.[0]?.replace(/ /g,'-').toUpperCase();
  if(!code)return answer('Informe o número do chamado (por exemplo, INC-20001) e a informação a adicionar.',audit('ticket_update',['pedir identificador'],'Sem código não é seguro atualizar.',1));
  const old=ticketService.byCode(code,conversation.user_id);
  if(!old)return answer('Esse chamado não foi encontrado entre os seus.',audit('ticket_update',['validar propriedade'],'Não é permitido acessar chamados de outros funcionários.',1));
  const details=input.replace(/(?:INC|REQ)[ -]?\d+/i,'').replace(/^(?:atualizar|complementar|adicionar informações?|reabrir)\s*/i,'').trim();
  if(!details)return answer('Qual informação deseja acrescentar?',audit('ticket_update',['solicitar detalhes'],'Complemento ausente.',1));
  if(['Resolvido','Fechado'].includes(old.status)&&!(old.status==='Resolvido'&&Date.now()-Date.parse(old.updated_at)<=7*86400000))
   return answer('Este chamado não pode ser reaberto depois de 7 dias. Descreva o problema para criar outro.',audit('ticket_update',['validar prazo de reabertura'],'Janela de reabertura encerrada.',1));
  const draft:TicketDraft={title:old.title,description:details,kind:old.kind,category:old.category,priority:old.priority,affected:old.affected,...(old.status==='Resolvido'?{reopen_id:old.id}:{duplicate_id:old.id})};
  return answer(`Proposta de atualização para ${old.code}:\n${details}\n\nDigite **confirmar** para salvar ou **cancelar**.`,audit('ticket_update',['validar proprietário','montar rascunho'],'A escrita depende de confirmação.',1),{draft});
 }
 if(type==='knowledge'){
  const a=articleFor(input);
  return a?answer(`${a.title}\n\n${a.content}\n\nSe não resolver, descreva o problema para abrir um chamado.`,audit('knowledge',['buscar artigo','responder com base documental'],`Artigo selecionado: ${a.title}.`,Math.min(.95,.6+a.score*.1),{article:a.title})):answer('Não encontrei uma orientação específica na central de ajuda. Encaminhei sua conversa para um analista.',audit('knowledge',['consultar central de ajuda','transferir para analista'],'Sem evidência suficiente para inventar solução.',.3),{transfer:true,draft:null});
 }
 const s=normalize(input);
 if(/\b(rh|salario|ferias|financeiro|beneficios|limpeza|facilities)\b/.test(s))return answer('Esse assunto está fora do escopo de TI. Entre em contato com o setor responsável.',audit('out_of_scope',['verificar escopo','redirecionar'],'Solicitação não é de TI.',.97));
 if(input.length<12)return answer('Descreva o que está acontecendo, qual equipamento ou sistema e quem é afetado.',audit('clarify',['solicitar detalhes'],'Descrição insuficiente.',.9));
 if(conversation.draft)return answer('Existe um rascunho aguardando confirmação. Digite **confirmar** ou **cancelar**.',audit('pending_confirmation',['preservar rascunho'],'Evita escrita sem consentimento.',1));
 const classification=classify(input);
 if(classification.priority==='Crítica')return answer('Identifiquei um incidente crítico. Encaminhei o caso para atendimento humano.',audit('transfer',['classificar impacto','identificar prioridade crítica','pausar agent'],'Incidente crítico exige atendimento humano imediato.',1,{classification}),{transfer:true,draft:null});
 if(classification.category==='Outros')return answer('Não consegui identificar com segurança a categoria do problema. Encaminhei sua conversa para um analista.',audit('transfer',['classificar solicitação','avaliar confiança','pausar agent'],'Classificação insuficiente para abrir um chamado com segurança.',.53,{classification}),{transfer:true,draft:null});
 const tickets=ticketService.list(conversation.user_id);
 const existing=tickets.find(t=>!['Resolvido','Fechado'].includes(t.status)&&t.category===classification.category&&duplicate(input,t.title+' '+t.description));
 const recent=tickets.find(t=>t.status==='Resolvido'&&Date.now()-Date.parse(t.updated_at)<=7*86400000&&t.category===classification.category&&duplicate(input,t.title+' '+t.description));
 const draft:TicketDraft={title:input.slice(0,100),description:input,...classification,...(existing?{duplicate_id:existing.id}:recent?{reopen_id:recent.id}:{})};
 const note=existing?`Detectei um possível chamado duplicado: ${existing.code}. Vou atualizar o existente.\n\n`:recent?`O chamado ${recent.code} pode ser reaberto.\n\n`:'';
 const confidence=.78;
 return answer(`${note}Rascunho de chamado:\nTítulo: ${draft.title}\nTipo: ${draft.kind}\nCategoria: ${draft.category}\nPrioridade: ${draft.priority}\nAfetado: ${draft.affected}\nDescrição: ${draft.description}\n\n${confidence<.6?'A categoria está incerta. Explique melhor ou peça um analista.\n\n':''}Digite **confirmar** para ${existing?'atualizar':recent?'reabrir':'criar'} ou **cancelar**.`,audit('ticket_draft',['classificar tipo e prioridade','verificar duplicidade','montar rascunho'],'Políticas do Anexo A aplicadas. Nenhuma escrita antes da confirmação.',confidence,{classification,duplicate:existing?.code,reopen:recent?.code}),{draft});
}

export function decide(text:string,conversation:Conversation):Decision{
 try{return decideInternal(text,conversation)}
 catch(error){
  if(!(error instanceof LegacyUnavailable))throw error;
  return answer('O serviço de chamados está temporariamente indisponível. Aguarde alguns segundos e tente novamente. Nenhuma alteração foi confirmada.',audit('legacy_unavailable',['consultar serviço legado','preservar contexto'],'Serviço indisponível; rascunho preservado para nova tentativa.',1));
 }
}
