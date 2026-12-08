'use strict';
// Laboratory proof layer only. Uses the exact PHRSBX1 format verified by
// SMARTBOX_PHARAOH_MARKER_READONLY_V2. No signer, writes or network sends.
const { createHash }=require('node:crypto');
const { proofFromReceipt,TRANSFER_TOPIC,REGISTER_TOPIC }=require('./smartbox-recovery-core.cjs');
const KIND='PHARAOH_SMARTBOX_V2';
const PROTOCOL='PHARAOH_SMARTBOX_TAGGED_V1';
const MAGIC='50485253425831';
const AMOUNT=2000000n;
const norm=v=>typeof v==='string'?v.toLowerCase():'';
const validAddress=v=>/^0x[0-9a-f]{40}$/.test(norm(v))&&!/^0x0{40}$/.test(norm(v));
const validHash=v=>/^0x[0-9a-f]{64}$/.test(norm(v))&&!/^0x0{64}$/.test(norm(v));
const validGift=v=>typeof v==='string'&&/^gift_[0-9a-f]{48}$/.test(v);
const uint=v=>BigInt(v).toString(16).padStart(64,'0');
const addrword=v=>norm(v).slice(2).padStart(64,'0');
function must(ok,code){if(!ok)throw Object.assign(new Error(code),{code});}
function makePlan({phase,giftId,payer,paymentHash,createdAtSec},config){
 must(config?.chainId===137,'PHARAOH_CHAIN');
 must(validGift(giftId),'PHARAOH_GIFT_ID');
 must(validAddress(payer)&&validAddress(config.token)&&validAddress(config.cassa)&&validAddress(config.rog),'PHARAOH_ADDRESS');
 must(norm(payer)!==norm(config.cassa),'PHARAOH_SELF_PAYMENT');
 must(['ROG_TRANSFER','ROG_REGISTER'].includes(phase),'PHARAOH_PHASE');
 must(Number.isSafeInteger(createdAtSec)&&createdAtSec>0,'PHARAOH_CREATED_AT');
 const reg=phase==='ROG_REGISTER';
 must(reg?validHash(paymentHash):paymentHash==null,'PHARAOH_PRIOR_PAYMENT');
 const from=norm(payer),to=norm(reg?config.rog:config.token);
 const base='0x'+(reg?'72f4fdbf'+uint(AMOUNT):'a9059cbb'+addrword(config.cassa)+uint(AMOUNT));
 const identity=JSON.stringify([PROTOCOL,137,phase,giftId,from,to,base,reg?norm(paymentHash):null]);
 const marker=MAGIC+(reg?'02':'01')+createHash('sha256').update(identity,'utf8').digest('hex').slice(0,48);
 return Object.freeze({chainId:137,phase,giftId,from,to,base,data:base+marker,marker:'0x'+marker,value:'0x0',createdAtSec,amountAtomic:AMOUNT.toString(),recipient:reg?null:norm(config.cassa),eventAddress:to,eventTopic:reg?REGISTER_TOPIC:TRANSFER_TOPIC});
}
function planForRow(row,phase,config){
 // The protocol field is a proposed immutable DB discriminator for new
 // purchases. Missing/legacy values must not silently become tagged.
 must(row?.gift_kind===KIND&&row.payment_protocol===PROTOCOL&&validGift(row.gift_id)&&Number(row.amount_usdc)===2,'PHARAOH_PROTOCOL_IDENTITY');
 const createdAtSec=Math.floor(new Date(row.created_at).getTime()/1000);
 return makePlan({phase,giftId:row.gift_id,payer:row.donor_wallet,paymentHash:phase==='ROG_REGISTER'?row.tx_hash:null,createdAtSec},config);
}
async function readProof({provider,plan,txHash,minConfirmations=2}){
 must(validHash(txHash),'PHARAOH_HASH');
 must(Number.isSafeInteger(minConfirmations)&&minConfirmations>0&&minConfirmations<=1000,'PHARAOH_CONFIRMATIONS_CONFIG');
 const network=await provider.getNetwork();
 must(Number(network?.chainId)===137,'PHARAOH_RPC_CHAIN');
 const hash=norm(txHash);
 const [tx,receipt]=await Promise.all([provider.getTransaction(hash),provider.getTransactionReceipt(hash)]);
 must(tx&&receipt&&norm(tx.hash)===hash&&norm(receipt.transactionHash)===hash,'PHARAOH_RPC_RECEIPT_IDENTITY');
 const [block,head]=await Promise.all([provider.getBlock(receipt.blockNumber),provider.getBlockNumber()]);
 const p=proofFromReceipt(plan,tx,receipt,block);
 must(Number.isSafeInteger(head)&&head-p.blockNumber+1>=minConfirmations,'PHARAOH_CONFIRMATIONS_PENDING');
 return p;
}
async function verifyPayment({provider,row,txHash,config,minConfirmations}){
 must(!row?.tx_hash||norm(row.tx_hash)===norm(txHash),'PHARAOH_PAYMENT_ALREADY_BOUND');
 const plan=planForRow(row,'ROG_TRANSFER',config);
 const p=await readProof({provider,plan,txHash,minConfirmations});
 return {...p,success:true,smartboxTagged:true,protocol:PROTOCOL,donor:plan.from,recipient:plan.recipient,amountUSDC:'2.0',amountWei:'2000000'};
}
async function verifyRegistration({provider,row,registerTxHash,donationId,config,minConfirmations}){
 must(validHash(row?.tx_hash)&&validHash(registerTxHash)&&norm(row.tx_hash)!==norm(registerTxHash),'PHARAOH_REGISTER_HASH');
 must(/^[1-9]\d*$/.test(String(donationId)),'PHARAOH_DONATION_ID');
 must(!row.onchain_donation_id||String(row.onchain_donation_id)===String(donationId),'PHARAOH_DONATION_ALREADY_BOUND');
 must(!row.onchain_register_tx_hash||norm(row.onchain_register_tx_hash)===norm(registerTxHash),'PHARAOH_REGISTER_ALREADY_BOUND');
 const payment=await verifyPayment({provider,row,txHash:row.tx_hash,config,minConfirmations});
 const plan=planForRow(row,'ROG_REGISTER',config);
 const p=await readProof({provider,plan,txHash:registerTxHash,minConfirmations});
 must(p.donationId===String(donationId),'PHARAOH_DONATION_MISMATCH');
 must(p.blockNumber>payment.blockNumber||(p.blockNumber===payment.blockNumber&&p.transactionIndex>payment.transactionIndex),'PHARAOH_PAYMENT_ORDER');
 return {...p,success:true,smartboxTagged:true,protocol:PROTOCOL,registerTxHash:p.txHash,donor:plan.from,amountWei:'2000000',expiresAt:String(p.timeout),paymentTxHash:payment.txHash};
}
module.exports={KIND,PROTOCOL,MAGIC,makePlan,planForRow,verifyPayment,verifyRegistration};
