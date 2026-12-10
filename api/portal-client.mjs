import { createHash } from "node:crypto";

const PORTAL_ORIGIN = "https://prof.obramur.ru";
const REQUEST_TIMEOUT_MS = 20_000;

export class PortalError extends Error {
  constructor(message, status = 502) {
    super(message);
    this.name = "PortalError";
    this.status = status;
  }
}

function splitSetCookieHeader(value) {
  if (!value) return [];
  return value.split(/,(?=\s*[^;,=\s]+=[^;,]*)/g);
}

export class PortalClient {
  #cookies = new Map();
  #authenticated = false;
  profile = null;

  get authenticated() {
    return this.#authenticated;
  }

  async login(login, password) {
    if (typeof login !== "string" || typeof password !== "string") {
      throw new PortalError("Введите логин и пароль.", 400);
    }

    const trimmedLogin = login.trim();
    if (!trimmedLogin || !password || trimmedLogin.length > 300 || password.length > 2_000) {
      throw new PortalError("Проверьте логин и пароль.", 400);
    }

    const encodedPassword = createHash("sha256")
      .update(password, "utf8")
      .digest("base64");
    try {
      const user = await this.#request("/services/security/login", {
        method: "POST",
        referer: "/security/",
        body: JSON.stringify({
          login: trimmedLogin,
          password: encodedPassword,
          isRemember: false,
        }),
        allowUnauthenticated: true,
      });
      const tenant = user?.tenants?.[user.tenantName];
      const person = [tenant, tenant?.employee, tenant?.person, tenant?.user, user?.person, user].find(x => x?.lastName && x?.firstName);
      this.profile = {
        key: createHash("sha256").update(JSON.stringify([user?.tenantName || "", trimmedLogin.toLowerCase()])).digest("hex"),
        name: person ? [person.lastName,person.firstName,person.middleName].filter(Boolean).join(" ") :
          [tenant?.fullName, tenant?.userName, user?.fullName, trimmedLogin].find(x => typeof x === "string" && x.trim()),
      };
    } catch (error) {
      this.#cookies.clear();
      throw error;
    }

    // The portal's own frontend checks this cookie to decide whether a user is signed in.
    if (!this.#cookies.has("UID")) {
      this.#cookies.clear();
      throw new PortalError(
        "Портал не подтвердил вход. Проверьте данные или войдите через предусмотренный порталом способ.",
        401,
      );
    }

    this.#authenticated = true;
    return { authenticated: true };
  }

  async logout() {
    if (this.#authenticated) {
      try {
        await this.#request("/services/security/logout", {
          method: "DELETE",
          referer: "/security/",
        });
      } finally {
        this.#cookies.clear();
        this.#authenticated = false;
      }
      return;
    }
    this.#cookies.clear();
  }

  getGradebookSettings() {
    return this.#get("/services/journal/gradebook/settings");
  }

  getGradebookGroups() {
    return this.#get("/services/journal/gradebook/student-groups");
  }

  getScheduleTeachers() {
    return this.#get("/services/schedule/timetable/teachers", "/schedule/");
  }

  getTeacherTimetable(teacherId, dayFrom, dayTo) {
    const query = new URLSearchParams({ id: String(teacherId), type: "teacher" });
    return this.#request(
      `/services/schedule/timetable/${dayFrom}/${dayTo}?${query}`,
      { method: "GET", referer: "/schedule/" },
    );
  }

  getGroupEntries(groupId) {
    return this.#get(`/services/journal/gradebook/${groupId}/entries`);
  }

  getSubjectJournal(entryId, subjectId) {
    return this.#get(
      `/services/journal/gradebook/${entryId}/subjects/${subjectId}`,
    );
  }

  addLessonTask(entry,subject,lesson,topic,date) {
    const body = new FormData();
    for (const [k,v] of Object.entries({topic,type:"Lesson",completionDate:date,marks:"{}"})) body.append(k,v);
    return this.#request(`/services/journal/gradebook/${entry}/subjects/${subject}/lessons/${lesson}/tasks`,{method:"POST",body});
  }

  createLesson(entry,subject,payload) {
    if (!this.#authenticated) throw new PortalError("Войдите снова.",401);
    return this.#request(`/services/journal/gradebook/${entry}/subjects/${subject}/lessons`,{method:"POST",body:JSON.stringify(payload)});
  }

  updateLesson(entry,subject,payload) {
    if (!this.#authenticated) throw new PortalError("Войдите снова.",401);
    return this.#request(`/services/journal/gradebook/${entry}/subjects/${subject}/lessons/${payload.id}`,{method:"PUT",body:JSON.stringify(payload)});
  }

  setStudentMarks(entry, subject, lesson, student, payload) {
    if (!this.#authenticated) throw new PortalError("Войдите снова.", 401);
    return this.#request(`/services/journal/gradebook/${entry}/subjects/${subject}/lessons/${lesson}/students/${student}`, {
      method: "PUT", referer: "/journal/", body: JSON.stringify(payload),
    });
  }

  async #get(path, referer = "/journal/") {
    if (!this.#authenticated) {
      throw new PortalError("Сессия портала закончилась. Войдите снова.", 401);
    }
    return this.#request(path, { method: "GET", referer });
  }

  async #request(path, options) {
    const url = new URL(path, PORTAL_ORIGIN);
    if (url.origin !== PORTAL_ORIGIN || !url.pathname.startsWith("/services/")) {
      throw new PortalError("Запрещённый адрес запроса.", 400);
    }

    const headers = new Headers({
      Accept: "application/json, text/plain, */*",
      Origin: PORTAL_ORIGIN,
      Referer: new URL(options.referer || "/journal/", PORTAL_ORIGIN).href,
      "X-Requested-With": "XMLHttpRequest",
    });
    if (options.body !== undefined && !(options.body instanceof FormData)) {
      headers.set("Content-Type", "application/json;charset=utf-8");
    }
    if (this.#cookies.size) {
      headers.set(
        "Cookie",
        [...this.#cookies].map(([name, value]) => `${name}=${value}`).join("; "),
      );
    }

    let response;
    try {
      response = await fetch(url, {
        method: options.method,
        headers,
        body: options.body,
        redirect: "manual",
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
    } catch {
      throw new PortalError("Не удалось связаться с порталом RISОбраз.", 502);
    }

    this.#rememberCookies(response.headers);
    const raw = await response.text();
    let data = null;
    if (raw) {
      try {
        data = JSON.parse(raw);
      } catch {
        if (response.ok) {
          throw new PortalError(
            "Портал вернул неожиданный ответ. Проверьте способ входа или срок сессии.",
            502,
          );
        }
      }
    }

    if (!response.ok) {
      const redirectedToLogin = response.status >= 300 && response.status < 400;
      const unauthenticated = response.status === 401 || redirectedToLogin;
      if (unauthenticated && !options.allowUnauthenticated) {
        this.#cookies.clear();
        this.#authenticated = false;
      }
      const status = unauthenticated
        ? 401
        : response.status === 403
          ? 403
          : 502;
      throw new PortalError(
        options.allowUnauthenticated
          ? "Портал не принял вход. Проверьте логин, пароль и способ авторизации."
          : "Портал отклонил запрос. Возможно, сессия закончилась или у учётной записи нет доступа.",
        status,
      );
    }

    return data;
  }

  #rememberCookies(headers) {
    const cookieLines =
      typeof headers.getSetCookie === "function"
        ? headers.getSetCookie()
        : splitSetCookieHeader(headers.get("set-cookie"));

    for (const line of cookieLines) {
      const [pair, ...attributes] = line.split(";");
      const separator = pair.indexOf("=");
      if (separator <= 0) continue;
      const name = pair.slice(0, separator).trim();
      const value = pair.slice(separator + 1).trim();
      const expiresImmediately = attributes.some((attribute) => {
        const maxAge = attribute.match(/^\s*max-age\s*=\s*(-?\d+)\s*$/i);
        return maxAge ? Number(maxAge[1]) <= 0 : false;
      });
      if (expiresImmediately || !value) this.#cookies.delete(name);
      else this.#cookies.set(name, value);
    }
  }
}
