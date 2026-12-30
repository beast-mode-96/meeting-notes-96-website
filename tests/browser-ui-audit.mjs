import { chromium } from "playwright";
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { resolve, extname } from "node:path";
import assert from "node:assert/strict";
const root=resolve("public");
const types={".html":"text/html",".js":"text/javascript",".mjs":"text/javascript",".css":"text/css",".svg":"image/svg+xml",".webmanifest":"application/manifest+json"};
const server=createServer(async(req,res)=>{
  const pathname=new URL(req.url,"http://localhost").pathname, path=resolve(root,"."+ (pathname==="/"?"/index.html":pathname));
  if(!path.startsWith(root+"/")){res.writeHead(404);res.end();return;}
  try{const data=await readFile(path);res.writeHead(200,{"Content-Type":types[extname(path)]||"application/octet-stream"});res.end(data);}
  catch{res.writeHead(404);res.end();}
});
await new Promise(r=>server.listen(0,"127.0.0.1",r));
const base="http://127.0.0.1:"+server.address().port;
const browser=await chromium.launch({headless:true});
const KEY="meeting-notes-96:current";
async function until(fn,label) {
  const end=Date.now()+15000;
  while(Date.now()<end){if(await fn())return;await new Promise(r=>setTimeout(r,50));}
  throw Error("Timed out: "+label);
}
const status=(p,re)=>p.locator("#saveState").filter({hasText:re}).waitFor({state:"visible",timeout:15000});
try{
  const ctx=await browser.newContext({viewport:{width:1280,height:800}});
  const a=await ctx.newPage(),b=await ctx.newPage();
  const errors=[];a.on("pageerror",e=>errors.push(e.message));b.on("pageerror",e=>errors.push(e.message));
  await Promise.all([a.goto(base),b.goto(base)]);
  for(const p of [a,b]){
    await p.locator("#title").waitFor();
    await p.locator("#title:enabled").waitFor();
    for(const id of ["driveAuto","driveBtn","exportBtn","importFile","deleteBtn","shareBtn","restoreBtn"])assert.equal(await p.locator("#"+id).isDisabled(),true);
  }
  const result=await a.evaluate(async()=>{
    const {getOrCreateDeviceKey,sealAutosave,openAutosave}=await import("./autosave.mjs");
    const keys=await Promise.all(Array.from({length:8},()=>getOrCreateDeviceKey()));
    const blob=await sealAutosave({title:"race fixture"},keys[0]);
    return await Promise.all(keys.map(async key=>(await openAutosave(blob,key)).title));
  });
  assert.deepEqual(result,Array(8).fill("race fixture"));
  await a.locator("#title").fill("Synthetic confidential meeting");
  await a.locator("#notes").fill("We decided to deliver the synthetic fixture next Monday. We will check the example before launch.");
  await a.locator("#summaryBtn").click();
  await status(a,/^Auto-saved encrypted/);
  await until(()=>a.evaluate(async k=>{try{const {getOrCreateDeviceKey,openAutosave}=await import("./autosave.mjs");const saved=await openAutosave(localStorage.getItem(k),await getOrCreateDeviceKey());return saved.title==="Synthetic confidential meeting" && saved.summary?.length>0;}catch{return false;}},KEY),"encrypted summary persisted");
  const saved=await a.evaluate(k=>localStorage.getItem(k),KEY);
  assert.ok(saved&&!saved.includes("Synthetic confidential"));
  assert.ok(await a.locator("#summary li").count()>0);
  await status(b,/another tab/);
  await b.locator("#notes").fill("Should remain in memory only");
  assert.equal(await b.evaluate(k=>localStorage.getItem(k),KEY),saved);
  await a.reload(); await status(a,/Restored encrypted/);
  assert.equal(await a.locator("#title").inputValue(),"Synthetic confidential meeting");
  await a.evaluate(k=>localStorage.setItem(k,"corrupt-preserve"),KEY);
  await a.reload();await status(a,/will not be overwritten/);
  await a.locator("#title").fill("New transient edit");
  assert.equal(await a.evaluate(k=>localStorage.getItem(k),KEY),"corrupt-preserve");
  assert.deepEqual(errors,[]);
  await ctx.close();
  const mobile=await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true});
  const page=await mobile.newPage();
  await page.goto(base);await page.locator("#title:enabled").waitFor();
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth));
  await page.locator("#title").fill("Mobile note");
  await status(page,/^Auto-saved encrypted/);
  assert.ok(!(await page.evaluate(k=>localStorage.getItem(k),KEY)).includes("Mobile note"));
  await mobile.close();
  console.log("Desktop/mobile browser: encrypted persistence, concurrent key reuse, refusal of protected actions, cross-tab conflict and unreadable-data protection passed.");
} finally {await browser.close();server.close();}
