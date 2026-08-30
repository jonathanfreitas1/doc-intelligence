-- CreateEnum
CREATE TYPE "EstadoDocumento" AS ENUM ('RECEBIDO', 'EM_PROCESSAMENTO', 'PROCESSADO', 'AGUARDANDO_CONFERENCIA', 'CONFERIDO', 'FALHA_PERMANENTE');

-- CreateEnum
CREATE TYPE "TipoDocumento" AS ENUM ('IDENTIDADE', 'COMPROVANTE_RESIDENCIA', 'CONTRACHEQUE', 'CARTEIRA_TRABALHO', 'LAUDO', 'PROCURACAO', 'CONTRATO', 'DESCONHECIDO');

-- CreateEnum
CREATE TYPE "Canal" AS ENUM ('whatsapp', 'email', 'presencial', 'api');

-- CreateEnum
CREATE TYPE "DestinoRoteamento" AS ENUM ('AUTOMATICO', 'CONFERENCIA');

-- CreateEnum
CREATE TYPE "MotivoRoteamento" AS ENUM ('TIPO_DESCONHECIDO', 'TIPO_NAO_PROCESSAVEL_POR_IA', 'CONFIANCA_CLASSIFICACAO_ABAIXO_DO_LIMIAR', 'CAMPO_OBRIGATORIO_AUSENTE', 'CONFIANCA_CAMPO_ABAIXO_DO_LIMIAR', 'FALHA_DE_PROCESSAMENTO');

-- CreateEnum
CREATE TYPE "EstadoTarefa" AS ENUM ('PENDENTE', 'EM_EXECUCAO', 'CONCLUIDA', 'FALHA');

-- CreateEnum
CREATE TYPE "EtapaProcessamento" AS ENUM ('CLASSIFICACAO', 'EXTRACAO');

-- CreateEnum
CREATE TYPE "EstadoTentativa" AS ENUM ('EM_ANDAMENTO', 'SUCESSO', 'ERRO');

-- CreateEnum
CREATE TYPE "CategoriaErro" AS ENUM ('TIMEOUT', 'LIMITE_TAXA', 'INDISPONIVEL', 'ERRO_FORNECEDOR', 'SCHEMA_INVALIDO', 'REQUISICAO_INVALIDA', 'RECUSA_DE_CONTEUDO');

-- CreateEnum
CREATE TYPE "OrigemExtracao" AS ENUM ('IA', 'HUMANA');

-- CreateEnum
CREATE TYPE "EstadoItemConferencia" AS ENUM ('PENDENTE', 'RESERVADO', 'CONCLUIDO', 'DESCARTADO');

-- CreateEnum
CREATE TYPE "TipoAtor" AS ENUM ('SISTEMA', 'USUARIO', 'API_KEY');

