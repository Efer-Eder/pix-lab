# Fontes das regras

Documento base: **Manual de Padrões para Iniciação do Pix, versão 2.10.0**, Banco Central do Brasil, parte do
Regulamento do Pix. Lido em 2026-12-10 em
<https://www.bcb.gov.br/content/estabilidadefinanceira/pix/Regulamento_Pix/II_ManualdePadroesparaIniciacaodoPix.pdf>.
A capa aponta uma versão 2.11.0-rc1, que não foi lida.

As páginas abaixo são as do PDF da versão 2.10.0.

## Conferido no manual

| Regra | Onde |
| --- | --- |
| O BR Code segue o EMV QRCPS no modo MPM (QR apresentado por quem recebe) | 2.1, p. 6 |
| Tipos de QR: estático, dinâmico e composto | 2.4, p. 7 e 8 |
| GUI do Pix é `br.gov.bcb.pix` (14 caracteres), sem diferenciar maiúsculas | 2.5 e nota 10, p. 8 |
| Conta Pix em um ID de 26 a 51; faixa 80 a 99 como complemento | 2.5, p. 8 e 9 |
| Formato das chaves: e-mail, CPF ou CNPJ só com os caracteres (CNPJ pode ser alfanumérico, ex. `12ABC34501DE35`), telefone `+5561912345678`, chave aleatória com hífens | 2.5.1, p. 9 |
| URLs (locations) sem prefixo de protocolo, acesso só por HTTPS, até 77 caracteres | 2.5.2, p. 10 |
| Estático: 26-00 GUI, 26-01 chave (1 a 77), 26-02 infoAdicional (1 a 72), 26-03 fss (8, ISPB) | 2.6, p. 11 |
| Chave, infoAdicional e fss dividem os 99 caracteres do campo 26 | 2.6.1, p. 11 e 12 |
| fss com ISPB indica Pix Saque | 2.6.1, p. 12 |
| txid estático (62-05): até 25 caracteres, só `a-z`, `A-Z` e `0-9`; `***` quando não houver | 2.6.2 e nota 25, p. 12 |
| 62-05 sempre presente no BR Code | nota 21, p. 11 |
| Exemplo estático, CRC `1D3D` | 2.6.3, p. 13 e 14 |
| Nome (59) obrigatório no BR Code; o app mostra o nome do DICT | 2.6.3 e nota 26, p. 12 e 13 |
| CRC16: polinômio `0x1021`, valor inicial `0xFFFF`, incluindo `6304` | nota 28, p. 13 |
| Dinâmico: 26-25 URL (1 a 77); valor e txid do BR Code são ignorados | 2.7, p. 14 e 15 |
| 01 = `12`: não deve ser usado mais de uma vez | 2.7.2, p. 26 |
| Exemplo dinâmico, CRC `64E4` | 2.7.2, p. 26 e 27 |
| Composto: URL de recorrência no subcampo 25 de um ID de 80 a 99 | 2.8.3, p. 30 |
| Copia e cola é exatamente a sequência do QR | 3.1, p. 38 |

## Não verificado no manual do Pix

O manual remete ao Manual do BR Code e à especificação EMV para os campos nativos. Estas regras vêm de lá e não foram
conferidas neste projeto:

- 00 como primeiro campo do payload.
- 01 = `11` como QR reutilizável.
- 52 com 4 dígitos; 52, 53, 58 e 60 obrigatórios (o manual só mostra os valores no exemplo: `0000`, `986`, `BR`).
- 54: dígitos com ponto decimal, até 13 caracteres.
- 59 com até 25 caracteres e 60 com até 15.
- Conjunto de caracteres. O manual do Pix não fala de acento; a página avisa e o gerador tira os acentos.
- Tamanho contado em caracteres. Com acento, um gerador que conte bytes UTF-8 declara outro tamanho.

## Regra do CNPJ alfanumérico

O dígito verificador usa o valor ASCII de cada caractere menos 48, com os mesmos pesos do CNPJ numérico. O manual não
descreve o cálculo; ele foi conferido contra os dois exemplos do próprio manual (`00038166000105` e `12ABC34501DE35`),
que estão nos testes.
