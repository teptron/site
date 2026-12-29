// Where to go on from the wiki. The source code is linked only while text.mjs names its place.
import {networkOf} from '../network.mjs';
import {tronAddress} from '../format.mjs';
import {p,list,TELEGRAM} from './text.mjs';
/// What is published there, for the wiki and llms.txt: [title, repository, what it is].
export const CODE=[['Contracts','contract','the pool, its token TEP and the rewards'],['Site','site','these pages and the API’s documents'],['TRON node','node','a full node in Rust']];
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
  ['group','Questions and feedback',()=>[p('In the group on [Telegram]('+TELEGRAM+').')]],
  ...(github?[['code','Source code',()=>[p('On [GitHub]('+github+'), open to read:'),list(...CODE.map(([title,name,what])=>'['+title+']('+github+'/'+name+'): '+what))]]]:[]),
]};
