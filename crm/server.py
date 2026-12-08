"""ECLYRA Technologies — CRM de captação (servidor local).

Roda só neste computador (127.0.0.1), guarda tudo em um arquivo SQLite
(dados/crm.db) e abre a interface numa janela própria do Edge/Chrome.
Fecha sozinho quando a janela é fechada.
"""
import json
import logging
import os
import re
import sqlite3
import subprocess
import sys
import threading
import time
import unicodedata
import webbrowser
from contextlib import contextmanager
from datetime import date, datetime, timedelta
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, quote, urlencode, urlparse
from urllib.request import urlopen

APP_DIR = os.path.dirname(os.path.abspath(__file__))
STATIC_DIR = os.path.join(APP_DIR, "static")
DATA_DIR = os.environ.get("CRM_DATA_DIR") or os.path.join(APP_DIR, "dados")
os.makedirs(DATA_DIR, exist_ok=True)
DB_PATH = os.path.join(DATA_DIR, "crm.db")
PORTA_PADRAO = int(os.environ.get("CRM_PORTA", "8765"))

logging.basicConfig(
    filename=os.path.join(DATA_DIR, "crm.log"),
    level=logging.INFO,
    format="%(asctime)s %(levelname)s %(message)s",
)

STATUS = [
    "Aguardando",
    "Apresentação enviada",
    "Agendar reunião",
    "Reunião agendada",
    "Aguardando proposta",
    "Proposta enviada",
    "Revisão de proposta",
    "Proposta negada",
    "Proposta aceita",
    "Contato encerrado",
]
FINAIS = {"Proposta aceita", "Contato encerrado"}
CAPTACAO = ["Google", "Instagram", "Facebook", "Indicação", "Cliente entrou em contato"]
MENSAGENS_PADRAO = {
    "apresentacao": "Olá, {nome}! Tudo bem? Conforme conversamos, segue a nossa apresentação. "
                    "Fico à disposição para tirar qualquer dúvida!",
    "tentativa": "Olá, {nome}! Tudo bem? Passando para saber se conseguiu ver a apresentação que enviei. "
                 "Posso te ajudar com alguma dúvida?",
    "agendar": "Olá, {nome}! Que tal marcarmos uma conversa rápida para eu entender melhor a sua necessidade? "
               "Qual dia e horário ficam melhores para você?",
    "reuniao": "Olá, {nome}! Passando para confirmar nossa reunião em {reuniao}. Até lá!",
    "retorno": "Olá, {nome}! Tudo bem? Conseguiu analisar a proposta que enviei? "
               "Fico à disposição para ajustar o que for preciso.",
    "encerramento": "Olá, {nome}! Tudo bem? Como não tivemos retorno, vou encerrar nosso contato "
                    "por aqui para não incomodar. Se em algum momento fizer sentido retomarmos, "
                    "é só me chamar. Obrigado pela atenção!",
}

ULTIMO_PING = 0.0   # última vez que uma janela do CRM deu sinal de vida
FECHANDO_EM = 0.0   # última vez que uma janela avisou que estava fechando


class ErroUsuario(Exception):
    """Erro de validação mostrado ao usuário."""


# ---------------------------------------------------------------- utilidades
def agora():
    return datetime.now().strftime("%Y-%m-%d %H:%M:%S")


def hoje():
    return date.today()


def para_data(s):
    if not s:
        return None
    try:
        return date.fromisoformat(str(s)[:10])
    except ValueError:
        return None


def norm(s):
    if s is None:
        return ""
    s = unicodedata.normalize("NFKD", str(s))
    return "".join(ch for ch in s if not unicodedata.combining(ch)).lower().strip()


def so_digitos(s):
    return re.sub(r"\D", "", s or "")


def brl(v):
    if v is None:
        return "—"
    txt = f"{v:,.2f}".replace(",", "X").replace(".", ",").replace("X", ".")
    return f"R$ {txt}"


# ---------------------------------------------------------------- banco
@contextmanager
def db():
    conn = sqlite3.connect(DB_PATH, timeout=10)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys = ON")
    conn.create_function("norm", 1, norm, deterministic=True)
    try:
        yield conn
        conn.commit()
    except Exception:
        conn.rollback()
        raise
    finally:
        conn.close()


