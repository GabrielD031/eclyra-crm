'use strict';

// ------------------------------------------------------------ constantes
const STATUS = [
  'Aguardando', 'Apresentação enviada', 'Agendar reunião', 'Reunião agendada',
  'Aguardando proposta', 'Proposta enviada', 'Revisão de proposta',
  'Proposta negada', 'Proposta aceita', 'Contato encerrado',
];
const CAPTACAO = ['Google', 'Instagram', 'Facebook', 'Indicação', 'Cliente entrou em contato'];
const COR = {
  'Aguardando': '#64748b', 'Apresentação enviada': '#0284c7', 'Agendar reunião': '#8b5cf6',
  'Reunião agendada': '#6d28d9', 'Aguardando proposta': '#d97706', 'Proposta enviada': '#ea580c',
  'Revisão de proposta': '#ca8a04', 'Proposta negada': '#dc2626', 'Proposta aceita': '#16a34a',
  'Contato encerrado': '#94a3b8',
};
const COLUNAS = [
  { tipo: 'apresentacao', titulo: 'Enviar apresentação' },
  { tipo: 'tentativa', titulo: 'Nova tentativa de contato' },
  { tipo: 'encerramento', titulo: 'Enviar encerramento' },
  { tipo: 'agendar', titulo: 'Agendar reunião' },
  { tipo: 'reuniao', titulo: 'Reuniões' },
  { tipo: 'proposta', titulo: 'Preparar proposta' },
  { tipo: 'retorno', titulo: 'Retorno da proposta' },
  { tipo: 'revisao', titulo: 'Proposta revisada' },
];

const MENSAGENS = [
  { k: 'apresentacao', t: 'Enviar apresentação' },
  { k: 'tentativa', t: 'Nova tentativa de contato' },
  { k: 'agendar', t: 'Agendar reunião' },
  { k: 'reuniao', t: 'Confirmar reunião' },
  { k: 'retorno', t: 'Cobrar retorno da proposta' },
  { k: 'encerramento', t: 'Encerramento de contato' },
];
// Qual mensagem sugerir para cada tipo de pendência
const MSG_POR_PENDENCIA = {
  apresentacao: 'apresentacao', tentativa: 'tentativa', agendar: 'agendar', reuniao: 'reuniao',
  retorno: 'retorno', revisao: 'retorno', encerramento: 'encerramento',
};
// Mensagens que contam como tentativa de contato
const MSG_TENTATIVA = new Set(['apresentacao', 'tentativa', 'agendar', 'retorno']);

const main = document.getElementById('main');

// ------------------------------------------------------------ utilidades
async function api(metodo, url, corpo) {
  const opts = { method: metodo, headers: {} };
  if (corpo !== undefined) {
    opts.headers['Content-Type'] = 'application/json';
    opts.body = JSON.stringify(corpo);
  }
  let r;
  try { r = await fetch(url, opts); }
  catch { throw new Error('Não foi possível falar com o CRM. Feche e abra pelo ícone novamente.'); }
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.erro || 'Erro inesperado.');
  return j;
}

const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmtData = iso => iso ? iso.slice(0, 10).split('-').reverse().join('/') : '—';
const fmtDataHora = iso => iso ? `${fmtData(iso)} ${iso.slice(11, 16)}` : '—';
const fmtReuniao = iso => iso ? `${fmtData(iso)} às ${iso.slice(11, 16)}` : '—';
const BRL = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });
const brl = v => v == null ? '—' : BRL.format(v);
const hojeISO = () => { const d = new Date(); d.setMinutes(d.getMinutes() - d.getTimezoneOffset()); return d.toISOString().slice(0, 10); };
const plural = (n, um, varios) => `${n} ${n === 1 ? um : varios}`;

function parseBRL(s) {
  s = String(s ?? '').replace(/[R$\s]/g, '');
  if (!s) return null;
  if (s.includes(',')) s = s.replace(/\./g, '').replace(',', '.');
  else if (/^\d{1,3}(\.\d{3})+$/.test(s)) s = s.replace(/\./g, '');
  const n = Number(s);
  return Number.isFinite(n) ? n : NaN;
}

const digitos = s => String(s ?? '').replace(/\D/g, '');
function fmtCNPJ(s) {
  const d = digitos(s).slice(0, 14);
  if (!d) return '';
  return d.replace(/^(\d{2})(\d)/, '$1.$2').replace(/^(\d{2})\.(\d{3})(\d)/, '$1.$2.$3')
    .replace(/\.(\d{3})(\d)/, '.$1/$2').replace(/(\d{4})(\d)/, '$1-$2');
}
function cnpjValido(s) {
  const c = digitos(s);
  if (c.length !== 14 || /^(\d)\1+$/.test(c)) return false;
  const dv = n => {
    const pesos = n === 12 ? [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2] : [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2];
    const soma = pesos.reduce((a, p, i) => a + p * Number(c[i]), 0);
    const r = soma % 11;
    return r < 2 ? 0 : 11 - r;
  };
  return dv(12) === Number(c[12]) && dv(13) === Number(c[13]);
}
function fmtTel(s) {
  const d = digitos(s).slice(0, 11);
  if (d.length <= 2) return d;
  if (d.length <= 6) return `(${d.slice(0, 2)}) ${d.slice(2)}`;
  if (d.length <= 10) return `(${d.slice(0, 2)}) ${d.slice(2, 6)}-${d.slice(6)}`;
  return `(${d.slice(0, 2)}) ${d.slice(2, 7)}-${d.slice(7)}`;
}

function preencherMensagem(texto, c) {
  return String(texto || '')
    .replaceAll('{nome}', c.nome)
    .replaceAll('{reuniao}', c.reuniao_em ? fmtReuniao(c.reuniao_em) : '[data da reunião]')
    .replaceAll('{valor}', c.valor_proposta != null ? brl(c.valor_proposta) : '[valor]');
}
const telValido = t => { const d = digitos(t).replace(/^0+/, ''); return d.length === 10 || d.length === 11 || (d.startsWith('55') && (d.length === 12 || d.length === 13)); };

