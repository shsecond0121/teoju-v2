```javascript
// https://github.com/data-privacy-stack/presidio/blob/main/docs/anonymizer/index.md
const LABEL = { KR_RRN: "주민등록번호", KR_PHONE: "전화번호", EMAIL: "이메일", CARD: "카드번호", KR_BANK_ACCOUNT: "계좌번호", KR_ADDRESS: "주소", SECRET_PROVIDER: "비밀키", SECRET_GENERIC: "비밀값" };
const ORDER = ["SECRET_PROVIDER", "SECRET_GENERIC", "KR_RRN", "KR_ADDRESS", "CARD", "KR_BANK_ACCOUNT", "KR_PHONE", "EMAIL"];

export function maskText(x, detection, secret) {
  if (detection?.status !== "ran" || secret?.status !== "ran") return { status: "not_safe", reason: "MASK_NOT_SAFE" };
  const all = [...detection.findings, ...secret.findings].map(f => ({ start: f.span_x[0], end: f.span_x[1], type: f.type_id, confidence: f.match_confidence })).sort((a, b) => a.start - b.start || b.end - a.end);
  const spans = [];
  for (const f of all) {
    const last = spans.at(-1);
    if (last && f.start < last.end) {
      last.end = Math.max(last.end, f.end);
      const bankOverCard = f.type === "KR_BANK_ACCOUNT" && last.type === "CARD" && f.confidence !== "possible" && last.confidence === "possible";
      const cardUnderBank = f.type === "CARD" && last.type === "KR_BANK_ACCOUNT" && f.confidence === "possible" && last.confidence !== "possible";
      if (bankOverCard || !cardUnderBank && ORDER.indexOf(f.type) < ORDER.indexOf(last.type)) { last.type = f.type; last.confidence = f.confidence; }
    } else spans.push({ ...f });
  }
  const counters = {};
  let out = "", at = 0;
  const markers = [];
  for (const p of spans) {
    const prefix = p.type === "KR_ADDRESS" ? /^(?:[가-힣]{1,12}(?:특별자치시|특별자치도|특별시|광역시|시|도|구|군)\s+)+/.exec(x.slice(p.start, p.end)) : null;
    const start = prefix ? p.start + prefix[0].length : p.start;
    counters[p.type] = (counters[p.type] || 0) + 1;
    const marker = `[${LABEL[p.type]}${counters[p.type]}]`;
    out += x.slice(at, start) + marker;
    markers.push({ marker, type_id: p.type, span_x: [start, p.end], span_out: [out.length - marker.length, out.length] });
    at = p.end;
  }
  out += x.slice(at);
  return { status: "masked", text: out, markers };
}
```
