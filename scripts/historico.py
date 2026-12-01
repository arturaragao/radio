#!/usr/bin/env python3
# Gera o trecho automático de docs/HISTORICO.md a partir do git log (sem IA).
# Só reescreve o que está entre <!-- auto:inicio --> e <!-- auto:fim -->; o resto é texto manual e fica intacto.
# Versão detectada no assunto do commit: "(v1.2.3)", "release: 1.2.3", "app 1.2.3:", "bump v1.2.3".
# Commits sem versão entram na próxima versão lançada (PRODUTO_UNICO) ou em "Sem versão" (repo com vários produtos).
import os, re, subprocess, sys

PRODUTO_UNICO = True   # True: um produto só (Radio). False: vários produtos (Automações TASY + extensões).
INI, FIM = "<!-- auto:inicio -->", "<!-- auto:fim -->"
RAIZ = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
ARQ = os.path.join(RAIZ, "docs", "HISTORICO.md")
PULA = re.compile(r"^chore: historico|^Merge\b", re.I)


def versao(assunto):
    """Devolve (produto, versão) ou None."""
    m = re.search(r"Automações TASY (\d+\.\d+\.\d+)", assunto)
    if m:
        return "Automações TASY", m.group(1)
    if PRODUTO_UNICO:
        m = re.search(r"\bv?(\d+\.\d+\.\d+)\b", assunto)
        return ("", m.group(1)) if m else None
    m = re.match(r"^\w+\(([^)]+)\):.*\(v(\d+\.\d+(?:\.\d+)?)\)", assunto)
    return (m.group(1), m.group(2)) if m else None


def commits():
    saida = subprocess.run(
        ["git", "log", "--no-merges", "--reverse", "--date=format:%d/%m/%Y", "--format=%h%x1f%ad%x1f%s"],
        cwd=RAIZ, capture_output=True, text=True, encoding="utf-8", check=True).stdout
    for linha in saida.splitlines():
        h, data, assunto = linha.split("\x1f", 2)
        if not PULA.search(assunto):
            yield data, assunto.strip()


def gerar():
    grupos, ordem, pend, sem = {}, [], [], []
    for data, assunto in commits():
        v = versao(assunto)
        if v is None:
            (pend if PRODUTO_UNICO else sem).append((data, assunto))
            continue
        if v not in grupos:
            grupos[v] = {"data": data, "itens": []}
            ordem.append(v)
        g = grupos[v]
        g["data"] = data
        g["itens"] += pend + [(data, assunto)]
        pend = []
        if v in ordem:
            ordem.remove(v)
            ordem.append(v)
    out = ["## Histórico automático (gerado do git log por scripts/historico.py; não edite entre os marcadores)", ""]
    if pend:
        out += ["### Não lançado", ""] + ["- %s" % a for _, a in reversed(pend)] + [""]
    for v in reversed(ordem):
        g = grupos[v]
        nome = ("%s %s" % v).strip()
        out += ["### %s — %s" % (nome, g["data"]), ""]
        out += ["- %s" % a for _, a in reversed(g["itens"])] + [""]
    if sem:
        out += ["### Sem versão no assunto", ""] + ["- %s — %s" % (d, a) for d, a in reversed(sem)] + [""]
    return "\n".join(out).rstrip() + "\n"


def main():
    bloco = "%s\n%s%s" % (INI, gerar(), FIM)
    atual = ""
    if os.path.exists(ARQ):
        with open(ARQ, encoding="utf-8") as f:
            atual = f.read()
    if INI in atual and FIM in atual:
        a, resto = atual.split(INI, 1)
        _, c = resto.split(FIM, 1)
        novo = a + bloco + c
    else:
        novo = bloco + "\n\n" + atual
    if novo != atual:
        os.makedirs(os.path.dirname(ARQ), exist_ok=True)
        with open(ARQ, "w", encoding="utf-8", newline="\n") as f:
            f.write(novo)
        print("HISTORICO.md atualizado")
    else:
        print("sem mudanças")


if __name__ == "__main__":
    sys.exit(main())
