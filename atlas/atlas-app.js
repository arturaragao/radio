// Atlas Vivo 2.2.0: hierarquia limpa (Área > Pilar > Tópico), pasta dedicada na lateral,
// editores Tiptap sempre vivos com barra no topo e clique-e-segurar para editar títulos.
const AREAS = ['Tórax', 'Neuro e Cabeça & Pescoço', 'Abdome', 'Mama', 'MSK', 'Geral'];
const PILARES = ['Anatomia', 'Padrões de Imagem', 'Doenças', 'Contexto Clínico'];
const LS_CFG_KEY = 'bcbr_notas_atlas_v1';
const HOLD_MS = 350;
const MOVE_PX = 6;

let _ctx = null;
let _gen = 0;
let _ui = { organizando: false, busca: '', abertos: new Set(), areaFoco: '' };

function norm(s) {
  return String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().toLowerCase();
}

function esc(s) {
  return String(s || '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function ordemAreas(cfg) {
  const saved = Array.isArray(cfg?.ordemAreas) ? cfg.ordemAreas.filter(a => AREAS.includes(a)) : [];
  const out = [...saved];
  for (const a of AREAS) if (!out.includes(a)) out.push(a);
  return out;
}

function ordemLista(saved, originais) {
  const s = Array.isArray(saved) ? saved.filter(x => originais.includes(x)) : [];
  for (const x of originais) if (!s.includes(x)) s.push(x);
  return s;
}

function detectaArea(titulo) {
  const t = norm(titulo);
  if (/seio|paranasal|cerebr|neuro|cranio|cabeca|pescoco|glioblastoma|meningioma|avc|orbita/.test(t)) return 'Neuro e Cabeça & Pescoço';
  if (/mama|bi-?rads|mamogr/.test(t)) return 'Mama';
  if (/abdome|abdominal|duoden|intestinal|hepat|figado|rim|renais|pancrea|vesicula|biliar|clinico-radiolog/.test(t)) return 'Abdome';
  if (/joelho|ombro|quadril|tornozelo|punho|coluna|osseo|msk|musculo/.test(t)) return 'MSK';
  if (/torax|pulm|nodulo|tuberculose|hiv|srrj|bronqu|pleur|mediastin/.test(t)) return 'Tórax';
  return 'Geral';
}

function detectaPilar(tituloTopico, tituloAula) {
  const t = norm(tituloTopico);
  const a = norm(tituloAula);
  if (/anatomia|seios paranasais|cavidade nasal|septo|conchas|vias de drenagem|nasolacrimal|canais neurovasculares|variantes|lamina papiracea|processo uncinado|fossa olfatoria|esfenoide|etmoidais/.test(t)) {
    return 'Anatomia';
  }
  if (/padroes|nodulo pulmonar|pseudonodulo|manejo de nodulos|fleischner|bi-?rads|visao geral e classificacao|visao geral, indicacoes|abordagem sistematica|protocolo|ecotextura|indicacoes/.test(t)) {
    return 'Padrões de Imagem';
  }
  if (/quadro clinico|estratificacao por cd4|resumo pre-operatorio|close|diagnostico diferencial/.test(t) || (/hiv/.test(a) && /visao geral/.test(t))) {
    return 'Contexto Clínico';
  }
  return 'Doenças';
}

function chaveTopico(titulo) {
  let s = norm(titulo).replace(/\(\+\)/g, '').replace(/\([^)]*\)/g, '').replace(/\s+/g, ' ').trim();
  if (!s) return '';
  if (/^tuberculose\b/.test(s)) return 'tuberculose';
  if (/^(aspergil|abpa\b)/.test(s)) return 'aspergilose';
  if (/^criptococ/.test(s)) return 'criptococose';
  if (/^linfoma\b/.test(s)) return 'linfoma';
  if (/^metastase/.test(s)) return 'metastases';
  if (/^nodulo pulmonar/.test(s)) return 'nodulo pulmonar';
  if (/^seios paranasais|^visao geral e seios paranasais/.test(s)) return 'seios paranasais';
  if (/^glioblastoma/.test(s)) return 'glioblastoma';
  if (/^oligodendroglioma/.test(s)) return 'oligodendroglioma';
  if (/^astrocitoma/.test(s)) return 'astrocitoma';
  if (/^pneumonia em organizacao/.test(s)) return 'pneumonia em organizacao';
  if (/^pneumatocele/.test(s)) return 'pneumatocele';
  if (/^histiocitose/.test(s)) return 'histiocitose de langerhans';
  if (/^pseudoprogressao/.test(s)) return 'pseudoprogressao na imunoterapia';
  return s.replace(/[:\-–—.,;]+$/, '').trim();
}

function tituloCanonico(titulo) {
  const s = String(titulo || '').replace(/\s*\(\+\)\s*/g, ' ').replace(/\s+/g, ' ').trim();
  return s || 'Tópico sem título';
}

function txtNo(n) {
  if (!n || typeof n !== 'object') return '';
  if (n.type === 'text') return n.text || '';
  return (n.content || []).map(txtNo).join('');
}

function ehConceitosChave(titulo) {
  const t = norm(titulo);
  return t === 'conceitos chave' || t === 'perolas da sessao';
}

function renderInline(nodes) {
  if (!Array.isArray(nodes)) return '';
  return nodes.map(n => {
    if (!n || typeof n !== 'object') return '';
    if (n.type === 'hardBreak') return '<br>';
    if (n.type !== 'text') return '';
    let h = esc(n.text || '');
    for (const m of (n.marks || [])) {
      if (!m || typeof m !== 'object') continue;
      if (m.type === 'bold') h = `<b>${h}</b>`;
      else if (m.type === 'italic') h = `<i>${h}</i>`;
      else if (m.type === 'underline') h = `<u>${h}</u>`;
      else if (m.type === 'strike') h = `<s>${h}</s>`;
      else if (m.type === 'highlight') h = `<span style="background:${esc(m.attrs?.color || 'var(--ntb-amarelo)')};border-radius:3px;padding:0 2px">${h}</span>`;
      else if (m.type === 'textStyle') {
        const st = [];
        if (m.attrs?.backgroundColor) st.push(`background:${esc(m.attrs.backgroundColor)};border-radius:3px;padding:0 2px`);
        if (m.attrs?.color) st.push(`color:${esc(m.attrs.color)}`);
        if (m.attrs?.codigo) h = `<code class="nt-code">${h}</code>`;
        else if (st.length) h = `<span style="${st.join(';')}">${h}</span>`;
      }
    }
    return h;
  }).join('');
}

function ehPastaAulas(pastaTitulo) {
  return norm(pastaTitulo) === 'aulas';
}

function contaImgsNo(n) {
  if (!n || typeof n !== 'object') return 0;
  let k = n.type === 'image' ? 1 : 0;
  for (const c of (n.content || [])) k += contaImgsNo(c);
  return k;
}

