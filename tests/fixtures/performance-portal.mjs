// Preload only in the benchmark's child process. No requests leave this fixture.
import { setTimeout as wait } from "node:timers/promises";
const date = "2026-12-11";
const group = {id: 3, name: "Учебная группа"};
const teacher = {id: 4, name: "Тестовый Преподаватель"};
const subject = {id: 2, name: "Графика", editable: true, isAttendanceEditable: true};
const students = Array.from({length: 32}, (_, i) => ({id: i + 1, name: "Студент " + (i + 1), startDate: null}));
const lessons = Array.from({length: 54}, (_, i) => ({
  id: i+1, duration: 2, date: new Date(Date.UTC(2026, 11, 11 - (53-i)*2)).toISOString().slice(0,10),
  tasks: [{id: 100+i, topic: "Задание " + i}],
  plannedLessons: {[i+1]:2},
  markSets: Object.fromEntries(students.filter(s => (i + s.id) % 4 !== 0 && i < 53).map(s =>
    [s.id, {marks:{[100+i]:{value:["Two","Three","Four","Five"][(i*s.id)%4],isRequired:false}},
      absenceType:null, absenceReason:null, metadata:{row:s.id, lesson:i}}])),
}));
const topics = Array.from({length: 120}, (_, i) => ({name:"Тема " + (i+1), lessons:[
  {id:i+1,name:"Создание и редактирование графических объектов " + (i+1),duration:2,type:"Lecture"},
]}));
const journal = {students, lessons, workingProgram:{isApproved:true, topics}};
const delay = Number(process.env.BENCH_DELAY ?? 160);
globalThis.fetch = async (url, init) => {
  const path = new URL(url).pathname;
  const kind = path.endsWith("/entries") ? "entries" : path.endsWith("/subjects/2") ? "journal" :
    path.includes("/timetable/") ? "schedule" : "other";
  process.send?.(kind);
  await wait(delay);
  if (path === "/services/security/login")
    return Response.json({fullName:teacher.name, role:"Teacher"},{headers:{"set-cookie":"UID=fixture; Path=/"}});
  if (path.endsWith("/security/logout")) return new Response(null,{status:204});
  if (path.endsWith("/timetable/teachers")) return Response.json([teacher]);
  if (path.includes("/timetable/")) return Response.json({days:[{date,lessons:[{
    startTime:"09:20",endTime:"10:30",ring:3,duration:2,lessons:[{studentGroup:group,scheduleSubject:subject}],
  }]}]});
  if (path.endsWith("/student-groups")) return Response.json([group]);
  if (path.endsWith("/3/entries")) return Response.json([{
    id:1,startDate:"2026-09-01",endDate:"2026-12-31",students,scheduleSubjects:[subject],
  }]);
  if (path.endsWith("/1/subjects/2")) return Response.json(journal);
  throw Error("Unexpected route in performance fixture");
};
