import test from "node:test";
import assert from "node:assert/strict";
import { createTimetable, firstTeachingDay, pairLabel, teachingGroups } from "../api/public/timetable.js";
import { academicWeek, datesBetween, semester, weekRange } from "../api/public/calendar.js";

test("Фильтр групп запрашивает по два периода и не продолжает после отмены или ошибки", async () => {
  const range = {teacher:"3",from:"2026-09-01",to:"2026-12-31"};
  const first = Promise.withResolvers<unknown>();
  const second = Promise.withResolvers<unknown>();
  let calls = 0;
  let current = true;
  const result = teachingGroups(() => (++calls === 1 ? first : second).promise, range, () => current);
  assert.equal(calls, 2);
  current = false;
  second.resolve({days:[]});
  first.resolve({days:[]});
  await result;
  assert.equal(calls, 2);

  const blocker = Promise.withResolvers<unknown>();
  calls = 0;
  const failed = teachingGroups(async () => {
    if (++calls === 1) return blocker.promise;
    throw Error("offline");
  }, range, () => true);
  await assert.rejects(failed, /offline/);
  blocker.resolve({days:[]});
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(calls, 2);
});

test("Фильтр групп принимает сокращённые и полные ответы, пропускает повторы и чужие даты", async () => {
  const seen: string[] = [];
  const groups = await teachingGroups(async (url: string) => {
    const params = new URL(url, "http://localhost").searchParams;
    assert.equal(params.get("view"), "groups");
    seen.push(params.get("from")!);
    if (params.get("from") === "2026-09-01") return {groupIds:["5","8"]};
    return {days:[
      {date:"2026-10-12",lessons:[{lessons:[{studentGroupId:8},{group:{id:3}}]}]},
      {date:"2026-11-02",lessons:[{lessons:[{studentGroupId:7}]}]},
    ]};
  }, {teacher:"3",from:"2026-09-01",to:"2026-10-31"}, () => true);
  assert.deepEqual(seen, ["2026-09-01", "2026-10-02"]);
  assert.deepEqual(groups, new Set(["5","8","3"]));
});

test("Номер пары определяется часами в сетке звонков, включая окна и объединённые пары", () => {
  assert.equal(pairLabel({ring: 1, duration: 2}), "1-я пара");
  assert.equal(pairLabel({ring: 3, duration: 2, startTime: "08:40"}), "2-я пара");
  assert.equal(pairLabel({ring: "5 – 6"}), "3-я пара");
  assert.equal(pairLabel({ring: "7", duration: 2}), "4-я пара");
  assert.equal(pairLabel({ring: 3, duration: 4}), "Пары 2–3");
  for (const ring of [undefined, 0, "4–2", "??"]) assert.equal(pairLabel({ring}), "");
});

test("На стыке года календарь показывает две полные недели с понедельника", () => {
  const {from,to} = weekRange(new Date(2027,0,1));
  assert.equal(from, "2026-12-28");
  assert.equal(to, "2027-01-10");
  const days = datesBetween(from,to);
  assert.equal(days.length,14);
  const january = (year: number) => year + "-01-01";
  assert.equal(academicWeek(days[0], january),1);
  assert.equal(academicWeek(days[7], january),2);
});

test("Первая учебная неделя включает начало семестра, даже в середине недели", () => {
  const spring = (year: number) => year + "-01-13";
  assert.equal(academicWeek("2026-08-31", spring), 1);
  assert.equal(academicWeek("2026-09-07", spring), 2);
  assert.equal(academicWeek("2026-12-14", spring), 16);
  assert.equal(academicWeek("2027-01-04", spring), 19);
  assert.equal(academicWeek("2027-01-11", spring), 1);
  assert.equal(academicWeek("2027-01-18", spring), 2);
  assert.deepEqual(semester("2027-01-12", spring), {from:"2026-09-01", to:"2027-01-12"});
  assert.deepEqual(semester("2027-01-13", spring), {from:"2027-01-13", to:"2027-08-31"});
});

test("Поиск следующей пары пропускает пустые события и учитывает период", () => {
  const full = {lessons:[{lessons:[{id:1}]}]};
  const data = {data:{days:[
    {...full,date:"2026-12-25"},
    {date:"2026-12-13",lessons:[null,{lessons:[null]}]},
    {...full,date:"2026-12-12"},
    {...full,date:"2026-12-14"},
  ]}};
  assert.equal(firstTeachingDay(data,"2026-12-13","2026-12-24").date,"2026-12-14");
  assert.equal(firstTeachingDay(data,"2026-12-15","2026-12-24"),undefined);
});

test("Домашняя страница и календарь делят запрос, поиск следующих пар не сбрасывает период",async()=>{
  let time=0, reads=0;
  const cache=createTimetable(async()=>({days:[],read:++reads}),()=>time);
  const current=()=>cache.read("1","2026-12-07","2026-12-20");
  const first=current();
  assert.equal(first,current());
  await first;
  await cache.read("1","2026-12-21","2027-01-11");
  assert.equal(current(),first);
  assert.equal((await cache.read("2","2026-12-07","2026-12-20")).read,3);
  time=30000;
  assert.equal((await current()).read,4);
  cache.clear();
  assert.equal((await current()).read,5);
});

test("Сбой предыдущей загрузки не удаляет свежую версию расписания",async()=>{
  const old=Promise.withResolvers<unknown>();
  let reads=0;
  const cache=createTimetable(async()=>++reads===1?old.promise:{days:[]});
  const read=()=>cache.read("1","2026-12-07","2026-12-20");
  const failed=read();
  cache.clear();
  const next=read();
  old.reject(new Error("offline"));
  await assert.rejects(failed,/offline/);
  assert.equal(read(),next);
  assert.equal(reads,2);
});
