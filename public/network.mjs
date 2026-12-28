// Which chain the site stands on, as the server's configuration tells it
// (`network` in /api/config). The private stand hands out test TRX and gives
// the wallet its own node address; a public network does neither: the wallet
// already knows the network and its coins come from that network's own faucet.
const NETWORKS={
  private:{id:'private',label:'Private test network',note:'Test TRX · data separate from mainnet',wallet:'Teptron Private',
    intro:'This is a separate test network. Signing in takes a signature by the address; a transfer takes a separate transaction signature. The site checks the genesis before financial actions.'},
  nile:{id:'nile',label:'Nile test network',note:'TRON public testnet · test TRX only, no real funds',wallet:'TRON Nile Testnet',faucetUrl:'https://nileex.io/join/getJoinPage',
    intro:'This is Nile, the public TRON test network: its TRX have no value and nothing here touches mainnet funds. Signing in takes a signature by the address; a transfer takes a separate transaction signature. The site checks the genesis before financial actions.'},
};
// Until the server has said which network this is — while the page loads, or
// if it names one this page does not know — nothing of any network is shown:
// no name, no note, no way to set a wallet up. One network's words never
// stand in for another's.
const UNKNOWN={id:'unknown',label:'',note:'',wallet:'the network of this site',intro:''};
export function networkOf(config) {
  return (config&&Object.hasOwn(NETWORKS,config.network)&&NETWORKS[config.network])||UNKNOWN;
}
// Test TRX are handed out by the site only where its server says so.
export function hasTestFaucet(config) {
  return config?.test_only===true && networkOf(config).id==='private';
}
