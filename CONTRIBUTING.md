# Como contribuir

- Abra uma issue antes de mudanças grandes.
- Toda regra nova precisa de fonte: a seção do Manual de Padrões para Iniciação do Pix ou outro documento oficial. Sem fonte, a regra entra marcada como não verificada (veja `docs/fontes.md`).
- Testes com payloads montados à mão e chaves fictícias (`example.com`, chave aleatória de exemplo do manual, CPF de teste). Nunca chave real de pessoa.
- Sem dependências e sem build: `npm test` roda com `node --test`.
- Texto em português do Brasil.
