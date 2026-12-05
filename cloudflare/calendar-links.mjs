const scriptPath='/regional-calendar-links.js';
const regionalHost=/^(?:[a-z0-9-]+\.)?maiviolin-region-test\.pages\.dev$/;
const shell=/^\/(?:$|(?:en|de|zh-hant)\/?$|(?:(?:en|de|zh-hant)\/)?(?:concerts(?:\/[a-z0-9-]+)?|biography|violinist|story|news|music-video|discography|contact|booking|teaching|privacy|fan-club)\/?$)/;

// The calendar lists dates whose details are intentionally absent from the
// regional sitemap. Keep labels and the day selector without a dead link.
function installCalendarLinks(){
  let published=null, pending=false;
  const selector='a[href],a[data-calendar-path]';
  const detail=/^(?:\/(?:en|de|zh-hant))?\/concerts\/[a-z0-9-]+$/;
  function urlFor(node){
    const original=node.getAttribute('href')||node.dataset.calendarPath;
    if(!original)return null;
    const u=new URL(original,location.href);
    return u.origin===location.origin && detail.test(u.pathname) ? u.pathname : null;
  }
  function apply(){
    const calendar=document.querySelector('.calendar-wrap');
    if(!calendar)return;
    const links=Array.from(calendar.querySelectorAll(selector));
    const closed=new Set(links.filter(node=>node.closest('.access-closed')).map(urlFor));
    for(const link of links){
      const path=urlFor(link);
      if(!path)continue;
      const disabled=published ? !published.has(path) : closed.has(path);
      if(disabled){
        if(link.hasAttribute('href')){
          link.dataset.calendarPath=link.getAttribute('href');
          link.removeAttribute('href');
        }
        // These anchors contain only the detail action. The other anchors
        // retain their accessible title, mobile styling and React-owned nodes.
        if(link.matches('.circle-link,.calendar-selection article > a')){
          link.hidden=true;
          link.style.setProperty('display','none','important');
        }
      }else if(link.dataset.calendarPath){
        if(!link.hasAttribute('href'))link.setAttribute('href',link.dataset.calendarPath);
        if(link.hidden){
          link.hidden=false;
          link.style.removeProperty('display');
        }
        delete link.dataset.calendarPath;
      }
    }
    if(published || pending)return;
    pending=true;
    fetch('/sitemap.xml',{credentials:'omit'}).then(async res=>{
      if(!res.ok || !/xml/i.test(res.headers.get('Content-Type')||''))return;
      const xml=new DOMParser().parseFromString(await res.text(),'application/xml');
      if(xml.documentElement.localName!=='urlset')return;
      const urls=new Set();
      for(const entry of xml.getElementsByTagName('loc')){
        const url=new URL(entry.textContent);
        if(url.origin!=='https://maiviolin.com')return;
        urls.add(url.pathname);
      }
      if(urls.has('/concerts')){published=urls;apply();}
    }).catch(()=>{});
  }
  for(const event of ['click','auxclick']){
    document.addEventListener(event,e=>{
      if(e.target.closest?.('.calendar-wrap a[data-calendar-path]:not([href])')){
        e.preventDefault();
        e.stopImmediatePropagation();
      }
    },true);
  }
  // React retains DOM ownership. Only changed hrefs and calendar nodes need
  // revisiting when the visitor selects a day, month, language or page.
  const observer=new MutationObserver(apply);
  observer.observe(document.body,{subtree:true,childList:true,attributes:true,attributeFilter:['href','class']});
  apply();
}

const script='('+installCalendarLinks.toString()+')();';
export async function withRegionalCalendar(request, next){
  const url=new URL(request.url);
  const read=request.method==='GET'||request.method==='HEAD';
  if(!regionalHost.test(url.hostname)||!read)return next();
  if(url.pathname===scriptPath)return new Response(request.method==='HEAD'?null:script,{
    headers:{'Content-Type':'text/javascript; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff','X-Robots-Tag':'noindex'},
  });
  const response=await next();
  if(!shell.test(url.pathname)||request.headers.get('X-Mai-Refresh')==='1'||
    response.status!==200||!/^text\/html\b/i.test(response.headers.get('Content-Type')||''))return response;
  const headers=new Headers(response.headers);
  for(const key of ['Content-Length','Content-Encoding','ETag']) headers.delete(key);
  if(request.method==='HEAD')return new Response(null,{headers});
  const tag='<script defer src="'+scriptPath+'"></script>';
  const document=await response.text();
  return new Response(document.replace(/<\/head>/i,tag+'</head>'),{headers});
}
