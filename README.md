# Nexo Assist — Agent do Service Desk de TI

Primeira entrega funcional do desafio técnico Nexo Assist, baseada no PRD v5.

## Rodar localmente

**Node.js 22+** e npm:

```bash
git clone https://github.com/dudubisinella/Nexo-Assist-.git
cd Nexo-Assist-
git checkout feat/mvp-service-desk
npm install
cp .env.example .env
npm run dev
```

Abra **http://localhost:3000**.

Usuários de exemplo (qualquer senha não vazia, conforme o desafio):

| Perfil | E-mail |
| --- | --- |
| Funcionário | `ana@nexo.com.br` |
| Funcionário | `bruno@nexo.com.br` |
| Funcionário | `carla@nexo.com.br` |
| Analista | `marcos@nexo.com.br` |

Para testar os checks:
```bash
npm run typecheck
npm test
```

## Docker (ambiente local)

Com Docker e Compose v2 instalados, copie `.env.example` para `.env`, ajuste `SESSION_SECRET` e execute:

```bash
docker compose up --build
```

Acesse http://localhost:3000. O banco persiste no volume `nexo-data`. Use `docker compose down` para parar sem apagar dados. O login é demonstrativo; a porta é publicada somente em localhost. A imagem executa typecheck e testes durante o build. A chave OpenAI continua opcional.

## Arquitetura

```text
public/            UI: login, chat, meus chamados e console do analista
src/server.ts      API HTTP, rotas e validação Zod
src/auth.ts        Sessão assinada em cookie HttpOnly
src/agent.ts       Orquestração, decisões e rastros auditáveis
src/mastra.ts      Agente Mastra opcional para central de ajuda
src/policy.ts      Regras de classificação, SLA e similaridade
src/store.ts       Serviço de chamados isolado + persistência SQLite
src/types.ts       Contratos TypeScript
```

### Fluxo das decisões

1. O funcionário faz login com e-mail corporativo de demonstração. A API gera uma sessão assinada de 8 horas.
2. A mensagem é analisada pelo orquestrador, que identifica **consulta, abertura, atualização, dúvida, saudação ou transferência**.
3. O serviço de chamados consulta apenas os dados do funcionário autenticado.
4. Ao abrir chamado, aplica a política do Anexo A: INC/REQ, categoria, prioridade, pessoas afetadas, SLAs e prevenção de duplicidade.
5. A API apresenta um **rascunho**. A escrita acontece somente depois de `confirmar`. `cancelar` não altera nenhum chamado.
6. A transferência grava um resumo, muda o estado para `waiting` e pausa as respostas do assistente; o analista pode assumir, responder, devolver ao agent ou encerrar.
7. Cada resposta persiste um **rastro de decisão** com intenção, ações executadas, justificativa, nível de confiança e metadados. O rastro é exibido acima da mensagem, em um painel expansível.

As conversas, mensagens, chamados e estados são persistidos em SQLite. A central de ajuda é populada com oito artigos, e os dados iniciais incluem chamados abertos, vencidos, resolvidos recentemente e de outros funcionários.

### Escolha do modelo / Mastra

O projeto inclui **Mastra** (`@mastra/core`) com modelo `openai/gpt-4o-mini` para **reformular respostas fundamentadas em artigos existentes**. Para habilitar, configure `OPENAI_API_KEY` no `.env`. Sem chave, o sistema continua a funcionar com respostas determinísticas. Chamadas ao modelo nunca autorizam escrita de chamados.

Essa abordagem permite testar o MVP sem chave nem custo de tokens e manter decisões com efeitos colaterais verificáveis. É um trade-off: a interpretação de linguagem natural para ações ainda usa heurísticas, e o Mastra atualmente complementa a etapa de conhecimento, não dirige todo o fluxo.

## Regras de negócio atendidas

- INC (incidente) e REQ (requisição)
- Categorias Acesso, Rede e VPN, Hardware, Software, E-mail, Outros
- Quatro prioridades e prazos — 1 hora corrida, 4 horas úteis, 3 e 5 dias úteis
- Prazo útil: dias de semana, 08h–18h em `America/Sao_Paulo`; feriados ainda não estão modelados
- Rascunho e confirmação explícita antes da criação ou atualização
- Atualização de chamado semelhante e reabertura de resolvido há até 7 dias
- Fila do analista com agent pausado
- Limite de 30 mensagens enviadas pelo funcionário por sessão
- Consulta por número do chamado e listagem sem necessidade de lembrar o número
- Decisões auditáveis, incluindo confiança e motivo

## Segurança e privacidade

- Sessões HMAC em cookies `HttpOnly; SameSite=Strict`, com `Secure` em produção.
- O servidor valida a sessão e o papel do usuário em cada operação.
- O proprietário é validado nas consultas e atualizações de chamados.
- Variáveis sensíveis ficam em `.env` (ignorado pelo Git).
- **Não usar login de demonstração em produção:** por exigência do PRD, qualquer senha funciona para os e-mails cadastrados. Em produção substitua por SSO.
- Configure um `SESSION_SECRET` realmente aleatório em produção; nunca publique chaves de LLM.

## O que falta / melhorias

- Ampliar o agente Mastra para seleção de ferramentas e interpretação de intenções por LLM, com confirmação de escrita controlada no backend.
- Tratamento de indisponibilidade temporária do serviço legado (timeout, retry e circuit breaker).
- Refinar classificação com perguntas complementares obrigatórias e escalonamento por baixa confiança.
- Persistência de histórico de ações do analista, filtro de filas e testes e2e da UI.
- Usar banco externo no deploy e autenticação corporativa real.
- Simular feriados, calendário de SLA e acompanhamento de desempenho.
- Ajustar visual com o protótipo Pencil (a URL do protótipo não aparece como link legível no PDF recebido).

## Qualidade e execução

CI em `.github/workflows/ci.yml` para typecheck e testes. O ambiente de criação dos arquivos não conseguiu instalar as dependências externas; portanto, **o primeiro resultado da CI deve ser conferido**. Não há deploy publicado nesta etapa.

Os commits da branch mostram a evolução por feature: repositório, regras, persistência, orquestrador, API, interface, sessões seguras, Mastra e CI.
