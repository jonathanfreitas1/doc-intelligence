# Prompt 001

- **Momento (UTC):** 2026-08-30T18:27:10.296Z
- **Caracteres:** 9782
- **Origem:** transcricao `transcricao-sessao-01.jsonl`

Texto exatamente como foi enviado, sem edicao:

````text
@"C:\Users\jonathan\Downloads\projetolamarck.pdf"
Vamos trabalhar na pasta projeto-lamarck

Contexto
Estou participando de um processo seletivo para Desenvolvedor e preciso construir um projeto chamado DOC Intelligence, um serviço de inteligência documental.
O objetivo do desafio não é construir o produto completo. A avaliação prioriza:

* capacidade de recortar o problema;
* decisões de arquitetura;
* especificação antes da implementação;
* separação de responsabilidades;
* tratamento dos riscos do ambiente;
* rastreabilidade das decisões;
* qualidade do uso de agentes de IA;
* implementação de uma fatia vertical funcional.

IMPORTANTE: neste primeiro momento, NÃO implemente código.
Quero que você atue como um Engenheiro de Software Sênior / Arquiteto de Sistemas, me ajudando a analisar o problema e estruturar o projeto antes da implementação.
Problema
O escritório recebe diariamente documentos de clientes através de:

* WhatsApp;
* e-mail;
* atendimento presencial.

Os documentos podem ser:

* identidades;
* comprovantes de residência;
* contracheques;
* carteiras de trabalho;
* laudos;
* procurações;
* contratos;
* fotografias de documentos;
* PDFs.

Atualmente uma pessoa precisa:

1. abrir o arquivo;
2. identificar o tipo do documento;
3. renomear seguindo um padrão interno;
4. extrair os dados;
5. registrar essas informações em uma planilha.

Esse processo leva aproximadamente 4 minutos por documento.
O sistema proposto será chamado DOC Intelligence.
Produto-alvo
O produto completo deverá ser capaz de:

1. Receber um documento de imagem ou PDF através de uma aplicação cliente.
2. Identificar o tipo do documento.
3. Extrair os campos relevantes daquele tipo.
4. Propor um nome padronizado para o arquivo.
5. Permitir consultar o resultado de um documento.
6. Listar documentos já processados.
7. Encaminhar documentos com baixa confiança para conferência humana.
8. Permitir que o conferente corrija os dados extraídos.
9. Ser consumido por outros sistemas internos do escritório.

Fatos do ambiente
Considere obrigatoriamente os seguintes fatos como requisitos arquiteturais e riscos do sistema:
Processamento por IA
A classificação e extração são realizadas por um modelo multimodal de terceiro.

* Cada chamada leva entre 5 e 40 segundos.
* Cada documento processado gera custo.
* O fornecedor pode retornar erro.
* O fornecedor pode simplesmente não responder.
* O modelo poderá ser substituído por outra versão.
* Os prompts mudarão diversas vezes ao longo do primeiro ano.

Entrada dos documentos
Os documentos:

* podem ser imagens ou PDFs;
* normalmente são fotografias originais de celulares;
* podem estar tortos;
* chegam com nomes pouco úteis;
* não possuem validação no sistema de origem.

Duplicidade
O mesmo documento pode ser enviado várias vezes.
Isso ocorre porque:

* o cliente pode reenviar;
* o atendimento pode reenviar por precaução.

Dados
Os documentos contêm dados pessoais e alguns podem conter dados pessoais sensíveis.
Volume
Volume médio:

* 150 documentos/dia.

Picos:

* mais de 800 documentos;
* principalmente entre 9h e 11h.

Conferência humana
Duas pessoas do atendimento podem abrir a fila de conferência simultaneamente.
Restrição da entrega
Não quero construir o produto completo.
A entrega deve conter:

1. especificação do sistema;
2. arquitetura;
3. decisões arquiteturais;
4. registro dos trade-offs;
5. riscos conhecidos;
6. fatia vertical implementada.

Para a Trilha A, a fatia vertical sugerida é:
receber documento → processar → persistir → consultar resultado.
O modelo de IA pode inicialmente ser um stub/mock, retornando uma resposta previamente definida.
Uma fatia pequena, completa e bem estruturada é preferível a várias funcionalidades incompletas.
Sua primeira tarefa
Antes de qualquer implementação, faça uma análise completa do problema.
Quero que você produza, nesta ordem:
1. Entendimento do problema
Explique:

* qual problema estamos resolvendo;
* quem são os atores;
* qual é o fluxo principal;
* quais são os principais casos de uso;
* quais partes pertencem ao MVP;
* quais partes ficam explicitamente fora do MVP.

2. Requisitos funcionais
Liste os requisitos funcionais necessários para a primeira versão.
Separe:

* MVP;
* evolução futura.

Não implemente funcionalidades apenas porque parecem interessantes.
3. Requisitos não funcionais
Identifique requisitos relacionados a:

* disponibilidade;
* performance;
* escalabilidade;
* segurança;
* privacidade;
* observabilidade;
* rastreabilidade;
* idempotência;
* concorrência;
* tolerância a falhas;
* custos;
* manutenção;
* versionamento do modelo de IA;
* versionamento dos prompts.

4. Riscos e fatos do ambiente
Para cada fato apresentado no desafio, explique:

