import { test } from 'node:test';
import assert from 'node:assert/strict';
import { encode } from '../site/js/qr/encoder.js';
import { decodeMatrix } from '../site/js/qr/decoder.js';
import { buildStatic } from '../site/js/pix/brcode.js';
import { qrSvg } from '../site/js/qrsvg.js';

const PAYLOADS = [
  buildStatic({ chave: '123e4567-e12b-12d1-a456-426655440000', nome: 'Fulano de Tal', cidade: 'BRASILIA' }).payload,
  buildStatic({ chave: 'fulano@example.com', nome: 'Loja Exemplo', cidade: 'SAO PAULO', valor: '49,90', txid: 'PEDIDO2026A', infoAdicional: 'Camiseta azul' }).payload,
  buildStatic({ chave: '+5561912345678', nome: 'Fulano de Tal', cidade: 'BRASILIA', valor: '0,01' }).payload,
];

test('o QR do Pix gerado é lido de volta com o mesmo texto', () => {
  for (const p of PAYLOADS) {
    assert.ok(p.length > 0);
    for (const ecc of ['L', 'M', 'Q', 'H']) {
      const q = encode(p, { ecc });
      const r = decodeMatrix(q.modules);
      assert.equal(r.text, p);
    }
  }
});

test('qrSvg devolve SVG só com números e a margem de 4 módulos', () => {
  const { svg, version } = qrSvg(PAYLOADS[0]);
  const n = 17 + 4 * version + 8;
  assert.ok(svg.startsWith('<svg'));
  assert.ok(svg.includes(`viewBox="0 0 ${n} ${n}"`));
  assert.ok(!svg.includes('Fulano'));
});