const badge = st => `<span class="status" style="--c:${COR[st] || '#64748b'}">${esc(st)}</span>`;
function prazo(p) {
  if (!p) return '';
  if (p.dias_atraso > 0) return `<span class="prazo atraso">${plural(p.dias_atraso, 'dia', 'dias')} de atraso</span>`;
  if (p.dias_atraso === 0) return '<span class="prazo hoje">Hoje</span>';
  return `<span class="prazo futuro">${fmtData(p.data)}</span>`;
}

let toastTimer;
function toast(msg, erro = false) {
  const t = document.getElementById('toast');
  t.textContent = msg;
  t.className = 'vis' + (erro ? ' erro' : '');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { t.className = ''; }, erro ? 4500 : 2500);
}

function debounce(fn, ms = 220) {
  let t;
  return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); };
}

function baixarCSV(nome, cabecalho, linhas) {
  const cel = v => {
    v = v == null ? '' : String(v);
    return /[";\r\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v;
  };
  const txt = '﻿' + [cabecalho, ...linhas].map(l => l.map(cel).join(';')).join('\r\n');
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([txt], { type: 'text/csv;charset=utf-8' }));
  a.download = nome;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  toast('Arquivo salvo na pasta Downloads.');
}
const numCSV = v => v == null ? '' : v.toFixed(2).replace('.', ',');

// Liga máscaras de CNPJ/telefone dentro de um formulário
function ligarMascaras(raiz) {
  raiz.querySelectorAll('[data-mascara="cnpj"]').forEach(el => {
    const aviso = el.parentElement.querySelector('.aviso-campo');
    const checar = () => {
      el.value = fmtCNPJ(el.value);
      if (aviso) aviso.textContent = digitos(el.value).length === 14 && !cnpjValido(el.value) ? 'Atenção: este CNPJ parece inválido (dígitos verificadores não conferem).' : '';
    };
    el.addEventListener('input', checar);
    checar();
  });
  raiz.querySelectorAll('[data-mascara="tel"]').forEach(el => {
    el.addEventListener('input', () => { el.value = fmtTel(el.value); });
  });
}

// ------------------------------------------------------------ formulário de dados (cadastro e edição)
function camposDados(c = {}) {
  const cap = c.captacao || '';
  return `
  <div class="campos">
    <div class="largo">
      <label>Nome do cliente / loja <span class="obr">*</span></label>
      <input name="nome" required maxlength="200" value="${esc(c.nome)}" autocomplete="off">
    </div>
    <div>
      <label>CNPJ <span class="opc">(opcional)</span></label>
      <input name="cnpj" data-mascara="cnpj" placeholder="00.000.000/0000-00" value="${esc(fmtCNPJ(c.cnpj))}" autocomplete="off">
      <div class="aviso-campo"></div>
    </div>
    <div>
      <label>Data de início</label>
      <input name="data_inicio" type="date" value="${esc((c.data_inicio || hojeISO()).slice(0, 10))}">
    </div>
    <div>
      <label>Telefone <span class="opc">(opcional)</span></label>
      <input name="telefone" data-mascara="tel" placeholder="(00) 00000-0000" value="${esc(c.telefone)}" autocomplete="off">
    </div>
    <div>
      <label>E-mail <span class="opc">(opcional)</span></label>
      <input name="email" type="email" value="${esc(c.email)}" autocomplete="off">
    </div>
    <div class="largo">
      <label>Como foi feita a captação? <span class="obr">*</span></label>
      <div class="chips">
        ${CAPTACAO.map(o => `<label><input type="radio" name="captacao" value="${esc(o)}" ${o === cap ? 'checked' : ''}><span>${esc(o)}</span></label>`).join('')}
      </div>
    </div>
  </div>`;
}

function lerDados(form) {
  const f = new FormData(form);
  return {
    nome: (f.get('nome') || '').trim(),
    cnpj: digitos(f.get('cnpj')),
    telefone: (f.get('telefone') || '').trim(),
    email: (f.get('email') || '').trim(),
    data_inicio: f.get('data_inicio') || hojeISO(),
    captacao: f.get('captacao') || '',
  };
}

async function validarDados(d, ignorarId = 0) {
  if (!d.nome) throw new Error('O nome do cliente/loja é obrigatório.');
  if (!d.captacao) throw new Error('Escolha como foi feita a captação.');
  if (d.cnpj && d.cnpj.length !== 14) throw new Error('O CNPJ precisa ter 14 dígitos.');
  if (d.cnpj && !cnpjValido(d.cnpj) && !confirm('O CNPJ parece inválido. Salvar mesmo assim?')) return false;
  const dup = await api('GET', `/api/duplicados?nome=${encodeURIComponent(d.nome)}&cnpj=${d.cnpj}&ignorar=${ignorarId}`);
  if (dup.length) {
    const lista = dup.map(x => `• ${x.nome}${x.cnpj ? ' — ' + fmtCNPJ(x.cnpj) : ''} (${x.status})`).join('\n');
    if (!confirm(`Já existe cliente com o mesmo nome ou CNPJ:\n\n${lista}\n\nSalvar mesmo assim?`)) return false;
  }
  return true;
}

