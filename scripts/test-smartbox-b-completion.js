'use strict';
const assert=require('node:assert/strict');
const {ethers}=require('ethers');
const P=require('../smartbox-purchase-proof');
const R=require('../rog-donation-manager');
const payer='0x'+'1'.repeat(40),other='0x'+'2'.repeat(40),contract='0x'+'3'.repeat(40);
const tx='0x'+'a'.repeat(64),reg='0x'+'b'.repeat(64),completion='0x'+'c'.repeat(64),giftId='gift_'+'d'.repeat(48);
const expected={giftId,paymentWallet:payer,donationId:'42',paymentTxHash:tx,registerTxHash:reg};
const upstream={protocol:P.KIND,...expected,completionTxHash:completion,completionBlockNumber:101,rgxOwnerWallet:payer,rgxMinted:1,amountUSDC:2};
const verified={...upstream,receiptVerified:true,confirmations:2,completionBlockTimestamp:1100};
const row={gift_id:giftId,payment_wallet:payer,rog_donation_id:'42',rog_usdc_tx_hash:tx,rog_register_tx_hash:reg,rog_amount_usdc:2,gift_code_hash:'hash',rog_registration_proof:{smartboxCompletion:verified}};
assert.equal(P.assertStored(row).completionTxHash,completion);
assert.throws(()=>P.assertStored({...row,rog_registration_proof:{}}),/completamento blockchain ROG/);
assert.throws(()=>P.assertStored({...row,rog_registration_proof:{smartboxCompletion:upstream}}),/indipendentemente/);
assert.throws(()=>P.assertPurchaseProof({...upstream,rgxOwnerWallet:other},expected),/non coerente/);
assert.throws(()=>P.assertPurchaseProof({...upstream,rgxMinted:2},expected),/non coerente/);
assert.throws(()=>P.assertPurchaseProof({...upstream,paymentTxHash:reg},expected),/non coerente/);
assert.throws(()=>P.assertPurchaseProof({...upstream,donationId:'43'},expected),/non coerente/);
assert.throws(()=>P.assertPharaohOrder(row,{blockNumber:101}),/deve seguire/);
assert.equal(P.assertPharaohOrder(row,{blockNumber:102}).completionTxHash,completion);
const iface=new ethers.Interface([
  'event DonationCompleted(uint256 indexed donationId, address indexed donor, uint256 amount, uint256 tokensToMint, bytes32 externalTxHash)',
  'event RGxTokenMinted(uint256 indexed tokenId, address indexed owner, uint256 donationId)'
]);
function log(name,args){return {address:contract,...iface.encodeEventLog(iface.getEvent(name),args)};}
const correct=log('DonationCompleted',[42,payer,2000000n,1n,tx]),mint=log('RGxTokenMinted',[123,payer,42]);
const registrationProof={receiptVerified:true,donationId:'42',donor:payer,amountBaseUnits:'2000000',blockNumber:100,expireTime:1900};
function dependencies(logs=[correct,mint],{ts=1100,status=1,chainId=137}={}){
  return {config:{contractAddress:contract,chainId:137,minConfirmations:2},provider:{
    getNetwork:async()=>({chainId}),
    getTransactionReceipt:async()=>({status,blockNumber:101,logs}),
    getBlockNumber:async()=>102,
    getBlock:async()=>({timestamp:ts})
  }};
}
const args={completionTxHash:completion,wallet:payer,paymentTxHash:tx,donationId:'42',registrationProof};
(async()=>{
  assert.equal((await R.verifyRogSmartboxCompletion(args,dependencies())).receiptVerified,true);
  await assert.rejects(()=>R.verifyRogSmartboxCompletion(args,dependencies([mint])),/non verificati/);
  await assert.rejects(()=>R.verifyRogSmartboxCompletion(args,dependencies([correct,correct,mint])),/non verificati/);
  await assert.rejects(()=>R.verifyRogSmartboxCompletion(args,dependencies([correct,log('RGxTokenMinted',[123,other,42])])),/non verificati/);
  await assert.rejects(()=>R.verifyRogSmartboxCompletion(args,dependencies([log('DonationCompleted',[42,payer,2000000n,1n,reg]),mint])),/non coerente/);
  await assert.rejects(()=>R.verifyRogSmartboxCompletion(args,dependencies([correct,mint],{ts:1900})),/fuori dalla finestra/);
  await assert.rejects(()=>R.verifyRogSmartboxCompletion(args,dependencies([correct,mint],{status:0})),/fallita on-chain/);
  await assert.rejects(()=>R.verifyRogSmartboxCompletion(args,dependencies([correct,mint],{chainId:1})),/Rete ROG errata/);
  console.log('PASS Smartbox B proof and synthetic receipts; no network, no funds');
})().catch(e=>{console.error(e);process.exitCode=1;});
