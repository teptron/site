// The files for programs — llms.txt, llms-full.txt, openapi.json — made of what the wiki says, so
// that there is one place to write in. They lie in public/ as they are made; a test holds them to
// this. After a change of the wiki: node tools/api-files.mjs
// `https://pool.example` in them is the site's own address: the server puts it in.
import fs from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {API,EXAMPLES,METHODS} from '../public/wiki/api.mjs';
import {CONTRACT} from '../public/wiki/contract.mjs';
import {HOLDERS,RENTERS} from '../public/wiki/pool.mjs';
import {CODE} from '../public/wiki/links.mjs';
import {GITHUB,TELEGRAM} from '../public/wiki/text.mjs';
export const SITE='https://pool.example';
const GROUPS=[...API.filter(group=>!group.faucet),CONTRACT,HOLDERS,RENTERS];
/// The methods told of: test TRX are asked for on the site.
export const TOLD=API.filter(group=>!group.faucet&&group.at).flatMap(group=>group.items({}).map(([name])=>name));
const ABOUT='A pool on TRON. Holders of its token TEP share what the pool earns; others rent Energy from it. A program can do all a visitor can: read, sign in with a wallet key, prepare, sign, hand in, follow.';

const plain=html=>html.replace(/<[^>]+>/g,'').replaceAll('&quot;','"').replaceAll('&#39;',"'").replaceAll('&rsquo;','’').replaceAll('&ldquo;','“').replaceAll('&rdquo;','”').replaceAll('&lt;','<').replaceAll('&gt;','>').replaceAll('&amp;','&');
export const anchor=title=>title.toLowerCase().replace(/[^\p{L}\p{N}_ -]/gu,'').replaceAll(' ','-');
/// Where each place of the wiki stands in the file, by its link.
const PLACES=new Map(GROUPS.flatMap(group=>[['#/wiki/'+(group.at||group.name),anchor(group.title)],
  ...group.items({}).map(([name,title])=>['#/wiki/'+group.name+'/'+name,anchor(title)])]));
function words(html) {
  return plain(html.replace(/<code>(.*?)<\/code>/g,'`$1`').replace(/<a [^>]*?href="([^"]+)"[^>]*>(.*?)<\/a>/g,(all,to,said)=>
    '['+said+']('+(PLACES.has(to)?'#'+PLACES.get(to):to.startsWith('#')?SITE+'/'+to:to)+')'));
}
const fence=label=>/^JavaScript|, in JavaScript/.test(label)?'js':/^Request/.test(label)?'sh':/^(POST|Answer|A refusal|Then the request)/.test(label)?'json':'text';
function block(one) {
  if (typeof one==='string') return words(one);
  if (one.code) return one.label+':\n\n```'+fence(one.label)+'\n'+one.code.trimEnd()+'\n```';
  if (one.list) return one.list.map((line,at)=>(one.ordered?at+1+'. ':'- ')+words(line)).join('\n');
  if (one.rows) return [one.head,one.head.map(()=>'---'),...one.rows.map(row=>row.map(cell=>words(cell).replaceAll('|','\\|')))].map(row=>'| '+row.join(' | ')+' |').join('\n');
  throw new Error('a block of an unknown kind');
}
/// Where the wiki says a figure of the moment, the file says where to read it.
const FIGURES=[['The pool has no lowest price now. ','The lowest price the pool takes is `minimum_price_sun_per_million_energy_day` of `GET /api/v1/dashboard`, the smallest order `rental_terms.min_order_energy`.'],
  ['The yield is not known yet: waiting for pool data.','The yield now is `tep.apy` of `GET /api/v1/dashboard`.']];
