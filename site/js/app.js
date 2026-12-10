import { buildStatic, crc16, decode, tlv } from './pix/brcode.js';
import { normalizeKey } from './pix/keys.js';
import { hydrateIcons, icon } from './icons.js';
import { qrSvg } from './qrsvg.js';

// Nada desta página vai para servidor, URL ou armazenamento do navegador.
const $ = (id) => document.getElementById(id);

function el(tag, attrs = {}, ...kids) {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false) continue;
    if (k === 'class') n.className = v;
    else if (k === 'text') n.textContent = v;
    else n.setAttribute(k, v);
  }
  for (const k of kids.flat()) if (k != null) n.append(k.nodeType ? k : document.createTextNode(String(k)));
  return n;
}
function iconEl(name) {
  const s = document.createElement('span');
  s.innerHTML = icon(name); // nomes fixos deste arquivo, nunca texto do usuário
  return s.firstElementChild;
}

let toastTimer = 0;
function toast(msg) {
  const t = $('toast');
  t.textContent = msg;
  t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (t.hidden = true), 3200);
}
async function copy(text, ok = 'Copiado.') {
  try {
    await navigator.clipboard.writeText(text);
    toast(ok);
  } catch {
    toast('Não deu para copiar. Selecione o texto e copie.');
  }
}

// ---------- Exemplos (todos fictícios) ----------

const withCrc = (body) => body + '6304' + crc16(body + '6304');
const conta = (k) => tlv('26', tlv('00', 'br.gov.bcb.pix') + tlv('01', k));
const MANUAL_ESTATICO =
  '00020126580014br.gov.bcb.pix0136123e4567-e12b-12d1-a456-4266554400005204000053039865802BR5913Fulano de Tal6008BRASILIA62070503***63041D3D';
const MANUAL_DINAMICO =
  '00020101021226700014br.gov.bcb.pix2548pix.example.com/8b3da2f39a4140d1a91abd93113bd4415204000053039865802BR5913Fulano de Tal6008BRASILIA62070503***630464E4';

const SAMPLES = [
  { id: 'manual', label: 'Estático do manual', value: () => MANUAL_ESTATICO },
  { id: 'dinamico', label: 'Dinâmico do manual', value: () => MANUAL_DINAMICO },
  {
    id: 'valor',
    label: 'Com valor e txid',
    value: () => buildStatic({ chave: 'fulano@example.com', nome: 'Loja Exemplo', cidade: 'SAO PAULO', valor: '49,90', txid: 'PEDIDO2026A' }).payload,
  },
  { id: 'crc', label: 'CRC errado', bad: true, value: () => MANUAL_ESTATICO.slice(0, -4) + '1D3E' },
  { id: 'tam', label: 'Tamanho errado', bad: true, value: () => MANUAL_ESTATICO.replace('5913Fulano de Tal', '5913Fulano de Tall') },
  {
    id: 'nome',
    label: 'Nome longo com acento',
    bad: true,
    value: () => withCrc('000201' + conta('+5561912345678') + '5204000053039865802BR' + tlv('59', 'Padaria e Confeitaria São João') + tlv('60', 'BRASÍLIA') + '62070503***'),
  },
  {
    id: 'txid',
    label: 'txid inválido',
    bad: true,
    value: () => withCrc('000201' + conta('12345678909') + '520400005303986540510.005802BR5913Fulano de Tal6008BRASILIA' + tlv('62', tlv('05', 'pedido-123'))),
  },
  {
    id: 'falta',
    label: 'Campo faltando',
    bad: true,
    value: () => withCrc('000201' + conta('fulano@example.com') + '5204000053039865802BR6008BRASILIA'),
  },
  {
    id: 'https',
    label: 'URL com https://',
    bad: true,
    value: () => withCrc('000201010212' + tlv('26', tlv('00', 'br.gov.bcb.pix') + tlv('25', 'https://pix.example.com/qr/v2/cobv/9d36b84f')) + '5204000053039865802BR5913Fulano de Tal6008BRASILIA62070503***'),
  },
];

// ---------- Decodificador ----------

