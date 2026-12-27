//! WhatsApp / Telegram channel structure for local Mute.
//!
//! Honest scope: this build has no official free adapter wired in,
//! no fake accounts, no stored secrets and no external sending.
//! What exists is the real structure a connection plugs into:
//! per-channel connection state, a safe QR/login setup flow that
//! only Ansy can complete with his own account, a local
//! inbox/outbox, and message linking to Zero/graph/tasks.
//! A channel reports "not connected" until a real adapter verifies
//! a connection; preparing setup never fakes one.

use crate::engine::local_free::json_escape;

#[derive(Clone, Debug, PartialEq)]
pub enum SetupState {
    NotConnected,
    AwaitingUserAction,
}

impl SetupState {
    pub fn as_str(&self) -> &'static str {
        match self {
            SetupState::NotConnected => "not_connected",
            SetupState::AwaitingUserAction => "awaiting_user_action",
        }
    }
    pub fn parse(s: &str) -> Self {
        match s {
            "awaiting_user_action" => SetupState::AwaitingUserAction,
            _ => SetupState::NotConnected,
        }
    }
}

#[derive(Clone, Debug)]
pub struct ChannelInfo {
    pub id: &'static str,
    pub name: &'static str,
    pub setup: SetupState,
    /// Env slot names only (never values): presence is checked,
    /// the value is never read into state, logs or the page.
    pub credential_slots: &'static [&'static str],
    pub steps: &'static [&'static str],
    pub note: &'static str,
}

pub fn catalog() -> Vec<ChannelInfo> {
    vec![
        ChannelInfo {
            id: "whatsapp",
            name: "WhatsApp",
            setup: SetupState::NotConnected,
            credential_slots: &["MUTE_WHATSAPP_TOKEN", "MUTE_WHATSAPP_PHONE_ID"],
            steps: &[
                "Official route: WhatsApp Cloud API from your own Meta app (free tier exists; business number required).",
                "Create the app yourself at developers.facebook.com; Mute never creates accounts for you.",
                "Put the token and phone-number id in the local environment slots MUTE_WHATSAPP_TOKEN and MUTE_WHATSAPP_PHONE_ID before launch. Never paste them into this page or chat.",
                "Personal-number QR linking (WhatsApp Web style) is not wired in: unofficial clients risk your number, so Mute does not pretend to offer it.",
            ],
            note: "Not connected. No official free personal-account adapter is wired into this build.",
        },
        ChannelInfo {
            id: "telegram",
            name: "Telegram",
            setup: SetupState::NotConnected,
            credential_slots: &["MUTE_TELEGRAM_BOT_TOKEN"],
            steps: &[
                "Official route: your own Telegram bot via @BotFather (free). A bot cannot read your personal chats; it only receives messages sent to the bot.",
                "Create the bot yourself with @BotFather; Mute never creates accounts for you.",
                "Put the bot token in the local environment slot MUTE_TELEGRAM_BOT_TOKEN before launch. Never paste it into this page or chat.",
                "Personal-account QR/login linking is not wired in: automating a user account risks the account, so Mute does not pretend to offer it.",
            ],
            note: "Not connected. Bot API is the official free route; it is not your personal account.",
        },
    ]
}

pub fn valid_channel(id: &str) -> Option<&'static str> {
    match id {
        "whatsapp" => Some("whatsapp"),
        "telegram" => Some("telegram"),
        _ => None,
    }
}

/// Presence only. The value is never read, stored or shown.
pub fn credential_present(slots: &[&str]) -> bool {
    !slots.is_empty() && slots.iter().all(|s| std::env::var_os(s).is_some())
}

#[derive(Clone, Debug, Default)]
pub struct ChannelMessage {
    pub id: u64,
    pub channel: String,
    pub direction: String, // inbox | outbox
    pub peer: String,
    pub text: String,
    pub status: String, // local_only | queued_not_sent | held
    pub zero_route: String,
    pub zero_intent: String,
    pub task_id: u64,
}

fn js(s: &str) -> String {
    format!("\"{}\"", json_escape(s))
}

pub fn channels_json(
    setup: &dyn Fn(&str) -> SetupState,
    messages: &[ChannelMessage],
) -> String {
    let cards: Vec<String> = catalog()
        .iter()
        .map(|c| {
            let st = setup(c.id);
            let present = credential_present(c.credential_slots);
            let inbox = messages.iter().filter(|m| m.channel == c.id && m.direction == "inbox").count();
            let outbox = messages.iter().filter(|m| m.channel == c.id && m.direction == "outbox").count();
            let steps = c.steps.iter().map(|s| js(s)).collect::<Vec<_>>().join(",");
            let slots = c.credential_slots.iter().map(|s| js(s)).collect::<Vec<_>>().join(",");
            format!(
                "{{\"id\":{},\"name\":{},\"connected\":false,\"status\":\"not connected\",\"setup_state\":{},\"credential_slots\":[{}],\"credential_present\":{},\"credential_note\":\"presence only; value never read or shown; presence alone is not a verified connection\",\"inbox\":{},\"outbox\":{},\"steps\":[{}],\"note\":{}}}",
                js(c.id), js(c.name), js(st.as_str()), slots, present, inbox, outbox, steps, js(c.note)
            )
        })
        .collect();
    let msgs: Vec<String> = messages
        .iter()
        .map(|m| format!(
            "{{\"id\":{},\"channel\":{},\"direction\":{},\"peer\":{},\"text\":{},\"status\":{},\"zero_route\":{},\"zero_intent\":{},\"task_id\":{}}}",
            m.id, js(&m.channel), js(&m.direction), js(&m.peer), js(&m.text),
            js(&m.status), js(&m.zero_route), js(&m.zero_intent), m.task_id
        ))
        .collect();
    format!(
        "{{\"ok\":true,\"connected\":false,\"note\":\"No channel is connected in this build. Inbox/outbox are local structure only; nothing is sent externally.\",\"channels\":[{}],\"messages\":[{}]}}",
        cards.join(","), msgs.join(",")
    )
}
