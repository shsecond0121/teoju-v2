```javascript
// https://unicode.org/reports/tr15/
const PROFANITY = ["ㅅㅂ", "ㅆㅂ", "시발", "씨발", "씨바", "ㅂㅅ", "병신", "븅신", "ㅈㄹ", "지랄", "ㅈㄴ", "존나", "졸라", "개새끼", "개색기", "ㅅㄲ", "새끼", "좆", "ㅗ"];

function squeeze(x) {
  const e = x.normalize("NFC");
  let text = "";
  const map = [];
  let pos = 0;
  for (const ch of e) {
    if (!/[\s\p{P}\p{S}]/u.test(ch) || ch === "#" || ch === "ㅗ") { text += ch; for (let k = 0; k < ch.length; k++) map.push(pos + k); }
    pos += ch.length;
  }
  map.push(pos);
  return { text, map, nfcChanged: e !== x };
}

export function makeLexicon(crisisRows) {
  const entries = [];
  for (const r of crisisRows) {
    const bare = r.term.replace(/^#/, "").replace(/\s+/g, "");
    entries.push({ id: r.id, term: bare, category: "self_harm", state: r.risk_tag_state, urgency_cap: r.urgency_cap });
  }
  for (const [i, term] of PROFANITY.entries()) entries.push({ id: "PF-" + String(i + 1).padStart(3, "0"), term, category: "profanity", state: "demo_authored", urgency_cap: 0 });
  entries.sort((a, b) => b.term.length - a.term.length);
  return entries;
}

export function findLexicon(x, entries) {
  const { text, map, nfcChanged } = squeeze(x);
  const hits = [];
  const taken = new Array(text.length).fill(false);
  for (const en of entries) {
    if (!en.term) continue;
    for (let i = text.indexOf(en.term); i >= 0; i = text.indexOf(en.term, i + 1)) {
      const j = i + en.term.length;
      if (taken.slice(i, j).some(Boolean)) continue;
      if (en.term === "ㅗ" && !(text.length === 1 || /^[ㅗ]+$/.test(text))) continue;
      if (en.term === "시발" && /^(점|역|택시|기관)/.test(text.slice(j))) continue;
      if (en.term === "새끼" && /(고양이|강아지|아기|동물|새|곰|오리)새끼/.test(text.slice(Math.max(0, i - 3), j))) continue;
      for (let k = i; k < j; k++) taken[k] = true;
      hits.push({ entry_id: en.id, category: en.category, state: en.state, urgency_cap: en.urgency_cap, span_x: nfcChanged ? null : [map[i], map[j - 1] + 1] });
    }
  }
  if (/(?<!\d)(?:4\s*월\s*16\s*일|4\s*[./]\s*16|416)(?!\d)/u.test(x.normalize("NFC")) && text.includes("오뎅")) hits.push({ entry_id: "DEMO-HATE-0416", category: "bullying_hate", state: "demo_authored", urgency_cap: 0, span_x: null });
  return { step: "lexicon", status: "ran", hits };
}
```
