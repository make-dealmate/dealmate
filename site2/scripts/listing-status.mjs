// Local owner tool. Only inspect an exact candidate's public detail page. No
// marketplace account, browser profile, seller messages or purchase actions.
import { checkable, saleWarning } from '../../server/workspace/logic.js';

const blocked=['reserved','sold','hidden','deleted'];
export const isBlocked=status=>blocked.includes(status);
const fold=s=>String(s).toLowerCase().replace(/울트라/g,'ultra').replace(/기가/g,'gb').replace(/[^a-z0-9가-힣]/g,'');

export function classifyPage(item, {url,text='',buy=false}, now=new Date()) {
  const checkedAt=now.toISOString();
  const result=(status,reason)=>({reference:item.reference,status,checkedAt,reason,evidence:status==='available'?'buy-button':''});
  if (!checkable(item.reference) || url?.replace(/\/$/,'')!==item.reference.replace(/\/$/,'')) return result('open','unreadable');
  // Unavailable listings also include a carousel of purchasable replacements.
  const main=text.split(/이 상품을 추천해요|이 상품과 비슷해요|연관 상품|추천 상품|함께 본 상품|함께 보는 상품|다른 상품 보기/)[0];
  const negative=saleWarning(main);
  if (negative) return result(negative,'unavailable');
  if (!buy) return result('open','unreadable');
  const price=main.match(/(?:^|\s)(\d{1,3}(?:,\d{3})+|\d+)\s*원(?:\s|$)/);
  if (!price || Number(price[1].replaceAll(',',''))!==item.price) return result('open','price');
  const heading=fold(main.slice(0,price.index));
  const phone=fold(item.model).match(/s\d\d(?:ultra|plus)?/);
  const capacity=fold(item.storage||'').match(/\d+(?:gb|tb)/);
  if (phone && (!heading.includes(phone[0]) || (capacity && !fold(main).includes(capacity[0])))) return result('open','model');
  return result('available','');
}

// Joongna also publishes a machine-readable offer in the detail document.
// Bind both the offer and the purchase action to this product, never to ads.
export function offerCheck(item, html) {
  const url=item.reference;
  const unknown=()=>classifyPage(item,{});
  if (!checkable(url) || new URL(url).hostname!=='web.joongna.com') return unknown();
  const products=[];
  for(const match of html.matchAll(/<script\b[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)){
    try {
      const obj=JSON.parse(match[1]);
      products.push(...(obj['@graph']??[obj]).filter(n=>n['@type']==='Product' && n.offers?.url===url));
    } catch { /* Ignore malformed JSON-LD. */ }
  }
  if (products.length!==1) return unknown();
  const {name,offers}=products[0];
  const actions=[...html.replaceAll('\\"','"').matchAll(/"payment":\{"text":"([^"]+)"/g)];
  const action=actions.length===1?actions[0][1]:'';
  const text=[name,offers.price+'원',action].join('\n');
  const buy=offers.availability==='https://schema.org/InStock' && offers.priceCurrency==='KRW' && action==='구매하기';
  const check=classifyPage(item,{url,text,buy});
  if(check.status==='available') check.evidence='offer';
  return check;
}

async function inspect(browser,item) {
  const root=new URL(item.reference);
  if (root.hostname==='web.joongna.com') {
    const response=await fetch(root,{redirect:'error',signal:AbortSignal.timeout(10000)});
    if (!response.ok || !response.headers.get('content-type')?.includes('text/html')) return classifyPage(item,{});
    return offerCheck(item,await response.text());
  }
  const zone='bunjang.co.kr';
  const context=await browser.newContext({locale:'ko-KR',serviceWorkers:'block',acceptDownloads:false});
  try {
    const page=await context.newPage();
    await context.route('**/*',route=>{
      const req=route.request(), u=new URL(req.url());
      const allowed=u.protocol==='https:' && !u.port && !u.username && !u.password &&
        (u.hostname===zone || u.hostname.endsWith('.'+zone)) &&
        ['GET','HEAD'].includes(req.method()) && ['document','script','stylesheet','xhr','fetch'].includes(req.resourceType()) &&
        (!req.isNavigationRequest() || (u.href===root.href && req.frame()===page.mainFrame()));
      return allowed?route.continue():route.abort();
    });
    const response=await page.goto(root.href,{waitUntil:'domcontentloaded',timeout:12000});
    if (!response?.ok()) throw Error('Unavailable');
    const content=page.locator('main').first();
    const buttons=content.locator('button[aria-label="구매하기"]')
      .filter({hasText:/^\s*구매하기\s*$/,visible:true});
    await buttons.or(content.getByText(/숨겨진 상품|삭제된 상품|판매\s*완료|거래\s*완료|예약\s*중|품절/)).first()
      .waitFor({timeout:6500}).catch(()=>{});
    const text=await content.innerText({timeout:2500});
    const buy=await buttons.count()>0 && await buttons.first().isEnabled({timeout:1500});
    return classifyPage(item,{url:page.url(),text,buy});
  } finally { await context.close(); }
}

export async function inspectListings(items) {
  if (!Array.isArray(items) || !items.length || items.length>3 || items.some(i=>!checkable(i?.reference) ||
    !Number.isSafeInteger(i.price) || i.price<=0 || i.price>100000000)) throw Error('Invalid listing check');
  let browser;
  try {
    if (items.some(i=>i.reference.startsWith('https://m.bunjang.co.kr/'))) {
      const {chromium}=await import('playwright-core');
      const options={headless:true,chromiumSandbox:true,timeout:9000};
      browser=await chromium.launch({...options,channel:'chrome'}).catch(()=>chromium.launch({...options,channel:'msedge'})).catch(()=>null);
    }
    const checks=[];
    for(const item of items) {
      checks.push(await inspect(browser,item).catch(()=>classifyPage(item,{})));
    }
    return checks;
  } catch {
    return items.map(item=>classifyPage(item,{}));
  } finally { await browser?.close().catch(()=>{}); }
}
