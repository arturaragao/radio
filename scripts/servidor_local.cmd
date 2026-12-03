@echo off
rem Radio 1.79: servidor local de imagens/notas (so leitura, so 127.0.0.1).
rem Para iniciar com o Windows: Win+R, shell:startup, e cole nesta pasta um atalho para este arquivo (botao direito > Mostrar mais opcoes > Enviar para > Area de trabalho, depois mova).
rem Opcional: servidor_local.cmd "C:\caminho\do\banco-cbr-app" 8765
start "" /min pythonw "%~dp0servidor_local.py" %*