export function llmsFull() {
  const out=['# Teptron','> '+ABOUT,'This is the Wiki of '+SITE+' as one text. The same for tools: ['+SITE+'/openapi.json]('+SITE+'/openapi.json).'+(GITHUB?' The source code: '+CODE.map(([title,name])=>'['+title+']('+GITHUB+'/'+name+')').join(', ')+'.':'')];
  for (const group of GROUPS) {
    out.push('## '+group.title);
    for (const [name,title,blocks,says] of group.items({})) {
      out.push('### '+title);
      if (says) out.push(says+'.');
      // The addresses differ from pool to pool: the server tells them.
      if (group===CONTRACT&&name==='addresses') out.push('The pool and its token TEP are one contract: `pool` of `GET /api/v1`. The rewards contract is `rewards.contract` of `GET /api/v1/dashboard`.');
      else out.push(...(typeof blocks==='function'?blocks():blocks).filter(Boolean).map(block));
    }
  }
  let all=out.join('\n\n')+'\n';
  for (const [said,where] of FIGURES) {
    if (!all.includes(said)) throw new Error('the wiki does not say any more: '+said);
    all=all.replace(said,where);
  }
  return all;
}
export function llms() {
  const small=text=>text[0].toLowerCase()+text.slice(1);
  const to=(path,said)=>'- ['+path+']('+SITE+path+'): '+said;
  return ['# Teptron','> '+ABOUT,
    ['- Begin with `GET /api/v1`: the network, the pool, the limits. `test_only` is true on a test network, where nothing has a value.',
      '- Reading the pool needs no session. Your own data and actions need one: the wallet signs a text, there is nothing to register.',
      '- Amounts are whole numbers, TRX in SUN: 1 TRX = 1,000,000 SUN. Send them as decimal texts; answers give some as texts and some as numbers. Addresses are hex and begin with `41`.',
      '- Before renting read the lowest price and the smallest order from `/api/v1/dashboard`. The network fee of a delivery comes on top, and on a small order it can be more than the rent. One transaction that releases the rental when it is over is paid from your payment wallet too: `fill_cost.release_budget_sun` is held for it. Energy on your payment wallet makes these fees smaller: lend it Energy of your own stake (`prepare_wallet` with `delegate_energy`), or rent Energy to it, by an order with its address as `receiver`. The address is `result.account.related_deposit` in the answer of `get_portfolio`; while it is null, wait and read again. An order without `receiver` brings the Energy to you, not to the payment wallet.',
      '- When an answer is lost, ask what became of the action. Never send a new one in its place.',
      '- Name your program in `User-Agent`, and send no `Origin`.'].join('\n'),
    '## Documentation',
    [to('/llms-full.txt','everything in one text: signing in, each method with an example, refusals, a whole program, the contract'),
      to('/openapi.json','the methods as OpenAPI 3.1')].join('\n'),
    '## Read now',
    [to('/api/v1','the network, the pool, the limits'),...EXAMPLES.info.result.getters.map(path=>to(path,small((METHODS['get_'+path.split('/').at(-1)]||METHODS.describe).says)))].join('\n'),
    ...(GITHUB?['## Source code',CODE.map(([title,name,what])=>'- ['+title+']('+GITHUB+'/'+name+'): '+what).join('\n')]:[]),
    '## Optional',
    '- [Wiki]('+SITE+'/#/wiki): the same for people, needs JavaScript\n- [Telegram]('+TELEGRAM+'): the group for questions and feedback'].join('\n\n')+'\n';
}

const ref=name=>({$ref:'#/components/schemas/'+name});
const KINDS={text:()=>({type:'string'}),amount:()=>ref('Amount'),integer:()=>({type:'integer'}),boolean:()=>({type:'boolean'}),address:()=>ref('Address'),hash:()=>ref('Hash'),
  object:()=>({type:'object'}),list:()=>({type:'array',items:{type:'string'}})};