def init_db():
    with db() as conn:
        conn.executescript(
            """
            PRAGMA journal_mode = WAL;
            CREATE TABLE IF NOT EXISTS clientes (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                nome TEXT NOT NULL,
                cnpj TEXT,
                telefone TEXT,
                email TEXT,
                captacao TEXT NOT NULL,
                data_inicio TEXT NOT NULL,
                status TEXT NOT NULL DEFAULT 'Aguardando',
                status_desde TEXT NOT NULL,
                tentativas INTEGER NOT NULL DEFAULT 0,
                ultima_tentativa TEXT,
                reuniao_em TEXT,
                valor_proposta REAL,
                data_venda TEXT,
                adiado_ate TEXT,
                criado_em TEXT NOT NULL,
                atualizado_em TEXT NOT NULL
            );
            CREATE TABLE IF NOT EXISTS observacoes (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                cliente_id INTEGER NOT NULL REFERENCES clientes(id) ON DELETE CASCADE,
                texto TEXT NOT NULL,
                criado_em TEXT NOT NULL
            );
            CREATE TABLE IF NOT EXISTS historico (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                cliente_id INTEGER NOT NULL REFERENCES clientes(id) ON DELETE CASCADE,
                descricao TEXT NOT NULL,
                criado_em TEXT NOT NULL
            );
            CREATE TABLE IF NOT EXISTS valores_proposta (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                cliente_id INTEGER NOT NULL REFERENCES clientes(id) ON DELETE CASCADE,
                valor REAL NOT NULL,
                criado_em TEXT NOT NULL
            );
            CREATE TABLE IF NOT EXISTS config (chave TEXT PRIMARY KEY, valor TEXT);
            CREATE INDEX IF NOT EXISTS ix_obs_cliente ON observacoes(cliente_id);
            CREATE INDEX IF NOT EXISTS ix_hist_cliente ON historico(cliente_id);
            CREATE INDEX IF NOT EXISTS ix_val_cliente ON valores_proposta(cliente_id);
            """
        )
        # Versão anterior guardava só a mensagem de encerramento com outro nome.
        conn.execute(
            "UPDATE OR IGNORE config SET chave = 'msg_encerramento' WHERE chave = 'template_encerramento'"
        )
        for k, v in MENSAGENS_PADRAO.items():
            conn.execute("INSERT OR IGNORE INTO config(chave, valor) VALUES (?, ?)", (f"msg_{k}", v))


def get_config(conn, chave):
    r = conn.execute("SELECT valor FROM config WHERE chave = ?", (chave,)).fetchone()
    return r["valor"] if r else None


def get_mensagens(conn):
    return {k: get_config(conn, f"msg_{k}") or v for k, v in MENSAGENS_PADRAO.items()}


def whatsapp_desktop_instalado():
    try:
        import winreg
        winreg.CloseKey(winreg.OpenKey(winreg.HKEY_CLASSES_ROOT, "whatsapp"))
        return True
    except OSError:
        return False


def telefone_whatsapp(tel):
    """Converte o telefone cadastrado para o formato internacional (55 + DDD + número)."""
    d = so_digitos(tel).lstrip("0")
    if d.startswith("55") and len(d) in (12, 13):
        return d
    if len(d) in (10, 11):
        return "55" + d
    return None


def registrar(conn, cliente_id, descricao):
    conn.execute(
        "INSERT INTO historico(cliente_id, descricao, criado_em) VALUES (?, ?, ?)",
        (cliente_id, descricao, agora()),
    )


def buscar_cliente(conn, cid):
    r = conn.execute("SELECT * FROM clientes WHERE id = ?", (cid,)).fetchone()
    if not r:
        raise ErroUsuario("Cliente não encontrado.")
    return dict(r)


# ---------------------------------------------------------------- regras de pendência
def calcular_pendencia(c, h):
    """Retorna a próxima pendência do cliente (ou None se o processo terminou).

    Regras:
      Aguardando             -> 1 dia após o cadastro: enviar apresentação
      Apresentação enviada   -> 3 dias sem resposta: nova tentativa;
                                após a 2ª tentativa, mais 4 dias: enviar encerramento
      Agendar reunião        -> 1 dia
      Reunião agendada       -> 1 dia antes da reunião
      Aguardando proposta    -> 1 dia
      Proposta enviada       -> 1 dia
      Revisão de proposta    -> 1 dia
      Proposta negada        -> imediato: enviar encerramento
      Proposta aceita / Contato encerrado -> sem pendência
    """
    st = c["status"]
    if st in FINAIS:
        return None
    base = para_data(c["status_desde"]) or h
    um = timedelta(days=1)

    if st == "Aguardando":
        tipo, acao, prazo = "apresentacao", "Enviar apresentação", base + um
    elif st == "Apresentação enviada":
        ult = max(base, para_data(c["ultima_tentativa"]) or base)
        if (c["tentativas"] or 0) <= 1:
            tipo, acao, prazo = "tentativa", "Fazer nova tentativa de contato", ult + timedelta(days=3)
        else:
            tipo, acao, prazo = "encerramento", "Sem resposta — enviar encerramento", ult + timedelta(days=4)
    elif st == "Proposta negada":
        tipo, acao, prazo = "encerramento", "Proposta negada — enviar encerramento", base
    elif st == "Agendar reunião":
        tipo, acao, prazo = "agendar", "Agendar a reunião", base + um
    elif st == "Reunião agendada":
        r = para_data(c["reuniao_em"])
        tipo = "reuniao"
        if not r:
            acao, prazo = "Informar data e horário da reunião", base
        else:
            prazo = r - um
            if h > r:
                acao = "Reunião já passou — atualizar status"
            elif h == r:
                acao = "Reunião é hoje"
            elif h == r - um:
                acao = "Reunião é amanhã"
            else:
                acao = "Reunião agendada"
    elif st == "Aguardando proposta":
        tipo, acao, prazo = "proposta", "Preparar e enviar a proposta", base + um
    elif st == "Proposta enviada":
        tipo, acao, prazo = "retorno", "Cobrar retorno da proposta", base + um
    elif st == "Revisão de proposta":
        tipo, acao, prazo = "revisao", "Enviar proposta revisada", base + um
    else:
        return None

    adiada = False
    adiado = para_data(c.get("adiado_ate"))
    if adiado and adiado > prazo:
        prazo, adiada = adiado, True

    return {
        "tipo": tipo,
        "acao": acao,
        "data": prazo.isoformat(),
        "dias_atraso": (h - prazo).days,
        "adiada": adiada,
    }