function lerConfigLocal(deps) {
  const deSm = deps.lerConfig?.();
  if (deSm && typeof deSm === 'object') return JSON.parse(JSON.stringify(deSm));
  try {
    const raw = localStorage.getItem(LS_CFG_KEY);
    if (raw) return JSON.parse(raw);
  } catch (e) {}
  return { v: 1, aulas: {}, extras: [] };
}

function gravaConfigLocal(deps, cfg) {
  try { localStorage.setItem(LS_CFG_KEY, JSON.stringify(cfg)); } catch (e) {}
  deps.salvarConfig?.(cfg);
}

function listaCandidatasAulas(deps, cfg) {
  const pastas = new Map((deps.listarPastas() || []).map(p => [p.id, p.titulo || '']));
  const todas = deps.listarPaginas() || [];
  const extras = new Set(Array.isArray(cfg.extras) ? cfg.extras : []);
  const out = [];
  for (const p of todas) {
    if (!p?.id || p.id === 'notas') continue;
    const pNome = pastas.get(p.pasta || '') || '';
    const naPastaAulas = ehPastaAulas(pNome);
    if (naPastaAulas && !p.oculta && /^(torax|abdome|mama|neuro e cabeca & pescoco|neuro e cabeca e pescoco)$/.test(norm(p.titulo))) continue;
    if (naPastaAulas || extras.has(p.id) || cfg.aulas?.[p.id]) {
      out.push({ ...p, pastaNome: pNome });
    }
  }
  return out;
}

async function carregaAulasComConteudo(deps, candidatas, cfg) {
  return Promise.all(candidatas.map(async meta => {
    let pg = null;
    try { pg = await deps.abrirPagina(meta.id); } catch (e) { pg = null; }
    const blocos = Array.isArray(pg?.doc?.blocos) ? pg.doc.blocos : [];
    const nImgs = blocos.reduce((s, b) => s + contaImgsNo(b.conteudo), 0);
    const nToggles = blocos.filter(b => b?.conteudo?.type === 'details').length;
    const conf = cfg.aulas?.[meta.id] || { ativo: true, area: detectaArea(meta.titulo) };
    return {
      id: meta.id,
      titulo: pg?.titulo || meta.titulo || 'Sem título',
      atualizado: pg?.atualizado || meta.atualizado || '',
      ativo: conf.ativo !== false,
      area: AREAS.includes(conf.area) ? conf.area : detectaArea(meta.titulo),
      blocos,
      nImgs,
      nToggles,
    };
  }));
}

function agregaHierarquia(aulasAtivas, busca, ordAreas, areaFiltro) {
  const q = norm(busca);
  const arvore = new Map();
  const listaAreas = areaFiltro ? [areaFiltro] : ordAreas;
  for (const a of listaAreas) {
    const mp = new Map();
    for (const p of PILARES) mp.set(p, new Map());
    arvore.set(a, mp);
  }

  let totalTopicos = 0;
  let totalImgs = 0;
  let totalAulas = 0;

  for (const aula of aulasAtivas) {
    if (areaFiltro && aula.area !== areaFiltro) continue;
    totalAulas++;
    const mapaArea = arvore.get(aula.area) || arvore.get('Geral');
    if (!mapaArea) continue;
    for (const b of aula.blocos) {
      const c = b?.conteudo;
      if (!c || c.type !== 'details') continue;
      const kids = c.content || [];
      if (kids.length !== 2) continue;
      const titBruto = txtNo(kids[0]).trim();
      if (!titBruto || ehConceitosChave(titBruto)) continue;
      const corpoTxt = norm(txtNo(kids[1]));
      if (q && !norm(titBruto).includes(q) && !corpoTxt.includes(q) && !norm(aula.titulo).includes(q)) continue;

      const pilar = detectaPilar(titBruto, aula.titulo);
      const mapaPilar = mapaArea.get(pilar) || mapaArea.get('Doenças');
      const chave = chaveTopico(titBruto) || norm(titBruto);
      if (!mapaPilar.has(chave)) {
        mapaPilar.set(chave, {
          chave,
          titulo: tituloCanonico(titBruto),
          tituloHtml: renderInline(kids[0].content),
          temPlus: /\(\+\)/.test(titBruto),
          contribuicoes: [],
        });
        totalTopicos++;
      }
      const grp = mapaPilar.get(chave);
      if (!grp.temPlus && /\(\+\)/.test(titBruto)) {
        grp.temPlus = true;
        grp.tituloHtml = renderInline(kids[0].content);
      }
      const nImgsBloco = contaImgsNo(c);
      totalImgs += nImgsBloco;
      grp.contribuicoes.push({
        aulaId: aula.id,
        aulaTitulo: aula.titulo,
        blocoId: b.id,
        tituloOriginal: titBruto,
        nImgs: nImgsBloco,
      });
    }
  }
  return { arvore, totalTopicos, totalImgs, totalAulas };
}

function posicionarCaretNoPonto(el, x, y) {
  try {
    const sel = window.getSelection();
    if (!sel) return;
    let range = null;
    if (document.caretRangeFromPoint) {
      range = document.caretRangeFromPoint(x, y);
    } else if (document.caretPositionFromPoint) {
      const p = document.caretPositionFromPoint(x, y);
      if (p) {
        range = document.createRange();
        range.setStart(p.offsetNode, p.offset);
      }
    }
    if (range && el.contains(range.startContainer)) {
      range.collapse(true);
      sel.removeAllRanges();
      sel.addRange(range);
      return;
    }
    range = document.createRange();
    range.selectNodeContents(el);
    range.collapse(false);
    sel.removeAllRanges();
    sel.addRange(range);
  } catch (e) {}
}

