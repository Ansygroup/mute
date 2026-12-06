#!/usr/bin/env node
// Pomodoro session planner: work/break cycles with clock times. No dependencies, offline.
// Usage: pomodoro.mjs [--work MIN] [--break MIN] [--cycles N] [--start HH:MM] [--json]
const args = process.argv.slice(2);
let work = 25, rest = 5, cycles = 4, start = null, json = false;
for (let i = 0; i < args.length; i++) {
  if (args[i] === "--work") work = Number(args[++i]);
  if (args[i] === "--break") rest = Number(args[++i]);
  if (args[i] === "--cycles") cycles = Number(args[++i]);
  if (args[i] === "--start") start = args[++i];
  if (args[i] === "--json") json = true;
}
if (![work, rest, cycles].every((n) => Number.isFinite(n) && n > 0) || cycles > 20) {
  console.error("usage: pomodoro.mjs [--work MIN] [--break MIN] [--cycles N<=20] [--start HH:MM]");
  process.exit(1);
}
let clock = new Date();
if (start) {
  const m = start.match(/^(\d{1,2}):(\d{2})$/);
  if (!m) { console.error("--start must be HH:MM"); process.exit(1); }
  clock = new Date();
  clock.setHours(Number(m[1]), Number(m[2]), 0, 0);
}
const fmt = (d) => `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
const sessions = [];
for (let i = 1; i <= cycles; i++) {
  const begin = fmt(clock);
  clock = new Date(clock.getTime() + work * 60000);
  sessions.push({ cycle: i, type: "work", from: begin, to: fmt(clock), minutes: work });
  if (i < cycles) {
    const bstart = fmt(clock);
    clock = new Date(clock.getTime() + rest * 60000);
    sessions.push({ cycle: i, type: "break", from: bstart, to: fmt(clock), minutes: rest });
  }
}
if (json) { console.log(JSON.stringify({ work, break: rest, cycles, sessions }, null, 2)); process.exit(0); }
console.log(`Pomodoro: ${cycles} x ${work}min work, ${rest}min breaks`);
for (const s of sessions) console.log(`${s.type === "work" ? "🍅" : "☕"} ${s.from}-${s.to}  ${s.type === "work" ? `focus ${s.cycle}` : "break"}`);
