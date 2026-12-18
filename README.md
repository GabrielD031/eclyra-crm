# Eclyra CRM — CRM de captação local

CRM para Windows que roda **somente no próprio computador**, sem servidor na internet.
Criei para ajudar uma pessoa próxima a organizar a captação de clientes no dia a dia: quem precisa de retorno hoje, quais propostas estão abertas e quais vendas foram fechadas.

![Tela de pendências do Eclyra CRM](docs/tela-pendencias.png)

## ✨ Funcionalidades

- **Cadastro de clientes** com origem da captação (Google, Instagram, Facebook, indicação…)
- **Quadro de pendências** que calcula sozinho quando cada cliente precisa de retorno, de acordo com o status
- **Funil de status**: aguardando → apresentação → reunião → proposta → venda ou encerramento
- **Vendas concluídas** com filtros e **painel** com resumo
- **Histórico** de valores de proposta e observações por cliente
- **Exportação CSV** e botão para abrir conversa no **WhatsApp** (só link, sem envio automático)
- **Instalador** com atalho na área de trabalho

## 🛠️ Tecnologias

| Camada | Tecnologia |
|---|---|
| Back-end | Python 3.10+ (somente biblioteca padrão: `http.server`, `sqlite3`) |
| Banco de dados | SQLite |
| Front-end | HTML, CSS e JavaScript puro |
| Instalação | PowerShell |
| Testes | `unittest` |

## 💡 O que aprendi

- Criar um **servidor HTTP com rotas** sem framework, entendendo o que um framework faz por baixo
- Modelar um banco **SQLite** e escrever **migrações** sem perder os dados já em uso
- Transformar regras de negócio (prazos de follow-up) em código **testado automaticamente**
- Cuidar de **dados pessoais (LGPD)**: nada de banco, log ou exportação no repositório

## ▶️ Como rodar

1. Instale o Python 3.10 ou mais novo (marque *Add python.exe to PATH*).
2. Dê duplo clique em `instalar.bat`.
3. Abra pelo ícone **ECLYRA Technologies** na área de trabalho.

Para atualizar, repita o passo 2 com o CRM fechado. Os dados não são sobrescritos.

### Dados e backup

Os clientes ficam em `%USERPROFILE%\CRM-Captacao\dados\`, fora deste projeto. Para fazer backup, feche o CRM e copie essa pasta para um local seguro.

> **LGPD:** nunca envie ao GitHub o banco (`*.db`), logs, planilhas exportadas ou capturas de tela com dados de clientes. O `.gitignore` bloqueia os formatos mais comuns, mas não bloqueia imagens: confira com `git status` antes de cada envio.

## 🧪 Testes

```bash
python -m unittest discover -s testes
```

## 📁 Estrutura

| Caminho | Conteúdo |
|---|---|
| `crm/server.py` | Servidor local, banco SQLite e regras de prazo |
| `crm/static/` | Telas (HTML, CSS, JavaScript) e logotipo |
| `instalar.ps1`, `instalar.bat` | Instalação e atalho |
| `marca/` | Artes originais e gerador de ícones (precisa de `pip install pillow`) |
| `testes/` | Testes das regras |
| `docs/` | Imagens do README (sem dados de clientes) |

---

Feito por [Gabriel Augusto](https://www.linkedin.com/in/gabrield031-dev/).