// ------------------------------------------------------------ telas
async function vPendencias() {
  const d = await api('GET', '/api/pendencias');
  atualizarContador(d.pendencias.length);
  const grupos = {};
  d.pendencias.forEach(c => { (grupos[c.pendencia.tipo] ||= []).push(c); });
  const hojeTxt = new Date().toLocaleDateString('pt-BR', { weekday: 'long', day: 'numeric', month: 'long' });

  const cartao = c => {
    let extra = '';
    if (c.pendencia.tipo === 'reuniao' && c.reuniao_em) extra = `<div class="extra">📅 ${fmtReuniao(c.reuniao_em)}</div>`;
    if (c.pendencia.tipo === 'tentativa' || (c.pendencia.tipo === 'encerramento' && c.status === 'Apresentação enviada')) extra = `<div class="extra">${plural(c.tentativas, 'tentativa', 'tentativas')} até agora</div>`;
    if (['retorno', 'revisao'].includes(c.pendencia.tipo) && c.valor_proposta != null) extra = `<div class="extra">Proposta: ${brl(c.valor_proposta)}</div>`;
    return `<a class="cartao" style="--c:${COR[c.status]}" href="#/cliente/${c.id}">
      <div class="nome">${esc(c.nome)}</div>
      <div class="acao">${esc(c.pendencia.acao)}</div>
      ${extra}
      <div class="rodape">${badge(c.status)}${prazo(c.pendencia)}</div>
    </a>`;
  };

  const colunas = COLUNAS.filter(col => grupos[col.tipo]).map(col => `
    <section class="coluna ${col.tipo}">
      <h2>${col.titulo} <span class="contador">${grupos[col.tipo].length}</span></h2>
      ${grupos[col.tipo].map(cartao).join('')}
    </section>`).join('');

  main.innerHTML = `
    <header class="topo">
      <div>
        <h1>Pendências</h1>
        <p class="sub">${esc(hojeTxt)} · ${d.pendencias.length ? plural(d.pendencias.length, 'pendência para hoje ou atrasada', 'pendências para hoje ou atrasadas') : 'tudo em dia'}</p>
      </div>
      <a class="btn primario" href="#/cadastro">＋ Novo cliente</a>
    </header>
    ${d.pendencias.length ? `<div class="quadro">${colunas}</div>` : '<div class="vazio">Nenhuma pendência para hoje. Bom trabalho! 🎉</div>'}
    <h2 class="secao">Próximos 7 dias</h2>
    ${d.proximas.length ? `
      <table class="tabela">
        <thead><tr><th>Quando</th><th>Cliente</th><th>O que fazer</th><th>Status</th></tr></thead>
        <tbody>${d.proximas.map(c => `
          <tr class="clicavel" data-id="${c.id}">
            <td>${fmtData(c.pendencia.data)}</td>
            <td><strong>${esc(c.nome)}</strong></td>
            <td>${esc(c.pendencia.acao)}${c.pendencia.tipo === 'reuniao' && c.reuniao_em ? ` — ${fmtReuniao(c.reuniao_em)}` : ''}</td>
            <td>${badge(c.status)}</td>
          </tr>`).join('')}
        </tbody>
      </table>` : '<div class="vazio">Nada programado para os próximos dias.</div>'}
  `;
  ligarLinhas();
}

function vCadastro() {
  main.innerHTML = `
    <header class="topo"><div><h1>Cadastrar cliente</h1><p class="sub">O cliente entra automaticamente com o status ${badge('Aguardando')}</p></div></header>
    <form class="bloco" id="f-cad" style="max-width:760px" novalidate>
      ${camposDados()}
      <div style="margin-top:14px">
        <label>Primeira observação <span class="opc">(opcional)</span></label>
        <textarea name="observacao" placeholder="Ex.: falou com o gerente, pediu material por WhatsApp…"></textarea>
      </div>
      <div class="acoes">
        <button class="btn primario" type="submit">Salvar cliente</button>
        <button class="btn" type="reset">Limpar</button>
      </div>
    </form>`;
  const form = document.getElementById('f-cad');
  ligarMascaras(form);
  form.nome.focus();
  form.addEventListener('submit', async e => {
    e.preventDefault();
    const btn = form.querySelector('[type=submit]');
    try {
      const d = lerDados(form);
      if (!(await validarDados(d))) return;
      d.observacao = form.observacao.value;
      btn.disabled = true;
      const r = await api('POST', '/api/clientes', d);
      toast('Cliente cadastrado!');
      location.hash = `#/cliente/${r.id}`;
    } catch (err) { toast(err.message, true); }
    finally { btn.disabled = false; }
  });
}

function vStatus() {
  main.innerHTML = `
    <header class="topo"><div><h1>Mudar status</h1><p class="sub">Encontre o cliente e clique nele para alterar o status.</p></div></header>
    <div class="bloco">
      <div class="seg">
        <label><input type="radio" name="campo" value="nome" checked><span>Por nome</span></label>
        <label><input type="radio" name="campo" value="cnpj"><span>Por CNPJ</span></label>
      </div>
      <input id="busca" placeholder="Digite o nome do cliente ou loja…" autocomplete="off">
    </div>
    <div id="resultados"></div>`;
  const busca = document.getElementById('busca');
  const res = document.getElementById('resultados');
  const campo = () => document.querySelector('input[name=campo]:checked').value;

  const buscar = debounce(async () => {
    const termo = busca.value.trim();
    if (!termo) { res.innerHTML = ''; return; }
    try {
      const lista = await api('GET', `/api/clientes?campo=${campo()}&q=${encodeURIComponent(termo)}`);
      res.innerHTML = lista.length ? tabelaClientes(lista, 'status') : '<div class="vazio">Nenhum cliente encontrado.</div>';
      ligarLinhas('status');
    } catch (err) { toast(err.message, true); }
  });
  busca.addEventListener('input', () => {
    if (campo() === 'cnpj') busca.value = fmtCNPJ(busca.value);
    buscar();
  });
  document.querySelectorAll('input[name=campo]').forEach(r => r.addEventListener('change', () => {
    busca.value = '';
    busca.placeholder = campo() === 'cnpj' ? 'Digite o CNPJ (pode ser só parte dele)…' : 'Digite o nome do cliente ou loja…';
    res.innerHTML = '';
    busca.focus();
  }));
  busca.focus();
}

function tabelaClientes(lista) {
  return `
    <table class="tabela">
      <thead><tr><th>Cliente</th><th>CNPJ</th><th>Captação</th><th>Início</th><th>Status</th><th>Próxima pendência</th></tr></thead>
      <tbody>${lista.map(c => `
        <tr class="clicavel" data-id="${c.id}">
          <td><strong>${esc(c.nome)}</strong></td>
          <td class="nowrap">${esc(fmtCNPJ(c.cnpj)) || '—'}</td>
          <td>${esc(c.captacao)}</td>
          <td class="nowrap">${fmtData(c.data_inicio)}</td>
          <td>${badge(c.status)}</td>
          <td>${c.pendencia ? `${esc(c.pendencia.acao)} · ${prazo(c.pendencia)}` : '—'}</td>
        </tr>`).join('')}
      </tbody>
    </table>`;
}

