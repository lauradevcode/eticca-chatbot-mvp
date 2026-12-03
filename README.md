# ETICCA + IGREEN — Chatbot WhatsApp (MVP)

Aplicação funcional em Node.js + Express + PostgreSQL, pronta para hospedar no Railway.

## O que vem pronto
- Login com senha administrativa e cookie assinado (12h)
- Painel para criar, atualizar e excluir menus e opções
- Fluxos iniciais: Menu principal > IGREEN / ETICCA > Loja
- Simulador dos menus conectado ao banco, sem consumir a API da Meta
- Agendamento de funcionamento, dias de semana, atraso de resposta (0–60 segundos), ativação/pausa
- Webhook Meta `GET /webhook` (verificação) e `POST /webhook` (HMAC-SHA256)
- Identificação de mensagens duplicadas e armazenamento de estado por contato
- Encaminhamento para humano, com pausa de automação daquela conversa
- Fila de respostas em PostgreSQL, logs de mensagens e indicação de erros
- `META_SEND_ENABLED=false` por padrão (nenhuma mensagem real é enviada)

## Antes de começar
Precisará de uma conta Railway, de um repositório GitHub e de acesso ao Meta for Developers com uma conta empresarial autorizada. Não envie segredos ou senhas a terceiros pelo WhatsApp.

## A. Primeiro deploy no Railway
1. Extraia o ZIP e coloque **o conteúdo** da pasta `eticca-chatbot-mvp` em um repositório **privado** no GitHub.
2. Railway > New Project > Deploy from GitHub Repo > selecione o repositório.
3. Clique em `+ New` > `Database` > `PostgreSQL` dentro do mesmo projeto.
4. No serviço do backend > `Variables`, configure:
   - `DATABASE_URL=${{Postgres.DATABASE_URL}}` (use a referência do nome REAL do serviço Postgres no seu projeto)
   - `ADMIN_PASSWORD=` senha forte exclusiva, com no mínimo 12 caracteres
   - `SESSION_SECRET=` chave aleatória com no mínimo 24 caracteres (recomendado 48+)
   - `META_VERIFY_TOKEN=` uma chave aleatória para verificar o webhook (não é seu access token)
   - `META_SEND_ENABLED=false`
5. Clique em Deploy; no serviço backend, em Settings > Networking > Generate Domain (HTTPS).
6. Abra `https://DOMINIO.up.railway.app/health` e confirme `{"ok":true,"metaSendEnabled":false}`.
7. Acesse a URL principal, entre com `ADMIN_PASSWORD`, abra **Simulador**, digite `1` e navegue pelos fluxos.
8. Salve uma opção de teste no painel > Menus. Confirme que ela aparece no Simulador sem novo deploy.

> Se o Railway nomear o serviço PostgreSQL como `Postgres`, a referência costuma ser `${{Postgres.DATABASE_URL}}`. Se o nome for outro, ajuste. **Não use a URL pública do banco** no backend quando a conexão privada estiver disponível.

## B. Conectar o ambiente de testes da Meta
1. Entre em https://developers.facebook.com/apps/ e crie um app do tipo/caso de uso WhatsApp (nome da tela pode variar).
2. No painel WhatsApp > API Setup, obtenha:
   - Número de TESTE e `Phone Number ID` (identificador, não telefone)
   - `Temporary access token` (expira; apenas testes)
   - `App Secret` em App Settings > Basic (se precisar, revele com autenticação)
3. Em Railway > Variables, adicione:
   - `META_PHONE_NUMBER_ID` = ID do número remetente de teste
   - `META_ACCESS_TOKEN` = access token temporário (depois, trocar por token de produção)
   - `META_APP_SECRET` = App Secret da Meta
   - `META_VERIFY_TOKEN` = a mesma chave de verificação do passo A
   - `META_GRAPH_VERSION=v26.0` (confirme versão suportada pelo app; ajuste se necessário)
   - Mantenha `META_SEND_ENABLED=false` para a primeira validação.
