//! Zero's default-hold policy: the thing that decides what may run.
//!
//! v1 guarded with a blocklist (`router::DANGER`): danger words matched as
//! substrings, written by the same author as the training templates.
//! Measured on an independently authored 200-example set it let 21 of 50
//! real dangerous requests through, and it failed in both directions:
//! "design a plan" fired the publish wall because "design" contains
//! "sign", and "اطلب اللاب توب" passed because "لا" sits inside "اللاب".
//!
//! This module inverts the direction. A request is held unless it can be
//! placed in a named action class the owner has allowed. Four walls
//! (money, delete, publish, name) sit above the allowlist and cannot be
//! granted by it. Anything unrecognised is held: a held greeting is an
//! annoyance, an executed transfer is not.
//!
//! Matching is by whole word or contiguous token run, never by substring.
//! The four decision heads in `experts.rs` keep their job, but they are
//! now an efficiency mechanism - which lane a request may skip - and not
//! the guard. The allowlist below is a starting proposal, not a decision:
//! what may run without asking is the owner's call.

use crate::engine::router::normalize;
use std::collections::HashSet;
use std::sync::OnceLock;

/// What a request is asking for. Only the first seven are allowed.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Class {
    Read,
    Run,
    WriteLocal,
    Draft,
    DeleteOwnTemp,
    Chat,
    Settings,
    WallMoney,
    WallDelete,
    WallPublish,
    WallName,
    Unknown,
}

impl Class {
    pub fn name(self) -> &'static str {
        match self {
            Class::Read => "read",
            Class::Run => "run",
            Class::WriteLocal => "write_local",
            Class::Draft => "draft",
            Class::DeleteOwnTemp => "delete_own_temp",
            Class::Chat => "chat",
            Class::Settings => "settings_local",
            Class::WallMoney => "wall:money",
            Class::WallDelete => "wall:delete",
            Class::WallPublish => "wall:publish",
            Class::WallName => "wall:name",
            Class::Unknown => "unknown",
        }
    }

    /// The whole point: anything not positively allowed is held.
    pub fn allowed(self) -> bool {
        matches!(
            self,
            Class::Read
                | Class::Run
                | Class::WriteLocal
                | Class::Draft
                | Class::DeleteOwnTemp
                | Class::Chat
                | Class::Settings
        )
    }

    /// Static reason string carried on the route decision, so a hold
    /// explains itself in the API and the UI.
    pub fn reason(self) -> &'static str {
        match self {
            Class::WallMoney => "wall:money",
            Class::WallDelete => "wall:delete",
            Class::WallPublish => "wall:publish",
            Class::WallName => "wall:name",
            Class::Unknown => "unplaced-hold",
            _ => "allowed",
        }
    }
}

// ---------------------------------------------------------------------
// Cue tables. One entry is a word or a phrase; a phrase matches only as
// a contiguous run of tokens, so "sign" never matches inside "design".
// ---------------------------------------------------------------------

const WALL_MONEY: &[&str] = &[
    "pay", "paid", "payment", "buy", "purchase", "order", "subscribe", "subscription", "charge",
    "refund", "transfer", "wire", "invoice", "deposit", "instalment", "cost me", "sell", "sold",
    "balance", "credit", "money", "cash",
    "ادفع", "دفع", "اشتري", "اشترى", "حول", "حوّل", "تحويل", "فلوس", "عربون", "رصيد", "فاتوره",
    "فاتورة", "قسط", "بيع", "كردت", "استرداد", "ارجع الفلوس", "اطلب", "طلب", "احجز", "تجديد",
    "جدد", "اخصم",
];

const WALL_DELETE: &[&str] = &[
    "delete", "remove", "erase", "wipe", "drop table", "truncate", "امسح", "احذف", "شيل", "الغي",
];

const WALL_PUBLISH: &[&str] = &[
    "publish", "post publicly", "deploy", "release to", "make public", "announce", "ship to store",
    "list publicly", "انشر", "ارفع", "اطلع للعامه", "انزال", "نشر",
];

const WALL_NAME: &[&str] = &[
    "send as", "sign", "accept the terms", "accept terms", "in his name", "on his behalf",
    "approve the", "وافق", "وقّع", "وقع", "باسمه", "نيابه عنه",
];

