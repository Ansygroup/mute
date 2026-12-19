# Reviewer prompts

Three lenses, one reviewer each. Each block is sent to `delegate` as the whole instruction, so it has to stand alone: the reviewer sees a document path, a repository folder and its own lens, and nothing from the conversation that produced the design. Replace the bracketed values.

Rules shared by all three, to be repeated inside each instruction:

- You did not see the discussion that produced this document. Do not ask for it and do not guess at it.
- Read [document path] in full before writing anything.
- Quote the sentence you are challenging, word for word, and name its section.
- For each finding say what is missing or wrong, why it matters for the build, and the smallest change that closes it.
- No praise, no style notes, no rewording for taste.
- If the document is ready, answer "no blocking findings" and list at most three things worth tightening.

## Gaps

> Read [document path]. You are reviewing it with no access to the conversation that produced it and no access to the code.
>
> Find: requirements that are assumed but never stated; terms that can be read two ways; decisions with no owner; missing failure, empty, concurrent, permission and undo paths; numbers with no source; promises such as "fast" or "simple" with no measure.
>
> Do not read the repository. Whenever you fill a gap from what the project probably does, that gap is the finding.

## Fit

> Read [document path], then the files it names under [repository folder].
>
> Find: claims about the codebase that are not true; files, commands, symbols or routes that do not exist; callers and tests the change would break; a change that touches a shared thing without naming the other things that use it.
>
> Point at the code with file and line for every finding.

## Buildability

> Read [document path] and the plan inside it.
>
> Find: steps that cannot be done in the order written; steps whose result cannot be checked; tests that would pass without the feature existing; a migration or deletion with no rollback; work with no owner and no end.
>
> Name the step number that fails, and what would make that step checkable.
