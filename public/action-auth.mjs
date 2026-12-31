import {validateWebActionChallenge,canonicalSortedJson} from './signing.mjs';
import {REVIEW_CLOSED} from './review.mjs';
/// `isOpen(intentId)`: whether the review of that action, by its row or its own id, is the one open in the page.
/// `kept`: false where the page keeps no row of the action, what it changes telling of it.
export function createWebActionAuthorizer({state,api,wallet,ledger,getEpoch,render,origin=globalThis.location?.origin,now=()=>Date.now(),isOpen=()=>true,verifyNetwork=expected=>wallet.verifyNetwork(expected)}) {
  return async function authorizeAction({method,params,id,intentId=id,kept=true}) {
    const owner=state.owner,epoch=getEpoch(),network=state.config?.network_id,pool=state.config?.pool;
    const guard=()=>{
      if(!owner||state.owner!==owner||getEpoch()!==epoch||state.config?.network_id!==network||
        state.config?.pool!==pool||!wallet.matches(owner))
        throw new Error('The account or network changed during signing. The action was not sent.');
      if(!isOpen(intentId))throw new Error(REVIEW_CLOSED);
    };
    guard();
    const challenge=await api.rpc('prepare_web_action',{method,request_id:id,params});guard();
    const message=validateWebActionChallenge(challenge,{method,request_id:id,params,owner,network_id:network,pool,origin},now());
    state.busy='Confirm this specific action in TronLink…';render();
    const signature=await wallet.signMessage(message);guard();
    await verifyNetwork(network);guard();
    // Expired challenges cannot be refreshed or re-signed implicitly.
    validateWebActionChallenge(challenge,{method,request_id:id,params,owner,network_id:network,pool,origin},now());
    const authorization={...challenge.authorization,signature};
    if(!kept)return authorization;
    const intent=ledger.forOwner(owner).find(row=>row.id===intentId);
    if(!intent)throw new Error('The action ID no longer belongs to the current confirmation.');
    const actionRequest={method,id,params:structuredClone(params),authorization:structuredClone(authorization)};
    const saved=ledger.update(intentId,{actionRequest});
    if(!saved?.actionRequest||canonicalSortedJson(saved.actionRequest)!==canonicalSortedJson(actionRequest))
      throw new Error('The exact signed action could not be saved. It was not sent.');
    return authorization;
  };
}