const TIPOS = { estatico: 'Pix estático', dinamico: 'Pix dinâmico', composto: 'Pix composto (recorrência)', desconhecido: 'Não reconhecido' };

function renderVerdict(r) {
  const v = $('veredito');
  v.replaceChildren();
  const nErr = r.issues.filter((i) => i.nivel === 'erro').length;
  const nAv = r.issues.filter((i) => i.nivel === 'aviso').length;
  const badge = (cls, ic, text) => el('span', { class: 'badge ' + cls }, iconEl(ic), text);
  v.append(badge(r.tipo === 'desconhecido' ? 'bad' : '', 'pix', TIPOS[r.tipo]));
  if (r.crc.informado) v.append(r.crc.ok ? badge('ok', 'check', `CRC ${r.crc.informado} confere`) : badge('bad', 'x', `CRC ${r.crc.informado} errado, o certo é ${r.crc.calculado}`));
  else v.append(badge('bad', 'x', 'Sem CRC no fim'));
  v.append(nErr ? badge('bad', 'alert', `${nErr} ${nErr === 1 ? 'erro' : 'erros'}`) : badge('ok', 'check', 'Nenhum erro'));
  if (nAv) v.append(badge('warn', 'alert', `${nAv} ${nAv === 1 ? 'aviso' : 'avisos'}`));
  $('corrigir').hidden = !(r.crc.corrigido && !r.crc.ok);
}

function renderSummary(r) {
  const dl = $('resumo');
  dl.replaceChildren();
  const s = r.resumo;
  const rows = [
    ['Chave', s.chave, true],
    ['Tipo de chave', s.tipoChave],
    ['Location (URL)', s.url ? 'https://' + s.url : null, true],
    ['URL da recorrência', s.urlRecorrencia ? 'https://' + s.urlRecorrencia : null, true],
    ['Nome', s.nome],
    ['Cidade', s.cidade],
    ['Valor', s.valor ? 'R$ ' + Number(s.valor).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : s.valor === undefined ? 'não informado (o pagador digita)' : s.valor],
    ['txid', s.txid],
    ['Texto livre', s.infoAdicional],
    ['fss (Pix Saque)', s.fss, true],
  ];
  for (const [k, v, mono] of rows) {
    if (v == null || v === '') continue;
    dl.append(el('dt', { text: k }), el('dd', { class: mono ? 'mono' : null, text: v }));
  }
  if (s.url) dl.append(el('dt', { text: 'Rede' }), el('dd', { text: 'A URL não é acessada aqui. O app do banco busca a cobrança nela.' }));
  if (!dl.children.length) dl.append(el('dd', { class: 'empty', text: 'Nada para resumir ainda.' }));
}

function renderIssues(r) {
  const ul = $('problemas');
  ul.replaceChildren();
  const ordem = { erro: 0, aviso: 1, info: 2 };
  const list = r.issues.slice().sort((a, b) => ordem[a.nivel] - ordem[b.nivel]);
  if (!list.length) {
    ul.append(el('li', { class: 'info' }, iconEl('check'), el('div', {}, 'Nada a apontar. Estrutura, campos obrigatórios e CRC conferem.')));
    return;
  }
  for (const i of list) {
    const ic = i.nivel === 'erro' ? 'x' : i.nivel === 'aviso' ? 'alert' : 'check';
    ul.append(
      el('li', { class: i.nivel }, iconEl(ic), el('div', {}, i.campo ? el('span', { class: 'fid', text: i.campo }) : null, i.msg, i.fonte ? el('span', { class: 'src', text: 'Fonte: ' + i.fonte }) : null)),
    );
  }
}

function segments(target, list, parent) {
  for (const n of list) {
    const key = (parent ? parent + '.' : '') + n.id;
    const seg = el('span', { 'data-k': key }, el('span', { class: 'r-id', text: n.id }), el('span', { class: 'r-len', text: String(n.len).padStart(2, '0') }));
    if (n.children?.length) {
      segments(seg, n.children, key);
      const used = n.children.reduce((a, c) => a + 4 + c.len, 0);
      if (used < n.value.length) seg.append(el('span', { class: 'r-bad', text: n.value.slice(used) }));
    } else seg.append(n.value);
    target.append(seg);
  }
}

