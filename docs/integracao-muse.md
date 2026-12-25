# Integração externa do Lotiva com Muse

A API v1 permite consultar empreendimentos/lotes e criar rascunhos para revisão
humana. Não utiliza a rota interna de propostas, que reserva lotes. Nenhum
cliente, proposta, reserva, venda, cobrança ou contrato é criado por esta API.
Não há endpoint de aprovação externa nesta versão.

## Endereços e autenticação

- Gerenciamento das chaves: `/integrations`, no menu Administração.
- Base da API: `https://<host-do-ambiente>/api/integrations/v1`.
- OpenAPI 3: `/api/integrations/v1/openapi.json` (pública, sem dados de clientes).
- Cópia de referência: `docs/lotiva-integration.openapi.json`. Seu host é um
  placeholder, não um ambiente publicado. Prefira a documentação dinâmica,
  que usa `AUTH_URL`/`NEXTAUTH_URL` do ambiente real.

Cabeçalho: `Authorization: Bearer <chave-dedicada>`.

Um administrador gera a chave para empreendimentos específicos, selecionando
os escopos `lotes:consultar`, `rascunhos:criar` e `rascunhos:consultar` e validade
de 7, 30 ou 90 dias. A chave é exibida uma única vez; só sua impressão SHA-256
fica no banco. A listagem mostra uma dica parcial. Cadastre a chave somente no
formulário seguro do conector. Não envie em chat, URL, documento ou log.
Revogue no Lotiva e gere outra chave para rotacionar.

As chaves pertencem ao seu criador e ao ambiente (`test` ou `production`). Cada
chamada confere escopo, validade, revogação, grants e permissão atual do
responsável no empreendimento. As chaves não são aceitas nas APIs internas.
Não use cookies do usuário nem `CRON_SECRET`. O Compose de produção fixa o
ambiente como `production`; o Compose de teste fixa como `test`.

## Contrato

| Método | Rota relativa à base | Escopo |
| --- | --- | --- |
| GET | `/empreendimentos` | `lotes:consultar` |
| GET | `/lotes?empreendimento=<id-ou-nome-exato>&quadra=A&lote=1` | `lotes:consultar` |
| POST | `/propostas/rascunhos` | `rascunhos:criar` |
| GET | `/propostas/rascunhos/<protocolo>` | `rascunhos:consultar` |

Prefira o ID retornado por `/empreendimentos`. Nomes idênticos entre projetos
permitidos retornam conflito; nomes não autorizados não são revelados. O status
é `disponivel`, `reservado`, `vendido` ou `bloqueado`. Venda/reserva efetiva
prevalece sobre um status cadastral inconsistente. Dinheiro é retornado como
string com duas casas, por exemplo `"45000.00"`; área é número em m².

### Exemplo de criação — somente dados fictícios

```json
{
  "empreendimento": "11000000-0000-4000-8000-000000000001",
  "quadra": "A",
  "lote": "1",
  "comprador": {
    "nome": "Pessoa de Teste",
    "email": "pessoa@example.com",
    "cpf": "52998224725"
  },
  "endereco": {
    "logradouro": "Rua de Teste",
    "numero": "10",
    "bairro": "Centro",
    "cidade": "Camaçari",
    "uf": "BA",
    "cep": "42800000"
  },
  "pagamento": {
    "valorVenda": "45000.00",
    "entrada": "5000.00",
    "quantidadeParcelas": 100,
    "primeiroVencimento": "2027-02-01",
    "parcelasEntrada": 1,
    "vencimentoEntrada": "2027-01-01"
  },
  "solicitante": "Corretor de teste"
}
```

Envie `Content-Type: application/json` e `Idempotency-Key: <UUID>`.
O limite do JSON é 30 KB. Datas usam `YYYY-MM-DD`, dinheiro usa strings decimais
com duas casas e quantidades usam inteiros. Entrada zero deve ser explícita:
`"0.00"`. Para entrada positiva, informe quantidade e vencimento da entrada.
CPF/CEP podem ter pontuação. RG, nascimento, profissão, naturalidade e estado
civil podem ficar ausentes para completar na revisão; as demais regras estão
no OpenAPI. Campos desconhecidos, URLs de anexos, valores calculados pelo
agente e comandos como `aprovado` não são aceitos.

A primeira resposta é HTTP 201 e contém `protocolo` (UUID), `status`
(`pendente_revisao`), `empreendimentoId`, `loteId`, `linkRevisao`, `pendencias`
e `alertas`. Divergência do preço de tabela é um alerta para revisão; a tabela
não é alterada. A disponibilidade é conferida no servidor ao criar o rascunho,
mas não garante disponibilidade futura nem reserva o lote.

Arquivos não são recebidos nesta versão. Envie informações estruturadas e
anexe os documentos no Lotiva durante a revisão. `solicitante` é uma referência
informada pelo conector, não autenticação do corretor. A identidade confiável
na auditoria é a chave e seu responsável no Lotiva.

### Idempotência, acesso e erros

