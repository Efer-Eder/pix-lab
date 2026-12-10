// BR Code do Pix (EMV QRCPS-MPM): CRC16, leitura TLV, diagnóstico e montagem.
//
// Cada regra aponta a fonte. "Manual 2.x" = Manual de Padrões para Iniciação
// do Pix, versão 2.10.0, do Banco Central. "EMV, não verificado" = regra que o
// manual do Pix não traz por escrito (vem da especificação EMV MPM ou do Manual
// do BR Code, que este projeto não conferiu). Ver docs/fontes.md.

import { classifyKey } from './keys.js';

export const GUI_PIX = 'br.gov.bcb.pix';
const NV = 'EMV, não verificado no manual do Pix';

/** Nomes dos campos de primeiro nível. */
export const TOP_NAMES = {
  '00': 'Payload Format Indicator',
  '01': 'Point of Initiation Method',
  '52': 'Merchant Category Code',
  '53': 'Transaction Currency',
  '54': 'Transaction Amount',
  '55': 'Tip or Convenience Indicator',
  '56': 'Value of Convenience Fee Fixed',
  '57': 'Value of Convenience Fee Percentage',
  '58': 'Country Code',
  '59': 'Merchant Name',
  '60': 'Merchant City',
  '61': 'Postal Code',
  '62': 'Additional Data Field Template',
  '63': 'CRC16',
  '64': 'Merchant Information Language Template',
};

/** Rótulos em português para mostrar ao lado do nome EMV. */
export const TOP_LABELS = {
  '00': 'versão do payload',
  '01': 'uso único ou reutilizável',
  '52': 'categoria do comércio',
  '53': 'moeda',
  '54': 'valor',
  '58': 'país',
  '59': 'nome de quem recebe',
  '60': 'cidade de quem recebe',
  '61': 'CEP',
  '62': 'dados adicionais',
  '63': 'código de verificação',
};

const PIX_SUB = {
  '00': ['GUI', 'identificador do arranjo'],
  '01': ['chave', 'chave Pix'],
  '02': ['infoAdicional', 'texto livre'],
  '03': ['fss', 'ISPB do facilitador de saque'],
  '25': ['URL', 'location do payload JSON'],
};

const ADD_SUB = {
  '01': ['Bill Number', 'número da conta'],
  '02': ['Mobile Number', 'celular'],
  '03': ['Store Label', 'loja'],
  '04': ['Loyalty Number', 'fidelidade'],
  '05': ['Reference Label', 'txid'],
  '06': ['Customer Label', 'cliente'],
  '07': ['Terminal Label', 'terminal'],
  '08': ['Purpose of Transaction', 'finalidade'],
  '09': ['Additional Consumer Data Request', 'dados pedidos ao pagador'],
};

/** CRC16-CCITT (polinômio 0x1021, valor inicial 0xFFFF) sobre os bytes UTF-8. Manual 2.6.3, nota 28. */
export function crc16(str) {
  let crc = 0xffff;
  for (const b of new TextEncoder().encode(str)) {
    crc ^= b << 8;
    for (let i = 0; i < 8; i++) crc = crc & 0x8000 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
  }
  return crc.toString(16).toUpperCase().padStart(4, '0');
}

/** Monta um campo TLV. O tamanho é o número de caracteres do valor (2 dígitos). */
export function tlv(id, value) {
  const v = String(value);
  if (v.length > 99) throw new Error(`O campo ${id} passou de 99 caracteres (${v.length}).`);
  return id + String(v.length).padStart(2, '0') + v;
}

/**
 * Lê uma sequência TLV. Nunca lança: devolve os itens lidos e, se parar no
 * meio, um erro com a posição.
 */
