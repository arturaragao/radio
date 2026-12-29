#!/usr/bin/env python3
"""Importador local do Notion (export HTML) para as Notas do Radio, pelo PC, SEM gastar a cota da API do GitHub.

Faz o que a importação do navegador (build/notas2.js: ntNotionImporta/ntNotionConverte) faz, mas grava direto no clone do
repo privado de dados (notas/paginas/<id>.json, imagens/nota-<id>.jpg, notas/indice.json) e, com --publicar, faz commit + push.

Uso:
  python scripts/importar_notion_local.py <zip_ou_pasta> --nova "Título" [--pasta "Nome"] [--repo CAMINHO] [--publicar]

Só cria páginas NOVAS. Atualizar uma página existente (--pagina) exige comparar bloco a bloco e preservar edições; isso segue
pelo app (Notas > Atualizar do Notion), então aqui é recusado de propósito ("tudo que faço tem que ser mantido").
Requer: Python 3, Pillow e beautifulsoup4 (html.parser embutido).
"""
import argparse, hashlib, io, json, os, posixpath, random, re, subprocess, sys, time, zipfile
from datetime import datetime, timezone
from urllib.parse import unquote
from bs4 import BeautifulSoup, NavigableString, Tag

NT_IMG_MAX = 1600          # = NT_IMG_MAX do app
NT_IMG_LIM = 25 * 1024 * 1024
REPO_PADRAO = os.path.expanduser('~/banco-cbr-app')
CORES = {'gray': 'cinza', 'brown': 'marrom', 'orange': 'laranja', 'yellow': 'amarelo', 'green': 'verde',
         'blue': 'azul', 'purple': 'roxo', 'pink': 'rosa', 'red': 'vermelho'}

# ---------- ids e datas (mesmo formato do app: 'b'+base36(ms)+4 aleatórios; página troca 'b' por 'p'; imagem 'nota-x…') ----------
_B36 = '0123456789abcdefghijklmnopqrstuvwxyz'
def b36(n):
    s = ''
    while n: n, r = divmod(n, 36); s = _B36[r] + s
    return s or '0'
def novo_id(prefixo='b'):
    return prefixo + b36(int(time.time() * 1000)) + ''.join(random.choice(_B36) for _ in range(4))
