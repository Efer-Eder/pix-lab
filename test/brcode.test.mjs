import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildStatic, crc16, decode, guessLengthFix, parseAmount, readTlv, tlv } from '../site/js/pix/brcode.js';
import { classifyKey, normalizeKey, validCnpj, validCpf } from '../site/js/pix/keys.js';

// Exemplos literais do Manual de Padrões para Iniciação do Pix, versão 2.10.0
// (seções 2.6.3 e 2.7.2). Chave, nome e URL são fictícios no próprio manual.
const MANUAL_ESTATICO =
  '00020126580014br.gov.bcb.pix0136123e4567-e12b-12d1-a456-4266554400005204000053039865802BR5913Fulano de Tal6008BRASILIA62070503***63041D3D';
const MANUAL_DINAMICO =
  '00020101021226700014br.gov.bcb.pix2548pix.example.com/8b3da2f39a4140d1a91abd93113bd4415204000053039865802BR5913Fulano de Tal6008BRASILIA62070503***630464E4';

// Recalcula o CRC de um payload montado à mão (para os casos de teste que
// precisam do CRC certo e de outro defeito).
function withCrc(body) {
  const p = body + '6304';
  return p + crc16(p);
}
const erros = (r) => r.issues.filter((i) => i.nivel === 'erro');
const temErro = (r, campo, trecho) => erros(r).some((i) => i.campo === campo && (!trecho || i.msg.includes(trecho)));

test('CRC16 do exemplo estático do manual é 1D3D (inclui "6304")', () => {
  assert.equal(crc16(MANUAL_ESTATICO.slice(0, -4)), '1D3D');
});

test('CRC16 do exemplo dinâmico do manual é 64E4', () => {
  assert.equal(crc16(MANUAL_DINAMICO.slice(0, -4)), '64E4');
});

test('CRC16-CCITT-FALSE do vetor clássico "123456789" é 29B1', () => {
  assert.equal(crc16('123456789'), '29B1');
});

test('exemplo estático do manual decodifica sem erro e com os campos certos', () => {
  const r = decode(MANUAL_ESTATICO);
  assert.equal(r.tipo, 'estatico');
  assert.deepEqual(erros(r), []);
  assert.equal(r.crc.ok, true);
  assert.equal(r.resumo.chave, '123e4567-e12b-12d1-a456-426655440000');
  assert.equal(r.resumo.tipoChave, 'Chave aleatória');
  assert.equal(r.resumo.nome, 'Fulano de Tal');
  assert.equal(r.resumo.cidade, 'BRASILIA');
  assert.equal(r.resumo.txid, '***');
  assert.equal(r.resumo.valor, undefined);
  assert.deepEqual(
    r.nodes.map((n) => n.id),
    ['00', '26', '52', '53', '58', '59', '60', '62', '63'],
  );
  const conta = r.nodes.find((n) => n.id === '26');
  assert.deepEqual(conta.children.map((c) => [c.id, c.len]), [['00', 14], ['01', 36]]);
});

test('exemplo dinâmico do manual: tipo dinâmico, URL sem protocolo e uso único', () => {
  const r = decode(MANUAL_DINAMICO);
  assert.equal(r.tipo, 'dinamico');
  assert.deepEqual(erros(r), []);
  assert.equal(r.resumo.url, 'pix.example.com/8b3da2f39a4140d1a91abd93113bd441');
  assert.match(r.nodes.find((n) => n.id === '01').nota, /Uso único/);
});

test('o gerador reproduz exatamente o exemplo estático do manual', () => {
  const r = buildStatic({ chave: '123e4567-e12b-12d1-a456-426655440000', nome: 'Fulano de Tal', cidade: 'BRASILIA' });
  assert.deepEqual(r.erros, []);
  assert.equal(r.payload, MANUAL_ESTATICO);
});

test('gerado com valor, txid e texto livre volta igual pelo decodificador', () => {
  const r = buildStatic({
    chave: 'fulano@example.com',
    nome: 'Loja Exemplo',
    cidade: 'Sao Paulo',
    valor: '1.234,50',
    txid: 'PEDIDO123',
    infoAdicional: 'Camiseta azul',
  });
  assert.deepEqual(r.erros, []);
  const d = decode(r.payload);
  assert.deepEqual(erros(d), []);
  assert.equal(d.resumo.valor, '1234.50');
  assert.equal(d.resumo.txid, 'PEDIDO123');
  assert.equal(d.resumo.infoAdicional, 'Camiseta azul');
  assert.equal(d.resumo.tipoChave, 'E-mail');
});

test('CRC errado: aponta o valor certo e devolve o payload corrigido', () => {
  const ruim = MANUAL_ESTATICO.slice(0, -4) + 'ABCD';
  const r = decode(ruim);
  assert.equal(r.crc.ok, false);
  assert.equal(r.crc.calculado, '1D3D');
  assert.equal(r.crc.corrigido, MANUAL_ESTATICO);
  assert.ok(temErro(r, '63', '1D3D'));
});

