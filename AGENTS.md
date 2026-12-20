# Radio (ex-Banco CBR) — app PWA
(título antigo: # Banco CBR (app))

PWA de estudo/organização do Artur (questões, Tarefas, Calendário, Notas, Preliminares, Flashcards). Uso pessoal. Repo PÚBLICO: só código, nada de questões, dados de paciente, tokens ou nomes de PC/usuário do trabalho.
Versão vigente: `versao.txt` (2.16.0 em 20/12/2026; o histórico em docs/ acompanha os commits). Publicado em https://arturaragao.github.io/radio/.
Kit UI v3.0 (19/12/2026): `vendor/kit-ui/kit-ui.css` e `vendor/kit-ui/kit-ui.js` incluídos e pré-cacheados no `sw.js`, com ponte semântica Sépia e Âmbar escopada em `build/notas.css` (sem sobrescrever o visual das outras abas).
Fonte da verdade do projeto: `CLAUDE.md` do repo PRIVADO de dados (questões e progresso ficam lá; o app lê com a chave do GitHub de cada aparelho). Leia-o antes de mexer.

## Estrutura
- `fonte/` artefato-base; `build/` trocas e módulos (`montar.py`, `montar-node.js`, `banco.js`, `notas.js`, `notas2.js`, `sync-notas.js`, `sync-fila.js`, `offline.js`, `busca.js`, `foco.js`, `flashcards.js`, `preliminares.js`, `semana.js`, `*.css`); `vendor/tiptap.js` (fonte em `build/vendor-src/`).
- `index.html` + `app.js` são GERADOS: nunca editar à mão. `shim.js` (GitHub privado, Gemini), `sw.js` (offline e imagens), `versao.txt`, `manifest.webmanifest`, ícones.
- `teste/` testes Node/Chrome; `laudos/`; `README.md`.

## Comandos
- Gerar: `python build/montar.py` (ou sem Python: `node build/montar-node.js`).
- Testar: `node --test teste/`; interface/layout: `node teste/rapido.js`; sync das Notas: `node --test teste/` + `node teste/interpretar.test.js`, depois regenerar com `node build/montar-node.js`.
- Publicar: commit + push + merge sozinho, sem perguntar (regra do Artur); instalar a versão nova depois.
- Regenerar Tiptap: `cd build/vendor-src && npm install && npm run build`.

## Regras vigentes do Artur
- Dificuldade só pelo acerto dos alunos PersonalRad (>60 fácil, <30 difícil, resto média; sem % = sem dificuldade).
- Quiz: antes de responder, nenhuma classificação visível; depois, classificação do banco (`tags`/`cl`) e `pr_tags` em blocos separados. Painel/estatísticas/RI usam `ar` e `tags`/`cl`, nunca `pr_tags`.
- Prova fixa em 12/12/2026; RI fixa em 50 por dia; app abre em Notas.
- Tema Sépia nítido (claro e escuro) com contraste WCAG >=4,5; nome "Radio" (chaves/repos/caminhos NÃO renomeados).
- [stated] Notas, toggles aninhados (2.10.0-2.10.1, 16/12/2026): o texto não pode ir afinando para a direita a cada nível. Conteúdo do toggle volta para baixo da seta (12 px por nível no celular, 14 no PC) e o nível aparece numa linha de 1 px bem sutil à esquerda com tom por nível (marrom, verde, azul, rosa, repete); seta de 28 px no celular com toque de 44 px. CSS no fim de `build/notas.css`.
- [stated] Notas no celular (2.10.1): pastas da barra lateral começam todas fechadas (no PC, Atlas e Laudos abertas).
- Notas: nunca perder texto (união de blocos por id, página vazia nunca sobrescreve remoto); toggle aberto/fechado fica só no aparelho.
- Sem depurar por navegador/site; teste com dados fictícios (`teste/servidor.js --simulado`).

- [stated] Banco de Laudos (2.14.0, 16/12/2026): ele precisa garantir que os laudos da extensão Copiar Laudos cheguem. `laudos/lib/chegadas.js`: extrato (meta "extrato", só no aparelho) de chegadas e erros, menu Mais opções › "📥 Chegadas e erros" com conferência extensão x Banco (`faltandoNoApp`) e "Trazer agora"; sincronização com a extensão em segundo plano com o Radio aberto em qualquer tela (`iniciarFundo`, chamado no fim de `build/busca.js`; `naVez` impede duas ao mesmo tempo); `comExtensao` manda à extensão o op `recebidos` (extensão 1.25.0 mostra no painel o que falta). Prova: `node --test teste/chegadas.test.js`.
- Banco de Laudos (1.95.0): tela inicial por área (Neuro; Cabeça e Pescoço › TC/RM › região) e "Todos os exames"; regras em `laudos/lib/areas.js` (cópia idêntica na extensão do repo Artur-); prova: `node --test teste/laudos-areas-browser.test.js`.

- Notas Laudos (2.5.0): `laudos/notas-laudos.js` (tela) + `laudos/lib/glossario.js` (motor puro, sem IA) + `laudos/lib/glossario-mapa.js` (temas e termos; o id de cada nó é PERMANENTE). Na tela é `NT.laudos` + `NT.nl`. Mudou regra do motor: subir `MOTOR` em notas-laudos.js (refaz o cache).
- Ligação achado/conclusão (2.6.0): `entradasDoLaudo` lê o laudo inteiro (várias frases por conclusão); se `ia.laudos[h]` existe, vale a leitura da IA. `unidades()` numera as frases e gera o h: mudar o corte das frases (`frases`) devolve TODOS os laudos à fila da IA.
- Edições e lote da IA ficam no repo privado, `glossario/` (`edicoes`, `lote`, `mapa`, `ia`.json), sem nº de acesso; pedido "classifica o glossário" = `scripts/glossario_lote.py` de lá. Prova: `node --test teste/glossario.test.js teste/notas-laudos-browser.test.js`.

## Armadilhas ativas
- `app.js`/`index.html` editados à mão somem no próximo build → altere `build/` ou `fonte/` e regenere.
- A versão do Radio é controlada por `VERSAO` em `build/montar.py` (nunca editar `versao.txt` direto, pois o build sobrescreve `versao.txt`, `index.html`, `app.js` e `sw.js`).
- `teste/build.test.js` #1 só passa depois do commit quando `montar-node.js` muda.
- `ri-dia.test.js` pode falhar só em sequência (instável; passa sozinho).
- Perda de notas por arquivo vazio "mais novo" na migração (1.49.1) → ver docs/HISTORICO.md antes de mexer em `sync-notas.js`.

## Abrir sob demanda
- `docs/HISTORICO.md` — mudanças por versão (1.23 a 1.67) e causas de bugs; abrir antes de tocar numa área já alterada.
- `docs/NOTAS-SYNC.md` — como o salvamento das Notas funciona e qual teste rodar por tipo de mudança; abrir ao mexer em sync/fila das Notas.

Referência do README: @README.md
**Fonte da verdade do projeto: `CLAUDE.md` do repo privado de dados** — leia antes de mexer. Não editar `app.js`/`index.html` à mão (gerados por `python build/montar.py`).