function ligarLinhas(foco) {
  main.querySelectorAll('tr.clicavel[data-id]').forEach(tr => {
    tr.addEventListener('click', () => { location.hash = `#/cliente/${tr.dataset.id}${foco ? '/' + foco : ''}`; });
  });
}

async function vClientes() {
  main.innerHTML = `
    <header class="topo"><div><h1>Todos os clientes</h1><p class="sub" id="cont"></p></div>
      <button class="btn" id="exp">⬇ Exportar para Excel</button></header>
    <div class="filtros">
      <div class="busca"><label>Buscar</label><input id="q" placeholder="Nome ou CNPJ" autocomplete="off"></div>
      <div><label>Status</label><select id="st"><option value="">Todos</option>${STATUS.map(s => `<option>${esc(s)}</option>`).join('')}</select></div>
    </div>
    <div id="lista"></div>`;
  let atual = [];
  const carregar = async () => {
    const q = document.getElementById('q').value.trim();
    const st = document.getElementById('st').value;
    atual = await api('GET', `/api/clientes?campo=todos&q=${encodeURIComponent(q)}&status=${encodeURIComponent(st)}`);
    document.getElementById('cont').textContent = plural(atual.length, 'cliente', 'clientes');
    document.getElementById('lista').innerHTML = atual.length ? tabelaClientes(atual) : '<div class="vazio">Nenhum cliente encontrado.</div>';
    ligarLinhas();
  };
  document.getElementById('q').addEventListener('input', debounce(() => carregar().catch(e => toast(e.message, true))));
  document.getElementById('st').addEventListener('change', () => carregar().catch(e => toast(e.message, true)));
  document.getElementById('exp').addEventListener('click', () => {
    baixarCSV(`clientes_${hojeISO()}.csv`,
      ['Cliente', 'CNPJ', 'Telefone', 'E-mail', 'Captação', 'Data de início', 'Status', 'Status desde', 'Tentativas', 'Reunião', 'Valor da proposta', 'Próxima pendência', 'Prazo'],
      atual.map(c => [c.nome, fmtCNPJ(c.cnpj), c.telefone, c.email, c.captacao, fmtData(c.data_inicio), c.status, fmtData(c.status_desde),
        c.tentativas, c.reuniao_em ? fmtReuniao(c.reuniao_em) : '', numCSV(c.valor_proposta), c.pendencia?.acao || '', c.pendencia ? fmtData(c.pendencia.data) : '']));
  });
  await carregar();
}

async function vVendas() {
  main.innerHTML = `
    <header class="topo"><div><h1>Vendas concluídas</h1><p class="sub">Clientes com proposta aceita.</p></div>
      <button class="btn" id="exp">⬇ Exportar para Excel</button></header>
    <div class="filtros">
      <div class="busca"><label>Buscar</label><input id="q" placeholder="Nome ou CNPJ" autocomplete="off"></div>
      <div><label>De</label><input type="date" id="de"></div>
      <div><label>Até</label><input type="date" id="ate"></div>
      <div><label>Captação</label><select id="canal"><option value="">Todas</option>${CAPTACAO.map(c => `<option>${esc(c)}</option>`).join('')}</select></div>
      <div style="min-width:0"><button class="btn" id="limpar">Limpar filtros</button></div>
    </div>
    <div class="kpis" id="resumo"></div>
    <div id="lista"></div>`;
  let atual = [];
  const v = id => document.getElementById(id).value;
  const carregar = async () => {
    const qs = new URLSearchParams({ q: v('q').trim(), de: v('de'), ate: v('ate'), canal: v('canal') });
    const d = await api('GET', `/api/vendas?${qs}`);
    atual = d.vendas;
    document.getElementById('resumo').innerHTML = `
      <div class="kpi"><div class="rot">Vendas</div><div class="val">${d.quantidade}</div></div>
      <div class="kpi"><div class="rot">Total vendido</div><div class="val">${brl(d.total)}</div></div>
      <div class="kpi"><div class="rot">Ticket médio</div><div class="val">${brl(d.quantidade ? d.total / d.quantidade : 0)}</div></div>`;
    document.getElementById('lista').innerHTML = atual.length ? `
      <table class="tabela">
        <thead><tr><th>Data da venda</th><th>Cliente</th><th>CNPJ</th><th>Captação</th><th>Início</th><th class="num">Valor</th></tr></thead>
        <tbody>${atual.map(c => `
          <tr class="clicavel" data-id="${c.id}">
            <td>${fmtData(c.data_venda)}</td>
            <td><strong>${esc(c.nome)}</strong></td>
            <td>${esc(fmtCNPJ(c.cnpj)) || '—'}</td>
            <td>${esc(c.captacao)}</td>
            <td>${fmtData(c.data_inicio)}</td>
            <td class="num">${brl(c.valor_proposta)}</td>
          </tr>`).join('')}
        </tbody>
      </table>` : '<div class="vazio">Nenhuma venda encontrada com esses filtros.</div>';
    ligarLinhas();
  };
  const recarregar = () => carregar().catch(e => toast(e.message, true));
  document.getElementById('q').addEventListener('input', debounce(recarregar));
  ['de', 'ate', 'canal'].forEach(id => document.getElementById(id).addEventListener('change', recarregar));
  document.getElementById('limpar').addEventListener('click', () => {
    ['q', 'de', 'ate', 'canal'].forEach(id => { document.getElementById(id).value = ''; });
    recarregar();
  });
  document.getElementById('exp').addEventListener('click', () => {
    baixarCSV(`vendas_${hojeISO()}.csv`,
      ['Data da venda', 'Cliente', 'CNPJ', 'Telefone', 'E-mail', 'Captação', 'Data de início', 'Valor'],
      atual.map(c => [fmtData(c.data_venda), c.nome, fmtCNPJ(c.cnpj), c.telefone, c.email, c.captacao, fmtData(c.data_inicio), numCSV(c.valor_proposta)]));
  });
  await carregar();
}