def com_pendencia(row, h=None):
    c = dict(row)
    c["pendencia"] = calcular_pendencia(c, h or hoje())
    return c


# ---------------------------------------------------------------- rotas
ROTAS = []


def rota(metodo, padrao):
    def dec(f):
        ROTAS.append((metodo, re.compile("^" + padrao + "$"), f))
        return f

    return dec


@rota("GET", "/api/ping")
def r_ping(conn, q, b):
    global ULTIMO_PING
    ULTIMO_PING = time.time()
    return {"ok": True, "app": "crm-captacao"}


@rota("POST", "/api/fechando")
def r_fechando(conn, q, b):
    global FECHANDO_EM
    FECHANDO_EM = time.time()
    logging.info("Janela avisou que está fechando")
    return {"ok": True}


@rota("GET", "/api/estado")
def r_estado(conn, q, b):
    # Consulta que NÃO conta como "janela aberta" (usada pelo ícone para ver se o CRM já está rodando).
    return {"app": "crm-captacao", "ultimo_ping": ULTIMO_PING}


@rota("GET", "/api/meta")
def r_meta(conn, q, b):
    return {"status": STATUS, "captacao": CAPTACAO, "hoje": hoje().isoformat()}


def validar_dados(b):
    nome = (b.get("nome") or "").strip()
    if not nome:
        raise ErroUsuario("O nome do cliente/loja é obrigatório.")
    captacao = b.get("captacao")
    if captacao not in CAPTACAO:
        raise ErroUsuario("Escolha como foi feita a captação.")
    data_inicio = b.get("data_inicio") or hoje().isoformat()
    if not para_data(data_inicio):
        raise ErroUsuario("Data de início inválida.")
    cnpj = so_digitos(b.get("cnpj"))
    if cnpj and len(cnpj) != 14:
        raise ErroUsuario("O CNPJ precisa ter 14 dígitos.")
    email = (b.get("email") or "").strip()
    if email and not re.match(r"^[^@\s]+@[^@\s]+\.[^@\s]+$", email):
        raise ErroUsuario("E-mail inválido.")
    return {
        "nome": nome,
        "cnpj": cnpj or None,
        "telefone": (b.get("telefone") or "").strip() or None,
        "email": email or None,
        "captacao": captacao,
        "data_inicio": data_inicio[:10],
    }


@rota("GET", "/api/clientes")
def r_listar(conn, q, b):
    termo = (q.get("q") or "").strip()
    campo = q.get("campo", "todos")
    status = q.get("status") or ""
    where, params = [], []
    if termo:
        dig = so_digitos(termo)
        if campo == "cnpj":
            if not dig:
                return []
            where.append("cnpj LIKE ?")
            params.append(f"%{dig}%")
        elif campo == "nome":
            where.append("norm(nome) LIKE ?")
            params.append(f"%{norm(termo)}%")
        else:
            cond = "norm(nome) LIKE ?"
            params.append(f"%{norm(termo)}%")
            if dig:
                cond += " OR cnpj LIKE ?"
                params.append(f"%{dig}%")
            where.append(f"({cond})")
    if status:
        where.append("status = ?")
        params.append(status)
    sql = "SELECT * FROM clientes"
    if where:
        sql += " WHERE " + " AND ".join(where)
    sql += " ORDER BY nome COLLATE NOCASE"
    h = hoje()
    return [com_pendencia(r, h) for r in conn.execute(sql, params)]