function ligaHoldSummary(summaryEl, onSalvar, onReordenar) {
  const span = summaryEl.querySelector('.atl-sum-txt');
  const det = summaryEl.closest('details.atl-tgl');
  if (!span || !det) return;
  let hold = null;
  let arrasto = null;
  let editando = false;
  let acabouDeEditar = 0;
  let acabouDeArrastar = 0;
  let origHtml = '';
  let origTxt = '';

  const finalizar = (salvar) => {
    if (!editando) return;
    editando = false;
    acabouDeEditar = Date.now();
    hold = null;
    span.contentEditable = 'false';
    span.classList.remove('atl-editando-tit');
    const novo = (span.textContent || '').replace(/\s+/g, ' ').trim();
    if (salvar && novo && novo !== origTxt) {
      span.textContent = novo;
      onSalvar(novo);
    } else {
      span.innerHTML = origHtml;
    }
  };

  const iniciarEdicao = (x, y) => {
    if (editando || arrasto) return;
    editando = true;
    origHtml = span.innerHTML;
    origTxt = (span.textContent || '').replace(/\s+/g, ' ').trim();
    span.contentEditable = 'true';
    span.classList.add('atl-editando-tit');
    span.focus();
    posicionarCaretNoPonto(span, x, y);
  };

  const limpaMarcasArrasto = (pai) => {
    pai?.querySelectorAll(':scope > details.atl-tgl').forEach(x => {
      x.classList.remove('atl-arrastando', 'atl-alvo-antes', 'atl-alvo-depois');
    });
  };

  const atualizaAlvoArrasto = () => {
    if (!arrasto) return;
    const { irmaos, y } = arrasto;
    limpaMarcasArrasto(arrasto.pai);
    det.classList.add('atl-arrastando');
    const outros = irmaos.filter(x => x !== det);
    if (!outros.length) { arrasto.alvo = null; return; }
    let ref = null;
    for (const x of outros) {
      const r = x.getBoundingClientRect();
      if (y < r.top + r.height / 2) { ref = x; break; }
    }
    const alvoEl = ref || outros[outros.length - 1];
    const depois = !ref;
    alvoEl.classList.add(depois ? 'atl-alvo-depois' : 'atl-alvo-antes');
    arrasto.alvo = { el: alvoEl, depois };
  };

  const terminaArrasto = (aplica) => {
    if (!arrasto) return;
    const a = arrasto;
    arrasto = null;
    acabouDeArrastar = Date.now();
    limpaMarcasArrasto(a.pai);
    try { summaryEl.releasePointerCapture?.(a.pid); } catch (e) {}
    if (aplica && a.alvo && typeof onReordenar === 'function') {
      const ids = a.irmaos.map(x => x.dataset.ordId).filter(Boolean);
      const meuId = det.dataset.ordId;
      const alvoId = a.alvo.el.dataset.ordId;
      const semMim = ids.filter(x => x !== meuId);
      let idx = semMim.indexOf(alvoId);
      if (idx >= 0) {
        if (a.alvo.depois) idx++;
        semMim.splice(idx, 0, meuId);
        if (semMim.join('\0') !== ids.join('\0')) onReordenar(semMim);
      }
    }
  };

  summaryEl.addEventListener('pointerdown', e => {
    if (editando || e.button !== 0 || e.ctrlKey || e.metaKey || e.shiftKey) return;
    if (hold?.timer) clearTimeout(hold.timer);
    const naAlca = !!e.target.closest('.atl-alca');
    hold = { t: Date.now(), x: e.clientX, y: e.clientY, pid: e.pointerId, segurou: false, timer: 0, naAlca };
    if (!naAlca) {
      hold.timer = setTimeout(() => {
        if (!hold || arrasto) return;
        hold.timer = 0;
        hold.segurou = true;
        iniciarEdicao(hold.x, hold.y);
      }, HOLD_MS);
    }
  });

  summaryEl.addEventListener('pointermove', e => {
    if (arrasto && e.pointerId === arrasto.pid) {
      e.preventDefault();
      arrasto.y = e.clientY;
      atualizaAlvoArrasto();
      return;
    }
    if (!hold || editando) return;
    const dist = Math.hypot(e.clientX - hold.x, e.clientY - hold.y);
    const lim = hold.naAlca ? 3 : MOVE_PX;
    if (dist > lim) {
      if (hold.timer) { clearTimeout(hold.timer); hold.timer = 0; }
      if (typeof onReordenar === 'function' && det.parentElement) {
        const pai = det.parentElement;
        const cls = det.classList.contains('atl-tgl-area') ? 'atl-tgl-area'
          : det.classList.contains('atl-tgl-pilar') ? 'atl-tgl-pilar' : 'atl-tgl-topico';
        const irmaos = [...pai.children].filter(x => x.matches(`details.${cls}`));
        if (irmaos.length > 1) {
          arrasto = { pid: hold.pid, pai, irmaos, y: e.clientY, alvo: null };
          hold = null;
          try { summaryEl.setPointerCapture?.(e.pointerId); } catch (err) {}
          atualizaAlvoArrasto();
        }
      }
    }
  });

  const limpaHold = (e, aplica) => {
    if (arrasto && (!e || e.pointerId === arrasto.pid)) terminaArrasto(aplica);
    if (hold?.timer) { clearTimeout(hold.timer); hold.timer = 0; }
  };
  summaryEl.addEventListener('pointerup', e => limpaHold(e, true));
  summaryEl.addEventListener('pointercancel', e => { limpaHold(e, false); hold = null; });

  summaryEl.addEventListener('click', e => {
    const h = hold;
    hold = null;
    if (h?.timer) clearTimeout(h.timer);
    if (e.target.closest('.atl-alca')) {
      e.preventDefault();
      e.stopPropagation();
      return;
    }
    if (editando || (Date.now() - acabouDeEditar < 200) || (Date.now() - acabouDeArrastar < 200)) {
      e.preventDefault();
      e.stopPropagation();
      return;
    }
    if (h && (h.segurou || Date.now() - h.t >= HOLD_MS)) {
      e.preventDefault();
      e.stopPropagation();
    }
  });

  span.addEventListener('keydown', e => {
    if (!editando) return;
    e.stopPropagation();
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      finalizar(true);
    } else if (e.key === 'Escape') {
      e.preventDefault();
      finalizar(false);
    }
  });

  span.addEventListener('keyup', e => {
    if (!editando) return;
    e.stopPropagation();
    if (e.key === ' ') e.preventDefault();
  });

  span.addEventListener('blur', () => finalizar(true));
}

function sincronizaEditoresTopico(detailsEl, deps) {
  if (!detailsEl) return;
  const hosts = detailsEl.querySelectorAll('.atl-ed-host');
  if (detailsEl.open) {
    hosts.forEach(host => {
      if (host.dataset.atlMontado === '1') return;
      host.dataset.atlMontado = '1';
      deps.montarEditorBloco?.(host, host.dataset.aulaId, host.dataset.blocoId);
    });
  } else {
    hosts.forEach(host => {
      if (host.dataset.atlMontado !== '1') return;
      delete host.dataset.atlMontado;
      deps.desmontarEditorBloco?.(`${host.dataset.aulaId}::${host.dataset.blocoId}`);
    });
  }
}