function rawSpans(payload, nodes) {
  const pre = $('bruto');
  pre.replaceChildren();
  segments(pre, nodes, '');
  const end = nodes.length ? nodes[nodes.length - 1].start + 4 + nodes[nodes.length - 1].len : 0;
  const rest = payload.slice(end);
  if (rest) pre.append(el('span', { class: 'r-bad', title: 'Trecho que não deu para ler', text: rest }));
}

function renderTree(r) {
  const tb = $('arvore');
  tb.replaceChildren();
  const errIds = new Set(r.issues.filter((i) => i.nivel === 'erro' && i.campo).map((i) => i.campo));
  const row = (n, sub, key) => {
    const tr = el(
      'tr',
      { class: [sub ? 'sub' : '', errIds.has(n.id) ? 'err' : ''].join(' ').trim() || null, 'data-k': key },
      el('td', { class: 'id', text: n.id }),
      el('td', {}, el('span', { class: 'nm', text: n.nome }), n.rotulo ? el('span', { class: 'lb', text: n.rotulo }) : null),
      el('td', { class: 'len', text: String(n.len) }),
      el('td', { class: 'val' }, n.children?.length ? el('span', { class: 'lb', text: `${n.children.length} subcampos` }) : n.value, n.nota ? el('span', { class: 'nota', text: n.nota }) : null),
      el('td', { class: 'len col-pos', text: String(n.start) }),
    );
    tb.append(tr);
    for (const c of n.children || []) row(c, true, key + '.' + c.id);
  };
  for (const n of r.nodes) row(n, false, n.id);
  if (!r.nodes.length) tb.append(el('tr', {}, el('td', { colspan: '5', class: 'empty', text: 'Nenhum campo lido.' })));
}

function highlight(key, on) {
  for (const s of $('bruto').querySelectorAll('.r-hl')) s.classList.remove('r-hl');
  if (!on) return;
  const seg = $('bruto').querySelector(`[data-k="${CSS.escape(key)}"]`);
  if (seg) seg.classList.add('r-hl');
}

let last = null;
function runDecode() {
  const text = $('entrada').value;
  const out = $('resultado');
  if (!text.trim()) {
    out.hidden = true;
    return;
  }
  out.hidden = false;
  const r = decode(text);
  last = r;
  renderVerdict(r);
  renderSummary(r);
  renderIssues(r);
  rawSpans(r.payload, r.nodes);
  renderTree(r);
}

function bindDecoder() {
  const ta = $('entrada');
  let t = 0;
  ta.addEventListener('input', () => {
    clearTimeout(t);
    t = setTimeout(runDecode, 120);
  });
  const box = $('exemplos');
  for (const s of SAMPLES) {
    const b = el('button', { type: 'button', class: 'btn glass' + (s.bad ? ' btn-tinted' : ''), 'data-sample': s.id, text: s.label });
    b.addEventListener('click', () => {
      ta.value = s.value();
      runDecode();
      $('resultado').scrollIntoView({ behavior: 'smooth', block: 'start' });
    });
    box.append(b);
  }
  $('limpar').addEventListener('click', () => {
    ta.value = '';
    runDecode();
    ta.focus();
  });
  $('corrigir').addEventListener('click', () => {
    if (!last?.crc.corrigido) return;
    ta.value = last.crc.corrigido;
    runDecode();
    toast('CRC trocado pelo valor calculado.');
  });
  $('copiarEntrada').addEventListener('click', () => ta.value && copy(ta.value.trim()));
  $('arvore').addEventListener('mouseover', (e) => {
    const tr = e.target.closest('tr[data-k]');
    if (tr) highlight(tr.dataset.k, true);
  });
  $('arvore').addEventListener('mouseleave', () => highlight('', false));
}

// ---------- Gerador ----------

