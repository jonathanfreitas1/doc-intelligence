# Registro do uso de IA

O desafio pede que o uso de agentes seja livre e o registro obrigatório. Este
diretório é o registro.

---

## 1. O que foi usado

| | |
|---|---|
| **Ferramenta** | Claude Code (CLI), rodando sobre WSL/Ubuntu no Windows |
| **Modelo** | Claude Opus 5 |
| **Instrução do agente** | [`AGENTS.md`](../../AGENTS.md) na raiz, importado por [`CLAUDE.md`](../../CLAUDE.md) |
| **Skills / subagentes / hooks / MCP próprios** | **Nenhum criado para este projeto** — ver seção 5 |
| **Prompts** | [`prompts/`](prompts/), 10 arquivos, na íntegra e em ordem |
| **Extrator** | [`extrair-prompts.py`](extrair-prompts.py), versionado |

## 2. Os prompts

Estão em [`prompts/`](prompts/), numerados na ordem cronológica, com o momento
(UTC) e o texto **exatamente como foi enviado** — sem correção de digitação, sem
reescrita, sem melhoria posterior. O prompt 002, por exemplo, preserva um erro de
digitação do original.

Eles não foram digitados à mão neste arquivo: foram **extraídos por script** da
transcrição da sessão. O script está versionado justamente para que o registro
seja reproduzível — rodar `extrair-prompts.py` sobre a mesma transcrição produz
exatamente estes arquivos. Uma lista montada à mão depois seria, na prática, uma
reescrita, que é o que o desafio pede para não fazer.

O script remove duas coisas do texto, e apenas duas:

- blocos `<system-reminder>...</system-reminder>`, que são injetados pelo harness
  do agente e não foram escritos por uma pessoa;
- registros que ficam vazios depois dessa remoção — avisos automáticos de mudança
  de diretório, que não são prompts.

Nenhuma palavra humana é alterada.

## 3. Por que a transcrição crua não está aqui

Seria mais transparente versionar a sessão inteira, e foi o que tentei primeiro.
Ao verificar o arquivo antes de commitar, encontrei **202 menções a um projeto
profissional não relacionado** e a memória do agente sobre aquele cliente —
produtos, decisões de negócio, caminhos da máquina, e-mail pessoal.

Publicar isso violaria a regra de "nenhum dado real de cliente, de pessoa física
ou do escritório", e a violaria em relação a um terceiro que não faz parte deste
processo. A transcrição está no `.gitignore`; o que se versiona é a saída
verificável do extrator.

**Este é o tipo de decisão que eu preferiria não ter que tomar sozinho.** Se a
avaliação quiser a transcrição bruta, ela existe e pode ser enviada em separado,
após revisão.

## 4. Como o trabalho foi conduzido

O método importa mais que a ferramenta.

**Especificação antes de código, e por escrito.** A primeira sessão inteira
produziu 35 documentos e zero linhas de implementação — por decisão, não por
falta de tempo. O agente recebeu o problema e foi instruído a *não* escrever
código, a questionar decisões mal justificadas, a apresentar alternativas antes
de recomendar, e a distinguir hipótese de fato. Todas as hipóteses viraram itens
numerados em [`00-hipoteses-e-perguntas.md`](../00-hipoteses-e-perguntas.md).

**A instrução do agente é operacional, não decorativa.** O
[`AGENTS.md`](../../AGENTS.md) carrega as dez invariantes que não se negociam (a
primeira delas: nenhum dado pessoal em log), as regras de dependência entre
camadas, o critério objetivo para criar uma porta nova, e a proibição de alterar
a especificação em silêncio. É o que impede a implementação de derivar da
especificação por conveniência.

**O que voltou foi verificado, não aceito.** Alguns exemplos desta sessão:

- os 35 documentos tiveram os links internos checados por script — todos
  resolvem;
- as terminações de linha foram conferidas antes do commit (`git ls-files --eol`),
  porque a ponte WSL/Windows costuma gravar CRLF;
- depois de renomear o repositório, `git ls-remote` confirmou que o novo endereço
  resolve de fato, em vez de confiar no redirecionamento;
- a estrutura da transcrição foi inspecionada antes de escrever o extrator, em
  vez de supor o formato;
- a transcrição foi varrida por dados de terceiros antes de qualquer commit — e
  foi assim que o problema da seção 3 apareceu.

## 5. Sobre não ter criado skills, subagentes ou MCP

Não criei nenhum, e a ausência é uma escolha registrada e não um esquecimento.

Skills e subagentes pagam quando há **repetição** — o mesmo tipo de tarefa muitas
vezes, com um procedimento estável. Este trabalho, até aqui, foi uma sequência de
decisões únicas: recortar o problema, escolher entre alternativas, escrever
especificação. Criar uma skill para cada uma seria cerimônia sem retorno, e
criá-las apenas para exibir no repositório seria pior: encheria a entrega de
artefatos que não dirigiram trabalho nenhum.

O `AGENTS.md` é o instrumento de controle que este projeto realmente precisava, e
ele existe.

**Isso deve mudar na implementação.** A partir da etapa 1 do plano, o trabalho
passa a ser repetitivo de um jeito que justifica ferramenta: cada etapa segue o
mesmo ciclo — ler o documento da área, implementar, escrever o teste do critério
de aceite, verificar a regra de dependência, commitar referenciando o requisito.
Esse ciclo é candidato natural a uma skill, e se ela for criada, aparecerá aqui.

