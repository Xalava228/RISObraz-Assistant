import test from "node:test";
import assert from "node:assert/strict";
import {spawn} from "node:child_process";
import {once} from "node:events";
import {chromium,expect} from "@playwright/test";

async function withServer(preview:boolean, run:(base:string)=>Promise<void>) {
  const args=preview?["api/preview.mjs"]:["--import","./tests/fixtures/http-portal.mjs","api/server.mjs"];
  const child=spawn(process.execPath,args,{env:{...process.env,PORT:"0",RISOBRAZ_API_PORT:"0",RENDER:"",RISOBRAZ_PUBLIC_ORIGIN:"",RISOBRAZ_PUBLIC_PROXY:""},stdio:["ignore","pipe","pipe"]});
  const exit=once(child,"exit");
  try {
    let output="";
    for await(const chunk of child.stdout) {
      output+=chunk;
      const base=output.match(/http:\/\/127\.0\.0\.1:\d+/)?.[0];
      if(base){await run(base);return;}
    }
    throw Error("Test server did not start");
  } finally {child.kill();await exit;}
}
test("HTTP API связывает вход, сохранение оценки, проверку журнала и выход", {timeout:15000},()=>withServer(false,async base=>{
  const session=base+"/api/session";
  assert.equal((await fetch(base+"/api/gradebook/groups")).status,401);
  const headers={origin:base,"content-type":"application/json"};
  const login=await fetch(session,{method:"POST",headers,body:JSON.stringify({login:"fixture",password:"fixture"})});
  assert.equal(login.status,201);
  const cookie=login.headers.get("set-cookie")!.split(";")[0];
  const auth={...headers,cookie};
  const grade=await fetch(base+"/api/gradebook/grade",{method:"PUT",headers:auth,body:JSON.stringify({kind:"grade",group:3,entry:1,subject:2,lesson:4,student:5,task:6,date:"2026-11-06",title:"Макет",value:"Five",expected:null})});
  assert.deepEqual(await grade.json(),{verified:true});
  const journal=await (await fetch(base+"/api/gradebook/entries/1/subjects/2",{headers:auth})).json();
  assert.equal(journal.lessons[0].markSets[5].marks[6].value,"Five");
  assert.equal(journal.lessons[0].markSets[5].writeCount,1);
  assert.equal((await fetch(session,{method:"DELETE",headers:auth})).status,200);
  assert.equal((await fetch(base+"/api/gradebook/groups",{headers:auth})).status,401);
}));
test("Предпросмотр загружает ресурсы обеих тем и открывает журнал на телефоне", {timeout:20000},()=>withServer(true,async base=>{
  const b=await chromium.launch({channel:"chromium"});
  try {
    const p=await b.newPage({viewport:{width:320,height:760}});
    const errors:string[]=[];
    p.on("pageerror",e=>errors.push(e.message));
    p.on("response",r=>{if(r.status()>=400)errors.push(r.url())});
    await p.goto(base);
    await p.getByRole("button",{name:"Светлая тема"}).click();
    await expect(p.getByRole("button",{name:"Тёмная тема"})).toBeVisible();
    await p.getByRole("button",{name:/Открыть журнал/}).first().click();
    await expect(p.getByRole("rowheader").first()).toContainText("Учебный студент");
    await expect(p.locator("#logout")).toBeHidden();
    assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth),320);
    assert.deepEqual(errors,[]);
  } finally {await b.close()}
}));