test('payload adulterado (nome trocado, mesmo tamanho) é pego pelo CRC', () => {
  const r = decode(MANUAL_ESTATICO.replace('Fulano de Tal', 'Beltrano Tal'.padEnd(13, 'X')));
  assert.equal(r.crc.ok, false);
});

test('CRC em minúsculas é aceito com aviso', () => {
  const r = decode(MANUAL_ESTATICO.slice(0, -4) + '1d3d');
  assert.equal(r.crc.ok, true);
  assert.ok(r.issues.some((i) => i.nivel === 'aviso' && i.campo === '63'));
});

test('tamanho errado: acha o campo e o tamanho certo', () => {
  // Nome com 14 caracteres, mas o tamanho declarado continua 13.
  const ruim = MANUAL_ESTATICO.replace('5913Fulano de Tal', '5913Fulano de Tall');
  const fix = guessLengthFix(ruim);
  assert.deepEqual(fix, { id: '59', declared: 13, suggested: 14 });
  const r = decode(ruim);
  assert.ok(temErro(r, '59', 'tamanho do campo 59'));
});

test('tamanho maior que o resto do texto vira erro legível', () => {
  const r = decode('000201265800');
  assert.ok(erros(r).some((i) => i.msg.includes('declara 58')));
});

test('campos obrigatórios faltando', () => {
  // Sem 59 (nome) e sem 62 (txid).
  const corpo = '000201' + tlv('26', tlv('00', 'br.gov.bcb.pix') + tlv('01', 'fulano@example.com')) + '52040000530398658' + '02BR' + tlv('60', 'BRASILIA');
  const r = decode(withCrc(corpo));
  assert.equal(r.crc.ok, true);
  assert.ok(temErro(r, '59', 'Falta'));
  assert.ok(temErro(r, '62', 'Falta'));
});

test('sem GUI br.gov.bcb.pix não é Pix', () => {
  const corpo = '000201' + tlv('26', tlv('00', 'br.com.outro') + tlv('01', 'x')) + '5204000053039865802BR5913Fulano de Tal6008BRASILIA62070503***';
  const r = decode(withCrc(corpo));
  assert.ok(temErro(r, '26', 'GUI'));
});

test('GUI em maiúsculas é aceito (case insensitive)', () => {
  const corpo = MANUAL_ESTATICO.slice(0, -8).replace('br.gov.bcb.pix', 'BR.GOV.BCB.PIX');
  const r = decode(withCrc(corpo));
  assert.deepEqual(erros(r), []);
});

test('nome acima de 25 e cidade acima de 15 caracteres', () => {
  const corpo =
    '000201' +
    tlv('26', tlv('00', 'br.gov.bcb.pix') + tlv('01', 'fulano@example.com')) +
    '5204000053039865802BR' +
    tlv('59', 'Nome Muito Comprido Demais Ltda') +
    tlv('60', 'Cidade Comprida Demais') +
    '62070503***';
  const r = decode(withCrc(corpo));
  assert.ok(temErro(r, '59', 'limite é 25'));
  assert.ok(temErro(r, '60', 'limite é 15'));
});

test('acento no nome gera aviso', () => {
  const corpo = '000201' + tlv('26', tlv('00', 'br.gov.bcb.pix') + tlv('01', 'fulano@example.com')) + '5204000053039865802BR' + tlv('59', 'João Ação') + tlv('60', 'SÃO PAULO') + '62070503***';
  const r = decode(withCrc(corpo));
  assert.ok(r.issues.some((i) => i.nivel === 'aviso' && i.campo === '59' && i.msg.includes('acento')));
  assert.ok(r.issues.some((i) => i.nivel === 'aviso' && i.campo === '60'));
});

test('txid inválido no estático: hífen e mais de 25 caracteres', () => {
  const base = '000201' + tlv('26', tlv('00', 'br.gov.bcb.pix') + tlv('01', 'fulano@example.com')) + '5204000053039865802BR5913Fulano de Tal6008BRASILIA';
  const r1 = decode(withCrc(base + tlv('62', tlv('05', 'pedido-12'))));
  assert.ok(temErro(r1, '05', 'só aceita'));
  const r2 = decode(withCrc(base + tlv('62', tlv('05', 'A'.repeat(26)))));
  assert.ok(temErro(r2, '05', 'limite é 25'));
});

test('URL do dinâmico com https:// é erro', () => {
  const corpo = '000201010212' + tlv('26', tlv('00', 'br.gov.bcb.pix') + tlv('25', 'https://pix.example.com/abc123')) + '5204000053039865802BR5913Fulano de Tal6008BRASILIA62070503***';
  const r = decode(withCrc(corpo));
  assert.ok(temErro(r, '25', 'protocolo'));
});

test('valor com vírgula no payload é erro', () => {
  const corpo = '000201' + tlv('26', tlv('00', 'br.gov.bcb.pix') + tlv('01', 'fulano@example.com')) + '520400005303986' + tlv('54', '10,50') + '5802BR5913Fulano de Tal6008BRASILIA62070503***';
  const r = decode(withCrc(corpo));
  assert.ok(temErro(r, '54'));
});