@rota("GET", "/api/duplicados")
def r_duplicados(conn, q, b):
    nome = norm(q.get("nome"))
    cnpj = so_digitos(q.get("cnpj"))
    ignorar = int(q.get("ignorar") or 0)
    rows = conn.execute(
        "SELECT id, nome, cnpj, status FROM clientes "
        "WHERE id != ? AND ((? != '' AND norm(nome) = ?) OR (? != '' AND cnpj = ?))",
        (ignorar, nome, nome, cnpj, cnpj),
    ).fetchall()
    return [dict(r) for r in rows]


@rota("POST", "/api/clientes")
def r_criar(conn, q, b):
    d = validar_dados(b)
    ts = agora()
    cur = conn.execute(
        "INSERT INTO clientes(nome, cnpj, telefone, email, captacao, data_inicio, status, "
        "status_desde, criado_em, atualizado_em) VALUES (?,?,?,?,?,?, 'Aguardando', ?, ?, ?)",
        (d["nome"], d["cnpj"], d["telefone"], d["email"], d["captacao"], d["data_inicio"],
         d["data_inicio"], ts, ts),
    )
    cid = cur.lastrowid
    registrar(conn, cid, f"Cliente cadastrado (captação: {d['captacao']}) — status Aguardando")
    obs = (b.get("observacao") or "").strip()
    if obs:
        conn.execute("INSERT INTO observacoes(cliente_id, texto, criado_em) VALUES (?,?,?)", (cid, obs, ts))
    return {"id": cid}


@rota("GET", r"/api/clientes/(\d+)")
def r_obter(conn, q, b, cid):
    c = com_pendencia(buscar_cliente(conn, int(cid)))
    obs = conn.execute(
        "SELECT * FROM observacoes WHERE cliente_id = ? ORDER BY criado_em DESC, id DESC", (cid,)
    ).fetchall()
    hist = conn.execute(
        "SELECT * FROM historico WHERE cliente_id = ? ORDER BY criado_em DESC, id DESC", (cid,)
    ).fetchall()
    vals = conn.execute(
        "SELECT * FROM valores_proposta WHERE cliente_id = ? ORDER BY criado_em DESC, id DESC", (cid,)
    ).fetchall()
    return {
        "cliente": c,
        "observacoes": [dict(r) for r in obs],
        "historico": [dict(r) for r in hist],
        "valores": [dict(r) for r in vals],
        "mensagens": get_mensagens(conn),
    }


@rota("PUT", r"/api/clientes/(\d+)")
def r_atualizar(conn, q, b, cid):
    buscar_cliente(conn, int(cid))
    d = validar_dados(b)
    conn.execute(
        "UPDATE clientes SET nome=?, cnpj=?, telefone=?, email=?, captacao=?, data_inicio=?, "
        "atualizado_em=? WHERE id=?",
        (d["nome"], d["cnpj"], d["telefone"], d["email"], d["captacao"], d["data_inicio"], agora(), cid),
    )
    registrar(conn, int(cid), "Dados cadastrais atualizados")
    return {"ok": True}


@rota("DELETE", r"/api/clientes/(\d+)")
def r_excluir(conn, q, b, cid):
    buscar_cliente(conn, int(cid))
    conn.execute("DELETE FROM clientes WHERE id = ?", (cid,))
    return {"ok": True}


def _salvar_valor(conn, c, valor):
    try:
        valor = round(float(valor), 2)
    except (TypeError, ValueError):
        raise ErroUsuario("Valor da proposta inválido.")
    if valor < 0:
        raise ErroUsuario("O valor da proposta não pode ser negativo.")
    if c["valor_proposta"] is not None and round(c["valor_proposta"], 2) == valor:
        return
    conn.execute(
        "INSERT INTO valores_proposta(cliente_id, valor, criado_em) VALUES (?,?,?)", (c["id"], valor, agora())
    )
    conn.execute("UPDATE clientes SET valor_proposta=?, atualizado_em=? WHERE id=?", (valor, agora(), c["id"]))
    if c["valor_proposta"] is None:
        registrar(conn, c["id"], f"Valor da proposta definido: {brl(valor)}")
    else:
        registrar(conn, c["id"], f"Valor da proposta: {brl(c['valor_proposta'])} → {brl(valor)}")
    c["valor_proposta"] = valor