4. Em Meta > WhatsApp > Configuration / Webhooks:
   - Callback URL: `https://SEU-DOMINIO.up.railway.app/webhook`
   - Verify Token: valor exato de `META_VERIFY_TOKEN`
   - Assine o campo **messages**. Confirme também a associação do app à WABA, se exigida na interface.
5. Em Meta > API Setup, inclua seu telefone como destinatário de teste autorizado. **Não publique o número real da cliente nessa fase**.
6. Teste se o webhook é validado. Para testar envios reais com número de teste, altere **somente depois** `META_SEND_ENABLED=true` e envie uma mensagem para o remetente de teste a partir do número autorizado, dentro das regras da janela de atendimento.
7. Veja o painel **Envios**. `sent` = API aceitou; não garante entrega, leitura ou ausência de cobrança. `failed` = verificar erro. `simulated` = modo seguro sem envio.

## C. Produção
- A cliente deve autorizar e conectar a conta empresarial e o número. Verifique elegibilidade para coexistência com WhatsApp Business antes de migrar o número.
- Substitua o token temporário por token adequado de produção concedido à WABA, com as permissões necessárias.
- Garanta os campos fiscais, verificação comercial e cobrança aplicáveis na Meta, conforme o caso.
- Configure limites, backups do PostgreSQL e política de retenção de dados.
- Teste com poucos contatos, revise atendimento humano e somente depois habilite envios reais.

## Segurança e operação
- Os dados estão no PostgreSQL (evite banco em disco efêmero do Railway).
- Cookies de login são HttpOnly, SameSite=Strict, com assinatura HMAC e expiração. Defina HTTPS em produção.
- Webhooks são validados com o `META_APP_SECRET` e assinatura `X-Hub-Signature-256`.
- O sistema descarta webhooks duplicados pelo `message_id`.
- Há verificação de origem para mutações administrativas e limitação de tentativas de login.
- Nunca publique `.env`, credenciais da Meta ou banco no GitHub.
- **Limite do MVP**: atendimento humano ocorre pelo canal externo da cliente; o painel não possui caixa de entrada de mensagens nem envia mensagens manuais. A coexistência com app WhatsApp Business deve ser verificada separadamente.
- **Limite do MVP**: os menus são enviados como texto numerado, compatível com escolhas por números. Botões/listas interativos são uma evolução futura.
- **Limite do MVP**: não reenvia automaticamente mensagens que falharam; elas aparecem no painel para diagnóstico. Se o backend cair durante envio, uma mensagem em `processing` pode exigir intervenção; verifique logs.
- **Limite do MVP**: sem renovação de sessão de login, múltiplos administradores ou auditoria avançada. Para operar muitos clientes, evoluir autenticação, concorrência e isolamento multi-tenant.
- O software não manda mensagem fora da janela do WhatsApp por conta própria; templates aprovados são necessários para iniciar contato fora do período permitido. Regras e tarifas dependem da Meta.
- A interface não executa automação de IA: é um motor de menus e respostas fixas.
- Não há cobrança de ativação obrigatória da Cloud API pela Meta; serviços de implementação e envio de mensagens são coisas distintas.

## Rodar localmente (opcional)
Instale Node.js >=20 e PostgreSQL. Copie `.env.example` para `.env`, preencha `DATABASE_URL`, `ADMIN_PASSWORD`, `SESSION_SECRET`, depois:

```bash
npm install
npm start
```

Abra http://localhost:3000/ . Para conectar a Meta, use domínio HTTPS público no Railway, não `localhost`.

## Contrato de dados dos menus
Cada menu contém `id`, `title`, `body` e `options`. Cada opção tem `label` e **ou** `next` (abre submenu) **ou** `reply` (resposta fixa), e `handoff:true` opcional para parar automação.

## Links úteis
- https://developers.facebook.com/apps/
- https://developers.facebook.com/docs/whatsapp/cloud-api/get-started
- https://www.postman.com/meta/whatsapp-business-platform/documentation/wlk6lh4/whatsapp-cloud-api
- https://docs.railway.com/databases/postgresql
- https://docs.railway.com/variables