let lastGen = '';
function runGenerate() {
  const tipo = $('gTipo').value;
  const chaveRaw = $('gChave').value;
  const chave = tipo === 'auto' ? chaveRaw.trim() : normalizeKey(tipo, chaveRaw);
  $('gChaveFinal').textContent = chave && chave !== chaveRaw.trim() ? `No BR Code vai como: ${chave}` : '';
  const anyFilled = ['gChave', 'gNome', 'gCidade', 'gValor', 'gTxid', 'gInfo'].some((id) => $(id).value.trim());
  const msgs = $('gMsgs');
  msgs.replaceChildren();
  const box = $('gQr');
  if (!anyFilled) {
    $('gPayload').value = '';
    box.replaceChildren(el('p', { class: 'empty', text: 'O QR aparece aqui.' }));
    lastGen = '';
    setGenButtons(false);
    return;
  }
  const r = buildStatic({
    chave,
    nome: $('gNome').value,
    cidade: $('gCidade').value,
    valor: $('gValor').value,
    txid: $('gTxid').value,
    infoAdicional: $('gInfo').value,
  });
  for (const e of r.erros) msgs.append(el('li', { class: 'erro' }, iconEl('x'), el('span', { text: e })));
  for (const a of r.avisos) msgs.append(el('li', { class: 'aviso' }, iconEl('alert'), el('span', { text: a })));
  $('gPayload').value = r.payload;
  lastGen = r.payload;
  setGenButtons(Boolean(r.payload));
  if (!r.payload) {
    box.replaceChildren(el('p', { class: 'empty', text: 'Corrija os campos marcados para gerar.' }));
    return;
  }
  const q = qrSvg(r.payload);
  box.innerHTML = q.svg; // SVG montado só com números (caminho dos módulos), sem texto do usuário
  $('gInfoQr').textContent = `QR versão ${q.version}, correção ${q.ecc}, ${r.payload.length} caracteres.`;
}

function setGenButtons(on) {
  for (const id of ['gCopiar', 'gConferir', 'gBaixar']) $(id).disabled = !on;
  if (!on) $('gInfoQr').textContent = '';
}

function bindGenerator() {
  for (const id of ['gTipo', 'gChave', 'gNome', 'gCidade', 'gValor', 'gTxid', 'gInfo']) {
    $(id).addEventListener('input', runGenerate);
    $(id).addEventListener('change', runGenerate);
  }
  $('gCopiar').addEventListener('click', () => lastGen && copy(lastGen, 'Pix copia e cola copiado.'));
  $('gConferir').addEventListener('click', () => {
    if (!lastGen) return;
    $('entrada').value = lastGen;
    runDecode();
    $('decodificar').scrollIntoView({ behavior: 'smooth', block: 'start' });
  });
  $('gBaixar').addEventListener('click', () => {
    if (!lastGen) return;
    const blob = new Blob([qrSvg(lastGen).svg], { type: 'image/svg+xml' });
    const url = URL.createObjectURL(blob);
    const a = el('a', { href: url, download: 'pix.svg' });
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  });
  $('gExemplo').addEventListener('click', () => {
    $('gTipo').value = 'email';
    $('gChave').value = 'fulano@example.com';
    $('gNome').value = 'Loja Exemplo';
    $('gCidade').value = 'São Paulo';
    $('gValor').value = '49,90';
    $('gTxid').value = 'PEDIDO2026A';
    $('gInfo').value = '';
    runGenerate();
  });
  runGenerate();
}

// ---------- GitHub ----------

async function loadGithub() {
  try {
    const res = await fetch('https://api.github.com/repos/Efer-Eder/pix-lab', { headers: { Accept: 'application/vnd.github+json' } });
    if (!res.ok) throw new Error();
    const j = await res.json();
    $('ghStars').textContent = String(j.stargazers_count);
    $('ghForks').textContent = String(j.forks_count);
    $('ghPush').textContent = new Date(j.pushed_at).toLocaleDateString('pt-BR');
  } catch {
    for (const id of ['ghStars', 'ghForks', 'ghPush']) $(id).textContent = 'indisponível';
  }
}

function init() {
  hydrateIcons();
  bindDecoder();
  bindGenerator();
  if ('IntersectionObserver' in window) {
    const io = new IntersectionObserver((entries) => {
      if (entries.some((e) => e.isIntersecting)) {
        io.disconnect();
        loadGithub();
      }
    });
    io.observe($('codigo'));
  } else loadGithub();
}

init();