@rota("POST", r"/api/clientes/(\d+)/status")
def r_status(conn, q, b, cid):
    c = buscar_cliente(conn, int(cid))
    novo = b.get("status")
    if novo not in STATUS:
        raise ErroUsuario("Status inválido.")
    antigo = c["status"]
    h = hoje().isoformat()
    ts = agora()

    reuniao_em = None
    if novo == "Reunião agendada":
        reuniao_em = (b.get("reuniao_em") or "").strip().replace("T", " ")[:16]
        if not re.match(r"^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$", reuniao_em):
            raise ErroUsuario("Informe a data e o horário da reunião.")
    elif novo == antigo:
        raise ErroUsuario(f"O cliente já está em “{novo}”.")

    if novo == "Proposta aceita" and b.get("valor") not in (None, ""):
        _salvar_valor(conn, c, b.get("valor"))

    campos = {
        "status": novo,
        "status_desde": h,
        "adiado_ate": None,
        "atualizado_em": ts,
        "reuniao_em": reuniao_em if novo == "Reunião agendada" else c["reuniao_em"],
        "data_venda": (b.get("data_venda") or h)[:10] if novo == "Proposta aceita" else None,
    }
    if novo == "Apresentação enviada" and antigo != novo:
        campos["tentativas"] = 1
        campos["ultima_tentativa"] = h
    sets = ", ".join(f"{k} = ?" for k in campos)
    conn.execute(f"UPDATE clientes SET {sets} WHERE id = ?", (*campos.values(), cid))

    if novo == antigo:
        dt = datetime.strptime(reuniao_em, "%Y-%m-%d %H:%M")
        registrar(conn, int(cid), f"Reunião reagendada para {dt:%d/%m/%Y às %H:%M}")
    else:
        desc = f"Status: {antigo} → {novo}"
        if reuniao_em:
            dt = datetime.strptime(reuniao_em, "%Y-%m-%d %H:%M")
            desc += f" ({dt:%d/%m/%Y às %H:%M})"
        if novo == "Proposta aceita":
            desc += " — venda concluída"
            if c["valor_proposta"] is not None:
                desc += f" ({brl(c['valor_proposta'])})"
        if antigo in FINAIS and novo not in FINAIS:
            desc += " — cliente reativado"
        registrar(conn, int(cid), desc)
    return {"ok": True}


@rota("POST", r"/api/clientes/(\d+)/tentativa")
def r_tentativa(conn, q, b, cid):
    c = buscar_cliente(conn, int(cid))
    n = (c["tentativas"] or 0) + 1
    conn.execute(
        "UPDATE clientes SET tentativas=?, ultima_tentativa=?, adiado_ate=NULL, atualizado_em=? WHERE id=?",
        (n, hoje().isoformat(), agora(), cid),
    )
    registrar(conn, int(cid), f"Tentativa de contato nº {n} registrada")
    return {"ok": True, "tentativas": n}


@rota("POST", r"/api/clientes/(\d+)/valor")
def r_valor(conn, q, b, cid):
    c = buscar_cliente(conn, int(cid))
    _salvar_valor(conn, c, b.get("valor"))
    return {"ok": True}


@rota("POST", r"/api/clientes/(\d+)/adiar")
def r_adiar(conn, q, b, cid):
    c = buscar_cliente(conn, int(cid))
    try:
        dias = int(b.get("dias"))
    except (TypeError, ValueError):
        raise ErroUsuario("Número de dias inválido.")
    if not 1 <= dias <= 60:
        raise ErroUsuario("Adie entre 1 e 60 dias.")
    ate = hoje() + timedelta(days=dias)
    conn.execute("UPDATE clientes SET adiado_ate=?, atualizado_em=? WHERE id=?", (ate.isoformat(), agora(), cid))
    registrar(conn, c["id"], f"Pendência adiada para {ate:%d/%m/%Y}")
    return {"ok": True}


@rota("POST", r"/api/clientes/(\d+)/observacoes")
def r_add_obs(conn, q, b, cid):
    buscar_cliente(conn, int(cid))
    texto = (b.get("texto") or "").strip()
    if not texto:
        raise ErroUsuario("Escreva a observação.")
    conn.execute("INSERT INTO observacoes(cliente_id, texto, criado_em) VALUES (?,?,?)", (cid, texto, agora()))
    return {"ok": True}


@rota("DELETE", r"/api/observacoes/(\d+)")
def r_del_obs(conn, q, b, oid):
    conn.execute("DELETE FROM observacoes WHERE id = ?", (oid,))
    return {"ok": True}


@rota("GET", "/api/pendencias")
def r_pendencias(conn, q, b):
    h = hoje()
    atuais, proximas = [], []
    rows = conn.execute(
        "SELECT * FROM clientes WHERE status NOT IN ('Proposta aceita', 'Contato encerrado')"
    ).fetchall()
    for r in rows:
        c = com_pendencia(r, h)
        p = c["pendencia"]
        if not p:
            continue
        if p["dias_atraso"] >= 0:
            atuais.append(c)
        elif p["dias_atraso"] >= -7:
            proximas.append(c)
    atuais.sort(key=lambda c: (-c["pendencia"]["dias_atraso"], c["nome"].lower()))
    proximas.sort(key=lambda c: (c["pendencia"]["data"], c["nome"].lower()))
    return {"hoje": h.isoformat(), "pendencias": atuais, "proximas": proximas}


