/* The talk page: the conversation, inside the frame, built from the seam.

   It is a page of its own rather than a replacement for the app's chat. The app's
   chat holds attachments, presentations, reactions, the browser handoff and the
   approval cards, and none of those are here yet, so /talk is where the frame's
   conversation grows without taking anything away from what works. When the last of
   those five has a primitive, the route is where they land, and then the app's chat
   can go.

   What it draws comes from one place: GET /api/state through the seam, plus the text
   still arriving on the one event stream. No second read, no polling, no endpoint of
   its own. */
import { Fragment, useMemo, useState } from 'react';
import { createHear } from '../hear';
import { Ask, Empty, Line, Lines, Quiet, Say, Steps } from '../primitives';
import { useSeam } from '../use-server';
import { talkEmpty, talkRows, talkSteps, type TalkChoice } from '../talk';

/* The empty state's sentences are the page's own suggestions, said aloud rather than
   drawn as chips: three things this conversation is for. */
const canSay = [
  'what is on my plate today',
  'book me a table for four on thursday',
  'what did you do while I was out',
];

/* The choice card: the options as rows, because a row is the only shape a list has in
   the frame. Choosing sends the answer back the way the server opened it: through the
   interaction when there is one, and as the message's own answer when there is not. */
function ChoiceCard({ choice }: { choice: TalkChoice }) {
  const { choose, send } = useSeam();
  const [picked, setPicked] = useState<string[]>([]);
  const [error, setError] = useState('');
  const open = choice.state === 'open';
  const chosen = choice.state === 'answered' ? choice.chosen : picked;

  const answer = (optionIds: string[]) => {
    if (!optionIds.length) return;
    const labels = choice.options
      .filter((option) => optionIds.includes(option.id))
      .map((option) => option.label);
    const back = choice.interactionId
      ? choose(choice.interactionId, optionIds)
      : send(labels.join('\n'), { questionAnswer: { choiceIds: optionIds } });
    void back.catch((cause: Error) => setError(cause.message));
  };

  const pick = (id: string) => {
    setError('');
    if (!choice.multiple) {
      answer([id]);
      return;
    }
    setPicked((current) =>
      current.includes(id) ? current.filter((value) => value !== id) : [...current, id],
    );
  };

  return (
    <>
      <Lines>
        {choice.options.map((option) => (
          <Line
            key={option.id}
            label={option.label}
            detail={option.detail}
            state={chosen.includes(option.id) ? { word: 'Chosen', kind: 'done' } : undefined}
            onSelect={open ? () => pick(option.id) : undefined}
          />
        ))}
        {open && choice.multiple && picked.length > 0 && (
          <Line
            label={picked.length === 1 ? 'Send this answer' : `Send these ${picked.length} answers`}
            onSelect={() => answer(picked)}
          />
        )}
        {choice.state === 'closed' && <Line label="This is no longer open." />}
      </Lines>
      {error && <Quiet kind="error">{error}</Quiet>}
    </>
  );
}

export function Talk() {
  const { state, error, streams, answerApproval } = useSeam();
  // One microphone for the page, and the approval card records through it: a spoken yes is heard
  // rather than assumed from how long the circle was held.
  const hear = useMemo(() => createHear(), []);

  if (!state) {
    return (
      <div className="frame-page talk">
        {error ? <Quiet kind="error">{error}</Quiet> : <Quiet>Reading the conversation.</Quiet>}
      </div>
    );
  }

  const rows = talkRows(state.messages, streams);
  const steps = talkSteps(state.turns, state.activity);

  return (
    <div className="frame-page talk">
      {talkEmpty(rows) ? (
        <Empty
          title="Say something."
          lead="This is the conversation. Hold the circle, say it, and let go."
          says={canSay}
        />
      ) : (
        rows.map((row) => {
          const approval = row.approval;
          if (approval)
            return (
              <Ask
                key={row.id}
                state={approval.state}
                label={approval.label}
                question={approval.question}
                touches={approval.touches}
                failure={approval.failure}
                hear={hear}
                onAnswer={(approved) => void answerApproval(approval.id, approved)}
              />
            );
          return (
            <Fragment key={row.id}>
              {row.text ? <Say from={row.from}>{row.text}</Say> : null}
              {row.choice ? <ChoiceCard choice={row.choice} /> : null}
            </Fragment>
          );
        })
      )}
      {steps && <Steps title={steps.title} count={steps.count} steps={steps.steps} />}
      {error && <Quiet kind="error">{error}</Quiet>}
    </div>
  );
}
