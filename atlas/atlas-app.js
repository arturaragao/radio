// Atlas Vivo 2.1.0: visual limpo idêntico às páginas das Notas (Área > Pilar > Tópico),
// controle por checkbox (Organizar Aulas) e edição direta inline sincronizada com a aula original.
const AREAS = ['Tórax', 'Neuro e Cabeça & Pescoço', 'Abdome', 'Mama', 'MSK', 'Geral'];
const PILARES = ['Anatomia', 'Padrões de Imagem', 'Doenças', 'Contexto Clínico'];
const LS_CFG_KEY = 'bcbr_notas_atlas_v1';

let _ctx = null;
let _gen = 0;
let _ui = { organizando: false, busca: '', abertos: new Set() };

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
  if (t === 'codeBlock') return `<pre class="atl-pre"><code>${esc(txtNo(n))}</code></pre>`;
  if (t === 'paginaLink') {
    const pid = String(n.attrs?.pagina || '');
    return pid ? `<p><a href="./?pagina=${esc(encodeURIComponent(pid))}" data-atl-link="1">↗ Abrir página vinculada</a></p>` : '';
  }
  if (t === 'horizontalRule') return '<hr>';
  if (t === 'blockquote') return `<blockquote>${(n.content || []).map(c => renderBloco(c, imgsColeta)).join('')}</blockquote>`;
  if (t === 'callout') {
    const ic = esc(n.attrs?.icone || '💡');
    return `<div class="nt-callout"><span class="nt-callout-i">${ic}</span><div class="nt-callout-c">${(n.content || []).map(c => renderBloco(c, imgsColeta)).join('')}</div></div>`;
  }
  if (t === 'bulletList' || t === 'orderedList') {
    const tag = t === 'orderedList' ? 'ol' : 'ul';
    return `<${tag}>${(n.content || []).map(c => renderBloco(c, imgsColeta)).join('')}</${tag}>`;
  }
  if (t === 'taskList') return `<ul class="atl-tasks">${(n.content || []).map(c => renderBloco(c, imgsColeta)).join('')}</ul>`;
  if (t === 'listItem' || t === 'taskItem') {
    const chk = t === 'taskItem' ? `<input type="checkbox" disabled${n.attrs?.checked ? ' checked' : ''}> ` : '';
    return `<li>${chk}${(n.content || []).map(c => renderBloco(c, imgsColeta)).join('')}</li>`;
  }
  if (t === 'table') return `<div class="atl-tbl-wrap"><table>${(n.content || []).map(c => renderBloco(c, imgsColeta)).join('')}</table></div>`;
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
    return `<details class="atl-tgl atl-tgl-in"${aberto ? ' open' : ''}><summary>${sumHtml}</summary><div class="atl-tgl-body">${bodyHtml}</div></details>`;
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

function agregaHierarquia(aulasAtivas, busca) {
  const q = norm(busca);
  const arvore = new Map(); // Area -> Map(Pilar -> Map(chaveTopico -> grp))
  for (const a of AREAS) {
    const mp = new Map();
    for (const p of PILARES) mp.set(p, new Map());
    arvore.set(a, mp);
  }

  let totalTopicos = 0;
  let totalImgs = 0;

  for (const aula of aulasAtivas) {
    const mapaArea = arvore.get(aula.area) || arvore.get('Geral');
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
        nosCorpo: kids[1].content || [],
        nImgs: nImgsBloco,
      });
    }
  }
  return { arvore, totalTopicos, totalImgs };
}

