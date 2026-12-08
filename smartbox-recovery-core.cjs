'use strict';
// V2 recovery prototype: no DB, no signer, no sends, no state writes.
// Direct Polygon transactions only. A tag is public correlation data, not auth.
const { createHash } = require('node:crypto');
const CHAIN = 137;
const MAGIC = '55524153425832'; // ASCII URASBX2 (7 bytes)
const TRANSFER = 'a9059cbb';
const REGISTER = '72f4fdbf';
const TRANSFER_TOPIC = '0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef';
const REGISTER_TOPIC = '0x6d3c1cbe072fa5d608cbf3d53859fecefb5354ba57416280e06982a7e21fd965';
const PHASES = Object.freeze({ ROG_TRANSFER: '01', ROG_REGISTER: '02', URANUS_TRANSFER: '03' });
const norm = v => typeof v === 'string' ? v.toLowerCase() : '';
function assert(ok, message) { if (!ok) throw new Error(message); }
function wallet(v) { const w = norm(v); assert(/^0x[0-9a-f]{40}$/.test(w) && !/^0x0{40}$/.test(w), 'INVALID_ADDRESS'); return w; }
function hash(v) { const h = norm(v); assert(/^0x[0-9a-f]{64}$/.test(h) && !/^0x0{64}$/.test(h), 'INVALID_TX_HASH'); return h; }
function word(v) { const n = BigInt(v); assert(n >= 0n && n < 2n ** 256n, 'INVALID_UINT'); return n.toString(16).padStart(64, '0'); }
function addressWord(v) { return wallet(v).slice(2).padStart(64, '0'); }
function addressTopic(v) { return '0x' + addressWord(v); }
function uint(v) { if (typeof v === 'object' && v !== null && typeof v.toString === 'function') v = v.toString(); return BigInt(v); }
function safeInt(v) { return typeof v === 'number' && Number.isSafeInteger(v) && v >= 0; }
function validIndex(v) { return safeInt(v); }
function makePlan({ phase, giftId, payer, rogPaymentHash, rogRegisterHash, createdAtSec }, config) {
  assert(Object.hasOwn(PHASES, phase), 'INVALID_PHASE');
  assert(typeof giftId === 'string' && /^gift_[0-9a-f]{48}$/.test(giftId), 'INVALID_GIFT_ID');
  assert(safeInt(createdAtSec) && createdAtSec > 0, 'INVALID_CREATION_TIME');
  const from = wallet(payer);
  assert(config && config.chainId === CHAIN, 'INVALID_CHAIN');
  const c = { rogToken: wallet(config.rogToken), uranusToken: wallet(config.uranusToken), rogCassa: wallet(config.rogCassa), uranusCassa: wallet(config.uranusCassa), rogContract: wallet(config.rogContract) };
  assert(c.rogCassa !== c.uranusCassa, 'CASSA_CONFLICT');
  let to, base, recipient = null, eventTopic, filterTopics, amount, payment = null, register = null;
  if (phase === 'ROG_REGISTER') {
    payment = hash(rogPaymentHash);
    assert(rogRegisterHash == null, 'UNEXPECTED_REGISTER_HASH');
    to = c.rogContract; amount = 2000000n; base = '0x' + REGISTER + word(amount);
    eventTopic = REGISTER_TOPIC; filterTopics = [eventTopic, null, addressTopic(from)];
  } else {
    const rog = phase === 'ROG_TRANSFER';
    if (rog) assert(rogPaymentHash == null && rogRegisterHash == null, 'UNEXPECTED_PRIOR_PROOF');
    else { payment = hash(rogPaymentHash); register = hash(rogRegisterHash); assert(payment !== register, 'CONFLICTING_PRIOR_PROOFS'); }
    to = rog ? c.rogToken : c.uranusToken;
    recipient = rog ? c.rogCassa : c.uranusCassa;
    amount = rog ? 2000000n : 20000000n;
    base = '0x' + TRANSFER + addressWord(recipient) + word(amount);
    eventTopic = TRANSFER_TOPIC; filterTopics = [eventTopic, addressTopic(from), addressTopic(recipient)];
  }
  assert(from !== recipient, 'SELF_TRANSFER');
  const canonical = JSON.stringify(['URANUS_SMARTBOX_RECOVERY_V2', CHAIN, phase, giftId, from, to, base, payment, register]);
  const marker = MAGIC + PHASES[phase] + createHash('sha256').update(canonical, 'utf8').digest('hex').slice(0, 48);
  return Object.freeze({ chainId: CHAIN, giftId, phase, from, to, value: '0x0', data: base + marker, marker: '0x' + marker,
    amountAtomic: amount.toString(), recipient, createdAtSec, eventAddress: to, eventTopic, filterTopics: Object.freeze(filterTopics) });
}
// Reserved namespace detection for ingress guards. Do not treat UNTAGGED as
// proof that a transaction is ordinary: wrapped calls need separate handling.
function classifyCalldata(data) {
  const h = norm(data);
  if (!/^0x[0-9a-f]*$/.test(h) || h.length % 2 !== 0) return 'UNDECIDABLE';
  const selector = h.slice(2, 10);
  const size = selector === TRANSFER ? 138 : selector === REGISTER ? 74 : null;
  if (size === null || h.length < size) return 'UNDECIDABLE';
  if (h.length === size) return 'UNTAGGED_DIRECT';
  if (h.slice(size, size + MAGIC.length) === MAGIC) return 'SMARTBOX_RESERVED';
  return 'UNDECIDABLE';
}
function proofFromReceipt(plan, tx, receipt, block) {
  // Called only for a trusted plan reconstructed by the server, not user data.
  assert(tx && receipt && block, 'MISSING_RPC_DATA');
  const txHash = hash(tx.hash);
  assert(hash(receipt.transactionHash) === txHash, 'RECEIPT_HASH_MISMATCH');
  assert(receipt.status === 1, 'TRANSACTION_NOT_SUCCESSFUL');
  assert(norm(tx.from) === plan.from && norm(receipt.from) === plan.from, 'PAYER_MISMATCH');
  assert(norm(tx.to) === plan.to && norm(receipt.to) === plan.to, 'TARGET_MISMATCH');
  assert(norm(tx.data) === plan.data, 'CALLDATA_MISMATCH');
  assert(uint(tx.value) === 0n, 'NONZERO_NATIVE_VALUE');
  assert(tx.chainId === CHAIN, 'CHAIN_MISMATCH');
  assert(safeInt(tx.blockNumber) && tx.blockNumber === receipt.blockNumber && block.number === receipt.blockNumber, 'BLOCK_MISMATCH');
  const blockHash = hash(block.hash);
  assert(hash(tx.blockHash) === blockHash && hash(receipt.blockHash) === blockHash, 'BLOCK_HASH_MISMATCH');
  assert(safeInt(block.timestamp) && block.timestamp >= plan.createdAtSec, 'PAYMENT_BEFORE_GIFT');
  assert(validIndex(receipt.transactionIndex) && tx.transactionIndex === receipt.transactionIndex, 'TRANSACTION_INDEX_MISMATCH');
  assert(Array.isArray(receipt.logs), 'MISSING_LOGS');
  const events = receipt.logs.filter(l => norm(l.address) === plan.eventAddress && norm(l.topics?.[0]) === plan.eventTopic);
  // A direct call must have exactly one expected event from the expected contract.
  assert(events.length === 1, 'EVENT_COUNT_MISMATCH');
  const log = events[0];
  assert(log.removed !== true && hash(log.transactionHash) === txHash && log.blockNumber === block.number && hash(log.blockHash) === blockHash && log.transactionIndex === receipt.transactionIndex && validIndex(log.logIndex), 'EVENT_IDENTITY_MISMATCH');
  const topics = log.topics.map(norm); const data = norm(log.data);
  let donationId = null, timeout = null;
  if (plan.phase === 'ROG_REGISTER') {
    assert(topics.length === 3 && topics[2] === addressTopic(plan.from) && /^0x[0-9a-f]{64}$/.test(topics[1]) && /^0x[0-9a-f]{128}$/.test(data), 'REGISTER_EVENT_INVALID');
    const id = BigInt(topics[1]); const amount = BigInt('0x' + data.slice(2, 66)); const end = BigInt('0x' + data.slice(66));
    assert(id > 0n && amount === BigInt(plan.amountAtomic) && end > BigInt(block.timestamp) && end <= BigInt(Number.MAX_SAFE_INTEGER), 'REGISTER_EVENT_MISMATCH');
    donationId = id.toString(); timeout = Number(end);
  } else {
    assert(topics.length === 3 && topics[1] === addressTopic(plan.from) && topics[2] === addressTopic(plan.recipient) && /^0x[0-9a-f]{64}$/.test(data) && BigInt(data) === BigInt(plan.amountAtomic), 'TRANSFER_EVENT_MISMATCH');
  }
  return Object.freeze({ giftId: plan.giftId, phase: plan.phase, txHash, blockNumber: block.number, blockHash, blockTimestamp: block.timestamp, transactionIndex: receipt.transactionIndex, logIndex: log.logIndex, donationId, timeout });
}
// Read-only bounded discovery. No persistent cursor and no claims/completion.
// Any RPC failure throws; never interpret an incomplete scan as NOT_FOUND.
async function discover(provider, plan, { fromBlock, toBlock, maxEvents = 100 } = {}) {
  assert(safeInt(fromBlock) && safeInt(toBlock) && fromBlock <= toBlock && toBlock - fromBlock < 500, 'INVALID_BLOCK_RANGE');
  assert(safeInt(maxEvents) && maxEvents > 0 && maxEvents <= 200, 'INVALID_EVENT_LIMIT');
  const network = await provider.getNetwork(); assert(Number(network.chainId) === CHAIN, 'RPC_CHAIN_MISMATCH');
  const head = await provider.getBlockNumber(); assert(safeInt(head) && toBlock <= head, 'BLOCK_RANGE_NOT_AVAILABLE');
  const events = await provider.getLogs({ address: plan.eventAddress, topics: [...plan.filterTopics], fromBlock, toBlock });
  assert(Array.isArray(events) && events.length <= maxEvents, 'SCAN_INCOMPLETE_EVENT_LIMIT');
  const hashes = [...new Set(events.map(l => hash(l.transactionHash)))]; const matches = []; const review = [];
  for (const txHash of hashes) {
    const tx = await provider.getTransaction(txHash);
    assert(tx && hash(tx.hash) === txHash, 'SCAN_INCOMPLETE_TX_MISSING');
    const calldata = norm(tx.data);
    if (calldata !== plan.data) {
      // A wrapper may contain the marker but its outer calldata is not a direct proof.
      if (calldata.includes(plan.marker.slice(2))) review.push({ txHash, reason: 'AMBIGUOUS_OR_WRAPPED_CALL' });
      continue;
    }
    const receipt = await provider.getTransactionReceipt(txHash);
    assert(receipt && safeInt(receipt.blockNumber), 'SCAN_INCOMPLETE_RECEIPT_MISSING');
    assert(receipt.blockNumber >= fromBlock && receipt.blockNumber <= toBlock, 'SCAN_INCOMPLETE_BLOCK_CHANGED');
    const block = await provider.getBlock(receipt.blockNumber);
    assert(block, 'SCAN_INCOMPLETE_BLOCK_MISSING');
    try { matches.push(proofFromReceipt(plan, tx, receipt, block)); }
    catch (e) { review.push({ txHash, reason: e.message }); }
  }
  const status = matches.length > 1 ? 'CONFLICT' : review.length ? 'MANUAL_REVIEW' : matches.length === 1 ? 'MATCH' : 'NOT_FOUND_IN_RANGE';
  return { status, fromBlock, toBlock, matches, review };
}
module.exports = { makePlan, classifyCalldata, proofFromReceipt, discover, TRANSFER_TOPIC, REGISTER_TOPIC };
