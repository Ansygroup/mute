# Old design inventory

Every surface in the app that still belongs to the previous design, one line each, with the
file and what makes it old. The number below is the count, and it only goes down. It is
written by the same scan that fails a pull request, so the number here and the number in CI
cannot disagree: `node scripts/check-old-design.mjs --inventory`.

**Count: 5**

## Outlined pills (5)

- `src/web/components/action-card.css:196` `border-radius: 999px;` - a pill drawn by its outline rather than filled
- `src/web/components/receptionist-demo.css:93` `border-radius: 999px;` - a pill drawn by its outline rather than filled
- `src/web/components/request-panel.css:282` `border-radius: 999px;` - a pill drawn by its outline rather than filled
- `src/web/components/work-panel.css:18` `border-radius: 999px;` - a pill drawn by its outline rather than filled
- `src/web/pages/chat.css:1564` `border-radius: 999px;` - a pill drawn by its outline rather than filled

## Surface edges kept on purpose (208)

- `src/web/components/action-card.css:8` `border: 1px solid var(--border);` - a filled surface closed by a glass edge, which is the current language
- `src/web/components/action-card.css:151` `border: 1px solid var(--border);` - a filled surface closed by a glass edge, which is the current language
- `src/web/components/action-card.css:195` `border: 1px solid var(--border);` - a filled surface closed by a glass edge, which is the current language
- `src/web/components/action-card.css:325` `border: 1px dashed var(--input);` - a filled surface closed by a glass edge, which is the current language
- `src/web/components/app-connection-dialog.css:21` `border: 1px solid var(--border);` - a filled surface closed by a glass edge, which is the current language
- `src/web/components/artifact-drawer.css:808` `border: 1px solid color-mix(in srgb, var(--black) 15%, transparent);` - a filled surface closed by a glass edge, which is the current language
- `src/web/components/attachment-card.css:178` `border: 1px solid var(--border);` - a filled surface closed by a glass edge, which is the current language
- `src/web/components/attachment-card.css:231` `border-right: 1px solid var(--border);` - a filled surface closed by a glass edge, which is the current language
- `src/web/components/attachment-card.css:339` `border: 1px solid var(--border);` - a filled surface closed by a glass edge, which is the current language
- `src/web/components/attachment-card.css:349` `border: 1px solid var(--border);` - a filled surface closed by a glass edge, which is the current language
- `src/web/components/attachment-images.css:26` `border: 1px solid var(--border);` - a filled surface closed by a glass edge, which is the current language
- `src/web/components/attachment-images.css:90` `border: 1px solid var(--border);` - a filled surface closed by a glass edge, which is the current language
- `src/web/components/browser-live.css:4` `border: 1px solid var(--border);` - a filled surface closed by a glass edge, which is the current language
- `src/web/components/command-palette.css:14` `border: 1px solid var(--border);` - a filled surface closed by a glass edge, which is the current language
- `src/web/components/command-palette.css:26` `border-bottom: 1px solid var(--border);` - a filled surface closed by a glass edge, which is the current language
- `src/web/components/command-palette.css:57` `border: 1px solid var(--border);` - a filled surface closed by a glass edge, which is the current language
- `src/web/components/composer.css:15` `border: 1px solid transparent;` - a filled surface closed by a glass edge, which is the current language
- `src/web/components/connect-row.css:11` `border: 1px solid var(--border);` - a filled surface closed by a glass edge, which is the current language
- `src/web/components/desktop-update-toast.css:27` `border: 1px solid var(--border);` - a filled surface closed by a glass edge, which is the current language
- `src/web/components/desktop-update-toast.css:40` `border: 1.5px solid currentColor;` - a filled surface closed by a glass edge, which is the current language
- `src/web/components/editor-formatting.css:26` `border: 1px solid var(--border);` - a filled surface closed by a glass edge, which is the current language
- `src/web/components/editor-formatting.css:64` `border: 1px solid var(--border);` - a filled surface closed by a glass edge, which is the current language
- `src/web/components/editor-formatting.css:109` `border: 1px solid var(--border);` - a filled surface closed by a glass edge, which is the current language
- `src/web/components/emoji-picker.css:7` `border: 1px solid var(--border);` - a filled surface closed by a glass edge, which is the current language
- `src/web/components/feedback-attachments.css:20` `border: 1px solid var(--border);` - a filled surface closed by a glass edge, which is the current language
- `src/web/components/feedback-attachments.css:40` `border: 1px solid var(--border);` - a filled surface closed by a glass edge, which is the current language
- `src/web/components/feedback-attachments.css:59` `border: 1px solid var(--border);` - a filled surface closed by a glass edge, which is the current language
- `src/web/components/feedback-attachments.css:73` `border: 1px solid var(--border);` - a filled surface closed by a glass edge, which is the current language
- `src/web/components/feedback-attachments.css:134` `border: 1px solid var(--border);` - a filled surface closed by a glass edge, which is the current language
- `src/web/components/feedback-attachments.css:188` `border-block: 1px solid var(--border);` - a filled surface closed by a glass edge, which is the current language
- `src/web/components/feedback-attachments.css:247` `border: 1px dashed var(--foreground);` - a filled surface closed by a glass edge, which is the current language
- `src/web/components/feedback-attachments.css:266` `border: 1px solid var(--foreground);` - a filled surface closed by a glass edge, which is the current language
- `src/web/components/feedback-attachments.css:286` `border: 1px solid transparent;` - a filled surface closed by a glass edge, which is the current language
- `src/web/components/feedback-attachments.css:307` `border: 1px solid var(--border);` - a filled surface closed by a glass edge, which is the current language
- `src/web/components/feedback-attachments.css:324` `border: 1px solid var(--border);` - a filled surface closed by a glass edge, which is the current language
- `src/web/components/feedback-diagnostics.css:42` `border: 1px solid var(--border);` - a filled surface closed by a glass edge, which is the current language
- `src/web/components/feedback.css:56` `border: 1px solid var(--border);` - a filled surface closed by a glass edge, which is the current language
- `src/web/components/feedback.css:101` `border: 1px solid var(--input);` - a filled surface closed by a glass edge, which is the current language
- `src/web/components/feedback.css:166` `border: 1px solid var(--border);` - a filled surface closed by a glass edge, which is the current language
- `src/web/components/feedback.css:263` `border: 1px solid var(--hint-border);` - a filled surface closed by a glass edge, which is the current language
- `src/web/components/feedback.css:280` `border-left: 1px solid var(--hint-border);` - a filled surface closed by a glass edge, which is the current language
- `src/web/components/feedback.css:281` `border-top: 1px solid var(--hint-border);` - a filled surface closed by a glass edge, which is the current language
- `src/web/components/integration-card.css:9` `border: 1px solid var(--border);` - a filled surface closed by a glass edge, which is the current language
- `src/web/components/message-actions.css:153` `border: 1px solid var(--border);` - a filled surface closed by a glass edge, which is the current language
- `src/web/components/message-presentation.css:9` `border: 1px solid var(--border);` - a filled surface closed by a glass edge, which is the current language
- `src/web/components/message-presentation.css:60` `border: 1px solid var(--border);` - a filled surface closed by a glass edge, which is the current language
- `src/web/components/message-presentation.css:203` `border-bottom: 1px solid var(--border);` - a filled surface closed by a glass edge, which is the current language
- `src/web/components/message-presentation.css:240` `border: 1px solid var(--border);` - a filled surface closed by a glass edge, which is the current language
- `src/web/components/model-failure.css:11` `border: 1px solid var(--border);` - a filled surface closed by a glass edge, which is the current language
- `src/web/components/model-failure.css:23` `border: 1px solid var(--border);` - a filled surface closed by a glass edge, which is the current language
- `src/web/components/models.css:151` `border-block: 1px solid var(--border);` - a filled surface closed by a glass edge, which is the current language
- `src/web/components/models.css:343` `border-block: 1px solid var(--border);` - a filled surface closed by a glass edge, which is the current language
- `src/web/components/mute-canvas.css:185` `border: 1px solid var(--border);` - a filled surface closed by a glass edge, which is the current language
- `src/web/components/parts-board.css:29` `border: 1px solid var(--border);` - a filled surface closed by a glass edge, which is the current language
- `src/web/components/presentation-booking.css:10` `border: 1px solid var(--border);` - a filled surface closed by a glass edge, which is the current language
- `src/web/components/presentation-booking.css:266` `border: 1px solid var(--border);` - a filled surface closed by a glass edge, which is the current language
- `src/web/components/presentation-cards.css:181` `border: 1px solid var(--border);` - a filled surface closed by a glass edge, which is the current language
- `src/web/components/presentation-cards.css:213` `border: 1px solid var(--border);` - a filled surface closed by a glass edge, which is the current language
- `src/web/components/presentation-cards.css:404` `border: 1px solid var(--border);` - a filled surface closed by a glass edge, which is the current language
- `src/web/components/presentation-cards.css:497` `border: 1.5px solid var(--gray-50);` - a filled surface closed by a glass edge, which is the current language
- `src/web/components/presentation-cards.css:513` `border: 1px solid var(--border);` - a filled surface closed by a glass edge, which is the current language
- `src/web/components/presentation-cards.css:815` `border: 1px solid var(--border);` - a filled surface closed by a glass edge, which is the current language
- `src/web/components/presentation-cards.css:940` `border: 1px solid var(--border);` - a filled surface closed by a glass edge, which is the current language
- `src/web/components/presentation-chart.css:91` `border: 1px solid var(--border);` - a filled surface closed by a glass edge, which is the current language
- `src/web/components/presentation-places.css:41` `border-block: 1px solid var(--border);` - a filled surface closed by a glass edge, which is the current language
- `src/web/components/presentation-places.css:77` `border: 1px solid var(--border);` - a filled surface closed by a glass edge, which is the current language
- `src/web/components/presentation-places.css:92` `border: 1px solid var(--border);` - a filled surface closed by a glass edge, which is the current language
- `src/web/components/presentation-places.css:128` `border-inline-start: 1px solid var(--border);` - a filled surface closed by a glass edge, which is the current language
- `src/web/components/presentation-travel.css:9` `border: 1px solid var(--border);` - a filled surface closed by a glass edge, which is the current language
- `src/web/components/presentation-travel.css:424` `border: 1px solid var(--border);` - a filled surface closed by a glass edge, which is the current language
- `src/web/components/presentation-travel.css:523` `border: 1px solid var(--border);` - a filled surface closed by a glass edge, which is the current language
- `src/web/components/presentation-travel.css:654` `border: 1px solid var(--border);` - a filled surface closed by a glass edge, which is the current language
- `src/web/components/private-entry.css:24` `border-left: 1px solid var(--border);` - a filled surface closed by a glass edge, which is the current language
- `src/web/components/receptionist-demo.css:12` `border: 1px solid var(--border);` - a filled surface closed by a glass edge, which is the current language
- `src/web/components/receptionist-demo.css:92` `border: 1px solid var(--border);` - a filled surface closed by a glass edge, which is the current language
- `src/web/components/receptionist-demo.css:116` `border: 1px solid var(--border);` - a filled surface closed by a glass edge, which is the current language
- `src/web/components/request-panel.css:9` `border: 1px solid var(--border);` - a filled surface closed by a glass edge, which is the current language
- `src/web/components/request-panel.css:94` `border: 1.5px solid var(--border-strong);` - a filled surface closed by a glass edge, which is the current language
- `src/web/components/request-panel.css:151` `border: 1.5px solid var(--hair);` - a filled surface closed by a glass edge, which is the current language
- `src/web/components/request-panel.css:233` `border-left: 1px solid var(--border);` - a filled surface closed by a glass edge, which is the current language
- `src/web/components/request-panel.css:281` `border: 1px solid var(--border-strong);` - a filled surface closed by a glass edge, which is the current language
- `src/web/components/schedule-run.css:34` `border: 1px solid var(--border);` - a filled surface closed by a glass edge, which is the current language
- `src/web/components/search-picker.css:79` `border: 1px solid var(--input);` - a filled surface closed by a glass edge, which is the current language
- `src/web/components/settings-rows.css:348` `border: 1px solid var(--border);` - a filled surface closed by a glass edge, which is the current language
- `src/web/components/survey-card.css:9` `border: 1px solid var(--border);` - a filled surface closed by a glass edge, which is the current language
- `src/web/components/telegram-setup.css:98` `border: 1px solid var(--border);` - a filled surface closed by a glass edge, which is the current language
- `src/web/components/telegram-setup.css:149` `border: 1px solid var(--border);` - a filled surface closed by a glass edge, which is the current language
- `src/web/components/time-picker.css:31` `border: 1px solid var(--input);` - a filled surface closed by a glass edge, which is the current language
- `src/web/components/trace-drawer.css:268` `border-left: 1px solid var(--border);` - a filled surface closed by a glass edge, which is the current language
- `src/web/components/vault-details.css:73` `border: 1px solid var(--border);` - a filled surface closed by a glass edge, which is the current language
- `src/web/components/vault-details.css:337` `border-left: 1px solid var(--border);` - a filled surface closed by a glass edge, which is the current language
- `src/web/components/whatsapp-setup.css:285` `border: 1px solid var(--border);` - a filled surface closed by a glass edge, which is the current language
- `src/web/components/widen-request.css:5` `border: 1px solid var(--border);` - a filled surface closed by a glass edge, which is the current language
- `src/web/components/work-panel.css:17` `border: 1px solid var(--border);` - a filled surface closed by a glass edge, which is the current language
- `src/web/components/work-panel.css:52` `border: 1px solid var(--border);` - a filled surface closed by a glass edge, which is the current language
- `src/web/design/mute-chat.css:258` `border: 1px solid rgba(255, 255, 255, 0.1);` - a filled surface closed by a glass edge, which is the current language
- `src/web/design/mute-chat.css:277` `border-bottom: 1px solid rgba(255, 255, 255, 0.12);` - a filled surface closed by a glass edge, which is the current language
- `src/web/design/mute-chat.css:463` `border: 1px solid rgba(245, 247, 250, 0.16);` - a filled surface closed by a glass edge, which is the current language
- `src/web/design/mute-chat.css:551` `border: 1px solid rgba(59, 130, 246, 0.35);` - a filled surface closed by a glass edge, which is the current language
- `src/web/design/mute-chat.css:579` `border: 1px solid rgba(245, 247, 250, 0.14);` - a filled surface closed by a glass edge, which is the current language
- `src/web/design/mute-chat.css:657` `border: 1px solid rgba(59, 130, 246, 0.45);` - a filled surface closed by a glass edge, which is the current language
- `src/web/design/mute-chat.css:692` `border: 1px solid transparent;` - a filled surface closed by a glass edge, which is the current language
- `src/web/design/mute-chat.css:846` `border: 1px solid rgba(255, 255, 255, 0.14);` - a filled surface closed by a glass edge, which is the current language
- `src/web/design/mute-chat.css:870` `border: 1px solid rgba(255, 255, 255, 0.12);` - a filled surface closed by a glass edge, which is the current language
- `src/web/design/mute-chat.css:905` `border: 1px solid rgba(255, 255, 255, 0.13);` - a filled surface closed by a glass edge, which is the current language
- `src/web/design/mute-chat.css:955` `border: 1px solid rgba(255, 255, 255, 0.16);` - a filled surface closed by a glass edge, which is the current language
- `src/web/design/mute-chat.css:973` `border: 1px solid rgba(255, 255, 255, 0.12);` - a filled surface closed by a glass edge, which is the current language
- `src/web/design/mute-chat.css:983` `border: 1px solid rgba(255, 255, 255, 0.1);` - a filled surface closed by a glass edge, which is the current language
- `src/web/design/mute-chat.css:1030` `border: 1px solid rgba(255, 255, 255, 0.12);` - a filled surface closed by a glass edge, which is the current language
- `src/web/design/mute-chat.css:1039` `border: 1px solid rgba(255, 255, 255, 0.14);` - a filled surface closed by a glass edge, which is the current language
- `src/web/design/mute-chat.css:1056` `border: 1px solid rgba(255, 255, 255, 0.11);` - a filled surface closed by a glass edge, which is the current language
- `src/web/design/mute-chat.css:1080` `border: 1px solid rgba(255, 255, 255, 0.12);` - a filled surface closed by a glass edge, which is the current language
- `src/web/design/mute-chat.css:1159` `border: 1px solid rgba(255, 255, 255, 0.6);` - a filled surface closed by a glass edge, which is the current language
- `src/web/design/mute-chat.css:1202` `border: 1px solid #c3c9d8;` - a filled surface closed by a glass edge, which is the current language
- `src/web/design/mute-chat.css:1275` `border: 1px solid rgba(var(--hue-rgb), 0.5);` - a filled surface closed by a glass edge, which is the current language
- `src/web/design/mute-chat.css:1303` `border: 1px solid rgba(255, 255, 255, 0.14);` - a filled surface closed by a glass edge, which is the current language
- `src/web/design/mute-chat.css:1346` `border: 1px solid rgba(255, 255, 255, 0.1);` - a filled surface closed by a glass edge, which is the current language
- `src/web/design/mute-chat.css:1364` `border: 1px solid rgba(76, 184, 106, 0.55);` - a filled surface closed by a glass edge, which is the current language
- `src/web/design/mute-chat.css:1388` `border: 1px solid rgba(255, 255, 255, 0.07);` - a filled surface closed by a glass edge, which is the current language
- `src/web/design/mute-chat.css:1419` `border: 1px dashed rgba(255, 255, 255, 0.14);` - a filled surface closed by a glass edge, which is the current language
- `src/web/design/mute-chat.css:1432` `border: 1px solid rgba(255, 255, 255, 0.12);` - a filled surface closed by a glass edge, which is the current language
- `src/web/design/mute-chat.css:1527` `border: 1px solid rgba(255, 255, 255, 0.13);` - a filled surface closed by a glass edge, which is the current language
- `src/web/design/mute-chat.css:1583` `border: 1px solid rgba(120, 200, 150, 0.2);` - a filled surface closed by a glass edge, which is the current language
- `src/web/design/mute-chat.css:1590` `border: 1px solid rgba(120, 170, 255, 0.16);` - a filled surface closed by a glass edge, which is the current language
- `src/web/design/mute-chat.css:1630` `border: 1px solid rgba(190, 160, 255, 0.32);` - a filled surface closed by a glass edge, which is the current language
- `src/web/design/mute-chat.css:1645` `border: 1px solid rgba(255, 255, 255, 0.08);` - a filled surface closed by a glass edge, which is the current language
- `src/web/design/mute-chat.css:1687` `border: 1px solid currentColor;` - a filled surface closed by a glass edge, which is the current language
- `src/web/design/mute-chat.css:1757` `border: 1px solid rgba(255, 255, 255, 0.12);` - a filled surface closed by a glass edge, which is the current language
- `src/web/design/onboarding.css:20` `border: 1px solid rgba(255, 255, 255, 0.1);` - a filled surface closed by a glass edge, which is the current language
- `src/web/design/onboarding.css:37` `border-bottom: 1px solid var(--mute-line);` - a filled surface closed by a glass edge, which is the current language
- `src/web/design/onboarding.css:134` `border-top: 1px solid var(--mute-line);` - a filled surface closed by a glass edge, which is the current language
- `src/web/design/room.css:543` `border-right: 1px solid rgba(255, 255, 255, 0.06);` - a filled surface closed by a glass edge, which is the current language
- `src/web/design/room.css:1104` `border: 1px solid rgba(255, 255, 255, 0.11);` - a filled surface closed by a glass edge, which is the current language
- `src/web/design/room.css:1117` `border: 1px solid rgba(255, 255, 255, 0.11);` - a filled surface closed by a glass edge, which is the current language
- `src/web/design/room.css:1139` `border: 1.5px solid rgba(255, 255, 255, 0.28);` - a filled surface closed by a glass edge, which is the current language
- `src/web/design/room.css:1181` `border: 1px solid rgba(255, 255, 255, 0.11);` - a filled surface closed by a glass edge, which is the current language
- `src/web/design/room.css:1189` `border: 1px solid rgba(255, 255, 255, 0.11);` - a filled surface closed by a glass edge, which is the current language
- `src/web/design/room.css:1198` `border: 1px solid rgba(255, 255, 255, 0.11);` - a filled surface closed by a glass edge, which is the current language
- `src/web/design/room.css:1218` `border: 1px solid rgba(255, 255, 255, 0.12);` - a filled surface closed by a glass edge, which is the current language
- `src/web/design/room.css:1300` `border: 1px solid rgba(255, 255, 255, 0.14);` - a filled surface closed by a glass edge, which is the current language
- `src/web/design/room.css:1318` `border: 1px solid rgba(255, 255, 255, 0.26);` - a filled surface closed by a glass edge, which is the current language
- `src/web/design/room.css:1375` `border: 1px solid rgba(120, 200, 150, 0.2);` - a filled surface closed by a glass edge, which is the current language
- `src/web/design/room.css:1381` `border: 1px solid rgba(120, 170, 255, 0.16);` - a filled surface closed by a glass edge, which is the current language
- `src/web/design/settings-panel.css:59` `border: 1px solid rgba(255, 255, 255, 0.55);` - a filled surface closed by a glass edge, which is the current language
- `src/web/design/settings-panel.css:101` `border: 1px solid transparent;` - a filled surface closed by a glass edge, which is the current language
- `src/web/design/settings-panel.css:165` `border: 1px solid rgba(var(--hue-rgb, 139, 107, 240), 0.5);` - a filled surface closed by a glass edge, which is the current language
- `src/web/design/settings-panel.css:184` `border: 1px solid rgba(255, 255, 255, 0.12);` - a filled surface closed by a glass edge, which is the current language
- `src/web/design/vault-page.css:13` `border: 1px solid rgba(255, 255, 255, 0.1);` - a filled surface closed by a glass edge, which is the current language
- `src/web/design/vault-page.css:58` `border: 1px solid rgba(255, 255, 255, 0.1);` - a filled surface closed by a glass edge, which is the current language
- `src/web/design/vault-page.css:78` `border: 1px solid rgba(255, 255, 255, 0.1);` - a filled surface closed by a glass edge, which is the current language
- `src/web/design/vault-page.css:102` `border: 1px solid rgba(255, 255, 255, 0.1);` - a filled surface closed by a glass edge, which is the current language
- `src/web/design/vault-page.css:109` `border: 1px solid rgba(255, 255, 255, 0.1);` - a filled surface closed by a glass edge, which is the current language
- `src/web/design/vault-page.css:118` `border: 1px solid rgba(255, 255, 255, 0.1);` - a filled surface closed by a glass edge, which is the current language
- `src/web/design/vault-page.css:137` `border: 1px solid rgba(255, 255, 255, 0.16);` - a filled surface closed by a glass edge, which is the current language
- `src/web/design/vault-page.css:207` `border: 1px solid rgba(255, 255, 255, 0.14);` - a filled surface closed by a glass edge, which is the current language
- `src/web/design/workspace-desktop.css:78` `border: 1px solid rgba(255, 255, 255, 0.14);` - a filled surface closed by a glass edge, which is the current language
- `src/web/design/workspace-desktop.css:119` `border: 1px solid rgba(255, 255, 255, 0.12);` - a filled surface closed by a glass edge, which is the current language
- `src/web/design/workspace-desktop.css:206` `border: 1px solid rgba(255, 255, 255, 0.14);` - a filled surface closed by a glass edge, which is the current language
- `src/web/design/workspace-desktop.css:349` `border: 1px solid rgba(76, 184, 106, 0.5);` - a filled surface closed by a glass edge, which is the current language
- `src/web/design/workspace-desktop.css:375` `border: 1px solid rgba(255, 255, 255, 0.09);` - a filled surface closed by a glass edge, which is the current language
- `src/web/design/workspace-desktop.css:469` `border: 1px solid rgba(76, 184, 106, 0.5);` - a filled surface closed by a glass edge, which is the current language
- `src/web/design/workspace-desktop.css:499` `border: 1px solid rgba(255, 255, 255, 0.08);` - a filled surface closed by a glass edge, which is the current language
- `src/web/design/workspace-desktop.css:606` `border: 1px dashed rgba(255, 255, 255, 0.18);` - a filled surface closed by a glass edge, which is the current language
- `src/web/design/workspace-desktop.css:637` `border: 1px solid rgba(255, 255, 255, 0.09);` - a filled surface closed by a glass edge, which is the current language
- `src/web/design/workspace-desktop.css:668` `border: 1px solid rgba(255, 255, 255, 0.07);` - a filled surface closed by a glass edge, which is the current language
- `src/web/pages/browser.css:16` `border: 1px solid var(--border);` - a filled surface closed by a glass edge, which is the current language
- `src/web/pages/channels.css:31` `border: 1px solid var(--border);` - a filled surface closed by a glass edge, which is the current language
- `src/web/pages/channels.css:56` `border: 1px solid var(--input-hover);` - a filled surface closed by a glass edge, which is the current language
- `src/web/pages/chat.css:414` `border: 1px solid var(--border);` - a filled surface closed by a glass edge, which is the current language
- `src/web/pages/chat.css:915` `border: 1px solid var(--border);` - a filled surface closed by a glass edge, which is the current language
- `src/web/pages/chat.css:1295` `border: 1px solid var(--border);` - a filled surface closed by a glass edge, which is the current language
- `src/web/pages/chat.css:1360` `border: 1px solid var(--border);` - a filled surface closed by a glass edge, which is the current language
- `src/web/pages/chat.css:1439` `border: 1.5px solid var(--hair);` - a filled surface closed by a glass edge, which is the current language
- `src/web/pages/chat.css:1525` `border: 1px solid var(--border);` - a filled surface closed by a glass edge, which is the current language
- `src/web/pages/chat.css:1563` `border: 1px solid var(--border);` - a filled surface closed by a glass edge, which is the current language
- `src/web/pages/chat.css:1581` `border-left: 1px solid var(--border);` - a filled surface closed by a glass edge, which is the current language
- `src/web/pages/memory.css:166` `border: 1px solid var(--border);` - a filled surface closed by a glass edge, which is the current language
- `src/web/pages/memory.css:353` `border: 1px solid var(--border);` - a filled surface closed by a glass edge, which is the current language
- `src/web/pages/onboarding/steps/notifications.css:10` `border: 1px solid var(--border);` - a filled surface closed by a glass edge, which is the current language
- `src/web/pages/onboarding/steps/task.css:18` `border: 1px solid var(--border);` - a filled surface closed by a glass edge, which is the current language
- `src/web/pages/onboarding/steps/task.css:48` `border: 1.5px solid var(--input-hover);` - a filled surface closed by a glass edge, which is the current language
- `src/web/pages/onboarding/steps/task.css:63` `border: 1px solid var(--accent-border);` - a filled surface closed by a glass edge, which is the current language
- `src/web/pages/onboarding/steps/welcome.css:69` `border: 1px solid rgba(255, 255, 255, 0.13);` - a filled surface closed by a glass edge, which is the current language
- `src/web/pages/onboarding/steps/welcome.css:192` `border: 1px solid rgba(255, 255, 255, 0.11);` - a filled surface closed by a glass edge, which is the current language
- `src/web/pages/secondary-pages.css:66` `border: 1px solid var(--border);` - a filled surface closed by a glass edge, which is the current language
- `src/web/pages/secondary-pages.css:223` `border: 1px solid var(--border);` - a filled surface closed by a glass edge, which is the current language
- `src/web/pages/secondary-pages.css:272` `border: 1px solid var(--border);` - a filled surface closed by a glass edge, which is the current language
- `src/web/pages/secondary-pages.css:326` `border: 1px solid var(--border);` - a filled surface closed by a glass edge, which is the current language
- `src/web/pages/tasks.css:62` `border: 1px solid var(--border);` - a filled surface closed by a glass edge, which is the current language
- `src/web/pages/tasks.css:556` `border: 1px solid var(--border);` - a filled surface closed by a glass edge, which is the current language
- `src/web/pages/tasks.css:593` `border-block-start: 1px solid var(--border);` - a filled surface closed by a glass edge, which is the current language
- `src/web/pages/templates.css:31` `border: 1px solid var(--border);` - a filled surface closed by a glass edge, which is the current language
- `src/web/pages/usage.css:198` `border-left: 1px solid var(--border);` - a filled surface closed by a glass edge, which is the current language
- `src/web/styles.css:305` `border: 1px solid var(--border);` - a filled surface closed by a glass edge, which is the current language
- `src/web/styles.css:420` `border: 1px solid var(--border);` - a filled surface closed by a glass edge, which is the current language
- `src/web/styles.css:425` `border: 1px solid var(--border);` - a filled surface closed by a glass edge, which is the current language
- `src/web/styles.css:812` `border: 1px solid var(--border);` - a filled surface closed by a glass edge, which is the current language
- `src/web/styles.css:1076` `border: 1px solid var(--border);` - a filled surface closed by a glass edge, which is the current language
- `src/web/styles.css:1106` `border: 1px solid var(--border);` - a filled surface closed by a glass edge, which is the current language
- `src/web/styles.css:1132` `border: 1px solid var(--border);` - a filled surface closed by a glass edge, which is the current language
- `src/web/styles.css:1163` `border: 1px solid var(--border);` - a filled surface closed by a glass edge, which is the current language
- `src/web/styles.css:1178` `border-top: 1px solid var(--border);` - a filled surface closed by a glass edge, which is the current language
- `src/web/styles.css:1263` `border-left: 1px solid var(--border);` - a filled surface closed by a glass edge, which is the current language
- `src/web/styles.css:1287` `border-left: 1px solid var(--border);` - a filled surface closed by a glass edge, which is the current language
- `src/web/styles.css:1364` `border: 1px solid var(--border);` - a filled surface closed by a glass edge, which is the current language
- `src/web/styles.css:1630` `border: 1px solid var(--border);` - a filled surface closed by a glass edge, which is the current language
- `src/web/styles.css:2075` `border: 1px solid var(--border);` - a filled surface closed by a glass edge, which is the current language
- `src/web/styles.css:2202` `border-right: 1px solid var(--hairline);` - a filled surface closed by a glass edge, which is the current language