function pinta() {
  if (!_ctx || !_ctx.raiz?.isConnected) return;
  const { raiz, deps, cfg, aulas, organizando, busca, abertos, editando } = _ctx;

  // Guarda toggles abertos atuais antes de redesenhar
  raiz.querySelectorAll('details[data-atl-key]').forEach(d => {
    if (d.open) abertos.add(d.dataset.atlKey);
    else abertos.delete(d.dataset.atlKey);
  });

  const ativas = aulas.filter(a => a.ativo);
  const { arvore, totalTopicos, totalImgs } = agregaHierarquia(ativas, busca);
  const q = norm(busca);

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
          ${AREAS.map(ar => `<option value="${esc(ar)}"${ar === a.area ? ' selected' : ''}>${esc(ar)}</option>`).join('')}
        </select>
        <button type="button" class="atl-link-bt" data-atl-abrir="${esc(a.id)}" title="Abrir aula original">↗</button>
      </div>`).join('');

    const extrasDisp = (deps.listarPaginas() || [])
      .filter(p => p?.id && p.id !== 'notas' && !aulas.some(a => a.id === p.id))
      .sort((a, b) => String(a.titulo || '').localeCompare(String(b.titulo || ''), 'pt-BR'));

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
      </div>`;
  }

  const imgsColeta = [];
  let arvoreHtml = '';

  for (const [nomeArea, mapaPilares] of arvore.entries()) {
    let pilaresHtml = '';
    let nArea = 0;
    for (const [nomePilar, mapaTopicos] of mapaPilares.entries()) {
      if (!mapaTopicos.size) continue;
      nArea += mapaTopicos.size;
      const pKey = `p:${nomeArea}:${nomePilar}`;
      const pOpen = q || abertos.has(pKey);

      const topicosHtml = [...mapaTopicos.values()].map(grp => {
        const tKey = `t:${nomeArea}:${nomePilar}:${grp.chave}`;
        const tOpen = q || abertos.has(tKey) || (editando && grp.contribuicoes.some(c => c.aulaId === editando.aulaId && c.blocoId === editando.blocoId));
        const multi = grp.contribuicoes.length > 1;
        const badge = multi ? `<span class="atl-count">${grp.contribuicoes.length} aulas</span>` : '';

        const contribsHtml = grp.contribuicoes.map(ct => {
          const emEdicao = editando && editando.aulaId === ct.aulaId && editando.blocoId === ct.blocoId;
          return `
            <div class="atl-contrib" data-aula-id="${esc(ct.aulaId)}" data-bloco-id="${esc(ct.blocoId)}">
              <div class="atl-origem">
                <span class="atl-origem-nome">${esc(ct.aulaTitulo)}${multi && norm(ct.tituloOriginal) !== norm(grp.titulo) ? ` · ${esc(ct.tituloOriginal)}` : ''}</span>
                <span class="atl-origem-acoes">
                  ${emEdicao
                    ? `<button type="button" class="atl-link-bt atl-concluir" data-atl-concluir="1">✓ Concluir</button>`
                    : `<button type="button" class="atl-link-bt" data-atl-editar-inline="${esc(ct.aulaId)}" data-atl-bloco="${esc(ct.blocoId)}">✎ Editar</button>`}
                  <button type="button" class="atl-link-bt" data-atl-abrir="${esc(ct.aulaId)}" title="Abrir aula inteira">↗</button>
                </span>
              </div>
              ${emEdicao
                ? `<div class="atl-ed-host" id="atl_ed_host"></div>`
                : `<div class="atl-contrib-body">${ct.nosCorpo.map(n => renderBloco(n, imgsColeta)).join('')}</div>`}
            </div>`;
        }).join('');

        return `
          <details class="atl-tgl atl-tgl-topico" data-atl-key="${esc(tKey)}"${tOpen ? ' open' : ''}>
            <summary><span class="atl-sum-txt">${grp.tituloHtml}</span>${badge}</summary>
            <div class="atl-tgl-body">${contribsHtml}</div>
          </details>`;
      }).join('');

      pilaresHtml += `
        <details class="atl-tgl atl-tgl-pilar" data-atl-key="${esc(pKey)}"${pOpen ? ' open' : ''}>
          <summary>${esc(nomePilar)} <span class="atl-count">${mapaTopicos.size}</span></summary>
          <div class="atl-tgl-body">${topicosHtml}</div>
        </details>`;
    }

    if (!nArea) continue;
    const aKey = `a:${nomeArea}`;
    const aOpen = q || abertos.has(aKey);
    arvoreHtml += `
      <details class="atl-tgl atl-tgl-area" data-atl-key="${esc(aKey)}"${aOpen ? ' open' : ''}>
        <summary><b>${esc(nomeArea)}</b> <span class="atl-count">${nArea}</span></summary>
        <div class="atl-tgl-body">${pilaresHtml}</div>
      </details>`;
  }

  raiz.innerHTML = `
    <div class="atl-pag">
      <div class="atl-head">
        <h1 class="nt-pagina-titulo atl-h1">Atlas</h1>
        <div class="atl-bar">
          <input type="search" class="atl-busca" id="atl_busca" placeholder="Filtrar tema, achado ou aula…" value="${esc(busca)}">
          <button type="button" class="atl-org-bt${organizando ? ' on' : ''}" id="atl_org_bt">Organizar Aulas (${ativas.length}/${aulas.length})</button>
        </div>
        <div class="atl-meta-lin">${ativas.length} aulas · ${totalTopicos} tópicos · ${totalImgs} imagens</div>
      </div>
      ${orgHtml}
      <div class="atl-arvore">
        ${arvoreHtml || `<p class="mut">${ativas.length ? 'Nenhum tópico encontrado para esse filtro.' : 'Nenhuma aula marcada. Clique em "Organizar Aulas" para escolher.'}</p>`}
      </div>
    </div>`;

  // Eventos
  const fechaEdicaoSeAtiva = async () => {
    if (!_ctx?.editando) return;
    await deps.desmontarEditorBloco?.();
    _ctx.editando = null;
    const candidatas = listaCandidatasAulas(deps, _ctx.cfg);
    _ctx.aulas = await carregaAulasComConteudo(deps, candidatas, _ctx.cfg);
  };

  raiz.querySelector('#atl_org_bt')?.addEventListener('click', async () => {
    await fechaEdicaoSeAtiva();
    _ctx.organizando = !_ctx.organizando;
    _ui.organizando = _ctx.organizando;
    pinta();
  });

  const inp = raiz.querySelector('#atl_busca');
  if (inp) {
    inp.addEventListener('input', async () => {
      await fechaEdicaoSeAtiva();
      _ctx.busca = inp.value;
      _ui.busca = _ctx.busca;
      const pos = inp.selectionStart;
      pinta();
      const novo = raiz.querySelector('#atl_busca');
      if (novo) { novo.focus(); try { novo.setSelectionRange(pos, pos); } catch (e) {} }
    });
  }

  raiz.querySelectorAll('.atl-chk-aula').forEach(chk => chk.addEventListener('change', async () => {
    await fechaEdicaoSeAtiva();
    const id = chk.dataset.id;
    const aula = _ctx.aulas.find(a => a.id === id);
    if (!aula) return;
    aula.ativo = chk.checked;
    _ctx.cfg.aulas[id] = { ativo: aula.ativo, area: aula.area };
    gravaConfigLocal(_ctx.deps, _ctx.cfg);
    pinta();
  }));

  raiz.querySelectorAll('.atl-area-sel').forEach(sel => sel.addEventListener('change', async () => {
    await fechaEdicaoSeAtiva();
    const id = sel.dataset.id;
    const aula = _ctx.aulas.find(a => a.id === id);
    if (!aula) return;
    aula.area = sel.value;
    _ctx.cfg.aulas[id] = { ativo: aula.ativo, area: aula.area };
    gravaConfigLocal(_ctx.deps, _ctx.cfg);
    pinta();
  }));

  raiz.querySelector('#atl_extra_add')?.addEventListener('click', async () => {
    await fechaEdicaoSeAtiva();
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

  raiz.querySelectorAll('[data-atl-editar-inline]').forEach(bt => bt.addEventListener('click', async () => {
    await fechaEdicaoSeAtiva();
    _ctx.editando = { aulaId: bt.dataset.atlEditarInline, blocoId: bt.dataset.atlBloco };
    pinta();
  }));

  raiz.querySelector('[data-atl-concluir]')?.addEventListener('click', async () => {
    await deps.desmontarEditorBloco?.();
    _ctx.editando = null;
    await atualizarAtlasVivo();
  });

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

  // Se há bloco em edição inline, monta o mini-editor Tiptap no host
  const edHost = raiz.querySelector('#atl_ed_host');
  if (edHost && editando && typeof deps.montarEditorBloco === 'function') {
    deps.montarEditorBloco(edHost, editando.aulaId, editando.blocoId, async () => {
      if (!_ctx || _ctx.editando) return;
      await atualizarAtlasVivo();
    });
  }
}

export async function montarAtlasVivo(raiz, deps) {
  const gen = ++_gen;
  const cfg = lerConfigLocal(deps);
  if (!cfg.aulas || typeof cfg.aulas !== 'object') cfg.aulas = {};
  if (!Array.isArray(cfg.extras)) cfg.extras = [];
  const candidatas = listaCandidatasAulas(deps, cfg);
  const aulas = await carregaAulasComConteudo(deps, candidatas, cfg);
  if (gen !== _gen || !raiz?.isConnected) return;
  _ctx = { raiz, deps, cfg, aulas, organizando: _ui.organizando, busca: _ui.busca, abertos: _ui.abertos, editando: null };
  pinta();
}

export async function atualizarAtlasVivo() {
  if (!_ctx || !_ctx.raiz?.isConnected) return;
  if (_ctx.editando) return; // não interrompe digitação enquanto edita inline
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
  try { _ctx?.deps?.desmontarEditorBloco?.(); } catch (e) {}
  _ctx = null;
}
