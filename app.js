/* Easy Fahrstundenplaner – Web-App für Fahrlehrer (Admin) und Fahrschüler */
"use strict";

const cfg = window.FSP_CONFIG || {};
const app = document.getElementById("app");
const userbox = document.getElementById("userbox");
const modal = document.getElementById("modal");
const modalBody = document.getElementById("modal-body");

const state = {
  session: null,
  profile: null,
  settings: { default_duration: 90 },
  tab: "calendar",
  weekStart: startOfWeek(new Date()),
};

let sb = null;

/* ---------------- Hilfsfunktionen ---------------- */

// Kleiner DOM-Baukasten: Text wird immer als Text eingefügt (kein HTML) → sicher gegen Einschleusen.
// Uhrzeit-Felder als Tippfeld: Zahlen eintippen, die App setzt den Doppelpunkt (1405 → 14:05, 930 → 09:30, 9 → 09:00)
function normTime(raw, final) {
  const s = String(raw || "").trim().replace(/\s*uhr$/i, "").replace(/[.,h ]/g, ":");
  let h, m, mm;
  if ((mm = s.match(/^(\d{1,2}):(\d{1,2})$/))) { h = +mm[1]; m = +mm[2]; if (mm[2].length === 1 && !final) return null; }
  else if (/^\d{3,4}$/.test(s)) { h = +s.slice(0, -2); m = +s.slice(-2); }
  else if (final && /^\d{1,2}$/.test(s)) { h = +s; m = 0; }
  else return null;
  if (h > 23 || m > 59) return null;
  return String(h).padStart(2, "0") + ":" + String(m).padStart(2, "0");
}
function smartTime(inp) {
  if (inp.dataset.smart) return;
  inp.dataset.smart = "1";
  const v = inp.value;
  inp.type = "text"; inp.inputMode = "numeric"; inp.autocomplete = "off"; inp.maxLength = 8;
  inp.placeholder = "z. B. 1405"; inp.classList.add("time-text"); inp.value = v;
  let busyNorm = false;
  const apply = (final) => {
    if (busyNorm) return;
    const n = normTime(inp.value, final);
    if (n && n !== inp.value) { busyNorm = true; inp.value = n; inp.dispatchEvent(new Event("input", { bubbles: true })); inp.dispatchEvent(new Event("change", { bubbles: true })); busyNorm = false; }
    inp.classList.toggle("bad-time", final && !!inp.value && !n && !/^\d\d:\d\d$/.test(inp.value));
  };
  // Uhrzeit ist schon vollständig (z. B. 14:05) und es kommt noch eine Ziffer → von vorne neu beginnen
  const restart = (digit) => { inp.value = digit; inp.setSelectionRange(1, 1); inp.dispatchEvent(new Event("input", { bubbles: true })); };
  inp.addEventListener("beforeinput", (e) => {
    if (e.inputType !== "insertText" || !/^\d$/.test(e.data || "")) return;
    const full = /^\d{1,2}:\d{2}$/.test(inp.value) || /^\d{4}$/.test(inp.value);
    const nothingSelected = inp.selectionStart === inp.selectionEnd;
    if (full && nothingSelected) { e.preventDefault(); restart(e.data); }
  });
  inp.addEventListener("input", () => {
    if (/^\d{1,2}:\d{2}\d$/.test(inp.value) || /^\d{5}$/.test(inp.value)) return restart(inp.value.slice(-1));   // falls „beforeinput“ fehlt
    if (/^\d{4}$/.test(inp.value) || /^\d{1,2}[:.,]\d{2}$/.test(inp.value)) apply(false);
  });
  inp.addEventListener("blur", () => apply(true));
  inp.addEventListener("keydown", (e) => { if (e.key === "Enter") apply(true); });
  inp.addEventListener("focus", () => setTimeout(() => inp.select(), 0));
}
new MutationObserver((list) => {
  for (const m of list) m.addedNodes.forEach((n) => {
    if (n.nodeType !== 1) return;
    if (n.matches && n.matches('input[type="time"]')) smartTime(n);
    n.querySelectorAll && n.querySelectorAll('input[type="time"]').forEach(smartTime);
  });
}).observe(document.documentElement, { childList: true, subtree: true });

function el(tag, attrs, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === null || v === undefined || v === false) continue;
    if (k.startsWith("on") && typeof v === "function") node.addEventListener(k.slice(2), v);
    else if (k === "class") node.className = v;
    else if (k === "value") node.value = v;
    else if (v === true) node.setAttribute(k, "");
    else node.setAttribute(k, v);
  }
  for (const c of children.flat(Infinity)) {
    if (c === null || c === undefined || c === false) continue;
    node.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  return node;
}

function toast(msg, isError) {
  const t = document.getElementById("toast");
  t.textContent = isError ? msg : msg.replace(/^[✓✔]\s*/, "");   // das Häkchen setzt das Design
  t.className = "toast" + (isError ? " error" : " ok");
  t.hidden = false;
  // Offene Fenster (Dialoge) liegen sonst VOR der Meldung → in die oberste Schicht holen
  try { t.setAttribute("popover", "manual"); if (t.matches(":popover-open")) t.hidePopover(); t.showPopover(); } catch { /* ältere Browser */ }
  if (!isError) { toast._ok = Date.now(); scheduleBackup(); }   // merkt sich: gerade wurde etwas erfolgreich gespeichert
  t.onclick = () => { try { if (t.matches(":popover-open")) t.hidePopover(); } catch { /* egal */ } t.hidden = true; };
  clearTimeout(toast._t);
  toast._t = setTimeout(() => { try { if (t.matches(":popover-open")) t.hidePopover(); } catch { /* egal */ } t.hidden = true; }, isError ? 9000 : 2000);
}

// ☁️ Automatische Sicherung nach Änderungen: gebündelt ca. 30 Sek. nach der letzten Änderung (beim Verlassen der App sofort)
let backupTimer = null;
function scheduleBackup() {
  try { if (!state.profile || state.profile.role !== "teacher" || state.readonly || !feat("auto_backup")) return; } catch { return; }
  clearTimeout(backupTimer);
  backupTimer = setTimeout(runBackup, 30000);
}
async function runBackup() {
  if (!backupTimer) return;
  clearTimeout(backupTimer); backupTimer = null;
  try { const { error } = await sb.rpc("backup_after_change"); if (!error) state.lastChangeBackup = Date.now(); } catch { /* nächste Änderung versucht es wieder */ }
}
document.addEventListener("visibilitychange", () => { if (document.visibilityState === "hidden" && backupTimer) runBackup(); });

// Meldung mit „↩️ Rückgängig“ (ein paar Sekunden lang)
function undoToast(msg, onUndo) {
  const t = document.getElementById("toast");
  const btn = el("button", { type: "button", class: "toast-undo" }, "↩️ Rückgängig");
  t.replaceChildren(el("span", {}, msg.replace(/^[✓✔]\s*/, "")), btn);
  t.className = "toast ok";
  t.hidden = false;
  toast._ok = Date.now();   // sonst überschreibt „Erledigt“ die Meldung
  try { t.setAttribute("popover", "manual"); if (t.matches(":popover-open")) t.hidePopover(); t.showPopover(); } catch { /* ältere Browser */ }
  const hide = () => { try { if (t.matches(":popover-open")) t.hidePopover(); } catch { /* egal */ } t.hidden = true; };
  t.onclick = hide;
  btn.onclick = (ev) => { ev.stopPropagation(); hide(); onUndo(); };
  clearTimeout(toast._t);
  toast._t = setTimeout(hide, 7000);
}
// Erfolgsmeldung mit einem Knopf (z. B. „💬 WhatsApp“) – verschwindet nach ein paar Sekunden von selbst
function actionToast(msg, label, onAction) {
  const t = document.getElementById("toast");
  const btn = el("button", { type: "button", class: "toast-undo" }, label);
  t.replaceChildren(el("span", {}, msg.replace(/^[✓✔]\s*/, "")), btn);
  t.className = "toast ok";
  t.hidden = false;
  toast._ok = Date.now();
  scheduleBackup();
  try { t.setAttribute("popover", "manual"); if (t.matches(":popover-open")) t.hidePopover(); t.showPopover(); } catch { /* ältere Browser */ }
  const hide = () => { try { if (t.matches(":popover-open")) t.hidePopover(); } catch { /* egal */ } t.hidden = true; };
  t.onclick = hide;
  btn.onclick = (ev) => { ev.stopPropagation(); hide(); onAction(); };
  clearTimeout(toast._t);
  toast._t = setTimeout(hide, 8000);
}
// Löschen mit Rückgängig: Zeile vorher merken, bei „Rückgängig“ wieder einfügen
async function deleteWithUndo(table, id, msg) {
  let row = null;
  if (feat("undo")) { const r = await sb.from(table).select("*").eq("id", id).maybeSingle(); row = r.data || null; }
  const { error } = await sb.from(table).delete().eq("id", id);
  if (error) throw error;
  if (!row) return toast(msg);
  undoToast(msg, async () => {
    const { error: e2 } = await sb.from(table).insert(row);
    if (e2) return fail(e2);
    toast("↩️ Wiederhergestellt."); render();
  });
}
// Antwort-Bausteine unter einem Hinweis-Feld an Schüler/innen (antippen = Text anhängen)
const REPLY_CHIPS = ["Passt 👍", "Kannst du bitte 10 Min. später kommen?", "Kannst du bitte 15 Min. später kommen?", "Ich verspäte mich ca. 5 Min.", "Ich verspäte mich ca. 10 Min.", "Bitte 10 Min. früher da sein.", "Treffpunkt wie immer.", "Bitte Brille mitbringen.", "Ich hole dich ab.", "Leider schon vergeben – ich melde mich."];
function replyChips(ta, tries = 0) {
  if (!feat("reply_chips") || !isAdmin()) return ta;
  if (!ta.isConnected) { if (tries < 20) setTimeout(() => replyChips(ta, tries + 1), 50); return ta; }
  if (ta.nextElementSibling && ta.nextElementSibling.classList.contains("reply-chips")) return ta;
  ta.after(el("div", { class: "reply-chips" }, REPLY_CHIPS.map((c) => el("button", { type: "button", class: "chip", onclick: () => {
    ta.value = (ta.value.trim() ? ta.value.trim() + " " : "") + c; ta.dispatchEvent(new Event("input")); ta.focus();
  } }, c))));
  return ta;
}
// ===== Nach der Fahrstunde: Technik, Grundfahraufgaben, Bewertung (Fahrlehrer/in) =====
const TECH_TOPICS = [["t01", "Motorraum"], ["t02", "Beleuchtung innen (einschalten)"], ["t03", "Beleuchtung außen"], ["t04", "Reifen"]];
const GFA_TOPICS = [["f01", "Rückwärts um eine Ecke"], ["f02", "Rückwärts längs einparken"], ["f03", "Rückwärts quer einparken"],
  ["f04", "Vorwärts quer einparken"], ["f05", "Umkehren (Wenden)"], ["f06", "Gefahrbremsung"]];
const PARK_TOPICS = ["f02", "f03", "f04"];
const TOPIC_NAME = Object.fromEntries(TECH_TOPICS.concat(GFA_TOPICS));
const RATINGS = [[1, "👍", "Sehr gut"], [0, "👌", "Mittel"], [-1, "👎", "Schwierig"]];
const RATING_ICON = { 1: "👍", 0: "👌", "-1": "👎" };
const TRAITS = ["hat Spaß gemacht", "selbstsicher", "konzentriert", "entspannt", "motiviert", "macht Fortschritte",
  "unsicher", "angespannt", "gestresst", "unkonzentriert", "verwirrt", "überfordert", "müde", "zu schnell", "zu zögerlich"];
// „Daran müssen wir noch arbeiten“ – wird bei den Eigenschaften mit „🛠 “ gespeichert
const WORK_ON = ["Fahrzeugbedienung", "Verkehrsbeobachtung", "Vorfahrt", "Links abbiegen an großen Kreuzungen", "Abknickende Vorfahrtstraße",
  "Geschwindigkeit anpassen", "Fahrstreifenwechsel", "Kreisverkehr", "Abstand halten"];
const WORK_PREFIX = "🛠 ";
const HEX_SVG = '<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path fill-rule="evenodd" fill="currentColor" d="M12 1.8l8.9 5.1v10.2L12 22.2l-8.9-5.1V6.9zM12 8.2l-3.3 1.9v3.8l3.3 1.9 3.3-1.9v-3.8z"/></svg>';
function hexIcon() { const x = el("span", { class: "hex-icon", title: "Technik besprochen" }); x.innerHTML = HEX_SVG; return x; }
// Kleine Symbole: 🔧-Sechskantschlüssel = Technik, P = Einparken
function topicIcons(list) {
  const l = list || [];
  const t = l.some((x) => /^t\d/.test(x)), pk = l.some((x) => PARK_TOPICS.includes(x));
  if (!t && !pk) return null;
  return el("span", { class: "topic-icons" }, t ? hexIcon() : null, pk ? el("span", { class: "park-badge", title: "Einparken geübt" }, "P") : null);
}
const topicsText = (list) => {
  const l = list || [];
  const tech = TECH_TOPICS.filter(([k]) => l.includes(k)).map(([, n]) => n), gfa = GFA_TOPICS.filter(([k]) => l.includes(k)).map(([, n]) => n);
  return [tech.length ? "Technik: " + tech.join(", ") : "", gfa.length ? "Grundfahraufgaben: " + gfa.join(", ") : ""].filter(Boolean);
};
const reviewText = (r) => {
  if (!r) return "";
  const tr = r.traits || [], work = tr.filter((t) => t.startsWith(WORK_PREFIX)).map((t) => t.slice(WORK_PREFIX.length)), other = tr.filter((t) => !t.startsWith(WORK_PREFIX));
  return [r.rating != null ? `${RATING_ICON[r.rating]} ${RATINGS.find((x) => x[0] === r.rating)[2]}` : "", other.join(", "), work.length ? "🛠 Noch üben: " + work.join(", ") : ""].filter(Boolean).join(" · ");
};
// Bereich „Nach der Fahrstunde“ – b = Buchung (App-Schüler/in). save() speichert alles.
function afterLessonBox(b) {
  const fT = feat("lesson_tech"), fG = feat("lesson_gfa"), fR = feat("teacher_review");
  if (!fT && !fG && !fR) return null;
  const chosen = new Set(b.lesson_topics || []);
  let rating = null; const traits = new Set(); let hadReview = false;
  const chip = (on, text, toggle) => { const x = el("button", { type: "button", class: "chip" + (on ? " on" : "") }, text);
    x.onclick = () => { x.classList.toggle("on", toggle()); }; return x; };
  const topicChips = (list) => el("div", { class: "reply-chips" }, list.map(([k, n]) => chip(chosen.has(k), n, () => (chosen.has(k) ? (chosen.delete(k), false) : (chosen.add(k), true)))));
  const ratingRow = el("div", { class: "reply-chips" });
  const paintRating = () => ratingRow.replaceChildren(...RATINGS.map(([v, ic, t]) => { const x = el("button", { type: "button", class: "chip rate" + (rating === v ? " on" : "") }, `${ic} ${t}`);
    x.onclick = () => { rating = rating === v ? null : v; paintRating(); }; return x; }));
  paintRating();
  const traitRow = el("div", { class: "reply-chips" }), workRow = el("div", { class: "reply-chips" });
  const tog = (t) => () => (traits.has(t) ? (traits.delete(t), false) : (traits.add(t), true));
  const paintTraits = () => {
    traitRow.replaceChildren(...TRAITS.map((t) => chip(traits.has(t), t, tog(t))));
    workRow.replaceChildren(...WORK_ON.map((w) => chip(traits.has(WORK_PREFIX + w), w, tog(WORK_PREFIX + w))));
  };
  paintTraits();
  if (b.id && fR) sb.from("lesson_reviews").select("rating,traits").eq("booking_id", b.id).maybeSingle().then(({ data }) => {
    if (!data) return; hadReview = true; rating = data.rating; (data.traits || []).forEach((t) => traits.add(t)); paintRating(); paintTraits();
  });
  // Technik und Einparken immer sichtbar zum Ankreuzen; Bewertung freiwillig zum Aufklappen
  const review = fR ? el("details", { class: "fold al-review", open: b.actual_minutes != null },
    el("summary", {}, "⭐ Fahrstunde bewerten (freiwillig)"),
    el("div", { class: "al-sec" }, el("b", {}, "⭐ Deine Bewertung"), ratingRow),
    el("div", { class: "al-sec" }, el("b", {}, "🧠 Wie war der/die Schüler/in?"), traitRow),
    el("div", { class: "al-sec" }, el("b", {}, "🛠 Daran müssen wir noch arbeiten"), workRow),
    el("p", { class: "small muted", style: "margin:4px 0 0" }, feat("review_to_student")
      ? "Der/die Schüler/in sieht deine Bewertung immer aufbauend formuliert (z. B. „unsicher“ → „Sicherheit kommt mit jeder Fahrstunde“). 👎 und die echten Worte siehst nur du."
      : "Nur du siehst die Bewertung."),
    // Auch später (schon abgehakte Fahrstunde): Bewertung allein speichern
    (() => { const sv = el("button", { type: "button", class: "btn small ok" }, "💾 Bewertung speichern");
      sv.onclick = () => busy(sv, async () => { await save(); toast("⭐ Bewertung gespeichert."); state.renderOnClose = true; });
      return el("div", { class: "actions", style: "margin:6px 0 0" }, sv); })()) : null;
  const node = el("div", { class: "after-lesson" },
    fT ? el("div", { class: "al-sec" }, el("b", {}, "🔧 Technik besprochen?"), topicChips(TECH_TOPICS)) : null,
    fG ? el("div", { class: "al-sec" }, el("b", {}, "🅿️ Einparken / Grundfahraufgaben?"), topicChips(GFA_TOPICS)) : null,
    fT || fG ? el("p", { class: "small muted", style: "margin:4px 0 0" }, "Antippen = gemacht. Wird im Ausbildungsstand als „eingeführt“ markiert.") : null,
    review);
  if (b.id && fR) sb.from("lesson_reviews").select("rating,traits").eq("booking_id", b.id).maybeSingle().then(({ data }) => { if (data && review) review.open = true; });
  async function save() {
    const topics = [...chosen];
    const { error } = await sb.from("bookings").update({ lesson_topics: topics.length ? topics : null }).eq("id", b.id);
    if (error) throw error;
    b.lesson_topics = topics;
    const sid = b.student_id;
    if (sid && topics.length) {
      const { error: e2 } = await sb.from("training_progress").upsert(topics.map((t) => ({ student_id: sid, topic_id: t, level: 1, updated_at: new Date().toISOString() })),
        { onConflict: "student_id,topic_id", ignoreDuplicates: true });
      if (e2) console.warn(e2);
    }
    if (!fR) return;
    if (rating !== null || traits.size) {
      const { error: e3 } = await sb.from("lesson_reviews").upsert({ booking_id: b.id, teacher_id: state.profile.id, student_id: sid || null, rating, traits: traits.size ? [...traits] : null, updated_at: new Date().toISOString() });
      if (e3) throw e3;
    } else if (hadReview) await sb.from("lesson_reviews").delete().eq("booking_id", b.id);
  }
  return { node, save };
}
// Nach dem Abhaken: Schüler/in freundlich an die (freiwillige) Selbsteinschätzung erinnern
const tickPush = (id) => { if (id && feat("feedback") && feat("reflect_push")) pushNotify("booking", id, "reflect"); };
// Selbsteinschätzung der Schüler/in zu einer Fahrstunde (für den Fahrlehrer), mit Vergleich zur eigenen Bewertung
function reflectionNote(b) {
  if (!feat("feedback") || !b || !b.id || b.actual_minutes === null || b.actual_minutes === undefined) return null;
  const box = el("div", { class: "note refl-note", hidden: true });
  Promise.all([sb.from("student_reflections").select("*").eq("booking_id", b.id).maybeSingle(),
    sb.from("lesson_reviews").select("rating").eq("booking_id", b.id).maybeSingle()]).then(([r, rv]) => {
    const x = r.data; if (!x) return;
    const parts = [x.feeling != null ? `${FEEL_ICON[x.feeling]} ${FEELINGS.find((f) => f[0] === x.feeling)[2]}` : "", (x.feelings || []).join(", ")].filter(Boolean).join(" · ");
    const mine = rv.data ? rv.data.rating : null;
    const differs = mine != null && x.feeling != null && Math.abs(mine - x.feeling) >= 2;
    box.replaceChildren(el("b", {}, "🙋 Selbsteinschätzung: "), parts || "–",
      (x.hard || []).length ? el("div", { class: "small" }, "Schwierig: " + x.hard.join(", ")) : null,
      (x.wish || []).length ? el("div", { class: "small" }, "Möchte üben: " + x.wish.join(", ")) : null,
      x.note ? el("div", { class: "small" }, "„" + x.note + "“") : null,
      differs ? el("div", { class: "small", style: "color:#b45309;margin-top:4px" }, "⚠️ Ihr habt die Fahrstunde unterschiedlich erlebt – kurz ansprechen?") : null);
    box.hidden = false;
  });
  return box;
}
// Schüler-Karte: Verlauf der Selbsteinschätzungen (älteste links)
function feelHistory(st) {
  if (!feat("feedback")) return null;
  const box = el("div", { class: "note", hidden: true });
  sb.from("student_reflections").select("feeling,updated_at,hard").eq("student_id", st.id).order("updated_at", { ascending: false }).limit(8).then(({ data }) => {
    const list = (data || []).filter((x) => x.feeling != null).reverse();
    if (!list.length) return;
    const hard = [...new Set((data || []).flatMap((x) => x.hard || []))].slice(0, 5);
    box.replaceChildren(el("b", {}, "🙋 Gefühl in den letzten Fahrstunden: "),
      ...list.map((x) => el("span", { title: fmtDay(x.updated_at), style: "font-size:18px;margin-right:2px" }, FEEL_ICON[x.feeling])),
      hard.length ? el("div", { class: "small" }, "Fand zuletzt schwierig: " + hard.join(", ")) : null);
    box.hidden = false;
  });
  return box;
}
// Vor einer Fahrstunde: wie war die letzte? (eigene Bewertung, damit man darauf aufbauen kann)
function lastReviewNote(b) {
  if (!feat("teacher_review") || !b || !b.student_id || b.actual_minutes !== null || b.status !== "confirmed") return null;
  const box = el("div", { class: "note", hidden: true });
  sb.from("lesson_reviews").select("rating,traits,updated_at,booking_id").eq("student_id", b.student_id).neq("booking_id", b.id)
    .order("updated_at", { ascending: false }).limit(1).then(({ data }) => {
      const r = (data || [])[0]; if (!r || !reviewText(r)) return;
      box.replaceChildren(el("b", {}, "🧠 Letzte Fahrstunde: "), reviewText(r)); box.hidden = false;
    });
  return box;
}
// „Ausbildungsstand eingeben und abhaken“: Ausbildung öffnen, ankreuzen, unten abhaken
async function openTrainingTick(b, studentId, minutes, type, box, after) {
  const view = await trainingView({ id: studentId }, true, null);
  const tick = el("button", { class: "btn ok inst-big" }, `✓ Fahrstunde abhaken (${minutes} Min.)`);
  tick.onclick = () => busy(tick, async () => {
    const { error } = await sb.from("bookings").update({ actual_minutes: minutes, lesson_type: type || b.lesson_type || "normal" }).eq("id", b.id);
    if (error) throw error;
    if (box) await box.save();
    if (b.actual_minutes == null) tickPush(b.id);
    closeModal();
    after(`✓ Abgehakt: ${minutes} Min. – Ausbildungsstand gespeichert`);
  });
  openModal(`📈 Ausbildungsstand · ${fullName(b.profiles || {})}`,
    el("p", { class: "small muted" }, "Themen antippen, um die Stufe zu ändern (wird sofort gespeichert). Unten abhaken."),
    box ? box.node : null, view, el("div", { class: "actions sticky-actions" }, tick));
}

// Verspätung melden (5–25 Min.) – who: "teacher" oder "student"
const LATE_MIN = [5, 10, 15, 20, 25];
// Fahrlehrer/in: jede Fahrstunde von heute, solange sie nicht vorbei ist (Verspätung zieht sich oft durch den Tag)
const lateWindowT = (startIso, dur) => { const st = new Date(startIso).getTime(); return sameDay(new Date(startIso), new Date()) && Date.now() < st + (dur || 60) * 60000; };
const lateWindow = (startIso, dur) => { const st = new Date(startIso).getTime(), n = Date.now(); return st - n <= 8 * 3600000 && n < st + Math.min(dur || 60, 60) * 60000; };
// Lesebestätigung bei Verspätung: die andere Seite tippt „✓ Gelesen“, wer gemeldet hat, sieht „✓ gelesen“
function lateAckBtn(b, viewer) {
  const other = viewer === "teacher" ? b.late_student : b.late_teacher;
  const seen = viewer === "teacher" ? b.late_student_seen : b.late_teacher_seen;
  if (!feat("late_ack") || !other) return null;
  if (seen) return el("span", { class: "late-seen ok" }, "✓ gelesen");
  const btn = el("button", { type: "button", class: "btn small ok late-ack", title: "Bestätigen, dass du die Verspätung gelesen hast" }, "✓ Gelesen");
  btn.onclick = (e) => { e.stopPropagation(); return busy(btn, async () => {
    const { error } = await sb.rpc("ack_late", { p_booking: b.id });
    if (error) throw error;
    pushNotify("booking", b.id, "late_seen");
    if (viewer === "teacher") b.late_student_seen = new Date().toISOString(); else b.late_teacher_seen = new Date().toISOString();
    render();
  }); };
  return btn;
}
// Status der eigenen Meldung: von der anderen Seite gelesen oder noch nicht
function lateSeenTag(b, viewer) {
  const mine = viewer === "teacher" ? b.late_teacher : b.late_student;
  if (!feat("late_ack") || !mine) return null;
  const seen = viewer === "teacher" ? b.late_teacher_seen : b.late_student_seen;
  return el("span", { class: "late-seen" + (seen ? " ok" : "") }, seen ? " ✓ gelesen" : " · noch nicht gelesen");
}
async function openLate(b, startIso, who) {
  const cur = who === "teacher" ? b.late_teacher : b.late_student;
  // Fahrlehrer/in: auf Wunsch auch alle folgenden Fahrstunden von heute (Kettenreaktion)
  let later = [];
  if (who === "teacher") {
    const end = dayStart(addDays(new Date(startIso), 1)).toISOString();
    const { data } = await sb.from("slots").select("id,starts_at,duration_min,bookings(id,status,actual_minutes,late_teacher,profiles(first_name,last_name))")
      .eq("teacher_id", state.profile.id).gt("starts_at", startIso).lt("starts_at", end).order("starts_at");
    later = (data || []).flatMap((sl) => (sl.bookings || []).filter((x) => x.status === "confirmed" && x.actual_minutes === null && x.id !== b.id)
      .map((x) => ({ ...x, starts_at: sl.starts_at })));
  }
  let withLater = false;
  const send = (min) => async (ev) => busy(ev.currentTarget, async () => {
    const list = [b].concat(withLater ? later : []);
    for (const x of list) {
      const { error } = await sb.rpc("announce_late", { p_booking: x.id, p_min: min });
      if (error) throw error;
    }
    pushNotify("booking", list.map((x) => x.id), who === "teacher" ? "late_teacher" : "late");
    closeModal();
    toast(min ? `⏰ Gemeldet: ca. ${min} Min. später` + (list.length > 1 ? ` – ${list.length} Fahrstunden` : "") : "⏰ Zurückgenommen: doch pünktlich" + (list.length > 1 ? ` (${list.length} Fahrstunden)` : ""));
    render();
  });
  const who1 = who === "teacher" && b.profiles ? fullName(b.profiles) : "";
  // Schritt 2: Minuten wählen
  const minutes = () => openModal("⏰ Ich verspäte mich",
    el("p", {}, `Fahrstunde ${fmtDay(startIso)}, ${fmtTime(startIso)} Uhr`, who1 ? ` · ${who1}` : ""),
    el("p", { class: "small muted" }, who !== "teacher" ? "Dein Fahrlehrer bekommt sofort eine Mitteilung."
      : withLater ? `${later.length + 1} Schüler/innen bekommen sofort eine Mitteilung und werden mit Verspätung markiert.` : "Der/die Schüler/in bekommt sofort eine Mitteilung."),
    el("div", { class: "late-btns" }, LATE_MIN.map((m) => el("button", { type: "button", class: "btn" + (cur === m ? " ok" : ""), onclick: send(m) }, `${m} Min.`))),
    cur || (withLater && later.some((x) => x.late_teacher)) ? el("div", { class: "actions" }, el("button", { type: "button", class: "btn ghost", onclick: send(0) }, "✓ Doch pünktlich")) : null);
  if (!later.length) return minutes();
  // Schritt 1 (Fahrlehrer/in, weitere Fahrstunden heute): erst fragen, ob die folgenden Schüler/innen mit verschoben werden
  openModal("⏰ Ich verspäte mich",
    el("p", {}, el("b", {}, later.length === 1 ? "Heute kommt danach noch 1 Fahrstunde:" : `Heute kommen danach noch ${later.length} Fahrstunden:`)),
    el("div", { class: "list-item small" }, later.map((x) => el("div", {}, `${fmtTime(x.starts_at)} Uhr · ${fullName(x.profiles || {})}`))),
    el("p", {}, "Sollen diese Schüler/innen auch benachrichtigt und mit derselben Verspätung markiert werden?"),
    el("div", { class: "actions" },
      el("button", { type: "button", class: "btn ok", onclick: () => { withLater = true; minutes(); } }, `✓ Ja, alle ${later.length + 1} Fahrstunden`),
      el("button", { type: "button", class: "btn", onclick: () => { withLater = false; minutes(); } }, who1 ? `Nein, nur ${who1}` : "Nein, nur diese")));
}
// Fahrstunde als Kalender-Datei (.ics) – öffnet am Handy „Zum Kalender hinzufügen“
function icsFor(b) {
  const z = (d) => new Date(d).toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
  const esc = (t) => String(t || "").replace(/([,;\\])/g, "\\$1").replace(/\n/g, "\\n");
  const meet = meetingOf(b);
  return ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Easy Fahrstundenplaner//DE", "CALSCALE:GREGORIAN", "METHOD:PUBLISH", "BEGIN:VEVENT",
    `UID:${b.id}@easy-fahrstundenplaner`, `DTSTAMP:${z(new Date())}`, `DTSTART:${z(b.slots.starts_at)}`, `DTEND:${z(addMin(b.slots.starts_at, b.slots.duration_min))}`,
    `SUMMARY:${esc("🚗 Fahrstunde")}`, meet ? `LOCATION:${esc(meet)}` : null, `DESCRIPTION:${esc(`${b.slots.duration_min} Min. Fahrstunde${meet ? " · Treffpunkt: " + meet : ""}`)}`,
    "BEGIN:VALARM", "TRIGGER:-PT60M", "ACTION:DISPLAY", "DESCRIPTION:Fahrstunde", "END:VALARM", "END:VEVENT", "END:VCALENDAR"].filter(Boolean).join("\r\n");
}
function calendarButton(b) {
  if (!feat("calendar_export")) return null;
  return el("button", { type: "button", class: "btn small ghost", onclick: () => {
    const ics = icsFor(b);
    if (/iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1)) {
      window.location.href = "data:text/calendar;charset=utf-8," + encodeURIComponent(ics);
      return;
    }
    const a = el("a", { href: URL.createObjectURL(new Blob([ics], { type: "text/calendar" })), download: `fahrstunde-${dateInput(b.slots.starts_at)}.ics` });
    document.body.append(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
  } }, "📅 In meinen Kalender");
}
// Pflicht-Sonderfahrten Klasse B (in Fahrstunden à 45 Min.)
const SPECIAL_REQ = { ueberland: 5, autobahn: 4, nacht: 3 };
const specialOpen = (p, rows) => {
  if (!feat("progress") || !p || p.is_conversion) return [];
  const done = rows.filter((b) => b.status === "confirmed" && b.actual_minutes !== null);
  return SPECIAL_TYPES.map((t) => { const fs = done.filter((b) => b.lesson_type === t).reduce((n, b) => n + b.actual_minutes, 0) / LESSON_MIN;
    return { t, need: Math.max(0, Math.round((SPECIAL_REQ[t] - fs) * 10) / 10) }; }).filter((x) => x.need > 0);
};

function fail(error) {
  console.error(error);
  const msg = (error && (error.message || error.error_description)) || String(error);
  toast("Fehler: " + msg, true);
}

// Arbeitstag: Mo–Fr, Samstag nur wenn eingeschaltet (Standard: ja), Sonntag nie
const isWorkday = (d) => { const w = new Date(d).getDay(); return w !== 0 && (w !== 6 || !state.settings || state.settings.saturday_work !== false); };

function startOfWeek(d) {
  const x = new Date(d.getFullYear(), d.getMonth(), d.getDate());
  const wd = (x.getDay() + 6) % 7; // Montag = 0
  x.setDate(x.getDate() - wd);
  return x;
}
const addDays = (d, n) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };
const addMin = (d, n) => new Date(new Date(d).getTime() + n * 60000);
const sameDay = (a, b) => a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
const pad = (n) => String(n).padStart(2, "0");

const fmtTime = (d) => new Date(d).toLocaleTimeString("de-DE", { hour: "2-digit", minute: "2-digit" });
const fmtDay = (d) => new Date(d).toLocaleDateString("de-DE", { weekday: "short", day: "2-digit", month: "2-digit" });
const fmtShort = (d) => new Date(d).toLocaleDateString("de-DE", { day: "2-digit", month: "2-digit", year: "numeric" });
const fmtDate = (d) => new Date(d).toLocaleDateString("de-DE", { weekday: "long", day: "2-digit", month: "2-digit", year: "numeric" });
const fmtRange = (start, min) => `${fmtTime(start)} – ${fmtTime(addMin(start, min))}`;
const dateInput = (d) => { d = new Date(d); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
const timeInput = (d) => { d = new Date(d); return `${pad(d.getHours())}:${pad(d.getMinutes())}`; };
const fromInputs = (date, time) => new Date(`${date}T${time}`);
function fmtMinutes(m) {
  if (m === null || m === undefined) return "–";
  const h = Math.floor(m / 60), r = m % 60;
  return h ? `${h} Std. ${r ? r + " Min." : ""}`.trim() : `${r} Min.`;
}
// Eine Fahrstunde = 45 Minuten; z. B. 90 Min. → „2 Fahrstunden“, 60 Min. → „1,3 Fahrstunden“
const LESSON_MIN = 45;
function fmtLessons(m) {
  const n = Math.round(((+m || 0) / LESSON_MIN) * 10) / 10;
  return `${n.toLocaleString("de-DE")} Fahrstunde${n === 1 ? "" : "n"}`;
}
const fullName = (p) => (p ? `${p.first_name || ""} ${p.last_name || ""}`.trim() || "Unbekannt" : "Unbekannt");
const STATUS_TEXT = {
  requested: "Angefragt", queued: "Angefragt – wartet auf Platz 1", confirmed: "Bestätigt", rejected: "Abgelehnt", cancelled: "Anfrage zurückgezogen",
  offered: "Angeboten – wartet auf Zusage", declined: "Angebot abgelehnt",
  sick: "Krank gemeldet", cancelled_student: "Vom Schüler abgesagt", cancelled_teacher: "Vom Fahrlehrer abgesagt", no_show: "Nicht erschienen",
};
// Gründe, warum eine bestätigte Fahrstunde nicht zustande kam
const NOT_HELD = [
  ["sick", "🤒 Krank gemeldet"],
  ["cancelled_student", "🙋 Schüler hat abgesagt"],
  ["no_show", "🚷 Nicht erschienen"],
  ["cancelled_teacher", "🚫 Ich habe abgesagt"],
];
const NOT_HELD_ICON = { sick: "🤒", cancelled_student: "🙋", cancelled_teacher: "🚫", no_show: "🚷" };

// Kostenlose Absage bis Vortag 18:00 Uhr – danach Fehlstunde (kostenpflichtig)
function cancelDeadline(start) {
  const d = new Date(start);
  d.setHours(0, 0, 0, 0);
  d.setHours(-6);
  return d;
}
const isLate = (start) => Date.now() > cancelDeadline(start).getTime();
const fmtDeadline = (start) => `${fmtDay(cancelDeadline(start))}, 18:00 Uhr`;
const LICENSE_CLASSES = ["B", "B197", "B Automatik"];

// Kurzinfo zum Schüler: Klasse, Sehhilfe, Umschreiber
function studentTags(p) {
  if (!p) return null;
  const tags = [];
  if (p.license_class) tags.push(el("span", { class: "tag" }, "Klasse " + p.license_class));
  if (p.needs_glasses) tags.push(el("span", { class: "tag warn" }, "👓 Sehhilfe"));
  if (p.is_conversion) tags.push(el("span", { class: "tag" }, "Umschreiber"));
  return tags.length ? el("span", { class: "tags" }, tags) : null;
}
// "Admin" = Fahrlehrer (verwaltet eigene Schüler/innen); "Owner" = Haupt-Admin (legt Fahrlehrer an)
// Befristung: Tage bis zum Ablauf (negativ = abgelaufen); Schüler haben danach 28 Tage Schonfrist
const GRACE_DAYS = 28;
const daysLeft = (until) => (until ? Math.round((new Date(until + "T12:00:00") - dayStart(new Date()).getTime() - 12 * 3600000) / 86400000) : null);
const fmtUntil = (until) => new Date(until + "T12:00:00").toLocaleDateString("de-DE", { day: "2-digit", month: "2-digit", year: "numeric" });
// Status-Text + Art für Schüler (student=true) oder Fahrlehrer
// passed = praktische Prüfung bestanden: keine Schonfrist, Zugang endet am Ablaufdatum
const PASSED_DAYS = 42, PASSED_EXTEND = 28;
function accessInfo(until, student, passed) {
  if (!until) return { text: "unbegrenzt", cls: "ok" };
  const d = daysLeft(until);
  if (d >= 0) return { text: (passed ? "🎉 bestanden – " : "") + (d <= 30 ? `läuft in ${d} Tag${d === 1 ? "" : "en"} ab (${fmtUntil(until)})` : `gültig bis ${fmtUntil(until)}`), cls: d <= 30 ? "warn" : "ok" };
  if (passed) return { text: `🎉 bestanden – abgelaufen am ${fmtUntil(until)}, gesperrt`, cls: "bad" };
  if (student && d >= -GRACE_DAYS) return { text: `abgelaufen – Sperre in ${GRACE_DAYS + d} Tag${GRACE_DAYS + d === 1 ? "" : "en"}`, cls: "warn" };
  return { text: `abgelaufen am ${fmtUntil(until)}${student ? " – archiviert" : " – gesperrt"}`, cls: "bad" };
}
const addDaysFrom = (until, n) => {
  const base = until && daysLeft(until) >= 0 ? new Date(until + "T12:00:00") : new Date();
  return dateInput(addDays(base, n));
};
const addMonths = (until, n) => {
  const base = until && daysLeft(until) >= 0 ? new Date(until + "T12:00:00") : new Date();
  base.setMonth(base.getMonth() + n);
  return dateInput(base);
};

const isAdmin = () => !!state.profile && state.profile.role === "teacher" && state.profile.status === "active";
const isOwner = () => isAdmin() && state.profile.is_owner;
// Fahrschul-Admin: vom Haupt-Admin angelegt, verwaltet die Fahrlehrer seiner eigenen Fahrschule
const isSchoolAdmin = () => isAdmin() && state.profile.is_school_admin;
const teacherSignature = () => `Dein Fahrlehrer ${state.settings.display_name || ""}`.trim();
// Ein Link für alle – Schüler wählen ihren Fahrlehrer bei der Registrierung aus
const studentLink = () => location.origin + location.pathname;

// Sonderfahrten
const LESSON_TYPES = { normal: "Übungsfahrt", ueberland: "Überlandfahrt", autobahn: "Autobahnfahrt", nacht: "Nachtfahrt",
  schalt: "Schaltstunde", schaltpruefung: "Schaltkompetenz-Test" };
const LESSON_ICON = { normal: "", ueberland: "🌳", autobahn: "🛣️", nacht: "🌙", schalt: "⚙️", schaltpruefung: "🏁" };
const SPECIAL_TYPES = ["ueberland", "autobahn", "nacht"];
// B197: mind. 10 Schaltstunden à 45 Min. + Schaltkompetenz-Test (15 Min.) auf dem Schaltwagen
const B197_TYPES = ["schalt", "schaltpruefung"];
const B197_MIN_LESSONS = 10;
const isB197 = (p) => !!p && p.license_class === "B197";
const typesFor = (p, current) => Object.keys(LESSON_TYPES).filter((t) => !B197_TYPES.includes(t) || isB197(p) || t === current);
const typeLabel = (t) => `${LESSON_ICON[t || "normal"]} ${LESSON_TYPES[t || "normal"]}`.trim();
// Beim Abhaken nachfragen, ob es eine Schaltstunde war: bei B197-Schülern oder wenn als Schaltstunde/-test geplant
const askSchalt = (b) => isB197(b.profiles) || B197_TYPES.includes(b.lesson_type);
// Auswahl „Was war es?“ (Fahrstunde / Schaltstunde / Schaltkompetenz-Test); onPick(typ) – vorbelegt mit dem geplanten Typ
function schaltPicker(current, onPick) {
  const opts = [["normal", "🚗 Normale Fahrstunde"], ["schalt", "⚙️ Schaltstunde"], ["schaltpruefung", "🏁 Schaltkompetenz-Test"]];
  let type = B197_TYPES.includes(current) ? current : "normal";
  const btns = opts.map(([t, label]) => el("button", { type: "button", class: "tab" + (t === type ? " active" : ""),
    onclick: (e) => { type = t; btns.forEach((x) => x.classList.toggle("active", x === e.currentTarget)); onPick && onPick(t); } }, label));
  return { node: el("div", { class: "tabs type-tabs" }, btns), get value() { return type; } };
}
// Kleines Pop-up nach dem Haken: „War das eine Schaltstunde?“ → speichert Minuten + Art
function openSchaltAsk(b, minutes, save) {
  const p = b.profiles || {};
  const pick = (t) => async () => { closeModal(); try { await save(b, { actual_minutes: t === "schaltpruefung" ? Math.min(minutes, 15) : minutes, lesson_type: t }, `✓ ${fullName(p)}: ${LESSON_TYPES[t]} abgehakt`); } catch (e) { fail(e); } };
  const planned = B197_TYPES.includes(b.lesson_type) ? b.lesson_type : "normal";
  const btn = (t, label) => el("button", { class: "btn" + (t === planned ? " ok" : " ghost") + " inst-big", onclick: pick(t) }, label);
  openModal(`✓ ${fullName(p)} – ${minutes} Min.`,
    el("p", {}, el("b", {}, "War das eine Schaltstunde?")),
    el("div", { class: "ask-col" },
      btn("schalt", "⚙️ Ja, Schaltstunde"),
      btn("schaltpruefung", "🏁 Schaltkompetenz-Test (15 Min.)"),
      btn("normal", "🚗 Nein, normale Fahrstunde")));
}

// WhatsApp: Handynummer in internationales Format bringen (0151… → 49151…)
function waNumber(phone) {
  let d = (phone || "").replace(/[^\d+]/g, "");
  if (d.startsWith("+")) d = d.slice(1);
  else if (d.startsWith("00")) d = d.slice(2);
  else if (d.startsWith("0")) d = "49" + d.slice(1);
  return /^\d{8,15}$/.test(d) ? d : null;
}
function waButton(phone, text, label = "💬 Per WhatsApp schreiben") {
  const n = waNumber(phone);
  return n ? el("a", { class: "btn ok", href: `https://wa.me/${n}?text=${encodeURIComponent(typeof genderText === "function" ? genderText(text) : text)}`, target: "_blank", rel: "noopener" }, label) : null;
}
// 📞 Direkt anrufen (Handy: öffnet die Telefon-App, Mac: FaceTime/iPhone)
function callButton(phone, label = "📞 Anrufen", cls = "btn small ghost") {
  const n = waNumber(phone);
  return n ? el("a", { class: cls, href: "tel:+" + n, onclick: (e) => e.stopPropagation() }, label) : null;
}
// Angeheftete Uhrzeiten des Fahrlehrers (Einstellungen), z. B. "08:00,09:45,11:30"
// Anlege-Fenster: zuletzt benutzte Art (Freigeben/Zuordnen/Ohne App) und Fahrstunden-Art merken, dazu die zuletzt gewählten Uhrzeiten
const lastPick = (k, def) => { try { return JSON.parse(localStorage.getItem("fsp_last_" + k + "_" + state.profile.id)) ?? def; } catch { return def; } };
const savePick = (k, v) => { try { localStorage.setItem("fsp_last_" + k + "_" + state.profile.id, JSON.stringify(v)); } catch { /* egal */ } };
const timePresets = () => (state.settings.time_presets ?? "08:00").split(",").map((x) => x.trim()).filter((x) => /^\d\d:\d\d$/.test(x)).sort();
async function saveTimePresets(list) {
  const v = list.join(",");
  state.settings.time_presets = v;
  const { error } = await sb.from("settings").update({ time_presets: v }).eq("teacher_id", state.profile.id);
  if (error) toast("Uhrzeiten konnten nicht gespeichert werden: " + error.message, true);
}
// Treffpunkt einer Fahrstunde: beim Termin gewählt, sonst Standard-Treffpunkt des Fahrlehrers
const meetingOf = (b) => (b && (b.meeting_point || (b.slots && b.slots.meeting_point))) || state.settings.meeting_point || "";
const otherPoints = () => (state.settings.meeting_points || "").split("\n").map((x) => x.trim()).filter(Boolean);
// Auswahl für den Fahrlehrer: Standard, weitere gespeicherte oder anderer Treffpunkt.
// value() = null bedeutet „Standard-Treffpunkt“.
function meetingPicker(current) {
  const std = state.settings.meeting_point || "";
  const others = otherPoints().filter((x) => x !== std);
  const OTHER = "__other";
  const sel = el("select", {},
    el("option", { value: "" }, std ? `Standard: ${std}` : "Kein Treffpunkt (Standard in den Einstellungen festlegen)"),
    others.map((x) => el("option", { value: x }, x)),
    el("option", { value: OTHER }, "Anderer Treffpunkt …"));
  const custom = el("input", { maxlength: 200, placeholder: "z. B. Bahnhof, Haupteingang" });
  const remember = el("input", { type: "checkbox", checked: true });
  const rememberBox = el("label", { class: "check" }, remember, el("span", {}, "In meine Treffpunkte aufnehmen (zum schnellen Auswählen)"));
  if (current && current !== std) {
    if (others.includes(current)) sel.value = current;
    else { sel.value = OTHER; custom.value = current; }
  }
  const sync = () => { custom.hidden = rememberBox.hidden = sel.value !== OTHER; };
  sel.addEventListener("change", () => { sync(); if (!custom.hidden) custom.focus(); });
  sync();
  return {
    node: el("div", {}, el("label", {}, "📍 Treffpunkt"), sel, custom, rememberBox),
    value: () => (sel.value === OTHER ? custom.value.trim() || null : sel.value || null),
    // Neuen Treffpunkt in den Einstellungen merken
    async commit() {
      const v = custom.value.trim();
      if (sel.value !== OTHER || !v || !remember.checked || v === std || otherPoints().includes(v)) return;
      const list = otherPoints().concat(v).join("\n").slice(0, 2000);
      const { error } = await sb.from("settings").update({ meeting_points: list }).eq("teacher_id", state.profile.id);
      if (!error) state.settings.meeting_points = list;
    },
  };
}
// Treffpunkt für Schüler anzeigen – mit Link zur Karte
function meetingBox(point) {
  if (!point) return null;
  return el("div", { class: "note meeting" }, "📍 ", el("b", {}, "Treffpunkt: "), point, " ",
    el("a", { href: "https://www.google.com/maps/search/?api=1&query=" + encodeURIComponent(point), target: "_blank", rel: "noopener" }, "Karte öffnen"));
}
// Nachrichtentext vom Fahrlehrer an den Schüler
function waTextChange(profile, oldStart, newStart, dur, reply) {
  const f = (iso) => `${fmtDate(iso)} um ${fmtTime(iso)} Uhr`;
  // Gleiche Zeit = nur Treffpunkt/Hinweis ändert sich
  const same = Math.round(new Date(oldStart).getTime() / 60000) === Math.round(new Date(newStart).getTime() / 60000);
  return `Hallo ${(profile && profile.first_name) || ""}, ` + (same
    ? `bei deiner Fahrstunde am ${f(oldStart)} (${dur} Min.) möchte ich etwas ändern. Passt dir das?`
    : `ich würde deine Fahrstunde am ${f(oldStart)} gern verschieben auf ${f(newStart)} (${dur} Min.). Passt dir das?`)
    + (reply ? `\n${reply}` : "") + `\n\n👉 Bitte öffne die App „Easy Fahrstundenplaner“ und sag unter „Meine Fahrstunden“ zu oder ab.\n\n` + teacherSignature();
}
function waTextForStudent(kind, profile, slot, reply, meeting) {
  const when = `${fmtDate(slot.starts_at)} um ${fmtTime(slot.starts_at)} Uhr`;
  const hi = `Hallo ${(profile && profile.first_name) || ""},`;
  const body = {
    confirmed: `${hi} deine Fahrstunde am ${when} (${slot.duration_min} Min.) ist bestätigt.` + (meeting ? `\n📍 Treffpunkt: ${meeting}` : ""),
    offered: `${hi} ich biete dir eine Fahrstunde an: ${when} (${slot.duration_min} Min.).` + (meeting ? `\n📍 Treffpunkt: ${meeting}` : ""),
    rejected: `${hi} deine Anfrage für ${when} kann ich leider nicht bestätigen.`,
    cancelled_teacher: `${hi} ich muss die Fahrstunde am ${when} leider absagen.`,
    sick: `${hi} deine Fahrstunde am ${when} ist wegen Krankheit abgesagt.`,
    cancelled_student: `${hi} deine Fahrstunde am ${when} ist wie von dir gewünscht abgesagt.`,
    no_show: `${hi} du warst zur Fahrstunde am ${when} leider nicht da. Die Fahrstunde ist deshalb ausgefallen.`,
  }[kind];
  // Wo in der App geht es weiter? (statt eines Links)
  const where = {
    confirmed: "Du findest sie in der App „Easy Fahrstundenplaner“ unter „Meine Fahrstunden“.",
    offered: "👉 Bitte öffne die App „Easy Fahrstundenplaner“ und sag unter „Meine Fahrstunden“ zu oder ab.",
    rejected: "👉 Such dir in der App „Easy Fahrstundenplaner“ unter „Kalender“ gern einen anderen freien Termin aus.",
    cancelled_teacher: "👉 Such dir in der App „Easy Fahrstundenplaner“ unter „Kalender“ gern einen neuen Termin aus.",
    sick: "👉 Such dir in der App „Easy Fahrstundenplaner“ unter „Kalender“ gern einen neuen Termin aus.",
    cancelled_student: "👉 Such dir in der App „Easy Fahrstundenplaner“ unter „Kalender“ gern einen neuen Termin aus.",
    no_show: "👉 Such dir in der App „Easy Fahrstundenplaner“ unter „Kalender“ gern einen neuen Termin aus.",
  }[kind];
  return body + (reply ? `\n${reply}` : "") + `\n\n${where}\n\n` + teacherSignature();
}
// „Nicht gefahren“: Termin gleich neu vergeben – optional einen anderen Schüler wählen (nichts gewählt = Termin bleibt frei)
// Aktive Schüler = freigeschaltet, nicht bestanden (bestanden = archiviert), Zugang nicht abgelaufen
// ---- Funktionen ein-/ausschalten (je Fahrlehrer, Einstellungen → Funktionen). Standard: alles an. ----
const FEATURES = [
  ["Heute", [
    ["todo", "📋 „Zu erledigen“ oben auf Heute", "Anfragen, Antworten, Abhaken und Registrierungen an einer Stelle"],
    ["free_today", "🟢 Freie Termine in Heute anzeigen", "die nächsten 7 Arbeitstage"],
    ["day_overview", "📊 Tagesübersicht (freigegeben · frei · bestätigt)", "kleine Zahlen über jedem Tag"],
    ["quick_tick", "✓ Schnell abhaken in der Zeile", "Haken direkt in Heute und Kontrolle"],
    ["move", "🔁 Verschieben-Symbol an bestätigten Fahrstunden", "in Heute und im Kalender"],
    ["remind", "📣 Knopf „Freie Stunden melden“", "alle Schüler/innen per Mitteilung erinnern"],
    ["push_banner", "🔔 Hinweis, wenn Mitteilungen aus sind", "oben auf Heute"],
    ["ask_finished", "🚗 Abfrage „Fahrstunde vorbei“", "nach jeder Fahrstunde: gefahren oder nicht?"],
    ["late", "⏰ Verspätung melden (5–25 Min.)", "du und deine Schüler/innen können am Tag der Fahrstunde Bescheid geben"],
    ["late_ack", "✓ Lesebestätigung bei Verspätung", "die andere Seite tippt „✓ Gelesen“ – wer gemeldet hat, bekommt eine Mitteilung und sieht „✓ gelesen“"],
  ]],
  ["Eintragen", [
    ["notes", "📝 Notizen zu Fahrstunden", "Notizfeld und 📝-Symbol"],
    ["lesson_tech", "🔧 Technik beim Abhaken ankreuzen", "Motorraum, Beleuchtung innen/außen, Reifen – mit Sechskant-Symbol in Heute und Kalender"],
    ["lesson_gfa", "🅿️ Grundfahraufgaben beim Abhaken ankreuzen", "Einparken, Umkehren, Gefahrbremsung … – mit P-Symbol beim Einparken"],
    ["training_tick", "📈 Knopf „Ausbildungsstand eingeben und abhaken“", "beim Abhaken direkt zur Ausbildung"],
    ["teacher_review", "⭐ Fahrstunde bewerten", "👍 / 👌 / 👎 und Eigenschaften wie angespannt, selbstsicher …"],
    ["review_to_student", "🌟 Bewertung auch für Schüler/innen sichtbar (Motivation)", "immer aufbauend formuliert – 👎 und die echten Worte bleiben bei dir"],
    ["pay_toggle", "💶 Schalter „Bezahlt / Unbezahlt“", "beim Eintragen, Nachtragen und Zuteilen"],
    ["length_chips", "⏱ Längen-Knöpfe beim Abhaken", "45, 60, 70, 75, 80, 90, 100, 105, 110 Min."],
    ["wa_smart", "💬 WhatsApp-Fenster nur, wenn keine Mitteilung ankommt", "hat der/die Schüler/in Mitteilungen an, kommt nach dem Speichern nur eine kurze Meldung mit „💬 WhatsApp“-Knopf statt eines Fensters"],
    ["reply_chips", "💬 Antwort-Bausteine", "antippbare Texte beim Hinweis an Schüler/innen"],
    ["auto_backup", "☁️ Nach jeder Änderung automatisch sichern", "Daten und Einstellungen werden ca. 30 Sek. nach dem Abhaken, Bestätigen, Eintragen usw. in der Cloud gesichert"],
    ["holidays", "🎉 Feiertage automatisch frei", "gesetzliche Feiertage deines Bundeslands stehen im Kalender, „Wiederholen“ überspringt sie und Schüler/innen sehen „Feiertag“. Termine an einem Feiertag kannst du trotzdem anlegen (die App fragt kurz nach)"],
    ["release_plan", "🕒 Freigabe planen", "beim „Termine freigeben“ fragen: ⚡ direkt freigeben, 🕒 zu einem Zeitpunkt (z. B. Freitag 19 Uhr) oder 💾 erst nur speichern. Bis zur Freigabe siehst nur du die Termine (🕒) und kannst sie noch ändern – freigegeben wird, was dann im Kalender steht"],
    ["release_reminder", "🔔 Erinnerung vor der geplanten Freigabe", "Schüler/innen bekommen 1 Stunde und 5 Minuten vor dem geplanten Zeitpunkt eine Mitteilung: „Um 19:00 Uhr werden neue Fahrstunden freigegeben“"],
    ["undo", "↩️ „Rückgängig“ nach dem Löschen", "ein paar Sekunden lang (eigene Einträge, Theorie, Privates, freie Termine)"],
    ["moved", "📅 Fahrstunde auf einen anderen Tag legen (Fahrschulsystem)", "z. B. gefahren am 14.01., eingetragen am 10.01. – steht dann am 10.01., lila mit „ursprünglich gefahren 14.01.“", false],
  ]],
  ["Schüler/innen", [
    ["evening_reminder", "🌙 Erinnerung am Vorabend", "Schüler/innen bekommen um 18 Uhr eine Mitteilung: „Morgen 14:00 Uhr Fahrstunde · 📍 Treffpunkt“", false],
    ["wish_time", "🕐 Wunschzeit vorschlagen", "bis zu 1 Stunde früher oder später"],
    ["wish_meeting", "📍 Eigenen Treffpunkt vorschlagen", "bei der Anfrage"],
    ["hour_reminder", "🔔 Erinnerung 1 Stunde vorher", "Schüler/innen bekommen ca. 1 Std. vor der Fahrstunde eine Mitteilung", false],
    ["calendar_export", "📅 „In meinen Kalender“", "Schüler/innen übernehmen die Fahrstunde mit einem Tipp in ihren Handy-Kalender"],
    ["queue", "✋ Schon angefragte Termine trotzdem anfragen", "höchstens 2 Anfragen pro Termin – du siehst, wer zuerst angefragt hat (① ②). Uhrzeiten unter Buchungsregeln"],
    ["waitlist", "⏳ Warteliste", "Schüler/innen werden benachrichtigt, sobald an ihrem Wunschtag etwas frei wird"],
    ["feedback", "📝 Selbsteinschätzung der Schüler/innen", "freiwillig: Gefühl (😊/😐/😟), Gefühle, Schwieriges und Übungswünsche antippen – nur du siehst es"],
    ["reflect_push", "🔔 Nach dem Abhaken an die Selbsteinschätzung erinnern", "Schüler/innen bekommen eine kurze Mitteilung, dass sie die Fahrstunde einschätzen können"],
    ["recent", "🕘 „Zuletzt gefahren“ oben in der Schüler/innen-Liste", "wer in den letzten 14 Tagen abgehakt wurde, neueste zuerst"],
    ["progress", "📊 Sonderfahrten: gefahren und noch offen", "Überland 5, Autobahn 4, Nacht 3 Fahrstunden (nicht bei Umschreibern)"],
  ]],
  ["Offline", [
    ["offline", "📴 Offline arbeiten (nur auf deinen Geräten)", "alles geht auch ohne Internet – auf iPhone und Android. Sobald wieder Internet da ist, wird automatisch synchronisiert; Mitteilungen an Schüler/innen gehen erst dann raus. Oben erscheint die Taste 🔄 zum Synchronisieren.", false],
  ]],
  ["Kontrolle", [
    ["pay_estimate", "💶 Lohnschätzung anzeigen", "unverbindliche Brutto-Schätzung im Monat"],
  ]],
];
// Standard je Funktion (4. Wert false = erst einschalten)
const featDefault = (key) => { for (const [, list] of FEATURES) for (const f of list) if (f[0] === key) return f[3] !== false; return true; };
const feat = (key) => { const v = state.settings && state.settings.features ? state.settings.features[key] : undefined; return v === undefined ? featDefault(key) : v !== false; };
function featuresCard() {
  const cur = { ...((state.settings && state.settings.features) || {}) };
  const boxes = [];
  const groups = FEATURES.map(([title, list]) => el("div", { class: "feat-group" }, el("div", { class: "feat-title" }, title),
    list.map(([key, label, hint, def]) => {
      const box = el("input", { type: "checkbox", checked: cur[key] === undefined ? def !== false : cur[key] !== false });
      boxes.push([key, box, def !== false]);
      return el("label", { class: "check feat-row" }, box, el("span", {}, el("b", {}, label), hint ? el("small", { class: "muted" }, hint) : null));
    })));
  const save = el("button", { class: "btn" }, "Speichern");
  save.onclick = () => busy(save, async () => {
    const f = {};
    boxes.forEach(([k, b, def]) => { if (b.checked !== def) f[k] = b.checked; });
    const { error } = await sb.from("settings").update({ features: f }).eq("teacher_id", state.profile.id);
    if (error) throw new Error(/features/.test(error.message || "") ? "Dafür muss erst das neue SQL in Supabase laufen." : error.message);
    state.settings.features = f;
    toast("Funktionen gespeichert.");
  });
  const all = el("button", { class: "btn ghost small", onclick: () => boxes.forEach(([, b, def]) => (b.checked = def)) }, "Standard wiederherstellen");
  return el("div", {}, el("p", { class: "muted small" }, "Schalte aus, was du nicht brauchst – die App wird dadurch übersichtlicher. Alles lässt sich jederzeit wieder einschalten."),
    groups, el("div", { class: "actions" }, save, all));
}
// Ganze Zeile antippen öffnet die Fahrstunde – außer man tippt auf einen Knopf, Link oder Haken in der Zeile
const rowTap = (fn) => (e) => { if (e.target.closest("button, a, input, label.check, .note-ic, [role=button]")) return; fn(); };
// 📅 Kennzeichen: Fahrstunde steht im Fahrschulsystem an einem anderen Tag
function movedChip(bookedOn, startIso, long = false) {
  if (!feat("moved") || !bookedOn || bookedOn === dateInput(startIso)) return null;
  const d = new Date(bookedOn + "T12:00:00");
  const short = d.toLocaleDateString("de-DE", { weekday: "short", day: "2-digit", month: "2-digit" });
  return el("span", { class: "moved-chip out", title: `Im Fahrschulsystem eingetragen am ${fmtDayStr(bookedOn)}` }, long ? `→ im System am ${short}` : `→ System ${short}`);
}
// 📝 antippen → Notiz sofort lesen (ohne den Termin zu öffnen)
function noteIcon(text, title = "📝 Notiz", open = null) {
  if (!text) return null;
  return el("span", { role: "button", tabindex: "0", class: "note-ic", title: text, "aria-label": "Notiz lesen", onclick: (e) => {
    e.stopPropagation(); e.preventDefault();
    openModal(title, el("div", { class: "note-read" }, text),
      el("div", { class: "actions" }, open ? el("button", { class: "btn", onclick: () => { closeModal(); setTimeout(open, 30); } }, "Termin öffnen") : null,
        el("button", { class: "btn ghost", onclick: closeModal }, "Schließen")));
  } }, "📝");
}
// Beim Eintragen: zählt für den Lohn (Standard an) + private Notiz zur Fahrstunde
function payNoteFields(pay = true, note = "", noNote = false) {
  const box = el("input", { type: "checkbox", checked: pay });
  // Haken = bezahlt (zählt in Lohn und Kontrolle), ohne Haken = unbezahlt
  const payLbl = el("span", {});
  const syncPay = () => payLbl.replaceChildren(box.checked ? el("b", {}, "💶 Bezahlt") : el("b", { style: "color:#b42318" }, "💸 Unbezahlt"),
    el("span", { class: "muted small" }, box.checked ? " – zählt in Lohn und Kontrolle" : " – zählt nicht in Lohn und Kontrolle"));
  box.addEventListener("change", syncPay); syncPay();
  const text = el("textarea", { maxlength: 1000, rows: 2, placeholder: "Notiz zur Fahrstunde (nur für dich), z. B. Probefahrt, Kollege vertreten …" }, note || "");
  return {
    node: !feat("pay_toggle") && (noNote || !feat("notes")) ? el("span", {}) : el("div", { class: "pay-note" },
      feat("pay_toggle") ? el("label", { class: "check pay-check" }, box, payLbl) : null,
      noNote || !feat("notes") ? null : [el("label", {}, "Notiz (optional, nur für dich)"), text]),
    noPay: () => !box.checked,
    note: () => text.value.trim() || null,
    reset: () => { box.checked = true; text.value = ""; syncPay(); },
  };
}
// Namen der Schüler/innen ohne App (aus den eigenen Einträgen)
async function loadOwnNames() {
  const { data } = await sb.from("own_entries").select("student_name").eq("teacher_id", state.profile.id).is("archived_at", null);
  return [...new Map((data || []).map((x) => [(x.student_name || "").trim().toLowerCase(), (x.student_name || "").trim()])).values()].filter(Boolean).sort((a, b) => a.localeCompare(b, "de"));
}
// Freien Termin an Schüler/in ohne App vergeben: eigener Eintrag zur selben Zeit, der freie Termin entfällt
async function slotToOwn(slot, name, extra = {}) {
  const { data: fresh } = await sb.from("slots").select("starts_at,duration_min").eq("id", slot.id).single();
  const at = (fresh || slot).starts_at, dur = (fresh || slot).duration_min;
  const { error } = await sb.from("own_entries").insert({ teacher_id: state.profile.id, kind: "lesson", lesson_type: "normal", student_name: name,
    starts_at: at, duration_min: dur, done: false, ...extra });
  if (error) throw error;
  const { error: e2 } = await sb.from("slots").delete().eq("id", slot.id);
  if (e2) throw e2;
  return { starts_at: at, duration_min: dur };
}
// Nur die eigenen Schüler/innen (frühere, übergebene Schüler/innen sind wegen Kontrolle/Lohn zwar lesbar, gehören aber nicht in Listen)
const myProfiles = () => ({ select: (...a) => sb.from("profiles").select(...a).eq("teacher_id", state.profile.id) });
async function onlyActive(list) {
  const { data } = await sb.from("exams").select("student_id").eq("kind", "praxis").eq("result", "passed");
  const passed = new Set((data || []).map((x) => x.student_id));
  return (list || []).filter((st) => st.status === "active" && !passed.has(st.id) && !(st.valid_until && daysLeft(st.valid_until) < -GRACE_DAYS));
}

function replacePicker(excludeId) {
  const who = el("select", {}, el("option", { value: "" }, "— niemand, Termin bleibt frei —"));
  let students = [];
  myProfiles().select("id,first_name,last_name,phone,license_class,needs_glasses,is_conversion,status,valid_until")
    .eq("role", "student").eq("status", "active").order("last_name")
    .then(async ({ data }) => {
      students = (await onlyActive(data)).filter((x) => x.id !== excludeId);
      const own = await loadOwnNames();
      who.append(el("optgroup", { label: "Mit App" }, students.map((st) => el("option", { value: st.id }, fullName(st) + (st.license_class ? ` (${st.license_class})` : "")))),
        own.length ? el("optgroup", { label: "Ohne App" }, own.map((n) => el("option", { value: "own:" + n }, n + " (ohne App)"))) : null);
    });
  const how = assignHow();
  const howBox = el("div", { hidden: true }, how.node);
  who.addEventListener("change", () => (howBox.hidden = !who.value || who.value.startsWith("own:")));
  return {
    node: el("div", { class: "replace-box" }, el("label", {}, "👤 Termin gleich an eine/n andere/n Schüler/in vergeben? (optional)"), who, howBox),
    onChange: (fn) => who.addEventListener("change", fn),
    get student() { return who.value.startsWith("own:") ? { first_name: who.value.slice(4), last_name: "", _own: true } : students.find((x) => x.id === who.value) || null; },
    // nach dem Absagen aufrufen: trägt den gewählten Schüler ein (angeboten oder fest) und schickt die Mitteilung
    async apply(slot) {
      if (who.value.startsWith("own:")) {
        const name = who.value.slice(4);
        // Absage-Buchung bleibt am alten Termin – für die/den Schüler/in ohne App eigener Eintrag zur selben Zeit
        const { error } = await sb.from("own_entries").insert({ teacher_id: state.profile.id, kind: "lesson", lesson_type: "normal", student_name: name, starts_at: slot.starts_at, duration_min: slot.duration_min, done: false });
        if (error) throw error;
        return { st: { first_name: name, last_name: "" }, kind: "own" };
      }
      const st = this.student;
      if (!st) return null;
      const kind = how.offer() ? "offered" : "confirmed";
      const { data, error } = await sb.from("bookings").insert({ slot_id: slot.id, student_id: st.id, status: kind, decided_at: new Date().toISOString() }).select("id");
      if (error) throw new Error(error.code === "23505" ? "Der Termin ist schon an jemand anderen vergeben." : error.message);
      pushNotify("booking", (data || []).map((x) => x.id), kind === "offered" ? "offered" : "assigned");
      return { st, kind };
    },
  };
}
// Nach „nicht gefahren“ (+ evtl. neu vergeben): WhatsApp an den neuen Schüler bzw. bei eigener Absage an den alten
function afterNotHeld(slot, old, status, late, res, note = "") {
  const msg = `${fullName(old)}: ${STATUS_TEXT[status]}${late ? " (Fehlstunde)" : ""}`;
  const extra = [late ? "Das wird als Fehlstunde berechnet." : "", note ? `Grund: ${note}` : ""].filter(Boolean).join("\n");
  const oldText = waTextForStudent(status, old, slot, extra);
  if (res && res.kind === "own") return notifyStep(`${msg} · ${fullName(res.st)} (ohne App) eingetragen`, old && old.phone, oldText);
  if (res) return notifyStep(`${msg} · ${fullName(res.st)} ${res.kind === "offered" ? "angeboten" : "eingetragen"}`,
    res.st.phone, waTextForStudent(res.kind, res.st, slot, "", meetingOf(slot)), fullName(res.st),
    waButton(old && old.phone, oldText, `💬 ${fullName(old)} per WhatsApp informieren`));
  return notifyStep(msg, old && old.phone, oldText);
}
// Mitteilung an den Schüler, dessen Fahrstunde nicht stattfindet (Text und Grund baut der Server)
const pushNotHeld = (id, status) => pushNotify("booking", id, status === "cancelled_teacher" ? "cancelled_teacher" : "not_held");
// Krank (Schüler/in) mit Attest: als bezahlte Sondertätigkeit in Kontrolle und Abrechnung.
// Haupt-Admin und Fahrschul-Admins immer, Kollegen nur, wenn der Admin es für sie eingeschaltet hat.
const sickPayOn = () => isOwner() || isSchoolAdmin() || !!(state.profile && state.profile.sick_pay);
const isSickish = (b) => b.status === "sick" || /^krank/i.test(b.cancel_reason || "");
const attestPatch = (b) => ({ late_cancel: false, sick_paid: isSickish(b) && sickPayOn() });
const isSickPaid = (b) => b.status !== "confirmed" && !b.late_cancel && !!b.sick_paid;
// Fahrlehrer trägt eine bestätigte Fahrstunde als krank ein: keine Mitteilung, Schüler/in sieht es nicht
function sickSilentBox() {
  const attest = el("input", { type: "checkbox", checked: true });
  const node = el("div", { class: "notice", style: "margin:8px 0;padding:8px 10px" },
    el("div", { class: "small" }, "🤫 Der/die Schüler/in bekommt ", el("b", {}, "keine Mitteilung"), " und sieht diesen Eintrag nicht – nur du."),
    el("label", { class: "check", style: "margin:6px 0 0" }, attest, el("span", {}, "📄 Attest liegt vor – keine Fehlstunde" + (sickPayOn() ? " (zählt als bezahlte Sondertätigkeit)" : ""))));
  return { node, attest: () => attest.checked };
}

// Nach einer Aktion: Erfolg anzeigen und anbieten, den Schüler per WhatsApp zu informieren
// Welche meiner Schüler/innen bekommen Mitteilungen? (Handynummern, für das WhatsApp-Fenster nach Aktionen)
let pushPhones = null, pushPhonesAt = 0;
async function loadPushPhones(force = false) {
  if (!isAdmin() || (!force && Date.now() - pushPhonesAt < 3 * 60000)) return;
  pushPhonesAt = Date.now();
  const [ids, ps] = await Promise.all([sb.rpc("my_students_with_push"), myProfiles().select("id,phone").eq("role", "student")]);
  if (ids.error || ps.error) return;   // SQL noch nicht da → wie bisher immer fragen
  const on = new Set((ids.data || []).map((x) => (typeof x === "string" ? x : x.my_students_with_push || x.id)));
  pushPhones = new Set((ps.data || []).filter((p) => on.has(p.id) && p.phone).map((p) => waNumber(p.phone)).filter(Boolean));
}
function notifyStep(msg, phone, text, who = "den/die Schüler/in", extraBtn = null) {
  // Fahrlehrer/in: Bekommt der/die Schüler/in eine Mitteilung (oder gibt es keine Handynummer), kein extra Fenster –
  // nur eine kurze Meldung, auf Wunsch mit „💬 WhatsApp“-Knopf
  const num = waNumber(phone);
  if (isAdmin() && !extraBtn && feat("wa_smart") && (!num || (pushPhones && pushPhones.has(num)))) {
    if (!num) { toast("✓ " + msg); return render(); }
    actionToast(`✓ ${msg} · 🔔 bekommt eine Mitteilung`, "💬 WhatsApp", () => window.open(`https://wa.me/${num}?text=${encodeURIComponent(text)}`, "_blank", "noopener"));
    if (modal.open) closeModal();
    return render();
  }
  state.renderOnClose = true;
  const wa = waButton(phone, text, `💬 ${who[0].toUpperCase() + who.slice(1)} per WhatsApp informieren`);
  openModal("✓ " + msg,
    wa ? el("p", {}, `Möchtest du ${who} per WhatsApp informieren? Der Text ist schon vorbereitet.`)
       : el("p", { class: "muted small" }, `Für ${who} ist keine Handynummer hinterlegt – keine WhatsApp-Nachricht möglich.`),
    wa ? el("div", { class: "note" }, text) : null,
    el("div", { class: "actions" }, wa, extraBtn, el("button", { class: "btn ghost", onclick: closeModal }, "Schließen")));
}
modal.addEventListener("close", () => { if (state.renderOnClose) { state.renderOnClose = false; render(); } });

// "Neu"-Markierung: Zeitpunkt des letzten Besuchs pro Gerät merken
const seenKey = (name) => `fsp_seen_${name}_${state.profile && state.profile.id}`;
function getSeen(name) { try { return localStorage.getItem(seenKey(name)) || "1970-01-01T00:00:00Z"; } catch { return new Date().toISOString(); } }
function markSeen(name) { try { localStorage.setItem(seenKey(name), new Date().toISOString()); } catch { /* egal */ } }

// Formularfelder für Profildaten (Registrierung ausgenommen)
// Anrede: Frau oder Mann – für richtige Wörter in Nachrichten (Fahrlehrerin/Fahrlehrer, Schülerin/Schüler)
async function saveGender(g) {
  const { error } = await sb.rpc("set_my_gender", { p_gender: g });
  if (error) throw error;
  state.profile.gender = g;
  if (state.profile.role === "teacher") state.settings.teacher_gender = g;
}
function genderPicker(current, onPick) {
  const btns = [["w", "👩 Frau"], ["m", "👨 Mann"]].map(([g, t]) => el("button", { type: "button", class: "tab" + (g === current ? " active" : ""),
    onclick: (e) => { btns.forEach((x) => x.classList.toggle("active", x === e.currentTarget)); onPick(g); } }, t));
  return el("div", { class: "tabs type-tabs" }, btns);
}
function genderCard() {
  return el("div", { class: "card" }, el("h3", {}, "Anrede"),
    el("p", { class: "muted small" }, "Damit Nachrichten richtig formuliert sind."),
    genderPicker(state.profile.gender, (g) => saveGender(g).then(() => toast("Anrede gespeichert.")).catch(fail)));
}
// Noch keine Anrede gespeichert → einmal fragen (gilt auch für schon angemeldete Nutzer)
function maybeAskGender() {
  if (!state.profile || state.profile.gender || modal.open) return false;
  let chosen = null;
  const ok = el("button", { class: "btn ok", disabled: true }, "Speichern");
  ok.onclick = () => busy(ok, async () => { await saveGender(chosen); closeModal(); toast("Danke!"); render(); });
  openModal("👋 Kurze Frage",
    el("p", {}, isAdmin() ? "Bist du Fahrlehrerin oder Fahrlehrer?" : "Bist du Schülerin oder Schüler?"),
    el("p", { class: "muted small" }, "Damit Nachrichten und Mitteilungen richtig formuliert sind."),
    genderPicker(null, (g) => { chosen = g; ok.disabled = false; }),
    el("div", { class: "actions" }, ok));
  return true;
}
// Fahrlehrerin: Texte in der Schüler-App weiblich (Seiten, Fenster, Meldungen und vorbereitete WhatsApp-Texte)
const FEMALE_TEACHER = [
  [/\bDeines Fahrlehrers\b/g, "Deiner Fahrlehrerin"], [/\bdeines Fahrlehrers\b/g, "deiner Fahrlehrerin"],
  [/\bDeinem Fahrlehrer\b/g, "Deiner Fahrlehrerin"], [/\bdeinem Fahrlehrer\b/g, "deiner Fahrlehrerin"],
  [/\bDeinen Fahrlehrer\b/g, "Deine Fahrlehrerin"], [/\bdeinen Fahrlehrer\b/g, "deine Fahrlehrerin"],
  [/\bDein Fahrlehrer\b/g, "Deine Fahrlehrerin"], [/\bdein Fahrlehrer\b/g, "deine Fahrlehrerin"],
  [/\bMeines Fahrlehrers\b/g, "Meiner Fahrlehrerin"], [/\bmeines Fahrlehrers\b/g, "meiner Fahrlehrerin"],
  [/\bMeinem Fahrlehrer\b/g, "Meiner Fahrlehrerin"], [/\bmeinem Fahrlehrer\b/g, "meiner Fahrlehrerin"],
  [/\bMeinen Fahrlehrer\b/g, "Meine Fahrlehrerin"], [/\bmeinen Fahrlehrer\b/g, "meine Fahrlehrerin"],
  [/\bMein Fahrlehrer\b/g, "Meine Fahrlehrerin"], [/\bmein Fahrlehrer\b/g, "meine Fahrlehrerin"],
  [/\bDer Fahrlehrer\b/g, "Die Fahrlehrerin"], [/\bder Fahrlehrer\b/g, "die Fahrlehrerin"],
  [/\bden Fahrlehrer\b/g, "die Fahrlehrerin"], [/\bdem Fahrlehrer\b/g, "der Fahrlehrerin"], [/\bdes Fahrlehrers\b/g, "der Fahrlehrerin"],
  [/\bFahrlehrer(?![a-zäöüß])/g, "Fahrlehrerin"],
  [/\bEr entscheidet\b/g, "Sie entscheidet"], [/\ber entscheidet\b/g, "sie entscheidet"], [/\bbestätigt er\b/g, "bestätigt sie"],
  [/\ber kann ihn verlängern\b/g, "sie kann ihn verlängern"],
];
const femaleTeacherView = () => state.profile && state.profile.role === "student" && state.settings && state.settings.teacher_gender === "w";
const genderText = (t) => (femaleTeacherView() && typeof t === "string" ? FEMALE_TEACHER.reduce((x, [a, b]) => x.replace(a, b), t) : t);
function genderizeNode(root) {
  if (!femaleTeacherView() || !root) return;
  const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  for (let n = w.nextNode(); n; n = w.nextNode()) {
    if (!/Fahrlehrer|Er entscheidet|er entscheidet|bestätigt er|er kann ihn/.test(n.nodeValue)) continue;
    const v = genderText(n.nodeValue);
    if (v !== n.nodeValue) n.nodeValue = v;
  }
}
new MutationObserver((list) => { if (!femaleTeacherView()) return; for (const m of list) m.addedNodes.forEach((n) => genderizeNode(n.nodeType === 3 ? n.parentNode : n)); })
  .observe(document.body, { childList: true, subtree: true });

function profileFields(p) {
  const first = el("input", { value: p.first_name || "", autocomplete: "given-name" });
  const last = el("input", { value: p.last_name || "", autocomplete: "family-name" });
  const cls = el("select", {}, el("option", { value: "" }, "– keine Angabe –"),
    LICENSE_CLASSES.map((c) => el("option", { value: c }, c)));
  cls.value = p.license_class || "";
  const glasses = el("input", { type: "checkbox" }); glasses.checked = !!p.needs_glasses;
  const conversion = el("input", { type: "checkbox" }); conversion.checked = !!p.is_conversion;
  const phone = el("input", { type: "tel", value: p.phone || "", placeholder: "z. B. 0151 23456789", autocomplete: "tel" });
  return {
    node: el("div", {},
      el("div", { class: "row" },
        el("div", {}, el("label", {}, "Vorname"), first),
        el("div", {}, el("label", {}, "Nachname"), last)),
      el("label", {}, "Führerscheinklasse"), cls,
      el("label", { class: "check" }, glasses, "Sehhilfe (Brille / Kontaktlinsen)"),
      el("label", { class: "check" }, conversion, "Umschreiber"),
      el("label", {}, "WhatsApp-Nummer"), phone),
    values: () => ({
      first_name: first.value.trim(), last_name: last.value.trim(), license_class: cls.value || null,
      needs_glasses: glasses.checked, is_conversion: conversion.checked, phone: phone.value.trim() || null,
    }),
  };
}

// Export der Fahrstunden eines Schülers: Excel (CSV) oder Drucken/PDF
function lessonRows(rows) {
  return rows.filter((b) => b.slots && b.status !== "requested" && b.status !== "queued" && b.status !== "cancelled")
    .sort((a, b) => a.slots.starts_at.localeCompare(b.slots.starts_at))
    .map((b) => ({
      date: new Date(b.slots.starts_at).toLocaleDateString("de-DE"),
      time: fmtRange(b.slots.starts_at, b.slots.duration_min),
      type: b.actual_minutes !== null ? LESSON_TYPES[b.lesson_type || "normal"] : "",
      minutes: b.actual_minutes ?? "",
      status: b.status === "confirmed" ? (b.actual_minutes !== null ? "Gefahren" : "Bestätigt") : STATUS_TEXT[b.status],
      late: b.late_cancel ? "ja" : "",
      reason: b.cancel_reason || "",
    }));
}
function exportCsv(p, rows) {
  const head = ["Nr.", "Datum", "Uhrzeit", "Art", "Minuten", "Status", "Fehlstunde", "Grund"];
  const esc = (v) => `"${String(v).replace(/"/g, '""')}"`;
  const lines = [head.map(esc).join(";")].concat(lessonRows(rows).map((r, i) =>
    [i + 1, r.date, r.time, r.type, r.minutes, r.status, r.late, r.reason].map(esc).join(";")));
  downloadFile(csvBlob(lines), `Fahrstunden_${fullName(p).replace(/\s+/g, "_")}.csv`);
}
const csvBlob = (lines) => new Blob(["\ufeff" + lines.join("\r\n")], { type: "text/csv;charset=utf-8" });
function downloadFile(blob, name) {
  const url = URL.createObjectURL(blob);
  const a = el("a", { href: url, download: name });
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}
function exportPrint(p, rows) {
  const w = window.open("", "_blank");
  if (!w) { toast("Bitte Pop-ups für diese Seite erlauben.", true); return; }
  const d = w.document;
  d.title = "Fahrstunden " + fullName(p);
  const st = d.createElement("style");
  st.textContent = "body{font:13px system-ui,sans-serif;margin:24px;color:#111}h1{font-size:20px;margin:0 0 4px}table{border-collapse:collapse;width:100%;margin-top:12px}th,td{border:1px solid #bbb;padding:5px 7px;text-align:left}th{background:#eee}.r{text-align:right}";
  d.head.append(st);
  const r = lessonRows(rows);
  const done = r.filter((x) => x.status === "Gefahren");
  const total = done.reduce((s, x) => s + (+x.minutes || 0), 0);
  const tag = (t, txt, cls) => { const e = d.createElement(t); if (txt !== undefined) e.textContent = txt; if (cls) e.className = cls; return e; };
  const table = tag("table");
  const hr = tag("tr"); ["Nr.", "Datum", "Uhrzeit", "Art", "Minuten", "Status", "Fehlstunde", "Grund"].forEach((h) => hr.append(tag("th", h)));
  table.append(hr);
  r.forEach((x, i) => { const tr = tag("tr"); [i + 1, x.date, x.time, x.type, x.minutes, x.status, x.late, x.reason].forEach((v, j) => tr.append(tag("td", v, j === 4 ? "r" : ""))); table.append(tr); });
  const counts = SPECIAL_TYPES.concat(isB197(p) ? B197_TYPES : []).map((t) => `${LESSON_TYPES[t]}: ${done.filter((x) => x.type === LESSON_TYPES[t]).length}`).join(" · ");
  d.body.append(tag("h1", "Fahrstunden – " + fullName(p)),
    tag("div", [p.license_class ? "Klasse " + p.license_class : "", `Stand: ${new Date().toLocaleDateString("de-DE")}`].filter(Boolean).join(" · ")),
    tag("p", `Gefahren: ${fmtLessons(total)} (à 45 Min.) · ${done.length} Termine · ${total} Min. · Fehlstunden: ${r.filter((x) => x.late === "ja").length} · ${counts}`),
    table);
  setTimeout(() => w.print(), 300);
}
function exportButtons(p, rows) {
  return el("div", { class: "actions" },
    el("button", { class: "btn small ghost", onclick: () => exportCsv(p, rows) }, "⬇ Excel (CSV)"),
    el("button", { class: "btn small ghost", onclick: () => exportPrint(p, rows) }, "🖨 Drucken / PDF"));
}
// Sonderfahrten zählen
function specialSummary(rows, p) {
  const done = rows.filter((b) => b.status === "confirmed" && b.actual_minutes !== null);
  const types = SPECIAL_TYPES.concat(isB197(p) || done.some((b) => B197_TYPES.includes(b.lesson_type)) ? B197_TYPES : []);
  return types.map((t) => {
    const list = done.filter((b) => b.lesson_type === t);
    return `${LESSON_ICON[t]} ${LESSON_TYPES[t]}: ${list.length}× (${list.reduce((s, b) => s + b.actual_minutes, 0)} Min.)`;
  }).join(" · ");
}

// Großer farbiger Knopf (wie in „Heute“): Symbol, Titel, Unterzeile
// Reiter innerhalb einer Seite (z. B. Schüler-Karte): alle Teile bleiben im Dokument, nur einer ist sichtbar
function paneTabs(list, start = 0) {
  const panes = list.map(([, nodes]) => el("div", { class: "pane" }, nodes));
  const btns = list.map(([label], i) => el("button", { type: "button", class: "tab", onclick: () => show(i) }, label));
  const show = (i) => { panes.forEach((p, j) => (p.hidden = j !== i)); btns.forEach((b, j) => b.classList.toggle("active", j === i)); };
  show(start);
  return { node: el("div", {}, el("div", { class: "tabs pane-tabs" }, btns), panes), show };
}
// Zu einem Element springen – liegt es in einem versteckten Reiter, wird der Reiter zuerst geöffnet
function revealAndScroll(target, block = "center") {
  if (!target) return;
  const pane = target.closest(".pane");
  if (pane && pane.hidden) {
    const i = [...pane.parentElement.querySelectorAll(":scope > .pane")].indexOf(pane);
    pane.parentElement.querySelectorAll(":scope > .pane-tabs .tab")[i]?.click();
  }
  target.scrollIntoView({ behavior: "smooth", block });
}
const quickBtn = (cls, icon, title, sub, onclick) => el("button", { class: "quick-btn " + cls, onclick },
  el("span", { class: "qi" }, icon), el("span", {}, el("b", {}, title), el("small", {}, sub)));

// Führerscheinklasse direkt im Steckbrief ändern (Schüler tragen sie oft falsch ein) – ein Tipp, sofort gespeichert
function classPicker(st) {
  const pick = (c) => async () => {
    if (st.license_class === c) return;
    const { error } = await sb.from("profiles").update({ license_class: c }).eq("id", st.id);
    if (error) return fail(error);
    toast(`Klasse geändert: ${c}`);
    state.renderOnClose = true;
    openStudent({ ...st, license_class: c });   // Seite neu aufbauen (z. B. Schaltstunden bei B197)
  };
  return el("div", { class: "pf-item pf-wide" }, el("small", {}, "Führerscheinklasse – zum Ändern antippen"),
    el("div", { class: "class-chips" }, LICENSE_CLASSES.map((c) => el("button", { type: "button", class: "tab" + (st.license_class === c ? " active" : ""), onclick: pick(c) },
      c === "B" ? "B (Schaltwagen)" : c === "B197" ? "B197 (Automatik + Schalt)" : c))));
}

// Steckbrief: alle Stammdaten des Schülers auf einen Blick
function studentProfileCard(st, rows) {
  const yes = (v) => (v ? "✓ Ja" : "Nein");
  const now = Date.now();
  const lessons = rows.filter((b) => b.slots && b.status === "confirmed");
  const next = lessons.filter((b) => new Date(b.slots.starts_at).getTime() > now).sort((a, b) => a.slots.starts_at.localeCompare(b.slots.starts_at))[0];
  const last = lessons.filter((b) => b.actual_minutes !== null).sort((a, b) => b.slots.starts_at.localeCompare(a.slots.starts_at))[0];
  const acc = accessInfo(st.valid_until, true, st.passed);
  // Speichern und Seite neu aufbauen
  const saveField = async (patch, msg) => {
    const { error } = await sb.from("profiles").update(patch).eq("id", st.id);
    if (error) return fail(error);
    toast(msg || "Gespeichert.");
    state.renderOnClose = true;
    openStudent({ ...st, ...patch });
  };
  const jump = (sel) => () => revealAndScroll(document.querySelector("dialog " + sel));
  // Kachel: antippen → Aktion (ändern, umschalten, springen); ✎ zeigt, dass sie änderbar ist
  const item = (k, v, onclick, editable) => el(onclick ? "button" : "div", { type: onclick ? "button" : undefined, class: "pf-item" + (onclick ? " pf-tap" : ""), onclick },
    el("small", {}, k, editable ? el("span", { class: "pf-pen" }, " ✎") : null), el("b", {}, v || "–"));
  // Text-Kachel: antippen → Eingabefeld mit ✓ direkt in der Kachel
  const textItem = (k, v, type, fields) => {
    const box = item(k, v, () => {
      const inputs = fields.map(([key, ph]) => el("input", { type, value: st[key] || "", placeholder: ph }));
      const ok = el("button", { type: "button", class: "btn small ok" }, "✓ Speichern");
      ok.onclick = () => busy(ok, () => {
        const patch = Object.fromEntries(fields.map(([key], i) => [key, inputs[i].value.trim() || null]));
        if ("first_name" in patch && (!patch.first_name || !patch.last_name)) throw new Error("Bitte Vor- und Nachnamen angeben");
        return saveField(patch);
      });
      const form = el("div", { class: "pf-item pf-wide pf-edit" }, el("small", {}, k), ...inputs,
        el("div", { class: "done-row", style: "margin:6px 0 0" }, ok, el("button", { type: "button", class: "btn small ghost", onclick: () => form.replaceWith(box) }, "Abbrechen")));
      box.replaceWith(form);
      inputs[0].focus();
    }, true);
    return box;
  };
  return el("div", { class: "pf-card" },
    el("h3", { class: "sec-title" }, "📋 Steckbrief"),
    el("p", { class: "muted small", style: "margin:0 0 8px" }, "Antippen zum Ändern (✎)."),
    el("div", { class: "pf-grid" },
      classPicker(st),
      textItem("👤 Name", fullName(st), "text", [["first_name", "Vorname"], ["last_name", "Nachname"]]),
      textItem("📞 Telefon / WhatsApp", st.phone, "tel", [["phone", "z. B. 0151 23456789"]]),
      item("👓 Brille / Sehhilfe", yes(st.needs_glasses), () => saveField({ needs_glasses: !st.needs_glasses }, `Brille: ${st.needs_glasses ? "Nein" : "Ja"}`), true),
      item("Umschreiber", yes(st.is_conversion), () => saveField({ is_conversion: !st.is_conversion }, `Umschreiber: ${st.is_conversion ? "Nein" : "Ja"}`), true),
      item("⏳ Zugang", acc.text, jump(".access-sec"), true),
      item("Anfragen pro Woche", limitLabel(st.max_open), jump(".limit-sec"), true),
      item("Nächste Fahrstunde", next ? `${fmtDay(next.slots.starts_at)} ${fmtTime(next.slots.starts_at)} Uhr` : "–", next ? () => openAdminSlot(next.slots.id) : null),
      item("Letzte Fahrstunde", last ? fmtDay(last.slots.starts_at) : "–", last ? () => openAdminSlot(last.slots.id) : null),
      item("✉️ E-Mail (Anmeldung)", st.email),
      item("Angemeldet seit", st.created_at ? fmtDate(st.created_at) : "–")));
}

// Übersicht auf der Schüler-Seite: alles Gefahrene auf einen Blick (Sonderfahrten, bei B197 Schaltstunden + Test)
function lessonOverview(p, rows, exams = []) {
  const done = rows.filter((b) => b.status === "confirmed" && b.actual_minutes !== null && b.slots);
  const sum = (list) => list.reduce((x, b) => x + b.actual_minutes, 0);
  const of = (t) => done.filter((b) => (b.lesson_type || "normal") === t);
  const fs = (m) => (Math.round((m / LESSON_MIN) * 10) / 10).toLocaleString("de-DE");
  const tile = (icon, title, value, sub, cls = "") => el("div", { class: "ov-tile " + cls },
    el("span", { class: "ov-ic" }, icon), el("div", {}, el("small", {}, title), el("b", {}, value), sub ? el("small", { class: "muted" }, sub) : null));
  const total = sum(done);
  const tn = (n) => `${n} Termin${n === 1 ? "" : "e"}`;
  const tiles = [
    tile("🚗", "Gefahren gesamt", `${fs(total)} FS`, `${tn(done.length)} · ${total} Min.`),
    // alles in Fahrstunden (FS à 45 Min.) – wie „Gefahren gesamt“
    tile("🚙", "Übungsfahrten", `${fs(sum(of("normal")))} FS`, `${tn(of("normal").length)} · ${sum(of("normal"))} Min.`),
    ...SPECIAL_TYPES.map((t) => {
      const req = feat("progress") && !p.is_conversion ? SPECIAL_REQ[t] : 0, have = sum(of(t)) / LESSON_MIN;
      return tile(LESSON_ICON[t], LESSON_TYPES[t], req ? `${fs(sum(of(t)))} von ${req} FS` : `${fs(sum(of(t)))} FS`,
        `${tn(of(t).length)} · ${sum(of(t))} Min.` + (req && have < req ? ` · noch ${(Math.round((req - have) * 10) / 10).toLocaleString("de-DE")} FS` : ""), req ? (have >= req ? "ok" : "warn") : "");
    }),
  ];
  if (isB197(p) || done.some((b) => B197_TYPES.includes(b.lesson_type))) {
    const sm = sum(of("schalt")), n = sm / LESSON_MIN;
    const test = of("schaltpruefung").sort((a, b) => b.slots.starts_at.localeCompare(a.slots.starts_at))[0];
    tiles.push(
      tile("⚙️", "Schaltstunden (B197)", `${fs(sm)} von ${B197_MIN_LESSONS} FS`, `${tn(of("schalt").length)} · ${sm} Min.`, n >= B197_MIN_LESSONS ? "ok" : "warn"),
      schaltTestTile(tile, test, exams.filter((e) => e.kind === "schalt")));
  }
  const missed = rows.filter((b) => b.late_cancel).length;
  tiles.push(tile("⚠️", "Fehlstunden", `${missed}×`, "kostenpflichtig", missed ? "warn" : ""));
  // Alle Absagen im Überblick (rechtzeitig, kurzfristig, krank, nicht erschienen)
  const cancels = rows.filter((b) => ["cancelled_student", "sick", "no_show"].includes(b.status));
  if (cancels.length) {
    const n = (st) => cancels.filter((b) => b.status === st).length;
    tiles.push(tile("🙋", "Abgesagt", `${cancels.length}×`, [n("cancelled_student") ? `${n("cancelled_student")}× abgesagt` : "", n("sick") ? `${n("sick")}× krank` : "", n("no_show") ? `${n("no_show")}× nicht da` : ""].filter(Boolean).join(" · ")));
  }
  return el("div", { class: "ov-grid" }, tiles);
}

// Kachel „Schaltkompetenz-Test“: bestanden / nicht bestanden (wiederholen) / geplant / offen
function schaltTestTile(tile, lesson, exams) {
  const passed = exams.find((e) => e.result === "passed");
  const last = exams[exams.length - 1];
  if (passed) return tile("🏁", "Schaltkompetenz-Test", "✓ bestanden", fmtDate(passed.exam_at), "ok");
  if (last && !last.result && new Date(last.exam_at).getTime() > Date.now()) return tile("🏁", "Schaltkompetenz-Test", "geplant", `${fmtDate(last.exam_at)} · ${fmtTime(last.exam_at)} Uhr`, "warn");
  if (last && last.result === "failed") return tile("🏁", "Schaltkompetenz-Test", "✗ nicht bestanden", `${fmtDate(last.exam_at)} – bitte wiederholen`, "warn");
  if (last) return tile("🏁", "Schaltkompetenz-Test", "Ergebnis offen", fmtDate(last.exam_at), "warn");
  if (lesson) return tile("🏁", "Schaltkompetenz-Test", "✓ gemacht", `${fmtDate(lesson.slots.starts_at)} · ${lesson.actual_minutes} Min.`, "ok");
  return tile("🏁", "Schaltkompetenz-Test", "offen", "15 Min. auf dem Schaltwagen", "warn");
}

// Minuten-Auswahl: Wert vorbelegt (Standard 90), mit −/+ im 5-Minuten-Takt änderbar.
// Auf die Zahl tippen → beliebige Minuten selbst eingeben (auch „krumme“ Werte).
// opts.fine = true: ohne Schnellwahl (für tatsächlich gefahrene Minuten)
// Schnellwahl beim Abhaken (Minuten); alles andere per Hand
const RESULT_MINUTES = [45, 60, 70, 75, 80, 90, 100, 105, 110];
function durationControl(initial, opts = {}) {
  const clamp = (v) => Math.min(600, Math.max(5, Math.round(Number(v) || 0)));
  const input = el("input", { type: "number", inputmode: "numeric", min: 5, max: 600, step: 1, value: clamp(initial), "aria-label": "Minuten" });
  const set = (v) => { input.value = clamp(v); input.dispatchEvent(new Event("input")); };
  const b = (label, fn) => el("button", { type: "button", class: "btn small ghost", onclick: fn }, label);
  const node = el("div", { class: "dur" },
    el("div", { class: "dur-row" },
      b("−15", () => set(+input.value - 15)),
      b("−5", () => set(+input.value - 5)),
      el("label", { class: "dur-field" }, input, el("span", {}, "Min.")),
      b("+5", () => set(+input.value + 5)),
      b("+15", () => set(+input.value + 15)),
    ),
    opts.result && feat("length_chips") ? el("div", { class: "chips dur-chips" }, RESULT_MINUTES.map((m) => b(`${m}`, () => set(m))))
      : opts.fine ? null : el("div", { class: "chips" }, [45, 90, 135].map((m) => b(`${m} Min.`, () => set(m)))),
  );
  input.addEventListener("focus", () => input.select());           // Antippen markiert die Zahl → direkt überschreiben
  input.addEventListener("change", () => (input.value = clamp(input.value)));
  return { node, input, set, get value() { return clamp(input.value); } };
}

function openModal(title, ...content) {
  openModal._n = (openModal._n || 0) + 1;
  modal.classList.remove("full-page");
  modalBody.replaceChildren(
    el("div", { class: "modal-head" },
      el("button", { class: "back", "aria-label": "Zurück", onclick: closeModal }, "‹ Zurück"),
      el("h3", {}, title),
      el("button", { class: "close", "aria-label": "Schließen", onclick: closeModal }, "×")),
    el("div", {}, ...content),
  );
  if (!modal.open) {
    modal.showModal();
    // Eintrag im Verlauf: Die Zurück-Taste/-Geste des Handys schließt das Fenster
    history.pushState({ tab: state.tab, modal: true }, "");
  }
}
function closeModal() {
  if (!modal.open) return;
  if (history.state && history.state.modal) history.back();   // → popstate schließt das Fenster
  else modal.close();
}

/* ---------------- Navigation (Tabs, Zurück) ---------------- */

// Startseite: für Fahrlehrer „☀️ Heute“ (außer ausgeschaltet), sonst der Kalender
const showToday = () => isAdmin() && !state.settings.hide_today;
const homeTab = () => (state.readonly ? "mine" : showToday() ? "today" : "calendar");

// Tab wechseln und im Verlauf merken, damit „Zurück“ funktioniert
function goTab(id) {
  if (state.tab === id) return render();
  history.pushState({ tab: id }, "");
  state.tab = id;
  render();
}
// Sichtbare Zurück-Taste: eine Seite zurück, sonst zum Kalender
function goBack() {
  if (history.state && history.state.tab && history.state.tab !== homeTab() && history.length > 1) history.back();
  else goTab(homeTab());
}
window.addEventListener("popstate", (e) => {
  if (modal.open) { modal.close(); return; }
  const tab = (e.state && e.state.tab) || homeTab();
  if (state.profile && tab !== state.tab) { state.tab = tab; render(); }
});
// Fenster mit Esc geschlossen → Verlaufseintrag mitnehmen
modal.addEventListener("close", () => { if (history.state && history.state.modal) history.back(); });
modal.addEventListener("click", (e) => { if (e.target === modal) closeModal(); });

// Wurde im Hintergrund „Abbrechen“ in einer Rückfrage gedrückt? (dann keine Erfolgsmeldung)
let lastConfirm = true;
const _confirm = window.confirm.bind(window);
window.confirm = (m) => (lastConfirm = _confirm(m));
async function busy(button, fn) {
  const t0 = Date.now(), n0 = openModal._n || 0;
  let saved = false;
  lastConfirm = true;
  if (button) { button.disabled = true; button.classList.add("working"); }
  try {
    await fn();
    saved = (toast._ok || 0) >= t0;
    if (saved || lastConfirm) scheduleBackup();
    // Jeder Knopf bestätigt sich: kam weder eine Meldung noch ein neues Fenster, kurz „Erledigt“ zeigen
    if (!saved && lastConfirm && (openModal._n || 0) === n0) { toast("Erledigt"); saved = true; }
  } catch (e) {
    fail(e);
    if (button) { button.classList.add("failed"); setTimeout(() => button.classList.remove("failed"), 700); }
  } finally { if (button) { button.disabled = false; button.classList.remove("working"); } }
  // Bleibt der Knopf sichtbar: kurz „✓ Gespeichert“ zeigen und gesperrt lassen (verhindert doppeltes Drücken)
  if (saved && button && button.isConnected && button.offsetParent !== null) {
    const old = button.textContent;
    button.textContent = "✓ Gespeichert"; button.classList.add("saved"); button.disabled = true;
    setTimeout(() => { button.textContent = old; button.classList.remove("saved"); button.disabled = false; }, 1400);
  }
}

/* ---------------- Rechtstexte (Impressum, Datenschutz, AGB) ---------------- */

function openLegal(key) {
  const t = (window.FSP_LEGAL_TEXTS || {})[key];
  if (!t) return;
  // "[bitte ergänzen]" gelb markieren, damit fehlende Angaben auffallen
  const para = (text) => {
    const parts = String(text).split(/(\[bitte ergänzen\])/);
    return el("p", {}, parts.map((x) => (x === "[bitte ergänzen]" ? el("span", { class: "missing" }, x) : x)));
  };
  openModal(t.title, el("div", { class: "legal" }, t.sections.map((sec) => [el("h4", {}, sec.h), sec.p.map(para)])));
}
document.getElementById("copyright").textContent = window.FSP_COPYRIGHT || "";
document.querySelectorAll("[data-legal]").forEach((b) => b.addEventListener("click", () => openLegal(b.dataset.legal)));
const legalLink = (key, text) => el("button", { type: "button", class: "linkbtn", onclick: () => openLegal(key) }, text);

/* ---------------- Start / Anmeldung ---------------- */

function configMissing() {
  return !cfg.SUPABASE_URL || cfg.SUPABASE_URL.startsWith("HIER") || !cfg.SUPABASE_ANON_KEY || cfg.SUPABASE_ANON_KEY.startsWith("HIER");
}

async function init() {
  if (configMissing()) {
    app.replaceChildren(el("div", { class: "card narrow" },
      el("h2", {}, "Fast fertig!"),
      el("p", {}, "Die App ist noch nicht mit der Datenbank verbunden. Trage in der Datei ", el("code", {}, "config.js"),
        " die Project URL und den anon-Key aus Supabase ein (siehe Anleitung in der README)."),
    ));
    return;
  }
  sb = window.supabase.createClient(cfg.SUPABASE_URL, cfg.SUPABASE_ANON_KEY);
  if (window.fspOffline) sb = window.fspOffline.wrap(sb);   // Offline-Modus (nur Fahrlehrer/innen, wenn eingeschaltet)

  sb.auth.onAuthStateChange((event, session) => {
    if (event === "PASSWORD_RECOVERY") { state.session = session; renderNewPassword(); return; }
    const changed = (session && session.user.id) !== (state.session && state.session.user.id);
    state.session = session;
    if (changed) setTimeout(loadUserAndRender, 0);
  });

  const { data } = await sb.auth.getSession();
  state.session = data.session;
  await loadUserAndRender();

  // Beim Zurückkehren zur Seite neu laden – aber nie, während jemand gerade etwas eingibt
  app.addEventListener("input", () => (state.dirty = true));
  app.addEventListener("click", (e) => { if (e.target.closest(".card button, .card details")) state.dirty = true; });
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible" && state.profile && !modal.open && !state.dirty) render();
  });
}

async function loadUserAndRender() {
  if (!state.session) { state.profile = null; renderUserbox(); renderAuth(); return; }
  try {
    const { data: profile, error } = await sb.from("profiles").select("*").eq("id", state.session.user.id).single();
    if (error) throw error;
    state.profile = profile;
    const teacherId = profile.role === "teacher" ? profile.id : profile.teacher_id;
    state.settings = { default_duration: 90, max_open: 3 };
    if (teacherId) {
      const { data: settings } = await sb.from("settings").select("*").eq("teacher_id", teacherId).maybeSingle();
      if (settings) state.settings = settings;
    }
    if (window.fspOffline) await window.fspOffline.configure(profile.id, profile.role === "teacher" && feat("offline"));
    if (profile.role === "teacher") loadPushPhones(true).catch(() => {});
    // Schüler: ist der Zugang wirklich aktiv (auch der Fahrlehrer nicht gesperrt)?
    state.active = !!(await sb.rpc(profile.role === "teacher" ? "is_teacher" : "is_active")).data;
    // Gesperrt / abgeschlossen / abgelaufen: noch 3 Monate die eigenen Fahrstunden ansehen (nichts buchen)
    // Prüfung bestanden (= Archiv): nur noch ansehen – keine Anfragen, keine Warteliste
    state.passed = profile.role === "student" && !!(await sb.rpc("student_passed", { p_id: profile.id })).data;
    state.readonly = profile.role === "student" && (state.passed ? state.active || !!(await sb.rpc("can_view_own")).data : !state.active && !!(await sb.rpc("can_view_own")).data);
    if (state.passed && state.readonly) state.active = false;
    // Neu registriert und wartet auf Freischaltung → Fahrlehrer einmal benachrichtigen
    if (profile.role === "student" && profile.status === "pending") {
      const k = "fsp_reg_notified_" + profile.id;
      let sent = false; try { sent = !!localStorage.getItem(k); } catch { /* egal */ }
      if (!sent) { sb.functions.invoke("notify", { body: { kind: "registered", ids: [profile.id], event: "registered" } }).catch(() => {}); try { localStorage.setItem(k, "1"); } catch { /* egal */ } }
    }
  } catch (e) { fail(e); }
  state.tab = homeTab();
  renderUserbox();
  render();
  if (isAdmin() && state.profile.status === "active") cleanupOldData();
  if (maybeShowTransfer()) return;
  setTimeout(() => { if (!maybeAskGender() && !maybeAskState() && !maybeAskInstall()) maybeAskPush(); }, 3600);  // nach dem Startbildschirm: erst Installieren, dann Mitteilungen
}

// Schüler/in wurde an eine/n andere/n Fahrlehrer/in übergeben → deutlich zeigen und bestätigen lassen
function maybeShowTransfer() {
  const p = state.profile;
  if (!p || p.role !== "student" || p.transfer_ack !== false) return false;
  const who = p.transfer_to_name || "deine/n neue/n Fahrlehrer/in";
  const seen = el("input", { type: "checkbox" });
  const ok = el("button", { class: "btn ok inst-big", disabled: true }, "✓ Verstanden");
  seen.addEventListener("change", () => (ok.disabled = !seen.checked));
  ok.onclick = () => busy(ok, async () => {
    const { error } = await sb.rpc("ack_transfer");
    if (error) throw error;
    p.transfer_ack = true;
    closeModal();
  });
  openModal("🔀 Neue/r Fahrlehrer/in",
    el("div", { class: "notice wish", style: "font-size:16px" }, "Ab sofort ist ", el("b", {}, who), " für deine Fahrstunden zuständig."),
    el("p", {}, "Du kannst jetzt nur noch Fahrstunden bei ", el("b", {}, who), " anfragen. Offene Anfragen und geplante Fahrstunden bei deinem bisherigen Fahrlehrer wurden abgesagt."),
    p.transferred_at ? el("p", { class: "muted small" }, `Übergeben am ${fmtDay(p.transferred_at)}.`) : null,
    el("label", { class: "check" }, seen, el("span", {}, `Ich habe zur Kenntnis genommen, dass ${who} jetzt mein/e Fahrlehrer/in ist.`)),
    ok);
  return true;
}

// Daten älter als 15 Monate automatisch löschen – beim Fahrlehrer höchstens einmal am Tag (still im Hintergrund)
async function cleanupOldData() {
  const key = "fsp_cleanup_" + state.profile.id, today = dateInput(new Date());
  try { if (localStorage.getItem(key) === today) return; } catch { /* egal */ }
  const { data, error } = await sb.rpc("cleanup_old_data");
  if (error) return;  // z. B. Datenbank noch nicht aktualisiert – nächstes Mal wieder versuchen
  try { localStorage.setItem(key, today); } catch { /* egal */ }
  const n = data || {};
  const parts = [n.slots ? `${n.slots} Termin${n.slots === 1 ? "" : "e"}` : "", n.students ? `${n.students} Schüler` : ""].filter(Boolean);
  if (parts.length) toast(`🧹 Älter als 15 Monate – gelöscht: ${parts.join(", ")}.`);
}

// Schüler ist (noch) nicht freigeschaltet oder wurde gesperrt
// Fahrlehrer mit vom Haupt-Admin vergebenem Passwort: erst eigenes Passwort festlegen
function renderForcePassword() {
  const pw1 = el("input", { type: "password", minlength: 6, autocomplete: "new-password" });
  const pw2 = el("input", { type: "password", minlength: 6, autocomplete: "new-password" });
  const btn = el("button", { class: "btn" }, "Passwort speichern & weiter");
  btn.onclick = () => busy(btn, async () => {
    if (pw1.value.length < 6) throw new Error("Mindestens 6 Zeichen");
    if (pw1.value !== pw2.value) throw new Error("Die beiden Passwörter stimmen nicht überein");
    const { error } = await sb.auth.updateUser({ password: pw1.value });
    if (error) throw new Error(/different|same/i.test(error.message) ? "Bitte ein anderes Passwort als das bisherige wählen" : error.message);
    const { error: e2 } = await sb.rpc("password_changed");
    if (e2) throw e2;
    toast("Dein neues Passwort ist gespeichert.");
    await loadUserAndRender();
  });
  app.replaceChildren(el("div", { class: "card narrow" },
    el("h2", {}, "Willkommen! Bitte eigenes Passwort festlegen"),
    el("p", {}, "Du hast ein Passwort vom Haupt-Admin bekommen. Lege jetzt dein eigenes fest – nur du kennst es dann."),
    el("label", {}, "Neues Passwort (mind. 6 Zeichen)"), pw1,
    el("label", {}, "Neues Passwort wiederholen"), pw2,
    el("div", { class: "actions" }, btn)));
}

function renderWaiting() {
  const p = state.profile;
  // Zugang abgelaufen (Befristung)?
  if (p.status === "active" && (p.role === "teacher" || p.teacher_id)) {
    app.replaceChildren(el("div", { class: "card narrow" },
      el("h2", {}, "⏳ Zugang abgelaufen"),
      el("p", {}, p.role === "teacher"
        ? (p.school_id
          ? "Die Laufzeit deines Zugangs ist abgelaufen. Bitte wende dich an deine Fahrschule, um sie zu verlängern. Deine Daten und Schüler bleiben gespeichert."
          : "Die Laufzeit deines Zugangs ist abgelaufen. Bitte wende dich an den Betreiber der App, um sie zu verlängern. Deine Daten und Schüler bleiben gespeichert.")
        : state.passed
          ? "🎉 Herzlichen Glückwunsch zur bestandenen Prüfung! Dein Zugang ist jetzt beendet. Falls du noch etwas brauchst, melde dich bei deinem Fahrlehrer."
          : "Dein Zugang ist abgelaufen. Bitte wende dich an deinen Fahrlehrer – er kann ihn mit einem Tipp verlängern. Deine Fahrstunden bleiben gespeichert."),
      el("div", { class: "actions" },
        el("button", { class: "btn", onclick: () => loadUserAndRender() }, "↻ Erneut prüfen"),
        el("button", { class: "btn ghost", onclick: (e) => logout(e.currentTarget) }, "‹ Zur Anmeldung / anderes Konto"))));
    return;
  }
  const blocked = p.status !== "pending";
  const noTeacher = p.role === "student" && !p.teacher_id;
  app.replaceChildren(el("div", { class: "card narrow" },
    el("h2", {}, noTeacher ? "Kein Fahrlehrer zugeordnet" : blocked ? (p.role === "teacher" ? "Zugang nicht aktiv" : "🎓 Ausbildung abgeschlossen") : "Fast geschafft – warte auf Freischaltung"),
    el("p", {}, noTeacher
      ? "Dein Konto ist keinem Fahrlehrer zugeordnet. Bitte registriere dich über den Link, den dir dein Fahrlehrer geschickt hat, oder sprich ihn direkt an."
      : blocked
      ? (p.role === "teacher" ? "Dein Fahrlehrer-Zugang ist gesperrt. Bitte wende dich an den Betreiber der App."
        : "Deine Ausbildung ist abgeschlossen – herzlichen Glückwunsch und allzeit gute Fahrt! Bei Fragen wende dich bitte direkt an deinen Fahrlehrer.")
      : `Hallo ${p.first_name || ""}! Deine Anmeldung ist angekommen. Dein Fahrlehrer muss dich noch freischalten – danach siehst du hier den Kalender und kannst Fahrstunden anfragen.`),
    el("div", { class: "actions" },
      blocked ? null : el("button", { class: "btn", onclick: () => loadUserAndRender() }, "↻ Erneut prüfen"),
      el("button", { class: "btn ghost", onclick: (e) => logout(e.currentTarget) }, "‹ Zur Anmeldung / anderes Konto")),
  ));
}

// 🔄 Offline-Modus: Anzeige oben (online/offline, wartende Änderungen) – antippen = jetzt synchronisieren
const syncBtn = el("button", { class: "btn small sync-chip", hidden: true, title: "Synchronisieren" });
function paintSync(st) {
  st = st || (window.fspOffline ? window.fspOffline.status() : { enabled: false });
  syncBtn.hidden = !st.enabled;
  if (!st.enabled) return;
  syncBtn.classList.toggle("off", !!st.offline);
  syncBtn.classList.toggle("warn", !!(st.failed && st.failed.length));
  syncBtn.textContent = st.syncing ? "🔄 …" : st.offline ? `📴 Offline${st.pending ? ` · ${st.pending}` : ""}` : st.pending ? `🔄 ${st.pending}` : "🔄";
  syncBtn.title = st.offline ? `Offline – ${st.pending} Änderung(en) warten aufs Hochladen` : st.pending ? `${st.pending} Änderung(en) warten – antippen zum Synchronisieren` : "Alles synchronisiert – antippen zum Synchronisieren";
}
syncBtn.onclick = () => openSyncModal();
const syncChip = () => (paintSync(), syncBtn);
window.addEventListener("fsp-offline", (e) => paintSync(e.detail));
window.addEventListener("fsp-synced", (e) => {
  const d = e.detail || {};
  if (d.done) toast(`🔄 Synchronisiert: ${d.done} Änderung${d.done === 1 ? "" : "en"} hochgeladen.`);
  else if (d.manual) toast("🔄 Alles ist synchronisiert.");
  if (d.failed && d.failed.length) toast(`⚠️ ${d.failed.length} Änderung(en) konnten nicht übernommen werden – oben auf 🔄 tippen.`, true);
  if (state.profile && !modal.open && !state.dirty) render();
});
function openSyncModal() {
  const st = window.fspOffline.status();
  const go = el("button", { class: "btn ok" }, "🔄 Jetzt synchronisieren");
  go.onclick = () => busy(go, async () => { await window.fspOffline.sync(); closeModal(); });
  const when = (x) => (x ? `${fmtDay(x)} ${fmtTime(x)} Uhr` : "–");
  openModal("🔄 Synchronisieren",
    el("p", {}, st.offline ? "📴 Gerade kein Internet. Du kannst normal weiterarbeiten – alles wird gespeichert und hochgeladen, sobald wieder eine Verbindung da ist." : "🟢 Online."),
    el("p", { class: "small" }, st.pending ? `⏳ ${st.pending} Änderung(en) warten aufs Hochladen.` : "✓ Keine wartenden Änderungen."),
    el("p", { class: "small muted" }, `Zuletzt synchronisiert: ${when(st.lastSync)} · Daten auf dem Gerät vom: ${when(st.refreshedAt)}`),
    el("p", { class: "small muted" }, "Mitteilungen an Schüler/innen gehen erst raus, wenn hochgeladen ist."),
    st.failed.length ? el("div", { class: "notice danger" },
      el("b", {}, `⚠️ ${st.failed.length} Änderung(en) konnten nicht übernommen werden`),
      el("div", { class: "small" }, "Meist hat sich in der Zwischenzeit online etwas geändert (z. B. Termin schon vergeben). Bitte kurz prüfen und neu eintragen."),
      st.failed.slice(-10).map((f) => el("div", { class: "small" }, `• ${when(f.at)}: ${f.what} – ${f.msg}`)),
      el("button", { class: "btn small ghost", onclick: () => { window.fspOffline.clearFailed(); closeModal(); } }, "Gelesen – Liste leeren")) : null,
    el("div", { class: "actions" }, st.offline ? null : go, el("button", { class: "btn ghost", onclick: closeModal }, "Schließen")));
}
function renderUserbox() {
  if (!state.profile) { userbox.replaceChildren(); return; }
  userbox.replaceChildren(...[
    el("span", {}, fullName(state.profile)),
    isAdmin() ? el("span", { class: "badge admin" }, isOwner() ? "Haupt-Admin" : isSchoolAdmin() ? "Fahrschul-Admin" : "Fahrlehrer") : null,
    isAdmin() ? syncChip() : null,
    isAdmin() ? el("button", { class: "btn small", onclick: openLinkModal, "aria-label": "Schüler-Link", title: "Schüler-Link" }, "🔗", el("span", { class: "hide-sm" }, " Schüler-Link")) : null,
    !isAdmin() && state.settings.display_name ? el("span", { class: "small muted" }, "· Fahrlehrer " + state.settings.display_name) : null,
    el("button", { class: "btn small ghost", onclick: (e) => logout(e.currentTarget) }, "Abmelden"),
  ].filter(Boolean));
}

// Abmelden – klappt immer, auch ohne Netz oder mit abgelaufener Anmeldung:
// erst auf diesem Gerät abmelden, die Sitzung beim Server nur nebenbei beenden.
async function logout(btn) {
  const waiting = window.fspOffline ? window.fspOffline.pendingCount() : 0;
  if (waiting && !confirm(`⚠️ ${waiting} Änderung(en) sind noch nicht hochgeladen (offline gespeichert). Sie bleiben auf diesem Gerät und werden nach dem nächsten Anmelden hochgeladen. Trotzdem abmelden?`)) return;
  if (btn) { btn.disabled = true; btn.textContent = "Abmelden …"; }
  if (modal.open) modal.close();
  // Mitteilungen für dieses Gerät abmelden (sonst bekäme der nächste Nutzer am Gerät fremde Mitteilungen)
  try { if (pushSupported()) await Promise.race([disablePush(), new Promise((r) => setTimeout(r, 1500))]); } catch { /* egal */ }
  const timeout = new Promise((r) => setTimeout(r, 3000));
  try { await Promise.race([sb.auth.signOut({ scope: "local" }), timeout]); } catch { /* egal – unten wird trotzdem abgemeldet */ }
  try { Object.keys(localStorage).filter((k) => k.startsWith("sb-")).forEach((k) => localStorage.removeItem(k)); } catch { /* privater Modus */ }
  state.session = null;
  state.tab = "calendar";
  history.replaceState({}, "");
  await loadUserAndRender();
}

// Klick auf „Easy Fahrstundenplaner“ oben → Startseite (Heute bzw. Kalender)
document.querySelector(".topbar .brand").addEventListener("click", () => {
  if (!state.profile) return;
  if (modal.open) modal.close();
  window.scrollTo({ top: 0, behavior: "smooth" });
  const home = homeTab();
  if (state.tab === home) return render();
  history.pushState({ tab: home }, "");
  state.tab = home;
  render();
});

// Kürzel des Fahrlehrers aus dem Link (?l=…), auf diesem Gerät gemerkt
function urlTeacherSlug() {
  const fromUrl = new URLSearchParams(location.search).get("l");
  try {
    if (fromUrl) localStorage.setItem("fsp_teacher", fromUrl.toLowerCase());
    return (fromUrl || localStorage.getItem("fsp_teacher") || "").toLowerCase();
  } catch { return (fromUrl || "").toLowerCase(); }
}

function renderAuth(mode = (urlTeacherSlug() && new URLSearchParams(location.search).get("l") ? "register" : "login")) {
  const email = el("input", { type: "email", autocomplete: "email", required: true });
  const pw = el("input", { type: "password", autocomplete: mode === "login" ? "current-password" : "new-password", minlength: 6, required: true });
  const first = el("input", { autocomplete: "given-name", required: true });
  const last = el("input", { autocomplete: "family-name", required: true });
  const licenseClass = el("select", { required: true },
    el("option", { value: "" }, "Bitte wählen …"),
    LICENSE_CLASSES.map((c) => el("option", { value: c }, c === "B" ? "B (Schaltwagen)" : c === "B197" ? "B197 (Automatik-Prüfung + Schalt-Schulung)" : c)));
  const glasses = el("input", { type: "checkbox" });
  const conversion = el("input", { type: "checkbox" });
  const phone = el("input", { type: "tel", autocomplete: "tel", placeholder: "z. B. 0151 23456789", required: mode === "register" });
  let regGender = null;
  // Sehhilfe ist ein Gesundheitsdatum → nur mit ausdrücklicher Einwilligung (Art. 9 DSGVO)
  const glassesConsent = el("input", { type: "checkbox" });
  const glassesConsentRow = el("label", { class: "check", hidden: true }, glassesConsent,
    el("span", { class: "small" }, "Ich willige ein, dass die Angabe „Sehhilfe“ gespeichert und meinem Fahrlehrer angezeigt wird. Widerruf jederzeit im Profil möglich."));
  glasses.addEventListener("change", () => { glassesConsentRow.hidden = !glasses.checked; if (!glasses.checked) glassesConsent.checked = false; });
  const terms = el("input", { type: "checkbox" });
  const submit = el("button", { class: "btn", type: "submit" }, mode === "login" ? "Anmelden" : "Registrieren");

  // Fahrlehrer aus dem Link (?l=kuersat) – sonst Auswahl
  const linkSlug = urlTeacherSlug();
  const teacherSel = el("select", { required: true }, el("option", { value: "" }, "Lädt …"));
  const teacherInfo = el("p", { class: "notice", hidden: true });
  const teacherWrap = el("div", {}, el("label", {}, "Mit welchem Fahrlehrer fährst du?"), teacherSel);
  const studentOnly = el("div", {});   // Felder nur für Schüler (bei der Ersteinrichtung ausgeblendet)
  let firstSetup = false;
  if (mode === "register") sb.rpc("public_teachers").then(({ data, error }) => {
    if (error) return fail(error);
    const list = data || [];
    if (!list.length) {
      // Allererste Registrierung: noch kein Fahrlehrer vorhanden → Betreiber legt sein Konto an
      firstSetup = true;
      [teacherSel, licenseClass, phone].forEach((x) => (x.required = false));
      teacherWrap.hidden = true;
      studentOnly.hidden = true;
      teacherInfo.hidden = false;
      teacherInfo.replaceChildren(el("b", {}, "Erste Einrichtung: "),
        "Es ist noch kein Fahrlehrer angelegt. Registriere dich hier als Betreiber – danach wirst du per Befehl in Supabase zum Haupt-Admin.");
      return;
    }
    teacherSel.replaceChildren(el("option", { value: "" }, "Bitte deinen Fahrlehrer wählen …"),
      ...list.map((t) => el("option", { value: t.slug }, t.display_name)));
    const match = list.find((t) => t.slug === linkSlug);
    if (match) teacherSel.value = match.slug;   // alter Kürzel-Link (?l=…) wählt nur vor
  });

  const form = el("form", {
    onsubmit: (e) => {
      e.preventDefault();
      busy(submit, async () => {
        if (mode === "login") {
          const { error } = await sb.auth.signInWithPassword({ email: email.value.trim(), password: pw.value });
          if (error) throw new Error(error.message === "Invalid login credentials" ? "E-Mail oder Passwort falsch" : error.message);
        } else {
          if (!firstSetup && !waNumber(phone.value)) throw new Error("Bitte eine gültige WhatsApp-Nummer angeben, z. B. 0151 23456789");
          if (glasses.checked && !glassesConsent.checked) throw new Error("Bitte die Einwilligung zur Angabe „Sehhilfe“ bestätigen – oder den Haken bei Sehhilfe entfernen.");
          if (!terms.checked) throw new Error("Bitte den Nutzungsbedingungen zustimmen.");
          if (!regGender) throw new Error("Bitte die Anrede wählen (Frau oder Mann).");
          const { data, error } = await sb.auth.signUp({
            email: email.value.trim(), password: pw.value,
            options: {
              data: {
                first_name: first.value.trim(), last_name: last.value.trim(),
                license_class: licenseClass.value, needs_glasses: glasses.checked && glassesConsent.checked, is_conversion: conversion.checked,
                phone: phone.value.trim(), teacher: teacherSel.value, accepted_terms: true, gender: regGender,
              },
              emailRedirectTo: location.origin + location.pathname },
          });
          if (error) throw error;
          if (data.session) { try { await sb.rpc("set_my_gender", { p_gender: regGender }); } catch { /* wird nach dem Anmelden erfragt */ } }
          if (!data.session) {
            app.replaceChildren(el("div", { class: "card narrow" },
              el("h2", {}, "Fast geschafft"),
              el("p", {}, "Wir haben dir eine E-Mail geschickt. Klicke auf den Link darin, um dein Konto zu bestätigen. Danach kannst du dich hier anmelden."),
              el("button", { class: "btn ghost", onclick: () => renderAuth("login") }, "Zur Anmeldung")));
          }
        }
      });
    },
  },
    mode === "register" ? el("div", { class: "row" },
      el("div", {}, el("label", {}, "Vorname"), first),
      el("div", {}, el("label", {}, "Nachname"), last)) : null,
    mode === "register" ? [
      el("label", {}, "Anrede"), genderPicker(null, (g) => (regGender = g)),
      teacherInfo, teacherWrap,
      (studentOnly.append(
        el("label", {}, "Führerscheinklasse"), licenseClass,
        el("label", { class: "check" }, glasses, "Ich brauche eine Sehhilfe (Brille / Kontaktlinsen)"),
        glassesConsentRow,
        el("label", { class: "check" }, conversion, "Ich bin Umschreiber (habe schon einen ausländischen Führerschein)"),
        el("label", {}, "Deine WhatsApp-Nummer"), phone,
        el("p", { class: "muted small", style: "margin:4px 0 0" }, "Darüber schickt dir dein Fahrlehrer Angebote und Bestätigungen.")), studentOnly),
    ] : null,
    el("label", {}, "E-Mail"), email,
    el("label", {}, "Passwort" + (mode === "register" ? " (mind. 6 Zeichen)" : "")), pw,
    mode === "register" ? el("label", { class: "check" }, terms,
      el("span", { class: "small" }, "Ich akzeptiere die ", legalLink("agb", "Nutzungsbedingungen"),
        " (u. a.: Fahrstunden sind nach Bestätigung verbindlich, Absagen nach Vortag 18 Uhr kostenpflichtig) und habe die ",
        legalLink("datenschutz", "Datenschutzerklärung"), " gelesen.")) : null,
    el("div", { class: "actions" }, submit),
  );

  app.replaceChildren(el("div", { class: "card narrow" },
    el("div", { class: "tabs" },
      el("button", { type: "button", class: "tab" + (mode === "login" ? " active" : ""), onclick: () => renderAuth("login") }, "Anmelden"),
      el("button", { type: "button", class: "tab" + (mode === "register" ? " active" : ""), onclick: () => renderAuth("register") }, "Neu registrieren")),
    el("p", { class: "muted small" }, mode === "login"
      ? "Melde dich an, um Fahrstunden zu sehen und zu buchen."
      : "Einmal registrieren mit Vor- und Nachnamen – danach kannst du freie Fahrstunden anfragen."),
    form,
    mode === "login" ? el("p", { class: "small" }, el("a", {
      href: "#", onclick: (e) => {
        e.preventDefault();
        if (!email.value.trim()) { toast("Bitte zuerst deine E-Mail eintragen.", true); return; }
        sb.auth.resetPasswordForEmail(email.value.trim(), { redirectTo: location.origin + location.pathname })
          .then(({ error }) => error ? fail(error) : toast("E-Mail zum Zurücksetzen wurde verschickt."));
      },
    }, "Passwort vergessen?")) : null,
    installHint(),
  ));
}

/* ---------------- Als App installieren (iPhone/Android) ---------------- */

let installPrompt = null;  // Android/Chrome: Installations-Dialog, den wir auf Knopfdruck zeigen
window.addEventListener("beforeinstallprompt", (e) => { e.preventDefault(); installPrompt = e; });
if ("serviceWorker" in navigator && location.protocol !== "file:") {
  // Neue Version übernommen → Seite einmal neu laden, damit sie sofort gilt (nicht beim allerersten Start)
  const hadController = !!navigator.serviceWorker.controller;
  let reloading = false;
  navigator.serviceWorker.addEventListener("controllerchange", () => {
    if (!hadController || reloading || document.querySelector("dialog[open]") || state.dirty) return;
    reloading = true;
    location.reload();
  });
  window.addEventListener("load", () => navigator.serviceWorker.register("sw.js", { updateViaCache: "none" }).then((reg) => {
    // Beim Zurückkehren in die App nach Updates schauen
    document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") reg.update().catch(() => {}); });
  }).catch(() => {}));
}
// Fahrstunde vorbei, aber noch nicht abgehakt → Fenster: gefahren (Minuten änderbar) oder nicht gefahren
const askLater = (id, hours) => { try { localStorage.setItem("fsp_ask_" + id, String(Date.now() + hours * 3600000)); } catch { /* egal */ } };
const askedLater = (id) => { try { return +(localStorage.getItem("fsp_ask_" + id) || 0) > Date.now(); } catch { return false; } };
let askingDone = false;
// Termin konnte nach einer Absage nicht ganz zur ersten Zeit zurück (dort ist jetzt eine andere Fahrstunde):
// Die Datenbank hat die freie Lücke berechnet – unter 60 Min. fragt die App nach.
async function askSlotReview() {
  const { data, error } = await sb.from("slots").select("id,starts_at,duration_min,review_start,review_dur")
    .eq("teacher_id", state.profile.id).not("review_start", "is", null).gte("review_start", new Date().toISOString()).order("review_start").limit(1);
  if (error || !data || !data.length) return false;
  const x = data[0];
  const clear = { review_start: null, review_dur: null };
  const take = el("button", { class: "btn ok", hidden: !(x.review_dur >= 15) }, `✓ ${x.review_dur} Min. ab ${fmtTime(x.review_start)} Uhr freigeben`);
  take.onclick = () => busy(take, async () => {
    const { error: e } = await sb.from("slots").update({ starts_at: x.review_start, duration_min: x.review_dur, original_start: null, ...clear }).eq("id", x.id);
    if (e) throw e;
    closeModal(); toast(`Freigegeben: ${fmtRange(x.review_start, x.review_dur)} Uhr.`); render();
  });
  const keep = el("button", { class: "btn" }, `So lassen (${fmtRange(x.starts_at, x.duration_min)} Uhr)`);
  keep.onclick = () => busy(keep, async () => {
    const { error: e } = await sb.from("slots").update({ original_start: null, ...clear }).eq("id", x.id);
    if (e) throw e;
    closeModal(); render();
  });
  const del = el("button", { class: "btn danger" }, "Termin löschen");
  del.onclick = () => busy(del, async () => {
    const { error: e } = await sb.from("slots").delete().eq("id", x.id);
    if (e) throw e;
    closeModal(); toast("Termin gelöscht."); render();
  });
  openModal("⚠️ Wenig Zeit frei",
    el("p", {}, "Eine abgesagte Fahrstunde sollte wieder zu ihrer ersten Zeit frei werden. Dort ist inzwischen aber eine andere Fahrstunde eingetragen."),
    el("p", {}, el("b", {}, fmtDate(x.review_start)), el("br"),
      x.review_dur >= 15 ? `Frei wären nur noch ${x.review_dur} Min. (${fmtRange(x.review_start, x.review_dur)} Uhr).` : "Dort ist keine Zeit mehr frei."),
    el("p", { class: "muted small" }, `Der Termin steht im Moment um ${fmtRange(x.starts_at, x.duration_min)} Uhr.`),
    el("div", { class: "actions" }, take, keep, del));
  return true;
}
async function askFinishedLessons() {
  if (askingDone || !state.profile || !isAdmin() || !state.active || document.hidden || modal.open || state.dirty || !feat("ask_finished")) return;
  askingDone = true;
  try {
    if (maybeAskGender()) return;   // Anrede zuerst (falls noch nicht gespeichert)
    if (await askSlotReview()) return;
    const now = Date.now(), since = new Date(now - 7 * 86400000).toISOString(), until = new Date(now).toISOString();
    const [bk, ow] = await Promise.all([
      sb.from("bookings").select("id,status,actual_minutes,lesson_type,student_id,lesson_topics,profiles(first_name,last_name,license_class,is_conversion),slots!inner(id,starts_at,duration_min,teacher_id)")
        .eq("status", "confirmed").is("actual_minutes", null).eq("slots.teacher_id", state.profile.id).gte("slots.starts_at", since).lt("slots.starts_at", until),
      sb.from("own_entries").select("id,kind,lesson_type,student_name,starts_at,duration_min,done").eq("teacher_id", state.profile.id)
        .eq("kind", "lesson").eq("done", false).gte("starts_at", since).lt("starts_at", until),
    ]);
    const ended = (start, dur) => new Date(start).getTime() + dur * 60000 <= now;
    const list = (bk.data || []).filter((b) => b.slots && ended(b.slots.starts_at, b.slots.duration_min))
      .map((b) => ({ id: b.id, own: false, b, name: fullName(b.profiles), start: b.slots.starts_at, dur: b.slots.duration_min }))
      .concat((ow.data || []).filter((x) => ended(x.starts_at, x.duration_min))
        .map((x) => ({ id: x.id, own: true, x, name: x.student_name, start: x.starts_at, dur: x.duration_min })))
      .filter((x) => !askedLater(x.id)).sort((a, b) => a.start.localeCompare(b.start));
    if (!list.length || modal.open) return;
    const it = list[0];
    const dur = durationControl(it.dur, { result: true });
    const kind = !it.own && askSchalt(it.b) ? schaltPicker(it.b.lesson_type, (t) => { if (t === "schaltpruefung") dur.set(15); }) : null;
    const yes = el("button", { class: "btn ok inst-big" });
    const syncYes = () => (yes.textContent = `✓ Gefahren – ${dur.value} Min. abhaken`);
    dur.input.addEventListener("input", syncYes); syncYes();
    const box = it.own ? null : afterLessonBox(it.b);
    const trainBtn = it.own || !feat("training_tick") ? null : el("button", { class: "btn" }, "📈 Ausbildungsstand eingeben und abhaken");
    if (trainBtn) trainBtn.onclick = () => openTrainingTick(it.b, it.b.student_id, dur.value, kind ? kind.value : it.b.lesson_type, box, (msg) => {
      toast(msg); render(); setTimeout(askFinishedLessons, 1200); });
    yes.onclick = () => busy(yes, async () => {
      const { error } = it.own
        ? await sb.from("own_entries").update({ done: true, duration_min: dur.value }).eq("id", it.id)
        : await sb.from("bookings").update({ actual_minutes: dur.value, lesson_type: kind ? kind.value : it.b.lesson_type || "normal" }).eq("id", it.id);
      if (error) throw error;
      if (box) await box.save();
      if (!it.own) tickPush(it.id);
      toast(`${it.name}: ${dur.value} Min. gefahren`);
      closeModal(); render();
      setTimeout(askFinishedLessons, 1200);   // gleich die nächste, falls noch eine offen ist
    });
    const no = el("button", { class: "btn danger" }, "✗ Nicht gefahren");
    no.onclick = () => busy(no, async () => {
      if (it.own) {
        if (!confirm(`Nicht gefahren: Eintrag „${it.name}“ entfernen?`)) return;
        const { error } = await sb.from("own_entries").delete().eq("id", it.id);
        if (error) throw error;
        toast(`${it.name}: nicht gefahren – Eintrag entfernt.`);
        closeModal(); render();
        setTimeout(askFinishedLessons, 1200);
        return;
      }
      openAdminSlot(it.b.slots.id);   // dort Grund wählen (krank, abgesagt, nicht erschienen …)
    });
    const later = el("button", { class: "btn ghost" }, "Später fragen");
    later.onclick = () => { askLater(it.id, 2); closeModal(); };
    openModal("🚗 Fahrstunde vorbei",
      el("p", {}, "Bist du die Fahrstunde gefahren?"),
      el("p", {}, el("b", {}, it.name), el("br"), `${fmtDate(it.start)}, ${fmtRange(it.start, it.dur)} Uhr`),
      kind ? [el("label", {}, "Was war es?"), kind.node] : null,
      el("label", {}, "Gefahrene Minuten (bei Bedarf ändern)"), dur.node,
      box ? box.node : null,
      el("div", { class: "actions" }, yes),
      trainBtn ? el("div", { class: "actions", style: "margin-top:0" }, trainBtn) : null,
      el("div", { class: "actions" }, no, later),
      list.length > 1 ? el("p", { class: "muted small", style: "margin:8px 0 0" }, `Noch ${list.length - 1} weitere nicht abgehakte Fahrstunde${list.length === 2 ? "" : "n"}.`) : null);
  } catch (e) { console.warn(e); }
  finally { askingDone = false; }
}
setInterval(askFinishedLessons, 60000);
document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") setTimeout(askFinishedLessons, 1500); });
window.addEventListener("load", () => setTimeout(askFinishedLessons, 4000));

const isInstalled = () => matchMedia("(display-mode: standalone)").matches || navigator.standalone === true;
const isIOS = () => /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
function openInstallHelp() {
  if (installPrompt) {
    installPrompt.prompt();
    installPrompt.userChoice.finally(() => (installPrompt = null));
    return;
  }
  openModal("📲 Als App installieren",
    el("h3", {}, "iPhone / iPad (Safari)"),
    el("ol", {},
      el("li", {}, "Diese Seite in ", el("b", {}, "Safari"), " öffnen."),
      el("li", {}, "Unten auf ", el("b", {}, "Teilen"), " tippen (Quadrat mit Pfeil nach oben)."),
      el("li", {}, el("b", {}, "„Zum Home-Bildschirm“"), " wählen und auf ", el("b", {}, "„Hinzufügen“"), " tippen.")),
    el("h3", {}, "Android (Chrome)"),
    el("ol", {},
      el("li", {}, "Diese Seite in ", el("b", {}, "Chrome"), " öffnen."),
      el("li", {}, "Oben rechts auf ", el("b", {}, "⋮"), " tippen."),
      el("li", {}, el("b", {}, "„App installieren“"), " bzw. ", el("b", {}, "„Zum Startbildschirm hinzufügen“"), " wählen.")),
    el("p", { class: "muted small" }, "Danach startet „Easy Fahrstunden“ wie eine normale App vom Startbildschirm – ohne Adresszeile. Du bleibst angemeldet."));
}
// Einmal nach der Anmeldung: geführte Installation aufs Handy (Android mit einem Knopf, iPhone mit Bild-Anleitung)
const ICON_SHARE = '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3v12"/><path d="M7.5 7.5 12 3l4.5 4.5"/><path d="M6 11H5a1 1 0 0 0-1 1v8a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-8a1 1 0 0 0-1-1h-1"/></svg>';
const ICON_ADD = '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><rect x="4" y="4" width="16" height="16" rx="4"/><path d="M12 8v8M8 12h8"/></svg>';
function maybeAskInstall() {
  if (!state.profile || isInstalled() || document.querySelector("dialog[open]")) return false;
  const mobile = isIOS() || /android/i.test(navigator.userAgent);
  if (!mobile) return false;
  const key = "fsp_install_asked_" + state.profile.id;
  try { if (localStorage.getItem(key)) return false; localStorage.setItem(key, "1"); } catch { return false; }
  const icon = (svg) => { const i = el("span", { class: "inst-ico" }); i.innerHTML = svg; return i; };
  const step = (n, ...content) => el("div", { class: "inst-step" }, el("span", { class: "inst-n" }, String(n)), el("div", {}, ...content));
  const intro = el("p", {}, "Mit der App auf dem Startbildschirm bist du mit ", el("b", {}, "einem Tipp"), " drin – wie bei einer normalen App – und bekommst ", el("b", {}, "Mitteilungen"), ", z. B. wenn eine Fahrstunde bestätigt oder abgesagt wird.");
  const later = el("button", { class: "btn ghost", onclick: () => { closeModal(); toast("Du findest die Anleitung jederzeit unter " + (isAdmin() ? "„Einstellungen“." : "„Profil“.")); } }, "Später");
  if (isIOS()) {
    openModal("📲 App aufs iPhone holen",
      intro,
      el("div", { class: "inst-steps" },
        step(1, "Tippe in ", el("b", {}, "Safari"), " auf ", el("b", {}, "Teilen"), " ", icon(ICON_SHARE), el("div", { class: "muted small" }, "unten in der Leiste – oder erst auf „…“")),
        step(2, "Wähle ", el("b", {}, "„Zum Home-Bildschirm“"), " ", icon(ICON_ADD), el("div", { class: "muted small" }, "evtl. etwas nach unten wischen")),
        step(3, "Oben rechts auf ", el("b", {}, "„Hinzufügen“"), " tippen – fertig! 🎉")),
      el("p", { class: "muted small" }, "Danach die App über das neue Symbol „Easy Fahrstunden“ auf dem Startbildschirm öffnen."),
      el("div", { class: "inst-arrow", "aria-hidden": "true" }, "⬇"),
      el("div", { class: "actions" }, el("button", { class: "btn ok", onclick: closeModal }, "Verstanden"), later));
    return true;
  }
  // Android: Chrome bietet den Installations-Dialog per Knopf an
  const install = el("button", { class: "btn ok inst-big" }, "📲 App installieren");
  install.onclick = async () => {
    if (!installPrompt) return openInstallHelp();
    installPrompt.prompt();
    const { outcome } = await installPrompt.userChoice.catch(() => ({}));
    installPrompt = null;
    closeModal();
    if (outcome === "accepted") toast("🎉 Installiert – du findest „Easy Fahrstunden“ jetzt auf dem Startbildschirm.");
  };
  openModal("📲 App aufs Handy holen",
    intro,
    installPrompt ? el("p", { class: "small" }, "Ein Tipp auf den Knopf – dann noch „Installieren“ bestätigen. Fertig!")
      : el("div", { class: "inst-steps" },
          step(1, "Oben rechts auf ", el("b", {}, "⋮"), " tippen (Menü)."),
          step(2, el("b", {}, "„App installieren“"), " bzw. ", el("b", {}, "„Zum Startbildschirm hinzufügen“"), " wählen.")),
    el("div", { class: "actions" }, installPrompt ? install : el("button", { class: "btn ok", onclick: closeModal }, "Verstanden"), later));
  return true;
}

function installHint() {
  if (isInstalled()) return null;
  return el("p", { class: "small", style: "margin-top:12px" },
    el("a", { href: "#", onclick: (e) => { e.preventDefault(); openInstallHelp(); } }, "📲 Als App auf dem Handy installieren"));
}
// Startbildschirm: beim App-Start und jedes Mal, wenn die App aus dem Hintergrund wieder geöffnet wird
// (~3 Sek., Antippen überspringt). Nicht beim bloßen Neuladen und nie mitten in einem offenen Fenster oder beim Tippen.
const splash = (() => {
  const first = document.getElementById("splash");
  if (!first) return { show() {} };
  const tpl = first.cloneNode(true);  // unberührte Vorlage, damit die Animation jedes Mal neu startet
  const quick = matchMedia("(prefers-reduced-motion: reduce)").matches;
  function run(sp) {
    const close = () => { sp.classList.add("hide"); setTimeout(() => sp.remove(), 500); };
    sp.addEventListener("click", close);
    setTimeout(close, quick ? 800 : 3000);
  }
  if (document.documentElement.classList.contains("no-splash")) first.remove();
  else { try { sessionStorage.setItem("fsp_splash", "1"); } catch { /* privater Modus */ } run(first); }
  return {
    show() {
      if (document.getElementById("splash") || document.querySelector("dialog[open]") || state.dirty) return;
      document.documentElement.classList.remove("no-splash");
      const sp = tpl.cloneNode(true);
      document.body.prepend(sp);
      run(sp);
    },
  };
})();
// App kommt aus dem Hintergrund zurück → Startbildschirm noch einmal zeigen
let hiddenAt = 0;
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "hidden") hiddenAt = Date.now();
  else if (hiddenAt && Date.now() - hiddenAt > 1500) splash.show();
});

// Passwortfelder: Auge-Knopf zum Anzeigen/Verbergen – gilt automatisch für jedes Passwortfeld der App
function addPasswordEye(input) {
  if (input.dataset.eye) return;
  input.dataset.eye = "1";
  const wrap = el("div", { class: "pw-wrap" });
  const eye = el("button", { type: "button", class: "pw-eye", "aria-label": "Passwort anzeigen", title: "Passwort anzeigen" }, "👁️");
  eye.onclick = () => {
    const show = input.type === "password";
    input.type = show ? "text" : "password";
    eye.textContent = show ? "🙈" : "👁️";
    eye.setAttribute("aria-label", show ? "Passwort verbergen" : "Passwort anzeigen");
    eye.title = eye.getAttribute("aria-label");
    input.focus();
  };
  input.replaceWith(wrap);
  wrap.append(input, eye);
}
new MutationObserver(() => document.querySelectorAll('input[type="password"]:not([data-eye])').forEach(addPasswordEye))
  .observe(document.body, { childList: true, subtree: true });

// Design der App: Hell (Standard) oder Ozean (dunkel) – nur auf diesem Gerät gespeichert
const DARK_BG = ["ocean"];
function setDesign(key) {
  if (key) document.documentElement.dataset.bg = key; else delete document.documentElement.dataset.bg;
  document.documentElement.classList.toggle("dark", DARK_BG.includes(key));
  try { key ? localStorage.setItem("fsp_bg", key) : localStorage.removeItem("fsp_bg"); } catch { /* privater Modus */ }
}
/* ---------------- Push-Mitteilungen ---------------- */

// Nach einer Aktion den Empfänger benachrichtigen (Server-Funktion „notify“ baut den Text selbst). Fehler stören nie.
const FREEING = ["rejected", "decline", "cancel", "withdraw", "cancelled_teacher", "not_held"];
function pushNotify(kind, ids, event) {
  ids = (Array.isArray(ids) ? ids : [ids]).filter(Boolean);
  if (!ids.length && kind !== "test") return;
  sb.functions.invoke("notify", { body: { kind, ids, event } }).catch(() => {});
  // Termin wieder frei → (wenn eingeschaltet) alle Schüler benachrichtigen; die Funktion prüft alles Weitere
  if (kind === "booking" && FREEING.includes(event)) {
    setTimeout(() => sb.functions.invoke("notify", { body: { kind: "slot_freed", ids, event } }).catch(() => {}), 1500);
  }
}
// Test-Mitteilung an die eigenen Geräte – mit sichtbarem Ergebnis (zur Fehlersuche)
async function pushTest() {
  toast("🔔 Test kommt in ca. 10 Sekunden – jetzt das Handy sperren.");
  try {
    const { data, error } = await sb.functions.invoke("notify", { body: { kind: "test", ids: [], event: "test" } });
    if (error) {
      let detail = error.message || String(error);
      try { const body = await error.context.json(); if (body && body.error) detail = body.error; } catch { /* keine Details */ }
      return toast("Test fehlgeschlagen: " + detail, true);
    }
    const n = (data && data.sent) || 0;
    toast(n ? `🔔 Test an ${n} Gerät${n === 1 ? "" : "e"} geschickt – kommt gleich.` : "Test: kein Gerät gefunden – bitte Mitteilungen neu einschalten.", !n);
  } catch (e) { toast("Test fehlgeschlagen: " + (e.message || e), true); }
}
const pushSupported = () => "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
const b64ToBytes = (b64) => {
  const s = atob((b64 + "=".repeat((4 - (b64.length % 4)) % 4)).replace(/-/g, "+").replace(/_/g, "/"));
  return Uint8Array.from(s, (c) => c.charCodeAt(0));
};
async function enablePush() {
  if (!pushSupported()) throw new Error("Dieses Gerät/dieser Browser unterstützt keine Mitteilungen.");
  if (Notification.permission === "denied") throw new Error("Mitteilungen sind in den Handy-Einstellungen für diese App blockiert.");
  const perm = await Notification.requestPermission();
  if (perm !== "granted") throw new Error("Mitteilungen wurden nicht erlaubt.");
  const reg = await navigator.serviceWorker.ready;
  const sub = (await reg.pushManager.getSubscription()) ||
    await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64ToBytes(cfg.VAPID_PUBLIC_KEY) });
  const j = sub.toJSON();
  const { error } = await sb.from("push_subscriptions").upsert({ user_id: state.profile.id, endpoint: j.endpoint, p256dh: j.keys.p256dh, auth: j.keys.auth }, { onConflict: "endpoint" });
  if (error) throw error;
  try { localStorage.setItem("fsp_push_on_" + state.profile.id, "1"); } catch { /* egal */ }
}
async function disablePush() {
  try { localStorage.removeItem("fsp_push_on_" + state.profile.id); } catch { /* egal */ }   // bewusst aus → keine Erinnerung
  const reg = await navigator.serviceWorker.ready;
  const sub = await reg.pushManager.getSubscription();
  if (sub) { await sb.from("push_subscriptions").delete().eq("endpoint", sub.endpoint); await sub.unsubscribe(); }
}
function pushCard() {
  const box = el("div", {});
  const ios = isIOS(), installed = matchMedia("(display-mode: standalone)").matches || navigator.standalone;   // auch iPad (gibt sich als Mac aus)
  async function draw() {
    if (ios && !installed) return box.replaceChildren(el("p", { class: "muted small" }, "Auf iPhone und iPad gehen Mitteilungen nur mit der installierten App (Teilen → „Zum Home-Bildschirm“). Danach hier einschalten."));
    if (!pushSupported()) return box.replaceChildren(el("p", { class: "muted small" }, "Dieses Gerät unterstützt keine Mitteilungen."));
    let on = false;
    try { on = Notification.permission === "granted" && !!(await (await navigator.serviceWorker.ready).pushManager.getSubscription()); } catch { /* egal */ }
    const btn = el("button", { class: "btn" + (on ? " ghost" : " ok") }, on ? "Mitteilungen ausschalten" : "🔔 Mitteilungen einschalten");
    btn.onclick = () => busy(btn, async () => {
      if (on) { await disablePush(); toast("Mitteilungen auf diesem Gerät ausgeschaltet."); }
      else { await enablePush(); await pushTest(); }
      draw();
    });
    const test = on ? el("button", { class: "btn ghost" }, "Test senden") : null;
    if (test) test.onclick = () => busy(test, pushTest);
    box.replaceChildren(
      el("p", { class: "small", style: "margin:0 0 8px" }, on ? "✅ Auf diesem Gerät eingeschaltet." : "Aus – du bekommst keine Mitteilungen auf dieses Gerät."),
      el("div", { class: "actions", style: "margin:0" }, btn, test));
  }
  draw();
  return el("div", { class: "card" },
    el("h3", {}, "🔔 Mitteilungen auf dieses Gerät"),
    el("p", { class: "muted small", style: "margin:0 0 6px" }, "Geht auf Handy, Tablet, Mac und Windows-PC – auf jedem Gerät einmal einschalten. Am Computer am besten mit Chrome, Edge, Firefox oder Safari."),
    el("p", { class: "muted small" }, isAdmin()
      ? "Sofort Bescheid bei neuen Anfragen, Ausnahme-Bitten, Absagen und Zusagen deiner Schüler/innen."
      : "Sofort Bescheid, wenn dein Fahrlehrer bestätigt, ablehnt, etwas anbietet, absagt oder eine Prüfung einträgt."),
    box);
}

// Fahrlehrer: Hinweis oben auf „Heute“, solange auf diesem Gerät keine Mitteilungen ankommen
function pushBanner() {
  const box = el("div", {});
  (async () => {
    if (!pushSupported()) return;
    const ios = isIOS(), installed = matchMedia("(display-mode: standalone)").matches || navigator.standalone;
    let on = false;
    try { on = Notification.permission === "granted" && !!(await (await navigator.serviceWorker.ready).pushManager.getSubscription()); } catch { /* egal */ }
    if (on) return;
    const blocked = Notification.permission === "denied";
    const btn = el("button", { class: "btn small ok" }, "🔔 Jetzt einschalten");
    btn.onclick = () => busy(btn, async () => { await enablePush(); await pushTest(); box.replaceChildren(); });
    box.replaceChildren(el("div", { class: "notice push-banner" },
      el("b", {}, "🔔 Mitteilungen sind auf diesem Gerät aus"), el("br"),
      "Du bekommst sonst keine Nachricht, wenn Schüler/innen anfragen, absagen, zusagen oder sich registrieren.",
      ios && !installed ? el("div", { class: "small", style: "margin-top:6px" }, "iPhone/iPad: Erst die App installieren (Teilen → „Zum Home-Bildschirm“), dann dort einschalten.")
        : blocked ? el("div", { class: "small", style: "margin-top:6px" }, "Mitteilungen sind blockiert – bitte in den Geräte-Einstellungen für diese App erlauben.")
        : el("div", { class: "actions", style: "margin:8px 0 0" }, btn)));
  })();
  return box;
}

// Nach der Anmeldung EINMAL fragen, ob Mitteilungen erlaubt werden sollen – danach nie wieder (änderbar in Einstellungen/Profil)
async function maybeAskPush() {
  if (!state.profile || (!isAdmin() && !state.active) || state.profile.must_change_password) return;
  if (!pushSupported() || document.querySelector("dialog[open]")) return;
  const ios = isIOS(), installed = matchMedia("(display-mode: standalone)").matches || navigator.standalone;   // auch iPad (gibt sich als Mac aus)
  if (ios && !installed) return;  // iPhone: geht nur mit installierter App
  const uid = state.profile.id, key = "fsp_push_asked_" + uid, onKey = "fsp_push_on_" + uid, remKey = "fsp_push_rem_" + uid;
  const lsGet = (k) => { try { return localStorage.getItem(k); } catch { return null; } };
  const lsSet = (k, v) => { try { localStorage.setItem(k, String(v)); } catch { /* egal */ } };
  let sub = null;
  try { sub = await (await navigator.serviceWorker.ready).pushManager.getSubscription(); } catch { /* egal */ }
  if (Notification.permission === "granted" && sub) { lsSet(onKey, 1); return; }   // alles in Ordnung
  const wasOn = lsGet(onKey) === "1";   // war schon einmal an (und nicht bewusst ausgeschaltet) → Update/Neuinstallation hat es zurückgesetzt
  if (Notification.permission === "granted" && !sub) { try { await enablePush(); return; } catch { /* dann Erinnerung zeigen */ } }
  const asked = !!lsGet(key);
  const lastRem = Number(lsGet(remKey) || 0);
  if (Notification.permission === "denied") {
    if (!wasOn || Date.now() - lastRem < 86400000) return;
    lsSet(remKey, Date.now());
    return openModal("🔔 Mitteilungen sind blockiert",
      el("p", {}, "Dein Handy blockiert Mitteilungen für diese App, deshalb bekommst du keine Nachrichten mehr (z. B. bei bestätigten oder geänderten Fahrstunden)."),
      el("p", { class: "small" }, "Bitte in den ", el("b", {}, "Handy-Einstellungen → Mitteilungen"), " für den Easy Fahrstundenplaner wieder erlauben."),
      el("div", { class: "actions" }, el("button", { class: "btn", onclick: closeModal }, "Verstanden")));
  }
  if (asked && !wasOn) return;                                   // früher abgelehnt: nicht nerven
  if (asked && Date.now() - lastRem < 86400000) return;          // Erinnerung höchstens einmal am Tag
  lsSet(remKey, Date.now());
  const remember = () => lsSet(key, Date.now());
  const examples = isAdmin()
    ? ["📥 Ein Schüler fragt eine Fahrstunde an", "⚠️ Ein Schüler bittet um eine Ausnahme", "❌ Ein Schüler sagt eine Fahrstunde ab", "✅ Ein Schüler nimmt dein Angebot an"]
    : ["✅ Deine Fahrstunde wurde bestätigt", "📨 Dein Fahrlehrer bietet dir eine Fahrstunde an", "❌ Eine Fahrstunde wurde abgesagt oder abgelehnt", "🎓 Dein Prüfungstermin wurde eingetragen"];
  const where = isAdmin() ? "„Einstellungen“" : "„Profil“";
  const yes = el("button", { class: "btn ok inst-big" }, "🔔 Mitteilungen einschalten");
  yes.onclick = () => busy(yes, async () => {
    remember();
    await enablePush();
    closeModal();
    toast("🔔 Mitteilungen sind an – du bekommst ab jetzt Bescheid.");
  });
  const later = el("button", { type: "button", class: "link-btn", onclick: () => {
    remember(); closeModal();
    toast(`Du kannst Mitteilungen jederzeit unter ${where} einschalten.`);
  } }, "Jetzt nicht");
  openModal(wasOn ? "🔔 Mitteilungen wieder einschalten" : "🔔 Mitteilungen einschalten",
    wasOn ? el("div", { class: "notice", style: "margin:0 0 10px" }, "Deine Mitteilungen sind ausgeschaltet – das kann nach einem Update passieren. Bitte einmal wieder einschalten, sonst verpasst du Änderungen an deinen Fahrstunden.") : null,
    el("p", {}, "Der Easy Fahrstundenplaner schickt dir eine ", el("b", {}, "Mitteilung aufs Handy"), " – auch wenn die App geschlossen ist. Zum Beispiel:"),
    el("ul", { class: "push-ask" }, examples.map((t) => el("li", {}, t))),
    el("div", { class: "notice", style: "margin:4px 0 12px" }, "Gleich fragt dein Handy nach – bitte dort auf ", el("b", {}, "„Erlauben“"), " tippen."),
    yes,
    el("p", { class: "muted small", style: "text-align:center;margin:10px 0 0" }, `Ausschalten geht jederzeit unter ${where}. `, later));
}

// Tab „☀️ Heute“ ein-/ausschalten (pro Fahrlehrer gespeichert)
function todayCard() {
  const box = el("input", { type: "checkbox", checked: !state.settings.hide_today });
  box.addEventListener("change", async () => {
    box.disabled = true;
    const { error } = await sb.from("settings").update({ hide_today: !box.checked }).eq("teacher_id", state.profile.id);
    box.disabled = false;
    if (error) { box.checked = !box.checked; return fail(error); }
    state.settings.hide_today = !box.checked;
    toast(box.checked ? "☀️ „Heute“ ist wieder deine Startseite." : "Tab „Heute“ ausgeblendet – Startseite ist der Kalender.");
    render();
  });
  return el("div", { class: "card" },
    el("h3", {}, "☀️ Heute-Ansicht"),
    el("label", { class: "check" }, box, el("span", {}, el("b", {}, "Tab „Heute“ anzeigen (Startseite)"),
      " – deine Fahrstunden von heute und morgen kompakt untereinander. Direkt abhaken (Minuten anpassen) oder „nicht gefahren“ mit Grund wählen. Wischen wechselt den Tag.")));
}

function backgroundCard() {
  const cur = () => document.documentElement.dataset.bg || "";
  const sw = el("div", { class: "design-switch", role: "group", "aria-label": "Design umschalten" });
  const draw = () => sw.replaceChildren(...[["", "☀️ Hell"], ["ocean", "🌊 Ozean"]].map(([key, label]) => el("button", {
    type: "button", class: cur() === key ? "on" : "", "aria-pressed": String(cur() === key), onclick: () => { setDesign(key); draw(); },
  }, label)));
  draw();
  return el("div", { class: "card" },
    el("h3", {}, "🎨 Design"),
    el("p", { class: "muted small" }, "Mit einem Tipp zwischen Hell und Ozean wechseln. Gilt nur auf diesem Gerät."),
    sw);
}

function installCard() {
  if (isInstalled()) return null;
  return el("div", { class: "card" },
    el("h3", {}, "📲 App aufs Handy"),
    el("p", { class: "muted small" }, "Einmal installieren – dann startet die App direkt vom Startbildschirm, wie eine normale App."),
    el("div", { class: "actions" }, el("button", { class: "btn ghost", onclick: openInstallHelp }, isIOS() ? "So geht's auf dem iPhone" : "Als App installieren")));
}

function renderNewPassword() {
  const pw = el("input", { type: "password", minlength: 6, autocomplete: "new-password" });
  const btn = el("button", { class: "btn" }, "Passwort speichern");
  btn.onclick = () => busy(btn, async () => {
    const { error } = await sb.auth.updateUser({ password: pw.value });
    if (error) throw error;
    toast("Neues Passwort gespeichert.");
    await loadUserAndRender();
  });
  app.replaceChildren(el("div", { class: "card narrow" }, el("h2", {}, "Neues Passwort"), el("label", {}, "Neues Passwort (mind. 6 Zeichen)"), pw, el("div", { class: "actions" }, btn)));
}

/* ---------------- Hauptansicht ---------------- */

// Ganz oben nach unten ziehen: Loslassen oder kurz halten aktualisiert die Daten (und sucht nach einer neuen App-Version)
(function pullToRefresh() {
  const PULL = 90;      // so weit muss der Finger ziehen (Pixel)
  const HOLD = 500;     // gezogen und gehalten: danach aktualisiert es von selbst (ms)
  const box = el("div", { class: "ptr", hidden: true, "aria-live": "polite" });
  document.body.append(box);
  let startX = 0, startY = 0, active = false, ready = false, busyNow = false, timer = null;
  const show = (text, cls = "") => { box.textContent = text; box.className = "ptr " + cls; box.hidden = false; };
  const hide = () => { box.hidden = true; box.style.removeProperty("--ptr-y"); };
  const reset = () => { active = false; ready = false; clearTimeout(timer); timer = null; };
  const blocked = (t) => modal.open || t.closest("input,textarea,select,[contenteditable]")
    || ["INPUT", "TEXTAREA", "SELECT"].includes((document.activeElement || {}).tagName);
  // Innen scrollende Bereiche nicht stören
  const innerScrolled = (t) => { for (let n = t; n && n !== document.body; n = n.parentElement) if (n.scrollTop > 0) return true; return false; };
  const refresh = async () => {
    if (busyNow) return;
    reset();
    // Halb ausgefülltes Formular nicht einfach überschreiben
    if (state.dirty && !confirm("Nicht gespeicherte Eingaben gehen verloren. Trotzdem aktualisieren?")) { hide(); return; }
    busyNow = true;
    show("⟳ Wird aktualisiert …", "spin");
    box.style.setProperty("--ptr-y", "16px");
    try {
      navigator.serviceWorker && navigator.serviceWorker.getRegistration && navigator.serviceWorker.getRegistration().then((r) => r && r.update()).catch(() => {});
      if (!state.profile || !state.active) return location.reload();
      await render();
      show("✓ Aktualisiert", "ok");
    } catch (e) { hide(); fail(e); }
    finally { busyNow = false; setTimeout(() => { if (!busyNow && !active) hide(); }, 900); }
  };
  document.addEventListener("touchstart", (e) => {
    reset();
    if (busyNow || e.touches.length !== 1 || window.scrollY > 0 || blocked(e.target) || innerScrolled(e.target)) return;
    startX = e.touches[0].clientX; startY = e.touches[0].clientY; active = true;
  }, { passive: true });
  document.addEventListener("touchmove", (e) => {
    if (!active) return;
    const dx = e.touches[0].clientX - startX, dy = e.touches[0].clientY - startY;
    if (e.touches.length !== 1 || window.scrollY > 0 || dy < 0 || Math.abs(dx) > Math.max(dy, 12)) { reset(); if (!busyNow) hide(); return; }
    if (dy < 15) return;
    box.style.setProperty("--ptr-y", Math.min(dy * 0.4, 44) + "px");
    if (dy >= PULL) {
      if (!ready) { ready = true; show("↻ Loslassen zum Aktualisieren", "ok"); timer = setTimeout(refresh, HOLD); }
    } else {
      ready = false; clearTimeout(timer); timer = null;
      show("↓ Weiter ziehen zum Aktualisieren");
    }
  }, { passive: true });
  const end = () => {
    if (!active) return;
    const go = ready; reset();
    if (go) refresh(); else if (!busyNow) hide();
  };
  document.addEventListener("touchend", end, { passive: true });
  document.addEventListener("touchcancel", () => { reset(); if (!busyNow) hide(); }, { passive: true });
})();

async function render() {
  if (!state.profile) return;
  state.dirty = false;
  if (isAdmin()) loadPushPhones().catch(() => {});
  // Sperrseiten immer zuerst – egal von wo render() aufgerufen wird
  if (state.profile.must_change_password) return renderForcePassword();
  if (!state.active && !state.readonly) return renderWaiting();
  const tabs = isAdmin()
    ? (showToday() ? [["today", "☀️ Heute"]] : []).concat([["calendar", "📅 Kalender"], ["students", "👥 Schüler/innen"], ["more", "☰ Mehr"]])
    : state.readonly ? [["mine", "Fahrstunden"], ["training", "Ausbildung"]]
    : [["calendar", "Kalender"], ["mine", "Fahrstunden"], ["training", "Ausbildung"], ["profile", "👤", "Profil"]];

  // Kleine Symbol-Tabs (👥 Fahrlehrer, 👤 Profil) sparen eine Zeile; der Name steht als Hinweis dran
  // Fahrlehrer: 4 Tabs, auf dem Handy Symbol über dem Wort (passt in eine Zeile)
  const split = (label) => { const i = label.indexOf(" "); return isAdmin() && i > 0 ? [el("span", { class: "ti" }, label.slice(0, i)), el("span", { class: "tt" }, label.slice(i + 1))] : label; };
  const tabbar = el("div", { class: "tabs" + (isAdmin() ? " main-tabs" : "") }, tabs.map(([id, label, title]) =>
    el("button", { class: "tab" + (title ? " tab-icon" : "") + (state.tab === id || (id === "more" && MORE_TABS.includes(state.tab)) ? " active" : ""), "data-tab": id, title, "aria-label": title, onclick: () => goTab(id) }, split(label))));
  const content = el("div", {}, el("p", { class: "muted" }, "Lädt …"));
  // Unterseiten von „Mehr“: Überschrift mit Zurück zu „Mehr“
  const back = MORE_TABS.includes(state.tab) && isAdmin()
    ? el("button", { class: "btn small ghost backbtn", onclick: () => goTab("more") }, "‹ Mehr")
    : state.tab !== homeTab()
    ? el("button", { class: "btn small ghost backbtn", onclick: goBack }, "‹ Zurück") : null;
  // Fahrlehrer: Zugang läuft bald ab → Hinweis oben
  const left = isAdmin() && !isOwner() ? daysLeft(state.profile.valid_until) : null;
  const expiryNote = left !== null && left <= 30 ? el("div", { class: "notice", style: "margin-bottom:12px" }, el("b", {}, "⏳ "),
    left === 0 ? "Dein Zugang läuft heute ab." : `Dein Zugang läuft am ${fmtUntil(state.profile.valid_until)} ab (noch ${left} Tag${left === 1 ? "" : "e"}).`,
    state.profile.school_id ? " Sprich deine Fahrschule an, um ihn zu verlängern." : " Melde dich beim Betreiber der App, um ihn zu verlängern.") : null;
  // Fahrlehrer: ein fester ➕-Knopf für alles Neue (statt vieler Kacheln)
  const fab = isAdmin() && ["today", "calendar", "students"].includes(state.tab)
    ? el("button", { class: "fab", "aria-label": "Neu anlegen", onclick: openAddMenu }, "＋") : null;
  const roNote = state.readonly ? el("div", { class: "notice", style: "margin-bottom:12px" }, el("b", {}, "👀 Nur ansehen: "),
    state.passed ? "🎉 Du hast die Prüfung bestanden – herzlichen Glückwunsch! " : state.profile.status === "blocked" && state.profile.finished_at ? "Deine Ausbildung ist abgeschlossen. " : state.profile.status === "blocked" ? "Dein Zugang ist deaktiviert. " : "Dein Zugang ist abgelaufen. ",
    state.passed ? "Du kannst dir deine Fahrstunden und deinen Ausbildungsstand weiter ansehen, aber keine Fahrstunden mehr anfragen."
      : "Du kannst dir deine Fahrstunden und deinen Ausbildungsstand noch 3 Monate ansehen, aber keine Fahrstunden mehr anfragen.") : null;
  app.classList.toggle("readonly", !!state.readonly);
  app.replaceChildren(...[tabbar, back, expiryNote, roNote, content, fab].filter(Boolean));
  if (!history.state || !history.state.tab) history.replaceState({ tab: state.tab }, "");

  if (isAdmin()) updateRequestCount(tabbar);
  else updateStudentNews(tabbar);

  try {
    let view;
    if (state.tab === "calendar") view = isAdmin() ? await adminCalendar() : await studentCalendar();
    else if (state.tab === "requests") view = await adminRequests();
    else if (state.tab === "students") view = await adminStudents();
    else if (state.tab === "settings") view = adminSettings();
    else if (state.tab === "teachers") view = await ownerTeachers();
    else if (state.tab === "mine") view = await studentMine();
    else if (state.tab === "profile") view = studentProfile();
    else if (state.tab === "training") view = isAdmin() ? await adminTraining() : await studentTraining();
    else if (state.tab === "control") view = await adminControl();
    else if (state.tab === "today") view = await adminToday();
    else if (state.tab === "more") view = adminMore();
    content.replaceChildren(view);
  } catch (e) {
    content.replaceChildren(el("p", { class: "muted" }, "Konnte nicht geladen werden."));
    fail(e);
  }
}

// Schüler: Zahl der Neuigkeiten (Bestätigung, Ablehnung, Abhaken …) seit dem letzten Blick auf "Meine Fahrstunden"
async function updateStudentNews(tabbar) {
  if (state.tab === "mine") return;
  const { count } = await sb.from("bookings").select("id", { count: "exact", head: true })
    .eq("student_id", state.profile.id).eq("sick_hidden", false).gt("decided_at", getSeen("mine"));
  const btn = tabbar.querySelector('[data-tab="mine"]');
  if (btn && count) btn.append(el("span", { class: "count" }, count));
}

async function updateRequestCount(tabbar) {
  const [req, pend, canc] = await Promise.all([
    sb.from("bookings").select("id", { count: "exact", head: true }).eq("status", "requested"),
    myProfiles().select("id", { count: "exact", head: true }).eq("status", "pending"),
    sb.from("bookings").select("id", { count: "exact", head: true }).eq("answer_seen", false),
  ]);
  const badge = (tab, count) => {
    const btn = tabbar.querySelector(`[data-tab="${tab}"]`);
    if (btn && count) btn.append(el("span", { class: "count" }, count));
  };
  const todo = (req.count || 0) + (canc.error ? 0 : canc.count || 0);
  state.todoCount = todo;
  badge(showToday() ? "today" : "more", todo);
  badge("students", pend.count);
  // Erinnerung: Sicherung älter als 30 Tage
  const st = tabbar.querySelector('[data-tab="more"]');
  if (st && isOwner() && backupOverdue() && !(await cloudRecent())) st.append(el("span", { class: "count", title: "Datensicherung fällig" }, "!"));
}

function openCopyWeek(slots) {
  const weeks = el("input", { type: "number", min: 1, max: 26, value: 1 });
  const btn = el("button", { class: "btn" }, "Kopieren");
  btn.onclick = () => busy(btn, async () => {
    const n = Math.max(1, Math.min(26, +weeks.value || 1)), list = [];
    for (let k = 1; k <= n; k++) {
      for (const s of slots) {
        const d = new Date(s.starts_at);
        const at = fromInputs(dateInput(addDays(d, k * 7)), timeInput(d)); // gleiche Uhrzeit, auch bei Zeitumstellung
        list.push({ starts_at: at.toISOString(), duration_min: s.duration_min, meeting_point: s.meeting_point || null });
      }
    }
    const ok = await avoidOverlap(list);
    if (!ok) return;
    const res = await insertSlots(ok);
    toast(insertedMsg(res));
    closeModal();
    render();
  });
  openModal("Woche kopieren",
    el("p", {}, `Alle ${slots.length} Termine dieser Woche (${fmtDay(state.weekStart)} – ${fmtDay(addDays(state.weekStart, 6))}) mit denselben Tagen, Uhrzeiten und Dauern als `,
      el("b", {}, "freie Termine"), " in die folgenden Wochen übernehmen."),
    el("label", {}, "Für wie viele folgende Wochen?"), weeks,
    el("p", { class: "muted small" }, "Buchungen werden nicht mitkopiert. Termine, die es zur selben Zeit schon gibt, werden übersprungen."),
    el("div", { class: "actions" }, btn, el("button", { class: "btn ghost", onclick: closeModal }, "Abbrechen")));
}

// Handy: statt Mo–So eine fortlaufende Liste ab heute (7 Tage) – heute steht oben.
// Die 5 Tage davor werden mitgeladen, liegen aber versteckt unter einem Balken („▲ Letzte 5 Tage“).
// Ältere oder spätere Tage über ‹ › oder „📅 Datum“ wählen.
const PHONE_MQ = matchMedia("(max-width: 600px)");
const isPhone = () => PHONE_MQ.matches;
const PHONE_DAYS = 17, PAST_DAYS = 5;   // Handy: 17 Tage = gut 14 Tage ohne Sonntage
const dayStart = (d) => { d = new Date(d); return new Date(d.getFullYear(), d.getMonth(), d.getDate()); };
// state.listStart = erster sichtbarer Tag (Standard: heute)
const listAnchor = () => state.listStart || (state.listStart = dayStart(new Date()));
function viewRange() {
  if (!isPhone()) return { from: state.weekStart, days: 7 };
  return { from: addDays(listAnchor(), -PAST_DAYS), days: PAST_DAYS + PHONE_DAYS };
}
// Kalender auf ein Datum springen lassen (z. B. nach dem Anlegen)
function showDate(d) {
  state.weekStart = startOfWeek(d);
  const a = listAnchor(), day = dayStart(d);
  if (isPhone() && (day < a || day >= addDays(a, PHONE_DAYS))) state.listStart = day;
}
// Beim Drehen/Umschalten zwischen Handy- und Tablet-Breite neu zeichnen (nicht mitten in einem Fenster)
PHONE_MQ.addEventListener("change", () => { if (state.profile && !document.querySelector("dialog[open]")) render(); });

function weekBar(extra) {
  const r = isPhone() ? { from: listAnchor(), days: PHONE_DAYS } : viewRange(), end = addDays(r.from, r.days - 1);
  const go = (n) => {
    if (isPhone()) state.listStart = addDays(r.from, n); else state.weekStart = addDays(state.weekStart, n);
    render();
  };
  const pick = el("input", { type: "date", value: dateInput(r.from), "aria-label": "Datum wählen", class: "date-jump" });
  pick.addEventListener("change", () => {
    if (!pick.value) return;
    const d = fromInputs(pick.value, "00:00");
    state.weekStart = startOfWeek(d);
    state.listStart = dayStart(d);
    render();
  });
  return el("div", { class: "weekbar" },
    el("div", { class: "actions", style: "margin:0" },
      el("button", { class: "btn small ghost", onclick: () => go(-7), "aria-label": "Früher" }, "‹"),
      el("button", { class: "btn small ghost", onclick: () => { state.weekStart = startOfWeek(new Date()); state.listStart = null; state.showPast = false; render(); } }, "Heute"),
      el("button", { class: "btn small ghost", onclick: () => go(7), "aria-label": "Später" }, "›"),
      el("label", { class: "btn small ghost date-pick", title: "Datum wählen",
        onclick: () => { try { pick.showPicker(); } catch { /* ältere Browser: Feld öffnet sich selbst */ } } }, "📅 Datum", pick)),
    el("span", { class: "title" }, `${fmtDay(r.from)} – ${fmtDay(end)} ${end.getFullYear()}`),
    el("div", { class: "actions", style: "margin:0" }, extra,
      el("button", { class: "btn small ghost", onclick: () => render() }, "↻ Aktualisieren")),
  );
}

// Kopfzeile eines Kalender-Eintrags: Uhrzeit links, Status-Wort rechts (statt Legende über dem Kalender)
const slotHead = (time, tag) => el("div", { class: "slot-head" }, el("b", {}, time), tag ? el("span", { class: "slot-tag" }, tag) : null);


/* ---------------- Urlaub / freie Tage ---------------- */

// Gesperrte Zeiträume des (eigenen) Fahrlehrers – werden beim Laden des Kalenders gefüllt
// Krank oder Urlaub: Fahrstunden im Zeitraum absagen, Tage sperren und alle (oder nur betroffene) Schüler benachrichtigen –
// per Push-Mitteilung, E-Mail (alle auf einmal, als Bcc) und WhatsApp (Text vorbereitet, je Schüler ein Knopf)
const AWAY = {
  krank: { icon: "🤒", label: "Krank", note: "krank", reason: "Fahrlehrer krank", subject: "Fahrstunde fällt aus – Fahrlehrer krank",
    send: "🤒 Krankmeldung senden", done: "Krankmeldung gespeichert",
    text: "Ich bin leider krank. Deine Fahrstunde in diesem Zeitraum fällt aus – die Absage ist für dich kostenlos. Such dir in der App gern einen neuen Termin aus. Danke für dein Verständnis!" },
  urlaub: { icon: "🏖️", label: "Urlaub", note: "Urlaub", reason: "Fahrlehrer im Urlaub", subject: "Urlaub – in dieser Zeit keine Fahrstunden",
    send: "🏖️ Urlaub eintragen & senden", done: "Urlaub eingetragen",
    text: "Ich bin in dieser Zeit im Urlaub – es finden keine Fahrstunden statt. Falls du da schon eine Fahrstunde hattest, fällt sie aus (kostenlos für dich). Such dir in der App gern einen Termin davor oder danach aus." },
};
async function openSick(kind = "krank") {
  const today = dateInput(new Date());
  const from = el("input", { type: "date", value: today, min: today });
  const to = el("input", { type: "date", value: today, min: today });
  const text = el("textarea", { maxlength: 300 }, AWAY[kind].text);
  const cancel = el("input", { type: "checkbox" }); cancel.checked = true;
  const block = el("input", { type: "checkbox" }); block.checked = true;
  const rAll = el("input", { type: "radio", name: "sick-who" }), rHit = el("input", { type: "radio", name: "sick-who" });
  rHit.checked = true;
  // Umschalten Krank ↔ Urlaub: Text (falls nicht selbst geändert), Knopf und Empfänger anpassen
  const kindBtns = Object.keys(AWAY).map((k) => el("button", { type: "button", class: "tab", onclick: () => setKind(k) }, `${AWAY[k].icon} ${AWAY[k].label}`));
  function setKind(k) {
    if (text.value === AWAY[kind].text) text.value = AWAY[k].text;
    kind = k;
    kindBtns.forEach((b, i) => b.classList.toggle("active", Object.keys(AWAY)[i] === k));
    btn.textContent = AWAY[k].send;
    (k === "urlaub" ? rAll : rHit).checked = true;  // Urlaub: alle vorher informieren; krank: nur betroffene
  }
  const info = el("p", { class: "small muted" });
  let students = [], hit = [];
  const range = () => {
    const a = new Date(from.value + "T00:00:00"), b = addDays(new Date((to.value || from.value) + "T00:00:00"), 1);
    if (isNaN(a) || isNaN(b) || b <= a) throw new Error("Bitte einen gültigen Zeitraum wählen");
    return [a, b];
  };
  const load = async () => {
    try {
      const [a, b] = range();
      const [st, bk] = await Promise.all([
        students.length ? { data: students } : currentStudents(),
        sb.from("bookings").select("id,status,student_id,slots!inner(starts_at,duration_min)").in("status", ["requested", "queued", "offered", "confirmed"])
          .is("actual_minutes", null).gte("slots.starts_at", a.toISOString()).lt("slots.starts_at", b.toISOString()),
      ]);
      if (st.error) throw st.error;
      if (bk.error) throw bk.error;
      students = st.data || []; hit = bk.data || [];
      const n = new Set(hit.map((x) => x.student_id)).size;
      info.textContent = `Im Zeitraum: ${hit.length} Fahrstunde${hit.length === 1 ? "" : "n"}/Anfrage${hit.length === 1 ? "" : "n"} bei ${n} Schüler${n === 1 ? "" : "n"}.`;
      rHit.nextSibling.textContent = ` Nur betroffene Schüler (${n})`;
      rAll.nextSibling.textContent = ` Alle meine Schüler/innen (${students.length})`;
    } catch (e) { info.textContent = e.message || String(e); }
  };
  from.addEventListener("change", () => { if (to.value < from.value) to.value = from.value; load(); });
  to.addEventListener("change", load);
  const btn = el("button", { class: "btn danger" });
  btn.onclick = () => busy(btn, async () => {
    const K = AWAY[kind];
    const [a, b] = range();
    if (!text.value.trim()) text.value = K.text;   // Text ist freiwillig – sonst der vorbereitete
    const hitIds = new Set(hit.map((x) => x.student_id));
    const who = rAll.checked ? students : students.filter((x) => hitIds.has(x.id));
    const span = from.value === to.value ? fmtDayStr(from.value) : `${fmtDayStr(from.value)} – ${fmtDayStr(to.value)}`;
    if (!confirm(`${K.label} für ${span} eintragen und senden?` + (cancel.checked && hit.length ? `\n\n${hit.length} Fahrstunde(n)/Anfrage(n) werden abgesagt.` : ""))) return;
    if (cancel.checked && hit.length) {
      const now = new Date().toISOString(), reason = K.reason;
      const conf = hit.filter((x) => x.status !== "requested" && x.status !== "queued").map((x) => x.id), req = hit.filter((x) => x.status === "requested" || x.status === "queued").map((x) => x.id);
      if (conf.length) { const { error } = await sb.from("bookings").update({ status: "cancelled_teacher", cancel_reason: reason, decided_at: now }).in("id", conf); if (error) throw error; }
      if (req.length) { const { error } = await sb.from("bookings").update({ status: "rejected", admin_reply: reason, decided_at: now }).in("id", req); if (error) throw error; }
    }
    if (block.checked) {
      const { error } = await sb.from("time_off").insert({ from_day: from.value, to_day: to.value || from.value, note: K.note });
      if (error) throw error;
    }
    const msg = `${K.icon} ${span}: ${text.value.trim()}`;
    let sent = 0;
    if (who.length) {
      try {
        const { data } = await sb.functions.invoke("notify", { body: { kind: "broadcast", ids: who.map((x) => x.id), text: msg } });
        sent = (data && data.sent) || 0;
      } catch { /* Mitteilung ist kein Muss */ }
    }
    sickShare(who, msg, sent, K);
  });
  setKind(kind);
  openModal("🤒 Krank / 🏖️ Urlaub",
    el("div", { class: "tabs kind-tabs" }, kindBtns),
    el("p", { class: "muted small" }, "Sagt deine Fahrstunden im Zeitraum ab, sperrt die Tage und benachrichtigt deine Schüler/innen – per Mitteilung aufs Handy, E-Mail und WhatsApp. Urlaub kannst du schon lange im Voraus eintragen."),
    el("div", { class: "row" }, el("div", {}, el("label", {}, "Von"), from), el("div", {}, el("label", {}, "Bis"), to)),
    info,
    el("label", { class: "check" }, cancel, "Fahrstunden und Anfragen in diesem Zeitraum absagen (kostenlos für die Schüler/innen)"),
    el("label", { class: "check" }, block, "Tage sperren – Schüler können dort nichts anfragen"),
    el("label", {}, "Wer soll benachrichtigt werden?"),
    el("label", { class: "check" }, rHit, " Nur betroffene Schüler"),
    el("label", { class: "check" }, rAll, " Alle meine Schüler/innen"),
    el("label", {}, "Nachricht"), text,
    el("div", { class: "actions" }, btn, el("button", { class: "btn ghost", onclick: closeModal }, "Abbrechen")));
  load();
}
// Nach der Krankmeldung: E-Mail an alle (Bcc) und WhatsApp je Schüler
// Nur aktuelle Schüler/innen: freigeschaltet, nicht bestanden (= Archiv), Zugang nicht abgelaufen.
// Bestandene/archivierte bekommen keine Krank-/Urlaubs-Nachrichten – sie können die App nur noch ansehen.
async function currentStudents() {
  const st = await myProfiles().select("id,first_name,last_name,email,phone,valid_until").eq("role", "student").eq("status", "active").order("last_name");
  if (st.error || !(st.data || []).length) return st;
  const ex = await sb.from("exams").select("student_id").eq("kind", "praxis").eq("result", "passed").in("student_id", st.data.map((x) => x.id));
  const passed = new Set((ex.data || []).map((x) => x.student_id));
  const cut = dateInput(addDays(new Date(), -GRACE_DAYS));
  return { data: st.data.filter((x) => !passed.has(x.id) && !(x.valid_until && x.valid_until < cut)) };
}
function sickShare(who, msg, sent, K = AWAY.krank) {
  state.renderOnClose = true;
  const full = `${msg}\n\n${teacherSignature()}`;
  const mails = who.map((x) => x.email).filter(Boolean);
  const mail = mails.length ? el("a", { class: "btn", href: `mailto:?bcc=${encodeURIComponent(mails.join(","))}&subject=${encodeURIComponent(K.subject)}&body=${encodeURIComponent(full)}` }, `📧 E-Mail an alle (${mails.length})`) : null;
  const copy = el("button", { class: "btn ghost" }, "📋 Text kopieren");
  copy.onclick = async () => { try { await navigator.clipboard.writeText(full); toast("Text kopiert – z. B. für eine WhatsApp-Broadcast-Liste."); } catch { toast("Kopieren nicht möglich."); } };
  const wa = who.map((x) => ({ x, b: waButton(x.phone, `Hallo ${x.first_name || ""},\n${full}`, `💬 ${fullName(x)}`) }));
  openModal("✓ " + K.done,
    el("p", {}, who.length ? `📱 Mitteilung an ${sent} Gerät${sent === 1 ? "" : "e"} geschickt (nur Schüler/innen mit eingeschalteten Mitteilungen).` : "Niemand betroffen – keine Mitteilung nötig."),
    who.length ? [
      el("div", { class: "note" }, full),
      el("div", { class: "actions" }, mail, copy),
      el("h3", {}, "💬 WhatsApp"),
      el("p", { class: "muted small" }, "WhatsApp erlaubt kein automatisches Senden an viele – tippe nacheinander auf die Namen, der Text ist schon drin."),
      el("div", { class: "done-row wa-list" }, wa.filter((w) => w.b).map((w) => w.b)),
      wa.some((w) => !w.b) ? el("p", { class: "muted small" }, "Ohne Handynummer: " + wa.filter((w) => !w.b).map((w) => fullName(w.x)).join(", ")) : null,
    ] : null,
    el("div", { class: "actions" }, el("button", { class: "btn ghost", onclick: closeModal }, "Schließen")));
}

async function loadTimeOff() {
  const { data } = await sb.from("time_off").select("id,from_day,to_day,note").order("from_day");
  state.timeOff = data || [];
  // Eigene Einträge (Schüler ohne App) ab gestern – dort werden keine Fahrstunden angelegt
  const since = addDays(dayStart(new Date()), -1).toISOString();
  const [b, tb] = await Promise.all([
    sb.from("own_entries").select("id,starts_at,duration_min").gte("starts_at", since),
    sb.from("time_blocks").select("id,starts_at,duration_min").gte("starts_at", since),
  ]);
  state.timeBlocks = (b.data || []).concat(tb.data || []);
  return state.timeOff;
}
const blockAt = (startMs, durMin) => (state.timeBlocks || []).find((b) => { const s = new Date(b.starts_at).getTime(); return startMs < s + b.duration_min * 60000 && startMs + durMin * 60000 > s; });

// Theorie und eigene Einträge (Schüler ohne App) eines Zeitraums – nur für den Fahrlehrer sichtbar
async function loadPlanned(from, to) {
  const [t, o, bl, mb, mo] = await Promise.all([
    sb.from("theory_lessons").select("id,held_at,duration_min,note,done").eq("teacher_id", state.profile.id).gte("held_at", from.toISOString()).lt("held_at", to.toISOString()),
    sb.from("own_entries").select("id,kind,lesson_type,student_name,starts_at,duration_min,done,note,no_pay,booked_on,exam_result").eq("teacher_id", state.profile.id).gte("starts_at", from.toISOString()).lt("starts_at", to.toISOString()),
    sb.from("time_blocks").select("id,starts_at,duration_min,reason").eq("teacher_id", state.profile.id).gte("starts_at", from.toISOString()).lt("starts_at", to.toISOString()),
    // Fahrstunden, die an einem anderen Tag gefahren, aber an diesen Tagen im Fahrschulsystem eingetragen werden
    sb.from("bookings").select("id,status,actual_minutes,booked_on,profiles(first_name,last_name),slots!inner(id,starts_at,duration_min,teacher_id)")
      .eq("slots.teacher_id", state.profile.id).gte("booked_on", dateInput(from)).lt("booked_on", dateInput(to)),
    sb.from("own_entries").select("id,kind,lesson_type,student_name,starts_at,duration_min,done,note,no_pay,booked_on,exam_result").eq("teacher_id", state.profile.id).gte("booked_on", dateInput(from)).lt("booked_on", dateInput(to)),
  ]);
  const moved = (mb.error ? [] : mb.data || []).filter((b) => b.slots && b.status === "confirmed" && b.booked_on !== dateInput(b.slots.starts_at))
    .map((b) => ({ day: b.booked_on, start: b.slots.starts_at, dur: b.actual_minutes || b.slots.duration_min, name: fullName(b.profiles), open: () => openAdminSlot(b.slots.id) }))
    .concat((mo.error ? [] : mo.data || []).filter((x) => x.booked_on !== dateInput(x.starts_at))
      .map((x) => ({ day: x.booked_on, start: x.starts_at, dur: x.duration_min, name: x.student_name + " (ohne App)", open: () => openPlanned("own", x) })));
  return { theory: t.data || [], own: o.data || [], blocks: bl.data || [], moved };
}
// Lila Eintrag am Tag, an dem die Fahrstunde im Fahrschulsystem aufgeschrieben wird: zeigt, wann sie wirklich gefahren wurde
const movedAt = (m) => new Date(`${m.day}T${timeInput(m.start)}`).toISOString();
const movedExtras = (p) => (feat("moved") ? p.moved || [] : []).map((m) => ({ at: movedAt(m),
  node: el("button", { class: "slot moved-in", onclick: (ev) => { ev.stopPropagation(); m.open(); } },
    slotHead(fmtRange(movedAt(m), m.dur), "verlegt"), m.name,
    el("div", { class: "moved-real" }, `🚗 Ursprünglich gefahren: ${fmtDayStr(dateInput(m.start))}, ${fmtTime(m.start)} Uhr`)) }));
const movedToday = (p, day) => (feat("moved") ? p.moved || [] : []).filter((m) => sameDay(new Date(m.day + "T12:00:00"), day)).map((m) => ({ at: movedAt(m),
  node: el("div", { class: "tr tap-row moved-in", onclick: rowTap(m.open) },
    el("div", { class: "tr-head" }, el("b", { class: "tr-time" }, fmtTime(m.start)), el("span", { class: "tr-name" }, m.name), el("span", { class: "tr-pill" }, `${m.dur} Min.`), el("span", { class: "tr-icon", "aria-hidden": "true" }, "›")),
    el("div", { class: "moved-real" }, `🚗 Ursprünglich gefahren: ${fmtDayStr(dateInput(m.start))}, ${fmtTime(m.start)} Uhr`)) }));
// ===== Prüfungen zählen: Versuch = 1 + frühere Prüfungen derselben Art, bei denen ein Ergebnis eingetragen ist =====
const examsBefore = (list, kind, at, id) => list.filter((x) => x.kind === kind && x.result && x.id !== id && new Date(x.exam_at).getTime() < new Date(at).getTime());
const examTry = (list, e) => 1 + examsBefore(list, e.kind, e.exam_at, e.id).length;
const tryText = (nr) => (nr > 1 ? ` · 🔁 ${nr}. Versuch` : "");
const nameKey = (n) => (n || "").trim().toLowerCase();
// Einträge ohne App in dieselbe Form bringen wie die Tabelle „exams“
const ownAsExam = (x) => ({ id: x.id, kind: "praxis", exam_at: x.starts_at, result: x.exam_result });
const loadOwnExams = async () => (await sb.from("own_entries").select("id,student_name,starts_at,exam_result").eq("teacher_id", state.profile.id).eq("kind", "exam").order("starts_at")).data || [];
// Für „Heute“ und Kalender: jeder Prüfung ihre Versuchsnummer (_nr) geben
async function markTries(exams, own) {
  const ownEx = (own || []).filter((x) => x.kind === "exam"), ids = [...new Set((exams || []).map((e) => e.student_id))];
  const [a, b] = await Promise.all([
    ids.length ? sb.from("exams").select("id,student_id,kind,exam_at,result").in("student_id", ids).then((q) => q.data || []) : [],
    ownEx.length ? loadOwnExams() : [],
  ]);
  for (const e of exams || []) e._nr = examTry(a.filter((x) => x.student_id === e.student_id), e);
  for (const x of ownEx) x._nr = examTry(b.filter((y) => nameKey(y.student_name) === nameKey(x.student_name)).map(ownAsExam), ownAsExam(x));
}
// Zweite Zeile in „Heute“ (neben dem Namen wäre am Handy kein Platz)
const tryLine = (nr) => (nr > 1 ? el("div", { class: "tr-foot small" }, `🔁 Wiederholung · ${nr}. Versuch`) : null);
// Ergebnis-Schildchen für „Heute“: bestanden / nicht bestanden / Ergebnis fehlt noch / Prüfung
function examPill(result, at, dur, label) {
  if (result === "passed") return el("span", { class: "tr-pill ok" }, "🎉 Bestanden");
  if (result === "failed") return el("span", { class: "tr-pill no" }, "✗ Nicht bestanden");
  if (addMin(at, dur || 55).getTime() < Date.now()) return el("span", { class: "tr-pill over" }, "Ergebnis eintragen");
  return el("span", { class: "tr-pill" }, label);
}
// Hinweis beim Eintragen: Wiederholungsprüfung, wievielter Versuch, bisherige Ergebnisse
function examHistoryNotice(list, kind, at) {
  const done = examsBefore(list, kind, at).sort((a, b) => new Date(a.exam_at) - new Date(b.exam_at));
  if (!done.length) return [];
  const won = done.find((x) => x.result === "passed");
  return [el("div", { class: "notice", style: "margin:8px 0" },
    el("b", {}, won ? `🎉 ${EXAM_KIND[kind]} am ${fmtDate(won.exam_at)} schon bestanden` : `🔁 ${kind === "schalt" ? "Wiederholung Schaltkompetenz-Test" : "Wiederholungsprüfung"} – ${done.length + 1}. Versuch`),
    el("div", { class: "small" }, `Bisher ${done.length}× gemacht: ` + done.map((x) => `${fmtDate(x.exam_at)} ${x.result === "passed" ? "bestanden" : "nicht bestanden"}`).join(" · ")))];
}
// Zählung je Prüfungsart: gemacht (= mit Ergebnis), bestanden, nicht bestanden, ohne Ergebnis
function examCountLines(list) {
  return ["praxis", "schalt", "theorie"].map((k) => {
    const all = list.filter((e) => e.kind === k), n = (v) => all.filter((e) => e.result === v).length;
    if (!all.length) return null;
    const open = all.filter((e) => !e.result).length;
    return el("div", {}, el("b", {}, `${EXAM_ICON[k]} ${EXAM_KIND[k]}: ${all.length - open}× gemacht`),
      ` · ${n("passed")}× bestanden · ${n("failed")}× nicht bestanden` + (open ? ` · ${open}× offen/geplant` : ""));
  });
}
// Prüfungsergebnis bei Schüler/innen ohne App
const ownExamRes = (x) => (x.exam_result === "passed" ? "🎉 bestanden" : x.exam_result === "failed" ? "✗ nicht bestanden" : "");
const ownLabel = (x) => (x.kind === "exam" ? "🎓 Prüfung" : typeLabel(x.lesson_type));
async function setOwnDone(x, on) {
  const { error } = await sb.from("own_entries").update({ done: on }).eq("id", x.id);
  if (error) throw error;
  toast(on ? `${x.student_name}: ${x.duration_min} Min. gefahren` : "Haken zurückgenommen");
  render();
}
// Privater Termin / blockierte Zeit: ansehen, ändern, löschen
function openBlock(x) {
  const reason = el("input", { maxlength: 200, value: x.reason || "", placeholder: "z. B. Zahnarzt, Elternsprechtag" });
  const date = el("input", { type: "date", value: dateInput(x.starts_at) });
  const time = el("input", { type: "time", value: timeInput(x.starts_at), step: 300 });
  const dur = durationControl(x.duration_min);
  const save = el("button", { class: "btn ok" }, "💾 Änderungen speichern");
  save.onclick = () => busy(save, async () => {
    const start = fromInputs(date.value, time.value);
    if (isNaN(start)) throw new Error("Bitte Datum und Uhrzeit prüfen");
    const { error } = await sb.from("time_blocks").update({ starts_at: start.toISOString(), duration_min: dur.value, reason: reason.value.trim() || "Privater Termin" }).eq("id", x.id);
    if (error) throw error;
    closeModal(); toast("Privater Termin geändert."); render();
  });
  const del = el("button", { class: "btn danger" }, "🗑 Löschen");
  del.onclick = () => busy(del, async () => {
    if (!confirm("Diesen privaten Termin löschen?")) return;
    await deleteWithUndo("time_blocks", x.id, "🗑 Privater Termin gelöscht.");
    closeModal(); render();
  });
  openModal("📌 " + (x.reason || "Privater Termin"),
    el("label", {}, "Was ist es? (nur du siehst es)"), reason,
    el("div", { class: "row" }, el("div", {}, el("label", {}, "Datum"), date), el("div", {}, el("label", {}, "Beginn"), time)),
    el("label", {}, "Dauer"), dur.node,
    el("p", { class: "small muted" }, "Nur du siehst diesen Eintrag. Er zählt nicht als Fahrstunde (keine Statistik, Kontrolle oder Lohn). Schüler/innen können in dieser Zeit nichts anfragen."),
    el("div", { class: "actions" }, save, del, el("button", { class: "btn ghost", onclick: closeModal }, "Schließen")));
}
// 📝 Notiz bei Schüler/innen ohne App: automatisch speichern, löschen möglich
function ownNoteSec(x) {
  const nt = el("textarea", { maxlength: 1000, rows: 3, placeholder: "Notiz (nur für dich)" }, x.note || "");
  const saveNote = async (quiet) => {
    const v = nt.value.trim() || null;
    if (v === (x.note || null)) return false;
    const { error } = await sb.from("own_entries").update({ note: v }).eq("id", x.id);
    if (error) throw error;
    x.note = v; state.renderOnClose = true;
    if (!quiet) toast(v ? "Notiz gespeichert." : "Notiz gelöscht.");
    return true;
  };
  const ns = el("button", { class: "btn small" }, "💾 Notiz speichern");
  ns.onclick = () => busy(ns, () => saveNote(false));
  const del = el("button", { class: "btn small ghost danger-text" }, "🗑 Notiz löschen");
  del.onclick = () => busy(del, async () => { nt.value = ""; await saveNote(true); toast("Notiz gelöscht."); });
  nt.addEventListener("change", () => saveNote(false).catch(fail));
  modal.addEventListener("close", () => { saveNote(true).then((ch) => { if (ch) { state.renderOnClose = false; render(); } }).catch(() => {}); }, { once: true });
  return el("div", { class: "note-sec" }, el("b", {}, "📝 Notiz (nur für dich)"), nt,
    el("div", { class: "actions", style: "margin:6px 0 0" }, ns, x.note ? del : null),
    el("div", { class: "small muted", style: "margin-top:4px" }, "Wird automatisch gespeichert."));
}
function openPlanned(kind, x) {
  const isT = kind === "theory", start = isT ? x.held_at : x.starts_at, text = x.note;
  const del = el("button", { class: "btn danger" }, "🗑 Löschen");
  del.onclick = () => busy(del, async () => {
    if (!confirm(isT ? "Diese Theoriestunde löschen?" : "Diesen Eintrag löschen? Er verschwindet auch aus Kontrolle und Lohnberechnung.")) return;
    await deleteWithUndo(isT ? "theory_lessons" : "own_entries", x.id, "🗑 Gelöscht.");
    closeModal(); render();
  });
  // Prüfung (ohne App): Ergebnis bestanden / nicht bestanden / offen
  let resSec = null;
  if (!isT && x.kind === "exam") {
    const setRes = (v) => async (ev) => busy(ev.currentTarget, async () => {
      const { error } = await sb.from("own_entries").update({ exam_result: v }).eq("id", x.id);
      if (error) throw error;
      x.exam_result = v; closeModal();
      toast(v === "passed" ? "🎉 Bestanden eingetragen!" : v === "failed" ? "Nicht bestanden eingetragen." : "Ergebnis zurückgesetzt.");
      if (v === "passed" && confirm(`🎉 ${x.student_name} hat bestanden!\n\nAus der aktiven Liste ins Archiv verschieben? (Wird 1 Jahr nach dem Archivieren automatisch gelöscht.)`)) await archiveOwn(x.student_name, true);
      render();
    });
    resSec = el("div", { class: "card exam-card" + (x.exam_result === "passed" ? " exam-passed" : ""), style: "padding:10px 14px" },
      el("b", {}, "Ergebnis: "), x.exam_result === "passed" ? el("span", { class: "badge confirmed" }, "🎉 Bestanden")
        : x.exam_result === "failed" ? el("span", { class: "badge rejected" }, "Nicht bestanden") : el("span", { class: "badge requested" }, "offen"),
      el("div", { class: "actions" }, x.exam_result
        ? el("button", { type: "button", class: "btn small ghost", onclick: setRes(null) }, "Ergebnis zurücksetzen")
        : [el("button", { type: "button", class: "btn small ok", onclick: setRes("passed") }, "✓ Bestanden"),
           el("button", { type: "button", class: "btn small danger", onclick: setRes("failed") }, "✗ Nicht bestanden")]));
  }
  let tick = null;
  if (isT) {
    tick = el("button", { class: "btn" + (x.done ? " ghost" : " ok") }, x.done ? "Haken zurücknehmen" : "✓ Als gehalten abhaken");
    tick.onclick = () => busy(tick, async () => {
      const { error } = await sb.from("theory_lessons").update({ done: !x.done }).eq("id", x.id);
      if (error) throw error;
      x.done = !x.done; closeModal(); toast(x.done ? "✓ Theorie abgehakt." : "Haken zurückgenommen."); render();
    });
  }
  if (!isT && x.kind === "lesson") {
    tick = el("button", { class: "btn" + (x.done ? " ghost" : " ok") }, x.done ? "Haken zurücknehmen" : "✓ Als gefahren abhaken");
    tick.onclick = () => busy(tick, async () => { await setOwnDone(x, !x.done); closeModal(); });
  }
  // Ändern: Schüler ohne App (und Theorie) sofort – es wird anderweitig abgesprochen
  const eDate = el("input", { type: "date", value: dateInput(start) });
  const eTime = el("input", { type: "time", value: timeInput(start), step: 300 });
  const eDur = durationControl(x.duration_min);
  const eName = isT ? null : el("input", { maxlength: 80, value: x.student_name || "" });
  // Notiz steht oben in einem eigenen Feld (auch bei Prüfungen) – hier nur noch bezahlt/unbezahlt
  const ePn = !isT && x.kind === "lesson" ? payNoteFields(!x.no_pay, "", true) : null;
  const eBooked = !isT && x.kind === "lesson" && (feat("moved") || x.booked_on) ? el("input", { type: "date", value: x.booked_on || "" }) : null;
  const eSave = el("button", { class: "btn" }, "Änderung speichern");
  eSave.onclick = () => busy(eSave, async () => {
    const at = fromInputs(eDate.value, eTime.value);
    if (isNaN(at)) throw new Error("Bitte Datum und Uhrzeit angeben");
    if (eName && !eName.value.trim()) throw new Error("Bitte den Namen eintragen");
    const { error } = isT
      ? await sb.from("theory_lessons").update({ held_at: at.toISOString(), duration_min: eDur.value }).eq("id", x.id)
      : await sb.from("own_entries").update({ starts_at: at.toISOString(), duration_min: eDur.value, student_name: eName.value.trim(),
        ...(ePn ? { no_pay: ePn.noPay() } : {}),
        ...(eBooked ? { booked_on: eBooked.value && eBooked.value !== dateInput(at) ? eBooked.value : null } : {}) }).eq("id", x.id);
    if (error) throw error;
    closeModal(); toast("Geändert."); render();
  });
  const editBox = el("details", { class: "fold" }, el("summary", {}, ePn ? "✎ Ändern (Datum, Uhrzeit, Dauer, Lohn, Notiz)" : "✎ Ändern (Datum, Uhrzeit, Dauer)"),
    eName ? [el("label", {}, "Name"), eName] : null,
    el("div", { class: "row" }, el("div", {}, el("label", {}, "Datum"), eDate), el("div", {}, el("label", {}, "Beginn"), eTime)),
    el("label", {}, "Dauer"), eDur.node, ePn ? ePn.node : null,
    eBooked ? [el("label", {}, "📅 Auf anderen Tag legen – im System eingetragen am (leer = ursprünglicher Fahrtag)"), eBooked] : null,
    el("p", { class: "muted small" }, isT ? "" : "Der/die Schüler/in hat keine App – die Änderung gilt sofort."),
    el("div", { class: "actions" }, eSave));
  openModal(isT ? "📚 Theorieunterricht" : `${ownLabel(x)} · ${x.student_name}`,
    el("p", {}, el("b", {}, fmtDate(start)), el("br"), `${fmtRange(start, x.duration_min)} Uhr · ${x.duration_min} Min.`),
    isT ? el("p", {}, x.done ? "✓ Abgehakt – gehalten" : "☐ Noch nicht abgehakt") : null,
    resSec,
    !isT && x.booked_on ? el("div", { class: "notice wish" }, `📅 Im System eingetragen am ${fmtDayStr(x.booked_on)} – zählt in der Kontrolle an diesem Tag.`) : null,
    editBox,
    !isT ? el("p", { class: "small muted" }, "Eintrag nur für deinen Kalender – der/die Schüler/in hat keinen App-Zugang, andere Schüler/innen sehen diese Zeit nicht als frei.") : null,
    !isT && x.kind === "lesson" ? el("p", {}, x.done ? (x.no_pay ? "✓ Abgehakt – 💸 unbezahlt" : "✓ Abgehakt – 💶 bezahlt, zählt in Kontrolle und Lohn") : "☐ Noch nicht abgehakt") : null,
    !isT && feat("notes") ? ownNoteSec(x) : text ? el("p", {}, "Notiz: ", text) : null,
    el("div", { class: "actions" }, tick, del, el("button", { class: "btn ghost", onclick: closeModal }, "Schließen")));
}
// Einträge für die Kalender-Woche (eigene Einträge sehen aus wie normale Fahrstunden/Prüfungen, nur mit 📵 = ohne App)
const plannedExtras = (p) => (p.blocks || []).map((x) => ({ at: x.starts_at,
  node: el("button", { class: "slot block", onclick: (ev) => { ev.stopPropagation(); openBlock(x); } },
    slotHead(`📌 ${fmtRange(x.starts_at, x.duration_min)}`, "privat"), x.reason) })).concat(p.theory.map((t) => ({ at: t.held_at,
  node: el("button", { class: "slot theory", onclick: (ev) => { ev.stopPropagation(); openPlanned("theory", t); } },
    slotHead(fmtRange(t.held_at, t.duration_min), t.done ? "✓ gehalten" : "Theorie"), (t.done ? "✓ " : "") + "📚 Theorieunterricht" + (t.note ? ` · ${t.note}` : "")) })))
  .concat(p.own.map((x) => ({ at: x.starts_at,
    node: feat("moved") && x.booked_on && x.booked_on !== dateInput(x.starts_at)
      ? el("button", { class: "slot moved-away", onclick: (ev) => { ev.stopPropagation(); openPlanned("own", x); } }, `→ ${x.student_name} · ${fmtTime(x.starts_at)} – liegt am ${fmtDayStr(x.booked_on)}`)
      : x.kind === "exam"
      ? el("button", { class: "slot exam", onclick: (ev) => { ev.stopPropagation(); openPlanned("own", x); } },
          slotHead(`🎓 ${fmtRange(x.starts_at, x.duration_min)}`, ownExamRes(x) || "Prüfung"), x.student_name + tryText(x._nr), feat("notes") ? noteIcon(x.note, `📝 ${x.student_name}`, () => openPlanned("own", x)) : null)
      : el("button", { class: "slot " + (x.done ? "done" : "confirmed"), onclick: (ev) => { ev.stopPropagation(); openPlanned("own", x); } },
          slotHead(fmtRange(x.starts_at, x.duration_min), x.done ? "gefahren" : "bestätigt"),
          (x.done ? `✓ ${x.duration_min} Min. ${LESSON_ICON[x.lesson_type] || ""} · ` : "") + x.student_name, movedChip(x.booked_on, x.starts_at, true), feat("notes") ? noteIcon(x.note, `📝 ${x.student_name}`, () => openPlanned("own", x)) : null) })));
// Einträge für „Heute“
const plannedToday = (p, day) => (p.blocks || []).filter((x) => sameDay(new Date(x.starts_at), day)).map((x) => ({ at: x.starts_at,
  node: el("div", { class: "tr tap-row block", onclick: rowTap(() => openBlock(x)) }, el("div", { class: "tr-head" }, el("b", { class: "tr-time" }, fmtTime(x.starts_at)),
    el("span", { class: "tr-name" }, "📌 " + x.reason), el("span", { class: "tr-pill" }, `bis ${fmtTime(addMin(x.starts_at, x.duration_min))}`),
    el("span", { class: "tr-icon", "aria-hidden": "true" }, "›"))) })).concat(p.theory.filter((t) => sameDay(new Date(t.held_at), day)).map((t) => ({ at: t.held_at,
  node: el("div", { class: "tr tap-row theory", onclick: rowTap(() => openPlanned("theory", t)) }, el("div", { class: "tr-head" }, el("b", { class: "tr-time" }, fmtTime(t.held_at)),
    el("span", { class: "tr-name" }, (t.done ? "✓ " : "") + "📚 Theorieunterricht" + (t.note ? ` · ${t.note}` : "")), el("span", { class: "tr-pill" }, `${t.duration_min} Min.`),
    el("span", { class: "tr-icon", "aria-hidden": "true" }, "›"))) }))
  .concat(p.own.filter((x) => sameDay(new Date(x.starts_at), day)).map((x) => {
    const start = new Date(x.starts_at).getTime(), end = start + x.duration_min * 60000, now = Date.now();
    if (feat("moved") && x.booked_on && x.booked_on !== dateInput(x.starts_at))
      return { at: x.starts_at, node: el("div", { class: "tr tap-row moved-away", onclick: rowTap(() => openPlanned("own", x)) },
        el("div", { class: "tr-head" }, el("span", { class: "tr-time" }, fmtTime(x.starts_at)), el("span", { class: "tr-name" }, `→ ${x.student_name} – liegt am ${fmtDayStr(x.booked_on)}`), el("span", { class: "tr-icon", "aria-hidden": "true" }, "›"))) };
    const name = [el("span", { class: "tr-name" }, (x.kind === "exam" ? "🎓 " : "") + x.student_name), feat("notes") ? noteIcon(x.note, `📝 ${x.student_name}`, () => openPlanned("own", x)) : null];
    if (x.kind === "exam") return { at: x.starts_at, node: el("div", { class: "tr tap-row exam" + (x.exam_result ? " " + x.exam_result : ""), onclick: rowTap(() => openPlanned("own", x)) }, el("div", { class: "tr-head" }, el("b", { class: "tr-time" }, fmtTime(x.starts_at)), name, examPill(x.exam_result, x.starts_at, x.duration_min, "Prüfung")), tryLine(x._nr)) };
    const phase = x.done ? "done" : now >= start && now < end ? "live" : now >= end ? "over" : "next";
    const canTick = !x.done && now >= start - 45 * 60000;
    return { at: x.starts_at, node: el("div", { class: "tr tap-row " + phase, onclick: rowTap(() => openPlanned("own", x)) }, el("div", { class: "tr-head" }, el("b", { class: "tr-time" }, fmtTime(x.starts_at)), name,
      x.done ? el("span", { class: "tr-pill ok" }, `✓ ${x.duration_min} Min.`)
        : el("button", { type: "button", class: "tr-pill tap" + (phase === "live" ? " live" : phase === "over" ? " over" : ""), onclick: () => openPlanned("own", x) }, `${x.duration_min} Min. ✎`),
      canTick && feat("quick_tick") ? el("button", { class: "tr-tick", title: "Gefahren abhaken", "aria-label": "Gefahren abhaken", onclick: (ev) => { ev.currentTarget.disabled = true; setOwnDone(x, true).catch(fail); } }, "✓") : null,
      el("span", { class: "tr-icon", "aria-hidden": "true" }, "›")),
      phase === "next" && !canTick ? el("div", { class: "tr-foot" }, el("button", { type: "button", class: "tr-cancel", title: "Fahrstunde absagen", onclick: () => cancelOwn(x) }, "Absagen")) : null) };
  })));
// Fahrstunde eines Schülers ohne App absagen = Eintrag entfernen
async function cancelOwn(x) {
  if (!confirm(`Fahrstunde mit ${x.student_name} am ${fmtDate(x.starts_at)} um ${fmtTime(x.starts_at)} Uhr absagen? Der Eintrag wird entfernt.`)) return;
  const { error } = await sb.from("own_entries").delete().eq("id", x.id);
  if (error) return fail(error);
  toast(`Fahrstunde mit ${x.student_name} abgesagt.`);
  render();
}
// ===== Keine Überschneidungen (immer aktiv) =====
// Neue Fahrstunden dürfen sich weder untereinander noch mit Bestehendem überschneiden.
// Vorschlag: Was sich überschneidet, rückt nach (hinter die vorherige Fahrstunde). Liegt danach etwas Festes
// (gebuchte Fahrstunde, Schüler/in ohne App, Prüfung, Theorie, Privat), wird bis zu dessen Beginn gekürzt.
// Freie, noch nicht gebuchte Termine rücken mit nach. Nichts wird ohne Rückfrage geändert.
const MIN_LESSON = 45;   // kürzer als eine Fahrstunde (45 Min.) wird nicht gekürzt – dann rückt die Fahrstunde hinter den festen Termin
async function avoidOverlap(items, ignoreSlot = null) {
  if (!items.length) return items;
  const ms = (x) => new Date(x).getTime();
  const lo = new Date(Math.min(...items.map((x) => ms(x.starts_at))) - 12 * 3600000).toISOString();
  const hi = new Date(Math.max(...items.map((x) => ms(x.starts_at) + x.duration_min * 60000)) + 12 * 3600000).toISOString();
  const [sl, ow, ex, bl, th] = await Promise.all([
    sb.from("slots").select("id,starts_at,duration_min,bookings(status,profiles(first_name,last_name))").eq("teacher_id", state.profile.id).gte("starts_at", lo).lt("starts_at", hi),
    sb.from("own_entries").select("id,student_name,starts_at,duration_min").eq("teacher_id", state.profile.id).gte("starts_at", lo).lt("starts_at", hi),
    sb.from("exams").select("exam_at,duration_min,profiles(first_name,last_name)").gte("exam_at", lo).lt("exam_at", hi),
    sb.from("time_blocks").select("starts_at,duration_min,reason").eq("teacher_id", state.profile.id).gte("starts_at", lo).lt("starts_at", hi),
    sb.from("theory_lessons").select("held_at,duration_min").eq("teacher_id", state.profile.id).gte("held_at", lo).lt("held_at", hi),
  ]);
  const fixed = [], movable = [];
  const add = (at, dur, label) => fixed.push({ s: ms(at), e: ms(at) + (dur || 0) * 60000, label });
  const newStarts = new Set(items.map((x) => ms(x.starts_at)));
  for (const q of sl.data || []) {
    if (q.id === ignoreSlot) continue;
    const bk = (q.bookings || []).find((y) => ["requested", "confirmed", "offered"].includes(y.status));
    if (bk) add(q.starts_at, q.duration_min, `${fullName(bk.profiles)} (${bk.status === "confirmed" ? "bestätigt" : bk.status === "offered" ? "angeboten" : "angefragt"})`);
    else if (!newStarts.has(ms(q.starts_at))) movable.push({ id: q.id, s0: ms(q.starts_at), dur: q.duration_min, label: "Freier Termin" });
  }
  for (const q of ow.data || []) add(q.starts_at, q.duration_min, `${q.student_name} (ohne App)`);
  for (const q of ex.data || []) add(q.exam_at, q.duration_min || 55, "Prüfung " + fullName(q.profiles));
  for (const q of bl.data || []) add(q.starts_at, q.duration_min, "📌 " + (q.reason || "Privat"));
  for (const q of th.data || []) add(q.held_at, q.duration_min, "📚 Theorie");
  // Gleiche Startzeit wie ein vorhandener freier Termin: den gibt es schon (wird beim Speichern übersprungen)
  const dupFree = new Set(movable.map((m) => m.s0));
  items.forEach((x, k) => { if (!dupFree.has(ms(x.starts_at))) movable.push({ item: x, k, s0: ms(x.starts_at), dur: x.duration_min, label: "Neu" }); });
  movable.sort((a, b) => a.s0 - b.s0 || (a.item ? 1 : 0) - (b.item ? 1 : 0) || (a.k || 0) - (b.k || 0));
  fixed.sort((a, b) => a.s - b.s);
  // cursor = Ende des zuletzt Eingeplanten; pushed = es stammt von einer NEUEN Fahrstunde (oder wurde ihretwegen verschoben).
  // Vorhandene freie Termine rücken nur nach, wenn eine neue Fahrstunde sie verdrängt – alte Überschneidungen untereinander bleiben unberührt.
  let cursor = -Infinity, pushed = false;
  for (const m of movable) {
    if (!m.item && !(pushed && m.s0 < cursor)) {
      Object.assign(m, { s: m.s0, d: m.dur, cutBy: null });
      if (m.s0 + m.dur * 60000 > cursor || !pushed) { cursor = Math.max(cursor, m.s0 + m.dur * 60000); pushed = false; }
      continue;
    }
    let s = Math.max(m.s0, cursor), d = m.dur, cutBy = null;
    for (let guard = 0; guard < 50; guard++) {
      const inside = fixed.find((f) => f.s <= s && s < f.e);
      if (inside) { s = inside.e; continue; }
      const next = fixed.find((f) => f.s > s && f.s < s + m.dur * 60000);
      if (next) {
        const left = Math.round((next.s - s) / 60000);
        if (left >= Math.min(MIN_LESSON, m.dur)) { d = left; cutBy = next; } else { s = next.e; continue; }
      }
      break;
    }
    Object.assign(m, { s, d, cutBy });
    cursor = s + d * 60000; pushed = true;
  }
  const changed = movable.filter((m) => m.s !== m.s0 || m.d !== m.dur);
  if (!changed.length) return items;
  const multiDay = new Set(movable.filter((m) => m.item).map((m) => dateInput(new Date(m.s0)))).size > 1;
  const t = (x) => (multiDay ? fmtDay(new Date(x).toISOString()) + " " : "") + fmtTime(new Date(x).toISOString());
  const rng = (x, d) => `${t(x)}–${fmtTime(new Date(x + d * 60000).toISOString())}`;
  const lines = changed.map((m) => {
    const who = m.item ? "Neu" : "Freier Termin";
    const moved = m.s !== m.s0 ? `${who} ${t(m.s0)} → rückt nach auf ${rng(m.s, m.d)}` : `${who} ${rng(m.s, m.d)}`;
    return "• " + moved + (m.d !== m.dur ? ` – gekürzt auf ${m.d} Min. (danach: ${m.cutBy.label})` : "");
  });
  const text = "⚠️ Diese Zeiten würden sich überschneiden!\n\nVorschlag ohne Überschneidung:\n" + lines.slice(0, 12).join("\n")
    + (lines.length > 12 ? `\n… und ${lines.length - 12} weitere` : "")
    + "\n\nOK = so eintragen\nAbbrechen = nichts eintragen (Zeiten selbst ändern)";
  if (!confirm(text)) return null;
  // Vorhandene freie Termine nachrücken (von hinten nach vorn)
  for (const m of changed.filter((x) => !x.item).sort((a, b) => b.s - a.s)) {
    const { error } = await sb.from("slots").update({ starts_at: new Date(m.s).toISOString(), duration_min: m.d }).eq("id", m.id);
    if (error) throw error;
  }
  return items.map((x, k) => { const m = movable.find((y) => y.item && y.k === k); return m ? { ...x, starts_at: new Date(m.s).toISOString(), duration_min: m.d } : x; });
}
// Ein einzelner Termin (Nachtragen, Verschieben): Vorschlag direkt ins Formular übernehmen
async function avoidOverlapOne(start, durCtl, ignoreSlot, dateIn, timeIn) {
  const res = await avoidOverlap([{ starts_at: start.toISOString(), duration_min: durCtl.value }], ignoreSlot);
  if (!res) return null;
  const at = new Date(res[0].starts_at);
  if (res[0].duration_min !== durCtl.value) durCtl.set(res[0].duration_min);
  if (dateIn) dateIn.value = dateInput(at);
  if (timeIn) timeIn.value = timeInput(at);
  return at;
}
const offOn = (day) => { const d = dateInput(day); return (state.timeOff || []).find((t) => d >= t.from_day && d <= t.to_day); };
// 🎉 Gesetzliche Feiertage je Bundesland – selbst berechnet (kein Internet nötig, gilt für jedes Jahr)
const BUNDESLAENDER = [["BW", "Baden-Württemberg"], ["BY", "Bayern"], ["BE", "Berlin"], ["BB", "Brandenburg"], ["HB", "Bremen"], ["HH", "Hamburg"],
  ["HE", "Hessen"], ["MV", "Mecklenburg-Vorpommern"], ["NI", "Niedersachsen"], ["NW", "Nordrhein-Westfalen"], ["RP", "Rheinland-Pfalz"],
  ["SL", "Saarland"], ["SN", "Sachsen"], ["ST", "Sachsen-Anhalt"], ["SH", "Schleswig-Holstein"], ["TH", "Thüringen"]];
const stateName = (c) => (BUNDESLAENDER.find((x) => x[0] === c) || [, ""])[1];
const holidayCache = {};
function holidaysOf(year, st, extra) {
  const ck = `${year}|${st || ""}|${extra ? 1 : 0}`;
  if (holidayCache[ck]) return holidayCache[ck];
  // Ostersonntag (anonymer gregorianischer Algorithmus)
  const a = year % 19, b = Math.floor(year / 100), c = year % 100, d = Math.floor(b / 4), e = b % 4, f = Math.floor((b + 8) / 25),
    g = Math.floor((b - f + 1) / 3), h = (19 * a + b - d - g + 15) % 30, i = Math.floor(c / 4), k = c % 4,
    l = (32 + 2 * e + 2 * i - h - k) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451), n = h + l - 7 * m + 114;
  const easter = new Date(year, Math.floor(n / 31) - 1, (n % 31) + 1);
  const E = (x) => dateInput(addDays(easter, x)), F = (mm, dd) => dateInput(new Date(year, mm - 1, dd));
  const only = (...list) => list.includes(st);
  const bb = new Date(year, 10, 22); while (bb.getDay() !== 3) bb.setDate(bb.getDate() - 1);   // Buß- und Bettag: Mittwoch vor dem 23.11.
  const list = [
    [F(1, 1), "Neujahr"], only("BW", "BY", "ST") && [F(1, 6), "Heilige Drei Könige"], only("BE", "MV") && [F(3, 8), "Frauentag"],
    [E(-2), "Karfreitag"], [E(0), "Ostersonntag"], [E(1), "Ostermontag"], [F(5, 1), "Tag der Arbeit"], [E(39), "Christi Himmelfahrt"],
    [E(49), "Pfingstsonntag"], [E(50), "Pfingstmontag"], only("BW", "BY", "HE", "NW", "RP", "SL") && [E(60), "Fronleichnam"],
    only("SL") && [F(8, 15), "Mariä Himmelfahrt"], only("TH") && [F(9, 20), "Weltkindertag"], [F(10, 3), "Tag der Deutschen Einheit"],
    only("BB", "HB", "HH", "MV", "NI", "SN", "ST", "SH", "TH") && [F(10, 31), "Reformationstag"],
    only("BW", "BY", "NW", "RP", "SL") && [F(11, 1), "Allerheiligen"], only("SN") && [dateInput(bb), "Buß- und Bettag"],
    extra && [F(12, 24), "Heiligabend"], [F(12, 25), "1. Weihnachtstag"], [F(12, 26), "2. Weihnachtstag"], extra && [F(12, 31), "Silvester"],
  ].filter(Boolean);
  return (holidayCache[ck] = Object.fromEntries(list));
}
// Name des Feiertags an diesem Tag (oder null) – nach dem Bundesland des Fahrlehrers
const holidayOn = (day) => {
  if (!feat("holidays") || !state.settings) return null;
  const d = new Date(day);
  return holidaysOf(d.getFullYear(), state.settings.holiday_state, state.settings.holiday_extra)[dateInput(d)] || null;
};
// Schüler-Kalender: Feiertage ohne freigegebene Termine → „🎉 Feiertag“
function holidayExtras(hasSlots) {
  const list = [], r = viewRange();
  for (let i = 0; i < r.days; i++) {
    const day = addDays(r.from, i), name = holidayOn(day);
    if (!name || offOn(day) || hasSlots(dateInput(day))) continue;
    list.push({ at: new Date(day.getFullYear(), day.getMonth(), day.getDate(), 0, 0).toISOString(),
      node: el("div", { class: "slot holiday", role: "note" }, el("div", { class: "fd-title" }, "🎉 " + name), el("div", { class: "fd-text" }, "Feiertag – keine Fahrstunden")) });
  }
  return list;
}
const fmtDayStr = (s) => new Date(s + "T12:00:00").toLocaleDateString("de-DE", { weekday: "short", day: "2-digit", month: "2-digit", year: "numeric" });
const offRange = (t) => (t.from_day === t.to_day ? fmtDayStr(t.from_day) : `${fmtDayStr(t.from_day)} – ${fmtDayStr(t.to_day)}`);
// Kalender-Einträge „Urlaub“ für jeden gesperrten Tag der angezeigten Woche
function offExtras(onClick) {
  const list = [];
  const r = viewRange();
  for (let i = 0; i < r.days; i++) {
    const day = addDays(r.from, i), t = offOn(day);
    if (t) list.push({ at: new Date(day.getFullYear(), day.getMonth(), day.getDate(), 0, 0).toISOString(),
      node: el(onClick ? "button" : "div", { class: "slot off", onclick: onClick ? (e) => { e.stopPropagation(); onClick(); } : null },
        slotHead("🏖️ Ganzer Tag", "gesperrt / " + (t.note || "Urlaub")), onClick ? null : "Fahrlehrer nicht verfügbar") });
  }
  return list;
}

// Nach dem Sperren: freie Termine in diesen Tagen löschen (nach Rückfrage), gebuchte nur melden
async function afterTimeOff(fromKey, toKey) {
  const start = fromInputs(fromKey, "00:00"), end = addDays(fromInputs(toKey, "00:00"), 1);
  const { data: slots } = await sb.from("slots").select("id,starts_at,bookings(status)")
    .eq("teacher_id", state.profile.id).gte("starts_at", start.toISOString()).lt("starts_at", end.toISOString());
  const isBooked = (x) => (x.bookings || []).some((b) => ["requested", "confirmed", "offered"].includes(b.status));
  const booked = (slots || []).filter(isBooked);
  await loadTimeOff();
  const freeOff = (slots || []).filter((x) => !isBooked(x) && offOn(new Date(x.starts_at)));
  if (freeOff.length && confirm(`An diesen Tagen gibt es ${freeOff.length} freie Termin${freeOff.length === 1 ? "" : "e"}. Jetzt löschen?`)) {
    const { error } = await sb.from("slots").delete().in("id", freeOff.map((x) => x.id));
    if (error) throw error;
  }
  const bookedOff = booked.filter((x) => offOn(new Date(x.starts_at)));
  if (bookedOff.length) alert(`Achtung: An diesen Tagen gibt es ${bookedOff.length} angefragte/gebuchte Fahrstunde${bookedOff.length === 1 ? "" : "n"}. Bitte im Kalender selbst absagen oder verschieben.`);
}

async function openTimeOff() {
  state.renderOnClose = true;
  const list = await loadTimeOff();
  const from = el("input", { type: "date", value: dateInput(new Date()) });
  const to = el("input", { type: "date", value: dateInput(new Date()) });
  from.addEventListener("change", () => { if (to.value < from.value) to.value = from.value; });
  const note = el("input", { maxlength: 100, value: "Urlaub", placeholder: "z. B. Urlaub, Fortbildung, Feiertag" });
  const chips = el("div", { class: "chips" }, ["Urlaub", "Frei", "Krank", "Fortbildung", "Feiertag"].map((t) =>
    el("button", { type: "button", class: "btn small ghost", onclick: () => (note.value = t) }, t)));
  const save = el("button", { class: "btn" }, "Tage sperren");
  save.onclick = () => busy(save, async () => {
    if (!from.value || !to.value || to.value < from.value) throw new Error("Bitte gültigen Zeitraum wählen (bis ≥ von)");
    const { error } = await sb.from("time_off").insert({ from_day: from.value, to_day: to.value, note: note.value.trim() || null });
    if (error) throw error;
    // Termine im gesperrten Zeitraum prüfen: freie löschen (nach Rückfrage), gebuchte nur melden
    const start = fromInputs(from.value, "00:00"), end = addDays(fromInputs(to.value, "00:00"), 1);
    const { data: slots } = await sb.from("slots").select("id,starts_at,bookings(status)")
      .gte("starts_at", start.toISOString()).lt("starts_at", end.toISOString());
    const isBooked = (x) => (x.bookings || []).some((b) => ["requested", "confirmed", "offered"].includes(b.status));
    const free = (slots || []).filter((x) => !isBooked(x)), booked = (slots || []).filter(isBooked);
    let msg = "Zeitraum gesperrt.";
    if (free.length && confirm(`In diesem Zeitraum gibt es ${free.length} freie Termin${free.length === 1 ? "" : "e"}. Jetzt löschen?`)) {
      const { error: e2 } = await sb.from("slots").delete().in("id", free.map((x) => x.id));
      if (e2) throw e2;
      msg += ` ${free.length} freie Termin${free.length === 1 ? "" : "e"} gelöscht.`;
    }
    if (booked.length) alert(`Achtung: In diesem Zeitraum gibt es ${booked.length} angefragte/gebuchte Fahrstunde${booked.length === 1 ? "" : "n"}. Bitte im Kalender selbst absagen oder verschieben.`);
    toast(msg);
    openTimeOff();
  });
  const row = (t) => el("div", { class: "list-item" },
    el("div", { class: "head" },
      el("div", {}, el("b", {}, "🏖️ " + (t.note || "Frei")), el("div", {}, offRange(t))),
      el("button", { class: "btn small danger", "aria-label": "Sperre aufheben", onclick: async () => {
        if (!confirm("Diese Sperre aufheben? Die Tage sind dann wieder buchbar.")) return;
        const { error } = await sb.from("time_off").delete().eq("id", t.id);
        if (error) return fail(error);
        toast("Sperre aufgehoben.");
        openTimeOff();
      } }, "× Aufheben")));
  const today = dateInput(new Date());
  const current = list.filter((t) => t.to_day >= today), past = list.filter((t) => t.to_day < today);
  openModal("🏖️ Urlaub & freie Tage",
    el("p", { class: "muted small" }, "An gesperrten Tagen können Schüler/innen nichts anfragen, und beim Anlegen werden diese Tage übersprungen. Schüler sehen „Fahrlehrer nicht verfügbar“."),
    el("div", { class: "row" }, el("div", {}, el("label", {}, "Von"), from), el("div", {}, el("label", {}, "Bis einschließlich"), to)),
    el("label", {}, "Grund (sehen auch die Schüler/innen)"), note, chips,
    el("div", { class: "actions" }, save),
    el("hr"),
    el("h3", {}, "Gesperrt"),
    current.length ? current.map(row) : el("p", { class: "muted small" }, "Keine gesperrten Tage."),
    past.length ? el("details", { class: "fold" }, el("summary", {}, `Vergangene (${past.length})`), past.map(row)) : null);
}

// Sperre eines Tages als kurzer Text: krank, Urlaub oder eigener Grund
function offLabel(t) {
  const note = (t.note || "").trim();
  if (/krank/i.test(note)) return "🤒 Krank – gesperrt";
  if (!note || /urlaub/i.test(note)) return "🏖️ Urlaub – gesperrt";
  return `🚫 ${note} – gesperrt`;
}
// Fahrlehrer: Tagesübersicht – wie viele Termine freigegeben, frei, angefragt, bestätigt, voll belegt oder gesperrt.
// Gibt null zurück, wenn es an dem Tag nichts anzuzeigen gibt.
function dayOverview(daySlots, day, { withOff = true, onClick = null } = {}) {
  const off = withOff ? offOn(day) : null;
  const n = { confirmed: 0, done: 0, requested: 0, offered: 0, free: 0, held: 0, missed: 0, failed: 0 };
  const now = Date.now();
  for (const s of daySlots) {
    const b = activeBooking(s);
    if (b) n[b.status === "confirmed" && b.actual_minutes !== null && b.actual_minutes !== undefined ? "done" : b.status]++;
    else if (new Date(s.starts_at).getTime() >= now) n[relPending(s) ? "held" : "free"]++;
    else if ((s.bookings || []).some((x) => NOT_HELD_ICON[x.status])) n.failed++;
    else n.missed++;
  }
  const total = daySlots.length - n.held, taken = n.confirmed + n.done;
  const chip = (cls, text) => el("span", { class: "ov-chip " + cls }, text);
  const hol = !off && !offOn(day) ? holidayOn(day) : null;
  const chips = [off ? chip("off", offLabel(off)) : null, hol ? chip("hol", "🎉 " + hol) : null];
  if (n.held) chips.push(chip("held", `🕒 ${n.held} geplant`));
  if (total && taken === total) chips.push(chip("full", `✅ Voll belegt · ${taken} von ${total} ${n.done === total ? "gefahren" : "bestätigt"}`));
  else if (total) chips.push(
    chip("all", `${total} freigegeben`),
    n.free ? chip("free", `${n.free} frei`) : null,
    n.requested ? chip("req", `${n.requested} angefragt`) : null,
    n.offered ? chip("offer", `${n.offered} angeboten`) : null,
    n.confirmed ? chip("conf", `${n.confirmed} bestätigt`) : null,
    n.done ? chip("done", `${n.done} gefahren`) : null,
    n.failed ? chip("done", `${n.failed} ausgefallen`) : null,
    n.missed ? chip("done", `${n.missed} nicht gebucht`) : null);
  if (!chips.some(Boolean)) return null;
  return onClick
    ? el("button", { type: "button", class: "day-ov tap", title: "Im Kalender ansehen", onclick: (e) => { e.stopPropagation(); onClick(day); } }, chips)
    : el("div", { class: "day-ov" }, chips);
}
// Text für Tage ohne Termine (Fahrlehrer): nur für heute und später interessant
const noSlotsText = (day) => (dayStart(day) >= dayStart(new Date()) ? "Keine Termine freigegeben" : "—");

// extras: weitere Einträge im Kalender, z. B. Prüfungen – [{ at, node }]
// overview: nur Fahrlehrer – zeigt je Tag die Zusammenfassung über den Terminen
function weekGrid(slots, renderSlot, onAddDay, extras = [], overview = false) {
  const today = new Date();
  const days = [];
  const r = viewRange();
  for (let i = 0; i < r.days; i++) {
    const day = addDays(r.from, i);
    const daySlots = slots.filter((s) => sameDay(new Date(s.starts_at), day));
    const dayExtras = extras.filter((x) => sameDay(new Date(x.at), day)).map((x) => x.node);
    // Sonntage nur zeigen, wenn dort etwas steht (Tage davor bleiben, damit „Letzte Tage“ stimmt)
    if (isPhone() && i >= PAST_DAYS && !isWorkday(day) && !daySlots.length && !dayExtras.length) continue;
    days.push(el("div", {
      class: "day" + (sameDay(day, today) ? " today" : "") + (onAddDay ? " tappable" : ""),
      onclick: onAddDay ? (e) => { if (!e.target.closest(".slot")) onAddDay(day); } : null,
    },
      el("div", { class: "day-head" }, el("span", {}, fmtDay(day)),
        onAddDay ? el("button", { class: "plus", title: "Termin an diesem Tag anlegen", onclick: (e) => { e.stopPropagation(); onAddDay(day); } }, "+") : null),
      overview ? dayOverview(daySlots, day, { withOff: false }) : null,
      dayExtras,
      daySlots.length ? daySlots.map(renderSlot) : dayExtras.length ? null : el("div", { class: "empty" }, overview ? noSlotsText(day) : "—"),
    ));
  }
  if (!isPhone()) return el("div", { class: "week" }, days);
  // Handy: die Tage vor dem ersten sichtbaren Tag hinter einem Balken verstecken (beim App-Start immer zu)
  const past = el("div", { class: "past-days", hidden: !state.showPast }, days.slice(0, PAST_DAYS));
  const label = sameDay(listAnchor(), today) ? `Letzte ${PAST_DAYS} Tage` : `${PAST_DAYS} Tage davor`;
  const bar = el("button", { type: "button", class: "past-bar", "aria-expanded": String(!!state.showPast) });
  const paint = () => {
    bar.textContent = state.showPast ? `▼ ${label} ausblenden` : `▲ ${label} anzeigen`;
    bar.setAttribute("aria-expanded", String(!!state.showPast));
    past.hidden = !state.showPast;
  };
  bar.onclick = () => { state.showPast = !state.showPast; paint(); };
  paint();
  return el("div", { class: "week" }, bar, past, days.slice(PAST_DAYS));
}

/* ---------------- Admin: Heute – der Fahrtag auf einen Blick, mit Abhaken per Tipp ---------------- */

async function adminToday() {
  // Die nächsten Arbeitstage untereinander (Start: heute) – wischen oder ‹ › blättert tageweise.
  // Freie Tage (Sonntag, Samstag wenn ausgeschaltet) erscheinen nur, wenn dort etwas eingetragen ist.
  const DAYS = 14;
  const noSunday = (d, dir = 1) => { while (!isWorkday(d)) d = addDays(d, dir); return d; };
  const start = dayStart(state.todayDate || new Date());
  let rangeEnd = start;
  for (let n = 0; n < DAYS; rangeEnd = addDays(rangeEnd, 1)) if (isWorkday(rangeEnd)) n++;
  // 2 Tage davor mitladen: damit „‹“ von Montag aus auch ein Wochenende mit Einträgen findet
  const from = addDays(start, -2), to = rangeEnd, now = Date.now();
  const [{ data: slots, error }, { data: exams }, planned] = await Promise.all([
    sb.from("slots").select("id,starts_at,duration_min,meeting_point,note,release_at,bookings(id,status,actual_minutes,late_cancel,lesson_type,meeting_point,student_id,decided_at,teacher_note,booked_on,late_student,late_teacher,late_student_seen,late_teacher_seen,student_feedback,lesson_topics,profiles(first_name,last_name,phone,needs_glasses,license_class,is_conversion))")
      .gte("starts_at", from.toISOString()).lt("starts_at", to.toISOString()).order("starts_at"),
    sb.from("exams").select("id,kind,exam_at,duration_min,meeting_point,result,student_id,profiles(first_name,last_name,phone)")
      .gte("exam_at", from.toISOString()).lt("exam_at", to.toISOString()).order("exam_at"),
    loadPlanned(from, to),
  ]);
  if (error) throw error;
  await markTries(exams, planned.own);
  // Steht an diesem Tag irgendetwas? (Fahrstunde, freier Termin, Prüfung, eigener Eintrag, privater Termin, Theorie, verlegt)
  const hasEntry = (d) => (slots || []).some((s) => sameDay(new Date(s.starts_at), d))
    || (exams || []).some((e) => sameDay(new Date(e.exam_at), d))
    || (planned.own || []).some((x) => sameDay(new Date(x.starts_at), d))
    || (planned.blocks || []).some((x) => sameDay(new Date(x.starts_at), d))
    || (planned.theory || []).some((t) => sameDay(new Date(t.held_at), d))
    || (planned.moved || []).some((m) => m.day === dateInput(d));
  const showDay = (d) => isWorkday(d) || hasEntry(d);
  const dayList = [];
  for (let d = start; d < rangeEnd; d = addDays(d, 1)) if (showDay(d)) dayList.push(d);
  const first = dayList[0];
  await loadTimeOff();
  // je Termin: bestätigte Fahrstunde oder (falls ausgefallen) der zuletzt eingetragene Ausfall
  const lessons = (slots || []).map((s) => {
    const list = s.bookings || [];
    // Abgesagt und noch in der Zukunft: Der Termin ist wieder frei (erscheint unten als „Frei“)
    const b = list.find((x) => x.status === "confirmed") || (new Date(s.starts_at).getTime() > now || activeBooking(s) ? null : list.filter((x) => NOT_HELD_ICON[x.status]).pop());
    return b ? { s, b } : null;
  }).filter(Boolean);
  const lastNotHeld = (s) => (s.bookings || []).filter((x) => NOT_HELD_ICON[x.status]).sort((x, y) => String(x.decided_at || "").localeCompare(String(y.decided_at || ""))).pop();
  // Freie Termine der laufenden Woche (bis Sonntag) – antippen öffnet den Termin (dort z. B. „Schüler hinweisen“)
  // die nächsten 7 Arbeitstage ab heute (Samstag je nach Einstellung)
  let weekEnd = dayStart(new Date());
  for (let n = 0; n < 7; weekEnd = addDays(weekEnd, 1)) if (isWorkday(weekEnd)) n++;
  weekEnd = weekEnd.getTime();
  const freeSlots = !feat("free_today") ? [] : (slots || []).filter((s) => !activeBooking(s) && !lessons.some((x) => x.s.id === s.id)
    && new Date(s.starts_at).getTime() > now && (new Date(s.starts_at).getTime() < weekEnd || lastNotHeld(s)));
  const freeRow = (s) => {
    const x = lastNotHeld(s);
    return el("button", { type: "button", class: "tr free", onclick: () => openAdminSlot(s.id) },
      el("div", { class: "tr-head" }, el("b", { class: "tr-time" }, fmtTime(s.starts_at)),
        el("span", { class: "tr-name" }, relPending(s) ? `🕒 ${relShort(s)}` : "🟢 Frei"), el("span", { class: "tr-pill" }, `${s.duration_min} Min.`), el("span", { class: "tr-icon" }, "›")),
      s.note ? el("div", { class: "tr-foot small slot-note" }, "📝 " + s.note) : null,
      // Nur kurzfristige Absagen (Fehlstunde) als Hinweis – rechtzeitige stehen auf der Schüler-Karte und in der Schülerliste
      x && x.late_cancel ? el("div", { class: "tr-foot small muted" }, `${NOT_HELD_ICON[x.status]} ${fullName(x.profiles || {})} – ${STATUS_TEXT[x.status]} · Fehlstunde · wieder frei`) : null);
  };
  const mapsLink = (p) => "https://www.google.com/maps/dir/?api=1&destination=" + encodeURIComponent(p);
  // Vorwärts: nächster angezeigter Tag; zurück: vorheriger Tag mit Eintrag oder vorheriger Arbeitstag
  const go = (n) => {
    if (n > 0) state.todayDate = dayList[1] || noSunday(addDays(first, 1));
    else {
      let d = addDays(first, -1);
      while (!showDay(d) && d >= from) d = addDays(d, -1);
      state.todayDate = d >= from ? d : noSunday(d, -1);
    }
    render();
  };

  const save = async (b, patch, msg) => {
    const { error } = b._own ? await sb.from("own_entries").update({ done: true }).eq("id", b.id) : await sb.from("bookings").update(patch).eq("id", b.id);
    if (error) throw error;
    if (!b._own && patch.actual_minutes) tickPush(b.id);
    toast(msg);
    render();
  };
  // Kleines Fenster beim Tippen auf die Minuten: Dauer anpassen und abhaken (ab 45 Min. vor Beginn) oder Ausfall wählen
  const openQuick = (s, b, canTick) => {
    const p = b.profiles || {};
    const dur = durationControl(s.duration_min, { result: canTick });
    const kind = askSchalt(b) ? schaltPicker(b.lesson_type, (t) => { if (t === "schaltpruefung") dur.set(15); }) : null;
    const ok = el("button", { class: "btn ok inst-big" }, "✓ Gefahren – abhaken");
    const syncOk = () => (ok.textContent = `✓ Gefahren – ${dur.value} Min. abhaken`);
    dur.input.addEventListener("input", syncOk); syncOk();
    const box = canTick && !b._own ? afterLessonBox(b) : null;
    ok.onclick = () => busy(ok, async () => { if (box) await box.save(); closeModal(); await save(b, { actual_minutes: dur.value, lesson_type: kind ? kind.value : b.lesson_type || "normal" }, `✓ ${fullName(p)}: ${dur.value} Min. gefahren`); });
    const trainBtn = canTick && !b._own && feat("training_tick") ? el("button", { class: "btn" }, "📈 Ausbildungsstand eingeben und abhaken") : null;
    if (trainBtn) trainBtn.onclick = () => openTrainingTick({ ...b, slots: s }, b.student_id, dur.value, kind ? kind.value : b.lesson_type, box, (msg) => { toast(msg); render(); });
    const keep = el("button", { class: "btn" }, "Dauer speichern");
    keep.onclick = () => busy(keep, async () => {
      const { error } = await sb.from("slots").update({ duration_min: dur.value }).eq("id", s.id);
      if (error) throw error;
      closeModal(); toast(`Dauer geändert: ${dur.value} Min.`); render();
    });
    const { reasonBtns, noBox } = notHeldForm(s, b);
    openModal(`${fmtTime(s.starts_at)} Uhr · ${fullName(p)}`,
      kind && canTick ? [el("label", {}, "War das eine Schaltstunde?"), kind.node] : null,
      el("label", {}, canTick ? "Wie lange gefahren?" : "Geplante Dauer"), dur.node,
      box ? box.node : null,
      el("div", { class: "actions" }, canTick ? ok : keep),
      trainBtn ? el("div", { class: "actions", style: "margin-top:0" }, trainBtn) : null,
      canTick ? null : el("p", { class: "muted small", style: "margin:6px 0 0" }, "Abhaken geht ab 45 Minuten vor Beginn."),
      el("hr"),
      el("p", { class: "small", style: "margin:0 0 6px" }, el("b", {}, "✗ Nicht gefahren?")),
      el("div", { class: "tabs type-tabs" }, reasonBtns), noBox);
  };
  // Nicht gefahren: Grund antippen → darunter gleich Fehlstunde und (optional) neuen Schüler wählen → ein Knopf
  const notHeldForm = (s, b) => {
    const p = b.profiles || {};
    let why = null;
    const late = el("input", { type: "checkbox" });
    const lateWrap = el("label", { class: "check" }, late, "Fehlstunde – kostenpflichtig");
    const repl = replacePicker(b.student_id);
    const noBtn = el("button", { class: "btn danger inst-big" });
    const reasonText = el("textarea", { maxlength: 300, rows: 2, placeholder: "z. B. Auto ist in der Werkstatt" });
    // Begründung nur bei „Ich habe abgesagt“ – bei den anderen Gründen ist sie schon klar
    const reasonWrap = el("div", { hidden: true }, el("label", {}, "Begründung (optional) – der/die Schüler/in sieht sie"), reasonText);
    const silent = sickSilentBox();
    silent.node.hidden = true;
    const noBox = el("div", { hidden: true }, reasonWrap, silent.node, lateWrap, repl.node,
      el("p", { class: "muted small", style: "margin:6px 0 0" }, "Der/die Schüler/in bekommt eine Mitteilung, danach kannst du ihm auch per WhatsApp schreiben."),
      el("div", { class: "actions" }, noBtn));
    const syncNo = () => (noBtn.textContent = repl.student ? `Speichern & ${fullName(repl.student)} eintragen` : "Speichern – Fahrstunde fällt aus");
    repl.onChange(syncNo); syncNo();
    const reasonBtns = NOT_HELD.map(([v, t]) => el("button", { type: "button", class: "tab", onclick: (e) => {
      why = v;
      reasonBtns.forEach((x) => x.classList.toggle("active", x === e.currentTarget));
      late.checked = v === "no_show" || (v !== "cancelled_teacher" && isLate(s.starts_at));
      lateWrap.hidden = v === "cancelled_teacher";
      reasonWrap.hidden = v !== "cancelled_teacher";
      silent.node.hidden = v !== "sick";
      noBox.hidden = false;
    } }, t));
    noBtn.onclick = () => busy(noBtn, async () => {
      if (!why) throw new Error("Bitte einen Grund antippen");
      const quiet = why === "sick";
      const isLateCancel = why !== "cancelled_teacher" && (quiet ? !silent.attest() : late.checked);
      const note = why === "cancelled_teacher" ? reasonText.value.trim() : "";
      const { error } = await sb.from("bookings").update({ status: why, cancel_reason: quiet ? "Krank" : note || null, late_cancel: isLateCancel, actual_minutes: null, decided_at: new Date().toISOString(),
        ...(quiet ? { sick_hidden: true, sick_paid: !isLateCancel && sickPayOn() } : {}) }).eq("id", b.id);
      if (error) throw error;
      if (quiet) { const r = await repl.apply(s); closeModal(); toast(`🤒 ${fullName(p)}: krank eingetragen` + (isLateCancel ? " (Fehlstunde)" : "") + (r ? ` · ${fullName(r.st)} eingetragen` : "")); return render(); }
      pushNotHeld(b.id, why);
      afterNotHeld(s, p, why, isLateCancel, await repl.apply(s), note);
    });
    return { reasonBtns, noBox };
  };
  // Knopf „Absagen“ in der Zeile: gleich die Gründe zeigen
  const openCancel = (s, b) => {
    const { reasonBtns, noBox } = notHeldForm(s, b);
    openModal(`Absagen: ${fmtTime(s.starts_at)} Uhr · ${fullName(b.profiles || {})}`,
      el("p", { class: "small", style: "margin:0 0 6px" }, el("b", {}, "Warum fällt die Fahrstunde aus?")),
      el("div", { class: "tabs type-tabs" }, reasonBtns), noBox);
  };
  // Kompakte Zeile pro Fahrstunde – alles in einer Zeile
  const row = ({ s, b }) => {
    if (feat("moved") && b.booked_on && b.booked_on !== dateInput(s.starts_at))
      return el("div", { class: "tr tap-row moved-away", onclick: rowTap(() => openAdminSlot(s.id)) },
        el("div", { class: "tr-head" }, el("span", { class: "tr-time" }, fmtTime(s.starts_at)),
          el("span", { class: "tr-name" }, `→ ${fullName(b.profiles || {})} – liegt am ${fmtDayStr(b.booked_on)}`), el("span", { class: "tr-icon", "aria-hidden": "true" }, "›")));
    const start = new Date(s.starts_at).getTime(), end = start + s.duration_min * 60000;
    const p = b.profiles || {}, held = b.status === "confirmed", done = held && b.actual_minutes !== null;
    const meet = b.meeting_point || s.meeting_point || state.settings.meeting_point || "";
    const phase = !held ? "nothere" : done ? "done" : now >= start && now < end ? "live" : now >= end ? "over" : "next";
    const canTick = held && !done && now >= start - 45 * 60000;   // abhaken frühestens 45 Min. vor Beginn
    const head = el("div", { class: "tr-head" },
      el("b", { class: "tr-time" }, fmtTime(s.starts_at)),
      el("span", { class: "tr-name" },
        B197_TYPES.includes(b.lesson_type) ? LESSON_ICON[b.lesson_type] + " " : "", fullName(p), p.needs_glasses ? " 👓" : ""),
      movedChip(b.booked_on, s.starts_at),
      feat("notes") ? noteIcon(b.teacher_note, `📝 ${fullName(p)} · ${fmtTime(s.starts_at)} Uhr`, () => openAdminSlot(s.id)) : null,
      held && !done && b.late_student ? el("span", { class: "tr-pill late" }, `⏰ +${b.late_student}`) : null,
      held && !done && b.late_student ? lateAckBtn(b, "teacher") : null,
      topicIcons(b.lesson_topics),
      done && b.student_feedback != null ? el("span", { class: "tr-fb", title: "Selbsteinschätzung der Schüler/in" }, FEEL_ICON[b.student_feedback]) : null,
      phase === "done" ? el("span", { class: "tr-pill ok" }, `✓ ${b.actual_minutes} Min.`)
        : phase === "nothere" ? el("span", { class: "tr-pill no" }, `${NOT_HELD_ICON[b.status]} ${STATUS_TEXT[b.status]}${b.late_cancel ? " · Fehlstd." : ""}`)
        : el("button", { type: "button", class: "tr-pill tap" + (phase === "live" ? " live" : phase === "over" ? " over" : ""), title: "Dauer ändern / abhaken",
            onclick: () => openQuick(s, b, canTick) }, `${s.duration_min} Min. ✎`),
      // Schnell abhaken mit der geplanten Dauer
      canTick && feat("quick_tick") ? el("button", { class: "tr-tick", title: `Gefahren – ${s.duration_min} Min. abhaken`, "aria-label": "Gefahren abhaken", onclick: async (ev) => {
        if (askSchalt(b)) return openSchaltAsk(b, s.duration_min, save);
        const btn = ev.currentTarget; btn.disabled = true;
        try { await save(b, { actual_minutes: s.duration_min, lesson_type: b.lesson_type || "normal" }, `✓ ${fullName(p)}: ${s.duration_min} Min. gefahren`); }
        catch (e) { btn.disabled = false; fail(e); }
      } }, "✓") : null,
      phase === "next" && !b._own && feat("move") ? el("button", { class: "tr-move", title: "Verschiebung anfragen", "aria-label": "Verschiebung anfragen", onclick: () => openChangeRequest(s.id) }, "🔁") : null,
      el("span", { class: "tr-icon", "aria-hidden": "true" }, "›"));
    const meetLine = phase === "next" || phase === "live" ? el("a", { class: "tr-meet", href: mapsLink(meet), target: "_blank", rel: "noopener" }, "📍 " + meet) : null;
    // Absagen klein und links, weit weg von Minuten und Haken. Ab 45 Min. vor Beginn nur noch über die Minuten („Nicht gefahren?“)
    const cancelBtn = phase === "next" && !canTick ? el("button", { type: "button", class: "tr-cancel", title: "Fahrstunde absagen", onclick: () => openCancel(s, b) }, "Absagen") : null;
    const lateBtn = !b._own && feat("late") && held && !done && lateWindowT(s.starts_at, s.duration_min)
      ? el("button", { type: "button", class: "tr-cancel tr-late", title: "Verspätung melden", onclick: () => openLate(b, s.starts_at, "teacher") }, b.late_teacher ? `⏰ Ich: +${b.late_teacher}${feat("late_ack") ? (b.late_teacher_seen ? " ✓" : " ·") : ""}` : "⏰ Verspätung") : null;
    return el("div", { class: "tr tap-row " + phase, onclick: rowTap(() => openAdminSlot(s.id)) }, head,
      phase === "done" || phase === "nothere" ? null : el("div", { class: "tr-foot" }, cancelBtn, lateBtn, meetLine),
      s.note ? el("div", { class: "tr-foot small slot-note" }, "📝 " + s.note) : null);
  };
  const examRow = (e) => el("div", { class: "tr tap-row exam" + (e.result ? " " + e.result : ""), onclick: rowTap(() => openExamModal(e.profiles ? { ...e.profiles, id: e.student_id } : { id: e.student_id })) },
    el("div", { class: "tr-head" }, el("b", { class: "tr-time" }, fmtTime(e.exam_at)),
      el("span", { class: "tr-name" }, `${EXAM_ICON[e.kind] || "🎓"} ` + fullName(e.profiles || {})), examPill(e.result, e.exam_at, e.duration_min, e.kind === "schalt" ? "Schalt-Test" : "Prüfung")),
    tryLine(e._nr),
    e.meeting_point ? el("a", { class: "tr-meet", href: mapsLink(e.meeting_point), target: "_blank", rel: "noopener" }, "📍 " + e.meeting_point) : null);

  const days = [];
  for (const day of dayList) {
    const items = lessons.filter((x) => sameDay(new Date(x.s.starts_at), day)).map((x) => ({ at: x.s.starts_at, node: row(x) }))
      .concat(freeSlots.filter((s) => sameDay(new Date(s.starts_at), day)).map((s) => ({ at: s.starts_at, node: freeRow(s) })))
      .concat((exams || []).filter((e) => sameDay(new Date(e.exam_at), day)).map((e) => ({ at: e.exam_at, node: examRow(e) })))
      .concat(plannedToday(planned, day), movedToday(planned, day))
      .sort((a, b) => a.at.localeCompare(b.at));
    const dayLessons = lessons.filter((x) => sameDay(new Date(x.s.starts_at), day));
    // Tagessumme: Minuten aller stattfindenden/gefahrenen Fahrstunden (gefahren = tatsächliche, sonst geplante Dauer);
    // FS = Fahrstunden à 45 Min. (90 Min. = 2 FS)
    const minutes = dayLessons.filter((x) => x.b.status === "confirmed")
      .reduce((n, x) => n + (x.b.actual_minutes !== null ? x.b.actual_minutes : x.s.duration_min), 0)
      + (planned.own || []).filter((x) => x.kind === "lesson" && sameDay(new Date(x.starts_at), day)).reduce((n, x) => n + x.duration_min, 0);   // auch Schüler/innen ohne App
    const fs = Math.round((minutes / LESSON_MIN) * 10) / 10;
    // Ausgefallen nach der Bestätigung (Fehlstunde, krank, abgesagt, nicht erschienen) – Termin nicht neu vergeben
    const missedMin = (slots || []).filter((s) => sameDay(new Date(s.starts_at), day)
      && !(s.bookings || []).some((x) => x.status === "confirmed")
      && (s.bookings || []).some((x) => NOT_HELD_ICON[x.status] && x.status !== "cancelled_teacher" && x.late_cancel))   // nur Fehlstunden, rechtzeitige Absagen zählen nicht
      .reduce((n, s) => n + s.duration_min, 0);
    const missedFs = Math.round((missedMin / LESSON_MIN) * 10) / 10;
    // Prüfungen und Schaltkompetenz-Tests (auch von Schüler/innen ohne App) zählen zur Tageszeit dazu
    const dayExams = (exams || []).filter((e) => sameDay(new Date(e.exam_at), day)).map((e) => e.duration_min || 55)
      .concat((planned.own || []).filter((x) => x.kind === "exam" && sameDay(new Date(x.starts_at), day)).map((x) => x.duration_min));
    const examMin = dayExams.reduce((n, m) => n + m, 0);
    const sumText = minutes || missedMin || examMin
      ? [minutes ? `${fs.toLocaleString("de-DE")} FS` : "", dayExams.length ? `${dayExams.length} Prüfung${dayExams.length === 1 ? "" : "en"}` : "",
        missedMin ? `+${missedFs.toLocaleString("de-DE")} Fehlstd.` : ""].filter(Boolean).join(" · ") + ` · ${minutes + missedMin + examMin} Min.` : "";
    const todo = dayLessons.filter((x) => x.b.status === "confirmed" && x.b.actual_minutes === null && new Date(x.s.starts_at).getTime() <= now).length;
    const overview = !feat("day_overview") ? null : dayOverview((slots || []).filter((s) => sameDay(new Date(s.starts_at), day)), day,
      { onClick: (d) => { showDate(d); goTab("calendar"); } });
    days.push(el("div", { class: "day" + (sameDay(day, new Date()) ? " today" : "") },
      el("div", { class: "day-head" }, el("span", {}, (sameDay(day, new Date()) ? "Heute · " : "") + fmtDay(day)),
        el("span", { class: "ctl-sum", title: missedMin || examMin ? `Fahrstunden: ${minutes} Min.${examMin ? ` · Prüfungen: ${examMin} Min.` : ""}${missedMin ? ` · Fehlstunden: ${missedMin} Min.` : ""}` : null }, [sumText, todo ? `⏰ ${todo} offen` : ""].filter(Boolean).join(" · "))),
      overview,
      items.length ? items.map((x) => x.node) : overview ? null : el("div", { class: "empty" }, noSlotsText(day))));
  }
  const todoBox = feat("todo") ? await adminRequests({ compact: true }).catch(() => null) : null;
  const view = el("div", { class: "today-view" },
    feat("push_banner") ? pushBanner() : null,
    // Oben: alles, was zu tun ist (Anfragen, Antworten, Abhaken, Registrierungen)
    todoBox,
    feat("remind") ? el("div", { class: "remind-row" }, remindBtn()) : null,
    el("div", { class: "today-head" },
      el("button", { class: "btn small ghost", onclick: () => go(-1), "aria-label": "Einen Tag zurück" }, "‹"),
      el("div", {}, el("b", {}, `${fmtDay(first)} – ${fmtDay(dayList[dayList.length - 1])}`),
        el("div", { class: "small muted" }, "Wischen ← → wechselt den Tag")),
      el("button", { class: "btn small ghost", onclick: () => go(1), "aria-label": "Einen Tag weiter" }, "›")),
    state.todayDate && !sameDay(first, new Date()) ? el("div", { class: "actions", style: "margin:0 0 10px" }, el("button", { class: "btn small ghost", onclick: () => { state.todayDate = null; render(); } }, "Zurück zu heute")) : null,
    el("div", { class: "ctl-days" }, days));
  // Wischen nach links/rechts = nächster/vorheriger Tag
  let sx = null, sy = null;
  view.addEventListener("touchstart", (e) => { if (e.target.closest("select,input")) return; sx = e.touches[0].clientX; sy = e.touches[0].clientY; }, { passive: true });
  view.addEventListener("touchend", (e) => {
    if (sx === null) return;
    const dx = e.changedTouches[0].clientX - sx, dy = e.changedTouches[0].clientY - sy;
    sx = null;
    if (Math.abs(dx) > 70 && Math.abs(dy) < 50) go(dx < 0 ? 1 : -1);
  }, { passive: true });
  return view;
}

/* ---------------- Admin: Kalender ---------------- */

// „Fahrstunden anlegen“ als Fenster – optional mit vorausgewähltem Tag
function openSlotForm(day, exam, own, mode) {
  const form = newSlotForm({ inModal: true, exam, own, mode });
  openModal(exam ? "🎓 Prüfung eintragen" : mode === "block" ? "📌 Privater Termin" : "➕ Fahrstunde oder Prüfung anlegen", form.node);
  if (day) form.setDate(day);
}

// Countdown bis zur Fahrstunde („in 2 Std. 15 Min.“) – wird alle 30 Sek. aktualisiert
function countdownText(start, durMin) {
  const t = new Date(start).getTime(), now = Date.now();
  if (t <= now) return now < t + durMin * 60000 ? "läuft gerade" : "vorbei";
  const m = Math.floor((t - now) / 60000), d = Math.floor(m / 1440), h = Math.floor((m % 1440) / 60), mm = m % 60;
  if (d > 0) return `in ${d} ${d === 1 ? "Tag" : "Tagen"}${h ? ` ${h} Std.` : ""}`;
  if (h > 0) return `in ${h} Std. ${mm} Min.`;
  return `in ${mm} Min.`;
}
function countdownEl(start, durMin, cls = "") {
  const e = el("span", { class: "countdown " + cls, "data-start": start, "data-dur": durMin });
  e.textContent = countdownText(start, durMin);
  return e;
}
setInterval(() => document.querySelectorAll(".countdown").forEach((e) => (e.textContent = countdownText(e.dataset.start, +e.dataset.dur))), 30000);

const activeBooking = (slot) => (slot.bookings || []).find((b) => ["requested", "confirmed", "offered"].includes(b.status));

async function adminCalendar() {
  const vr = viewRange(), from = vr.from, to = addDays(vr.from, vr.days);
  const { data: slots, error } = await sb.from("slots")
    .select("id,starts_at,duration_min,meeting_point,note,release_at,bookings(id,status,over_limit,actual_minutes,late_cancel,lesson_type,wish_start,student_id,teacher_note,booked_on,lesson_topics,profiles(first_name,last_name,license_class,needs_glasses,is_conversion))")
    .gte("starts_at", from.toISOString()).lt("starts_at", to.toISOString()).order("starts_at");
  if (error) throw error;
  await loadTimeOff();
  const planned = await loadPlanned(from, to);
  const { data: weekExams } = await sb.from("exams").select("id,kind,exam_at,duration_min,result,student_id,profiles(id,first_name,last_name,phone)")
    .gte("exam_at", from.toISOString()).lt("exam_at", to.toISOString()).order("exam_at");
  await markTries(weekExams, planned.own);
  const examExtras = (weekExams || []).map((e) => ({ at: e.exam_at,
    node: el("button", { class: "slot exam", onclick: (ev) => { ev.stopPropagation(); openExamModal(e.profiles || { id: e.student_id }); } },
      slotHead(`${EXAM_ICON[e.kind] || "🎓"} ${fmtRange(e.exam_at, e.duration_min || 55)}`, e.kind === "schalt" ? "Schalt-Test" : "Prüfung"), fullName(e.profiles) + tryText(e._nr),
      e.result ? el("div", {}, e.result === "passed" ? "🎉 Bestanden" : "✗ Nicht bestanden") : null) }));

  const grid = weekGrid(slots, (s) => {
    const b = activeBooking(s);
    // Im Kalender auf den Eintrage-Tag gelegt: hier am echten Fahrtag nur ein kleiner grauer Hinweis
    if (feat("moved") && b && b.booked_on && b.booked_on !== dateInput(s.starts_at))
      return el("button", { class: "slot moved-away", onclick: (e) => { e.stopPropagation(); openAdminSlot(s.id); } },
        `→ ${fullName(b.profiles)} · ${fmtTime(s.starts_at)} – liegt am ${fmtDayStr(b.booked_on)}`);
    const notHeld = (s.bookings || []).filter((x) => NOT_HELD_ICON[x.status]).pop();
    const past = new Date(s.starts_at).getTime() < Date.now();
    const glasses = (p) => (p && p.needs_glasses ? " 👓" : "");
    let cls = past ? "past" : "free", label = past ? "Nicht gebucht" : "", tag = past ? "vergangen" : "frei";
    if (!b && notHeld && (past || notHeld.late_cancel)) label = `${NOT_HELD_ICON[notHeld.status]} ${fullName(notHeld.profiles)} – ${STATUS_TEXT[notHeld.status]}`
      + (notHeld.late_cancel ? " · Fehlstunde" : "") + (past ? "" : " · wieder frei");
    if (!b && notHeld && past) tag = "nicht stattgefunden"; // angesetzt, aber abgesagt/krank – Grund steht im Text
    if (!b && !past && relPending(s)) { cls = "free held"; tag = "geplant"; label = (label ? label + " · " : "") + "🕒 " + relShort(s); }
    const waiting = (s.bookings || []).filter((x) => x.status === "queued").length;
    if (b && b.status === "requested") { cls = "requested"; tag = b.over_limit ? "⚠️ Ausnahme" : "angefragt"; label = (waiting ? "① " : "") + fullName(b.profiles) + glasses(b.profiles) + (b.wish_start ? ` · ⏰ Wunsch ${fmtTime(b.wish_start)}` : "") + (waiting ? ` · +${waiting} weitere` : ""); }
    if (b && b.status === "offered") { cls = "offered"; tag = "angeboten"; label = fullName(b.profiles) + " – wartet auf Zusage"; }
    if (b && b.status === "confirmed") {
      cls = b.actual_minutes !== null ? "done" : "confirmed";
      tag = b.actual_minutes !== null ? "gefahren" : "bestätigt";
      label = (b.actual_minutes !== null ? `✓ ${b.actual_minutes} Min. ${LESSON_ICON[b.lesson_type] || ""} · ` : B197_TYPES.includes(b.lesson_type) ? `${LESSON_ICON[b.lesson_type]} ` : "") + fullName(b.profiles) + glasses(b.profiles);
    }
    // Bestätigte/gefahrene Fahrstunde: Name antippen → Schüler-Infos; Rest des Termins → Termin-Details
    const nameTap = b && b.status === "confirmed" && label
      ? el("span", { class: "name-link", title: "Infos zum Schüler", onclick: (e) => { e.stopPropagation(); openStudentById(b.student_id); } }, label) : label;
    const canMove = feat("move") && b && b.status === "confirmed" && b.actual_minutes === null && !past;
    return el("button", { class: "slot " + cls, onclick: (e) => { e.stopPropagation(); openAdminSlot(s.id); } },
      slotHead(fmtRange(s.starts_at, s.duration_min), tag), nameTap || null,
      b ? topicIcons(b.lesson_topics) : null,
      s.note ? el("div", { class: "slot-note" }, "📝 " + s.note) : null,
      b ? movedChip(b.booked_on, s.starts_at, true) : null,
      b && b.teacher_note && feat("notes") ? noteIcon(b.teacher_note, `📝 ${fullName(b.profiles)} · ${fmtTime(s.starts_at)} Uhr`, () => openAdminSlot(s.id)) : null,
      canMove ? el("span", { class: "slot-move", role: "button", title: "Verschiebung anfragen", onclick: (e) => { e.stopPropagation(); openChangeRequest(s.id); } }, "🔁 Verschieben") : null);
  }, (day) => openSlotForm(day), offExtras(openTimeOff).concat(examExtras, plannedExtras(planned), movedExtras(planned)), true);

  return el("div", {},
    weekBar([el("button", { class: "btn small ghost", onclick: () => {
      const it = (t, fn) => el("button", { class: "btn ghost", style: "width:100%;justify-content:flex-start", onclick: () => { closeModal(); setTimeout(fn, 30); } }, t);
      openModal("Weitere Aktionen",
        el("div", { class: "actions", style: "flex-direction:column" },
          it("🏖️ Tage sperren", openTimeOff),
          it("🤒 Krank / 🏖️ Urlaub", () => openSick()),
          it("🗑 Mehrere Termine löschen", () => openDeleteMany(slots)),
          slots.length && !isPhone() ? it("⧉ Woche kopieren", () => openCopyWeek(slots)) : null));
    } }, "⋯ Mehr"), feat("remind") ? remindBtn() : null]),
    await releaseCard(),
    grid,
  );
}

// Bereits Gefahrenes nachtragen: Fahrstunde (alle Arten, bei B197 auch Schaltstunde/-test) oder Prüfung mit Ergebnis.
// Legt einen vergangenen Termin an und hakt ihn sofort ab – ohne Mitteilung an den Schüler.
// sickFirst = gleich „🤒 War krank“ vorwählen: geplante Fahrstunde, die wegen Krankheit ausgefallen ist
async function openBackfill(preStudent, sickFirst = false) {
  const pn = payNoteFields();
  const bookedOn = el("input", { type: "date" });
  const bookedBox = el("details", { class: "fold" }, el("summary", {}, "📅 Auf einen anderen Tag legen? (im System eingetragen, optional)"),
    el("p", { class: "muted small", style: "margin:4px 0" }, "Datum, unter dem du die Fahrstunde im Fahrschulsystem aufschreibst. Leer = am Fahrtag."), bookedOn);
  const bookedVal = (start) => (bookedOn.value && bookedOn.value !== dateInput(start) ? bookedOn.value : null);
  const { data: students, error } = await myProfiles()
    .select("id,first_name,last_name,license_class,needs_glasses,is_conversion,status,valid_until")
    .eq("role", "student").in("status", ["active", "blocked"]).order("last_name");
  if (error) return fail(error);
  students.splice(0, students.length, ...(await onlyActive(students)));
  // Schüler/innen ohne App (aus den eigenen Einträgen) mit anbieten – und einen neuen Namen erlauben
  const { data: ownRows } = await sb.from("own_entries").select("student_name").eq("teacher_id", state.profile.id).is("archived_at", null);
  const ownNames = [...new Map((ownRows || []).map((x) => [(x.student_name || "").trim().toLowerCase(), (x.student_name || "").trim()])).values()]
    .filter(Boolean).sort((a, b) => a.localeCompare(b, "de"));
  const who = el("select", {}, el("option", { value: "" }, "Schüler/in wählen …"),
    students.length ? el("optgroup", { label: "Mit App" }, students.map((st) => el("option", { value: st.id }, fullName(st) + (st.license_class ? ` (${st.license_class})` : "")))) : null,
    el("optgroup", { label: "Ohne App" }, ownNames.map((n) => el("option", { value: "own:" + n }, n)),
      el("option", { value: "own:" }, "➕ Neue/r Schüler/in ohne App …")));
  const newName = el("input", { maxlength: 80, placeholder: "Name des/der Schüler/in", hidden: true });
  who.addEventListener("change", () => { newName.hidden = who.value !== "own:"; if (!newName.hidden) newName.focus(); });
  if (preStudent) who.value = preStudent.id;
  const now = new Date();
  const date = el("input", { type: "date", value: dateInput(now), max: dateInput(now) });
  const time = el("input", { type: "time", value: timeInput(new Date(now.getTime() - (state.settings.default_duration || 90) * 60000 - (now.getMinutes() % 15) * 60000)), step: 300 });
  const dur = durationControl(state.settings.default_duration || 90);
  let type = "normal";
  const typeRow = el("div", { class: "tabs type-tabs" });
  const result = el("div", { class: "check-row", hidden: true },
    ...[["", "Ergebnis offen"], ["passed", "🎉 Bestanden"], ["failed", "✗ Nicht bestanden"]].map(([v, t], i) => {
      const r = el("input", { type: "radio", name: "bf-result", value: v }); if (i === 1) r.checked = true;
      return el("label", { class: "check" }, r, t);
    }));
  const DEF = { schaltpruefung: 15, exam: 55 };
  let sick = sickFirst;
  const silent = sickSilentBox();
  const sickRow = el("div", { class: "tabs type-tabs" });
  const durLabel = el("label", {});
  const past = el("div", {});
  let pastRun = 0;
  const paintPast = async () => {
    const run = ++pastRun, w = who.value, name = w === "own:" ? newName.value : w.slice(4);
    const isExam = !sick && (type === "exam" || (type === "schaltpruefung" && !w.startsWith("own:")));
    const list = !isExam || !w ? [] : w.startsWith("own:") ? (await loadOwnExams()).filter((x) => nameKey(x.student_name) === nameKey(name)).map(ownAsExam)
      : (await sb.from("exams").select("id,kind,exam_at,result").eq("student_id", w)).data || [];
    if (run !== pastRun) return;
    const at = fromInputs(date.value, time.value);
    past.replaceChildren(...(isNaN(at) ? [] : examHistoryNotice(list, type === "schaltpruefung" ? "schalt" : "praxis", at)));
  };
  const paintTypes = () => {
    const list = Object.keys(LESSON_TYPES).filter((t) => !sick || t !== "schaltpruefung").concat(sick ? [] : "exam");
    if (!list.includes(type)) { type = "normal"; dur.set(state.settings.default_duration || 90); }
    result.hidden = type !== "exam" && type !== "schaltpruefung";
    sickRow.replaceChildren(...[[false, "🚗 Gefahren / Prüfung"], [true, "🤒 War krank"]].map(([v, t]) => el("button", { type: "button", class: "tab" + (v === sick ? " active" : ""),
      onclick: () => { sick = v; paintTypes(); } }, t)));
    // Krankmeldung gibt es nur bei Schüler/innen mit App
    who.querySelector('optgroup[label="Ohne App"]').disabled = sick;
    if (sick && who.value.startsWith("own:")) { who.value = ""; newName.hidden = true; }
    silent.node.hidden = !sick;
    bookedBox.hidden = sick;
    durLabel.textContent = sick ? "Dauer (geplante Minuten)" : "Dauer (gefahrene Minuten)";
    btn.textContent = sick ? "🤒 Krank eintragen" : "✓ Nachtragen";
    paintPast();
    typeRow.replaceChildren(...list.map((t) => el("button", {
      type: "button", class: "tab" + (t === type ? " active" : ""),
      onclick: () => { type = t; dur.set(DEF[t] || state.settings.default_duration || 90); result.hidden = t !== "exam" && t !== "schaltpruefung"; paintTypes(); },
    }, t === "exam" ? "🎓 Prüfung" : typeLabel(t))));
  };
  const btn = el("button", { class: "btn ok" });
  who.addEventListener("change", paintTypes);
  [date, time, newName].forEach((i) => i.addEventListener("change", paintPast));
  paintTypes();
  const log = el("div", { class: "retro-log" });
  btn.onclick = () => busy(btn, async () => {
    let okMsg = "";
    const isOwn = who.value.startsWith("own:");
    const ownName = isOwn ? (who.value.slice(4) || newName.value.trim()) : "";
    const st = students.find((x) => x.id === who.value);
    if (!st && !ownName) throw new Error(isOwn ? "Bitte den Namen des/der Schüler/in eintragen" : "Bitte eine/n Schüler/in wählen");
    let start = fromInputs(date.value, time.value);
    if (isNaN(start)) throw new Error("Bitte Datum und Uhrzeit angeben");
    if (start.getTime() > Date.now()) throw new Error("Das liegt in der Zukunft – künftige Termine bitte über „➕ Anlegen“ eintragen.");
    if (sick) {
      if (!st) throw new Error("Krank eintragen geht nur bei Schüler/innen mit App");
      // Steht die Fahrstunde schon im Kalender? Dann dort ändern, sonst gäbe es sie doppelt
      const from = start.getTime(), to = from + dur.value * 60000;
      const { data: near, error: eN } = await sb.from("bookings").select("status,slots!inner(starts_at,duration_min)").eq("student_id", st.id)
        .gte("slots.starts_at", new Date(from - 12 * 3600000).toISOString()).lt("slots.starts_at", new Date(to).toISOString());
      if (eN) throw eN;
      const dup = (near || []).find((b) => b.slots && (["confirmed", "offered", "requested"].includes(b.status) || (NOT_HELD_ICON[b.status] && b.status !== "cancelled_teacher"))
        && addMin(b.slots.starts_at, b.slots.duration_min).getTime() > from);
      if (dup) throw new Error(`${fullName(st)} hat um ${fmtTime(dup.slots.starts_at)} Uhr schon eine Fahrstunde im Kalender (${STATUS_TEXT[dup.status]}). Bitte dort antippen und ändern.`);
      const { data: slot, error } = await sb.from("slots").insert({ starts_at: start.toISOString(), duration_min: dur.value }).select("id").single();
      if (error) throw error;
      const attest = silent.attest();
      const { error: e2 } = await sb.from("bookings").insert({ slot_id: slot.id, student_id: st.id, status: "sick", cancel_reason: "Krank", late_cancel: !attest,
        sick_hidden: true, sick_paid: attest && sickPayOn(), lesson_type: type, decided_at: new Date().toISOString(), no_pay: pn.noPay(), teacher_note: pn.note() });
      if (e2) { await sb.from("slots").delete().eq("id", slot.id); throw e2; }
      const msg = `🤒 Krank · ${fullName(st)} · ${fmtDay(start.toISOString())} ${fmtRange(start.toISOString(), dur.value)} Uhr${attest ? "" : " · Fehlstunde"}`;
      toast("Nachgetragen: " + msg);
      pn.reset();
      log.prepend(el("div", { class: "list-item small" }, "✓ " + msg));
      state.renderOnClose = true;
      return;
    }
    if (type !== "exam" && type !== "schaltpruefung") { const at = await avoidOverlapOne(start, dur, null, date, time); if (!at) return; start = at; }
    if (isOwn) {
      // Schüler/in ohne App: eigener Eintrag, gleich als gefahren abgehakt
      const isExam = type === "exam";
      const { error } = await sb.from("own_entries").insert({ teacher_id: state.profile.id, kind: isExam ? "exam" : "lesson", lesson_type: isExam ? null : type,
        student_name: ownName, starts_at: start.toISOString(), duration_min: dur.value, done: true, no_pay: pn.noPay(), note: pn.note(), ...(bookedVal(start) ? { booked_on: bookedVal(start) } : {}),
        ...(isExam ? { exam_result: result.querySelector("input:checked").value || null } : {}) });
      if (error) throw error;
      okMsg = `${isExam ? "Prüfung" : LESSON_TYPES[type]} · ${ownName} (ohne App) · ${fmtDay(start.toISOString())} ${fmtTime(start.toISOString())} Uhr · ${dur.value} Min.`;
      if (who.value === "own:") {   // neuer Name: in die Liste aufnehmen und gleich auswählen
        const opt = el("option", { value: "own:" + ownName }, ownName);
        who.querySelector('optgroup[label="Ohne App"]').prepend(opt);
        who.value = "own:" + ownName; newName.hidden = true; newName.value = "";
      }
    } else if (type === "exam" || type === "schaltpruefung") {
      // Prüfung bzw. Schaltkompetenz-Test → als Prüfung mit Ergebnis (bestanden / nicht bestanden / offen)
      const kind = type === "exam" ? "praxis" : "schalt";
      const res = result.querySelector("input:checked").value || null;
      const { error } = await sb.from("exams").insert({ student_id: st.id, kind, exam_at: start.toISOString(), duration_min: dur.value, result: res });
      if (error) throw error;
      okMsg = `${EXAM_KIND[kind]} · ${fullName(st)} · ${fmtDay(start.toISOString())} ${fmtTime(start.toISOString())} Uhr`;
    } else {
      const { data: slot, error } = await sb.from("slots").insert({ starts_at: start.toISOString(), duration_min: dur.value }).select("id").single();
      if (error) throw error;
      const { error: e2 } = await sb.from("bookings").insert({ slot_id: slot.id, student_id: st.id, status: "confirmed",
        actual_minutes: dur.value, lesson_type: type, decided_at: new Date().toISOString(), no_pay: pn.noPay(), teacher_note: pn.note(), ...(bookedVal(start) ? { booked_on: bookedVal(start) } : {}) });
      if (e2) { await sb.from("slots").delete().eq("id", slot.id); throw e2; }
      okMsg = `${LESSON_TYPES[type]} · ${fullName(st)} · ${fmtDay(start.toISOString())} ${fmtTime(start.toISOString())} Uhr · ${dur.value} Min.`;
    }
    // Fenster bleibt offen: gleich die nächste Fahrstunde eintragen (Schüler, Art und Dauer bleiben stehen)
    toast("Nachgetragen: " + okMsg + (pn.noPay() ? " · unbezahlt" : "") + (bookedVal(start) ? ` · im System am ${fmtDayStr(bookedVal(start))}` : ""));
    pn.reset(); bookedOn.value = ""; bookedBox.open = false;
    paintPast();
    log.prepend(el("div", { class: "list-item small" }, "✓ " + okMsg));
    state.renderOnClose = true;   // Kalender/Kontrolle werden beim Schließen aktualisiert
    const next = new Date(start.getTime() + dur.value * 60000);   // Vorschlag: direkt im Anschluss
    if (next.getTime() < Date.now()) time.value = timeInput(next);   // Datum bleibt, nur die Uhrzeit rückt vor
  });
  openModal("✍️ Nachtragen",
    el("p", { class: "muted small" }, "Für Fahrstunden, die schon vorbei sind (z. B. vergessen einzutragen): gefahren – oder geplant, aber der/die Schüler/in war krank. Es geht keine Mitteilung raus."),
    el("label", {}, "Was war los?"), sickRow, silent.node,
    el("label", {}, "Schüler/in"), who, newName,
    el("label", {}, "Was?"), typeRow, result, past,
    el("div", { class: "row" }, el("div", {}, el("label", {}, "Datum"), date), el("div", {}, el("label", {}, "Beginn"), time)),
    durLabel, dur.node,
    pn.node, feat("moved") ? bookedBox : null,
    el("div", { class: "actions" }, btn, el("button", { class: "btn ghost", onclick: closeModal }, "Fertig")),
    log);
}

// Mehrere Termine der angezeigten Tage auf einmal löschen: freie, gebuchte und schon gefahrene
function openDeleteMany(slots) {
  const now = Date.now();
  const info = (x) => {
    const b = activeBooking(x), past = new Date(x.starts_at).getTime() < now;
    const gone = (x.bookings || []).filter((y) => NOT_HELD_ICON[y.status]).pop();
    if (!b) return { group: past ? "past" : "free", text: gone ? `${NOT_HELD_ICON[gone.status]} ${fullName(gone.profiles)} – ${STATUS_TEXT[gone.status]}` : past ? "nicht gebucht" : "frei", b: null };
    if (b.status === "confirmed" && b.actual_minutes !== null) return { group: "past", text: `✓ ${fullName(b.profiles)} – gefahren (${b.actual_minutes} Min.)`, b };
    return { group: past ? "past" : "booked", text: `${fullName(b.profiles)} – ${STATUS_TEXT[b.status]}`, b };
  };
  const list = (slots || []).slice().sort((a, b) => a.starts_at.localeCompare(b.starts_at)).map((x) => ({ x, ...info(x) }));
  if (!list.length) return openModal("🗑 Mehrere löschen", el("p", { class: "muted" }, "In diesem Zeitraum gibt es keine Termine."),
    el("div", { class: "actions" }, el("button", { class: "btn", onclick: closeModal }, "OK")));
  list.forEach((it) => { it.box = el("input", { type: "checkbox" }); it.box.checked = it.group === "free"; });
  const btn = el("button", { class: "btn danger" });
  const picked = () => list.filter((it) => it.box.checked);
  const label = () => { const n = picked().length; btn.textContent = `🗑 ${n} Termin${n === 1 ? "" : "e"} löschen`; };
  list.forEach((it) => it.box.addEventListener("change", label)); label();
  const sel = (fn) => () => { list.forEach((it) => (it.box.checked = fn(it))); label(); };
  const GROUPS = [["free", "Frei (noch nicht gebucht)"], ["booked", "⚠️ Gebucht / angefragt – Termin wird wieder frei, Schüler bekommt eine Absage"], ["past", "Vergangen / gefahren – verschwindet auch aus Kontrolle und Statistik"]];
  btn.onclick = () => busy(btn, async () => {
    const chosen = picked();
    if (!chosen.length) throw new Error("Nichts ausgewählt");
    const booked = chosen.filter((it) => it.group === "booked"), past = chosen.filter((it) => it.group === "past" && it.b);
    if (!confirm(`${chosen.length} Termin${chosen.length === 1 ? "" : "e"} endgültig löschen?`
      + (booked.length ? `\n\n⚠️ ${booked.length} davon sind gebucht/angefragt – die Schüler/innen bekommen eine Absage.` : "")
      + (past.length ? `\n\n${past.length} davon sind schon gefahren/vergangen – sie verschwinden aus Kontrolle und Statistik.` : ""))) return;
    const notify = booked.filter((it) => ["confirmed", "offered"].includes(it.b.status)).map((it) => it.b.id);
    if (notify.length) { try { await sb.functions.invoke("notify", { body: { kind: "booking", ids: notify, event: "cancelled_teacher" } }); } catch { /* kein Muss */ } }
    const freeIds = booked.map((it) => it.b.id), slotIds = chosen.filter((it) => it.group !== "booked").map((it) => it.x.id);
    if (freeIds.length) { const { error: e1 } = await sb.from("bookings").delete().in("id", freeIds); if (e1) throw e1; }   // gebucht → Termin wird wieder frei
    if (slotIds.length) { const { error: e2 } = await sb.from("slots").delete().in("id", slotIds); if (e2) throw e2; }
    toast(`🗑 ${chosen.length} Termin${chosen.length === 1 ? "" : "e"} gelöscht.`);
    closeModal();
    render();
  });
  openModal("🗑 Mehrere Termine löschen",
    el("p", { class: "muted small" }, "Termine der angezeigten Tage ankreuzen und auf einmal löschen."),
    el("div", { class: "done-row" },
      el("button", { class: "btn small ghost", onclick: sel((it) => it.group === "free") }, "Alle freien"),
      el("button", { class: "btn small ghost", onclick: sel(() => true) }, "Alle"),
      el("button", { class: "btn small ghost", onclick: sel(() => false) }, "Keine")),
    el("div", { class: "pick-list del-list" }, GROUPS.map(([g, title]) => {
      const items = list.filter((it) => it.group === g);
      return items.length ? [el("div", { class: "del-group" }, title),
        items.map((it) => el("label", { class: "check" }, it.box, el("span", {}, el("b", {}, `${fmtDay(it.x.starts_at)} · ${fmtRange(it.x.starts_at, it.x.duration_min)}`), el("br"), el("small", { class: "muted" }, it.text))))] : null;
    })),
    el("div", { class: "actions" }, btn, el("button", { class: "btn ghost", onclick: closeModal }, "Abbrechen")));
}

const WEEKDAYS = ["Mo", "Di", "Mi", "Do", "Fr", "Sa", "So"];
const weekdayIndex = (d) => (new Date(d).getDay() + 6) % 7; // Montag = 0

// Neue Termine an Datenbank senden – Termine, die es zur selben Zeit schon gibt, werden übersprungen
// 🕒 Freigabe planen: slots.release_at leer = freigegeben · Zeitpunkt = Freigabe dann automatisch · 9999 = nur gespeichert (ohne Zeitpunkt)
const HOLD_AT = "9999-12-31T00:00:00Z";
const relHeld = (s) => !!(s && s.release_at && new Date(s.release_at).getUTCFullYear() >= 9999);
const relPending = (s) => !!(s && s.release_at && new Date(s.release_at).getTime() > Date.now());
const relShort = (s) => (relHeld(s) ? "Geplant · noch nicht freigegeben" : `Geplant · Freigabe ${fmtDay(s.release_at)} ${fmtTime(s.release_at)}`);
// Fragt: ⚡ direkt · 🕒 zu einem Zeitpunkt · 💾 nur speichern → "now" | Date | "hold" | null (abgebrochen)
function pickRelease({ title = "Wie freigeben?", intro = "", allowNow = true, allowHold = true, nowText = "⚡ Direkt freigeben" } = {}) {
  return new Promise((resolve) => {
    let result = null;
    const dlg = el("dialog", { class: "release-dlg" });
    const finish = (v) => { result = v; dlg.close(); };
    dlg.addEventListener("close", () => { dlg.remove(); resolve(result); });
    // Vorschlag: zuletzt benutzte Uhrzeit, sonst fester Freigabe-Termin aus den Buchungsregeln, sonst morgen 19:00
    const fixed = nextRelease();
    let def = fixed || new Date(Date.now() + 86400000);
    if (!fixed) { const [h, m] = String(lastPick("release_time", "19:00")).split(":").map(Number); def.setHours(h || 19, m || 0, 0, 0); }
    const d = el("input", { type: "date", value: dateInput(def), min: dateInput(new Date()) });
    const t = el("input", { type: "time", step: 300, value: timeInput(def), style: "max-width:130px" });
    const err = el("p", { class: "small danger-text", hidden: true });
    const atBtn = el("button", { type: "button", class: "btn" }, "🕒 Zu diesem Zeitpunkt freigeben");
    atBtn.onclick = () => {
      const x = fromInputs(d.value, t.value);
      if (isNaN(x) || x.getTime() <= Date.now() + 30000) { err.textContent = "Bitte einen Zeitpunkt in der Zukunft wählen."; err.hidden = false; return; }
      savePick("release_time", t.value); finish(x);
    };
    const chip = (txt, at) => el("button", { type: "button", class: "chip", onclick: () => { d.value = dateInput(at); t.value = timeInput(at); } }, txt);
    const big = (cls, head, sub, fn) => el("button", { type: "button", class: "btn rel-big " + cls, onclick: fn }, el("b", {}, head), el("span", { class: "small" }, sub));
    dlg.append(el("div", { class: "rel-body" },
      el("h3", {}, title), intro ? el("p", { class: "muted small", style: "margin-top:0" }, intro) : null,
      allowNow ? big("ok", nowText, "Deine Schüler/innen sehen die Termine sofort", () => finish("now")) : null,
      el("div", { class: "rel-box" },
        el("b", {}, "🕒 Zu einem Zeitpunkt freigeben"),
        el("div", { class: "small muted" }, "Bis dahin siehst nur du die Termine und kannst sie noch ändern. Zum Zeitpunkt wird freigegeben, was dann im Kalender steht – mit Mitteilung an deine Schüler/innen."),
        el("div", { class: "row", style: "margin-top:6px" }, el("div", {}, el("label", {}, "Tag"), d), el("div", {}, el("label", {}, "Uhrzeit"), t)),
        fixed ? el("div", { class: "chips", style: "margin-top:6px" }, chip(`Wie immer: ${WEEKDAY_FULL[state.settings.release_weekday - 1]} ${String(state.settings.release_time).slice(0, 5)}`, fixed)) : null,
        err, el("div", { class: "actions", style: "margin:8px 0 0" }, atBtn)),
      allowHold ? big("ghost", "💾 Nur speichern – noch nicht freigeben", "Nur du siehst sie (🕒). Freigeben später im Kalender: alle auf einmal, einzeln oder zu einem Zeitpunkt", () => finish("hold")) : null,
      el("div", { class: "actions" }, el("button", { type: "button", class: "btn ghost", onclick: () => finish(null) }, "Abbrechen"))));
    document.body.append(dlg);
    dlg.showModal();
  });
}
// Termine freigeben (jetzt / Zeitpunkt / nur gespeichert) – „jetzt“ meldet sie gleich wie gewohnt an die Schüler/innen
async function setRelease(ids, rel) {
  if (!ids.length || !rel) return false;
  const patch = rel === "now" ? { release_at: null, release_notified: true } : { release_at: rel === "hold" ? HOLD_AT : rel.toISOString(), release_notified: false };
  const { error } = await sb.from("slots").update(patch).in("id", ids);
  if (error) throw new Error(/release_/.test(error.message || "") ? "Dafür muss erst das neue SQL in Supabase laufen." : error.message);
  if (rel === "now" && (state.settings.notify_new_slots || feat("waitlist")))
    sb.functions.invoke("notify", { body: { kind: "slots_new", ids: ids.slice(0, 300) } }).catch(() => {});
  toast(rel === "now" ? `✓ ${ids.length} Termin${ids.length === 1 ? "" : "e"} freigegeben.` + (state.settings.notify_new_slots ? " Schüler/innen werden benachrichtigt." : "")
    : rel === "hold" ? `💾 ${ids.length} Termin${ids.length === 1 ? "" : "e"} – noch nicht freigegeben.` : `🕒 Freigabe am ${fmtDay(rel.toISOString())} um ${fmtTime(rel.toISOString())} Uhr.`);
  return true;
}
// Kasten im Kalender: alle noch nicht freigegebenen Termine – nach Freigabe-Zeitpunkt gruppiert, mit Tagen
async function releaseCard() {
  if (!feat("release_plan")) return null;
  const { data, error } = await sb.from("slots").select("id,starts_at,release_at,bookings(status)")
    .gt("release_at", new Date().toISOString()).gte("starts_at", new Date().toISOString()).order("starts_at");
  if (error) return null;   // SQL noch nicht gelaufen → Kasten einfach weglassen
  const list = (data || []).filter((s) => !(s.bookings || []).some((b) => ["requested", "confirmed", "offered"].includes(b.status)));
  if (!list.length) return null;
  const groups = new Map();
  for (const s of list) { const k = relHeld(s) ? "hold" : s.release_at; if (!groups.has(k)) groups.set(k, []); groups.get(k).push(s); }
  const keys = [...groups.keys()].sort((a, b) => (a === "hold") - (b === "hold") || String(a).localeCompare(String(b)));
  const ids = list.map((s) => s.id);
  const all = el("button", { class: "btn small ok" }, "⚡ Alle jetzt freigeben");
  all.onclick = () => busy(all, async () => { if (await setRelease(ids, "now")) render(); });
  const plan = el("button", { class: "btn small" }, "🕒 Zeitpunkt einstellen");
  plan.onclick = () => busy(plan, async () => {
    const r = await pickRelease({ title: `🕒 ${ids.length} Termin${ids.length === 1 ? "" : "e"} freigeben`, allowNow: true, allowHold: false });
    if (await setRelease(ids, r)) render();
  });
  return el("div", { class: "card release-card" },
    el("div", { class: "rc-head" }, el("b", {}, `🕒 Geplant – noch nicht freigegeben: ${ids.length} Termin${ids.length === 1 ? "" : "e"}`),
      el("span", { class: "small muted" }, "Nur du siehst sie – antippen zum Ändern oder einzeln Freigeben")),
    keys.map((k) => {
      const g = groups.get(k);
      const days = [...new Map(g.map((s) => [dateInput(s.starts_at), s])).values()];
      return el("div", { class: "rc-group" },
        el("div", { class: "small" }, k === "hold" ? "💾 Ohne Zeitpunkt (nur gespeichert)" : `🕒 Freigabe ${fmtDay(k)}, ${fmtTime(k)} Uhr`),
        el("div", { class: "chips" }, days.map((s) => el("button", { type: "button", class: "chip", onclick: () => { showDate(new Date(s.starts_at)); render(); } },
          `${fmtDay(s.starts_at)} (${g.filter((x) => dateInput(x.starts_at) === dateInput(s.starts_at)).length})`))));
    }),
    el("div", { class: "actions", style: "margin:6px 0 0" }, all, plan));
}

async function insertSlots(list) {
  if (!list.length) throw new Error("Keine Termine ausgewählt");
  const times = list.map((x) => new Date(x.starts_at).getTime());
  const { data: existing, error: e1 } = await sb.from("slots").select("starts_at")
    .gte("starts_at", new Date(Math.min(...times)).toISOString())
    .lte("starts_at", new Date(Math.max(...times)).toISOString());
  if (e1) throw e1;
  const taken = new Set((existing || []).map((x) => new Date(x.starts_at).getTime()));
  const fresh = list.filter((x) => !taken.has(new Date(x.starts_at).getTime()));
  let rows = [];
  if (fresh.length) {
    const { data, error } = await sb.from("slots").insert(fresh).select("id,starts_at,duration_min");
    if (error) throw error;
    rows = data || [];
  }
  return { added: fresh.length, skipped: list.length - fresh.length, rows };
}
const insertedMsg = ({ added, skipped }) =>
  `${added} Termin${added === 1 ? "" : "e"} freigegeben` + (skipped ? ` (${skipped} gab es schon)` : "") + ".";

function newSlotForm(opts = {}) {
  const date = el("input", { type: "date", value: dateInput(new Date()) });
  const dur = durationControl(state.settings.default_duration);
  // Wiederholen: aus = genau ein Tag; an = gewählte Wochentage bis zum Enddatum
  const repeat = el("input", { type: "checkbox" });
  const until = el("input", { type: "date", value: dateInput(addDays(new Date(), 27)) });
  const repeatBox = el("div", { class: "repeat-box", hidden: true });
  const preview = el("p", { class: "small", style: "margin-top:12px" });
  const btn = el("button", { class: "btn" }, "Termine freigeben");

  // Freigeben (für alle) oder direkt einem Schüler zuordnen
  let mode = "free", student = null, students = null;
  const reply = replyChips(el("textarea", { maxlength: 1000, placeholder: "Hinweis an den/die Schüler/in (optional), z. B. „Prüfungsvorbereitung – Treffpunkt Fahrschule“" }));
  const meetSlot = meetingPicker(null);
  // Hinweis zum Termin – sehen auch Schüler/innen (beim Anfragen und in „Meine Fahrstunden“)
  const slotNote = el("input", { maxlength: 200, placeholder: "z. B. Fahrstunde endet in Geisweid (danach Theorie)" });
  const slotNoteBox = el("div", {}, el("label", {}, "📝 Hinweis zum Termin (optional – sehen auch Schüler/innen)"), slotNote);
  const search = el("input", { type: "search", placeholder: "Schüler suchen …" });
  const studentList = el("div", { class: "pick-list" });
  const how = assignHow();
  how.onChange(() => refresh());
  // Art: normale Fahrstunde, Schaltstunde oder Schaltkompetenz-Test (15 Min.)
  const planType = schaltPicker(lastPick("plantype", "normal"), (t) => { savePick("plantype", t); if (t === "schaltpruefung") dur.set(15); });
  const pnAssign = payNoteFields();
  const assignExtras = el("div", {}, how.node, el("label", {}, "Art"), planType.node,
    el("details", { class: "fold more-fields" },
      el("summary", {}, "➕ Weitere Angaben: Hinweis an Schüler/in, bezahlt/unbezahlt (optional)"),
      el("label", {}, "Hinweis an den/die Schüler/in"), reply, pnAssign.node));
  const assignBox = el("div", { hidden: true },
    el("label", {}, "Welchem Schüler?"), search, studentList, assignExtras);
  // Prüfung zuordnen: Art, Uhrzeit, Dauer (Standard 55 Min.), Ort/Hinweis
  const examKind = { value: "praxis" };
  const examTime = el("input", { type: "time", value: "08:00", step: 300 });
  const examDur = durationControl(55);
  const examNote = examMeetingField(EXAM_MEETING);
  const examHint = el("input", { maxlength: 300, placeholder: "z. B. Ausweis und Brille mitbringen" });
  const examDurLabel = el("label", {});
  // Praktische Prüfung (55 Min., TÜV) oder Schaltkompetenz-Test (15 Min., B197)
  const examKindBtns = ["praxis", "schalt"].map((k) => el("button", { type: "button", class: "tab", onclick: () => setExamKind(k) }, `${EXAM_ICON[k]} ${EXAM_KIND[k]}`));
  function setExamKind(k) {
    examKind.value = k;
    examKindBtns.forEach((b, i) => b.classList.toggle("active", ["praxis", "schalt"][i] === k));
    examDur.set(EXAM_DUR[k]);
    // Schaltkompetenz-Test findet meist ab der Fahrschule statt, die Prüfung beim TÜV
    const mp = examNote.value();
    if (k === "schalt" && (!mp || mp === EXAM_MEETING)) examNote.set(state.settings.meeting_point || "");
    if (k === "praxis" && (!mp || mp === (state.settings.meeting_point || ""))) examNote.set(EXAM_MEETING);
    examDurLabel.textContent = `Dauer (Standard: ${EXAM_DUR[k]} Min.)`;
    refresh && refresh();
  }
  // Frühere Prüfungen des/der gewählten Schüler/in: Wiederholungsprüfung automatisch erkennen
  const examPast = el("div", {}), ownPast = el("div", {});
  const pastCache = new Map();
  const pastOf = (key, load) => { if (!pastCache.has(key)) pastCache.set(key, load().catch(() => [])); return pastCache.get(key); };
  let pastRun = 0;
  async function paintPast() {
    const run = ++pastRun;
    let into = null, list = [], kind = "praxis", time = null;
    if (mode === "exam" && student) {
      const id = student.id; into = examPast; kind = examKind.value; time = examTime.value;
      list = await pastOf(id, async () => (await sb.from("exams").select("id,kind,exam_at,result").eq("student_id", id)).data || []);
    } else if (mode === "own" && ownType === "exam" && nameKey(ownName.value)) {
      into = ownPast; time = ownTime.value;
      list = (await pastOf("own", loadOwnExams)).filter((x) => nameKey(x.student_name) === nameKey(ownName.value)).map(ownAsExam);
    }
    if (run !== pastRun) return;   // inzwischen wurde etwas anderes gewählt
    examPast.replaceChildren(); ownPast.replaceChildren();
    const at = fromInputs(date.value, time || "12:00");
    if (into && !isNaN(at)) into.replaceChildren(...examHistoryNotice(list, kind, at));
  }
  const examBox = el("div", { hidden: true }, examPast,
    el("label", {}, "Welche Prüfung?"), el("div", { class: "tabs type-tabs" }, examKindBtns),
    el("label", {}, "Beginn"), examTime,
    examDurLabel, examDur.node,
    examNote.node,
    el("label", {}, "Hinweis (optional, sieht auch der/die Schüler/in)"), examHint);
  // Oben: Fahrstunde (Standard) oder Prüfung. Bei Fahrstunde darunter: freigeben oder einem Schüler zuordnen.
  const KINDS = [["lesson", "🚗 Fahrstunde"], ["exam", "🎓 Prüfung"], ["theory", "📚 Theorie"], ["own", "👤 Ohne App"], ["block", "📌 Privat"], ["vacation", "🏖️ Urlaub"]];
  const kindBtns = KINDS.map(([k, text]) => el("button", { type: "button", class: "tab kind-tab" + (k === "exam" ? " exam-mode" : ""),
    onclick: () => setMode(k === "lesson" ? lessonMode : k, true) }, text));
  const SUBS = [["free", "🟢 Freigeben (für alle)"], ["assign", "👤 Schüler/in zuordnen"]];
  let lessonMode = "free";
  const subBtns = SUBS.map(([m, text]) => el("button", { type: "button", class: "tab", onclick: () => setMode(m, true) }, text));
  const subRow = el("div", { class: "tabs", style: "flex-wrap:wrap" }, subBtns);
  async function setMode(m, remember = false) {
    mode = m;
    if (remember && ["free", "assign", "own"].includes(m)) savePick("mode", m);
    if (m === "free" || m === "assign") lessonMode = m;
    const kindOf = m === "free" || m === "assign" ? "lesson" : m;
    const isLesson = kindOf === "lesson";
    kindBtns.forEach((b, i) => b.classList.toggle("active", KINDS[i][0] === kindOf));
    subBtns.forEach((b, i) => b.classList.toggle("active", SUBS[i][0] === lessonMode));
    subRow.hidden = !isLesson;
    assignBox.hidden = m !== "assign" && m !== "exam";   // Schülerauswahl auch bei Prüfungen (mit und ohne App)
    assignExtras.hidden = m === "exam";
    examBox.hidden = m !== "exam";
    theoryBox.hidden = m !== "theory";
    ownBox.hidden = m !== "own";
    vacBox.hidden = m !== "vacation";
    blkBox.hidden = m !== "block";
    dayPick.hidden = m === "exam";
    slotBox.hidden = !isLesson;
    if ((m === "assign" || m === "exam") && !students) {
      studentList.replaceChildren(el("p", { class: "muted small" }, "Lädt …"));
      const { data, error } = await myProfiles().select("id,first_name,last_name,phone,license_class,needs_glasses,is_conversion,status,valid_until")
        .eq("role", "student").eq("status", "active").order("last_name");
      if (error) return fail(error);
      students = await onlyActive(data);
    }
    refresh();
  }
  function renderStudents() {
    if (!students) return;
    const q = search.value.trim().toLowerCase();
    const list = students.filter((st) => !q || fullName(st).toLowerCase().includes(q));
    // Schüler ohne App gleich mit anbieten – Antippen wechselt zu „👤 Ohne App“ (Name und Art schon eingetragen)
    const own = ownNameList.filter((n) => !q || n.toLowerCase().includes(q));
    const ownBtns = own.map((n) => el("button", { type: "button", class: "pick", onclick: () => {
      const toExam = mode === "exam";
      setMode("own").then(() => {
        ownName.value = n; ownType = toExam ? "exam" : "normal";
        ownDur.set(toExam ? 55 : state.settings.default_duration || 90);
        paintOwnTypes(); refresh();
      });
    } }, el("b", {}, n), " ", el("span", { class: "badge" }, "ohne App")));
    studentList.replaceChildren(...(list.length || ownBtns.length ? list.map((st) => el("button", {
      type: "button", class: "pick" + (student && student.id === st.id ? " active" : ""),
      onclick: () => { student = st; refresh(); },
    }, el("b", {}, fullName(st)), " ", studentTags(st))).concat(ownBtns) : [el("p", { class: "muted small" }, students.length ? "Kein Treffer." : "Noch keine freigeschalteten Schüler/innen.")]));
  }
  search.addEventListener("input", renderStudents);

  // Wochentage
  const days = new Set([weekdayIndex(new Date())]);
  const dayBtns = WEEKDAYS.map((name, i) => el("button", { type: "button", class: "tab", onclick: () => { days.has(i) ? days.delete(i) : days.add(i); refresh(); } }, name));
  const setDays = (list) => { days.clear(); list.forEach((i) => days.add(i)); refresh(); };

  // Mehrere einzelne Tage in einem Mini-Kalender antippen (Alternative zu „Wiederholen“)
  const multi = el("input", { type: "checkbox" });
  const picked = new Set();
  let calMonth = new Date(new Date().getFullYear(), new Date().getMonth(), 1);
  const calTitle = el("b", { class: "mcal-title" });
  const calGrid = el("div", { class: "mcal-grid" });
  const calInfo = el("p", { class: "small muted", style: "margin:8px 0 0" });
  const multiBox = el("div", { class: "repeat-box multi-box", hidden: true });
  function renderCal() {
    calTitle.textContent = monthName(calMonth);
    const y = calMonth.getFullYear(), mo = calMonth.getMonth();
    const lead = weekdayIndex(new Date(y, mo, 1)), nDays = new Date(y, mo + 1, 0).getDate();
    const todayKey = dateInput(new Date());
    const cells = WEEKDAYS.map((n) => el("span", { class: "mcal-wd" }, n));
    for (let i = 0; i < lead; i++) cells.push(el("span", {}));
    for (let d = 1; d <= nDays; d++) {
      const day = new Date(y, mo, d), key = dateInput(day), on = picked.has(key), off = !!offOn(day), hol = !off && holidayOn(day);
      cells.push(el("button", {
        type: "button", disabled: key < todayKey, "aria-pressed": String(on),
        class: "mcal-day" + (on ? " on" : "") + (off ? " off" : "") + (hol ? " hol" : "") + (key === todayKey ? " today" : ""),
        title: off ? "Gesperrt (Urlaub/frei) – wird übersprungen" : hol ? "🎉 " + hol + " (Feiertag)" : "",
        onclick: () => { on ? picked.delete(key) : picked.add(key); refresh(); },
      }, String(d)));
    }
    calGrid.replaceChildren(...cells);
    calInfo.textContent = picked.size
      ? `${picked.size} Tag${picked.size === 1 ? "" : "e"} gewählt: ` + [...picked].sort().map((k) => fmtDay(fromInputs(k, "12:00"))).join(", ")
      : "Tippe die Tage an, an denen du Termine anlegen möchtest.";
  }

  // Theorie: Beginn, Dauer, Notiz
  const thTime = el("input", { type: "time", value: "18:00", step: 300 });
  const thDur = durationControl(90);
  const thNote = el("input", { maxlength: 200, placeholder: "z. B. Thema 5 (optional)" });
  const theoryBox = el("div", { hidden: true }, el("label", {}, "Beginn"), thTime, el("label", {}, "Dauer"), thDur.node, el("label", {}, "Notiz"), thNote);
  // Fahrstunde/Prüfung eines Schülers ohne App-Zugang: nur im Kalender des Fahrlehrers, zählt in Kontrolle und Lohn
  const ownName = el("input", { maxlength: 80, placeholder: "Name des/der Schüler/in", autocomplete: "off" });
  // Schüler ohne App: einmal eingetippte Namen wieder vorschlagen
  const ownNames = el("datalist", { id: "own-names-" + Math.random().toString(36).slice(2) });
  ownName.setAttribute("list", ownNames.id);
  let ownNameList = [];
  sb.from("own_entries").select("student_name").eq("teacher_id", state.profile.id).is("archived_at", null).then(({ data }) => {
    const seen = new Map();
    for (const x of data || []) { const n = (x.student_name || "").trim(); if (n && !seen.has(n.toLowerCase())) seen.set(n.toLowerCase(), n); }
    ownNameList = [...seen.values()].sort((a, b) => a.localeCompare(b, "de"));
    ownNames.replaceChildren(...ownNameList.map((n) => el("option", { value: n })));
    renderStudents();
  });
  let ownType = "normal";
  const ownTypeRow = el("div", { class: "tabs type-tabs" });
  const ownTime = el("input", { type: "time", value: "10:00", step: 300 });
  const ownDur = durationControl(state.settings.default_duration || 90);
  const ownNote = el("input", { maxlength: 200, placeholder: "Notiz (optional)" });
  const paintOwnTypes = () => ownTypeRow.replaceChildren(...Object.keys(LESSON_TYPES).filter((t) => t !== "schaltpruefung").concat("exam", "theory").map((t) => el("button", {
    type: "button", class: "tab" + (t === ownType ? " active" : ""),
    onclick: () => { ownType = t; ownDur.set(t === "exam" ? 55 : t === "theory" ? 90 : state.settings.default_duration || 90); paintOwnTypes(); refresh(); },
  }, t === "exam" ? "🎓 Prüfung" : t === "theory" ? "📚 Theorie" : typeLabel(t))));
  paintOwnTypes();
  const saveLog = el("div", { class: "retro-log" });
  const pnOwn = payNoteFields(true, "", true);
  const ownBox = el("div", { hidden: true },
    el("div", { class: "notice", style: "margin:0 0 8px" }, "Für Schüler, die die App nicht nutzen. Der Eintrag steht nur in deinem Kalender, zählt aber in Kontrolle und Lohnberechnung. Für andere Schüler/innen ist diese Zeit nicht mehr buchbar."),
    el("label", {}, "Name"), ownName, ownNames, el("label", {}, "Was?"), ownTypeRow, ownPast,
    el("label", {}, "Beginn"), ownTime, el("label", {}, "Dauer"), ownDur.node, el("label", {}, "Notiz (nur für dich)"), ownNote, pnOwn.node);
  // Zeit blockieren: Beginn, Dauer, Begründung (nur für den Fahrlehrer sichtbar)
  const blkTime = el("input", { type: "time", value: "12:00", step: 300 });
  const blkDur = durationControl(60);
  const blkReason = el("input", { maxlength: 200, placeholder: "z. B. Zahnarzt, Elternsprechtag, Werkstatt" });
  const blkBox = el("div", { hidden: true },
    el("div", { class: "notice", style: "margin:0 0 8px" }, "📌 Privater Termin oder blockierte Zeit: steht nur bei dir in „Heute“ und im Kalender. Zählt nicht als Fahrstunde – nicht in Statistik, Kontrolle oder Lohn. Schüler/innen sehen nichts davon und können in dieser Zeit nichts anfragen."),
    el("label", {}, "Was ist es? (nur du siehst es)"), blkReason,
    el("label", {}, "Beginn"), blkTime, el("label", {}, "Dauer"), blkDur.node);
  [blkTime, blkReason].forEach((i) => i.addEventListener("input", () => refresh()));
  blkDur.input.addEventListener("input", () => refresh());
  // Urlaub/freie Tage: ganze Tage sperren (zählt bei „Urlaub“ in den Urlaubstagen)
  const vacNote = el("input", { maxlength: 100, value: "Urlaub" });
  const vacBox = el("div", { hidden: true },
    el("div", { class: "notice", style: "margin:0 0 8px" }, "Ganze Tage sperren. Oben einen Tag wählen oder „Mehrere Tage auswählen“. Einträge mit „Urlaub“ zählen als Urlaubstage."),
    el("label", {}, "Grund"), vacNote,
    el("div", { class: "chips" }, ["Urlaub", "Frei", "Fortbildung", "Feiertag"].map((t) => el("button", { type: "button", class: "btn small ghost", onclick: () => { vacNote.value = t; refresh(); } }, t))));
  vacNote.addEventListener("input", () => refresh());
  [ownName, ownTime, ownNote].forEach((i) => i.addEventListener("input", refresh));
  ownDur.input.addEventListener("input", refresh);
  [thTime, thNote].forEach((i) => i.addEventListener("input", refresh));
  thDur.input.addEventListener("input", refresh);

  // Uhrzeiten: angeheftete Lieblings-Uhrzeiten (gespeichert) antippen = auswählen; × = Uhrzeit entfernen.
  // Neue Uhrzeiten (einzeln oder als Reihe) werden automatisch angeheftet.
  let pinned = timePresets();
  let times = [];
  const first = el("input", { type: "time", value: pinned[0] || "08:00", step: 300 });
  const count = el("input", { type: "number", min: 1, max: 10, value: 1 });
  const pause = el("input", { type: "number", min: 0, max: 240, step: 5, value: 0 });
  const extra = el("input", { type: "time", step: 300 });
  const timeChips = el("div", { class: "chips" });
  const toMin = (t) => { const [h, m] = t.split(":").map(Number); return h * 60 + m; };
  const fromMin = (m) => `${pad(Math.floor(m / 60) % 24)}:${pad(m % 60)}`;
  const uniq = (list) => [...new Set(list)].sort();
  // Uhrzeiten auswählen, ohne dass sie sich bei der eingestellten Dauer überschneiden (z. B. 14:00 und 14:30 bei 90 Min.)
  function addTimes(list) {
    const skipped = [];
    for (const t of [...list].sort()) {
      if (times.includes(t)) continue;
      const clash = times.find((x) => Math.abs(toMin(x) - toMin(t)) < dur.value);
      if (clash) skipped.push(`${t} (überschneidet ${clash})`); else times = uniq(times.concat(t));
    }
    if (skipped.length) toast(`⚠️ Nicht ausgewählt: ${skipped.join(", ")} – bei ${dur.value} Min. würden sich die Fahrstunden überschneiden.`, true);
  }
  function pinTimes(list) {
    const next = uniq(pinned.concat(list));
    if (next.join() !== pinned.join()) { pinned = next; saveTimePresets(pinned); }
  }
  const makeRow = el("button", { type: "button", class: "btn small ghost", onclick: () => {
    if (!first.value) return;
    const n = Math.max(1, Math.min(10, +count.value || 1)), p = Math.max(0, +pause.value || 0);
    const row = Array.from({ length: n }, (_, i) => fromMin(toMin(first.value) + i * (dur.value + p)));
    pinTimes(row); addTimes(row); refresh();
  } }, "Reihe übernehmen");
  const addTime = el("button", { type: "button", class: "btn small ghost", onclick: () => {
    if (!extra.value) return;
    pinTimes([extra.value]); addTimes([extra.value]); extra.value = ""; refresh();
  } }, "+ Uhrzeit anheften");

  // ⭐ Deine üblichen Uhrzeiten (aus den letzten 8 Wochen) und „Wie letztes Mal“ – ein Tipp statt Eintippen
  const usualRow = el("div", { class: "chips usual-times" });
  const lastTimes = lastPick("times", []).filter((t) => /^\d\d:\d\d$/.test(t));
  let usual = [];
  const paintUsual = () => {
    const extraUsual = usual.filter((t) => !pinned.includes(t));
    usualRow.replaceChildren(...[
      lastTimes.length ? el("button", { type: "button", class: "btn small ok", title: lastTimes.join(", "),
        onclick: () => { pinTimes(lastTimes); times = []; addTimes(lastTimes); refresh(); } }, `↺ Wie letztes Mal (${lastTimes.join(", ")})`) : null,
      pinned.length > 1 ? el("button", { type: "button", class: "btn small ghost", onclick: () => { times = []; addTimes(pinned); refresh(); } }, "Alle meine Zeiten") : null,
      times.length ? el("button", { type: "button", class: "btn small ghost", onclick: () => { times = []; refresh(); } }, "Keine") : null,
      ...extraUsual.map((t) => el("button", { type: "button", class: "btn small ghost", title: "Häufig bei dir – antippen zum Auswählen und Anheften",
        onclick: () => { pinTimes([t]); addTimes([t]); refresh(); } }, `⭐ ${t}`)),
    ].filter(Boolean));
  };
  sb.from("slots").select("starts_at").eq("teacher_id", state.profile.id).gte("starts_at", addDays(new Date(), -56).toISOString()).then(({ data }) => {
    const n = {};
    for (const x of data || []) { const t = timeInput(new Date(x.starts_at)); n[t] = (n[t] || 0) + 1; }
    usual = Object.entries(n).filter(([, c]) => c >= 3).sort((a, b) => b[1] - a[1]).slice(0, 8).map(([t]) => t).sort();
    paintUsual();
  });

  let skippedOff = 0, skippedBlocked = 0, skippedHol = 0;
  // Tage, an denen angelegt wird (einzeln, mehrere im Kalender oder Wiederholung); gesperrte Urlaubstage fallen weg
  function pickDays() {
    const out = [];
    if (multi.checked) {
      for (const key of [...picked].sort()) { const day = fromInputs(key, "00:00"); if (offOn(day)) skippedOff++; else out.push(day); }
      return out;
    }
    const start = fromInputs(date.value, "00:00");
    if (isNaN(start)) return out;
    let end = start;
    if (repeat.checked) {
      end = fromInputs(until.value, "00:00");
      if (isNaN(end) || end < start) return out;
      const max = addDays(start, 26 * 7);              // höchstens ein halbes Jahr auf einmal
      if (end > max) end = max;
    }
    for (let day = start; day <= end; day = addDays(day, 1)) {
      if (repeat.checked && !days.has(weekdayIndex(day))) continue;
      if (offOn(day)) { skippedOff++; continue; }  // Urlaub/frei: überspringen
      if (repeat.checked && mode !== "own" && holidayOn(day)) { skippedHol++; continue; }  // 🎉 Feiertag: bei „Wiederholen“ überspringen
      out.push(day);
    }
    return out;
  }
  // Ergebnis je nach Art: Fahrstunden, Theorie oder eigene Einträge
  function build() {
    skippedOff = 0; skippedBlocked = 0; skippedHol = 0;
    const now = Date.now(), list = [];
    for (const day of pickDays()) {
      const key = dateInput(day);
      if (mode === "own") {
        const at = fromInputs(key, ownTime.value);
        if (!isNaN(at)) list.push({ starts_at: at.toISOString(), duration_min: ownDur.value });
      } else if (mode === "block") {
        const at = fromInputs(key, blkTime.value);
        if (!isNaN(at)) list.push({ starts_at: at.toISOString(), duration_min: blkDur.value });
      } else if (mode === "theory") {
        const at = fromInputs(key, thTime.value);
        if (!isNaN(at)) list.push({ starts_at: at.toISOString(), duration_min: thDur.value, note: thNote.value.trim() });
      } else {
        for (const t of times) {
          const at = fromInputs(key, t);
          if (at.getTime() <= now) continue;
          if (blockAt(at.getTime(), dur.value)) { skippedBlocked++; continue; }   // eigener Eintrag: überspringen
          list.push({ starts_at: at.toISOString(), duration_min: dur.value, meeting_point: meetSlot.value(), ...(slotNote.value.trim() ? { note: slotNote.value.trim() } : {}) });
        }
      }
    }
    return list;
  }
  function refresh() {
    renderStudents();
    renderCal();
    paintPast();
    const vacN = mode === "vacation" ? pickDays().length : 0;
    btn.textContent = mode === "block" ? "📌 Privaten Termin speichern" : mode === "vacation" ? (vacN ? `🏖️ ${vacN} Tag${vacN === 1 ? "" : "e"} sperren` : "🏖️ Tage sperren") : mode === "theory" ? "📚 Theorie anlegen" : mode === "own" ? "👤 Eintragen" : mode === "exam" ? (student ? `${EXAM_ICON[examKind.value]} ${EXAM_KIND[examKind.value]} für ${fullName(student)} eintragen` : "Schüler wählen …")
      : mode === "assign" ? (student ? (how.offer() ? `📨 ${student.first_name || fullName(student)} anbieten` : `Für ${fullName(student)} fest eintragen`) : "Schüler wählen …") : "Termine freigeben";
    btn.className = "btn" + (mode === "assign" ? " ok" : mode === "exam" ? " exam-btn" : "");
    dayBtns.forEach((b, i) => b.classList.toggle("active", days.has(i)));
    paintUsual();
    timeChips.replaceChildren(...(pinned.length ? pinned.map((t) => {
      const on = times.includes(t);
      return el("span", { class: "time-chip" + (on ? " on" : "") },
        el("button", { type: "button", class: "pick", "aria-pressed": String(on),
          onclick: () => { if (on) times = times.filter((x) => x !== t); else addTimes([t]); refresh(); } },
          (on ? "✓ " : "") + `${t} – ${fromMin(toMin(t) + dur.value)}`),
        el("button", { type: "button", class: "unpin", "aria-label": `Uhrzeit ${t} entfernen`, title: "Uhrzeit entfernen",
          onclick: () => { pinned = pinned.filter((x) => x !== t); times = times.filter((x) => x !== t); saveTimePresets(pinned); refresh(); } }, "×"));
    }) : [el("span", { class: "muted small" }, "Noch keine Uhrzeiten angeheftet – unten eine Uhrzeit hinzufügen.")]));
    preview.hidden = mode === "exam";
    const list = build();
    const [n1, nn] = mode === "own" ? ["Eintrag", "Einträge"] : mode === "theory" ? ["Theoriestunde", "Theoriestunden"] : ["Termin", "Termine"];
    const skipTxt = [skippedOff ? `🏖️ ${skippedOff} gesperrte${skippedOff === 1 ? "r Tag" : " Tage"} übersprungen` : "",
      skippedBlocked ? `⛔ ${skippedBlocked} wegen eigenem Eintrag übersprungen` : "",
      skippedHol ? `🎉 ${skippedHol} Feiertag${skippedHol === 1 ? "" : "e"} übersprungen` : ""].filter(Boolean).join(" · ");
    const nDays = new Set(list.map((x) => dateInput(x.starts_at))).size;
    preview.replaceChildren(list.length
      ? el("span", {}, el("b", {}, `${list.length} ${list.length === 1 ? n1 : nn}`),
        ` · ${nDays > 1 ? `${nDays} Tage · ${fmtDay(list[0].starts_at)} bis ${fmtDay(list[list.length - 1].starts_at)}` : fmtDate(list[0].starts_at)}`,
        mode !== "own" && mode !== "theory" && nDays === 1 ? ` · ${times.map((t) => t + " Uhr").join(", ")}` : "",
        skipTxt ? ` · ${skipTxt}` : "")
      : el("span", { class: "muted" }, multi.checked && !picked.size ? "Bitte oben im Kalender einen oder mehrere Tage antippen."
        : skipTxt ? skipTxt + " – nichts zu tun."
        : mode === "own" ? "Bitte Datum prüfen."
        : mode === "lesson" || mode === "free" || mode === "assign" ? (times.length ? "Noch keine Termine – Datum bzw. Wochentage prüfen (nur zukünftige Zeiten)." : "Bitte oben eine oder mehrere Uhrzeiten antippen.")
        : "Bitte Datum prüfen."));
  }
  [date, until].forEach((i) => i.addEventListener("input", refresh));
  date.addEventListener("input", () => { if (!repeat.checked) { days.clear(); days.add(weekdayIndex(fromInputs(date.value, "00:00"))); } });
  ownName.addEventListener("input", paintPast);
  // Uhrzeit gleich auf die nächste freie Lücke stellen (änderbar); von Hand geänderte Felder bleiben
  const touched = new Set();
  [examTime, thTime, ownTime, blkTime].forEach((i) => i.addEventListener("input", () => touched.add(i)));
  async function suggestTime() {
    const key = date.value;
    if (!key) return;
    const dayS = fromInputs(key, "00:00"), dayE = addDays(dayS, 1);
    const [sl, ow, bl, th] = await Promise.all([
      sb.from("slots").select("starts_at,duration_min").eq("teacher_id", state.profile.id).gte("starts_at", dayS.toISOString()).lt("starts_at", dayE.toISOString()),
      sb.from("own_entries").select("starts_at,duration_min").eq("teacher_id", state.profile.id).gte("starts_at", dayS.toISOString()).lt("starts_at", dayE.toISOString()),
      sb.from("time_blocks").select("starts_at,duration_min").eq("teacher_id", state.profile.id).gte("starts_at", dayS.toISOString()).lt("starts_at", dayE.toISOString()),
      sb.from("theory_lessons").select("held_at,duration_min").eq("teacher_id", state.profile.id).gte("held_at", dayS.toISOString()).lt("held_at", dayE.toISOString()),
    ]);
    if (date.value !== key) return;
    const busyList = [...(sl.data || []), ...(ow.data || []), ...(bl.data || []), ...(th.data || []).map((t) => ({ starts_at: t.held_at, duration_min: t.duration_min }))]
      .map((x) => ({ s: new Date(x.starts_at).getTime(), e: new Date(x.starts_at).getTime() + x.duration_min * 60000 })).sort((a, b) => a.s - b.s);
    const need = (ownDur ? ownDur.value : dur.value) * 60000;
    let t = Math.max(fromInputs(key, "08:00").getTime(), Math.ceil(Date.now() / 300000) * 300000);
    for (const x of busyList) { if (t + need <= x.s) break; if (x.e > t) t = x.e; }
    if (t + need > dayE.getTime()) return;   // kein Platz mehr an diesem Tag
    const hhmm = timeInput(new Date(t));
    [examTime, thTime, ownTime, blkTime].forEach((i) => { if (!touched.has(i)) i.value = hhmm; });
    refresh();
  }
  date.addEventListener("input", () => suggestTime().catch(() => {}));
  setTimeout(() => suggestTime().catch(() => {}), 0);
  repeat.addEventListener("change", () => {
    if (repeat.checked && multi.checked) { multi.checked = false; multiBox.hidden = true; }
    repeatBox.hidden = !repeat.checked;
    // Beim Einschalten: Wochentag des gewählten Datums vorauswählen (weitere Tage dazu antippen)
    if (repeat.checked) setDays([weekdayIndex(fromInputs(date.value, "00:00"))]);
    refresh();
  });
  multi.addEventListener("change", () => {
    if (multi.checked && repeat.checked) { repeat.checked = false; repeatBox.hidden = true; }
    multiBox.hidden = !multi.checked;
    // Beim Einschalten: das oben gewählte Datum gleich vormerken
    if (multi.checked && !picked.size && date.value && fromInputs(date.value, "23:59").getTime() > Date.now()) {
      picked.add(date.value);
      calMonth = new Date(fromInputs(date.value, "12:00").getFullYear(), fromInputs(date.value, "12:00").getMonth(), 1);
    }
    refresh();
  });
  const untilIn = (w) => { until.value = dateInput(addDays(fromInputs(date.value, "00:00"), w * 7 - 1)); refresh(); };
  dur.input.addEventListener("input", refresh);

  btn.onclick = () => busy(btn, async () => {
    if (mode === "vacation") {
      const keys = pickDays().map((d) => dateInput(d));
      if (!keys.length) throw new Error("Bitte mindestens einen Tag wählen (gesperrte Tage werden übersprungen)");
      // Aufeinanderfolgende Tage zu Zeiträumen zusammenfassen
      const ranges = [];
      for (const k of keys) {
        const last = ranges[ranges.length - 1];
        if (last && dateInput(addDays(fromInputs(last.to_day, "12:00"), 1)) === k) last.to_day = k;
        else ranges.push({ from_day: k, to_day: k, note: vacNote.value.trim() || "Urlaub" });
      }
      const { error } = await sb.from("time_off").insert(ranges);
      if (error) throw error;
      await afterTimeOff(keys[0], keys[keys.length - 1]);
      toast(`${keys.length} Tag${keys.length === 1 ? "" : "e"} gesperrt (${vacNote.value.trim() || "Urlaub"}).`);
      showDate(fromInputs(keys[0], "12:00"));
      closeModal(); render();
      return;
    }
    if (mode === "exam") {
      if (!student) { assignBox.scrollIntoView({ behavior: "smooth", block: "start" }); search.focus(); throw new Error("Bitte oben eine/n Schüler/in antippen"); }
      const at = fromInputs(date.value, examTime.value);
      if (isNaN(at)) throw new Error("Bitte Datum und Beginn angeben");
      const meet = examNote.value() || null, note = examHint.value.trim() || null;
      const { data: madeExam, error } = await sb.from("exams").insert({ student_id: student.id, kind: examKind.value, exam_at: at.toISOString(), duration_min: examDur.value, meeting_point: meet, note }).select("id");
      if (error) throw error;
      pushNotify("exam", (madeExam || []).map((x) => x.id), "exam");
      showDate(at);
      const text = `Hallo ${student.first_name || ""}, dein${examKind.value === "schalt" ? "" : "e"} ${examIn(examKind.value)} ist am ${fmtDate(at.toISOString())} um ${fmtTime(at.toISOString())} Uhr (${examDur.value} Min.).`
        + (meet ? `\n📍 Treffpunkt: ${meet}` : "") + (note ? `\n${note}` : "") + `\n\nTermin, Treffpunkt und was du mitbringen musst, findest du in der App „Easy Fahrstundenplaner“ im „Kalender“. Viel Erfolg! 🍀\n\n` + teacherSignature();
      notifyStep(`${EXAM_KIND[examKind.value]} für ${fullName(student)} eingetragen`, student.phone, text);
      return;
    }
    if (mode === "block") {
      const items = build();
      if (!items.length) throw new Error("Bitte Datum und Beginn prüfen (bei „Mehrere Tage“ mindestens einen Tag antippen).");
      const reason = blkReason.value.trim() || "Privater Termin";
      // Begründung ist freiwillig
      const { error } = await sb.from("time_blocks").insert(items.map((x) => ({ teacher_id: state.profile.id, starts_at: x.starts_at, duration_min: x.duration_min, reason })));
      if (error) throw error;
      // Für Schüler nicht mehr buchbar: freie Termine in dieser Zeit entfernen
      const lo = new Date(Math.min(...items.map((x) => new Date(x.starts_at).getTime())) - 12 * 3600000).toISOString();
      const hi = new Date(Math.max(...items.map((x) => new Date(x.starts_at).getTime() + x.duration_min * 60000))).toISOString();
      const { data: near } = await sb.from("slots").select("id,starts_at,duration_min,bookings(status)").eq("teacher_id", state.profile.id).gte("starts_at", lo).lt("starts_at", hi);
      const overlaps = (q) => items.some((x) => { const a = new Date(x.starts_at).getTime(), b = new Date(q.starts_at).getTime(); return a < b + q.duration_min * 60000 && b < a + x.duration_min * 60000; });
      const freeIds = (near || []).filter((q) => !(q.bookings || []).some((y) => ["requested", "confirmed", "offered"].includes(y.status)) && overlaps(q)).map((q) => q.id);
      if (freeIds.length) { const { error: e2 } = await sb.from("slots").delete().in("id", freeIds); if (e2) throw e2; }
      showDate(new Date(items[0].starts_at));
      toast(`${items.length === 1 ? "Zeit" : items.length + " Zeiten"} blockiert${reason !== "Blockiert" ? ": " + reason : "."}`);
      closeModal(); render();
      return;
    }
    if (mode === "theory" || mode === "own") {
      const items = build();
      if (!items.length) throw new Error("Nichts angelegt: Bitte Datum und Uhrzeit prüfen (bei „Mehrere Tage“ mindestens einen Tag antippen).");
      const name = ownName.value.trim();
      if (mode === "own" && !name) throw new Error("Nicht gespeichert: Bitte den Namen des/der Schüler/in eintragen.");
      const asTheory = mode === "theory" || ownType === "theory";
      const isExam = mode === "own" && ownType === "exam";
      let summary, extra = "";
      if (asTheory) {
        const noteTxt = mode === "own" ? [name, ownNote.value.trim()].filter(Boolean).join(" · ") : thNote.value.trim();
        const { error } = await sb.from("theory_lessons").insert(items.map((x) => ({ teacher_id: state.profile.id, held_at: x.starts_at, duration_min: x.duration_min, note: noteTxt || null })));
        if (error) throw error;
        summary = "📚 Theorie" + (noteTxt ? ` · ${noteTxt}` : "");
      } else {
        const fixedItems = await avoidOverlap(items);
        if (!fixedItems) return;
        items.splice(0, items.length, ...fixedItems);
        const nowMs = Date.now();
        const rows = items.map((x) => ({ teacher_id: state.profile.id, kind: isExam ? "exam" : "lesson", lesson_type: isExam ? null : ownType, student_name: name,
          starts_at: x.starts_at, duration_min: x.duration_min, note: ownNote.value.trim() || null, no_pay: pnOwn.noPay(),
          done: new Date(x.starts_at).getTime() + x.duration_min * 60000 <= nowMs }));   // schon vorbei → gleich als gefahren abgehakt
        const { error } = await sb.from("own_entries").insert(rows);
        if (error) throw error;
        // Für andere Schüler nicht mehr buchbar: freie Termine in dieser Zeit entfernen
        const t0 = Math.min(...items.map((x) => new Date(x.starts_at).getTime())), t1 = Math.max(...items.map((x) => new Date(x.starts_at).getTime() + x.duration_min * 60000));
        const { data: sl } = await sb.from("slots").select("id,starts_at,duration_min,bookings(status)").gte("starts_at", new Date(t0 - 6 * 3600000).toISOString()).lt("starts_at", new Date(t1).toISOString());
        const freeIds = (sl || []).filter((q) => !(q.bookings || []).some((y) => ["requested", "confirmed", "offered"].includes(y.status))
          && items.some((x) => { const a = new Date(x.starts_at).getTime(), c = new Date(q.starts_at).getTime(); return c < a + x.duration_min * 60000 && c + q.duration_min * 60000 > a; })).map((q) => q.id);
        if (freeIds.length) { const { error: ed } = await sb.from("slots").delete().in("id", freeIds); if (ed) throw ed; extra = ` · ${freeIds.length} freie Termine entfernt`; }
        summary = `${isExam ? "🎓 Prüfung" : typeLabel(ownType)} · ${name}`;
      }
      // Fenster bleibt offen: Datum bleibt, die Uhrzeit rückt hinter den letzten Eintrag – gleich der nächste
      const nDays = new Set(items.map((x) => dateInput(x.starts_at))).size;
      toast(`${items.length} Eintrag${items.length === 1 ? "" : "e"} gespeichert`);
      saveLog.prepend(el("div", { class: "list-item small" }, `✓ ${summary} · ` + (nDays > 1 ? `${nDays} Tage` : `${fmtDay(items[0].starts_at)} ${fmtTime(items[0].starts_at)} Uhr`) + extra));
      const lastEnd = new Date(Math.max(...items.map((x) => new Date(x.starts_at).getTime() + x.duration_min * 60000)));
      if (mode === "own") { ownTime.value = timeInput(lastEnd); ownName.focus(); ownName.select(); } else thTime.value = timeInput(lastEnd);
      state.renderOnClose = true;   // Kalender/Kontrolle werden beim Schließen aktualisiert
      showDate(new Date(items[0].starts_at));
      refresh();
      return;
    }
    let list = build();
    // 🎉 Feiertag: normalerweise frei – kurz nachfragen, dann ganz normal anlegen
    if (mode === "free" || mode === "assign" || mode === "lesson") {
      const hol = [...new Set(list.map((x) => dateInput(x.starts_at)))].map((k) => [k, holidayOn(fromInputs(k, "12:00"))]).filter((x) => x[1]);
      if (hol.length && !confirm(`🎉 ${hol.map(([k, nm]) => `${fmtDay(fromInputs(k, "12:00").toISOString())} ist ${nm}`).join(", ")} – ein Feiertag, an dem du normalerweise frei hast.\n\nTrotzdem Termine anlegen?`)) return;
    }
    if (mode === "assign" && !student) { assignBox.scrollIntoView({ behavior: "smooth", block: "start" }); search.focus(); throw new Error("Bitte oben eine/n Schüler/in antippen"); }
    // 🕒 Freigabe planen: direkt · zu einem Zeitpunkt · nur speichern
    let rel = "now";
    if (mode === "free" && feat("release_plan") && list.length) {
      rel = await pickRelease({ title: `${list.length} Termin${list.length === 1 ? "" : "e"} – wie freigeben?` });
      if (!rel) return;
    }
    list = await avoidOverlap(list);
    if (!list) return;
    if (rel !== "now") list = list.map((x) => ({ ...x, release_at: rel === "hold" ? HOLD_AT : rel.toISOString() }));
    if (times.length) savePick("times", times);
    await meetSlot.commit();
    const res = await insertSlots(list);
    showDate(new Date(list[0].starts_at));
    if (mode === "free" && rel !== "now") {
      const n = res.rows.length, pl = n === 1 ? "" : "e";
      toast(rel === "hold" ? `💾 ${n} Termin${pl} gespeichert – noch nicht freigegeben (🕒 im Kalender).`
        : `🕒 ${n} Termin${pl} gespeichert – Freigabe am ${fmtDay(rel.toISOString())} um ${fmtTime(rel.toISOString())} Uhr.` + (res.skipped ? ` (${res.skipped} gab es schon)` : ""));
      closeModal(); render(); return;
    }
    if (mode === "free") {
      // Neue Termine → (wenn eingeschaltet) alle Schüler benachrichtigen
      if ((state.settings.notify_new_slots || feat("waitlist")) && res.rows.length) sb.functions.invoke("notify", { body: { kind: "slots_new", ids: res.rows.map((r) => r.id).slice(0, 300) } }).catch(() => {});
      toast(insertedMsg(res) + (state.settings.notify_new_slots && res.rows.length ? " Schüler werden benachrichtigt." : "")); closeModal(); render(); return;
    }
    // Zuordnen: dem Schüler anbieten (er sagt zu/ab) oder gleich fest eintragen
    if (!res.rows.length) throw new Error("Alle diese Termine gibt es schon – nichts eingetragen.");
    const note = reply.value.trim() || null;
    const kind = how.offer() ? "offered" : "confirmed";
    const { data: made, error } = await sb.from("bookings").insert(res.rows.map((r) => ({
      slot_id: r.id, student_id: student.id, status: kind, admin_reply: note, decided_at: new Date().toISOString(), lesson_type: planType.value,
      no_pay: pnAssign.noPay(), teacher_note: pnAssign.note(),
    }))).select("id");
    if (error) throw error;
    pushNotify("booking", (made || []).map((x) => x.id), kind === "offered" ? "offered" : "assigned");
    let lines = res.rows.map((r) => `• ${fmtDay(r.starts_at)} ${fmtRange(r.starts_at, r.duration_min)}`).join("\n");
    if (planType.value !== "normal") lines += `\n${typeLabel(planType.value)}`;
    const n = res.rows.length, pl = n === 1 ? "" : "n";
    const meet = meetingOf({ meeting_point: meetSlot.value() });
    if (meet) lines += `\n📍 Treffpunkt: ${meet}`;
    if (slotNote.value.trim()) lines += `\n📝 ${slotNote.value.trim()}`;
    const text = kind === "offered"
      ? `Hallo ${student.first_name || ""}, ich biete dir folgende Fahrstunde${pl} an:\n${lines}` + (note ? `\n${note}` : "") +
        `\n\n👉 Bitte öffne die App „Easy Fahrstundenplaner“ und sag unter „Meine Fahrstunden“ zu oder ab.\n\n` + teacherSignature()
      : `Hallo ${student.first_name || ""}, ich habe dir folgende Fahrstunde${pl} eingetragen:\n${lines}` + (note ? `\n${note}` : "") +
        `\n\nDu findest sie in der App „Easy Fahrstundenplaner“ unter „Meine Fahrstunden“.\n\n` + teacherSignature();
    notifyStep(`${n} Fahrstunde${pl} ${kind === "offered" ? "angeboten" : "eingetragen"} – ${fullName(student)}` + (res.skipped ? ` (${res.skipped} gab es schon)` : ""),
      student.phone, text);
  });

  refresh();
  const slotBox = el("div", {}), dayPick = el("div", {});
  const node = el("div", { class: opts.inModal ? "" : "card" },
    opts.inModal ? null : el("h3", {}, "Neue Fahrstunden anlegen"),
    el("div", { class: "tabs kind-tabs" }, kindBtns),
    subRow,
    assignBox,
    el("label", {}, "Datum"), date,
    theoryBox,
    ownBox,
    blkBox,
    vacBox,
    examBox,
    dayPick,
    slotBox,
    preview,
    el("div", { class: "actions" }, btn),
    saveLog,
  );
  slotBox.append(
    el("label", {}, `Dauer pro Termin (Standard: ${state.settings.default_duration} Min.)`), dur.node,
    el("label", {}, "Uhrzeiten – antippen zum Auswählen"),
    usualRow,
    timeChips,
    el("div", { class: "done-row" }, el("span", { style: "width:130px" }, extra), addTime),
    el("details", { class: "fold" },
      el("summary", {}, "Mehrere Termine hintereinander anheften …"),
      el("div", { class: "row" },
        el("div", {}, el("label", {}, "Erster Termin um"), first),
        el("div", {}, el("label", {}, "Termine hintereinander"), count),
        el("div", {}, el("label", {}, "Pause dazwischen (Min.)"), pause)),
      el("div", { class: "actions" }, makeRow)),
    el("details", { class: "fold more-fields" },
      el("summary", {}, "➕ Weitere Angaben: Treffpunkt, Hinweis zum Termin (optional)"),
      meetSlot.node, slotNoteBox),
  );
  dayPick.append(
    el("label", { class: "check repeat-toggle" }, multi, el("span", {}, el("b", {}, "📅 Mehrere Tage wählen"), " – einzelne Tage im Kalender antippen, die Uhrzeiten gelten für alle")),
    multiBox,
    el("label", { class: "check repeat-toggle", style: "margin-top:8px" }, repeat, el("span", {}, el("b", {}, "🔁 Wiederholen"), " – an bestimmten Wochentagen, z. B. jeden Mo und Mi")),
    repeatBox);
  multiBox.append(
    el("div", { class: "done-row", style: "justify-content:space-between;margin:0 0 6px" },
      el("button", { type: "button", class: "btn small ghost", "aria-label": "Vorheriger Monat", onclick: () => { calMonth = new Date(calMonth.getFullYear(), calMonth.getMonth() - 1, 1); renderCal(); } }, "‹"),
      calTitle,
      el("button", { type: "button", class: "btn small ghost", "aria-label": "Nächster Monat", onclick: () => { calMonth = new Date(calMonth.getFullYear(), calMonth.getMonth() + 1, 1); renderCal(); } }, "›")),
    calGrid, calInfo,
    el("div", { class: "actions", style: "margin:6px 0 0" },
      el("button", { type: "button", class: "btn small ghost", onclick: () => { picked.clear(); refresh(); } }, "Auswahl leeren")));
  repeatBox.append(
    el("label", {}, "An welchen Tagen?"),
    el("div", { class: "tabs", style: "margin-bottom:6px;flex-wrap:wrap" }, dayBtns),
    el("div", { class: "chips" },
      el("button", { type: "button", class: "btn small ghost", onclick: () => setDays([0, 1, 2, 3, 4]) }, "Mo–Fr"),
      el("button", { type: "button", class: "btn small ghost", onclick: () => setDays([0, 1, 2, 3, 4, 5]) }, "Mo–Sa"),
      el("button", { type: "button", class: "btn small ghost", onclick: () => setDays([0, 1, 2, 3, 4, 5, 6]) }, "Jeden Tag")),
    el("label", {}, "Wiederholen bis einschließlich"), until,
    el("div", { class: "chips" },
      [2, 4, 8, 12].map((w) => el("button", { type: "button", class: "btn small ghost", onclick: () => untilIn(w) }, `${w} Wochen`))));
  // Aus der Ausbildung: gleich „Prüfung“ mit Schüler und Prüfungsart vorauswählen
  if (opts.exam) {
    date.value = dateInput(addDays(new Date(), 14));
    setExamKind(opts.exam.kind || "praxis");
    setMode("exam").then(() => { student = (students || []).find((x) => x.id === opts.exam.student.id) || opts.exam.student; refresh(); });
  } else if (opts.own) { setMode("own"); ownName.value = opts.own; }
  else if (opts.mode) setMode(opts.mode);
  else { const lm = lastPick("mode", "free"); if (lm === "assign") lessonMode = "assign"; setMode(lm); }
  if (!opts.exam) setExamKind("praxis");
  return { node, setDate: (d) => { date.value = dateInput(d); setDays([weekdayIndex(d)]); refresh(); } };
}

// Termin samt Fahrstunde löschen (egal ob abgelehnt, Fehlstunde, gefahren …). Bestätigt und noch nicht gefahren
// = ungewöhnlich → deutliche Rückfrage; der Schüler bekommt vorher eine Mitteilung „abgesagt“.
async function deleteLessonSlot(slot, b) {
  const p = (b && b.profiles) || {};
  const upcoming = b && b.status === "confirmed" && b.actual_minutes === null && new Date(slot.starts_at).getTime() > Date.now();
  const who = b ? ` mit ${fullName(p)}` : "";
  const freeing = !!b && b.actual_minutes === null && new Date(slot.starts_at).getTime() > Date.now() && ["requested", "confirmed", "offered"].includes(b.status);
  const msg = freeing
    ? (upcoming ? `⚠️ Die Fahrstunde${who} am ${fmtDate(slot.starts_at)} um ${fmtTime(slot.starts_at)} Uhr ist BESTÄTIGT. ` : `Anfrage${who} am ${fmtDate(slot.starts_at)} um ${fmtTime(slot.starts_at)} Uhr: `)
      + `Wirklich löschen?\n\nDer Termin wird wieder frei – zur ursprünglich freigegebenen Zeit.` + (upcoming || b.status === "offered" ? "\nDer Schüler bekommt eine Mitteilung." : "")
    : upcoming
    ? `⚠️ Achtung: Die Fahrstunde${who} am ${fmtDate(slot.starts_at)} um ${fmtTime(slot.starts_at)} Uhr ist BESTÄTIGT und hat noch nicht stattgefunden.\n\nWirklich löschen? Der/die Schüler/in bekommt eine Mitteilung, dass die Fahrstunde abgesagt ist.`
    : b && b.status === "requested" ? `Anfrage${who} löschen? Der Termin verschwindet komplett.`
    : `Diesen Termin${who} am ${fmtDate(slot.starts_at)} endgültig löschen?\n\nEr verschwindet auch aus Kontrolle und Statistik.`;
  if (!confirm(msg)) return false;
  if (upcoming || (b && b.status === "offered")) {
    try { await sb.functions.invoke("notify", { body: { kind: "booking", ids: [b.id], event: "cancelled_teacher" } }); } catch { /* Mitteilung ist kein Muss */ }
  }
  if (freeing) {   // nur die Buchung entfernen: der Termin bleibt frei (Datenbank stellt die ursprüngliche Zeit wieder her)
    const { error: eb } = await sb.from("bookings").delete().eq("id", b.id);
    if (eb) throw eb;
    toast("🗑 Fahrstunde gelöscht – Termin ist wieder frei.");
    return true;
  }
  if (b && ["requested", "offered", "confirmed"].includes(b.status) && b.actual_minutes == null && slot.original_start && new Date(slot.original_start).getTime() > Date.now()) {
    const { error: eb } = await sb.from("bookings").delete().eq("id", b.id);
    if (eb) throw eb;
    toast(`Gelöscht. Der Termin ist wieder frei um ${fmtTime(slot.original_start)} Uhr.`);
    return true;
  }
  if (!b && Array.isArray(slot.bookings) && !slot.bookings.length) { await deleteWithUndo("slots", slot.id, "🗑 Termin gelöscht."); return true; }
  const { error } = await sb.from("slots").delete().eq("id", slot.id);
  if (error) throw error;
  toast("🗑 Termin gelöscht.");
  return true;
}

// Neue Zeit einer Fahrstunde: Welche freien Termine sind dann im Weg, und wohin passen sie?
// Dauer bleibt gleich, die bisherige Pause zum Nachbarn auch (höchstens 30 Min.). Gebuchtes wird nie verschoben.
function planShift(lesson, others, nowMs = Date.now()) {
  const MIN = 60000;
  const end = (x) => x.start + x.dur * MIN;
  const hits = (a, b, x) => a < end(x) && x.start < b;
  const pause = (ms) => Math.min(Math.max(0, ms), 30 * MIN);
  const newS = lesson.newStart, newE = newS + lesson.newDur * MIN;
  const day = new Date(newS); day.setHours(0, 0, 0, 0);
  const dayE = addDays(day, 1).getTime();
  const blocks = others.filter((x) => !x.free), frees = others.filter((x) => x.free && x.start > nowMs);
  const blockedBy = (a, b) => blocks.find((x) => hits(a, b, x));
  const moves = [], stuck = [];
  // Nur wenn die Fahrstunde nach hinten hinausragt, rutscht der nächste freie Termin nach hinten
  let prevNew = newE, prevOld = lesson.oldStart + lesson.oldDur * MIN;
  for (const x of frees.filter((f) => f.start >= newS).sort((a, b) => a.start - b.start)) {
    if (x.start >= prevNew) break;
    const to = prevNew + pause(x.start - prevOld), toEnd = to + x.dur * MIN;
    const b = blockedBy(to, toEnd);
    if (b || toEnd > dayE) { stuck.push({ ...x, because: b ? b.label : "Tagesende" }); continue; }
    moves.push({ ...x, to });
    prevOld = end(x); prevNew = toEnd;
  }
  // Was davor startet, wird nie nach vorne gezogen: Überschneidung nur melden
  for (const x of frees.filter((f) => f.start < newS && end(f) > newS)) stuck.push({ ...x, because: "liegt davor" });
  return { moves: moves.sort((a, b) => a.start - b.start), stuck, clashes: blocks.filter((x) => hits(newS, newE, x)) };
}

// Fahrstunde endet jetzt früher: Der nächste Termin bleibt, wenn er frei ist, kann aber auf Wunsch früher beginnen
function earlierTarget(lesson, others) {
  const newE = lesson.newStart + lesson.newDur * 60000;
  if (newE >= lesson.oldStart + lesson.oldDur * 60000) return null;
  const next = others.filter((x) => x.start >= newE).sort((a, b) => a.start - b.start)[0];
  return next && next.free && next.id && next.start > newE ? next.id : null;
}

// Vor dem Bestätigen fragen, ob überschneidende freie Termine verschoben werden sollen.
// Ergebnis: false = abgebrochen, sonst Anzahl der verschobenen Termine.
async function askShiftSlots({ slotId, name, oldStart, oldDur, newStart, newDur, verb = "bestätigen" }) {
  const oldMs = new Date(oldStart).getTime(), newMs = new Date(newStart).getTime();
  if (oldMs === newMs && oldDur === newDur) return 0;
  const from = new Date(newMs); from.setHours(0, 0, 0, 0);
  const to = addDays(from, 1);
  const [slotRes, examRes] = await Promise.all([
    sb.from("slots").select("id,starts_at,duration_min,original_start,bookings(status,profiles(first_name,last_name))")
      .eq("teacher_id", state.profile.id).gte("starts_at", from.toISOString()).lt("starts_at", to.toISOString()),
    sb.from("exams").select("exam_at,duration_min,profiles(first_name,last_name)")
      .gte("exam_at", from.toISOString()).lt("exam_at", to.toISOString()),
  ]);
  if (slotRes.error) throw slotRes.error;
  if (examRes.error) throw examRes.error;
  const others = (slotRes.data || []).filter((x) => x.id !== slotId).map((x) => {
    const a = activeBooking(x);
    return { id: x.id, start: new Date(x.starts_at).getTime(), dur: x.duration_min, free: !a, original: x.original_start, label: a ? `Fahrstunde ${fullName(a.profiles || {})}` : "" };
  }).concat((examRes.data || []).map((e) => ({ start: new Date(e.exam_at).getTime(), dur: e.duration_min || 55, free: false, label: `Prüfung ${fullName(e.profiles || {})}` })));
  const pl = await loadPlanned(from, to);
  others.push(...pl.own.map((x) => ({ start: new Date(x.starts_at).getTime(), dur: x.duration_min, free: false, label: x.student_name })),
    ...pl.theory.map((t) => ({ start: new Date(t.held_at).getTime(), dur: t.duration_min, free: false, label: "Theorie" })),
    ...pl.blocks.map((x) => ({ start: new Date(x.starts_at).getTime(), dur: x.duration_min, free: false, label: "Privat: " + x.reason })));
  const { moves, stuck, clashes } = planShift({ oldStart: oldMs, oldDur, newStart: newMs, newDur }, others);
  const needAsk = moves.length || stuck.length || clashes.length;

  const iso = (ms) => new Date(ms).toISOString();
  const answer = !needAsk ? 0 : await new Promise((resolve) => {
    let open = true;
    const onClose = () => { if (open) { open = false; resolve(false); } };
    const finish = (n) => {
      open = false; modal.removeEventListener("close", onClose);
      modalBody.replaceChildren(el("p", { class: "muted" }, "Wird gespeichert …"));
      resolve(n);
    };
    modal.addEventListener("close", onClose, { once: true });
    const yes = el("button", { class: "btn ok" }, moves.length ? `✓ Ja, verschieben & ${verb}` : `Trotzdem ${verb}`);
    yes.onclick = () => busy(yes, async () => {
      if (moves.length) {
        // Könnte in der Zwischenzeit jemand einen dieser Termine gebucht haben?
        const { data: taken, error } = await sb.from("bookings").select("id").in("slot_id", moves.map((m) => m.id)).in("status", ["requested", "offered", "confirmed"]);
        if (error) throw error;
        if (taken && taken.length) throw new Error("Einer dieser Termine wurde gerade gebucht – bitte nochmal öffnen.");
        for (const m of moves) {
          const { error: e } = await sb.from("slots").update({ starts_at: iso(m.to), earlier_from: null, original_start: m.original || iso(m.start) }).eq("id", m.id);
          if (e) throw e;
        }
      }
      finish(moves.length);
    });
    const onlyConfirm = moves.length ? el("button", { class: "btn" }, `Nur ${verb}, nichts verschieben`) : null;
    if (onlyConfirm) onlyConfirm.onclick = () => finish(0);
    openModal(moves.length ? "Termine verschieben?" : "Überschneidung",
      el("p", {}, el("b", {}, name), ` fährt dann ${fmtRange(iso(newMs), newDur)} Uhr.`),
      moves.length ? [
        el("p", { class: "small", style: "margin:0 0 6px" }, moves.length === 1 ? "Dieser freie Termin überschneidet sich damit und würde so verschoben:" : "Diese freien Termine überschneiden sich damit und würden so verschoben:"),
        moves.map((m) => el("div", { class: "list-item small" }, `${fmtRange(iso(m.start), m.dur)} → `, el("b", {}, fmtRange(iso(m.to), m.dur)))),
        el("p", { class: "muted small" }, "Die Dauer bleibt gleich. Die Termine sind noch frei, kein/e Schüler/in ist betroffen."),
      ] : null,
      stuck.map((x) => el("div", { class: "notice", style: "margin:6px 0 0" }, `⚠️ Freier Termin ${fmtRange(iso(x.start), x.dur)} passt nicht mehr (${x.because}). Er bleibt stehen – bitte selbst ändern oder löschen.`)),
      clashes.map((x) => el("div", { class: "notice", style: "margin:6px 0 0" }, `⚠️ Überschneidung mit ${x.label} (${fmtRange(iso(x.start), x.dur)}). Gebuchtes wird nicht verschoben.`)),
      el("div", { class: "actions" }, yes, onlyConfirm, el("button", { class: "btn ghost", onclick: closeModal }, "Abbrechen")));
  });
  if (answer === false) return false;
  // Der Hinweis „geht auch früher“ ist nur eine Zugabe: Klappt das Speichern nicht, wird trotzdem bestätigt
  const nextId = earlierTarget({ oldStart: oldMs, oldDur, newStart: newMs, newDur }, others);
  if (nextId) await sb.from("slots").update({ earlier_from: iso(newMs + newDur * 60000) }).eq("id", nextId);
  return answer;
}
// ===== Ausfall einheitlich ändern: Grund → Attest (bei krank) → Fehlstunde ja/nein =====
// Eine Stelle für alles, was früher verteilt war („War krank“, „Attest liegt vor“, „Kulanz“, „Doch Fehlstunde“ …)
const OUTCOME_WHY = [["sick", "🤒 Krank"], ["cancelled_student", "🙋 Abgesagt"], ["no_show", "🚷 Nicht erschienen"], ["cancelled_teacher", "🚫 Von mir abgesagt"]];
function outcomeSummary(b) {
  if (!NOT_HELD_ICON[b.status]) return "";
  const parts = [`${NOT_HELD_ICON[b.status]} ${STATUS_TEXT[b.status]}`];
  if (b.status === "sick") parts.push(b.late_cancel ? "Attest fehlt" : "Attest liegt vor");
  if (b.status !== "cancelled_teacher") parts.push(b.late_cancel ? "Fehlstunde – kostenpflichtig" : "keine Fehlstunde");
  if (isSickPaid(b)) parts.push("bezahlte Sondertätigkeit");
  return parts.join(" · ");
}
function openOutcome(b, after) {
  let why = b.status, late = !!b.late_cancel, attest = b.status === "sick" && !b.late_cancel;
  const rowWhy = el("div", { class: "tabs type-tabs", style: "flex-wrap:wrap" });
  const rowAttest = el("div", { class: "tabs type-tabs" });
  const rowLate = el("div", { class: "tabs type-tabs" });
  const secAttest = el("div", {}, el("label", {}, "2. Ärztliches Attest?"), rowAttest);
  const secLate = el("div", {}, el("label", {}, "3. Fehlstunde (kostenpflichtig für den/die Schüler/in)?"), rowLate);
  const result = el("div", { class: "notice", style: "margin:10px 0 0" });
  const tabs = (row, list, cur, set) => row.replaceChildren(...list.map(([v, t]) => el("button", { type: "button", class: "tab" + (cur === v ? " active" : ""), onclick: () => { set(v); paint(); } }, t)));
  function paint() {
    if (why === "sick" && attest) late = false;
    if (why === "cancelled_teacher") late = false;
    tabs(rowWhy, OUTCOME_WHY, why, (v) => { why = v; if (v === "no_show") late = true; });
    secAttest.hidden = why !== "sick";
    tabs(rowAttest, [[true, "📄 Liegt vor"], [false, "Fehlt (noch)"]], attest, (v) => { attest = v; if (!v) late = true; });
    secLate.hidden = why === "cancelled_teacher" || (why === "sick" && attest);
    tabs(rowLate, [[true, "Ja – Fehlstunde"], [false, "Nein – keine Fehlstunde"]], late, (v) => { late = v; });
    result.replaceChildren(el("b", {}, "Ergebnis: "), outcomeSummary({ ...b, status: why, late_cancel: late, sick_paid: why === "sick" && attest && sickPayOn() }) || "–");
  }
  paint();
  const save = el("button", { class: "btn ok" }, "💾 Speichern");
  save.onclick = () => busy(save, async () => {
    const reason = (b.cancel_reason || "").trim();
    const patch = { status: why, late_cancel: why === "cancelled_teacher" ? false : late, sick_paid: why === "sick" && attest && sickPayOn(),
      cancel_reason: why === "sick" ? (/^krank/i.test(reason) ? reason : reason ? `Krank (${reason})` : "Krank") : reason || null };
    let { error } = await sb.from("bookings").update({ ...patch, answer_seen: true }).eq("id", b.id);
    if (error && /answer_seen/.test(error.message || "")) ({ error } = await sb.from("bookings").update(patch).eq("id", b.id));
    if (error) throw error;
    closeModal(); toast("Gespeichert: " + outcomeSummary({ ...b, ...patch })); after && after();
  });
  openModal("✏️ Ausfall ändern",
    el("p", {}, `${fullName(b.profiles || {})}${b.slots ? ` · ${fmtDate(b.slots.starts_at)}, ${fmtTime(b.slots.starts_at)} Uhr` : ""}`),
    b.cancel_reason ? el("div", { class: "note" }, "Grund laut Eintrag: ", b.cancel_reason) : null,
    el("label", {}, "1. Warum ist die Fahrstunde ausgefallen?"), rowWhy, secAttest, secLate, result,
    el("p", { class: "small muted" }, "Der/die Schüler/in bekommt dabei keine Mitteilung."),
    el("div", { class: "actions" }, save, el("button", { class: "btn ghost", onclick: closeModal }, "Abbrechen")));
}
// Kurzer Stand + ein Knopf „✏️ Ausfall ändern“ (Liste der Fahrstunden, Termin-Fenster, Zu erledigen)
function lateFix(b, after) {
  if (!NOT_HELD_ICON[b.status]) return null;
  const btn = el("button", { class: "btn small", onclick: (e) => { e && e.stopPropagation(); openOutcome(b, after); } }, "✏️ Ausfall ändern");
  return el("span", { class: "done-row late-fix", style: "margin:6px 0 0;flex-wrap:wrap" }, btn);
}
// Schüler wünscht eine andere Zeit, Fahrlehrer schlägt seinerseits eine Uhrzeit vor – der Schüler muss zusagen
function openCounterOffer(b, slot, preset = null) {
  const origStart = slot.starts_at;   // falls der Schüler ablehnt, zurück zu dieser Zeit
  const date = el("input", { type: "date", value: dateInput(preset || slot.starts_at) });
  const time = el("input", { type: "time", value: timeInput(preset || b.wish_start || slot.starts_at), step: 300 });
  const reply = replyChips(el("textarea", { maxlength: 1000, placeholder: "z. B. 10:30 Uhr würde bei mir passen." }, b.admin_reply || ""));
  const btn = el("button", { class: "btn ok" }, "📨 Gegenangebot senden");
  btn.onclick = () => busy(btn, async () => {
    const chosen = fromInputs(date.value, time.value);
    if (isNaN(chosen)) throw new Error("Bitte Datum und Uhrzeit angeben");
    if (chosen.getTime() <= Date.now()) throw new Error("Die Uhrzeit liegt in der Vergangenheit");
    const note = reply.value.trim();
    const moved = await askShiftSlots({ slotId: slot.id, name: fullName(b.profiles), oldStart: slot.starts_at, oldDur: slot.duration_min, newStart: chosen, newDur: slot.duration_min, verb: "senden" });
    if (moved === false) return;
    const { error: e1 } = await sb.from("slots").update({ starts_at: chosen.toISOString() }).eq("id", slot.id);
    if (e1) throw e1;
    const { error: e2 } = await sb.from("bookings").update({ status: "offered", counter_from: origStart, admin_reply: note || null }).eq("id", b.id);
    if (e2) {
      await sb.from("slots").update({ starts_at: origStart }).eq("id", slot.id);
      throw e2;
    }
    pushNotify("booking", b.id, "offered");
    notifyStep("Gegenangebot gesendet" + movedText(moved), b.profiles && b.profiles.phone,
      waTextForStudent("offered", b.profiles, { ...slot, starts_at: chosen.toISOString() }, note, meetingOf(b.meeting_point ? b : slot)));
  });
  openModal(`⏱ Gegenangebot an ${fullName(b.profiles)}`,
    el("p", {}, `Angelegt: ${fmtTime(slot.starts_at)} Uhr`, b.wish_start ? ` · Wunsch: ${fmtTime(b.wish_start)} Uhr` : ""),
    el("div", { class: "row" }, el("div", {}, el("label", {}, "Datum"), date), el("div", {}, el("label", {}, "Dein Vorschlag"), time)),
    el("label", {}, "Nachricht an den/die Schüler/in (optional)"), reply,
    el("p", { class: "muted small" }, "Der/die Schüler/in muss in der App zusagen. Bis dahin ist der Termin für ihn reserviert. Lehnt er ab, wird der Termin wieder frei und steht wieder zur angelegten Zeit im Kalender."),
    el("div", { class: "actions" }, btn, el("button", { class: "btn ghost", onclick: closeModal }, "Abbrechen")));
}
// Schnell: Bestätigte Fahrstunde verschieben/ändern anfragen – der/die Schüler/in muss in der App zusagen
async function openChangeRequest(slotId) {
  const { data: slot, error } = await sb.from("slots")
    .select("id,starts_at,duration_min,meeting_point,bookings(id,status,actual_minutes,meeting_point,change_start,change_dur,change_meeting,student_id,profiles(first_name,last_name,phone))")
    .eq("id", slotId).single();
  if (error) return fail(error);
  const b = (slot.bookings || []).find((x) => x.status === "confirmed" && x.actual_minutes === null);
  if (!b || new Date(slot.starts_at).getTime() <= Date.now()) return toast("Diese Fahrstunde kann nicht mehr verschoben werden.", true);
  const date = el("input", { type: "date", value: dateInput(slot.starts_at) });
  const time = el("input", { type: "time", value: timeInput(slot.starts_at), step: 300 });
  const dur = durationControl(slot.duration_min);
  const curMeet = b.meeting_point || slot.meeting_point || null;
  const meet = meetingPicker(curMeet);
  const note = replyChips(el("textarea", { maxlength: 1000, rows: 2, placeholder: "z. B. Ich schaffe es erst 30 Minuten später – passt das?" }));
  const send = el("button", { class: "btn ok" }, "📨 Verschiebung anfragen");
  send.onclick = () => busy(send, async () => {
    const chosen = fromInputs(date.value, time.value);
    if (isNaN(chosen)) throw new Error("Ungültiges Datum/Uhrzeit");
    if (chosen.getTime() <= Date.now()) throw new Error("Die neue Zeit liegt in der Vergangenheit");
    const sameTime = Math.round(chosen.getTime() / 60000) === Math.round(new Date(slot.starts_at).getTime() / 60000) && dur.value === slot.duration_min;
    const normMeet = (v) => (!v || v === state.settings.meeting_point ? null : v);   // „Standard“ = gleicher Treffpunkt
    const meetChanged = normMeet(meet.value()) !== normMeet(curMeet);
    if (sameTime && !meetChanged) throw new Error("Bitte eine neue Uhrzeit, Dauer oder einen anderen Treffpunkt wählen.");
    const endMs = chosen.getTime() + dur.value * 60000;
    const { data: near, error: en } = await sb.from("slots").select("id,starts_at,duration_min,bookings(status)")
      .gte("starts_at", new Date(chosen.getTime() - 12 * 3600000).toISOString()).lt("starts_at", new Date(endMs).toISOString()).neq("id", slot.id);
    if (en) throw en;
    const clash = (near || []).some((q) => (q.bookings || []).some((x) => ["requested", "confirmed", "offered"].includes(x.status))
      && new Date(q.starts_at).getTime() < endMs && new Date(q.starts_at).getTime() + q.duration_min * 60000 > chosen.getTime());
    if (clash) throw new Error("Zu dieser Zeit ist schon eine andere Fahrstunde eingetragen.");
    const newMeet = meetChanged ? (await meet.commit(), meet.value() || "") : null;
    const text = note.value.trim();
    const { error: e2 } = await sb.from("bookings").update({ change_start: chosen.toISOString(), change_dur: dur.value, change_meeting: newMeet, change_note: text || null, decided_at: new Date().toISOString() }).eq("id", b.id);
    if (e2) throw e2;
    pushNotify("booking", b.id, "change");
    notifyStep("Verschiebung angefragt – der/die Schüler/in muss zusagen", b.profiles && b.profiles.phone,
      waTextChange(b.profiles, slot.starts_at, chosen.toISOString(), dur.value, [newMeet ? `📍 Neuer Treffpunkt: ${newMeet}` : "", text].filter(Boolean).join("\n")));
  });
  // Schnellwahl: um x Minuten verschieben
  const shift = (m) => el("button", { type: "button", class: "btn small ghost", onclick: () => {
    const d = new Date(new Date(slot.starts_at).getTime() + m * 60000); date.value = dateInput(d); time.value = timeInput(d);
    time.dispatchEvent(new Event("input", { bubbles: true }));
  } }, (m > 0 ? "+" : "−") + Math.abs(m) + " Min.");
  openModal(`🔁 Verschieben · ${fullName(b.profiles || {})}`,
    el("p", { class: "small", style: "margin:0 0 8px" }, "Jetzt: ", el("b", {}, `${fmtDate(slot.starts_at)}, ${fmtRange(slot.starts_at, slot.duration_min)} Uhr`)),
    b.change_start ? el("div", { class: "notice wish" }, `⏳ Es wartet schon eine Anfrage: ${fmtDate(b.change_start)}, ${fmtTime(b.change_start)} Uhr. Eine neue ersetzt sie.`) : null,
    el("label", {}, "Schnell verschieben"),
    el("div", { class: "done-row", style: "margin:0 0 6px" }, [-60, -30, -15, 15, 30, 60].map(shift)),
    el("div", { class: "row" }, el("div", {}, el("label", {}, "Datum"), date), el("div", {}, el("label", {}, "Beginn"), time)),
    el("label", {}, "Dauer"), dur.node, meet.node,
    el("label", {}, "Nachricht an den/die Schüler/in (optional)"), note,
    el("p", { class: "muted small" }, "Der/die Schüler/in bekommt eine Mitteilung und muss in der App zusagen. Bis dahin bleibt die Fahrstunde zur bisherigen Zeit."),
    el("div", { class: "actions" }, send, el("button", { class: "btn ghost", onclick: closeModal }, "Abbrechen")));
}
const movedText = (n) => (n ? ` · ${n} ${n === 1 ? "freier Termin" : "freie Termine"} verschoben` : "");

// ① ② ③ … – Reihenfolge der Anfragen
const NUM_CIRCLE = ["①", "②", "③", "④", "⑤", "⑥", "⑦"];
const queueNum = (i) => NUM_CIRCLE[i] || `${i + 1}.`;
const fmtAsked = (iso) => `angefragt ${fmtDay(iso)}, ${fmtTime(iso)} Uhr`;
const REJECT_CHIPS = ["Da habe ich leider schon einen anderen Termin.", "Ich fahre an dem Tag nicht.", "Der Termin ist schon an jemand anderen vergeben.", "Bitte frag einen anderen Termin an.", "Du hast diese Woche schon genug Fahrstunden.", "Vor der Prüfung haben andere Vorrang."];
const reasonChips = (ta) => el("div", { class: "reply-chips" }, REJECT_CHIPS.map((c) => el("button", { type: "button", class: "chip", onclick: () => {
  ta.value = (ta.value.trim() ? ta.value.trim() + " " : "") + c; ta.focus(); } }, c)));

// Anfrage ablehnen – Grund optional; sieht der/die Schüler/in in der App, in der Mitteilung und in der WhatsApp-Nachricht
// queue = Wartende (Platz 2, 3 …) – die/der Erste rückt danach automatisch nach
function openRejectRequest(b, slot, preset = "", queue = []) {
  const why = el("textarea", { maxlength: 1000, rows: 3, placeholder: "Optional, z. B. „Da habe ich leider schon einen anderen Termin.“" }, preset || "");
  const next = queue[0];
  const btn = el("button", { class: "btn danger" }, "✗ Anfrage ablehnen");
  btn.onclick = () => busy(btn, async () => {
    const reason = why.value.trim();
    const { error } = await sb.from("bookings").update({ status: "rejected", admin_reply: reason || null, decided_at: new Date().toISOString() }).eq("id", b.id);
    if (error) throw error;
    pushNotify("booking", b.id, "rejected");
    notifyStep(next ? `Anfrage abgelehnt – ${fullName(next.profiles)} ist jetzt auf Platz 1` : "Anfrage abgelehnt – Termin ist wieder frei",
      b.profiles && b.profiles.phone, waTextForStudent("rejected", b.profiles, slot, reason));
  });
  openModal("Anfrage ablehnen",
    el("p", {}, el("b", {}, fullName(b.profiles)), el("br"), `${fmtDate(slot.starts_at)}, ${fmtRange(slot.starts_at, slot.duration_min)}`),
    el("label", {}, "Grund / Erklärung für den/die Schüler/in (optional)"), why, reasonChips(why),
    el("p", { class: "muted small", style: "margin:4px 0 0" }, "Kein Muss. Der/die Schüler/in sieht den Text in der App unter „Meine Fahrstunden“ und in der Mitteilung."),
    next ? el("div", { class: "notice wish" }, el("b", {}, "⬆️ Danach: "), `${fullName(next.profiles)} (${fmtAsked(next.created_at)}) rückt automatisch auf Platz 1 und bekommt eine Mitteilung. Du bestätigst dann wie gewohnt.`) : null,
    el("div", { class: "actions" }, btn, el("button", { class: "btn ghost", onclick: closeModal }, "Abbrechen")));
}

// Termin direkt einer/einem Wartenden geben: erste Anfrage wird abgelehnt (Grund optional), diese/r wird bestätigt
function openGiveToQueued(q, first, slot) {
  const why = el("textarea", { maxlength: 1000, rows: 2, placeholder: "Optional, z. B. „Vor der Prüfung haben andere Vorrang.“" });
  const btn = el("button", { class: "btn ok" }, `✓ ${fullName(q.profiles)} bestätigen`);
  btn.onclick = () => busy(btn, async () => {
    const reason = why.value.trim();
    const { data: oldId, error } = await sb.rpc("give_to_queued", { p_booking: q.id, p_reason: reason || null });
    if (error) throw error;
    pushNotify("booking", q.id, "confirmed");
    if (oldId) pushNotify("booking", oldId, "rejected");
    notifyStep(`Fahrstunde für ${fullName(q.profiles)} bestätigt`, q.profiles && q.profiles.phone, waTextForStudent("confirmed", q.profiles, slot, "", meetingOf({ meeting_point: slot.meeting_point })),
      "den/die Schüler/in",
      first && first.profiles && first.profiles.phone ? waButton(first.profiles.phone, waTextForStudent("rejected", first.profiles, slot, reason), `💬 ${fullName(first.profiles)} die Absage schicken`) : null);
  });
  openModal("Termin stattdessen vergeben?",
    el("p", {}, `${fmtDate(slot.starts_at)}, ${fmtRange(slot.starts_at, slot.duration_min)}`),
    el("div", { class: "notice" }, el("b", {}, `${fullName(q.profiles)}`), " bekommt den Termin (bestätigt).",
      first ? [el("br"), el("b", {}, fullName(first.profiles)), ` hat zuerst angefragt (${fmtAsked(first.created_at)}) und bekommt eine Absage.`] : null,
      " Alle anderen Wartenden bekommen ebenfalls eine Absage."),
    first ? [el("label", {}, `Grund für ${fullName(first.profiles)} (optional)`), why, reasonChips(why)] : null,
    el("div", { class: "actions" }, btn, el("button", { class: "btn ghost", onclick: closeModal }, "Abbrechen")));
}

async function openAdminSlot(slotId) {
  const { data: slot, error } = await sb.from("slots")
    .select("id,starts_at,duration_min,meeting_point,note,original_start,release_at,bookings(id,status,student_id,student_note,admin_reply,meeting_point,actual_minutes,cancel_reason,late_cancel,lesson_type,change_meeting,wish_start,wish_meeting,counter_from,change_start,change_dur,change_note,no_pay,teacher_note,booked_on,created_at,decided_at,late_student,late_teacher,late_student_seen,late_teacher_seen,student_feedback,lesson_topics,profiles(first_name,last_name,license_class,needs_glasses,is_conversion,phone))")
    .eq("id", slotId).single();
  if (error) return fail(error);

  const b = activeBooking(slot);
  const history = (slot.bookings || []).filter((x) => x !== b && x.status !== "queued").sort((x, y) => x.created_at.localeCompare(y.created_at));
  // Weitere Anfragen auf Platz 2, 3 … – in der Reihenfolge, in der angefragt wurde
  const queue = (slot.bookings || []).filter((x) => x.status === "queued").sort((x, y) => x.created_at.localeCompare(y.created_at));

  const date = el("input", { type: "date", value: dateInput(slot.starts_at) });
  const time = el("input", { type: "time", value: timeInput(slot.starts_at), step: 300 });
  const dur = durationControl(slot.duration_min);
  const slotMeet = (b0) => (b0 && b0.meeting_point) || slot.meeting_point || null;
  // Anfrage mit Wunsch-Treffpunkt: vorausgewählt – anderen wählen = Gegenvorschlag (Begründung unten im Hinweis)
  const meet = meetingPicker(b && b.status === "requested" && b.wish_meeting ? b.wish_meeting : slotMeet(activeBooking(slot)));
  const noteIn = el("input", { maxlength: 200, value: slot.note || "", placeholder: "z. B. Fahrstunde endet in Geisweid (danach Theorie)" });
  const timeFields = el("div", {},
    el("div", { class: "row" },
      el("div", {}, el("label", {}, "Datum"), date),
      el("div", {}, el("label", {}, "Beginn"), time)),
    el("label", {}, "Dauer"), dur.node, meet.node,
    el("label", {}, "📝 Hinweis zum Termin (sehen auch Schüler/innen)"), noteIn);
  // Hinweis allein geändert → gleich speichern (ohne Zusage, ohne Zeitänderung)
  noteIn.addEventListener("change", async () => {
    const v = noteIn.value.trim() || null;
    if (v === (slot.note || null)) return;
    const { error } = await sb.from("slots").update({ note: v }).eq("id", slot.id);
    if (error) return fail(error);
    slot.note = v; state.renderOnClose = true; toast(v ? "📝 Hinweis gespeichert." : "Hinweis entfernt.");
  });

  const timeChanged = () => fromInputs(date.value, time.value).getTime() !== new Date(slot.starts_at).getTime() || dur.value !== slot.duration_min
    || meet.value() !== slotMeet(activeBooking(slot));
  // Speichert Zeit, Dauer und Treffpunkt des Termins
  async function saveTime() {
    if (!timeChanged()) return;
    let start = fromInputs(date.value, time.value);
    if (isNaN(start)) throw new Error("Ungültiges Datum/Uhrzeit");
    // Keine Überschneidung: Vorschlag (nachrücken / kürzen) übernehmen oder abbrechen
    if (start.getTime() !== new Date(slot.starts_at).getTime() || dur.value !== slot.duration_min) {
      const at = await avoidOverlapOne(start, dur, slot.id, date, time);
      if (!at) throw new Error("Nicht gespeichert – bitte eine Zeit ohne Überschneidung wählen.");
      start = at;
    }
    await meet.commit();
    // Freier Termin von Hand verschoben: die neue Zeit gilt als die normale (bei gebuchten merkt sich die Datenbank die erste Zeit)
    const handMoved = !activeBooking(slot) && start.getTime() !== new Date(slot.starts_at).getTime() ? { original_start: null } : {};
    const { error } = await sb.from("slots").update({ starts_at: start.toISOString(), duration_min: dur.value, meeting_point: meet.value(), ...handMoved }).eq("id", slot.id);
    if (error) throw error;
    const b0 = activeBooking(slot);
    if (b0 && b0.meeting_point) await sb.from("bookings").update({ meeting_point: null }).eq("id", b0.id);  // alter Einzel-Eintrag
  }
  const done = (msg) => { toast(msg); closeModal(); render(); };

  // Frühere Anfragen / Absagen kompakt: wer, was (krank, abgesagt, Fehlstunde …), Grund, Korrektur-Knöpfe
  const historyCard = history.length ? el("div", { class: "hist-card" },
    el("div", { class: "hist-title" }, "🕘 Vorher zu diesem Termin"),
    history.slice().reverse().map((h) => {
      // Versehentlich als „nicht gefahren“ markiert? Solange der Termin frei ist, lässt es sich zurücknehmen.
      const undo = NOT_HELD_ICON[h.status] && !b ? el("button", { class: "btn small ghost" }, "↩️ Rückgängig") : null;
      if (undo) undo.onclick = () => busy(undo, async () => {
        const { error } = await sb.from("bookings").update({ status: "confirmed", cancel_reason: null, late_cancel: false }).eq("id", h.id);
        if (error) throw error;
        done("Zurückgenommen – Fahrstunde ist wieder bestätigt.");
      });
      const fix = lateFix({ ...h, slots: slot }, () => { closeModal(); render(); });
      return el("div", { class: "hist-item" },
        el("div", { class: "hist-line" },
          el("span", { class: "hist-ic" }, NOT_HELD_ICON[h.status] || "•"),
          el("b", {}, fullName(h.profiles)),
          el("span", { class: "hist-chip " + h.status }, STATUS_TEXT[h.status]),
          NOT_HELD_ICON[h.status] && h.status !== "cancelled_teacher"
            ? el("span", { class: "hist-chip " + (h.late_cancel ? "late" : "ok") }, h.late_cancel ? "Fehlstunde – kostenpflichtig" : "keine Fehlstunde") : null),
        h.cancel_reason ? el("div", { class: "hist-reason" }, "Grund: ", h.cancel_reason) : null,
        fix || undo ? el("div", { class: "hist-btns" }, fix ? [...fix.childNodes] : null, undo) : null);
    })) : null;

  const parts = [];
  if (!b) {
    const save = el("button", { class: "btn" }, "Speichern");
    save.onclick = () => busy(save, async () => { await saveTime(); done("Gespeichert."); });
    const del = el("button", { class: "btn danger" }, "Termin löschen");
    del.onclick = () => busy(del, async () => {
      const last = (slot.bookings || []).slice().sort((x, y) => x.created_at.localeCompare(y.created_at)).pop();
      if (await deleteLessonSlot(slot, last)) { closeModal(); render(); }
    });
    // Schüler auf diesen freien Termin aufmerksam machen (nur wenn in den Einstellungen eingeschaltet)
    if (state.settings.notify_button && new Date(slot.starts_at).getTime() > Date.now()) {
      const nudge = el("button", { class: "btn nudge-btn" }, el("span", { class: "nudge-ic" }, "📣"), el("span", {}, el("b", {}, "Schüler/innen hinweisen"), el("small", {}, "Alle aktiven Schüler/innen bekommen: „Noch frei …“")));
      nudge.onclick = () => busy(nudge, async () => {
        const { data, error } = await sb.functions.invoke("notify", { body: { kind: "slots_remind", ids: [slot.id] } });
        if (error) throw error;
        toast(data && data.sent ? `Mitteilung an ${data.sent} Gerät${data.sent === 1 ? "" : "e"} gesendet.` : "Gesendet – aber kein/e Schüler/in hat Mitteilungen eingeschaltet.");
      });
      parts.push(el("div", { class: "actions", style: "margin:0 0 10px" }, nudge));
    }
    // 🕒 Noch nicht freigegeben: jetzt freigeben oder Zeitpunkt ändern
    if (relPending(slot) && new Date(slot.starts_at).getTime() > Date.now()) {
      const relNow = el("button", { class: "btn small ok" }, "⚡ Jetzt freigeben");
      relNow.onclick = () => busy(relNow, async () => { await saveTime(); if (await setRelease([slot.id], "now")) { closeModal(); render(); } });
      const relAt = el("button", { class: "btn small" }, relHeld(slot) ? "🕒 Zeitpunkt einstellen" : "🕒 Zeitpunkt ändern");
      relAt.onclick = () => busy(relAt, async () => {
        const r = await pickRelease({ title: "🕒 Diesen Termin freigeben", allowNow: false, allowHold: !relHeld(slot) });
        if (!r) return;
        await saveTime();
        if (await setRelease([slot.id], r)) { closeModal(); render(); }
      });
      parts.push(el("div", { class: "notice rel-notice" }, el("b", {}, "🕒 Geplant – " + (relHeld(slot) ? "noch nicht freigegeben" : `wird am ${fmtDay(slot.release_at)} um ${fmtTime(slot.release_at)} Uhr freigegeben`)),
        el("div", { class: "small" }, "Bis dahin sieht ihn nur du – Zeit, Dauer und Treffpunkt kannst du noch ändern."),
        el("div", { class: "actions", style: "margin:6px 0 0" }, relNow, relAt)));
    }
    const bookForm = await bookForStudentForm(slot, saveTime, () => meet.value());
    if (historyCard) {
      // Nach Absage/Krankmeldung: oben was war, direkt darunter neu vergeben – Zeit ändern/löschen weiter unten
      const h3 = bookForm.querySelector && bookForm.querySelector("h3"); if (h3) h3.textContent = "🔁 Termin neu vergeben";
      parts.unshift(historyCard, el("div", { class: "rebook-sec" }, bookForm));
      parts.push(el("hr"), el("p", {}, el("span", { class: "badge confirmed", style: "background:var(--free-bg);color:var(--free-fg);border-color:var(--free-bd)" }, "Frei")),
        timeFields, el("div", { class: "actions" }, save, del));
    } else {
      parts.push(el("p", {}, el("span", { class: "badge confirmed", style: "background:var(--free-bg);color:var(--free-fg);border-color:var(--free-bd)" }, relPending(slot) ? "🕒 Geplant" : "Frei")),
        timeFields, el("div", { class: "actions" }, save, del), el("hr"), bookForm);
    }
  } else {
    const reply = replyChips(el("textarea", { maxlength: 1000, placeholder: "z. B. Bitte Ausweis und Brille mitbringen." }, b.admin_reply || ""));
    parts.push(
      el("p", {}, el("button", { type: "button", class: "name-link", onclick: () => openStudentById(b.student_id) }, el("b", {}, fullName(b.profiles))), " ",
        el("span", { class: "badge " + b.status }, STATUS_TEXT[b.status]), " ", studentTags(b.profiles), " ",
        el("button", { class: "btn small ghost", onclick: () => openStudentById(b.student_id) }, "👤 Schüler-Infos"), " ",
        callButton(b.profiles && b.profiles.phone)),
      b.student_note ? el("div", { class: "note" }, "Nachricht vom Schüler: ", b.student_note) : el("p", { class: "muted small" }, "Keine Nachricht vom Schüler."),
      b.status === "confirmed" && b.actual_minutes === null && b.late_student ? el("div", { class: "notice wish" }, `⏰ ${fullName(b.profiles)} kommt ca. ${b.late_student} Min. später. `, lateAckBtn(b, "teacher")) : null,
      reflectionNote(b),
      (b.lesson_topics || []).length ? el("div", { class: "note topics-note" }, topicIcons(b.lesson_topics), " ", topicsText(b.lesson_topics).join(" · ")) : null,
      lastReviewNote(b),
      feat("late") && b.status === "confirmed" && b.actual_minutes === null && lateWindowT(slot.starts_at, slot.duration_min)
        ? el("div", { class: "actions", style: "margin-top:0" }, el("button", { class: "btn small ghost", onclick: () => openLate(b, slot.starts_at, "teacher") }, b.late_teacher ? `⏰ Du kommst ${b.late_teacher} Min. später – ändern` : "⏰ Ich verspäte mich"), lateSeenTag(b, "teacher")) : null,
    );
    // 📝 Private Notiz – bei jeder Fahrstunde (angefragt, angeboten, bestätigt, gefahren); nur für dich
    if (feat("notes")) {
      const nt = el("textarea", { maxlength: 1000, rows: 3, placeholder: "z. B. Abholung an der Schule, Kupplung üben, Mutter zahlt bar …" }, b.teacher_note || "");
      // Notiz wird automatisch gespeichert: beim Verlassen des Feldes, beim Schließen des Fensters oder über den Knopf
      const saveNote = async (quiet) => {
        const v = nt.value.trim() || null;
        if (v === (b.teacher_note || null)) return false;
        const { error } = await sb.from("bookings").update({ teacher_note: v }).eq("id", b.id);
        if (error) throw error;
        b.teacher_note = v; state.renderOnClose = true;
        if (!quiet) toast(v ? "Notiz gespeichert." : "Notiz gelöscht.");
        return true;
      };
      const ns = el("button", { class: "btn small" }, "💾 Notiz speichern");
      ns.onclick = () => busy(ns, () => saveNote(false).then(() => { if (!nt.value.trim()) toast("Notiz gelöscht."); }));
      const del = el("button", { class: "btn small ghost danger-text" }, "🗑 Notiz löschen");
      del.onclick = () => busy(del, async () => { nt.value = ""; await saveNote(true); toast("Notiz gelöscht."); });
      nt.addEventListener("change", () => saveNote(false).catch(fail));
      modal.addEventListener("close", () => { saveNote(true).then((ch) => { if (ch) { state.renderOnClose = false; render(); } }).catch(() => {}); }, { once: true });
      parts.push(el("div", { class: "note-sec" }, el("b", {}, "📝 Notiz (nur für dich)"), nt,
        el("div", { class: "actions", style: "margin:6px 0 0" }, ns, b.teacher_note ? del : null),
        el("div", { class: "small muted", style: "margin-top:4px" }, "Wird automatisch gespeichert.")));
    }

    // Wunschzeit: per Tipp in das Uhrzeit-Feld übernehmen (vorbelegt) – „Bestätigen“ speichert dann die neue Zeit
    if (b.status === "requested" && b.wish_meeting) {
      parts.push(el("div", { class: "notice wish" }, el("b", {}, "📍 Wunsch-Treffpunkt: "), b.wish_meeting,
        el("div", { class: "small" }, "Ist unten schon ausgewählt. Passt er nicht, wähle einen anderen Treffpunkt und schreib ggf. im Hinweis kurz, warum.")));
    }
    if (b.status === "requested" && b.wish_start) {
      const pick = (iso) => () => { date.value = dateInput(iso); time.value = timeInput(iso); };
      pick(b.wish_start)();
      parts.push(wishNote(b.wish_start, slot.starts_at,
        el("div", { class: "done-row", style: "margin:6px 0 0" },
          el("button", { class: "btn small", onclick: pick(b.wish_start) }, `Wunschzeit ${fmtTime(b.wish_start)}`),
          el("button", { class: "btn small ghost", onclick: pick(slot.starts_at) }, `Wie angelegt ${fmtTime(slot.starts_at)}`)),
        el("div", { class: "small muted" }, "Die Wunschzeit ist unten schon eingetragen. „✓ Bestätigen“ übernimmt die Uhrzeit, die im Feld steht.")));
    }
    // Eigener Abschnitt: Verschiebung bei der/dem Schüler/in anfragen
    if (b.status === "confirmed" && b.actual_minutes === null && new Date(slot.starts_at).getTime() > Date.now()) {
      parts.push(el("div", { class: "move-sec" },
        el("h3", {}, "🔁 Verschieben oder ändern"),
        el("p", { class: "muted small", style: "margin:0 0 8px" }, "Neue Uhrzeit, Dauer oder Treffpunkt vorschlagen – der/die Schüler/in muss in der App zusagen."),
        el("button", { class: "btn ok", onclick: () => openChangeRequest(slot.id) }, "📨 Verschiebung anfragen")));
    }
    if (b.status === "confirmed") {
      // Zählt für den Lohn – jederzeit änderbar
      const pn = payNoteFields(!b.no_pay, "", true);
      const pnSave = el("button", { class: "btn small" }, "Speichern");
      pnSave.onclick = () => busy(pnSave, async () => {
        const { error } = await sb.from("bookings").update({ no_pay: pn.noPay() }).eq("id", b.id);
        if (error) throw error;
        toast(pn.noPay() ? "Gespeichert – unbezahlt." : "Gespeichert – bezahlt.");
      });
      // 📅 Im Fahrschulsystem an einem anderen Tag eingetragen (z. B. gefahren 14.01., aufgeschrieben 10.01.)
      const bo = el("input", { type: "date", value: b.booked_on || "" });
      const boSave = el("button", { class: "btn small" }, "Speichern");
      boSave.onclick = () => busy(boSave, async () => {
        const v = bo.value && bo.value !== dateInput(slot.starts_at) ? bo.value : null;
        const { error } = await sb.from("bookings").update({ booked_on: v }).eq("id", b.id);
        if (error) throw new Error(/booked_on/.test(error.message || "") ? "Dafür muss erst das neue SQL in Supabase laufen." : error.message);
        b.booked_on = v; state.renderOnClose = true;
        toast(v ? `Verlegt auf ${fmtDayStr(v)} – lila markiert mit dem ursprünglichen Fahrtag.` : "Zurück auf den ursprünglichen Fahrtag.");
      });
      const boClear = el("button", { class: "btn small ghost", onclick: () => { bo.value = ""; boSave.click(); } }, "Zurück auf den Fahrtag");
      const bookedBox = el("details", { class: "fold moved-box", open: !!b.booked_on },
        el("summary", {}, b.booked_on ? `📅 Verlegt auf ${fmtDayStr(b.booked_on)} (im System eingetragen)` : "📅 Auf einen anderen Tag legen (im System eintragen)"),
        el("p", { class: "muted small", style: "margin:4px 0" }, `Ursprünglich gefahren am ${fmtDate(slot.starts_at)}, ${fmtTime(slot.starts_at)} Uhr. Wähle den Tag, an dem du sie im Fahrschulsystem einträgst – im Kalender, in Heute und in der Kontrolle steht sie dann dort, lila markiert mit dem ursprünglichen Fahrtag.`),
        el("div", { class: "done-row" }, bo, boSave, b.booked_on ? boClear : null));
      // gut sichtbar oben: direkt unter der Notiz
      const ni = parts.findIndex((x) => x && x.classList && x.classList.contains("note-sec"));
      if (feat("moved") || b.booked_on) parts.splice(ni >= 0 ? ni + 1 : 2, 0, bookedBox);
      parts.push(el("hr"), doneControls(slot, b, done),
        el("details", { class: "fold", open: !!b.no_pay }, el("summary", {}, b.no_pay ? "💸 Unbezahlt" : "💶 Bezahlt / unbezahlt"),
          pn.node, el("div", { class: "actions", style: "margin:6px 0 0" }, pnSave)),
        el("hr"), el("h3", {}, "Termin & Hinweis"));
    }
    parts.push(
      timeFields,
      el("label", {}, "Deine Antwort / Hinweis an den/die Schüler/in"), reply,
    );

    if (b.status === "offered") {
      const remind = waButton(b.profiles && b.profiles.phone, waTextForStudent("offered", b.profiles, slot, reply.value.trim(), meetingOf({ meeting_point: meet.value() })), "💬 Erinnern per WhatsApp");
      const withdraw = el("button", { class: "btn danger" }, "Angebot zurückziehen");
      withdraw.onclick = () => busy(withdraw, async () => {
        if (!confirm("Angebot zurückziehen? Der Termin wird wieder frei.")) return;
        const { error } = await sb.from("bookings").delete().eq("id", b.id);
        if (error) throw error;
        if (b.counter_from) await sb.from("slots").update({ starts_at: b.counter_from }).eq("id", slot.id);  // Gegenangebot: zurück zur angelegten Zeit
        done("Angebot zurückgezogen – Termin ist wieder frei.");
      });
      // Zeit oder Dauer ändern: Das Angebot geht neu an den Schüler (er muss weiterhin zusagen)
      const reoffer = el("button", { class: "btn ok", hidden: true }, "📨 Geändertes Angebot senden");
      const syncRe = () => (reoffer.hidden = Math.round(fromInputs(date.value, time.value).getTime() / 60000) === Math.round(new Date(slot.starts_at).getTime() / 60000) && dur.value === slot.duration_min);
      [date, time].forEach((i) => i.addEventListener("input", syncRe)); dur.input.addEventListener("input", syncRe);
      reoffer.onclick = () => busy(reoffer, async () => {
        const chosen = fromInputs(date.value, time.value);
        if (isNaN(chosen)) throw new Error("Ungültiges Datum/Uhrzeit");
        if (chosen.getTime() <= Date.now()) throw new Error("Die neue Zeit liegt in der Vergangenheit");
        const moved = await askShiftSlots({ slotId: slot.id, name: fullName(b.profiles), oldStart: slot.starts_at, oldDur: slot.duration_min, newStart: chosen, newDur: dur.value, verb: "senden" });
        if (moved === false) return;
        await saveTime();
        const note = reply.value.trim();
        const { error } = await sb.from("bookings").update({ admin_reply: note || null }).eq("id", b.id);
        if (error) throw error;
        pushNotify("booking", b.id, "offered");
        notifyStep("Geändertes Angebot gesendet" + movedText(moved), b.profiles && b.profiles.phone,
          waTextForStudent("offered", b.profiles, { starts_at: chosen.toISOString(), duration_min: dur.value }, note, meetingOf({ meeting_point: meet.value() })));
      });
      parts.push(el("div", { class: "notice" }, "Der/die Schüler/in muss in der App zusagen oder absagen. Änderst du oben Zeit oder Dauer, bekommt er das Angebot neu."), el("div", { class: "actions" }, reoffer, remind, withdraw));
    } else if (b.status === "requested") {
      const ok = el("button", { class: "btn ok" }, "✓ Bestätigen");
      // App-Schüler: Eine Uhrzeit, die weder angelegt noch gewünscht war, geht als Gegenangebot raus (er muss zusagen)
      const minOf = (v) => Math.round(new Date(v).getTime() / 60000);   // auf die Minute genau vergleichen
      const otherTime = () => { const t = minOf(fromInputs(date.value, time.value)); return t !== minOf(slot.starts_at) && (!b.wish_start || t !== minOf(b.wish_start)); };
      const syncOk = () => (ok.textContent = otherTime() ? "📨 Als Gegenangebot senden" : "✓ Bestätigen");
      [date, time].forEach((i) => i.addEventListener("input", syncOk)); syncOk();
      ok.onclick = () => busy(ok, async () => {
        const chosen = fromInputs(date.value, time.value);
        if (isNaN(chosen)) throw new Error("Ungültiges Datum/Uhrzeit");
        if (otherTime()) return openCounterOffer(b, slot, chosen);
        const noteText = reply.value.trim(), chosenDur = dur.value;
        const moved = await askShiftSlots({ slotId: slot.id, name: fullName(b.profiles), oldStart: slot.starts_at, oldDur: slot.duration_min, newStart: chosen, newDur: chosenDur });
        if (moved === false) return;
        await saveTime();
        const { error } = await sb.from("bookings").update({ status: "confirmed", admin_reply: noteText || null, decided_at: new Date().toISOString() }).eq("id", b.id);
        if (error) throw error;
        pushNotify("booking", b.id, "confirmed");
        const newSlot = { starts_at: chosen.toISOString(), duration_min: chosenDur };
        notifyStep("Fahrstunde bestätigt" + movedText(moved), b.profiles && b.profiles.phone, waTextForStudent("confirmed", b.profiles, newSlot, noteText, meetingOf({ meeting_point: meet.value() })));
      });
      const no = el("button", { class: "btn danger" }, "Ablehnen");
      no.onclick = () => openRejectRequest(b, slot, reply.value.trim(), queue);
      const counter = el("button", { class: "btn", onclick: () => openCounterOffer(b, slot) }, "⏱ Gegenangebot");
      parts.push(el("div", { class: "actions" }, ok, counter, no));
      // Reihenfolge: wer hat zuerst angefragt? ① = diese Anfrage, ② ③ … warten
      if (queue.length) parts.push(el("div", { class: "queue-card" },
        el("div", { class: "hist-title" }, `✋ Weitere Anfragen für diesen Termin (${queue.length})`),
        el("div", { class: "queue-row first" }, el("span", { class: "queue-num" }, queueNum(0)),
          el("div", {}, el("b", {}, fullName(b.profiles)), " ", el("span", { class: "badge requested" }, "zuerst angefragt"),
            el("div", { class: "small muted" }, fmtAsked(b.created_at)))),
        queue.map((q, i) => el("div", { class: "queue-row" }, el("span", { class: "queue-num" }, queueNum(i + 1)),
          el("div", { style: "flex:1" },
            el("button", { type: "button", class: "name-link", onclick: () => openStudentById(q.student_id) }, el("b", {}, fullName(q.profiles))), " ", studentTags(q.profiles),
            el("div", { class: "small muted" }, fmtAsked(q.created_at)),
            q.student_note ? el("div", { class: "note", style: "margin:4px 0 0" }, q.student_note) : null),
          el("button", { class: "btn small ok", onclick: () => openGiveToQueued(q, b, slot) }, "✓ Stattdessen bestätigen"))),
        el("p", { class: "small muted", style: "margin:6px 0 0" }, "Lehnst du ① ab, rückt ② automatisch nach. Bestätigst du ①, bekommen alle anderen automatisch eine Absage.")));
    } else {
      const save = el("button", { class: "btn" }, "Änderungen speichern");
      // Bestätigte, noch nicht gefahrene Fahrstunde: Zeit/Dauer ändern = Anfrage an den Schüler (er muss zusagen)
      const askable = b.status === "confirmed" && b.actual_minutes === null && new Date(slot.starts_at).getTime() > Date.now();
      // App-Schüler/in: Zeit, Dauer UND Treffpunkt nur mit Zusage ändern (abgehakte/vergangene Fahrstunden: direkt, ohne Nachricht)
      const meetDiff = () => askable && (meet.value() || null) !== (slotMeet(b) || null);
      const timeDiff = () => askable && (Math.round(fromInputs(date.value, time.value).getTime() / 60000) !== Math.round(new Date(slot.starts_at).getTime() / 60000) || dur.value !== slot.duration_min || meetDiff());
      // Speichern = direkt ohne Nachricht; zusätzlicher Knopf schickt die Änderung als Angebot (Schüler/in muss zusagen)
      const offerBtn = el("button", { class: "btn ok", hidden: true }, "📨 Als Angebot an Schüler/in senden");
      offerBtn.onclick = () => busy(offerBtn, proposeChange);
      // Direkt ändern + informieren: gilt sofort (ohne Zusage), Schüler/in bekommt eine Mitteilung
      const directBtn = el("button", { class: "btn", hidden: true }, "⚡ Direkt ändern + informieren");
      directBtn.onclick = () => busy(directBtn, async () => {
        const chosen = fromInputs(date.value, time.value);
        if (isNaN(chosen)) throw new Error("Ungültiges Datum/Uhrzeit");
        if (chosen.getTime() <= Date.now()) throw new Error("Die neue Zeit liegt in der Vergangenheit");
        if (!(await avoidOverlapOne(chosen, dur, slot.id, date, time))) return;
        await saveTime();
        const note = reply.value.trim();
        const { error } = await sb.from("bookings").update({ admin_reply: note || null, change_start: null, change_dur: null, change_meeting: null, change_note: null }).eq("id", b.id);
        if (error) throw error;
        pushNotify("booking", b.id, "moved");
        const m = meet.value();
        notifyStep("Fahrstunde geändert – Schüler/in wird informiert", b.profiles && b.profiles.phone,
          `Hallo ${(b.profiles && b.profiles.first_name) || ""}, deine Fahrstunde ist geändert: jetzt ${fmtDate(chosen.toISOString())} um ${fmtTime(chosen.toISOString())} Uhr (${dur.value} Min.)${m ? `\n📍 Treffpunkt: ${m}` : ""}${note ? `\n${note}` : ""}\n\n${teacherSignature()}`);
      });
      const sync = () => { offerBtn.hidden = !timeDiff(); directBtn.hidden = !timeDiff(); save.textContent = timeDiff() ? "Speichern (ohne Nachricht)" : "Änderungen speichern"; };
      [date, time].forEach((i) => i.addEventListener("input", sync));
      dur.input.addEventListener("input", sync);
      meet.node.addEventListener("change", sync); meet.node.addEventListener("input", sync);
      async function proposeChange() {
        const want = fromInputs(date.value, time.value);
        if (!isNaN(want) && !(await avoidOverlapOne(want, dur, slot.id, date, time))) return;
        const chosen = fromInputs(date.value, time.value);
        if (isNaN(chosen)) throw new Error("Ungültiges Datum/Uhrzeit");
        if (chosen.getTime() <= Date.now()) throw new Error("Die neue Zeit liegt in der Vergangenheit");
        const endMs = chosen.getTime() + dur.value * 60000;
        const { data: near, error: en } = await sb.from("slots").select("id,starts_at,duration_min,bookings(status)")
          .gte("starts_at", new Date(chosen.getTime() - 12 * 3600000).toISOString()).lt("starts_at", new Date(endMs).toISOString()).neq("id", slot.id);
        if (en) throw en;
        const clash = (near || []).some((q) => (q.bookings || []).some((x) => ["requested", "confirmed", "offered"].includes(x.status))
          && new Date(q.starts_at).getTime() < endMs && new Date(q.starts_at).getTime() + q.duration_min * 60000 > chosen.getTime());
        if (clash) throw new Error("Zu dieser Zeit ist schon eine andere Fahrstunde eingetragen.");
        // Neuer Treffpunkt gilt erst, wenn der/die Schüler/in zusagt
        const newMeet = meetDiff() ? (await meet.commit(), meet.value() || "") : null;
        const note = reply.value.trim();
        const { error } = await sb.from("bookings").update({ change_start: chosen.toISOString(), change_dur: dur.value, change_meeting: newMeet, change_note: note || null, decided_at: new Date().toISOString() }).eq("id", b.id);
        if (error) throw error;
        pushNotify("booking", b.id, "change");
        notifyStep("Änderung an den/die Schüler/in gesendet – er/sie muss zusagen", b.profiles && b.profiles.phone, waTextChange(b.profiles, slot.starts_at, chosen.toISOString(), dur.value, [newMeet ? `📍 Neuer Treffpunkt: ${newMeet}` : "", note].filter(Boolean).join("\n")));
      }
      save.onclick = () => busy(save, async () => {
        if (timeDiff() && !confirm("Direkt speichern? Der/die Schüler/in bekommt keine Nachricht und muss nicht zusagen.")) return;
        await saveTime();
        const newReply = reply.value.trim();
        const { error } = await sb.from("bookings").update({ admin_reply: newReply || null }).eq("id", b.id);
        if (error) throw error;
        // Neuer/geänderter Hinweis bei einer kommenden Fahrstunde → Schüler/in bekommt eine Mitteilung
        if (newReply && newReply !== (b.admin_reply || "").trim() && b.status === "confirmed" && new Date(slot.starts_at).getTime() > Date.now()) {
          pushNotify("booking", b.id, "note");
          return done("Gespeichert – Schüler/in bekommt den Hinweis als Mitteilung.");
        }
        done("Gespeichert.");
      });
      if (askable && b.change_start) {
        const back = el("button", { class: "btn small ghost" }, "Änderung zurückziehen");
        back.onclick = () => busy(back, async () => {
          const { error } = await sb.from("bookings").update({ change_start: null, change_dur: null, change_meeting: null, change_note: null }).eq("id", b.id);
          if (error) throw error;
          done("Änderungsanfrage zurückgezogen.");
        });
        parts.push(el("div", { class: "notice wish" }, el("b", {}, `⏳ Änderung vorgeschlagen: ${fmtDate(b.change_start)}, ${fmtRange(b.change_start, b.change_dur || slot.duration_min)} Uhr`), b.change_meeting ? el("div", {}, `📍 Neuer Treffpunkt: ${b.change_meeting}`) : null,
          el("div", { class: "small" }, "Der/die Schüler/in muss noch zusagen. Bis dahin bleibt die Fahrstunde zur bisherigen Zeit bestehen."), el("div", { class: "actions", style: "margin:6px 0 0" }, back)));
      } else if (askable) {
        parts.push(el("div", { class: "small muted" }, "Zeit, Dauer oder Treffpunkt ändern: „Speichern“ übernimmt es sofort ohne Nachricht. „Als Angebot senden“ fragt den/die Schüler/in – er/sie muss in der App zusagen."));
      } else if (b.status === "confirmed") {
        parts.push(el("div", { class: "small muted" }, "Schon gefahren oder vorbei: Änderungen werden direkt gespeichert – der/die Schüler/in bekommt keine Nachricht."));
      }
      parts.push(el("div", { class: "actions" }, offerBtn, directBtn, save));
    }
  }

  if (historyCard && b) parts.unshift(historyCard);   // auch bei neu vergebenem Termin: was vorher war, ganz oben

  // Gebuchte Termine (angefragt, angeboten, bestätigt, gefahren) ebenfalls löschbar
  if (b) {
    const delB = el("button", { class: "btn small ghost danger-text" }, "🗑 Fahrstunde löschen");
    delB.onclick = () => busy(delB, async () => { if (await deleteLessonSlot(slot, b)) { closeModal(); render(); } });
    parts.push(el("hr"), el("div", { class: "actions", style: "margin:0" }, delB));
  }
  openModal(`${fmtDate(slot.starts_at)}, ${fmtRange(slot.starts_at, slot.duration_min)}`, ...parts);
}

// Hinweis: Schüler wünscht eine leicht andere Uhrzeit
function wishNote(wish, start, ...extra) {
  const diff = Math.round((new Date(wish) - new Date(start)) / 60000);
  return el("div", { class: "notice wish", style: "margin:8px 0 0" },
    el("b", {}, `⏰ Wunschzeit: ${fmtTime(wish)} Uhr`), ` statt ${fmtTime(start)} Uhr (${diff > 0 ? "+" : "−"}${Math.abs(diff)} Min.)`, ...extra);
}

// Admin trägt einen Schüler direkt (bestätigt) in einen freien Termin ein – z. B. nach telefonischer Absprache
// Auswahl: dem Schüler anbieten (er muss zusagen) oder direkt fest eintragen
function assignHow() {
  const name = "how-" + Math.random().toString(36).slice(2);
  const offer = el("input", { type: "radio", name, value: "offer" });
  const fix = el("input", { type: "radio", name, value: "fix" });
  offer.checked = true;
  // Zwei große Knöpfe statt kleiner Auswahlpunkte – damit die Wahl nicht übersehen wird
  const big = (radio, icon, title, sub) => {
    const b = el("button", { type: "button", class: "tab how-tab" }, el("span", { class: "how-title" }, `${icon} ${title}`), el("span", { class: "how-sub" }, sub));
    b.onclick = () => { radio.checked = true; radio.dispatchEvent(new Event("change")); };
    return b;
  };
  const bOffer = big(offer, "📨", "Anbieten", "Schüler/in sagt in der App zu oder ab");
  const bFix = big(fix, "✓", "Fest eintragen", "sofort bestätigt (z. B. nach Telefonat)");
  const paint = () => { bOffer.classList.toggle("active", offer.checked); bFix.classList.toggle("active", fix.checked); };
  [offer, fix].forEach((r) => r.addEventListener("change", paint));
  paint();
  return {
    node: el("div", { class: "how-box" },
      el("label", {}, "Wie eintragen?"),
      el("div", { class: "tabs how-tabs" }, bOffer, bFix),
      el("div", { hidden: true }, offer, fix)),
    offer: () => offer.checked,
    onChange: (fn) => [offer, fix].forEach((r) => r.addEventListener("change", fn)),
  };
}

async function bookForStudentForm(slot, saveTime, meetVal = () => null) {
  const { data: all, error } = await myProfiles()
    .select("id,first_name,last_name,phone,license_class,needs_glasses,is_conversion,status,valid_until")
    .eq("role", "student").eq("status", "active").order("last_name");
  if (error) throw error;
  const students = await onlyActive(all);
  const ownNamesB = await loadOwnNames();
  if (!students.length && !ownNamesB.length) return el("p", { class: "muted small" }, "Noch keine freigeschalteten Schüler/innen zum Eintragen.");
  const who = el("select", {}, el("option", { value: "" }, "Schüler wählen …"),
    el("optgroup", { label: "Mit App" }, students.map((st) => el("option", { value: st.id }, fullName(st) + (st.license_class ? ` (${st.license_class})` : "")))),
    ownNamesB.length ? el("optgroup", { label: "Ohne App" }, ownNamesB.map((n) => el("option", { value: "own:" + n }, n + " (ohne App)"))) : null);
  const reply = replyChips(el("textarea", { maxlength: 1000, placeholder: "Hinweis an den/die Schüler/in (optional)" }));
  const planType = schaltPicker("normal");
  const how = assignHow();
  const pnBook = payNoteFields();
  const btn = el("button", { class: "btn ok" }, "Senden");
  const label = () => (btn.textContent = how.offer() ? "📨 Anbieten" : "✓ Fest eintragen");
  how.onChange(label); label();
  btn.onclick = () => busy(btn, async () => {
    if (who.value.startsWith("own:")) {
      const name = who.value.slice(4);
      await saveTime();
      const at = await slotToOwn(slot, name, { no_pay: pnBook.noPay(), note: pnBook.note() });
      closeModal(); toast(`${name} (ohne App) eingetragen: ${fmtDay(at.starts_at)} ${fmtTime(at.starts_at)} Uhr`); render();
      return;
    }
    const st = students.find((x) => x.id === who.value);
    if (!st) throw new Error("Bitte eine/n Schüler/in wählen");
    await saveTime();
    const kind = how.offer() ? "offered" : "confirmed";
    const { data: made, error } = await sb.from("bookings").insert({
      slot_id: slot.id, student_id: st.id, status: kind, lesson_type: planType.value,
      admin_reply: reply.value.trim() || null, decided_at: new Date().toISOString(), no_pay: pnBook.noPay(), teacher_note: pnBook.note(),
    }).select("id");
    if (error) throw new Error(error.code === "23505" ? "Der Termin wurde gerade schon vergeben." : error.message);
    pushNotify("booking", (made || []).map((x) => x.id), kind === "offered" ? "offered" : "assigned");
    const { data: fresh } = await sb.from("slots").select("starts_at,duration_min").eq("id", slot.id).single();
    notifyStep(kind === "offered" ? `Angebot an ${fullName(st)} gespeichert` : `${fullName(st)} eingetragen`,
      st.phone, waTextForStudent(kind, st, fresh || slot, reply.value.trim(), meetingOf({ meeting_point: meetVal() })));
  });
  return el("div", {},
    el("h3", {}, "Schüler/in anbieten oder eintragen"),
    who, how.node, el("label", {}, "Art"), planType.node, el("label", {}, "Hinweis"), reply, pnBook.node, el("div", { class: "actions" }, btn));
}

// Ergebnis einer bestätigten Fahrstunde: gefahren (mit Minuten) – oder warum sie nicht zustande kam
function doneControls(slot, b, after, opts = {}) {
  const isDone = b.actual_minutes !== null;
  const mins = durationControl(isDone ? b.actual_minutes : slot.duration_min, { result: true });
  // Art der Fahrt (Sonderfahrten für den Ausbildungsnachweis)
  let type = b.lesson_type || "normal";
  const typeBtns = typesFor(b.profiles, type).map((t) => el("button", {
    type: "button", class: "tab" + (t === type ? " active" : ""),
    onclick: (e) => {
      type = t; typeBtns.forEach((x) => x.classList.toggle("active", x === e.currentTarget));
      if (t === "schaltpruefung" && !isDone) mins.set(15);
    },
  }, typeLabel(t)));
  const typeHint = askSchalt(b) ? el("p", { class: "small", style: "margin:8px 0 4px" }, el("b", {}, "War das eine Schaltstunde? "), "Bitte unten die Art antippen.") : null;
  const box = opts.compact ? null : afterLessonBox(b);
  const canTrain = !opts.compact && feat("training_tick");
  const check = el("button", { class: "btn ok" }, isDone ? "✓ Speichern" : "✓ Gefahren – abhaken");
  check.onclick = () => busy(check, async () => {
    const { error } = await sb.from("bookings").update({ actual_minutes: mins.value, lesson_type: type }).eq("id", b.id);
    if (error) throw error;
    if (box) await box.save();
    if (!isDone) tickPush(b.id);
    after(`✓ Abgehakt: ${fmtMinutes(mins.value)} ${LESSON_TYPES[type]}`);
  });
  const trainBtn = canTrain && b.student_id ? el("button", { class: "btn" }, isDone ? "📈 Ausbildungsstand eingeben" : "📈 Ausbildungsstand eingeben und abhaken") : null;
  if (trainBtn) trainBtn.onclick = () => openTrainingTick({ ...b, slots: slot }, b.student_id, mins.value, type, box, after);
  const undo = el("button", { class: "btn ghost" }, "Haken entfernen");
  undo.onclick = () => busy(undo, async () => {
    const { error } = await sb.from("bookings").update({ actual_minutes: null }).eq("id", b.id);
    if (error) throw error;
    after("Haken entfernt.");
  });

  // „Nicht gefahren“: Grund ankreuzen, optional Text, Fehlstunde ja/nein
  const group = "why-" + b.id;
  const radios = NOT_HELD.map(([value, text]) => {
    const r = el("input", { type: "radio", name: group, value });
    return { r, node: el("label", { class: "check" }, r, text) };
  });
  const reason = el("input", { maxlength: 300, placeholder: "Begründung (optional) – der/die Schüler/in sieht sie", hidden: true });
  const late = el("input", { type: "checkbox" });
  late.checked = isLate(slot.starts_at);
  const lateWrap = el("label", { class: "check" }, late, "Fehlstunde – kostenpflichtig",
    el("span", { class: "muted small" }, ` (Frist: ${fmtDeadline(slot.starts_at)})`));
  const chosen = () => (radios.find((x) => x.r.checked) || {}).r;
  const silent = sickSilentBox();
  silent.node.hidden = true;
  radios.forEach((x) => x.r.addEventListener("change", () => {
    silent.node.hidden = chosen().value !== "sick";
    lateWrap.hidden = chosen().value === "cancelled_teacher" || chosen().value === "sick";
    reason.hidden = chosen().value !== "cancelled_teacher";
    if (chosen().value === "no_show") late.checked = true;  // nicht erschienen = Fehlstunde
  }));
  const repl = replacePicker(b.student_id);
  const saveNo = el("button", { class: "btn danger" });
  const syncNo = () => (saveNo.textContent = repl.student ? `Speichern & ${fullName(repl.student)} eintragen` : "Speichern – Fahrstunde fällt aus");
  repl.onChange(syncNo); syncNo();
  saveNo.onclick = () => busy(saveNo, async () => {
    const r = chosen();
    if (!r) throw new Error("Bitte einen Grund ankreuzen");
    const quiet = r.value === "sick";
    const isLateCancel = r.value !== "cancelled_teacher" && (quiet ? !silent.attest() : late.checked);
    const note = r.value === "cancelled_teacher" ? reason.value.trim() : "";
    const { error } = await sb.from("bookings").update({
      status: r.value, cancel_reason: quiet ? "Krank" : note || null, late_cancel: isLateCancel,
      actual_minutes: null, decided_at: new Date().toISOString(),
      ...(quiet ? { sick_hidden: true, sick_paid: !isLateCancel && sickPayOn() } : {}),
    }).eq("id", b.id);
    if (error) throw error;
    if (quiet) { const rr = await repl.apply(slot); closeModal(); toast(`🤒 ${fullName(b.profiles || {})}: krank eingetragen` + (isLateCancel ? " (Fehlstunde)" : "") + (rr ? ` · ${fullName(rr.st)} eingetragen` : "")); return render(); }
    pushNotHeld(b.id, r.value);
    afterNotHeld(slot, b.profiles, r.value, isLateCancel, await repl.apply(slot), note);
  });
  const notHeld = el("details", { class: "nothere" },
    el("summary", {}, "✗ Nicht gefahren …"),
    radios.map((x) => x.node), reason, silent.node, lateWrap, repl.node,
    el("div", { class: "actions" }, saveNo));

  return el("div", {},
    opts.compact ? null : el("h3", {}, isDone ? `✓ Gefahren: ${fmtMinutes(b.actual_minutes)}` : "Ergebnis der Fahrstunde"),
    opts.compact ? null : el("p", { class: "muted small" }, isDone
      ? "Erledigt. Falls nötig, Minuten korrigieren oder den Haken entfernen."
      : "Geplant waren " + slot.duration_min + " Min. Kürzer oder länger gefahren? Minuten anpassen, dann abhaken."),
    mins.node,
    typeHint, el("div", { class: "tabs", style: "margin:10px 0 0;flex-wrap:wrap" }, typeBtns),
    box ? box.node : null,
    el("div", { class: "actions" }, check, trainBtn, isDone ? undo : null),
    isDone ? null : notHeld);
}

/* ---------------- Ausbildungsstand ---------------- */

const STAGES = [
  ["grund", "Grundstufe"], ["aufbau", "Aufbaustufe"], ["leistung", "Leistungsstufe"],
  ["grundfahr", "Grundfahraufgaben"], ["sonder", "Besondere Ausbildungsfahrten"], ["technik", "🔧 Technik (Abfahrtkontrolle)"],
  ["reife", "Reife- und Teststufe"], ["eigene", "🗺️ Prüfungsstrecken & eigene Themen"],
];
// Ausbildungsstufen: kurz in der Zeile, ausführlich in der Legende
const LEVELS = ["offen", "eingeführt", "noch unsicher", "gute Fortschritte", "beherrscht"];
const LEVELS_LONG = ["offen", "eingeführt", "geübt – noch unsicher", "gute Fortschritte", "beherrscht"];
const MAX_LEVEL = 4;
// Sonderfahrt-Thema ↔ Fahrt-Art beim Abhaken (zeigt, wie oft schon gefahren)
const TOPIC_LESSON = { s01: "ueberland", s02: "autobahn", s03: "nacht" };

// Ausbildungsstand eines Schülers: editable = Fahrlehrer (antippen), sonst nur ansehen
async function trainingView(student, editable, lessons) {
  const [t, p] = await Promise.all([
    sb.from("training_topics").select("id,stage,sort,title").order("sort"),
    sb.from("training_progress").select("topic_id,level,updated_at").eq("student_id", student.id),
  ]);
  if (t.error) throw t.error;
  if (p.error) throw p.error;
  const level = Object.fromEntries(p.data.map((x) => [x.topic_id, x.level]));
  const topics = t.data;
  const done = (lessons || []).filter((b) => b.status === "confirmed" && b.actual_minutes !== null);
  const total = el("div", {});
  const stageBars = {};

  function percent(list) {
    if (!list.length) return 0;
    return Math.round((list.reduce((sum, x) => sum + (level[x.id] || 0), 0) / (list.length * MAX_LEVEL)) * 100);
  }
  function updateBars() {
    const pc = percent(topics);
    total.replaceChildren(
      el("div", { class: "done-row", style: "justify-content:space-between;margin:0" },
        el("b", {}, `Gesamt: ${pc} %`),
        el("span", { class: "small muted" }, `${topics.filter((x) => level[x.id] === MAX_LEVEL).length} von ${topics.length} Themen beherrscht`)),
      el("div", { class: "bar" }, el("i", { style: `width:${pc}%` })));
    for (const [stage, node] of Object.entries(stageBars)) {
      const pcs = percent(topics.filter((x) => x.stage === stage));
      node.replaceChildren(el("i", { style: `width:${pcs}%` }));
      node.title = pcs + " %";
    }
  }

  function row(topic) {
    const dots = el("span", { class: "lv" });
    const label = el("span", { class: "small muted lv-text" });
    const paint = () => {
      const l = level[topic.id] || 0;
      dots.replaceChildren(...[1, 2, 3, 4].map((n) => el("i", { class: n <= l ? "on l" + l : "" })));
      label.textContent = LEVELS[l];
    };
    paint();
    const lt = TOPIC_LESSON[topic.id];
    const count = lt ? done.filter((b) => b.lesson_type === lt) : null;
    const info = count ? el("span", { class: "small muted" }, ` · ${count.length}× gefahren (${count.reduce((s2, b) => s2 + b.actual_minutes, 0)} Min.)`) : null;
    const attrs = { class: "topic" + (editable ? " editable" : "") };
    if (editable) {
      attrs.title = "Antippen: offen → eingeführt → noch unsicher → gute Fortschritte → beherrscht";
      attrs.onclick = async () => {
        const old = level[topic.id] || 0, next = (old + 1) % (MAX_LEVEL + 1);
        level[topic.id] = next; paint(); updateBars();
        const { error } = next === 0
          ? await sb.from("training_progress").delete().eq("student_id", student.id).eq("topic_id", topic.id)
          : await sb.from("training_progress").upsert({ student_id: student.id, topic_id: topic.id, level: next, updated_at: new Date().toISOString() });
        if (error) { level[topic.id] = old; paint(); updateBars(); fail(error); }
      };
    }
    return el(editable ? "button" : "div", attrs, el("span", { class: "topic-title" }, topic.title, info), el("span", { class: "lv-wrap" }, label, dots));
  }

  const sections = STAGES.map(([stage, name]) => {
    const list = topics.filter((x) => x.stage === stage);
    const own = stage === "eigene" && editable;  // Fahrlehrer pflegt seine eigenen Strecken/Themen
    if (!list.length && !own) return null;
    stageBars[stage] = el("div", { class: "bar small" });
    return el("div", { class: "stage" + (stage === "eigene" ? " own" : "") },
      el("div", { class: "stage-head" }, el("h4", {}, name), stageBars[stage]),
      list.map(row),
      own ? el("div", { class: "actions" }, el("button", { class: "btn small", onclick: openOwnTopics },
        list.length ? "✏️ Strecken bearbeiten / hinzufügen" : "➕ Prüfungsstrecken eintragen")) : null);
  });
  updateBars();
  return el("div", { class: "training" },
    total,
    el("div", { class: "lv-legend small muted" },
      [1, 2, 3, 4].map((n) => el("span", {}, el("span", { class: "lv" }, [1, 2, 3, 4].map((k) => el("i", { class: k <= n ? "on l" + n : "" }))), " " + LEVELS_LONG[n])),
      editable ? el("span", {}, "· Thema antippen, um die Stufe zu ändern") : null),
    sections);
}

// Eigene Prüfungsstrecken/Themen des Fahrlehrers: hinzufügen, umbenennen, mit × löschen.
// Jeder Fahrlehrer hat seine eigene Liste – andere sehen sie nicht.
async function openOwnTopics() {
  state.renderOnClose = true;
  const { data, error } = await sb.from("training_topics").select("id,title,sort,stage,teacher_id")
    .eq("teacher_id", state.profile.id).eq("stage", "eigene").order("sort");
  if (error) return fail(error);
  const list = (data || []).filter((t) => t.stage === "eigene" && t.teacher_id === state.profile.id);
  const rename = (t, input) => async () => {
    const v = input.value.trim();
    if (!v || v === t.title) { input.value = t.title; return; }
    const { error } = await sb.from("training_topics").update({ title: v }).eq("id", t.id);
    if (error) return fail(error);
    t.title = v;
    toast("Gespeichert.");
  };
  const row = (t) => {
    const input = el("input", { value: t.title, maxlength: 120, "aria-label": "Strecke umbenennen" });
    input.addEventListener("change", rename(t, input));
    input.addEventListener("keydown", (e) => { if (e.key === "Enter") input.blur(); });
    return el("div", { class: "own-topic" }, input,
      el("button", { type: "button", class: "unpin", title: "Löschen", "aria-label": `${t.title} löschen`, onclick: async () => {
        if (!confirm(`„${t.title}“ löschen? Die Häkchen bei allen Schülern für diese Strecke werden mit gelöscht.`)) return;
        const { error } = await sb.from("training_topics").delete().eq("id", t.id);
        if (error) return fail(error);
        toast("Gelöscht.");
        openOwnTopics();
      } }, "×"));
  };
  const add = el("textarea", { rows: 3, maxlength: 2000, placeholder: "Neue Strecke, z. B. „Kreisverkehr am Bahnhof“ – mehrere: eine pro Zeile" });
  const btn = el("button", { class: "btn" }, "➕ Hinzufügen");
  btn.onclick = () => busy(btn, async () => {
    const titles = add.value.split("\n").map((x) => x.trim()).filter(Boolean).map((x) => x.slice(0, 120));
    if (!titles.length) throw new Error("Bitte eine Strecke eintragen");
    let sort = list.reduce((m, t) => Math.max(m, t.sort), 0);
    const { error } = await sb.from("training_topics").insert(titles.map((title) => ({
      id: "own-" + crypto.randomUUID(), teacher_id: state.profile.id, stage: "eigene", sort: ++sort, title })));
    if (error) throw error;
    toast(titles.length === 1 ? "Hinzugefügt." : `${titles.length} Strecken hinzugefügt.`);
    openOwnTopics();
  });
  openModal("🗺️ Prüfungsstrecken & eigene Themen",
    el("p", { class: "muted small" }, "Deine eigene Liste – andere Fahrlehrer sehen sie nicht und haben ihre eigene. Text antippen zum Ändern, × zum Löschen. Deine Schüler/innen sehen die Strecken in ihrem Ausbildungsstand."),
    list.length ? list.map(row) : el("p", { class: "muted small" }, "Noch keine eigenen Strecken."),
    el("label", {}, "Neue Strecke(n)"), add,
    el("div", { class: "actions" }, btn, el("button", { class: "btn ghost", onclick: closeModal }, "Fertig")));
}

async function openTraining(st, lessons) {
  openModal("📈 Ausbildungsstand – " + fullName(st), el("p", { class: "muted" }, "Lädt …"));
  try {
    const view = await trainingView(st, true, lessons);
    openModal("📈 Ausbildungsstand – " + fullName(st), view,
      el("div", { class: "actions" }, el("button", { class: "btn ghost", onclick: () => openStudent(st) }, "‹ Zurück zum Schüler")));
  } catch (e) { fail(e); }
}

// Alle aktiven Schüler/innen an die noch freien Fahrstunden erinnern (Mitteilung aufs Handy)
async function remindAllFree() {
  const ahead = state.settings.book_ahead_days;
  const until = addDays(dayStart(new Date()), (ahead || 60) + 1);
  const { data, error } = await sb.from("slots").select("id,starts_at,bookings(status)")
    .eq("teacher_id", state.profile.id).gte("starts_at", new Date().toISOString()).lt("starts_at", until.toISOString()).order("starts_at");
  if (error) throw error;
  const free = (data || []).filter((x) => !(x.bookings || []).some((b) => ["requested", "offered", "confirmed"].includes(b.status))).slice(0, 300);
  if (!free.length) return toast("Gerade ist keine Fahrstunde frei – es gibt nichts zu melden.", true);
  if (!confirm(`${free.length} freie Fahrstunde${free.length === 1 ? "" : "n"} (ab ${fmtDay(free[0].starts_at)}). Jetzt alle Schüler/innen daran erinnern?`)) return;
  const { data: res, error: e2 } = await sb.functions.invoke("notify", { body: { kind: "slots_remind", ids: free.map((x) => x.id) } });
  if (e2) throw e2;
  toast(res && res.sent ? `📣 Erinnerung an ${res.sent} Gerät${res.sent === 1 ? "" : "e"} gesendet.` : "Gesendet – aber kein/e Schüler/in hat Mitteilungen eingeschaltet.");
}
const remindBtn = (cls = "btn small remind-btn") => { const b = el("button", { class: cls, title: "Alle Schüler/innen an freie Fahrstunden erinnern" }, "📣 Freie Stunden melden"); b.onclick = () => busy(b, remindAllFree); return b; };

// Auswahl hinter dem ➕-Knopf
function openAddMenu() {
  const day = state.tab === "today" && state.todayDate ? state.todayDate : undefined;
  const item = (icon, title, sub, fn) => el("button", { class: "more-tile", onclick: () => { closeModal(); setTimeout(fn, 30); } },
    el("span", { class: "more-ic" }, icon), el("span", {}, el("b", {}, title), el("small", {}, sub)), el("span", { class: "more-go" }, "›"));
  openModal("Was möchtest du anlegen?",
    el("div", { class: "more-list" },
      item("🚗", "Fahrstunde / Prüfung / Theorie", "auch Urlaub", () => openSlotForm(day)),
      item("📌", "Privater Termin", "z. B. Zahnarzt, Elternsprechtag – nur für dich", () => openSlotForm(day, null, null, "block")),
      item("✍️", "Gefahrenes nachtragen", "schon gefahrene Fahrstunde", () => openBackfill()),
      item("🤧", "Schüler/in war krank", "geplante Fahrstunde nachträglich als krank eintragen", () => openBackfill(null, true)),
      item("🤒", "Krank / Urlaub (ich selbst)", "Fahrstunden absagen, Schüler/innen benachrichtigen", () => openSick()),
      item("🏖️", "Tage sperren", "an diesen Tagen keine Anfragen", () => openTimeOff()),
      feat("remind") ? item("📣", "Freie Stunden melden", "alle Schüler/innen per Mitteilung erinnern", () => busy(el("button"), remindAllFree)) : null));
}

/* ---------------- Fahrlehrer: „Mehr“ ---------------- */
const MORE_TABS = ["requests", "training", "control", "settings", "teachers"];
function adminMore() {
  const tile = (id, icon, title, sub) => el("button", { class: "more-tile", onclick: () => goTab(id) },
    el("span", { class: "more-ic" }, icon), el("span", {}, el("b", {}, title), el("small", {}, sub)), el("span", { class: "more-go" }, "›"));
  return el("div", { class: "more-list" },
    tile("requests", "📨", "Anfragen & Antworten", state.todoCount ? `${state.todoCount} offen` : "Alles erledigt"),
    tile("training", "📈", "Ausbildung", "Ausbildungsstand der Schüler/innen"),
    tile("control", "✅", "Kontrolle & Lohn", "Gefahrene Stunden prüfen, abrechnen"),
    tile("settings", "⚙️", "Einstellungen", "Buchungsregeln, Mitteilungen, Sicherung"),
    isOwner() || isSchoolAdmin() ? tile("teachers", "🧑‍🏫", "Fahrlehrer/innen", "Konten verwalten") : null);
}

/* ---------------- Admin: Anfragen ---------------- */

async function adminRequests(opts = {}) {
  const weekAgo = addDays(new Date(), -7).toISOString();
  const [req, open, cancels, offers] = await Promise.all([
    sb.from("bookings").select("id,student_id,student_note,created_at,meeting_point,over_limit,wish_start,wish_meeting,profiles(first_name,last_name,license_class,needs_glasses,is_conversion,phone),slots(id,starts_at,duration_min,meeting_point)").eq("status", "requested").order("created_at"),
    sb.from("bookings").select("id,student_id,lesson_type,profiles(first_name,last_name,license_class,needs_glasses,is_conversion,phone),slots(id,starts_at,duration_min)").eq("status", "confirmed").is("actual_minutes", null),
    sb.from("bookings").select("id,status,cancel_reason,late_cancel,decided_at,profiles(first_name,last_name,license_class,needs_glasses,is_conversion),slots(id,starts_at,duration_min)")
      .in("status", ["cancelled_student", "declined"]).gte("decided_at", weekAgo).order("decided_at", { ascending: false }),
    sb.from("bookings").select("id,student_id,admin_reply,counter_from,profiles(first_name,last_name,license_class,needs_glasses,is_conversion,phone),slots(id,starts_at,duration_min)")
      .eq("status", "offered"),
  ]);
  // Vorgeschlagene Änderungen an bestätigten Fahrstunden (Schüler/in muss zusagen)
  const changes = await sb.from("bookings").select("id,student_id,change_start,change_dur,profiles(first_name,last_name,license_class,needs_glasses,is_conversion,phone),slots(id,starts_at,duration_min)")
    .eq("status", "confirmed").not("change_start", "is", null);
  // ⏳ Alles, was schon an Schüler/innen raus ist und auf Antwort wartet – damit nichts doppelt angeboten wird
  const waiting = [
    ...(offers.data || []).filter((b) => b.slots).map((b) => ({ b, kind: b.counter_from ? "⏱ Gegenangebot" : "📨 Angebot", at: b.slots.starts_at })),
    ...(changes.error ? [] : changes.data || []).filter((b) => b.slots && b.change_start).map((b) => ({ b, kind: "🔄 Änderung", at: b.change_start })),
  ].sort((x, y) => x.at.localeCompare(y.at));
  const waitingOf = (sid) => waiting.filter((w) => w.b.student_id === sid);
  const waitText = (w) => `${w.kind} gesendet: ${fmtDay(w.at)} ${fmtTime(w.at)} Uhr – wartet auf Antwort`;
  const waitNote = (b) => {
    const list = waitingOf(b.student_id || (b.profiles && b.profiles.id));
    if (!list.length) return null;
    return el("div", { class: "notice wait-note", style: "margin:8px 0 0" },
      el("b", {}, `⏳ An ${(b.profiles && b.profiles.first_name) || "diese/n Schüler/in"} ist schon etwas raus:`),
      list.map((w) => el("div", { class: "small" }, waitText(w))),
      el("div", { class: "small muted" }, "Bitte nicht noch einmal anbieten – erst die Antwort abwarten."));
  };
  const waitRow = (w) => el("button", { type: "button", class: "todo-row wait-row", onclick: () => openAdminSlot(w.b.slots.id) },
    el("span", {}, el("b", {}, fullName(w.b.profiles)), " · ", waitText(w)), el("span", { class: "todo-go" }, "Öffnen ›"));
  // Antworten der Schüler/innen, die der Fahrlehrer noch nicht abgehakt hat (fehlt die Spalte noch: einfach leer)
  const answers = await sb.from("bookings").select("id,status,answer,answer_at,cancel_reason,late_cancel,student_note,profiles(first_name,last_name,license_class,needs_glasses,is_conversion,phone),slots(id,starts_at,duration_min)")
    .eq("answer_seen", false).order("answer_at", { ascending: false });
  const unseen = answers.error ? [] : (answers.data || []).filter((b) => b.slots && b.answer);
  // Weitere Anfragen (Platz 2, 3 …) zu den offenen Anfragen – nach Reihenfolge der Anfrage
  const qSlots = (req.data || []).filter((b) => b.slots).map((b) => b.slots.id);
  const { data: queuedAll } = qSlots.length
    ? await sb.from("bookings").select("id,slot_id,student_id,student_note,created_at,profiles(first_name,last_name,license_class,needs_glasses,is_conversion,phone)")
      .eq("status", "queued").in("slot_id", qSlots).order("created_at")
    : { data: [] };
  const queueOf = (b) => (queuedAll || []).filter((q) => q.slot_id === b.slots.id);
  const queueInfo = (b) => {
    const q = queueOf(b);
    if (!q.length) return null;
    return el("div", { class: "queue-card", style: "margin:8px 0 0" },
      el("div", { class: "queue-row first" }, el("span", { class: "queue-num" }, queueNum(0)),
        el("div", {}, el("b", {}, fullName(b.profiles)), " – zuerst angefragt", el("div", { class: "small muted" }, fmtAsked(b.created_at)))),
      q.map((x, i) => el("div", { class: "queue-row" }, el("span", { class: "queue-num" }, queueNum(i + 1)),
        el("div", { style: "flex:1" }, el("b", {}, fullName(x.profiles)), " ", studentTags(x.profiles), el("div", { class: "small muted" }, fmtAsked(x.created_at)),
          x.student_note ? el("div", { class: "note", style: "margin:4px 0 0" }, x.student_note) : null),
        el("button", { class: "btn small ok", onclick: () => openGiveToQueued(x, b, b.slots) }, "✓ Stattdessen"))),
      el("div", { class: "small muted", style: "margin-top:4px" }, "Lehnst du ① ab, rückt ② automatisch nach."));
  };
  const unseenIds = new Set(unseen.map((b) => b.id));
  if (offers.error) throw offers.error;
  if (req.error) throw req.error;
  if (open.error) throw open.error;
  if (cancels.error) throw cancels.error;

  const now = Date.now();
  const missing = open.data.filter((b) => b.slots && addMin(b.slots.starts_at, b.slots.duration_min).getTime() < now)
    .sort((a, b) => a.slots.starts_at.localeCompare(b.slots.starts_at));

  const item = (b, extra) => el("div", { class: "list-item" },
    el("div", { class: "head" },
      el("div", {}, el("b", {}, fullName(b.profiles)), " ", studentTags(b.profiles), el("div", { class: "small muted" }, `${fmtDate(b.slots.starts_at)}, ${fmtRange(b.slots.starts_at, b.slots.duration_min)}`)),
      el("button", { class: "btn small", onclick: () => openAdminSlot(b.slots.id) }, "Öffnen")),
    extra);

  // Anfrage direkt in der Liste bestätigen oder ablehnen (Details/Änderungen weiter über „Öffnen“)
  const decideButtons = (b) => {
    // Wunsch-Treffpunkt: übernehmen (Standard) oder nicht – dann optional begründen
    let wm = null;
    if (b.wish_meeting) {
      const take = el("input", { type: "checkbox", checked: true });
      const why = el("input", { maxlength: 300, placeholder: "Begründung (optional), z. B. Das schaffe ich zeitlich nicht – wir treffen uns am Bahnhof." });
      const whyBox = el("div", { hidden: true }, why);
      take.addEventListener("change", () => (whyBox.hidden = take.checked));
      wm = {
        node: el("div", { class: "notice wish", style: "margin:8px 0 0" }, el("b", {}, "📍 Wunsch-Treffpunkt: "), b.wish_meeting,
          el("label", { class: "check", style: "margin:6px 0 0" }, take, el("span", {}, "Treffpunkt übernehmen")), whyBox,
          el("div", { class: "small muted" }, "Anderen Treffpunkt vorschlagen? Über „Öffnen“ einen Treffpunkt wählen und dort bestätigen.")),
        async apply() {
          const patch = take.checked ? { meeting_point: b.wish_meeting } : why.value.trim() ? { admin_reply: why.value.trim() } : null;
          if (patch) { const { error } = await sb.from("bookings").update(patch).eq("id", b.id); if (error) throw error; }
          return take.checked ? b.wish_meeting : null;
        },
      };
    }
    // Mit Wunschzeit: „zur Wunschzeit bestätigen“ verschiebt den Termin, sonst bleibt die angebotene Zeit
    const confirmAt = (useWish) => async () => {
      let slot = b.slots, moved = 0;
      if (useWish && b.wish_start) {
        moved = await askShiftSlots({ slotId: b.slots.id, name: fullName(b.profiles), oldStart: b.slots.starts_at, oldDur: b.slots.duration_min, newStart: b.wish_start, newDur: b.slots.duration_min });
        if (moved === false) return;
        const { error } = await sb.from("slots").update({ starts_at: b.wish_start }).eq("id", b.slots.id);
        if (error) throw error;
        slot = { ...b.slots, starts_at: b.wish_start };
      }
      const { error } = await sb.from("bookings").update({ status: "confirmed", decided_at: new Date().toISOString() }).eq("id", b.id);
      if (error) throw error;
      const tookMeet = wm ? await wm.apply() : null;
      pushNotify("booking", b.id, "confirmed");
      notifyStep("Fahrstunde bestätigt" + movedText(moved), b.profiles && b.profiles.phone, waTextForStudent("confirmed", b.profiles, slot, "", tookMeet || meetingOf(b)));
    };
    const ok = el("button", { class: "btn small ok" }, b.wish_start ? `✓ Zu ${fmtTime(b.wish_start)} Uhr bestätigen` : b.over_limit ? "✓ Ausnahme gewähren" : "✓ Bestätigen");
    ok.onclick = () => busy(ok, confirmAt(true));
    const orig = b.wish_start ? el("button", { class: "btn small ghost" }, `✓ Zu ${fmtTime(b.slots.starts_at)} Uhr (wie angelegt)`) : null;
    if (orig) orig.onclick = () => busy(orig, confirmAt(false));
    const no = el("button", { class: "btn small danger", onclick: () => openRejectRequest(b, b.slots, "", queueOf(b)) }, "✗ Ablehnen");
    const counter = b.wish_start ? el("button", { class: "btn small", onclick: () => openCounterOffer(b, b.slots) }, "⏱ Gegenangebot") : null;
    return [wm ? wm.node : null, queueInfo(b), el("div", { class: "actions", style: "margin-top:8px" }, ok, orig, counter, no)];
  };

  const seen = (b, patch = {}) => async () => {
    const { error } = await sb.from("bookings").update({ answer_seen: true, ...patch }).eq("id", b.id);
    if (error) throw error;
    render();
  };
  const ANSWER = {
    offer_accepted: ["confirmed", "✓ Dein Angebot wurde angenommen"],
    offer_declined: ["declined", "✗ Dein Angebot wurde abgelehnt – Termin ist wieder frei"],
    change_accepted: ["confirmed", "✓ Deine Änderung wurde angenommen"],
    change_declined: ["declined", "✗ Deine Änderung wurde abgelehnt – es bleibt bei der alten Zeit"],
  };
  const answerItem = (b) => {
    const btn = (cls, text, patch, msg) => { const x = el("button", { class: "btn small " + cls }, text); x.onclick = () => busy(x, async () => { await seen(b, patch)(); if (msg) toast(msg); }); return x; };
    if (b.answer === "cancelled") {
      const sick = /^krank/i.test(b.cancel_reason || "");
      return item(b, [
        el("div", { class: "done-row", style: "margin:6px 0 0" },
          el("span", { class: "badge " + (b.late_cancel ? "late" : "rejected") }, b.late_cancel ? "🙋 Kurzfristig abgesagt" : "🙋 Rechtzeitig abgesagt"),
          el("span", { class: "small muted" }, "Termin ist wieder frei")),
        b.cancel_reason ? el("div", { class: "note" }, "Grund: ", b.cancel_reason) : null,
        el("div", { class: "small", style: "margin:6px 0 0" }, el("b", {}, "Stand: "), outcomeSummary(b)),
        el("div", { class: "actions", style: "margin-top:8px" },
          btn("ok", "✓ So lassen", {}, b.late_cancel ? "Fehlstunde gespeichert." : "Zur Kenntnis genommen."),
          el("button", { class: "btn small", onclick: () => openOutcome(b, () => render()) }, sick ? "✏️ Attest / Fehlstunde ändern" : "✏️ Ändern (z. B. war krank, Kulanz)")),
      ]);
    }
    const [cls, text] = ANSWER[b.answer] || ["", "Antwort"];
    return item(b, [
      el("div", { style: "margin:6px 0 0" }, el("span", { class: "badge " + cls }, text)),
      b.student_note ? el("div", { class: "note" }, "Nachricht: ", b.student_note) : null,
      el("div", { class: "actions", style: "margin-top:8px" }, btn("", "✓ Gesehen", {})),
    ]);
  };

  // Kurzfassung für „Heute“: nur was jetzt zu tun ist, alles direkt erledigen
  const transfers = await incomingTransfersBox(!opts.compact).catch(() => null);
  if (opts.compact) {
    const pend = await myProfiles().select("id", { count: "exact", head: true }).eq("status", "pending").eq("role", "student");
    const nPend = pend.count || 0;
    const reqs = req.data.filter((b) => b.slots);
    const n = unseen.length + reqs.length + missing.length + nPend + (transfers ? transfers[1].length : 0);
    const small = (b, text) => el("button", { type: "button", class: "todo-row", onclick: () => openAdminSlot(b.slots.id) },
      el("span", {}, el("b", {}, fullName(b.profiles)), " · ", `${fmtDay(b.slots.starts_at)} ${fmtTime(b.slots.starts_at)}`), el("span", { class: "todo-go" }, text + " ›"));
    const waitSec = waiting.length ? el("details", { class: "todo-wait", open: waiting.length <= 4 },
      el("summary", { class: "todo-sec" }, `⏳ Warten auf Antwort (${waiting.length})`), waiting.map(waitRow)) : null;
    if (!n) return el("div", { class: "todo-box done" }, "✓ Alles erledigt – keine offenen Anfragen, nichts abzuhaken.", waitSec);
    return el("details", { class: "todo-box", open: true },
      el("summary", {}, el("b", {}, `📋 Zu erledigen (${n})`)),
      nPend ? el("button", { type: "button", class: "todo-row", onclick: () => goTab("students") },
        el("span", {}, el("b", {}, `👤 ${nPend} neue Registrierung${nPend === 1 ? "" : "en"}`)), el("span", { class: "todo-go" }, "Freischalten ›")) : null,
      unseen.length ? [el("div", { class: "todo-sec" }, "Antworten von Schüler/innen"), unseen.map(answerItem)] : null,
      transfers,
      reqs.length ? [el("div", { class: "todo-sec" }, "Neue Anfragen"), reqs.map((b) => item(b, [
        b.over_limit ? el("div", { class: "notice", style: "margin:8px 0 0" }, el("b", {}, "⚠️ Ausnahme gewünscht – Wochen-Höchstzahl erreicht")) : null,
        b.wish_start ? wishNote(b.wish_start, b.slots.starts_at) : null,
        b.student_note ? el("div", { class: "note" }, b.student_note) : null, waitNote(b), decideButtons(b)]))] : null,
      waitSec,
      missing.length ? [el("div", { class: "todo-sec" }, "Noch abzuhaken"), missing.map((b) => {
        if (askSchalt(b)) return small(b, "Abhaken");
        const tick = el("button", { type: "button", class: "btn small ok todo-tick", title: "Mit geplanter Dauer abhaken" }, `✓ ${b.slots.duration_min} Min.`);
        tick.onclick = () => busy(tick, async () => {
          const { error } = await sb.from("bookings").update({ actual_minutes: b.slots.duration_min, lesson_type: b.lesson_type || "normal" }).eq("id", b.id);
          if (error) throw error;
          tickPush(b.id);
          toast(`✓ ${fullName(b.profiles)}: ${b.slots.duration_min} Min. gefahren`); render();
        });
        return el("div", { class: "todo-line" }, small(b, "Öffnen"), tick);
      })] : null);
  }

  return el("div", {},
    unseen.length ? [el("h2", {}, "Antworten von Schüler/innen"), unseen.map(answerItem), el("div", { style: "height:14px" })] : null,
    transfers ? [transfers, el("div", { style: "height:14px" })] : null,
    el("h2", {}, "Offene Anfragen"),
    req.data.length ? req.data.filter((b) => b.slots).map((b) => item(b, [
      b.over_limit ? el("div", { class: "notice", style: "margin:8px 0 0" }, el("b", {}, "⚠️ Ausnahme gewünscht – Wochen-Höchstzahl erreicht")) : null,
      b.wish_start ? wishNote(b.wish_start, b.slots.starts_at) : null,
      b.student_note ? el("div", { class: "note" }, b.student_note) : null, waitNote(b), decideButtons(b)]))
      : el("p", { class: "muted" }, "Keine offenen Anfragen. 👍"),
    cancels.data.filter((b) => b.slots && !unseenIds.has(b.id)).length ? [
      el("h2", { style: "margin-top:24px" }, "Absagen & abgelehnte Angebote (letzte 7 Tage)"),
      cancels.data.filter((b) => b.slots && !unseenIds.has(b.id)).map((b) => item(b, [
        b.status === "declined" ? el("span", { class: "badge declined" }, "Angebot abgelehnt") :
        b.late_cancel ? el("span", { class: "badge late" }, "Fehlstunde – kostenpflichtig") : el("span", { class: "badge rejected" }, "rechtzeitig"),
        b.cancel_reason ? el("div", { class: "note" }, "Grund: ", b.cancel_reason) : null,
        lateFix(b, () => render()),
      ])),
    ] : null,
    offers.data.length ? [
      el("h2", { style: "margin-top:24px" }, "⏳ Angebote und Gegenangebote – warten auf Zusage"),
      offers.data.filter((b) => b.slots).sort((a, b) => a.slots.starts_at.localeCompare(b.slots.starts_at)).map((b) =>
        item(b, [el("div", { style: "margin:6px 0 0" }, el("span", { class: "badge offered" }, b.counter_from ? `⏱ Gegenangebot gesendet (Wunsch war ${fmtTime(b.counter_from)} Uhr) – wartet` : "📨 Angebot gesendet – wartet")),
          waButton(b.profiles && b.profiles.phone, waTextForStudent("offered", b.profiles, b.slots, b.admin_reply), "💬 Erinnern")])),
    ] : null,
    el("h2", { style: "margin-top:24px" }, "Noch abzuhaken"),
    el("p", { class: "muted small" }, "Vergangene Fahrstunden: Minuten prüfen und abhaken – oder als krank abgesagt markieren."),
    missing.length ? missing.map((b) => item(b, doneControls(b.slots, b, (msg) => { toast(msg); render(); }, { compact: true })))
      : el("p", { class: "muted" }, "Alles abgehakt. 👍"),
  );
}

/* ---------------- Admin: Schüler ---------------- */

async function adminStudents() {
  const [p, b, ex, own] = await Promise.all([
    myProfiles().select(STUDENT_FIELDS).order("last_name"),
    sb.from("bookings").select("student_id,status,actual_minutes,late_cancel,lesson_type,lesson_topics,slots(starts_at,duration_min)"),
    sb.from("exams").select("student_id,exam_at").eq("kind", "praxis").eq("result", "passed"),
    sb.from("own_entries").select("id,kind,lesson_type,student_name,starts_at,duration_min,done,note,no_pay,booked_on,exam_result,archived_at").eq("teacher_id", state.profile.id).order("starts_at"),
  ]);
  if (p.error) throw p.error;
  const ownCard = ownStudentsCard(own.data || []);
  // Bestanden + Datum der (letzten) bestandenen Praxisprüfung – fürs Archiv
  const passedAt = new Map();
  for (const x of ex.data || []) if (!passedAt.has(x.student_id) || x.exam_at > passedAt.get(x.student_id)) passedAt.set(x.student_id, x.exam_at);
  p.data.forEach((x) => { x.passed = passedAt.has(x.id); x.passed_at = passedAt.get(x.id) || null; });
  if (b.error) throw b.error;

  const stats = {};
  for (const x of b.data) {
    const s = (stats[x.student_id] ||= { done: 0, minutes: 0, upcoming: 0, open: 0, notHeld: 0, late: 0, special: {} });
    if (x.status === "confirmed" && x.actual_minutes !== null) {
      s.done++; s.minutes += x.actual_minutes;
      if (x.slots && (!s.last || x.slots.starts_at > s.last.slots.starts_at)) s.last = x;
      if (SPECIAL_TYPES.includes(x.lesson_type)) s.special[x.lesson_type] = (s.special[x.lesson_type] || 0) + 1;
    }
    else if (x.status === "confirmed") s.upcoming++;
    else if (x.status === "requested") s.open++;
    else if (NOT_HELD_ICON[x.status]) { s.notHeld++; if (x.late_cancel) s.late++; }
  }
  const students = p.data.filter((x) => x.role === "student");
  const pending = students.filter((x) => x.status === "pending");
  // Abgelaufen + Schonfrist vorbei = archiviert (gesperrt, Daten bleiben)
  // Bestanden = archiviert (aus allen Auswahllisten raus); nicht bestanden bleibt aktiv
  const archived = (x) => x.passed || (x.valid_until && daysLeft(x.valid_until) < -GRACE_DAYS);
  const active = students.filter((x) => x.status === "active" && !archived(x));
  const passedList = students.filter((x) => x.status === "active" && x.passed);
  const expired = students.filter((x) => x.status === "active" && !x.passed && archived(x));
  const finished = students.filter((x) => x.status === "blocked" && x.finished_at);
  const blocked = students.filter((x) => x.status === "blocked" && !x.finished_at);
  const archiveList = passedList.concat(finished);
  if (!students.length) return el("div", {}, el("p", { class: "muted" }, "Noch keine Schüler/innen registriert. Schicke ihnen den Link aus den Einstellungen."), ownCard);

  const table = (list) => el("div", { style: "overflow-x:auto" }, el("table", {},
    el("thead", {}, el("tr", {}, el("th", {}, "Name"), el("th", {}, "Klasse"), el("th", { class: "num" }, "Termine"), el("th", { class: "num" }, "Gesamtzeit"), el("th", { class: "num", title: "1 Fahrstunde = 45 Min." }, "Fahrstd."), el("th", { class: "num" }, "Geplant"), el("th", {}, "Sonderfahrten"), el("th", { class: "num" }, "Ausgefallen"), el("th", { class: "num" }, "Fehlstd."), el("th", { title: "Darf mehr als den Standard anfragen" }, "Mehr erlauben"), el("th", {}, "Zugang"))),
    el("tbody", {}, list.map((st) => {
      const s = stats[st.id] || { done: 0, minutes: 0, upcoming: 0, open: 0, notHeld: 0, late: 0, special: {} };
      return el("tr", { class: "clickable", onclick: () => openStudent(st) },
        el("td", {}, fullName(st), st.needs_glasses ? " 👓" : "", " ", el("span", { class: "badge " + studentStatus(st)[0] }, studentStatus(st)[1]), st.is_conversion ? el("div", { class: "small muted" }, "Umschreiber") : null),
        el("td", {}, st.license_class || "–"), el("td", { class: "num" }, s.done), el("td", { class: "num" }, fmtMinutes(s.minutes)), el("td", { class: "num" }, fmtLessons(s.minutes).split(" ")[0]),
        el("td", { class: "num" }, s.upcoming + (s.open ? ` (+${s.open} angefragt)` : "")), el("td", { style: "white-space:nowrap" }, SPECIAL_TYPES.map((t) => `${LESSON_ICON[t]}${s.special[t] || 0}`).join(" ")),
        el("td", { class: "num" }, s.notHeld), el("td", { class: "num" }, s.late),
        el("td", { onclick: (e) => e.stopPropagation() }, moreToggle(st)),
        el("td", { onclick: (e) => e.stopPropagation(), style: "white-space:nowrap" }, accessCell(st)));
    }))));

  return el("div", {},
    pending.length ? el("div", { class: "card" },
      el("h2", {}, "Neu angemeldet"),
      pending.map((st) => {
        const ok = el("button", { class: "btn small ok" }, "✓ Freischalten");
        ok.onclick = () => busy(ok, () => setStudentStatus(st, "active"));
        const del = el("button", { class: "btn small danger" }, "Ablehnen & löschen");
        del.onclick = () => busy(del, () => deleteStudent(st));
        return el("div", { class: "list-item" },
          el("div", { class: "head" },
            el("div", {}, el("b", {}, fullName(st)), " ", studentTags(st), el("div", { class: "small muted" }, st.email || "", " · registriert am ", fmtDay(st.created_at))),
            el("div", { class: "actions", style: "margin:0" }, ok, el("button", { class: "btn small", onclick: () => openTransfer(st) }, "🔀 Anderer Fahrlehrer"), del)));
      })) : null,
    studentSearchCard(students, own.data || [], stats),
    feat("recent") ? recentDrivenCard(active, stats) : null,
    el("div", { class: "card" },
      el("h2", {}, `Aktive Schüler/innen (${active.length})`),
      active.length ? table(active) : el("p", { class: "muted" }, "Noch keine freigeschalteten Schüler/innen."),
      el("p", { class: "muted small" }, "Namen antippen für Fahrstunden, Ausbildungsstand und Daten.")),
    expired.length ? el("div", { class: "card" },
      el("h2", {}, "⏳ Abgelaufen (archiviert)"),
      el("p", { class: "muted small" }, "Zugang abgelaufen und 4 Wochen Schonfrist vorbei – der/die Schüler/in ist gesperrt, die Daten bleiben gespeichert. Mit „+6 Monate“ wieder freischalten."),
      table(expired)) : null,
    ownCard,
    archiveList.length ? el("details", { class: "card fold" },
      el("summary", {}, el("b", {}, `🎓 Archiv – Ausbildung abgeschlossen (${archiveList.length})`)),
      el("p", { class: "muted small" }, "Bestanden oder als abgeschlossen markiert. Erscheinen nicht mehr in den Auswahllisten. Alte Daten werden nach 15 Monaten ohne Fahrstunde automatisch gelöscht."),
      table(archiveList)) : null,
    blocked.length ? el("details", { class: "card fold" },
      el("summary", {}, el("b", {}, `🔒 Deaktiviert (${blocked.length})`)),
      el("p", { class: "muted small" }, "Ausbildung nicht abgeschlossen, z. B. Fahrlehrerwechsel. Antippen → „Wieder aktivieren“ oder „Endgültig löschen“."),
      table(blocked)) : null,
  );
}
// „Zuletzt gefahren“: wer in den letzten 14 Tagen abgehakt wurde, neueste zuerst – zum schnellen Wiederfinden
function recentDrivenCard(active, stats) {
  const since = addDays(new Date(), -14).toISOString();
  const list = active.filter((st) => stats[st.id] && stats[st.id].last && stats[st.id].last.slots.starts_at >= since)
    .sort((a, b) => stats[b.id].last.slots.starts_at.localeCompare(stats[a.id].last.slots.starts_at)).slice(0, 10);
  if (!list.length) return null;
  return el("div", { class: "card" },
    el("h2", {}, "🕘 Zuletzt gefahren"),
    list.map((st) => {
      const l = stats[st.id].last;
      return el("div", { class: "list-item clickable", onclick: () => openStudent(st) },
        el("div", { class: "head" }, el("b", {}, fullName(st)), el("span", { class: "small muted" }, fmtDay(l.slots.starts_at))),
        el("div", { class: "small" }, `${fmtMinutes(l.actual_minutes)} · ${typeLabel(l.lesson_type)}`, topicIcons(l.lesson_topics)));
    }));
}
// Letzte gefahrene Fahrstunde ganz oben auf der Schüler-Seite: wann, wie lange, welche Art
function lastLessonBox(rows) {
  const now = new Date().toISOString();
  const done = rows.filter((b) => b.status === "confirmed" && b.actual_minutes !== null && b.slots.starts_at <= now);
  if (!done.length) return null;
  const l = done[0], total = done.reduce((n, b) => n + b.actual_minutes, 0);
  return el("div", { class: "card last-lesson", style: "padding:10px 14px;margin:8px 0" },
    el("div", {}, el("b", {}, "🕘 Letzte Fahrstunde: "), `${fmtDay(l.slots.starts_at)} ${fmtRange(l.slots.starts_at, l.slots.duration_min)}`, topicIcons(l.lesson_topics)),
    el("div", {}, `Gefahren: ${fmtMinutes(l.actual_minutes)} · ${typeLabel(l.lesson_type)}`, l._teacher ? ` · bei ${l._teacher}` : ""),
    el("div", { class: "small muted" }, `Insgesamt: ${done.length} Fahrstunde${done.length === 1 ? "" : "n"} · ${fmtMinutes(total)} (${fmtLessons(total)})`));
}
// Suchfeld über ALLE Schüler (aktiv, bestanden, abgelaufen, deaktiviert, ohne App) – nur hier auf der Schülerseite
function studentStatus(st) {
  if (st.status === "pending") return ["requested", "neu"];
  const passedTxt = st.passed_at ? `🎉 bestanden am ${fmtShort(st.passed_at)}` : "🎉 bestanden";
  if (st.status === "blocked") return st.finished_at ? (st.passed ? ["confirmed", passedTxt] : ["confirmed", `🎓 abgeschlossen am ${fmtShort(st.finished_at)}`]) : ["rejected", "🔒 deaktiviert"];
  if (st.passed) return ["confirmed", passedTxt];
  if (st.valid_until && daysLeft(st.valid_until) < -GRACE_DAYS) return ["rejected", "abgelaufen"];
  return ["offered", "aktiv"];
}
function studentSearchCard(students, ownEntries, stats) {
  const q = el("input", { type: "search", placeholder: "🔍 Alle Schüler/innen suchen (auch archivierte, deaktivierte, ohne App) …" });
  const out = el("div", {});
  const ownNames = [...new Map(ownEntries.map((x) => [(x.student_name || "").trim().toLowerCase(), (x.student_name || "").trim()])).values()].filter(Boolean);
  q.addEventListener("input", () => {
    const t = q.value.trim().toLowerCase();
    if (!t) return out.replaceChildren();
    const hits = students.filter((st) => fullName(st).toLowerCase().includes(t)).slice(0, 30);
    const ownHits = ownNames.filter((n) => n.toLowerCase().includes(t)).slice(0, 15);
    out.replaceChildren(...hits.map((st) => {
      const [cls, label] = studentStatus(st), s = stats[st.id] || { done: 0, minutes: 0 };
      return el("div", { class: "list-item clickable", onclick: () => openStudent(st) },
        el("div", { class: "head" }, el("span", {}, el("b", {}, fullName(st)), ` · ${s.done} Fahrstunden`), el("span", { class: "badge " + cls }, label)));
    }), ...ownHits.map((n) => el("div", { class: "list-item clickable", onclick: () => openOwnStudent({ name: n, list: ownEntries.filter((x) => (x.student_name || "").trim().toLowerCase() === n.toLowerCase()).sort((a, b) => a.starts_at.localeCompare(b.starts_at)) }) },
      el("div", { class: "head" }, el("b", {}, n), el("span", { class: "badge" }, ownEntries.filter((x) => (x.student_name || "").trim().toLowerCase() === n.toLowerCase()).every((x) => x.archived_at) ? "📦 Archiv · ohne App" : "ohne App")))),
      hits.length || ownHits.length ? null : el("p", { class: "muted small" }, "Kein Treffer."));
  });
  return el("div", { class: "card" }, q, out);
}
// Schüler/in an eine/n andere/n Fahrlehrer/in übergeben (nur der aktuelle Fahrlehrer)
async function openTransfer(st) {
  const { data, error } = await sb.rpc("transfer_targets");
  if (error) return fail(error);
  if (!data || !data.length) return toast("In deiner Fahrschule gibt es keine anderen aktiven Fahrlehrer/innen.", true);
  // Schon angefragt? → Stand zeigen, zurückziehen möglich
  const { data: cur } = await sb.from("profiles").select("transfer_request_to,transfer_request_at").eq("id", st.id).maybeSingle();
  const pendingTo = cur && cur.transfer_request_to ? data.find((t) => t.id === cur.transfer_request_to) : null;
  const back = el("button", { class: "btn ghost" }, "Anfrage zurückziehen");
  back.onclick = () => busy(back, async () => {
    const { error: e } = await sb.rpc("request_transfer", { p_student: st.id, p_teacher: null });
    if (e) throw e;
    closeModal(); toast("Übergabe-Anfrage zurückgezogen.");
  });
  const sel = el("select", {}, el("option", { value: "" }, "Fahrlehrer/in wählen …"), data.map((t) => el("option", { value: t.id }, t.display_name)));
  const ok = el("button", { class: "btn danger" }, "🔀 Übergabe anfragen");
  ok.onclick = () => busy(ok, async () => {
    if (!sel.value) throw new Error("Bitte eine/n Fahrlehrer/in wählen.");
    const to = data.find((t) => t.id === sel.value);
    if (!confirm(`${fullName(st)} an ${to.display_name} übergeben?\n\n${to.display_name} bekommt eine Anfrage und muss bestätigen. Erst dann wird übergeben: Offene Anfragen und künftige Fahrstunden bei dir werden abgesagt, alle bisherigen Fahrstunden, der Ausbildungsstand und die Prüfungen gehen mit.`)) return;
    const { error: e2 } = await sb.rpc("request_transfer", { p_student: st.id, p_teacher: sel.value });
    if (e2) throw e2;
    sb.functions.invoke("notify", { body: { kind: "transfer_request", ids: [st.id] } }).catch(() => {});
    closeModal();
    toast(`📨 Anfrage an ${to.display_name} geschickt – sobald bestätigt, wird übergeben.`);
  });
  openModal("🔀 An anderen Fahrlehrer übergeben",
    el("p", {}, el("b", {}, fullName(st))),
    pendingTo ? el("div", { class: "notice wish" }, el("b", {}, `⏳ Wartet auf Bestätigung von ${pendingTo.display_name}`),
      cur.transfer_request_at ? ` (angefragt am ${fmtDay(cur.transfer_request_at)})` : "", el("div", { class: "actions", style: "margin:6px 0 0" }, back)) : null,
    el("p", { class: "muted small" }, "Der/die neue Fahrlehrer/in muss die Übergabe bestätigen. Danach gehen alle Daten mit: bisherige Fahrstunden (mit Vermerk, bei wem gefahren), Ausbildungsstand, Schaltkompetenz und Prüfungen. Der/die Schüler/in bekommt eine Mitteilung."),
    el("label", {}, pendingTo ? "Andere/n Fahrlehrer/in wählen" : "Neue/r Fahrlehrer/in"), sel,
    el("div", { class: "actions" }, ok, el("button", { class: "btn ghost", onclick: closeModal }, "Abbrechen")));
}
// Neue/r Fahrlehrer/in: eingehende Übergabe-Anfragen annehmen oder ablehnen
async function incomingTransfersBox(asList) {
  const { data, error } = await sb.rpc("incoming_transfers");
  if (error || !data || !data.length) return null;
  const item = (x) => {
    const yes = el("button", { class: "btn small ok" }, "✓ Annehmen");
    yes.onclick = () => busy(yes, async () => {
      const { data: n, error: e } = await sb.rpc("answer_transfer", { p_student: x.student_id, p_accept: true });
      if (e) throw e;
      sb.functions.invoke("notify", { body: { kind: "transferred", ids: [x.student_id] } }).catch(() => {});
      toast(`✓ ${x.first_name} ${x.last_name} ist jetzt bei dir${n ? ` · ${n} Termin${n === 1 ? "" : "e"} bei ${x.from_name} abgesagt` : ""}.`);
      render();
    });
    const no = el("button", { class: "btn small ghost danger-text" }, "✗ Ablehnen");
    no.onclick = () => busy(no, async () => {
      if (!confirm(`Übergabe von ${x.first_name} ${x.last_name} ablehnen? Er/sie bleibt bei ${x.from_name}.`)) return;
      const { error: e } = await sb.rpc("answer_transfer", { p_student: x.student_id, p_accept: false });
      if (e) throw e;
      toast("Übergabe abgelehnt."); render();
    });
    return el("div", { class: "list-item" },
      el("div", {}, el("b", {}, `${x.first_name} ${x.last_name}`), x.license_class ? ` · Klasse ${x.license_class}` : "",
        el("div", { class: "small muted" }, `von ${x.from_name}${x.requested_at ? ` · ${fmtDay(x.requested_at)}` : ""}`)),
      el("div", { class: "actions", style: "margin-top:6px" }, yes, no));
  };
  return [el(asList ? "h2" : "div", { class: asList ? "" : "todo-sec" }, "🔀 Übergabe an dich"), data.map(item)];
}
// Schüler/in ohne App ins Archiv (raus aus der aktiven Liste und den Namensvorschlägen) bzw. zurückholen.
// Archivierte Einträge löscht die Datenbank 1 Jahr nach dem Archivieren automatisch.
async function archiveOwn(name, on) {
  const key = (name || "").trim().toLowerCase();
  const { data, error } = await sb.from("own_entries").select("id,student_name").eq("teacher_id", state.profile.id);
  if (error) throw error;
  const ids = (data || []).filter((x) => (x.student_name || "").trim().toLowerCase() === key).map((x) => x.id);
  if (!ids.length) return;
  const { error: e2 } = await sb.from("own_entries").update({ archived_at: on ? new Date().toISOString() : null }).in("id", ids);
  if (e2) throw e2;
  toast(on ? `📦 ${name.trim()} ist jetzt im Archiv.` : `↩︎ ${name.trim()} ist wieder in der aktiven Liste.`);
}
// Schüler/in ohne App: alle Termine (aus der Suche oder der Liste)
function openOwnStudent(pp) {
  const now = Date.now();
  return openModal(pp.name,
    el("p", { class: "muted small" }, "Schüler/innen ohne App – nur in deinem Kalender."),
    ownStats(pp.list),
    (() => { const isArch = pp.list.length && pp.list.every((x) => x.archived_at);
      const b = el("button", { class: "btn small ghost" }, isArch ? "↩︎ Aus dem Archiv holen" : "📦 Ins Archiv verschieben");
      b.onclick = () => busy(b, async () => {
        if (!isArch && !confirm(`${pp.name} ins Archiv verschieben?\n\n${pp.name} verschwindet aus der aktiven Liste und den Namensvorschlägen. Das Archiv wird 1 Jahr nach dem Archivieren automatisch gelöscht.`)) return;
        await archiveOwn(pp.name, !isArch); closeModal(); render();
      });
      return el("div", { class: "actions", style: "margin-top:0" }, b,
        isArch ? el("span", { class: "small muted" }, `📦 Im Archiv seit ${fmtDayStr(dateInput(pp.list[0].archived_at))} – wird am ${fmtDayStr(dateInput(addDays(new Date(pp.list[0].archived_at), 365)))} gelöscht`) : null); })(),
    el("div", { class: "actions" }, el("button", { class: "btn ok", onclick: () => { closeModal(); openSlotForm(new Date(), null, pp.name); } }, "➕ Neuen Termin für " + pp.name)),
    pp.list.slice().reverse().map((x) => el("div", { class: "list-item clickable", onclick: () => openPlanned("own", x) },
      el("div", { class: "head" },
        el("span", {}, `${fmtDay(x.starts_at)} ${fmtRange(x.starts_at, x.duration_min)}`),
        el("span", { class: "badge " + (x.done ? "confirmed" : "requested") }, x.kind === "exam" ? "🎓 Prüfung" + (ownExamRes(x) ? " · " + ownExamRes(x) : "") : x.done ? `✓ ${x.duration_min} Min.` : new Date(x.starts_at).getTime() > now ? "geplant" : "nicht abgehakt")))));
}
// Kurzstatistik für Schüler/innen ohne App: Fahrstunden, Minuten, Prüfungen mit Ergebnis
function ownStats(list) {
  const done = list.filter((x) => x.kind === "lesson" && x.done);
  const exams = list.filter((x) => x.kind === "exam");
  return el("div", { class: "card", style: "padding:10px 14px" },
    el("b", {}, `🚗 ${done.length} Fahrstunde${done.length === 1 ? "" : "n"} · ${fmtMinutes(done.reduce((n, x) => n + x.duration_min, 0))}`),
    exams.length ? el("div", { style: "margin-top:4px" }, examCountLines(exams.map(ownAsExam)),
      el("div", { class: "small", style: "margin-top:4px" }, exams.map((x) => `🎓 ${fmtDay(x.starts_at)}: ${ownExamRes(x).replace(/^\S+ /, "") || "offen"}`).join(" · "))) : null);
}
// Schüler ohne App: aus den eigenen Einträgen, nach Namen zusammengefasst
function ownStudentsCard(entries) {
  const by = new Map();
  for (const x of entries) {
    const key = (x.student_name || "").trim();
    if (!key) continue;
    if (!by.has(key.toLowerCase())) by.set(key.toLowerCase(), { name: key, list: [] });
    by.get(key.toLowerCase()).list.push(x);
  }
  const all = [...by.values()].sort((a, b) => a.name.localeCompare(b.name, "de"));
  if (!all.length) return null;
  // Archiviert = alle Einträge des Namens archiviert (ein neuer Termin holt den Namen automatisch zurück)
  const isArch = (pp) => pp.list.every((x) => x.archived_at);
  const people = all.filter((pp) => !isArch(pp)), archive = all.filter(isArch);
  const now = Date.now();
  const open = openOwnStudent;
  const archiveBox = archive.length ? el("details", { class: "fold", style: "margin-top:10px" },
    el("summary", {}, `📦 Archiv (${archive.length})`),
    el("p", { class: "muted small" }, "Wird 1 Jahr nach dem Archivieren automatisch gelöscht. Antippen zum Ansehen oder Zurückholen."),
    archive.map((pp) => { const at = pp.list.reduce((m, x) => (x.archived_at > m ? x.archived_at : m), "");
      const won = pp.list.filter((x) => x.kind === "exam" && x.exam_result === "passed").pop();
      return el("div", { class: "list-item clickable", onclick: () => open(pp) }, el("div", { class: "head" }, el("b", {}, pp.name),
        el("span", { class: "small muted" }, (won ? `🎉 bestanden am ${fmtShort(won.starts_at)} · ` : "") + `gelöscht am ${fmtDayStr(dateInput(addDays(new Date(at), 365)))}`))); })) : null;
  return el("div", { class: "card" },
    el("h2", {}, "Schüler/innen ohne App"),
    people.length ? null : el("p", { class: "muted small" }, "Keine aktiven Schüler/innen ohne App."),
    el("div", { style: "overflow-x:auto", hidden: !people.length }, el("table", {},
      el("thead", {}, el("tr", {}, el("th", {}, "Name"), el("th", { class: "num" }, "Gefahren"), el("th", { class: "num" }, "Gesamtzeit"), el("th", { class: "num" }, "Geplant"), el("th", {}, "Prüfung"))),
      el("tbody", {}, people.map((pp) => {
        const done = pp.list.filter((x) => x.kind === "lesson" && x.done);
        const planned = pp.list.filter((x) => !x.done && new Date(x.starts_at).getTime() > now).length;
        return el("tr", { class: "clickable", onclick: () => open(pp) },
          el("td", {}, pp.name), el("td", { class: "num" }, done.length), el("td", { class: "num" }, fmtMinutes(done.reduce((n, x) => n + x.duration_min, 0))), el("td", { class: "num" }, planned),
          el("td", {}, (() => { const ex = pp.list.filter((x) => x.kind === "exam"); const last = ex[ex.length - 1];
            const won = ex.filter((x) => x.exam_result === "passed").pop();
            return !last ? "–" : won ? `🎉 bestanden am ${fmtShort(won.starts_at)}` : ownExamRes(last) || (new Date(last.starts_at).getTime() > now ? `📅 ${fmtDay(last.starts_at)}` : "offen"); })()));
      })))),
    el("p", { class: "muted small" }, "Namen antippen für alle Termine. Beim Anlegen unter „👤 Ohne App“ werden die Namen beim Tippen vorgeschlagen."),
    archiveBox);
}

// Zugang eines Schülers: Status + „+6 Monate“ verlängern (vom aktuellen Ablaufdatum bzw. ab heute)
function accessCell(st) {
  const info = accessInfo(st.valid_until, true, st.passed);
  // Nach bestandener Prüfung nur um 4 Wochen verlängerbar, sonst um 6 Monate
  const btn = el("button", { class: "btn small ghost", title: st.passed ? "Zugang um 4 Wochen verlängern (Prüfung bestanden)" : "Zugang um 6 Monate verlängern" },
    st.passed ? "+4 Wo." : "+6 Mon.");
  btn.onclick = () => busy(btn, async () => {
    const until = st.passed ? addDaysFrom(st.valid_until, PASSED_EXTEND) : addMonths(st.valid_until, 6);
    const { error } = await sb.from("profiles").update({ valid_until: until }).eq("id", st.id);
    if (error) throw error;
    st.valid_until = until;
    toast(`${fullName(st)}: Zugang verlängert bis ${fmtUntil(until)}.`);
    render();
  });
  return el("span", { class: "access" }, el("span", { class: "access-badge " + info.cls }, info.text), " ", btn);
}

async function setStudentStatus(st, status, finishedAt) {
  const patch = { status };
  if (finishedAt !== undefined) patch.finished_at = finishedAt;   // nur beim Abschließen/Deaktivieren/Reaktivieren
  const { error } = await sb.from("profiles").update(patch).eq("id", st.id);
  if (error) throw error;
  const msg = status === "active" ? "aktiviert" : finishedAt ? "ins Archiv verschoben (Ausbildung abgeschlossen)" : "deaktiviert";
  toast(`${fullName(st)} wurde ${msg}.`);
  closeModal();
  render();
}

async function deleteStudent(st) {
  if (!confirm(`${fullName(st)} endgültig löschen?\n\nDas Konto und ALLE Fahrstunden-Einträge dieser Person werden gelöscht. Das kann nicht rückgängig gemacht werden.`)) return;
  const { error } = await sb.rpc("delete_student", { p_id: st.id });
  if (error) throw error;
  toast(`${fullName(st)} wurde gelöscht.`);
  closeModal();
  render();
}

// Schnell-Häkchen: Schüler darf unbegrenzt anfragen (an) oder nur den Standard (aus)
function moreToggle(st) {
  const box = el("input", { type: "checkbox", style: "width:20px;height:20px", "aria-label": `${fullName(st)} darf mehr anfragen` });
  box.checked = st.max_open === 0;
  const own = st.max_open > 0;
  box.addEventListener("change", async () => {
    const v = box.checked ? 0 : null;
    const { error } = await sb.from("profiles").update({ max_open: v }).eq("id", st.id);
    if (error) { box.checked = !box.checked; return fail(error); }
    st.max_open = v;
    hint.textContent = "";
    toast(box.checked ? `${fullName(st)} darf jetzt unbegrenzt anfragen.` : `${fullName(st)}: wieder Standard (${state.settings.max_open || "∞"}).`);
  });
  const hint = el("span", { class: "small muted" }, own ? ` ${st.max_open}` : "");
  return el("label", { class: "check", style: "margin:0;align-items:center" }, box, hint);
}

// Höchstzahl Termine PRO WOCHE: null = Standard, 0 = unbegrenzt, sonst Zahl
const limitLabel = (v) => (v === null || v === undefined ? `Standard (${state.settings.max_open || "∞"})` : v === 0 ? "∞ unbegrenzt" : String(v));
// Für einen Zeitraum höchstens so viele Fahrstunden anfragen (außerhalb gilt weiter die normale Grenze)
// Uhrzeit-Grenzen je Schüler/in: in diesen Uhrzeiten höchstens X Fahrstunden pro Woche; außerhalb gelten die allgemeinen Regeln
function periodLimits(st) {
  const box = el("div", { style: "margin-top:12px" });
  const hm = (t) => String(t || "").slice(0, 5);
  async function draw() {
    const [tl, old] = await Promise.all([
      sb.from("student_time_limits").select("id,from_time,to_time,max_count").eq("student_id", st.id).order("from_time"),
      sb.from("student_limits").select("id,from_day,to_day,max_count").eq("student_id", st.id).order("from_day"),
    ]);
    if (tl.error) return box.replaceChildren(el("p", { class: "muted small" }, "Uhrzeit-Grenzen noch nicht verfügbar (Datenbank-Update fehlt)."));
    const from = el("input", { type: "time", step: 900, value: "14:00" });
    const to = el("input", { type: "time", step: 900, value: "18:00" });
    const max = el("input", { type: "number", min: 0, max: 50, value: 1, style: "max-width:90px" });
    const add = el("button", { class: "btn small" }, "Hinzufügen");
    add.onclick = () => busy(add, async () => {
      const f = normTime(from.value, true), t = normTime(to.value, true);
      if (!f || !t || t <= f) throw new Error("Bitte gültige Uhrzeiten wählen (bis später als von)");
      if ((tl.data || []).some((x) => f < hm(x.to_time) && t > hm(x.from_time))) throw new Error("Überschneidet sich mit einer vorhandenen Uhrzeit-Grenze");
      const { error: e } = await sb.from("student_time_limits").insert({ student_id: st.id, from_time: f, to_time: t, max_count: Math.max(0, Math.min(50, +max.value || 0)) });
      if (e) throw e;
      toast("Uhrzeit-Grenze gespeichert."); draw();
    });
    const rm = (table, id) => { const b = el("button", { class: "btn small ghost danger-text" }, "Entfernen");
      b.onclick = () => busy(b, async () => { const { error: e } = await sb.from(table).delete().eq("id", id); if (e) throw e; draw(); }); return b; };
    box.replaceChildren(
      el("b", {}, "🕐 Nach Uhrzeit begrenzen"),
      el("p", { class: "muted small", style: "margin:2px 0 6px" }, "Zwischen diesen Uhrzeiten darf der/die Schüler/in höchstens so viele Fahrstunden pro Woche anfragen (0 = gar nicht). Außerhalb gelten die allgemeinen Regeln von oben."),
      (tl.data || []).map((x) => el("div", { class: "done-row", style: "justify-content:space-between" },
        el("span", {}, `${hm(x.from_time)} – ${hm(x.to_time)} Uhr: ${x.max_count ? `höchstens ${x.max_count} pro Woche` : "gar nicht"}`), rm("student_time_limits", x.id))),
      el("div", { class: "row" }, el("div", {}, el("label", {}, "Von"), from), el("div", {}, el("label", {}, "Bis"), to), el("div", {}, el("label", {}, "Höchstens / Woche"), max)),
      el("div", { class: "actions" }, add),
      // Frühere Grenzen nach Datum (nur noch anzeigen und entfernen)
      !old.error && (old.data || []).length ? [el("p", { class: "small", style: "margin:10px 0 2px" }, el("b", {}, "Ältere Grenzen nach Datum")),
        old.data.map((x) => el("div", { class: "done-row", style: "justify-content:space-between" },
          el("span", {}, `${fmtDayStr(x.from_day)} – ${fmtDayStr(x.to_day)}: höchstens ${x.max_count}`), rm("student_limits", x.id)))] : null);
  }
  draw();
  return box;
}
function limitControl(st) {
  const name = "limit-" + st.id;
  const mk = (value, text) => { const r = el("input", { type: "radio", name, value }); return { r, node: el("label", { class: "check" }, r, text) }; };
  const std = mk("std", `Standard für alle (${state.settings.max_open || "unbegrenzt"})`);
  const own = mk("own", "Eigene Anzahl:");
  const inf = mk("inf", "Unbegrenzt (z. B. Prüfungsvorbereitung)");
  const num = el("input", { type: "number", min: 1, max: 50, value: st.max_open > 0 ? st.max_open : 5, style: "width:90px;margin-left:8px" });
  own.node.append(num);
  (st.max_open === null || st.max_open === undefined ? std : st.max_open === 0 ? inf : own).r.checked = true;
  num.addEventListener("focus", () => (own.r.checked = true));
  const save = el("button", { class: "btn small" }, "Speichern");
  save.onclick = () => busy(save, async () => {
    const v = std.r.checked ? null : inf.r.checked ? 0 : Math.max(1, Math.min(50, +num.value || 1));
    const { error } = await sb.from("profiles").update({ max_open: v }).eq("id", st.id);
    if (error) throw error;
    st.max_open = v;
    state.renderOnClose = true;
    toast(`${fullName(st)}: ${limitLabel(v)} Termine pro Woche.`);
  });
  return el("div", {},
    el("h3", {}, "Wie viele Termine darf diese/r Schüler/in gleichzeitig haben?"),
    el("p", { class: "muted small" }, "Gezählt werden Termine – egal wie lang: offene Anfragen + anstehende bestätigte Termine. Was du selbst einträgst, ist nie begrenzt."),
    std.node, own.node, inf.node, el("div", { class: "actions" }, save));
}

function openEditStudent(st) {
  const f = profileFields(st);
  const save = el("button", { class: "btn" }, "Speichern");
  save.onclick = () => busy(save, async () => {
    const v = f.values();
    if (!v.first_name || !v.last_name) throw new Error("Bitte Vor- und Nachnamen angeben");
    const { error } = await sb.from("profiles").update(v).eq("id", st.id);
    if (error) throw error;
    toast("Gespeichert.");
    Object.assign(st, v);
    openStudent(st);
  });
  openModal("Daten bearbeiten – " + fullName(st), f.node,
    el("div", { class: "actions" }, save, el("button", { class: "btn ghost", onclick: () => openStudent(st) }, "Zurück")));
}

// Schüler-Infos per ID öffnen (aus Heute, Kalender, Termin-Details)
const STUDENT_FIELDS = "id,first_name,last_name,email,phone,license_class,needs_glasses,is_conversion,max_open,role,status,valid_until,created_at,finished_at";
async function openStudentById(id) {
  if (!id) return;
  const { data, error } = await sb.from("profiles").select(STUDENT_FIELDS).eq("id", id).single();
  if (error) return fail(error);
  openStudent(data);
}

// Kurzübersicht: wie viele Prüfungen, wann, bestanden oder nicht
function examSummary(exams) {
  if (!exams.length) return null;
  return el("div", { class: "card", style: "padding:10px 14px" },
    examCountLines(exams),
    el("div", { class: "small", style: "margin-top:4px" }, exams.map((e) => `${EXAM_ICON[e.kind] || "🎓"} ${fmtDay(e.exam_at)}: ${e.result === "passed" ? "bestanden" : e.result === "failed" ? "nicht bestanden" : "offen"}`).join(" · ")));
}

async function openStudent(st) {
  const [{ data, error }, { data: stExams }] = await Promise.all([
    sb.from("bookings").select("id,status,student_note,admin_reply,meeting_point,actual_minutes,cancel_reason,late_cancel,lesson_type,lesson_topics,student_feedback,slots(id,starts_at,duration_min)").eq("student_id", st.id),
    sb.from("exams").select("id,kind,exam_at,result").eq("student_id", st.id).order("exam_at"),
  ]);
  if (error) return fail(error);
  // Übergebene Schüler/innen: auch die Fahrstunden bei früheren Fahrlehrer/innen (nur lesen, mit Vermerk „bei …“)
  const prev = await sb.rpc("student_lessons_all", { p_student: st.id });
  if (!prev.error) for (const x of prev.data || []) if (x.teacher_id !== state.profile.id && !data.some((y) => y.id === x.id))
    data.push({ id: x.id, status: x.status, actual_minutes: x.actual_minutes, lesson_type: x.lesson_type, late_cancel: x.late_cancel, cancel_reason: x.cancel_reason,
      lesson_topics: x.lesson_topics, _teacher: x.teacher_name, slots: { id: null, starts_at: x.starts_at, duration_min: x.duration_min } });
  st.passed = (stExams || []).some((e) => e.kind === "praxis" && e.result === "passed");
  const rows = data.filter((b) => b.slots).sort((a, b) => b.slots.starts_at.localeCompare(a.slots.starts_at));

  // Ausbildung abgeschlossen → Archiv; Deaktivieren (z. B. Fahrlehrerwechsel) → eigene Liste; beides wieder rückgängig zu machen
  const block = el("button", { class: "btn ok" }, "🎓 Ausbildung abgeschlossen");
  block.onclick = () => busy(block, async () => {
    if (!confirm(`Ausbildung von ${fullName(st)} abschließen? Er/sie kommt ins Archiv, erscheint nicht mehr in den Auswahllisten und kann keine Fahrstunden mehr buchen. Alle Daten bleiben gespeichert.`)) return;
    await setStudentStatus(st, "blocked", new Date().toISOString());
  });
  const deact = el("button", { class: "btn" }, "🔒 Deaktivieren");
  deact.onclick = () => busy(deact, async () => {
    if (!confirm(`${fullName(st)} deaktivieren (Ausbildung NICHT abgeschlossen, z. B. Fahrlehrerwechsel)? Er/sie kann keine Fahrstunden mehr buchen und erscheint nicht mehr in den Auswahllisten. Alle Daten bleiben gespeichert, du kannst ihn/sie jederzeit wieder aktivieren.`)) return;
    await setStudentStatus(st, "blocked", null);
  });
  const unblock = el("button", { class: "btn ok" }, "↩️ Wieder aktivieren");
  unblock.onclick = () => busy(unblock, () => setStudentStatus(st, "active", null));
  const del = el("button", { class: "btn danger" }, "🗑 Endgültig löschen");
  del.onclick = () => busy(del, () => deleteStudent(st));
  const edit = el("button", { class: "btn small ghost", onclick: () => openEditStudent(st) }, "✏️ Daten bearbeiten");

  // Große Knöpfe wie in „Heute“
  const qb = quickBtn;
  const wa = waNumber(st.phone);
  const lessonList = rows.length ? rows.map((b) => el("div", { class: "list-item" + (b._teacher ? " other-teacher" : " clickable"), onclick: b._teacher ? null : () => openAdminSlot(b.slots.id) },
      el("div", { class: "head" },
        el("span", {}, `${fmtDay(b.slots.starts_at)} ${fmtRange(b.slots.starts_at, b.slots.duration_min)}`, topicIcons(b.lesson_topics)),
        el("span", { class: "badge " + b.status }, b.actual_minutes !== null ? "✓ Gefahren" : STATUS_TEXT[b.status])),
      b._teacher ? el("div", { class: "small" }, `👤 bei ${b._teacher}`) : null,
      b.actual_minutes !== null ? el("div", { class: "small" }, `Gefahren: ${fmtMinutes(b.actual_minutes)} · ${typeLabel(b.lesson_type)}`) : null,
      b.late_cancel ? el("span", { class: "badge late" }, "Fehlstunde – kostenpflichtig") : null,
      b.cancel_reason ? el("div", { class: "small muted" }, "Grund: ", b.cancel_reason) : null,
      b._teacher ? null : lateFix(b, () => openStudent(st))))
    : el("p", { class: "muted" }, "Noch keine Fahrstunden.");
  const examNode = await examCard(st, true);
  const tabs = paneTabs([
    ["Übersicht", [el("h3", { class: "sec-title" }, "🚗 Fahrstunden-Übersicht"), feelHistory(st), lessonOverview(st, data, stExams || []), studentProfileCard(st, rows),
      el("div", { class: "done-row" }, exportButtons(st, data))]],
    [`Fahrstunden (${rows.length})`, [lessonList]],
    ["Prüfungen", [examSummary(stExams || []), examNode]],
    ["Zugang & Grenzen", [
      el("h3", { class: "access-sec" }, "⏳ Zugang"),
      el("p", { class: "muted small" }, st.passed
        ? "🎉 Prüfung bestanden: Der Zugang läuft noch 6 Wochen ab der Prüfung und wird dann gesperrt (ohne Schonfrist). Verlängern geht nur um 4 Wochen."
        : "Nach der Freischaltung gilt der Zugang 1 Jahr. Danach 4 Wochen Schonfrist, dann wird er gesperrt (Daten bleiben). Verlängern geht jederzeit."),
      accessCell(st),
      el("hr"),
      el("div", { class: "limit-sec" }, limitControl(st), periodLimits(st)),
      el("hr"),
      el("h3", {}, "Ausbildung"),
      el("p", { class: "muted small" }, st.status === "blocked"
        ? (st.finished_at ? `🎓 Ausbildung abgeschlossen am ${fmtDay(st.finished_at)} – im Archiv. Kann keine Fahrstunden mehr buchen, die Daten bleiben gespeichert.`
          : "🔒 Deaktiviert – kann keine Fahrstunden mehr buchen, die Daten bleiben gespeichert.")
        : "Ausbildung abgeschlossen → Archiv. Deaktivieren → z. B. bei Fahrlehrerwechsel (Ausbildung nicht abgeschlossen). Löschen entfernt alles endgültig."),
      el("div", { class: "actions" }, st.status === "blocked" ? unblock : [block, deact], del),
      el("hr"),
      el("h3", {}, "🔀 Fahrlehrerwechsel"),
      el("p", { class: "muted small" }, "Schüler/in an eine/n Kollegen/Kollegin übergeben – z. B. bei Fahrlehrerwechsel oder falscher Auswahl bei der Anmeldung."),
      el("div", { class: "actions" }, el("button", { class: "btn", onclick: () => openTransfer(st) }, "🔀 An anderen Fahrlehrer übergeben"))]],
  ]);
  openModal(fullName(st),
    el("div", { class: "done-row" }, studentTags(st)),
    lastLessonBox(rows),
    el("div", { class: "quick-row" },
      qb("add", "✍️", "Nachtragen", "gefahren oder krank", () => openBackfill(st)),
      qb("exam", "🎓", "Prüfung", "Termin & Ergebnis", () => revealAndScroll(document.querySelector("dialog .exam-card"), "start")),
      qb("cal", "📈", "Ausbildung", "Ausbildungsstand", () => { state.trainingStudent = st.id; closeModal(); setTimeout(() => goTab("training"), 50); }),
      wa ? qb("wa", "💬", "WhatsApp", "Nachricht schreiben", () => window.open(`https://wa.me/${wa}?text=${encodeURIComponent(`Hallo ${st.first_name || ""},\n`)}`, "_blank", "noopener"))
         : qb("", "✏️", "Daten", "bearbeiten", () => openEditStudent(st)),
      wa ? qb("call", "📞", "Anrufen", st.phone || "", () => (location.href = "tel:+" + wa)) : null,
      st.role === "student" && !state.readonly ? qb("", "🔀", "Übergeben", "an Kollegen/Kollegin", () => openTransfer(st)) : null),
    tabs.node);
  modal.classList.add("full-page");  // Schüler-Seite: ganze Seite statt kleines Fenster
  modal.scrollTop = 0;
}

/* ---------------- Haupt-Admin: Fahrlehrer verwalten ---------------- */

const slugify = (t) => (t || "").toLowerCase()
  .replace(/ä/g, "ae").replace(/ö/g, "oe").replace(/ü/g, "ue").replace(/ß/g, "ss")
  .replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 30);
function randomPassword() {
  const chars = "abcdefghjkmnpqrstuvwxyz23456789";
  const a = new Uint32Array(8);
  crypto.getRandomValues(a);
  return Array.from(a, (n) => chars[n % chars.length]).join("");
}
const appLink = () => location.origin + location.pathname;

// Haupt-Admin / Fahrschul-Admin: Werden Krankheitstage von Schüler/innen (mit Attest) für diese/n Kollegen/in bezahlt?
function sickPayToggle(t) {
  if (t.is_owner || t.is_school_admin) return el("div", { class: "small muted", style: "margin-top:4px" }, "🤒 Schüler/in krank (mit Attest): immer bezahlt");
  const cb = el("input", { type: "checkbox", checked: !!t.sick_pay });
  cb.addEventListener("change", async () => {
    cb.disabled = true;
    const { error } = await sb.rpc("set_teacher_sick_pay", { p_id: t.id, p_on: cb.checked });
    cb.disabled = false;
    if (error) { cb.checked = !cb.checked; return fail(error); }
    t.sick_pay = cb.checked;
    toast(cb.checked ? `${fullName(t)}: Schüler/in krank mit Attest wird bezahlt.` : `${fullName(t)}: Schüler/in krank wird nicht bezahlt.`);
  });
  return el("label", { class: "check", style: "margin:6px 0 0" }, cb, el("span", { class: "small" }, "🤒 Schüler/in krank (mit Attest) bezahlt – als Sondertätigkeit in Kontrolle und Abrechnung"));
}
async function ownerTeachers() {
  // Fahrlehrer/innen haben keine Zuordnung zu einem Fahrlehrer – hier NICHT myProfiles() benutzen (die Datenbank zeigt nur, was ich sehen darf)
  const { data: all, error } = await sb.from("profiles")
    .select("id,first_name,last_name,email,slug,status,is_owner,is_school_admin,school_id,valid_until,created_at,sick_pay").eq("role", "teacher").order("last_name");
  if (error) throw error;
  const owner = isOwner(), me = state.profile.id;
  // Fahrschul-Admin sieht nur die Fahrlehrer seiner eigenen Fahrschule
  const teachers = owner ? all : all.filter((t) => t.school_id === me);

  // Neuen Fahrlehrer anlegen
  const first = el("input", { autocomplete: "off" });
  const last = el("input", { autocomplete: "off" });
  const email = el("input", { type: "email", autocomplete: "off" });
  const pw = el("input", { value: randomPassword(), autocomplete: "off", minlength: 6 });
  const slug = el("input", { placeholder: "z. B. mehmet", autocomplete: "off" });
  let slugTouched = false;
  slug.addEventListener("input", () => (slugTouched = true));
  first.addEventListener("input", () => { if (!slugTouched) slug.value = slugify(first.value); });
  const linkPreview = el("div", { class: "small muted" });
  const updatePreview = () => (linkPreview.textContent = "Interne Kennung: " + (slugify(slug.value) || "…") + " · Alle nutzen denselben Link: " + appLink());
  [first, slug].forEach((i) => i.addEventListener("input", updatePreview));
  updatePreview();

  const asSchool = el("input", { type: "checkbox" });
  const holState = stateSelect((state.settings && state.settings.holiday_state) || "");   // 🎉 Bundesland für die Feiertage
  // Nutzungsdauer gleich beim Anlegen (später jederzeit über „⏳“ änderbar)
  const validFor = el("select", {}, [["12", "1 Jahr"], ["6", "6 Monate"], ["3", "3 Monate"], ["1", "1 Monat"], ["0", "♾️ Unbegrenzt"]].map(([v, t]) => el("option", { value: v }, t)));
  const btn = el("button", { class: "btn ok" }, "Fahrlehrer anlegen");
  asSchool.addEventListener("change", () => (btn.textContent = asSchool.checked ? "Fahrschul-Admin anlegen" : "Fahrlehrer anlegen"));
  btn.onclick = () => busy(btn, async () => {
    const v = { first: first.value.trim(), last: last.value.trim(), email: email.value.trim(), pw: pw.value, slug: slugify(slug.value), school: owner && asSchool.checked };
    if (!v.first || !v.last) throw new Error("Bitte Vor- und Nachnamen angeben");
    if (!v.email.includes("@")) throw new Error("Bitte eine gültige E-Mail angeben");
    if (v.pw.length < 6) throw new Error("Passwort: mindestens 6 Zeichen");
    if (v.slug.length < 2) throw new Error("Kürzel: mindestens 2 Zeichen");
    if (teachers.some((t) => t.slug === v.slug)) throw new Error("Dieses Kürzel ist schon vergeben");
    // Konto mit einem zweiten, unabhängigen Zugang anlegen – deine eigene Anmeldung bleibt bestehen
    const tmp = window.supabase.createClient(cfg.SUPABASE_URL, cfg.SUPABASE_ANON_KEY,
      { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false, storageKey: "fsp-tmp" } });
    const { data: su, error: e1 } = await tmp.auth.signUp({ email: v.email, password: v.pw, options: { data: { first_name: v.first, last_name: v.last } } });
    if (e1) throw e1;
    if (!su.user || (su.user.identities && su.user.identities.length === 0)) throw new Error("Mit dieser E-Mail gibt es schon ein Konto.");
    const { error: e2 } = await sb.rpc("create_teacher", { p_id: su.user.id, p_slug: v.slug, p_first: v.first, p_last: v.last, p_school_admin: v.school });
    if (e2) throw e2;
    if (holState.value) await sb.rpc("set_teacher_state", { p_id: su.user.id, p_state: holState.value });   // sonst fragt die App beim ersten Anmelden
    if (+validFor.value > 0) {
      const { error: e3 } = await sb.rpc("set_teacher_valid", { p_id: su.user.id, p_until: addMonths(dateInput(new Date()), +validFor.value) });
      if (e3) toast("Angelegt – die Nutzungsdauer bitte in der Liste über ⏳ eintragen.", true);
    }
    showTeacherCredentials(v, !su.session);
  });

  const row = (t) => {
    const toggle = el("button", { class: "btn small " + (t.status === "active" ? "danger" : "ok") }, t.status === "active" ? "Sperren" : "Freischalten");
    toggle.onclick = () => busy(toggle, async () => {
      if (t.status === "active" && !confirm(t.is_school_admin
        ? `Fahrschule von ${fullName(t)} sperren? Der Fahrschul-Admin, alle seine Fahrlehrer und deren Schüler sehen dann nichts mehr, bis du wieder freischaltest.`
        : `${fullName(t)} sperren? Er und alle seine Schüler/innen sehen dann nichts mehr, bis du ihn wieder freischaltest.`)) return;
      const { error } = await sb.rpc("set_teacher_status", { p_id: t.id, p_status: t.status === "active" ? "blocked" : "active" });
      if (error) throw error;
      render();
    });
    const pwBtn = el("button", { class: "btn small ghost", onclick: () => openTeacherPassword(t) }, "🔑 Neues Passwort");
    const del = el("button", { class: "btn small danger" }, "Löschen");
    del.onclick = () => busy(del, async () => {
      const typed = prompt(`ACHTUNG: ${fullName(t)} wird mit ALLEN seinen Schülern, Terminen und Fahrstunden endgültig gelöscht.\n\nZum Bestätigen den Vornamen „${t.first_name}“ eintippen:`);
      if (typed === null) return;
      if (typed.trim().toLowerCase() !== (t.first_name || "").toLowerCase()) throw new Error("Name stimmt nicht – nichts gelöscht.");
      const { error } = await sb.rpc("delete_teacher", { p_id: t.id });
      if (error) throw error;
      toast(`${fullName(t)} wurde gelöscht.`);
      render();
    });
    return el("div", { class: "list-item" },
      el("div", { class: "head" },
        el("div", {}, el("b", {}, fullName(t)), " ",
          t.is_owner ? el("span", { class: "badge admin" }, "Haupt-Admin") : null,
          t.is_school_admin ? el("span", { class: "badge admin" }, "Fahrschul-Admin") : null,
          t.is_owner ? null : (() => { const i = accessInfo(t.valid_until, false); return el("div", { style: "margin-top:4px" }, el("span", { class: "access-badge " + i.cls }, "⏳ " + i.text)); })(),
          t.status !== "active" ? el("span", { class: "badge rejected" }, "Gesperrt") : null,
          el("div", { class: "small muted" }, t.email || ""),
          sickPayToggle(t)),
        t.is_owner ? null : el("div", { class: "actions", style: "margin:0" },
          el("button", { class: "btn small ghost", onclick: () => openTeacherValidity(t) }, "⏳ Laufzeit"), pwBtn, toggle, del)));
  };

  // Haupt-Admin: eigene Fahrschule + je Fahrschul-Admin eine eigene Gruppe; Fahrschul-Admin: nur seine Fahrlehrer
  const schools = owner ? teachers.filter((t) => t.is_school_admin) : [];
  const ownSchool = owner ? teachers.filter((t) => !t.is_school_admin && !t.school_id) : teachers;
  return el("div", {},
    el("div", { class: "card" },
      el("h2", {}, owner ? "Neuen Fahrlehrer anlegen" : "Neuen Fahrlehrer für deine Fahrschule anlegen"),
      el("p", { class: "muted small" }, "Der Fahrlehrer bekommt einen eigenen Bereich mit eigenen Schülern, Terminen und Einstellungen. Du siehst seine Schüler/innen nicht – und er deine nicht."),
      el("div", { class: "row" },
        el("div", {}, el("label", {}, "Vorname"), first),
        el("div", {}, el("label", {}, "Nachname"), last)),
      el("label", {}, "E-Mail (zum Anmelden)"), email,
      el("div", { class: "row" },
        el("div", {}, el("label", {}, "Passwort (mind. 6 Zeichen)"),
          el("div", { class: "linkbox" }, pw, el("button", { type: "button", class: "btn ghost", title: "Neues Passwort erzeugen", onclick: () => (pw.value = randomPassword()) }, "🎲"))),
        el("div", {}, el("label", {}, "Kürzel (intern)"), slug)),
      linkPreview,
      el("label", {}, "⏳ Nutzungsdauer (später jederzeit änderbar)"), validFor,
      el("label", {}, "🎉 Bundesland (für die Feiertage)"), holState,
      owner ? el("label", { class: "check", style: "margin-top:12px" }, asSchool,
        el("span", {}, el("b", {}, "Als Fahrschul-Admin anlegen"), " – für eine andere Fahrschule. Darf eigene Fahrlehrer anlegen, sperren und löschen, sieht aber nichts von dir oder anderen Fahrschulen.")) : null,
      el("div", { class: "actions" }, btn)),
    el("div", { class: "card" },
      el("h2", {}, owner ? `Deine Fahrschule (${ownSchool.length})` : `Deine Fahrlehrer (${ownSchool.length})`),
      el("p", { class: "muted small" }, "Sperren: Der Fahrlehrer und seine Schüler/innen sehen nichts mehr, bis du ihn wieder freischaltest – die Daten bleiben erhalten. Löschen: Fahrlehrer mit allen Schülern und Terminen endgültig entfernen."),
      ownSchool.length ? ownSchool.map(row) : el("p", { class: "muted" }, "Noch keine Fahrlehrer angelegt."),
      el("p", { class: "muted small" }, "Alle nutzen denselben Link: ", el("code", {}, appLink()))),
    schools.map((a) => {
      const list = teachers.filter((t) => t.school_id === a.id);
      return el("div", { class: "card" },
        el("h2", {}, `🏫 Fahrschule ${fullName(a)} (${list.length} Fahrlehrer)`),
        el("p", { class: "muted small" }, "Sperren des Fahrschul-Admins sperrt die ganze Fahrschule. Löschen geht erst, wenn keine Fahrlehrer mehr darin sind."),
        row(a),
        list.length ? list.map(row) : el("p", { class: "muted small" }, "Noch keine Fahrlehrer in dieser Fahrschule."));
    }),
  );
}

// Haupt-Admin: Laufzeit (Abo) eines Fahrlehrers / Fahrschul-Admins festlegen oder verlängern
function openTeacherValidity(t) {
  const date = el("input", { type: "date", value: t.valid_until || dateInput(new Date()) });
  const quick = (label, months) => el("button", { type: "button", class: "btn small ghost", onclick: () => (date.value = addMonths(t.valid_until, months)) }, label);
  const saveAs = async (until) => {
    const { error } = await sb.rpc("set_teacher_valid", { p_id: t.id, p_until: until });
    if (error) throw error;
    closeModal();
    toast(until ? `${fullName(t)}: gültig bis ${fmtUntil(until)}.` : `${fullName(t)}: unbegrenzt.`);
    render();
  };
  const save = el("button", { class: "btn ok" }, "Speichern");
  save.onclick = () => busy(save, () => { if (!date.value) throw new Error("Bitte ein Datum wählen"); return saveAs(date.value); });
  const unlimited = el("button", { class: "btn ghost" }, "♾️ Unbegrenzt");
  unlimited.onclick = () => busy(unlimited, () => saveAs(null));
  const i = accessInfo(t.valid_until, false);
  openModal(`⏳ Laufzeit – ${fullName(t)}`,
    el("p", {}, "Aktuell: ", el("span", { class: "access-badge " + i.cls }, i.text)),
    el("p", { class: "muted small" }, t.is_school_admin
      ? "Gilt für die ganze Fahrschule: Läuft sie ab, sind auch alle Fahrlehrer dieser Fahrschule und deren Schüler gesperrt. Die Daten bleiben erhalten."
      : "Läuft die Laufzeit ab, sind der Fahrlehrer und seine Schüler/innen gesperrt. Die Daten bleiben erhalten – nach einer Verlängerung geht es weiter."
        + (isSchoolAdmin() ? " Hinweis: Deine Fahrlehrer laufen nie länger als deine eigene Fahrschule." : "")),
    el("label", {}, "Verlängern um"),
    el("div", { class: "chips" }, quick("+1 Monat", 1), quick("+3 Monate", 3), quick("+6 Monate", 6), quick("+1 Jahr", 12)),
    el("label", {}, "Gültig bis (einschließlich)"), date,
    el("div", { class: "actions" }, save, unlimited, el("button", { class: "btn ghost", onclick: closeModal }, "Abbrechen")));
}

// Fahrlehrer hat sein Passwort vergessen: Haupt-Admin setzt ein neues (lesen kann man Passwörter nie)
function openTeacherPassword(t) {
  const pw = el("input", { value: randomPassword(), autocomplete: "off", minlength: 6 });
  const btn = el("button", { class: "btn" }, "Neues Passwort setzen");
  btn.onclick = () => busy(btn, async () => {
    if (pw.value.length < 6) throw new Error("Mindestens 6 Zeichen");
    const { error } = await sb.rpc("owner_set_teacher_password", { p_id: t.id, p_password: pw.value });
    if (error) throw error;
    const text = `Hallo ${t.first_name}, dein Passwort für den Easy Fahrstundenplaner wurde zurückgesetzt.\n\n` +
      `Anmelden: ${appLink()}\nE-Mail: ${t.email}\nNeues Passwort: ${pw.value}\n\nBitte ändere es nach der Anmeldung unter „Einstellungen“.`;
    openModal(`✓ Neues Passwort für ${fullName(t)}`,
      el("div", { class: "note", style: "white-space:pre-wrap" }, text),
      el("div", { class: "actions" },
        el("button", { class: "btn", onclick: () => copyText(text, "Kopiert.") }, "📋 Kopieren"),
        el("a", { class: "btn ok", href: "https://wa.me/?text=" + encodeURIComponent(text), target: "_blank", rel: "noopener" }, "💬 Per WhatsApp senden"),
        el("button", { class: "btn ghost", onclick: closeModal }, "Schließen")));
  });
  openModal(`🔑 Neues Passwort – ${fullName(t)}`,
    el("p", { class: "muted small" }, "Passwörter sind verschlüsselt gespeichert und können von niemandem gelesen werden. Du kannst aber ein neues setzen – das alte gilt dann nicht mehr."),
    el("label", {}, "Neues Passwort (mind. 6 Zeichen)"),
    el("div", { class: "linkbox" }, pw, el("button", { type: "button", class: "btn ghost", title: "Neues Passwort erzeugen", onclick: () => (pw.value = randomPassword()) }, "🎲")),
    el("div", { class: "actions" }, btn, el("button", { class: "btn ghost", onclick: closeModal }, "Abbrechen")));
}

function showTeacherCredentials(v, needsConfirm) {
  state.renderOnClose = true;
  const text = `Hallo ${v.first}, hier sind deine Zugangsdaten für den Easy Fahrstundenplaner:\n\n` +
    `Anmelden: ${appLink()}\nE-Mail: ${v.email}\nPasswort: ${v.pw}\n\n` +
    `Deine Schüler/innen nutzen denselben Link und wählen bei der Registrierung „${v.first}“ als Fahrlehrer aus.\n\n` +
    (v.school ? `Du bist Fahrschul-Admin: Unter „Fahrlehrer“ kannst du die Fahrlehrer deiner Fahrschule selbst anlegen und verwalten.\n\n` : "") +
    `Bitte ändere dein Passwort nach der ersten Anmeldung unter „Einstellungen“.`;
  openModal(`✓ ${v.first} ${v.last} angelegt`,
    el("p", {}, "Schick ihm diese Zugangsdaten – z. B. per WhatsApp:"),
    el("div", { class: "note", style: "white-space:pre-wrap" }, text),
    needsConfirm ? el("div", { class: "notice" }, "Hinweis: In Supabase ist die E-Mail-Bestätigung aktiv. Er muss zuerst den Link in der Bestätigungs-E-Mail anklicken, bevor er sich anmelden kann.") : null,
    el("div", { class: "actions" },
      el("button", { class: "btn", onclick: () => copyText(text, "Zugangsdaten kopiert.") }, "📋 Alles kopieren"),
      el("a", { class: "btn ok", href: "https://wa.me/?text=" + encodeURIComponent(text), target: "_blank", rel: "noopener" }, "💬 Per WhatsApp senden"),
      el("button", { class: "btn ghost", onclick: closeModal }, "Schließen")));
}

/* ---------------- Fahrlehrer: Schüler-Link ---------------- */

function loadQrLib() {
  if (window.QRCode) return Promise.resolve();
  return new Promise((ok, bad) => {
    const sc = document.createElement("script");
    sc.src = "https://cdnjs.cloudflare.com/ajax/libs/qrcodejs/1.0.0/qrcode.min.js";
    sc.onload = ok; sc.onerror = bad;
    document.head.append(sc);
  });
}
function copyText(text, what = "Kopiert.") {
  return navigator.clipboard.writeText(text).then(() => toast(what), () => toast("Kopieren nicht möglich – bitte manuell markieren.", true));
}
function linkBox(link, shareText) {
  const input = el("input", { readonly: true, value: link, onclick: (e) => e.target.select() });
  const qr = el("div", { class: "qr" });
  loadQrLib().then(() => new window.QRCode(qr, { text: link, width: 180, height: 180 })).catch(() => qr.remove());
  return el("div", {},
    el("div", { class: "linkbox" }, input, el("button", { class: "btn", onclick: () => copyText(link, "Link kopiert.") }, "Kopieren")),
    el("div", { class: "actions" },
      navigator.share ? el("button", { class: "btn ghost", onclick: () => navigator.share({ title: "Easy Fahrstundenplaner", text: shareText, url: link }).catch(() => {}) }, "📤 Teilen") : null,
      el("a", { class: "btn ok", href: "https://wa.me/?text=" + encodeURIComponent(shareText + "\n" + link), target: "_blank", rel: "noopener" }, "💬 Per WhatsApp verschicken")),
    el("p", { class: "muted small", style: "margin-top:12px" }, "Oder den QR-Code mit dem Handy scannen lassen, z. B. direkt im Auto:"),
    qr);
}
function openLinkModal() {
  openModal("🔗 Link für Schüler",
    el("p", {}, "Ein Link für alle: Schüler öffnen ihn, tippen auf „Neu registrieren“ und wählen dort dich als Fahrlehrer aus."),
    linkBox(studentLink(), `Hallo! Hier kannst du dich für Fahrstunden anmelden. Wähle bei der Registrierung „${state.settings.display_name || "deinen Fahrlehrer"}“ als Fahrlehrer aus:`));
}

/* ---------------- Fahrlehrer: Datensicherung ---------------- */

// Supabase liefert höchstens 1000 Zeilen pro Abfrage – daher seitenweise holen
async function fetchAll(makeQuery) {
  let all = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await makeQuery().range(from, from + 999);
    if (error) throw error;
    all = all.concat(data || []);
    if (!data || data.length < 1000) return all;
  }
}
async function loadOwnData() {
  const tid = state.profile.id;
  const opt = (q) => q.then(({ data }) => data || []);   // neuere Tabellen: fehlt eine, bleibt die Sicherung trotzdem möglich
  const [settings, students, slots, bookings, progress, exams, time_off, topics, own_entries, theory_lessons, time_blocks, teacher_pay] = await Promise.all([
    sb.from("settings").select("*").eq("teacher_id", tid).maybeSingle().then(({ data, error }) => { if (error) throw error; return data; }),
    fetchAll(() => sb.from("profiles").select("*").eq("teacher_id", tid).order("last_name")),
    fetchAll(() => sb.from("slots").select("*").eq("teacher_id", tid).order("starts_at")),
    fetchAll(() => sb.from("bookings").select("*").order("created_at")), // Zugriffsregeln: nur Buchungen auf eigenen Terminen
    fetchAll(() => sb.from("training_progress").select("*").order("student_id")), // nur eigene Schüler/innen
    fetchAll(() => sb.from("exams").select("*").order("exam_at")), // nur eigene Schüler/innen
    fetchAll(() => sb.from("time_off").select("*").eq("teacher_id", tid).order("from_day")),
    fetchAll(() => sb.from("training_topics").select("*").eq("teacher_id", tid).order("sort")), // eigene Strecken/Themen
    opt(sb.from("own_entries").select("*").eq("teacher_id", tid).order("starts_at")),       // Schüler/innen ohne App
    opt(sb.from("theory_lessons").select("*").eq("teacher_id", tid).order("held_at")),
    opt(sb.from("time_blocks").select("*").eq("teacher_id", tid).order("starts_at")),
    opt(sb.from("teacher_pay").select("*").eq("teacher_id", tid)),
  ]);
  return { settings, students, slots, bookings, progress, exams, time_off, topics, own_entries, theory_lessons, time_blocks, teacher_pay };
}
const today = () => dateInput(new Date());
const backupKey = () => `fsp_backup_${state.profile && state.profile.id}`;
function lastBackup() { try { return localStorage.getItem(backupKey()); } catch { return null; } }
// Gab es in den letzten 3 Tagen eine Cloud-Sicherung? Dann ist keine Erinnerung nötig
async function cloudRecent() {
  const { data, error } = await sb.from("cloud_backups").select("created_at").order("created_at", { ascending: false }).limit(1);
  return !error && data && data[0] && Date.now() - new Date(data[0].created_at).getTime() < 3 * 86400000;
}
const backupOverdue = () => { const l = lastBackup(); return !l || Date.now() - new Date(l).getTime() > 30 * 86400000; };

// Komplette Sicherung als JSON-Datei (alle eigenen Daten, maschinenlesbar und wiederherstellbar)
async function makeBackup() {
  const d = await loadOwnData();
  const { id, email, first_name, last_name, slug } = state.profile;
  const backup = {
    app: "Fahrstundenplaner", format: 1, name: "Easy Fahrstundenplaner", // "app" = interne Kennung, nicht ändern
    created_at: new Date().toISOString(),
    teacher: { id, email, first_name, last_name, slug },
    counts: { students: d.students.length, slots: d.slots.length, bookings: d.bookings.length, progress: d.progress.length, exams: d.exams.length },
    ...d,
  };
  downloadFile(new Blob([JSON.stringify(backup, null, 2)], { type: "application/json" }), `Sicherung_Easy_Fahrstundenplaner_${today()}.json`);
  try { localStorage.setItem(backupKey(), new Date().toISOString()); } catch { /* egal */ }
  return backup.counts;
}
// Alle Fahrstunden aller eigenen Schüler als Excel-Liste (CSV)
async function exportAllLessons() {
  const d = await loadOwnData();
  const student = Object.fromEntries(d.students.map((x) => [x.id, x]));
  const slot = Object.fromEntries(d.slots.map((x) => [x.id, x]));
  const esc = (v) => `"${String(v ?? "").replace(/"/g, '""')}"`;
  const head = ["Schüler", "Klasse", "Datum", "Uhrzeit", "Geplant (Min.)", "Gefahren (Min.)", "Art", "Status", "Fehlstunde", "Grund", "Notiz Schüler", "Hinweis Fahrlehrer"];
  const rows = d.bookings.filter((b) => slot[b.slot_id] && b.status !== "cancelled")
    .sort((a, b) => slot[a.slot_id].starts_at.localeCompare(slot[b.slot_id].starts_at))
    .map((b) => {
      const s = slot[b.slot_id], p = student[b.student_id];
      return [p ? fullName(p) : "?", p && p.license_class, new Date(s.starts_at).toLocaleDateString("de-DE"), fmtRange(s.starts_at, s.duration_min),
        s.duration_min, b.actual_minutes ?? "", b.actual_minutes !== null ? LESSON_TYPES[b.lesson_type || "normal"] : "",
        b.status === "confirmed" && b.actual_minutes !== null ? "Gefahren" : STATUS_TEXT[b.status],
        b.late_cancel ? "ja" : "", b.cancel_reason, b.student_note, b.admin_reply].map(esc).join(";");
    });
  downloadFile(csvBlob([head.map(esc).join(";")].concat(rows)), `Alle_Fahrstunden_${today()}.csv`);
  return rows.length;
}
// Sicherungsdatei auswählen, prüfen, Zusammenfassung zeigen und nach Bestätigung einspielen
async function openRestore(f) {
  let data;
  try { data = JSON.parse(await f.text()); } catch { return toast("Diese Datei ist keine gültige Sicherung (.json).", true); }
  return openRestoreData(data, f.name);
}
function openRestoreData(data, label) {
  if (!data || data.app !== "Fahrstundenplaner" || !Array.isArray(data.slots) || !Array.isArray(data.bookings)) {
    return toast("Diese Datei ist keine Sicherung vom Easy Fahrstundenplaner.", true);
  }
  if (!data.teacher || data.teacher.id !== state.profile.id) {
    return toast("Diese Sicherung gehört zu einem anderen Fahrlehrer-Konto und kann hier nicht eingespielt werden.", true);
  }
  const agree = el("input", { type: "checkbox" });
  const btn = el("button", { class: "btn danger", disabled: true }, "Jetzt wiederherstellen");
  agree.addEventListener("change", () => (btn.disabled = !agree.checked));
  btn.onclick = () => busy(btn, async () => {
    const { data: res, error } = await sb.rpc("restore_backup", { p_data: data });
    if (error) throw error;
    // Eigene Einträge (ohne App, Theorie, Blockierungen, Lohn) zurückholen – nur die eigenen
    let extra = 0;
    for (const t of ["own_entries", "theory_lessons", "time_blocks", "teacher_pay"]) {
      const rows = (Array.isArray(data[t]) ? data[t] : []).filter((x) => x && x.teacher_id === state.profile.id);
      if (!rows.length) continue;
      const { error: e } = await sb.from(t).upsert(rows);
      if (e) throw e;
      extra += t === "teacher_pay" ? 0 : rows.length;
    }
    state.renderOnClose = true;
    openModal("✓ Wiederhergestellt",
      el("p", {}, `${res.students} Schüler, ${res.slots} Termine und ${res.bookings} Buchungen${extra ? ` sowie ${extra} eigene Einträge (ohne App, Theorie, Blockierungen)` : ""} wurden auf den Stand vom ${new Date(data.created_at).toLocaleString("de-DE")} gebracht.`),
      res.skipped ? el("p", { class: "muted small" }, `${res.skipped} ${res.skipped === 1 ? "Eintrag wurde" : "Einträge wurden"} übersprungen – z. B. weil ein Schülerkonto inzwischen gelöscht wurde oder ein Termin inzwischen anders vergeben ist.`) : null,
      el("div", { class: "actions" }, el("button", { class: "btn", onclick: closeModal }, "Fertig")));
  });
  const c = data.counts || { students: (data.students || []).length, slots: data.slots.length, bookings: data.bookings.length };
  openModal("📂 Sicherung wiederherstellen",
    el("p", {}, "Sicherung: ", el("b", {}, label)),
    el("p", {}, `Stand: ${new Date(data.created_at).toLocaleString("de-DE")} · ${c.students} Schüler · ${c.slots} Termine · ${c.bookings} Buchungen`),
    el("div", { class: "notice" },
      "Was passiert: Gelöschte Termine und Buchungen kommen zurück, geänderte werden auf den Stand der Sicherung zurückgesetzt. ",
      "Was du seit der Sicherung neu angelegt hast, bleibt erhalten. Schülerkonten, die inzwischen gelöscht wurden, können nicht zurückgeholt werden."),
    el("p", { class: "small" }, "Tipp: Mach vorher noch schnell eine aktuelle Sicherung – dann kannst du jederzeit zurück."),
    el("label", { class: "check" }, agree, "Ich möchte die Daten auf den Stand dieser Sicherung zurücksetzen."),
    el("div", { class: "actions" }, btn, el("button", { class: "btn ghost", onclick: closeModal }, "Abbrechen")));
}

// Automatische Sicherungen in der Cloud (gestaffelt aufgehoben, siehe Paket 21.11.2026 in schema.sql)
const cloudLabel = (x) => `${new Date(x.created_at).toLocaleDateString("de-DE", { weekday: "short", day: "2-digit", month: "2-digit" })}, ${fmtTime(x.created_at)} Uhr${x.kind === "change" ? " (nach Änderung)" : x.auto ? " (nachts)" : " (von Hand)"}`;
async function loadCloudBackup(x) {
  const { data, error } = await sb.from("cloud_backups").select("data").eq("id", x.id).single();
  if (error) throw error;
  return data.data;
}
function cloudBackupCard() {
  const list = el("div", {}, el("p", { class: "muted small" }, "Lade …"));
  const now = el("button", { class: "btn small" }, "☁️ Jetzt sichern");
  const fill = async () => {
    const { data, error } = await sb.from("cloud_backups").select("id,created_at,auto,kind,counts").order("created_at", { ascending: false });
    if (error) { list.replaceChildren(el("p", { class: "muted small" }, "Noch nicht eingerichtet.")); now.hidden = true; return; }
    list.replaceChildren(...(data.length ? data.map((x) => {
      const c = x.counts || {};
      const dl = el("button", { class: "btn small ghost" }, "⬇️ Datei");
      dl.onclick = () => busy(dl, async () => {
        const d = await loadCloudBackup(x);
        downloadFile(new Blob([JSON.stringify(d, null, 2)], { type: "application/json" }), `Sicherung_Easy_Fahrstundenplaner_${dateInput(x.created_at)}.json`);
      });
      const back = el("button", { class: "btn small ghost" }, "↩️ Wiederherstellen");
      back.onclick = () => busy(back, async () => openRestoreData(await loadCloudBackup(x), "Cloud – " + cloudLabel(x)));
      return el("div", { class: "list-item small" },
        el("div", { class: "head" }, el("span", {}, el("b", {}, cloudLabel(x)), el("div", { class: "muted" }, `${c.students ?? "?"} Schüler · ${c.slots ?? "?"} Termine · ${c.bookings ?? "?"} Buchungen`)),
          el("span", { class: "done-row", style: "margin:0" }, dl, back)));
    }) : [el("p", { class: "muted small" }, "Noch keine Sicherung – die erste kommt heute Nacht.")]));
  };
  now.onclick = () => busy(now, async () => {
    const { error } = await sb.rpc("backup_now");
    if (error) throw error;
    toast("Sicherung in der Cloud gespeichert.");
    await fill();
  });
  fill();
  return el("div", { class: "card" },
    el("h3", {}, "☁️ Automatische Sicherung"),
    el("p", { class: "muted small" }, "Alle deine Daten werden automatisch gesichert – ohne dass du etwas tun musst. Nur du siehst deine Sicherungen. Aufgehoben werden: nach Änderungen (abhaken, bestätigen, eintragen …) eine Sicherung pro Stunde für 48 Stunden · jede Nacht für 14 Tage · jede Sonntagnacht für 8 Wochen · die Nacht zum 1. des Monats für 12 Monate · „Jetzt sichern“ für 30 Tage." + (isOwner() ? " Zusätzlich wird jede Nacht eine Kopie außerhalb von Supabase in deinem privaten GitHub-Speicher abgelegt." : "")),
    el("div", { class: "actions", style: "margin:0 0 8px" }, now), list);
}

// Kurz und verständlich: Was tun bei neuem Handy, Neuinstallation oder versehentlich Gelöschtem?
function backupHelpCard() {
  return el("div", { class: "card backup-help" },
    el("h3", {}, "🛟 Daten sichern und wiederherstellen"),
    el("p", {}, el("b", {}, "📱 Neues Handy oder App neu installiert? "), "Deine Daten sind nicht weg – sie liegen sicher auf dem Server. Einfach die App öffnen und mit deiner E-Mail und deinem Passwort anmelden: Alles ist wieder da."),
    el("p", {}, el("b", {}, "🗑️ Etwas versehentlich gelöscht oder geändert? "), "Unten bei „☁️ Automatische Sicherung“ einen Stand von vorher auswählen und auf „↩️ Wiederherstellen“ tippen."),
    el("p", { class: "small muted", style: "margin:0" }, "Zusätzlich kannst du jederzeit auf Knopfdruck eine Sicherung als Datei auf dein Gerät laden („💾 Komplette Sicherung herunterladen“) und später mit „📂 Sicherung wiederherstellen …“ wieder einspielen."));
}
function backupCard() {
  const last = lastBackup();
  const btn = el("button", { class: "btn" }, "💾 Komplette Sicherung herunterladen");
  btn.onclick = () => busy(btn, async () => {
    const c = await makeBackup();
    toast(`Sicherung gespeichert: ${c.students} Schüler, ${c.slots} Termine, ${c.bookings} Buchungen.`);
    render();
  });
  const csv = el("button", { class: "btn ghost" }, "📊 Alle Fahrstunden als Excel-Liste");
  const file = el("input", { type: "file", accept: ".json,application/json", hidden: true });
  file.addEventListener("change", () => { if (file.files[0]) openRestore(file.files[0]); file.value = ""; });
  const restore = el("button", { class: "btn ghost", onclick: () => file.click() }, "📂 Sicherung wiederherstellen …");
  csv.onclick = () => busy(csv, async () => { const n = await exportAllLessons(); toast(`${n} Einträge exportiert.`); });
  return el("div", { class: "card" },
    el("h3", {}, "💾 Sicherung als Datei"),
    el("p", { class: "notice small", style: "margin:0 0 10px" }, "🧹 Automatisch aufgeräumt: Termine, Fahrstunden, Prüfungen und Urlaubstage, die älter als 15 Monate sind, werden gelöscht – ebenso Schülerkonten ohne Fahrstunde in den letzten 15 Monaten. Wer etwas länger aufheben möchte: vorher eine Sicherung herunterladen."),
    // Haupt-Admin: deutliche Mahnung; Kollegen: nur ein neutraler Hinweis (Sichern ist freiwillig)
    backupOverdue() ? el("div", { class: isOwner() ? "notice danger" : "notice" }, last
      ? `Deine letzte Datei-Sicherung auf diesem Gerät ist vom ${new Date(last).toLocaleDateString("de-DE")}.` + (isOwner() ? " Mehr als 30 Tage her – bitte neu sichern." : "")
      : isOwner() ? "Auf diesem Gerät wurde noch keine Sicherung gemacht." : "Auf diesem Gerät wurde noch keine Datei-Sicherung gemacht – bei Bedarf einfach unten auf „💾 Komplette Sicherung herunterladen“ tippen.") :
      el("p", { class: "small" }, `✓ Letzte Sicherung auf diesem Gerät: ${new Date(last).toLocaleDateString("de-DE")}`),
    el("p", { class: "muted small" },
      "Die Sicherung enthält alle deine Daten: Schüler, Termine, Buchungen, Fahrzeiten, Notizen, Ausbildungsstand und Einstellungen. ",
      "Sie wird als Datei auf dieses Gerät geladen (Mac: Ordner „Downloads“, iPhone: App „Dateien“). ",
      "Am besten zusätzlich in iCloud, Google Drive oder auf einen USB-Stick kopieren. ",
      "Zum Wiederherstellen auf „Sicherung wiederherstellen“ tippen und die Datei auswählen."),
    el("div", { class: "actions" }, btn, csv, restore, file),
    el("p", { class: "muted small" }, "Die Excel-Liste ist zum Anschauen und Abrechnen gedacht. Für eine Wiederherstellung braucht man die Sicherungsdatei (.json)."));
}

// Eigenes Passwort ändern (Fahrlehrer und Schüler)
function passwordCard() {
  const pw = el("input", { type: "password", minlength: 6, autocomplete: "new-password", placeholder: "Neues Passwort (mind. 6 Zeichen)" });
  const btn = el("button", { class: "btn ghost" }, "Passwort ändern");
  btn.onclick = () => busy(btn, async () => {
    if (pw.value.length < 6) throw new Error("Mindestens 6 Zeichen");
    const { error } = await sb.auth.updateUser({ password: pw.value });
    if (error) throw error;
    if (state.profile.must_change_password) await sb.rpc("password_changed");
    pw.value = "";
    toast("Passwort geändert.");
  });
  return el("div", { class: "card" }, el("h3", {}, "Passwort ändern"), pw, el("div", { class: "actions" }, btn));
}

/* ---------------- Admin: Einstellungen ---------------- */

// Wann dürfen Schüler anfragen? immer / gesperrt / nur an bestimmten Tagen und Uhrzeiten
// Mitteilungen an alle Schüler: neue Termine, wieder frei gewordene Termine, Knopf „Schüler hinweisen“
// Samstag als Arbeitstag (Standard an). Aus = Samstage verschwinden aus „Heute“ und Kalender (außer dort ist etwas eingetragen)
function saturdaySetting() {
  const c = el("input", { type: "checkbox", checked: state.settings.saturday_work !== false });
  c.addEventListener("change", async () => {
    c.disabled = true;
    const { error } = await sb.from("settings").update({ saturday_work: c.checked }).eq("teacher_id", state.profile.id);
    c.disabled = false;
    if (error) { c.checked = !c.checked; return fail(error); }
    state.settings.saturday_work = c.checked;
    toast(c.checked ? "Samstag ist Arbeitstag." : "Samstag ist frei – wird in Heute und Kalender ausgeblendet.");
  });
  return el("div", {}, el("h3", {}, "Arbeitstage"),
    el("label", { class: "check" }, c, el("span", {}, el("b", {}, "Samstag ist Arbeitstag"), el("br"),
      el("span", { class: "muted small" }, "Ausgeschaltet: Samstage verschwinden aus „Heute“ und dem Kalender – außer an einem Samstag ist etwas eingetragen. Sonntage sind immer frei."))));
}

function studentPushSettings() {
  const st = state.settings;
  const box = (key, label, hint) => {
    const c = el("input", { type: "checkbox", checked: !!st[key] });
    c.addEventListener("change", async () => {
      c.disabled = true;
      const { error } = await sb.from("settings").update({ [key]: c.checked }).eq("teacher_id", state.profile.id);
      c.disabled = false;
      if (error) { c.checked = !c.checked; return fail(error); }
      st[key] = c.checked;
      toast(c.checked ? "Eingeschaltet." : "Ausgeschaltet.");
    });
    return el("label", { class: "check" }, c, el("span", {}, el("b", {}, label), el("br"), el("span", { class: "muted small" }, hint)));
  };
  return el("div", {},
    el("h3", {}, "📣 Mitteilungen an deine Schüler/innen"),
    el("p", { class: "muted small" }, "Geht an alle aktiven Schüler/innen, die Mitteilungen eingeschaltet haben."),
    box("notify_new_slots", "Neue Termine freigegeben", "Beim Freigeben neuer Termine bekommen die Schüler/innen eine Mitteilung."),
    box("notify_freed", "Termin wieder frei", "Wird eine Anfrage abgelehnt oder eine Fahrstunde abgesagt (von dir oder dem/der Schüler/in), erfahren die anderen Schüler/innen, dass der Termin wieder frei ist."),
    box("notify_button", "Knopf „Schüler/innen hinweisen“", "Beim Antippen eines freien Termins (Heute/Kalender) erscheint ein Knopf, mit dem du alle Schüler/innen auf diesen Termin aufmerksam machst."));
}

function bookingWindowSettings() {
  const st = state.settings;
  let mode = st.booking_closed ? "closed" : st.booking_days ? "times" : "open";
  const days = new Set(String(st.booking_days || "").split(",").filter((x) => x !== "").map(Number));
  const from = el("input", { type: "time", value: (st.booking_from || "18:00").slice(0, 5) });
  const to = el("input", { type: "time", value: (st.booking_to || "20:00").slice(0, 5) });
  const timesBox = el("div", {});
  const modeBtns = [["open", "✅ Immer"], ["closed", "⛔ Gesperrt"], ["times", "🕐 Nur zu bestimmten Zeiten"]].map(([m, t]) =>
    el("button", { type: "button", class: "tab", onclick: () => { mode = m; paint(); } }, t));
  const dayBtns = [1, 2, 3, 4, 5, 6, 0].map((d) => el("button", { type: "button", class: "tab", onclick: () => { days.has(d) ? days.delete(d) : days.add(d); paint(); } }, DOW[d]));
  function paint() {
    modeBtns.forEach((b, i) => b.classList.toggle("active", ["open", "closed", "times"][i] === mode));
    dayBtns.forEach((b, i) => b.classList.toggle("active", days.has([1, 2, 3, 4, 5, 6, 0][i])));
    timesBox.hidden = mode !== "times";
  }
  const save = el("button", { class: "btn small" }, "Speichern");
  save.onclick = () => busy(save, async () => {
    if (mode === "times" && !days.size) throw new Error("Bitte mindestens einen Tag wählen");
    if (mode === "times" && from.value >= to.value) throw new Error("„Bis“ muss nach „Von“ liegen");
    const v = { booking_closed: mode === "closed", booking_days: mode === "times" ? [...days].sort().join(",") : null,
      booking_from: mode === "times" ? from.value : null, booking_to: mode === "times" ? to.value : null };
    const { error } = await sb.from("settings").update(v).eq("teacher_id", state.profile.id);
    if (error) throw error;
    Object.assign(state.settings, v);
    toast(mode === "closed" ? "Anfragen sind jetzt gesperrt." : mode === "times" ? `Anfragen nur: ${bookingWindow().when || ""}` : "Anfragen sind jederzeit möglich.");
  });
  timesBox.append(el("label", {}, "An welchen Tagen?"), el("div", { class: "tabs", style: "flex-wrap:wrap" }, dayBtns),
    el("div", { class: "row" }, el("div", {}, el("label", {}, "Von"), from), el("div", {}, el("label", {}, "Bis"), to)));
  paint();
  return el("div", {},
    el("h3", {}, "Wann dürfen Schüler/innen anfragen?"),
    el("p", { class: "muted small" }, "Termine kannst du jederzeit anlegen. Hier bestimmst du, wann Schüler/innen sie anfragen können – z. B. nur sonntags von 18 bis 20 Uhr."),
    el("div", { class: "tabs", style: "flex-wrap:wrap" }, modeBtns), timesBox,
    el("div", { class: "actions" }, save));
}

// Schon angefragte (noch nicht bestätigte) Termine: dürfen weitere Schüler/innen trotzdem anfragen (Platz 2, 3 …)?
function queueSettings() {
  const st = state.settings;
  let mode = st.queue_mode === "times" ? "times" : "day";
  const on = el("input", { type: "checkbox", checked: feat("queue") && st.queue_mode !== "off" });
  const from = el("input", { type: "time", step: 900, value: (st.queue_from || "14:00").slice(0, 5) });
  const to = el("input", { type: "time", step: 900, value: (st.queue_to || "18:00").slice(0, 5) });
  const timesBox = el("div", { class: "row", style: "max-width:320px" }, el("div", {}, el("label", {}, "von"), from), el("div", {}, el("label", {}, "bis"), to));
  const MODES = [["day", "✅ Ganzer Tag"], ["times", "🕐 Nur zu bestimmten Uhrzeiten"]];
  const modeBtns = MODES.map(([m, t]) => el("button", { type: "button", class: "tab", onclick: () => { mode = m; paint(); } }, t));
  const modeBox = el("div", {}, el("p", { class: "muted small", style: "margin:8px 0 4px" }, "Gilt für Termine, die in diesem Zeitraum beginnen:"),
    el("div", { class: "tabs", style: "flex-wrap:wrap" }, modeBtns), timesBox);
  const paint = () => { modeBtns.forEach((b, i) => b.classList.toggle("active", MODES[i][0] === mode)); timesBox.hidden = mode !== "times"; modeBox.hidden = !on.checked; };
  on.addEventListener("change", paint);
  const save = el("button", { class: "btn small" }, "Speichern");
  save.onclick = () => busy(save, async () => {
    if (on.checked && mode === "times" && !(from.value && to.value && from.value < to.value)) throw new Error("„bis“ muss nach „von“ liegen");
    const features = { ...(st.features || {}), queue: on.checked };
    const v = { features, queue_mode: mode, queue_from: mode === "times" ? from.value : null, queue_to: mode === "times" ? to.value : null };
    const { error } = await sb.from("settings").update(v).eq("teacher_id", state.profile.id);
    if (error) throw error;
    Object.assign(state.settings, v);
    toast(!on.checked ? "Ausgeschaltet – angefragte Termine kann niemand mehr zusätzlich anfragen."
      : mode === "times" ? `Eingeschaltet für Termine von ${from.value} bis ${to.value} Uhr.` : "Eingeschaltet für den ganzen Tag.");
  });
  paint();
  return el("div", {},
    el("h3", { style: "margin-top:18px" }, "Schon angefragte Termine trotzdem anfragen?"),
    el("p", { class: "muted small" }, "Hat jemand einen Termin angefragt und du hast noch nicht bestätigt, kann eine zweite Person ihn trotzdem anfragen (höchstens 2 Anfragen pro Termin). Du siehst, wer zuerst angefragt hat (① ②). Lehnst du ① ab oder wird sie zurückgezogen, rückt ② automatisch nach. Bestätigst du ①, bekommt ② automatisch eine Absage."),
    el("label", { class: "check" }, on, el("span", {}, el("b", {}, "Funktion eingeschaltet"))),
    modeBox,
    el("div", { class: "actions" }, save));
}

function adminSettings() {
  const dur = durationControl(state.settings.default_duration);
  const maxOpen = el("input", { type: "number", min: 0, max: 50, value: state.settings.max_open ?? 3, style: "max-width:110px" });
  // Gilt die Wochen-Höchstzahl den ganzen Tag oder nur in einem Zeitfenster (z. B. 14–18 Uhr)?
  const hhmm = (t) => (t ? String(t).slice(0, 5) : "");
  const hasWindow = !!(state.settings.limit_from && state.settings.limit_to);
  const winAll = el("input", { type: "radio", name: "limit-win", checked: !hasWindow });
  const winPart = el("input", { type: "radio", name: "limit-win", checked: hasWindow });
  const winFrom = el("input", { type: "time", step: 900, value: hhmm(state.settings.limit_from) || "14:00" });
  const winTo = el("input", { type: "time", step: 900, value: hhmm(state.settings.limit_to) || "18:00" });
  const winMax = el("input", { type: "number", min: 0, max: 50, value: state.settings.window_max ?? state.settings.max_open ?? 1, style: "max-width:110px" });
  const maxLabel = el("label", {}, "Höchstzahl pro Woche");
  const winBox = el("div", { hidden: !hasWindow },
    el("div", { class: "row", style: "max-width:320px" },
      el("div", {}, el("label", {}, "von"), winFrom), el("div", {}, el("label", {}, "bis"), winTo)),
    el("label", {}, "Höchstzahl pro Woche im Zeitfenster"), winMax,
    el("p", { class: "muted small", style: "margin:4px 0 0" }, "Oben steht die Höchstzahl für alle anderen Uhrzeiten. 0 = dort frei buchbar (unbegrenzt)."));
  const syncWin = () => { winBox.hidden = !winPart.checked; maxLabel.textContent = winPart.checked ? "Höchstzahl pro Woche außerhalb des Zeitfensters" : "Höchstzahl pro Woche"; };
  [winAll, winPart].forEach((r) => r.addEventListener("change", syncWin)); syncWin();
  const phone = el("input", { type: "tel", value: state.settings.admin_phone || "", placeholder: "z. B. 0151 23456789" });
  const display = el("input", { value: state.settings.display_name || "", maxlength: 60 });
  const meetStd = el("input", { value: state.settings.meeting_point || "", maxlength: 200, placeholder: "z. B. Fahrschule, Hauptstraße 1" });
  const meetMore = el("textarea", { maxlength: 2000, rows: 3, placeholder: "z. B.\nBahnhof, Haupteingang\nSchule am Markt" }, state.settings.meeting_points || "");
  const save = el("button", { class: "btn" }, "Speichern");
  const doSave = async () => {
    if (winPart.checked && !(winFrom.value && winTo.value && winFrom.value < winTo.value)) throw new Error("Bitte ein gültiges Zeitfenster wählen (von vor bis).");
    const v = { default_duration: dur.value, max_open: Math.max(0, Math.min(50, +maxOpen.value || 0)), admin_phone: phone.value.trim() || null,
      limit_from: winPart.checked ? winFrom.value : null, limit_to: winPart.checked ? winTo.value : null,
      window_max: winPart.checked ? Math.max(0, Math.min(50, +winMax.value || 0)) : null,
      display_name: display.value.trim() || "Fahrlehrer",
      meeting_point: meetStd.value.trim() || null,
      meeting_points: meetMore.value.split("\n").map((x) => x.trim()).filter(Boolean).join("\n") || null };
    const { error } = await sb.from("settings").update(v).eq("teacher_id", state.profile.id);
    if (error) throw error;
    Object.assign(state.settings, v);
    toast("Einstellungen gespeichert.");
  };
  const aheadBox = (() => {
        const days = el("input", { type: "number", min: 1, max: 365, value: state.settings.book_ahead_days ?? "", placeholder: "z. B. 14", style: "max-width:110px" });
        const b = el("button", { class: "btn small" }, "Speichern");
        b.onclick = () => busy(b, async () => {
          const v = days.value === "" ? null : Math.max(1, Math.min(365, Math.round(+days.value)));
          const { error } = await sb.from("settings").update({ book_ahead_days: v }).eq("teacher_id", state.profile.id);
          if (error) throw error;
          state.settings.book_ahead_days = v;
          toast(v ? `Schüler können jetzt bis ${v} Tage im Voraus anfragen.` : "Keine Grenze – Schüler sehen alle freien Termine.");
        });
        return el("div", { class: "done-row" }, days, el("span", {}, "Tage"), b);
      })();
  // Ein Speichern-Knopf je Gruppe (speichert alle Felder dieser Seite)
  const saveBtn = () => { const x = el("button", { class: "btn" }, "Speichern"); x.onclick = () => busy(x, doSave); return x; };
  const sum = {
    rules: [state.settings.limit_from ? `${state.settings.window_max ?? "∞"}× ${String(state.settings.limit_from).slice(0, 5)}–${String(state.settings.limit_to).slice(0, 5)}, sonst ${state.settings.max_open || "frei"}` : `${state.settings.max_open || "∞"}× pro Woche`,
      state.settings.book_ahead_days ? `${state.settings.book_ahead_days} Tage voraus` : ""].filter(Boolean).join(" · "),
    profile: [state.settings.display_name, state.settings.meeting_point].filter(Boolean).join(" · "),
  };
  const group = (icon, title, summary, ...nodes) => el("details", { class: "set-group" },
    el("summary", {}, el("span", { class: "set-ic" }, icon), el("span", {}, el("b", {}, title), summary ? el("small", {}, summary) : null)),
    el("div", { class: "set-body" }, ...nodes));
  return el("div", {},
    isOwner() && (window.FSP_LEGAL_MISSING || []).length ? el("div", { class: "notice danger", style: "margin-bottom:16px" },
      "Impressum/Datenschutz unvollständig: Bitte in der Datei legal.js deine Anschrift und E-Mail eintragen (",
      (window.FSP_LEGAL_MISSING || []).map((k) => ({ street: "Straße", city: "PLZ/Ort", email: "E-Mail" })[k]).join(", "),
      "). ", legalLink("impressum", "Impressum ansehen")) : null,
    group("📅", "Buchungsregeln", sum.rules,
      bookingWindowSettings(),
      releaseSettings(),
      holidaySettings(),
      queueSettings(),
      el("h3", { style: "margin-top:18px" }, "Höchstzahl Fahrstunden pro Woche"),
      el("p", { class: "muted small" }, "So viele Termine darf ein/e Schüler/in pro Woche (Mo–So) anfragen bzw. haben, z. B. 1 oder 2. 0 = unbegrenzt. Will er/sie mehr, kann er/sie um eine Ausnahme bitten. Einzelne Schüler/innen (z. B. vor der Prüfung) kannst du auf ihrer Karte freigeben."),
      el("label", { class: "check" }, winAll, el("span", {}, "Eine Höchstzahl für den ganzen Tag")),
      el("label", { class: "check" }, winPart, el("span", {}, "Eigene Höchstzahl für ein Zeitfenster (z. B. 14–18 Uhr) und eine für die übrige Zeit")),
      maxLabel, maxOpen, winBox,
      el("div", { class: "actions" }, saveBtn()),
      el("h3", { style: "margin-top:18px" }, "Wie weit im Voraus dürfen Schüler/innen anfragen?"),
      el("p", { class: "muted small" }, "Du kannst Termine Wochen vorher anlegen – Schüler/innen sehen und anfragen können sie erst so viele Tage vorher. Leer = ohne Grenze."),
      aheadBox,
      el("hr"), saturdaySetting()),
    group("🧩", "Funktionen ein-/ausschalten", (() => { const n = Object.entries(state.settings.features || {}).filter(([k, v]) => v === false && featDefault(k)).length; return n ? `${n} ausgeschaltet` : "Standard"; })(), featuresCard()),
    group("🔔", "Mitteilungen", "an Schüler/innen und an dich", studentPushSettings(), el("hr"), pushCard()),
    group("👤", "Profil & Treffpunkte", sum.profile,
      genderCard(),
      el("h3", { style: "margin-top:18px" }, "Dein Name für Schüler/innen"),
      el("p", { class: "muted small" }, "So erscheinst du bei der Registrierung und in Nachrichten, z. B. „Kürsat“."),
      display,
      el("h3", { style: "margin-top:18px" }, "Deine Handynummer"),
      el("p", { class: "muted small" }, "Damit Schüler/innen dich per WhatsApp-Knopf erreichen. Wird nur freigeschalteten Schüler/innen angezeigt."),
      phone,
      el("h3", { style: "margin-top:18px" }, "📍 Standard-Treffpunkt"),
      el("p", { class: "muted small" }, "Gilt für jede Fahrstunde, solange du keinen anderen auswählst."),
      meetStd,
      el("h3", { style: "margin-top:18px" }, "Weitere Treffpunkte (Ausweich)"),
      el("p", { class: "muted small" }, "Einer pro Zeile – beim Bestätigen schnell auswählbar."),
      meetMore,
      el("h3", { style: "margin-top:18px" }, "Standarddauer für neue Termine"),
      dur.node,
      el("div", { class: "actions" }, saveBtn())),
    group("🔗", "Link für Schüler/innen", "zum Weitergeben",
      el("p", { class: "muted small" }, "Ein Link für alle. Bei der Registrierung wählen Schüler/innen ihren Fahrlehrer aus. Den Link findest du auch oben über 🔗."),
      linkBox(studentLink(), `Hallo! Hier kannst du dich für Fahrstunden anmelden. Wähle bei der Registrierung „${state.settings.display_name || "deinen Fahrlehrer"}“ als Fahrlehrer aus:`)),
    group("☁️", "Sicherung", "automatisch jede Nacht", backupHelpCard(), cloudBackupCard(), backupCard()),
    group("📱", "App & Darstellung", "Startseite, Hintergrund, Installieren", todayCard(), backgroundCard(), installCard()),
    group("🔒", "Passwort", "", passwordCard()),
  );
}

// 🗓 Fester Freigabe-Termin: „Neue Fahrstunden gibt es jeden Freitag ab 19:00 Uhr“ – wiederholt sich jede Woche
const WEEKDAY_FULL = ["Montag", "Dienstag", "Mittwoch", "Donnerstag", "Freitag", "Samstag", "Sonntag"];
function nextRelease(st = state.settings) {
  if (!st || !st.release_weekday || !st.release_time) return null;
  const [h, m] = String(st.release_time).split(":").map(Number);
  const d = new Date(); d.setHours(h, m, 0, 0);
  const isoNow = ((new Date().getDay() + 6) % 7) + 1;   // 1 = Montag
  let add = (st.release_weekday - isoNow + 7) % 7;
  if (add === 0 && d.getTime() <= Date.now()) add = 7;
  d.setDate(d.getDate() + add);
  return d;
}
// Geplante Freigabe (🕒) der/des Fahrlehrer/in – kommt vor dem festen Wochentermin, wenn sie früher ist
const plannedFirst = (st) => { const p = st === state.settings ? state.plannedRelease : null, n = nextRelease(st); return p && (!n || p < n) ? p : null; };
function releaseText(st = state.settings) {
  const p = plannedFirst(st);
  if (p) return `Neue Fahrstunden werden am ${fmtDay(p.toISOString())} um ${fmtTime(p.toISOString())} Uhr freigegeben – schau dann wieder rein.`;
  const n = nextRelease(st);
  if (!n) return "Neue Fahrstunden werden in Kürze freigegeben – schau bald wieder rein.";
  return `Neue Fahrstunden gibt es jeden ${WEEKDAY_FULL[st.release_weekday - 1]} ab ${String(st.release_time).slice(0, 5)} Uhr – nächste Freigabe: ${fmtDay(n.toISOString())}, ${fmtTime(n.toISOString())} Uhr.`;
}
// 🎉 Bundesland für die Feiertage (+ Heiligabend/Silvester)
function stateSelect(value) {
  return el("select", {}, el("option", { value: "" }, "– Bundesland wählen –"), BUNDESLAENDER.map(([c, n]) => el("option", { value: c, selected: c === value }, n)));
}
async function saveHolidayState(patch) {
  const { error } = await sb.from("settings").update(patch).eq("teacher_id", state.profile.id);
  if (error) throw new Error(/holiday_/.test(error.message || "") ? "Dafür muss erst das neue SQL in Supabase laufen." : error.message);
  Object.assign(state.settings, patch);
}
function nextHolidays(n = 3) {
  const out = [], today = dateInput(new Date()), y = new Date().getFullYear();
  for (const yr of [y, y + 1]) for (const [k, nm] of Object.entries(holidaysOf(yr, state.settings.holiday_state, state.settings.holiday_extra)).sort())
    if (k >= today && out.length < n) out.push(`${fmtDayStr(k)} ${nm}`);
  return out;
}
// Wie viele Feiertage fallen in einem Jahr auf Arbeitstage (Mo–Fr, Sa nur wenn Arbeitstag)?
function workdayHolidays(year, st = state.settings.holiday_state, extra = state.settings.holiday_extra) {
  return Object.entries(holidaysOf(year, st, extra)).filter(([k]) => isWorkday(fromInputs(k, "12:00"))).sort();
}
const holCountText = (year, st, extra) => {
  const days = Object.keys(holidaysOf(year, st, extra)).map((k) => fromInputs(k, "12:00").getDay());
  const wk = days.filter((g) => g >= 1 && g <= 5).length, sat = days.filter((g) => g === 6).length;
  const satWork = !state.settings || state.settings.saturday_work !== false;
  return `${year}: ${wk} Feiertag${wk === 1 ? "" : "e"} von Montag bis Freitag` + (satWork && sat ? ` (+ ${sat} am Samstag)` : "");
};
function holidaySettings() {
  if (!feat("holidays")) return null;
  const sel = stateSelect(state.settings.holiday_state || "");
  const extra = el("input", { type: "checkbox", checked: !!state.settings.holiday_extra });
  const info = el("p", { class: "small", style: "margin:6px 0 0" });
  const yr = new Date().getFullYear();
  const count = el("div", { class: "hol-count" });
  const list = el("details", { class: "hol-list" });
  const paint = () => {
    const st = sel.value || null, ex = extra.checked;
    count.replaceChildren(el("b", {}, "🎉 " + holCountText(yr, st, ex)), el("div", { class: "small" }, holCountText(yr + 1, st, ex)));
    list.replaceChildren(el("summary", {}, `Alle Feiertage ${yr} ansehen`),
      el("ul", {}, Object.entries(holidaysOf(yr, st, ex)).sort().map(([k, nm]) => {
        const d = fromInputs(k, "12:00"), work = isWorkday(d);
        return el("li", { class: work ? "" : "muted" }, `${fmtDayStr(k)} – ${nm}`, work ? "" : " (kein Arbeitstag)");
      })));
    info.textContent = st ? "Nächste Feiertage: " + nextHolidays().join(" · ") : "Noch kein Bundesland gewählt – es gelten nur die bundesweiten Feiertage.";
  };
  sel.addEventListener("change", paint); extra.addEventListener("change", paint);
  paint();
  const save = el("button", { class: "btn small" }, "Speichern");
  save.onclick = () => busy(save, async () => {
    await saveHolidayState({ holiday_state: sel.value || null, holiday_extra: extra.checked });
    paint(); toast("🎉 Feiertage gespeichert.");
  });
  return el("div", {},
    el("h3", { style: "margin-top:18px" }, "🎉 Feiertage"),
    el("p", { class: "muted small" }, "An Feiertagen hast du normalerweise frei: Sie stehen im Kalender, „Wiederholen“ lässt sie aus und Schüler/innen sehen „Feiertag“. Termine kannst du trotzdem anlegen."),
    el("div", { class: "done-row", style: "gap:8px;flex-wrap:wrap" }, sel, save),
    el("label", { class: "check", style: "margin-top:8px" }, extra, el("span", {}, "Heiligabend (24.12.) und Silvester (31.12.) auch frei")),
    count, list, info);
}
// Fahrlehrer ohne Bundesland: einmal nachfragen (wieder nach einem Tag, wenn „Später“)
function maybeAskState() {
  if (!isAdmin() || !feat("holidays") || !state.settings || state.settings.holiday_state || modal.open || state.readonly) return false;
  const k = "fsp_state_later_" + state.profile.id;
  let later = 0; try { later = Number(localStorage.getItem(k) || 0); } catch { /* egal */ }
  if (Date.now() - later < 86400000) return false;
  const sel = stateSelect("");
  const ok = el("button", { class: "btn ok", disabled: true }, "Speichern");
  const cnt = el("div", { class: "hol-count", hidden: true });
  sel.addEventListener("change", () => {
    ok.disabled = !sel.value; cnt.hidden = !sel.value;
    if (sel.value) cnt.replaceChildren(el("b", {}, "🎉 " + holCountText(new Date().getFullYear(), sel.value, false)));
  });
  ok.onclick = () => busy(ok, async () => {
    await saveHolidayState({ holiday_state: sel.value });
    closeModal(); toast(`🎉 ${stateName(sel.value)} – Feiertage sind eingetragen.`); render();
  });
  openModal("🎉 Aus welchem Bundesland kommst du?",
    el("p", {}, "Damit die App die ", el("b", {}, "Feiertage"), " deines Bundeslands kennt. An Feiertagen hast du normalerweise frei – sie stehen dann im Kalender und „Wiederholen“ lässt sie aus."),
    el("p", { class: "muted small" }, "Termine an einem Feiertag kannst du trotzdem anlegen. Ändern geht jederzeit unter Einstellungen → Buchungsregeln."),
    el("label", {}, "Bundesland"), sel, cnt,
    el("div", { class: "actions" }, ok),
    el("p", { class: "muted small", style: "text-align:center;margin:10px 0 0" },
      el("button", { type: "button", class: "link-btn", onclick: () => { try { localStorage.setItem(k, String(Date.now())); } catch { /* egal */ } closeModal(); } }, "Später")));
  return true;
}
function releaseSettings() {
  const day = el("select", {}, el("option", { value: "" }, "– kein fester Tag –"), WEEKDAY_FULL.map((n, i) => el("option", { value: String(i + 1) }, n)));
  day.value = state.settings.release_weekday ? String(state.settings.release_weekday) : "";
  const time = el("input", { type: "time", step: 300, value: state.settings.release_time ? String(state.settings.release_time).slice(0, 5) : "19:00", style: "max-width:130px" });
  const preview = el("p", { class: "small", style: "margin:6px 0 0" });
  const paint = () => (preview.textContent = "So sehen es deine Schüler/innen: " + releaseText({ release_weekday: +day.value || null, release_time: time.value || null }));
  day.addEventListener("change", paint); time.addEventListener("input", paint); paint();
  const save = el("button", { class: "btn small" }, "Speichern");
  save.onclick = () => busy(save, async () => {
    const patch = { release_weekday: +day.value || null, release_time: day.value ? time.value || null : null };
    const { error } = await sb.from("settings").update(patch).eq("teacher_id", state.profile.id);
    if (error) throw new Error(/release_/.test(error.message || "") ? "Dafür muss erst das neue SQL in Supabase laufen." : error.message);
    Object.assign(state.settings, patch);
    toast("Freigabe-Termin gespeichert.");
  });
  return el("div", {},
    el("h3", { style: "margin-top:18px" }, "🗓 Wann gibst du neue Fahrstunden frei?"),
    el("p", { class: "muted small" }, "Steht in einer Woche noch nichts, sehen deine Schüler/innen diesen Hinweis. Gilt jede Woche, bis du es hier änderst."),
    el("div", { class: "done-row", style: "gap:8px;flex-wrap:wrap" }, day, el("span", {}, "ab"), time, el("span", {}, "Uhr"), save),
    preview);
}

/* ---------------- Schüler: Kalender ---------------- */

async function studentCalendar() {
  const vr = viewRange(), from = vr.from, to = addDays(vr.from, vr.days);
  const [{ data, error }, own, myExams, dayCounts, planned] = await Promise.all([
    sb.rpc("get_calendar", { p_from: from.toISOString(), p_to: to.toISOString() }),
    sb.from("bookings").select("id,slot_id,status,actual_minutes,meeting_point,late_student,late_teacher,late_student_seen,late_teacher_seen,slots(starts_at,duration_min,meeting_point)").eq("student_id", state.profile.id).eq("status", "confirmed"),
    sb.from("exams").select("id,kind,exam_at,duration_min,result,note,meeting_point").eq("student_id", state.profile.id).order("exam_at"),
    sb.rpc("calendar_day_counts", { p_from: from.toISOString(), p_to: to.toISOString() }),
    sb.rpc("next_planned_release"),
  ]);
  state.plannedRelease = planned && !planned.error && planned.data ? new Date(planned.data) : null;
  const exams = myExams.data || [];
  const counts = dayCounts && !dayCounts.error ? dayCounts.data || [] : null;   // null = SQL noch nicht da → keine Hinweise
  await loadTimeOff();
  const today = dateInput(new Date()), soon = dateInput(addDays(new Date(), 21));
  const nextOff = (state.timeOff || []).find((t) => t.to_day >= today && t.from_day <= soon);
  // Nächste Prüfung (ab heute) – groß oben anzeigen
  const nextExam = exams.find((e) => !e.result && new Date(e.exam_at).getTime() > Date.now() - 6 * 3600000);
  const examExtras = exams.map((e) => ({ at: e.exam_at,
    node: el("button", { class: "slot exam", onclick: (ev) => { ev.stopPropagation(); goTab("training"); } },
      slotHead(`${EXAM_ICON[e.kind] || "🎓"} ${fmtRange(e.exam_at, e.duration_min || 55)}`, e.kind === "schalt" ? "Schalt-Test" : "Prüfung"), "Dein" + (e.kind === "schalt" ? " " : "e ") + examIn(e.kind), e.meeting_point || e.note ? el("div", { class: "small" }, "📍 " + (e.meeting_point || e.note)) : null,
      e.result ? el("div", {}, e.result === "passed" ? "🎉 Bestanden" : "✗ Nicht bestanden") : null) }));
  if (error) throw error;
  // Nächste eigene Fahrstunde mit Countdown
  const nextOwn = (own.data || []).filter((b) => b.slots && b.actual_minutes === null && addMin(b.slots.starts_at, b.slots.duration_min).getTime() > Date.now())
    .sort((a, b) => a.slots.starts_at.localeCompare(b.slots.starts_at))[0];
  const now = Date.now();
  // Freie und fremd angefragte (unbestätigte) Termine in der Zukunft + die eigenen.
  // Fremde bestätigte Fahrstunden liefert die Datenbank gar nicht erst.
  const ahead = state.settings.book_ahead_days;
  const horizon = ahead ? addDays(dayStart(new Date()), ahead + 1).getTime() : Infinity;
  const slots = data.filter((s) => s.mine || (new Date(s.starts_at).getTime() > now && (s.status !== "free" || new Date(s.starts_at).getTime() < horizon)));

  // Tage, an denen es Termine gab, die aber alle schon vergeben sind → Hinweis statt leerem Tag
  // (die eigenen Fahrstunden zählen dabei nicht mit)
  const fullDays = (counts || []).map((c) => {
    const key = String(c.day).slice(0, 10);
    const mineN = slots.filter((s) => s.mine && dateInput(s.starts_at) === key && ["confirmed", "offered"].includes(s.status)).length;
    return { key, others: c.total - mineN, takenOthers: c.taken - mineN };
  }).filter((c) => c.others > 0 && c.takenOthers >= c.others
    && !slots.some((s) => !s.mine && dateInput(s.starts_at) === c.key))
    .map((c) => ({ at: fromInputs(c.key, "00:01").toISOString(),
      node: el("div", { class: "slot full-day", role: "note" }, el("div", { class: "fd-title" }, "🚫 Ausgebucht"),
        el("div", { class: "fd-text" }, c.others === 1 ? "Der Termin an diesem Tag ist schon vergeben." : `Alle ${c.others} Termine an diesem Tag sind schon vergeben.`)) }));
  // Kommende Arbeitstage ganz ohne freigegebene Termine (nicht gesperrt) → „Noch keine Fahrstunden freigegeben“
  const notReleased = [];
  if (counts) for (let d = new Date(Math.max(from.getTime(), dayStart(new Date()).getTime())); d < to; d = addDays(d, 1)) {
    const key = dateInput(d);
    if (!isWorkday(d) || offOn(d) || holidayOn(d)) continue;
    if (counts.some((c) => String(c.day).slice(0, 10) === key && c.total > 0) || slots.some((s) => dateInput(s.starts_at) === key)) continue;
    notReleased.push({ at: fromInputs(key, "00:02").toISOString(),
      node: el("div", { class: "slot not-released", role: "note" }, el("div", { class: "fd-title" }, "📅 Noch nicht freigegeben"),
        el("div", { class: "fd-text" }, plannedFirst(state.settings) ? `Nächste Freigabe: ${fmtDay(state.plannedRelease.toISOString())}, ${fmtTime(state.plannedRelease.toISOString())} Uhr`
          : state.settings.release_weekday ? `Nächste Freigabe: ${fmtDay(nextRelease().toISOString())}, ${fmtTime(nextRelease().toISOString())} Uhr` : "Fahrstunden kommen in Kürze")) });
  }
  // Diese Woche noch gar nichts freigegeben (nur für kommende Tage)?
  const weekEmpty = counts && to.getTime() > now && !counts.some((c) => c.total > 0) && !slots.some((s) => !s.mine && new Date(s.starts_at).getTime() > now);
  const grid = weekGrid(slots, (s) => {
    const past = new Date(s.starts_at).getTime() < now;
    const cls = s.mine && past ? "past" : s.status;
    // Schon angefragt, aber noch nicht bestätigt: trotzdem anfragen (Platz 2, 3 …), wenn der Fahrlehrer das erlaubt
    const queueAble = feat("queue") && !s.mine && !past && s.status === "requested" && !s.my_queue && !!s.queue_ok;
    const label = s.mine
      ? (s.status === "confirmed" ? "Deine Fahrstunde"
        : s.status === "offered" ? "📨 Für dich – bitte zusagen" : "Deine Anfrage – wartet")
      : s.my_queue ? el("span", {}, `⏳ Deine Anfrage – Platz ${s.queue_pos || 2}`, el("div", { class: "slot-hint" }, "Du rückst nach, falls die Anfrage vor dir nicht bestätigt wird"))
      : queueAble ? el("span", {}, "Schon angefragt", el("div", { class: "slot-hint" }, "✋ Trotzdem anfragen lohnt sich oft – versuch dein Glück!"))
      : s.status === "requested" ? el("span", {}, "Von jemandem angefragt", el("div", { class: "slot-hint" }, "↻ Wird evtl. wieder frei – schau später nochmal rein"))
      : earlyStartMs(s) ? el("span", {}, "Antippen zum Anfragen", el("div", { class: "slot-early" }, `⏰ Auch früher möglich: ab ${fmtTime(new Date(earlyStartMs(s)))} Uhr`))
      : "Antippen zum Anfragen";
    const tag = s.mine && past ? "gefahren"
      : s.my_queue ? `Platz ${s.queue_pos || 2}`
      : { free: "frei", requested: "angefragt", offered: "angeboten", confirmed: "bestätigt" }[s.status] || "";
    const clickable = s.mine || (s.status === "free" && !past) || queueAble || (!!s.my_queue && !past);
    const slotBtn = el("button", {
      class: "slot " + cls + (s.mine || s.my_queue ? " mine" : "") + (queueAble ? " queue-able" : ""), disabled: !clickable,
      onclick: clickable ? () => (s.mine || s.my_queue ? goTab("mine") : queueAble ? openQueueRequest(s) : openBooking(s)) : null,
    }, slotHead(fmtRange(s.starts_at, s.duration_min), tag), label, s.note ? el("div", { class: "slot-note" }, "📝 " + s.note) : null);
    // Jede eigene bestätigte Fahrstunde lässt sich direkt im Kalender absagen
    const ownB = s.mine && s.status === "confirmed" && !past
      ? (own.data || []).find((b) => b.slot_id === s.slot_id && b.actual_minutes === null && b.slots) : null;
    return ownB ? el("div", { class: "slot-with-cancel" }, slotBtn,
      el("button", { class: "btn small cancel-strong", onclick: () => openStudentCancel(ownB) }, "✗ Fahrstunde absagen")) : slotBtn;
  }, null, offExtras(null).concat(examExtras, fullDays, notReleased,
    holidayExtras((key) => slots.some((s) => dateInput(s.starts_at) === key) || (counts || []).some((c) => String(c.day).slice(0, 10) === key && c.total > 0))));

  // Zugang läuft bald ab bzw. ist abgelaufen (Schonfrist) → Hinweis an den Schüler
  const left = daysLeft(state.profile.valid_until);
  const expiryNote = left !== null && (left <= 30 || state.passed) ? el("div", { class: "notice", style: "margin-bottom:12px" }, el("b", {}, "⏳ "),
    state.passed ? `🎉 Glückwunsch zur bestandenen Prüfung! Dein Zugang zur App läuft noch bis ${fmtUntil(state.profile.valid_until)}.`
      : left >= 0 ? `Dein Zugang läuft am ${fmtUntil(state.profile.valid_until)} ab.` : `Dein Zugang ist abgelaufen – in ${GRACE_DAYS + left} Tag${GRACE_DAYS + left === 1 ? "" : "en"} wird er gesperrt.`,
    state.passed ? "" : " Sprich deinen Fahrlehrer an, wenn du weiter fahren möchtest – er kann ihn verlängern.") : null;
  // Große Knöpfe wie beim Fahrlehrer: schnell zu den wichtigsten Bereichen
  const waT = waNumber(state.settings.admin_phone);
  const quick = el("div", { class: "quick-row" },
    quickBtn("add", "🚗", "Meine Fahrstunden", "Termine & Zusagen", () => goTab("mine")),
    quickBtn("cal", "📈", "Mein Stand", "Ausbildung & Prüfung", () => goTab("training")),
    waT ? quickBtn("wa", "💬", "Fahrlehrer", "per WhatsApp schreiben",
      () => window.open(`https://wa.me/${waT}?text=${encodeURIComponent(`Hallo, hier ist ${fullName(state.profile)}.\n`)}`, "_blank", "noopener")) : null,
    quickBtn("", "👤", "Profil", "Daten & Mitteilungen", () => goTab("profile")));
  return el("div", {},
    quick,
    expiryNote,
    !bookingWindow().open ? el("div", { class: "notice", style: "margin-bottom:12px" }, el("b", {}, "⏳ "), bookingWindow().text) : null,
    nextOff ? el("div", { class: "notice off-banner", style: "margin-bottom:12px" },
      el("b", {}, `🏖️ Dein Fahrlehrer ist nicht verfügbar (${nextOff.note || "frei"}): `), offRange(nextOff),
      ". An diesen Tagen kannst du nichts anfragen.") : null,
    nextExam ? examBanner(nextExam) : null,
    nextOwn ? el("div", { class: "card next-card" },
      el("div", { class: "next-row first", style: "cursor:default" },
        el("span", { class: "next-when" }, `Deine nächste Fahrstunde: ${fmtDay(nextOwn.slots.starts_at)} ${fmtRange(nextOwn.slots.starts_at, nextOwn.slots.duration_min)}`)),
      meetingBox(meetingOf(nextOwn)),
      nextOwn.late_teacher ? el("div", { class: "note" }, `⏰ Dein Fahrlehrer kommt ca. ${nextOwn.late_teacher} Min. später. `, lateAckBtn(nextOwn, "student")) : null,
      nextOwn.late_student ? el("div", { class: "small muted" }, `⏰ Du hast gemeldet: ca. ${nextOwn.late_student} Min. später`, lateSeenTag(nextOwn, "student")) : null,
      el("div", { class: "actions", style: "margin-top:8px" },
        new Date(nextOwn.slots.starts_at).getTime() > Date.now() ? calendarButton(nextOwn) : null,
        feat("late") && lateWindow(nextOwn.slots.starts_at, nextOwn.slots.duration_min) ? el("button", { class: "btn small", onclick: () => openLate(nextOwn, nextOwn.slots.starts_at, "student") }, nextOwn.late_student ? `⏰ Gemeldet: +${nextOwn.late_student} Min.` : "⏰ Ich komme später") : null,
        new Date(nextOwn.slots.starts_at).getTime() > Date.now() ? el("button", { class: "btn small cancel-strong", onclick: () => openStudentCancel(nextOwn) }, "✗ Fahrstunde absagen") : null)) : null,
    weekBar(),
    weekEmpty ? el("div", { class: "release-banner", role: "status" }, el("div", { class: "rb-title" }, "📅 Für diese Woche sind noch keine Fahrstunden freigegeben"), el("div", { class: "rb-text" }, releaseText())) : null,
    !weekEmpty && fullDays.length && !slots.some((s) => !s.mine && s.status === "free" && new Date(s.starts_at).getTime() > now)
      ? el("div", { class: "release-banner full", role: "status" }, el("div", { class: "rb-title" }, "🚫 Alle freigegebenen Termine dieser Woche sind vergeben"), el("div", { class: "rb-text" }, releaseText())) : null,
    grid,
    slots.length === 0 && !weekEmpty && !fullDays.length ? el("p", { class: "muted", style: "margin-top:12px" }, "In dieser Woche gibt es keine freien Termine. Schau in der nächsten Woche (›) nach.") : null,
    feat("waitlist") && !state.readonly ? await waitlistCard() : null,
  );
}
// ⏳ Warteliste: Schüler/in trägt Wunschtage ein und bekommt eine Mitteilung, sobald dort etwas frei wird
async function waitlistCard() {
  const today = dateInput(new Date());
  const { data, error } = await sb.from("waitlist").select("id,day").gte("day", today).order("day");
  if (error) return null;   // Tabelle fehlt noch → Karte einfach weglassen
  const day = el("input", { type: "date", min: today, value: dateInput(addDays(new Date(), 1)) });
  const add = el("button", { class: "btn small ok" }, "🔔 Eintragen");
  add.onclick = () => busy(add, async () => {
    if (!day.value || day.value < today) throw new Error("Bitte einen Tag ab heute wählen");
    if ((data || []).some((x) => x.day === day.value)) throw new Error("Dieser Tag steht schon auf deiner Warteliste");
    const { error: e } = await sb.from("waitlist").insert({ teacher_id: state.profile.teacher_id, day: day.value });
    if (e) throw e;
    toast(`⏳ ${fmtDayStr(day.value)} steht auf deiner Warteliste.`); render();
  });
  return el("details", { class: "card fold waitlist", open: !!(data || []).length },
    el("summary", {}, `⏳ Warteliste${(data || []).length ? ` (${data.length})` : ""}`),
    el("p", { class: "small muted" }, "Kein passender Termin? Trag dir einen Tag ein – sobald dort etwas frei wird, bekommst du sofort eine Mitteilung (Mitteilungen müssen eingeschaltet sein)."),
    el("div", { class: "row", style: "align-items:end" }, el("div", {}, el("label", {}, "Tag"), day), el("div", {}, add)),
    (data || []).map((x) => { const del = el("button", { class: "btn small ghost", "aria-label": "Entfernen" }, "×");
      del.onclick = () => busy(del, async () => { const { error: e } = await sb.from("waitlist").delete().eq("id", x.id); if (e) throw e; render(); });
      return el("div", { class: "list-item", style: "display:flex;justify-content:space-between;align-items:center" }, el("span", {}, "🔔 " + fmtDayStr(x.day)), del); }));
}

// Prüfungs-Kasten für den Schüler: Termin, Treffpunkt, was mitbringen, Motivation
const EASY_E = '<svg viewBox="13 9 35.5 46" aria-hidden="true"><rect x="14" y="10" width="8" height="44" rx="4" fill="#0b3d5c"/><rect x="14" y="13.5" width="22" height="7" rx="3.5" fill="#0b3d5c"/><rect x="14" y="28.5" width="22" height="7" rx="3.5" fill="#0b3d5c"/><rect x="14" y="43.5" width="22" height="7" rx="3.5" fill="#0b3d5c"/><circle cx="40" cy="17" r="7" fill="#e5484d"/><circle cx="40" cy="32" r="7" fill="#f5a623"/><circle cx="40" cy="47" r="7" fill="#2fb36d"/></svg>';
function examBanner(e) {
  const easy = el("span", { class: "easy-word", "aria-label": "Easy" });
  easy.innerHTML = EASY_E + "<span>asy!</span>";
  const meet = e.meeting_point;
  const start = new Date(e.exam_at);
  const item = (icon, title, sub) => el("div", { class: "tk-item" }, el("span", { class: "tk-ico" }, icon), el("b", {}, title), el("small", {}, sub));
  // Wie ein Ticket: oben Termin, gestrichelte Abrisskante, unten „Mitbringen“ und Motivation
  return el("div", { class: "exam-ticket" },
    el("div", { class: "tk-head", onclick: () => goTab("training") },
      el("div", { class: "tk-date" },
        el("span", {}, start.toLocaleDateString("de-DE", { weekday: "short" })),
        el("b", {}, start.getDate()),
        el("span", {}, start.toLocaleDateString("de-DE", { month: "short" }))),
      el("div", { class: "tk-main" },
        el("span", { class: "tk-label" }, `${EXAM_ICON[e.kind] || "🎓"} ${EXAM_KIND[e.kind] || "Prüfung"}`),
        el("div", { class: "tk-row" }, el("b", { class: "tk-time" }, `${fmtRange(e.exam_at, e.duration_min || 55)} Uhr`), countdownEl(e.exam_at, e.duration_min || 55, "tk-count")),
        meet ? el("a", { class: "tk-meet", href: "https://www.google.com/maps/search/?api=1&query=" + encodeURIComponent(meet), target: "_blank", rel: "noopener",
          onclick: (ev) => ev.stopPropagation() }, "📍 " + meet) : null)),
    el("div", { class: "tk-cut" }),
    el("div", { class: "tk-bring" },
      item("🪪", "Ausweis", "Personalausweis oder Pass"),
      item("👓", "Sehhilfe", "Brille/Linsen, falls nötig"),
      item("🧾", "Kontoauszug", "auf Papier, falls TÜV-Zahlung < 1 Woche")),
    el("div", { class: "tk-motto" }, el("span", {}, "Du schaffst es"), easy, el("span", { class: "tk-luck" }, "Viel Erfolg 🍀")));
}

// Freier Termin, der auf Wunsch früher beginnen kann (Fahrstunde davor wurde vorgezogen): frühester Beginn, sonst null
function earlyStartMs(s) {
  if (!s.earlier_from || s.status !== "free") return null;
  const base = new Date(s.starts_at).getTime();
  const ms = Math.max(new Date(s.earlier_from).getTime(), base - 3600000);
  return ms < base && ms > Date.now() + 15 * 60000 ? ms : null;
}

// Dürfen Schüler gerade anfragen? (Einstellung des Fahrlehrers: immer / gesperrt / nur zu bestimmten Zeiten)
const DOW = ["So", "Mo", "Di", "Mi", "Do", "Fr", "Sa"];
function bookingWindow() {
  const st = state.settings || {};
  if (st.booking_closed) return { open: false, text: "Dein Fahrlehrer hat Anfragen gerade gesperrt. Du kannst dir die Termine ansehen, aber noch nichts anfragen." };
  const days = String(st.booking_days || "").split(",").filter((x) => x !== "").map(Number);
  if (!days.length) return { open: true };
  const from = (st.booking_from || "00:00").slice(0, 5), to = (st.booking_to || "24:00").slice(0, 5);
  const now = new Date(new Date().toLocaleString("en-US", { timeZone: "Europe/Berlin" }));
  const hm = timeInput(now);
  const open = days.includes(now.getDay()) && hm >= from && hm < to;
  const when = days.map((d) => DOW[d]).join(", ") + (st.booking_from || st.booking_to ? ` von ${from} bis ${to} Uhr` : "");
  return { open, text: open ? "" : `Anfragen sind nur möglich: ${when}.`, when };
}

function openBooking(s) {
  const win = bookingWindow();
  if (!win.open) return openModal("Anfragen gerade nicht möglich", el("p", {}, win.text), el("div", { class: "actions" }, el("button", { class: "btn", onclick: closeModal }, "OK")));
  const note = el("textarea", { maxlength: 300, placeholder: "Optional, z. B. „Ich habe bis 14 Uhr Schule.“" });
  const counter = el("div", { class: "muted small", style: "text-align:right" }, "0 / 300");
  // Eigener Treffpunkt-Vorschlag (optional) – der Fahrlehrer bestätigt oder schlägt einen anderen vor
  const wishMeet = el("input", { maxlength: 200, placeholder: "z. B. Bahnhof, Haupteingang oder meine Adresse" });
  wishMeet.addEventListener("input", () => (s._wishMeet = wishMeet.value.trim()));
  s._wishMeet = "";
  note.addEventListener("input", () => (counter.textContent = `${note.value.length} / 300`));
  // Abweichung vorschlagen: bis zu 1 Stunde früher oder später (der Fahrlehrer entscheidet)
  const base = new Date(s.starts_at).getTime();
  s._wish = null;
  // Fahrlehrer hat die Fahrstunde davor vorgezogen: Dieser Termin kann auf Wunsch früher beginnen
  const earlyMs = earlyStartMs(s);
  const hasEarly = !!earlyMs;
  const earlyMin = hasEarly ? Math.round((earlyMs - base) / 60000) : null;
  const wishSteps = [-60, -45, -30, -15, 0, 15, 30, 45, 60];
  if (hasEarly && !wishSteps.includes(earlyMin)) { wishSteps.push(earlyMin); wishSteps.sort((a, b) => a - b); }
  const wishBtns = wishSteps.filter((m) => m === 0 || base + m * 60000 > Date.now() + 15 * 60000).map((m) => el("button", {
    type: "button", class: "tab" + (m === 0 ? " active" : "") + (hasEarly && m === earlyMin ? " early-tab" : ""),
    onclick: (e) => {
      s._wish = m ? new Date(base + m * 60000).toISOString() : null;
      wishBtns.forEach((x) => x.classList.toggle("active", x === e.currentTarget));
      wishHint.hidden = !m;
      btn.textContent = m ? `Fahrstunde für ${fmtTime(s._wish)} Uhr anfragen` : "Fahrstunde anfragen";
    },
  }, fmtTime(new Date(base + m * 60000)) + (m === 0 ? " ✓" : "")));
  const wishHint = el("div", { class: "notice", hidden: true, style: "margin-top:8px" }, el("b", {}, "⚠️ Keine Garantie: "),
    "Dein Fahrlehrer sieht deine Wunschzeit und entscheidet, ob es passt. Klappt es nicht, bestätigt er die angegebene Uhrzeit oder lehnt ab.");
  const btn = el("button", { class: "btn" }, "Fahrstunde anfragen");
  btn.onclick = () => busy(btn, async () => {
    const { data: newId, error } = await sb.rpc("book_slot", { p_slot: s.slot_id, p_note: note.value, p_wish: s._wish });
    // Höchstzahl erreicht → Pop-up mit der Möglichkeit, um eine Ausnahme zu bitten
    const limit = error && /LIMIT:(\d+):(\d+):?(!?[\d:]+-[\d:]+)?\|?([UN])?/.exec(error.message || "");
    if (limit) return openLimitRequest(s, note.value, +limit[1], +limit[2], limit[3], limit[4] === "U");
    if (error) throw error;
    if (s._wishMeet) await sb.rpc("set_wish_meeting", { p_booking: newId, p_text: s._wishMeet });
    pushNotify("booking", newId, "request");
    toast("Angefragt! Du siehst unter „Meine Fahrstunden“, sobald dein Fahrlehrer bestätigt.");
    closeModal();
    render();
  });
  let earlyBox = null;
  if (hasEarly) {
    const earlyText = fmtTime(new Date(earlyMs));
    const pickEarly = el("button", { type: "button", class: "btn small ok", onclick: () => {
      wishBtns[wishSteps.filter((m) => m === 0 || base + m * 60000 > Date.now() + 15 * 60000).indexOf(earlyMin)].click();
      btn.scrollIntoView({ behavior: "smooth", block: "center" });
    } }, `⏰ Ab ${earlyText} Uhr anfragen`);
    const askTeacher = waButton(state.settings.admin_phone,
      `Hallo, geht die Fahrstunde am ${fmtDate(s.starts_at)} auch schon ab ${earlyText} Uhr statt ${fmtTime(s.starts_at)} Uhr?`, "💬 Fahrlehrer fragen");
    earlyBox = el("div", { class: "early-hint" },
      el("b", {}, "⏰ Das geht auch früher!"),
      el("div", {}, `Dieser Termin kann schon ab ${earlyText} Uhr beginnen. Frag ihn einfach an oder schreib deinem Fahrlehrer. Er entscheidet, ob es passt.`),
      el("div", { class: "actions", style: "margin:8px 0 0" }, pickEarly, askTeacher));
  }
  openModal("Fahrstunde anfragen",
    el("p", {}, el("b", {}, fmtDate(s.starts_at)), el("br"), fmtRange(s.starts_at, s.duration_min), ` (${s.duration_min} Min.)`),
    s.note ? el("div", { class: "notice wish" }, "📝 ", el("b", {}, "Hinweis: "), s.note) : null,
    earlyBox,
    !feat("wish_time") ? null : el("div", { class: "wish-box" },
      el("b", { class: "wish-box-title" }, "🕐 Andere Uhrzeit gewünscht?"),
      el("div", {}, "Tippe einfach deine Wunschzeit an: bis zu 1 Stunde früher oder später. Dein Fahrlehrer entscheidet, ob es passt."),
      el("div", { class: "tabs wish-tabs" }, wishBtns),
      el("p", { class: "small muted", style: "margin:6px 0 0" }, "✓ = angegebene Uhrzeit, am sichersten."), wishHint),
    meetingBox(meetingOf(s)),
    feat("wish_meeting") ? [el("label", {}, "📍 Anderen Treffpunkt vorschlagen? (optional)"), wishMeet,
      el("p", { class: "muted small", style: "margin:4px 0 0" }, "Dein Fahrlehrer bestätigt ihn oder schlägt einen anderen vor.")] : null,
    el("label", {}, "Kurze Nachricht an deinen Fahrlehrer"), note, counter,
    el("div", { class: "notice" },
      el("b", {}, "Wichtig: "), "Nach der Bestätigung durch deinen Fahrlehrer ist die Fahrstunde verbindlich. ",
      `Kostenlos absagen kannst du bis zum Vortag 18:00 Uhr (hier: ${fmtDeadline(s.starts_at)}). `,
      "Spätere Absagen werden als Fehlstunde berechnet und sind kostenpflichtig."),
    isLate(s.starts_at) ? el("div", { class: "notice danger" },
      "Kurzfristige Buchung: Die Absagefrist ist bereits abgelaufen. Wird diese Fahrstunde bestätigt, ist eine Absage kostenpflichtig.") : null,
    el("div", { class: "actions" }, btn, el("button", { class: "btn ghost", onclick: closeModal }, "Abbrechen")));
}

// Schon angefragter (noch nicht bestätigter) Termin: trotzdem anfragen – landet auf Platz 2, 3 …
function openQueueRequest(s) {
  const win = bookingWindow();
  if (!win.open) return openModal("Anfragen gerade nicht möglich", el("p", {}, win.text), el("div", { class: "actions" }, el("button", { class: "btn", onclick: closeModal }, "OK")));
  const pos = (s.queue_len || 0) + 2;
  const note = el("textarea", { maxlength: 300, placeholder: "Optional, z. B. „Ich könnte auch etwas später.“" });
  const btn = el("button", { class: "btn" }, "🍀 Trotzdem anfragen – Glück versuchen");
  btn.onclick = () => busy(btn, async () => {
    const { data: newId, error } = await sb.rpc("queue_slot", { p_slot: s.slot_id, p_note: note.value });
    // Inzwischen wieder frei → ganz normal anfragen
    if (error && /FREE/.test(error.message || "")) { toast("Der Termin ist gerade frei geworden – du kannst ihn normal anfragen."); return openBooking({ ...s, status: "free" }); }
    if (error) throw error;
    pushNotify("booking", newId, "queued");
    toast(`🍀 Angefragt – du bist auf Platz ${pos}. Wird die Anfrage vor dir nicht bestätigt, rückst du automatisch nach. Viel Glück!`);
    closeModal();
    render();
  });
  openModal("Trotzdem anfragen?",
    el("p", {}, el("b", {}, fmtDate(s.starts_at)), el("br"), fmtRange(s.starts_at, s.duration_min), ` (${s.duration_min} Min.)`),
    el("div", { class: "notice wish" }, el("b", {}, "ℹ️ Schon angefragt: "),
      "Jemand hat diesen Termin schon vor dir angefragt.",
      " Dein Fahrlehrer hat aber noch nicht bestätigt."),
    el("div", { class: "notice" }, el("b", {}, "🍀 Die Chancen sind nicht sehr hoch – aber eine Anfrage lohnt sich oft! "),
      "Meistens bekommt die Person den Termin, die zuerst angefragt hat. ",
      "Manchmal fragen Schüler/innen aber dieselbe Uhrzeit an mehreren Tagen an – dann wird einer der Termine wieder frei. ",
      "Wer schon angefragt hat, rückt dann als Erste/r nach. Also: nutz deine Chance und versuch dein Glück! ",
      "Schau am besten trotzdem auch nach einem freien Termin."),
    el("p", {}, `Du kommst auf `, el("b", {}, `Platz ${pos}`), " (mehr als 2 Anfragen pro Termin gehen nicht). Wird die Anfrage vor dir abgelehnt oder zurückgezogen, rückst du automatisch nach – du bekommst dann eine Mitteilung. Wird sie bestätigt, bekommst du eine Absage."),
    s.note ? el("div", { class: "notice wish" }, "📝 ", el("b", {}, "Hinweis: "), s.note) : null,
    meetingBox(meetingOf(s)),
    el("label", {}, "Kurze Nachricht an deinen Fahrlehrer"), note,
    el("div", { class: "notice" }, el("b", {}, "Wichtig: "), "Bekommst du den Termin, ist die Fahrstunde nach der Bestätigung verbindlich. ",
      `Kostenlos absagen kannst du bis zum Vortag 18:00 Uhr (hier: ${fmtDeadline(s.starts_at)}).`),
    el("div", { class: "actions" }, btn, el("button", { class: "btn ghost", onclick: closeModal }, "Abbrechen")));
}

// Höchstzahl erreicht: Hinweis + kurze Nachricht an den Fahrlehrer → Anfrage als „Ausnahme gewünscht“
// used = Ausnahme-Bitte in dieser Woche schon gestellt → nur noch Hinweis, keine weitere Bitte
function openLimitRequest(s, prevNote, open, max, win, used) {
  const outside = !!win && win.startsWith("!");
  const w = win ? win.replace("!", "").replace("-", " und ") : "";
  const span = !win ? "" : outside ? ` außerhalb von ${w} Uhr` : ` zwischen ${w} Uhr`;
  const msg = el("textarea", { maxlength: 300, placeholder: "z. B. „Meine Prüfung ist bald – könnte ich diese Woche noch eine Stunde fahren?“" });
  msg.value = prevNote || "";
  const btn = el("button", { class: "btn" }, "📨 Trotzdem anfragen (Ausnahme)");
  btn.onclick = () => busy(btn, async () => {
    if (!msg.value.trim()) throw new Error("Bitte schreib kurz, warum du eine weitere Fahrstunde möchtest.");
    const { data: newId, error } = await sb.rpc("book_slot", { p_slot: s.slot_id, p_note: msg.value.trim(), p_exception: true, p_wish: s._wish || null });
    if (error && /LIMIT:.*\|U/.test(error.message || "")) return openLimitRequest(s, msg.value, open, max, win, true);
    if (error) throw error;
    if (s._wishMeet) await sb.rpc("set_wish_meeting", { p_booking: newId, p_text: s._wishMeet });
    pushNotify("booking", newId, "exception");
    toast("Deine Bitte ist bei deinem Fahrlehrer angekommen. Er entscheidet, ob er eine Ausnahme macht.");
    closeModal();
    render();
  });
  const info = el("div", { class: "notice" }, el("b", {}, `Du hast in dieser Woche schon ${open} Fahrstunde${open === 1 ? "" : "n"}${span}`),
    ` – die Höchstzahl pro Woche${span ? " für diese Uhrzeiten" : ""} ist ${max}.`, win ? (outside ? ` Für Termine zwischen ${w} Uhr gilt eine eigene Höchstzahl.` : " Für Termine zu anderen Uhrzeiten gilt eine eigene Höchstzahl.") : "");
  if (used) return openModal("Wochen-Höchstzahl erreicht", info,
    el("div", { class: "notice danger" }, el("b", {}, "Ausnahme schon genutzt: "),
      "Du hast in dieser Woche bereits um eine Ausnahme gebeten. Pro Woche ist nur eine Ausnahme-Bitte möglich – ab nächster Woche kannst du wieder normal anfragen."),
    el("div", { class: "actions" }, el("button", { class: "btn", onclick: closeModal }, "Verstanden")));
  openModal("Wochen-Höchstzahl erreicht", info,
    el("p", {}, "Möchtest du diesen Termin trotzdem? Bitte deinen Fahrlehrer um eine Ausnahme und schreib kurz, warum. Die Ausnahme gilt nur für diesen einen Termin – und pro Woche ist nur eine Ausnahme-Bitte möglich."),
    el("p", { class: "small" }, el("b", {}, fmtDate(s.starts_at)), ` · ${fmtRange(s.starts_at, s.duration_min)}`),
    el("label", {}, "Nachricht an deinen Fahrlehrer"), msg,
    el("div", { class: "actions" }, btn, el("button", { class: "btn ghost", onclick: closeModal }, "Abbrechen")));
}

/* ---------------- Kontrolle: abgehakte Fahrstunden eines Monats – zum Übertragen ins Fahrschulsystem ---------------- */

// Kalenderwoche nach ISO 8601 (Woche beginnt Montag)
function isoWeek(d) {
  const t = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()));
  t.setUTCDate(t.getUTCDate() + 3 - ((t.getUTCDay() + 6) % 7));
  const w1 = new Date(Date.UTC(t.getUTCFullYear(), 0, 4));
  return 1 + Math.round(((t - w1) / 86400000 - 3 + ((w1.getUTCDay() + 6) % 7)) / 7);
}
const monthName = (d) => d.toLocaleDateString("de-DE", { month: "long", year: "numeric" });

async function loadControlRows(from, to) {
  const cols = "id,status,actual_minutes,lesson_type,late_cancel,cancel_reason,sick_paid,transferred_at,no_pay,teacher_note,booked_on,profiles(first_name,last_name,license_class,is_conversion),slots!inner(id,starts_at,duration_min)";
  const [r1, r2] = await Promise.all([
    sb.from("bookings").select(cols).gte("slots.starts_at", from.toISOString()).lt("slots.starts_at", to.toISOString()),
    // in diesem Monat eingetragen, aber an einem anderen Tag gefahren
    sb.from("bookings").select(cols).gte("booked_on", dateInput(from)).lt("booked_on", dateInput(to)),
  ]);
  if (r1.error) throw r1.error;
  const seen = new Set(), data = [];
  for (const b of (r1.data || []).concat(r2.error ? [] : r2.data || [])) if (!seen.has(b.id)) { seen.add(b.id); data.push(b); }
  // Alle bestätigten Fahrstunden (abgehakt oder noch nicht) + kostenpflichtige Fehlstunden
  return data.filter((b) => b.slots && (b.status === "confirmed" || b.late_cancel || isSickPaid(b)))
    .sort((a, b) => (effDay(a) + a.slots.starts_at).localeCompare(effDay(b) + b.slots.starts_at));
}
const SICK_TEXT = "Sondertätigkeit: Schüler/in krank gemeldet";
const controlKind = (b) => (b.status === "confirmed" ? LESSON_TYPES[b.lesson_type || "normal"] : isSickPaid(b) ? SICK_TEXT : "Fehlstunde (kostenpflichtig)");
// Zusammenfassung: Anzahl Fahrstunden und Minuten (bewusst nur Minuten, keine Stunden-Umrechnung)
const sumLine = (list) => {
  const driven = list.filter((b) => b.status === "confirmed");
  const min = driven.reduce((s, b) => s + b.actual_minutes, 0);
  const sick = list.filter(isSickPaid).length, late = list.length - driven.length - sick;
  return [driven.length ? `${driven.length} Fahrstunde${driven.length === 1 ? "" : "n"} · ${min} Min.` : "",
    late ? `${late} Fehlstunde${late === 1 ? "" : "n"}` : "", sick ? `${sick}× 🤒 Sondertätigkeit (Schüler/in krank)` : ""].filter(Boolean).join(" · ");
};

// Kontrolle: schlichte Monatsliste Tag für Tag – wer, wann, wie lange; Tages- und Monatsminuten (für die Abrechnung)
async function adminControl() {
  const m = state.controlMonth || new Date(new Date().getFullYear(), new Date().getMonth(), 1);
  state.controlMonth = m;
  const from = new Date(m.getFullYear(), m.getMonth(), 1), to = new Date(m.getFullYear(), m.getMonth() + 1, 1);
  const [bookRows, examRes, theoryRes, payRes, ownRes] = await Promise.all([
    loadControlRows(from, to),
    sb.from("exams").select("id,kind,exam_at,duration_min,result,profiles(first_name,last_name)").gte("exam_at", from.toISOString()).lt("exam_at", to.toISOString()),
    sb.from("theory_lessons").select("id,held_at,duration_min,note,done").eq("teacher_id", state.profile.id).gte("held_at", from.toISOString()).lt("held_at", to.toISOString()).order("held_at"),
    sb.from("teacher_pay").select("*").eq("teacher_id", state.profile.id).maybeSingle(),
    sb.from("own_entries").select("id,kind,lesson_type,student_name,starts_at,duration_min,done,note,transferred_at,no_pay,booked_on,exam_result").eq("teacher_id", state.profile.id).gte("starts_at", from.toISOString()).lt("starts_at", to.toISOString()).order("starts_at"),
  ]);
  // Schüler/innen ohne App: auch in diesem Monat eingetragene, aber an einem anderen Tag gefahrene
  const ownMoved = await sb.from("own_entries").select("id,kind,lesson_type,student_name,starts_at,duration_min,done,note,transferred_at,no_pay,booked_on,exam_result").eq("teacher_id", state.profile.id).gte("booked_on", dateInput(from)).lt("booked_on", dateInput(to));
  if (!ownMoved.error && ownRes.data) for (const x of ownMoved.data || []) if (!ownRes.data.some((y) => y.id === x.id)) ownRes.data.push(x);
  // Eigene Fahrstunden (Schüler ohne App) wie normale Fahrstunden behandeln
  const ownAll = ownRes.data || [];
  const allRows = bookRows.concat(ownAll.filter((x) => x.kind === "lesson").map((x) => ({
    id: x.id, _own: true, _src: x, status: "confirmed", actual_minutes: x.done ? x.duration_min : null, lesson_type: x.lesson_type || "normal",
    transferred_at: x.transferred_at, no_pay: !!x.no_pay, booked_on: x.booked_on || null, profiles: { first_name: x.student_name, last_name: "" }, slots: { id: null, starts_at: x.starts_at, duration_min: x.duration_min } })))
    .sort((a, b) => (effDay(a) + a.slots.starts_at).localeCompare(effDay(b) + b.slots.starts_at));
  // Gezählt wird am eingetragenen Tag; an einem anderen Tag gefahrene, die in einen anderen Monat eingetragen sind, gehören dorthin
  const inMonth = (k) => k >= dateInput(from) && k < dateInput(to);
  const movedAway = allRows.filter((b) => isMoved(b) && !inMonth(effDay(b)) && inMonth(dateInput(b.slots.starts_at)));
  allRows.splice(0, allRows.length, ...allRows.filter((b) => inMonth(effDay(b))));
  const isTicked = (b) => b.status === "confirmed" && b.actual_minutes !== null;
  const isFinished = (b) => isTicked(b) || b.status !== "confirmed";
  // Abrechnung und Übertragen betreffen nur Abgehaktes und Fehlstunden
  const rows = allRows.filter(isFinished);
  const openOnly = !!state.controlOpenOnly;
  const shown = openOnly ? allRows.filter((b) => !b.transferred_at) : allRows;
  const openCount = () => rows.filter((b) => !b.transferred_at).length;
  const openInfo = el("span", { class: "small" });
  const updateOpen = () => (openInfo.textContent = openCount() ? `Noch zu übertragen: ${openCount()}` : "✓ Alles übertragen");
  updateOpen();

  async function setTransferred(list, on) {
    const stamp = on ? new Date().toISOString() : null;
    const bk = list.filter((b) => !b._own), ow = list.filter((b) => b._own);
    if (bk.length) { const { error } = await sb.from("bookings").update({ transferred_at: stamp }).in("id", bk.map((b) => b.id)); if (error) throw error; }
    if (ow.length) { const { error } = await sb.from("own_entries").update({ transferred_at: stamp }).in("id", ow.map((b) => b.id)); if (error) throw error; }
    list.forEach((b) => (b.transferred_at = on ? new Date().toISOString() : null));
  }
  // Noch nicht abgehakt: deutlich markiert, ab 45 Min. vor Beginn direkt hier abhaken
  const saveTick = async (b, patch, msg) => {
    const { error } = b._own ? await sb.from("own_entries").update({ done: true }).eq("id", b.id) : await sb.from("bookings").update(patch).eq("id", b.id);
    if (error) throw error;
    if (!b._own && patch.actual_minutes) tickPush(b.id);
    toast(msg);
    render();
  };
  const todoLine = (b) => {
    const start = new Date(b.slots.starts_at).getTime(), nowMs = Date.now();
    const over = start + b.slots.duration_min * 60000 <= nowMs;
    const canTick = nowMs >= start - 45 * 60000;
    const tick = canTick && feat("quick_tick") ? el("button", { type: "button", class: "tr-tick", title: `Gefahren – ${b.slots.duration_min} Min. abhaken`, "aria-label": "Gefahren abhaken", onclick: async (ev) => {
      if (!b._own && askSchalt(b)) return openSchaltAsk(b, b.slots.duration_min, saveTick);
      const btn = ev.currentTarget; btn.disabled = true;
      try { await saveTick(b, { actual_minutes: b.slots.duration_min, lesson_type: b.lesson_type || "normal" }, `✓ ${fullName(b.profiles)}: ${b.slots.duration_min} Min. gefahren`); }
      catch (e) { btn.disabled = false; fail(e); }
    } }, "✓") : null;
    return el("div", { class: "cl-row tap-row todo" + (over ? " over" : ""), onclick: rowTap(() => (b._own ? openPlanned("own", b._src) : openAdminSlot(b.slots.id))) },
      el("span", { class: "cl-time" }, fmtTime(b.slots.starts_at)),
      el("span", { class: "cl-name" }, fullName(b.profiles)),
      feat("notes") ? noteIcon(b._own ? b._src.note : b.teacher_note, `📝 ${fullName(b.profiles)}`) : null,
      el("span", { class: "cl-flag" }, over ? "☐ nicht abgehakt" : "☐ geplant", ` · ${b.slots.duration_min} Min.`, b.no_pay ? el("span", { class: "unpaid-tag" }, " 💸 unbezahlt") : null),
      tick);
  };
  // Eine Zeile: Uhrzeit · Name · Minuten · Haken „übertragen“
  const line = (b) => {
    if (!isFinished(b)) return todoLine(b);
    const ok = b.status === "confirmed";
    const box = el("input", { type: "checkbox", checked: !!b.transferred_at, title: "Ins Fahrschulsystem übertragen", "aria-label": "Übertragen" });
    const row = el("div", { class: "cl-row tap-row" + (ok ? "" : " late") + (b.no_pay ? " unpaid" : "") + (b.transferred_at ? " sent" : ""),
      onclick: rowTap(() => (b._own ? openPlanned("own", b._src) : openAdminSlot(b.slots.id))) },
      el("span", { class: "cl-time" }, fmtTime(b.slots.starts_at)),
      el("span", { class: "cl-name" }, isSickPaid(b) ? `🤒 ${fullName(b.profiles)} krank gemeldet` : fullName(b.profiles), isMoved(b) ? el("small", { class: "moved-tag" }, `↪ ${drivenOnText(b)}`) : null),
      feat("notes") ? noteIcon(b._own ? b._src.note : b.teacher_note, `📝 ${fullName(b.profiles)}`) : null,
      el("b", { class: "cl-min" }, isSickPaid(b) && !b.no_pay ? `Sondertätigkeit · ${b.slots.duration_min} Min.` : b.no_pay ? el("span", { class: "unpaid-tag" }, `💸 unbezahlt · ${ok ? b.actual_minutes : b.slots.duration_min} Min.`)
        : ok ? `✓ ${b.actual_minutes} Min.` : `Fehlstunde · ${b.slots.duration_min} Min.`),
      el("label", { class: "check cl-box", title: "Ins Fahrschulsystem übertragen" }, box));
    box.addEventListener("change", async () => {
      box.disabled = true;
      try { await setTransferred([b], box.checked); row.classList.toggle("sent", box.checked); updateOpen(); }
      catch (e) { box.checked = !box.checked; fail(e); }
      box.disabled = false;
    });
    return row;
  };
  // Nach Tagen gruppieren (nur Tage mit Fahrstunden)
  // Minuten, die bezahlt werden: gefahrene Minuten + Fehlstunden (geplante Dauer)
  const paidMin = (b) => (b.no_pay ? 0 : isTicked(b) ? b.actual_minutes : b.status !== "confirmed" && (b.late_cancel || isSickPaid(b)) ? b.slots.duration_min : 0);
  const dayMin = (list) => list.reduce((n, b) => n + paidMin(b), 0);
  // Weitere relevante Einträge des Tages: Prüfungen (auch Schaltkompetenz, auch ohne App) und Theorie – nichts Privates
  const nowMs0 = Date.now();
  const allExtras = [
    ...(examRes.data || []).map((e) => ({ at: e.exam_at, min: new Date(e.exam_at).getTime() <= nowMs0 ? (e.duration_min || 55) : 0,
      icon: EXAM_ICON[e.kind] || "🎓", text: `${e.kind === "schalt" ? "Schaltkompetenz" : "Prüfung"} · ${fullName(e.profiles || {})}`, dur: e.duration_min || 55,
      res: e.result === "passed" ? "bestanden" : e.result === "failed" ? "nicht bestanden" : "" })),
    ...ownAll.filter((x) => x.kind === "exam").map((x) => ({ at: x.starts_at, min: new Date(x.starts_at).getTime() <= nowMs0 ? x.duration_min : 0,
      icon: "🎓", text: `Prüfung · ${x.student_name} (ohne App)`, dur: x.duration_min, res: ownExamRes(x).replace(/^\S+ /, "") })),
    ...(theoryRes.data || []).map((t) => ({ at: t.held_at, min: new Date(t.held_at).getTime() <= nowMs0 ? t.duration_min : 0,
      icon: "📚", text: "Theorie" + (t.note ? ` · ${t.note}` : ""), dur: t.duration_min, res: new Date(t.held_at).getTime() > nowMs0 ? "geplant" : t.done ? "✓ abgehakt" : "" })),
  ];
  const extras = openOnly ? [] : allExtras;
  const extraLine = (x) => el("div", { class: "cl-row extra" + (x.ghost ? " ghost tap-row" : "") + (x.empty ? " empty-day" : x.whole ? " off-day" : ""), onclick: x.open ? rowTap(x.open) : null },
    el("span", { class: "cl-time" }, x.whole ? "–" : fmtTime(x.at)), el("span", { class: "cl-name" }, x.whole ? x.text : `${x.icon} ${x.text}`),
    el("b", { class: "cl-min" }, x.empty ? "" : x.whole ? "ganzer Tag" : x.ghost ? "zählt dort" : `${x.dur} Min.${x.res ? ` · ${x.res}` : ""}`), el("span", {}));
  const days = [];
  const dayOf = (key) => { let d = days.find((x) => x.key === key); if (!d) days.push((d = { key, list: [], extra: [] })); return d; };
  for (const b of shown) dayOf(effDay(b)).list.push(b);
  // Am echten Fahrtag ein Hinweis, wo die Fahrstunde eingetragen ist
  for (const b of allRows.filter(isMoved).concat(movedAway)) if (inMonth(dateInput(b.slots.starts_at)))
    dayOf(dateInput(b.slots.starts_at)).extra.push({ at: b.slots.starts_at, min: 0, icon: "→", text: `${fullName(b.profiles)} – im System eingetragen am ${fmtDayStr(b.booked_on)}`, dur: b.slots.duration_min, res: "", ghost: true, open: () => (b._own ? openPlanned("own", b._src) : openAdminSlot(b.slots.id)) });
  for (const x of extras) dayOf(dateInput(x.at)).extra.push(x);
  // Nicht gearbeitet: Urlaub, Krank, Fortbildung, Feiertag, frei – jeder Tag (Mo–Sa) einzeln, damit der Monat lückenlos ist
  await loadTimeOff();
  if (!openOnly) for (const t of state.timeOff || []) {
    const a = t.from_day > dateInput(from) ? t.from_day : dateInput(from), z = t.to_day < dateInput(addDays(to, -1)) ? t.to_day : dateInput(addDays(to, -1));
    for (let d = fromInputs(a, "12:00"); dateInput(d) <= z; d = addDays(d, 1)) if (isWorkday(d))
      dayOf(dateInput(d)).extra.push({ at: fromInputs(dateInput(d), "00:00").toISOString(), min: 0, whole: true, text: offDayLabel(t.note) });
  }
  // Lückenlos bis heute: Arbeitstage ganz ohne Eintrag als „– kein Eintrag“
  if (!openOnly) {
    const lastKey = dateInput(new Date()) < dateInput(addDays(to, -1)) ? dateInput(new Date()) : dateInput(addDays(to, -1));
    for (let d = fromInputs(dateInput(from), "12:00"); dateInput(d) <= lastKey; d = addDays(d, 1))
      if (isWorkday(d) && !days.some((x) => x.key === dateInput(d)))
        dayOf(dateInput(d)).extra.push({ at: fromInputs(dateInput(d), "00:00").toISOString(), min: 0, whole: true, empty: true, text: "kein Eintrag" });
  }
  days.sort((a, b) => a.key.localeCompare(b.key));
  const sickRows = rows.filter((b) => isSickPaid(b) && !b.no_pay);
  const driven = rows.filter((b) => b.status === "confirmed" && !b.no_pay), totalMin = dayMin(rows), late = rows.filter((b) => b.status !== "confirmed" && !b.no_pay && !isSickPaid(b)).length;
  const unpaid = rows.filter((b) => b.no_pay);
  const lateMin = rows.filter((b) => b.status !== "confirmed").reduce((n, b) => n + paidMin(b), 0);
  const notTicked = allRows.filter((b) => !isFinished(b) && new Date(b.slots.starts_at).getTime() + b.slots.duration_min * 60000 <= Date.now()).length;
  // Monatsübersicht: Prüfungen, Theorie, Gesamtzeit, unverbindlicher Lohn
  const examsApp = (examRes.data || []).filter((e) => new Date(e.exam_at).getTime() <= Date.now());
  const examsOwn = ownAll.filter((x) => x.kind === "exam" && new Date(x.starts_at).getTime() <= Date.now());   // Prüfungen von Schülern ohne App
  const examsDone = examsApp.concat(examsOwn);
  const examMin = examsApp.reduce((n, e) => n + (e.duration_min || 55), 0) + examsOwn.reduce((n, x) => n + x.duration_min, 0);
  const theoryAll = theoryRes.data || [];
  const theory = theoryAll.filter((t) => new Date(t.held_at).getTime() <= Date.now());   // geplante, noch nicht gehaltene zählen nicht mit
  const theoryMin = theory.reduce((n, t) => n + t.duration_min, 0);
  // Für den Lohn: nur Fahrstunden, die nicht als „zählt nicht für den Lohn“ markiert sind
  const payMin = dayMin(rows.filter((b) => !b.no_pay && b.status === "confirmed"));
  const payLateMin = dayMin(rows.filter((b) => !b.no_pay && b.status !== "confirmed"));
  const nightMin = driven.filter((b) => b.lesson_type === "nacht" && !b.no_pay).reduce((n, b) => n + b.actual_minutes, 0);
  const allMin = totalMin + theoryMin + examMin;
  await loadTimeOff();
  const yKey = (mm) => `${m.getFullYear()}-${pad(mm)}`;
  const vacMonth = countVacation(state.timeOff, dateInput(from), dateInput(addDays(to, -1)));
  const vacYear = countVacation(state.timeOff, `${yKey(1)}-01`, `${yKey(12)}-31`);
  const sickMonth = countVacation(state.timeOff, dateInput(from), dateInput(addDays(to, -1)), /krank/i);   // eigene Krankheitstage (Lohnfortzahlung)
  const monthCard = monthOverview({ vacMonth, vacYear, year: m.getFullYear(), examCount: examsDone.length, theory, theoryAll, theoryMin, allMin, drivenMin: payMin, lateMin: payLateMin, sickMonth, nightMin, pay: payRes.data || null, schemaOk: !theoryRes.error });

  // 📄 Monatsabschluss: alle Tage mit Fahrstunden (Uhrzeit, Dauer), Fehlstunden, Prüfungen, Theorie, Urlaub und Krankheitstage mit Datum
  function monthClosePrint() {
    const w = window.open("", "_blank");
    if (!w) return toast("Bitte Pop-ups für diese Seite erlauben.", true);
    const d = w.document;
    d.title = "Monatsabschluss " + monthName(m);
    const css = d.createElement("style");
    css.textContent = "body{font:13px system-ui,sans-serif;margin:24px;color:#111}h1{font-size:20px;margin:0 0 2px}h2{font-size:15px;margin:18px 0 6px}" +
      "table{border-collapse:collapse;width:100%}th,td{border:1px solid #bbb;padding:4px 7px;text-align:left}th{background:#eee}td.r,th.r{text-align:right}" +
      "tr.day td{background:#e6f2f8;font-weight:700}tr.sum td{font-weight:700;background:#f6f6f6}.muted{color:#666}.box{display:flex;flex-wrap:wrap;gap:8px;margin:8px 0}.box div{border:1px solid #ccc;border-radius:8px;padding:6px 10px}.box b{display:block;font-size:16px}";
    d.head.append(css);
    const tag = (t, txt, cls) => { const e = d.createElement(t); if (txt !== undefined && txt !== null) e.textContent = txt; if (cls) e.className = cls; return e; };
    const tr = (cells, cls) => { const r = tag("tr", undefined, cls); cells.forEach(([v, c]) => r.append(tag("td", v, c))); return r; };
    // Einträge je Tag: Fahrstunden (bezahlt), Fehlstunden, Prüfungen, gehaltene Theorie
    const items = rows.filter((b) => !b.no_pay && paidMin(b) > 0).map((b) => ({ at: b.slots.starts_at, day: effDay(b), name: fullName(b.profiles),
      kind: (b.status === "confirmed" ? LESSON_TYPES[b.lesson_type || "normal"] : isSickPaid(b) ? SICK_TEXT : `Fehlstunde (${STATUS_TEXT[b.status] || "ausgefallen"})`) + (isMoved(b) ? ` – ${drivenOnText(b)}` : ""), min: paidMin(b) }))
      .concat(allExtras.filter((x) => x.min > 0).map((x) => ({ at: x.at, day: dateInput(x.at), name: x.text.replace(/^(Prüfung|Schaltkompetenz|Theorie) · /, ""), kind: x.text.split(" · ")[0], min: x.min })))
      .sort((a, b) => (a.day + a.at).localeCompare(b.day + b.at));
    const table = tag("table");
    const head = tag("tr"); ["Uhrzeit", "Schüler/in", "Art", "Dauer"].forEach((h, i) => head.append(tag("th", h, i === 3 ? "r" : ""))); table.append(head);
    let monthMin = 0;
    const byDay = new Map();
    items.forEach((x) => { const k = x.day; if (!byDay.has(k)) byDay.set(k, []); byDay.get(k).push(x); });
    for (const [k, list] of byDay) {
      const dayMinutes = list.reduce((n, x) => n + x.min, 0); monthMin += dayMinutes;
      table.append(tr([[new Date(k + "T12:00:00").toLocaleDateString("de-DE", { weekday: "long", day: "2-digit", month: "2-digit", year: "numeric" })], [""], [""], [`${dayMinutes} Min.`, "r"]], "day"));
      list.forEach((x) => table.append(tr([[`${fmtTime(x.at)} Uhr`], [x.name], [x.kind], [`${x.min} Min.`, "r"]])));
    }
    table.append(tr([["Monat gesamt"], [""], [`${items.length} Einträge`], [`${monthMin} Min.`, "r"]], "sum"));
    // Urlaub und Krankheitstage mit Datum
    const offList = (re) => (state.timeOff || []).filter((t) => re.test(t.note || "") && t.to_day >= dateInput(from) && t.from_day <= dateInput(addDays(to, -1)))
      .map((t) => `${fmtDayStr(t.from_day < dateInput(from) ? dateInput(from) : t.from_day)}${t.from_day === t.to_day ? "" : " – " + fmtDayStr(t.to_day > dateInput(addDays(to, -1)) ? dateInput(addDays(to, -1)) : t.to_day)}`);
    const vac = offList(/urlaub/i), sick = offList(/krank/i);
    const otherOff = (state.timeOff || []).filter((t) => !/urlaub|krank/i.test(t.note || "") && t.to_day >= dateInput(from) && t.from_day <= dateInput(addDays(to, -1)))
      .map((t) => [offDayLabel(t.note), `${fmtDayStr(t.from_day < dateInput(from) ? dateInput(from) : t.from_day)}${t.from_day === t.to_day ? "" : " – " + fmtDayStr(t.to_day > dateInput(addDays(to, -1)) ? dateInput(addDays(to, -1)) : t.to_day)}`]);
    const sickMonth = countVacation(state.timeOff, dateInput(from), dateInput(addDays(to, -1)), /krank/i);
    const box = tag("div", undefined, "box");
    [[`${driven.length}`, "Fahrstunden"], [`${totalMin} Min.`, "Fahr- und Fehlstunden"], [String(late), "Fehlstunden"], ...(sickRows.length ? [[String(sickRows.length), "Sondertätigkeit (Schüler/in krank)"]] : []), [String(examsDone.length), "Prüfungen"],
      [`${theoryMin} Min.`, "Theorie"], [String(vacMonth), "Urlaubstage"], [String(sickMonth), "Krankheitstage"], [`${monthMin} Min.`, "Gesamt"]]
      .forEach(([v, l]) => { const x = tag("div"); x.append(tag("b", v), tag("span", l)); box.append(x); });
    const offTable = tag("table");
    const oh = tag("tr"); ["", "Datum"].forEach((h) => oh.append(tag("th", h))); offTable.append(oh);
    vac.forEach((x) => offTable.append(tr([["🏖️ Urlaub"], [x]])));
    sick.forEach((x) => offTable.append(tr([["🤒 Krank"], [x]])));
    otherOff.forEach(([k, x]) => offTable.append(tr([[k], [x]])));
    if (!vac.length && !sick.length && !otherOff.length) offTable.append(tr([["–"], ["Keine freien Tage"]]));
    d.body.append(tag("h1", `Monatsabschluss – ${monthName(m)}`),
      tag("div", `${state.settings.display_name || fullName(state.profile)} · erstellt am ${new Date().toLocaleDateString("de-DE")}`, "muted"),
      box, tag("h2", "Nicht gearbeitet: Urlaub, Krank, Fortbildung, frei"), offTable, tag("h2", "Fahrstunden, Fehlstunden, Prüfungen und Theorie nach Tagen"), table,
      tag("p", "Unbezahlte Fahrstunden sind nicht enthalten. Fehlstunden und Sondertätigkeiten (Schüler/in krank mit Attest) zählen mit ihrer geplanten Dauer.", "muted"));
    setTimeout(() => w.print(), 300);
  }
  const prev = el("button", { class: "btn small ghost", onclick: () => { state.controlMonth = new Date(m.getFullYear(), m.getMonth() - 1, 1); render(); } }, "‹");
  const next = el("button", { class: "btn small ghost", onclick: () => { state.controlMonth = new Date(m.getFullYear(), m.getMonth() + 1, 1); render(); } }, "›");
  const onlyOpen = el("input", { type: "checkbox", checked: openOnly });
  onlyOpen.addEventListener("change", () => { state.controlOpenOnly = onlyOpen.checked; render(); });
  const totals = el("div", { class: "cl-totals" },
    el("div", {}, el("b", {}, String(driven.length)), el("span", {}, "Fahrstunden")),
    el("div", {}, el("b", {}, String(totalMin)), el("span", {}, lateMin ? (late && sickRows.length ? "Minuten (inkl. Fehlstd. und Sondertätigkeit)" : late ? "Minuten (inkl. Fehlstd.)" : "Minuten (inkl. Sondertätigkeit)") : "Minuten")),
    notTicked ? el("div", { class: "warn" }, el("b", {}, String(notTicked)), el("span", {}, "nicht abgehakt")) : null,
    late ? el("div", { class: "warn" }, el("b", {}, String(late)), el("span", {}, late === 1 ? "Fehlstunde" : "Fehlstunden")) : null,
    sickRows.length ? el("div", {}, el("b", {}, String(sickRows.length)), el("span", {}, "🤒 Sondertätigkeit (Schüler/in krank)")) : null,
    unpaid.length ? el("div", { class: "unpaid" }, el("b", {}, String(unpaid.length)), el("span", {}, "💸 unbezahlt (nicht mitgezählt)")) : null);

  return el("div", {},
    el("div", { class: "card" },
      el("div", { class: "done-row", style: "justify-content:space-between;margin:0 0 10px" },
        prev, el("b", { style: "font-size:17px" }, monthName(m)), next),
      totals,
      el("div", { class: "done-row", style: "justify-content:space-between;margin:10px 0 0" }, openInfo,
        el("label", { class: "check", style: "margin:0" }, onlyOpen, el("span", { class: "small" }, "Nur nicht übertragene"))),
      el("div", { class: "actions" },
        el("button", { class: "btn small ghost", onclick: () => exportControlCsv(m, rows.filter((b) => !b.no_pay)) }, "📊 Excel"),
        el("button", { class: "btn small ghost", onclick: () => exportControlPrint(m, rows.filter((b) => !b.no_pay)) }, "🖨️ Drucken / PDF"),
        el("button", { class: "btn small", onclick: () => monthClosePrint() }, "📄 Monatsabschluss"))),
    monthCard,
    days.length ? el("div", { class: "card cl-list" },
      days.map((d) => el("div", { class: "cl-day" },
        el("div", { class: "cl-head" },
          el("span", {}, new Date(d.key + "T12:00:00").toLocaleDateString("de-DE", { weekday: "short", day: "2-digit", month: "2-digit" })),
          el("b", {}, (() => { const n = dayMin(d.list.filter(isFinished)) + d.extra.reduce((a, x) => a + x.min, 0); return n ? `${n} Min.` : "–"; })())),
        d.list.map((b) => ({ at: b.slots.starts_at, node: line(b) })).concat(d.extra.map((x) => ({ at: x.at, node: extraLine(x) })))
          .sort((a, b) => a.at.localeCompare(b.at)).map((x) => x.node))),
      el("div", { class: "cl-sum" }, el("span", {}, `Monat gesamt · ${driven.length} Fahrstunde${driven.length === 1 ? "" : "n"}` + (late ? ` · ${late} Fehlstd.` : "")), el("b", {}, `${totalMin} Min.`)))
      : el("p", { class: "muted" }, openOnly && allRows.length ? "Alles übertragen – nichts mehr offen. 👍" : "In diesem Monat gibt es noch keine bestätigten Fahrstunden."));
}

// Gesamtzeit gut lesbar
const fmtHours = (min) => (min >= 60 ? `${Math.floor(min / 60)} Std.${min % 60 ? ` ${min % 60} Min.` : ""}` : `${min} Min.`);
const euro = (v) => (+v || 0).toLocaleString("de-DE", { style: "currency", currency: "EUR" });
// Unverbindliche Brutto-Schätzung: Sätze je 45 Minuten, Prüfungszuschlag je Prüfung; Fehlstunden zählen nicht mit
// Urlaubstage (Eintrag mit „Urlaub“) zwischen zwei Tagen zählen – Sonntage zählen nicht
const VACATION_MIN = 480;   // 1 Urlaubstag = 480 Min. Fahrstunde
// Art eines freien Tages aus dem Grund: Krank, Urlaub, Fortbildung, Feiertag oder sonst frei
const offKind = (note) => (/krank/i.test(note || "") ? ["🤒", "Krank"] : /urlaub/i.test(note || "") ? ["🏖️", "Urlaub"]
  : /fortbild|schulung|seminar|weiterbild/i.test(note || "") ? ["📚", "Fortbildung"] : /feiertag/i.test(note || "") ? ["🎉", "Feiertag"] : ["⛔", "Frei"]);
const offDayLabel = (note) => { const [ic, k] = offKind(note); const n = (note || "").trim(); return !n ? `${ic} ${k}` : n.toLowerCase().includes(k.toLowerCase()) ? `${ic} ${n}` : `${ic} ${k} · ${n}`; };
function countVacation(list, fromKey, toKey, re = /urlaub/i) {
  let n = 0;
  for (const t of list || []) {
    if (!re.test(t.note || "")) continue;
    const a = t.from_day > fromKey ? t.from_day : fromKey, b = t.to_day < toKey ? t.to_day : toKey;
    for (let d = fromInputs(a, "12:00"); dateInput(d) <= b; d = addDays(d, 1)) if (isWorkday(d)) n++;
  }
  return n;
}
function payEstimate(pay, d) {
  const per45 = (rate, min) => (+rate || 0) * min / LESSON_MIN;
  const parts = [
    ["Fahrstunden", per45(pay.lesson_rate, d.drivenMin), +pay.lesson_rate > 0],
    [`Fehlstunden (${d.lateMin || 0} Min.)`, per45(pay.lesson_rate, d.lateMin || 0), +pay.lesson_rate > 0 && d.lateMin > 0],
    [`Krankheitstage (${d.sickMonth || 0} × ${VACATION_MIN} Min.)`, per45(pay.lesson_rate, (d.sickMonth || 0) * VACATION_MIN), +pay.lesson_rate > 0 && d.sickMonth > 0],
    [`Urlaub (${d.vacMonth || 0} × ${VACATION_MIN} Min.)`, per45(pay.lesson_rate, (d.vacMonth || 0) * VACATION_MIN), +pay.lesson_rate > 0 && d.vacMonth > 0],
    // Theorie wird wie eine Fahrstunde je 45 Min. bezahlt (90 Min. Theorie = 2 × Satz), ein Zuschlag kommt ggf. obendrauf
    [`Theorieunterricht (${d.theoryMin || 0} Min.)`, per45(pay.lesson_rate, d.theoryMin), +pay.lesson_rate > 0 && d.theoryMin > 0],
    ["Zuschlag Theorie", per45(pay.theory_bonus, d.theoryMin), +pay.theory_bonus > 0],
    ["Zuschlag Prüfungen", (+pay.exam_bonus || 0) * d.examCount, +pay.exam_bonus > 0],
    ["Zuschlag Nachtfahrten", per45(pay.night_bonus, d.nightMin), +pay.night_bonus > 0],
  ].filter((x) => x[2]);
  return { parts, total: parts.reduce((n, x) => n + x[1], 0) };
}
function monthOverview(d) {
  const addTheory = el("button", { class: "btn small", onclick: () => openTheoryForm() }, "➕ Theorie eintragen");
  const tl = d.theoryAll || d.theory;
  const theoryList = tl.length ? el("details", { class: "fold" },
    el("summary", {}, `Theoriestunden (${d.theory.length}${tl.length > d.theory.length ? ` + ${tl.length - d.theory.length} geplant` : ""})`),
    tl.map((t) => {
      const del = el("button", { type: "button", class: "btn small ghost danger-text" }, "Löschen");
      del.onclick = () => busy(del, async () => {
        if (!confirm("Diese Theoriestunde löschen?")) return;
        const { error } = await sb.from("theory_lessons").delete().eq("id", t.id);
        if (error) throw error;
        render();
      });
      return el("div", { class: "cl-row", style: "cursor:default" },
        el("span", { class: "cl-name" }, `${new Date(t.held_at).getTime() > Date.now() ? "🗓 geplant · " : ""}${fmtDay(t.held_at)} ${fmtTime(t.held_at)}${t.note ? ` · ${t.note}` : ""}`),
        el("b", { class: "cl-min" }, `${t.duration_min} Min.`), del);
    })) : null;
  const pay = d.pay || {};
  const est = payEstimate(pay, d);
  const field = (label, key) => {
    const input = el("input", { type: "number", min: 0, step: "0.01", inputmode: "decimal", value: pay[key] ?? "", placeholder: "0,00" });
    return { key, input, node: el("div", {}, el("label", {}, label), input) };
  };
  const fields = [field("Fahrstunde und Theorie, brutto je 45 Min. (€)", "lesson_rate"), field("Zuschlag Theorie je 45 Min. (€)", "theory_bonus"),
    field("Zuschlag je Prüfung (€)", "exam_bonus"), field("Zuschlag Nachtfahrt je 45 Min. (€)", "night_bonus"),
    field("Urlaubstage pro Jahr", "vacation_days"), field(`Urlaubstage ${d.year} schon genommen (selbst eingetragen, z. B. vor der App)`, "vacation_taken")];
  fields[4].input.step = "1"; fields[4].input.placeholder = "z. B. 25";
  fields[5].input.step = "1"; fields[5].input.placeholder = "z. B. 5";
  // Selbst eingetragene Tage gelten nur für ihr Jahr
  const manualTaken = +pay.vacation_taken_year === d.year ? +pay.vacation_taken || 0 : 0;
  fields[5].input.value = manualTaken || "";
  const takenYear = d.vacYear + manualTaken;
  const save = el("button", { class: "btn small" }, "Speichern");
  save.onclick = () => busy(save, async () => {
    const row = { teacher_id: state.profile.id, updated_at: new Date().toISOString() };
    for (const f of fields) {
      const v = f.input.value === "" ? null : +f.input.value;
      if (v !== null && (isNaN(v) || v < 0 || v > 100000)) throw new Error("Bitte gültige Beträge eintragen");
      row[f.key] = v;
    }
    row.vacation_taken_year = d.year;
    const { error } = await sb.from("teacher_pay").upsert(row);
    if (error) throw error;
    toast("Lohnangaben gespeichert.");
    render();
  });
  return el("div", { class: "card" },
    el("h3", { class: "sec-title", style: "margin-top:0" }, "📈 Monatsübersicht"),
    el("div", { class: "cl-totals" },
      el("div", {}, el("b", {}, String(d.examCount)), el("span", {}, d.examCount === 1 ? "Prüfung" : "Prüfungen")),
      el("div", {}, el("b", {}, String(d.theory.length)), el("span", {}, "Theoriestunden")),
      el("div", {}, el("b", {}, fmtHours(d.allMin)), el("span", {}, "Gesamtzeit"))),
    el("p", { class: "muted small", style: "margin:6px 0" }, "Gesamtzeit = abgehakte Fahrstunden, Fehlstunden, Theorie und Prüfungen."),
    el("div", { class: "cl-totals", style: "margin-top:8px" },
      el("div", {}, el("b", {}, String(d.vacMonth)), el("span", {}, "Urlaubstage im Monat")),
      d.sickMonth ? el("div", {}, el("b", {}, String(d.sickMonth)), el("span", {}, "Krankheitstage im Monat")) : null,
      el("div", {}, el("b", {}, String(takenYear)), el("span", {}, `Urlaubstage ${d.year} genommen` + (manualTaken ? ` (davon ${manualTaken} selbst eingetragen)` : ""))),
      +pay.vacation_days > 0 ? el("div", { class: +pay.vacation_days - takenYear < 0 ? "warn" : "" }, el("b", {}, String(+pay.vacation_days - takenYear)), el("span", {}, `noch übrig von ${+pay.vacation_days}`)) : null),
    +pay.vacation_days > 0 ? null : el("p", { class: "muted small", style: "margin:6px 0" }, "Trag unten deine Urlaubstage pro Jahr ein, dann siehst du, wie viele noch übrig sind."),
    el("div", { class: "actions", style: "margin:0" }, addTheory),
    theoryList,
    el("hr"),
    feat("pay_estimate") ? [el("h3", { class: "sec-title", style: "margin-top:0" }, "💶 Einnahmen brutto (unverbindlich)"),
    est.parts.length ? [
      est.parts.map(([label, value]) => el("div", { class: "cl-row", style: "cursor:default" }, el("span", { class: "cl-name" }, label), el("b", { class: "cl-min" }, euro(value)))),
      el("div", { class: "cl-sum" }, el("span", {}, "Ungefähr brutto"), el("b", {}, euro(est.total))),
      el("p", { class: "muted small", style: "margin:6px 0 0" }, "Nur eine Schätzung, keine Lohnabrechnung. Fehlstunden zählen mit ihrer geplanten Dauer, eigene Krankheitstage wie Urlaubstage (480 Min.)."),
    ] : el("p", { class: "muted small" }, "Trag unten deinen Lohn ein, dann rechnet die App die Einnahmen aus."),
    el("details", { class: "fold", open: !est.parts.length },
      el("summary", {}, "Lohn und Zuschläge eintragen"),
      el("p", { class: "muted small" }, "Nur du siehst diese Angaben. Schüler und andere Fahrlehrer sehen sie nicht."),
      fields.map((f) => f.node),
      el("div", { class: "actions" }, save))] : null);
}
function openTheoryForm() {
  const now = new Date();
  const date = el("input", { type: "date", value: dateInput(now) });
  const time = el("input", { type: "time", value: "18:00", step: 300 });
  const dur = durationControl(90);
  const note = el("input", { maxlength: 200, placeholder: "z. B. Thema 5 (optional)" });
  const btn = el("button", { class: "btn ok" }, "✓ Theorie speichern");
  btn.onclick = () => busy(btn, async () => {
    const start = fromInputs(date.value, time.value);
    if (isNaN(start)) throw new Error("Bitte Datum und Uhrzeit angeben");
    const { error } = await sb.from("theory_lessons").insert({ teacher_id: state.profile.id, held_at: start.toISOString(), duration_min: dur.value, note: note.value.trim() || null });
    if (error) throw error;
    closeModal(); toast("Theoriestunde eingetragen."); render();
  });
  openModal("📚 Theorie eintragen",
    el("div", { class: "row" }, el("div", {}, el("label", {}, "Datum"), date), el("div", {}, el("label", {}, "Beginn"), time)),
    el("label", {}, "Dauer"), dur.node,
    el("label", {}, "Notiz"), note,
    el("div", { class: "actions" }, btn, el("button", { class: "btn ghost", onclick: closeModal }, "Abbrechen")));
}

// Im Fahrschulsystem an einem anderen Tag eingetragen? effDay = Tag, unter dem sie zählt; drivenOnText = Hinweis auf den echten Fahrtag
const effDay = (b) => b.booked_on || dateInput(b.slots.starts_at);
const isMoved = (b) => !!b.booked_on && b.booked_on !== dateInput(b.slots.starts_at);
const drivenOnText = (b) => `gefahren am ${fmtDayStr(dateInput(b.slots.starts_at))}, ${fmtTime(b.slots.starts_at)} Uhr`;
const controlTable = (rows) => rows.map((b) => {
  const d = new Date(effDay(b) + "T12:00:00");
  return [`KW ${isoWeek(d)}`, d.toLocaleDateString("de-DE", { weekday: "short", day: "2-digit", month: "2-digit", year: "numeric" }),
    fmtRange(b.slots.starts_at, b.slots.duration_min), fullName(b.profiles), (b.profiles && b.profiles.license_class) || "",
    b.status === "confirmed" ? b.actual_minutes : isSickPaid(b) ? b.slots.duration_min : "", controlKind(b) + (isMoved(b) ? ` (${drivenOnText(b)})` : ""), b.transferred_at ? "ja" : ""];
});
const CONTROL_HEAD = ["KW", "Datum", "Uhrzeit", "Name", "Klasse", "Minuten", "Art", "Übertragen"];
function exportControlCsv(m, rows) {
  const esc = (v) => `"${String(v).replace(/"/g, '""')}"`;
  const lines = [CONTROL_HEAD.map(esc).join(";")].concat(controlTable(rows).map((r) => r.map(esc).join(";")));
  downloadFile(csvBlob(lines), `Kontrolle_${m.getFullYear()}-${pad(m.getMonth() + 1)}.csv`);
}
function exportControlPrint(m, rows) {
  const w = window.open("", "_blank");
  if (!w) { toast("Bitte Pop-ups für diese Seite erlauben.", true); return; }
  const d = w.document;
  d.title = "Kontrolle " + monthName(m);
  const st = d.createElement("style");
  st.textContent = "body{font:13px system-ui,sans-serif;margin:24px;color:#111}h1{font-size:20px;margin:0 0 4px}table{border-collapse:collapse;width:100%;margin-top:12px}th,td{border:1px solid #bbb;padding:5px 7px;text-align:left}th{background:#eee}tr.kw td{background:#e6f2f8;font-weight:600}";
  d.head.append(st);
  const tag = (t, txt, cls) => { const e = d.createElement(t); if (txt !== undefined) e.textContent = txt; if (cls) e.className = cls; return e; };
  const table = tag("table");
  const hr = tag("tr"); CONTROL_HEAD.slice(1, 7).concat("✓").forEach((h) => hr.append(tag("th", h))); table.append(hr);
  let lastKw = null;
  controlTable(rows).forEach((r) => {
    if (r[0] !== lastKw) { lastKw = r[0]; const tr = tag("tr", undefined, "kw"); const td = tag("td", r[0]); td.colSpan = 7; tr.append(td); table.append(tr); }
    const tr = tag("tr"); r.slice(1).concat(r[7] ? "☑" : "☐").forEach((v, i) => { if (i !== 6) tr.append(tag("td", v)); }); table.append(tr);
  });
  d.body.append(tag("h1", `Kontrolle – ${monthName(m)}`), tag("div", `${state.settings.display_name || ""} · Stand: ${new Date().toLocaleDateString("de-DE")}`), tag("p", sumLine(rows)), table);
  setTimeout(() => w.print(), 300);
}

/* ---------------- Prüfungen (Theorie/Praxis): Termin, bestanden ja/nein, ggf. neuer Termin ---------------- */

// Geplant werden die praktische Prüfung und (B197) der Schaltkompetenz-Test; „theorie“ nur für ältere Einträge
const EXAM_KIND = { praxis: "Praktische Prüfung", schalt: "Schaltkompetenz-Test", theorie: "Theorieprüfung" };
const EXAM_ICON = { praxis: "🎓", schalt: "🏁", theorie: "📘" };
const EXAM_DUR = { praxis: 55, schalt: 15 };
const examIn = (k) => (k === "praxis" ? "praktische Prüfung" : EXAM_KIND[k] || "Prüfung"); // mitten im Satz
// Standard-Treffpunkt für Prüfungen (wird im Feld „Treffpunkt“ der Prüfung gespeichert, änderbar)
const EXAM_MEETING = "TÜV-Station Siegen, Leimbachstraße 227, 57074 Siegen";
function examMeetingField(value) {
  const input = el("input", { maxlength: 300, value: value || "", placeholder: EXAM_MEETING });
  return {
    node: el("div", {}, el("label", {}, "📍 Treffpunkt (sieht auch der/die Schüler/in)"), input,
      el("div", { class: "chips" }, el("button", { type: "button", class: "btn small ghost", onclick: () => (input.value = EXAM_MEETING) }, "TÜV-Station Siegen"))),
    value: () => input.value.trim(),
    set: (v) => (input.value = v || ""),
  };
}
async function examCard(student, editable) {
  const box = el("div", { class: "card exam-card" });
  async function draw() {
    const { data, error } = await sb.from("exams").select("id,kind,exam_at,duration_min,result,note,meeting_point").eq("student_id", student.id).order("exam_at");
    if (error) return box.replaceChildren(el("p", { class: "muted small" }, "Prüfungen konnten nicht geladen werden."));
    const exams = data || [];
    if (!editable && !exams.length) { box.hidden = true; return; }
    const passed = (k) => exams.some((e) => e.kind === k && e.result === "passed");
    // Nach „nicht bestanden“ (und noch kein offener neuer Termin) gleich das Formular für den nächsten Termin zeigen
    const needsNext = ["praxis", "schalt"].find((k) => {
      const ofKind = exams.filter((e) => e.kind === k);
      return ofKind.length && ofKind[ofKind.length - 1].result === "failed" && !passed(k);
    });
    const setResult = (e, result) => async () => {
      const { error } = await sb.from("exams").update({ result }).eq("id", e.id);
      if (error) return fail(error);
      if (result === "passed" && e.kind === "praxis") state.renderOnClose = true;
      if (result === "passed") pushNotify("exam", [e.id], "passed");
      toast(result === "passed" ? (e.kind === "praxis" ? "🎉 Bestanden! Der Zugang läuft jetzt noch 6 Wochen, danach wird er gesperrt." : "🎉 Bestanden eingetragen!") : result === "failed" ? "Nicht bestanden – trag gleich den nächsten Termin ein." : "Ergebnis zurückgesetzt.");
      draw();
    };
    const row = (e) => {
      const nr = examTry(exams, e);
      const future = new Date(e.exam_at).getTime() > Date.now();
      const del = el("button", { type: "button", class: "btn small ghost", onclick: async () => {
        if (!confirm("Diesen Prüfungstermin löschen?")) return;
        const { error } = await sb.from("exams").delete().eq("id", e.id);
        if (error) return fail(error);
        draw();
      } }, "Löschen");
      return el("div", { class: "list-item" + (e.result === "passed" ? " exam-passed" : "") },
        el("div", { class: "head" },
          el("div", {}, el("b", {}, `${EXAM_ICON[e.kind] || "🎓"} ${EXAM_KIND[e.kind]}${tryText(nr)}`),
            el("div", {}, `${fmtDate(e.exam_at)} · ${fmtRange(e.exam_at, e.duration_min || 55)} Uhr (${e.duration_min || 55} Min.)`)),
          e.result === "passed" ? el("span", { class: "badge confirmed" }, "🎉 Bestanden")
            : e.result === "failed" ? el("span", { class: "badge rejected" }, "Nicht bestanden")
            : el("span", { class: "badge requested" }, future ? countdownText(e.exam_at, e.duration_min || 55) || "Anstehend" : "Ergebnis offen")),
        meetingBox(e.meeting_point),
        e.note ? el("div", { class: "note" }, "📝 ", e.note) : null,
        editable && !e.result ? editExam(e) : null,
        editable ? el("div", { class: "actions" },
          e.result ? el("button", { type: "button", class: "btn small ghost", onclick: setResult(e, null) }, "Ergebnis ändern")
            : [el("button", { type: "button", class: "btn small ok", onclick: setResult(e, "passed") }, "✓ Bestanden"),
               el("button", { type: "button", class: "btn small danger", onclick: setResult(e, "failed") }, "✗ Nicht bestanden")],
          del) : null);
    };
    // Zeit/Dauer/Ort einer Prüfung ändern
    const editExam = (e) => {
      const d = el("input", { type: "date", value: dateInput(e.exam_at) });
      const t = el("input", { type: "time", value: timeInput(e.exam_at), step: 300 });
      const du = durationControl(e.duration_min || 55);
      const n = examMeetingField(e.meeting_point);
      const h = el("input", { maxlength: 300, value: e.note || "", placeholder: "Hinweis (optional)" });
      const save = el("button", { class: "btn small" }, "Speichern");
      save.onclick = () => busy(save, async () => {
        const at = fromInputs(d.value, t.value);
        if (isNaN(at)) throw new Error("Bitte Datum und Beginn angeben");
        const { error } = await sb.from("exams").update({ exam_at: at.toISOString(), duration_min: du.value, meeting_point: n.value() || null, note: h.value.trim() || null }).eq("id", e.id);
        if (error) throw error;
        const changed = at.getTime() !== new Date(e.exam_at).getTime() || (n.value() || null) !== (e.meeting_point || null);
        if (changed && at.getTime() > Date.now()) { pushNotify("exam", [e.id], "exam_changed"); toast("Prüfung geändert – Schüler/in bekommt eine Mitteilung."); }
        else toast("Prüfung geändert.");
        state.renderOnClose = true;
        draw();
      });
      return el("details", { class: "fold" }, el("summary", {}, "✏️ Zeit, Dauer oder Treffpunkt ändern"),
        el("div", { class: "row" }, el("div", {}, el("label", {}, "Datum"), d), el("div", {}, el("label", {}, "Beginn"), t)),
        el("label", {}, "Dauer"), du.node, n.node, el("label", {}, "Hinweis"), h, el("div", { class: "actions" }, save));
    };
    // Neuer Prüfungstermin: im selben Fenster wie Fahrstunden („🎓 Prüfung“) – hier nur der Knopf dorthin
    let form = null;
    if (editable) {
      const add = (kind) => el("button", { type: "button", class: "btn " + (kind === "schalt" ? "ghost" : "exam-btn"), onclick: () => openSlotForm(null, { student, kind }) },
        `${EXAM_ICON[kind]} ${needsNext === kind ? "Wiederholung: " : ""}${EXAM_KIND[kind]} eintragen`);
      // Schaltkompetenz-Test nur bei B197 (oder wenn schon einer eingetragen ist) und solange nicht bestanden
      const withSchalt = (isB197(student) || exams.some((e) => e.kind === "schalt")) && !passed("schalt");
      const btns = el("div", { class: "actions" }, passed("praxis") ? null : add("praxis"), withSchalt ? add("schalt") : null);
      form = needsNext
        ? el("div", { class: "notice", style: "margin-top:12px" }, el("b", {}, `Nicht bestanden – nächster Termin für den ${EXAM_KIND[needsNext]}:`), btns)
        : btns;
    }
    box.hidden = false;
    box.replaceChildren(el("div", {},
      el("h3", {}, editable ? "🎓 Prüfungen" : "🎓 Meine Prüfungen"),
      exams.length ? exams.map((e) => row(e)) : el("p", { class: "muted small" }, "Noch kein Prüfungstermin eingetragen."),
      passed("schalt") ? el("p", { class: "small" }, "🏁 Schaltkompetenz-Test bestanden.") : null,
      passed("praxis") ? el("p", { class: "small" }, "🎉 Führerscheinprüfung bestanden – herzlichen Glückwunsch!") : null,
      form));
  }
  await draw();
  return box;
}

// Prüfungen eines Schülers als Fenster (aus dem Kalender)
async function openExamModal(student) {
  state.renderOnClose = true;
  openModal("🎓 Prüfungen – " + fullName(student), await examCard(student, true));
}

/* ---------------- Fahrlehrer: Ausbildungsstand (Schüler wählen → abhaken) ---------------- */

async function adminTraining() {
  const { data: all, error } = await myProfiles()
    .select("id,first_name,last_name,license_class,needs_glasses,is_conversion,status,valid_until")
    .eq("role", "student").eq("status", "active").order("last_name");
  if (error) throw error;
  const students = await onlyActive(all);
  if (!students.length) return el("div", { class: "card" }, el("h2", {}, "📈 Ausbildungsstand"), el("p", { class: "muted" }, "Noch keine freigeschalteten Schüler/innen."));
  const chosen = students.find((x) => x.id === state.trainingStudent) || students[0];
  state.trainingStudent = chosen.id;
  const sel = el("select", { "aria-label": "Schüler wählen" },
    students.map((st) => el("option", { value: st.id }, fullName(st) + (st.license_class ? ` (${st.license_class})` : ""))));
  sel.value = chosen.id;
  sel.addEventListener("change", () => { state.trainingStudent = sel.value; render(); });
  const { data: lessons } = await sb.from("bookings").select("status,actual_minutes,lesson_type").eq("student_id", chosen.id);
  return el("div", { class: "card" },
    el("h2", {}, "📈 Ausbildungsstand"),
    el("label", {}, "Schüler wählen"), sel,
    el("div", { class: "done-row", style: "margin:8px 0 4px" }, studentTags(chosen)),
    await examCard(chosen, true),
    await trainingView(chosen, true, lessons || []));
}

/* ---------------- Schüler: Ausbildungsstand (nur ansehen) ---------------- */

async function studentTraining() {
  const [{ data, error }, { data: myExams }] = await Promise.all([
    sb.from("bookings").select("status,actual_minutes,lesson_type,late_cancel,slots(starts_at)").eq("student_id", state.profile.id).eq("sick_hidden", false),
    sb.from("exams").select("id,kind,exam_at,result").eq("student_id", state.profile.id).order("exam_at"),
  ]);
  if (error) throw error;
  return el("div", { class: "card" },
    el("h2", {}, "📈 Mein Ausbildungsstand"),
    el("h3", { class: "sec-title" }, "🚗 Mein Stand"),
    lessonOverview(state.profile, data, myExams || []),
    el("p", { class: "muted small" }, "1 FS = 1 Fahrstunde à 45 Minuten. Dein Fahrlehrer trägt nach jeder Fahrt ein, was du schon kannst."),
    await examCard(state.profile, false),
    await trainingView(state.profile, false, data));
}

/* ---------------- Schüler: Mein Profil ---------------- */

function studentProfile() {
  const f = profileFields(state.profile);
  const save = el("button", { class: "btn" }, "Speichern");
  save.onclick = () => busy(save, async () => {
    const v = f.values();
    if (!waNumber(v.phone)) throw new Error("Bitte eine gültige WhatsApp-Nummer angeben, z. B. 0151 23456789");
    if (v.needs_glasses && !state.profile.needs_glasses &&
        !confirm("Einwilligung: Die Angabe „Sehhilfe“ ist ein Gesundheitsdatum. Ich willige ein, dass sie gespeichert und meinem Fahrlehrer angezeigt wird. Widerruf jederzeit durch Entfernen des Hakens.")) return;
    const { error } = await sb.rpc("update_my_profile", {
      p_first: v.first_name, p_last: v.last_name, p_class: v.license_class,
      p_glasses: v.needs_glasses, p_conversion: v.is_conversion, p_phone: v.phone,
    });
    if (error) throw error;
    Object.assign(state.profile, v);
    renderUserbox();
    toast("Profil gespeichert.");
  });
  return el("div", { class: "card narrow", style: "margin:0 auto" },
    el("h2", {}, "Mein Profil"),
    el("p", { class: "muted small" }, state.profile.email || ""),
    f.node, el("div", { class: "actions" }, save),
    el("hr"), genderCard(), passwordCard(), pushCard(), backgroundCard(), installHint());
}

/* ---------------- Schüler: Meine Fahrstunden ---------------- */

// Übersicht aller abgehakten Fahrstunden – nummeriert, mit Datum, Uhrzeit und Minuten
function doneList(rows, total) {
  const late = rows.filter((b) => b.late_cancel).length;
  const done = rows.filter((b) => b.status === "confirmed" && b.actual_minutes !== null)
    .sort((a, b) => a.slots.starts_at.localeCompare(b.slots.starts_at));
  if (!done.length) return null;
  return el("div", { class: "card" },
    el("h3", {}, "Gefahrene Fahrstunden"),
    el("div", { style: "overflow-x:auto" }, el("table", {},
      el("thead", {}, el("tr", {}, el("th", {}, "Nr."), el("th", {}, "Datum"), el("th", {}, "Uhrzeit"), el("th", {}, "Art"), el("th", { class: "num" }, "Minuten"))),
      el("tbody", {}, done.map((b, i) => el("tr", {},
        el("td", {}, i + 1),
        el("td", {}, new Date(b.slots.starts_at).toLocaleDateString("de-DE", { weekday: "short", day: "2-digit", month: "2-digit", year: "numeric" })),
        el("td", {}, fmtTime(b.slots.starts_at)),
        el("td", {}, typeLabel(b.lesson_type)),
        el("td", { class: "num" }, b.actual_minutes)))),
      el("tfoot", {}, el("tr", {},
        el("th", { colspan: 4 }, `Gesamt: ${fmtLessons(total)} (à 45 Min.) · ${done.length} Termin${done.length === 1 ? "" : "e"} · ${late} Fehlstunde${late === 1 ? "" : "n"}`),
        el("th", { class: "num" }, `${total} Min.`))))));
}

// Angebot zusagen oder absagen – danach Fahrlehrer per WhatsApp informieren
function answerOffer(b, accept) {
  const note = el("input", { maxlength: 300, placeholder: accept ? "Nachricht (optional)" : "Kurzer Grund (optional), z. B. „Da habe ich Schule.“" });
  const btn = el("button", { class: "btn " + (accept ? "ok" : "danger") }, accept ? "✓ Verbindlich zusagen" : "✗ Absagen");
  btn.onclick = () => busy(btn, async () => {
    const { error } = await sb.rpc("respond_offer", { p_booking: b.id, p_accept: accept, p_note: note.value.trim() });
    if (error) throw error;
    pushNotify("booking", b.id, accept ? "accept" : "decline");
    const when = `${fmtDate(b.slots.starts_at)} um ${fmtTime(b.slots.starts_at)} Uhr`;
    const text = `Hallo, hier ist ${fullName(state.profile)}. ` + (accept ? `Ich sage die Fahrstunde am ${when} zu. 👍` : `Ich kann die Fahrstunde am ${when} leider nicht.`) +
      (note.value.trim() ? `\n${note.value.trim()}` : "");
    notifyStep(accept ? "Zugesagt – die Fahrstunde ist jetzt verbindlich" : "Abgesagt – der Termin ist wieder frei",
      state.settings.admin_phone, text, "deinen Fahrlehrer");
  });
  openModal(accept ? "Fahrstunde zusagen" : "Angebot absagen",
    el("p", {}, el("b", {}, fmtDate(b.slots.starts_at)), el("br"), fmtRange(b.slots.starts_at, b.slots.duration_min)),
    accept ? el("div", { class: "notice" }, isLate(b.slots.starts_at)
      ? "Mit der Zusage ist die Fahrstunde verbindlich. Eine spätere Absage ist kostenpflichtig (Frist schon abgelaufen)."
      : `Mit der Zusage ist die Fahrstunde verbindlich. Kostenlos absagen bis ${fmtDeadline(b.slots.starts_at)}, danach kostenpflichtig.`) : null,
    note, el("div", { class: "actions" }, btn, el("button", { class: "btn ghost", onclick: closeModal }, "Zurück")));
}

function answerChange(b, accept) {
  const note = el("input", { maxlength: 300, placeholder: accept ? "Nachricht (optional)" : "Kurzer Grund (optional), z. B. „Da habe ich Schule.“" });
  const btn = el("button", { class: "btn " + (accept ? "ok" : "danger") }, accept ? "✓ Änderung bestätigen" : "✗ Bisherige Zeit behalten");
  btn.onclick = () => busy(btn, async () => {
    const { error } = await sb.rpc("respond_change_v2", { p_booking: b.id, p_accept: accept, p_note: note.value.trim() });
    if (error) throw error;
    pushNotify("booking", b.id, accept ? "change_ok" : "change_no");
    const f = (iso) => `${fmtDate(iso)} um ${fmtTime(iso)} Uhr`;
    const text = `Hallo, hier ist ${fullName(state.profile)}. ` + (accept ? `Die neue Zeit für die Fahrstunde passt mir: ${f(b.change_start)}. 👍` : `Die neue Zeit passt mir leider nicht. Ich bleibe bei ${f(b.slots.starts_at)}.`) +
      (note.value.trim() ? `\n${note.value.trim()}` : "");
    notifyStep(accept ? "Zugesagt – die Fahrstunde ist verschoben" : "Abgesagt – die Fahrstunde bleibt zur bisherigen Zeit", state.settings.admin_phone, text, "deinen Fahrlehrer");
  });
  openModal(accept ? "Änderung bestätigen" : "Änderung ablehnen",
    el("p", {}, "Bisher: ", el("b", {}, `${fmtDate(b.slots.starts_at)}, ${fmtRange(b.slots.starts_at, b.slots.duration_min)} Uhr`), el("br"),
      "Neu: ", el("b", {}, `${fmtDate(b.change_start)}, ${fmtRange(b.change_start, b.change_dur || b.slots.duration_min)} Uhr`),
      b.change_meeting ? [el("br"), "📍 Neuer Treffpunkt: ", el("b", {}, b.change_meeting)] : null),
    accept ? null : el("div", { class: "notice" }, "Wenn du ablehnst, bleibt deine Fahrstunde zur bisherigen Zeit bestehen. Bitte sprich ggf. kurz mit deinem Fahrlehrer."),
    note, el("div", { class: "actions" }, btn, el("button", { class: "btn ghost", onclick: closeModal }, "Zurück")));
}

function openStudentCancel(b) {
  const late = isLate(b.slots.starts_at);
  let why = null;   // "sick" oder "other"
  const reason = el("textarea", { maxlength: 150, placeholder: "z. B. „Ich habe eine Klausur. Kann ich die Fahrstunde absagen?“", style: "min-height:56px" });
  // Anderer Grund: freier Text – der Schüler kann auch erst fragen, ob er absagen darf
  const teacherWa = waNumber(state.settings.admin_phone);
  const askBtn = teacherWa ? el("button", { type: "button", class: "btn", disabled: true, onclick: () => window.open(
    `https://wa.me/${teacherWa}?text=${encodeURIComponent(`Hallo, hier ist ${fullName(state.profile)}. Es geht um meine Fahrstunde am ${fmtDate(b.slots.starts_at)} um ${fmtTime(b.slots.starts_at)} Uhr:\n${reason.value.trim()}`)}`, "_blank", "noopener") }, "💬 Erst den Fahrlehrer fragen") : null;
  const reasonWrap = el("div", { hidden: true }, el("label", {}, "Dein Grund oder deine Frage"), reason,
    askBtn ? el("p", { class: "muted small", style: "margin:4px 0 0" }, "Du möchtest erst fragen, ob du absagen darfst? Die Fahrstunde bleibt dann bestehen, bis du sie absagst.") : null,
    askBtn ? el("div", { class: "actions", style: "margin:6px 0 0" }, askBtn) : null);
  const agree = el("input", { type: "checkbox" });
  const agreeText = el("span", {});
  const agreeWrap = el("label", { class: "check", hidden: true }, agree, agreeText);
  const btn = el("button", { class: "btn danger", disabled: true }, "Fahrstunde verbindlich absagen");
  const update = () => {
    btn.disabled = !(why && agree.checked && (why === "sick" || reason.value.trim()));
    if (askBtn) askBtn.disabled = !reason.value.trim();
  };
  reason.addEventListener("input", update);
  agree.addEventListener("change", update);
  // Kurzfristig krank: Ohne ärztliches Attest bleibt es eine Fehlstunde
  const lateNotice = el("div", { class: "notice danger" }, `Die Absagefrist (${fmtDeadline(b.slots.starts_at)}) ist abgelaufen. Diese Fahrstunde wird als Fehlstunde berechnet und ist kostenpflichtig.`);
  const attestNotice = el("div", { class: "notice danger", hidden: true },
    el("b", {}, "📄 Ärztliches Attest erforderlich"), el("br"),
    `Die Absagefrist (${fmtDeadline(b.slots.starts_at)}) ist abgelaufen. Du musst deinem Fahrlehrer ein ärztliches Attest vorlegen. Eine AU (Krankschreibung) reicht nicht. Ohne ärztliches Attest gilt die Absage als Fehlstunde und ist kostenpflichtig.`);
  const choose = (v, e) => {
    why = v;
    whyBtns.forEach((x) => x.classList.toggle("active", x === e.currentTarget));
    reasonWrap.hidden = v === "sick";
    attestNotice.hidden = !(late && v === "sick");
    lateNotice.hidden = !late || v === "sick";
    agreeWrap.hidden = false;
    agree.checked = false;
    agreeText.textContent = late && v === "sick"
      ? "Ich sage wegen Krankheit ab und lege ein ärztliches Attest vor. Ohne Attest ist es eine kostenpflichtige Fehlstunde."
      : late ? "Ich sage diese Fahrstunde ab und weiß, dass sie als Fehlstunde kostenpflichtig ist."
      : "Ich möchte diese Fahrstunde absagen.";
    update();
  };
  const whyBtns = [["sick", "🤒 Ich bin krank"], ["other", "📝 Anderer Grund"]].map(([v, t]) =>
    el("button", { type: "button", class: "tab", onclick: (e) => choose(v, e) }, t));
  btn.onclick = () => busy(btn, async () => {
    const text0 = why === "sick" ? "Krank" : reason.value.trim();
    const { data: wasLate, error } = await sb.rpc("cancel_booking", { p_booking: b.id, p_reason: text0 });
    if (error) throw error;
    pushNotify("booking", b.id, "cancel");
    const needAttest = wasLate && why === "sick";
    const text = `Hallo, hier ist ${fullName(state.profile)}. Ich habe meine Fahrstunde am ${fmtDate(b.slots.starts_at)} um ${fmtTime(b.slots.starts_at)} Uhr abgesagt.\nGrund: ${text0}` + (needAttest ? "\nIch reiche ein ärztliches Attest nach." : "");
    notifyStep(needAttest ? "Abgesagt – bitte ärztliches Attest vorlegen, sonst Fehlstunde" : wasLate ? "Abgesagt – als Fehlstunde vermerkt (kostenpflichtig)" : "Fahrstunde abgesagt",
      state.settings.admin_phone, text, "deinen Fahrlehrer");
  });
  openModal("Fahrstunde absagen",
    el("p", {}, el("b", {}, fmtDate(b.slots.starts_at)), el("br"), fmtRange(b.slots.starts_at, b.slots.duration_min)),
    late ? lateNotice : el("div", { class: "notice" }, `Du sagst rechtzeitig ab (Frist: ${fmtDeadline(b.slots.starts_at)}) – die Absage ist kostenlos.`),
    el("label", {}, "Warum sagst du ab?"), el("div", { class: "tabs type-tabs" }, whyBtns),
    attestNotice, reasonWrap, agreeWrap,
    el("div", { class: "actions" }, btn, el("button", { class: "btn ghost", onclick: closeModal }, "Doch nicht")));
}

// Kurzfristig krank abgesagt, Attest noch nicht bestätigt → deutlicher Vermerk (verschwindet, sobald der Fahrlehrer bestätigt)
const sickPending = (b) => b.late_cancel && /^krank/i.test(b.cancel_reason || "")
  ? el("div", { class: "notice danger", style: "margin:6px 0 0;padding:8px 10px" }, el("b", {}, "⚠️ Attest noch nicht bestätigt: "), "Zählt als Fehlstunde und ist kostenpflichtig.") : null;

// ===== Selbsteinschätzung der Schüler/innen =====
const FEELINGS = [[1, "😊", "sicher"], [0, "😐", "geht so"], [-1, "😟", "unsicher"]];
const FEEL_ICON = { 1: "😊", 0: "😐", "-1": "😟" };
const FEEL_CHIPS = ["hat Spaß gemacht", "stolz", "entspannt", "konzentriert", "motiviert", "aufgeregt", "nervös", "gestresst", "überfordert", "müde", "verunsichert"];
const HARD_CHIPS = ["Anfahren / Schalten", "Lenken", "Bremsen", "Spiegel & Schulterblick", "Vorfahrt", "Abbiegen", "Links abbiegen an großen Kreuzungen",
  "Abknickende Vorfahrtstraße", "Kreisverkehr", "Fahrstreifenwechsel", "Einparken", "Autobahn", "Geschwindigkeit", "Viel Verkehr"];
async function openReflection(b) {
  const { data: cur } = await sb.from("student_reflections").select("*").eq("booking_id", b.id).maybeSingle();
  let feeling = cur ? cur.feeling : null;
  const sets = { feelings: new Set((cur && cur.feelings) || []), hard: new Set((cur && cur.hard) || []), wish: new Set((cur && cur.wish) || []) };
  const chips = (list, set) => el("div", { class: "reply-chips" }, list.map((t) => { const x = el("button", { type: "button", class: "chip" + (set.has(t) ? " on" : "") }, t);
    x.onclick = () => { set.has(t) ? set.delete(t) : set.add(t); x.classList.toggle("on", set.has(t)); }; return x; }));
  const feelRow = el("div", { class: "reply-chips" });
  const paint = () => feelRow.replaceChildren(...FEELINGS.map(([v, ic, t]) => { const x = el("button", { type: "button", class: "chip rate big" + (feeling === v ? " on" : "") }, `${ic} ${t}`);
    x.onclick = () => { feeling = feeling === v ? null : v; paint(); }; return x; }));
  paint();
  const note = el("textarea", { maxlength: 500, rows: 2, placeholder: "Möchtest du noch etwas sagen? (freiwillig)" }, (cur && cur.note) || "");
  const save = el("button", { class: "btn ok" }, "💾 Speichern");
  save.onclick = () => busy(save, async () => {
    const arr = (x) => (x.size ? [...x] : null);
    const { error } = await sb.rpc("set_reflection", { p_booking: b.id, p_feeling: feeling, p_feelings: arr(sets.feelings), p_hard: arr(sets.hard), p_wish: arr(sets.wish), p_note: note.value });
    if (error) throw error;
    closeModal(); toast("Danke! Dein Fahrlehrer sieht deine Einschätzung."); render();
  });
  openModal(`📝 Selbsteinschätzung · ${fmtDay(b.slots.starts_at)}`,
    el("p", { class: "small muted" }, "Alles freiwillig – tipp an, was passt. Nur dein Fahrlehrer sieht es."),
    el("div", { class: "refl-h" }, "Wie hast du dich gefühlt?"), feelRow,
    el("div", { class: "refl-h" }, "Was trifft auf dich zu?"), chips(FEEL_CHIPS, sets.feelings),
    el("div", { class: "refl-h" }, "Was war schwierig?"), chips(HARD_CHIPS, sets.hard),
    el("div", { class: "refl-h" }, "Was möchtest du nächstes Mal üben?"), chips(HARD_CHIPS, sets.wish),
    note, el("div", { class: "actions" }, save, el("button", { class: "btn ghost", onclick: closeModal }, "Abbrechen")));
}

async function studentMine() {
  const { data, error } = await sb.from("bookings")
    .select("id,slot_id,status,student_note,admin_reply,meeting_point,actual_minutes,cancel_reason,late_cancel,lesson_type,wish_start,change_start,change_dur,change_meeting,change_note,created_at,decided_at,late_student,late_teacher,late_student_seen,late_teacher_seen,student_feedback,queue_lost,slots(starts_at,duration_min,meeting_point,note)")
    .eq("student_id", state.profile.id).eq("sick_hidden", false);
  if (error) throw error;
  const rows = data.filter((b) => b.slots).sort((a, b) => b.slots.starts_at.localeCompare(a.slots.starts_at));
  const now = Date.now();
  const upcoming = rows.filter((b) => (b.status === "requested" || b.status === "queued" || b.status === "offered" || (b.status === "confirmed" && b.actual_minutes === null)) && new Date(b.slots.starts_at).getTime() >= now - 3600000).reverse();
  // Anfragen auf Platz 2, 3 …: aktuellen Platz aus dem Kalender holen
  const queuePos = new Map();
  const qRows = upcoming.filter((b) => b.status === "queued");
  if (qRows.length) {
    const t = qRows.map((b) => new Date(b.slots.starts_at).getTime());
    const { data: qc } = await sb.rpc("get_calendar", { p_from: new Date(Math.min(...t) - 60000).toISOString(), p_to: new Date(Math.max(...t) + 60000).toISOString() });
    (qc || []).forEach((x) => { if (x.my_queue) queuePos.set(x.my_queue, x.queue_pos); });
  }
  // Abgelehnte Anfragen (letzte 14 Tage) – mit dem Grund des Fahrlehrers
  const rejectedRows = rows.filter((b) => b.status === "rejected" && b.decided_at && new Date(b.decided_at).getTime() >= now - 14 * 86400000);
  const offers = upcoming.filter((b) => b.status === "offered" && new Date(b.slots.starts_at).getTime() > now);
  const planned = upcoming.filter((b) => !offers.includes(b));
  const total = rows.reduce((sum, b) => sum + (b.status === "confirmed" && b.actual_minutes ? b.actual_minutes : 0), 0);
  const doneCount = rows.filter((b) => b.status === "confirmed" && b.actual_minutes !== null).length;
  const lateRows = rows.filter((b) => b.late_cancel);
  // Abgesagt: kommende und die der letzten 14 Tage, mit Begründung
  const cancelledRows = rows.filter((b) => NOT_HELD_ICON[b.status] && new Date(b.slots.starts_at).getTime() >= now - 14 * 86400000);
  const seen = getSeen("mine");
  markSeen("mine");

  // Eine Fahrstunde als kompakte Karte: Datum-Block links, rechts Uhrzeit, Status, Treffpunkt, Knöpfe
  const card = (b) => {
    const start = new Date(b.slots.starts_at);
    const future = start.getTime() > now;
    const isOffer = b.status === "offered" && future;
    const hasChange = b.status === "confirmed" && !!b.change_start && future && b.actual_minutes === null;
    const canCancel = b.status === "confirmed" && b.actual_minutes === null && future;
    const withdraw = b.status === "requested" || b.status === "queued" ? el("button", { class: "btn small ghost" }, "Anfrage zurückziehen") : null;
    if (withdraw) withdraw.onclick = () => busy(withdraw, async () => {
      if (!confirm("Anfrage wirklich zurückziehen?")) return;
      const { error } = await sb.rpc("cancel_request", { p_booking: b.id });
      if (error) throw error;
      pushNotify("booking", b.id, "withdraw");
      toast("Anfrage zurückgezogen.");
      render();
    });
    const badge = hasChange ? ["offered", "Änderung – bitte antworten"]
      : isOffer ? ["offered", "Angebot – bitte antworten"]
      : b.status === "requested" ? ["requested", "Angefragt – wartet"]
      : b.status === "queued" ? ["requested", `⏳ Angefragt – Platz ${queuePos.get(b.id) || "2+"}`]
      : ["confirmed", "✓ Bestätigt"];
    const meet = b.status === "confirmed" || isOffer ? meetingOf(b) : "";
    return el("div", { class: "lesson-card" + (isOffer || hasChange ? " offer" : "") },
      el("div", { class: "date-chip" },
        el("span", { class: "w" }, start.toLocaleDateString("de-DE", { weekday: "short" })),
        el("span", { class: "d" }, start.getDate()),
        el("span", { class: "m" }, start.toLocaleDateString("de-DE", { month: "short" }))),
      el("div", { class: "lesson-body" },
        el("div", { class: "lesson-top" },
          el("b", {}, fmtRange(b.slots.starts_at, b.slots.duration_min) + " Uhr"),
          b.decided_at && b.decided_at > seen ? el("span", { class: "badge late" }, "Neu") : null),
        el("span", { class: "badge " + badge[0] }, badge[1]),
        b.status === "requested" && b.wish_start ? el("div", { class: "lesson-hint" }, `⏰ Deine Wunschzeit: ${fmtTime(b.wish_start)} Uhr (ohne Garantie)`) : null,
        b.status === "queued" ? el("div", { class: "lesson-hint" }, "🍀 Jemand hat vor dir angefragt – die Chancen sind nicht sehr hoch, aber es klappt immer wieder: Wird diese Anfrage nicht bestätigt, rückst du automatisch nach und bekommst eine Mitteilung. Schau am besten auch nach freien Terminen.") : null,
        isOffer && b.wish_start ? el("div", { class: "lesson-hint" }, `⏱ Gegenangebot deines Fahrlehrers. Dein Wunsch war ${fmtTime(b.wish_start)} Uhr.`) : null,
        meet ? el("a", { class: "lesson-meet", href: "https://www.google.com/maps/search/?api=1&query=" + encodeURIComponent(meet), target: "_blank", rel: "noopener" }, "📍 " + meet) : null,
        b.admin_reply ? el("div", { class: "lesson-hint" }, "💬 " + b.admin_reply) : null,
        b.slots.note ? el("div", { class: "lesson-hint" }, "📝 " + b.slots.note) : null,
        b.status === "confirmed" && b.actual_minutes === null && b.late_teacher ? el("div", { class: "lesson-hint" }, `⏰ Dein Fahrlehrer kommt ca. ${b.late_teacher} Min. später. `, lateAckBtn(b, "student")) : null,
        b.status === "confirmed" && b.actual_minutes === null && b.late_student ? el("div", { class: "lesson-hint" }, `⏰ Du hast gemeldet: ca. ${b.late_student} Min. später.`, lateSeenTag(b, "student")) : null,
        b.status === "confirmed" && b.actual_minutes === null && (future || lateWindow(b.slots.starts_at, b.slots.duration_min)) ? el("div", { class: "actions" },
          future ? calendarButton(b) : null,
          feat("late") && lateWindow(b.slots.starts_at, b.slots.duration_min) ? el("button", { class: "btn small", onclick: () => openLate(b, b.slots.starts_at, "student") }, b.late_student ? "⏰ Verspätung ändern" : "⏰ Ich komme später") : null) : null,
        canCancel ? el("div", { class: "lesson-hint muted" }, isLate(b.slots.starts_at)
          ? "Absagefrist abgelaufen – Absage kostenpflichtig"
          : `Kostenlos absagen bis ${fmtDeadline(b.slots.starts_at)}`) : null,
        isOffer ? el("div", { class: "actions" },
          el("button", { class: "btn small ok", onclick: () => answerOffer(b, true) }, "✓ Zusagen"),
          el("button", { class: "btn small danger", onclick: () => answerOffer(b, false) }, "✗ Absagen")) : null,
        hasChange ? el("div", { class: "lesson-hint" }, `🔄 Dein Fahrlehrer möchte die Fahrstunde ändern: ${fmtDate(b.change_start)}, ${fmtRange(b.change_start, b.change_dur || b.slots.duration_min)} Uhr.` + (b.change_meeting ? ` 📍 Treffpunkt: ${b.change_meeting}.` : "") + (b.change_note ? `  💬 ${b.change_note}` : "")) : null,
        hasChange ? el("div", { class: "actions" },
          el("button", { class: "btn small ok", onclick: () => answerChange(b, true) }, "✓ Passt, zusagen"),
          el("button", { class: "btn small danger", onclick: () => answerChange(b, false) }, "✗ Passt nicht")) : null,
        withdraw || canCancel ? el("div", { class: "actions" }, withdraw,
          canCancel ? el("button", { class: "btn small cancel-strong", onclick: () => openStudentCancel(b) }, "✗ Fahrstunde absagen") : null) : null));
  };

  const wa = waButton(state.settings.admin_phone, `Hallo, hier ist ${fullName(state.profile)}.\n`, "💬 Fahrlehrer schreiben");
  if (wa) wa.className = "btn small ghost";
  const stat = (num, label, cls = "") => el("div", { class: "stat " + cls }, el("b", {}, num), el("span", {}, label));
  // Nächste bestätigte Fahrstunde – klein und schlicht: Termin, Dauer, Treffpunkt
  const nextTile = () => {
    const n = planned.find((b) => b.status === "confirmed");
    if (!n) return el("div", { class: "stat next" }, el("span", {}, "Nächste Fahrstunde"), el("div", { class: "next-line" }, "noch keine"));
    const meet = meetingOf(n);
    return el("div", { class: "stat next" },
      el("span", {}, "Nächste Fahrstunde"),
      el("div", { class: "next-line" }, el("b", {}, `${fmtDay(n.slots.starts_at)}, ${fmtTime(n.slots.starts_at)} Uhr`)),
      el("div", { class: "next-line muted" }, `${n.slots.duration_min} Min.`, meet ? [" · ", el("a", { href: "https://www.google.com/maps/search/?api=1&query=" + encodeURIComponent(meet), target: "_blank", rel: "noopener" }, "📍 " + meet)] : null));
  };
  // 📝 Selbsteinschätzung (freiwillig): kleiner Hinweis nach jeder Fahrstunde, Formular nur auf Wunsch
  let fbCard = null, reflList = null;
  if (feat("feedback")) {
    const { data: refl } = await sb.from("student_reflections").select("booking_id,feeling").eq("student_id", state.profile.id);
    const done = new Map((refl || []).map((r) => [r.booking_id, r]));
    const recent = rows.filter((b) => b.status === "confirmed" && b.actual_minutes !== null && new Date(b.slots.starts_at).getTime() > now - 21 * 86400000);
    let dismissed = {}; try { dismissed = JSON.parse(localStorage.getItem("fsp_refl_skip") || "{}"); } catch { /* egal */ }
    const fbB = recent.find((b) => !done.has(b.id) && !dismissed[b.id]);
    if (fbB) fbCard = el("div", { class: "card fb-card" },
      el("b", {}, `📝 Wie hast du dich in der Fahrstunde am ${fmtDay(fbB.slots.starts_at)} gefühlt?`),
      el("div", { class: "small muted" }, "Freiwillig – dauert nur ein paar Sekunden und hilft deinem Fahrlehrer, die nächste Fahrstunde auf dich abzustimmen."),
      el("div", { class: "actions" },
        el("button", { class: "btn ok", onclick: () => openReflection(fbB) }, "✍️ Selbsteinschätzung ausfüllen"),
        el("button", { class: "btn ghost small", onclick: () => { dismissed[fbB.id] = 1; try { localStorage.setItem("fsp_refl_skip", JSON.stringify(dismissed)); } catch { /* egal */ } render(); } }, "Nein, danke")));
    if (recent.length) reflList = el("details", { class: "fold" },
      el("summary", {}, "📝 Meine Selbsteinschätzungen"),
      recent.slice(0, 8).map((b) => { const r = done.get(b.id);
        return el("div", { class: "done-row", style: "justify-content:space-between;margin:4px 0" },
          el("span", {}, `${fmtDay(b.slots.starts_at)} ${fmtTime(b.slots.starts_at)}`, r ? ` · ${FEEL_ICON[r.feeling] || "✓"}` : ""),
          el("button", { class: "btn small ghost", onclick: () => openReflection(b) }, r ? "✏️ Ändern" : "✍️ Ausfüllen")); }));
  }
  // 🌟 Rückmeldung des Fahrlehrers (falls freigegeben) – zur Motivation
  let revCard = null;
  if (feat("review_to_student") && feat("teacher_review")) {
    const { data: revs } = await sb.rpc("my_lesson_reviews");
    const byId = new Map((revs || []).map((r) => [r.booking_id, r]));
    const withRev = rows.filter((b) => byId.has(b.id) && b.actual_minutes !== null);
    const show = (b) => {
      const r = byId.get(b.id), tr = r.traits || [];
      const work = tr.filter((t) => t.startsWith(WORK_PREFIX)).map((t) => t.slice(WORK_PREFIX.length)), other = tr.filter((t) => !t.startsWith(WORK_PREFIX));
      const head = r.rating === 1 ? "👍 Sehr gut gemacht!" : r.rating === 0 ? "👌 Gut dabei – es geht voran!" : r.rating === -1 ? "💪 Dranbleiben – nächstes Mal klappt's besser!" : "⭐ Rückmeldung";
      return el("div", { class: "rev-item" },
        el("div", { class: "small muted" }, `Fahrstunde am ${fmtDay(b.slots.starts_at)}`),
        el("b", {}, head),
        other.length ? el("div", { class: "reply-chips" }, other.map((t) => el("span", { class: "chip on" }, t))) : null,
        work.length ? el("div", { class: "small", style: "margin-top:4px" }, "🛠 Nächstes Mal üben wir: ", work.join(", ")) : null);
    };
    if (withRev.length) revCard = el("div", { class: "card rev-card" },
      el("h3", { style: "margin:0 0 6px" }, "🌟 Rückmeldung von deinem Fahrlehrer"), show(withRev[0]),
      withRev.length > 1 ? el("details", { class: "fold" }, el("summary", {}, `Frühere Rückmeldungen (${withRev.length - 1})`), withRev.slice(1, 10).map(show)) : null);
  }
  const open15 = specialOpen(state.profile, rows);
  const progressHint = open15.length ? el("button", { type: "button", class: "notice progress-hint", onclick: () => goTab("training") },
    el("b", {}, "📊 Noch offen: "), open15.map((x) => `${LESSON_ICON[x.t]} ${x.need.toLocaleString("de-DE")} FS ${LESSON_TYPES[x.t]}`).join(" · "), " ›") : null;
  return el("div", {},
    fbCard,
    revCard,
    reflList,
    // Auf einen Blick: wie viel gefahren, was steht an, ggf. Fehlstunden
    el("div", { class: "stat-row" },
      nextTile(),
      stat(fmtLessons(total).replace(/ Fahrstunden?$/, ""), "Fahrstunden gefahren"),
      stat(String(lateRows.length), lateRows.length === 1 ? "Fehlstunde" : "Fehlstunden", "warn")),
    progressHint,
    !waNumber(state.profile.phone) ? el("div", { class: "notice danger", style: "margin:12px 0 0" },
      "Bitte trage unter „Profil“ deine WhatsApp-Nummer ein, damit dein Fahrlehrer dich erreichen kann.") : null,
    offers.length ? el("h2", { class: "mine-h" }, `📨 Angebote für dich (${offers.length})`) : null,
    offers.map(card),
    el("h2", { class: "mine-h" }, "Anstehende Fahrstunden"),
    planned.length ? planned.map(card) : el("p", { class: "muted" }, "Keine anstehenden Fahrstunden. Im Kalender kannst du freie Termine anfragen."),
    rejectedRows.length ? el("details", { class: "fold", open: rejectedRows.some((b) => b.decided_at > seen) },
      el("summary", {}, `✗ Nicht angenommene Anfragen (${rejectedRows.length})`),
      rejectedRows.map((b) => el("div", { class: "list-item small" },
        el("b", {}, `${fmtDay(b.slots.starts_at)} ${fmtRange(b.slots.starts_at, b.slots.duration_min)}`),
        b.decided_at > seen ? el("span", { class: "badge late", style: "margin-left:6px" }, "Neu") : null,
        el("div", {}, b.queue_lost ? "Der Termin ist an jemand anderen vergeben." : "Dein Fahrlehrer hat die Anfrage nicht angenommen."),
        b.admin_reply ? el("div", { class: "note" }, "💬 ", b.admin_reply) : null))) : null,
    cancelledRows.length ? el("h2", { class: "mine-h" }, `❌ Abgesagt (${cancelledRows.length})`) : null,
    cancelledRows.map((b) => el("div", { class: "list-item small" },
      el("b", {}, `${fmtDay(b.slots.starts_at)} ${fmtRange(b.slots.starts_at, b.slots.duration_min)}`),
      el("div", {}, `${NOT_HELD_ICON[b.status]} ${STATUS_TEXT[b.status]}${b.late_cancel ? " · Fehlstunde" : ""}`),
      b.cancel_reason ? el("div", { class: "note" }, "Grund: ", b.cancel_reason) : null,
      sickPending(b))),
    doneCount ? el("details", { class: "fold" },
      el("summary", {}, `✓ Gefahrene Fahrstunden (${doneCount})`),
      doneList(rows, total),
      el("p", { class: "small" }, specialSummary(rows, state.profile)),
      exportButtons(state.profile, rows)) : null,
    lateRows.length ? el("details", { class: "fold" },
      el("summary", {}, `⚠️ Fehlstunden (${lateRows.length})`),
      lateRows.map((b) => el("div", { class: "small", style: "padding:6px 0;border-bottom:1px solid var(--border)" },
        el("b", {}, `${fmtDay(b.slots.starts_at)} ${fmtRange(b.slots.starts_at, b.slots.duration_min)}`),
        b.status === "no_show" ? " – nicht erschienen, kostenpflichtig" : " – kurzfristig abgesagt, kostenpflichtig", b.cancel_reason ? ` (${b.cancel_reason})` : "", sickPending(b)))) : null,
    wa ? el("div", { class: "actions", style: "margin-top:16px" }, wa) : null,
  );
}

init();
