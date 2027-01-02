# Old design inventory

Every surface in the app that still belongs to the previous design, one line each, with the
file and what makes it old. The number below is the count, and it only goes down. It is
written by the same scan that fails a pull request, so the number here and the number in CI
cannot disagree: `node scripts/check-old-design.mjs --inventory`.

**Count: 26**

## Rules between rows (22)

- `src/web/components/account-settings.css:229` `border-bottom: 1px solid var(--border);` - a rule where the language puts space between rows
- `src/web/components/account-settings.css:570` `border-top: 1px solid var(--border);` - a rule where the language puts space between rows
- `src/web/components/account-settings.css:625` `border-bottom: 1px solid var(--border);` - a rule where the language puts space between rows
- `src/web/components/account-settings.css:945` `border-bottom: 1px solid var(--border);` - a rule where the language puts space between rows
- `src/web/components/action-card.css:388` `border-bottom: 1px solid var(--surface-subtle);` - a rule where the language puts space between rows
- `src/web/components/app-account-manager.css:39` `border-top: 1px solid var(--border);` - a rule where the language puts space between rows
- `src/web/components/attachment-card.css:430` `border-top: 1px solid var(--border);` - a rule where the language puts space between rows
- `src/web/components/emoji-picker.css:122` `border-bottom: 1px solid var(--border);` - a rule where the language puts space between rows
- `src/web/components/feedback-diagnostics.css:91` `border-top: 1px solid var(--border);` - a rule where the language puts space between rows
- `src/web/components/message-presentation.css:112` `border-top: 1px solid var(--border);` - a rule where the language puts space between rows
- `src/web/components/models.css:75` `border-top: 1px solid var(--border);` - a rule where the language puts space between rows
- `src/web/components/models.css:203` `border-top: 1px solid var(--border);` - a rule where the language puts space between rows
- `src/web/components/mute-canvas.css:228` `border-bottom: 1px solid var(--border);` - a rule where the language puts space between rows
- `src/web/components/presentation-cards.css:43` `border-top: 1px solid var(--border);` - a rule where the language puts space between rows
- `src/web/components/presentation-cards.css:350` `border-top: 1px solid var(--border);` - a rule where the language puts space between rows
- `src/web/components/presentation-cards.css:1034` `border-top: 1px solid var(--border);` - a rule where the language puts space between rows
- `src/web/components/presentation-travel.css:442` `border-top: 1px solid var(--border);` - a rule where the language puts space between rows
- `src/web/components/trace-drawer.css:215` `border-top: 1px solid var(--border);` - a rule where the language puts space between rows
- `src/web/components/trace-drawer.css:304` `border-top: 1px solid var(--border);` - a rule where the language puts space between rows
- `src/web/components/vault-details.css:198` `border-top: 1px solid var(--border);` - a rule where the language puts space between rows
- `src/web/design/vault-page.css:114` `border-top: 1px solid var(--mute-line);` - a rule where the language puts space between rows
- `src/web/styles.css:2043` `border-top: 1px solid var(--border);` - a rule where the language puts space between rows

## Outlined pills (3)

- `src/web/components/action-card.css:196` `border-radius: 999px;` - a pill drawn by its outline rather than filled
- `src/web/components/receptionist-demo.css:93` `border-radius: 999px;` - a pill drawn by its outline rather than filled
- `src/web/pages/chat.css:1564` `border-radius: 999px;` - a pill drawn by its outline rather than filled

## Warm values outside the design layer (1)

- `src/web/components/account-settings.css:164` `border: 2px solid var(--warning, #c2410c);` - a warm accent outside the one accent and one green

## Surface edges kept on purpose (238)