@rota("GET", "/api/vendas")
def r_vendas(conn, q, b):
    where, params = ["status = 'Proposta aceita'"], []
    if q.get("de"):
        where.append("data_venda >= ?")
        params.append(q["de"])
    if q.get("ate"):
        where.append("data_venda <= ?")
        params.append(q["ate"])
    if q.get("canal"):
        where.append("captacao = ?")
        params.append(q["canal"])
    termo = (q.get("q") or "").strip()
    if termo:
        dig = so_digitos(termo)
        cond = "norm(nome) LIKE ?"
        params.append(f"%{norm(termo)}%")
        if dig:
            cond += " OR cnpj LIKE ?"
            params.append(f"%{dig}%")
        where.append(f"({cond})")
    rows = conn.execute(
        f"SELECT * FROM clientes WHERE {' AND '.join(where)} ORDER BY data_venda DESC, nome", params
    ).fetchall()
    vendas = [dict(r) for r in rows]
    total = sum(v["valor_proposta"] or 0 for v in vendas)
    return {"vendas": vendas, "total": total, "quantidade": len(vendas)}


@rota("GET", "/api/painel")
def r_painel(conn, q, b):
    rows = [dict(r) for r in conn.execute("SELECT * FROM clientes")]
    por_status = {s: 0 for s in STATUS}
    canais = {c: {"canal": c, "leads": 0, "vendas": 0, "valor": 0.0, "perdidos": 0} for c in CAPTACAO}
    em_negociacao = 0.0
    for c in rows:
        por_status[c["status"]] = por_status.get(c["status"], 0) + 1
        k = canais.setdefault(c["captacao"], {"canal": c["captacao"], "leads": 0, "vendas": 0, "valor": 0.0, "perdidos": 0})
        k["leads"] += 1
        if c["status"] == "Proposta aceita":
            k["vendas"] += 1
            k["valor"] += c["valor_proposta"] or 0
        elif c["status"] in ("Contato encerrado", "Proposta negada"):
            k["perdidos"] += 1
        if c["status"] in ("Proposta enviada", "Revisão de proposta"):
            em_negociacao += c["valor_proposta"] or 0

    h = hoje()
    meses = []
    ano, mes = h.year, h.month
    for _ in range(6):
        meses.append(f"{ano:04d}-{mes:02d}")
        mes -= 1
        if mes == 0:
            ano, mes = ano - 1, 12
    meses.reverse()
    por_mes = {m: {"mes": m, "vendas": 0, "valor": 0.0} for m in meses}
    for c in rows:
        if c["status"] == "Proposta aceita" and c["data_venda"] and c["data_venda"][:7] in por_mes:
            por_mes[c["data_venda"][:7]]["vendas"] += 1
            por_mes[c["data_venda"][:7]]["valor"] += c["valor_proposta"] or 0

    vendas = [c for c in rows if c["status"] == "Proposta aceita"]
    total = sum(c["valor_proposta"] or 0 for c in vendas)
    pend = sum(
        1 for c in rows if (p := calcular_pendencia(c, h)) and p["dias_atraso"] >= 0
    )
    return {
        "total_clientes": len(rows),
        "ativos": sum(1 for c in rows if c["status"] not in FINAIS and c["status"] != "Proposta negada"),
        "vendas": len(vendas),
        "total_vendido": total,
        "ticket_medio": total / len(vendas) if vendas else 0,
        "conversao": len(vendas) / len(rows) if rows else 0,
        "em_negociacao": em_negociacao,
        "pendencias": pend,
        "por_status": [{"status": s, "qtd": por_status.get(s, 0)} for s in STATUS],
        "por_canal": list(canais.values()),
        "por_mes": list(por_mes.values()),
    }


@rota("GET", "/api/config")
def r_get_config(conn, q, b):
    return {"mensagens": get_mensagens(conn), "whatsapp_desktop": whatsapp_desktop_instalado()}


@rota("PUT", "/api/config")
def r_put_config(conn, q, b):
    msgs = b.get("mensagens") or {}
    for k, v in msgs.items():
        if k not in MENSAGENS_PADRAO:
            continue
        v = (v or "").strip()
        if not v:
            raise ErroUsuario("Nenhuma mensagem pode ficar vazia.")
        conn.execute("INSERT OR REPLACE INTO config(chave, valor) VALUES (?, ?)", (f"msg_{k}", v))
    return {"ok": True}


