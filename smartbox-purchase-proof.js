'use strict';
const KIND='PHARAOH_SMARTBOX_V2';
const norm=v=>String(v || '').trim().toLowerCase();
const wallet=v=>/^0x[0-9a-f]{40}$/.test(norm(v));
const hash=v=>/^0x[0-9a-f]{64}$/.test(norm(v));
function fail(code,message,retryable=false){const e=new Error(message || code);e.code=code;e.retryable=retryable;throw e;}
function assertPurchaseProof(p,expected,{receipt=false}={}){
  if(!p || p.protocol!==KIND || p.giftId!==expected.giftId ||
     !wallet(expected.paymentWallet) || norm(p.paymentWallet)!==norm(expected.paymentWallet) ||
     norm(p.rgxOwnerWallet)!==norm(expected.paymentWallet) ||
     String(p.donationId)!==String(expected.donationId) || !/^[1-9]\d*$/.test(String(p.donationId)) ||
     !hash(expected.paymentTxHash) || norm(p.paymentTxHash)!==norm(expected.paymentTxHash) ||
     !hash(expected.registerTxHash) || norm(p.registerTxHash)!==norm(expected.registerTxHash) ||
     Number(p.amountUSDC)!==2 || Number(p.rgxMinted)!==1 ||
     !hash(p.completionTxHash) || !Number.isSafeInteger(Number(p.completionBlockNumber)) || Number(p.completionBlockNumber)<=0) {
    fail('GIFT_ROG_COMPLETION_PROOF_INVALID','Prova completamento ROG non coerente con la Carta Regalo',true);
  }
  if(receipt && (p.receiptVerified!==true || !Number.isSafeInteger(Number(p.confirmations)) || Number(p.confirmations)<1 ||
      !Number.isSafeInteger(Number(p.completionBlockTimestamp)) || Number(p.completionBlockTimestamp)<=0)) fail('GIFT_ROG_COMPLETION_RECEIPT_REQUIRED','Completamento ROG non verificato indipendentemente',true);
  return p;
}
function assertStored(row){
  let registration=row?.rog_registration_proof;
  if(typeof registration==='string'){try{registration=JSON.parse(registration);}catch(_){registration=null;}}
  if(!row?.gift_code_hash || Number(row.rog_amount_usdc)!==2 || !registration?.smartboxCompletion) fail('GIFT_ROG_COMPLETION_REQUIRED','Prima dei 100 USDC deve essere verificato il completamento blockchain ROG',true);
  return assertPurchaseProof(registration.smartboxCompletion,{giftId:row.gift_id,paymentWallet:row.payment_wallet,donationId:row.rog_donation_id,paymentTxHash:row.rog_usdc_tx_hash,registerTxHash:row.rog_register_tx_hash},{receipt:true});
}
function assertPharaohOrder(row,pharaohProof){
  const p=assertStored(row), block=Number(pharaohProof?.blockNumber);
  if(!Number.isSafeInteger(block) || block<=Number(p.completionBlockNumber)) fail('GIFT_PHARAOH_BEFORE_ROG_COMPLETION','Il pagamento PHARAOH deve seguire il completamento ROG');
  return p;
}
module.exports={KIND,assertPurchaseProof,assertStored,assertPharaohOrder};