## 6. Onde o agente errou

*(Parágrafo obrigatório do desafio. Todos os episódios abaixo são desta sessão e
verificáveis no histórico.)*

O erro mais sério foi de escopo, e o agente não tinha como perceber sozinho: eu
comecei o trabalho a partir de um texto colado do enunciado, e o PDF original
anexado era **apenas imagem, sem camada de texto**. O agente escreveu um extrator
próprio, obteve lixo binário, concluiu corretamente que não havia texto — e
seguiu em frente com a informação parcial, sinalizando o fato em uma linha ao
final. Foi leniente demais: com um enunciado de processo seletivo, a atitude
certa era tratar a leitura incompleta como bloqueio e pedir o documento. O preço
apareceu depois, quando o documento oficial chegou e trouxe exigências ausentes
do texto colado — entre elas *"queremos o histórico de commits, e não um único
commit"*. A essa altura o repositório tinha **exatamente um commit** com 37
arquivos. Percebi ao ler o documento e comparar com o que estava no repositório;
a correção foi assumir a violação por escrito em vez de reescrever a história
para disfarçá-la — todos os commits a partir daqui são granulares e referenciam o
requisito que atendem, e a carta de fechamento registra a falha.

Houve erros menores, e o padrão neles é informativo: **o agente acerta o
raciocínio e escorrega na execução mecânica.** Um cabeçalho de ADR saiu com erro
de concordância ("Alternativas considerado"), pego em revisão. O título do
primeiro commit saiu sem acentos, por cautela desnecessária com o *escaping* do
shell — corrigido com `--amend` antes do push, depois de testar que acentos
passavam. Uma tentativa de escrever arquivo com *heredoc* pela ponte WSL/Windows
corrompeu barras invertidas e quebrou uma expressão regular; o sintoma foi um
erro de compilação de regex, e a correção foi trocar de abordagem em vez de
insistir. E, o mais instrutivo: o agente copiou a transcrição da sessão para
dentro do repositório **antes** de inspecionar o conteúdo — se o commit tivesse
saído na sequência, teria publicado dados de outro cliente. A verificação
aconteceu a tempo, mas na ordem errada: verificar deveria ter vindo antes de
copiar, não depois.

Na implementação apareceu um erro de natureza diferente, e mais interessante: o
agente escreveu `await resposta.header(...)` num hook do Fastify. O código
passou no *lint*, passou no *typecheck* e parecia correto — mas `FastifyReply` é
*thenable* (implementa `.then()` para permitir `await reply.send()`), e
`header()` devolve o próprio reply. O `await` passava então a esperar a
**resposta ser enviada**, dentro do hook que roda **antes** do envio: um
travamento permanente em toda requisição. O sintoma foi ruim: a suíte de testes
ficou pendurada sem imprimir nada, e o primeiro palpite — errado — foi
"problema na importação". O que resolveu foi abandonar o palpite e escrever um
script de diagnóstico com um passo por linha, que mostrou o servidor subindo,
escutando e nunca respondendo. **A lição é sobre método, não sobre Fastify:
tipagem estática e lint não pegam semântica de biblioteca, e um teste que trava
diz menos que um teste que falha** — por isso o caminho mais rápido foi trocar
o teste por um script que imprime onde chegou.

O terceiro episódio é o mais constrangedor, e por isso o mais útil. Ao gerar a
coleção do Postman, o agente escreveu **credenciais literais em arquivos
versionados**: a chave de API preenchida num campo `type: secret` do arquivo de
ambiente, e um bearer token escrito na requisição que testa o `401`. Os valores
eram inofensivos — um placeholder já público no `.env.example` e um token
deliberadamente falso —, mas o formato é exatamente aquele em que credenciais
reais vazam para repositórios, e o verificador de segredos do Postman alertou
na importação. Num projeto que dedica um capítulo inteiro a não deixar dado onde
não deveria, o deslize é irônico o bastante para merecer registro.

O que agrava: **a primeira correção foi incompleta.** O agente tratou o sintoma
visível — a variável do ambiente — e não varreu o resto da coleção. O alerta
reapareceu na segunda importação, e só então ele foi procurar de verdade e
achou o token restante. A correção definitiva trocou o valor por um
identificador gerado em tempo de execução, e o teste que o acompanhava melhorou
de tabela: em vez de comparar com uma constante escrita à mão, passou a ler o
token efetivamente enviado e verificar que a resposta não o ecoa. Duas lições,
e a segunda vale mais: **quem aponta o defeito raramente aponta a extensão
dele**, e tratar o caso relatado sem varrer os semelhantes é meio conserto.

## 7. O que este registro não prova

Honestidade sobre os limites do próprio registro:

- Os prompts mostram o que foi pedido, **não** o que foi descartado. Respostas
  que eu li e rejeitei sem comentar não aparecem em lugar nenhum.
- O registro cobre a sessão de especificação. As sessões de implementação serão
  acrescentadas aqui, com o mesmo extrator.
- Não há medição de quanto do texto final é do agente e quanto é meu. A revisão
  foi contínua e não deixou rastro separável — e eu preferiria não inventar uma
  métrica que não medi.
