import tseslint from 'typescript-eslint';

/**
 * As fronteiras entre camadas (docs/05-arquitetura.md, ADR-003) são verificadas
 * aqui, não confiadas à disciplina. Fronteira que depende de revisão humana
 * degrada em três meses.
 *
 * Dependências apontam para dentro:
 *
 *   interfaces/http ─┐
 *                    ├─► application ─► ports ─► domain
 *   infrastructure ──┘                            ▲
 *                                    (domain não importa de ninguém)
 *
 * `composition/` é o composition root e é a única pasta que enxerga tudo — é o
 * lugar onde as portas encontram seus adaptadores. Nome de camada é vocabulário
 * arquitetural, por isso em inglês; o conteúdo dos arquivos é o vocabulário do
 * escritório, por isso em português (AGENTS.md §5).
 */

const CAMADAS = {
  application: '**/application/**',
  domain: '**/domain/**',
  infrastructure: '**/infrastructure/**',
  interfaces: '**/interfaces/**',
  ports: '**/ports/**',
  worker: '**/worker/**',
};

/** Pacotes que caracterizam I/O ou não-determinismo: proibidos no domínio. */
const PACOTES_DE_IO = [
  'node:*',
  'fs',
  'path',
  'crypto',
  'fastify',
  '@fastify/*',
  '@prisma/*',
  'prisma',
  'pino',
  'file-type',
  'ulid',
];

const proibirImportes = (grupos, mensagem) => ({
  'no-restricted-imports': ['error', { patterns: [{ group: grupos, message: mensagem }] }],
});

export default tseslint.config(
  {
    ignores: ['dist/**', 'node_modules/**', 'coverage/**', 'docs/**', 'prisma/generated/**'],
  },

  ...tseslint.configs.recommended,

  {
    rules: {
      '@typescript-eslint/consistent-type-imports': 'error',
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_' }],
      'no-console': 'error',
      eqeqeq: ['error', 'always'],
    },
  },

  // ─── domain: sem I/O, sem framework, sem relógio, sem aleatoriedade ─────────
  {
    files: ['src/domain/**/*.ts'],
    rules: {
      ...proibirImportes(
        [
          CAMADAS.application,
          CAMADAS.infrastructure,
          CAMADAS.interfaces,
          CAMADAS.ports,
          CAMADAS.worker,
          ...PACOTES_DE_IO,
        ],
        'O domínio não importa de nenhuma outra camada nem faz I/O. Ver ADR-003 e AGENTS.md §3.',
      ),
      'no-restricted-syntax': [
        'error',
        {
          selector: "CallExpression[callee.object.name='Date'][callee.property.name='now']",
          message: 'O domínio não lê o relógio: receba o instante como parâmetro ou use a porta Relogio. Ver AGENTS.md §3.',
        },
        {
          selector: "NewExpression[callee.name='Date'][arguments.length=0]",
          message: 'O domínio não lê o relógio: receba o instante como parâmetro ou use a porta Relogio.',
        },
        {
          selector: "CallExpression[callee.object.name='Math'][callee.property.name='random']",
          message: 'O domínio é determinístico: aleatoriedade entra por parâmetro.',
        },
      ],
    },
  },

  // ─── ports: contratos escritos na linguagem do domínio ─────────────────────
  {
    files: ['src/ports/**/*.ts'],
    rules: proibirImportes(
      [CAMADAS.application, CAMADAS.infrastructure, CAMADAS.interfaces, CAMADAS.worker],
      'Uma porta só conhece o domínio. Implementações vivem em infrastructure.',
    ),
  },

  // ─── application: orquestra portas, nunca adaptadores concretos ────────────
  {
    files: ['src/application/**/*.ts'],
    rules: proibirImportes(
      [CAMADAS.infrastructure, CAMADAS.interfaces, 'fastify', '@fastify/*', '@prisma/*'],
      'Casos de uso falam com portas, não com adaptadores concretos nem com HTTP. Ver AGENTS.md §3.',
    ),
  },

  // ─── interfaces/http: traduz HTTP, não conversa com banco ──────────────────
  {
    files: ['src/interfaces/**/*.ts'],
    rules: proibirImportes(
      [CAMADAS.infrastructure, '@prisma/*'],
      'A borda HTTP chama casos de uso. Quem escolhe adaptadores é composicao/.',
    ),
  },

  // ─── testes: podem tudo, exceto esquecer o `await` ─────────────────────────
  {
    files: ['**/*.teste.ts', 'testes/**/*.ts'],
    rules: {
      'no-restricted-imports': 'off',
      'no-restricted-syntax': 'off',
    },
  },

  // ─── scripts e composition root ────────────────────────────────────────────
  {
    files: ['src/composition/**/*.ts', 'scripts/**/*.ts'],
    rules: {
      'no-restricted-imports': 'off',
      'no-console': 'off',
    },
  },
);
