# Pix Lab

Playground open source de **BR Code Pix** para devs. Cole um Pix copia e cola e veja a árvore de campos (TLV) com
nomes legíveis, o CRC16 conferido (e o valor certo quando ele estiver errado) e os erros que mais aparecem. Também gera
Pix estático com o QR na tela.

**No ar:** https://efer.online/projeto/pix-lab/

Tudo roda no navegador. Nada é enviado para servidor, nada vai para a URL e nada fica guardado. A única chamada de rede
da página é a dos números do repositório na API pública do GitHub.

## O que faz

- **Decodificar:** lê os campos 00, 01, 26 a 51 (GUI `br.gov.bcb.pix`, chave, texto livre, fss e URL do location),
  52, 53, 54, 58, 59, 60, 61, 62 (com o txid em 62-05), 80 a 99 (recorrência do QR composto) e 63.
- **Conferir:** CRC16, campos obrigatórios, tamanho declarado de cada campo (e qual tamanho faria a leitura fechar),
  nome acima de 25 caracteres, cidade acima de 15, acento, txid fora das regras, URL com `https://`, valor com vírgula,
  formato da chave (e-mail, CPF, CNPJ numérico ou alfanumérico, telefone, chave aleatória).
- **Gerar:** Pix estático a partir de chave, nome, cidade, valor, txid e texto livre, com QR em SVG. Não corta nada em
  silêncio: o que passa do limite vira erro.
- **Pix dinâmico:** só é decodificado. A URL do location aparece, mas a página não acessa a rede.

## Fontes

A base é o **Manual de Padrões para Iniciação do Pix, versão 2.10.0**, do Banco Central do Brasil
([PDF](https://www.bcb.gov.br/content/estabilidadefinanceira/pix/Regulamento_Pix/II_ManualdePadroesparaIniciacaodoPix.pdf)).
Seções usadas: 2.4 (tipos de QR), 2.5 (GUI e campos extensíveis), 2.5.1 (formato das chaves), 2.5.2 (URLs dos
locations), 2.6 a 2.6.3 (QR estático, txid e exemplo), 2.7 e 2.7.2 (QR dinâmico e exemplo), 2.8.3 (QR composto) e
3.1 (Pix copia e cola).

Algumas regras não estão escritas no manual do Pix: ele remete ao Manual do BR Code e à especificação EMV QRCPS-MPM,
que eu não conferi aqui. Na página e no código elas aparecem como **não verificadas**:

| Regra | Situação |
| --- | --- |
| Nome (59) com até 25 caracteres | não verificado no manual do Pix |
| Cidade (60) com até 15 caracteres | não verificado no manual do Pix |
| Valor (54) com ponto decimal e até 13 caracteres | não verificado no manual do Pix |
| Campo 01 = 11 quer dizer reutilizável | não verificado (o manual só descreve o 12, uso único) |
| Campos 52, 53, 58 e 60 obrigatórios | o manual mostra no exemplo; obrigatoriedade não verificada |
| Conjunto de caracteres e acentos | o manual do Pix não define |

O detalhe de cada regra, com a seção do manual, está em [docs/fontes.md](docs/fontes.md).

## Testes

```sh
npm test
```

Sem dependências: `node --test` (Node 22 ou mais novo). Os testes usam os dois exemplos literais do manual (estático
com CRC `1D3D` e dinâmico com CRC `64E4`), os exemplos de chave da seção 2.5.1 (inclusive o CNPJ alfanumérico) e
payloads com defeito montados à mão. Toda chave, nome e URL dos testes é fictícia.

## Rodar local

```sh
npm run dev
```

Abre em `http://localhost:5179`. Não há etapa de build: o que está em `site/` é o que vai para o ar.

## Estrutura

```
site/
  index.html          página e app
  js/pix/brcode.js    CRC16, leitor TLV, diagnóstico e gerador
  js/pix/keys.js      tipos de chave, CPF e CNPJ
  js/qr/              codificador de QR (o mesmo do QR Livre)
  js/app.js           interface
test/                 node --test
deploy/               publicação em efer.online (o host não fica no repositório)
```

O codificador de QR veio do [QR Livre](https://github.com/Efer-Eder/qr-livre), outro projeto meu, também MIT.

## Licença

MIT. Veja [LICENSE](LICENSE).
