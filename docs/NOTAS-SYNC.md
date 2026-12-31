# Notas: como salvar funciona e validação por tipo de mudança

Referência (modelo da 1.48.0, 11/11/2026), movida literalmente do CLAUDE.md. Contexto da versão em HISTORICO.md.

### Como salvar funciona

- notas/indice.json contém metadados e SHA; o app consulta o índice com ETag. O documento fica em notas/paginas/<id>.json e é lido ao abrir ou quando muda o SHA da página aberta.
- Cada edição entra na fila local por página; após cerca de 8 s sem digitar (1,5 s até a 2.18.3), PUT da página inteira e do índice. Em 409, a gravação local vence; o índice é relido para preservar as outras entradas. A fila só sai após ambas as confirmações.
- Versões consulta commits do arquivo; restaurar cria uma gravação nova. Cache IndexedDB bcbr é opcional. Sem espaço na fila local, tenta PUT imediato; se também estiver offline, o conteúdo fica apenas na memória até conseguir enviar.
- A migração retira conteúdo de páginas do plano só depois de confirmar arquivos e índice. paginasEmArquivos: 2 marca o formato; conteúdo reintroduzido por cliente antigo passa novamente pela migração. Revisar os limites de migração no brief antes de uso real.

### Validação por tipo de mudança

- Mudança de layout: node teste/rapido.js (somente interface/tema/layout, limite de 28 s).
- Mudança em build/sync-notas.js: node --test teste/ e node teste/interpretar.test.js; regenerar com node build/montar-node.js.
- Testes do contrato revogado (fusão por bloco, bases e detector) foram substituídos por teste/sync-notas.test.js (inclui fila legada e autocura). Regressões de interface readaptadas à área principal; Versões/Restaurar e última página em teste/versoes-browser.test.js.