@rota("POST", r"/api/clientes/(\d+)/whatsapp")
def r_whatsapp(conn, q, b, cid):
    """Abre a conversa no WhatsApp com a mensagem já escrita. Não envia nada:
    quem aperta Enviar é o usuário. Usa o link oficial, sem API e sem custo."""
    c = buscar_cliente(conn, int(cid))
    numero = telefone_whatsapp(c["telefone"])
    if not numero:
        raise ErroUsuario("Cadastre o telefone do cliente com DDD para abrir o WhatsApp.")
    texto = (b.get("texto") or "").strip()
    params = urlencode({"phone": numero, "text": texto}, quote_via=quote)
    if whatsapp_desktop_instalado():
        url, modo = f"whatsapp://send?{params}", "WhatsApp Desktop"
    else:
        url, modo = f"https://web.whatsapp.com/send?{params}", "WhatsApp Web"
    if not os.environ.get("CRM_SIMULAR_WHATSAPP"):  # a simulação é usada só em testes
        try:
            os.startfile(url)  # abre no programa padrão do Windows
        except OSError:
            logging.exception("Falha ao abrir o WhatsApp")
            raise ErroUsuario("Não foi possível abrir o WhatsApp neste computador.")
    registrar(conn, c["id"], f"Conversa aberta no {modo}" + (f": “{texto[:80]}{'…' if len(texto) > 80 else ''}”" if texto else ""))
    return {"ok": True, "modo": modo, "url": url}


# ---------------------------------------------------------------- HTTP
TIPOS = {
    ".html": "text/html; charset=utf-8",
    ".js": "application/javascript; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".ico": "image/x-icon",
    ".svg": "image/svg+xml",
    ".png": "image/png",
}