export function readTlv(text, base = 0) {
  const items = [];
  let i = 0;
  while (i < text.length) {
    const id = text.slice(i, i + 2);
    const lenStr = text.slice(i + 2, i + 4);
    if (!/^\d{2}$/.test(id)) {
      return { items, error: { pos: base + i, kind: 'id', found: text.slice(i, i + 6) } };
    }
    if (!/^\d{2}$/.test(lenStr)) {
      return { items, error: { pos: base + i, kind: 'len', id, found: lenStr } };
    }
    const len = Number(lenStr);
    if (i + 4 + len > text.length) {
      return { items, error: { pos: base + i, kind: 'short', id, len, available: text.length - i - 4 } };
    }
    items.push({ id, len, value: text.slice(i + 4, i + 4 + len), start: base + i });
    i += 4 + len;
  }
  return { items, error: null };
}

function parsesClean(text) {
  const r = readTlv(text);
  if (r.error || !r.items.length) return false;
  const last = r.items[r.items.length - 1];
  return last.id === '63' && last.len === 4;
}

/**
 * Quando a leitura quebra, tenta achar qual campo tem o tamanho declarado
 * errado: troca o tamanho de um campo já lido e vê se o resto passa a fechar
 * terminando em 6304. Devolve { id, declared, suggested } ou null.
 */
export function guessLengthFix(payload) {
  const r = readTlv(payload);
  if (!r.error && parsesClean(payload)) return null;
  const candidates = r.items.slice().reverse();
  for (const it of candidates) {
    for (let delta = 1; delta <= 30; delta++) {
      for (const sign of [1, -1]) {
        const len = it.len + sign * delta;
        if (len < 1 || len > 99) continue;
        const fixed = payload.slice(0, it.start + 2) + String(len).padStart(2, '0') + payload.slice(it.start + 4);
        if (parsesClean(fixed)) return { id: it.id, declared: it.len, suggested: len };
      }
    }
  }
  return null;
}

function isPixTemplate(id) {
  const n = Number(id);
  return (n >= 26 && n <= 51) || (n >= 80 && n <= 99);
}

function nonAscii(s) {
  return /[^\x20-\x7E]/.test(s);
}

/**
 * Decodifica e confere um payload Pix copia e cola.
 * Devolve { tipo, nodes, issues, crc, resumo }.
 *  - nodes: árvore [{ id, nome, rotulo, len, value, start, children? }]
 *  - issues: [{ nivel: 'erro'|'aviso'|'info', campo, msg, fonte }]
 */
