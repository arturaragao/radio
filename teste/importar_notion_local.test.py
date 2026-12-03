"""Teste do importador local (sem rede, sem tocar no repo real): zip fictício com toggle, imagem, tabela, lista, callout.
Rodar: python teste/importar_notion_local.test.py"""
import hashlib, io, json, os, subprocess, sys, tempfile, zipfile
from PIL import Image
aqui = os.path.dirname(os.path.abspath(__file__)); script = os.path.join(aqui, '..', 'scripts', 'importar_notion_local.py')
html = """<html><head><title>Aula Teste</title></head><body><article id="aaaaaaaabbbbccccddddeeeeeeeeeeee" class="page"><header><h1 class="page-title">Aula Teste</h1></header>
<div class="page-body"><p>Texto <strong>forte</strong> e <a href="https://exemplo.org">link</a></p>
<ul class="toggle"><li><details open=""><summary>Toggle A</summary><p>dentro</p><figure><img src="Aula%20Teste/foto.png"/></figure>
<ul class="bulleted-list"><li>item 1</li></ul></details></li></ul>
<table class="simple-table"><tbody><tr><th>H1</th><th>H2</th></tr><tr><td>a</td><td>b</td></tr></tbody></table>
<ul class="to-do-list"><li><input type="checkbox" checked/> feito</li></ul><figure class="callout"><p>nota</p></figure></div></article></body></html>"""
def png(cor):
    b = io.BytesIO(); Image.new('RGBA', (3000, 2000), cor).save(b, 'PNG'); return b.getvalue()
