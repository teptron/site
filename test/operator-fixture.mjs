export const OWNER='41'+'11'.repeat(20);
export const POOL='41'+'22'.repeat(20);
export const SR='41'+'33'.repeat(20);
export const SR2='41'+'44'.repeat(20);
export const NETWORK='aa'.repeat(32);
export const CONFIG={network_id:NETWORK,pool:POOL};
export const NONCE='action/'+'ab'.repeat(32);
/// The page's signing of an administrator's action, as action-auth.mjs does it: the
/// exact signed request is kept with the row, and the proof is what is handed in.
export function authorizing(ledger,nonce=NONCE) {
  return async({method,params,id})=>{
    const authorization={owner:OWNER,origin:'https://site.example',nonce,issued_at_ms:1000,expires_at_ms:181000,
      signature:'0x'+'11'.repeat(65),signature_scheme:'tip191_utf8_v1'};
    const saved=ledger.update(id,{actionRequest:{method,id,params:structuredClone(params),authorization}});
    if(!saved?.actionRequest)throw new Error('The action ID no longer belongs to the current confirmation.');
    return authorization;
  };
}
/// The job of an administrator's action as the operator tells it,
/// in the state named: without a transaction, with one in no block,
/// or with one in a block — final only where `more` says so, or the state is `solid`.
export function job(id,status,more={}) {
  const none=['prepared','not_found','signer_rejected','superseded'].includes(status),inBlock=['included','failed','solid'].includes(status);
  return {operation_id:id,request_id:id,status,txid:none?null:'ab'.repeat(32),block_number:inBlock?'7':null,block_hash:inBlock?'cd'.repeat(32):null,
    indexed:inBlock,solid:status==='solid',error:null,...more};
}
export function dashboard() {
  return {schema:1,owner:OWNER,is_admin:true,network_id:NETWORK,pool:POOL,test_only:true,
    as_of:{head:{number:'1200',hash:'ab'.repeat(32),time:1794867000000},solid:{number:'1182',hash:'cd'.repeat(32),time:1794866946000}},
    health:{requires_attention:false,source_available:true,source_health:'healthy',automatic_matching:true,reorg_pending:false,signer_available:true},
    operator:{address:'41'+'55'.repeat(20),epoch:'1',admin:OWNER,proxy_admin:OWNER,implementation:'41'+'66'.repeat(20)},
    resources:{state:{available_energy:'8350000',available_stake_sun:'850000000000',free_stake_sun:['0','750000000000'],unstake_needed_sun:'10000000000',used_stake_sun:'12500000',exit_window_blocks:'30',EnergyLimit:'12000000',EnergyUsed:'3650000',TotalEnergyLimit:'180000000000',TotalEnergyWeight:'1500000000',tronPowerLimit:'900000',tronPowerUsed:'600000'},source_available:true,error:null},
    operator_wallet:{address:'41'+'55'.repeat(20),balance_sun:'250000000',resources:{EnergyLimit:'40000',EnergyUsed:'10000',NetLimit:'5000',NetUsed:'500'},error:null},
    holder_rewards:{contract:'41'+'77'.repeat(20),balance_sun:'4500000',error:null},
    voting:{total_votes:'900000',used_votes:'600000',available_votes:'300000',current_votes:[{sr:SR,count:'600000'}],unclaimed_rewards_sun:'12345678',
      source:'live_node',error:null},
    rewards:{source_available:true,eligible:true,resource:1,unclaimed_rewards_sun:'12345678',voting_reward_liquid_sun:'0',expected_stake_sun:'12345678',min_stake_sun:'1000000',skip_reason:null},
    rewards_maintenance:{enabled:true,interval_secs:'3600',last_check_at:'1794860000',next_check_at:'1794863600',last_claim_check_at:'1794860000',last_vote_check_at:'1794860000',last_claim_at:null,last_vote_at:null,phase:'idle',skip_reason:'unchanged'},
    maintenance:{policy:{},jobs:[],attempts:'0',last_unstake_at:'1794860000',last_collect_at:'1794860000',completed_counts:{},failed_at:null,last_error:null},
    exit_requests:null,recent_actions:[],operation_counts:{solid:'12',submitted:'1'},limits:{max_fee_limit_sun:'1000000000',max_vote_targets:'30',
      minimum_price_sun_per_million_energy_day:'35000000',
      rental_terms:{recovery_seconds:'86400',min_lease_seconds:'86400',min_order_energy:'30000',min_part_energy:'20000',first_fill_energy:'97000',next_fill_energy:'68000',discount_amount_permille:'10',discount_full_amount_sun:'1000000000',discount_term_permille:'10',discount_full_term_seconds:'2592000',stake_headroom_permille:'10',price_wait_seconds:'86400',max_active_orders:'10000'},
      reward_policy:{reward_holders_permille:'300',reward_operator_permille:'700'},
      session_terms:{session_idle_seconds:'86400',sessions_per_wallet:'10',session_history_rows:'1000'}}};
}
