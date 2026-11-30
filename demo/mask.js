// https://github.com/data-privacy-stack/presidio/blob/main/docs/anonymizer/index.md
const LABEL = { KR_RRN: "주민등록번호", KR_PHONE: "전화번호", EMAIL: "이메일", CARD: "카드번호", KR_BANK_ACCOUNT: "계좌번호", SECRET_PROVIDER: "비밀키", SECRET_GENERIC: "비밀값" };
const ORDER = ["SECRET_PROVIDER", "SECRET_GENERIC", "KR_RRN", "CARD", "KR_BANK_ACCOUNT", "KR_PHONE", "EMAIL"];

export function maskText(x, detection, secret) {
  if (detection?.status !== "ran" || secret?.status !== "ran") return { status: "not_safe", reason: "MASK_NOT_SAFE" };
  const all = [...detection.findings, ...secret.findings].map(f => ({ start: f.span_x[0], end: f.span_x[1], type: f.type_id })).sort((a, b) => a.start - b.start || b.end - a.end);
  const spans = [];
  for (const f of all) {
    const last = spans.at(-1);
    if (last && f.start < last.end) {
      last.end = Math.max(last.end, f.end);
      if (ORDER.indexOf(f.type) < ORDER.indexOf(last.type)) last.type = f.type;
    } else spans.push({ ...f });
  }
  const counters = {};
  let out = "", at = 0;
  const markers = [];
  for (const p of spans) {
    counters[p.type] = (counters[p.type] || 0) + 1;
    const marker = `[${LABEL[p.type]}${counters[p.type]}]`;
    out += x.slice(at, p.start) + marker;
    markers.push({ marker, type_id: p.type, span_x: [p.start, p.end], span_out: [out.length - marker.length, out.length] });
    at = p.end;
  }
  out += x.slice(at);
  return { status: "masked", text: out, markers };
}
