const copies = {
  "ja": {
    "title": "鈴木舞後援会 入会お申込み",
    "test": "確認版の送信テストです。テスト用の情報をご入力ください。入会手続きや請求は発生しません。",
    "name": "氏名",
    "required": "(必須)",
    "phonetic": "フリガナ",
    "email": "Eメール（入会完了のご連絡先）",
    "birthday": "誕生日",
    "optional": "(任意)",
    "month": "月",
    "day": "日",
    "postal": "郵便番号",
    "address": "住所",
    "notes": "事務局への連絡事項",
    "payment": "お支払い方法",
    "card": "クレジットカード（年額10,000円・解約するまで毎年自動更新）",
    "bank": "銀行振込",
    "terms": "会員規約",
    "privacy": "個人情報の取り扱い",
    "consent": "会員規約と個人情報の取り扱いを確認し、同意します。",
    "submit": "テスト送信する",
    "back": "後援会のご案内"
  },
  "zh-Hant": {
    "title": "鈴木舞後援會入會申請",
    "test": "這是測試表格。請使用測試資料。提交後不會正式入會或收費。",
    "name": "姓名",
    "required": "(必填)",
    "phonetic": "姓名讀音（可填拼音或慣用的羅馬字拼寫）",
    "email": "電子郵件",
    "birthday": "生日",
    "optional": "(選填)",
    "month": "月",
    "day": "日",
    "postal": "郵遞區號",
    "address": "地址",
    "notes": "給事務局的留言",
    "payment": "付款方式",
    "card": "信用卡（年費10,000日圓，每年自動續期，直至取消）",
    "bank": "銀行轉帳",
    "terms": "會員規約",
    "privacy": "個人資料處理方式",
    "consent": "我已閱讀並同意會員規約及個人資料處理方式。",
    "submit": "提交測試申請",
    "back": "後援會介紹"
  },
  "zh-Hans": {
    "title": "铃木舞后援会入会申请",
    "test": "这是测试表格。请使用测试资料。提交后不会正式入会或收费。",
    "name": "姓名",
    "required": "(必填)",
    "phonetic": "姓名读音（可填拼音或惯用的罗马字拼写）",
    "email": "电子邮箱",
    "birthday": "生日",
    "optional": "(选填)",
    "month": "月",
    "day": "日",
    "postal": "邮政编码",
    "address": "地址",
    "notes": "给事务局的留言",
    "payment": "付款方式",
    "card": "信用卡（年费10,000日元，每年自动续期，直至取消）",
    "bank": "银行转账",
    "terms": "会员规约",
    "privacy": "个人资料处理方式",
    "consent": "我已阅读并同意会员规约及个人资料处理方式。",
    "submit": "提交测试申请",
    "back": "后援会介绍"
  },
  "en": {
    "title": "Join the Mai Suzuki Fan Club",
    "test": "This is a test form. Please use test details. Submitting it does not create a membership or a charge.",
    "name": "Full name",
    "required": "(required)",
    "phonetic": "Name pronunciation",
    "email": "Email for your membership confirmation",
    "birthday": "Birthday",
    "optional": "(optional)",
    "month": "Month",
    "day": "Day",
    "postal": "Postal code",
    "address": "Address",
    "notes": "Message to the fan club office",
    "payment": "Payment method",
    "card": "Credit card (¥10,000 per year, renews annually until cancelled)",
    "bank": "Bank transfer",
    "terms": "Membership terms",
    "privacy": "Privacy policy",
    "consent": "I have read and agree to the membership terms and privacy policy.",
    "submit": "Send test application",
    "back": "About the fan club"
  },
  "de": {
    "title": "Mitglied im Mai Suzuki Fanclub werden",
    "test": "Dies ist ein Testformular. Bitte verwenden Sie Testdaten. Es entsteht keine Mitgliedschaft und keine Zahlungspflicht.",
    "name": "Vor- und Nachname",
    "required": "(Pflichtfeld)",
    "phonetic": "Aussprache Ihres Namens",
    "email": "E-Mail-Adresse für die Aufnahmebestätigung",
    "birthday": "Geburtstag",
    "optional": "(freiwillig)",
    "month": "Monat",
    "day": "Tag",
    "postal": "Postleitzahl",
    "address": "Anschrift",
    "notes": "Nachricht an das Fanclubbüro",
    "payment": "Zahlungsart",
    "card": "Kreditkarte (10.000 Yen pro Jahr, jährliche Verlängerung bis zur Kündigung)",
    "bank": "Banküberweisung",
    "terms": "Mitgliedschaftsbedingungen",
    "privacy": "Datenschutzerklärung",
    "consent": "Ich habe die Mitgliedschaftsbedingungen und die Datenschutzerklärung gelesen und stimme ihnen zu.",
    "submit": "Testantrag senden",
    "back": "Über den Fanclub"
  }
};
const languageNames = {ja:"日本語", en:"English", de:"Deutsch", "zh-Hant":"繁體中文", "zh-Hans":"简体中文"};
const navigation = Object.entries(languageNames).map(([lang,name]) => `<a href="/fan-club/join?lang=${lang}" lang="${lang}">${name}</a>`).join(" ");
const options = n => Array.from({length:n}, (_,i) => `<option value="${i+1}">${i+1}</option>`).join("");

