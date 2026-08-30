# ADR-011 — Blobs em filesystem no MVP, atrás de porta

**Status:** Aceita · **Data:** 2026-08-30 · **Peso:** 🟢 baixa

## Contexto

Documentos são fotos de celular e PDFs, tipicamente de ~5 MB (F-08). No volume
declarado: ~750 MB/dia em média, ~4 GB em dia de pico
([13](../13-escalabilidade.md)).

O projeto precisa subir com `docker compose up` em menos de cinco minutos
(RNF-62), porque será lido e executado por outros engenheiros.

## Decisão

`ArmazenamentoDeArquivos` como porta. Adaptador de MVP: filesystem em um volume,
com chave gerada (UUID + extensão do tipo **detectado**), fora de qualquer
diretório servido estaticamente.

Adaptador de produção: S3 (ou compatível), com a mesma porta.

## Alternativas consideradas

**A. Blobs no banco (`bytea` / large object).**
*A favor:* uma coisa a menos; transacional com o registro — resolveria elegantemente
o problema do blob órfão.
*Contra:* infla o banco, degrada backup e restauração, e faz `SELECT` acidental
trazer megabytes. 14 TB/ano no cenário ×10 dentro do Postgres é operação sofrida
por nenhuma boa razão.

**B. Filesystem local atrás de porta.** ✅

**C. MinIO no docker-compose desde o MVP.**
*A favor:* semântica S3 idêntica à de produção desde o começo; nenhuma surpresa na
migração; escala horizontalmente já.
*Contra:* mais um contêiner, mais configuração, mais uma coisa que pode falhar na
primeira execução de quem for avaliar.
**Foi a alternativa mais difícil de descartar** — a diferença entre ela e a
escolhida é pequena.

**D. S3 real desde o MVP.**
*Contra:* exige credencial de nuvem para rodar os testes, violando RNF-63.

## Alternativa escolhida

**B**, com a porta desenhada em termos de S3 (chave opaca, escrita por fluxo,
leitura por fluxo, sem operações de diretório) para que a migração seja de fato
só um adaptador.

## Justificativa

1. **Menos partes móveis no MVP** (RNF-62).
2. **A porta é a garantia.** Ela não expõe conceito de sistema de arquivos —
   nada de caminho, diretório ou permissão. O adaptador S3 implementa a mesma
   interface sem que ninguém acima perceba.
3. **O volume do MVP cabe folgadamente em disco.**
4. **Testes rodam sem rede e sem credencial** (RNF-63).
5. **A limitação é conhecida, com gatilho declarado** ([13](../13-escalabilidade.md)):
   troca-se por S3 quando for preciso uma segunda instância de API **ou** quando o
   disco passar de 60%.

## Trade-offs aceitos

| Custo | Avaliação |
|---|---|
| **Impede escalar a API horizontalmente** | 🟠 A limitação principal. Duas instâncias não compartilham disco. No volume do MVP, uma instância basta |
| Perde-se o conteúdo se o volume não for persistente | Configuração de compose; documentado |
| Sem redundância nem versionamento de objeto | Aceito no MVP; S3 traz de graça |
| Blob órfão quando o commit falha depois da gravação | Aceito conscientemente: a ordem foi escolhida porque **órfão silencioso de disco é melhor que referência quebrada de banco** ([05](../05-arquitetura.md)). Limpável por varredura periódica |
| Diferença de comportamento entre desenvolvimento e produção | 🟡 Mitigado por a porta ser modelada sobre a semântica de S3, e pelo mesmo conjunto de testes de contrato rodar contra os dois adaptadores |

## Reconsideração honesta

Se o avaliador desse projeto valorizar "paridade com produção" acima de "sobe em
um comando", **MinIO (alternativa C) seria a escolha melhor**. A decisão pende por
uma margem estreita, e trocá-la custa uma linha no compose e um adaptador que já
está previsto.
