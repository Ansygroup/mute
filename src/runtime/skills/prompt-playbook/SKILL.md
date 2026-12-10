---
name: prompt-playbook
description: "Prompt-engineering playbook for writing prompts, articles and instructions, from the user's requested summary of top GitHub guides: dair-ai/Prompt-Engineering-Guide (MIT, 80k+ stars), openai/openai-cookbook (MIT, 77k+ stars), promptslab/Awesome-Prompt-Engineering (Apache-2.0). Ideas rephrased, not copied text."
---

# prompt-playbook

Prompt-engineering playbook for writing prompts, articles and instructions, from the user's requested summary of top GitHub guides: dair-ai/Prompt-Engineering-Guide (MIT, 80k+ stars), openai/openai-cookbook (MIT, 77k+ stars), promptslab/Awesome-Prompt-Engineering (Apache-2.0). Ideas rephrased, not copied text.

## Rules

1. Start simple, then iterate: short prompt, check the result, add context. Split big tasks into smaller ones.
2. Instruction first, with a clear verb (اكتب، صنّف، لخّص، ترجم), separated from context with ###.
3. Be specific: audience, length, tone, format. Details must serve the task.
4. Say what you want, not what you don't ("في 3 جمل" not "لا تطيل").
5. Give one or two examples of the wanted output (few-shot).
6. Name the output format and fields (قائمة، جدول، JSON).
7. For reasoning: ask for steps then the final answer; retry and compare for high stakes.
8. Role and context in one line ("أنت محرر عربي لمدونة تقنية").

## Template

```
### الدور ###
أنت [دور محدد].
### المهمة ###
[فعل + ماذا بالضبط].
### السياق ###
[الجمهور، الهدف، معلومات صحيحة فقط].
### القيود ###
الطول: ... | النبرة: ... | اللغة: عربية فصحى مبسطة | لا تخترع أرقاما أو مصادر.
### الشكل ###
[عناوين / قائمة / JSON بحقول: ...]
### مثال ###
[مدخل ← مخرج مطلوب]
```

## Checker

- `node /opt/mute/scripts/prompt-check.mjs check --file prompt.md [--json]` — verify a prompt against the rules (role, task, constraints, format, example, no vague phrases); exit 1 when something is missing.
- `node /opt/mute/scripts/prompt-check.mjs rules [--json]` — list the rules.

## Pre-delivery checklist

- Task clear in the first line? Format and length specified?
- Result actually tried and revised at least once?
- Every claim sourced? Output matches the requested format exactly?
- No text copied from unclear-license sources?