test('quebra de linha no meio do copia e cola é removida com aviso', () => {
  const r = decode(MANUAL_ESTATICO.slice(0, 60) + '\n' + MANUAL_ESTATICO.slice(60));
  assert.equal(r.crc.ok, true);
  assert.ok(r.issues.some((i) => i.nivel === 'aviso' && i.msg.includes('quebra de linha')));
});

test('QR composto: recorrência em 80..99', () => {
  const corpo =
    '000201' +
    tlv('26', tlv('00', 'br.gov.bcb.pix') + tlv('01', 'fulano@example.com')) +
    '5204000053039865802BR5913Fulano de Tal6008BRASILIA62070503***' +
    tlv('80', tlv('00', 'br.gov.bcb.pix') + tlv('25', 'pix.example.com/rec/abc123'));
  const r = decode(withCrc(corpo));
  assert.equal(r.tipo, 'composto');
  assert.equal(r.resumo.urlRecorrencia, 'pix.example.com/rec/abc123');
  assert.deepEqual(erros(r), []);
});

test('leitor TLV nunca lança e aponta a posição', () => {
  const r = readTlv('000201AB12');
  assert.equal(r.items.length, 1);
  assert.equal(r.error.kind, 'id');
  assert.equal(r.error.pos, 6);
  assert.doesNotThrow(() => decode('lixo qualquer'));
  assert.doesNotThrow(() => decode(''));
});

test('gerador recusa em vez de cortar: nome longo, txid inválido, valor inválido', () => {
  const r = buildStatic({ chave: 'fulano@example.com', nome: 'N'.repeat(26), cidade: 'BRASILIA', valor: 'abc', txid: 'com espaco' });
  assert.equal(r.payload, '');
  assert.equal(r.erros.length, 3);
});

test('gerador tira acentos e avisa', () => {
  const r = buildStatic({ chave: 'fulano@example.com', nome: 'José Ação', cidade: 'São Paulo' });
  assert.deepEqual(r.erros, []);
  assert.ok(r.payload.includes('5909Jose Acao6009Sao Paulo'));
  assert.equal(r.avisos.length, 2);
});

test('texto livre não pode estourar o campo 26', () => {
  const r = buildStatic({ chave: 'fulano@example.com', nome: 'A', cidade: 'B', infoAdicional: 'x'.repeat(70) });
  assert.ok(r.erros.some((e) => e.includes('texto livre')));
});

test('parseAmount', () => {
  assert.equal(parseAmount('25,9'), '25.90');
  assert.equal(parseAmount('R$ 1.234,56'), '1234.56');
  assert.equal(parseAmount('10.5'), '10.50');
  assert.equal(parseAmount(''), '');
  assert.equal(parseAmount('0'), null);
  assert.equal(parseAmount('1,234'), null);
});

test('chaves: tipos do manual 2.5.1', () => {
  assert.equal(classifyKey('fulano_da_silva.recebedor@example.com').tipo, 'email');
  assert.equal(classifyKey('+5561912345678').tipo, 'telefone');
  assert.equal(classifyKey('+5561912345678').ok, true);
  assert.equal(classifyKey('123e4567-e12b-12d1-a456-426655440000').tipo, 'aleatoria');
  assert.equal(classifyKey('123E4567-E12B-12D1-A456-426655440000').ok, false);
  assert.equal(classifyKey('00038166000105').tipo, 'cnpj');
  assert.equal(classifyKey('00038166000105').ok, true);
  assert.equal(classifyKey('12ABC34501DE35').rotulo, 'CNPJ alfanumérico');
  assert.equal(classifyKey('12ABC34501DE35').ok, true);
  assert.equal(classifyKey('123.456.789-09').tipo, 'desconhecida');
  assert.equal(classifyKey('61912345678').tipo, 'cpf');
});

test('dígitos verificadores de CPF e CNPJ', () => {
  // CPF fictício de teste com DV válido; não pertence a ninguém conhecido.
  assert.equal(validCpf('12345678909'), true);
  assert.equal(validCpf('12345678900'), false);
  assert.equal(validCpf('11111111111'), false);
  // Exemplos do manual 2.5.1.
  assert.equal(validCnpj('00038166000105'), true);
  assert.equal(validCnpj('12ABC34501DE35'), true);
  assert.equal(validCnpj('12ABC34501DE36'), false);
});

test('normalizeKey', () => {
  assert.equal(normalizeKey('cpf', '123.456.789-09'), '12345678909');
  assert.equal(normalizeKey('telefone', '(61) 91234-5678'), '+5561912345678');
  assert.equal(normalizeKey('telefone', '+55 61 91234-5678'), '+5561912345678');
  assert.equal(normalizeKey('email', 'Fulano@Example.com'), 'fulano@example.com');
  assert.equal(normalizeKey('cnpj', '12.ABC.345/01DE-35'), '12ABC34501DE35');
});
