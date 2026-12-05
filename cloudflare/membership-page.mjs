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
    "privacy": "个人资料处理方式（繁体中文）",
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
// Keep the payment destinations in sync with the official fan-club page.
const paymentUrls = {
  card: "https://buy.stripe.com/3cI5kDbIp25u7dI6uLg3600",
  bank: "/fan-club#bank-transfer",
};
const officialCopy = {
  ja: {
    intro: "年会費は10,000円です。送信後にお支払い方法をご案内します。",
    submit: "入会を申し込む",
    accepted: "入会のお申込みを受け付けました",
    confirmation: "お申込みとご入金を事務局で確認後、入会完了メールをお送りします。会員期間はお支払い日から1年間です。",
    card: "カードで年会費を支払う",
    cardHelp: "決済画面では、入会フォームと同じメールアドレスをご入力ください。年額10,000円で、解約まで毎年自動更新されます。すでに自動更新をご利用の方は、お手続き済みです。",
    bank: "銀行振込先を確認する",
    bankHelp: "年会費10,000円を、後援会指定の口座へお振り込みください。",
    uncertain: "受付状況を確認できませんでした",
    contact: "二重申込みを避けるため、再送信の前に、お名前を添えて事務局へお問い合わせください。",
    invalid: "入力内容をご確認ください",
    back: "ブラウザの戻るボタンでフォームに戻り、入力内容をお確かめください。",
    unavailable: "ただいま受付を利用できません",
    limited: "しばらく時間をおいてください",
    later: "時間をおいてもう一度お試しください。",
  },
  en: {
    intro: "The annual membership fee is ¥10,000. Payment instructions appear after you submit this form.",
    submit: "Submit membership application",
    accepted: "We’ve received your application",
    confirmation: "The fan club office will email you once it has confirmed your application and payment. Your one-year membership begins on the payment date.",
    card: "Pay the annual fee by card",
    cardHelp: "At checkout, use the same email address you entered on this form. Your card will be charged ¥10,000 each year until you cancel. If you already have an active subscription, no further payment is needed.",
    bank: "View bank transfer details",
    bankHelp: "Please transfer the annual fee of ¥10,000 to the fan club’s bank account.",
    uncertain: "We couldn’t confirm whether we received your application",
    contact: "Please email the fan club office with your name before submitting again, so we can check for your application.",
    invalid: "Please check your application",
    back: "Use your browser’s Back button to review your entries.",
    unavailable: "Applications are temporarily unavailable",
    limited: "Please wait before trying again",
    later: "Please try again later.",
  },
  de: {
    intro: "Der Jahresbeitrag beträgt 10.000 Yen. Nach dem Absenden erhalten Sie Hinweise zur Zahlung.",
    submit: "Mitgliedschaft beantragen",
    accepted: "Ihr Aufnahmeantrag ist eingegangen",
    confirmation: "Sobald das Fanclubbüro Ihren Antrag und den Zahlungseingang geprüft hat, erhalten Sie die Aufnahmebestätigung per E-Mail. Ihre Mitgliedschaft gilt ab dem Zahlungstag für ein Jahr.",
    card: "Jahresbeitrag per Kreditkarte zahlen",
    cardHelp: "Geben Sie bei der Zahlung dieselbe E-Mail-Adresse wie im Antrag an. Bis zur Kündigung werden jährlich 10.000 Yen abgebucht. Wenn Sie bereits ein laufendes Abonnement haben, ist keine weitere Zahlung nötig.",
    bank: "Bankverbindung anzeigen",
    bankHelp: "Bitte überweisen Sie den Jahresbeitrag von 10.000 Yen auf das Konto des Fanclubs.",
    uncertain: "Der Eingang Ihres Antrags konnte nicht bestätigt werden",
    contact: "Bitte wenden Sie sich unter Angabe Ihres Namens per E-Mail an das Fanclubbüro, bevor Sie den Antrag erneut absenden.",
    invalid: "Bitte prüfen Sie Ihre Angaben",
    back: "Kehren Sie über die Zurück-Funktion Ihres Browsers zum Formular zurück, um Ihre Angaben zu prüfen.",
    unavailable: "Die Anmeldung ist vorübergehend nicht verfügbar",
    limited: "Bitte warten Sie einen Moment",
    later: "Bitte versuchen Sie es später erneut.",
  },
  "zh-Hant": {
    intro: "年費為10,000日圓。提交申請後，您將看到付款說明。",
    submit: "提交入會申請",
    accepted: "已收到您的入會申請",
    confirmation: "事務局核實申請及款項後，會以電郵通知您入會手續已完成。會籍自付款日起計，有效期為一年。",
    card: "以信用卡繳付年費",
    cardHelp: "付款時請使用申請表上的電郵地址。信用卡每年會自動扣款10,000日圓，直至取消。如您已啟用自動續費，便無須再次付款。",
    bank: "查看銀行轉帳資料",
    bankHelp: "請將年費10,000日圓轉帳至後援會指定的銀行賬戶。",
    uncertain: "暫時無法確認是否已收到您的申請",
    contact: "為免重複申請，請先以電郵聯絡事務局，並提供您的姓名以便查核。",
    invalid: "請檢查申請資料",
    back: "請使用瀏覽器的返回按鈕，返回表格檢查所填資料。",
    unavailable: "暫時無法受理申請",
    limited: "請稍候再試",
    later: "請稍後再提交申請。",
  },
  "zh-Hans": {
    intro: "年费为10,000日元。提交申请后，您将看到付款说明。",
    submit: "提交入会申请",
    accepted: "已收到您的入会申请",
    confirmation: "事务局核实申请和款项后，会通过电子邮件通知您入会手续已完成。会籍自付款之日起生效，有效期为一年。",
    card: "使用信用卡支付年费",
    cardHelp: "付款时请使用申请表上填写的电子邮箱。信用卡每年会自动扣款10,000日元，直至取消。如果您已开通自动续费，无需再次付款。",
    bank: "查看银行转账信息",
    bankHelp: "请将年费10,000日元转入后援会指定的银行账户。",
    uncertain: "暂时无法确认是否已收到您的申请",
    contact: "为避免重复申请，请先发送电子邮件联系事务局，并提供您的姓名以便核实。",
    invalid: "请检查申请信息",
    back: "请使用浏览器的返回按钮，返回表单检查填写的信息。",
    unavailable: "暂时无法受理申请",
    limited: "请稍后再试",
    later: "请稍后再提交申请。",
  },
};
const options = n => Array.from({length:n}, (_,i) => `<option value="${i+1}">${i+1}</option>`).join("");

