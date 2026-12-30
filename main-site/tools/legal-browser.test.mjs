import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {mkdir, readFile} from 'node:fs/promises';
import path from 'node:path';

const {chromium}=createRequire(import.meta.url)(process.env.PKC_PLAYWRIGHT_MODULE||'playwright');
const output=process.env.PKC_LEGAL_SCREENSHOTS||'.wrangler/qa-legal-drafts';
const files={'/':'/index.html','/login':'/login.html','/privacy':'/privacy.html','/terms':'/terms.html'};
const mime={'.html':'text/html; charset=utf-8','.js':'text/javascript','.css':'text/css','.png':'image/png','.jpg':'image/jpeg','.svg':'image/svg+xml','.woff2':'font/woff2'};
const base='https://pkc.example.invalid';
const provider='https://example-project.supabase.invalid';
await mkdir(output,{recursive:true});
const browser=await chromium.launch({channel:'msedge',headless:true});
try {
  for(const width of [390,1280]){
    const context=await browser.newContext({viewport:{width,height:900}});
    let authRequests=0;
    await context.route('**/*',async route=>{
      const url=new URL(route.request().url());
      if(url.origin===provider){
        authRequests++;
        return route.fulfill({json:{external:{google:true}},headers:{'Access-Control-Allow-Origin':base}});
      }
      if(url.origin!==base||!['GET','HEAD'].includes(route.request().method()))return route.abort();
      const name=files[url.pathname]||url.pathname;
      const file=path.resolve('site','.'+name);
      try{return await route.fulfill({body:await readFile(file),contentType:mime[path.extname(file)]});}
      catch{return route.fulfill({status:404});}
    });
    const page=await context.newPage();
    await page.goto(base+'/');
    await page.getByRole('heading',{name:'香港大学王者荣耀社',exact:true}).waitFor();
    const homePolicy=page.locator('footer').getByRole('link',{name:/Privacy Policy/});
    assert.equal(await homePolicy.getAttribute('href'),'/privacy');
    const beforeDrafts=authRequests;
    await homePolicy.click();
    await page.waitForURL(base+'/privacy');
    assert.equal(await page.locator('meta[name="robots"]').count(),0);
    await page.getByText('生效日期：2026-12-29',{exact:true}).waitFor();
    assert(await page.getByRole('heading',{name:'Website Privacy Policy',exact:true}).isVisible());
    assert.equal(authRequests,beforeDrafts);
    assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
    await page.screenshot({path:path.join(output,'privacy-'+width+'.png'),fullPage:true});
    await page.getByRole('link',{name:'English',exact:true}).click();
    assert.equal(new URL(page.url()).hash,'#english');
    assert(await page.locator('#english').evaluate(node=>node.getBoundingClientRect().top
      >=document.querySelector('header').getBoundingClientRect().bottom-1));

    await page.locator('footer').getByRole('link',{name:/Terms of Service/}).click();
    await page.waitForURL(base+'/terms');
    await page.getByRole('heading',{name:'Website Terms of Service',exact:true}).waitFor();
    assert.equal(await page.locator('meta[name="robots"]').count(),0);
    assert.equal(authRequests,beforeDrafts);
    assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
    await page.screenshot({path:path.join(output,'terms-'+width+'.png'),fullPage:true});
    await page.locator('footer').getByRole('link',{name:'帳戶登入',exact:true}).click();
    await page.getByRole('button',{name:'使用 Google 继续'}).waitFor();
    assert.equal(await page.getByRole('link',{name:/Privacy Policy/}).getAttribute('href'),'/privacy');
    assert.equal(await page.getByRole('link',{name:/Terms of Service/}).getAttribute('href'),'/terms');
    assert(await page.getByText('用 UID 和密码登录',{exact:true}).isVisible());
    assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
    const loginAction=await page.locator('.account-login-card form button').last().boundingBox();
    const legalBlock=await page.locator('.pkc-login-legal').boundingBox();
    assert(legalBlock.y>=loginAction.y+loginAction.height,'policy links must sit below the login button');
    await page.screenshot({path:path.join(output,'login-draft-links-'+width+'.png'),fullPage:true});
    await context.close();
  }
  console.log('Edge 390/1280: home footer and login links, anonymous bilingual published policies, no provider requests on policy pages, Google and UID UI preserved.');
} finally { await browser.close(); }