Reutilize o mesmo UUID para todas as tentativas da mesma operação. JSON com
as propriedades reordenadas é considerado igual; mudança de valores, tipos,
espaços ou campos é conteúdo diferente. A mesma chave e conteúdo retornam a
resposta original com HTTP 200 e `Idempotency-Replayed: true`. Outro conteúdo
retorna 409 `IDEMPOTENCY_CONFLICT`. A criação do rascunho e o registro de
idempotência são atômicos: concorrência não cria rascunhos extras. A resposta
original permanece a mesma após edição ou confirmação humana; consulte GET
para o estado atual. A idempotência fica vinculada à credencial e não expira
automaticamente. Rotacionar a credencial cria um novo espaço de idempotência.
Se um rascunho for excluído manualmente, GET retorna 404; repetir a criação com
a chave antiga continua retornando o protocolo original, sem recriá-lo.

GET de rascunho é limitado aos criados pela mesma chave. Não devolve dados
pessoais do comprador, somente estado, link e pendências. `dados_confirmados`
significa que os dados foram aplicados pelo usuário no formulário; não é uma
aprovação comercial nem indica que houve uma venda.

O link de revisão exige login do responsável pelo rascunho ou de um
administrador do empreendimento. Não concede acesso por posse do link. O
responsável pode completar dados, selecionar comprador existente e confirmar
as condições pelo fluxo atual de venda.

Erros têm o formato:

```json
{
  "error": {
    "code": "VALIDATION_ERROR",
    "message": "Confira os campos informados.",
    "fields": [{ "campo": "comprador.cpf", "mensagem": "Confira o CPF." }]
  },
  "requestId": "UUID gerado pelo servidor"
}
```

- 401: chave ausente, inválida, expirada ou revogada.
- 403: ambiente, escopo ou empreendimento não autorizado.
- 404: lote ou rascunho não encontrado.
- 409: lote indisponível, identificação ambígua ou conflito de idempotência.
- 413/415: tamanho ou tipo do corpo inválido.
- 422: validação de campos; use `error.fields`.
- 429: limite de 60 chamadas/minuto/chave; respeite `Retry-After`.
- 500/503: falha interna/indisponibilidade; repita a operação com o mesmo UUID.

Todas as respostas incluem `X-Request-Id` e `Cache-Control: private, no-store`.
Chamadas com chave reconhecida são auditadas, incluindo recusas. A tela mostra
as últimas 50 atividades; não grava o segredo nem o corpo das requisições na
auditoria. O rascunho mantém os dados necessários à revisão, como a importação
manual. O rate limit usa contador compartilhado no PostgreSQL, não memória do
processo. Cabeçalhos HTTP de credenciais devem continuar fora dos logs do proxy.

## Ambiente HTTPS de teste independente

O repositório inclui configuração, mas nenhum novo host é publicado pelo código.
O host reservado para este ambiente é `muse-teste.lotiva.com.br`; confirme que
o DNS A aponta para a VPS antes de emitir o certificado.

1. Escolha um subdomínio e aponte seu DNS para a VPS.
2. Copie `deploy/integration-test.env.example` para `.env.integration-test` e
   configure URL HTTPS, senha de banco e segredo de autenticação exclusivos.
   Configure um e-mail real de revisor e SMTP para fazer login. Não copie a
   base, credenciais de pagamento ou arquivos de clientes da produção.
3. Suba apenas o Compose dedicado:

```sh
docker compose -p lotiva_muse_test --env-file .env.integration-test -f docker-compose.integration-test.yml up -d --build
```

4. Prepare os dados fictícios (o script exige ambiente `test` e nome de banco
   `lotiva_muse_test`, e não roda contra o banco de produção):

```sh
docker compose -p lotiva_muse_test --env-file .env.integration-test -f docker-compose.integration-test.yml exec -T app npx tsx scripts/seed-muse-sandbox.ts
```

5. Configure Nginx a partir de
   `deploy/nginx/lotiva-integration-test.conf.example`, usando a mesma URL
   definida em `TEST_PUBLIC_URL`, e emita o certificado HTTPS pelo Certbot.
6. Entre no host de teste, acesse `/integrations` e crie uma chave de teste
   restrita ao empreendimento fictício. Envie ao Muse somente a URL base e a
   URL do OpenAPI; cadastre o segredo no formulário seguro do conector.

O banco, rede e volumes desse projeto Compose são independentes. O app escuta
apenas em loopback (`127.0.0.1:3101`) e precisa do proxy HTTPS. Não combine esse
arquivo com o Compose de produção. Não há conexões de pagamentos ou token de
assinatura no ambiente dedicado. Os lotes fictícios são: quadra A, lote 1
disponível, 2 reservado, 3 vendido, 4 bloqueado.

Para parar o ambiente sem remover os dados:

```sh
docker compose -p lotiva_muse_test --env-file .env.integration-test -f docker-compose.integration-test.yml stop
```

## Testes locais

- `node --import tsx --test tests/external-integrations.test.ts`
- `npm run test:muse:integration`

O teste integrado aceita somente PostgreSQL local, cria um schema exclusivo,
aplica migrations e apaga esse schema ao terminar. Exercita autenticação,
escopos, isolamento, expiração, revogação, disponibilidade efetiva, validação,
retries concorrentes, rate limit, auditoria e ausência de alterações em
compradores, propostas, reservas e vendas.
