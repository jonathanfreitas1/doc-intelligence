@AGENTS.md

# Específico do Claude Code

As instruções do projeto estão em [`AGENTS.md`](AGENTS.md), importado acima.
Este arquivo guarda apenas o que é particular a esta ferramenta, para que
`AGENTS.md` continue servindo a qualquer agente.

## Registro obrigatório

O uso de IA faz parte da entrega deste projeto. Toda sessão de trabalho precisa
terminar com os prompts extraídos e versionados:

```bash
python3 docs/registro-de-ia/extrair-prompts.py <transcricao.jsonl> docs/registro-de-ia/prompts
```

A transcrição crua **nunca** vai para o repositório — ela carrega o contexto
inteiro da máquina (outros projetos, memória do agente, caminhos, e-mail) e
violaria a regra de "nenhum dado real". Está no `.gitignore`. O que se versiona
são os prompts extraídos. O porquê está em
[`docs/registro-de-ia/README.md`](docs/registro-de-ia/README.md).

## Verificação antes de afirmar

Este projeto é avaliado pela honestidade do que está escrito. Antes de dizer que
algo funciona, rode. Antes de dizer que um requisito está atendido, aponte o
teste. Quando não souber, diga que não sabe e o que faria para descobrir — vale
mais do que uma afirmação que não se sustenta na leitura do código.
