// The program of the wiki's API, run against a service made up for it. Nothing leaves the process.
import assert from 'node:assert/strict';
import {PROGRAM} from '../public/wiki/api.mjs';
import {loginSigningMessage} from '../public/signing.mjs';
import {POOL,NET} from './wiki-fixture.mjs';

/// The program of the API run against a server made up of `answers`, each a function of the call
/// and of how many times that method was asked before. What it answers is the result; `reply` says
/// a whole answer instead, `about` what the site says of its pool each time it is asked. `kept` is
/// the program's own file as it was left. `real`: the wallet's library itself in place of the
/// stand-in, `{TronWeb,utils,key,owner,transaction}` with the transaction that is prepared.
export const taken=(id,txid)=>({operation_id:id,state:'taken',operation:{id,txid,kind:'mint',status:'submitted'}});
export const listed=(id,status,step)=>({operation:{id,type:'mint',status,steps:[{key:'request',label:'TRX contribution',at_ms:1,txid:id,block:null,error:null,...step}]}});
/// The mint of the program as a wallet reads it, with the stand-in's hash for the name of the call.
export const mintBody=(owner,pool,data='c0c0c0c0'+'0'.repeat(127)+'1')=>({txID:'cd'.repeat(32),raw_data_hex:'0a',
  raw_data:{contract:[{type:'TriggerSmartContract',parameter:{type_url:'type.googleapis.com/protocol.TriggerSmartContract',value:{data,owner_address:owner,contract_address:pool,call_value:10000000}}}]}});
export async function run(answers,kept={},real=null) {
  const AsyncFunction=(async()=>{}).constructor,owner=real?.owner??'41'+'ab'.repeat(20),calls=[],signed=[],files=[],said=[];
  const source=PROGRAM('https://pool.test').replace(/^import .*$/gm,'');
  let tokens=0,abouts=0;
  const usual={
    get_time:()=>({now_ms:1800000000000}),
    login:({params})=>{
      const text=loginSigningMessage({...params,origin:'https://pool.test',network_id:NET,pool:POOL});
      if (!real) { assert.equal(signed.at(-1),text);assert.equal(params.signature,'0xsigned'); }
      return {session_token:'token-'+(++tokens),owner,expires_at_ms:1};
    },
    prepare_wallet:({id})=>({operation_id:id,transaction:real?.transaction??mintBody(owner,POOL)}),
    submit_wallet:({params})=>({id:params.operation_id,status:'submitted'}),
    get_wallet_submission:({params})=>taken(params.operation_id,JSON.parse(kept['mint.json']).txid),
    get_operation_list:({params})=>listed(params.id,'success',{state:'solid'}),
  };
  const fetch=async(url,options)=>{
    assert.equal(options.headers['User-Agent'],'my-program/1.0');
    if (url==='https://pool.test/api/v1') return {status:200,json:async()=>({ok:true,result:{network_id:NET,pool:POOL,origin:'https://pool.test',...answers.about?.(abouts++)}})};
    assert.equal(url,'https://pool.test/api/v1/rpc');
    const call=JSON.parse(options.body),before=calls.filter(one=>one.method===call.method).length;
    calls.push({...call,token:options.headers.Authorization,kept:kept['mint.json']});
    assert.ok(calls.length<60,'it goes round for ever');
    const given=answers[call.method]?.(call,before)??usual[call.method](call,before);
    if (given?.lost) throw new Error('connection reset');
    if (given&&'reply' in given) return {status:given.status??200,json:async()=>{ if (given.reply===undefined) throw new SyntaxError('no JSON');return given.reply; }};
    return {status:200,json:async()=>JSON.parse(JSON.stringify({id:call.id,ok:true,result:given}))};
  };
  class TronWeb {
    static address={toHex:()=>owner};
    static sha3(text,prefix) { assert.deepEqual([text,prefix],['mint(uint256,uint8)',false]);return 'c0'.repeat(32); }
    constructor() { this.defaultAddress={base58:'T'};this.trx={signMessageV2:async text=>{ signed.push(text);return '0xsigned'; },sign:async tx=>({...tx,signature:['ef'.repeat(65)]})}; }
  }
  let made=0,failed=null;
  const fs={existsSync:name=>name in kept,readFileSync:name=>kept[name],rmSync:name=>{ delete kept[name];files.push('gone'); },
    writeFileSync:(name,body,{flag})=>{ assert.ok(flag==='wx'&&!(name in kept));kept[name]=body;files.push('kept'); }};
  try {
    await new AsyncFunction('fetch','TronWeb','utils','randomBytes','randomUUID','process','setTimeout','console',...Object.keys(fs),source)(fetch,real?.TronWeb??TronWeb,real?.utils??{transaction:{txCheck:tx=>tx.raw_data_hex==='0a'}},count=>Buffer.alloc(count,7),()=>'id-'+(++made),
      {env:{WALLET_KEY:real?.key??'0'.repeat(64)}},work=>work(),{log:(...all)=>said.push(all.join(' '))},...Object.values(fs));
  } catch (error) { failed=error; }
  assert.ok(calls.filter(call=>call.method==='submit_wallet').length<=1,'handed in once at most');
  return {calls,methods:calls.map(call=>call.method),files,said,failed,kept,signed};
}