def agora():
    n = datetime.now(timezone.utc)
    return n.strftime('%Y-%m-%dT%H:%M:%S.') + '%03dZ' % (n.microsecond // 1000)

# ---------- fonte: zip (inclusive zips aninhados do Notion), pasta ou .html ----------
def caminho_norm(p):
    n = posixpath.normpath(p.replace('\\', '/'))
    if n.startswith('/') or n == '..' or n.startswith('../') or re.match(r'^[a-zA-Z]:', n):
        raise ValueError('caminho inválido no arquivo: ' + p)
    return n

class Fonte:
    def __init__(self, caminho):
        self.e = {}  # nome -> função que devolve bytes
        if os.path.isdir(caminho):
            for raiz, _, fs in os.walk(caminho):
                for f in fs:
                    c = os.path.join(raiz, f); rel = os.path.relpath(c, caminho).replace('\\', '/')
                    self.e[rel] = (lambda c=c: open(c, 'rb').read())
        elif caminho.lower().endswith('.zip'):
            self._zip(zipfile.ZipFile(caminho), '', 0)
        elif re.search(r'\.html?$', caminho, re.I):
            self.e[os.path.basename(caminho)] = lambda: open(caminho, 'rb').read()
        else:
            raise SystemExit('Escolha um .zip, uma pasta ou um .html do export do Notion.')
    def _zip(self, z, prefixo, nivel):
        if nivel > 3: raise SystemExit('ZIP aninhado fundo demais.')
        for i in z.infolist():
            if i.is_dir(): continue
            c = prefixo + caminho_norm(i.filename)
            if i.filename.lower().endswith('.zip'):
                self._zip(zipfile.ZipFile(io.BytesIO(z.read(i))), c[:-4] + '/', nivel + 1)
            elif c in self.e:
                raise SystemExit('Entrada duplicada no ZIP: ' + c)
            else:
                self.e[c] = (lambda z=z, i=i: z.read(i))
    def ler(self, c):
        f = self.e.get(c)
        return f() if f else None

def ref_notion(base, ref):
    if not ref or re.match(r'^[a-z][\w+.-]*:|^[\\/]', ref, re.I): return ''
    try: return caminho_norm(base[:base.rfind('/') + 1] + unquote(re.split(r'[?#]', ref)[0]))
    except ValueError: return ''

def nome_notion(s):
    return re.sub(r'[ _-]?[a-f0-9]{32}$', '', re.sub(r'\.html?$', '', s.split('/')[-1], flags=re.I)).strip() or 'Página importada'
def id_notion(s):
    m = re.search(r'(?:^|[^a-f0-9])([a-f0-9]{8}-?[a-f0-9]{4}-?[a-f0-9]{4}-?[a-f0-9]{4}-?[a-f0-9]{12})(?=$|[^a-f0-9])', s or '', re.I)
    return m.group(1).replace('-', '').lower() if m else ''

def par(s=''):
    return {'type': 'paragraph', 'content': [{'type': 'text', 'text': s}]} if s else {'type': 'paragraph'}

# ---------- conversão HTML -> doc (porta de ntNotionConverte) ----------
def converte(html, caminho, paginas):
    d = BeautifulSoup(html, 'html.parser')
    for e in d.find_all(['script', 'style', 'link', 'meta', 'base']): e.decompose()
    t = d.find('title') or d.find('h1')
    titulo = (re.sub(r'[ _-][a-f0-9]{32}$', '', (t.get_text() if t else nome_notion(caminho)).strip())[:200]) or nome_notion(caminho)
    imagens = []; simplificados = [0]
    def classes(e): return e.get('class') or []
    def marcas(e, ant):
        ms = [dict(m) for m in ant]
        def add(tp, attrs=None):
            nonlocal ms
            ms = [m for m in ms if m['type'] != tp]; ms.append({'type': tp, **({'attrs': attrs} if attrs else {})})
        tag = e.name.upper()
        tp = {'B': 'bold', 'STRONG': 'bold', 'I': 'italic', 'EM': 'italic', 'U': 'underline', 'S': 'strike', 'DEL': 'strike', 'STRIKE': 'strike'}.get(tag)
        if tp: add(tp)
        attrs = dict(next((m.get('attrs') or {} for m in ms if m['type'] == 'textStyle'), {}))
        if tag == 'CODE': attrs['codigo'] = True
        for c in classes(e):
            m = re.match(r'^(?:highlight-|block-color-)(gray|brown|orange|yellow|green|blue|purple|pink|red)(_background)?$', c)
            if m: attrs['backgroundColor' if m.group(2) else 'color'] = 'var(--nt%s-%s)' % ('b' if m.group(2) else 'c', CORES[m.group(1)])
        if attrs: add('textStyle', attrs)
        if tag == 'A':
            href = (e.get('href') or '').strip()
            if re.match(r'^(https?://|mailto:)', href, re.I):
                add('link', {'href': href, 'target': '_blank', 'rel': 'noopener noreferrer nofollow'})
        return ms
    def eh_texto(n): return isinstance(n, NavigableString) and type(n).__name__ == 'NavigableString'
    def inline(n, ms=()):
        if eh_texto(n):
            text = re.sub(r'[\r\n\t]+', ' ', str(n))
            return [{'type': 'text', 'text': text, **({'marks': list(ms)} if ms else {})}] if text else []
        if not isinstance(n, Tag) or n.name in ('script', 'style', 'iframe', 'img', 'input'): return []
        if 'equation' in classes(n):
            simplificados[0] += 1; tx = n.get_text()
            return [{'type': 'text', 'text': tx}] if tx else []
        m = marcas(n, ms)
        if n.name == 'br': return [{'type': 'text', 'text': '\n', **({'marks': m} if m else {})}]
        return [x for c in n.children for x in inline(c, m)]
    def paragrafo(e, ms=()): return {'type': 'paragraph', 'content': inline(e, ms)}
    def nao_vazio(a): return a or [par('')]
    def filhos_el(e): return [c for c in e.children if isinstance(c, Tag)]
    def blocos(pai, ms=()):
        out = []; linha = []
        def flush():
            nonlocal linha
            if any((n.get('text') or '').strip() for n in linha): out.append({'type': 'paragraph', 'content': linha})
            linha = []
        for e in list(pai.children):
            if eh_texto(e): linha.extend(inline(e, ms)); continue
            if not isinstance(e, Tag): continue
            tag = e.name.upper(); m = marcas(e, ms)
            if tag in ('SCRIPT', 'STYLE', 'INPUT'): continue
            if tag in ('SPAN', 'STRONG', 'B', 'EM', 'I', 'U', 'S', 'DEL', 'CODE', 'BR', 'A'):
                if e.find('img'): flush(); out.extend(blocos(e, m)); continue
                pg = tag == 'A' and paginas.get(ref_notion(caminho, e.get('href')))
                if pg: flush(); out.append({'type': 'paginaLink', 'attrs': {'pagina': pg}})
                else: linha.extend(inline(e, ms))
                continue
            flush()
            if tag == 'H1' and 'page-title' in classes(e): continue
            if tag == 'DETAILS':
                sum_ = next((c for c in filhos_el(e) if c.name == 'summary'), None); cont = blocos(e, m)
                out.append({'type': 'details', 'attrs': {'id': novo_id()}, 'content': [
                    {'type': 'detailsSummary', 'content': inline(sum_, m) if sum_ else []},
                    {'type': 'detailsContent', 'content': nao_vazio(cont)}]}); continue
            if tag == 'SUMMARY': continue
            if tag == 'UL' and 'toggle' in classes(e):
                for li in filhos_el(e):
                    if li.name != 'li': continue
                    fl = filhos_el(li)
                    if len(fl) == 1 and fl[0].name == 'details': out.extend(blocos(li, m)); continue
                    f = blocos(li, m); primeiro = f.pop(0) if f and f[0]['type'] == 'paragraph' else par('')
                    out.append({'type': 'details', 'attrs': {'id': novo_id()}, 'content': [
                        {'type': 'detailsSummary', 'content': primeiro.get('content', [])},
                        {'type': 'detailsContent', 'content': nao_vazio(f)}]})
                continue
            if tag in ('UL', 'OL'):
                tarefa = 'to-do-list' in classes(e); items = []
                for li in [c for c in filhos_el(e) if c.name == 'li']:
                    cont = blocos(li, marcas(li, m))
                    if not cont or cont[0]['type'] != 'paragraph': cont.insert(0, par(''))
                    it = {'type': 'taskItem' if tarefa else 'listItem', 'content': cont}
                    if tarefa: it['attrs'] = {'checked': bool(li.select_one('input[checked], .checkbox-on'))}
                    items.append(it)
                if items:
                    no = {'type': 'taskList' if tarefa else 'orderedList' if tag == 'OL' else 'bulletList', 'content': items}
                    if tag == 'OL' and not tarefa:
                        try: ini = max(1, int(e.get('start') or 1))
                        except ValueError: ini = 1
                        no['attrs'] = {'start': ini}
                    out.append(no)
                continue
            if tag == 'IMG':
                src = e.get('src') or ''; ref = ref_notion(caminho, src)
                no = par('[imagem não importada: ' + (ref.split('/')[-1] if ref else 'externa') + ']')
                out.append(no)
                if ref: imagens.append({'no': no, 'caminho': ref})
                else: simplificados[0] += 1
                continue
            if tag == 'TABLE':
                linhas = [[c for c in filhos_el(tr) if c.name in ('td', 'th')] for tr in e.find_all('tr') if tr.find_parent('table') is e]
                def span(c):
                    try: return max(1, int(c.get('colspan') or 1))
                    except ValueError: return 1
                larg = max([0] + [sum(span(c) for c in l) for l in linhas])
                if not larg: continue
                def cel(c, hd):
                    ins = inline(c, m) if c is not None else []
                    r = []
                    for i, n in enumerate(ins):
                        if n.get('text') is not None and (i == 0 or i == len(ins) - 1):
                            n = {**n, 'text': re.sub(r'^\s+', '', n['text']) if i == 0 else re.sub(r'\s+$', '', n['text'])}
                        if n.get('text') != '': r.append(n)
                    return {'type': 'tableHeader' if hd else 'tableCell', 'attrs': {'colspan': 1, 'rowspan': 1, 'colwidth': None},
                            'content': [{'type': 'paragraph', 'content': r}]}
                rows = []
                for l in [l for l in linhas if l]:
                    cs = []
                    for c in l:
                        hd = c.name == 'th'; cs.append(cel(c, hd)); cs.extend(cel(None, hd) for _ in range(span(c) - 1))
                    while len(cs) < larg: cs.append(cel(None, False))
                    rows.append({'type': 'tableRow', 'content': cs})
                out.append({'type': 'table', 'content': rows}); continue
            cl = classes(e)
            if 'equation' in cl or 'collection-content' in cl or 'source' in cl or tag in ('IFRAME', 'OBJECT', 'EMBED'):
                simplificados[0] += 1
                texto = e.get_text().strip()
                out.append(par(texto or e.get('title') or '[conteúdo incorporado simplificado]')); continue
            if tag == 'HR': out.append({'type': 'horizontalRule'}); continue
            if re.match(r'^H[1-3]$', tag): out.append({'type': 'heading', 'attrs': {'level': int(tag[1])}, 'content': inline(e, ms)}); continue
            if tag == 'P' and e.find(['div', 'ul', 'ol', 'details', 'figure', 'img', 'table', 'p', 'h1', 'h2', 'h3', 'blockquote', 'hr']):
                out.extend(blocos(e, m)); continue   # html.parser não fecha <p> ao ver bloco: texto inline e depois os filhos, na ordem
            if tag == 'P':
                fl = filhos_el(e); a = fl[0] if len(fl) == 1 and fl[0].name == 'a' else None
                pg = a and paginas.get(ref_notion(caminho, a.get('href')))
                out.append({'type': 'paginaLink', 'attrs': {'pagina': pg}} if pg else paragrafo(e, ms)); continue
            if tag == 'BLOCKQUOTE' or 'callout' in cl:
                out.append({'type': 'blockquote' if tag == 'BLOCKQUOTE' else 'callout', 'content': nao_vazio(blocos(e, m))}); continue
            out.extend(blocos(e, m))
        flush(); return out
    raiz = d.select_one('.page-body') or d.find('article') or d.body or d
    ident = d.select_one('article[id],.page[id],body[id]')
    nid = id_notion(caminho.split('/')[-1]) or id_notion(ident.get('id') if ident else '')
    return {'titulo': titulo, 'notionId': nid, 'doc': {'type': 'doc', 'content': nao_vazio(blocos(raiz))}, 'imagens': imagens, 'simplificados': simplificados[0]}

# ---------- imagens ----------
ORIG_MAX = 8 * 1024 * 1024   # 29/12/2026 (regra do Artur): imagem guarda a qualidade original; só regrava acima de 8 MB
LADO_MAX = 4096

def comprime(raw):
    """Devolve (bytes, extensão). Guarda o arquivo original (JPEG/PNG/GIF/WebP) até 8 MB; acima disso, JPEG 95 até 4096 px."""
    tipo = ('jpg' if raw[:3] == b'\xff\xd8\xff' else 'png' if raw[:4] == b'\x89PNG' else 'gif' if raw[:3] == b'GIF'
            else 'webp' if raw[:4] == b'RIFF' and raw[8:12] == b'WEBP' else '')
    if tipo and len(raw) <= ORIG_MAX: return raw, tipo
    from PIL import Image, ImageOps
    im = Image.open(io.BytesIO(raw)); im.load()
    try: im = ImageOps.exif_transpose(im)   # o navegador respeita a orientação EXIF ao desenhar
    except Exception: pass
    b = io.BytesIO()
    if len(raw) <= ORIG_MAX:   # formato que o site não mostra: PNG, sem perda
        im.save(b, 'PNG'); return b.getvalue(), 'png'
    k = min(1, LADO_MAX / max(im.width, im.height))
    if k < 1: im = im.resize((max(1, round(im.width * k)), max(1, round(im.height * k))), Image.LANCZOS)
    im = im.convert('RGBA'); fundo = Image.new('RGB', im.size, (255, 255, 255)); fundo.paste(im, mask=im.getchannel('A'))
    fundo.save(b, 'JPEG', quality=95); return b.getvalue(), 'jpg'

def hashes_existentes(repo):
    """hash sha256 do original -> './img/nome' de TODAS as páginas (origem.imagens), só se o arquivo existe em imagens/."""
    mapa = {}; pdir = os.path.join(repo, 'notas', 'paginas')
    if not os.path.isdir(pdir): return mapa
    for f in os.listdir(pdir):
        try: o = (json.load(open(os.path.join(pdir, f), encoding='utf-8')).get('origem') or {}).get('imagens') or {}
        except Exception: continue
        for h, src in o.items():
            if re.match(r'^\./img/[\w.-]+$', src or '') and os.path.exists(os.path.join(repo, 'imagens', src[6:])): mapa.setdefault(h, src)
    return mapa

# ---------- gravação ----------
def blob_sha(b): return hashlib.sha1(b'blob %d\0' % len(b) + b).hexdigest()
def dump(o): return json.dumps(o, ensure_ascii=False, separators=(',', ':')).encode('utf-8')
def blocos_de(doc, ag):
    vistos = set(); out = []
    for n in doc['content']:
        i = (n.get('attrs') or {}).get('id')
        if not i or i in vistos: i = novo_id(); n = {**n, 'attrs': {**(n.get('attrs') or {}), 'id': i}}
        vistos.add(i); out.append({'id': i, 'atualizado': ag, 'conteudo': n})
    return out

def _texto_doc(n):
    if not isinstance(n, dict): return ''
    return n.get('text', '') + ''.join(_texto_doc(c) for c in n.get('content') or [])

def _vazia(p):
    return not p['imagens'] and len(p['doc'].get('content') or []) <= 1 and not _texto_doc(p['doc']).strip()

def _seleciona_e_filtra(pags):
    if len(pags) <= 1:
        return pags, 0
    jsons = {p['id']: json.dumps(p['doc'], ensure_ascii=False) for p in pags}
    min_prof = min(p['caminho'].count('/') for p in pags)
    def refs_de(p):
        s = jsons[p['id']]
        return sum(1 for o in pags if o['id'] != p['id'] and o['id'] in s)
    pags.sort(key=lambda p: (0 if p['caminho'].count('/') == min_prof else 1, -refs_de(p), -len(jsons[p['id']]), p['caminho'].count('/'), p['caminho']))
    raiz_id = pags[0]['id']
    refs = set()
    for p in pags:
        s = jsons[p['id']]
        for o in pags:
            if o['id'] != p['id'] and o['id'] in s:
                refs.add(o['id'])
    filtradas = [p for p in pags if p['id'] == raiz_id or p['id'] in refs or not _vazia(p)]
    return filtradas, len(pags) - len(filtradas)

def encontra_alvo(repo, alvo):
    ind_path = os.path.join(repo, 'notas', 'indice.json')
    indice = json.load(open(ind_path, encoding='utf-8')) if os.path.exists(ind_path) else []
    exatos = [x for x in indice if x.get('id') == alvo]
    if len(exatos) == 1:
        return exatos[0], indice
    norm = alvo.strip().lower()
    por_titulo = [x for x in indice if (x.get('titulo') or '').strip().lower() == norm]
    if len(por_titulo) == 1:
        return por_titulo[0], indice
    if len(por_titulo) > 1:
        raise SystemExit('Mais de uma página com título "%s" (%s). Passe o ID.' % (alvo, ', '.join(x['id'] for x in por_titulo)))
    raise SystemExit('Página "%s" não encontrada em notas/indice.json.' % alvo)

def monta(args, repo, alvo_info=None, indice=None):
    fonte = Fonte(args.entrada)
    htmls = sorted([k for k in fonte.e if re.search(r'\.html?$', k, re.I)], key=lambda k: (k.count('/'), k))
    if not htmls: raise SystemExit('Nenhuma página HTML encontrada no arquivo.')
    ids = {k: novo_id('p') for k in htmls}
    pags = []
    for k in htmls:
        r = converte(fonte.ler(k).decode('utf-8', 'replace'), k, ids); r['id'] = ids[k]; r['caminho'] = k; pags.append(r)
    pags, vazias_ign = _seleciona_e_filtra(pags)
    if alvo_info:
        alvo_id = alvo_info['id']
        alvo_pasta = alvo_info.get('pasta') or ''
        novos_ids = {pags[0]['caminho']: alvo_id}
        por_nid = {}
        por_tit = {}
        for x in (indice or []):
            if x['id'] == alvo_id: continue
            nid = (x.get('origem') or {}).get('notionId')
            if nid: por_nid.setdefault(nid, []).append(x['id'])
            if (x.get('pasta') or '') == alvo_pasta:
                por_tit.setdefault((x.get('titulo') or '').strip().lower(), []).append(x['id'])
        usados = {alvo_id}
        for p in pags[1:]:
            cand = None
            if p['notionId'] and len(por_nid.get(p['notionId'], [])) == 1 and por_nid[p['notionId']][0] not in usados:
                cand = por_nid[p['notionId']][0]
            elif not p['notionId']:
                t_cands = [i for i in por_tit.get(p['titulo'].strip().lower(), []) if i not in usados]
                if len(t_cands) == 1: cand = t_cands[0]
            novos_ids[p['caminho']] = cand or novo_id('p')
            usados.add(novos_ids[p['caminho']])
        ids_final = {k: novos_ids.get(k, ids[k]) for k in htmls}
        pags_recon = []
        for p in pags:
            k = p['caminho']
            r = converte(fonte.ler(k).decode('utf-8', 'replace'), k, ids_final)
            r['id'] = ids_final[k]; r['caminho'] = k; pags_recon.append(r)
        pags = pags_recon
    cache = hashes_existentes(repo); novas_imgs = {}; env = reu = fal = 0
    for p in pags:
        p['hashes'] = {}
        for img in p['imagens']:
            raw = fonte.ler(img['caminho'])
            if raw is None or len(raw) > NT_IMG_LIM: fal += 1; continue
            h = hashlib.sha256(raw).hexdigest(); src = cache.get(h)
            if not src:
                try: dados, ext = comprime(raw)
                except Exception: fal += 1; continue
                nome = 'nota-' + novo_id('x') + '.' + ext; src = './img/' + nome; novas_imgs[nome] = dados; cache[h] = src; env += 1
            else: reu += 1
            p['hashes'][h] = src; img['no'].clear(); img['no'].update({'type': 'image', 'attrs': {'src': src}})
    return pags, novas_imgs, {'imagens_novas': env, 'reutilizadas': reu, 'falhas': fal, 'simplificados': sum(p['simplificados'] for p in pags), 'vazias_ignoradas': vazias_ign}

def pasta_id(repo, nome):
    f = os.path.join(repo, 'semana', 'plano.json')
    try: pastas = json.load(open(f, encoding='utf-8')).get('notasPaginas', {}).get('pastas', [])
    except Exception: raise SystemExit('Não achei semana/plano.json em %s para localizar a pasta.' % repo)
    for p in pastas:
        if p.get('titulo', '').strip().lower() == nome.strip().lower(): return p['id']
    raise SystemExit('Pasta "%s" não existe (existem: %s). Crie no app e rode de novo; aqui só uso pastas existentes.' % (nome, ', '.join(p['titulo'] for p in pastas)))

def grava(repo, pags, imgs, pasta, titulo_forcado, atualizar_id=None):
    """Escreve imagens, páginas e mescla notas/indice.json relendo o arquivo (o app o altera a toda hora). Devolve resumo."""
    ag = agora(); os.makedirs(os.path.join(repo, 'imagens'), exist_ok=True); os.makedirs(os.path.join(repo, 'notas', 'paginas'), exist_ok=True)
    for nome, b in imgs.items():
        with open(os.path.join(repo, 'imagens', nome), 'wb') as f: f.write(b)
    ind_path = os.path.join(repo, 'notas', 'indice.json')
    indice = json.load(open(ind_path, encoding='utf-8')) if os.path.exists(ind_path) else []
    por_id = {x['id']: x for x in indice}
    ordem = max([0] + [int(x.get('ordem') or 0) for x in indice])
    novos = []
    blocos_antes = 0
    for i, p in enumerate(pags):
        origem = {'tipo': 'notion-zip', 'titulo': p['titulo'], 'importadoEm': ag, **({'notionId': p['notionId']} if p['notionId'] else {}), 'imagens': p['hashes']}
        oculta = i > 0
        arq_pg = os.path.join(repo, 'notas', 'paginas', p['id'] + '.json')
        antiga = None
        if atualizar_id and os.path.exists(arq_pg):
            try: antiga = json.load(open(arq_pg, encoding='utf-8'))
            except Exception: antiga = None
        if i == 0 and atualizar_id:
            blocos_antes = len((antiga or {}).get('doc', {}).get('blocos') or [])
            titulo = (antiga or {}).get('titulo') or por_id.get(p['id'], {}).get('titulo') or p['titulo']
        else:
            titulo = (titulo_forcado if titulo_forcado and i == 0 else p['titulo'])
        pg_pasta = ((antiga or {}).get('pasta') if atualizar_id else None)
        if pg_pasta is None:
            pg_pasta = por_id.get(p['id'], {}).get('pasta', pasta) if atualizar_id else pasta
        pg_ordem = ((antiga or {}).get('ordem') if antiga else por_id.get(p['id'], {}).get('ordem')) if atualizar_id else None
        if pg_ordem is None:
            ordem += 10; pg_ordem = ordem
        pg_fixada = bool((antiga or {}).get('fixada') or por_id.get(p['id'], {}).get('fixada')) if atualizar_id else False
        pg_larga = bool((antiga or {}).get('larga') or por_id.get(p['id'], {}).get('larga')) if atualizar_id else False
        pg_criado = (antiga or {}).get('criado') or ag
        pg = {'id': p['id'], 'titulo': titulo, 'origem': origem, 'pasta': pg_pasta, 'fixada': pg_fixada, 'ordem': pg_ordem,
              'criado': pg_criado, 'atualizado': ag, 'doc': {'v': 1, 'blocos': blocos_de(p['doc'], ag)}, 'aparelhoId': 'importador-local'}
        if oculta: pg['oculta'] = True
        if pg_larga: pg['larga'] = True
        b = dump(pg)
        with open(arq_pg, 'wb') as f: f.write(b)
        ent = {'id': pg['id'], 'titulo': titulo, 'pasta': pg_pasta, 'ordem': pg_ordem, 'atualizado': ag, 'sha': blob_sha(b), 'origem': origem}
        if pg_fixada: ent['fixada'] = True
        if oculta: ent['oculta'] = True
        if pg_larga: ent['larga'] = True
        novos.append(ent)
    ids = {n['id'] for n in novos}
    with open(ind_path, 'wb') as f: f.write(dump([x for x in indice if x['id'] not in ids] + novos))
    return novos, blocos_antes

def git(repo, *a, ok=False):
    r = subprocess.run(['git', '-C', repo, *a], capture_output=True, text=True)
    if r.returncode and not ok: raise RuntimeError('git %s: %s' % (' '.join(a), (r.stderr or r.stdout).strip()))
    return r

def publica(repo, args, pags, imgs, pasta, atualizar_id=None):
    """Laço pull --rebase / push (o app commita no mesmo repo a cada poucos segundos): refaz o índice a cada tentativa."""
    git(repo, 'pull', '--rebase', '--autostash')
    acao = 'atualizar' if atualizar_id else 'importar'
    msg = f'notas: {acao} do Notion (local) — ' + ', '.join(p['titulo'] for p in pags)[:120]
    ult = ''
    for t in range(25):
        novos, blocos_antes = grava(repo, pags, imgs, pasta, args.nova, atualizar_id=atualizar_id)
        git(repo, 'add', 'notas', 'imagens'); git(repo, 'commit', '-m', msg)
        r = git(repo, 'push', 'origin', 'HEAD:main', ok=True)
        if r.returncode == 0: return novos, blocos_antes, t + 1
        ult = r.stderr.strip()
        git(repo, 'reset', '--mixed', 'HEAD~1'); git(repo, 'checkout', '--', 'notas/indice.json')   # solta só o nosso commit e o índice velho
        if git(repo, 'pull', '--rebase', '--autostash', ok=True).returncode: git(repo, 'rebase', '--abort', ok=True)
        time.sleep(0.2 + random.random() * 0.4)
    raise SystemExit('Não consegui publicar em 25 tentativas: ' + ult)

def main():
    ap = argparse.ArgumentParser(description='Importa um export HTML do Notion para as Notas do Radio (sem usar a API do GitHub).')
    ap.add_argument('entrada', help='zip, pasta ou .html do export do Notion')
    g = ap.add_mutually_exclusive_group()
    g.add_argument('--pagina', metavar='TITULO', help='(recusado) atualizar página existente: use o app')
    g.add_argument('--nova', metavar='TITULO', help='cria página(s) nova(s); o título dado vale para a primeira página do export')
    g.add_argument('--atualizar', metavar='ID_OU_TITULO', help='atualiza página existente in-place sem duplicar e preservando pasta/ordem')
    ap.add_argument('--pasta', help='nome de uma pasta que já existe nas Notas')
    ap.add_argument('--repo', default=REPO_PADRAO, help='clone do repo privado de dados (padrão: ~/banco-cbr-app)')
    ap.add_argument('--publicar', action='store_true', help='commit + push (sem isto só grava os arquivos)')
    args = ap.parse_args()
    if args.pagina:
        raise SystemExit('Atualizar página existente não é feito por aqui: exige comparar bloco a bloco e manter suas edições. '
                         'Use no app: Notas > página > Atualizar do Notion (ou importe como --nova).')
    repo = os.path.abspath(args.repo)
    if not os.path.isdir(os.path.join(repo, 'notas')): raise SystemExit('Repo de dados não encontrado em ' + repo)
    alvo_info = indice = None
    pasta = pasta_id(repo, args.pasta) if args.pasta else ''
    if args.atualizar:
        alvo_info, indice = encontra_alvo(repo, args.atualizar)
        pasta = alvo_info.get('pasta') or ''
    pags, imgs, res = monta(args, repo, alvo_info=alvo_info, indice=indice)
    atualizar_id = alvo_info['id'] if alvo_info else None
    if args.publicar: novos, blocos_antes, tent = publica(repo, args, pags, imgs, pasta, atualizar_id=atualizar_id); res['push_tentativas'] = tent
    else: novos, blocos_antes = grava(repo, pags, imgs, pasta, args.nova, atualizar_id=atualizar_id)
    alvo_raw = open(os.path.join(repo, 'notas', 'paginas', novos[0]['id'] + '.json'), encoding='utf-8').read()
    placeholders = alvo_raw.count('imagem não importada')
    res.update(paginas=[{'id': n['id'], 'titulo': n['titulo'], 'sha': n['sha'], **({'oculta': True} if n.get('oculta') else {})} for n in novos], publicado=args.publicar)
    if atualizar_id:
        res.update(
            atualizado_id=atualizar_id,
            titulo=novos[0]['titulo'],
            pasta=novos[0]['pasta'],
            imagens_reutilizadas=res['reutilizadas'],
            placeholders_nao_importados=placeholders,
            blocos_antes=blocos_antes,
            blocos_depois=len(json.loads(alvo_raw)['doc']['blocos']),
            subpaginas_ocultas=max(0, len(novos) - 1),
        )
    print(json.dumps(res, ensure_ascii=False, indent=1))

if __name__ == '__main__':
    main()