async function vPainel() {
  const d = await api('GET', '/api/painel');
  const maxSt = Math.max(1, ...d.por_status.map(s => s.qtd));
  const maxMes = Math.max(1, ...d.por_mes.map(m => m.valor));
  const nomeMes = m => { const [a, mm] = m.split('-'); return new Date(+a, +mm - 1, 1).toLocaleDateString('pt-BR', { month: 'short', year: '2-digit' }); };
  const pct = x => `${(x * 100).toFixed(0)}%`;
  main.innerHTML = `
    <header class="topo"><div><h1>Painel</h1><p class="sub">Visão geral da captação e das vendas.</p></div></header>
    <div class="kpis">
      <div class="kpi"><div class="rot">Clientes cadastrados</div><div class="val">${d.total_clientes}</div></div>
      <div class="kpi"><div class="rot">Em andamento</div><div class="val">${d.ativos}</div></div>
      <div class="kpi"><div class="rot">Pendências hoje</div><div class="val">${d.pendencias}</div></div>
      <div class="kpi"><div class="rot">Vendas concluídas</div><div class="val">${d.vendas}</div></div>
      <div class="kpi"><div class="rot">Taxa de conversão</div><div class="val">${pct(d.conversao)}</div></div>
      <div class="kpi"><div class="rot">Total vendido</div><div class="val">${brl(d.total_vendido)}</div></div>
      <div class="kpi"><div class="rot">Ticket médio</div><div class="val">${brl(d.ticket_medio)}</div></div>
      <div class="kpi"><div class="rot">Propostas em negociação</div><div class="val">${brl(d.em_negociacao)}</div></div>
    </div>
    <div class="grade2">
      <section class="bloco barras">
        <h2>Clientes por status</h2>
        ${d.por_status.map(s => `
          <div class="item"><span>${esc(s.status)}</span>
            <div class="trilho"><div class="barra" style="--c:${COR[s.status]};width:${(s.qtd / maxSt) * 100}%"></div></div>
            <span class="num">${s.qtd}</span></div>`).join('')}
      </section>
      <section class="bloco barras">
        <h2>Vendas nos últimos 6 meses</h2>
        ${d.por_mes.map(m => `
          <div class="item"><span>${esc(nomeMes(m.mes))} · ${plural(m.vendas, 'venda', 'vendas')}</span>
            <div class="trilho"><div class="barra" style="--c:#16a34a;width:${(m.valor / maxMes) * 100}%"></div></div>
            <span class="num">${m.valor ? BRL.format(m.valor).replace(/,\d\d$/, '') : '—'}</span></div>`).join('')}
      </section>
    </div>
    <section class="bloco rolagem">
      <h2>Resultado por canal de captação</h2>
      <table class="tabela">
        <thead><tr><th>Canal</th><th class="num">Clientes</th><th class="num">Vendas</th><th class="num">Perdidos</th><th class="num">Conversão</th><th class="num">Total vendido</th></tr></thead>
        <tbody>${d.por_canal.map(c => `
          <tr><td>${esc(c.canal)}</td><td class="num">${c.leads}</td><td class="num">${c.vendas}</td><td class="num">${c.perdidos}</td>
            <td class="num">${c.leads ? pct(c.vendas / c.leads) : '—'}</td><td class="num">${brl(c.valor)}</td></tr>`).join('')}
        </tbody>
      </table>
    </section>`;
}

async function vConfig() {
  const d = await api('GET', '/api/config');
  main.innerHTML = `
    <header class="topo"><div><h1>Configurações</h1></div></header>
    <form class="bloco" id="f-cfg" style="max-width:760px">
      <h2>Mensagens prontas do WhatsApp</h2>
      <p class="dica" style="margin:0 0 4px">
        O botão do WhatsApp na ficha do cliente abre a conversa no
        <strong>${d.whatsapp_desktop ? 'WhatsApp Desktop' : 'WhatsApp Web (no seu navegador padrão)'}</strong>
        com a mensagem já escrita. Você confere e aperta Enviar. Sem API e sem custo.
      </p>
      <p class="dica" style="margin:0 0 14px">Use <code>{nome}</code> para o nome do cliente, <code>{reuniao}</code> para a data e hora da reunião e <code>{valor}</code> para o valor da proposta.</p>
      ${MENSAGENS.map(m => `
        <div style="margin-bottom:14px">
          <label>${esc(m.t)}</label>
          <textarea name="${m.k}" rows="3">${esc(d.mensagens[m.k])}</textarea>
        </div>`).join('')}
      <div class="acoes"><button class="btn primario">Salvar mensagens</button></div>
    </form>
    <section class="bloco" style="max-width:760px">
      <h2>Seus dados</h2>
      <p class="dica" style="margin:0">Tudo fica salvo somente neste computador, no arquivo <code>CRM-Captacao\\dados\\crm.db</code>, dentro da sua pasta de usuário. Para fazer backup, copie esse arquivo (com o CRM fechado).</p>
    </section>`;
  document.getElementById('f-cfg').addEventListener('submit', async e => {
    e.preventDefault();
    try {
      const mensagens = {};
      MENSAGENS.forEach(m => { mensagens[m.k] = e.target[m.k].value; });
      await api('PUT', '/api/config', { mensagens });
      toast('Mensagens salvas.');
    } catch (err) { toast(err.message, true); }
  });
}