function renderPilaresHtml(nomeArea, mapaPilares, cfg, q, abertos) {
  let pilaresHtml = '';
  let nArea = 0;
  const pilaresOrd = ordemLista(cfg.ordemPilares?.[nomeArea], [...mapaPilares.keys()]);
  for (const nomePilar of pilaresOrd) {
    const mapaTopicos = mapaPilares.get(nomePilar);
    if (!mapaTopicos || !mapaTopicos.size) continue;
    nArea += mapaTopicos.size;
    const pKey = `p:${nomeArea}:${nomePilar}`;
    const pOpen = q || abertos.has(pKey);
    const pNomeExib = cfg.nomesPilares?.[pKey] || nomePilar;

    const topicosOrd = ordemLista(cfg.ordemTopicos?.[pKey], [...mapaTopicos.keys()]);
    const topicosHtml = topicosOrd.map(ch => {
      const grp = mapaTopicos.get(ch);
      const tKey = `t:${nomeArea}:${nomePilar}:${grp.chave}`;
      const tOpen = q || abertos.has(tKey);
      const multi = grp.contribuicoes.length > 1;
      const badge = multi ? `<span class="atl-count">${grp.contribuicoes.length} aulas</span>` : '';
      const sumHtml = (multi && cfg.nomesTopicos?.[grp.chave])
        ? esc(cfg.nomesTopicos[grp.chave])
        : (grp.tituloHtml || esc(grp.titulo));

      const contribsHtml = grp.contribuicoes.map(ct => `
        <div class="atl-contrib" data-aula-id="${esc(ct.aulaId)}" data-bloco-id="${esc(ct.blocoId)}">
          <div class="atl-origem">
            <span class="atl-origem-nome">${esc(ct.aulaTitulo)}${multi && norm(ct.tituloOriginal) !== norm(grp.titulo) ? ` · ${esc(ct.tituloOriginal)}` : ''}</span>
            <button type="button" class="atl-link-bt" data-atl-abrir="${esc(ct.aulaId)}" title="Abrir aula original">↗</button>
          </div>
          <div class="atl-ed-host" data-aula-id="${esc(ct.aulaId)}" data-bloco-id="${esc(ct.blocoId)}"></div>
        </div>`).join('');

      const tMeta = multi ? `data-topico-chave="${esc(grp.chave)}"` : `data-aula-id="${esc(grp.contribuicoes[0].aulaId)}" data-bloco-id="${esc(grp.contribuicoes[0].blocoId)}"`;
      return `
        <details class="atl-tgl atl-tgl-topico" data-atl-key="${esc(tKey)}" data-ord-id="${esc(grp.chave)}"${tOpen ? ' open' : ''}>
          <summary ${tMeta}><span class="atl-alca" title="Arraste para reordenar" aria-hidden="true">⋮⋮</span><span class="atl-seta" aria-hidden="true"><svg class="nt-seta-ic" viewBox="0 0 12 12" width="10" height="10" aria-hidden="true"><path d="M3.5 2L9.5 6L3.5 10Z" fill="currentColor"/></svg></span><span class="atl-sum-txt">${sumHtml}</span></summary>
          <div class="atl-tgl-body">${contribsHtml}</div>
        </details>`;
    }).join('');

    pilaresHtml += `
      <details class="atl-tgl atl-tgl-pilar" data-atl-key="${esc(pKey)}" data-ord-id="${esc(nomePilar)}"${pOpen ? ' open' : ''}>
        <summary data-pilar-key="${esc(pKey)}" data-area-chave="${esc(nomeArea)}"><span class="atl-alca" title="Arraste para reordenar" aria-hidden="true">⋮⋮</span><span class="atl-seta" aria-hidden="true"><svg class="nt-seta-ic" viewBox="0 0 12 12" width="10" height="10" aria-hidden="true"><path d="M3.5 2L9.5 6L3.5 10Z" fill="currentColor"/></svg></span><span class="atl-sum-txt">${esc(pNomeExib)}</span></summary>
        <div class="atl-tgl-body">${topicosHtml}</div>
      </details>`;
  }
  return { pilaresHtml, nArea };
}