export function decode(input) {
  const issues = [];
  const add = (nivel, campo, msg, fonte) => issues.push({ nivel, campo, msg, fonte });

  // Copia e cola costuma vir com quebra de linha ou espaço nas pontas.
  const original = String(input ?? '');
  let payload = original.replace(/^\s+|\s+$/g, '');
  if (/[\r\n\t]/.test(payload)) {
    add('aviso', null, 'O texto tem quebra de linha ou tabulação no meio. Foi removida para ler; o copia e cola tem que ser a sequência exata (Manual 3.1).', 'Manual 3.1');
    payload = payload.replace(/[\r\n\t]/g, '');
  }
  if (payload !== original && original.trim() === payload)
    add('info', null, 'Espaços ou quebras de linha nas pontas foram ignorados.', null);

  const resumo = {};
  const crc = { informado: null, calculado: null, ok: false, corrigido: null };
  const out = { payload, tipo: 'desconhecido', nodes: [], issues, crc, resumo };

  if (!payload) {
    add('erro', null, 'Cole um Pix copia e cola para começar.', null);
    return out;
  }

  const top = readTlv(payload);
  out.nodes = top.items.map((it) => ({
    id: it.id,
    nome: TOP_NAMES[it.id] || (isPixTemplate(it.id) ? (Number(it.id) >= 80 ? 'Unreserved Template' : 'Merchant Account Information') : Number(it.id) >= 2 && Number(it.id) <= 25 ? 'Merchant Account Information (outro arranjo)' : 'Campo não mapeado'),
    rotulo: TOP_LABELS[it.id] || '',
    len: it.len,
    value: it.value,
    start: it.start,
  }));

  if (top.error) {
    const e = top.error;
    const prev = top.items[top.items.length - 1];
    if (e.kind === 'short') {
      add('erro', e.id, `O campo ${e.id} declara ${e.len} caracteres, mas só restam ${e.available} até o fim do texto.`, 'EMV TLV');
    } else if (e.kind === 'len') {
      add('erro', e.id, `O tamanho do campo ${e.id} deveria ser 2 dígitos e veio "${e.found}".`, 'EMV TLV');
    } else {
      const depois = prev ? `Depois do campo ${prev.id}` : 'No começo';
      add('erro', prev?.id ?? null, `${depois} (posição ${e.pos}) vem "${e.found}", que não começa com um ID de dois dígitos.`, 'EMV TLV');
    }
    const fix = guessLengthFix(payload);
    if (fix)
      add('erro', fix.id, `Provável causa: o tamanho do campo ${fix.id} está ${fix.declared} e o valor tem ${fix.suggested} caracteres. Com ${String(fix.suggested).padStart(2, '0')} a leitura fecha até o CRC.`, 'EMV TLV');
    else if (nonAscii(payload))
      add('aviso', null, 'Há acento ou caractere fora do ASCII. Se o tamanho foi contado em bytes (UTF-8), ele não bate com a contagem em caracteres.', NV);
  }

  const byId = new Map();
  for (const n of out.nodes) {
    if (byId.has(n.id) && n.id !== '63') add('aviso', n.id, `O campo ${n.id} aparece mais de uma vez.`, NV);
    if (!byId.has(n.id)) byId.set(n.id, n);
  }

  // Depois de uma quebra na leitura, campo ausente pode só não ter sido lido.
  const falta = (campo, msg, fonte) => {
    if (!top.error) add('erro', campo, msg, fonte);
  };
  if (top.error) add('info', null, 'Os campos depois da quebra não foram lidos, então não acuso falta deles. Corrija o tamanho e confira de novo.', null);

  // 00: Payload Format Indicator
  const f00 = out.nodes[0];
  if (!f00 || f00.id !== '00') add('erro', '00', 'O payload precisa começar com o campo 00 (Payload Format Indicator), ou seja, "000201".', NV);
  else if (f00.value !== '01') add('erro', '00', `O campo 00 vale "${f00.value}"; o esperado é "01".`, 'Manual 2.6.3 (exemplo)');

  // 01: Point of Initiation Method
  const f01 = byId.get('01');
  if (f01) {
    if (f01.value === '12') f01.nota = 'Uso único: não deve ser usado mais de uma vez (Manual 2.7.2).';
    else if (f01.value === '11') f01.nota = 'Reutilizável (significado do 11 pela EMV, não verificado no manual do Pix).';
    else add('erro', '01', `O campo 01 vale "${f01.value}"; os valores conhecidos são 11 e 12.`, NV);
  }

  // Templates de conta (26..51) e de recorrência (80..99)
  let pixTpl = null;
  let recTpl = null;
  for (const n of out.nodes) {
    if (!isPixTemplate(n.id)) continue;
    const sub = readTlv(n.value, n.start + 4);
    n.children = sub.items.map((s) => ({
      id: s.id,
      nome: PIX_SUB[s.id]?.[0] || 'Campo do arranjo',
      rotulo: PIX_SUB[s.id]?.[1] || '',
      len: s.len,
      value: s.value,
      start: s.start,
    }));
    if (sub.error) {
      add('erro', n.id, `Os subcampos do campo ${n.id} não fecham: o tamanho de algum deles está errado.`, 'EMV TLV');
      continue;
    }
    const gui = n.children.find((c) => c.id === '00');
    if (!gui || gui.value.toLowerCase() !== GUI_PIX) {
      n.nome = n.nome + ' (outro arranjo)';
      continue;
    }
    if (gui.value !== GUI_PIX) gui.nota = 'O GUI não diferencia maiúsculas de minúsculas (Manual 2.5, nota 10).';
    n.pix = true;
    if (Number(n.id) <= 51) {
      if (pixTpl) add('aviso', n.id, `Há mais de um campo de conta com ${GUI_PIX}. Só o primeiro (${pixTpl.id}) foi considerado.`, NV);
      else pixTpl = n;
    } else if (!recTpl) recTpl = n;
  }

  if (!pixTpl && !recTpl) {
    falta('26', `Nenhum campo de 26 a 51 traz o GUI ${GUI_PIX}. Sem ele não é um Pix.`, 'Manual 2.5');
  }

  if (pixTpl) {
    pixTpl.nome = 'Merchant Account Information (Pix)';
    pixTpl.rotulo = 'conta Pix';
    if (pixTpl.len > 99) add('erro', pixTpl.id, 'O campo de conta passou de 99 caracteres.', 'Manual 2.6.1');
    const sub = Object.fromEntries(pixTpl.children.map((c) => [c.id, c]));
    const chave = sub['01'];
    const url = sub['25'];
    if (chave && url) add('aviso', pixTpl.id, 'O campo traz chave (01) e URL (25) ao mesmo tempo. O manual descreve chave no estático e URL no dinâmico.', 'Manual 2.6 e 2.7');
    if (url) {
      out.tipo = recTpl ? 'composto' : 'dinamico';
      resumo.url = url.value;
      if (/^[a-z][a-z0-9+.-]*:\/\//i.test(url.value))
        add('erro', '25', 'A URL não pode ter prefixo de protocolo (https://). O app do pagador acrescenta o HTTPS.', 'Manual 2.5.2');
      if (url.len > 77) add('erro', '25', `A URL tem ${url.len} caracteres; o máximo é 77.`, 'Manual 2.5.2');
      if (/\s/.test(url.value)) add('erro', '25', 'A URL tem espaço.', 'Manual 2.5.2 (RFC 3986)');
      url.nota = 'Este laboratório não acessa a URL. No app do banco ela é lida por HTTPS e devolve a cobrança assinada (JWS).';
    } else if (chave) {
      out.tipo = recTpl ? 'composto' : 'estatico';
    } else if (!recTpl) {
      add('erro', pixTpl.id, 'O campo Pix não tem chave (01) nem URL (25).', 'Manual 2.6 e 2.7');
    }
    if (chave) {
      resumo.chave = chave.value;
      if (chave.len > 77) add('erro', '01', `A chave tem ${chave.len} caracteres; o máximo é 77.`, 'Manual 2.6, nota 22');
      const k = classifyKey(chave.value);
      resumo.tipoChave = k.rotulo;
      chave.nota = `Tipo: ${k.rotulo}.`;
      for (const p of k.problemas) add(k.tipo === 'desconhecida' ? 'erro' : 'aviso', '01', p, 'Manual 2.5.1');
    }
    if (sub['02']) {
      resumo.infoAdicional = sub['02'].value;
      if (sub['02'].len > 72) add('erro', '02', `O texto livre tem ${sub['02'].len} caracteres; o máximo é 72.`, 'Manual 2.6, nota 24');
    }
    if (sub['03']) {
      resumo.fss = sub['03'].value;
      if (!/^\d{8}$/.test(sub['03'].value)) add('erro', '03', 'O fss (ISPB do facilitador de saque) deve ter 8 caracteres.', 'Manual 2.6');
      else sub['03'].nota = 'Presença de fss indica QR de Pix Saque (Manual 2.6.1).';
    }
  }

  if (recTpl) {
    recTpl.nome = 'Unreserved Template (recorrência Pix)';
    recTpl.rotulo = 'recorrência';
    const url = recTpl.children.find((c) => c.id === '25');
    if (!url) add('erro', recTpl.id, 'O campo de recorrência (80 a 99) precisa da URL 25.', 'Manual 2.8.3');
    else {
      resumo.urlRecorrencia = url.value;
      if (/^[a-z][a-z0-9+.-]*:\/\//i.test(url.value)) add('erro', '25', 'A URL de recorrência não pode ter prefixo de protocolo.', 'Manual 2.5.2');
      if (url.len > 77) add('erro', '25', `A URL de recorrência tem ${url.len} caracteres; o máximo é 77.`, 'Manual 2.5.2');
    }
    out.tipo = 'composto';
  }

  // 52, 53, 58
  const f52 = byId.get('52');
  if (!f52) falta('52', 'Falta o campo 52 (Merchant Category Code). Use 0000 quando não houver.', 'Manual 2.6.3 (exemplo); obrigatoriedade: ' + NV);
  else if (!/^\d{4}$/.test(f52.value)) add('erro', '52', 'O campo 52 deve ter 4 dígitos.', NV);
  else if (f52.value === '0000') f52.nota = 'Não informado.';

  const f53 = byId.get('53');
  if (!f53) falta('53', 'Falta o campo 53 (moeda). Para real é 986.', 'Manual 2.6.3 (exemplo); obrigatoriedade: ' + NV);
  else if (f53.value !== '986') add('erro', '53', `A moeda é "${f53.value}"; no Pix o esperado é 986 (real).`, 'Manual 2.6.3 (exemplo)');
  else f53.nota = 'Real (R$).';

  const f58 = byId.get('58');
  if (!f58) falta('58', 'Falta o campo 58 (país). O esperado é BR.', 'Manual 2.6.3 (exemplo); obrigatoriedade: ' + NV);
  else if (f58.value !== 'BR') add('aviso', '58', `O país é "${f58.value}"; o esperado é BR.`, 'Manual 2.6.3 (exemplo)');

  // 54: valor
  const f54 = byId.get('54');
  if (f54) {
    resumo.valor = f54.value;
    if (!/^\d+(\.\d{1,2})?$/.test(f54.value))
      add('erro', '54', `Valor "${f54.value}" fora do formato: só dígitos e ponto como separador decimal, por exemplo 10.50.`, NV);
    else if (Number(f54.value) <= 0) add('erro', '54', 'O valor deve ser maior que zero.', NV);
    if (f54.len > 13) add('erro', '54', 'O valor passou de 13 caracteres.', NV);
    if (out.tipo === 'dinamico' || out.tipo === 'composto')
      add('info', '54', 'No dinâmico o valor do BR Code é ignorado; vale o que vier no payload da URL.', 'Manual 2.7');
  }

  // 59 e 60
  const f59 = byId.get('59');
  if (!f59) falta('59', 'Falta o campo 59 (nome de quem recebe), obrigatório no BR Code.', 'Manual 2.6.3');
  else {
    resumo.nome = f59.value;
    f59.nota = 'O app do pagador mostra o nome que está no DICT, não este (Manual 2.6.3, nota 26).';
    if (f59.len > 25) add('erro', '59', `O nome tem ${f59.len} caracteres; o limite é 25.`, NV);
    if (!f59.value.trim()) add('erro', '59', 'O nome está em branco.', 'Manual 2.6.3');
  }
  const f60 = byId.get('60');
  if (!f60) falta('60', 'Falta o campo 60 (cidade de quem recebe).', 'Manual 2.6.3 (exemplo); obrigatoriedade: ' + NV);
  else {
    resumo.cidade = f60.value;
    if (f60.len > 15) add('erro', '60', `A cidade tem ${f60.len} caracteres; o limite é 15.`, NV);
  }

  // 62: dados adicionais e txid
  const f62 = byId.get('62');
  if (!f62) falta('62', 'Falta o campo 62 com o txid (62-05). Ele está sempre presente no BR Code; use *** quando não houver.', 'Manual 2.6, nota 21');
  else {
    const sub = readTlv(f62.value, f62.start + 4);
    f62.children = sub.items.map((s) => ({
      id: s.id,
      nome: ADD_SUB[s.id]?.[0] || (Number(s.id) >= 50 ? 'Payment System Specific' : 'Campo não mapeado'),
      rotulo: ADD_SUB[s.id]?.[1] || '',
      len: s.len,
      value: s.value,
      start: s.start,
    }));
    if (sub.error) add('erro', '62', 'Os subcampos do campo 62 não fecham: o tamanho de algum deles está errado.', 'EMV TLV');
    const txid = f62.children.find((c) => c.id === '05');
    if (!txid) add('erro', '05', 'Falta o subcampo 62-05 (txid). Use *** quando não houver identificador.', 'Manual 2.6.3, nota 25');
    else {
      resumo.txid = txid.value;
      if (txid.value === '***') txid.nota = 'Sem identificador de transação.';
      else if (out.tipo === 'dinamico' || out.tipo === 'composto')
        add('info', '05', 'No dinâmico o txid do BR Code é ignorado; vale o do payload da URL.', 'Manual 2.7');
      else {
        if (txid.len > 25) add('erro', '05', `O txid tem ${txid.len} caracteres; no estático o limite é 25.`, 'Manual 2.6.2');
        if (!/^[A-Za-z0-9]+$/.test(txid.value))
          add('erro', '05', 'O txid só aceita letras de a a z (maiúsculas ou minúsculas) e dígitos, sem espaço, hífen ou acento.', 'Manual 2.6.2');
      }
    }
  }

  // 63: CRC
  const last = out.nodes[out.nodes.length - 1];
  const f63 = byId.get('63');
  if (!f63) {
    falta('63', 'Falta o campo 63 (CRC16) no fim.', 'Manual 2.6.3');
  } else {
    if (last !== f63) add('erro', '63', 'O CRC (63) tem que ser o último campo.', 'Manual 2.6.3');
    if (f63.len !== 4) add('erro', '63', `O CRC deve ter 4 caracteres e declara ${f63.len}.`, 'Manual 2.6.3');
  }
  const idx = payload.lastIndexOf('6304');
  if (idx >= 0 && payload.length - idx === 8) {
    crc.informado = payload.slice(idx + 4);
    crc.calculado = crc16(payload.slice(0, idx + 4));
    crc.ok = crc.informado.toUpperCase() === crc.calculado;
    crc.corrigido = payload.slice(0, idx + 4) + crc.calculado;
    if (!crc.ok)
      add('erro', '63', `CRC errado: o payload diz ${crc.informado} e o calculado é ${crc.calculado}. Ou o código foi alterado, ou o CRC foi calculado sem incluir "6304".`, 'Manual 2.6.3, nota 28');
    else if (crc.informado !== crc.calculado)
      add('aviso', '63', 'O CRC está certo, mas em minúsculas. O exemplo do manual usa maiúsculas; há leitores que comparam como texto.', 'Manual 2.6.3 (exemplo)');
    if (f63) f63.nota = crc.ok ? 'Confere.' : `Calculado: ${crc.calculado}.`;
  } else if (idx >= 0) {
    crc.calculado = crc16(payload.slice(0, idx + 4));
  }

  // Caracteres fora do ASCII
  for (const n of [f59, f60].filter(Boolean)) {
    if (nonAscii(n.value))
      add('aviso', n.id, `O campo ${n.id} tem acento ou caractere especial ("${n.value}"). O manual do Pix não define o conjunto de caracteres; vários geradores tiram os acentos e o CRC passa a depender de como cada lado codifica o texto. Prefira sem acento.`, NV);
  }
  if (resumo.infoAdicional && nonAscii(resumo.infoAdicional))
    add('aviso', '02', 'O texto livre tem acento ou caractere especial. Prefira sem acento.', NV);

  if (out.tipo === 'estatico' && f01?.value === '12')
    add('aviso', '01', 'QR estático marcado como uso único (12). O manual usa o 12 no exemplo de QR dinâmico.', 'Manual 2.7.2');

  return out;
}

/** Remove acentos e troca o que não é ASCII imprimível. */
export function stripAccents(s) {
  return String(s ?? '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^\x20-\x7E]/g, '');
}

/** Converte "12,50", "1.234,56" ou "12.5" em "12.50". Vazio → "". Inválido → null. */
export function parseAmount(raw) {
  const s = String(raw ?? '').trim().replace(/^R\$\s*/i, '');
  if (!s) return '';
  const norm = s.includes(',') ? s.replace(/\./g, '').replace(',', '.') : s;
  if (!/^\d+(\.\d{1,2})?$/.test(norm)) return null;
  const n = Number(norm);
  if (!Number.isFinite(n) || n <= 0) return null;
  return n.toFixed(2);
}

/**
 * Monta um Pix estático. Não corta nada em silêncio: o que passa do limite
 * vira erro. Acentos de nome e cidade são removidos e avisados.
 * Devolve { payload, erros: string[], avisos: string[] }.
 */
export function buildStatic({ chave, nome, cidade, valor, txid, infoAdicional }) {
  const erros = [];
  const avisos = [];
  const k = String(chave ?? '').trim();
  if (!k) erros.push('Informe a chave Pix.');
  else {
    const c = classifyKey(k);
    if (c.tipo === 'desconhecida') erros.push(...c.problemas);
    else avisos.push(...c.problemas);
  }

  const limpa = (label, v, max) => {
    const s = String(v ?? '').trim().replace(/\s+/g, ' ');
    const sem = stripAccents(s);
    if (sem !== s) avisos.push(`${label}: acentos removidos ("${s}" vira "${sem}").`);
    if (!sem) erros.push(`Informe ${label.toLowerCase()}.`);
    else if (sem.length > max) erros.push(`${label} tem ${sem.length} caracteres; o limite é ${max}.`);
    return sem;
  };
  const nm = limpa('O nome', nome, 25);
  const ct = limpa('A cidade', cidade, 15);

  const v = parseAmount(valor);
  if (v === null) erros.push('Valor inválido. Use, por exemplo, 25,90.');
  else if (v && v.length > 13) erros.push('Valor grande demais (máximo de 13 caracteres).');

  let id = String(txid ?? '').trim();
  if (!id) id = '***';
  else if (id !== '***') {
    if (!/^[A-Za-z0-9]+$/.test(id)) erros.push('O txid só aceita letras de a a z e dígitos (sem espaço, hífen ou acento).');
    if (id.length > 25) erros.push(`O txid tem ${id.length} caracteres; o limite é 25.`);
  }

  const info = stripAccents(String(infoAdicional ?? '').trim());
  if (info !== String(infoAdicional ?? '').trim()) avisos.push('Texto livre: acentos removidos.');
  if (k && info) {
    const espaco = 99 - (4 + 14) - (4 + k.length) - 4;
    if (info.length > Math.min(72, espaco))
      erros.push(`O texto livre cabe em até ${Math.max(0, Math.min(72, espaco))} caracteres com essa chave (o campo 26 inteiro vai até 99).`);
  }
  if (k.length > 77) erros.push(`A chave tem ${k.length} caracteres; o máximo é 77.`);

  if (erros.length) return { payload: '', erros, avisos };

  let conta = tlv('00', GUI_PIX) + tlv('01', k);
  if (info) conta += tlv('02', info);
  let p = tlv('00', '01') + tlv('26', conta) + tlv('52', '0000') + tlv('53', '986');
  if (v) p += tlv('54', v);
  p += tlv('58', 'BR') + tlv('59', nm) + tlv('60', ct) + tlv('62', tlv('05', id)) + '6304';
  return { payload: p + crc16(p), erros, avisos };
}
