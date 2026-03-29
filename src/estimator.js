// ── Weight Estimation ──
// Uses standard witness sizes per BIP-141 / Bitcoin Core defaults.
// p2wpkh input: 32+4+1+4 = 41 bytes non-witness + 1+72+1+33 = 107 witness bytes
//   weight = 41*4 + 107 = 271 (we round to 272 for varint)
// p2tr input: 32+4+1+4 = 41 non-witness + 1+64 = 65 witness
//   weight = 41*4 + 65 = 229 (round 230)
// p2sh_p2wpkh: 32+4+23+4 = 63 non-witness + 107 witness = 359
// p2pkh: 32+4+107+4 = 147 non-witness, no witness = 588 weight
// Outputs: 8 (value) + 1 (varint) + script_len
//   p2wpkh out (22 byte script): (8+1+22)*4 = 124
//   p2tr out (34 byte script):   (8+1+34)*4 = 172
//   p2sh out (23 byte script):   (8+1+23)*4 = 128
//   p2pkh out (25 byte script):  (8+1+25)*4 = 136
// Base overhead: version(4) + marker(1) + flag(1) + vin_count + vout_count + locktime(4)
//   non-witness: (4+vin_count_vi+vout_count_vi+4)*4 = ~40
//   witness:     marker+flag = 2
//   total base ≈ 42 weight units (for small counts)

function estimateWeight(inputs, outputs) {
  // Base: version(4B) + locktime(4B) + vin_count(varint) + vout_count(varint)
  // All non-witness, so *4. Plus 2 for segwit marker+flag if any witness input.
  let hasWitness = false;
  let weight = 0;

  // Non-witness base
  const vinVI = inputs.length < 0xfd ? 1 : 3;
  const voutVI = outputs.length < 0xfd ? 1 : 3;
  weight += (4 + vinVI + voutVI + 4) * 4; // version + counts + locktime

  for (const vin of inputs) {
    const t = vin.script_type || '';
    if (t === 'p2wpkh') {
      // non-witness: prevhash(32)+index(4)+scriptSig_len(1,empty)+sequence(4) = 41
      weight += 41 * 4;
      // witness: items_count(1) + sig(72) + pubkey(33) + 2 len bytes = 108
      weight += 108;
      hasWitness = true;
    } else if (t === 'p2tr') {
      weight += 41 * 4;
      // witness: items_count(1) + schnorr_sig(64) + 1 len byte = 66
      weight += 66;
      hasWitness = true;
    } else if (t === 'p2sh_p2wpkh' || t === 'p2sh-p2wpkh') {
      // non-witness: prevhash(32)+index(4)+scriptSig(23: push + 0x0014<20bytes>)+sequence(4) = 63
      weight += 63 * 4;
      // witness same as p2wpkh = 108  
      weight += 108;
      hasWitness = true;
    } else if (t === 'p2wsh' || t === 'p2sh-p2wsh' || t === 'p2sh_p2wsh') {
      // Approximate: similar to p2sh_p2wpkh but bigger witness
      weight += 41 * 4;
      weight += 200; // rough estimate
      hasWitness = true;
    } else {
      // Legacy p2pkh or unknown: scriptSig ≈ 107 bytes
      // non-witness: 32+4+1+107+4 = 148
      weight += 148 * 4;
      // no witness data
    }
  }

  for (const vout of outputs) {
    const t = vout.script_type || '';
    if (t === 'p2wpkh') {
      weight += (8 + 1 + 22) * 4; // 124
    } else if (t === 'p2tr') {
      weight += (8 + 1 + 34) * 4; // 172
    } else if (t === 'p2sh' || t === 'p2sh_p2wpkh' || t === 'p2sh-p2wpkh') {
      weight += (8 + 1 + 23) * 4; // 128
    } else if (t === 'p2wsh') {
      weight += (8 + 1 + 34) * 4; // 172
    } else {
      // p2pkh or unknown
      weight += (8 + 1 + 25) * 4; // 136
    }
  }

  if (hasWitness) {
    weight += 2; // segwit marker + flag
  }

  return weight;
}

function estimateVBytes(inputs, outputs) {
  return Math.ceil(estimateWeight(inputs, outputs) / 4);
}

module.exports = { estimateWeight, estimateVBytes };