function pinta(semSalvarAbertos = false) {
  if (!_ctx || !_ctx.raiz?.isConnected) return;
  const { raiz, deps, cfg, aulas, organizando, busca, abertos, areaFoco } = _ctx;

  if (!semSalvarAbertos) {
    raiz.querySelectorAll('details[data-atl-key]').forEach(d => {
      if (d.open) abertos.add(d.dataset.atlKey);
      else abertos.delete(d.dataset.atlKey);
    });
  }
  deps.desmontarEditorBloco?.();

  const ativas = aulas.filter(a => a.ativo);
  const ord = ordemAreas(cfg);
  const { arvore, totalTopicos, totalImgs, totalAulas } = agregaHierarquia(ativas, '', ord, areaFoco || '');
  const q = '';

  let orgHtml = '';
  if (organizando) {
    const linhas = aulas.map(a => `
      <div class="atl-org-row" data-aula-id="${esc(a.id)}">
        <label class="atl-check">
          <input type="checkbox" class="atl-chk-aula" data-id="${esc(a.id)}"${a.ativo ? ' checked' : ''}>
        </label>
        <span class="atl-org-tit">${esc(a.titulo)}</span>
        <span class="atl-org-meta">${a.nToggles} tópicos · ${a.nImgs} imgs</span>
        <select class="atl-area-sel" data-id="${esc(a.id)}" aria-label="Área de ${esc(a.titulo)}">
          ${ord.map(ar => `<option value="${esc(ar)}"${ar === a.area ? ' selected' : ''}>${esc(ar)}</option>`).join('')}
        </select>
        <button type="button" class="atl-link-bt" data-atl-abrir="${esc(a.id)}" title="Abrir aula original">↗</button>
      </div>`).join('');

    const extrasDisp = (deps.listarPaginas() || [])
      .filter(p => p?.id && p.id !== 'notas' && !aulas.some(a => a.id === p.id))
      .sort((a, b) => String(a.titulo || '').localeCompare(String(b.titulo || ''), 'pt-BR'));

    const ordAreasHtml = ord.map((ar, i) => `
      <div class="atl-ord-row" data-area="${esc(ar)}">
        <span class="atl-ord-nome">${esc(cfg.nomesAreas?.[ar] || ar)}</span>
        <button type="button" class="atl-link-bt" data-atl-area-up="${i}" title="Subir área" aria-label="Subir ${esc(ar)}"${i === 0 ? ' disabled' : ''}>↑</button>
        <button type="button" class="atl-link-bt" data-atl-area-down="${i}" title="Descer área" aria-label="Descer ${esc(ar)}"${i === ord.length - 1 ? ' disabled' : ''}>↓</button>
      </div>`).join('');

    orgHtml = `
      <div class="atl-org-painel">
        <div class="atl-org-lista">${linhas || '<p class="mut">Nenhuma aula encontrada.</p>'}</div>
        ${extrasDisp.length ? `
          <div class="atl-org-extra">
            <select id="atl_extra_sel" aria-label="Incluir outra página no Atlas">
              <option value="">+ Incluir outra página das Notas…</option>
              ${extrasDisp.map(p => `<option value="${esc(p.id)}">${esc(p.titulo || 'Sem título')}</option>`).join('')}
            </select>
            <button type="button" class="atl-link-bt" id="atl_extra_add">Adicionar</button>
          </div>` : ''}
        <div class="atl-ord-areas">
          <div class="atl-ord-titulo">Ordem das áreas</div>
          <div class="atl-ord-lista">${ordAreasHtml}</div>
        </div>
      </div>`;
  }

  let arvoreHtml = '';
  if (areaFoco) {
    const mapaPilares = arvore.get(areaFoco);
    if (mapaPilares) {
      arvoreHtml = renderPilaresHtml(areaFoco, mapaPilares, cfg, q, abertos).pilaresHtml;
    }
  } else {
    for (const [nomeArea, mapaPilares] of arvore.entries()) {
      const { pilaresHtml, nArea } = renderPilaresHtml(nomeArea, mapaPilares, cfg, q, abertos);
      if (!nArea) continue;
      const aKey = `a:${nomeArea}`;
      const aOpen = q || abertos.has(aKey);
      const aNomeExib = cfg.nomesAreas?.[nomeArea] || nomeArea;
      arvoreHtml += `
        <details class="atl-tgl atl-tgl-area" data-atl-key="${esc(aKey)}" data-ord-id="${esc(nomeArea)}"${aOpen ? ' open' : ''}>
          <summary data-area-chave="${esc(nomeArea)}"><span class="atl-alca" title="Arraste para reordenar" aria-hidden="true">⋮⋮</span><span class="atl-seta" aria-hidden="true"><svg class="nt-seta-ic" viewBox="0 0 12 12" width="10" height="10" aria-hidden="true"><path d="M3.5 2L9.5 6L3.5 10Z" fill="currentColor"/></svg></span><span class="atl-sum-txt"><b>${esc(aNomeExib)}</b></span></summary>
          <div class="atl-tgl-body">${pilaresHtml}</div>
        </details>`;
    }
  }

  const tituloPagina = areaFoco ? (cfg.nomesAreas?.[areaFoco] || areaFoco) : 'Atlas';
  raiz.innerHTML = `
    <div class="atl-pag">
      <div class="atl-head">
        <h1 class="nt-pagina-titulo atl-h1">${esc(tituloPagina)}</h1>
        <button type="button" class="atl-org-bt${organizando ? ' on' : ''}" id="atl_org_bt">Organizar Aulas</button>
      </div>
      ${orgHtml}
      <div class="atl-arvore">
        ${arvoreHtml || `<p class="mut">${ativas.length ? 'Nenhum tópico encontrado.' : 'Nenhuma aula marcada. Clique em "Organizar Aulas" para escolher.'}</p>`}
      </div>
    </div>`;

  // Eventos do cabeçalho e painel Organizar Aulas
  raiz.querySelector('#atl_org_bt')?.addEventListener('click', () => {
    _ctx.organizando = !_ctx.organizando;
    _ui.organizando = _ctx.organizando;
    pinta();
  });

  if (_buscaEl && _ctx.busca) {
    _buscaAbertosDom.clear();
    irParaOcorrencia(_buscaIdx, false);
  }

  raiz.querySelectorAll('.atl-chk-aula').forEach(chk => chk.addEventListener('change', () => {
    const id = chk.dataset.id;
    const aula = _ctx.aulas.find(a => a.id === id);
    if (!aula) return;
    aula.ativo = chk.checked;
    _ctx.cfg.aulas[id] = { ativo: aula.ativo, area: aula.area };
    gravaConfigLocal(_ctx.deps, _ctx.cfg);
    pinta();
  }));

  raiz.querySelectorAll('.atl-area-sel').forEach(sel => sel.addEventListener('change', () => {
    const id = sel.dataset.id;
    const aula = _ctx.aulas.find(a => a.id === id);
    if (!aula) return;
    aula.area = sel.value;
    _ctx.cfg.aulas[id] = { ativo: aula.ativo, area: aula.area };
    gravaConfigLocal(_ctx.deps, _ctx.cfg);
    pinta();
  }));

  raiz.querySelectorAll('[data-atl-area-up],[data-atl-area-down]').forEach(bt => bt.addEventListener('click', () => {
    const up = bt.hasAttribute('data-atl-area-up');
    const idx = Number(up ? bt.dataset.atlAreaUp : bt.dataset.atlAreaDown);
    const destino = up ? idx - 1 : idx + 1;
    const lista = ordemAreas(_ctx.cfg);
    if (idx < 0 || destino < 0 || destino >= lista.length) return;
    [lista[idx], lista[destino]] = [lista[destino], lista[idx]];
    _ctx.cfg.ordemAreas = lista;
    gravaConfigLocal(_ctx.deps, _ctx.cfg);
    _ctx.deps.atualizarLateral?.();
    pinta();
  }));

  raiz.querySelector('#atl_extra_add')?.addEventListener('click', async () => {
    const sel = raiz.querySelector('#atl_extra_sel');
    const pid = sel?.value;
    if (!pid) return;
    _ctx.cfg.extras = [...new Set([...(_ctx.cfg.extras || []), pid])];
    const meta = (_ctx.deps.listarPaginas() || []).find(p => p.id === pid);
    _ctx.cfg.aulas[pid] = { ativo: true, area: detectaArea(meta?.titulo || '') };
    gravaConfigLocal(_ctx.deps, _ctx.cfg);
    await atualizarAtlasVivo();
  });

  raiz.querySelectorAll('[data-atl-abrir]').forEach(bt => bt.addEventListener('click', () => {
    deps.desmontarEditorBloco?.();
    deps.abrirPaginaInteira(bt.dataset.atlAbrir);
  }));

  // Clique simples vs clicar-e-segurar vs arrastar nos summaries da hierarquia
  raiz.querySelectorAll('.atl-tgl-area > summary').forEach(sum => {
    const areaChave = sum.dataset.areaChave;
    ligaHoldSummary(sum, novo => {
      if (!_ctx.cfg.nomesAreas) _ctx.cfg.nomesAreas = {};
      _ctx.cfg.nomesAreas[areaChave] = novo;
      gravaConfigLocal(_ctx.deps, _ctx.cfg);
      _ctx.deps.atualizarLateral?.();
    }, novaLista => {
      _ctx.cfg.ordemAreas = ordemLista(novaLista, ordemAreas(_ctx.cfg));
      gravaConfigLocal(_ctx.deps, _ctx.cfg);
      _ctx.deps.atualizarLateral?.();
      pinta();
    });
  });

  raiz.querySelectorAll('.atl-tgl-pilar > summary').forEach(sum => {
    const pKey = sum.dataset.pilarKey;
    const areaChave = sum.dataset.areaChave;
    ligaHoldSummary(sum, novo => {
      if (!_ctx.cfg.nomesPilares) _ctx.cfg.nomesPilares = {};
      _ctx.cfg.nomesPilares[pKey] = novo;
      gravaConfigLocal(_ctx.deps, _ctx.cfg);
    }, novaLista => {
      if (!_ctx.cfg.ordemPilares) _ctx.cfg.ordemPilares = {};
      _ctx.cfg.ordemPilares[areaChave] = ordemLista(novaLista, _ctx.cfg.ordemPilares[areaChave] || novaLista);
      gravaConfigLocal(_ctx.deps, _ctx.cfg);
      pinta();
    });
  });

  raiz.querySelectorAll('.atl-tgl-topico > summary').forEach(sum => {
    const aulaId = sum.dataset.aulaId;
    const blocoId = sum.dataset.blocoId;
    const chave = sum.dataset.topicoChave;
    const pDet = sum.closest('.atl-tgl-pilar');
    const pKey = pDet?.dataset.atlKey || (areaFoco ? `p:${areaFoco}:${pDet?.dataset.ordId || ''}` : '');
    ligaHoldSummary(sum, novo => {
      if (aulaId && blocoId) {
        _ctx.deps.salvarTituloBloco?.(aulaId, blocoId, novo);
      } else if (chave) {
        if (!_ctx.cfg.nomesTopicos) _ctx.cfg.nomesTopicos = {};
        _ctx.cfg.nomesTopicos[chave] = novo;
        gravaConfigLocal(_ctx.deps, _ctx.cfg);
      }
    }, novaLista => {
      if (!pKey) return;
      if (!_ctx.cfg.ordemTopicos) _ctx.cfg.ordemTopicos = {};
      _ctx.cfg.ordemTopicos[pKey] = ordemLista(novaLista, _ctx.cfg.ordemTopicos[pKey] || novaLista);
      gravaConfigLocal(_ctx.deps, _ctx.cfg);
      pinta();
    });
  });

  // Editores Tiptap sempre vivos para cada tópico aberto
  raiz.querySelectorAll('.atl-tgl-topico').forEach(det => {
    det.addEventListener('toggle', () => sincronizaEditoresTopico(det, deps));
    if (det.open) sincronizaEditoresTopico(det, deps);
  });
}

