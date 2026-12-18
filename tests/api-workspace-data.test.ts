import test from "node:test";
import assert from "node:assert/strict";
import { cellView, entriesView, groupsView, journalView, teachersView, timetableView } from "../api/workspace-data.mjs";
import { remainingWorks, availableSlots, topicsForCourse, courseInfo } from "../api/public/ktp-slots.js";
import { firstTeachingDay } from "../api/public/timetable.js";

test("КТП делит смешанную тему по типу и названию работы, сохраняя исходные номера и часы", () => {
  const names = ["ЛПР № 3", "Пр. №5", "ЛР-2", "ПР7", "П.Р. 3", "Практическая работа", "Лабораторное занятие",
    "Лабораторно-практическая работа", "ПЗ 4", "Л/р № 10"];
  const works = [...names.map(name => ({name})), ...["Practice", "Laboratory", "PracticalTraining", "PracticalWork"].map(type =>
    ({type, name: "Макет"})), {name: "ПР №4", type: "Lecture"}];
  const topics = journalView({students: [], lessons: [], workingProgram: {topics: [
    {name: "Введение", lessons:[{name:"Проект. Применение правил", id: 45, duration: 2}]},
    {name: "Слои", lessons: [...works, {name:"Правка цвета"}].map((w, i) => ({...w, id:i+1, duration:2}))},
    {name: "ЛПР №5", lessons: [{name:"Маски", id: 46, duration: 2}]},
  ]}}).workingProgram!.topics;
  const labs = topicsForCourse(topics, true);
  const common = topicsForCourse(topics, false);
  assert.deepEqual(labs.map(t => t.code), ["2","3"]);
  assert.equal(labs[0].lessons.length, works.length);
  assert.deepEqual(common.flatMap(t => t.lessons.map(w => w.name)), ["Проект. Применение правил","Правка цвета"]);
  assert.equal(topics[1].lessons.length, works.length + 1);
  const remaining = remainingWorks(labs, new Map([["1",2],["2",1]]));
  assert.deepEqual([remaining[0].key, remaining[0].remaining, remaining[0].code], ["2",1,"2"]);
  for (const name of ["Графика/2 подгр.", "Графика (2 подгруппа)", "Графика, подгруппа №2", "Графика 2-я подгр."]) {
    assert.equal(courseInfo({name}).number, 2);
  }
  assert.equal(courseInfo({name:"Графика 2"}).number, null);
  const [entry] = entriesView([{id:1, scheduleSubjects:[
    {name:"Дизайн", subgroup:{name:"2 подгруппа",students:["hidden"]}},
  ]}],true);
  assert.equal(courseInfo(entry.scheduleSubjects[0]).number, 2);
  assert.doesNotMatch(JSON.stringify(entry), /hidden/);
});

test("Расписание сохраняет связь с предметом, отбрасывая лишние данные", () => {
  const group = {id: 14, name: "Группа", notes: "hidden"};
  const subject = {id: 23, name: "Дизайн", editable: true, isAttendanceEditable: true, token: "hidden"};
  const teachers = teachersView({teachers: [{teacherId: 7, personName: {lastName:"Тестов", phone:"hidden"}, email:"hidden"}]});
  const groups = groupsView({studentGroups:[group]});
  const entries = entriesView({terms:[{id:2, startDate:"2026-09-01", subjects:[subject], private:"hidden"}]}, true);
  const schedule = timetableView({data: {days:[{date:"2026-12-10", lessons:[{
    ring:5,duration:2,startTime:"09:00", endTime:"10:30", lessons:[{studentGroup:group, scheduleSubject:subject,
      classroom:{name:"12", building:{name:"А", address:"hidden"}}, subgroup:{name:"2", students:["hidden"]}}],
  }]}]}});
  const pair = firstTeachingDay(schedule,"2026-12-10","2026-12-12").lessons[0].lessons[0];
  assert.equal(teachers[0].personName.lastName,"Тестов");
  assert.equal(pair.studentGroup.id, groups[0].id);
  assert.equal(pair.scheduleSubject.id, entries[0].scheduleSubjects[0].id);
  assert.equal(entries[0].scheduleSubjects[0].editable,true);
  assert.equal(pair.classroom.building.name,"А");
  assert.equal(pair.subgroup.name,"2");
  assert.equal(schedule.days[0].lessons[0].ring, 5);
  assert.equal(schedule.days[0].lessons[0].duration, 2);
  assert.doesNotMatch(JSON.stringify({teachers,groups,entries,schedule}),/hidden/);
});

test("Из общего состава периода передаются только имена и идентификаторы", () => {
  const [entry] = entriesView([{id: 4, students: [
    {id: 11, personName: {lastName: "Иванов", phone: "hidden"}, averageScore: 4},
    {id: 12, fullName: "Петров Пётр", email: "hidden", number: 5},
  ]}], false);
  assert.deepEqual(entry.students, [{id: 11, personName: {lastName: "Иванов"}}, {id: 12, fullName: "Петров Пётр"}]);
});

test("Журнал сохраняет выбор задания и КТП без передачи служебных полей", () => {
  const raw = {
    students:[{id:1,personName:{firstName:"Анна",email:"hidden"},startDate:null,averageScore:4.5}],
    lessons:[{id:8,date:"2026-12-10",duration:2,tasks:[{id:5,topic:"Цвет",notes:"hidden"}],
      markSets: {1:{marks:{5:{value:"Five",isRequired:true,author:"hidden"}},absenceType:"IsLate"}}},
      {date:"2026-12-12",scheduleLessonId:32,duration:2,tasks:[]}],
    workingProgram:{isApproved:true,teacher:"hidden",topics:[{name:"Тема",lessons:[{id:4,name:"Линии",duration:2}]}]},
  };
  const data = journalView({data:{gradebook:raw}});
  assert.equal(data.students[0].averageScore,4.5);
  assert.equal(data.lessons[0].tasks[0].topic,"Цвет");
  assert.equal(data.lessons[0].markSets[1].marks[5].value,"Five");
  assert.equal(data.lessons[0].markSets[1].absenceType,"IsLate");
  assert.equal(remainingWorks(data.workingProgram.topics,new Map())[0].name,"Линии");
  assert.ok(availableSlots(data.lessons,4).some(s => s.key === "pair/32"));
  assert.doesNotMatch(JSON.stringify(data),/hidden/);
  assert.throws(() => journalView({trace:"hidden"}));
});

test("Сверка скрытых полей зависит от содержимого, а не порядка ключей", () => {
  const first = cellView({marks:{2:{value:"Two",author:3}},absenceType:null});
  assert.deepEqual(first,cellView({absenceType:null,marks:{2:{author:3,value:"Two"}}}));
  assert.notDeepEqual(first,cellView({marks:{2:{value:"Two",author:4}},absenceType:null}));
});

test("Строковое ФИО и пустые списки журнала сохраняют совместимость с интерфейсом", () => {
  const data = journalView({students:[{id:1, personName:"Учебный студент"}],
    lessons:[{id:1, markSets:[], plannedLessons:[]}]});
  assert.equal(data.students[0].personName,"Учебный студент");
  assert.deepEqual(data.lessons[0].markSets,{});
  assert.deepEqual(data.lessons[0].plannedLessons,{});
  assert.equal(groupsView([{id:1,groupName:"Учебная группа"}])[0].groupName,"Учебная группа");
});