// ------------------------------------------------------------ ficha do cliente
async function vCliente(id, foco) {
  const d = await api('GET', `/api/clientes/${id}`);
  const c = d.cliente;
  const p = c.pendencia;
  const [rData, rHora] = c.reuniao_em ? [c.reuniao_em.slice(0, 10), c.reuniao_em.slice(11, 16)] : ['', ''];
  const msgEnc = preencherMensagem(d.mensagens.encerramento, c);
  const temTel = telValido(c.telefone);
  const msgSugerida = (p && MSG_POR_PENDENCIA[p.tipo]) || (c.status === 'Aguardando' ? 'apresentacao' : 'tentativa');

  let alerta = '';
  if (p) {
    const cls = p.dias_atraso > 0 ? 'atraso' : p.dias_atraso === 0 ? 'hoje' : '';
    let botoes = '';
    let corpo = '';
    const chaveWhats = MSG_POR_PENDENCIA[p.tipo];
    if (chaveWhats && temTel) botoes += `<button class="btn whats" data-whats="${chaveWhats}">💬 Abrir no WhatsApp</button>`;
    if (p.tipo === 'encerramento') {
      corpo = `<div class="msg" id="msg-enc">${esc(msgEnc)}</div>`;
      botoes += '<button class="btn" data-acao="copiar">📋 Copiar mensagem</button>';
      botoes += '<button class="btn sucesso" data-acao="encerrar">✓ Encerramento enviado</button>';
    }
    if (p.tipo === 'tentativa') botoes += '<button class="btn primario" data-acao="tentativa">＋ Registrar nova tentativa</button>';
    if (p.tipo === 'reuniao' && c.reuniao_em) corpo = `<div style="margin-top:6px">📅 Reunião marcada para <strong>${fmtReuniao(c.reuniao_em)}</strong></div>`;
    if (p.dias_atraso >= -1) {
      botoes += `<span class="dica" style="margin:0 0 0 auto">Adiar:</span>
        <button class="btn peq" data-adiar="1">1 dia</button>
        <button class="btn peq" data-adiar="3">3 dias</button>
        <button class="btn peq" data-adiar="7">7 dias</button>`;
    }
    alerta = `
      <div class="alerta ${cls}">
        <div class="titulo">${esc(p.acao)} ${prazo(p)} ${p.adiada ? '<span class="dica" style="margin:0">(adiada)</span>' : ''}</div>
        ${p.dias_atraso < 0 ? `<div class="dica">Esta pendência aparece no quadro em ${fmtData(p.data)}.</div>` : ''}
        ${corpo}
        ${botoes ? `<div class="acoes" style="margin-top:12px">${botoes}</div>` : ''}
      </div>`;
  } else if (c.status === 'Proposta aceita') {
    alerta = `<div class="alerta" style="background:#f0fdf4;border-color:#bbf7d0"><div class="titulo">✓ Venda concluída em ${fmtData(c.data_venda)} ${c.valor_proposta != null ? '· ' + brl(c.valor_proposta) : ''}</div></div>`;
  } else if (c.status === 'Contato encerrado') {
    alerta = '<div class="alerta" style="background:#f8fafc;border-color:#e2e8f0"><div class="titulo">Contato encerrado</div><div class="dica">Se o cliente voltar a falar com você, mude o status para reativá-lo.</div></div>';
  }

  const regraTentativa = c.status === 'Apresentação enviada'
    ? (c.tentativas <= 1
      ? 'Sem resposta em 3 dias, aparece em “Nova tentativa”.'
      : 'Sem resposta em 4 dias após a última tentativa, aparece em “Enviar encerramento”.')
    : 'A contagem recomeça em 1 quando o status muda para “Apresentação enviada”.';

  main.innerHTML = `
    <header class="topo">
      <div>
        <a class="voltar" id="voltar">← Voltar</a>
        <h1>${esc(c.nome)}</h1>
        <p class="sub">${badge(c.status)} desde ${fmtData(c.status_desde)} · Início em ${fmtData(c.data_inicio)} · ${esc(c.captacao)}
          ${c.cnpj ? ' · CNPJ ' + esc(fmtCNPJ(c.cnpj)) : ''}${c.telefone ? ' · ' + esc(c.telefone) : ''}${c.email ? ' · ' + esc(c.email) : ''}</p>
      </div>
      <button class="btn perigo" id="excluir">Excluir cliente</button>
    </header>
    ${alerta}
    <div id="whats-pos"></div>
    <div class="grade-ficha">
      <div>
        <section class="bloco" id="b-status">
          <h2>Alterar status</h2>
          <form id="f-status">
            <label>Novo status</label>
            <select name="status">${STATUS.map(s => `<option ${s === c.status ? 'selected' : ''}>${esc(s)}</option>`).join('')}</select>
            <div id="campos-reuniao" class="linha" style="margin-top:12px">
              <div><label>Data da reunião</label><input type="date" name="rdata" value="${rData}"></div>
              <div><label>Horário</label><input type="time" name="rhora" value="${rHora}"></div>
            </div>
            <div id="campos-venda" style="margin-top:12px">
              <label>Valor final da venda</label>
              <input name="valor" placeholder="R$ 0,00" value="${c.valor_proposta != null ? esc(BRL.format(c.valor_proposta)) : ''}">
              <p class="dica">Vai para a aba “Vendas concluídas” com a data de hoje.</p>
            </div>
            <div class="acoes"><button class="btn primario" type="submit">Salvar status</button></div>
          </form>
        </section>

        <section class="bloco">
          <h2>Tentativas de contato</h2>
          <div style="display:flex;align-items:center;gap:16px">
            <div class="numero">${c.tentativas}</div>
            <div style="flex:1" class="dica">${c.ultima_tentativa ? `Última em ${fmtData(c.ultima_tentativa)}` : 'Nenhuma tentativa registrada'}</div>
            <button class="btn" data-acao="tentativa">＋ Registrar tentativa</button>
          </div>
          <p class="dica">${regraTentativa}</p>
        </section>

        <section class="bloco">
          <h2>Valor da proposta</h2>
          <div class="numero">${brl(c.valor_proposta)}</div>
          <form id="f-valor" class="linha" style="margin-top:10px">
            <input name="valor" placeholder="Novo valor, ex.: 4.500,00" autocomplete="off">
            <button class="btn primario">${c.valor_proposta == null ? 'Definir valor' : 'Atualizar valor'}</button>
          </form>
          ${d.valores.length > 1 ? `
            <h2 style="margin-top:16px;font-size:13px;color:var(--sutil)">Histórico de valores</h2>
            <ul class="lista">${d.valores.map((v, i) => `<li><span class="quando">${fmtDataHora(v.criado_em)}</span><span class="txt">${brl(v.valor)}${i === 0 ? ' <span class="dica">(atual)</span>' : ''}</span></li>`).join('')}</ul>` : ''}
        </section>

        <section class="bloco">
          <h2>Dados do cliente</h2>
          <form id="f-dados" novalidate>
            ${camposDados(c)}
            <div class="acoes"><button class="btn primario" type="submit">Salvar alterações</button></div>
          </form>
        </section>
      </div>

      <div>
        <section class="bloco" id="b-whats">
          <h2>💬 WhatsApp</h2>
          ${temTel ? `
            <div class="linha">
              <div><label>Mensagem</label>
                <select id="w-tipo">${MENSAGENS.map(m => `<option value="${m.k}" ${m.k === msgSugerida ? 'selected' : ''}>${esc(m.t)}</option>`).join('')}
                  <option value="">Em branco</option></select></div>
            </div>
            <textarea id="w-texto" rows="4" style="margin-top:10px">${esc(preencherMensagem(d.mensagens[msgSugerida], c))}</textarea>
            <div class="acoes" style="margin-top:8px">
              <button class="btn whats" id="w-abrir">💬 Abrir no WhatsApp</button>
              <span class="dica" style="margin:0">Abre a conversa com o texto pronto. Quem envia é você.</span>
            </div>`
          : '<p class="dica" style="margin:0">Cadastre o telefone com DDD (em “Dados do cliente”) para usar o WhatsApp.</p>'}
        </section>

        <section class="bloco">
          <h2>Observações</h2>
          <form id="f-obs">
            <textarea name="texto" placeholder="Escreva uma observação… (Ctrl+Enter para salvar)"></textarea>
            <div class="acoes" style="margin-top:8px"><button class="btn primario">Adicionar observação</button></div>
          </form>
          ${d.observacoes.length ? `<ul class="lista" style="margin-top:10px">${d.observacoes.map(o => `
            <li><span class="quando">${fmtDataHora(o.criado_em)}</span><span class="txt">${esc(o.texto)}</span>
              <button class="x" title="Apagar observação" data-obs="${o.id}">×</button></li>`).join('')}</ul>`
            : '<p class="dica">Nenhuma observação ainda.</p>'}
        </section>

        <section class="bloco">
          <h2>Histórico</h2>
          <ul class="lista">${d.historico.map(h => `<li><span class="quando">${fmtDataHora(h.criado_em)}</span><span class="txt">${esc(h.descricao)}</span></li>`).join('')}</ul>
        </section>
      </div>
    </div>`;

  // ---- eventos
  const recarregar = async () => {
    const y = window.scrollY;
    await vCliente(id);
    window.scrollTo(0, y);
    atualizarContador();
  };
  const agir = fn => async e => {
    e?.preventDefault?.();
    try { await fn(e); } catch (err) { toast(err.message, true); }
  };

  document.getElementById('voltar').addEventListener('click', () => {
    if (history.length > 1) history.back(); else location.hash = '#/pendencias';
  });

  document.getElementById('excluir').addEventListener('click', agir(async () => {
    if (!confirm(`Excluir “${c.nome}” e todas as observações e histórico?\n\nIsso não pode ser desfeito.`)) return;
    await api('DELETE', `/api/clientes/${id}`);
    toast('Cliente excluído.');
    location.hash = '#/clientes';
  }));

  // status
  const fs = document.getElementById('f-status');
  const mostrarCampos = () => {
    document.getElementById('campos-reuniao').classList.toggle('oculto', fs.status.value !== 'Reunião agendada');
    document.getElementById('campos-venda').classList.toggle('oculto', fs.status.value !== 'Proposta aceita');
  };
  fs.status.addEventListener('change', mostrarCampos);
  mostrarCampos();
  fs.addEventListener('submit', agir(async () => {
    const novo = fs.status.value;
    const corpo = { status: novo };
    if (novo === 'Reunião agendada') {
      if (!fs.rdata.value || !fs.rhora.value) throw new Error('Informe a data e o horário da reunião.');
      corpo.reuniao_em = `${fs.rdata.value} ${fs.rhora.value}`;
    } else if (novo === c.status) {
      throw new Error(`O cliente já está em “${novo}”.`);
    }
    if (novo === 'Proposta aceita') {
      const v = parseBRL(fs.valor.value);
      if (Number.isNaN(v)) throw new Error('Valor da venda inválido.');
      if (v == null && !confirm('Concluir a venda sem informar o valor?')) return;
      if (v != null) corpo.valor = v;
    }
    if (novo === 'Contato encerrado' && !confirm('Encerrar o contato com este cliente?')) return;
    await api('POST', `/api/clientes/${id}/status`, corpo);
    toast(novo === 'Proposta aceita' ? 'Venda concluída! 🎉' : `Status alterado para “${novo}”.`);
    await recarregar();
  }));

  // tentativas
  main.querySelectorAll('[data-acao="tentativa"]').forEach(b => b.addEventListener('click', agir(async () => {
    const r = await api('POST', `/api/clientes/${id}/tentativa`);
    toast(`Tentativa nº ${r.tentativas} registrada.`);
    await recarregar();
  })));

  // encerramento
  main.querySelector('[data-acao="copiar"]')?.addEventListener('click', agir(async () => {
    try { await navigator.clipboard.writeText(msgEnc); }
    catch {
      const r = document.createRange(); r.selectNodeContents(document.getElementById('msg-enc'));
      const s = getSelection(); s.removeAllRanges(); s.addRange(r); document.execCommand('copy'); s.removeAllRanges();
    }
    toast('Mensagem copiada.');
  }));
  main.querySelector('[data-acao="encerrar"]')?.addEventListener('click', agir(async () => {
    await api('POST', `/api/clientes/${id}/status`, { status: 'Contato encerrado' });
    toast('Contato encerrado.');
    await recarregar();
  }));

  // whatsapp
  const enviarWhats = async (chave, texto) => {
    const r = await api('POST', `/api/clientes/${id}/whatsapp`, { texto });
    toast(`Abrindo o ${r.modo}…`);
    // Depois de abrir, pergunta (sem travar a tela) se a mensagem foi enviada.
    let rotulo = '', acao = null;
    if (chave === 'encerramento' && c.status !== 'Contato encerrado') {
      rotulo = 'Sim, encerrar o contato';
      acao = () => api('POST', `/api/clientes/${id}/status`, { status: 'Contato encerrado' });
    } else if (chave === 'apresentacao' && c.status === 'Aguardando') {
      rotulo = 'Sim, marcar “Apresentação enviada”';
      acao = () => api('POST', `/api/clientes/${id}/status`, { status: 'Apresentação enviada' });
    } else if (MSG_TENTATIVA.has(chave)) {
      rotulo = 'Sim, registrar tentativa de contato';
      acao = () => api('POST', `/api/clientes/${id}/tentativa`);
    }
    const pos = document.getElementById('whats-pos');
    if (!acao) { await recarregar(); return; }
    pos.innerHTML = `
      <div class="alerta" style="background:#f0fdf4;border-color:#bbf7d0">
        <div class="titulo">Enviou a mensagem no WhatsApp?</div>
        <div class="acoes" style="margin-top:10px">
          <button class="btn sucesso" id="pos-sim">${esc(rotulo)}</button>
          <button class="btn" id="pos-nao">Não enviei</button>
        </div>
      </div>`;
    pos.scrollIntoView({ block: 'center', behavior: 'smooth' });
    document.getElementById('pos-sim').addEventListener('click', agir(async () => {
      await acao();
      toast('Registrado.');
      await recarregar();
    }));
    document.getElementById('pos-nao').addEventListener('click', () => { pos.innerHTML = ''; recarregar(); });
  };
  main.querySelectorAll('[data-whats]').forEach(b => b.addEventListener('click', agir(async () => {
    await enviarWhats(b.dataset.whats, preencherMensagem(d.mensagens[b.dataset.whats], c));
  })));
  const wTipo = document.getElementById('w-tipo');
  if (wTipo) {
    const wTexto = document.getElementById('w-texto');
    wTipo.addEventListener('change', () => { wTexto.value = wTipo.value ? preencherMensagem(d.mensagens[wTipo.value], c) : ''; });
    document.getElementById('w-abrir').addEventListener('click', agir(async () => {
      await enviarWhats(wTipo.value, wTexto.value);
    }));
  }

  // adiar
  main.querySelectorAll('[data-adiar]').forEach(b => b.addEventListener('click', agir(async () => {
    await api('POST', `/api/clientes/${id}/adiar`, { dias: Number(b.dataset.adiar) });
    toast(`Pendência adiada por ${plural(Number(b.dataset.adiar), 'dia', 'dias')}.`);
    await recarregar();
  })));

  // valor
  const fv = document.getElementById('f-valor');
  fv.addEventListener('submit', agir(async () => {
    const v = parseBRL(fv.valor.value);
    if (v == null || Number.isNaN(v)) throw new Error('Digite um valor válido, ex.: 4.500,00');
    await api('POST', `/api/clientes/${id}/valor`, { valor: v });
    toast('Valor da proposta atualizado.');
    await recarregar();
  }));

  // dados
  const fd = document.getElementById('f-dados');
  ligarMascaras(fd);
  fd.addEventListener('submit', agir(async () => {
    const dados = lerDados(fd);
    if (!(await validarDados(dados, c.id))) return;
    await api('PUT', `/api/clientes/${id}`, dados);
    toast('Dados salvos.');
    await recarregar();
  }));

  // observações
  const fo = document.getElementById('f-obs');
  fo.addEventListener('submit', agir(async () => {
    if (!fo.texto.value.trim()) throw new Error('Escreva a observação.');
    await api('POST', `/api/clientes/${id}/observacoes`, { texto: fo.texto.value });
    toast('Observação adicionada.');
    await recarregar();
  }));
  fo.texto.addEventListener('keydown', e => { if (e.key === 'Enter' && e.ctrlKey) fo.requestSubmit(); });
  main.querySelectorAll('[data-obs]').forEach(b => b.addEventListener('click', agir(async () => {
    if (!confirm('Apagar esta observação?')) return;
    await api('DELETE', `/api/observacoes/${b.dataset.obs}`);
    await recarregar();
  })));

  if (foco === 'status') {
    document.getElementById('b-status').scrollIntoView({ block: 'center' });
    fs.status.focus();
  }
}