export async function montarAtlasVivo(raiz, deps) {
  const gen = ++_gen;
  const cfg = lerConfigLocal(deps);
  if (!cfg.aulas || typeof cfg.aulas !== 'object') cfg.aulas = {};
  if (!Array.isArray(cfg.extras)) cfg.extras = [];
  const candidatas = listaCandidatasAulas(deps, cfg);
  const aulas = await carregaAulasComConteudo(deps, candidatas, cfg);
  if (gen !== _gen || !raiz?.isConnected) return;
  _ui.areaFoco = deps.areaFoco?.() || '';
  _ctx = {
    raiz,
    deps,
    cfg,
    aulas,
    organizando: _ui.organizando,
    busca: _ui.busca,
    abertos: _ui.abertos,
    areaFoco: _ui.areaFoco,
  };
  pinta();
}

export function definirAreaFoco(area) {
  _ui.areaFoco = String(area || '');
  if (!_ctx || !_ctx.raiz?.isConnected) return;
  _ctx.areaFoco = _ui.areaFoco;
  pinta();
  if (_buscaEl && _ctx.busca) {
    _buscaAbertosDom.clear();
    _buscaIdx = 0;
    irParaOcorrencia(0, true);
  }
}

function temFocoAtivoAtlas() {
  return !!document.activeElement?.closest('.atl-ed-host,[contenteditable="true"],.nt-busca-in,.nt-link-in,.atl-org-painel');
}

function assinaturaAulas(aulas) {
  return (aulas || []).map(a =>
    `${a.id}:${a.titulo}:${a.atualizado}:${a.ativo}:${a.area}:${a.nToggles}:${a.nImgs}:${(a.blocos || []).map(b => `${b.id}:${b.atualizado || ''}`).join(',')}`
  ).join('|');
}

export async function atualizarAtlasVivo() {
  if (!_ctx || !_ctx.raiz?.isConnected) return;
  if (temFocoAtivoAtlas()) return;
  const gen = ++_gen;
  const ctxAtual = _ctx;
  const candidatas = listaCandidatasAulas(ctxAtual.deps, ctxAtual.cfg);
  const aulas = await carregaAulasComConteudo(ctxAtual.deps, candidatas, ctxAtual.cfg);
  if (gen !== _gen || _ctx !== ctxAtual || !ctxAtual.raiz?.isConnected) return;
  if (temFocoAtivoAtlas()) return;
  if (assinaturaAulas(aulas) === assinaturaAulas(ctxAtual.aulas)) return;
  ctxAtual.aulas = aulas;
  pinta();
}

export function sincronizarAulaLocal(aulaId, pgAtual) {
  if (!_ctx || !pgAtual) return;
  const aula = _ctx.aulas.find(a => a.id === aulaId);
  if (!aula) return;
  const blocos = Array.isArray(pgAtual.doc?.blocos) ? pgAtual.doc.blocos : [];
  aula.blocos = blocos;
  aula.nImgs = blocos.reduce((s, b) => s + contaImgsNo(b.conteudo), 0);
  aula.nToggles = blocos.filter(b => b?.conteudo?.type === 'details').length;
  if (pgAtual.atualizado) aula.atualizado = pgAtual.atualizado;
}

let _buscaEl = null;
let _buscaIdx = 0;
let _buscaTimer = 0;
let _buscaGen = 0;
const _buscaAbertosDom = new Set();

const TEXTBLOCKS_JSON = new Set(['paragraph', 'heading', 'detailsSummary', 'codeBlock']);

function normBusca(s) {
  return String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
}

function achaIndicesNorm(txt, nq) {
  const out = [];
  if (!nq) return out;
  let i = txt.indexOf(nq);
  while (i >= 0) {
    out.push([i, i + nq.length]);
    i = txt.indexOf(nq, i + nq.length);
  }
  return out;
}

function contaOcorrenciasJson(node, nq) {
  if (!node || !nq) return 0;
  let total = 0;
  const anda = n => {
    if (!n || typeof n !== 'object') return;
    if (TEXTBLOCKS_JSON.has(n.type)) {
      let txt = '';
      for (const ch of (n.content || [])) {
        if (ch?.type === 'text') txt += ch.text || '';
        else txt += '\ufffc';
      }
      if (txt) total += achaIndicesNorm(normBusca(txt), nq).length;
      return;
    }
    for (const ch of (n.content || [])) anda(ch);
  };
  anda(node);
  return total;
}

function mapaTextoDom(rootEl) {
  const w = document.createTreeWalker(rootEl, NodeFilter.SHOW_TEXT);
  let txt = '';
  const mapa = [];
  let no;
  while ((no = w.nextNode())) {
    const v = no.nodeValue || '';
    for (let i = 0; i < v.length; i++) {
      const nv = normBusca(v[i]);
      if (!nv) continue;
      for (let j = 0; j < nv.length; j++) mapa.push([no, i, i + 1]);
      txt += nv;
    }
  }
  return { txt, mapa };
}

