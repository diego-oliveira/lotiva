# Importação de mensagem padrão para nova venda

Em **Vendas → Nova venda → Importar do WhatsApp**, use **Copiar modelo para o
corretor** e envie pelo WhatsApp. O empreendimento é preenchido no modelo quando
já estiver selecionado. O corretor responde com os campos preenchidos e você
cola a mensagem em **Mensagens**. Clique em **Importar mensagem e revisar**.

O preenchimento funciona no próprio Lotiva, sem IA, chave de API ou serviço
externo. O leitor reconhece um campo por linha (`Nome completo: Pessoa Teste`),
valores brasileiros (`R$ 45.000,00`), decimais (`45000.00`) e datas completas
(`30/01/2027` ou `2027-01-30`). Deixe em branco o que não souber. Para ausência
de entrada, informe explicitamente `Entrada: 0`.

Valores abreviados como `45mil`, datas com ano de dois dígitos e campos
conflitantes ficam pendentes para revisão, com aviso. A origem dos campos é
exibida ao lado da revisão. Um material deve corresponder a um comprador e
uma venda. Um comprador adicional pode ser incluído na etapa Documentos do
fluxo existente. O modelo completo fica em `lib/sale-imports/message.ts` e
pode ser visualizado e copiado também pelo celular.

## Documentos e revisão

Você pode anexar até seis PDFs ou imagens (JPG, PNG, WebP), com até 5 MB por
arquivo e 8 MB no total. Os documentos ficam disponíveis para conferência
manual. Nesta versão o leitor não extrai texto dos anexos: somente os campos
da mensagem são preenchidos automaticamente.

A revisão mostra pendências, CPF/e-mail já cadastrados e a disponibilidade do
lote. Ao selecionar um cliente existente, os campos vazios podem ser preenchidos
a partir do cadastro. Confira a titularidade do comprovante e o endereço do
comprador. **Mensagem de pendências para o corretor** prepara um texto para
solicitar as informações que faltam.

Ao confirmar, somente os campos preenchidos atualizam o cliente selecionado;
campos vazios preservam o cadastro. Um novo cliente só é criado após essa
confirmação. CPF ou e-mail já encontrados exigem selecionar o cadastro;
identidades conflitantes bloqueiam a aplicação. A seleção do lote é limitada
ao empreendimento e sua disponibilidade é novamente conferida. O rascunho não
reserva o lote.

A venda ainda passa pelas etapas existentes de lote, pagamento, documentos e
revisão. Preço diferente do cadastro/proposta exige confirmação do preço
autorizado ou negociação no fluxo de propostas. Condições que não vieram da
mensagem exigem preenchimento ou confirmação explícita. O sistema calcula as
parcelas e gera o contrato com o template existente.

## Armazenamento e instalação

A migration `20261218120000_sale_import_drafts` cria a tabela de rascunhos.
Execute `npx prisma generate` e `npx prisma migrate deploy` no ambiente de
destino. O container de produção já executa as migrations ao iniciar. Não há
novas variáveis de ambiente obrigatórias nem dependências de OCR ou IA.

Os anexos ficam em `DOCUMENT_STORAGE_DIR/sale-imports/<uuid>/` (por padrão,
`storage/documents/sale-imports/`). Nunca são gravados em `public/uploads`.
Os downloads exigem sessão, autoria do rascunho e permissão atual de venda no
empreendimento. Mensagem, leitura e revisão ficam no PostgreSQL. Inclua o
volume de documentos e o banco nos backups.

Rascunhos podem ser retomados pelo autor. Salve a revisão antes de sair; as
edições não têm autosave. Após preencher uma venda, o rascunho permite retomar
o preenchimento sem criar outro cliente. Isso não indica que a venda tenha
sido concluída. É possível excluir rascunhos e seus anexos pela tela. Não há
expurgo automático nesta versão. Há limite de 20 novos rascunhos/hora/usuário
e controle de versão para edições concorrentes.

## Validação

`node --import tsx --test tests/sale-imports.test.ts` cobre modelo vazio,
leitura do padrão, valores/datas brasileiros, evidências, conflitos, CPF,
pendências e identificação de cadastros. Não utiliza serviços externos.
