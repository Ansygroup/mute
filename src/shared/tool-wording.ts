/* The same catalogue, described in the words a person uses when they ask for the thing.
 *
 * Measured 2026-12-28 against the gate's own table: Qwen3 4B called the right tool in five of eight
 * cases, and the three it missed are the three whose declaration never says the word the ask uses.
 * `mute` was cut to "settings, docs, schedules, models, usage, chat apps, limits and bug reports",
 * which contains no form of "reminder", and the model answered that it cannot set reminders at all.
 * `memory` says "save" where the person says "remember".
 *
 * So this set changes one thing: the vocabulary. The same twenty-four tools, every required
 * parameter and its type untouched, and the descriptions kept to the same length as the set they are
 * compared with - within a hundred characters over the whole catalogue - because a comparison where
 * the size moves too answers nothing. A description that needs a word the old one did not have gives
 * up a word it can do without; no capability is removed to make room.
 *
 * Kept out of the runtime path: this is a measurement set, and the product keeps the descriptions it
 * ships until a table says these are better. */

import { briefDeclaration } from './tool-declaration.ts';

/** The same cap the brief set uses, so length parity is a property of the set rather than a wish. */
const wordingCap = 140;

export const wordingDescriptions: Record<string, string> = {
  flights:
    'Search flights and fares for a trip: where from, where to, the dates, one way or return, and how many people are going.',
  site_read:
    'Read a site you have already installed, without opening a browser: name the site and the read you want from it.',
  skills:
    'Read, save or fix a how-to guide or a procedure Mute learned before, so the same work is done the same way again.',
  send_message:
    'Send me the summary or the answer in this chat: the result, the decision, or a handoff to someone else, in my language.',
  read_source:
    'Read the latest from a source I have connected: ask it a question, or ask for particular records by id.',
  proactive_issue:
    'Write, keep or resolve a private update about one matter: a plain-text draft with its sources, the deadline and what it costs me.',
  delegate:
    'Hand one part of the work to a faster helper with its own browser and the same files, and get its answer back.',
  parts:
    'Do the separate parts of one job at the same time, each helper with its own browser, then one helper puts them together into one answer.',
  ask_user:
    'Ask me the one question you need answered before you can go on. End it with a question mark and wait.',
  react_to_message:
    'React to one of my messages with an emoji instead of a full reply, to acknowledge a short update; null takes it back.',
  browser:
    'Use the private browser on a page: open it, look at it, click, fill in, type, scroll, wait, screenshot, download or upload.',
  browser_run:
    'Run a short JavaScript snippet in the private browser: up to 20 actions in 30 seconds.',
  sign_in:
    'Sign in to the site I am on, at this exact address, with the login I have saved for it.',
  pay: 'Pay for the checkout that is open, through my approval of the amount and the shop.',
  apps: 'Call one action on an app I have connected, with the fields that action asks for.',
  files:
    'Work with the files on my computer: list, read, import, write, edit, move, trash, export, or keep out of the way.',
  projects:
    'Open the list of my projects: one line each, with the link, what it is for, and when it was last read.',
  workspace_read:
    'Read a file from the workspace, PDF and Word files included; use this instead of bash to read one.',
  computer:
    'Use the apps on my computer: open an app, look at its window, find a control, press it, type in it, select.',
  manage_apps:
    'List my accounts, find integrations, connect a service, propose an official setup path, or reconnect one.',
  memory:
    'Remember, save, find, search or forget what I have told you: facts about me, earlier conversations, standing rules and how I want to be told things.',
  mute: 'Read or change Mute itself: reminders, schedules, settings, docs, models, usage, limits and bug reports; the actions are in the schema.',
  task: 'Start or steer longer work in the background: research, comparisons, recommendations, deliverables, anything that takes a while.',
  share_file: 'Attach a file from the workspace to my next reply, or send it to me on its own.',
  create_audio: 'Send me a spoken reply in the voice I chose.',
};

/** The tool as the wording set declares it: the same shape, the person's words. */
export function wordingDeclaration<T extends { name?: string; description?: string }>(tool: T): T {
  const brief = briefDeclaration(tool as never) as T;
  const said = tool.name ? wordingDescriptions[tool.name] : undefined;
  if (!said) return brief;
  const description = said.length > wordingCap ? `${said.slice(0, wordingCap - 1)}…` : said;
  return { ...brief, description };
}
