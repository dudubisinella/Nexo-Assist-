import type {Trace} from './types.js';
/**
 * Mastra enriches knowledge-base answers, but never authorizes writes.
 * The deterministic policy engine remains authoritative for ticket mutations.
 */
export async function enhanceKnowledge<T extends {text:string;trace:Trace}>(input:string,decision:T):Promise<T>{
 if(!process.env.OPENAI_API_KEY||decision.trace.intent!=='knowledge'||decision.trace.confidence<.5)return decision;
 try{
  const {Agent}=await import('@mastra/core/agent');
  const agent=new Agent({
   id:'nexo-knowledge',
   name:'Nexo Assist - Central de Ajuda',
   instructions:'Você auxilia funcionários apenas com TI. Reescreva de forma objetiva o conteúdo da central de ajuda fornecido no prompt, sem adicionar fatos ou procedimentos. Não invente políticas. Não crie, atualize ou consulte chamados. Se as fontes forem insuficientes, mantenha a orientação original. Responda em português brasileiro.',
   model:'openai/gpt-4o-mini'
  });
  const generated=await agent.generate('PERGUNTA DO FUNCIONÁRIO:\n'+input+'\n\nCONTEÚDO AUTORIZADO DA CENTRAL DE AJUDA:\n'+decision.text+'\n\nForneça uma resposta curta, baseada somente no conteúdo autorizado.');
  if(!generated.text?.trim())return decision;
  return {...decision,text:generated.text,trace:{...decision.trace,actions:[...decision.trace.actions,'gerar resposta com Mastra'],reason:decision.trace.reason+' Texto reformulado com Mastra sob restrição de conteúdo da base.',details:{...decision.trace.details,model:'openai/gpt-4o-mini'}}};
 }catch(error){
  console.error('Mastra indisponível; usando fallback determinístico.',error instanceof Error?error.message:'erro desconhecido');
  return {...decision,trace:{...decision.trace,actions:[...decision.trace.actions,'fallback sem LLM'],reason:decision.trace.reason+' Resposta original preservada após falha do provedor.'}};
 }
}