function limparDestaquesDom(raiz) {
  if (!raiz) return;
  const spans = raiz.querySelectorAll('span[data-atl-hit="1"]');
  const pais = new Set();
  spans.forEach(sp => {
    const p = sp.parentNode;
    if (!p) return;
    while (sp.firstChild) p.insertBefore(sp.firstChild, sp);
    p.removeChild(sp);
    pais.add(p);
  });
  pais.forEach(p => { try { p.normalize(); } catch (e) {} });
}

function aplicarDestaquesDom(el, hitsDoEl, hitAtual) {
  if (!el || !hitsDoEl.length) return;
  const { mapa } = mapaTextoDom(el);
  if (!mapa.length) return;
  // Aplica de trás para frente para não deslocar offsets dos text nodes
  const ordenados = [...hitsDoEl].sort((a, b) => b.start - a.start);
  for (const h of ordenados) {
    const ini = mapa[h.start];
    const fim = mapa[h.end - 1];
    if (!ini || !fim) continue;
    const ehAtual = h === hitAtual;
    const cls = ehAtual ? 'nt-busca-hit atual' : 'nt-busca-hit';
    const rng = document.createRange();
    try {
      rng.setStart(ini[0], ini[1]);
      rng.setEnd(fim[0], fim[2]);
      if (ini[0] === fim[0]) {
        const sp = document.createElement('span');
        sp.className = cls;
        sp.dataset.atlHit = '1';
        rng.surroundContents(sp);
      } else {
        // Trecho cruza <b> / <span style="background:...">: envolve cada pedaço de text node
        const w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
        const partes = [];
        let no;
        while ((no = w.nextNode())) {
          if (!rng.intersectsNode(no)) continue;
          const s = no === ini[0] ? ini[1] : 0;
          const e = no === fim[0] ? fim[2] : (no.nodeValue || '').length;
          if (e > s) partes.push([no, s, e]);
        }
        for (let k = partes.length - 1; k >= 0; k--) {
          const [tno, s, e] = partes[k];
          const r2 = document.createRange();
          r2.setStart(tno, s);
          r2.setEnd(tno, e);
          const sp = document.createElement('span');
          sp.className = cls;
          sp.dataset.atlHit = '1';
          r2.surroundContents(sp);
        }
      }
    } catch (e) {}
  }
}

function coletarOcorrencias(q) {
  const nq = normBusca(q);
  if (!nq || !_ctx?.raiz) return [];
  const hits = [];
  const mapaBlocos = new Map();
  for (const a of (_ctx.aulas || [])) {
    for (const b of (a.blocos || [])) {
      mapaBlocos.set(`${a.id}::${b.id}`, b);
    }
  }

  const empurraDom = (det, parents) => {
    const el = det.querySelector(':scope > summary > .atl-sum-txt');
    if (!el) return;
    const { txt } = mapaTextoDom(el);
    for (const [start, end] of achaIndicesNorm(txt, nq)) {
      hits.push({ tipo: 'dom', el, start, end, parents });
    }
  };

  const processaTopico = (topDet, parentsTop) => {
    empurraDom(topDet, parentsTop);
    topDet.querySelectorAll('.atl-ed-host').forEach(hostEl => {
      const aulaId = hostEl.dataset.aulaId;
      const blocoId = hostEl.dataset.blocoId;
      if (!aulaId || !blocoId) return;
      const key = `${aulaId}::${blocoId}`;
      let n = _ctx.deps.contarBuscaEditor?.(key, q);
      if (n == null) {
        const blk = mapaBlocos.get(key);
        const body = blk?.conteudo?.content?.[1];
        n = body ? contaOcorrenciasJson(body, nq) : 0;
      }
      for (let k = 0; k < n; k++) {
        hits.push({ tipo: 'editor', aulaId, blocoId, key, hostEl, idxNoEd: k, parents: parentsTop });
      }
    });
  };

  const processaPilar = (pilDet, parentsPil) => {
    empurraDom(pilDet, parentsPil);
    pilDet.querySelectorAll(':scope > .atl-tgl-body > .atl-tgl-topico').forEach(topDet => {
      processaTopico(topDet, [...parentsPil, topDet]);
    });
  };

  const areas = _ctx.raiz.querySelectorAll('.atl-arvore > .atl-tgl-area');
  if (areas.length) {
    areas.forEach(areaDet => {
      empurraDom(areaDet, [areaDet]);
      areaDet.querySelectorAll(':scope > .atl-tgl-body > .atl-tgl-pilar').forEach(pilDet => {
        processaPilar(pilDet, [areaDet, pilDet]);
      });
    });
  } else {
    _ctx.raiz.querySelectorAll('.atl-arvore > .atl-tgl-pilar').forEach(pilDet => {
      processaPilar(pilDet, [pilDet]);
    });
  }
  return hits;
}

function limpaDestaquesEditoresPassivo(q) {
  if (!_ctx?.raiz) return;
  _ctx.raiz.querySelectorAll('.atl-ed-host[data-atl-montado="1"]').forEach(hostEl => {
    const key = `${hostEl.dataset.aulaId}::${hostEl.dataset.blocoId}`;
    try { _ctx.deps.aplicarBuscaEditor?.(key, q, -1, false); } catch (e) {}
  });
}

async function irParaOcorrencia(idx, rolar = true) {
  if (!_buscaEl || !_ctx?.raiz) return;
  const gen = ++_buscaGen;
  const nEl = _buscaEl.querySelector('.nt-busca-n');
  const q = _ctx.busca || '';
  limparDestaquesDom(_ctx.raiz);

  if (!normBusca(q)) {
    if (nEl) { nEl.textContent = ''; nEl.dataset.vazio = '0'; }
    _ctx.deps.limparBuscaEditores?.();
    return;
  }

  const hits = coletarOcorrencias(q);
  if (!hits.length) {
    if (nEl) { nEl.textContent = '0/0'; nEl.dataset.vazio = '1'; }
    limpaDestaquesEditoresPassivo('');
    return;
  }

  _buscaIdx = ((idx % hits.length) + hits.length) % hits.length;
  const atual = hits[_buscaIdx];
  if (nEl) { nEl.textContent = `${_buscaIdx + 1}/${hits.length}`; nEl.dataset.vazio = '0'; }

  // Aplica destaques passivos em todos os títulos (e .atual se for no título)
  const porEl = new Map();
  for (const h of hits) {
    if (h.tipo !== 'dom') continue;
    if (!porEl.has(h.el)) porEl.set(h.el, []);
    porEl.get(h.el).push(h);
  }
  for (const [el, lista] of porEl.entries()) aplicarDestaquesDom(el, lista, atual);

  // Destaques passivos nos editores já montados
  limpaDestaquesEditoresPassivo(q);

  // Abre só os toggles externos fechados que envolvem a ocorrência atual
  for (const pDet of (atual.parents || [])) {
    if (pDet && !pDet.open) {
      pDet.open = true;
      _buscaAbertosDom.add(pDet);
    }
  }

  if (atual.tipo === 'dom') {
    if (rolar) {
      const sp = atual.el.querySelector('.nt-busca-hit.atual');
      try { sp?.scrollIntoView({ block: 'center', inline: 'nearest' }); } catch (e) {}
    }
    return;
  }

  // Ocorrência dentro de um tópico: garante o editor montado e aplica destaque exato
  const hostEl = atual.hostEl;
  if (!hostEl?.isConnected) return;
  if (hostEl.dataset.atlMontado !== '1') {
    hostEl.dataset.atlMontado = '1';
    await _ctx.deps.montarEditorBloco?.(hostEl, atual.aulaId, atual.blocoId);
  } else {
    // Se já estiver marcado como montado, garante que o editor terminou de subir
    await _ctx.deps.montarEditorBloco?.(hostEl, atual.aulaId, atual.blocoId);
  }
  if (gen !== _buscaGen || !_buscaEl || !_ctx?.raiz?.isConnected) return;
  _ctx.deps.aplicarBuscaEditor?.(atual.key, q, atual.idxNoEd, rolar);
}

