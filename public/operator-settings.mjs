// The settings of the pool an administrator changes from the page: what each
// is, how its value is typed and shown, and the signed request that changes
// one of them. A value is typed in the unit a person thinks in and travels as
// the integer the operator keeps.
import {at,parseUnits,formatUnits,uint} from './format.mjs';
import {canViewOperator,checkOperatorDashboard,roleRefused} from './operator.mjs';
import {confirmProvenAction} from './operator-vote.mjs';
export const SETTING_METHOD='set_operator_setting';
export const SETTING_CHANGED='The current value has changed. Nothing was signed: check it and confirm again.';
const IN_FORCE='This value is already in force.';
const MAX_U64=18446744073709551615n;
function whole(text,label) {
  const value=String(text??'').trim();
  if(!/^(0|[1-9][0-9]*)$/.test(value))throw new Error(label+': enter a whole number.');
  if(BigInt(value)>MAX_U64)throw new Error(label+': the value is too large.');
  return value;
}
function grouped(value) { return BigInt(value).toLocaleString('en-US'); }
// Seconds in the largest whole unit; typed they are minutes.
function span(value) {const s=BigInt(value);return s%86400n===0n?grouped(s/86400n)+(s===86400n?' day':' days'):s%3600n===0n?grouped(s/3600n)+(s===3600n?' hour':' hours'):s%60n===0n?grouped(s/60n)+' min':grouped(s)+' s';}
// id: the name the operator knows the setting by. read: its value in the
// panel. parse: typed text → wire value. show: wire value → text.
const DISCOUNT_EFFECT='New orders follow the new value. Orders already placed keep the one they were signed with.';
const share=text=>{const value=parseUnits(text,1,'Part of the price');
  if(BigInt(value)>500n)throw new Error('Part of the price: from 0 to 50%, both discounts together.');return value;};
