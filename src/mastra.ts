import { Agent } from '@mastra/core/agent';
import { createTool } from '@mastra/core/tools';
import { z } from 'zod';
import { processTurn } from './chat.js';
import { searchArticles } from './agent.js';

// This tool is called by the authenticated API. It is never exposed to a model.
const serviceDeskTurn = createTool({
  id: 'processar-atendimento',
  description:
    'Aplica as políticas do service desk e registra uma interação autenticada.',
  inputSchema: z.object({
    id: z.number().int().positive(),
    owner: z.number().int().positive(),
    content: z.string().min(1).max(2000),
  }),
  outputSchema: z.custom<ReturnType<typeof processTurn>>(),

  execute: async ({ id, owner, content }) => processTurn(id, owner, content),
});

export async function runServiceDeskTurn(
  id: number,
  owner: number,
  content: string,
) {
  const result = await serviceDeskTurn.execute!({ id, owner, content });
  if (!result || !('conversation' in result))
    throw new Error('Resposta inválida da ferramenta de atendimento');
  return result;
}

const knowledgeTool = createTool({
  id: 'buscar-artigo',
  description: 'Recupera um artigo da central de ajuda a partir do título.',
  inputSchema: z.object({ title: z.string().min(1).max(120) }),
  execute: async ({ title }) => {
    const article = searchArticles(title);
    return article ? { title: article.title, content: article.content } : null;
  },
});

export async function enhanceKnowledge(
  article: string,
  fallback: string,
): Promise<string> {
  if (!process.env.OPENAI_API_KEY) return fallback;
  try {
    const agent = new Agent({
      id: 'nexo-knowledge',
      name: 'Nexo Assist - Central de Ajuda',
      instructions:
        'Consulte buscarArtigo pelo título e resuma somente o artigo obtido. Não adicione procedimentos. Escreva em português brasileiro.',
      model: 'openai/gpt-4o-mini',
      tools: { buscarArtigo: knowledgeTool },
    });
    const result = await agent.generate(`Resuma o artigo "${article}".`, {
      maxSteps: 2,
      abortSignal: AbortSignal.timeout(4000),
    });
    return result.toolResults.length > 0 && result.text.trim()
      ? result.text
      : fallback;
  } catch {
    return fallback;
  }
}
