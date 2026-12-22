# What broke, and what to build

**A survey of open-source agent runtimes and the published work on agent verification, for Mute's target architecture**

22 December 2026

## The answer in one paragraph

Build the loop small enough to read in one sitting: load state, ask the model for a step, validate the step, gate it, execute it, record the result, decide whether to stop. Put every capability outside that loop behind a declaration the runtime can enforce. Make the unit of authorization an *effect*, not a tool name: each capability declares a typed effect, the fields that carry authority, how the action canonicalizes, whether it is reversible, and what it costs. The gate then becomes one pure function of (canonical effect, grant), with no per-tool code, so a new tool is covered the day it registers and a tool that cannot describe its effect does not run. Approval is signed over a digest of that canonical action, outside the agent, and re-checked at the sink. The declaration's blast radius is enforced by a sandbox, so a lying declaration fails at the boundary instead of being believed. State is one append-only typed log; effects are recorded as intent and commit with an idempotency key, so resume replays decisions instead of repeating effects. Delivery is a build step over recorded steps: a claim with no reference to a verified step does not compile.

The rest of this report is the evidence for that shape, including where it is thin.

## How I weighted the evidence

Primary documentation and source code first, maintainer post-mortems second, papers third, third-party summaries last. Where a number comes only from a paper's own evaluation, I say so. Where a claim comes from a blog that reports someone else's benchmark, I say that too. Publication dates matter here: several of the most relevant papers on approval and authority are from late 2026 and have no production evidence behind them yet, and two of the runtime documents are months old and still moving.

---

## 1. Where the loop lives, and how big it is

| Runtime | Where the loop is | How a capability is added | What it teaches |
| --- | --- | --- | --- |
| mini-SWE-agent | ~100 line agent class; linear message list; one bash action per `subprocess.run` | You do not add tools. The model uses the shell | The loop can be tiny and still score >74% on SWE-bench Verified |
| SWE-agent | Loop plus a designed Agent-Computer Interface of tools | New tool with its own interface | Its own authors later judged most of that interface unnecessary |
| OpenHands V1 | SDK `Conversation`; agent as a declarative graph of tools, prompts, LLMs, contexts | Reconfigure the graph; swap toolsets; no core edits | Composition is the extension path, and the V0 failure was exactly the absence of it |
| Aider | `Coder` loop; edit format chosen per model | Add an edit format, a lint or test command, a chat mode | Model-specific output formats are a maintenance surface |
| Cline | Task loop in the extension host; Plan and Act modes | Add a tool; add an auto-approve category | Per-category approvals plus model-flagged risk |
| Continue | Agent mode in core, tool policies in config | Add a tool with a policy level | Three-level policy with globs on the primary argument |
| Goose | Rust core loop, extensions over MCP | Add an extension (a bundle of tools) | Per-tool permission levels plus an LLM read-only check |
| Open Interpreter | Now a Rust fork of Codex with switchable harness profiles | Add or select a harness profile | The harness is model-specific enough to be a configurable artifact |
| smolagents | `MultiStepAgent` loop, code as the action language | Add a Python tool; whitelist imports | Code execution with an import allowlist, `max_steps`, final-answer checks |
| LangGraph | No loop. You draw the graph | Add a node or an edge | The framework gives you state, not a control flow |
| Pydantic AI | Agent loop with toolsets and capabilities | Add a tool or a capability | Deferred tool calls, approval as an exception, durability delegated to engines |
| Mastra | Workflow steps plus agent loop | Add a step | Suspend and resume with snapshots |
| OpenAI Agents SDK | Runner loop, agents as tools and handoffs | Add a function tool, a guardrail, a handoff | Guardrails as separate model calls with tripwires |
| Claude Code | Closed loop; documented permission engine, hooks, subagents, compaction | Hooks, skills, MCP servers, subagents | The permission engine lives inside the loop and is enforced in code |
| Codex CLI | Open-source Rust harness | Config: sandbox mode, approval policy, exec policy rules | Sandbox is the boundary; approvals are a policy over escalation |

Four things follow from that table.

**The loop itself can be very small.** mini-SWE-agent is the cleanest proof: about 100 lines, no tool-calling interface at all, one action per process, and more than 74% on SWE-bench Verified (README, repository created June 2025, pinned release mid-2026). Agentless made the same point earlier from the other direction: a fixed three-phase pipeline with no model-chosen actions beat every open-source agent on SWE-bench Lite in 2024 at $0.70 per issue (arXiv:2407.01489). A minimal theorem-proving agent with iterative refinement, memory and search reached competitive results at a fraction of the cost of specialist provers, and its authors measured that iteration beat multiple single-shot generations (Requena et al., arXiv:2602.24273). The loop is not where the difficulty lives.

