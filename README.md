# ECLYRA Technologies — CRM de captação

CRM local para Windows. Roda somente no próprio computador, sem servidor na internet.

## Instalar (ou atualizar)

1. Instale o [Python](https://www.python.org/downloads/) 3.10 ou mais novo
   (marque **Add python.exe to PATH**).
2. Dê duplo clique em `instalar.bat`.
3. Abra pelo ícone **ECLYRA Technologies** na área de trabalho.

Atualizar é repetir o passo 2 com o CRM fechado. Os dados não são sobrescritos.

## Dados e backup

Os clientes ficam em `%USERPROFILE%\CRM-Captacao\dados\`, **fora deste projeto**.
Para fazer backup, feche o CRM e copie essa pasta para um local seguro.

## LGPD

**Nunca** envie ao GitHub o banco (`*.db`), logs, planilhas exportadas ou capturas
de tela com dados de clientes. O `.gitignore` bloqueia os formatos mais comuns,
mas não bloqueia imagens: confira antes de cada envio com `git status`.

## Testes

    python -m unittest discover -s testes

## Estrutura

| Caminho | Conteúdo |
|---|---|
| `crm/server.py` | Servidor local, banco SQLite e regras de prazo |
| `crm/static/` | Telas (HTML, CSS, JavaScript) e logotipo |
| `instalar.ps1`, `instalar.bat` | Instalação e atalho |
| `marca/` | Artes originais e gerador de ícones (precisa de `pip install pillow`) |
| `testes/` | Testes das regras |
