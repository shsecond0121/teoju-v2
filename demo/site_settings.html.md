```html
<!doctype html>
<html lang="ko">
<meta charset="utf-8">
<title>터주 시연판</title>
<style>body{min-width:280px;margin:0;padding:16px;background:#212121;color:#f4f4f4;color-scheme:dark;font:13px/1.5 sans-serif}label{display:block;margin:12px 0}button{cursor:pointer}button:disabled{cursor:not-allowed;opacity:.6}#headline{margin:12px 0 4px;font-size:18px;font-weight:700;white-space:nowrap}#headline[data-state="ready"]{color:#9bc5ff}#headline[data-state="pending"]{color:#f4d28a}#state{color:#c9c9c9;white-space:pre-wrap}#arm{display:block;width:100%;margin:16px 0;padding:10px 12px;border:1px solid #6b6b6b;border-radius:10px;background:#303030;color:#f4f4f4;text-align:left;font:inherit}#arm::after{content:"●";float:right;box-sizing:border-box;width:30px;height:16px;padding:0 3px;border-radius:12px;background:#777;color:#fff;text-align:left;line-height:16px}#arm[aria-checked="true"]::after{background:#75a9e7;text-align:right}details{border-top:1px solid #444;padding-top:10px}summary{cursor:pointer;color:#b8b8b8}details button,#retry{margin:10px 6px 0 0;padding:6px 9px;border:1px solid #666;border-radius:7px;background:#303030;color:#f4f4f4}#retry[hidden]{display:none}</style>
<strong>시연판 · 성능 평가 전</strong>
<label><input id="enabled" type="checkbox"> ChatGPT에서 보호 켜기</label>
<label><input id="voice" type="checkbox"> 음성으로 읽어 주기</label>
<div id="headline" role="status">◐ 준비 중</div>
<button id="arm" type="button" role="switch" aria-checked="false">이 탭 보내기</button>
<div id="state">준비 상태 확인 중</div>
<button id="retry" type="button" hidden>다시 준비하기</button>
<details>
  <summary>개발자용</summary>
  <button id="prepare" type="button">검사기 준비</button>
  <button id="check" type="button">단추 확인</button>
  <button id="export" type="button">결과 내려받기</button>
</details>
<script type="module" src="site_settings.js"></script>
</html>
```
