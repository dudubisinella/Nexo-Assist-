# Nexo Assist

Service desk de TI em português. O funcionário pode consultar e complementar os próprios chamados, pesquisar a central de ajuda, revisar um rascunho e solicitar atendimento humano. O analista acompanha os casos pelo console e pode assumir, responder, devolver ou encerrar a conversa.

## Execução local

Use Node.js **22.13 ou superior** e npm.

```bash
git clone https://github.com/dudubisinella/Nexo-Assist-.git
cd Nexo-Assist-
git switch feat/final-delivery
npm ci
cp .env.example .env
npm run dev
```

Abra [localhost:3000](http://localhost:3000). Use qualquer senha não vazia com um dos e-mails de demonstração.

| Perfil | E-mail |
| --- | --- |
| Funcionária | `ana@nexo.com.br` |
| Funcionário | `bruno@nexo.com.br` |
| Funcionária | `carla@nexo.com.br` |
| Analista | `marcos@nexo.com.br` |

`npm run dev` monta o frontend e observa o backend. Para editar a interface com HMR, mantenha a API em execução e use `npm run dev:ui`. Para executar os artefatos compilados, use `npm run build && npm start`.

### Docker

Com Docker e Compose v2, copie o `.env.example` para `.env` e execute `docker compose up --build --wait`. A aplicação roda como usuário sem privilégios e publica a porta 3000 em localhost. `NEXO_PORT` altera a porta publicada. O SQLite fica no volume `nexo-data`. `docker compose down` para a aplicação e preserva o volume.

## Como o atendimento decide

1. A API valida o cookie e resolve o funcionário autenticado. A ferramenta Mastra `processar-atendimento` recebe essa identidade diretamente do servidor.
2. O orquestrador interpreta a mensagem e o último rastro persistido. Reconhece saudações, consultas, pedidos de atualização, dúvidas, pedidos de atendimento e mensagens fora do escopo. Solicita informações faltantes antes de propor uma ação.
3. Consultas exibem os chamados abertos do funcionário. A seleção de um chamado vencido oferece transferência, seguindo a interação do Anexo C. Pedidos explícitos, incidentes críticos e casos que continuam inconclusivos entram na fila humana com resumo, motivo e histórico.
4. A abertura coleta impacto e urgência. As regras do Anexo A definem INC ou REQ, categoria, prioridade, prazo e pessoas afetadas. O rascunho indica se a proposta cria, atualiza ou reabre um chamado. A confirmação revalida o proprietário, o status, a janela de reabertura e a existência de duplicidades.
5. O serviço renova o prazo a cada alteração. A prioridade crítica tem prazo de uma hora corrida. As demais têm quatro horas úteis, três dias úteis ou cinco dias úteis, conforme a prioridade. Um dia útil corresponde a dez horas de segunda a sexta, das 8h às 18h em `America/Sao_Paulo`.
6. Enquanto a conversa está aguardando ou em atendimento, o assistente fica pausado e o funcionário pode complementar o histórico. O console filtra por estado e permite pesquisar pelo funcionário, resumo ou código de chamado. No atendimento automatizado, a sessão aceita até 30 mensagens do funcionário.

### Arquitetura e decisões

| Camada | Responsabilidade |
| --- | --- |
| `frontend/` | React e Vite com as seis telas do Pencil como referência. O chat e a fila consultam atualizações a cada dois segundos quando ocioso. |
| `src/server.ts` e `src/auth.ts` | API Express, validação Zod, papéis e sessões assinadas. |
| `src/mastra.ts`, `src/chat.ts` e `src/agent.ts` | Ferramentas Mastra, turno transacional, contexto, decisões e rastros. |
| `src/policy.ts` e `src/ticket-rules.ts` | Classificação, regras de SLA, similaridade e janela de reabertura. |
| `src/ticket-service.ts` | Contrato do legado simulado, com indisponibilidade opcional. |
| `src/store.ts` | SQLite em modo WAL, dados de demonstração, chamados, mensagens, rascunhos e estado do atendimento. |

A decisão principal é determinística para permitir reproduzir testes e operar sem chave ou custo por conversa. A busca local usa uma base com oito artigos. Quem já dispõe de uma chave pode habilitar `OPENAI_API_KEY` para usar GPT-4o mini via Mastra apenas na reformulação de artigos. Esse modelo recebe o título do artigo, usa a ferramenta de leitura `buscar-artigo` e tem limite de etapas e tempo. O texto original fica disponível quando o provedor falha. Identidades, histórico, dados de chamados e ferramentas de escrita ficam dentro da aplicação.

A transação SQLite engloba a mensagem, a confirmação, a gravação do chamado, o consumo do rascunho e o rastro. Uma segunda confirmação concorrente encontra o rascunho já consumido. Se um possível duplicado surgir depois da primeira proposta, o usuário revisa a nova operação antes de confirmar. Semântica e similaridade usam heurísticas explicáveis. A indisponibilidade do legado pode ser simulada por `LEGACY_FAILURE_RATE`, de 0 a 1, com circuito de três segundos. Ao falhar, o chat preserva o contexto e o rascunho para nova tentativa.

Cada resposta automatizada registra intenção, ações, confiança estimada e justificativa. O detalhe fica disponível na própria conversa. A confiança expressa o grau de certeza das regras e dos resultados da busca.

### Segurança e limites

A API aplica autorização de papel e escopo de proprietário no servidor. As sessões expiram em oito horas e usam cookie assinado com `HttpOnly`, `SameSite=Strict` e `Secure` em produção. Configure `SESSION_SECRET` com valor aleatório fora do Git. Com `NODE_ENV=production`, o login de demonstração fica desabilitado por padrão. Para uso corporativo, a evolução prevista é integrar SSO e revogação de sessões.

O calendário atual cobre dias de semana e horário comercial em São Paulo. Feriados corporativos, busca semântica e métricas operacionais reais são oportunidades de evolução. A interface usa os dados locais e omite as métricas ilustrativas do mockup.

## Validação

```bash
npm run typecheck
npm test
npm run build
bash scripts/docker-smoke.sh
```

Os testes unitários exercitam classificação, similaridade e bordas do SLA. A suíte HTTP usa SQLite temporário e cobre isolamento, permissões, central de ajuda, contexto, confirmação concorrente, duplicidades, reabertura, indisponibilidade do legado, transferência, retorno e limite de sessão. O smoke test Docker monta os artefatos, verifica o frontend, autentica um usuário, transfere uma conversa e confirma que estado e histórico sobrevivem ao reinício. A CI repete as quatro verificações sob Node.js 22.
