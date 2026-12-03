#!/usr/bin/env python3
"""Servidor local SÓ-LEITURA das imagens e notas do repo de dados (1.79, cota do GitHub).

Serve <repo>/imagens/ e <repo>/notas/ em http://127.0.0.1:8765 (só loopback), com CORS para o app e o cabeçalho
Access-Control-Allow-Private-Network (Chrome: página https chamando 127.0.0.1). A cada 2 min faz `git pull --ff-only`
(protocolo git: fora da cota da API REST). O app detecta em 300 ms (/saude); se não responder, ignora em silêncio.

Uso: python scripts/servidor_local.py [pasta-do-repo-de-dados] [porta]
Padrão da pasta: ~/banco-cbr-app. Só stdlib, nada pago. Iniciar com o Windows: scripts/servidor_local.cmd (atalho na pasta Inicializar).
"""
import mimetypes, os, subprocess, sys, threading, time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import unquote, urlsplit

ORIGENS = {"https://arturaragao.github.io", "http://localhost", "http://127.0.0.1"}
PASTAS = ("imagens", "notas")
INTERVALO_PULL = 120


def resolve(base, caminho):
    """Caminho dentro de imagens/ ou notas/; None se fora (path traversal) ou inexistente."""
    partes = [p for p in unquote(urlsplit(caminho).path).split("/") if p]
    if len(partes) < 2 or partes[0] not in PASTAS or any(p in (".", "..") or "\\" in p or ":" in p for p in partes):
        return None
    alvo = os.path.realpath(os.path.join(base, *partes))
    raiz = os.path.realpath(os.path.join(base, partes[0]))
    if os.path.commonpath([alvo, raiz]) != raiz or not os.path.isfile(alvo):
        return None
    return alvo


def fazer_handler(base):
    class H(BaseHTTPRequestHandler):
        def _cors(self):
            origem = self.headers.get("Origin", "")
            if origem in ORIGENS or origem.startswith(("http://localhost:", "http://127.0.0.1:")):
                self.send_header("Access-Control-Allow-Origin", origem)
                self.send_header("Vary", "Origin")
            self.send_header("Access-Control-Allow-Private-Network", "true")
            self.send_header("Access-Control-Allow-Methods", "GET, OPTIONS")
            self.send_header("Access-Control-Allow-Headers", "*")

        def do_OPTIONS(self):
            self.send_response(204); self._cors(); self.send_header("Content-Length", "0"); self.end_headers()

        def do_GET(self):
            if urlsplit(self.path).path == "/saude":
                dados = b"ok"; tipo = "text/plain"
            else:
                alvo = resolve(base, self.path)
                if not alvo:
                    self.send_response(404); self._cors(); self.send_header("Content-Length", "0"); self.end_headers(); return
                with open(alvo, "rb") as f:
                    dados = f.read()
                tipo = mimetypes.guess_type(alvo)[0] or "application/octet-stream"
            self.send_response(200); self._cors()
            self.send_header("Content-Type", tipo); self.send_header("Content-Length", str(len(dados)))
            self.send_header("Cache-Control", "no-store"); self.end_headers(); self.wfile.write(dados)

        def _recusa(self):
            self.send_response(405); self._cors(); self.send_header("Content-Length", "0"); self.end_headers()
        do_POST = do_PUT = do_DELETE = do_PATCH = _recusa

        def log_message(self, *a):
            pass
    return H


def puxar_sempre(base):
    while True:
        try:
            subprocess.run(["git", "-C", base, "pull", "--ff-only", "--quiet"], timeout=90, capture_output=True,
                           creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
        except Exception:
            pass
        time.sleep(INTERVALO_PULL)


def main():
    base = os.path.abspath(sys.argv[1] if len(sys.argv) > 1 else os.path.expanduser("~/banco-cbr-app"))
    porta = int(sys.argv[2]) if len(sys.argv) > 2 else 8765
    if not os.path.isdir(base):
        sys.exit("Pasta do repo de dados não encontrada: " + base)
    threading.Thread(target=puxar_sempre, args=(base,), daemon=True).start()
    ThreadingHTTPServer(("127.0.0.1", porta), fazer_handler(base)).serve_forever()


if __name__ == "__main__":
    main()