export function fecharBuscaAtlas() {
  _buscaGen++;
  clearTimeout(_buscaTimer); _buscaTimer = 0;
  if (_buscaEl) { _buscaEl.remove(); _buscaEl = null; }
  _buscaIdx = 0;
  if (_ctx?.raiz) limparDestaquesDom(_ctx.raiz);
  try { _ctx?.deps?.limparBuscaEditores?.(); } catch (e) {}
  if (_buscaAbertosDom.size) {
    const ativo = document.activeElement;
    // Fecha do mais interno para o mais externo, mantendo toggles com foco do usuário
    const lista = [..._buscaAbertosDom].reverse();
    for (const det of lista) {
      if (!det?.isConnected) continue;
      if (ativo && det.contains(ativo) && !ativo.closest('.nt-busca')) continue;
      det.open = false;
      if (det.classList.contains('atl-tgl-topico')) {
        det.querySelectorAll('.atl-ed-host[data-atl-montado="1"]').forEach(h => {
          delete h.dataset.atlMontado;
          _ctx?.deps?.desmontarEditorBloco?.(`${h.dataset.aulaId}::${h.dataset.blocoId}`);
        });
      }
    }
    _buscaAbertosDom.clear();
  }
  if (_ctx) {
    _ctx.busca = '';
    _ui.busca = '';
  }
}

export function abrirBuscaAtlas() {
  if (!_ctx?.raiz?.isConnected) return;
  if (!_buscaEl) {
    const b = document.createElement('div');
    b.className = 'nt-busca';
    b.setAttribute('role', 'search');
    b.innerHTML = `<div class="nt-busca-c"><span class="nt-busca-ico" aria-hidden="true"><svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/></svg></span><input type="text" class="nt-busca-in" placeholder="Buscar na página" aria-label="Buscar no Atlas" autocomplete="off" spellcheck="false"><span class="nt-busca-n" aria-live="polite"></span><span class="nt-busca-sep" aria-hidden="true"></span><button type="button" data-b="-1" title="Anterior (↑ ou Shift+Enter)" aria-label="Ocorrência anterior"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="m18 15-6-6-6 6"/></svg></button><button type="button" data-b="1" title="Próxima (↓ ou Enter)" aria-label="Próxima ocorrência"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="m6 9 6 6 6-6"/></svg></button><button type="button" data-b="x" title="Fechar (Esc)" aria-label="Fechar busca"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M18 6 6 18"/><path d="m6 6 12 12"/></svg></button></div>`;
    const inp = b.querySelector('input');
    inp.value = _ctx.busca || '';
    inp.addEventListener('input', () => {
      clearTimeout(_buscaTimer);
      const val = inp.value;
      if (!val) {
        _ctx.busca = '';
        _ui.busca = '';
        _buscaIdx = 0;
        irParaOcorrencia(0, false);
        return;
      }
      _buscaTimer = setTimeout(() => {
        _buscaTimer = 0;
        if (!_ctx) return;
        _ctx.busca = val;
        _ui.busca = val;
        _buscaIdx = 0;
        irParaOcorrencia(0, true);
      }, 100);
    });
    inp.addEventListener('keydown', e => {
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); fecharBuscaAtlas(); return; }
      if (e.key === 'Enter' || e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        if (_buscaTimer) {
          clearTimeout(_buscaTimer); _buscaTimer = 0;
          _ctx.busca = inp.value;
          _ui.busca = inp.value;
          _buscaIdx = 0;
          irParaOcorrencia(0, true);
          return;
        }
        const dir = (e.key === 'ArrowUp' || (e.key === 'Enter' && e.shiftKey)) ? -1 : 1;
        irParaOcorrencia(_buscaIdx + dir, true);
      }
    });
    b.addEventListener('click', e => {
      const bt = e.target.closest('button[data-b]');
      if (!bt) return;
      const ac = bt.dataset.b;
      if (ac === 'x') { fecharBuscaAtlas(); return; }
      if (_buscaTimer) {
        clearTimeout(_buscaTimer); _buscaTimer = 0;
        _ctx.busca = inp.value;
        _ui.busca = inp.value;
        _buscaIdx = 0;
        irParaOcorrencia(0, true);
        inp.focus();
        return;
      }
      irParaOcorrencia(_buscaIdx + Number(ac), true);
      inp.focus();
    });
    const hostBusca = _ctx.raiz.parentElement || _ctx.raiz;
    hostBusca.insertBefore(b, hostBusca.firstChild);
    _buscaEl = b;
  }
  const inp = _buscaEl.querySelector('input');
  const selTxt = String(window.getSelection?.() || '').trim();
  if (selTxt && selTxt.length <= 80 && !selTxt.includes('\n')) {
    if (inp) inp.value = selTxt;
    _ctx.busca = selTxt;
    _ui.busca = selTxt;
    _buscaIdx = 0;
    irParaOcorrencia(0, true);
  } else {
    irParaOcorrencia(_buscaIdx, false);
  }
  if (inp) { inp.focus(); inp.select(); }
}

export function desmontarAtlasVivo() {
  _gen++;
  _buscaGen++;
  clearTimeout(_buscaTimer); _buscaTimer = 0;
  _buscaAbertosDom.clear();
  if (_buscaEl) { _buscaEl.remove(); _buscaEl = null; }
  _buscaIdx = 0;
  try { _ctx?.deps?.desmontarEditorBloco?.(); } catch (e) {}
  _ctx = null;
}
