#!/usr/bin/env python3
"""Divide páginas gigantes das Notas em subpáginas ocultas (um toggle raiz grande vira uma subpágina).

Uso: python scripts/dividir_pagina.py <id ou título> [--seco] [--min-kb 150] [--recursivo] [--repo ~/banco-cbr-app]
Sem --seco grava, commita e dá push (laço pull --rebase, como o importador). Nunca usa a API do GitHub.
Desfazer: `git revert <hash impresso>` (ou restaurar a mãe e apagar as subpáginas pelo hash^).
"""
import argparse, copy, hashlib, json, os, random, subprocess, sys, time
from collections import Counter
from datetime import datetime, timezone

REPO_PADRAO = os.path.expanduser('~/banco-cbr-app')
_B36 = '0123456789abcdefghijklmnopqrstuvwxyz'
LIM_RECURSIVO = 800 * 1024

def b36(n):
    s = ''
    while n: n, r = divmod(n, 36); s = _B36[r] + s
    return s or '0'
def novo_id(prefixo='b'):
    return prefixo + b36(int(time.time() * 1000)) + ''.join(random.choice(_B36) for _ in range(4))
def agora():
    n = datetime.now(timezone.utc)
    return n.strftime('%Y-%m-%dT%H:%M:%S.') + '%03dZ' % (n.microsecond // 1000)
def dump(o): return json.dumps(o, ensure_ascii=False, separators=(',', ':')).encode('utf-8')
def blob_sha(b): return hashlib.sha1(b'blob %d\0' % len(b) + b).hexdigest()
def git(repo, *a, ok=False):
    r = subprocess.run(['git', '-C', repo, *a], capture_output=True, text=True, encoding='utf-8')
    if r.returncode and not ok: raise RuntimeError('git %s: %s' % (' '.join(a), (r.stderr or r.stdout).strip()))
    return r

# ---------- conteúdo ----------
def texto(n):
    if n.get('type') == 'text': return n.get('text', '')
    return ''.join(texto(c) for c in n.get('content', []))
def percorre(n):
    yield n
    for c in n.get('content', []): yield from percorre(c)
def imagens(nos): return [x['attrs']['src'] for n in nos for x in percorre(n) if x.get('type') == 'image' and (x.get('attrs') or {}).get('src')]
def titulo_toggle(n):
    s = next((c for c in n.get('content', []) if c.get('type') == 'detailsSummary'), None)
    return (texto(s).strip() if s else '') or 'Sem título'
def conteudo_toggle(n):
    c = next((c for c in n.get('content', []) if c.get('type') == 'detailsContent'), None)
    return (c or {}).get('content') or []
def tam(n): return len(dump(n))

def blocos_de(nos, ag, usados):
    """Nós raiz -> blocos {id, atualizado, conteudo}; mantém ids existentes, gera os ausentes/duplicados no documento
    (`usados` = ids já existentes na página, só para não colidir ao gerar)."""
    out = []; vistos = set()
    for n in nos:
        n = copy.deepcopy(n); i = (n.get('attrs') or {}).get('id')
        if not i or i in vistos:
            i = novo_id()
            while i in usados or i in vistos: i = novo_id()
            n['attrs'] = {**(n.get('attrs') or {}), 'id': i}
        vistos.add(i); usados.add(i); out.append({'id': i, 'atualizado': ag, 'conteudo': n})
    return out

def par_link(bid, titulo, pid):
    return {'type': 'paragraph', 'attrs': {'id': bid, 'indent': None}, 'content': [
        {'type': 'text', 'text': titulo, 'marks': [{'type': 'link', 'attrs': {'href': './?pagina=' + pid, 'target': None, 'rel': None, 'class': None, 'title': None}}]}]}

# ---------- divisão (pura) ----------
def divide(pag, min_b, recursivo, ag, usados, ids_pag, fundo=0):
    """Altera `pag` (dict da página) e devolve lista de subpáginas novas. Cada sub: dict de página completo."""
    subs = []; novos = []
    for b in pag['doc']['blocos']:
        n = b['conteudo']
        if n.get('type') == 'details' and tam(n) >= min_b and conteudo_toggle(n):
            pid = novo_id('p')
            while pid in ids_pag: pid = novo_id('p')
            ids_pag.add(pid)
            tit = titulo_toggle(n); filhos = conteudo_toggle(n)
            srcs = set(imagens(filhos))
            todas = (pag.get('origem') or {}).get('imagens') or {}
            origem = {'tipo': 'divisao', 'mae': pag['id'], 'titulo': tit, 'imagens': {h: s for h, s in todas.items() if s in srcs}}
            sub = {'id': pid, 'titulo': tit, 'origem': origem, 'pasta': pag.get('pasta', ''), 'fixada': False, 'ordem': pag.get('ordem', 0),
                   'criado': ag, 'atualizado': ag, 'doc': {'v': 1, 'blocos': blocos_de(filhos, ag, usados)}, 'aparelhoId': 'dividir-local', 'oculta': True}
            subs.append(sub)
            novos.append({**b, 'atualizado': ag, 'conteudo': par_link(n['attrs']['id'], tit, pid), '_div': (tit, n)})
        else: novos.append(b)
    pag['doc']['blocos'] = novos
    if recursivo and fundo < 6:
        for s in list(subs):
            if tam(s) > LIM_RECURSIVO: subs += divide(s, min_b, True, ag, usados, ids_pag, fundo + 1)
    return subs

def assinatura(nos):
    c = Counter(); t = Counter(); im = Counter()
    for n in nos:
        for x in percorre(n):
            c[x['type']] += 1
            if x['type'] == 'text': t[x['text']] += 1
            if x['type'] == 'image': im[(x.get('attrs') or {}).get('src')] += 1
    return c, t, im

def confere(orig_nos, mae, subs):
    """Conservação: nós/textos/imagens do original == mãe (sem parágrafos-link) + subpáginas + o invólucro (details/summary/content) removido."""
    c0, t0, i0 = assinatura(orig_nos)
    nos = []; extra_c = Counter(); extra_t = Counter()
    for b in mae['doc']['blocos']:
        if '_div' in b:
            tit, n = b['_div']
            # invólucro: details + detailsSummary + detailsContent + o texto do título (o resto do summary) ; parágrafo-link substitui
            sc, st, _ = assinatura([next(c for c in n['content'] if c['type'] == 'detailsSummary')])
            extra_c += Counter({'details': 1, 'detailsContent': 1}) + sc; extra_t += st
        else: nos.append(b['conteudo'])
    for s in subs:
        for b in s['doc']['blocos']:
            if '_div' not in b: nos.append(b['conteudo'])
            else:
                tit, n = b['_div']; sc, st, _ = assinatura([next(c for c in n['content'] if c['type'] == 'detailsSummary')])
                extra_c += Counter({'details': 1, 'detailsContent': 1}) + sc; extra_t += st
    c1, t1, i1 = assinatura(nos)
    c1 += extra_c; t1 += extra_t
    # nós de bloco-links dos blocos divididos também não entram em `nos` (já excluídos acima)
    return c0 == c1 and t0 == t1 and i0 == i1, (c0, c1)

def limpa(p):
    for b in p['doc']['blocos']: b.pop('_div', None)
    return p

# ---------- repo ----------
def acha(indice, alvo):
    exatos = [x for x in indice if x['id'] == alvo] or [x for x in indice if x.get('titulo', '').strip().lower() == alvo.strip().lower()]
    if len(exatos) != 1: raise SystemExit('Alvo "%s": %d correspondências no índice.' % (alvo, len(exatos)))
    return exatos[0]

def gerar(repo, alvo, min_kb, recursivo):
    ind_path = os.path.join(repo, 'notas', 'indice.json')
    indice = json.load(open(ind_path, encoding='utf-8'))
    ent = acha(indice, alvo)
    arq = os.path.join(repo, 'notas', 'paginas', ent['id'] + '.json')
    pag = json.load(open(arq, encoding='utf-8'))
    orig = [b['conteudo'] for b in pag['doc']['blocos']]
    ag = agora(); usados = {b['id'] for b in pag['doc']['blocos']}
    ids_pag = {x['id'] for x in indice}
    for b in pag['doc']['blocos']:
        usados |= {x['attrs']['id'] for x in percorre(b['conteudo']) if (x.get('attrs') or {}).get('id')}
    subs = divide(pag, min_kb * 1024, recursivo, ag, usados, ids_pag)
    # na recursão, o orig inclui conteúdo das subs já divididas: conferir o conjunto todo
    ok, (c0, c1) = confere(orig, pag, subs)
    if not ok: raise SystemExit('Conservação falhou (nós/textos/imagens diferem); abortei sem gravar. %s vs %s' % (dict(c0), dict(c1)))
    if not subs: raise SystemExit('Nenhum bloco raiz >= %d KB para dividir.' % min_kb)
    pag['atualizado'] = ag
    limpa(pag); [limpa(s) for s in subs]
    return ent, pag, subs, indice, ag

def monta_saida(repo, ent, pag, subs, indice, ag):
    arqs = {}; novas = []
    for p in [pag] + subs:
        b = dump(p); arqs[os.path.join(repo, 'notas', 'paginas', p['id'] + '.json')] = b
        e = {'id': p['id'], 'titulo': p['titulo'], 'pasta': p.get('pasta', ''), 'ordem': p.get('ordem', 0), 'atualizado': ag, 'sha': blob_sha(b)}
        if p.get('fixada'): e['fixada'] = True
        if p.get('oculta'): e['oculta'] = True
        if p.get('origem'): e['origem'] = p['origem']
        novas.append(e)
    ids = {e['id'] for e in novas}
    arqs[os.path.join(repo, 'notas', 'indice.json')] = dump([x for x in indice if x['id'] not in ids] + novas)
    return arqs

def tabela(pag, subs, tam_orig):
    print('%-48s %10s %6s %s' % ('subpágina', 'KB', 'imgs', 'mãe'))
    for s in subs:
        print('%-48s %10.1f %6d %s' % (s['titulo'][:48], tam(s) / 1024, len(imagens([b['conteudo'] for b in s['doc']['blocos']])), s['origem']['mae']))
    print('Mãe "%s": %.1f KB -> %.1f KB; %d subpáginas' % (pag['titulo'], tam_orig / 1024, tam(pag) / 1024, len(subs)))

def main():
    sys.stdout.reconfigure(encoding='utf-8')
    ap = argparse.ArgumentParser(description='Divide página gigante das Notas em subpáginas ocultas.')
    ap.add_argument('alvo', help='id ou título da página')
    ap.add_argument('--seco', action='store_true', help='não grava; só mostra a tabela')
    ap.add_argument('--min-kb', type=int, default=150)
    ap.add_argument('--recursivo', action='store_true', help='divide também subpáginas ainda > 800 KB')
    ap.add_argument('--repo', default=REPO_PADRAO)
    a = ap.parse_args()
    repo = os.path.abspath(a.repo)
    if not os.path.isdir(os.path.join(repo, 'notas')): raise SystemExit('Repo de dados não encontrado em ' + repo)
    git(repo, 'pull', '--rebase', '--autostash')
    ent, pag, subs, indice, ag = gerar(repo, a.alvo, a.min_kb, a.recursivo)
    orig_tam = os.path.getsize(os.path.join(repo, 'notas', 'paginas', ent['id'] + '.json'))
    tabela(pag, subs, orig_tam)
    if a.seco: print('(--seco: nada gravado)'); return
    ult = ''
    for t in range(25):
        if t:
            ent, pag, subs, indice, ag = gerar(repo, a.alvo, a.min_kb, a.recursivo)
        arqs = monta_saida(repo, ent, pag, subs, indice, ag)
        for f, b in arqs.items():
            with open(f, 'wb') as fh: fh.write(b)
        git(repo, 'add', 'notas'); git(repo, 'commit', '-m', 'notas: dividir "%s" em %d subpáginas' % (pag['titulo'], len(subs)))
        if git(repo, 'push', 'origin', 'HEAD:main', ok=True).returncode == 0:
            print('commit de divisão: %s (tentativas: %d); commit anterior = backup: %s' % (git(repo, 'rev-parse', 'HEAD').stdout.strip(), t + 1, git(repo, 'rev-parse', 'HEAD~1').stdout.strip())); return
        ult = 'push recusado'
        git(repo, 'reset', '--mixed', 'HEAD~1')
        for f in arqs:
            if os.path.basename(f) != 'indice.json' and f != os.path.join(repo, 'notas', 'paginas', ent['id'] + '.json'):
                try: os.remove(f)
                except OSError: pass
        git(repo, 'checkout', '--', 'notas')
        if git(repo, 'pull', '--rebase', '--autostash', ok=True).returncode: git(repo, 'rebase', '--abort', ok=True)
        time.sleep(0.2 + random.random() * 0.4)
    raise SystemExit('Não consegui publicar em 25 tentativas: ' + ult)

if __name__ == '__main__': main()
