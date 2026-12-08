'use strict';
const fail=code=>{throw Object.assign(Error(code),{code});};
// ethers v5/v6 expose different tx/receipt index and hash aliases. Read raw
// JSON-RPC for canonical fields, do not manufacture a missing transaction index.
function rpcProvider(p){
 if(typeof p.send!=='function')return p;
 const num=v=>{if(typeof v!=='string'||!/^0x[0-9a-f]+$/i.test(v))fail('PHARAOH_RPC_QUANTITY');const n=Number(BigInt(v));if(!Number.isSafeInteger(n)||n<0)fail('PHARAOH_RPC_QUANTITY');return n;};
 const common=x=>({...x,blockNumber:num(x.blockNumber),transactionIndex:num(x.transactionIndex)});
 return {getNetwork:()=>p.getNetwork(),getBlockNumber:()=>p.getBlockNumber(),
  getTransaction:async h=>{const x=await p.send('eth_getTransactionByHash',[h]);return x&&{...common(x),data:x.input,chainId:num(x.chainId)};},
  getTransactionReceipt:async h=>{const x=await p.send('eth_getTransactionReceipt',[h]);return x&&{...common(x),status:num(x.status),logs:x.logs.map(l=>({...common(l),logIndex:num(l.logIndex)}))};},
  getBlock:async n=>p.getBlock(n)};
}
module.exports={rpcProvider};