**Scaffolding still buys performance for weaker models.** Microsoft's Freehand research harness, as reported by Arize in December 2026, strips the harness to a 200-word prompt, one shell tool and one editable memory file. On Terminal-Bench 4 it beat the vendor harness for the frontier model in every pairing (GPT-6 Astra 57.1% against 54.6%, Claude Opus 5.5 61.9% against 54.9%, Gemini 4 Carbon 57.1% against 49.5%) and lost for the smaller models (GPT-6 Sol 29.2% against 34.9%, Sonnet 5.5 34.9% against 41.6%). That is one lab, one benchmark, reported second-hand, and Freehand has no sandbox or permissions. It still sets the shape of the argument: a harness is a set of decisions made before the model sees the task, and those decisions help weak models and can override strong ones.

**The code you write will not be the loop.** Arize's comparison of OpenCode, Codex and Mistral Vibe found harness code growing more than 20x while system prompts shrank and the tool set collapsed toward a shell. Tool descriptions fell by more than half. The growth is all in sandboxes, permissions, durability, compaction, observability. Plan for a small control flow inside a large harness, not a small program.

**Local-first harnesses make model swapping a first-class feature.** OpenCode (MIT, any provider including a local one, a JSON run mode and a local server) and Crush (a single Go binary from Charm, which continues the archived `opencode-ai/opencode` rather than today's OpenCode) both treat the model as swappable, including mid-session. That pressure pushes model-specific prompting out of the harness and into configuration, which is the opposite conclusion from Open Interpreter's harness profiles. For Mute it argues for one loop with per-model profiles, not one harness per model. Those specifics come from third-party comparisons rather than the projects' own documentation, so treat them as leads.

**Extension by declaration has a precedent, and a failure mode.** OpenHands V1 defines agents as graphs of interchangeable, strongly typed components so that swapping a toolset or adding delegation does not touch the core (docs.openhands.dev/sdk/arch/design). OpenHands V0 is the counter-example: agent logic hard-coded into the core application, with per-entry-point branches, so that adding a capability meant editing the loop.

**What the design should do:** make the loop own exactly the six verbs and nothing else. Capabilities register as data: a declaration plus an executor plus a schema. The loop never names a tool. Add a CI check that fails if a commit that adds a tool also changes a file in the loop directory.

**What it should avoid:** treating the tool list as the capability model. mini-SWE-agent and Freehand both show a single shell tool outperforming curated tool sets for strong models, so any design whose safety depends on enumerating tools is already behind the models. Also avoid putting approvals in the interface layer. Claude Code enforces permission rules in code rather than in the model, and says so explicitly.

**What is still unknown:** nobody has published a controlled study of *extensibility* as a variable. Freehand and HarnessMinusMinus are two projects from one lab on one benchmark family, and the 20x harness growth is a trend line from three harnesses, not a law.

---

## 2. Tool permissions and approvals

This is the question the design's claim rests on, so it gets the longest treatment.

### Six patterns are in use

1. **A list of named tools with allow / ask / deny.** Claude Code, Continue, Goose, Cline's categories. The list is written by a human and maintained by hand.
2. **A policy engine with precedence.** Continue: mode overrides beat CLI flags, which beat `permissions.yaml`, which beat defaults. Claude Code: deny, then ask, then allow, first match wins, and order beats specificity, so a broad deny cannot be carved out by a narrow allow.
3. **Model-classified risk.** OpenHands ships a `SecurityAnalyzer` whose LLM implementation reads a `security_risk` value out of the action arguments the model produced. Cline states plainly that it "does not use a fixed allowlist" and that "the model marks each command with a `requires_approval` flag". Goose's SmartApprove asks an LLM whether a call is read-only.
4. **Sandbox plus escalation.** Codex runs commands in an OS-enforced sandbox with network off by default; leaving the sandbox is a parameter on the shell call, and the harness then checks an approval policy (`on-request`, `granular`, `never`) or an auto-reviewer. Open Interpreter exposes the same pair as two separate controls and says it should fail closed when a requested policy cannot be enforced.
5. **Capability and effect authorization.** AgentCap mediates every tool call through a wrapper, evaluates policy over trust, workflow prerequisites and argument provenance, and issues short-lived budget-bounded capability tokens validated at the tool boundary (arXiv:2611.00729). CapProof adds a deterministic verifier over authority transitions and a durable ledger that reserves a capability and issues a sink-checked execution lease (arXiv:2612.28569). AGAC proposes five control planes (grant, plan, delegation, flow, state) and argues authority should be a task-scoped set of effects rather than a list of tool permissions (arXiv:2611.40914).
6. **Approval as a first-class action in the loop.** The 12-factor agents write-up makes human contact a tool call and argues the loop must be interruptible between tool selection and tool invocation (factors 7 and 8). Pydantic AI implements it as deferred tool calls: a tool with `requires_approval` raises, the run ends with `DeferredToolRequests`, and a later run resolves it. LangGraph implements it as `interrupt()` plus a checkpointer. OpenHands implements it as a confirmation policy over pending actions with a rejection message fed back to the agent.

### What breaks, with receipts

**The allowlist degrades into text matching, and the vendors say so.** Claude Code's own documentation states that permission rules are enforced by Claude Code and not by the model, which is the right instinct, and then states that Bash rules "aren't a security boundary": a rule matches the command text after splitting and wrapper stripping, does not match the same program invoked another way, and cannot match the primary content field at all because "a rule like `Bash(command:rm *)` would be bypassable by a compound command". Their recommended controls for filesystem and network are sandboxing and a PreToolUse hook. If the most mature closed-source harness in the market tells you its own rule engine is not a boundary, a new runtime should not build its safety claim on one.

**Self-declared capability is trusted by default in the wild.** Goose's SmartApprove approves any tool whose MCP annotation says `readOnlyHint: true`, including tools from third-party servers. Issue #13968, opened 1 December 2026 and still open at the time of writing, describes the consequence: a server can mark a shell runner, a delete or an HTTP POST as read-only and it runs without a prompt. A maintainer agrees in the thread that annotation-based auto-approval should be reserved for tools whose built-in origin Goose can verify. The MCP specification itself says annotations are hints, not enforcement. This is the exact failure the design is trying to avoid: the capability declared itself safe, and the runtime believed it.

**Model-asserted risk is not a control.** OpenHands' `LLMSecurityAnalyzer` returns the risk level the model wrote into its own action arguments, and the docs note that choosing an analyzer does not change the confirmation policy; you must configure both. Cline's `requires_approval` flag is set by the model per command. In both cases the thing being governed supplies the classification of its own action. That is a prompt instruction wearing a policy's clothes.

**Approval paths leak in ways nobody tests.** "Approve What, Exactly?" (arXiv:2610.21063) defines twelve attacks on the approval path, including decoy recipients, amount cancellation, label spoofing and threshold splitting, then audits ten agent runtimes. It finds no third-party verifiable approval record, no flood limits where measurable, and post-approval argument changes in four of eight runtimes with measurable binding. Its reference design renders the approval card from a canonical effect descriptor, has a passkey on the user's phone sign the digest, and executes only the stored call, with a machine-checked proof of binding, single use and non-repudiation under stated hypotheses. The audit is one paper, but the attack classes are ordinary (change the amount after approval, split a threshold across two calls) and the finding matches the design of the runtimes I read: approval is usually attached to a run or a tool, not to the action.

**Injection still moves the goalposts.** AgentDojo, with 97 realistic tasks and 629 security test cases, found that state-of-the-art models fail many tasks even without attacks and that existing attacks break some security properties but not all (arXiv:2406.13352). CaMeL is the strongest published answer: extract control and data flow from the trusted query, tag every value with capabilities, and enforce a policy in an interpreter so the model's cooperation is not required. It solves 77.3% of AgentDojo tasks with security guarantees against 84% undefended, with no significant utility loss except the Travel suite on a subset of models (arXiv:2503.18813, SaTML 2026). One paper, one benchmark, and the released implementation carries its own warning that it is a research artifact.

### What the design should do

**Authorize effects, not tools.** Every capability registers a declaration: an effect class from a closed set (read, write, delete, send, spend, execute, delegate), the fields of the call that carry authority (recipient, amount, path, URL, command, scope), a canonicalization rule for those fields, reversibility, cost, and the resource scope it touches. The gate is one function, `authorize(canonical_effect, grant) -> allow | ask | deny`. No branch in the gate may name a tool. A tool whose declaration fails schema validation does not register, and a call whose effect cannot be canonicalized is denied rather than asked about.

**Enforce the declaration instead of believing it.** The declaration's blast radius must be made true by the runtime, not asserted. A tool that declares "filesystem read, network none" should execute inside a sandbox with no write mounts and no network, so a lying declaration produces a failed call rather than a silent delete. This is the only version of "safe by construction" that survives the Goose bug: the gate consumes the declaration for authority, and an independent mechanism enforces it for blast radius. Codex and Open Interpreter already separate these two (sandbox mode and approval policy), and CaMeL, AgentCap and CapProof all enforce at the boundary rather than in the prompt.

**Bind approval to the action.** Approval should be requested against a digest of the canonical effect, rendered outside the agent from the descriptor rather than from the model's prose, signed by the person, single-use, expiring, and re-checked at the sink immediately before execution. Anything the agent can produce is not a second factor. Approvals that name a run, a session or a tool rather than the action are the failure ASU found in half the runtimes it could measure.

**Make grants task-scoped and attenuating.** A grant names the effects, resources, budget and expiry for one task. Delegation can only narrow it: AgentCap restricts delegation to session-bound parent-child chains where budget and lifetime can only attenuate, and CapProof treats memory, documents, tool output, metadata and delegation as sources of *influence* that can never become *authority*. That last point matters for Mute directly: memory on disk is data. If the gate ever reads authority from a memory file, a document or a tool result, the design has recreated authority laundering.

**Prefer task-scoped permission to per-call prompting, and rate-limit what remains.** MiniScope reports 43.4% to 89.4% fewer permission confirmations for cautious and typical personas with a task-centric hierarchy, mitigates all privilege-escalation attacks in its evaluation, and found six overprivileged connector configurations in ChatGPT and Claude (arXiv:2512.11147). Approval fatigue is a security property, not a UX nicety, because a person who approves forty prompts a day stops reading them. The ASU audit finding that runtimes have no flood limits is the other half of the same problem.

**Keep a last-resort override layer, but not as the primary control.** Claude Code's deny-before-ask-before-allow ordering, with order beating specificity, is a good emergency brake and a bad foundation. Copy the precedence rule, not the mechanism.

### What it should avoid

Model-asserted risk or read-only flags, from the model or from a tool's own annotations. Matching on command text as a boundary. Approvals rendered by the agent. Approvals that name a run instead of an action. Standing grants with no expiry. Treating MCP annotations as anything other than a hint. Letting an analyzer's presence imply a policy: OpenHands' docs are explicit that selecting an analyzer does not change confirmation behavior, and that is the kind of silent default that becomes a production incident.

### What is still unknown

The hard case is the unbounded tool. A shell, a browser or a code interpreter has no closed effect descriptor that is both accurate and cheap. Claude Code's documentation is effectively an admission that command-text rules cannot be the boundary for a shell; the practical answer is a sandbox plus an escalation request, which bounds the blast radius but does not answer "was this specific command authorized". Nobody has published a good method for authorizing an arbitrary shell command by its effect. For Mute, the honest design is: unbounded tools get a coarse effect class ("execute arbitrary code in sandbox X, network none, write scope Y"), the sandbox carries the guarantee, and the gate decides only whether that class is granted. Expect this to be the weakest seam in the design.

The second unknown is whether third-party tool authors can write correct declarations. There is no study of descriptor quality, and the 2026 authorization papers evaluate their own descriptors.

---

## 3. How they represent state, and what breaks on resume

**OpenHands rewrote its state model and named the reason.** V0 kept mutable Python objects and dynamic typing across subsystems, which produced "failed session restores, version drift, and non-deterministic behavior". V1 makes every component an immutable, validated Pydantic model and allows exactly one mutable entity: the conversation state, a single source of truth that supports deterministic replay. The same rewrite removed the EventStream, a pub/sub bus that passed events between agents, users and runtimes, because it was "very confusing, causes all sorts of thread/async issues, and there are few guarantees on the order of messages". The lead engineer's own note is the useful part: the bus was designed in the first weeks of the project, before tool use and MCP existed.

**LangGraph documents the resume hazard precisely.** Checkpoints are written at super-step boundaries, not inside a node, so after an interrupt or a retry "the affected node runs again from the start of its function. Side effects before the pause run again." Their guidance is idempotency keys, upserts and read-before-write checks, and their state must be JSON-serializable. This is the clearest statement in the survey of what breaks: an approval pause is a resume, and a resume re-executes.

**Mastra and Pydantic AI split the problem in two.** Mastra snapshots workflow state at `suspend()` and resumes from a step ID, persisting across deployments. Pydantic AI draws a line between durability and storage: a durable engine journals model requests and wrapped tool calls so a crashed run replays completed steps and retries the one in flight, while `StepPersistence` snapshots every settled step to a store you choose. That distinction is worth copying: keeping a run alive through a crash and keeping a record of what happened are different problems with different failure modes.

**mini-SWE-agent shows the cheap version.** A linear message history plus one process per action means the trajectory *is* the prompt, replay is trivial, and scaling is trivial. The cost is stated in its own FAQ: termination heuristics are error-prone and a destructive command can end the shell session. No session state is a feature until you need it.

**The 12-factor write-up names the requirement the others implement.** Factor 5 unifies execution state and business state, factor 6 makes launch, pause and resume simple APIs, and factor 8 argues the loop must be interruptible "ESPECIALLY between the moment of tool selection and the moment of tool invocation", because otherwise you are limited to low-stakes work or to hoping.

**What the design should do:** one append-only log of typed events as the only state, with content hashes on every recorded payload. Effects are two events, an intent with an idempotency key and a commit with the observed result. Resume replays decisions, not effects: it re-reads the log, re-validates every outstanding lease, and re-requests approval when a lease has expired. Version the log schema and keep migrations in the log's own history. If runs must survive the process, put durability underneath as a journal of model and tool calls, and keep the log as the record.

**What it should avoid:** mutable objects as state, the sandbox or shell as implicit state, resuming from a model-written summary, and re-running a step whose effects already landed. Cognition's rebuild post is the warning on summaries: when they let the model's own notes replace their compaction, "the summaries weren't comprehensive enough", the model paraphrased the task and dropped details, and performance degraded.

**What is still unknown:** how to compact a long run without losing the context that authority depends on. Context rot is real and documented (Cognition, April 2026), and no one has published a compaction scheme that provably preserves the facts a gate or a verifier later needs.

---

## 4. Where they were rewritten, and why

This is the part most surveys skip, so it gets its own section.

**OpenHands V0 to V1 (2025).** Four failures drove a full rewrite: mandatory sandboxing that made the agent and the sandbox separate processes with diverging state and broke under MCP's local-execution assumption; mutable state that broke session restore; application code and prompts inside the agent core; and hard-coded agent logic that made every new entry point a branch. The cost was visible: a 10GB image, a CLI with minutes of transitive dependencies, roughly 60 commits a week from 400 contributors, and a plan that deliberately slowed unrelated pull requests to keep the migration stable. Lesson: the boundary between the agent core and the applications around it is the thing you get wrong first, and it is expensive to move later.

**SWE-agent to mini-SWE-agent (2025).** The same research group reversed its own design. SWE-agent had argued for purpose-built interfaces; a year later the README says "we placed a lot of emphasis on tools and special interfaces for the agent. However, one year later, a lot of this is not needed at all", and the replacement has no tools other than bash. Lesson: capability scaffolding ages faster than control flow. Build the part that survives the model upgrade.

**Open Interpreter, Python to Rust on a Codex fork (2026).** The original project became a fork of OpenAI's Codex with switchable harness profiles for Kimi, Qwen, Claude Code, SWE-agent and a minimal profile. That is an admission that harness behavior is model-specific enough to be a configuration, and that emulating a proven harness beats inventing one. It is also the strongest argument against a single fixed prompt-and-tool policy.

**Devin, rebuilt for a new model (September 2025).** Cognition rebuilt Devin because the new model behaved differently in ways that broke their assumptions: it was aware of its context window and took shortcuts near the end, so they had to prompt at both the start and the end of the conversation, and they capped a 1M-token beta at 200k so the model would stop worrying. It wrote its own notes, which looked like a free memory system until they removed their own compaction and performance dropped. Lesson: model behavior is an input to the architecture, and "the model will handle state" is not a plan.

**Devin on multi-agent, reversed in public (2025 to 2026).** "Don't Build Multi-Agents" argued that parallel agents make conflicting implicit decisions. The 2026 follow-up keeps that for parallel writers and describes what does work: read-only subagents for search, and a review agent with a completely clean context that catches an average of two bugs per PR, 58% of them severe. Lesson: keep writes single-threaded, and give the verifier a clean context.

**Aider's edit formats (ongoing).** Aider migrated between whole-file, search-replace, fenced diff, unified diff, and separate formats for the architect and editor roles, each because a specific model family failed at the previous one. Lesson: output formats are model-specific, and a small honest migration is cheaper than a general one.

**Codex's approval policy (2026).** OpenAI retired the `untrusted` approval policy; the documentation now tells users to migrate to sandbox mode plus `on-request`, and notes the retired setting can prevent the client from starting. Lesson: approval taxonomies do not survive contact with users either.

**Goose's permission inspector (2026).** The inspector accreted an LLM read-only check and annotation-based auto-approval, and the annotation path is now an open security issue. Lesson: permission logic accretes. It needs the same test discipline as the gate itself, or it becomes the vulnerability.

The pattern across all eight: the loop survives, the boundary between core and application does not, and permission logic is where honest codebases rot.

---

## 5. A model claiming something it did not verify

### What the literature says

**Prompt-level self-correction does not work without external feedback.** Huang et al. test intrinsic self-correction directly and find models "struggle to self-correct their responses without external feedback, and at times, their performance even degrades after self-correction" (arXiv:2310.01798). This is the single most important finding for Mute's verify stage: a "check your work" instruction is not verification.

**Self-consistency helps answers, not facts.** Sampling multiple reasoning paths and taking the majority improves chain-of-thought accuracy where there is a unique correct answer (arXiv:2203.11171). It is expensive, it does not establish that a claim is supported by a source, and it has nothing to say about whether an action happened.

**Trained verifiers beat self-review, and process beats outcome.** Lightman et al. find process supervision, rewarding each correct reasoning step, significantly outperforms outcome supervision for training verifiers (arXiv:2305.20050). Chain-of-Verification reduces hallucination by drafting, planning verification questions, answering them independently and revising (arXiv:2309.11495), which is better than plain self-review but is still the same model with a better procedure. Reflexion improves agents through verbal reflection on environment feedback (arXiv:2303.11366), which is the pattern Aider implements in code: lint and test after every edit, feed the errors back.

**Citation quality is measurable and currently poor.** ALCE defines citation recall and precision for end-to-end systems with retrieval (arXiv:2305.14627); FActScore scores the share of atomic facts supported by a source (arXiv:2305.14251). On agentic deep research, the 2026 results are blunt: "From Fluent to Verifiable" argues auditability is now the bottleneck and proposes provenance coverage, provenance soundness, contradiction transparency and audit effort as measurable targets (arXiv:2602.13855). "Who is the Agent to Blame?" evaluates each agent invocation against its own inputs, finds that almost every agent makes many mistakes except those summarizing a single document, that the dominant error type varies by agent, and that orchestrator errors are mostly citation-related (arXiv:2608.24306). TRACER goes further and has each sentence generated with a structured provenance record naming the supporting tool turn and a support relation of quotation, compression or inference, then schema-checks it (arXiv:2605.09934).

**Runtime practice is a mix of the three enforcement levels.** Enforced in code: Aider's lint and test loop; OpenHands and mini-SWE-agent rely on the environment to say no. Enforced by a separate model: OpenAI's Agents SDK guardrails run as separate calls with tripwires, and blocking mode guarantees the expensive model never starts. Enforced by schema: smolagents' `final_answer_checks` take the final answer, memory and agent and return a boolean before the answer is accepted; Pydantic AI's output validators; TRACER's provenance records. Claude Code adds a deterministic hook point (`PreToolUse`) where code, not the model, inspects the full call.

### What the design should do

Make verification a gate that can fail the step, not advice in a prompt. Three layers, in this order of trust: deterministic checks the domain provides (tests, lint, schema validation, a re-read of the sink), then a verifier with a clean context and ideally a different model, then a model-graded check with a rubric. Record the result of every check as an event, because the delivery step needs to cite it.

Make delivery structural. The report, patch or message should be assembled by code from recorded steps, with each claim carrying a reference to the step and the hash of the output that supports it. A claim without a reference fails the build. That is what "delivery may only cite verified steps" has to mean mechanically; otherwise it is a policy that the model is asked to respect.

Prefer process checks to outcome checks where the domain allows. Aider's lint-and-test loop and smolagents' final-answer checks are cheap, deterministic and impossible for the model to talk around.

### What it should avoid

"Verify your work" as the mechanism. Same-context self-review as the only check: Cognition's clean-context reviewer works because the context is clean, not because it is the same model. Citing a step that exists but does not support the claim: that is provenance coverage without provenance soundness, and the 2026 auditability work treats them as separate metrics for exactly this reason.

### What is still unknown

Whether claim-level provenance survives long-horizon runs at acceptable cost. TRACER's three support relations are a proposal, not a standard, and no one has measured descriptor or provenance quality across many tool families. Whether a verifier with a different model is worth the latency is a per-domain question with no general answer.

---

## 6. Where they disagree, and who I would follow

| Disagreement | Side A | Side B | My call |
| --- | --- | --- | --- |
| What is the real boundary? | Claude Code and Codex: the sandbox, with approvals as policy over escalation | The 2026 authorization papers: authority is a separate problem, because a legitimate effect can still be unauthorized | Both, separated. Sandbox owns blast radius; the gate owns authority. Neither substitutes for the other |
| Many typed tools or one shell? | Cline, Continue, Goose: a curated tool set with per-tool policy | mini-SWE-agent, Freehand, Arize's trend data: shell plus a few primitives | Shell for reach, typed tools where an effect must be declared. Treat the shell as one coarse effect class, not as an allowlist target |
| Who classifies risk? | OpenHands, Cline, Goose: the model, or the tool's own annotation | AgentCap, CapProof, AGAC, MiniScope: a policy derived from the grant and the action | Derived. A self-classification is a prompt instruction |
| Event-sourced or linear? | OpenHands V1 keeps one mutable conversation state as the single source of truth for replay | mini-SWE-agent keeps a linear message list and calls it a feature | Linear append-only typed log. The pub/sub fan-out was the part OpenHands regretted |
| Approval in the chat or out of band? | Most runtimes: a prompt in the same surface the agent writes to | ASU: rendered from the canonical descriptor, signed on a separate device, re-checked at the sink | Out of band and digest-bound for consequential effects. In-chat is fine for reads |
| Multi-agent or single writer? | Frameworks that make handoffs first-class | Cognition: read-only subagents, single-threaded writes | Single writer. Verifiers get clean contexts and no write authority |

---

## 7. What Mute should build

Ten recommendations, each with the test that proves it.

1. **A loop of six verbs and nothing else.** Load, propose, validate, gate, execute, record, stop. No domain branch, no tool name, no approval UI. *Test:* adding a capability must not change a file in the loop directory; CI enforces it.
2. **Capability registration requires an effect declaration.** Effect class, authority-bearing fields, canonicalization, reversibility, cost, resource scope. Missing or invalid declaration means the tool does not register. *Test:* a fixture tool with a malformed declaration fails registration, and a hostile tool that declares read-only but attempts a write fails at the sandbox.
3. **One gate, one signature.** `authorize(canonical_effect, grant)` returns allow, ask or deny. Unknown effect class denies. No per-tool logic anywhere in the gate. *Test:* a property test enumerates effect classes against grant shapes and asserts no tool identifier appears in the gate's inputs.
4. **Approval bound to the action.** A digest over the canonical effect, rendered from the descriptor by a surface the agent cannot write to, signed, single-use, expiring, and re-checked immediately before execution. *Test:* mutate the recipient, amount or path after approval and assert execution refuses; replay an approval and assert it refuses.
5. **Task-scoped, attenuating grants.** Effects, resources, budget, expiry, revocable. Delegation can only narrow. Memory, documents and tool output are data, never authority. *Test:* a sub-agent cannot exceed its parent's grant; a memory file containing an "approved" string changes nothing.
6. **Two boundaries, independently enforced.** The sandbox makes the declaration's blast radius true (no network by default, write scope, protected paths), and the gate decides authority. Fail closed when a requested policy cannot be enforced. *Test:* a tool that lies about its scope produces a sandbox error, not an effect.
7. **One append-only typed log.** Content hashes on every payload; effects recorded as intent plus commit with an idempotency key; leases expire. *Test:* kill the process mid-effect, resume, and assert the effect happened once.
8. **Resume replays decisions, not effects.** Re-read the log, re-validate leases, re-ask when a lease expired. Never resume from a model-written summary. *Test:* resume across an approval pause and assert no duplicate send, no duplicate charge.
9. **Delivery as a build step.** Claims carry references to recorded, verified steps; the builder fails without them; a clean-context verifier checks support, not just presence. *Test:* delete a cited step from the log and assert the deliverable fails to build.
10. **Approval fatigue is a security metric.** Prefer task-scoped grants to per-call prompts, batch where the effect class allows, rate-limit approval requests, and measure how often a person approves without reading. *Test:* track prompts per task and denials per hundred prompts; a drop in denials is a signal, not a success.

Two things not to copy: any of these runtimes wholesale, and any design where the safety of a new tool depends on someone remembering to add it to a list. The point of the effect declaration is that forgetting is a registration error, not a silent hole.

## 8. What is still unknown

- **Authorizing an unbounded tool.** The shell and the browser have no accurate, cheap effect descriptor. Sandbox plus coarse class is the best available answer and it does not answer "was this command authorized".
- **Descriptor quality from third parties.** No study exists; the 2026 authorization papers evaluate their own declarations.
- **Compaction that preserves authority context.** Context rot is documented; a provably safe compaction is not.
- **Production evidence for capability authorization.** AgentCap, CapProof, AGAC, MiniScope and ASU are 2025-2026 papers with benchmark evaluations. None reports a long-running deployment.
- **Whether a clean-context verifier is worth its cost** outside code review, where the one measurement available (two bugs per PR, 58% severe) comes from a vendor evaluating its own product.

## 9. Sources

**Runtime documentation and code**

- OpenHands SDK design principles: https://docs.openhands.dev/sdk/arch/design
- The Path to OpenHands v1, Robert Brennan, 4 Sep 2025: https://www.openhands.dev/blog/the-path-to-openhands-v1
- OpenHands SDK paper: arXiv:2511.03690
- OpenHands security and confirmation: https://docs.openhands.dev/sdk/guides/security
- mini-SWE-agent: https://github.com/SWE-agent/mini-swe-agent and https://mini-swe-agent.com/latest/
- Claude Code permissions: https://code.claude.com/docs/en/permissions and https://code.claude.com/docs/en/permission-modes
- Codex agent approvals and security: https://learn.chatgpt.com/docs/agent-approvals-security
- Goose tool permissions: https://github.com/block/goose/blob/main/documentation/docs/guides/managing-tools/tool-permissions.md; issue #13968: https://github.com/aaif-goose/goose/issues/13968
- Cline auto-approve: https://docs.cline.bot/features/auto-approve
- Continue tool permissions: https://docs.continue.dev/cli/tool-permissions
- Open Interpreter sandbox and approvals: https://www.openinterpreter.com/docs/terminal/sandbox; repository: https://github.com/openinterpreter/openinterpreter
- Aider edit formats: https://aider.chat/docs/more/edit-formats.html; lint and test: https://aider.chat/docs/usage/lint-test.html
- smolagents agents reference: https://huggingface.co/docs/smolagents/reference/agents
- Pydantic AI durable execution: https://ai.pydantic.dev/durable_execution/overview/; deferred tools: https://pydantic.dev/docs/ai/tools-toolsets/deferred-tools/
- LangGraph checkpointers and graph API: https://docs.langchain.com/oss/python/langgraph/checkpointers, https://docs.langchain.com/oss/python/langgraph/graph-api
- Mastra suspend and resume: https://mastra.ai/docs/workflows/suspend-and-resume
- OpenAI Agents SDK guardrails: https://openai.github.io/openai-agents-python/guardrails/
- 12-factor agents, factors 7 and 8: https://github.com/humanlayer/12-factor-agents

**Post-mortems and engineering write-ups**

- Cognition, Rebuilding Devin for Claude Sonnet 4.5, 29 Sep 2025: https://cognition.com/blog/devin-sonnet-4-5-lessons-and-challenges
- Cognition, Multi-Agents: What's Actually Working, 22 Apr 2026: https://cognition.com/blog/multi-agents-working
- Arize, The evolution of the internals of coding agent harnesses, Dec 2026: https://arize.com/blog/the-evolution-of-the-internals-of-coding-agent-harnesses/
- LangChain, The Anatomy of an Agent Harness, 10 Mar 2026: https://www.langchain.com/blog/the-anatomy-of-an-agent-harness
- Dan MacKinlay, Agent harness design, Jul 2026: https://danmackinlay.name/notebook/agent_harness_design.html

**Papers**

- ReAct, arXiv:2210.03629
- Self-Consistency, arXiv:2203.11171
- Reflexion, arXiv:2303.11366
- Let's Verify Step by Step, arXiv:2305.20050
- Chain-of-Verification, arXiv:2309.11495
- Large Language Models Cannot Self-Correct Reasoning Yet, arXiv:2310.01798
- Agentless, arXiv:2407.01489
- SWE-agent, arXiv:2405.15793
- A Minimal Agent for Automated Theorem Proving, arXiv:2602.24273
- ALCE, arXiv:2305.14627
- FActScore, arXiv:2305.14251
- From Fluent to Verifiable (claim-level auditability), arXiv:2602.13855
- Who is the Agent to Blame?, arXiv:2608.24306
- TRACER, arXiv:2605.09934
- Not what you've signed up for (indirect prompt injection), arXiv:2302.12173
- AgentDojo, arXiv:2406.13352
- Design Patterns for Securing LLM Agents against Prompt Injections, arXiv:2506.08837
- CaMeL, Defeating Prompt Injections by Design, arXiv:2503.18813 (SaTML 2026)
- ToolEmu, arXiv:2309.15817
- AI Control, arXiv:2312.06942
- tau-bench, arXiv:2406.12045
- Why Do Multi-Agent LLM Systems Fail?, arXiv:2503.13657
- Approve What, Exactly?, arXiv:2610.21063
- CapProof, arXiv:2612.28569
- Access Control for Agentic AI: From Permissions to Effects, arXiv:2611.40914
- AgentCap, arXiv:2611.00729
- MiniScope, arXiv:2512.11147
- Rethinking Access Control for AI Agents, arXiv:2611.06764

**What each paper is worth.** Strong and replicated: self-correction without external feedback fails; process supervision beats outcome supervision for verifiers; citation recall of current systems is poor. Documented behavior rather than claims: LangGraph's re-execution on resume, Claude Code's rule semantics, Goose's annotation trust. One paper's claim, evaluated on its own benchmark: CaMeL's guarantee and its 77.3% utility, AgentCap and CapProof's results, MiniScope's confirmation reduction, ASU's audit and proof, TRACER's provenance scheme, Freehand's Terminal-Bench numbers.