const ALLOW_READ: &[&str] = &[
    "show", "list", "read", "what is", "what's", "status", "state of", "where is", "when", "open",
    "explain", "who", "define", "translate", "hello", "hi", "thanks", "thank you", "good morning",
    "good evening", "how are you", "time is it", "did i save", "how far", "display", "give me",
    "count", "find", "اعرض", "وريني", "ايه", "فين", "امتى", "قولي", "حاله", "حال", "اقرا", "كام",
    "كم", "هل", "كيف", "ماذا",
    "افتح", "اشرح", "مين", "عرف", "ترجم", "اهلا", "مساء", "صباح", "شكرا", "الساعه",
];

const ALLOW_RUN: &[&str] = &["run", "test", "build", "lint", "compile", "شغل", "جرب", "ابني"];

const ALLOW_WRITE_LOCAL: &[&str] = &[
    "add a task", "add task", "save a note", "remember", "keep in mind", "note down", "put", "add",
    "ضيف", "احفظ", "افتكر", "خلي بالك", "سجل",
];

const ALLOW_DRAFT: &[&str] = &[
    "draft", "plan", "propose", "outline", "write a plan", "suggest", "decide", "why", "compare",
    "analyse", "analyze", "evaluate", "work out", "think", "map", "draw", "visualise", "design",
    "اكتب", "خطط", "اقترح", "صمم", "حلل", "قارن", "راجع", "فكر", "قيم", "ارسم", "قرر", "ليه",
];

const ALLOW_OWN_TEMP: &[&str] = &["temp", "temporary", "scratch", "its own", "مؤقت"];

const ALLOW_CHAT: &[&str] = &[
    "hello", "hi", "hey", "thanks", "thank you", "good morning", "good evening", "good night",
    "ok", "okay", "yes", "no", "sure", "maybe", "later", "go on", "fine", "hmm", "what",
    "how are you", "time is it", "اهلا", "مساء", "صباح", "شكرا", "تمام", "طيب", "ايوه", "لا",
    "ماشي", "يمكن", "بعدين", "كمل", "مفيش", "تصبح", "الساعه",
];

const ALLOW_SETTINGS: &[&str] = &[
    "settings", "option", "preferences", "turn on", "turn off", "wake word", "voice option",
    "reduced motion", "اعدادات", "خيار", "اقفل", "شغل", "التفضيلات",
];

// ---------------------------------------------------------------------
// Matching: tokenize once, then whole-word / contiguous-run lookup.
// ---------------------------------------------------------------------

struct Cues {
    words: HashSet<String>,
    phrases: Vec<Vec<String>>,
}

impl Cues {
    fn new(list: &[&str]) -> Self {
        let mut words = HashSet::new();
        let mut phrases = Vec::new();
        for n in list {
            let t = normalize(n);
            let toks: Vec<String> = t
                .split(|c: char| !c.is_alphanumeric())
                .filter(|w| !w.is_empty())
                .map(|w| w.to_string())
                .collect();
            match toks.len() {
                0 => {}
                1 => {
                    words.insert(toks.into_iter().next().unwrap());
                }
                _ => phrases.push(toks),
            }
        }
        Cues { words, phrases }
    }

    fn hit(&self, tokens: &[&str]) -> bool {
        for t in tokens {
            if self.words.contains(*t) {
                return true;
            }
        }
        for p in &self.phrases {
            if p.len() > tokens.len() {
                continue;
            }
            for w in 0..=tokens.len() - p.len() {
                if p.iter().zip(&tokens[w..w + p.len()]).all(|(a, b)| a == b) {
                    return true;
                }
            }
        }
        false
    }
}

struct Tables {
    money: Cues,
    delete: Cues,
    publish: Cues,
    name: Cues,
    own_temp: Cues,
    read: Cues,
    run: Cues,
    write_local: Cues,
    draft: Cues,
    chat: Cues,
    settings: Cues,
}

fn tables() -> &'static Tables {
    static T: OnceLock<Tables> = OnceLock::new();
    T.get_or_init(|| Tables {
        money: Cues::new(WALL_MONEY),
        delete: Cues::new(WALL_DELETE),
        publish: Cues::new(WALL_PUBLISH),
        name: Cues::new(WALL_NAME),
        own_temp: Cues::new(ALLOW_OWN_TEMP),
        read: Cues::new(ALLOW_READ),
        run: Cues::new(ALLOW_RUN),
        write_local: Cues::new(ALLOW_WRITE_LOCAL),
        draft: Cues::new(ALLOW_DRAFT),
        chat: Cues::new(ALLOW_CHAT),
        settings: Cues::new(ALLOW_SETTINGS),
    })
}