- `src/web/components/account-settings.css:20` `border-right: 1px solid color-mix(in srgb, var(--border) 65%, transparent);` - a filled surface closed by a glass edge, which is the current language
- `src/web/components/account-settings.css:102` `border: 1px solid var(--border);` - a filled surface closed by a glass edge, which is the current language
- `src/web/components/account-settings.css:399` `border: 1px solid var(--border);` - a filled surface closed by a glass edge, which is the current language
- `src/web/components/account-settings.css:439` `border: 1px solid var(--gray-25);` - a filled surface closed by a glass edge, which is the current language
- `src/web/components/account-settings.css:498` `border: 1px solid #ddd;` - a filled surface closed by a glass edge, which is the current language
- `src/web/components/account-settings.css:530` `border-top: 1px solid var(--border);` - a filled surface closed by a glass edge, which is the current language
- `src/web/components/account-settings.css:1139` `border: 1px solid var(--border);` - a filled surface closed by a glass edge, which is the current language
- `src/web/components/action-card.css:8` `border: 1px solid var(--border);` - a filled surface closed by a glass edge, which is the current language
- `src/web/components/action-card.css:151` `border: 1px solid var(--border);` - a filled surface closed by a glass edge, which is the current language
- `src/web/components/action-card.css:195` `border: 1px solid var(--border);` - a filled surface closed by a glass edge, which is the current language
- `src/web/components/action-card.css:243` `border-top: 1px solid var(--border);` - a filled surface closed by a glass edge, which is the current language
- `src/web/components/action-card.css:322` `border: 1px dashed var(--input);` - a filled surface closed by a glass edge, which is the current language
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
- `src/web/components/feedback-diagnostics.css:180` `border-top: 1px solid var(--border);` - a filled surface closed by a glass edge, which is the current language
- `src/web/components/feedback.css:56` `border: 1px solid var(--border);` - a filled surface closed by a glass edge, which is the current language
- `src/web/components/feedback.css:75` `border-top: 1px solid var(--border);` - a filled surface closed by a glass edge, which is the current language
- `src/web/components/feedback.css:102` `border: 1px solid var(--input);` - a filled surface closed by a glass edge, which is the current language
- `src/web/components/feedback.css:167` `border: 1px solid var(--border);` - a filled surface closed by a glass edge, which is the current language
- `src/web/components/feedback.css:264` `border: 1px solid var(--hint-border);` - a filled surface closed by a glass edge, which is the current language
- `src/web/components/feedback.css:281` `border-left: 1px solid var(--hint-border);` - a filled surface closed by a glass edge, which is the current language
- `src/web/components/feedback.css:282` `border-top: 1px solid var(--hint-border);` - a filled surface closed by a glass edge, which is the current language
- `src/web/components/integration-card.css:9` `border: 1px solid var(--border);` - a filled surface closed by a glass edge, which is the current language
- `src/web/components/message-actions.css:153` `border: 1px solid var(--border);` - a filled surface closed by a glass edge, which is the current language
- `src/web/components/message-presentation.css:9` `border: 1px solid var(--border);` - a filled surface closed by a glass edge, which is the current language
- `src/web/components/message-presentation.css:60` `border: 1px solid var(--border);` - a filled surface closed by a glass edge, which is the current language
- `src/web/components/message-presentation.css:204` `border-bottom: 1px solid var(--border);` - a filled surface closed by a glass edge, which is the current language
- `src/web/components/message-presentation.css:241` `border: 1px solid var(--border);` - a filled surface closed by a glass edge, which is the current language
- `src/web/components/model-failure.css:11` `border: 1px solid var(--border);` - a filled surface closed by a glass edge, which is the current language
- `src/web/components/model-failure.css:23` `border: 1px solid var(--border);` - a filled surface closed by a glass edge, which is the current language
- `src/web/components/models.css:151` `border-block: 1px solid var(--border);` - a filled surface closed by a glass edge, which is the current language
- `src/web/components/models.css:343` `border-block: 1px solid var(--border);` - a filled surface closed by a glass edge, which is the current language
- `src/web/components/mute-canvas.css:185` `border: 1px solid var(--border);` - a filled surface closed by a glass edge, which is the current language
- `src/web/components/parts-board.css:29` `border: 1px solid var(--border);` - a filled surface closed by a glass edge, which is the current language
- `src/web/components/presentation-booking.css:10` `border: 1px solid var(--border);` - a filled surface closed by a glass edge, which is the current language
- `src/web/components/presentation-booking.css:265` `border: 1px solid var(--border);` - a filled surface closed by a glass edge, which is the current language
- `src/web/components/presentation-cards.css:74` `border: 1px solid var(--border);` - a filled surface closed by a glass edge, which is the current language
- `src/web/components/presentation-cards.css:182` `border: 1px solid var(--border);` - a filled surface closed by a glass edge, which is the current language
- `src/web/components/presentation-cards.css:206` `border-bottom: 1px solid var(--border);` - a filled surface closed by a glass edge, which is the current language
- `src/web/components/presentation-cards.css:215` `border: 1px solid var(--border);` - a filled surface closed by a glass edge, which is the current language
- `src/web/components/presentation-cards.css:406` `border: 1px solid var(--border);` - a filled surface closed by a glass edge, which is the current language
- `src/web/components/presentation-cards.css:499` `border: 1.5px solid var(--gray-50);` - a filled surface closed by a glass edge, which is the current language
- `src/web/components/presentation-cards.css:515` `border: 1px solid var(--border);` - a filled surface closed by a glass edge, which is the current language
- `src/web/components/presentation-cards.css:817` `border: 1px solid var(--border);` - a filled surface closed by a glass edge, which is the current language
- `src/web/components/presentation-cards.css:942` `border: 1px solid var(--border);` - a filled surface closed by a glass edge, which is the current language
- `src/web/components/presentation-chart.css:91` `border: 1px solid var(--border);` - a filled surface closed by a glass edge, which is the current language
- `src/web/components/presentation-places.css:41` `border-block: 1px solid var(--border);` - a filled surface closed by a glass edge, which is the current language
- `src/web/components/presentation-places.css:77` `border: 1px solid var(--border);` - a filled surface closed by a glass edge, which is the current language
- `src/web/components/presentation-places.css:92` `border: 1px solid var(--border);` - a filled surface closed by a glass edge, which is the current language
- `src/web/components/presentation-places.css:128` `border-inline-start: 1px solid var(--border);` - a filled surface closed by a glass edge, which is the current language
- `src/web/components/presentation-places.css:217` `border-top: 1px solid var(--border);` - a filled surface closed by a glass edge, which is the current language
- `src/web/components/presentation-travel.css:9` `border: 1px solid var(--border);` - a filled surface closed by a glass edge, which is the current language
- `src/web/components/presentation-travel.css:422` `border: 1px solid var(--border);` - a filled surface closed by a glass edge, which is the current language
- `src/web/components/presentation-travel.css:521` `border: 1px solid var(--border);` - a filled surface closed by a glass edge, which is the current language
- `src/web/components/presentation-travel.css:598` `border-top: 1px solid var(--border);` - a filled surface closed by a glass edge, which is the current language
- `src/web/components/presentation-travel.css:652` `border: 1px solid var(--border);` - a filled surface closed by a glass edge, which is the current language
- `src/web/components/private-entry.css:24` `border-left: 1px solid var(--border);` - a filled surface closed by a glass edge, which is the current language
- `src/web/components/receptionist-demo.css:12` `border: 1px solid var(--border);` - a filled surface closed by a glass edge, which is the current language
- `src/web/components/receptionist-demo.css:92` `border: 1px solid var(--border);` - a filled surface closed by a glass edge, which is the current language
- `src/web/components/receptionist-demo.css:116` `border: 1px solid var(--border);` - a filled surface closed by a glass edge, which is the current language
- `src/web/components/request-panel.css:9` `border: 1px solid var(--border);` - a filled surface closed by a glass edge, which is the current language
- `src/web/components/request-panel.css:94` `border: 1.5px solid var(--border-strong);` - a filled surface closed by a glass edge, which is the current language
- `src/web/components/request-panel.css:151` `border: 1.5px solid var(--hair);` - a filled surface closed by a glass edge, which is the current language
- `src/web/components/request-panel.css:233` `border-left: 1px solid var(--border);` - a filled surface closed by a glass edge, which is the current language
- `src/web/components/request-panel.css:241` `border-top: 1px solid var(--border);` - a filled surface closed by a glass edge, which is the current language
- `src/web/components/request-panel.css:269` `border-top: 1px solid var(--border);` - a filled surface closed by a glass edge, which is the current language
- `src/web/components/request-panel.css:283` `border: 1px solid var(--border-strong);` - a filled surface closed by a glass edge, which is the current language
- `src/web/components/schedule-run.css:34` `border: 1px solid var(--border);` - a filled surface closed by a glass edge, which is the current language
- `src/web/components/search-picker.css:79` `border: 1px solid var(--input);` - a filled surface closed by a glass edge, which is the current language
- `src/web/components/survey-card.css:9` `border: 1px solid var(--border);` - a filled surface closed by a glass edge, which is the current language
- `src/web/components/tabs.css:61` `border-bottom: 1px solid var(--border);` - a filled surface closed by a glass edge, which is the current language
- `src/web/components/telegram-setup.css:98` `border: 1px solid var(--border);` - a filled surface closed by a glass edge, which is the current language
- `src/web/components/telegram-setup.css:149` `border: 1px solid var(--border);` - a filled surface closed by a glass edge, which is the current language
- `src/web/components/time-picker.css:31` `border: 1px solid var(--input);` - a filled surface closed by a glass edge, which is the current language
- `src/web/components/trace-drawer.css:68` `border-bottom: 1px solid var(--border);` - a filled surface closed by a glass edge, which is the current language
- `src/web/components/trace-drawer.css:269` `border-left: 1px solid var(--border);` - a filled surface closed by a glass edge, which is the current language
- `src/web/components/vault-details.css:73` `border: 1px solid var(--border);` - a filled surface closed by a glass edge, which is the current language
- `src/web/components/vault-details.css:337` `border-left: 1px solid var(--border);` - a filled surface closed by a glass edge, which is the current language
- `src/web/components/whatsapp-setup.css:265` `border-top: 1px solid var(--border);` - a filled surface closed by a glass edge, which is the current language
- `src/web/components/whatsapp-setup.css:286` `border: 1px solid var(--border);` - a filled surface closed by a glass edge, which is the current language
- `src/web/components/work-panel.css:17` `border: 1px solid var(--border);` - a filled surface closed by a glass edge, which is the current language
- `src/web/components/work-panel.css:52` `border: 1px solid var(--border);` - a filled surface closed by a glass edge, which is the current language
- `src/web/design/mute-chat.css:254` `border: 1px solid rgba(255, 255, 255, 0.1);` - a filled surface closed by a glass edge, which is the current language
- `src/web/design/mute-chat.css:273` `border-bottom: 1px solid rgba(255, 255, 255, 0.12);` - a filled surface closed by a glass edge, which is the current language
- `src/web/design/mute-chat.css:459` `border: 1px solid rgba(245, 247, 250, 0.16);` - a filled surface closed by a glass edge, which is the current language
- `src/web/design/mute-chat.css:547` `border: 1px solid rgba(59, 130, 246, 0.35);` - a filled surface closed by a glass edge, which is the current language
- `src/web/design/mute-chat.css:575` `border: 1px solid rgba(245, 247, 250, 0.14);` - a filled surface closed by a glass edge, which is the current language
- `src/web/design/mute-chat.css:653` `border: 1px solid rgba(59, 130, 246, 0.45);` - a filled surface closed by a glass edge, which is the current language
- `src/web/design/mute-chat.css:688` `border: 1px solid transparent;` - a filled surface closed by a glass edge, which is the current language
- `src/web/design/mute-chat.css:842` `border: 1px solid rgba(255, 255, 255, 0.14);` - a filled surface closed by a glass edge, which is the current language
- `src/web/design/mute-chat.css:866` `border: 1px solid rgba(255, 255, 255, 0.12);` - a filled surface closed by a glass edge, which is the current language
- `src/web/design/mute-chat.css:901` `border: 1px solid rgba(255, 255, 255, 0.13);` - a filled surface closed by a glass edge, which is the current language
- `src/web/design/mute-chat.css:951` `border: 1px solid rgba(255, 255, 255, 0.16);` - a filled surface closed by a glass edge, which is the current language
- `src/web/design/mute-chat.css:969` `border: 1px solid rgba(255, 255, 255, 0.12);` - a filled surface closed by a glass edge, which is the current language
- `src/web/design/mute-chat.css:979` `border: 1px solid rgba(255, 255, 255, 0.1);` - a filled surface closed by a glass edge, which is the current language
- `src/web/design/mute-chat.css:1026` `border: 1px solid rgba(255, 255, 255, 0.12);` - a filled surface closed by a glass edge, which is the current language
- `src/web/design/mute-chat.css:1035` `border: 1px solid rgba(255, 255, 255, 0.14);` - a filled surface closed by a glass edge, which is the current language
- `src/web/design/mute-chat.css:1052` `border: 1px solid rgba(255, 255, 255, 0.11);` - a filled surface closed by a glass edge, which is the current language
- `src/web/design/mute-chat.css:1076` `border: 1px solid rgba(255, 255, 255, 0.12);` - a filled surface closed by a glass edge, which is the current language
- `src/web/design/mute-chat.css:1155` `border: 1px solid rgba(255, 255, 255, 0.6);` - a filled surface closed by a glass edge, which is the current language
- `src/web/design/mute-chat.css:1198` `border: 1px solid #c3c9d8;` - a filled surface closed by a glass edge, which is the current language
- `src/web/design/mute-chat.css:1271` `border: 1px solid rgba(var(--hue-rgb), 0.5);` - a filled surface closed by a glass edge, which is the current language
- `src/web/design/mute-chat.css:1299` `border: 1px solid rgba(255, 255, 255, 0.14);` - a filled surface closed by a glass edge, which is the current language
- `src/web/design/mute-chat.css:1342` `border: 1px solid rgba(255, 255, 255, 0.1);` - a filled surface closed by a glass edge, which is the current language
- `src/web/design/mute-chat.css:1360` `border: 1px solid rgba(76, 184, 106, 0.55);` - a filled surface closed by a glass edge, which is the current language
- `src/web/design/mute-chat.css:1384` `border: 1px solid rgba(255, 255, 255, 0.07);` - a filled surface closed by a glass edge, which is the current language
- `src/web/design/mute-chat.css:1415` `border: 1px dashed rgba(255, 255, 255, 0.14);` - a filled surface closed by a glass edge, which is the current language
- `src/web/design/mute-chat.css:1428` `border: 1px solid rgba(255, 255, 255, 0.12);` - a filled surface closed by a glass edge, which is the current language
- `src/web/design/mute-chat.css:1523` `border: 1px solid rgba(255, 255, 255, 0.13);` - a filled surface closed by a glass edge, which is the current language
- `src/web/design/mute-chat.css:1579` `border: 1px solid rgba(120, 200, 150, 0.2);` - a filled surface closed by a glass edge, which is the current language
- `src/web/design/mute-chat.css:1586` `border: 1px solid rgba(120, 170, 255, 0.16);` - a filled surface closed by a glass edge, which is the current language
- `src/web/design/mute-chat.css:1626` `border: 1px solid rgba(190, 160, 255, 0.32);` - a filled surface closed by a glass edge, which is the current language
- `src/web/design/mute-chat.css:1641` `border: 1px solid rgba(255, 255, 255, 0.08);` - a filled surface closed by a glass edge, which is the current language
- `src/web/design/mute-chat.css:1683` `border: 1px solid currentColor;` - a filled surface closed by a glass edge, which is the current language
- `src/web/design/onboarding.css:20` `border: 1px solid rgba(255, 255, 255, 0.1);` - a filled surface closed by a glass edge, which is the current language
- `src/web/design/onboarding.css:37` `border-bottom: 1px solid var(--mute-line);` - a filled surface closed by a glass edge, which is the current language
- `src/web/design/onboarding.css:134` `border-top: 1px solid var(--mute-line);` - a filled surface closed by a glass edge, which is the current language
- `src/web/design/onboarding.css:168` `border-top: 1px solid var(--mute-line);` - a filled surface closed by a glass edge, which is the current language
- `src/web/design/room.css:559` `border-right: 1px solid rgba(255, 255, 255, 0.06);` - a filled surface closed by a glass edge, which is the current language
- `src/web/design/room.css:609` `border-right: 1px solid rgba(255, 255, 255, 0.06);` - a filled surface closed by a glass edge, which is the current language
- `src/web/design/room.css:1180` `border: 1px solid rgba(255, 255, 255, 0.11);` - a filled surface closed by a glass edge, which is the current language
- `src/web/design/room.css:1193` `border: 1px solid rgba(255, 255, 255, 0.11);` - a filled surface closed by a glass edge, which is the current language
- `src/web/design/room.css:1215` `border: 1.5px solid rgba(255, 255, 255, 0.28);` - a filled surface closed by a glass edge, which is the current language
- `src/web/design/room.css:1257` `border: 1px solid rgba(255, 255, 255, 0.11);` - a filled surface closed by a glass edge, which is the current language
- `src/web/design/room.css:1265` `border: 1px solid rgba(255, 255, 255, 0.11);` - a filled surface closed by a glass edge, which is the current language
- `src/web/design/room.css:1274` `border: 1px solid rgba(255, 255, 255, 0.11);` - a filled surface closed by a glass edge, which is the current language
- `src/web/design/room.css:1294` `border: 1px solid rgba(255, 255, 255, 0.12);` - a filled surface closed by a glass edge, which is the current language
- `src/web/design/room.css:1309` `border-right: 1px solid rgba(255, 255, 255, 0.07);` - a filled surface closed by a glass edge, which is the current language
- `src/web/design/room.css:1321` `border: 1px solid rgba(124, 92, 255, 0.5);` - a filled surface closed by a glass edge, which is the current language
- `src/web/design/room.css:1397` `border: 1px solid rgba(255, 255, 255, 0.14);` - a filled surface closed by a glass edge, which is the current language
- `src/web/design/room.css:1415` `border: 1px solid rgba(255, 255, 255, 0.26);` - a filled surface closed by a glass edge, which is the current language
- `src/web/design/room.css:1478` `border: 1px solid transparent;` - a filled surface closed by a glass edge, which is the current language
- `src/web/design/room.css:1509` `border-top: 1px solid rgba(255, 255, 255, 0.08);` - a filled surface closed by a glass edge, which is the current language
- `src/web/design/room.css:1529` `border: 1px solid rgba(120, 200, 150, 0.2);` - a filled surface closed by a glass edge, which is the current language
- `src/web/design/room.css:1535` `border: 1px solid rgba(120, 170, 255, 0.16);` - a filled surface closed by a glass edge, which is the current language
- `src/web/design/settings-panel.css:54` `border: 1px solid rgba(255, 255, 255, 0.55);` - a filled surface closed by a glass edge, which is the current language
- `src/web/design/settings-panel.css:67` `border: 1px solid transparent;` - a filled surface closed by a glass edge, which is the current language
- `src/web/design/settings-panel.css:131` `border: 1px solid rgba(var(--hue-rgb, 139, 107, 240), 0.5);` - a filled surface closed by a glass edge, which is the current language
- `src/web/design/settings-panel.css:150` `border: 1px solid rgba(255, 255, 255, 0.12);` - a filled surface closed by a glass edge, which is the current language
- `src/web/design/vault-page.css:13` `border: 1px solid rgba(255, 255, 255, 0.1);` - a filled surface closed by a glass edge, which is the current language
- `src/web/design/vault-page.css:29` `border-bottom: 1px solid var(--mute-line);` - a filled surface closed by a glass edge, which is the current language
- `src/web/design/vault-page.css:58` `border: 1px solid rgba(255, 255, 255, 0.1);` - a filled surface closed by a glass edge, which is the current language
- `src/web/design/vault-page.css:78` `border: 1px solid rgba(255, 255, 255, 0.1);` - a filled surface closed by a glass edge, which is the current language
- `src/web/design/vault-page.css:102` `border: 1px solid rgba(255, 255, 255, 0.1);` - a filled surface closed by a glass edge, which is the current language
- `src/web/design/vault-page.css:109` `border: 1px solid rgba(255, 255, 255, 0.1);` - a filled surface closed by a glass edge, which is the current language
- `src/web/design/vault-page.css:118` `border: 1px solid rgba(255, 255, 255, 0.1);` - a filled surface closed by a glass edge, which is the current language
- `src/web/design/vault-page.css:137` `border: 1px solid rgba(255, 255, 255, 0.16);` - a filled surface closed by a glass edge, which is the current language
- `src/web/design/vault-page.css:207` `border: 1px solid rgba(255, 255, 255, 0.14);` - a filled surface closed by a glass edge, which is the current language
- `src/web/design/vault-page.css:235` `border-bottom: 1px solid var(--mute-line);` - a filled surface closed by a glass edge, which is the current language
- `src/web/design/workspace-desktop.css:78` `border: 1px solid rgba(255, 255, 255, 0.14);` - a filled surface closed by a glass edge, which is the current language
- `src/web/design/workspace-desktop.css:119` `border: 1px solid rgba(255, 255, 255, 0.12);` - a filled surface closed by a glass edge, which is the current language
- `src/web/design/workspace-desktop.css:206` `border: 1px solid rgba(255, 255, 255, 0.14);` - a filled surface closed by a glass edge, which is the current language
- `src/web/design/workspace-desktop.css:349` `border: 1px solid rgba(76, 184, 106, 0.5);` - a filled surface closed by a glass edge, which is the current language
- `src/web/design/workspace-desktop.css:375` `border: 1px solid rgba(255, 255, 255, 0.09);` - a filled surface closed by a glass edge, which is the current language
- `src/web/design/workspace-desktop.css:457` `border-top: 1px solid var(--mute-line);` - a filled surface closed by a glass edge, which is the current language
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
- `src/web/pages/onboarding/steps/brain.css:120` `border: 1px solid var(--border);` - a filled surface closed by a glass edge, which is the current language
- `src/web/pages/onboarding/steps/brain.css:169` `border-top: 1px solid var(--border);` - a filled surface closed by a glass edge, which is the current language
- `src/web/pages/onboarding/steps/brain.css:341` `border: 1px solid var(--border);` - a filled surface closed by a glass edge, which is the current language
- `src/web/pages/onboarding/steps/brain.css:386` `border: 1px solid rgba(255, 255, 255, 0.13);` - a filled surface closed by a glass edge, which is the current language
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
- `src/web/styles.css:959` `border-top: 1px solid var(--border);` - a filled surface closed by a glass edge, which is the current language
- `src/web/styles.css:1076` `border: 1px solid var(--border);` - a filled surface closed by a glass edge, which is the current language
- `src/web/styles.css:1106` `border: 1px solid var(--border);` - a filled surface closed by a glass edge, which is the current language
- `src/web/styles.css:1132` `border: 1px solid var(--border);` - a filled surface closed by a glass edge, which is the current language
- `src/web/styles.css:1163` `border: 1px solid var(--border);` - a filled surface closed by a glass edge, which is the current language
- `src/web/styles.css:1178` `border-top: 1px solid var(--border);` - a filled surface closed by a glass edge, which is the current language
- `src/web/styles.css:1263` `border-left: 1px solid var(--border);` - a filled surface closed by a glass edge, which is the current language
- `src/web/styles.css:1287` `border-left: 1px solid var(--border);` - a filled surface closed by a glass edge, which is the current language
- `src/web/styles.css:1364` `border: 1px solid var(--border);` - a filled surface closed by a glass edge, which is the current language
- `src/web/styles.css:1625` `border: 1px solid var(--border);` - a filled surface closed by a glass edge, which is the current language
- `src/web/styles.css:2071` `border: 1px solid var(--border);` - a filled surface closed by a glass edge, which is the current language
- `src/web/styles.css:2198` `border-right: 1px solid var(--hairline);` - a filled surface closed by a glass edge, which is the current language

## The old Settings page (2)

- `src/web/components/account-settings.tsx` - the page being replaced
- `src/web/components/account-settings.css` - the previous generation settings chrome

## Amber: not in this list, and why

The amber is not the old design. It is the current one: `room.css:1041` says "on the room the
primary action is the amber, everywhere", and `workspace-desktop.css:3` says the state colours
are the sheet's, where amber wants you and green is done. Sweeping it would delete the
needs-you state. The scan skips the design layer for that reason and counts a warm value
anywhere else as the previous generation.
