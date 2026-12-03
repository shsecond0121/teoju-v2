```javascript
// https://github.com/OHF-Voice/piper1-gpl/blob/main/src/piper/phonemize_espeak.py
// https://github.com/OHF-Voice/piper1-gpl/blob/main/src/piper/phoneme_ids.py
// https://github.com/OHF-Voice/piper1-gpl/blob/main/src/piper/voice.py
// https://github.com/diffusionstudio/piper-wasm
// https://onnxruntime.ai/docs/tutorials/web/
const ENDS = new Set([".", "!", "?"]);
const VOWELS = new Set(["ɐ", "a", "e", "ɛ", "o", "u", "ɯ", "ʌ", "i", "ɔ", "ɒ", "ə", "ɑ", "ɜ", "ɪ", "ʊ", "æ"]);
const ENGLISH = /[ɪəɑɒɜʊæɹθðː]/;

export function splitSentences(phonemes) {
  const sentences = [];
  let current = [];
  for (const p of phonemes) {
    current.push(p);
    if (ENDS.has(p)) { sentences.push(current); current = []; }
  }
  if (current.length) sentences.push(current);
  return sentences;
}

export function addPalatal(phonemes) {
  const out = [];
  for (let i = 0; i < phonemes.length; i++) {
    const p = phonemes[i];
    out.push(p);
    if (p !== "i" && p !== "ɪ" && p !== "ː") continue;
    if (p === "ː" && phonemes[i - 1] !== "i") continue;
    if (p === "ɪ" && ["e", "a", "ɔ"].includes(phonemes[i - 1])) continue;
    if (p !== "ː" && phonemes[i + 1] === "ː") continue;
    let j = i + 1;
    if (phonemes[j] === " ") {
      let a = i;
      while (a > 0 && phonemes[a - 1] !== " ") a--;
      let b = j + 1;
      while (b < phonemes.length && phonemes[b] !== " " && !".,!?:;".includes(phonemes[b])) b++;
      if (ENGLISH.test(phonemes.slice(a, i + 1).join("") + phonemes.slice(j + 1, b).join(""))) continue;
      j++;
    }
    if (phonemes[j] === "ˈ" || phonemes[j] === "ˌ") j++;
    if (VOWELS.has(phonemes[j])) out.push("ʲ");
  }
  return out;
}

export function mergeClusters(phonemes, clusters) {
  if (!clusters?.length) return phonemes;
  const maxLen = Math.max(...clusters.map(c => c.length));
  const out = [];
  for (let i = 0; i < phonemes.length;) {
    let match = null;
    for (let n = Math.min(maxLen, phonemes.length - i); n > 1; n--) {
      const candidate = phonemes.slice(i, i + n);
      if (clusters.some(c => c.length === n && c.every((x, k) => x === candidate[k]))) { match = candidate; break; }
    }
    if (match) { out.push(match.join("")); i += match.length; }
    else { out.push(phonemes[i]); i++; }
  }
  return out;
}

export function toIds(phonemes, idMap) {
  const ids = [...idMap["^"], ...idMap["_"]];
  for (const p of phonemes) {
    if (!idMap[p]) continue;
    ids.push(...idMap[p], ...idMap["_"]);
  }
  ids.push(...idMap["$"]);
  return ids;
}

export function sentenceIds(phonemes, config) {
  return splitSentences(phonemes).map(s => toIds(mergeClusters(addPalatal(s), config.vowel_clusters), config.phoneme_id_map));
}

export async function phonemize(createPhonemize, text, locateFile) {
  let result = null;
  const module = await createPhonemize({ print: line => { result = JSON.parse(line); }, printErr: () => {}, locateFile });
  module.callMain(["-l", "ko", "--input", JSON.stringify([{ text: text.trim() }]), "--espeak_data", "/espeak-ng-data"]);
  if (!Array.isArray(result?.phonemes)) throw new Error("phonemize_failed");
  return result.phonemes;
}

export async function synthesize(ort, session, config, ids) {
  const { noise_scale, length_scale, noise_w } = config.inference;
  const feeds = {
    input: new ort.Tensor("int64", BigInt64Array.from(ids, BigInt), [1, ids.length]),
    input_lengths: new ort.Tensor("int64", BigInt64Array.from([BigInt(ids.length)]), [1]),
    scales: new ort.Tensor("float32", Float32Array.from([noise_scale, length_scale, noise_w]), [3])
  };
  const output = await session.run(feeds);
  return output[session.outputNames[0]].data;
}
```
