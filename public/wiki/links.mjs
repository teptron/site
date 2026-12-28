// Where to go on from the wiki. The source code is linked only while text.mjs names its place.
import {networkOf} from '../network.mjs';
import {tronAddress} from '../format.mjs';
import {p,list} from './text.mjs';
export const LINKS={name:'links',title:'Links',items:(state,github)=>[
  ['site','On this site',()=>[list(
    '[Energy](#/energy): rent Energy, see the orders of the pool',
    '[Stake](#/stake): deposit TRX for TEP, redeem, take rewards',
    '[Account](#/account): your payment wallet and all you have done',
    '[API](#/wiki/api): for programs')]],
  ['tron','TRON',()=>[list(
    ...(networkOf(state.config).id==='nile'?['[The pool on TRONSCAN](https://nile.tronscan.org/#/contract/'+tronAddress(state.config.pool)+'), the Nile test network']:[]),
    '[TRON for developers](https://developers.tron.network): Energy, staking, contracts',
    '[TronWeb](https://tronweb.network): the library of the examples',
    '[TronLink](https://www.tronlink.org): the wallet this site works with')]],
  ...(github?[['code','Source code',()=>[p('Everything is open to read.'),list(
    '[Contract]('+github+'/contract)','[Site]('+github+'/site)','[TRON node]('+github+'/node)')]]]:[]),
]};
