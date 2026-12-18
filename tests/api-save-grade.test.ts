import test from "node:test";
import assert from "node:assert/strict";
import { saveGrade } from "../api/save-grade.mjs";
import { addTask } from "../api/add-task.mjs";
import { issueTopic } from "../api/issue-topic.mjs";
import {availableSlots,suggestSlot} from "../api/public/ktp-slots.js";

function fixture() {
  const expected = {absenceType:"IsLate", absenceReason:"Отмечено", marks:{"20":{value:"Three",isRequired:true},"21":{value:"Four",isRequired:false}}};
  const body = {entry:1,subject:2,group:3,lesson:4,student:5,task:20,title:"Макет",date:"2026-10-12",value:"Five",expected};
  const lesson = {id:4,date:body.date,tasks:[{id:20,topic:"Макет"}],markSets:{5:structuredClone(expected)}};
  let writes = 0;
  const permission = {id:2,editable:true};
  const client = {
    async getGroupEntries() {return [{id:1,scheduleSubjects:[permission]}];},
    async getSubjectJournal() {return {students:[{id:5,startDate:"2026-09-01"}],lessons:[lesson]};},
    async setStudentMarks(entry:number,subject:number,id:number,student:number,data:typeof expected) {
      writes++;
      assert.deepEqual([entry,subject,id,student],[1,2,4,5]);
      lesson.markSets[5] = structuredClone(data);
    }
  };
  return {body,lesson,client,permission,writes:() => writes};
}
test("Одна оценка меняется с проверкой полного набора после записи", async () => {
  const f = fixture();
  assert.deepEqual(await saveGrade(f.client,f.body),{verified:true});
  const wanted = structuredClone(f.body.expected);
  wanted.marks["20"].value = "Five";
  assert.deepEqual(f.lesson.markSets[5], wanted);
  assert.equal(f.writes(),1);
});
test("После 6 ноября предлагается 12 ноября; два занятия в день требуют выбора",()=>{
  const old={id:1,date:"2026-11-06",duration:2,plannedLessons:{"29":2}};
  const next={date:"2026-11-12",duration:2,scheduleLessonId:312};
  const lessons=[next,old];
  assert.equal(suggestSlot(availableSlots(lessons,30),lessons,old.date)?.key,"pair/312");
  lessons.push({...next,scheduleLessonId:313});
  assert.equal(suggestSlot(availableSlots(lessons,30),lessons,old.date),null);
  assert.equal(availableSlots([next,{...next,id:15}],30).some(x=>x.key==="pair/312"),false);
  assert.equal(availableSlots([{...next,scheduleLessonId:0},{...next,scheduleLessonId:0}],30).length,0);
});
test("Пустая пара создаётся один раз; ответ проверяется по новой колонке",async()=>{
  const f=fixture(), l={date:"2026-11-12",duration:2,scheduleLessonId:312};
  let lessons:object[]=[l], calls=0;
  const client={...f.client,getSubjectJournal:async()=>structuredClone({lessons,workingProgram:{isApproved:true,topics:[{lessons:[{id:30,name:"Маски",duration:4,type:"Practical"}]}]}}),
    createLesson:async(_e:number,_s:number,body:object)=>{
      calls++;
      assert.deepEqual(body,{...l,type:"Practical",taskId:30,plannedLessons:{"30":2},completionDate:l.date,name:null});
      lessons=[{...body,id:71,tasks:[{id:82,topic:"Маски"}]}];return {id:71};
    }};
  const b={group:3,entry:1,subject:2,activity:30,hours:2,slotKey:"pair/312",lesson:0,name:"Маски",date:l.date,deadline:l.date,expected:{},issued:0};
  assert.deepEqual(await issueTopic(client,b),{verified:true,lessonId:71});
  await assert.rejects(issueTopic(client,b),{status:409});
  assert.equal(calls,1);
});
test("Сервер не выдаёт практику общей группе или лекцию подгруппе", async () => {
  for (const [subject, name] of [["Дизайн", "ПР №2"], ["Дизайн/1 подгр.", "Лекция"]]) {
    const client = {
      getGroupEntries: async () => [{id:1, scheduleSubjects:[{id:2, editable:true, name:subject}]}],
      getSubjectJournal: async () => ({lessons:[{id:4,date:"2026-11-12",duration:2}],workingProgram:{
        isApproved:true, topics:[{lessons:[{id:30, name, duration:2}]}]}}),
      updateLesson: async () => assert.fail("Нельзя менять чужой тип занятия"),
    };
    const payload = {group:3,entry:1,subject:2,activity:30,hours:2,lesson:4,name,date:"2026-11-12",
      deadline:"2026-11-12",expected:{},issued:0};
    await assert.rejects(issueTopic(client,payload), /Вид работы/);
  }
});
test("Подгруппа только в расписании проверяется на дату выдачи, смешанные пары не записываются", async () => {
  const date = "2026-11-12";
  const body = {group:3,entry:1,subject:2,activity:30,hours:2,lesson:4,name:"ЛПР №5",date,
    deadline:date,expected:{},issued:0,scheduleBranch:{teacher:9,number:2}};
  let numbers = [2,1], writes = 0;
  const lesson = {id:4,date,duration:2,plannedLessons:{}};
  const client = {
    getGroupEntries: async () => [{id:1,scheduleSubjects:[{id:2,editable:true,name:"Дизайн"}]}],
    getSubjectJournal: async () => structuredClone({lessons:[lesson],workingProgram:{
      isApproved:true, topics:[{lessons:[{id:30,name:body.name,duration:2}]}]}}),
    getTeacherTimetable: async (teacher:number,start:string,end:string) => {
      assert.deepEqual([teacher,start,end],[9,date,date]);
      return {days:[{date, lessons:[{lessons:numbers.map(n => ({
        studentGroup:{id:3},scheduleSubject:{id:2},subgroup:{name:String(n)},
      }))}]}]};
    },
    updateLesson: async (_entry:number,_subject:number,data:{plannedLessons:object}) => {
      writes++;
      lesson.plannedLessons = data.plannedLessons;
    },
  };
  await assert.rejects(issueTopic(client,body), /подгруппа не подтверждена/);
  assert.equal(writes,0);
  numbers = [2];
  assert.deepEqual(await issueTopic(client,body),{verified:true,lessonId:4});
  assert.equal(writes,1);
});
test("Конфликт, отсутствие права и смена задания останавливают запись", async () => {
  const f = fixture();
  f.permission.editable = false;
  await assert.rejects(saveGrade(f.client,f.body),{status:403});
  f.permission.editable = true;
  await assert.rejects(saveGrade(f.client,{...f.body,title:"Другая работа"}),{status:409});
  f.lesson.markSets[5].marks["21"].value = "Five";
  await assert.rejects(saveGrade(f.client,f.body),{status:409});
  assert.equal(f.writes(),0);
});
test("Неподтверждённая запись не повторяется автоматически", async () => {
  const f = fixture();
  let calls = 0;
  f.client.setStudentMarks = async () => { calls++; };
  await assert.rejects(saveGrade(f.client,f.body),/не подтверждено/);
  assert.equal(calls,1);
});
test("Посещаемость сохраняется отдельно от оценок даже без заданий",async()=>{
  const f=fixture();f.lesson.tasks=[];
  Object.assign(f.permission,{editable:false,isAttendanceEditable:true});
  await saveGrade(f.client,{...f.body,kind:"attendance",value:"SickLeave",reason:"",task:undefined});
  assert.equal(f.lesson.markSets[5].absenceType,"SickLeave");
  assert.deepEqual(f.lesson.markSets[5].marks,f.body.expected.marks);
});
test("Пропуск требует отдельных прав, повторная отметка возвращает журнал без записи",async()=>{
  const f = fixture();
  const input = {...f.body, kind:"attendance", value:"IsLate", reason:"Отмечено"};
  await assert.rejects(saveGrade(f.client, input), {status:403});
  Object.assign(f.permission, {isAttendanceEditable:true});
  const result = await saveGrade(f.client, input, {includeJournal:true});
  assert.deepEqual(result, {verified:true, journal:await f.client.getSubjectJournal()});
  await assert.rejects(saveGrade(f.client, {...input, value:"НБ"}), {status:400});
  await assert.rejects(saveGrade(f.client, {...input, expected:null}), {status:409});
  assert.equal(f.writes(),0);
});
test("При потере соседней оценки посещаемость не подтверждается и не отправляется повторно",async()=>{
  const f = fixture();
  Object.assign(f.permission, {isAttendanceEditable:true});
  const write = f.client.setStudentMarks;
  f.client.setStudentMarks = async (...args) => {
    await write(...args);
    f.lesson.markSets[5].marks[21].value = "Two";
  };
  await assert.rejects(saveGrade(f.client, {...f.body, kind:"attendance", value:"SickLeave", reason:""}), {status:502});
  assert.equal(f.writes(),1);
});
test("Снятие пропуска убирает комментарий, оценки и обязательность остаются",async()=>{
  const f = fixture();
  Object.assign(f.permission, {isAttendanceEditable:true});
  await saveGrade(f.client, {...f.body, kind:"attendance", value:null, reason:"Отмечено"});
  assert.deepEqual(f.lesson.markSets[5], {absenceType:null, absenceReason:null, marks:f.body.expected.marks});
  assert.equal(f.writes(),1);
});
test("Задание добавляется только на пустое занятие",async()=>{
  const f=fixture();f.lesson.tasks=[];
  const client={...f.client,addLessonTask:async()=>{const t={id:99,topic:"Работа"};f.lesson.tasks.push(t);return t;}};
  const b={...f.body,topic:"Работа"};
  assert.deepEqual(await addTask(client,b),{verified:true});
  await assert.rejects(addTask(client,b),{status:409});
});
test("Выдача КТП учитывает остаток часов и сохраняет ранее выданные работы",async()=>{
  const f=fixture(),lesson={...f.lesson,duration:2,plannedLessons:{"99":1}};
  const client={...f.client,getSubjectJournal:async()=>({lessons:[lesson],workingProgram:{isApproved:true,topics:[{lessons:[{id:30,name:"Макет",duration:2}]}]}}),
    updateLesson:async(_e:number,_s:number,l:typeof lesson)=>{lesson.plannedLessons=l.plannedLessons;}};
  const b={...f.body,activity:30,hours:2,expected:lesson.plannedLessons,name:"Макет",issued:0,deadline:f.body.date};
  await assert.rejects(issueTopic(client,b),{status:409});
  assert.deepEqual(await issueTopic(client,{...b,hours:1}),{verified:true,lessonId:4});
  assert.deepEqual(lesson.plannedLessons,{"99":1,"30":1});
});
test("Первая оценка подтверждается после потери ответа и задержки журнала",async()=>{
  const f=fixture();
  let reads=0, writes=0;
  const client={...f.client,getSubjectJournal:async()=>({
    students:[{id:5,startDate:null}],
    lessons:[{...f.lesson,markSets:{5: ++reads<3 ? {marks:null} : {marks:{20:{value:"Five",isRequired:false}},updated:true}}}]
  }),setStudentMarks:async(...args:unknown[])=>{
    writes++;
    assert.deepEqual(args[4],{marks:{20:{value:"Five",isRequired:false}},absenceType:null,absenceReason:null});
    throw Error("Ответ потерян");
  }};
  assert.deepEqual(await saveGrade(client,{...f.body,expected:{marks:null}}),{verified:true});
  assert.equal(writes,1);
});
test("Созданное задание подтверждается даже без идентификатора в ответе",async()=>{
  const f=fixture();f.lesson.tasks=[];
  let writes=0;
  const client={...f.client,addLessonTask:async()=>{writes++;f.lesson.tasks.push({id:42,topic:"Работа"});}};
  assert.deepEqual(await addTask(client,{...f.body,topic:"Работа"}),{verified:true});
  assert.equal(writes,1);
});
test("Два нажатия на одну ячейку не отправляют две записи",async()=>{
  const f=fixture();
  let release!:()=>void;
  let entered!:()=>void;
  const waiting=new Promise<void>(r=>{release=r});
  const started=new Promise<void>(r=>{entered=r});
  const original=f.client.setStudentMarks;
  f.client.setStudentMarks=async(...args)=>{entered();await waiting;await original(...args)};
  const first=saveGrade(f.client,f.body);
  try {
    await started;
    await assert.rejects(saveGrade(f.client,f.body),{status:409});
  } finally {release();}
  assert.deepEqual(await first,{verified:true});
  assert.equal(f.writes(),1);
});
test("КТП исключает завершённые работы и сохраняет остаток часов и номер темы",async()=>{
  const {remainingWorks}=await import("../api/public/ktp-slots.js");
  const items=remainingWorks([{sectionIndex:1,index:3,name:"Тема 8.2.3 Графика",lessons:[
    {id:1,name:"Завершено",duration:2},{id:2,name:"Макет",duration:4},{id:3,name:"Эскиз",duration:2}
  ]}],new Map([["1",2],["2",1]]));
  assert.deepEqual(items.map(item=>[item.name,item.remaining,item.code]),[["Макет",3,"1.3"],["Эскиз",2,"1.3"]]);
  assert.equal(items[0].heading,"Тема 8.2.3 Графика");
});
