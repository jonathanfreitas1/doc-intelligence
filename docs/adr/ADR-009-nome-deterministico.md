# ADR-009 — Nome padronizado gerado por regra no domínio

**Status:** Aceita · **Data:** 2026-08-30 · **Peso:** 🟡 média

## Contexto

Um dos passos manuais é *"renomear seguindo um padrão interno"*, e o produto deve
*"propor um nome padronizado para o arquivo"*.

O padrão real do escritório não foi informado (**H1**) — é a
[pergunta 1](../00-hipoteses-e-perguntas.md) que eu faria, porque errar aqui
significa retrabalho manual em 100% dos documentos.

Há uma tentação óbvia: pedir o nome ao modelo, junto com os campos. Uma linha a
mais no prompt.

## Decisão

O nome é gerado por uma **função pura no domínio**, a partir do tipo, dos campos
extraídos e da data. O modelo **nunca** propõe nome — ele devolve campos.

Template por tipo, configurável. Proposta inicial (H1, a validar):

```
{data}_{TIPO}_{identificador}_{titular}.{ext}

2026-07-15_COMPROVANTE-RESIDENCIA_12345678909_MARIA-SOUZA.jpg
2026-03-02_CONTRACHEQUE_12345678909_2026-02_JOAO-LIMA.pdf
```

Regras da função:
- normaliza acentos, maiúsculas e separadores;
- remove caracteres inválidos em sistema de arquivos e nomes reservados do
  Windows (`CON`, `PRN`, `AUX`…);
- trunca respeitando o limite de caminho;
- campo ausente vira marcador explícito (`SEM-CPF`), **nunca** um nome incompleto
  e ambíguo;
- **nunca devolve vazio** — no pior caso, `{data}_{TIPO}_{id-do-documento}`;
- mesma entrada ⇒ mesmo nome, sempre.

## Alternativas consideradas

**A. O modelo propõe o nome.**
*A favor:* uma linha no prompt; o modelo "entende" o padrão a partir de exemplos.
*Contra:* **não determinístico** — dois documentos idênticos podem receber nomes
diferentes. Não testável sem chamar a IA. Mudar o padrão exigiria mudar prompt e
revalidar. E o modelo produziria caracteres inválidos, acentos e comprimentos
variáveis. É transformar uma regra determinística em uma aposta paga.

**B. Função determinística no domínio.** ✅

**C. Template configurável em banco, editável pelo escritório.**
*A favor:* o escritório ajusta sozinho.
*Contra:* nomes de arquivo mudam de formato com o tempo sem rastro, e documentos
antigos ficam com padrão diferente dos novos. Se surgir a necessidade, é uma
evolução simples — o gerador já recebe o template como parâmetro.

**D. O sistema renomeia o arquivo fisicamente.**
*Contra:* o enunciado diz **propor** (H12). Renomear implicaria escrever em um
GED ou pasta de rede, o que é outra integração.

## Alternativa escolhida

**B.**

## Justificativa

1. **É regra de negócio, não linguagem natural.** Formato de nome é uma
   convenção do escritório — determinística por definição. Delegá-la a um modelo
   probabilístico é usar a ferramenta errada e ainda pagar por isso.
2. **Testável exaustivamente** sem banco, sem IA, sem rede: acentos, campo
   faltante, nome longo, caractere inválido, tipo desconhecido.
3. **Mudar o padrão é mudar uma constante e reprocessar** — sem tocar em prompt,
   sem chamar o fornecedor, sem custo. Dado o H1 (o padrão real ainda é
   desconhecido), **essa reversibilidade barata é o argumento decisivo**.
4. **Consistência garantida** entre documentos e ao longo do tempo.
5. **Segurança:** o nome nunca vira caminho no sistema de arquivos (RNF-16), mas
   pode ir para `Content-Disposition` — e um nome vindo de modelo seria uma
   entrada não confiável nesse header.

## Trade-offs aceitos

| Custo | Avaliação |
|---|---|
| Um template por tipo para manter | São sete funções pequenas e testadas |
| Se o padrão real (H1) for muito mais complexo, o gerador cresce | Ainda assim é código testável — e é o lugar certo para complexidade de regra |
| Nome com campo faltante fica feio (`SEM-CPF`) | **Melhor feio e explícito que bonito e ambíguo.** Um nome que esconde a ausência do CPF gera erro de arquivamento silencioso |
| Nome não é único por si | O `id` do documento é a chave; o nome é conveniência humana. Se for preciso unicidade em disco, sufixo sequencial resolve — e essa decisão pertence a quem for gravar, não a quem propõe |
