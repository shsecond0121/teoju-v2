// https://www.mois.go.kr/frt/bbs/type002/commonSelectBoardArticle.do?bbsId=BBSMSTR_000000000205&nttId=78282
// https://en.wikipedia.org/wiki/Luhn_algorithm
// https://github.com/data-privacy-stack/presidio/blob/main/docs/supported_entities.md
const FOLD = { "－": "-", "‐": "-", "‑": "-", "‒": "-", "–": "-", "—": "-", "．": ".", "＠": "@", "　": " " };

export function foldForPii(x) {
  let out = "";
  const map = [];
  for (let i = 0; i < x.length; i++) {
    const code = x.charCodeAt(i);
    let ch = x[i];
    if (code >= 0xFF10 && code <= 0xFF19) ch = String.fromCharCode(code - 0xFF10 + 48);
    else if (code >= 0xFF21 && code <= 0xFF3A) ch = String.fromCharCode(code - 0xFF21 + 65);
    else if (code >= 0xFF41 && code <= 0xFF5A) ch = String.fromCharCode(code - 0xFF41 + 97);
    else if (FOLD[ch]) ch = FOLD[ch];
    out += ch;
    map.push(i);
  }
  map.push(x.length);
  return { text: out, map };
}

const digitsOnly = s => s.replace(/\D/g, "");

function validDate(yymmdd, centuryDigit) {
  const yy = Number(yymmdd.slice(0, 2)), mm = Number(yymmdd.slice(2, 4)), dd = Number(yymmdd.slice(4, 6));
  const century = { 1: 1900, 2: 1900, 3: 2000, 4: 2000, 5: 1900, 6: 1900, 7: 2000, 8: 2000, 9: 1800, 0: 1800 }[centuryDigit];
  if (century === undefined || mm < 1 || mm > 12 || dd < 1) return false;
  const year = century + yy;
  const days = new Date(Date.UTC(year, mm, 0)).getUTCDate();
  return dd <= days;
}

function luhn(d) {
  let sum = 0;
  for (let i = 0; i < d.length; i++) {
    let n = Number(d[d.length - 1 - i]);
    if (i % 2 === 1) { n *= 2; if (n > 9) n -= 9; }
    sum += n;
  }
  return sum % 10 === 0;
}

const CONTEXT = {
  KR_RRN: /주민(등록)?번호|주민번|생년월일/,
  KR_PHONE: /전화|번호|연락|폰|핸드폰|휴대폰|카톡/,
  EMAIL: /메일|이메일|e-?mail/i,
  CARD: /카드|card/i,
  KR_BANK_ACCOUNT: /계좌|입금|송금|이체|예금주|은행/
};

const LEVELS = ["possible", "supported", "strong"];
const level = n => LEVELS[Math.min(n, 2)];

function near(text, start, end, re, width = 20) {
  return re.test(text.slice(Math.max(0, start - width), Math.min(text.length, end + width)));
}

const RULES = [
  { type: "KR_RRN", re: /(?<![0-9])(\d{6})[- ]?([0-9])(\d{6})(?![0-9])/g, check: m => ({ structure: validDate(m[1], m[2]) }) },
  { type: "KR_PHONE", re: /(?<![0-9])(01[016789]|070|02|0[3-6][1-5])[- .]?(\d{3,4})[- .]?(\d{4})(?![0-9])/g, check: () => ({}) },
  { type: "EMAIL", re: /(?<![A-Za-z0-9._%+-])[A-Za-z0-9._%+-]{1,64}@[A-Za-z0-9-]{1,63}(\.[A-Za-z0-9-]{1,63})+(?![A-Za-z0-9-])/g, check: () => ({}) },
  { type: "CARD", re: /(?<![0-9])(\d{4})[- ]?(\d{4})[- ]?(\d{4})[- ]?(\d{1,7})(?![0-9])/g, check: m => { const d = digitsOnly(m[0]); return d.length >= 13 && d.length <= 19 ? { checksum: luhn(d) } : null; } },
  { type: "KR_BANK_ACCOUNT", re: /(?<![0-9])\d{2,6}-\d{2,6}-\d{2,8}(?:-\d{1,4})?(?![0-9])|(?<![0-9])\d{10,14}(?![0-9])/g, anchored: true, check: () => ({}) }
];

export function detectPii(x) {
  const { text, map } = foldForPii(x);
  const findings = [];
  for (const rule of RULES) {
    rule.re.lastIndex = 0;
    for (let m; (m = rule.re.exec(text)); ) {
      const start = m.index, end = m.index + m[0].length;
      const hasContext = near(text, start, end, CONTEXT[rule.type]);
      if (rule.anchored && !hasContext) continue;
      const checks = rule.check(m);
      if (checks === null) continue;
      let evidence = 0;
      if (checks.structure === true || checks.checksum === true) evidence++;
      if (hasContext) evidence++;
      let confidence = level(evidence);
      if (checks.structure === false || checks.checksum === false) confidence = "possible";
      findings.push({ type_id: rule.type, span_x: [map[start], map[end]], match_confidence: confidence, evidence: { shape: true, structure: checks.structure ?? null, checksum: checks.checksum ?? null, context: hasContext } });
    }
  }
  findings.sort((a, b) => a.span_x[0] - b.span_x[0] || b.span_x[1] - a.span_x[1]);
  findings.forEach((f, i) => { f.finding_id = "f" + (i + 1); });
  const groups = [];
  for (const f of findings) {
    const g = groups.find(g => f.span_x[0] < g.end && f.span_x[1] > g.start);
    if (g) { g.ids.push(f.finding_id); g.end = Math.max(g.end, f.span_x[1]); } else groups.push({ start: f.span_x[0], end: f.span_x[1], ids: [f.finding_id] });
  }
  return { step: "detect_pii", status: "ran", findings, overlap_groups: groups.filter(g => g.ids.length > 1).map(g => g.ids) };
}
