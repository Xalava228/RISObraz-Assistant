import test from "node:test";
import assert from "node:assert/strict";
import { WorkspaceReads } from "../api/workspace-reads.mjs";

const date = "2026-11-06";
const period = {
  id: 8, startDate: "2026-09-01", endDate: "2026-12-31",
  scheduleSubjects: [{id: 2, name: "Графика", editable: true}],
};
const journal = (id: number) => ({
  students: [{id, name: "Учебный студент", email: "private"}], lessons: [],
});

test("Кратко запоминается только каталог сеанса, журнал каждый раз запрашивается заново", async () => {
  let now = 0, periods = 0, requests = 0;
  const client = {
    authenticated: true,
    async getGroupEntries() { periods++; return [period]; },
    async getSubjectJournal() { return journal(++requests); },
  };
  const reads = new WorkspaceReads(client, () => now);
  const open = async () => (await reads.byDate(1, 2, date)).journal.students[0].id;
  await reads.entries(1);
  assert.equal(await open(), 1);
  now = 29999;
  assert.equal(await open(), 2);
  assert.equal(periods, 1);
  now++;
  assert.equal(await open(), 3);
  assert.equal(periods, 2);
  await reads.entries(1);
  assert.equal(periods, 3);
  reads.clear();
  await open();
  assert.equal(periods, 4);
  await new WorkspaceReads(client, () => now).byDate(1, 2, date);
  assert.equal(periods, 5);
  for (let group = 2; group <= 13; group++) await reads.entries(group);
  await open();
  assert.equal(periods, 18);
});

test("Список и журнал делят только одновременное чтение. Обновление и новый вход независимы", async () => {
  const wait = Promise.withResolvers<unknown>();
  let count = 0;
  const client = {async getSubjectJournal() {
    count++;
    if (count === 1) return wait.promise;
    return journal(count);
  }};
  const reads = new WorkspaceReads(client);
  const first = reads.journal(8, 2);
  const list = reads.journal(8, 2, {roster:true});
  assert.equal(count,1);
  assert.equal((await reads.journal(8, 2, {fresh:true})).students[0].id,2);
  assert.equal((await new WorkspaceReads(client).journal(8, 2)).students[0].id,3);
  assert.equal((await reads.journal(8, 3)).students[0].id,4);
  wait.resolve(journal(1));
  assert.deepEqual((await first).students, await list);
  assert.deepEqual(await list, [{id:1,name:"Учебный студент"}]);
  assert.equal((await reads.journal(8, 2)).students[0].id,5);
});

test("Запоздалый ответ после записи не подменяет новую загрузку. Сбой не запоминается", async () => {
  const old = Promise.withResolvers<unknown>();
  const fresh = Promise.withResolvers<unknown>();
  let count = 0;
  const reads = new WorkspaceReads({async getSubjectJournal() {
    if (++count === 1) return old.promise;
    if (count === 2) return fresh.promise;
    if (count === 3) throw Error("offline");
    return journal(count);
  }});
  const first = reads.journal(8, 2);
  reads.clear();
  const second = reads.journal(8, 2);
  old.resolve(journal(1));
  await first;
  const third = reads.journal(8, 2);
  fresh.resolve(journal(2));
  assert.deepEqual(await second, await third);
  assert.equal(count,2);
  await assert.rejects(reads.journal(8, 2),/offline/);
  assert.equal((await reads.journal(8, 2)).students[0].id,4);
});

test("Изменения списка предметов доступны сразу, старый запрос не заполняет каталог после сброса", async () => {
  const started = Promise.withResolvers<void>();
  const old = Promise.withResolvers<unknown>();
  let count = 0;
  const reads = new WorkspaceReads({
    authenticated:true,
    async getGroupEntries() {
      if (++count === 1) { started.resolve(); return old.promise; }
      if (count === 2) return [{...period,scheduleSubjects:[]}];
      return [period];
    },
    async getSubjectJournal() { return journal(1); },
  });
  const pending = reads.entries(1);
  await started.promise;
  reads.clear();
  await reads.entries(1);
  old.resolve([period]);
  await pending;
  assert.equal((await reads.byDate(1,2,date)).entry.id,8);
  assert.equal(count,3);
});

test("При пересечении периодов или чужой дате журнал не запрашивается", async () => {
  let count = 0;
  const reads = new WorkspaceReads({
    authenticated:true,
    async getGroupEntries() { return [period, {...period,id:9}]; },
    async getSubjectJournal() { count++; return journal(1); },
  });
  await assert.rejects(reads.byDate(1, 2, date), {status:409});
  await assert.rejects(reads.byDate(1, 2, "2027-01-01"), {status:404});
  assert.equal(count,0);
});
