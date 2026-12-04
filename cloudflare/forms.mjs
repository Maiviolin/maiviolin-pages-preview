import { notify } from "./notify.mjs";

import { submitOfficeMembership } from "./membership-office.mjs";
import { membershipResult } from "./membership-page.mjs";
import { digest } from "../lib/regional-receipts.mjs";

const enquiries = "maiviolin-enquiries";
const memberships = "maiviolin-membership-preview";
const requests = "maiviolin-requests-preview";
const fields = new Map([
  ["/api/contact", enquiries], ["/contact-form.html", enquiries], ["/api/fanclub-requests", requests],
  ["/fan-club/join", memberships], ["/fan-club/join/china", memberships],
]);
const languages = { ja:"日本語", en:"英語", de:"ドイツ語", "zh-Hant":"繁体字中国語", "zh-Hans":"簡体字中国語" };
const membershipLabels = { member:"後援会の会員です", nonmember:"まだ会員ではありません", unsure:"わからない・確認中" };
const interestLabels = {
  concert:"少人数のコンサート・交流会", backstage:"リハーサルや舞台裏のお話", music:"曲やヴァイオリンについてのお話",
  letter:"日々のお便り・写真", online:"オンラインでの演奏・トーク", video:"演奏動画・音源",
};
const headers = { "Cache-Control":"private, no-store", "X-Robots-Tag":"noindex, nofollow, noarchive", "Referrer-Policy":"no-referrer", "X-Content-Type-Options":"nosniff" };
const receiptCopy = {
  ja:["確認版の受付","フォームの内容を受け付けました。","動作確認用の受付です。正式なお申し込みや請求は発生しません。","受付状態を確認できませんでした。","入力内容を確認してください。","フォームに戻る"],
  en:["Preview receipt","Your form was received.","This test does not create a membership or a charge.","We could not confirm the submission status.","Please check the fields you entered.","Back to the form"],
  de:["Testbestätigung","Das Formular ist eingegangen.","Dieser Test löst weder eine Anmeldung noch eine Zahlung aus.","Der Eingang konnte nicht bestätigt werden.","Bitte prüfen Sie Ihre Angaben.","Zurück zum Formular"],
  "zh-Hans":["测试版回执","已收到您的表单。","本次仅用于测试，不会正式办理入会或产生费用。","暂时无法确认是否已收到表单。","请检查填写的内容。","返回表单"],
  "zh-Hant":["測試版收據","已收到您的表單。","本次僅供測試，不會正式辦理入會或產生費用。","暫時無法確認是否已收到表單。","請檢查填寫的內容。","返回表單"],
};
class FormError extends Error {
  constructor(status=400) { super("Invalid form"); this.status=status; }
}
function requireValue(value) { if (!value) throw new FormError(); }
function field(value, max, { optional=false, multiline=false }={}) {
  if (optional && value == null) return "";
  requireValue(typeof value === "string" && value.length <= max && !/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(value));
  requireValue(multiline || !/[\r\n\t]/.test(value));
  const trimmed=value.trim();
  requireValue(optional || trimmed.length);
  return trimmed;
}
function emailField(raw) {
  const value=field(raw,254);
  requireValue(/^[^\s@<>]+@[^\s@<>]+$/.test(value));
  return value;
}
async function receipt(form, raw, allowLegacy) {
  requireValue(typeof raw === "string");
  if (/^[\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/i.test(raw)) return raw.toLowerCase();
  requireValue(allowLegacy && /^[A-Za-z0-9][A-Za-z0-9_.:-]{15,99}$/.test(raw));
  const hash=await crypto.subtle.digest("SHA-256",new TextEncoder().encode("maiviolin-preview-receipt-v1\n"+form+"\n"+raw));
  const bytes=new Uint8Array(hash).slice(0,16);
  bytes[6]=(bytes[6]&15)|64; bytes[8]=(bytes[8]&63)|128;
  const digits=Array.from(bytes,b=>b.toString(16).padStart(2,"0")).join("");
  return [digits.slice(0,8),digits.slice(8,12),digits.slice(12,16),digits.slice(16,20),digits.slice(20)].join("-");
}
async function readData(request, api, limit) {
  const type=(request.headers.get("Content-Type")||"").split(";")[0].trim().toLowerCase();
  if (type !== (api?"application/json":"application/x-www-form-urlencoded")) throw new FormError(415);
  if (Number(request.headers.get("Content-Length")) > limit) throw new FormError(413);
  const reader=request.body?.getReader();
  requireValue(reader);
  const chunks=[]; let bytes=0;
  try {
    for (;;) {
      const {done,value}=await reader.read();
      if (done) break;
      bytes+=value.length;
      if (bytes>limit) { await reader.cancel(); throw new FormError(413); }
      chunks.push(value);
    }
  } finally { reader.releaseLock(); }
  const raw=await new Blob(chunks).text();
  if (api) {
    let value; try {value=JSON.parse(raw);} catch {throw new FormError();}
    requireValue(value && typeof value==="object" && !Array.isArray(value));
    return value;
  }
  const params=new URLSearchParams(raw);
  const input=Object.create(null);
  for (const [key,value] of params) {
    requireValue(!Object.hasOwn(input,key));
    input[key]=value;
  }
  return input;
}
function enquiryData(p,api) {
  const booking=p.source==="booking";
  requireValue((booking || p.source==="contact") && ["ja","de","en","zh-Hant"].includes(p.language));
  if (!api && p["form-name"]!=null) requireValue(p["form-name"]===enquiries);
  return {source:booking?"出演依頼":"お問い合わせ", language:languages[p.language],
    name:field(p.name,booking?300:120), email:emailField(p.email),
    enquiry_type:field(api?p.subject:p.enquiry_type,300), message:field(p.message,booking?32768:5000,{multiline:true})};
}
function birthdayText(p) {
  if (!p.month && !p.day) return "";
  requireValue(/^(?:0?[1-9]|1[0-2])$/.test(p.month||"") && /^(?:0?[1-9]|[12][0-9]|3[01])$/.test(p.day||""));
  const month=Number(p.month), day=Number(p.day);
  requireValue(day<=[31,29,31,30,31,30,31,31,30,31,30,31][month-1]);
  return month+"月"+day+"日";
}
function membershipData(p,language) {
  requireValue(["card","bank"].includes(p.payment) && p.consent==="yes");
  return {name:field(p.name,120), phonetic:field(p.phonetic,120,{optional:language!=="ja"}), email:emailField(p.email),
    postal:field(p.postal,24,{optional:true}), address:field(p.address,300,{optional:true}),
    notes:field(p.notes,1500,{optional:true,multiline:true}), birthday:birthdayText(p),
    payment:p.payment==="card"?"クレジットカード":"銀行振込", consent:"同意する", language:languages[language]};
}
function requestData(p) {
  requireValue(typeof p.membership==="string" && Object.hasOwn(membershipLabels,p.membership));
  requireValue(Array.isArray(p.interests) && p.interests.length<=6 && p.interests.every(k=>typeof k==="string" && Object.hasOwn(interestLabels,k)));
  requireValue(typeof p.message==="string" && typeof p.name==="string");
  const message=field(p.message,2000,{optional:true,multiline:true});
  const interests=Object.keys(interestLabels).filter(k=>p.interests.includes(k)).map(k=>interestLabels[k]).join("、");
  requireValue(message || interests);
  return {membership:membershipLabels[p.membership], interests, message, name:field(p.name,80,{optional:true})};
}
function receiptHtml(language,form,status,extra) {
  const copy=receiptCopy[language];
  const back=form===memberships?"/fan-club/join"+(language==="ja"?"":"/china")+"?lang="+language:
    (language==="ja"?"":"/"+language.toLowerCase())+"/contact";
  const title=status===200?copy[1]:status===400?copy[4]:copy[3];
  const marker=status===200?'<meta name="maiviolin-form-received" content="1">':"";
  const html=`<!doctype html><html lang="${language}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex,nofollow">${marker}<title>${copy[0]}</title></head><body><main><h1>${title}</h1><p>${copy[2]}</p><a href="${back}">${copy[5]}</a></main></body></html>`;
  return new Response(html,{status,headers:{...headers,...extra,"Content-Type":"text/html; charset=utf-8","Content-Security-Policy":"default-src 'none'; base-uri 'none'; frame-ancestors 'none'"}});
}

export async function handleForm(request,env,{official=false}={}) {
  const url=new URL(request.url);
  const path=url.pathname.replace(/\/$/,""), form=fields.get(path);
  if (!form) return null;
  const api=path.startsWith("/api/");
  if (!api && ["GET","HEAD"].includes(request.method)) return null;
  let language=path.endsWith("/china")?"zh-Hans":"ja";
  const queryLanguage=url.searchParams.get("lang");
  if (form===memberships && Object.hasOwn(languages,queryLanguage)) language=queryLanguage;
  function reply(status,body,extra={}) {
    if (official && form===memberships) {
      const reason = status===400 || status===415 || status===413 ? "invalid" : "unavailable";
      const response = membershipResult(language,reason);
      return new Response(response.body,{status,headers:{...Object.fromEntries(response.headers),...extra}});
    }
    return api?Response.json(body,{status,headers:{...headers,...extra}}):receiptHtml(language,form,status,extra);
  }
  if (request.method!=="POST") return reply(405,{ok:false,error:"method"},{Allow:"POST"});
  if (request.headers.get("Origin")!==url.origin) return reply(403,{ok:false,error:"origin"});
  try {
    const input=await readData(request,api,api?(form===requests?16000:32768):131072);
    requireValue(input.website==="" || (!api && input.website==null));
    const id=await receipt(form,api?input.id:input.receipt,!api);
    let data;
    if (form===enquiries) {
      data=enquiryData(input,api); language=input.language;
    } else if (form===memberships) {
      data=membershipData(input,language);
      // A single preselected synthetic record can verify the office workflow before cutover.
      // All other preview applications continue to use the isolated test receiver.
      const verify = url.origin === "https://maiviolin-region-test.pages.dev"
        && env.MAI_MEMBERSHIP_CHECK_SHA256
        && await digest(JSON.stringify(data)) === env.MAI_MEMBERSHIP_CHECK_SHA256;
      if (official || verify) {
        const officeId = verify ? "59d104ce-578e-4314-aa1b-52859a322c77" : id;
        const sent = await submitOfficeMembership(env,officeId,data);
        const state = sent.ok ? "accepted" : sent.state==="unknown" || sent.state==="conflict"
          ? "uncertain" : sent.state==="invalid" ? "invalid" : "unavailable";
        return membershipResult(language,state,input.payment);
      }
    } else {
      data=requestData(input);
    }
    const sent=await notify(env,form,id,data);
    if (sent.ok) return reply(200,form===enquiries?{ok:true,status:"accepted",receiptId:id}:{ok:true});
    const status=sent.state==="conflict"?409:sent.state==="invalid"?400:503;
    return reply(status,{ok:false,error:sent.state},sent.retryAfter?{"Retry-After":String(sent.retryAfter)}:{});
  } catch (error) {
    const status=error instanceof FormError?error.status:503;
    return reply(status,{ok:false,error:status===503?"unavailable":"invalid_request"});
  }
}