// ------------------------------------------------------------ navegação
async function atualizarContador(n) {
  if (n === undefined) {
    try { n = (await api('GET', '/api/pendencias')).pendencias.length; } catch { return; }
  }
  document.getElementById('qtd-pend').textContent = n ? String(n) : '';
}

const ROTAS = {
  pendencias: vPendencias, cadastro: vCadastro, status: vStatus, clientes: vClientes,
  vendas: vVendas, painel: vPainel, config: vConfig, cliente: vCliente,
};

async function render() {
  const [, nome = 'pendencias', arg, arg2] = location.hash.split('/');
  const rotaNome = ROTAS[nome] ? nome : 'pendencias';
  document.querySelectorAll('.menu a').forEach(a => a.classList.toggle('ativo', a.dataset.rota === rotaNome));
  window.scrollTo(0, 0);
  try {
    await ROTAS[rotaNome](arg, arg2);
  } catch (err) {
    main.innerHTML = `<div class="vazio">${esc(err.message)}</div>`;
  }
  if (rotaNome !== 'pendencias') atualizarContador();
}

window.addEventListener('hashchange', render);
// Avisa o servidor que a janela continua aberta (ele fecha sozinho quando a janela fecha).
const ping = () => fetch('/api/ping').catch(() => {});
setInterval(ping, 15000);
document.addEventListener('visibilitychange', ping);
// Avisa na hora em que a janela é fechada (se for só um recarregar, o próximo ping mantém o CRM aberto).
window.addEventListener('pagehide', () => navigator.sendBeacon('/api/fechando'));
ping();
render();
