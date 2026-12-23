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
import { Ask, Empty, Quiet, Say, Steps } from '../primitives';
import { useSeam } from '../use-server';
import { talkEmpty, talkRows, talkSteps } from '../talk';

/* The empty state's sentences are the page's own suggestions, said aloud rather than
   drawn as chips: three things this conversation is for. */
const canSay = [
  'what is on my plate today',
  'book me a table for four on thursday',
  'what did you do while I was out',
];

export function Talk() {
  const { state, error, streams, answerApproval } = useSeam();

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
                label={approval.label}
                question={approval.question}
                touches={approval.touches}
                onAnswer={(approved) => void answerApproval(approval.id, approved)}
              />
            );
          return (
            <Say key={row.id} from={row.from}>
              {row.text}
            </Say>
          );
        })
      )}
      {steps && <Steps title={steps.title} count={steps.count} steps={steps.steps} />}
      {error && <Quiet kind="error">{error}</Quiet>}
    </div>
  );
}