-- CreateTable
CREATE TABLE "documento" (
    "id" TEXT NOT NULL,
    "hash_conteudo" CHAR(64) NOT NULL,
    "nome_original" TEXT NOT NULL,
    "mime_type" TEXT NOT NULL,
    "tamanho_bytes" BIGINT NOT NULL,
    "chave_armazenamento" TEXT NOT NULL,
    "estado" "EstadoDocumento" NOT NULL,
    "tipo_detectado" "TipoDocumento",
    "confianca_classificacao" DOUBLE PRECISION,
    "confianca_minima_campos" DOUBLE PRECISION,
    "nome_proposto" TEXT,
    "destino_roteamento" "DestinoRoteamento",
    "motivo_roteamento" "MotivoRoteamento",
    "prioridade" SMALLINT NOT NULL DEFAULT 0,
    "versao" INTEGER NOT NULL DEFAULT 1,
    "criado_em" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "atualizado_em" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "documento_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "recebimento" (
    "id" TEXT NOT NULL,
    "documento_id" TEXT NOT NULL,
    "canal" "Canal" NOT NULL,
    "referencia_externa" TEXT,
    "chave_idempotencia" TEXT,
    "nome_arquivo_enviado" TEXT NOT NULL,
    "foi_duplicata" BOOLEAN NOT NULL,
    "recebido_por" TEXT NOT NULL,
    "recebido_em" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "recebimento_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "tarefa" (
    "id" TEXT NOT NULL,
    "documento_id" TEXT NOT NULL,
    "tipo" TEXT NOT NULL DEFAULT 'PROCESSAR_DOCUMENTO',
    "estado" "EstadoTarefa" NOT NULL,
    "tentativas" INTEGER NOT NULL DEFAULT 0,
    "visivel_em" TIMESTAMPTZ(6) NOT NULL,
    "reservada_por" TEXT,
    "reservada_ate" TIMESTAMPTZ(6),
    "prioridade" SMALLINT NOT NULL DEFAULT 0,
    "correlation_id" TEXT NOT NULL,
    "ultimo_erro_categoria" "CategoriaErro",
    "criada_em" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "atualizada_em" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "tarefa_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "tentativa_processamento" (
    "id" TEXT NOT NULL,
    "documento_id" TEXT NOT NULL,
    "tarefa_id" TEXT,
    "numero" INTEGER NOT NULL,
    "etapa" "EtapaProcessamento" NOT NULL,
    "estado" "EstadoTentativa" NOT NULL,
    "fornecedor" TEXT NOT NULL,
    "modelo_solicitado" TEXT NOT NULL,
    "modelo_reportado" TEXT,
    "prompt_id" TEXT,
    "prompt_hash" CHAR(64),
    "schema_versao" INTEGER,
    "iniciada_em" TIMESTAMPTZ(6) NOT NULL,
    "concluida_em" TIMESTAMPTZ(6),
    "duracao_ms" INTEGER,
    "tokens_entrada" INTEGER,
    "tokens_saida" INTEGER,
    "custo_estimado_micros" BIGINT,
    "erro_categoria" "CategoriaErro",
    "erro_detalhe" TEXT,
    "correlation_id" TEXT NOT NULL,

    CONSTRAINT "tentativa_processamento_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "extracao" (
    "id" TEXT NOT NULL,
    "documento_id" TEXT NOT NULL,
    "tentativa_id" TEXT,
    "versao" INTEGER NOT NULL,
    "vigente" BOOLEAN NOT NULL,
    "origem" "OrigemExtracao" NOT NULL,
    "tipo_documento" "TipoDocumento" NOT NULL,
    "campos" JSONB NOT NULL,
    "confianca_por_campo" JSONB,
    "schema_versao" INTEGER NOT NULL,
    "criada_por" TEXT,
    "criada_em" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "extracao_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "item_conferencia" (
    "id" TEXT NOT NULL,
    "documento_id" TEXT NOT NULL,
    "motivo" "MotivoRoteamento" NOT NULL,
    "estado" "EstadoItemConferencia" NOT NULL,
    "reservado_por" TEXT,
    "reservado_ate" TIMESTAMPTZ(6),
    "concluido_por" TEXT,
    "concluido_em" TIMESTAMPTZ(6),
    "tempo_conferencia_ms" INTEGER,
    "prioridade" SMALLINT NOT NULL DEFAULT 0,
    "criado_em" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "item_conferencia_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "evento_auditoria" (
    "id" TEXT NOT NULL,
    "entidade" TEXT NOT NULL,
    "entidade_id" TEXT NOT NULL,
    "acao" TEXT NOT NULL,
    "ator" TEXT NOT NULL,
    "ator_tipo" "TipoAtor" NOT NULL,
    "dados_antes" JSONB,
    "dados_depois" JSONB,
    "motivo" TEXT,
    "correlation_id" TEXT NOT NULL,
    "ocorrido_em" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "evento_auditoria_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "documento_hash_conteudo_key" ON "documento"("hash_conteudo");

-- CreateIndex
CREATE INDEX "documento_criado_em_id_idx" ON "documento"("criado_em" DESC, "id" DESC);

-- CreateIndex
CREATE INDEX "documento_estado_criado_em_idx" ON "documento"("estado", "criado_em" DESC);

-- CreateIndex
CREATE INDEX "documento_tipo_detectado_criado_em_idx" ON "documento"("tipo_detectado", "criado_em" DESC);

-- CreateIndex
CREATE INDEX "recebimento_documento_id_recebido_em_idx" ON "recebimento"("documento_id", "recebido_em");

-- CreateIndex
CREATE INDEX "tarefa_documento_id_idx" ON "tarefa"("documento_id");

-- CreateIndex
CREATE INDEX "tarefa_estado_reservada_ate_idx" ON "tarefa"("estado", "reservada_ate");

-- CreateIndex
CREATE INDEX "tentativa_processamento_estado_iniciada_em_idx" ON "tentativa_processamento"("estado", "iniciada_em");

-- CreateIndex
CREATE INDEX "tentativa_processamento_iniciada_em_idx" ON "tentativa_processamento"("iniciada_em" DESC);

-- CreateIndex
CREATE INDEX "tentativa_processamento_prompt_id_idx" ON "tentativa_processamento"("prompt_id");

-- CreateIndex
CREATE UNIQUE INDEX "tentativa_processamento_documento_id_numero_key" ON "tentativa_processamento"("documento_id", "numero");

-- CreateIndex
CREATE INDEX "extracao_tipo_documento_criada_em_idx" ON "extracao"("tipo_documento", "criada_em" DESC);

-- CreateIndex
CREATE UNIQUE INDEX "extracao_documento_id_versao_key" ON "extracao"("documento_id", "versao");

-- CreateIndex
CREATE INDEX "item_conferencia_estado_reservado_ate_criado_em_idx" ON "item_conferencia"("estado", "reservado_ate", "criado_em");

-- CreateIndex
CREATE INDEX "evento_auditoria_entidade_entidade_id_ocorrido_em_idx" ON "evento_auditoria"("entidade", "entidade_id", "ocorrido_em" DESC);

-- CreateIndex
CREATE INDEX "evento_auditoria_ocorrido_em_idx" ON "evento_auditoria"("ocorrido_em" DESC);

-- AddForeignKey
ALTER TABLE "recebimento" ADD CONSTRAINT "recebimento_documento_id_fkey" FOREIGN KEY ("documento_id") REFERENCES "documento"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tarefa" ADD CONSTRAINT "tarefa_documento_id_fkey" FOREIGN KEY ("documento_id") REFERENCES "documento"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tentativa_processamento" ADD CONSTRAINT "tentativa_processamento_documento_id_fkey" FOREIGN KEY ("documento_id") REFERENCES "documento"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tentativa_processamento" ADD CONSTRAINT "tentativa_processamento_tarefa_id_fkey" FOREIGN KEY ("tarefa_id") REFERENCES "tarefa"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "extracao" ADD CONSTRAINT "extracao_documento_id_fkey" FOREIGN KEY ("documento_id") REFERENCES "documento"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "extracao" ADD CONSTRAINT "extracao_tentativa_id_fkey" FOREIGN KEY ("tentativa_id") REFERENCES "tentativa_processamento"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "item_conferencia" ADD CONSTRAINT "item_conferencia_documento_id_fkey" FOREIGN KEY ("documento_id") REFERENCES "documento"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- ===========================================================================
-- ACRESCENTADO À MÃO — o Prisma não expressa índice parcial nem CHECK.
--
-- Nada aqui é otimização. São invariantes de negócio, e o lugar certo para
-- eles é o banco: garantia que depende da aplicação lembrar de verificar não
-- é garantia. Ver docs/07-modelo-de-dados.md.
-- ===========================================================================

-- Exatamente UMA extração vigente por documento (ADR-008, docs/07 §7.5).
-- Sem isto, um bug de concorrência produz duas "vigentes" e a leitura passa a
-- depender de sorte sobre qual linha o banco devolve primeiro.
CREATE UNIQUE INDEX "extracao_uma_vigente_por_documento"
    ON "extracao" ("documento_id")
    WHERE "vigente";

-- Chave de idempotência é única QUANDO informada. Índice único comum não
-- serviria: a chave é opcional, e vários NULL colidiriam (docs/09 §9.2).
CREATE UNIQUE INDEX "recebimento_chave_idempotencia_unica"
    ON "recebimento" ("chave_idempotencia")
    WHERE "chave_idempotencia" IS NOT NULL;

-- Um único item de conferência ABERTO por documento. Concluídos e descartados
-- podem se repetir — um documento pode voltar à fila depois de reprocessado.
CREATE UNIQUE INDEX "item_conferencia_um_aberto_por_documento"
    ON "item_conferencia" ("documento_id")
    WHERE "estado" IN ('PENDENTE', 'RESERVADO');

-- O índice do claim da fila (docs/10 §10.1). Parcial de propósito: tarefas
-- concluídas dominam a tabela em poucos dias, e não devem pesar no índice que
-- cada worker consulta a cada segundo.
CREATE INDEX "tarefa_claim"
    ON "tarefa" ("visivel_em", "prioridade" DESC, "criada_em")
    WHERE "estado" = 'PENDENTE';

-- A fila de conferência é uma fração pequena do total: indexar o todo seria
-- desperdício de escrita em todo documento aprovado automaticamente.
CREATE INDEX "documento_fila_de_conferencia"
    ON "documento" ("criado_em" DESC)
    WHERE "destino_roteamento" = 'CONFERENCIA';

-- Um documento não pode existir com tamanho zero.
ALTER TABLE "documento"
    ADD CONSTRAINT "documento_tamanho_positivo"
    CHECK ("tamanho_bytes" > 0);

-- Estado que mente sobre o próprio conteúdo é a fonte clássica de bug de
-- leitura: se o documento diz que foi processado, tipo e destino existem.
ALTER TABLE "documento"
    ADD CONSTRAINT "documento_processado_tem_resultado"
    CHECK (
        "estado" NOT IN ('PROCESSADO', 'AGUARDANDO_CONFERENCIA')
        OR ("tipo_detectado" IS NOT NULL AND "destino_roteamento" IS NOT NULL)
    );

-- Confiança é probabilidade: fora de [0,1] é defeito, não dado.
ALTER TABLE "documento"
    ADD CONSTRAINT "documento_confiancas_em_faixa"
    CHECK (
        ("confianca_classificacao" IS NULL OR ("confianca_classificacao" >= 0 AND "confianca_classificacao" <= 1))
        AND ("confianca_minima_campos" IS NULL OR ("confianca_minima_campos" >= 0 AND "confianca_minima_campos" <= 1))
    );

-- Extração humana não tem confiança probabilística. Preencher um número ali
-- seria mentira no dado (docs/07 §7.5).
ALTER TABLE "extracao"
    ADD CONSTRAINT "extracao_humana_sem_confianca"
    CHECK ("origem" <> 'HUMANA' OR "confianca_por_campo" IS NULL);
