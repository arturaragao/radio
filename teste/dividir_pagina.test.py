"""Teste do divisor de páginas (repo git fictício com origin local; sem rede).
Rodar: python teste/dividir_pagina.test.py"""
import json, os, subprocess, sys, tempfile
aqui = os.path.dirname(os.path.abspath(__file__)); script = os.path.join(aqui, '..', 'scripts', 'dividir_pagina.py')
sys.path.insert(0, os.path.join(aqui, '..', 'scripts'))
import dividir_pagina as dp

def txt(t, marks=None): return {'type': 'text', 'text': t, **({'marks': marks} if marks else {})}
def par(t, i=None): return {'type': 'paragraph', 'attrs': {'id': i, 'indent': None}, 'content': [txt(t)]}
def img(src): return {'type': 'image', 'attrs': {'id': None, 'indent': None, 'src': src}}
def det(i, t, filhos): return {'type': 'details', 'attrs': {'id': i, 'indent': None}, 'content': [{'type': 'detailsSummary', 'content': [txt(t)]}, {'type': 'detailsContent', 'content': filhos}]}
grande = lambda n: [par('x' * 1000 + str(k)) for k in range(n)]
raiz = [
    det('bGRANDE1', 'Tema Um', [det('bINNER', 'Interno', grande(60) + [img('./img/a.jpg')]), par('fim', 'bFIM'), img('./img/b.jpg')]),
    det('bPEQ', 'Pequeno', [par('curto'), img('./img/c.jpg')]),
    par('solto', 'bSOLTO'),
    det('bGRANDE2', 'Tema Dois', grande(70) + [img('./img/d.jpg')]),
]
ag = '2026-01-01T00:00:00.000Z'
pagina = {'id': 'pmae', 'titulo': 'Mãe', 'origem': {'tipo': 'notion-zip', 'imagens': {'h1': './img/a.jpg', 'h2': './img/b.jpg', 'h3': './img/c.jpg', 'h4': './img/d.jpg'}},
          'pasta': 'f1', 'fixada': False, 'ordem': 20, 'criado': ag, 'atualizado': ag, 'aparelhoId': 'x',
          'doc': {'v': 1, 'blocos': [{'id': (n['attrs'] or {})['id'], 'atualizado': ag, 'conteudo': n} for n in raiz]}}

def sh(*a, cwd=None): return subprocess.run(a, cwd=cwd, capture_output=True, text=True, check=True).stdout

with tempfile.TemporaryDirectory() as t:
    origin = os.path.join(t, 'o.git'); repo = os.path.join(t, 'repo'); sh('git', 'init', '--bare', '-b', 'main', origin)
    sh('git', 'clone', origin, repo); os.makedirs(repo + '/notas/paginas')
    raw = dp.dump(pagina); open(repo + '/notas/paginas/pmae.json', 'wb').write(raw)
    json.dump([{'id': 'pmae', 'titulo': 'Mãe', 'pasta': 'f1', 'ordem': 20, 'atualizado': ag, 'sha': dp.blob_sha(raw)}], open(repo + '/notas/indice.json', 'w'))
    for c in (['config', 'user.email', 'a@b'], ['config', 'user.name', 'T'], ['checkout', '-b', 'main'], ['add', '-A'], ['commit', '-m', 'base'], ['push', 'origin', 'HEAD:main']): sh('git', *c, cwd=repo)
    base = sh('git', 'rev-parse', 'HEAD', cwd=repo).strip()
    def roda(*a): return subprocess.run([sys.executable, script, *a, '--repo', repo], capture_output=True, text=True, encoding='utf-8')

    r = roda('Mãe', '--seco', '--min-kb', '20'); assert r.returncode == 0, r.stderr
    assert 'Tema Um' in r.stdout and 'Tema Dois' in r.stdout and 'Pequeno' not in r.stdout, r.stdout
    assert sh('git', 'rev-parse', 'HEAD', cwd=repo).strip() == base and not sh('git', 'status', '--porcelain', cwd=repo).strip(), 'seco não pode gravar'

    r = roda('pmae', '--min-kb', '20'); assert r.returncode == 0, r.stdout + r.stderr
    mae = json.load(open(repo + '/notas/paginas/pmae.json', encoding='utf-8'))
    ind = json.load(open(repo + '/notas/indice.json', encoding='utf-8')); por = {x['id']: x for x in ind}
    subs = [x for x in ind if x['id'] != 'pmae']; assert sorted(x['titulo'] for x in subs) == ['Tema Dois', 'Tema Um'], subs
    assert all(x.get('oculta') and x['pasta'] == 'f1' and x['origem']['mae'] == 'pmae' for x in subs)
    tipos = [(b['conteudo']['type']) for b in mae['doc']['blocos']]; assert tipos == ['paragraph', 'details', 'paragraph', 'paragraph'], tipos
    for b, tit in ((mae['doc']['blocos'][0], 'Tema Um'), (mae['doc']['blocos'][3], 'Tema Dois')):
        m = b['conteudo']['content'][0]; sid = next(x['id'] for x in subs if x['titulo'] == tit)
        assert m['text'] == tit and m['marks'][0]['attrs']['href'] == './?pagina=' + sid, m
    assert mae['doc']['blocos'][1]['conteudo']['attrs']['id'] == 'bPEQ' and mae['doc']['blocos'][2]['id'] == 'bSOLTO'
    # sha do índice == blob real; sub 1 mantém ids existentes e carrega só as imagens dela
    srcs = []
    for x in subs:
        f = open(f"{repo}/notas/paginas/{x['id']}.json", 'rb').read(); assert x['sha'] == dp.blob_sha(f)
        s = json.loads(f); assert s['oculta'] is True and s['doc']['v'] == 1
        srcs += dp.imagens([b['conteudo'] for b in s['doc']['blocos']])
        if x['titulo'] == 'Tema Um':
            ids = [b['id'] for b in s['doc']['blocos']]; assert 'bINNER' in ids and 'bFIM' in ids and len(set(ids)) == len(ids) and all(ids), ids
            assert s['origem']['imagens'] == {'h1': './img/a.jpg', 'h2': './img/b.jpg'}, s['origem']
    assert sorted(srcs + dp.imagens([b['conteudo'] for b in mae['doc']['blocos']])) == ['./img/a.jpg', './img/b.jpg', './img/c.jpg', './img/d.jpg']
    assert sh('git', 'rev-parse', 'HEAD', cwd=repo).strip() == sh('git', 'rev-parse', 'origin/main', cwd=repo).strip() != base, 'não publicou'
    # conservação reprovando: sub adulterada deve falhar
    orig = [b['conteudo'] for b in pagina['doc']['blocos']]
    import copy; p2 = copy.deepcopy(pagina); ids = {'pmae'}; sb = dp.divide(p2, 20 * 1024, False, ag, {'x'}, ids)
    assert dp.confere(orig, p2, sb)[0]; sb[0]['doc']['blocos'].pop(); assert not dp.confere(orig, p2, sb)[0]
    # nada grande: erro claro
    r = roda('pmae', '--min-kb', '5000'); assert r.returncode != 0 and 'Nenhum bloco' in (r.stderr + r.stdout)
print('dividir_pagina: ok')