const shareShown=value=>value==='0'?'None':formatUnits(value,1,1)+'% of the price';
export const SETTINGS=[
  // scale: the decimal places between what is typed and the integer kept; none where they are the same.
  {id:'minimum_price_sun_per_million_energy_day',label:'Minimum price',unit:'SUN',scale:6,
    note:'The lowest price per 1 Energy per day an order may offer. A rental is charged its days and one day more, so 30 days of 100,000 Energy cost 31 × 0.1 × this price in TRX. 0 removes the minimum.',
    read:panel=>panel.limits.minimum_price_sun_per_million_energy_day,
    parse:text=>{const value=parseUnits(text,6,'Minimum price');if(BigInt(value)>MAX_U64)throw new Error('Minimum price: the value is too large.');return value;},
    show:value=>value==='0'?'Not set':formatUnits(value,6,6)+' SUN per 1 Energy per day',
    effect:'New orders below the minimum are refused. Orders already placed below it are not filled while the minimum stays above their price.'},
  {id:'min_order_energy',label:'Smallest order',unit:'Energy',
    note:'The least Energy an order may ask for.',
    read:panel=>panel.limits.rental_terms.min_order_energy,
    parse:text=>{const value=whole(text,'Smallest order');if(value==='0')throw new Error('Smallest order: the value must be at least 1.');return value;},
    show:value=>grouped(value)+' Energy',
    effect:'New smaller orders are refused. Orders already placed are not changed.'},
  {id:'min_lease_seconds',label:'Shortest rental',unit:'minutes',
    note:'The shortest rental an order may ask for. The site rents by whole days; shorter rentals come through the API. 1440 minutes are a day.',
    read:panel=>panel.limits.rental_terms.min_lease_seconds,
    parse:text=>{const minutes=whole(text,'Shortest rental');
      if(BigInt(minutes)<1n||BigInt(minutes)>43200n)throw new Error('Shortest rental: from 1 minute to 43,200 (30 days).');return (BigInt(minutes)*60n).toString();},
    show:span,
    hint:value=>(BigInt(value)/60n).toString(),
    effect:'New orders must ask for at least this time. Orders already placed keep their terms. Later parts of an order end with its first part.'},
  {id:'max_active_orders',label:'Open orders at once',unit:'orders',
    note:'How many orders of all users together may be waiting for Energy or on hold. One that is delivered and only being confirmed takes no place here, though the public book still shows it.',
    read:panel=>panel.limits.rental_terms.max_active_orders,
    parse:text=>{const value=whole(text,'Open orders at once');if(BigInt(value)<1n||BigInt(value)>100000n)throw new Error('Open orders at once: from 1 to 100,000.');return value;},
    show:value=>grouped(value)+(value==='1'?' order':' orders'),
    effect:'New orders beyond it are refused until others end. Orders already open stay.'},
  {id:'price_wait_seconds',label:'Longest wait for a higher price',unit:'minutes',
    note:'Free Energy is kept for the order of the highest price until its smallest part fits. An order whose Energy will not come free within this time is passed by, and the next one gets the Energy. 1440 minutes are a day. 0: no order is waited for.',
    read:panel=>panel.limits.rental_terms.price_wait_seconds,
    parse:text=>{const minutes=whole(text,'Longest wait for a higher price');
      if(BigInt(minutes)>43200n)throw new Error('Longest wait for a higher price: from 0 to 43,200 minutes (30 days).');return (BigInt(minutes)*60n).toString();},
    show:value=>value==='0'?'No wait':span(value),
    hint:value=>(BigInt(value)/60n).toString(),
    effect:'All open orders follow the new value at once.'},
  {id:'min_part_energy',label:'Smallest partial execution',unit:'Energy',
    note:'The least Energy one partial execution of an order delivers. An order may be split into no more parts than fit at this size.',
    read:panel=>panel.limits.rental_terms.min_part_energy,
    parse:text=>{const value=whole(text,'Smallest partial execution');if(value==='0')throw new Error('Smallest partial execution: the value must be at least 1.');return value;},
    show:value=>grouped(value)+' Energy',
    effect:'New orders with a smaller partial execution are refused. Orders already placed keep the one they were signed with.'},
  {id:'first_fill_energy',label:'Energy of the first execution',unit:'Energy',
    note:'The most Energy the first execution of an order takes from its owner\'s deposit, as measured on the pool contract.',
    read:panel=>panel.limits.rental_terms.first_fill_energy,
    parse:text=>{const value=whole(text,'Energy of the first execution');if(value==='0'||BigInt(value)>10000000n)throw new Error('Energy of the first execution: from 1 to 10,000,000.');return value;},
    show:value=>grouped(value)+' Energy',
    effect:'New orders reserve for fees by the new value. An execution is not sent with a fee limit below this cost at the network\'s price of Energy: an order that reserved less waits.'},
  {id:'next_fill_energy',label:'Energy of a later execution',unit:'Energy',
    note:'The most Energy every execution of an order after the first takes.',
    read:panel=>panel.limits.rental_terms.next_fill_energy,
    parse:text=>{const value=whole(text,'Energy of a later execution');if(value==='0'||BigInt(value)>10000000n)throw new Error('Energy of a later execution: from 1 to 10,000,000.');return value;},
    show:value=>grouped(value)+' Energy',
    effect:'New orders reserve for fees by the new value. An execution is not sent with a fee limit below this cost at the network\'s price of Energy: an order that reserved less waits.'},
  {id:'discount_amount_permille',label:'Discount for the amount, at most',unit:'% of the price',scale:1,
    note:'What an execution is paid less for its size. It grows evenly from nothing to this part of the price, reached at the payment set below. The discount for the period is added to it. 0: none.',
    read:panel=>panel.limits.rental_terms.discount_amount_permille,parse:share,show:shareShown,effect:DISCOUNT_EFFECT},
  {id:'discount_full_amount_sun',label:'Payment with the full discount for the amount',unit:'TRX',scale:6,
    note:'An execution that pays this much, or more, has the whole discount for the amount.',
    read:panel=>panel.limits.rental_terms.discount_full_amount_sun,
    parse:text=>{const value=parseUnits(text,6,'Payment');
      if(BigInt(value)<1n||BigInt(value)>18446744073709551615n)throw new Error('Payment: the value must be greater than zero.');return value;},
    show:value=>formatUnits(value,6,6)+' TRX',hint:value=>formatUnits(value,6,6).replaceAll(',',''),effect:DISCOUNT_EFFECT},
  {id:'discount_term_permille',label:'Discount for the period, at most',unit:'% of the price',scale:1,
    note:'What an execution is paid less for the time of its rental. It grows evenly from nothing to this part of the price, reached at the period set below. 0: none.',
    read:panel=>panel.limits.rental_terms.discount_term_permille,parse:share,show:shareShown,effect:DISCOUNT_EFFECT},
  {id:'discount_full_term_seconds',label:'Period with the full discount for the period',unit:'days',
    note:'An execution rented for this long, or longer, has the whole discount for the period.',
    read:panel=>panel.limits.rental_terms.discount_full_term_seconds,
    parse:text=>{const days=whole(text,'Period');
      if(BigInt(days)<1n||BigInt(days)>30n)throw new Error('Period: from 1 to 30 days.');return (BigInt(days)*86400n).toString();},
    show:span,hint:value=>formatUnits((BigInt(value)*1000000n/86400n).toString(),6,6),effect:DISCOUNT_EFFECT},
  {id:'stake_headroom_permille',label:'Room in an order\'s stake limit',unit:'% of the stake',scale:1,
    note:'An order is signed with a limit of the pool\'s TRX its Energy may take: what it needs when signed and this much more. The need grows as the whole network stakes more; an order that has outgrown its limit is closed.',
    read:panel=>panel.limits.rental_terms.stake_headroom_permille,
    parse:text=>{const value=parseUnits(text,1,'Part of the stake');
      if(BigInt(value)>10000n)throw new Error('Part of the stake: from 0 to 1000%.');return value;},
    show:value=>formatUnits(value,1,1)+'% of the stake',
    effect:'Orders signed from now on carry the new room. Orders already placed keep the limit they were signed with.'},
  // How the payments of renters are shared.
  {id:'reward_holders_permille',label:'Payments sent to TEP holders',unit:'% of the payment',scale:1,
    note:'The part of every payment for Energy that goes to the rewards contract of the holders, in the transaction that delivers the Energy. The rest is the operator\'s. Nothing is sent while the pool names no rewards contract.',
    read:panel=>panel.limits.reward_policy.reward_holders_permille,
    parse:text=>{const value=parseUnits(text,1,'Part of the payment');
      if(BigInt(value)>1000n)throw new Error('Part of the payment: from 0 to 100%.');return value;},
    show:value=>formatUnits(value,1,1)+'% of the payment',
    effect:'Executions planned from now on follow the new value. The wiki says it.'},
  // The sessions of the site (the Sessions tab lists them).
  {id:'session_idle_seconds',label:'An unused session ends after',unit:'minutes',
    note:'How long a sign-in lasts without an action signed in under it. Every such action starts the time anew. 1440 minutes are a day.',
    read:panel=>panel.limits.session_terms.session_idle_seconds,
    parse:text=>{const minutes=whole(text,'An unused session ends after');
      if(BigInt(minutes)<1n||BigInt(minutes)>525600n)throw new Error('An unused session ends after: from 1 minute to 525,600 (a year).');return (BigInt(minutes)*60n).toString();},
    show:span,
    hint:value=>(BigInt(value)/60n).toString(),
    effect:'The sessions open now follow the new time from their last action: one that is past it by the new value ends at once.'},
  {id:'sessions_per_wallet',label:'Sessions of one wallet',unit:'sessions',
    note:'How many sign-ins one wallet may have open at once, in all browsers together. One more sign-in ends the session used longest ago.',
    read:panel=>panel.limits.session_terms.sessions_per_wallet,
    parse:text=>{const value=whole(text,'Sessions of one wallet');if(BigInt(value)<1n||BigInt(value)>100n)throw new Error('Sessions of one wallet: from 1 to 100.');return value;},
    show:value=>grouped(value),
    effect:'With a lower value every wallet keeps its most recently used sessions; the others end at once.'},
  {id:'session_history_rows',label:'Ended sessions kept',unit:'sessions',
    note:'How many ended sessions, of all wallets together, the Sessions tab keeps. The oldest ended are let go first. 0: none.',
    read:panel=>panel.limits.session_terms.session_history_rows,
    parse:text=>{const value=whole(text,'Ended sessions kept');if(BigInt(value)>100000n)throw new Error('Ended sessions kept: from 0 to 100,000.');return value;},
    show:value=>grouped(value),
    effect:'With a lower value the ended sessions beyond it are let go at once.'}
];
export const SETTING_FORM=Object.fromEntries(SETTINGS.map(item=>[item.id,'']));
export function settingById(id) { return SETTINGS.find(item=>item.id===id)||null; }
/// The value in force as the panel gives it (operator.mjs checkOperatorDashboard: a decimal string).
export function settingNow(panel,setting) { return setting.read(panel); }
export function settingShown(panel,setting) { return setting.show(settingNow(panel,setting)); }
// What the empty field of a setting shows: the value in force, the way it would be typed.
export function settingHint(panel,setting) {
  const value=settingNow(panel,setting);
  // A setting typed in another unit than it is kept in says how its value is typed.
  if(setting.hint)return setting.hint(value);
  return setting.scale?formatUnits(value,setting.scale,setting.scale):value;
}
export function settingTerms(setting,text) {
  if(!String(text??'').trim())throw new Error(setting.label+': enter the new value.');
  return {setting:setting.id,value:uint(setting.parse(text)).toString()};
}
export function createOperatorSettingActions({state,api,wallet,ledger,working,authorizeAction,requireWallet,getEpoch,newIntent,requestId,refresh,render,toast,verifyNetwork=expected=>wallet.verifyNetwork(expected)}) {
  const guard=confirmation=>{
    if(!canViewOperator(state)||state.owner!==confirmation.owner||getEpoch()!==confirmation.authEpoch||
      state.config.network_id!==confirmation.networkId||state.config.pool!==confirmation.pool||
      !wallet.matches(confirmation.owner))
      throw new Error('The administrator or network changed. The setting was not changed.');
  };
  return {
    prepare:id=>working('Checking the setting…',async()=>{
      const setting=settingById(id);
      if(!setting)throw new Error('Unknown setting.');
      await requireWallet();if(!canViewOperator(state))throw new Error('A confirmed administrator right is required.');
      const owner=state.owner,epoch=getEpoch(),networkId=state.config.network_id,pool=state.config.pool;
      try{
        const current=checkOperatorDashboard(await api.rpc('get_operator_dashboard'),owner,{network_id:networkId,pool});
        guard({owner,authEpoch:epoch,networkId,pool});state.operator=current;
        const before=settingNow(current,setting);
        // What is wrong with the value is shown in its row, beside the field.
        const terms=at(id,()=>{
          const asked=settingTerms(setting,state.forms['operator-settings'][id]);
          if(before===asked.value)throw new Error(IN_FORCE);
          return asked;
        });
        const intent=newIntent('operator_setting',setting.label,requestId('operator-setting'));
        state.confirm={kind:'operator-setting',title:setting.label,intentId:intent.id,owner,authEpoch:epoch,networkId,pool,terms,before,
          details:[['Network',networkId],['Pool',pool],['Setting',setting.label],['Current value',setting.show(before)],
            ['New value',setting.show(terms.value)]],
          note:'You will confirm the action in TronLink; no transaction is sent. The new value takes effect at once. '+setting.effect};
      }catch(error){roleRefused(state,error,{owner,authEpoch:epoch},getEpoch);throw error;}
    }),
    confirm:confirmation=>confirmation?.refused?undefined:working('Changing the setting…',async()=>{
      try{
        let authorization;
        try{
          await requireWallet();guard(confirmation);
          // The value in force is read once more: one changed since goes back to the review.
          const setting=settingById(confirmation.terms.setting);
          const fresh=checkOperatorDashboard(await api.rpc('get_operator_dashboard'),confirmation.owner,{network_id:confirmation.networkId,pool:confirmation.pool});
          guard(confirmation);state.operator=fresh;
          const value=settingNow(fresh,setting);
          if(value===confirmation.terms.value)throw new Error(IN_FORCE);
          if(value!==confirmation.before){
            confirmation.before=value;
            confirmation.details=confirmation.details.map(([label,shown])=>[label,label==='Current value'?settingShown(fresh,setting):shown]);
            throw new Error(SETTING_CHANGED);
          }
          await verifyNetwork(confirmation.networkId);guard(confirmation);
          authorization=await authorizeAction({method:SETTING_METHOD,params:confirmation.terms,id:confirmation.intentId});
          guard(confirmation);
        }catch(error){roleRefused(state,error,confirmation,getEpoch);throw error;}
        // What became of it is the operator's word of this very signed change, never a
        // guess from the value now in force: another change may have gone through since.
        await confirmProvenAction({state,api,ledger,confirmation,getEpoch,method:SETTING_METHOD,authorization,toast,refresh,
          accept:answer=>{
            if(answer?.setting!==confirmation.terms.setting||answer?.value!==confirmation.terms.value)throw new Error('not this change');
            return answer;
          },
          // Called only while the row is still that of this very signed change.
          taken:()=>{ledger.update(confirmation.intentId,{stage:'observed',status:'solid',admitted:true});},
          done:()=>{state.forms['operator-settings'][confirmation.terms.setting]='';},
          said:()=>toast('The setting is changed.','success')});
      }finally{render();}
    })
  };
}