class Handler(BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def _enviar(self, codigo, corpo, tipo="application/json; charset=utf-8"):
        dados = corpo if isinstance(corpo, bytes) else json.dumps(corpo, ensure_ascii=False).encode("utf-8")
        self.send_response(codigo)
        self.send_header("Content-Type", tipo)
        self.send_header("Content-Length", str(len(dados)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.end_headers()
        self.wfile.write(dados)

    def _host_ok(self):
        # Protege contra "DNS rebinding": só aceita acesso local.
        host = (self.headers.get("Host") or "").split(":")[0]
        return host in ("127.0.0.1", "localhost")

    def _tratar(self, metodo):
        if not self._host_ok():
            return self._enviar(403, {"erro": "Acesso negado"})
        u = urlparse(self.path)
        if u.path.startswith("/api/"):
            for m, rx, f in ROTAS:
                mt = rx.match(u.path)
                if m == metodo and mt:
                    try:
                        tam = int(self.headers.get("Content-Length") or 0)
                        corpo = json.loads(self.rfile.read(tam) or b"{}") if tam else {}
                        q = {k: v[0] for k, v in parse_qs(u.query).items()}
                        with db() as conn:
                            res = f(conn, q, corpo, *mt.groups())
                        return self._enviar(200, res)
                    except ErroUsuario as e:
                        return self._enviar(400, {"erro": str(e)})
                    except Exception:
                        logging.exception("Erro em %s %s", metodo, u.path)
                        return self._enviar(500, {"erro": "Erro interno. Detalhes em dados/crm.log."})
            return self._enviar(404, {"erro": "Rota não encontrada"})
        if metodo != "GET":
            return self._enviar(405, {"erro": "Método não permitido"})
        return self._estatico(u.path)

    def _estatico(self, caminho):
        if caminho == "/favicon.ico":
            arq = os.path.join(APP_DIR, "crm.ico")
        else:
            rel = "index.html" if caminho in ("", "/") else caminho.lstrip("/")
            arq = os.path.normpath(os.path.join(STATIC_DIR, rel))
            if not arq.startswith(STATIC_DIR + os.sep):
                return self._enviar(403, {"erro": "Acesso negado"})
        if not os.path.isfile(arq):
            return self._enviar(404, {"erro": "Arquivo não encontrado"})
        with open(arq, "rb") as fh:
            dados = fh.read()
        tipo = TIPOS.get(os.path.splitext(arq)[1].lower(), "application/octet-stream")
        self._enviar(200, dados, tipo)

    def do_GET(self):
        self._tratar("GET")

    def do_POST(self):
        self._tratar("POST")

    def do_PUT(self):
        self._tratar("PUT")

    def do_DELETE(self):
        self._tratar("DELETE")


# ---------------------------------------------------------------- janela
def ja_rodando(porta):
    try:
        with urlopen(f"http://127.0.0.1:{porta}/api/estado", timeout=1.5) as r:
            return json.loads(r.read()).get("app") == "crm-captacao"
    except Exception:
        return False


def localizar_navegador():
    candidatos = []
    for base in (os.environ.get("ProgramFiles(x86)"), os.environ.get("ProgramFiles"), os.environ.get("LOCALAPPDATA")):
        if base:
            candidatos.append(os.path.join(base, "Microsoft", "Edge", "Application", "msedge.exe"))
            candidatos.append(os.path.join(base, "Google", "Chrome", "Application", "chrome.exe"))
    return next((c for c in candidatos if os.path.isfile(c)), None)


PERFIL_JANELA = os.path.join(DATA_DIR, "janela")


def abrir_janela(porta):
    url = f"http://127.0.0.1:{porta}/"
    nav = localizar_navegador()
    if not nav:
        webbrowser.open(url)
        return None
    return subprocess.Popen([
        nav,
        f"--app={url}",
        f"--user-data-dir={PERFIL_JANELA}",
        "--no-first-run",
        "--no-default-browser-check",
        "--disable-features=Translate",
        "--window-size=1400,900",
    ])


def encerrar_navegador_do_crm():
    """Fecha processos do Edge/Chrome que usam o perfil exclusivo do CRM
    (às vezes ficam presos em segundo plano e ignoram novas janelas)."""
    perfil = PERFIL_JANELA.replace("'", "''")
    cmd = (
        "Get-CimInstance Win32_Process | Where-Object { $_.Name -in 'msedge.exe','chrome.exe' -and "
        f"$_.CommandLine -like '*{perfil}*' }} | ForEach-Object {{ Stop-Process -Id $_.ProcessId -Force }}"
    )
    try:
        subprocess.run(["powershell", "-NoProfile", "-Command", cmd], timeout=20,
                       creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
    except Exception:
        logging.exception("Falha ao encerrar o navegador do CRM")


def garantir_janela(porta, ultimo_ping):
    """Abre a janela e confere se a tela realmente carregou (ela faz "ping").
    Se não carregar: reinicia o navegador do CRM e, em último caso, usa o navegador padrão."""
    def esperar(desde, segundos=12):
        fim = time.time() + segundos
        while time.time() < fim:
            if ultimo_ping() > desde:
                return True
            time.sleep(0.5)
        return False

    t0 = time.time()
    proc = abrir_janela(porta)
    if esperar(t0):
        return proc
    logging.warning("A janela não respondeu; reiniciando o navegador do CRM")
    encerrar_navegador_do_crm()
    time.sleep(1)
    t1 = time.time()
    proc = abrir_janela(porta)
    if esperar(t1):
        return proc
    logging.warning("Abrindo no navegador padrão")
    webbrowser.open(f"http://127.0.0.1:{porta}/")
    return None


def ping_remoto(porta):
    try:
        with urlopen(f"http://127.0.0.1:{porta}/api/estado", timeout=1.5) as r:
            return json.loads(r.read()).get("ultimo_ping", 0)
    except Exception:
        return 0


def abrir_em_instancia_existente(porta):
    logging.info("CRM já estava aberto; abrindo nova janela")
    garantir_janela(porta, lambda: ping_remoto(porta))


def main():
    sem_janela = "--sem-janela" in sys.argv
    porta = PORTA_PADRAO
    if ja_rodando(porta):
        return abrir_em_instancia_existente(porta)
    init_db()
    try:
        srv = ThreadingHTTPServer(("127.0.0.1", porta), Handler)
    except OSError:
        time.sleep(1)  # pode ser um duplo clique no ícone
        if ja_rodando(porta):
            return abrir_em_instancia_existente(porta)
        srv = ThreadingHTTPServer(("127.0.0.1", 0), Handler)  # porta ocupada por outro programa
        porta = srv.server_address[1]
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    logging.info("CRM iniciado na porta %s", porta)

    if sem_janela:
        try:
            while True:
                time.sleep(3600)
        except KeyboardInterrupt:
            pass
        srv.shutdown()
        return

    global ULTIMO_PING
    inicio_proc = time.time()
    proc = garantir_janela(porta, lambda: ULTIMO_PING)
    if not ULTIMO_PING:
        ULTIMO_PING = time.time()  # dá tempo para a tela do navegador padrão carregar
    while True:
        time.sleep(1)
        t = time.time()
        # Janela fechada: a tela avisa ao fechar. Espera 20 s caso outra janela continue aberta.
        if FECHANDO_EM and ULTIMO_PING < FECHANDO_EM and t - FECHANDO_EM > 20:
            break
        # O navegador do CRM terminou (todas as janelas dele foram fechadas).
        # Se terminou nos primeiros segundos, ele só repassou a janela para outro processo.
        if proc is not None and proc.poll() is not None:
            if t - inicio_proc > 8:
                break
            proc = None
        # Reservas, caso o aviso não chegue (janelas minimizadas fazem ping ao menos 1x por minuto).
        navegador_ativo = proc is not None and proc.poll() is None
        if t - ULTIMO_PING > (600 if navegador_ativo else 180):
            break
    logging.info("CRM encerrado")
    srv.shutdown()


def mostrar_erro(msg):
    try:
        import ctypes
        ctypes.windll.user32.MessageBoxW(None, msg, "ECLYRA Technologies", 0x10)
    except Exception:
        pass


if __name__ == "__main__":
    try:
        main()
    except Exception as e:
        logging.exception("Falha ao iniciar o CRM")
        mostrar_erro(f"Não foi possível abrir o CRM.\n\n{e}\n\nDetalhes em:\n{os.path.join(DATA_DIR, 'crm.log')}")
