# ECLYRA Technologies — CRM de captação

App local para Windows: Python (só biblioteca padrão) + SQLite + HTML/JS puro.
O usuário fala português; responda e escreva a interface em português.

## Regras de negócio (decididas pelo usuário — não mudar sem perguntar)
- Cadastro: nome obrigatório; CNPJ, telefone, e-mail opcionais; captação (Google, Instagram,
  Facebook, Indicação, Cliente entrou em contato); entra como "Aguardando".
- Prazos do quadro de pendências:
  - Aguardando: 1 dia
  - Apresentação enviada: 3 dias -> nova tentativa; após a 2ª tentativa, 4 dias -> encerramento
  - Agendar reunião, Aguardando proposta, Proposta enviada, Revisão de proposta: 1 dia
  - Reunião agendada: 1 dia antes (data e hora obrigatórias)
  - Proposta negada: encerramento imediato
  - Proposta aceita: venda concluída (aba própria com filtros)
  - Após o encerramento: status "Contato encerrado" (pode ser reativado)
- Extras aprovados: histórico de valores da proposta, exportar CSV, painel, botão WhatsApp.
- WhatsApp: apenas link (`whatsapp://send` ou WhatsApp Web), sem API e sem envio automático.

## Cuidados técnicos
- LGPD: nunca versionar `dados/`, bancos, logs ou exportações. Testes só com dados fictícios
  e com `CRM_DATA_DIR` apontando para uma pasta temporária.
- Mudou o esquema do banco? `CREATE TABLE IF NOT EXISTS` não adiciona colunas:
  escreva a migração em `init_db()` para não quebrar o banco já em uso.
- Instalação em `%USERPROFILE%\CRM-Captacao`, não em AppData: o app Claude da Microsoft Store
  redireciona gravações em AppData e o atalho deixa de funcionar.
- Para testar o atalho como o usuário, use `explorer.exe "<atalho.lnk>"`.
- O ícone do atalho tem nome derivado do conteúdo (cache de ícones do Windows). Manter assim.
- `CRM_SIMULAR_WHATSAPP=1` evita abrir o WhatsApp em testes; `--sem-janela` não abre a janela.

## Verificar
    python -m unittest discover -s testes