## Kept, with a reason (7)

- `src/web/components/presentation-places.css:217` `border-top: 1px solid var(--border);` - the edge two panes swap when they stack, declared as border-inline-start: 0 beside it
- `src/web/components/tabs.css:61` `border-bottom: 1px solid var(--border);` - the track an active tab's indicator sits on, not a rule between rows
- `src/web/components/trace-drawer.css:68` `border-bottom: 1px solid var(--border);` - the same track, under the trace drawer's tabs
- `src/web/design/onboarding.css:168` `border-top: 1px solid var(--mute-line);` - the window's foot: the bar that closes the sheet, drawn as its glass edge
- `src/web/design/vault-page.css:29` `border-bottom: 1px solid var(--mute-line);` - the window's own title bar, closed by its glass edge
- `src/web/design/vault-page.css:235` `border-bottom: 1px solid var(--mute-line);` - the hero is a filled surface; this is its edge, not a rule between two rows
- `src/web/design/workspace-desktop.css:457` `border-top: 1px solid var(--mute-line);` - the foot of a window, the same bar as every other window's

## Amber: not in this list, and why

The amber is not the old design. It is the current one: `room.css:1041` says "on the room the
primary action is the amber, everywhere", and `workspace-desktop.css:3` says the state colours
are the sheet's, where amber wants you and green is done. Sweeping it would delete the
needs-you state. The scan skips the design layer for that reason and counts a warm value
anywhere else as the previous generation.