const bare=text=>text.replace(/\[([^\][]+)\]\([^)]+\)/g,'$1');
/// The actions of prepare_wallet, from the table that tells them.
function actions() {
  const rows=API.find(group=>group.at==='api-tep').items({}).find(([name])=>name==='prepare_wallet')[2]().find(one=>one.head?.[0]==='Action').rows;
  return rows.map(([form,what])=>{
    const properties={};
    for (const [,key,value] of plain(form).matchAll(/"(\w+)"(?::("\w+"|\d+))?/g)) properties[key]=value?{const:JSON.parse(value)}:key==='id'?{type:'string',description:'The exit'}:ref('Amount');
    return {type:'object',description:bare(words(what)),properties,required:Object.keys(properties),additionalProperties:false};
  });
}
function params(name) {
  const properties={},required=[];
  for (const [keys,what,kind] of METHODS[name].params) for (const key of keys.split(', ')) {
    const schema=KINDS[kind.replace('?','')]();
    properties[key]=name==='prepare_wallet'&&key==='action'?{description:'What it is to do',oneOf:actions()}:{...schema,description:bare(what)};
    if (!kind.endsWith('?')) required.push(key);
  }
  return {type:'object',properties,...(required.length?{required}:{}),additionalProperties:false};
}
/// What an answer looks like, from the example of it. Loose: a number may come as a text, anything
/// may be null or left out, and there may be more. Each object is a schema of its own under its
/// place's name: programs that write a client of the file make a class of each.
function looks(value,name,schemas) {
  const may=schema=>({anyOf:[schema,{type:'null'}]});
  if (Array.isArray(value)) return may({type:'array',items:value.length?bareLooks(allOf(value),name,schemas):{type:'object',additionalProperties:true}});
  if (value&&typeof value==='object') return may(bareLooks(value,name,schemas));
  return bareLooks(value,name,schemas);
}
function bareLooks(value,name,schemas) {
  if (Array.isArray(value)) return {type:'array',items:value.length?bareLooks(allOf(value),name,schemas):{type:'object',additionalProperties:true}};
  if (value&&typeof value==='object') {
    const entries=Object.entries(value).filter(([key])=>key!=='…'),keys=entries.map(([key])=>key);
    if (keys.join()==='number,hash,time') return ref('Block');
    if (keys.length&&keys.every(key=>/^41[0-9a-f]{40}$/.test(key))) return {type:'object',description:'By address',additionalProperties:bareLooks(entries[0][1],name,schemas)};
    if (!keys.length) return {type:'object',additionalProperties:true};
    schemas[name]={type:'object',properties:Object.fromEntries(entries.map(([key,one])=>[key,looks(one,name+'_'+key,schemas)])),additionalProperties:true};
    return ref(name);
  }
  if (typeof value==='boolean') return {type:['boolean','null']};
  if (typeof value==='number'||/^[0-9]{1,39}$/.test(value??'')) return {type:['string','integer','null']};
  return {type:value===null?['string','integer','object','null']:['string','null']};
}
/// The rows of a list as one that has the fields of all, each as the first row that tells it has it.
function allOf(rows) {
  const plainObject=one=>!!one&&typeof one==='object'&&!Array.isArray(one);
  if (!rows.length) return null;
  return rows.every(plainObject)?Object.fromEntries([...new Set(rows.flatMap(Object.keys))].map(key=>[key,allOf(rows.map(row=>row[key]).filter(one=>one!==undefined&&one!==null))])):rows[0];
}
const LOOSE='Made from an example: take the fields you need, pass over others';
export function openapi() {
  const schemas={
    Amount:{type:'string',pattern:'^[0-9]+$',description:'A whole number as a decimal text. TRX in SUN: 1 TRX = 1,000,000 SUN'},
    Address:{type:'string',pattern:'^41[0-9a-f]{40}$',description:'An address: 21 bytes in hex, small letters'},
    Hash:{type:'string',pattern:'^[0-9a-f]{64}$',description:'32 bytes in hex, small letters'},
    Block:{type:'object',description:'A block',properties:{number:{type:'integer'},hash:ref('Hash'),time:{type:'integer',description:'Milliseconds'}},additionalProperties:true},
    Id:{type:'string',pattern:'^[A-Za-z0-9._:/-]{1,128}$',description:'A name you give the request. The same id with the same content is the same request, done once however often it is sent'},
    Authorization:{type:'object',description:'As prepare_web_action gave it, with your signature in it',required:Object.keys(EXAMPLES.action.authorization),additionalProperties:false,
      properties:{owner:ref('Address'),origin:{type:'string'},nonce:{type:'string'},issued_at_ms:{type:'integer'},expires_at_ms:{type:'integer'},signature:{type:'string',description:'Of the text `message`, hex'},signature_scheme:{const:EXAMPLES.action.authorization.signature_scheme}}},
    Refusal:{type:'object',required:['ok','error'],properties:{id:{type:['string','null']},ok:{const:false},error:{type:'string',description:'Why, a sentence or a code'},
      kind:{enum:['rejected','unavailable','internal'],description:'rejected: nothing was done, correct it. unavailable: try again in a minute, under the same id. internal: ask what became of it first'},
      outcome_unknown:{type:'boolean',description:'true: it may have been done, ask first'},status:{type:'integer',description:'In a list only'}}},
    Answer:{type:'object',required:['id','ok','result'],properties:{id:ref('Id'),ok:{const:true},result:{description:'As the schema result_… of the method asked'},status:{type:'integer',description:'In a list only'}}},
  };
  const tags=[],about={};
  for (const group of API.filter(group=>!group.faucet&&group.at)) {
    tags.push(group.title.replace('API: ',''));
    for (const [name] of group.items({})) {
      const method=METHODS[name],session=method.open||(method.session?'Needs a session.':'No session needed.');
      about[name]={group:tags.at(-1),text:method.says+'. '+session+(method.signed?' Signed as an action.':'')};
      const result=method.answer().result,said=bareLooks(result,(Array.isArray(result)?'row_':'result_')+name,schemas);
      if (said.$ref) schemas['result_'+name].description=LOOSE;
      else schemas['result_'+name]={...said,description:LOOSE};
      schemas['call_'+name]={type:'object',title:name,description:about[name].text+' Its answer: result_'+name+'.',
        properties:{id:ref('Id'),method:{const:name},params:params(name),...(method.signed?{authorization:ref('Authorization')}:{})},
        required:['id','method','params',...(method.signed?['authorization']:[])],additionalProperties:false};
    }
  }
  const calls=names=>({oneOf:names.map(name=>ref('call_'+name)),discriminator:{propertyName:'method',mapping:Object.fromEntries(names.map(name=>[name,'#/components/schemas/call_'+name]))}});
  const json=(schema,more={})=>({'application/json':{schema,...more}}),examples=pick=>Object.fromEntries(TOLD.map(name=>[name,{summary:METHODS[name].says,value:pick(METHODS[name])}]));
  const refusal=description=>({description,content:json(ref('Refusal'))});
  const refused={'4XX':refusal('Refused, nothing was done. `error` is a code: 401 `session_required`, sign in; 429, wait as long as `Retry-After` says'),
    '5XX':refusal('502: no answer in time, an action may have been done, ask first. 503: nothing was done, try again in a minute')};
  const answered=(name,result)=>{ schemas['answer_'+name]={type:'object',required:['ok','result'],properties:{id:{type:'string'},ok:{const:true},result}};return ref('answer_'+name); };
  const read=(name,schema)=>({200:{description:'The answer. A refusal comes with 200 too: look at `ok`',content:json({oneOf:[answered(name||'about',schema),ref('Refusal')]},name?{example:{...METHODS[name].answer(),id:'api-get'}}:{example:EXAMPLES.info})},...refused});
  const paths={'/api/v1':{get:{operationId:'about',summary:'The network, the pool and the limits. Begin here',security:[],responses:read(null,bareLooks(EXAMPLES.info.result,'about',schemas))}}};
  for (const name of TOLD.filter(name=>METHODS[name].get)) paths[METHODS[name].get]={get:{operationId:name,summary:METHODS[name].says,description:'The same as the method '+name+' without parameters.',security:[],responses:read(name,ref('result_'+name))}};
  const bulk=TOLD.filter(name=>name!=='login'&&name!=='logout');
  paths[EXAMPLES.info.result.rpc]={post:{operationId:'call',summary:'Any method, or a list of up to '+EXAMPLES.info.result.max_bulk,
    description:Object.entries(about).map(([name,{text}])=>'- `'+name+'`: '+text).join('\n'),security:[{},{session:[]}],
    requestBody:{required:true,content:json({oneOf:[calls(TOLD),{type:'array',minItems:1,maxItems:EXAMPLES.info.result.max_bulk,items:calls(bulk)}]},{examples:examples(method=>method.request())})},
    responses:{200:{description:'The answer, or a list of them in the order of the calls. A refusal comes with 200 too: look at `ok`',
      content:json({oneOf:[ref('Answer'),ref('Refusal'),{type:'array',items:{oneOf:[ref('Answer'),ref('Refusal')]}}]},{examples:examples(method=>method.answer())})},...refused}}};
  paths[EXAMPLES.info.result.events]={post:{operationId:'changes',summary:'What changed, waited for',description:'Answers as soon as something changed, else after about 25 seconds with no events. Give your client 40 seconds. The answer is this object itself, without `ok` and `result`.',security:[{session:[]}],
    requestBody:{required:true,content:json({type:'object',required:['cursor'],properties:{cursor:{type:['string','null'],description:'null the first time, then the `cursor` of the last answer'}},additionalProperties:false},{example:{cursor:null}})},
    responses:{200:{description:'What changed',content:json({type:'object',required:['cursor'],properties:{cursor:{type:'string'},events:{type:'array',items:{type:'object',properties:{topic:{type:'string',description:'market, pool, account or sync; pass over others'},at_ms:{type:'integer'}}}},
      more:{type:'boolean',description:'There is more to tell: ask again at once'},resync:{type:'boolean',description:'true, in place of events: read everything you keep anew'}}})},...refused}}};
  return {openapi:'3.1.0',info:{title:'Teptron',version:'1',description:ABOUT+'\n\nHow to sign, what to do when an answer is lost, and a whole program: '+SITE+'/llms-full.txt'},
    servers:[{url:SITE}],externalDocs:{description:'Everything in one text',url:SITE+'/llms-full.txt'},paths,
    components:{schemas,securitySchemes:{session:{type:'http',scheme:'bearer',description:'`session_token` of the method login'}}}};
}
export const FILES={'llms.txt':llms,'llms-full.txt':llmsFull,'openapi.json':()=>JSON.stringify(openapi(),null,1)+'\n'};
if (process.argv[1]===fileURLToPath(import.meta.url)) for (const [name,made] of Object.entries(FILES)) await fs.writeFile(new URL('../public/'+name,import.meta.url),made());