* qual problema ele representa;
* como podemos tratá-lo arquiteturalmente;
* se será resolvido no MVP;
* se será apenas registrado como risco;
* por que essa decisão foi tomada.

Não ignore nenhum dos fatos apresentados.
5. Arquitetura
Proponha uma arquitetura para o sistema.
Explique:

* componentes;
* responsabilidades;
* fronteiras entre módulos;
* fluxo dos dados;
* comunicação entre componentes;
* persistência;
* integração com o provedor de IA;
* processamento síncrono ou assíncrono;
* tratamento de erros;
* estratégia para processamento demorado;
* estratégia para duplicidade;
* estratégia para concorrência.

Não escolha uma tecnologia apenas por preferência pessoal. Justifique cada decisão.
6. API
Proponha o contrato inicial da API.
Para cada endpoint informe:

* método;
* rota;
* objetivo;
* request;
* response;
* códigos HTTP;
* erros possíveis;
* regras de negócio relevantes.

Priorize apenas os endpoints necessários para a fatia vertical.
7. Modelo de dados
Proponha as entidades/tabelas necessárias.
Para cada uma informe:

* finalidade;
* principais campos;
* relacionamentos;
* índices relevantes;
* restrições;
* campos relacionados a auditoria/rastreabilidade.

Explique também como tratar:

* documentos duplicados;
* tentativas de processamento;
* erros;
* versões do modelo;
* versões dos prompts;
* resultados extraídos.

8. Processamento de IA
Projete a integração com o modelo multimodal.
Considere:

* timeout;
* retry;
* falhas;
* indisponibilidade;
* custo;
* versionamento;
* prompt versionado;
* resposta estruturada;
* confiança da extração;
* possibilidade de trocar o fornecedor posteriormente.

Quero uma arquitetura em que a aplicação não fique fortemente acoplada ao fornecedor de IA.
9. Idempotência e duplicidade
Defina uma estratégia clara para evitar processamento desnecessário do mesmo documento.
Explique:

* como identificar uma possível duplicidade;
* em que momento essa verificação ocorre;
* o que acontece quando o mesmo documento é enviado novamente;
* como evitar cobranças desnecessárias ao provedor de IA.

10. Concorrência
Considere que duas pessoas podem acessar a fila de conferência simultaneamente.
Explique como evitar que duas pessoas processem o mesmo item ao mesmo tempo.
11. Observabilidade
Defina o que deveria ser registrado para permitir investigar:

* documento recebido;
* processamento iniciado;
* processamento concluído;
* erro do provedor;
* timeout;
* retry;
* resultado produzido;
* versão do modelo;
* versão do prompt;
* usuário que realizou uma eventual correção.

12. Segurança e privacidade
Como os documentos contêm dados pessoais e potencialmente sensíveis, proponha os controles necessários.
Diferencie:

* o que será implementado no MVP;
* o que será necessário em produção.

Não invente requisitos legais específicos sem justificativa.
13. Escalabilidade
Analise o cenário de:

* 150 documentos/dia;
* pico de 800 documentos;
* concentração entre 9h e 11h.

Depois explique:
o que aconteceria se o volume fosse multiplicado por 10?
Identifique o primeiro gargalo e explique como a arquitetura poderia evoluir.
14. Decisões arquiteturais
Crie uma lista inicial de ADRs.
Para cada ADR:

* contexto;
* decisão;
* alternativas consideradas;
* alternativa escolhida;
* justificativa;
* trade-offs.

Dê atenção especial ao que não será implementado.
15. Fatia vertical
Proponha exatamente qual será a fatia vertical implementada.
Ela precisa representar:
receber documento → processar → persistir → consultar resultado.
Defina:

* fluxo;
* componentes envolvidos;
* endpoints;
* entidades;
* serviço de IA mock;
* critérios de aceite;
* testes necessários.

16. Plano de implementação
Depois da análise, crie um plano incremental de implementação.
Organize em etapas pequenas, por exemplo:

1. estrutura inicial;
2. domínio;
3. persistência;
4. API;
5. processamento;
6. integração com mock de IA;
7. consulta;
8. testes;
9. documentação.

Cada etapa deve produzir uma mudança pequena e verificável.
Regras para trabalhar comigo

1. Não implemente código ainda.
2. Não pule diretamente para uma solução.
3. Questione decisões que não estejam suficientemente justificadas.
4. Evite overengineering.
5. Priorize uma arquitetura simples, modular e evolutiva.
6. Diferencie claramente MVP de produção.
7. Sempre explique os trade-offs.
8. Não invente requisitos que não estejam no problema sem identificá-los como hipótese.
9. Quando houver mais de uma solução válida, apresente as alternativas antes de recomendar uma.
10. Considere que o projeto será avaliado por outros engenheiros lendo o repositório.
11. A documentação deve deixar claro não apenas o que foi feito, mas principalmente o que não foi feito e por quê.
12. A implementação futura deve seguir a especificação definida nesta etapa.
13. Não altere a especificação silenciosamente durante a implementação. Caso seja necessário divergir, registre a divergência.

Ao final desta análise, NÃO escreva código.
Quero primeiro revisar e aprovar a arquitetura, o escopo e a fatia vertical antes de iniciar a implementação.
````
