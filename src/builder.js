const bitcoin = require('bitcoinjs-lib');
const { estimateVBytes } = require('./estimator');

// ── Core Builder ──
function buildPSBT(data) {
  // Validate
  if (!data || !data.payments || !Array.isArray(data.payments)) {
    throw { code: "INVALID_FIXTURE", message: "Missing or invalid payments array" };
  }
  if (!data.utxos || !Array.isArray(data.utxos) || data.utxos.length === 0) {
    throw { code: "INVALID_FIXTURE", message: "Missing or empty utxos array" };
  }
  if (typeof data.fee_rate_sat_vb !== 'number' || data.fee_rate_sat_vb < 0) {
    throw { code: "INVALID_FIXTURE", message: "Missing or invalid fee_rate_sat_vb" };
  }

  const targetPaymentSats = data.payments.reduce((sum, p) => sum + p.value_sats, 0);
  if (targetPaymentSats <= 0) {
    throw { code: "INVALID_FIXTURE", message: "Total payment must be positive" };
  }

  // Sort UTXOs descending by value (greedy)
  const sortedUtxos = [...data.utxos].sort((a, b) => b.value_sats - a.value_sats);
  const maxInputs = (data.policy && data.policy.max_inputs) ? data.policy.max_inputs : Infinity;
  const feeRate = data.fee_rate_sat_vb;
  const DUST = 546;

  // Payment outputs skeleton (for size estimation)
  const paymentOutputSkeletons = data.payments.map(p => ({ script_type: p.script_type }));
  const changeOutputSkeleton = data.change ? { script_type: data.change.script_type } : null;

  // ── Coin Selection Loop ──
  // Strategy: keep adding UTXOs until we can cover payments + fee (with or without change)
  let selectedInputs = [];
  let inputsSum = 0;

  let bestResult = null; // { hasChange, vbytes, fee, changeValue }

  for (let i = 0; i < sortedUtxos.length && selectedInputs.length < maxInputs; i++) {
    selectedInputs.push(sortedUtxos[i]);
    inputsSum += sortedUtxos[i].value_sats;

    // Try WITH change output first (preferred — less fee waste)
    if (changeOutputSkeleton) {
      const outsWithChange = [...paymentOutputSkeletons, changeOutputSkeleton];
      const vbWithChange = estimateVBytes(selectedInputs, outsWithChange);
      const feeWithChange = Math.ceil(vbWithChange * feeRate);
      const changeVal = inputsSum - targetPaymentSats - feeWithChange;

      if (changeVal >= DUST) {
        bestResult = { hasChange: true, vbytes: vbWithChange, fee: feeWithChange, changeValue: changeVal };
        break; // Best possible result
      }
    }

    // Try WITHOUT change (send-all)
    const vbNoChange = estimateVBytes(selectedInputs, paymentOutputSkeletons);
    const feeNoChange = Math.ceil(vbNoChange * feeRate);
    const leftover = inputsSum - targetPaymentSats;

    if (leftover >= feeNoChange) {
      // Valid send-all. Save as fallback, but try one more UTXO to see if change works.
      bestResult = { hasChange: false, vbytes: vbNoChange, fee: leftover, changeValue: 0 };
      // Peek: if no more UTXOs or at maxInputs, break now
      if (i + 1 >= sortedUtxos.length || selectedInputs.length >= maxInputs) break;
      // Try adding one more to see if we can get change instead
      continue;
    }
    // Not enough yet, keep adding
  }

  if (!bestResult) {
    throw { code: "INSUFFICIENT_FUNDS", message: "Not enough funds to cover payments and fees" };
  }

  // ── Build Outputs ──
  let finalOutputs = data.payments.map((p, i) => ({
    n: i,
    value_sats: p.value_sats,
    script_pubkey_hex: p.script_pubkey_hex,
    script_type: p.script_type,
    address: p.address,
    is_change: false
  }));

  let warnings = [];

  if (bestResult.hasChange) {
    finalOutputs.push({
      n: finalOutputs.length,
      value_sats: bestResult.changeValue,
      script_pubkey_hex: data.change.script_pubkey_hex,
      script_type: data.change.script_type,
      address: data.change.address,
      is_change: true
    });
  } else {
    warnings.push({ code: "SEND_ALL" });
  }

  const fee = bestResult.fee;
  const vbytes = bestResult.vbytes;

  // Dust check on change
  if (bestResult.hasChange && bestResult.changeValue < DUST) {
    warnings.push({ code: "DUST_CHANGE" });
  }

  // HIGH_FEE warning
  if (fee > 1000000 || (fee / vbytes) > 200) {
    warnings.push({ code: "HIGH_FEE" });
  }

  // ── Locktime & RBF ──
  let nLockTime = 0;
  let nSequence = 0xFFFFFFFF;
  let rbfSignaling = false;

  const hasLocktime = data.locktime !== undefined && data.locktime !== null;
  const isRbf = !!data.rbf;

  if (isRbf) {
    nSequence = 0xFFFFFFFD;
    rbfSignaling = true;
    warnings.push({ code: "RBF_SIGNALING" });

    if (hasLocktime) {
      nLockTime = data.locktime;
    } else if (data.current_height !== undefined && data.current_height !== null) {
      nLockTime = data.current_height; // anti-fee-sniping
    }
  } else if (hasLocktime) {
    nSequence = 0xFFFFFFFE;
    nLockTime = data.locktime;
  }

  let locktimeType = "none";
  if (nLockTime > 0 && nLockTime < 500000000) locktimeType = "block_height";
  else if (nLockTime >= 500000000) locktimeType = "unix_timestamp";

  // ── Construct PSBT ──
  const network = (data.network === 'testnet') ? bitcoin.networks.testnet : bitcoin.networks.bitcoin;
  const psbt = new bitcoin.Psbt({ network });
  psbt.setVersion(2);
  psbt.setLocktime(nLockTime);

  for (const utxo of selectedInputs) {
    psbt.addInput({
      hash: utxo.txid,
      index: utxo.vout,
      sequence: nSequence,
      witnessUtxo: {
        script: Buffer.from(utxo.script_pubkey_hex, 'hex'),
        value: BigInt(utxo.value_sats)
      }
    });
  }

  for (const out of finalOutputs) {
    psbt.addOutput({
      script: Buffer.from(out.script_pubkey_hex, 'hex'),
      value: BigInt(out.value_sats)
    });
  }

  return {
    ok: true,
    network: data.network || "mainnet",
    strategy: "greedy",
    selected_inputs: selectedInputs,
    outputs: finalOutputs,
    change_index: bestResult.hasChange ? finalOutputs.length - 1 : null,
    fee_sats: fee,
    fee_rate_sat_vb: Number((fee / vbytes).toFixed(2)),
    vbytes: vbytes,
    rbf_signaling: rbfSignaling,
    locktime: nLockTime,
    locktime_type: locktimeType,
    psbt_base64: psbt.toBase64(),
    warnings: warnings
  };
}

module.exports = { buildPSBT };