with tempfile.TemporaryDirectory() as t:
    repo = os.path.join(t, 'repo'); os.makedirs(repo + '/notas/paginas'); os.makedirs(repo + '/imagens'); os.makedirs(repo + '/semana')
    json.dump([{'id': 'pold', 'titulo': 'Velha', 'ordem': 40, 'atualizado': 'x', 'sha': 'y'}], open(repo + '/notas/indice.json', 'w'))
    json.dump({'notasPaginas': {'pastas': [{'id': 'fx', 'titulo': 'Aulas'}]}}, open(repo + '/semana/plano.json', 'w'))
    zp = os.path.join(t, 'e.zip')
    with zipfile.ZipFile(zp, 'w') as z:
        z.writestr('Aula Teste aaaaaaaabbbbccccddddeeeeeeeeeeee.html', html); z.writestr('Aula Teste/foto.png', png((255, 0, 0, 128)))
    def roda(*a):
        r = subprocess.run([sys.executable, script, zp, '--repo', repo, *a], capture_output=True, text=True); return r
    r = roda('--nova', 'Aula Nova', '--pasta', 'Aulas'); assert r.returncode == 0, r.stderr
    res = json.loads(r.stdout); assert res['imagens_novas'] == 1 and res['falhas'] == 0 and res['reutilizadas'] == 0, res
    pid = res['paginas'][0]['id']; raw = open(f'{repo}/notas/paginas/{pid}.json', 'rb').read(); pg = json.loads(raw)
    assert pg['titulo'] == 'Aula Nova' and pg['pasta'] == 'fx' and pg['origem']['notionId'] == 'aaaaaaaabbbbccccddddeeeeeeeeeeee'
    tipos = [b['conteudo']['type'] for b in pg['doc']['blocos']]; assert tipos == ['paragraph', 'details', 'table', 'taskList', 'callout'], tipos
    ind = json.load(open(repo + '/notas/indice.json')); assert [x['id'] for x in ind] == ['pold', pid] and ind[1]['ordem'] == 50
    assert ind[1]['sha'] == hashlib.sha1(b'blob %d\0' % len(raw) + raw).hexdigest()
    jpgs = os.listdir(repo + '/imagens'); assert len(jpgs) == 1 and jpgs[0].startswith('nota-x') and jpgs[0].endswith('.jpg')
    with Image.open(f'{repo}/imagens/{jpgs[0]}') as im: assert im.format == 'JPEG' and max(im.size) == 1600
    det = pg['doc']['blocos'][1]['conteudo']['content'][1]['content']; assert any(n['type'] == 'image' and n['attrs']['src'] == './img/' + jpgs[0] for n in det), det
    assert pg['doc']['blocos'][3]['conteudo']['content'][0]['attrs']['checked'] is True
    # reimportar como outra nova reaproveita a imagem por hash (nenhum JPEG novo)
    r2 = roda('--nova', 'Outra'); res2 = json.loads(r2.stdout); assert res2['imagens_novas'] == 0 and res2['reutilizadas'] == 1, res2
    assert len(os.listdir(repo + '/imagens')) == 1
    # atualizar existente é recusado com mensagem clara
    r3 = roda('--pagina', 'Velha'); assert r3.returncode != 0 and 'Atualizar do Notion' in r3.stderr, r3.stderr
    r4 = roda('--nova', 'X', '--pasta', 'Inexistente'); assert r4.returncode != 0 and 'não existe' in r4.stderr

    # 1.77.1: subpágina linkada fica oculta, subpágina vazia não linkada é ignorada, e --atualizar completa imagem faltante sem duplicar
    zp2 = os.path.join(t, 'r3.zip')
    html_raiz = """<html><head><title>R3 Teste</title></head><body><article id="11111111222233334444555555555555" class="page"><div class="page-body">
<p><a href="Sub/Sub%20Linkada%2066666666777788889999000000000000.html">Sub Linkada</a></p>
<figure><img src="R3%20Teste/foto1.png"/></figure><figure><img src="R3%20Teste/foto2.png"/></figure></div></article></body></html>"""
    html_sub = """<html><head><title>Sub Linkada</title></head><body><article id="66666666777788889999000000000000" class="page"><div class="page-body"><p>Conteudo sub</p></div></article></body></html>"""
    html_vazia = """<html><head><title>Linha Vazia</title></head><body><article id="99999999888877776666555555555555" class="page"><div class="page-body"><p></p></div></article></body></html>"""
    with zipfile.ZipFile(zp2, 'w') as z:
        z.writestr('R3 Teste 11111111222233334444555555555555.html', html_raiz)
        z.writestr('Sub/Sub Linkada 66666666777788889999000000000000.html', html_sub)
        z.writestr('Linha Vazia 99999999888877776666555555555555.html', html_vazia)
        z.writestr('R3 Teste/foto1.png', png((0, 255, 0, 255)))
        # foto2.png propositalmente ausente na 1a importacao para gerar placeholder
    r5 = subprocess.run([sys.executable, script, zp2, '--repo', repo, '--nova', 'R3 Teste', '--pasta', 'Aulas'], capture_output=True, text=True)
    assert r5.returncode == 0, r5.stderr
    res5 = json.loads(r5.stdout)
    assert len(res5['paginas']) == 2 and res5['vazias_ignoradas'] == 1, res5
    assert not res5['paginas'][0].get('oculta') and res5['paginas'][1].get('oculta') is True, res5
    r3_id = res5['paginas'][0]['id']; sub_id = res5['paginas'][1]['id']
    assert '[imagem não importada:' in open(f'{repo}/notas/paginas/{r3_id}.json', encoding='utf-8').read()

    # Reexporta com foto2.png presente e usa --atualizar
    with zipfile.ZipFile(zp2, 'w') as z:
        z.writestr('R3 Teste 11111111222233334444555555555555.html', html_raiz)
        z.writestr('Sub/Sub Linkada 66666666777788889999000000000000.html', html_sub)
        z.writestr('R3 Teste/foto1.png', png((0, 255, 0, 255)))
        z.writestr('R3 Teste/foto2.png', png((0, 0, 255, 255)))
    r6 = subprocess.run([sys.executable, script, zp2, '--repo', repo, '--atualizar', r3_id], capture_output=True, text=True)
    assert r6.returncode == 0, r6.stderr
    res6 = json.loads(r6.stdout)
    assert res6['atualizado_id'] == r3_id and res6['pasta'] == 'fx', res6
    assert res6['imagens_reutilizadas'] == 1 and res6['imagens_novas'] == 1 and res6['falhas'] == 0, res6
    assert res6['placeholders_nao_importados'] == 0 and res6['subpaginas_ocultas'] == 1, res6
    assert res6['paginas'][1]['id'] == sub_id and res6['paginas'][1].get('oculta') is True, res6
    print(json.dumps({'tipos': tipos, 'resumo': res}, ensure_ascii=False)); print('OK')
