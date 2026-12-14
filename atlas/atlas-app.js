// Atlas Vivo: agrega em tempo real todas as aulas selecionadas por checkbox (zero perda, fonte única da verdade).
const AREAS = ['Tórax', 'Neuro e Cabeça & Pescoço', 'Abdome', 'Mama', 'MSK', 'Geral'];
const LS_CFG_KEY = 'bcbr_notas_atlas_v1';

let _ctx = null;
let _gen = 0;

function norm(s) {
  return String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().toLowerCase();
}

function esc(s) {
  return String(s || '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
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

function ehToggleImgJson(n) {
  if (!n || n.type !== 'details' || !Array.isArray(n.content) || n.content.length !== 2) return false;
  const c = n.content[1]?.content || [];
  if (!c.length) return false;
  let temImg = false;
  for (const f of c) {
    if (f?.type === 'details') return false;
    if (f?.type === 'image') temImg = true;
  }
  return temImg;
}

function nomeImg(src) {
  const m = /(?:^|\/)img\/([^/?#]+)$/.exec(String(src || ''));
  if (!m) return '';
  try { return decodeURIComponent(m[1]); } catch (e) { return m[1]; }
}

function linkSeguro(href) {
  const s = String(href || '').trim();
  if (!s) return { href: '#', externo: false, interno: false };
  if (/^(?:\.\/|\/(?!\/)|\?|#)/.test(s)) return { href: s, externo: false, interno: /[?&]pagina=/.test(s) };
  if (/^https?:\/\//i.test(s)) {
    try {
      const u = new URL(s);
      if (typeof location !== 'undefined' && u.origin === location.origin && u.pathname === location.pathname && u.searchParams.get('pagina')) {
        return { href: s, externo: false, interno: true };
      }
    } catch (e) {}
    return { href: s, externo: true, interno: false };
  }
  return { href: '#', externo: false, interno: false };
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
      else if (m.type === 'textStyle') {
        const st = [];
        if (m.attrs?.backgroundColor) st.push(`background:${esc(m.attrs.backgroundColor)};border-radius:3px;padding:0 2px`);
        if (m.attrs?.color) st.push(`color:${esc(m.attrs.color)}`);
        if (m.attrs?.codigo) h = `<code class="nt-code">${h}</code>`;
        else if (st.length) h = `<span style="${st.join(';')}">${h}</span>`;
      } else if (m.type === 'link') {
        const lk = linkSeguro(m.attrs?.href);
        h = `<a href="${esc(lk.href)}"${lk.externo ? ' target="_blank" rel="noopener noreferrer"' : ' data-atl-link="1"'}>${h}</a>`;
      }
    }
    return h;
  }).join('');
}

function renderBloco(n, imgsColeta) {
  if (!n || typeof n !== 'object') return '';
  const t = n.type;
  if (t === 'paragraph') {
    const inner = renderInline(n.content);
    return inner ? `<p>${inner}</p>` : '';
  }
  if (t === 'heading') {
    const lv = Math.min(3, Math.max(1, Number(n.attrs?.level) || 2));
    return `<h${lv}>${renderInline(n.content)}</h${lv}>`;
  }
  if (t === 'codeBlock') {
    return `<pre class="atl-pre"><code>${esc(txtNo(n))}</code></pre>`;
  }
  if (t === 'paginaLink') {
    const pid = String(n.attrs?.pagina || '');
    return pid ? `<p><a href="./?pagina=${esc(encodeURIComponent(pid))}" data-atl-link="1">↗ Abrir página vinculada</a></p>` : '';
  }
  if (t === 'horizontalRule') return '<hr>';
  if (t === 'blockquote') return `<blockquote>${(n.content || []).map(c => renderBloco(c, imgsColeta)).join('')}</blockquote>`;
  if (t === 'callout') {
    const ic = esc(n.attrs?.icone || '💡');
    return `<div class="atl-callout"><span>${ic}</span><div>${(n.content || []).map(c => renderBloco(c, imgsColeta)).join('')}</div></div>`;
  }
  if (t === 'bulletList' || t === 'orderedList') {
    const tag = t === 'orderedList' ? 'ol' : 'ul';
    return `<${tag}>${(n.content || []).map(c => renderBloco(c, imgsColeta)).join('')}</${tag}>`;
  }
  if (t === 'taskList') {
    return `<ul class="atl-tasks">${(n.content || []).map(c => renderBloco(c, imgsColeta)).join('')}</ul>`;
  }
  if (t === 'listItem' || t === 'taskItem') {
    const chk = t === 'taskItem' ? `<input type="checkbox" disabled${n.attrs?.checked ? ' checked' : ''}> ` : '';
    return `<li>${chk}${(n.content || []).map(c => renderBloco(c, imgsColeta)).join('')}</li>`;
  }
  if (t === 'table') {
    return `<div class="atl-tbl-wrap"><table>${(n.content || []).map(c => renderBloco(c, imgsColeta)).join('')}</table></div>`;
  }
  if (t === 'tableRow') return `<tr>${(n.content || []).map(c => renderBloco(c, imgsColeta)).join('')}</tr>`;
  if (t === 'tableHeader' || t === 'tableCell') {
    const tag = t === 'tableHeader' ? 'th' : 'td';
    const cs = Number(n.attrs?.colspan) > 1 ? ` colspan="${Number(n.attrs.colspan)}"` : '';
    const rs = Number(n.attrs?.rowspan) > 1 ? ` rowspan="${Number(n.attrs.rowspan)}"` : '';
    return `<${tag}${cs}${rs}>${(n.content || []).map(c => renderBloco(c, imgsColeta)).join('')}</${tag}>`;
  }
  if (t === 'image') {
    const rawSrc = String(n.attrs?.src || '');
    const nm = nomeImg(rawSrc);
    const w = n.attrs?.largura ? ` style="width:${Number(n.attrs.largura)}%"` : '';
    const idx = imgsColeta.length;
    imgsColeta.push({ src: rawSrc, nome: nm, alt: n.attrs?.alt || '' });
    return `<div class="atl-img-wrap"${w} data-atl-img-idx="${idx}"><img class="atl-img" data-raw-src="${esc(rawSrc)}" data-img-nome="${esc(nm)}" alt="${esc(n.attrs?.alt || '')}" loading="lazy"></div>`;
  }
  if (t === 'details') {
    const kids = n.content || [];
    const sumHtml = kids[0] ? renderInline(kids[0].content) : 'Toggle';
    const aberto = ehToggleImgJson(n);
    const bodyHtml = kids[1] ? (kids[1].content || []).map(c => renderBloco(c, imgsColeta)).join('') : '';
    return `<details class="atl-det"${aberto ? ' open' : ''}><summary>${sumHtml}</summary><div class="atl-det-body">${bodyHtml}</div></details>`;
  }
  return '';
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
    // Ignora páginas-índice vazias/de navegação (ex: "Tórax", "Abdome" visíveis na pasta Aulas sem conteúdo de aula)
    if (naPastaAulas && !p.oculta && /^(torax|abdome|mama|neuro e cabeca & pescoco|neuro e cabeca e pescoco)$/.test(norm(p.titulo))) continue;
    if (naPastaAulas || extras.has(p.id) || cfg.aulas?.[p.id]) {
      out.push({ ...p, pastaNome: pNome });
    }
  }
  return out;
}

function hidrataImagens(raiz, imgsPagina, deps) {
  raiz.querySelectorAll('img.atl-img').forEach(img => {
    const nm = img.dataset.imgNome || '';
    const rawSrc = img.dataset.rawSrc || '';
    const pronta = nm && window.BCBR?.imgPronta?.(nm);
    if (pronta) {
      img.src = pronta;
    } else if (nm && window.BCBR?.imgDireto) {
      img.src = rawSrc;
      window.BCBR.imgDireto(nm).then(u => {
        if (u && img.isConnected) img.src = u;
      }).catch(() => {});
    } else {
      img.src = rawSrc;
    }
    img.addEventListener('click', () => {
      if (typeof deps.abrirZoom !== 'function') return;
      const idx = Number(img.closest('[data-atl-img-idx]')?.dataset.atlImgIdx || 0);
      const lista = imgsPagina.map(x => ({
        src: (x.nome && window.BCBR?.imgPronta?.(x.nome)) || x.src,
        nome: x.nome,
        desc: x.alt || ''
      }));
      deps.abrirZoom(img.currentSrc || img.src, lista, idx);
    });
  });
}

async function carregaAulasComConteudo(deps, candidatas, cfg) {
  const carregadas = await Promise.all(candidatas.map(async meta => {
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
  return carregadas;
}

function agregaPorArea(aulasAtivas, filtroArea, busca) {
  const q = norm(busca);
  const porArea = new Map();
  for (const a of AREAS) porArea.set(a, new Map());

  let totalTopicos = 0;
  let totalImgs = 0;

  for (const aula of aulasAtivas) {
    if (filtroArea && filtroArea !== 'Todas' && aula.area !== filtroArea) continue;
    const mapaArea = porArea.get(aula.area) || porArea.get('Geral');
    for (const b of aula.blocos) {
      const c = b?.conteudo;
      if (!c || c.type !== 'details') continue;
      const kids = c.content || [];
      if (kids.length !== 2) continue;
      const titBruto = txtNo(kids[0]).trim();
      if (!titBruto || ehConceitosChave(titBruto)) continue;
      const corpoTxt = norm(txtNo(kids[1]));
      if (q && !norm(titBruto).includes(q) && !corpoTxt.includes(q) && !norm(aula.titulo).includes(q)) continue;

      const chave = chaveTopico(titBruto) || norm(titBruto);
      if (!mapaArea.has(chave)) {
        mapaArea.set(chave, {
          chave,
          titulo: tituloCanonico(titBruto),
          tituloHtml: renderInline(kids[0].content),
          temPlus: /\(\+\)/.test(titBruto),
          contribuicoes: [],
        });
        totalTopicos++;
      }
      const grp = mapaArea.get(chave);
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
        nosCorpo: kids[1].content || [],
        nImgs: nImgsBloco,
      });
    }
  }
  return { porArea, totalTopicos, totalImgs };
}

function pinta() {
  if (!_ctx || !_ctx.raiz?.isConnected) return;
  const { raiz, deps, cfg, aulas, aba, area, busca } = _ctx;

  const ativas = aulas.filter(a => a.ativo);
  const { porArea, totalTopicos, totalImgs } = agregaPorArea(ativas, area, busca);

  const tabsHtml = `
    <div class="atl-topo">
      <div class="atl-titulo-wrap">
        <h1>Atlas Vivo</h1>
        <p class="atl-sub">${ativas.length} aulas ativas · ${totalTopicos} tópicos · ${totalImgs} imagens integradas em tempo real</p>
      </div>
      <div class="atl-tabs" role="tablist">
        <button type="button" class="atl-tab${aba === 'explorar' ? ' on' : ''}" data-atl-tab="explorar">Explorar Atlas</button>
        <button type="button" class="atl-tab${aba === 'organizar' ? ' on' : ''}" data-atl-tab="organizar">Organizar Aulas (${ativas.length}/${aulas.length})</button>
      </div>
    </div>`;

  let corpoHtml = '';
  const imgsColeta = [];

  if (aba === 'organizar') {
    const linhas = aulas.map(a => `
      <div class="atl-org-row" data-aula-id="${esc(a.id)}">
        <label class="atl-check">
          <input type="checkbox" class="atl-chk-aula" data-id="${esc(a.id)}"${a.ativo ? ' checked' : ''}>
          <span class="atl-chk-txt">No Atlas</span>
        </label>
        <div class="atl-org-info">
          <div class="atl-org-tit">${esc(a.titulo)}</div>
          <div class="atl-org-meta">${a.nToggles} blocos · ${a.nImgs} imagens</div>
        </div>
        <select class="atl-area-sel" data-id="${esc(a.id)}" aria-label="Área de ${esc(a.titulo)}">
          ${AREAS.map(ar => `<option value="${esc(ar)}"${ar === a.area ? ' selected' : ''}>${esc(ar)}</option>`).join('')}
        </select>
        <button type="button" class="atl-btn" data-atl-abrir="${esc(a.id)}" title="Abrir página original da aula">Abrir aula</button>
      </div>`).join('');

    const extrasDisp = (deps.listarPaginas() || [])
      .filter(p => p?.id && p.id !== 'notas' && !aulas.some(a => a.id === p.id))
      .sort((a, b) => String(a.titulo || '').localeCompare(String(b.titulo || ''), 'pt-BR'));

    corpoHtml = `
      <div class="atl-org-card">
        <p class="atl-org-hint">Marque quais aulas entram no Atlas. Tudo que você editar em uma aula (ou pelo botão <b>Editar</b> dentro do Atlas) aparece atualizado nos dois lugares automaticamente.</p>
        <div class="atl-org-lista">${linhas || '<p class="mut">Nenhuma aula encontrada na pasta Aulas.</p>'}</div>
        ${extrasDisp.length ? `
          <div class="atl-org-extra">
            <select id="atl_extra_sel" aria-label="Incluir outra página no Atlas">
              <option value="">+ Incluir outra página das Notas no Atlas…</option>
              ${extrasDisp.map(p => `<option value="${esc(p.id)}">${esc(p.titulo || 'Sem título')}</option>`).join('')}
            </select>
            <button type="button" class="atl-btn" id="atl_extra_add">Adicionar</button>
          </div>` : ''}
      </div>`;
  } else {
    const pills = ['Todas', ...AREAS].map(ar => {
      const count = ar === 'Todas'
        ? [...porArea.values()].reduce((s, m) => s + m.size, 0)
        : (porArea.get(ar)?.size || 0);
      if (ar !== 'Todas' && count === 0 && area !== ar) return '';
      return `<button type="button" class="atl-pill${area === ar ? ' on' : ''}" data-atl-area="${esc(ar)}">${esc(ar)} <span>${count}</span></button>`;
    }).join('');

    let secoesHtml = '';
    for (const [nomeArea, mapa] of porArea.entries()) {
      if (!mapa.size) continue;
      const cardsHtml = [...mapa.values()].map(grp => {
        const multi = grp.contribuicoes.length > 1;
        const badgeMulti = multi ? `<span class="atl-badge">${grp.contribuicoes.length} aulas</span>` : '';
        const contribsHtml = grp.contribuicoes.map(ct => `
          <div class="atl-contrib">
            <div class="atl-origem">
              <span class="atl-origem-nome">📚 ${esc(ct.aulaTitulo)}${multi && norm(ct.tituloOriginal) !== norm(grp.titulo) ? ` · <i>${esc(ct.tituloOriginal)}</i>` : ''}</span>
              <span class="atl-origem-acoes">
                <button type="button" class="atl-btn-mini" data-atl-editar="${esc(ct.aulaId)}" data-atl-bloco="${esc(ct.blocoId)}">✎ Editar</button>
                <button type="button" class="atl-btn-mini" data-atl-abrir="${esc(ct.aulaId)}">↗</button>
              </span>
            </div>
            <div class="atl-contrib-body">${ct.nosCorpo.map(n => renderBloco(n, imgsColeta)).join('')}</div>
          </div>`).join('');

        return `
          <details class="atl-det atl-topico">
            <summary><span class="atl-sum-txt">${grp.tituloHtml}</span>${badgeMulti}</summary>
            <div class="atl-det-body">${contribsHtml}</div>
          </details>`;
      }).join('');

      secoesHtml += `
        <section class="atl-sec">
          <h2 class="atl-sec-tit">${esc(nomeArea)}</h2>
          <div class="atl-lista">${cardsHtml}</div>
        </section>`;
    }

    corpoHtml = `
      <div class="atl-filtros">
        <div class="atl-pills">${pills}</div>
        <input type="search" class="atl-busca" id="atl_busca" placeholder="Filtrar tópico, achado ou aula…" value="${esc(busca)}">
      </div>
      ${secoesHtml || `<div class="atl-vazio"><p>${ativas.length ? 'Nenhum tópico encontrado para esse filtro.' : 'Nenhuma aula marcada no Atlas. Abra a aba "Organizar Aulas" e marque as aulas que deseja ver aqui.'}</p></div>`}`;
  }

  raiz.innerHTML = `<div class="atl-wrap">${tabsHtml}${corpoHtml}</div>`;

  // Eventos
  raiz.querySelectorAll('[data-atl-tab]').forEach(bt => bt.addEventListener('click', () => {
    _ctx.aba = bt.dataset.atlTab;
    pinta();
  }));
  raiz.querySelectorAll('[data-atl-area]').forEach(bt => bt.addEventListener('click', () => {
    _ctx.area = bt.dataset.atlArea;
    pinta();
  }));
  const inp = raiz.querySelector('#atl_busca');
  if (inp) {
    inp.addEventListener('input', () => {
      _ctx.busca = inp.value;
      const pos = inp.selectionStart;
      pinta();
      const novo = raiz.querySelector('#atl_busca');
      if (novo) { novo.focus(); try { novo.setSelectionRange(pos, pos); } catch (e) {} }
    });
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
  const btAdd = raiz.querySelector('#atl_extra_add');
  if (btAdd) {
    btAdd.addEventListener('click', async () => {
      const sel = raiz.querySelector('#atl_extra_sel');
      const pid = sel?.value;
      if (!pid) return;
      _ctx.cfg.extras = [...new Set([...(_ctx.cfg.extras || []), pid])];
      const meta = (_ctx.deps.listarPaginas() || []).find(p => p.id === pid);
      _ctx.cfg.aulas[pid] = { ativo: true, area: detectaArea(meta?.titulo || '') };
      gravaConfigLocal(_ctx.deps, _ctx.cfg);
      await atualizarAtlasVivo();
    });
  }
  raiz.querySelectorAll('[data-atl-abrir]').forEach(bt => bt.addEventListener('click', () => {
    deps.abrirPaginaInteira(bt.dataset.atlAbrir);
  }));
  raiz.querySelectorAll('[data-atl-editar]').forEach(bt => bt.addEventListener('click', () => {
    deps.abrirNoPeek(bt.dataset.atlEditar, bt.dataset.atlBloco);
  }));
  raiz.querySelectorAll('a[data-atl-link="1"]').forEach(a => a.addEventListener('click', e => {
    const href = a.getAttribute('href') || '';
    const m = /[?&]pagina=([^&#]+)/.exec(href);
    if (m) {
      e.preventDefault();
      let pid = m[1];
      try { pid = decodeURIComponent(pid); } catch (err) {}
      deps.abrirNoPeek(pid);
    }
  }));

  hidrataImagens(raiz, imgsColeta, deps);
}

export async function montarAtlasVivo(raiz, deps) {
  const gen = ++_gen;
  const cfg = lerConfigLocal(deps);
  if (!cfg.aulas || typeof cfg.aulas !== 'object') cfg.aulas = {};
  if (!Array.isArray(cfg.extras)) cfg.extras = [];
  const candidatas = listaCandidatasAulas(deps, cfg);
  const aulas = await carregaAulasComConteudo(deps, candidatas, cfg);
  if (gen !== _gen || !raiz?.isConnected) return;
  _ctx = { raiz, deps, cfg, aulas, aba: 'explorar', area: 'Todas', busca: '' };
  pinta();
}

export async function atualizarAtlasVivo() {
  if (!_ctx || !_ctx.raiz?.isConnected) return;
  const gen = ++_gen;
  const ctxAtual = _ctx;
  const candidatas = listaCandidatasAulas(ctxAtual.deps, ctxAtual.cfg);
  const aulas = await carregaAulasComConteudo(ctxAtual.deps, candidatas, ctxAtual.cfg);
  if (gen !== _gen || _ctx !== ctxAtual || !ctxAtual.raiz?.isConnected) return;
  ctxAtual.aulas = aulas;
  pinta();
}

export function desmontarAtlasVivo() {
  _gen++;
  _ctx = null;
}
