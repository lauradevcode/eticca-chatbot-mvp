import 'dotenv/config';
import express from 'express';
import pg from 'pg';
import helmet from 'helmet';
import rateLimit from 'express-rate-limit';
import crypto from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const app = express();
app.set('trust proxy', 1);
app.disable('x-powered-by');
app.use(helmet({contentSecurityPolicy: {directives: {defaultSrc:["'self'"],scriptSrc:["'self'"],styleSrc:["'self'"],imgSrc:["'self'","data:"],connectSrc:["'self'"],objectSrc:["'none'"],frameAncestors:["'none'"]}}}));
const PORT = Number(process.env.PORT || 3000);
const SECRET = process.env.SESSION_SECRET || '';
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || '';
const VERIFY_TOKEN = process.env.META_VERIFY_TOKEN || '';
const APP_SECRET = process.env.META_APP_SECRET || '';
const PHONE_ID = process.env.META_PHONE_NUMBER_ID || '';
const ACCESS_TOKEN = process.env.META_ACCESS_TOKEN || '';
const PROVIDER = (process.env.WHATSAPP_PROVIDER || 'meta').toLowerCase();
const SEND_ENABLED = PROVIDER === 'evolution' ? process.env.EVOLUTION_SEND_ENABLED === 'true' : process.env.META_SEND_ENABLED === 'true';
const EVO_URL = (process.env.EVOLUTION_API_URL || '').replace(/\/$/,'');
const EVO_KEY = process.env.EVOLUTION_API_KEY || '';
const EVO_INSTANCE = process.env.EVOLUTION_INSTANCE || 'eticca';
const EVO_WEBHOOK_SECRET = process.env.EVOLUTION_WEBHOOK_SECRET || '';
const EVO_WEBHOOK_TOKEN = process.env.EVOLUTION_WEBHOOK_TOKEN || '';
const GRAPH_VERSION = process.env.META_GRAPH_VERSION || 'v26.0';
if(!process.env.DATABASE_URL || ADMIN_PASSWORD.length<12 || SECRET.length<24) {
  console.error('Faltam DATABASE_URL, ADMIN_PASSWORD (min 12) ou SESSION_SECRET (min 24).');
  process.exit(1);
}
if (PROVIDER === 'meta' && SEND_ENABLED && (!APP_SECRET || !PHONE_ID || !ACCESS_TOKEN || !VERIFY_TOKEN)) {
  console.error('Envio ativo requer META_APP_SECRET, META_PHONE_NUMBER_ID, META_ACCESS_TOKEN e META_VERIFY_TOKEN.');
  process.exit(1);
}
if (!['meta','evolution'].includes(PROVIDER)) throw new Error('WHATSAPP_PROVIDER inválido');
if (PROVIDER === 'evolution' && SEND_ENABLED && (!EVO_URL || !EVO_KEY)) throw new Error('Evolution requer EVOLUTION_API_URL e EVOLUTION_API_KEY');
const pool = new pg.Pool({connectionString:process.env.DATABASE_URL, max:6, connectionTimeoutMillis:10000});
pool.on('error',e=>console.error('Postgres idle:',e.message));
const q=(sql,args=[])=>pool.query(sql,args);
const seedMenus = [
 {id:'inicio', title:'Menu principal',body:'Olá! Seja bem-vindo(a) ao nosso atendimento. Escolha uma área:',options:[{label:'IGREEN',next:'igreen'},{label:'ETICCA',next:'eticca'}]},
 {id:'igreen',title:'IGREEN',body:'Como podemos ajudar você na IGREEN?',options:[{label:'Avaliação da conta',reply:'Você escolheu Avaliação da conta. Nossa equipe seguirá com seu atendimento.',handoff:true},{label:'Entrega de documentos',reply:'Você escolheu Entrega de documentos. Descreva o que precisa entregar; nossa equipe continuará o atendimento.',handoff:true},{label:'Telefonia celular',reply:'Você escolheu Telefonia celular. Nossa equipe dará continuidade.',handoff:true},{label:'Dúvidas, elogios e sugestões',reply:'Conte-nos sua dúvida ou sugestão. Nossa equipe responderá assim que possível.',handoff:true},{label:'Voltar ao início',next:'inicio'}]},
 {id:'eticca',title:'ETICCA',body:'Qual assunto você deseja tratar?',options:[{label:'Loja',next:'loja'},{label:'Treinamento',reply:'Conheça nossos treinamentos ETICCA!\n\nConfira as informações e os treinamentos disponíveis:\nhttps://www.eticcaparatodos.com.br/treinamentos/\n\nCurso de Capelania — pagamento: R$ 300,00\nhttps://mpago.la/2EjLzZF\n\nAtenção: o link de pagamento pode demorar um pouquinho para abrir. Aguarde alguns instantes até carregar completamente.\n\nSe precisar de ajuda, nossa equipe poderá continuar seu atendimento.',handoff:true},{label:'Inteligência Interpessoal',reply:'Você escolheu Inteligência Interpessoal. Nossa equipe continuará o atendimento.',handoff:true},{label:'Coach',reply:'Você escolheu Coach. Nossa equipe continuará o atendimento.',handoff:true},{label:'Capelania',reply:'Conheça nossos treinamentos ETICCA!\n\nConfira as informações e os treinamentos disponíveis:\nhttps://www.eticcaparatodos.com.br/treinamentos/\n\nCurso de Capelania — pagamento: R$ 300,00\nhttps://mpago.la/2EjLzZF\n\nAtenção: o link de pagamento pode demorar um pouquinho para abrir. Aguarde alguns instantes até carregar completamente.\n\nSe precisar de ajuda, nossa equipe poderá continuar seu atendimento.',handoff:true},{label:'Dúvidas, elogios e sugestões',reply:'Descreva sua mensagem. Nossa equipe dará continuidade ao atendimento.',handoff:true},{label:'Voltar ao início',next:'inicio'}]},
 {id:'loja',title:'ETICCA · Loja',body:'Escolha a categoria de produtos:',options:[{label:'Para você',reply:'Você escolheu produtos para você. Nossa equipe poderá apresentar as opções disponíveis.',handoff:true},{label:'Para coachees',reply:'Você escolheu produtos para coachees. Nossa equipe continuará o atendimento.',handoff:true},{label:'Voltar à ETICCA',next:'eticca'},{label:'Menu principal',next:'inicio'}]}
];
// Textos de atendimento com quebras de linha reais; URLs em linhas separadas.
const capelaniaInfo = 'Curso de Capelania ETICCA\n\nConheça o treinamento, conteúdo e informações:\nhttps://www.eticcaparatodos.com.br/treinamentos/\n\nValor informado: R$ 300,00.\n\nPara receber o link de pagamento, digite 1.\nPara falar com uma atendente, digite 2.\nPara voltar à ETICCA, digite 3.';
const capelaniaMenu = {id:'capelania',title:'Capelania',body:'Curso de Capelania ETICCA — R$ 300,00\n\nInformações sobre o treinamento:\nhttps://www.eticcaparatodos.com.br/treinamentos/\n\nLink para pagamento:\nhttps://mpago.la/2EjLzZF\n\nApós pagar, envie o comprovante aqui no chat. Uma atendente verificará o pagamento e responderá você.\n\nComo deseja continuar?',options:[{label:'Enviar comprovante ou falar com atendente',reply:'Pode enviar o comprovante de pagamento aqui nesta conversa. Nossa atendente irá verificar e responder você. Para voltar ao atendimento automático, envie MENU.',handoff:true},{label:'Voltar à ETICCA',next:'eticca'},{label:'Menu principal',next:'inicio'}]};
const pagamentoMenu = {id:'capelania_pagamento',title:'Pagamento Capelania',body:'Curso de Capelania ETICCA — R$ 300,00\n\nLink de pagamento:\nhttps://mpago.la/2EjLzZF\n\nApós realizar o pagamento, envie o comprovante aqui nesta conversa. Uma atendente irá verificar o pagamento e responder você.\n\nPrecisa de ajuda?',options:[{label:'Falar com uma atendente',reply:'Certo! Sua solicitação foi encaminhada à equipe. Se já pagou, informe aqui para que a equipe confira o pagamento.',handoff:true},{label:'Voltar à Capelania',next:'capelania'},{label:'Menu principal',next:'inicio'}]};
const atendenteOption = {label:'Falar com uma atendente',reply:'Seu atendimento foi encaminhado para nossa equipe. Escreva sua dúvida nesta conversa e aguarde o retorno.',handoff:true};
const defaultSettings={enabled:true,mode:'always',start:'08:00',end:'18:00',days:[1,2,3,4,5],delaySeconds:3,timezone:'America/Sao_Paulo',welcomeMenu:'inicio'};
async function init(){
 await q(`CREATE TABLE IF NOT EXISTS app_settings (id int PRIMARY KEY, data jsonb NOT NULL)`);
 await q(`CREATE TABLE IF NOT EXISTS flow_menus (id text PRIMARY KEY, title text NOT NULL, body text NOT NULL, options jsonb NOT NULL, position integer NOT NULL DEFAULT 0)`);
 await q(`CREATE TABLE IF NOT EXISTS contacts (wa_id text PRIMARY KEY, menu_id text NOT NULL DEFAULT 'inicio', paused boolean NOT NULL DEFAULT false, updated_at timestamptz NOT NULL DEFAULT now())`);
 await q(`CREATE TABLE IF NOT EXISTS incoming (message_id text PRIMARY KEY, wa_id text NOT NULL, text text, received_at timestamptz NOT NULL DEFAULT now())`);
 await q(`CREATE TABLE IF NOT EXISTS outgoing (id bigserial PRIMARY KEY, wa_id text NOT NULL, body text NOT NULL, due_at timestamptz NOT NULL, status text NOT NULL DEFAULT 'pending', attempts integer NOT NULL DEFAULT 0, error text, sent_at timestamptz, message_id text)`);
 await q(`CREATE INDEX IF NOT EXISTS outgoing_pending_idx ON outgoing(status,due_at)`);
 await q(`INSERT INTO app_settings(id,data) VALUES(1,$1) ON CONFLICT DO NOTHING`,[defaultSettings]);
 for(let i=0;i<seedMenus.length;i++){const m=seedMenus[i];await q(`INSERT INTO flow_menus(id,title,body,options,position) VALUES($1,$2,$3,$4,$5) ON CONFLICT DO NOTHING`,[m.id,m.title,m.body,JSON.stringify(m.options),i])}
 // Atualiza o link antigo em respostas já salvas, preservando demais personalizações.
 await q(`UPDATE flow_menus SET options=(
   SELECT jsonb_agg(
     CASE WHEN item->>'label' IN ('Treinamento','Capelania')
       AND position($2 in coalesce(item->>'reply','')) > 0
       THEN jsonb_set(item,'{reply}',to_jsonb(replace(item->>'reply',$2,$3)))
       ELSE item END ORDER BY ord)
   FROM jsonb_array_elements(options) WITH ORDINALITY AS arr(item,ord)
 ) WHERE id=$1 AND options::text LIKE '%' || $2 || '%'`,['eticca',"https://www.mercadopago.com.br/checkout/v1/payment/redirect/68f0fbb1-fc42-4afb-94c4-01aceb3d86c3/payment-option-form/?source=link&router-request-id=28408101-891d-4480-9fb0-f4070250aca6&preference-id=3937523841-6c5cea48-8142-4ae5-b27a-0a9358059914&p=68d3941f82567aee94acffa5d79df703",'https://mpago.la/2EjLzZF']);

 // Acrescenta os menus novos sem substituir menus personalizados já existentes.
 for(const m of [capelaniaMenu,pagamentoMenu]){
  await q('INSERT INTO flow_menus(id,title,body,options,position) VALUES($1,$2,$3,$4,(SELECT coalesce(max(position),0)+1 FROM flow_menus)) ON CONFLICT DO NOTHING',[m.id,m.title,m.body,JSON.stringify(m.options)]);
 }
 // Corrige apenas respostas antigas de Capelania/Treinamento com link conhecido.
 // Preserva qualquer resposta personalizada que não corresponda ao conteúdo antigo.
 const currentMenus=await q("SELECT id,options FROM flow_menus WHERE id IN ('eticca','inicio','igreen','loja')");
 for(const menu of currentMenus.rows){
  let changed=false;
  const opts=menu.options.map(opt=>{
   const o={...opt};
   if(menu.id==='eticca'&&['Capelania','Treinamento'].includes(o.label)&&typeof o.reply==='string'&&
      (o.reply.includes('mpago.la/2EjLzZF')||o.reply.includes('mercadopago.com.br/checkout/v1/payment/redirect')||
       /^Você escolheu (Capelania|Treinamento)\./.test(o.reply))){
    delete o.reply;delete o.handoff;o.next='capelania';changed=true;
   }
   return o;
  });
  if(menu.id==='eticca'&&!opts.some(o=>o.label==='Capelania')){opts.push({label:'Capelania',next:'capelania'});changed=true;}
  if(!opts.some(o=>o.label==='Falar com uma atendente')){opts.push({...atendenteOption});changed=true;}
  if(changed)await q('UPDATE flow_menus SET options=$2 WHERE id=$1',[menu.id,JSON.stringify(opts)]);
 }
 // Sincroniza o fluxo de Capelania já salvo no banco: pagamento direto, sem etapa redundante.\n await q('UPDATE flow_menus SET body=$2,options=$3 WHERE id=$1',[capelaniaMenu.id,capelaniaMenu.body,JSON.stringify(capelaniaMenu.options)]);\n // Atualiza a orientação de comprovante nos menus já persistidos, sem alterar outras opções.
 await q(`UPDATE flow_menus SET body=replace(body,$2,$3) WHERE id=$1 AND position($2 in body)>0`,['capelania_pagamento',"Após concluir, guarde o comprovante. O pagamento não é confirmado automaticamente por este chatbot.","Após realizar o pagamento, envie o comprovante aqui nesta conversa. Uma atendente irá verificar o pagamento e responder você."]);
 // Corrige mensagens antigas que tenham sequências literais de quebra de linha.
 const allMenus=await q('SELECT id,body,options FROM flow_menus');
 for(const menu of allMenus.rows){
  const fix=s=>typeof s==='string'?s.replace(/\\r\\n|\\n/g,'\n'):s;
  const body=fix(menu.body);
  const options=menu.options.map(o=>({...o,reply:fix(o.reply)}));
  if(body!==menu.body||options.some((o,i)=>o.reply!==menu.options[i].reply))
   await q('UPDATE flow_menus SET body=$2,options=$3 WHERE id=$1',[menu.id,body,JSON.stringify(options)]);
 }

}
function sessionToken(exp){ const body=Buffer.from(JSON.stringify({exp})).toString('base64url');const sig=crypto.createHmac('sha256',SECRET).update(body).digest('base64url');return `${body}.${sig}`; }
function auth(req,res,next){const t=(req.headers.cookie||'').split(';').map(x=>x.trim()).find(x=>x.startsWith('eticca_session='))?.slice(15); if(!t)return res.status(401).json({error:'Sessão não autenticada'});const [body,sig]=t.split('.');if(!body||!sig)return res.status(401).json({error:'Sessão inválida'});const expected=crypto.createHmac('sha256',SECRET).update(body).digest();let given;try{given=Buffer.from(sig,'base64url')}catch{return res.status(401).json({error:'Sessão inválida'})}if(given.length!==expected.length||!crypto.timingSafeEqual(given,expected))return res.status(401).json({error:'Sessão inválida'});try{if(JSON.parse(Buffer.from(body,'base64url').toString()).exp<Date.now())return res.status(401).json({error:'Sessão expirada'})}catch{return res.status(401).json({error:'Sessão inválida'})}next();}
function sameOrigin(req,res,next){if(['GET','HEAD','OPTIONS'].includes(req.method))return next();const origin=req.get('origin');const host=req.get('x-forwarded-host')||req.get('host');if(origin){try{if(new URL(origin).host!==host)return res.status(403).json({error:'Origem não permitida'})}catch{return res.sendStatus(403)}}next()}
const json=express.json({limit:'150kb'});
app.get('/health',async(req,res)=>{try{await q('SELECT 1');res.json({ok:true,metaSendEnabled:SEND_ENABLED})}catch{res.status(503).json({ok:false})}});
app.post('/webhook/evolution',express.json({limit:'512kb'}),async(req,res)=>{
 if(PROVIDER!=='evolution') return res.sendStatus(404);
 // A Evolution pode não enviar cabeçalhos customizados. Aceitamos também
 // um token dedicado na query string, configurado na URL do webhook.
 // A chave da API da Evolution NÃO é aceita na URL para evitar vazamento.
 const matchesSecret=(provided,expected)=>{
  if(typeof provided!=='string'||!provided||!expected)return false;
  const a=Buffer.from(provided),b=Buffer.from(expected);
  return a.length===b.length&&crypto.timingSafeEqual(a,b);
 };
 const authorized=matchesSecret(req.get('x-eticca-webhook-secret')||'',EVO_WEBHOOK_SECRET)
  ||matchesSecret(req.get('apikey')||'',EVO_KEY)
  ||matchesSecret(req.query.token,EVO_WEBHOOK_TOKEN);
 if(!EVO_WEBHOOK_SECRET&&!EVO_KEY&&!EVO_WEBHOOK_TOKEN)return res.sendStatus(503);
 if(!authorized){console.warn('Evolution webhook: credencial ausente ou invalida');return res.sendStatus(403)};
 const event=String(req.body?.event||'').toLowerCase().replace(/_/g,'.');
 if(event!=='messages.upsert')return res.sendStatus(200);
 if(req.body?.instance && req.body.instance!==EVO_INSTANCE){console.warn('Evolution webhook: instancia diferente');return res.sendStatus(200)};
 const data=req.body?.data||{};
 const items=Array.isArray(data)?data:[data];
 try{for(const m of items){
  const key=m?.key||{};
  if(key.fromMe || !key.id || !key.remoteJid || key.remoteJid.endsWith('@g.us') || key.remoteJid==='status@broadcast')continue;
  // Identificadores @lid não são telefones: usar o JID alternativo quando presente.
  const candidateJids=[key.remoteJid,key.remoteJidAlt,m.remoteJidAlt,m.participantAlt].filter(x=>typeof x==='string');
  const phoneJid=candidateJids.find(j=>/^\d+@s\.whatsapp\.net$/.test(j));
  const wa=phoneJid?.split('@')[0]||null;
  if(!wa){console.warn('Evolution webhook: contato sem telefone resolvido (possivel LID)');continue;}
  const msg=m.message||{};
  const body=msg.conversation||msg.extendedTextMessage?.text||msg.ephemeralMessage?.message?.conversation||msg.ephemeralMessage?.message?.extendedTextMessage?.text;
  if(typeof body==='string' && body.trim()){await handleInbound('evo:'+key.id,wa,body.slice(0,1000));console.info('Evolution webhook: mensagem recebida e processada')}
 }}catch(e){console.error('Evolution webhook:',e.message);return res.status(500).json({error:'retry'})}
 return res.sendStatus(200);
});
app.get('/webhook', (req,res)=>{const x=req.query; if(x['hub.mode']==='subscribe'&&VERIFY_TOKEN&&x['hub.verify_token']===VERIFY_TOKEN)return res.status(200).type('text/plain').send(String(x['hub.challenge']||''));res.sendStatus(403)});
// RAW body é essencial: assinatura HMAC deve ser verificada antes do parse.
app.post('/webhook',express.raw({type:'application/json',limit:'512kb'}),async(req,res)=>{
 if(!APP_SECRET)return res.sendStatus(503);
 const provided=req.get('x-hub-signature-256')||'';
 const expected='sha256='+crypto.createHmac('sha256',APP_SECRET).update(req.body).digest('hex');
 const a=Buffer.from(provided),b=Buffer.from(expected);
 if(a.length!==b.length||!crypto.timingSafeEqual(a,b))return res.sendStatus(403);
 let payload;try{payload=JSON.parse(req.body.toString('utf8'))}catch{return res.sendStatus(400)}
 if(payload.object!=='whatsapp_business_account')return res.sendStatus(200);
 try{
  for(const entry of payload.entry||[])for(const change of entry.changes||[]){
   const value=change.value||{};if(PHONE_ID&&value.metadata?.phone_number_id!==PHONE_ID)continue;
   for(const m of value.messages||[]){const wa=m.from;const id=m.id;if(!wa||!id)continue;
    let text=(m.type==='text'?m.text?.body:m.interactive?.button_reply?.id||m.interactive?.list_reply?.id||'')||'';
    if(!text)continue;
    await handleInbound(id,wa,String(text).slice(0,1000));
   }
  }
 }catch(e){console.error('Webhook processing error:',e.message);return res.status(500).json({error:'retry'})}
 res.sendStatus(200);
});
app.use('/api',json,sameOrigin);
app.post('/api/login',rateLimit({windowMs:15*60*1000,limit:10,standardHeaders:'draft-7',legacyHeaders:false}), (req,res)=>{
 const pass=String(req.body?.password||'');const given=crypto.createHash('sha256').update(pass).digest();const actual=crypto.createHash('sha256').update(ADMIN_PASSWORD).digest();
 if(!crypto.timingSafeEqual(given,actual))return res.status(401).json({error:'Senha incorreta'});
 const token=sessionToken(Date.now()+12*3600000);
 res.setHeader('Set-Cookie',`eticca_session=${token}; Path=/; HttpOnly; SameSite=Strict; Max-Age=43200${req.secure?'; Secure':''}`);
 res.json({ok:true});
});
app.post('/api/logout',auth,(req,res)=>{res.setHeader('Set-Cookie','eticca_session=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0');res.json({ok:true})});
app.get('/api/me',auth,(req,res)=>res.json({authenticated:true,metaConfigured:!!(APP_SECRET&&PHONE_ID&&ACCESS_TOKEN),sendEnabled:SEND_ENABLED}));
app.use('/api',auth);
const settings=async()=> (await q('SELECT data FROM app_settings WHERE id=1')).rows[0].data;
const menus=async()=> (await q('SELECT id,title,body,options,position FROM flow_menus ORDER BY position,id')).rows;
app.get('/api/settings',async(req,res)=>res.json(await settings()));
app.put('/api/settings',async(req,res)=>{const d=req.body; if(typeof d.enabled!=='boolean'||!['always','business','outside'].includes(d.mode)|| !/^([01]\d|2[0-3]):[0-5]\d$/.test(d.start)||!/^([01]\d|2[0-3]):[0-5]\d$/.test(d.end)|| !Array.isArray(d.days)||d.days.some(x=>!Number.isInteger(x)||x<0||x>6)||!Number.isInteger(d.delaySeconds)||d.delaySeconds<0||d.delaySeconds>60||typeof d.welcomeMenu!=='string')return res.status(400).json({error:'Configuração inválida'});const current=await settings();const clean={...current,enabled:d.enabled,mode:d.mode,start:d.start,end:d.end,days:d.days,delaySeconds:d.delaySeconds,welcomeMenu:d.welcomeMenu};await q('UPDATE app_settings SET data=$1 WHERE id=1',[clean]);res.json(clean)});
app.get('/api/menus',async(req,res)=>res.json(await menus()));
function checkMenu(m){if(!m||!(/^[a-z0-9_-]{2,40}$/.test(m.id||''))||typeof m.title!=='string'||!m.title.trim()||m.title.length>75||typeof m.body!=='string'||!m.body.trim()||m.body.length>1800||!Array.isArray(m.options)||m.options.length>20)return false;return m.options.every(o=>o&&typeof o.label==='string'&&o.label.trim()&&o.label.length<=90&&((typeof o.next==='string'&&/^[a-z0-9_-]{2,40}$/.test(o.next))||(typeof o.reply==='string'&&o.reply.trim()&&o.reply.length<=1800))&& (!o.handoff||typeof o.handoff==='boolean'))}
app.post('/api/menus',async(req,res)=>{const m=req.body;if(!checkMenu(m))return res.status(400).json({error:'Menu inválido'});try{await q('INSERT INTO flow_menus(id,title,body,options,position) VALUES($1,$2,$3,$4,(SELECT coalesce(max(position),0)+1 FROM flow_menus))',[m.id,m.title,m.body,JSON.stringify(m.options)]);res.status(201).json(m)}catch(e){res.status(409).json({error:'ID já existe ou não pode ser salvo'})}});
app.put('/api/menus/:id',async(req,res)=>{const m={...req.body,id:req.params.id};if(!checkMenu(m))return res.status(400).json({error:'Menu inválido'});const result=await q('UPDATE flow_menus SET title=$2,body=$3,options=$4 WHERE id=$1 RETURNING id',[m.id,m.title,m.body,JSON.stringify(m.options)]);if(!result.rowCount)return res.sendStatus(404);res.json(m)});
app.delete('/api/menus/:id',async(req,res)=>{const s=await settings();if(req.params.id===s.welcomeMenu)return res.status(409).json({error:'O menu inicial não pode ser excluído'});const all=await menus();if(all.some(m=>m.options.some(o=>o.next===req.params.id)))return res.status(409).json({error:'Há opções que apontam para este menu'});await q('DELETE FROM flow_menus WHERE id=$1',[req.params.id]);res.json({ok:true})});
app.get('/api/conversations',async(req,res)=>res.json((await q('SELECT wa_id,menu_id,paused,updated_at FROM contacts ORDER BY updated_at DESC LIMIT 100')).rows));
app.post('/api/conversations/:wa/resume',async(req,res)=>{await q("UPDATE contacts SET paused=false,menu_id='inicio',updated_at=now() WHERE wa_id=$1",[req.params.wa]);res.json({ok:true})});
app.get('/api/outgoing',async(req,res)=>res.json((await q('SELECT id,wa_id,body,status,attempts,error,due_at,sent_at FROM outgoing ORDER BY id DESC LIMIT 100')).rows));
function renderMenu(m){return `${m.body}\n\n${m.options.map((o,i)=>`${i+1}. ${o.label}`).join('\n')}\n\nDigite o número da opção, MENU para reiniciar ou 9 para falar com uma atendente.`}
function computeChoice(text,m,all,home){const normalized=text.trim().toLowerCase();if(['atendente','humano','pessoa','falar com atendente','falar com uma pessoa','9'].includes(normalized)){
 return {menuId:m.id,reply:'Solicitação de atendimento humano registrada. Escreva sua dúvida aqui para a equipe.\n\nSe quiser voltar ao atendimento automático a qualquer momento, envie MENU.',handoff:true};
 }
 if(['menu','inicio','início','0'].includes(normalized)||/^(oi+|ol[aá]+|opa|bom dia|boa tarde|boa noite|hey|hello|iniciar|começar)[!.\s]*$/i.test(normalized)){const start=all.find(x=>x.id===home)||all[0];return {menuId:start.id,reply:renderMenu(start),handoff:false}}
 const index=/^\d+$/.test(normalized)?Number(normalized)-1:-1;
 const opt=m.options[index]||m.options.find(o=>o.label.toLowerCase()===normalized);
 if(!opt)return {menuId:m.id,reply:`Não identifiquei sua escolha.\n\n${renderMenu(m)}`,handoff:false};
 if(opt.next){const next=all.find(x=>x.id===opt.next);if(!next)return {menuId:m.id,reply:'Esta opção está temporariamente indisponível. Digite MENU para voltar.',handoff:false};return {menuId:next.id,reply:renderMenu(next),handoff:false}}
 return {menuId:m.id,reply:opt.reply+(opt.handoff?'\n\nAtendimento humano solicitado. Você pode continuar escrevendo para a equipe. Para voltar ao chatbot, envie MENU.':''),handoff:!!opt.handoff}
}
app.post('/api/simulate',async(req,res)=>{const all=await menus();const s=await settings();const m=all.find(x=>x.id===req.body?.menuId)||all.find(x=>x.id===s.welcomeMenu)||all[0];if(!m)return res.status(400).json({error:'Sem menus'});if(!req.body?.message)return res.json({menuId:m.id,reply:renderMenu(m),handoff:false});res.json(computeChoice(String(req.body.message).slice(0,200),m,all,s.welcomeMenu))});
function isActive(s){if(!s.enabled)return false;if(s.mode==='always')return true;let parts;try{parts=new Intl.DateTimeFormat('en-US',{timeZone:s.timezone||'America/Sao_Paulo',weekday:'short',hour:'2-digit',minute:'2-digit',hour12:false}).formatToParts(new Date())}catch{return false}const get=t=>parts.find(p=>p.type===t)?.value;const day=['Sun','Mon','Tue','Wed','Thu','Fri','Sat'].indexOf(get('weekday'));const hm=`${String(get('hour')).padStart(2,'0')}:${get('minute')}`;const inDay=s.days.includes(day);const inTime=s.start<=s.end ? hm>=s.start&&hm<s.end : hm>=s.start||hm<s.end;const inBusiness=inDay&&inTime;return s.mode==='business'?inBusiness:!inBusiness}
async function handleInbound(id,wa,text){const client=await pool.connect();try{await client.query('BEGIN');const inserted=await client.query('INSERT INTO incoming(message_id,wa_id,text) VALUES($1,$2,$3) ON CONFLICT DO NOTHING RETURNING message_id',[id,wa,text]);if(!inserted.rowCount){await client.query('COMMIT');return}
 const newContact=await client.query('INSERT INTO contacts(wa_id) VALUES($1) ON CONFLICT DO NOTHING RETURNING wa_id',[wa]);const cr=await client.query('SELECT * FROM contacts WHERE wa_id=$1 FOR UPDATE',[wa]);const c=cr.rows[0];const sr=await client.query('SELECT data FROM app_settings WHERE id=1');const s=sr.rows[0].data;if(!isActive(s)){await client.query('COMMIT');return}// Durante atendimento humano, não interromper a conversa com respostas automáticas.\n // MENU, 0 ou uma nova saudação retomam o fluxo sem intervenção no painel.\n if(c.paused&&!/^(menu|in[ií]cio|0|oi+|ol[aá]+|opa|bom dia|boa tarde|boa noite|hey|hello|iniciar|começar)[!.\\s]*$/i.test(text.trim())){await client.query('COMMIT');return}
 const mr=await client.query('SELECT * FROM flow_menus ORDER BY position');const all=mr.rows;const m=all.find(x=>x.id===c.menu_id)||all.find(x=>x.id===s.welcomeMenu)||all[0];if(!m){await client.query('COMMIT');return}
 const result=newContact.rowCount?computeChoice('MENU',m,all,s.welcomeMenu):computeChoice(text,m,all,s.welcomeMenu);
 await client.query('UPDATE contacts SET menu_id=$2,paused=$3,updated_at=now() WHERE wa_id=$1',[wa,result.menuId,result.handoff]);
 // Substitui respostas pendentes do mesmo contato para evitar sequência incorreta.
 await client.query("UPDATE outgoing SET status='cancelled' WHERE wa_id=$1 AND status='pending'",[wa]);
 await client.query("INSERT INTO outgoing(wa_id,body,due_at) VALUES($1,$2,now()+($3 * interval '1 second'))",[wa,result.reply,s.delaySeconds]);
 await client.query('COMMIT');
 }catch(e){await client.query('ROLLBACK');throw e}finally{client.release()}}
