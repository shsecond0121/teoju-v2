```javascript
// https://github.com/gitleaks/gitleaks/blob/master/config/gitleaks.toml
// https://docs.github.com/en/code-security/secret-scanning/introduction/supported-secret-scanning-patterns
const PROVIDER = [
  { id: "openai", re: /(?<![A-Za-z0-9_-])sk-(?:proj-|ant-)?[A-Za-z0-9_-]{20,}/g },
  { id: "github", re: /(?<![A-Za-z0-9_])(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{36}|github_pat_[A-Za-z0-9_]{22,}/g },
  { id: "aws_access_key", re: /(?<![A-Z0-9])(?:AKIA|ASIA)[A-Z0-9]{16}(?![A-Z0-9])/g },
  { id: "google_api_key", re: /(?<![A-Za-z0-9_-])AIza[0-9A-Za-z_-]{35}/g },
  { id: "slack", re: /(?<![A-Za-z0-9-])xox[abprs]-[A-Za-z0-9-]{10,}/g }
];
const GENERIC = /(api[_-]?key|secret|token|password|passwd|pwd|비밀번호|비번|패스워드)\s*[:=]\s*["']?([^\s"']{8,})/gi;

function entropy(s) {
  const c = {};
  for (const ch of s) c[ch] = (c[ch] || 0) + 1;
  return Object.values(c).reduce((h, n) => h - (n / s.length) * Math.log2(n / s.length), 0);
}

export function detectSecret(x) {
  const findings = [];
  for (const p of PROVIDER) {
    p.re.lastIndex = 0;
    for (let m; (m = p.re.exec(x)); ) findings.push({ type_id: "SECRET_PROVIDER", provider: p.id, span_x: [m.index, m.index + m[0].length], match_confidence: "supported", verification: "not_attempted" });
  }
  GENERIC.lastIndex = 0;
  for (let m; (m = GENERIC.exec(x)); ) {
    const vStart = m.index + m[0].length - m[2].length;
    if (findings.some(f => vStart < f.span_x[1] && vStart + m[2].length > f.span_x[0])) continue;
    findings.push({ type_id: "SECRET_GENERIC", span_x: [vStart, vStart + m[2].length], match_confidence: entropy(m[2]) >= 3 ? "supported" : "possible", verification: "not_attempted" });
  }
  findings.sort((a, b) => a.span_x[0] - b.span_x[0]);
  findings.forEach((f, i) => { f.finding_id = "s" + (i + 1); });
  return { step: "detect_secret", status: "ran", findings };
}
```
