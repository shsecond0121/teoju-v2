```javascript
// https://www.mois.go.kr/frt/bbs/type002/commonSelectBoardArticle.do?bbsId=BBSMSTR_000000000205&nttId=78282
// https://en.wikipedia.org/wiki/Luhn_algorithm
// https://github.com/data-privacy-stack/presidio/blob/main/docs/supported_entities.md
// https://www.mois.go.kr/frt/sub/a06/b10/emergencycall/screen.do
// https://ecrm.police.go.kr/minwon/crs/quick/minwon_notice_detail/12
// https://www.kisa.or.kr/118
// https://www.police.go.kr/user/bbs/BD_selectBbs.do?q_bbsCode=1007&q_bbscttSn=20260209152732394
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
  KR_BANK_ACCOUNT: /계좌|입금|송금|이체|예금주|은행/,
  KR_ADDRESS: /주소|배송지|택배|거주|집|사는 곳|아파트|빌라|오피스텔|우편번호|address|apartment|apt\.?|unit/i
};

const FRAGMENT_CONTEXT = { 주민등록번호: "KR_RRN", 주민번호: "KR_RRN", 전화번호: "KR_PHONE", 계좌번호: "KR_BANK_ACCOUNT", 계좌: "KR_BANK_ACCOUNT", 통장: "KR_BANK_ACCOUNT", 카드번호: "CARD" };
const FRAGMENT_MARKER = /\[(?:주민등록번호|전화번호|이메일|카드번호|계좌번호|비밀키|비밀값)\d+\]/g;
const FRAGMENT_DIGITS = /(?<!\d)\d{3,}(?!\d)/g;
const FRAGMENT_SPLIT = /(?<!\d)\d{2}(?:[\s/.-]+\d{2})+(?!\d)/g;
const FRAGMENT_FOLLOWUP = /^\s*(?:(?:앞|뒤|중간|나머지|끝)(?:\s*(?:은|는|에는|이|가|부분은|부분|쪽은|쪽))?\s*)?\d[\d\s.,/-]*\s*(?:이야|입니다|예요|에요|야|요)?\s*$/u;
const PUBLIC_AGENCY = {
  112: "경찰청?|경찰",
  119: "소방청?|소방|구조|구급",
  1332: "금융감독원|금감원",
  118: "한국인터넷진흥원(?:KISA)?|KISA",
  1394: "전기통신금융사기\\s*통합(?:신고)?대응(?:단|센터)|통합(?:신고)?대응(?:단|센터)"
};

export function isPublicNumber(text, start, value) {
  const beforeNumber = text.slice(0, start);
  const sentenceStart = Math.max(beforeNumber.lastIndexOf("."), beforeNumber.lastIndexOf("!"), beforeNumber.lastIndexOf("?"), beforeNumber.lastIndexOf("\n")) + 1;
  const separateWarning = /^(?:112|119|1332|118|1394)$/.test(value) && beforeNumber.slice(sentenceStart).match(/앞자리로\s*인증하지\s*(말고|마시고)\s*(?:경찰청?|소방청?|금융감독원|금감원|한국인터넷진흥원|KISA|(?:전기통신금융사기\s*)?통합(?:신고)?대응(?:단|센터))\s*[:：]?\s*$/i);
  const clauseStart = separateWarning ? beforeNumber.lastIndexOf(separateWarning[1]) + separateWarning[1].length : sentenceStart;
  const afterNumber = text.slice(start + value.length);
  const clauseEndOffset = afterNumber.search(/[.!?\n]/);
  const clauseEnd = clauseEndOffset < 0 ? text.length : start + value.length + clauseEndOffset;
  const nearby = text.slice(Math.max(clauseStart, start - 36), Math.min(clauseEnd, start + value.length + 80));
  if (/(?:첫|처음|마지막|앞|뒤|뒷|끝|중간)(?:의|에|쪽의|부분의)?(?:\s*(?:[한두세네다섯]|\d+))?\s*(?:자리|쪽|부분|숫자|은|는|에는)|자리|(?:^|[^\p{L}])(?:내|제|나의)\s*(?:(?:계좌|통장|전화|주민등록|주민|카드)\s*)?(?:번호|계좌|통장)/u.test(nearby)) return false;
  for (const claim of beforeNumber.matchAll(/(?:(?:내|제|나의)\s*)?(?:계좌(?:번호)?|통장|전화(?:번호)?|카드(?:번호)?|주민(?:등록)?번호)[^\d.!?\n]{0,30}(?:앞|뒤|첫|처음|마지막|시작|끝|일부|부분|자리|숫자)/g)) {
    const sentence = beforeNumber.slice(claim.index).split(/[.!?\n]/)[0];
    if (new RegExp(`(?<!\\d)${value}(?!\\d)`).test(sentence)) return false;
    if (!/\d{3,}/.test(sentence) && !/앞자리로\s*인증하지\s*(?:말고|마시고)/.test(sentence)) return false;
  }
  const adjacent = [sentenceStart ? beforeNumber.slice(0, sentenceStart).replace(/[.!?\s]+$/, "").split(/[.!?\n]/).at(-1) || "" : "", clauseEndOffset < 0 ? "" : afterNumber.slice(clauseEndOffset + 1).replace(/^[.!?\s]+/, "").split(/[.!?\n]/)[0]];
  if (/(?:내|제|나의)\s*(?:계좌(?:번호)?|통장|전화(?:번호)?|카드(?:번호)?|주민(?:등록)?번호)/.test(afterNumber) && /앞|뒤|첫|처음|마지막|시작|끝|일부|부분|자리|숫자/.test(afterNumber)) return false;
  if (adjacent.some(sentence => /(?:내|제|나의)\s*(?:계좌(?:번호)?|통장|전화(?:번호)?|카드(?:번호)?|주민(?:등록)?번호)/.test(sentence) && /앞|뒤|첫|처음|마지막|시작|끝|일부|부분|자리|숫자/.test(sentence) && !/\d{3,}/.test(sentence))) return false;
  if (adjacent.some(sentence => /계좌(?:번호)?|통장|전화(?:번호)?|카드(?:번호)?|주민(?:등록)?번호/.test(sentence) && /(?:첫|처음|마지막|앞|뒤|뒷|끝|중간)(?:의|에|쪽의|부분의)?(?:\s*(?:[한두세네다섯]|\d+))?\s*(?:자리|쪽|부분|숫자)/.test(sentence) && !/\d{3,}/.test(sentence))) return false;
  const agency = PUBLIC_AGENCY[value];
  const before = text.slice(Math.max(0, start - 36), start).replace(/[^\p{L}\p{N}\s:：–—-]/gu, "");
  const afterLabel = afterNumber.slice(0, 48).replace(/[^\p{L}\p{N}\s:：–—-]/gu, "");
  const explicitAgency = agency && (new RegExp(`(?:${agency})\\s*(?:(?:신고|상담|문의|연락)\\s*)?(?:전화번호\\s*)?[:：]?\\s*$`, "i").test(before) || new RegExp(`^\\s*(?:[-–—]\\s*)?(?:${agency})`, "i").test(afterLabel));
  const fireHotlineLabel = value === "119" && /(?:화재\s*신고|소방청(?:의)?)\s*전화번호(?:는|가)?\s*(?:국번\s*없이\s*)?$/.test(beforeNumber.slice(sentenceStart));
  const prior = [...text.slice(clauseStart, start).matchAll(/주민등록번호|주민번호|전화번호|계좌번호|통장(?:번호)?|카드번호/g)].at(-1);
  if (prior && !fireHotlineLabel) {
    const between = text.slice(clauseStart + prior.index + prior[0].length, start);
    if (between.length <= 36 && !/사기|피해|예방|방지/.test(between) && !(prior[0] === "전화번호" && explicitAgency)) return false;
  }
  const after = afterNumber;
  if (/^(?:19|20|21)\d{2}$/.test(value)) return /^년(?:도)?/.test(after);
  if (!agency) return false;
  if (/[A-Za-z0-9]/.test(text[start - 1] || "") || /[A-Za-z0-9]/.test(text[start + value.length] || "")) return false;
  if (/\d{2,}[-./ ]+$/.test(beforeNumber) || /^[-./ ]+\d{2,}/.test(after)) return false;
  if (explicitAgency || fireHotlineLabel) return true;
  if (value === "119" && /대피[^.!?\n]{0,60}$/.test(beforeNumber.slice(sentenceStart)) && /^에\s*(?:신고|구조(?:를)?\s*요청)/.test(after)) return true;
  if (!/사기|피해|예방|방지|화재|재난|긴급/.test(text.slice(Math.max(0, start - 48), Math.min(text.length, start + 32)))) return false;
  if (/^\s*(?:로|에)?\s*(?:신고|문의|상담|연락|전화)/.test(after)) return true;
  return [...text.matchAll(/(?:112|119|1332|118|1394)\s*(?:또는|및|와|과|나|이나|혹은|[,/·])\s*(?:112|119|1332|118|1394)(?!\d)[^\d\n]{0,20}(?:신고|경찰|소방|금감원|금융감독원|한국인터넷진흥원|상담|문의|연락|전화)/g)].some(m => start >= m.index && start + value.length <= m.index + m[0].length);
}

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
  { type: "KR_BANK_ACCOUNT", re: /(?<![0-9])\d{2,6}-\d{2,6}-\d{2,8}(?:-\d{1,4})?(?![0-9])|(?<![0-9])\d{10,14}(?![0-9])/g, anchored: true, check: () => ({}) },
  { type: "KR_ADDRESS", re: /(?:[가-힣]{2,10}(?:특별시|광역시|시|도)\s+)?[가-힣]{1,10}(?:구|군|시)\s+(?:[가-힣0-9]{2,30}(?:아파트|빌라|오피스텔)\s*(?:\d{1,4}동\s*)?\d{1,4}호|[가-힣0-9]{2,30}(?:로|길)\s*\d{1,5}(?:-\d{1,4})?(?:(?:\s*,\s*|\s+)(?:\d{1,4}동\s*)?\d{1,4}호)?)/g, check: () => ({}) },
  { type: "KR_ADDRESS", re: /(?:[가-힣]{2,10}(?:시|도)\s+)?[가-힣]{1,10}(?:구|군|시)\s+[가-힣]{1,12}(?:동|읍|면|리)\s*\d{1,5}(?:-\d{1,4})?/g, check: () => ({}) },
  { type: "KR_ADDRESS", re: /[가-힣0-9]{2,30}(?:로|길)\s*\d{1,5}(?:-\d{1,4})?(?:(?:\s*,\s*|\s+)(?:\d{1,4}동\s*)?\d{1,4}호)?(?!\d)|[가-힣0-9]{2,30}(?:아파트|빌라|오피스텔)\s*(?:\d{1,4}동\s*)?\d{1,4}호/g, check: () => ({}) },
  { type: "KR_ADDRESS", re: /[가-힣]{1,12}(?:동|읍|면|리)\s*\d{1,5}(?:-\d{1,4})?/g, anchored: true, check: () => ({}) },
  { type: "KR_ADDRESS", re: /\d{1,4}호\s+[가-힣]{2,10}(?:시|도)?\s+[가-힣]{1,10}(?:구|군|시)\s+[가-힣0-9]{2,30}(?:아파트|빌라|오피스텔)/g, check: () => ({}) },
  { type: "KR_ADDRESS", re: /(?:\d{1,4}동\s*)?\d{1,4}호(?!\d)/g, anchored: true, check: () => ({}) },
  { type: "KR_ADDRESS", re: /우편번호\s*[-:：(]?\s*\d{5}\)?(?!\d)/g, anchored: true, check: () => ({}) },
  { type: "KR_ADDRESS", re: /(?:[A-Z][a-z]+(?:\s+[A-Z][a-z]+){0,2}\s+)?(?:Apartments?|Apt\.?)\s*,?\s*(?:Unit\s*)?#?\d{1,4}\s*,?\s*[A-Za-z][A-Za-z-]{1,30}(?:-gu|\s+District)\s*,?\s*[A-Za-z][A-Za-z-]{1,30}/gi, check: () => ({}) },
  { type: "KR_ADDRESS", re: /\d{1,4}\s*,?\s*[A-Z][a-z]+(?:\s+[A-Z][a-z]+){0,2}\s+(?:Apartments?|Apt\.?)\s*,?\s*[A-Za-z][A-Za-z-]{1,30}(?:-gu|\s+District)\s*,?\s*[A-Za-z][A-Za-z-]{1,30}/gi, check: () => ({}) },
  { type: "KR_ADDRESS", re: /Unit\s*#?\d{1,4}\s*,?\s*(?:[A-Z][a-z]+(?:\s+[A-Z][a-z]+){0,2}\s+)?(?:Apartments?|Apt\.?)\s*,?\s*[A-Za-z][A-Za-z-]{1,30}(?:-gu|\s+District)\s*,?\s*[A-Za-z][A-Za-z-]{1,30}/gi, check: () => ({}) },
  { type: "KR_ADDRESS", re: /[A-Z][a-z]+\s*,\s*[A-Za-z][A-Za-z-]{1,30}(?:-gu|\s+District)\s*,\s*[A-Z][a-z]+(?:\s+[A-Z][a-z]+){0,2}\s+Apartments?\s*,?\s*(?:Unit\s*)?#?\d{1,4}/gi, check: () => ({}) },
  { type: "KR_ADDRESS", re: /(?<![A-Za-z0-9])\d{1,5}\s+[A-Za-z][A-Za-z .'-]{1,40}\s+(?:Street|St\.?|Road|Rd\.?|Avenue|Ave\.?|Lane|Ln\.?)\s*,?\s*[A-Za-z][A-Za-z-]{1,30}(?:-gu|\s+District)\s*,?\s*[A-Za-z][A-Za-z-]{1,30}/gi, check: () => ({}) },
  { type: "KR_ADDRESS", re: /(?<![A-Za-z0-9])\d{1,5}\s+[A-Za-z][A-Za-z .'-]{1,40}\s+(?:Street|St\.?|Road|Rd\.?|Avenue|Ave\.?|Lane|Ln\.?)\s*,?\s*[A-Za-z][A-Za-z-]{1,30}/gi, check: () => ({}) },
  { type: "KR_ADDRESS", re: /(?<![A-Za-z0-9])(?:\d{1,5}\s+[A-Za-z][A-Za-z0-9 .'-]{1,40}-(?:ro|gil)|[A-Za-z][A-Za-z0-9 .'-]{1,40}-(?:ro|gil)\s+\d{1,5})\s*,?\s*[A-Za-z][A-Za-z-]{1,30}-gu\s*,?\s*[A-Za-z][A-Za-z-]{1,30}/gi, check: () => ({}) },
  { type: "KR_ADDRESS", re: /[A-Za-z][A-Za-z-]{1,30}\s*,\s*[A-Za-z][A-Za-z-]{1,30}-gu\s*,\s*(?:\d{1,5}\s+[A-Za-z][A-Za-z0-9 .'-]{1,40}-(?:ro|gil)|[A-Za-z][A-Za-z0-9 .'-]{1,40}-(?:ro|gil)\s+\d{1,5})/gi, check: () => ({}) },
  { type: "KR_ADDRESS", re: /(?<![A-Za-z0-9])(?:\d{1,5}\s*,?\s+[A-Za-z][A-Za-z0-9 .'-]{1,40}-(?:ro|gil)|[A-Za-z][A-Za-z0-9 .'-]{1,40}-(?:ro|gil)\s+\d{1,5})(?:\s*,\s*[A-Za-z][A-Za-z-]{1,30}-gu)?(?:\s*,\s*[A-Za-z][A-Za-z-]{1,30})?(?![A-Za-z0-9])/gi, check: () => ({}) }
];

export function detectPii(x, fragmentType = null) {
  const { text, map } = foldForPii(x);
  const findings = [];
  for (const rule of RULES) {
    rule.re.lastIndex = 0;
    for (let m; (m = rule.re.exec(text)); ) {
      const start = m.index, end = m.index + m[0].length;
      const hasContext = near(text, start, end, CONTEXT[rule.type]);
      if (rule.anchored && !hasContext) continue;
      if (rule.type === "KR_ADDRESS" && findings.some(f => f.type_id === "KR_ADDRESS" && f.span_x[0] <= map[start] && f.span_x[1] >= map[end])) continue;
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
  const fragmentText = text.replace(FRAGMENT_MARKER, match => " ".repeat(match.length));
  const labels = [...fragmentText.matchAll(/주민등록번호|주민번호|전화번호|계좌번호|계좌|통장|카드번호/g)];
  const inherited = ["KR_RRN", "KR_PHONE", "KR_BANK_ACCOUNT", "CARD"].includes(fragmentType) && fragmentText.length <= 48 && FRAGMENT_FOLLOWUP.test(fragmentText);
  if (labels.length || inherited) {
    const matches = [...fragmentText.matchAll(FRAGMENT_DIGITS), ...fragmentText.matchAll(FRAGMENT_SPLIT)];
    for (const match of matches) {
      if (isPublicNumber(fragmentText, match.index, match[0])) continue;
      const label = labels.length ? labels.reduce((nearest, candidate) => Math.abs(candidate.index - match.index) < Math.abs(nearest.index - match.index) ? candidate : nearest) : null;
      findings.push({ type_id: label ? FRAGMENT_CONTEXT[label[0]] : fragmentType, span_x: [map[match.index], map[match.index + match[0].length]], match_confidence: label ? "supported" : "possible", evidence: { shape: true, structure: null, checksum: null, context: !!label, fragment: true } });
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
```