async function sendEvolution(to,body){
 const url=`${EVO_URL}/message/sendText/${encodeURIComponent(EVO_INSTANCE)}`;
 const resp=await fetch(url,{method:'POST',headers:{apikey:EVO_KEY,'Content-Type':'application/json'},body:JSON.stringify({number:to,text:body}),signal:AbortSignal.timeout(15000)});
 const data=await resp.json().catch(()=>({}));
 if(!resp.ok)throw new Error(`Evolution HTTP ${resp.status}: ${JSON.stringify(data).slice(0,250)}`);
 return data.key?.id||null;
}
async function sendMeta(to,body){const resp=await fetch(`https://graph.facebook.com/${GRAPH_VERSION}/${PHONE_ID}/messages`,{method:'POST',headers:{Authorization:`Bearer ${ACCESS_TOKEN}`,'Content-Type':'application/json'},body:JSON.stringify({messaging_product:'whatsapp',recipient_type:'individual',to,type:'text',text:{preview_url:false,body}}),signal:AbortSignal.timeout(15000)});const data=await resp.json().catch(()=>({}));if(!resp.ok)throw new Error(`Meta HTTP ${resp.status}: ${JSON.stringify(data).slice(0,350)}`);return data.messages?.[0]?.id||null}
let running=false;async function worker(){if(running)return;running=true;try{for(let i=0;i<10;i++){
  const claimed=await q("UPDATE outgoing SET status='processing',attempts=attempts+1 WHERE id=(SELECT id FROM outgoing WHERE status='pending' AND due_at<=now() ORDER BY id FOR UPDATE SKIP LOCKED LIMIT 1) RETURNING *");if(!claimed.rowCount)break;const job=claimed.rows[0];
  try{const s=await settings();if(!s.enabled) {await q("UPDATE outgoing SET status='cancelled',error='Automação desativada' WHERE id=$1",[job.id]);continue}
   if(!SEND_ENABLED){await q("UPDATE outgoing SET status='simulated',sent_at=now() WHERE id=$1",[job.id]);continue}
   const messageId=PROVIDER==='evolution'?await sendEvolution(job.wa_id,job.body):await sendMeta(job.wa_id,job.body);await q("UPDATE outgoing SET status='sent',sent_at=now(),message_id=$2,error=NULL WHERE id=$1",[job.id,messageId]);
  }catch(e){await q("UPDATE outgoing SET status='failed',error=$2 WHERE id=$1",[job.id,String(e.message).slice(0,500)]);console.error('Erro de envio:',String(e.message).slice(0,160))}
 }}catch(e){console.error('worker:',e.message)}finally{running=false}}
// Middleware de erro preserva a estabilidade do servidor.
app.use(express.static(path.join(path.dirname(fileURLToPath(import.meta.url)),'public')));
app.use((err,req,res,next)=>{console.error('API:',err.message);res.status(500).json({error:'Erro interno'})});
let dbReady=false;
async function connectDatabase(){
 try{await init();dbReady=true;console.log('ETICCA: banco conectado');}
 catch(e){dbReady=false;console.error('ETICCA: falha no banco, nova tentativa em 30s:',e.message);setTimeout(connectDatabase,30000).unref();}
}
app.use((req,res,next)=>{if(!dbReady && req.path!=='/health')return res.status(503).json({error:'Banco temporariamente indisponível'});next()});
setInterval(()=>{if(dbReady)worker()},1500).unref();
app.listen(PORT,'0.0.0.0',()=>console.log(`ETICCA online na porta ${PORT}; provedor ${PROVIDER}; envio real ${SEND_ENABLED?'ATIVO':'DESATIVADO'}`));
connectDatabase();
