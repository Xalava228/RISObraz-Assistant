import { confirmedWrite } from "./confirmed-write.mjs";
import { PortalError } from "./portal-client.mjs";
import { isDeepStrictEqual as equal } from "node:util";
import { availableSlots, day, courseInfo, isPractical, scheduledSubgroup } from "./public/ktp-slots.js";
const locks = new Set();
function one(list,id) {
  const found = (list || []).filter(x => x.id === id);
  if (found.length !== 1) throw new PortalError("Работа или занятие изменились. Обновите журнал.",409);
  return found[0];
}
// Some timetables put the subgroup only on the scheduled event. Confirm it for
// the target date, which can differ from the date used to open the journal.
async function verifyScheduleBranch(client, input, date) {
  const {teacher, number} = input.scheduleBranch;
  if (![teacher, number].every(n => Number.isSafeInteger(n) && n > 0) || !/^\d{4}-\d{2}-\d{2}$/.test(date))
    throw new PortalError("Проверьте подгруппу и дату занятия.",400);
  const data = await client.getTeacherTimetable(teacher, date, date);
  const days = data?.days || data?.data?.days || [];
  const matching = days.filter(d => String(d.date || d.day).slice(0,10) === date)
    .flatMap(d => d.lessons || []).flatMap(event => event?.lessons || [])
    .filter(row => (row?.studentGroup?.id ?? row?.studentGroupId ?? row?.group?.id) === input.group &&
      (row?.scheduleSubject?.id ?? row?.scheduleSubjectId ?? row?.subject?.id) === input.subject);
  if (!matching.length || !matching.every(row => scheduledSubgroup(row) === number))
    throw new PortalError("На эту дату подгруппа не подтверждена расписанием. Проверьте пару.",409);
}
export async function issueTopic(client, b, {includeJournal = false} = {}) {
  if (!b || ![b.group,b.entry,b.subject,b.activity,b.hours].every(x => Number.isSafeInteger(x) && x>0)) throw new PortalError("Проверьте занятие и часы.",400);
  const key = [b.entry,b.subject].join("/");
  if (locks.has(key)) throw new PortalError("Дождитесь сохранения темы.",409);
  locks.add(key);
  try {
    const term = one(await client.getGroupEntries(b.group),b.entry);
    const subject = one(term.scheduleSubjects,b.subject);
    if (subject.editable !== true) throw new PortalError("Выдача недоступна.",403);
    const read = () => client.getSubjectJournal(b.entry,b.subject);
    const journal = await read();
    if (journal.workingProgram?.isApproved !== true) throw new PortalError("Программа не утверждена.",409);
    const work = one(journal.workingProgram.topics.flatMap(x => x.lessons || []),b.activity);
    const course = courseInfo(subject);
    const topic = journal.workingProgram.topics.find(item => item.lessons?.includes(work));
    if ((course.name || course.number || b.scheduleBranch) && isPractical(work, topic) !== Boolean(course.number || b.scheduleBranch))
      throw new PortalError("Вид работы не соответствует журналу. Проверьте предмет и подгруппу.", 409);
    const slotKey = b.slotKey ?? ("lesson/" + b.lesson);
    const slot = availableSlots(journal.lessons,work.id).find(x=>x.key===slotKey);
    if (!slot) throw new PortalError("Пара уже заполнена, неоднозначна или изменилась. Обновите журнал.",409);
    const l = slot.l;
    if (b.scheduleBranch) await verifyScheduleBranch(client, b, day(l));
    const planned = l.plannedLessons ?? {};
    const hours = Object.values(planned);
    const issued = journal.lessons.reduce((sum,x) => sum + (x.plannedLessons?.[b.activity] ?? 0),0);
    if (!(/^\d{4}-\d{2}-\d{2}$/.test(b.deadline)) || b.deadline < String(l.date).slice(0,10) || work.name !== b.name || l.date !== b.date || l.name || !equal(planned,b.expected) ||
        !hours.every(x => Number.isFinite(x) && x >= 0) || !Number.isFinite(issued) ||
        !Number.isFinite(l.duration) || !Number.isFinite(work.duration) ||
        (planned[b.activity] ?? 0)>0 || issued !== b.issued || issued+b.hours > work.duration ||
        hours.reduce((s,n)=>s+n,0)+b.hours > l.duration) throw new PortalError("Изменились тема или доступные часы. Обновите журнал.",409);
    const payload = {date:l.date, duration:l.duration, type:l.type || work.type || "Lecture", scheduleLessonId:l.scheduleLessonId,
      plannedLessons:{...planned,[work.id]:b.hours},name:null,taskId:work.id,completionDate:b.deadline};
    return await confirmedWrite(
      () => l.id ? client.updateLesson(b.entry,b.subject,{...payload,id:l.id}) :
        client.createLesson(b.entry,b.subject,payload),
      async receipt => {
      const updated = await read();
      const list = updated.lessons;
      const candidates = list.filter(x=>x.id && day(x)===day(l) && (l.id ? x.id===l.id :
        (!receipt?.id || x.id===receipt.id) && (!l.scheduleLessonId || x.scheduleLessonId===l.scheduleLessonId) &&
        !journal.lessons.some(old=>old.id===x.id)));
      if (candidates.length===1 && equal(candidates[0].plannedLessons,payload.plannedLessons))
        return {verified:true, lessonId:candidates[0].id, ...(includeJournal ? {journal:updated} : {})};
      }, "Выдача не подтверждена. Проверьте журнал перед повтором."
    );
  } finally {locks.delete(key);}
}
