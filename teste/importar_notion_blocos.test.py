"""Regressão do importador: <p> com filhos de bloco (html.parser não fecha o <p>) e .column-list (formato real do export do Notion, R3).
Rodar: python teste/importar_notion_blocos.test.py"""
import os, sys
aqui = os.path.dirname(os.path.abspath(__file__)); sys.path.insert(0, os.path.join(aqui, '..', 'scripts'))
import importar_notion_local as imp

html = """<html><head><title>R3</title></head><body><article id="aaaaaaaabbbbccccddddeeeeeeeeeeee"><div class="page-body">
<p id="a9d1e299" class="" dir="auto">Causas<div class="indented"><ul class="bulleted-list"><li style="list-style-type:disc">Edema Pulmonar </li></ul><details open="" class="toggle"><summary>Proteinose Alveolar </summary><div class="indented"><figure class="image"><a href="Untitled%20538.png"><img src="Untitled%20538.png"/></a></figure></div></details><figure class="image"><a href="solta.png"><img src="solta.png"/></a></figure></div></p>
<p>Simples <strong>negrito</strong></p>
<div class="column-list"><div class="column" style="width:50%"><figure class="image"><a href="c1.png"><img src="c1.png"/></a></figure></div><div class="column" style="width:50%"><figure class="image"><a href="c2.png"><img src="c2.png"/></a></figure><p>legenda</p></div></div>
</div></article></body></html>"""
r = imp.converte(html, 'R3 aaaaaaaabbbbccccddddeeeeeeeeeeee.html', {})
tipos = [n['type'] for n in r['doc']['content']]
assert tipos == ['paragraph', 'bulletList', 'details', 'paragraph', 'paragraph', 'paragraph', 'paragraph', 'paragraph'], tipos
assert r['doc']['content'][0]['content'][0]['text'] == 'Causas'
tog = r['doc']['content'][2]; assert tog['content'][0]['content'][0]['text'].strip() == 'Proteinose Alveolar'
assert any('Untitled 538.png' in i['caminho'] for i in r['imagens'])
assert sorted(i['caminho'] for i in r['imagens']) == ['Untitled 538.png', 'c1.png', 'c2.png', 'solta.png'], r['imagens']
assert r['simplificados'] == 0, r['simplificados']
assert r['doc']['content'][-1]['content'][0]['text'] == 'legenda'
print('importar_notion_blocos: ok')
