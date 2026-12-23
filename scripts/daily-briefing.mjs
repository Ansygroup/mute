#!/usr/bin/env node
// Daily briefing: date, weather (wttr.in, free) and local tasks file.
// Usage: daily-briefing.mjs [--city NAME] [--tasks FILE] [--notes FILE] [--fixture FILE] [--json]
import { readFileSync, existsSync } from 'node:fs';

const args = process.argv.slice(2);
let city = process.env.MUTE_CITY || 'Cairo';
let tasksFile = null,
  notesFile = null,
  fixture = null,
  json = false;
for (let i = 0; i < args.length; i++) {
  if (args[i] === '--city') city = args[++i];
  if (args[i] === '--tasks') tasksFile = args[++i];
  if (args[i] === '--notes') notesFile = args[++i];
  if (args[i] === '--fixture') fixture = args[++i];
  if (args[i] === '--json') json = true;
}

const days = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const now = new Date();
const briefing = {
  date: now.toISOString().slice(0, 10),
  day: days[now.getDay()],
  weather: null,
  tasks: [],
  notes: [],
};

let weatherData;
if (fixture) {
  weatherData = JSON.parse(readFileSync(fixture, 'utf8'));
} else {
  const res = await fetch(`https://wttr.in/${encodeURIComponent(city)}?format=j1`);
  if (!res.ok) {
    console.error(`weather fetch failed: HTTP ${res.status}`);
    process.exit(1);
  }
  weatherData = await res.json();
}
const current = weatherData?.current_condition?.[0];
if (current)
  briefing.weather = {
    city,
    tempC: Number(current.temp_C),
    feelsLikeC: Number(current.FeelsLikeC),
    description: current.weatherDesc?.[0]?.value ?? '',
    humidity: Number(current.humidity),
  };

if (notesFile && existsSync(notesFile))
  briefing.notes = readFileSync(notesFile, 'utf8')
    .split('\n')
    .filter((l) => l.startsWith('- ['))
    .slice(-3)
    .map((l) => l.replace(/^- \[(.+?)\] /, '$1: '));
if (tasksFile && existsSync(tasksFile))
  briefing.tasks = readFileSync(tasksFile, 'utf8')
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith('#'))
    .slice(0, 10);

if (json) {
  console.log(JSON.stringify(briefing, null, 2));
  process.exit(0);
}
console.log(`Good morning! ${briefing.day}, ${briefing.date}`);
if (briefing.weather)
  console.log(
    `Weather in ${briefing.weather.city}: ${briefing.weather.tempC}C (feels ${briefing.weather.feelsLikeC}C), ${briefing.weather.description}, humidity ${briefing.weather.humidity}%`,
  );
if (briefing.notes.length) {
  console.log('Recent notes:');
  for (const note of briefing.notes) console.log(`- ${note}`);
}
if (briefing.tasks.length) {
  console.log('Tasks:');
  for (const task of briefing.tasks) console.log(`- ${task}`);
}