export function membershipPage(request, env) {
  const url = new URL(request.url);
  const requested = url.searchParams.get("lang");
  const fallback = url.pathname.replace(/\/$/, "").endsWith("/china") ? "zh-Hans" : "ja";
  const language = Object.hasOwn(copies, requested) ? requested : fallback;
  const headers = {
    "Content-Type": "text/html; charset=utf-8",
    "Content-Language": language,
    "Cache-Control": "private, no-store",
    // The native form must retain its same-origin Origin header on POST.
    "Referrer-Policy": "same-origin",
    "X-Content-Type-Options": "nosniff",
    "X-Robots-Tag": "noindex, nofollow, noarchive",
  };
  if (request.method === "HEAD") return new Response(null, { headers });
  if (request.method !== "GET") {
    return new Response(null, { status: 405, headers: { ...headers, Allow: "GET, HEAD" } });
  }
  const copy = copies[language];
  const html = `<!doctype html>
<html lang="${language}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${copy.title}</title>
<style>html{background:#f6f2ea;color:#192423;font:16px/1.65 system-ui,sans-serif}body{max-width:36rem;margin:auto;padding:1.5rem}h1{font:normal 1.8rem/1.45 Georgia,serif}nav,small{font-size:.9rem}a{color:#30514c}label,fieldset{display:block;margin:1.2rem 0}fieldset{border:1px solid #a6afa9}fieldset label{margin:.5rem 0}input:not([type=checkbox],[type=radio]),textarea,select{box-sizing:border-box;width:100%;padding:.6rem;border:1px solid #838b87;border-radius:4px;background:white;font:inherit}select{width:auto}textarea{min-height:6rem}button{border:0;border-radius:4px;background:#233d39;color:#fff;font:inherit;padding:.7rem 1.4rem}nav a{margin-right:.7rem}.error{color:#8c2222}.trap{display:none}</style>
</head>
<body>
<main>
<h1>${copy.title}</h1>
<nav>${navigation}</nav>
<p>${copy.test}</p>
<form method="post" action="/fan-club/join?lang=${language}">
<input type="hidden" name="receipt" value="${crypto.randomUUID()}">
<div class="trap" aria-hidden="true">
<input name="website" tabindex="-1" autocomplete="off">
</div>
<label>${copy.name} <small>${copy.required}</small>
<input type="text" name="name" maxlength="120" value="" required="">
</label>
<label>${copy.phonetic} <small>${language === "ja" ? copy.required : copy.optional}</small>
<input type="text" name="phonetic" maxlength="120"${language === "ja" ? " required" : ""}>
</label>
<label>${copy.email} <small>${copy.required}</small>
<input type="email" name="email" maxlength="254" required="">
</label>
<fieldset>
<legend>${copy.birthday} <small>${copy.optional}</small>
</legend>
<select aria-label="${copy.month}" name="month">
<option value="">—</option>${options(12)}</select> ${copy.month} <select aria-label="${copy.day}" name="day">
<option value="">—</option>${options(31)}</select> ${copy.day}</fieldset>
<label>${copy.postal} <small>${copy.optional}</small>
<input type="text" name="postal" maxlength="24" value="">
</label>
<label>${copy.address} <small>${copy.optional}</small>
<input type="text" name="address" maxlength="300" value="">
</label>
<label>${copy.notes} <small>${copy.optional}</small>
<textarea name="notes" maxlength="1500">
</textarea>
</label>
<fieldset>
<legend>${copy.payment} <small>${copy.required}</small>
</legend>
<label>
<input type="radio" name="payment" value="card" required=""> ${copy.card}</label>
<label>
<input type="radio" name="payment" value="bank" required=""> ${copy.bank}</label>
</fieldset>
<a href="/fan-club#regulations" target="_blank" rel="noopener">${copy.terms}</a> · <a href="/privacy" target="_blank" rel="noopener">${copy.privacy}</a>
<label>
<input type="checkbox" name="consent" value="yes" required=""> ${copy.consent}</label>
<button type="submit">${copy.submit}</button>
</form>
<p>
<a href="/fan-club">${copy.back}</a>
</p>
</main>
</body>
</html>`;
  return new Response(html, { headers });
}
