// Banco CBR app 2.18.0 — gerado por build/montar.py a partir do artefato (não editar à mão)
// Radio 1.65.0: fila durável unificada em IndexedDB (Notas, Progresso, Semana), reenvio automático,
// backoff de rate limit/chave, faixa fixa >10 min/erro, detalhes, exportação JSON e beforeunload.
(function (root) {
  const DB_NOME = 'bcbr-fila', STORE = 'fila', LS_META = 'bcbr_fila_meta', LS_PROG = 'bcbr_fila_prog';
  const CINCO_MIN = 5 * 60 * 1000, IDB_MS = 2500;
  // 1.88.0: backoff do reenvio automatico 30 s -> 60 s -> 2 min -> 4 min -> 5 min (teto).
  const atrasoBackoff = (falhas) => Math.min(300000, 30000 * Math.pow(2, Math.max(0, Math.min(4, (falhas || 1) - 1))));
  // Falha que exige acao (nao some sozinha com mais tentativas): a unica que ainda mostra a faixa discreta.
  const erroPermanente = (msg) => /alteração preservada|Migração incompleta|Página ocupada|^GitHub 4(?!29)\d\d/.test(String(msg || ''));
  const clone = (x) => (x == null ? x : JSON.parse(JSON.stringify(x)));
  const fmtHora = (ms) => {
    const d = new Date(ms);
    return String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0');
  };
  const tokAtual = () => { try { return (typeof window !== 'undefined' && window.BCBR?.credId?.()) || localStorage.getItem('bcbr_gh_token') || ''; } catch (e) { return ''; } };

  let dbRef = null, dbAbrindo = null, hidratando = null, drenando = null, idbFalhou = false;
  let writesEmCurso = Promise.resolve();
  let conflitoAte = 0, conflitoDesc = '', ultimoErro = '', uiTimer = null, retryTimer = null;
  let falhasSeguidas = 0, backoffAte = 0, hidratouDb = false;
  const memMap = new Map();
  const hidratadores = { progresso: null, semana: null };
  const hidratadosTipos = { progresso: false, semana: false };
  const drenadores = [];

  function marcaIdbIndisponivel() {
    idbFalhou = true;
    if (typeof window !== 'undefined' && window.BCBR) window.BCBR.idbIndisponivel = true;
    try { atualizaUI(); } catch (e) {}
  }

  function abrirDb() {
    if (dbRef) return Promise.resolve(dbRef);
    if (dbAbrindo) return dbAbrindo;
    if (typeof indexedDB === 'undefined') return Promise.resolve(null);
    if (typeof window !== 'undefined' && window.BCBR?.idbIndisponivel) {
      idbFalhou = true;
      return Promise.resolve(null);
    }
    dbAbrindo = new Promise((ok) => {
      let fim = false;
      const done = (d, falhou) => {
        if (fim) return;
        fim = true;
        if (tm && typeof clearTimeout === 'function') clearTimeout(tm);
        if (falhou) marcaIdbIndisponivel();
        ok(d);
      };
      const tm = typeof setTimeout === 'function' ? setTimeout(() => done(null, true), IDB_MS) : null;
      if (typeof tm?.unref === 'function') tm.unref();
      try {
        const req = indexedDB.open(DB_NOME, 1);
        req.onupgradeneeded = () => {
          const d = req.result;
          if (!d.objectStoreNames.contains(STORE)) d.createObjectStore(STORE, { keyPath: 'id' });
        };
        req.onsuccess = () => {
          const d = req.result;
          if (d) d.onversionchange = () => { try { d.close?.(); } catch (e) {} if (dbRef === d) { dbRef = null; dbAbrindo = null; } };
          if (fim) { try { d?.close?.(); } catch (e) {} return; }
          dbRef = d;
          done(dbRef, false);
        };
        req.onerror = () => done(null, true);
        req.onblocked = () => done(null, true);
      } catch (e) { done(null, true); }
    });
    return dbAbrindo;
  }

  function idbOp(modo, fn) {
    const exec = (d) => {
      if (!d) return Promise.resolve(null);
      return new Promise((ok) => {
        let fim = false;
        const done = (v) => {
          if (fim) return;
          fim = true;
          if (tm && typeof clearTimeout === 'function') clearTimeout(tm);
          ok(v);
        };
        const tm = typeof setTimeout === 'function' ? setTimeout(() => done(null), IDB_MS) : null;
        if (typeof tm?.unref === 'function') tm.unref();
        try {
          const tx = d.transaction(STORE, modo);
          const st = tx.objectStore(STORE);
          const r = fn(st);
          tx.oncomplete = () => done(r && 'result' in r ? r.result : true);
          tx.onerror = tx.onabort = () => done(null);
        } catch (e) { done(null); }
      });
    };
    if (dbRef) return exec(dbRef);
    return abrirDb().then(exec);
  }

  function espelhaMetaLS() {
    try {
      const lista = [...memMap.values()].map((r) => ({
        id: r.id, tipo: r.tipo, titulo: r.titulo, detalhe: r.detalhe || '',
        criadoEm: r.criadoEm, atualizadoEm: r.atualizadoEm, rev: r.rev, erro: r.erro || ''
      }));
      if (lista.length) localStorage.setItem(LS_META, JSON.stringify(lista));
      else localStorage.removeItem(LS_META);
    } catch (e) {}
  }

  // Hidratação síncrona mínima do localStorage antes do primeiro render.
  try {
    const rawMeta = localStorage.getItem(LS_META);
    if (rawMeta) {
      const l = JSON.parse(rawMeta);
      if (Array.isArray(l)) l.forEach((r) => { if (r && r.id) memMap.set(r.id, r); });
    }
  } catch (e) {}

  function gravaItem(rec) {
    if (!rec || !rec.id) return Promise.resolve(false);
    const ant = memMap.get(rec.id);
    const agora = Date.now();
    const item = {
      id: rec.id,
      tipo: rec.tipo || 'outro',
      titulo: rec.titulo || rec.id,
      detalhe: rec.detalhe || '',
      criadoEm: ant?.criadoEm || rec.criadoEm || agora,
      atualizadoEm: rec.atualizadoEm || agora,
      rev: rec.rev != null ? rec.rev : agora,
      payload: rec.payload !== undefined ? clone(rec.payload) : ant?.payload,
      erro: rec.erro != null ? rec.erro : (ant?.erro || ''),
    };
    memMap.set(item.id, item);
    espelhaMetaLS();
    const p = idbOp('readwrite', (st) => st.put(item)).then((ok) => !!ok);
    writesEmCurso = writesEmCurso.then(() => p).catch(() => {});
    atualizaUI();
    return p;
  }

  function confirmaItem(id, rev) {
    const cur = memMap.get(id);
    if (!cur) return Promise.resolve(true);
    if (rev != null && cur.rev != null && cur.rev !== rev) return Promise.resolve(false);
    memMap.delete(id);
    espelhaMetaLS();
    if (!contar()) {
      clearTimeout(retryTimer);
      retryTimer = null;
      backoffAte = 0;
    }
    const p = idbOp('readwrite', (st) => st.delete(id)).then(() => true);
    writesEmCurso = writesEmCurso.then(() => p).catch(() => {});
    atualizaUI();
    return p;
  }

  function salvaSnapshotProgLS(snap) {
    try {
      if (!snap || (!snap.dirty?.length && !snap.estDirty)) localStorage.removeItem(LS_PROG);
      else localStorage.setItem(LS_PROG, JSON.stringify(snap));
    } catch (e) {}
  }

  function leSnapshotProgLS() {
    try {
      const raw = localStorage.getItem(LS_PROG);
      return raw ? JSON.parse(raw) : null;
    } catch (e) { return null; }
  }

  function aplicaHidratador(tipo) {
    if (!hidratouDb || hidratadosTipos[tipo] || typeof hidratadores[tipo] !== 'function') return;
    hidratadosTipos[tipo] = true;
    if (tipo === 'semana') {
      try { hidratadores.semana(memMap.get('semana:plano') || null); } catch (e) {}
    } else if (tipo === 'progresso') {
      const progs = [...memMap.values()].filter((r) => r.tipo === 'progresso');
      try { hidratadores.progresso(progs, leSnapshotProgLS()); } catch (e) {}
    }
  }

  function hidrata() {
    if (hidratando) return hidratando;
    hidratando = (async () => {
      try { await abrirDb(); } catch (e) {}
      const todos = await idbOp('readonly', (st) => st.getAll());
      if (Array.isArray(todos)) {
        for (const r of todos) {
          if (!r || !r.id) continue;
          const cur = memMap.get(r.id);
          if (!cur || !cur.payload || (r.atualizadoEm || 0) >= (cur.atualizadoEm || 0)) {
            memMap.set(r.id, r);
          }
        }
        espelhaMetaLS();
      }
      if (typeof SyncNotas !== 'undefined' && SyncNotas.pronto) {
        await Promise.race([
          SyncNotas.pronto.catch(() => {}),
          new Promise((r) => {
            if (typeof setTimeout !== 'function') return r();
            const t = setTimeout(r, IDB_MS);
            if (typeof t?.unref === 'function') t.unref();
          }),
        ]);
      }
      hidratouDb = true;
      aplicaHidratador('semana');
      aplicaHidratador('progresso');
      atualizaUI();
      if (typeof window !== 'undefined' && contar() > 0 && (typeof navigator === 'undefined' || navigator.onLine !== false)) {
        setTimeout(() => { if (contar() > 0) tentarAgora('abertura'); }, 0);
      }
      return true;
    })();
    return hidratando;
  }

  function listar(comPayload = false) {
    const mapa = new Map();
    const poe = (r) => {
      if (!r || !r.id) return;
      const ant = mapa.get(r.id);
      if (!ant) { mapa.set(r.id, { ...r }); return; }
      mapa.set(r.id, {
        ...ant,
        ...r,
        criadoEm: Math.min(ant.criadoEm || r.criadoEm || Date.now(), r.criadoEm || ant.criadoEm || Date.now()),
        atualizadoEm: Math.max(ant.atualizadoEm || 0, r.atualizadoEm || 0),
        payload: r.payload !== undefined ? r.payload : ant.payload,
      });
    };

    for (const r of memMap.values()) {
      if (r.tipo === 'nota' && typeof SyncNotas !== 'undefined') continue;
      if (r.tipo === 'progresso' && typeof dirty !== 'undefined') {
        const k = r.id.slice(5);
        if (k === 'estado' && typeof estDirty !== 'undefined' && !estDirty) continue;
        if (k !== 'estado' && !dirty.has(k)) continue;
      }
      if (r.tipo === 'semana' && typeof SM !== 'undefined' && !SM.sujo) continue;
      poe(comPayload ? r : { id: r.id, tipo: r.tipo, titulo: r.titulo, detalhe: r.detalhe, criadoEm: r.criadoEm, atualizadoEm: r.atualizadoEm, erro: r.erro });
    }

    if (typeof SyncNotas !== 'undefined' && typeof SyncNotas.pendentesDetalhe === 'function') {
      for (const n of SyncNotas.pendentesDetalhe(comPayload)) poe(n);
    }
    if (typeof SM !== 'undefined' && SM.sujo) {
      const m = memMap.get('semana:plano');
      const msgs = Array.isArray(SM.pendMsgs) && SM.pendMsgs.length ? SM.pendMsgs.join(', ') : (m?.detalhe || 'Alterações no plano');
      poe({
        id: 'semana:plano', tipo: 'semana', titulo: 'Semana / Tarefas', detalhe: msgs,
        criadoEm: SM.sujoDesde || m?.criadoEm || Date.now(),
        atualizadoEm: m?.atualizadoEm || Date.now(),
        erro: SM.erro || '',
        ...(comPayload ? { payload: { d: SM.d, base: SM.base } } : {}),
      });
    }
    if (typeof dirty !== 'undefined') {
      const addProg = (k, titulo, payload) => {
        const id = 'prog:' + k, m = memMap.get(id);
        poe({
          id, tipo: 'progresso', titulo: m?.titulo || titulo, detalhe: m?.detalhe || '',
          criadoEm: m?.criadoEm || Date.now(), atualizadoEm: m?.atualizadoEm || Date.now(),
          erro: m?.erro || '', ...(comPayload ? { payload: payload !== undefined ? payload : m?.payload } : {}),
        });
      };
      if (typeof estDirty !== 'undefined' && estDirty) addProg('estado', 'Configurações e blocos', typeof cfg !== 'undefined' ? { over, cfg, u: estU, resetAt } : undefined);
      for (const k of dirty) {
        let tit = 'Progresso (' + k + ')';
        if (/^\d{4}-\d{2}-\d{2}$/.test(k)) tit = 'Questões respondidas (' + k + ')';
        else if (k.startsWith('s:')) tit = 'Revisões de flashcards';
        else if (k.startsWith('c:')) tit = 'Cartões de flashcards';
        else if (k === 'av:0') tit = 'Avaliações de flashcards';
        else if (k.startsWith('p:')) tit = 'Edições / pontos de ensino';
        else if (k.startsWith('i:')) tit = 'Comentários de IA';
        else if (k.startsWith('m:')) tit = 'Manual metodológico';
        else if (k.startsWith('g:')) tit = 'Imagens do usuário';
        addProg(k, tit, comPayload && progBridge ? docPayload(k, progBridge.get()) : undefined);
      }
    }
    return [...mapa.values()].sort((a, b) => (a.criadoEm || 0) - (b.criadoEm || 0));
  }

  function contar() { return listar(false).length; }
  function temPendencia() {
    if (typeof NT !== 'undefined' && NT.sujo) return true;
    return contar() > 0;
  }
  function idadeMaxMs(agora = Date.now()) {
    const l = listar(false);
    if (!l.length) return 0;
    let min = Infinity;
    for (const x of l) min = Math.min(min, x.criadoEm || agora);
    return Math.max(0, agora - min);
  }

  function descreveErro(e) {
    if (!e) return '';
    if (e.chave || e.status === 401 || (e.status === 403 && !e.limite)) return 'Chave do GitHub inválida ou vencida → Config › Sincronização';
    if (e.limite || e.status === 429) return e.ate ? ('Limite do GitHub, tenta às ' + fmtHora(e.ate)) : 'Limite do GitHub';
    if ((typeof navigator !== 'undefined' && navigator.onLine === false) || (!e.status && (e.name === 'TypeError' || /fetch|network|offline|conex|timeout|aborted/i.test(e.message || '')))) return 'Sem internet';
    return String(e.message || 'Erro de sincronização');
  }

  function estadoResumo(agora = Date.now()) {
    const b = (typeof window !== 'undefined' && window.BCBR) || {};
    const l = listar(false), n = l.length;
    const idade = l.reduce((mx, x) => Math.max(mx, Math.max(0, agora - (x.criadoEm || agora))), 0);
    const offline = (typeof navigator !== 'undefined' && navigator.onLine === false) || !!b.semRede;
    const chaveErro = !!(b.chaveErro && (!b.chaveErroToken || b.chaveErroToken === tokAtual()));
    const limite = (b.pausaAte || 0) > agora;
    const ntResumo = typeof SyncNotas !== 'undefined' && SyncNotas.resumo ? SyncNotas.resumo() : null;
    const enviando = !!drenando || !!ntResumo?.enviando || (typeof syncSt !== 'undefined' && syncSt === 'saving') || (typeof RD !== 'undefined' && RD.enviando > 0);
    const conectado = typeof DB !== 'undefined' && !!DB;
    const volatil = !!ntResumo?.volatil;
    const idbIndisponivel = idbFalhou || !!b.idbIndisponivel;
    const basePend = n === 1 ? '1 alteração pendente — salva neste PC' : `${n} alterações pendentes — salvas neste PC`;
    const erroRaw = ntResumo?.erro || (typeof SM !== 'undefined' && SM.erro) || (typeof RD !== 'undefined' && RD.erro) || ultimoErro || '';

    let cls = 'local', texto = 'Só neste aparelho', curto = 'Local', faixaTexto = '', mostrarFaixa = false;
    if (chaveErro) {
      cls = 'err';
      curto = 'Chave inválida';
      texto = 'Chave do GitHub inválida ou vencida → Config › Sincronização';
      mostrarFaixa = true;
      faixaTexto = texto + (n ? ` (${n} ${n === 1 ? 'pendente — salva neste PC' : 'pendentes — salvas neste PC'})` : '');
    } else if (limite) {
      cls = 'pend';   // 1.88.0: limite do GitHub e temporario (a fila reenvia sozinha): so a bolinha amarela, sem faixa
      curto = 'Limite GitHub';
      texto = b.limiteMsg || ('Limite do GitHub, tenta às ' + fmtHora(b.pausaAte));
    } else if (volatil) {
      cls = 'err';
      curto = 'Pendente';
      texto = 'Pendente — mantenha esta aba aberta';
      mostrarFaixa = true;
      faixaTexto = texto;
    } else if (n > 0) {
      cls = offline ? 'pend' : enviando ? 'saving' : 'pend';
      const semRedeErr = erroRaw && /^Sem internet/i.test(erroRaw);
      curto = enviando ? 'Salvando…' : (n === 1 ? '1 pendente' : `${n} pendentes`);
      texto = offline ? `${basePend} · Sem internet` : enviando ? 'Salvando…' : (erroRaw && !semRedeErr ? `${basePend} · ${erroRaw}` : basePend);
      // 1.88.0: sem faixa de pendencia (a fila reenvia sozinha; o unico sinal e a bolinha amarela). Faixa so para falha permanente.
      if (!offline && !enviando && idade >= CINCO_MIN && erroPermanente(erroRaw)) {
        mostrarFaixa = true;
        faixaTexto = `Uma alteração não pôde ser enviada (${erroRaw}); continua salva neste PC.`;
      }
    } else if (offline) {
      cls = 'pend';
      curto = 'Sem internet';
      texto = 'Sem internet';
    } else if (conflitoAte > agora) {
      cls = 'ok';
      curto = 'Mesclado';
      texto = 'Conflito resolvido';
    } else if (conectado) {
      cls = 'ok';
      curto = 'Sincronizado';
      texto = 'Sincronizado';
    }
    if (idbIndisponivel && !mostrarFaixa) {
      mostrarFaixa = true;
      faixaTexto = n > 0
        ? `${basePend} · IndexedDB indisponível (modo seguro no localStorage)`
        : 'IndexedDB indisponível — fila em modo seguro (localStorage).';
    }

    return {
      cls, texto, curto, chaveErro, limite, offline, enviando, conectado, idbIndisponivel,
      conflito: conflitoAte > agora, conflitoDesc, pendentes: n, idadeMaxMs: idade,
      mostrarFaixa, faixaTexto, erro: erroRaw,
    };
  }

  function pintaFaixa(est) {
    if (typeof document === 'undefined') return;
    const fx = document.getElementById('rd_faixa');
    if (!fx) return;
    if (!est.mostrarFaixa) {
      fx.hidden = true;
      return;
    }
    fx.hidden = false;
    fx.className = 'rd-faixa ' + (est.chaveErro ? 'rd-fx-erro' : 'rd-fx-aviso');
    const escFn = typeof esc === 'function' ? esc : (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
    const msg = est.faixaTexto || est.texto;
    const chaveHtml = est.chaveErro ? '<button type="button" class="b s rd-fx-bt" onclick="rdIrConfigSync()">Config › Sincronização</button>' : '';
    const html = `<span class="rd-fx-txt">${escFn(msg)}</span><span class="rd-fx-bts">${chaveHtml}<button type="button" class="b s rd-fx-bt" onclick="rdTentarAgora()">Tentar agora</button><button type="button" class="b s rd-fx-bt" onclick="rdSyncAbre()">Ver detalhes</button></span>`;
    if (fx.innerHTML !== html) fx.innerHTML = html;
  }

  function atualizaUI() {
    if (typeof document === 'undefined') return;
    const est = estadoResumo();
    const el = document.getElementById('sync');
    if (el) {
      el.className = est.cls;
      el.title = est.texto;
      el.setAttribute('aria-label', est.texto);   // 1.88.0: so a bolinha fica visivel; o texto fica para leitor de tela/title
      const sp = el.querySelector('span');
      const lbl = est.curto || est.texto;
      if (sp && sp.textContent !== lbl) sp.textContent = lbl;
    }
    if (typeof rdPinta === 'function') rdPinta(est);
    pintaFaixa(est);
    if (typeof ofPinta === 'function') ofPinta();
  }

  function marcaConflitoResolvido(desc = '') {
    conflitoAte = Date.now() + 8000;
    conflitoDesc = desc;
    atualizaUI();
    clearTimeout(uiTimer);
    uiTimer = setTimeout(atualizaUI, 8200);
    if (typeof uiTimer?.unref === 'function') uiTimer.unref();
  }

  function agendaRetry(atrasoMs) {
    clearTimeout(retryTimer);
    retryTimer = setTimeout(() => {
      if (contar() > 0) tentarAgora('backoff');
    }, Math.max(500, atrasoMs));
    if (typeof retryTimer?.unref === 'function') retryTimer.unref();
  }

  function aoFalhar(e) {
    ultimoErro = descreveErro(e);
    falhasSeguidas++;
    const b = (typeof window !== 'undefined' && window.BCBR) || {};
    if (e?.limite || e?.status === 429 || (b.pausaAte || 0) > Date.now()) {
      const espera = Math.max(1000, (b.pausaAte || Date.now() + 60000) - Date.now() + 500);
      agendaRetry(espera);
    } else if (!(e?.chave || e?.status === 401 || e?.status === 403)) {
      const espera = atrasoBackoff(falhasSeguidas);
      backoffAte = Date.now() + espera;
      agendaRetry(espera);
    }
    atualizaUI();
  }

  async function tentarAgora(motivo = 'manual') {
    await hidrata();
    await writesEmCurso;
    const b = (typeof window !== 'undefined' && window.BCBR) || {};
    if ((b.pausaAte || 0) > Date.now()) {
      atualizaUI();
      agendaRetry(b.pausaAte - Date.now() + 500);
      return false;
    }
    if (motivo === 'manual' || motivo === 'online' || motivo === 'chave') {
      backoffAte = 0;
      falhasSeguidas = 0;
    }
    if (motivo === 'manual') {
      b.limpaChaveErro?.();
      b.semRede = false;
      ultimoErro = '';
    } else {
      if (b.chaveErro && (!b.chaveErroToken || b.chaveErroToken === tokAtual())) { atualizaUI(); return false; }
      if (typeof navigator !== 'undefined' && navigator.onLine === false) { atualizaUI(); return false; }
      if (motivo === 'timer30s' && backoffAte > Date.now()) { atualizaUI(); return false; }
    }
    if (drenando) return drenando;
    drenando = (async () => {
      let tudoOk = true;
      atualizaUI();
      try {
        const podeSeguir = () => !((b.pausaAte || 0) > Date.now()) && !(b.chaveErro && (!b.chaveErroToken || b.chaveErroToken === tokAtual())) && !b.semRede;
        if (typeof SyncNotas !== 'undefined') {
          const okN = await SyncNotas.enviar();
          if (okN === false) tudoOk = false;
        }
        if (podeSeguir() && typeof flush === 'function' && ((typeof dirty !== 'undefined' && dirty.size) || (typeof estDirty !== 'undefined' && estDirty))) {
          const okF = await flush();
          if (okF === false) tudoOk = false;
        }
        if (podeSeguir() && typeof SM !== 'undefined' && SM.sujo && typeof smEnviaSujoSync === 'function') {
          const okS = await smEnviaSujoSync();
          if (okS === false) tudoOk = false;
        }
        for (const fn of drenadores) {
          try { if ((await fn()) === false) tudoOk = false; } catch (e) { tudoOk = false; }
        }
        if (tudoOk && !contar()) {
          backoffAte = 0;
          falhasSeguidas = 0;
          ultimoErro = '';
          if (typeof SM !== 'undefined') SM.erro = '';
          if (typeof RD !== 'undefined') RD.erro = '';
        }
        return tudoOk;
      } finally {
        drenando = null;
        atualizaUI();
      }
    })();
    return drenando;
  }

  function registraHidratador(tipo, fn) {
    hidratadores[tipo] = fn;
    hidratadosTipos[tipo] = false;
    if (hidratouDb) aplicaHidratador(tipo);
  }
  function registraDrenador(fn) { drenadores.push(fn); }

  let progBridge = null, ultEstSnap = '';
  const progRevs = Object.create(null);
  function estadoSnap(over, cfg, resetAt) {
    try { return JSON.stringify({ over, cfg, resetAt }); } catch (e) { return ''; }
  }
  function revProgresso(k) { return progRevs[k] || 0; }
  function docPayload(k, st) {
    if (k === 'estado') return { over: st.over, cfg: st.cfg, u: st.estU, resetAt: st.resetAt };
    if (k.startsWith('c:')) { const n = +k.slice(2); return { items: st.cards.filter((c) => !c._rs && st.hk(c.id, 32) === n).map((c) => [c.id, c.f, c.v, c.tg || '', c.u || 0, c.x ? 1 : 0]) }; }
    if (k.startsWith('g:')) { const id = k.slice(2); return st.uimg[id] ? { d: st.uimg[id] } : null; }
    if (k.startsWith('m:')) return { t: st.metodo, u: st.metoU };
    if (k.startsWith('p:')) { const n = +k.slice(2), o = {}; Object.keys(st.pon).forEach((id) => { if (st.hk(id, 8) === n) o[id] = st.pon[id]; }); return { m: o }; }
    if (k.startsWith('i:')) { const n = +k.slice(2), o = {}; Object.keys(st.ia).forEach((id) => { if (st.hk(id, 8) === n) o[id] = st.ia[id]; }); return { m: o }; }
    if (k.startsWith('s:')) { const n = +k.slice(2), o = {}; Object.keys(st.fcs).forEach((id) => { if (st.hk(id, 8) === n) o[id] = st.fcs[id]; }); return { s: o }; }
    if (k === 'av:0') return { items: st.fcAv || {} };
    return { items: st.all.filter((l) => st.wkKey(l.t) === k).map(st.packLog) };
  }
  function docTitulo(k) {
    if (k === 'estado') return 'Configurações e blocos';
    if (/^\d{4}-\d{2}-\d{2}$/.test(k)) return 'Questões respondidas (' + k + ')';
    if (k.startsWith('s:')) return 'Revisões de flashcards';
    if (k.startsWith('c:')) return 'Cartões de flashcards';
    if (k === 'av:0') return 'Avaliações de flashcards';
    if (k.startsWith('p:')) return 'Edições / pontos de ensino';
    if (k.startsWith('i:')) return 'Comentários de IA';
    if (k.startsWith('m:')) return 'Manual metodológico';
    if (k.startsWith('g:')) return 'Imagens do usuário';
    return 'Progresso (' + k + ')';
  }
  function conectaProgresso(bridge) {
    progBridge = bridge;
    const st = bridge.get();
    ultEstSnap = estadoSnap(st.over, st.cfg, st.resetAt);
    const snapLS = leSnapshotProgLS();
    if (snapLS) {
      (snapLS.dirty || []).forEach((k) => { if (!st.dirty.has(k)) st.dirty.add(k); });
      if (snapLS.estDirty && !st.estDirty) st.setEstDirty(true);
      if (snapLS.estDirty) ultEstSnap = '';
    }
    registraHidratador('progresso', (itens, lsSnap) => {
      if (!progBridge) return;
      const cur = progBridge.get();
      let hidratou = false;
      if (lsSnap) {
        (lsSnap.dirty || []).forEach((k) => cur.dirty.add(k));
        if (lsSnap.estDirty) cur.setEstDirty(true);
      }
      if (Array.isArray(itens) && itens.length) {
        for (const r of itens) {
          const k = r.id.slice(5);
          if (r.rev != null) progRevs[k] = Math.max(progRevs[k] || 0, Number(r.rev) || 0);
          if (k === 'estado') { cur.setEstDirty(true); ultEstSnap = ''; }
          else cur.dirty.add(k);
          if (r.payload) {
            const p = r.payload;
            if (k === 'estado') {
              if ((p.u || 0) >= (cur.estU || 0)) {
                cur.applyEstado(p);
                hidratou = true;
              }
            } else if (/^\d{4}-\d{2}-\d{2}$/.test(k) && Array.isArray(p.items)) {
              if (cur.mergeLogItems(p.items)) hidratou = true;
            } else if (k.startsWith('fcs_') || k.startsWith('s:')) {
              if (p.s && cur.mergeFcs(p.s)) hidratou = true;
            } else if (k.startsWith('c:') && Array.isArray(p.items)) {
              if (cur.mergeCards(p.items)) hidratou = true;
            } else if (k === 'av:0' && p.items) {
              if (cur.mergeAv(p.items)) hidratou = true;
            } else if (k.startsWith('p:') && p.m) {
              if (cur.mergePon(p.m)) hidratou = true;
            } else if (k.startsWith('i:') && p.m) {
              if (cur.mergeIa(p.m)) hidratou = true;
            } else if (k.startsWith('m:') && p.t != null) {
              if ((p.u || 0) >= (cur.metoU || 0)) { cur.applyMetodo(p); hidratou = true; }
            } else if (k.startsWith('g:') && p.d) {
              if (cur.mergeUimg(k.slice(2), p.d)) hidratou = true;
            }
          }
        }
      }
      if (hidratou) cur.onHidratou();
    });
  }
  function persisteProgresso(wk) {
    if (!progBridge) return;
    const st = progBridge.get();
    const chaves = new Set(st.dirty);
    if (wk && wk !== '_est') chaves.add(wk);
    if (st.estDirty) chaves.add('estado');
    ultEstSnap = estadoSnap(st.over, st.cfg, st.resetAt);
    salvaSnapshotProgLS({ dirty: [...st.dirty], estDirty: !!st.estDirty, t: Date.now() });
    const agora = Date.now();
    for (const k of chaves) {
      const payload = docPayload(k, st);
      if (!payload) continue;
      const ex = memMap.get('prog:' + k);
      if (!wk && ex && ex.payload !== undefined && JSON.stringify(ex.payload) === JSON.stringify(payload)) continue;
      progRevs[k] = (progRevs[k] || 0) + 1;
      gravaItem({ id: 'prog:' + k, tipo: 'progresso', titulo: docTitulo(k), rev: progRevs[k], atualizadoEm: agora, payload });
    }
  }
  function confirmaProgresso(k, rev) {
    if (progBridge) {
      const st = progBridge.get();
      salvaSnapshotProgLS({ dirty: [...st.dirty], estDirty: !!st.estDirty, t: Date.now() });
    }
    confirmaItem('prog:' + k, rev);
  }
  function estadoMudou(over, cfg, resetAt) {
    return estadoSnap(over, cfg, resetAt) !== ultEstSnap;
  }
  function marcaEstadoLimpo(over, cfg, resetAt) {
    ultEstSnap = estadoSnap(over, cfg, resetAt);
  }
  function reconciliaRemoto(docs, st) {
    const remById = new Map(docs.map((d) => [d.id, d.data() || {}]));
    // log_<wk>: detecta itens faltando OU anulados localmente (l.x)
    const weeks = new Set(st.all.map((l) => st.wkKey(l.t)));
    for (const w of weeks) {
      const rem = remById.get('log_' + w)?.items || [];
      const rm = new Map(rem.map((a) => [a[0] + '|' + a[1], a]));
      for (const l of st.all) {
        if (st.wkKey(l.t) !== w) continue;
        const r = rm.get(l.q + '|' + l.t);
        if (!r || ((l.x ? 1 : 0) !== (r[6] ? 1 : 0))) { st.dirty.add(w); break; }
      }
    }
    // cards_<k>: compara u por id
    const cBuckets = new Set(st.cards.filter((c) => !c._rs).map((c) => st.hk(c.id, 32)));
    for (const k of cBuckets) {
      const rm = new Map((remById.get('cards_' + k)?.items || []).map((a) => [a[0], a]));
      for (const c of st.cards) {
        if (c._rs || st.hk(c.id, 32) !== k) continue;
        const r = rm.get(c.id);
        if (!r || (c.u || 0) > (r[4] || 0)) { st.dirty.add('c:' + k); break; }
      }
    }
    // fcs_<k>: compara s[5] por id
    for (const id of Object.keys(st.fcs)) {
      const k = st.hk(id, 8), rs = remById.get('fcs_' + k)?.s || {};
      const r = rs[id];
      if (!r || (st.fcs[id][5] || 0) > (r[5] || 0)) st.dirty.add('s:' + k);
    }
    // pon_<k>: compara .u por id
    for (const id of Object.keys(st.pon)) {
      const k = st.hk(id, 8), rm = remById.get('pon_' + k)?.m || {};
      const r = rm[id];
      if (!r || (st.pon[id].u || 0) > (r.u || 0)) st.dirty.add('p:' + k);
    }
    // ia_<k>: faltando no remoto
    for (const id of Object.keys(st.ia)) {
      const k = st.hk(id, 8), rm = remById.get('ia_' + k)?.m || {};
      if (!rm[id]) st.dirty.add('i:' + k);
    }
  }

  function exportarObjeto() {
    return {
      geradoEm: new Date().toISOString(),
      versao: (typeof window !== 'undefined' && window.BCBR_VERSAO) || '',
      estado: estadoResumo(),
      pendentes: listar(true),
    };
  }

  const api = {
    abrirDb, gravaItem, confirmaItem, salvaSnapshotProgLS, leSnapshotProgLS,
    hidrata, pronto: () => hidrata(),
    listar, contar, temPendencia, idadeMaxMs, estadoResumo, atualizaUI,
    marcaConflitoResolvido, aoFalhar, tentarAgora, descreveErro,
    registraHidratador, registraDrenador, exportarObjeto,
    conectaProgresso, persisteProgresso, confirmaProgresso, revProgresso,
    estadoSnap, estadoMudou, marcaEstadoLimpo, reconciliaRemoto,
    atrasoBackoff, erroPermanente,
    _mem: memMap,
  };

  if (typeof window !== 'undefined') {
    window.RadioFila = api;
    window.addEventListener('bcbr-sync-estado', atualizaUI);
    window.addEventListener('online', () => {
      if (window.BCBR) window.BCBR.semRede = false;
      falhasSeguidas = 0;
      tentarAgora('online');
    });
    window.addEventListener('offline', atualizaUI);
    window.addEventListener('pageshow', () => { if (contar()) tentarAgora('pageshow'); });
    window.addEventListener('focus', () => { if (contar()) tentarAgora('pageshow'); });   // 1.88.0: ao focar a janela
    window.addEventListener('beforeunload', (e) => {
      if (typeof ntAntes === 'function') ntAntes();
      if (temPendencia()) {
        e.preventDefault();
        e.returnValue = '';
        return '';
      }
    });
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible') {
          if (contar()) tentarAgora('visivel');
          atualizaUI();
        }
      });
    }
    setInterval(() => {
      if (contar() > 0) tentarAgora('timer30s');
      else if (conflitoAte > 0 || (window.BCBR?.pausaAte || 0) > 0) atualizaUI();
    }, 30000);
    setInterval(() => {
      if (contar() > 0 || conflitoAte > 0) atualizaUI();
    }, 5000);
  }
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.RadioFila = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);


/* Radio 1.48 — sincronização de páginas; sem dependência do editor/layout.
 * criarSyncNotas({api, repo, storage?, cache?, alterou?, aparelhoId?, atraso?})
 * listarPaginas(): Promise<metadados[]> — GET condicional do índice, nunca documentos.
 * abrirPagina(id): Promise<página> — GET apenas se o SHA mudou; registra a página aberta.
 * salvarPagina(páginaOuPatch): boolean — enfileira imediatamente; debounce 1500 ms.
 *   Sem doc, hidrata antes de aplicar os campos. {id, excluida:true} retira do índice.
 * versoes(id, {pagina?, ref?, plano?}): commits paginados ou página naquela revisão (plano: histórico antes da 1.48).
 * restaurar(id, ref, plano?): nova gravação da revisão, com data/aparelho atuais.
 * estado(): {paginas, abertas, pendentes, volatil, erro, ultima, enviando} (cópias).
 * Infraestrutura (só semana.js): enviar() drena a fila; integrarPlano(d,sha) migra
 * com CAS e devolve {d,sha}; receberLegado(storage) importa pendências antigas.
 * Cache é opcional, assíncrono, nunca bloqueia a fila ou emite avisos de quota.
 * Confirmação = PUT da página + PUT do índice. Falha deixa a entrada pendente.
 * 1.79.0 (cota do GitHub): salvar = 2 chamadas (PUT página com o sha conhecido + PUT índice a partir do índice em memória, sem GET de conferência;
 *   409 → aí relê e funde). Abrir = cache por sha (0 chamadas) ou 1 GET `raw` (sem base64 nem git/blobs); quem só lê nunca regrava o índice.
 *   Índice leve: `origem` do Notion fica só na página (no índice só tipo/notionId/titulo, usados no vínculo de links da importação).
 *   Página grande (>300 KB) salva após ~10 s ocioso, ao ocultar a aba ou ao abrir outra página; fila grande só no IndexedDB (marcador no localStorage).
 * 1.49.1 (perda real 12/11): nunca descartar texto. Com base desconhecida/≠ remoto, após 409, na migração e na fila
 *   antiga, os blocos são UNIDOS por id (mesmo id → o mais novo; bloco só do remoto fica). Página vazia não apaga remoto
 *   com conteúdo. Migração só limpa o plano após reler cada arquivo e achar todos os ids. PUT que reduziria >50% do texto
 *   sem o usuário ter reduzido nesta sessão guarda antes a versão remota em "notas-recuperadas".
 */
function criarSyncNotas(o){
  const clone=x=>x==null?x:JSON.parse(JSON.stringify(x)),prefixo='bcbr_paginas_pendentes_v2:',
    api=(p,opt)=>o.api(`/repos/${o.repo}/${p}`,opt), b64=s=>btoa(unescape(encodeURIComponent(s))),
    dec=s=>JSON.parse(decodeURIComponent(escape(atob(String(s).replace(/\n/g,''))))),
    chaveId=id=>{if(!/^[\w-]+$/.test(id))throw Error('Identificador de página inválido');return id},
    caminho=id=>'notas/paginas/'+chaveId(id)+'.json',indicePath='notas/indice.json';
  let aparelho=o.aparelhoId;
  try{aparelho||=o.storage?.getItem('bcbr_aparelhoId')}catch(e){}
  aparelho||='a'+Date.now().toString(36)+Math.random().toString(36).slice(2);
  try{o.storage?.setItem('bcbr_aparelhoId',aparelho)}catch(e){}
  let indice=[],etag='',indiceSha=null,indiceConhecido=false,timer=null,voo=null,leitura=null,migrando=null,erro='',ultima=0,seq=0,hidratado=null,filaWrites=Promise.resolve();
  const pend=new Map(),abertas=new Map(),shas=new Map(),revisoes=new Map(),legadoPreservado=[];
  const mudou=()=>{o.alterou?.()};
  const msgErro=e=>o.descreveErro?o.descreveErro(e):(e?.message||'Erro de sincronização');
  const slimOrigem=x=>{if(!x||typeof x!=='object')return undefined;const r={};for(const k of ['tipo','notionId','titulo','mae'])if(x[k]!=null)r[k]=x[k];return Object.keys(r).length?r:undefined};
  const metadados=p=>({id:p.id,titulo:p.titulo||'',pasta:p.pasta||'',ordem:p.ordem||0,atualizado:p.atualizado||'',sha:p.sha,...(p.fixada?{fixada:true}:{}),...(p.oculta?{oculta:true}:{}),...(p.larga?{larga:true}:{}),...(p.copiaDe?{copiaDe:p.copiaDe}:{}),...(slimOrigem(p.origem)?{origem:slimOrigem(p.origem)}:{})});
  const semOrigemPesada=m=>{if(!m||!m.origem)return m;const r=slimOrigem(m.origem),{origem,...resto}=m;return r?{...resto,origem:r}:resto};
  const lista=()=>{const m=new Map(indice.map(p=>[p.id,p]));for(const {p} of pend.values()){if(p.excluida)m.delete(p.id);else m.set(p.id,metadados({...m.get(p.id),...p}))}return [...m.values()]};
  function cache(k,v){try{Promise.resolve(o.cache?.set(k,clone(v))).catch(()=>{})}catch(e){}}
  async function cacheLer(k){try{return await o.cache?.get(k)}catch(e){return null}}
  function gravaFilaIdb(e,localFalhou){
    if(!o.cache?.set)return false;
    const snap=clone({k:e.k,p:e.p,em:e.em,criadoEm:e.criadoEm||e.em,rev:e.rev,baseSha:e.baseSha||null,apagou:!!e.apagou,...(e.removidos?{removidos:e.removidos}:{})});
    try{
      const p1=Promise.resolve(o.cache.set('notas:fila:'+e.k,snap));
      const p2=Promise.resolve(o.cache.set('notas:fila:idx',[...pend.keys()]));
      const ambos=Promise.all([p1,p2]);
      ambos.catch(()=>{});
      filaWrites=filaWrites.then(()=>ambos).catch(()=>{e.idb=false;let ok=!localFalhou&&!e.marcador;
        if(e.marcador){try{o.storage.setItem(e.k,JSON.stringify(e));e.marcador=false;ok=true}catch(x){}}   // IndexedDB falhou: volta a guardar inteira no localStorage
        if(!ok){e.volatil=true;clearTimeout(timer);timer=setTimeout(()=>enviar(),0);mudou()}});
      return true;
    }catch(err){
      return false;
    }
  }
  function removeFilaIdb(k){
    if(!o.cache?.set)return;
    filaWrites=filaWrites.then(async()=>{
      await o.cache.set('notas:fila:'+k,null);
      await o.cache.set('notas:fila:idx',[...pend.keys()]);
    }).catch(()=>{});
  }
  const LIM_LOCAL=1500000,LIM_GRANDE=300000;   // acima de LIM_LOCAL a página inteira vai só ao IndexedDB; acima de LIM_GRANDE o envio espera ociosidade
  function persistir(e){
    let localOk=false,json='';try{json=JSON.stringify(e)}catch(x){}
    e.grande=json.length>LIM_GRANDE;e.marcador=!!(o.cache?.set&&json.length>LIM_LOCAL);
    try{o.storage.setItem(e.k,e.marcador?JSON.stringify({k:e.k,p:{id:e.p.id},em:e.em,criadoEm:e.criadoEm,rev:e.rev,marcador:true}):json);localOk=true}catch(x){localOk=false}
    const idbOk=gravaFilaIdb(e,!localOk);
    if(!localOk&&idbOk){try{o.storage?.removeItem(e.k)}catch(x){}}
    e.idb=idbOk;if(e.marcador&&!idbOk){try{o.storage.setItem(e.k,json);e.marcador=false;localOk=true}catch(x){}}
    e.volatil=!(localOk||idbOk);
    return !e.volatil;
  }
  function carregarFila(){
    try{for(const [k,e] of pend)if(!e.volatil&&!e.idb&&!o.storage?.getItem(k))pend.delete(k);
      for(let i=0;i<(o.storage?.length||0);i++){const k=o.storage.key(i);if(!k?.startsWith(prefixo))continue;
      try{const e=JSON.parse(o.storage.getItem(k));if(e?.p?.id&&e.rev&&!e.marcador){const cur=pend.get(k);if(!cur||(!cur.volatil&&((e.em||0)>(cur.em||0)||((e.em||0)===(cur.em||0)&&String(e.rev)>String(cur.rev))))){chaveId(e.p.id);e.k=k;e.criadoEm=cur?.criadoEm||e.criadoEm||e.em;pend.set(k,e)}}}catch(e){erro='Uma página pendente não pôde ser lida; a cópia local foi preservada.'}
    }}catch(e){}
  }
  function hidratarFila(){
    if(hidratado)return hidratado;
    hidratado=(async()=>{
      if(!o.cache?.get)return false;
      let mudouAlgo=false;
      try{
        const idx=await o.cache.get('notas:fila:idx');
        if(Array.isArray(idx)){
          for(const k of idx){
            if(typeof k!=='string'||!k.startsWith(prefixo))continue;
            const e=await o.cache.get('notas:fila:'+k);
            if(!e?.p?.id||!e.rev)continue;
            try{chaveId(e.p.id)}catch(x){continue}
            const cur=pend.get(k);
            if(!cur||(e.em>(cur.em||0))||(e.em===cur.em&&String(e.rev)>String(cur.rev))){
              e.k=k;e.criadoEm=cur?.criadoEm||e.criadoEm||e.em;e.volatil=false;e.idb=true;
              pend.set(k,e);mudouAlgo=true;
              if(e.p.doc)abertas.set(e.p.id,clone(e.p));
            }
          }
        }
      }catch(e){}
      if(mudouAlgo)mudou();
      return mudouAlgo;
    })();
    return hidratado;
  }
  carregarFila();
  hidratarFila();
  async function ler(path,opt={}){
    try{let f=await api('contents/'+path,opt);if(f.naoMudou)return f;
      if(f.encoding==='none'||(!f.content&&f.size>0)){const b=await api('git/blobs/'+encodeURIComponent(f.sha));f={...f,content:b.content}}
      return {...f,d:dec(f.content)};
    }catch(e){if(e.status===404)return {d:null,sha:null};throw e}
  }
  // 1.79: leitura `raw` (1 chamada, sem base64 nem git/blobs; vale até 100 MB). Não traz sha: quem chama usa o do índice.
  async function lerRaw(path){const r=await api('contents/'+path,{accept:'raw'});return JSON.parse(typeof r?.text==='function'?await r.text():JSON.stringify(r))}
  async function put(path,d,sha){const body={message:'notas: '+path,branch:'main',content:b64(JSON.stringify(d))};if(sha)body.sha=sha;const r=await api('contents/'+path,{method:'PUT',body:JSON.stringify(body)});if(!r?.content?.sha)throw Error('GitHub não confirmou sha');return r.content.sha}
  const conflito=e=>e.status===409||e.status===422;
  async function listarPaginasCache(){
    await hidratarFila();
    if(indice.length)return clone(lista());
    const c=await cacheLer('notas:indice');
    if(Array.isArray(c)&&!indice.length){indice=c;indiceConhecido=true;mudou()}
    return clone(lista());
  }
  async function listarPaginas(){
    await hidratarFila();
    if(leitura)return leitura;
    leitura=(async()=>{try{const f=await ler(indicePath,{etag:etag||undefined});if(!f.naoMudou){if(f.d!==null&&!Array.isArray(f.d))throw Error('Índice de páginas inválido');indice=f.d||[];indiceSha=f.sha;etag=f.etag||'';cache('notas:indice',indice)}indiceConhecido=true;erro='';mudou();try{typeof window!=='undefined'&&window.bgSyncNotifica?.(null,null)}catch(e){}return clone(lista())}
      catch(e){if(!indice.length){const c=await cacheLer('notas:indice');if(Array.isArray(c)){indice=c;indiceConhecido=true}}erro=msgErro(e);mudou();try{typeof window!=='undefined'&&window.bgSyncNotifica?.(null,null)}catch(x){}return clone(lista())}
      finally{leitura=null}})();return leitura;
  }
  function pendente(id){return [...pend.values()].filter(e=>e.p.id===id).sort((a,b)=>a.em-b.em||a.rev.localeCompare(b.rev)).at(-1)}
  async function lerCachePagina(id){
    chaveId(id);
    const c=await cacheLer('notas:pagina:'+id);
    return c?.p?c:null;
  }
  async function baixarPaginaParaIndice(id){
    chaveId(id);await hidratarFila();
    const e=pendente(id);if(e?.p?.doc)return {p:clone(e.p),sha:shas.get(id)||e.p.sha||null};
    const atual=abertas.get(id);if(atual?.doc)return {p:clone(atual),sha:shas.get(id)||atual.sha||null};
    const meta=lista().find(p=>p.id===id);
    const c0=await cacheLer('notas:pagina:'+id);
    if(c0?.p?.doc&&(!meta?.sha||c0.sha===meta.sha)&&!c0.p.excluida)return {p:c0.p,sha:c0.sha};
    if(o.cotaBaixa?.())return null;
    const f=meta?.sha?{d:await lerRaw(caminho(id)),sha:meta.sha}:await ler(caminho(id));
    if(!f?.d||f.d.excluida)return null;
    cache('notas:pagina:'+id,{sha:f.sha,p:f.d});
    return {p:f.d,sha:f.sha};
  }
  async function abrirPaginaCache(id){
    chaveId(id);await hidratarFila();const e=pendente(id);if(e?.p.doc){abertas.set(id,clone(e.p));try{typeof window!=='undefined'&&window.bgSyncNotifica?.(id,e.p)}catch(x){}return clone(e.p)}
    const atual=abertas.get(id);if(atual)return clone(atual);
    const c=await cacheLer('notas:pagina:'+id);if(!c?.p)return null;
    const p=e?{...c.p,...e.p}:c.p;if(p.origem===null)delete p.origem;
    if(c.sha)shas.set(id,c.sha);tamanhos.set(id,textoDe(p.doc));abertas.set(id,clone(p));try{typeof window!=='undefined'&&window.bgSyncNotifica?.(id,p)}catch(x){}return clone(p);
  }
  async function abrirPagina(id){
    chaveId(id);await hidratarFila();descarregarGrandes(id);const e=pendente(id);if(e?.p.doc){abertas.set(id,clone(e.p));try{typeof window!=='undefined'&&window.bgSyncNotifica?.(id,e.p)}catch(x){}return clone(e.p)}
    const meta=lista().find(p=>p.id===id),atual=abertas.get(id),rev=revisoes.get(id)||0;
    if(atual&&meta?.sha&&shas.get(id)===meta.sha&&!e)return clone(atual);
    let p,f=null;
    const c0=meta?.sha?await cacheLer('notas:pagina:'+id):null;   // cache por sha: igual ao do índice = nenhuma chamada
    if(c0?.p&&c0.sha===meta.sha&&!c0.p.excluida){p=c0.p;shas.set(id,c0.sha);tamanhos.set(id,textoDe(p.doc))}
    else{
      try{f=meta?.sha?{d:await lerRaw(caminho(id)),sha:meta.sha}:await ler(caminho(id));if(!f.d||f.d.excluida)throw Object.assign(Error('Página não encontrada'),{status:404});p=f.d;shas.set(id,f.sha);tamanhos.set(id,textoDe(f.d.doc));cache('notas:pagina:'+id,{sha:f.sha,p})}
      catch(x){const c=await cacheLer('notas:pagina:'+id);if(!c?.p)throw x;p=c.p}
      // Só repara índice sem entrada (página órfã); divergência de sha NÃO regrava o índice (quem só lê não gasta PUT nem causa ping-pong entre aparelhos).
      if(f?.d&&!meta){indice=[...indice.filter(x=>x.id!==id),metadados({...f.d,sha:f.sha})];mudou();await atualizarIndice(id,f.d,f.sha,{forcar:true}).catch(()=>{})}
    }
    const novo=pendente(id);if((revisoes.get(id)||0)!==rev&&novo?.p.doc)p=novo.p;else if(e)p={...p,...e.p};
    if(p.origem===null)delete p.origem;
    abertas.set(id,clone(p));try{typeof window!=='undefined'&&window.bgSyncNotifica?.(id,p)}catch(x){}return clone(p);
  }
  // Abrir outra página (ou ocultar a aba) envia já o que estava esperando ociosidade.
  function descarregarGrandes(id){if([...pend.values()].some(x=>x.grande&&x.p.id!==id))enviar().catch(()=>{})}
  function salvarPagina(p){
    chaveId(p.id);const antPend=pendente(p.id),anterior=antPend?.p||abertas.get(p.id)||{},em=Date.now(),
      novo={...clone(anterior),...clone(p),atualizado:p.atualizado||new Date().toISOString(),aparelhoId:aparelho};
    if(novo.origem===null)delete novo.origem;
    const baseSha=antPend?.baseSha||shas.get(p.id)||null;
    const removidos={...(antPend?.removidos||{})};
    if(p.doc&&anterior.doc){
      const idsNovos=new Set(blocosDe(p.doc).map(chaveB));
      for(const b of blocosDe(anterior.doc)){
        const kb=chaveB(b);
        if(!idsNovos.has(kb))removidos[kb]=String(b.atualizado||anterior.atualizado||'');
      }
      for(const id of idsNovos)delete removidos[id];
    }
    const apagouFlag=!!(antPend?.apagou||apagou.has(p.id)||(p.doc&&anterior.doc&&textoDe(p.doc)<textoDe(anterior.doc)));
    const k=prefixo+aparelho+':'+p.id,e={k,p:novo,em,criadoEm:antPend?.criadoEm||em,rev:em.toString(36)+'-'+(++seq)+'-'+Math.random().toString(36).slice(2),baseSha,apagou:apagouFlag,...(Object.keys(removidos).length?{removidos}:{})};
    if(apagouFlag)apagou.add(p.id);
    pend.set(k,e);revisoes.set(p.id,(revisoes.get(p.id)||0)+1);
    if(novo.excluida)abertas.delete(p.id);else if(abertas.has(p.id)||novo.doc)abertas.set(p.id,clone(novo));
    const duravel=persistir(e),ms=duravel?(e.grande?Math.max(o.atraso??1500,o.atrasoGrande??10000):(o.atraso??1500)):0;clearTimeout(timer);timer=setTimeout(()=>enviar(),ms);if(ms>=10000&&typeof timer?.unref==='function')timer.unref();mudou();try{typeof window!=='undefined'&&window.bgSyncNotifica?.(p.id,novo)}catch(x){}return true;
  }
  // Índice sem GET: parte do índice em memória (indice+indiceSha, sempre um par coerente) e só relê após 409.
  // `pag` = página já gravada (ou lida) com o `sha` dela; null/excluida retira a entrada. Ao gravar, remove `origem` pesada (migração automática).
  async function putIndice(l,sha){
    const body={message:'notas: '+indicePath,branch:'main',content:b64(JSON.stringify(l))};if(sha)body.sha=sha;
    const r=await api('contents/'+indicePath,{method:'PUT',body:JSON.stringify(body),etag:''});   // etag:'' só pede o ETag na resposta (sem If-None-Match)
    if(!r?.content?.sha)throw Error('GitHub não confirmou sha');return {sha:r.content.sha,etag:r.etag||''};
  }
  async function atualizarIndice(id,pag,sha,opts={}){
    const entrada=pag&&!pag.excluida?metadados({...pag,sha}):null;let f=null;
    for(let t=0;t<8;t++){
      let base,bsha;
      if(f){base=f.d||[];bsha=f.sha}
      else if(indiceSha){base=indice;bsha=indiceSha}
      else{f=await ler(indicePath);base=f.d||[];bsha=f.sha}
      if(!Array.isArray(base))throw Error('Índice de páginas inválido');
      const existe=base.find(p=>p.id===id);
      if(entrada&&!opts?.excluida&&!opts?.forcar&&existe&&JSON.stringify(canon(existe))===JSON.stringify(canon(entrada)))return {d:pag,sha};
      const l=base.filter(p=>p.id!==id).map(semOrigemPesada);if(entrada)l.push(entrada);
      try{const r=await putIndice(l,bsha);indice=l;indiceSha=r.sha;etag=r.etag;indiceConhecido=true;cache('notas:indice',l);return {d:pag,sha}}
      catch(e){if(!conflito(e))throw e;f=await ler(indicePath)}
    }throw Error('Índice ocupado; a página permanece na fila.');
  }
  async function atualizarIndiceLote(lote){
    if(!lote?.size)return;
    let f=null;
    for(let t=0;t<8;t++){
      let base,bsha;
      if(f){base=f.d||[];bsha=f.sha}
      else if(indiceSha){base=indice;bsha=indiceSha}
      else{f=await ler(indicePath);base=f.d||[];bsha=f.sha}
      if(!Array.isArray(base))throw Error('Índice de páginas inválido');
      const l=base.filter(p=>!lote.has(p.id)).map(semOrigemPesada);
      let mudouAlguma=false;
      for(const [id,{pag,sha}] of lote){
        const entrada=pag&&!pag.excluida?metadados({...pag,sha}):null;
        const existe=base.find(p=>p.id===id);
        if(entrada){
          if(!existe||JSON.stringify(canon(existe))!==JSON.stringify(canon(entrada)))mudouAlguma=true;
          l.push(entrada);
        }else if(existe){
          mudouAlguma=true;
        }
      }
      if(!mudouAlguma)return;
      try{const r=await putIndice(l,bsha);indice=l;indiceSha=r.sha;etag=r.etag;indiceConhecido=true;cache('notas:indice',l);return}
      catch(e){if(!conflito(e))throw e;f=await ler(indicePath)}
    }throw Error('Índice ocupado; a página permanece na fila.');
  }
  // 1.49.1: nunca descartar texto. União por id: bloco só do remoto fica; mesmo id → o de `atualizado` mais novo.
  const textoDe=x=>{let n=0;const v=y=>{if(Array.isArray(y))y.forEach(v);else if(y&&typeof y==='object'){if(typeof y.text==='string')n+=y.text.length;if(y.type==='image')n+=50;Object.values(y).forEach(v)}};v(x);return n};
  const blocosDe=d=>Array.isArray(d?.blocos)?d.blocos:[];
  const docVazio=d=>blocosDe(d).every(b=>b?.conteudo?.type==='paragraph'&&!textoDe(b.conteudo));
  const chaveB=b=>b?.id||JSON.stringify(b?.conteudo);
  // 1.53: um bloco de topo cujo id (e conteúdo idêntico) já existe ANINHADO em outro bloco foi só movido (Tab para dentro de toggle/lista) por um dos lados:
  // a cópia de topo é a versão antiga e sai; nada de texto se perde (o aninhado tem o mesmo conteúdo). Conteúdo diferente (editado dos dois lados) fica nos dois.
  const canon=n=>Array.isArray(n)?n.map(canon):n&&typeof n==='object'?Object.fromEntries(Object.keys(n).sort().map(k=>[k,canon(n[k])]).filter(([k,v])=>v!==null&&v!==undefined&&!(k==='attrs'&&!Object.keys(v).length)&&!(k==='marks'&&!v.length))):n;
  function semMovidosDuplicados(blocos){
    const aninhados=new Map(),colhe=(n,topo)=>{if(!n||typeof n!=='object')return;if(Array.isArray(n)){n.forEach(x=>colhe(x,topo));return}
      if(!topo&&n.attrs?.id)(aninhados.get(n.attrs.id)||aninhados.set(n.attrs.id,[]).get(n.attrs.id)).push(canon(n));(n.content||[]).forEach(x=>colhe(x,false))};
    blocos.forEach(b=>(b?.conteudo?.content||[]).forEach(x=>colhe(x,false)));
    return blocos.filter(b=>{const c=b?.conteudo,id=c?.attrs?.id;if(!id||!aninhados.has(id))return true;const j=JSON.stringify(canon(c));return !aninhados.get(id).some(x=>JSON.stringify(x)===j)});
  }
  function unirBlocos(local,remoto,removidos,conflitos){
    if(docVazio({blocos:local}))return clone(remoto);if(docVazio({blocos:remoto}))return clone(local);
    const R=new Map(remoto.map(b=>[chaveB(b),b])),res=local.map(b=>{
      const r=R.get(chaveB(b));
      if(!r)return clone(b);
      const rVence=String(r.atualizado||'')>String(b.atualizado||'');
      if(Array.isArray(conflitos)&&(b.atualizado||r.atualizado)&&JSON.stringify(canon(b.conteudo))!==JSON.stringify(canon(r.conteudo))){
        const vencedor=rVence?r:b,perdedor=rVence?b:r;
        conflitos.push({bloco:clone(perdedor),lado:rVence?'local':'remoto',vencedorAtualizado:String(vencedor.atualizado||'')});
      }
      return clone(rVence?r:b);
    });
    let ant=null;for(const r of remoto){const k=chaveB(r),i=res.findIndex(b=>chaveB(b)===k);
      if(i>=0){ant=k;continue}
      if(removidos&&Object.prototype.hasOwnProperty.call(removidos,k)&&String(r.atualizado||'')<=String(removidos[k]||''))continue;
      const a=ant===null?-1:res.findIndex(b=>chaveB(b)===ant);res.splice(a+1,0,clone(r));ant=k}
    return semMovidosDuplicados(res);
  }
  const apagou=new Set(),tamanhos=new Map();   // apagou: o usuário reduziu o texto nesta sessão (intencional); tamanhos: texto do último remoto conhecido
  async function guardarConflitos(pagina,conflitos){
    if(!conflitos?.length||!pagina||pagina.id==='notas-recuperadas')return;
    const agora=new Date(),iso=agora.toISOString(),ts=Date.now().toString(36);
    const blocos=[{
      id:'conf-'+ts,
      atualizado:iso,
      conteudo:{type:'paragraph',content:[{type:'text',text:'Conflito automático em “'+(pagina.titulo||pagina.id)+'” ('+agora.toLocaleString('pt-BR')+') — '+conflitos.length+' versão(ões) preservada(s)'}]}
    }];
    conflitos.forEach((c,i)=>{
      const b=clone(c?.bloco||c);
      if(!b||typeof b!=='object')return;
      blocos.push({...b,id:'conf-'+ts+'-'+i,atualizado:b.atualizado||iso});
    });
    await gravar({id:'notas-recuperadas',titulo:'Notas — cópias recuperadas',pasta:'',ordem:0,atualizado:iso,doc:{v:1,blocos},aparelhoId:aparelho},true,{semRecupera:true});
  }
  async function guardarCopia(id,f){   // rede de segurança: versão remota inteira vai para "Notas — cópias recuperadas"
    const tag=String(f.sha||Date.now()).slice(0,8),blocos=blocosDe(f.d.doc).map(b=>({...clone(b),id:'rec-'+tag+'-'+(b.id||Math.random().toString(36).slice(2))}));
    blocos.unshift({id:'rec-'+tag,atualizado:new Date().toISOString(),conteudo:{type:'paragraph',content:[{type:'text',text:'Cópia automática de “'+(f.d.titulo||id)+'” antes de uma gravação que reduziria o texto ('+new Date().toLocaleString('pt-BR')+')'}]}});
    await gravar({id:'notas-recuperadas',titulo:'Notas — cópias recuperadas',pasta:'',ordem:0,atualizado:new Date().toISOString(),doc:{v:1,blocos},aparelhoId:aparelho},true,{semRecupera:true});
  }
  async function gravar(p,uniao=false,meta={}){
    const baseConhecida=shas.get(p.id)||meta.baseSha||null,intencional=apagou.has(p.id)||!!meta.apagou;
    let f=null,sha=baseConhecida,teveConflito=false;if(uniao||!p.doc||!sha){f=await ler(caminho(p.id));sha=f.sha}
    if(f&&!f.d&&p.excluida){if(!meta.adiarIndice)await atualizarIndice(p.id,null).catch(()=>{});return {d:{...p,excluida:true},sha:null}}
    let unir=uniao||(!!f&&baseConhecida!==f.sha);   // base desconhecida/diferente do remoto
    for(let t=0;t<8;t++){
      const conflitos=[];
      let completo={...(f?.d||{}),...p};
      if(f?.d&&uniao&&String(f.d.atualizado||'')>=String(p.atualizado||''))completo={...p,...f.d};   // metadados: o mais novo
      if(!p.doc&&f?.d?.origem&&p.origem&&typeof p.origem==='object')completo.origem={...f.d.origem,...p.origem};   // 1.79: patch de metadados traz origem enxuta do índice; não apaga imagens/importadoEm da página
      delete completo.sha;if(completo.origem===null||(p.doc&&!('origem' in p)&&!(uniao&&completo===f?.d)))delete completo.origem;
      if(p.doc&&f?.d?.doc&&unir)completo.doc={...p.doc,blocos:unirBlocos(blocosDe(p.doc),blocosDe(f.d.doc),meta.removidos,conflitos)};
      if(!completo.doc)throw Error('Conteúdo da página indisponível; alteração preservada.');
      if(f?.d&&!f.d.excluida&&(uniao||docVazio(completo.doc))&&JSON.stringify(completo.doc)===JSON.stringify(f.d.doc)){
        const r=meta.adiarIndice?{d:f.d,sha:f.sha}:await atualizarIndice(p.id,f.d,f.sha);
        if(conflitos.length&&p.id!=='notas-recuperadas'&&!meta.semRecupera){await guardarConflitos(completo,conflitos).catch(()=>{});o.aoResolverConflito?.(p.id,conflitos.length)}
        else if(teveConflito)o.aoResolverConflito?.(p.id);
        return r;
      }   // nada a acrescentar
      if(f?.d&&!f.d.excluida&&docVazio(completo.doc)&&!docVazio(f.d.doc))completo.doc=clone(f.d.doc);   // página vazia nunca apaga remoto com conteúdo
      try{
        if(!f&&!intencional&&p.id!=='notas-recuperadas'&&textoDe(completo.doc)<(tamanhos.get(p.id)||0)*0.5){f=await ler(caminho(p.id));if(f.sha!==sha){unir=true;continue}}
        const antes=f?.d?.doc?textoDe(f.d.doc):0;
        if(antes>0&&textoDe(completo.doc)<antes*0.5&&!intencional&&p.id!=='notas-recuperadas'&&!f.d.excluida)await guardarCopia(p.id,f);
        sha=await put(caminho(p.id),completo,sha);shas.set(p.id,sha);tamanhos.set(p.id,textoDe(completo.doc));
        const resInd=meta.adiarIndice?{d:completo,sha}:await atualizarIndice(p.id,completo,sha);
        if(conflitos.length&&p.id!=='notas-recuperadas'&&!meta.semRecupera){await guardarConflitos(completo,conflitos).catch(()=>{});o.aoResolverConflito?.(p.id,conflitos.length)}
        else if(teveConflito)o.aoResolverConflito?.(p.id);
        return resInd;
      }catch(e){if(!conflito(e))throw e;teveConflito=true;f=await ler(caminho(p.id));sha=f.sha;unir=true}
    }throw Error('Página ocupada; alteração permanece na fila.');
  }
  // Remove legado só depois de reler cada arquivo e achar todos os ids de bloco.
  async function confirmaBlocos(p){const f=await ler(caminho(p.id)),ids=new Set(blocosDe(f.d?.doc).map(chaveB));
    if(!blocosDe(p.doc).every(b=>docVazio({blocos:[b]})||ids.has(chaveB(b))))throw Error('Migração incompleta; plano preservado.')}
  let gerEnvio=0;   // 1.88.0: envio abandonado pelo vigia não mexe mais em `erro`
  async function enviar(){
    clearTimeout(timer);if(voo)return voo;const g=++gerEnvio;
    const executar=async()=>{await hidratarFila();await filaWrites;carregarFila();if(!pend.size)return true;if(o.podeEnviar&&!o.podeEnviar())return false;
      const itens=[...pend.values()].sort((a,b)=>a.em-b.em||a.rev.localeCompare(b.rev));
      const emLote=itens.length>1,loteIndice=new Map(),enviados=[];
      const limpaEnviados=()=>{
        for(const {e,confirmado} of enviados){
          if(pend.get(e.k)?.rev===e.rev){
            pend.delete(e.k);try{if(JSON.parse(o.storage?.getItem(e.k)||'null')?.rev===e.rev)o.storage.removeItem(e.k)}catch(x){}
            removeFilaIdb(e.k);
            if(e.p.excluida)abertas.delete(e.p.id);else if((abertas.has(e.p.id)||e.p.doc)&&confirmado?.d)abertas.set(e.p.id,clone(confirmado.d));
            if(confirmado?.d)cache('notas:pagina:'+e.p.id,{sha:confirmado.sha,p:confirmado.d});
          }
        }
      };
      let ok=true,tentouIndice=false;
      try{
      // Snapshot: edição durante PUT tem outro rev e nunca é retirada por esta confirmação.
      for(const e of itens){
        const confirmado=await gravar(clone(e.p),false,{baseSha:e.baseSha,removidos:e.removidos,apagou:e.apagou,adiarIndice:emLote});ultima=Date.now();if(g===gerEnvio)erro='';
        if(emLote){
          if(confirmado?.d)loteIndice.set(e.p.id,{pag:confirmado.d,sha:confirmado.sha});
          enviados.push({e,confirmado});
        }else if(pend.get(e.k)?.rev===e.rev){
          pend.delete(e.k);try{if(JSON.parse(o.storage?.getItem(e.k)||'null')?.rev===e.rev)o.storage.removeItem(e.k)}catch(x){}
          removeFilaIdb(e.k);
          if(e.p.excluida)abertas.delete(e.p.id);else if((abertas.has(e.p.id)||e.p.doc)&&confirmado?.d)abertas.set(e.p.id,clone(confirmado.d));
          if(confirmado?.d)cache('notas:pagina:'+e.p.id,{sha:confirmado.sha,p:confirmado.d});
        }
      }
      if(emLote&&loteIndice.size){tentouIndice=true;await atualizarIndiceLote(loteIndice);loteIndice.clear()}
      if(emLote)limpaEnviados();
      }catch(e){ok=false;if(g===gerEnvio){erro=msgErro(e);o.aoFalhar?.(e)}}
      finally{if(emLote&&!tentouIndice&&loteIndice.size){try{await atualizarIndiceLote(loteIndice);loteIndice.clear();limpaEnviados()}catch(e){ok=false;if(g===gerEnvio){erro=msgErro(e);o.aoFalhar?.(e)}}}}
      return ok};
    // 1.88.0: vigia — um PUT/lock pendurado nunca mais prende a fila (antes `voo` ficava preso e nada reenviava por horas).
    const exec=o.trava?o.trava(executar):executar();let tmV=null;
    const vigia=new Promise(ok=>{if(typeof setTimeout!=='function')return;tmV=setTimeout(()=>{erro='Envio demorou demais; nova tentativa automática.';try{o.aoFalhar?.(Object.assign(Error(erro),{timeout:true}))}catch(x){}gerEnvio++;ok(false)},o.limiteEnvioMs||360000);if(typeof tmV?.unref==='function')tmV.unref()});
    voo=Promise.race([exec.finally(()=>clearTimeout(tmV)),vigia]).finally(()=>{voo=null;mudou();if(pend.size&&!erro&&(!o.podeEnviar||o.podeEnviar())){clearTimeout(timer);timer=setTimeout(enviar,0)}});return voo;
  }
  // Versões: commits do arquivo da página; {plano:true} lê o histórico anterior à 1.48 (notasDoc / notasPaginas em semana/plano.json).
  async function versoes(id,opt={}){
    const arq=opt.plano?'semana/plano.json':caminho(id);
    if(!opt.ref)return api('commits?path='+encodeURIComponent(arq)+'&per_page='+(opt.porPagina||30)+'&page='+(opt.pagina||1));
    const d=(await ler(arq+'?ref='+encodeURIComponent(opt.ref))).d;if(!opt.plano)return d;
    if(id==='notas')return d?.notasDoc?{id,titulo:'Notas',doc:d.notasDoc,atualizado:d.notasDoc.atualizado||carimbo(d.notasDoc)}:null;
    const p=(d?.notasPaginas?.paginas||[]).find(x=>x?.id===id);return p?.doc?p:null;
  }
  async function restaurar(id,ref,plano=false){const p=await versoes(id,{ref,plano});if(!p?.doc)throw Error('Versão não encontrada');salvarPagina({...p,id,excluida:false,atualizado:new Date().toISOString()});return enviar()}
  const carimbo=doc=>(doc?.blocos||[]).reduce((a,b)=>String(b.atualizado||'')>a?String(b.atualizado):a,'');
  const maiorData=(...ds)=>ds.filter(Boolean).map(String).sort().at(-1)||'';   // sem data: o arquivo remoto, se existir, vence
  const lerLista=k=>{try{const v=JSON.parse(o.storage?.getItem(k)||'null');return Array.isArray(v)?v:null}catch(e){return null}};
  const fnv64=s=>{let h=14695981039346656037n;for(let i=0;i<s.length;i++)h=BigInt.asUintN(64,(h^BigInt(s.charCodeAt(i)))*1099511628211n);return h.toString(16)};
  function paginasLegadas(d){if(!d)return [];const l=(d.notasPaginas?.paginas||[]).filter(p=>p.doc).map(clone);
    if(d.notasDoc)l.push({id:'notas',titulo:'Notas',pasta:'',ordem:0,atualizado:d.notasDoc.atualizado||carimbo(d.notasDoc),doc:clone(d.notasDoc)});
    else if(d.notas?.length&&o.converterAntigas)l.push(o.converterAntigas(d.notas));
    if(d.notas_v138?.length&&o.converterAntigas)l.push({...o.converterAntigas(d.notas_v138),id:'notas-legado-v138',titulo:'Notas — cópia anterior'});
    if(d.notas_conflitos?.length){const blocos=d.notas_conflitos.filter(c=>c.conteudo).map((c,i)=>({id:'recuperado-'+i,atualizado:c.atualizado||c.em||'',conteudo:typeof c.conteudo==='string'?{type:'paragraph',content:[{type:'text',text:c.conteudo}]}:clone(c.conteudo)}));
      l.push({id:'notas-recuperadas',titulo:'Notas — cópias recuperadas',doc:{v:1,blocos},atualizado:carimbo({blocos})})}
    return l;
  }
  async function integrarPlano(d,sha){
    if(migrando){await migrando;const f=await ler('semana/plano.json');return integrarPlano(f.d,f.sha)}
    if(!paginasLegadas(d).length)return {d,sha};
    migrando=(async()=>{for(let t=0;t<8;t++){
      for(const p of paginasLegadas(d)){await gravar({...p,aparelhoId:p.aparelhoId||aparelho},true);await confirmaBlocos(p)}
      const limpo=clone(d);delete limpo.notasDoc;delete limpo.notas;delete limpo.notas_v138;delete limpo.notas_conflitos;
      if(limpo.notasPaginas){delete limpo.notasPaginas.paginas;if(!Object.keys(limpo.notasPaginas).some(k=>k!=='v'))delete limpo.notasPaginas}
      limpo.paginasEmArquivos=2;
      try{const nova=await put('semana/plano.json',limpo,sha);return {d:limpo,sha:nova}}
      catch(e){if(!conflito(e))throw e;const f=await ler('semana/plano.json');d=f.d;sha=f.sha}
    }throw Error('Plano ocupado; migração será retomada.');})().finally(()=>{migrando=null});return migrando;
  }
  // Frases/pastas antigas: sem fusão. Item alterado no aparelho (≠ base) entra por id se for mais novo que o do plano; exclusões não são aplicadas.
  async function aplicarLegadoPlano(x,emIso){
    const alterados=(l,base)=>(Array.isArray(l)?l:[]).filter(i=>i&&typeof i.id==='string'&&JSON.stringify(i)!==JSON.stringify((base||[]).find(b=>b?.id===i.id)));
    const fr=alterados(x.frases,x.baseFrases||x.base||lerLista('bcbr_notasfrases_base_v143')||lerLista('bcbr_notasfrases_base')),
      pt=alterados(x.pastas,x.basePastas||x.base||lerLista('bcbr_notaspastas_base_v143')||lerLista('bcbr_notaspastas_base'));
    if(!fr.length&&!pt.length)return;
    const aplica=(lista,itens)=>{const l=Array.isArray(lista)?clone(lista):[];for(const i of itens){const k=l.findIndex(r=>r?.id===i.id);
      if(k<0)l.push(clone(i));else if(String(i.atualizado||emIso)>String(l[k].atualizado||''))l[k]=clone(i)}return l};
    for(let t=0;t<8;t++){
      const f=await ler('semana/plano.json');if(!f.d)throw Error('Plano indisponível; pendência antiga preservada.');const d=clone(f.d);
      if(fr.length)d.notasFrases=aplica(d.notasFrases,fr);
      if(pt.length)d.notasPaginas={...(d.notasPaginas||{}),pastas:aplica(d.notasPaginas?.pastas,pt)};
      try{await put('semana/plano.json',d,f.sha);return}catch(e){if(!conflito(e))throw e}
    }throw Error('Plano ocupado; pendência antiga será retomada.');
  }
  // Só lê chaves antigas. Sua remoção não é necessária: recibo local impede replay após confirmação.
  async function receberLegado(){
    if(!o.storage)return;
    const hash=async s=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(s))),v=>v.toString(16).padStart(2,'0')).join('');
    const ok143=new Set(lerLista('bcbr_notasdoc_pendente_v143_legado_ok')||[]),ops=[];
    legadoPreservado.length=0;
    for(let i=0;i<o.storage.length;i++){
      const k=o.storage.key(i);if(k!=='bcbr_notasdoc_pendente'&&!k?.startsWith('bcbr_notasdoc_pendente:'))continue;
      const raw=o.storage.getItem(k);if(raw===null)continue;
      const h=await hash(raw);if(o.storage.getItem('bcbr_migrada_v2:'+k)===h)continue;
      try{
        const x=JSON.parse(raw);
        if(!x||typeof x!=='object'||!['blocos','paginas','frases','pastas','conflitos'].some(c=>Array.isArray(x[c])))throw Error('formato');
        ops.push({k,raw,x,h});
      }catch(e){legadoPreservado.push(k);erro='Pendência antiga ilegível; preservada no aparelho.'}
    }
    try{
      for(const {k,raw,x,h} of ops.sort((a,b)=>(Number(a.x.em)||0)-(Number(b.x.em)||0)||a.k.localeCompare(b.k))){
        if((k==='bcbr_notasdoc_pendente'&&(ok143.has(fnv64(raw))||ops.some(y=>y.k==='bcbr_notasdoc_pendente:legado:'+fnv64(raw))))||(typeof x.legadoRaw==='string'&&ok143.has(fnv64(x.legadoRaw)))){
          try{o.storage.setItem('bcbr_migrada_v2:'+k,h)}catch(e){}continue;
        }
        const emIso=Number.isFinite(x.em)&&x.em>0?new Date(x.em).toISOString():'';
        const basePag=Array.isArray(x.basePaginas)?x.basePaginas:(!Array.isArray(x.blocos)&&Array.isArray(x.base)?x.base:lerLista('bcbr_notaspag_base_v143')||lerLista('bcbr_notaspag_base')||[]);
        const pags=[];
        if(Array.isArray(x.paginas)){
          for(const p of x.paginas)if(p?.id&&p.doc){const b=basePag.find(y=>y?.id===p.id);if(!b||JSON.stringify(p)!==JSON.stringify(b))pags.push({...p,atualizado:maiorData(p.atualizado,emIso,carimbo(p.doc))})}
        }
        if(Array.isArray(x.blocos))pags.push({id:'notas',titulo:'Notas',pasta:'',ordem:0,doc:{v:1,blocos:x.blocos},atualizado:maiorData(emIso,carimbo({blocos:x.blocos}))});
        if(Array.isArray(x.conflitos)&&x.conflitos.length){
          const blocos=x.conflitos.filter(c=>c?.conteudo).map((c,i)=>({id:'recuperado-'+i,atualizado:c.atualizado||c.em||emIso,conteudo:typeof c.conteudo==='string'?{type:'paragraph',content:[{type:'text',text:c.conteudo}]}:clone(c.conteudo)}));
          if(blocos.length)pags.push({id:'notas-recuperadas-'+fnv64(k),titulo:'Notas — cópias recuperadas',doc:{v:1,blocos},atualizado:maiorData(emIso,carimbo({blocos}))});
        }
        for(const p of pags)await gravar({...p,aparelhoId:aparelho},true);
        await aplicarLegadoPlano(x,emIso);
        try{o.storage.setItem('bcbr_migrada_v2:'+k,h)}catch(e){}
      }
    }catch(e){erro=msgErro(e)}
  }
  async function baixarTodas(aoAndar){
    const pgs=await listarPaginas(),imgs=new Set(),colhe=x=>{const s=JSON.stringify(x||'');for(const m of s.matchAll(/\.\/img\/([^"'\s?#<>\\]+)/g)){let nm=m[1];try{nm=decodeURIComponent(nm)}catch(e){}imgs.add(nm)}};
    let n=0;
    for(const m of pgs){
      if(o.cotaBaixa?.())break;   // 1.79: cota do GitHub quase no fim: para e retoma na próxima rodada
      try{
        let p=abertas.get(m.id);
        if(!p||!m.sha||shas.get(m.id)!==m.sha){
          const c=await cacheLer('notas:pagina:'+m.id);
          if(c?.p&&m.sha&&c.sha===m.sha){p=c.p;if(!abertas.has(m.id)){shas.set(m.id,c.sha);abertas.set(m.id,clone(p))}}
          else p=await abrirPagina(m.id);
        }
        if(p?.doc)colhe(p.doc);
      }catch(e){if(e?.limite||e?.status===403||e?.status===429)break}
      n++;aoAndar&&aoAndar(n,pgs.length);
    }
    return {paginas:pgs.length,imagens:[...imgs]};
  }
  const criadoEmMin=()=>[...pend.values()].reduce((m,e)=>Math.min(m,e.criadoEm||e.em||Date.now()),Infinity);
  const pendentesDetalhe=(comPayload=false)=>[...pend.values()].sort((a,b)=>(a.criadoEm||a.em)-(b.criadoEm||b.em)).map(e=>({
    id:'nota:'+e.p.id,pageId:e.p.id,tipo:'nota',
    titulo:(e.p.excluida?'Excluir nota: ':'Nota: ')+(e.p.titulo||e.p.id),
    detalhe:e.p.excluida?'Exclusão pendente':'Alteração pendente',
    criadoEm:e.criadoEm||e.em,atualizadoEm:e.em,rev:e.rev,erro:erro||'',
    ...(comPayload?{payload:clone(e.p)}:{})
  }));
  return {listarPaginas,listarPaginasCache,abrirPagina,abrirPaginaCache,lerCachePagina,baixarPaginaParaIndice,cacheLer:k=>cacheLer(k),cacheGravar:(k,v)=>cache(k,v),baixarTodas,salvarPagina,versoes,restaurar,enviar,integrarPlano,receberLegado,pendentesDetalhe,pronto:hidratarFila(),
    resumo:()=>({pendentes:pend.size,volatil:[...pend.values()].some(e=>e.volatil),erro,ultima,enviando:!!voo,indiceConhecido,criadoEmMin:pend.size?criadoEmMin():0}),
    descarregar:()=>enviar(),
    paginasMeta:()=>clone(lista()),
    estado:()=>({paginas:clone(lista()).map(m=>{const og=abertas.get(m.id)?.origem;return og?{...m,origem:clone(og)}:m}),abertas:clone(Object.fromEntries(abertas)),pendentes:pend.size,volatil:[...pend.values()].some(e=>e.volatil),erro,ultima,enviando:!!voo,indiceConhecido,legado:clone(legadoPreservado)})};
}
if(typeof module!=='undefined'&&module.exports)module.exports={criarSyncNotas};

// Adaptador do app. IndexedDB usa o store já compartilhado pelo shim; falhar é normal.
const SyncNotas=typeof BCBR==='undefined'?null:criarSyncNotas({
  api:(p,o)=>BCBR.api(p,o),repo:BCBR.REPO,
  trava:fn=>{
    if(typeof navigator==='undefined'||!navigator.locks?.request)return fn();
    if(typeof AbortController!=='function'||typeof setTimeout!=='function')return navigator.locks.request('radio-paginas-v2',fn);
    const ac=new AbortController(),tm=setTimeout(()=>ac.abort(),8000);
    if(typeof tm?.unref==='function')tm.unref();
    return navigator.locks.request('radio-paginas-v2',{signal:ac.signal},()=>{clearTimeout(tm);return fn()}).catch(e=>{clearTimeout(tm);if(e?.name==='AbortError')return false;throw e});
  },
  storage:(()=>{try{return localStorage}catch(e){return null}})(),
  cache:(()=>{
    const IDB_MS=2500;
    let db;
    const abrir=()=>{
      if(typeof window!=='undefined'&&window.BCBR?.idbIndisponivel)return Promise.reject(Error('cache indisponível'));
      if(db)return db;
      db=new Promise((ok,no)=>{
        let fim=false;
        const done=(fn,v,indisp)=>{
          if(fim)return;fim=true;
          if(tm&&typeof clearTimeout==='function')clearTimeout(tm);
          if(indisp&&typeof window!=='undefined'&&window.BCBR)window.BCBR.idbIndisponivel=true;
          fn(v);
        };
        const tm=typeof setTimeout==='function'?setTimeout(()=>done(no,Error('cache timeout'),true),IDB_MS):null;
        if(typeof tm?.unref==='function')tm.unref();
        try{
          const r=indexedDB.open('bcbr',1);
          r.onupgradeneeded=()=>{if(!r.result.objectStoreNames.contains('kv'))r.result.createObjectStore('kv')};
          r.onsuccess=()=>{
            const d=r.result;
            if(d)d.onversionchange=()=>{try{d.close?.()}catch(e){}db=null};
            if(fim){try{d?.close?.()}catch(e){}return}
            done(ok,d,false);
          };
          r.onerror=()=>done(no,r.error||Error('cache erro'),true);
          r.onblocked=()=>done(no,Error('cache indisponível'),true);
        }catch(e){done(no,e,true)}
      });
      db.catch(()=>{});
      return db;
    };
    const op=async(k,v,grava)=>{
      const d=await abrir();
      return new Promise((ok,no)=>{
        let fim=false;
        const done=(fn,val)=>{if(fim)return;fim=true;if(tm&&typeof clearTimeout==='function')clearTimeout(tm);fn(val)};
        const tm=typeof setTimeout==='function'?setTimeout(()=>done(no,Error('cache op timeout')),IDB_MS):null;
        if(typeof tm?.unref==='function')tm.unref();
        try{
          const t=d.transaction('kv',grava?'readwrite':'readonly'),r=grava?t.objectStore('kv').put(v,k):t.objectStore('kv').get(k);
          t.oncomplete=()=>done(ok,r.result);t.onerror=t.onabort=()=>done(no,t.error||Error('cache op erro'));
        }catch(e){done(no,e)}
      });
    };
    return {get:k=>op(k,null,false),set:(k,v)=>op(k,v,true)};
  })(),
  converterAntigas:notas=>{const blocos=ntOrdenadas(notas).map(ntNotaParaBloco);return {id:'notas',titulo:'Notas',doc:{v:1,blocos},atualizado:blocos.reduce((s,b)=>b.atualizado>s?b.atualizado:s,'')}},
  aoResolverConflito:id=>{try{window.RadioFila?.marcaConflitoResolvido?.('Nota: '+id)}catch(e){}},
  aoFalhar:e=>{try{window.RadioFila?.aoFalhar?.(e)}catch(x){}},
  descreveErro:e=>typeof window!=='undefined'&&window.RadioFila?.descreveErro?window.RadioFila.descreveErro(e):(e?.message||'Erro de sincronização'),
  podeEnviar:()=>{const b=typeof window!=='undefined'&&window.BCBR;if(!b)return true;if((b.pausaAte||0)>Date.now())return false;let tk='';try{tk=localStorage.getItem('bcbr_gh_token')||''}catch(e){}return !(b.chaveErro&&(!b.chaveErroToken||b.chaveErroToken===tk))},
  cotaBaixa:()=>{const c=typeof window!=='undefined'&&window.BCBR?.cota;return !!c&&c.rest<1500},
  alterou:()=>{if(typeof RadioFila!=='undefined')RadioFila.atualizaUI();else if(typeof rdPinta==='function')rdPinta();if(typeof ntLateralPinta==='function')ntLateralPinta()}
});
if(typeof window!=='undefined'){
  const descarrega=()=>{try{SyncNotas?.enviar()}catch(e){}};
  window.addEventListener('pagehide',descarrega);
  if(typeof document!=='undefined')document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='hidden')descarrega()});
  window.addEventListener('online',()=>{if(typeof RadioFila==='undefined')SyncNotas?.enviar().then(()=>smPuxar())});
  window.addEventListener('storage',e=>{if(e.key?.startsWith('bcbr_paginas_pendentes_v2:')){if(typeof RadioFila!=='undefined')RadioFila.tentarAgora('storage');else SyncNotas?.enviar().then(()=>smPuxar())}});
}


// ===== INTERPRETAR O TEXTO DE UMA TAREFA (pt-BR, sem API) — 1.17.0 =====
// interpretarTarefa(texto, hoje) -> [{texto,dia,hora,urg,area,prioridade,etiquetas,repetir}]
// Pura com hoje explícito; sem hoje usa a data local por compatibilidade com chamadas antigas.
//  dia: 'AAAA-MM-DD' | 'sem' (disse "sem data") | null (o texto não diz; quem chama usa o padrão/opção escolhida)
//  hora: 'HH:MM' | null · urg: boolean · area: 'estudo' | 'ferramenta' | 'tarefas' | null (null = padrão de quem chama)
//  hoje: 'AAAA-MM-DD' (padrão: hoje no aparelho). Um ditado pode ter várias tarefas: "próxima tarefa", "nova tarefa", "outra tarefa" ou ";".
// Ex.: "consulta neurologista dia 30/10 11 horas" -> [{texto:'Consulta neurologista', dia:'AAAA-10-30', hora:'11:00', ...}]
// Testes: teste/interpretar.test.js (node teste/interpretar.test.js). Sem dependências: roda no navegador e no node.
const itpSem = s => s.replace(/[áàâãä]/g, 'a').replace(/[éèêë]/g, 'e').replace(/[íìîï]/g, 'i').replace(/[óòôõö]/g, 'o').replace(/[úùûü]/g, 'u').replace(/ç/g, 'c').replace(/ñ/g, 'n');
const itpP = n => String(n).padStart(2, '0');
const itpIso = (y, m, d) => y + '-' + itpP(m) + '-' + itpP(d);
const itpValida = (y, m, d) => { const x = new Date(y, m - 1, d, 12); return x.getFullYear() === y && x.getMonth() === m - 1 && x.getDate() === d };
function itpMais(iso, n) { const [y, m, d] = iso.split('-').map(Number), x = new Date(y, m - 1, d + n, 12); return itpIso(x.getFullYear(), x.getMonth() + 1, x.getDate()) }
function itpDow(iso) { const [y, m, d] = iso.split('-').map(Number); return new Date(y, m - 1, d, 12).getDay() }
const ITP_MESES = ['janeiro', 'fevereiro', 'marco', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];
const ITP_DIAS = ['domingo', 'segunda', 'terca', 'quarta', 'quinta', 'sexta', 'sabado'];

// dia/mês (sem ano: este ano, ou o próximo se já passou) -> ISO ou null
function itpDataNum(d, mo, y, hoje) {
  const hy = +hoje.slice(0, 4);
  if (y != null) { y = y < 100 ? 2000 + y : y; return itpValida(y, mo, d) ? itpIso(y, mo, d) : null }
  if (itpValida(hy, mo, d) && itpIso(hy, mo, d) >= hoje) return itpIso(hy, mo, d);
  return itpValida(hy + 1, mo, d) ? itpIso(hy + 1, mo, d) : null;
}
// "dia 30": este mês; se já passou (ou o mês não tem o dia), o próximo que tiver
function itpDiaDoMes(d, hoje) {
  const y = +hoje.slice(0, 4), m = +hoje.slice(5, 7);
  for (let i = 0; i < 14; i++) { const mm = m + i, yy = y + Math.floor((mm - 1) / 12), m2 = ((mm - 1) % 12) + 1; if (itpValida(yy, m2, d) && itpIso(yy, m2, d) >= hoje) return itpIso(yy, m2, d) }
  return null;
}

function itpPartes(s) {
  const n = itpSem(s.toLowerCase()), re = /\s*;\s*|[\s,.]*\b(?:proxima|nova|outra)\s+tarefa\b[\s,.:]*/g, out = [];
  let ult = 0, m;
  while ((m = re.exec(n))) { out.push(s.slice(ult, m.index)); ult = m.index + m[0].length; if (!m[0].length) re.lastIndex++ }
  out.push(s.slice(ult));
  return out.map(x => x.trim()).filter(Boolean);
}

function itpUma(seg, hoje) {
  let o = seg, n = itpSem(seg.toLowerCase());
  const R = { texto: '', dia: null, hora: null, urg: false, area: null, prioridade: null, etiquetas: [], repetir: null };
  // acha a 1ª ocorrência em que fn(m) não devolve false e apaga o trecho (o e n ficam alinhados, com espaços no lugar)
  const tira = (re, fn) => {
    const g = new RegExp(re.source, 'g'); let m;
    while ((m = g.exec(n))) {
      if (!m[0].length) { g.lastIndex++; continue }
      if (fn(m) === false) continue;
      const b = ' '.repeat(m[0].length);
      o = o.slice(0, m.index) + b + o.slice(m.index + m[0].length); n = n.slice(0, m.index) + b + n.slice(m.index + m[0].length);
      return true;
    }
    return false;
  };
  tira(/\bsem\s+data(?:\s+definida)?\b/, () => { R.dia = 'sem' });
  tira(/\burgente\b/, () => { R.urg = true });
  tira(/!+(alta|media|baixa)\b|!!/, m => { R.prioridade = m[1] || 'alta' });
  while (tira(/#([a-z0-9_-]+)/, m => { if (!R.etiquetas.includes(m[1])) R.etiquetas.push(m[1]) })) {}
  tira(/\b(?:todo dia|todos os dias|diariamente)\b/, () => { R.repetir = {tipo:'diaria'} }) ||
  tira(/\b(?:dias uteis|todo dia util)\b/, () => { R.repetir = {tipo:'uteis'} }) ||
  tira(/\b(?:toda semana|todas as semanas|semanalmente)\b/, () => { R.repetir = {tipo:'semanal', dias:[]} }) ||
  tira(/\b(?:todo mes|todos os meses|mensalmente)\b/, () => { R.repetir = {tipo:'mensal'} });
  const nomesDias = [...ITP_DIAS, 'dom','seg','ter','qua','qui','sex','sab'];
  if (R.repetir?.tipo === 'semanal') {
    while (tira(new RegExp('(?:\\b(?:na|no|nas|nos|e)\\s+)?\\b(' + nomesDias.join('|') + ')(?:-feira)?\\b'), m => {
      const dia = nomesDias.indexOf(m[1]) % 7;
      if (!R.repetir.dias.includes(dia)) R.repetir.dias.push(dia);
    })) {}
  }
  // ---- data ----
  const pre = '(?:\\b(?:para|pra|ate|em)\\s+)?';
  if (!R.dia) {
    tira(/\bdaqui\s+a\s+(\d+)\s+dias?\b/, m => { if (+m[1] > 36500) return false; R.dia = itpMais(hoje, +m[1]) }) ||
    tira(new RegExp(pre + '\\bdepois\\s+de\\s+amanha\\b'), () => { R.dia = itpMais(hoje, 2) }) ||
    tira(new RegExp(pre + '\\bamanha\\b'), () => { R.dia = itpMais(hoje, 1) }) ||
    tira(new RegExp(pre + '\\bhoje\\b'), () => { R.dia = hoje }) ||
    tira(/(?:\bdia\s+)?\b(\d{1,2})\/(\d{1,2})(?:\/(\d{4}|\d{2}))?(?!\d)/, m => { const iso = itpDataNum(+m[1], +m[2], m[3] != null ? +m[3] : null, hoje); if (!iso) return false; R.dia = iso }) ||
    tira(new RegExp('(?:\\bdia\\s+)?\\b(\\d{1,2})\\s+de\\s+(' + ITP_MESES.join('|') + ')(?:\\s+de\\s+(\\d{4}))?\\b'), m => { const iso = itpDataNum(+m[1], ITP_MESES.indexOf(m[2]) + 1, m[3] != null ? +m[3] : null, hoje); if (!iso) return false; R.dia = iso }) ||
    tira(/\bdia\s+(\d{1,2})\b/, m => { const iso = itpDiaDoMes(+m[1], hoje); if (!iso) return false; R.dia = iso }) ||
    tira(new RegExp('(?:\\b(?:na|no|nesta|neste|esta|este|proxima|proximo|pra|para)\\s+)?\\b(' + nomesDias.join('|') + ')(?:-feira)?\\b'), m => {
      const alvo = nomesDias.indexOf(m[1]) % 7, delta = ((alvo - itpDow(hoje)) % 7 + 7) % 7 || 7; R.dia = itpMais(hoje, delta);
    });
  }
  // ---- hora ----
  const as = '(?:\\bas\\s+)?', hv = (h, mi) => { if (h > 23 || mi > 59) return false; R.hora = itpP(h) + ':' + itpP(mi) };
  tira(new RegExp(as + '\\b(\\d{1,2})\\s+(?:horas?\\s+)?da\\s+(tarde|noite|manha)\\b'), m => { let h = +m[1]; if (m[2] !== 'manha' && h < 12) h += 12; return hv(h, 0) }) ||
  tira(new RegExp(as + '\\b(\\d{1,2})\\s*(?:horas?|h)\\s+e\\s+meia\\b'), m => hv(+m[1], 30)) ||
  tira(new RegExp(as + '\\b(\\d{1,2}):(\\d{2})\\b'), m => hv(+m[1], +m[2])) ||
  tira(new RegExp(as + '\\b(\\d{1,2})h(\\d{2})\\b'), m => hv(+m[1], +m[2])) ||
  tira(new RegExp(as + '\\b(\\d{1,2})\\s*(?:horas?|h)\\b'), m => hv(+m[1], 0)) ||
  tira(new RegExp(as + '\\b(\\d{1,2})\\s+e\\s+meia\\b'), m => hv(+m[1], 30)) ||
  tira(/\bmeio[\s-]dia\b/, () => hv(12, 0)) ||
  tira(/\bas\s+(\d{1,2})\b(?![\/:])/, m => hv(+m[1], 0));
  if (R.hora) {   // "3 horas da tarde", "11 da noite": ajusta para 24 h e tira a palavra
    const h = +R.hora.slice(0, 2);
    tira(/\bda\s+(tarde|noite|manha)\b/, m => { if (m[1] !== 'manha' && h >= 1 && h < 12) R.hora = itpP(h + 12) + R.hora.slice(2) });
  }
  // ---- tipo: "estudo"/"ferramenta"/"tarefa" no começo ou no fim ----
  const resta = (re) => { const m = re.exec(n); if (!m) return null; const t = n.slice(0, m.index) + ' '.repeat(m[0].length) + n.slice(m.index + m[0].length); return /[a-z0-9]/.test(t) ? m : null };
  const tira2 = (m) => { const b = ' '.repeat(m[0].length); o = o.slice(0, m.index) + b + o.slice(m.index + m[0].length); n = n.slice(0, m.index) + b + n.slice(m.index + m[0].length) };
  const tipoDe = w => /^tarefa/.test(w) ? 'tarefas' : w;
  for (let i = 0; i < 4; i++) {
    const ini = resta(/^\s*(?:[,.:;-]\s*)*(estudo|ferramenta|tarefas?)\b(?!\s+(?:de|do|da|dos|das|sobre|para|pra)\b)/), fim = resta(/\b(estudo|ferramenta|tarefas?)[\s,.:;-]*$/);
    const m = ini || fim; if (!m) break;
    if (!R.area) R.area = tipoDe(m[1]);
    tira2(m);
  }
  if (R.repetir) {
    if (R.repetir.tipo === 'semanal' && !R.repetir.dias.length) R.repetir.dias = [itpDow(R.dia && R.dia !== 'sem' ? R.dia : hoje)];
    if (!R.dia) R.dia = R.repetir.tipo === 'mensal' ? hoje : proximaData(itpMais(hoje,-1), R.repetir);
    if (R.repetir.tipo === 'mensal' && R.dia !== 'sem') R.repetir.diaMes = +(R.dia || hoje).slice(8);
  }
  // ---- limpeza: espaços, pontuação solta e preposições que sobraram nas pontas ----
  let t = o.replace(/\s+/g, ' ').trim();
  for (let i = 0; i < 12; i++) {
    const nt = itpSem(t.toLowerCase());
    const f = nt.match(/^(?:[,.:;-]\s*)+/) || nt.match(/(?:\s*[,:;-])+$/) || nt.match(/\s+(?:a|as|o|os|no|na|nos|nas|em|para|pra|de|do|da|e|ate|por)$/) || nt.match(/^(?:para|pra|e|ate)\s+/);
    if (!f) break;
    t = f.index === 0 ? t.slice(f[0].length) : t.slice(0, f.index);
    t = t.trim();
  }
  if (!t) t = seg.trim();
  R.texto = t.charAt(0).toUpperCase() + t.slice(1);
  return R;
}

function interpretarTarefa(texto, hoje) {
  if (!hoje) { const x = new Date(); hoje = itpIso(x.getFullYear(), x.getMonth() + 1, x.getDate()) }
  texto = String(texto == null ? '' : texto).normalize('NFC');
  return itpPartes(texto).map(p => itpUma(p, hoje));
}
// Título curto de uma ideia ditada no widget Ideia (pedido do Artur, 24/10/2026): tira a enrolação da fala
// ("eu queria que", "tipo", "né") e fica com a 1ª frase, até 8 palavras. O texto inteiro vai nos detalhes.
const ITP_MULETAS = /(^|\s)(n[ée]|tipo assim|tipo|beleza|a[íi]|ent[ãa]o|assim|sabe|cara|enfim)[,.]?(?=\s|$)/gi;
const ITP_INICIO = /^(e |mas |olha |bom |a ideia [ée] |ideia:? |seria (legal|bom) (se |que )?|(eu )?(queria|quero|preciso|gostaria)( de)?( que)? |vamos |fazer (com )?que )+/i;
function tituloIdeia(texto) {
  const t = String(texto == null ? '' : texto).replace(/\s+/g, ' ').trim();
  const frase = t.split(/[.!?;]|, (?=mas |porque |pq )/)[0].trim() || t;
  let c = frase.replace(ITP_MULETAS, ' ').replace(/\s+/g, ' ').trim();
  for (let k = 0; k < 3; k++) c = c.replace(ITP_INICIO, '').trim();
  if (!c) c = t;
  c = c.split(' ').slice(0, 8).join(' ').replace(/[\s,.;:—-]+$/, '')
    .replace(/\s+(e|de|do|da|que|o|a|os|as|em|no|na|pra|para|com|um|uma|ele|ela|se|mas|é)$/i, '');
  return c.charAt(0).toUpperCase() + c.slice(1);
}
// Só remove o marcador inicial legado; não altera detalhes nem emojis no meio do título.
function tituloTarefa(texto) { return String(texto ?? '').replace(/^💡\s+/, '') }
// Todas as tarefas, inclusive concluídas; não modifica a lista nem os objetos recebidos.
function agruparTarefas(tarefas, hoje) {
  const datas = [...new Set(tarefas.map(t => t.dia).filter(d => /^\d{4}-\d{2}-\d{2}$/.test(d)))].sort();
  const grupos = datas.map(dia => ({dia, titulo: dia === hoje ? 'Hoje' : (dia < hoje ? 'Dias anteriores · ' : 'Próximos dias · ') + dia,
    l: ordenarTarefas(tarefas.filter(t => t.dia === dia))}));
  const sem = tarefas.filter(t => !datas.includes(t.dia) && t.dia !== 'proxima');
  const proxima = tarefas.filter(t => t.dia === 'proxima');
  if (sem.length) grupos.push({dia:'sem', titulo:'Sem data', l:sem});
  if (proxima.length) grupos.push({dia:'proxima', titulo:'Semana seguinte · sem dia definido', l:proxima});
  return grupos;
}
// Regras puras compartilhadas pela tela e pela ponte Android. Campos novos são opcionais.
function dataTarefaValida(d) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(d || '')) return false;
  const [y,m,dia] = d.split('-').map(Number); return itpValida(y,m,dia);
}
function prioridadeTarefa(t) { return t.urg || t.prioridade === 'u' ? 'u' : ['alta','media','baixa'].includes(t.prioridade) ? t.prioridade : null }
function ordenarTarefas(tarefas) {
  const pesos = {u:0, alta:1, media:2, baixa:3};
  return tarefas.slice().sort((a,b) => (pesos[prioridadeTarefa(a)] ?? 4) - (pesos[prioridadeTarefa(b)] ?? 4) || (a.ordem ?? 0) - (b.ordem ?? 0));
}
function tarefasAtrasadas(tarefas, hoje) { return ordenarTarefas(tarefas.filter(t => !t.feito && dataTarefaValida(t.dia) && t.dia < hoje)) }
// Próxima data estritamente após base; mensal conserva o dia original mesmo após fevereiro.
function proximaData(base, repetir) {
  if (!dataTarefaValida(base) || !repetir) return null;
  const tipo = repetir.tipo;
  if (tipo === 'mensal') {
    const [y,m,d] = base.split('-').map(Number), alvo = Math.min(31,Math.max(1,Number(repetir.diaMes)||d));
    for (let i=0;i<2;i++) {
      const x=new Date(y,m-1+i,1,12), yy=x.getFullYear(), mm=x.getMonth()+1;
      const data=itpIso(yy,mm,Math.min(alvo,new Date(yy,mm,0,12).getDate()));
      if (data>base) return data;
    }
  }
  if (!['diaria','uteis','semanal'].includes(tipo)) return null;
  const dias = Array.isArray(repetir.dias) && repetir.dias.length ? repetir.dias : [itpDow(base)];
  for(let i=1;i<=7;i++) { const x=itpMais(base,i),w=itpDow(x); if(tipo==='diaria'||(tipo==='uteis'&&w>0&&w<6)||(tipo==='semanal'&&dias.includes(w))) return x }
  return null;
}
function concluirTarefa(tarefas,id,feitoEm,hoje) {
  const t=tarefas.find(x=>x.id===id); if(!t||t.feito) return tarefas;
  const repetir=t.repetir ? {...t.repetir, ...(t.repetir.tipo==='mensal'?{diaMes:t.repetir.diaMes||+String(t.dia).slice(8)}:{})} : null;
  const base=dataTarefaValida(t.dia)?(t.dia>hoje?t.dia:hoje):hoje;
  let dia=proximaData(base,repetir);
  while(dia&&t.grupo&&tarefas.some(x=>x.grupo===t.grupo&&x.dia===dia))dia=proximaData(dia,repetir);
  const lista=tarefas.map(x=>x.id===id?{...x,feito:true,feitoEm}:x);
  if(dia) {
    const serie=t.serie||t.id, novoId=serie+'~'+dia;
    if(!lista.some(x=>x.id===novoId||(x.serie===serie&&x.dia===dia))) {
      const novo={...t,id:novoId,serie,dia,repetir,feito:false,subtarefas:(t.subtarefas||[]).map(s=>({...s,feito:false}))};
      delete novo.feitoEm; delete novo.auto; delete novo.grupo; delete novo.adiado; delete novo.ideia;
      lista.push(novo);
    }
  }
  return lista;
}
function normalizarAgenda(agenda) {
  if (Array.isArray(agenda)) return {eventos:agenda,avisos:[],atualizado:null};
  if (!agenda || !Array.isArray(agenda.eventos)) return {eventos:[],avisos:[],atualizado:null};
  return {eventos:agenda.eventos,avisos:Array.isArray(agenda.avisos)?agenda.avisos.filter(a=>typeof a==='string'&&a.trim()):[],atualizado:agenda.atualizado||null};
}
function dedupeAgenda(agenda, manuais, dia) {
  const chave=s=>String(s||'').normalize('NFC').trim().replace(/\s+/g,' ').toLocaleLowerCase('pt-BR');
  const vistos=new Set(manuais.map(e=>chave(e.t||e.titulo)));
  return normalizarAgenda(agenda).eventos.filter(e=>{
    if(!e||!e.titulo||!dataTarefaValida(String(e.inicio).slice(0,10))) return false;
    const inicio=String(e.inicio), fim=String(e.fim||e.inicio), ultimo=fim.slice(0,10);
    if(dia<inicio.slice(0,10)||dia>ultimo||(dia===ultimo&&ultimo>inicio.slice(0,10)&&(e.diaInteiro||/T00:00(?::00(?:\.000)?)?$/.test(fim)))) return false;
    const k=chave(e.titulo); if(vistos.has(k)) return false; vistos.add(k); return true;
  });
}
function lembreteTarefa(t) {
  if(!dataTarefaValida(t.dia)||!/^([01]\d|2[0-3]):[0-5]\d$/.test(t.hora||'')||t.lembrete==null||t.lembrete===''||!Number.isFinite(+t.lembrete)||+t.lembrete<0) return null;
  const [y,m,d]=t.dia.split('-').map(Number),[h,mi]=t.hora.split(':').map(Number),x=new Date(y,m-1,d,h,mi-Number(t.lembrete));
  return itpIso(x.getFullYear(),x.getMonth()+1,x.getDate())+'T'+itpP(x.getHours())+':'+itpP(x.getMinutes());
}
function tarefasNativas(tarefas,hoje) {
  const fim=itpMais(hoje,14);
  return ordenarTarefas(tarefas.filter(t=>dataTarefaValida(t.dia)&&t.dia>=hoje&&t.dia<=fim)).map(t=>({id:String(t.id),titulo:tituloTarefa(t.texto),data:t.dia,hora:t.hora||null,lembrete:lembreteTarefa(t),feita:!!t.feito,prioridade:prioridadeTarefa(t)}));
}
if (typeof module !== 'undefined' && module.exports) module.exports = { interpretarTarefa, tituloIdeia, tituloTarefa, agruparTarefas, dataTarefaValida, ordenarTarefas, prioridadeTarefa, tarefasAtrasadas, proximaData, concluirTarefa, normalizarAgenda, dedupeAgenda, lembreteTarefa, tarefasNativas };


// ===== ABA SEMANA = CALENDÁRIO DO MÊS (pedido do Artur, 21/10/2026) =====
// Dados: semana/plano.json no repo privado banco-cbr-app (mesma chave do app). Formato v2:
//  {v:2, regras, subtitulo, dias:{"AAAA-MM-DD":{agenda,tipo?,meta?}}, tarefas:[{id,dia,texto,area,sub?,feito,feitoEm,ordem,grupo?,auto?,adiado?}], notas:[...], tipos?:[{id,nome,subs?:[]}]}
// dia:'sem' = tarefa sem data (célula "Sem data" acima do calendário; fora da meta, das bolinhas e do "ficou para trás"). 'proxima' = adiada para a semana nova.
// tipos (criados pela tela): padrão Estudo, Ferramenta, Tarefas (subtema Casamento) quando faltar.
// tipo: "estudo" | "sobreaviso" | "descanso". Sem tipo: plantão BR = estudo (até sáb/dom/feriado); sáb/dom/feriado sem BR = descanso; resto (inclusive HSI em dia útil) = estudo. "sobreaviso" só se escolhido no dia.
// Dia também tem tema?, foco?, noite? (BR|HSI|''; sem = pela agenda), feriado? (sem = lista fixa). estagios:{"AAAA-MM":"RM MSK"} = estágio do mês.
// Meta de questões automática só nos dias de estudo (plantão na Ecomax conta como estudo). Descanso e sobreaviso: sem cor, sem meta.
// A revisão de domingo (tarefa agendada do Claude) preenche a agenda das próximas semanas pelo Google Agenda e põe os itens da semana nova.
const SM={d:null,sha:null,ok:false,erro:'',ed:null,add:{},dr:{},ab:new Set(),sel:null,sem:null,mes:null,plan:false,semAdd:null,conf:null,fila:Promise.resolve(),lote:[],auto:new Set(),fr:[]};
const SM_ARQ='semana/plano.json',SM_VELHO='semana/atual.json';
try{SM.ab=new Set(JSON.parse(localStorage.getItem('sm_abertas')||'[]'))}catch(e){}
try{const c=JSON.parse(localStorage.getItem('sm_cache2')||'null');if(c&&c.d&&c.d.v===2){SM.d=c.d;SM.sha=c.sha;SM.ok=true}}catch(e){}
// 1.42: alterações feitas sem conexão. Se a gravação falha por falta de rede, SM.sujo (e localStorage sm_sujo) lembra que o plano local tem o que o GitHub não tem;
// SM.base = último plano que o GitHub tinha (texto JSON; vai para sm_base2 quando fica sujo). Quando o plano remoto mudou nesse meio tempo, smMerge3 refaz as alterações
// locais POR CIMA dele (em vez de jogá-las fora) e elas sobem sozinhas ao voltar a conexão. Notas/páginas/frases têm a fusão própria do notas.js.
try{const sj=localStorage.getItem('sm_sujo');SM.sujo=sj!==null;SM.sujoDesde=+sj||0;SM.base=SM.sujo?localStorage.getItem('sm_base2'):(SM.d?JSON.stringify(SM.d):null);SM.pendMsgs=SM.sujo?JSON.parse(localStorage.getItem('sm_pend_msgs')||'[]'):[]}catch(e){SM.pendMsgs=[]}
const smPlano=x=>x!==null&&typeof x==='object'&&!Array.isArray(x);
const smIgual=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const SM_MERGE_FORA=new Set(['notasDoc','notas','notas_v138','paginasEmArquivos']);
// Três vias (b = base, l = local, r = remoto). Objetos: por chave; listas de objetos: por id (apagado de um lado e intacto do outro apaga; editado do outro lado fica; itens sem id:
// os do remoto ficam e os locais novos entram). Escalar mudado dos dois lados: vale o lado cujo item tem \`atualizado\` (ou \`em\`) mais novo; sem carimbo, o local.
// sb = {desde} quando a base se perdeu: não dá para saber o que o remoto apagou, então só entra item local criado depois de \`desde\` (os ids vêm da hora), nada é ressuscitado.
const smCarimbo=x=>smPlano(x)?String(x.atualizado||x.em||''):'';
function smMerge3(b,l,r,topo=true,car=null,sb=null){
  if(smIgual(l,r))return r;
  if(l===undefined)return smIgual(b,r)?undefined:r;
  if(r===undefined)return smIgual(b,l)?undefined:l;
  if(smIgual(b,l))return r;
  if(smIgual(b,r))return l;
  if(smPlano(l)&&smPlano(r)){
    const o={},bb=smPlano(b)?b:{},cl=smCarimbo(l),cr=smCarimbo(r),c=cl&&cr?{l:cl,r:cr}:car;
    for(const k of new Set([...Object.keys(r),...Object.keys(l)])){
      const v=topo&&SM_MERGE_FORA.has(k)?r[k]:smMerge3(bb[k],l[k],r[k],false,c,sb);
      if(v!==undefined)o[k]=v;
    }
    return o;
  }
  const objs=a=>Array.isArray(a)&&a.length>0&&a.every(smPlano),temId=x=>typeof x.id==='string';
  if(objs(l)&&objs(r)&&(b===undefined||Array.isArray(b))&&(l.some(temId)||r.some(temId))){
    const bl=Array.isArray(b)?b:[],B=new Map(bl.filter(temId).map(x=>[x.id,x])),Lm=new Map(l.filter(temId).map(x=>[x.id,x])),Rm=new Map(r.filter(temId).map(x=>[x.id,x])),out=[];
    const novoLocal=x=>!sb||(parseInt(x.id.slice(1,9),36)>=sb.desde);   // sem base: só o que nasceu depois de ficar sujo
    for(const x of r){
      if(!temId(x)){out.push(x);continue}   // sem id: o remoto fica
      const v=smMerge3(B.get(x.id),Lm.get(x.id),x,false,null,sb);if(v!==undefined)out.push(v);
    }
    for(const x of l){
      if(!temId(x)){if(!r.some(y=>smIgual(y,x)))out.push(x);continue}   // sem id: o local novo entra (sem repetir)
      if(!Rm.has(x.id)){const v=smMerge3(B.get(x.id),x,undefined,false,null,sb);if(v!==undefined&&(B.has(x.id)||novoLocal(x)))out.push(v)}
    }
    return out;
  }
  if(car&&car.l!==car.r)return car.l>car.r?l:r;   // escalar: o item mais recentemente alterado
  return l;
}
// Funde o plano remoto com o local (SM.d) usando a base guardada; sem base, o modo cauteloso acima.
const smFundePlano=remoto=>smMerge3(SM.base?JSON.parse(SM.base):undefined,SM.d,remoto,true,null,SM.base?null:{desde:SM.sujoDesde||0});
function smSujo(sim){
  SM.sujo=sim;
  if(!sim){SM.sujoDesde=0;SM.falhou=false;}
  else if(!SM.sujoDesde)SM.sujoDesde=Date.now();
  try{
    if(sim){
      if(localStorage.getItem('sm_sujo')===null)localStorage.setItem('sm_sujo',String(SM.sujoDesde));
      if(SM.base)localStorage.setItem('sm_base2',SM.base);
      if(SM.pendMsgs?.length)localStorage.setItem('sm_pend_msgs',JSON.stringify(SM.pendMsgs.slice(-10)));
    }else{
      SM.pendMsgs=[];
      localStorage.removeItem('sm_sujo');localStorage.removeItem('sm_base2');localStorage.removeItem('sm_pend_msgs');
      if(typeof RadioFila!=='undefined')RadioFila.confirmaItem('semana:plano',SM.pendRev);
    }
  }catch(e){}
  if(typeof RadioFila!=='undefined')RadioFila.atualizaUI();
}
// Sobe o que ficou só neste aparelho (voltou a conexão, ou o plano remoto acabou de ser fundido com o local).
function smEnviaSujoSync(){
  if(!SM.d||!SM.sujo)return Promise.resolve(true);
  if(SM.enviandoSujo)return SM.enviandoSujoP||Promise.resolve(true);
  SM.enviandoSujo=true;
  const p=smMudar(()=>{},'alterações feitas sem conexão').finally(()=>{SM.enviandoSujo=false;SM.enviandoSujoP=null});
  SM.enviandoSujoP=p;
  return p;
}
function smEnviaSujo(){
  if(!SM.d||!SM.sujo||SM.enviandoSujo||navigator.onLine===false)return;
  if(((typeof BCBR!=='undefined'&&BCBR?.pausaAte)||0)>Date.now())return;
  if(typeof BCBR!=='undefined'&&BCBR?.chaveErro&&BCBR.chaveErroToken===(()=>{try{return BCBR?.credId?.()||localStorage.getItem('bcbr_gh_token')||''}catch(e){return ''}})())return;
  return smEnviaSujoSync();
}
if(typeof RadioFila!=='undefined'){
  RadioFila.registraHidratador('semana',rec=>{
    if(!rec||!rec.payload||!rec.payload.d||rec.payload.d.v!==2)return;
    if(!SM.sujo||(rec.atualizadoEm||0)>=(SM.sujoDesde||0)){
      SM.d=rec.payload.d;
      if(rec.payload.base)SM.base=rec.payload.base;
      SM.sujo=true;SM.sujoDesde=rec.criadoEm||rec.payload.sujoDesde||SM.sujoDesde||Date.now();
      SM.pendMsgs=Array.isArray(rec.payload.msgs)?rec.payload.msgs:(SM.pendMsgs||[]);
      SM.pendRev=rec.rev;SM.ok=true;
      smGuardaCache();smAuto();smRender();smNativoTarefas();
    }
  });
}
const smDec=s=>decodeURIComponent(escape(atob(String(s).replace(/\n/g,''))));
const smId=()=>'x'+Date.now().toString(36)+Math.random().toString(36).slice(2,6);
const smHoje=()=>dKey(Date.now());
const smDOW=['Dom','Seg','Ter','Qua','Qui','Sex','Sáb'];
const smMES=['janeiro','fevereiro','março','abril','maio','junho','julho','agosto','setembro','outubro','novembro','dezembro'];
const smDt=iso=>{const[y,m,d]=iso.split('-').map(Number);return new Date(y,m-1,d,12)};
const smMais=(iso,n)=>{const x=smDt(iso);x.setDate(x.getDate()+n);return dKey(+x)};
const smRot=iso=>{if(iso==='proxima')return'Sem dia';if(iso==='sem')return'Sem data';const x=smDt(iso);return smDOW[x.getDay()]+' '+x.getDate()};
const smRotL=iso=>{const x=smDt(iso);return smDOW[x.getDay()]+' '+x.getDate()+'/'+String(x.getMonth()+1).padStart(2,'0')};
const smDom=iso=>smMais(iso,-smDt(iso).getDay()); // domingo a sábado
const smSemana=iso=>{const s=smDom(iso);return Array.from({length:7},(_,i)=>smMais(s,i))};
const smNumSem=iso=>{const x=smDt(smDom(iso)),a=smDt(smDom(`${x.getFullYear()}-01-01`));return Math.floor((Math.round((x-a)/DAY))/7)+1}; // semana iniciada no domingo
function smGuardaCache(){try{localStorage.setItem('sm_cache2',JSON.stringify({sha:SM.sha,d:SM.d}))}catch(e){}}

// ---------- leitura / gravação ----------
// Contents omite o base64 acima de 1 MB; o blob identificado pelo SHA mantém a mesma versão (inclusive no histórico).
async function smLerArquivo(path=SM_ARQ,opts={}){
  const f=await BCBR.api(`/repos/${BCBR.REPO}/contents/${path}`,opts);
  if(f.naoMudou)return f;
  if(f.encoding==='none'||(!f.content&&f.size>0)){
    if(!f.sha)throw new Error('arquivo sem SHA');
    const b=await BCBR.api(`/repos/${BCBR.REPO}/git/blobs/${encodeURIComponent(f.sha)}`);
    if(b.encoding!=='base64'||!b.content)throw new Error('blob sem conteúdo base64');
    return {...f,content:b.content,encoding:b.encoding};
  }
  return f;
}
function smErroLeitura(e){
  if(navigator.onLine===false||(!e.status&&(e.name==='TypeError'||/fetch|network|failed to fetch/i.test(e.message||''))))return 'Sem internet; mostrando a última cópia do aparelho.';
  if(e.limite||(e.status===403||e.status===429)&&(e.status===429||BCBR.cota?.rest===0||/rate.?limit|limite de uso|abuse|ocupado/i.test(e.resp||e.message||''))){
    if(e.ate){const d=new Date(e.ate);return 'Limite do GitHub, tenta às '+String(d.getHours()).padStart(2,'0')+':'+String(d.getMinutes()).padStart(2,'0')+'.'}
    return 'Limite do GitHub; tenta de novo em alguns minutos.';
  }
  if(e.chave||e.status===401||e.status===403)return 'Chave do GitHub inválida ou vencida → Config › Sincronização';
  const motivo=e.name==='SyntaxError'?'JSON inválido':e.name==='URIError'||e.name==='InvalidCharacterError'?'codificação inválida':e.status?'HTTP '+e.status:String(e.message||'resposta inválida').slice(0,100);
  return 'Não consegui ler os dados do GitHub ('+motivo+'); mostrando a última cópia do aparelho.';
}
function smConverte(v){   // semana/atual.json (v1) -> plano v2
  const dias={};(v.dias||[]).forEach(x=>{dias[x.id]={agenda:x.agenda||''}});
  return {v:2,regras:v.regras||'',subtitulo:v.subtitulo||'',dias,tarefas:v.tarefas||[],notas:v.notas||[]};
}
// 1.40: GET condicional (If-None-Match com o ETag da última leitura): 304 não gasta a cota do GitHub e não muda nada. Uma busca por vez.
async function smPuxar(){
  if(typeof RadioFila!=='undefined'&&RadioFila.pronto)await RadioFila.pronto().catch(()=>{});
  if((typeof BCBR!=='undefined'&&BCBR?.pausaAte||0)>Date.now()){if(BCBR.limiteMsg)SM.erro=BCBR.limiteMsg;return}
  if(typeof BCBR!=='undefined'&&BCBR?.chaveErro&&BCBR.chaveErroToken===(()=>{try{return BCBR?.credId?.()||localStorage.getItem('bcbr_gh_token')||''}catch(e){return ''}})()){SM.erro='Credencial inválida ou vencida → Config › Sincronização';return}
  if(SM.puxando&&Date.now()-SM.puxando<30000)return;SM.puxando=Date.now();   // (busca travada há mais de 30 s não bloqueia a próxima)
  try{await smPuxar1()}finally{SM.puxando=0;smEnviaSujo()}
}
async function smPuxar1(){
  if((typeof BCBR!=='undefined'&&BCBR?.pausaAte||0)>Date.now())return;
  if(typeof BCBR!=='undefined'&&BCBR?.chaveErro&&BCBR.chaveErroToken===(()=>{try{return BCBR?.credId?.()||localStorage.getItem('bcbr_gh_token')||''}catch(e){return ''}})())return;
  smAgendaPuxar();
  if(typeof SyncNotas!=='undefined'){await SyncNotas.receberLegado();await SyncNotas.enviar();await SyncNotas.listarPaginas();if(typeof ntSincroniza==='function')await ntSincroniza()}
  try{
    const g=SM.gravs||0;   // contador de gravações: resposta velha (a gravação começou/terminou durante a busca) é descartada; a próxima busca traz a nova
    const f=await smLerArquivo(SM_ARQ,{etag:SM.d&&SM.sha?SM.etag||'':undefined});
    SM.ok=true;SM.erro='';
    if(f.naoMudou||g!==(SM.gravs||0)){if(g===(SM.gravs||0)&&typeof rdGancho==='function'&&SM.base)rdGancho('leitura',SM.base);return}
    SM.avisoTamanho=f.size>800000?'Dados grandes ('+(f.size/1000000).toFixed(2)+' MB): páginas importadas pesadas deixam a sincronização lenta.':'';
    if(f.sha!==SM.sha){
      if(typeof ntAntes==='function')ntAntes();   // o que está sendo digitado entra na fila ANTES de o plano do GitHub chegar
      const migrado=typeof SyncNotas!=='undefined'?await SyncNotas.integrarPlano(JSON.parse(smDec(f.content)),f.sha):{d:JSON.parse(smDec(f.content)),sha:f.sha};
      const remoto=migrado.d,texto=JSON.stringify(remoto);f.sha=migrado.sha;
      if(typeof rdGancho==='function')rdGancho('leitura',remoto);
      SM.d=SM.sujo?smFundePlano(remoto):remoto;SM.base=texto;if(SM.sujo)smSujo(true);
      SM.sha=f.sha;smGuardaCache();smAuto();smRender();smNativoTarefas()}
    SM.etag=f.etag;
    if(typeof rdGancho==='function'&&SM.base)rdGancho('leitura',SM.base);
  }catch(e){
    console.warn('Leitura do plano no GitHub',e);
    SM.ok=true;
    if(e.status===404){
      try{const f=await BCBR.api(`/repos/${BCBR.REPO}/contents/${SM_VELHO}`);SM.d=smConverte(JSON.parse(smDec(f.content)))}catch(e2){SM.d={v:2,dias:{},tarefas:[],notas:[]}}
      SM.sha=null;smMudar(()=>{},'calendário do mês (primeira vez)');
    }else SM.erro=smErroLeitura(e);
    if(typeof rdGancho==='function')rdGancho('erro',e);
    smRender();
  }
}
function smRender(){
  // 1.53: Notas já montada não é redesenhada por mudança do plano (outro aparelho, lembretes): só a lateral se atualiza; o texto não pisca nem a página pula
  if(tela==='notas'&&typeof NT!=='undefined'&&NT.ed&&NT.el?.isConnected&&typeof ntLateralPinta==='function'){ntLateralPinta();return}
  if(['semana','tarefas','notas','hoje'].includes(tela)&&!(tela==='notas'&&document.activeElement?.closest?.('.nt')))render()}
// toda mudança é uma função idempotente: aplica na hora e de novo na gravação (se outro aparelho mudou o arquivo, relê e reaplica)
// 1.40: mudanças que chegam enquanto outra grava (ou no mesmo instante) vão juntas num único commit (SM.lote), sem rajada.
function smMudar(fn,msg,aoSalvar){
  if(SM.ed)smRascEdSalva(SM.ed.id);
  if(!SM.d)return Promise.resolve(false);
  const diario=typeof rdGancho==='function'?rdGancho('antes',SM.d):null;
  const eraSujo=!!SM.sujo;
  if(!SM.sujo&&!SM.base)SM.base=JSON.stringify(SM.d);
  fn(SM.d);
  if(msg&&msg!=='alterações feitas sem conexão'){
    SM.pendMsgs=SM.pendMsgs||[];
    if(!SM.pendMsgs.includes(msg))SM.pendMsgs.push(msg);
    if(SM.pendMsgs.length>10)SM.pendMsgs=SM.pendMsgs.slice(-10);
  }
  SM.pendRev=Date.now()+Math.random();
  SM.sujo=true;
  if(!SM.sujoDesde)SM.sujoDesde=Date.now();
  try{if(localStorage.getItem('sm_sujo')===null)localStorage.setItem('sm_sujo',String(SM.sujoDesde));if(SM.base)localStorage.setItem('sm_base2',SM.base);if(SM.pendMsgs?.length)localStorage.setItem('sm_pend_msgs',JSON.stringify(SM.pendMsgs.slice(-10)))}catch(e){}
  if(typeof RadioFila!=='undefined'){
    RadioFila.gravaItem({id:'semana:plano',tipo:'semana',titulo:'Semana / Tarefas',detalhe:(SM.pendMsgs||[]).join(', ')||msg||'Alterações no plano',rev:SM.pendRev,payload:{d:SM.d,base:SM.base,sujoDesde:SM.sujoDesde,msgs:SM.pendMsgs||[]}});
  }
  if(typeof rdGancho==='function'){rdGancho('edicao',diario,SM.d);rdGancho('inicio')}
  smGuardaCache();smRender();smNativoTarefas();
  const item={fn,aoSalvar,msg,feito:false,ok:false,rev:SM.pendRev};SM.lote.push(item);
  const tarefa=async()=>{
    if(item.feito)return item.ok;   // já saiu junto com a gravação anterior
    const grupo=SM.lote.splice(0),fim=ok=>{grupo.forEach(g=>{g.feito=true;g.ok=ok});if(typeof rdGancho==='function')rdGancho('fim',grupo.length);return ok};
    const revLote=grupo.reduce((m,g)=>g.rev||m,SM.pendRev);
    let teveConflito=false;
    for(let t=0;t<6;t++){
      try{
        grupo.forEach(g=>g.fn(SM.d));
        if(typeof SyncNotas!=='undefined'){const m=await SyncNotas.integrarPlano(SM.d,SM.sha);SM.d=m.d;SM.sha=m.sha}
        const texto=JSON.stringify(SM.d),body={message:'semana: '+(grupo.length>1?grupo.length+' alterações':msg||'atualização'),content:BCBR.b64(texto),branch:'main'};if(SM.sha)body.sha=SM.sha;
        const salvo=grupo.some(g=>g.aoSalvar)?JSON.parse(smDec(body.content)):null;
        SM.gravs=(SM.gravs||0)+1;
        const enviadas=typeof rdGancho==='function'?rdGancho('envio',texto):null;
        const r=await BCBR.api(`/repos/${BCBR.REPO}/contents/${SM_ARQ}`,{method:'PUT',body:JSON.stringify(body)});
        if(!r?.content?.sha)throw new Error('GitHub não confirmou sha');
        if(typeof rdGancho==='function')rdGancho('confirmou',enviadas,texto);
        grupo.forEach(g=>g.aoSalvar&&g.aoSalvar(salvo));
        SM.gravs++;SM.sha=r.content.sha;SM.erro='';SM.base=texto;
        if(!SM.lote.length&&SM.pendRev===revLote)smSujo(false);
        smGuardaCache();smNativoTarefas();
        if(teveConflito&&typeof RadioFila!=='undefined')RadioFila.marcaConflitoResolvido('Semana / Tarefas');
        if(typeof ntSincroniza==='function')ntSincroniza();
        return fim(true);
      }catch(e){
        if(e.status===409||e.status===422){teveConflito=true;try{const f=await smLerArquivo();if(typeof ntAntes==='function')ntAntes();const texto2=smDec(f.content),remoto=JSON.parse(texto2);if(typeof rdGancho==='function')rdGancho('leitura',remoto);SM.d=(eraSujo||SM.falhou)?smFundePlano(remoto):remoto;SM.base=texto2;SM.sha=f.sha;}catch(e2){if(typeof rdGancho==='function')rdGancho('erro',e2)}continue}
        if(typeof rdGancho==='function')rdGancho('erro',e);
        SM.falhou=true;
        SM.erro=typeof RadioFila!=='undefined'?RadioFila.descreveErro(e):('Não salvou no GitHub ('+e.message+'). A mudança fica neste aparelho.');
        smSujo(true);if(typeof RadioFila!=='undefined')RadioFila.aoFalhar(e);
        smRender();return fim(false);
      }
    }
    SM.falhou=true;
    SM.erro='Não salvou após conflitos no GitHub. Tente novamente.';smSujo(true);smRender();return fim(false);
  };
  SM.fila=SM.fila.then(tarefa);return SM.fila;
}

// ---------- tipo do dia, meta e questões ----------
const smDia=iso=>(SM.d&&SM.d.dias&&SM.d.dias[iso])||{};
function smTipo(iso){
  const x=smDia(iso);if(x.tipo)return x.tipo;
  if(smNoite(iso)==='BR')return'estudo';   // plantão BR: estudo, até em fim de semana/feriado
  const w=smDt(iso).getDay();return w===0||w===6||smFeriado(iso)?'descanso':'estudo';   // HSI em dia útil = estudo normal
}
const smProvaIso=()=>DATA_PROVA;
const smRetaIni=()=>{const p=smProvaIso();return p?smMais(p,-(+(PARAM.revisao_final_dias??14))):null};
// dias de estudo de hoje (se hoje for de estudo) até a véspera da reta final — usado pela meta (banco.js › metaDia)
function smDiasEstudoRestantes(){
  const fim=smRetaIni();if(!fim)return null;let n=0;
  for(let x=smHoje();x<fim&&n<400;x=smMais(x,1))if(smTipo(x)==='estudo')n++;
  return n;
}
function smMetaDe(iso){
  if(smTipo(iso)!=='estudo')return 0;
  const hj=smHoje(),r=smRetaIni(),p=smProvaIso();
  if(p&&iso>=p)return 0;
  if(!p)return cfg.diario;
  // Ritmo atual do banco, sem usar a meta gravada nem a lista de revisão congelada.
  // Reserva a reta final; quando ela começa, distribui o restante até a prova.
  const fim=r&&hj<r?r:p;let dias=0;
  for(let x=hj;x<fim;x=smMais(x,1))if(smTipo(x)==='estudo')dias++;
  return Math.ceil(_restantesFM()/Math.max(1,dias));
}
function smQ(dia){let n=0,ok=0;log.forEach(l=>{if(dKey(l.t)===dia){n++;if(l.ok)ok++}});return{n,ok}}
const smMeta=t=>{if((t.area||'estudo')!=='estudo'||t.dia==='sem')return 0;const s=String(t.texto),m=s.match(/(\d+)\s*quest/i);return m?+m[1]:/quest/i.test(s)&&t.dia!=='proxima'?smMetaDe(t.dia):0};
// Atrasadas só mudam de data pela ação explícita da faixa.
function smRolaAplica(d,hj){let n=0;const hoje=new Set(d.tarefas.filter(t=>t.dia===hj&&t.grupo).map(t=>t.grupo)),sai=new Set();
  d.tarefas.forEach(t=>{if(!dataTarefaValida(t.dia)||t.dia>=hj||t.feito)return;n++;
    if(t.grupo&&hoje.has(t.grupo)){sai.add(t.id);return}if(t.grupo)hoje.add(t.grupo);t.dia=hj;t.ordem=200+n});
  if(sai.size)d.tarefas=d.tarefas.filter(t=>!sai.has(t.id));return n}
function smRola(){if(!SM.d)return;const hj=smHoje(),n=smRolaAplica(JSON.parse(JSON.stringify(SM.d)),hj);if(!n)return;
  smMudar(d=>smRolaAplica(d,hj),'pendentes passaram para hoje');toast(n===1?'1 tarefa pendente passou para hoje':n+' tarefas pendentes passaram para hoje')}
function smAuto(){   // marca sozinho "N questões" quando o banco chega à meta do dia
  if(!SM.d)return;const hj=smHoje(),marcar=[];
  SM.d.tarefas.forEach(t=>{const m=smMeta(t);if(!m||t.feito||t.dia>hj||SM.auto.has(t.id))return;if(smQ(t.dia).n>=m){SM.auto.add(t.id);marcar.push(t.id)}});
  const feitoEm=new Date().toISOString();
  if(marcar.length)smMudar(d=>marcar.forEach(id=>{d.tarefas=concluirTarefa(d.tarefas,id,feitoEm,hj);const t=d.tarefas.find(t=>t.id===id);if(t)t.auto=true}),'questões do dia (automático)');
}
function smCor(iso){
  const hj=smHoje();if(iso>hj||smTipo(iso)!=='estudo')return'';
  const m=smMetaDe(iso),n=smQ(iso).n;if(!m)return'';
  if(n>=m)return'c3';if(iso===hj)return'';
  return n===0?'c0':n<m*.6?'c1':'c2';
}
function smRitmo(){   // últimos 5 dias de estudo antes de hoje
  let x=smMais(smHoje(),-1),k=0,f=0,m=0;
  for(let i=0;i<40&&k<5;i++,x=smMais(x,-1))if(smTipo(x)==='estudo'){k++;f+=smQ(x).n;m+=smMetaDe(x)}
  return m?Math.round(f/m*100):null;
}
function smFracos(){   // últimos 14 dias, temas com 3+ respostas e menos de 70% de acerto
  const ini=Date.now()-14*DAY,M={};
  log.forEach(l=>{if(l.t<ini)return;const q=QID[l.q];if(!q||!q._x)return;(q._x.t||[]).forEach(t=>{const x=M[t]??={t,n:0,ok:0};x.n++;if(l.ok)x.ok++})});
  return Object.values(M).filter(x=>x.n>=3&&x.ok/x.n<0.7).sort((a,b)=>a.ok/a.n-b.ok/b.n||b.n-a.n).slice(0,6);
}
function smTreinar(i){const x=SM.fr[i];if(x)iniciar(questoesTema(x.t),'estudo')}
const smAgCurta=a=>/sobreaviso|hsi/i.test(a||'')?'S':/plant|ecomax 7|ecomax.*18/i.test(a||'')?'P':'';

// ---------- tipos e subtemas (Estudo, Ferramenta, Tarefas + os que o Artur criar pela tela) ----------
const SM_TIPOS0=[{id:'ferramenta',nome:'Ferramenta'},{id:'tarefas',nome:'Tarefa',subs:['Casamento']},{id:'estudo',nome:'Estudo'}];
const smTipos=()=>[...(SM.d&&Array.isArray(SM.d.tipos)&&SM.d.tipos.length?SM.d.tipos:SM_TIPOS0)].map(t=>t.id==='tarefas'?{...t,nome:'Tarefa'}:t).sort((a,b)=>{const ordem=['ferramenta','tarefas','estudo'];return (ordem.includes(a.id)?ordem.indexOf(a.id):3)-(ordem.includes(b.id)?ordem.indexOf(b.id):3)});
const smTipoDe=id=>smTipos().find(x=>x.id===id)||SM_TIPOS0.find(x=>x.id===id)||{id,nome:id?id[0].toUpperCase()+id.slice(1):'Estudo'};
const smTipoIco=id=>({estudo:'📚',ferramenta:'🛠️',tarefas:'✅'})[id]||'📌';
const smSlug=n=>String(n).normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().replace(/[^a-z0-9]+/g,'-').replace(/^-|-$/g,'')||'tipo';
function smTiposGarante(d){if(!Array.isArray(d.tipos)||!d.tipos.length)d.tipos=JSON.parse(JSON.stringify(SM_TIPOS0));return d.tipos}
function smTipoNovo(nome){   // cria o tipo (se não existir) e devolve o id
  nome=String(nome||'').trim();if(!nome)return null;const ex=smTipos().find(x=>x.nome.toLowerCase()===nome.toLowerCase()),id=ex?ex.id:smSlug(nome);
  if(!ex)smMudar(d=>{const l=smTiposGarante(d);if(!l.some(x=>x.id===id))l.push({id,nome})},'novo tipo');return id;
}
function smSubNovo(tipo,nome){
  nome=String(nome||'').trim();if(!nome)return;
  smMudar(d=>{const t=smTiposGarante(d).find(x=>x.id===tipo);if(!t)return;t.subs=t.subs||[];if(!t.subs.some(x=>x.toLowerCase()===nome.toLowerCase()))t.subs.push(nome)},'novo subtema');
}
// <option> de todos os tipos (e "Tipo › subtema"); valor "tipo" ou "tipo|subtema"
function smOpcoes(sel){return smTipos().map(t=>`<option value="${esc(t.id)}" ${sel===t.id?'selected':''}>${esc(t.nome)}</option>`+(t.subs||[]).map(s=>`<option value="${esc(t.id+'|'+s)}" ${sel===t.id+'|'+s?'selected':''}>${esc(t.nome)} › ${esc(s)}</option>`).join('')).join('')}
const smParseTS=v=>{const i=String(v||'estudo').indexOf('|');return i<0?{area:v||'estudo',sub:''}:{area:v.slice(0,i),sub:v.slice(i+1)}};
// agrupa por tipo (na ordem dos tipos) e subtema; tipos/subtemas antigos que sumiram da lista ainda aparecem
function smAgrupa(its){
  const ord=smTipos().map(t=>t.id);its.forEach(t=>{const a=t.area||'estudo';if(!ord.includes(a))ord.push(a)});const out=[];
  ord.forEach(a=>{const l=its.filter(t=>(t.area||'estudo')===a);if(!l.length)return;const subs=smTipoDe(a).subs||[];
    const ks=['',...subs];l.forEach(t=>{if(t.sub&&!ks.includes(t.sub))ks.push(t.sub)});
    ks.forEach(k=>{const m=ordenarTarefas(l.filter(t=>(t.sub||'')===k));if(m.length)out.push({a,sub:k,l:m})})});
  return out;
}

// ---------- ações ----------
const smTar=id=>SM.d&&SM.d.tarefas.find(t=>t.id===id);
const smGrupo=t=>t.grupo?SM.d.tarefas.filter(x=>x.grupo===t.grupo):[t];
const smItensDe=dia=>ordenarTarefas(SM.d.tarefas.filter(t=>t.dia===dia));
function smSel(iso){SM.diaEditor=iso;SM.ed=null;render()}
const smDiaAtual=()=>SM.sel||smHoje();
function smDiaClique(iso){
  SM.sel=iso;SM.ed=null;document.querySelector('.sm-ed')?.remove();
  // Preserva os botões do calendário entre os dois cliques do dblclick.
  document.querySelectorAll('.sm-cel.sel,.sm-li.sel').forEach(el=>el.classList.remove('sel'));
  document.querySelectorAll(`[data-drop="${iso}"].sm-cel,[data-drop="${iso}"].sm-li`).forEach(el=>el.classList.add('sel'));
  const atual=document.querySelector('.sm-hoje1'),html=tela==='tarefas'?smHojeGrande():'';
  if(atual){if(html)atual.outerHTML=html;else atual.remove()}else if(html)document.querySelector('.sm-cal')?.insertAdjacentHTML('afterend',html);
  SMK.on=true;SMK.i=-1;SMK.id=null;SMK.cel='hoje';smkPinta();
  if(tela==='semana'){
    SM.diaEditor=iso;
    const painel=document.querySelector('.sm > .sm-pan'),html=smPainelDia(iso);
    if(painel)painel.outerHTML=html;else document.querySelector('.sm-cal')?.insertAdjacentHTML('afterend',html);
  }
}
function smSem(seg){SM.sem=SM.sem===seg?null:seg;SM.semAdd=null;SM.conf=null;render()}
function smMesVai(k){const[y,m]=(SM.mes||smHoje().slice(0,7)).split('-').map(Number),x=new Date(y,m-1+k,1,12);SM.mes=dKey(+x).slice(0,7);render()}
// O prazo usa feitoEm, inclusive para itens concluídos automaticamente ou em outro aparelho.
const SM_FEITAS={};
try{Object.assign(SM_FEITAS,JSON.parse(localStorage.getItem('sm_feitas')||'{}'))}catch(e){}
let smFeitasTimer,smFeitasPrazo=Infinity;
const smFeitaHoje=t=>!!t.feito&&!!t.feitoEm&&dKey(+new Date(t.feitoEm))===smHoje();
function smVisiveis(dia){
  const its=smItensDe(dia),agora=Date.now();
  const prazos=its.filter(t=>t.feito).map(t=>+new Date(t.feitoEm)+5000-agora).filter(n=>n>0);
  const prazo=agora+Math.min(...prazos)+20;
  if(prazo<smFeitasPrazo){clearTimeout(smFeitasTimer);smFeitasPrazo=prazo;smFeitasTimer=setTimeout(()=>{smFeitasTimer=null;smFeitasPrazo=Infinity;smRender()},prazo-agora)}
  return its.filter(t=>!t.feito||+new Date(t.feitoEm)+5000>agora||(SM_FEITAS[dia]&&smFeitaHoje(t)));
}
function smFeitasBotao(dia){const n=smItensDe(dia).filter(smFeitaHoje).length;return `<button class="sm-tagb" aria-label="Mostrar ou esconder concluídas hoje" aria-pressed="${!!SM_FEITAS[dia]}" onclick="smFeitasAlterna('${dia}')">✓ ${n}</button>`}
function smFeitasAlterna(dia){SM_FEITAS[dia]=!SM_FEITAS[dia];try{localStorage.setItem('sm_feitas',JSON.stringify(SM_FEITAS))}catch(e){}render()}
function smCheck(id,v,forcar=false){
  const original=smTar(id);if(!original)return Promise.resolve(false);if(!!original.feito===v&&!forcar)return Promise.resolve(true);
  const antes={feito:original.feito,feitoEm:original.feitoEm,auto:original.auto},feitoEm=v?new Date().toISOString():null,hj=smHoje();
  let documento;const novas=new Set();
  const salvo=smMudar(d=>{if(v){
    if(documento!==d){documento=d;novas.clear()}
    const ids=new Set(d.tarefas.map(t=>t.id));d.tarefas=concluirTarefa(d.tarefas,id,feitoEm,hj);
    d.tarefas.forEach(t=>{if(!ids.has(t.id))novas.add(t.id)});
  }else{const t=d.tarefas.find(x=>x.id===id);if(t){t.feito=false;t.feitoEm=null;delete t.auto}}},v?'feito':'desmarcado');
  if(!v)SM.auto.add(id);
  if(v)smDesfazToast('Concluída ·',()=>{SM.auto.add(id);smMudar(d=>{
    const t=d.tarefas.find(x=>x.id===id);if(t&&t.feitoEm===feitoEm){Object.assign(t,antes);d.tarefas=d.tarefas.filter(x=>!novas.has(x.id))}
  },'desfez conclusão')});
  return salvo;
}
function smUrgente(id){const t=smTar(id);if(!t)return;const urg=!t.urg;smMudar(d=>{const x=d.tarefas.find(y=>y.id===id);if(x){if(urg)x.urg=true;else delete x.urg}},'urgência do item')}
function smEdita(id){
  if(SM.ed&&SM.ed.id===id){smEdFecha();return}
  const t=smTar(id);if(!t)return;SM.ed={id,esc:'todos',dias:new Set(smGrupo(t).map(x=>x.dia).filter(x=>x!=='proxima'&&x!=='sem')),conf:false};render();
  const i=document.getElementById('sm_ed_txt');if(i)i.focus();
}
function smChip(set,id,dias){if(id==='*'){if(dias.every(x=>set.has(x)))dias.forEach(x=>set.delete(x));else dias.forEach(x=>set.add(x))}else set.has(id)?set.delete(id):set.add(id);render()}
function smEdChip(id){const t=SM.ed&&smTar(SM.ed.id);t&&smChip(SM.ed.dias,id,smSemana(t.dia==='proxima'||t.dia==='sem'?smHoje():t.dia))}
function smEdEsc(v){if(SM.ed){SM.ed.esc=v;render()}}
function smEdConf(v){if(SM.ed){SM.ed.conf=v;render()}}
function smSalvar(id,textoDireto){
  if(id){const texto=String(textoDireto||'').trim(),t=smTar(id);if(t&&texto&&texto!==t.texto)smMudar(d=>{const x=d.tarefas.find(y=>y.id===id);if(x)x.texto=texto},'editou texto');return}
  const t=smTar(SM.ed&&SM.ed.id);if(!t)return;
  const campo=document.getElementById('sm_ed_txt'),texto=campo.innerText.trim(),textoHtml=smSanitiza(campo.innerHTML),{area,sub}=smParseTS(document.getElementById('sm_ed_area').value);if(!texto)return;
  const extras=smExtrasLer();
  if(extras.repetir?.tipo==='semanal'&&!extras.repetir.dias.length){toast('Escolha pelo menos um dia para repetir.');return}
  const dtEl=document.getElementById('sm_ed_det'),det=dtEl?dtEl.innerText.trim():(t.det||''),detHtml=dtEl?smSanitiza(dtEl.innerHTML).trim():t.detHtml;const dEl=document.getElementById('sm_ed_dia'),nd=dEl?(dEl.value||(/^\d{4}-/.test(t.dia)?'sem':t.dia)):t.dia,mudouDia=!!dEl&&nd!==t.dia;
  const g=smGrupo(t),ligado=g.length>1;
  const aplica=(x,sd)=>{const diaMes=x.repetir?.tipo==='mensal'?x.repetir.diaMes:null;Object.assign(x,extras);x.texto=texto;x.textoHtml=textoHtml;x.area=area;if(det)x.det=det;else delete x.det;if(detHtml)x.detHtml=detHtml;else delete x.detHtml;if(sub)x.sub=sub;else delete x.sub;if(sd){x.dia=nd;delete x.grupo;x.ordem=100+SM.d.tarefas.filter(y=>y.dia===nd).length}if(!dataTarefaValida(x.dia))x.hora=null;if(x.repetir?.tipo==='mensal'&&dataTarefaValida(x.dia))x.repetir={...x.repetir,diaMes:!sd&&diaMes?diaMes:+x.dia.slice(8)}};
  if((ligado&&SM.ed.esc==='este')||t.dia==='sem'||(!ligado&&mudouDia)){const id=t.id,sd=mudouDia;smRascEdLimpa();SM.ed=null;smMudar(d=>{const x=d.tarefas.find(y=>y.id===id);if(x)aplica(x,sd)},'editou item');return}
  const semana=new Set(smSemana(t.dia==='proxima'?smHoje():t.dia)),dias=[...SM.ed.dias].filter(x=>semana.has(x));
  if(!dias.length&&t.dia!=='proxima'&&g.every(x=>semana.has(x.dia))){toast('Escolha pelo menos um dia (ou use Excluir).');return}
  const gid=t.grupo||(dias.length>1?'g'+smId():null),tem=new Set(g.map(x=>x.dia)),ids=g.map(x=>x.id);
  const fora=g.filter(x=>semana.has(x.dia)&&!SM.ed.dias.has(x.dia)).map(x=>x.id);   // só mexe nos dias desta semana
  const novos=dias.filter(dia=>!tem.has(dia)).map(dia=>({...t,...(t.subtarefas?{subtarefas:t.subtarefas.map(s=>({...s}))}:{}),id:smId(),dia,texto,textoHtml,area,...(sub?{sub}:{}),...(det?{det}:{}),feito:false,ordem:100+smItensDe(dia).length,...(gid?{grupo:gid}:{})}));
  novos.forEach(n=>aplica(n,false));
  smRascEdLimpa();SM.ed=null;
  smMudar(d=>{d.tarefas=d.tarefas.filter(x=>!fora.includes(x.id));d.tarefas.forEach(x=>{if(ids.includes(x.id)){aplica(x,false);if(gid)x.grupo=gid}});
    novos.forEach(n=>{if(!d.tarefas.some(x=>x.id===n.id))d.tarefas.push({...n})})},'editou item');
}
function smExcluir(){
  const t=smTar(SM.ed&&SM.ed.id);if(!t)return;const ids=(SM.ed.conf==='todos'?smGrupo(t):[t]).map(x=>x.id);smRascEdLimpa();SM.ed=null;
  smMudar(d=>{d.tarefas=d.tarefas.filter(x=>!ids.includes(x.id))},'excluiu item');
}
function smProxEstudo(base){let x=smMais(base,1);for(let i=0;i<60;i++,x=smMais(x,1))if(smTipo(x)==='estudo')return x;return'proxima'}
function smAdiar(id){   // passa para o próximo dia de estudo (pula descanso e sobreaviso)
  const t=smTar(id);if(!t)return;const base=t.dia==='proxima'||t.dia==='sem'||t.dia<smHoje()?smMais(smHoje(),-1):t.dia,alvo=smProxEstudo(base);smRascEdLimpa();SM.ed=null;
  smMudar(d=>{const x=d.tarefas.find(y=>y.id===id);if(!x||x.dia===alvo)return;
    if(x.grupo&&d.tarefas.some(y=>y.id!==id&&y.grupo===x.grupo&&y.dia===alvo)){d.tarefas=d.tarefas.filter(y=>y.id!==id);return}
    x.dia=alvo;x.feito=false;x.adiado=(x.adiado||0)+1;x.ordem=200+d.tarefas.filter(y=>y.dia===alvo).length},'adiou item');
  toast(alvo==='proxima'?'Ficou sem dia':'Passou para '+smRotL(alvo));
}
function smNovos(dias,texto,area,sub,det){const gid=dias.length>1?'g'+smId():null;det=String(det||'').trim();return dias.map(x=>({id:smId(),dia:x,texto,area,...(sub?{sub}:{}),...(det?{det}:{}),feito:false,ordem:100+smItensDe(x).length,...(gid?{grupo:gid}:{})}))}
function smPoe(novos,msg){smMudar(d=>novos.forEach(n=>{if(!d.tarefas.some(x=>x.id===n.id))d.tarefas.push({...n})}),msg)}
function smAddDias(dia){if(SM.add[dia])delete SM.add[dia];else SM.add[dia]=new Set([dia]);render()}
function smAddChip(dia,id){SM.add[dia]&&smChip(SM.add[dia],id,smSemana(dia))}
function smAdd(dia){
  const inp=document.getElementById('sm_add_'+dia),v=(inp&&inp.value||'').trim();if(!v)return;
  const ts=smParseTS(document.getElementById('sm_area_'+dia).value),alvo=SM.add[dia]&&SM.add[dia].size?[...SM.add[dia]]:[dia];
  const dt=document.getElementById('sm_det_'+dia),det=dt?dt.value:'';delete SM.add[dia];delete SM.dr['sm_add_'+dia];delete SM.dr['sm_det_'+dia];if(SM.addDet)delete SM.addDet[dia];smCriaDeTexto(v,{dias:alvo,area:ts.area+(ts.sub?'|'+ts.sub:''),det});
}
function smAgenda(iso,v){v=String(v||'').trim();smMudar(d=>{d.dias[iso]=d.dias[iso]||{};d.dias[iso].agenda=v},'agenda do dia')}
function smTipoMuda(iso,v){smMudar(d=>{d.dias[iso]=d.dias[iso]||{};if(v==='auto')delete d.dias[iso].tipo;else d.dias[iso].tipo=v;delete d.dias[iso].meta},'tipo do dia')}
// semana inteira
function smSemAdd(seg){SM.semAdd=SM.semAdd?null:new Set(smSemana(seg).filter(x=>x>=smHoje()&&smTipo(x)==='estudo'));render()}
function smSemChip(seg,id){SM.semAdd&&smChip(SM.semAdd,id,smSemana(seg))}
function smSemPor(seg){
  const i=document.getElementById('sm_sem_txt'),v=(i&&i.value||'').trim();if(!v||!SM.semAdd||!SM.semAdd.size){toast('Escreva o item e escolha os dias.');return}
  const ts=smParseTS(document.getElementById('sm_sem_area').value),dias=[...SM.semAdd].sort();SM.semAdd=null;delete SM.dr.sm_sem_txt;smPoe(smNovos(dias,v,ts.area,ts.sub),'item na semana');
}
function smSemCopia(seg){
  const its=smSemana(seg).flatMap(smItensDe);if(!its.length){toast('Semana sem itens.');return}
  const mapa={},novos=its.map(t=>{const g=t.grupo?(mapa[t.grupo]??='g'+smId()):null;return{id:smId(),dia:smMais(t.dia,7),texto:t.texto,area:t.area||'estudo',...(t.urg?{urg:true}:{}),...(t.sub?{sub:t.sub}:{}),...(t.det?{det:t.det}:{}),feito:false,ordem:t.ordem??0,...(g?{grupo:g}:{})}});
  smPoe(novos,'copiou a semana');toast(`${novos.length} itens copiados para a semana de ${smRotL(smMais(seg,7))}`);
}
function smSemLimpa(seg){
  const ds=new Set(smSemana(seg)),n=SM.d.tarefas.filter(t=>ds.has(t.dia)&&!t.feito).length;SM.conf=null;
  smMudar(d=>{d.tarefas=d.tarefas.filter(t=>!(ds.has(t.dia)&&!t.feito))},'limpou a semana');toast(n+' itens não feitos apagados');
}
// mês inteiro
function smMesDias(rep,ate,esc){
  const hj=smHoje(),[y,m]=(SM.mes||hj.slice(0,7)).split('-').map(Number),ini=dKey(+new Date(y,m-1,1,12));
  let fim=ate==='prova'&&smProvaIso()?smMais(smProvaIso(),-1):dKey(+new Date(y,m,0,12));const out=[];
  for(let x=ini>hj?ini:hj;x<=fim&&out.length<120;x=smMais(x,1)){
    const w=smDt(x).getDay(),t=smTipo(x);
    if(rep==='estudo'?t==='estudo':rep==='uteis'?w>0&&w<6:rep==='sqs'?[1,3,5].includes(w):rep==='todos'?true:esc&&esc.has(x))out.push(x);
  }
  return out;
}
function smMesPor(){
  const v=(document.getElementById('sm_mes_txt').value||'').trim(),ts=smParseTS(document.getElementById('sm_mes_area').value),rep=document.getElementById('sm_mes_rep').value,ate=document.getElementById('sm_mes_ate').value;
  if(!v){toast('Escreva o item.');return}
  const dias=smMesDias(rep,ate,SM.mesEsc);if(!dias.length){toast('Nenhum dia nesse período.');return}
  delete SM.dr.sm_mes_txt;smPoe(smNovos(dias,v,ts.area,ts.sub),'item no mês');toast(`Item posto em ${dias.length} dias`);
}
function smMesRep(v){SM.mesRep=v;if(v==='escolher'&&!SM.mesEsc)SM.mesEsc=new Set();render()}
function smMesChip(x){SM.mesEsc.has(x)?SM.mesEsc.delete(x):SM.mesEsc.add(x);render()}
function smMesLimpa(){
  const hj=smHoje(),mes=SM.mes||hj.slice(0,7),n=SM.d.tarefas.filter(t=>t.dia.startsWith(mes)&&t.dia>=hj&&!t.feito).length;SM.conf=null;
  smMudar(d=>{d.tarefas=d.tarefas.filter(t=>!(t.dia.startsWith(mes)&&t.dia>=hj&&!t.feito))},'limpou o mês');toast(n+' itens não feitos apagados (de hoje em diante)');
}
function smNota(){
  const i=document.getElementById('sm_nota'),v=(i&&i.value||'').trim();if(!v)return;
  const n={id:smId(),texto:v,em:new Date().toISOString(),...(document.getElementById('sm_fraco').checked?{fraco:true}:{})};delete SM.dr.sm_nota;
  smMudar(d=>{d.notas=d.notas||[];if(!d.notas.some(x=>x.id===n.id))d.notas.push(n)},'anotação');
}
function smNotaFraco(id){smMudar(d=>{const n=(d.notas||[]).find(x=>x.id===id);if(n){if(n.fraco)delete n.fraco;else n.fraco=true}},'tema fraco')}
function smNotaDel(id){smMudar(d=>{d.notas=(d.notas||[]).filter(x=>x.id!==id)},'apagou anotação')}
function smProva(){cfg.prova=DATA_PROVA;persist('_est');render()}

// ---------- telas ----------
const smVal=(id,pad)=>esc(SM.dr[id]??pad??'');
const smTipoNome={estudo:'Estudo',sobreaviso:'Sobreaviso',descanso:'Descanso'};
function smChips(set,mk,dias){return `<div class="sm-chips">${dias.map(x=>`<button type="button" class="sm-chip ${smTipo(x)!=='estudo'?'fraco':''}" aria-pressed="${set.has(x)}" onclick="${mk(x)}">${smRot(x)}</button>`).join('')}<button type="button" class="sm-chip" aria-pressed="${dias.every(x=>set.has(x))}" onclick="${mk('*')}">Todos</button></div>`}
// rascunho da edição de tarefa (localStorage a cada tecla; some ao salvar/cancelar/excluir)
const SM_RASC_ED='bcbr_rasc_edicao';
const smRascEd=id=>{try{const r=JSON.parse(localStorage.getItem(SM_RASC_ED)||'null');return r&&r.id===id?r:null}catch(e){return null}};
function smRascEdSalva(id){
  const g=k=>document.getElementById(k),a=g('sm_ed_txt');if(!a)return;
  if(typeof rdGancho==='function')rdGancho('rascunho',id);
  try{localStorage.setItem(SM_RASC_ED,JSON.stringify({id,texto:a.innerText,textoHtml:smSanitiza(a.innerHTML),det:g('sm_ed_det')?.innerText,detHtml:g('sm_ed_det')?smSanitiza(g('sm_ed_det').innerHTML):undefined,area:g('sm_ed_area').value,dia:g('sm_ed_dia')?g('sm_ed_dia').value:undefined,...smExtrasLer()}))}catch(e){}
}
const smRascEdLimpa=()=>{try{localStorage.removeItem(SM_RASC_ED)}catch(e){}};
function smEdFecha(){smRascEdLimpa();SM.ed=null;render()}
function smEditor(t){
  const rd=smRascEd(t.id)||{};
  const g=smGrupo(t),lig=g.length>1,todos=!lig||SM.ed.esc==='todos',prox=t.dia==='proxima'||t.dia==='sem',sem=smSemana(prox?smHoje():t.dia),outras=g.filter(x=>!sem.includes(x.dia)).length;
  return `<div class="sm-ed" role="dialog" aria-modal="true" aria-label="Editar tarefa">
   <div class="row sm-ed-topo"><h3>Editar tarefa</h3><select id="sm_ed_area" aria-label="Tipo" onchange="smRascEdSalva('${t.id}')">${smOpcoes(rd.area??(t.sub?(t.area||'estudo')+'|'+t.sub:(t.area||'estudo')))}</select><span style="flex:1"></span>${SM.ed.conf?`<span class="sm-conf">${SM.ed.conf==='todos'?`Excluir dos ${g.length} dias?`:'Excluir este item?'}</span><button class="b s sm-ghost" onclick="smEdConf(false)">Não</button><button class="b s sm-del" onclick="smExcluir()">Excluir</button>`:`<button class="b s sm-danger" onclick="smEdConf('este')">${lig?'Excluir só deste dia':'Excluir'}</button>${lig?`<button class="b s sm-danger" onclick="smEdConf('todos')">De todos</button>`:''}<button class="b s sm-ghost" onclick="smEdFecha()" title="Esc ou clique fora">Cancelar</button><button class="b s" onclick="smSalvar()" title="Ctrl+Enter">Salvar</button>`}</div>
   ${smRichCampo('sm_ed_txt','Texto',rd.texto??t.texto,rd.textoHtml??t.textoHtml,t.id)}
   ${smRichCampo('sm_ed_det','Detalhes',rd.det??t.det??'',rd.det!=null?rd.detHtml:t.detHtml,t.id)}
   ${!lig||SM.ed.esc==='este'?`<div class="row"><span class="sm-lbl">Data</span><input type="date" id="sm_ed_dia" class="sm-date" value="${rd.dia!=null?rd.dia:/^\d{4}-/.test(t.dia)?t.dia:''}" aria-label="Data" onchange="smRascEdSalva('${t.id}');render()"><button type="button" class="sm-tagb" onclick="document.getElementById('sm_ed_dia').value='';smRascEdSalva('${t.id}');render()">sem data</button>${t.dia==='proxima'?'<span class="mut">(hoje: sem dia, semana nova)</span>':''}</div>`:''}
   ${smExtrasHtml(t,rd)}
   ${lig?`<div class="row"><span class="sm-lbl">Aplicar em</span><div class="sm-seg"><button type="button" aria-pressed="${SM.ed.esc==='este'}" onclick="smEdEsc('este')">Só neste dia</button><button type="button" aria-pressed="${SM.ed.esc==='todos'}" onclick="smEdEsc('todos')">Todos os ${g.length} dias</button></div></div>`:''}
   ${todos&&!prox?`<span class="sm-lbl">Dias desta semana${outras?` <span class="mut">(+${outras} em outras semanas, ficam como estão)</span>`:''}</span>${smChips(SM.ed.dias,x=>`smEdChip('${x}')`,sem)}`:''}
   <div class="row"><button class="b s sm-ghost" onclick="smAdiar('${t.id}')">Passar para o próximo dia de estudo</button></div>
  </div>`;
}
// texto/det são texto puro (inclusive tags literais); textoHtml/detHtml guardam só HTML sanitizado.
function smSanitiza(html){
  const tpl=document.createElement('template');tpl.innerHTML=String(html||'');
  const limpa=n=>{if(n.nodeType===3)return esc(n.textContent);if(n.nodeType!==1)return'';
    const tag=n.tagName.toLowerCase();if(['script','style','iframe','object','svg','math','template'].includes(tag))return'';
    const filhos=[...n.childNodes].map(limpa).join('');
    if(['b','strong','u'].includes(tag))return `<${tag}>${filhos}</${tag}>`;
    // execCommand legado pode emitir FONT; a saída sempre usa SPAN só com cor.
    const cor=n.style?.color||(tag==='font'?n.getAttribute('color'):'')||'';
    if((tag==='span'||tag==='font')&&/^(#[\da-f]{3,8}|rgba?\([\d\s.,%]+\)|[a-z]+)$/i.test(cor))return `<span style="color:${cor}">${filhos}</span>`;
    return tag==='br'?'\n':filhos+(['div','p'].includes(tag)?'\n':'');};
  return [...tpl.content.childNodes].map(limpa).join('');
}
const smRichVista=(texto,html)=>html!=null?smSanitiza(html):esc(texto||'');
function smRichCampo(id,nome,texto,html,tid){return `<div class="sm-rich-campo"><span class="sm-lbl">${nome}</span><div class="sm-format" role="toolbar" aria-label="Formatar ${nome}">${[['bold','B','Negrito (Ctrl+B)'],['underline','U','Sublinhado (Ctrl+U)'],['foreColor','●','Cor do tipo (Ctrl+Shift+H)']].map(([cmd,ico,rot])=>`<button type="button" class="sm-tagb" aria-label="${rot}" title="${rot}" onmousedown="event.preventDefault()" onclick="smFormata('${id}','${cmd}')">${ico}</button>`).join('')}</div><div id="${id}" class="sm-rich" contenteditable="true" role="textbox" aria-multiline="true" aria-label="${nome}" onkeydown="smRichTecla(event,this)" onpaste="smRichCola(event)" oninput="smRascEdSalva('${tid}')">${smRichVista(texto,html)}</div></div>`}
function smFormata(id,cmd){
  const el=document.getElementById(id);if(!el)return;const sel=getSelection();
  // Um clique sem seleção aplica só a partir do cursor; nunca formata o campo inteiro.
  if(!sel?.anchorNode||!el.contains(sel.anchorNode)){el.focus();const r=document.createRange();r.selectNodeContents(el);r.collapse(false);sel.removeAllRanges();sel.addRange(r)}
  const area=smParseTS(document.getElementById('sm_ed_area').value).area;
  document.execCommand(cmd,false,cmd==='foreColor'?smCorTexto(area):null);if(SM.ed)smRascEdSalva(SM.ed.id);
}
function smCorTexto(area){
  const fixas={ferramenta:'#a87a12',tarefas:'#368261',estudo:'#5687be'};
  const i=smTipos().filter(t=>!fixas[t.id]).findIndex(t=>t.id===area);
  return fixas[area]||['#af724d','#b26080','#8467bc'][Math.max(0,i)%3];
}
function smRichTecla(e,el){if(e.ctrlKey&&!e.altKey&&(['b','u'].includes(e.key.toLowerCase())||(e.shiftKey&&e.key.toLowerCase()==='h'))){e.preventDefault();e.stopPropagation();smFormata(el.id,e.key.toLowerCase()==='b'?'bold':e.key.toLowerCase()==='u'?'underline':'foreColor')}else if(e.key==='Escape'){e.preventDefault();smEdFecha()}}
function smRichCola(e){e.preventDefault();document.execCommand('insertText',false,e.clipboardData.getData('text/plain'))}
function smTexto(t){return `<span class="sm-texto">${t.textoHtml?smSanitiza(t.textoHtml):esc(tituloTarefa(t.texto))}</span>`}
function smItem(t){
  const g=t.grupo?SM.d.tarefas.filter(x=>x.grupo===t.grupo):[t],m=smMeta(t),q=m&&t.dia!=='proxima'&&t.dia!=='sem'?smQ(t.dia):null;
  const ab=SM.ab.has(t.id),filhos=!!(t.sub||t.det||t.detHtml||t.subtarefas?.length),tg=filhos?`<button type="button" class="sm-tg" onclick="event.stopPropagation();smTg('${t.id}')" ondblclick="event.stopPropagation()" aria-expanded="${!!ab}" aria-label="Expandir ou recolher detalhes">${ab?'▾':'▸'}</button>`:'';
  return `<div class="sm-row ${t.feito?'ok':''}" style="--sm-pastel:${qaCor(t.area||'estudo')};--sm-cor:${smCorTexto(t.area||'estudo')}" data-tid="${t.id}" ondblclick="if(!event.target.closest('button,input,a,label,form')){event.stopPropagation();smEdita('${t.id}')}" ><div class="sm-it"><input type="checkbox" aria-label="Concluir tarefa" ${t.feito?'checked':''} onchange="smCheck('${t.id}',this.checked)">${tg}<span class="sm-tx">${smTexto(t)}${g.length>1?` <span class="sm-tag">${g.filter(x=>x.feito).length}/${g.length} dias</span>`:''}${q&&q.n?` <span class="sm-tag ${q.n>=m?'g':''}">banco ${q.n}/${m}</span>`:''}${t.auto?' <span class="sm-tag g">automático</span>':''}</span></div><span class="sm-arrastar" title="Arrastar tarefa" aria-label="Arrastar tarefa">⠿</span>
   ${smMetadados(t)}${ab&&filhos?`<div class="sm-conteudo">${t.sub?`<div class="sm-subtema">${esc(t.sub)}</div>`:''}${t.det||t.detHtml?`<div class="sm-det">${smRichVista(t.det,t.detHtml)}</div>`:''}${t.subtarefas?.length?smSubHtml(t):''}</div>`:''}${t.anexos?.length?smAnexosHtml(t):''}</div>`;
}
function smGrupos(its){
  const g=smAgrupa(its);if(!g.length)return'';
  return `<div class="sm-gs">${g.map(x=>`<div class="sm-grp sm-${esc(x.a)}" data-drop="${esc(x.l[0].dia)}" data-area="${esc(x.a)}" data-sub="${esc(x.sub)}"><span class="sm-lbl">${esc(smTipoDe(x.a).nome)}</span><div class="sm-itens-tipo">${x.l.map(smItem).join('')}</div></div>`).join('')}</div>`;
}
function smAddDet(dia){SM.addDet=SM.addDet||{};SM.addDet[dia]=!SM.addDet[dia];render();const i=document.getElementById(SM.addDet[dia]?'sm_det_'+dia:'sm_add_'+dia);i&&i.focus()}
function smTg(id){SM.ab.has(id)?SM.ab.delete(id):SM.ab.add(id);try{localStorage.setItem('sm_abertas',JSON.stringify([...SM.ab]))}catch(e){}render()}
function smAddLinha(){return ''} // Adição pelo botão flutuante ou duplo clique no dia.
function smTipoSeg(iso){const x=smDia(iso),t=smTipo(iso);
  return `<div class="sm-seg">${['estudo','sobreaviso','descanso'].map(k=>`<button type="button" aria-pressed="${t===k}" onclick="smTipoMuda('${iso}','${k}')">${smTipoNome[k]}</button>`).join('')}</div>${x.tipo?`<button class="sm-tagb" onclick="smTipoMuda('${iso}','auto')" title="Volta ao automático (fim de semana = descanso, HSI = sobreaviso)">automático</button>`:''}`}
// cartão de hoje, grande
function smHojeGrande(){
  const hj=smDiaAtual(),x=smDt(hj),ag=smDia(hj).agenda||'',tp=smTipo(hj),its=smVisiveis(hj);
  if(!smItensDe(hj).length)return '';
  return `<div class="card sm-hoje sm-hoje1" data-drop="${hj}"><div class="sm-hl">
    <div class="sm-hh"><span class="kick">${hj===smHoje()?'Hoje':'Tarefas do dia'}${tp!=='estudo'?` · ${smTipoNome[tp].toLowerCase()}`:''}</span>${smFeitasBotao(hj)}
     <h2 title="${x.getDate()} de ${smMES[x.getMonth()]}">${['Domingo','Segunda','Terça','Quarta','Quinta','Sexta','Sábado'][x.getDay()]}, ${x.getDate()} de <span class="sm-ml">${smMES[x.getMonth()]}</span><span class="sm-mcu" aria-hidden="true">${smMES[x.getMonth()].slice(0,3)}.</span></h2>
     <div class="sm-ags">${smNt(smNoite(hj))}${smEvs(hj)}${smEstagio(hj.slice(0,7))?`<span class="sm-agc">${esc(smEstagio(hj.slice(0,7)))}</span>`:''}${smFeriado(hj)?`<span class="sm-fe">${esc(smFeriado(hj))}</span>`:''}${smAgResto(ag)?`<span class="sm-agc">${esc(smAgResto(ag))}</span>`:''}${smDia(hj).tema?`<span class="sm-htm">${esc(smDia(hj).tema)}</span>`:''}${smDia(hj).foco?`<span class="sm-fo">+ ${esc(smDia(hj).foco)}</span>`:''}<button class="sm-tagb" onclick="smSel('${hj}')">editar dia</button></div></div>
    ${smGrupos(its)}${smAddLinha(hj)}</div>
  </div>`;
}
// célula "Sem data" (tarefas com dia:'sem'), acima do calendário; marcável, editável e navegável pelo teclado como as de hoje
function smSemData(){
  const its=smVisiveis('sem');
  return `<div class="card sm-sd" data-drop="sem"><div class="sm-hh"><span class="kick">Tarefas${its.length?` · ${its.filter(t=>t.feito).length}/${its.length}`:''}</span>${smFeitasBotao('sem')}</div>
   ${smGrupos(its)}${smAddLinha('sem')}</div>`;
}
function smPainelDia(iso){
  const x=smDia(iso),its=smItensDe(iso),q=smQ(iso),m=smMetaDe(iso);
  return `<div class="sm-pan" data-drop="${iso}"><div class="row" style="justify-content:space-between"><b>${smRotL(iso)}</b><span class="mut">${q.n} questões${m?` · meta ${m}`:''}</span><button class="b s sm-ghost" onclick="qaAbreDia('${iso}')">+ tarefa</button><button class="sm-edb" onclick="smSel(null)" aria-label="Fechar">×</button></div>
   <div class="row"><input placeholder="Agenda do dia (ex.: Plantão 18–0h)" value="${esc(x.agenda||'')}" onchange="smAgenda('${iso}',this.value)" style="flex:1 1 220px;min-width:0" aria-label="Agenda do dia">${smTipoSeg(iso)}</div>
   <div class="row sm-campos"><input placeholder="Tema do dia (ex.: RM Joelho)" value="${esc(x.tema||'')}" onchange="smCampo('${iso}','tema',this.value)" aria-label="Tema do dia"><input placeholder="Foco específico (ex.: USG tireoide TI-RADS)" value="${esc(x.foco||'')}" onchange="smCampo('${iso}','foco',this.value)" aria-label="Foco do dia"><input placeholder="Feriado" value="${esc(smFeriado(iso))}" onchange="smCampo('${iso}','feriado',this.value)" aria-label="Feriado"></div>
   <div class="row"><span class="sm-lbl">Noite</span><div class="sm-seg">${[['BR','BR plantão'],['HSI','HSI sobreaviso'],['','Nada']].map(([k,n])=>`<button type="button" aria-pressed="${smNoite(iso)===k}" onclick="smCampo('${iso}','noite','${k}')">${n}</button>`).join('')}</div>${x.noite!=null?`<button class="sm-tagb" onclick="smCampo('${iso}','noite','auto')" title="Volta a seguir a agenda">pela agenda</button>`:''}</div>
   ${smEvEditor(iso)}
   ${tela==='semana'?smCalMeta(iso):''}${smGrupos(its)}</div>`;
}
function smPainelSemana(seg){
  const ds=smSemana(seg),hj=smHoje(),meta=ds.reduce((a,x)=>a+smMetaDe(x),0),feitas=ds.reduce((a,x)=>a+smQ(x).n,0),add=SM.semAdd;
  return `<div class="sm-pan"><div class="row"><b>Semana ${smNumSem(seg)} · ${smDt(ds[0]).getDate()}–${smDt(ds[6]).getDate()}/${String(smDt(ds[6]).getMonth()+1).padStart(2,'0')}</b><span class="mut">meta ${meta} questões · feitas ${feitas}</span><span style="flex:1"></span>
    <button class="b s sm-ghost" aria-pressed="${!!add}" onclick="smSemAdd('${seg}')">+ item na semana</button><button class="b s sm-ghost" onclick="smSemCopia('${seg}')">Copiar para a próxima</button>
    ${SM.conf==='sem'?`<span class="sm-conf">Apagar os não feitos?</span><button class="b s sm-ghost" onclick="SM.conf=null;render()">Não</button><button class="b s sm-del" onclick="smSemLimpa('${seg}')">Apagar</button>`:`<button class="b s sm-danger" onclick="SM.conf='sem';render()">Limpar semana</button>`}<button class="sm-edb" onclick="smSem(null)" aria-label="Fechar">×</button></div>
   ${add?`<div class="sm-add"><div class="row"><input id="sm_sem_txt" placeholder="Item para vários dias da semana" value="${smVal('sm_sem_txt')}" oninput="SM.dr[this.id]=this.value" onkeydown="if(event.key==='Enter')smSemPor('${seg}')" style="flex:1;min-width:0"><select id="sm_sem_area" aria-label="Tipo">${smOpcoes()}</select><button class="b s" onclick="smSemPor('${seg}')">Adicionar</button></div>${smChips(add,x=>`smSemChip('${seg}','${x}')`,ds)}</div>`:''}
   <div class="sm-wcs">${ds.map(x=>{const t=smTipo(x),its=smItensDe(x),q=smQ(x);return `<div class="sm-wc ${x===hj?'hoje':''} ${t!=='estudo'?'off':''}" data-drop="${x}"><button class="sm-wch" onclick="smSel('${x}')"><b>${smRot(x)}</b><small>${esc(smDia(x).agenda||smTipoNome[t])}</small>${q.n?`<small>${q.n} q</small>`:''}</button>${its.map(smItem).join('')}<button class="sm-wadd" onclick="smSel('${x}')">+ item</button></div>`}).join('')}</div></div>`;
}
function smPainelMes(){
  const rep=SM.mesRep||'estudo',mes=SM.mes||smHoje().slice(0,7);
  const escolher=rep==='escolher'?`<div class="sm-chips">${smMesDias('todos','mes').map(x=>`<button type="button" class="sm-chip ${smTipo(x)!=='estudo'?'fraco':''}" aria-pressed="${SM.mesEsc.has(x)}" onclick="smMesChip('${x}')">${smRot(x)}</button>`).join('')}</div>`:'';
  return `<div class="sm-pan"><div class="row"><b>Planejar ${smMES[+mes.slice(5)-1]}</b><span class="mut">vale de hoje em diante</span><span style="flex:1"></span><button class="sm-edb" onclick="SM.plan=false;render()" aria-label="Fechar">×</button></div>
   <div class="sm-add"><div class="row"><input id="sm_mes_txt" placeholder="Ex.: Questões do dia · 1 tema de tórax" value="${smVal('sm_mes_txt')}" oninput="SM.dr[this.id]=this.value" style="flex:1 1 220px;min-width:0"><select id="sm_mes_area" aria-label="Tipo">${smOpcoes()}</select></div>
    <div class="row"><select id="sm_mes_rep" onchange="smMesRep(this.value)" aria-label="Repetir">${[['estudo','Dias de estudo (sem descanso e sobreaviso)'],['uteis','Seg a sex'],['sqs','Seg, qua e sex'],['todos','Todo dia'],['escolher','Escolher os dias']].map(([k,n])=>`<option value="${k}" ${rep===k?'selected':''}>${n}</option>`).join('')}</select>
     <select id="sm_mes_ate" aria-label="Até"><option value="mes">até o fim do mês</option>${smProvaIso()?'<option value="prova">até a prova</option>':''}</select><button class="b s" onclick="smMesPor()">Adicionar</button></div>${escolher}
    <p class="mut" style="margin:0">Dica: um item “Questões do dia” (sem número) usa a meta automática de cada dia e marca sozinho.</p></div>
   <div class="row">${SM.conf==='mes'?`<span class="sm-conf">Apagar os itens não feitos do mês (de hoje em diante)?</span><button class="b s sm-ghost" onclick="SM.conf=null;render()">Não</button><button class="b s sm-del" onclick="smMesLimpa()">Apagar</button>`:`<button class="b s sm-danger" onclick="SM.conf='mes';render()">Limpar itens não feitos do mês</button>`}</div></div>`;
}
// ---------- estágio do mês, noite (BR/HSI), feriados, tema do dia (pedido do Artur, 21/10/2026) ----------
const smEstagio=mes=>(SM.d&&SM.d.estagios&&SM.d.estagios[mes])||'';
function smEstagioEdita(mes){
  const v=prompt('Estágio de '+smMES[+mes.slice(5)-1]+' (ex.: RM MSK, USG):',smEstagio(mes));if(v==null)return;
  smMudar(d=>{d.estagios=d.estagios||{};if(v.trim())d.estagios[mes]=v.trim();else delete d.estagios[mes]},'estágio do mês');
}
function smNoite(iso){   // BR = plantão Ecomax · HSI = sobreaviso HSI · '' = nada
  const x=smDia(iso);if(x.noite!=null)return x.noite;const a=x.agenda||'';
  return smPlantao({t:a})||[...(x.ev||[]),...dedupeAgenda(SM.agenda||[],[],iso)].map(smPlantao).find(Boolean)||'';
}
function smPlantao(e){
  const tipo=e.tipo||String(e.c||'').replace(/^escala-/,''),titulo=e.titulo||e.t||'';
  return tipo==='hsi'||/sobreaviso|\bhsi\b/i.test(titulo)?'HSI':['br','br-manha'].includes(tipo)||/plantão|plantao|\bBR\b/i.test(titulo)?'BR':'';
}
function smPascoa(y){const a=y%19,b=Math.floor(y/100),c=y%100,d=Math.floor(b/4),e=b%4,f=Math.floor((b+8)/25),g=Math.floor((b-f+1)/3),h=(19*a+b-d-g+15)%30,i=Math.floor(c/4),k=c%4,l=(32+2*e+2*i-h-k)%7,m=Math.floor((a+11*h+22*l)/451),mo=Math.floor((h+l-7*m+114)/31),dd=(h+l-7*m+114)%31+1;return dKey(+new Date(y,mo-1,dd,12))}
const SM_FER={'01-01':'Confraternização','04-21':'Tiradentes','05-01':'Dia do Trabalho','09-02':'Aniversário de Blumenau','09-07':'Independência','10-12':'N. Sra. Aparecida','11-02':'Finados','11-15':'Proclamação da República','11-20':'Consciência Negra','12-25':'Natal'};
function smFeriadoAuto(iso){
  if(SM_FER[iso.slice(5)])return SM_FER[iso.slice(5)];
  const p=smPascoa(+iso.slice(0,4));
  return iso===smMais(p,-48)||iso===smMais(p,-47)?'Carnaval':iso===smMais(p,-2)?'Sexta-feira Santa':iso===smMais(p,60)?'Corpus Christi':'';
}
const smFeriado=iso=>{const x=smDia(iso);return x.feriado!=null?x.feriado:smFeriadoAuto(iso)};
function smAgResto(a){   // o que sobra da agenda depois de tirar Ecomax do dia, plantão e sobreaviso (já aparecem como estágio/BR/HSI)
  return String(a||'').split(/\s*[·+]\s*/).filter(p=>p&&!/^ecomax( dia)?( ?\(.*\))?$/i.test(p)&&!/^(br|hsi)$/i.test(p)&&!/plant|sobreaviso/i.test(p)).join(' · ');
}
function smCampo(iso,k,v){
  v=String(v??'').trim();
  smMudar(d=>{const x=d.dias[iso]=d.dias[iso]||{};
    if(k==='feriado'){if(v===smFeriadoAuto(iso))delete x.feriado;else x.feriado=v}
    else if(k==='noite'){if(v==='auto')delete x.noite;else x.noite=v;delete x.meta}
    else if(v)x[k]=v;else delete x[k]},k==='tema'?'tema do dia':k==='foco'?'foco do dia':k==='feriado'?'feriado':'noite do dia');
}
const smNt=nt=>nt?`<span class="sm-nt ${nt.toLowerCase()}">${nt}</span>`:'';
function smSelo(x,longo){   // questões feitas/meta: só a letra colorida
  const hj=smHoje(),t=smTipo(x),q=smQ(x),mt=smMetaDe(x),c=smCor(x);
  if(x<=hj)return t==='estudo'&&mt?`<span class="q ${c}">${q.n}<small>/${mt}</small></span>`:q.n?`<span class="q">${q.n}</span>`:'';
  return t==='estudo'&&mt?`<span class="q fut">${longo?mt+' questões':'meta '+mt}</span>`:'';
}
const smCorTipo=a=>(a||'estudo')==='estudo'?'e':a==='ferramenta'?'f':'t';   // bolinha: azul estudo, amarelo ferramenta, verde tarefas (e outros tipos)
const smDots=x=>{const its=smItensDe(x),hj=smHoje();return its.length?`<span class="dots">${its.map(i=>`<i class="t-${smCorTipo(i.area)} ${i.feito?'ok':x<hj?'late':''}"></i>`).join('')}</span>`:''};
function smCalCab(mes,y,m){
  const hj=smHoje(),est=smEstagio(mes),vis=SM.vis||'semana',sem=vis==='semana',seg=vis==='lista'?smDom(hj):SM.semana||smDom(hj);
  const titulo=sem||vis==='lista'?`${smRotL(seg)} – ${smRotL(smMais(seg,6))}`:`${smMES[m-1][0].toUpperCase()+smMES[m-1].slice(1)} ${y}`;
  return `<div class="sm-calh"><button class="b s sm-ghost" onclick="smCalVai(-1)" aria-label="${sem?'Semana anterior':'Mês anterior'}">‹</button><h3>${titulo}</h3><button class="sm-est ${est?'':'vazio'}" onclick="smEstagioEdita('${mes}')" title="Estágio do mês (toque para mudar)">${est?esc(est):'+ estágio'}</button><button class="b s sm-ghost" onclick="smCalVai(1)" aria-label="${sem?'Próxima semana':'Próximo mês'}">›</button>${(sem?seg!==smDom(hj):mes!==hj.slice(0,7))?`<button class="b s sm-ghost" onclick="SM.mes=null;SM.semana=null;render()">Hoje</button>`:''}<span style="flex:1"></span>
   <div class="sm-seg"><button type="button" aria-pressed="${vis==='mes'}" onclick="smVis('mes')">Mês</button><button type="button" aria-pressed="${sem}" onclick="smVis('semana')">Semana</button><button type="button" aria-label="Lista da semana atual" aria-pressed="${vis==='lista'}" onclick="smVis('lista')">≡ Lista</button></div>
   ${sem?`<button class="b s sm-ghost" onclick="smSem('${seg}')">editar semana</button>`:''}
   </div>`;
}
function smVis(v){SM.vis=v;if(v==='lista'){SM.semana=smDom(smHoje());SM.mes=smHoje().slice(0,7)}try{localStorage.setItem('sm_vis',v)}catch(e){}render()}
function smCalVai(k){if(SM.vis==='lista')return;if(SM.vis!=='semana'){smMesVai(k);return}SM.semana=smMais(SM.semana||smDom(smHoje()),k*7);render()}
SM.vis='semana';
function smCalendario(){
  const hj=smHoje(),sem=SM.vis==='semana',seg=SM.semana||smDom(hj),mes=sem?seg.slice(0,7):SM.mes||hj.slice(0,7),[y,m]=mes.split('-').map(Number),ini=sem?seg:smDom(dKey(+new Date(y,m-1,1,12))),fim=sem?smMais(seg,6):dKey(+new Date(y,m,0,12)),p=smProvaIso(),r=smRetaIni();
  const corpo=SM.vis==='lista'?smLista(mes,smDom(hj),smMais(smDom(hj),6),p,r):smGrade(mes,ini,fim,p,r,sem);
  return `<div class="card sm-cal">${smCalCab(mes,y,m)}${corpo}
   <p class="mut sm-dica">Clique no dia para ver ou criar tarefas · toque no estágio ao lado do mês para mudar.</p></div>`;
}
// Itens derivados do plano e das respostas: a meta fixa nunca é gravada como tarefa.
function smCalMeta(iso){const feita=smQ(iso).n>=50;return `<span class="sm-cal-meta" data-feito="${feita}">${feita?'✓':'○'} 50 questões</span>`}
function smCalItens(iso){return smCalMeta(iso)+smItensDe(iso).map(t=>`<span class="sm-cal-tarefa" data-tid="${esc(t.id)}" data-feito="${!!t.feito}">${t.feito?'✓':'○'} ${esc(t.texto)}</span>`).join('')}
function qaAbreDia(dia){qaAbre();QA.quando=dia;QA.calCursor=dia;QA.calAberto=true;QA.diasAberto=false;QA.quandoManual=true;QA.dias=[];qaRascSalva();qaPinta()}
function smGrade(mes,ini,fim,p,r,sem=false){
  const hj=smHoje();let h='';
  for(let s=ini;s<=fim;s=smMais(s,7)){
    const ds=smSemana(s);
    h+=`<div class="sm-lin">${ds.map(x=>{
      if(!sem&&x.slice(0,7)!==mes)return `<button class="sm-cel fora" data-drop="${x}" onclick="smDiaClique('${x}')" ondblclick="smSel('${x}')"><span class="top"><span class="n">${smDt(x).getDate()}</span></span>${smCalItens(x)}</button>`;
      const t=smTipo(x),di=smDia(x),fe=smFeriado(x),rs=smAgResto(di.agenda);
      return `<button lang="pt-BR" class="sm-cel ${x===hj?'hoje':''} ${t!=='estudo'?'off':''} ${SM.sel===x?'sel':''} ${fe?'fer':''} ${r&&x>=r&&p&&x<p?'rf':''}" data-drop="${x}" onclick="smDiaClique('${x}')" ondblclick="smSel('${x}')" title="${esc(di.agenda||'')}">
        <span class="top"><span class="n">${smDt(x).getDate()}</span>${smNt(smNoite(x))}${x===p?'<span class="sm-pv2">PROVA</span>':''}</span>
        ${smEvs(x)}${fe?`<span class="sm-fe">${esc(fe)}</span>`:''}${di.tema?`<span class="sm-tm">${esc(di.tema)}</span>`:''}${di.foco?`<span class="sm-fo">+ ${esc(di.foco)}</span>`:''}${rs?`<span class="sm-rs">${esc(rs)}</span>`:''}
        ${smCalItens(x)}<span class="sm-bt">${smSelo(x)}${smDots(x)}</span></button>`}).join('')}</div>`;
    if(SM.sem===s&&tela==='tarefas')h+=smPainelSemana(s);
  }
  return `<div class="sm-grid ${sem?'sm-vsem':''}"><div class="sm-lin cab">${['Dom','Seg','Ter','Qua','Qui','Sex','Sáb'].map(d=>`<span>${d}</span>`).join('')}</div>${h}</div>`;
}
function smLista(mes,ini,fim,p,r){
  const hj=smHoje(),esta=smDom(hj);let h='';
  for(let s=ini;s<=fim;s=smMais(s,7)){
    h+=`<div class="sm-lh"><b>Semana ${smNumSem(s)}${s===esta?' · esta':''}</b></div>`;
    if(SM.sem===s&&tela==='tarefas')h+=smPainelSemana(s);
    smSemana(s).forEach(x=>{
      const t=smTipo(x),di=smDia(x),fe=smFeriado(x),rs=smAgResto(di.agenda),dw=smDt(x).getDay();
      const vazio=!di.tema&&!fe?(t==='sobreaviso'?'<span class="mut">sobreaviso · sem estudo</span>':t==='descanso'?'<span class="mut">descanso</span>':''):'';
      h+=`<button class="sm-li ${x===hj?'hoje':''} ${t!=='estudo'?'off':''} ${SM.sel===x?'sel':''} ${r&&x>=r&&p&&x<p?'rf':''}" data-drop="${x}" onclick="smDiaClique('${x}')" ondblclick="smSel('${x}')">
        <span class="ld"><b class="${fe?'fer':''}">${smDt(x).getDate()}</b><small>${smDOW[dw]}</small></span>
        <span class="lc"><span class="lt">${smNt(smNoite(x))}${x===p?'<span class="sm-pv2">PROVA</span>':''}${fe?`<span class="sm-fe">${esc(fe)}</span>`:''}${smEvs(x)}${di.tema?`<span class="sm-tm">${esc(di.tema)}</span>`:''}${vazio}</span>
        ${di.foco?`<span class="sm-fo">+ ${esc(di.foco)}</span>`:''}${rs?`<span class="sm-rs">${esc(rs)}</span>`:''}
        ${smCalItens(x)}<span class="lb">${smSelo(x,true)}${smDots(x)}</span></span></button>`;
    });
  }
  return `<div class="sm-lista">${h}</div>`;
}
function smFracosCard(){
  SM.fr=smFracos();const man=(SM.d.notas||[]).filter(n=>n.fraco);
  if(!SM.fr.length&&!man.length)return '';
  return `<div class="card"><span class="kick">Temas fracos</span>
   ${SM.fr.length?`<p class="mut">Últimos 14 dias no banco (3+ respostas, menos de 70%).</p><div class="sm-fr">${SM.fr.map((x,i)=>`<div class="sm-frl"><span>${esc(x.t)}</span><span class="sm-q">${x.ok}/${x.n}</span><button class="b s" onclick="smTreinar(${i})">Treinar</button></div>`).join('')}</div>`:''}
   ${man.length?`<p class="mut">Que você marcou nas anotações:</p><ul class="sm-notas">${man.map(n=>`<li>${esc(n.texto)}</li>`).join('')}</ul>`:''}</div>`;
}
function vSemana(){
  if(!SM.ok)return `<div class="card"><p class="mut">Carregando o calendário…</p></div>`;
  if(!SM.d)return `<div class="card"><p class="mut">Calendário indisponível offline neste aparelho.</p></div>`;
  return `<div class="sm" aria-label="Calendário">${SM.erro?`<p class="sm-err">${esc(SM.erro)}</p>`:''}${SM.avisoTamanho?`<p class="mut">${esc(SM.avisoTamanho)}</p>`:''}${SM.avisosAgenda?.length?`<details class="sm-avisos"><summary>Avisos da escala</summary>${SM.avisosAgenda.map(a=>`<p>${esc(a)}</p>`).join('')}</details>`:''}${smCalendario()}${SM.diaEditor?smPainelDia(SM.diaEditor):''}</div>`;
}
function vTarefas(){
  if(!SM.ok)return `<div class="card"><p class="mut">Carregando o calendário…</p></div>`;
  if(!SM.d)return `<div class="card"><p class="mut">Calendário ainda vazio.</p></div>`;
  setTimeout(smAuto,0);const hj=smHoje(),sem=SM.d.tarefas.filter(t=>t.dia==='proxima'),atr=tarefasAtrasadas(SM.d.tarefas,hj);
  const outros=[...new Set(SM.d.tarefas.map(t=>t.dia))].filter(d=>dataTarefaValida(d)&&d>hj).sort();
  return `<div class="sm sm-tarefas" aria-label="Tarefas">
   ${SM.erro?`<p class="sm-err">${esc(SM.erro)}</p>`:''}
   ${SM.avisoTamanho?`<p class="mut">${esc(SM.avisoTamanho)}</p>`:''}
   ${atr.length?`<div class="card sm-atrasadas"><div class="row"><span class="kick">Atrasadas · ${atr.length}</span><button class="b s sm-ghost" onclick="smRola()">Passar tudo para hoje</button></div><div class="sm-atrasadas-lista">${atr.map(t=>`<div><small>${smRotL(t.dia)}</small>${smItem(t)}</div>`).join('')}</div></div>`:''}
   ${smHojeGrande()}
   ${smSemData()}
   ${outros.filter(d=>d!==smDiaAtual()).map(d=>`<div class="card" data-drop="${d}"><h3>${smRotL(d)}</h3>${smGrupos(smVisiveis(d))}${smFeitasBotao(d)}</div>`).join('')}
   ${sem.length?`<div class="card"><span class="kick">Sem dia</span><p class="mut">A revisão de domingo encaixa estes itens.</p>${sem.map(smItem).join('')}</div>`:''}
   <div class="row sm-planejar"><button class="b s sm-ghost" onclick="smSem('${smDom(hj)}')">Planejar semana</button><button class="b s sm-ghost" onclick="SM.plan=!SM.plan;SM.conf=null;render()">Planejar mês</button></div>
   ${SM.plan?smPainelMes():''}${SM.sem?smPainelSemana(SM.sem):''}
   ${SM.ed&&smTar(SM.ed.id)?smEditor(smTar(SM.ed.id)):''}
  </div>`;
}
// cartão na aba Hoje: itens de hoje com check, sem sair da tela
function smCardHoje(){
  if(!SM.d)return'';setTimeout(smAuto,0);const hj=smHoje(),todos=smItensDe(hj),its=smVisiveis(hj);if(!todos.length)return'';
  return `<div class="card sm-ch"><div class="row" style="justify-content:space-between"><span class="kick">Hoje no calendário · ${todos.filter(t=>t.feito).length}/${todos.length}</span>${smFeitasBotao(hj)}<button class="b s sm-ghost" onclick="go('semana')">Ver calendário</button></div>${smGrupos(its)}${SM.ed&&smTar(SM.ed.id)?smEditor(smTar(SM.ed.id)):''}</div>`;
}
const smCarga=Promise.resolve().then(smPuxar);
// 1.40: com o app visível busca a cada 10 s (304 não gasta cota); se a cota do GitHub estiver acabando (BCBR.cota, vinda dos cabeçalhos), volta a 90 s.
// Também busca ao voltar à tela, ao ganhar foco e (notas.js) ao voltar a conexão. No app Android o mesmo ciclo vale: smNativo só ENVIA o resumo para o widget.
function smIntervalo(){const p=(typeof BCBR!=='undefined'&&BCBR?.pausaAte)||0;if(p>Date.now())return Math.max(10000,p-Date.now()+1000);const c=BCBR.cota;if(!c)return 10000;if(c.rest<=5)return Math.max(90000,c.reset*1000-Date.now()+1000);return c.rest<500?90000:10000}
function smCiclo(){
  clearTimeout(SM.tmCiclo);
  SM.tmCiclo=setTimeout(async()=>{if(document.visibilityState==='visible'&&navigator.onLine!==false&&!(((typeof BCBR!=='undefined'&&BCBR?.pausaAte)||0)>Date.now()))await smPuxar().catch(()=>{});smCiclo()},smIntervalo());
}
smCiclo();
document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='visible'&&!(((typeof BCBR!=='undefined'&&BCBR?.pausaAte)||0)>Date.now())){smPuxar();smAuto()}});
window.addEventListener('focus',()=>{if(!(((typeof BCBR!=='undefined'&&BCBR?.pausaAte)||0)>Date.now()))smPuxar()});
// anel da meta de hoje + dias até a prova + ritmo (estavam no cartão de hoje da aba Semana; agora no "Meta até a prova" da aba Hoje)
function smMetaHoje(){
  if(!SM.d)return'';const hj=smHoje(),q=smQ(hj),m=smMetaDe(hj),dd=diasProva(),rit=smRitmo(),r=smRetaIni(),tp=smTipo(hj);
  const p=m?Math.min(100,Math.round(q.n/m*100)):0,cor=m&&q.n>=m?'var(--ok)':'var(--warn)';
  return `<div class="sm-mh"><div class="sm-hm">${m?`<div class="sm-ring" style="background:conic-gradient(${cor} ${p}%,var(--bd) 0)"><div><b>${q.n}</b><span>de ${m}</span></div></div><span class="mut">meta automática de hoje${q.n?` · ${pct(q.ok,q.n)}% de acerto`:''}</span>`
     :`<div class="sm-ring" style="background:var(--bd)"><div><b>${q.n}</b><span>questões</span></div></div><span class="mut">${tp==='descanso'?'dia de descanso — sem meta':'sobreaviso — sem meta hoje'}</span>`}</div>
   <div class="sm-hp">${dd!=null?`<span class="sm-bign">${dd}</span><span class="mut">dias até a prova</span>`:''}${rit!=null?`<span class="mut">ritmo: <b style="color:${rit>=90?'var(--ok)':rit>=60?'var(--warn)':'var(--bad)'}">${rit>=90?'no caminho':rit>=60?'um pouco abaixo':'abaixo'}</b> (${rit}% da meta nos últimos 5 dias de estudo)</span>`:''}<span class="mut">${_restantesFM()} fáceis/médias novas</span>${r?`<span class="mut">reta final (rever erros) a partir de ${smRotL(r)}</span>`:''}</div></div>`;
}

// ===== NOVA TAREFA — Alt+A, botão +, ?acao=tarefa / ?acao=voz (1.17.0: campo único, Enter salva na hora) =====
// Passos progressivos: texto → tipo → quando → lembrete → hora → urgente → detalhes.
// Enter salva em qualquer passo. O rascunho mantém inclusive os metadados legados.
const QA_RASC='bcbr_rasc_tarefa';
const QA={on:false,texto:'',det:'',area:'tarefas',quando:'',dias:[],subtarefas:[],urg:false,prioridade:'',hora:'',lembrete:'',repetir:null,etiquetas:[],ouvindo:false,rec:null,detAberto:false,diasAberto:false,passo:0,alcance:0,calAberto:false,calCursor:null};
const qaRascLer=()=>{try{return JSON.parse(localStorage.getItem(QA_RASC)||'null')}catch(e){return null}};
function qaRascSalva(extra){
  try{const r={texto:QA.texto,det:QA.det,area:QA.area,quando:QA.quando,quandoManual:!!QA.quandoManual,dias:QA.dias,subtarefas:QA.subtarefas,urg:!!QA.urg,prioridade:QA.prioridade,hora:QA.hora,lembrete:QA.lembrete,repetir:QA.repetir,etiquetas:QA.etiquetas,aberto:QA.on,...(extra||{})};
    if(!r.texto.trim()&&!r.det.trim()&&r.area==='tarefas'&&!r.quando&&!(r.dias||[]).length&&!r.urg&&!r.salvar&&!r.prioridade&&!r.hora&&r.lembrete===''&&!r.repetir&&!r.etiquetas.length)localStorage.removeItem(QA_RASC);else localStorage.setItem(QA_RASC,JSON.stringify(r))}catch(e){}
}
const qaRascLimpa=()=>{try{localStorage.removeItem(QA_RASC)}catch(e){}};
// No app Android (WebView) a voz do navegador não funciona: o 🎤 abre o reconhecedor nativo (BCBRNativo.falar), que grava na fila de pendentes;
// o app importa ao voltar (MainActivity.onResume chama smNativoImporta). APK antigo sem falar(): sem 🎤 (pedido do Artur, 24/10/2026).
const qaVozNativa=()=>!!(window.BCBRNativo&&typeof window.BCBRNativo.falar==='function');
const qaVozAPI=()=>window.BCBRNativo?qaVozNativa():(window.SpeechRecognition||window.webkitSpeechRecognition);
function qaZera(){Object.assign(QA,{texto:'',det:'',area:'tarefas',quando:'',quandoManual:false,dias:[],subtarefas:[],urg:false,prioridade:'',hora:'',lembrete:'',repetir:null,etiquetas:[],detAberto:false,diasAberto:false,passo:0,alcance:0,calAberto:false,calCursor:null})}
function qaAbre(){
  if(QA.on){const i=document.getElementById('qa_in');i&&i.focus();return}
  QA.focoAnterior=document.activeElement;
  const r=qaRascLer()||{};
  QA.subtarefas=Array.isArray(r.subtarefas)?r.subtarefas.map(String):[];
  Object.assign(QA,{on:true,texto:r.texto||'',det:r.det||'',area:r.area||'tarefas',quando:r.quando||'',dias:Array.isArray(r.dias)?r.dias:[],urg:!!r.urg,prioridade:r.prioridade||'',hora:r.hora||'',lembrete:r.lembrete??'',repetir:r.repetir||null,etiquetas:r.etiquetas||[],ouvindo:false,rec:null,detAberto:!!r.det,diasAberto:Array.isArray(r.dias)&&r.dias.length>0});
  Object.assign(QA,{passo:0,alcance:0,calAberto:false,calCursor:dataTarefaValida(QA.quando)?QA.quando:smHoje()});
  QA.quandoManual=r.quandoManual??!!(r.quando||r.dias?.length);qaSugereData();
  qaRascSalva();qaDesenha();
}
function qaFechaEl(){if(QA.rec){try{QA.rec.abort()}catch(e){}QA.rec=null}QA.ouvindo=false;QA.on=false;const el=document.getElementById('qa');if(el)el.remove();const foco=QA.focoAnterior;QA.focoAnterior=null;if(foco?.isConnected)foco.focus()}
function qaFecha(){qaFechaEl();qaRascSalva()}                       // fechar NÃO apaga o rascunho
function qaLimpa(){qaZera();qaRascLimpa();qaRascSalva();if(QA.on){qaDesenha()}}   // "Limpar": apaga o rascunho de propósito
function qaSugereData(){
  if(QA.quandoManual||QA.dias.length)return;
  QA.quando=interpretarTarefa(QA.texto,smHoje()).find(r=>dataTarefaValida(r.dia))?.dia||'';
  QA.calCursor=QA.quando||smHoje();
}
function qaTxt(v){QA.texto=v;qaSugereData();qaRascSalva();qaPinta()}
function qaQuando(v){QA.quandoManual=true;QA.quando=QA.quando===v?'':v;if(QA.quando)QA.dias=[];qaRascSalva();qaPinta()}
// vários dias (opcional): chips dos próximos 14 dias; escolher dias apaga o "Quando" e vice-versa (pedido do Artur, 24/10/2026)
const qaDiasLista=()=>Array.from({length:14},(_,i)=>smMais(smHoje(),i));
const qaDiasHtml=()=>qaDiasLista().map(x=>`<button type="button" class="sm-chip ${smTipo(x)!=='estudo'?'fraco':''}" data-d="${x}" onclick="qaDia('${x}')">${smRot(x)}</button>`).join('');
function qaDiasAlterna(){QA.diasAberto=!QA.diasAberto;const el=document.getElementById('qa_dias');if(el){if(QA.diasAberto&&!el.childElementCount)el.innerHTML=qaDiasHtml();el.hidden=!QA.diasAberto}qaPinta()}
function qaDia(x){QA.quandoManual=true;const i=QA.dias.indexOf(x);if(i<0)QA.dias.push(x);else QA.dias.splice(i,1);if(QA.dias.length)QA.quando='';qaRascSalva();qaPinta()}
// "+ novo tipo" (opcional): campo pequeno; Enter cria o tipo e já escolhe
function qaTipoSel(v){if(v==='__novo'){const s=document.getElementById('qa_area');if(s)s.value=QA.area;const n=document.getElementById('qa_tn');if(n){n.hidden=false;n.focus()}return}QA.area=v;qaRascSalva()}
function qaTipoCria(){
  const n=document.getElementById('qa_tn'),nome=(n&&n.value||'').trim();if(!nome)return;
  if(!SM.d){toast('Espere o calendário carregar para criar um tipo.');return}
  const id=smTipoNovo(nome);if(!id)return;QA.area=id;qaRascSalva();
  qaPasso(2);toast('Tipo “'+nome+'” criado');
}
function qaUrgente(){QA.urg=!QA.urg;qaRascSalva();qaPinta()}
function qaDetAlterna(){QA.detAberto=!QA.detAberto;const d=document.getElementById('qa_det');if(d){d.hidden=!QA.detAberto;if(QA.detAberto)d.focus()}qaPinta()}
const qaDM=iso=>iso.slice(8)+'/'+iso.slice(5,7);
function qaPrevTxt(){return smPreviaTexto(QA.texto,{...QA,painel:true})}
function smTextoOpcoes(texto,hoje,pad={}){
  const partes=String(texto).split(/\s*(?:[;\n]+|(?:pr[oó]xima|nova)\s+tarefa)\s*/i).filter(x=>x.trim());
  const itens=interpretarTarefa(texto,hoje);
  return itens.map((r,i)=>{
    const repetir=r.repetir||pad.repetir||null;
    let dias=r.dia?[r.dia]:pad.dias?.length?[...pad.dias].sort():[pad.quando==='hoje'?hoje:pad.quando||'sem'];
    if(pad.painel)dias=pad.dias?.length?[...pad.dias].sort():[dataTarefaValida(pad.quando)?pad.quando:'sem'];
    else if(repetir&&!r.dia&&!pad.dias?.length&&!pad.quando)dias=[repetir.tipo==='mensal'?hoje:proximaData(smMais(hoje,-1),repetir)||hoje];
    return {...r,...(pad.painel?{area:null,...(dataTarefaValida(r.dia)?{texto:(partes.length===itens.length?partes[i]:texto).trim()}:{})}:{}),dias,hora:r.hora||pad.hora||null,prioridade:r.prioridade||pad.prioridade||null,urg:r.urg||!!pad.urg,repetir,
      lembrete:pad.lembrete==null||pad.lembrete===''?null:+pad.lembrete,etiquetas:[...new Set([...r.etiquetas,...(pad.etiquetas||[])])]};
  });
}
function smPrevLinha(dia,texto){const el=document.getElementById('sm_prev_'+dia);if(el)el.textContent=smPreviaTexto(texto,{dias:SM.add[dia]?[...SM.add[dia]]:[dia]})}
function smPreviaTexto(texto,pad={}){
  const hj=smHoje(),L=smTextoOpcoes(texto,hj,pad);if(!L.length)return'';
  const parte=r=>{const p=[r.dias.map(d=>d==='sem'?'sem data':qaDM(d)).join(', '),r.hora||'sem hora',({alta:'alta',media:'média',baixa:'baixa'})[r.prioridade]||'sem prioridade'];if(r.repetir)p.push(({diaria:'todo dia',uteis:'dias úteis',semanal:'toda semana',mensal:'todo mês'})[r.repetir.tipo]);if(r.etiquetas.length)p.push(r.etiquetas.map(t=>'#'+t).join(' '));return p.join(' · ')};
  if(L.length===1)return parte(L[0]);
  return L.length+' tarefas: '+L.map(r=>r.texto+(parte(r)?' ('+parte(r)+')':'')).join(' | ');
}
function qaPinta(){   // atualiza só o que mudou (não refaz o campo: não perde foco nem teclado do celular)
  const el=document.getElementById('qa');if(!el)return;
  el.querySelectorAll('[data-campo]').forEach(b=>{const c=b.dataset.campo,v=c==='quando'?qaModoQuando():c==='urg'?QA.urg?'sim':'':String(QA[c]);b.setAttribute('aria-pressed',String(b.dataset.valor===v))});
  el.querySelectorAll('[data-q]').forEach(b=>b.setAttribute('aria-pressed',String(QA.quando===b.dataset.q)));
  const dt=document.getElementById('qa_dt');if(dt)dt.value=/^\d{4}-/.test(QA.quando)?QA.quando:'';
  el.querySelectorAll('[data-d]').forEach(b=>b.setAttribute('aria-pressed',String(QA.dias.includes(b.dataset.d))));
  const vb=document.getElementById('qa_diasb');if(vb){vb.setAttribute('aria-pressed',String(QA.diasAberto||QA.dias.length>0));vb.textContent='📅 vários dias'+(QA.dias.length?' ('+QA.dias.length+')':'')}
  const u=document.getElementById('qa_urg');if(u)u.setAttribute('aria-pressed',String(!!QA.urg));
  const db=document.getElementById('qa_detb');if(db)db.setAttribute('aria-pressed',String(QA.detAberto));
  const pv=document.getElementById('qa_prev');if(pv)pv.textContent=qaPrevTxt();
  const mic=document.getElementById('qa_mic');if(mic){mic.setAttribute('aria-pressed',String(QA.ouvindo));mic.textContent=QA.ouvindo?'⏹ Ouvindo…':'🎤'}
}
// cria a(s) tarefa(s) a partir de um texto livre; pad = escolhas dos botões {quando,area,urg,det}. Devolve as tarefas criadas.
function smCriaDeTexto(bruto,pad){
  pad=pad||{};const hj=smHoje(),novos=[];
  smTextoOpcoes(bruto,hj,pad).forEach(r=>{
    const ts=r.area?{area:r.area,sub:''}:smParseTS(pad.area||'tarefas');
    smNovos(r.dias,r.texto,ts.area,ts.sub,pad.det).forEach(x=>novos.push({...x,urg:r.urg,hora:r.hora,lembrete:r.lembrete,prioridade:r.prioridade,etiquetas:r.etiquetas,repetir:r.repetir?{...r.repetir,...(r.repetir.tipo==='mensal'&&dataTarefaValida(x.dia)?{diaMes:+x.dia.slice(8)}:{})}:null}));
  });
  if(pad.nativoId){const prefixo='nat_'+Array.from(String(pad.nativoId),c=>c.codePointAt(0).toString(16)).join('_'),grupos=new Map();novos.forEach((x,i)=>{x.id=prefixo+'_'+i;if(x.grupo){if(!grupos.has(x.grupo))grupos.set(x.grupo,prefixo+'_g'+i);x.grupo=grupos.get(x.grupo)}})}
  if(pad.subtarefas?.some(s=>s.trim()))novos.forEach(t=>{t.subtarefas=pad.subtarefas.filter(s=>s.trim()).map(texto=>({id:smId(),texto:texto.trim(),feito:false}))});
  if(novos.length)smPoe(novos,'novo item');
  return novos;
}
function smResumoNovos(l){const x=l[0];if(l.length>1&&l.every(y=>y.grupo&&y.grupo===x.grupo))return '“'+x.texto+'” · '+l.length+' dias';return (l.length>1?l.length+' tarefas':'“'+x.texto+'”')+' · '+(x.dia==='sem'?'sem data':qaDM(x.dia))}
// aviso com "Desfazer" (~3,5 s)
function smDesfazToast(msg,fn){
  let el=document.getElementById('sm_dz');if(el)el.remove();
  el=document.createElement('div');el.id='sm_dz';el.className='sm-dz';
  const sp=document.createElement('span');sp.textContent=msg;const b=document.createElement('button');b.className='b s';b.textContent='Desfazer';
  el.setAttribute('role','status');b.onclick=()=>{clearTimeout(el._t);el.remove();fn()};el.append(sp,b);document.body.appendChild(el);el._t=setTimeout(()=>el.remove(),5000);
}
function qaSalvar(){
  const bruto=QA.texto.trim();if(!bruto){toast('Escreva a tarefa');return}
  if(qaModoQuando()==='varios'&&!QA.dias.length){toast('Escolha pelo menos um dia.');return}
  const pad={quando:QA.quando,dias:[...QA.dias],subtarefas:[...QA.subtarefas],area:QA.area,urg:QA.urg,det:QA.det.trim(),prioridade:QA.prioridade,hora:qaModoQuando()==='sem'?'':QA.hora,lembrete:QA.lembrete,repetir:QA.repetir,etiquetas:QA.etiquetas};
  if(smTextoOpcoes(bruto,smHoje(),{...pad,painel:true}).some(r=>r.repetir?.tipo==='semanal'&&!r.repetir.dias?.length)){toast('Escolha pelo menos um dia para repetir.');return}
  if(!SM.d){   // calendário ainda não carregou nem está guardado no aparelho: guarda e grava quando chegar
    qaFechaEl();qaRascSalva({salvar:true,aberto:false});toast('Vai salvar assim que o calendário carregar.');smCarga.then(smRascPend);return}
  const novos=smCriaDeTexto(bruto,{...pad,painel:true});if(!novos.length)return;
  qaFechaEl();qaZera();qaRascLimpa();
  const ids=novos.map(x=>x.id);
  smDesfazToast('Salvei: '+smResumoNovos(novos),()=>{
    smMudar(d=>{d.tarefas=d.tarefas.filter(t=>!ids.includes(t.id))},'desfez item');
    try{localStorage.setItem(QA_RASC,JSON.stringify({...pad,texto:bruto,aberto:true}))}catch(e){}
    qaAbre();
  });
}
// rascunho marcado para salvar assim que o calendário carregar (atalho usado antes do app terminar de carregar)
function smRascPend(){
  const r=qaRascLer();if(!r||!r.salvar)return;
  if(!SM.d){toast('Não consegui salvar a tarefa agora. O texto está guardado neste aparelho.');return}
  const bruto=(r.texto||'').trim();qaRascLimpa();if(!bruto)return;
  const novos=smCriaDeTexto(bruto,{...r,det:(r.det||'').trim(),painel:true});
  if(novos.length)toast('Salvei: '+smResumoNovos(novos));
}
// ---- voz (Web Speech API; sem ela o botão 🎤 nem aparece) ----
function qaVoz(){
  if(qaVozNativa()){qaFecha();try{window.BCBRNativo.falar()}catch(e){toast('Não consegui abrir o microfone.')}return}
  const API=qaVozAPI();if(!API||!QA.on)return;
  if(QA.ouvindo&&QA.rec){try{QA.rec.stop()}catch(e){}return}
  const rec=new API(),base=QA.texto.trim();let final='';
  rec.lang='pt-BR';rec.interimResults=true;rec.continuous=false;rec.maxAlternatives=1;
  rec.onresult=e=>{let f='',pv='';for(let i=0;i<e.results.length;i++){const r=e.results[i];if(r.isFinal)f+=r[0].transcript;else pv+=r[0].transcript}
    final=f;qaTxt(((base?base+' ':'')+(f+pv)).trim());const c=document.getElementById('qa_in');if(c)c.value=QA.texto};
  rec.onerror=e=>{const c=e.error;if(c==='not-allowed'||c==='service-not-allowed')toast('Permita o microfone para ditar.');else if(c==='no-speech')toast('Não ouvi nada.');else if(c!=='aborted')toast('Não consegui ouvir ('+c+').')};
  rec.onend=()=>{if(QA.rec===rec){QA.rec=null;QA.ouvindo=false;qaPinta()}};
  QA.rec=rec;QA.ouvindo=true;qaPinta();
  try{rec.start()}catch(e){QA.rec=null;QA.ouvindo=false;qaPinta()}
}
function qaCampo(campo,valor){QA[campo]=valor;qaRascSalva();qaPinta()}
function qaRepetir(tipo){QA.repetir=tipo?{tipo,...(tipo==='semanal'?{dias:[smDt(smHoje()).getDay()]}:{})}:null;qaRascSalva();qaDesenha()}
function qaRepDia(dia,marcado){if(QA.repetir?.tipo!=='semanal')return;const dias=new Set(QA.repetir.dias);marcado?dias.add(dia):dias.delete(dia);QA.repetir={tipo:'semanal',dias:[...dias]};qaRascSalva();qaPinta()}
function qaExtrasHtml(){
  return (qaModoQuando()==='sem'?'':qaLinha(3,'Hora',QA.hora||'Sem hora',`<input id="qa_hora" type="time" aria-label="Hora" value="${esc(QA.hora)}" onchange="qaCampo('hora',this.value)">`))+
    qaLinha(4,'Detalhes',QA.det||'Sem detalhes',`<textarea id="qa_det" class="qa-in" rows="2" aria-label="Detalhes" placeholder="Detalhes opcionais" oninput="QA.det=this.value;qaRascSalva()">${esc(QA.det)}</textarea>`)+
    qaLinha(5,'Lembrete',qaLembretes().find(x=>x[0]===String(QA.lembrete))?.[1]||'Nenhum',qaChips('lembrete',qaLembretes(),String(QA.lembrete)));
}
const qaLembretes=()=>[['','Nenhum'],['0','Na hora'],['15','15 min antes'],['60','1 h antes']];
function qaTipos(){
  const tipos=[...SM_TIPOS0,...smTipos().filter(t=>!SM_TIPOS0.some(x=>x.id===t.id))];
  return tipos.flatMap(t=>{const atual=smTipos().find(x=>x.id===t.id)||t;return [[t.id,t.id==='tarefas'?'Tarefa':atual.nome],...(atual.subs||[]).map(s=>[t.id+'|'+s,atual.nome+' › '+s])]});
}
function qaCor(tipo){
  const id=tipo.split('|')[0],fixas={tarefas:'#DDF5E8',estudo:'#DCEBFF',ferramenta:'#FFF1C2'};
  const i=smTipos().filter(t=>!fixas[t.id]).findIndex(t=>t.id===id);
  return fixas[id]||['#FFE4D6','#FFE0EC','#E9E3FF'][Math.max(0,i)%3];
}
function qaChips(campo,opcoes,valor){return `<div class="qa-chips" role="group" aria-label="${({area:'Tipo',quando:'Quando',lembrete:'Lembrete',urg:'Urgente'})[campo]}">${opcoes.map(([v,n])=>`<button type="button" class="qa-chip" data-campo="${campo}" data-valor="${esc(v)}" ${campo==='area'?`style="--qa-cor:${qaCor(v)}"`:''} aria-pressed="${v===valor}" onclick="qaEscolhe('${campo}',this.dataset.valor,true)">${esc(n)}</button>`).join('')}</div>`}
function qaLinha(n,nome,resumo,conteudo){return `<section class="qa-passo ${QA.passo===n?'atual':''}" data-passo="${n}" ${n>QA.alcance?'hidden':''}>
  ${QA.passo===n?`<div class="sm-lbl">${nome}</div>${conteudo}`:`<button type="button" class="qa-resumo" onclick="qaPasso(${n})"><span>${nome}</span><b>${esc(resumo)}</b></button>`}</section>`}
const qaModoQuando=()=>QA.diasAberto||QA.dias.length?'varios':QA.calAberto||dataTarefaValida(QA.quando)?'data':'sem';
function qaEscolhe(campo,valor,avancar=false){
  if(campo==='quando'){
    QA.quandoManual=true;
    QA.calAberto=valor==='data';QA.diasAberto=valor==='varios';
    if(valor!=='varios')QA.dias=[];
    QA.quando=valor==='data'?(dataTarefaValida(QA.quando)?QA.quando:QA.calCursor||smHoje()):'';
    QA.calCursor=QA.quando||QA.calCursor||smHoje();
  }else QA[campo]=campo==='urg'?valor==='sim':valor;
  qaRascSalva();
  if(avancar&&(campo!=='quando'||valor==='sem'))qaPasso(QA.passo+1);
  else qaDesenha(campo==='quando'&&valor!=='sem'?'cal':null);
}
function qaPasso(n){if(n===3&&qaModoQuando()==='sem')n=QA.passo>3?2:4;QA.passo=Math.max(0,Math.min(5,n));QA.alcance=Math.max(QA.alcance,QA.passo);qaDesenha()}
function qaCalendario(){
  const multi=qaModoQuando()==='varios',cur=QA.calCursor||smHoje(),d=smDt(cur),primeiro=dKey(+new Date(d.getFullYear(),d.getMonth(),1,12)),ini=smDom(primeiro);
  return `<div class="qa-cal"><div class="row"><button type="button" class="qa-chip" aria-label="Mês anterior" onclick="qaCalMes(-1)">‹</button><b>${smMES[d.getMonth()]} ${d.getFullYear()}</b><button type="button" class="qa-chip" aria-label="Próximo mês" onclick="qaCalMes(1)">›</button></div>
    <div class="qa-cg" role="group" aria-label="Calendário; setas mudam o dia">${smDOW.map(x=>`<span class="qa-ch">${x}</span>`).join('')}${Array.from({length:42},(_,i)=>{const iso=smMais(ini,i),sel=multi?QA.dias.includes(iso):iso===QA.quando;return `<button type="button" class="qa-cd ${iso.slice(0,7)!==cur.slice(0,7)?'fora':''} ${sel?'cur':''}" data-cal="${iso}" tabindex="${iso===cur?0:-1}" aria-label="${iso}" aria-pressed="${sel}" onclick="${multi?'qaMultiDia':'qaCalDia'}(this.dataset.cal,true)">${+iso.slice(8)}</button>`}).join('')}</div>
    <button type="button" class="qa-chip" onclick="qaPasso(3)">${multi?'Usar dias · '+QA.dias.length:'Usar data · '+qaDM(QA.quando)}</button></div>`;
}
function qaCalDia(iso,avancar=false){QA.quandoManual=true;QA.calCursor=iso;QA.quando=iso;QA.dias=[];qaRascSalva();avancar?qaPasso(3):qaDesenha('cal')}
function qaCalMes(n){const d=smDt(QA.calCursor||smHoje());QA.calCursor=dKey(+new Date(d.getFullYear(),d.getMonth()+n,1,12));qaDesenha('cal')}
function qaMultiDia(iso){QA.quandoManual=true;QA.diasAberto=true;QA.calCursor=iso;const i=QA.dias.indexOf(iso);if(i<0)QA.dias.push(iso);else QA.dias.splice(i,1);QA.quando='';qaRascSalva();qaDesenha('cal')}
function qaSubHtml(){return QA.subtarefas.map((s,i)=>`<input class="qa-in" aria-label="Subtarefa ${i+1}" placeholder="Subtarefa ${i+1}" value="${esc(s)}" oninput="QA.subtarefas[${i}]=this.value;qaRascSalva()">`).join('')}
function qaSubNova(){QA.subtarefas.push('');qaRascSalva();const el=document.getElementById('qa_subs');if(el){el.innerHTML=qaSubHtml();el.lastElementChild?.focus()}}
function qaHtml(){
  const modo=qaModoQuando(),tipo=qaTipos().find(x=>x[0]===QA.area)?.[1]||QA.area;
  const quando=QA.dias.length?QA.dias.map(qaDM).join(', '):dataTarefaValida(QA.quando)?qaDM(QA.quando):'Sem data';
  return `<div class="qa-caixa" role="dialog" aria-modal="true" aria-label="Nova tarefa"><div class="row"><b>Nova tarefa</b><span style="flex:1"></span>${qaVozAPI()?'<button type="button" id="qa_mic" class="qa-chip" onclick="qaVoz()" aria-label="Falar a tarefa">🎤</button>':''}<button type="button" class="qa-chip" onclick="qaFecha()" aria-label="Fechar">✕</button></div>
    <div class="qa-corpo">${qaLinha(0,'Tarefa',QA.texto||'Escreva a tarefa',`<input id="qa_in" class="qa-in" placeholder="O que você precisa fazer?" value="${esc(QA.texto)}" oninput="qaTxt(this.value)" ondblclick="qaSubNova()" autocomplete="off" enterkeyhint="done" aria-label="Tarefa"><div id="qa_subs">${qaSubHtml()}</div>`)}
    ${qaLinha(1,'Tipo',tipo,qaChips('area',qaTipos(),QA.area)+`<div class="qa-novo"><input id="qa_tn" aria-label="Nome do novo tipo" placeholder="Novo tipo (opcional)"><button type="button" class="qa-chip" onclick="qaTipoCria()">Criar tipo</button></div>`)}
    ${qaLinha(2,'Quando',quando,qaChips('quando',[['sem','Sem data'],['data','Data'],['varios','Vários dias']],modo)+(modo==='data'||modo==='varios'?qaCalendario():''))}
    ${qaExtrasHtml()}</div>
    <div class="qa-rodape"><button type="button" class="b" onclick="qaSalvar()">Salvar</button><button type="button" class="qa-chip" onclick="qaPasso(QA.passo+1)" ${QA.passo===5?'hidden':''}>Próximo ↓</button><button type="button" class="qa-chip" onclick="qaLimpa()">Limpar</button></div>
    <div class="qa-dica">↑ ↓ passos · ← → escolhem · Enter salva · Esc fecha</div></div>`;
}
function qaDesenha(foco){
  let el=document.getElementById('qa');
  if(!el){el=document.createElement('div');el.id='qa';el.className='qa-fundo';el.onclick=e=>{if(e.target===el)qaFecha()};document.body.appendChild(el)}
  el.innerHTML=qaHtml();
  qaAjustaTela();
  const atual=el.querySelector('.qa-passo.atual');
  const i=foco==='cal'?el.querySelector(`[data-cal="${QA.calCursor}"]`):atual&&(atual.querySelector('input:not(#qa_tn),textarea')||atual.querySelector('[aria-pressed="true"]')||atual.querySelector('button'));
  if(i){i.focus();if(i.id==='qa_in')i.setSelectionRange(i.value.length,i.value.length)}
}
function qaAjustaTela(){
  const el=document.getElementById('qa'),v=window.visualViewport;if(!el||!v)return;
  el.style.height=v.height+'px';el.style.top=v.offsetTop+'px';el.style.bottom='auto';el.style.setProperty('--qa-altura',v.height+'px');
}
window.visualViewport?.addEventListener('resize',qaAjustaTela);
window.visualViewport?.addEventListener('scroll',qaAjustaTela);
function qaTecla(e){
  const k=e.key,alvo=e.target||{};
  if(k==='Escape'){e.preventDefault();qaFecha();return}
  if(k==='Tab'){
    const el=document.getElementById('qa');if(!el)return;
    const campos=[...el.querySelectorAll('button,input,select,textarea,a[href],[tabindex]')].filter(x=>!x.disabled&&x.tabIndex>=0&&!x.closest('[hidden]')&&x.getClientRects().length);
    e.preventDefault();const i=campos.indexOf(document.activeElement),n=campos.length;
    if(n)campos[i<0?(e.shiftKey?n-1:0):(i+(e.shiftKey?-1:1)+n)%n].focus();return;
  }
  if(alvo.dataset?.cal&&(k===' '||k==='Enter')){e.preventDefault();if(qaModoQuando()==='varios')qaMultiDia(alvo.dataset.cal);else qaCalDia(alvo.dataset.cal,true);return}
  if(k==='Enter'&&!e.isComposing){if(alvo.tagName==='BUTTON')return;e.preventDefault();qaSalvar();return}
  if(alvo.id==='qa_tn'&&k.startsWith('Arrow'))return;
  if(alvo.dataset?.cal&&['ArrowLeft','ArrowRight','ArrowUp','ArrowDown'].includes(k)){
    e.preventDefault();const dia=smMais(alvo.dataset.cal,({ArrowLeft:-1,ArrowRight:1,ArrowUp:-7,ArrowDown:7})[k]);if(qaModoQuando()==='varios'){QA.calCursor=dia;qaDesenha('cal')}else qaCalDia(dia);return;
  }
  if(k==='ArrowDown'||k==='ArrowUp'){e.preventDefault();qaPasso(QA.passo+(k==='ArrowDown'?1:-1));return}
  if(k==='ArrowLeft'||k==='ArrowRight'){
    if(/^(INPUT|TEXTAREA)$/.test(alvo.tagName)||alvo.isContentEditable)return;
    const c=({1:'area',2:'quando',5:'lembrete'})[QA.passo];if(!c)return;
    const ops=c==='area'?qaTipos():c==='quando'?[['sem'],['data'],['varios']]:c==='urg'?[[''],['sim']]:qaLembretes();
    const valor=c==='quando'?qaModoQuando():c==='urg'?QA.urg?'sim':'':String(QA[c]);
    const i=Math.max(0,ops.findIndex(x=>x[0]===valor)),j=(i+(k==='ArrowRight'?1:-1)+ops.length)%ops.length;
    e.preventDefault();qaEscolhe(c,ops[j][0]);
  }
}
window.addEventListener('keydown',e=>{
  if(!QA.on){if(e.altKey&&!e.ctrlKey&&(e.code==='Key'+KEY('qa').toUpperCase()||e.code==='Digit'+KEY('qa'))&&(['hoje','semana','tarefas','notas'].includes(tela))){e.preventDefault();e.stopImmediatePropagation();tela==='notas'&&typeof ntAbre==='function'?ntAbre():qaAbre()}return}
  e.stopImmediatePropagation();
  qaTecla(e);
},true);
// botão flutuante "+" (celular e mouse) nas abas Hoje e Semana — chamado a cada render
function qaBotao(){let b=document.getElementById('qa_fab');const fcMov=tela==='fc'&&matchMedia('(max-width:600px)').matches,ver=['hoje','semana','tarefas','notas'].includes(tela)||fcMov;   // 1.84.0: no celular o + também cria flashcard (abre "Adicionar cartão")
  if(!b){b=document.createElement('button');b.id='qa_fab';b.className='qa-fab';b.textContent='+';b.onclick=()=>tela==='fc'?(fcSec.add=true,render(),document.getElementById('fc_t')?.closest('details')?.scrollIntoView({behavior:'smooth',block:'start'})):tela==='notas'&&typeof ntAbre==='function'?ntAbre():qaAbre();document.body.appendChild(b)}
  const nome=tela==='fc'?'Novo flashcard':tela==='notas'?'Nova nota (Alt+A)':'Nova tarefa (Alt+A)';b.title=nome;b.setAttribute('aria-label',nome);   // na aba Notas o + cria nota (05/11/2026)
  b.style.display=ver?'':'none'}

// Tab = próxima aba (à direita), Shift+Tab = anterior (à esquerda), em volta. Pedido do Artur, 22/10/2026.
// (Alt+Tab não chega ao navegador: o Windows usa para trocar de janela.) Não age ao digitar num campo,
// com o zoom aberto nem na tela de Nova tarefa (Alt+A). Na questão também troca de aba (pedido do Artur, 22/10/2026).
window.addEventListener('keydown',e=>{
  if(e.key!=='Tab'||e.ctrlKey||e.metaKey||e.altKey)return;
  if(typeof QA!=='undefined'&&QA.on)return;
  const t=e.target;if(/INPUT|SELECT|TEXTAREA/.test(t.tagName)||t.isContentEditable)return;
  const z=document.getElementById('zoom');if(z&&!z.hidden)return;
  const o=tabsOrdenadas().map(x=>x[0]);if(!o.length)return;
  const ativa=tela==='quiz'?'questoes':tela==='fim'?'estudar':tela==='rt'?'hoje':tela==='fcstudy'?'fc':tela;
  let i=o.indexOf(ativa);if(i<0)i=0;
  e.preventDefault();go(o[(i+(e.shiftKey?-1:1)+o.length)%o.length]);
});


// Teclado na aba Semana (pedido do Artur, 22/10/2026): ao abrir, o cartão "Hoje" já vem selecionado;
// ↑/↓ andam pelas tarefas de hoje e, passando da última, pelas da célula "Sem data"; Enter conclui/desmarca, F apaga, Esc solta.
// Clique numa tarefa = seleciona (atalhos valem); clique de novo no texto = edita. Clique no vazio da célula Tarefas = seleciona a célula
// (pedido do Artur, 24/10/2026). SMK.id = tarefa selecionada fora de Hoje/Tarefas (outros dias); SMK.cel = célula sem tarefa marcada.
const SMK={on:false,i:-1,id:null,cel:'hoje'};
function smkIni(){SMK.on=true;SMK.i=-1;SMK.id=null;SMK.cel='hoje'}
const smkItens=dia=>smVisiveis(dia);
const smkNh=()=>smkItens(smDiaAtual()).length;
const smkLinhas=()=>[...document.querySelectorAll('#app .sm-row[data-tid]')].filter(r=>r.getClientRects().length);
function smkSelecionada(id){if(!SMK.on)return false;if(SMK.id)return SMK.id===id;const x=smkLista()[SMK.i];return !!x&&x.id===id}
function smkSeleciona(id){const i=smkLista().findIndex(t=>t.id===id);SMK.on=true;SMK.cel=null;if(i>=0){SMK.i=i;SMK.id=null}else{SMK.i=-1;SMK.id=id}smkPinta()}
function smkLista(){
  if(tela!=='tarefas')return [...smkItens(smDiaAtual()),...smkItens('sem')];
  return [...new Set(smkLinhas().map(r=>r.dataset.tid))].map(smTar).filter(Boolean);
}
function smkPinta(){if(tela!=='tarefas')return;const c=document.querySelector('#app .sm-hoje1'),d=document.querySelector('#app .sm-sd');
  const rh=c?[...c.querySelectorAll('.sm-grp .sm-row')]:[],linhas=smkLinhas(),rows=smkLista().map(t=>linhas.find(r=>r.dataset.tid===t.id));
  const naSd=SMK.i<0?SMK.cel==='sd':SMK.i>=rh.length,cel=SMK.on&&!SMK.id;
  if(c)c.classList.toggle('kbsel',cel&&!naSd);if(d)d.classList.toggle('kbsel',cel&&naSd);
  document.querySelectorAll('#app .sm-row.kbsel').forEach(r=>r.classList.remove('kbsel'));
  rows.forEach((r,i)=>{if(cel&&i===SMK.i)r.classList.add('kbsel')});
  if(SMK.on&&SMK.id)linhas.forEach(r=>{if(r.dataset.tid===SMK.id)r.classList.add('kbsel')});
  const r=SMK.id?document.querySelector('#app .sm-row.kbsel'):rows[SMK.i];if(SMK.on&&r)r.scrollIntoView({block:'nearest'})}
window.addEventListener('keydown',e=>{
  if(tela!=='tarefas'||!SMK.on||e.ctrlKey||e.metaKey||e.altKey)return;
  if(typeof QA!=='undefined'&&QA.on)return;
  const t=e.target;if(t&&(/INPUT|SELECT|TEXTAREA/.test(t.tagName)||t.isContentEditable))return;
  if(t?.closest?.('button,a,label'))return;
  const z=document.getElementById('zoom');if(z&&!z.hidden)return;
  const L=smkLista(),n=L.length,k=e.key;
  if(k==='ArrowDown'||k==='ArrowUp'){if(!n)return;e.preventDefault();const de=SMK.id?-1:SMK.i;
    SMK.i=SMK.cel==='sd'&&de<0&&k==='ArrowDown'?Math.min(n-1,smkNh()):k==='ArrowDown'?Math.min(n-1,de+1):Math.max(0,de-1);SMK.id=null;SMK.cel=null;smkPinta();return}
  if(k==='Escape'){SMK.on=false;SMK.id=null;smkPinta();return}
  const x=SMK.id?L.find(t=>t.id===SMK.id):L[SMK.i];if(!x)return;
  if(k==='Enter'){e.preventDefault();smCheck(x.id,!x.feito);return}
  if(keyIs(e,'smdel')){e.preventDefault();
    smMudar(d=>{d.tarefas=d.tarefas.filter(y=>y.id!==x.id)},'excluiu item');if(SMK.id){SMK.id=null;SMK.on=false;smkPinta()}else SMK.i=Math.min(SMK.i,n-2);toast('Item apagado')}
});
// clique fora do cartão de hoje e da célula "Sem data" solta a seleção do teclado
document.addEventListener('pointerdown',e=>{if(tela==='tarefas'&&SMK.on&&!e.target.closest('.sm-hoje1,.sm-sd,.sm-row[data-tid]')){SMK.on=false;SMK.id=null;smkPinta()}},true);
// clique numa tarefa (fora do texto, do check e dos botões) seleciona; clique no vazio de Hoje/Tarefas seleciona a célula
document.addEventListener('click',e=>{if(tela!=='tarefas')return;const t=e.target;if(!t.closest||t.closest('input,select,textarea,button,a,label,.sm-add,.sm-det,[contenteditable]'))return;
  const r=t.closest('.sm-row[data-tid]');if(r){if(!smkSelecionada(r.dataset.tid))smkSeleciona(r.dataset.tid);return}
  const cel=t.closest('.sm-hoje1,.sm-sd');if(cel){SMK.on=true;SMK.i=-1;SMK.id=null;SMK.cel=cel.classList.contains('sm-sd')?'sd':'hoje';smkPinta()}});


// ===== EVENTOS DO DIA (pedido do Artur, 23/10/2026): selos como BR/HSI, largura toda da célula =====
// dias[iso].ev = [{id, t, c}] · c = cor (roxo, azul, laranja, rosa, turquesa, cinza). Criar/apagar no painel do dia.
const SM_EVC=[['roxo','Roxo'],['azul','Azul'],['laranja','Laranja'],['rosa','Rosa'],['turquesa','Turquesa'],['cinza','Cinza']];
const SM_AGENDA_TIPOS=['br','norte','hsi','br-manha','almoco','estagio','cobre-pos'];
const smEvL=iso=>{const manuais=smDia(iso).ev||[];return [...manuais,...dedupeAgenda(SM.agenda||[],[...manuais,{t:smDia(iso).agenda}],iso).map(e=>({t:e.titulo,tipo:e.tipo,c:SM_AGENDA_TIPOS.includes(e.tipo)?'escala-'+e.tipo:'escala',leitura:true,inicio:e.inicio,fim:e.fim,diaInteiro:e.diaInteiro,local:e.local}))].filter(e=>!smPlantao(e))};
const smEvs=iso=>smEvL(iso).map(v=>`<span class="sm-ev c-${esc(v.c||'roxo')}" title="${esc(v.t+(v.leitura?' · escala automática (somente leitura)':''))}">${esc(v.t)}${v.leitura?`<small>${v.diaInteiro?'Dia inteiro':esc(String(v.inicio).slice(11,16)+(v.fim?' – '+String(v.fim).slice(11,16):''))}${v.local?' · '+esc(v.local):''}</small>`:''}</span>`).join('');
function smEvEditor(iso){
  const c=SM.evc||'roxo';
  return `<div class="row sm-evr"><span class="sm-lbl">Eventos</span>${smEvL(iso).map(v=>`<span class="sm-ev c-${esc(v.c||'roxo')} sm-evx">${esc(v.t)}${v.leitura?'<small>Escala · somente leitura</small>':`<button onclick="smEvDel('${iso}','${v.id}')" aria-label="Apagar evento">×</button>`}</span>`).join('')}
   <input id="sm_ev_${iso}" placeholder="Novo evento (ex.: Aniversário, Prova USG)" onkeydown="if(event.key==='Enter')smEvAdd('${iso}')" style="flex:1 1 180px;min-width:0" aria-label="Novo evento">
   <span class="sm-evcs">${SM_EVC.map(([k,n])=>`<button type="button" class="sm-evc c-${k}" aria-pressed="${c===k}" title="${n}" aria-label="${n}" onclick="smEvCor('${k}',this)"></button>`).join('')}</span>
   <button class="b s" onclick="smEvAdd('${iso}')">+ evento</button></div>`;
}
function smEvCor(c,b){SM.evc=c;b.parentElement.querySelectorAll('.sm-evc').forEach(x=>x.setAttribute('aria-pressed',String(x===b)))}
function smEvAdd(iso){
  const i=document.getElementById('sm_ev_'+iso),t=(i&&i.value||'').trim();if(!t){toast('Escreva o evento.');return}
  const ev={id:smId(),t,c:SM.evc||'roxo'};
  smMudar(d=>{const x=d.dias[iso]=d.dias[iso]||{};x.ev=x.ev||[];if(!x.ev.some(y=>y.id===ev.id))x.ev.push(ev)},'evento do dia');
}
function smEvDel(iso,id){smMudar(d=>{const x=d.dias[iso];if(x&&x.ev){x.ev=x.ev.filter(y=>y.id!==id);if(!x.ev.length)delete x.ev}},'apagou evento')}

// ===== ARRASTAR TAREFA PARA OUTRO DIA (pedido do Artur, 23/10/2026) =====
// Na aba Semana: mouse inicia ao mover >4 px; toque segura ~120 ms antes de mover e soltar
// num dia do calendário (grade ou lista), no cartão Hoje, na célula Tarefas (sem data) ou numa coluna da semana.
const SMD_HOLD=300;let SMD=null,smdEngole=0;
function smMover(id,dia){
  const t=smTar(id);if(!t||t.dia===dia)return;
  smMudar(d=>{const x=d.tarefas.find(y=>y.id===id);if(!x||x.dia===dia)return;
    if(x.grupo&&d.tarefas.some(y=>y.id!==id&&y.grupo===x.grupo&&y.dia===dia)){d.tarefas=d.tarefas.filter(y=>y.id!==id);return}   // o mesmo item já está nesse dia
    x.dia=dia;x.ordem=100+d.tarefas.filter(y=>y.dia===dia).length},'moveu item');
  toast(dia==='sem'?'Foi para Tarefas (sem data)':dia===smHoje()?'Foi para hoje':'Foi para '+smRotL(dia));
}
// Soltar no grupo muda só esta tarefa, pela mesma fila/retentativa da edição.
function smSolta(id,alvo,ref){
  const t=smTar(id);if(!t||!alvo?.drop)return false;
  const dia=alvo.drop,area=alvo.area,sub=alvo.sub||'';
  if(area!=null&&((t.area||'estudo')!==area||(t.sub||'')!==sub)){
    smMudar(d=>{const x=d.tarefas.find(y=>y.id===id);if(!x)return;
      x.area=area;if(sub)x.sub=sub;else delete x.sub;
      // Preserva os outros campos, inclusive recorrência, notas e anexos.
      x.dia=dia;
      const l=ordenarTarefas(d.tarefas.filter(y=>y.id!==id&&y.dia===dia&&(y.area||'estudo')===area&&(y.sub||'')===sub));
      const i=ref?l.findIndex(y=>y.id===ref):-1;l.splice(i<0?l.length:i,0,x);
      l.forEach((y,n)=>{y.ordem=(n+1)*10});
    },'editou tipo do item');return true;
  }
  if(t.dia===dia)return ref?smReordena(id,ref):false;
  smMover(id,dia);return true;
}
function smdAlvo(x,y){const el=document.elementFromPoint(x,y);return el&&el.closest&&el.closest('[data-drop]')}
function smdFim(cancela){
  const d=SMD;if(!d)return;clearTimeout(d.timer);clearInterval(d.auto);SMD=null;
  document.body.classList.remove('smd-on');document.querySelectorAll('.smd-alvo').forEach(e=>e.classList.remove('smd-alvo'));
  if(!d.ativo)return;d.g&&d.g.remove();smdEngole=1;setTimeout(()=>{smdEngole=0},80);
  document.querySelectorAll('.smd-linha').forEach(e=>e.classList.remove('smd-linha'));
  if(!cancela){const z=smdAlvo(d.cx,d.cy),tr=smdLinha(d);if(z)smSolta(d.id,z.dataset,tr);if(navigator.vibrate)try{navigator.vibrate(12)}catch(e){}}
}
function smdPos(){
  const d=SMD;if(!d||!d.ativo)return;d.g.style.transform=`translate(${d.cx-d.dx}px,${d.cy-d.dy}px)`;
  const z=smdAlvo(d.cx,d.cy);if(z!==d.z){d.z&&d.z.classList.remove('smd-alvo');z&&z.classList.add('smd-alvo');d.z=z}
  const tr=smdLinha(d);document.querySelectorAll('.smd-linha').forEach(e=>{if(e.dataset.tid!==tr)e.classList.remove('smd-linha')});if(tr)document.querySelectorAll(`#app .sm-row[data-tid="${tr}"]`).forEach(e=>e.classList.add('smd-linha'));
}
function smdComeca(){
  const d=SMD;if(!d)return;const r=document.querySelector(`.sm-row[data-tid="${d.id}"]`)||d.r,b=r.getBoundingClientRect();d.ativo=true;
  d.g=r.cloneNode(true);d.g.className+=' smd-g';d.g.style.cssText=`width:${b.width}px;left:0;top:0`;d.dx=d.x0-b.left;d.dy=d.y0-b.top;document.body.appendChild(d.g);
  document.body.classList.add('smd-on');try{getSelection().removeAllRanges()}catch(e){}
  if(navigator.vibrate)try{navigator.vibrate(25)}catch(e){}
  smdPos();
  d.auto=setInterval(()=>{const h=innerHeight;if(d.cy<70)scrollBy(0,-16);else if(d.cy>h-70)scrollBy(0,16);
    const q=document.getElementById('sm_quadro');if(q){const b=q.getBoundingClientRect();if(d.cy>=b.top&&d.cy<=b.bottom){if(d.cx<b.left+38)q.scrollLeft-=8;else if(d.cx>b.right-38)q.scrollLeft+=8}}smdPos()},16);
}
document.addEventListener('pointerdown',e=>{
  if(SMD||tela!=='tarefas'||(e.pointerType==='mouse'&&e.button!==0))return;
  const alca=e.target.closest&&e.target.closest('.sm-arrastar'),r=alca&&alca.closest('.sm-row[data-tid]');if(!r)return;
  SMD={r,id:r.dataset.tid,x0:e.clientX,y0:e.clientY,cx:e.clientX,cy:e.clientY,pid:e.pointerId,mouse:e.pointerType==='mouse',ativo:false};if(!SMD.mouse)SMD.timer=setTimeout(smdComeca,SMD_HOLD);
},true);
document.addEventListener('pointermove',e=>{
  const d=SMD;if(!d||e.pointerId!==d.pid)return;
  if(!d.ativo){const dist=Math.hypot(e.clientX-d.x0,e.clientY-d.y0);if(d.mouse&&dist>4){d.cx=e.clientX;d.cy=e.clientY;smdComeca()}else{if(!d.mouse&&dist>8)smdFim(true);return}}   // toque antes do prazo = rolagem normal
  e.preventDefault();d.cx=e.clientX;d.cy=e.clientY;smdPos();
},{passive:false});
document.addEventListener('pointerup',e=>{if(SMD&&e.pointerId===SMD.pid)smdFim(false)});
document.addEventListener('pointercancel',e=>{if(SMD&&e.pointerId===SMD.pid)smdFim(true)});
document.addEventListener('keydown',e=>{if(e.key==='Escape'&&SMD)smdFim(true)});
document.addEventListener('touchmove',e=>{if(SMD&&SMD.ativo)e.preventDefault()},{passive:false});
document.addEventListener('selectstart',e=>{if(SMD&&(!e.target.isContentEditable||SMD.ativo))e.preventDefault()});
document.addEventListener('contextmenu',e=>{if(SMD)e.preventDefault()});
document.addEventListener('click',e=>{if(smdEngole){smdEngole=0;e.stopPropagation();e.preventDefault()}},true);

// ===== ORDEM DAS TAREFAS (pedido do Artur, 03/11/2026) =====
// Alt+↑/↓ na tarefa selecionada, ou arrastar sobre outra tarefa do mesmo dia. A prioridade continua vindo antes da ordem.
function smdLinha(d){const el=document.elementFromPoint(d.cx,d.cy),r=el&&el.closest&&el.closest('.sm-row[data-tid]');if(!r||r.dataset.tid===d.id)return null;const a=smTar(d.id),b=smTar(r.dataset.tid);return a&&b?b.id:null}
function smReordena(id,ref,k){
  const t=smTar(id);if(!t)return false;const l=smItensDe(t.dia).filter(x=>(x.area||'estudo')===(t.area||'estudo')&&(x.sub||'')===(t.sub||'')),i=l.findIndex(x=>x.id===id),j=ref?l.findIndex(x=>x.id===ref):i+k;
  if(i<0||j<0||j>=l.length||i===j)return false;
  const nova=l.filter(x=>x.id!==id);nova.splice(j,0,t);const ordem=new Map(nova.map((x,n)=>[x.id,(n+1)*10])),dia=t.dia;
  smMudar(d=>{d.tarefas.forEach(x=>{if(x.dia===dia&&ordem.has(x.id))x.ordem=ordem.get(x.id)})},'reordenou item');return true;
}
window.addEventListener('keydown',e=>{
  if(tela!=='tarefas'||!SMK.on||SM.ed||!e.altKey||e.ctrlKey||e.metaKey||(e.key!=='ArrowUp'&&e.key!=='ArrowDown'))return;
  if(typeof QA!=='undefined'&&QA.on)return;const t=e.target;if(t&&(/INPUT|SELECT|TEXTAREA/.test(t.tagName)||t.isContentEditable))return;
  const x=SMK.id?smTar(SMK.id):smkLista()[SMK.i];if(!x)return;e.preventDefault();e.stopImmediatePropagation();
  if(smReordena(x.id,null,e.key==='ArrowDown'?1:-1))setTimeout(()=>smkSeleciona(x.id),0);
},true);
// Editor de tarefa: clique fora cancela, Ctrl+Enter salva (pedido do Artur, 03/11/2026)
let smEdEngole=false;
document.addEventListener('pointerdown',e=>{const ed=document.querySelector('.sm-ed');if(!SM.ed||!ed||ed.contains(e.target))return;
  e.preventDefault();e.stopPropagation();smEdEngole=true;setTimeout(()=>{smEdEngole=false},600);smEdFecha()},true);
document.addEventListener('click',e=>{if(smEdEngole){smEdEngole=false;e.preventDefault();e.stopPropagation()}},true);
document.addEventListener('keydown',e=>{if(SM.ed&&document.querySelector('.sm-ed')&&e.ctrlKey&&!e.altKey&&e.key==='Enter'){e.preventDefault();e.stopPropagation();smSalvar()}},true);

// Atalhos do ícone (?acao=tarefa | voz | ri). Nova tarefa abre NA HORA (usa o calendário guardado no aparelho; não espera o GitHub
// nem as questões); se o calendário nunca foi carregado, o texto fica de rascunho e grava quando chegar. RI do dia espera os dados.
let smSyncResolve;
const smSyncCarga=new Promise(resolve=>{smSyncResolve=resolve});
function smAtalhosInicia(){
  const url=new URL(location.href),acao=url.searchParams.get('acao'),r=qaRascLer();
  if(r&&r.salvar){smCarga.then(smRascPend);if(!['tarefa','voz','ri'].includes(acao))return}   // tarefa digitada antes do app abrir (shim.js)
  if(!['tarefa','voz','ri'].includes(acao)){
    if(r&&r.aberto&&!r.salvar&&(r.texto||'').trim())setTimeout(()=>{if(!QA.on)qaAbre()},0);   // app recarregou/atualizou com a Nova tarefa aberta: reabre
    return;
  }
  url.searchParams.delete('acao');history.replaceState(history.state,'',url.pathname+url.search+url.hash);
  if(acao==='ri'){
    Promise.all([smCarga,smSyncCarga]).then(()=>{
      if(!SM.d){toast('Não foi possível carregar o calendário. Reabra o atalho quando houver conexão.');return}
      iniciaRI();
    });
    return;
  }
  go('semana');
  const abre=()=>{qaAbre();if(acao==='voz'&&qaVozAPI())qaVoz()};
  if(r&&r.salvar){smCarga.then(()=>SM.fila).then(abre);return}
  abre();
}

// ---- Ponte com o app Android (widgets e notificações; repo banco-cbr-android) ----
// Só age dentro do app Android (window.BCBRNativo). Manda um resumo quando muda, a cada 20 s e ao sair do app.
let smNatUlt='';
function smNativoResumo(){
  if(!SM.d)return null;const hj=smHoje();
  const tp=t=>t.area==='estudo'||t.area==='ferramenta'?t.area:'tarefas';
  const it=t=>({id:String(t.id),texto:tituloTarefa(t.texto),tipo:tp(t),feito:!!t.feito,urg:!!t.urg});
  const lista=d=>smItensDe(d).map(it).sort((a,b)=>(b.urg-a.urg));
  const dias={};for(let i=-7;i<=35;i++){const d=smMais(hj,i),x=smDia(d),m=smMetaDe(d);
    dias[d]={noite:smNoite(d)||'',ev:smEvL(d).map(v=>v.t||''),agenda:x.agenda||'',meta:m||0,feito:smQ(d).n,tipoDia:smTipo(d)};}
  return {geradoEm:new Date().toISOString(),hoje:hj,tarefasHoje:lista(hj),tarefasSem:lista('sem'),dias,mes:hj.slice(0,7)};
}
function smNativo(forca){
  smNativoTarefas();
  try{if(!window.BCBRNativo)return;const r=smNativoResumo();if(!r)return;
    const s=JSON.stringify({...r,geradoEm:''});if(!forca&&s===smNatUlt)return;smNatUlt=s;window.BCBRNativo.dados(JSON.stringify(r))}catch(e){console.warn('ponte Android',e)}
}
// No app Android: topo mostra a versão do site e a do APK (BCBRNativo.versao), para saber se o app atualizou.
try{const B=window.BCBRNativo,v=document.querySelector('.brand .versao');if(B&&typeof B.versao==='function'&&v)v.textContent='site '+(window.BCBR_VERSAO||'')+' · app '+B.versao()}catch(e){}
if(window.BCBRNativo){setInterval(()=>smNativo(),20000);document.addEventListener('visibilitychange',()=>{if(document.hidden)smNativo(true)});setTimeout(()=>smNativo(true),4000)}

// ---- Tarefas criadas pela tela nativa do app Android (sem abrir a WebView) — 1.17.0 ----
// BCBRNativo.pendentes() -> JSON [{id, texto, criadoEm, voz, tipo?}] · cada texto passa por interpretarTarefa;
// tipo 'ideia' (widget Ideia, APK 1.3) entra pela caixa, como tarefa Ferramenta sem data com o texto inteiro nos detalhes · BCBRNativo.confirmar(JSON de ids).
// Ids já importados ficam em localStorage (não duplica se o app nativo reenviar). Tolera a ponte sem esses métodos.
const SM_NAT_IMP='bcbr_nat_importados';
let smNatBusy=false;
function smNativoImporta(){
  try{
    const B=window.BCBRNativo;if(!B||typeof B.pendentes!=='function'||smNatBusy)return;
    if(!SM.d){smCarga.then(()=>{if(SM.d)smNativoImporta()});return}
    let lista=JSON.parse(B.pendentes()||'[]');if(!Array.isArray(lista)||!lista.length)return;
    let jaImp=[];try{jaImp=JSON.parse(localStorage.getItem(SM_NAT_IMP)||'[]')}catch(e){}
    const ids=[],gravacoes=[];smNatBusy=true;
    lista.forEach(p=>{
      if(!p||p.id==null)return;const id=String(p.id);ids.push(id);if(jaImp.includes(id))return;
      if(p.tipo==='concluir'){
        const tarefa=smTar(String(p.tarefa));if(!tarefa){ids.pop();return}
        gravacoes.push(smCheck(String(p.tarefa),true,true));
      }else{const t=String(p.texto||'').trim();if(t&&p.tipo==='ideia'){smIdeiaNova=true}else if(t){const nv=smCriaDeTexto(t,{nativoId:id});if(nv.length)toast('Salvei: '+smResumoNovos(nv))}}
      jaImp.push(id);
    });
    Promise.all([SM.fila,...gravacoes]).then(([, ...resultados])=>{smNatBusy=false;if(resultados.every(Boolean)&&!SM.erro&&ids.length){try{localStorage.setItem(SM_NAT_IMP,JSON.stringify(jaImp.slice(-500)));if(typeof B.confirmar==='function')B.confirmar(JSON.stringify(ids))}catch(e){console.warn('confirmar',e)}}});
  }catch(e){smNatBusy=false;console.warn('ponte Android (pendentes)',e)}
}
// ---- Caixa de ideias (ideias/caixa.md do repo privado) -> tarefas em Ferramenta, sem data ----
// A caixa é a fonte (pedido do Artur, 24/10/2026): cada "- [ ] AAAA-MM-DD HH:MM — texto" vira 1 tarefa (campo ideia = data/hora, não duplica);
// "- [x]" (o Claude no PC fez a ideia) marca a tarefa como concluída. Ideia do widget (APK) só é confirmada e entra pela caixa.
let smIdeiaNova=false,smIdeiasUlt=0;
function smIdeiasLinhas(md){const r=[];String(md||'').split(String.fromCharCode(10)).forEach(l=>{const m=l.trim().match(/^- \[( |x)\] (\d{4}-\d{2}-\d{2} \d{2}:\d{2}) — (.+)$/);if(m&&!/^TESTE/.test(m[3]))r.push({feita:m[1]==='x',chave:m[2],texto:m[3].trim()})});return r}
async function smIdeiasSync(forca){
  if(!forca&&Date.now()-smIdeiasUlt<60000)return;smIdeiasUlt=Date.now();
  try{await smCarga;if(!SM.d)return;
    const f=await BCBR.api(`/repos/${BCBR.REPO}/contents/ideias/caixa.md`);const linhas=smIdeiasLinhas(smDec(f.content));
    // 1.19.4: a caixa só acrescenta. Ideia já importada nunca volta: concluída ou apagada por ele na aba fica assim
    // (antes "- [ ]" na caixa desmarcava a tarefa concluída e recriava a apagada). "- [x]" ainda conclui.
    const vistas=new Set(SM.d.ideiasVistas||SM.d.tarefas.filter(y=>y.ideia).map(y=>y.ideia));
    const muda=x=>{const t=SM.d.tarefas.find(y=>y.ideia===x.chave);return t?(x.feita&&!t.feito):!vistas.has(x.chave)};
    if(!linhas.some(muda)&&SM.d.ideiasVistas)return;
    // 1ª vez: ideias com mais de 2 h já passaram pela aba; se não há tarefa, ele apagou — não recria.
    const velha=x=>Date.now()-new Date(x.chave.replace(' ','T')).getTime()>7200000;
    smMudar(d=>{const v=new Set(d.ideiasVistas||[...d.tarefas.filter(y=>y.ideia).map(y=>y.ideia),...linhas.filter(velha).map(x=>x.chave)]);
      linhas.forEach(x=>{const t=d.tarefas.find(y=>y.ideia===x.chave);
        if(t){if(x.feita)t.feito=true;v.add(x.chave);return}
        if(v.has(x.chave))return;
        v.add(x.chave);const n=smNovos(['sem'],tituloTarefa(tituloIdeia(x.texto)),'ferramenta','',x.texto)[0];n.ideia=x.chave;n.feito=x.feita;d.tarefas.push(n)});
      d.ideiasVistas=[...v].slice(-1000)},'ideias do celular');
  }catch(e){if(e&&e.status!==404)console.warn('caixa de ideias',e)}
}
smIdeiasSync(true);document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='visible')smIdeiasSync()});
setInterval(()=>{if(smIdeiaNova){smIdeiaNova=false;setTimeout(()=>smIdeiasSync(true),12000)}},3000);   // widget acabou de mandar: relê a caixa
if(window.BCBRNativo){smNativoImporta();document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='visible')smNativoImporta()})}

// ===== Semana 1.21: campos opcionais; nenhum dado privado vai para o código público =====
function smMetadados(t){
  const p=t.prioridade==='u'?'':t.prioridade||'',subs=t.subtarefas||[];
  return `<div class="sm-metadados">${p?`<span class="sm-prio sm-prio-${p}">${({u:'U',alta:'Alta',media:'Média',baixa:'Baixa'})[p]}</span>`:''}${t.hora?`<time>${esc(t.hora)}</time>`:''}${subs.length?`<span aria-label="Subtarefas concluídas">${subs.filter(s=>s.feito).length}/${subs.length}</span>`:''}${t.repetir?'<span title="Tarefa recorrente">↻</span>':''}${(t.etiquetas||[]).map(s=>`<span>#${esc(s)}</span>`).join('')}${t.anexos?.length?`<span>${t.anexos.length} anexo(s)</span>`:''}</div>`;
}
function smEdTemData(t,rd={}){return !!t&&(smGrupo(t).length>1&&SM.ed?.esc!=='este'?[...SM.ed.dias].some(dataTarefaValida):dataTarefaValida(rd.dia??t.dia))}
function smExtrasLer(){
  const valor=id=>document.getElementById(id)?.value||'',tipo=valor('sm_ed_rep'),dia=document.getElementById('sm_ed_dia'),temData=dia?dataTarefaValida(dia.value):smEdTemData(smTar(SM.ed?.id));
  return {prioridade:valor('sm_ed_prioridade')||null,hora:temData?(valor('sm_ed_hora')||null):null,lembrete:valor('sm_ed_lembrete')===''?null:+valor('sm_ed_lembrete'),
    repetir:tipo?{tipo,...(tipo==='semanal'?{dias:[...document.querySelectorAll('[name="sm_rep_dia"]:checked')].map(e=>+e.value)}:{})}:null,
    ...(document.getElementById('sm_ed_etiquetas')?{etiquetas:[...new Set(valor('sm_ed_etiquetas').split(/[\s,]+/).map(s=>s.replace(/^#/, '').trim()).filter(Boolean))]}:{})};   // sem campo Etiquetas no editor (1.29.0): mantém as que já existem
}
function smExtrasHtml(t,rd){
  const x={...t,...rd},rep=x.repetir||{},dias=rep.dias||[smDt(dataTarefaValida(t.dia)?t.dia:smHoje()).getDay()];
  const muda=`smRascEdSalva('${t.id}')`;
  return `<div class="sm-extras"><label>Prioridade<select id="sm_ed_prioridade" onchange="${muda}">${[['','Sem prioridade'],['alta','Alta'],['media','Média'],['baixa','Baixa']].map(([v,n])=>`<option value="${v}" ${v===(x.prioridade||'')?'selected':''}>${n}</option>`).join('')}</select></label>
    ${smEdTemData(t,rd)?`<label>Hora<input id="sm_ed_hora" type="time" value="${esc(x.hora||'')}" onchange="${muda}"></label>`:''}
    <label>Lembrete<select id="sm_ed_lembrete" onchange="${muda}">${[['','Nenhum'],['0','Na hora'],['15','15 min antes'],['60','1 h antes']].map(([v,n])=>`<option value="${v}" ${v===String(x.lembrete??'')?'selected':''}>${n}</option>`).join('')}</select></label>
    <label>Repetir<select id="sm_ed_rep" onchange="${muda};render()">${[['','Não repetir'],['diaria','Todo dia'],['uteis','Dias úteis'],['semanal','Toda semana'],['mensal','Todo mês']].map(([v,n])=>`<option value="${v}" ${v===(rep.tipo||'')?'selected':''}>${n}</option>`).join('')}</select></label></div>
    <div class="sm-rep-dias" ${rep.tipo==='semanal'?'':'hidden'}>${[1,2,3,4,5,6,0].map(d=>`<label><input type="checkbox" name="sm_rep_dia" value="${d}" ${dias.includes(d)?'checked':''} onchange="${muda}">${smDOW[d]}</label>`).join('')}</div>
    ${smSubHtml(t)}${smAnexosHtml(t)}<label>Anexar foto ou arquivo (até 3 MB)<input type="file" aria-label="Anexar foto ou arquivo" onchange="smAnexa('${t.id}',this)"></label>`;
}
function smSubHtml(t){
  return `<div class="sm-subtarefas"><b>Subtarefas</b>${(t.subtarefas||[]).map((s,i)=>`<div class="sm-sub"><label><input type="checkbox" ${s.feito?'checked':''} onchange="smSubMarca('${t.id}',${i},this.checked)"><span>${esc(s.texto)}</span></label><button class="sm-tagb" onclick="smSubApaga('${t.id}',${i})" aria-label="Apagar subtarefa">×</button></div>`).join('')}<form onsubmit="smSubAdd(event,'${t.id}')"><input name="texto" aria-label="Nova subtarefa" placeholder="Nova subtarefa" required><button class="sm-tagb" type="submit">+</button></form></div>`;
}
function smSubAdd(e,id){e.preventDefault();const i=e.currentTarget.elements.texto,texto=i.value.trim();if(!texto)return;const sub={id:smId(),texto,feito:false};i.value='';
  smMudar(d=>{const t=d.tarefas.find(t=>t.id===id);if(t){t.subtarefas=t.subtarefas||[];if(!t.subtarefas.some(s=>s.id===sub.id))t.subtarefas.push({...sub})}},'adicionou subtarefa');
}
function smSubMarca(id,i,feito){const sub=smTar(id)?.subtarefas?.[i];if(!sub)return;const sid=sub.id;smMudar(d=>{const l=d.tarefas.find(t=>t.id===id)?.subtarefas||[],s=sid?l.find(s=>s.id===sid):l[i];if(s)s.feito=feito},'marcou subtarefa')}
function smSubApaga(id,i){const sub=smTar(id)?.subtarefas?.[i];if(!sub)return;const sid=sub.id;smMudar(d=>{const t=d.tarefas.find(t=>t.id===id);if(t)t.subtarefas=(t.subtarefas||[]).filter((s,j)=>sid?s.id!==sid:j!==i)},'apagou subtarefa')}
const smAnexoImagem=a=>/^image\/(jpeg|png|gif|webp|avif)$/.test(a.tipo||'');
function smAnexosHtml(t){
  setTimeout(smAnexosMiniaturas,0);
  return `<div class="sm-anexos">${(t.anexos||[]).map((a,i)=>`<button class="sm-anexo sm-tagb" onclick="smAnexoAbre('${t.id}',${i})">${smAnexoImagem(a)?`<img data-anexo-t="${t.id}" data-anexo-i="${i}" alt="Miniatura de ${esc(a.nome)}">`:'📎'}<span>${esc(a.nome)}</span></button>`).join('')}</div>`;
}
async function smAnexa(id,input){
  const file=input.files?.[0];if(!file)return;if(file.size>3*1024*1024){toast('O arquivo deve ter até 3 MB.');input.value='';return}
  input.disabled=true;smRascEdSalva(id);
  try{
    const conteudo=await new Promise((resolve,reject)=>{const r=new FileReader();r.onload=()=>resolve(String(r.result).split(',')[1]);r.onerror=()=>reject(new Error('Falha ao ler arquivo'));r.readAsDataURL(file)});
    const pasta=String(id).replace(/[^a-zA-Z0-9_-]/g,'_'),nome=file.name.replace(/[^a-zA-Z0-9._-]/g,'_'),caminho=`semana/anexos/${pasta}/${smId()}-${nome}`;
    const r=await BCBR.api(`/repos/${BCBR.REPO}/contents/${caminho}`,{method:'PUT',body:JSON.stringify({message:'semana: anexo da tarefa',content:conteudo,branch:'main'})});
    const anexo={id:smId(),nome:file.name,caminho,sha:r.content.sha,tipo:file.type,tamanho:file.size};
    const ok=await smMudar(d=>{const t=d.tarefas.find(t=>t.id===id);if(t){t.anexos=t.anexos||[];if(!t.anexos.some(a=>a.id===anexo.id))t.anexos.push(anexo)}},'anexou arquivo');
    toast(ok?'Anexo salvo':'Anexo enviado; os dados da tarefa ainda precisam sincronizar.');
  }catch(e){toast('Não foi possível anexar: '+e.message)}finally{input.disabled=false;input.value=''}
}
async function smAnexoUrl(a){
  SM.urlsAnexos=SM.urlsAnexos||{};const chave=a.sha||a.caminho;
  if(!SM.urlsAnexos[chave])SM.urlsAnexos[chave]=(async()=>{
    let f=a.sha?await BCBR.api(`/repos/${BCBR.REPO}/git/blobs/${encodeURIComponent(a.sha)}`):await BCBR.api(`/repos/${BCBR.REPO}/contents/${a.caminho}`);
    if(!f.content&&f.sha)f=await BCBR.api(`/repos/${BCBR.REPO}/git/blobs/${encodeURIComponent(f.sha)}`);
    const raw=atob(String(f.content||'').replace(/\s/g,'')),bytes=Uint8Array.from(raw,c=>c.charCodeAt(0));
    return URL.createObjectURL(new Blob([bytes],{type:smAnexoImagem(a)||a.tipo==='application/pdf'?a.tipo:'application/octet-stream'}));
  })().catch(e=>{delete SM.urlsAnexos[chave];throw e});
  return SM.urlsAnexos[chave];
}
async function smAnexosMiniaturas(){
  for(const img of document.querySelectorAll('img[data-anexo-t]:not([src])')){
    const a=smTar(img.dataset.anexoT)?.anexos?.[+img.dataset.anexoI];if(!a)continue;
    try{img.src=await smAnexoUrl(a)}catch(e){img.alt='Toque para tentar abrir o anexo'}
  }
}
async function smAnexoAbre(id,i){
  const a=smTar(id)?.anexos?.[i];if(!a)return;const visual=smAnexoImagem(a)||a.tipo==='application/pdf',aba=visual?window.open('about:blank','_blank'):null;if(aba)aba.opener=null;
  try{const url=await smAnexoUrl(a);if(aba)aba.location.replace(url);else{const link=document.createElement('a');link.href=url;link.download=a.nome;link.click()}}
  catch(e){if(aba)aba.close();toast('Não foi possível abrir o anexo: '+e.message)}
}
async function smAgendaPuxar(){
  if(SM.agendaLendo)return;SM.agendaLendo=true;
  const aplica=a=>{const n=normalizarAgenda(a);SM.agenda=n.eventos;SM.avisosAgenda=n.avisos;SM.agendaAtualizado=n.atualizado};
  if(!SM.agenda){try{aplica(JSON.parse(localStorage.getItem('sm_agenda')||'[]'))}catch(e){aplica([])}}
  try{const f=await BCBR.api(`/repos/${BCBR.REPO}/contents/semana/agenda.json`,{etag:SM.agendaSha?SM.agendaEtag||'':undefined});if(f.naoMudou)return;SM.agendaEtag=f.etag;if(f.sha!==SM.agendaSha){const a=JSON.parse(smDec(f.content));if(!Array.isArray(a)&&!Array.isArray(a?.eventos))throw new Error('Formato de agenda inválido');aplica(a);SM.agendaSha=f.sha;try{localStorage.setItem('sm_agenda',JSON.stringify(a))}catch(e){}smRender()}}
  catch(e){if(e.status===404){const tinha=SM.agenda.length||SM.avisosAgenda?.length;aplica([]);SM.agendaSha=null;try{localStorage.removeItem('sm_agenda')}catch(e){}if(tinha)smRender()}}
  finally{SM.agendaLendo=false}
}
function smNativoTarefas(){
  try{const b=window.BCBRNativo;if(SM.d&&b&&typeof b.tarefas==='function')b.tarefas(JSON.stringify(tarefasNativas(SM.d.tarefas,smHoje())))}catch(e){console.warn('ponte Android (tarefas)',e)}
}


// Radio 1.48: editor e navegação; persistência exclusivamente pela API SyncNotas.
const ntCtx=()=>({ed:null,el:null,timer:null,shown:null,sujo:false,posImg:null,alvo:null,barra:null,buscaEl:null,grupoArrasto:null});
const NT={...ntCtx(),sync:null};
let NP=null;
// 1.79: vai-e-vem entre páginas inteiras. pilha/fut = lugares já visitados {pagina,scroll,foco}; seq = posição no history do navegador (pushState {ntSeq}).
const NTN={pilha:[],fut:[],seq:0,ign:[]};   // ign: popstates que nós mesmos provocamos (history.go depois de já ter restaurado)
try{NTN.seq=Number(history.state?.ntSeq)||0}catch(e){}
// últimas páginas abertas, já com o doc em memória: voltar a elas não lê disco nem rede (valem enquanto o índice diz que são a mesma versão)
const ntMem=new Map();
function ntMemGuarda(id,p){if(!id||!p?.doc)return;ntMem.delete(id);ntMem.set(id,p);while(ntMem.size>5)ntMem.delete(ntMem.keys().next().value)}
function ntMemPega(id){const p=ntMem.get(id);if(!p)return null;const m=pgAcharMeta(id);return m&&String(m.atualizado||'')===String(p.atualizado||'')?p:null}
const NT_ABERTOS='bcbr_nt_abertos',NT_COR='bcbr_nt_cor',NT_LAT='bcbr_nt_lat',NT_COR_PAD='bcbr_nt_cor_padrao',NT_LATW='bcbr_nt_latw',NT_PT_FECHADAS='bcbr_nt_pastas_fechadas',NT_TOC_LS='bcbr_nt_toc_off';

// Ícones SVG Lucide de traço fino compartilhados entre notas.js e notas2.js
const NT_SVG=(()=>{const s=d=>`<svg class="nt-ic" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;return {
  undo:s('<path d="M9 14 4 9l5-5"/><path d="M4 9h10.5a5.5 5.5 0 0 1 5.5 5.5a5.5 5.5 0 0 1-5.5 5.5H11"/>'),
  redo:s('<path d="m15 14 5-5-5-5"/><path d="M20 9H9.5A5.5 5.5 0 0 0 4 14.5A5.5 5.5 0 0 0 9.5 20H13"/>'),
  link:s('<path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"/><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"/>'),
  outdent:s('<path d="M21 12H11"/><path d="M21 18H11"/><path d="M21 6H11"/><path d="m7 8-4 4 4 4"/>'),
  indent:s('<path d="M21 12H11"/><path d="M21 18H11"/><path d="M21 6H11"/><path d="m3 8 4 4-4 4"/>'),
  toggles:s('<path d="m7 15 5 5 5-5"/><path d="m7 9 5-5 5 5"/>'),
  selMulti:s('<rect width="18" height="18" x="3" y="3" rx="2"/><path d="m9 12 2 2 4-4"/>'),
  copy:s('<rect width="14" height="14" x="8" y="8" rx="2" ry="2"/><path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2"/>'),
  scissors:s('<circle cx="6" cy="6" r="3"/><circle cx="6" cy="18" r="3"/><path d="M20 4 8.12 15.88"/><path d="M14.47 14.48 20 20"/><path d="M8.12 8.12 12 12"/>'),
  up:s('<path d="m18 15-6-6-6 6"/>'),
  down:s('<path d="m6 9 6 6 6-6"/>'),
  aninhar:s('<polyline points="15 10 20 15 15 20"/><path d="M4 4v7a4 4 0 0 0 4 4h12"/>'),
  sair:s('<polyline points="9 14 4 9 9 4"/><path d="M20 20v-7a4 4 0 0 0-4-4H4"/>'),
  ext:s('<path d="M15 3h6v6"/><path d="M10 14 21 3"/><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/>'),
  trash:s('<path d="M3 6h18"/><path d="M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6"/><path d="M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2"/>'),
  clip:s('<rect width="8" height="4" x="8" y="2" rx="1"/><path d="M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2"/>'),
  hist:s('<path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/><path d="M3 3v5h5"/><path d="M12 7v5l4 2"/>'),
  kbd:s('<rect width="20" height="16" x="2" y="4" rx="2"/><path d="M6 8h.01M10 8h.01M14 8h.01M18 8h.01M8 12h.01M12 12h.01M16 12h.01M7 16h10"/>'),
  x:s('<path d="M18 6 6 18"/><path d="m6 6 12 12"/>'),
  pin:s('<path d="M12 17v5"/><path d="M9 10.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24V16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V7a1 1 0 0 1 1-1 2 2 0 0 0 0-4H8a2 2 0 0 0 0 4 1 1 0 0 1 1 1z"/>'),
  folder:s('<path d="M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z"/>'),
  file:s('<path d="M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z"/><path d="M14 2v4a2 2 0 0 0 2 2h4"/>'),
  cards:s('<path d="m12.83 2.18a2 2 0 0 0-1.66 0L2.6 6.08a1 1 0 0 0 0 1.83l8.58 3.91a2 2 0 0 0 1.66 0l8.58-3.9a1 1 0 0 0 0-1.83Z"/><path d="m22 12.65-9.17 4.16a2 2 0 0 1-1.66 0L2 12.65"/><path d="m22 17.65-9.17 4.16a2 2 0 0 1-1.66 0L2 17.65"/>'),
  img:s('<rect x="3" y="4.5" width="18" height="15" rx="3"/><circle cx="8.8" cy="9.6" r="1.6"/><path d="M20.5 15.6l-4.6-4.6-8.6 8.4"/>'),
}})();

// 2.17.0: pilha inferior unica — barra de selecao, aviso de fotos copiadas e Desfazer ficam no mesmo contentor (nunca se sobrepoem)
function ntPilha(){
  if(typeof document==='undefined'||!document.body)return null;
  let p=document.getElementById('nt_pilha');
  if(p)return p;
  p=document.createElement('div');p.id='nt_pilha';p.className='nt-pilha';
  const aj=()=>{
    if(typeof document==='undefined'||!document.body)return;
    const n=p.children.length;
    document.body.classList.toggle('nt-pilha-on',n>0);
    document.documentElement.style.setProperty('--nt-pilha-h',n?(p.offsetHeight||0)+'px':'0px');
  };
  p._aj=aj;
  if(typeof MutationObserver==='function')new MutationObserver(aj).observe(p,{childList:true});
  if(typeof ResizeObserver==='function')new ResizeObserver(aj).observe(p);
  document.body.appendChild(p);
  return p;
}
function ntPilhaPoe(el){const p=ntPilha();(p||document.body).appendChild(el);p?._aj?.();return el}
// Toast com botão "Desfazer" (usa kitui.toast se existir; senão fallback próprio de 4 s)
function ntToastDesfazer(msg,fn){
  if(window.kitui?.toast){window.kitui.toast(msg,'Desfazer',fn);return}
  document.getElementById('nt_toast_undo')?.remove();
  const el=document.createElement('div');el.id='nt_toast_undo';el.className='nt-toast-undo';el.setAttribute('role','status');
  el.innerHTML=`<span>${esc(msg)}</span><button type="button" class="nt-toast-undo-bt">Desfazer</button>`;
  el.style.cssText='display:flex;align-items:center;gap:12px;padding:10px 14px;border-radius:10px;background:#1f2937;color:#fff;font-size:14px;box-shadow:0 8px 24px rgba(0,0,0,.28)';
  const bt=el.querySelector('button');bt.style.cssText='border:0;background:transparent;color:#93c5fd;font-weight:600;cursor:pointer;padding:6px 4px;min-height:32px';
  const tm=setTimeout(()=>el.remove(),4000);
  bt.onclick=()=>{clearTimeout(tm);el.remove();try{fn?.()}catch(e){}};
  ntPilhaPoe(el);
}
// View Transitions API (só para trocas internas nas Notas)
function ntTransicaoPagina(fn){
  if(window.kitui?.go){window.kitui.go(fn);return}
  if(typeof document!=='undefined'&&document.startViewTransition&&!matchMedia?.('(prefers-reduced-motion:reduce)').matches){
    try{document.startViewTransition(fn);return}catch(e){}
  }
  fn();
}
// True em economia de dados / celular / rede lenta (pula pré-carga pesada)
function ntRedeEconomica(){
  const cn=typeof navigator!=='undefined'?navigator.connection:null;
  return !!(cn&&(cn.saveData||cn.type==='cellular'||/^(slow-2g|2g|3g)$/.test(cn.effectiveType||'')));
}
// True quando TODAS as transações que alteraram o doc são só edição inline num mesmo textblock
function ntSoTextoEmBloco(trs){
  let viu=false;
  for(const tr of trs||[]){
    if(!tr.docChanged)continue;
    viu=true;
    if(!tr.steps?.length)return false;
    for(let i=0;i<tr.steps.length;i++){
      const s=tr.steps[i],d0=tr.docs?.[i];
      if(!s?.slice||s.from==null||s.to==null||!d0)return false;
      if(s.slice.openStart!==0||s.slice.openEnd!==0||s.slice.content.childCount>1)return false;
      let bloco=false;s.slice.content.forEach(n=>{if(n.isBlock)bloco=true});
      if(bloco)return false;
      try{
        const $a=d0.resolve(s.from),$b=d0.resolve(s.to);
        if(!$a.sameParent($b)||!$a.parent.isTextblock)return false;
      }catch(e){return false}
    }
  }
  return viu;
}
// Encontra o contexto do editor (NT, NP ou mini do Atlas) a partir da instância `ed`
function ntCtxDeEd(ed){
  if(!ed)return null;
  if(NT?.ed===ed)return NT;
  if(NP?.ed===ed)return NP;
  if(NT?._atlasEds)for(const m of NT._atlasEds.values())if(m?.ed===ed)return m;
  return null;
}

// ===== Funções puras: documento <-> blocos, migração das notas antigas =====
const ntNovoId=()=>'b'+Date.now().toString(36)+Math.random().toString(36).slice(2,6);
// Tira atributos nulos para comparar conteúdo sem falsos "alterados" (o editor preenche atributos padrão).
function ntCanon(n){
  if(Array.isArray(n))return n.map(ntCanon);
  if(!n||typeof n!=='object')return n;
  const o={};for(const k of Object.keys(n).sort()){
    const v=n[k];if(v===null||v===undefined)continue;
    if(k==='attrs'){const a=ntCanon(v);if(Object.keys(a).length)o.attrs=a;continue}
    if(k==='marks'&&!v.length)continue;
    o[k]=ntCanon(v);
  }return o;
}
const ntIgual=(a,b)=>JSON.stringify(ntCanon(a))===JSON.stringify(ntCanon(b));
// doc do editor -> blocos. `anteriores` = blocos já salvos: bloco igual ao anterior mantém `atualizado` (e a forma salva).
function ntBlocos(doc,anteriores,agora=new Date().toISOString()){
  const ant=new Map((anteriores||[]).map(b=>[b.id,b])),vistos=new Set();
  return (doc?.content||[]).map(n=>{
    let id=n.attrs?.id;if(!id||vistos.has(id)){id=ntNovoId();n={...n,attrs:{...n.attrs,id}}}
    vistos.add(id);const a=ant.get(id);
    return a&&ntIgual(a.conteudo,n)?a:{id,atualizado:agora,conteudo:n};
  });
}
// blocos -> doc do editor (sempre com pelo menos um parágrafo).
function ntDocumento(blocos){return {type:'doc',content:(blocos||[]).length?blocos.map(b=>b.conteudo):[{type:'paragraph'}]}}

const ntLsLista=k=>{try{const b=JSON.parse(localStorage.getItem(k)||'null');return Array.isArray(b)?b:null}catch(e){return null}};
const ntPaginas=()=>{const est=SyncNotas.estado(),ab=est.abertas||{};return est.paginas.map(p=>({...ab[p.id],...p,...(NT.pagina===p.id&&NT.paginaDados?NT.paginaDados:{}),...(NP?.pagina===p.id&&NP.paginaDados?NP.paginaDados:{})}))};
const ntPaginasMeta=()=>(SyncNotas.paginasMeta?SyncNotas.paginasMeta():ntPaginas()).map(p=>NT.pagina===p.id&&NT.paginaDados?{...p,titulo:NT.paginaDados.titulo,pasta:NT.paginaDados.pasta,ordem:NT.paginaDados.ordem,fixada:NT.paginaDados.fixada,larga:NT.paginaDados.larga}:p);
const ntPastas=()=>Array.isArray(SM.d?.notasPaginas?.pastas)?SM.d.notasPaginas.pastas:[];
const ntPastaDa=p=>ntPastas().some(f=>f.id===p.pasta)?p.pasta:'';
const pgAchar=id=>ntPaginas().find(p=>p.id===id);
const pgAcharMeta=id=>ntPaginasMeta().find(p=>p.id===id);
const ntPgOrdem=(a,b)=>(Number(a.ordem)||0)-(Number(b.ordem)||0)||String(a.id).localeCompare(String(b.id));
const ntPaginaLarga=()=>!!(NT.pagina&&!NT.prel&&!NT.laudos&&!NT.atlas&&(NT.paginaDados?.larga??pgAcharMeta(NT.pagina)?.larga));
const ntPaginaAtlas=()=>{if(!NT.pagina||NT.prel||NT.laudos||NT.atlas)return false;const pid=NT.paginaDados?.pasta??pgAcharMeta(NT.pagina)?.pasta;if(!pid)return false;return (ntPastas().find(f=>f.id===pid)?.titulo||'').trim().toLowerCase()==='atlas'};
const ntPaginaAtlasOuAulas=(c=NT)=>{if(c===NT&&NT.atlas)return true;const id=c?.pagina;if(!id)return !!(NT.atlas);const pid=c.paginaDados?.pasta??pgAcharMeta(id)?.pasta;if(!pid)return false;const nome=(ntPastas().find(f=>f.id===pid)?.titulo||'').trim().toLowerCase();return nome==='atlas'||nome==='aulas'};
const ntAplicaLargura=()=>{const el=document.querySelector('.nt');if(!el)return;el.classList.toggle('larga',ntPaginaLarga());el.classList.toggle('atlas',ntPaginaAtlas())};

// Texto antigo (1.37/1.38) -> blocos do editor: "- "/"• " listas, "> " toggles (recuo = dentro), "[img:arquivo]" imagem, resto parágrafos.
const ntRecuo=l=>/^[ \t]*/.exec(l)[0].replace(/\t/g,'  ').length;
const ntTxt=s=>s?[{type:'text',text:s}]:undefined;
const ntPar=s=>({type:'paragraph',...(s?{content:ntTxt(s)}:{})});
function ntParse(lin){
  const out=[];let i=0;
  while(i<lin.length){
    const l=lin[i];if(!l.trim()){i++;continue}
    const base=ntRecuo(l);let m;
    const filhos=()=>{let j=i+1;while(j<lin.length&&(!lin[j].trim()||ntRecuo(lin[j])>base))j++;while(j>i+1&&!lin[j-1].trim())j--;const f=lin.slice(i+1,j);i=j;return f};
    if((m=/^\s*>(?: (.*))?$/.exec(l))){
      const f=ntParse(filhos());
      out.push({type:'details',content:[{type:'detailsSummary',...(m[1]?.trim()?{content:ntTxt(m[1].trim())}:{})},{type:'detailsContent',content:f.length?f:[ntPar('')]}]});continue;
    }
    if((m=/^\s*[-•](?:\s+(.*))?$/.exec(l))){
      const item={type:'listItem',content:[ntPar((m[1]||'').trim()),...ntParse(filhos())]},u=out[out.length-1];
      if(u?.type==='bulletList')u.content.push(item);else out.push({type:'bulletList',content:[item]});continue;
    }
    if((m=/^\s*\[img:([\w.-]+)\]\s*$/.exec(l))){out.push({type:'image',attrs:{src:'./img/'+m[1]}});i++;continue}
    out.push(ntPar(l.trim()));const f=filhos();if(f.length)out.push(...ntParse(f));
  }return out;
}
const ntTextoParaBlocos=texto=>ntParse(String(texto||'').split(/\r?\n/));
const ntChave=n=>Number.isFinite(n.ordem)?n.ordem:-(Date.parse(n.em||n.atualizado||'')||0);
const ntOrdenadas=notas=>[...(notas||[])].sort((a,b)=>Number(!!b.fixa)-Number(!!a.fixa)||ntChave(a)-ntChave(b)||String(a.id).localeCompare(String(b.id)));
// Cada nota antiga vira um toggle de topo com o título; ids derivados do id da nota (migração igual em qualquer aparelho).
function ntNotaParaBloco(n){
  const id='b'+n.id,cont=ntTextoParaBlocos(n.texto);
  return {id,atualizado:n.atualizado||n.em||new Date().toISOString(),conteudo:{type:'details',attrs:{id},content:[
    {type:'detailsSummary',...(String(n.titulo||'').trim()?{content:ntTxt(String(n.titulo).trim())}:{})},
    {type:'detailsContent',content:cont.length?cont:[ntPar('')]}]}};
}
function ntAntes(){if(NT.ed&&NT.sujo)ntSalvaDoc();ntTituloSalva();if(NP)ntPeekAntes(NP);if(NT._atlasEds)for(const c of NT._atlasEds.values())if(c?.ed&&c.sujo)c._salvaBloco?.()}
function ntTemPendentes(){return (SyncNotas.resumo?SyncNotas.resumo():SyncNotas.estado()).pendentes>0}
function ntSync(){return SyncNotas.enviar()}
function ntSalvaDoc(c=NT){   // c: contexto do editor (NT = página principal; NP = painel flutuante; mini = Atlas inline)
  if(c._salvaBloco){c._salvaBloco();return}
  clearTimeout(c.timer);c.timer=0;
  if(c.idleId&&typeof cancelIdleCallback==='function'){cancelIdleCallback(c.idleId);c.idleId=0}
  if(!c.ed||!c.paginaDados)return;
  if(c._progFlush)c._progFlush();
  const ant=c.shown||[],blocos=ntBlocos(ntLazyJson(c),ant);c.sujo=false;
  if(ntIgual(blocos,ant))return;
  ntLembSincroniza(ant,blocos);
  c.paginaDados={...c.paginaDados,doc:{v:1,blocos},atualizado:ntAgora()};
  c.shown=blocos;SyncNotas.salvarPagina(c.paginaDados);
  if(c.pagina)NT._atlasPgCache?.set(c.pagina,c.paginaDados);
  if(NT.atlas&&NT._atlasMod?.atualizarAtlasVivo)NT._atlasMod.atualizarAtlasVivo();
}
function ntTituloAuto(el){
  if(!el)return;
  const aj=()=>{el.style.height='auto';el.style.height=el.scrollHeight+'px'};
  aj();
  if(typeof requestAnimationFrame==='function')requestAnimationFrame(()=>{if(el.isConnected)aj()});   // 1.86.0: remede depois do layout (evita altura de ~90 px no celular)
}
if(typeof window!=='undefined')window.addEventListener('resize',()=>ntTituloAuto(document.getElementById('nt_titulo')));
function ntTituloSalva(){
  const el=document.getElementById('nt_titulo'),p=NT.paginaDados;if(!el||!p||p.titulo===el.value)return;
  p.titulo=el.value;p.atualizado=ntAgora();SyncNotas.salvarPagina(p);document.title=p.titulo||'Sem título';ntLateralPinta();
}

// ===== Estado aberto/fechado dos toggles: por aparelho (localStorage), fora do documento =====
let ntAbertosCache=null;
function ntAbertosLer(){if(ntAbertosCache)return ntAbertosCache;try{return ntAbertosCache=new Set(JSON.parse(localStorage.getItem(NT_ABERTOS)||'[]'))}catch(e){return ntAbertosCache=new Set()}}
function ntAbertosGrava(s){ntAbertosCache=s;try{localStorage.setItem(NT_ABERTOS,JSON.stringify([...s]))}catch(e){}}
if(typeof window!=='undefined')window.addEventListener('storage',e=>{if(e.key===NT_ABERTOS)ntAbertosCache=null});
function ntEhToggleImg(node){
  if(!node||node.type.name!=='details'||node.childCount!==2)return false;
  const cont=node.lastChild;if(!cont||!cont.childCount)return false;
  let temImg=false;
  for(let i=0;i<cont.childCount;i++){
    const f=cont.child(i);
    if(f.type.name==='details')return false;
    if(f.type.name==='image')temImg=true;
  }
  return temImg;
}
function ntEhToggleImgJson(n){
  if(!n||n.type!=='details'||!Array.isArray(n.content)||n.content.length!==2)return false;
  const c=n.content[1]?.content||[];if(!c.length)return false;
  let temImg=false;
  for(const f of c){if(f.type==='details')return false;if(f.type==='image')temImg=true}
  return temImg;
}
// 2.13.5: nas páginas Notas RM, Notas TC e Notas USG o toggle com imagens começa fechado (Artur, 17/12/2026)
const ntFechaImgPg=c=>/^notas\s+(rm|tc|usg?|ultra)/i.test(String(c?.paginaDados?.titulo||'').trim());
function ntAberto(id,padraoAberto=false){
  if(!id)return !!padraoAberto;
  const s=ntAbertosLer();
  if(s.has('!'+id))return false;
  if(s.has(id))return true;
  return !!padraoAberto;
}
function ntAbertoSalva(id,aberto,padraoAberto=false){
  if(!id)return;
  const s=ntAbertosLer();
  if(aberto){s.add(id);s.delete('!'+id)}
  else{s.delete(id);if(padraoAberto)s.add('!'+id);else s.delete('!'+id)}
  ntAbertosGrava(s);
}
function ntPoeAberto(dom,aberto,semLazy){if(aberto&&!semLazy)ntLazyDom(dom);dom.classList.toggle('is-open',aberto);dom.querySelector(':scope>button')?.setAttribute('aria-expanded',String(aberto))}
// 1.53: abrir/fechar à mão mantém o toggle onde está na tela. Ao fechar, o editor guarda a altura que tinha (min-height até a próxima edição) para a página
// não encolher e subir sozinha no fim da rolagem; o resto (altura mudando acima) é compensado pela diferença de `top`.
function ntAbreFixo(dom,aberto){
  const el=dom.closest('.ProseMirror')?.parentElement,antes=dom.getBoundingClientRect().top;
  if(el&&!aberto&&!el.closest('.atl-ed-host'))el.style.minHeight=el.offsetHeight+'px';
  ntPoeAberto(dom,aberto);
  const d=dom.getBoundingClientRect().top-antes;if(d)window.scrollBy(0,d);
}
function ntSoltaAltura(c){if(c.el?.style.minHeight)c.el.style.minHeight=''}
// Ctrl+Alt+T abre/fecha todos os toggles da página do editor `c`; Ctrl+Enter, o toggle do cursor. Só estado de tela (classe + localStorage): fora do documento, do histórico e do sync.
function ntTodosNo(c){
  let ds=[...c.el.querySelectorAll('[data-type="details"]')];
  const abrir=!(ds.length&&ds.every(d=>d.classList.contains('is-open')));
  if(abrir&&c.lazy?.size){ntLazyTudo(c);ds=[...c.el.querySelectorAll('[data-type="details"]')]}   // 1.79: abrir tudo = montar tudo
  ds.forEach(d=>ntPoeAberto(d,abrir));
  const s=ntAbertosLer();ds.forEach(d=>{if(!d.dataset.id)return;const pImg=d.dataset.imgTgl==='1';if(abrir){s.add(d.dataset.id);s.delete('!'+d.dataset.id)}else{s.delete(d.dataset.id);if(pImg)s.add('!'+d.dataset.id);else s.delete('!'+d.dataset.id)}});ntAbertosGrava(s);   // (só os desta página: os das outras guardam o seu)
  return true;
}
function ntToggleCursor(c){
  const sel=c.ed.state.selection,$=sel.$from,n=sel.node;
  const abre=(pos,no)=>{const dom=c.ed.view.nodeDOM(pos);if(dom instanceof Element){const a=!dom.classList.contains('is-open');ntAbreFixo(dom,a);ntAbertoSalva(no.attrs.id,a,dom.dataset.imgTgl==='1')}return true};
  if(n?.type.name==='details')return abre(sel.from,n);
  for(let d=$.depth;d>=1;d--)if($.node(d).type.name==='details')return abre($.before(d),$.node(d));
  return false;
}

// ===== 1.79: página gigante abre rápido — toggles FECHADOS sob demanda =====
// Só em página grande (> NT_LAZY_NOS nós): no editor, o conteúdo de cada toggle fechado vira um parágrafo vazio ("toque") e o conteúdo real fica em
// c.lazy (id do toggle -> JSON). Ao abrir (clique, Ctrl+Enter, link para bloco, busca, copiar/arrastar) ele é montado por transação fora do histórico.
// O JSON salvo/sincronizado é sempre o completo (ntLazyJson recoloca o conteúdo guardado); `c.shown` e o formato salvo não mudam.
let NT_LAZY_NOS=4000;
function ntContaNos(n){let k=1;if(n&&n.content)for(const f of n.content)k+=ntContaNos(f);return k}
function ntLazyDecide(c,blocos){
  c.lazy=new Map();c._lazyVistos=new Set();c.lazyOn=false;
  let t=0;for(const b of blocos||[]){t+=ntContaNos(b.conteudo);if(t>NT_LAZY_NOS){c.lazyOn=true;break}}
}
function ntLazyPoda(c,n,vistos){
  if(!n||!n.content)return n;
  if(n.type==='details'&&n.content.length===2){
    const id=n.attrs?.id,[sum,cont]=n.content;
    if(id&&!vistos.has(id)&&cont?.type==='detailsContent'&&cont.content?.length&&!(cont.content.length===1&&!cont.content[0].content)&&!ntAberto(id,ntEhToggleImgJson(n)&&!ntFechaImgPg(c))){
      vistos.add(id);c.lazy.set(id,cont.content);
      return {...n,content:[sum,{...cont,content:[{type:'paragraph'}]}]};
    }
    if(id)vistos.add(id);
  }
  let mud=false;const f=n.content.map(x=>{const y=ntLazyPoda(c,x,vistos);if(y!==x)mud=true;return y});
  return mud?{...n,content:f}:n;
}
function ntLazyBlocos(c,blocos){
  if(!c.lazyOn)return blocos;
  return blocos.map(b=>{const k=ntLazyPoda(c,b.conteudo,c._lazyVistos);return k===b.conteudo?b:{...b,conteudo:k}});
}
const ntLazyEhToque=dc=>!!dc&&dc.type.name==='detailsContent'&&dc.childCount===1&&dc.firstChild.type.name==='paragraph'&&!dc.firstChild.content.size;
// Monta o conteúdo guardado dos toggles-toque em [de,ate] (ou só o `id`). raso: os toggles fechados de dentro viram toque de novo; senão (copiar/arrastar/buscar) vem tudo.
function ntLazyTr(c,state,tr,{de=0,ate=1e9,id=null,raso=false}={}){
  const alvos=[];
  state.doc.nodesBetween(Math.max(0,de),Math.min(ate,state.doc.content.size),(n,pos)=>{
    if(n.type.name==='details'){const i=n.attrs.id;if((!id||i===id)&&c.lazy.has(i)&&ntLazyEhToque(n.lastChild))alvos.push([pos,n,i])}
    return !n.isTextblock&&!(id&&alvos.length);
  });
  if(!alvos.length)return false;
  const sch=state.schema;
  for(const [pos,n,i] of alvos.reverse()){
    let js=c.lazy.get(i);ntPreToggle(c,i);c.lazy.delete(i);
    if(raso){const v=new Set([...c.lazy.keys(),i]);js=js.map(x=>ntLazyPoda(c,x,v))}
    const ini=pos+1+n.firstChild.nodeSize+1;
    tr.replaceWith(ini,ini+n.lastChild.content.size,js.map(j=>sch.nodeFromJSON(j)));
  }
  return true;
}
function ntLazyExp(c,op){
  if(!c.ed||!c.lazy?.size)return false;
  const st=c.ed.state,tr=st.tr;if(!ntLazyTr(c,st,tr,op))return false;
  c.ed.view.dispatch(tr.setMeta('addToHistory',false).setMeta('ntRemoto',true).setMeta('ntLazy',true));return true;
}
// Garante que um toggle lazy seja completamente montado (raso:false) antes de desembrulhar/converter/apagar
function ntGaranteToggleMontado(c,ed,det){
  const ctx=c||ntCtxDeEd(ed),id=det?.attrs?.id;
  if(!ctx||!id||!ctx.lazy?.has(id))return false;
  return !!ntLazyExp(ctx,{id,raso:false});
}
function ntLazyTudo(c){ntLazyExp(c,{});c.lazy?.clear()}
// seleção (texto ou blocos marcados) montada por inteiro antes de copiar/cortar/arrastar
function ntLazySel(c){
  if(!c?.ed||!c.lazy?.size)return;
  const st=c.ed.state;let de=1e9,ate=0;
  for(const r of st.selection.ranges){de=Math.min(de,r.$from.pos);ate=Math.max(ate,r.$to.pos)}
  try{for(const p of ntBselPos(st)){const n=st.doc.nodeAt(p);if(n){de=Math.min(de,p);ate=Math.max(ate,p+n.nodeSize)}}}catch(e){}
  if(ate>de)ntLazyExp(c,{de,ate});
}
function ntLazyDom(dom){
  const c=[NT,NP].find(x=>x?.lazy?.size&&x.el?.contains(dom));
  if(c&&dom.dataset.id)ntLazyExp(c,{id:dom.dataset.id,raso:true});
}
// JSON completo do documento do editor (toques trocados pelo conteúdo guardado)
function ntLazyJson(c){
  if(!c.lazy?.size)return c.ed.getJSON();
  const js=n=>{
    if(n.isText)return n.toJSON();
    const o={type:n.type.name};for(const _ in n.attrs){o.attrs=n.attrs;break}
    const toque=n.type.name==='details'&&c.lazy.has(n.attrs.id)&&ntLazyEhToque(n.lastChild);
    if(n.content.size){const k=[];n.forEach((f,_,i)=>k.push(toque&&i===n.childCount-1?{type:'detailsContent',content:c.lazy.get(n.attrs.id)}:js(f)));o.content=k}
    if(n.marks.length)o.marks=n.marks.map(m=>m.toJSON());
    return o;
  };
  return js(c.ed.state.doc);
}
// id de toggle guardado cujo conteúdo tem o bloco `bloco` (para o link ?bloco= abrir os ancestrais fechados)
function ntLazyPaiDe(c,bloco){
  const tem=n=>n&&(n.attrs?.id===bloco||(n.content&&n.content.some(tem)));
  for(const [id,cont] of c.lazy||[])if(cont.some(tem))return id;
  return null;
}
// um toque nunca é editado: cursor entrando nele monta o conteúdo; guarda em limbo ids lazy que sumiram por transação não-remota para sobreviver a Undo
function ntLazyExt(c){
  const {Plugin,PluginKey}=TT.pm.state;
  return TT.Extension.create({name:'lazyToggle',addProseMirrorPlugins(){return [new Plugin({key:new PluginKey('lazyToggle'),appendTransaction(trs,_a,state){
    const docMudou=trs.some(t=>t.docChanged);
    if(docMudou&&trs.some(t=>t.docChanged&&!t.getMeta('ntRemoto'))&&(c.lazy?.size||c._lazyLimbo?.size)){
      if(!c._lazyLimbo)c._lazyLimbo=new Map();
      const noDoc=new Set(),noDocToque=new Set();
      state.doc.descendants(n=>{if(n.type.name==='details'&&n.attrs?.id){noDoc.add(n.attrs.id);if(ntLazyEhToque(n.lastChild))noDocToque.add(n.attrs.id)}return !n.isTextblock});
      for(const [id,val] of [...(c.lazy?.entries()||[])]){
        if(!noDoc.has(id)){c._lazyLimbo.set(id,val);c.lazy.delete(id);while(c._lazyLimbo.size>50)c._lazyLimbo.delete(c._lazyLimbo.keys().next().value)}
      }
      for(const [id,val] of [...c._lazyLimbo.entries()]){
        if(noDocToque.has(id)&&!c.lazy.has(id)){c.lazy.set(id,val);c._lazyLimbo.delete(id)}
        else if(noDoc.has(id)){c._lazyLimbo.delete(id)}
      }
    }
    if(!c.lazy?.size||!trs.some(t=>t.selectionSet||t.docChanged))return null;
    const $=state.selection.$from;
    for(let d=$.depth;d>=1;d--){
      if($.node(d).type.name==='detailsContent'&&ntLazyEhToque($.node(d))&&d>=2){
        const pai=$.node(d-1);
        if(pai.type.name==='details'&&c.lazy.has(pai.attrs.id)){const tr=state.tr;if(ntLazyTr(c,state,tr,{id:pai.attrs.id,raso:true,de:$.before(d-1),ate:$.after(d-1)}))return tr.setMeta('addToHistory',false).setMeta('ntRemoto',true)}
      }
    }
    return null}})]}});
}

// ===== Paleta de cores (Notion); o documento guarda var(--ntc-…)/var(--ntb-…), definidas no CSS por tema =====
const NT_CORES=[['cinza','Cinza'],['marrom','Marrom'],['laranja','Laranja'],['amarelo','Amarelo'],['verde','Verde'],['azul','Azul'],['roxo','Roxo'],['rosa','Rosa'],['vermelho','Vermelho']];
// Cor padrão do Ctrl+Shift+H (por aparelho): qualquer cor de texto ou de fundo marcada com ★ na paleta. Sem padrão, fundo amarelo.
function ntCorPadrao(){try{const c=JSON.parse(localStorage.getItem(NT_COR_PAD)||'null');if(c&&['texto','fundo'].includes(c.tipo)&&NT_CORES.some(x=>x[0]===c.cor))return c}catch(e){}return null}
function ntCorPadraoSet(tipo,cor){   // marcar de novo a mesma cor desmarca
  const a=ntCorPadrao();try{a&&a.tipo===tipo&&a.cor===cor?localStorage.removeItem(NT_COR_PAD):localStorage.setItem(NT_COR_PAD,JSON.stringify({tipo,cor}))}catch(e){}
  return ntCorPadrao();
}
function ntAplicaCor(ed,tipo,cor){
  const css=`var(--nt${tipo==='texto'?'c':'b'}-${cor})`,atual=ed.getAttributes('textStyle')[tipo==='texto'?'color':'backgroundColor'];
  try{localStorage.setItem(NT_COR,JSON.stringify({tipo,cor}))}catch(e){}
  const ch=ed.chain().focus();
  if(atual===css)return (tipo==='texto'?ch.unsetColor():ch.unsetBackgroundColor()).run();
  return (tipo==='texto'?ch.setColor(css):ch.setBackgroundColor(css)).run();
}
function ntSemCor(ed){return ed.chain().focus().unsetColor().unsetBackgroundColor().run()}

// ===== Movimento de blocos (Tab/Shift+Tab, menu da alça) =====
// Bloco "movível" no ponto: item de lista, ou filho direto de documento/toggle/destaque/citação (parágrafo, título, toggle, imagem…).
const NT_PAIS=new Set(['doc','detailsContent','callout','blockquote']);
const ntEhItem=n=>n.type.name==='listItem'||n.type.name==='taskItem';
function ntBlocoEm(doc,pos){
  const $p=doc.resolve(Math.max(0,Math.min(pos,doc.content.size)));
  for(let d=$p.depth;d>=1;d--){
    const n=$p.node(d),pai=$p.node(d-1);
    if(n.type.name==='listItem'||n.type.name==='taskItem'||(NT_PAIS.has(pai.type.name)&&!['bulletList','orderedList','taskList'].includes(n.type.name))||(ntEhItem(pai)&&$p.index(d-1)>0))   // (1.53) filho de item de lista, depois do 1º parágrafo, também é um bloco
      return {pos:$p.before(d),node:n,pai,idx:$p.index(d-1),depth:d};
  }return null;
}
// Bloco logo "à frente" de p (imagem, divisória) ou o que contém p.
function ntBlocoPos(doc,p){
  const n=doc.nodeAt(p);
  if(n&&n.isBlock&&n.isLeaf){const $=doc.resolve(p);return {pos:p,node:n,pai:$.parent,idx:$.index(),depth:$.depth+1}}
  return ntBlocoEm(doc,p+1);
}
// Move o bloco para `destino` (posição no doc ANTES da mudança), mantendo a seleção dentro dele.
function ntMovePara(ed,b,destino,selDeslocada=true){
  const {state,view}=ed,tr=state.tr,tam=b.node.nodeSize,off=state.selection.from-b.pos;
  const dentro=state.selection.from>=b.pos&&state.selection.from<=b.pos+tam;
  let novo;
  if(destino<=b.pos){tr.delete(b.pos,b.pos+tam);tr.insert(destino,b.node);novo=destino}
  else{tr.insert(destino,b.node);tr.delete(b.pos,b.pos+tam);novo=destino-tam}
  const S=TT.pm.state;
  try{tr.setSelection(state.selection.node&&dentro?S.NodeSelection.create(tr.doc,novo):dentro&&selDeslocada?S.TextSelection.create(tr.doc,novo+Math.min(off,tam-1)):S.Selection.near(tr.doc.resolve(novo+1)))}catch(e){}   // (1.53: imagem/divisória selecionada continua selecionada)
  view.dispatch(tr.scrollIntoView());return novo;
}
function ntSobeDesce(ed,b,dir){
  const {pai,idx}=b;if(dir<0&&idx===0||dir>0&&idx>=pai.childCount-1)return false;
  if(ntEhItem(pai)&&(dir<0?idx-1:idx)===0)return false;   // o 1º filho de um item de lista tem de ser parágrafo
  if(dir<0){ntMovePara(ed,b,b.pos-pai.child(idx-1).nodeSize);return true}
  ntMovePara(ed,b,b.pos+b.node.nodeSize+pai.child(idx+1).nodeSize);return true;
}
// Tab: entra no toggle anterior (vira o último filho dele). Shift+Tab: sai do toggle atual (vira irmão logo depois dele).
// Item de lista (1.41): Tab aninha na lista; se não dá (1º item) e a lista vem logo depois de um toggle, o item (com os filhos) vira o último
// filho do toggle, ainda como item de lista. Shift+Tab: item de nível mais alto dentro de um toggle sai para depois dele; senão desaninha.
const NT_LISTAS=['bulletList','orderedList','taskList'],NT_ITENS=['listItem','taskItem'];
function ntItemParaToggle(ed,b){
  const {state,view}=ed,doc=state.doc,$=doc.resolve(b.pos),lista=$.parent,listaPos=$.before(),avo=$.node($.depth-1),iL=$.index($.depth-1);
  if(b.idx!==0||!iL)return false;
  const ant=avo.child(iL-1);if(ant.type.name!=='details')return false;
  const ini=listaPos-ant.nodeSize,fimConteudo=ini+ant.nodeSize-2,conteudo=ant.lastChild,ult=conteudo.lastChild,S=TT.pm.state,off=state.selection.from-b.pos;
  const tr=state.tr,tam=b.node.nodeSize;let itemPos;
  if(lista.childCount===1)tr.delete(listaPos,listaPos+lista.nodeSize);else tr.delete(b.pos,b.pos+tam);   // (depois do toggle: não mexe nas posições dele)
  if(ult.type===lista.type){tr.insert(fimConteudo-1,b.node);itemPos=fimConteudo-1}   // já termina numa lista do mesmo tipo: entra nela
  else if(conteudo.childCount===1&&ult.type.name==='paragraph'&&!ult.content.size){tr.replaceWith(fimConteudo-ult.nodeSize,fimConteudo,lista.type.create(null,b.node));itemPos=fimConteudo-ult.nodeSize+1}   // o parágrafo vazio do toggle novo é substituído
  else{tr.insert(fimConteudo,lista.type.create(null,b.node));itemPos=fimConteudo+1}
  try{tr.setSelection(S.TextSelection.create(tr.doc,itemPos+Math.min(off,tam-1)))}catch(e){}
  ntAbertoSalva(ant.attrs.id,true);const domAntes=view.nodeDOM(ini);if(domAntes instanceof Element)ntPoeAberto(domAntes,true);
  view.dispatch(tr.scrollIntoView());const dom=view.nodeDOM(ini);if(dom instanceof Element)ntPoeAberto(dom,true);
  return true;
}
function ntItemSaiToggle(ed,b){
  const {state,view}=ed,doc=state.doc,$=doc.resolve(b.pos),lista=$.parent,listaPos=$.before(),avo=$.node($.depth-1);
  if(avo.type.name!=='detailsContent')return false;   // aninhado em outro item, ou fora de toggle: segue o desaninhar normal
  const det=$.node($.depth-2),destino=$.before($.depth-2)+det.nodeSize,seg=doc.resolve(destino).nodeAfter,S=TT.pm.state,off=state.selection.from-b.pos,tam=b.node.nodeSize;
  const tr=state.tr,junta=seg&&seg.type===lista.type;
  if(junta)tr.insert(destino+1,b.node);else tr.insert(destino,lista.type.create(null,b.node));   // (depois do toggle: não mexe nas posições de antes)
  const passos=tr.steps.length;
  if(lista.childCount>1)tr.delete(b.pos,b.pos+tam);
  else if(avo.childCount===1)tr.replaceWith(listaPos,listaPos+lista.nodeSize,state.schema.nodes.paragraph.create());   // único filho: o toggle fica com um parágrafo vazio
  else tr.delete(listaPos,listaPos+lista.nodeSize);
  try{tr.setSelection(S.TextSelection.create(tr.doc,tr.mapping.slice(passos).map(destino+1)+Math.min(off,tam-1)))}catch(e){}
  view.dispatch(tr.scrollIntoView());return true;
}
// 1.53: seleção no bloco recém-posto em `pos`: texto no mesmo ponto de antes; imagem/divisória selecionada.
function ntSelBloco(tr,pos,node,off){const S=TT.pm.state;try{tr.setSelection(node.isTextblock?S.TextSelection.create(tr.doc,pos+1+Math.min(Math.max(off,0),node.content.size)):S.NodeSelection.create(tr.doc,pos))}catch(e){}}
// 1.53: Shift+Tab num bloco que é filho (2º em diante) de um item de lista: sai para logo depois da lista; os itens que vinham depois dele formam outra lista.
function ntSaiDoItem(ed,b){
  const {state,view}=ed,doc=state.doc,$=doc.resolve(b.pos),item=$.parent,lista=$.node($.depth-1),iItem=$.index($.depth-1),listaPos=$.before($.depth-1);
  const tam=b.node.nodeSize,off=state.selection.from-b.pos,itemPos=$.before(),itemNovo=item.type.create(item.attrs,item.content.cut(0,b.pos-$.start())),
    resto=item.content.cut(b.pos-$.start()+tam);
  // (o bloco sai; o que vinha depois dele no mesmo item e os itens seguintes viram uma nova lista logo depois dele)
  const seguintes=[];if(resto.childCount)seguintes.push(item.type.create(item.attrs,resto));
  for(let i=iItem+1;i<lista.childCount;i++)seguintes.push(lista.child(i));
  const partes=[lista.copy(lista.content.cut(0,itemPos-$.start($.depth-1)).addToEnd(itemNovo)),b.node];
  if(seguintes.length)partes.push(lista.type.create({...lista.attrs,id:null},seguintes));
  const tr=state.tr.replaceWith(listaPos,listaPos+lista.nodeSize,partes);
  ntSelBloco(tr,listaPos+partes[0].nodeSize,b.node,off);
  view.dispatch(tr.scrollIntoView());return true;
}
function ntAninha(ed,b,sai){
  if(NT_ITENS.includes(b.node.type.name)){
    const t=b.node.type.name,dentro=ed.state.selection.from>=b.pos&&ed.state.selection.from<=b.pos+b.node.nodeSize;
    if(sai){
      if(ntItemSaiToggle(ed,b))return true;
      if(!dentro)ed.chain().focus().setTextSelection(b.pos+2).run();
      return ed.chain().focus().liftListItem(t).run()||true;
    }
    if(!dentro)ed.chain().focus().setTextSelection(b.pos+2).run();
    return ed.can().sinkListItem(t)?ed.chain().focus().sinkListItem(t).run()||true:ntItemParaToggle(ed,b)||true;
  }
  const {state}=ed,doc=state.doc;
  if(!sai){
    if(b.idx===0)return false;const ant=b.pai.child(b.idx-1);
    if(NT_LISTAS.includes(ant.type.name))return ntMovePara(ed,b,b.pos-2),true;   // 1.53: vira filho do último item da lista anterior
    if(ant.type.name!=='details')return ntBselRecuo(ed.view,[{from:b.pos,node:b.node}],1,null);   // 1.57: qualquer outro bloco ganha recuo (vira filho do anterior, como no Notion)
    const ini=b.pos-ant.nodeSize,fimConteudo=ini+ant.nodeSize-2,conteudo=ant.lastChild;
    const soVazio=conteudo.childCount===1&&conteudo.firstChild.type.name==='paragraph'&&!conteudo.firstChild.content.size;
    ntAbertoSalva(ant.attrs.id,true);const domAntes=ed.view.nodeDOM(ini);if(domAntes instanceof Element)ntPoeAberto(domAntes,true);
    if(soVazio){   // o parágrafo vazio que o toggle novo traz é substituído
      const {view}=ed,tr=state.tr,tam=b.node.nodeSize,off=state.selection.from-b.pos,S=TT.pm.state,dest=fimConteudo-conteudo.firstChild.nodeSize;
      tr.delete(b.pos,b.pos+tam);tr.replaceWith(dest,fimConteudo,b.node);
      try{tr.setSelection(state.selection.node?S.NodeSelection.create(tr.doc,dest):S.TextSelection.create(tr.doc,dest+Math.min(off,tam-1)))}catch(e){}
      view.dispatch(tr.scrollIntoView());
    }else ntMovePara(ed,b,fimConteudo);
    const dom=ed.view.nodeDOM(ini);if(dom instanceof Element)ntPoeAberto(dom,true);
    return true;
  }
  if((b.node.attrs?.indent||0)>0)return ntBselRecuo(ed.view,[{from:b.pos,node:b.node}],-1,null);   // 1.57: tira um nível de recuo
  if(ntEhItem(b.pai))return ntSaiDoItem(ed,b);   // 1.53: filho de um item de lista sai para depois da lista
  if(b.pai.type.name!=='detailsContent')return false;
  const $p=doc.resolve(b.pos),det=$p.before($p.depth-1),detNode=doc.nodeAt(det);
  if(b.pai.childCount===1){   // único filho: o toggle fica com um parágrafo vazio
    const {view}=ed,tr=state.tr,tam=b.node.nodeSize,off=state.selection.from-b.pos,S=TT.pm.state,destino=det+detNode.nodeSize;
    tr.insert(destino,b.node);tr.replaceWith(b.pos,b.pos+tam,state.schema.nodes.paragraph.create());
    try{tr.setSelection(S.TextSelection.create(tr.doc,destino+Math.min(off,tam-1)))}catch(e){}
    view.dispatch(tr.scrollIntoView());return true;
  }
  ntMovePara(ed,b,det+detNode.nodeSize);return true;
}
// Seleção numa tabela (e fora de lista dentro da célula): Tab/Shift+Tab são da tabela (próxima/anterior célula).
function ntNaTabela(state){
  const $=state.selection.$from;
  for(let d=$.depth;d>=0;d--){const t=$.node(d).type.name;if(t==='listItem'||t==='taskItem')return false;if(t==='table')return true}
  return false;
}
function ntTab(ed,sai){
  const grupo=ntBselPos(ed.state);if(grupo.length){ntBselTab(ed,grupo,sai);return true}   // blocos selecionados por retângulo: o grupo todo
  if(ntNaTabela(ed.state))return false;
  const sel=ed.state.selection,b=sel.node?ntBlocoPos(ed.state.doc,sel.from):ntBlocoEm(ed.state.doc,sel.from);   // na linha do toggle, o bloco é o toggle inteiro
  if(b)ntAninha(ed,b,sai);return true;   // sempre consome Tab: não sai do editor
}

// ===== Tabela: minibarra acima da tabela quando o cursor está nela =====
const NT_TAB_ACOES=[['linha+','+ Linha','Adicionar linha abaixo',e=>e.addRowAfter()],['linha-','− Linha','Remover linha',e=>e.deleteRow()],
  ['col+','+ Coluna','Adicionar coluna à direita',e=>e.addColumnAfter()],['col-','− Coluna','Remover coluna',e=>e.deleteColumn()],['apagar',`${NT_SVG.trash} Tabela`,'Apagar tabela',e=>e.deleteTable()]];
function ntTabelaBarra(c){
  const b=document.createElement('div');b.className='nt-tabbar';b.contentEditable='false';b.hidden=true;b.setAttribute('role','toolbar');b.setAttribute('aria-label','Tabela');
  b.innerHTML=NT_TAB_ACOES.map(([k,t,d])=>`<button type="button" data-a="${k}" title="${d}" aria-label="${d}">${t}</button>`).join('');
  c.el.appendChild(b);c.tabBarra=b;
  b.addEventListener('mousedown',e=>e.preventDefault());
  b.addEventListener('click',e=>{const k=e.target.closest('[data-a]')?.dataset.a,a=NT_TAB_ACOES.find(x=>x[0]===k);if(!a||!c.ed)return;a[3](c.ed.chain().focus()).run();setTimeout(pinta,0)});
  function pinta(){
    if(!c.ed||!c.el.contains(b)){return}
    const st=c.ed.state,$=st.selection.$from;let d=$.depth;while(d>0&&$.node(d).type.name!=='table')d--;
    if(!d||!c.ed.isFocused){b.hidden=true;return}
    const dom=c.ed.view.nodeDOM($.before(d));if(!(dom instanceof Element)){b.hidden=true;return}
    const r=dom.getBoundingClientRect(),rc=c.el.getBoundingClientRect();
    b.hidden=false;b.style.top=Math.max(0,r.top-rc.top-b.offsetHeight-4)+'px';b.style.left=Math.max(0,Math.min(r.left-rc.left,rc.width-b.offsetWidth))+'px';
  }
  for(const ev of ['selectionUpdate','update','focus','blur'])c.ed.on(ev,()=>{clearTimeout(c._tabT);c._tabT=setTimeout(pinta,ev==='blur'?150:0)});
}

// ===== Envio de imagem: reduz (1600 px, JPEG 0,82), guarda no cache local e envia em fila para imagens/nota-<id>.jpg =====
const NT_IMG_MAX=1600,NT_IMG_PEND_LS='bcbr_img_pend',NT_IMG_ENVIANDO=new Set();
let ntImgFila=Promise.resolve(),ntDrenandoImgs=false;
function ntImgPendLista(){try{const l=JSON.parse(localStorage.getItem(NT_IMG_PEND_LS)||'[]');return Array.isArray(l)?l:[]}catch(e){return []}}
if(typeof window!=='undefined')window.ntImgsPendentes=()=>ntImgPendLista();
function ntImgPendMarca(nome,pend){
  if(!nome)return;
  try{
    const l=ntImgPendLista().filter(x=>x!==nome);
    if(pend)l.push(nome);
    if(l.length)localStorage.setItem(NT_IMG_PEND_LS,JSON.stringify(l));
    else localStorage.removeItem(NT_IMG_PEND_LS);
  }catch(e){}
}
function ntImgMarcaEnvio(nome,ativo){
  if(!nome)return;
  if(ativo)NT_IMG_ENVIANDO.add(nome);else NT_IMG_ENVIANDO.delete(nome);
  if(typeof document==='undefined')return;
  document.querySelectorAll('.nt-img-wrap').forEach(w=>{
    if(w.dataset.img!==nome)return;
    w.classList.toggle('enviando',ativo);
    const ph=w.querySelector('.nt-img-ph');
    if(ativo&&!ph){const el=document.createElement('span');el.className='nt-img-ph';el.innerHTML='<span class="nt-giro"></span>Salvando…';w.appendChild(el)}
    else if(!ativo&&ph)ph.remove();
  });
}
async function ntImgSalvaCache(nome,blob){
  window.BCBR?.imgRegistra?.(nome,blob);
  try{await(await caches.open('bcbr-img')).put('./img/'+nome,new Response(blob,{headers:{'Content-Type':blob.type||'image/jpeg'}}))}catch(e){}
}
async function ntImgComprime(blob){
  let w=0,h=0,src=null,fecha=()=>{};
  try{
    if(typeof createImageBitmap==='function'){
      const b=await createImageBitmap(blob);w=b.width;h=b.height;src=b;fecha=()=>b.close?.();
    }else throw 0;
  }catch(e){
    try{
      const u=URL.createObjectURL(blob);
      const im=await new Promise((ok,no)=>{const i=new Image();i.onload=()=>ok(i);i.onerror=no;i.src=u});
      w=im.naturalWidth||im.width;h=im.naturalHeight||im.height;src=im;fecha=()=>URL.revokeObjectURL(u);
    }catch(x){return blob}
  }
  try{
    if(!w||!h)return blob;
    const k=Math.min(1,NT_IMG_MAX/Math.max(w,h));
    const c=document.createElement('canvas');c.width=Math.max(1,Math.round(w*k));c.height=Math.max(1,Math.round(h*k));
    const x=c.getContext('2d');x.fillStyle='#fff';x.fillRect(0,0,c.width,c.height);x.drawImage(src,0,0,c.width,c.height);
    const out=await new Promise((ok,no)=>c.toBlob(r=>r?ok(r):no(new Error('imagem')),'image/jpeg',0.82));
    return out||blob;
  }catch(e){return blob}finally{fecha()}
}
// 1.76.0: reserva de cota. A leitura (service worker, imagens, sync) usa a mesma cota de 5000 chamadas/h do GitHub;
// envios em massa (importação, fila de imagens) pausam quando restam menos de NT_COTA_MIN e retomam após o reset.
const NT_COTA_MIN=1500;
function ntCotaDecide(cota,agora,min=NT_COTA_MIN){
  if(!cota||!Number.isFinite(cota.rest)||cota.rest>=min)return {pausa:false};
  const ate=(+cota.reset||0)*1000;   // x-ratelimit-reset vem em segundos; reset já passado = cota renovada (a medida guardada está velha)
  return !ate||ate<=agora?{pausa:false}:{pausa:true,ate};
}
async function ntCotaEspera(aviso,checa){
  for(;;){
    checa?.();const d=ntCotaDecide(typeof window!=='undefined'?window.BCBR?.cota:null,Date.now());
    if(!d.pausa){aviso?.('');return}
    const hm=window.BCBR?.fmtHora?window.BCBR.fmtHora(d.ate):new Date(d.ate).toLocaleTimeString('pt-BR',{hour:'2-digit',minute:'2-digit'});
    aviso?.('Pausado para não gastar a cota do GitHub — continua às '+hm);
    await new Promise(r=>setTimeout(r,Math.max(1000,Math.min(15000,d.ate-Date.now()+1000))));
  }
}
async function ntImgEnvia(blob,nomeOpt,opcoes){
  if(opcoes?.cota)await ntCotaEspera(opcoes.aviso,opcoes.checa);   // só envios em massa esperam; colar uma imagem no editor não trava
  const nome=nomeOpt||('nota-'+smId()+'.jpg');
  await ntImgSalvaCache(nome,blob);
  const b64=await new Promise((ok,no)=>{const r=new FileReader();r.onload=()=>ok(String(r.result).split(',')[1]);r.onerror=no;r.readAsDataURL(blob)});
  const tarefa=async()=>{
    const esperas=[0,800,2000,4000];let ult;
    for(let i=0;i<esperas.length;i++){
      if(esperas[i])await new Promise(r=>setTimeout(r,esperas[i]));
      try{
        await BCBR.api(`/repos/${BCBR.REPO}/contents/imagens/${nome}`,{method:'PUT',body:JSON.stringify({message:'nota: imagem',content:b64,branch:'main'})});
        return nome;
      }catch(e){
        ult=e;
        if(e?.chave||e?.limite||e?.status===401||e?.status===403)throw e;
        if(e?.status===422){
          try{await BCBR.api(`/repos/${BCBR.REPO}/contents/imagens/${nome}`);return nome}catch(x){}
        }
        const trans=!e?.status||[409,422,500,502,503,504].includes(e.status);
        if(!trans||i===esperas.length-1)throw e;
      }
    }
    throw ult;
  };
  const p=ntImgFila.then(tarefa,tarefa);
  ntImgFila=p.catch(()=>{});
  return p;
}
async function ntDrenaImgsPendentes(){
  if(ntDrenandoImgs||(typeof navigator!=='undefined'&&navigator.onLine===false))return;
  const lista=ntImgPendLista();if(!lista.length)return;
  ntDrenandoImgs=true;
  try{
    const cache=await caches.open('bcbr-img');
    for(const nome of lista){
      try{
        const r=(await cache.match('./img/'+nome))||(await cache.match('./img/'+encodeURIComponent(nome)));
        if(!r||!r.ok){ntImgPendMarca(nome,false);continue}
        const blob=await r.blob();
        await ntImgEnvia(blob,nome,{cota:true});
        ntImgPendMarca(nome,false);
      }catch(e){
        if(e?.chave||e?.limite||e?.status===401||e?.status===403||!e?.status)break;
      }
    }
  }catch(e){}finally{ntDrenandoImgs=false}
}
if(typeof window!=='undefined')window.addEventListener('online',()=>ntDrenaImgsPendentes());
function ntNomeImg(src){const m=/(?:^|\/)img\/([^/?#]+)$/.exec(String(src||''));return m?decodeURIComponent(m[1]):''}

// ===== Editor =====
const NT_PH=()=>NT.phKey||(NT.phKey=new TT.pm.state.PluginKey('ntImagemEnviando'));
// Marcador "Enviando imagem…" (decoração, fora do documento): acompanha o texto digitado enquanto a imagem sobe.
function ntPluginEnvio(){
  const {Plugin}=TT.pm.state,{Decoration,DecorationSet}=TT.pm.view;
  return new Plugin({key:NT_PH(),state:{init:()=>DecorationSet.empty,apply(tr,set){
    set=set.map(tr.mapping,tr.doc);const m=tr.getMeta(NT_PH());
    if(m?.add){const el=document.createElement('div');el.className='nt-img-ph';el.contentEditable='false';el.innerHTML='<span class="nt-giro"></span>Enviando imagem…';set=set.add(tr.doc,[Decoration.widget(m.add.pos,el,{id:m.add.id,side:-1})])}
    if(m?.remove)set=set.remove(set.find(undefined,undefined,s=>s.id===m.remove));
    return set}},props:{decorations(s){return NT_PH().getState(s)}}});
}
const ntPhPos=(state,id)=>NT_PH().getState(state).find(undefined,undefined,s=>s.id===id)[0]?.from??null;
// Onde entra a imagem: depois do bloco do cursor (ou dentro do toggle aberto, se estiver no título dele).
function ntPontoImagem(state,pos,view){
  const $p=state.doc.resolve(Math.max(0,Math.min(pos,state.doc.content.size))),tipo=state.schema.nodes.image;
  if($p.parent.type.name==='detailsSummary'){
    const dDet=$p.depth-1,detPos=$p.before(dDet),det=$p.node(dDet);
    if(view?.nodeDOM(detPos)?.classList?.contains('is-open')){
      const cont=det.lastChild;
      if(cont?.canReplaceWith(cont.childCount,cont.childCount,tipo))return detPos+1+det.firstChild.nodeSize+1+cont.content.size;
    }
  }
  for(let d=$p.depth;d>=1;d--){const pai=$p.node(d-1),i=$p.indexAfter(d-1);if(pai.canReplaceWith(i,i,tipo))return $p.after(d)}
  return state.doc.content.size;
}
// 1.49: Ctrl+C com uma imagem selecionada copia a IMAGEM (PNG; o JPEG do repositório é convertido pelo canvas).
async function ntImgPng(img){
  const c=document.createElement('canvas');c.width=img.naturalWidth;c.height=img.naturalHeight;
  c.getContext('2d').drawImage(img,0,0);
  return new Promise((ok,no)=>c.toBlob(r=>r?ok(r):no(new Error('png')),'image/png'));
}
// 1.56: copiar blocos/células com imagens (Ctrl+C/Ctrl+X, grupo do retângulo ou seleção normal): text/html com <img> em data URL na ordem dos blocos (e data-nt-src com o
// ./img/ original, para colar de volta nas Notas como bloco de imagem), text/plain só com o texto; uma imagem sozinha também vai como image/png. Grupo sem imagem também usa este caminho (menu 1.59); texto nativo segue a cópia normal.
const ntImgPronta=img=>img.complete&&img.naturalWidth?Promise.resolve():new Promise((ok,no)=>{img.addEventListener('load',ok,{once:true});img.addEventListener('error',no,{once:true})});
async function ntImgBlobDe(src,el){
  if(el instanceof HTMLImageElement&&el.complete&&el.naturalWidth){
    return new Promise((ok,no)=>{const c=document.createElement('canvas');c.width=el.naturalWidth;c.height=el.naturalHeight;const x=c.getContext('2d');x.fillStyle='#fff';x.fillRect(0,0,c.width,c.height);x.drawImage(el,0,0);c.toBlob(b=>b?ok(b):no(new Error('blob')),'image/jpeg',0.9)});
  }
  const nome=ntNomeImg(src);
  try{
    const cache=await caches.open('bcbr-img');
    const hit=(src&&await cache.match(src))||(nome&&((await cache.match('./img/'+encodeURIComponent(nome)))||(await cache.match('./img/'+nome))));
    if(hit&&hit.ok)return hit.blob();
  }catch(e){}
  const pronta=(nome&&window.BCBR?.imgPronta?.(nome))||(el instanceof HTMLImageElement&&(el.currentSrc||el.src))||src;
  const r=await fetch(pronta);if(!r.ok)throw new Error('img');
  return r.blob();
}
async function ntImgParaPng(src,el){
  if(el instanceof HTMLImageElement){
    try{await ntImgPronta(el);if(el.naturalWidth)return ntImgPng(el)}catch(e){}
  }
  const blob=await ntImgBlobDe(src,null);
  if(blob.type==='image/png')return blob;
  const u=URL.createObjectURL(blob);
  try{
    const im=await new Promise((ok,no)=>{const i=new Image();i.onload=()=>ok(i);i.onerror=no;i.src=u});
    return ntImgPng(im);
  }finally{URL.revokeObjectURL(u)}
}
async function ntImgDados(img,src){
  if(img instanceof HTMLImageElement){
    try{
      await ntImgPronta(img);
      const c=document.createElement('canvas');c.width=img.naturalWidth;c.height=img.naturalHeight;const x=c.getContext('2d');x.fillStyle='#fff';x.fillRect(0,0,c.width,c.height);x.drawImage(img,0,0);
      return c.toDataURL('image/jpeg',0.9);
    }catch(e){}
  }
  const blob=await ntImgBlobDe(src,null);
  return new Promise((ok,no)=>{const r=new FileReader();r.onload=()=>ok(String(r.result));r.onerror=no;r.readAsDataURL(blob)});
}
const NT_SEM_MARCADOR_COPIA=new Set(['notas usg','notas tc','notas rm']);
function ntPaginaSemMarcadorCopia(c){
  const t=String(c?.paginaDados?.titulo||'');
  const k=typeof norm==='function'?norm(t):t.toLowerCase().trim();
  return NT_SEM_MARCADOR_COPIA.has(k);
}
function ntRemoveMarcadoresHTML(dom){
  const uls=[...dom.querySelectorAll('ul:not([data-type="taskList"])')].reverse();
  if(!uls.length)return false;
  const bloco=new Set(['P','DIV','H1','H2','H3','H4','H5','H6','BLOCKQUOTE','PRE','TABLE','HR','UL','OL']);
  for(const ul of uls){
    const frag=document.createDocumentFragment();
    for(const li of [...ul.children]){
      if(li.tagName!=='LI'){frag.appendChild(li);continue}
      let p=null;
      const flush=()=>{if(p){frag.appendChild(p);p=null}};
      for(const f of [...li.childNodes]){
        if(f.nodeType===1&&bloco.has(f.tagName)){flush();frag.appendChild(f)}
        else{if(!p)p=document.createElement('p');p.appendChild(f)}
      }
      flush();
    }
    ul.replaceWith(frag);
  }
  return true;
}
function ntCopiaSemMarcador(c,v,e,corta){
  const st=v.state;
  if(!ntPaginaSemMarcadorCopia(c)||st.selection.empty||!e?.clipboardData)return false;
  const {dom,text}=v.serializeForClipboard(st.selection.content());
  if(!ntRemoveMarcadoresHTML(dom))return false;
  e.clipboardData.setData('text/html',dom.innerHTML);
  e.clipboardData.setData('text/plain',text);
  e.preventDefault();
  if(corta)v.dispatch(st.tr.deleteSelection().scrollIntoView());
  return true;
}
let ntCopiaBarT=0;
function ntCopiaBarra(imgs){
  clearTimeout(ntCopiaBarT);
  document.getElementById('nt_copia_bar')?.remove();
  if(!imgs?.length||typeof document==='undefined')return;
  const bar=document.createElement('div');bar.id='nt_copia_bar';bar.className='nt-copia-bar';bar.setAttribute('role','region');bar.setAttribute('aria-label','Fotos copiadas');
  const fecha=()=>{clearTimeout(ntCopiaBarT);bar.remove()};
  const arma=()=>{clearTimeout(ntCopiaBarT);ntCopiaBarT=setTimeout(fecha,20000)};
  const lbl=document.createElement('span');lbl.className='nt-cp-lbl';lbl.textContent='Copiado · Fotos p/ chat:';
  bar.appendChild(lbl);
  imgs.forEach(({src,el},i)=>{
    const bt=document.createElement('button');bt.type='button';bt.className='nt-cp-foto';bt.dataset.i=String(i);
    const nome=ntNomeImg(src);
    const thumb=(el instanceof HTMLImageElement&&(el.currentSrc||el.src))||(nome&&window.BCBR?.imgPronta?.(nome))||src||'';
    const im=document.createElement('img');im.alt='';im.src=thumb;
    const sp=document.createElement('span');sp.textContent=`Foto ${i+1}`;
    bt.append(im,sp);
    bt.addEventListener('click',async()=>{
      arma();
      try{
        await navigator.clipboard.write([new ClipboardItem({'image/png':ntImgParaPng(src,el)})]);
        bt.classList.add('ok');sp.textContent=`✓ Foto ${i+1}`;
      }catch(x){toast('Não consegui copiar a foto.')}
    });
    bar.appendChild(bt);
  });
  if(imgs.length>=2){
    const bx=document.createElement('button');bx.type='button';bx.className='nt-cp-bx';bx.textContent=`Baixar (${imgs.length})`;
    bx.addEventListener('click',async()=>{
      arma();
      for(let i=0;i<imgs.length;i++){
        try{
          const b=await ntImgBlobDe(imgs[i].src,imgs[i].el),u=URL.createObjectURL(b),a=document.createElement('a');
          a.href=u;a.download=`foto-${i+1}.jpg`;document.body.appendChild(a);a.click();a.remove();
          setTimeout(()=>URL.revokeObjectURL(u),4000);
        }catch(x){}
        if(i<imgs.length-1)await new Promise(r=>setTimeout(r,120));
      }
    });
    bar.appendChild(bx);
  }
  const x=document.createElement('button');x.type='button';x.className='nt-cp-x';x.setAttribute('aria-label','Fechar');x.textContent='×';
  x.addEventListener('click',fecha);
  bar.appendChild(x);
  ntPilhaPoe(bar);
  arma();
}
function ntCopiaRica(c,e,corta){
  const ed=c.ed;if(!ed||!navigator.clipboard?.write||!window.ClipboardItem)return false;
  ntLazySel(c);
  const v=ed.view,st=v.state,grupo=ntBselPos(st),{Slice,Fragment}=TT.pm.model,faixas=[];let slice;
  if(grupo.length){const rs=ntBselIntervalos(st.doc,grupo);slice=new Slice(Fragment.from(ntBselNos(st.doc,rs)),0,0);rs.forEach(r=>faixas.push([r.from,r.to]))}
  else{if(st.selection.empty)return false;slice=st.selection.content();st.selection.ranges.forEach(r=>faixas.push([r.$from.pos,r.$to.pos]))}
  const pos=[];faixas.forEach(([de,ate])=>st.doc.nodesBetween(de,ate,(n,p)=>{if(n.type.name==='image'&&!pos.includes(p))pos.push(p)}));
  if(!pos.length&&!grupo.length)return false;
  pos.sort((a,b)=>a-b);
  const ntImgDom=el=>el instanceof HTMLImageElement?el:el?.querySelector?.('img.nt-img')||null;
  const imgs=pos.map(p=>({src:st.doc.nodeAt(p)?.attrs?.src||'',el:ntImgDom(v.nodeDOM(p))}));
  const {dom,text}=v.serializeForClipboard(slice),solo=pos.length===1&&slice.content.childCount===1&&slice.content.firstChild.type.name==='image';
  if(ntPaginaSemMarcadorCopia(c))ntRemoveMarcadoresHTML(dom);
  const html=(async()=>{
    await Promise.all([...dom.querySelectorAll('img')].map(async(im,i)=>{const info=imgs[i];if(!info)return;
      try{const src=im.getAttribute('src')||info.src;im.setAttribute('src',await ntImgDados(info.el,src));im.setAttribute('data-nt-src',src)}catch(x){}}));
    return new Blob([dom.innerHTML],{type:'text/html'});
  })();
  const itens={'text/html':html,'text/plain':new Blob([text],{type:'text/plain'})};
  if(solo)itens['image/png']=ntImgParaPng(imgs[0].src,imgs[0].el);
  e?.preventDefault();
  const docOrig=st.doc;
  navigator.clipboard.write([new ClipboardItem(itens)]).then(()=>{
    if(corta){
      if(v.isDestroyed||v.state.doc!==docOrig){toast('Copiado (o texto mudou; não apaguei para não perder edição).');return}
      if(grupo.length)ntBselApaga(v,grupo);else v.dispatch(v.state.tr.deleteSelection().scrollIntoView());
      toast(solo?'Imagem recortada.':'Recortado.');
      return;
    }
    if(imgs.length&&!solo)ntCopiaBarra(imgs);
    else toast(solo?'Imagem copiada.':'Copiado.');
  },()=>toast('Não consegui copiar.'));
  return true;
}
// 2.9.1: imagem colada entra em 45% nas Notas (lado a lado, sem encolher recorte pequeno) e em 100% nas pastas Atlas e Aulas
const NT_IMG_PADRAO=45;
function ntImgLarguraPadrao(c){return ntPaginaAtlasOuAulas(c)?100:NT_IMG_PADRAO}
async function ntInsereImagem(arquivo,pos,c=NT){
  const ed=c.ed;if(!ed||!arquivo)return;
  const posAlvo=pos??ed.state.selection.from;
  const blob=await ntImgComprime(arquivo);
  if(!c.ed)return;
  const nome='nota-'+smId()+'.jpg';
  await ntImgSalvaCache(nome,blob);
  if(!c.ed)return;
  ntImgMarcaEnvio(nome,true);
  const larg=ntImgLarguraPadrao(c);
  const st=c.ed.state,p=ntPontoImagem(st,posAlvo,c.ed.view),tr=st.tr;
  const no=st.schema.nodes.image.create({src:'./img/'+nome,largura:larg}),antes=tr.doc.resolve(p).nodeBefore;   // 2.9.0: colada menor (substitui os 100% em toggle da 1.80)
  let posNo=p;
  if(antes?.type.name==='paragraph'&&!antes.content.size){
    const $a=tr.doc.resolve(p-antes.nodeSize);
    if($a.parent.canReplaceWith($a.index(),$a.index()+1,no.type)){posNo=p-antes.nodeSize;tr.replaceWith(posNo,p,no)}
    else tr.insert(p,no);
  }else tr.insert(p,no);
  try{tr.setSelection(TT.pm.state.NodeSelection.create(tr.doc,posNo))}catch(x){}   // 1.67: a imagem recém-anexada fica selecionada
  c.ed.view.dispatch(tr.scrollIntoView());
  try{
    const nomeFinal=await ntImgEnvia(blob,nome);
    if(nomeFinal&&nomeFinal!==nome&&c.ed){
      const doc=c.ed.state.doc,tr2=c.ed.state.tr;let trocou=false;
      doc.descendants((n,np)=>{if(n.type.name==='image'&&n.attrs.src==='./img/'+nome){tr2.setNodeMarkup(np,undefined,{...n.attrs,src:'./img/'+nomeFinal});trocou=true}});
      if(trocou)c.ed.view.dispatch(tr2);
    }
    ntImgPendMarca(nome,false);ntImgMarcaEnvio(nome,false);
  }catch(e){
    ntImgMarcaEnvio(nome,false);
    if(e?.chave){toast('A chave do GitHub foi recusada (401).');return}
    ntImgPendMarca(nome,true);
    toast('Imagem salva neste aparelho; será enviada assim que conectar.');
  }
}
// 1.90.0: várias imagens em sequência no ponto do cursor (mesmo caminho de compressão/envio de uma só); erro numa não cancela as outras
async function ntInsereImagens(arquivos,pos,c=NT){
  const n=arquivos.length;
  for(let k=0;k<n;k++){
    if(!c.ed)return;
    if(n>1)toast(`Enviando ${k+1}/${n}…`);
    try{
      if(k>0){ntImgSelEnter(c.ed.view);pos=c.ed.state.selection.from}
      await ntInsereImagem(arquivos[k],pos,c);
    }catch(e){toast(`Não consegui inserir a imagem ${k+1}.`)}
  }
}
function ntEscolheImagem(c=NT){
  // 1.49: o seletor fica no body (fora do editor, que pode ser redesenhado) e é aberto direto no gesto do usuário (galeria/câmera no celular).
  c.posImg=c.ed.state.selection.from;
  let i=document.getElementById('nt_arquivo');
  if(!i){i=document.createElement('input');i.type='file';i.accept='image/*';i.id='nt_arquivo';i.className='nt-arquivo';i.tabIndex=-1;i.setAttribute('aria-hidden','true');document.body.appendChild(i);
    i.multiple=true;   // 1.90.0: várias imagens de uma vez
    const ok=()=>{const fs=[...i.files];i.value='';const k=i._c;if(fs.length&&k?.ed)ntInsereImagens(fs,k.posImg,k)};
    i.addEventListener('change',ok);i.addEventListener('input',()=>{if(i.files[0])ok()})}
  i._c=c;i.click();
}
// 1.86.0: celular — toque na imagem abre o visualizador (zoom por pinca, arrastar, fechar com X/deslizar); a selecao da imagem continua normal
function ntImgToque(c,e){
  if(!window.matchMedia?.('(max-width:600px)').matches||e.button||typeof zoom!=='function')return;
  const img=e.target.closest?.('img.nt-img');if(!img)return;
  const u=img.currentSrc||img.src;let lista=[],idx=0;
  try{lista=ntImgsPagina(c);const nome=img.closest('.nt-img-wrap')?.dataset?.img||'';idx=lista.findIndex(x=>(nome&&x.nome===nome)||x.src===u)}catch(x){lista=[]}
  zoom(u,lista.length?lista:null,idx>=0?idx:0);
}
// 1.86.0: com uma imagem selecionada (NodeSelection), Enter e colar SUBSTITUEM a imagem por um paragrafo vazio (Ctrl+Z desfaz); devolve true se substituiu
function ntImgSelSubstitui(v){
  const st=v.state,s=st.selection;
  if(!s.node||s.node.type.name!=='image')return false;
  const tr=st.tr.replaceSelectionWith(st.schema.nodes.paragraph.create());
  try{tr.setSelection(TT.pm.state.TextSelection.create(tr.doc,s.from+1))}catch(x){}
  v.dispatch(tr.scrollIntoView());return true;
}
// 1.90.0: Enter com a imagem selecionada NÃO apaga a imagem: cria um parágrafo vazio logo depois e põe o cursor nele
function ntImgSelEnter(v){
  const st=v.state,s=st.selection;
  if(!s.node||s.node.type.name!=='image')return false;
  const tr=st.tr.insert(s.to,st.schema.nodes.paragraph.create());
  try{tr.setSelection(TT.pm.state.TextSelection.create(tr.doc,s.to+1))}catch(x){return false}
  v.dispatch(tr.scrollIntoView());return true;
}
// 2.16.0: teclado virtual do Android (keyCode 229): o Enter chega como beforeinput insertParagraph/insertLineBreak; mesmo efeito do Enter do PC, sem duplicar (se o keydown ja tratou, o beforeinput nem dispara)
function ntImgSelBeforeInput(v,e){if(e.inputType!=='insertParagraph'&&e.inputType!=='insertLineBreak')return false;if(!ntImgSelEnter(v))return false;e.preventDefault();return true}
// 1.86.0: pre-carrega (decodifica em segundo plano) as imagens da pagina aberta; os nos da imagem usam o mesmo arquivo ja em cache
const NT_PRE_IMGS=new Set();
// 2.13.0: fila única de pré-carga: TODAS as imagens da página aberta, 6 por vez; o toggle que o usuário vai abrir passa à frente
const NT_FILA=[],NT_FILA_VIVAS=new Set();
function ntPreUrl(s){const nome=ntNomeImg(s);return (nome&&window.BCBR?.imgPronta?.(nome))||s||''}
function ntPreFila(srcs,frente){
  const us=[...new Set(srcs.map(ntPreUrl).filter(Boolean))],novos=[];
  for(const u of us){const k=NT_FILA.indexOf(u);if(k>=0&&frente)NT_FILA.splice(k,1);else if(NT_PRE_IMGS.has(u))continue;NT_PRE_IMGS.add(u);novos.push(u)}
  frente?NT_FILA.unshift(...novos):NT_FILA.push(...novos);
  ntPreAnda();
}
function ntPreAnda(){
  while(NT_FILA_VIVAS.size<6&&NT_FILA.length){
    const u=NT_FILA.shift(),i=new Image();NT_FILA_VIVAS.add(i);
    const fim=()=>{NT_FILA_VIVAS.delete(i);ntPreAnda()};
    i.decoding='async';i.onload=()=>{(i.decode?i.decode():Promise.resolve()).catch(()=>{}).then(fim)};i.onerror=fim;i.src=u;
  }
}
function ntPreImgs(c){if(ntRedeEconomica())return;try{ntPreFila(ntImgsPagina(c).map(x=>x.src),false)}catch(e){}}
// imagens guardadas (ainda não montadas) de um toggle: pré-carrega antes do clique (passar o mouse ou encostar o dedo)
function ntPreToggle(c,id){
  try{const js=c?.lazy?.get(id);if(!js)return;const out=[],anda=o=>{if(!o||typeof o!=='object')return;if(o.type==='image'&&o.attrs?.src)out.push(o.attrs.src);for(const v of Array.isArray(o)?o:Object.values(o))anda(v)};anda(js);if(out.length)ntPreFila(out,true)}catch(e){}
}// 1.86.0: celular — tocar na area vazia da linha do toggle (a direita do texto) abre/fecha; tocar no texto continua editando
function ntTglAreaLivre(sm,clientX,clientY){
  const r=document.createRange();r.selectNodeContents(sm);const rs=[...r.getClientRects()].filter(x=>x.width>0),ult=rs[rs.length-1];
  return !ult||(clientX>ult.right+12&&clientY>=ult.top-6&&clientY<=ult.bottom+6);
}
function ntTglToque(e,c){
  if(e.button||!window.matchMedia?.('(max-width:600px)').matches)return false;
  if(c&&Date.now()-(c._tglToqAt||0)<450)return false;
  const sm=e.target.closest?.('summary');if(!sm)return false;
  const seta=sm.closest('[data-type="details"]')?.querySelector(':scope>.nt-seta');if(!seta)return false;
  if(!ntTglAreaLivre(sm,e.clientX,e.clientY))return false;
  e.preventDefault();seta.click();return true;
}
// 1.86.0: em tempo ocioso (poucas por vez), pre-carrega as imagens das paginas filhas (blocos-link) e das 2 seguintes na lista, lendo SO o cache local das paginas
const NT_PRE_PGS=new Set();
function ntPreVizinhas(){
  if(ntRedeEconomica())return;
  if(typeof requestIdleCallback!=='function'||typeof SyncNotas==='undefined'||!SyncNotas.lerCachePagina)return;
  const atual=NT.pagina;if(!atual)return;
  let ids=[...document.querySelectorAll('[data-type="pagina-link"]')].map(e=>e.getAttribute('data-pagina')).filter(Boolean);
  try{const l=ntPaginasMeta().filter(p=>!p.oculta).sort(ntPgOrdem),i=l.findIndex(p=>p.id===atual);if(i>=0)ids.push(...l.slice(i+1,i+3).map(p=>p.id))}catch(e){}
  ids=[...new Set(ids)].filter(id=>id!==atual&&!NT_PRE_PGS.has(id)).slice(0,6);
  const um=()=>requestIdleCallback(async()=>{
    const id=ids.shift();if(!id||NT.pagina!==atual)return;NT_PRE_PGS.add(id);
    try{
      const c=await SyncNotas.lerCachePagina(id),srcs=[],anda=o=>{if(!o||typeof o!=='object')return;if(o.type==='image'&&o.attrs?.src)srcs.push(o.attrs.src);for(const v of Array.isArray(o)?o:Object.values(o))anda(v)};
      anda(c?.p?.doc);let n=0;
      for(const s of srcs){const nome=ntNomeImg(s),u=(nome&&window.BCBR?.imgPronta?.(nome))||s;if(!u||NT_PRE_IMGS.has(u))continue;NT_PRE_IMGS.add(u);const i=new Image();i.decoding='async';try{i.fetchPriority='low'}catch(e){}i.src=u;if(++n>=6)break}
    }catch(e){}
    if(ids.length)um();
  },{timeout:4000});
  um();
}
function ntImgsPagina(c){
  const out=[],pilha=[],txt=n=>!n?'':n.type==='text'?(n.text||''):(n.content||[]).map(txt).join('');
  const anda=n=>{
    if(!n||typeof n!=='object')return;
    if(n.type==='details'){
      const sm=(n.content||[]).find(x=>x.type==='detailsSummary'),ct=(n.content||[]).find(x=>x.type==='detailsContent');
      pilha.push(txt(sm).trim());
      if(ct)anda(ct);
      pilha.pop();
      return;
    }
    if(n.type==='image'){
      const nome=ntNomeImg(n.attrs?.src),src=(nome&&window.BCBR?.imgPronta?.(nome))||n.attrs?.src||'';
      out.push({src,nome,desc:pilha.length?pilha[pilha.length-1]:''});
      return;
    }
    for(const f of n.content||[])anda(f);
  };
  const raiz=ntLazyJson(c);
  if(Array.isArray(raiz)){for(const b of raiz)anda(b.conteudo||b)}
  else anda(raiz);
  return out;
}

// Imagem: nó próprio (largura em %, arquivo vem do repositório privado via ./img/…, com o plano B do shim se o service worker falhar).
let ntImgN=0,ntImgT=0;
function ntImagem(){
  return TT.ext.Image.extend({
    parseHTML(){return [{tag:'img[src^="./img/"]'},{tag:'img[data-nt-src^="./img/"]'}]},   // imagens de fora (Word, páginas) não entram; a cópia 1.56 traz data URL + data-nt-src
    addAttributes(){return {...this.parent?.(),src:{default:null,parseHTML:el=>el.getAttribute('data-nt-src')||el.getAttribute('src')},largura:{default:null,parseHTML:el=>{const v=parseInt(el.getAttribute('data-largura'),10);return v>=10&&v<=100?v:null},renderHTML:a=>a.largura?{'data-largura':a.largura}:{}},orig:{default:null,parseHTML:el=>el.getAttribute('data-orig'),renderHTML:a=>a.orig?{'data-orig':a.orig}:{}}}},
    addNodeView(){return ({node,view,getPos})=>{
      const wrap=document.createElement('div');wrap.className='nt-img-wrap';
      const img=document.createElement('img');img.className='nt-img';img.alt='Imagem da nota';img.draggable=false;img.loading='lazy';img.decoding='async';
      wrap.appendChild(img);
      if(!ntImgT)ntImgT=setTimeout(()=>{ntImgN=0;ntImgT=0},400);
      if(++ntImgN<=6){img.loading='eager';try{img.fetchPriority='high'}catch(x){}}
      const dims=()=>{try{return JSON.parse(localStorage.getItem('bcbr_imgdim')||'{}')}catch(x){return {}}};
      let tErro=0,tPend=0;
      const ok=()=>{
        clearTimeout(tErro);clearTimeout(tPend);wrap.classList.remove('carregando','erro');wrap.style.aspectRatio='';
        const nm=wrap.dataset.img;if(!(nm&&img.naturalWidth))return;
        try{const d=dims();if(!d[nm]){d[nm]=[img.naturalWidth,img.naturalHeight];const ks=Object.keys(d);if(ks.length>400)delete d[ks[0]];localStorage.setItem('bcbr_imgdim',JSON.stringify(d))}}catch(x){}
      };
      const falha=()=>{clearTimeout(tErro);tErro=setTimeout(()=>{if(img.complete&&img.naturalWidth)return;wrap.classList.remove('carregando');wrap.classList.add('erro')},window.__ntImgErroMs||4000)};
      // 1.92.3: vigia — pedido parado (service worker/rede sem resposta nem erro) não deixa o bloco cinza para sempre: visível e ainda carregando → baixa direto (plano B do shim); falhou → aviso de erro
      const vigia=()=>{clearTimeout(tPend);tPend=setTimeout(()=>{
        if(!wrap.isConnected||!wrap.classList.contains('carregando')||(img.complete&&img.naturalWidth))return;
        const r=wrap.getBoundingClientRect(),perto=wrap.offsetParent&&r.bottom>-1500&&r.top<innerHeight+1500;
        if(!perto){vigia();return}
        const nm=wrap.dataset.img;
        (nm&&window.BCBR?.imgDireto?window.BCBR.imgDireto(nm):Promise.reject()).then(u=>{if(wrap.dataset.img===nm&&img.getAttribute('src')!==u){img.loading='eager';img.src=u}}).catch(()=>{if(wrap.classList.contains('carregando')){wrap.classList.remove('carregando');wrap.classList.add('erro')}});
      },window.__ntImgPendMs||8000)};
      // 1.86.0: enquanto carrega, bloco neutro com brilho (nunca o icone de imagem quebrada); em erro, aviso discreto com toque para tentar de novo
      const er=document.createElement('span');er.className='nt-img-erro';er.contentEditable='false';er.textContent='Imagem não carregou · tocar para tentar de novo';er.addEventListener('click',ev=>{ev.preventDefault();ev.stopPropagation();wrap.classList.remove('erro');wrap.classList.add('carregando');delete img.dataset.bcbrTentou;pinta(atual,true)});wrap.appendChild(er);
      img.addEventListener('load',ok);
      img.addEventListener('error',()=>{if(img.getAttribute('src'))falha()});
      const pinta=(n,again)=>{
        const nome=ntNomeImg(n.attrs.src);
        wrap.dataset.img=nome;
        const srcN=(nome&&window.BCBR?.imgPronta?.(nome))||n.attrs.src||'';
        if(again||img.getAttribute('src')!==srcN){
          clearTimeout(tErro);wrap.classList.remove('erro');
          const dm=nome&&dims()[nome];if(dm)wrap.style.aspectRatio=dm[0]+'/'+dm[1];
          wrap.classList.add('carregando');
          img.removeAttribute('src');img.src=srcN;
          if(img.complete&&img.naturalWidth)ok();else vigia();
        }
        const lado=!!n.attrs.largura&&n.attrs.largura<=50;   // 2.9.0: até 50% fica ao lado da imagem vizinha
        wrap.classList.toggle('lado',lado);
        wrap.style.width=n.attrs.largura?(lado?`calc(${n.attrs.largura}% - 6px)`:n.attrs.largura+'%'):'';
        img.style.width=n.attrs.largura?'100%':'';
        const env=!!(nome&&NT_IMG_ENVIANDO.has(nome));
        wrap.classList.toggle('enviando',env);
        const ph=wrap.querySelector('.nt-img-ph');
        if(env&&!ph){const el=document.createElement('span');el.className='nt-img-ph';el.innerHTML='<span class="nt-giro"></span>Salvando…';wrap.appendChild(el)}
        else if(!env&&ph)ph.remove();
      };
      let atual=node,limpaArrasto=null;pinta(node);
      // 2.11.0: abre o editor de recorte (aparar bordas, girar, recortar)
      const rec=document.createElement('span');rec.className='nt-img-rec';rec.contentEditable='false';rec.title='Recortar imagem';rec.innerHTML=NT_SVG.scissors;
      rec.addEventListener('pointerdown',e=>{e.preventDefault();e.stopPropagation()});
      rec.addEventListener('click',e=>{e.preventDefault();e.stopPropagation();const pos=typeof getPos==='function'?getPos():null;if(typeof pos==='number')ntRecorte(view,pos,img)});
      wrap.appendChild(rec);
      for(const c of ['nw','ne','sw','se']){
        const h=document.createElement('span');h.className='nt-img-h';h.dataset.c=c;h.contentEditable='false';
        h.addEventListener('pointerdown',e=>{
          if(e.pointerType==='mouse'&&e.button!==0)return;
          e.preventDefault();e.stopPropagation();
          limpaArrasto?.();
          try{h.setPointerCapture?.(e.pointerId)}catch(x){}
          const startX=e.clientX,startW=img.getBoundingClientRect().width||wrap.getBoundingClientRect().width;
          const maxW=wrap.parentElement?.clientWidth||708,sign=(c==='ne'||c==='se')?1:-1;
          let lastPct=null;
          wrap.classList.add('resizing');
          const move=ev=>{
            const minPx=Math.min(60,maxW*0.15);
            const newPx=Math.max(minPx,Math.min(maxW,startW+sign*(ev.clientX-startX)));
            lastPct=Math.max(10,Math.min(100,Math.round((newPx/maxW)*100)));
            const lado=lastPct<=50;wrap.classList.toggle('lado',lado);
            wrap.style.width=lado?`calc(${lastPct}% - 6px)`:lastPct+'%';img.style.width='100%';
          };
          const fim=()=>{
            limpaArrasto?.();limpaArrasto=null;
            wrap.classList.remove('resizing');
            if(lastPct===null)return;
            const pos=typeof getPos==='function'?getPos():null;
            if(typeof pos!=='number')return;
            const cur=view.state.doc.nodeAt(pos);
            if(cur&&cur.type===atual.type&&cur.attrs.largura!==lastPct){
              const tr=view.state.tr.setNodeMarkup(pos,undefined,{...cur.attrs,largura:lastPct});
              try{tr.setSelection(TT.pm.state.NodeSelection.create(tr.doc,pos))}catch(x){}
              view.dispatch(tr);
            }
          };
          const cancel=()=>{limpaArrasto?.();limpaArrasto=null;wrap.classList.remove('resizing');pinta(atual)};
          h.addEventListener('pointermove',move);h.addEventListener('pointerup',fim);h.addEventListener('pointercancel',cancel);
          window.addEventListener('pointermove',move);window.addEventListener('pointerup',fim);window.addEventListener('pointercancel',cancel);
          limpaArrasto=()=>{
            h.removeEventListener('pointermove',move);h.removeEventListener('pointerup',fim);h.removeEventListener('pointercancel',cancel);
            window.removeEventListener('pointermove',move);window.removeEventListener('pointerup',fim);window.removeEventListener('pointercancel',cancel);
          };
        });
        wrap.appendChild(h);
      }
      return {dom:wrap,ignoreMutation:()=>true,stopEvent:e=>!!(e.target instanceof Element&&e.target.closest('.nt-img-h,.nt-img-rec')),update(n){if(n.type!==atual.type)return false;if(n.attrs.src!==atual.attrs.src||n.attrs.largura!==atual.attrs.largura)pinta(n);atual=n;return true},destroy(){limpaArrasto?.();limpaArrasto=null}};
    }},
  }).configure({inline:false,allowBase64:false});
}

// 2.11.0: imagens grandes seguidas (2+) viram uma só com ‹ n/N ›; roda do mouse ou deslizar troca como num exame; ⊞ mostra todas
const NT_CAR=()=>NT.carKey||(NT.carKey=new TT.pm.state.PluginKey('ntCarrossel'));
function ntCarGrupos(doc){
  const out=[];
  doc.descendants((n,pos)=>{
    if(!n.childCount||n.isTextblock)return;
    let run=[];const fecha=()=>{if(run.length>1)out.push(run);run=[]};
    n.forEach((f,off)=>{const p=pos+1+off;
      if(f.type.name==='image'&&!(f.attrs.largura&&f.attrs.largura<=50))run.push({pos:p,size:f.nodeSize});else fecha()});
    fecha();
  });
  return out;
}
const NT_ICO=(()=>{const v=d=>`<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
  return {esq:v('<path d="M15 6l-6 6 6 6"/>'),dir:v('<path d="M9 6l6 6-6 6"/>'),
    grade:v('<rect x="4" y="4" width="6.5" height="6.5" rx="1.6"/><rect x="13.5" y="4" width="6.5" height="6.5" rx="1.6"/><rect x="4" y="13.5" width="6.5" height="6.5" rx="1.6"/><rect x="13.5" y="13.5" width="6.5" height="6.5" rx="1.6"/>'),
    junta:v('<rect x="5" y="7" width="14" height="10" rx="2"/><path d="M8 4h8M8 20h8"/>')}})();
// 2.13.1: decodifica de antemão as imagens escondidas do mesmo carrossel (display:none adia a decodificação até a 1ª troca)
function ntCarDecodifica(view,ini){
  const run=ntCarGrupos(view.state.doc).find(r=>r[0].pos===ini);if(!run)return;
  for(const r of run){const img=view.nodeDOM(r.pos)?.querySelector?.('img');if(img&&!img.dataset.ntDec&&img.decode){img.dataset.ntDec='0';img.decode().then(()=>{img.dataset.ntDec='1'}).catch(()=>{delete img.dataset.ntDec})}}
}
function ntCarrosselExt(){
  const {Plugin}=TT.pm.state,{Decoration,DecorationSet}=TT.pm.view,K=NT_CAR();
  // 2.13.1: troca só depois de a imagem de destino estar decodificada (a 1ª troca piscava); espera no máximo 400 ms
  const muda=(view,ini,i)=>{
    const run=ntCarGrupos(view.state.doc).find(r=>r[0].pos===ini),img=run?.[i]&&view.nodeDOM(run[i].pos)?.querySelector?.('img');
    const vai=()=>{if(view.isDestroyed)return;const r2=ntCarGrupos(view.state.doc).find(r=>r[0].pos===ini);if(r2&&i<r2.length)view.dispatch(view.state.tr.setMeta(K,{ini,i}))};
    if(!img?.decode||img.dataset.ntDec==='1')return vai();
    Promise.race([img.decode().then(()=>{img.dataset.ntDec='1'}).catch(()=>{}),new Promise(r=>setTimeout(r,400))]).then(vai);
  };
  const calcCar=(doc,idx,todas)=>{
    const d=[];
    for(const run of ntCarGrupos(doc)){
      const ini=run[0].pos,N=run.length,ab=!!todas[ini],i=Math.min(Math.max(idx[ini]||0,0),N-1);
      if(!ab)run.forEach((r,j)=>d.push(Decoration.node(r.pos,r.pos+r.size,j===i?{class:'nt-car-at','data-car':String(ini)}:{class:'nt-car-oc'})));
      const fim=run[N-1].pos+run[N-1].size;
      d.push(Decoration.widget(fim,(view)=>{
        const el=document.createElement('div');el.className='nt-car';el.contentEditable='false';
        el.innerHTML=ab?`<button type="button" class="nt-car-j" data-a="j" title="Juntar numa imagem só">${NT_ICO.junta}<span>Juntar</span></button>`
          :`<div class="nt-car-p"><button type="button" data-a="-" aria-label="Anterior">${NT_ICO.esq}</button><span>${i+1} / ${N}</span><button type="button" data-a="+" aria-label="Próxima">${NT_ICO.dir}</button></div><button type="button" class="nt-car-t" data-a="t" title="Ver todas" aria-label="Ver todas">${NT_ICO.grade}</button>`;
        el.addEventListener('mousedown',e=>e.preventDefault());
        el.addEventListener('click',e=>{const a=e.target.closest('button')?.dataset.a;if(!a)return;e.preventDefault();e.stopPropagation();
          if(a==='t'||a==='j')view.dispatch(view.state.tr.setMeta(K,{ini,todas:a==='t'}));
          else muda(view,ini,(i+(a==='+'?1:-1)+N)%N)});
        return el;
      },{side:1,key:`car${ini}-${i}-${N}-${ab}`,ignoreSelection:true,stopEvent:()=>true}));
    }
    return d.length?DecorationSet.create(doc,d):DecorationSet.empty;
  };
  return TT.Extension.create({name:'ntCarrossel',addProseMirrorPlugins(){return [new Plugin({key:K,
    state:{init:(_,st)=>({idx:{},todas:{},deco:calcCar(st.doc,{},{})}),apply(tr,v){
      const me=tr.getMeta(K);
      if(!tr.docChanged&&!me)return v;
      let {idx,todas}=v;
      if(tr.docChanged){const m=(o)=>{const r={};for(const k in o)r[tr.mapping.map(+k)]=o[k];return r};idx=m(idx);todas=m(todas)}
      if(me){if('i' in me)idx={...idx,[me.ini]:me.i};if('todas' in me)todas={...todas,[me.ini]:me.todas}}
      return {idx,todas,deco:calcCar(tr.doc,idx,todas)};
    }},
    props:{
      decorations:st=>K.getState(st).deco,
      handleDOMEvents:{
        mouseover(view,e){
          let w=e.target instanceof Element&&e.target.closest('.nt-car-at, .nt-car');
          if(w?.classList.contains('nt-car'))while(w&&!w.dataset?.car)w=w.previousElementSibling;
          if(w?.dataset?.car&&!w._ntDec){w._ntDec=1;ntCarDecodifica(view,+w.dataset.car)}
          return false},
        wheel(view,e){
          const w=e.target instanceof Element&&e.target.closest('.nt-car-at');if(!w||e.ctrlKey)return false;
          const ini=+w.dataset.car,run=ntCarGrupos(view.state.doc).find(r=>r[0].pos===ini);if(!run)return false;
          e.preventDefault();
          const ac=(w._acc||0)+(e.deltaMode?e.deltaY*40:e.deltaY);
          if(Math.abs(ac)<40){w._acc=ac;return true}
          w._acc=0;const i=K.getState(view.state).idx[ini]||0,ni=Math.min(Math.max(i+Math.sign(ac),0),run.length-1);
          if(ni!==i)muda(view,ini,ni);
          return true;
        },
        touchstart(view,e){const w=e.target instanceof Element&&e.target.closest('.nt-car-at');if(w?.dataset?.car&&!w._ntDec){w._ntDec=1;ntCarDecodifica(view,+w.dataset.car)}if(w&&e.touches.length===1)w._tx=[e.touches[0].clientX,e.touches[0].clientY];return false},
        touchend(view,e){
          const w=e.target instanceof Element&&e.target.closest('.nt-car-at');if(!w?._tx)return false;
          const t=e.changedTouches[0],dx=t.clientX-w._tx[0],dy=t.clientY-w._tx[1];w._tx=null;
          if(Math.abs(dx)<40||Math.abs(dx)<Math.abs(dy)*1.5)return false;
          const ini=+w.dataset.car,run=ntCarGrupos(view.state.doc).find(r=>r[0].pos===ini);if(!run)return false;
          const i=K.getState(view.state).idx[ini]||0;muda(view,ini,(i+(dx<0?1:-1)+run.length)%run.length);return true;
        },
      },
    }})]}});
}

// 2.11.0: editor de recorte — arrastar para marcar, cantos para ajustar, aparar bordas escuras, girar; salva como imagem nova (Ctrl+Z volta)
async function ntRecorte(view,pos,imgEl){
  let bmp;
  try{bmp=await createImageBitmap(await (await fetch(imgEl.currentSrc||imgEl.src)).blob())}catch(e){toast('Não consegui abrir esta imagem para recortar.');return}
  let fonte=document.createElement('canvas');fonte.width=bmp.width;fonte.height=bmp.height;fonte.getContext('2d').drawImage(bmp,0,0);
  const ov=document.createElement('div');ov.className='nt-recorte';
  ov.innerHTML='<div class="nt-recorte-c"><canvas></canvas><div class="nt-recorte-q"><i data-c="nw"></i><i data-c="ne"></i><i data-c="sw"></i><i data-c="se"></i></div></div>'
    +'<div class="nt-recorte-b">'+(view.state.doc.nodeAt(pos)?.attrs.orig?'<button type="button" data-a="orig" title="Volta para a imagem antes do recorte">Original</button>':'')+'<button type="button" data-a="aparar">Aparar bordas</button><button type="button" data-a="girar">Girar</button><button type="button" data-a="tudo">Imagem toda</button><button type="button" data-a="cancelar">Cancelar</button><button type="button" data-a="salvar" class="pri">Salvar</button></div>';
  document.body.appendChild(ov);
  const cv=ov.querySelector('canvas'),q=ov.querySelector('.nt-recorte-q');
  let r,esc=1;
  const desenha=()=>{
    esc=Math.min(1,(innerWidth*0.92)/fonte.width,(innerHeight*0.78)/fonte.height);
    cv.width=Math.round(fonte.width*esc);cv.height=Math.round(fonte.height*esc);
    cv.getContext('2d').drawImage(fonte,0,0,cv.width,cv.height);caixa();
  };
  const caixa=()=>Object.assign(q.style,{left:r.x*esc+'px',top:r.y*esc+'px',width:r.w*esc+'px',height:r.h*esc+'px'});
  const tudo=()=>{r={x:0,y:0,w:fonte.width,h:fonte.height}};
  tudo();desenha();
  const fecha=()=>{ov.remove();removeEventListener('keydown',tecla,true)};
  const tecla=e=>{if(e.key==='Escape'){e.preventDefault();e.stopPropagation();fecha()}};addEventListener('keydown',tecla,true);
  let arr=null;
  ov.querySelector('.nt-recorte-c').addEventListener('pointerdown',e=>{
    e.preventDefault();const b=cv.getBoundingClientRect(),px=(e.clientX-b.left)/esc,py=(e.clientY-b.top)/esc;
    const c=e.target.dataset?.c;
    arr={modo:c||(e.target===q&&!(r.w>=fonte.width-1&&r.h>=fonte.height-1)?'mover':'novo'),px,py,r0:{...r}};
    if(arr.modo==='novo')r={x:px,y:py,w:1,h:1};
    e.target.setPointerCapture?.(e.pointerId);
  });
  ov.addEventListener('pointermove',e=>{
    if(!arr)return;const b=cv.getBoundingClientRect(),W=fonte.width,H=fonte.height;
    const px=Math.min(Math.max((e.clientX-b.left)/esc,0),W),py=Math.min(Math.max((e.clientY-b.top)/esc,0),H),o=arr.r0;
    if(arr.modo==='mover'){r.x=Math.min(Math.max(o.x+px-arr.px,0),W-o.w);r.y=Math.min(Math.max(o.y+py-arr.py,0),H-o.h)}
    else{let x1=o.x,y1=o.y,x2=o.x+o.w,y2=o.y+o.h;
      if(arr.modo==='novo'){x1=arr.px;y1=arr.py;x2=px;y2=py}
      else{if(arr.modo.includes('w'))x1=px;if(arr.modo.includes('e'))x2=px;if(arr.modo.includes('n'))y1=py;if(arr.modo.includes('s'))y2=py}
      r={x:Math.min(x1,x2),y:Math.min(y1,y2),w:Math.max(Math.abs(x2-x1),8),h:Math.max(Math.abs(y2-y1),8)}}
    caixa();
  });
  ov.addEventListener('pointerup',()=>{arr=null});
  ov.querySelector('.nt-recorte-b').addEventListener('click',async e=>{
    const a=e.target.closest('button')?.dataset.a;if(!a)return;
    if(a==='cancelar')return fecha();
    if(a==='tudo'){tudo();caixa()}
    if(a==='orig'){const o=ntNomeImg(view.state.doc.nodeAt(pos)?.attrs.orig),u=(o&&window.BCBR?.imgPronta?.(o))||view.state.doc.nodeAt(pos)?.attrs.orig;
      try{const b=await createImageBitmap(await (await fetch(u)).blob());fonte=document.createElement('canvas');fonte.width=b.width;fonte.height=b.height;fonte.getContext('2d').drawImage(b,0,0);tudo();desenha()}catch(x){toast('Não consegui abrir a imagem original.')}}
    if(a==='aparar'){r=ntBordasUteis(fonte);caixa()}
    if(a==='girar'){const g=document.createElement('canvas');g.width=fonte.height;g.height=fonte.width;const x=g.getContext('2d');x.translate(g.width,0);x.rotate(Math.PI/2);x.drawImage(fonte,0,0);fonte=g;tudo();desenha()}
    if(a==='salvar'){
      const o=document.createElement('canvas');o.width=Math.round(r.w);o.height=Math.round(r.h);
      o.getContext('2d').drawImage(fonte,r.x,r.y,r.w,r.h,0,0,o.width,o.height);
      const blob=await new Promise(res=>o.toBlob(res,'image/jpeg',0.9));fecha();
      if(blob)ntTrocaImagem(view,pos,blob);
    }
  });
}
// 2.12.0: retângulo rente ao conteúdo (crânio etc.): limiar adaptado ao brilho da imagem, junta buracos pequenos,
// descarta faixas pequenas só quando coladas à borda (texto, régua) e deixa 1% de folga. Mesmo algoritmo do apara() do tema.py.
function ntFaixaUtil(v,n){
  const r=[];let ini=-1;v.forEach((x,i)=>{if(x>0.03&&ini<0)ini=i;if(x<=0.03&&ini>=0){r.push([ini,i]);ini=-1}});if(ini>=0)r.push([ini,n]);
  if(!r.length)return null;const gap=Math.max(2,Math.round(n*0.03)),m=[r[0]];
  for(const [a,b] of r.slice(1)){if(a-m[m.length-1][1]<=gap)m[m.length-1][1]=b;else m.push([a,b])}
  const big=Math.max(...m.map(([a,b])=>b-a)),bd=n*0.12,k=m.filter(([a,b])=>b-a>=0.25*big||(a>bd&&b<n-bd));
  return [k[0][0],k[k.length-1][1]];
}
function ntBordasUteis(cv){
  const W=cv.width,H=cv.height,k=Math.min(1,400/Math.max(W,H)),w=Math.max(1,Math.round(W*k)),h=Math.max(1,Math.round(H*k));
  const t=document.createElement('canvas');t.width=w;t.height=h;const x=t.getContext('2d');x.drawImage(cv,0,0,w,h);
  const d=x.getImageData(0,0,w,h).data,L=new Uint8Array(w*h),hist=new Array(256).fill(0);
  for(let i=0;i<w*h;i++){const v=Math.round(d[i*4]*0.3+d[i*4+1]*0.59+d[i*4+2]*0.11);L[i]=v;hist[v]++}
  let p=255;for(let ac=0;p>0;p--){ac+=hist[p];if(ac>=w*h*0.01)break}
  const lim=Math.max(8,Math.min(24,Math.round(p*0.12)));
  const lin=(x1,x2)=>{const v=[];for(let y=0;y<h;y++){let n=0;for(let xx=x1;xx<x2;xx++)if(L[y*w+xx]>lim)n++;v.push(n/Math.max(1,x2-x1))}return v};
  const col=(y1,y2)=>{const v=[];for(let xx=0;xx<w;xx++){let n=0;for(let y=y1;y<y2;y++)if(L[y*w+xx]>lim)n++;v.push(n/Math.max(1,y2-y1))}return v};
  const tudo={x:0,y:0,w:W,h:H};
  let fy=ntFaixaUtil(lin(0,w),h);if(!fy)return tudo;
  let fx=ntFaixaUtil(col(fy[0],fy[1]),w);if(!fx)return tudo;
  fy=ntFaixaUtil(lin(fx[0],fx[1]),h)||fy;
  const m=Math.max(1,Math.round(Math.max(w,h)*0.01));
  const x1=Math.max(0,fx[0]-m),y1=Math.max(0,fy[0]-m),x2=Math.min(w,fx[1]+m),y2=Math.min(h,fy[1]+m);
  return {x:x1/k,y:y1/k,w:(x2-x1)/k,h:(y2-y1)/k};
}
async function ntTrocaImagem(view,pos,blob){
  const nome='nota-'+smId()+'.jpg';
  await ntImgSalvaCache(nome,blob);ntImgMarcaEnvio(nome,true);
  const cur=view.state.doc.nodeAt(pos);if(cur?.type.name!=='image'){ntImgMarcaEnvio(nome,false);return}
  view.dispatch(view.state.tr.setNodeMarkup(pos,undefined,{...cur.attrs,src:'./img/'+nome,orig:cur.attrs.orig||cur.attrs.src}));
  try{
    const nf=await ntImgEnvia(blob,nome);
    if(nf&&nf!==nome){const tr=view.state.tr;let t=false;view.state.doc.descendants((n,np)=>{if(n.type.name==='image'&&n.attrs.src==='./img/'+nome){tr.setNodeMarkup(np,undefined,{...n.attrs,src:'./img/'+nf});t=true}});if(t)view.dispatch(tr)}
    ntImgPendMarca(nome,false);ntImgMarcaEnvio(nome,false);
  }catch(e){ntImgMarcaEnvio(nome,false);if(e?.chave){toast('A chave do GitHub foi recusada (401).');return}ntImgPendMarca(nome,true);toast('Imagem salva neste aparelho; será enviada assim que conectar.')}
}

function ntDestaque(){
  return TT.Node.create({name:'callout',group:'block',content:'block+',defining:true,
    addAttributes(){return {icone:{default:'💡',parseHTML:el=>el.getAttribute('data-icone')||'💡',renderHTML:a=>({'data-icone':a.icone})}}},
    parseHTML(){return [{tag:'div[data-type="callout"]',contentElement:'.nt-callout-c'}]},
    renderHTML({node,HTMLAttributes}){return ['div',TT.mergeAttributes(HTMLAttributes,{'data-type':'callout',class:'nt-callout'}),['span',{class:'nt-callout-i',contenteditable:'false'},node.attrs.icone],['div',{class:'nt-callout-c'},0]]},
  });
}
// Toggle: aberto/fechado fica no DOM (classe is-open) e no aparelho; nunca no documento.
function ntToggle(c){
  return TT.ext.Details.extend({
    addNodeView(){return ({node})=>{
      const dom=document.createElement('div');dom.setAttribute('data-type','details');
      const tg=document.createElement('button');tg.type='button';tg.className='nt-seta';tg.contentEditable='false';tg.tabIndex=-1;tg.setAttribute('aria-label','Abrir ou fechar o toggle');tg.textContent='▶';
      const conteudo=document.createElement('div');conteudo.className='nt-tgl-c';dom.append(tg,conteudo);
      let id=node.attrs.id,padrao=ntEhToggleImg(node)&&!ntFechaImgPg(c);
      const poe=()=>{if(id)dom.dataset.id=id;if(padrao)dom.dataset.imgTgl='1';else delete dom.dataset.imgTgl;ntPoeAberto(dom,ntAberto(id,padrao),true)};poe();
      let toq=null,ultToq=0;
      const alterna=()=>{const a=!dom.classList.contains('is-open');ntAbreFixo(dom,a);ntAbertoSalva(id,a,padrao)};
      tg.addEventListener('mousedown',e=>{e.preventDefault();e.stopPropagation()});   // não rouba o foco do editor (teclado do celular não aparece)
      tg.addEventListener('touchstart',e=>{const t=e.changedTouches?.[0];if(!t)return;toq={x:t.clientX,y:t.clientY,mov:false,focado:!!document.activeElement?.closest?.('.ProseMirror')}},{passive:true});
      tg.addEventListener('touchmove',e=>{if(!toq)return;const t=e.changedTouches?.[0];if(t&&Math.hypot(t.clientX-toq.x,t.clientY-toq.y)>8)toq.mov=true},{passive:true});
      tg.addEventListener('touchend',e=>{
        if(!toq)return;const cur=toq;toq=null;if(cur.mov)return;
        e.preventDefault();e.stopPropagation();ultToq=Date.now();alterna();
        if(!cur.focado&&document.activeElement?.closest?.('.ProseMirror'))document.activeElement.blur();
      });
      tg.addEventListener('click',()=>{if(Date.now()-ultToq<450)return;alterna()});
      return {dom,contentDOM:conteudo,
        ignoreMutation:m=>m.type==='selection'?false:tg.contains(m.target)||!dom.contains(m.target)||dom===m.target,
        update(n){if(n.type!==node.type)return false;padrao=ntEhToggleImg(n)&&!ntFechaImgPg(c);if(padrao)dom.dataset.imgTgl='1';else delete dom.dataset.imgTgl;if(n.attrs.id!==id){id=n.attrs.id;poe()}return true}};
    }},
  });
}
// Identificação: todo bloco de TOPO e todo toggle (em qualquer nível) tem `id`; repetido (cópia/divisão) ganha id novo.
const NT_COM_ID=['paragraph','heading','details','bulletList','orderedList','taskList','blockquote','callout','table','image','horizontalRule','paginaLink'];
function ntIds(){
  const {Plugin,PluginKey}=TT.pm.state;
  return TT.Extension.create({name:'idBloco',
    addGlobalAttributes(){return [{types:NT_COM_ID,attributes:{id:{default:null,parseHTML:el=>el.getAttribute('data-id'),renderHTML:a=>a.id?{'data-id':a.id}:{}}}}]},
    addProseMirrorPlugins(){return [new Plugin({key:new PluginKey('idBloco'),appendTransaction(trs,antes,depois){
      if(!trs.some(t=>t.docChanged)||ntSoTextoEmBloco(trs))return null;
      const vistos=new Set(),tr=depois.tr;let mudou=false;
      depois.doc.descendants((n,pos,pai)=>{
        if(!NT_COM_ID.includes(n.type.name))return !n.isTextblock&&n.type.name!=='table';
        const precisa=pai===depois.doc||n.type.name==='details';let id=n.attrs.id;
        if(id&&vistos.has(id))id=null;
        if(!id&&precisa){id=ntNovoId();tr.setNodeMarkup(pos,undefined,{...n.attrs,id});mudou=true}
        if(id)vistos.add(id);
        if(n.isTextblock||n.type.name==='table')return false;
      });
      return mudou?tr.setMeta('addToHistory',false):null}})]},
  });
}

// 1.57: recuo de bloco (Tab/Shift+Tab). `indent` (1, 2…; ausente = 0) em qualquer bloco de topo/toggle/destaque/citação: o bloco recuado é "filho" do anterior
// menos recuado (como no Notion), sem mudar o schema nem o formato salvo ({id,atualizado,conteudo}; conteudo.attrs.indent). Máx. 1 nível abaixo do anterior;
// o plugin normaliza (1º do pai sem recuo; colar/mover/apagar nunca deixam salto). A aparência é uma decoração (classe nt-rec + --rec), válida p/ nodeviews.
// 2.13.5: toggle vazio (só um parágrafo vazio dentro) ganha a classe nt-tgl-vazio: seta mais clara, como no Notion. Toggle guardado para montar depois (lazy) não conta como vazio.
function ntTglVazioExt(c){
  const {Plugin,PluginKey}=TT.pm.state,{Decoration,DecorationSet}=TT.pm.view,K=new PluginKey('tglVazio');
  const calc=doc=>{const d=[];doc.descendants((n,pos)=>{if(n.type.name!=='details')return !n.isTextblock;
    const cont=n.childCount===2?n.lastChild:null,vazio=!!cont&&cont.childCount===1&&cont.firstChild.type.name==='paragraph'&&!cont.firstChild.content.size&&!c?.lazy?.has(n.attrs.id);
    if(vazio)d.push(Decoration.node(pos,pos+n.nodeSize,{class:'nt-tgl-vazio'}));return true});return DecorationSet.create(doc,d)};
  const tocaDetVazio=tr=>{
    if(!ntSoTextoEmBloco([tr]))return true;
    for(let i=0;i<tr.steps.length;i++){
      const s=tr.steps[i],d0=tr.docs?.[i];if(!d0)return true;
      try{
        const $a=d0.resolve(s.from);
        if($a.depth>=2&&$a.node($a.depth-1).type.name==='detailsContent'&&$a.node($a.depth-1).childCount===1&&$a.parent.type.name==='paragraph'){
          const tamAntes=$a.parent.content.size,tamDepois=tamAntes-(s.to-s.from)+s.slice.content.size;
          if((tamAntes===0)!==(tamDepois===0))return true;
        }
      }catch(e){return true}
    }
    return false;
  };
  return TT.Extension.create({name:'tglVazio',addProseMirrorPlugins(){return [new Plugin({key:K,
    state:{init:(_,st)=>calc(st.doc),apply:(tr,old)=>!tr.docChanged?old:tocaDetVazio(tr)?calc(tr.doc):old.map(tr.mapping,tr.doc)},
    props:{decorations:st=>K.getState(st)}})]}});
}
function ntLinkPgCartaoExt(){
  const {Plugin,PluginKey}=TT.pm.state,{Decoration,DecorationSet}=TT.pm.view,K=new PluginKey('linkPgCartao');
  const ehPg=n=>{
    if(n.type.name!=='paragraph'||!n.content.size)return false;
    let ok=true,tem=false;
    n.forEach(f=>{if(!f.isText||!f.marks.some(m=>m.type.name==='link'&&/\?pagina=/.test(String(m.attrs?.href||''))))ok=false;else if(f.text.trim())tem=true});
    return ok&&tem;
  };
  const calc=doc=>{
    const d=[];doc.descendants((n,pos)=>{if(ehPg(n)){d.push(Decoration.node(pos,pos+n.nodeSize,{class:'nt-p-link'}));return false}});
    return d.length?DecorationSet.create(doc,d):DecorationSet.empty;
  };
  const tocaLinkPg=tr=>{
    if(!ntSoTextoEmBloco([tr]))return true;
    for(let i=0;i<tr.steps.length;i++){
      const s=tr.steps[i],d0=tr.docs?.[i];if(!d0)return true;
      try{
        const $a=d0.resolve(s.from);
        if($a.parent.type.name==='paragraph'){
          if(ehPg($a.parent))return true;
          let temLink=false;
          s.slice.content.forEach(n=>{if(n.marks?.some(m=>m.type.name==='link'&&/\?pagina=/.test(String(m.attrs?.href||''))))temLink=true});
          if(temLink||/\?pagina=/.test(s.slice.content.textBetween(0,s.slice.content.size,'')))return true;
          const nb=tr.doc.resolve(tr.mapping.slice(i).map(s.from,-1)).parent;
          if(ehPg(nb))return true;
        }
      }catch(e){return true}
    }
    return false;
  };
  return TT.Extension.create({name:'linkPgCartao',addProseMirrorPlugins(){return [new Plugin({key:K,state:{init:(_,s)=>calc(s.doc),apply(tr,set,_,s){return !tr.docChanged?set:tocaLinkPg(tr)?calc(s.doc):set.map(tr.mapping,tr.doc)}},props:{decorations(s){return K.getState(s)}}})]}});
}
function ntRecuoExt(){
  return TT.Extension.create({name:'recuoBloco',
    addGlobalAttributes(){return [{types:NT_COM_ID,attributes:{indent:{default:null,keepOnSplit:true,parseHTML:el=>{const n=parseInt(el.getAttribute('data-indent'),10);return n>0?Math.min(n,8):null},renderHTML:a=>a.indent?{'data-indent':a.indent}:{}}}}]},
    addProseMirrorPlugins(){
      const {Plugin,PluginKey}=TT.pm.state,{Decoration,DecorationSet}=TT.pm.view,K=new PluginKey('recuoDeco');
      const calc=doc=>{
        const d=[];doc.descendants((n,pos,pai)=>{
          if(n.isText||n.isTextblock||n.type.name==='table'){if(n.attrs?.indent>0&&pai&&NT_PAIS.has(pai.type.name))d.push(Decoration.node(pos,pos+n.nodeSize,{class:'nt-rec',style:'--rec:'+n.attrs.indent}));return false}
          if(n.attrs?.indent>0&&pai&&NT_PAIS.has(pai.type.name))d.push(Decoration.node(pos,pos+n.nodeSize,{class:'nt-rec',style:'--rec:'+n.attrs.indent}));
        });
        return d.length?DecorationSet.create(doc,d):DecorationSet.empty;
      };
      return [new Plugin({key:K,state:{init:(_,s)=>calc(s.doc),apply(tr,set,_,s){return !tr.docChanged?set:ntSoTextoEmBloco([tr])?set.map(tr.mapping,tr.doc):calc(s.doc)}},props:{decorations(s){return K.getState(s)}}}),
      new Plugin({key:new PluginKey('recuoNorm'),appendTransaction(trs,antes,depois){
        if(!trs.some(t=>t.docChanged)||ntSoTextoEmBloco(trs))return null;
        const tr=depois.tr;let mudou=false;
        const norm=(pai,ini)=>{
          let ant=-1;
          pai.forEach((n,off,i)=>{
            const x=n.attrs?.indent||0,ok=Math.min(x,i?ant+1:0);ant=ok;
            if(ok!==x){tr.setNodeMarkup(ini+off,undefined,{...n.attrs,indent:ok||null});mudou=true}
          });
        };
        norm(depois.doc,0);
        depois.doc.descendants((pai,pp)=>{if(pai.isTextblock||pai.type.name==='table')return false;if(NT_PAIS.has(pai.type.name))norm(pai,pp+1)});
        return mudou?tr.setMeta('addToHistory',false):null}})];
    },
  });
}

// "> " no começo da linha vira toggle (citação fica no menu "/")
// 1.53: "> " na linha que já tem texto (ou vazia) vira toggle com o texto como título, como no Notion. No 1º parágrafo de um item de lista (onde um
// toggle não cabe) o item inteiro vira o toggle e o que havia dentro dele (lista aninhada etc.) vira o conteúdo; a lista se divide em volta dele.
function ntLinhaViraToggle({tr,dispatch,state}){
  const $=tr.selection.$from,tb=$.parent,N=state.schema.nodes,d=$.depth,pai=$.node(d-1);
  if(!tb.isTextblock||!['paragraph','heading'].includes(tb.type.name))return false;
  const noItem=ntEhItem(pai)&&$.index(d-1)===0;
  if(!noItem&&!pai.canReplaceWith($.index(d-1),$.index(d-1)+1,N.details))return false;
  if(!dispatch)return true;
  const id=tb.attrs.id||null,indent=!noItem?(tb.attrs?.indent||null):($.node(d-2).attrs?.indent||null),filhos=noItem?pai.content.cut(tb.nodeSize):null,resto=filhos&&filhos.childCount?filhos:N.paragraph.create(),
    det=N.details.create({id,...(indent?{indent}:{})},[N.detailsSummary.create(null,tb.content),N.detailsContent.create(null,resto)]);
  ntAbertoSalva(id,false);let pos=$.before();
  if(!noItem)tr.replaceWith(pos,pos+tb.nodeSize,det);
  else{
    const lista=$.node(d-2),listaPos=$.before(d-2),antes=lista.content.cut(0,$.before(d-1)-$.start(d-2)),depois=lista.content.cut($.after(d-1)-$.start(d-2)),partes=[];
    if(antes.childCount)partes.push(lista.copy(antes));
    pos=listaPos+(partes[0]?.nodeSize||0);partes.push(det);
    if(depois.childCount)partes.push(lista.type.create(antes.childCount?{...lista.attrs,id:null}:lista.attrs,depois));
    tr.replaceWith(listaPos,listaPos+lista.nodeSize,partes);
  }
  tr.setSelection(TT.pm.state.TextSelection.create(tr.doc,pos+2+$.parentOffset));return true;
}
function ntToggleViraLista({tr,dispatch,state},ctx){
  const $=tr.selection.$from,sum=$.parent,N=state.schema.nodes;
  if(sum.type.name!=='detailsSummary')return false;
  const d=$.depth-1,det=$.node(d),pai=$.node(d-1),idx=$.index(d-1);
  if(!pai.canReplaceWith(idx,idx+1,N.bulletList))return false;
  if(!dispatch)return true;
  const c=ctx||[NT,NP].find(x=>x?.ed?.state===state);
  let cont=det.lastChild;
  if(c?.lazy?.has(det.attrs?.id)&&ntLazyEhToque(cont)){
    const js=c.lazy.get(det.attrs.id);c.lazy.delete(det.attrs.id);
    cont=N.detailsContent.create(null,js.map(j=>state.schema.nodeFromJSON(j)));
  }
  const ini=$.before(d),itemFilhos=[N.paragraph.create(null,sum.content)],extras=[];
  const vazio=cont.childCount===1&&cont.firstChild.type.name==='paragraph'&&!cont.firstChild.content.size;
  if(!vazio)cont.forEach(n=>{
    if(['paragraph','bulletList','orderedList','taskList','blockquote'].includes(n.type.name))itemFilhos.push(n);else extras.push(n);
  });
  const lista=N.bulletList.create(det.attrs?.indent?{indent:det.attrs.indent}:null,[N.listItem.create(null,itemFilhos)]);
  tr.replaceWith(ini,ini+det.nodeSize,[lista,...extras]);
  try{tr.setSelection(TT.pm.state.TextSelection.create(tr.doc,ini+3+$.parentOffset))}catch(e){}
  return true;
}
function ntRegraToggle(c){
  return TT.Extension.create({name:'regraToggle',addInputRules(){return [
    new TT.InputRule({find:/^\s*>\s$/,handler:({range,chain})=>{chain().deleteRange(range).command(ntLinhaViraToggle).run()}}),
    new TT.InputRule({find:/^\s*-\s$/,handler:({state,range,chain})=>{
      const $=state.selection.$from;if($.parent.type.name!=='detailsSummary')return null;
      chain().deleteRange(range).command(a=>ntToggleViraLista(a,c)).run();
    }})
  ]}});
}
function ntAtalhos(c){
  return TT.Extension.create({name:'atalhosNotas',priority:1000,addKeyboardShortcuts(){return {
    'Mod-Shift-h':()=>{const u=ntCorPadrao()||{tipo:'fundo',cor:'amarelo'};ntAplicaCor(this.editor,u.tipo,u.cor);return true},
    'Mod-k':()=>{ntLink(c);return true},
    'Mod-a':()=>{   // dentro de um toggle: primeiro seleciona só esse bloco; repetir seleciona a página inteira
      const s=this.editor.state.selection;if(s.node)return false;
      for(let d=s.$from.depth;d>0;d--)if(s.$from.node(d).type.name==='details')return this.editor.commands.setNodeSelection(s.$from.before(d));
      return false;
    },
    'Backspace':()=>ntToggleParaParagrafo(this.editor,true)||ntBackspaceNoToggle(this.editor),
    'Delete':()=>ntToggleParaParagrafo(this.editor,false),
    'Enter':()=>ntDivideToggle(this.editor),
    'ArrowDown':()=>ntSetaBaixo(this.editor),
    'Mod-Alt-t':()=>ntTodosNo(c),'Mod-Enter':()=>ntToggleCursor(c),
    'Tab':()=>ntTab(this.editor,false),'Shift-Tab':()=>ntTab(this.editor,true)}}});
}
function ntToggleParaParagrafo(ed,comTexto=false){
  let {state,view}=ed,s=state.selection,$=s.$from;
  if(!s.empty||$.parent.type.name!=='detailsSummary'||$.parentOffset!==0)return false;
  if(!comTexto&&$.parent.content.size)return false;
  let det=$.node($.depth-1);
  const c=ntCtxDeEd(ed);
  if(ntGaranteToggleMontado(c,ed,det)){
    state=ed.state;s=state.selection;$=s.$from;
    if($.parent.type.name!=='detailsSummary')return false;
    det=$.node($.depth-1);
  }
  const ini=$.before($.depth-1),cont=det.lastChild,N=state.schema.nodes;
  let vazio=true;cont.forEach(n=>{if(n.type.name!=='paragraph'||n.content.size)vazio=false});
  const attrs=det.attrs.indent?{indent:det.attrs.indent}:null;
  const tr=state.tr,nos=[N.paragraph.create(attrs,$.parent.content)];
  if(!vazio)cont.forEach(n=>nos.push(n));
  tr.replaceWith(ini,ini+det.nodeSize,nos);
  try{tr.setSelection(TT.pm.state.TextSelection.create(tr.doc,ini+1))}catch(e){}
  view.dispatch(tr.scrollIntoView());return true;
}
function ntBackspaceNoToggle(ed){
  const {state,view}=ed,s=state.selection,$=s.$from;
  if(!s.empty||$.parentOffset!==0||$.depth<2||$.parent.type.name!=='paragraph')return false;
  const cont=$.node($.depth-1);
  if(cont.type.name!=='detailsContent'||$.index($.depth-1)!==0)return false;
  const det=$.node($.depth-2),detIni=$.before($.depth-2),sumFim=detIni+det.firstChild.nodeSize;
  const p=$.parent,pIni=$.before(),pFim=$.after(),tr=state.tr;
  if(p.content.size){
    if(cont.childCount>1)tr.delete(pIni,pFim);
    else tr.replaceWith(pIni,pFim,state.schema.nodes.paragraph.create());
    tr.insert(sumFim,p.content);
  }else if(cont.childCount>1){
    tr.delete(pIni,pFim);
  }
  try{tr.setSelection(TT.pm.state.TextSelection.create(tr.doc,sumFim))}catch(e){}
  view.dispatch(tr.scrollIntoView());return true;
}
function ntDivideToggle(ed){
  if(document.querySelector('.nt-slash'))return false;
  const {state,view}=ed,s=state.selection,$=s.$from;
  if($.parent.type.name!=='detailsSummary'||!$.sameParent(s.$to))return false;
  if(s.empty&&$.parentOffset===$.parent.content.size){
    // 1.74 / 1.92.5: Enter no FIM do título do toggle vai para a 1ª linha dentro (se aberto) ou 1ª linha fora na mesma coluna (se fechado); título vazio num toggle vazio sai para parágrafo.
    const det=$.node($.depth-1),cont=det.lastChild,N=state.schema.nodes,ini=$.before($.depth-1);
    const vazio=cont.childCount===1&&cont.firstChild.type.name==='paragraph'&&!cont.firstChild.content.size;
    const tr=state.tr,fim=ini+det.nodeSize;
    const attrs=det.attrs.indent?{indent:det.attrs.indent}:null;
    if(vazio&&!$.parent.content.size){
      if($.node($.depth-2).canReplaceWith($.index($.depth-2),$.index($.depth-2)+1,N.paragraph)){tr.replaceWith(ini,fim,N.paragraph.create(attrs));tr.setSelection(TT.pm.state.TextSelection.create(tr.doc,ini+1));view.dispatch(tr.scrollIntoView());return true}
      return false;
    }
    const dom=view.nodeDOM(ini),aberto=dom instanceof Element&&dom.classList.contains('is-open');
    if(!aberto||vazio){   // 2.9.0 (estilo Notion): fechado ou sem nada dentro, a linha de baixo também começa como toggle
      const novo=N.details.create({...det.attrs,id:null},[N.detailsSummary.create(),N.detailsContent.create(null,[N.paragraph.create()])]);
      tr.insert(fim,novo);
      try{tr.setSelection(TT.pm.state.TextSelection.create(tr.doc,fim+2))}catch(x){}
      view.dispatch(tr.scrollIntoView());return true;
    }
    if(aberto){
      const contIni=ini+1+det.firstChild.nodeSize+1;
      if(!vazio)tr.insert(contIni,N.paragraph.create());
      try{tr.setSelection(TT.pm.state.TextSelection.create(tr.doc,contIni+1))}catch(x){}
      view.dispatch(tr.scrollIntoView());return true;
    }
    tr.insert(fim,N.paragraph.create(attrs));
    try{tr.setSelection(TT.pm.state.TextSelection.create(tr.doc,fim+1))}catch(x){}
    view.dispatch(tr.scrollIntoView());return true;
  }
  const tr=state.tr;
  if(!s.empty)tr.delete(s.from,s.to);
  const pos=tr.selection.from,$p=tr.doc.resolve(pos),sum=$p.parent,det=$p.node($p.depth-1);
  if(sum.type.name!=='detailsSummary'||det.type.name!=='details')return false;
  const depois=sum.content.cut($p.parentOffset),sumFim=$p.end(),detFim=$p.after($p.depth-1),N=state.schema.nodes,passos=tr.steps.length;
  if(pos<sumFim)tr.delete(pos,sumFim);
  const ins=tr.mapping.slice(passos).map(detFim),novo=N.details.create({...det.attrs,id:null},[N.detailsSummary.create(null,depois),N.detailsContent.create(null,[N.paragraph.create()])]);
  tr.insert(ins,novo);
  try{tr.setSelection(TT.pm.state.TextSelection.create(tr.doc,ins+2))}catch(e){}
  view.dispatch(tr.scrollIntoView());return true;
}
function ntSetaBaixo(ed){
  if(document.querySelector('.nt-slash')||document.activeElement?.closest?.('.nt-busca'))return false;
  const {state,view}=ed,s=state.selection,{$from}=s,doc=state.doc;
  let emTab=false;for(let d=$from.depth;d>0;d--)if($from.node(d).type.name==='table'){emTab=true;break}
  if(!s.empty||s.node||emTab)return false;
  if(!view.endOfTextblock('down')){
    if($from.parent.type.name==='detailsSummary'){
      try{
        const r=view.coordsAtPos(s.from),ini=$from.start(),fim=$from.end();
        const hit=view.posAtCoords({left:r.left,top:r.bottom+4});
        if(hit&&hit.pos>s.from&&hit.pos>=ini&&hit.pos<=fim){
          view.dispatch(state.tr.setSelection(TT.pm.state.TextSelection.create(doc,hit.pos)).scrollIntoView());
          return true;
        }
      }catch(x){}
    }
    return false;
  }
  let depois=$from.after();
  if($from.parent.type.name==='detailsSummary'){
    const dDet=$from.depth-1,detPos=$from.before(dDet);
    if(!view.nodeDOM(detPos)?.classList?.contains('is-open'))depois=$from.after(dDet);
  }
  let destPos=null;
  const achaProx=(pai,ini)=>{
    for(let i=0;i<pai.childCount&&destPos==null;i++){
      const ch=pai.child(i),pos=ini,fim=pos+ch.nodeSize;
      ini=fim;
      if(fim<=depois)continue;
      if(ch.type.name==='details'){
        if(ch.childCount>=1){
          const sumPos=pos+1;
          if(sumPos>=depois){destPos=sumPos;return}
        }
        if(destPos==null&&ch.childCount>=2&&view.nodeDOM(pos)?.classList?.contains('is-open'))achaProx(ch.lastChild,pos+1+ch.firstChild.nodeSize+1);
        continue;
      }
      if(ch.isTextblock){if(pos>=depois)destPos=pos;return}
      if(!ch.isAtom&&ch.content.size)achaProx(ch,pos+1);
    }
  };
  achaProx(doc,0);
  if(destPos==null)return false;
  const destNode=doc.nodeAt(destPos);if(!destNode)return false;
  const inicio=destPos+1,fim=destPos+destNode.nodeSize-1;
  let alvo=inicio;
  try{
    const curX=view.coordsAtPos(s.from).left,r0=view.coordsAtPos(inicio);
    const hit=view.posAtCoords({left:curX,top:r0.top+2});
    if(hit&&hit.pos>=inicio&&hit.pos<=fim&&view.coordsAtPos(hit.pos).top<=r0.bottom+2)alvo=hit.pos;
  }catch(x){}
  view.dispatch(state.tr.setSelection(TT.pm.state.TextSelection.create(doc,alvo)).scrollIntoView());
  return true;
}
// Link (Ctrl+K ou botão da barra): campo ao lado do botão (prompt() não existe no WebView do APK).
function ntLink(c){
  const ed=c.ed,{from,to,empty}=ed.state.selection;
  if(empty&&!ed.isActive('link')){toast('Selecione o texto que vai virar link.');return}
  c.linkSel={from,to};
  const pop=c.barra.querySelector('.nt-link'),i=pop.querySelector('.nt-link-in');i.value=ed.getAttributes('link').href||'';
  c.barra.querySelector('.nt-paleta').hidden=true;
  ntPopPos(pop,c.barra.querySelector('[data-m="link"]')||c.barra.querySelector('[data-m="cor"]'));i.focus();i.select();
}
function ntLinkAplica(c,url){
  const u=String(url||'').trim();c.barra.querySelector('.nt-link').hidden=true;
  const ch=c.ed.chain().focus().setTextSelection(c.linkSel).extendMarkRange('link');
  if(!u||u==='https://')ch.unsetLink().run();else ch.setLink({href:/^[a-z][a-z0-9+.-]*:/i.test(u)?u:'https://'+u}).run();
}
function ntLinkCancela(c){c.barra.querySelector('.nt-link').hidden=true;c.ed.chain().focus().setTextSelection(c.linkSel).run()}
// Janelinha (link, cores) fixa na tela, logo abaixo do botão: a barra rola na horizontal no celular e cortaria uma janelinha absoluta.
function ntPopPos(pop,bt){
  pop.hidden=false;const r=bt.getBoundingClientRect();
  pop.style.top=Math.max(8,Math.min(r.bottom+6,innerHeight-pop.offsetHeight-8))+'px';
  pop.style.left=Math.max(8,Math.min(r.left,innerWidth-pop.offsetWidth-8))+'px';
}

// ----- Menu "/" -----
const NT_SLASH=[
  ['Título 1','Título grande','h1 titulo 1 #',ed=>ed.setNode('heading',{level:1})],
  ['Título 2','Título médio','h2 titulo 2 ##',ed=>ed.setNode('heading',{level:2})],
  ['Título 3','Título pequeno','h3 titulo 3 ###',ed=>ed.setNode('heading',{level:3})],
  ['Texto','Parágrafo simples','texto paragrafo',ed=>ed.setParagraph()],
  ['Toggle','Bloco que abre e fecha','toggle >',ed=>ed.command(a=>ntLinhaViraToggle(a))],
  ['Lista','Lista com bolinhas','lista bolinhas -',ed=>ed.toggleBulletList()],
  ['Lista numerada','1, 2, 3…','lista numerada 1.',ed=>ed.toggleOrderedList()],
  ['Checklist','Lista de tarefas','checklist tarefas []',ed=>ed.toggleTaskList()],
  ['Citação','Trecho em destaque lateral','citacao quote',ed=>ed.toggleBlockquote()],
  ['Destaque','Caixa com ícone e fundo','destaque callout aviso',ed=>ed.wrapIn('callout')],
  ['Divisória','Linha horizontal','divisoria linha ---',ed=>ed.setHorizontalRule()],
  ['Tabela','Tabela 3×3 com linha de cabeçalho','tabela table grade colunas linhas',ed=>ed.insertTable({rows:3,cols:3,withHeaderRow:true})],
  ['Imagem','Enviar uma imagem','imagem foto',null],
  ['Página','Inserir atalho para uma página','pagina page subpagina link atalho',null],
  ['Página nova','Criar subpágina dentro desta página','pagina nova criar subpagina nova pagina',null],
  ['Frase','Inserir uma frase-padrão salva','frase laudo modelo padrao',null],
  ['Importar do Notion','Escolher exportação HTML (.zip ou .html)','importar notion zip html',null],
];
const ntSemAcento=s=>String(s).normalize('NFD').replace(/[̀-ͯ]/g,'').toLowerCase();
// Menu flutuante de sugestões ("/" blocos, "@" lembretes). itens(query) -> [[título, subtítulo, ...]]; comando(editor,range,item).
function ntSugestao(c,{nome,char,itens,comando,allow,allowSpaces=false,semVazio=false}){
  return TT.Extension.create({name:nome,addProseMirrorPlugins(){
    let menu=null,lista=[],sel=0,props=null;
    const pinta=()=>{
      if((semVazio||(allowSpaces&&props?.query?.includes(' ')))&&!lista.length){menu.hidden=true;return}
      menu.hidden=false;
      menu.innerHTML=lista.length?lista.map((it,i)=>`<button type="button" class="nt-slash-it${i===sel?' sel':''}" data-i="${i}"><b>${esc(it[0])}</b><small>${esc(it[1])}</small></button>`).join(''):'<div class="nt-slash-vazio">Nada encontrado</div>';
      const r=props.clientRect?.();if(r){const vh=window.visualViewport?.height||innerHeight,vw=window.visualViewport?.width||innerWidth,vt=window.visualViewport?.offsetTop||0;menu.style.left=Math.max(8,Math.min(r.left,vw-250))+'px';const abaixo=r.bottom+6,acima=r.top-vt>180&&abaixo+260>vt+vh,espaco=acima?(r.top-vt-6):(vt+vh-abaixo);menu.style.maxHeight=Math.max(120,Math.min(260,espaco-12))+'px';menu.style.top=(acima?Math.max(vt+8,r.top-Math.min(260,menu.offsetHeight||260,espaco-12)-6):abaixo)+'px'}
      menu.querySelector('.sel')?.scrollIntoView({block:'nearest'});
    };
    const fecha=()=>{menu?.remove();menu=null};
    return [TT.Suggestion({editor:this.editor,char,allowSpaces,pluginKey:new TT.pm.state.PluginKey(nome),allow,
      items:({query})=>itens(query),
      command:({editor,range,props:it})=>comando(editor,range,it),
      render:()=>({
        onStart:p=>{props=p;lista=p.items;sel=0;menu=document.createElement('div');menu.className='nt-slash';menu.setAttribute('role','listbox');
          menu.addEventListener('mousedown',e=>e.preventDefault());
          menu.addEventListener('click',e=>{const b=e.target.closest('[data-i]');if(b)props.command(lista[+b.dataset.i])});
          c.el.appendChild(menu);pinta()},
        onUpdate:p=>{props=p;lista=p.items;sel=Math.min(sel,Math.max(0,lista.length-1));pinta()},
        onKeyDown:({event:e})=>{
          if(e.key==='Escape'){fecha();return true}
          if(!lista.length)return false;
          if(e.key==='ArrowDown'){sel=(sel+1)%lista.length;pinta();return true}
          if(e.key==='ArrowUp'){sel=(sel-1+lista.length)%lista.length;pinta();return true}
          if(e.key==='Enter'||e.key==='Tab'){props.command(lista[sel]);return true}
          return false},
        onExit:fecha,
      })})];
  }});
}
const ntSlash=c=>ntSugestao(c,{nome:'slashNotas',char:'/',allowSpaces:true,
  allow:({state,range})=>state.doc.resolve(range.from).parent.type.name!=='detailsSummary',
  itens:query=>{
    if(/^\s/.test(query))return [];
    const ws=ntSemAcento(query).trim().split(/\s+/).filter(Boolean);
    if(query.includes(' ')&&ws.length){
      const primeira=ws[0];
      const temMulti=NT_SLASH.some(it=>it[0].includes(' ')&&ntSemAcento(it[0]+' '+it[2]).includes(primeira));
      if(!temMulti)return [];
    }
    return NT_SLASH.filter(it=>!(c.pagina&&c.pagina!=='notas'&&it[0]==='Importar do Notion')&&!(it[0]==='Tabela'&&c.ed?.isActive('table'))&&(!ws.length||ws.every(w=>ntSemAcento(it[0]+' '+it[2]).includes(w))));
  },
  comando:(editor,range,it)=>{
    const ch=editor.chain().focus().deleteRange(range);
    if(it[3]){it[3](ch).run();return}
    ch.run();if(it[0]==='Página')ntPaginaDoSlash(c);else if(it[0]==='Página nova')ntPaginaNovaDoSlash(c);else if(it[0]==='Frase')ntFrasesEscolhe(c);else if(it[0]==='Importar do Notion')ntNotionEscolhe();else ntEscolheImagem(c);
  }});

// ----- Barra fixa de formatação (no topo da página e no painel de cada página) + barra da imagem -----
// Os botões não roubam o foco: mousedown é cancelado (só o campo do link recebe foco). Sem bolha ao selecionar texto (1.41).
const NT_BARRA=[
  ['undo',NT_SVG.undo,'Desfazer (Ctrl+Z)'],['redo',NT_SVG.redo,'Refazer (Ctrl+Y)'],
  ['bold','<b>B</b>','Negrito (Ctrl+B)'],['italic','<i>I</i>','Itálico (Ctrl+I)'],['underline','<u>U</u>','Sublinhado (Ctrl+U)'],['strike','<s>S</s>','Tachado (Ctrl+Shift+S)'],
  ['cor','A▾','Cor do texto e realce (Ctrl+Shift+H aplica a cor padrão)'],['link',NT_SVG.link,'Inserir link (Ctrl+K)'],
  ['toggle','▸','Toggle (> )'],['ul','•≡','Lista com marcadores (- )'],['ol','1≡','Lista numerada (1. )'],
  ['outdent',NT_SVG.outdent,'Recuar menos (Shift+Tab)'],['indent',NT_SVG.indent,'Recuar mais (Tab)'],
  ['toggles',NT_SVG.toggles,'Abrir ou fechar todos os toggles (Ctrl+Alt+T)'],['sel-multi',NT_SVG.selMulti,'Selecionar vários blocos por toque'],
  ['imagem',NT_SVG.img,'Inserir imagens (várias de uma vez)'],null,
  ['frase','✚<span class="nt-bt-t"> Frase</span>','Salvar o texto selecionado como frase-padrão (insira com /Frase)'],['frases',NT_SVG.clip,'Gerenciar frases-padrão'],['hist',`${NT_SVG.hist}<span class="nt-bt-t"> Histórico</span>`,'Histórico de versões das notas'],null,
  ['atalhos',`${NT_SVG.kbd}<span class="nt-bt-t"> Atalhos</span>`,'Atalhos e funções (Ctrl+/)']];
const NT_BARRA_OCULTA=['frase','frases','hist','atalhos'];   // 1.49/1.50: escondidos da barra (Histórico e Atalhos foram para o menu ⋯)
const NT_BARRA_ATIVO={bold:'bold',italic:'italic',underline:'underline',strike:'strike',toggle:'details',ul:'bulletList',ol:'orderedList'};
// Paleta: cada cor é uma linha com amostra grande na cor de verdade (A para texto, quadrado cheio para fundo), o nome e a estrela que a faz padrão do Ctrl+Shift+H.
// (As variáveis --ntc-/--ntb- valem também em .nt-barra no CSS: a paleta fica fora do .nt-ed.)
const ntPaletaHtml=tipo=>NT_CORES.map(([k,n])=>`<div class="nt-cor"><button type="button" class="nt-sw" data-cor="${tipo}:${k}" title="${n}" aria-label="${tipo==='texto'?'Texto':'Fundo'} ${n}"><span class="nt-amo ${tipo}" style="${tipo==='texto'?`color:var(--ntc-${k})`:`background:var(--ntb-${k})`}">${tipo==='texto'?'A':''}</span><span class="nt-nome">${n}</span></button><button type="button" class="nt-star" data-padrao="${tipo}:${k}" title="Definir como cor padrão do Ctrl+Shift+H" aria-label="Definir ${tipo==='texto'?'texto':'fundo'} ${n} como padrão do Ctrl+Shift+H" aria-pressed="false">☆</button></div>`).join('');
function ntPaletaPinta(c){
  const pad=ntCorPadrao();
  for(const st of c.barra?.querySelectorAll('.nt-star')||[]){const on=!!pad&&st.dataset.padrao===pad.tipo+':'+pad.cor;st.classList.toggle('on',on);st.textContent=on?'★':'☆';st.setAttribute('aria-pressed',String(on))}
}
function ntBselBarAtualiza(c){
  if(typeof document==='undefined')return;
  const ctx=c||NT;
  const pos=ctx?.ed?ntBselPos(ctx.ed.state):[];
  let bar=document.getElementById('nt_bsel_bar');
  if(!pos.length){bar?.remove();return}
  if(!bar){
    bar=document.createElement('div');bar.id='nt_bsel_bar';bar.className='nt-bsel-bar';bar.setAttribute('role','toolbar');bar.setAttribute('aria-label','Ações dos blocos selecionados');
    bar.innerHTML=`<span class="nt-bsel-n"></span><button type="button" data-bs="copiar" title="Copiar" aria-label="Copiar">${NT_SVG.copy}</button><button type="button" data-bs="cortar" title="Recortar" aria-label="Recortar">${NT_SVG.scissors}</button><button type="button" data-bs="mover" title="Mover para página" aria-label="Mover para página">${NT_SVG.ext}</button><button type="button" data-bs="apagar" title="Apagar" aria-label="Apagar">${NT_SVG.trash}</button><button type="button" data-bs="fim" class="nt-bsel-ok">Concluir</button>`;
    bar.addEventListener('click',e=>{
      const bt=e.target.closest('[data-bs]');if(!bt)return;
      const cc=bar._c;if(!cc?.ed)return;
      const g=ntBselPos(cc.ed.state),a=bt.dataset.bs;
      if(a==='fim'){cc.selMultiMode=false;cc.ed.view.dispatch(ntBselMeta(cc.ed.state.tr,[]));ntBarraPinta(cc);bar.remove();return}
      if(!g.length)return;
      if(a==='copiar'){if(!ntCopiaRica(cc,null,false)){const rs=ntBselIntervalos(cc.ed.state.doc,g),t=rs.map(r=>cc.ed.state.doc.textBetween(r.from,r.to,'\n','\n')).join('\n');navigator.clipboard?.writeText(t).then(()=>toast('Copiado.'),()=>toast('Não consegui copiar.'))}return}
      if(a==='cortar'){ntLazySel(cc);const g2=ntBselPos(cc.ed.state);if(!g2.length)return;if(!ntCopiaRica(cc,null,true)){const docOrig=cc.ed.state.doc,rs=ntBselIntervalos(docOrig,g2),t=rs.map(r=>docOrig.textBetween(r.from,r.to,'\n','\n')).join('\n');navigator.clipboard?.writeText(t).then(()=>{if(!cc.ed||cc.ed.view.isDestroyed||cc.ed.state.doc!==docOrig){toast('Copiado. O texto mudou antes de recortar; nada foi apagado.');return}ntBselApaga(cc.ed.view,g2);ntToastDesfazer('Blocos recortados.',()=>cc.ed?.chain().focus().undo().run())},()=>toast('Não consegui copiar.'))}return}
      if(a==='mover'){ntMoverParaPaginaModal(cc,[...g]);return}
      if(a==='apagar'){ntBselApaga(cc.ed.view,g);ntToastDesfazer(`${g.length} bloco${g.length>1?'s':''} apagado${g.length>1?'s':''}.`,()=>cc.ed?.chain().focus().undo().run())}
    });
    ntPilhaPoe(bar);
  }
  bar._c=ctx;
  const nEl=bar.querySelector('.nt-bsel-n');if(nEl)nEl.textContent=`${pos.length} selecionado${pos.length>1?'s':''}`;
}
function ntBarra(c){
  const b=document.createElement('div'),sw=ntPaletaHtml;
  b.className='nt-barra';
  b.innerHTML=`<div class="nt-barra-l" role="toolbar" aria-label="Formatação">${NT_BARRA.filter(x=>x&&!NT_BARRA_OCULTA.includes(x[0])).map(x=>`<button type="button" data-m="${x[0]}" title="${x[2]}" aria-label="${x[2]}">${x[1]}</button>`).join('')}</div>
    <div class="nt-pop nt-link" hidden><input type="text" class="nt-link-in" inputmode="url" autocapitalize="off" autocomplete="off" spellcheck="false" placeholder="Endereço do link (vazio remove)" aria-label="Endereço do link"><button type="button" data-m="link-ok" title="Aplicar">OK</button><button type="button" data-m="link-x" title="Cancelar" aria-label="Cancelar">${NT_SVG.x}</button></div>
    <div class="nt-pop nt-paleta" hidden><div class="nt-paleta-t">Cor do texto</div><div class="nt-paleta-l">${sw('texto')}</div><div class="nt-paleta-t">Cor de fundo (realce)</div><div class="nt-paleta-l">${sw('fundo')}</div><div class="nt-paleta-dica">☆ marca a cor padrão do Ctrl+Shift+H (clique de novo para desmarcar)</div><button type="button" class="nt-sem-cor" data-cor="nenhuma">Sem cor</button></div>`;
  b.addEventListener('mousedown',e=>{if(!e.target.closest('input'))e.preventDefault()});
  const inp=b.querySelector('.nt-link-in'),pop=b.querySelector('.nt-link'),pal=b.querySelector('.nt-paleta');
  inp.addEventListener('keydown',e=>{
    if(e.key==='Enter'){e.preventDefault();ntLinkAplica(c,e.target.value)}
    else if(e.key==='Escape'){e.preventDefault();e.stopPropagation();ntLinkCancela(c)}
  });
  inp.addEventListener('blur',()=>setTimeout(()=>{if(!pop.contains(document.activeElement))pop.hidden=true},150));   // clicou fora: fecha
  b.addEventListener('click',e=>{
    const bt=e.target.closest('button');if(!bt||!c.ed)return;const m=bt.dataset.m,ch=()=>c.ed.chain().focus();
    if(m==='link-ok'){ntLinkAplica(c,inp.value);return}
    if(m==='link-x'){ntLinkCancela(c);return}
    if(bt.dataset.padrao){const[t,k]=bt.dataset.padrao.split(':'),p=ntCorPadraoSet(t,k);ntPaletaPinta(c);toast(p?`Ctrl+Shift+H agora aplica ${t==='texto'?'a cor de texto':'o fundo'} ${NT_CORES.find(x=>x[0]===k)[1].toLowerCase()}.`:'Cor padrão removida: Ctrl+Shift+H volta ao fundo amarelo.');return}
    if(bt.dataset.cor){if(bt.dataset.cor==='nenhuma')ntSemCor(c.ed);else{const[t,k]=bt.dataset.cor.split(':');ntAplicaCor(c.ed,t,k)}pal.hidden=true;ntBarraPinta(c);return}
    if(!m)return;
    if(m==='undo')ch().undo().run();
    else if(m==='redo')ch().redo().run();
    else if(m==='bold')ch().toggleBold().run();else if(m==='italic')ch().toggleItalic().run();else if(m==='underline')ch().toggleUnderline().run();else if(m==='strike')ch().toggleStrike().run();
    else if(m==='link'){ntLink(c);return}
    else if(m==='toggle'){
      if(c.ed.isActive('details')){
        const $=c.ed.state.selection.$from;
        for(let d=$.depth;d>=1;d--){const n=$.node(d);if(n.type.name==='details'&&c.lazy?.has(n.attrs?.id)){ntGaranteToggleMontado(c,c.ed,n);break}}
        ch().unsetDetails().run();
      }else ch().command(ntLinhaViraToggle).run();
    }
    else if(m==='ul'){
      const $=c.ed.state.selection.$from;
      if($.parent.type.name==='detailsSummary'){ntGaranteToggleMontado(c,c.ed,$.node($.depth-1));ch().command(a=>ntToggleViraLista(a,c)).run()}
      else ch().toggleBulletList().run();
    }
    else if(m==='ol')ch().toggleOrderedList().run();
    else if(m==='outdent')ntTab(c.ed,true);
    else if(m==='indent')ntTab(c.ed,false);
    else if(m==='toggles'){ntTodosNo(c);return}
    else if(m==='sel-multi'){
      c.selMultiMode=!c.selMultiMode;
      if(!c.selMultiMode){c.ed.view.dispatch(ntBselMeta(c.ed.state.tr,[]));ntBselBarAtualiza(c)}
      else toast('Toque nos blocos para selecionar.');
    }
    else if(m==='imagem'){ntEscolheImagem(c);return}
    else if(m==='cor'){if(pal.hidden){pop.hidden=true;ntPaletaPinta(c);ntPopPos(pal,bt)}else pal.hidden=true;return}
    else if(m==='atalhos'){ntAtalhosAbre();return}
    else if(m==='frase'){ntFraseSalvaSel(c);return}
    else if(m==='frases'){ntFrasesGerencia();return}
    else if(m==='hist'){ntHistAbre(c);return}
    ntBarraPinta(c);
  });
  c.barra=b;return b;
}
// Estado ativo dos botões (negrito, título, lista…) conforme o cursor/seleção.
function ntBarraPinta(c){
  const e=c.ed,b=c.barra;if(!e||!b)return;
  for(const bt of b.querySelectorAll('.nt-barra-l [data-m]')){
    const m=bt.dataset.m;let on=false;
    if(m==='undo'){const dis=!e.can().undo();if(bt.disabled!==dis)bt.disabled=dis;continue}
    if(m==='redo'){const dis=!e.can().redo();if(bt.disabled!==dis)bt.disabled=dis;continue}
    try{on=m==='cor'?!!(e.getAttributes('textStyle').color||e.getAttributes('textStyle').backgroundColor):m==='sel-multi'?!!c.selMultiMode:NT_BARRA_ATIVO[m]?e.isActive(NT_BARRA_ATIVO[m]):false}catch(x){}
    if(bt.classList.contains('on')!==on)bt.classList.toggle('on',on);
    if(m!=='atalhos'&&m!=='frase'&&m!=='frases'&&m!=='hist'&&m!=='outdent'&&m!=='indent'&&m!=='toggles'&&m!=='link'&&m!=='imagem'&&bt.getAttribute('aria-pressed')!==String(on))bt.setAttribute('aria-pressed',String(on));
  }
}

// ----- Alça ⋮⋮ (arrastar com mouse; clicar/tocar abre o menu Subir/Descer/Aninhar/Mover/Apagar) -----
let NT_DRAG_BLOCO=null;
const NT_ABA_ID='aba_'+Date.now().toString(36)+'_'+Math.random().toString(36).slice(2,7);
const NT_DRAG_MIME='application/x-radio-blocos';
const NT_DRAG_ACK_LS='bcbr_notas_drag_ack';
const NT_DRAG_PENDENTES=new Map();
const NT_DRAG_CONSUMIDOS=new Set();
const NT_DRAG_BC=(typeof BroadcastChannel==='function')?new BroadcastChannel('bcbr_notas_drag'):null;
const NT_DRAG_ANINHO_PX=28;

function ntBlocoDestHref(el){
  const pl=el?.closest?.('.nt-plink[data-pagina]');
  if(pl)return pl.dataset.pagina;
  const a=el?.closest?.('a[href]');
  if(!a)return null;
  const b=ntBlocoHref(a.getAttribute('href'));
  return b&&!b.b?b.p:null;
}
function ntLimpaAlvoToggle(){
  if(typeof document==='undefined')return;
  document.querySelectorAll('[data-type="details"].alvo-toggle').forEach(x=>x.classList.remove('alvo-toggle'));
}
function ntLimpaAlvoBloco(){
  if(typeof document==='undefined')return;
  document.querySelectorAll('.alvo-bloco').forEach(x=>x.classList.remove('alvo-bloco'));
}
// 2.13.2: imagem de arrasto sempre pequena (nunca o bloco inteiro) e limpeza se o navegador não mandar dragend.
function ntDragEtiqueta(e,txt){
  try{
    const t=String(txt||'').replace(/\s+/g,' ').trim(),b=document.createElement('div');
    b.textContent='⋮⋮ '+(t.length>40?t.slice(0,40)+'…':t||'bloco');
    b.style.cssText='position:fixed;top:-9999px;left:-9999px;max-width:320px;white-space:nowrap;overflow:hidden;padding:6px 12px;border-radius:8px;background:var(--card,#fff);color:var(--tx,#222);border:1px solid var(--pri,#3b82f6);font:600 13px sans-serif;box-shadow:0 6px 18px rgba(0,0,0,.22)';
    document.body.appendChild(b);e.dataTransfer.setDragImage(b,14,14);setTimeout(()=>b.remove(),0);
  }catch(x){}
}
function ntFimArrastoPreso(){
  if(!NT_DRAG_BLOCO&&!document.querySelector('.nt-arrastando'))return;
  const c=NT_DRAG_BLOCO?.c;NT_DRAG_BLOCO=null;ntLimpaDropVisual();
  for(const x of [c,NT,NP]){if(x?.ed?.view){x.ed.view.dragging=null;x.grupoArrasto=null}}
}
if(typeof window!=='undefined'){
  for(const ev of ['drop','dragend','pointerup','mouseup','blur'])window.addEventListener(ev,()=>setTimeout(ntFimArrastoPreso,0),true);
  document.addEventListener('visibilitychange',()=>{if(document.hidden)ntFimArrastoPreso()});
}
function ntLimpaDropVisual(c){
  ntLimpaAlvoToggle();
  ntLimpaAlvoBloco();
  for(const x of c?[c]:[NT,NP]){
    if(!x)continue;
    x.el?.classList.remove('nt-arrastando');
    if(x.dropLinEl){x.dropLinEl.hidden=true;delete x.dropLinEl.dataset.label}
  }
}
function ntPosDentroDeBsel(doc,bsel,pos){
  if(!bsel?.length)return false;
  if(bsel.includes(pos))return true;
  return ntBselIntervalos(doc,bsel).some(r=>pos>=r.from&&pos<r.to);
}
function ntPosicoesArrasto(c,bloco){
  if(!c?.ed||!bloco)return [];
  const st=c.ed.state,doc=st.doc,g=ntBselPos(st);
  if(ntPosDentroDeBsel(doc,g,bloco.pos))return [...g];
  const sel=st.selection;
  if(!sel.empty&&sel instanceof TT.pm.state.TextSelection){
    const encontrados=[];
    const coleta=(pai,ini,desde=0)=>{
      pai.forEach((n,off,idx)=>{
        if(idx<desde)return;
        const p=ini+off,fim=p+n.nodeSize;
        if(fim<=sel.from||p>=sel.to)return;
        if(NT_LISTAS.includes(n.type.name)){coleta(n,p+1);return}
        if(p>=sel.from-1&&fim<=sel.to+1)encontrados.push(p);
        else if(n.type.name==='details'&&n.childCount===2){
          const sumFim=p+1+n.firstChild.nodeSize;
          if(sel.from<sumFim&&sel.to>p)encontrados.push(p);
          else coleta(n.lastChild,sumFim+1);
        }else if(ntEhItem(n)){
          if(n.firstChild?.type.name==='details'&&n.firstChild.childCount===2){
            const det=n.firstChild,sumFim=p+2+det.firstChild.nodeSize;
            if(sel.from<sumFim&&sel.to>p)encontrados.push(p);
            else{coleta(det.lastChild,sumFim+1);coleta(n,p+1,1)}
          }else{
            const p0Fim=p+1+n.firstChild.nodeSize;
            if(sel.from<p0Fim&&sel.to>p)encontrados.push(p);
            else coleta(n,p+1,1);
          }
        }else if(!n.isTextblock&&!n.isAtom&&n.content.size){
          coleta(n,p+1);
        }else encontrados.push(p);
      });
    };
    coleta(doc,0);
    if(encontrados.length>=2&&ntPosDentroDeBsel(doc,encontrados,bloco.pos))return encontrados;
  }
  return [bloco.pos];
}
function ntEhListaDeArrasto(doc,posicoes){
  if(!posicoes?.length)return false;
  return posicoes.every(p=>{const n=doc.nodeAt(p);return n&&ntEhItem(n)});
}
function ntNoDomRect(v,pos){
  try{
    const dom=v.nodeDOM(pos);
    if(dom instanceof Element){
      const r=dom.getBoundingClientRect();
      if(r.width||r.height)return {dom,rect:r};
    }
  }catch(e){}
  return null;
}
function ntBlocoSobCoords(v,e){
  const pm=v.dom.getBoundingClientRect();
  const x=Math.min(Math.max(e.clientX,pm.left+12),pm.right-4);
  const y=e.clientY;
  let res=null;
  try{res=v.posAtCoords({left:x,top:y})}catch(err){res=null}
  if(res){
    const doc=v.state.doc,b=res.inside>=0?ntBlocoPos(doc,res.inside):ntBlocoEm(doc,res.pos);
    if(b)return b;
  }
  let melhor=null,melhorDist=Infinity;
  v.state.doc.forEach((n,pos)=>{
    const info=ntNoDomRect(v,pos);if(!info)return;
    const d=y<info.rect.top?info.rect.top-y:(y>info.rect.bottom?y-info.rect.bottom:0);
    if(d<melhorDist){melhorDist=d;melhor={pos,node:n}}
  });
  return melhor;
}
function ntCalculaAlvoDrop(v,e,dragPosicoes,ehItensLista){
  if(!v||!e)return null;
  const doc=v.state.doc,rs=dragPosicoes?.length?ntBselIntervalos(doc,dragPosicoes):[];
  const emOrigem=p=>rs.some(r=>p>=r.from&&p<r.to);
  // 1. Cartão ou link de página na faixa central (25%-75%): soltar dentro daquela página
  const plDom=e.target?.closest?.('.nt-plink[data-pagina], p.nt-p-link > a[href]');
  if(plDom&&v.dom.contains(plDom)){
    const destId=ntBlocoDestHref(plDom);
    if(destId&&destId!==NT_PREL&&destId!==NT_LAUDOS&&destId!==NT_NLAUDOS&&destId!==NT_ATLAS){
      const pr=plDom.getBoundingClientRect(),relY=(e.clientY-pr.top)/Math.max(1,pr.height);
      const origC=NT_DRAG_BLOCO?.c;
      if(relY>=0.25&&relY<=0.75&&(!origC||destId!==origC.pagina)){
        return {tipo:'pagina',destId,dom:plDom.closest('.nt-plink, p.nt-p-link')||plDom};
      }
    }
  }
  // 2. Toggle direto pelo DOM (ex.: summary ou toggle fechado)
  const detDomHit=e.target?.closest?.('[data-type="details"]');
  if(detDomHit&&v.dom.contains(detDomHit)){
    const sum=detDomHit.querySelector(':scope > .nt-tgl-c > summary, :scope > .nt-tgl-c > [data-type="detailsSummary"]');
    const emCab=!detDomHit.classList.contains('is-open')||e.target.closest?.('summary, [data-type="detailsSummary"], .nt-seta')?.closest?.('[data-type="details"]')===detDomHit;
    if(emCab&&sum){
      const sr=sum.getBoundingClientRect();
      if(e.clientY>=sr.top-2&&e.clientY<=sr.bottom+2){
        let detPos=null;
        try{
          const pDom=v.posAtDOM(sum,0),$p=doc.resolve(pDom);
          for(let d=$p.depth;d>0;d--)if($p.node(d).type.name==='details'){detPos=$p.before(d);break}
        }catch(x){detPos=null}
        if(detPos!=null){
          if(emOrigem(detPos))return null;
          const detNode=doc.nodeAt(detPos),detIndent=detNode?.attrs?.indent||0;
          const relY=(e.clientY-sr.top)/Math.max(1,sr.height);
          const aberta=detDomHit.classList.contains('is-open');
          if(relY<0.25)return {tipo:'bloco',modo:'antes',pos:detPos,indent:detIndent,rect:sr,label:''};
          if(relY>0.75){
            if(aberta)return {tipo:'toggle-inicio',pos:detPos,dom:detDomHit,rect:sr,label:'Início do toggle'};
            if(e.clientX>=sr.left+NT_DRAG_ANINHO_PX)return {tipo:'toggle',pos:detPos,dom:detDomHit};
            return {tipo:'bloco',modo:'depois',pos:detPos,indent:detIndent,rect:sr,label:''};
          }
          return {tipo:'toggle',pos:detPos,dom:detDomHit};
        }
      }
    }
  }
  // 3. Bloco sob as coordenadas do ponteiro
  const b=ntBlocoSobCoords(v,e);
  if(!b)return null;
  if(emOrigem(b.pos))return null;
  const info=ntNoDomRect(v,b.pos);
  if(!info)return null;
  const rect=info.rect;
  const $b=doc.resolve(b.pos);
  // Se caiu em toggle (via fallback de margem)
  if(b.node.type.name==='details'){
    const sum=info.dom.querySelector(':scope > .nt-tgl-c > summary, :scope > .nt-tgl-c > [data-type="detailsSummary"]');
    const sr=sum?sum.getBoundingClientRect():rect;
    const relY=(e.clientY-sr.top)/Math.max(1,sr.height);
    const aberta=info.dom.classList.contains('is-open');
    const detIndent=b.node.attrs?.indent||0;
    if(relY<0.25)return {tipo:'bloco',modo:'antes',pos:b.pos,indent:detIndent,rect:sr,label:''};
    if(relY<=0.75)return {tipo:'toggle',pos:b.pos,dom:info.dom};
    if(aberta)return {tipo:'toggle-inicio',pos:b.pos,dom:info.dom,rect:sr,label:'Início do toggle'};
    if(e.clientX>=sr.left+NT_DRAG_ANINHO_PX)return {tipo:'toggle',pos:b.pos,dom:info.dom};
    return {tipo:'bloco',modo:'depois',pos:b.pos,indent:detIndent,rect:sr,label:''};
  }
  // Se caiu em item de lista
  if(ntEhItem(b.node)){
    let prim=null;try{prim=v.nodeDOM(b.pos+1)}catch(x){prim=null}
    const pr=prim instanceof Element?prim.getBoundingClientRect():null;
    const lr=(pr&&(pr.width||pr.height))?{left:rect.left,right:rect.right,top:pr.top,bottom:pr.bottom,width:rect.width,height:pr.height}:rect;
    const relY=(e.clientY-lr.top)/Math.max(1,lr.height);
    if(relY<0.30)return {tipo:'item',modo:'antes',pos:b.pos,rect:lr,label:''};
    if(relY<=0.70||e.clientX>=lr.left+NT_DRAG_ANINHO_PX)return {tipo:'item',modo:'dentro',pos:b.pos,rect:lr,label:'Dentro'};
    let dLista=$b.depth;
    while(dLista>1&&!NT_PAIS.has($b.node(dLista-1).type.name))dLista--;
    const listaPos=$b.before(dLista),listaNode=$b.node(dLista),listaInfo=ntNoDomRect(v,listaPos);
    if($b.parent===listaNode&&$b.index()===$b.parent.childCount-1&&listaInfo&&e.clientX<listaInfo.rect.left+14&&!emOrigem(listaPos)){
      return {tipo:'bloco',modo:'depois',pos:listaPos,indent:listaNode.attrs?.indent||0,rect:listaInfo.rect,label:'Fora da lista'};
    }
    return {tipo:'item',modo:'depois',pos:b.pos,rect:lr,label:''};
  }
  // Bloco comum dentro de doc, detailsContent ou item de lista
  const emItem=ntEhItem($b.parent);
  if(!NT_PAIS.has($b.parent.type.name)&&!emItem)return null;
  const relY=(e.clientY-rect.top)/Math.max(1,rect.height);
  const curIndent=emItem?0:(b.node.attrs?.indent||0);
  if(relY<0.45)return {tipo:'bloco',modo:'antes',pos:b.pos,indent:curIndent,rect,label:''};
  if(emItem)return {tipo:'bloco',modo:'depois',pos:b.pos,indent:0,rect,label:''};
  // Último filho de um toggle aberto: puxar bem à esquerda sai para logo depois do toggle
  if($b.parent.type.name==='detailsContent'&&$b.index()===$b.parent.childCount-1){
    const dDet=$b.depth-1,detPos=$b.before(dDet),detNode=$b.node(dDet),detInfo=ntNoDomRect(v,detPos);
    if(detInfo&&e.clientX<detInfo.rect.left+20&&!emOrigem(detPos)){
      return {tipo:'bloco',modo:'depois',pos:detPos,indent:detNode.attrs?.indent||0,rect:detInfo.rect,label:'Fora do toggle'};
    }
  }
  let indent=curIndent,label='';
  if(e.clientX>=rect.left+NT_DRAG_ANINHO_PX){indent=Math.min(8,curIndent+1);label='Dentro'}
  else if(curIndent>0&&e.clientX<rect.left-16){indent=Math.max(0,curIndent-1)}
  return {tipo:'bloco',modo:'depois',pos:b.pos,indent,rect,label};
}
function ntToggleAlvoDrop(v,e,dragPosicoes){
  const alvo=ntCalculaAlvoDrop(v,e,dragPosicoes,false);
  return alvo&&alvo.tipo==='toggle'?{pos:alvo.pos,dom:alvo.dom}:null;
}
function ntMostraIndicadorDrop(c,alvo){
  if(!c?.el)return;
  ntLimpaAlvoToggle();
  ntLimpaAlvoBloco();
  if(!c.dropLinEl){
    const ln=document.createElement('div');ln.className='nt-drop-lin';ln.hidden=true;
    c.el.appendChild(ln);c.dropLinEl=ln;
  }
  const ln=c.dropLinEl;
  if(!alvo){ln.hidden=true;delete ln.dataset.label;return}
  c.el.classList.add('nt-arrastando');
  if(alvo.tipo==='pagina'){
    ln.hidden=true;delete ln.dataset.label;
    alvo.dom?.classList.add('alvo-bloco');
    return;
  }
  if(alvo.tipo==='toggle'){
    ln.hidden=true;delete ln.dataset.label;
    alvo.dom?.classList.add('alvo-toggle');
    return;
  }
  const rc=c.el.getBoundingClientRect(),r=alvo.rect;
  if(!r){ln.hidden=true;return}
  let left=r.left-rc.left,top=r.top-rc.top,width=Math.max(80,r.width);
  if(alvo.tipo==='toggle-inicio'){
    left+=24;width=Math.max(60,width-24);top=r.bottom-rc.top;
  }else if(alvo.tipo==='item'){
    if(alvo.modo==='depois')top=r.bottom-rc.top;
    else if(alvo.modo==='dentro'){top=r.bottom-rc.top;left+=24;width=Math.max(60,width-24)}
  }else{
    if(alvo.modo==='depois')top=r.bottom-rc.top;
    const baseNode=c.ed?.state?.doc?.nodeAt(alvo.pos);
    const baseInd=baseNode?.attrs?.indent||0;
    const delta=(alvo.indent||0)-baseInd;
    if(delta!==0){left+=delta*28;width=Math.max(60,width-delta*28)}
  }
  ln.hidden=false;
  ln.style.left=left+'px';
  ln.style.top=top+'px';
  ln.style.width=width+'px';
  if(alvo.label)ln.dataset.label=alvo.label;else delete ln.dataset.label;
}
function ntClonarNosSemId(schema,nodesJson){
  const limpa=o=>{
    if(!o||typeof o!=='object')return o;
    if(Array.isArray(o))return o.map(limpa);
    const r={...o};
    if(r.attrs&&'id' in r.attrs){r.attrs={...r.attrs};delete r.attrs.id}
    if(r.content)r.content=r.content.map(limpa);
    return r;
  };
  return (nodesJson||[]).map(j=>schema.nodeFromJSON(limpa(j)));
}
function ntAjustaIndentNos(nodes,novoIndent){
  if(!nodes?.length||novoIndent==null)return nodes;
  const base=nodes[0].attrs?.indent||0;
  return nodes.map(n=>{
    if(!NT_COM_ID.includes(n.type.name))return n;
    const rel=Math.max(0,(n.attrs?.indent||0)-base);
    const ind=Math.min(8,Math.max(0,novoIndent+rel));
    const a={...n.attrs};
    if(ind>0)a.indent=ind;else delete a.indent;
    return n.type.create(a,n.content,n.marks);
  });
}
function ntExtrairItensLista(nodes){
  const out=[];
  for(const n of nodes){
    if(NT_LISTAS.includes(n.type.name))n.forEach(it=>out.push(it));
    else if(ntEhItem(n))out.push(n);
  }
  return out;
}
function ntAplicarDrop(c,nodes,ehItensLista,alvo,posicoesRemoverOrigem){
  if(!c?.ed||!nodes?.length||!alvo||alvo.tipo==='pagina')return false;
  const {state}=c.ed,doc=state.doc,tr=state.tr;
  const rsOrig=posicoesRemoverOrigem?.length?ntBselIntervalos(doc,posicoesRemoverOrigem):[];
  const {Fragment}=TT.pm.model;
  let abreDetPos=null,abreDetId=null,novasPos=[];
  if(alvo.tipo==='toggle'||alvo.tipo==='toggle-inicio'){
    const detNode=doc.nodeAt(alvo.pos);
    if(detNode?.type.name!=='details')return false;
    if(rsOrig.some(r=>alvo.pos>=r.from&&alvo.pos<r.to))return false;
    const inserir=ntAjustaIndentNos(nodes,0);
    const conteudo=detNode.lastChild,iniC=alvo.pos+1+detNode.firstChild.nodeSize+1,fimC=alvo.pos+detNode.nodeSize-2;
    const soVazio=conteudo.childCount===1&&conteudo.firstChild.type.name==='paragraph'&&!conteudo.firstChild.content.size;
    const $d=doc.resolve(alvo.tipo==='toggle-inicio'?iniC:fimC);
    if(!$d.parent.canReplace($d.index(),$d.index(),Fragment.from(inserir)))return false;
    for(const r of rsOrig.slice().reverse())ntBselRemove(tr,r.from);
    if(soVazio){
      const a=tr.mapping.map(iniC),b=tr.mapping.map(fimC);
      tr.replaceWith(a,b,inserir);
      novasPos=ntBselPosicoes(a,inserir);
    }else{
      const at=tr.mapping.map(alvo.tipo==='toggle-inicio'?iniC:fimC);
      tr.insert(at,inserir);
      novasPos=ntBselPosicoes(at,inserir);
    }
    abreDetPos=tr.mapping.map(alvo.pos);
    abreDetId=detNode.attrs.id;
  }else if(alvo.tipo==='item'){
    const itemNode=doc.nodeAt(alvo.pos);
    if(!itemNode||!ntEhItem(itemNode))return false;
    const itens=ntExtrairItensLista(nodes);
    const $it=doc.resolve(alvo.pos),listaPai=$it.parent;
    if(itens.length){
      const ehTaskDest=listaPai.type.name==='taskList';
      const convItem=(it,paraTask)=>paraTask
        ?(it.type.name==='taskItem'?it:state.schema.nodes.taskItem.create({checked:false},it.content))
        :(it.type.name==='listItem'?it:state.schema.nodes.listItem.create(null,it.content));
      if(alvo.modo==='dentro'){
        if(rsOrig.some(r=>(alvo.pos>=r.from&&alvo.pos<r.to)||(r.from>=alvo.pos&&r.to<=alvo.pos+itemNode.nodeSize)))return false;
        const ult0=itemNode.lastChild,listaDestTipo=ult0&&NT_LISTAS.includes(ult0.type.name)?ult0.type:listaPai.type;
        const itensOk=itens.map(it=>convItem(it,listaDestTipo.name==='taskList'));
        if(!listaDestTipo.validContent(Fragment.from(itensOk)))return false;
        for(const r of rsOrig.slice().reverse())ntBselRemove(tr,r.from);
        const alvoMap=tr.mapping.map(alvo.pos),itemPosRem=tr.doc.nodeAt(alvoMap);
        if(!itemPosRem||!ntEhItem(itemPosRem))return false;
        const fimItem=alvoMap+itemPosRem.nodeSize-1,ult=itemPosRem.lastChild;
        if(ult&&NT_LISTAS.includes(ult.type.name)){
          const at=fimItem-1;
          tr.insert(at,itensOk);
          novasPos=ntBselPosicoes(at,itensOk);
        }else{
          const sub=listaPai.type.create(null,itensOk);
          tr.insert(fimItem,sub);
          novasPos=ntBselPosicoes(fimItem+1,itensOk);
        }
      }else{
        const insPos=alvo.modo==='antes'?alvo.pos:alvo.pos+itemNode.nodeSize;
        if(rsOrig.length&&insPos>=rsOrig[0].from&&insPos<=rsOrig[rsOrig.length-1].to&&rsOrig.every((r,i)=>i===0||r.from===rsOrig[i-1].to))return false;
        const itensOk=itens.map(it=>convItem(it,ehTaskDest));
        const $d=doc.resolve(insPos);
        if(!$d.parent.canReplace($d.index(),$d.index(),Fragment.from(itensOk)))return false;
        for(const r of rsOrig.slice().reverse())ntBselRemove(tr,r.from);
        const at=tr.mapping.map(insPos);
        tr.insert(at,itensOk);
        novasPos=ntBselPosicoes(at,itensOk);
      }
    }else{
      const inserir=ntAjustaIndentNos(nodes,0);
      if(alvo.modo==='dentro'){
        if(rsOrig.some(r=>(alvo.pos>=r.from&&alvo.pos<r.to)||(r.from>=alvo.pos&&r.to<=alvo.pos+itemNode.nodeSize)))return false;
        for(const r of rsOrig.slice().reverse())ntBselRemove(tr,r.from);
        const alvoMap=tr.mapping.map(alvo.pos),itemPosRem=tr.doc.nodeAt(alvoMap);
        if(!itemPosRem||!ntEhItem(itemPosRem))return false;
        let insItem=alvoMap+itemPosRem.nodeSize-1,offAcc=0;
        for(let i=0;i<itemPosRem.childCount;i++){
          const ch=itemPosRem.child(i);
          if(NT_LISTAS.includes(ch.type.name)){insItem=alvoMap+1+offAcc;break}
          offAcc+=ch.nodeSize;
        }
        const $d=tr.doc.resolve(insItem);
        if(!$d.parent.canReplace($d.index(),$d.index(),Fragment.from(inserir)))return false;
        tr.insert(insItem,inserir);
        novasPos=ntBselPosicoes(insItem,inserir);
      }else{
        const insPos=alvo.modo==='antes'?alvo.pos:alvo.pos+itemNode.nodeSize;
        if(rsOrig.length&&insPos>=rsOrig[0].from&&insPos<=rsOrig[rsOrig.length-1].to&&rsOrig.every((r,i)=>i===0||r.from===rsOrig[i-1].to))return false;
        const ehTask=listaPai.type.name==='taskList';
        const novosItens=inserir.map(n=>{
          const cont=n.type.name==='paragraph'?n:[state.schema.nodes.paragraph.create(),n];
          return ehTask?state.schema.nodes.taskItem.create({checked:false},cont):state.schema.nodes.listItem.create(null,cont);
        });
        const $d=doc.resolve(insPos);
        if(!$d.parent.canReplace($d.index(),$d.index(),Fragment.from(novosItens)))return false;
        for(const r of rsOrig.slice().reverse())ntBselRemove(tr,r.from);
        const at=tr.mapping.map(insPos);
        tr.insert(at,novosItens);
        novasPos=ntBselPosicoes(at,novosItens);
      }
    }
  }else if(alvo.tipo==='bloco'){
    const refNode=doc.nodeAt(alvo.pos);
    if(!refNode)return false;
    const insPos=alvo.modo==='antes'?alvo.pos:alvo.pos+refNode.nodeSize;
    if(rsOrig.some(r=>insPos>r.from&&insPos<r.to))return false;
    const inserir=ntAjustaIndentNos(nodes,alvo.indent||0);
    const $d=doc.resolve(insPos);
    if(!$d.parent.canReplace($d.index(),$d.index(),Fragment.from(inserir)))return false;
    for(const r of rsOrig.slice().reverse())ntBselRemove(tr,r.from);
    const at=tr.mapping.map(insPos);
    tr.insert(at,inserir);
    novasPos=ntBselPosicoes(at,inserir);
  }else return false;
  const manterSel=novasPos.length>1?novasPos:[];
  if(novasPos.length){try{tr.setSelection(TT.pm.state.Selection.near(tr.doc.resolve(Math.min(novasPos[0]+1,tr.doc.content.size))))}catch(x){}}
  c.ed.view.dispatch(ntBselMeta(tr,manterSel).scrollIntoView());
  if(abreDetId)ntAbertoSalva(abreDetId,true);
  if(abreDetPos!=null){const dom=c.ed.view.nodeDOM(abreDetPos);if(dom instanceof Element)ntPoeAberto(dom,true)}
  return true;
}
function ntMoverBlocosParaToggle(c,posicoes,detPos){
  if(!c?.ed||!posicoes?.length||detPos==null)return false;
  let detNode0=c.ed.state.doc.nodeAt(detPos);
  if(detNode0?.type.name!=='details')return false;
  if(c.lazy?.size){
    const rs0=ntBselIntervalos(c.ed.state.doc,posicoes);
    const trExp=c.ed.state.tr;
    if(detNode0.attrs.id)ntLazyTr(c,c.ed.state,trExp,{id:detNode0.attrs.id,raso:true});
    if(rs0.length)ntLazyTr(c,c.ed.state,trExp,{de:rs0[0].from,ate:rs0[rs0.length-1].to});
    if(trExp.docChanged){
      c.ed.view.dispatch(trExp.setMeta('addToHistory',false).setMeta('ntRemoto',true));
      posicoes=posicoes.map(p=>trExp.mapping.map(p));
      detPos=trExp.mapping.map(detPos);
    }
  }
  const rs=ntBselIntervalos(c.ed.state.doc,posicoes);
  const nodes=ntBselNos(c.ed.state.doc,rs);
  return ntAplicarDrop(c,nodes,false,{tipo:'toggle',pos:detPos},posicoes);
}
async function ntInserirNosEmPagina(c,nodes,destId){
  if(!destId||!nodes?.length||destId===NT_PREL||destId===NT_LAUDOS||destId===NT_NLAUDOS||destId===NT_ATLAS){toast('Não é possível mover blocos para esta página.');return false}
  let dest;
  try{dest=await SyncNotas.abrirPagina(destId)}catch(e){dest=null}
  if(!dest){toast('Não consegui abrir a página de destino.');return false}
  const agora=ntAgora();
  const novos=nodes.map(n=>{
    const id=ntNovoId(),js=n.toJSON?n.toJSON():JSON.parse(JSON.stringify(n));
    if(NT_COM_ID.includes(js.type))js.attrs={...(js.attrs||{}),id};
    if(js.attrs?.indent){js.attrs={...js.attrs};delete js.attrs.indent}
    return {id,atualizado:agora,conteudo:js};
  });
  const destBlocos=[...(dest.doc?.blocos||[]),...novos];
  const destSalva={...dest,doc:{v:1,blocos:destBlocos},atualizado:agora};
  SyncNotas.salvarPagina(destSalva);
  const outro=c===NT?NP:NT;
  if(outro?.ed&&outro.pagina===destId){
    outro.paginaDados=destSalva;outro.shown=destBlocos;
    outro.ed.commands.setContent(ntDocumento(ntLazyBlocos(outro,destBlocos)),{emitUpdate:false});
  }
  const nomeDest=dest.titulo||pgAcharMeta(destId)?.titulo||'outra página';
  toast(novos.length>1?`${novos.length} blocos movidos para "${nomeDest}".`:`Movido para "${nomeDest}".`);
  return true;
}
async function ntMoverBlocosParaPagina(c,posicoes,destId){
  if(!c?.ed||!destId||destId===c.pagina||!posicoes?.length)return false;
  if(destId===NT_PREL||destId===NT_LAUDOS||destId===NT_NLAUDOS||destId===NT_ATLAS){toast('Não é possível mover blocos para esta página.');return false}
  const st0=c.ed.state,rs0=ntBselIntervalos(st0.doc,posicoes);
  if(!rs0.length)return false;
  if(c.lazy?.size)ntLazyExp(c,{de:rs0[0].from,ate:rs0[rs0.length-1].to});
  const st=c.ed.state,rs=ntBselIntervalos(st.doc,posicoes);
  if(!rs.length)return false;
  const nodes=ntBselNos(st.doc,rs);
  if(!nodes.length)return false;
  const ok=await ntInserirNosEmPagina(c,nodes,destId);
  if(!ok)return false;
  const tr=c.ed.state.tr;
  for(const r of rs.slice().reverse())ntBselRemove(tr,r.from);
  c.ed.view.dispatch(ntBselMeta(tr,[]).scrollIntoView());
  ntSalvaDoc(c);
  return true;
}
function ntEnviaAckDrag(dragId,abaOrigem){
  if(!dragId||!abaOrigem)return;
  const msg={tipo:'movido',dragId,abaOrigem,t:Date.now()};
  try{NT_DRAG_BC?.postMessage(msg)}catch(e){}
  try{localStorage.setItem(NT_DRAG_ACK_LS,JSON.stringify(msg))}catch(e){}
}
function ntProcessaAckDrag(msg){
  if(!msg||msg.tipo!=='movido'||msg.abaOrigem!==NT_ABA_ID||!msg.dragId)return;
  const pend=NT_DRAG_PENDENTES.get(msg.dragId);
  if(!pend)return;
  NT_DRAG_PENDENTES.delete(msg.dragId);
  clearTimeout(pend.timer);
  const {c,posicoes,paginaOrigem,docSnap}=pend;
  if(!c?.ed||c.pagina!==paginaOrigem)return;
  if(c.ed.state.doc!==docSnap){
    toast('O bloco foi copiado para a outra aba, mas esta página mudou — confira se não ficou duplicado.');
    return;
  }
  const rs=ntBselIntervalos(c.ed.state.doc,posicoes);
  if(!rs.length)return;
  const tr=c.ed.state.tr;
  for(const r of rs.slice().reverse())ntBselRemove(tr,r.from);
  c.ed.view.dispatch(ntBselMeta(tr,[]).scrollIntoView());
  ntSalvaDoc(c);
}
if(NT_DRAG_BC)NT_DRAG_BC.onmessage=e=>ntProcessaAckDrag(e.data);
if(typeof window!=='undefined'){
  window.addEventListener('storage',e=>{
    if(e.key!==NT_DRAG_ACK_LS||!e.newValue)return;
    try{ntProcessaAckDrag(JSON.parse(e.newValue))}catch(x){}
  });
}
function ntEhDragExternoRadio(e){
  if(NT_DRAG_BLOCO)return false;
  const types=e?.dataTransfer?.types;
  return !!types&&Array.from(types).includes(NT_DRAG_MIME);
}
function ntLerPayloadDrag(e){
  try{
    const raw=e?.dataTransfer?.getData(NT_DRAG_MIME);
    if(!raw)return null;
    const p=JSON.parse(raw);
    return p&&Array.isArray(p.nodes)&&p.nodes.length?p:null;
  }catch(x){return null}
}
function ntExecutaDropEditor(c,e){
  if(NT_DRAG_BLOCO){
    const {c:origC,pos,ehItensLista,dragId}=NT_DRAG_BLOCO;
    const alvo=ntCalculaAlvoDrop(c.ed.view,e,origC===c?pos:[],ehItensLista);
    NT_DRAG_BLOCO=null;
    if(dragId){const p=NT_DRAG_PENDENTES.get(dragId);if(p){clearTimeout(p.timer);NT_DRAG_PENDENTES.delete(dragId)}}
    if(origC.ed?.view)origC.ed.view.dragging=null;origC.grupoArrasto=null;
    ntLimpaDropVisual(c);
    if(!alvo)return false;
    if(alvo.tipo==='pagina'){
      ntMoverBlocosParaPagina(origC,pos,alvo.destId);return true;
    }
    if(origC===c){
      if(c.lazy?.size&&(alvo.tipo==='toggle'||alvo.tipo==='toggle-inicio')){
        const detN=c.ed.state.doc.nodeAt(alvo.pos);
        if(detN?.attrs?.id){
          const trExp=c.ed.state.tr;
          ntLazyTr(c,c.ed.state,trExp,{id:detN.attrs.id,raso:true});
          if(trExp.docChanged){
            c.ed.view.dispatch(trExp.setMeta('addToHistory',false).setMeta('ntRemoto',true));
            alvo.pos=trExp.mapping.map(alvo.pos);
            const mappedPos=pos.map(p=>trExp.mapping.map(p));
            const rs=ntBselIntervalos(c.ed.state.doc,mappedPos);
            const nodes=ntBselNos(c.ed.state.doc,rs);
            return ntAplicarDrop(c,nodes,ehItensLista,alvo,mappedPos);
          }
        }
      }
      const rs=ntBselIntervalos(c.ed.state.doc,pos);
      if(!rs.length)return false;
      const nodes=ntBselNos(c.ed.state.doc,rs);
      return ntAplicarDrop(c,nodes,ehItensLista,alvo,pos);
    }
    // Entre NT e NP (mesma aba)
    if(origC.pagina===c.pagina){
      toast('Esta página já está aberta nos dois painéis.');
      return true;
    }
    const rs=ntBselIntervalos(origC.ed.state.doc,pos);
    const nodes=ntClonarNosSemId(c.ed.state.schema,ntBselNos(origC.ed.state.doc,rs).map(n=>n.toJSON()));
    if(ntAplicarDrop(c,nodes,ehItensLista,alvo,null)){
      const tr=origC.ed.state.tr;
      for(const r of rs.slice().reverse())ntBselRemove(tr,r.from);
      origC.ed.view.dispatch(ntBselMeta(tr,[]).scrollIntoView());
      ntSalvaDoc(origC);ntSalvaDoc(c);
      return true;
    }
    return false;
  }
  const payload=ntLerPayloadDrag(e);
  if(!payload||payload.abaId===NT_ABA_ID||NT_DRAG_CONSUMIDOS.has(payload.dragId))return false;
  ntLimpaDropVisual(c);
  if(payload.paginaOrigem===c.pagina){
    toast('Esta página já está aberta na outra aba.');
    return true;
  }
  const alvo=ntCalculaAlvoDrop(c.ed.view,e,[],!!payload.ehItensLista);
  if(!alvo)return false;
  const nodes=ntClonarNosSemId(c.ed.state.schema,payload.nodes);
  if(alvo.tipo==='pagina'){
    if(alvo.destId===payload.paginaOrigem){toast('O bloco já está nesta página.');return true}
    NT_DRAG_CONSUMIDOS.add(payload.dragId);
    if(NT_DRAG_CONSUMIDOS.size>30)NT_DRAG_CONSUMIDOS.delete(NT_DRAG_CONSUMIDOS.values().next().value);
    ntInserirNosEmPagina(c,nodes,alvo.destId).then(ok=>{if(ok)ntEnviaAckDrag(payload.dragId,payload.abaId);else NT_DRAG_CONSUMIDOS.delete(payload.dragId)});
    return true;
  }
  if(ntAplicarDrop(c,nodes,!!payload.ehItensLista,alvo,null)){
    NT_DRAG_CONSUMIDOS.add(payload.dragId);
    if(NT_DRAG_CONSUMIDOS.size>30)NT_DRAG_CONSUMIDOS.delete(NT_DRAG_CONSUMIDOS.values().next().value);
    ntSalvaDoc(c);
    ntEnviaAckDrag(payload.dragId,payload.abaId);
    toast(nodes.length>1?`${nodes.length} blocos movidos.`:'Bloco movido.');
    return true;
  }
  return false;
}
function ntMoverParaPaginaModal(c,posicoes){
  if(document.querySelector('.nt-qs')||!c?.ed||!posicoes?.length)return;
  const ov=ntModal('nt-frases nt-qs',`<div class="nt-modal-t"><b>Mover para página</b><button type="button" class="nt-x" aria-label="Fechar">${NT_SVG.x}</button></div><input type="text" class="nt-fr-q" placeholder="Buscar página ou pasta…" aria-label="Buscar página ou pasta" autocomplete="off"><div class="nt-fr-l" role="listbox"></div>`);
  const q=ov.querySelector('.nt-fr-q'),l=ov.querySelector('.nt-fr-l');let sel=0,it=[];
  const pastas=new Map(ntPastas().map(f=>[f.id,f.titulo]));
  const todas=()=>[...ntPaginas()].filter(p=>p.id!==c.pagina).sort((a,b)=>Number(!!b.fixada)-Number(!!a.fixada)||ntPgOrdem(a,b)).map(p=>({...p,pastaNome:pastas.get(ntPastaDa(p))||''}));
  const pinta=()=>{
    const raw=q.value.trim(),n=ntSemAcento(raw);
    it=todas().filter(p=>!n||ntSemAcento((p.titulo||'Sem título')+' '+p.pastaNome).includes(n));
    sel=Math.min(sel,Math.max(0,it.length-1));
    l.innerHTML=it.length?it.map((p,i)=>{
      const ehAtlas=p.pastaNome.trim().toLowerCase()==='atlas';
      const ocLbl=p.oculta?(ehAtlas?'Atlas':'↳ '+(pgAcharMeta(p.origem?.mae)?.titulo||'Subpágina')):'';
      const sub=[p.pastaNome?`${NT_SVG.folder} ${esc(p.pastaNome)}`:'',p.fixada?`${NT_SVG.pin} Fixada`:'',ocLbl?esc(ocLbl):''].filter(Boolean).join(' · ');
      return `<button type="button" role="option" class="nt-fr-it${i===sel?' sel':''}" data-i="${i}"><b>${esc(p.titulo||'Sem título')}</b>${sub?`<small>${sub}</small>`:''}</button>`;
    }).join(''):'<p class="mut">Nenhuma página encontrada.</p>';
  };
  const escolhe=p=>{ntModalFecha(ov);ntMoverBlocosParaPagina(c,posicoes,p.id)};
  q.addEventListener('input',()=>{sel=0;pinta()});
  q.addEventListener('keydown',e=>{
    if(e.key==='ArrowDown'||e.key==='ArrowUp'){e.preventDefault();if(it.length){sel=(sel+(e.key==='ArrowDown'?1:-1)+it.length)%it.length;pinta();l.querySelector('.sel')?.scrollIntoView({block:'nearest'})}}
    else if(e.key==='Enter'&&it[sel]){e.preventDefault();escolhe(it[sel])}
  });
  l.addEventListener('click',e=>{const b=e.target.closest('[data-i]');if(b&&it[+b.dataset.i])escolhe(it[+b.dataset.i])});
  ov.querySelector('.nt-x').onclick=()=>ntModalFecha(ov);pinta();q.focus();
}
if(typeof document!=='undefined'){
  document.addEventListener('dragover',e=>{
    const externo=ntEhDragExternoRadio(e);
    if(!NT_DRAG_BLOCO&&!externo)return;
    const corpo=document.querySelector('.nt-corpo');
    if(corpo&&corpo.classList.contains('lat-off')&&!corpo.classList.contains('lat-hover')&&!ntMovel()&&(e.target.closest?.('#nt_lat_bt')||e.clientX<=28)){
      corpo.style.setProperty('--nt-lat-x',corpo.getBoundingClientRect().left+'px');corpo.classList.add('lat-hover');
    }
    const it=e.target.closest?.('#nt_lat .nt-pg-it[data-pg]:not([data-esp="1"])');
    document.querySelectorAll('#nt_lat .alvo-bloco').forEach(x=>{if(x!==it)x.classList.remove('alvo-bloco')});
    const origC=NT_DRAG_BLOCO?.c;
    if(it&&it.dataset.pg&&(!origC||it.dataset.pg!==origC.pagina)){
      ntLimpaDropVisual();
      e.preventDefault();
      if(e.dataTransfer)e.dataTransfer.dropEffect='move';
      it.classList.add('alvo-bloco');
      return;
    }
    const destC=NP?.ed&&NP.el?.contains(e.target)?NP:(NT?.ed&&NT.el?.contains(e.target)?NT:null);
    if(!destC?.ed?.view){ntLimpaDropVisual();return}
    const alvo=ntCalculaAlvoDrop(destC.ed.view,e,origC===destC?NT_DRAG_BLOCO.pos:[],NT_DRAG_BLOCO?.ehItensLista||false);
    if(alvo){
      e.preventDefault();
      if(e.dataTransfer)e.dataTransfer.dropEffect='move';
      ntMostraIndicadorDrop(destC,alvo);
    }else ntLimpaDropVisual(destC);
  });
  document.addEventListener('dragleave',e=>{
    if(!NT_DRAG_BLOCO&&!ntEhDragExternoRadio(e))return;
    if(!e.relatedTarget||e.clientX<=0||e.clientY<=0||e.clientX>=innerWidth||e.clientY>=innerHeight)ntLimpaDropVisual();
  });
  document.addEventListener('drop',e=>{
    if(e.defaultPrevented)return;
    const externo=ntEhDragExternoRadio(e);
    if(!NT_DRAG_BLOCO&&!externo)return;
    const it=e.target.closest?.('#nt_lat .nt-pg-it[data-pg]:not([data-esp="1"])');
    const destId=it?.dataset?.pg;
    if(destId){
      ntLimpaDropVisual();
      if(NT_DRAG_BLOCO&&destId===NT_DRAG_BLOCO.c.pagina)return;
      e.preventDefault();e.stopPropagation();
      if(NT_DRAG_BLOCO){
        const {c,pos,dragId}=NT_DRAG_BLOCO;NT_DRAG_BLOCO=null;
        if(dragId){const p=NT_DRAG_PENDENTES.get(dragId);if(p){clearTimeout(p.timer);NT_DRAG_PENDENTES.delete(dragId)}}
        if(c.ed?.view)c.ed.view.dragging=null;c.grupoArrasto=null;
        ntLateralFechaHover();
        ntMoverBlocosParaPagina(c,pos,destId);
      }else{
        const payload=ntLerPayloadDrag(e);
        if(payload&&payload.abaId!==NT_ABA_ID&&!NT_DRAG_CONSUMIDOS.has(payload.dragId)){
          if(destId===payload.paginaOrigem){toast('O bloco já está nesta página.');return}
          NT_DRAG_CONSUMIDOS.add(payload.dragId);
          if(NT_DRAG_CONSUMIDOS.size>30)NT_DRAG_CONSUMIDOS.delete(NT_DRAG_CONSUMIDOS.values().next().value);
          const targetC=NP?.ed?NP:NT;
          const nodes=targetC?.ed?ntClonarNosSemId(targetC.ed.state.schema,payload.nodes):payload.nodes;
          ntLateralFechaHover();
          ntInserirNosEmPagina(targetC,nodes,destId).then(ok=>{if(ok)ntEnviaAckDrag(payload.dragId,payload.abaId);else NT_DRAG_CONSUMIDOS.delete(payload.dragId)});
        }
      }
      return;
    }
    if(externo){
      const destC=NP?.ed&&NP.el?.contains(e.target)?NP:(NT?.ed&&NT.el?.contains(e.target)?NT:null);
      if(destC?.ed?.view){
        e.preventDefault();e.stopPropagation();
        ntExecutaDropEditor(destC,e);
      }else ntLimpaDropVisual();
    }
  });
}
function ntAlca(c){
  const al=document.createElement('div');al.className='nt-alca';al.contentEditable='false';al.draggable=true;al.hidden=true;al.title='Arrastar (clique para o menu)';al.textContent='⋮⋮';
  const menu=document.createElement('div');menu.className='nt-menu-bloco';menu.hidden=true;
  menu.innerHTML=[['copiar',`${NT_SVG.copy} Copiar`],['subir',`${NT_SVG.up} Subir`],['descer',`${NT_SVG.down} Descer`],['aninhar',`${NT_SVG.aninhar} Entrar no anterior`],['sair',`${NT_SVG.sair} Sair do nível`],['mover',`${NT_SVG.ext} Mover para página…`],['apagar',`${NT_SVG.trash} Apagar`]].map(([k,t])=>`<button type="button" data-a="${k}">${t}</button>`).join('');
  c.el.append(al,menu);c.alcaEl=al;c.menuEl=menu;
  const fechaMenu=()=>{try{if(menu._popover&&typeof menu.hidePopover==='function'&&menu.matches(':popover-open'))menu.hidePopover()}catch(x){}menu.hidden=true;menu._popover=false};
  menu.addEventListener('toggle',e=>{if(e.newState==='closed'){menu.hidden=true;menu._popover=false}});
  const bloco=()=>c.alvo!=null&&c.ed.state.doc.content.size>c.alvo?ntBlocoPos(c.ed.state.doc,c.alvo):null;
  const mostra=b=>{
    if(!b){al.hidden=true;return}
    c.alvo=b.pos;const dom=c.ed.view.nodeDOM(b.pos);if(!(dom instanceof Element)){al.hidden=true;return}
    const r=dom.getBoundingClientRect(),rc=c.el.getBoundingClientRect(),lh=parseFloat(getComputedStyle(dom).lineHeight)||24,lista=/^(listItem|taskItem)$/.test(b.node.type.name)&&dom.parentElement?dom.parentElement.getBoundingClientRect().left:r.left;   // item de lista: alça fica à esquerda da bolinha
    al.hidden=false;al.style.top=(r.top-rc.top+Math.max(0,(lh-24)/2)+1)+'px';al.style.left=(lista-rc.left-24)+'px';
  };
  c.alcaMostra=mostra;
  c.el.addEventListener('mousemove',e=>{
    if(!c.ed||e.target.closest('.nt-alca,.nt-menu-bloco'))return;
    // A margem da lista não é um bloco do ProseMirror. Preserve o alvo no
    // caminho entre o texto e a alça, inclusive nos níveis aninhados.
    if(!al.hidden){
      const a=al.getBoundingClientRect(),dom=c.ed.view.nodeDOM(c.alvo);
      if(dom instanceof Element&&e.clientY>=a.top&&e.clientY<=a.bottom&&e.clientX>=a.left&&e.clientX<=Math.max(a.right,dom.getBoundingClientRect().left+4))return;
    }
    const v=c.ed.view,pm=v.dom.getBoundingClientRect(),x=Math.min(Math.max(e.clientX,pm.left+40),pm.right-2);
    const r=v.posAtCoords({left:x,top:e.clientY});if(!r)return;
    mostra(r.inside>=0?ntBlocoPos(c.ed.state.doc,r.inside):ntBlocoEm(c.ed.state.doc,r.pos));
  });
  al.addEventListener('dragstart',e=>{
    ntLazySel(c);const b=bloco();if(!b){e.preventDefault();return}
    let posicoes=ntPosicoesArrasto(c,b);
    if(c.lazy?.size){
      const rs0=ntBselIntervalos(c.ed.state.doc,posicoes);
      if(rs0.length){
        const trExp=c.ed.state.tr;
        ntLazyTr(c,c.ed.state,trExp,{de:rs0[0].from,ate:rs0[rs0.length-1].to});
        if(trExp.docChanged){
          c.ed.view.dispatch(trExp.setMeta('addToHistory',false).setMeta('ntRemoto',true));
          posicoes=posicoes.map(p=>trExp.mapping.map(p));
        }
      }
    }
    const doc=c.ed.state.doc,rs=ntBselIntervalos(doc,posicoes);
    const ehItensLista=ntEhListaDeArrasto(doc,posicoes);
    const nodes=ntBselNos(doc,rs);
    const dragId='d'+Date.now().toString(36)+Math.random().toString(36).slice(2,7);
    NT_DRAG_BLOCO={c,pos:posicoes,ehItensLista,dragId};
    if(NT_DRAG_PENDENTES.size>8){const old=NT_DRAG_PENDENTES.keys().next().value;clearTimeout(NT_DRAG_PENDENTES.get(old)?.timer);NT_DRAG_PENDENTES.delete(old)}
    NT_DRAG_PENDENTES.set(dragId,{c,posicoes:posicoes.slice(),paginaOrigem:c.pagina,docSnap:doc,timer:setTimeout(()=>NT_DRAG_PENDENTES.delete(dragId),60000)});
    const texto=rs.map(r=>doc.textBetween(r.from,r.to,'\n','\n')).join('\n');
    try{
      e.dataTransfer.setData(NT_DRAG_MIME,JSON.stringify({v:1,dragId,abaId:NT_ABA_ID,paginaOrigem:c.pagina,ehItensLista,nodes:nodes.map(n=>n.toJSON())}));
      e.dataTransfer.setData('text/plain',texto);
    }catch(x){}
    c.el.classList.add('nt-arrastando');
    if(posicoes.length>1){
      const v=c.ed.view,{Slice,Fragment}=TT.pm.model;
      c.grupoArrasto=posicoes.slice();v.dragging={slice:new Slice(Fragment.from(nodes),0,0),move:true};
      ntDragEtiqueta(e,`${posicoes.length} blocos`);
      e.dataTransfer.effectAllowed='copyMove';
      return;
    }
    const S=TT.pm.state,v=c.ed.view,sel=S.NodeSelection.create(v.state.doc,b.pos);
    v.dispatch(v.state.tr.setSelection(sel));v.dragging={slice:sel.content(),move:true};
    ntDragEtiqueta(e,texto);   // 2.13.2: etiqueta pequena; o fantasma do bloco inteiro (toggle com imagem) cobria a tela e às vezes ficava preso
    e.dataTransfer.effectAllowed='copyMove';
  });
  al.addEventListener('dragend',()=>{NT_DRAG_BLOCO=null;ntLimpaDropVisual();c.ed.view.dragging=null;c.grupoArrasto=null});
  al.addEventListener('click',()=>{
    const b=bloco();if(!b)return;
    if(!ntPosDentroDeBsel(c.ed.state.doc,ntBselPos(c.ed.state),b.pos))c.ed.commands.setNodeSelection(b.pos);
    c.ed.view.focus();   // a alça está fora do contenteditable: Delete/Backspace precisam voltar ao editor já neste clique
    if(!menu.hidden){fechaMenu();return}
    menu.hidden=false;
    if(typeof menu.showPopover==='function'){
      try{
        menu.setAttribute('popover','auto');
        const ra=al.getBoundingClientRect();
        menu.style.position='fixed';menu.style.margin='0';
        menu.showPopover();menu._popover=true;
        menu.style.top=Math.max(8,Math.min(ra.bottom+4,innerHeight-(menu.offsetHeight||220)-8))+'px';
        menu.style.left=Math.max(8,Math.min(ra.left,innerWidth-(menu.offsetWidth||190)-8))+'px';
        return;
      }catch(x){menu.removeAttribute('popover');menu.style.position='';menu.style.margin='';menu._popover=false}
    }
    menu.style.top=al.offsetTop+26+'px';menu.style.left=al.offsetLeft+'px';
  });
  menu.addEventListener('mousedown',e=>e.preventDefault());
  menu.addEventListener('click',e=>{
    const k=e.target.closest('[data-a]')?.dataset.a,b=bloco();fechaMenu();if(!k||!b)return;
    if(k==='copiar'){   // 1.75: copia a linha da alça (imagem como imagem; texto inteiro do bloco); grupo selecionado copia o grupo
      if(!ntPosDentroDeBsel(c.ed.state.doc,ntBselPos(c.ed.state),b.pos))c.ed.commands.setNodeSelection(b.pos);
      if(!ntCopiaRica(c,null,false)){const txt=c.ed.state.doc.textBetween(b.pos,b.pos+b.node.nodeSize,'\n','\n');navigator.clipboard?.writeText(txt).then(()=>toast('Copiado.'),()=>toast('Não consegui copiar.'))}
      return;
    }
    if(k==='mover'){
      const g=ntBselPos(c.ed.state),posicoes=ntPosDentroDeBsel(c.ed.state.doc,g,b.pos)?[...g]:[b.pos];
      ntMoverParaPaginaModal(c,posicoes);c.alvo=null;al.hidden=true;return;
    }
    const ed=c.ed;
    if(k==='apagar'){
      let posDel=b.pos,nodeDel=b.node;const idDel=b.node.attrs?.id||null;
      if(c.lazy?.size&&ntLazyExp(c,{de:b.pos,ate:b.pos+b.node.nodeSize})){
        let achado=null;
        if(idDel)ed.state.doc.descendants((n,p)=>{if(achado)return false;if(n.attrs?.id===idDel){achado={pos:p,node:n};return false}});
        const b2=achado||ntBlocoPos(ed.state.doc,Math.min(b.pos,Math.max(0,ed.state.doc.content.size-1)));
        if(b2){posDel=b2.pos;nodeDel=b2.node}
      }
      ed.view.dispatch(ed.state.tr.delete(posDel,posDel+nodeDel.nodeSize).scrollIntoView());
      ntToastDesfazer('Bloco apagado.',()=>{ed.chain().focus().undo().run()});
      c.alvo=null;al.hidden=true;return;
    }
    ed.chain().focus().setTextSelection(Math.min(b.pos+1,ed.state.doc.content.size)).run();
    if(k==='subir')ntSobeDesce(ed,b,-1);else if(k==='descer')ntSobeDesce(ed,b,1);
    else if(k==='aninhar')ntAninha(ed,b,false);else if(k==='sair')ntAninha(ed,b,true);
    c.alvo=null;al.hidden=true;
  });
}

// 1.63: após colar texto (Ctrl+V, simples ou rico, inclusive multi-bloco), garante o cursor no fim do conteúdo colado.
function ntColaCursorExt(){
  const {Plugin,PluginKey,Selection}=TT.pm.state;
  return TT.Extension.create({name:'colaCursorFim',addProseMirrorPlugins(){
    return [new Plugin({key:new PluginKey('colaCursorFim'),appendTransaction(trs,_,newState){
      const pi=trs.findIndex(t=>t.getMeta('paste')&&t.docChanged);if(pi<0)return null;
      const pt=trs[pi];let start=null,end=null;
      for(let i=pt.steps.length-1;i>=0;i--){
        let sf=null,st=null;
        pt.mapping.maps[i].forEach((_f,_t,nf,nt)=>{if(sf==null)sf=nf;st=nt});
        if(st!=null){start=pt.mapping.slice(i+1).map(sf,-1);end=pt.mapping.slice(i+1).map(st,1);break}
      }
      if(end==null)return null;
      try{
        const rp=pt.doc.resolve(end);
        if(rp.parent.isTextblock&&rp.parentOffset===0&&rp.before()>start)end=rp.before();
        for(let j=pi+1;j<trs.length;j++)end=trs[j].mapping.map(end,-1);
        const endOk=Math.max(0,Math.min(end,newState.doc.content.size));
        const $e=newState.doc.resolve(endOk),nb=$e.nodeBefore;
        const sel=nb?.type.name==='image'
          ?TT.pm.state.NodeSelection.create(newState.doc,endOk-nb.nodeSize)
          :Selection.near($e,-1);
        if(sel&&!newState.selection.eq(sel))return newState.tr.setSelection(sel).scrollIntoView().setMeta('addToHistory',false);
      }catch(e){}
      return null;
    }})];
  }});
}

// 2.9.0: parágrafo só com espaços (Word/PACS costumam mandar no fim do que foi copiado)
function ntParVazio(n){let ok=true;n.forEach(f=>{if(!f.isText||f.text.replace(/[\s\u00a0]/g,''))ok=false});return ok}
function ntExtensoes(c){
  const E=TT.ext;
  return [E.Document,E.Paragraph,E.Text,E.Heading.configure({levels:[1,2,3]}),E.Bold,E.Italic,E.Underline,E.Strike,
    E.Link.configure({openOnClick:false,autolink:true}),
    E.BulletList,E.OrderedList,E.ListItem,E.TaskList,E.TaskItem.configure({nested:true}),
    E.Blockquote.extend({addInputRules(){return []}}),   // "> " é toggle; citação só pelo menu "/"
    E.HorizontalRule,E.Table.configure({resizable:true,renderWrapper:true,cellMinWidth:60}),E.TableRow,E.TableHeader,E.TableCell,ntToggle(c),E.DetailsSummary,E.DetailsContent,ntDestaque(),ntImagem(),ntPaginaLink(),
    E.TextStyle.extend({addAttributes(){return {...this.parent?.(),codigo:{default:null,parseHTML:el=>el.hasAttribute('data-codigo')?true:null,renderHTML:a=>a.codigo?{'data-codigo':'true',class:'nt-code'}:{}}}}}),E.Color,E.BackgroundColor,E.UndoRedo,E.Dropcursor.configure({color:'#5687be',width:2}),E.Gapcursor,E.TrailingNode.configure({notAfter:['paragraph','image']}),
    E.Placeholder.configure({placeholder:({node})=>node.type.name==='detailsSummary'?'Toggle':node.type.name==='heading'?'Título':"Digite '/' para ver os comandos"}),
    ntIds(),ntRecuoExt(),ntLinkPgCartaoExt(),ntRegraToggle(c),ntAtalhos(c),ntSlash(c),ntLembrete(),ntLembretePlugin(c),ntBuscaExt(),ntBselExt(c),ntAlvoExt(c),ntLazyExt(c),ntTglVazioExt(c),
    TT.Extension.create({name:'envioImagem',addProseMirrorPlugins(){return [ntPluginEnvio()]}}),ntColaCursorExt(),ntCarrosselExt()];
}
// Separa os blocos que o editor aceita dos inválidos (plano corrompido): um bloco ruim não derruba a aba nem apaga as outras notas.
function ntValidos(blocos){
  const bons=[],ruins=[];
  if(!Array.isArray(blocos))return {bons,ruins,corrompido:true};
  try{
    let sch=NT.ed?.state?.schema||NT._schema;
    if(!sch){const t=new TT.Editor({extensions:ntExtensoes(NT)});sch=NT._schema=t.schema;t.destroy()}
    for(const b of blocos){try{if(!b||typeof b.id!=='string')throw 0;sch.nodeFromJSON(b.conteudo).check();bons.push(b)}catch(e){ruins.push(b)}}
  }catch(e){return {bons:[],ruins:blocos,corrompido:true}}
  return {bons,ruins,corrompido:false};
}
const NT_PROG_LIM=100,NT_PROG_LOTE=60;
// Cria o editor do contexto `c` (página principal ou painel) com os `blocos`; `aoMudar` roda ~800 ms após parar de digitar (fora do caminho da tecla).
const NT_PG_HOLD_MS=280,NT_PG_MOVE_PX=6;
function ntEditor(c,blocos,aoMudar){
  c.el=document.createElement('div');c.el.className='nt-ed';
  c.ed=new TT.Editor({element:c.el,extensions:ntExtensoes(c),content:ntDocumento(ntLazyBlocos(c,blocos)),
    editorProps:{attributes:{class:'nt-pm','aria-label':c.pagina&&c.pagina!=='notas'?'Página':'Notas',spellcheck:'true'},
      transformPastedHTML:h=>h.replace(/<img\b(?![^>]*\b(?:data-nt-)?src="\.\/img\/)[^>]*>/gi,''),
      // 1.67: quebra de linha/parágrafo vazio no FIM do que foi copiado (PACS, Word, navegador) não vira linha nova: o cursor fica no fim da frase colada.
      transformPasted:(s,v)=>{
        let c=s.content;const {Slice,Fragment}=TT.pm.model;
        // 2.9.0: colar no título do toggle (inclusive Ctrl+Shift+V) não quebra o toggle: várias linhas viram uma só, cursor no fim
        if(v?.state.selection.$from.parent.type.name==='detailsSummary'&&c.childCount>1){
          const t=c.textBetween(0,c.size,' ',' ').replace(/[ \t]*\n+[ \t]*/g,' ').replace(/ {2,}/g,' ').trim();
          return t?new Slice(Fragment.from(v.state.schema.text(t)),0,0):Slice.empty;
        }
        while(c.childCount>1&&c.lastChild.type.name==='paragraph'&&ntParVazio(c.lastChild))c=c.cut(0,c.size-c.lastChild.nodeSize);
        return c===s.content?s:new Slice(c,s.openStart,c.lastChild.isTextblock?1:0);
      },
      handlePaste:(v,e)=>{
        const cd=e.clipboardData;if(!cd)return false;
        const html=cd.getData('text/html')||'',copiaImg=/data-nt-src="\.\/img\//.test(html);
        const texto=cd.getData('text/plain'),arq=[...(cd.items||[])].find(i=>i.kind==='file'&&/^image\//.test(i.type))?.getAsFile()||[...(cd.files||[])].find(f=>/^image\//.test(f.type));
        const ehImagem=copiaImg||(!!arq&&!(texto&&texto.trim()));
        if(ehImagem)ntImgSelEnter(v);   // 1.92.5: imagem selecionada + colar imagem = cola abaixo, sem apagar a selecionada
        else ntImgSelSubstitui(v);      // 1.86.0: imagem selecionada + colar texto = substitui a imagem
        if(copiaImg)return false;       // 1.56: cópia das próprias Notas (com imagens): o HTML recria os blocos de imagem
        if(arq&&texto&&texto.trim()){e.preventDefault();v.pasteText(texto);return true}   // Excel/Word trazem imagem + texto: cola o texto
        if(arq){e.preventDefault();ntInsereImagem(arq,undefined,c);return true}
        return false},
      handleKeyDown:(v,e)=>{if(e.key==='Enter'&&!e.ctrlKey&&!e.metaKey&&!e.altKey&&!e.shiftKey&&!e.isComposing&&ntImgSelEnter(v)){e.preventDefault();return true}if((e.ctrlKey||e.metaKey)&&!e.shiftKey&&!e.altKey&&e.key.toLowerCase()==='c'&&ntCopiaRica(c,e,false)){e.preventDefault();return true}return false},   // (o evento copy cobre o menu e os teclados sem Ctrl+C)
      handleDOMEvents:{
        beforeinput:(v,e)=>ntImgSelBeforeInput(v,e),
        mouseover:(v,e)=>{const d=c.lazy?.size&&e.target.closest?.('summary, .nt-seta')?.closest?.('[data-type="details"]');if(d?.dataset?.id)ntPreToggle(c,d.dataset.id);return false},   // 2.13.0
        pointerdown:(v,e)=>{
          {const d=c.lazy?.size&&e.target.closest?.('[data-type="details"]');if(d?.dataset?.id)ntPreToggle(c,d.dataset.id)}
          if(c._pgClique?.timer)clearTimeout(c._pgClique.timer);
          c._pgClique=null;
          if(e.button!==0||e.ctrlKey||e.metaKey||e.shiftKey)return false;
          const a=e.target.closest?.('p.nt-p-link > a[href]'),b=a&&ntBlocoHref(a.getAttribute('href'));
          if(!b)return false;
          const info={a,t:Date.now(),x:e.clientX,y:e.clientY,segurou:false,timer:0};
          c._pgClique=info;
          info.timer=setTimeout(()=>{
            info.timer=0;info.segurou=true;
            if(!c.ed?.view||c._pgClique!==info||!info.a.isConnected)return;
            try{
              let pos=null;
              const r=v.posAtCoords({left:info.x,top:info.y});
              if(r){const $r=v.state.doc.resolve(r.pos);if($r.parent.type.name==='paragraph')pos=r.pos}
              if(pos==null)pos=v.posAtDOM(info.a,info.a.childNodes.length);
              if(pos!=null){
                v.dispatch(v.state.tr.setSelection(TT.pm.state.Selection.near(v.state.doc.resolve(pos))));
                v.focus();
              }
            }catch(x){}
          },NT_PG_HOLD_MS);
          return false;
        },
        pointermove:(v,e)=>{
          const info=c._pgClique;if(!info)return false;
          if(Math.hypot(e.clientX-info.x,e.clientY-info.y)>NT_PG_MOVE_PX){
            if(info.timer){clearTimeout(info.timer);info.timer=0}
            info.segurou=true;
          }
          return false;
        },
        pointerup:()=>{if(c._pgClique?.timer){clearTimeout(c._pgClique.timer);c._pgClique.timer=0}return false},
        pointercancel:()=>{if(c._pgClique?.timer)clearTimeout(c._pgClique.timer);c._pgClique=null;return false},
        touchstart:(_v,e)=>{
          c._tglToq=null;
          if(!window.matchMedia?.('(max-width:600px)').matches)return false;
          const t=e.changedTouches?.[0],sm=t&&e.target.closest?.('summary');
          if(!sm||!ntTglAreaLivre(sm,t.clientX,t.clientY))return false;
          c._tglToq={sm,x:t.clientX,y:t.clientY,mov:false,focado:!!document.activeElement?.closest?.('.ProseMirror')};
          return false;
        },
        touchmove:(_v,e)=>{
          const info=c._tglToq;if(!info)return false;
          const t=e.changedTouches?.[0];
          if(t&&Math.hypot(t.clientX-info.x,t.clientY-info.y)>8)info.mov=true;
          return false;
        },
        touchend:(_v,e)=>{
          const info=c._tglToq;c._tglToq=null;if(!info||info.mov)return false;
          const dom=info.sm.closest('[data-type="details"]');if(!dom)return false;
          e.preventDefault();e.stopPropagation();c._tglToqAt=Date.now();
          const a=!dom.classList.contains('is-open');ntAbreFixo(dom,a);ntAbertoSalva(dom.dataset.id,a,dom.dataset.imgTgl==='1');
          if(!info.focado&&document.activeElement?.closest?.('.ProseMirror'))document.activeElement.blur();
          return true;
        },
        click:(v,e)=>{
          if(c.selMultiMode&&!e.target.closest?.('.nt-alca,.nt-menu-bloco,.nt-bsel-bar,.nt-seta')){
            const r=v.posAtCoords({left:e.clientX,top:e.clientY});
            const b=r&&(r.inside>=0?ntBlocoPos(v.state.doc,r.inside):ntBlocoEm(v.state.doc,r.pos));
            if(b){
              e.preventDefault();e.stopPropagation();
              const cur=ntBselPos(v.state),has=cur.includes(b.pos);
              const bNode=v.state.doc.nodeAt(b.pos),bEnd=bNode?b.pos+bNode.nodeSize:b.pos;
              const next=has?cur.filter(p=>p!==b.pos):[...cur.filter(p=>{const nd=v.state.doc.nodeAt(p);return nd&&(p>=bEnd||p+nd.nodeSize<=b.pos)}),b.pos];
              v.dispatch(ntBselMeta(v.state.tr,next));
              ntBselBarAtualiza(c);
              return true;
            }
          }
          ntImgToque(c,e);if(ntTglToque(e,c))return true;
          const a=e.target.closest?.('a[href]'),b=a&&ntBlocoHref(a.getAttribute('href'));
          if(!b||e.button||e.ctrlKey||e.metaKey||e.shiftKey)return false;
          if(a.closest('p.nt-p-link')){
            const info=c._pgClique;c._pgClique=null;
            if(info?.timer)clearTimeout(info.timer);
            if(info&&info.a===a&&(info.segurou||(Date.now()-info.t>=NT_PG_HOLD_MS)||!v.state.selection.empty)){
              e.preventDefault();return true;
            }
          }
          e.preventDefault();if(b.b)ntIrBloco(b.p,b.b);else{if(NP)ntPeekDesmonta(true);ntPainelAbre(b.p)}return true;
        },   // 1.79.1: link para página abre como página normal (com Voltar/Avançar); Ctrl/Shift/meio = nova aba; 1.93.3: segurar no cartão foca o cursor para editar
        copy:(v,e)=>{ntLazySel(c);return ntCopiaRica(c,e,false)||ntCopiaSemMarcador(c,v,e,false)},cut:(v,e)=>{ntLazySel(c);return ntCopiaRica(c,e,true)||ntCopiaSemMarcador(c,v,e,true)},dragstart:()=>{ntLazySel(c);return false},
        dblclick:(v,e)=>{   // 1.80: duplo clique na imagem abre o visualizador com todas as imagens da página e legenda do toggle
          const img=e.target.closest?.('img.nt-img');if(!img||typeof zoom!=='function')return false;
          e.preventDefault();
          const u=img.currentSrc||img.src;
          let lista=[];let idx=0;
          try{
            lista=ntImgsPagina(c);const nome=img.closest('.nt-img-wrap')?.dataset?.img||'';
            idx=lista.findIndex(x=>(nome&&x.nome===nome)||x.src===u);
          }catch(x){lista=[]}
          zoom(u,lista.length?lista:null,idx>=0?idx:0);return true}},
      handleDrop:(v,e,slice,moved)=>{
        if(NT_DRAG_BLOCO||ntEhDragExternoRadio(e)){
          e.preventDefault();e.stopPropagation();
          return ntExecutaDropEditor(c,e);
        }
        const arq=!moved&&[...(e.dataTransfer?.files||[])].find(f=>/^image\//.test(f.type));if(!arq)return false;
        e.preventDefault();ntInsereImagem(arq,v.posAtCoords({left:e.clientX,top:e.clientY})?.pos,c);return true},
      handleClick:(v,pos,e)=>{const lb=e.target.closest?.('.nt-lemb');if(lb){ntLembreteEdita(c,lb,v.posAtDOM(lb,0));return true}if((e.ctrlKey||e.metaKey)&&e.target.closest?.('a[href]')){window.open(e.target.closest('a').href,'_blank','noopener');return true}return false}}});
  const agenda=()=>{
    clearTimeout(c.timer);
    if(c.idleId&&typeof cancelIdleCallback==='function')cancelIdleCallback(c.idleId);
    c.idleId=0;
    c.timer=setTimeout(()=>{
      c.timer=0;
      const roda=()=>{c.idleId=0;if(c.ed&&c.sujo)aoMudar()};
      if(typeof requestIdleCallback==='function')c.idleId=requestIdleCallback(roda,{timeout:500});
      else roda();
    },800);
  };
  c.ed.on('update',({transaction:t})=>{if(t.getMeta('ntRemoto'))return;ntSoltaAltura(c);c.sujo=true;agenda();if(c===NT){clearTimeout(c._tocT);c._tocT=setTimeout(()=>{c._tocT=0;ntTocAtualiza(NT)},400)}});
  c.ed.on('transaction',({transaction:t})=>{if(c.posImg!=null)c.posImg=t.mapping.map(c.posImg);if(c.buscaEl)ntBuscaPinta(c)});
  for(const ev of ['selectionUpdate','update','focus','blur'])c.ed.on(ev,()=>{
    clearTimeout(c._barraT);
    c._barraT=setTimeout(()=>{if(!c.ed)return;ntBarraPinta(c);if(ev==='selectionUpdate'&&matchMedia('(pointer:coarse)').matches)c.alcaMostra?.(ntBlocoEm(c.ed.state.doc,c.ed.state.selection.from))},ev==='blur'?150:0);
  });
  c.el.addEventListener('keydown',e=>{if(e.key==='Tab')e.stopPropagation()});   // depois do ProseMirror: Tab não troca de aba
  ntAlca(c);ntTabelaBarra(c);
}
function ntProgramaResto(c,resto,ultIniId){
  const pid=(c._progId=(c._progId||0)+1);
  c._progResto=resto.slice();
  let primeiro=true;
  const insere=lote=>{
    if(!c.ed||!lote.length)return;
    const sch=c.ed.state.schema,nos=ntLazyBlocos(c,lote).map(b=>sch.nodeFromJSON(b.conteudo));
    const tr=c.ed.state.tr,doc=tr.doc,fim=doc.content.size,ult=doc.lastChild;
    if(primeiro&&ult&&ult.type.name==='paragraph'&&!ult.content.size&&ult.attrs?.id!==ultIniId)tr.replaceWith(fim-ult.nodeSize,fim,nos);
    else tr.insert(fim,nos);
    primeiro=false;
    tr.setMeta('addToHistory',false).setMeta('ntRemoto',true);
    c.ed.view.dispatch(tr);
    c.shown=(c.shown||[]).concat(lote);
  };
  c._progFlush=()=>{
    c._progId++;
    if(c._progResto?.length)insere(c._progResto.splice(0));
    c._progFlush=null;
  };
  const step=()=>{
    if(!c.ed||c._progId!==pid||!c._progResto?.length){c._progFlush=null;return}
    insere(c._progResto.splice(0,NT_PROG_LOTE));
    if(c._progResto.length)(typeof requestAnimationFrame==='function'?requestAnimationFrame:setTimeout)(step,0);
    else c._progFlush=null;
  };
  (typeof requestAnimationFrame==='function'?requestAnimationFrame:setTimeout)(step,0);
}
function ntCria(){
  const lista=NT.paginaDados?.doc?.blocos,v=ntValidos(lista);
  if(v.corrompido||v.ruins.length){ntFalha();return false}
  const prog=v.bons.length>NT_PROG_LIM,ini=prog?v.bons.slice(0,NT_PROG_LOTE):v.bons;
  ntLazyDecide(NT,v.bons);NT.shown=ini.slice();ntEditor(NT,ini,ntSalvaDoc);ntBarra(NT);ntBarraPinta(NT);
  if(prog)ntProgramaResto(NT,v.bons.slice(NT_PROG_LOTE),ini.at(-1)?.id);
  return true;
}
function ntFalha(){
  const raiz=document.getElementById('nt_raiz');if(raiz)raiz.innerHTML='<p>Não foi possível abrir este documento. A versão salva foi preservada. Use Versões no menu da página para recuperar.</p>';
}
// Aplica no editor do contexto `c` SÓ os blocos de topo que mudaram (transação do ProseMirror, fora do histórico do Ctrl+Z): cursor, seleção e o
// que está sendo digitado nos outros blocos não são tocados. Nunca setContent no documento inteiro.
function ntAplicaNoEditor(c,alvo,local=false){   // local: restauração do histórico = edição nova (entra no Ctrl+Z e é salva pela fila normal)
  const ed=c.ed,usaLazy=!local&&!!c.lazyOn,nos=new Map();
  if(!usaLazy)ntLazyTudo(c);
  const shownMap=usaLazy?new Map((c.shown||[]).map(b=>[b.id,b])):null;
  const lazyDel=new Set(),lazyAdd=new Map(),vistosStage=usaLazy?new Set(c._lazyVistos||[]):null;
  const coletaIds=n=>{if(!n||typeof n!=='object')return;if(n.type==='details'&&n.attrs?.id){lazyDel.add(n.attrs.id);vistosStage.delete(n.attrs.id)}if(Array.isArray(n.content))for(const f of n.content)coletaIds(f)};
  const stageCtx=usaLazy?{...c,lazy:lazyAdd,_lazyVistos:vistosStage}:null;
  const topoDoc=new Map();
  if(usaLazy)ed.state.doc.forEach((n,pos)=>{if(n.attrs?.id)topoDoc.set(n.attrs.id,{n,pos})});
  for(const b of alvo)try{
    if(usaLazy){
      const ant=shownMap.get(b.id);
      if(ant&&topoDoc.has(b.id)&&ntIgual(ant.conteudo,b.conteudo)){nos.set(b.id,null);continue}
      if(ant)coletaIds(ant.conteudo);
      const podado=ntLazyPoda(stageCtx,b.conteudo,vistosStage);
      const n=ed.state.schema.nodeFromJSON(podado);n.check();nos.set(b.id,n);
    }else{
      const n=ed.state.schema.nodeFromJSON(b.conteudo);n.check();nos.set(b.id,n);
    }
  }catch(e){}   // documento validado antes de abrir
  if(nos.size!==alvo.length)throw Error('Documento inválido');
  if(usaLazy){
    for(const id of lazyDel){c.lazy?.delete(id);c._lazyLimbo?.delete(id);c._lazyVistos?.delete(id)}
    for(const [id,val] of lazyAdd){c.lazy?.set(id,val);c._lazyLimbo?.delete(id)}
    c._lazyVistos=vistosStage;
  }
  if(!alvo.length){if(usaLazy){c.lazy?.clear();c._lazyLimbo?.clear()}ed.view.dispatch(ed.state.tr.replaceWith(0,ed.state.doc.content.size,ed.state.schema.nodes.paragraph.create()).setMeta('ntRemoto',!local).setMeta('addToHistory',local));return;}
  // 2.13.5: guarda o cursor (bloco de topo + distância) para não pular para o toggle de cima quando a sincronização troca o bloco (ex.: logo depois de colar)
  const sel0=ed.state.selection,fixo=!local&&sel0.empty&&sel0.$head.depth>=1?{id:sel0.$head.node(1).attrs.id,off:sel0.$head.pos-sel0.$head.before(1)}:null;
  const ids=new Set(alvo.map(b=>b.id)),tr=ed.state.tr,topo=()=>{const a=[];tr.doc.forEach((n,pos)=>a.push({id:n.attrs.id,n,pos}));return a};
  let p=0;
  for(const b of alvo){
    const cur=topo(),no=nos.get(b.id);
    while(cur[p]&&!ids.has(cur[p].id))p++;   // os que sumiram são apagados no fim
    const at=cur[p];
    if(at&&at.id===b.id){if(no&&!at.n.eq(no))tr.replaceWith(at.pos,at.pos+at.n.nodeSize,no);p++;continue}
    const j=cur.findIndex((x,i)=>i>p&&x.id===b.id);
    if(j>=0){const movido=no||cur[j].n;tr.delete(cur[j].pos,cur[j].pos+cur[j].n.nodeSize);tr.insert(at?at.pos:tr.doc.content.size,movido);p++;continue}   // o bloco veio de mais adiante (mudou de lugar)
    if(no)tr.insert(at?at.pos:tr.doc.content.size,no);p++;
  }
  const apagaLazyNo=n=>{if(!n||typeof n!=='object')return;if(n.type==='details'&&n.attrs?.id){c.lazy?.delete(n.attrs.id);c._lazyLimbo?.delete(n.attrs.id);c._lazyVistos?.delete(n.attrs.id)}if(Array.isArray(n.content))for(const f of n.content)apagaLazyNo(f)};
  for(const x of topo().reverse())if(!ids.has(x.id)){if(usaLazy&&shownMap.has(x.id))apagaLazyNo(shownMap.get(x.id).conteudo);tr.delete(x.pos,x.pos+x.n.nodeSize)}
  if(fixo?.id&&tr.docChanged){let alvoPos=null;tr.doc.forEach((n,pos)=>{if(alvoPos==null&&n.attrs.id===fixo.id)alvoPos=Math.min(pos+fixo.off,pos+n.nodeSize-1)});
    if(alvoPos!=null&&tr.selection.head!==alvoPos)try{tr.setSelection(TT.pm.state.TextSelection.near(tr.doc.resolve(alvoPos),-1))}catch(e){}}
  if(tr.docChanged)ed.view.dispatch(local?tr:tr.setMeta('addToHistory',false).setMeta('ntRemoto',true));
}
async function ntSincroniza(){
  ntLateralPinta();ntPeekSincroniza();
  if(NT.atlas&&NT._atlasMod?.atualizarAtlasVivo)NT._atlasMod.atualizarAtlasVivo();
  if(!NT.pagina||NT.carregando)return;
  const id=NT.pagina;
  try{const p=await SyncNotas.abrirPagina(id);if(NT.pagina!==id||NT.sujo)return;
    NT.paginaDados=p;ntAplicaLargura();
    if(NT._progFlush)NT._progFlush();
    if(NT.ed&&!ntIgual(p.doc.blocos,NT.shown)){const v=ntValidos(p.doc.blocos);if(v.ruins.length||v.corrompido)return;ntAplicaNoEditor(NT,p.doc.blocos);NT.shown=p.doc.blocos}
    const titulo=document.getElementById('nt_titulo');if(titulo&&document.activeElement!==titulo){titulo.value=p.titulo||'';ntTituloAuto(titulo)}
  }catch(e){NT.erro=e.message}
}
async function ntMonta(){
  const raiz=document.getElementById('nt_raiz');if(!raiz||!SM.d)return;
  ntTituloAuto(document.getElementById('nt_titulo'));
  const h=document.querySelector('header');if(h)raiz.closest('.nt')?.style.setProperty('--nt-top',Math.round(h.getBoundingClientRect().height)+'px');
  if(NT.prel)return;
  if(NT.laudos){ntLaudosMonta();return}
  if(NT.atlas){ntAtlasMonta();return}
  if(!window.TT)return;
  if(!NT.pagina){let id=NTA;try{id||=localStorage.getItem('bcbr_ultima_pagina')}catch(e){}await ntPainelAbre(id||'notas',id===NTA?NTB:'');return}
  if(NT.carregando){raiz.textContent='Carregando página…';return}
  if(NT.erro){raiz.textContent=NT.erro;return}
  if(!NT.ed&&!ntCria())return;
  if(NT.el.parentNode!==raiz){raiz.replaceChildren();raiz.appendChild(NT.el)}
  const slot=document.getElementById('nt_barra');if(slot&&NT.barra)slot.replaceChildren(NT.barra);
  if(NT.focoTitulo){NT.focoTitulo=false;document.getElementById('nt_titulo')?.focus()}
  else if(NT.eraFoco){NT.eraFoco=false;NT.ed.commands.focus(null,{scrollIntoView:false})}
  ntDrenaImgsPendentes();ntPreImgs(NT);ntPreVizinhas();ntTocAtualiza(NT);
}
// Botão + e Alt+A: novo toggle no topo da página (ou da página aberta no painel), já com o cursor no título.
function ntAbre(){
  const c=NP?.ed?NP:NT;if(!c.ed)return;
  c.ed.chain().insertContentAt(0,{type:'details',content:[{type:'detailsSummary'},{type:'detailsContent',content:[{type:'paragraph'}]}]}).setTextSelection(2).focus().run();
  window.scrollTo({top:0});
}
// 1.52.0: botão no FIM da página de um resumo ligado (resumos/indice.json), fora do editor Tiptap (não entra no conteúdo nem é salvo na página).
function ntResumoBtn(){
  const r=NT.pagina&&(window.RESUMOS_IDX||[]).find(x=>x.pagina===NT.pagina);if(!r)return '';
  const tag=norm('Resumo: '+r.titulo),A=fcAtivos().filter(c=>cTags(c).some(t=>norm(t)===tag));if(!A.length)return '';
  const now=Date.now(),hj=A.filter(c=>{const s=fcs[c.id];return !s||s[2]===0||s[3]<=now}).length;
  const b=(cfg.fcBlocos||[]).find(x=>x.rs===r.pagina&&!x.fim);
  const feitas=b?b.ids.filter(id=>b.resp?.[id]).length:0;
  return `<div class="nt-rs"><button type="button" class="b s" onclick="ntResumoFc('${esc(r.pagina)}')">${NT_SVG.cards} Flashcards deste resumo (${A.length})${hj?` · ${hj} para hoje`:''}${b?` · ${feitas}/${b.ids.length} no bloco`:''}</button></div>`;
}
// Retoma o bloco salvo deste resumo (ou abre resumo se terminado) ou inicia com pendentes de hoje; nada pendente → aba Flashcards com a tag marcada.
function ntResumoFc(id){if(typeof fcAbreResumo==='function'&&fcAbreResumo(id))return}
function ntTrilhaAncestrais(){
  if(!NT.pagina||NT.prel||NT.laudos||NT.atlas)return [];
  const atual=NT.paginaDados||pgAcharMeta(NT.pagina);
  if(!atual?.oculta)return [];
  const res=[],vistos=new Set([atual.id]);
  let cur=atual;
  while(cur){
    const maeId=cur?.origem?.mae||ntMemPega(cur?.id)?.origem?.mae;
    if(!maeId||vistos.has(maeId))break;vistos.add(maeId);
    const m=pgAcharMeta(maeId)||ntMemPega(maeId);if(!m)break;
    res.unshift(m);
    if(!m.oculta)break;
    cur=m;
  }
  if(!res.length){
    const pasta=atual.pasta||'';
    for(let i=NTN.pilha.length-1;i>=0;i--){
      const pid=NTN.pilha[i].pagina;if(vistos.has(pid))continue;vistos.add(pid);
      const m=pgAcharMeta(pid);if(!m||(m.pasta||'')!==pasta)break;
      res.unshift(m);
      if(!m.oculta)break;
    }
  }
  return res.slice(-5);
}
function ntTrilhaHtml(){
  const ancs=ntTrilhaAncestrais();
  if(!ancs.length)return '';
  const linhas=ancs.map((m,i)=>{
    const t=m.titulo||'Sem título';
    let idx=-1;for(let j=NTN.pilha.length-1;j>=0;j--)if(NTN.pilha[j].pagina===m.id){idx=j;break}
    const acao=idx>=0?`ntVoltarPara(${idx})`:`ntPainelAbre('${esc(m.id)}')`;
    const bt=`<button type="button" class="nt-trilha-bt" data-pg="${esc(m.id)}" onclick="${acao}" title="Ir para ${esc(t)}">${i>0?'<span class="nt-trilha-sep" aria-hidden="true">↳</span>':''}<span>${esc(t)}</span></button>`;
    return `<div class="nt-trilha-lin" data-lv="${i}" style="--lv:${i}">${bt}</div>`;
  });
  return `<nav class="nt-trilha" aria-label="Caminho de páginas">${linhas.join('')}</nav>`;
}
function ntNavLatHtml(){
  const esp=NT.prel||NT.laudos||NT.atlas;
  if(!NTN.pilha.length&&(esp||!NTN.fut.length))return '';
  const titAnt=pgAcharMeta(NTN.pilha.at(-1)?.pagina)?.titulo||'a página anterior';
  const volta=NTN.pilha.length?(esp?`<button type="button" class="nt-volta-ic nt-volta-esp" id="nt_volta" onclick="ntVoltarClique()" title="Voltar para ${esc(titAnt)} (Alt+←)" aria-label="Voltar para ${esc(titAnt)}">← Voltar</button>`:`<button type="button" class="nt-volta-ic" id="nt_volta" onclick="ntVoltarClique()" title="Voltar para ${esc(titAnt)} (Alt+←)" aria-label="Voltar para a página anterior">←</button>`):'<span class="nt-volta-sp" aria-hidden="true"></span>';
  const avanca=!esp&&NTN.fut.length?'<button type="button" class="nt-volta-ic" id="nt_avanca" onclick="ntAvancarClique()" title="Avançar (Alt+→)" aria-label="Avançar">→</button>':'<span class="nt-volta-sp" aria-hidden="true"></span>';
  return `<div class="nt-nav-lat">${volta}${avanca}</div>`;
}
// ===== Sumário (TOC) lateral direito no PC =====
function ntTocOff(){try{return localStorage.getItem(NT_TOC_LS)==='1'}catch(e){return false}}
function ntTocAlterna(){
  const off=!ntTocOff();try{localStorage.setItem(NT_TOC_LS,off?'1':'0')}catch(e){}
  const el=document.getElementById('nt_toc');if(el){el.classList.toggle('off',off);el.querySelector('.nt-toc-bt')?.setAttribute('aria-expanded',String(!off))}
}
function ntTocItens(c=NT){
  const heads=[],tgls=[],txtJson=n=>!n?'':(n.text||'')+(n.content||[]).map(txtJson).join('');
  if(c?.ed?.state?.doc){
    c.ed.state.doc.forEach(n=>{
      const id=n.attrs?.id||'';if(!id)return;
      if(n.type.name==='heading'&&n.attrs.level<=3&&heads.length<40){
        const t=n.textContent.trim();if(t)heads.push({id,t,lv:n.attrs.level});
      }else if(n.type.name==='details'&&tgls.length<40){
        const t=(n.firstChild?.textContent||'').trim();if(t&&t.toLowerCase()!=='aparece em')tgls.push({id,t,lv:2});
      }
    });
  }else if(Array.isArray(c?.paginaDados?.doc?.blocos)){
    for(const b of c.paginaDados.doc.blocos){
      const n=b?.conteudo,id=b?.id||n?.attrs?.id||'';if(!n||!id)continue;
      if(n.type==='heading'&&(n.attrs?.level||1)<=3&&heads.length<40){
        const t=txtJson(n).trim();if(t)heads.push({id,t,lv:n.attrs?.level||1});
      }else if(n.type==='details'&&tgls.length<40){
        const sm=(n.content||[]).find(x=>x.type==='detailsSummary'),t=txtJson(sm).trim();
        if(t&&t.toLowerCase()!=='aparece em')tgls.push({id,t,lv:2});
      }
    }
  }
  return heads.length?heads:tgls;
}
function ntTocListaHtml(itens){
  return itens.map(x=>`<button type="button" class="nt-toc-it lv${x.lv}" data-toc-id="${esc(x.id)}" title="${esc(x.t)}">${esc(x.t)}</button>`).join('');
}
const NT_TOC_MIN=3;
const NT_TOC_CHEV='<svg class="nt-toc-ch" viewBox="0 0 12 12" width="12" height="12" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2.5 4.2L6 7.8L9.5 4.2"/></svg>';
function ntTocHtml(c=NT){
  const itens=ntTocItens(c);if(itens.length<NT_TOC_MIN)return '';
  const off=ntTocOff();
  return `<aside class="nt-toc${off?' off':''}" id="nt_toc" aria-label="Sumário"><button type="button" class="nt-toc-bt" onclick="ntTocAlterna()" aria-expanded="${!off}" title="Mostrar ou esconder sumário">${NT_TOC_CHEV}<span>Sumário</span></button><nav class="nt-toc-l">${ntTocListaHtml(itens)}</nav></aside>`;
}
function ntTocIr(id){
  if(NT.lazy?.has(id))ntLazyExp(NT,{id,raso:true});
  const el=NT.el?[...NT.el.querySelectorAll('[data-id]')].find(x=>x.dataset.id===id):null;
  if(!el)return;
  if(el.matches?.('[data-type="details"]')&&!el.classList.contains('is-open')){
    ntPoeAberto(el,true);ntAbertoSalva(id,true);
  }
  const red=typeof matchMedia==='function'&&matchMedia('(prefers-reduced-motion:reduce)').matches;
  el.scrollIntoView({behavior:red?'auto':'smooth',block:'start'});
  document.querySelectorAll('#nt_toc .nt-toc-it').forEach(b=>b.classList.toggle('on',b.dataset.tocId===id));
}
let ntTocObs=null,ntTocScr=null;
function ntTocAtualiza(c=NT){
  if(typeof document==='undefined'||c!==NT)return;
  const wrap=document.querySelector('.nt-conteudo-wrap');if(!wrap)return;
  const itens=ntTocItens(c);
  let toc=document.getElementById('nt_toc');
  if(itens.length<NT_TOC_MIN){toc?.remove();if(ntTocObs){ntTocObs.disconnect();ntTocObs=null}if(ntTocScr){window.removeEventListener('scroll',ntTocScr);ntTocScr=null}return}
  if(!toc){wrap.insertAdjacentHTML('beforeend',ntTocHtml(c));toc=document.getElementById('nt_toc')}
  else{const nav=toc.querySelector('.nt-toc-l');if(nav)nav.innerHTML=ntTocListaHtml(itens)}
  if(toc&&!toc._ligado){
    toc._ligado=true;
    toc.addEventListener('click',e=>{const b=e.target.closest('[data-toc-id]');if(b)ntTocIr(b.dataset.tocId)});
  }
  if(ntTocObs){ntTocObs.disconnect();ntTocObs=null}
  if(ntTocScr){window.removeEventListener('scroll',ntTocScr);ntTocScr=null}
  const els=itens.map(x=>NT.el?[...NT.el.querySelectorAll('[data-id]')].find(e=>e.dataset.id===x.id):null).filter(Boolean);
  if(!els.length)return;
  const marca=id=>document.querySelectorAll('#nt_toc .nt-toc-it').forEach(b=>b.classList.toggle('on',b.dataset.tocId===id));
  if(typeof IntersectionObserver==='function'){
    ntTocObs=new IntersectionObserver(es=>{
      const vis=es.filter(e=>e.isIntersecting).sort((a,b)=>a.boundingClientRect.top-b.boundingClientRect.top);
      if(vis[0]?.target?.dataset?.id)marca(vis[0].target.dataset.id);
    },{rootMargin:'-80px 0px -65% 0px',threshold:0});
    els.forEach(e=>ntTocObs.observe(e));
  }else{
    let q=0;ntTocScr=()=>{if(q)return;q=requestAnimationFrame(()=>{q=0;let at=els[0];for(const e of els)if(e.getBoundingClientRect().top<=140)at=e;if(at?.dataset?.id)marca(at.dataset.id)})};
    window.addEventListener('scroll',ntTocScr,{passive:true});
  }
}
const ntTextoNo=n=>!n?'':(n.text||'')+(n.content||[]).map(ntTextoNo).join('');
const ntEhApareceEm=n=>n?.type==='details'&&ntTextoNo((n.content||[]).find(c=>c.type==='detailsSummary')).trim().toLowerCase()==='aparece em';
const ntApareceBloco=()=>((NT.paginaDados?.doc?.blocos||[]).find(b=>ntEhApareceEm(b?.conteudo))?.conteudo)||null;
let ntApareceFecha=null;
function ntApareceRender(no){
  if(!no)return '';
  if(no.type==='text'){const lk=(no.marks||[]).find(m=>m.type==='link'&&m.attrs?.href);const t=esc(no.text||'');return lk?`<a href="${esc(lk.attrs.href)}">${t}</a>`:t}
  const inner=(no.content||[]).map(ntApareceRender).join('');
  if(no.type==='bulletList')return `<ul>${inner}</ul>`;
  if(no.type==='listItem')return `<li>${inner}</li>`;
  if(no.type==='paragraph')return `<span>${inner}</span>`;
  return inner;
}
function ntApareceToggle(ev){
  ev?.stopPropagation?.();
  if(ntApareceFecha){ntApareceFecha();return}
  const bt=document.getElementById('nt_aparece_bt'),blk=ntApareceBloco();if(!bt||!blk)return;
  const cont=(blk.content||[]).find(c=>c.type==='detailsContent');if(!cont)return;
  const pop=document.createElement('div');pop.className='nt-aparece-pop';pop.setAttribute('role','dialog');pop.setAttribute('aria-label','Aparece em');
  pop.innerHTML='<div class="nt-aparece-pop-t">Aparece em</div>'+ntApareceRender(cont);
  document.body.appendChild(pop);bt.setAttribute('aria-expanded','true');
  const r=bt.getBoundingClientRect();
  pop.style.left=Math.max(8,Math.min(r.left,innerWidth-pop.offsetWidth-8))+'px';
  pop.style.top=Math.max(8,Math.min(r.bottom+6,innerHeight-pop.offsetHeight-8))+'px';
  const fecha=()=>{pop.remove();bt.setAttribute('aria-expanded','false');document.removeEventListener('pointerdown',fora,true);document.removeEventListener('keydown',tecla,true);ntApareceFecha=null};ntApareceFecha=fecha;
  const fora=e=>{if(!pop.contains(e.target)&&!bt.contains(e.target))fecha()},tecla=e=>{if(e.key==='Escape'){e.preventDefault();e.stopPropagation();fecha()}};
  document.addEventListener('pointerdown',fora,true);document.addEventListener('keydown',tecla,true);
  pop.onclick=e=>{const a=e.target.closest?.('a[href]');if(!a)return;const b=ntBlocoHref(a.getAttribute('href'));if(!b)return;e.preventDefault();fecha();if(b.b)ntIrBloco(b.p,b.b);else ntPainelAbre(b.p)};
}
function ntApareceBtnHtml(){
  if(NT.prel||NT.laudos||NT.atlas||!ntApareceBloco())return '';
  return '<div class="nt-aparece-wrap"><button type="button" class="nt-aparece-bt" id="nt_aparece_bt" onclick="ntApareceToggle(event)" aria-expanded="false" aria-haspopup="true" title="Ver onde esta doença aparece no Atlas"><svg viewBox="0 0 16 16" width="13" height="13" aria-hidden="true"><path d="M3 4h4M3 8h3m1 0h6M3 12h3m1 0h6M5 4v8" fill="none" stroke="currentColor" stroke-width="1.35" stroke-linecap="round"/></svg><span>Aparece em</span></button></div>';
}
function ntAtualizaCabecalho(){
  ntApareceFecha?.();
  const wrap=document.querySelector('.nt-titulo-wrap'),tit=document.getElementById('nt_titulo'),conteudo=document.querySelector('.nt-conteudo');
  if(!wrap||!tit||!conteudo)return false;
  const aplica=()=>{
    const trilha=ntTrilhaHtml(),nav=ntNavLatHtml();
    let lat=wrap.querySelector('.nt-lat-trilha');
    if(trilha||nav){
      if(!lat){lat=document.createElement('div');lat.className='nt-lat-trilha';wrap.prepend(lat)}
      lat.innerHTML=trilha+nav;
    }else lat?.remove();
    wrap.querySelector('.nt-aparece-wrap')?.remove();
    const ap=ntApareceBtnHtml();if(ap)wrap.insertAdjacentHTML('beforeend',ap);
    tit.value=NT.paginaDados?.titulo||'';ntTituloAuto(tit);
    const main=conteudo.querySelector('.nt-conteudo-main')||conteudo;
    main.querySelector('.nt-rs')?.remove();
    const rs=ntResumoBtn();if(rs)main.insertAdjacentHTML('beforeend',rs);
    ntAplicaLargura();
    document.getElementById('nt_inicio')?.classList.toggle('on',NT.pagina==='notas');
    document.getElementById('nt_inicio')?.setAttribute('aria-pressed',String(NT.pagina==='notas'));
    document.querySelectorAll('#nt_lat .nt-pg-it').forEach(el=>el.classList.toggle('on',el.dataset.pg===NT.pagina));
  };
  const usouVT=!!(document.startViewTransition&&!matchMedia?.('(prefers-reduced-motion:reduce)').matches);
  if(usouVT)ntTransicaoPagina(aplica);else{aplica();conteudo.classList.remove('nt-troca');void conteudo.offsetWidth;conteudo.classList.add('nt-troca')}
  return true;
}
function vNotas(){
  if(!SM.d)return '<div class="card"><p class="mut">As notas ainda não estão disponíveis neste aparelho. Tente novamente com conexão.</p></div>';
  NT.eraFoco=!!NT.ed&&!!NT.el&&NT.el.contains(document.activeElement);   // a aba é redesenhada: devolve o foco ao editor
  setTimeout(ntMonta,0);
  const lat=ntLateralAberta(),trilha=ntTrilhaHtml(),navHtml=ntNavLatHtml(),latTrilha=(trilha||navHtml)?`<div class="nt-lat-trilha">${trilha}${navHtml}</div>`:'';
  const navEsp=(NT.laudos||NT.atlas||NT.prel)&&NTN.pilha.length?navHtml:'';
  return `<div class="nt${NT.fmt?' nt-fmt-on':''}${NT.prel?' prel':''}${NT.laudos?' laudos':''}${NT.atlas?' atlas-vivo':''}${ntPaginaLarga()?' larga':''}${ntPaginaAtlas()?' atlas':''}"><div class="nt-topo"><button type="button" class="b s nt-lat-bt" id="nt_lat_bt" onclick="ntLateralAlterna()" title="Passe o mouse para ver a lista de páginas; clique para fixar ou soltar" aria-label="Páginas" aria-expanded="${lat}">☰</button><button type="button" class="nt-inicio${NT.pagina==='notas'?' on':''}" id="nt_inicio" onclick="ntPainelAbre('notas')" aria-pressed="${NT.pagina==='notas'}">Notas</button><button type="button" class="b s nt-aa-bt" id="nt_aa_bt" aria-label="Formatação" title="Mostrar/esconder a barra de formatação" aria-pressed="${!!NT.fmt}" onclick="ntFmtAlterna()">Aa</button><div class="nt-barra-slot" id="nt_barra"></div><button type="button" class="b s nt-busca-bt" aria-label="Buscar" title="Buscar" onclick="bgAbre()"><svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m20 20-4-4"/></svg></button><button type="button" class="b s nt-pg-opcoes" aria-label="Opções da página" onclick="const r=this.getBoundingClientRect();ntPaginaMenu(NT.pagina,event.clientX||r.right-180,event.clientY||r.bottom+4)">⋯</button><button type="button" class="b s nt-aba-bt" id="nt_aba_bt" onclick="ntAbaAbre(NT.laudos?NT_LAUDOS:NT.prel?NT_PREL:NT.atlas?NT_ATLAS:NT.pagina||'notas')" title="Abrir as Notas em outra aba do navegador" aria-label="Abrir as Notas em nova aba">${NT_SVG.ext}</button></div>${SM.erro?'<p class="sm-err">Alterações salvas neste aparelho; sincronização pendente.</p>':''}<div class="nt-corpo${lat?'':' lat-off'}" style="--nt-lat-w:${ntLatW()}px"><aside class="nt-lat" id="nt_lat" aria-label="Páginas">${ntLateralHtml()}</aside><div class="nt-lat-rz" id="nt_lat_rz" role="separator" aria-orientation="vertical" aria-label="Largura da barra de páginas" title="Arraste para mudar a largura (duplo clique volta ao padrão)"></div><div class="nt-lat-fundo" onclick="ntLateralAlterna()"></div><div class="nt-conteudo">${NT.laudos?`${navEsp}<div id="nt_raiz" class="nt-laudos-raiz"><div class="card"><p class="mut">Carregando Banco de Laudos…</p></div></div>`:NT.atlas?`${navEsp}<div id="nt_raiz" class="nt-atlas-raiz"><div class="card"><p class="mut">Carregando Atlas…</p></div></div>`:NT.prel?`${navEsp}<div id="nt_raiz" class="nt-prel-raiz">${vPreliminares()}</div>`:`<div class="nt-conteudo-wrap"><div class="nt-conteudo-main"><div class="nt-titulo-wrap">${latTrilha}<textarea id="nt_titulo" class="nt-pagina-titulo" rows="1" aria-label="Título da página" placeholder="Sem título" maxlength="200" oninput="ntTituloAuto(this);ntTituloSalva()" onkeydown="if(event.key==='Enter'){event.preventDefault();NT.ed?.commands.focus()}">${esc(NT.paginaDados?.titulo||'')}</textarea>${ntApareceBtnHtml()}</div><div id="nt_raiz"></div>${ntResumoBtn()}</div>${ntTocHtml(NT)}</div>`}</div></div></div>`;
}

// ===== Páginas (1.41): bloco-link, dados, painel flutuante, barra lateral =====
// Bloco-link para uma página (comando "/Página"): clicar abre o painel. Apagar o bloco NÃO apaga a página.
function ntPlinkTexto(el){const p=pgAchar(el.dataset.pagina);el.classList.toggle('sem',!p);el.textContent=(p?(p.titulo||'Sem título'):'Página excluída')}
const ntPaginaLinks=()=>{for(const c of [NT,NP])c?.el?.querySelectorAll('.nt-plink').forEach(ntPlinkTexto)};   // (pelo editor, não pelo document: a aba é redesenhada e o editor fica solto por instantes)
function ntPaginaLink(){
  return TT.Node.create({name:'paginaLink',group:'block',atom:true,selectable:true,
    addAttributes(){return {pagina:{default:null,parseHTML:el=>el.getAttribute('data-pagina'),renderHTML:a=>({'data-pagina':a.pagina})}}},
    parseHTML(){return [{tag:'div[data-type="pagina-link"]'}]},
    renderHTML({HTMLAttributes}){return ['div',TT.mergeAttributes(HTMLAttributes,{'data-type':'pagina-link'})]},
    addNodeView(){return ({node})=>{
      const dom=document.createElement('div');dom.className='nt-plink';dom.contentEditable='false';dom.setAttribute('role','button');dom.title='Clique para abrir; clique e segure para editar o título';
      let atual=node,hold=null,editando=false;
      const pinta=()=>{if(editando)return;dom.dataset.pagina=atual.attrs.pagina||'';ntPlinkTexto(dom)};pinta();
      const abre=(e,aba)=>{e.preventDefault();const p=pgAchar(atual.attrs.pagina);if(!p){toast('Esta página foi excluída.');return}if(aba)ntAbaAbre(p.id);else{if(NP)ntPeekDesmonta(true);ntPainelAbre(p.id)}};   // 1.79.1: clique abre como página normal (com Voltar/Avançar); Ctrl/Cmd/Shift/meio abrem em aba
      const iniciarEdicao=()=>{
        if(editando)return;
        const p=pgAchar(atual.attrs.pagina);if(!p)return;
        editando=true;dom.classList.add('editando');
        const inp=document.createElement('input');inp.type='text';inp.className='nt-plink-ed';inp.value=p.titulo||'';inp.maxLength=200;inp.setAttribute('aria-label','Editar título da página');
        const finalizar=salvar=>{
          if(!editando)return;
          editando=false;dom.classList.remove('editando');
          if(salvar){
            const novo=inp.value;
            pgMuda(l=>{const x=l.find(u=>u.id===atual.attrs.pagina);if(x&&x.titulo!==novo){x.titulo=novo;x.atualizado=ntAgora()}});
          }
          pinta();
        };
        inp.addEventListener('pointerdown',e=>e.stopPropagation());
        inp.addEventListener('mousedown',e=>e.stopPropagation());
        inp.addEventListener('pointerup',e=>e.stopPropagation());
        inp.addEventListener('mouseup',e=>e.stopPropagation());
        inp.addEventListener('click',e=>e.stopPropagation());
        inp.addEventListener('keydown',e=>{
          e.stopPropagation();
          if(e.key==='Enter'){e.preventDefault();finalizar(true)}
          else if(e.key==='Escape'){e.preventDefault();finalizar(false)}
        });
        inp.addEventListener('blur',()=>finalizar(true));
        dom.replaceChildren(inp);
        inp.focus();inp.setSelectionRange(inp.value.length,inp.value.length);
      };
      dom.addEventListener('mousedown',e=>{if(e.button===0&&!e.ctrlKey&&!e.metaKey&&!e.shiftKey)e.stopPropagation()});
      dom.addEventListener('mouseup',e=>{if(editando)e.stopPropagation()});
      dom.addEventListener('pointerdown',e=>{
        if(editando||e.button!==0||e.ctrlKey||e.metaKey||e.shiftKey)return;
        if(hold?.timer)clearTimeout(hold.timer);
        hold={t:Date.now(),x:e.clientX,y:e.clientY,segurou:false,timer:0};
        hold.timer=setTimeout(()=>{if(!hold)return;hold.timer=0;hold.segurou=true;iniciarEdicao()},NT_PG_HOLD_MS);
      });
      dom.addEventListener('pointermove',e=>{
        if(!hold)return;
        if(Math.hypot(e.clientX-hold.x,e.clientY-hold.y)>NT_PG_MOVE_PX){
          if(hold.timer){clearTimeout(hold.timer);hold.timer=0}
          hold.segurou=true;
        }
      });
      dom.addEventListener('pointerup',()=>{if(hold?.timer){clearTimeout(hold.timer);hold.timer=0}});
      dom.addEventListener('pointercancel',()=>{if(hold?.timer)clearTimeout(hold.timer);hold=null});
      dom.addEventListener('click',e=>{
        if(editando)return;
        const h=hold;hold=null;if(h?.timer)clearTimeout(h.timer);
        if(h&&(h.segurou||Date.now()-h.t>=NT_PG_HOLD_MS)){e.preventDefault();return}
        abre(e,e.ctrlKey||e.metaKey||e.shiftKey);
      });
      dom.addEventListener('auxclick',e=>{if(e.button===1)abre(e,true)});
      return {dom,ignoreMutation:()=>true,update(n){if(n.type!==atual.type)return false;atual=n;if(!editando)pinta();return true}};
    }},
  });
}
// A interface só envia páginas alteradas ou patches de metadados. O módulo hidrata quando necessário.
function pgGrava(l,pastas){
  const antes=ntPaginas(),ids=new Set(l.map(p=>p.id));
  for(const p of l){const a=antes.find(x=>x.id===p.id);if(!ntIgual(p,a)){
    if(a&&'origem' in a&&!('origem' in p))p.origem=null;
    SyncNotas.salvarPagina(p);if(NT.pagina===p.id){NT.paginaDados={...NT.paginaDados,...p};if(p.origem===null)delete NT.paginaDados.origem}
    if(NP?.pagina===p.id&&NP.paginaDados){NP.paginaDados={...NP.paginaDados,...p};if(p.origem===null)delete NP.paginaDados.origem}
  }}
  for(const p of antes)if(!ids.has(p.id))SyncNotas.salvarPagina({id:p.id,excluida:true,atualizado:ntAgora()});
  if(pastas)ntPastasMuda(a=>a.splice(0,a.length,...pastas));
  ntLateralPinta();ntPaginaLinks();ntAplicaLargura();return true;
}
function pgMuda(fn){const l=JSON.parse(JSON.stringify(ntPaginas()));fn(l);return pgGrava(l)}
function ntPastasMuda(fn){
  if(!SM.d)return false;const l=JSON.parse(JSON.stringify(ntPastas()));fn(l);
  smMudar(d=>{d.notasPaginas={...d.notasPaginas,v:2,pastas:l}},'pastas');ntLateralPinta();return true;
}
function ntPastaForm(id,a){NT.pastaForm={id,a};ntLateralPinta();const i=document.querySelector('#nt_lat .nt-pt-titulo');i?.focus();i?.select()}
function ntPastaSalva(){
  const f=NT.pastaForm,titulo=document.querySelector('#nt_lat .nt-pt-titulo')?.value.trim();if(!f||!titulo)return;
  const agora=ntAgora();
  if(ntPastasMuda(l=>{if(f.id){const p=l.find(p=>p.id===f.id);if(p){p.titulo=titulo;p.atualizado=agora}}else{const novoId=ntNovoId().replace(/^b/,'f');l.push({id:novoId,titulo,ordem:Math.max(0,...l.map(p=>+p.ordem||0))+10,criado:agora,atualizado:agora});if(!(NT.pastasAbertas instanceof Set))ntPastasAbertasInit();NT.pastasAbertas.add(novoId)}}))NT.pastaForm=null;
  ntLateralPinta();
}
function ntPastaExclui(id){if(ntPastasMuda(l=>{const i=l.findIndex(p=>p.id===id);if(i>=0)l.splice(i,1)}))NT.pastaForm=null;ntLateralPinta()}
function ntPastaAlterna(id){if(!(NT.pastasAbertas instanceof Set))ntPastasAbertasInit();if(NT.pastasAbertas.has(id))NT.pastasAbertas.delete(id);else NT.pastasAbertas.add(id);ntLateralPinta()}
function ntPastasAbertasInit(){
  const norm=t=>String(t||'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').trim().toLowerCase();
  const l=ntPastas().find(p=>norm(p.titulo)==='laudos');
  // 2.10.1: no celular todas as pastas da lateral começam fechadas; 2.13.4: no computador o Atlas também começa fechado (Artur, 16/12/2026), só Laudos abre
  NT.pastasAbertas=matchMedia('(max-width:700px)').matches?new Set():new Set(l?[l.id]:[]);
  return NT.pastasAbertas;
}
// 2.13.4: o Atlas entra na ordem das pastas (posição guardada em notasPaginas.atlasOrdem; sem valor, fica no topo como antes)
const NT_AT_PT='atlas-vivo-pasta',ntAtlasOrdem=()=>{const o=Number(SM.d?.notasPaginas?.atlasOrdem);return Number.isFinite(o)?o:-1};
function ntPastaMove(id,ref,depois){
  let atlas=null;
  ntPastasMuda(l=>{const at={id:NT_AT_PT,ordem:ntAtlasOrdem()},todos=[...l,at],a=todos.find(p=>p.id===id);if(!a)return;const sec=todos.filter(p=>p.id!==id).sort(ntPgOrdem);let i=sec.findIndex(p=>p.id===ref);if(i<0)i=sec.length;else if(depois)i++;sec.splice(i,0,a);sec.forEach((p,n)=>{const o=(n+1)*10;if(p===at){atlas=o;return}if(p.ordem!==o){p.ordem=o;p.atualizado=ntAgora()}})});
  if(atlas!=null&&atlas!==ntAtlasOrdem()&&SM.d){smMudar(d=>{d.notasPaginas={...d.notasPaginas,atlasOrdem:atlas}},'pastas');ntLateralPinta()}
}
function ntPaginaPasta(id,pasta){
  if(pasta&&!ntPastas().some(p=>p.id===pasta))return false;
  return pgMuda(l=>{const p=l.find(p=>p.id===id);if(p){p.pasta=pasta;p.ordem=Math.max(0,...l.filter(x=>x.id!==id&&ntPastaDa(x)===pasta).map(x=>+x.ordem||0))+10;p.atualizado=ntAgora()}});
}
function ntPaginaMoverMenu(id){
  const p=pgAchar(id);if(!p)return;
  const ov=ntModal('nt-mover','<h3>Mover para…</h3><select aria-label="Pasta de destino"><option value="">Fora de pasta</option></select><button type="button" class="b">Mover</button>');
  const sel=ov.querySelector('select');for(const f of [...ntPastas()].sort(ntPgOrdem)){const o=document.createElement('option');o.value=f.id;o.textContent=f.titulo;sel.appendChild(o)}sel.value=ntPastaDa(p);
  ov.querySelector('button').onclick=()=>{if(ntPaginaPasta(id,sel.value))ntModalFecha(ov)};sel.focus();
}
const ntAgora=()=>new Date().toISOString();
function ntPaginaCria(opts={}){
  const {titulo='',oculta=false,pasta='',origem=null}=opts||{};
  const agora=ntAgora(),id=ntNovoId().replace(/^b/,'p'),bid=ntNovoId(),ordem=Math.max(0,...ntPaginas().map(p=>Number(p.ordem)||0))+10;
  const nova={id,titulo,fixada:false,pasta:pasta||'',ordem,criado:agora,atualizado:agora,doc:{v:1,blocos:[{id:bid,atualizado:agora,conteudo:{type:'paragraph',attrs:{id:bid}}}]}};
  if(oculta)nova.oculta=true;
  if(origem&&typeof origem==='object')nova.origem=origem;
  if(!pgMuda(l=>l.push(nova)))return null;
  return id;
}
function ntSubpaginaOpts(c,titulo=''){
  const pai=c?.paginaDados||pgAcharMeta(c?.pagina);
  const pasta=pai?ntPastaDa(pai):'';
  return {titulo,oculta:true,pasta,origem:c?.pagina?{mae:c.pagina}:null};
}
function ntInsereLinkPagina(c,selPos,pid,titulo){
  if(!c?.ed)return;
  const st=c.ed.state,doc=st.doc,pos=Math.min(Math.max(0,selPos),doc.content.size),$p=doc.resolve(pos);
  const noPg=st.schema.nodes.paginaLink;
  const emParVazio=noPg&&$p.parent.type.name==='paragraph'&&$p.parent.content.size===0&&$p.depth>=1;
  const pai=emParVazio?$p.node($p.depth-1):null,idx=emParVazio?$p.index($p.depth-1):0;
  if(emParVazio&&pai.canReplaceWith(idx,idx+1,noPg)){
    const ini=$p.before(),fim=ini+$p.parent.nodeSize,indent=$p.parent.attrs?.indent||null;
    const tr=st.tr.replaceWith(ini,fim,noPg.create({pagina:pid,...(indent?{indent}:{})}));
    c.ed.view.dispatch(tr.scrollIntoView());
    return;
  }
  c.ed.chain().focus().setTextSelection(pos).insertContent({type:'text',text:titulo||'Sem título',marks:[{type:'link',attrs:{href:'./?pagina='+pid}}]}).unsetMark('link').run();
}
function ntPaginaNova(){const id=ntPaginaCria();if(id){NT.focoTitulo=true;ntPainelAbre(id)}return id}   // botão "+ Nova página"
function ntPaginaNovaDoSlash(c){
  if(!c?.ed)return;
  const selPos=c.ed.state.selection.from;
  const id=ntPaginaCria(ntSubpaginaOpts(c,''));
  if(!id)return;
  ntInsereLinkPagina(c,selPos,id,'Sem título');
  ntSalvaDoc(c);
  NT.focoTitulo=true;
  if(c===NP)ntPeekAbre(id,[...NP.pilha,NP.pagina]);else ntPainelAbre(id);
}
function ntPaginaDoSlash(c){
  if(document.querySelector('.nt-qs')||!c?.ed)return;
  const selPos=c.ed.state.selection.from;
  const ov=ntModal('nt-frases nt-qs',`<div class="nt-modal-t"><b>Inserir atalho de página</b><button type="button" class="nt-x" aria-label="Fechar">${NT_SVG.x}</button></div><input type="text" class="nt-fr-q" placeholder="Buscar página ou digitar nome de nova…" aria-label="Buscar página" autocomplete="off"><div class="nt-fr-l" role="listbox"></div>`);
  const q=ov.querySelector('.nt-fr-q'),l=ov.querySelector('.nt-fr-l');let sel=0,it=[];
  const pastas=new Map(ntPastas().map(f=>[f.id,f.titulo]));
  const todas=()=>[...ntPaginas()].filter(p=>p.id!==c.pagina).sort((a,b)=>Number(!!b.fixada)-Number(!!a.fixada)||ntPgOrdem(a,b)).map(p=>({...p,pastaNome:pastas.get(ntPastaDa(p))||''}));
  const pinta=()=>{
    const raw=q.value.trim(),n=ntSemAcento(raw);
    const achadas=todas().filter(p=>!n||ntSemAcento((p.titulo||'Sem título')+' '+p.pastaNome).includes(n));
    it=achadas.map(p=>({tipo:'pg',p}));
    if(raw&&!achadas.some(p=>ntSemAcento(p.titulo||'')===n))it.push({tipo:'cria',titulo:raw});
    sel=Math.min(sel,Math.max(0,it.length-1));
    l.innerHTML=it.length?it.map((x,i)=>{
      if(x.tipo==='cria')return `<button type="button" role="option" class="nt-fr-it${i===sel?' sel':''}" data-i="${i}"><b>＋ Criar página "${esc(x.titulo)}"</b><small>Cria subpágina dentro desta página</small></button>`;
      const p=x.p,ehAtlas=p.pastaNome.trim().toLowerCase()==='atlas';
      const ocLbl=p.oculta?(ehAtlas?'Atlas':'↳ '+(pgAcharMeta(p.origem?.mae)?.titulo||'Subpágina')):'';
      const sub=[p.pastaNome?`${NT_SVG.folder} ${esc(p.pastaNome)}`:'',p.fixada?`${NT_SVG.pin} Fixada`:'',ocLbl?esc(ocLbl):''].filter(Boolean).join(' · ');
      return `<button type="button" role="option" class="nt-fr-it${i===sel?' sel':''}" data-i="${i}"><b>${esc(p.titulo||'Sem título')}</b>${sub?`<small>${sub}</small>`:''}</button>`;
    }).join(''):'<p class="mut">Nenhuma página encontrada.</p>';
  };
  const insere=x=>{
    ntModalFecha(ov);
    let pid,titulo;
    if(x.tipo==='cria'){
      pid=ntPaginaCria(ntSubpaginaOpts(c,x.titulo));
      if(!pid)return;
      titulo=x.titulo;
    }else{
      pid=x.p.id;
      titulo=x.p.titulo||'Sem título';
    }
    if(!c.ed)return;
    ntInsereLinkPagina(c,selPos,pid,titulo);
    ntSalvaDoc(c);
  };
  q.addEventListener('input',()=>{sel=0;pinta()});
  q.addEventListener('keydown',e=>{
    if(e.key==='ArrowDown'||e.key==='ArrowUp'){e.preventDefault();if(it.length){sel=(sel+(e.key==='ArrowDown'?1:-1)+it.length)%it.length;pinta();l.querySelector('.sel')?.scrollIntoView({block:'nearest'})}}
    else if(e.key==='Enter'&&it[sel]){e.preventDefault();insere(it[sel])}
  });
  l.addEventListener('click',e=>{const b=e.target.closest('[data-i]');if(b&&it[+b.dataset.i])insere(it[+b.dataset.i])});
  ov.querySelector('.nt-x').onclick=()=>{ntModalFecha(ov);c.ed?.commands.focus(selPos)};
  pinta();q.focus();
}
function ntPaginaFixa(id){
  const p=pgAchar(id);if(!p)return;
  pgMuda(l=>{const x=l.find(y=>y.id===id),fixa=!x.fixada;x.fixada=fixa;x.atualizado=ntAgora();   // vai para o fim da seção de destino
    x.ordem=Math.max(0,...l.filter(y=>y.id!==id&&!!y.fixada===fixa).map(y=>Number(y.ordem)||0))+10});
  ntLateralPinta();
}
function ntPaginaExclui(id){
  if(NP?.pagina===id)ntPeekFecha();
  if(NT.pagina===id){ntAntes();NT.ed?.destroy();NT.ed=null;NT.pagina=null;NT.paginaDados=null}
  pgMuda(l=>{const i=l.findIndex(y=>y.id===id);if(i>=0)l.splice(i,1)});if(!NT.pagina){const p=ntPaginas()[0];if(p)ntPainelAbre(p.id);else render()}toast('Página excluída.');
}
// Reordena dentro da seção (fixadas / páginas): `id` passa para antes (ou depois) de `ref`; só quem mudou de ordem é regravado.
function ntPaginaMove(id,ref,depois,pasta){
  pgMuda(l=>{
    const a=l.find(p=>p.id===id);if(!a)return;
    const alvo=ref&&l.find(p=>p.id===ref);
    if(pasta!==undefined||alvo&&!a.fixada){const dest=pasta??ntPastaDa(alvo);if(a.pasta!==dest){a.pasta=dest;a.atualizado=ntAgora()}}
    const sec=l.filter(p=>!!p.fixada===!!a.fixada&&(a.fixada||ntPastaDa(p)===ntPastaDa(a))&&p.id!==id).sort(ntPgOrdem);
    let i=ref?sec.findIndex(p=>p.id===ref):sec.length;if(i<0)i=sec.length;else if(depois)i++;
    sec.splice(i,0,a);const agora=ntAgora();
    sec.forEach((p,n)=>{const o=(n+1)*10;if(p.ordem!==o){p.ordem=o;p.atualizado=agora}});
  });
}
// 1.50.4: "Preliminares" é uma página ESPECIAL da barra lateral (pasta Laudos, abaixo de Notas USG): só leitura, dados do repo privado
// laudos-tutu-dados em tempo de execução (build/preliminares.js). Não existe em SyncNotas: sem editor, sem menu, sem exclusão, sem sincronização.
const NT_PREL='preliminares';
const NT_LAUDOS='banco-laudos';
const NT_NLAUDOS='notas-laudos';   // 2.5.0: glossário das alterações; na tela é NT.laudos + NT.nl (mesmas travas do Banco de Laudos)
const NT_ATLAS='atlas-vivo';
const NT_ATLAS_AREAS=['Tórax','Neuro e Cabeça & Pescoço','Abdome','Mama','MSK','Geral'];
function ntAtlasOrdemAreas(){
  let ord=SM.d?.notasAtlas?.ordemAreas;
  if(!Array.isArray(ord)||!ord.length){
    try{ord=JSON.parse(localStorage.getItem('bcbr_notas_atlas_v1')||'null')?.ordemAreas}catch(e){ord=null}
  }
  const validas=Array.isArray(ord)?ord.filter(a=>NT_ATLAS_AREAS.includes(a)):[];
  for(const a of NT_ATLAS_AREAS)if(!validas.includes(a))validas.push(a);
  return validas;
}
function ntAtlasNomeArea(ar){
  const n=SM.d?.notasAtlas?.nomesAreas?.[ar];
  return (typeof n==='string'&&n.trim())?n.trim():ar;
}
function ntAtlasEditorDesmonta(key){
  if(!NT._atlasEds)NT._atlasEds=new Map();
  const fechaUm=k=>{
    const c=NT._atlasEds.get(k);if(!c)return;
    NT._atlasEds.delete(k);
    clearTimeout(c.timer);c.timer=0;clearTimeout(c._barraT);clearTimeout(c._tabT);
    if(c.idleId&&typeof cancelIdleCallback==='function')cancelIdleCallback(c.idleId);
    try{if(c.ed&&c.sujo&&c._salvaBloco)c._salvaBloco()}catch(e){}
    try{c.ed?.destroy()}catch(e){}
    if(NT._atlasEdAtivo===c){NT._atlasEdAtivo=null;const sl=document.getElementById('nt_barra');if(sl&&c.barra&&sl.contains(c.barra))sl.replaceChildren()}
    c.ed=null;c.barra?.remove();c.el?.remove();
  };
  if(key){fechaUm(key);return}
  NT._atlasEdGen=(NT._atlasEdGen||0)+1;
  for(const k of [...NT._atlasEds.keys()])fechaUm(k);
  NT._atlasEdAtivo=null;
  const sl=document.getElementById('nt_barra');if(sl&&NT.atlas)sl.replaceChildren();
}
function ntAtlasDesmonta(){
  const tinhaSujo=!!(NT._atlasEds&&[...NT._atlasEds.values()].some(c=>c?.ed&&c.sujo));
  ntAtlasEditorDesmonta();
  if(tinhaSujo)SyncNotas.enviar?.().catch?.(()=>{});
  NT._atlasPgCache?.clear();NT._atlasRaiz=null;try{NT._atlasMod?.desmontarAtlasVivo?.()}catch(e){}
}
async function ntAtlasMonta(){
  const raiz=document.getElementById('nt_raiz');if(!raiz||!NT.atlas||NT._atlasRaiz===raiz)return;
  ntAtlasEditorDesmonta();
  NT._atlasRaiz=raiz;
  if(!NT._atlasEds)NT._atlasEds=new Map();
  if(!NT._atlasPgCache)NT._atlasPgCache=new Map();
  try{
    if(!SyncNotas.estado?.().indiceConhecido||!ntPaginasMeta().length){
      await SyncNotas.listarPaginasCache?.();
      if(!ntPaginasMeta().length)await SyncNotas.listarPaginas();
      if(!NT.atlas||!raiz.isConnected)return;
    }
    const mod=NT._atlasMod||(NT._atlasMod=await import('./atlas/atlas-app.js?v='+encodeURIComponent(window.BCBR_VERSAO||'1')));
    if(!NT.atlas||!raiz.isConnected)return;
    await mod.montarAtlasVivo(raiz,{
      listarPaginas:()=>ntPaginasMeta(),
      listarPastas:()=>ntPastas(),
      abrirPagina:async id=>{let p=null;try{p=await SyncNotas.abrirPagina(id)}catch(e){p=await SyncNotas.abrirPaginaCache?.(id)}if(p)NT._atlasPgCache.set(id,p);return p},
      abrirNoPeek:(id)=>ntPeekAbre(id),
      abrirPaginaInteira:(id)=>ntPainelAbre(id),
      lerConfig:()=>SM.d?.notasAtlas||null,
      salvarConfig:cfg=>{if(SM.d)smMudar(d=>{d.notasAtlas=cfg},'notasAtlas')},
      atualizarLateral:()=>ntLateralPinta(),
      areaFoco:()=>NT.atlasArea||'',
      abrirZoom:(u,lista,idx)=>{if(typeof zoom==='function')zoom(u,lista,idx)},
      toast:t=>{if(typeof toast==='function')toast(t)},
      desmontarEditorBloco:(key)=>ntAtlasEditorDesmonta(key),
      contarBuscaEditor:(key,q)=>{const m=NT._atlasEds?.get(key);if(!m?.ed)return null;return ntAchaTexto(m.ed.state.doc,q).length},
      aplicarBuscaEditor:(key,q,sel,mostrar)=>{const m=NT._atlasEds?.get(key);if(!m?.ed)return false;ntBuscaSet(m,q,sel);if(mostrar&&sel>=0)ntBuscaMostra(m);return true},
      limparBuscaEditores:()=>{if(!NT._atlasEds)return;for(const m of NT._atlasEds.values()){if(!m?.ed)continue;try{ntBuscaLimpaToggles(m);ntBuscaSet(m,'',0)}catch(e){}}},
      salvarTituloBloco:async(aulaId,blocoId,novoTexto)=>{
        const txt=String(novoTexto||'').trim();if(!txt)return false;
        let pg=await SyncNotas.abrirPaginaCache?.(aulaId)||NT._atlasPgCache?.get(aulaId);
        if(!pg){await SyncNotas.listarPaginas();pg=await SyncNotas.abrirPagina(aulaId)}
        if(!pg)return false;
        const idx=(pg.doc?.blocos||[]).findIndex(b=>b.id===blocoId);if(idx<0)return false;
        const agora=ntAgora(),blocos=[...(pg.doc?.blocos||[])],b0=blocos[idx],det=b0.conteudo;
        if(!det||det.type!=='details'||!Array.isArray(det.content))return false;
        const sumOrig=Array.isArray(det.content[0]?.content)?det.content[0].content.filter(n=>n&&n.type==='text'):[];
        const marksOrig=sumOrig.length&&Array.isArray(sumOrig[0].marks)&&sumOrig[0].marks.length&&sumOrig.every(n=>ntIgual(n.marks||[],sumOrig[0].marks))?sumOrig[0].marks:null;
        const noTxt={type:'text',text:txt,...(marksOrig?{marks:marksOrig}:{})};
        blocos[idx]={...b0,atualizado:agora,conteudo:{...det,content:[{type:'detailsSummary',content:[noTxt]},det.content[1]]}};
        const pgAtual={...pg,doc:{v:1,blocos},atualizado:agora};
        NT._atlasPgCache?.set(aulaId,pgAtual);
        SyncNotas.salvarPagina(pgAtual);
        ntMemGuarda(aulaId,pgAtual);
        NT._atlasMod?.sincronizarAulaLocal?.(aulaId,pgAtual);
        return true;
      },
      montarEditorBloco:async(hostEl,aulaId,blocoId)=>{
        if(!hostEl||!hostEl.isConnected)return;
        const key=aulaId+'::'+blocoId;
        if(hostEl.dataset.atlMontado==='1'&&NT._atlasEds?.get(key)?.ed&&hostEl.contains(NT._atlasEds.get(key).el))return;
        ntAtlasEditorDesmonta(key);
        let pg=await SyncNotas.abrirPaginaCache?.(aulaId)||NT._atlasPgCache?.get(aulaId);
        if(!pg){await SyncNotas.listarPaginas();pg=await SyncNotas.abrirPagina(aulaId)}
        if(!NT.atlas||!hostEl.isConnected||hostEl.dataset.atlMontado!=='1')return;
        if(!pg)return;
        NT._atlasPgCache?.set(aulaId,pg);
        const idx=(pg.doc?.blocos||[]).findIndex(b=>b.id===blocoId);
        if(idx<0)return;
        const blk=pg.doc.blocos[idx];
        const corpoOrig=blk?.conteudo?.content?.[1]?.content;
        if(!Array.isArray(corpoOrig))return;
        const mini=Object.assign(ntCtx(),{pagina:aulaId,paginaDados:pg});
        const salvaBloco=()=>{
          if(!mini.ed)return;
          clearTimeout(mini.timer);mini.timer=0;mini.sujo=false;
          const base=NT._atlasPgCache?.get(aulaId)||mini.paginaDados;
          if(!base)return;
          const novoCorpo=ntLazyJson(mini)?.content||[];
          if(!novoCorpo.length)return;
          const agora=ntAgora();
          const blocos=[...(base.doc?.blocos||[])];
          const bIdx=blocos.findIndex(b=>b.id===blocoId);if(bIdx<0)return;
          const b0=blocos[bIdx],det=b0.conteudo;
          blocos[bIdx]={...b0,atualizado:agora,conteudo:{...det,content:[det.content[0],{type:'detailsContent',content:novoCorpo}]}};
          const pgAtual={...base,doc:{v:1,blocos},atualizado:agora};
          mini.paginaDados=pgAtual;
          NT._atlasPgCache?.set(aulaId,pgAtual);
          SyncNotas.salvarPagina(pgAtual);
          ntMemGuarda(aulaId,pgAtual);
          NT._atlasMod?.sincronizarAulaLocal?.(aulaId,pgAtual);
        };
        mini._salvaBloco=salvaBloco;
        NT._atlasEds.set(key,mini);
        ntEditor(mini,corpoOrig.map((n,i)=>({id:blocoId+'_e'+i,atualizado:blk.atualizado,conteudo:n})),salvaBloco);
        if(!hostEl.isConnected||hostEl.dataset.atlMontado!=='1'){ntAtlasEditorDesmonta(key);return}
        ntBarra(mini);ntBarraPinta(mini);
        const ativaBarra=()=>{
          if(!NT.atlas||!mini.barra)return;
          if(NT._atlasEdAtivo&&NT._atlasEdAtivo!==mini){
            const pAnt=NT._atlasEdAtivo.barra?.querySelector('.nt-paleta');if(pAnt)pAnt.hidden=true;
          }
          const sl=document.getElementById('nt_barra');
          if(sl&&sl.firstElementChild!==mini.barra)sl.replaceChildren(mini.barra);
          NT._atlasEdAtivo=mini;
          ntBarraPinta(mini);
        };
        mini.ed.on('focus',ativaBarra);
        mini.ed.on('blur',()=>{if(mini.sujo)salvaBloco()});
        mini.el.addEventListener('pointerdown',ativaBarra);
        hostEl.replaceChildren(mini.el);
        const sl=document.getElementById('nt_barra');
        if(sl&&!sl.firstElementChild)ativaBarra();
      },
    });
    (async()=>{try{await SyncNotas.listarPaginas();if(NT.atlas&&NT._atlasMod?.atualizarAtlasVivo)NT._atlasMod.atualizarAtlasVivo()}catch(e){}})();
  }catch(e){
    if(raiz.isConnected)raiz.innerHTML=`<div class="card"><p class="mut">Erro ao carregar Atlas: ${esc(e.message)}</p></div>`;
  }
}
function ntEmpilhaAntesEspecial(urlId){
  const sai=NT.pagina&&NT.ed&&!NT.prel&&!NT.laudos&&!NT.atlas?ntNavSnap():null;
  if(NT.pagina&&NT.paginaDados&&NT.ed)ntMemGuarda(NT.pagina,NT.paginaDados);
  if(sai){
    NTN.pilha.push(sai);NTN.fut.length=0;NTN.seq++;
    if(typeof history!=='undefined')try{if(history.state?.ntPeek||history.state?.ntLat){NT.latHist=false;history.replaceState({ntSeq:NTN.seq},'',ntAbaUrl(urlId))}else history.pushState({ntSeq:NTN.seq},'',ntAbaUrl(urlId))}catch(e){}
    return true;
  }
  if(typeof history!=='undefined')try{if(history.state?.ntLat)NT.latHist=false;history.replaceState({ntSeq:NTN.seq},'',ntAbaUrl(urlId))}catch(e){}
  return false;
}
function ntAtlasAbre(area=''){
  if(!SM.d)return;
  const alvoArea=String(area||'');
  if(NT.atlas&&NT._atlasMod?.definirAreaFoco&&document.getElementById('nt_raiz')?.isConnected){
    NT.atlasArea=alvoArea;
    document.title=NT.atlasArea?`${NT.atlasArea} — Atlas`:'Atlas';
    NT._atlasMod.definirAreaFoco(NT.atlasArea);
    document.querySelectorAll('#nt_lat .nt-pg-it[data-pg^="atlas-vivo"]').forEach(el=>{
      const ar=el.dataset.atlasArea||'';
      el.classList.toggle('on',NT.atlas&&ar===NT.atlasArea);
    });
    return;
  }
  ntAntes();ntEmpilhaAntesEspecial(NT_ATLAS);ntLaudosDesmonta();NT.selMultiMode=false;document.getElementById('nt_bsel_bar')?.remove();NT.visita=(NT.visita||0)+1;
  NT._progId=(NT._progId||0)+1;NT._progResto=null;NT._progFlush=null;
  NT.ed?.destroy();NT.ed=null;NT.el=null;NT.barra=null;NT.shown=null;NT.pagina=null;NT.paginaDados=null;NT.erro='';NT.carregando=false;NT.sujo=false;NT.latMov=false;NT.prel=false;NT.laudos=false;NT.atlas=true;NT.atlasArea=alvoArea;
  document.title=NT.atlasArea?`${NT.atlasArea} — Atlas`:'Atlas';
  try{localStorage.setItem('bcbr_ultima_pagina',NT_ATLAS)}catch(e){}
  if(typeof go==='function'&&tela!=='notas')go('notas');else if(typeof render==='function')render();
}
function ntAtlasClique(e,area=''){if(e.ctrlKey||e.metaKey||e.shiftKey||e.button){ntAntes();return true}ntLateralFechaMovel();ntLateralFechaHover();ntAtlasAbre(area);return false}
function ntLaudosDesmonta(){NT._laudosRaiz=null;try{NT._laudosMod?.desmontarBancoLaudos?.()}catch(e){}try{NT._nlMod?.desmontarNotasLaudos?.()}catch(e){}}
async function ntLaudosMonta(){
  const raiz=document.getElementById('nt_raiz');if(!raiz||!NT.laudos||NT._laudosRaiz===raiz)return;
  NT._laudosRaiz=raiz;
  try{
    if(NT.nl){
      const m=NT._nlMod||(NT._nlMod=await import('./laudos/notas-laudos.js?v='+encodeURIComponent(window.BCBR_VERSAO||'1')));
      if(NT.laudos&&NT.nl&&raiz.isConnected)await m.montarNotasLaudos(raiz,{abrirBanco:()=>ntLaudosAbre()});
      return;
    }
    const mod=NT._laudosMod||(NT._laudosMod=await import('./laudos/laudos-app.js?v='+encodeURIComponent(window.BCBR_VERSAO||'1')));
    if(!NT.laudos||NT.nl||!raiz.isConnected)return;
    await mod.montarBancoLaudos(raiz,{
      listarPaginasNotas:()=>ntPaginasMeta().map(p=>({id:p.id,titulo:p.titulo||'Sem título'})),
      criarFlashcard:({f,v,tg})=>{
        const c={id:'c'+Date.now().toString(36),f,v,tg:tg||'Banco de Laudos',u:Date.now()};
        cards.push(c);persist('c:'+hk(c.id,32));
        if(typeof toast==='function')toast('Flashcard criado!');
      },
      enviarParaNota:async(paginaId,{tituloToggle,linhas})=>{
        const p=await SyncNotas.abrirPagina(paginaId);
        if(!p)throw new Error('Página não encontrada');
        const agora=ntAgora(),id=ntNovoId();
        const cont=ntParse(Array.isArray(linhas)?linhas:String(linhas||'').split(/\r?\n/));
        const bloco={id,atualizado:agora,conteudo:{type:'details',attrs:{id},content:[
          {type:'detailsSummary',...(String(tituloToggle||'').trim()?{content:ntTxt(String(tituloToggle).trim())}:{})},
          {type:'detailsContent',content:cont.length?cont:[ntPar('')]}]}};
        const blocos=[...(p.doc?.blocos||[]),bloco];
        await SyncNotas.salvarPagina({...p,doc:{v:1,blocos},atualizado:agora});
        if(typeof toast==='function')toast('Laudo enviado para a nota!');
      },
      toast:t=>{if(typeof toast==='function')toast(t)},
    });
  }catch(e){
    if(raiz.isConnected)raiz.innerHTML=`<div class="card"><p class="mut">Erro ao carregar ${NT.nl?'Notas Laudos':'Banco de Laudos'}: ${esc(e.message)}</p></div>`;
  }
}
function ntLaudosAbre(nl=false){
  if(!SM.d)return;ntAntes();ntEmpilhaAntesEspecial(nl?NT_NLAUDOS:NT_LAUDOS);ntLaudosDesmonta();ntAtlasDesmonta();NT.visita=(NT.visita||0)+1;
  NT._progId=(NT._progId||0)+1;NT._progResto=null;NT._progFlush=null;
  NT.ed?.destroy();NT.ed=null;NT.el=null;NT.barra=null;NT.shown=null;NT.pagina=null;NT.paginaDados=null;NT.erro='';NT.carregando=false;NT.sujo=false;NT.latMov=false;NT.prel=false;NT.atlas=false;NT.laudos=true;NT.nl=nl===true;NT.selMultiMode=false;document.getElementById('nt_bsel_bar')?.remove();
  document.title=NT.nl?'Notas Laudos':'Banco de Laudos';
  try{localStorage.setItem('bcbr_ultima_pagina',NT.nl?NT_NLAUDOS:NT_LAUDOS)}catch(e){}
  if(typeof go==='function'&&tela!=='notas')go('notas');else if(typeof render==='function')render();
}
function ntLaudosClique(e,nl=false){if(e.ctrlKey||e.metaKey||e.shiftKey||e.button){ntAntes();return true}ntLateralFechaMovel();ntLateralFechaHover();ntLaudosAbre(nl);return false}
function ntPrelAbre(){
  if(!SM.d)return;ntAntes();ntEmpilhaAntesEspecial(NT_PREL);ntLaudosDesmonta();ntAtlasDesmonta();NT.visita=(NT.visita||0)+1;
  NT._progId=(NT._progId||0)+1;NT._progResto=null;NT._progFlush=null;
  NT.ed?.destroy();NT.ed=null;NT.el=null;NT.barra=null;NT.shown=null;NT.pagina=null;NT.paginaDados=null;NT.erro='';NT.carregando=false;NT.sujo=false;NT.latMov=false;NT.laudos=false;NT.atlas=false;NT.prel=true;NT.selMultiMode=false;document.getElementById('nt_bsel_bar')?.remove();
  document.title='Preliminares';
  try{localStorage.setItem('bcbr_ultima_pagina',NT_PREL)}catch(e){}
  if(typeof go==='function'&&tela!=='notas')go('notas');else if(typeof render==='function')render();
}
function ntPrelClique(e){if(e.ctrlKey||e.metaKey||e.shiftKey||e.button){ntAntes();return true}ntLateralFechaMovel();ntLateralFechaHover();ntPrelAbre();return false}
// ===== 1.77: painel flutuante (peek) — a página do link abre sobre a atual, que não é tocada (rolagem, toggles, editor) =====
let ntPeekVoltou=false;
function ntPeekMsg(c,t){if(c.msgEl)c.msgEl.textContent=t}
async function ntPeekAbre(id,pilha=[]){
  if(!SM.d||!id)return;
  if(id===NT_PREL||id===NT_LAUDOS||id===NT_NLAUDOS||id===NT_ATLAS){ntPeekFecha();ntPainelAbre(id);return}
  if(id===NT.pagina){toast('Esta página já está aberta atrás do painel.');return}
  if(!window.TT)return;
  const tinha=!!NP,hist=tinha?NP.hist:false;ntPeekDesmonta(true);
  const c=Object.assign(ntCtx(),{pagina:id,paginaDados:null,pilha,carregando:true,erro:'',hist});NP=c;
  if(!tinha&&typeof history!=='undefined'){try{history.pushState({ntPeek:true},'',location.href);c.hist=true}catch(e){}}
  const ov=document.createElement('div');ov.className='nt-pan';ov.id='nt_pan';ov.setAttribute('role','dialog');ov.setAttribute('aria-modal','true');ov.setAttribute('aria-label','Página');
  ov.innerHTML=`<div class="nt-pan-c"><div class="nt-pan-topo"><button type="button" class="nt-pan-b" data-a="volta" title="Voltar à página anterior do painel" aria-label="Voltar"${pilha.length?'':' hidden'}>←</button><div class="nt-pan-barra"></div><button type="button" class="nt-pan-b" data-a="aba" title="Abrir em página inteira" aria-label="Abrir em página inteira">${NT_SVG.ext}</button><button type="button" class="nt-pan-b" data-a="x" title="Fechar (Esc)" aria-label="Fechar">${NT_SVG.x}</button></div><div class="nt-pan-corpo"><input class="nt-pan-titulo" aria-label="Título da página" placeholder="Sem título" maxlength="200"><p class="mut nt-pan-msg"></p><div class="nt-pan-ed"></div></div></div>`;
  c.ov=ov;c.corpo=ov.querySelector('.nt-pan-corpo');c.tituloEl=ov.querySelector('.nt-pan-titulo');c.edEl=ov.querySelector('.nt-pan-ed');c.msgEl=ov.querySelector('.nt-pan-msg');c.slot=ov.querySelector('.nt-pan-barra');
  c.tituloEl.addEventListener('input',()=>{clearTimeout(c.tTimer);c.tTimer=setTimeout(()=>ntPeekTitulo(c),600)});
  c.tituloEl.addEventListener('keydown',e=>{if(e.key==='Enter'){e.preventDefault();c.ed?.commands.focus()}});
  ov.addEventListener('pointerdown',e=>{c.fora=e.target===ov});
  ov.addEventListener('click',e=>{const b=e.target.closest('[data-a]');
    if(b){const a=b.dataset.a;if(a==='x')ntPeekFecha();else if(a==='aba'){const pid=c.pagina;NT.atlas=false;ntAtlasDesmonta();ntPeekDesmonta(true);ntPainelAbre(pid)}else if(a==='volta'){const ant=c.pilha.at(-1);if(ant)ntPeekAbre(ant,c.pilha.slice(0,-1))}return}
    if(e.target===ov&&c.fora)ntPeekFecha()});
  document.body.appendChild(ov);
  ntPeekMsg(c,'Carregando página…');
  try{
    let p=await SyncNotas.abrirPaginaCache?.(id);
    if(!p){await smCarga;await SyncNotas.listarPaginas();p=await SyncNotas.abrirPagina(id)}
    if(NP!==c)return;
    c.paginaDados=p;c.carregando=false;ntPeekPinta(c);
    (async()=>{try{await SyncNotas.listarPaginas();await ntPeekSincroniza()}catch(e){}})();
  }catch(e){if(NP!==c)return;c.carregando=false;c.erro=e.message;ntPeekPinta(c)}
}
function ntPeekPinta(c){
  if(NP!==c)return;
  if(c.erro){ntPeekMsg(c,c.erro);return}
  const v=ntValidos(c.paginaDados?.doc?.blocos);
  if(v.corrompido||v.ruins.length){ntPeekMsg(c,'Não foi possível abrir este documento. A versão salva foi preservada.');return}
  c.tituloEl.value=c.paginaDados.titulo||'';ntPeekMsg(c,'');
  const prog=v.bons.length>NT_PROG_LIM,ini=prog?v.bons.slice(0,NT_PROG_LOTE):v.bons;
  ntLazyDecide(c,v.bons);c.shown=ini.slice();ntEditor(c,ini,()=>ntSalvaDoc(c));ntBarra(c);ntBarraPinta(c);
  if(prog)ntProgramaResto(c,v.bons.slice(NT_PROG_LOTE),ini.at(-1)?.id);
  c.edEl.replaceChildren(c.el);c.slot.replaceChildren(c.barra);ntPaginaLinks();ntPreCarrega(c);
}
function ntPeekTitulo(c){
  clearTimeout(c.tTimer);const el=c.tituloEl,p=c.paginaDados;if(!el||!p||p.titulo===el.value)return;
  p.titulo=el.value;p.atualizado=ntAgora();SyncNotas.salvarPagina(p);ntLateralPinta();
}
function ntPeekAntes(c){if(c.ed&&c.sujo)ntSalvaDoc(c);ntPeekTitulo(c)}
async function ntPeekSincroniza(){   // sync remoto com o painel aberto (mesma regra do ntSincroniza: nunca sobrepõe edição em curso)
  const c=NP;if(!c||c.carregando||!c.paginaDados)return;const id=c.pagina;
  try{
    const est=SyncNotas.estado();if(est.indiceConhecido&&!est.paginas.some(x=>x.id===id)){ntPeekFecha();toast('Página excluída.');return}
    const p=await SyncNotas.abrirPagina(id);if(NP!==c||c.sujo)return;
    c.paginaDados=p;if(c._progFlush)c._progFlush();
    if(c.ed&&!ntIgual(p.doc.blocos,c.shown)){const v=ntValidos(p.doc.blocos);if(v.ruins.length||v.corrompido)return;ntAplicaNoEditor(c,p.doc.blocos);c.shown=p.doc.blocos}
    if(c.tituloEl&&document.activeElement!==c.tituloEl)c.tituloEl.value=p.titulo||'';
  }catch(e){}
}
function ntPeekDesmonta(semHist){
  const c=NP;if(!c)return;
  ntPeekAntes(c);clearTimeout(c._barraT);clearTimeout(c.tTimer);c._progId=(c._progId||0)+1;
  if(c.buscaEl)try{ntBuscaFecha(c)}catch(e){}
  try{c.ed?.destroy()}catch(e){}
  c.ed=null;c.barra?.remove();c.ov?.remove();c.selMultiMode=false;document.getElementById('nt_bsel_bar')?.remove();NP=null;
  if(NT.atlas&&NT._atlasMod?.atualizarAtlasVivo)NT._atlasMod.atualizarAtlasVivo();
  if(!semHist&&c.hist&&typeof history!=='undefined'&&history.state?.ntPeek){ntPeekVoltou=true;history.back()}
}
function ntPeekFecha(){ntPeekDesmonta(false)}
window.addEventListener('popstate',()=>{if(ntPeekVoltou){ntPeekVoltou=false;return}if(NP&&NP.hist&&!history.state?.ntPeek)ntPeekDesmonta(true)});   // Voltar do celular fecha o painel
// Toda página usa o mesmo editor e a área principal.
function ntNavSnap(){
  let foco=null;try{const b=ntBlocoEm(NT.ed.state.doc,NT.ed.state.selection.from);foco=b?.node?.attrs?.id||null}catch(e){}
  return {pagina:NT.pagina,scroll:window.scrollY,foco};
}
const ntNavHist=(id,op)=>{if(op?.restaura||op?.semPilha)return;   // (voltar/avançar: a entrada do history já está certa)
  try{history.replaceState({ntSeq:NTN.seq},'',ntAbaUrl(id))}catch(e){}};
// após montar: restaura o lugar exato (rolagem + bloco em foco) ou vai ao bloco do link
function ntPosMonta(op,bloco){
  const r=op?.restaura;
  if(r){
    window.scrollTo(0,r.scroll||0);
    if(r.scroll){const p=NT.pagina;requestAnimationFrame(()=>{if(NT.pagina===p)window.scrollTo(0,r.scroll)})}
    if(r.foco&&NT.ed)try{const st=NT.ed.state;let pos=null;st.doc.forEach((n,o)=>{if(pos==null&&n.attrs?.id===r.foco)pos=o});if(pos!=null)NT.ed.view.dispatch(st.tr.setSelection(TT.pm.state.Selection.near(st.doc.resolve(pos+1))).setMeta('addToHistory',false))}catch(e){}
    return;
  }
  if(bloco)ntVaiBloco(NT,bloco);
}
async function ntNavPop(s){   // popstate do navegador (Voltar/Avançar, Alt+←/→, botão de voltar do celular)
  if(s===NTN.seq)return;
  const atual=NT.pagina&&NT.ed&&!NT.prel&&!NT.laudos&&!NT.atlas?ntNavSnap():null;let alvo=null;
  if(s<NTN.seq){if(atual)NTN.fut.push(atual);while(NTN.seq>s&&NTN.pilha.length){alvo=NTN.pilha.pop();NTN.seq--;if(NTN.seq>s&&NTN.pilha.length)NTN.fut.push(alvo)}}
  else{if(atual)NTN.pilha.push(atual);while(NTN.seq<s&&NTN.fut.length){alvo=NTN.fut.pop();NTN.seq++;if(NTN.seq<s&&NTN.fut.length)NTN.pilha.push(alvo)}}
  NTN.seq=s;
  if(alvo){if(NP)ntPeekDesmonta(true);await ntPainelAbre(alvo.pagina,'',{restaura:alvo})}
  else{const p=new URLSearchParams(location.search).get('pagina');if(p&&p!==NT.pagina){if(NP)ntPeekDesmonta(true);await ntPainelAbre(p,'',{semPilha:true})}}   // entrada de antes de recarregar: abre pela URL
}
function ntNavVai(d){const alvo=NTN.seq+d;ntNavPop(alvo);try{NTN.ign.push({s:alvo,t:Date.now()});history.go(d)}catch(e){NTN.ign.pop()}}
function ntVoltarClique(){if(NTN.pilha.length)ntNavVai(-1)}
function ntAvancarClique(){if(NTN.fut.length)ntNavVai(1)}
function ntVoltarPara(idx){const d=idx-NTN.pilha.length;if(d<0)ntNavVai(d)}
window.addEventListener('popstate',()=>{
  const s=history.state?.ntSeq;if(typeof s!=='number')return;
  NTN.ign=NTN.ign.filter(x=>Date.now()-x.t<3000);const i=NTN.ign.findIndex(x=>x.s===s);if(i>=0){NTN.ign.splice(i,1);return}
  ntNavPop(s);
});
document.addEventListener('keydown',e=>{
  if(!e.altKey||e.ctrlKey||e.metaKey||e.shiftKey||(e.key!=='ArrowLeft'&&e.key!=='ArrowRight')||typeof tela==='undefined'||tela!=='notas'||document.getElementById('nt_pan'))return;
  const volta=e.key==='ArrowLeft';if(volta?!NTN.pilha.length:!NTN.fut.length)return;
  e.preventDefault();e.stopPropagation();volta?ntVoltarClique():ntAvancarClique();
},true);
async function ntPainelAbre(id,bloco,op={}){
  if(id===NT_PREL){ntPrelAbre();return}
  if(id===NT_LAUDOS){ntLaudosAbre();return}
  if(id===NT_NLAUDOS){ntLaudosAbre(true);return}
  if(id===NT_ATLAS){ntAtlasAbre();return}
  if(!SM.d)return;ntLaudosDesmonta();ntAtlasDesmonta();NT.laudos=false;NT.prel=false;NT.atlas=false;NT.selMultiMode=false;document.getElementById('nt_bsel_bar')?.remove();ntAntes();const visita=(NT.visita||0)+1;NT.visita=visita;
  // 1.79: guarda o lugar da página que está saindo (pilha de Voltar) e o doc dela em memória
  const sai=NT.pagina&&NT.ed&&NT.pagina!==id?ntNavSnap():null;
  if(NT.pagina&&NT.paginaDados&&NT.ed)ntMemGuarda(NT.pagina,NT.paginaDados);
  if(sai&&!op.restaura&&!op.semPilha){
    NTN.pilha.push(sai);NTN.fut.length=0;NTN.seq++;
    try{if(history.state?.ntPeek||history.state?.ntLat){NT.latHist=false;history.replaceState({ntSeq:NTN.seq},'',ntAbaUrl(id))}else history.pushState({ntSeq:NTN.seq},'',ntAbaUrl(id))}catch(e){}
  }else if(history.state?.ntLat){try{NT.latHist=false;history.replaceState({ntSeq:NTN.seq},'',location.href)}catch(e){}}
  NT._progId=(NT._progId||0)+1;NT._progResto=null;NT._progFlush=null;
  const jaNotas=typeof tela!=='undefined'&&tela==='notas'&&!NT.prel&&!NT.laudos&&!NT.atlas&&!!document.querySelector('.nt-conteudo #nt_titulo');
  try{
    let doCache=ntMemPega(id);
    if(!doCache){await SyncNotas.listarPaginasCache?.();doCache=await SyncNotas.abrirPaginaCache?.(id)}
    if(NT.visita!==visita)return;
    if(doCache){
      NT.ed?.destroy();NT.ed=null;NT.el=null;NT.barra=null;NT.shown=null;
      NT.pagina=id;NT.paginaDados=doCache;NT.erro='';NT.carregando=false;NT.sujo=false;NT.latMov=false;ntAbertosCache=null;
      document.title=doCache.titulo||'Sem título';
      ntUltSalva(id);
      if(typeof history!=='undefined')ntNavHist(id,op);
      if(!(jaNotas&&ntAtualizaCabecalho())){if(typeof go==='function'&&tela!=='notas')go('notas');else if(typeof render==='function')render()}
      await ntMonta();ntPosMonta(op,bloco);if(!op.restaura&&!bloco)window.scrollTo(0,0);ntPreCarrega(NT);
      (async()=>{try{await smCarga;await SyncNotas.listarPaginas();if(NT.visita!==visita||NT.pagina!==id)return;await ntSincroniza()}catch(e){}})();
      return;
    }
    NT.ed?.destroy();NT.ed=null;NT.el=null;NT.barra=null;NT.shown=null;
    NT.pagina=id;NT.paginaDados=null;NT.erro='';NT.carregando=true;NT.sujo=false;NT.latMov=false;ntAbertosCache=null;
    const conhecido=pgAcharMeta(id);if(conhecido)document.title=conhecido.titulo||'Sem título';
    ntUltSalva(id);
    if(typeof history!=='undefined')ntNavHist(id,op);
    if(typeof go==='function'&&tela!=='notas')go('notas');else if(typeof render==='function')render();
    await smCarga;
    await SyncNotas.listarPaginas();
    let p;
    try{p=await SyncNotas.abrirPagina(id)}catch(e){
      const est=SyncNotas.estado(),semNotas=est.indiceConhecido&&!est.paginas.some(x=>x.id==='notas');
      if(id!=='notas'||(!semNotas&&(e.status!==404||est.erro||SM.erro)))throw e;
      // 1.49.1: com notasDoc antigo ainda no plano, a página nasce dele (nunca vazia por cima do legado).
      const leg=SM.d?.notasDoc?.blocos?.length?JSON.parse(JSON.stringify(SM.d.notasDoc)):null;
      const doc=leg||{v:1,blocos:ntBlocos({content:[ntPar('')]},[])};
      SyncNotas.salvarPagina({id,titulo:'Notas',pasta:'',ordem:0,doc,atualizado:leg?(leg.atualizado||leg.blocos.reduce((a,b)=>String(b.atualizado||'')>a?String(b.atualizado):a,'')||ntAgora()):ntAgora()});
      p=await SyncNotas.abrirPagina(id);
    }
    if(NT.visita!==visita)return;
    NT.paginaDados=p;ntAplicaLargura();document.title=p.titulo||'Sem título';
    ntUltSalva(id);
    if(typeof history!=='undefined')ntNavHist(id,op);
  }catch(e){if(NT.visita===visita)NT.erro=e.message}
  finally{if(NT.visita===visita&&NT.carregando){NT.carregando=false;render();await ntMonta();ntPosMonta(op,bloco);ntPreCarrega(NT)}}
}
const NTA=(()=>{try{const q=new URLSearchParams(location.search);return q.get('pagina')||(q.get('aba')==='notas'?'notas':'')}catch(e){return ''}})();
const NTB=(()=>{try{return new URLSearchParams(location.search).get('bloco')||''}catch(e){return ''}})();
const ntAbaUrl=id=>new URL('./?pagina='+encodeURIComponent(id),location.href).href;
// 1.78: link interno de texto: ?pagina=<id> abre no painel flutuante; com &bloco=<id do bloco>: ?pagina=<id>&bloco=<id do bloco>. Abre a página (se preciso), abre os toggles ancestrais, rola e destaca ~1,5 s.
function ntBlocoHref(h){try{const u=new URL(h,location.href);if(u.origin!==location.origin||u.pathname!==location.pathname)return null;const p=u.searchParams.get('pagina'),b=u.searchParams.get('bloco');return p?{p,b:b||''}:null}catch(e){return null}}
function ntVaiBloco(c,bloco){
  if(!c?.el||!bloco)return false;
  c._progFlush?.();
  const acha=()=>[...c.el.querySelectorAll('[data-id]')].find(e=>e.dataset.id===bloco);
  let el=acha();
  for(let i=0;!el&&c.lazy?.size&&i<30;i++){const pai=ntLazyPaiDe(c,bloco);if(!pai)break;ntLazyExp(c,{id:pai,raso:true});el=acha()}   // 1.79: ancestrais fechados guardados
  if(!el)return false;
  for(let d=el.closest('[data-type="details"]');d;d=d.parentElement?.closest('[data-type="details"]')){ntPoeAberto(d,true);if(d.dataset.id)ntAbertoSalva(d.dataset.id,true)}
  el.scrollIntoView({block:'center'});
  c.alvoId=bloco;const marca=()=>{try{c.ed?.view.dispatch(c.ed.state.tr.setMeta('ntAlvo',1))}catch(e){}};marca();   // (destaque por decoração: o ProseMirror apaga classe posta à mão)
  clearTimeout(c._alvoT);c._alvoT=setTimeout(()=>{c.alvoId=null;marca()},1500);return true;
}
function ntAlvoExt(c){
  const {Plugin,PluginKey}=TT.pm.state,{Decoration,DecorationSet}=TT.pm.view,K=new PluginKey('alvoBloco');
  const calc=(doc,alvoId)=>{
    const ds=[];doc.forEach((n,pos)=>{
      if(n.type.name==='details'&&n.firstChild?.textContent?.trim().toLowerCase()==='aparece em')ds.push(Decoration.node(pos,pos+n.nodeSize,{class:'nt-aparece-oculto'}));
    });
    if(alvoId)doc.descendants((n,pos)=>{if(n.attrs?.id===alvoId){ds.push(Decoration.node(pos,pos+n.nodeSize,{class:'nt-alvo'}));return false}});
    return ds.length?DecorationSet.create(doc,ds):DecorationSet.empty;
  };
  return TT.Extension.create({name:'alvoBloco',addProseMirrorPlugins(){return [new Plugin({key:K,
    state:{init:(_,st)=>({alvoId:c.alvoId||null,deco:calc(st.doc,c.alvoId||null)}),apply(tr,v){
      if(!tr.docChanged&&!tr.getMeta('ntAlvo'))return v;
      const alvoId=c.alvoId||null;
      return {alvoId,deco:calc(tr.doc,alvoId)};
    }},
    props:{decorations:st=>K.getState(st).deco}})]}});
}
async function ntIrBloco(p,b){
  if(NT.pagina===p&&!NT.carregando&&NT.ed&&!NT.prel&&!NT.laudos&&!NT.atlas){if(NP)ntPeekFecha();if(!ntVaiBloco(NT,b))toast('Bloco não encontrado.');return}
  if(NP)ntPeekDesmonta(true);
  await ntPainelAbre(p,b);
}
// 1.78: em ociosidade, traz para a memória as páginas linkadas da página aberta (o clique no link monta o painel sem ler o disco).
function ntPreCarrega(c){
  if(!c?.el||!SyncNotas.abrirPaginaCache)return;
  const roda=()=>{if(!c.el)return;const ids=new Set();c.el.querySelectorAll('.nt-plink[data-pagina]').forEach(e=>ids.add(e.dataset.pagina));
    c.el.querySelectorAll('a[href]').forEach(a=>{const b=ntBlocoHref(a.getAttribute('href'));if(b)ids.add(b.p)});
    ids.forEach(id=>{if(id&&id!==c.pagina)SyncNotas.abrirPaginaCache(id).catch(()=>{})})};
  if(typeof requestIdleCallback==='function')requestIdleCallback(roda,{timeout:2000});else setTimeout(roda,300);
}
// 1.84.0: guarda também a página aberta antes desta ("Continuar estudando" no celular); a última continua em bcbr_ultima_pagina.
function ntUltSalva(id){try{const u=localStorage.getItem('bcbr_ultima_pagina');if(u&&u!==id)localStorage.setItem('bcbr_pagina_anterior',u);localStorage.setItem('bcbr_ultima_pagina',id)}catch(e){}}
function ntAbaAbre(id){ntAntes();window.open(ntAbaUrl(id),'_blank','noopener')}
function ntPgClique(e,id){if(e.ctrlKey||e.metaKey||e.shiftKey||e.button){ntAntes();return true}ntLateralFechaMovel();ntLateralFechaHover();ntPainelAbre(id);return false}
// 1.85.0: no celular, abrir uma pagina pelo painel de paginas fecha o painel (a pagina aparece por cima, sem o painel parado atras).
// 1.88.0: fecha SEM history.back(): o back assíncrono desfazia a navegação para a página tocada (popstate voltava à página anterior); a entrada ntLat é trocada por replaceState em ntPainelAbre.
function ntLateralFechaMovel(){if(typeof ntMovel==='function'&&ntMovel()&&NT.latMov){NT.latMov=false;NT.latHist=false;ntLatEntrou=false;const c=document.querySelector('.nt-corpo');c?.classList.remove('lat-hover');c?.classList.add('lat-off');document.getElementById('nt_lat_bt')?.setAttribute('aria-expanded','false')}}
function ntLateralFechaHover(){clearTimeout(ntLatT);ntLatEntrou=false;document.querySelector('.nt-corpo.lat-hover')?.classList.remove('lat-hover')}
function ntAbaIni(){if(NTA)go('notas')}
setTimeout(ntAbaIni,0);

// ===== Barra lateral retrátil: Fixadas / Páginas, arrastar para ordenar =====
const ntMovel=()=>matchMedia('(max-width:700px)').matches;
function ntLateralAberta(){if(ntMovel())return !!NT.latMov;try{return localStorage.getItem(NT_LAT)!=='0'}catch(e){return true}}   // celular: sempre começa recolhida
// Largura (por aparelho, 180 a 480 px; duplo clique na margem volta a 230) e abertura temporária ao passar o mouse sobre o ☰ (só mouse, só no PC).
const ntLatClamp=w=>Math.max(180,Math.min(480,Math.round(w)||230));
const ntLatW=()=>{try{return ntLatClamp(+localStorage.getItem(NT_LATW)||230)}catch(e){return 230}};
function ntFmtAlterna(){NT.fmt=!NT.fmt;document.querySelector('.nt')?.classList.toggle('nt-fmt-on',NT.fmt);document.getElementById('nt_aa_bt')?.setAttribute('aria-pressed',String(!!NT.fmt))}   // 1.86.0: celular — "Aa" mostra/esconde a fileira de formatação (no lugar da barra acima do teclado)
function ntLateralAlterna(){
  const corpo=document.querySelector('.nt-corpo');if(!corpo)return;
  corpo.classList.remove('lat-hover');ntLatEntrou=false;   // clicar no botão fixa (ou solta) a barra
  const off=corpo.classList.toggle('lat-off');
  if(ntMovel())NT.latMov=!off;else try{localStorage.setItem(NT_LAT,off?'0':'1')}catch(e){}
  document.getElementById('nt_lat_bt')?.setAttribute('aria-expanded',String(!off));
  // 1.86.0: celular — o painel de paginas ganha uma entrada no history: o Voltar/gesto do sistema fecha o painel (sem sair das Notas)
  if(ntMovel()&&typeof history!=='undefined'){
    if(!off&&!NT.latHist){try{history.pushState({ntLat:true,ntSeq:NTN.seq},'',location.href);NT.latHist=true}catch(e){}}
    else if(off&&NT.latHist){NT.latHist=false;if(history.state?.ntLat){NT.latVoltou=true;try{history.back()}catch(e){NT.latVoltou=false}}}
  }
}
window.addEventListener('popstate',()=>{
  if(NT.latVoltou){NT.latVoltou=false;NT.latHist=false;return}
  if(NT.latHist&&!history.state?.ntLat){
    NT.latHist=false;NT.latMov=false;
    const corpo=document.querySelector('.nt-corpo');corpo?.classList.add('lat-off');document.getElementById('nt_lat_bt')?.setAttribute('aria-expanded','false');
  }
});
// Ao cruzar o breakpoint, aplique a preferência do modo de destino. Uma
// lateral de desktop aberta não pode cobrir o botão de abertura no celular.
if(typeof matchMedia==='function')matchMedia('(max-width:700px)').addEventListener?.('change',()=>{
  const corpo=document.querySelector('.nt-corpo');if(!corpo)return;
  const aberta=ntLateralAberta();corpo.classList.toggle('lat-off',!aberta);corpo.classList.remove('lat-hover');ntLatEntrou=false;
  document.getElementById('nt_lat_bt')?.setAttribute('aria-expanded',String(aberta));
});
let ntLatT=0,ntLatEntrou=false;const NT_LAT_ATRASO=150,NT_LAT_ATRASO_SAIR=20;   // 1.49/1.92.4: tolerância ao ir do botão à barra; ao sair da barra aberta fecha quase instantâneo
document.addEventListener('pointerover',e=>{
  if(e.pointerType!=='mouse')return;
  const corpo=document.querySelector('.nt-corpo');if(!corpo)return;
  const em=e.target.closest?.('#nt_lat_bt,#nt_lat,#nt_lat_rz');
  if(em){
    clearTimeout(ntLatT);
    if(em.id==='nt_lat_bt'&&corpo.classList.contains('lat-off')&&!corpo.classList.contains('lat-hover')&&!ntMovel()){
      ntLatEntrou=false;
      corpo.style.setProperty('--nt-lat-x',corpo.getBoundingClientRect().left+'px');corpo.classList.add('lat-hover');
    }else if(em.id!=='nt_lat_bt'&&corpo.classList.contains('lat-hover')){
      ntLatEntrou=true;
    }
    return;
  }
  if(corpo.classList.contains('lat-hover')){clearTimeout(ntLatT);ntLatT=setTimeout(()=>{corpo.classList.remove('lat-hover');ntLatEntrou=false},ntLatEntrou?NT_LAT_ATRASO_SAIR:NT_LAT_ATRASO)}   // tolerância no caminho do botão até a barra; quase instantâneo ao sair da barra
});
document.documentElement?.addEventListener('mouseleave',()=>{const c=document.querySelector('.nt-corpo.lat-hover');if(c){clearTimeout(ntLatT);ntLatT=setTimeout(()=>{c.classList.remove('lat-hover');ntLatEntrou=false},ntLatEntrou?NT_LAT_ATRASO_SAIR:NT_LAT_ATRASO)}});
document.addEventListener('pointerdown',e=>{   // arrastar a margem direita da barra muda a largura
  const rz=e.target.closest?.('#nt_lat_rz');if(!rz||e.button!==0)return;
  const corpo=rz.closest('.nt-corpo'),x0=e.clientX,w0=document.getElementById('nt_lat').offsetWidth;let w=w0;e.preventDefault();
  try{rz.setPointerCapture(e.pointerId)}catch(x){}rz.classList.add('arrasta');
  const mv=ev=>{w=ntLatClamp(w0+ev.clientX-x0);corpo.style.setProperty('--nt-lat-w',w+'px')},
    fim=()=>{rz.removeEventListener('pointermove',mv);rz.removeEventListener('pointerup',fim);rz.removeEventListener('pointercancel',fim);rz.classList.remove('arrasta');try{localStorage.setItem(NT_LATW,String(w))}catch(x){}};
  rz.addEventListener('pointermove',mv);rz.addEventListener('pointerup',fim);rz.addEventListener('pointercancel',fim);
});
document.addEventListener('dblclick',e=>{if(!e.target.closest?.('#nt_lat_rz'))return;try{localStorage.removeItem(NT_LATW)}catch(x){}document.querySelector('.nt-corpo')?.style.setProperty('--nt-lat-w','230px')});
function ntLateralBotao(){return `<button type="button" class="nt-pan-b nt-lat-bt" id="nt_lat_bt" onclick="ntLateralAlterna()" title="Passe o mouse para ver a lista de páginas; clique para fixar ou soltar" aria-label="Páginas" aria-expanded="${ntLateralAberta()}">☰</button>`}
function ntLateralEstrutura(conteudo){return `<div class="nt-corpo${ntLateralAberta()?'':' lat-off'}" style="--nt-lat-w:${ntLatW()}px"><aside class="nt-lat" id="nt_lat" aria-label="Páginas">${ntLateralHtml()}</aside><div class="nt-lat-rz" id="nt_lat_rz" role="separator" aria-orientation="vertical" aria-label="Largura da barra de páginas" title="Arraste para mudar a largura (duplo clique volta ao padrão)"></div><div class="nt-lat-fundo" onclick="ntLateralAlterna()"></div>${conteudo}</div>`}
let ntPgMenuFecha=null;
function ntPaginaMenu(id,x,y){
  if(!pgAchar(id))return;
  ntPgMenuFecha?.();
  const m=document.createElement('div');m.id='nt_pg_menu';m.className='nt-menu-bloco nt-pg-menu';m.setAttribute('role','menu');m.setAttribute('aria-label','Página');
  m.innerHTML='<button type="button" role="menuitem" data-versoes>Versões</button><button type="button" role="menuitem" data-hist>Histórico</button><button type="button" role="menuitem" data-atalhos>Atalhos</button><button type="button" role="menuitem" data-notion>Atualizar do Notion (.zip)</button><button type="button" role="menuitem" data-padroniza title="Frases do achado viram lista e a conclusão fica dentro do item">Padronizar achado + conclusão</button><button type="button" role="menuitem" data-larga aria-checked="'+(!!pgAchar(id).larga)+'" title="Usa toda a largura da tela nesta página">'+(pgAchar(id).larga?'✓ Largura completa':'Largura completa')+'</button><button type="button" role="menuitem" data-oculta title="Página oculta some da barra lateral, mas abre por link e aparece na busca">'+(pgAchar(id).oculta?'Mostrar na lateral':'Ocultar da lateral')+'</button><button type="button" role="menuitem" data-excluir>Excluir</button>';
  document.body.appendChild(m);
  let popOn=false;
  if(typeof m.showPopover==='function'){try{m.setAttribute('popover','auto');m.showPopover();popOn=true}catch(e){m.removeAttribute('popover')}}
  const fecha=()=>{try{if(popOn&&m.matches(':popover-open'))m.hidePopover()}catch(e){}m.remove();document.removeEventListener('pointerdown',fora,true);document.removeEventListener('keydown',tecla,true);ntPgMenuFecha=null};ntPgMenuFecha=fecha;
  if(popOn)m.addEventListener('toggle',e=>{if(e.newState==='closed'&&ntPgMenuFecha===fecha)fecha()});
  const fora=e=>{if(!m.contains(e.target))fecha()},tecla=e=>{if(e.key==='Escape'){e.preventDefault();e.stopPropagation();fecha()}};
  document.addEventListener('pointerdown',fora,true);document.addEventListener('keydown',tecla,true);
  const posiciona=()=>{m.style.left=Math.max(4,Math.min(x,innerWidth-m.offsetWidth-4))+'px';m.style.top=Math.max(4,Math.min(y,innerHeight-m.offsetHeight-4))+'px'};
  m.onclick=e=>{
    if(e.target.closest('[data-versoes]')){fecha();ntHistAbre({pagina:id});return}
    if(e.target.closest('[data-hist]')){fecha();ntHistAbre(NT);return}
    if(e.target.closest('[data-atalhos]')){fecha();ntAtalhosAbre();return}
    if(e.target.closest('[data-notion]')){fecha();ntNotionEscolhe(id);ntPainelAbre(id);return}
    if(e.target.closest('[data-larga]')){fecha();pgMuda(l=>{const x=l.find(y=>y.id===id);if(x){x.larga=!x.larga;x.atualizado=ntAgora()}});ntAplicaLargura();return}
    if(e.target.closest('[data-oculta]')){fecha();pgMuda(l=>{const x=l.find(y=>y.id===id);if(x){x.oculta=!x.oculta;x.atualizado=ntAgora()}});ntLateralPinta();return}
    if(e.target.closest('[data-padroniza]')){fecha();ntPadroniza(id);return}
    if(e.target.closest('[data-excluir]')){m.innerHTML='<span>Excluir esta página?</span><button type="button" data-sim>Excluir</button><button type="button" data-nao>Cancelar</button>';posiciona();m.querySelector('[data-nao]').focus()}
    else if(e.target.closest('[data-sim]')){fecha();ntPaginaExclui(id)}
    else if(e.target.closest('[data-nao]'))fecha();
  };
  posiciona();m.querySelector('button').focus();
}
const NT_ORDEM_ESP='bcbr_nt_ordem_esp';
function ntOrdemEspLer(){try{return JSON.parse(localStorage.getItem(NT_ORDEM_ESP)||'{}')||{}}catch(e){return {}}}
function ntOrdemEspSalva(pasta,ids){try{const m=ntOrdemEspLer();m[pasta||'']=ids;localStorage.setItem(NT_ORDEM_ESP,JSON.stringify(m))}catch(e){}}
document.addEventListener('contextmenu',e=>{if(NTD?.toque||NTT){e.preventDefault();return}const it=e.target.closest?.('#nt_lat .nt-pg-it');if(!it||it.dataset.esp==='1')return;e.preventDefault();ntPaginaMenu(it.dataset.pg,e.clientX,e.clientY)});
document.addEventListener('click',e=>{const al=e.target.closest?.('.nt-pg-it .nt-pg-alca');if(!al||ntEngole)return;const it=al.closest('.nt-pg-it');if(it?.dataset.esp==='1')return;e.preventDefault();const r=al.getBoundingClientRect();ntPaginaMenu(it.dataset.pg,r.left,r.bottom)});
document.addEventListener('keydown',e=>{if(!['Enter',' '].includes(e.key)||!e.target.matches?.('.nt-pg-it .nt-pg-alca'))return;e.preventDefault();e.target.click()});
const NT_SVG_GRIP='<svg viewBox="0 0 12 12" width="12" height="12" aria-hidden="true"><circle cx="4" cy="2.5" r=".95" fill="currentColor"/><circle cx="8" cy="2.5" r=".95" fill="currentColor"/><circle cx="4" cy="6" r=".95" fill="currentColor"/><circle cx="8" cy="6" r=".95" fill="currentColor"/><circle cx="4" cy="9.5" r=".95" fill="currentColor"/><circle cx="8" cy="9.5" r=".95" fill="currentColor"/></svg>';
const NT_SVG_MOVER='<svg viewBox="0 0 16 16" width="13" height="13" aria-hidden="true"><path d="M2.5 4.2h4l1.3 1.4H13.5v6.7H2.5z" fill="none" stroke="currentColor" stroke-width="1.35" stroke-linejoin="round"/><path d="M6.5 9h3.8m-1.4-1.4L10.3 9l-1.4 1.4" fill="none" stroke="currentColor" stroke-width="1.35" stroke-linecap="round" stroke-linejoin="round"/></svg>';
const NT_SVG_ABA='<svg viewBox="0 0 16 16" width="13" height="13" aria-hidden="true"><path d="M9.5 3h3.5v3.5M12.8 3.2L7 9M12 9.2v3.3H3.5V4h3.3" fill="none" stroke="currentColor" stroke-width="1.35" stroke-linecap="round" stroke-linejoin="round"/></svg>';
const NT_SVG_PIN='<svg viewBox="0 0 16 16" width="13" height="13" aria-hidden="true"><path d="M5.5 2.5h5l-.8 3.8 1.8 1.9v1.1H8.6V13.5l-.6 1-.6-1V9.3H4.5V8.2l1.8-1.9z" fill="none" stroke="currentColor" stroke-width="1.35" stroke-linejoin="round"/></svg>';
function ntLateralHtml(){
  const filtroRaw=String(NT.latFiltro||'').trim(),filtroN=ntSemAcento(filtroRaw);
  const todas=ntPaginasMeta().filter(p=>p.id!=='notas'),l=todas.filter(p=>!p.oculta).sort(ntPgOrdem);
  const pastasLista=ntPastas(),pastasNome=new Map(pastasLista.map(f=>[f.id,f.titulo||'']));
  const bate=p=>!filtroN||ntSemAcento((p.titulo||'Sem título')+' '+(pastasNome.get(ntPastaDa(p))||'')).includes(filtroN);
  const fix=l.filter(p=>p.fixada&&bate(p)),res=l.filter(p=>!p.fixada&&bate(p));
  const item=p=>`<div class="nt-pg-it${NT.pagina===p.id?' on':''}" data-pg="${esc(p.id)}"><a class="nt-pg-nome" href="${esc(ntAbaUrl(p.id))}" draggable="false" onclick="return ntPgClique(event,'${esc(p.id)}')">${esc(p.titulo||'Sem título')}</a><button type="button" class="nt-pg-mover" title="Mover para…" aria-label="Mover ${esc(p.titulo||'Sem título')} para…" onclick="ntPaginaMoverMenu('${esc(p.id)}')">${NT_SVG_MOVER}</button><button type="button" class="nt-pg-aba" title="Abrir em nova aba" aria-label="Abrir ${esc(p.titulo||'Sem título')} em nova aba" onclick="ntAbaAbre('${esc(p.id)}')">${NT_SVG_ABA}</button><button type="button" class="nt-pg-pin${p.fixada?' on':''}" title="${p.fixada?'Desafixar':'Fixar'}" aria-label="${p.fixada?'Desafixar':'Fixar'} ${esc(p.titulo||'Sem título')}" onclick="ntPaginaFixa('${esc(p.id)}')">${NT_SVG_PIN}</button></div>`;
  const f=NT.pastaForm,form=id=>{
    if(!f||f.id!==id)return '';
    if(f.a==='excluir')return `<div class="nt-pt-form">Excluir pasta? As páginas ficam fora dela. <button type="button" onclick="ntPastaExclui('${esc(id)}')">Excluir</button><button type="button" onclick="NT.pastaForm=null;ntLateralPinta()">Cancelar</button></div>`;
    return `<form class="nt-pt-form" onsubmit="event.preventDefault();ntPastaSalva()"><input class="nt-pt-titulo" data-form-pasta="${esc(id)}" aria-label="Nome da pasta" maxlength="200" required value="${esc(f.rascunho??ntPastas().find(p=>p.id===id)?.titulo??'')}"><button type="submit">Salvar</button><button type="button" onclick="NT.pastaForm=null;ntLateralPinta()">Cancelar</button></form>`;
  };
  const abertas=NT.pastasAbertas instanceof Set?NT.pastasAbertas:ntPastasAbertasInit();
  const norm=t=>String(t||'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').trim().toLowerCase();
  const pastaLaudos=pastasLista.find(p=>norm(p.titulo)==='laudos');
  const bateEsp=t=>!filtroN||ntSemAcento(t).includes(filtroN);
  const prel=`<div class="nt-pg-it nt-pg-prel${NT.prel?' on':''}" data-pg="${NT_PREL}" data-esp="1"><a class="nt-pg-nome" href="${esc(ntAbaUrl(NT_PREL))}" draggable="false" title="Somente leitura (repositório privado de laudos)" onclick="return ntPrelClique(event)">Preliminares</a></div>`;
  const laudosPg=`<div class="nt-pg-it nt-pg-prel${NT.laudos&&!NT.nl?' on':''}" data-pg="${NT_LAUDOS}" data-esp="1"><a class="nt-pg-nome" href="${esc(ntAbaUrl(NT_LAUDOS))}" draggable="false" title="Banco de laudos (Google Drive)" onclick="return ntLaudosClique(event)">Banco de Laudos</a></div>`;
  const nlPg=`<div class="nt-pg-it nt-pg-prel${NT.laudos&&NT.nl?' on':''}" data-pg="${NT_NLAUDOS}" data-esp="1"><a class="nt-pg-nome" href="${esc(ntAbaUrl(NT_NLAUDOS))}" draggable="false" title="Alterações dos laudos por tema" onclick="return ntLaudosClique(event,true)">Notas Laudos</a></div>`;
  const areasOrd=ntAtlasOrdemAreas();
  const atlasItens=areasOrd.filter(ar=>!filtroN||ntSemAcento('atlas '+ntAtlasNomeArea(ar)+' '+ar).includes(filtroN));
  const atlasCompletoOk=!filtroN||ntSemAcento('atlas completo').includes(filtroN);
  const pastaAtlasHtml=(filtroN&&!atlasCompletoOk&&!atlasItens.length)?'':`<section class="nt-pt nt-pt-atlas" data-pasta="atlas-vivo-pasta"><div class="nt-pt-cab"><button type="button" class="nt-pt-nome" aria-expanded="${!!filtroN||abertas.has('atlas-vivo-pasta')}" onclick="ntPastaAlterna('atlas-vivo-pasta')"><svg class="nt-pt-ch" viewBox="0 0 12 12" width="12" height="12" aria-hidden="true"><path d="M4.2 2.5L7.8 6L4.2 9.5" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg><span>Atlas</span><span class="nt-pt-n">${areasOrd.length+1} páginas</span></button></div><div class="nt-pg-lista" data-sec="atlas" data-pasta="atlas-vivo-pasta"${!filtroN&&!abertas.has('atlas-vivo-pasta')?' hidden':''}>${atlasCompletoOk?`<div class="nt-pg-it nt-pg-prel${NT.atlas&&!NT.atlasArea?' on':''}" data-pg="${NT_ATLAS}" data-atlas-area="" data-esp="1"><a class="nt-pg-nome" href="${esc(ntAbaUrl(NT_ATLAS))}" draggable="false" title="Atlas Completo (Organizar aulas e áreas)" onclick="return ntAtlasClique(event,'')">Atlas Completo</a></div>`:''}${atlasItens.map(ar=>`<div class="nt-pg-it nt-pg-prel${NT.atlas&&NT.atlasArea===ar?' on':''}" data-pg="${NT_ATLAS}:${esc(ar)}" data-atlas-area="${esc(ar)}" data-esp="1"><a class="nt-pg-nome" href="${esc(ntAbaUrl(NT_ATLAS))}" draggable="false" onclick="return ntAtlasClique(event,'${esc(ar)}')">${esc(ntAtlasNomeArea(ar))}</a></div>`).join('')}</div></section>`;
  const ordEsp=ntOrdemEspLer();
  const itensDe=(xs,comPrel,pastaId)=>{
    const arr=xs.map(x=>({id:x.id,html:item(x)}));
    if(comPrel){
      const i=xs.findIndex(x=>norm(x.titulo)==='notas usg');
      const esps=[
        bateEsp('preliminares laudos')?{id:NT_PREL,html:prel}:null,
        bateEsp('banco de laudos')?{id:NT_LAUDOS,html:laudosPg}:null,
        bateEsp('notas laudos')?{id:NT_NLAUDOS,html:nlPg}:null
      ].filter(Boolean);
      arr.splice(i<0?arr.length:i+1,0,...esps);
    }
    if(comPrel){
      const ord=ordEsp[pastaId||''];
      if(Array.isArray(ord)&&ord.length){
        const idx=id=>{const k=ord.indexOf(id);return k<0?1e6:k};
        arr.sort((a,b)=>idx(a.id)-idx(b.id));
      }
    }
    return arr.map(x=>x.html).join('');
  };
  const pastas=[...pastasLista].filter(f=>{const t=todas.filter(x=>ntPastaDa(x)===f.id);return !(t.length&&t.every(x=>x.oculta))}).concat([{id:NT_AT_PT,ordem:ntAtlasOrdem()}]).sort(ntPgOrdem).map(p=>{
    if(p.id===NT_AT_PT)return pastaAtlasHtml;
    const itensPasta=res.filter(x=>ntPastaDa(x)===p.id),comPrel=p===pastaLaudos;
    const corpoHtml=itensDe(itensPasta,comPrel,p.id);
    if(filtroN&&!corpoHtml)return '';
    const aberta=!!filtroN||abertas.has(p.id);
    return `<section class="nt-pt" data-pasta="${esc(p.id)}"><div class="nt-pt-cab"><button type="button" class="nt-pt-nome" aria-expanded="${aberta}" onclick="ntPastaAlterna('${esc(p.id)}')"><svg class="nt-pt-ch" viewBox="0 0 12 12" width="12" height="12" aria-hidden="true"><path d="M4.2 2.5L7.8 6L4.2 9.5" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg><span>${esc(p.titulo)}</span><span class="nt-pt-n">${(n=>n===1?'1 página':n+' páginas')(todas.filter(x=>!x.oculta&&ntPastaDa(x)===p.id).length)}</span></button><button type="button" class="nt-pt-ic" title="Renomear pasta" aria-label="Renomear pasta" onclick="ntPastaForm('${esc(p.id)}','renomear')"><svg viewBox="0 0 16 16" width="13" height="13" aria-hidden="true"><path d="M11.3 2.3a1.4 1.4 0 0 1 2 2L5.6 12l-2.8.8.8-2.8 7.7-7.7z" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/></svg></button><button type="button" class="nt-pt-ic nt-pt-del" title="Excluir pasta" aria-label="Excluir pasta" onclick="ntPastaForm('${esc(p.id)}','excluir')"><svg viewBox="0 0 16 16" width="13" height="13" aria-hidden="true"><path d="M2.8 4.2h10.4M6 4.2V3a1 1 0 0 1 1-1h2a1 1 0 0 1 1 1v1.2m-5.8 0 .6 8.3a1 1 0 0 0 1 .9h4.4a1 1 0 0 0 1-.9l.6-8.3" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/></svg></button></div>${form(p.id)}<div class="nt-pg-lista" data-sec="pg" data-pasta="${esc(p.id)}"${!aberta?' hidden':''}>${corpoHtml||'<p class="mut nt-pg-vazio">Pasta vazia</p>'}</div></section>`;
  }).join('');
  const raizHtml=itensDe(res.filter(p=>!ntPastaDa(p)),!pastaLaudos,'');
  return `<div class="nt-lat-topo"><b>Páginas</b><button type="button" class="nt-lat-x" onclick="ntLateralAlterna()" aria-label="Fechar lista de páginas" title="Fechar">${NT_SVG.x}</button></div><div class="nt-lat-acoes"><button type="button" class="nt-pg-novo" onclick="ntPaginaNova()" title="Nova página">+ Página</button><button type="button" class="nt-pg-novo" onclick="ntPastaForm('','criar')" title="Nova pasta">+ Pasta</button><button type="button" class="nt-pg-novo" onclick="ntNotionEscolhe()" title="Importar do Notion" aria-label="Importar do Notion">Notion</button></div><div class="nt-lat-filtro-w"><input type="search" id="nt_lat_filtro" class="nt-lat-filtro" placeholder="Filtrar páginas…" aria-label="Filtrar páginas" autocomplete="off" value="${esc(NT.latFiltro||'')}"><button type="button" class="nt-lat-filtro-x" id="nt_lat_filtro_x" aria-label="Limpar filtro" title="Limpar filtro" onclick="const i=document.getElementById('nt_lat_filtro');NT.latFiltro='';if(i){i.value='';i.focus()}this.hidden=true;ntLateralPinta()"${NT.latFiltro?'':' hidden'}>${NT_SVG.x}</button></div><div class="nt-lat-corpo">${form('')}${fix.length?`<div class="nt-lat-s">Fixadas</div><div class="nt-pg-lista" data-sec="fix">${fix.map(item).join('')}</div>`:''}${(!filtroN||raizHtml)?`<div class="nt-lat-s">Páginas</div><div class="nt-pg-lista" data-sec="pg" data-pasta="">${raizHtml}</div>`:''}<div class="nt-pastas">${pastas}</div>${filtroN&&!fix.length&&!raizHtml&&!pastas?'<p class="mut nt-pg-vazio">Nenhuma página encontrada.</p>':''}</div>`;
}
function ntLateralPinta(){
  if(NTD)return;const el=document.getElementById('nt_lat');if(!el)return;
  const fEl=el.querySelector('#nt_lat_filtro'),focoFiltro=fEl&&document.activeElement===fEl;
  const xEl=el.querySelector('#nt_lat_filtro_x');if(xEl)xEl.hidden=!NT.latFiltro;
  const i=el.querySelector('.nt-pt-titulo'),foco=i&&document.activeElement===i,pos=foco?[i.selectionStart,i.selectionEnd]:null;
  if(i&&NT.pastaForm?.id===i.dataset.formPasta)NT.pastaForm.rascunho=i.value;
  const h=ntLateralHtml();
  if(focoFiltro){
    const corpo=el.querySelector('.nt-lat-corpo'),m=h.match(/<div class="nt-lat-corpo">([\s\S]*)<\/div>$/);
    if(corpo&&m){if(corpo._ultHtml!==m[1]){corpo._ultHtml=m[1];corpo.innerHTML=m[1]}el._ultHtml=h;return}
  }
  if(!foco&&!focoFiltro&&el._ultHtml===h)return;
  el._ultHtml=h;el.innerHTML=h;
  if(foco){const novo=el.querySelector('.nt-pt-titulo');novo?.focus();try{novo?.setSelectionRange(...pos)}catch(e){}}
}
if(typeof document!=='undefined')document.addEventListener('input',e=>{
  if(e.target?.id!=='nt_lat_filtro')return;
  NT.latFiltro=e.target.value;
  const x=document.getElementById('nt_lat_filtro_x');if(x)x.hidden=!NT.latFiltro;
  ntLateralPinta();
});
// Arrastar (mouse: segurando o item e movendo; toque: pela alça ⋮⋮). O alvo é decidido pelo meio das linhas da mesma seção.
let NTD=null,ntEngole=false;
const ntEhEspId=id=>id===NT_PREL||id===NT_LAUDOS||id===NT_NLAUDOS||id===NT_ATLAS||String(id||'').startsWith(NT_ATLAS+':');
function ntArrastoMarca(){
  const d=NTD;if(!d)return null;
  document.querySelectorAll('#nt_lat .alvo-antes,#nt_lat .alvo-depois,#nt_lat .alvo-pasta').forEach(x=>x.classList.remove('alvo-antes','alvo-depois','alvo-pasta'));
  const ehEsp=ntEhEspId(d.id);
  if(!d.pasta&&!ehEsp){
    const el=document.elementFromPoint(d.x,d.y),cab=el?.closest('.nt-pt-cab'),lista=el?.closest('.nt-pg-lista');
    if(cab&&!cab.parentElement.classList.contains('nt-pt-atlas')){const pasta=cab.parentElement.dataset.pasta;cab.classList.add('alvo-pasta');return {pasta}}
    if(lista&&lista.dataset.sec===d.lista.dataset.sec&&!lista.closest('.nt-pt-atlas'))d.destino=lista;else d.destino=d.lista;
  }else if(ehEsp){
    d.destino=d.lista;
  }
  const dest=d.pasta?d.lista:d.destino||d.lista,outros=[...dest.children].filter(x=>x!==d.it&&x.matches(d.pasta?'.nt-pt':'.nt-pg-it'));
  if(!outros.length){dest.classList.add('alvo-pasta');return d.pasta?null:{pasta:dest.dataset.pasta}}
  const ref=outros.find(x=>{const r=x.getBoundingClientRect();return d.y<r.top+r.height/2}),alvo=ref||outros[outros.length-1];
  alvo.classList.add(ref?'alvo-antes':'alvo-depois');return {ref:d.pasta?alvo.dataset.pasta:alvo.dataset.pg,depois:!ref,...(!d.pasta&&dest.dataset.sec!=='fix'?{pasta:dest.dataset.pasta}:{})};
}
function ntArrastoFim(aplica){
  if(typeof document!=='undefined')document.removeEventListener('touchmove',ntToqueMoveAtivo,{passive:false});
  const d=NTD;if(!d)return;NTD=null;
  d.it.classList.remove('arrastando');document.querySelectorAll('#nt_lat .alvo-antes,#nt_lat .alvo-depois,#nt_lat .alvo-pasta').forEach(x=>x.classList.remove('alvo-antes','alvo-depois','alvo-pasta'));
  if(d.ativo){ntEngole=true;setTimeout(()=>{ntEngole=false},100);if(aplica&&d.alvo){
    if(d.pasta)ntPastaMove(d.id,d.alvo.ref,d.alvo.depois);
    else{
      const dest=d.destino||d.lista,ehEsp=ntEhEspId(d.id);
      if(ehEsp||dest.querySelector('[data-esp="1"]')){
        const ids=[...dest.querySelectorAll(':scope > .nt-pg-it')].map(el=>el.dataset.pg).filter(x=>x&&x!==d.id);
        let idx=d.alvo.ref?ids.indexOf(d.alvo.ref):ids.length;if(idx<0)idx=ids.length;else if(d.alvo.depois)idx++;
        ids.splice(idx,0,d.id);ntOrdemEspSalva(dest.dataset.pasta||'',ids);
        if(ehEsp)ntLateralPinta();
        else{
          const normIds=ids.filter(x=>!ntEhEspId(x)),pos=normIds.indexOf(d.id);
          const refN=pos>0?normIds[pos-1]:normIds[pos+1]||null;
          ntPaginaMove(d.id,refN,pos>0,d.alvo.pasta);
        }
      }else ntPaginaMove(d.id,d.alvo.ref,d.alvo.depois,d.alvo.pasta);
    }
  }else ntLateralPinta()}
}
document.addEventListener('pointerdown',e=>{
  const it=e.target.closest?.('.nt-pg-it,.nt-pt-cab');if(!it||(e.pointerType==='mouse'&&e.button!==0)||e.target.closest('button:not(.nt-pt-nome),input,select')||(it.closest('.nt-pt-atlas')&&!it.matches('.nt-pt-cab')))return;
  if(e.pointerType!=='mouse')return;
  const pasta=it.matches('.nt-pt-cab'),linha=pasta?it.parentElement:it;
  NTD={it:linha,pasta,id:pasta?linha.dataset.pasta:it.dataset.pg,lista:linha.parentElement,x0:e.clientX,y0:e.clientY,x:e.clientX,y:e.clientY,pid:e.pointerId,ativo:false,alvo:null};
});
document.addEventListener('pointermove',e=>{
  const d=NTD;if(!d||e.pointerId!==d.pid)return;
  if(!d.it.isConnected){NTD=null;return}
  if(!d.ativo){if(Math.hypot(e.clientX-d.x0,e.clientY-d.y0)<5)return;d.ativo=true;d.it.classList.add('arrastando');try{getSelection().removeAllRanges()}catch(x){}}
  e.preventDefault();d.x=e.clientX;d.y=e.clientY;ntArrastoRola(d);d.alvo=ntArrastoMarca();
},{passive:false});
document.addEventListener('pointerup',e=>{if(NTD&&e.pointerId===NTD.pid)ntArrastoFim(true)});
document.addEventListener('pointercancel',e=>{if(NTD&&e.pointerId===NTD.pid)ntArrastoFim(false)});
document.addEventListener('click',e=>{if(ntEngole){ntEngole=false;e.stopPropagation();e.preventDefault()}},true);
document.addEventListener('selectstart',e=>{if(NTD?.ativo)e.preventDefault()});
// 2.13.4: perto da borda da lateral, a lista rola sozinha enquanto arrasta
function ntArrastoRola(d){const lat=document.getElementById('nt_lat');if(!lat)return;const r=lat.getBoundingClientRect();if(d.y<r.top+40)lat.scrollTop-=14;else if(d.y>r.bottom-40)lat.scrollTop+=14}
// 2.13.4: no celular, segurar a página ou a pasta um instante (0,35 s) e arrastar; segurar e soltar sem mover abre o menu da página
let NTT=null;
function ntToqueMoveAtivo(e){
  const t=e.touches[0];if(!t||!NTD?.toque)return;
  e.preventDefault();NTD.x=t.clientX;NTD.y=t.clientY;ntArrastoRola(NTD);NTD.alvo=ntArrastoMarca();
}
document.addEventListener('touchstart',e=>{
  if(e.touches.length!==1)return;const t=e.touches[0],it=e.target.closest?.('#nt_lat .nt-pg-it,#nt_lat .nt-pt-cab');
  if(!it||e.target.closest('button:not(.nt-pt-nome),input,select')||(it.closest('.nt-pt-atlas')&&!it.matches('.nt-pt-cab')))return;
  const pasta=it.matches('.nt-pt-cab'),linha=pasta?it.parentElement:it;
  if(NTT)clearTimeout(NTT.timer);
  NTT={x0:t.clientX,y0:t.clientY,timer:setTimeout(()=>{if(!NTT||!linha.isConnected)return;
    NTD={it:linha,pasta,id:pasta?linha.dataset.pasta:linha.dataset.pg,lista:linha.parentElement,x0:NTT.x0,y0:NTT.y0,x:NTT.x0,y:NTT.y0,pid:'toque',ativo:true,alvo:null,toque:true};
    document.addEventListener('touchmove',ntToqueMoveAtivo,{passive:false});
    linha.classList.add('arrastando');try{navigator.vibrate?.(15);getSelection().removeAllRanges()}catch(x){}},350)};
},{passive:true});
document.addEventListener('touchmove',e=>{
  const t=e.touches[0];if(!t||NTD?.toque)return;
  if(NTT&&Math.hypot(t.clientX-NTT.x0,t.clientY-NTT.y0)>8){clearTimeout(NTT.timer);NTT=null}
},{passive:true});
function ntToqueFim(ok){
  if(NTT){clearTimeout(NTT.timer);NTT=null}
  document.removeEventListener('touchmove',ntToqueMoveAtivo,{passive:false});
  const d=NTD;if(!d?.toque)return;
  const parado=Math.hypot(d.x-d.x0,d.y-d.y0)<8,r=d.it.getBoundingClientRect();
  ntArrastoFim(ok&&!parado);
  if(ok&&parado&&!d.pasta&&d.it.dataset.esp!=='1'&&typeof ntPaginaMenu==='function')ntPaginaMenu(d.id,r.left+12,r.bottom)
}
document.addEventListener('touchend',()=>ntToqueFim(true));document.addEventListener('touchcancel',()=>ntToqueFim(false));

// ===== Painel de atalhos (Ctrl+/): só o que existe de fato na aba =====
const NT_ATALHOS=[
  ['Formatar o texto selecionado (ou o que for digitado)',[[['Ctrl+B'],'Negrito'],[['Ctrl+I'],'Itálico'],[['Ctrl+U'],'Sublinhado'],[['Ctrl+Shift+S'],'Tachado'],
    [['Ctrl+K'],'Link: abre um campo (Enter aplica, Esc cancela, vazio remove)'],[['Ctrl+Shift+H'],'Aplica a cor padrão (★ na paleta de cores); sem padrão, fundo amarelo; de novo, remove'],
    [['**texto**','*texto*','~~texto~~'],'Digitar assim vira negrito, itálico, tachado'],[['Ctrl+clique'],'Abre o link do texto'],[['Barra de cima'],'B I U S, cor/realce (★ marca a cor padrão do Ctrl+Shift+H), frases, histórico e Atalhos (botões acesos = ativo)']]],
  ['Criar blocos',[[['/'],'Menu de blocos: Título 1/2/3, Texto, Toggle, Lista, Lista numerada, Checklist, Citação, Destaque, Divisória, Imagem, Página (↑ ↓ escolhem, Enter aplica, Esc fecha)'],
    [['> '],'Toggle'],[['# ','## ','### '],'Título 1, 2, 3'],[['- ','* ','+ '],'Lista com marcadores'],[['1. '],'Lista numerada'],[['[] '],'Checklist'],[['---'],'Divisória'],
    [['Ctrl+Alt+1/2/3'],'Título 1, 2, 3'],[['Ctrl+Alt+0'],'Texto comum'],[['Ctrl+Shift+8'],'Lista com marcadores'],[['Ctrl+Shift+7'],'Lista numerada'],[['Ctrl+Shift+9'],'Checklist'],[['Ctrl+Shift+B'],'Citação'],[['Alt+A'],'Novo toggle no topo (também o botão +)']]],
  ['Mover e aninhar',[[['Tab'],'Entra no toggle anterior; depois de outro bloco (texto, título, imagem…) recua um nível, como filho dele (no máximo 1 nível abaixo do anterior); em lista, aninha o item. O 1º item de uma lista logo depois de um toggle entra no toggle'],
    [['Shift+Tab'],'Tira um nível de recuo; sem recuo, sai do toggle; em lista, desaninha. Item de lista de nível mais alto dentro de um toggle sai para depois dele'],
    [['⋮⋮'],'Alça à esquerda do bloco: arrastar muda a ordem; clicar/tocar abre Subir, Descer, Entrar, Sair, Apagar'],[['▶'],'Abre/fecha o toggle (o estado fica neste aparelho)'],[['Ctrl+Alt+T'],'Abre/fecha todos os toggles da página'],[['Ctrl+Enter'],'Abre/fecha o toggle onde está o cursor']]],
  ['Selecionar blocos',[[['Arrastar por fora do texto'],'Desenha um retângulo: cada célula (frase, imagem, item de lista) que ele cruza fica selecionada, em qualquer nível; o toggle inteiro só quando passa pela linha do título (no toque não há retângulo)'],[['Delete','Backspace'],'Apaga o grupo de uma vez'],[['Ctrl+C','Ctrl+X'],'Copia ou recorta o grupo'],[['Tab','Shift+Tab'],'O grupo entra no toggle de cima, recua ou sai do toggle (como com o cursor, bloco a bloco quando os níveis são misturados)'],[['⋮⋮'],'Arrastar a alça de um bloco do grupo move o grupo todo'],[['Esc','clique'],'Limpa a seleção']]],
  ['Buscar',[[['Ctrl+F'],'Busca nesta página (na aba Notas): destaca tudo, mostra n/total; Enter e Shift+Enter navegam, Esc fecha; abre os toggles fechados'],[['Alt+K'],'Ir para página (Quick Switcher estilo Notion)'],[['Ctrl+P'],'Busca global em qualquer aba: páginas, questões, flashcards, tarefas, calendário, laudos'],[['Ctrl+K'],'Busca global (dentro do texto das Notas, Ctrl+K continua sendo link)']]],
  ['Lembretes, frases e histórico',[[['@'],'Lembrete: Hoje, Amanhã, dia da semana, dd/mm, dd/mm hh:mm. Vira um chip e uma tarefa do plano; clique no chip para mudar a data; apagar o chip não apaga a tarefa'],[['/ Frase'],'Insere uma frase-padrão salva (filtre digitando, Enter insere)'],[['✚ Frase'],'Salva o texto selecionado como frase-padrão'],[['📋'],'Renomear e apagar frases'],[['🕘 Histórico'],'Versões anteriores (precisa de internet): ver, restaurar a página ou um bloco como edição nova']]],
  ['Imagem',[[['Ctrl+V'],'Cola a imagem no cursor (reduz e envia)'],[['Arrastar arquivo'],'Solta a imagem no texto'],[['/ Imagem'],'Escolhe um arquivo'],[['Duplo clique na imagem'],'Abre a imagem grande (zoom, arrastar, Esc fecha). Backspace/Delete ou o menu do bloco apaga']]],
  ['Páginas',[[['☰'],'Passar o mouse mostra a lista de páginas por cima do texto (some ao sair); clicar fixa, clicar de novo solta. Arrastar a margem direita da lista muda a largura (duplo clique volta ao padrão)'],[['+ Nova página'],'Cria e abre uma página'],[['/ Página'],'Cria uma página e coloca um link para ela no ponto do cursor'],
    [['Clicar na página'],'Abre no painel grande, com o mesmo editor e a mesma barra'],[['Segurar e arrastar'],'Muda a ordem das páginas e das pastas, Atlas incluído (no celular, segure um instante antes de arrastar)'],[['📌'],'Fixa ou desafixa'],[['Esc','✕','clique fora'],'Fecha o painel e salva'],[['↗','Ctrl+clique','clique do meio'],'Abre a página (ou as Notas) em outra aba do navegador: várias páginas ao mesmo tempo, o que se escreve numa aparece na outra'],[['🗑'],'Exclui a página (pede confirmação)']]],
  ['Geral',[[['Ctrl+Z'],'Desfazer'],[['Ctrl+Y','Ctrl+Shift+Z'],'Refazer'],[['Ctrl+/'],'Abre/fecha este painel'],[['Esc'],'Fecha este painel']]],
];
const ntAtalhosAberto=()=>!!document.getElementById('nt_atalhos');
function ntAtalhosAbre(){
  if(ntAtalhosAberto())return;
  const ov=document.createElement('div'),ant=document.activeElement;ov.id='nt_atalhos';ov.className='nt-atalhos';ov.setAttribute('role','dialog');ov.setAttribute('aria-modal','true');ov.setAttribute('aria-label','Atalhos das Notas');
  ov.innerHTML=`<div class="nt-atalhos-c"><div class="nt-atalhos-t"><b>Atalhos e funções das Notas</b><button type="button" aria-label="Fechar">${NT_SVG.x}</button></div><div class="nt-atalhos-l">${NT_ATALHOS.map(([g,l])=>`<h3>${esc(g)}</h3>${l.map(([k,d])=>`<div class="nt-at-r"><span class="nt-at-k">${k.map(x=>`<kbd>${esc(x)}</kbd>`).join(' ')}</span><span>${esc(d)}</span></div>`).join('')}`).join('')}</div></div>`;
  ov.addEventListener('click',e=>{if(e.target===ov||e.target.closest('.nt-atalhos-t button'))ntAtalhosFecha()});
  ov._ant=ant;document.body.appendChild(ov);ov.querySelector('.nt-atalhos-t button').focus();
}
function ntAtalhosFecha(){const ov=document.getElementById('nt_atalhos');if(!ov)return;ov.remove();try{ov._ant?.focus?.()}catch(e){}}
document.addEventListener('keydown',e=>{
  if(tela!=='notas'&&!NP)return;
  if((e.ctrlKey||e.metaKey)&&(e.key==='/'||e.code==='Slash'||e.code==='IntlRo')){e.preventDefault();e.stopPropagation();ntAtalhosAberto()?ntAtalhosFecha():ntAtalhosAbre();return}
  if(e.key!=='Escape')return;
  if(ntSelMenuFecha){e.preventDefault();e.stopPropagation();ntSelMenuFecha();return}
  if(ntAtalhosAberto()){e.preventDefault();e.stopPropagation();ntAtalhosFecha();return}
  const modal=[...document.querySelectorAll('.nt-modal')].pop();if(modal){e.preventDefault();e.stopPropagation();ntModalFecha(modal);return}   // histórico, frases e busca global: Esc fecha a de cima
  if(document.querySelector('.nt-lemb-pop'))return;
  const bs=[NP,NT].find(x=>x?.ed&&x.el?.isConnected&&ntBselPos(x.ed.state).length);if(bs){e.preventDefault();e.stopPropagation();bs.ed.view.dispatch(ntBselMeta(bs.ed.state.tr,[]));return}   // Esc limpa a seleção de blocos
  const bb=[NP,NT].find(x=>x?.buscaEl);if(bb){e.preventDefault();e.stopPropagation();ntBuscaFecha(bb);return}   // Esc fecha a busca da página
  if(NT.atlas&&document.querySelector('.nt-busca')&&NT._atlasMod?.fecharBuscaAtlas){e.preventDefault();e.stopPropagation();NT._atlasMod.fecharBuscaAtlas();return}
  if(e.target.closest?.('.nt-link'))return;   // o campo do link trata o próprio Esc
  if(document.querySelector('.nt-slash'))return;   // o menu "/" trata o Esc
  const pal=document.querySelector('.nt-paleta:not([hidden])');if(pal){e.preventDefault();e.stopPropagation();pal.hidden=true;return}
  if(NTD){e.stopPropagation();ntArrastoFim(false);return}
  if(NP){e.preventDefault();e.stopPropagation();ntPeekFecha();return}   // 1.77: Esc fecha o painel flutuante da página
},true);
// Clicar fora fecha o menu da alça e a paleta de cores.
document.addEventListener('pointerdown',e=>{
  for(const c of [NT,NP,NT._atlasEdAtivo]){
    if(c?.menuEl&&!c.menuEl.hidden&&!e.target.closest?.('.nt-menu-bloco,.nt-alca')){try{if(c.menuEl._popover&&typeof c.menuEl.hidePopover==='function'&&c.menuEl.matches(':popover-open'))c.menuEl.hidePopover()}catch(x){}c.menuEl.hidden=true;c.menuEl._popover=false}
    const pal=c?.barra?.querySelector('.nt-paleta');if(pal&&!pal.hidden&&!e.target.closest?.('.nt-paleta,[data-m="cor"]'))pal.hidden=true;
  }
});
window.addEventListener('beforeunload',()=>ntAntes());
document.addEventListener('visibilitychange',()=>{if(document.hidden)ntAntes()});

/* 1.1.2: no celular a barra das Notas some ao rolar para baixo e volta ao rolar para cima (sem mexer enquanto edita) */
(function(){let y=window.scrollY||0,q=0;window.addEventListener('scroll',()=>{if(q)return;q=requestAnimationFrame(()=>{q=0;const t=document.querySelector('.nt-topo'),n=window.scrollY||0,d=n-y;if(!t||!window.matchMedia('(max-width:600px)').matches){y=n;return}if(Math.abs(d)<6)return;y=n;const ed=document.activeElement&&document.activeElement.closest&&document.activeElement.closest('.nt-ed,[contenteditable="true"]');t.classList.toggle('nt-oculta',d>0&&n>80&&!ed)})},{passive:true})})();

/* 1.84.0: celular — editor focado: barra de abas some e a barra de formatação gruda acima do teclado (visualViewport) */
typeof window!=='undefined'&&typeof matchMedia==='function'&&typeof document!=='undefined'&&document.documentElement&&(function(){
  const mq=matchMedia('(max-width:600px)'),mqKb=matchMedia('(max-width:700px)'),vv=window.visualViewport,R=document.documentElement;
  const campo=el=>!!(el&&el.closest&&el.closest('.nt-ed,[contenteditable="true"],#nt_titulo,input.nt-fr-q,.nt-link-in,.nt-busca-in,#nt_lat_filtro'));
  const kb=()=>{
    if(!vv){document.body.classList.remove('nt-teclado-on');return}
    const ori=innerWidth>innerHeight?'h':'v';
    if(kb._ori!==ori){kb._ori=ori;kb._baseH=innerHeight}
    if(!campo(document.activeElement)||innerHeight>(kb._baseH||0))kb._baseH=Math.max(kb._baseH||0,innerHeight);
    const refH=Math.max(kb._baseH||innerHeight,innerHeight);
    const k=mq.matches?Math.max(0,Math.round(innerHeight-vv.height-vv.offsetTop)):0;
    R.style.setProperty('--kb',k+'px');R.style.setProperty('--navh',mq.matches&&!k?'calc(64px + env(safe-area-inset-bottom,0px))':'0px');
    const tecOn=!!(mqKb.matches&&(refH-vv.height>120)&&campo(document.activeElement)&&document.body.contains(document.activeElement));
    document.body.classList.toggle('nt-teclado-on',tecOn);
  };   // 1.85.0: a barra de abas nunca some; com o teclado do iOS (k>0) ela fica atras dele, no Android (k=0) a formatacao sobe acima dela

  const marca=()=>document.body.classList.toggle('ed-foco',mq.matches&&campo(document.activeElement)&&document.body.contains(document.activeElement)&&!document.activeElement.closest('.nt-pan'));
  let t=0;
  document.addEventListener('focusin',()=>{clearTimeout(t);marca();kb()});
  document.addEventListener('focusout',()=>{clearTimeout(t);t=setTimeout(()=>{const a=document.activeElement;if(a&&a.closest&&a.closest('.nt-barra'))return;marca();kb()},250)});
  if(vv){vv.addEventListener('resize',kb);vv.addEventListener('scroll',kb)}
  mq.addEventListener?.('change',()=>{marca();kb()});
  mqKb.addEventListener?.('change',kb);
})();

// 1.86.0: troca de pagina nas Notas com fade curto (150 ms); respeita prefers-reduced-motion
(function(){
  if(typeof ntPainelAbre!=='function'||typeof matchMedia!=='function')return;
  const orig=ntPainelAbre;let tm=0;
  ntPainelAbre=function(id){
    try{
      const c=document.querySelector('.nt-conteudo');
      if(c&&id&&id!==NT.pagina&&!matchMedia('(prefers-reduced-motion: reduce)').matches){c.classList.remove('nt-troca');void c.offsetWidth;c.classList.add('nt-troca');clearTimeout(tm);tm=setTimeout(()=>document.querySelector('.nt-conteudo')?.classList.remove('nt-troca'),220)}
    }catch(e){}
    return orig.apply(this,arguments);
  };
})();

// Notas 1.42 (depois de notas.js, mesmo escopo): busca na página (Ctrl+F), seleção de blocos por retângulo, lembretes "@", histórico de versões
// pelo GitHub e frases-padrão. Tudo que é só de tela (retângulo, busca, janelas) fica fora do documento, do histórico do editor e do sync.

// ===== Janela simples (histórico, frases, busca global): Esc ou clique fora fecha, foco volta para quem estava =====
function ntModal(classe,html){
  const ov=document.createElement('div'),ant=document.activeElement;ov.className='nt-modal '+classe;ov.setAttribute('role','dialog');ov.setAttribute('aria-modal','true');
  ov.innerHTML=`<div class="nt-modal-c">${html}</div>`;ov._ant=ant;
  ov.addEventListener('mousedown',e=>{if(e.target===ov)ntModalFecha(ov)});
  ov.addEventListener('keydown',e=>{if(e.key==='Escape'){e.preventDefault();e.stopPropagation();ntModalFecha(ov)}});
  document.body.appendChild(ov);return ov;
}
function ntModalFecha(ov){if(!ov||!ov.isConnected)return;ov.remove();ov.aoFechar?.();try{ov._ant?.focus?.()}catch(e){}}

// ===== Ctrl+F nas Notas: busca própria. Destaque por Decoration.inline, contador n/total, Enter/Shift+Enter/↑/↓, ocorrência em toggle fechado o abre =====
const NT_BUSCA_PK=()=>NT.buscaPK||(NT.buscaPK=new TT.pm.state.PluginKey('ntBusca'));
// Sem acento e minúsculas, sempre com o MESMO comprimento do texto (cada caractere vira um só): os índices valem no original.
const NT_NORMA_MAP=new Map();
const ntNorma=s=>{
  const str=String(s);
  if(!/[^\x00-\x7f]/.test(str))return str.toLowerCase();
  return str.replace(/[^\x00-\x7f]/g,ch=>{
    let v=NT_NORMA_MAP.get(ch);
    if(v!==undefined)return v;
    const r=ch.normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase();
    v=r.length===1?r:ch.toLowerCase().length===1?ch.toLowerCase():ch;
    NT_NORMA_MAP.set(ch,v);return v;
  }).toLowerCase();
};
const NT_BUSCA_IDX=new WeakMap();
function ntBuscaIndice(doc){
  let idx=NT_BUSCA_IDX.get(doc);
  if(idx)return idx;
  idx=[];
  doc.descendants((n,pos)=>{
    if(!n.isTextblock)return;
    let txt='';const mapa=[];
    n.forEach((ch,off)=>{const base=pos+1+off;if(ch.isText){for(let i=0;i<ch.text.length;i++)mapa.push(base+i);txt+=ch.text}else{mapa.push(base);txt+='\ufffc'}});
    if(txt)idx.push({h:ntNorma(txt),mapa});
    return false;
  });
  NT_BUSCA_IDX.set(doc,idx);
  return idx;
}
// Ocorrências de q no documento: [{from,to}] (posições do ProseMirror), por bloco de texto; átomos inline contam como 1 caractere.
function ntAchaTexto(doc,q){
  const nq=ntNorma(q),out=[];if(!nq)return out;
  const idx=ntBuscaIndice(doc);
  for(let k=0;k<idx.length;k++){
    const {h,mapa}=idx[k];
    let i=h.indexOf(nq);
    while(i>=0){out.push({from:mapa[i],to:mapa[i+nq.length-1]+1});i=h.indexOf(nq,i+nq.length)}
  }
  return out;
}
function ntBuscaExt(){
  return TT.Extension.create({name:'buscaNotas',addProseMirrorPlugins(){
    const {Plugin}=TT.pm.state,{Decoration,DecorationSet}=TT.pm.view,K=NT_BUSCA_PK();
    return [new Plugin({key:K,
      state:{init:()=>({q:'',sel:0,ms:[],deco:DecorationSet.empty}),apply(tr,v,_a,nw){
        const m=tr.getMeta(K);if(!m&&!tr.docChanged)return v;
        const q=m&&m.q!=null?m.q:v.q;let sel=m&&m.sel!=null?m.sel:v.sel;
        if(!q)return v.q?{q:'',sel:0,ms:[],deco:DecorationSet.empty}:v;
        const ms=(!tr.docChanged&&q===v.q)?v.ms:ntAchaTexto(nw.doc,q);
        if(sel>=ms.length)sel=0;
        let ini=0,fim=ms.length;
        if(ms.length>500){ini=Math.max(0,(sel<0?0:sel)-250);fim=Math.min(ms.length,ini+500);if(fim-ini<500)ini=Math.max(0,fim-500);}
        const decos=[];
        for(let i=ini;i<fim;i++){const x=ms[i];decos.push(Decoration.inline(x.from,x.to,{class:i===sel?'nt-busca-hit atual':'nt-busca-hit'}))}
        return {q,sel,ms,deco:DecorationSet.create(nw.doc,decos)};
      }},
      props:{decorations:s=>K.getState(s).deco}})];
  }});
}
const ntBuscaEstado=c=>c.ed?NT_BUSCA_PK().getState(c.ed.state):null;
// Verifica recursivamente se o JSON guardado de um toggle lazy contém `nq` (concatena nós de texto inline dentro de cada textblock)
function ntJsonContemTexto(cont,nq){
  if(!nq||!cont)return false;
  const INL=new Set(['paragraph','heading','codeBlock','detailsSummary']);
  const blocoTxt=n=>{
    if(!n)return '';
    if(Array.isArray(n))return n.map(blocoTxt).join('\n');
    if(typeof n!=='object')return '';
    if(n.type==='hardBreak')return '\n';
    if(typeof n.text==='string')return n.text;
    const ch=Array.isArray(n.content)?n.content:[];
    if(!ch.length)return '';
    return ch.map(blocoTxt).join(INL.has(n.type)?'':'\n');
  };
  return ntNorma(blocoTxt(cont)).includes(nq);
}
function ntBuscaSet(c,q,sel){
  if(q&&c.lazy?.size){
    const nq=ntNorma(q);
    if(nq){for(const [id,cont] of [...c.lazy.entries()]){if(ntJsonContemTexto(cont,nq))ntLazyExp(c,{id,raso:false})}}
  }
  c.ed.view.dispatch(c.ed.state.tr.setMeta(NT_BUSCA_PK(),{q,sel}))}
function ntBuscaPinta(c){
  const e=ntBuscaEstado(c),n=c.buscaEl?.querySelector('.nt-busca-n');if(!e||!n)return;
  n.textContent=e.q?(e.ms.length?`${e.sel+1}/${e.ms.length}`:'0/0'):'';
  n.dataset.vazio=e.q&&!e.ms.length?'1':'0';
}
// Abre os toggles fechados em volta da ocorrência atual (só estado de tela) e rola até ela.
function ntBuscaMostra(c){
  const e=ntBuscaEstado(c),m=e?.ms[e.sel];if(!m)return;
  if(!c.buscaAbertos)c.buscaAbertos=new Set();
  if(!c.buscaAbertosDom)c.buscaAbertosDom=new Set();
  const $=c.ed.state.doc.resolve(m.from);
  for(let d=$.depth;d>=1;d--)if($.node(d).type.name==='details'){
    const dom=c.ed.view.nodeDOM($.before(d));
    if(dom instanceof Element&&!dom.classList.contains('is-open')){
      ntPoeAberto(dom,true);
      const id=$.node(d).attrs.id;if(id)c.buscaAbertos.add(id);else c.buscaAbertosDom.add(dom);
    }
  }
  const el=c.el.querySelector('.nt-busca-hit.atual');if(el)el.scrollIntoView({block:'center',inline:'nearest'});
}
function ntBuscaFlush(c){
  if(c.buscaTimer){clearTimeout(c.buscaTimer);c.buscaTimer=null;}
  const i=c.buscaEl?.querySelector('input');if(!i)return;
  if(i.value!==(ntBuscaEstado(c)?.q||'')){ntBuscaSet(c,i.value,0);ntBuscaPinta(c);ntBuscaMostra(c);}
}
function ntBuscaVai(c,dir){
  const e=ntBuscaEstado(c);if(!e||!e.ms.length)return;
  ntBuscaSet(c,e.q,(e.sel+dir+e.ms.length)%e.ms.length);ntBuscaPinta(c);ntBuscaMostra(c);
}
function ntBuscaAbre(c){
  if(!c?.ed)return;
  if(!c.buscaEl){
    const b=document.createElement('div');b.className='nt-busca';b.setAttribute('role','search');
    b.innerHTML=`<div class="nt-busca-c"><span class="nt-busca-ico" aria-hidden="true"><svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/></svg></span><input type="text" class="nt-busca-in" placeholder="Buscar na página" aria-label="Buscar nas notas" autocomplete="off" spellcheck="false"><span class="nt-busca-n" aria-live="polite"></span><span class="nt-busca-sep" aria-hidden="true"></span><button type="button" data-b="-1" title="Anterior (↑ ou Shift+Enter)" aria-label="Ocorrência anterior"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="m18 15-6-6-6 6"/></svg></button><button type="button" data-b="1" title="Próxima (↓ ou Enter)" aria-label="Próxima ocorrência"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="m6 9 6 6 6-6"/></svg></button><button type="button" data-b="x" title="Fechar (Esc)" aria-label="Fechar busca"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M18 6 6 18"/><path d="m6 6 12 12"/></svg></button></div>`;
    const i=b.querySelector('input');
    i.addEventListener('input',()=>{
      if(c.buscaTimer){clearTimeout(c.buscaTimer);c.buscaTimer=null;}
      const val=i.value;
      if(!val){ntBuscaSet(c,'',0);ntBuscaPinta(c);return;}
      c.buscaTimer=setTimeout(()=>{c.buscaTimer=null;ntBuscaSet(c,val,0);ntBuscaPinta(c);ntBuscaMostra(c);},100);
    });
    i.addEventListener('keydown',e=>{
      if(e.key==='Enter'){e.preventDefault();ntBuscaFlush(c);ntBuscaVai(c,e.shiftKey?-1:1);}
      else if(e.key==='ArrowDown'){e.preventDefault();ntBuscaFlush(c);ntBuscaVai(c,1);}
      else if(e.key==='ArrowUp'){e.preventDefault();ntBuscaFlush(c);ntBuscaVai(c,-1);}
    });
    b.addEventListener('click',e=>{const bt=e.target.closest('[data-b]');if(!bt)return;if(bt.dataset.b==='x')ntBuscaFecha(c);else{ntBuscaFlush(c);ntBuscaVai(c,+bt.dataset.b);i.focus();}});
    c.el.insertBefore(b,c.el.firstChild);c.buscaEl=b;
  }
  const i=c.buscaEl.querySelector('input'),s=c.ed.state.selection;
  if(!s.empty&&s.to-s.from<=80){const t=c.ed.state.doc.textBetween(s.from,s.to,' ');if(t.trim()){i.value=t;ntBuscaSet(c,t,0);ntBuscaPinta(c);ntBuscaMostra(c)}}
  i.focus();i.select();
}
function ntBuscaLimpaToggles(c){
  if(!c?.ed)return;
  if(!(c.buscaAbertos?.size||c.buscaAbertosDom?.size))return;
  const manter=new Set(),manterDom=new Set();
  const $=c.ed.state.selection.$from;
  for(let d=$.depth;d>=1;d--)if($.node(d).type.name==='details'){
    if($.node(d).attrs.id)manter.add($.node(d).attrs.id);
    const dom=c.ed.view.nodeDOM($.before(d));if(dom instanceof Element)manterDom.add(dom);
  }
  c.el?.querySelectorAll('[data-type="details"]:hover').forEach(dom=>{
    manterDom.add(dom);if(dom.dataset.id)manter.add(dom.dataset.id);
  });
  for(const id of manter)if(c.buscaAbertos?.has(id))ntAbertoSalva(id,true);
  c.el?.querySelectorAll('[data-type="details"]').forEach(dom=>{
    const id=dom.dataset.id;
    const foiAberto=(id&&c.buscaAbertos?.has(id))||c.buscaAbertosDom?.has(dom);
    if(foiAberto&&!manterDom.has(dom)&&!(id&&manter.has(id)))ntPoeAberto(dom,false);
  });
  c.buscaAbertos?.clear();c.buscaAbertosDom?.clear();
}
function ntBuscaFecha(c){
  if(!c?.buscaEl)return;
  if(c.buscaTimer){clearTimeout(c.buscaTimer);c.buscaTimer=null;}
  const b=c.buscaEl;c.buscaEl=null;b.remove();
  if(c.ed){
    try{
      ntBuscaLimpaToggles(c);
      ntBuscaSet(c,'',0);c.ed.commands.focus(null,{scrollIntoView:false});
    }catch(e){}
  }
}
document.addEventListener('keydown',e=>{
  if(!((e.ctrlKey||e.metaKey)&&!e.altKey&&!e.shiftKey&&String(e.key).toLowerCase()==='f'))return;
  if(!NP?.ed&&tela==='notas'&&NT.atlas&&NT._atlasMod?.abrirBuscaAtlas){e.preventDefault();e.stopPropagation();NT._atlasMod.abrirBuscaAtlas();return}
  const c=NP?.ed?NP:(tela==='notas'&&NT.ed&&NT.el?.isConnected?NT:null);if(!c)return;   // fora da aba Notas o Ctrl+F continua do navegador
  e.preventDefault();e.stopPropagation();ntBuscaAbre(c);
},true);

// ===== Seleção de blocos arrastando por fora do texto (como no Notion) =====
// Plugin com estado próprio (posições dos blocos de UM nível: o topo ou o conteúdo de um toggle) + Decoration.node `nt-bsel`. Não usa NodeSelection.
// Editar o documento limpa a seleção (a menos que a própria ação a refaça). Só mouse: no toque não há retângulo (não atrapalha a rolagem).
const NT_BSEL_PK=()=>NT.bselPK||(NT.bselPK=new TT.pm.state.PluginKey('ntBsel'));
const ntBselPos=s=>NT_BSEL_PK().getState(s).pos;
const ntBselMeta=(tr,pos)=>tr.setMeta(NT_BSEL_PK(),{pos});
let NT_BSEL_OBS=null;   // 1.57: quem quiser acompanhar as posições durante uma sequência de transações (Tab bloco a bloco)
const ntBselIntervalos=(doc,pos)=>pos.slice().sort((a,b)=>a-b).map(p=>{const node=doc.nodeAt(p);return {from:p,to:p+node.nodeSize,node}});
function ntBselExt(c){
  return TT.Extension.create({name:'selBlocos',addProseMirrorPlugins(){
    const {Plugin}=TT.pm.state,{Decoration,DecorationSet}=TT.pm.view,K=NT_BSEL_PK();
    const limpa=v=>{if(K.getState(v.state).pos.length)v.dispatch(ntBselMeta(v.state.tr,[]))};
    return [new Plugin({key:K,
      state:{init:()=>({pos:[]}),apply(tr,v){if(NT_BSEL_OBS)NT_BSEL_OBS(tr);const m=tr.getMeta(K);const res=m?{pos:m.pos}:(!tr.docChanged||!v.pos.length)?v:(tr.getMeta('appendedTransaction')||tr.getMeta('ntLazy'))?{pos:v.pos.map(p=>tr.mapping.map(p))}:{pos:[]};if(res!==v&&typeof ntBselBarAtualiza==='function')setTimeout(()=>ntBselBarAtualiza(c),0);return res}},   // (ids, nó final e expansão lazy só acompanham)
      props:{
        decorations(s){const p=K.getState(s).pos;return p.length?DecorationSet.create(s.doc,p.map(x=>Decoration.node(x,x+s.doc.nodeAt(x).nodeSize,{class:'nt-bsel'}))):null},
        handleKeyDown(v,e){
          const p=K.getState(v.state).pos;if(!p.length)return false;
          if(e.key==='Escape'){limpa(v);return true}
          if(e.key==='Delete'||e.key==='Backspace'){ntBselApaga(v,p);return true}
          if(e.key==='Tab'){ntBselTab(c.ed,p,e.shiftKey);return true}
          if(!e.ctrlKey&&!e.metaKey&&!e.altKey&&e.key.length===1)limpa(v);   // digitar volta ao texto normal
          return false;
        },
        handleDOMEvents:{
          copy(v,e){const p=K.getState(v.state).pos;if(!p.length)return false;if(typeof ntCopiaRica==='function'&&ntCopiaRica(c,e,false))return true;ntBselCopia(v,p,e,c);return true},
          cut(v,e){const p=K.getState(v.state).pos;if(!p.length)return false;if(typeof ntCopiaRica==='function'&&ntCopiaRica(c,e,true))return true;ntBselCopia(v,p,e,c);ntBselApaga(v,p);return true},
          mousedown(v,e){
            if(ntCliqueContexto(e)){e.preventDefault();return true}
            if(e.button!==0)return false;
            if(c.selMultiMode&&!e.target.closest?.('.nt-alca,.nt-menu-bloco,.nt-bsel-bar,.nt-seta')){e.preventDefault();return true}
            limpa(v);
            // 1.43 (bug): com um bloco que contém texto (toggle, destaque, citação) selecionado como NÓ, o ProseMirror trata qualquer clique dentro dele como
            // "arrastar o nó selecionado": não dava para selecionar nem arrastar o texto de uma linha de dentro (arrastava o toggle inteiro). Clicar dentro
            // volta a seleção para texto; o bloco inteiro continua arrastável pela alça ⋮⋮.
            const s=v.state.selection;
            if(e.button===0&&s.node&&!s.node.isAtom&&!e.target.closest?.('.nt-seta,.nt-alca')){
              const r=v.posAtCoords({left:e.clientX,top:e.clientY});
              if(r)try{v.dispatch(v.state.tr.setSelection(TT.pm.state.Selection.near(v.state.doc.resolve(r.pos))))}catch(x){}
            }
            return false;
          },
        },
        handleDrop(v,e,_s,moved){
          if(typeof NT_DRAG_BLOCO!=='undefined'&&NT_DRAG_BLOCO){e.preventDefault();e.stopPropagation();return ntExecutaDropEditor(c,e)}
          if(typeof ntEhDragExternoRadio==='function'&&ntEhDragExternoRadio(e)){e.preventDefault();e.stopPropagation();return ntExecutaDropEditor(c,e)}
          if(!c.grupoArrasto||!moved)return false;
          const g=c.grupoArrasto;c.grupoArrasto=null;ntBselSolta(v,e,g);return true;
        },
      }})];
  }});
}
// 1.57: os nós do grupo prontos para copiar/mover: item de lista (que só existe dentro de uma lista) vai embrulhado na lista do pai; itens seguidos da mesma lista, na mesma.
function ntBselNos(doc,rs){
  const out=[];let ult=null;
  for(const r of rs){
    if(!ntEhItem(r.node)){out.push(r.node);ult=null;continue}
    const $=doc.resolve(r.from),lista=$.parent,ini=$.before();
    if(ult&&ult.ini===ini){ult.itens.push(r.node);continue}
    ult={ini,lista,itens:[r.node]};out.push(ult);
  }
  return out.map(x=>x.itens?x.lista.type.create('id' in x.lista.attrs?{...x.lista.attrs,id:null}:x.lista.attrs,x.itens):x);
}
function ntBselCopia(v,pos,e,c){
  const {Slice,Fragment}=TT.pm.model,nodes=ntBselNos(v.state.doc,ntBselIntervalos(v.state.doc,pos));
  const {dom,text}=v.serializeForClipboard(new Slice(Fragment.from(nodes),0,0));
  if(typeof ntPaginaSemMarcadorCopia==='function'&&ntPaginaSemMarcadorCopia(c))ntRemoveMarcadoresHTML(dom);
  e.clipboardData.setData('text/html',dom.innerHTML);e.clipboardData.setData('text/plain',text);e.preventDefault();
}
// Tira o nó de `p`; se o pai ficaria vazio: lista some junto (e a vez do pai dela), toggle/destaque/topo ficam com um parágrafo vazio.
function ntBselRemove(tr,p){
  const doc=tr.doc,n=doc.nodeAt(p),$=doc.resolve(p),pai=$.parent;
  if(pai.childCount>1||pai.type.name==='listItem'||pai.type.name==='taskItem')return void tr.delete(p,p+n.nodeSize);
  if(NT_LISTAS.includes(pai.type.name))return ntBselRemove(tr,$.before());
  tr.replaceWith(p,p+n.nodeSize,doc.type.schema.nodes.paragraph.create());
}
// Apaga o grupo (qualquer nível, de trás para frente para as posições não se mexerem) numa transação só.
function ntBselApaga(v,pos){
  const {state}=v,rs=ntBselIntervalos(state.doc,pos),tr=state.tr;
  for(const r of rs.slice().reverse())ntBselRemove(tr,r.from);
  try{tr.setSelection(TT.pm.state.Selection.near(tr.doc.resolve(Math.min(rs[0].from,tr.doc.content.size)),-1))}catch(e){}
  v.dispatch(ntBselMeta(tr,[]).scrollIntoView());
}
const ntBselPosicoes=(ini,nodes)=>{let p=ini;return nodes.map(n=>{const x=p;p+=n.nodeSize;return x})};
// Tab: o grupo entra no toggle logo acima (vira os últimos filhos dele); sem toggle em cima ganha recuo (1.57, `indent`: no máximo 1 nível abaixo do bloco anterior).
// Shift+Tab: tira o recuo; sem recuo, sai do toggle em que está (vira irmão logo depois dele). Grupo que não é um trecho seguido de blocos do mesmo pai
// (níveis misturados, itens de lista) vai bloco a bloco, com a mesma regra do cursor (`ntAninha`).
function ntBselTab(ed,pos,sai){
  const v=ed.view,{state}=v,doc=state.doc,rs=ntBselIntervalos(doc,pos),$=doc.resolve(rs[0].from),pai=$.parent,idx=$.index();
  const partes=[];   // trechos seguidos de irmãos
  for(const r of rs){const pp=doc.resolve(r.from).parent,u=partes[partes.length-1];if(u&&u.pai===pp&&u.rs[u.rs.length-1].to===r.from)u.rs.push(r);else partes.push({pai:pp,rs:[r]})}
  if(rs.some(r=>ntEhItem(r.node)))return ntBselPorBloco(ed,rs,sai);
  if(partes.length>1){   // níveis misturados: o recuo vale em cada trecho, e a seleção continua
    const ok=sai?rs.some(r=>(r.node.attrs.indent||0)>0):partes.every(u=>{const i=doc.resolve(u.rs[0].from).index(),a=i?u.pai.child(i-1):null;return a&&a.type.name!=='details'&&!NT_LISTAS.includes(a.type.name)});
    if(!ok)return ntBselPorBloco(ed,rs,sai);
    for(const u of partes.slice().reverse())ntBselRecuo(v,u.rs,sai?-1:1,pos);
    return;
  }
  const tr=state.tr,ini=rs[0].from,fim=rs[rs.length-1].to,nodes=rs.map(r=>r.node);let novo,abre=null;
  if(!sai){
    const ant=idx>0?pai.child(idx-1):null;if(!ant)return;
    if(NT_LISTAS.includes(ant.type.name))return ntBselPorBloco(ed,rs,sai);
    if(ant.type.name!=='details')return void ntBselRecuo(v,rs,1,pos);
    const antPos=ini-ant.nodeSize,cont=ant.lastChild,fimC=antPos+ant.nodeSize-2,vazio=cont.childCount===1&&cont.firstChild.type.name==='paragraph'&&!cont.firstChild.content.size;
    tr.delete(ini,fim);   // (depois do ponto de entrada: não o desloca)
    novo=vazio?fimC-cont.firstChild.nodeSize:fimC;
    if(vazio)tr.replaceWith(novo,fimC,nodes);else tr.insert(novo,nodes);
    ntAbertoSalva(ant.attrs.id,true);abre=antPos;const domAntes=v.nodeDOM(antPos);if(domAntes instanceof Element)ntPoeAberto(domAntes,true);
  }else{
    if(rs.some(r=>(r.node.attrs.indent||0)>0))return void ntBselRecuo(v,rs,-1,pos);
    if(pai.type.name!=='detailsContent')return;
    const d1=$.depth-1,detPos=$.before(d1),destino=detPos+$.node(d1).nodeSize,todos=rs.length===pai.childCount;
    tr.insert(destino,nodes);
    if(todos)tr.replaceWith(ini,fim,state.schema.nodes.paragraph.create());else tr.delete(ini,fim);
    novo=destino-(fim-ini)+(todos?2:0);
  }
  try{tr.setSelection(TT.pm.state.Selection.near(tr.doc.resolve(novo+1)))}catch(e){}
  v.dispatch(ntBselMeta(tr,ntBselPosicoes(novo,nodes)).scrollIntoView());
  if(abre!=null){const dom=v.nodeDOM(abre);if(dom instanceof Element)ntPoeAberto(dom,true)}
}
// 1.57: soma `d` (+1/-1) ao recuo dos blocos seguidos `rs` (de um mesmo pai) e dos blocos mais recuados que vêm logo depois deles (os "filhos"); depois
// nenhum bloco fica mais de 1 nível abaixo do anterior (o 1º do pai fica sem recuo). `manter`: posições da seleção que continuam. false = nada mudou.
function ntBselRecuo(v,rs,d,manter){
  const {state}=v,doc=state.doc,$=doc.resolve(rs[0].from),pai=$.parent,i0=$.index(),ini=$.start();
  if(!NT_PAIS.has(pai.type.name))return false;
  const niv=[];pai.forEach(n=>niv.push(n.attrs.indent||0));
  if(d>0&&(!i0||niv[i0]>niv[i0-1]))return false;
  let i1=i0+rs.length-1;const base=niv[i1];while(i1+1<niv.length&&niv[i1+1]>base)i1++;
  const novo=niv.map((x,i)=>i>=i0&&i<=i1?Math.max(0,x+d):x);
  novo[0]=0;for(let i=1;i<novo.length;i++)novo[i]=Math.min(novo[i],novo[i-1]+1);
  const tr=state.tr;let mudou=false;
  pai.forEach((n,off,i)=>{if(novo[i]!==niv[i]){tr.setNodeMarkup(ini+off,undefined,{...n.attrs,indent:novo[i]||null});mudou=true}});
  if(!mudou)return false;
  if(manter)tr.setMeta(NT_BSEL_PK(),{pos:manter});
  v.dispatch(tr.scrollIntoView());return true;
}
function ntBselPorBloco(ed,rs,sai){
  let ps=rs.map(r=>r.from);NT_BSEL_OBS=tr=>{ps=ps.map(p=>tr.mapping.map(p))};
  try{for(let i=0;i<ps.length;i++){const doc=ed.state.doc;if(!doc.nodeAt(ps[i]))continue;const b=ntBlocoPos(doc,ps[i]);if(b&&b.pos===ps[i])ntAninha(ed,b,sai)}}
  finally{NT_BSEL_OBS=null}
}
// Soltar o grupo arrastado pela alça: vai para a fronteira entre blocos do nível onde caiu (topo ou conteúdo de toggle).
function ntBselSolta(v,e,pos){
  const r=v.posAtCoords({left:e.clientX,top:e.clientY});if(!r)return;
  const {state}=v,doc=state.doc,rs=ntBselIntervalos(doc,pos),$=doc.resolve(r.pos);
  let d=$.depth;while(d>0&&$.node(d).type.name!=='detailsContent')d--;
  const cont=$.node(d),inicio=d?$.start(d):0;let dest=inicio+cont.content.size,achou=false;
  cont.forEach((n,off)=>{
    if(achou)return;const dom=v.nodeDOM(inicio+off);if(!(dom instanceof Element))return;
    const b=dom.getBoundingClientRect();if(e.clientY<b.top+b.height/2){dest=inicio+off;achou=true}
  });
  const ini=rs[0].from,fim=rs[rs.length-1].to;if(dest>=ini&&dest<=fim)return;   // soltou em cima de si mesmo
  for(const x of rs)if(dest>x.from&&dest<x.to)return;
  const nodes=ntBselNos(doc,rs),$d=doc.resolve(dest),{Fragment}=TT.pm.model;
  if(!$d.parent.canReplace($d.index(),$d.index(),Fragment.from(nodes)))return;
  const tr=state.tr;
  for(const x of rs.slice().reverse())ntBselRemove(tr,x.from);
  const at=tr.mapping.map(dest);tr.insert(at,nodes);
  try{tr.setSelection(TT.pm.state.Selection.near(tr.doc.resolve(at+1)))}catch(x){}
  v.dispatch(ntBselMeta(tr,ntBselPosicoes(at,nodes)).scrollIntoView());
}
// Retângulo de arrasto. mousedown em margem/fundo (fora de qualquer bloco de texto) começa; as células que ele cruza (ntRubberPos, qualquer nível) ficam selecionadas.
let ntUltPonteiro='mouse',NTR=null;
const ntCliqueContexto=e=>e.button===2||(e.button===0&&e.ctrlKey&&/Mac|iPhone|iPad/.test(navigator.platform));
document.addEventListener('pointerdown',e=>{ntUltPonteiro=e.pointerType},true);
const NT_TEXTO_SEL='p,h1,h2,h3,li,summary,blockquote,hr,img,.nt-img-h,a,button,input,select,textarea,label,[data-type="detailsSummary"],.nt-plink,.nt-callout-c,.nt-lemb,.nt-alca,.nt-menu-bloco,.nt-barra,.nt-slash,.nt-pop,.nt-busca,.nt-modal,.nt-topo,.nt-lat,.nt-pan-topo,.nt-pan-titulo,.nt-atalhos,.nt-seta';
function ntBselCtx(t){
  if(!(t instanceof Element))return null;
  if(NP?.ed)return t.closest('#nt_pan')?NP:null;
  if(tela==='notas'&&NT.ed&&NT.el?.isConnected&&t.closest('main'))return NT;
  return null;
}
// Menu do grupo: mantém o foco e usa o mesmo clipboard rico do teclado.
let ntSelMenuFecha=null;
function ntSelecaoMenu(c,x,y){
  ntSelMenuFecha?.();
  const m=document.createElement('div');m.id='nt_sel_menu';m.className='nt-menu-bloco nt-pg-menu';m.setAttribute('role','menu');m.setAttribute('aria-label','Seleção de blocos');
  m.innerHTML='<button type="button" role="menuitem" data-copia>Copiar</button><button type="button" role="menuitem" data-corta>Recortar</button>';
  const fecha=()=>{m.remove();document.removeEventListener('pointerdown',fora,true);ntSelMenuFecha=null};
  const fora=e=>{if(!m.contains(e.target))fecha()};
  ntSelMenuFecha=fecha;
  m.addEventListener('mousedown',e=>e.preventDefault());
  m.addEventListener('click',e=>{
    const b=e.target.closest('button');if(!b)return;
    ntCopiaRica(c,e,b.hasAttribute('data-corta'));fecha();
  });
  document.body.appendChild(m);
  m.style.left=Math.max(4,Math.min(x,innerWidth-m.offsetWidth-4))+'px';
  m.style.top=Math.max(4,Math.min(y,innerHeight-m.offsetHeight-4))+'px';
  document.addEventListener('pointerdown',fora,true);
}
document.addEventListener('contextmenu',e=>{
  const c=ntBselCtx(e.target);if(!c||!ntBselPos(c.ed.state).length||(!c.el.contains(e.target)&&e.target.closest(NT_TEXTO_SEL)))return;
  e.preventDefault();ntSelecaoMenu(c,e.clientX,e.clientY);
});
document.addEventListener('mousedown',e=>{
  const contexto=ntCliqueContexto(e)&&ntBselCtx(e.target);
  if(contexto&&(contexto.el.contains(e.target)||!e.target.closest(NT_TEXTO_SEL))){e.preventDefault();return}
  if(e.button!==0||ntCliqueContexto(e)||ntUltPonteiro!=='mouse'||NTR)return;
  const t=e.target,c=ntBselCtx(t);if(!c||t.closest(NT_TEXTO_SEL))return;
  const pm=c.el.querySelector('.ProseMirror');if(!pm||t.closest('.nt-ed')&&!pm.contains(t)&&t!==pm&&t.closest('.nt-ed')!==c.el)return;
  e.preventDefault();
  const sc=()=>c===NP?c.el.closest('.nt-pan-corpo'):null,off=()=>({x:sc()?sc().scrollLeft:scrollX,y:sc()?sc().scrollTop:scrollY});
  NTR={c,x0:e.clientX+off().x,y0:e.clientY+off().y,x:e.clientX,y:e.clientY,ativo:false,box:null,raf:0,pos:null,off,sc};
},true);
document.addEventListener('mousemove',e=>{
  const r=NTR;if(!r)return;r.x=e.clientX;r.y=e.clientY;
  if(!r.ativo){const o=r.off();if(Math.hypot(e.clientX-(r.x0-o.x),e.clientY-(r.y0-o.y))<4)return;
    r.ativo=true;r.box=document.createElement('div');r.box.className='nt-rubber';document.body.appendChild(r.box);try{getSelection().removeAllRanges()}catch(x){}}
  e.preventDefault();ntRubberQuadro();
},true);
// Células que o retângulo cruza, em qualquer nível, na ordem do documento (1.57): parágrafo, título, imagem, tabela etc. valem por si; toggle e item
// de lista só entram inteiros (com o que têm dentro) quando o retângulo passa pela linha própria (título / texto do item); senão, cada filho que o
// retângulo cruza entra por si, no nível dele. Toggle fechado não tem filhos visíveis. Nunca entram pai e filho juntos.
function ntRubberPos(v,node,ini,q){
  const out=[],cruza=dom=>{if(!(dom instanceof Element))return false;const b=dom.getBoundingClientRect();return b.width+b.height>0&&b.bottom>=q.T&&b.top<=q.B&&b.right>=q.L&&b.left<=q.R};
  const anda=(no,i0,desde)=>no.forEach((n,off,idx)=>{
    if(idx<desde)return;const p=i0+off,nome=n.type.name;
    if(NT_LISTAS.includes(nome))return anda(n,p+1,0);
    if(nome==='details'){
      if(n.childCount!==2)return;
      if(cruza(v.nodeDOM(p+1)))return void out.push(p);
      const dom=v.nodeDOM(p);if(dom instanceof Element&&dom.classList.contains('is-open'))anda(n.lastChild,p+1+n.firstChild.nodeSize+1,0);
      return;
    }
    if(ntEhItem(n)){
      if(n.firstChild?.type.name==='details'&&n.firstChild.childCount===2){
        const det=n.firstChild;
        if(cruza(v.nodeDOM(p+2)))return void out.push(p);
        const detDom=v.nodeDOM(p+1);
        if(detDom instanceof Element&&detDom.classList.contains('is-open'))anda(det.lastChild,p+2+det.firstChild.nodeSize+1,0);
        return anda(n,p+1,1);
      }
      if(n.firstChild&&!n.firstChild.isTextblock&&!n.firstChild.isAtom)return anda(n,p+1,0);
      if(cruza(v.nodeDOM(p+1)))return void out.push(p);
      return anda(n,p+1,1);
    }
    if(cruza(v.nodeDOM(p)))out.push(p);
  });
  anda(node,ini,0);return out;
}
function ntRubberQuadro(){
  const r=NTR;if(!r||r.raf)return;
  r.raf=requestAnimationFrame(()=>{
    r.raf=0;if(NTR!==r||!r.box)return;
    const s=r.sc(),o=r.off();
    if(r.y<50)(s||window).scrollBy(0,-14);else if(r.y>innerHeight-50)(s||window).scrollBy(0,14);   // rolagem automática perto das bordas
    const o2=r.off(),x0=r.x0-o2.x,y0=r.y0-o2.y,L=Math.min(x0,r.x),T=Math.min(y0,r.y),R=Math.max(x0,r.x),B=Math.max(y0,r.y);
    Object.assign(r.box.style,{left:L+'px',top:T+'px',width:(R-L)+'px',height:(B-T)+'px'});
    const v=r.c.ed.view,pos=ntRubberPos(v,v.state.doc,0,{L,T,R,B});
    if(JSON.stringify(pos)!==JSON.stringify(r.pos)){r.pos=pos;v.dispatch(ntBselMeta(v.state.tr,pos))}
    if(r.y<50||r.y>innerHeight-50)ntRubberQuadro();
  });
}
document.addEventListener('mouseup',()=>{
  const r=NTR;if(!r)return;NTR=null;cancelAnimationFrame(r.raf);r.box?.remove();
  if(r.c.ed){if(!r.ativo)r.c.ed.view.dispatch(ntBselMeta(r.c.ed.view.state.tr,[]));r.c.ed.view.focus()}   // foco no editor: Delete, Ctrl+C e Tab chegam ao plugin
},true);
// Alça ⋮⋮ de um bloco do grupo arrasta o grupo inteiro (chamado pelo dragstart da alça).
function ntBselArrasta(c,e,bloco){
  const p=ntBselPos(c.ed.state);if(!p.length||!bloco||!(typeof ntPosDentroDeBsel==='function'?ntPosDentroDeBsel(c.ed.state.doc,p,bloco.pos):p.includes(bloco.pos)))return false;
  const {Slice,Fragment}=TT.pm.model,v=c.ed.view,nodes=ntBselNos(v.state.doc,ntBselIntervalos(v.state.doc,p));
  c.grupoArrasto=p.slice();v.dragging={slice:new Slice(Fragment.from(nodes),0,0),move:true};
  ntDragEtiqueta(e,`${p.length} blocos`);
  e.dataTransfer.effectAllowed='copyMove';e.dataTransfer.setData('text/plain','');return true;
}

// ===== @lembrete: "@" abre sugestões; o nó inline dataLembrete {iso,hora,tarefaId} é um chip e vira uma tarefa do plano (mesmo id do nó) =====
const NT_DIAS_SEM=['domingo','segunda','terça','quarta','quinta','sexta','sábado'];
const ntLembRot=a=>{
  const h=typeof smHoje==='function'?smHoje():'',am=h?smMais(h,1):'';
  const d=!a.iso?'':a.iso===h?'Hoje':a.iso===am?'Amanhã':a.iso.slice(8,10)+'/'+a.iso.slice(5,7);
  return '🔔 '+d+(a.hora?' '+a.hora:'');
};
// Itens do menu para o que foi digitado depois do "@": [rótulo, subtítulo, iso, hora]. Puro (hoje = AAAA-MM-DD).
function ntLembreteItens(query,hoje){
  let q=ntSemAcento(query).trim(),hora=null;
  const mh=/(?:^|\s)(\d{1,2})(?::(\d{2})|h(\d{2})?)\s*$/.exec(q);
  if(mh){const h=+mh[1],m=+(mh[2]||mh[3]||0);if(h<24&&m<60){hora=String(h).padStart(2,'0')+':'+String(m).padStart(2,'0');q=q.slice(0,mh.index).trim()}}
  const com=(rot,sub,iso)=>[rot+(hora?' '+hora:''),sub,iso,hora];
  const md=/^(\d{1,2})\/(\d{1,2})$/.exec(q);
  if(md){
    const dia=+md[1],mes=+md[2];let ano=+hoje.slice(0,4);
    const iso=a=>String(a).padStart(4,'0')+'-'+String(mes).padStart(2,'0')+'-'+String(dia).padStart(2,'0');
    const valido=a=>{const x=new Date(a,mes-1,dia);return x.getMonth()===mes-1&&x.getDate()===dia};
    if(mes>=1&&mes<=12&&dia>=1&&valido(ano)){if(iso(ano)<hoje&&valido(ano+1))ano++;return [com(String(dia).padStart(2,'0')+'/'+String(mes).padStart(2,'0'),'Data',iso(ano))]}
    return [];
  }
  const out=[];
  if(!q||'hoje'.startsWith(q))out.push(com('Hoje','Hoje',hoje));
  if(!q||'amanha'.startsWith(q))out.push(com('Amanhã','Amanhã',smMais(hoje,1)));
  for(let i=1;i<=7;i++){
    const iso=smMais(hoje,i),nome=NT_DIAS_SEM[smDt(iso).getDay()],n=ntSemAcento(nome);
    if(!q||n.startsWith(q)||(q.length>1&&n.includes(q)))out.push(com(nome[0].toUpperCase()+nome.slice(1),iso.slice(8,10)+'/'+iso.slice(5,7),iso));
  }
  return out;
}
function ntLembrete(){
  const atr=(k,def=null)=>({default:def,parseHTML:el=>el.getAttribute('data-'+k),renderHTML:a=>a[k]?{['data-'+k]:a[k]}:{}});
  return TT.Node.create({name:'dataLembrete',group:'inline',inline:true,atom:true,selectable:true,
    addAttributes(){return {iso:atr('iso'),hora:atr('hora'),tarefaId:atr('tarefaId')}},
    parseHTML(){return [{tag:'span[data-type="data-lembrete"]'}]},
    renderHTML({node,HTMLAttributes}){return ['span',TT.mergeAttributes(HTMLAttributes,{'data-type':'data-lembrete',class:'nt-lemb',role:'button',title:'Mudar a data do lembrete'}),ntLembRot(node.attrs)]},
  });
}
// Chips {tarefaId:'iso|hora'} de uma lista de blocos (JSON do ProseMirror).
function ntLembDe(blocos){
  const m={},v=n=>{if(!n||typeof n!=='object')return;if(n.type==='dataLembrete'&&n.attrs?.tarefaId)m[n.attrs.tarefaId]=(n.attrs.iso||'')+'|'+(n.attrs.hora||'');(n.content||[]).forEach(v)};
  (blocos||[]).forEach(b=>v(b.conteudo));return m;
}
// Ao salvar o documento: chip cuja data/hora mudou desde a versão anterior (inclusive por Ctrl+Z/Ctrl+Y) leva a tarefa junto. Só tarefa que ainda existe; chip sem mudança não mexe (outro aparelho pode ter mudado a tarefa).
function ntLembSincroniza(antes,depois){
  if(!SM.d)return;const a=ntLembDe(antes),d=ntLembDe(depois);
  for(const [id,v] of Object.entries(d)){
    if(a[id]===undefined||a[id]===v)continue;
    const [iso,hora]=v.split('|'),t=SM.d.tarefas.find(x=>x.id===id);
    if(t&&((t.dia!==iso)||((t.hora||'')!==hora)))ntLembTarefa({tarefaId:id,iso,hora:hora||null},'');
  }
}
// Cria ou atualiza a tarefa do lembrete (idempotente: smMudar reaplica no 409). Apagar o chip nunca chama isto.
function ntLembTarefa(a,texto){
  smMudar(d=>{
    let t=d.tarefas.find(x=>x.id===a.tarefaId);
    if(!t){t={id:a.tarefaId,dia:a.iso,texto:texto||'Lembrete',area:'tarefas',feito:false,ordem:100+d.tarefas.filter(x=>x.dia===a.iso).length};d.tarefas.push(t)}
    t.dia=a.iso;
    if(a.hora){t.hora=a.hora;t.lembrete=0}   // mesmo campo "Lembrete: na hora" da aba Tarefas (o app Android lê daí)
    else{delete t.hora;if(t.lembrete===0)t.lembrete=null}
  },'lembrete da nota');
}
function ntLembretePlugin(c){
  return ntSugestao(c,{nome:'lembreteNotas',char:'@',allowSpaces:true,semVazio:true,
    itens:q=>ntLembreteItens(q,smHoje()),
    comando:(editor,range,it)=>{
      const a={iso:it[2],hora:it[3],tarefaId:smId()};
      editor.chain().focus().deleteRange(range).insertContent([{type:'dataLembrete',attrs:a},{type:'text',text:' '}]).run();
      ntLembTarefa(a,editor.state.selection.$from.parent.textContent.trim());   // texto = a linha da nota (sem o chip)
    }});
}
function ntLembreteEdita(c,dom,pos){
  const no=c.ed.state.doc.nodeAt(pos);if(no?.type.name!=='dataLembrete')return;
  document.querySelector('.nt-lemb-pop')?.remove();
  const pop=document.createElement('div');pop.className='nt-pop nt-lemb-pop';
  pop.innerHTML=`<input type="date" aria-label="Data do lembrete" value="${esc(no.attrs.iso||'')}"><input type="time" aria-label="Hora (opcional)" value="${esc(no.attrs.hora||'')}"><button type="button" data-l="ok">OK</button><button type="button" data-l="x" aria-label="Cancelar">${typeof NT_SVG!=='undefined'?NT_SVG.x:'×'}</button>`;
  document.body.appendChild(pop);const r=dom.getBoundingClientRect();
  pop.style.top=Math.min(r.bottom+6,innerHeight-pop.offsetHeight-8)+'px';pop.style.left=Math.max(8,Math.min(r.left,innerWidth-pop.offsetWidth-8))+'px';
  const fecha=()=>pop.remove(),[di,hi]=pop.querySelectorAll('input');
  pop.addEventListener('keydown',e=>{if(e.key==='Escape'){e.stopPropagation();fecha();c.ed.commands.focus()}if(e.key==='Enter')pop.querySelector('[data-l="ok"]').click()});
  pop.addEventListener('click',e=>{
    const b=e.target.closest('[data-l]');if(!b)return;
    if(b.dataset.l==='ok'&&/^\d{4}-\d{2}-\d{2}$/.test(di.value)){
      const a={...no.attrs,iso:di.value,hora:hi.value||null};
      c.ed.view.dispatch(c.ed.state.tr.setNodeMarkup(pos,undefined,a));
      ntLembTarefa(a,c.ed.state.doc.resolve(pos).parent.textContent.trim());
    }
    fecha();c.ed.commands.focus();
  });
  di.focus();
}
document.addEventListener('pointerdown',e=>{if(!e.target.closest?.('.nt-lemb-pop,.nt-lemb'))document.querySelector('.nt-lemb-pop')?.remove()});

// ===== Versões (1.49.1, estilo Notion): lista por dia à direita, gravações seguidas do mesmo aparelho juntas (~10 min),
// página renderizada com o que muda em relação à atual (verde = volta ao restaurar; vermelho riscado = sai). Restaurar = gravação nova.
// Depois dos commits do arquivo da página, "Versões mais antigas" lê o histórico anterior à 1.48 (semana/plano.json), sob demanda.
const ntHistTexto=b=>ntNotionTexto(b?.conteudo||b).replace(/\s+/g,' ').trim();
function ntHistResumo(novo,antigo){
  if(!antigo)return 'versão inicial';
  const A=new Map((antigo.doc?.blocos||[]).map(b=>[b.id,b])),N=new Map((novo.doc?.blocos||[]).map(b=>[b.id,b]));
  const mais=[...N.keys()].filter(k=>!A.has(k)).length,menos=[...A.keys()].filter(k=>!N.has(k)).length,
    edit=[...N.values()].filter(b=>A.has(b.id)&&JSON.stringify(A.get(b.id).conteudo)!==JSON.stringify(b.conteudo)),r=[];
  if(mais)r.push('+'+mais+(mais>1?' blocos':' bloco'));if(menos)r.push('−'+menos+(menos>1?' blocos':' bloco'));
  if(edit.length===1)r.push('editou “'+(ntHistTexto(edit[0]).slice(0,28)||'bloco')+'”');else if(edit.length)r.push('editou '+edit.length+' blocos');
  if(!r.length&&(novo.titulo||'')!==(antigo.titulo||''))r.push('título: “'+(novo.titulo||'Sem título').slice(0,28)+'”');
  return r.join(' · ')||'sem mudança no texto';
}
// Ordem da versão; blocos que só existem na atual entram riscados logo após o vizinho anterior.
function ntHistComparar(versao,atual){
  const V=versao||[],C=atual||[],cv=new Map(C.map(b=>[b.id,b])),vv=new Set(V.map(b=>b.id));
  const out=V.map(b=>({b,tipo:!cv.has(b.id)?'adicionado':JSON.stringify(cv.get(b.id).conteudo)===JSON.stringify(b.conteudo)?'igual':'alterado',atual:cv.get(b.id)}));
  let ant=null;
  for(const b of C){
    if(vv.has(b.id)){ant=b.id;continue}
    let k=ant===null?0:out.findIndex(x=>x.b.id===ant&&x.tipo!=='removido')+1;while(out[k]?.tipo==='removido')k++;
    out.splice(k,0,{b,tipo:'removido'});
  }
  return out;
}
const ntHistDia=d=>{const h=new Date(),o=new Date(h);o.setDate(h.getDate()-1);const ig=(a,b)=>a.toDateString()===b.toDateString();
  return ig(d,h)?'Hoje':ig(d,o)?'Ontem':d.toLocaleDateString('pt-BR',{day:'2-digit',month:'2-digit',...(d.getFullYear()!==h.getFullYear()?{year:'numeric'}:{})})};
const ntHistHora=d=>d.toLocaleTimeString('pt-BR',{hour:'2-digit',minute:'2-digit'});
function ntHistAbre(c=NT){
  const id=c.pagina||'notas';
  const ov=ntModal('nt-hist',`<div class="nt-modal-t"><b>Versões</b><button type="button" class="nt-x" aria-label="Fechar">${typeof NT_SVG!=='undefined'?NT_SVG.x:'×'}</button></div><div class="nt-hist-g"><div class="nt-hist-ver"><div class="nt-hist-bar"><b class="nt-hist-tit">Escolha uma versão</b><span class="nt-hist-leg"><span class="adicionado">volta</span> <span class="removido">sai</span></span><button type="button" class="b" data-restaurar disabled>Restaurar esta versão</button></div><p class="nt-hist-msg" role="status"></p><div class="nt-hist-prev"></div></div><div class="nt-hist-l" aria-label="Lista de versões"><div class="nt-hist-lista"></div><button type="button" class="b s" data-mais>Versões mais antigas</button></div></div>`);
  const lista=ov.querySelector('.nt-hist-lista'),msg=ov.querySelector('.nt-hist-msg'),prev=ov.querySelector('.nt-hist-prev'),rest=ov.querySelector('[data-restaurar]'),mais=ov.querySelector('[data-mais]'),tit=ov.querySelector('.nt-hist-tit');
  const schema=ntSchema(),ser=schema&&TT.pm.model.DOMSerializer.fromSchema(schema);
  let fonte='pagina',pag=0,fim=false,ocupado=false,escolhida=null,visita=0;const itens=[];   // {sha,data,plano,p}
  ov.querySelector('.nt-x').onclick=()=>ntModalFecha(ov);
  const atual=()=>{if(NT.pagina===id&&NT.ed){NT._progFlush?.();return ntBlocos(ntLazyJson(NT),NT.shown||[])}return pgAchar(id)?.doc?.blocos||[]};
  const render=b=>{const el=document.createElement('div');el.className='nt-ed nt-hist-bloco-c';
    try{el.appendChild(ser.serializeNode(schema.nodeFromJSON(b.conteudo)))}catch(e){el.textContent=ntHistTexto(b)}return el};
  const copiar=async(el,t)=>{
    try{if(window.ClipboardItem&&navigator.clipboard?.write)await navigator.clipboard.write([new ClipboardItem({'text/html':new Blob([el.innerHTML],{type:'text/html'}),'text/plain':new Blob([t],{type:'text/plain'})})]);else await navigator.clipboard.writeText(t);msg.textContent='Bloco copiado. Cole na página com Ctrl+V.'}
    catch(e){msg.textContent='Não consegui copiar; selecione o texto e use Ctrl+C.'}
  };
  const mostra=it=>{
    ++visita;escolhida=it;lista.querySelectorAll('.on').forEach(x=>x.classList.remove('on'));it.el?.classList.add('on');
    tit.textContent=it.rotulo||'';prev.replaceChildren();
    const comp=ntHistComparar(it.p.doc?.blocos,atual()),muda=comp.filter(x=>x.tipo!=='igual').length;
    const h=document.createElement('h2');h.className='nt-hist-ptit';h.textContent=it.p.titulo||'Sem título';prev.appendChild(h);
    for(const x of comp){
      const sec=document.createElement('section');sec.className='nt-hist-bloco '+x.tipo;
      if(x.tipo==='alterado'){const r=render(x.atual);r.classList.add('antes');sec.appendChild(r)}
      const el=render(x.b);sec.appendChild(el);
      if(x.tipo!=='removido'&&ntHistTexto(x.b)){const bt=document.createElement('button');bt.type='button';bt.className='b s nt-hist-copia';bt.textContent='Copiar bloco';bt.onclick=()=>copiar(el,el.innerText||ntHistTexto(x.b));sec.appendChild(bt)}
      prev.appendChild(sec);
    }
    msg.textContent=muda?muda+(muda>1?' blocos diferentes':' bloco diferente')+' da versão atual.':'Igual à versão atual.';
    rest.disabled=false;
  };
  const pinta=()=>{   // grupo = mesmo aparelho e mesma fonte, intervalo ≤10 min entre gravações seguidas
    const grupos=[];
    for(const it of itens){const g=grupos.at(-1),u=g?.at(-1);
      if(g&&u.plano===it.plano&&(u.p.aparelhoId||'')===(it.p.aparelhoId||'')&&u.data-it.data<=600000)g.push(it);else grupos.push([it])}
    lista.replaceChildren();let dia='';
    grupos.forEach((g,k)=>{
      const top=g[0],d=ntHistDia(top.data),ant=grupos[k+1]?.[0];
      if(d!==dia){dia=d;const h=document.createElement('div');h.className='nt-hist-dia';h.textContent=d;lista.appendChild(h)}
      top.rotulo=d+' · '+ntHistHora(top.data);
      const resumo=ant?ntHistResumo(top.p,ant.p):fim?'versão inicial':(g.length>1?ntHistResumo(top.p,g.at(-1).p):'');
      const bt=document.createElement('button');bt.type='button';bt.className='nt-hist-it'+(escolhida===top?' on':'');
      bt.innerHTML=`<b>${ntHistHora(top.data)}${g.length>1?` <small>(${g.length} gravações)</small>`:''}</b><small>${esc(resumo)}${top.plano?' · antes da 1.48':''}</small>`;
      bt.onclick=()=>mostra(top);top.el=bt;lista.appendChild(bt);
    });
    mais.hidden=fim;if(!itens.length&&fim)msg.textContent='Nenhuma versão gravada.';
  };
  const carregar=async()=>{
    if(ocupado||fim||!ov.isConnected)return;ocupado=true;mais.disabled=true;msg.textContent='Carregando versões…';let denovo=false;
    try{
      const plano=fonte==='plano',l=await SyncNotas.versoes(id,{pagina:pag+1,plano,porPagina:plano?10:30});pag++;
      if(!plano&&l.length<30){fonte='plano';pag=0;denovo=!l.length}else if(plano&&l.length<10)fim=true;
      const fila=[...l];
      await Promise.all(Array.from({length:4},async()=>{for(let cm;(cm=fila.shift());){
        try{const p=await SyncNotas.versoes(id,{ref:cm.sha,plano});if(p?.doc)itens.push({sha:cm.sha,plano,data:new Date(cm.commit?.author?.date||cm.commit?.committer?.date||0),p})}catch(e){}
      }}));
      itens.sort((a,b)=>(a.plano-b.plano)||(b.data-a.data));
      // o plano mudava a cada tarefa: só fica a versão em que o documento da página mudou
      for(let k=itens.length-1;k>0;k--)if(itens[k].plano&&itens[k-1].plano&&JSON.stringify(itens[k].p.doc)===JSON.stringify(itens[k-1].p.doc))itens.splice(k-1,1);
      msg.textContent='';pinta();
    }catch(e){msg.textContent=e.message}finally{ocupado=false;mais.disabled=false}
    if(denovo)return carregar();
  };
  mais.onclick=carregar;
  ov.querySelector('.nt-hist-l').addEventListener('scroll',e=>{const l=e.currentTarget;if(l.scrollTop+l.clientHeight>=l.scrollHeight-40)carregar()});
  rest.onclick=async()=>{if(!escolhida)return;rest.disabled=true;try{ntAntes();const ok=await SyncNotas.restaurar(id,escolhida.sha,escolhida.plano);if(!ok){msg.textContent='Restauração na fila; aguardando conexão.';return}if(NT.pagina===id)await ntSincroniza();ntModalFecha(ov)}catch(e){msg.textContent=e.message}finally{rest.disabled=false}};
  carregar().then(()=>{if(itens[0]&&ov.isConnected&&!escolhida)mostra(itens[0])});return ov;
}
const ntFrases=()=>Array.isArray(SM.d?.notasFrases)?SM.d.notasFrases:[];
function frGrava(l){
  if(!SM.d)return false;smMudar(d=>{d.notasFrases=l},'frases');return true;
}
const frMuda=fn=>{if(!SM.d)return false;const l=JSON.parse(JSON.stringify(ntFrases()));fn(l);return frGrava(l)};
function frSalva(titulo,texto){
  const t=String(texto||'').trim();if(!t){toast('Selecione o texto da frase.');return false}
  const id=ntNovoId().replace(/^b/,'f');
  return frMuda(l=>l.push({id,titulo:String(titulo||'').trim()||t.slice(0,40),texto:t,atualizado:ntAgora()}));
}
// Texto da frase no cursor: uma linha entra como texto; várias viram parágrafos.
function frInsere(c,f){
  const linhas=String(f.texto).split('\n');
  c.ed.chain().focus().insertContent(linhas.length===1?{type:'text',text:linhas[0]}:linhas.map(l=>({type:'paragraph',...(l?{content:[{type:'text',text:l}]}:{})}))).run();
}
function ntFrasesEscolhe(c){
  const ov=ntModal('nt-frases',`<div class="nt-modal-t"><b>Frases-padrão</b><button type="button" class="nt-x" aria-label="Fechar">${typeof NT_SVG!=='undefined'?NT_SVG.x:'×'}</button></div><input type="text" class="nt-fr-q" placeholder="Filtrar frases" aria-label="Filtrar frases" autocomplete="off"><div class="nt-fr-l" role="listbox"></div>`);
  const q=ov.querySelector('.nt-fr-q'),l=ov.querySelector('.nt-fr-l');let sel=0,it=[];
  const pinta=()=>{
    const n=ntSemAcento(q.value);it=ntFrases().filter(f=>!n||ntSemAcento(f.titulo+' '+f.texto).includes(n));sel=Math.min(sel,Math.max(0,it.length-1));
    l.innerHTML=it.length?it.map((f,i)=>`<button type="button" role="option" class="nt-fr-it${i===sel?' sel':''}" data-i="${i}"><b>${esc(f.titulo)}</b><small>${esc(f.texto.slice(0,120))}</small></button>`).join(''):'<p class="mut">Nenhuma frase. Selecione um texto e use "Frase" na barra para salvar.</p>';
  };
  const poe=f=>{ntModalFecha(ov);frInsere(c,f)};
  q.addEventListener('input',()=>{sel=0;pinta()});
  q.addEventListener('keydown',e=>{
    if(e.key==='ArrowDown'||e.key==='ArrowUp'){e.preventDefault();if(it.length){sel=(sel+(e.key==='ArrowDown'?1:-1)+it.length)%it.length;pinta()}}
    else if(e.key==='Enter'&&it[sel]){e.preventDefault();poe(it[sel])}
  });
  l.addEventListener('click',e=>{const b=e.target.closest('[data-i]');if(b)poe(it[+b.dataset.i])});
  ov.querySelector('.nt-x').onclick=()=>ntModalFecha(ov);pinta();q.focus();
}
// Selecionou texto e clicou "Frase" na barra: pede o título e salva.
function ntFraseSalvaSel(c){
  const s=c.ed.state.selection,texto=s.empty?'':c.ed.state.doc.textBetween(s.from,s.to,'\n','\n').trim();
  if(!texto){toast('Selecione o texto que vai virar frase.');return}
  const ov=ntModal('nt-frases',`<div class="nt-modal-t"><b>Salvar como frase</b><button type="button" class="nt-x" aria-label="Fechar">${typeof NT_SVG!=='undefined'?NT_SVG.x:'×'}</button></div><input type="text" class="nt-fr-q" placeholder="Título da frase" aria-label="Título da frase" maxlength="80" autocomplete="off" value="${esc(texto.slice(0,40))}"><p class="mut nt-fr-prev">${esc(texto.slice(0,300))}</p><div class="row"><button type="button" class="b" data-f="ok">Salvar</button><button type="button" class="b s" data-f="x">Cancelar</button></div>`);
  const q=ov.querySelector('input'),ok=()=>{if(frSalva(q.value,texto)){ntModalFecha(ov);toast('Frase salva. Insira com /Frase.')}};
  q.addEventListener('keydown',e=>{if(e.key==='Enter'){e.preventDefault();ok()}});
  ov.addEventListener('click',e=>{const b=e.target.closest('[data-f]');if(b)b.dataset.f==='ok'?ok():ntModalFecha(ov)});
  ov.querySelector('.nt-x').onclick=()=>ntModalFecha(ov);q.focus();q.select();
}
function ntFrasesGerencia(){
  const ov=ntModal('nt-frases',`<div class="nt-modal-t"><b>Gerenciar frases</b><button type="button" class="nt-x" aria-label="Fechar">${typeof NT_SVG!=='undefined'?NT_SVG.x:'×'}</button></div><div class="nt-fr-l"></div>`),l=ov.querySelector('.nt-fr-l');
  const pinta=()=>{l.innerHTML=ntFrases().length?ntFrases().map(f=>`<div class="nt-fr-g" data-id="${esc(f.id)}"><input type="text" value="${esc(f.titulo)}" maxlength="80" aria-label="Título"><small>${esc(f.texto.slice(0,100))}</small><button type="button" class="b s" data-f="apaga" aria-label="Apagar frase ${esc(f.titulo)}">${typeof NT_SVG!=='undefined'?NT_SVG.trash:'Apagar'}</button></div>`).join(''):'<p class="mut">Nenhuma frase salva ainda.</p>'};
  l.addEventListener('change',e=>{const g=e.target.closest('.nt-fr-g');if(!g||e.target.tagName!=='INPUT')return;const t=e.target.value.trim();if(!t){pinta();return}frMuda(a=>{const f=a.find(x=>x.id===g.dataset.id);if(f){f.titulo=t;f.atualizado=ntAgora()}})});
  l.addEventListener('click',e=>{const b=e.target.closest('[data-f="apaga"]');if(!b)return;const id=b.closest('.nt-fr-g').dataset.id;frMuda(a=>{const i=a.findIndex(x=>x.id===id);if(i>=0)a.splice(i,1)});pinta()});
  ov.querySelector('.nt-x').onclick=()=>ntModalFecha(ov);pinta();
}

// ===== Importação HTML do Notion: ZIP local, documento inerte e construção explícita do JSON =====
const NT_ZIP_MAX=200*1024*1024,NT_IMG_LIM=25*1024*1024,NT_ZIP_ARQS=2000;
function ntZipCrc(b){let c=0xffffffff;for(const v of b){c^=v;for(let k=0;k<8;k++)c=(c>>>1)^((c&1)?0xedb88320:0)}return (c^0xffffffff)>>>0}
function ntZipCaminho(s){
  if(/^[a-z][\w+.-]*:|^[\\/]|\0/i.test(s))throw Error('Caminho inválido no ZIP.');
  const p=[];for(const x of s.replaceAll('\\','/').split('/')){if(x==='..'){if(!p.length)throw Error('Caminho fora do ZIP.');p.pop()}else if(x&&x!=='.')p.push(x)}return p.join('/');
}
// Expansão limitada também DURANTE o deflate: tamanho declarado falso não permite uma bomba ZIP.
async function ntZipLer(bytes,estado={n:0,total:0},prefixo='',nivel=0,cancelado=()=>false){
  if(nivel>5)throw Error('ZIP com muitos níveis de arquivos compactados.');
  const b=bytes instanceof Uint8Array?bytes:new Uint8Array(bytes),d=new DataView(b.buffer,b.byteOffset,b.byteLength),erro=()=>Error('ZIP corrompido ou incompleto.');
  if(b.length>NT_ZIP_MAX)throw Error('O ZIP deve ter no máximo 200 MB.');
  const u16=p=>d.getUint16(p,true),u32=p=>d.getUint32(p,true);let e=-1;
  for(let p=b.length-22;p>=Math.max(0,b.length-65557);p--)if(u32(p)===0x06054b50&&p+22+u16(p+20)===b.length){e=p;break}
  if(e<0)throw erro();
  const n=u16(e+10),tam=u32(e+12),ini=u32(e+16);
  if(n===65535||tam===0xffffffff||ini===0xffffffff||(e>=20&&u32(e-20)===0x07064b50))throw Error('ZIP64 não é suportado. Exporte um ZIP menor.');
  if(u16(e+4)||u16(e+6)||u16(e+8)!==n)throw Error('ZIP dividido em volumes não é suportado.');
  if(ini+tam!==e)throw erro();
  if((estado.n+=n)>NT_ZIP_ARQS)throw Error('O ZIP deve conter no máximo 2.000 arquivos.');
  const entradas=[],nomes=new Set();let p=ini;
  for(let i=0;i<n;i++){
    if(p+46>e||u32(p)!==0x02014b50)throw erro();
    const flags=u16(p+8),metodo=u16(p+10),crc=u32(p+16),comp=u32(p+20),tamanho=u32(p+24),nl=u16(p+28),xl=u16(p+30),cl=u16(p+32),offset=u32(p+42),fim=p+46+nl+xl+cl;
    if(flags&0x2041)throw Error('ZIP cifrado não é suportado. Exporte sem senha.');
    if(![0,8].includes(metodo))throw Error('Método de compactação do ZIP não suportado (use 0 ou 8).');
    if([comp,tamanho,offset].includes(0xffffffff)||u16(p+34)===65535)throw Error('ZIP64 não é suportado.');
    if(fim>e||u16(p+34))throw erro();
    for(let x=p+46+nl;x<p+46+nl+xl;){if(x+4>p+46+nl+xl)throw erro();const tag=u16(x),len=u16(x+2);if(tag===1)throw Error('ZIP64 não é suportado.');x+=4+len;if(x>p+46+nl+xl)throw erro()}
    let nome;try{nome=new TextDecoder('utf-8',{fatal:true}).decode(b.subarray(p+46,p+46+nl))}catch(e){throw Error('Nome de arquivo do ZIP não está em UTF-8.')}
    const caminho=ntZipCaminho(nome);if(!caminho||nomes.has(caminho))throw Error('ZIP contém caminhos vazios ou repetidos.');nomes.add(caminho);
    if(tamanho>NT_IMG_LIM&&/\.(png|jpe?g|gif|webp|bmp|avif|svg)$/i.test(nome))throw Error('Cada imagem deve ter no máximo 25 MB.');
    if((estado.total+=tamanho)>NT_ZIP_MAX)throw Error('O conteúdo descompactado deve ter no máximo 200 MB.');
    if(offset+30>ini||u32(offset)!==0x04034b50)throw erro();
    if(u16(offset+6)!==flags||u16(offset+8)!==metodo||u16(offset+26)!==nl)throw erro();
    if(!(flags&8)&&(u32(offset+14)!==crc||u32(offset+18)!==comp||u32(offset+22)!==tamanho))throw erro();
    const inicio=offset+30+u16(offset+26)+u16(offset+28);
    if(inicio+comp>ini||!b.subarray(offset+30,offset+30+nl).every((v,j)=>v===b[p+46+j]))throw erro();
    for(let x=offset+30+nl;x<inicio;){if(x+4>inicio)throw erro();const tag=u16(x),len=u16(x+2);if(tag===1)throw Error('ZIP64 não é suportado.');x+=4+len;if(x>inicio)throw erro()}
    entradas.push({caminho:prefixo+caminho,diretorio:nome.endsWith('/'),metodo,crc,tamanho,inicio,comp});p=fim;
  }
  if(p!==e)throw erro();
  const out=new Map();
  for(const a of entradas){
    if(cancelado())throw Error('Importação cancelada.');
    let raw=b.subarray(a.inicio,a.inicio+a.comp);
    if(a.metodo===8){
      let leitor;try{leitor=new Blob([raw]).stream().pipeThrough(new DecompressionStream('deflate-raw')).getReader()}catch(e){throw Error('Este navegador não suporta descompactação deflate-raw.')}
      const partes=[];let l=0;
      try{while(true){const r=await leitor.read();if(r.done)break;if(cancelado())throw Error('Importação cancelada.');l+=r.value.length;if(l>a.tamanho||l>NT_ZIP_MAX)throw erro();partes.push(r.value)}}catch(e){await leitor.cancel().catch(()=>{});throw Error(cancelado()?'Importação cancelada.':'ZIP corrompido durante a descompactação.')}
      raw=new Uint8Array(l);let off=0;for(const x of partes){raw.set(x,off);off+=x.length}
    }
    if(raw.length!==a.tamanho||ntZipCrc(raw)!==a.crc)throw erro();
    if(a.diretorio)continue;
    if(/\.zip$/i.test(a.caminho)){
      const interno=await ntZipLer(raw,estado,a.caminho.replace(/\.zip$/i,'')+'/',nivel+1,cancelado);for(const [k,v] of interno){if(out.has(k))throw erro();out.set(k,v)}
    }else{if(out.has(a.caminho))throw erro();out.set(a.caminho,raw)}
  }
  return out;
}
// 1.67: ZIP GRANDE (exportação pesada do Notion, acima de NT_ZIP_MEM). Lê do disco em pedaços (File.slice): só o índice, as páginas HTML e uma imagem por vez
// ficam na memória; vídeos, PDFs e outros anexos nunca são lidos. Aceita ZIP64 e ExportBlock.zip com Part-N.zip dentro. Mesmas defesas do leitor acima
// (caminhos, nomes UTF-8, sem senha, métodos 0/8, CRC, expansão limitada durante o deflate, tamanho declarado conferido).
let NT_ZIP_MEM=200*1024*1024;
const NT_ZIP_HTML_MAX=100*1024*1024,NT_ZIP_HTML_TOTAL=400*1024*1024,NT_ZIP_ARQS_GRANDE=200000,NT_ZIP_ANINHADO_MAX=3*1024*1024*1024;
const ntCrcTab=(()=>{const t=new Uint32Array(256);for(let n=0;n<256;n++){let c=n;for(let k=0;k<8;k++)c=c&1?0xedb88320^(c>>>1):c>>>1;t[n]=c>>>0}return t})();
function ntCrcRapido(b){let c=0xffffffff;for(let i=0;i<b.length;i++)c=ntCrcTab[(c^b[i])&255]^(c>>>8);return (c^0xffffffff)>>>0}
async function ntZipEntradaLe(a,cancelado,limite,comoBlob=false){
  const erro=()=>Error('ZIP corrompido ou incompleto.'),blob=a.blob;
  if(a.tamanho>limite)throw erro();
  const dv=new DataView(await blob.slice(a.offset,a.offset+30).arrayBuffer());
  if(dv.byteLength<30||dv.getUint32(0,true)!==0x04034b50||dv.getUint16(6,true)!==a.flags||dv.getUint16(8,true)!==a.metodo)throw erro();
  const inicio=a.offset+30+dv.getUint16(26,true)+dv.getUint16(28,true);
  if(inicio+a.comp>blob.size)throw erro();
  const fatia=blob.slice(inicio,inicio+a.comp);
  if(a.metodo===0){if(a.comp!==a.tamanho)throw erro();if(comoBlob)return fatia}
  const partes=[];let l=0;
  if(a.metodo===0)partes.push(new Uint8Array(await fatia.arrayBuffer()));
  else{
    let leitor;try{leitor=fatia.stream().pipeThrough(new DecompressionStream('deflate-raw')).getReader()}catch(e){throw Error('Este navegador não suporta descompactação deflate-raw.')}
    try{while(true){const r=await leitor.read();if(r.done)break;if(cancelado())throw Error('Importação cancelada.');l+=r.value.length;if(l>a.tamanho)throw erro();partes.push(r.value)}}
    catch(e){await leitor.cancel().catch(()=>{});throw Error(cancelado()?'Importação cancelada.':'ZIP corrompido durante a descompactação.')}
  }
  if(a.metodo===0)l=partes[0].length;
  if(l!==a.tamanho)throw erro();
  if(comoBlob)return new Blob(partes);
  const raw=new Uint8Array(l);let off=0;for(const x of partes){raw.set(x,off);off+=x.length}
  if(ntCrcRapido(raw)!==a.crc)throw erro();
  return raw;
}
async function ntZipAbre(blob,prefixo='',nivel=0,cancelado=()=>false,estado={n:0},entradas=new Map()){
  if(nivel>5)throw Error('ZIP com muitos níveis de arquivos compactados.');
  const erro=()=>Error('ZIP corrompido ou incompleto.');
  const ler=async(a,b)=>{if(a<0||b>blob.size||a>b)throw erro();return new Uint8Array(await blob.slice(a,b).arrayBuffer())};
  const cauda=await ler(Math.max(0,blob.size-65557),blob.size),d0=new DataView(cauda.buffer);let e=-1;
  for(let p=cauda.length-22;p>=0;p--)if(d0.getUint32(p,true)===0x06054b50&&p+22+d0.getUint16(p+20,true)===cauda.length){e=p;break}
  if(e<0)throw erro();
  if(d0.getUint16(e+4,true)||d0.getUint16(e+6,true))throw Error('ZIP dividido em volumes não é suportado.');
  let n=d0.getUint16(e+10,true),tam=d0.getUint32(e+12,true),ini=d0.getUint32(e+16,true);const eocd=blob.size-cauda.length+e;
  if(n===0xffff||tam===0xffffffff||ini===0xffffffff){
    const dl=new DataView((await ler(eocd-20,eocd)).buffer);if(dl.getUint32(0,true)!==0x07064b50)throw erro();
    const p64=Number(dl.getBigUint64(8,true)),dr=new DataView((await ler(p64,p64+56)).buffer);if(dr.getUint32(0,true)!==0x06064b50)throw erro();
    n=Number(dr.getBigUint64(32,true));tam=Number(dr.getBigUint64(40,true));ini=Number(dr.getBigUint64(48,true));
    if(!Number.isSafeInteger(n+tam+ini)||ini+tam!==p64)throw erro();
  }else if(ini+tam!==eocd)throw erro();
  if((estado.n+=n)>NT_ZIP_ARQS_GRANDE)throw Error('O ZIP tem arquivos demais (máximo 200.000).');
  const cd=await ler(ini,ini+tam),d=new DataView(cd.buffer),nomes=new Set(),aninhados=[];let p=0;
  for(let i=0;i<n;i++){
    if(p+46>cd.length||d.getUint32(p,true)!==0x02014b50)throw erro();
    const flags=d.getUint16(p+8,true),metodo=d.getUint16(p+10,true),crc=d.getUint32(p+16,true),nl=d.getUint16(p+28,true),xl=d.getUint16(p+30,true),cl=d.getUint16(p+32,true),fim=p+46+nl+xl+cl;
    let comp=d.getUint32(p+20,true),tamanho=d.getUint32(p+24,true),offset=d.getUint32(p+42,true);
    if(fim>cd.length||d.getUint16(p+34,true))throw erro();
    if(flags&0x2041)throw Error('ZIP cifrado não é suportado. Exporte sem senha.');
    if(![0,8].includes(metodo))throw Error('Método de compactação do ZIP não suportado (use 0 ou 8).');
    for(let x=p+46+nl;x<p+46+nl+xl;){
      if(x+4>p+46+nl+xl)throw erro();const tag=d.getUint16(x,true),len=d.getUint16(x+2,true);
      if(tag===1){let q=x+4;if(tamanho===0xffffffff){tamanho=Number(d.getBigUint64(q,true));q+=8}if(comp===0xffffffff){comp=Number(d.getBigUint64(q,true));q+=8}if(offset===0xffffffff){offset=Number(d.getBigUint64(q,true));q+=8}}
      x+=4+len;if(x>p+46+nl+xl)throw erro();
    }
    let nome;try{nome=new TextDecoder('utf-8',{fatal:true}).decode(cd.subarray(p+46,p+46+nl))}catch(x){throw Error('Nome de arquivo do ZIP não está em UTF-8.')}
    const caminho=ntZipCaminho(nome);if(!caminho||nomes.has(caminho))throw Error('ZIP contém caminhos vazios ou repetidos.');nomes.add(caminho);
    if(!nome.endsWith('/')){
      if(![comp,tamanho,offset].every(Number.isSafeInteger))throw erro();
      const a={blob,metodo,crc,comp,tamanho,offset,flags};
      if(/\.zip$/i.test(caminho))aninhados.push([caminho,a]);else{if(entradas.has(prefixo+caminho))throw erro();entradas.set(prefixo+caminho,a)}
    }
    p=fim;
  }
  if(p!==cd.length)throw erro();
  for(const [caminho,a] of aninhados){
    if(cancelado())throw Error('Importação cancelada.');
    await ntZipAbre(await ntZipEntradaLe(a,cancelado,NT_ZIP_ANINHADO_MAX,true),prefixo+caminho.replace(/\.zip$/i,'')+'/',nivel+1,cancelado,estado,entradas);
  }
  return entradas;
}
function ntNotionRef(base,ref){
  if(!ref||/^[a-z][\w+.-]*:|^[\\/]/i.test(ref))return '';
  try{return ntZipCaminho(base.slice(0,base.lastIndexOf('/')+1)+decodeURIComponent(ref.split(/[?#]/)[0]))}catch(e){return ''}
}
const ntNotionNome=s=>s.split('/').pop().replace(/\.html?$/i,'').replace(/[ _-]?[a-f0-9]{32}$/i,'').trim()||'Página importada';
const ntNotionId=s=>{const m=String(s||'').match(/(?:^|[^a-f0-9])([a-f0-9]{8}-?[a-f0-9]{4}-?[a-f0-9]{4}-?[a-f0-9]{4}-?[a-f0-9]{12})(?=$|[^a-f0-9])/i);return m?m[1].replaceAll('-','').toLowerCase():''};
const ntNotionHash=async raw=>[...new Uint8Array(await crypto.subtle.digest('SHA-256',raw))].map(x=>x.toString(16).padStart(2,'0')).join('');
// Importações anteriores à 1.47 não têm hashes: comparar o JPEG já guardado após a mesma compressão.
async function ntNotionImagensAnteriores(id,checa){
  const fontes=new Set(),mapa=new Map(),visita=n=>{if(n?.type==='image'&&/^\.\/img\/[\w.-]+$/.test(n.attrs?.src||''))fontes.add(n.attrs.src);for(const f of n?.content||[])visita(f)};
  for(const b of pgAchar(id)?.doc?.blocos||[])visita(b.conteudo);
  for(const src of fontes){
    checa();try{
      let r;try{r=await(await caches.open('bcbr-img')).match(src)}catch(e){}
      if(!r)r=await fetch(src,{signal:AbortSignal.timeout(10000)});
      if(r.ok){const raw=await r.arrayBuffer();if(raw.byteLength<=NT_IMG_LIM)mapa.set(await ntNotionHash(raw),src)}
    }catch(e){}checa();
  }return mapa;
}
function ntNotionConverte(html,caminho,paginas=new Map()){
  // DOMParser não injeta nada na página ativa. Nenhum elemento deste documento é adotado no DOM vivo.
  const d=new DOMParser().parseFromString(html,'text/html');
  d.querySelectorAll('script,style,link,meta,base').forEach(e=>e.remove());
  const titulo=(d.querySelector('title')?.textContent||d.querySelector('h1')?.textContent||ntNotionNome(caminho)).trim().replace(/[ _-][a-f0-9]{32}$/i,'').slice(0,200)||ntNotionNome(caminho);
  const imagens=[],cores={gray:'cinza',brown:'marrom',orange:'laranja',yellow:'amarelo',green:'verde',blue:'azul',purple:'roxo',pink:'rosa',red:'vermelho'};let simplificados=0;
  const marcas=(e,ant)=>{
    let ms=[...ant];const add=(type,attrs)=>{ms=ms.filter(m=>m.type!==type);ms.push({type,...(attrs?{attrs}:{})})},tag=e.tagName;
    const tipo={B:'bold',STRONG:'bold',I:'italic',EM:'italic',U:'underline',S:'strike',DEL:'strike',STRIKE:'strike'}[tag];if(tipo)add(tipo);
    let attrs={...(ms.find(m=>m.type==='textStyle')?.attrs||{})};
    if(tag==='CODE')attrs.codigo=true;
    for(const c of e.classList){const m=/^(?:highlight-|block-color-)(gray|brown|orange|yellow|green|blue|purple|pink|red)(_background)?$/.exec(c);if(m)attrs[m[2]?'backgroundColor':'color']=`var(--nt${m[2]?'b':'c'}-${cores[m[1]]})`}
    if(Object.keys(attrs).length)add('textStyle',attrs);
    if(tag==='A'){const href=e.getAttribute('href')?.trim();if(/^(https?:\/\/|mailto:)/i.test(href||'')){try{const u=new URL(href);if(['http:','https:','mailto:'].includes(u.protocol))add('link',{href:u.href,target:'_blank',rel:'noopener noreferrer nofollow'})}catch(e){}}}
    return ms;
  };
  const inline=(n,ms=[])=>{
    if(n.nodeType===3){const text=n.textContent.replace(/[\r\n\t]+/g,' ');return text?[{type:'text',text,...(ms.length?{marks:ms}:{})}]:[]}
    if(n.nodeType!==1||['SCRIPT','STYLE','IFRAME','IMG','INPUT'].includes(n.tagName))return [];
    if(n.classList.contains('equation')){simplificados++;return n.textContent?[{type:'text',text:n.textContent}]:[]}
    const m=marcas(n,ms);if(n.tagName==='BR')return [{type:'text',text:'\n',...(m.length?{marks:m}:{})}];
    return [...n.childNodes].flatMap(c=>inline(c,m));
  };
  const par=(e,ms)=>({type:'paragraph',content:inline(e,ms)}),naoVazio=a=>a.length?a:[ntPar('')];
  const blocos=(pai,ms=[])=>{
    const out=[];let linha=[];const flush=()=>{if(linha.some(n=>n.text?.trim()))out.push({type:'paragraph',content:linha});linha=[]};
    for(const e of pai.childNodes){
      if(e.nodeType===3){linha.push(...inline(e,ms));continue}if(e.nodeType!==1)continue;
      const tag=e.tagName,m=marcas(e,ms);if(['SCRIPT','STYLE','INPUT'].includes(tag))continue;
      if(['SPAN','STRONG','B','EM','I','U','S','DEL','CODE','BR','A'].includes(tag)){
        if(e.querySelector('img')){flush();out.push(...blocos(e,m));continue} // exportação real: figure > a > img
        const pg=tag==='A'&&paginas.get(ntNotionRef(caminho,e.getAttribute('href')));if(pg){flush();out.push({type:'paginaLink',attrs:{pagina:pg}})}else linha.push(...inline(e,ms));continue;
      }
      flush();
      if(tag==='H1'&&e.classList.contains('page-title'))continue;
      if(tag==='DETAILS'){
        const sum=[...e.children].find(c=>c.tagName==='SUMMARY'),content=blocos(e,m);
        out.push({type:'details',attrs:{id:ntNovoId()},content:[{type:'detailsSummary',content:sum?inline(sum,m):[]},{type:'detailsContent',content:naoVazio(content)}]});continue;
      }
      if(tag==='SUMMARY')continue;
      if(tag==='UL'&&e.classList.contains('toggle')){
        for(const li of e.children){if(li.tagName!=='LI')continue;
          if(li.children.length===1&&li.firstElementChild.tagName==='DETAILS'){out.push(...blocos(li,m));continue}
          const f=blocos(li,m),primeiro=f[0]?.type==='paragraph'?f.shift():ntPar('');
          out.push({type:'details',attrs:{id:ntNovoId()},content:[{type:'detailsSummary',content:primeiro.content||[]},{type:'detailsContent',content:naoVazio(f)}]});
        }continue;
      }
      if(tag==='UL'||tag==='OL'){
        const tarefa=e.classList.contains('to-do-list'),items=[...e.children].filter(c=>c.tagName==='LI').map(li=>{
          const cont=blocos(li,marcas(li,m));if(cont[0]?.type!=='paragraph')cont.unshift(ntPar(''));
          return {type:tarefa?'taskItem':'listItem',...(tarefa?{attrs:{checked:!!li.querySelector('input[checked],.checkbox-on')}}:{}),content:cont};
        });if(items.length)out.push({type:tarefa?'taskList':tag==='OL'?'orderedList':'bulletList',...(tag==='OL'?{attrs:{start:Math.max(1,Number(e.getAttribute('start'))||1)}}:{}),content:items});continue;
      }
      if(tag==='IMG'){
        const src=e.getAttribute('src')||'',ref=ntNotionRef(caminho,src),no=ntPar('[imagem não importada: '+(ref?.split('/').pop()||'externa')+']');
        out.push(no);if(ref)imagens.push({no,caminho:ref});else simplificados++;continue;
      }
      if(tag==='TABLE'){   // vira nó de tabela (th = cabeçalho); linhas completadas com células vazias até a largura da maior
        const linhas=[...e.querySelectorAll('tr')].filter(tr=>tr.closest('table')===e).map(tr=>[...tr.children].filter(c=>/^T[DH]$/.test(c.tagName)));
        const larg=Math.max(0,...linhas.map(l=>l.reduce((n,c)=>n+(Math.max(1,parseInt(c.getAttribute('colspan'))||1)),0)));
        if(!larg){continue}
        const cel=(c,hd)=>({type:hd?'tableHeader':'tableCell',attrs:{colspan:1,rowspan:1,colwidth:null},content:[{type:'paragraph',content:inline(c,m).map((n,i,a)=>n.text&&(i===0||i===a.length-1)?{...n,text:i===0?n.text.replace(/^\s+/,''):n.text.replace(/\s+$/,'')}:n).filter(n=>n.text!=='')}]});
        out.push({type:'table',content:linhas.filter(l=>l.length).map(l=>{
          const cs=l.flatMap(c=>{const n=Math.max(1,parseInt(c.getAttribute('colspan'))||1);return [cel(c,c.tagName==='TH'),...Array.from({length:n-1},()=>cel({childNodes:[]},c.tagName==='TH'))]});
          while(cs.length<larg)cs.push(cel({childNodes:[]},false));
          return {type:'tableRow',content:cs}})});continue}
      if(e.classList.contains('equation')||e.classList.contains('collection-content')||e.classList.contains('source')||['IFRAME','OBJECT','EMBED'].includes(tag)){
        simplificados++;const texto=e.textContent.trim();out.push(ntPar(texto||e.getAttribute('title')||'[conteúdo incorporado simplificado]'));continue;
      }
      if(tag==='HR'){out.push({type:'horizontalRule'});continue}
      if(/^H[1-3]$/.test(tag)){out.push({type:'heading',attrs:{level:Number(tag[1])},content:inline(e,ms)});continue}
      if(tag==='P'){const a=e.children.length===1&&e.firstElementChild.tagName==='A'?e.firstElementChild:null,pg=a&&paginas.get(ntNotionRef(caminho,a.getAttribute('href')));out.push(pg?{type:'paginaLink',attrs:{pagina:pg}}:par(e,ms));continue}
      if(tag==='BLOCKQUOTE'||e.classList.contains('callout')){const content=blocos(e,m);out.push({type:tag==='BLOCKQUOTE'?'blockquote':'callout',content:naoVazio(content)});continue}
      out.push(...blocos(e,m));
    }flush();return out;
  };
  const raiz=d.querySelector('.page-body')||d.querySelector('article')||d.body;
  const notionId=ntNotionId(caminho.split('/').pop())||ntNotionId(d.querySelector('article[id],.page[id],body[id]')?.id);
  return {titulo,notionId,doc:{type:'doc',content:naoVazio(blocos(raiz))},imagens,simplificados};
}
function ntNotionEscolhe(alvo=''){
  const i=document.createElement('input');i.type='file';i.accept=alvo?'.zip':'.zip,.html,.htm';i.className='nt-notion-arquivo';i.hidden=true;i.onchange=()=>{const f=i.files[0];i.remove();if(f)ntNotionImporta(f,alvo)};i.oncancel=()=>i.remove();document.body.appendChild(i);i.click();
}
// A origem serve para reconhecer o export e reaproveitar bytes já enviados; não é uma base de sincronização.
// LCS por bloco de topo: âncoras por texto normalizado; entre âncoras, casar pela posição e pelo tipo.
function ntNotionTexto(n){return n?.text||((n?.content||[]).map(ntNotionTexto).join(' '))}
function ntNotionChave(n){
  const texto=ntNotionTexto(n).normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().replace(/\s+/g,' ').trim();
  return n.type+'|'+(texto||n.attrs?.src||JSON.stringify(ntNotionSemIds(n)));
}
function ntNotionSemIds(n){
  if(Array.isArray(n))return n.map(ntNotionSemIds);
  if(!n||typeof n!=='object')return n;
  const o={};for(const [k,v] of Object.entries(n))if(k!=='id'&&k!=='indent')o[k]=ntNotionSemIds(v);return ntCanon(o);   // (1.57: o recuo é das Notas, não vem do Notion)
}
function ntNotionDiff(antes,depois){
  const a=antes.map(b=>ntNotionChave(b.conteudo)),b=depois.map(ntNotionChave),n=a.length,m=b.length;
  if((n+1)*(m+1)>16000000)throw Error('Página grande demais para comparar neste aparelho (limite de 16 milhões de pares de blocos).');
  const l=Array.from({length:n+1},()=>new Uint32Array(m+1));
  for(let i=n-1;i>=0;i--)for(let j=m-1;j>=0;j--)l[i][j]=a[i]===b[j]?1+l[i+1][j+1]:Math.max(l[i+1][j],l[i][j+1]);
  const pares=[];let i=0,j=0;
  while(i<n&&j<m){if(a[i]===b[j]){pares.push([i++,j++])}else if(l[i+1][j]>=l[i][j+1])i++;else j++}
  pares.push([n,m]);const out=[];i=0;j=0;
  const poe=(ant,dep)=>out.push({tipo:!ant?'adicionado':!dep?'removido':ntIgual(ntNotionSemIds(ant.conteudo),ntNotionSemIds(dep))?'igual':'alterado',antes:ant||null,depois:dep||null,aplicar:true});
  for(const [ai,bj] of pares){
    while(i<ai||j<bj){
      if(i<ai&&j<bj&&antes[i].conteudo.type===depois[j].type)poe(antes[i++],depois[j++]);
      else if(i<ai)poe(antes[i++],null);else poe(null,depois[j++]);
    }
    if(ai<n){poe(antes[i++],depois[j++])}
  }
  return out;
}
// Preserva IDs do bloco e dos filhos reconhecidos (inclusive toggles); IDs do export nunca entram na fila como novas identidades do mesmo bloco.
function ntNotionMantemIds(antes,depois){
  const n=JSON.parse(JSON.stringify(depois));
  if(antes?.attrs?.id)n.attrs={...n.attrs,id:antes.attrs.id};
  if(antes?.attrs?.indent&&!n.attrs?.indent)n.attrs={...n.attrs,indent:antes.attrs.indent};   // 1.57: atualizar do Notion não perde o recuo feito aqui
  const usados=new Set(),filhos=antes?.content||[];
  if(n.content)n.content=n.content.map((f,i)=>{
    let j=filhos.findIndex((a,j)=>!usados.has(j)&&ntNotionChave(a)===ntNotionChave(f));
    if(j<0&&filhos[i]?.type===f.type&&!usados.has(i))j=i;
    if(j>=0)usados.add(j);return ntNotionMantemIds(j>=0?filhos[j]:null,f);
  });
  return n;
}
function ntNotionCombina(diff,agora=ntAgora()){
  return diff.flatMap(r=>{
    if(r.tipo==='igual'||!r.aplicar)return r.antes?[r.antes]:[];
    if(!r.depois)return [];
    const conteudo=ntNotionMantemIds(r.antes?.conteudo,r.depois),id=r.antes?.id||ntNovoId();
    conteudo.attrs={...conteudo.attrs,id};return [{id,atualizado:agora,conteudo}];
  });
}
const ntSchema=()=>{if(NT.ed?.state?.schema)return NT.ed.state.schema;if(typeof TT==='undefined')return null;if(!NT._schema){const t=new TT.Editor({extensions:ntExtensoes(NT)});NT._schema=t.schema;t.destroy()}return NT._schema};
function ntNotionAplicar(id,base,diff,origem){
  if(NT.pagina===id&&NT.sujo)ntSalvaDoc();
  const p=pgAchar(id);if(!p||NT.pagina===id&&NT.sujo)throw Error('Não consegui salvar a edição atual. A atualização não foi aplicada.');
  if(!ntIgual(p.doc,base))throw Error('A página mudou durante a revisão. Cancele e compare novamente para incluir essa edição.');
  if(!diff.some(r=>r.tipo!=='igual'&&r.aplicar))return false;
  const agora=ntAgora(),blocos=ntNotionCombina(diff,agora);
  if(!blocos.length)blocos.push(...ntBlocos({content:[ntPar('')]},[],agora));
  const ctx=NT.pagina===id?NT:null,schema=(ctx?.ed||NT.ed)?.state.schema||ntSchema();
  if(!schema)throw Error('Abra as Notas antes de aplicar.');schema.nodeFromJSON(ntDocumento(blocos)).check();
  const copia={...JSON.parse(JSON.stringify(p)),id:ntNovoId().replace(/^b/,'p'),titulo:(p.titulo||'Sem título')+' (antes de atualizar '+new Date().toLocaleDateString('pt-BR',{day:'2-digit',month:'2-digit'})+')',fixada:false,criado:agora,atualizado:agora,ordem:Math.max(0,...ntPaginas().map(p=>+p.ordem||0))+10,copiaDe:id};
  delete copia.origem;
  // Cada página entra na fila própria; o histórico do GitHub também preserva a versão anterior.
  if(!pgMuda(l=>{l.push(copia);const x=l.find(p=>p.id===id);x.doc={v:1,blocos};x.origem={...origem,imagens:{...p.origem?.imagens,...origem.imagens}};x.atualizado=agora}))throw Error('Sem espaço para guardar a cópia de segurança. A atualização não foi aplicada.');
  if(ctx?.ed){ntAplicaNoEditor(ctx,blocos,true);ctx.shown=blocos;ctx.sujo=false;clearTimeout(ctx.timer)}
  return copia.id;
}
function ntNotionRevisa(id,p,resumo){
  if(NT.pagina===id&&NT.sujo)ntSalvaDoc();
  if(NT.pagina===id&&NT.sujo)throw Error('Não consegui salvar a edição atual. Libere espaço antes de comparar.');
  const atual=pgAchar(id);if(!atual)throw Error('Página não encontrada.');
  const base=JSON.parse(JSON.stringify(atual.doc||{v:1,blocos:[]})),conteudo=[...p.doc.content];
  // TrailingNode mantém um parágrafo vazio de edição após imagens/toggles. Não é uma remoção no export.
  const fim=base.blocos?.at(-1)?.conteudo,vazio=n=>n?.type==='paragraph'&&!n.content?.length;
  if(vazio(fim)&&!vazio(conteudo.at(-1)))conteudo.push(fim);
  const diff=ntNotionDiff(base.blocos||[],conteudo);
  const ov=ntModal('nt-notion-diff',`<div class="nt-modal-t"><b>Atualizar do Notion: ${esc(atual.titulo)}</b><button type="button" class="nt-x" aria-label="Fechar">${typeof NT_SVG!=='undefined'?NT_SVG.x:'×'}</button></div><p>Compare com suas edições atuais. Aplicar cria uma cópia da página para desfazer.</p><p role="status">${resumo.enviadas} imagens enviadas; ${resumo.reutilizadas} reutilizadas; ${resumo.falhas} falhas; ${resumo.simplificados} itens simplificados.</p><div class="nt-diff-lista"></div><div class="nt-diff-acoes"><button type="button" class="b" data-tudo>Aplicar tudo</button><button type="button" class="b" data-selecao>Aplicar selecionados</button><button type="button" class="b s" data-cancelar>Cancelar</button></div>`);
  const lista=ov.querySelector('.nt-diff-lista'),schema=ntSchema(),serializer=TT.pm.model.DOMSerializer.fromSchema(schema);
  const mostra=(pai,no,classe,rotulo)=>{
    if(!no)return;const area=document.createElement('div');area.className='nt-diff-versao '+classe;
    const label=document.createElement('b');label.textContent=rotulo;area.appendChild(label);
    const el=document.createElement('div');el.className='nt-ed nt-diff-conteudo';el.appendChild(serializer.serializeNode(schema.nodeFromJSON(no)));area.appendChild(el);pai.appendChild(area);
  };
  diff.forEach((r,i)=>{
    const row=document.createElement('section');row.className='nt-diff-bloco '+r.tipo;row.dataset.i=i;
    const tit=document.createElement('b');tit.textContent={igual:'Sem alteração',adicionado:'Adicionado',removido:'Removido',alterado:'Alterado'}[r.tipo];row.appendChild(tit);
    if(r.tipo!=='adicionado')mostra(row,r.antes.conteudo,r.tipo==='igual'?'':'nt-diff-antes',r.tipo==='igual'?'Atual':'Antes');
    if(r.tipo==='adicionado'||r.tipo==='alterado')mostra(row,r.depois,'nt-diff-depois','Depois');
    if(r.tipo!=='igual'){
      const botoes=document.createElement('div');botoes.innerHTML='<button type="button" class="b s" data-aplicar aria-pressed="true">Aplicar bloco</button> <button type="button" class="b s" data-ignorar aria-pressed="false">Ignorar bloco</button>';row.appendChild(botoes);
    }lista.appendChild(row);
  });
  const fecha=()=>ntModalFecha(ov);ov.querySelector('.nt-x').onclick=fecha;ov.querySelector('[data-cancelar]').onclick=fecha;
  lista.onclick=e=>{
    const b=e.target.closest('[data-aplicar],[data-ignorar]');if(!b)return;
    const row=b.closest('[data-i]'),r=diff[+row.dataset.i];r.aplicar=b.hasAttribute('data-aplicar');row.classList.toggle('ignorado',!r.aplicar);
    row.querySelector('[data-aplicar]').setAttribute('aria-pressed',String(r.aplicar));row.querySelector('[data-ignorar]').setAttribute('aria-pressed',String(!r.aplicar));
  };
  const aplica=tudo=>{try{if(tudo)diff.forEach(r=>r.aplicar=true);const copia=ntNotionAplicar(id,base,diff,p.origem);if(copia){fecha();toast('Página atualizada. A cópia “antes de atualizar” está na lateral.')}else ov.querySelector('[role=status]').textContent='Nenhuma alteração selecionada.'}catch(e){ov.querySelector('[role=status]').textContent=e.message}};
  ov.querySelector('[data-tudo]').onclick=()=>aplica(true);ov.querySelector('[data-selecao]').onclick=()=>aplica(false);
  return {...resumo,diferencas:diff.map(r=>r.tipo)};
}
async function ntNotionImporta(arquivo,alvo=''){
  if(NT.importando){toast('Já existe uma importação em andamento.');return}
  NT.importando=true;let cancelado=false;
  const ov=ntModal('nt-importa','<h3>Importar do Notion</h3><p class="nt-importa-status" role="status">Lendo arquivo…</p><div class="nt-importa-acoes"><button type="button" class="b">Cancelar</button></div>'),status=ov.querySelector('[role=status]'),acoes=ov.querySelector('.nt-importa-acoes');
  ov.aoFechar=()=>{cancelado=true};acoes.querySelector('button').onclick=()=>{cancelado=true;status.textContent='Cancelando…'};
  const checa=()=>{if(cancelado)throw Error('Importação cancelada.')};
  let enviadas=0,falhas=0,simplificados=0,reutilizadas=0;
  try{
    if(alvo){if(!pgAchar(alvo)?.doc){try{const p=await SyncNotas.abrirPagina(alvo);if(NT.pagina===alvo&&!NT.sujo)NT.paginaDados=p}catch(e){}}if(!pgAchar(alvo))throw Error('Página não encontrada.')}
    if(alvo&&!/\.zip$/i.test(arquivo.name))throw Error('Escolha um arquivo .zip para atualizar.');
    const zip=/\.zip$/i.test(arquivo.name);
    if(!zip&&arquivo.size>NT_ZIP_HTML_MAX)throw Error('O arquivo .html deve ter no máximo 100 MB. Exporte o ZIP do Notion.');
    // 1.67: ZIP acima de NT_ZIP_MEM (200 MB) é lido do disco em pedaços; só as páginas HTML e uma imagem por vez entram na memória.
    const grande=zip&&arquivo.size>NT_ZIP_MEM;let indiceGrande=null,arqs;
    if(grande){
      status.textContent='Lendo o índice do ZIP grande…';
      indiceGrande=await ntZipAbre(arquivo,'',0,()=>cancelado);arqs=new Map();let totalHtml=0;
      for(const [k,a] of indiceGrande){
        if(!/\.html?$/i.test(k))continue;
        checa();if((totalHtml+=a.tamanho)>NT_ZIP_HTML_TOTAL||a.tamanho>NT_ZIP_HTML_MAX)throw Error('As páginas HTML do ZIP somam mais de 400 MB. Exporte uma página menor.');
        arqs.set(k,await ntZipEntradaLe(a,()=>cancelado,NT_ZIP_HTML_MAX));
      }
    }else arqs=zip?await ntZipLer(new Uint8Array(await arquivo.arrayBuffer()),undefined,'',0,()=>cancelado):new Map([[arquivo.name,new Uint8Array(await arquivo.arrayBuffer())]]);
    const lerImg=async c=>{
      if(!grande)return arqs.get(c);
      const a=indiceGrande.get(c);if(!a||a.tamanho>NT_IMG_LIM)return null;   // imagem ausente ou acima de 25 MB: não importada (conta como falha), o resto segue
      try{return await ntZipEntradaLe(a,()=>cancelado,NT_IMG_LIM)}catch(e){checa();return null}
    };
    if(!zip&&!/\.html?$/i.test(arquivo.name))throw Error('Escolha um arquivo .zip ou .html.');
    const htmls=[...arqs].filter(([k])=>/\.html?$/i.test(k)).sort(([a],[b])=>a.split('/').length-b.split('/').length||a.localeCompare(b));
    if(!htmls.length)throw Error('Nenhuma página HTML encontrada no arquivo.');
    const ids=new Map(htmls.map(([k])=>[k,ntNovoId().replace(/^b/,'p')]));
    if(alvo){
      ids.clear();
      for(const [k,v] of htmls){const r=ntNotionConverte(new TextDecoder().decode(v),k),p=ntPaginas().filter(p=>p.origem?.tipo==='notion-zip'&&(r.notionId?p.origem.notionId===r.notionId:p.origem.titulo===r.titulo));if(p.length===1)ids.set(k,p[0].id)}
    }
    let pags=htmls.map(([k,v])=>({...ntNotionConverte(new TextDecoder().decode(v),k,ids),id:ids.get(k),caminho:k}));
    if(!alvo&&pags.length>1){
      const jsons=new Map(pags.map(p=>[p.id,JSON.stringify(p.doc)]));
      const prof=p=>p.caminho.split('/').length,minProf=Math.min(...pags.map(prof));
      const refsDe=p=>{const s=jsons.get(p.id)||'';let n=0;for(const o of pags)if(o.id!==p.id&&s.includes(o.id))n++;return n};
      pags.sort((a,b)=>(prof(a)===minProf?0:1)-(prof(b)===minProf?0:1)||refsDe(b)-refsDe(a)||(jsons.get(b.id).length-jsons.get(a.id).length)||prof(a)-prof(b)||a.caminho.localeCompare(b.caminho));
      const raizId=pags[0].id,refs=new Set();
      for(const p of pags){const s=jsons.get(p.id)||'';for(const o of pags)if(o.id!==p.id&&s.includes(o.id))refs.add(o.id)}
      const txtDoc=n=>n?.text||(n?.content||[]).map(txtDoc).join('');
      const vazia=p=>!p.imagens.length&&(p.doc.content?.length||0)<=1&&!txtDoc(p.doc).trim();
      pags=pags.filter(p=>p.id===raizId||refs.has(p.id)||!vazia(p));
    }
    if(alvo){
      const atual=pgAchar(alvo),id=atual.origem?.notionId,candidatas=pags.filter(p=>id?p.notionId===id:ntNorma(p.titulo)===ntNorma(atual.origem?.titulo||atual.titulo));
      let escolhida=candidatas.length===1?candidatas[0]:null;
      if(!escolhida){
        status.textContent='Escolha a página do ZIP que deve atualizar esta página.';
        escolhida=await new Promise(resolve=>{
          const sel=document.createElement('select');sel.setAttribute('aria-label','Página do ZIP');
          pags.forEach((p,i)=>{const op=document.createElement('option');op.value=i;op.textContent=p.titulo+' — '+p.caminho;sel.appendChild(op)});
          const b=document.createElement('button');b.type='button';b.className='b';b.textContent='Comparar página';b.onclick=()=>resolve(pags[+sel.value]);acoes.append(sel,b);
          const cancela=()=>{cancelado=true;resolve(null)};acoes.querySelector('button').onclick=cancela;ov.aoFechar=cancela;
        });checa();acoes.querySelectorAll('select,button:not(:first-child)').forEach(e=>e.remove());
      }
      ids.set(escolhida.caminho,alvo);
      const entrada=htmls.find(([k])=>k===escolhida.caminho);
      pags=[{...ntNotionConverte(new TextDecoder().decode(entrada[1]),entrada[0],ids),id:alvo}];
    }
    if(!grande)for(const p of pags)for(const img of p.imagens){const b=arqs.get(img.caminho);if(b?.length>NT_IMG_LIM)throw Error('Cada imagem deve ter no máximo 25 MB.')}
    let soTexto=false;
    if((navigator.onLine===false||BCBR.semRede)&&pags.some(p=>p.imagens.length)){
      status.textContent='As imagens precisam de conexão. Deseja importar só o texto?';
      soTexto=await new Promise(resolve=>{const b=document.createElement('button');b.type='button';b.className='b';b.textContent='Importar só o texto';b.onclick=()=>{b.remove();resolve(true)};acoes.appendChild(b);const cancela=()=>{cancelado=true;resolve(false)};acoes.querySelector('button').onclick=cancela;ov.aoFechar=cancela});checa();
    }
    const cache=new Map(Object.entries(alvo?pgAchar(alvo).origem?.imagens||{}:{}));let anteriores=null;
    // 1.75.1: se cair/recarregar, importar o MESMO arquivo de novo pula as imagens já enviadas (o lento) e monta tudo igual no fim.
    const chaveRet='nt_imp_ret:'+(alvo||'')+':'+arquivo.name+':'+arquivo.size+':'+(arquivo.lastModified||0);let ret={};
    try{ret=JSON.parse(localStorage.getItem(chaveRet)||'{}')||{}}catch(e){ret={}}
    Object.entries(ret).forEach(([h,src])=>{if(/^\.\/img\/[\w.-]+$/.test(src)&&!cache.has(h))cache.set(h,src)});
    const nRet=Object.keys(ret).length,guardaRet=(h,src)=>{ret[h]=src;try{localStorage.setItem(chaveRet,JSON.stringify(ret))}catch(e){}};
    if(nRet){status.textContent=`Retomando: ${nRet} imagens já enviadas antes serão reaproveitadas…`;await new Promise(r=>setTimeout(r,400))}
    for(let i=0;i<pags.length;i++){
      const p=pags[i];simplificados+=p.simplificados;checa();status.textContent=`Importando… página ${i+1}/${pags.length}, imagem 0/${p.imagens.length}`;
      p.hashes={};
      for(let j=0;j<p.imagens.length;j++){
        checa();status.textContent=`Importando… página ${i+1}/${pags.length}, imagem ${j+1}/${p.imagens.length}`;
        const img=p.imagens[j],raw=await lerImg(img.caminho);checa();
        if(!raw){falhas++;continue}
        try{
          const hash=await ntNotionHash(raw);checa();let src=cache.get(hash);
          if(src&&!/^\.\/img\/[\w.-]+$/.test(src))src=null;
          if(!src&&!soTexto){
            const blob=await ntImgComprime(new Blob([raw]));checa();
            if(alvo){anteriores??=await ntNotionImagensAnteriores(alvo,checa);src=anteriores.get(await ntNotionHash(await blob.arrayBuffer()))}
            if(!src){checa();src='./img/'+await ntImgEnvia(blob,undefined,{cota:true,checa,aviso:t=>{status.textContent=t||`Importando… página ${i+1}/${pags.length}, imagem ${j+1}/${p.imagens.length}`}});enviadas++;guardaRet(hash,src)}else reutilizadas++;
            cache.set(hash,src);
          }else if(src)reutilizadas++;
          else{falhas++;continue}
          p.hashes[hash]=src;Object.keys(img.no).forEach(k=>delete img.no[k]);Object.assign(img.no,{type:'image',attrs:{src}});
        }catch(e){checa();falhas++}
      }
    }
    checa();
    const agora=ntAgora();
    // Validar tudo antes de gravar: sem página parcialmente importada por HTML/ZIP inválido.
    const schema=ntSchema();if(!schema)throw Error('Abra as Notas antes de importar.');
    for(const p of pags){const no=schema.nodeFromJSON(p.doc);no.check();p.doc=no.toJSON();p.origem={tipo:'notion-zip',titulo:p.titulo,importadoEm:agora,...(p.notionId?{notionId:p.notionId}:{}),imagens:p.hashes}}
    if(alvo){try{localStorage.removeItem(chaveRet)}catch(e){}const r=ntNotionRevisa(alvo,pags[0],{enviadas,falhas,simplificados,reutilizadas});ov.aoFechar=null;ntModalFecha(ov);return r}
    const novas=pags.map((p,i)=>({id:p.id,titulo:p.titulo,origem:p.origem,pasta:'',...(i>0?{oculta:true}:{}),fixada:false,ordem:Math.max(0,...ntPaginas().map(p=>+p.ordem||0))+(i+1)*10,criado:agora,atualizado:agora,doc:{v:1,blocos:ntBlocos(p.doc,[],agora)}}));
    if(!pgGrava([...ntPaginas(),...novas]))throw Error('Sem espaço para salvar a importação neste aparelho.');
    try{localStorage.removeItem(chaveRet)}catch(e){}
    status.textContent=`${novas.length} páginas criadas; ${enviadas} imagens enviadas, ${falhas} falhas; ${simplificados} itens simplificados.`;
    acoes.replaceChildren();const fim=document.createElement('button');fim.type='button';fim.className='b';fim.textContent='Concluir';fim.onclick=()=>ntModalFecha(ov);acoes.appendChild(fim);ov.aoFechar=null;await ntPainelAbre(novas[0].id);
    return {paginas:novas.length,enviadas,falhas,simplificados};
  }catch(e){if(ov.isConnected){status.textContent=(cancelado?'Importação cancelada. Nenhuma página criada.':e.message||'Não consegui importar este arquivo.')+(enviadas?` ${enviadas} imagens já foram enviadas: importe o mesmo arquivo de novo para continuar de onde parou.`:'');acoes.replaceChildren();const b=document.createElement('button');b.type='button';b.textContent='Fechar';b.onclick=()=>ntModalFecha(ov);acoes.appendChild(b)}return null}
  finally{NT.importando=false}
}

// ===== 1.67: padronizar "achado + conclusão" (estilo Notas USG/TC) =====
// Em cada toggle de descrição (ex.: Esteatose), as frases soltas viram lista de marcadores e a conclusão (parágrafo com recuo) vira
// sub-marcador DENTRO do item do achado. Só mexe em seções que já têm esse padrão (achado + conclusão recuada), nunca em laudos
// padrão, pareceres, exames, acompanhamentos ou estudos. Idempotente: o que já é lista não é tocado.
const NT_PAD_FORA=/^\s*(laudos?\s+padr|parecer|exames?\b|acompanhar|casos\b|estudos?\b|n[aãAÃ]o\s+conformidades|procedimento|marca[cç][aãAÃ]o)/i;
const ntPadTexto=n=>n?.text||(n?.content||[]).map(ntPadTexto).join('');
function ntPadParagrafos(filhos){
  const out=[];let run=[],conv=0;
  const fecha=()=>{
    if(!run.some(p=>ntPadTexto(p).trim())){out.push(...run);run=[];return}   // só parágrafos vazios: deixa como está
    const raiz=[],pilha=[];
    for(const p of run){
      if(!ntPadTexto(p).trim())continue;
      const lv=Math.min(Math.max(0,+p.attrs?.indent||0),pilha.length),item={type:'listItem',content:[{type:'paragraph',content:p.content}]};
      if(lv===0)raiz.push(item);
      else{const pai=pilha[lv-1];let sub=pai.content[pai.content.length-1];if(sub.type!=='bulletList'){sub={type:'bulletList',content:[]};pai.content.push(sub)}sub.content.push(item)}
      pilha.length=lv;pilha[lv]=item;conv++;
    }
    out.push({type:'bulletList',content:raiz});run=[];
  };
  for(const k of filhos){if(k.type==='paragraph')run.push(k);else{fecha();out.push(k)}}
  fecha();return {filhos:out,conv};
}
function ntPadVisita(n){
  let conv=0;
  const r=x=>{
    if(!x||!Array.isArray(x.content))return x;
    if(x.type==='detailsContent'){const q=ntPadParagrafos(x.content);conv+=q.conv;x={...x,content:q.filhos}}
    return {...x,content:x.content.map(r)};
  };
  const novo=r(n);return {novo,conv};
}
const ntPadTemConclusao=n=>{let ok=false;(function v(x,dentro){if(ok||!x)return;if(x.type==='paragraph'&&dentro&&(+x.attrs?.indent||0)>=1&&ntPadTexto(x).trim()){ok=true;return}for(const f of x.content||[])v(f,dentro||x.type==='detailsContent')})(n,false);return ok};
function ntPadronizaBlocos(blocos,agora=ntAgora()){
  let convertidos=0,secoes=0;
  const out=blocos.map(b=>{
    const n=b.conteudo;
    if(n?.type!=='details'||NT_PAD_FORA.test(ntPadTexto(n.content?.[0]))||!ntPadTemConclusao(n))return b;
    const {novo,conv}=ntPadVisita(n);if(!conv)return b;
    convertidos+=conv;secoes++;return {...b,atualizado:agora,conteudo:novo};
  });
  return {blocos:out,convertidos,secoes};
}
function ntPadroniza(id){
  if(NT.pagina===id&&NT.sujo)ntSalvaDoc();
  const p=pgAchar(id);if(!p?.doc?.blocos?.length){toast('Abra a página antes de padronizar.');return null}
  if(NT.pagina===id&&NT.sujo){toast('Não consegui salvar a edição atual. Nada foi alterado.');return null}
  const r=ntPadronizaBlocos(p.doc.blocos);
  if(!r.convertidos){toast('Nada para padronizar: os achados já estão em lista.');return r}
  const schema=ntSchema();if(!schema){toast('Abra as Notas antes de padronizar.');return null}
  try{for(const b of r.blocos)schema.nodeFromJSON(b.conteudo).check()}catch(e){toast('A padronização geraria um documento inválido. Nada foi alterado.');return null}
  const agora=ntAgora();
  if(!pgMuda(l=>{const x=l.find(q=>q.id===id);x.doc={v:1,blocos:r.blocos};x.atualizado=agora})){toast('Sem espaço para salvar a padronização neste aparelho.');return null}
  if(NT.pagina===id&&NT.ed){ntAplicaNoEditor(NT,r.blocos,true);NT.shown=r.blocos;NT.sujo=false;clearTimeout(NT.timer)}
  toast(`Padronizado: ${r.convertidos} frases em ${r.secoes} seções. Ctrl+Z desfaz; Versões guarda a anterior.`);return r;
}

// ===== Quick Switcher de páginas (Ctrl+Shift+K): salto rápido estilo Notion =====
function ntQuickSwitcher(){
  if(document.querySelector('.nt-qs'))return;
  const ov=ntModal('nt-frases nt-qs',`<div class="nt-modal-t"><b>Ir para página</b><button type="button" class="nt-x" aria-label="Fechar">${typeof NT_SVG!=='undefined'?NT_SVG.x:'×'}</button></div><input type="text" class="nt-fr-q" placeholder="Buscar página ou pasta… (Alt+K)" aria-label="Buscar página ou pasta" autocomplete="off"><div class="nt-fr-l" role="listbox"></div>`);
  const q=ov.querySelector('.nt-fr-q'),l=ov.querySelector('.nt-fr-l');let sel=0,it=[];
  const pastas=new Map(ntPastas().map(f=>[f.id,f.titulo]));
  const todas=()=>{
    const ps=[...ntPaginas()].sort((a,b)=>(NT.pagina===b.id)-(NT.pagina===a.id)||Number(!!b.fixada)-Number(!!a.fixada)||ntPgOrdem(a,b));
    return ps.map(p=>({...p,pastaNome:pastas.get(ntPastaDa(p))||''}));
  };
  const pinta=()=>{
    const raw=q.value.trim(),n=ntSemAcento(raw);
    const lista=todas().filter(p=>!n||ntSemAcento((p.titulo||'Sem título')+' '+p.pastaNome).includes(n));
    it=lista.map(p=>({tipo:'pg',p}));
    if(raw&&!lista.some(p=>ntSemAcento(p.titulo)===n))it.push({tipo:'cria',titulo:raw});
    sel=Math.min(sel,Math.max(0,it.length-1));
    l.innerHTML=it.length?it.map((x,i)=>{
      if(x.tipo==='cria')return `<button type="button" role="option" class="nt-fr-it${i===sel?' sel':''}" data-i="${i}"><b>＋ Criar página "${esc(x.titulo)}"</b><small>Nova página nas Notas</small></button>`;
      const p=x.p,icF=typeof NT_SVG!=='undefined'?NT_SVG.folder+' ':'',icP=typeof NT_SVG!=='undefined'?NT_SVG.pin+' ':'',icDoc=typeof NT_SVG!=='undefined'?NT_SVG.file+' ':'',sub=[p.pastaNome?`${icF}${esc(p.pastaNome)}`:'',p.fixada?`${icP}Fixada`:'',p.oculta?'Atlas':'',NT.pagina===p.id?'● Aberta':''].filter(Boolean).join(' · ');
      return `<button type="button" role="option" class="nt-fr-it${i===sel?' sel':''}" data-i="${i}"><b>${icDoc}${esc(p.titulo||'Sem título')}</b>${sub?`<small>${sub}</small>`:''}</button>`;
    }).join(''):'<p class="mut">Nenhuma página encontrada.</p>';
  };
  const abre=x=>{
    ntModalFecha(ov);
    if(x.tipo==='cria'){
      const id=ntPaginaCria();
      if(id){pgMuda(ls=>{const p=ls.find(u=>u.id===id);if(p)p.titulo=x.titulo});if(typeof ir==='function'&&tela!=='notas')ir('notas');ntPainelAbre(id)}
      return;
    }
    if(typeof ir==='function'&&tela!=='notas')ir('notas');
    ntPainelAbre(x.p.id);
  };
  q.addEventListener('input',()=>{sel=0;pinta()});
  q.addEventListener('keydown',e=>{
    if(e.key==='ArrowDown'||e.key==='ArrowUp'){e.preventDefault();if(it.length){sel=(sel+(e.key==='ArrowDown'?1:-1)+it.length)%it.length;pinta();l.querySelector('.sel')?.scrollIntoView({block:'nearest'})}}
    else if(e.key==='Enter'&&it[sel]){e.preventDefault();abre(it[sel])}
  });
  l.addEventListener('click',e=>{const b=e.target.closest('[data-i]');if(b&&it[+b.dataset.i])abre(it[+b.dataset.i])});
  ov.querySelector('.nt-x').onclick=()=>ntModalFecha(ov);pinta();q.focus();
}
if(typeof document!=='undefined')document.addEventListener('keydown',e=>{
  if(e.altKey&&!e.ctrlKey&&!e.metaKey&&!e.shiftKey&&String(e.key).toLowerCase()==='k'){
    e.preventDefault();ntQuickSwitcher();
  }
});


// Página "Preliminares" (1.50.0): laudos preliminares x definitivos lidos em tempo de execução do repo PRIVADO arturaragao/laudos-tutu-dados
// (contrato: Ditado-Laudos-ui/docs/robo-pacs-novo/FORMATO-PARES.md). Nada desses dados fica no repo do app nem no cache do SW.
// Índice primeiro (preliminares/indice.json + lidos.json); cada par (preliminares/pares/<acesso>.json) só ao abrir o toggle do acesso.
const PRL_REPO='arturaragao/laudos-tutu-dados',PRL_LS='bcbr_gh_token_dados',PRL_ORDEM=['Tomografia','Ultrassom','Ressonância','Radiografia','Mamografia','Outros'];
const PRL={itens:null,lidos:{},espaco:null,pares:{},estado:{},erro:'',carregando:false,etag:'',filtro:{texto:'',de:'',ate:'',so:''},semChave:false,
  modo:(()=>{try{return localStorage.getItem('bcbr_prl_modo')==='exame'?'exame':'dia'}catch(e){return 'dia'}})(),   // 1.54.0: só a preferência da lista vai ao localStorage, nunca texto de laudo
  idx:{},nIdx:0,idxv:0,lote:{rodando:false,abort:false},bc:{q:'',v:-1,it:null,r:[]},dest:null};
const prelEsc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const prelNorm=s=>String(s??'').normalize('NFD').replace(/[̀-ͯ]/g,'').toLowerCase();
const prelData=d=>/^\d{4}-\d{2}-\d{2}/.test(d||'')?d.slice(8,10)+'/'+d.slice(5,7)+'/'+d.slice(0,4):(d||'');
// ---- lógica pura (testada em teste/preliminares.test.js) ----
// Acessos do mesmo laudo (indice.json: acessos + descricoes) formam um item só; sem o campo é só o acesso (leitor antigo/índice antigo).
const prelAcessos=i=>{const l=Array.isArray(i.acessos)?i.acessos.map(String):[];return l.length>1&&l.includes(String(i.acesso))?l:[String(i.acesso)]};
const prelLido=(i,lidos)=>prelAcessos(i).some(a=>lidos&&lidos[a]);
// 1.53.0: "conferi a correção" = marcação do Artur, gravada no plano do app (SM.d.prelConf = {acesso: 'AAAA-MM-DDTHH:MM:SS'}): só número do acesso + hora, nenhum texto de laudo.
// Marcado por qualquer acesso do grupo = marcado. Laudo aguardando o definitivo não conta como pendente.
const prelConf=()=>(typeof SM!=='undefined'&&SM.d&&SM.d.prelConf)||{};
const prelConferido=(i,conf)=>prelAcessos(i).some(a=>conf&&conf[a]);
const prelPendente=(i,conf)=>i.status!=='aguardando'&&!prelConferido(i,conf);
const prelFalta=(its,conf)=>its.filter(i=>prelPendente(i,conf)).length;
const prelFaltaTxt=n=>n===1?'1 falta conferir':n+' faltam conferir';
const prelIso=d=>d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0')+'-'+String(d.getDate()).padStart(2,'0');
const prelHoje=()=>prelIso(new Date());
const prelAgora=()=>{const d=new Date();return prelIso(d)+'T'+[d.getHours(),d.getMinutes(),d.getSeconds()].map(x=>String(x).padStart(2,'0')).join(':')};
const prelMaisDias=(iso,n)=>{const [y,m,d]=iso.split('-').map(Number);return prelIso(new Date(y,m-1,d+n,12))};
const prelPeriodo=(n,hoje=prelHoje())=>({de:prelMaisDias(hoje,1-n),ate:hoje});   // últimos n dias, contando hoje
const PRL_DOW=['dom.','seg.','ter.','qua.','qui.','sex.','sáb.'];
function prelRotuloDia(dia,hoje=prelHoje()){
  if(!/^\d{4}-\d{2}-\d{2}$/.test(dia||''))return 'Sem data';
  if(dia===hoje)return 'Hoje';if(dia===prelMaisDias(hoje,-1))return 'Ontem';
  const [y,m,d]=dia.split('-').map(Number);return PRL_DOW[new Date(y,m-1,d,12).getDay()]+' '+prelData(dia);
}
const prelDiaDe=i=>String(i.data||'').slice(0,10);
const prelTermos=q=>[...new Set((prelNorm(q).match(/"[^"]+"|[^\s"]+/g)||[]).map(t=>t.replace(/^"|"$/g,'').replace(/\s+/g,' ').trim()).filter(Boolean))];
function prelCampos(i){
  const x=PRL.idx[String(i.acesso)];
  return [...prelAcessos(i),...(Array.isArray(i.descricoes)?i.descricoes:[]),i.exame,i.categoria,i.chefe,i.modalidade,prelData(i.data),x?.pre.t,x?.def.t].map(s=>prelNorm(s).replace(/\s+/g,' '));
}
const prelPontos=(i,tk)=>{const h=prelCampos(i);return tk.filter(t=>h.some(s=>s.includes(t))).length};
const prelCompara=(a,b,tk)=>prelPontos(b,tk)-prelPontos(a,tk)||(b.data||'').localeCompare(a.data||'')||String(b.acesso).localeCompare(String(a.acesso));
function prelFiltra(itens,f={}){
  const t=prelTermos(f.texto),lidos=f.lidos||{};
  const r=(itens||[]).filter(i=>{
    if(f.de&&(i.data||'')<f.de)return false;
    if(f.ate&&(i.data||'')>f.ate)return false;
    if(f.so==='mudou'&&!i.mudou)return false;
    if(f.so==='naolidos'&&prelLido(i,lidos))return false;
    if(f.so==='naoconf'&&!prelPendente(i,f.conf))return false;
    if(!t.length)return true;
    return prelPontos(i,t)===t.length;
  });
  return t.length?r.sort((a,b)=>prelCompara(a,b,t)):r;
}
// Categoria > exame > itens (mais recente primeiro). Categorias na ordem do contrato; desconhecidas por último, em ordem alfabética.
function prelAgrupa(itens){
  const cats=new Map();
  for(const i of itens){
    const c=i.categoria||'Outros',e=i.exame||'Sem nome';
    if(!cats.has(c))cats.set(c,new Map());
    const m=cats.get(c);if(!m.has(e))m.set(e,[]);m.get(e).push(i);
  }
  const pos=c=>{const p=PRL_ORDEM.indexOf(c);return p<0?99:p};
  return [...cats].sort((a,b)=>pos(a[0])-pos(b[0])||a[0].localeCompare(b[0],'pt-BR')).map(([categoria,m])=>{
    const exames=[...m].sort((a,b)=>a[0].localeCompare(b[0],'pt-BR')).map(([exame,its])=>({exame,total:its.length,itens:its.slice().sort((a,b)=>(b.data||'').localeCompare(a.data||'')||String(b.acesso).localeCompare(String(a.acesso)))}));
    return {categoria,total:exames.reduce((s,x)=>s+x.total,0),exames};
  });
}
// Dia (mais recente primeiro; sem data por último) > itens. Dentro de cada dia vale prelAgrupa (categoria > exame).
function prelAgrupaDias(itens){
  const m=new Map();for(const i of itens){const d=prelDiaDe(i);if(!m.has(d))m.set(d,[]);m.get(d).push(i)}
  return [...m].sort((a,b)=>!a[0]?1:!b[0]?-1:b[0].localeCompare(a[0])).map(([dia,its])=>({dia,total:its.length,itens:its}));
}
const PRL_OK_TAGS=new Set('p br b strong i em u s strike del ins sub sup ul ol li h1 h2 h3 h4 h5 h6 div span blockquote table thead tbody tr td th'.split(' '));
const PRL_BLOCO=new Set('p br ul ol li h1 h2 h3 h4 h5 h6 div blockquote table tr td th'.split(' '));
const prelDecod=s=>s.replace(/&(nbsp|amp|lt|gt|quot|apos|#\d+|#x[0-9a-f]+);/gi,(m,e)=>{
  e=e.toLowerCase();if(e==='nbsp')return ' ';if(e==='amp')return '&';if(e==='lt')return '<';if(e==='gt')return '>';if(e==='quot')return '"';if(e==='apos')return "'";
  const n=e[1]==='x'?parseInt(e.slice(2),16):+e.slice(1);return n>0&&n<0x110000?String.fromCodePoint(n):m});
// HTML do PACS -> lista de tokens seguros: {k:'tag',s:'<b>'} | {k:'esp'} | {k:'pal',s:'texto decodificado'}. Só tags da lista, sem atributos; script/style/comentários somem.
function prelTokens(html){
  html=String(html??'').replace(/<!--[\s\S]*?-->/g,'').replace(/<(script|style)\b[\s\S]*?<\/\1\s*>/gi,'');
  const out=[],re=/<(\/?)([a-zA-Z][a-zA-Z0-9]*)[^>]*?(\/?)>|<|[^<\s]+|\s+/g;let m;
  while((m=re.exec(html))){
    if(m[2]){const n=m[2].toLowerCase();if(!PRL_OK_TAGS.has(n))continue;out.push({k:'tag',s:n==='br'?'<br>':m[1]?'</'+n+'>':'<'+n+'>',n,fecha:!!m[1]})}
    else if(m[0]==='<')out.push({k:'pal',s:'<'});
    else if(/^\s+$/.test(m[0]))out.push({k:'esp'});
    else{
      // palavra pode misturar entidades (&nbsp; vira espaço e a divide)
      const d=prelDecod(m[0]);d.split(/\s+/).forEach((p,j)=>{if(j)out.push({k:'esp'});if(p)out.push({k:'pal',s:p})});
    }
  }
  return out;
}
const prelUne=toks=>toks.map(t=>t.k==='tag'?t.s:t.k==='esp'?' ':prelEsc(t.s)).join('');
const prelSeguro=html=>prelUne(prelTokens(html));
function prelTextoHtml(t){return String(t??'').split(/\n+/).filter(l=>l.trim()).map(l=>'<p>'+prelEsc(l)+'</p>').join('')}
// palavras do preliminar (texto puro; blocos separam palavras)
function prelPalavras(html){const o=[];for(const t of prelTokens(html))if(t.k==='pal')o.push(t.s);return o}
// LCS por palavras entre antes (preliminar) e depois (definitivo). Devolve [['=',pal],['-',pal],['+',pal]] ou null se grande demais.
function prelDiffPalavras(a,b){
  let i0=0;while(i0<a.length&&i0<b.length&&a[i0]===b[i0])i0++;
  let fa=a.length,fb=b.length;while(fa>i0&&fb>i0&&a[fa-1]===b[fb-1]){fa--;fb--}
  const A=a.slice(i0,fa),B=b.slice(i0,fb),n=A.length,m=B.length;
  if((n+1)*(m+1)>9e6)return null;
  const l=Array.from({length:n+1},()=>new Uint16Array(m+1));
  for(let i=n-1;i>=0;i--)for(let j=m-1;j>=0;j--)l[i][j]=A[i]===B[j]?l[i+1][j+1]+1:Math.max(l[i+1][j],l[i][j+1]);
  const out=a.slice(0,i0).map(p=>['=',p]);let i=0,j=0;
  while(i<n&&j<m){if(A[i]===B[j]){out.push(['=',A[i]]);i++;j++}else if(l[i+1][j]>=l[i][j+1])out.push(['-',A[i++]]);else out.push(['+',B[j++]])}
  while(i<n)out.push(['-',A[i++]]);while(j<m)out.push(['+',B[j++]]);
  for(let k=fa;k<a.length;k++)out.push(['=',a[k]]);
  return out;
}
// "Corrigido": o HTML do definitivo (formatação preservada) com o que o chefe tirou (<del>) e pôs (<ins>) marcados por palavra.
// Palavra tirada aparece logo antes da próxima palavra do definitivo (ou no fim). null = laudo grande demais para comparar.
function prelCorrigidoHtml(preHtml,defHtml){
  const dt=prelTokens(defHtml),dif=prelDiffPalavras(prelPalavras(preHtml),dt.filter(t=>t.k==='pal').map(t=>t.s));
  if(!dif)return null;
  const antes=[],marca=[];let fila=[];
  for(const [t,w] of dif){if(t==='-')fila.push(w);else{antes.push(fila);fila=[];marca.push(t)}}
  const out=[],del=l=>l.length?'<del>'+l.map(prelEsc).join(' ')+'</del> ':'';let d=0,fim=0;
  for(const t of dt){
    if(t.k==='tag')out.push(t.s);
    else if(t.k==='esp')out.push(' ');
    else{out.push(del(antes[d]),marca[d]==='+'?'<ins>'+prelEsc(t.s)+'</ins>':prelEsc(t.s));d++;fim=out.length}
  }
  if(fila.length)out.splice(fim,0,' '+del(fila).trim());   // o que sobrou no fim fica junto da última palavra, dentro do último bloco
  return out.join('').replace(/<\/ins> <ins>/g,' ').replace(/<\/del> <del>/g,' ');
}
// 1.53.0: o rodapé do PACS ("Este laudo foi assinado eletronicamente.<data> / Informamos que o exame…") não é parte do laudo: some do definitivo (até o fim) antes do diff e da exibição.
function prelSemRodape(html){
  const t=prelTokens(html),p=[];t.forEach((x,k)=>{if(x.k==='pal')p.push(k)});
  const alvo=['este','laudo','foi','assinado','eletronicamente'];
  for(let a=0;a+4<p.length;a++){
    if(!alvo.every((w,j)=>{const s=t[p[a+j]].s.toLowerCase();return j===4?s.startsWith(w):s===w}))continue;
    let c=p[a];while(c>0&&(t[c-1].k==='esp'||(t[c-1].k==='tag'&&!t[c-1].fecha)))c--;   // tags de abertura soltas antes do rodapé saem junto
    return prelUne(t.slice(0,c));
  }
  return html;
}
// HTML -> texto puro com quebra de linha por bloco (copiar o preliminar; texto do Corrigido copiado)
const PRL_QUEBRA=new Set('p div li h1 h2 h3 h4 h5 h6 blockquote tr'.split(' '));
function prelTextoPuro(html){
  let o='';
  for(const t of prelTokens(html)){if(t.k==='pal')o+=t.s;else if(t.k==='esp')o+=' ';else if(t.n==='br'||(t.fecha&&PRL_QUEBRA.has(t.n)))o+='\n';else if(t.fecha&&(t.n==='td'||t.n==='th'))o+=' '}
  return o.replace(/[ \t]*\n[ \t]*/g,'\n').replace(/\n{3,}/g,'\n\n').replace(/ {2,}/g,' ').trim();
}
// Corrigido copiado = texto final como no definitivo: sem o que foi apagado (<del>) e sem marcas (<ins>)
function prelCopiaLimpa(html){const h=String(html??'').replace(/<del>[\s\S]*?<\/del> ?/g,'').replace(/<\/?ins>/g,'').replace(/ {2,}/g,' ');return {html:h,texto:prelTextoPuro(h)}}
function prelCopiaCorrigido(e){
  const s=window.getSelection();if(!s||!s.rangeCount||!String(s).trim()||!e.clipboardData)return;
  const r=s.getRangeAt(0),n=r.commonAncestorContainer,el=n.nodeType===1?n:n.parentElement;
  if(!el||!el.closest('.prl-cor'))return;
  const d=document.createElement('div');d.appendChild(r.cloneContents());
  const c=prelCopiaLimpa(prelSeguro(d.innerHTML));
  e.clipboardData.setData('text/html',c.html);e.clipboardData.setData('text/plain',c.texto);e.preventDefault();
}
// 1.54.0: índice de busca dos laudos SÓ EM MEMÓRIA (PRL.idx; nada em localStorage, IndexedDB, cache do SW nem repo): texto puro, sem rodapé do PACS, e a versão sem acento/caixa.
// Texto do preliminar e do definitivo/corrigido. Ctrl+P (build/busca.js) baixa os pares em segundo plano (prelLaudosInicia) e pesquisa aqui.
function prelIndexa(ac,p){
  const f=h=>{const t=prelTextoPuro(h).replace(/\s+/g,' ').normalize('NFC');return {t,n:prelNorm(t)}};
  const x={pre:f(p.preliminar?.html||prelTextoHtml(p.preliminar?.texto)),def:f(prelSemRodape(p.definitivo?.html||prelTextoHtml(p.definitivo?.texto)))};   // (se lançar, nada foi gravado)
  if(!PRL.idx[ac])PRL.nIdx++;
  PRL.idx[ac]=x;
  PRL.idxv++;
}
// Todos os termos/frases em qualquer campo; consulta somente o índice em memória.
// -> {total, lista:[{ac,i,onde:'preliminar'|'definitivo'|'ambos',x:{t,n}}]} com até `max` itens
function prelBuscaLaudos(q,max=20){
  const tk=prelTermos(q);
  if(!tk.length||!PRL.itens)return {total:0,lista:[],tk};
  const tem=(x,t)=>t.every(w=>x.n.includes(w));
  const r=prelFiltra(PRL.itens,{texto:q});
  return {total:r.length,tk,lista:r.slice(0,max).map(i=>{
    const ac=String(i.acesso),x=PRL.idx[ac]||{pre:{t:'',n:''},def:{t:'',n:''}},d=tem(x.def,tk),p=tem(x.pre,tk);
    return {ac,i,onde:d&&p?'ambos':p?'preliminar':d?'definitivo':'ambos',x:d?x.def:p?x.pre:tk.some(t=>x.def.n.includes(t))?x.def:x.pre};
  })};
}
// baixa em segundo plano (4 por vez) os pares ainda não baixados e indexa; os já baixados com status "aguardando" são reconferidos por ETag. Sem chave: nada.
async function prelLaudosInicia(){
  const L=PRL.lote;if(L.rodando||PRL.semChave||!prelChave())return;
  if(!PRL.itens){await prelCarrega();if(!PRL.itens)return}   // (prelCarrega chama prelLaudosInicia ao terminar; o início de lá vale)
  if(L.rodando)return;
  if(prelLocal()&&PRL.hid!==(PRL.gen||0)){L.rodando=true;await prelHidrata();L.rodando=false}
  const fila=PRL.itens.filter(i=>{const c=PRL.pares[String(i.acesso)];return !c||(!c.carregando&&!c.fatal&&(!c.par||c.par.status==='aguardando'||i.status==='aguardando'))})
    .sort((a,b)=>(b.data||'').localeCompare(a.data||'')).map(i=>String(i.acesso));
  if(!fila.length)return;
  L.rodando=true;L.abort=false;if(typeof bgViva==='function')bgViva();
  const w=async()=>{while(fila.length&&!L.abort){const e=await prelPar(fila.shift(),true);if(prelErroGeral(e))L.abort=true}};   // sem rede real ou sem permissão: para, sem erro na tela; par corrompido/404 só é pulado
  await Promise.all([w(),w(),w(),w()]);
  L.rodando=false;if(typeof bgViva==='function')bgViva();
}
// falha que vale para o lote inteiro: sem rede (offline ou TypeError do fetch) ou chave recusada. 404 e par corrompido (parse/índice) são só daquele par.
const prelErroGeral=e=>!!e&&!e.parse&&(e.status===401||e.status===403||(!e.status&&e.name!=='SyntaxError'&&(!navigator.onLine||e.name==='TypeError')));
// Ctrl+P -> escolher um laudo: abre Preliminares com o acesso aberto (e o toggle do trecho encontrado), rola até ele e destaca a palavra
function prelIrLaudo(ac,tk,onde){
  const i=(PRL.itens||[]).find(x=>String(x.acesso)===ac);if(!i){toast('Esse laudo não está mais na lista.');return}
  const dia=prelDiaDe(i),d=PRL.modo==='exame'?'*':dia,cat=i.categoria||'Outros',ex=i.exame||'Sem nome';
  PRL.filtro={texto:'',de:'',ate:'',so:''};PRL.dest={ac,tk};
  for(const k of [...(d==='*'?[]:['d|'+dia]),'c1|'+d+'|'+cat,'c2|'+d+'|'+cat+'|'+ex,'a|'+ac])PRL.estado[k]=true;
  if(onde==='preliminar')PRL.estado['c|'+ac+'|p']=true;
  else{   // definitivo/ambos: o Corrigido tem que estar aberto; laudo grande demais para o diff não tem Corrigido, então abre o definitivo
    PRL.estado['c|'+ac+'|c']=true;
    const p=PRL.pares[ac]&&PRL.pares[ac].par;
    if(p&&p.mudou!==false&&prelCorrigidoHtml(p.preliminar?.html||prelTextoHtml(p.preliminar?.texto),prelSemRodape(p.definitivo?.html||prelTextoHtml(p.definitivo?.texto)))==null)PRL.estado['c|'+ac+'|d']=true;
  }
  ntPrelAbre();
  const t0=Date.now(),v=()=>{
    const e=[...document.querySelectorAll('.prl-n3')].find(x=>x.dataset.ac===ac);
    if(e){e.scrollIntoView({block:'center'});e.classList.add('nt-flash');setTimeout(()=>e.classList.remove('nt-flash'),1500);prelDestaca(e,tk)}
    else if(Date.now()-t0<3000)setTimeout(v,60);
  };setTimeout(v,60);
}
// destaca (<mark>) as palavras buscadas nos textos simples já desenhados; palavra partida entre tags não é marcada
function prelDestaca(raiz,tk){
  if(!raiz||!tk||!tk.length)return;
  const w=document.createTreeWalker(raiz,4),nos=[];while(w.nextNode())nos.push(w.currentNode);
  for(const n of nos){
    if(n.parentNode.nodeName==='MARK')continue;
    const s=n.nodeValue,sn=prelNorm(s);if(sn.length!==s.length)continue;
    const sp=[];for(const t of tk){let i=sn.indexOf(t);while(i>=0){sp.push([i,i+t.length]);i=sn.indexOf(t,i+t.length)}}
    if(!sp.length)continue;sp.sort((a,b)=>a[0]-b[0]);
    const f=document.createDocumentFragment();let p=0;
    for(const [a,b] of sp){if(b<=p)continue;const a2=Math.max(a,p);f.append(s.slice(p,a2));const m=document.createElement('mark');m.textContent=s.slice(a2,b);f.append(m);p=b}
    f.append(s.slice(p));n.replaceWith(f);
  }
}
const prelLimpaMemoria=()=>{PRL.lote.abort=true;PRL.lote={rodando:false,abort:false};PRL.gen=(PRL.gen||0)+1;PRL.pares={};PRL.idx={};PRL.nIdx=0;PRL.idxv++;PRL.dest=null};   // lote antigo para e não grava mais (prelPar confere PRL.gen); um novo pode começar já
// ---- leitura no GitHub (repo privado de dados; chave própria, senão a do app) ----
const prelChave=()=>{try{return localStorage.getItem(PRL_LS)||localStorage.getItem('bcbr_gh_token')||''}catch(e){return ''}};
const prelSessao=()=>{try{return !localStorage.getItem(PRL_LS)&&!localStorage.getItem('bcbr_gh_token')?window.BCBR?.sessaoGoogle?.():null}catch(e){return null}};
const prelTemAcesso=()=>Boolean(prelSessao()||prelChave());
async function prelGet(caminho,etag){
  const sess=prelSessao();
  const url=sess?(sess.url+'/gh/laudos/contents/'+caminho):('https://api.github.com/repos/'+PRL_REPO+'/contents/'+caminho);
  const auth=sess?('Bearer '+sess.sessionToken):('Bearer '+prelChave());
  const r=await fetch(url,{cache:'no-store',headers:{Authorization:auth,Accept:'application/vnd.github.raw',...(sess?{}:{'X-GitHub-Api-Version':'2022-11-28'}),...(etag?{'If-None-Match':etag}:{})}});
  if(r.status===304)return {naoMudou:true};
  if(!r.ok)throw Object.assign(new Error('GitHub '+r.status),{status:r.status});
  return {json:JSON.parse(await r.text()),etag:r.headers.get('etag')||''};
}
function prelMsgErro(e){
  if(!navigator.onLine)return 'Sem conexão. Tente de novo quando voltar.';
  if(e&&(e.status===401||e.status===403||e.status===404))return 'Esta credencial não enxerga o repositório de dados dos laudos (laudos-tutu-dados).';
  return 'Não consegui ler agora ('+(e&&e.message||'erro')+').';
}
async function prelCarrega(forca){
  if(PRL.carregando||(PRL.itens&&!forca))return;
  if(!prelTemAcesso()){PRL.semChave=true;PRL.erro='';return prelRepinta()}
  PRL.carregando=true;PRL.erro='';PRL.semChave=false;prelRepinta();
  try{
    const [ix,ld]=await Promise.all([prelGet('preliminares/indice.json',forca?PRL.etag:''),prelGet('preliminares/lidos.json').catch(e=>e.status===404?{json:{lidos:{}}}:Promise.reject(e))]);
    if(!ix.naoMudou){PRL.itens=Array.isArray(ix.json?.itens)?ix.json.itens:[];PRL.etag=ix.etag}
    PRL.lidos=(ld.json&&ld.json.lidos)||{};
  }catch(e){PRL.erro=prelMsgErro(e);PRL.semChave=!!(e&&(e.status===401||e.status===403||e.status===404))&&!PRL.itens}
  PRL.carregando=false;prelRepinta();
  if(PRL.itens&&!PRL.erro)prelLaudosInicia();
}
// `forca`: reconfere (por ETag) um par já baixado; devolve o erro (ou nada) para o lote decidir se para
async function prelPar(acesso,forca){
  const c=PRL.pares[acesso];if(c&&c.par&&!forca){prelCorpoPinta(acesso);return}   // (baixado em segundo plano: só desenha)
  if(c&&c.carregando)return;
  const ant=c&&c.par?c:null,g=PRL.gen;let erro,mudou=false;
  if(!ant){PRL.pares[acesso]={carregando:true};prelCorpoPinta(acesso)}
  try{
    const r=await prelGet('preliminares/pares/'+encodeURIComponent(acesso)+'.json',ant&&ant.etag);
    if(g!==PRL.gen)return;   // a memória foi limpa (chave trocada/removida) enquanto baixava: descarta
    if(!r.naoMudou){try{prelIndexa(acesso,r.json)}catch(e){throw Object.assign(e,{parse:true})}PRL.pares[acesso]={par:r.json,etag:r.etag};mudou=true;prelDbGrava(acesso,r.json,r.etag)}
  }catch(e){
    if(g!==PRL.gen)return;
    erro=e;if(!ant)PRL.pares[acesso]={erro:prelMsgErro(e),fatal:e.parse||e.name==='SyntaxError'||e.status===404};   // fatal: não volta para a fila do lote nesta sessão
    mudou=!ant;
  }
  if(mudou)prelCorpoPinta(acesso);
  if(typeof bgViva==='function')bgViva();
  return erro;
}
// ---- 1.55.0: laudos no aparelho (EXCEÇÃO opt-in à regra de só memória) ----
// Só com o interruptor ligado em Config > Geral (flag `bcbr_prl_local` no localStorage; os laudos NUNCA vão ao localStorage, ao cache do SW nem ao repo).
// Os pares ficam num IndexedDB próprio ("radio-laudos", separado do bcbr); desligar o interruptor ou remover a chave apaga o banco.
const PRL_LOCAL_LS='bcbr_prl_local',PRL_DB='radio-laudos';
const prelLocal=()=>{try{return localStorage.getItem(PRL_LOCAL_LS)==='1'}catch(e){return false}};
const prelDb=()=>new Promise((ok,no)=>{const r=indexedDB.open(PRL_DB,1);r.onupgradeneeded=()=>r.result.createObjectStore('pares',{keyPath:'ac'});r.onsuccess=()=>ok(r.result);r.onerror=()=>no(r.error)});
// gravação agrupada: fila + uma conexão e transações de até 200 pares
const prelDbFila=[];let prelDbTimer=0;
function prelDbGrava(ac,par,etag){
  if(!prelLocal())return;
  prelDbFila.push({ac:String(ac),par,etag:etag||''});
  if(!prelDbTimer)prelDbTimer=setTimeout(prelDbEsvazia,100);
}
async function prelDbEsvazia(){
  prelDbTimer=0;const l=prelDbFila.splice(0),g=PRL.gen||0;if(!l.length||!prelLocal())return;
  try{const db=await prelDb();
    for(let i=0;i<l.length&&prelLocal()&&g===(PRL.gen||0);i+=200)await new Promise(ok=>{const t=db.transaction('pares','readwrite'),o=t.objectStore('pares');for(const r of l.slice(i,i+200))o.put(r);t.oncomplete=t.onerror=t.onabort=()=>ok()});
    db.close()}catch(e){}
}
async function prelDbLe(){const db=await prelDb();return new Promise((ok,no)=>{const q=db.transaction('pares').objectStore('pares').getAll();q.onsuccess=()=>{db.close();ok(q.result||[])};q.onerror=()=>{db.close();no(q.error)}})}
const prelDbApaga=()=>new Promise(ok=>{try{const r=indexedDB.deleteDatabase(PRL_DB);r.onsuccess=r.onerror=r.onblocked=()=>ok()}catch(e){ok()}});
// sobe do banco os pares que ainda estão no índice (com o índice de busca); o lote só baixa o que falta ou está "aguardando" (ETag)
async function prelHidrata(){
  if(!prelLocal()||!PRL.itens)return;
  const g=PRL.gen||0;PRL.hid=g;let l;try{l=await prelDbLe()}catch(e){return}
  if(g!==(PRL.gen||0)||!prelLocal())return;
  const ids=new Set(PRL.itens.map(i=>String(i.acesso)));
  for(let i=0;i<l.length;i++){
    const r=l[i];if(ids.has(r.ac)&&!PRL.pares[r.ac]){try{prelIndexa(r.ac,r.par);PRL.pares[r.ac]={par:r.par,etag:r.etag}}catch(e){}}
    if(i%100===99){await new Promise(ok=>setTimeout(ok,0));if(g!==(PRL.gen||0)||!prelLocal())return}   // cede a thread: milhares de laudos não travam a tela
  }
}
// chave trocada: o banco recomeça vazio (a flag continua como está)
function prelDbReinicia(){prelDbFila.length=0;return prelLocal()?prelDbApaga():Promise.resolve()}
async function prelLocalSet(on,aviso=true){
  if(on){
    try{(await prelDb()).close()}catch(e){
      try{localStorage.removeItem(PRL_LOCAL_LS)}catch(e2){}
      const i=document.querySelector&&document.querySelector('.prl-loc input');if(i)i.checked=false;
      prelCfgMsg('Não foi possível guardar neste aparelho; os laudos ficam só na memória.');return;
    }
    try{localStorage.setItem(PRL_LOCAL_LS,'1')}catch(e){}
    for(const ac in PRL.pares){const c=PRL.pares[ac];if(c&&c.par)prelDbGrava(ac,c.par,c.etag)}prelLaudosInicia();
  }else{
    try{localStorage.removeItem(PRL_LOCAL_LS)}catch(e){}
    prelDbFila.length=0;await prelDbApaga();
  }
  if(aviso)prelCfgMsg(on?'Laudos serão guardados neste aparelho.':'Laudos apagados deste aparelho.');
}
// ---- tela ----
const PRL_ABERTOS_LS='bcbr_prl_abertos';   // 1.64.0: dias abertos à mão pelo usuário (só datas, nunca texto de laudo)
function prelDiasAbertosLer(){try{const l=JSON.parse(localStorage.getItem(PRL_ABERTOS_LS)||'[]');return new Set(Array.isArray(l)?l:[])}catch(e){return new Set()}}
function prelDiaAbertoSalva(dia,aberto){
  const s=prelDiasAbertosLer();if(aberto)s.add(dia);else s.delete(dia);
  try{const l=[...s];if(l.length)localStorage.setItem(PRL_ABERTOS_LS,JSON.stringify(l));else localStorage.removeItem(PRL_ABERTOS_LS)}catch(e){}
}
// acessos que ficaram abertos (estado) sem o par na memória: baixa só esses
const prelPares=()=>{for(const k in PRL.estado)if(k.startsWith('a|')&&PRL.estado[k]&&!PRL.pares[k.slice(2)])prelPar(k.slice(2));prelDestaca(document.getElementById('prl_lista'),prelTermos(PRL.filtro.texto))};
const prelAberto=(k,padrao)=>PRL.estado[k]!==undefined?PRL.estado[k]:padrao;
const prelFiltroAtivo=()=>!!(PRL.filtro.texto.trim()||PRL.filtro.de||PRL.filtro.ate||PRL.filtro.so);
function prelTg(el){
  const k=el.dataset.k;
  if(el.dataset.def&&el.open&&PRL.estado[k]===undefined)return;   // abriu sozinho por causa do filtro: não vira escolha do usuário
  if(PRL.estado[k]===el.open)return;PRL.estado[k]=el.open;
  if(k&&k.startsWith('d|'))prelDiaAbertoSalva(k.slice(2),el.open);
  if(!el.open)return;
  if(el.dataset.ac)prelPar(el.dataset.ac);
  else{const d=el.querySelector(':scope>.prl-in');if(d&&!d.firstChild){d.innerHTML=prelFilhosHtml(k);prelPares()}}   // níveis 1 e 2 geram os filhos só quando abertos
}
const prelSub=(rotulo,html,k,padrao=false,cls='')=>`<details class="prl-sub" data-k="${prelEsc(k)}" ${prelAberto(k,padrao)?'open':''} ontoggle="PRL.estado[this.dataset.k]=this.open"><summary>${rotulo}</summary><div class="prl-laudo${cls}">${html}</div></details>`;
function prelCorpoHtml(ac){
  const c=PRL.pares[ac];
  if(!c||c.carregando)return `<p class="mut" role="status">Carregando o laudo…</p>`;
  if(c.erro)return `<p class="prl-erro" role="alert">${prelEsc(c.erro)} <button class="b s" onclick="PRL.pares['${prelEsc(ac)}']=null;prelPar('${prelEsc(ac)}')">Tentar de novo</button></p>`;
  const p=c.par,preH=p.preliminar?.html||prelTextoHtml(p.preliminar?.texto),defH=prelSemRodape(p.definitivo?.html||prelTextoHtml(p.definitivo?.texto));
  const def=prelSeguro(defH),cor=p.mudou===false?null:prelCorrigidoHtml(preH,defH);
  const leg='';   // 1.50.5: o Artur pediu para tirar a legenda (cores já são conhecidas)
  const corr=p.mudou===false?`<p class="mut">O chefe não mudou o texto.</p>`+def:cor==null?`<p class="mut">Laudo grande demais para comparar neste aparelho.</p>`:leg+cor;
  const k='c|'+ac+'|';
  if(p.status==='aguardando')return prelSub('Laudo preliminar',prelSeguro(preH),k+'p')+'<p class="mut">Aguardando o definitivo do chefe — o robô completa na próxima coleta.</p>';
  return prelSub('Laudo preliminar',prelSeguro(preH),k+'p')+prelSub('Laudo definitivo',def,k+'d')+prelSub('Corrigido'+(p.mudou===false?' (sem mudanças)':'')+`<button type="button" class="prl-cp" onclick="prelCopiaLaudo(event,'${prelEsc(ac)}')" title="Copiar o laudo final (definitivo, sem o rodapé do PACS)">copiar laudo</button>`,corr,k+'c',true,' prl-cor');   // 1.50.3: o corrigido já abre (é o que o Artur quer ver)
}
function prelCorpoPinta(ac){const e=document.getElementById('prl_c_'+ac);if(e){e.innerHTML=prelCorpoHtml(ac);prelDestaca(e,prelTermos(PRL.filtro.texto));if(PRL.dest&&PRL.dest.ac===ac)prelDestaca(e,PRL.dest.tk)}}
function prelItem(i){
  const ac=String(i.acesso),acs=prelAcessos(i),k='a|'+ac,ab=prelAberto(k,false),lido=prelLido(i,PRL.lidos),conf=prelConferido(i,prelConf()),rot=acs.join(' + ');
  // acesso: clique copia o número (sem abrir/fechar); checkbox à direita: "conferi a correção" (label/input não ativam o summary)
  const cx=i.status==='aguardando'?'':`<label class="prl-conf" title="Conferi a correção"><input type="checkbox" ${conf?'checked':''} data-ac="${prelEsc(ac)}" data-acs="${prelEsc(acs.join(','))}" onchange="prelConfClique(this)"><span class="sr">conferi a correção</span></label>`;
  return `<details class="prl-n3" data-k="${prelEsc(k)}" data-ac="${prelEsc(ac)}" ${ab?'open':''} ontoggle="prelTg(this)"><summary><span class="prl-ac" role="button" title="Copiar o número do acesso" onclick="prelCopiaAcesso(event,'${prelEsc(ac)}')">${prelEsc(rot)}</span><span class="prl-meta">${prelEsc(prelData(i.data))}${i.chefe?' · '+prelEsc(i.chefe):''}</span>${i.status==='aguardando'?'<span class="prl-sem">aguardando definitivo</span>':i.mudou?'':'<span class="prl-sem">sem mudanças</span>'}${lido?'<span class="prl-ok" title="Correção já lida"><span aria-hidden="true">✓</span><span class="sr">lido</span></span>':''}${cx}</summary><div class="prl-corpo" id="prl_c_${prelEsc(ac)}">${ab?prelCorpoHtml(ac):''}</div></details>`;
}
// marca/desmarca "conferi" no plano do app (sincroniza PC <-> celular pelo mesmo caminho das tarefas: smMudar)
function prelConfClique(el){
  const ac=el.dataset.ac,acs=el.dataset.acs.split(','),on=el.checked,hora=prelAgora();
  if(typeof SM==='undefined'||!SM.d||typeof smMudar!=='function'){el.checked=!on;if(typeof toast==='function')toast('O plano ainda está carregando; tente de novo');return}
  smMudar(d=>{const c=d.prelConf=d.prelConf||{};if(on)c[ac]=hora;else acs.forEach(a=>{delete c[a]})},on?'preliminares: conferido':'preliminares: desmarcado');
  if(on){PRL.estado['a|'+ac]=false;const d=el.closest('details.prl-n3');if(d)d.open=false}
  prelRepinta();   // o smRender do plano não redesenha com o foco dentro de .nt
}
// copia texto (e HTML, se houver) para a área de transferência; devolve se conseguiu
async function prelCopia(t,h){
  try{if(h&&window.ClipboardItem&&navigator.clipboard.write)await navigator.clipboard.write([new ClipboardItem({'text/plain':new Blob([t],{type:'text/plain'}),'text/html':new Blob([h],{type:'text/html'})})]);else await navigator.clipboard.writeText(t);return true}catch(e){}
  const a=document.createElement('textarea');a.value=t;a.style.cssText='position:fixed;opacity:0';document.body.appendChild(a);a.select();
  let ok=false;try{ok=document.execCommand('copy')}catch(e2){}a.remove();return ok;
}
// clique no número do acesso: copia SÓ o número (sem abrir/fechar o toggle)
async function prelCopiaAcesso(ev,ac){
  ev.preventDefault();ev.stopPropagation();
  clearTimeout(PRL.copiaTimer);
  if(ev.detail>1||String(window.getSelection()||'').trim())return;
  PRL.copiaTimer=setTimeout(async()=>{if(!String(window.getSelection()||'').trim())toast(await prelCopia(String(ac))?'Acesso copiado':'Não consegui copiar')},300);
}
// botão "copiar laudo" no cabeçalho do Corrigido: laudo final = definitivo sem o rodapé do PACS, sem <del>/<ins> (text/plain com quebras + text/html)
async function prelCopiaLaudo(ev,ac){
  ev.preventDefault();ev.stopPropagation();
  const p=PRL.pares[ac]&&PRL.pares[ac].par;if(!p){toast('Não consegui ler o laudo agora');return}
  const c=prelCopiaLimpa(prelSeguro(prelSemRodape(p.definitivo?.html||prelTextoHtml(p.definitivo?.texto))));
  toast(await prelCopia(c.texto,c.html)?'Laudo copiado':'Não consegui copiar');
}
// fechar um toggle encolhe o que está abaixo dele e, com a página rolada até o fim, o navegador sobe a rolagem e a célula sob o mouse muda.
// Antes de fechar fixamos a altura da página (espaçador temporário); solta na próxima rolagem/tecla do usuário ou ao redesenhar.
function prelFixaAltura(e){
  const s=e.target.closest&&e.target.closest('.prl summary');if(!s||!s.parentElement.open)return;
  const r=s.closest('.prl');if(!r)return;
  prelSoltaAltura();r.style.minHeight=r.offsetHeight+'px';PRL.espaco=r;
}
function prelSoltaAltura(){if(PRL.espaco){PRL.espaco.style.minHeight='';PRL.espaco=null}}
if(typeof document.addEventListener==='function'){
  document.addEventListener('click',prelFixaAltura,true);document.addEventListener('copy',prelCopiaCorrigido);
  for(const t of ['wheel','touchmove','keydown'])document.addEventListener(t,prelSoltaAltura,{passive:true});
}
const prelVis=()=>prelFiltra(PRL.itens,{...PRL.filtro,lidos:PRL.lidos,conf:prelConf()});
const prelPend=n=>n?`<span class="prl-pend">${prelFaltaTxt(n)}</span>`:'';
const prelFalta2=its=>prelFalta(its,prelConf());
function prelN2(c,dia,at,tot){
  return c.exames.map(x=>{
    const k2='c2|'+dia+'|'+c.categoria+'|'+x.exame,def=at&&tot<=60&&PRL.estado[k2]===undefined,ab2=prelAberto(k2,def);
    return `<details class="prl-n2" data-k="${prelEsc(k2)}" ${def?'data-def="1"':''} ${ab2?'open':''} ontoggle="prelTg(this)"><summary><span>${prelEsc(x.exame)}</span>${prelPend(prelFalta2(x.itens))}<span class="prl-n">${x.total}</span></summary><div class="prl-in">${ab2?x.itens.map(prelItem).join(''):''}</div></details>`}).join('');
}
// categorias de um dia
function prelN1(g,dia,at,tot){
  return g.map(c=>{
    const k1='c1|'+dia+'|'+c.categoria,def=at&&PRL.estado[k1]===undefined,ab1=prelAberto(k1,def);
    return `<details class="prl-n1" data-k="${prelEsc(k1)}" ${def?'data-def="1"':''} ${ab1?'open':''} ontoggle="prelTg(this)"><summary><span>${prelEsc(c.categoria)}</span>${prelPend(prelFalta2(c.exames.flatMap(x=>x.itens)))}<span class="prl-n">${c.total}</span></summary><div class="prl-in">${ab1?prelN2(c,dia,at,tot):''}</div></details>`;
  }).join('');
}
// filhos de um toggle de dia ('d|dia'), categoria ('c1|dia|cat') ou exame ('c2|dia|cat|exame') aberto depois da pintura inicial
function prelFilhosHtml(k){
  const its=prelVis(),[n,dia,cat,...r]=k.split('|'),g=prelAgrupa(its.filter(i=>dia==='*'||prelDiaDe(i)===dia));   // dia '*' = modo "Por exame" (sem nível de dia)
  if(n==='d')return prelN1(g,dia,prelFiltroAtivo(),its.length);
  const c=g.find(x=>x.categoria===cat);if(!c)return '';
  if(n==='c1')return prelN2(c,dia,prelFiltroAtivo(),its.length);
  const x=c.exames.find(e=>e.exame===r.join('|'));return x?x.itens.map(prelItem).join(''):'';
}
function prelListaHtml(){
  if(!PRL.itens)return '';
  const its=prelVis(),at=prelFiltroAtivo();
  if(!its.length)return `<p class="mut" role="status">${PRL.itens.length?'Nada encontrado com esse filtro.':'Ainda não há laudos preliminares gravados.'}</p>`;
  if(PRL.modo==='exame')return prelN1(prelAgrupa(its),'*',at,its.length);   // 1.54.0: Categoria > Exame > Acesso (a data aparece em cada acesso)
  const abertos=prelDiasAbertosLer();
  return prelAgrupaDias(its).map(d=>{
    const k0='d|'+d.dia,tem=abertos.has(d.dia),def=at&&!tem&&PRL.estado[k0]===undefined,ab0=prelAberto(k0,tem||def);
    return `<details class="prl-n0" data-k="${prelEsc(k0)}" ${def?'data-def="1"':''} ${ab0?'open':''} ontoggle="prelTg(this)"><summary><span>${prelEsc(prelRotuloDia(d.dia))}</span>${prelPend(prelFalta2(d.itens))}<span class="prl-n">${d.total}</span></summary><div class="prl-in">${ab0?prelN1(prelAgrupa(d.itens),d.dia,at,its.length):''}</div></details>`;
  }).join('');
}
function prelFormChave(){
  return `<div class="card prl-chave"><p>${prelEsc(PRL.erro||'Para ler os laudos preciso de uma chave do GitHub com acesso ao repositório privado de dados dos laudos.')}</p>
   <label>Chave do repositório <b>laudos-tutu-dados</b> (fine-grained, só esse repositório, Contents: Read-only)<input id="prl_k" type="password" autocomplete="off"></label>
   <div class="row"><button class="b" onclick="prelSalvaChave()">Salvar e abrir</button></div></div>`;
}
function prelSalvaChave(){
  const v=(document.getElementById('prl_k')?.value||'').trim();if(!v)return;
  try{localStorage.setItem(PRL_LS,v)}catch(e){}
  PRL.itens=null;prelLimpaMemoria();prelDbReinicia();PRL.semChave=false;prelCarrega(true);
}
// ---- aba Config > Geral: "Chave dos laudos" (1.50.1) — a mesma chave da tela de configuração inicial, sem precisar apagar nada ----
function prelCfgHtml(){
  const tem=!!(()=>{try{return localStorage.getItem(PRL_LS)}catch(e){return ''}})();
  return `<div class="card prl-chave prl-cfg"><h2>Chave dos laudos</h2>
   <p class="mut">A mesma chave do Laudos (GitHub fine-grained, só o repositório <b>laudos-tutu-dados</b>, Contents: Read-only). Serve só para a página Preliminares e fica neste aparelho.</p>
   <p class="mut" id="prl_cs">${tem?'Há uma chave salva neste aparelho.':'Nenhuma chave salva.'}</p>
   <label>Chave <input id="prl_ck" type="password" autocomplete="off" placeholder="${tem?'cole outra para trocar':'cole a chave aqui'}"></label>
   <label class="prl-loc"><input type="checkbox" ${prelLocal()?'checked':''} onchange="prelLocalSet(this.checked)"> Guardar os laudos neste aparelho (use só em computador pessoal)</label>
   <p class="mut">Desligado (padrão): os laudos ficam só na memória da página. Ligado: ficam num banco deste aparelho para abrir e buscar mais rápido; desligar ou remover a chave apaga tudo.</p>
   <div class="row"><button class="b" onclick="prelCfgSalva()">Salvar</button><button class="b s" onclick="prelCfgTesta()">Testar</button>${tem?'<button class="b s" onclick="prelCfgRemove()">Remover</button>':''}</div>
   <p class="mut" id="prl_cm" role="status" aria-live="polite"></p></div>`;
}
const prelCfgMsg=t=>{const m=document.getElementById('prl_cm');if(m)m.textContent=t};
function prelCfgSalva(){
  const v=(document.getElementById('prl_ck')?.value||'').trim();if(!v){prelCfgMsg('Cole a chave primeiro.');return}
  try{localStorage.setItem(PRL_LS,v)}catch(e){prelCfgMsg('Não consegui guardar neste aparelho.');return}
  PRL.itens=null;prelLimpaMemoria();prelDbReinicia();PRL.semChave=false;PRL.erro='';
  render();prelCfgMsg('Chave salva. Toque em Testar para conferir.');
}
function prelCfgRemove(){try{localStorage.removeItem(PRL_LS)}catch(e){}prelLocalSet(false,false);PRL.itens=null;prelLimpaMemoria();PRL.semChave=false;PRL.erro='';render();prelCfgMsg('Chave removida deste aparelho.')}
async function prelCfgTesta(){
  const digitada=(document.getElementById('prl_ck')?.value||'').trim();
  if(!digitada&&!prelTemAcesso()){prelCfgMsg('Sem chave ou login Google para testar.');return}
  prelCfgMsg('Testando…');
  try{
    const sess=!digitada?prelSessao():null;
    const url=sess?(sess.url+'/gh/laudos/contents/preliminares/indice.json'):('https://api.github.com/repos/'+PRL_REPO+'/contents/preliminares/indice.json');
    const auth=sess?('Bearer '+sess.sessionToken):('Bearer '+(digitada||prelChave()));
    const r=await fetch(url,{cache:'no-store',headers:{Authorization:auth,Accept:'application/vnd.github.raw',...(sess?{}:{'X-GitHub-Api-Version':'2022-11-28'})}});
    prelCfgMsg(r.ok?'Chave funcionando: enxerga os laudos.':r.status===404?'A chave entra, mas não enxerga preliminares/ (confira se é do repositório laudos-tutu-dados com Contents: Read-only).':r.status===401||r.status===403?'O GitHub recusou esta chave ('+r.status+').':'Não deu para testar agora (GitHub '+r.status+').');
  }catch(e){prelCfgMsg(navigator.onLine?'Não consegui falar com o GitHub agora.':'Sem conexão. Teste de novo quando voltar.')}
}
function prelRepinta(){if(typeof tela!=='undefined'&&tela==='notas'&&NT.prel&&typeof render==='function')render()}
const prelFaltaTopo=()=>{if(!PRL.itens)return '';const v=prelVis();return v.length?(prelFalta2(v)?' · '+prelFaltaTxt(prelFalta2(v)):' · tudo conferido'):''};
const prelContagem=()=>{if(!PRL.itens)return '';const t=prelVis().length;return t+(t===1?' laudo':' laudos')+(prelFiltroAtivo()?' de '+PRL.itens.length:'')};
function prelFiltroMuda(espera=false){
  clearTimeout(PRL.filtroTimer);
  const g=id=>document.getElementById(id)?.value||'';
  PRL.filtro={texto:g('prl_q'),de:g('prl_de'),ate:g('prl_ate'),so:g('prl_so')};PRL.dest=null;
  const l=document.getElementById('prl_lista');if(l){l.innerHTML=prelListaHtml();prelPares()}
  const n=document.getElementById('prl_cont');if(n)n.textContent=prelContagem();
  const q=document.getElementById('prl_pend');if(q)q.textContent=prelFaltaTopo();
}
function prelPeriodoSet(n){PRL.filtro={...PRL.filtro,...prelPeriodo(n)};prelRepinta()}
function prelLimpa(){clearTimeout(PRL.filtroTimer);PRL.filtro={texto:'',de:'',ate:'',so:''};PRL.dest=null;prelRepinta()}
function prelModoSet(m){PRL.modo=m==='exame'?'exame':'dia';try{localStorage.setItem('bcbr_prl_modo',PRL.modo)}catch(e){}prelRepinta()}
function vPreliminares(){
  prelSoltaAltura();
  setTimeout(prelPares,0);
  if(!PRL.itens&&!PRL.carregando&&!PRL.semChave&&!PRL.erro)setTimeout(()=>prelCarrega(),0);
  const f=PRL.filtro,topo=`<div class="prl-topo"><h1>Preliminares</h1><button class="b s" onclick="prelCarrega(true)" ${PRL.carregando?'disabled':''}>${PRL.carregando?'Atualizando…':'Atualizar'}</button></div>`;
  if(PRL.semChave&&!PRL.itens)return `<div class="prl">${topo}${prelFormChave()}</div>`;
  if(!PRL.itens)return `<div class="prl">${topo}${PRL.erro?`<p class="prl-erro" role="alert">${prelEsc(PRL.erro)}</p>`:`<p class="mut" role="status">Carregando o índice…</p>`}</div>`;
  return `<div class="prl">${topo}${PRL.erro?`<p class="prl-erro" role="alert">${prelEsc(PRL.erro)}</p>`:''}
   <div class="prl-filtros" role="search">
     <label class="prl-busca">Buscar<input id="prl_q" type="search" value="${prelEsc(f.texto)}" placeholder="exame, acesso, laudo ou &quot;frase exata&quot;" oninput="prelFiltroMuda(true)"></label>
    <label>De<input id="prl_de" type="date" value="${prelEsc(f.de)}" onchange="prelFiltroMuda()"></label>
    <label>Até<input id="prl_ate" type="date" value="${prelEsc(f.ate)}" onchange="prelFiltroMuda()"></label>
    <label>Mostrar<select id="prl_so" onchange="prelFiltroMuda()"><option value="">Todos</option><option value="mudou" ${f.so==='mudou'?'selected':''}>Só com correção</option><option value="naoconf" ${f.so==='naoconf'?'selected':''}>Só não conferidos</option><option value="naolidos" ${f.so==='naolidos'?'selected':''}>Só não lidos</option></select></label>
    <button class="b s" onclick="prelLimpa()">Limpar</button>
   </div>
   <div class="prl-per" role="group" aria-label="Período rápido">${[[1,'Hoje'],[3,'Últimos 3 dias'],[7,'Últimos 7 dias'],[30,'Últimos 30 dias']].map(([n,r])=>{const p=prelPeriodo(n);return `<button class="b s" aria-pressed="${f.de===p.de&&f.ate===p.ate}" onclick="prelPeriodoSet(${n})">${r}</button>`}).join('')}</div>
   <div class="prl-modo" role="group" aria-label="Modo da lista">${[['dia','Por dia'],['exame','Por exame']].map(([m,r])=>`<button class="b s" aria-pressed="${PRL.modo===m}" onclick="prelModoSet('${m}')">${r}</button>`).join('')}</div>
   <p class="mut prl-cont" aria-live="polite"><span id="prl_cont">${prelContagem()}</span><b class="prl-pendtot" id="prl_pend">${prelFaltaTopo()}</b></p>
   <div id="prl_lista">${prelListaHtml()}</div></div>`;
}


// Radio 1.65.0: estado unificado de sincronização, faixa fixa, detalhes, exportação de pendências e chave em Config > Sincronização.
const RD={ultima:0,enviando:0,erro:''};
function rdGancho(acao,a){
  if(acao==='inicio')RD.enviando++;
  if(acao==='fim')RD.enviando=Math.max(0,RD.enviando-(a||1));
  if(acao==='confirmou'||acao==='leitura'){RD.ultima=Date.now();RD.erro=''}
  if(acao==='erro')RD.erro=typeof RadioFila!=='undefined'?RadioFila.descreveErro(a):(a?.message||'Falha de sincronização');
  if(typeof RadioFila!=='undefined')RadioFila.atualizaUI();else rdPinta();
}
function rdEstado(){
  if(typeof RadioFila!=='undefined')return RadioFila.estadoResumo().curto||RadioFila.estadoResumo().texto;
  const s=SyncNotas.resumo?SyncNotas.resumo():SyncNotas.estado();
  if(s.volatil)return 'Pendente';
  if(navigator.onLine===false||window.BCBR?.semRede)return 'Sem internet';
  if((window.BCBR?.pausaAte||0)>Date.now()&&window.BCBR?.limiteMsg)return 'Limite GitHub';
  if(s.erro||SM.erro||RD.erro)return 'Erro';
  if(s.pendentes||s.enviando||SM.sujo||RD.enviando)return 'Salvando…';
  return s.ultima||RD.ultima?'Sincronizado':'Aguardando';
}
function rdPinta(est){
  const e=document.getElementById('rd_sync');if(!e)return;
  const r=est||(typeof RadioFila!=='undefined'?RadioFila.estadoResumo():{texto:rdEstado(),curto:rdEstado(),cls:''});
  const lbl=r.curto||r.texto;
  if(e.textContent!==lbl)e.textContent=lbl;
  if(e.title!==r.texto)e.title=r.texto;
  e.classList.toggle('rd-erro',r.cls==='err');
  e.classList.toggle('rd-pend',r.cls==='pend'||r.cls==='saving');
  e.classList.toggle('rd-ok',r.cls==='ok');
}
function rdJanela(titulo,html){const ov=ntModal('rd-modal',`<div class="nt-modal-t"><b>${esc(titulo)}</b><button type="button" class="nt-x" aria-label="Fechar">✕</button></div>${html}`);ov.querySelector('.nt-x').onclick=()=>ntModalFecha(ov);return ov}
async function rdTentarAgora(){
  if(typeof ntAntes==='function')ntAntes();
  if(typeof RadioFila!=='undefined')await RadioFila.tentarAgora('manual');
  else await rdSincronizar();
}
async function rdSincronizar(){
  if(typeof ntAntes==='function')ntAntes();
  if(typeof RadioFila!=='undefined'){await RadioFila.tentarAgora('manual');await smPuxar();RadioFila.atualizaUI();return}
  if(SM.sujo)await smMudar(()=>{},'sincronização manual');
  await SyncNotas.enviar();await smPuxar();rdPinta();
}
function rdIrConfigSync(){
  document.querySelectorAll('.nt-modal').forEach(m=>{try{ntModalFecha(m)}catch(e){m.remove()}});
  if(typeof cfgTab!=='undefined')cfgTab='sync';
  if(typeof go==='function')go('config');
}
function rdExportarPendencias(){
  try{
    const dados=typeof RadioFila!=='undefined'?RadioFila.exportarObjeto():{geradoEm:new Date().toISOString(),pendentes:[]};
    const stamp=new Date().toISOString().slice(0,16).replace(/[:T]/g,'-');
    const url=URL.createObjectURL(new Blob([JSON.stringify(dados,null,2)],{type:'application/json;charset=utf-8'}));
    const a=document.createElement('a');a.href=url;a.download=`radio-pendencias-${stamp}.json`;a.click();
    setTimeout(()=>URL.revokeObjectURL(url),1000);
    if(typeof toast==='function')toast('Pendências exportadas');
  }catch(e){if(typeof toast==='function')toast('Não foi possível exportar: '+e.message)}
}
function rdFormataIdade(ms){
  const s=Math.max(0,Math.floor(ms/1000));
  if(s<60)return 'agora';
  const m=Math.floor(s/60);
  if(m<60)return `há ${m} min`;
  const h=Math.floor(m/60);
  return `há ${h} h ${m%60} min`;
}
function rdRenderDetalhesHtml(){
  const est=typeof RadioFila!=='undefined'?RadioFila.estadoResumo():{texto:rdEstado(),chaveErro:false,pendentes:0};
  const itens=typeof RadioFila!=='undefined'?RadioFila.listar(false):[];
  const agora=Date.now();
  const tipoLab={nota:'Nota',progresso:'Progresso',semana:'Semana'};
  const listaHtml=itens.length
    ?`<ul class="rd-lista">${itens.map(it=>`<li><span class="rd-tag">${esc(tipoLab[it.tipo]||it.tipo)}</span> <span class="rd-it-t">${esc(it.titulo)}</span> <span class="mut">(${esc(rdFormataIdade(agora-(it.criadoEm||agora)))})</span>${it.detalhe?`<div class="mut rd-it-d">${esc(it.detalhe)}</div>`:''}${it.erro?`<div class="rd-it-e">${esc(it.erro)}</div>`:''}</li>`).join('')}</ul>`
    :'<p class="mut">Nenhuma alteração pendente. Tudo confirmado no GitHub.</p>';
  return `<p class="rd-det-st"><b>Estado:</b> ${esc(est.texto)}</p>
    <div class="row" style="margin:10px 0">
      <button type="button" class="b" data-sync>Tentar agora</button>
      <button type="button" class="b s" data-exp>Exportar pendências</button>
      ${est.chaveErro?'<button type="button" class="b s" onclick="rdIrConfigSync()">Config › Sincronização</button>':''}
    </div>
    <h3>Pendentes (${itens.length})</h3>${listaHtml}`;
}
function rdSyncAbre(){
  const ov=rdJanela('Sincronização',`<div id="rd_det_box">${rdRenderDetalhesHtml()}</div>`);
  const liga=()=>{
    const bSync=ov.querySelector('[data-sync]'),bExp=ov.querySelector('[data-exp]');
    if(bExp)bExp.onclick=()=>rdExportarPendencias();
    if(bSync)bSync.onclick=async e=>{
      e.target.disabled=true;
      try{await rdTentarAgora()}finally{
        const box=ov.querySelector('#rd_det_box');
        if(box){box.innerHTML=rdRenderDetalhesHtml();liga()}
      }
    };
  };
  liga();
}
function rdCfgSyncHtml(){
  const tk=(()=>{try{return localStorage.getItem('bcbr_gh_token')||''}catch(e){return ''}})();
  const sess=typeof BCBR!=='undefined'&&BCBR?.sessaoGoogle?BCBR.sessaoGoogle():null;
  const est=typeof RadioFila!=='undefined'?RadioFila.estadoResumo():{texto:rdEstado(),pendentes:0};
  const googleCard=`<div class="card"><h3>Conta Google</h3>
    ${sess
      ? `<p class="mut">Conectado como <b>${esc(sess.email||'Google')}</b>${sess.shared?' · <b>PC compartilhado</b> (sai ao fechar a aba)':''}.</p>
         <div class="row"><button type="button" class="b" onclick="BCBR?.sairGoogle?.()">Sair da conta Google</button></div>`
      : `<p class="mut">Não conectado via Google neste aparelho.</p>
         <div class="row"><button type="button" class="b s" onclick="BCBR?.config?.()">Entrar com Google</button></div>`}
  </div>`;
  return `${googleCard}<div class="card"><h3>Chave do GitHub (banco-cbr-app)</h3>
    <p class="mut">Token fine-grained com permissão <b>Contents: Read and write</b> no repositório <b>${esc(typeof BCBR!=='undefined'?BCBR.REPO:'banco-cbr-app')}</b>.</p>
    <p class="mut">Estado atual: <b>${esc(est.texto)}</b></p>
    <label style="display:block;margin-bottom:10px">Chave atual<input id="cfg_gh_tk" type="password" style="width:100%" value="${esc(tk)}" placeholder="ghp_... ou github_pat_..."></label>
    <div class="row">
      <button type="button" class="b" onclick="rdCfgSalvaChave()">Salvar chave</button>
      <button type="button" class="b s" onclick="rdCfgTestaChave()">Testar chave</button>
      <button type="button" class="b s" onclick="rdSyncAbre()">Ver pendências (${est.pendentes||0})</button>
    </div>
  </div>`;
}
async function rdCfgSalvaChave(){
  const el=document.getElementById('cfg_gh_tk');if(!el)return;
  const v=el.value.trim();
  if(!v){if(typeof toast==='function')toast('Informe uma chave válida do GitHub.');return}
  try{localStorage.setItem('bcbr_gh_token',v);localStorage.removeItem('bcbr_auth_aviso')}catch(e){}
  try{await window.BCBR?.passarChaveSW?.()}catch(e){}
  window.BCBR?.limpaChaveErro?.();
  if(typeof toast==='function')toast('Chave salva — tentando sincronizar…');
  await rdTentarAgora();
  if(typeof render==='function'&&typeof cfgPainelAberto==='function'&&cfgPainelAberto())render();
}
async function rdCfgTestaChave(){
  const el=document.getElementById('cfg_gh_tk'),digitada=el?el.value.trim():'';
  const salva=(()=>{try{return localStorage.getItem('bcbr_gh_token')||''}catch(e){return ''}})();
  if(!digitada&&!salva){if(typeof toast==='function')toast('Informe uma chave antes de testar.');return}
  try{
    if(digitada&&digitada!==salva){
      const r=await fetch(`https://api.github.com/repos/${window.BCBR.REPO}`,{cache:'no-store',headers:{Authorization:'Bearer '+digitada,Accept:'application/vnd.github+json'}});
      if(!r.ok)throw new Error('GitHub '+r.status);
      if(typeof toast==='function')toast('Chave válida! Clique em Salvar chave para aplicar.');
    }else{
      window.BCBR?.limpaChaveErro?.();
      await window.BCBR?.api?.(`/repos/${window.BCBR.REPO}`);
      window.BCBR?.limpaChaveErro?.();
      if(typeof toast==='function')toast('Chave válida!');
    }
  }catch(e){
    if(typeof toast==='function')toast('Falha na chave: '+(e?.message||'inválida'));
  }
  if(typeof RadioFila!=='undefined')RadioFila.atualizaUI();
}
function rdUsoLocal(){
  const chaves=[];let bytes=0,erro=false;
  try{for(let i=0;i<localStorage.length;i++){const chave=localStorage.key(i);if(chave===null)continue;const valor=localStorage.getItem(chave);if(valor===null)continue;const tamanho=(chave.length+valor.length)*2;bytes+=tamanho;chaves.push({chave,bytes:tamanho})}}catch(e){erro=true}
  chaves.sort((a,b)=>b.bytes-a.bytes||a.chave.localeCompare(b.chave));return {bytes,chaves:chaves.slice(0,8),erro};
}
const rdKB=bytes=>(bytes/1024).toFixed(1);
async function rdStorageAtualiza(){
  await Promise.resolve();
  if(!RD.persistTentada){RD.persistTentada=true;try{RD.persist=typeof navigator.storage?.persist==='function'?await navigator.storage.persist():null}catch(e){RD.persist=null}}
  let texto='Estimativa do navegador indisponível.';
  try{if(typeof navigator.storage?.estimate==='function'){const e=await navigator.storage.estimate();if(Number.isFinite(e.usage)&&Number.isFinite(e.quota))texto=`Armazenamento da origem (navegador): ${rdKB(e.usage)} KB usados / ${rdKB(e.quota)} KB de cota.`}}catch(e){}
  texto+=' Armazenamento persistente: '+(RD.persist===true?'concedido.':RD.persist===false?'não concedido.':'indisponível.');
  const el=document.getElementById('rd_estimativa');if(el)el.textContent=texto;
}
function rdBackupHtml(){
  const uso=rdUsoLocal();rdStorageAtualiza();
  return `<div class="card"><h3>Backup e recuperação</h3><p><a href="https://github.com/${esc(BCBR.REPO)}/tree/backups" target="_blank" rel="noopener noreferrer">Abrir backup diário</a></p><p>Páginas: use Versões no menu da página. A cópia abaixo inclui as páginas disponíveis online e as pendentes deste aparelho.</p><button type="button" class="b" onclick="rdBaixar()">Baixar cópia agora</button> <button type="button" class="b s" onclick="rdExportarPendencias()">Exportar pendências</button><p>localStorage: ${uso.erro?'leitura indisponível':rdKB(uso.bytes)+' KB usados'} (estimativa UTF-16 de chaves e valores).</p><p>8 maiores chaves:</p><ol style="overflow-wrap:anywhere">${uso.chaves.map(c=>`<li>${esc(c.chave)}: ${rdKB(c.bytes)} KB</li>`).join('')}</ol><p id="rd_estimativa" aria-live="polite">Consultando armazenamento do navegador…</p></div>`;
}
async function rdBaixar(){
  ntAntes();const paginas=[];
  try{for(const p of await SyncNotas.listarPaginas())paginas.push(await SyncNotas.abrirPagina(p.id));
    const url=URL.createObjectURL(new Blob([JSON.stringify({plano:SM.d,paginas},null,2)],{type:'application/json;charset=utf-8'})),a=document.createElement('a');a.href=url;a.download='radio-'+new Date().toISOString().slice(0,10)+'.json';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
  }catch(e){toast('Não foi possível completar a cópia: '+e.message)}
}
window.addEventListener('pageshow',()=>smPuxar());
window.addEventListener('online',()=>rdPinta());window.addEventListener('offline',()=>rdPinta());
setInterval(()=>rdPinta(),1000);


// Busca global (1.42): Ctrl+P (e Ctrl+K fora do texto das Notas) em qualquer aba. Procura em blocos das Notas, páginas, tarefas, eventos do calendário,
// questões, laudos dos Preliminares (1.54.0, só em memória: ver prelBuscaLaudos) e, se o app tiver, Resumos (função global resumosBusca() -> [{id,titulo,texto,abre}]). Busca própria: sem acento, minúsculas, por palavras.
// Ranking = relevância x frecência. A frecência vem de contadores LOCAIS (localStorage bcbr_busca_freq): só quantas vezes e quando, nunca o conteúdo.
const BG_FREQ='bcbr_busca_freq',BG_POR_TIPO=12,BG_LAUDOS=20,BG_PG_CACHE='notas:busca:v1';
const BG_TIPOS=[['pagina','Páginas'],['questao','Questões'],['flashcard','Flashcards'],['banco_laudo','Banco de Laudos'],['laudo','Preliminares'],['tarefa','Tarefas'],['evento','Calendário'],['resumo','Resumos'],['nota','Notas']];
function bgFreqLer(){try{const o=JSON.parse(localStorage.getItem(BG_FREQ)||'{}');return o&&typeof o==='object'&&!Array.isArray(o)?o:{}}catch(e){return {}}}
function bgFreqConta(chave){
  const f=bgFreqLer(),x=f[chave]||{n:0,t:0};f[chave]={n:x.n+1,t:Date.now()};
  const ks=Object.keys(f);if(ks.length>300)ks.sort((a,b)=>f[a].t-f[b].t).slice(0,ks.length-300).forEach(k=>delete f[k]);
  try{localStorage.setItem(BG_FREQ,JSON.stringify(f))}catch(e){}
}
// 1 sem uso; cresce com o log do número de usos e cai pela metade a cada 14 dias sem uso.
const bgFrecencia=(x,agora)=>x?1+Math.log2(1+(x.n||0))*Math.pow(.5,Math.max(0,agora-(x.t||0))/(14*864e5)):1;
const bgTokens=q=>ntNorma(q).split(/\s+/).filter(Boolean);
// Cada palavra digitada precisa aparecer (no título vale mais; começo de palavra vale mais). 0 = não casa.
function bgPontua(tokens,d){
  let s=0;
  for(const t of tokens){
    if(d.tn.includes(t))s+=(d.tn.startsWith(t)||d.tn.includes(' '+t))?5:3;
    else if(d.cn.includes(t))s+=d.cn.includes(' '+t)?2:1;
    else return 0;
  }
  return s;
}
// Resultados: [{d,s}] por tipo na ordem de BG_TIPOS, até BG_POR_TIPO cada. Sem texto: os usados recentemente.
function bgBusca(q,docs,freq,agora=Date.now()){
  const tokens=bgTokens(q);
  if(!tokens.length)return docs.filter(d=>freq[d.chave]).sort((a,b)=>freq[b.chave].t-freq[a.chave].t).slice(0,10).map(d=>({d,s:0}));
  const por={};
  for(const d of docs){const s=bgPontua(tokens,d);if(s)(por[d.tipo]??=[]).push({d,s:s*bgFrecencia(freq[d.chave],agora)})}
  return BG_TIPOS.flatMap(([t])=>(por[t]||[]).sort((a,b)=>b.s-a.s).slice(0,BG_POR_TIPO));
}
// Texto corrido de um nó do ProseMirror (JSON).
function bgTextoNo(n){
  if(!n)return '';if(typeof n.text==='string')return n.text;
  const f=n.content||[];return f.map(bgTextoNo).join(f.some(x=>x.text!==undefined)?'':' ');
}
const bgEsc=s=>esc(String(s));
let bgViva=null;   // função da janela aberta, chamada pelo download dos laudos a cada par (status "carregando laudos N/M" e resultados novos)
// Laudos dos Preliminares: acesso · exame · data; o trecho vem do definitivo (ou do preliminar se a palavra só está nele). Não entram na frecência (guardaria o número do acesso).
function bgLaudos(q){
  const b=prelBuscaLaudos(q,BG_LAUDOS),rot={definitivo:'Definitivo',preliminar:'Preliminar',ambos:'Preliminar e definitivo'};
  return b.lista.map(r=>({s:0,d:{tipo:'laudo',id:r.ac,chave:'laudo:'+r.ac,titulo:r.ac+' · '+(r.i.exame||'Sem nome')+' · '+prelData(r.i.data),sub:'Preliminares · '+rot[r.onde],corpo:r.x.t,tn:'',cn:r.x.n,abre:()=>prelIrLaudo(r.ac,b.tk,r.onde)}}));
}
const bgArea=q=>typeof AREA_BY!=='undefined'?AREA_BY[q._a]?.nome:'';
let bgPgIdx={},bgPgCarregado=false,bgPgHidratando=null,bgPgStatus='',bgPgTimer=null;
const bgPgTexto=doc=>(doc?.blocos||[]).map(b=>bgTextoNo(b.conteudo)).join(' ').replace(/\s+/g,' ').trim();
function bgPgSalvaCache(){
  if(typeof SyncNotas==='undefined'||!SyncNotas?.cacheGravar)return;
  if(bgPgTimer)clearTimeout(bgPgTimer);
  bgPgTimer=setTimeout(()=>{bgPgTimer=null;try{SyncNotas.cacheGravar(BG_PG_CACHE,bgPgIdx)}catch(e){}},800);
}
function bgPgAtualiza(p,sha){
  if(!p||!p.id)return;
  if(p.excluida){if(bgPgIdx[p.id]){delete bgPgIdx[p.id];bgPgSalvaCache()}return}
  if(!p.doc)return;
  bgPgIdx[p.id]={sha:sha||p.sha||bgPgIdx[p.id]?.sha||'',atualizado:p.atualizado||bgPgIdx[p.id]?.atualizado||'',titulo:p.titulo||'Sem título',pasta:p.pasta||'',oculta:!!p.oculta,mae:p.origem?.mae||bgPgIdx[p.id]?.mae||'',txt:bgPgTexto(p.doc)};
  bgPgSalvaCache();
}
function bgTrilhaPagina(p,pgMap,pastas){
  const anc=[],vistos=new Set([p.id]);
  let cur=p,raiz=p;
  for(let i=0;i<6;i++){
    const maeId=cur?.origem?.mae||bgPgIdx[cur?.id]?.mae;
    if(!maeId||vistos.has(maeId))break;
    vistos.add(maeId);
    const m=pgMap.get(maeId)||bgPgIdx[maeId];
    if(!m)break;
    anc.unshift(m.titulo||'Sem título');
    raiz=m;cur=m;
  }
  const pastaId=raiz?.pasta??p.pasta??bgPgIdx[p.id]?.pasta??'';
  const pastaNome=pastas?.find(f=>f.id===pastaId)?.titulo||'';
  return [pastaNome,...anc].filter(Boolean).join(' › ')||'Notas';
}
function bgPgSincronizaMeta(){
  const metas=typeof SyncNotas!=='undefined'&&SyncNotas?.paginasMeta?SyncNotas.paginasMeta():(typeof ntPaginas==='function'?ntPaginas():[]);
  const abertas=typeof ntPaginas==='function'?ntPaginas():[];
  const abMap=new Map(abertas.map(p=>[p.id,p]));
  const ids=new Set(metas.map(m=>m.id));
  if(metas.length&&(typeof SyncNotas==='undefined'||SyncNotas?.estado?.().indiceConhecido!==false)){
    let apagou=false;
    for(const id of Object.keys(bgPgIdx))if(!ids.has(id)){delete bgPgIdx[id];apagou=true}
    if(apagou)bgPgSalvaCache();
  }
  const faltam=[];
  for(const m of metas){
    const ab=abMap.get(m.id);
    if(ab?.doc){bgPgAtualiza(ab,m.sha);continue}
    const cur=bgPgIdx[m.id];
    if(cur){cur.titulo=m.titulo||cur.titulo;cur.pasta=m.pasta??cur.pasta;cur.oculta=!!m.oculta}
    const desatualizado=!cur||(m.sha&&cur.sha!==m.sha)||(!m.sha&&m.atualizado&&cur.atualizado!==m.atualizado);
    if(desatualizado)faltam.push(m);
  }
  return faltam;
}
async function bgPgHidrata(){
  if(bgPgHidratando)return bgPgHidratando;
  bgPgHidratando=(async()=>{
    try{
      if(!bgPgCarregado){
        bgPgCarregado=true;
        const c=typeof SyncNotas!=='undefined'&&SyncNotas?.cacheLer?await SyncNotas.cacheLer(BG_PG_CACHE):null;
        if(c&&typeof c==='object')bgPgIdx={...c,...bgPgIdx};
      }
      if(typeof SyncNotas!=='undefined'&&SyncNotas?.paginasMeta&&!SyncNotas.paginasMeta().length&&SyncNotas.listarPaginasCache){
        await SyncNotas.listarPaginasCache().catch(()=>{});
      }
      bgViva?.();
      const faltam=bgPgSincronizaMeta();
      if(!faltam.length){bgPgStatus='';return}
      const rede=[];
      for(const m of faltam){
        const c=typeof SyncNotas!=='undefined'&&SyncNotas?.lerCachePagina?await SyncNotas.lerCachePagina(m.id):null;
        if(c?.p?.doc&&(!m.sha||c.sha===m.sha)){bgPgAtualiza(c.p,c.sha||m.sha)}
        else rede.push(m);
      }
      if(rede.length)bgViva?.();
      let feito=0,idx=0;
      const worker=async()=>{
        while(idx<rede.length){
          if(typeof BCBR!=='undefined'&&BCBR?.cotaBaixa?.())break;
          const m=rede[idx++];
          bgPgStatus=`indexando páginas ${feito}/${rede.length}`;bgViva?.();
          try{
            const r=typeof SyncNotas!=='undefined'&&SyncNotas?.baixarPaginaParaIndice?await SyncNotas.baixarPaginaParaIndice(m.id):null;
            if(r?.p?.doc)bgPgAtualiza(r.p,r.sha||m.sha);
          }catch(e){if(e?.limite||e?.status===403||e?.status===429)break}
          feito++;bgPgStatus=`indexando páginas ${feito}/${rede.length}`;bgViva?.();
        }
      };
      if(rede.length)await Promise.all([worker(),worker(),worker(),worker()]);
    }finally{bgPgStatus='';bgPgHidratando=null;bgViva?.()}
  })();
  return bgPgHidratando;
}
if(typeof window!=='undefined')window.bgSyncNotifica=(id,p)=>{if(id&&p)bgPgAtualiza(p,p.sha);else bgPgHidrata().catch(()=>{})};
const bgBL={pronto:false,carregando:null,docs:[]};
let bgBlStatus='';
function bgBancoLaudosTexto(r){
  const ps=(r.pars||[]).map(x=>typeof x==='string'?x:(x?.t||x?.texto||'')).join(' ');
  return [r.titulo,r.exame,r.resumo,r.conclusao,ps].filter(Boolean).join(' ').replace(/\s+/g,' ').trim();
}
function bgBancoLaudosDocs(regs){
  return (regs||[]).filter(r=>r&&!r.apagado&&!r.lixeira).map(r=>{
    const tit=String(r.titulo||r.exame||r.accOriginal||r.acc||'Laudo').trim();
    const acc=String(r.accOriginal||r.acc||'');
    const sub=['Banco de Laudos',r.mod,r.data,acc].filter(Boolean).join(' · ');
    const corpo=bgBancoLaudosTexto(r);
    return {tipo:'banco_laudo',id:r.acc||acc,chave:'banco_laudo:'+(r.acc||acc),titulo:tit,sub,corpo,tn:ntNorma(tit),cn:ntNorma([tit,r.mod,r.exame,r.orgao,acc,corpo].filter(Boolean).join(' ')),abre:()=>bgIrBancoLaudos(acc||tit)};
  });
}
async function bgBancoLaudosCarrega(){
  if(bgBL.pronto)return bgBL.docs;
  if(bgBL.carregando)return bgBL.carregando;
  if(typeof indexedDB==='undefined'){bgBL.pronto=true;return bgBL.docs}
  bgBL.carregando=(async()=>{
    try{
      bgBlStatus='carregando Banco de Laudos';bgViva?.();
      const regs=await new Promise(ok=>{
        let novo=false;
        const req=indexedDB.open('bancoLaudosApp',1);
        req.onupgradeneeded=e=>{novo=true;try{e.target.transaction.abort()}catch(x){}};
        req.onerror=()=>ok([]);
        req.onsuccess=()=>{
          const db=req.result;
          if(novo||!db.objectStoreNames.contains('laudos')){try{db.close()}catch(x){}ok([]);return}
          try{
            const tx=db.transaction('laudos','readonly'),all=tx.objectStore('laudos').getAll();
            all.onsuccess=()=>{try{db.close()}catch(x){}ok(all.result||[])};
            all.onerror=()=>{try{db.close()}catch(x){}ok([])};
          }catch(x){try{db.close()}catch(e){}ok([])}
        };
      });
      bgBL.docs=bgBancoLaudosDocs(regs);
      bgBL.pronto=true;
    }catch(e){bgBL.pronto=true}
    finally{bgBlStatus='';bgBL.carregando=null;bgViva?.()}
    return bgBL.docs;
  })();
  return bgBL.carregando;
}
if(typeof window!=='undefined')window.bgBancoLaudosInvalida=()=>{bgBL.pronto=false;bgBL.docs=[]};
function bgDocs(){
  const docs=[],add=(tipo,id,titulo,corpo,abre,sub)=>{titulo=String(titulo||'').trim();corpo=String(corpo||'');docs.push({tipo,id,chave:tipo+':'+id,titulo,sub:sub||'',corpo,tn:ntNorma(titulo),cn:ntNorma(corpo),abre})};
  const d=typeof SM!=='undefined'?SM.d:null;
  for(const b of []){
    const txt=bgTextoNo(b.conteudo).trim();if(!txt)continue;
    const sum=b.conteudo?.type==='details'?bgTextoNo(b.conteudo.content?.find(x=>x.type==='detailsSummary')).trim():'';
    add('nota',b.id,sum||txt.slice(0,70),txt,()=>bgIrNota(b.id));
  }
  const metas=typeof SyncNotas!=='undefined'&&SyncNotas?.paginasMeta?SyncNotas.paginasMeta():[];
  const abertas=typeof ntPaginas==='function'?ntPaginas():[];
  const pgMap=new Map();
  for(const m of metas)pgMap.set(m.id,m);
  for(const p of abertas)pgMap.set(p.id,{...pgMap.get(p.id),...p});
  for(const [id,idx] of Object.entries(bgPgIdx))if(!pgMap.has(id)&&!metas.length)pgMap.set(id,{id,...idx});
  for(const p of pgMap.values()){
    const idx=bgPgIdx[p.id];
    const titulo=p.titulo||idx?.titulo||'Sem título';
    const corpo=p.doc?bgPgTexto(p.doc):(idx?.txt||'');
    const trilha=bgTrilhaPagina(p,pgMap,d?.notasPaginas?.pastas);
    docs.push({tipo:'pagina',id:p.id,chave:'pagina:'+p.id,titulo,sub:trilha,corpo,tn:ntNorma(titulo),cn:ntNorma(corpo+' '+trilha),abre:qStr=>bgIrPagina(p.id,qStr)});
  }
  for(const t of d?.tarefas||[])add('tarefa',t.id,t.texto,[t.det,...(t.subtarefas||[]).map(s=>s.texto)].filter(Boolean).join(' '),()=>bgIrTarefa(t.id),(t.dia&&t.dia.length===10?t.dia.slice(8)+'/'+t.dia.slice(5,7):'')+(t.feito?' · feita':''));
  for(const [iso,x] of Object.entries(d?.dias||{})){
    const rot=iso.slice(8)+'/'+iso.slice(5,7)+'/'+iso.slice(0,4);
    for(const e of x.ev||[])add('evento','m'+e.id,e.t,'',()=>bgIrDia(iso),rot);
    if(x.agenda&&String(x.agenda).trim())add('evento','a'+iso,String(x.agenda).split('\n')[0],x.agenda,()=>bgIrDia(iso),rot);
  }
  for(const e of (typeof SM!=='undefined'&&SM.agenda)||[]){const iso=String(e.inicio||'').slice(0,10);if(iso.length===10)add('evento','g'+iso+(e.titulo||''),e.titulo,e.local||'',()=>bgIrDia(iso),iso.slice(8)+'/'+iso.slice(5,7)+'/'+iso.slice(0,4))}
  if(typeof Q!=='undefined'){
    const ponLen=typeof pon!=='undefined'&&pon?Object.keys(pon).length:0;
    if(bgQ.n!==Q.length||bgQ.ref!==Q[0]||bgQ.ult!==Q[Q.length-1]||bgQ.pon!==ponLen){
      bgQ.n=Q.length;bgQ.ref=Q[0];bgQ.ult=Q[Q.length-1];bgQ.pon=ponLen;
      bgQ.docs=Q.map(q=>{
        const alts=q.alts?Object.values(q.alts).join(' '):'';
        const com=typeof q.coment==='string'?q.coment:(q.coment&&typeof q.coment==='object'?Object.values(q.coment).join(' '):'');
        const nota=typeof pon!=='undefined'&&pon?.['n:'+q.id]?String(pon['n:'+q.id]):'';
        const corpo=[q.enunciado,alts,com,q.claudeMd,nota].filter(Boolean).join(' ');
        const arr=v=>Array.isArray(v)?v:typeof v==='string'?[v]:v&&typeof v==='object'?Object.values(v).flat():[];
        const meta=[bgArea(q),...arr(q.cl),...arr(q.tags),...arr(q.pr_tags)].filter(Boolean).join(' ');
        return {tipo:'questao',id:q.id,chave:'questao:'+q.id,titulo:'Questão '+(q.n??'—'),sub:['Questões',bgArea(q),...(q.cl||[]).slice(0,2)].filter(Boolean).join(' › '),corpo,tn:ntNorma('Questão '+(q.n??'')),cn:ntNorma(corpo+' '+meta),abre:()=>bgIrQuestao(q.id)};
      });
    }
    docs.push(...bgQ.docs);
  }
  if(typeof cards!=='undefined'&&Array.isArray(cards)){
    const ult=cards[cards.length-1];
    if(bgFc.n!==cards.length||bgFc.ref!==cards[0]||bgFc.ult!==ult){
      bgFc.n=cards.length;bgFc.ref=cards[0];bgFc.ult=ult;
      bgFc.docs=cards.filter(c=>!c.x).map(c=>{
        const f=typeof fcTxt==='function'?fcTxt(c.f):String(c.f||'');
        const v=typeof fcTxt==='function'?fcTxt(c.v):String(c.v||'');
        const tema=typeof fcMeta==='function'?fcMeta(c).tema:'';
        const titulo=f.slice(0,120)||'(sem frente)';
        const corpo=[f,v].filter(Boolean).join(' — ');
        const sub=['Flashcards',tema,c.tg].filter(Boolean).join(' · ');
        return {tipo:'flashcard',id:c.id,chave:'flashcard:'+c.id,titulo,sub,corpo,tn:ntNorma(titulo),cn:ntNorma(corpo+' '+(c.tg||'')+' '+tema),abre:()=>bgIrFlashcard(c.id)};
      });
    }
    docs.push(...bgFc.docs);
  }
  if(bgBL.docs.length)docs.push(...bgBL.docs);
  if(typeof resumosBusca==='function'){try{for(const r of resumosBusca()||[])add('resumo',r.id,r.titulo,r.texto,r.abre)}catch(e){}}
  return docs;
}
const bgQ={n:-1,ref:null,ult:null,pon:-1,docs:[]};   // índice das questões: montado uma vez por sessão e reaproveitado
const bgFc={n:-1,ref:null,ult:null,docs:[]};

// ----- navegação -----
function bgEspera(fn,t=40){if(typeof NT!=='undefined'&&tela==='notas'&&NT.ed&&NT.el?.isConnected)fn();else if(t>0)setTimeout(()=>bgEspera(fn,t-1),50)}
function bgIrNota(id){
  go('notas');
  bgEspera(()=>{
    const ed=NT.ed;let pos=null;ed.state.doc.forEach((n,off)=>{if(pos==null&&n.attrs.id===id)pos=off});
    if(pos==null){toast('Esse bloco não existe mais.');return}
    const n=ed.state.doc.nodeAt(pos);
    if(n.type.name==='details'){const dom=ed.view.nodeDOM(pos);if(dom instanceof Element){ntPoeAberto(dom,true);ntAbertoSalva(id,true)}}
    try{ed.view.dispatch(ed.state.tr.setSelection(TT.pm.state.Selection.near(ed.state.doc.resolve(pos+1))))}catch(e){}
    const dom=ed.view.nodeDOM(pos);if(dom instanceof Element){dom.scrollIntoView({block:'center'});dom.classList.add('nt-flash');setTimeout(()=>dom.classList.remove('nt-flash'),1500)}
    ed.view.focus();
  });
}
async function bgIrPagina(id,qStr=''){
  if(typeof tela!=='undefined'&&tela!=='notas'&&typeof go==='function')go('notas');
  await ntPainelAbre(id);
  const tokens=bgTokens(qStr||'');if(!tokens.length)return;
  const p=typeof pgAchar==='function'?pgAchar(id):null;
  const tn=ntNorma(p?.titulo||'');
  if(tokens.every(t=>tn.includes(t)))return;
  const abreBusca=(n=40)=>{
    if(typeof NT!=='undefined'&&NT.pagina===id&&NT.ed&&NT.el?.isConnected&&typeof ntBuscaAbre==='function'){
      ntBuscaAbre(NT);
      const inp=NT.buscaEl?.querySelector('input');
      if(inp){inp.value=qStr.trim();ntBuscaSet(NT,qStr.trim(),0);ntBuscaPinta(NT);ntBuscaMostra(NT)}
    }else if(n>0)setTimeout(()=>abreBusca(n-1),50);
  };
  abreBusca();
}
function bgIrBancoLaudos(busca){
  const qStr=String(busca||'');
  if(typeof window!=='undefined')window._blBuscaInicial=qStr;
  if(typeof go==='function')go('notas');
  if(typeof ntLaudosAbre==='function')ntLaudosAbre();
  if(typeof window!=='undefined'&&typeof window._blIrPara==='function')window._blIrPara(qStr);
}
function bgIrFlashcard(id){
  const c=typeof cardBy==='function'?cardBy(id):(typeof cards!=='undefined'?cards.find(x=>x.id===id):null);
  if(!c)return;
  if(typeof fcTags!=='undefined')fcTags.clear();
  if(typeof fcTema!=='undefined')fcTema='';
  if(typeof fcImg!=='undefined')fcImg='todos';
  if(typeof fcSec!=='undefined')fcSec.nav=true;
  if(typeof fcBusca!=='undefined'){
    const txt=typeof fcTxt==='function'?fcTxt(c.f):String(c.f||'');
    fcBusca=txt.slice(0,40);
  }
  go('fc');
  if(typeof fcEditAbre==='function')setTimeout(()=>fcEditAbre(id),60);
}
function bgIrTarefa(id){
  go('tarefas');
  setTimeout(()=>{const r=document.querySelector(`.sm-row[data-tid="${id}"]`);if(r){r.scrollIntoView({block:'center'});r.classList.add('nt-flash');setTimeout(()=>r.classList.remove('nt-flash'),1500)}else if(smTar(id))smEdita(id)},60);
}
function bgIrDia(iso){go('semana');SM.mes=iso.slice(0,7);SM.semana=smDom(iso);smSel(iso)}
function bgIrQuestao(id){
  const q=QID[id];if(!q)return;
  bf={a:'',d:'',s:'',c:'',p:''};bq=q.n!=null?String(q.n):q.enunciado.slice(0,40);bLim=1e9;bAbertos.add(id);go('banco');
  setTimeout(()=>{const el=document.querySelector(`details.bq[data-qid="${id}"]`);if(el){el.scrollIntoView({block:'start'});el.classList.add('nt-flash');setTimeout(()=>el.classList.remove('nt-flash'),1500)}},60);
}

// ----- janela -----
function bgSnippet(d,tokens){
  const t=tokens.find(x=>d.cn.includes(x)),i=t?d.cn.indexOf(t):-1;
  if(i<0||i>=d.corpo.length)return bgEsc(d.sub);
  const a=Math.max(0,i-30);
  return (d.sub?bgEsc(d.sub)+' · ':'')+(a>0?'…':'')+bgEsc(d.corpo.slice(a,i))+'<mark>'+bgEsc(d.corpo.slice(i,i+t.length))+'</mark>'+bgEsc(d.corpo.slice(i+t.length,i+t.length+60));
}
function bgAbre(){
  const aberta=document.querySelector('.bg-m');if(aberta){ntModalFecha(aberta.closest('.nt-modal'));return}
  if(typeof NT!=='undefined'&&NT.sujo&&NT.ed&&typeof ntSalvaDoc==='function')try{ntSalvaDoc(NT)}catch(e){}
  const ov=ntModal('bg-modal',`<input type="text" class="bg-in" placeholder="Buscar em páginas (R3, Atlas, Aulas, Resumos), questões, flashcards, Banco de Laudos, Preliminares..." aria-label="Busca global" autocomplete="off" spellcheck="false"><div class="bg-st mut" aria-live="polite"></div><div class="bg-l" role="listbox"></div>`);
  ov.firstElementChild.classList.add('bg-m');
  const q=ov.querySelector('.bg-in'),l=ov.querySelector('.bg-l'),st=ov.querySelector('.bg-st'),freq=bgFreqLer();let docs=bgDocs(),res=[],sel=0,visto=-1,tm=0;
  const pinta=()=>{
    const t0=performance.now();res=bgBusca(q.value,docs,freq);visto=typeof PRL!=='undefined'?PRL.idxv:-1;if(bgTokens(q.value).length&&typeof prelBuscaLaudos==='function')res=res.concat(bgLaudos(q.value));sel=Math.min(sel,Math.max(0,res.length-1));
    const tokens=bgTokens(q.value);let h='',ult='';
    if(!tokens.length&&res.length)h='<div class="bg-h">Recentes</div>';
    res.forEach((r,i)=>{
      if(tokens.length&&r.d.tipo!==ult){ult=r.d.tipo;h+=`<div class="bg-h">${BG_TIPOS.find(x=>x[0]===ult)[1]}</div>`}
      h+=`<button type="button" role="option" class="bg-it${i===sel?' sel':''}" data-i="${i}"><b>${bgEsc(r.d.titulo||'(sem título)')}</b><small>${bgSnippet(r.d,tokens)}</small></button>`;
    });
    if(!res.length)h=`<p class="bg-v">${tokens.length?'Nada encontrado.':'Digite para buscar. O que você abrir aparece aqui como recente.'}</p>`;
    l.innerHTML=h;l.querySelector('.sel')?.scrollIntoView({block:'nearest'});ov.dataset.ms=String(Math.round(performance.now()-t0));
  };
  const vai=r=>{if(!r)return;ntModalFecha(ov);if(r.d.tipo!=='laudo')bgFreqConta(r.d.chave);r.d.abre(q.value)};
  // laudos e páginas indexando em segundo plano: status discreto e, no máximo a cada 0,6 s, refaz a lista com o que já foi indexado
  bgViva=()=>{
    if(!ov.isConnected){bgViva=null;return}
    const ps=[];
    if(bgPgStatus)ps.push(bgPgStatus);
    if(bgBlStatus)ps.push(bgBlStatus);
    if(typeof PRL!=='undefined'&&PRL.lote?.rodando&&PRL.itens)ps.push(`carregando Preliminares ${PRL.nIdx}/${PRL.itens.length}`);
    st.textContent=ps.join(' · ');
    if(!tm){tm=setTimeout(()=>{tm=0;if(ov.isConnected){docs=bgDocs();pinta()}},300)}
  };
  if(typeof prelLaudosInicia==='function')prelLaudosInicia().catch(()=>{});bgPgHidrata().catch(()=>{});bgBancoLaudosCarrega().catch(()=>{});bgViva();
  q.addEventListener('input',()=>{sel=0;pinta()});
  q.addEventListener('keydown',e=>{
    if(e.key==='ArrowDown'||e.key==='ArrowUp'){e.preventDefault();if(res.length){sel=(sel+(e.key==='ArrowDown'?1:-1)+res.length)%res.length;pinta()}}
    else if(e.key==='Enter'){e.preventDefault();vai(res[sel])}
  });
  l.addEventListener('click',e=>{const b=e.target.closest('[data-i]');if(b)vai(res[+b.dataset.i])});
  pinta();q.focus();if(typeof requestAnimationFrame==='function')requestAnimationFrame(()=>{if(q.isConnected)q.focus()});
}
if(typeof window!=='undefined'&&typeof window.addEventListener==='function')window.addEventListener('keydown',e=>{
  if(e.repeat||!(e.ctrlKey||e.metaKey)||e.altKey||e.shiftKey||typeof SM==='undefined')return;
  const k=String(e.key||'').toLowerCase(),ehP=k==='p'||e.code==='KeyP',ehK=k==='k'||e.code==='KeyK';
  if(!ehP&&!ehK)return;
  if(ehK&&e.target?.closest?.('.ProseMirror'))return;   // dentro do texto das Notas, Ctrl+K continua sendo link
  e.preventDefault();e.stopImmediatePropagation();bgAbre();
},true);
// 2.14.0: laudos da extensão Copiar Laudos chegam ao Banco com o Radio aberto em qualquer tela (não só no Banco de Laudos)
if(typeof window!=='undefined'&&typeof document!=='undefined'&&!window.__blFundo){window.__blFundo=1;setTimeout(()=>{import('./laudos/lib/chegadas.js').then(m=>m.iniciarFundo()).catch(()=>{})},5000)}


// Offline (1.62.0): botão "Baixar offline" por aparelho (desligado por padrão, flag bcbr_offline='1').
// Ligar registra o service worker (sw.js), baixa app + Notas (índice + páginas + imagens) + questões, e mantém atualizado em segundo plano.
// Desligar pede confirmação, desregistra o SW e apaga os caches dele, preservando progresso, IndexedDB de dados e chaves.
const OF={prog:'',pct:null,baixando:false,tamEst:null,tamUso:null,ultFundo:0},OF_LS='bcbr_offline',OF_FLAG='bcbr_baixou';
const ofAtivo=()=>{try{return localStorage.getItem(OF_LS)==='1'}catch(e){return false}};
const ofMB=b=>(Math.max(0,b)/1048576).toFixed(1).replace('.',',')+' MB';
const OF_ICO_DOWN='<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 4v11m0 0l-4-4m4 4l4-4"/><path d="M4 17v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2"/></svg>';
const OF_ICO_OK='<svg width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden="true"><circle cx="12" cy="12" r="9.5" fill="rgba(74,222,128,.16)" stroke="currentColor" stroke-width="1.8"/><path d="M8.2 12.4l2.6 2.6 5.2-5.6" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"/></svg>';
function ofIcoLoad(pct){
  const p=Math.max(0,Math.min(100,Math.round(pct||0))),c=56.55,off=(c*(1-p/100)).toFixed(2);
  return `<svg class="of-ring" width="14" height="14" viewBox="0 0 24 24" aria-hidden="true"><circle class="of-trk" cx="12" cy="12" r="9"/><circle class="of-arc" cx="12" cy="12" r="9" stroke-dasharray="${c}" stroke-dashoffset="${off}"/></svg><span class="of-pct">${p}%</span><span class="of-bar" aria-hidden="true"><i style="width:${p}%"></i></span>`;
}
function ofPendentes(){
  if(typeof RadioFila!=='undefined')return RadioFila.contar();
  let n=0;
  try{if(typeof ntTemPendentes==='function'&&ntTemPendentes())n++;if(SM.sujo)n++}catch(e){}
  try{n+=dirty.size+(estDirty?1:0)}catch(e){}
  return n;
}
function ofTexto(){
  const off=navigator.onLine===false||!!window.BCBR?.semRede,n=ofPendentes(),p=n===1?'pendente':'pendentes';
  return off?`offline · ${n} ${p}`:n?`sincronizando · ${n} ${p}`:'';
}
// 1.86.0: sem aviso no canto inferior; so o pontinho do topo (#sync) mostra o estado. ofTexto() segue como dado (teste/diagnostico).
function ofPinta(){document.getElementById('bcbr_off')?.remove()}
function ofPintaBtn(){
  const b=document.getElementById('of_btn');if(!b)return;
  const on=ofAtivo(),est=OF.baixando?'baixando':on?'baixado':'off';
  const p=OF.pct==null?0:Math.max(0,Math.min(100,Math.round(OF.pct)));
  b.dataset.estado=est;b.classList.toggle('on',on&&!OF.baixando);b.setAttribute('aria-pressed',String(on));
  if(est==='baixando')b.dataset.pct=String(p);else delete b.dataset.pct;
  b.setAttribute('aria-label',est==='baixado'?'Offline neste PC (clique para remover)':est==='baixando'?`Baixando offline (${p}%)`:'Baixar offline');
  const ico=est==='baixado'?OF_ICO_OK:est==='baixando'?ofIcoLoad(p):OF_ICO_DOWN;
  if(b.innerHTML!==ico)b.innerHTML=ico;
  b.title=est==='baixando'?`Baixando offline · ${p}%`:on?('Offline neste PC · '+(OF.tamUso!=null?ofMB(OF.tamUso):'calculando…')):('Baixar offline · '+(OF.tamEst!=null?'~'+ofMB(OF.tamEst):'calculando…'));
}
const ofPrazo=(p,ms)=>Promise.race([Promise.resolve(p).catch(()=>null),new Promise(r=>setTimeout(()=>r(null),ms))]);
// Soma os bytes guardados nos caches do Service Worker.
async function ofSomaCaches(){
  if(typeof caches==='undefined')return 0;
  let tot=0;
  try{
    for(const k of await ofPrazo(caches.keys(),2000)||[]){
      const c=await ofPrazo(caches.open(k),1500);if(!c)continue;
      const reqs=await ofPrazo(c.keys(),1500)||[];
      for(const req of reqs){
        try{const r=await c.match(req);if(!r)continue;const cl=+r.headers.get('content-length');tot+=Number.isFinite(cl)&&cl>0?cl:(await r.clone().arrayBuffer()).byteLength}catch(e){}
      }
    }
  }catch(e){}
  return tot;
}
async function ofCalculaTamanho(){
  if(ofAtivo()){
    let est=0;
    try{if(navigator.storage?.estimate){const e=await ofPrazo(navigator.storage.estimate(),2000);if(e&&Number.isFinite(e.usage))est=e.usage}}catch(e){}
    const cs=await ofPrazo(ofSomaCaches(),3000)||0;
    OF.tamUso=Math.max(est,cs);
    ofPintaBtn();return OF.tamUso;
  }
  if(typeof QUESTOES==='undefined'){OF.tamEst=null;ofPintaBtn();return null}
  let appBytes=1500000;
  try{
    const ent=performance.getEntriesByType?.('resource')||[];
    const soma=ent.reduce((a,r)=>a+(r.decodedBodySize||r.encodedBodySize||0),0);
    if(soma>100000)appBytes=soma+(document.documentElement?.outerHTML?.length||0);
  }catch(e){}
  let qBytes=(QUESTOES?.length||0)*1800;
  try{const q=await window.BCBR?.kvGet?.('f:questoes.json');if(q?.txt?.length)qBytes=q.txt.length}catch(e){}
  const imgsQ=new Set((QUESTOES||[]).flatMap(q=>[...(q.imgs||[]),...(q.imgsCom||[])])).size;
  let ntPagBytes=0,ntImgs=new Set();
  try{
    const metas=typeof SyncNotas?.paginasMeta==='function'?SyncNotas.paginasMeta():[];
    const ab=typeof SyncNotas?.estado==='function'?(SyncNotas.estado().abertas||{}):{};
    for(const m of metas){
      const p=ab[m.id];
      if(p?.doc){const s=JSON.stringify(p.doc);ntPagBytes+=s.length;for(const x of s.matchAll(/\.\/img\/([^"'\s?#<>\\]+)/g)){let n=x[1];try{n=decodeURIComponent(n)}catch(e2){}ntImgs.add(n)}}
      else ntPagBytes+=8000;
    }
  }catch(e){}
  OF.tamEst=appBytes+qBytes+ntPagBytes+(imgsQ+ntImgs.size)*45000;
  ofPintaBtn();return OF.tamEst;
}
function ofImagensNotas(){
  const s=JSON.stringify(SyncNotas.estado().abertas),out=new Set();
  for(const m of s.matchAll(/\.\/img\/([^"'\s?#<>\\]+)/g)){let n=m[1];try{n=decodeURIComponent(n)}catch(e){}out.add(n)}
  return [...out];
}
async function ofBaixaTudo(silencioso=false){
  if(OF.baixando||!window.BCBR?.baixarTudo||navigator.onLine===false||(window.BCBR?.pausaAte||0)>Date.now())return;
  OF.baixando=true;OF.pct=0;if(!silencioso)ofPintaBtn();
  try{
    await ofPrazo(BCBR.carregarDados?.(true),5000);
    let imgsNotas=[];
    if(typeof SyncNotas?.baixarTodas==='function'){
      const r=await ofPrazo(SyncNotas.baixarTodas((i,t)=>{if(!silencioso){OF.prog=`notas ${i}/${t}`;OF.pct=t?Math.round((i/t)*30):15;ofPintaBtn()}}),15000);
      imgsNotas=r?.imagens||[];
    }else imgsNotas=ofImagensNotas();
    if(!silencioso&&OF.pct<30){OF.pct=30;ofPintaBtn()}
    await ofPrazo(BCBR.baixarTudo((i,t)=>{if(!silencioso){OF.prog=t?`${i}/${t}`:'';OF.pct=t?30+Math.round((i/t)*70):100;ofPintaBtn()}},imgsNotas),20000);
    if(!silencioso){OF.pct=100;ofPintaBtn()}
    try{localStorage.setItem(OF_FLAG,'1')}catch(e){}
  }catch(e){}finally{OF.baixando=false;OF.prog='';OF.pct=null;ofPinta();await ofCalculaTamanho()}
}
async function ofLigar(){
  if(OF.baixando)return;
  OF.baixando=true;OF.prog='';OF.pct=0;ofPintaBtn();ofPinta();
  try{
    try{localStorage.setItem(OF_LS,'1')}catch(e){}
    navigator.storage?.persist?.().catch(()=>{});
    if('serviceWorker' in navigator){
      let reg=await ofPrazo(navigator.serviceWorker.getRegistration(),2000);
      if(!reg)reg=await ofPrazo(navigator.serviceWorker.register('./sw.js'),4000);
      await ofPrazo(BCBR?.passarChaveSW?.(),2000);
      await ofPrazo(navigator.serviceWorker.ready,4000);
      try{
        const v='bcbr-'+(window.BCBR_VERSAO||'1'),c=await ofPrazo(caches.open(v),2000);
        if(c){
          const urls=['./','./index.html','./shim.js','./app.js','./vendor/tiptap.js','./vendor/kit-ui/kit-ui.css','./vendor/kit-ui/kit-ui.js','./manifest.webmanifest','./icon.svg','./icon-192.png','./icon-512.png','./icon-mask.png','./apple-touch-icon.png'];
          await ofPrazo(Promise.all(urls.map(async u=>{if(!(await c.match(u)))try{const r=await fetch(u,{cache:'no-cache',signal:AbortSignal.timeout?.(4000)});if(r.ok)await c.put(u,r)}catch(e){}})),5000);
        }
      }catch(e){}
    }
    OF.baixando=false;
    await ofBaixaTudo(false);
  }finally{
    OF.baixando=false;OF.prog='';OF.pct=null;ofPintaBtn();ofPinta();
  }
}
async function ofDesligar(){
  if(OF.baixando)return;
  const pends=typeof window!=='undefined'&&typeof window.ntImgsPendentes==='function'?(window.ntImgsPendentes()||[]):[];
  const msg=pends.length?`Remover a cópia offline deste computador?\n\nHá ${pends.length} imagem(ns) ainda não enviada(s) que serão mantidas neste aparelho até subirem.`:'Remover a cópia offline deste computador?';
  if(!confirm(msg))return;
  try{localStorage.removeItem(OF_LS);localStorage.removeItem(OF_FLAG)}catch(e){}
  try{
    if('serviceWorker' in navigator){
      const regs=await navigator.serviceWorker.getRegistrations();
      await Promise.all(regs.map(r=>r.unregister()));
    }
  }catch(e){}
  try{
    if(typeof caches!=='undefined'){
      const ks=await caches.keys();
      const pSet=new Set();
      for(const raw of pends){
        const s=String(raw||'').replace(/^\.?\/?img\//,'');
        if(!s)continue;
        let dec=s;try{dec=decodeURIComponent(s)}catch(e){}
        const nfc=dec.normalize?dec.normalize('NFC'):dec;
        const enc=encodeURIComponent(nfc);
        const encPath=nfc.split('/').map(encodeURIComponent).join('/');
        for(const v of [s,dec,nfc,enc,encPath,encodeURIComponent(s),encodeURIComponent(dec)]){
          pSet.add(v);pSet.add('./img/'+v);pSet.add('/img/'+v);
        }
      }
      const ehPend=req=>{
        try{
          const sReq=String(req?.url||req||'');
          const m=sReq.match(/\/img\/([^?#]+)/);
          if(!m)return false;
          const raw=m[1];
          let dec=raw;try{dec=decodeURIComponent(raw)}catch(e){}
          const nfc=dec.normalize?dec.normalize('NFC'):dec;
          return pSet.has(raw)||pSet.has(dec)||pSet.has(nfc)||pSet.has(encodeURIComponent(nfc));
        }catch(e){return true}
      };
      await Promise.all(ks.filter(k=>k.startsWith('bcbr-')&&k!=='bcbr-cfg').map(async k=>{
        if(k==='bcbr-img'&&pends.length){
          try{
            const c=await caches.open(k);
            const reqs=await c.keys();
            await Promise.all(reqs.filter(r=>!ehPend(r)).map(r=>c.delete(r)));
          }catch(e){}
          return;
        }
        await caches.delete(k);
      }));
    }
  }catch(e){}
  OF.tamUso=null;await ofCalculaTamanho();ofPintaBtn();ofPinta();
}
function ofAlterna(){return ofAtivo()?ofDesligar():ofLigar()}
async function ofAtualizaFundo(){
  if(!ofAtivo()||OF.baixando||navigator.onLine===false)return;
  const ag=Date.now();if(ag-OF.ultFundo<600000)return;   // 1.79: a cada 10 min (era 2) — cota do GitHubOF.ultFundo=ag;
  try{
    if('serviceWorker' in navigator){const reg=await navigator.serviceWorker.getRegistration();await reg?.update?.().catch(()=>{})}
    await ofBaixaTudo(true);
  }catch(e){}
}
window.bcbrOfflineAtualiza=ofAtualizaFundo;
window.addEventListener('online',ofPinta);window.addEventListener('offline',ofPinta);
document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='visible'&&ofAtivo())ofAtualizaFundo()});
setInterval(ofPinta,2000);
setTimeout(()=>{
  navigator.storage?.persist?.().catch(()=>{});
  ofPintaBtn();ofCalculaTamanho();
  const bt=document.getElementById('of_btn');
  if(bt){bt.addEventListener('mouseenter',()=>ofCalculaTamanho());bt.addEventListener('focus',()=>ofCalculaTamanho())}
  if(ofAtivo()){
    if('serviceWorker' in navigator)navigator.serviceWorker.getRegistration().then(r=>{if(!r)navigator.serviceWorker.register('./sw.js').catch(()=>{})}).catch(()=>{});
    ofAtualizaFundo();
  }
},1000);


// Tags PersonalRad: bloco rotulado por nível (quiz após responder; Banco com a questão aberta); nunca entram na classificação ou nas contagens.
const PR_NIVEIS=[['specialty','Especialidade'],['system','Sistema'],['modality','Modalidade'],['discipline','Disciplina'],['session','Sessão'],['theme','Tema'],['subtheme','Subtema'],['specific','Específico'],['test','Prova'],['year','Ano'],['area','Área'],['tag','Tag']];
function prTagsBloco(q){
  const t=q.pr_tags;
  if(!t||typeof t!=='object')return '';
  function achatar(v,out){
    if(typeof v==='string'||typeof v==='number'){const x=String(v).trim();if(x)out.push(x)}
    else if(v&&typeof v==='object')Object.values(v).forEach(y=>achatar(y,out));
    return out;
  }
  const conhecidas=new Set(PR_NIVEIS.map(n=>n[0])),linhas=[];
  for(const [k,nome] of [...PR_NIVEIS,...Object.keys(t).filter(k=>!conhecidas.has(k)).map(k=>[k,k])]){
    const vistos=new Set(),vals=achatar(t[k],[]).filter(x=>{const n=prNorm(x)||x;if(vistos.has(n))return false;vistos.add(n);return true});
    if(vals.length)linhas.push(`<p><b>${esc(nome)}:</b> ${vals.map(esc).join(' · ')}</p>`);
  }
  return linhas.length?`<div class="ponto md pr-dados pr-tags"><div class="kick">Classificação PersonalRad</div>${linhas.join('')}</div>`:'';
}
function prLinhas(q){return Object.values(q.curso?.secoes||{}).flat().filter(v=>typeof v==='string')}
function prStats(q){
  const s={...(q.pr_stats||{})},texto=prLinhas(q).join('\n');
  const m=texto.match(/Acerto dos alunos:\s*([\d.,]+)%\s*\((\d+) respostas(?:, (\d+) alunos)?/i);
  if(m){s.acerto??=Number(m[1].replace(',','.'));s.respostas??=+m[2];if(m[3])s.respondentes??=+m[3]}
  s.alternativas={...(s.alternativas||{})};
  for(const [l,t] of Object.entries(q.alts||{})){
    const p=t.match(/·\s*(?:✓\s*)?([\d.,]+)%\s*$/);
    if(p&&!s.alternativas[l])s.alternativas[l]={percentual:Number(p[1].replace(',','.'))};
  }
  for(const linha of prLinhas(q).filter(l=>/^Alternativas marcadas:/i.test(l.trim())))
    for(const p of linha.matchAll(/\b([A-E])\s*(?:✓\s*)?([\d.,]+)%/g))
      if(!s.alternativas[p[1]])s.alternativas[p[1]]={percentual:Number(p[2].replace(',','.'))};
  return s;
}
function prDadosBloco(q){
  const s=prStats(q),linhas=[];
  if(acertoPR(q)!=null)linhas.push(`Acerto dos alunos: ${acertoPR(q).toLocaleString('pt-BR')}%`);
  if(s.respostas!=null)linhas.push(`Respostas: ${s.respostas}`);
  if(s.respondentes!=null)linhas.push(`Alunos: ${s.respondentes}`);
  const alts=Object.entries(s.alternativas||{}).filter(([,v])=>Number.isFinite(v.percentual)).map(([l,v])=>`${l}: ${v.percentual.toLocaleString('pt-BR')}%${v.respostas!=null?' ('+v.respostas+' respostas)':''}`);
  if(alts.length)linhas.push('Alternativas marcadas: '+alts.join(' · '));
  const tempos=Object.entries(s.tempos||{}).filter(([,v])=>Number.isFinite(v)).map(([k,v])=>`${k}: ${v.toLocaleString('pt-BR')} ${k==='amostra'?'respostas':'s'}`);
  if(tempos.length)linhas.push('Tempo: '+tempos.join(' · '));
  else linhas.push(...prLinhas(q).filter(l=>/^Tempo:/i.test(l.trim())));
  return linhas.length?`<div class="ponto md pr-dados"><div class="kick">Dados do site</div>${linhas.map(l=>`<p>${esc(l)}</p>`).join('')}</div>`:'';
}
function prAviso(q){return q.pr_qualidade?.needsReview===true||q.pr_qualidade?.reportsOpen>0}
function prAvisoBloco(q){return prAviso(q)?'<small class="pr-aviso">⚠ possível erro na questão</small>':''}
function prProvaBloco(q){
  const p=q.pr_prova||{},nomes=[...(p.test||[]),...(p.year||[])];
  return nomes.length?`<small class="mut pr-prova">${esc(nomes.join(' · '))}</small>`:'';
}
function prAlternativa(q,l,fb){
  const p=prStats(q).alternativas?.[l]?.percentual;
  return fb&&typeof p==='number'&&Number.isFinite(p)&&p>=0&&p<=100?` <small class="pr-percentual">· ${l===q.gab?'✓ ':''}${p.toLocaleString('pt-BR',{maximumFractionDigits:2})}%</small>`:'';
}
function prNorm(s){return String(s||'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().replace(/[^a-z0-9]+/g,' ').trim()}
function prContagens(dados){
  const contagens={};
  function guardar(tipo,nome,n){
    const k=prNorm(nome);
    if(tipo==='theme'&&k&&typeof n==='number'&&Number.isFinite(n)&&n>0)contagens[k]=Math.max(contagens[k]||0,n);
  }
  for(const t of dados?.termos||[])guardar(t.type,t.nome,t.questoes);
  function visitar(no){
    if(!no||typeof no!=='object')return;
    if(!Array.isArray(no))guardar(no.type,no.label||no.nome||no.name,no.subtreeQuestionsActiveCount??no.questionsActiveCount);
    for(const v of Object.values(no))if(v&&typeof v==='object')visitar(v);
  }
  visitar(dados?.arvores);
  return contagens;
}
let _prInc=null;
function prPesoTema(q){
  const dados=globalThis.TAXONOMIA_PR;
  if(!dados)return 1;
  if(!_prInc||_prInc.dados!==dados||_prInc.qs!==Q||_prInc.n!==Q.length){
    const contagens=prContagens(dados),nomes=new Set(Q.map(x=>prNorm(x.cl?.[0])).filter(k=>contagens[k]));
    const valores=[...nomes].map(k=>contagens[k]),media=valores.reduce((a,b)=>a+b,0)/(valores.length||1);
    _prInc={dados,qs:Q,n:Q.length,contagens,media};
  }
  const n=_prInc.contagens[prNorm(q.cl?.[0])];
  return n&&_prInc.media?Math.min(1.25,Math.max(.8,Math.pow(n/_prInc.media,.25))):1;
}
function pesoPR(q){
  // Multiplicadores suaves e cumulativos; nunca excluem uma questão.
  const prova=(q.pr_prova?.test||[]).some(t=>/\b(cbr|t[ií]tulo|prova|seriada)\b/i.test(t)&&!/simulad|treino/i.test(t));
  return (prAviso(q)?.6:1)*(prova?1.1:1)*prPesoTema(q);
}


// ===== Foco até a prova (CBR) — célula do Painel (06/11/2026) =====
// Tudo é calculado no render a partir de Q e log atuais (sem snapshot gravado): responder ou entrar questão nova muda o resultado.
// Funções puras (focoCalc, foTab, foDifCmp, foSorteia) não dependem do app; a UI (vFoco) usa os globais do app.
const foCBR=q=>[].concat((q.pr_prova&&q.pr_prova.test)||[],(q.pr_tags&&q.pr_tags.test)||[]).includes('Provas CBR');
const foDif=q=>q._d||'m';                       // sem dificuldade conta como média
const foAnos=q=>[].concat((q.pr_prova&&q.pr_prova.year)||[]).map(String);
const foBase=Q=>Q.filter(q=>q.gab&&q._a&&q._a!=='sem'&&q.cl&&q.cl[0]);
const foKT=q=>q._a+'|'+q.cl[0],foKS=q=>q._a+'|'+q.cl[0]+'|'+(q.cl[1]||'');
// agrega um conjunto de questões: contagem por dificuldade, feitas, acerto (por resposta) e fáceis+médias ainda não vistas
function foAgg(qs,R,vistas){
  const x={n:qs.length,f:0,m:0,d:0,feitas:0,resp:0,ok:0,restam:0,restamIds:[]};
  qs.forEach(q=>{const k=foDif(q);x[k]++;const r=R[q.id];if(r){x.feitas++;x.resp+=r.n;x.ok+=r.n-r.e}
    if(!vistas.has(q.id)&&k!=='d'){x.restam++;x.restamIds.push(q.id)}});
  x.acerto=x.resp?x.ok/x.resp:null;x.fac=x.n?(x.f+.6*x.m+.1*x.d)/x.n:0;return x}
const foRespostas=(log,ids)=>{const R={};log.forEach(l=>{if(!ids.has(l.q))return;const x=R[l.q]??={n:0,e:0};x.n++;if(!l.ok)x.e++});return R};
// meta: orçamento dividido pela prioridade, limitado ao que resta de fáceis+médias do tema (a sobra é redistribuída)
function foMeta(rows,orc){
  const m=rows.map(()=>0),cap=rows.map(r=>r.restam);let ativo=rows.map((_,i)=>i),sobra=Math.max(0,Math.floor(orc));
  while(ativo.length&&sobra>0){
    const soma=ativo.reduce((a,i)=>a+rows[i].prio,0);if(!(soma>0))break;
    const cheio=ativo.filter(i=>sobra*rows[i].prio/soma>=cap[i]-m[i]);
    if(cheio.length){cheio.forEach(i=>{sobra-=cap[i]-m[i];m[i]=cap[i]});ativo=ativo.filter(i=>!cheio.includes(i));continue}
    const q=ativo.map(i=>sobra*rows[i].prio/soma);let usado=0;ativo.forEach((i,k)=>{const f=Math.floor(q[k]);m[i]+=f;usado+=f});
    let resto=sobra-usado;
    ativo.map((i,k)=>[i,q[k]-Math.floor(q[k])]).sort((a,b)=>b[1]-a[1]).forEach(([i])=>{if(resto>0&&m[i]<cap[i]){m[i]++;resto--}});
    break}
  rows.forEach((r,i)=>r.meta=m[i])}
function focoCalc(Q,log,o={}){
  const topN=o.top||20,orc=o.orcamento||0,vistas=new Set((o.all||log).map(l=>l.q));
  const B=foBase(Q),ids=new Set(B.map(q=>q.id)),R=foRespostas(log,ids);
  const C=B.filter(foCBR),totC=C.length,totG=B.length;
  const E=f=>{const m={};B.forEach(q=>{const r=R[q.id];if(!r)return;const x=m[f(q)]??={n:0,e:0};x.n+=r.n;x.e+=r.e});return m};
  const eA=E(q=>q._a),eT=E(foKT),eS=E(foKS);
  const G={};B.forEach(q=>(G[foKT(q)]??=[]).push(q));
  const todos=[];
  for(const k in G){
    const qs=G[k],qc=qs.filter(foCBR),a=foAgg(qs,R,vistas),c=foAgg(qc,R,vistas);
    const incC=totC?qc.length/totC:0,incG=totG?qs.length/totG:0,inc=.75*incC+.25*incG;
    const ea=eA[qs[0]._a]||{n:0,e:0},pA=(ea.e+.35*4)/(ea.n+4),et=eT[k]||{n:0,e:0},erro=(et.e+pA*4)/(et.n+4);
    const prio=inc*(.5+1.5*erro)*(.6+.8*a.fac)*(1-.5*(a.feitas/a.n));
    const sc={};(qc.length?qc:qs).forEach(q=>{const s=q.cl[1];if(s)sc[s]=(sc[s]||0)+1});
    todos.push({k,a:qs[0]._a,t:qs[0].cl[0],n:a.n,nC:qc.length,incC,incG,inc,erro,fac:a.fac,f:a.f,m:a.m,d:a.d,fC:c.f,mC:c.m,dC:c.d,
      feitas:a.feitas,acerto:a.acerto,restam:a.restam,prio,
      subs:Object.entries(sc).sort((x,y)=>y[1]-x[1]).slice(0,3).map(([s,n])=>({s,n})),viaGeral:incG>2*incC})}
  const temas=todos.filter(r=>r.restam>0).sort((a,b)=>b.prio-a.prio),top=temas.slice(0,topN);
  foMeta(top,orc);
  const fe=C.filter(q=>R[q.id]),rc=C.reduce((a,q)=>a+(R[q.id]?R[q.id].n:0),0),oc=C.reduce((a,q)=>a+(R[q.id]?R[q.id].n-R[q.id].e:0),0);
  const rg=B.reduce((a,q)=>a+(R[q.id]?R[q.id].n:0),0),og=B.reduce((a,q)=>a+(R[q.id]?R[q.id].n-R[q.id].e:0),0);
  const anos=[...new Set(C.flatMap(foAnos))].filter(Boolean).sort();
  return {resumo:{totC,totG,pctBanco:totG?totC/totG:0,anos,feitasC:fe.length,acertoC:rc?oc/rc:null,acertoGeral:rg?og/rg:null,orcamento:orc},temas,top}}
// panorama: tabela por área/tema/subtema, base CBR ou banco inteiro, com ordenação
function foTab(Q,log,o={}){
  const nivel=o.nivel||'tema',cbr=(o.base||'cbr')==='cbr',vistas=new Set((o.all||log).map(l=>l.q));
  const B=foBase(Q),ids=new Set(B.map(q=>q.id)),R=foRespostas(log,ids),S=cbr?B.filter(foCBR):B;
  const key=nivel==='area'?q=>q._a:nivel==='sub'?foKS:foKT,G={};S.forEach(q=>(G[key(q)]??=[]).push(q));
  const rows=Object.entries(G).map(([k,qs])=>{const a=foAgg(qs,R,vistas);
    return {k,q0:qs[0],n:a.n,pct:S.length?a.n/S.length:0,f:a.f,m:a.m,d:a.d,fac:a.fac,feitas:a.feitas,acerto:a.acerto,restam:a.restam,erro:(a.resp-a.ok+.35*3)/(a.resp+3)}});
  const ord=o.ordem||'inc',cmp={inc:(a,b)=>b.n-a.n,fac:(a,b)=>b.fac-a.fac||b.n-a.n,erro:(a,b)=>b.erro-a.erro||b.n-a.n,rest:(a,b)=>b.restam-a.restam||b.n-a.n}[ord];
  rows.sort(cmp);return {total:S.length,rows:nivel==='area'?rows:rows.slice(0,o.top||30)}}
// dificuldade: % f/m/d no CBR, no banco inteiro e o acerto dele em cada nível
function foDifCmp(Q,log){
  const B=foBase(Q),ids=new Set(B.map(q=>q.id)),R=foRespostas(log,ids),C=B.filter(foCBR);
  const dist=S=>{const c={f:0,m:0,d:0};S.forEach(q=>c[foDif(q)]++);return c};
  const ac={f:[0,0],m:[0,0],d:[0,0]};B.forEach(q=>{const r=R[q.id];if(r){const a=ac[foDif(q)];a[0]+=r.n-r.e;a[1]+=r.n}});
  return {cbr:dist(C),geral:dist(B),nC:C.length,nG:B.length,acerto:Object.fromEntries(Object.entries(ac).map(([k,[o,n]])=>[k,n?o/n:null])),resp:Object.fromEntries(Object.entries(ac).map(([k,[,n]])=>[k,n]))}}
// quantas questões de cada tema entram num bloco misto (n sorteios com peso = prio, limitados ao que resta do tema)
function foSorteia(top,n,rnd=Math.random){
  const c=top.map(()=>0);
  for(let i=0;i<n;i++){
    const w=top.map((r,j)=>c[j]<r.restam?r.prio:0),t=w.reduce((a,b)=>a+b,0);if(!(t>0))break;
    let x=rnd()*t,j=0;for(;j<w.length-1;j++){x-=w[j];if(x<=0)break}
    if(!w[j])j=w.findIndex(v=>v>0);c[j]++}
  return c}

// ---- 2.0: Prioridade ampliada de Flashcards (incidência + facilidade + erro combinado + discursiva + cobertura) ----
const foNorm=s=>String(s||'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().trim();
const FO_DISCURSIVA=['dig|figado','dig|pancreas','dig|trato gastrointestinal','dig|vias biliares','uro|rim e vias urinarias','uro|prostata','mama|bi-rads','mama|calcificacoes','cp|tireoide','go|ginecologia','tor|pulmao','neuro|doencas vasculares','neuro|tumores','msk|joelho','msk|ombro','msk|tumores osseos','msk|artropatias'];
const foEhDiscursiva=k=>{const nk=foNorm(k);return FO_DISCURSIVA.some(p=>nk.startsWith(p))};
function foFlashcardsCalc(Q,log,cards=[],fcs={},fcBlocos=[],o={}){
  const nivel=o.nivel||'tema',topN=o.top||40,B=foBase(Q),ids=new Set(B.map(q=>q.id)),R=foRespostas(log,ids),vistas=new Set((o.all||log).map(l=>l.q));
  const C=B.filter(foCBR),totC=C.length,totG=B.length;
  const eA={},eT={};
  B.forEach(q=>{const r=R[q.id];if(!r)return;
    const xa=eA[q._a]??={n:0,e:0};xa.n+=r.n;xa.e+=r.e;
    const xt=eT[foKT(q)]??={n:0,e:0};xt.n+=r.n;xt.e+=r.e});
  const feitosSet=new Set(),errosMap={};
  Object.entries(fcs||{}).forEach(([id,s])=>{
    if(Array.isArray(s)&&(s[2]>0||s[5]>0)){feitosSet.add(id);if(s[4]>0||s[2]===0)errosMap[id]=(errosMap[id]||0)+Math.max(1,s[4]||1)}
  });
  (fcBlocos||[]).forEach(b=>Object.entries(b?.resp||{}).forEach(([id,r])=>{
    feitosSet.add(id);if(r&&!r.ok)errosMap[id]=(errosMap[id]||0)+1;
  }));
  const fcStats={};
  const metaFn=typeof fcMeta==='function'?fcMeta:null;
  (cards||[]).forEach(c=>{
    if(!c||c.x)return;
    const st=fcs?.[c.id];if(st&&st[6])return;
    const m=metaFn?metaFn(c):null;
    const ch=String(c.chave||m?.chave||'').trim();if(!ch)return;
    const p=ch.split('|').map(x=>x.trim());if(!p[0]||!p[1])return;
    const key=foNorm(nivel==='sub'?(p[0]+'|'+p[1]+'|'+(p[2]||'')):(p[0]+'|'+p[1]));
    const d=fcStats[key]??={tot:0,img:0,feitos:0,erros:0};
    const temImg=!!(c.comImagem||m?.comImagem||(c.fi&&c.fi.length)||(c.vi&&c.vi.length));
    d.tot++;if(temImg)d.img++;
    if(feitosSet.has(c.id)){d.feitos++;if(errosMap[c.id])d.erros++}
  });
  const keyFn=nivel==='sub'?foKS:foKT,G={};
  B.forEach(q=>(G[keyFn(q)]??=[]).push(q));
  const rows=[],porChave=new Map();
  for(const k in G){
    const qs=G[k],qc=qs.filter(foCBR),a=foAgg(qs,R,vistas);
    const incC=totC?qc.length/totC:0,incG=totG?qs.length/totG:0,inc=.75*incC+.25*incG;
    const ea=eA[qs[0]._a]||{n:0,e:0},pA=(ea.e+.35*4)/(ea.n+4),et=eT[foKT(qs[0])]||{n:0,e:0},erroQ=(et.e+pA*4)/(et.n+4);
    const nk=foNorm(k),fc=fcStats[nk]||{tot:0,img:0,feitos:0,erros:0};
    const erroFC=(fc.erros+.35*3)/(fc.feitos+3),erroComb=fc.feitos>0?(.55*erroQ+.45*erroFC):erroQ;
    const disc=foEhDiscursiva(k),bonusDisc=disc?1.35:1;
    const prioEstudo=inc*(.5+1.5*erroComb)*(.6+.8*a.fac)*bonusDisc;
    const alvo=Math.max(8,Math.min(35,a.n*.4)),cobertura=Math.min(1,fc.tot/alvo);
    const prioConstrucao=prioEstudo*(1.2-.85*cobertura);
    const qImg=qs.filter(q=>q.imgs&&q.imgs.length).length;
    const row={k,nk,a:qs[0]._a,t:qs[0].cl[0],s:qs[0].cl[1]||'',n:a.n,nC:qc.length,incC,incG,inc,fac:a.fac,
      erroQ,erroFC,erroComb,disc,bonusDisc,qImg,fcTot:fc.tot,fcImg:fc.img,fcFeitos:fc.feitos,
      fcNovos:Math.max(0,fc.tot-fc.feitos),fcErros:fc.erros,cobertura,prioEstudo,prioConstrucao};
    rows.push(row);porChave.set(nk,row);
  }
  const ord=o.ordem||'construcao';
  const cmp=ord==='estudo'?(a,b)=>b.prioEstudo-a.prioEstudo:ord==='erro'?(a,b)=>b.erroFC-a.erroFC||b.prioEstudo-a.prioEstudo:(a,b)=>b.prioConstrucao-a.prioConstrucao;
  rows.sort(cmp);
  return {rows:rows.slice(0,topN),todos:rows,porChave};
}

// ---- UI (usa os globais do app) ----
let foUlt=null,foBaseSel='cbr',foOrd='inc',foAbertos=new Set(),foModo='questoes',foTopN=40,foFcNivel='tema',foFcOrd='construcao';
const foP=v=>v==null?'—':(v*100).toLocaleString('pt-BR',{maximumFractionDigits:v<.1?1:0})+'%';
const foFmd=(f,m,d)=>`<span style="color:var(--ok)">${f}</span>/${m}/<span style="color:var(--bad,#c0392b)">${d}</span>`;
const foNome=r=>`${esc(AREA_BY[r.a].nome)} › ${esc(r.t)}`;
const foFcNome=r=>r.s?`${esc(AREA_BY[r.a].nome)} › ${esc(r.t)} › ${esc(r.s)}`:foNome(r);
// 1.52.0: resumos ligados (window.RESUMOS_IDX = resumos/indice.json: {pagina,titulo,chave:'area|Tema|Subtema',cards}); chave no formato de foKS
const foRes=()=>window.RESUMOS_IDX||[];
const foResTema=k=>foRes().filter(r=>String(r.chave||'').startsWith(k+'|'));
const foResSub=k=>foRes().filter(r=>r.chave===k);
const foResBtn=r=>`<button class="b s" style="padding:2px 8px;font-size:.74rem;margin:3px 4px 0 0" onclick="foResAbre('${esc(r.pagina)}')" title="Abrir o resumo nas Notas">📖 ${esc(r.titulo)}</button>`;
function foResAbre(id){if(typeof ntPainelAbre==='function')ntPainelAbre(id)}
function foN(){return [10,20,30].includes(+cfg.focoN)?+cfg.focoN:20}
function foSetN(v){cfg.focoN=+v;persist('_est');render()}
function foSetPref(c){cfg.focoCbr=!!c;persist('_est');render()}
function foPacote(n,filtro){
  const pref=cfg.focoCbr!==false;let ids=pref?pacoteVolume(n,q=>filtro(q)&&foCBR(q)):[];
  if(ids.length<n){const j=new Set(ids);ids=ids.concat(pacoteVolume(n-ids.length,q=>filtro(q)&&!j.has(q.id)))}
  return ids}
function foTreinar(i){const r=foUlt&&foUlt.top[i];if(!r)return;iniciar(foPacote(foN(),q=>q.gab&&q._a&&q.cl&&q.cl[0]&&foKT(q)===r.k),'estudo')}
function foMisto(){
  if(!foUlt||!foUlt.top.length)return;const c=foSorteia(foUlt.top,foN());let ids=[];
  foUlt.top.forEach((r,i)=>{if(c[i])ids=ids.concat(foPacote(c[i],q=>q.gab&&q._a&&q.cl&&q.cl[0]&&foKT(q)===r.k))});
  iniciar(embaralha(ids),'estudo')}
function foTog(k,el){const a=foAbertos.has(k);if(el.open===a)return;el.open?foAbertos.add(k):foAbertos.delete(k);render()}
function foSet(k,v){if(k==='b')foBaseSel=v;else if(k==='o')foOrd=v;else if(k==='m')foModo=v;else if(k==='top')foTopN=+v||40;else if(k==='fn')foFcNivel=v;else if(k==='fo')foFcOrd=v;render()}
function foTabHtml(nivel){
  const T=foTab(Q,log,{nivel,base:foBaseSel,ordem:foOrd,all,top:Math.max(30,foTopN)});
  const nm=r=>nivel==='area'?esc(AREA_BY[r.q0._a].nome):nivel==='tema'?foNome({a:r.q0._a,t:r.q0.cl[0]}):`${esc(AREA_BY[r.q0._a].nome)} › ${esc(r.q0.cl[0])} › ${esc(r.q0.cl[1]||'—')}`;
  return `<div class="tw"><table><tr><th>${nivel==='area'?'Área':nivel==='tema'?'Tema':'Subtema'}</th><th>n</th><th>%</th><th>f/m/d</th><th>Feitas</th><th>Acerto</th><th>Restam f+m</th></tr>${T.rows.map(r=>`<tr><td>${nm(r)}${nivel==='sub'&&foResSub(r.k).length?`<div>${foResSub(r.k).map(foResBtn).join('')}</div>`:''}</td><td>${r.n}</td><td>${foP(r.pct)}</td><td>${foFmd(r.f,r.m,r.d)}</td><td>${r.feitas}</td><td>${r.acerto==null?'—':foP(r.acerto)}</td><td>${r.restam}</td></tr>`).join('')}</table></div>`}
function vFoco(){
  const orc=Math.max(0,diasProva())*RI_DIARIA,F=focoCalc(Q,log,{orcamento:orc,all,top:foTopN}),r=F.resumo;foUlt=F;
  const sel=(k,v,ops)=>`<select onchange="foSet('${k}',this.value)">${ops.map(([x,t])=>`<option value="${x}" ${String(v)===String(x)?'selected':''}>${t}</option>`).join('')}</select>`;
  const modoSeg=`<div class="row" style="justify-content:space-between;align-items:center;margin:8px 0"><div class="seg" role="group" aria-label="Modo do foco"><button type="button" class="${foModo==='questoes'?'on':''}" onclick="foSet('m','questoes')">Questões</button><button type="button" class="${foModo==='flashcards'?'on':''}" onclick="foSet('m','flashcards')">Flashcards (prioridades)</button></div><label>Mostrar ${sel('top',foTopN,[['20','Top 20'],['40','Top 40'],['60','Top 60']])}</label></div>`;
  let corpo='';
  if(foModo==='flashcards'){
    const FC=foFlashcardsCalc(Q,log,typeof cards!=='undefined'?cards:[],typeof fcs!=='undefined'?fcs:{},cfg.fcBlocos||[],{all,nivel:foFcNivel,top:foTopN,ordem:foFcOrd});
    const flinhas=FC.rows.map((t,i)=>`<tr><td>${i+1}</td><td style="min-width:160px"><b>${foFcNome(t)}</b>${t.disc?' <span class="tag">Discursiva</span>':''}</td><td>${t.nC} (${t.n})</td><td>${t.qImg}</td><td>${t.fcTot}${t.fcTot?` (${t.fcImg} img)`:''}</td><td>${t.fcFeitos}/${t.fcNovos}</td><td>${t.fcFeitos?foP(t.fcErros/t.fcFeitos):'—'}</td><td>${Math.round((foFcOrd==='estudo'?t.prioEstudo:t.prioConstrucao)*1000)}</td></tr>`).join('');
    corpo=`<div class="row" style="margin-bottom:8px"><label>Nível ${sel('fn',foFcNivel,[['tema','Por tema'],['sub','Por subtema']])}</label><label>Ordenar ${sel('fo',foFcOrd,[['construcao','Lacunas p/ criar'],['estudo','Prioridade de estudo'],['erro','Mais errados nos cards']])}</label></div>
    <p class="mut">Incidência (75% CBR + 25% banco) × erro combinado (questões + flashcards) × facilidade × bônus discursiva × cobertura de cards.</p>
    ${FC.rows.length?`<div class="tw"><table><tr><th>#</th><th>Tema / Subtema</th><th>CBR (Tot)</th><th>Q c/ img</th><th>Cards (img)</th><th>Feitos / Novos</th><th>Erro FC</th><th>Score</th></tr>${flinhas}</table></div>`:'<p class="mut">Sem dados suficientes.</p>'}`;
  }else{
    const linhas=F.top.map((t,i)=>`<tr><td>${i+1}</td><td style="min-width:150px"><b>${foNome(t)}</b>${t.viaGeral?' <span class="tag">pelo banco geral</span>':''}${t.subs.length?`<div class="mut" style="font-size:.76rem">${t.subs.map(s=>esc(s.s)+' ('+s.n+')'+(foResSub(t.k+'|'+s.s).length?' 📖':'')).join(' · ')}</div>`:''}${foResTema(t.k).length?`<div>${foResTema(t.k).map(foResBtn).join('')}</div>`:''}</td>
      <td>${foP(t.incC)} (${t.nC})</td><td>${foP(t.incG)}</td><td>${t.nC?foFmd(t.fC,t.mC,t.dC):'—'}</td><td>${t.feitas}/${t.n}</td><td>${t.acerto==null?'—':foP(t.acerto)}</td><td>${t.restam}</td>
      <td><button class="b s" style="padding:4px 10px" onclick="foTreinar(${i})">Treinar</button></td></tr>`).join('');
    corpo=`<h3>Top ${F.top.length} prioridades (tema)</h3>
    <p class="mut">Incidência no CBR (75%) e no banco (25%) × seu erro × facilidade × o que ainda não fez.</p>
    ${F.top.length?`<div class="tw"><table><tr><th>#</th><th>Área › Tema</th><th>Incid. CBR</th><th>Incid. geral</th><th>f/m/d CBR</th><th>Feitas</th><th>Acerto</th><th>Restam f+m</th><th></th></tr>${linhas}</table></div>`:'<p class="mut">Nenhum tema com fáceis ou médias pendentes.</p>'}
    <div class="row" style="margin-top:10px"><label>Bloco ${sel('n',String(foN()),[['10','10'],['20','20'],['30','30']]).replace("foSet('n',this.value)","foSetN(this.value)")}</label>
     <label class="row"><input type="checkbox" ${cfg.focoCbr!==false?'checked':''} onchange="foSetPref(this.checked)"> preferir questões do CBR</label>
     <button class="b" ${F.top.length?'':'disabled'} onclick="foMisto()">Bloco misto dos ${F.top.length} temas</button></div>`;
  }
  const D=foDifCmp(Q,log),dp=(c,n)=>['f','m','d'].map(k=>foP(n?c[k]/n:0)).join(' / '),da=['f','m','d'].map(k=>D.acerto[k]==null?'—':foP(D.acerto[k])).join(' / ');
  const pan=(k,nome)=>`<details ${foAbertos.has(k)?'open':''} ontoggle="foTog('${k}',this)" style="margin-top:6px"><summary><b>${nome}</b></summary>${foAbertos.has(k)?foTabHtml(k):''}</details>`;
  return `<div class="card"><h2>Foco até a prova (CBR)</h2>
  <p><b>${r.totC}</b> questões do CBR no banco (${foP(r.pctBanco)} das ${r.totG} válidas) · anos: ${r.anos.length?r.anos.join(', '):'—'}<br>
  Você fez <b>${r.feitasC}</b> do CBR${r.acertoC==null?'':` (acerto ${foP(r.acertoC)})`} · acerto geral ${foP(r.acertoGeral)}<br>
  <b>${diasProva()}</b> dias até a prova · orçamento <b>${orc}</b> questões (${RI_DIARIA}/dia)</p>
  ${modoSeg}${corpo}
  <h3 style="margin-top:14px">Panorama</h3>
  <div class="row">Base: ${sel('b',foBaseSel,[['cbr','CBR'],['geral','Banco inteiro']])} Ordenar por: ${sel('o',foOrd,[['inc','incidência'],['fac','facilidade (mais fáceis)'],['erro','erro (seu)'],['rest','restantes']])}</div>
  ${pan('area','Por área')}${pan('tema',`Por tema (top ${Math.max(30,foTopN)})`)}${pan('sub',`Por subtema (top ${Math.max(30,foTopN)})`)}
  <p class="mut" style="margin-top:8px">Dificuldade (fácil / média / difícil; sem dado conta como média): CBR ${dp(D.cbr,D.nC)} · banco inteiro ${dp(D.geral,D.nG)} · seu acerto ${da}</p></div>`}



// ===== util =====
window.BCBR_APP_ATIVO=true;
const $=s=>document.querySelector(s);
const esc=s=>String(s??'').replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
const mdI=s=>esc(s).replace(/\*\*(.+?)\*\*/g,'<b>$1</b>').replace(/(^|[^*])\*([^*\s][^*]*?)\*(?!\*)/g,'$1<i>$2</i>').replace(/^✔/,'<span class="ok">✔</span>').replace(/^✘/,'<span class="no">✘</span>');
function md(s){const L=String(s??'').replace(/\r/g,'').split('\n').map(l=>(l.match(/\*\*/g)||[]).length%2?l+'**':l);let h='',i=0;
  while(i<L.length){const l=L[i];
    if(/^\s*\|/.test(l)){const rows=[];while(i<L.length&&/^\s*\|/.test(L[i]))rows.push(L[i++]);
      const cel=r=>r.trim().replace(/^\||\|$/g,'').split('|').map(x=>x.trim());const sep=rows[1]&&/^[\s|:-]+$/.test(rows[1]);
      const hd=sep?cel(rows[0]):null,bd=(sep?rows.slice(2):rows).map(cel);
      h+='<div class="mdt"><table>'+(hd?'<tr>'+hd.map(c=>'<th>'+mdI(c)+'</th>').join('')+'</tr>':'')+bd.map(r=>'<tr>'+r.map(c=>'<td>'+mdI(c)+'</td>').join('')+'</tr>').join('')+'</table></div>';continue}
    if(/^\s*[-•]\s+/.test(l)){h+='<ul>';while(i<L.length&&/^\s*[-•]\s+/.test(L[i]))h+='<li>'+mdI(L[i++].replace(/^\s*[-•]\s+/,''))+'</li>';h+='</ul>';continue}
    if(/^\s*\d+[.)]\s+/.test(l)){h+='<ol>';while(i<L.length&&/^\s*\d+[.)]\s+/.test(L[i]))h+='<li>'+mdI(L[i++].replace(/^\s*\d+[.)]\s+/,''))+'</li>';h+='</ol>';continue}
    if(!l.trim()){i++;continue}
    h+='<p>'+mdI(l)+'</p>';i++}
  return h}

// ===== texto formatado (flashcards): HTML limpo, marcado com ⁣ no início =====
const RTM='⁣',isRt=s=>typeof s==='string'&&s[0]===RTM;
const RT_MAP={B:'b',STRONG:'b',I:'i',EM:'i',U:'u',SUB:'sub',SUP:'sup',UL:'ul',OL:'ol',LI:'li',P:'div',DIV:'div',TR:'div',BLOCKQUOTE:'div'};
function rtClean(html){
  const t=document.createElement('template');t.innerHTML=String(html||'');
  const walk=n=>{let out='';n.childNodes.forEach(c=>{
    if(c.nodeType===3){out+=esc(c.nodeValue.replace(/[\r\n\t]+/g,' '));return}
    if(c.nodeType!==1)return;const tg=c.tagName;
    if(/^(SCRIPT|STYLE|META|TITLE|HEAD|LINK|IMG|SVG|IFRAME|OBJECT|BUTTON|INPUT)$/.test(tg))return;
    if(tg==='BR'){out+='<br>';return}
    let inner=walk(c),T=RT_MAP[tg]||null;const st=c.getAttribute('style')||'';
    if((tg==='B'||tg==='STRONG')&&/font-weight:\s*(normal|[1-4]00)/i.test(st))T=null;
    if(T!=='b'&&/font-weight:\s*(bold|[6-9]00)/i.test(st))inner='<b>'+inner+'</b>';
    if(T!=='i'&&/font-style:\s*italic/i.test(st))inner='<i>'+inner+'</i>';
    if(T!=='u'&&/text-decoration[^;]*underline/i.test(st))inner='<u>'+inner+'</u>';
    if(/^H[1-6]$/.test(tg)){inner='<b>'+inner+'</b>';T='div'}
    if(tg==='TD'||tg==='TH')inner+=' ';
    out+=T?`<${T}>${inner}</${T}>`:inner});return out};
  return walk(t.content).replace(/(<br>)+$/,'').trim();
}
const rtHtml=s=>isRt(s)?rtClean(s.slice(1)):esc(s||'').replace(/\n/g,'<br>');
function rtTxt(s){if(!isRt(s))return s||'';const d=document.createElement('div');d.innerHTML=rtClean(s.slice(1)).replace(/<br>|<\/div>|<\/li>/g,'$& ');return d.textContent.replace(/\s+/g,' ').trim()}
const rtVal=h=>{const c=rtClean(h);const d=document.createElement('div');d.innerHTML=c;return d.textContent.trim()?RTM+c:''};
function rtPaste(e){e.preventDefault();const cd=e.clipboardData,h=cd.getData('text/html');
  document.execCommand('insertHTML',false,h?rtClean(h):esc(cd.getData('text/plain')).replace(/\r?\n/g,'<br>'))}
const rtCmd=c=>`onmousedown="event.preventDefault();document.execCommand('${c}')"`;
function rtEd(id,html,minH,key,ph){return `<div class="rtbar"><button type="button" title="Negrito (Ctrl+B)" ${rtCmd('bold')}><b>B</b></button><button type="button" title="Itálico (Ctrl+I)" ${rtCmd('italic')}><i>I</i></button><button type="button" title="Sublinhado (Ctrl+U)" ${rtCmd('underline')}><u>U</u></button><button type="button" title="Lista" ${rtCmd('insertUnorderedList')}>•</button><button type="button" title="Limpar formatação" ${rtCmd('removeFormat')}>T̸</button></div><div id="${id}" class="rte" contenteditable="true" data-ph="${esc(ph||'')}" style="min-height:${minH}px" oninput="${key}=this.innerHTML" onpaste="rtPaste(event)">${html||''}</div>`}
const norm=s=>String(s).normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase();
const DAY=864e5;
const load=(k,d)=>{try{return JSON.parse(localStorage.getItem(k))??d}catch(e){return d}};
const saveL=(k,v)=>{try{localStorage.setItem(k,JSON.stringify(v))}catch(e){}};

// ===== áreas do edital (ordem = prioridade de classificação) =====
const AREAS=[
 {id:'dens',nome:'Densitometria Óssea',kw:['densitom']},
 {id:'mama',nome:'Mama',kw:['mama','mamograf']},
 {id:'ped',nome:'Pediatria',kw:['pediatr']},
 {id:'int',nome:'Procedimentos intervencionistas',kw:['intervencion','tecnicas interv']},
 {id:'cp',nome:'Cabeça e pescoço',kw:['cabeca e pescoco','tireoide','laringe','paratireo','salivar']},
 {id:'neuro',nome:'Neurorradiologia',kw:['neuro','encefal','cranio','sistema nervoso','coluna','medula','hipofis','sela turcica']},
 {id:'fis',nome:'Física e proteção radiológica',kw:['fisica','protecao','radioprotecao','dosimetria']},
 {id:'seg',nome:'Segurança, qualidade e estatística',kw:['seguranca','estatistica','informatica']},
 {id:'cont',nome:'Assistência à vida e contraste',kw:['contraste','reacoes adversas','anafil','farmacolog','assistencia a vida']},
 {id:'go',nome:'Ginecologia e Obstetrícia',kw:['obstet','ginecolog','feto','reprodutivo','gestac','ovario','anexo','utero','endometri','pelve feminina','trompa']},
 {id:'dop',nome:'Doppler',kw:['doppler','vascular','vasos']},
 {id:'tor',nome:'Tórax',kw:['torax','toracic','pulmao','respirat','mediastino','intersticial','pleura']},
 {id:'dig',nome:'Trato gastrointestinal',kw:['digest','gastro','hepat','figado','vesicula','vias biliares','pancrea','intestin','veia porta','esofago','colon']},
 {id:'uro',nome:'Trato urogenital',kw:['urogenital','geniturinario','rim','renal','bexiga','prostat','genital masculino','urinari','adrenal']},
 {id:'msk',nome:'Musculoesquelético',kw:['musculoesquel','osso','articul','ortoped']},
];
const SEM={id:'sem',nome:'Sem classificação'};
// Compatibilidade com questões antigas enquanto o repositório realoca a área usg.
const AREA_BY=Object.fromEntries([...AREAS,SEM,{...SEM,id:'usg'}].map(a=>[a.id,a]));
const ORDEM_AREAS_ESTUDAR=['neuro','cp','tor','mama','dig','uro','go'];
const nomeArea=s=>({'sistema digestorio':'Trato gastrointestinal','sistema urogenital':'Trato urogenital','us em ginecologia e obstetricia':'Ginecologia e Obstetrícia'}[norm(s)]||s);
const META=new Set(['medicina','radiologia','provas cbr','titulo','titulo rddi','teorica','teorico-pratica','primeiro semestre','segundo semestre','imagem diagnostica','prova seriada','autorais']);
const isMeta=t=>META.has(norm(t))||/^20\d\d$/.test(t);
function areaDe(q){
  const ov=over[q.id]; if(ov) return ov; if(q.ar&&AREA_BY[q.ar]) return q.ar;
  const tg=q.tags.map(norm);
  for(const a of AREAS) if(tg.some(t=>a.kw.some(k=>t.includes(k)))) return a.id;
  return 'sem';
}
// Dimensões dentro de cada grande área: método de imagem, órgão, tema (doença/assunto) e tipo de conteúdo.
const METODOS=[['TC',/tomografia|hrct|angiotomografia/],['RM',/ressonancia|\bmri\b/],['USG',/ultrassonografia|ultrassom|\busg\b|doppler/],['RX',/radiografia|raios? x\b/],['Mamografia',/mamografia|tomossintese/],['Angio/Fluoro',/angiografia|fluoroscopia|histerossalpingografia|urografia/],['Med. nuclear',/\bpet\b|cintilografia|medicina nuclear|spect/],['DXA',/absorciometria|\bdxa\b/]];
const METODOS_DADOS=window.METODOS_DADOS&&Array.isArray(window.METODOS_DADOS.ordem)&&window.METODOS_DADOS.q&&typeof window.METODOS_DADOS.q==='object'?window.METODOS_DADOS:null;
const RE_AREA=/^(radiologia|torax|toracico|respiratorio|pediatria|mama|neurorradiologia|densitometria ossea|cabeca e pescoco|urogenital|geniturinario|usg geral|gastrointestinal|hepatobiliar|musculoesqueletico|sistema esqueletico|sistema nervoso central|vascular|vascular e intervencionista|reprodutivo|ginecologia|obstetricia|endocrino|endocrinologia|radiologia intervencionista|ultrassom ginecologico|uro|abdome superior|pelve|oncologia)$/;
const ORG=[['Rim e vias urinárias',/\b(rim|rins|ureteres?|bexiga|urinari\w*|renal|renais|jup)\b/],['Adrenal',/\badrenal\b/],['Fígado e vias biliares',/\b(figado|hepatic\w*|vesicula|vias biliares|biliar|porta)\b/],['Pâncreas',/\bpancreas\b/],['Trato digestório',/\b(esofago|estomago|intestino|colon|reto|apendice|gastro\w*)\b/],['Pulmão e pleura',/\b(pulmao|pleura|pulmonar)\b/],['Mediastino e coração',/\b(mediastino|mediastinal|coracao|cardiaco)\b/],['Útero, ovários e pelve',/\b(ovario|ovarios|ovariana|utero|anexo|trompas|pelve|pelvico|colo uterino|endometri\w*)\b/],['Feto e placenta',/\b(feto|fetal|placenta)\b/],['Mama',/\bmama\b/],['Hipófise',/\b(hipofise|sela turcica)\b/],['Cérebro e crânio',/\b(cerebro|encefalo|cranio|craneo)\b/],['Coluna e medula',/\b(coluna|medula)\b/],['Osso e articulações',/\b(osso|ossos|esqueleto|articulacao|articulacoes|joelho|ombro|quadril|punho|mao|pe|tornozelo|cotovelo|patela|patelar|musculo|quadriceps|tarsais)\b/],['Vasos',/\b(veia|veias|arteria|arterias|aorta|vasos|jugular)\b/],['Tireoide e pescoço',/\b(tireoide|paratireoide|pescoco|salivares)\b/],['Parede abdominal',/\bparede abdominal\b/],['Testículo, escroto e próstata',/\b(testiculo|escroto|prostata|genital masculino)\b/],['Linfonodos',/\blinfonodos?\b/]];
const RE_TIPO=/^(anatomia radiologica|protocolo de exame|posicionamento|tecnicas?\b.*|seguimento|controle pos-procedimento|resposta terapeutica|lexico|forma|realce|teste laboratorial|preparo|indicacao|criterios de apropriabilidade|diretrizes de pratica clinica|qualidade de imagem|fisiologia|farmacologia|fisica|complicacao.*|variante anatomica)$/;
const _tx={};
function taxo(t){const n=norm(t);if(_tx[n])return _tx[n];
  let r;const mm=METODOS.find(([,re])=>re.test(n));
  if(mm)r={d:'m',v:mm[0]};else if(RE_AREA.test(n))r={d:'a',v:t};else if(RE_TIPO.test(n))r={d:'p',v:t};else if(ORG.some(([,re])=>re.test(n)))r={d:'o',v:ORG.find(([,re])=>re.test(n))[0]};else r={d:'t',v:t};
  return _tx[n]=r}
const DIMS=[['m','Método de imagem'],['o','Órgão'],['t','Tema / doença'],['p','Tipo de conteúdo']];
function classTags(q){q._x={m:[],o:[],t:[],p:[],g:[]};q.tags.filter(t=>!isMeta(t)).forEach(t=>{const x=taxo(t);if(x.d!=='a'&&!q._x[x.d].includes(x.v))q._x[x.d].push(x.v)});if(METODOS_DADOS)q._x.m=[...new Set((METODOS_DADOS.q[q.id]||[]).filter(v=>METODOS_DADOS.ordem.includes(v)))];if(q.cl&&q.cl.length){q._x.o=[];q._x.t=[q.cl.slice(0,2).join(' › ')]}}
const posDe=q=>q.n??1e5; // posição da questão na página "Questões" do Notion (1 = primeira)
const etapaDe=q=>{const t=q.tags.map(norm);return t.includes('teorico-pratica')?'prática':t.includes('teorica')?'teórica':'?'};
const anoDe=q=>(q.tags.find(t=>/^20\d\d$/.test(t))||'');

// ===== dificuldade exclusivamente pelo percentual dos alunos no PersonalRad =====
const DIF={f:{nome:'Fácil',meta:95,w:1.5},m:{nome:'Média',meta:75,w:1.2},d:{nome:'Difícil',meta:20,w:0.5}};
const PARAM_DEF={facil_min:60,dificil_max:30,meta_facil:95,meta_media:75,meta_dificil:20,freq_ri:5,freq_rt:2,rev_pct:15,ia_estilo:''};
let PARAM={...PARAM_DEF};
const acertoPR=q=>{const ac=prStats(q).acerto;return typeof ac==='number'&&Number.isFinite(ac)&&ac>=0&&ac<=100?ac:null};
const acertoDe=q=>q._acertoManual?q.acerto:acertoPR(q)??q.acerto;
const difAcerto=ac=>ac==null?null:ac>60?'f':ac<30?'d':'m';
const difDe=q=>difAcerto(acertoPR(q));
let metoU=0,metodo=window.METODO||'',metEdit=false;
try{const _m=JSON.parse(localStorage.getItem('cbr_metodo'));if(_m&&_m.t){metodo=_m.t;metoU=_m.u||0}}catch(e){}
function lerManual(txt){
  const P={...PARAM_DEF};
  String(txt).split('\n').forEach(l=>{const m=/^@param\s+(\w+)\s*=\s*(.*)$/.exec(l.trim());if(m){const v=m[2].trim();P[m[1]]=v===''||isNaN(+v)?v:+v}});
  PARAM=P;DIF.f.meta=P.meta_facil;DIF.m.meta=P.meta_media;DIF.d.meta=P.meta_dificil;
  if(typeof Q!=='undefined')Q.forEach(q=>q._d=difDe(q));
}

// ===== estado =====
const DIAS=['Segunda','Terça','Quarta','Quinta','Sexta','Sábado','Domingo'],DIAS_S=['Seg','Ter','Qua','Qui','Sex','Sáb','Dom'];
const TIPOS=[
 {k:'et',nome:'Estudo Teórico',desc:'Tópicos sugeridos para você estudar por conta própria'},
 {k:'ri',nome:'Revisão Inteligente',desc:'Questões dos temas mais frequentes, com revisão espaçada'},
 {k:'rt',nome:'Revisão Teórica',desc:'Resumo do tema + 10 questões'},
 {k:'ps',nome:'Provas e simulados',desc:'Simulado cronometrado'}];
const DATA_PROVA='2026-12-12',RI_DIARIA=50;
const defCfg=()=>({pesos:{},diario:50,fcNovos:20,fcMax:200,fcNovosPrimeiro:true,prova:DATA_PROVA,tema:'auto',fs:93,tabs:[],pnOrd:[],keys:{},ri:null,est:null,fcAtivo:null,fcBlocos:[],etDone:{},agenda:{et:[1,1,1,0,0,0,0],ri:[1,1,1,1,1,0,0],rt:[0,0,1,1,0,0,0],ps:[0,0,0,0,0,1,1]}});
const normCfg=c=>{c=Object.assign(defCfg(),c||{});c.prova=DATA_PROVA;c.nomes=c.nomes||{};c.ests=c.ests||[];c.fcNovosPrimeiro=c.fcNovosPrimeiro!==false;c.fcBlocos=Array.isArray(c.fcBlocos)?c.fcBlocos.filter(b=>b&&b.id&&Array.isArray(b.ids)):[];c.fcAtivo=typeof c.fcAtivo==='string'?c.fcAtivo:null;c.fcMortos=c.fcMortos&&typeof c.fcMortos==='object'&&!Array.isArray(c.fcMortos)?c.fcMortos:{};c.fcHoje=c.fcHoje&&typeof c.fcHoje==='object'&&typeof c.fcHoje.d==='string'&&Array.isArray(c.fcHoje.feitos)?c.fcHoje:null;
  if(c.est){if(!c.ests.some(x=>x.ids===c.est.ids))c.ests.push({id:'m'+(c.est.u||0),...c.est});c.est=null}/* migra o estudo único antigo */c.agenda=Object.assign(defCfg().agenda,c.agenda||{});c.keys=c.keys||{};c.etDone=c.etDone||{};return c};
let Q=window.QUESTOES||[];
let all=load('cbr_log',[]);          // {q,t,ok,conf,ms,modo,x} (x = anulada)
let log=all.filter(l=>!l.x);         // respostas válidas
let pon=load('cbr_pon',{});          // id -> {t,u} ponto de ensino editado
let ia=load('cbr_ia',{});            // id -> resumo gerado pelo Claude
let cards=load('cbr_cards',[]);      // {id,f,v,tg,u,x}
// 1.52.0: cartões dos resumos (resumos/indice.json, window.RESUMOS_IDX) entram só em memória (_rs:1), sem dirty nem gravação: vêm do arquivo a cada abertura.
// Cartão já existente sem _rs (editado/excluído por você, ou vindo do sync) vence o do arquivo. Editar/excluir tira o _rs e passa a ser gravado pelo fluxo normal.
function rsSemeia(){
  const vistos=new Set(),idx=new Map(cards.map(c=>[c.id,c]));
  (window.RESUMOS_IDX||[]).forEach(r=>(r.cards||[]).forEach(k=>{
    if(!k||!k.id)return;vistos.add(k.id);const tg='Resumo: '+r.titulo+';',ex=idx.get(k.id);
    const fi=Array.isArray(k.fi)&&k.fi.length?k.fi:null,vi=Array.isArray(k.vi)&&k.vi.length?k.vi:null;
    if(!ex){const c={id:k.id,f:k.f,v:k.v,tg,u:0,_rs:1};if(fi)c.fi=fi;if(vi)c.vi=vi;cards.push(c);idx.set(c.id,c)}
    else if(ex._rs){Object.assign(ex,{f:k.f,v:k.v,tg});if(fi)ex.fi=fi;else delete ex.fi;if(vi)ex.vi=vi;else delete ex.vi}
    else{if(!ex.fi?.length&&fi)ex.fi=fi;if(!ex.vi?.length&&vi)ex.vi=vi}}));
  const fqL=Array.isArray(window.FC_QUESTOES)?window.FC_QUESTOES:(window.FC_QUESTOES&&Array.isArray(window.FC_QUESTOES.cards)?window.FC_QUESTOES.cards:[]);
  fqL.forEach(k=>{if(!k||!k.id)return;vistos.add(k.id);const tg='Questões do banco;',ex=idx.get(k.id),fi=Array.isArray(k.fi)&&k.fi.length?k.fi:null,vi=Array.isArray(k.vi)&&k.vi.length?k.vi:null;if(!ex){const c={id:k.id,f:k.f,v:k.v,tg,u:0,_rs:1};if(fi)c.fi=fi;if(vi)c.vi=vi;cards.push(c);idx.set(c.id,c)}else if(ex._rs){Object.assign(ex,{f:k.f,v:k.v,tg});if(fi)ex.fi=fi;else delete ex.fi;if(vi)ex.vi=vi;else delete ex.vi}else{if(!ex.fi?.length&&fi)ex.fi=fi;if(!ex.vi?.length&&vi)ex.vi=vi}});
  if(typeof fcMetaLimpa==='function')fcMetaLimpa();
  cards=cards.filter(c=>!c._rs||vistos.has(c.id))}
rsSemeia();
let fcs=load('cbr_fcs',{});          // id -> [ease,ivl,reps,due,lapses,t,susp]
let fcAv=load('cbr_fcav',{});        // id -> {id,tema,frente,verso,voto,motivo,data,u}
let over=load('cbr_over',{});        // id -> areaId (manual)
let uimg=load('cbr_uimg',{});        // id -> dataURL das imagens que você adicionou nas questões (referência "u:ID")
const imgSrc=u=>String(u).startsWith('gh:')?(window.BCBR&&BCBR.imgPronta(String(u).slice(3))||'./img/'+String(u).slice(3).split('/').map(encodeURIComponent).join('/')):String(u).startsWith('u:')?(uimg[u.slice(2)]||''):((window.IMGDATA&&window.IMGDATA[u])||u);
let cfg=normCfg(load('cbr_cfg',{}));
// nomes que você deu às grandes áreas e aos temas (só o rótulo muda; as tags das questões ficam como estão)
const dn=(d,v)=>cfg.nomes[d+'|'+v]||v;
function aplicaNomes(){AREAS.concat(SEM).forEach(a=>{if(a._n===undefined)a._n=a.nome;a.nome=nomeArea(cfg.nomes['a|'+a.id]||a._n)})}
aplicaNomes();
let estU=load('cbr_u',0),resetAt=load('cbr_reset',0);
let srs={};                          // derivado do log
const INTERV=[30,60,120,200,300,420,540]; // dias até rever
const ERRO_D=14; // erro: volta só daqui a 14 dias (e reentra na caixa 1, não na 0)
let QID=Object.fromEntries(Q.map(q=>[q.id,q]));
lerManual(metodo);
Q.sort((a,b)=>posDe(a)-posDe(b));
function refQ(q){q.tags=q.tags.map(nomeArea);classTags(q);q.enunciado=[...new Set(q.enunciado.replace(/#WO#/g,"").split(/\n/).map(s=>s.trim()))].filter(Boolean).join("\n");q._a=areaDe(q);q._d=difDe(q)}
// edições do usuário (enunciado, alternativas, gabarito, comentários, tags, acerto): guardadas em pon['e:ID'] e sincronizadas junto com os pontos de ensino
function aplicaEd(q){
  if(!q._b)q._b=JSON.parse(JSON.stringify({enunciado:q.enunciado,alts:q.alts,gab:q.gab,coment:q.coment,tags:q.tags,acerto:q.acerto,imgs:q.imgs||[],imgsCom:q.imgsCom||[],cl:q.cl||[],dif:q.dif||null}));
  Object.assign(q,JSON.parse(JSON.stringify(q._b)));
  const e=pon['e:'+q.id]&&pon['e:'+q.id].e;if(e)Object.assign(q,JSON.parse(JSON.stringify(e)));
  q._difManual=!!(e&&DIF[e.dif]);
  q._acertoManual=!!(e&&e.acerto!=null&&(e.acertoManual??(e.acerto!==q._b.acerto)));
  refQ(q);
}
const aplicaEdTodas=()=>{Q.forEach(aplicaEd)};
function edSet(id,patch){const k='e:'+id,cur=(pon[k]&&pon[k].e)||{};pon[k]={e:patch===null?null:{...cur,...patch},u:Date.now()};persist('p:'+hk(k,8));aplicaEd(QID[id])}
Q.forEach(aplicaEd);
const reArea=()=>Q.forEach(q=>q._a=areaDe(q));
function aplicaSrs(l){
  const s=srs[l.q]??{box:0,due:0,n:0};
  if(!l.ok) s.box=1; else if(l.conf==='certeza') s.box=Math.min(s.box+1,INTERV.length-1); else if(l.conf==='chute') s.box=Math.max(0,s.box-1);
  s.n++;s.due=l.t+(l.ok?INTERV[s.box]:ERRO_D)*DAY;srs[l.q]=s;
}
function rebuildSrs(){srs={};log.slice().sort((a,b)=>a.t-b.t).forEach(aplicaSrs)}
rebuildSrs();

// ===== tema claro/escuro =====
function aplicaTema(){const t=cfg.tema||'auto',r=document.documentElement;r.style.setProperty('--fs',(cfg.fs||93)/100);
  r.dataset.theme=t==='claro'?'light':t==='escuro'?'dark':(tela==='questoes'||tela==='quiz'||tela==='fim'?'dark':'light');
  const b=$('#tg');if(b){b.textContent=t==='auto'?'◐':t==='claro'?'☀':'☾';b.title=b.ariaLabel='Tema: '+t}}
function ciclaTema(){cfg.tema={auto:'claro',claro:'escuro',escuro:'auto'}[cfg.tema||'auto'];saveL('cbr_tema',cfg.tema);aplicaTema();persist()}
try{const lt=localStorage.getItem('cbr_tema');if(lt)cfg.tema=JSON.parse(lt)}catch(e){}

// ===== persistência: local + sincronização automática (db do Artifact) =====
let DB=null,syncSt='local',dirty=new Set(),estDirty=false,flushT=null,retryT=null,primeiro=true; // primeiro: ainda sem o 1º snapshot do db
const wkKey=t=>{const d=new Date(t);d.setHours(0,0,0,0);d.setDate(d.getDate()-((d.getDay()+6)%7));return d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0')+'-'+String(d.getDate()).padStart(2,'0')};
const packLog=l=>[l.q,l.t,l.ok?1:0,l.conf||'',l.ms||0,l.modo||'',l.x?1:0,l.e||''];
const unpackLog=a=>({q:a[0],t:a[1],ok:!!a[2],conf:a[3],ms:a[4],modo:a[5],x:a[6]?1:0,e:a[7]||''});
const hk=(id,m)=>[...String(id)].reduce((a,c)=>(a*31+c.charCodeAt(0))>>>0,7)%m;
function recalc(){log=all.filter(l=>!l.x);rebuildSrs()}
function persist(wk){
  saveL('cbr_log',all);saveL('cbr_over',over);saveL('cbr_cfg',cfg);saveL('cbr_cards',cards);saveL('cbr_fcs',fcs);saveL('cbr_ia',ia);saveL('cbr_pon',pon);if(typeof fcAv!=='undefined')saveL('cbr_fcav',fcAv);
  if(wk&&wk!=='_est')dirty.add(wk);
  const mudouEst=!wk||wk==='_est'||(typeof RadioFila!=='undefined'&&RadioFila.estadoMudou(over,cfg,resetAt));
  if(mudouEst){estU=Date.now();saveL('cbr_u',estU);estDirty=true;}
  saveL('cbr_reset',resetAt);
  if(typeof RadioFila!=='undefined')RadioFila.persisteProgresso(wk);
  clearTimeout(flushT);flushT=setTimeout(flush,700);
}
function syncErroTxt(e){return typeof RadioFila!=='undefined'?RadioFila.descreveErro(e):(window.BCBR?.limiteMsg||'Sem internet')}
function setSync(s,e){syncSt=s;if(typeof RD!=='undefined'){if(e)RD.erro=syncErroTxt(e);else if(s==='ok')RD.erro=''}if(typeof RadioFila!=='undefined'){RadioFila.atualizaUI();return}const el=$('#sync');if(!el)return;el.className=s;el.querySelector('span').textContent={ok:'Sincronizado',saving:'Salvando…',err:'Sem internet',local:'Local'}[s]||s}
async function flush(){
  if(!DB)return false;
  if((window.BCBR?.pausaAte||0)>Date.now()){setSync('err',{limite:true,ate:BCBR.pausaAte});if(typeof RadioFila!=='undefined')RadioFila.aoFalhar?.({limite:true,ate:BCBR.pausaAte});return false;}
  const tk=(()=>{try{return localStorage.getItem('bcbr_gh_token')||''}catch(e){return ''}})();
  if(window.BCBR?.chaveErro&&(!window.BCBR.chaveErroToken||window.BCBR.chaveErroToken===tk)){setSync('err',{chave:true,status:window.BCBR.chaveErroStatus||401});return false;}
  if(flush._voo)return flush._voo;
  setSync('saving');
  flush._voo=(async()=>{
  try{
    const col=DB.collection('cbr');
    if(estDirty){const rev=typeof RadioFila!=='undefined'?RadioFila.revProgresso('estado'):0;await col.doc('estado').set({over,cfg,u:estU,resetAt});if(typeof RadioFila==='undefined'||RadioFila.revProgresso('estado')===rev){estDirty=false;if(typeof RadioFila!=='undefined'){RadioFila.confirmaProgresso?.('estado',rev);RadioFila.marcaEstadoLimpo?.(over,cfg,resetAt);}}}
    for(const wk of [...dirty]){const rev=typeof RadioFila!=='undefined'?RadioFila.revProgresso(wk):0;
      if(wk.startsWith('c:')){const k=+wk.slice(2);await col.doc('cards_'+k).set({items:cards.filter(c=>!c._rs&&hk(c.id,32)===k).map(c=>[c.id,c.f,c.v,c.tg||'',c.u||0,c.x?1:0])})}
      else if(wk.startsWith('g:')){const id=wk.slice(2);if(uimg[id])await col.doc('uimg_'+id).set({d:uimg[id]})}
      else if(wk.startsWith('m:'))await col.doc('metodo').set({t:metodo,u:metoU})
      else if(wk.startsWith('p:')){const k=+wk.slice(2),o={};Object.keys(pon).forEach(id=>{if(hk(id,8)===k)o[id]=pon[id]});await col.doc('pon_'+k).set({m:o})}
      else if(wk.startsWith('i:')){const k=+wk.slice(2),o={};Object.keys(ia).forEach(id=>{if(hk(id,8)===k)o[id]=ia[id]});await col.doc('ia_'+k).set({m:o})}
      else if(wk.startsWith('s:')){const k=+wk.slice(2),o={};Object.keys(fcs).forEach(id=>{if(hk(id,8)===k)o[id]=fcs[id]});await col.doc('fcs_'+k).set({s:o})}
      else if(wk==='av:0'){if(typeof fcAv!=='undefined')await col.doc('fc_avaliacoes').set({items:fcAv})}
      else await col.doc('log_'+wk).set({items:all.filter(l=>wkKey(l.t)===wk).map(packLog)});
      if(typeof RadioFila==='undefined'||RadioFila.revProgresso(wk)===rev){dirty.delete(wk);if(typeof RadioFila!=='undefined')RadioFila.confirmaProgresso?.(wk,rev);}}
    setSync(dirty.size||estDirty?'pend':'ok');if((dirty.size||estDirty)&&!(window.BCBR?.pausaAte>Date.now())&&!(window.BCBR?.chaveErro&&(!window.BCBR.chaveErroToken||window.BCBR.chaveErroToken===tk))&&navigator.onLine!==false){clearTimeout(flushT);flushT=setTimeout(flush,0);}return true;
  }catch(e){setSync('err',e);if(typeof RadioFila!=='undefined')RadioFila.aoFalhar(e);else{const atraso=Math.max(15000,(window.BCBR?.pausaAte||0)-Date.now()+500);clearTimeout(retryT);retryT=setTimeout(flush,atraso)}return false}
  finally{flush._voo=null}
  })();
  return flush._voo;
}
function mergeRemote(docs){
  const _dAntes=dirty.size,_eAntes=estDirty;
  primeiro=false;let changed=false;const rc={},fcOk=typeof fcBlocosPreserva==='function';
  const est=docs.find(d=>d.id==='estado');
  if(est){const x=est.data()||{};
    if((x.resetAt||0)>resetAt){resetAt=x.resetAt;const n=all.length;all=all.filter(l=>l.t>=resetAt);if(all.length!==n)changed=true}
    if((x.u||0)>estU){
      const nova=normCfg(x.cfg),ri=riPreserva(cfg.ri,nova.ri),mor=fcOk?fcMortosUne(cfg.fcMortos,nova.fcMortos):nova.fcMortos,fcb=fcOk?fcBlocosPreserva(cfg.fcBlocos,nova.fcBlocos,mor):nova.fcBlocos,fch=fcOk?fcHojeUne(cfg.fcHoje,nova.fcHoje):nova.fcHoje,republica=JSON.stringify(ri)!==JSON.stringify(nova.ri)||JSON.stringify(fcb)!==JSON.stringify(nova.fcBlocos)||JSON.stringify(mor)!==JSON.stringify(nova.fcMortos)||JSON.stringify(fch)!==JSON.stringify(nova.fcHoje);
      nova.ri=ri;nova.fcBlocos=fcb;nova.fcMortos=mor;nova.fcHoje=fch;if((!nova.fcAtivo||!fcb.some(b=>b.id===nova.fcAtivo&&!b.fim))&&cfg.fcAtivo&&fcb.some(b=>b.id===cfg.fcAtivo&&!b.fim))nova.fcAtivo=cfg.fcAtivo;
      const mn=estDirty&&window.BCBR?.mergeProgressoDoc?BCBR.mergeProgressoDoc('estado',{over,cfg,u:estU,resetAt},{over:x.over||{},cfg:nova,u:x.u,resetAt:x.resetAt||0}):null;
      over=mn?mn.over:(x.over||{});cfg=mn?mn.cfg:nova;aplicaNomes();estU=mn?mn.u:x.u;saveL('cbr_u',estU);reArea();aplicaTema();changed=true;
      if(republica)persist('_est');
    }else if(fcOk){
      // Local mais novo: ainda assim une os blocos remotos (senão o próximo envio apagaria o que o outro aparelho fez).
      const rc0=normCfg(x.cfg);
      if(estDirty&&window.BCBR?.mergeProgressoDoc){const mn=BCBR.mergeProgressoDoc('estado',{over,cfg,u:estU,resetAt},{over:x.over||{},cfg:rc0,u:x.u||0,resetAt:x.resetAt||0});const nc=normCfg(mn.cfg);if(!nc.fcBlocos.some(b=>b.id===nc.fcAtivo&&!b.fim))nc.fcAtivo=nc.fcBlocos.some(b=>b.id===rc0.fcAtivo&&!b.fim)?rc0.fcAtivo:null;if(JSON.stringify(mn.over)!==JSON.stringify(over)||JSON.stringify(nc)!==JSON.stringify(cfg)){over=mn.over;cfg=nc;aplicaNomes();reArea();aplicaTema();saveL('cbr_over',over);saveL('cbr_cfg',cfg);changed=true}}else{const mor=fcMortosUne(cfg.fcMortos,rc0.fcMortos),fcb=fcBlocosPreserva(cfg.fcBlocos,rc0.fcBlocos,mor),fch=fcHojeUne(cfg.fcHoje,rc0.fcHoje);if(JSON.stringify(fcb)!==JSON.stringify(cfg.fcBlocos)||JSON.stringify(mor)!==JSON.stringify(cfg.fcMortos)||JSON.stringify(fch)!==JSON.stringify(cfg.fcHoje)){cfg.fcBlocos=fcb;cfg.fcMortos=mor;cfg.fcHoje=fch;if(!fcb.some(b=>b.id===cfg.fcAtivo&&!b.fim))cfg.fcAtivo=fcb.some(b=>b.id===rc0.fcAtivo&&!b.fim)?rc0.fcAtivo:null;saveL('cbr_cfg',cfg);changed=true;estDirty=true}else if((x.u||0)<estU)estDirty=true;}
    }
    else if((x.u||0)<estU)estDirty=true;
  }else estDirty=true;
  const idx=new Map(all.map(l=>[l.q+'|'+l.t,l]));
  const cidx=new Map(cards.map(c=>[c.id,c]));
  docs.forEach(d=>{const x=d.data()||{};
    if(d.id.startsWith('log_')){const it=x.items||[];rc[d.id]=it.length;
      it.forEach(a=>{const k=a[0]+'|'+a[1];if(a[1]<resetAt)return;const ex=idx.get(k);
        if(!ex){const l=unpackLog(a);all.push(l);idx.set(k,l);changed=true}
        else if(a[6]&&!ex.x){ex.x=1;changed=true}})}
    else if(d.id.startsWith('cards_')){const it=x.items||[];rc[d.id]=it.length;
      it.forEach(a=>{const ex=cidx.get(a[0]);
        if(!ex){const c={id:a[0],f:a[1],v:a[2],tg:a[3],u:a[4],x:a[5]};cards.push(c);cidx.set(c.id,c);changed=true}
        else if((a[4]||0)>(ex.u||0)){Object.assign(ex,{f:a[1],v:a[2],tg:a[3],u:a[4],x:a[5]});delete ex._rs;changed=true}})}
    else if(d.id==='metodo'){if((x.u||0)>metoU){metodo=x.t;metoU=x.u;saveL('cbr_metodo',{t:metodo,u:metoU});lerManual(metodo);changed=true}}
    else if(d.id.startsWith('pon_')){const o=x.m||{};Object.keys(o).forEach(id=>{if(!pon[id]||(o[id].u||0)>(pon[id].u||0)){pon[id]=o[id];changed=true}})}
    else if(d.id.startsWith('uimg_')){const id=d.id.slice(5);if(x.d&&!uimg[id]){uimg[id]=x.d;changed=true}}
    else if(d.id.startsWith('ia_')){const o=x.m||{};Object.keys(o).forEach(id=>{if(!ia[id]){ia[id]=o[id];changed=true}})}
    else if(d.id.startsWith('fcs_')){const o=x.s||{};
      Object.keys(o).forEach(id=>{const ex=fcs[id];if(!ex||(o[id][5]||0)>(ex[5]||0)){fcs[id]=o[id];changed=true}})}
    else if(d.id==='fc_avaliacoes'&&typeof fcAv!=='undefined'){const o=x.items||{};
      Object.entries(o).forEach(([id,r])=>{if(r&&(!fcAv[id]||(r.u||0)>(fcAv[id].u||0))){fcAv[id]=r;changed=true}})}
  });
  if(typeof fcMigraFundidos==='function'&&fcMigraFundidos('dirty'))changed=true;
  const lc={};all.forEach(l=>{const w=wkKey(l.t);lc[w]=(lc[w]||0)+1});
  Object.keys(lc).forEach(w=>{if(lc[w]>(rc['log_'+w]||0))dirty.add(w)});
  const cc={};cards.forEach(c=>{if(c._rs)return;const k=hk(c.id,32);cc[k]=(cc[k]||0)+1});
  Object.keys(cc).forEach(k=>{if(cc[k]>(rc['cards_'+k]||0))dirty.add('c:'+k)});
  if(metoU&&!docs.some(d=>d.id==='metodo'||false))dirty.add('m:0');
  else{const md=docs.find(d=>d.id==='metodo');if(md&&(md.data().u||0)<metoU)dirty.add('m:0')}
  const pk={};Object.keys(pon).forEach(id=>pk[hk(id,8)]=1);Object.keys(pk).forEach(k=>{if(!docs.some(d=>d.id==='pon_'+k))dirty.add('p:'+k)});
  Object.keys(uimg).forEach(id=>{if(!docs.some(d=>d.id==='uimg_'+id))dirty.add('g:'+id)});
  const ik={};Object.keys(ia).forEach(id=>ik[hk(id,8)]=1);Object.keys(ik).forEach(k=>{if(!docs.some(d=>d.id==='ia_'+k))dirty.add('i:'+k)});
  const sk={};Object.keys(fcs).forEach(id=>sk[hk(id,8)]=1);
  Object.keys(sk).forEach(k=>{if(!docs.some(d=>d.id==='fcs_'+k))dirty.add('s:'+k)});
  if(typeof fcAv!=='undefined'){const avDoc=docs.find(d=>d.id==='fc_avaliacoes'),avRem=avDoc?(avDoc.data().items||{}):{};
    if(Object.keys(fcAv).some(id=>!avRem[id]||(fcAv[id].u||0)>(avRem[id].u||0)))dirty.add('av:0')}
  if(typeof RadioFila!=='undefined')RadioFila.reconciliaRemoto(docs,{all,cards,fcs,pon,ia,dirty,wkKey,hk});
  if(changed){aplicaEdTodas();all.sort((a,b)=>a.t-b.t);recalc();if(typeof fq!=='undefined'&&fq){const fb=cfg.fcBlocos?.find(b=>b.id===fq.id);if(fb&&fb.t0===fq.t0)Object.entries(fb.resp||{}).forEach(([k,v])=>{if(!fq.resp[k]||(v.t||0)>(fq.resp[k].t||0))fq.resp[k]=v})}saveL('cbr_log',all);saveL('cbr_over',over);saveL('cbr_cfg',cfg);saveL('cbr_reset',resetAt);saveL('cbr_cards',cards);saveL('cbr_fcs',fcs);saveL('cbr_ia',ia);saveL('cbr_pon',pon);saveL('cbr_uimg',uimg);if(typeof fcAv!=='undefined')saveL('cbr_fcav',fcAv)}
  if(typeof RadioFila!=='undefined'){if(dirty.size>_dAntes||(!_eAntes&&estDirty)||changed)RadioFila.persisteProgresso();else if(!dirty.size&&!estDirty)RadioFila.marcaEstadoLimpo(over,cfg,resetAt);}
  if((dirty.size||estDirty)&&!(typeof flush==='function'&&flush._voo))flush();else if(!dirty.size&&!estDirty)setSync('ok');
  if(changed&&tela!=='quiz'&&tela!=='fcstudy')render();
}
async function iniciaSync(){
  try{
    const db=await claude.use('db');
    if(!db){smSyncResolve();return;}
    DB=db;setSync('saving');
    if(typeof RadioFila!=='undefined'){RadioFila.conectaProgresso({get:()=>({all,over,cfg,cards,fcs,ia,pon,fcAv,uimg,metodo,metoU,estU,resetAt,dirty,estDirty,hk,wkKey,packLog}),setEstDirty:v=>{estDirty=!!v},applyEstado:p=>{over=p.over||over;cfg=normCfg(p.cfg||cfg);estU=p.u||estU;resetAt=p.resetAt||resetAt;saveL('cbr_over',over);saveL('cbr_cfg',cfg);saveL('cbr_u',estU);saveL('cbr_reset',resetAt)},mergeLogItems:its=>{let m=false;const ix=new Map(all.map(l=>[l.q+'|'+l.t,l]));its.forEach(a=>{const k=a[0]+'|'+a[1],ex=ix.get(k);if(!ex){const l=unpackLog(a);all.push(l);ix.set(k,l);m=true}else if(a[6]&&!ex.x){ex.x=1;m=true}});if(m)saveL('cbr_log',all);return m},mergeFcs:s=>{let m=false;Object.entries(s).forEach(([id,v])=>{if(!fcs[id]||(v[5]||0)>(fcs[id][5]||0)){fcs[id]=v;m=true}});if(m)saveL('cbr_fcs',fcs);return m},mergeCards:its=>{let m=false;const ix=new Map(cards.map(c=>[c.id,c]));its.forEach(a=>{const ex=ix.get(a[0]);if(!ex){const c={id:a[0],f:a[1],v:a[2],tg:a[3],u:a[4],x:a[5]};cards.push(c);ix.set(c.id,c);m=true}else if((a[4]||0)>(ex.u||0)){Object.assign(ex,{f:a[1],v:a[2],tg:a[3],u:a[4],x:a[5]});delete ex._rs;m=true}});if(m)saveL('cbr_cards',cards);return m},mergeAv:its=>{let m=false;if(typeof fcAv!=='undefined')Object.entries(its).forEach(([id,r])=>{if(r&&(!fcAv[id]||(r.u||0)>(fcAv[id].u||0))){fcAv[id]=r;m=true}});if(m)saveL('cbr_fcav',fcAv);return m},mergePon:mp=>{let m=false;Object.entries(mp).forEach(([id,v])=>{if(v&&(!pon[id]||(v.u||0)>(pon[id].u||0))){pon[id]=v;m=true}});if(m)saveL('cbr_pon',pon);return m},mergeIa:mp=>{let m=false;Object.entries(mp).forEach(([id,v])=>{if(v&&!ia[id]){ia[id]=v;m=true}});if(m)saveL('cbr_ia',ia);return m},applyMetodo:p=>{metodo=p.t;metoU=p.u||metoU;saveL('cbr_metodo',{t:metodo,u:metoU});lerManual(metodo)},mergeUimg:(id,d)=>{if(!uimg[id]){uimg[id]=d;saveL('cbr_uimg',uimg);return true}return false},onHidratou:()=>{if(typeof fcMigraFundidos==='function')fcMigraFundidos('dirty');aplicaEdTodas();all.sort((a,b)=>a.t-b.t);recalc();aplicaNomes();reArea();aplicaTema();if(tela!=='quiz'&&tela!=='fcstudy')render()}});await RadioFila.pronto();if(window._fcMigPend){const mp=window._fcMigPend;delete window._fcMigPend;(mp.s||[]).forEach(k=>dirty.add('s:'+k));if(mp.av)dirty.add('av:0');if(mp.est){estDirty=true;estU=Date.now();saveL('cbr_u',estU)}if(dirty.size||estDirty)RadioFila.persisteProgresso();}}
    DB.collection('cbr').onSnapshot(s=>{mergeRemote(s.docs);smSyncResolve()},e=>{setSync('err',e);smSyncResolve()});
  }catch(e){setSync('err',e);smSyncResolve()}
}

// ===== estatísticas =====
function statsPor(fn){
  const S={};
  Q.forEach(q=>{const k=fn(q);(S[k]??={n:0,ok:0,solido:0,banco:0,vistas:new Set()}).banco++});
  log.forEach(l=>{const q=QID[l.q];if(!q)return;const s=S[fn(q)];if(!s)return;s.n++;if(l.ok)s.ok++;if(l.ok&&l.conf==='certeza')s.solido++;s.vistas.add(l.q)});
  return S;
}
const acertoSuav=s=>(s.ok+1)/(s.n+2);
function pesoArea(id,S){if(cfg.pesoAuto===false&&cfg.pesos[id]!=null)return cfg.pesos[id];return incidencia(id)}
function prioridades(){
  const S=statsPor(q=>q._a);const P={};
  Object.keys(S).forEach(id=>{if(id==='sem')return;P[id]=pesoArea(id,S)*(1-acertoSuav(S[id]))});
  return {S,P};
}

// ===== seleção de questões =====
function sorteioPonderado(cands,w,k,aplicarPR=true){
  const pool=cands.map(q=>({q,w:Math.max(w(q)*(aplicarPR?pesoPR(q):1),1e-6)})),out=[];
  while(out.length<k&&pool.length){
    let tot=pool.reduce((a,b)=>a+b.w,0),r=Math.random()*tot,i=0;
    for(;i<pool.length-1;i++){r-=pool[i].w;if(r<=0)break}
    out.push(pool.splice(i,1)[0].q);
  }
  return out;
}
const embaralha=a=>{a=[...a];for(let i=a.length-1;i>0;i--){const j=Math.random()*(i+1)|0;[a[i],a[j]]=[a[j],a[i]]}return a};
const dKey=t=>{const d=new Date(t);return d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0')+'-'+String(d.getDate()).padStart(2,'0')};
function riPreserva(local,remota){
  const hoje=dKey(Date.now()),valida=r=>r&&r.d===hoje&&Array.isArray(r.ids);
  if(!valida(local))return remota;
  if(!valida(remota))return local;
  return {...local,meta:Math.max(local.meta||0,remota.meta||0),ids:[...new Set([...local.ids,...remota.ids])]};
}
function riHoje(){ // mantém a ordem salva; completa até 50 e limita listas de versões antigas
  const d=dKey(Date.now()),meta=RI_DIARIA;
  let mudou=false;
  if(!cfg.ri||cfg.ri.d!==d||!Array.isArray(cfg.ri.ids)){
    cfg.ri={d,meta,ids:revisaoDoDia()};mudou=true;
  }
  const r=cfg.ri,alvo=meta;
  if(r.ids.length>alvo){r.ids=r.ids.slice(0,alvo);mudou=true} // migra listas antigas; respostas continuam no histórico
  if(r.meta!==alvo){r.meta=alvo;mudou=true}
  if(r.ids.length<alvo){
    const exclui=new Set(r.ids),n=alvo-r.ids.length;
    const extras=modoProva()?pacoteVolume(n,q=>!exclui.has(q.id)):revisaoDoDiaOrig(n,exclui);
    extras.forEach(id=>{if(!exclui.has(id)){r.ids.push(id);exclui.add(id);mudou=true}});
  }
  if(mudou)persist('_est');
  return cfg.ri.ids;
}
function iniciaRI(){
  const ids=riHoje(),h=hoje0(),done={};
  log.forEach(l=>{if(l.t>=h&&l.modo==='hoje'&&ids.includes(l.q))done[l.q]=l});
  const disponiveis=ids.filter(i=>QID[i]&&QID[i].gab);
  if(!disponiveis.length)return;
  iniciar(ids,'hoje');if(!sess)return;
  Object.values(done).forEach(l=>{sess.resp[l.q]={esc:l.e||null,conf:l.conf,ok:l.ok,t:l.t}});
  const first=sess.ids.findIndex(i=>!done[i]);
  sess.i=first<0?0:first;render();
}
function revisaoDoDiaOrig(n=cfg.diario,exclui=new Set()){
  // prioridade: 1) questões ainda não respondidas; 2) repetição só do que já venceu, puxando erros,
  // temas mais incidentes (área) e questões fáceis que você erra
  const now=Date.now(),{P}=prioridades(),banco=Q.filter(q=>!exclui.has(q.id));
  const U={};log.forEach(l=>{const u=U[l.q]??={n:0,ok:0,t:0,last:true};u.n++;if(l.ok)u.ok++;if(l.t>=u.t){u.t=l.t;u.last=l.ok}});
  const novas=banco.filter(q=>q.gab&&!srs[q.id]);
  const venc=banco.filter(q=>q.gab&&srs[q.id]&&srs[q.id].due<=now);
  const cap=Math.max(1,Math.ceil(n*(+PARAM.rev_pct||15)/100)),nRev=Math.min(venc.length,Math.max(cap,n-novas.length)); // prioridade: questões novas; revisões limitadas a rev_pct% do dia (só sobem se faltarem novas)
  const med=Object.values(P).reduce((a,b)=>a+b,0)/(Object.keys(P).length||1)||1;
  const wRev=q=>{const u=U[q.id]||{n:0,ok:0,last:true},ua=(u.ok+1)/(u.n+2);
    const area=Math.min(3,Math.max(.3,(P[q._a]??med)/med)),err=(0.4+2.6*(1-ua))*(u.last?1:1.8),
      fac=q._d==='f'?1+1.5*(1-ua):q._d==='d'?.7:1;
    return area*err*fac};
  const revs=sorteioPonderado(venc,wRev,nRev);
  const w=q=>(P[q._a]??med)*DIF[q._d??'m'].w;
  const novos=sorteioPonderado(novas,w,n-revs.length);
  let ids=[...novos,...revs];
  if(ids.length<n){const t=new Set(ids.map(q=>q.id));ids=ids.concat(banco.filter(q=>q.gab&&!t.has(q.id)&&srs[q.id]&&(now-(U[q.id]?.t||0))>7*DAY).sort((a,b)=>srs[a.id].due-srs[b.id].due).slice(0,n-ids.length))}
  return embaralha(ids).map(q=>q.id);
}

// ===== temas (Revisão Teórica) =====
const MODAL=/^(ultrassonografia|ultrassom|tomografia computadorizada|imagem por ressonancia.*|radiografia)$/;
function temas(){
  const now=Date.now(),M={};
  Q.filter(q=>q.gab).forEach(q=>[...q._x.t,...q._x.o].forEach(t=>(M[t]??={t,qs:[],n:0,ok:0,ew:0,tw:0,last:0}).qs.push(q)));
  log.forEach(l=>{const q=QID[l.q];if(!q)return;[...q._x.t,...q._x.o].forEach(t=>{const x=M[t];if(!x)return;
    const w=DIF[q._d??'m'].w;x.n++;x.tw+=w;if(l.ok)x.ok++;else x.ew+=w;x.last=Math.max(x.last,l.t)})});
  const tot=Q.filter(q=>q.gab).length||1;
  return Object.values(M).map(x=>{
    const inc=(modoProva()?x.qs.reduce((a,q)=>a+({f:1,m:.6,d:.05}[q._d]??.6),0):x.qs.length)/tot*100,erro=(x.ew+0.5)/(x.tw+1),dias=x.last?(now-x.last)/DAY:30;
    const rec=1+Math.min(dias,30)/10;
    return {...x,inc,erro,dias,score:inc*(0.5+erro*1.5)*rec};
  }).sort((a,b)=>b.score-a.score);
}
function questoesTemaOrig(t){   // prioriza questões ainda não vistas; só entram poucas erradas há 14+ dias
  const base=Q.filter(q=>q.gab&&(q._x.t.includes(t)||q._x.o.includes(t)));
  const ult={};log.forEach(l=>ult[l.q]=l);const now=Date.now(),nova=q=>!ult[q.id];
  let sel=sorteioPonderado(base.filter(nova),()=>1,10);
  if(sel.length<10){const ids=new Set(sel.map(q=>q.id)),areas=new Set(base.map(q=>q._a));
    const rev=sorteioPonderado(base.filter(q=>!ids.has(q.id)&&ult[q.id]&&!ult[q.id].ok&&now-ult[q.id].t>=ERRO_D*DAY),q=>DIF[q._d??'m'].w,Math.min(10-sel.length,3));
    rev.forEach(q=>ids.add(q.id));sel=sel.concat(rev);
    if(sel.length<10){const extra=embaralha(Q.filter(q=>q.gab&&!ids.has(q.id)&&nova(q)));
      extra.sort((a,b)=>(areas.has(b._a)?1:0)-(areas.has(a._a)?1:0));sel=sel.concat(extra.slice(0,10-sel.length))}}
  return embaralha(sel).map(q=>q.id);
}let temaSel=null;

// ===== sessão de quiz =====
let sess=null,tela='notas',sub=null;
const cur=()=>QID[sess.ids[sess.i]];
function iniciar(ids,modo,sim){
  ids=ids.filter(i=>QID[i]&&QID[i].gab);
  if(!ids.length){toast('Nenhuma questão com gabarito nesse filtro.');return}
  sess={ids,i:0,modo,sim:!!sim,resp:{},selMap:{},cut:{},t0:Date.now(),tq:Date.now()};
  if(sim){const h=sim==='prática'?3.5:3;sess.deadline=Date.now()+h*3600e3;tick()}
  salvaEst();
  go('quiz');
}
// estudo iniciado na aba Estudar: fica salvo em cfg.est (sincronizado) até ser encerrado ou descartado
// (vários blocos podem ficar abertos ao mesmo tempo: cfg.ests = lista de estudos em andamento)
function syncEst(){if(sess&&sess.modo==='estudo'&&!sess.fim){
  if(!sess.estId)sess.estId='e'+Date.now().toString(36)+Math.random().toString(36).slice(2,5);
  const e={id:sess.estId,ids:sess.ids,i:sess.i,resp:sess.resp,cut:sess.cut,t0:sess.t0,u:Date.now()},k=cfg.ests.findIndex(x=>x.id===e.id);
  k<0?cfg.ests.push(e):cfg.ests[k]=e}}
function salvaEst(){if(sess&&sess.modo==='estudo'&&!sess.fim){syncEst();persist('_est')}}
function retomaEst(id){
  const e=cfg.ests.find(x=>x.id===id);if(!e)return;const ids=e.ids.filter(i=>QID[i]&&QID[i].gab);
  if(!ids.length){descartaEst(id);return}
  const at=ids.indexOf(e.ids[e.i]);
  sess={ids,i:at<0?0:at,modo:'estudo',sim:false,estId:e.id,resp:e.resp||{},selMap:{},cut:e.cut||{},t0:e.t0||Date.now(),tq:Date.now()};
  go('quiz');
}
function descartaEst(id){cfg.ests=cfg.ests.filter(x=>x.id!==id);persist('_est');render();toast('Estudo descartado')}
function bannerEst(){
  if(!cfg.ests.length)return '';
  return cfg.ests.slice().sort((a,b)=>(b.u||0)-(a.u||0)).map(e=>{
    const rs=e.ids.map(i=>(e.resp||{})[i]).filter(Boolean),ok=rs.filter(r=>r.ok).length;
    const dt=e.u?new Date(e.u).toLocaleString('pt-BR',{day:'numeric',month:'short',hour:'2-digit',minute:'2-digit'}):'';
    return `<div class="iab" style="margin:10px 0"><div class="kick">Estudo em andamento</div><p style="margin:6px 0">${rs.length} de ${e.ids.length} respondidas${rs.length?` · ${pct(ok,rs.length)}% de acerto`:''} · parou na questão ${e.i+1}${dt?` · salvo em ${dt}`:''}</p><div class="row"><button class="b" onclick="retomaEst('${e.id}')">Continuar</button><button class="b s" onclick="descartaEst('${e.id}')">Descartar</button></div></div>`}).join('')}
let tmr=null;
function tick(){clearInterval(tmr);tmr=setInterval(()=>{const el=$('#tm');if(!sess||!sess.sim){clearInterval(tmr);return}
  const r=sess.deadline-Date.now();if(r<=0){clearInterval(tmr);terminar();return}
  if(el){const s=r/1000|0;el.textContent=`${s/3600|0}:${String(s%3600/60|0).padStart(2,'0')}:${String(s%60).padStart(2,'0')}`}},1000)}
function irPara(i){if(!sess||i<0||i>=sess.ids.length)return;sess.i=i;sess.tq=Date.now();salvaEst();render();scrollTo(0,0)}
function selAtual(){const q=cur(),r=sess.resp[q.id];return sess.selMap[q.id]!==undefined?sess.selMap[q.id]:(r?r.esc:null)}
function precisaConf(){const q=cur(),r=sess.resp[q.id],sel=selAtual();return !!sel&&(!r||(sess.sim&&sel!==r.esc))}
function escolher(l){const q=cur();if(sess.resp[q.id]&&!sess.sim)return;sess.selMap[q.id]=l;render()}
function riscar(l){const q=cur();if(!l)return;const c=(sess.cut[q.id]??=[]),k=c.indexOf(l);k<0?c.push(l):c.splice(k,1);render()}
function anula(id){
  for(let k=all.length-1;k>=0;k--){const l=all[k];if(l.q===id&&!l.x&&l.t===sess.resp[id]?.t){l.x=1;dirty.add(wkKey(l.t));break}}
  recalc();delete sess.resp[id];
}
function responder(esc_,conf){
  const q=cur();if(sess.resp[q.id])anula(q.id);
  const ok=esc_===q.gab,ms=Date.now()-sess.tq;
  const l={q:q.id,t:Date.now(),ok,conf,ms,e:esc_,modo:sess.sim?'simulado':sess.modo};
  sess.resp[q.id]={esc:esc_,conf,ok,t:l.t};delete sess.selMap[q.id];
  all.push(l);log.push(l);aplicaSrs(l);syncEst();persist(wkKey(l.t));posResposta(q,l);
  if(sess.sim&&sess.i<sess.ids.length-1)irPara(sess.i+1);else render();
}
function editar(){const q=cur();if(!sess.resp[q.id])return;const esc_=sess.resp[q.id].esc;anula(q.id);syncEst();persist();sess.selMap[q.id]=esc_;render();toast('Resposta desfeita. Escolha de novo.')}
function proxima(){if(sess.i>=sess.ids.length-1){terminar();return}irPara(sess.i+1)}
function terminar(){clearInterval(tmr);sess.fim=true;if(sess.modo==='estudo'&&sess.estId){cfg.ests=cfg.ests.filter(x=>x.id!==sess.estId);persist('_est')}go('fim')}

// ===== abas: segurar e arrastar para reordenar =====
function tabsOrdenadas(){const base=TABS.map(t=>t[0]),o=(cfg.tabs||[]).filter(k=>base.includes(k));if(o.length&&!o.includes('semana'))o.splice(Math.max(0,o.indexOf('hoje'))+1,0,'semana');if(o.length&&!o.includes('questoes'))o.splice(o.indexOf('semana')+1,0,'questoes');for(const [k,antes] of [['tarefas','semana'],['notas','tarefas']]){if(o.length&&!o.includes(k))o.splice(o.indexOf(antes)+1,0,k)}base.forEach(k=>{if(!o.includes(k))o.push(k)});return o.map(k=>TABS.find(t=>t[0]===k))}
(function(){const n=$('#nav');let d=null,sem=false;
  const ini=()=>{d.on=true;d.b.classList.add('drag');d.rects=[...n.querySelectorAll('button')].map(x=>x.getBoundingClientRect());d.idx=[...n.querySelectorAll('button')].indexOf(d.b);d.t=d.idx};
  n.addEventListener('pointerdown',e=>{const b=e.target.closest('button[data-k]');if(!b)return;d={b,x0:e.clientX,on:false,touch:e.pointerType!=='mouse',h:null};
    if(d.touch)d.h=setTimeout(()=>{if(d&&!d.on){ini();if(navigator.vibrate)navigator.vibrate(15)}},380)});
  addEventListener('pointermove',e=>{if(!d)return;const dx=e.clientX-d.x0;
    if(!d.on){if(!d.touch&&Math.abs(dx)>6)ini();else{if(d.touch&&Math.abs(dx)>10){clearTimeout(d.h);d=null}return}}
    e.preventDefault();const r=d.rects,w=r[d.idx].width,c=r[d.idx].left+w/2+dx;
    let t=r.findIndex(x=>c>=x.left&&c<=x.right);if(t<0)t=c<r[0].left?0:r.length-1;d.t=t;
    [...n.querySelectorAll('button')].forEach((x,i)=>{if(i===d.idx)x.style.transform=`translateX(${dx}px)`;else x.style.transform=t>d.idx&&i>d.idx&&i<=t?`translateX(${-w}px)`:t<d.idx&&i<d.idx&&i>=t?`translateX(${w}px)`:''})},{passive:false});
  addEventListener('pointerup',()=>{if(!d)return;clearTimeout(d.h);
    if(d.on){const o=tabsOrdenadas().map(x=>x[0]),[k]=o.splice(d.idx,1);o.splice(d.t,0,k);sem=true;cfg.tabs=o;persist('_est');d=null;render();setTimeout(()=>sem=false,0)}else d=null});
  n.addEventListener('click',e=>{if(sem){e.stopPropagation();e.preventDefault()}},true);
})();

// ===== telas =====
const TABS=[['hoje','Hoje'],['semana','Calendário'],['tarefas','Tarefas'],['notas','Notas'],['questoes','Questões'],['estudar','Estudar'],['fc','Flashcards'],['painel','Painel'],['banco','Banco']];
function go(t,s){if(t==='config'){cfgPainelAbre();return}if(tela==='notas'&&typeof ntAntes==='function')ntAntes();if(tela==='notas'&&t!=='notas'&&typeof ntLaudosDesmonta==='function')ntLaudosDesmonta();if(t==='preliminares'){ntPrelAbre();return}if(t==='banco-laudos'){ntLaudosAbre();return}if(t==='notas-laudos'){ntLaudosAbre(true);return}if(t==='questoes'&&qAbre())return;if(t==='fc'&&!s&&fcAbre())return;if(t==='tarefas')smkIni();tela=t;sub=s??null;if(typeof telaSalva==='function')telaSalva();render();scrollTo(0,0)}
function render(){aplicaLayout();aplicaTema();
  const ativa=tela==='quiz'?'questoes':tela==='fim'?'':tela==='rt'?'hoje':tela==='fcstudy'?'fc':tela;
  $('#nav').innerHTML=tabsOrdenadas().map(([k,n])=>`<button data-k="${k}" class="${ativa===k?'on':''}" onclick="go('${k}')">${n}</button>`).join('');
  const f={hoje:vHoje,agenda:vAgenda,rt:vRT,estudar:vEstudar,painel:vPainel,banco:vBanco,config:vConfig,quiz:vQuizQ,questoes:vQuestoes,fim:vFim,fc:vFc,fcstudy:vFcStudy,semana:vSemana,tarefas:vTarefas,notas:vNotas}[tela];
  qPinta(f());if(typeof cfgPainelPinta==='function')cfgPainelPinta();
  if(tela==='quiz'&&sess?.sim)tick();
}
const pct=(a,b)=>b?Math.round(a/b*100):0;
const barra=(v,cls='',meta)=>`<div class="bar ${cls}"><i style="width:${Math.max(0,Math.min(100,v))}%"></i>${meta!=null?`<u style="left:${meta}%"></u>`:''}</div>`;
const corAc=v=>v>=70?'g':v>=60?'w':'r';
const difTag=q=>q._d?`<span class="dif ${q._d}"><i></i>${DIF[q._d].nome} · ${acertoPR(q).toLocaleString('pt-BR',{maximumFractionDigits:2})}%</span>`:'';
const hoje0=()=>new Date().setHours(0,0,0,0);
const idxHoje=()=>(new Date().getDay()+6)%7;
const CK='<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12l5 5 9-10"/></svg>';

// progresso por tipo em um dia (di = deslocamento em ms desde segunda da semana atual)
const MODO={ri:'hoje',rt:'rt',ps:'simulado'},ALVO={ri:()=>metaHoje(),rt:()=>10,ps:()=>30};
function progDia(k,ini){
  if(k==='et'){const n=cfg.etDone[dKey(ini)]?1:0;return {n,alvo:1,ok:!!n}}
 const n=log.filter(l=>l.t>=ini&&l.t<ini+DAY&&l.modo===MODO[k]).length;return {n,alvo:ALVO[k](),ok:n>=ALVO[k]()}}
const segunda=()=>{const d=new Date();d.setHours(0,0,0,0);d.setDate(d.getDate()-idxHoje());return +d};

function vHoje(){
  const now=Date.now(),devidas=Q.filter(q=>srs[q.id]&&srs[q.id].due<=now).length;
  const hojeLog=log.filter(l=>l.t>=hoje0());
  const okH=hojeLog.filter(l=>l.ok).length,tot=log.length,ok=log.filter(l=>l.ok).length;
  const dias=new Set(log.map(l=>new Date(l.t).toDateString()));let seq=0;
  for(let d=new Date();dias.has(d.toDateString())||(seq===0&&(d.setDate(d.getDate()-1),dias.has(d.toDateString())));d.setDate(d.getDate()-1))seq++;
  const diasProva=Math.ceil((new Date(DATA_PROVA+'T12:00')-now)/DAY);
  const ti=idxHoje(),hoje=segunda()+ti*DAY;
  const agendados=TIPOS.filter(t=>cfg.agenda[t.k][ti]),extras=TIPOS.filter(t=>!cfg.agenda[t.k][ti]);
  const tm=temas()[0];
  const card=(t,extra)=>{const p=progDia(t.k,hoje);
    const corpo=t.k==='et'?etCorpo():t.k==='ri'?`<p class="mut">${riDesc(devidas)}</p><div class="row"><button class="b" onclick="iniciaRI()">${p.n?'Continuar':'Começar'}</button></div>`
     :t.k==='rt'?`<p class="mut">${tm?`Tema sugerido: <b style="color:var(--tx)">${esc(tm.t)}</b> (${Math.round(tm.inc)}% do banco, ${Math.round(tm.erro*100)}% de erro ponderado, ${tm.last?'visto há '+Math.round(tm.dias)+' d':'nunca visto'}).`:'Sem temas ainda.'}</p><div class="row"><button class="b" onclick="temaSel=null;go('rt')">Resumo + 10 questões</button></div>`
     :`<p class="mut">60 questões sorteadas conforme o peso das áreas, sem feedback até o fim.</p><div class="row"><button class="b s" onclick="simulado('teórica')">Teórica · 3h</button><button class="b s" onclick="simulado('prática')">Teórico-prática · 3h30</button></div>`;
    return `<div class="card ${p.ok?'feito':''}" id="card_${t.k}"><div class="row" style="justify-content:space-between"><span class="kick">${extra?'Extra':'Hoje'}</span><span class="pill ${p.ok?'ok':''}">${p.ok?'Concluída':p.n+'/'+p.alvo}</span></div><h3>${t.nome}</h3>${barra(pct(p.n,p.alvo),p.ok?'g':'')}${corpo}</div>`};
  return `<div style="display:flex;justify-content:space-between;align-items:end;flex-wrap:wrap;gap:8px;margin-bottom:14px"><div><div class="kick">${DIAS[ti]}, ${new Date().toLocaleDateString('pt-BR',{day:'numeric',month:'long'})}</div><h1>${agendados.length?'Seu plano de hoje':'Hoje é dia livre'}</h1></div>${diasProva!=null?`<span class="pill">${diasProva} dias para a prova</span>`:''}</div>
  ${smCardHoje()}${metaProvaCard()}${chipsHoje(agendados)}
  <div class="plan">${agendados.map(t=>card(t)).join('')||`<div class="card"><p class="mut">Nada agendado para hoje. Ajuste em Config > Agenda ou faça uma atividade extra abaixo.</p></div>`}</div>
  <div class="kpis" style="margin:16px 0"><div class="kpi"><b>${devidas}</b><span class="mut">revisões vencidas</span></div>
   <div class="kpi"><b>${hojeLog.length}</b><span class="mut">respondidas hoje${hojeLog.length?` (${pct(okH,hojeLog.length)}%)`:''}</span></div>
   <div class="kpi"><b>${tot?pct(ok,tot)+'%':'—'}</b><span class="mut">acerto geral (${tot})</span></div>
   <div class="kpi"><b>${seq}</b><span class="mut">dias seguidos</span></div></div>
  ${cardHoje()}
  ${extras.length?`<div class="row" style="margin-top:18px"><button class="b s" onclick="extraAberto=!extraAberto;render()">${extraAberto?'Ocultar atividade extra':'Atividade extra'}</button>${extraAberto?'':'<span class="mut">Quer fazer mais hoje? Veja o que dá para fazer.</span>'}</div>${extraAberto?`<div class="plan" style="margin-top:12px">${extras.map(t=>card(t,true)).join('')}</div>`:''}`:''}`;
}
let extraAberto=false;
const ICO={
 et:'<path d="M2 5c3-1 6-1 10 1 4-2 7-2 10-1v14c-3-1-6-1-10 1-4-2-7-2-10-1z"/><path d="M12 6v14"/>',
 ri:'<path d="M17 2l4 4-4 4"/><path d="M3 11V9a3 3 0 0 1 3-3h15"/><path d="M7 22l-4-4 4-4"/><path d="M21 13v2a3 3 0 0 1-3 3H3"/>',
 rt:'<path d="M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9z"/><path d="M14 3v6h6"/><path d="M8 13h8M8 17h5"/>',
 ps:'<circle cx="12" cy="14" r="7"/><path d="M12 14v-3M9 2h6M12 7V5"/>',
 fc:'<rect x="3" y="7" width="14" height="13" rx="2"/><path d="M7 7V5a1 1 0 0 1 1-1h11a2 2 0 0 1 2 2v10a1 1 0 0 1-1 1h-2"/>'};
// Clique no ícone: abre direto o estudo (RI, RT, cartões); ET e simulado rolam até o cartão, que tem as opções.
function abreChip(k){
  if(k==='ri')return iniciaRI();
  if(k==='rt'){temaSel=null;return go('rt')}
  if(k==='fc'){if(fcAbre())return;const c=fcContagem();return c.tot?(fcTemParaHoje(c)?fcStart():go('fc','lista')):go('fc','lista')}
  const e=document.getElementById('card_'+k);if(e)e.scrollIntoView({behavior:'smooth',block:'center'});
}
const SIGLA={et:'ET',ri:'RI',rt:'RT',ps:'Simulado',fc:'Cartões'};
// Ícones do plano de hoje: ficam verdes ao concluir; clicar leva ao cartão da atividade.
function chipsHoje(agendados){
  const hoje=segunda()+idxHoje()*DAY,itens=agendados.map(t=>{const p=progDia(t.k,hoje);return {k:t.k,ok:p.ok,tx:p.ok?'Feito':t.k==='et'?'Pendente':p.n+'/'+p.alvo}});
  const c=fcContagem(),pend=fcTemParaHoje(c);
  itens.push({k:'fc',ok:c.tot>0&&pend===0,mut:c.tot===0,tx:c.tot===0?'sem cartões':pend===0?'Em dia':pend+' a fazer'});
  return `<div class="chips">${itens.map(i=>`<button class="chip ${i.ok?'done':''} ${i.mut?'mut':''}" aria-label="${SIGLA[i.k]}: ${i.tx}" onclick="abreChip('${i.k}')"><span class="ic"><svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${ICO[i.k]}</svg></span><b>${SIGLA[i.k]}</b><small>${i.tx}</small></button>`).join('')}</div>`;
}
function etCorpo(){
  const T=temas().slice(0,3),ok=!!cfg.etDone[dKey(Date.now())];
  return `<p class="mut">Temas do dia, pelo peso de incidência no banco, seus erros e tempo sem rever:</p>${T.map(x=>`<div class="sk"><b>${esc(x.t)}</b><div class="mut">${Math.round(x.inc)}% do banco · ${x.n?'erro '+Math.round(x.erro*100)+'%':'ainda sem respostas'}</div></div>`).join('')||'<p class="mut">Sem temas ainda.</p>'}<div class="row"><button class="b ${ok?'s':''}" onclick="etMarca()">${ok?'Desmarcar estudado':'Marcar como estudado'}</button></div>`;
}
function etMarca(){const k=dKey(Date.now());if(cfg.etDone[k])delete cfg.etDone[k];else cfg.etDone[k]=1;persist('_est');render()}
function simuladoOrig(et){   // prioriza questões inéditas
  const c=Q.filter(q=>q.gab&&(etapaDe(q)===et||etapaDe(q)==='?'));
  const {S}=prioridades(),seen=new Set(log.map(l=>l.q)),w=q=>pesoArea(q._a,S)||1;
  let sel=sorteioPonderado(c.filter(q=>!seen.has(q.id)),w,60);
  if(sel.length<60){const t=new Set(sel.map(q=>q.id));sel=sel.concat(sorteioPonderado(c.filter(q=>!t.has(q.id)),w,60-sel.length))}
  iniciar(embaralha(sel).map(q=>q.id),'simulado',et);
}
// ---- agenda semanal ----
let draft=null;
const cloneAg=a=>JSON.parse(JSON.stringify(a));
const agMudou=()=>JSON.stringify(draft)!==JSON.stringify(cfg.agenda);
function togAg(k,i){draft??=cloneAg(cfg.agenda);draft[k][i]=draft[k][i]?0:1;render()}
function salvaAg(){cfg.agenda=cloneAg(draft);draft=null;persist('_est');render();toast('Agenda salva')}
function desfazAg(){draft=null;render()}
function vAgenda(){
  draft??=cloneAg(cfg.agenda);const ti=idxHoje(),seg=segunda();
  const linhas=TIPOS.map(t=>`<tr><td class="lb"><b>${t.nome}</b><span>Meta semanal: ${draft[t.k].reduce((a,b)=>a+b,0)}${PARAM['freq_'+t.k]?` · manual: ${PARAM['freq_'+t.k]}`:''}</span></td>
   ${DIAS.map((_,i)=>{const feito=!agMudou()&&draft[t.k][i]&&i<=ti&&progDia(t.k,seg+i*DAY).ok;
    return `<td><button class="dot ${draft[t.k][i]?'on':''} ${feito?'done':''} ${i===ti?'today':''}" aria-label="${t.nome}, ${DIAS[i]}" aria-pressed="${!!draft[t.k][i]}" onclick="togAg('${t.k}',${i})">${CK}</button></td>`}).join('')}</tr>`).join('');
  return `<div class="card"><h2>Agenda semanal</h2><p class="mut">Marque os dias de cada atividade. O app monta o plano de hoje a partir daqui. Bolinha verde = concluída naquele dia.</p>
  <div class="tw"><table class="ag"><thead><tr><th></th>${DIAS.map((d,i)=>`<th><span class="dia-l">${d}</span><span class="dia-s">${DIAS_S[i]}</span></th>`).join('')}</tr></thead><tbody>${linhas}</tbody></table></div>
  <div class="row" style="justify-content:flex-end;margin-top:14px"><button class="b s" ${agMudou()?'':'disabled'} onclick="desfazAg()">Desfazer alterações</button><button class="b" ${agMudou()?'':'disabled'} onclick="salvaAg()">Salvar alterações</button></div></div>
  <div class="card"><h3>Como cada atividade funciona</h3>${TIPOS.map(t=>`<div class="sk"><b>${t.nome}</b><div class="mut">${t.desc}.${t.k==='ri'?` Concluída ao responder ${RI_DIARIA} questões.`:t.k==='rt'?' Concluída ao responder 10 questões do tema.':' Concluída ao responder 30 questões em simulado.'}</div></div>`).join('')}</div>`;
}

// ---- revisão teórica ----
function vRT(){
  const T=temas();if(!T.length)return `<div class="card">Sem temas no banco ainda.</div>`;
  const cur=T.find(x=>x.t===temaSel)||T[0];
  const pontos=[...new Set(cur.qs.map(q=>pontoDe(q)).filter(Boolean))].slice(0,6);
  return `<div class="card"><div class="kick">Revisão Teórica</div><h1>${esc(cur.t)}</h1>
   <div class="row mut"><span>${cur.qs.length} questões no banco (${Math.round(cur.inc)}%)</span><span>·</span><span>erro ponderado ${Math.round(cur.erro*100)}%</span><span>·</span><span>${cur.last?'visto há '+Math.round(cur.dias)+' dias':'nunca visto'}</span></div>
   <h3 style="margin-top:16px">Resumo do tema</h3>
   ${pontos.length?pontos.map(p=>`<div class="ponto md">${md(p)}</div>`).join(''):'<p class="mut">Ainda não há CCQ para este tema.</p>'}
   <div class="row" style="margin-top:16px"><button class="b" onclick="iniciar(questoesTema(${JSON.stringify(cur.t).replace(/"/g,'&quot;')}),'rt')">Fazer as 10 questões</button></div></div>
  <div class="card"><h3>Outros temas, por prioridade</h3><p class="mut">Prioridade = incidência no banco × seus erros (fáceis pesam mais) × tempo sem rever.</p>
  <div class="tw"><table><tr><th>Tema</th><th>Banco</th><th>Erro</th><th>Visto</th></tr>${T.slice(0,12).map(x=>`<tr class="cl" onclick="temaSel=${JSON.stringify(x.t).replace(/"/g,'&quot;')};render();scrollTo(0,0)"><td>${esc(x.t)}</td><td>${x.qs.length}</td><td>${x.n?Math.round(x.erro*100)+'%':'—'}</td><td>${x.last?Math.round(x.dias)+' d':'nunca'}</td></tr>`).join('')}</table></div></div>`;
}

// ---- estudar ----
let fl={area:'',etapa:'',status:'novas',dif:'',n:20,modo:'misto',sel:{m:[],o:[],t:[],p:[],g:[],c:[]},tagq:'',open:{},tagEd:false,op:null,opv:''};
function setSel(d,v){const a=fl.sel[d],k=a.indexOf(v);k<0?a.push(v):a.splice(k,1);render()}
function setSelC(v){fl.sel.c=selToggle(fl.sel.c,v);render()}
const nSel=()=>Object.values(fl.sel).reduce((a,b)=>a+b.length,0);
const pk=q=>q._a+'|'+(q.cl||[]).join('|')+'|';
const selOk=q=>(!fl.sel.c||!fl.sel.c.length||fl.sel.c.some(k=>pk(q).startsWith(k)))&&DIMS.every(([d])=>!fl.sel[d].length||fl.sel[d].some(v=>q._x[d].includes(v)))&&(!fl.sel.g.length||fl.sel.g.some(v=>{const [a,o]=v.split('|');return areasDe(q).includes(a)&&(o===''?!q._x.o.length:q._x.o.includes(o))}));
// ---- árvore de temas (grande área > tema/órgão > subtema); métodos de imagem e tipos de conteúdo ficam fora dela ----
const ek=s=>esc(JSON.stringify(s)).replace(/'/g,'&#39;');
function areasDe(q){const tg=q.tags.map(norm),s=new Set([q._a]);AREAS.forEach(a=>{if(a.id!=='usg'&&tg.some(t=>a.kw.some(k=>t.includes(k))))s.add(a.id)});return [...s]}
function tagsDe(d,v){const s=new Set();Q.forEach(q=>q.tags.forEach(t=>{if(!isMeta(t)){const x=taxo(t);if(x.d===d&&x.v===v)s.add(t)}}));return s}
function tagAplica(set,novo){   // novo=null remove a tag; senão renomeia (juntando duplicadas) em todas as questões
  const bk=new Set();let n=0;
  Q.forEach(q=>{if(!q.tags.some(t=>set.has(t)))return;
    const a=[...new Set(q.tags.map(t=>set.has(t)?novo:t).filter(Boolean))],k='e:'+q.id,cur=(pon[k]&&pon[k].e)||{};
    pon[k]={e:{...cur,tags:a},u:Date.now()};bk.add(hk(k,8));aplicaEd(q);n++});
  bk.forEach(b=>persist('p:'+b));return n}
function tagOp(k,d,v){fl.op={k,d,v};fl.opv=v;render();setTimeout(()=>{const e=$('#op_in');if(e){e.focus();e.select()}},0)}
function labOp(d,v){fl.op={k:'lab',d,v};fl.opv=d==='a'?AREA_BY[v].nome:dn(d,v);render();setTimeout(()=>{const e=$('#op_in');if(e){e.focus();e.select()}},0)}
function tagOpOk(){
  const o=fl.op;if(!o)return;
  if(o.k==='cl'){clOpOk(o);return}if(o.k==='lab'){const nm=($('#op_in').value||'').trim(),key=o.d+'|'+o.v,orig=o.d==='a'?AREA_BY[o.v]._n:o.v;
    if(!nm||nm===orig)delete cfg.nomes[key];else cfg.nomes[key]=nm;
    aplicaNomes();persist('_est');fl.op=null;render();toast(nm&&nm!==orig?'Nome alterado':'Nome original restaurado');return}
  const set=tagsDe(o.d,o.v);let n;
  if(o.k==='ren'){const nm=($('#op_in').value||'').trim();if(!nm){toast('Digite o novo nome.');return}
    if(nm===o.v){fl.op=null;render();return}n=tagAplica(set,nm);fl.sel[o.d]=fl.sel[o.d].filter(x=>x!==o.v);toast(`Tag renomeada em ${n} questões`)}
  else{n=tagAplica(set,null);fl.sel[o.d]=fl.sel[o.d].filter(x=>x!==o.v);toast(`Tag removida de ${n} questões`)}
  fl.op=null;render()}
const tgl=k=>{fl.open[k]=!fl.open[k];render()};
function tgChip(d,v,n){
  const ed=fl.tagEd&&d!=='m';
  return `<span class="tag ${fl.sel[d].includes(v)?'on':''}" style="cursor:pointer" onclick="setSel('${d}',${ek(v)})">${esc(v)} ${n}</span>${ed?`<span class="tgo" role="button" tabindex="0" title="Renomear tag" aria-label="Renomear ${esc(v)}" onclick="tagOp('ren','${d}',${ek(v)})">✎</span><span class="tgx" role="button" tabindex="0" title="Remover tag" aria-label="Remover ${esc(v)}" onclick="tagOp('del','${d}',${ek(v)})"><svg viewBox="0 0 10 10" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"><path d="M2 2l6 6M8 2l-6 6"/></svg></span>`:''}`}
function opPainel(){
  const o=fl.op;if(!o)return '';if(o.k==='cl')return clPainel(o);
  if(o.k==='lab')return `<div class="iab" style="margin:10px 0"><div class="kick">Renomear ${o.d==='a'?'grande área':'tema'}</div><div class="row" style="margin-top:6px"><input id="op_in" value="${esc(fl.opv)}" style="flex:1;min-width:200px" onkeydown="if(event.key==='Enter')tagOpOk();else if(event.key==='Escape'){fl.op=null;render()}"><button class="b" onclick="tagOpOk()">Salvar</button><button class="b s" onclick="fl.op=null;render()">Cancelar</button></div><p class="mut" style="margin:6px 0 0;font-size:.8rem">Muda só o nome exibido; as tags das questões não mudam. Deixe em branco para voltar ao nome original.</p></div>`;
  const set=tagsDe(o.d,o.v),n=Q.filter(q=>q.tags.some(t=>set.has(t))).length;
  return o.k==='ren'
   ?`<div class="iab" style="margin:10px 0"><div class="kick">Renomear tag · ${n} questões</div><div class="row" style="margin-top:6px"><input id="op_in" value="${esc(fl.opv)}" style="flex:1;min-width:200px" onkeydown="if(event.key==='Enter')tagOpOk();else if(event.key==='Escape'){fl.op=null;render()}"><button class="b" onclick="tagOpOk()">Salvar</button><button class="b s" onclick="fl.op=null;render()">Cancelar</button></div><p class="mut" style="margin:6px 0 0;font-size:.8rem">Se já existir uma tag com o novo nome, elas são unidas.</p></div>`
   :`<div class="iab" style="margin:10px 0"><div class="kick">Remover tag</div><p style="margin:6px 0">Remover <b>${esc(o.v)}</b> de ${n} questões? As questões continuam no banco.</p><div class="row"><button class="b" onclick="tagOpOk()">Remover</button><button class="b s" onclick="fl.op=null;render()">Cancelar</button></div></div>`}
const AN0=new Set([...AREAS.map(a=>norm(a.nome)),'sistema digestorio','sistema urogenital','ginecologia e obstetricia','ultrassonografia geral','usg geral','us em ginecologia e obstetricia']);
const AN={has:n=>AN0.has(n)||AREAS.some(a=>norm(a.nome)===n)};
const XSVG='<svg viewBox="0 0 10 10" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"><path d="M2 2l6 6M8 2l-6 6"/></svg>';
const stp=e=>e.stopPropagation();
function trOps(d,v){return fl.tagEd?`<span class="tgo" role="button" tabindex="0" title="Renomear tag" onclick="stp(event);tagOp('ren','${d}',${ek(v)})">✎</span><span class="tgx" role="button" tabindex="0" title="Remover tag" onclick="stp(event);tagOp('del','${d}',${ek(v)})">${XSVG}</span>`:''}
function trOpsO(o){return fl.tagEd?`<span class="tgo" role="button" tabindex="0" title="Renomear tema" onclick="stp(event);labOp('o',${ek(o)})">✎</span><span class="tgx" role="button" tabindex="0" title="Remover tag" onclick="stp(event);tagOp('del','o',${ek(o)})">${XSVG}</span>`:''}
function selBar(){
  const lab=(d,v)=>d==='c'?v.split('|').filter(Boolean).map((s,i)=>i?s:AREA_BY[s].nome).join(' › '):d==='g'?AREA_BY[v.split('|')[0]].nome+' · outros temas':d==='o'?dn('o',v):v,L=[...DIMS.map(x=>x[0]),'g','c'].flatMap(d=>fl.sel[d].map(v=>[d,v]));if(!L.length)return '';
  return `<div class="selbar"><span class="mut">Filtros:</span>${L.map(([d,v])=>`<span class="tag on">${esc(lab(d,v))}<span class="tgx" role="button" tabindex="0" title="Tirar filtro" onclick="setSel('${d}',${ek(v)})">${XSVG}</span></span>`).join('')}</div>`}
// ===== árvore compartilhada (1.88.0): Estudar e Flashcards usam o mesmo HTML/CSS (.arv/.trw/.ck); seleção por prefixo de chave "area|tema|sub|" =====
// estado de um nó: 'on' (ele ou um ancestral marcado), 'part' (só descendentes marcados) ou ''
function selEstado(sel,k){let parc=false;for(const x of sel){if(k.startsWith(x))return 'on';if(x.startsWith(k))parc=true}return parc?'part':''}
// marcar um nó (a grande área inclusive) marca tudo dentro e absorve filhos já marcados; já coberto por ancestral: não muda
function selToggle(sel,k){return sel.includes(k)?sel.filter(x=>x!==k):sel.some(x=>k.startsWith(x))?sel.slice():[...sel.filter(x=>!x.startsWith(k)),k]}
function arvNos(raiz,o){
  const arg=o.arg||ek,qn=o.qn||'',mt=(n,d)=>!!qn&&norm(o.nm(n,d)).includes(qn);
  const hit=(n,d)=>mt(n,d)||o.kids(n).some(c=>hit(c,d+1));
  const node=(n,d,anc)=>{const me=mt(n,d);if(qn&&!anc&&!hit(n,d))return '';
    const kids=o.kids(n),leaf=!kids.length,k=o.key(n),key=arg(k),est=o.est(k),on=est==='on';
    const open=qn?true:o.open(n),ops=o.ops?o.ops(n,d,key):'';
    const ck=`<span class="ck ${est}" role="checkbox" aria-checked="${on?'true':est==='part'?'mixed':'false'}" title="Filtrar por este tema" onclick="stp(event);${o.selJs(key)}"></span>`;
    if(leaf&&d>0)return `<div class="trw lf ${on?'on':''}" role="button" tabindex="0" data-k="${esc(k)}" onclick="${o.selJs(key)}">${ck}<span class="nm">${esc(o.nm(n,d))}</span>${ops}<span class="ct">${o.ct(n)}</span></div>`;
    const cls=d===0?'ar':d===1?'og':'sg';
    return `<div class="trw ${cls} ${open?'op':''}" role="button" tabindex="0" data-k="${esc(k)}" onclick="${o.tglJs(key,leaf)}"><i>▸</i><span class="nm">${esc(o.nm(n,d))}</span>${ops}<span class="ct">${o.ct(n)}</span>${ck}</div>`+
      (open?`<div class="${d===0?'trb':'trl'}">${kids.map(c=>node(c,d+1,anc||me)).join('')||'<span class="mut">Sem temas.</span>'}</div>`:'')};
  return raiz.map(n=>node(n,0,false)).join('');
}
// ---- árvore: grande área > tema > subtema > assunto (campo "cl" de cada questão) ----
function arvRaizEstudar(){
  const R={};
  Q.forEach(q=>{if(!q.gab)return;const a=q._a;if(a==='usg'||!AREA_BY[a]?.nome||fl.area&&a!==fl.area)return;
    let N=R,k='';[a,...(q.cl&&q.cl.length?q.cl:['Sem classificação'])].forEach(s=>{k+=s+'|';const n=N[s]??={k,s,ids:new Set(),c:{}};n.ids.add(q.id);N=n.c})});
  const nm=(n,d)=>d===0?AREA_BY[n.s].nome:n.s;
  const pos=a=>{const i=ORDEM_AREAS_ESTUDAR.indexOf(a);return i<0?ORDEM_AREAS_ESTUDAR.length:i};
  const raiz=Object.values(R).sort((x,y)=>pos(x.s)-pos(y.s)||y.ids.size-x.ids.size);
  return {raiz,nm,kids:n=>Object.values(n.c).sort((x,y)=>y.ids.size-x.ids.size||x.s.localeCompare(y.s))}}
function arvoreTags(){
  const qn=norm(fl.tagq||''),{raiz,nm,kids}=arvRaizEstudar();
  const html=arvNos(raiz,{qn,nm,kids,ct:n=>n.ids.size,open:n=>!!fl.open[n.k],key:n=>n.k,
    tglJs:key=>`tgl(${key})`,selJs:key=>`setSelC(${key})`,est:k=>selEstado(fl.sel.c,k),
    ops:(n,d,key)=>!fl.tagEd?'':d===0?(n.s!=='sem'?`<span class="tgo" role="button" tabindex="0" title="Renomear grande área" onclick="stp(event);labOp('a','${n.s}')">✎</span>`:''):`<span class="tgo" role="button" tabindex="0" title="Renomear em todas as questões" onclick="stp(event);clOp(${key})">✎</span>`});
  return `${opPainel()}${selBar()}<div class="arv">${html||'<p class="mut">Nenhum tema encontrado.</p>'}</div>`}
const clParse=s=>String(s||'').split('>').map(x=>x.trim()).filter(Boolean);
function clOp(k){fl.op={k:'cl',v:k};fl.opv=k.split('|').filter(Boolean).pop();render();setTimeout(()=>{const e=$('#op_in');if(e){e.focus();e.select()}},0)}
function clPainel(o){const n=Q.filter(q=>pk(q).startsWith(o.v)).length;
  return `<div class="iab" style="margin:10px 0"><div class="kick">Renomear tema · ${n} questões</div><div class="row" style="margin-top:6px"><input id="op_in" value="${esc(fl.opv)}" style="flex:1;min-width:200px" onkeydown="if(event.key==='Enter')tagOpOk();else if(event.key==='Escape'){fl.op=null;render()}"><button class="b" onclick="tagOpOk()">Salvar</button><button class="b s" onclick="fl.op=null;render()">Cancelar</button></div><p class="mut" style="margin:6px 0 0;font-size:.8rem">Muda a classificação de todas as questões deste ramo. Se já existir um tema com o novo nome no mesmo nível, eles são unidos.</p></div>`}
function clOpOk(o){const nm=($('#op_in').value||'').trim();if(!nm){toast('Digite o novo nome.');return}
  const segs=o.v.split('|').filter(Boolean),i=segs.length-2,bk=new Set();let n=0;   // i = posição no campo cl (o 1º segmento é a grande área)
  Q.forEach(q=>{if(!pk(q).startsWith(o.v))return;const a=[...q.cl];a[i]=nm;const k='e:'+q.id,cur=(pon[k]&&pon[k].e)||{};
    pon[k]={e:{...cur,cl:a},u:Date.now()};bk.add(hk(k,8));aplicaEd(q);n++});
  bk.forEach(b=>persist('p:'+b));const nk=[...segs.slice(0,-1),nm].join('|')+'|';
  fl.sel.c=fl.sel.c.map(x=>x.startsWith(o.v)?nk+x.slice(o.v.length):x);if(fl.open[o.v])fl.open[nk]=true;
  fl.op=null;render();toast(`Tema renomeado em ${n} questões`)}

function outrosFiltros(){
  const qn=norm(fl.tagq||'');
  return DIMS.filter(([d])=>d==='m').map(([d,nome])=>{const c={};Q.filter(q=>q.gab&&(!fl.area||q._a===fl.area)).forEach(q=>q._x[d].forEach(v=>c[v]=(c[v]||0)+1));
    const sel=fl.sel[d].map(v=>[v,c[v]||0]),rest=Object.entries(c).filter(([v])=>!fl.sel[d].includes(v)&&(!qn||norm(v).includes(qn))).sort((a,b)=>b[1]-a[1]).slice(0,30);
    const itens=METODOS_DADOS?METODOS_DADOS.ordem.filter(v=>(c[v]||fl.sel[d].includes(v))&&(fl.sel[d].includes(v)||!qn||norm(v).includes(qn))).map(v=>[v,c[v]||0]):[...sel,...rest];
    return itens.length?`<div class="dimg"><div class="kick">${nome}</div>${itens.map(([v,n])=>tgChip(d,v,n)).join('')}</div>`:''}).join('')}
function vEstudar(){
  return `<div class="card"><h2>Estudar</h2>${bannerEst()}<div class="row">
  <label>Etapa <select id="f_et" onchange="fl.etapa=this.value;render()"><option value="">Todas</option><option ${fl.etapa==='teórica'?'selected':''}>teórica</option><option ${fl.etapa==='prática'?'selected':''}>prática</option></select></label>
  <label>Dificuldade <select id="f_dif" onchange="fl.dif=this.value;render()"><option value="">Todas</option>${Object.entries(DIF).map(([k,v])=>`<option value="${k}" ${fl.dif===k?'selected':''}>${v.nome}</option>`).join('')}</select></label>
  <label>Status <select id="f_st" onchange="fl.status=this.value;render()"><option value="todas">Todas</option><option value="novas" ${fl.status==='novas'?'selected':''}>Não vistas</option><option value="erradas" ${fl.status==='erradas'?'selected':''}>Que errei</option><option value="duvida" ${fl.status==='duvida'?'selected':''}>Dúvida/chute</option><option value="vencidas" ${fl.status==='vencidas'?'selected':''}>Revisão vencida</option></select></label>
  <label>Nº <input id="f_n" type="number" min="1" max="200" value="${fl.n}" style="width:72px" onchange="fl.n=+this.value"></label>
  <label>Ordem <select id="f_or" onchange="fl.modo=this.value"><option value="misto">Misturar (recomendado)</option><option value="bloco" ${fl.modo==='bloco'?'selected':''}>Em bloco</option></select></label></div>
  <h3 style="margin-top:14px">Temas e subtemas${fl.area?` de ${AREA_BY[fl.area].nome}`:''}</h3>
  <div class="row">${casHtml('est',casCfgEst())}<input id="f_tq" placeholder="Buscar (ex.: rim, BI-RADS, endometriose)" value="${esc(fl.tagq)}" onchange="fl.tagq=this.value;render()" style="flex:1;min-width:200px"><button class="b s" onclick="fl.tagEd=!fl.tagEd;fl.op=null;render()">${fl.tagEd?'Concluir edição':'Editar nomes e tags'}</button>${nSel()?`<button class="b s" onclick="fl.sel={m:[],o:[],t:[],p:[],g:[],c:[]};render()">Limpar (${nSel()})</button>`:''}</div>
   ${arvoreTags()}${outrosFiltros()}
  <p class="mut" style="font-size:.8rem">Dentro de um grupo vale qualquer item marcado; entre grupos, todos precisam combinar.</p>
  <p><button class="b" onclick="comecaFiltro()">Começar</button> <span class="mut">${filtrar().length} questões no filtro</span></p></div>`;
}
function subtags(area){const c={};Q.filter(q=>q._a===area).forEach(q=>q.tags.filter(t=>!isMeta(t)).forEach(t=>c[t]=(c[t]||0)+1));return Object.entries(c).sort((a,b)=>b[1]-a[1]).slice(0,25)}
function filtrar(){
  const ult={};log.forEach(l=>ult[l.q]=l);const now=Date.now();
  return Q.filter(q=>q.gab&&(!fl.area||q._a===fl.area)&&(!fl.etapa||etapaDe(q)===fl.etapa)&&(!fl.dif||q._d===fl.dif)&&selOk(q)).filter(q=>{
    const u=ult[q.id];
    if(fl.status==='novas')return !u;
    if(fl.status==='erradas')return u&&!u.ok;
    if(fl.status==='duvida')return u&&u.conf!=='certeza';
    if(fl.status==='vencidas')return srs[q.id]&&srs[q.id].due<=now;
    return true});
}
function comecaFiltroOrig(){
  let c=filtrar();c=fl.modo==='misto'?embaralha(c):c.sort((a,b)=>a._a.localeCompare(b._a));
  iniciar(c.slice(0,fl.n).map(q=>q.id),'estudo')
}

// ---- atalhos configuráveis ----
const KEYDEF={a1:'1',a2:'2',a3:'3',a4:'4',a5:'5',cert:'a',duv:'s',chu:'d',cut:'f',edit:'e',ia:'c',next:'Enter',img:'g',fcshow:' ',fc1:'1',fc2:'2',fc3:'3',fc4:'4',fcundo:'z',znext:'ArrowRight',zprev:'ArrowLeft',zin:'+',zout:'-',zfit:'0',qa:'a',smdel:'f',smurg:'u'};
const KEYLAB={a1:'Alternativa A',a2:'Alternativa B',a3:'Alternativa C',a4:'Alternativa D',a5:'Alternativa E',cert:'Certeza',duv:'Dúvida',chu:'Chute',cut:'Riscar alternativa',edit:'Editar resposta',ia:'CCQ e resumo com o Claude',next:'Próxima questão',img:'Selecionar / abrir / fechar imagem',fcshow:'Mostrar resposta (cartão)',fc1:'Cartão: Errei',fc2:'Cartão: Difícil',fc3:'Cartão: Bom',fc4:'Cartão: Fácil',fcundo:'Cartão: desfazer',znext:'Próxima imagem',zprev:'Imagem anterior',zin:'Aumentar (zoom)',zout:'Diminuir (zoom)',zfit:'Ajustar à tela',qa:'Nova tarefa (usa Alt + a letra)',smdel:'Apagar a tarefa selecionada',smurg:'U = urgente (tarefa selecionada)'};
// grupos de conflito (uma tecla não repete dentro do grupo)
const KG={quiz:['a1','a2','a3','a4','a5','cert','duv','chu','cut','edit','ia','next','img'],fc:['fcshow','fc1','fc2','fc3','fc4','fcundo'],zoom:['zprev','znext','zin','zout','zfit'],hoje:['qa'],sem:['smdel','smurg']};
// abas da tela Atalhos: seções = [título, grupo configurável, [[tecla fixa, descrição]]]
const ATABS=[
 ['geral','Geral',[['Navegação entre abas',null,[['Tab','Próxima aba'],['Shift+Tab','Aba anterior']]]]],
 ['hoje','Hoje / Semana',[['Nova tarefa (Hoje e Semana)','hoje',[['Alt + tecla','Abre "Nova tarefa". Dentro dela: ↑ ↓ ← → andam, A ou Espaço marcam o dia, Enter avança/adiciona, Esc volta/fecha']]],['Aba Semana','sem',[['↑ / ↓','Anda nas tarefas de hoje'],['Enter','Conclui / desmarca a tarefa'],['Esc','Solta a seleção']]]]],
 ['questao','Questão',[['Atalhos das questões','quiz',[['← / →','Questão anterior / próxima'],['↑ / ↓','Troca a alternativa (depois de responder: rola a página)'],['Espaço','Próxima questão (depois de responder)'],['Enter','Confirma como Certeza'],['Esc','Solta a imagem selecionada'],['← / → com imagem selecionada','Troca a imagem']]]]],
 ['imagem','Imagem aberta',[['Imagem aberta (zoom)','zoom',[['Esc','Fecha a imagem'],['=','Também aumenta (quando o aumentar é +)'],['Tecla de imagem (aba Questão)','Também fecha']]]]],
 ['fc','Flashcards',[['Atalhos dos flashcards','fc',[['Espaço','Virar o cartão (frente / verso)'],['Enter','Próximo cartão'],['G','Abrir / fechar imagem do cartão'],['← / →','Cartão anterior / próximo'],['Esc','Sair do bloco (salva para continuar depois)']]]]]
];
let atTab='geral';
const KEY=n=>(cfg.keys&&cfg.keys[n])||KEYDEF[n];
const keyIs=(e,n)=>{const k=KEY(n);return e.key===k||(k.length===1&&e.key.toLowerCase()===k.toLowerCase())};
const keyLab=n=>{const k=KEY(n);return k===' '?'Espaço':k.length===1?k.toUpperCase():({ArrowRight:'→',ArrowLeft:'←',ArrowUp:'↑',ArrowDown:'↓'})[k]||k};
let capKey=null;
function capStart(n){capKey=n;render()}
function capturaTecla(e){
  const k=e.key;if(['Shift','Control','Alt','Meta','CapsLock'].includes(k))return;
  e.preventDefault();
  if(k==='Escape'){capKey=null;render();return}
  if(k==='Tab'){toast('Tab é reservado para trocar de aba.');return}
  if(capKey==='qa'&&!/^[a-z0-9]$/i.test(k)){toast('Para Nova tarefa use uma letra ou número (com Alt).');return}
  const g=Object.values(KG).find(x=>x.includes(capKey))||[],nk=k.length===1?k.toLowerCase():k;
  const clash=g.find(n=>n!==capKey&&KEY(n).toLowerCase()===nk.toLowerCase());
  if(clash){toast('Essa tecla já é usada em "'+KEYLAB[clash]+'".');return}
  cfg.keys=cfg.keys||{};cfg.keys[capKey]=nk;capKey=null;persist('_est');render();
}
function resetKeys(){cfg.keys={};delete cfg.passoSeta;persist('_est');render();toast('Atalhos restaurados')}
function setPasso(v){cfg.passoSeta=Math.max(40,Math.min(400,Math.round(+v)||120));persist('_est');render()}

// ---- resumo com o Claude ----
let iaBusy=null;
function mdlite(t){
  const inl=x=>esc(x).replace(/\*\*(.+?)\*\*/g,'<b>$1</b>');
  const out=[];let ul=false,tb=false;
  const cu=()=>{if(ul){out.push('</ul>');ul=false}};
  for(const raw of String(t).split('\n')){const l=raw.trimEnd();let m;
    if(/^\|/.test(l)){if(/^\|[-\s|:]+\|?$/.test(l))continue;const c=l.replace(/^\||\|$/g,'').split('|').map(x=>x.trim());
      if(!tb){cu();tb=true;out.push('<div class="tw"><table><tr>'+c.map(x=>`<th>${inl(x)}</th>`).join('')+'</tr>')}else out.push('<tr>'+c.map(x=>`<td>${inl(x)}</td>`).join('')+'</tr>');continue}
    if(tb){out.push('</table></div>');tb=false}
    if(/^@param/.test(l)){cu();out.push(`<p><code>${esc(l)}</code></p>`)}
    else if((m=/^(#{1,3})\s+(.*)/.exec(l))){cu();const n=m[1].length+1;out.push(`<h${n}>${inl(m[2])}</h${n}>`)}
    else if((m=/^[*-]\s+(\[[ x]\]\s+)?(.*)/.exec(l))){if(!ul){out.push('<ul>');ul=true}out.push(`<li>${m[1]?(m[1].includes('x')?'☑ ':'☐ '):''}${inl(m[2])}</li>`)}
    else if(l==='---'){cu();out.push('<hr>')}
    else if(!l.trim())cu();
    else{cu();out.push(`<p>${inl(l)}</p>`)}}
  cu();if(tb)out.push('</table></div>');return out.join('');
}
function iaParse(t){let ccq='',fl=null;const rest=[];
  String(t).split('\n').forEach(raw=>{const l=raw.trim(),f=/^\**FLASH\**\s*:?\**\s*(.*?)\s*::\s*(.*)$/i.exec(l),m=/^\**CCQ\**\s*:?\**\s*(.*)$/i.exec(l);
    if(f)fl=[f[1].replace(/\*/g,''),f[2].replace(/\*/g,'')];else if(m&&!ccq)ccq=m[1].replace(/\*\*/g,'');else rest.push(raw)});
  return {ccq,fl,rest:rest.join('\n')};
}
const KEYSVG='<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><circle cx="8" cy="15" r="4"/><path d="M10.8 12.2L20 3M16 7l3 3M14 9l2 2"/></svg>';
const pontoDe=q=>pon[q.id]&&pon[q.id].t!=null?pon[q.id].t:q.ponto;
function pEdita(id){sess.pEdit=id;render()}
function pSalva(id){pon[id]={t:$('#pe').value.trim(),u:Date.now()};sess.pEdit=null;persist('p:'+hk(id,8));render();toast('CCQ salvo')}
function pOrig(id){pon[id]={t:null,u:Date.now()};sess.pEdit=null;persist('p:'+hk(id,8));render();toast('CCQ original restaurado')}
function pontoBloco(q){
  if(sess.pEdit===q.id)return `<div class="ponto"><div class="kick">Editar CCQ: Conceito Chave da Questão</div><textarea id="pe" style="min-height:140px;font:inherit">${esc(pontoDe(q)||'')}</textarea><div class="row" style="margin-top:8px"><button class="b" onclick="pSalva('${q.id}')">Salvar</button><button class="b s" onclick="sess.pEdit=null;render()">Cancelar</button>${pon[q.id]&&pon[q.id].t!=null?`<button class="b s" onclick="pOrig('${q.id}')">Restaurar original</button>`:''}</div></div>`;
  const t=pontoDe(q);
  return `${t?`<div class="ponto md"><div class="kick">CCQ: Conceito Chave da Questão${pon[q.id]&&pon[q.id].t!=null?' · editado':''}</div>${md(t)}</div>`:''}<div class="row" style="margin-top:6px"><button class="b s" style="padding:5px 12px;font-size:.82rem" onclick="pEdita('${q.id}')">${t?'Editar':'Adicionar'} CCQ</button></div>`;
}
function iaBloco(q){const t=ia[q.id],P=t?iaParse(t):null;
  return `<div class="ia">${t?`${P.ccq?`<div class="ccq"><div class="ccqh">${KEYSVG} CCQ · Conceito-chave</div><div class="ccqt">${md(P.ccq)}</div></div>`:''}${P.rest.trim()?`<div class="iab md">${mdlite(P.rest)}</div>`:''}`:''}
  <div class="row"><button class="b s" ${iaBusy?'disabled':''} onclick="gerarIA('${q.id}')">${iaBusy===q.id?'Gerando…':t?'Gerar de novo':'CCQ e resumo rápido com IA ('+keyLab('ia')+')'}</button>${P&&P.fl?`<button class="b s" onclick="iaFlash('${q.id}')">Criar flashcard do CCQ</button>`:''}<button class="b s" onclick="fcNovo('${q.id}')">Criar flashcard</button></div>${fcEd&&fcEd.q===q.id?fcEdForm():''}</div>`;
}
let fcEd=null;
const tagStr=q=>q.tags.filter(t=>!isMeta(t)).slice(0,4).join('; ');
function revItens(q){const s=String(pontoDe(q)||'');const i=s.search(/Revis[ãa]o r[áa]pida/);if(i<0)return[];const md=t=>esc(t).replace(/\*\*(.+?)\*\*/g,'<b>$1</b>').replace(/\*(.+?)\*/g,'<i>$1</i>');return s.slice(i).split('\n').filter(l=>/^\s*[-•]\s/.test(l)&&l.includes('→')).map(l=>{const t=l.replace(/^\s*[-•]\s*/,'');const k=t.indexOf('→');return[md(t.slice(0,k).trim()),md(t.slice(k+1).trim().replace(/^\*(.*)\*$/,'$1'))]})}
function fcNovo(id){const R=revItens(QID[id]);const one=R.length<2;fcEd={q:id,f:R.map((r,i)=>'<div>'+(one?'':(i+1)+'. ')+r[0]+'</div>').join(''),v:R.map((r,i)=>'<div>'+(one?'':(i+1)+'. ')+r[1]+'</div>').join(''),tg:tagStr(QID[id])};render();setTimeout(()=>{const e=$('#fe_f');if(e)e.focus()},50)}
function fcEdForm(){return `<div class="iab"><div class="kick">Novo flashcard (editável)</div>
  <div><b style="font-size:.85rem">Frente</b>${rtEd('fe_f',fcEd.f,120,'fcEd.f')}</div>
  <div style="margin-top:8px"><b style="font-size:.85rem">Verso</b>${rtEd('fe_v',fcEd.v,300,'fcEd.v')}</div>
  <label style="display:block;margin-top:6px">Tags (separadas por ;)<input id="fe_t" style="width:100%" value="${esc(fcEd.tg)}" oninput="fcEd.tg=this.value"></label>
  <div class="row" style="margin-top:8px"><button class="b" onclick="fcEdSalva()">Salvar flashcard</button><button class="b s" onclick="fcEd=null;render()">Cancelar</button></div></div>`}
function fcEdSalva(){
  const f=rtVal(fcEd.f),v=rtVal(fcEd.v);if(!f||!v){toast('Preencha frente e verso.');return}
  if(cards.some(c=>!c.x&&c.f===f&&c.v===v)){toast('Esse flashcard já existe.');return}
  const c={id:'c'+Date.now().toString(36),f,v,tg:fcEd.tg.trim(),u:Date.now()};cards.push(c);persist('c:'+hk(c.id,32));fcEd=null;render();toast('Flashcard criado')
}
function iaFlash(id){const P=iaParse(ia[id]||'');if(!P.fl)return;const q=QID[id],f=P.fl[0],v=P.fl[1];
  if(cards.some(c=>!c.x&&c.f===f&&c.v===v)){toast('Esse flashcard já existe.');return}
  const c={id:'c'+Date.now().toString(36),f,v,tg:tagStr(q),u:Date.now()};cards.push(c);persist('c:'+hk(c.id,32));toast('Flashcard criado');
}
async function gerarIA(id){
  if(iaBusy)return;const q=QID[id];iaBusy=id;render();
  const prompt=promptIA(q);
  try{
    const sm=await claude.use('sample');
    if(!sm){toast('Cole a chave do Gemini em Banco › Chaves deste aparelho.')}
    else{const r=await sm(prompt,{modelTier:'quick'});ia[id]=r.text;persist('i:'+hk(id,8))}
  }catch(e){toast(e&&e.code==='not_granted'?'Cole a chave do Gemini em Banco › Chaves deste aparelho.':'Não consegui gerar agora. Tente de novo.')}
  iaBusy=null;render();
}

// ---- quiz ----
function tituloQ(q,comArea=true){
  const e=etapaDe(q),et=e==='prática'?'Prática':e==='teórica'?'Teórica':'',ano=anoDe(q),au=q.tags.some(t=>norm(t)==='autorais');
  return esc(['CBR',au?'Autoral':'',et,ano].filter(Boolean).join(' ')+(comArea?' - '+AREA_BY[q._a].nome:''));
}
const TES='<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="6" cy="6" r="3"/><circle cx="6" cy="18" r="3"/><path d="M20 4L8.12 15.88M14.47 14.48L20 20M8.12 8.12L12 12"/></svg>';
function nvBloco(){
  if(!sess.resp[sess.ids[sess.i]]||sess.sim)return '';
  const D={f:{t:0,n:0,ok:0},m:{t:0,n:0,ok:0},d:{t:0,n:0,ok:0}};
  sess.ids.forEach(id=>{const q=QID[id],r=sess.resp[id];if(!q._d)return;D[q._d].t++;if(r){D[q._d].n++;if(r.ok)D[q._d].ok++}});
  const open=!!sess.nvOpen,fb=!sess.sim;
  return `<div style="margin-top:12px"><button class="b s" style="padding:6px 12px;font-size:.82rem;width:100%" onclick="sess.nvOpen=!sess.nvOpen;render()">${open?'Ocultar':'Ver'} por dificuldade</button>${open?`<div style="margin-top:8px;display:flex;flex-direction:column;gap:8px">${Object.entries(DIF).map(([k,v])=>{const x=D[k],er=x.n-x.ok;return `<div><div class="row" style="gap:8px;justify-content:space-between"><span class="dif ${k}"><i></i>${v.nome}</span><b style="font-size:.85rem">${x.n}/${x.t} feitas</b></div>${fb&&x.n?`<div class="mut" style="font-size:.8rem;margin-top:2px"><span style="color:var(--ok)">✓ ${x.ok} (${pct(x.ok,x.n)}%)</span> &nbsp; <span style="color:var(--bad)">✗ ${er} (${pct(er,x.n)}%)</span></div>`:''}</div>`}).join('')}</div>`:''}</div>`;
}
function painelNav(){
  const n=sess.ids.length,rs=sess.resp,feitas=sess.ids.filter(i=>rs[i]).length;
  const ok=sess.ids.filter(i=>rs[i]?.ok).length,er=feitas-ok;
  return blocoPainel({i:sess.i,ids:sess.ids,resp:rs,feitas,ok,er,sim:!!sess.sim,itemLabel:'Questão',sub:`${feitas} de ${n} respondidas`,fn:'irPara',extra:nvBloco(),rodape:`↑↓ alternativas (ou ${keyLab('a1')}–${keyLab('a5')}) · ←→ questões · ${keyLab('cut')} riscar · ${keyLab('cert')}/${keyLab('duv')}/${keyLab('chu')} confiança · ${keyLab('edit')} edita`});
}
function blocoPainel({i,ids,resp,feitas,ok,er,sim=false,itemLabel,sub,fn,extra='',rodape='',rowStats=''}){
  const n=ids.length;
  const stats=rowStats||(sim?'':`<span style="color:var(--ok)">✓ ${ok}</span> &nbsp; <span style="color:var(--bad)">✗ ${er}</span>${feitas?` &nbsp; <b style="color:var(--tx)">${pct(ok,feitas)}%</b>`:''}`);
  return `<aside class="qnav"><div class="row" style="justify-content:space-between"><b>${i+1} de ${n}</b>${stats?`<span class="mut">${stats}</span>`:''}</div>
  <div class="mut" style="margin:2px 0 8px">${sub}</div>${barra(pct(feitas,n))}
  <span class="qn-txt">${i+1}/${n} · <span style="color:var(--ok)">✓${ok}</span> <span style="color:var(--bad)">✗${er}</span></span><div class="qgrid">${ids.map((id,k)=>{const r=resp[id];return `<button type="button" class="qn ${k===i?'cur':''}" aria-label="${itemLabel} ${k+1}" onclick="${fn}(${k})">${k+1}${r?`<i class="${sim?'n':r.ok?'ok':'bad'}"></i>`:''}</button>`}).join('')}</div>
${extra}${rodape?`
  <p class="mut" style="font-size:.76rem;margin:10px 0 0">${rodape}</p>`:''}</aside>`;
}
const DIFV={f:80,m:50,d:20};
function setDif(id,d){edSet(id,{dif:d});render();toast('Dificuldade: '+DIF[d].nome)}
function qEdita(id){const q=QID[id];sess.qEdit=id;sess.edAcertoManual=q._acertoManual;sess.edTags=[...q.tags];sess.edImgs={a:[...(q.imgs||[])],c:[...(q.imgsCom||[])]};sess.tgEd=null;render()}
function qSalva(id){
  const q=QID[id],alts={},coment={};
  Object.keys(q.alts).forEach(l=>{alts[l]=$('#ed_a_'+l).value.trim();coment[l]=$('#ed_c_'+l).value.trim()});
  const ac=$('#ed_ac').value.trim();
  edSet(id,{enunciado:$('#ed_en').value.trim(),alts,coment,gab:$('#ed_g').value,tags:[...sess.edTags],cl:clParse($('#ed_cl').value),imgs:[...sess.edImgs.a],imgsCom:[...sess.edImgs.c],acerto:ac===''?null:Math.max(0,Math.min(100,+ac||0)),acertoManual:!!sess.edAcertoManual});
  sess.qEdit=null;sess.tgEd=null;render();toast('Questão salva')
}
// ---- tags editáveis: modo 'f' = rascunho no formulário de edição; modo 'q' = direto na questão (salva na hora) ----
const tgList=m=>m==='f'?sess.edTags:cur().tags;
function tgSet(m,arr){arr=[...new Set(arr)];if(m==='f'){sess.edTags=arr;tgDraw()}else{edSet(cur().id,{tags:arr});render()}}
function tgDraw(){const b=$('#tgbox');if(b)b.innerHTML=tgHtml('f');tgFocus()}
function tgFocus(){setTimeout(()=>{const e=$('#tgin');if(e){e.focus();e.select()}},0)}
function tgIni(m,i){sess.tgEd={m,i};if(m==='f')tgDraw();else{render();tgFocus()}}
function tgDel(m,i){sess.tgEd=null;tgSet(m,tgList(m).filter((_,k)=>k!==i))}
function tgOk(val){
  const ed=sess.tgEd;if(!ed)return;sess.tgEd=null;
  const parts=String(val).split(',').map(x=>x.trim()).filter(Boolean),arr=[...tgList(ed.m)];
  if(ed.i==='new')arr.push(...parts);else arr.splice(ed.i,1,...parts);   // vazio ao editar = remove
  tgSet(ed.m,arr);
  if(sess.tgNext){sess.tgNext=false;if(parts.length)tgIni(ed.m,'new')}}   // Enter: já abre "+ tag" para a próxima
function tgKey(e){if(e.key==='Enter'||e.key===','){e.preventDefault();sess.tgNext=true;e.target.blur()}else if(e.key==='Escape'){const m=sess.tgEd&&sess.tgEd.m;sess.tgEd=null;if(m==='f')tgDraw();else render()}}
function tgHtml(m){
  const L=tgList(m),ed=sess.tgEd&&sess.tgEd.m===m?sess.tgEd:null;
  const inp=v=>`<input id="tgin" class="tgin" list="tgdl" value="${esc(v)}" placeholder="tag (vírgula separa várias)" onkeydown="tgKey(event)" onblur="tgOk(this.value)">`;
  const chips=L.map((t,i)=>m==='q'&&isMeta(t)?'':ed&&ed.i===i?inp(t):`<span class="tag tge"><span title="Clique para editar" onclick="tgIni('${m}',${i})">${esc(t)}</span><span class="tgx" role="button" tabindex="0" title="Remover tag" aria-label="Remover tag ${esc(t)}" onclick="tgDel('${m}',${i})"><svg viewBox="0 0 10 10" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M2 2l6 6M8 2l-6 6"/></svg></span></span>`).join('');
  const cnt={};Q.forEach(q=>q.tags.forEach(t=>{if(!isMeta(t))cnt[t]=(cnt[t]||0)+1}));
  const dl=`<datalist id="tgdl">${Object.entries(cnt).sort((a,b)=>b[1]-a[1]).slice(0,400).map(([t])=>`<option value="${esc(t)}">`).join('')}</datalist>`;
  return chips+(ed&&ed.i==='new'?inp(''):`<button type="button" class="tag tgadd" onclick="tgIni('${m}','new')">+ tag</button>`)+dl}
// ---- imagens editáveis (as suas ficam salvas como "u:ID" e sincronizam) ----
function imgComprime(file){return new Promise((ok,no)=>{const u=URL.createObjectURL(file),im=new Image();
  im.onload=()=>{URL.revokeObjectURL(u);let s=Math.min(1,1600/Math.max(im.width,im.height)),q=.85,out='';
    for(let k=0;k<6;k++){const c=document.createElement('canvas');c.width=Math.round(im.width*s);c.height=Math.round(im.height*s);
      const x=c.getContext('2d');x.fillStyle='#fff';x.fillRect(0,0,c.width,c.height);x.drawImage(im,0,0,c.width,c.height);
      out=c.toDataURL('image/jpeg',q);if(out.length<600000)break;s*=.8;q=Math.max(.6,q-.08)}
    ok(out)};
  im.onerror=()=>{URL.revokeObjectURL(u);no(new Error('img'))};im.src=u})}
async function edAddImgs(k,files){
  files=[...files].filter(f=>/^image\//.test(f.type));if(!files.length)return;
  for(const f of files){
    try{const d=await imgComprime(f),id=Date.now().toString(36)+Math.random().toString(36).slice(2,6);
      uimg[id]=d;try{localStorage.setItem('cbr_uimg',JSON.stringify(uimg))}catch(e){toast('Armazenamento do aparelho cheio: a imagem só ficará na nuvem.')}
      sess.edImgs[k].push('u:'+id);persist('g:'+id)}
    catch(e){toast('Não consegui ler essa imagem.')}}
  edImgDraw()}
function edDelImg(k,i){sess.edImgs[k].splice(i,1);edImgDraw()}
function edMvImg(k,i,d){const a=sess.edImgs[k],j=i+d;if(j<0||j>=a.length)return;[a[i],a[j]]=[a[j],a[i]];edImgDraw()}
function edImgHtml(k){
  const a=sess.edImgs[k];
  return `<div class="imgs edimgs">${a.map((u,i)=>`<div class="eimg"><img src="${imgSrc(u)}" alt="Imagem ${i+1}"><div class="eib"><button type="button" title="Mover para trás" onclick="edMvImg('${k}',${i},-1)">‹</button><button type="button" title="Mover para frente" onclick="edMvImg('${k}',${i},1)">›</button><button type="button" class="del" title="Apagar imagem" onclick="edDelImg('${k}',${i})">🗑</button></div></div>`).join('')||'<span class="mut">Sem imagens.</span>'}</div>
  <label class="btn s edup" style="cursor:pointer;display:inline-block;margin-top:4px;padding:6px 12px;font-size:.85rem">＋ Adicionar imagem<input type="file" accept="image/*" multiple hidden onchange="edAddImgs('${k}',this.files);this.value=''"></label>`}
function edImgDraw(){['a','c'].forEach(k=>{const b=$('#edimg_'+k);if(b)b.innerHTML=edImgHtml(k)})}
function edPaste(e){const fs=[...(e.clipboardData&&e.clipboardData.files||[])].filter(f=>/^image\//.test(f.type));if(fs.length){e.preventDefault();edAddImgs('a',fs);toast('Imagem colada em "Imagens da questão"')}}
function qOrig(id){edSet(id,null);sess.qEdit=null;render();toast('Questão original restaurada')}
function qEditForm(q){
  const ls=Object.keys(q.alts),ed=pon['e:'+q.id]&&pon['e:'+q.id].e;
  return `<div class="card" onpaste="edPaste(event)"><h2>Editar questão <small class="mut">${tituloQ(q)}</small></h2>
  <label style="display:block">Enunciado<textarea id="ed_en" style="min-height:120px;font:inherit">${esc(q.enunciado)}</textarea></label>
  <div class="sk"><b>Imagens da questão</b> <span class="mut">(também dá para colar com Ctrl+V)</span><div id="edimg_a">${edImgHtml('a')}</div></div>
  ${ls.map(l=>`<div class="sk"><b>${l})</b><textarea id="ed_a_${l}" style="min-height:50px;font:inherit">${esc(q.alts[l])}</textarea><label style="display:block">Comentário ${l}<textarea id="ed_c_${l}" style="min-height:50px;font:inherit">${esc(q.coment[l]||'')}</textarea></label></div>`).join('')}
  <div class="row"><label>Gabarito <select id="ed_g">${ls.map(l=>`<option ${l===q.gab?'selected':''}>${l}</option>`).join('')}</select></label>
  <label>Acerto global estimado (%) <input id="ed_ac" type="number" min="0" max="100" style="width:80px" value="${q.acerto??''}" oninput="sess.edAcertoManual=true"></label></div>
  <div class="sk"><b>Imagens do comentário</b> <span class="mut">(aparecem depois de responder)</span><div id="edimg_c">${edImgHtml('c')}</div></div>
  <label style="display:block;margin-top:10px">Classificação <span class="mut">(Tema &gt; Subtema &gt; Assunto · a grande área é corrigida em “Corrigir área…”)</span><input id="ed_cl" list="cldl" value="${esc((q.cl||[]).join(' > '))}" style="width:100%;box-sizing:border-box"></label><datalist id="cldl">${[...new Set(Q.filter(x=>x._a===q._a&&x.cl&&x.cl.length).map(x=>x.cl.join(' > ')))].sort().map(p=>`<option value="${esc(p)}">`).join('')}</datalist>
  <div style="margin-top:8px"><span class="mut">Tags (método e palavras-chave) · clique numa tag para editar, × para remover</span><div id="tgbox" class="tagstop">${tgHtml('f')}</div></div>
  <p class="mut">O CCQ (Conceito Chave da Questão) é editado no botão próprio, depois de responder. Aceita **negrito**, listas com "- " e tabelas com "|".</p>
  <div class="row"><button class="b" onclick="qSalva('${q.id}')">Salvar</button><button class="b s" onclick="sess.qEdit=null;render()">Cancelar</button>${ed?`<button class="b s" onclick="qOrig('${q.id}')">Restaurar original</button>`:''}</div></div>`;
}
function vQuiz(){
  if(!sess)return vHoje();
  if(sess.qEdit&&sess.qEdit===cur().id)return qEditForm(cur());
  const q=cur(),r=sess.resp[q.id],fb=!!r&&!sess.sim,sel=selAtual(),cut=sess.cut[q.id]||[];
  const alts=qAlternativas(q,{r,fb,sel,cut});
  const imgs=galeria(q,'q',fb);
  const imgsC=fb?galeria(q,'c'):'';
  const last=sess.i>=sess.ids.length-1;
  return `${sess.sim?`<div class="timer"><span id="tm"></span></div>`:''}
  <div class="qlay"><div style="min-width:0"><div class="card"><div class="row mut"><span>Questão ${sess.i+1}/${sess.ids.length}</span><small class="qpos" title="Posição da questão na página Questões do Notion">Notion #${q.n??'—'}</small><b class="qtitle">${tituloQ(q,fb)}</b>${fb?qDificuldade(q):''}${fb?prProvaBloco(q):''}</div>${fb?prAvisoBloco(q):''}
  ${fb?`${q.tags.length||q.cl?.length?`<div class="mut" style="font-size:.82rem;margin-top:10px">Classificação do banco/Codex: ${esc([AREA_BY[q._a].nome,...(q.cl||[])].join(' › '))}</div>${q.tags.length?`<div class="tagstop">${tgHtml('q')}</div>`:''}`:''}`:''}
  ${qEnunciado(q,imgs)}${alts}
  ${precisaConf()?`<div class="conf"><p class="mut">Quão seguro você está de ${sel})?</p><button class="b" onclick="responder('${sel}','certeza')">${keyLab('cert')} · Certeza</button><button class="b s" onclick="responder('${sel}','duvida')">${keyLab('duv')} · Dúvida</button><button class="b s" onclick="responder('${sel}','chute')">${keyLab('chu')} · Chute</button></div>`:''}
  ${sess.sim&&r&&!precisaConf()?`<p class="mut">Resposta registrada (${r.conf}). Para trocar, escolha outra alternativa.</p>`:''}
  ${fb?`<div style="margin-top:10px"><b style="color:var(--${r.ok?'ok':'bad'})">${r.ok?'Acertou':'Errou · gabarito '+q.gab}</b> <span class="mut">(${r.conf})</span>
   ${bannerResp(q,r)}${blocoFeedback(q,r,`${cursoBloco(q)}${claudeMdBloco(q)}${pontoBloco(q)}${iaBloco(q)}`)}<div class="imgs">${imgsC}</div>
   <div class="row"><button class="b" onclick="proxima()">${last?'Finalizar':'Próxima ('+keyLab('next')+')'}</button><button class="b s" onclick="editar()">Editar resposta (${keyLab('edit')})</button></div></div>`:''}
  </div><div class="row">${sess.modo==='estudo'&&!sess.sim?`<button class="b s" onclick="salvaEst();go('estudar')">Salvar e sair</button>`:''}<button class="b s" onclick="terminar()">Encerrar</button>${fb?`<select id="q_area" onchange="reclass('${q.id}',this.value)"><option value="">Corrigir área…</option>${AREAS.map(a=>`<option value="${a.id}">${a.nome}</option>`).join('')}</select>`:''}

  <button class="b s" onclick="qEdita('${q.id}')">✎ Editar questão</button></div></div>${painelNav()}</div>`;
}
function reclass(id,a){if(!a)return;over[id]=a;QID[id]._a=a;persist('_est');render()}
let zl=[],zc=[],zi=0,zs=1,zx=0,zy=0;const zp=new Map();let zmoved=false,zdist=0;
function zoom(u,lista,idx){const q=sess&&tela==='quiz'?cur():null,fc=tela==='fcstudy'&&fq&&!fq.fim?cardBy(fq.ids[fq.i]):null;
  u=imgSrc(u);
  if(Array.isArray(lista)&&lista.length){
    zl=lista.map(x=>imgSrc(x.src));zc=lista.map(x=>x.desc||'');
    zi=typeof idx==='number'&&idx>=0&&idx<zl.length?idx:Math.max(0,zl.indexOf(u));
  }else{
    zc=[];
    zl=q?[...(q.imgs||[]),...(q.imgsCom||[])].map(imgSrc).filter(Boolean)
      :fc?[...(fc.fi||[]),...(fq.shown?(fc.vi||[]):[])].map(x=>imgSrc(fcImgRef(x))).filter(Boolean)
      :[u];
    if(!zl.includes(u))zl=[u];zi=zl.indexOf(u);
  }
  $('#zimg').src=zl[zi];$('#zoom').hidden=false;zUi();zFit()}
function zCapPos(){
  const el=$('#zcap'),img=$('#zimg'),st=$('#zst');
  if(!el||el.hidden||!img||!st)return;
  const ir=img.getBoundingClientRect(),sr=st.getBoundingClientRect();
  if(!ir.height||!sr.height)return;
  const imgBot=ir.bottom??(ir.top+ir.height),capH=el.offsetHeight||44;
  const topIdeal=imgBot-sr.top+10,topMax=Math.max(8,sr.height-capH-8);
  el.style.top=Math.max(8,Math.min(topIdeal,topMax))+'px';
}
function zUi(){
  $('#zinfo').textContent=zl.length>1?`${zi+1}/${zl.length}`:'';
  document.querySelectorAll('#zoom .znav').forEach(b=>b.hidden=zl.length<2);
  const cap=zc[zi]||'',el=$('#zcap');if(el){el.textContent=cap;el.hidden=!cap;if(cap){zCapPos();if(typeof requestAnimationFrame==='function')requestAnimationFrame(zCapPos)}}
}
function zApply(){$('#zimg').style.transform=`translate(${zx}px,${zy}px) scale(${zs})`;zCapPos()}
function zFit(){zs=1;zx=0;zy=0;zApply()}
function zClose(){$('#zoom').hidden=true}
function zStep(d){if(zl.length<2)return;zi=(zi+d+zl.length)%zl.length;$('#zimg').src=zl[zi];zUi();zFit()}
function zScale(f,px,py){const r=$('#zst').getBoundingClientRect();px??=0;py??=0;const ns=Math.max(.5,Math.min(8,zs*f));zx=px-(px-zx)*(ns/zs);zy=py-(py-zy)*(ns/zs);zs=ns;zApply()}
(function(){const st=$('#zst');
  const rel=e=>{const r=st.getBoundingClientRect();return [e.clientX-r.left-r.width/2,e.clientY-r.top-r.height/2]};
  st.addEventListener('wheel',e=>{e.preventDefault();const [x,y]=rel(e);zScale(e.deltaY<0?1.18:1/1.18,x,y)},{passive:false});
  st.addEventListener('pointerdown',e=>{if(e.target.closest('.znav,#zcap'))return;st.setPointerCapture(e.pointerId);zp.set(e.pointerId,[e.clientX,e.clientY]);zmoved=false;zdist=0});
  st.addEventListener('pointermove',e=>{if(!zp.has(e.pointerId))return;const o=zp.get(e.pointerId);zp.set(e.pointerId,[e.clientX,e.clientY]);
    if(zp.size===1){const dx=e.clientX-o[0],dy=e.clientY-o[1];if(Math.abs(dx)+Math.abs(dy)>1)zmoved=true;zx+=dx;zy+=dy;zApply()}
    else if(zp.size===2){const [a,b]=[...zp.values()],d=Math.hypot(a[0]-b[0],a[1]-b[1]);zmoved=true;if(zdist){const [x,y]=rel({clientX:(a[0]+b[0])/2,clientY:(a[1]+b[1])/2});zScale(d/zdist,x,y)}zdist=d}});
  const up=e=>{zp.delete(e.pointerId);zdist=0};st.addEventListener('pointerup',e=>{if(!zmoved&&e.target===st)zClose();up(e)});st.addEventListener('pointercancel',up);
  st.addEventListener('dblclick',e=>{const [x,y]=rel(e);if(zs>1.05)zFit();else zScale(2.6,x,y)});
  $('#zimg').addEventListener('load',zCapPos);
  window.addEventListener('resize',zCapPos);
})();
document.addEventListener('keydown',e=>{
  if(capKey){capturaTecla(e);return}
  if(!$('#zoom').hidden){if(e.key==='Escape')zClose();else if(keyIs(e,'znext'))zStep(1);else if(keyIs(e,'zprev'))zStep(-1);else if(keyIs(e,'zin')||(KEY('zin')==='+'&&e.key==='='))zScale(1.4);else if(keyIs(e,'zout'))zScale(1/1.4);else if(keyIs(e,'zfit'))zFit();return}
  if(/INPUT|SELECT|TEXTAREA/.test(e.target.tagName)||e.target.isContentEditable||e.ctrlKey||e.metaKey||e.altKey)return;
  const k=e.key;
  if(tela==='fc'&&!e.shiftKey&&(k==='ArrowDown'||k==='ArrowUp')){e.preventDefault();qRola(k==='ArrowDown'?1:-1);return}
  if(tela==='fcstudy'){fcKey(e);return}
  if(tela!=='quiz'||!sess)return;
  const q=cur(),r=sess.resp[q.id],fb=!!r&&!sess.sim,sel=selAtual(),L=Object.keys(q.alts);
  if(k==='ArrowRight'){e.preventDefault();if(sess.i>=sess.ids.length-1)toast('Última questão');else irPara(sess.i+1);return}
  if(k==='ArrowLeft'){e.preventDefault();irPara(sess.i-1);return}
  if(fb&&(k==='ArrowDown'||k==='ArrowUp')){e.preventDefault();qRola(k==='ArrowDown'?1:-1);return}   // depois de responder: rolagem suave da página (build/questoes.js)
  if(!fb&&(k==='ArrowDown'||k==='ArrowUp')){e.preventDefault();const c=sel?L.indexOf(sel):-1;
    escolher(L[k==='ArrowDown'?Math.min(c+1,L.length-1):c<0?L.length-1:Math.max(c-1,0)]);return}
  if(keyIs(e,'cut')&&sel){riscar(sel);return}
  if(!fb){
    for(let i=0;i<5;i++){const l='ABCDE'[i];if(q.alts[l]&&keyIs(e,'a'+(i+1))){escolher(l);return}}
    if(precisaConf()){
      if(keyIs(e,'cert')){responder(sel,'certeza');return}
      if(keyIs(e,'duv')){responder(sel,'duvida');return}
      if(keyIs(e,'chu')){responder(sel,'chute');return}
      if(k==='Enter'){e.preventDefault();responder(sel,'certeza')}
    }
  }else{
    if(keyIs(e,'next')||k===' '){e.preventDefault();proxima()}
    else if(keyIs(e,'edit'))editar();
    else if(keyIs(e,'ia')){if(ia[q.id])toast('O resumo já foi gerado e está salvo.');else gerarIA(q.id)}
  }
});

function vFim(){
  const rs=sess.ids.map(i=>[QID[i],sess.resp[i]]),resp=rs.filter(x=>x[1]),ok=resp.filter(x=>x[1].ok).length;
  const por={};rs.forEach(([q,r])=>{const p=por[q._a]??={n:0,ok:0};p.n++;if(r?.ok)p.ok++});
  const ms=Date.now()-sess.t0;
  return `<div class="card"><h2>Sessão concluída</h2><div class="kpis"><div class="kpi"><b>${pct(ok,sess.ids.length)}%</b><span class="mut">${ok}/${sess.ids.length} (${resp.length} respondidas)</span></div><div class="kpi"><b>${Math.round(ms/60000)} min</b><span class="mut">tempo total</span></div></div>
  <h3 style="margin-top:16px">Por área</h3><div class="tw"><table>${Object.entries(por).map(([a,p])=>`<tr><td>${AREA_BY[a].nome}</td><td>${p.ok}/${p.n}</td><td style="width:35%">${barra(pct(p.ok,p.n),corAc(pct(p.ok,p.n)))}</td></tr>`).join('')}</table></div>
  <p class="row"><button class="b" onclick="revisarErros()">Revisar erros</button> <button class="b s" onclick="go('hoje')">Início</button></p></div>`;
}
function revisarErros(){const e=sess.ids.filter(i=>!sess.resp[i]?.ok);if(!e.length){toast('Nenhum erro');return}iniciar(e,'erros')}


// ===== flashcards (estilo Anki) =====
const FC0=()=>[2.5,0,0,0,0,0,0]; // ease, intervalo(d), repetições, vence(ms), lapsos, último(ms), suspenso
const fst=id=>fcs[id]||FC0();
const cardBy=id=>cards.find(c=>c.id===id);
const fcAtivos=()=>cards.filter(c=>!c.x&&!fst(c.id)[6]);
const FC_HOJE_META=100,FC_BLOCO_TAM=25;
const fcDKey=t=>typeof dKey==='function'?dKey(t):(()=>{const d=new Date(t);return d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0')+'-'+String(d.getDate()).padStart(2,'0')})();
let fcTema='',fcTemas=new Set(),fcArvAb=new Set(),fcArvQ='',fcImg='todos',fcGrpAberto=false,fcSec={tags:false,add:false,nav:false};var _fcMetaCache=null,_fcIncidCache=null;
function fcMetaLimpa(){_fcMetaCache=null;_fcIncidCache=null}
const fcQCards=()=>{const x=typeof window!=='undefined'&&window.FC_QUESTOES;return Array.isArray(x)?x:(x&&Array.isArray(x.cards)?x.cards:[])};
function fcMapaFundidos(){
  const raw={};
  const fq=typeof window!=='undefined'&&window.FC_QUESTOES;
  if(fq&&!Array.isArray(fq)&&fq.fundidos&&typeof fq.fundidos==='object')Object.assign(raw,fq.fundidos);
  const rf=typeof window!=='undefined'&&window.RESUMOS_FUNDIDOS;
  if(rf&&typeof rf==='object'&&!Array.isArray(rf))Object.assign(raw,rf);
  const out=new Map();
  for(const k of Object.keys(raw)){
    let cur=k,visto=new Set();
    while(raw[cur]&&typeof raw[cur]==='string'&&raw[cur]!==cur&&!visto.has(cur)&&visto.size<16){
      visto.add(cur);cur=raw[cur];
    }
    if(cur&&cur!==k)out.set(k,cur);
  }
  return out;
}
function fcMigraFundidos(salva=true){
  const mapa=fcMapaFundidos();
  if(!mapa.size)return false;
  const resolve=id=>mapa.get(id)||id;
  let changedFcs=false,changedAv=false,changedEst=false;
  const dirtyS=new Set();
  if(typeof fcs!=='undefined'&&fcs){
    for(const [oldId,newId] of mapa){
      const so=fcs[oldId];if(!so)continue;
      const sn=fcs[newId];
      if(!sn||(so[5]||0)>(sn[5]||0)||((so[5]||0)===(sn[5]||0)&&(so[2]||0)>(sn[2]||0))){
        fcs[newId]=[so[0],so[1],so[2],so[3],so[4],so[5],(so[6]||(sn&&sn[6]))?1:0];
      }else if(so[6]&&!sn[6]){
        sn[6]=1;
      }
      delete fcs[oldId];
      changedFcs=true;
      if(typeof hk==='function'){dirtyS.add(hk(oldId,8));dirtyS.add(hk(newId,8))}
    }
  }
  if(typeof fcAv!=='undefined'&&fcAv){
    for(const [oldId,newId] of mapa){
      const vo=fcAv[oldId];if(!vo)continue;
      const vn=fcAv[newId];
      if(!vn||(vo.u||0)>(vn.u||0))fcAv[newId]={...vo,id:newId};
      delete fcAv[oldId];
      changedAv=true;
    }
  }
  if(typeof cfg!=='undefined'&&cfg){
    if(cfg.fcHoje&&Array.isArray(cfg.fcHoje.feitos)){
      const next=[],seen=new Set();let dif=false;
      for(const id of cfg.fcHoje.feitos){
        const r=resolve(id);if(r!==id)dif=true;
        if(!seen.has(r)){seen.add(r);next.push(r)}else dif=true;
      }
      if(dif){cfg.fcHoje.feitos=next;changedEst=true}
    }
    if(Array.isArray(cfg.fcBlocos)){
      for(const b of cfg.fcBlocos){
        if(!b||!Array.isArray(b.ids))continue;
        const nextIds=[],seen=new Set();let dif=false;
        for(const id of b.ids){
          const r=resolve(id);if(r!==id)dif=true;
          if(!seen.has(r)){seen.add(r);nextIds.push(r)}else dif=true;
        }
        if(dif){b.ids=nextIds;changedEst=true}
        if(b.resp&&typeof b.resp==='object'){
          for(const oldId of Object.keys(b.resp)){
            const newId=resolve(oldId);if(newId===oldId)continue;
            const ro=b.resp[oldId],rn=b.resp[newId];
            if(ro&&(!rn||(ro.t||0)>(rn.t||0)))b.resp[newId]=ro;
            delete b.resp[oldId];changedEst=true;
          }
        }
        if(b.re&&typeof b.re==='object'){
          for(const oldId of Object.keys(b.re)){
            const newId=resolve(oldId);if(newId===oldId)continue;
            b.re[newId]=1;delete b.re[oldId];changedEst=true;
          }
        }
      }
    }
  }
  if(salva&&(changedFcs||changedAv||changedEst)){
    if(typeof saveL==='function'){
      if(changedFcs)saveL('cbr_fcs',fcs);
      if(changedAv)saveL('cbr_fcav',fcAv);
      if(changedEst)saveL('cbr_cfg',cfg);
    }
    if(salva==='save'){
      if(typeof window!=='undefined'){
        const prev=window._fcMigPend||{s:[],av:false,est:false};
        window._fcMigPend={s:[...new Set([...prev.s,...dirtyS])],av:prev.av||changedAv,est:prev.est||changedEst};
      }
    }else{
      if(typeof dirty!=='undefined'){
        dirtyS.forEach(k=>dirty.add('s:'+k));
        if(changedAv)dirty.add('av:0');
      }
      if(salva==='dirty'){
        if(changedEst&&typeof estDirty!=='undefined'){estDirty=true;if(typeof estU!=='undefined'){estU=Date.now();if(typeof saveL==='function')saveL('cbr_u',estU)}}
      }else if(typeof persist==='function'){
        if(changedEst)persist('_est');
        else if(changedFcs&&dirtyS.size)persist('s:'+dirtyS.values().next().value);
        else if(changedAv)persist('av:0');
      }
    }
  }
  return changedFcs||changedAv||changedEst;
}
function fcMetaMapa(){
  if(_fcMetaCache)return _fcMetaCache;
  const byId=new Map(),byRes=new Map();
  (typeof window!=='undefined'&&window.RESUMOS_IDX||[]).forEach(r=>{
    const ch=r.chave||'';
    if(r.titulo)byRes.set(norm('Resumo: '+r.titulo),{chave:ch,tema:r.titulo,baralho:'Resumo: '+r.titulo});
    (r.cards||[]).forEach(k=>{if(k&&k.id)byId.set(k.id,{chave:ch,tema:r.titulo||'',comImagem:!!(k.fi?.length||k.vi?.length),incid:0,q:null,fonte:'',baralho:'Resumo: '+(r.titulo||'')})});
  });
  fcQCards().forEach(k=>{
    if(!k||!k.id)return;
    byId.set(k.id,{chave:k.chave||'',tema:k.tema||'',comImagem:!!(k.comImagem||(k.fi?.length)||(k.vi?.length)),incid:Number(k.incid)||0,q:k.q||null,fonte:k.fonte||'',baralho:'Questões do banco'});
  });
  return _fcMetaCache={byId,byRes};
}
function fcMeta(c){
  if(!c)return {chave:'',tema:'',comImagem:false,incid:0,q:null,fonte:'',baralho:''};
  const {byId,byRes}=fcMetaMapa(),m=byId.get(c.id);
  const resTag=!m&&c.tg?cTags(c).map(t=>byRes.get(norm(t))).find(Boolean):null;
  const chave=c.chave||m?.chave||resTag?.chave||'';
  const tema=c.tema||m?.tema||resTag?.tema||'';
  const comImagem=!!(c.comImagem||m?.comImagem||(c.fi&&c.fi.length)||(c.vi&&c.vi.length));
  const incid=c.incid!=null?(Number(c.incid)||0):(m?.incid||0);
  return {chave,tema,comImagem,incid,q:c.q||m?.q||null,fonte:c.fonte||m?.fonte||'',baralho:m?.baralho||resTag?.baralho||''};
}
const fcTemImagem=c=>fcMeta(c).comImagem;
function fcChaveParts(chave){
  const p=String(chave||'').split('|').map(s=>s.trim());
  const a=p[0]||'',t=p[1]||'',s=p[2]||'';
  if(!a&&!t&&!s)return null;
  const aNome=(typeof AREA_BY!=='undefined'&&AREA_BY[a]?.nome)||a;
  return {a,t,s,aNome,areaK:a+'|',temaK:t?a+'|'+t+'|':'',fullK:s?a+'|'+t+'|'+s:(t?a+'|'+t+'|':a+'|')};
}
function fcChaveLabel(p){
  if(!p)return 'Sem tema';
  const parts=[p.aNome];
  if(p.t&&norm(p.t)!==norm(p.aNome))parts.push(p.t);
  if(p.s)parts.push(p.s);
  return parts.join(' › ')||p.aNome||'Sem tema';
}
// 1.85.0: varios temas marcados na arvore (fcTemas) valem como OU; sem nenhum, vale o filtro unico antigo (fcTema)
function fcTemaOk(c,fil){
  if(fil===undefined){if(fcTemas.size)return [...fcTemas].some(k=>fcTemaOk1(c,k));fil=fcTema}
  return fcTemaOk1(c,fil);
}
function fcTemaOk1(c,fil){
  if(!fil)return true;
  const p=fcChaveParts(fcMeta(c).chave);
  if(fil==='__sem__')return !p;
  if(!p)return false;
  const fp=fil.split('|');
  if(fil.endsWith('|')){
    if(fp.length<=2)return norm(p.a)===norm(fp[0]);
    return norm(p.a)===norm(fp[0])&&norm(p.t)===norm(fp[1]);
  }
  return norm(p.a)===norm(fp[0])&&norm(p.t)===norm(fp[1]||'')&&norm(p.s)===norm(fp[2]||'');
}
const fcImgOk=(c,img=fcImg)=>img==='com'?fcTemImagem(c):img==='sem'?!fcTemImagem(c):true;
const fcFiltroOk=c=>cTagOk(c)&&fcTemaOk(c)&&fcImgOk(c);
function fcTemaSet(v){fcTema=v||'';render()}
function fcImgSet(v){fcImg=v||'todos';render()}

function fcContagem(){
  const now=Date.now(),h=hoje0();let n=0,d=0,m=0,hj=0,nh=0;
  fcAtivos().forEach(c=>{const s=fcs[c.id];if(!s||s[2]===0)n++;else{if(s[3]<=now)d++;if(s[1]>=21)m++}});
  Object.values(fcs).forEach(s=>{if((s[5]||0)>=h){hj++;if(s[2]===1&&s[4]===0)nh++}});
  return {n,d,m,hj,nh,tot:fcAtivos().length};
}
const fcFmt=d=>d>=365?(d/365).toFixed(1).replace('.',',')+' a':d>=30?(d/30).toFixed(1).replace('.',',')+' m':d+' d';
const fcTemParaHoje=c=>cfg.fcNovosPrimeiro?c.n:(c.d+Math.min(c.n,Math.max(0,cfg.fcNovos-c.nh)));

// ---- 1.63.0: Bloco diário de 100 ("Hoje: 100 cards") ----
const fcHojeData=()=>fcDKey(Date.now());
const fcFrenteChave=c=>norm(fcTxt(c?.f||'')).replace(/\blegenda:\s*.*$/i,'').replace(/^legenda:\s*[^.?!]*[.?!]?\s*/i,'').replace(/\s+/g,' ').trim();
const fcHojeTema=c=>{
  const m=fcMeta(c),p=fcChaveParts(m.chave);
  return norm(p?(p.a+'|'+p.t):(m.tema||c.tg||'Sem tema')).replace(/\s+/g,' ').trim();
};
function fcHojeEstado(){
  const h=fcHojeData(),c=cfg.fcHoje;
  const mapa=fcMapaFundidos(),feitos=new Set((c&&c.d===h&&Array.isArray(c.feitos)?c.feitos:[]).map(id=>mapa.get(id)||id));
  // Reconstrói o contador se uma sincronização trouxe cfg incompleto, sem perder o histórico SRS.
  Object.entries(fcs).forEach(([id,s])=>{if(s[5]&&fcDKey(s[5])===h&&s[2]<=1&&!s[4])feitos.add(mapa.get(id)||id)});
  [...(cfg.fcBlocos||[]),...(fq?[fq]:[])].forEach(b=>Object.entries(b.resp||{}).forEach(([id,r])=>{
    if(r&&r.t&&fcDKey(r.t)===h&&(r.p===null||r.p?.[2]===0))feitos.add(mapa.get(id)||id);
  }));
  return {d:h,feitos:[...feitos]};
}
function fcHojeUne(local,remota){
  const h=fcHojeData();
  const lOk=local&&local.d===h&&Array.isArray(local.feitos);
  const rOk=remota&&remota.d===h&&Array.isArray(remota.feitos);
  if(!lOk&&!rOk)return null;
  if(!lOk)return {d:h,feitos:[...new Set(remota.feitos)]};
  if(!rOk)return {d:h,feitos:[...new Set(local.feitos)]};
  return {d:h,feitos:[...new Set([...local.feitos,...remota.feitos])]};
}
function fcHojeRegistra(id,add){
  const h=fcHojeData();
  const s=new Set(fcHojeEstado().feitos);
  if(add)s.add(id);else s.delete(id);
  cfg.fcHoje={d:h,feitos:[...s]};
}
function fcIncidMapa(){
  const qs=typeof Q!=='undefined'&&Array.isArray(Q)?Q:[];
  if(_fcIncidCache&&_fcIncidCache.ref===qs&&_fcIncidCache.n===qs.length)return _fcIncidCache;
  const sub=new Map(),tema=new Map(),area=new Map();
  let totC=0,totG=0;
  const isCbr=q=>typeof foCBR==='function'?foCBR(q):[].concat((q.pr_prova&&q.pr_prova.test)||[],(q.pr_tags&&q.pr_tags.test)||[]).includes('Provas CBR');
  const add=(m,k,c)=>{let x=m.get(k);if(!x){x={c:0,g:0};m.set(k,x)}x.g++;if(c)x.c++};
  qs.forEach(q=>{
    if(!q||!q.gab||!q._a||q._a==='sem')return;
    const cbr=isCbr(q);totG++;if(cbr)totC++;
    add(area,norm(q._a),cbr);
    if(q.cl&&q.cl[0]){
      add(tema,norm(q._a+'|'+q.cl[0]),cbr);
      if(q.cl[1])add(sub,norm(q._a+'|'+q.cl[0]+'|'+q.cl[1]),cbr);
    }
  });
  const score=x=>!x?0:totC?(0.75*(x.c/totC)+0.25*(x.g/totG)):(totG?x.g/totG:0);
  return _fcIncidCache={ref:qs,n:qs.length,sub,tema,area,score,isCbr};
}
function fcHojeIncidencia(c){
  const m=fcMeta(c),p=fcChaveParts(m.chave),M=fcIncidMapa();
  let incBanco=0;
  if(p){
    const sScore=p.s?M.score(M.sub.get(norm(p.a+'|'+p.t+'|'+p.s))):0;
    const tScore=p.t?M.score(M.tema.get(norm(p.a+'|'+p.t))):0;
    const aScore=p.a?M.score(M.area.get(norm(p.a))):0;
    if(sScore>0)incBanco=tScore>0?(0.7*sScore+0.3*tScore):sScore;
    else if(tScore>0)incBanco=tScore*0.5;
    else if(aScore>0)incBanco=aScore*0.15;
  }
  if(!incBanco&&m.q&&typeof QID!=='undefined'&&QID[m.q]){
    const q=QID[m.q];
    if(q._a&&q._a!=='sem'){
      const tScore=q.cl?.[0]?M.score(M.tema.get(norm(q._a+'|'+q.cl[0]))):0;
      incBanco=tScore>0?tScore*0.5:M.score(M.area.get(norm(q._a)))*0.15;
      if(M.isCbr(q))incBanco*=1.25;
    }
  }
  if(incBanco>0)return incBanco*1000+(Number(m.incid)||0)*1e-4;
  if(M.n>0)return Math.min(5,(Number(m.incid)||0)/50)||0.25;
  return Number(m.incid)||0;
}
function fcNovosDisponiveis(bloco='',prioridade=[]){
  const mapa=fcMapaFundidos(),porId=new Map(),ids=new Set(),frentes=new Set(),qs=new Set();
  cards.forEach(c=>{if(!porId.has(c.id))porId.set(c.id,c)});
  const resolve=id=>mapa.get(id)||id;
  const marca=id=>{
    const k=resolve(id),card=porId.get(k)||porId.get(id),f=fcFrenteChave(card),q=card?fcMeta(card).q:'';
    ids.add(k);if(f)frentes.add(f);if(q)qs.add(String(q));
  };
  // reps=0 também ocorre após uma resposta errada no modo antigo: último>0 prova que já foi visto.
  Object.entries(fcs).forEach(([id,s])=>{if(s[2]>0||s[5]>0)marca(id)});
  (cfg.fcHoje?.feitos||[]).forEach(marca);
  [...(cfg.fcBlocos||[]),...(fq?[fq]:[])].forEach(b=>{
    Object.keys(b.resp||{}).forEach(marca);
    if(b.id!==bloco&&!b.fim&&(!b.hoje||b.hoje===fcHojeData()))(b.ids||[]).forEach(marca);
  });
  return [...prioridade.map(id=>porId.get(resolve(id))),...cards].filter(c=>c&&!c.x&&!fst(c.id)[6]).filter(c=>{
    const k=resolve(c.id),f=fcFrenteChave(c),q=fcMeta(c).q;
    if(k!==c.id||ids.has(k)||(f&&frentes.has(f))||(q&&qs.has(String(q))))return false;
    marca(k);return true;
  });
}
function fcHojeNovos(bloco='',prioridade=[]){
  const novos=fcNovosDisponiveis(bloco,prioridade)
    .map(c=>({c,img:fcTemImagem(c)?1:0,s:fcHojeIncidencia(c)}));   // pontua uma vez por card (não dentro do sort)
  novos.sort((a,b)=>(b.img-a.img)||(b.s-a.s)||String(a.c.id).localeCompare(String(b.c.id)));
  return novos.map(x=>x.c);
}
function fcHojeAleatorio(semente){
  let s=2166136261;
  for(const c of String(semente))s=Math.imul(s^c.charCodeAt(0),16777619)>>>0;
  return ()=>{s=(s+0x6D2B79F5)>>>0;let t=Math.imul(s^(s>>>15),s|1);t^=t+Math.imul(t^(t>>>7),t|61);return ((t^(t>>>14))>>>0)/4294967296};
}
function fcHojeOrdem(ids,semente){
  const rnd=fcHojeAleatorio(semente+':ordem'),grupos=new Map();
  const lista=[...ids];
  for(let i=lista.length-1;i>0;i--){const j=Math.floor(rnd()*(i+1));[lista[i],lista[j]]=[lista[j],lista[i]]}
  lista.forEach(id=>{const k=fcHojeTema(cardBy(id));if(!grupos.has(k))grupos.set(k,[]);grupos.get(k).push(id)});
  const out=[];let anterior=null;
  while(out.length<lista.length){
    let op=[...grupos].filter(([k,g])=>g.length&&k!==anterior);
    if(!op.length)op=[...grupos].filter(([,g])=>g.length);
    // Maior fila primeiro evita adjacências inclusive quando um tema ocupa metade do bloco.
    const max=Math.max(...op.map(([,g])=>g.length));op=op.filter(([,g])=>g.length===max);
    const [k,g]=op[Math.floor(rnd()*op.length)];out.push(g.pop());anterior=k;
  }
  return out;
}
function fcErroPorTema(){
  const agg=new Map(),erros=new Map(),feitos=new Set();
  Object.entries(fcs||{}).forEach(([id,s])=>{
    if(Array.isArray(s)&&(s[2]>0||s[5]>0)){feitos.add(id);if(s[4]>0||s[2]===0)erros.set(id,(erros.get(id)||0)+Math.max(1,s[4]||1))}
  });
  [...(cfg.fcBlocos||[]),...(fq?[fq]:[])].forEach(b=>Object.entries(b?.resp||{}).forEach(([id,r])=>{
    feitos.add(id);if(r&&!r.ok)erros.set(id,(erros.get(id)||0)+1);
  }));
  feitos.forEach(id=>{
    const c=cardBy(id);if(!c)return;
    const k=fcHojeTema(c),cur=agg.get(k)||{f:0,e:0};
    cur.f++;if(erros.get(id))cur.e++;
    agg.set(k,cur);
  });
  const out=new Map();
  agg.forEach((v,k)=>out.set(k,(v.e+0.35*3)/(v.f+3)));
  return out;
}
function fcDiscursivaBonus(chave){
  const nk=norm(chave||'');
  if(!nk)return 1;
  const alvos=['dig|figado','dig|pancreas','dig|trato gastrointestinal','dig|vias biliares','uro|rim e vias urinarias','uro|prostata','mama|bi-rads','mama|calcificacoes','cp|tireoide','go|ginecologia','tor|pulmao','neuro|doencas vasculares','neuro|tumores','msk|joelho','msk|ombro','msk|tumores osseos','msk|artropatias'];
  return alvos.some(p=>nk.startsWith(p))?1.35:1;
}
function fcHojePrioridade(c,errMapa){
  const base=Math.max(0.01,fcHojeIncidencia(c));
  const m=fcMeta(c),k=fcHojeTema(c);
  const err=(errMapa&&errMapa.get(k))??0.35;
  const bonus=fcDiscursivaBonus(m.chave);
  const avPen=(typeof fcAv!=='undefined'&&fcAv[c.id]?.voto===-1)?0.05:1;
  const compBonus=(fcTemImagem(c)&&/Diferenciais cobrados|Imagem comparativa/i.test(String(c.v||'')))?1.15:1;
  return base*(0.5+1.5*err)*bonus*avPen*compBonus;
}
const FC_REV_EXCL_DEF=['fis','fetal','cont','dens','ped'];
const FC_REV_EXCL_OPTS=[['fis','Sem Física'],['fetal','Sem Fetal'],['cont','Sem Contraste'],['dens','Sem Densito'],['ped','Sem Pediatria']];
function fcRevExclSet(){
  const arr=Array.isArray(cfg.fcRevExcl)?cfg.fcRevExcl:FC_REV_EXCL_DEF;
  return new Set(arr.map(x=>norm(x)));
}
function fcCardExcluidoRev(c,excl=fcRevExclSet()){
  if(!c||!excl.size)return false;
  const m=fcMeta(c),p=fcChaveParts(m.chave),a=norm(p?.a||'');
  if(a&&excl.has(a))return true;
  const txt=norm([m.chave,m.tema,c.tg,fcTxt(c.f)].join(' '));
  if(excl.has('fetal')&&/\b(obstet|fetal|fetais|feto|gesta|primeiro trimestre|1o tri|1º tri|morfologic|placenta)/.test(txt))return true;
  if(excl.has('cont')&&/\b(contraste|gadolin|nefrotoxicidade|anafilactoide|avr\b)/.test(txt))return true;
  if(excl.has('fis')&&/\b(fisica|protecao radiologica)/.test(txt))return true;
  if(excl.has('dens')&&/\bdensitometr/.test(txt))return true;
  if(excl.has('ped')&&/\b(pediatr|neonat|transfontanelar)/.test(txt))return true;
  return false;
}
function fcCardErrouRecente(id){
  const mapa=fcMapaFundidos(),rid=mapa.get(id)||id;
  let ultT=-1,ultOk=null;
  [...(cfg.fcBlocos||[]),...(fq?[fq]:[])].forEach(b=>{
    [b?.resp?.[id],b?.resp?.[rid]].forEach(r=>{
      if(r&&typeof r==='object'&&(r.t||0)>=ultT){ultT=r.t||0;ultOk=r.ok}
    });
  });
  const s=fcs[rid]||fcs[id];
  if(s&&(s[5]||0)>ultT)return s[2]===0;
  if(ultOk!==null)return ultOk===false;
  return !!(s&&(s[4]>0||(s[2]===0&&s[5]>0)));
}
function fcErradosFila(tam=FC_BLOCO_TAM){
  const excl=fcRevExclSet(),soImg=cfg.fcRevSoImg!==false,mapa=fcMapaFundidos();
  const list=fcAtivos().filter(c=>fcFiltroOk(c)&&(!soImg||fcTemImagem(c))&&!fcCardExcluidoRev(c,excl)&&fcCardErrouRecente(c.id));
  const scored=list.map(c=>({c,img:fcTemImagem(c)?1:0,s:fcHojeIncidencia(c)}));
  scored.sort((a,b)=>(b.img-a.img)||(b.s-a.s)||String(a.c.id).localeCompare(String(b.c.id)));
  const ids=[],vistos=new Set(),frentes=new Set();
  for(const x of scored){
    const rid=mapa.get(x.c.id)||x.c.id,f=fcFrenteChave(x.c);
    if(rid!==x.c.id||vistos.has(rid)||(f&&frentes.has(f)))continue;
    vistos.add(rid);if(f)frentes.add(f);
    ids.push(rid);
    if(ids.length>=tam)break;
  }
  return fcHojeOrdem(ids,'rev:'+fcHojeData()+':'+ids.length);
}
function fcRevToggleExcl(k){
  const s=fcRevExclSet(),nk=norm(k);
  if(s.has(nk))s.delete(nk);else s.add(nk);
  cfg.fcRevExcl=[...s];persist('_est');render();
}
function fcRevToggleImg(){
  cfg.fcRevSoImg=cfg.fcRevSoImg===false;persist('_est');render();
}
function fcRevisaoErrosStart(){
  const ids=fcErradosFila(FC_BLOCO_TAM);
  if(!ids.length){toast('Nenhum cartão errado nos filtros atuais.');return}
  const now=Date.now(),b={id:'rev:'+now.toString(36),rs:'',titulo:`Revisão de erros (${ids.length})`,ids,i:0,resp:{},fim:false,t0:now,u:now};
  fcBlocoSalvaNovo(b);fcBlocoCarrega(b);go('fcstudy');
}
function fcHojeBlocosDia(h=fcHojeData()){
  return (cfg.fcBlocos||[]).filter(b=>b&&b.hoje===h);
}
function fcHojeFila(tam=FC_BLOCO_TAM,extra=false){
  const feitos=fcHojeEstado().feitos,faltamMeta=Math.max(0,FC_HOJE_META-feitos.length);
  const alvo=extra?tam:Math.min(tam,faltamMeta);
  if(!alvo)return [];
  const h=fcHojeData(),nConc=fcHojeBlocosDia(h).filter(b=>b.fim).length;
  const rnd=fcHojeAleatorio(h+':b'+(nConc+1)+':selecao'),grupos=new Map(),contaBloco=new Map(),contaDia=new Map();
  const tetoBloco=Math.max(3,Math.ceil(alvo*.2)),tetoDia=Math.max(tetoBloco,Math.ceil(FC_HOJE_META*.2));
  const errMapa=fcErroPorTema();
  feitos.forEach(id=>{const c=cardBy(id);if(c){const k=fcHojeTema(c);contaDia.set(k,(contaDia.get(k)||0)+1)}});
  fcHojeNovos().forEach(c=>{
    const k=fcHojeTema(c);if(!grupos.has(k))grupos.set(k,{k,com:[],sem:[]});
    const g=grupos.get(k),prio=fcHojePrioridade(c,errMapa);
    g[fcTemImagem(c)?'com':'sem'].push({id:c.id,prio});
  });
  const ordItem=(a,b)=>(b.prio-a.prio)||String(a.id).localeCompare(String(b.id));
  const gs=[...grupos.values()].sort((a,b)=>a.k.localeCompare(b.k));
  gs.forEach(g=>{g.com.sort(ordItem);g.sem.sort(ordItem)});
  const pesoTipo=(g,tipo)=>{const arr=g[tipo].slice(0,3);return arr.length?arr.reduce((s,x)=>s+x.prio,0)/arr.length:0};
  const ids=[];
  while(ids.length<alvo){
    const disponiveis=gs.filter(g=>g.com.length||g.sem.length);if(!disponiveis.length)break;
    let op=disponiveis.filter(g=>(contaBloco.get(g.k)||0)<tetoBloco&&(extra||(contaDia.get(g.k)||0)<tetoDia));
    if(!op.length)op=disponiveis.filter(g=>(contaBloco.get(g.k)||0)<tetoBloco);
    if(!op.length)op=disponiveis; // Só ultrapassa o teto depois de esgotar os demais temas.
    const imagem=op.some(g=>g.com.length),tipo=imagem?'com':'sem';op=op.filter(g=>g[tipo].length);
    const pesos=op.map(g=>pesoTipo(g,tipo)),total=pesos.reduce((s,w)=>s+w,0);
    let alvoPeso=rnd()*(total||op.length),g=op[op.length-1];
    for(let i=0;i<op.length;i++){alvoPeso-=total?pesos[i]:1;if(alvoPeso<0){g=op[i];break}}
    const arr=g[tipo],totItem=arr.reduce((s,x)=>s+x.prio,0);
    let alvoItem=rnd()*(totItem||arr.length),j=arr.length-1;
    for(let i=0;i<arr.length;i++){alvoItem-=totItem?arr[i].prio:1;if(alvoItem<0){j=i;break}}
    ids.push(arr.splice(j,1)[0].id);
    contaBloco.set(g.k,(contaBloco.get(g.k)||0)+1);
    contaDia.set(g.k,(contaDia.get(g.k)||0)+1);
  }
  return fcHojeOrdem(ids,h+':b'+(nConc+1));
}
function fcHojeAtualiza(b){
  const h=fcHojeData();
  if(!b||b.hoje!==h)return false;
  const novos=fcHojeNovos(b.id,b.ids).map(c=>c.id);
  const novosSet=new Set(novos);
  const resp=b.resp||{};
  // O conjunto e a ordem são um retrato da abertura: retomar nunca seleciona ou acrescenta cards.
  const proxIds=fcIdsAtivos((b.ids||[]).filter(id=>resp[id]||b.re?.[id]||novosSet.has(id)),resp);
  const mudou=proxIds.length!==(b.ids||[]).length||proxIds.some((id,idx)=>id!==b.ids[idx]);
  if(mudou){
    const curId=b.ids?.[b.i];
    b.ids=proxIds;
    const k=curId?b.ids.indexOf(curId):-1;
    if(k>=0)b.i=k;
    else{
      const nx=b.ids.findIndex(id=>!resp[id]);
      b.i=nx>=0?nx:Math.max(0,b.ids.length-1);
    }
    if(b===fq)fq.shown=!!(b.ids.length&&resp[b.ids[b.i]]);
  }
  return mudou;
}
function fcLotesQuestoes(){
  const ativos=new Set(fcAtivos().map(c=>c.id));
  const mapa=fcMapaFundidos(),res=id=>mapa.get(id)||id;
  const map=new Map();
  fcQCards().forEach(k=>{
    if(!k||!k.lote||!k.id)return;
    const rid=res(k.id);if(!ativos.has(rid))return;
    let g=map.get(k.lote);if(!g){g={nome:k.lote,ids:[],seen:new Set()};map.set(k.lote,g)}
    if(!g.seen.has(rid)){g.seen.add(rid);g.ids.push(rid)}
  });
  return [...map.values()].map(({nome,ids})=>({nome,ids}));
}
function fcLoteFeitosSet(){   // 1.75: feito = respondido (SRS com reps/último ou resposta salva em qualquer bloco, Hoje inclusive, em qualquer aparelho)
  const m=fcMapaFundidos(),r=id=>m.get(id)||id,s=new Set();
  Object.entries(fcs).forEach(([id,x])=>{if(x&&(x[2]>0||x[5]>0))s.add(r(id))});
  [...(cfg.fcBlocos||[]),...(fq?[fq]:[])].forEach(b=>Object.keys(b.resp||{}).forEach(id=>s.add(r(id))));
  (cfg.fcHoje?.feitos||[]).forEach(id=>s.add(r(id)));return s;
}
function fcLoteStart(nome){
  const l=fcLotesQuestoes().find(x=>x.nome===nome);
  if(!l||!l.ids.length){toast('Nenhum cartão ativo neste lote.');return}
  const rsId='lote:'+nome,feitos=fcLoteFeitosSet();
  const bEx=(cfg.fcBlocos||[]).find(x=>x.rs===rsId&&!x.fim);
  if(l.ids.every(id=>feitos.has(id))){
    if(bEx){bEx.fim=true;bEx.u=Date.now();persist('_est')}
    toast('Lote já concluído.');render();return;
  }
  if(bEx&&fcBlocoCarrega(bEx)){persist('_est');go('fcstudy');return}
  const ids=l.ids.filter(id=>!feitos.has(id));   // máximo de novos: o que já foi feito não volta
  if(!ids.length){toast('Lote já concluído.');render();return}
  const now=Date.now(),b={id:'b'+now.toString(36),hoje:'',rs:rsId,titulo:nome,ids,i:0,resp:{},fim:false,t0:now,u:now};
  fcBlocoSalvaNovo(b);fcBlocoCarrega(b);go('fcstudy');
}
function fcLotesHtml(){
  const lotes=fcLotesQuestoes();if(!lotes.length)return '';
  const feitos=fcLoteFeitosSet(),bl=cfg.fcBlocos||[],ab=[],fe=[];
  lotes.forEach(l=>{
    const rsId='lote:'+l.nome,bEx=bl.find(x=>x.rs===rsId&&!x.fim),tot=l.ids.length,nmEsc=esc(l.nome).replace(/'/g,"\\'");
    const nv=l.ids.filter(id=>!feitos.has(id)).length;
    if(bEx&&nv>0){const ids=fcIdsAtivos(bEx.ids,bEx.resp),f=ids.filter(id=>bEx.resp?.[id]).length;if(ids.length&&f<ids.length){ab.push({l,nmEsc,f,n:ids.length,cont:true});return}}
    if(nv)ab.push({l,nmEsc,f:0,n:nv,tot,cont:false});
    else{const rs=bl.filter(x=>x.rs===rsId),r=rs.flatMap(x=>Object.values(x.resp||{})),ok=r.filter(x=>x?.ok).length,u=Math.max(0,...rs.map(x=>x.u||0));fe.push({l,tot,ok,n:r.length,u})}
  });
  const box=x=>`<div class="fc-hoje-box"><div class="row" style="justify-content:space-between;align-items:center"><div><b>${esc(x.l.nome)}</b> <span class="pill">${x.f}/${x.n}</span><div class="mut" style="font-size:.82rem;margin-top:2px">${x.cont?'Questões prioritárias com imagem · progresso salvo':`${x.n} novos${x.tot>x.n?` (de ${x.tot}; ${x.tot-x.n} já feitos)`:''}`}</div></div><button type="button" class="b s" onclick="fcLoteStart('${x.nmEsc}')">${x.cont&&x.f?`Continuar (${x.f}/${x.n})`:`Estudar bloco (${x.n})`}</button></div>${barra(pct(x.f,x.n),'')}</div>`;
  const fim=fe.length?`<details class="fc-grp-det" style="margin-top:8px"><summary class="mut" style="font-size:.84rem;cursor:pointer">Lotes concluídos (${fe.length})</summary>${fe.map(x=>`<div class="mut" style="font-size:.84rem;margin:4px 0">✓ <b>${esc(x.l.nome)}</b> · ${x.tot} cards${x.n?` · ${pct(x.ok,x.n)}% de acerto`:''}${x.u?` · ${new Date(x.u).toLocaleDateString('pt-BR')}`:''}</div>`).join('')}</details>`:'';
  return ab.map(box).join('')+fim;
}
function fcHojeStart(extra=false){
  const h=fcHojeData();
  const bEx=(cfg.fcBlocos||[]).find(x=>x.hoje===h&&!x.fim);
  if(bEx){
    fcHojeAtualiza(bEx);
    if(bEx.ids.length&&fcBlocoCarrega(bEx)){persist('_est');go('fcstudy');return}
  }
  const ids=fcHojeFila(FC_BLOCO_TAM,extra);
  if(!ids.length){
    const n=fcHojeEstado().feitos.length;
    toast(n>=FC_HOJE_META&&!extra?'Meta de 100 cards de hoje concluída! Use "+ Novo bloco de 25" para continuar.':'Nenhum cartão inédito disponível.');
    return;
  }
  const nBloco=fcHojeBlocosDia(h).length+1;
  const titulo=nBloco<=4?`Hoje · Bloco ${nBloco}/4`:`Hoje · Bloco ${nBloco} (extra)`;
  const now=Date.now(),b={id:'hoje:'+h+':'+nBloco,hoje:h,rs:'',titulo,ids,i:0,resp:{},fim:false,t0:now,u:now};
  fcBlocoSalvaNovo(b);fcBlocoCarrega(b);go('fcstudy');
}

function fcNext(s,g,inRe){
  let [ease,ivl,reps,due,lapses]=s,again=false,ni=0;const t=Date.now(),np=!!cfg.fcNovosPrimeiro;
  if(inRe&&!np&&!(reps===0&&g>=3)){ // reaprendendo na sessão (modo antigo): só sai da fila ao acertar; card novo (reps=0) que acerta Bom/Fácil gradua pelo caminho normal abaixo
    if(g===1)again=true;
    return {st:[ease,ivl,reps,due,lapses,t,s[6]],again,lb:g===1?'<1 min':fcFmt(Math.max(ivl,1))};
  }
  if(reps===0){
    if(g<=2){if(np){reps=1;ni=1}else again=true}else{reps=1;ni=g===3?1:4;if(g===4)ease+=.15}
  }else if(g===1){lapses++;ease=Math.max(1.3,ease-.2);ni=1;if(!np)again=true}
  else if(g===2){ease=Math.max(1.3,ease-.15);ni=Math.max(ivl+1,Math.round(ivl*1.2));reps++}
  else if(g===3){ni=Math.max(ivl+1,Math.round(ivl*ease));reps++}
  else{ni=Math.max(ivl+1,Math.round(ivl*ease*1.3));ease+=.15;reps++}
  const lb=reps===0||(again&&s[2]===0)?(g===1?'<1 min':'<10 min'):again?'<1 min':fcFmt(ni);
  const nreps=again&&s[2]>0?s[2]:reps;
  return {st:[ease,again?(s[2]>0?1:0):ni,nreps,again?(s[2]>0?t+DAY:0):t+ni*DAY,lapses,t,s[6]],again,lb};
}
const FC_NOTAS={1:'Errei',2:'Difícil',3:'Bom',4:'Fácil'};
let fq=null,fcBusca='',fcDelId=null,fcTags=new Set(),fcNew={f:'',v:''},fcEdit=null,fcAvEdit=null;
function fcImgRef(u){
  u=String(u||'').trim();if(!u)return '';
  if(/^(u:|data:|https?:)/.test(u))return u;
  if(u.startsWith('gh:'))u=u.slice(3);
  u=u.replace(/^\.?\/?(?:imagens|img)\//,'');
  try{if(/%[0-9a-fA-F]{2}/.test(u))u=decodeURIComponent(u)}catch(e){}
  return u?'gh:'+u:'';
}
// 1.91: título de seção livre = item que é só "<b>Título:</b>" (sem texto depois)
const FC_SEC_TIT=/^\s*<b>\s*([^<]{2,60}?)\s*:?\s*<\/b>\s*:?\s*()$/;
// 1.91: de onde veio cada imagem (pelo nome do arquivo), para saber o que arrumar e onde
function fcFonteImg(ref){
  const r=String(ref||''),f=r.replace(/^gh:/,'').split('/').pop();
  if(/^(u:|data:)/.test(r))return 'adicionada por você';
  if(/^https?:/.test(r))return 'link externo';
  const fonte=/^pr_/.test(f)?'questão do banco (PersonalRad)':/^[0-9a-f]{8}-[0-9a-f]{4}-/i.test(f)?'questão do banco (cópia do Notion)':/^statdx/i.test(f)?'StatDx':/^(rp_|radiopaedia)/i.test(f)?'Radiopaedia':/^po-/.test(f)?'Pathology Outlines':/^nota-aula-|^pf-/.test(f)?'aula (slides/PDF)':/^nota-/.test(f)?'Notas do app':/\.svg$/i.test(f)||/^esquema/i.test(f)?'esquema desenhado pela IA':'outra fonte';
  return fonte;   // 1.91.1: sem o nome do arquivo (fica no title)
}
function fcPrecarregaImgs(arr){
  if(typeof Image==='undefined'||!arr?.length)return;
  arr.map(fcImgRef).filter(Boolean).forEach(ref=>{const s=imgSrc(ref);if(s){const im=new Image();im.src=s}});
}
function fcImgsHtml(arr){
  const list=(arr||[]).map(fcImgRef).filter(u=>u&&imgSrc(u));if(!list.length)return '';
  return `<div class="fc-imgs">${list.map(ref=>`<span class="fc-img-w carregando"><img class="fc-img" src="${esc(imgSrc(ref))}" data-u="${esc(ref)}" onclick="zoom('${esc(ref.replace(/'/g,"\\'"))}')" loading="eager" fetchpriority="high" decoding="async" alt="Imagem do flashcard" onload="this.parentNode?.classList.remove('carregando')" onerror="if(!this.dataset.bcbrTentou||!/(?:^|\\/)img\\//.test(this.getAttribute('src')||''))(this.parentNode||this).hidden=true"></span>`).join('')}</div><div class="fc-fonte">${[...new Set(list.map(fcFonteImg))].map(x=>`<span>Fonte: ${esc(x)}</span>`).join('')}</div>`;
}
function fcAvSalvaReg(c,voto,motivo=''){
  const now=Math.max(Date.now(),(fcAv[c.id]?.u||0)+1),reg={id:c.id,tema:c.tg||'',frente:fcTxt(c.f),verso:fcTxt(c.v||''),voto,motivo:String(motivo||'').trim(),data:new Date(now).toISOString(),u:now};
  fcAv[c.id]=reg;persist('av:0');
}
function fcAvVota(v){
  if(!fq||fq.fim)return;const c=cardBy(fq.ids[fq.i]);if(!c)return;
  const cur=fcAv[c.id];
  if(v===1){fcAvEdit=null;fcAvSalvaReg(c,cur?.voto===1?0:1,'');render();return}
  if(cur?.voto===-1&&(!fcAvEdit||fcAvEdit.id!==c.id)){fcAvEdit=null;fcAvSalvaReg(c,0,'');render();return}
  fcAvEdit={id:c.id,txt:cur?.motivo||''};render();const el=$('#fc_av_txt');el&&el.focus();
}
function fcAvEditar(){
  if(!fq||fq.fim)return;const c=cardBy(fq.ids[fq.i]);if(!c)return;
  fcAvEdit={id:c.id,txt:fcAv[c.id]?.motivo||''};render();const el=$('#fc_av_txt');el&&el.focus();
}
function fcAvSalva(){
  if(!fcAvEdit)return;const c=cardBy(fcAvEdit.id);if(!c){fcAvEdit=null;render();return}
  const el=$('#fc_av_txt');const txt=el?el.value:fcAvEdit.txt;
  fcAvSalvaReg(c,-1,txt);fcAvEdit=null;render();toast('Avaliação salva');
}
function fcAvCancela(){fcAvEdit=null;render()}
const cTags=c=>{const t=String(c.tg||'').trim();return (/[;,]/.test(t)?t.split(/[;,]/):t.split(/\s+/)).map(x=>x.trim()).filter(Boolean)};
const cTagOk=c=>!fcTags.size||cTags(c).some(t=>fcTags.has(norm(t)));
function fcTog(k){fcTags.has(k)?fcTags.delete(k):fcTags.add(k);render()}
const fcIdsAtivos=(ids,resp={})=>{
  const mapa=fcMapaFundidos(),vistos=new Set(),preferidas=new Map(),porId=new Map();
  cards.forEach(c=>{if(!porId.has(c.id))porId.set(c.id,c)});
  const lista=(ids||[]).map(id=>mapa.get(id)||id).filter(id=>{const c=porId.get(id);return c&&!c.x&&!fst(id)[6]});
  lista.forEach(id=>{
    const f=fcFrenteChave(porId.get(id)),anterior=preferidas.get(f);
    if(f&&(!anterior||(!resp[anterior]&&resp[id])))preferidas.set(f,id);
  });
  return lista.filter(id=>{
    const f=fcFrenteChave(porId.get(id));
    if(vistos.has(id)||(f&&preferidas.get(f)!==id))return false;
    vistos.add(id);return true;
  });
};
// União de blocos entre aparelhos: preserva respostas de ambos por carimbo mais recente; reinício (t0 mais novo) vence o bloco antigo.
// Descarte deixa tombstone {id:u}; o bloco só some se não teve atividade (u ou resposta) depois do descarte — atividade posterior em outro aparelho o mantém (mais seguro: não perde resposta).
const fcBlocoUlt=b=>Math.max(b.u||0,...Object.values(b.resp||{}).map(r=>r&&r.t||0));
function fcMortosUne(a,b){const m={...(a||{})};Object.entries(b||{}).forEach(([k,u])=>{if(!(m[k]>=u))m[k]=u});return Object.fromEntries(Object.entries(m).sort((x,y)=>y[1]-x[1]).slice(0,100))}
function fcBlocosPreserva(local,remota,mortos){
  const L=Array.isArray(local)?local:[],R=Array.isArray(remota)?remota:[],m=new Map();
  const une=(a,b)=>{
    if(!a)return b;if(!b)return a;
    const diario=a.hoje&&a.hoje===b.hoje;
    if(!diario&&(b.t0||0)>(a.t0||0))return b;
    if(!diario&&(a.t0||0)>(b.t0||0))return a;
    const resp={...(a.resp||{})};
    Object.entries(b.resp||{}).forEach(([k,v])=>{if(!resp[k]||(v.t||0)>(resp[k].t||0))resp[k]=v});
    const bMais=(b.u||0)>(a.u||0);
    return {...(bMais?b:a),ids:[...new Set([...(bMais?b.ids:a.ids)||[],...(bMais?a.ids:b.ids)||[]])],resp,i:bMais?b.i:a.i,fim:diario?!!(a.fim||b.fim):(bMais?!!b.fim:!!a.fim),t0:bMais?b.t0:a.t0,u:Math.max(a.u||0,b.u||0)};
  };
  R.forEach(b=>{if(b&&b.id&&Array.isArray(b.ids))m.set(b.id,b)});
  L.forEach(b=>{if(b&&b.id&&Array.isArray(b.ids))m.set(b.id,une(m.get(b.id),b))});
  return [...m.values()].filter(b=>!(mortos&&mortos[b.id]>=fcBlocoUlt(b)));
}
function fcBlocosAbertos(){
  const h=fcHojeData();
  return (cfg.fcBlocos||[]).filter(b=>!b.fim&&(!b.hoje||b.hoje===h)).map(b=>{
    if(b.hoje===h)fcHojeAtualiza(b);
    const ids=fcIdsAtivos(b.ids,b.resp),feitas=ids.filter(id=>b.resp?.[id]).length;
    return ids.length?{...b,ids,feitas,n:ids.length}:null;
  }).filter(Boolean).sort((a,b)=>(b.u||0)-(a.u||0));
}
function fcBlocoSalvaNovo(b){
  b.ids=fcIdsAtivos(b.ids,b.resp);
  const h=fcHojeData();
  const list=(cfg.fcBlocos||[]).filter(x=>x.id!==b.id&&!(b.rs&&x.rs===b.rs)&&(!x.hoje||x.hoje===h)&&(x.rs||x.hoje||!x.fim));
  const semRs=list.filter(x=>!x.rs&&!x.hoje).sort((a,b)=>(b.u||0)-(a.u||0)).slice(0,8);
  cfg.fcBlocos=[...list.filter(x=>x.rs||x.hoje),...semRs,b];cfg.fcAtivo=b.id;persist('_est');
}
function fcBlocoSync(){
  if(!fq)return;fq.u=Date.now();
  const b={id:fq.id,rs:fq.rs||'',titulo:fq.titulo||'',ids:[...fq.ids],i:fq.i,resp:JSON.parse(JSON.stringify(fq.resp||{})),fim:!!fq.fim,t0:fq.t0||fq.u,u:fq.u};
  if(fq.hoje)b.hoje=fq.hoje;
  if(fq.re&&Object.keys(fq.re).length)b.re={...fq.re};
  cfg.fcBlocos=cfg.fcBlocos||[];const k=cfg.fcBlocos.findIndex(x=>x.id===b.id);
  if(k<0)cfg.fcBlocos.push(b);else cfg.fcBlocos[k]=b;
  cfg.fcAtivo=b.id;
}
function fcBlocoSalva(wk){fcBlocoSync();persist(wk||'_est')}
function fcBlocoCarrega(b){
  if(b.hoje===fcHojeData())fcHojeAtualiza(b);
  const ids=fcIdsAtivos(b.ids,b.resp);if(!ids.length)return false;
  const atual=fcMapaFundidos().get(b.ids?.[b.i])||b.ids?.[b.i],k=ids.indexOf(atual);
  const i=k>=0?k:Math.max(0,Math.min(+b.i||0,ids.length-1)),resp=JSON.parse(JSON.stringify(b.resp||{}));
  fq={id:b.id,rs:b.rs||'',hoje:b.hoje||'',titulo:b.titulo||'',ids,i,resp,re:b.re?{...b.re}:{},shown:!!resp[ids[i]],fim:!!b.fim,t0:b.t0||Date.now(),u:b.u||Date.now(),hist:[]};
  fcAvEdit=null;cfg.fcAtivo=b.id;return true;
}
function fcAbre(){
  const h=fcHojeData();
  if(fq&&!fq.fim&&(!fq.hoje||fq.hoje===h)){
    if(fq.hoje===h)fcHojeAtualiza(fq);
    fq.ids=fcIdsAtivos(fq.ids,fq.resp);
    if(fq.ids.length){fq.i=Math.min(fq.i,fq.ids.length-1);tela='fcstudy';sub=null;render();scrollTo(0,0);return true}
    fq=null;
  }
  const ab=fcBlocosAbertos();if(!ab.length)return false;
  const b=ab.find(x=>x.id===cfg.fcAtivo)||ab[0];
  if(!fcBlocoCarrega(b))return false;
  persist('_est');tela='fcstudy';sub=null;render();scrollTo(0,0);return true;
}
function fcRetoma(id){
  const b=(cfg.fcBlocos||[]).find(x=>x.id===id);if(!b||!fcBlocoCarrega(b)){toast('Bloco não encontrado');return}
  persist('_est');go('fcstudy');
}
function fcDescarta(id){
  const b=(cfg.fcBlocos||[]).find(x=>x.id===id);
  cfg.fcMortos=fcMortosUne(cfg.fcMortos,{[id]:Math.max(Date.now(),b?fcBlocoUlt(b):0)});
  cfg.fcBlocos=(cfg.fcBlocos||[]).filter(x=>x.id!==id);
  if(cfg.fcAtivo===id)cfg.fcAtivo=null;
  if(fq&&fq.id===id)fq=null;
  persist('_est');render();toast('Bloco descartado');
}
// Mesmo conjunto que vFc lista (inclui suspensos). Com cartões ainda carregando (vazio ou db sem 1º snapshot) não poda: nunca esvazia a seleção por carga incompleta.
function fcTagsPoda(){
  if(!fcTags.size||!cards.length||(DB&&typeof primeiro!=='undefined'&&primeiro))return;
  const ex=new Set();cards.filter(c=>!c.x).forEach(c=>cTags(c).forEach(t=>ex.add(norm(t))));
  for(const k of [...fcTags])if(!ex.has(k))fcTags.delete(k);
}
function fcStart(){
  fcTagsPoda();
  const now=Date.now(),c=fcContagem(),A=fcAtivos().filter(fcFiltroOk);
  const rev=A.filter(x=>{const s=fcs[x.id];return s&&s[2]>0&&s[3]<=now}).sort((a,b)=>fcs[a.id][3]-fcs[b.id][3]).slice(0,cfg.fcMax).map(x=>x.id);
  const novAll=fcNovosDisponiveis().filter(fcFiltroOk).map(x=>x.id);
  const ids=cfg.fcNovosPrimeiro?novAll:[...rev,...novAll.slice(0,Math.max(0,cfg.fcNovos-c.nh))];
  if(!ids.length){toast(cfg.fcNovosPrimeiro?'Todos os cartões inéditos deste filtro já foram feitos!':'Nada para estudar agora.');return}
  const tgNomes=fcTags.size?[...new Set(A.flatMap(cTags).filter(t=>fcTags.has(norm(t))))].slice(0,3).join(', '):'';
  const nomeTema=k=>k==='__sem__'?'Sem tema':fcChaveLabel(fcChaveParts(k)),tmNome=fcTemas.size?[...fcTemas].slice(0,3).map(nomeTema).join(', ')+(fcTemas.size>3?'…':''):fcTema?nomeTema(fcTema):'';
  const imgNome=fcImg==='com'?'Com imagem':fcImg==='sem'?'Sem imagem':'';
  const tit=[tgNomes,tmNome,imgNome].filter(Boolean).join(' · ')||'Cartões de hoje';
  const b={id:'fc_'+Date.now().toString(36)+Math.random().toString(36).slice(2,5),rs:'',titulo:tit,ids,i:0,resp:{},fim:false,t0:now,u:now};
  fcBlocoSalvaNovo(b);fcBlocoCarrega(b);go('fcstudy');
}
function fcResumoCards(rsId,modo='hoje'){
  const r=(window.RESUMOS_IDX||[]).find(x=>x.pagina===rsId);if(!r)return [];
  const tag=norm('Resumo: '+r.titulo),A=fcAtivos().filter(c=>cTags(c).some(t=>norm(t)===tag));
  if(modo==='tudo')return fcIdsAtivos(A.map(c=>c.id));
  if(modo==='errados'){const b=(fq&&fq.rs===rsId?fq:null)||(cfg.fcBlocos||[]).find(x=>x.rs===rsId);return fcIdsAtivos((b?.ids||[]).filter(id=>b.resp?.[id]&&!b.resp[id].ok))}
  const novos=new Set(fcNovosDisponiveis('rs:'+rsId).map(c=>c.id));
  const now=Date.now(),nov=A.filter(c=>novos.has(c.id)).map(c=>c.id);
  const rev=A.filter(c=>{const s=fcs[c.id];return s&&s[2]>0&&s[3]<=now}).sort((a,b)=>fcs[a.id][3]-fcs[b.id][3]).map(c=>c.id);
  return cfg.fcNovosPrimeiro?nov:[...rev,...nov];
}
function fcResumoStart(rsId,modo='hoje'){
  const r=(window.RESUMOS_IDX||[]).find(x=>x.pagina===rsId);if(!r)return false;
  const ids=fcResumoCards(rsId,modo);
  if(!ids.length){go('fc','lista');toast(modo==='errados'?'Nenhum erro neste resumo.':'Tudo em dia neste resumo.');return true}
  const now=Date.now(),b={id:'rs:'+rsId,rs:rsId,titulo:'Resumo: '+r.titulo,ids,i:0,resp:{},fim:false,t0:now,u:now};
  fcBlocoSalvaNovo(b);fcBlocoCarrega(b);go('fcstudy');return true;
}
function fcAbreResumo(rsId){
  const r=(window.RESUMOS_IDX||[]).find(x=>x.pagina===rsId);if(!r)return false;
  fcTags=new Set([norm('Resumo: '+r.titulo)]);
  const b=(cfg.fcBlocos||[]).find(x=>x.rs===rsId);
  if(b&&fcBlocoCarrega(b)){persist('_est');go('fcstudy');return true}
  return fcResumoStart(rsId,'hoje');
}
function fcProxIdx(de=0){
  if(!fq||!fq.ids.length)return -1;const n=fq.ids.length;
  for(let j=0;j<n;j++){const k=(de+j)%n;if(!fq.resp[fq.ids[k]])return k}
  return -1;
}
function fcIr(k){
  if(!fq||k<0||k>=fq.ids.length)return;
  fq.i=k;fq.shown=!!fq.resp[fq.ids[k]];fcAvEdit=null;fcBlocoSalva();render();scrollTo(0,0);
}
// Ao responder de novo um card já respondido no bloco, recalcula SRS a partir do estado pré-bloco (resp.p)
// quando disponível (ou mantém SRS intacto se ausente), evitando duplicar revisões/lapsos.
function fcGrade(g){
  if(!fq||fq.fim||!fq.ids.length||!fq.shown)return;
  const id=fq.ids[fq.i],prevR=fq.resp[id]?{...fq.resp[id]}:null,now=Date.now(),inRe=!!fq.re?.[id];
  fq.hist.push({id,i:fq.i,prevSrs:fcs[id]?[...fcs[id]]:null,prevResp:prevR,prevFim:!!fq.fim,prevIds:[...fq.ids],prevRe:{...(fq.re||{})}});
  if(!prevR){
    const pre=fcs[id]?[...fcs[id]]:null,r=fcNext(pre||FC0(),g,inRe);
    fcs[id]=r.st;
    if(!cfg.fcNovosPrimeiro&&r.again){
      fq.re=fq.re||{};fq.re[id]=1;
      fq.ids.splice(fq.i,1);fq.ids.splice(Math.min(fq.ids.length,fq.i+(g===1?3:6)),0,id);
      fq.i=Math.min(fq.i,fq.ids.length-1);fq.shown=!!fq.resp[fq.ids[fq.i]];
      fcAvEdit=null;fcBlocoSalva('s:'+hk(id,8));render();scrollTo(0,0);return;
    }
    if(fq.re)delete fq.re[id];
    fq.resp[id]={g,ok:g!==1,t:now,p:pre};
    if(!pre||pre[2]===0)fcHojeRegistra(id,true);
  }else{
    if(prevR.g!==g&&prevR.p!==undefined){const r=fcNext(prevR.p?[...prevR.p]:FC0(),g,false);fcs[id]=r.st}
    fq.resp[id]={...prevR,g,ok:g!==1,t:now};
  }
  if(!prevR){
    const nx=fcProxIdx(fq.i+1);
    if(nx<0)fq.fim=true;else{fq.i=nx;fq.shown=!!fq.resp[fq.ids[nx]]}
  }
  fcAvEdit=null;fcBlocoSalva('s:'+hk(id,8));render();if(!prevR)scrollTo(0,0);
}
function fcUndo(){
  if(!fq||!fq.hist.length){toast('Nada para desfazer');return}
  const h=fq.hist.pop();
  if(h.prevSrs)fcs[h.id]=h.prevSrs;else delete fcs[h.id];
  if(h.prevResp)fq.resp[h.id]=h.prevResp;else{delete fq.resp[h.id];if(!h.prevSrs||h.prevSrs[2]===0)fcHojeRegistra(h.id,false)}
  if(h.prevIds)fq.ids=h.prevIds;
  if(h.prevRe)fq.re=h.prevRe;
  fq.i=Math.max(0,Math.min(h.i,fq.ids.length-1));fq.fim=!!h.prevFim;fq.shown=true;
  fcAvEdit=null;fcBlocoSalva('s:'+hk(h.id,8));render();toast('Desfeito');
}
function fcEncerra(){if(!fq)return;fq.fim=true;fcBlocoSalva();render()}
function fcSoErrados(){
  if(!fq)return;
  if(fq.rs){fcResumoStart(fq.rs,'errados');return}
  const ids=fcIdsAtivos(fq.ids.filter(id=>fq.resp?.[id]&&!fq.resp[id].ok));
  if(!ids.length){toast('Nenhum erro neste bloco');return}
  const now=Date.now(),b={id:'fc_'+now.toString(36)+Math.random().toString(36).slice(2,5),rs:'',titulo:(fq.titulo?fq.titulo+' · ':'')+'Erros',ids,i:0,resp:{},fim:false,t0:now,u:now};
  fcBlocoSalvaNovo(b);fcBlocoCarrega(b);go('fcstudy');
}
function fcZoomToggle(){
  const z=typeof document!=='undefined'&&document.getElementById('zoom');
  if(z&&!z.hidden){typeof zClose==='function'&&zClose();return true}
  if(!fq||fq.fim||!fq.ids.length)return false;
  const c=cardBy(fq.ids[fq.i]);if(!c)return false;
  const dom=typeof document!=='undefined'&&document.querySelector('.fcard .fc-img:not([hidden])');
  const refs=[...(c.fi||[]),...(fq.shown?(c.vi||[]):[])].map(fcImgRef).filter(u=>u&&imgSrc(u));
  const u=dom?.dataset?.u||refs[0];
  if(!u||typeof zoom!=='function')return false;
  zoom(u);return true;
}
function fcKey(e){
  if(!fq)return;
  const tg=e.target;if(tg&&(/INPUT|SELECT|TEXTAREA/.test(tg.tagName)||tg.isContentEditable))return;
  if((typeof QA!=='undefined'&&QA.on)||(typeof document!=='undefined'&&document.querySelector('.nt-modal')))return;
  const k=e.key;
  if(k==='Escape'){go('fc','lista');return}
  if(!e.shiftKey&&(k==='ArrowDown'||k==='ArrowUp')){e.preventDefault();if(typeof qRola==='function')qRola(k==='ArrowDown'?1:-1);return}
  if(fq.fim)return;
  if(keyIs(e,'img')){if(fcZoomToggle())e.preventDefault();return}
  if(keyIs(e,'fcshow')){e.preventDefault();if(!fq.ids.length)return;fq.shown=!fq.shown;render();return}
  if(k==='Enter'){e.preventDefault();if(!fq.ids.length)return;if(fq.i>=fq.ids.length-1)toast('Último cartão');else fcIr(fq.i+1);return}
  if(keyIs(e,'fc1'))fcGrade(1);else if(keyIs(e,'fc2'))fcGrade(2);else if(keyIs(e,'fc3'))fcGrade(3);else if(keyIs(e,'fc4'))fcGrade(4);
  else if(keyIs(e,'fcundo'))fcUndo();
  else if(!e.shiftKey&&k==='ArrowLeft'){e.preventDefault();fcIr(fq.i-1)}
  else if(!e.shiftKey&&k==='ArrowRight'){e.preventDefault();if(fq.i>=fq.ids.length-1)toast('Último cartão');else fcIr(fq.i+1)}
}
function fcSanitiza(raw){
  let s=String(raw??'');
  if(!s)return '';
  if(typeof isRt==='function'&&isRt(s))return rtClean(s.slice(1));
  s=s.replace(/\r\n?/g,'\n').replace(/\n+/g,'\n');
  if(typeof document==='undefined'||typeof document.createElement!=='function'){
    return esc(s.replace(/<br\s*\/?>/gi,'\n').replace(/<\/?(?:b|strong|i|em|ul|ol|li|p|div)\b[^>]*>/gi,'')).replace(/\n/g,'<br>');
  }
  if(!/<(?:br|ul|ol|li|p|div)\b/i.test(s))s=s.replace(/\n/g,'<br>');
  else s=s.replace(/([^>])\n/g,'$1<br>');
  const t=document.createElement('template');t.innerHTML=s;
  const BAD=/^(SCRIPT|STYLE|NOSCRIPT|TEMPLATE|IFRAME|OBJECT|EMBED|SVG|MATH|IMG|LINK|META|HEAD|TITLE|FORM|INPUT|BUTTON|TEXTAREA|SELECT)$/;
  const walk=n=>{
    let out='';
    n.childNodes.forEach(c=>{
      if(c.nodeType===3){out+=esc(c.nodeValue.replace(/[\r\n\t]+/g,' '));return}
      if(c.nodeType!==1)return;
      const tg=c.tagName;
      if(BAD.test(tg))return;
      if(tg==='BR'){out+='<br>';return}
      if(tg==='UL'||tg==='OL'){
        let lis='';
        c.childNodes.forEach(ch=>{
          if(ch.nodeType===1&&ch.tagName==='LI'){
            const li=walk(ch).replace(/^(?:\s|<br>)*•\s*/,'').replace(/(?:\s*<br>\s*)+$/,'').trim();
            if(li)lis+=`<li>${li}</li>`;
          }
        });
        if(lis)out+=`<ul>${lis}</ul>`;
        return;
      }
      if(tg==='LI'){
        const li=walk(c).replace(/^(?:\s|<br>)*•\s*/,'').replace(/(?:\s*<br>\s*)+$/,'').trim();
        if(li)out+=`<ul><li>${li}</li></ul>`;
        return;
      }
      const inner=walk(c);
      if(tg==='B'||tg==='STRONG'){if(inner)out+=`<b>${inner}</b>`;return}
      if(tg==='I'||tg==='EM'){if(inner)out+=`<i>${inner}</i>`;return}
      if(tg==='P'||tg==='DIV'){if(inner.trim())out+=inner.replace(/(?:<br>)+$/,'')+'<br>';return}
      out+=inner;
    });
    return out;
  };
  return walk(t.content).replace(/^(?:\s*<br>\s*)+|(?:\s*<br>\s*)+$/gi,'').replace(/(<br>\s*){3,}/gi,'<br><br>').trim();
}
function fcFormataCard(html){
  if(!html)return '';
  let s=html,peg='',leg='';
  const legRe=/(?:^|<br>\s*)<i>\s*(Legenda\s*:[\s\S]*?)<\/i>(?:\s*<br>|\s*$)/i;
  const ml=s.match(legRe);
  if(ml){
    leg=`<div class="fc-leg">${ml[1].trim()}</div>`;
    s=s.replace(legRe,(m,_,off)=>off>0&&m.endsWith('<br>')?'<br>':'').replace(/^(?:\s*<br>\s*)+|(?:\s*<br>\s*)+$/gi,'').trim();
  }
  const pegaPeg=re=>{
    const m=s.match(re);
    if(!m)return false;
    let resto='',rotHtml='';
    if(m.length===4&&re.source.includes('<\\/i>')){
      rotHtml=`<i>${m[1].trim()}${(m[2]||'').replace(/\s*<\/li>\s*<\/ul>\s*$/i,'')}</i>`;
      resto=m[3]||'';
    }else{
      rotHtml=`<i>${(m[1]||'Pegadinha:').trim()}</i>`;
      resto=m[2]||'';
    }
    let fecha='';
    if(/<\/li>\s*<\/ul>\s*$/i.test(resto)){resto=resto.replace(/<\/li>\s*<\/ul>\s*$/i,'');fecha='</li></ul>'}
    resto=resto.replace(/^(?:\s*<br>\s*)+|(?:\s*<br>\s*)+$/gi,'').trim();
    s=(s.slice(0,m.index)+fecha).replace(/(?:\s*<br>\s*)+$/gi,'').trim();
    peg=`<div class="fc-peg">${rotHtml}${resto?' '+resto:''}</div>`;
    return true;
  };
  pegaPeg(/(?:<br>\s*|\s)*<i>\s*(Pegadinha\s*:?)\s*<\/i>([\s\S]*)$/i)
    ||pegaPeg(/(?:<br>\s*|\s)*<i>\s*(Pegadinha\s*:?)([\s\S]*?)<\/i>([\s\S]*)$/i)
    ||pegaPeg(/(?:<br>\s*|\s)*<b>\s*(Pegadinha\s*:?)\s*<\/b>([\s\S]*)$/i)
    ||pegaPeg(/(?:<br>\s*|\s)*(Pegadinha\s*:)([\s\S]*)$/i);
  // itens "— X"/"- X" (depois de <br>) viram itens de lista; **x** vira <b>x</b>
  const sepDash=x=>String(x).split(/(?:\s*<br>\s*)+(?=[—–-]\s)/i).map(p=>p.replace(/^(?:\s*<br>\s*)+/i,'').replace(/^[—–-]\s+/,'').replace(/\*\*(.+?)\*\*/g,'<b>$1</b>').trim()).filter(Boolean);
  const montaSecoes=(cab,itens)=>{   // 1.91: a seção de lista usa o título do próprio card ("• <b>Pontos-chave:</b>" sozinho), não só "Diferenciais cobrados"

    const temSecao=itens.some(x=>/^\s*(?:<b>)?\s*(?:Na imagem(?: da frente)?|Diferenciais cobrados|Na discursiva|Imagem comparativa|Imagem ilustrativa|No esquema)\b/i.test(x)||FC_SEC_TIT.test(x));
    if(!temSecao)return (cab?`<div class="fc-dx">${cab}</div>`:'')+`<ul>${itens.map(x=>`<li>${x}</li>`).join('')}</ul>`;
    let out=cab?`<div class="fc-dx">${cab}</div>`:'',emDif=false,difT='',difs=[],comuns=[];
    const fechaComuns=()=>{if(comuns.length){out+=`<ul>${comuns.map(x=>`<li>${x}</li>`).join('')}</ul>`;comuns=[]}};
    const fechaDifs=()=>{if(emDif){out+=`<div class="fc-sec fc-sec-dif"><div class="fc-sec-t">${difT||'Diferenciais cobrados'}</div>${difs.length?`<ul>${difs.map(x=>`<li>${x}</li>`).join('')}</ul>`:''}</div>`;emDif=false;difs=[]}};
    for(const it of itens){
      let m;
      if((m=it.match(/^\s*<b>\s*(Na imagem(?: da frente)?)\s*:?\s*<\/b>\s*:?\s*([\s\S]*)$/i))){
        fechaDifs();fechaComuns();
        out+=`<div class="fc-sec fc-sec-img fc-sec-fi"><div class="fc-sec-t">${m[1].trim()}</div><div>${m[2].trim()}</div></div>`;
      }else if((m=it.match(/^\s*<b>\s*(Diferenciais cobrados[^<:]*?)\s*:?\s*<\/b>\s*:?\s*([\s\S]*)$/i))||(m=it.match(FC_SEC_TIT))){
        fechaDifs();fechaComuns();emDif=true;difT=m[1].trim();difs.push(...sepDash(m[2]||''));
      }else if((m=it.match(/^\s*<b>\s*Na discursiva\s*:?\s*<\/b>\s*:?\s*([\s\S]*)$/i))){
        fechaDifs();fechaComuns();
        out+=`<div class="fc-sec fc-sec-disc"><div class="fc-sec-t">Na discursiva</div><div>${m[1].trim()}</div></div>`;
      }else if((m=it.match(/^\s*<b>\s*((?:Imagem (?:comparativa|ilustrativa)|No esquema|Esquema)[^<]*?)\s*:?\s*<\/b>\s*:?\s*([\s\S]*)$/i))){
        fechaDifs();fechaComuns();
        out+=`<div class="fc-sec fc-sec-img fc-sec-vi"><div class="fc-sec-t">${m[1].trim()}</div><div>${m[2].trim()}</div></div>`;
      }else if(emDif){
        difs.push(...sepDash(it));
      }else{
        comuns.push(...sepDash(it));
      }
    }
    fechaDifs();fechaComuns();
    return out;
  };
  if(/•/.test(s)&&!/<ul>/i.test(s)){
    const idx=s.search(/(?:<br>\s*|\s)*•\s*/);
    let cab=idx>=0?s.slice(0,idx):'';
    const corpo=idx>=0?s.slice(idx):s;
    cab=cab.replace(/(?:\s*<br>\s*)+$/gi,'').replace(/<\/b>\s*\.\s*$/i,'</b>').trim();
    const itens=corpo.split(/(?:<br>\s*|\s)*•\s*/).map(x=>x.replace(/(?:\s*<br>\s*)+$/gi,'').trim()).filter(Boolean);
    if(itens.length){
      return montaSecoes(cab,itens)+peg+leg;
    }
  }
  if(/<ul>/i.test(s)){
    s=s.replace(/^([\s\S]*?)<br>\s*(<ul>)/i,(_,cab,ul)=>{
      const c=cab.replace(/(?:\s*<br>\s*)+$/gi,'').replace(/<\/b>\s*\.\s*$/i,'</b>').trim();
      return (c?`<div class="fc-dx">${c}</div>`:'')+ul;
    });
    return s+peg+leg;
  }
  return (peg?(s?`<div>${s}</div>`:'')+peg:s)+leg;
}
function fcTxt(s){
  s=String(s||'');
  if(typeof isRt==='function'&&isRt(s))return rtTxt(s);
  if(typeof document==='undefined'||typeof document.createElement!=='function')return s.replace(/<[^>]+>/g,' ').replace(/\s+/g,' ').trim();
  const d=document.createElement('div');d.innerHTML=fcSanitiza(s).replace(/<br>|<\/li>/gi,'$& ');
  return (d.textContent||'').replace(/\s+/g,' ').trim();
}
// Legendas abaixo das imagens: tira .fc-leg e as seções de imagem do texto para pôr depois das fotos.
function fcCaps(h,tira){
  const caps={leg:'',fi:'',vi:''};h=String(h||'');
  if(tira.leg)h=h.replace(/<div class="fc-leg">[\s\S]*?<\/div>/g,m=>{caps.leg+=m;return ''});
  h=h.replace(/<div class="fc-sec fc-sec-img fc-sec-(fi|vi)"><div class="fc-sec-t">[\s\S]*?<\/div><div>[\s\S]*?<\/div><\/div>/g,(m,k)=>{if(!tira[k])return m;caps[k]+=m;return ''});
  return {h,caps};
}
function fcFace(c){
  const clz=/\{\{c\d+::(.*?)(?:::.*?)?\}\}/g,F=fcFormataCard(fcSanitiza(c.f)),V=fcFormataCard(fcSanitiza(c.v||''));
  if(clz.test(F)){
    return {f:F.replace(clz,'<span class="cz">[...]</span>'),b:F.replace(clz,'<span class="cz on">$1</span>')+(V?'<br><br>'+V:'')};
  }
  return {f:F,b:V};
}
function fcPainel(){
  const ids=fq.ids,n=ids.length,rs=fq.resp||{},feitas=ids.filter(i=>rs[i]).length;
  const ok=ids.filter(i=>rs[i]?.ok).length,er=feitas-ok;
  const ehHoje=fq.hoje===fcHojeData(),hFeitos=ehHoje?fcHojeEstado().feitos.length:0;
  const stats=ehHoje?`<span class="fc-hcnt">${hFeitos}/${FC_HOJE_META}</span> · ${feitas}/${n} feitos · <span style="color:var(--ok)">✓ ${ok}</span> &nbsp; <span style="color:var(--bad)">✗ ${er}</span>`
    :`${feitas}/${n} feitos · <span style="color:var(--ok)">✓ ${ok}</span> &nbsp; <span style="color:var(--bad)">✗ ${er}</span>`;
  const sub=ehHoje?`Hoje: ${hFeitos}/${FC_HOJE_META} · ${feitas} de ${n} no bloco`:`${feitas} de ${n} feitos`;
  return blocoPainel({i:fq.i,ids,resp:rs,feitas,ok,er,itemLabel:'Cartão',sub,fn:'fcIr',rowStats:stats});
}
function fcBarra(){
  const ab=fcBlocosAbertos();if(ab.length<2)return '';
  const eu=ab.find(b=>b.id===fq.id),nome=eu?`${eu.titulo||'Bloco'} · ${eu.feitas}/${eu.n}`:'Bloco atual';
  return `<div class="qblocos"><select aria-label="Trocar de bloco de flashcards" onchange="if(this.value)fcRetoma(this.value);this.blur()"><option value="">${esc(nome)}</option>${ab.filter(b=>b.id!==fq.id).map(b=>`<option value="${esc(b.id)}">→ ${esc(b.titulo||'Bloco')} · ${b.feitas}/${b.n}</option>`).join('')}</select></div>`;
}
function vFcStudy(){
  if(!fq&&!fcAbre())return vFc();
  if(!fq)return vFc();
  if(fq.hoje&&fq.hoje!==fcHojeData()){fq=null;return vFc()}
  if(!fq.fim&&fq.hoje===fcHojeData())fcHojeAtualiza(fq);
  fq.ids=fcIdsAtivos(fq.ids,fq.resp);
  if(!fq.ids.length){fq=null;return vFc()}
  if(fq.i>=fq.ids.length)fq.i=fq.ids.length-1;
  const ids=fq.ids,n=ids.length,rs=fq.resp||{},feitas=ids.filter(i=>rs[i]).length,ok=ids.filter(i=>rs[i]?.ok).length,er=feitas-ok;
  if(fq.fim){
    const hj=fq.rs?fcResumoCards(fq.rs,'hoje').length:0,totRs=fq.rs?fcResumoCards(fq.rs,'tudo').length:0;
    const hFeitosFim=fq.hoje?fcHojeEstado().feitos.length:0,hExtra=hFeitosFim>=FC_HOJE_META;
    const hProx=fq.hoje?fcHojeFila(FC_BLOCO_TAM,hExtra).length:0;
    return `<div class="card" style="text-align:center"><h2>Bloco concluído</h2>${fq.titulo?`<p class="mut" style="margin-top:-6px">${esc(fq.titulo)}</p>`:''}
    <div class="kpis" style="margin:14px 0"><div class="kpi"><b>${feitas}/${n}</b><span class="mut">feitos</span></div><div class="kpi"><b style="color:var(--ok)">${ok}</b><span class="mut">acertos</span></div><div class="kpi"><b style="color:var(--bad)">${er}</b><span class="mut">erros</span></div><div class="kpi"><b>${feitas?pct(ok,feitas)+'%':'—'}</b><span class="mut">aproveitamento</span></div></div>
    <div class="row" style="justify-content:center">${fq.rs?`${hj?`<button class="b" onclick="fcResumoStart('${esc(fq.rs)}','hoje')">Estudar pendentes de hoje (${hj})</button>`:''}<button class="b ${hj?'s':''}" onclick="fcResumoStart('${esc(fq.rs)}','tudo')">Recomeçar tudo (${totRs})</button>`:fq.hoje?`<button class="b" ${hProx?'':'disabled'} onclick="fcHojeStart(${hExtra})">${hExtra?`+ Bloco extra de ${hProx||FC_BLOCO_TAM}`:`Próximo bloco de ${hProx||FC_BLOCO_TAM} (${hFeitosFim}/${FC_HOJE_META})`}</button>`:`<button class="b" onclick="fcStart()">Novo bloco</button>`}${er?`<button class="b s" onclick="fcSoErrados()">Só os errados (${er})</button>`:''}${fq.hist.length?`<button class="b s" onclick="fcUndo()">Desfazer (${keyLab('fcundo')})</button>`:''}<button class="b s" onclick="go('fc','lista')">Voltar aos cartões</button></div></div>`;
  }
  const id=ids[fq.i],c=cardBy(id),f=fcFace(c),r=rs[id],s=(r&&r.p!==undefined)?(r.p||FC0()):fst(id),inRe=!!fq.re?.[id];
  const lbl=g=>fcNext(s,g,inRe).lb,av=fcAv[id],edAv=fcAvEdit&&fcAvEdit.id===id,meta=fcMeta(c);
  const imgsF=fcImgsHtml(c.fi),imgsV=fcImgsHtml(c.vi);
  if(!fq.shown&&c.vi?.length)fcPrecarregaImgs(c.vi);
  if(fq.i+1<ids.length){const prox=cardBy(ids[fq.i+1]);if(prox?.fi?.length)fcPrecarregaImgs(prox.fi)}
  const FC=fcCaps(f.f,{leg:!!imgsF}),BC=fcCaps(f.b||'',{fi:false,vi:!!imgsV});   // 1.91.1: "Na imagem da frente" volta ao verso, logo após a 1ª célula
  const rodInfo=[c.tg,meta.tema&&!String(c.tg||'').includes(meta.tema)?meta.tema:'',meta.fonte].filter(Boolean).join(' · ');
  const avHtml=`<div class="fcard-rod">${rodInfo?`<span class="mut" style="font-size:.78rem">${esc(rodInfo)}</span>`:'<span></span>'}<div class="fc-av"><button type="button" class="ok ${av?.voto===1?'on':''}" aria-label="Gostei do cartão" aria-pressed="${av?.voto===1}" title="Gostei" onclick="fcAvVota(1)">👍</button><button type="button" class="bad ${av?.voto===-1?'on':''}" aria-label="Não gostei do cartão" aria-pressed="${av?.voto===-1}" title="Não gostei" onclick="fcAvVota(-1)">👎</button></div></div>${av?.voto===-1&&!edAv?`<div class="fc-av-mot mut">${av.motivo?`Motivo: ${esc(av.motivo)}`:'Marcado como não gostei'} <button type="button" class="fc-av-ed" onclick="fcAvEditar()">Editar motivo</button></div>`:''}${edAv?`<div class="fc-av-box"><input id="fc_av_txt" placeholder="O que não gostou?" value="${esc(fcAvEdit.txt)}" oninput="fcAvEdit.txt=this.value" onkeydown="if(event.key==='Enter'){event.preventDefault();fcAvSalva()}else if(event.key==='Escape'){event.preventDefault();fcAvCancela()}"><div class="row" style="margin-top:6px"><button type="button" class="b" style="padding:5px 12px;font-size:.82rem" onclick="fcAvSalva()">Salvar</button><button type="button" class="b s" style="padding:5px 12px;font-size:.82rem" onclick="fcAvCancela()">Cancelar</button></div></div>`:''}`;
  if(typeof setTimeout==='function'&&typeof document!=='undefined')setTimeout(()=>{const g=document.querySelector('.qnav .qgrid'),cur=g?.querySelector('.qn.cur');if(g&&cur&&!matchMedia('(max-width:600px)').matches)g.scrollTop=Math.max(0,cur.offsetTop-g.offsetTop-4)},0);   // celular: quem rola é qCentraNum (1 fileira)
  const barra=fcBarra();
  return `<div class="fcbar"><div class="fcbar-esq"><button class="b s" onclick="go('fc','lista')">Sair<span class="fc-atalho"> (Esc)</span></button>${barra||(fq.titulo?`<span class="pill">${esc(fq.titulo)}</span>`:'')}</div><button class="b s fc-enc" onclick="fcEncerra()">Encerrar bloco</button></div>
  <div class="qlay"><div style="min-width:0">
  <div class="fcwrap">
  <div class="card fcard">${r&&fq.shown?`<div class="fcresp ${r.ok?'ok':'bad'}">Resposta dada: ${FC_NOTAS[r.g]||''}</div>`:''}<div class="fcf">${FC.h}${imgsF}${FC.caps.leg?`<div class="fc-caps">${FC.caps.leg}</div>`:''}${fq.shown&&BC.caps.fi?`<div class="fc-caps">${BC.caps.fi}</div>`:''}</div>${fq.shown?`<hr><div class="fcf">${BC.h||(!imgsV?'<span class="mut">(sem verso)</span>':'')}${imgsV}${BC.caps.vi?`<div class="fc-caps">${BC.caps.vi}</div>`:''}</div>`:''}${avHtml}</div>
  </div>
  <div class="fc-acao${fq.shown?' fc-grade':''}">${fq.shown?`<div class="fcg"><button class="g1 ${r?.g===1?'sel':''}" onclick="fcGrade(1)"><small>${lbl(1)}</small>Errei <kbd>${keyLab('fc1')}</kbd></button><button class="g2 ${r?.g===2?'sel':''}" onclick="fcGrade(2)"><small>${lbl(2)}</small>Difícil <kbd>${keyLab('fc2')}</kbd></button><button class="g3 ${r?.g===3?'sel':''}" onclick="fcGrade(3)"><small>${lbl(3)}</small>Bom <kbd>${keyLab('fc3')}</kbd></button><button class="g4 ${r?.g===4?'sel':''}" onclick="fcGrade(4)"><small>${lbl(4)}</small>Fácil <kbd>${keyLab('fc4')}</kbd></button></div><div class="row fc-frente-row"><button type="button" class="b s fc-frente" title="Voltar a mostrar só a frente (sem registrar nota)" aria-label="Voltar à frente" onclick="fq.shown=false;render()">↺ Frente</button></div>`
   :`<div class="row" style="justify-content:center"><button class="b" style="min-width:260px;padding:14px" onclick="fq.shown=true;render()">Mostrar resposta <kbd>${keyLab('fcshow')}</kbd></button></div>`}</div>
  <div class="fcnavbar"><button type="button" class="fcnav-bt fcprev" onclick="fcIr(${fq.i-1})" ${fq.i<=0?'disabled':''} aria-label="Cartão anterior" title="Anterior (←)">‹</button><span class="fcnavbar-n">${fq.i+1} de ${n}</span><button type="button" class="fcnav-bt fcnext" onclick="fcIr(${fq.i+1})" ${fq.i>=n-1?'disabled':''} aria-label="Próximo cartão" title="Próximo (→)">›</button></div>
  <p class="mut fc-dicas" style="text-align:center;margin-top:14px;font-size:.8rem">← / →: anterior / próximo · ${keyLab('fcshow')}: virar · Enter: próximo · G: imagem · ${keyLab('fc1')}–${keyLab('fc4')}: nota · ${keyLab('fcundo')}: desfazer · Esc: sair</p>
  </div>${fcPainel()}</div>`;
}
function cardHoje(){
  const c=fcContagem(),ab=fcBlocosAbertos(),hFeitos=fcHojeEstado().feitos.length;
  return `<div class="card" id="card_fc" style="margin-top:16px"><div class="row" style="justify-content:space-between"><span class="kick">Flashcards</span><span class="pill">${c.tot} no total · Hoje ${hFeitos}/${FC_HOJE_META}</span></div><h3>Cartões de hoje</h3>
  <p class="mut">${c.tot?`${c.d} a rever, ${c.n} novos${cfg.fcNovosPrimeiro?' (novos primeiro)':` (limite ${cfg.fcNovos} por dia)`}.`:'Nenhum cartão ainda. Importe seus flashcards na aba Flashcards.'}</p>
  <div class="row">${ab.length?`<button class="b" onclick="go('fc')">Continuar bloco (${ab[0].feitas}/${ab[0].n})</button>`:`<button class="b" ${fcTemParaHoje(c)?'':'disabled'} onclick="fcStart()">Estudar cartões</button>`}</div></div>`;
}
function fcAdd(){
  const f=rtVal(fcNew.f),v=rtVal(fcNew.v),t=$('#fc_t').value.trim();
  if(!f){toast('Escreva a frente do cartão.');return}
  const c={id:'c'+Date.now().toString(36),f,v,tg:t,u:Date.now()};cards.push(c);persist('c:'+hk(c.id,32));fcNew={f:'',v:''};render();toast('Cartão adicionado');
}
function fcImportar(){
  const t=$('#fc_imp').value.trim();if(!t)return;let rows=[];
  const limpa=x=>String(x||'').replace(/<br\s*\/?>/gi,'\n').replace(/<[^>]+>/g,'').trim();
  try{
    if(t[0]==='[')rows=JSON.parse(t).map(o=>[o.f||o.frente||o.front||'',o.v||o.verso||o.back||'',o.tags||o.tg||'']);
    else rows=t.split(/\r?\n/).filter(l=>l.trim()&&l[0]!=='#').map(l=>{const p=l.includes('\t')?l.split('\t'):l.split(';');return [p[0],p[1],p.slice(2).join(' ')]});
  }catch(e){toast('Formato inválido');return}
  const seen=new Set(cards.map(c=>c.f+'\u0001'+c.v));let n=0;
  rows.forEach(r=>{const f=limpa(r[0]),v=limpa(r[1]);if(!f||seen.has(f+'\u0001'+v))return;seen.add(f+'\u0001'+v);
    const c={id:'c'+Date.now().toString(36)+(n++).toString(36),f,v,tg:limpa(r[2]),u:Date.now()};cards.push(c);dirty.add('c:'+hk(c.id,32))});
  persist();render();toast(n+' cartões importados');
}
function fcEditAbre(id){const c=cardBy(id);if(!c)return;fcEdit={id,f:fcSanitiza(c.f),v:fcSanitiza(c.v),tg:c.tg||''};render();setTimeout(()=>{const e=$('#ed_f');if(e)e.scrollIntoView({block:'center'})},50)}
function fcEditSalva(){const c=cardBy(fcEdit.id),f=rtVal(fcEdit.f),v=rtVal(fcEdit.v);if(!f){toast('A frente não pode ficar vazia.');return}
  Object.assign(c,{f,v,tg:fcEdit.tg.trim(),u:Date.now()});delete c._rs;persist('c:'+hk(c.id,32));fcEdit=null;render();toast('Flashcard salvo')}
function fcSusp(id){const s=fst(id).slice();s[6]=s[6]?0:1;s[5]=Date.now();fcs[id]=s;persist('s:'+hk(id,8));render()}
function fcDel(id){if(fcDelId!==id){fcDelId=id;render();return}fcDelId=null;const c=cardBy(id);c.x=1;c.u=Date.now();delete c._rs;persist('c:'+hk(id,32));render();toast('Cartão excluído')}
function fcBannerBlocos(){
  const ab=fcBlocosAbertos();if(!ab.length)return '';
  return ab.map(b=>{
    const ok=b.ids.filter(id=>b.resp?.[id]?.ok).length,dt=b.u?new Date(b.u).toLocaleString('pt-BR',{day:'numeric',month:'short',hour:'2-digit',minute:'2-digit'}):'';
    return `<div class="iab" style="margin:10px 0"><div class="kick">${b.titulo?esc(b.titulo):'Bloco em andamento'}</div><p style="margin:6px 0">${b.feitas} de ${b.n} feitos${b.feitas?` · ${pct(ok,b.feitas)}% de acerto`:''} · parou no cartão ${(b.i||0)+1}${dt?` · salvo em ${dt}`:''}</p><div class="row"><button class="b" onclick="fcRetoma('${esc(b.id)}')">Continuar</button><button class="b s" onclick="fcDescarta('${esc(b.id)}')">Descartar</button></div></div>`;
  }).join('');
}
function fcAgrupaTemas(lista){
  const areas=new Map(),sem={n:0,com:0,sem:0,ven:0,nov:0},agora=Date.now();
  const inc=(o,img,c)=>{o.n++;if(img)o.com++;else o.sem++;const s=fcs[c.id];if(s&&s[6])return;if(!s||s[2]===0)o.nov++;else if(s[3]<=agora)o.ven++};
  lista.forEach(c=>{
    const img=fcTemImagem(c),p=fcChaveParts(fcMeta(c).chave);
    if(!p){inc(sem,img,c);return}
    const ak=norm(p.a);
    let ao=areas.get(ak);if(!ao){ao={k:p.areaK,a:p.a,label:p.aNome,nm:p.aNome,n:0,com:0,sem:0,ven:0,nov:0,temas:new Map()};areas.set(ak,ao)}
    inc(ao,img,c);
    if(p.t){
      const tk=norm(p.a+'|'+p.t);
      let to=ao.temas.get(tk);if(!to){to={k:p.temaK,label:fcChaveLabel({aNome:p.aNome,t:p.t,s:''}),nm:p.t,n:0,com:0,sem:0,ven:0,nov:0,subs:new Map()};ao.temas.set(tk,to)}
      inc(to,img,c);
      if(p.s){
        const sk=norm(p.fullK);
        let so=to.subs.get(sk);if(!so){so={k:p.fullK,label:fcChaveLabel(p),nm:p.s,n:0,com:0,sem:0,ven:0,nov:0};to.subs.set(sk,so)}
        inc(so,img,c);
      }
    }
  });
  const ord=(a,b)=>b.n-a.n||String(a.label).localeCompare(String(b.label));
  const arList=[...areas.values()].sort(ord).map(ao=>({...ao,temas:[...ao.temas.values()].sort(ord).map(to=>({...to,subs:[...to.subs.values()].sort(ord)}))}));
  return {areas:arList,sem};
}
function fcOpcoesTema(lista){
  const {areas,sem}=fcAgrupaTemas(lista);
  const ops=[`<option value="">Todos os temas (${lista.length})</option>`];
  areas.forEach(ao=>{
    ops.push(`<option value="${esc(ao.k)}" ${fcTema===ao.k?'selected':''}>${esc(ao.label)} (${ao.n})</option>`);
    ao.temas.forEach(to=>{
      const subVis=to.subs.length>1||(to.subs.length===1&&to.subs[0].n<to.n);
      if(subVis||!to.subs.length)ops.push(`<option value="${esc(to.k)}" ${fcTema===to.k?'selected':''}>&nbsp;&nbsp;${esc(to.label)} (${to.n})</option>`);
      to.subs.forEach(so=>{
        ops.push(`<option value="${esc(so.k)}" ${fcTema===so.k?'selected':''}>&nbsp;&nbsp;&nbsp;&nbsp;${esc(so.label)} (${so.n})</option>`);
      });
    });
  });
  if(sem.n)ops.push(`<option value="__sem__" ${fcTema==='__sem__'?'selected':''}>Sem tema (${sem.n})</option>`);
  return {ops:ops.join(''),areas,sem};
}
function fcGruposHtml(areas,sem){
  const linhas=[];
  areas.forEach(ao=>{
    if(ao.temas.length){
      ao.temas.forEach(to=>{
        if(to.subs.length){
          to.subs.forEach(so=>linhas.push(so));
          if(to.subs.reduce((a,s)=>a+s.n,0)<to.n)linhas.push(to);
        }else linhas.push(to);
      });
    }else linhas.push(ao);
  });
  if(sem.n)linhas.push({k:'__sem__',label:'Sem tema',...sem});
  if(!linhas.length)return '';
  return `<div class="fc-grupos">${linhas.map(g=>`<button type="button" class="fc-grp ${fcTema===g.k?'on':''}" onclick="fcTemaSet(fcTema==='${esc(g.k.replace(/'/g,"\\'"))}'?'':'${esc(g.k.replace(/'/g,"\\'"))}')"><span class="fc-grp-nm">${esc(g.label)}</span><span class="fc-grp-ct">${g.n}${g.com?` · 🖼 ${g.com}`:''}${g.sem?` · ${g.sem} sem img`:''}</span></button>`).join('')}</div>`;
}
// 1.85.0: arvore Grande area > Tema > Subtema (mesma chave "area|tema|sub" do banco de questoes); 1.88.0: mesmo HTML/CSS da aba Estudar (arvNos), selecao em qualquer nivel inclusive a grande area
const fcNoCoberto=k=>[...fcTemas].some(a=>a!==k&&a.endsWith('|')&&k.startsWith(a));
const fcNoSel=k=>fcTemas.has(k)||fcNoCoberto(k);
function fcTemaMarca(k){
  const novo=selToggle([...fcTemas],k);fcTemas.clear();novo.forEach(x=>fcTemas.add(x));
  render();
}
function fcArvTgl(k){fcArvAb.has(k)?fcArvAb.delete(k):fcArvAb.add(k);render()}
function fcArvLabel(k){return k==='__sem__'?'Sem tema':String(k).split('|').filter(Boolean).map((s,i)=>i?s:(typeof AREA_BY!=='undefined'&&AREA_BY[s]?.nome)||s).join(' › ')}
function fcArvSelBar(){
  if(!fcTemas.size)return '';
  const q=s=>esc(String(s).replace(/'/g,"\\'"));
  return `<div class="selbar"><span class="mut">Filtros:</span>${[...fcTemas].map(k=>`<span class="tag on">${esc(fcArvLabel(k))}<span class="tgx" role="button" tabindex="0" title="Tirar filtro" onclick="fcTemaMarca('${q(k)}')"><svg viewBox="0 0 10 10" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"><path d="M2 2l6 6M8 2l-6 6"/></svg></span></span>`).join('')}</div>`;
}
function fcArvoreHtml(areas,sem){
  const q=s=>esc(String(s).replace(/'/g,"\\'")),qn=norm(fcArvQ||'');
  const raiz=areas.map(ao=>({...ao,kids:ao.temas.map(to=>({...to,kids:to.subs.map(so=>({...so,kids:[]}))}))}));
  if(sem.n)raiz.push({k:'__sem__',label:'Sem tema',nm:'Sem tema',...sem,kids:[]});
  const html=arvNos(raiz,{qn,nm:n=>n.nm||n.label,kids:n=>n.kids,ct:n=>n.n,open:n=>fcArvAb.has(n.k),key:n=>n.k,arg:k=>`'${q(k)}'`,
    tglJs:(key,leaf)=>leaf?`fcTemaMarca(${key})`:`fcArvTgl(${key})`,selJs:key=>`fcTemaMarca(${key})`,est:k=>selEstado([...fcTemas],k)});
  return html?`<div class="arv fc-arv-nos" role="tree">${html}</div>`:'<p class="mut">Nenhum tema encontrado.</p>';
}function vFc(){
  if(fq?.fim)fq=null;
  fcTagsPoda();
  const c=fcContagem(),q=norm(fcBusca||'');
  const todos=cards.filter(x=>!x.x);
  const baseTema=todos.filter(x=>cTagOk(x)&&fcTemaOk(x));
  const nTodos=baseTema.length,nCom=baseTema.filter(fcTemImagem).length,nSem=nTodos-nCom;
  const {areas,sem}=fcAgrupaTemas(todos.filter(x=>cTagOk(x)&&fcImgOk(x)));
  const filtrados=todos.filter(fcFiltroOk);
  const lista=filtrados.filter(x=>!q||norm(fcTxt(x.f)+' '+fcTxt(x.v)+' '+(x.tg||'')+' '+fcMeta(x).tema).includes(q)).slice(0,60);
  const TG={};todos.forEach(x=>cTags(x).forEach(t=>{const k=norm(t);(TG[k]??={t,n:0}).n++}));
  const nSel=fcAtivos().filter(fcFiltroOk).length,temFiltro=!!(fcTags.size||fcTema||fcTemas.size||fcImg!=='todos');
  const now=Date.now(),hFeitos=fcHojeEstado().feitos.length,hExtra=hFeitos>=FC_HOJE_META,hFila=fcHojeFila(FC_BLOCO_TAM,hExtra),hRest=hFila.length;
  const hBlocos=fcHojeBlocosDia(),hAberto=hBlocos.find(b=>!b.fim),hConc=hBlocos.filter(b=>b.fim).length;
  const hProxNum=hBlocos.length+1,hAbertoFeitas=hAberto?hAberto.ids.filter(id=>hAberto.resp?.[id]).length:0;
  const hBtnTxt=hAberto?`Continuar ${hAberto.titulo||'Bloco'} (${hAbertoFeitas}/${hAberto.ids.length})`:hExtra?`+ Novo bloco de ${hRest||FC_BLOCO_TAM} (extra)`:`Iniciar Bloco ${Math.min(4,hProxNum)}/4 (${hRest} cards)`;
  const temGrupos=areas.length>0||sem.n>0;
  const revExcl=fcRevExclSet(),revSoImg=cfg.fcRevSoImg!==false,revFila=fcErradosFila(FC_BLOCO_TAM),revTot=fcAtivos().filter(c=>fcFiltroOk(c)&&(!revSoImg||fcTemImagem(c))&&!fcCardExcluidoRev(c,revExcl)&&fcCardErrouRecente(c.id)).length;
  return `<div class="card"><h2>Flashcards</h2>
  <div class="fc-arv-cab"><span><b>${c.d}</b> a rever hoje · <b>${c.n}</b> novos <span class="mut">· ${c.m} maduros · ${c.hj} revisados hoje</span></span><button type="button" class="b" ${nSel?'':'disabled'} onclick="fcStart()">Estudar${temFiltro?` (${nSel})`:''}</button></div>
  <div class="fc-hoje-box fc-hoje-top">
    <div class="row" style="justify-content:space-between;align-items:center">
      <div><b>Hoje: 4 × 25 cards</b> <span class="pill" id="fc_hoje_cnt">${hFeitos}/${FC_HOJE_META}</span>
      <div class="mut" style="font-size:.82rem;margin-top:2px">${hConc}/4 blocos concluídos · recalcula prioridades a cada 25 (CBR + erros + discursiva) · sem repetir</div></div>
      <div class="row"><button type="button" class="b s" id="fc_hoje_btn" ${(hAberto||hRest)?'':'disabled'} onclick="fcHojeStart(${hExtra})">${hBtnTxt}</button>${!hExtra&&!hAberto&&hFeitos>0?`<button type="button" class="b s" onclick="fcHojeStart(true)" title="Gerar bloco extra de 25">+25 extra</button>`:''}</div>
    </div>
    ${barra(pct(hFeitos,FC_HOJE_META),hFeitos>=FC_HOJE_META?'g':'')}
  </div>
  <div class="fc-hoje-box fc-rev-box">
    <div class="row" style="justify-content:space-between;align-items:center">
      <div><b>Revisão dos erros</b> <span class="pill" id="fc_rev_cnt">${revTot} disponíveis</span>
      <div class="mut" style="font-size:.82rem;margin-top:2px">Gera bloco de até ${FC_BLOCO_TAM} com cards errados recentemente, priorizando incidência CBR e imagem</div></div>
      <button type="button" class="b s" id="fc_rev_btn" ${revFila.length?'':'disabled'} onclick="fcRevisaoErrosStart()">Gerar revisão (${revFila.length})</button>
    </div>
    <div class="row" style="gap:6px;margin-top:8px;flex-wrap:wrap">
      ${FC_REV_EXCL_OPTS.map(([k,lb])=>`<button type="button" class="tag ${revExcl.has(k)?'on':''}" style="cursor:pointer" onclick="fcRevToggleExcl('${k}')">${esc(lb)}</button>`).join('')}
      <button type="button" class="tag ${revSoImg?'on':''}" style="cursor:pointer" onclick="fcRevToggleImg()">Só com imagem</button>
    </div>
  </div>${fcBannerBlocos()}
  <div class="fc-filtros">
    <div class="seg fc-img-seg" role="group" aria-label="Filtrar por imagem">
      <button type="button" class="${fcImg==='todos'?'on':''}" onclick="fcImgSet('todos')">Todos (${nTodos})</button>
      <button type="button" class="${fcImg==='com'?'on':''}" onclick="fcImgSet('com')">Com imagem (${nCom})</button>
      <button type="button" class="${fcImg==='sem'?'on':''}" onclick="fcImgSet('sem')">Sem imagem (${nSem})</button>
    </div>

    ${temFiltro?`<button type="button" class="b s" style="padding:5px 10px;font-size:.8rem" onclick="fcTags.clear();fcTema='';fcTemas.clear();fcImg='todos';render()">Limpar filtros</button>`:''}
  </div>
  <section class="fc-arv" aria-label="Temas e subtemas"><h3 style="margin-top:14px">Temas e subtemas</h3>
  <div class="row">${casHtml('fc',casCfgFc(areas,sem))}<input id="fc_arvq" placeholder="Buscar (ex.: rim, BI-RADS, endometriose)" value="${esc(fcArvQ)}" onchange="fcArvQ=this.value;render()" style="flex:1;min-width:200px">${fcTemas.size?`<button type="button" class="b s" onclick="fcTemas.clear();render()">Limpar (${fcTemas.size})</button>`:''}</div>
  ${fcArvSelBar()}${fcArvoreHtml(areas,sem)}<p class="mut" style="font-size:.8rem;margin:6px 0 0">Dentro dos temas vale qualquer item marcado (marcar a grande área ou um tema marca tudo dentro dele); entre os filtros de imagem e de tags, todos precisam combinar.</p></section>
  <p style="margin:10px 0 0"><button type="button" class="b" ${nSel?'':'disabled'} onclick="fcStart()">Começar</button> <span class="mut" style="font-size:.84rem">${nSel} cartões${temFiltro?` no filtro (de ${c.tot})`:''} · ${cfg.fcNovosPrimeiro?'novos primeiro (sem limite diário)':`${cfg.fcNovos} novos e ${cfg.fcMax} revisões por dia`}</span></p>
  ${fcLotesHtml()}
  <label class="check" style="margin-top:10px;font-size:.86rem"><input type="checkbox" id="fc_novos_pri" ${cfg.fcNovosPrimeiro?'checked':''} onchange="cfg.fcNovosPrimeiro=this.checked;persist('_est');render()"> Novos primeiro (sem repetir errado na mesma sessão)</label></div>
  <details class="card fc-col" ${fcSec.tags?'open':''} ontoggle="fcSec.tags=this.open"><summary class="fc-col-sum"><h3>Selecionar por tags</h3><span class="fc-col-ic" aria-hidden="true">▾</span></summary><div class="fc-col-body">${Object.keys(TG).length?`<div>${Object.entries(TG).sort((a,b)=>b[1].n-a[1].n).map(([k,x])=>`<button class="tag ${fcTags.has(k)?'on':''}" style="cursor:pointer" onclick="fcTog('${k.replace(/'/g,"\\'")}')">${esc(x.t)} · ${x.n}</button>`).join('')}</div>
  <p class="row" style="margin-top:10px"><button class="b" ${fcTags.size&&nSel?'':'disabled'} onclick="fcStart()">Estudar selecionados (${fcTags.size?nSel:0})</button><button class="b s" ${fcTags.size?'':'disabled'} onclick="fcTags.clear();render()">Limpar seleção</button><span class="mut">Cartões com qualquer uma das tags marcadas. A lista abaixo e o botão Estudar agora também respeitam a seleção.</span></p>`:'<p class="mut">Os cartões ainda não têm tags.</p>'}</div></details>
  <details class="card fc-col" ${fcSec.add?'open':''} ontoggle="fcSec.add=this.open"><summary class="fc-col-sum"><h3>Adicionar cartão</h3><span class="fc-col-ic" aria-hidden="true">▾</span></summary><div class="fc-col-body"><div class="row" style="align-items:stretch"><div style="flex:1;min-width:220px">${rtEd('fc_f',fcNew.f,370,'fcNew.f','Frente (aceita {{c1::lacuna}} estilo Anki)')}</div><div style="flex:1;min-width:220px">${rtEd('fc_v',fcNew.v,370,'fcNew.v','Verso')}</div></div>
  <p class="row"><input id="fc_t" placeholder="Tags (opcional)" style="flex:1;min-width:180px"><button class="b" onclick="fcAdd()">Adicionar</button></p></div></details>
  <details class="card fc-col" ${(fcSec.nav||fcEdit)?'open':''} ontoggle="fcSec.nav=this.open"><summary class="fc-col-sum"><h3>Navegar (${filtrados.length}${temFiltro?` de ${todos.length}`:''})</h3><span class="fc-col-ic" aria-hidden="true">▾</span></summary><div class="fc-col-body"><p class="row"><input id="fc_q" placeholder="Buscar nos cartões" value="${esc(fcBusca)}" onchange="fcBusca=this.value;render()" style="flex:1;min-width:200px"></p>
  ${lista.length?`<div class="tw"><table><tr><th>Frente</th><th>Estado</th><th></th></tr>${lista.map(x=>{const s=fcs[x.id];const st=s&&s[6]?'suspenso':!s||s[2]===0?'novo':s[3]<=now?'vencido':'em '+Math.max(1,Math.ceil((s[3]-now)/DAY))+' d';
   const m=fcMeta(x),p=fcChaveParts(m.chave),subInfo=[fcTemImagem(x)?'🖼':'',p?fcChaveLabel(p):m.tema||''].filter(Boolean).join(' ');
   return `<tr><td>${esc(fcTxt(x.f).slice(0,90))}${subInfo?`<div class="mut" style="font-size:.76rem">${esc(subInfo)}</div>`:''}</td><td>${st}${s&&s[2]>0?` · ${fcFmt(s[1])}`:''}</td><td style="white-space:nowrap"><button class="b s" style="padding:4px 10px" onclick="fcEditAbre('${x.id}')">Editar</button> <button class="b s" style="padding:4px 10px" onclick="fcSusp('${x.id}')">${s&&s[6]?'Reativar':'Suspender'}</button> <button class="b s" style="padding:4px 10px" onclick="fcDel('${x.id}')">${fcDelId===x.id?'Confirmar':'Excluir'}</button></td></tr>${fcEdit&&fcEdit.id===x.id?`<tr><td colspan="3"><div class="iab"><div class="kick">Editar flashcard</div><div><b style="font-size:.85rem">Frente</b>${rtEd('ed_f',fcEdit.f,120,'fcEdit.f')}</div><div style="margin-top:8px"><b style="font-size:.85rem">Verso</b>${rtEd('ed_v',fcEdit.v,300,'fcEdit.v')}</div><label style="display:block;margin-top:6px">Tags (separadas por ;)<input style="width:100%" value="${esc(fcEdit.tg)}" oninput="fcEdit.tg=this.value"></label><div class="row" style="margin-top:8px"><button class="b" onclick="fcEditSalva()">Salvar</button><button class="b s" onclick="fcEdit=null;render()">Cancelar</button></div></div></td></tr>`:''}`}).join('')}</table></div>`:'<p class="mut">Nenhum cartão ainda.</p>'}</div></details>`;
}

// 1.86.0: deslizar o dedo no cartao (esquerda = proximo, direita = anterior); so gesto horizontal claro, sem atrapalhar rolagem/selecao
(function(){
  if(typeof document==='undefined'||typeof document.addEventListener!=='function')return;
  let x0=null,y0=0,t0=0;
  document.addEventListener('touchstart',e=>{const c=e.target.closest&&e.target.closest('.fcard');if(!c||e.touches.length!==1||tela!=='fcstudy'){x0=null;return}x0=e.touches[0].clientX;y0=e.touches[0].clientY;t0=Date.now()},{passive:true});
  document.addEventListener('touchend',e=>{
    if(x0==null)return;const t=e.changedTouches[0],dx=t.clientX-x0,dy=t.clientY-y0;x0=null;
    if(Date.now()-t0>700||Math.abs(dx)<70||Math.abs(dy)>Math.abs(dx)*.5)return;
    if(String(getSelection&&getSelection())!=='')return;
    if(typeof fq!=='undefined'&&fq)fcIr(fq.i+(dx<0?1:-1));
  },{passive:true});
})();

// ---- painel ----
// Boxes do painel, na ordem padrão; a ordem escolhida fica salva em cfg.pnOrd (sincroniza).
const PN_BOXES=[['foco','Foco até a prova (CBR)',()=>vFoco()],['resumo','Visão geral',()=>vResumo()],['calendario','Calendário de estudo',()=>vCalendario()],['cobertura','Cobertura do banco',()=>vCobertura()],['evolucao','Evolução do acerto',()=>vEvolucao()],['fila','Fila de revisão',()=>vFila()],['reforcar','Temas para reforçar',()=>vReforcar()],['confianca','Calibração da confiança',()=>vConfianca()],['ritmo','Ritmo e tempo',()=>vRitmo()],['dificuldade','Desempenho por dificuldade',()=>vDificuldade()],['area','Desempenho por área',()=>vAreaCard()],['marcos','Marcos',()=>vMarcos()],['incidencia','Incidência no banco',()=>vIncidencia()]];
const pnOrdem=()=>{const ids=PN_BOXES.map(b=>b[0]),sv=(cfg.pnOrd||[]).filter(i=>ids.includes(i));return (r=>sv.includes('foco')?r:['foco',...r.filter(i=>i!=='foco')])([...sv,...ids.filter(i=>!sv.includes(i))])};
function pnMove(id,d){
  const ord=pnOrdem(),vis=ord.filter(i=>PN_BOXES.find(b=>b[0]===i)[2]()),k=vis.indexOf(id),n=vis[k+d];if(!n)return;
  const a=ord.indexOf(id),b=ord.indexOf(n);[ord[a],ord[b]]=[ord[b],ord[a]];cfg.pnOrd=ord;persist('_est');render()}
function pnPadrao(){cfg.pnOrd=[];persist('_est');render()}
function vAreaCard(){
  const {S,P}=prioridades(),tot=Object.values(P).reduce((a,b)=>a+b,0)||1;
  const linhas=Object.entries(S).sort((a,b)=>(P[b[0]]??-1)-(P[a[0]]??-1)).map(([id,s])=>{
    const ac=pct(s.ok,s.n),so=pct(s.solido,s.n);
    return `<tr><td>${AREA_BY[id].nome}</td><td>${s.banco}</td><td>${s.n}</td><td style="min-width:90px">${s.n?`${ac}%${barra(ac,corAc(ac))}`:'—'}</td><td>${s.n?so+'%':'—'}</td><td>${P[id]!=null?Math.round(P[id]/tot*100)+'%':''}</td></tr>`}).join('');
  const sol=log.filter(l=>l.ok&&l.conf==='certeza').length,chu=log.filter(l=>l.ok&&l.conf!=='certeza').length;
  return `<div class="card"><h2>Desempenho por área</h2><p class="mut">Prioridade = peso da área × (1 − acerto). <b>Sólido</b> = acertou com certeza.</p>
  <div class="tw"><table><tr><th>Área</th><th>Banco</th><th>Resp.</th><th>Acerto</th><th>Sólido</th><th>Prioridade</th></tr>${linhas}</table></div>
  <p class="mut">Acertos frágeis (dúvida/chute): ${chu} de ${sol+chu}.</p></div>`}
function vPainel(){
  if(!log.length)return vFoco()+`<div class="card">Responda algumas questões para o painel aparecer.</div>`+vIncidencia();
  const ed=!!pn.ord,ord=pnOrdem(),itens=ord.map(i=>[i,PN_BOXES.find(b=>b[0]===i)]).map(([i,b])=>[i,b[1],b[2]()]).filter(x=>x[2]),
    barra=`<div class="row" style="justify-content:flex-end;margin-bottom:10px">${ed?'<button class="b s" onclick="pnPadrao()">Ordem padrão</button>':''}<button class="b ${ed?'':'s'}" onclick="pn.ord=!pn.ord;render()">${ed?'Concluir':'⇅ Reordenar boxes'}</button></div>`;
  return barra+itens.map(([id,nome,h],k)=>ed?`<div class="pnw"><div class="pnbar"><b>${esc(nome)}</b><span><button class="b s" ${k?'':'disabled'} onclick="pnMove('${id}',-1)" aria-label="Subir ${esc(nome)}">↑ Subir</button><button class="b s" ${k<itens.length-1?'':'disabled'} onclick="pnMove('${id}',1)" aria-label="Descer ${esc(nome)}">↓ Descer</button></span></div><div class="pnc">${h}</div></div>`:h).join('');
}
// ---- painel: contagens, evolução, pontos fracos e calendário ----
function periodo(ini,fim){const L=log.filter(l=>l.t>=ini&&l.t<fim);return {n:L.length,ok:L.filter(l=>l.ok).length}}
// ---- painel: visão geral, calendário, cobertura do banco, ritmo, confiança, fila de revisão e marcos ----
let pn={mes:0,dia:null,ord:false};
const addD=(t,n)=>{const x=new Date(t);x.setDate(x.getDate()+n);return +x};
const DSEM=['Seg','Ter','Qua','Qui','Sex','Sáb','Dom'];
function pnMes(d){pn.mes=Math.min(0,pn.mes+d);pn.dia=null;render()}
function pnDia(k){pn.dia=pn.dia===k?null:k;render()}
function diasLog(){const c={};log.forEach(l=>{const x=c[dKey(l.t)]??={n:0,ok:0,ms:0,q:[]};x.n++;if(l.ok)x.ok++;x.ms+=l.ms||0;x.q.push(l)});return c}
function sequencia(c){
  let atual=0,d=hoje0();if(!c[dKey(d)])d=addD(d,-1);
  while(c[dKey(d)]){atual++;d=addD(d,-1)}
  const ks=Object.keys(c).sort();let rec=0,run=0,prev=null;
  ks.forEach(k=>{const t=+new Date(k+'T00:00:00');run=prev!==null&&Math.round((t-prev)/DAY)===1?run+1:1;prev=t;if(run>rec)rec=run});
  return {atual,rec}}
const primeiras=()=>{const f={};log.slice().sort((a,b)=>a.t-b.t).forEach(l=>{if(!f[l.q])f[l.q]=l.t});return f};
function anel(v,max,txt,sub){
  const r=42,c=2*Math.PI*r,p=Math.min(1,max?v/max:0);
  return `<svg viewBox="0 0 100 100" width="104" height="104" role="img" aria-label="${txt}"><circle cx="50" cy="50" r="${r}" fill="none" stroke="var(--bd)" stroke-width="9"/><circle cx="50" cy="50" r="${r}" fill="none" stroke="${p>=1?'var(--ok)':'var(--pri)'}" stroke-width="9" stroke-linecap="round" stroke-dasharray="${c*p} ${c}" transform="rotate(-90 50 50)"/><text x="50" y="52" text-anchor="middle" font-size="22" font-weight="700" fill="var(--tx)" font-family="Sora,sans-serif">${txt}</text><text x="50" y="67" text-anchor="middle" font-size="8.5" fill="var(--mut)">${sub}</text></svg>`}
function vResumo(){
  const h=hoje0(),sg=segunda(),d=new Date(),m0=+new Date(d.getFullYear(),d.getMonth(),1),mp=+new Date(d.getFullYear(),d.getMonth()-1,1),F=9e15;
  const it=[['Esta semana',periodo(sg,F),'semana passada: '+periodo(sg-7*DAY,sg).n],['Este mês',periodo(m0,F),'mês passado: '+periodo(mp,m0).n]];
  const hj=periodo(h,F),ont=periodo(h-DAY,h),meta=cfg.diario||20,c=diasLog(),sq=sequencia(c),f=primeiras(),novasHoje=Object.values(f).filter(t=>t>=h).length;
  const geral=periodo(0,F);
  return `<div class="card"><h2>Visão geral</h2><div class="hero"><div class="hr1">${anel(hj.n,meta,hj.n,'de '+meta+' hoje')}<div><b>${hj.n>=meta?'Meta do dia batida!':'Faltam '+(meta-hj.n)+' para a meta'}</b><div class="mut">${hj.n?pct(hj.ok,hj.n)+'% de acerto · ':''}ontem: ${ont.n}<br>${novasHoje} inéditas hoje</div></div></div>
  <div class="rsm" style="flex:1;min-width:260px">${it.map(([t,x,c2])=>`<div class="kpi"><span class="mut">${t}</span><b>${x.n}</b><span class="mut">${x.n?pct(x.ok,x.n)+'% de acerto · ':''}${c2}</span></div>`).join('')}
  <div class="kpi"><span class="mut">Sequência</span><b>${sq.atual} <small style="font:600 .8rem var(--fb)">${sq.atual===1?'dia':'dias'}</small></b><span class="mut">recorde: ${sq.rec}</span></div>
  <div class="kpi"><span class="mut">Acerto geral</span><b>${pct(geral.ok,geral.n)}%</b><span class="mut">${geral.n} respostas</span></div></div></div></div>`}
function vCalendario(){
  const c=diasLog(),h=new Date(),ref=new Date(h.getFullYear(),h.getMonth()+pn.mes,1),mk=ref.getMonth(),dow=(ref.getDay()+6)%7,nd=new Date(ref.getFullYear(),mk+1,0).getDate(),meta=cfg.diario||20,hk=dKey(Date.now());
  let dias=0,qs=0,ok=0,batidas=0;const cells=[];
  for(let i=0;i<dow;i++)cells.push('<i class="cd vz"></i>');
  for(let d=1;d<=nd;d++){const dt=new Date(ref.getFullYear(),mk,d),k=dKey(dt),x=c[k],n=x?x.n:0,fut=+dt>Date.now();
    if(n){dias++;qs+=n;ok+=x.ok;if(n>=meta)batidas++}
    const lv=n>=meta?'l3':n>=meta/2?'l2':n?'l1':'';
    cells.push(`<button type="button" class="cd ${lv} ${k===hk?'hj':''} ${pn.dia===k?'sel':''}" ${fut?'disabled':''} onclick="pnDia('${k}')" aria-label="${dt.toLocaleDateString('pt-BR')}: ${n} questões"><span>${d}</span>${n?`<small>${n}</small>`:''}</button>`)}
  const sel=pn.dia&&c[pn.dia];let det='';
  if(pn.dia){const dt=new Date(pn.dia+'T00:00:00'),tt=dt.toLocaleDateString('pt-BR',{weekday:'long',day:'2-digit',month:'long'});
    if(sel){const A={};sel.q.forEach(l=>{const q=QID[l.q];if(q){const a=AREA_BY[q._a].nome;(A[a]??={n:0,ok:0}).n++;if(l.ok)A[a].ok++}});
      det=`<div class="iab" style="margin-top:12px"><div class="kick">${esc(tt)}</div><b>${sel.n} questões</b> · ${pct(sel.ok,sel.n)}% de acerto${sel.ms?` · ~${Math.round(sel.ms/sel.n/1000)} s por questão`:''}<div style="margin-top:6px">${Object.entries(A).sort((a,b)=>b[1].n-a[1].n).map(([a,x])=>`<span class="tag">${esc(a)} · ${x.ok}/${x.n}</span>`).join('')}</div></div>`}
    else det=`<div class="iab" style="margin-top:12px"><div class="kick">${esc(tt)}</div><span class="mut">Nenhuma questão neste dia.</span></div>`}
  const mes=ref.toLocaleDateString('pt-BR',{month:'long',year:'numeric'});
  return `<div class="card"><div class="row" style="justify-content:space-between"><h2 style="margin:0">Calendário de estudo</h2><div class="row" style="gap:4px"><button class="b s calb" onclick="pnMes(-1)" aria-label="Mês anterior">‹</button><b style="min-width:9.5em;text-align:center;text-transform:capitalize">${mes}</b><button class="b s calb" ${pn.mes>=0?'disabled':''} onclick="pnMes(1)" aria-label="Próximo mês">›</button></div></div>
  <p class="mut" style="margin:6px 0 12px"><b style="color:var(--tx)">${dias}</b> ${dias===1?'dia estudado':'dias estudados'} · <b style="color:var(--tx)">${qs}</b> questões${qs?' · '+pct(ok,qs)+'% de acerto':''} · ${batidas} ${batidas===1?'dia':'dias'} com a meta de ${meta}</p>
  <div class="cal">${DSEM.map(s=>`<div class="dw">${s}</div>`).join('')}${cells.join('')}</div>
  <div class="row mut" style="gap:12px;margin-top:10px;font-size:.78rem"><span><i class="lg"></i> estudou</span><span><i class="lg l2"></i> metade da meta</span><span><i class="lg l3"></i> meta batida</span></div>${det}</div>`}
function vCobertura(){
  const U={};log.forEach(l=>U[l.q]=l);const com=Q.filter(q=>q.gab),tot=com.length,vis=com.filter(q=>U[q.id]),ok=vis.filter(q=>U[q.id].ok).length,er=vis.length-ok,nov=tot-vis.length;
  const f=primeiras(),h14=Date.now()-14*DAY,r14=Object.values(f).filter(t=>t>=h14).length/14;
  const prev=nov&&r14>0?new Date(Date.now()+nov/r14*DAY).toLocaleDateString('pt-BR',{day:'2-digit',month:'short',year:'numeric'}).replace('.',''):'';
  const A={};com.forEach(q=>{const x=A[q._a]??={t:0,v:0};x.t++;if(U[q.id])x.v++});
  const rows=Object.entries(A).sort((a,b)=>(b[1].t-b[1].v)-(a[1].t-a[1].v)).map(([id,x])=>`<tr><td>${AREA_BY[id].nome}</td><td style="min-width:110px">${barra(pct(x.v,x.t),'')}</td><td style="text-align:right;white-space:nowrap"><b>${x.t-x.v}</b> <span class="mut">novas de ${x.t}</span></td><td style="text-align:right"><button class="b s" style="padding:3px 10px;font-size:.8rem" ${x.t-x.v?'':'disabled'} onclick="novasArea('${id}')">Fazer</button></td></tr>`).join('');
  return `<div class="card"><h2>Cobertura do banco</h2><p class="mut">Seu foco: ver o máximo de questões diferentes. Você já viu <b style="color:var(--tx)">${vis.length}</b> de ${tot} (${pct(vis.length,tot)}%).</p>
  <div class="seg3" title="certas · erradas · inéditas"><i style="width:${pct(ok,tot)}%;background:var(--ok)"></i><i style="width:${pct(er,tot)}%;background:var(--bad)"></i></div>
  <div class="row mut" style="gap:14px;margin:8px 0 12px;font-size:.82rem"><span><i class="lg" style="background:var(--ok)"></i> certas na última vez ${ok}</span><span><i class="lg" style="background:var(--bad)"></i> erradas ${er}</span><span><i class="lg" style="background:var(--bd)"></i> inéditas ${nov}</span></div>
  ${nov?`<p class="ponto" style="margin:0 0 12px">Ritmo dos últimos 14 dias: <b>${r14.toFixed(1)}</b> inéditas por dia${prev?` → no ritmo atual você termina as inéditas em <b>${prev}</b>`:' (resolva algumas para ver a previsão)'}.</p>`:'<p class="ponto" style="margin:0 0 12px">Você já viu todas as questões do banco.</p>'}
  <div class="tw"><table><tr><th>Área</th><th>Vistas</th><th style="text-align:right">Restam</th><th></th></tr>${rows}</table></div></div>`}
function novasAreaOrig(id){const U=new Set(log.map(l=>l.q)),c=embaralha(Q.filter(q=>q.gab&&q._a===id&&!U.has(q.id)));iniciar(c.slice(0,cfg.diario||20).map(q=>q.id),'estudo')}
function revisarVencidas(){const now=Date.now(),U={};log.forEach(l=>U[l.q]=l);
  const c=Q.filter(q=>q.gab&&U[q.id]&&!U[q.id].ok&&srs[q.id]&&srs[q.id].due<=now).sort((a,b)=>srs[a.id].due-srs[b.id].due);
  if(!c.length){toast('Nenhuma errada vencida agora.');return}iniciar(c.slice(0,cfg.diario||20).map(q=>q.id),'erros')}
function vFila(){
  const now=Date.now(),U={};log.forEach(l=>U[l.q]=l);
  const err=Q.filter(q=>q.gab&&U[q.id]&&!U[q.id].ok&&srs[q.id]),venc=err.filter(q=>srs[q.id].due<=now).length,sem=err.filter(q=>srs[q.id].due>now&&srs[q.id].due<=now+7*DAY).length;
  const dueC=Q.filter(q=>q.gab&&U[q.id]&&U[q.id].ok&&srs[q.id]&&srs[q.id].due<=now).length;
  return `<div class="card"><h2>Fila de revisão</h2><p class="mut">Questões inéditas têm prioridade. As erradas voltam depois de ${ERRO_D} dias e as certas só depois de ${INTERV[0]} dias ou mais.</p>
  <div class="rsm"><div class="kpi"><span class="mut">Erradas para rever</span><b style="color:${venc?'var(--bad)':'var(--tx)'}">${venc}</b><span class="mut">vencidas agora</span></div><div class="kpi"><span class="mut">Próximos 7 dias</span><b>${sem}</b><span class="mut">erradas vencendo</span></div><div class="kpi"><span class="mut">Certas vencidas</span><b>${dueC}</b><span class="mut">revisão opcional</span></div><div class="kpi"><span class="mut">Total erradas</span><b>${err.length}</b><span class="mut">na última resposta</span></div></div>
  <p class="row" style="margin-top:12px"><button class="b" ${venc?'':'disabled'} onclick="revisarVencidas()">Revisar erradas vencidas</button><span class="mut">até ${cfg.diario||20} questões, as mais antigas primeiro</span></p></div>`}
function vConfianca(){
  const C={certeza:{n:0,ok:0},duvida:{n:0,ok:0},chute:{n:0,ok:0}};log.forEach(l=>{const x=C[l.conf];if(x){x.n++;if(l.ok)x.ok++}});
  const nm={certeza:'Certeza',duvida:'Dúvida',chute:'Chute'},tot=Object.values(C).reduce((a,b)=>a+b.n,0);if(!tot)return '';
  const ac=k=>pct(C[k].ok,C[k].n);let dica='';
  if(C.certeza.n>=8&&ac('certeza')<85)dica=`Quando você marca <b>certeza</b> acerta só ${ac('certeza')}%: há superconfiança em alguns temas. Vale revisar os erros marcados com certeza.`;
  else if(C.chute.n>=8&&ac('chute')>=55)dica=`Seus chutes acertam ${ac('chute')}%: você sabe mais do que acha. Vale arriscar com mais confiança.`;
  else if(C.certeza.n>=8)dica=`Sua confiança está bem calibrada: certeza acerta ${ac('certeza')}%.`;
  return `<div class="card"><h2>Calibração da confiança</h2><p class="mut">Mostra se o que você acha que sabe bate com o que você acerta.</p><div class="tw"><table>${Object.keys(C).map(k=>`<tr><td>${nm[k]}</td><td>${C[k].n}</td><td style="min-width:140px">${C[k].n?ac(k)+'%'+barra(ac(k),corAc(ac(k))):'—'}</td></tr>`).join('')}</table></div>${dica?`<p class="ponto" style="margin-bottom:0">${dica}</p>`:''}</div>`}
function vRitmo(){
  const W=DSEM.map(()=>({n:0,ok:0,ms:0}));log.forEach(l=>{const w=W[(new Date(l.t).getDay()+6)%7];w.n++;if(l.ok)w.ok++;w.ms+=l.ms||0});
  const mx=Math.max(1,...W.map(w=>w.n)),melhor=W.reduce((b,w,i)=>w.n>=5&&(b<0||w.ok/w.n>W[b].ok/W[b].n)?i:b,-1);
  const T={ok:{n:0,ms:0},er:{n:0,ms:0}};log.forEach(l=>{if(!l.ms)return;const x=l.ok?T.ok:T.er;x.n++;x.ms+=Math.min(l.ms,300000)});
  const sec=x=>x.n?Math.round(x.ms/x.n/1000)+' s':'—';
  return `<div class="card"><h2>Ritmo e tempo</h2><p class="mut">Questões por dia da semana (a barra) e o acerto em cada um.</p>
  <div class="wk">${W.map((w,i)=>`<div class="wkc"><span class="mut" style="font-size:.72rem">${w.n?pct(w.ok,w.n)+'%':''}</span><div class="wkb"><i style="height:${w.n/mx*100}%" class="${i===melhor?'best':''}"></i></div><b style="font-size:.78rem">${DSEM[i]}</b><span class="mut" style="font-size:.72rem">${w.n}</span></div>`).join('')}</div>
  <div class="rsm" style="margin-top:12px"><div class="kpi"><span class="mut">Tempo ao acertar</span><b>${sec(T.ok)}</b><span class="mut">média por questão</span></div><div class="kpi"><span class="mut">Tempo ao errar</span><b>${sec(T.er)}</b><span class="mut">média por questão</span></div>${melhor>=0?`<div class="kpi"><span class="mut">Melhor dia</span><b>${DSEM[melhor]}</b><span class="mut">${pct(W[melhor].ok,W[melhor].n)}% de acerto</span></div>`:''}</div></div>`}
function vMarcos(){
  const tot=log.length,sq=sequencia(diasLog()),vis=new Set(log.map(l=>l.q)).size,cob=pct(vis,Q.filter(q=>q.gab).length);
  const M=[['100 questões',tot,100],['250 questões',tot,250],['500 questões',tot,500],['1000 questões',tot,1000],['Sequência de 3 dias',sq.rec,3],['Sequência de 7 dias',sq.rec,7],['Sequência de 30 dias',sq.rec,30],['25% do banco visto',cob,25],['50% do banco visto',cob,50],['75% do banco visto',cob,75],['100% do banco visto',cob,100]];
  return `<div class="card"><h2>Marcos</h2><div class="marcos">${M.map(([n,v,m])=>`<span class="marco ${v>=m?'on':''}" title="${v>=m?'Conquistado':Math.min(v,m)+' de '+m}">${v>=m?'★':'☆'} ${n}</span>`).join('')}</div></div>`}

let ev={g:'d',dif:''};
const EVG={d:{n:30,nome:'Diária',un:'dias'},w:{n:12,nome:'Semanal',un:'semanas'},m:{n:12,nome:'Mensal',un:'meses'}};
function evBuckets(){
  const {g}=ev,N=EVG[g].n,out=[],now=new Date();
  for(let i=N-1;i>=0;i--){
    let ini,fim,lb;
    if(g==='d'){const x=new Date(now.getFullYear(),now.getMonth(),now.getDate()-i);ini=+x;fim=+new Date(x.getFullYear(),x.getMonth(),x.getDate()+1);lb=x.toLocaleDateString('pt-BR',{day:'2-digit',month:'2-digit'})}
    else if(g==='w'){const x=new Date(segunda()-i*7*DAY);ini=+x;fim=+new Date(x.getFullYear(),x.getMonth(),x.getDate()+7);lb=x.toLocaleDateString('pt-BR',{day:'2-digit',month:'2-digit'})}
    else{const x=new Date(now.getFullYear(),now.getMonth()-i,1);ini=+x;fim=+new Date(x.getFullYear(),x.getMonth()+1,1);lb=x.toLocaleDateString('pt-BR',{month:'short',year:'2-digit'}).replace('.','')}
    out.push({ini,fim,lb,n:0,ok:0});
  }
  log.forEach(l=>{const q=QID[l.q];if(!q||(ev.dif&&q._d!==ev.dif))return;const b=out.find(b=>l.t>=b.ini&&l.t<b.fim);if(b){b.n++;if(l.ok)b.ok++}});
  return out;
}
function evInfo(i){const b=ev.B[i],e=$('#evinfo');if(!e)return;
  const per=ev.g==='d'?b.lb:ev.g==='w'?'semana de '+b.lb:b.lb;
  e.textContent=b.n?`${per}: ${b.ok}/${b.n} certas (${pct(b.ok,b.n)}%)`:`${per}: sem questões`}
function evSet(k,v){ev[k]=v;render()}
function vEvolucao(){
  const B=ev.B=evBuckets(),w=640,h=190,pl=30,pr=10,pt=14,pb=34,bh=34,ch=h-pt-pb-bh,N=B.length;
  const x=i=>pl+(N>1?i/(N-1):.5)*(w-pl-pr),y=v=>pt+(1-v/100)*ch,mx=Math.max(1,...B.map(b=>b.n));
  const meta=ev.dif?DIF[ev.dif].meta:60,pts=B.map((b,i)=>b.n?[x(i),y(pct(b.ok,b.n)),i]:null).filter(Boolean);
  const passo=Math.ceil(N/6),tot=B.reduce((a,b)=>a+b.n,0);
  const bw=Math.max(3,(w-pl-pr)/N-4);
  const svg=`<svg viewBox="0 0 ${w} ${h}" style="width:100%" role="img" aria-label="Evolução do percentual de acerto">
   ${[0,50,100].map(v=>`<line x1="${pl}" x2="${w-pr}" y1="${y(v)}" y2="${y(v)}" stroke="var(--bd)" stroke-width="1"/><text x="${pl-5}" y="${y(v)+3}" text-anchor="end" font-size="9" fill="var(--mut)">${v}%</text>`).join('')}
   <line x1="${pl}" x2="${w-pr}" y1="${y(meta)}" y2="${y(meta)}" stroke="var(--warn)" stroke-dasharray="4"/><text x="${w-pr}" y="${y(meta)-4}" text-anchor="end" font-size="9" fill="var(--warn)">${ev.dif?'sua meta':'corte'} ${meta}%</text>
   ${B.map((b,i)=>b.n?`<rect x="${x(i)-bw/2}" y="${h-pb-b.n/mx*bh}" width="${bw}" height="${b.n/mx*bh}" rx="2" fill="var(--pri)" opacity=".28"/>`:'').join('')}
   ${pts.length>1?`<polyline fill="none" stroke="var(--pri)" stroke-width="2" stroke-linejoin="round" points="${pts.map(p=>p[0]+','+p[1]).join(' ')}"/>`:''}
   ${pts.map(p=>`<circle cx="${p[0]}" cy="${p[1]}" r="4" fill="var(--pri)" stroke="var(--card)" stroke-width="2"/>`).join('')}
   ${B.map((b,i)=>i%passo===0||i===N-1?`<text x="${x(i)}" y="${h-pb+14}" text-anchor="middle" font-size="9" fill="var(--mut)">${b.lb}</text>`:'').join('')}
   ${B.map((b,i)=>`<rect x="${x(i)-(w-pl-pr)/N/2}" y="${pt}" width="${(w-pl-pr)/N}" height="${h-pt-pb+4}" fill="transparent" style="cursor:pointer" onmouseover="evInfo(${i})" onclick="evInfo(${i})"><title>${b.lb}: ${b.n?b.ok+'/'+b.n+' ('+pct(b.ok,b.n)+'%)':'sem questões'}</title></rect>`).join('')}</svg>`;
  const btn=(k,o,cur)=>Object.entries(o).map(([v,n])=>`<button class="${cur===v?'on':''}" onclick="evSet('${k}','${v}')">${n}</button>`).join('');
  return `<div class="card"><h2>Evolução do acerto</h2>
   <div class="row" style="justify-content:space-between;margin-bottom:10px"><div class="seg" role="group" aria-label="Período">${btn('g',{d:'Diária',w:'Semanal',m:'Mensal'},ev.g)}</div><div class="seg" role="group" aria-label="Dificuldade">${btn('dif',{'':'Todas',f:'Fáceis',m:'Médias',d:'Difíceis'},ev.dif)}</div></div>
   ${tot?svg:'<p class="mut">Sem respostas neste filtro nos últimos '+EVG[ev.g].n+' '+EVG[ev.g].un+'.</p>'}
   <p class="mut" id="evinfo" style="min-height:1.4em;margin:6px 0 0">Linha = % de acerto; barras claras = nº de questões. Toque num período para ver o detalhe. Últimos ${EVG[ev.g].n} ${EVG[ev.g].un}.</p></div>`;
}
// Temas com mais erro (pelo menos 3 respostas), com atalho para treinar.
function vReforcar(){
  const T=temas().filter(x=>x.n>=3).sort((a,b)=>b.erro-a.erro).slice(0,5);if(!T.length)return '';
  return `<div class="card"><h2>Temas para reforçar</h2><p class="mut">Maior erro ponderado (fáceis pesam mais), com pelo menos 3 respostas.</p><div class="tw"><table>${T.map(x=>`<tr><td>${esc(x.t)}</td><td>${Math.round(x.erro*100)}% de erro</td><td>${x.n} resp.</td><td style="text-align:right"><button class="b s" style="padding:4px 12px" onclick="iniciar(questoesTema(${JSON.stringify(x.t).replace(/"/g,'&quot;')}),'estudo')">Treinar</button></td></tr>`).join('')}</table></div></div>`;
}
function vDificuldade(){
  const D={f:{n:0,ok:0},m:{n:0,ok:0},d:{n:0,ok:0}};
  log.forEach(l=>{const q=QID[l.q];if(!q?._d)return;const x=D[q._d];x.n++;if(l.ok)x.ok++});
  const nb={f:0,m:0,d:0};Q.forEach(q=>{if(q._d)nb[q._d]++});
  const alerta=D.f.n>=5&&pct(D.f.ok,D.f.n)<90?`<p class="ponto">Você está acertando ${pct(D.f.ok,D.f.n)}% das fáceis (meta ${DIF.f.meta}%). Errar fácil custa mais caro: priorize rever essas.</p>`:'';
  return `<div class="card"><h2>Desempenho por dificuldade</h2><p class="mut">A linha marca a sua meta para cada dificuldade.</p>
  <div class="tw"><table><tr><th>Nível</th><th>Banco</th><th>Resp.</th><th>Seu acerto</th><th>Meta</th></tr>${Object.entries(DIF).map(([k,v])=>{const x=D[k],a=pct(x.ok,x.n);
   return `<tr><td><span class="dif ${k}"><i></i>${v.nome}</span></td><td>${nb[k]}</td><td>${x.n}</td><td style="min-width:130px">${x.n?`${a}%${barra(a,a>=v.meta?'g':a>=v.meta-15?'w':'r',v.meta)}`:'—'}</td><td>${v.meta}%</td></tr>`}).join('')}</table></div>${alerta}</div>`;
}
function vSub(id){
  const bl=Q.filter(q=>q._a===id),out=DIMS.map(([d,nome])=>{
    const c={},m={};bl.forEach(q=>q._x[d].forEach(v=>c[v]=(c[v]||0)+1));
    log.forEach(l=>{const q=QID[l.q];if(!q||q._a!==id)return;q._x[d].forEach(v=>{const x=m[v]??={n:0,ok:0};x.n++;if(l.ok)x.ok++})});
    const rows=Object.entries(c).sort((a,b)=>b[1]-a[1]).map(([v,n])=>{const x=m[v];return `<tr><td>${esc(v)}</td><td>${n}</td><td>${x?x.n:0}</td><td>${x?pct(x.ok,x.n)+'%':'—'}</td></tr>`}).join('');
    return rows?`<h3 style="margin-top:14px">${nome}</h3><div class="tw"><table><tr><th>Item</th><th>No banco</th><th>Resp.</th><th>Acerto</th></tr>${rows}</table></div>`:''}).join('');
  return `<div class="card"><h2>${AREA_BY[id].nome}: temas e subtemas</h2>${out}</div>`;
}
function vIncidencia(){
  const S=statsPor(q=>q._a),tot=Q.length||1;
  return `<div class="card"><h2>Incidência no banco</h2><p class="mut">Quanto cada área aparece nas ${tot} questões cadastradas (base do peso, editável em Config).</p><div class="tw"><table>${Object.entries(S).sort((a,b)=>b[1].banco-a[1].banco).map(([id,s])=>`<tr><td>${AREA_BY[id].nome}</td><td>${s.banco}</td><td style="width:40%">${barra(s.banco/tot*100*3)}</td><td>${pct(s.banco,tot)}%</td></tr>`).join('')}</table></div></div>`;
}
function evolucao(){
  const W={};log.forEach(l=>{const w=+new Date(wkKey(l.t)+'T00:00:00');const x=W[w]??={n:0,ok:0};x.n++;if(l.ok)x.ok++});
  const ks=Object.keys(W).sort((a,b)=>a-b);if(ks.length<1)return '<p class="mut">Sem dados.</p>';
  const w=600,h=150,pad=28,y=v=>h-pad-v*(h-2*pad),pts=ks.map((k,i)=>[pad+(ks.length>1?i/(ks.length-1):0.5)*(w-2*pad),y(W[k].ok/W[k].n),W[k],k]);
  return `<svg viewBox="0 0 ${w} ${h}" style="width:100%"><line x1="${pad}" x2="${w-pad}" y1="${y(0.6)}" y2="${y(0.6)}" stroke="var(--warn)" stroke-dasharray="4"/><text x="${w-pad}" y="${y(0.6)+12}" text-anchor="end" font-size="10" fill="var(--warn)">60% (corte)</text>
  <polyline fill="none" stroke="var(--pri)" stroke-width="2.5" points="${pts.map(p=>p[0]+','+p[1]).join(' ')}"/>
  ${pts.map(p=>`<circle cx="${p[0]}" cy="${p[1]}" r="4" fill="var(--pri)"/><text x="${p[0]}" y="${p[1]-9}" text-anchor="middle" font-size="10" fill="var(--tx)">${pct(p[2].ok,p[2].n)}%</text><text x="${p[0]}" y="${h-8}" text-anchor="middle" font-size="9" fill="var(--mut)">${new Date(+p[3]).toLocaleDateString('pt-BR',{day:'2-digit',month:'2-digit'})}</text>`).join('')}</svg>`;
}

// ===== aba Banco (app): igual ao Notion — todas as questões numeradas, em toggle =====
let bq='',bf={a:'',d:'',s:'',c:'',p:''},bAbertos=new Set(),bLim=150;
const recente=q=>q.origem==='extensao'&&q.chegou&&Date.now()-Date.parse(q.chegou)<7*864e5;
// ordem do Banco: número do Notion decrescente (últimas em cima); sem número no fim
const bOrdena=L=>L.slice().sort((a,b)=>(a.n==null)-(b.n==null)||(a.n==null?0:b.n-a.n));
function comentAlt(q,l){
  const c=q.curso&&q.curso.coment&&q.curso.coment[l],k=q.coment&&q.coment[l];
  if(!c&&!k)return'';
  return `<div class="cmw">${c?`<div class="mut md cm cmc"><span class="src">Curso</span>${md(c)}</div>`:''}${k?`<div class="mut md cm cmk"><span class="src">Claude</span>${md(k)}</div>`:''}</div>`;
}
function cursoBloco(q){
  const c=q.curso;if(!c)return prDadosBloco(q)+prTagsBloco(q);
  const sec=Object.entries(c.secoes||{}).map(([k,v])=>[k,(v||[]).filter(t=>!/^\s*(?:📊|Acerto dos alunos:|Alternativas marcadas:|Tempo:|Dados do site\s*$)/i.test(t))]).filter(([k,v])=>v&&v.length&&!/alternativ/i.test(k));
  if(!c.ponto&&!sec.length)return prDadosBloco(q)+prTagsBloco(q);
  return `<div class="ponto md pcurso"><div class="kick">Ponto de ensino · Curso (PersonalRad)</div>${c.ponto?md(c.ponto):''}${sec.map(([k,v])=>`<div class="kick" style="margin-top:8px">${esc(k)}</div>${md(v.join('\n\n'))}`).join('')}</div>${prDadosBloco(q)}${prTagsBloco(q)}`;
}
function bStatus(q,ult){const l=ult[q.id];return l?(l.ok?'<span class="bok">✓</span>':'<span class="bbad">✗</span>'):'<span class="mut">·</span>'}
function prAcertoBloco(q){const ac=acertoPR(q),n=prStats(q).respostas;return ac==null?'':`<span class="mut" style="font-size:.82rem"> · acerto dos alunos ${ac.toLocaleString('pt-BR',{maximumFractionDigits:2})}%${n!=null?' ('+n+')':''}</span>`}
function bCorpo(q){
  const ult={};log.forEach(l=>ult[l.q]=l);const r=ult[q.id];
  const imgs=galeria(q,'q'),imgsC=galeria(q,'c');
  const alts=qAlternativas(q,{r,fb:true,leitura:true});
  return `<div class="bc">
    <div class="mut" style="font-size:.82rem">${esc([AREA_BY[q._a].nome,...(q.cl||[])].join(' › '))}${q.classif?'':' · <b>ainda sem classificação</b>'}${prProvaBloco(q)}${prAvisoBloco(q)}</div>
    ${q.tags.length?`<div style="margin-top:4px">${q.tags.filter(t=>!isMeta(t)).map(t=>`<span class="tag">${esc(t)}</span>`).join('')}</div>`:''}
    <div class="row">${qDificuldade(q)}<span class="mut">${r?'Feita · '+(r.ok?'acertou':'errou'):'Não feita'}</span></div>
    ${qEnunciado(q,imgs)}${alts}
    <p style="margin:8px 0"><b>Gabarito: ${q.gab||'—'}</b>${prAcertoBloco(q)}${r?` · <span class="mut">sua última resposta: ${r.e||'?'} (${r.ok?'acertou':'errou'}, ${r.conf||''})</span>`:''}</p>
    ${cursoBloco(q)}${claudeMdBloco(q)}${pontoDe(q)?`<div class="ponto md"><div class="kick">CCQ · Claude</div>${md(pontoDe(q))}</div>`:''}<div class="imgs">${imgsC}</div>
    <div class="row" style="margin-top:8px"><span class="mut" style="font-size:.8rem">${q.chegou?'chegou em '+new Date(q.chegou).toLocaleDateString('pt-BR'):''}${q.origem==='extensao'?' pela extensão':''}</span></div>
  </div>`;
}
function bTog(id,el){
  if(!el.isConnected)return; // ignora eventos de nós substituídos por render/sincronização
  if(el.open){if(!el.querySelector('.bc'))el.insertAdjacentHTML('beforeend',bCorpo(QID[id]));bAbertos.add(id)}
  else{bAbertos.delete(id);const c=el.querySelector('.bc');if(c)c.remove()}
}
async function bBaixar(){const el=$('#b_dl');if(el)el.disabled=true;
  const n=await BCBR.baixarTudo((i,t)=>{const e=$('#b_dl');if(e)e.textContent=`Baixando imagens… ${i}/${t}`},typeof ofImagensNotas==='function'?ofImagensNotas():[]);
  toast(`${n} imagens guardadas neste aparelho`);const e=$('#b_dl');if(e){e.disabled=false;e.textContent='Baixar imagens para offline'}}
function vBanco(){
  const n=norm(bq),ult={};log.forEach(l=>ult[l.q]=l);
  const L=bOrdena(Q.filter(q=>(!n||norm((q.n??'')+' '+q.enunciado+' '+q.tags.join(' ')+' '+(q.cl||[]).join(' ')).includes(n))
    &&(!bf.a||q._a===bf.a)&&(!bf.d||q._d===bf.d)
    &&(!bf.s||(bf.s==='nao'?!ult[q.id]:bf.s==='ok'?ult[q.id]&&ult[q.id].ok:ult[q.id]&&!ult[q.id].ok))
    &&(!bf.c||(bf.c==='sem'?!q.classif:recente(q)))&&(!bf.p||foCBR(q))));
  const sg=Q.filter(q=>!q.gab).length,semc=Q.filter(q=>!q.classif).length,nov=Q.filter(recente).length,feitas=Q.filter(q=>ult[q.id]).length;
  const sel=(id,k,ops)=>`<select id="${id}" onchange="bf.${k}=this.value;bLim=150;render()">${ops.map(([v,t])=>`<option value="${v}" ${bf[k]===v?'selected':''}>${t}</option>`).join('')}</select>`;
  const linhas=L.slice(0,bLim).map(q=>`<details class="bq" data-qid="${q.id}" ${bAbertos.has(q.id)?'open':''} ontoggle="bTog('${q.id}',this)"><summary>
      <span class="bs">${bStatus(q,ult)}</span>
      <span class="bm"><span class="be"><b>Questão ${q.n??'—'}</b> · ${esc(q.enunciado.slice(0,130))}${q.enunciado.length>130?'…':''} ${q._d?' · '+qDificuldade(q):''}</span>
      <span class="bl"><span class="ba">${AREA_BY[q._a].nome}</span>${q.classif?'':'<span class="tag">sem classificação</span>'}${q.tags.length?q.tags.filter(t=>!isMeta(t)).slice(0,4).map(t=>`<span class="tag">${esc(t)}</span>`).join(''):''}${q.imgs&&q.imgs.length?'<span class="tag">🖼 '+q.imgs.length+'</span>':''}${recente(q)?'<span class="nova">nova</span>':''}${q.gab?'':'<span class="tag">sem gabarito</span>'}</span></span>
    </summary>${bAbertos.has(q.id)?bCorpo(q):''}</details>`).join('');
  return `<div class="card"><h2>Banco (${Q.length} questões)</h2>
  <p class="mut">${feitas} feitas · ${semc} sem classificação · ${sg} sem gabarito (não entram nos estudos) · ${nov} novas nos últimos 7 dias</p>
  <div class="row bfil"><input id="b_q" placeholder="Buscar por número, texto ou tag" value="${esc(bq)}" onchange="bq=this.value;bLim=150;render()" style="flex:1;min-width:180px">
   ${sel('b_p','p',[['','Todas as provas'],['cbr','Só CBR']])}
   ${sel('b_a','a',[['','Todas as áreas'],...AREAS.map(a=>[a.id,a.nome]),['sem','Sem área']])}
   ${sel('b_d','d',[['','Todas as dificuldades'],['f','Fácil'],['m','Média'],['d','Difícil']])}
   ${sel('b_s','s',[['','Feitas e não feitas'],['nao','Não feitas'],['ok','Acertei'],['err','Errei']])}
   ${sel('b_c','c',[['','Todas'],['sem','Sem classificação'],['novas','Novas (7 dias)']])}</div>
  <p class="mut">${L.length} questões</p>
  <div class="blist">${linhas}</div>
  ${L.length>bLim?`<p><button class="b s" onclick="bLim+=300;render()">Mostrar mais (${L.length-bLim} restantes)</button> <button class="b s" onclick="bLim=1e9;render()">Mostrar todas</button></p>`:''}
  <div class="row" style="margin-top:14px"><button class="b s" id="b_dl" onclick="bBaixar()">Baixar imagens para offline</button><button class="b s" onclick="BCBR.config()">Chaves deste aparelho</button></div></div>`;
}

// ===== comentário novo do Claude (modelo "B didático", gerado pelo Gemini à noite ou pelo botão) =====
function claudeMdBloco(q){
  if(!q.claudeMd)return'';
  const P=iaParse(q.claudeMd);
  return `<div class="ponto md pclaude"><div class="kick">Comentário do Claude</div>${md(P.rest)}${P.fl?`<div class="row" style="margin-top:6px"><button class="b s" onclick="mdFlash('${q.id}')">+ virar flashcard</button></div>`:''}</div>`;
}
function mdFlash(id){const q=QID[id],P=iaParse(q.claudeMd||'');if(!P.fl)return;const f=P.fl[0],v=P.fl[1];
  if(cards.some(c=>!c.x&&c.f===f&&c.v===v)){toast('Esse flashcard já existe.');return}
  const c={id:'c'+Date.now().toString(36),f,v,tg:tagStr(q),u:Date.now()};cards.push(c);persist('c:'+hk(c.id,32));toast('Flashcard criado')}
const MODELO_COMENT=`Seções, nesta ordem (markdown, português, didático, explicando o PORQUÊ; não repetir o comentário do curso):
**🔑 Conceito-chave** (2–3 frases) · **🧩 Entenda o raciocínio** (2–4 tópicos; em questão fácil, 1–2 ou omitir) · **🖼️ Na imagem** (só se houver imagem: onde olhar e o que ver) · **🩻 Diferenciais** (só se for diagnóstico: tabela "Diagnóstico | o que separa", 2–3 linhas) · **🎯 Como acertar** · **⚠️ Pegadinha** · **⭐ Para a prova** (1 linha). Última linha: FLASH: pergunta curta :: resposta curta. ~80 palavras (fácil) a ~150 (difícil). Não invente números nem referências.`;
function promptIA(q){
  const r=sess&&sess.resp&&sess.resp[q.id];const errou=r&&!r.ok&&r.esc;
  const cur=q.curso||{};
  return `Você é professor de radiologia preparando um residente para a prova de título do CBR. Escreva o comentário desta questão.
${errou?`O aluno marcou ${r.esc} (errado). COMECE com a seção **❌ Por que você errou**: explique o raciocínio que leva à ${r.esc} e onde ele quebra (2–3 frases).\n`:''}${MODELO_COMENT}
Dificuldade: ${q._d?DIF[q._d].nome:'?'}.

Questão: ${q.enunciado.slice(0,1500)}
${Object.entries(q.alts).map(([l,t])=>l+') '+t.slice(0,300)).join('\n')}
Gabarito: ${q.gab}
Comentário do curso (não repetir): ${JSON.stringify(cur.coment||{}).slice(0,1500)}
Ponto de ensino do curso: ${String(cur.ponto||'').slice(0,600)}`;
}

// ===== minivisualizador de imagens: uma por vez, miniaturas, setas; clique abre o zoom de sempre =====
const gIdx={},gLeg={};
function galLista(q,t){const L=(t==='c'?q.imgsCom:q.imgs)||[],G=(t==='c'?q.legendasCom:q.legendas)||[];return L.map((u,i)=>({u,leg:G[i]||''})).filter(x=>imgSrc(x.u))}
function galInner(q,t){
  const L=galLista(q,t),k=q.id+'_'+t;if(!L.length)return'';
  let i=gIdx[k]||0;if(i>=L.length)i=0;const x=L[i],n=L.length;
  return `<div class="galm">${n>1?`<button class="galb" aria-label="Imagem anterior" onclick="galVai('${q.id}','${t}',-1)">‹</button>`:''}
    <img class="img-carregando" src="${imgSrc(x.u)}" data-u="${x.u}" onclick="zoom('${x.u}')" alt="Imagem ${i+1} de ${n}" fetchpriority="high" decoding="async" onload="this.classList.remove('img-carregando')" onerror="if(!this.dataset.bcbrTentou||!/(?:^|\\/)img\\//.test(this.getAttribute('src')||''))this.classList.remove('img-carregando')">
    ${n>1?`<button class="galb dir" aria-label="Próxima imagem" onclick="galVai('${q.id}','${t}',1)">›</button><span class="galn">${i+1}/${n}</span>`:''}</div>
    ${x.leg&&gLeg[k]!==false?`<div class="gall md">${md(x.leg)}</div>`:''}
    ${n>1?`<div class="galt">${L.map((y,j)=>`<img src="${imgSrc(y.u)}" data-u="${y.u}" class="${j===i?'on ':''}img-carregando" onclick="galVai('${q.id}','${t}',0,${j})" alt="Miniatura ${j+1}" onload="this.classList.remove('img-carregando')" onerror="if(!this.dataset.bcbrTentou||!/(?:^|\\/)img\\//.test(this.getAttribute('src')||''))this.classList.remove('img-carregando')">`).join('')}</div>`:''}`;
}
function galeria(q,t,leg=true){gLeg[q.id+'_'+t]=leg;const h=galInner(q,t);return h?`<div class="gal" id="gal_${q.id}_${t}">${h}</div>`:''}
function galVai(id,t,d,abs){const q=QID[id],n=galLista(q,t).length,k=id+'_'+t;
  gIdx[k]=abs!=null?abs:((gIdx[k]||0)+d+n)%n;
  document.querySelectorAll('#gal_'+CSS.escape(k)).forEach(el=>{const v=qGuarda(el);el.innerHTML=galInner(q,t);qReusa(el,v)})}

// ===== peso das áreas automático pela incidência do banco =====
let _inc=null,_incN=-1;
function incidencia(id){
  if(_incN!==Q.length){const c={};let tot=0;Q.forEach(q=>{if(!q.gab||q._a==='sem'||!q._a)return;c[q._a]=(c[q._a]||0)+1;tot++});
    _inc={};Object.keys(c).forEach(a=>_inc[a]=c[a]/(tot||1)*100);_incN=Q.length}
  return _inc[id]||0;
}
function pesosUI(){
  const auto=cfg.pesoAuto!==false;
  return `<h3>Peso das áreas na prova (%)</h3>
  <label class="check" style="display:block;margin:6px 0"><input type="checkbox" ${auto?'checked':''} onchange="cfg.pesoAuto=this.checked;persist('_est');render()"> <b>Automático pela incidência do banco</b> (recomendado — se atualiza sozinho quando entram questões novas)</label>
  <p class="mut">${auto?'Calculado agora com '+Q.filter(q=>q.gab&&q._a&&q._a!=='sem').length+' questões (sem contar as de fora da radiologia).':'Manual: vazio = usa a incidência do banco.'}</p>
  <div class="row">${AREAS.map(a=>`<label style="width:46%;min-width:240px">${a.nome} ${auto?`<b>${incidencia(a.id).toFixed(1)}%</b>`:`<input id="p_${a.id}" type="number" step="0.5" style="width:70px" placeholder="${incidencia(a.id).toFixed(1)}" value="${cfg.pesos[a.id]??''}" onchange="setPeso('${a.id}',this.value)">`}</label>`).join('')}</div>`;
}

// ===== layouts da tela da questão =====
const LAYOUTS=[['compacto','Compacto (padrão) — abas em cima, painel de questões em faixa acima da questão'],['otimizado','Otimizado — combina os outros conforme a tela'],['lado','2 · Lado a lado — imagem fixa à esquerda (PC/tablet)'],['grade','4 · Alternativas em grade — curtas em 2 colunas'],['ajustada','5 · Imagem ajustada à tela — imagem ocupa só o espaço que sobra'],['original','Original do artefato']];
// layouts removidos (Foco, 06/12/2026) ou desconhecidos caem no padrão
const layoutAtual=()=>LAYOUTS.some(x=>x[0]===cfg.layout)?cfg.layout:'compacto';
function aplicaLayout(){if(typeof qaBotao==="function")qaBotao();
  const b=document.body,l=layoutAtual();
  b.classList.toggle('emquiz',tela==='quiz');
  b.classList.toggle('emfc',tela==='fcstudy');
  LAYOUTS.forEach(([k])=>b.classList.toggle('lay-'+k,k===l));
  if(tela==='quiz'||tela==='fcstudy')setTimeout(qCentraNum,0);
}
// 1.37.0: centraliza o número atual só dentro da faixa que rola na horizontal; nunca rola a página (pedido do Artur, 06/11/2026:
// ao responder a página não pode mexer — o scrollIntoView antigo subia a página até a grade de números).
function qCentraNum(){
  const c=document.querySelector('.qnav .qn.cur');if(!c)return;
  // 1.90.0: celular — a célula mostra 1 fileira; leva a fileira do atual ao topo da célula (só rola a célula, nunca a página)
  const g=c.closest('.qgrid');if(g&&window.matchMedia('(max-width:600px)').matches&&g.scrollHeight>g.clientHeight+1){g.scrollTop+=c.getBoundingClientRect().top-g.getBoundingClientRect().top}
  for(let e=c.parentElement;e&&e!==document.body;e=e.parentElement){
    const o=getComputedStyle(e).overflowX;
    if((o==='auto'||o==='scroll')&&e.scrollWidth>e.clientWidth+1){const cr=c.getBoundingClientRect(),er=e.getBoundingClientRect();e.scrollLeft+=(cr.left+cr.width/2)-(er.left+er.width/2);return}
  }
}
function layoutUI(){
  return `<h3>Layout da questão</h3><p class="mut">Como a questão aparece quando você está respondendo. Muda na hora.</p>
  <div style="display:flex;flex-direction:column;gap:4px;margin-bottom:12px">${LAYOUTS.map(([k,n])=>`<label class="check"><input type="radio" name="lay" ${ layoutAtual()===k?'checked':''} onchange="cfg.layout='${k}';persist('_est');render()"> ${n}</label>`).join('')}</div>`;
}

// ===== MODO PRÉ-PROVA (pedido do Artur, 20/10/2026 — vale até a prova) =====
// Objetivo: ver o MÁXIMO de questões novas. Regras: só questões ainda não respondidas (nem as erradas voltam por enquanto);
// fáceis >> médias >> difíceis (quase nunca); peso maior para área/tema/subtema mais incidentes no banco e para os temas que
// ele mais erra; intercalado (poucas do mesmo subtema por pacote). Vale para RI, temas, simulados, Estudar e "novas da área".
// Parâmetros no Manual (aba Config): modo_prova, peso_facil, peso_media, peso_dificil, max_por_subtema.
const modoProva=()=>String(PARAM.modo_prova??1)!=='0';
let _pv=null,_pvN=-1;
function _pvBase(){
  if(_pvN===log.length+Q.length*1e6)return _pv;
  const C=(f)=>{const m={};Q.forEach(q=>{if(!q.gab||q._a==='sem')return;const k=f(q);if(k)m[k]=(m[k]||0)+1});const v=Object.values(m),me=v.reduce((a,b)=>a+b,0)/(v.length||1)||1;return {m,me}};
  const kA=q=>q._a,kT=q=>q.cl&&q.cl[0]?q._a+'|'+q.cl[0]:null,kS=q=>q.cl&&q.cl[1]?q._a+'|'+q.cl[0]+'|'+q.cl[1]:null;
  const iA=C(kA),iT=C(kT),iS=C(kS);
  const E=(f)=>{const m={};log.forEach(l=>{const q=QID[l.q];if(!q)return;const k=f(q);if(!k)return;const x=m[k]??={n:0,e:0};x.n++;if(!l.ok)x.e++});return m};
  const eA=E(kA),eT=E(kT),eS=E(kS);
  _pv={kA,kT,kS,iA,iT,iS,eA,eT,eS};_pvN=log.length+Q.length*1e6;return _pv;
}
function pesoVolume(q){
  const b=_pvBase(),dif={f:+(PARAM.peso_facil??6),m:+(PARAM.peso_media??3),d:+(PARAM.peso_dificil??0.15)};
  const wd=dif[q._d]??dif.m;
  const r=(I,k,ex)=>k&&I.m[k]?Math.pow(I.m[k]/I.me,ex):1;
  const wInc=Math.min(4,Math.max(.3,r(b.iA,b.kA(q),.5)*r(b.iT,b.kT(q),.5)*r(b.iS,b.kS(q),.25)));
  // erro: média bayesiana — subtema puxado para o tema, tema puxado para a área, área para 35%
  const ea=b.eA[b.kA(q)]||{n:0,e:0},pA=(ea.e+.35*4)/(ea.n+4);
  const et=b.eT[b.kT(q)]||{n:0,e:0},pT=(et.e+pA*4)/(et.n+4);
  const es=b.eS[b.kS(q)]||{n:0,e:0},pS=(es.e+pT*3)/(es.n+3);
  const wErr=0.5+2.2*pS;
  return wd*wInc*wErr*pesoPR(q);
}
function pacoteVolume(n,filtro=()=>true){
  const vistas=new Set(all.map(l=>l.q)),maxS=+(PARAM.max_por_subtema??2),b=_pvBase();
  const pool=Q.filter(q=>q.gab&&!(q.classif&&q._a==='sem')&&!vistas.has(q.id)&&filtro(q)).map(q=>({q,w:Math.max(pesoVolume(q),1e-6)}));
  const out=[],cS={},cT={};
  while(out.length<n&&pool.length){
    pool.forEach(x=>{const s=b.kS(x.q),t=b.kT(x.q);x.wa=x.w*((cS[s]||0)>=maxS?.05:1)*Math.pow(.6,cT[t]||0)});
    let tot=pool.reduce((a,x)=>a+x.wa,0),r=Math.random()*tot,i=0;
    for(;i<pool.length-1;i++){r-=pool[i].wa;if(r<=0)break}
    const x=pool.splice(i,1)[0];out.push(x.q.id);const s=b.kS(x.q),t=b.kT(x.q);cS[s]=(cS[s]||0)+1;cT[t]=(cT[t]||0)+1;
  }
  return out;
}
// texto do cartão da Revisão Inteligente = o que a lista de hoje tem de fato
function riDesc(devidas){
  if(!modoProva())return `${RI_DIARIA} questões do dia (a lista só muda à 00:00): ${devidas} vencidas no total, o restante sorteado com mais peso nos temas frequentes e fracos.`;
  const ids=riHoje(),ini=hoje0(),vistas=new Set(log.filter(l=>l.t<ini).map(l=>l.q)),rep=ids.filter(i=>vistas.has(i)).length,nov=ids.length-rep;
  const d=diasProva(),fim=+(PARAM.revisao_final_dias??14),cnt={f:0,m:0,d:0,sem:0};ids.forEach(i=>{const q=QID[i];if(q&&!vistas.has(i))cnt[q._d??'sem']++});
  const reta=emReta();
  return `Meta diária: <b>${RI_DIARIA} questões</b>. <b>${nov} questões novas</b>${rep?` + <b>${rep} errada${rep>1?'s':''} para rever</b>${reta?' (reta final: erradas fáceis e médias)':' (errou com certeza ou era fácil)'}`:''}. `+
   `${cnt.f} fáceis · ${cnt.m} médias${cnt.sem?' · '+cnt.sem+' sem dificuldade':''}${cnt.d?' · '+cnt.d+(cnt.d>1?' difíceis':' difícil'):''}, sorteadas com mais peso nas áreas e temas que mais caem e nos que você mais erra. A lista só muda à meia-noite.`;
}
// repetidas eventuais (pedido do Artur, 22/10/2026): ~1 a cada 25, no máx. 2 por RI — só erradas COM CERTEZA ou erradas FÁCEIS, última resposta errada há 5+ dias
function pacoteRepeteRaro(n){
  const ult={};log.forEach(l=>ult[l.q]=l);const lim=Date.now()-(+(PARAM.repete_dias??5))*DAY,cada=+(PARAM.repete_cada??25);
  const pool=Q.filter(q=>{const l=ult[q.id];return q.gab&&l&&!l.ok&&l.t<lim&&(l.conf==='certeza'||q._d==='f')});
  let k=Math.floor(n/cada);if(Math.random()<n/cada-k)k++;k=Math.min(2,k,pool.length);
  return k?sorteioPonderado(pool,q=>pesoVolume(q)*(ult[q.id].conf==='certeza'?2:1),k,false).map(q=>q.id):[];
}
function revisaoDoDia(){
  if(!modoProva())return revisaoDoDiaOrig(RI_DIARIA);
  const n=tamanhoRI(),d=diasProva(),fim=+(PARAM.revisao_final_dias??14);
  if(emReta()){const e=pacoteErradas(Math.round(n*.3));return embaralha([...pacoteVolume(n-e.length),...e])}
  const r=pacoteRepeteRaro(n);return r.length?embaralha([...pacoteVolume(n-r.length),...r]):pacoteVolume(n); // repetidas fazem parte das 50
}
function questoesTema(t){return modoProva()?pacoteVolume(10,q=>q._x&&(q._x.t.includes(t)||q._x.o.includes(t))):questoesTemaOrig(t)}
function simulado(et){
  if(!modoProva())return simuladoOrig(et);
  const ids=pacoteVolume(60,q=>etapaDe(q)===et||etapaDe(q)==='?');iniciar(ids,'simulado',et);
}
function novasArea(id){if(!modoProva())return novasAreaOrig(id);iniciar(pacoteVolume(cfg.diario||20,q=>q._a===id),'estudo')}
function comecaFiltro(){
  if(!modoProva()||(fl.status&&fl.status!=='novas'))return comecaFiltroOrig();
  const ok=new Set(filtrar().map(q=>q.id));let ids=pacoteVolume(fl.n,q=>ok.has(q.id));
  if(fl.modo!=='misto')ids.sort((a,b)=>QID[a]._a.localeCompare(QID[b]._a));
  iniciar(ids,'estudo');
}
function modoProvaUI(){
  const vv=new Set(all.map(l=>l.q)),n=Q.filter(q=>q.gab&&!(q.classif&&q._a==='sem')&&!vv.has(q.id)).length;
  return `<h3>Modo pré-prova</h3><label class="check" style="display:block;margin:6px 0"><input type="checkbox" ${modoProva()?'checked':''} onchange="setModoProva(this.checked)"> <b>Máximo de questões novas até a prova</b> — fáceis e médias primeiro (difíceis quase nunca), áreas/temas mais incidentes e os que você mais erra; questões já respondidas não voltam — só, de vez em quando (~1 a cada 25, máx. 2 por dia), uma errada com certeza ou errada fácil.</label>
  <p class="mut">Vale para a Revisão Inteligente, temas, simulados e pacotes do Estudar. ${n} questões novas disponíveis. Pesos no Manual: fácil ${PARAM.peso_facil??6} · média ${PARAM.peso_media??3} · difícil ${PARAM.peso_dificil??0.15}.</p>`;
}
function setModoProva(on){
  const lin='@param modo_prova='+(on?1:0);
  metodo=/^@param\s+modo_prova\s*=.*$/m.test(metodo)?metodo.replace(/^@param\s+modo_prova\s*=.*$/m,lin):metodo+'\n'+lin;
  metoU=Date.now();saveL('cbr_metodo',{t:metodo,u:metoU});lerManual(metodo);persist('m:0');cfg.ri=null;persist('_est');render();
}

// ===== sugestões 1–5 (20/10/2026) =====
// 1) erro vira flashcard automático (o conceito volta em repetição espaçada sem repetir a questão)
const limpaTxt=s=>String(s||'').replace(/<[^>]+>/g,'').replace(/\*\*/g,'').replace(/\s+/g,' ').trim();
function criaFlashErro(q){
  let f='',v='';const P=q.claudeMd?iaParse(q.claudeMd):null;
  if(P&&P.fl){[f,v]=P.fl}
  else{const R=revItens(q);if(R.length){f=limpaTxt(R[0][0]);v=limpaTxt(R[0][1])}
  else if(q.curso&&q.curso.ponto){f=`${(q.cl&&(q.cl[2]||q.cl[1]))||'Conceito'} — qual é o ponto-chave? (Q${q.n??''})`;v=limpaTxt(q.curso.ponto).slice(0,420)}}
  if(!f||!v||cards.some(c=>!c.x&&(c.f===f||c.q===q.id)))return;
  const c={id:'c'+Date.now().toString(36),f,v,tg:(tagStr(q)?tagStr(q)+'; ':'')+'erro',u:Date.now(),q:q.id};cards.push(c);persist('c:'+hk(c.id,32));
  toast('Flashcard do erro criado');
}
function posResposta(q,l){if(!l.ok&&PARAM.flash_erro!==0)criaFlashErro(q)}
// 2) errou com certeza = hipercorreção · 4) comentários recolhidos quando acertou com certeza
function verCom(q){return true}   // pedido do Artur (20/10): comentários sempre visíveis, inclusive quando acerta com certeza
function bannerResp(q,r){return r&&!r.ok&&r.conf==='certeza'?`<div class="hiper">⚠️ <b>Você errou com certeza.</b> É o tipo de erro que mais se corrige agora: leia os dois comentários com calma. Já virou flashcard.</div>`:''}
function blocoFeedback(q,r,html){
  if(verCom(q))return html;
  return `<div class="row" style="margin-top:8px"><button class="b s" onclick="(sess.verCom??={})['${q.id}']=1;render()">Ver comentários</button><span class="mut" style="font-size:.82rem">acertou com certeza — siga para a próxima</span></div>`;
}
// 5) meta diária para cobrir todas as fáceis e médias até a prova (últimos 14 dias ficam para rever os erros)
function _restantesFM(){const v=new Set(all.map(l=>l.q));return Q.filter(q=>q.gab&&!(q.classif&&q._a==='sem')&&!v.has(q.id)&&q._d!=='d').length}
function diasProva(){return Math.ceil((new Date(DATA_PROVA+'T12:00')-Date.now())/DAY)}
// questões fáceis/médias ainda não vistas no começo de hoje (a meta não cai ao longo do dia)
function _restantesInicioDia(){const hj=dKey(Date.now()),ant=new Set(),hoje=new Set();all.forEach(l=>{if(dKey(l.t)<hj)ant.add(l.q);else hoje.add(l.q)});
  return _restantesFM()+[...hoje].filter(id=>!ant.has(id)&&QID[id]&&QID[id].gab&&!(QID[id].classif&&QID[id]._a==='sem')&&QID[id]._d!=='d').length}
// RI fixa em 50; metaDia mantém apenas a estimativa de cobertura do banco no calendário.
function emReta(){const r=typeof smRetaIni==='function'?smRetaIni():null;return !!r&&smHoje()>=r}
function metaDia(){const d=diasProva();if(d==null||d<=0||emReta())return null;
  if(!(typeof smDiasEstudoRestantes==='function'&&SM.d))return null;return Math.ceil(_restantesInicioDia()/Math.max(1,smDiasEstudoRestantes()))}
function tamanhoRI(){return RI_DIARIA}
function metaHoje(){return RI_DIARIA}
function riRefaz(){return !!(cfg.ri&&!cfg.ri.cal&&modoProva()&&typeof SM!=='undefined'&&SM.d&&!log.some(l=>l.t>=hoje0()&&l.modo==='hoje'))}
function metaProvaCard(){
  if(!modoProva())return'';const d=diasProva(),r=_restantesFM(),fim=+(PARAM.revisao_final_dias??14);
  if(d==null)return `<div class="card"><span class="kick">Meta até a prova</span><p class="mut">Coloque a <b>data da prova</b> em Config para eu calcular quantas questões por dia você precisa para ver todas as fáceis e médias. Faltam ${r}.</p></div>`;
  const fase=emReta(),mh=metaHoje();
  return `<div class="card"><span class="kick">Meta até a prova</span><p><b>${d} dias</b> até a prova · <b>${r}</b> questões fáceis e médias ainda não vistas.</p>
   <p class="mut">Meta de hoje: <b>${mh} questões</b> na Revisão do dia.${fase?' <b>Reta final:</b> mistura 70% novas e 30% das fáceis e médias que você errou.':` Os últimos ${fim} dias ficam para rever os erros.`}</p>${typeof smMetaHoje==='function'?smMetaHoje():''}</div>`;
}
// 3) reta final: erradas fáceis/médias voltam (30%) nos últimos dias
function pacoteErradas(k){
  const ult={};log.forEach(l=>ult[l.q]=l);
  const pool=Q.filter(q=>q.gab&&ult[q.id]&&!ult[q.id].ok&&q._d!=='d');
  return sorteioPonderado(pool,q=>pesoVolume(q),k,false).map(q=>q.id);
}


let cfgTab='geral';
function vConfig(){
  const tabs=[['geral','Geral'],['agenda','Agenda'],['atalhos','Atalhos'],['sync','Sincronização'],['metodo','Metodologia']];
  return `<div class="subtabs">${tabs.map(([k,n])=>`<button class="${cfgTab===k?'on':''}" onclick="cfgTab='${k}';capKey=null;render()">${n}</button>`).join('')}</div>`+({geral:cfgGeral,agenda:vAgenda,atalhos:cfgAtalhos,sync:cfgSync,metodo:cfgMetodo}[cfgTab])();
}
function cfgGeral(){return cfgGeralOrig()+prelCfgHtml()} function cfgGeralOrig(){
  const S=statsPor(q=>q._a);
  return `<div class="card"><h2>Aparência</h2><p class="row"><label>Tamanho do texto <input id="c_fs" type="range" min="80" max="125" step="1" value="${cfg.fs||93}" oninput="cfg.fs=+this.value;aplicaTema();$('#fsv').textContent=this.value+'%'" onchange="persist('_est')" style="width:200px"><b id="fsv">${cfg.fs||93}%</b></label> <button class="b s" onclick="cfg.fs=93;aplicaTema();persist('_est');render()">Padrão</button></p><div class="row">${[['auto','Automático'],['claro','Claro'],['escuro','Escuro']].map(([k,n])=>`<button class="b ${cfg.tema===k?'':'s'}" onclick="cfg.tema='${k}';saveL('cbr_tema',cfg.tema);aplicaTema();persist('_est');render()">${n}</button>`).join('')}</div></div>
  <div class="card"><h2>Estudo</h2>
  <p class="row"><label>Questões na Revisão Inteligente <input id="c_d" type="number" value="${RI_DIARIA}" readonly style="width:80px"></label>
  <label>Cartões novos por dia <input id="c_fn" type="number" min="0" max="500" value="${cfg.fcNovos}" onchange="cfg.fcNovos=+this.value;persist('_est')" style="width:80px"></label>
  <label>Máx. revisões de cartões por dia <input id="c_fm" type="number" min="10" max="2000" value="${cfg.fcMax}" onchange="cfg.fcMax=+this.value;persist('_est')" style="width:90px"></label>
  <label>Data da prova <input id="c_p" type="text" value="12/12/2026" readonly></label></p>
  <label class="check" style="display:block;margin:6px 0"><input type="checkbox" id="c_fnp" ${cfg.fcNovosPrimeiro?'checked':''} onchange="cfg.fcNovosPrimeiro=this.checked;persist('_est')"> Flashcards: novos primeiro (sem repetir errado na mesma sessão)</label>
  <p class="mut">Revisão Inteligente: 50 questões por dia. Prova em 12/12/2026.</p>
  ${modoProvaUI()}${layoutUI()}${ordemUI()}${pesosUI()}</div>`;
}
function cfgAtalhos(){
  const linhaCfg=n=>`<tr><td>${KEYLAB[n]}</td><td style="text-align:right"><button class="b ${capKey===n?'':'s'}" style="min-width:150px" onclick="capStart('${n}')">${capKey===n?'Pressione uma tecla…':(n==='qa'?'Alt + ':'')+keyLab(n)}</button></td></tr>`;
  const linhaFix=([k,d])=>`<tr><td>${d}</td><td style="text-align:right"><kbd>${k}</kbd> <span class="mut">fixo</span></td></tr>`;
  const tabs=`<div class="subtabs">${ATABS.map(([k,n])=>`<button class="${atTab===k?'on':''}" onclick="atTab='${k}';capKey=null;render()">${n}</button>`).join('')}</div>`;
  const [,,secs]=ATABS.find(x=>x[0]===atTab)||ATABS[0];
  const corpo=secs.map(([t,g,fix])=>`<div class="card"><h2>${t}</h2><div class="tw"><table>${(g?KG[g].map(linhaCfg):[]).join('')}${fix.map(linhaFix).join('')}</table></div></div>`).join('');
  const passo=atTab==='geral'?`<div class="card"><h2>Rolagem pelas setas</h2><p class="row"><label>Passo da rolagem pelas setas (px) <input type="number" min="40" max="400" step="10" value="${+cfg.passoSeta||120}" onchange="setPasso(this.value)" style="width:90px"></label></p><p class="mut">Vale para ↑ / ↓ depois de responder a questão (40 a 400; padrão 120).</p></div>`:'';
  return tabs+corpo+passo+`<div class="card"><p class="mut">Clique no botão e pressione a nova tecla (Esc cancela). Teclas marcadas "fixo" não mudam.</p><button class="b s" onclick="resetKeys()">Restaurar padrão</button></div>`;
}
function cfgSync(){
  return `<div class="card"><h3>Sincronização</h3><p class="mut">${DB?'Seu progresso é salvo automaticamente no GitHub (banco-cbr-app) e aparece igual em todos os aparelhos.':'A sincronização não está disponível nesta janela. O progresso fica só neste navegador; use o backup abaixo.'}</p>
  ${rdCfgSyncHtml()}${rdBackupHtml()}<h3>Backup manual</h3><p class="mut">Opcional. Copie o texto para guardar uma cópia ou para restaurar.</p>
  <button class="b" onclick="exportar()">Gerar backup</button> <button class="b s" onclick="copiar()">Copiar</button>
  <textarea id="bk" placeholder="O backup aparece aqui. Para importar, cole o texto aqui e clique em Importar."></textarea>
  <p class="row"><button class="b s" onclick="importar()">Importar o texto acima</button> <button class="b s" onclick="zerar()">${zerarOk?'Confirmar: apagar tudo':'Zerar progresso'}</button></p></div>`;
}
function cfgMetodo(){
  if(metEdit)return `<div class="card"><h2>Editar manual metodológico</h2><p class="mut">Texto em markdown. As linhas <code>@param nome=valor</code> controlam o app (cortes de dificuldade, metas, estilo do Claude). Ao salvar, a plataforma passa a seguir o novo texto e ele é sincronizado.</p>
  <textarea id="mt" style="min-height:420px;font:13px/1.5 monospace">${esc(metodo)}</textarea>
  <div class="row" style="margin-top:12px"><button class="b" onclick="metSalva()">Salvar</button><button class="b s" onclick="metEdit=false;render()">Cancelar</button><button class="b s" onclick="metOrig()">Restaurar original</button></div></div>`;
  return `<div class="card md"><div class="row" style="justify-content:space-between"><p class="mut" style="margin:0">Documento de referência do projeto. Agenda, revisões, classificação e resumos do Claude seguem este manual.</p><button class="b s" onclick="metEdit=true;render()">Editar manual</button></div>${mdlite(metodo)}</div>`;
}
function metSalva(){metodo=$('#mt').value;metoU=Date.now();saveL('cbr_metodo',{t:metodo,u:metoU});lerManual(metodo);persist('m:0');metEdit=false;render();toast('Manual salvo. A plataforma já segue o novo texto.')}
function metOrig(){metodo=window.METODO||'';metoU=Date.now();saveL('cbr_metodo',{t:metodo,u:metoU});lerManual(metodo);persist('m:0');metEdit=false;render();toast('Manual original restaurado')}
let zerarOk=false;
function zerar(){
  if(!zerarOk){zerarOk=true;render();return}
  zerarOk=false;const ws=new Set(all.map(l=>wkKey(l.t)));
  all=[];log=[];srs={};resetAt=Date.now();ws.forEach(w=>dirty.add(w));persist('_est');render();toast('Progresso zerado');
}
function toast(m){const t=$("#toast");t.textContent=m;t.style.display="block";clearTimeout(toast.h);toast.h=setTimeout(()=>t.style.display="none",2500)}
function exportar(){$("#bk").value=JSON.stringify({log:all,over,cfg,cards,fcs})}
function copiar(){exportar();const t=$("#bk");t.select();try{navigator.clipboard.writeText(t.value).then(()=>toast("Copiado"),()=>toast("Selecionado: use Ctrl+C"))}catch(e){toast("Selecionado: use Ctrl+C")}}
function importar(){try{const d=JSON.parse($("#bk").value);all=(d.log||[]).map(l=>({...l}));cards=(d.cards||cards).map(c=>{c={...c};delete c._rs;return c});rsSemeia();fcs=d.fcs||fcs;cards.forEach(c=>{if(!c._rs)dirty.add('c:'+hk(c.id,32))});Object.keys(fcs).forEach(id=>dirty.add('s:'+hk(id,8)));over=d.over||{};cfg=normCfg(d.cfg);
  recalc();reArea();all.forEach(l=>dirty.add(wkKey(l.t)));persist('_est');aplicaTema();render();toast("Importado")}catch(e){toast("Texto inválido")}}
function setPeso(id,v){if(v==='')delete cfg.pesos[id];else cfg.pesos[id]=+v;persist('_est')}

if(typeof fcMigraFundidos==='function')fcMigraFundidos('save');aplicaTema();smkIni();render();iniciaSync();smAtalhosInicia();


// ===== aba Questões (pedido do Artur, 22/10/2026) =====
// Abre o último bloco em andamento (revisão do dia ou estudo salvo) já na próxima questão a fazer;
// no topo da questão, um seletor troca para outro bloco em aberto.
function qChave(){if(!sess||sess.fim)return null;return sess.estId||(sess.modo==='hoje'?'ri':'atual')}
function qBlocos(){
  const L=[];
  try{const ids=riHoje(),h=hoje0(),f=new Set();let u=0;
    log.forEach(l=>{if(l.t>=h&&l.modo==='hoje'&&ids.includes(l.q)){f.add(l.q);u=Math.max(u,l.t)}});
    if(ids.length&&f.size<ids.length)L.push({k:'ri',nome:'Revisão do dia',feitas:f.size,n:ids.length,u})}catch(e){}
  (cfg.ests||[]).forEach(e=>{const ids=e.ids.filter(i=>QID[i]&&QID[i].gab),f=ids.filter(i=>(e.resp||{})[i]).length;
    if(ids.length&&f<ids.length)L.push({k:e.id,nome:'Estudo',feitas:f,n:ids.length,u:e.u||e.t0||0})});
  return L.sort((a,b)=>b.u-a.u);
}
// índice da próxima questão sem resposta, a partir da atual (dá a volta)
function qProxIdx(){const n=sess.ids.length;for(let j=0;j<n;j++){const i=(sess.i+j)%n;if(!sess.resp[sess.ids[i]])return i}return sess.i}
function qCarrega(k){
  if(sess&&!sess.fim&&sess.modo==='estudo')salvaEst();
  if(k==='ri'){iniciaRI();return}
  retomaEst(k);if(!sess||sess.estId!==k)return;
  const nx=qProxIdx();if(nx!==sess.i){sess.i=nx;sess.tq=Date.now();salvaEst();render();scrollTo(0,0)}
}
// chamado por go('questoes'): devolve true quando já levou para a questão
function qAbre(){
  if(sess&&sess.modo==='hoje'){iniciaRI();return tela==='quiz'}
  if(sess&&!sess.fim){go('quiz');return true}
  const L=qBlocos();if(!L.length)return false;
  qCarrega(L[0].k);return tela==='quiz';
}
function qTroca(k){if(k)qCarrega(k)}
function vQuestoes(){
  return `<div class="card"><h2>Questões</h2><p class="mut">Nenhum bloco de questões em aberto agora.</p>
  <div class="row"><button class="b" onclick="go('estudar')">Montar um estudo</button><button class="b s" onclick="go('hoje')">Ir para Hoje</button></div></div>`;
}
const qDt=u=>u?' · '+new Date(u).toLocaleString('pt-BR',{day:'numeric',month:'short',hour:'2-digit',minute:'2-digit'}):'';
function qBarra(){
  if(!sess||sess.sim||sess.fim)return'';
  const at=qChave(),L=qBlocos(),outros=L.filter(b=>b.k!==at);if(!outros.length)return'';
  const eu=L.find(b=>b.k===at),nome=eu?`${eu.nome} · ${eu.feitas}/${eu.n}`:'Bloco atual';
  return `<div class="qblocos"><select aria-label="Trocar de bloco de questões" onchange="qTroca(this.value);this.blur()"><option value="">${esc(nome)}</option>${outros.map(b=>`<option value="${b.k}">→ ${b.nome} · ${b.feitas}/${b.n}${qDt(b.u)}</option>`).join('')}</select></div>`;
}
const Q_ATALHOS='bcbr_q_atalhos';
let qAtalhosVisiveis=(()=>{try{return localStorage.getItem(Q_ATALHOS)==='1'}catch(e){return false}})();
function qAtalhosAlterna(bt){
  qAtalhosVisiveis=!qAtalhosVisiveis;
  try{localStorage.setItem(Q_ATALHOS,qAtalhosVisiveis?'1':'0')}catch(e){}
  bt.setAttribute('aria-expanded',String(qAtalhosVisiveis));
  document.getElementById('q_atalhos').hidden=!qAtalhosVisiveis;
}
function qAtalhos(){
  if(!sess||sess.qEdit)return'';
  const K=n=>`<kbd>${esc(keyLab(n))}</kbd>`,it=(k,t)=>`<span>${k} ${t}</span>`;
  const alts=['a1','a2','a3','a4','a5'].map(K).join('');
  return `<div class="qatalhos-rodape"><button type="button" class="qatalhos-bt" aria-expanded="${qAtalhosVisiveis}" aria-controls="q_atalhos" onclick="qAtalhosAlterna(this)">Atalhos</button><div class="qatalhos" id="q_atalhos" aria-label="Atalhos do teclado"${qAtalhosVisiveis?'':' hidden'}>
  ${it('<kbd>←</kbd><kbd>→</kbd>','questão anterior/próxima')}
  ${it('<kbd>↑</kbd><kbd>↓</kbd>','alternativas (dá a volta; ↑ na A vai para a imagem) · depois de responder: rola a página')}
  ${it(alts,'alternativas A–E')}
  ${it(K('cert')+K('duv')+K('chu'),'certeza / dúvida / chute (<kbd>Enter</kbd> = certeza)')}
  ${it(K('cut'),'riscar alternativa')}
  ${it(K('next')+'<kbd>Espaço</kbd>','próxima (depois de responder)')}
  ${it(K('edit'),'editar resposta')}
  ${it(K('ia'),'CCQ e resumo com IA')}
  ${it(K('img'),'seleciona a 1ª imagem › de novo abre › de novo fecha')}
  ${it('<kbd>←</kbd><kbd>→</kbd>','com imagem selecionada: troca a imagem (<kbd>↓</kbd> ou <kbd>Esc</kbd> volta)')}
  ${it(K('zin')+K('zout')+K('zfit'),'imagem aberta: aumenta / diminui / ajusta')}
  ${it('<kbd>Tab</kbd><kbd>Shift+Tab</kbd>','próxima / aba anterior')}
  </div></div>`;
}
function vQuizQ(){const h=vQuiz();if(tela!=='quiz'||!sess||sess.qEdit)return h;return qBarra()+h+qAtalhos()}

// ===== imagens: teclado (G + setas) — 22/10/2026 =====
// G seleciona a 1ª imagem › G abre › G fecha. Com imagem selecionada, ←/→ trocam a imagem e ↓ volta à alternativa A.
// Sem imagem selecionada: ↑ na alternativa A sobe para a 1ª imagem (se houver; senão vai para a última alternativa); ↓ na última volta à A.
const GS={id:null,on:false,t:'q'};
function qGalTipo(q){const fb=!!sess.resp[q.id]&&!sess.sim;return galLista(q,'q').length?'q':fb&&galLista(q,'c').length?'c':null}
function qMarcaGal(){const q=tela==='quiz'&&sess&&!sess.fim?cur():null;
  document.querySelectorAll('#app .gal').forEach(el=>el.classList.toggle('gsel',!!q&&GS.on&&GS.id===q.id&&el.id==='gal_'+q.id+'_'+GS.t))}
function qSelImg(q,tp){GS.on=true;GS.t=tp;galVai(q.id,tp,0,0);qMarcaGal();const el=document.getElementById('gal_'+q.id+'_'+tp);el&&el.scrollIntoView({block:'nearest',behavior:'smooth'})}
window.addEventListener('keydown',e=>{
  if(e.ctrlKey||e.metaKey||e.altKey)return;
  const t=e.target;if(t&&(/INPUT|SELECT|TEXTAREA/.test(t.tagName)||t.isContentEditable))return;
  if(typeof capKey!=='undefined'&&capKey)return;
  if(typeof QA!=='undefined'&&QA.on)return;
  const isG=keyIs(e,'img'),z=document.getElementById('zoom'),k=e.key;
  if(z&&!z.hidden){if(isG){e.preventDefault();e.stopImmediatePropagation();zClose()}return}
  if(tela!=='quiz'||!sess||sess.fim||sess.qEdit)return;
  const q=cur();if(!q)return;
  if(GS.id!==q.id){GS.id=q.id;GS.on=false}
  const fb=!!sess.resp[q.id]&&!sess.sim,tp=qGalTipo(q);
  const para=()=>{e.preventDefault();e.stopImmediatePropagation()};
  if(isG){if(!tp)return;para();
    if(!GS.on)qSelImg(q,tp);else{const x=galLista(q,GS.t)[gIdx[q.id+'_'+GS.t]||0];if(x)zoom(x.u)}
    return}
  if(GS.on&&(k==='ArrowLeft'||k==='ArrowRight')){para();galVai(q.id,GS.t,k==='ArrowRight'?1:-1);qMarcaGal();return}
  if(GS.on&&k==='Escape'){GS.on=false;qMarcaGal();return}
  if(fb||(k!=='ArrowUp'&&k!=='ArrowDown'))return;   // depois de responder ↑/↓ rolam a página (handler do app)
  para();const L=Object.keys(q.alts),n=L.length,c=L.indexOf(selAtual());
  if(GS.on){if(k==='ArrowDown'){GS.on=false;qMarcaGal();escolher(L[0])}return}
  if(k==='ArrowDown'){escolher(L[(c+1)%n]);return}
  if(c===0&&tp){qSelImg(q,tp);return}
  escolher(L[c<=0?n-1:c-1]);
},true);

// ===== rolagem pelas setas: suave como a roda do mouse; passo em Config › Atalhos (cfg.passoSeta, padrão 120 px) =====
const QR={alvo:null,raf:0};
function qRola(dir){
  const passo=+cfg.passoSeta||120,max=document.documentElement.scrollHeight-innerHeight;
  if(QR.alvo==null||!QR.raf)QR.alvo=scrollY;
  QR.alvo=Math.max(0,Math.min(max,QR.alvo+dir*passo));
  if(!QR.raf){const anda=()=>{const d=QR.alvo-scrollY;if(Math.abs(d)<1){scrollTo(0,QR.alvo);QR.raf=0;return}
    scrollTo(0,scrollY+d*0.2);QR.raf=requestAnimationFrame(anda)};QR.raf=requestAnimationFrame(anda)}
}
addEventListener('wheel',()=>{if(QR.raf){cancelAnimationFrame(QR.raf);QR.raf=0}},{passive:true});

// ===== imagens sem piscar: a cada redesenho reaproveita as <img> já carregadas (mesma imagem = mesmo elemento) =====
function qGuarda(root){const v={};root.querySelectorAll('img[data-u]').forEach(im=>{if(im.complete&&im.naturalWidth)(v[im.dataset.u]??=[]).push(im)});return v}
function qReusa(root,v){root.querySelectorAll('img[data-u]').forEach(im=>{const o=(v[im.dataset.u]||[]).shift();if(!o)return;
  [...o.attributes].forEach(a=>{if(a.name!=='src'&&!im.hasAttribute(a.name))o.removeAttribute(a.name)});
  [...im.attributes].forEach(a=>{if(a.name!=='src')o.setAttribute(a.name,a.value)});im.replaceWith(o);
  o.classList.remove('img-carregando');o.closest('.fc-img-w')?.classList.remove('carregando')});
  root.querySelectorAll('img').forEach(el=>{if(el.complete&&el.naturalWidth){el.classList.remove('img-carregando');el.closest('.fc-img-w')?.classList.remove('carregando')}})}
function qPinta(html){const app=$('#app'),v=qGuarda(app);app.innerHTML=html;qReusa(app,v);qMarcaGal();qPreCarrega();if(tela==='notas'&&typeof ntMonta==='function')ntMonta();if(typeof smkPinta==='function')smkPinta()}
// pré-carrega as imagens da questão atual e das 3 seguintes (ficam prontas na memória)
const qPre=new Map();
function qPreCarrega(){
  if(tela!=='quiz'||!sess||!window.BCBR||!BCBR.imgDireto)return;
  for(let d=0;d<=3;d++){const q=QID[sess.ids[sess.i+d]];if(!q)continue;
    [...(q.imgs||[]),...(q.imgsCom||[])].forEach(u=>{u=String(u);if(!u.startsWith('gh:'))return;const n=u.slice(3);if(qPre.has(n))return;
      qPre.set(n,null);BCBR.imgDireto(n).then(src=>{const im=new Image();im.src=src;qPre.set(n,im);if(im.decode)im.decode().catch(()=>{})}).catch(()=>qPre.delete(n))})}
}

// ===== deslizar o dedo na questão (1.17.0): ← próxima, → anterior (mesmas funções das teclas ←/→) =====
// Só gesto horizontal claro (|dx|>60 px e |dx|>1.5·|dy|). Ignora: rolagem vertical, zoom de imagem aberto, galeria/miniaturas,
// campos de texto, áreas que rolam na horizontal, seleção de texto e a tela Nova tarefa.
const QSW={x:0,y:0,t:0,ok:false};
function qSwOk(el){
  if(!el||!el.closest||el.closest('input,textarea,select,[contenteditable],.gal,.galt,.galm,#zoom,#qa,#nav,button'))return false;
  for(let e=el;e&&e!==document.body;e=e.parentElement){const o=getComputedStyle(e).overflowX;if((o==='auto'||o==='scroll')&&e.scrollWidth>e.clientWidth+2)return false}
  return true;
}
document.addEventListener('touchstart',e=>{
  QSW.ok=false;
  if(e.touches.length!==1||tela!=='quiz'||!sess||sess.fim||sess.qEdit||(typeof QA!=='undefined'&&QA.on))return;
  const z=document.getElementById('zoom');if(z&&!z.hidden)return;
  if(!qSwOk(e.target))return;
  QSW.x=e.touches[0].clientX;QSW.y=e.touches[0].clientY;QSW.t=Date.now();QSW.ok=true;
},{passive:true});
document.addEventListener('touchmove',e=>{if(e.touches.length>1)QSW.ok=false},{passive:true});
document.addEventListener('touchcancel',()=>{QSW.ok=false},{passive:true});
document.addEventListener('touchend',e=>{
  if(!QSW.ok)return;QSW.ok=false;
  if(tela!=='quiz'||!sess||sess.fim)return;
  const t=e.changedTouches[0];if(!t)return;
  const dx=t.clientX-QSW.x,dy=t.clientY-QSW.y;
  if(Math.abs(dx)<=60||Math.abs(dx)<=1.5*Math.abs(dy)||Date.now()-QSW.t>1200)return;
  try{const s=getSelection();if(s&&!s.isCollapsed&&String(s).trim())return}catch(x){}
  if(dx<0){if(sess.i>=sess.ids.length-1)toast('Última questão');else{irPara(sess.i+1);qPulaGrade()}}
  else{irPara(sess.i-1);qPulaGrade()}
},{passive:true});

// depois de deslizar, a página já abre na questão: a grade com os números fica acima, fora da tela (pedido do Artur, 24/10/2026)
// o cabeçalho encolhe ao rolar: rola, e corrige uma vez depois que ele mudou de altura
function qPulaGrade(){qPulaGrade1();setTimeout(qPulaGrade1,60)}
function qPulaGrade1(){   // topo do cartão da questão logo abaixo da barra fixa (título + abas); a grade fica acima, é só subir
  const c=document.querySelector('#app .qlay .card');if(!c)return;let off=0;
  document.querySelectorAll('body>*,body>*>*').forEach(e=>{if(e.id==='app')return;const p=getComputedStyle(e).position;if(p!=='sticky'&&p!=='fixed')return;const r=e.getBoundingClientRect();if(r.top<=0.5&&r.bottom>0&&r.bottom<innerHeight/2&&r.width>innerWidth/2)off=Math.max(off,r.bottom)});
  scrollTo(0,Math.max(0,c.getBoundingClientRect().top+scrollY-off-8))}
// Corpo compartilhado pelo quiz e pela consulta no Banco (sem sessão artificial).
function qDificuldade(q){return difTag(q)}
function qEnunciado(q,imgs){return `<div class="enun" style="margin-top:10px">${esc(q.enunciado)}</div><div class="imgs">${imgs}</div>`}
function qAlternativas(q,{r=null,fb=false,sel=null,cut=[],leitura=false}={}){
  return Object.entries(q.alts||{}).map(([l,tx])=>{
    let c='';if(fb){if(l===q.gab)c='ok';else if(l===(r?.esc??r?.e))c='bad'}else if(sel===l)c='sel';
    return `<div class="alt ${c} ${cut.includes(l)?'cutd':''} ${tx.length<60?'curta':''} ${tx.length<28?'curtinha':''}"${leitura?'':' tabindex="0" onclick="escolher(\''+l+'\')"'}><b>${l})</b><div style="flex:1;min-width:0"><span class="at">${esc(tx.replace(/\s*·\s*(?:✓\s*)?(?:[\d.,]+%\s*)?$/,''))}</span>${prAlternativa(q,l,fb)}${fb&&verCom(q)?comentAlt(q,l):''}</div>${leitura?'':`<button class="cut ${cut.includes(l)?'on':''}" title="Riscar alternativa (F)" aria-label="Riscar alternativa ${l}" onclick="event.stopPropagation();riscar('${l}')">${TES}</button>`}</div>`;
  }).join('');
}

// ===== 1.37.0 (pedido do Artur, 06/11/2026): responder/escolher/riscar não mexe no scroll da página =====
// Guarda a posição antes do redesenho e repõe depois (inclusive após o setTimeout do layout). Trocar de questão segue indo ao topo.
function qFixaScroll(fn){return function(...a){const y=scrollY,q0=sess&&sess.i;const r=fn.apply(this,a);
  if(tela==='quiz'&&sess&&sess.i===q0){const volta=()=>{if(sess&&sess.i===q0&&Math.abs(scrollY-y)>1)scrollTo(0,y)};volta();setTimeout(volta,0)}
  return r}}
if(typeof responder==='function'){responder=qFixaScroll(responder);escolher=qFixaScroll(escolher);riscar=qFixaScroll(riscar);editar=qFixaScroll(editar)}


// 1.89.0: seletor em cascata "Selecionar temas" (Estudar e Flashcards usam o mesmo componente).
// Colunas à direita no mouse (passar o mouse abre; clique marca e não fecha); no toque, 1º toque abre o nível e 2º marca; ≤600px vira painel que desliza.
// A seleção continua sendo a da árvore (fl.sel.c / fcTemas) via selEstado/selToggle: o componente só desenha e chama cfg.toggle.
const CAS={},casSt={id:null,path:[],foco:null,toque:false};let casT=null;
// ---- lógica pura (testada em teste/cascata.test.js) ----
function casMapa(cfg){
  if(cfg._m)return cfg._m;
  const m={},v=(n,d)=>{m[cfg.key(n)]={n,d};cfg.kids(n).forEach(c=>v(c,d+1))};
  cfg.raiz.forEach(n=>v(n,0));return cfg._m=m}
// colunas visíveis: a 1ª com as grandes áreas; cada nó aberto no caminho acrescenta a coluna dos filhos dele
function casCols(cfg,path){
  const cols=[{nivel:0,nos:cfg.raiz}],m=casMapa(cfg);
  path.forEach((k,i)=>{const e=m[k];if(!e)return;const ks=cfg.kids(e.n);if(ks.length)cols.push({nivel:i+1,nos:ks,pai:k})});
  return cols}
// toque: linha com filhos que ainda não está aberta só abre; no mouse (ou 2º toque, ou linha sem filhos) marca
const casAcao=(path,nivel,key,temFilhos,toque)=>toque&&temFilhos&&path[nivel]!==key?'abrir':'marcar';
// caminho depois de abrir/passar o mouse numa linha: com filhos abre o nível seguinte; sem filhos fecha os níveis abaixo
const casPathPara=(path,nivel,key,temFilhos)=>temFilhos?[...path.slice(0,nivel),key]:path.slice(0,nivel);
const casIgual=(a,b)=>a.length===b.length&&a.every((x,i)=>x===b[i]);
const casResumo=(n,uni,nTemas)=>nTemas?`${n} ${n===1?uni[0]:uni[1]} · ${nTemas} ${nTemas===1?'tema':'temas'}`:'Nada marcado';
// ---- configurações (cada aba entrega a sua) ----
function casCfgEst(){
  const {raiz,nm,kids}=arvRaizEstudar();
  return {raiz,nm,kids,key:n=>n.k,ct:n=>n.ids.size,est:k=>selEstado(fl.sel.c,k),sel:()=>fl.sel.c,toggle:k=>setSelC(k),
    resumo:()=>casResumo(filtrar().length,['questão','questões'],fl.sel.c.length)}}
function casCfgFc(areas,sem){
  const raiz=areas.map(ao=>({...ao,kids:ao.temas.map(to=>({...to,kids:to.subs.map(so=>({...so,kids:[]}))}))}));
  if(sem.n)raiz.push({k:'__sem__',label:'Sem tema',nm:'Sem tema',...sem,kids:[]});
  return {raiz,nm:n=>n.nm||n.label,kids:n=>n.kids,key:n=>n.k,ct:n=>n.n,est:k=>selEstado([...fcTemas],k),sel:()=>[...fcTemas],toggle:k=>fcTemaMarca(k),
    resumo:()=>casResumo(fcAtivos().filter(fcFiltroOk).length,['cartão','cartões'],fcTemas.size)}}
// ---- HTML ----
// pai=true: linha "Tudo em X" no topo do painel de filhos (só aparece no celular, onde a coluna do pai fica escondida)
function casLinha(cfg,n,nivel,abertoK,focoK,pai){
  const k=cfg.key(n),kids=cfg.kids(n),est=cfg.est(k),on=est==='on';
  return `<div class="cas-row ${pai?'cas-pai':''} ${on?'on':''} ${abertoK===k?'ab':''}" role="menuitemcheckbox" aria-checked="${on?'true':est==='part'?'mixed':'false'}"${kids.length&&!pai?` aria-haspopup="true" aria-expanded="${abertoK===k}"`:''} tabindex="${focoK===k&&!pai?0:-1}" data-k="${esc(k)}" data-n="${nivel}"><span class="ck ${est}"></span><span class="nm">${pai?'Tudo em ':''}${esc(cfg.nm(n,nivel))}</span><span class="ct">${cfg.ct(n)}</span>${kids.length&&!pai?'<i aria-hidden="true">▸</i>':'<i aria-hidden="true"></i>'}</div>`}
function casMenu(id){
  const cfg=CAS[id],cols=casCols(cfg,casSt.path),cur=cols.length-1,m=casMapa(cfg);
  const colH=c=>`<div class="cas-col ${c.nivel===cur?'cur':''}" role="menu" data-n="${c.nivel}">${c.nivel?`<button type="button" class="cas-volta" onclick="casVolta()">‹ Voltar <span>${esc(cfg.nm(m[c.pai].n,c.nivel-1))}</span></button>${casLinha(cfg,m[c.pai].n,c.nivel-1,casSt.path[c.nivel-1],casSt.foco,true)}`:''}${c.nos.map(n=>casLinha(cfg,n,c.nivel,casSt.path[c.nivel],casSt.foco)).join('')}</div>`;
  return `<div class="cas-fundo" onclick="casFecha()"></div><div class="cas-menu" role="dialog" aria-label="Selecionar temas"><div class="cas-cols">${cols.map(colH).join('')}</div><div class="cas-rod"><span class="cas-res" aria-live="polite">${esc(cfg.resumo())}</span><button type="button" class="b" onclick="casFecha()">Pronto</button></div></div>`}
function casHtml(id,cfg){
  CAS[id]=cfg;const ab=casSt.id===id,nT=cfg.sel().length;
  return `<div class="cas" id="cas_${id}"><button type="button" class="b s cas-btn" aria-haspopup="menu" aria-expanded="${ab}" onclick="casAbreFecha('${id}')">Selecionar temas${nT?` · ${nT}`:''} <span aria-hidden="true">▾</span></button>${ab?casMenu(id):''}</div>`}
// ---- interação (DOM) ----
const casEl=()=>casSt.id&&document.getElementById('cas_'+casSt.id);
// trocou de aba com o menu aberto: o elemento sumiu, então o estado volta a fechado
const casAtivo=()=>{if(casSt.id&&!casEl()){casSt.id=null;casSt.path=[];casSt.foco=null}return !!casSt.id};
function casScrolls(){const e=casEl();return e?[...e.querySelectorAll('.cas-col')].map(c=>[c.dataset.n,c.scrollTop]):[]}
function casRestaura(sc){const e=casEl();if(!e)return;sc.forEach(([n,t])=>{const c=e.querySelector(`.cas-col[data-n="${n}"]`);if(c)c.scrollTop=t});casAjusta()}
// menu que não cabe à direita desloca-se para a esquerda (colunas com rolagem própria seguem pelo max-height)
function casAjusta(){
  const e=casEl(),m=e&&e.querySelector('.cas-menu');if(!m)return;
  m.style.transform='';if(window.innerWidth<=600)return;
  const r=m.getBoundingClientRect(),lim=window.innerWidth-8;
  if(r.right>lim)m.style.transform=`translateX(${Math.max(lim-r.right,8-r.left)}px)`}
function casFoca(){const e=casEl();if(!e)return;const r=[...e.querySelectorAll('.cas-row:not(.cas-pai)')].find(x=>x.dataset.k===casSt.foco);if(r)r.focus({preventScroll:true})}
// repinta só o menu (passar o mouse não refaz a página inteira)
function casAtualiza(foca){
  const e=casEl();if(!e)return;const sc=casScrolls(),m=e.querySelector('.cas-menu'),f=e.querySelector('.cas-fundo');
  if(f)f.remove();if(m)m.remove();e.insertAdjacentHTML('beforeend',casMenu(casSt.id));casRestaura(sc);if(foca)casFoca()}
function casAbreFecha(id){
  if(casSt.id===id){casFecha();return}
  const cfg=CAS[id];casSt.id=id;casSt.path=[];casSt.foco=cfg.raiz.length?cfg.key(cfg.raiz[0]):null;render();casFoca();casAjusta()}
function casFecha(){
  const id=casSt.id;if(!id)return;casSt.id=null;casSt.path=[];casSt.foco=null;clearTimeout(casT);render();
  const b=document.querySelector(`#cas_${id} .cas-btn`);if(b)b.focus({preventScroll:true})}
function casVolta(){casSt.path=casSt.path.slice(0,-1);const k=casSt.path.at(-1);if(k)casSt.foco=k;casAtualiza(true)}
function casLinhaDe(el){const r=el&&el.closest&&el.closest('.cas-row');if(!r||!casAtivo())return null;const cfg=CAS[casSt.id],e=casMapa(cfg)[r.dataset.k];return e?{r,cfg,k:r.dataset.k,nivel:+r.dataset.n,kids:cfg.kids(e.n).length>0}:null}
function casClique(L){
  const a=casAcao(casSt.path,L.nivel,L.k,L.kids,casSt.toque);casSt.foco=L.k;
  if(a==='abrir'){casSt.path=casPathPara(casSt.path,L.nivel,L.k,L.kids);casAtualiza(true);return}
  const sc=casScrolls();L.cfg.toggle(L.k);casRestaura(sc);casFoca()}
function casTecla(e){
  if(!casAtivo())return;
  if(e.key==='Escape'){e.preventDefault();e.stopPropagation();casFecha();return}
  const L=casLinhaDe(e.target);
  if(!L){if(e.key==='ArrowDown'&&e.target.closest&&e.target.closest('.cas-btn')){e.preventDefault();e.stopPropagation();casFoca()}return}
  const col=L.r.parentElement,rows=[...col.querySelectorAll('.cas-row:not(.cas-pai)')],i=rows.indexOf(L.r),mv=r=>{if(r){casSt.foco=r.dataset.k;casFoca()}};
  if(e.key==='ArrowDown'||e.key==='ArrowUp'){e.preventDefault();e.stopPropagation();mv(rows[i+(e.key==='ArrowDown'?1:-1)])}
  else if(e.key==='ArrowRight'){e.preventDefault();e.stopPropagation();if(L.kids){casSt.path=casPathPara(casSt.path,L.nivel,L.k,true);casAtualiza(false);const c=casEl().querySelector(`.cas-col[data-n="${L.nivel+1}"] .cas-row:not(.cas-pai)`);if(c){casSt.foco=c.dataset.k;casFoca()}}}
  else if(e.key==='ArrowLeft'){e.preventDefault();e.stopPropagation();if(L.nivel>0){const pk=casSt.path[L.nivel-1];casSt.path=casSt.path.slice(0,L.nivel);casSt.foco=pk;casAtualiza(true)}}
  else if(e.key===' '||e.key==='Enter'){e.preventDefault();e.stopPropagation();const t=casSt.toque;casSt.toque=false;casClique(L);casSt.toque=t}}
if(typeof document!=='undefined'&&typeof document.addEventListener==='function'&&!window.__casOk){
  window.__casOk=1;casSt.toque=!!(window.matchMedia&&matchMedia('(hover: none)').matches);
  document.addEventListener('pointerdown',e=>{casSt.toque=e.pointerType==='touch'||e.pointerType==='pen';clearTimeout(casT)},true);   // abrir pendente não pode refazer o DOM entre o apertar e o soltar do clique
  document.addEventListener('mouseover',e=>{
    if(casSt.toque)return;const L=casLinhaDe(e.target);if(!L){clearTimeout(casT);return}
    const np=casPathPara(casSt.path,L.nivel,L.k,L.kids);if(casIgual(np,casSt.path))return;
    clearTimeout(casT);casT=setTimeout(()=>{if(!casSt.id)return;casSt.path=np;casAtualiza(false)},80)});
  document.addEventListener('click',e=>{
    if(!casAtivo())return;const L=casLinhaDe(e.target);
    if(L){casClique(L);return}
    if(!e.target.closest('.cas'))casFecha()},true);   // captura: decide antes de qualquer onclick refazer o DOM do alvo
  document.addEventListener('keydown',casTecla,true);
  window.addEventListener('resize',()=>casAjusta());
}


// 1.89.1: ao recarregar (F5/reabrir o PWA) volta para a aba onde estava (Questões/Flashcards retomam o bloco em andamento, que já fica salvo em cfg).
const TELA_LS='bcbr_tela';
let telaPronta=false,telaMexida=false,telaBoot=true;setTimeout(()=>{telaBoot=false},0);   // o go('notas') de ntAbaIni (setTimeout 0, na carga) não conta como navegação
const telaChave=t=>t==='quiz'?'questoes':t==='fcstudy'?'fc':t;
function telaSalva(){if(!telaBoot)telaMexida=true;if(!telaPronta&&tela==='notas')return;try{localStorage.setItem(TELA_LS,telaChave(tela))}catch(e){}}   // antes de restaurar, o 'notas' inicial não apaga o salvo; qualquer go() antes dos dados cancela a restauração
function telaAlvoOk(a){return a==='questoes'?(!!sess&&!sess.fim)||qBlocos().length>0:a==='fc'?(!!fq&&!fq.fim)||fcBlocosAbertos().length>0:!['notas','config','quiz','fcstudy','preliminares','banco-laudos'].includes(a)&&TABS.some(x=>x[0]===a)}
(function(){
  let alvo=null;try{alvo=localStorage.getItem(TELA_LS)}catch(e){}
  if(!alvo||alvo==='notas'){telaPronta=true;return}
  let n=0;const t=setInterval(()=>{
    if(telaMexida||tela!=='notas'||++n>100){clearInterval(t);telaPronta=true;return}   // usuário já navegou, ou 20 s sem dados: desiste
    if(typeof SM==='undefined'||!SM.ok||primeiro)return;
    clearInterval(t);telaPronta=true;
    if(telaAlvoOk(alvo))go(alvo);
  },200);
})();


// ===== Reordenar cartões arrastando (pedido do Artur, 22/10/2026) =====
// Segurar ~400 ms num cartão (mouse ou toque) e arrastar para onde quiser; a ordem fica em cfg.ordemCartoes[aba]
// e sincroniza entre aparelhos junto com o resto do cfg (persist('_est')). Só mexe nos .card irmãos (mesmo pai).
const LY_HOLD=400;
let lyEngole=0;   // 1 = o próximo clique (logo após soltar o cartão) é engolido
const lyNorm=s=>String(s||'').normalize('NFD').replace(/[̀-ͯ]/g,'').toLowerCase().replace(/[0-9]+/g,'').replace(/[^a-z]+/g,' ').trim().slice(0,40);
// pais que têm 2+ cartões .card como filhos diretos (e os cartões deles)
function lyGrupos(){
  const app=document.getElementById('app'),ps=new Set(),gs=[];
  if(!app)return gs;
  app.querySelectorAll('.card').forEach(c=>{const p=c.parentElement;if(p&&!ps.has(p)){ps.add(p);const cs=[...p.children].filter(x=>x.classList.contains('card'));if(cs.length>1)gs.push({p,cs})}});
  return gs;
}
// chave estável de cada cartão (data-ordem > id > 1º título/.kick sem números > índice); repetidas ganham sufixo
function lyChaves(gs){
  const m=new Map(),vistas={};let i=0;
  gs.forEach(g=>g.cs.forEach(c=>{
    let k=c.dataset.ordem||c.id||'';
    if(!k){const t=c.querySelector('h2,h3,.kick,h4');k=lyNorm(t&&t.textContent)}
    if(!k)k='i'+i;i++;
    vistas[k]=(vistas[k]||0)+1;if(vistas[k]>1)k+='#'+vistas[k];
    m.set(c,k)}));
  return m;
}
// reaplica a ordem salva da aba atual (chamado depois de cada render, via MutationObserver)
function lyAplica(){
  if(tela==='quiz'||tela==='fim')return;
  const ord=cfg.ordemCartoes&&cfg.ordemCartoes[tela];if(!ord||!ord.length)return;
  const gs=lyGrupos(),ch=lyChaves(gs);
  gs.forEach(g=>{
    const pos=c=>ord.indexOf(ch.get(c)),conhecidos=g.cs.filter(c=>pos(c)>=0).sort((a,b)=>pos(a)-pos(b));
    const alvo=g.cs.map(c=>pos(c)>=0?conhecidos.shift():c);   // cartões novos ficam na posição natural
    if(alvo.every((c,i)=>c===g.cs[i]))return;
    const marcas=g.cs.map(c=>{const m=document.createComment('');c.before(m);return m});
    alvo.forEach((c,i)=>marcas[i].replaceWith(c));
  });
}
function lySalva(){
  const gs=lyGrupos(),ch=lyChaves(gs);cfg.ordemCartoes=cfg.ordemCartoes||{};
  cfg.ordemCartoes[tela]=gs.flatMap(g=>g.cs.map(c=>ch.get(c)));persist('_est');
}
function lyRestaura(aba){
  if(aba==='tudo')cfg.ordemCartoes={};else if(cfg.ordemCartoes)delete cfg.ordemCartoes[aba];
  persist('_est');render();toast(aba==='tudo'?'Ordem de todos os cartões restaurada':'Ordem restaurada');
}
function ordemUI(){
  const oc=cfg.ordemCartoes||{},com=TABS.filter(t=>oc[t[0]]&&oc[t[0]].length);
  return `<h3>Ordem dos cartões</h3><p class="mut">Em qualquer aba, segure um cartão por meio segundo e arraste para onde quiser. A ordem fica salva e vale nos seus aparelhos.</p>
  <div class="row" style="margin-bottom:12px">${com.map(t=>`<button class="b s" onclick="lyRestaura('${t[0]}')">Restaurar ${t[1]}</button>`).join('')}<button class="b s" ${com.length?'':'disabled'} onclick="lyRestaura('tudo')">Restaurar ordem dos cartões (tudo)</button></div>`;
}

// ---- arrastar ----
let lyD=null;   // {c,p,x0,y0,sy0,pid,ativo,timer,alvo,antes,mk,auto,cx,cy}
const lyIgnora='input,button,select,textarea,a,label,summary,.sm-row,[contenteditable],[onclick],.gal,.bar';
function lyFim(cancela){
  const d=lyD;if(!d)return;clearTimeout(d.timer);clearInterval(d.auto);lyD=null;
  document.body.classList.remove('ly-on');
  if(d.mk)d.mk.remove();
  if(!d.ativo)return;
  d.c.classList.remove('ly-drag');d.c.style.transform='';
  lyEngole=1;setTimeout(()=>{lyEngole=0},60);
  if(!cancela&&d.moveu&&d.alvo){if(d.antes)d.alvo.before(d.c);else d.alvo.after(d.c);lySalva();if(navigator.vibrate)try{navigator.vibrate(12)}catch(e){}}
}
function lyAlvo(x,y){
  const d=lyD,cs=[...d.p.children].filter(c=>c.classList.contains('card')&&c!==d.c);let best=null,bd=1e9;
  cs.forEach(c=>{const r=c.getBoundingClientRect(),cx=r.left+r.width/2,cy=r.top+r.height/2,dd=Math.hypot(x-cx,(y-cy)*1.4);if(dd<bd){bd=dd;best=c}});
  if(!best){d.alvo=null;return}
  const r=best.getBoundingClientRect(),pr=d.p.getBoundingClientRect(),vert=r.width<pr.width*.8;
  d.alvo=best;d.antes=vert&&y>=r.top&&y<=r.bottom?x<r.left+r.width/2:y<r.top+r.height/2;
  d.mk.style.cssText=vert?`left:${(d.antes?r.left:r.right)-2}px;top:${r.top}px;width:4px;height:${r.height}px`
    :`left:${r.left}px;top:${(d.antes?r.top:r.bottom)-2}px;width:${r.width}px;height:4px`;
}
function lyPos(){
  const d=lyD;if(!d||!d.ativo)return;
  d.c.style.transform=`translate(${d.cx-d.x0}px,${d.cy-d.y0+(window.scrollY-d.sy0)}px) scale(1.02)`;
  lyAlvo(d.cx,d.cy);
}
function lyMove(e){
  const d=lyD;if(!d||e.pointerId!==d.pid)return;
  if(!d.ativo){if(Math.hypot(e.clientX-d.x0,e.clientY-d.y0)>8)lyFim(true);return}   // mexeu antes do tempo = rolagem/seleção normal
  e.preventDefault();if(Math.hypot(e.clientX-d.x0,e.clientY-d.y0)>8)d.moveu=true;d.cx=e.clientX;d.cy=e.clientY;lyPos();
}
function lyComeca(){
  const d=lyD;if(!d)return;d.ativo=true;
  d.mk=document.createElement('div');d.mk.className='ly-mk';document.body.appendChild(d.mk);
  d.c.classList.add('ly-drag');document.body.classList.add('ly-on');
  try{d.c.setPointerCapture(d.pid)}catch(e){}
  if(navigator.vibrate)try{navigator.vibrate(25)}catch(e){}
  d.cx=d.x0;d.cy=d.y0;lyPos();
  d.auto=setInterval(()=>{const h=innerHeight;if(d.cy<70)scrollBy(0,-14);else if(d.cy>h-70)scrollBy(0,14);else return;lyPos()},16);
}
function lyIni(){
  const app=document.getElementById('app');if(!app||app._ly)return;app._ly=1;
  app.addEventListener('pointerdown',e=>{
    if(lyD||tela==='quiz'||tela==='fim'||(e.pointerType==='mouse'&&e.button!==0))return;
    const c=e.target.closest&&e.target.closest('.card');if(!c||e.target.closest(lyIgnora))return;
    const p=c.parentElement;if(!p||[...p.children].filter(x=>x.classList.contains('card')).length<2)return;
    lyD={c,p,x0:e.clientX,y0:e.clientY,sy0:window.scrollY,pid:e.pointerId,ativo:false};
    lyD.timer=setTimeout(lyComeca,LY_HOLD);
  });
  document.addEventListener('pointermove',lyMove,{passive:false});
  document.addEventListener('pointerup',e=>{if(lyD&&e.pointerId===lyD.pid)lyFim(false)});
  document.addEventListener('pointercancel',e=>{if(lyD&&e.pointerId===lyD.pid&&!lyD.ativo)lyFim(true)});
  document.addEventListener('keydown',e=>{if(e.key==='Escape'&&lyD)lyFim(true)});
  // enquanto arrasta: sem rolagem do toque, sem seleção de texto, sem menu de contexto
  document.addEventListener('touchmove',e=>{if(lyD&&lyD.ativo)e.preventDefault()},{passive:false});
  document.addEventListener('selectstart',e=>{if(lyD&&lyD.ativo)e.preventDefault()});
  app.addEventListener('contextmenu',e=>{if(lyD)e.preventDefault()});
  // o clique que vem logo depois de soltar o cartão não deve acionar nada dentro dele
  document.addEventListener('click',e=>{if(lyEngole){lyEngole=0;e.stopPropagation();e.preventDefault()}},true);
  new MutationObserver(()=>lyAplica()).observe(app,{childList:true});
  lyAplica();
}
// Mantém a chave interna e a ordem salva das abas; só o rótulo muda.
const lyCalendario=TABS.find(t=>t[0]==='semana');if(lyCalendario)lyCalendario[1]='Calendário';
delete KEYLAB.smurg;KG.sem=KG.sem.filter(k=>k!=='smurg');
lyIni();
// 1.49: a cor da barra de status/aba do navegador acompanha o tema escolhido no app (as duas metas theme-color recebem a mesma cor).
function lyTemaCor(){
  const cor=getComputedStyle(document.documentElement).getPropertyValue('--band').trim();
  if(cor)document.querySelectorAll('meta[name="theme-color"]').forEach(m=>m.setAttribute('content',cor));
}
lyTemaCor();
new MutationObserver(lyTemaCor).observe(document.documentElement,{attributes:true,attributeFilter:['data-theme']});
if(typeof matchMedia==='function')matchMedia('(prefers-color-scheme: dark)').addEventListener?.('change',lyTemaCor);
// 1.84.0: celular (<=600px) — a barra inferior mostra Notas, Tarefas, Flashcards e Questoes; o resto vai em "Mais". Os botoes sao os MESMOS do #nav
// (so ganham a classe nav-extra); o painel do "Mais" copia o onclick de cada um, sem logica nova de navegacao.
(function(){
  if(typeof matchMedia!=='function'||typeof MutationObserver!=='function')return;
  const n=document.getElementById('nav');if(!n)return;
  const mq=matchMedia('(max-width:600px)'),PREF=['notas','tarefas','fc','questoes'],MAX=4,MAISD=['estudar','banco','hoje','painel'];
  const fecha=()=>{document.getElementById('nav_mais')?.remove();n.querySelector('.nav-mais')?.classList.remove('aberto')};
  const abre=()=>{
    if(document.getElementById('nav_mais')){fecha();return}
    const s=document.createElement('div');s.id='nav_mais';s.setAttribute('role','menu');
    n.querySelectorAll('button.nav-extra').forEach(b=>{const c=document.createElement('button');c.type='button';c.dataset.k=b.dataset.k;c.textContent=b.textContent;if(b.classList.contains('on'))c.className='on';c.setAttribute('onclick',b.getAttribute('onclick'));c.addEventListener('click',fecha);s.appendChild(c)});
    document.body.appendChild(s);const mb=n.querySelector('.nav-mais');mb?.classList.add('aberto');
    if(!mq.matches&&mb){const r=mb.getBoundingClientRect();s.style.top=Math.round(r.bottom+6)+'px';s.style.left=Math.max(8,Math.min(Math.round(r.left),innerWidth-s.offsetWidth-8))+'px'}
  };
  const mo=new MutationObserver(()=>ajusta());
  function ajusta(){
    mo.disconnect();fecha();
    n.querySelectorAll('.nav-mais').forEach(x=>x.remove());
    const bs=[...n.querySelectorAll('button[data-k]')],vis=new Set(bs.filter(b=>PREF.includes(b.dataset.k)));
    bs.forEach(b=>{if(vis.size<MAX&&!vis.has(b))vis.add(b)});
    // 1.85.0: no computador, Estudar, Banco, Hoje e Painel saem da fileira e vao no menu "Mais" (dropdown); no celular vale a regra das 4 abas
    bs.forEach(b=>b.classList.toggle('nav-extra',mq.matches?bs.length>MAX&&!vis.has(b):MAISD.includes(b.dataset.k)));
    if(bs.some(b=>b.classList.contains('nav-extra'))){const m=document.createElement('button');m.type='button';m.className='nav-mais'+(bs.some(b=>b.classList.contains('nav-extra')&&b.classList.contains('on'))?' on':'');m.setAttribute('aria-haspopup','true');m.textContent='Mais';m.onclick=abre;n.appendChild(m)}
    mo.observe(n,{childList:true});
  }
  document.addEventListener('pointerdown',e=>{if(!e.target.closest('#nav_mais,.nav-mais'))fecha()});
  document.addEventListener('keydown',e=>{if(e.key==='Escape')fecha()});
  mq.addEventListener?.('change',ajusta);
  ajusta();
})();
// 1.85.0: Configuracoes em painel flutuante (engrenagem no topo): fecha com Esc, clique fora ou X. O conteudo e o MESMO vConfig() da antiga aba;
// render() repinta o painel (cfgPainelPinta), entao os botoes internos que chamam render() continuam funcionando.
function cfgPainelAberto(){return !!document.getElementById('cfg_painel')}
function cfgPainelAbre(){
  if(cfgPainelAberto())return;
  const bg=document.createElement('div');bg.id='cfg_painel';bg.className='cfg-bg';
  bg.innerHTML='<div class="cfg-pn" role="dialog" aria-modal="true" aria-label="Configurações" tabindex="-1"><button type="button" class="cfg-x" aria-label="Fechar" title="Fechar (Esc)" onclick="cfgPainelFecha()">✕</button><h2 class="cfg-t">Configurações</h2><div id="cfg_corpo"></div></div>';
  bg.addEventListener('pointerdown',e=>{if(e.target===bg)cfgPainelFecha()});
  document.body.appendChild(bg);cfgPainelPinta();
  document.getElementById('cfg_btn')?.classList.add('on');
  bg.firstChild.focus({preventScroll:true});
}
function cfgPainelPinta(){
  const c=document.getElementById('cfg_corpo');if(!c)return;
  const pn=c.parentElement,y=pn.scrollTop;c.innerHTML=vConfig();pn.scrollTop=y;
}
function cfgPainelFecha(){document.getElementById('cfg_painel')?.remove();document.getElementById('cfg_btn')?.classList.remove('on')}
function cfgPainelAlterna(){cfgPainelAberto()?cfgPainelFecha():cfgPainelAbre()}
document.addEventListener('keydown',e=>{if(e.key==='Escape'&&cfgPainelAberto()){e.preventDefault();cfgPainelFecha()}});
// 1.86.0: celular — com o teclado aberto (campo de texto focado ou visualViewport bem menor) a barra inferior de abas some (nao sobe acima do teclado)
(function(){
  if(typeof matchMedia!=='function'||typeof document==='undefined')return;
  const mq=matchMedia('(max-width:600px)'),vv=window.visualViewport;
  const txt=el=>!!(el&&el.matches&&el.matches('textarea,select,[contenteditable="true"],[contenteditable=""],input:not([type=checkbox]):not([type=radio]):not([type=button]):not([type=submit]):not([type=range]):not([type=file]):not([type=color])'));
  const f=()=>{const kb=!!vv&&innerHeight-vv.height-vv.offsetTop>120;document.body.classList.toggle('kb-aberto',mq.matches&&kb)   /* 1.87: so teclado aberto de verdade esconde a barra de abas e o +; foco sem teclado nao (a barra ficava presa sumida) */};
  let t=0;document.addEventListener('focusin',()=>{clearTimeout(t);f()});document.addEventListener('focusout',()=>{clearTimeout(t);t=setTimeout(f,200)});
  vv?.addEventListener('resize',f);mq.addEventListener?.('change',f);
})();
// 1.86.0: visualizador de imagem — deslizar para cima/baixo com a imagem sem zoom fecha (alem do botao Fechar e do toque no fundo)
(function(){
  const st=document.getElementById('zst');if(!st)return;let x0=0,y0=0,ok=false;
  st.addEventListener('pointerdown',e=>{ok=zp.size===0&&!e.target.closest('.znav,#zcap');x0=e.clientX;y0=e.clientY},true);
  st.addEventListener('pointerup',e=>{const dy=e.clientY-y0;if(ok&&zs<=1.05&&Math.abs(dy)>110&&Math.abs(dy)>Math.abs(e.clientX-x0)*1.5)zClose();ok=false});
})();
// 1.86.0: transicao curta (fade + deslize ~180 ms) ao trocar de aba; respeita prefers-reduced-motion e nao repete a cada re-render
(function(){
  if(typeof go!=='function'||typeof matchMedia!=='function')return;
  const orig=go;let tm=0;
  go=function(){
    const r=orig.apply(this,arguments),a=document.getElementById('app');
    if(a&&!matchMedia('(prefers-reduced-motion: reduce)').matches){a.classList.remove('tr-in');void a.offsetWidth;a.classList.add('tr-in');clearTimeout(tm);tm=setTimeout(()=>a.classList.remove('tr-in'),260)}
    return r;
  };
})();
render();