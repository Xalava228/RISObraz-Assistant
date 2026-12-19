import test from "node:test";
import assert from "node:assert/strict";
import { Diagnostics, diagnostics } from "../api/diagnostics.mjs";
import { PortalClient } from "../api/portal-client.mjs";
import { confirmedWrite } from "../api/confirmed-write.mjs";
import { matchingRevision } from "../api/release.mjs";

test("Замеры журнала агрегируются за пять минут и не меняют счётчики портала", () => {
  const stats = new Diagnostics();
  stats.recordJournal(300,314,1024,0);
  stats.recordJournal(110,120,0,1000);
  assert.deepEqual(stats.journalTiming(1000), {
    count:2, unchanged:1, averageLoadMs:205, averageEncodeMs:12, maxMs:314, bytes:1024,
  });
  assert.equal(stats.journalTiming(300000).count,1);
  assert.equal(stats.journalTiming(301000).count,0);
  assert.equal(stats.snapshot(1000).responses,0);
});

test("Номер коммита из сборки принимается только для совпадающих файлов",()=>{
  const stamp = {build:"acbd001122334455",release:"abcd123"};
  assert.equal(matchingRevision(stamp,stamp.build),"abcd123");
  assert.equal(matchingRevision(stamp,"0102030405060708"),null);
  assert.equal(matchingRevision({...stamp,release:"invalid"},stamp.build),null);
  assert.equal(matchingRevision(null,stamp.build),null);
});

test("Счётчики ограничены пятью минутами, список полей фиксирован", () => {
  const d = new Diagnostics();
  d.record("responses",0);
  d.record("responses",999);
  d.record("failures",1000);
  d.record("unexpected",2000);
  assert.equal(d.snapshot(299999).responses,2);
  assert.deepEqual(d.snapshot(300000),{responses:0,failures:1,invalid:0,throttled:0,unconfirmed:0});
  d.record("invalid",300000);
  assert.equal(d.snapshot(301000).failures,0);
  assert.equal(d.snapshot(301000).invalid,1);
});

test("Недоступность портала при входе не выдаётся за неверный пароль",async t=>{
  const before = diagnostics.snapshot();
  const login = () => new PortalClient().login("fixture","fixture");
  const transport = t.mock.method(globalThis,"fetch",async()=>new Response(null,{status:503}));
  await assert.rejects(login(),{status:502,message:/временно недоступен/});
  transport.mock.mockImplementation(async()=>{throw new DOMException("timeout","TimeoutError");});
  await assert.rejects(login(),{status:504});
  transport.mock.mockImplementation(async()=>new Response("<html>"));
  await assert.rejects(login(),{status:502});
  transport.mock.mockImplementation(async()=>new Response(null,{status:429}));
  await assert.rejects(login(),{status:429});
  transport.mock.mockImplementation(async()=>new Response(null,{status:401}));
  await assert.rejects(login(),{status:401});
  const after = diagnostics.snapshot();
  assert.equal(after.failures-before.failures,2);
  assert.equal(after.invalid-before.invalid,1);
  assert.equal(after.throttled-before.throttled,1);
  assert.equal(after.responses-before.responses,1);
});

test("Пропажа подтверждения учитывается один раз, повтора записи нет",async()=>{
  const before = diagnostics.snapshot();
  let writes = 0;
  await assert.rejects(confirmedWrite(()=>++writes,()=>false,"Перечитайте журнал."),{status:502});
  assert.equal(writes,1);
  assert.equal(diagnostics.snapshot().unconfirmed-before.unconfirmed,1);
});
