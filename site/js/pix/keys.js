// Chaves Pix: tipo e formato, conforme a seção 2.5.1 do Manual de Padrões
// para Iniciação do Pix (versão 2.10.0), que remete ao Manual Operacional do DICT.

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export function validCpf(cpf) {
  const d = String(cpf);
  if (!/^\d{11}$/.test(d) || /^(\d)\1+$/.test(d)) return false;
  for (const len of [9, 10]) {
    let sum = 0;
    for (let i = 0; i < len; i++) sum += Number(d[i]) * (len + 1 - i);
    const check = ((sum * 10) % 11) % 10;
    if (check !== Number(d[len])) return false;
  }
  return true;
}

// CNPJ numérico ou alfanumérico (12 posições de letras maiúsculas ou dígitos e
// 2 dígitos verificadores). Cada caractere vale o código ASCII menos 48, com os
// mesmos pesos do CNPJ numérico. O exemplo alfanumérico do manual
// (12ABC34501DE35) está nos testes.
export function validCnpj(cnpj) {
  const d = String(cnpj);
  if (!/^[0-9A-Z]{12}\d{2}$/.test(d) || /^(\d)\1+$/.test(d)) return false;
  const val = (c) => c.charCodeAt(0) - 48;
  const calc = (len) => {
    const w = len === 12 ? [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2] : [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2];
    let sum = 0;
    for (let i = 0; i < len; i++) sum += val(d[i]) * w[i];
    const r = sum % 11;
    return r < 2 ? 0 : 11 - r;
  };
  return calc(12) === Number(d[12]) && calc(13) === Number(d[13]);
}

/**
 * Classifica uma chave já no formato do BR Code.
 * Devolve { tipo, rotulo, ok, problemas: string[] }.
 */
export function classifyKey(raw) {
  const k = String(raw ?? '');
  const problemas = [];
  if (!k) return { tipo: 'vazia', rotulo: 'Vazia', ok: false, problemas: ['A chave está vazia.'] };

  if (k.includes('@')) {
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(k)) problemas.push('E-mail incompleto.');
    if (/\s/.test(k)) problemas.push('E-mail com espaço.');
    return { tipo: 'email', rotulo: 'E-mail', ok: problemas.length === 0, problemas };
  }
  if (k.startsWith('+')) {
    if (!/^\+[1-9]\d{1,14}$/.test(k)) problemas.push('Telefone fora do formato internacional (+, código do país e só dígitos).');
    else if (k.startsWith('+55') && !/^\+55\d{10,11}$/.test(k))
      problemas.push('Telefone do Brasil costuma ter +55, DDD e 8 ou 9 dígitos.');
    return { tipo: 'telefone', rotulo: 'Telefone', ok: problemas.length === 0, problemas };
  }
  if (UUID.test(k)) return { tipo: 'aleatoria', rotulo: 'Chave aleatória', ok: true, problemas };
  if (UUID.test(k.toLowerCase())) {
    problemas.push('Chave aleatória em letras maiúsculas. O exemplo do manual usa minúsculas; alguns apps não acham a chave assim.');
    return { tipo: 'aleatoria', rotulo: 'Chave aleatória', ok: false, problemas };
  }
  if (/^\d{11}$/.test(k)) {
    if (!validCpf(k)) problemas.push('CPF com dígito verificador errado.');
    return { tipo: 'cpf', rotulo: 'CPF', ok: problemas.length === 0, problemas };
  }
  if (/^[0-9A-Z]{12}\d{2}$/.test(k)) {
    if (!validCnpj(k)) problemas.push('CNPJ com dígito verificador errado.');
    return { tipo: 'cnpj', rotulo: /[A-Z]/.test(k) ? 'CNPJ alfanumérico' : 'CNPJ', ok: problemas.length === 0, problemas };
  }
  if (/^[\d.\-/ ()]+$/.test(k)) {
    const d = k.replace(/\D/g, '');
    if (d.length === 11 || d.length === 14)
      problemas.push('CPF ou CNPJ com pontuação. No BR Code a chave vai só com os dígitos.');
    else if (d.length >= 10 && d.length <= 13)
      problemas.push('Parece telefone sem o formato internacional. No BR Code vai como +55, DDD e número.');
    else problemas.push('Formato de chave não reconhecido.');
    return { tipo: 'desconhecida', rotulo: 'Não reconhecida', ok: false, problemas };
  }
  problemas.push('Formato de chave não reconhecido (esperado e-mail, CPF, CNPJ, telefone com + ou chave aleatória).');
  return { tipo: 'desconhecida', rotulo: 'Não reconhecida', ok: false, problemas };
}

/** Normaliza o que a pessoa digita para o formato do BR Code. */
export function normalizeKey(tipo, raw) {
  const s = String(raw ?? '').trim();
  switch (tipo) {
    case 'cpf':
    case 'cnpj':
      return s.toUpperCase().replace(/[^0-9A-Z]/g, '');
    case 'telefone': {
      if (s.startsWith('+')) return '+' + s.replace(/\D/g, '');
      const d = s.replace(/\D/g, '');
      return d.startsWith('55') && d.length >= 12 ? '+' + d : '+55' + d;
    }
    case 'email':
      return s.toLowerCase();
    case 'aleatoria':
      return s.toLowerCase();
    default:
      return s;
  }
}
