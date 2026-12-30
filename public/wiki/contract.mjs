// The contract for one who calls it without this site: what anyone may call, what can be read,
// what it says. The addresses are the pool's own, as the site is told them. The functions are
// those of the contract's source, and tests kept beside it hold the signatures to it.
import {tronAddress} from '../format.mjs';
import {p,code,list,table,address} from './text.mjs';
export const POOL_CALLS=`function mint(uint256 minShares,uint8 r) external payable returns(uint256)
function mintFor(address owner,uint256 minShares,uint8 r) external payable returns(uint256)
function unmint(uint128 shares,uint128 minAssets) external returns(uint256 id)
function cancelUnmint(uint256 id,uint256 minShares) external
function endLease(bytes32 lease) external
function endLeases(bytes32[] calldata names) external
function unstake() external returns(uint256 amount)
function collectUnfrozen() external returns(uint256 amount)
function settleEpochs(uint8 maxEpochs) external returns(uint256 processed)
function withdraw(uint256 id,uint128 assets) external
function collectVotingRewards() external returns(uint256)
function addRewards(uint128 surplusAssets,uint8 r) external payable
function approve(address spender,uint256 value) external returns(bool)
function transfer(address to,uint256 value) external returns(bool)
function transferFrom(address from,address to,uint256 value) external returns(bool)`;
export const POOL_READS=`function totalAssets() public view returns(uint256)
function previewMint(uint256 assets) public view returns(uint256)
function previewUnmint(uint256 shares) public view returns(uint256)
function unclaimedVotingRewards() public view returns(uint256)
function freeStake(uint8 r) public view virtual returns(uint256)
function unstakeNeeded() public view returns(uint256)
function unstakeInterval() public view virtual returns(uint256)
function exitWindow() public view returns(uint256 blocks)
function leases(bytes32 lease) public view returns(address receiver,uint8 resource,uint128 amount,uint64 expiry)
function paidParts(bytes32 lease) public view returns(uint256)
function relatedDeposit(address owner) public view returns(address)`;
export const REWARDS_CALLS=`function claim(address holder,uint256 accrued,uint256 accruedAll,uint256 amount,uint64 expiry,uint8 v,bytes32 r,bytes32 s) external
function fund() external payable
function statementDigest(address holder,uint256 accrued,uint256 accruedAll,uint64 expiry) public view returns(bytes32)`;
export const POOL_EVENTS=`event Transfer(address indexed from,address indexed to,uint256 value)
event Approval(address indexed owner,address indexed spender,uint256 value)
event Minted(address indexed owner,uint256 assets,uint256 shares)
event Unminted(uint256 indexed id,address indexed owner,uint256 shares,uint256 assets,uint256 epoch)
event ExitCancelled(uint256 indexed id,address indexed owner,uint256 assets)
event EpochSealed(uint256 indexed epoch,uint256 assets)
event EpochReady(uint256 indexed epoch,uint256 assets)
event PrincipalWithdrawn(uint256 indexed id,address indexed owner,uint256 assets)
event UnstakeStarted(uint8 resource,uint256 assets,uint256 nextUnstakeAt)
event NativeReturned(uint256 assets)
event LeaseSet(bytes32 indexed order,address indexed receiver,uint8 resource,uint128 amount,uint64 expiry)
event LeaseEnded(bytes32 indexed order,address indexed receiver,uint8 resource,uint128 amount)
event RewardsAdded(uint256 assets,uint8 resource)
event RewardsPaid(bytes32 indexed order,address indexed rewards,uint256 amount)
event VotingRewardsCollected(uint256 assets)`;
const EXAMPLE=pool=>`import {TronWeb} from 'tronweb';

const POOL = '${pool||'the pool contract, T…'}';
const abi = [
  {type: 'function', name: 'balanceOf', stateMutability: 'view', inputs: [{name: 'owner', type: 'address'}], outputs: [{type: 'uint256'}]},
  {type: 'function', name: 'previewUnmint', stateMutability: 'view', inputs: [{name: 'shares', type: 'uint256'}], outputs: [{type: 'uint256'}]},
  {type: 'function', name: 'unmint', stateMutability: 'nonpayable', inputs: [{name: 'shares', type: 'uint128'}, {name: 'minAssets', type: 'uint128'}], outputs: [{name: 'id', type: 'uint256'}]},
];
const tron = new TronWeb({fullHost: process.env.TRON_NODE, privateKey: process.env.WALLET_KEY});
const pool = tron.contract(abi, POOL);

const shares = await pool.balanceOf(tron.defaultAddress.base58).call();
console.log('TEP', shares, 'worth in SUN', await pool.previewUnmint(shares.toString()).call());
// Begin an exit of all of it:
// const txid = await pool.unmint(shares.toString(), '0').send({feeLimit: 100_000_000});
`;
export const CONTRACT={name:'contract',title:'The contract',wide:true,items:({config,dashboard:d})=>[
  ['addresses','Addresses',()=>{
    const pool=config?.pool,rewards=d?.rewards?.contract;
    return [
      pool?address('Pool and TEP token',tronAddress(pool),pool):p('The address of the pool is not known yet.'),
      rewards?address('Rewards',tronAddress(rewards),rewards):d?p('This pool has no rewards contract.'):null,
      p('The pool and its token TEP are one contract at one address. The address stays; until the contract is final, the code behind it can be replaced. `implementation()` tells the address of the code in force.')];
  }],
  ['token','TEP as a token',()=>[
    p('TEP is a TRC-20 token: name Tron Energy Pool, symbol TEP, 18 decimals. `transfer`, `approve`, `transferFrom`, `balanceOf`, `allowance` and `totalSupply` are as in any other.'),
    p('Two things are its own. TEP cannot be sent to the pool’s own address: to give them back, call `unmint`. And an allowance of the largest number does not go down when it is used.')]],
  ['enter','TRX in, TEP out',()=>[
    p('Call `mint(minShares, 1)` and send TRX with it, from 1 TRX. The TRX are staked for Energy and the TEP are yours in the same transaction. `previewMint` tells how many; fewer than `minShares`, and the call fails. `mintFor` does the same for another address.'),
    p('In `mint`, `r` is what the stake gives: 1 Energy, 0 Bandwidth.')]],
  ['exit','TEP back, TRX out',()=>[
    p('An exit is a few calls. Only the first is yours to make: the others may come from any address, and the TRX go only to the one that began the exit.'),
    table(['Call','What it does'],[
      ['`unmint(shares, minAssets)`','Takes your TEP and fixes the TRX owed for them. The answer, and the event `Unminted`, give the `id` of the exit'],
      ['`endLease(lease)`','Takes back stake whose rental is over, if the pool has too little free'],
      ['`unstake()`','Closes the open group of exits and starts the network’s unstaking for what they lack. It starts none before `nextUnstakeAt()`, nor for exits asked for in the last minutes, nor where the pool has the TRX already. Called at any time it also brings in what has been unstaked and marks the groups that are covered'],
      ['`collectUnfrozen()`','When the unstaking is over: brings the TRX into the contract and marks the closed groups that are covered'],
      ['`settleEpochs(maxEpochs)`','Marks as `ready` the closed groups the TRX in the contract cover, the oldest first, `maxEpochs` of them at most: 1 to 32. Closes the open group before that if the TRX are enough for every exit. Needed where the pool has the TRX already: no unstaking closes the group then'],
      ['`withdraw(id, assets)`','Pays the exit out to its owner, whole or in part, once its group is `ready`']]),
    p('`exitTickets(id)` gives the owner, the TRX still owed and the group of the exit, for the ids from 1 to `nextExitId()`; one paid in full or turned back is empty. `exitEpochs(group)` tells whether that group `isSealed`, that is closed, and `ready` to be paid. Not ready yet after `settleEpochs`: older groups go first, or TRX are lacking. Bring them in by the calls above and call it again.'),
    p('`cancelUnmint(id, minShares)` turns an exit back into TEP at the rate of the moment. It is for its owner only, and only while the group is not closed. The unstaking closes it, or `settleEpochs` once the pool has the TRX for every exit.'),
    p('An exit may be owned by a contract. Its code runs when the TRX come, on the Energy of the one that called `withdraw`: set a fee limit when you pay out somebody else’s exit. A contract that refuses TRX cannot be paid.')]],
  ['rentals','Rentals',()=>[
    p('`leases(lease)` gives the receiver, the resource, the stake and the end of a rental; its name is the first field of the event `LeaseSet`. Until the end nobody can take it back or make it smaller. From the end on anyone can call `endLease`; for one that is ended already it does nothing. A rental is made for at most 30 days, and while it runs it may be renewed at any time, to end up to 31 days from then.'),
    p('New rentals are paid through [orders](#/wiki/api/prepare_order), not by a call of your own.')]],
  ['calls','What anyone can call',()=>[
    code(POOL_CALLS,'Pool'),
    p('`addRewards(0, 1)` with TRX gives them to the pool: they are staked, no TEP are issued, and you do not get them back.'),
    p('A call that cannot be done fails with `Invalid`, `Unauthorized`, `Unavailable` (not now: no stake free, or not ready yet), `Slippage` (fewer than you asked for at least) or `Locked` (a rental still runs).')]],
  ['read','What can be read',()=>[
    code(POOL_READS,'Pool'),
    list('The rate of TEP is `(totalAssets() + 1) / (totalSupply() + 10¹²)`: SUN for 10⁻¹⁸ TEP. `previewUnmint(shares)` reckons by it and rounds down.',
      '`accountedLiquid()`, `nonLiquid()`, `inFlight()`: TRX in cash; staked or being unstaked; being unstaked.',
      '`totalReserved()`, `readyLiabilities()`: owed to all exits; of that, ready to be paid.',
      '`nextUnstakeAt()`, `openEpoch()`, `nextExitId()`, `rewards()`, `operator()`, `admin()`, `MAX_LEASE()`.'),
    p('Read with the functions as they are written here, not with the ABI an explorer shows for the address: that one is of the shell around the code.')]],
  ['rewards','The rewards contract',()=>[
    p('`claim` pays a holder the rewards counted to it. It needs a statement with a signature, which [prepare_reward_claim](#/wiki/api/prepare_reward_claim) gives; the statement holds for ten minutes at most: until its `expiry`, `setOperator()` or `voidStatements()`, whichever comes first. Anyone may send it, the TRX go to the holder.'),
    code(REWARDS_CALLS,'Rewards'),
    p('`taken(address)` is what a holder has had, `takenByAll()` what all have had, `excluded(address)` whether an address is left out of the count.'),
    p('A claim fails with `Expired`, `Overdrawn` (more than was counted to you), `Unbacked` (more is counted than came in), `Unavailable` (the holder’s address refused the TRX), `Unauthorized` (not signed by the operator of now, or voided) or `Invalid`.')]],
  ['events','Events',()=>[code(POOL_EVENTS,'Pool'),code('event Claimed(address indexed holder,uint256 amount,uint256 taken)\nevent Funded(address indexed from,uint256 amount)','Rewards')]],
  ['example','Call it with TronWeb',()=>[code(EXAMPLE(config?.pool?tronAddress(config.pool):null),'JavaScript'),p('`TRON_NODE` is the address of a node of the network this pool is on.')]],
]};
