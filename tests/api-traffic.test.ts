import test from "node:test";
import assert from "node:assert/strict";
import { RequestBudget, RequestQueue, retrySeconds } from "../api/traffic.mjs";
import { PortalClient, PortalError } from "../api/portal-client.mjs";
import { confirmedWrite } from "../api/confirmed-write.mjs";

test("Всплеск из 80 чтений в 20 сеансах не смешивает данные и не блокирует следующие запросы",async t=>{
  const gate = Promise.withResolvers<void>();
  let active = 0, peak = 0;
  t.mock.method(globalThis,"fetch",async (url:URL, init:RequestInit)=>{
    if(url.pathname.endsWith("/login")) {
      const {login} = JSON.parse(String(init.body));
      return Response.json({}, {headers:{"set-cookie":"UID="+login}});
    }
    peak = Math.max(peak,++active);
    try {
      await gate.promise;
      return Response.json({owner:new Headers(init.headers).get("cookie")});
    } finally {active--;}
  });
  const clients = Array.from({length:20},()=>new PortalClient());
  await Promise.all(clients.map((client,id)=>client.login("test"+id,"fixture")));
  const all = Promise.allSettled(clients.flatMap(client=>
    Array.from({length:4},(_,i)=>client.getSubjectJournal(1,i+1))));
  gate.resolve();
  const results = await all;
  assert.equal(peak,24);
  assert.equal(results.filter(r=>r.status==="rejected").length,8);
  for (const [index,result] of results.entries()) {
    if (result.status==="rejected") assert.equal(result.reason.status,429);
    else assert.equal(result.value.owner,"UID=test"+Math.floor(index/4));
  }
  assert.equal((await clients[19].getSubjectJournal(1,1)).owner,"UID=test19");
});

test("Окна ограничений аккаунта и всего сервера обновляются независимо",()=>{
  const budget = new RequestBudget({reads:1,totalReads:2,windowMs:5000});
  assert.equal(budget.retryAfter("a",false,0),0);
  assert.equal(budget.retryAfter("a",false,1100),4);
  assert.equal(budget.retryAfter("b",false,1200),0);
  assert.equal(budget.retryAfter("c",false,1200),4);
  assert.equal(budget.retryAfter("a",true,1200),0);
  budget.prune(5000);
  assert.equal(budget.retryAfter("c",false,5000),0);
  assert.equal(budget.retryAfter("b",false,5000),2);
});

test("Очередь ограничена, освобождается после ошибки и не выполняет просроченную работу",async()=>{
  const queue=new RequestQueue(1,1,25);
  const busy=()=>new Error("busy");
  const gate=Promise.withResolvers<void>();
  const first=queue.run(()=>gate.promise,busy);
  const next=queue.run(()=>assert.fail("expired"),busy);
  await assert.rejects(queue.run(()=>assert.fail("overflow"),busy),/busy/);
  await assert.rejects(next,/busy/);
  const last=queue.run(()=>42,busy);
  gate.reject(new Error("rejected"));
  await assert.rejects(first,/rejected/);
  assert.equal(await last,42);
});

test("Retry-After поддерживает секунды, дату HTTP и некорректный заголовок",()=>{
  assert.equal(retrySeconds("13"),13);
  assert.equal(retrySeconds("Thu, 01 Jan 1970 00:00:15 GMT",1000),14);
  assert.equal(retrySeconds(null),60);
  assert.equal(retrySeconds("invalid"),60);
});

test("Параллельные чтения объединяются внутри одной сессии, сверка журнала всегда свежая",async t=>{
  let reads=0;
  t.mock.method(globalThis,"fetch",async (url:URL)=>{
    if(url.pathname.endsWith("/login"))return Response.json({}, {headers:{"set-cookie":"UID=test"}});
    return Response.json({read:++reads});
  });
  const a=new PortalClient(),b=new PortalClient();
  await Promise.all([a.login("test","test"),b.login("test","test")]);
  const [x,y,z]=await Promise.all([a.getGradebookGroups(),a.getGradebookGroups(),b.getGradebookGroups()]);
  assert.deepEqual(x,y);
  assert.notDeepEqual(x,z);
  assert.equal(reads,2);
  await Promise.all([a.getSubjectJournal(3,4),a.getSubjectJournal(3,4)]);
  assert.equal(reads,4);
  await Promise.all([a.getGroupEntries(1),a.getGroupEntries(1)]);
  assert.equal(reads,6);
  await a.getGradebookGroups();
  assert.equal(reads,7);
});

test("После 429 клиент соблюдает паузу, не повторяет запись, другие сессии независимы",async t=>{
  let calls=0;
  t.mock.method(globalThis,"fetch",async (url:URL)=>{
    if(url.pathname.endsWith("/login"))return Response.json({}, {headers:{"set-cookie":"UID=test"}});
    if(++calls===1)return new Response("busy",{status:429,headers:{"Retry-After":"120"}});
    return Response.json([]);
  });
  const a=new PortalClient(),b=new PortalClient();
  await Promise.all([a.login("test","test"),b.login("other","test")]);
  await assert.rejects(a.getGradebookGroups(),{status:429,retryAfter:120});
  await assert.rejects(a.getScheduleTeachers(),{status:429});
  assert.equal(calls,1);
  assert.deepEqual(await b.getScheduleTeachers(),[]);
  let writes=0, checks=0;
  await assert.rejects(confirmedWrite(()=>{writes++;},()=>{checks++;throw new PortalError("Пауза",429,10);},"Нет подтверждения."),
    {status:429,retryAfter:10,message:"Нет подтверждения. Пауза"});
  assert.equal(writes,1);
  assert.equal(checks,1);
});

test("Отложенный запрос отменяется после выхода, поздние ответы не возвращают доступ",async t=>{
  const gate=Promise.withResolvers<void>();
  let received=0;
  t.mock.method(globalThis,"fetch",async (url:URL)=>{
    if(url.pathname.endsWith("/login"))return Response.json({}, {headers:{"set-cookie":"UID=test"}});
    if(url.pathname.endsWith("/logout"))return new Response(null,{status:204});
    received++;
    await gate.promise;
    return Response.json([], {headers:{"set-cookie":"UID=test"}});
  });
  const c=new PortalClient();
  await c.login("test","test");
  const pending=Array.from({length:5},(_,i)=>assert.rejects(c.getSubjectJournal(i,1),{status:401}));
  assert.equal(received,4);
  await c.logout();
  gate.resolve();
  await Promise.all(pending);
  assert.equal(received,4);
  assert.equal(c.authenticated,false);
});
