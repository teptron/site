// The files for programs: as the wiki of now makes them, whole, and leading nowhere that is not there.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {FILES,SITE,TOLD,anchor,llms,llmsFull,openapi} from '../tools/api-files.mjs';
import {EXAMPLES,METHODS} from '../public/wiki/api.mjs';

test('the files lie there as the wiki makes them now',async()=>{
  for (const [name,made] of Object.entries(FILES)) assert.ok(await fs.readFile(new URL('../public/'+name,import.meta.url),'utf8')===made(),name+' is not of this wiki: node tools/api-files.mjs');
  assert.deepEqual(EXAMPLES.info.result.docs,Object.keys(FILES).map(name=>'/'+name));
  const page=await fs.readFile(new URL('../public/index.html',import.meta.url),'utf8');
  for (const name of ['llms.txt','openapi.json']) assert.ok(page.includes('href="/'+name+'"'),name);
});

test('the text has every method with its example, the text to sign and the program; its links lead somewhere in it',()=>{
  const said=llmsFull(),headings=[...said.replace(/```[^]*?```/g,'').matchAll(/^#{1,3} (.+)$/gm)].map(one=>anchor(one[1]));
  assert.equal(new Set(headings).size,headings.length,'two headings of one name');
  for (const name of TOLD) assert.ok(headings.includes(name)&&said.includes('"method": "'+name+'"')||said.includes('"method":"'+name+'"'),name);
  for (const [,to] of said.matchAll(/\]\(#([^)]+)\)/g)) assert.ok(headings.includes(to),'a link leads nowhere: '+to);
  for (const [,to] of (said+llms()).matchAll(/\]\((?!#)([^)]+)\)/g)) assert.match(to,/^https:\/\//);
  assert.ok(said.includes(EXAMPLES.signIn.message)&&said.includes("const SITE = '"+SITE+"';")&&said.includes('function mint(uint256 minShares'));
  // Nothing of the page is left in it, and nothing stands for what is not known.
  for (const word of [/&(?:[a-z]+|#\d+);/,/<\/?(?:a|code|strong|p)\b/,/not known yet: /,/no lowest price/,/\[object/,/\bNaN\b/]) assert.ok(!word.test(said.replace(/```[^]*?```/g,'')),String(word));
  for (const [name,{group}] of Object.entries({get_test_faucet:{},request_test_trx:{}})) assert.ok(!said.includes(name)&&!group,name);
  assert.match(llms(),/^# Teptron\n\n> [^\n]+\n\n(?:- [^\n]+\n)+\n## /);
  assert.ok(llms().includes('](https://t.me/teptron)'));
  for (const text of [llms(),llmsFull()]) for (const name of ['contract','site','node']) assert.ok(text.includes('](https://github.com/teptron/'+name+')'),name);
});

test('the OpenAPI names only what it has, and the example of each method is as it says',()=>{
  const api=openapi(),all=api.components.schemas,used=new Set();
  const walk=value=>{ if (value&&typeof value==='object') { if (typeof value.$ref==='string') used.add(value.$ref);Object.values(value).forEach(walk); } };
  walk(api);
  for (const one of used) assert.ok(all[one.replace('#/components/schemas/','')],one);
  /// Whether a value is as a schema says, by the few words these schemas use.
  const fits=(schema,value,at)=>{
    if (schema.$ref) return fits(all[schema.$ref.split('/').at(-1)],value,at);
    if (schema.oneOf) { assert.equal(schema.oneOf.filter(one=>{ try { fits(one,value,at);return true; } catch { return false; } }).length,1,at+' is not one of them');return; }
    if (schema.anyOf) { assert.ok(schema.anyOf.some(one=>{ try { fits(one,value,at);return true; } catch { return false; } }),at+' is none of them');return; }
    if ('const' in schema) assert.equal(value,schema.const,at);
    if (schema.enum) assert.ok(schema.enum.includes(value),at);
    const kind=value===null?'null':Array.isArray(value)?'array':Number.isInteger(value)?'integer':typeof value;
    if (schema.type) assert.ok([schema.type].flat().includes(kind),at+' is '+kind);
    if (schema.pattern&&kind==='string') assert.match(value,new RegExp(schema.pattern),at);
    if (kind==='array'&&schema.items) value.forEach((one,n)=>fits(schema.items,one,at+'['+n+']'));
    if (kind==='object') {
      for (const key of schema.required||[]) assert.ok(key in value,at+' lacks '+key);
      for (const [key,one] of Object.entries(value)) {
        if (schema.properties?.[key]) fits(schema.properties[key],one,at+'.'+key);
        else if (typeof schema.additionalProperties==='object') fits(schema.additionalProperties,one,at+'.'+key);
        else assert.notEqual(schema.additionalProperties,false,at+' knows no '+key);
      }
    }
  };
  const calls=api.paths['/api/v1/rpc'].post.requestBody.content['application/json'].schema;
  for (const name of TOLD) {
    fits(calls,METHODS[name].request(),name);
    assert.ok(!JSON.stringify(METHODS[name].request()).includes('…'),name+' is asked with something left out');
    fits(all['result_'+name],METHODS[name].answer().result,name+' answer');
    assert.throws(()=>fits(all['call_'+name],{...METHODS[name].request(),params:{...METHODS[name].request().params,zz:1}},name),/knows no zz/);
  }
  // What one method answers is taken by the next as it came.
  const example=name=>({asked:METHODS[name].request().params,said:METHODS[name].answer().result}),lease=example('get_active_delegations').said.rows[0],parts=example('get_active_delegation_parts').asked;
  assert.deepEqual(parts,{order_id:lease.order,cycle_id:lease.cycle_id});
  assert.match(lease.cycle_id,/^41[0-9a-f]{40}\/[0-9a-f]{64}\/[0-9]+$/,'as the server makes it');
  const {signature,...handed}=example('submit_wallet').asked.transaction,prepared=example('prepare_wallet').said;
  assert.deepEqual([handed,example('submit_wallet').asked.operation_id],[prepared.transaction,prepared.operation_id]);
  assert.equal(createHash('sha256').update(Buffer.from(handed.raw_data_hex,'hex')).digest('hex'),handed.txID);
  // One order through all of them: signed, placed, held, told, delivered and paid less its discount.
  const {signature_scheme,...terms}=example('prepare_order').asked,{grant}=example('prepare_order').said,placed=example('place_order');
  for (const [key,value] of Object.entries(terms)) assert.equal(String(grant[key]),String(value),key);
  assert.deepEqual(placed.asked.grant,grant);
  const costs=Number(terms.payment_budget_sun),fees=Number(terms.fee_budget_sun),release=Number(terms.release_budget_sun),held=25710000;
  assert.deepEqual([costs,fees,release,costs+fees+release],[12000000,11310000,2400000,held]);
  for (const view of [placed.said,example('get_orders').said[0],example('get_events').said.events[0].data,example('cancel_order').said])
    assert.deepEqual([view.spec.energy,view.spec.budget_sun,view.spec.fee_reserve_sun,view.spec.release_reserve_sun,view.remaining_budget_sun,view.remaining_fee_sun],[Number(terms.energy),costs,fees,release,costs,fees]);
  const portfolio=example('get_portfolio').said,wallet=Object.values(portfolio.account.deposits)[0],short=Object.values(example('get_account').said.deposits)[0];
  assert.equal(portfolio.orders[0].remaining_budget_sun,terms.payment_budget_sun);assert.equal(portfolio.orders[0].release_reserve_sun,terms.release_budget_sun);
  for (const of of [wallet,short]) assert.deepEqual([Number(of.reserved_sun),Number(of.release_reserved_sun),Number(of.available_sun)],[held,release,Number(of.balanceSun)-held]);
  const back=example('prepare_deposit_withdrawal').said;
  assert.equal(back.network_fee_sun,portfolio.account.deposit_energy.withdrawal_fee_sun);assert.notEqual(back.network_fee_sun,'0','an order holds TRX there');
  assert.equal(Number(back.withdrawable_sun),Number(wallet.available_sun)-Number(back.network_fee_sun));
  assert.equal(example('get_order_history').said.events[0].message,'Order accepted; reserved 25.71 TRX — 12 TRX for Energy, 11.31 TRX for network fees and 2.4 TRX for the release after the rental.');
  // 12 of 1000 TRX and a day of thirty, each of one percent: 1,440 and 4,000 SUN off.
  for (const row of [lease,example('get_active_delegation_parts').said.rows[0],example('get_delegation_history').said.rows[0]]) assert.equal(row.payment_sun,String(costs-1440-4000));
  // A list of rows of different kinds is told with the fields of each kind.
  assert.deepEqual(Object.keys(all.result_get_operation_list_rows_summary.properties),['assets_sun','shares','order','fee_sun','automatic','digest','lease','energy','receiver','added_days','payment_sun','fee_budget_sun','ends_at_ms','new_end_ms']);
  // The proof of an action whole, or not at all.
  const cancel=METHODS.cancel_order.request(),proof=cancel.authorization,refused=(authorization,why)=>assert.throws(()=>fits(all.call_cancel_order,{...cancel,authorization},'cancel'),why);
  refused({},/lacks/);refused({...proof,more:1},/knows no more/);
  for (const key of Object.keys(proof)) refused({...proof,[key]:null},/cancel/);
  assert.equal(Object.keys(proof).length,7);
  // Waiting is told by the cursor alone, in the text as in the schema.
  assert.deepEqual(Object.keys(api.paths['/api/v1/events'].post.requestBody.content['application/json'].schema.properties),['cursor']);
  assert.ok(!/`lists`|`at: true`/.test(llmsFull()));
  // Programs that write a client make a class of each named schema: an answer has no object of its own inside another.
  for (const [name,schema] of Object.entries(all).filter(([name])=>/^(result|row|answer|about)/.test(name))) for (const inside of Object.values(schema.properties||{}))
    for (const one of [inside,...(inside.anyOf||[])]) assert.ok(!one.properties&&!one.items?.properties&&!one.items?.anyOf&&Object.keys(one).length,name);
  // Each action of a transaction is told with its own parameters.
  const actions=all.call_prepare_wallet.properties.params.properties.action.oneOf;
  assert.deepEqual(actions.map(one=>one.properties.type.const),['mint','unmint','cancel_unmint','withdraw','deposit','delegate_energy','undelegate_energy']);
  for (const name of EXAMPLES.info.result.getters) assert.deepEqual(Object.keys(api.paths[name]),['get']);
  assert.deepEqual([api.openapi,api.servers],['3.1.0',[{url:SITE}]]);
  assert.ok(api.paths['/api/v1/events'].post&&api.components.securitySchemes.session.scheme==='bearer');
  assert.throws(()=>fits(calls,[{id:'q-1',method:'logout',params:{}}],'a list'),/not one of them/);
});