export function membershipPage(request, env, { official = false } = {}) {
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
  const privacyLanguage = language === "zh-Hans" ? "zh-Hant" : language;
  const privacyPath = (privacyLanguage === "ja" ? "" : "/" + privacyLanguage.toLowerCase()) + "/privacy";
  const formPath = "/fan-club/join";
  const navigation = Object.entries(languageNames).map(([lang, name]) =>
    `<a href="${formPath}?lang=${lang}" lang="${lang}">${name}</a>`).join(" ");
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
<p>${official ? officialCopy[language].intro : copy.test}</p>
<form method="post" action="${formPath}?lang=${language}">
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
<a href="/fan-club#regulations" target="_blank" rel="noopener">${copy.terms}</a> · <a href="${privacyPath}" hreflang="${privacyLanguage}" target="_blank" rel="noopener">${copy.privacy}</a>
<label>
<input type="checkbox" name="consent" value="yes" required=""> ${copy.consent}</label>
<button type="submit">${official ? officialCopy[language].submit : copy.submit}</button>
</form>
<p>
<a href="/fan-club">${copy.back}</a>
</p>
</main>
</body>
</html>`;
  return new Response(html, { headers });
}


export function membershipResult(language, state, payment) {
  const lang = Object.hasOwn(officialCopy, language) ? language : "ja";
  const copy = officialCopy[lang];
  const statuses = { accepted: 200, invalid: 400, uncertain: 503, unavailable: 503, limited: 429 };
  const result = Object.hasOwn(statuses, state) ? state : "uncertain";
  const title = copy[result];
  let content;
  if (result === "accepted") {
    const guidance = Object.hasOwn(paymentUrls, payment)
      ? `<p>${copy[payment + "Help"]}</p><p><a href="${paymentUrls[payment]}">${copy[payment]}</a></p>` : "";
    content = guidance + `<p>${copy.confirmation}</p>`;
  } else if (result === "uncertain") {
    content = `<p>${copy.contact}</p><a href="mailto:suzukimai.fanclub@gmail.com">suzukimai.fanclub@gmail.com</a>`;
  } else {
    content = `<p>${result === "invalid" ? copy.back : copy.later}</p>`;
  }
  const marker = result === "accepted" ? '<meta name="maiviolin-form-received" content="1">' : "";
  const html = `<!doctype html><html lang="${lang}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">${marker}<title>${title}</title>
<style>html{background:#f6f2ea;color:#192423;font:16px/1.65 system-ui,sans-serif}main{max-width:36rem;margin:auto;padding:1.5rem}h1{font:normal 1.8rem/1.45 Georgia,serif}a{color:#30514c}</style></head><body><main><h1>${title}</h1>${content}<p><a href="/fan-club">${copies[lang].back}</a></p></main></body></html>`;
  return new Response(html, { status: statuses[result], headers: {
    "Content-Type": "text/html; charset=utf-8",
    "Content-Language": lang,
    "X-Robots-Tag": "noindex, nofollow, noarchive",
    "Cache-Control": "private, no-store",
    "Referrer-Policy": "no-referrer",
    "X-Content-Type-Options": "nosniff",
    "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; frame-ancestors 'none'",
  }});
}