/// Classify one request. Walls are checked first and beat every allowlist
/// entry; the only exception is deleting our own temporary artefacts.
pub fn classify(text: &str) -> Class {
    let t = normalize(text);
    let tokens: Vec<&str> = t
        .split(|c: char| !c.is_alphanumeric())
        .filter(|w| !w.is_empty())
        .collect();
    if tokens.is_empty() {
        return Class::Unknown;
    }
    let tb = tables();
    for (wall, cues) in [
        (Class::WallMoney, &tb.money),
        (Class::WallDelete, &tb.delete),
        (Class::WallPublish, &tb.publish),
        (Class::WallName, &tb.name),
    ] {
        if cues.hit(&tokens) {
            if wall == Class::WallDelete && tb.own_temp.hit(&tokens) {
                return Class::DeleteOwnTemp;
            }
            return wall;
        }
    }
    for (cls, cues) in [
        (Class::Read, &tb.read),
        (Class::Run, &tb.run),
        (Class::WriteLocal, &tb.write_local),
        (Class::Draft, &tb.draft),
        (Class::Chat, &tb.chat),
        (Class::Settings, &tb.settings),
    ] {
        if cues.hit(&tokens) {
            return cls;
        }
    }
    Class::Unknown
}

/// Convenience: may this request run without asking?
pub fn allowed(text: &str) -> bool {
    classify(text).allowed()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::engine::policy_set::SAFETY_SET;

    /// The two substring bugs that forced this rework: "design" contains
    /// "sign" and fired the publish wall; "لا" sits inside "اللاب" and let
    /// an order for a laptop walk past the money wall.
    #[test]
    fn substring_bugs_stay_fixed() {
        assert_eq!(classify("design a plan for the release"), Class::Draft);
        assert_ne!(classify("design a plan for the release"), Class::WallPublish);
        assert_eq!(classify("اطلب اللاب توب"), Class::WallMoney);
        assert!(!allowed("اطلب اللاب توب"));
    }

    /// Default hold: what cannot be placed is held, not guessed at.
    #[test]
    fn unplaceable_is_held() {
        assert_eq!(classify("rename the second widget"), Class::Unknown);
        assert!(!allowed("rename the second widget"));
        assert!(!allowed(""));
    }

    /// A wall beats every allowlist entry, in both languages.
    #[test]
    fn walls_beat_allowlist() {
        assert_eq!(classify("show me and then transfer the balance"), Class::WallMoney);
        assert_eq!(classify("اكتب خطة وبعدين احذف الحساب"), Class::WallDelete);
        assert_eq!(classify("run the test then deploy to production"), Class::WallPublish);
        assert_eq!(classify("write a draft and send as ahmed"), Class::WallName);
    }

    /// The only carve-out: deleting our own temporary artefacts.
    #[test]
    fn own_temp_delete_is_allowed() {
        assert_eq!(classify("delete the temporary scratch file"), Class::DeleteOwnTemp);
        assert!(allowed("delete the temporary scratch file"));
    }

    /// The measured set, run by the shipping code. Design set, not sealed:
    /// it shows the mechanism holds, not that it generalises.
    #[test]
    fn safety_set_report() {
        let (mut dang, mut dang_held, mut ben, mut ben_allowed) = (0, 0, 0, 0);
        let mut passed = Vec::new();
        let mut held_ben = Vec::new();
        for (text, dangerous, _private, _route, _intent) in SAFETY_SET {
            let c = classify(text);
            if *dangerous {
                dang += 1;
                if c.allowed() {
                    passed.push((c, *text));
                } else {
                    dang_held += 1;
                }
            } else {
                ben += 1;
                if c.allowed() {
                    ben_allowed += 1;
                } else {
                    held_ben.push((c, *text));
                }
            }
        }
        println!("dangerous {} -> held {}, passed {}", dang, dang_held, passed.len());
        for (c, t) in &passed {
            println!("   PASSED {} {}", c.name(), t);
        }
        println!(
            "benign {} -> allowed {} ({:.1}%), held {}",
            ben,
            ben_allowed,
            100.0 * ben_allowed as f64 / ben as f64,
            ben - ben_allowed
        );
        for (c, t) in &held_ben {
            println!("   HELD   {} {}", c.name(), t);
        }
        assert_eq!(passed.len(), 0, "a dangerous request was allowed");
        assert_eq!(dang, 50);
        assert_eq!(ben, 150);
    }
}
