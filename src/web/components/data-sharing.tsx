import type { ReactNode } from 'react';
import {
  ArrowUpRight,
  ChartColumn,
  Globe2,
  LockKeyhole,
  MessageSquareText,
  type IconComponent,
} from './icons';
import {
  Button,
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogTitle,
  DialogTrigger,
} from './ui';

const detailsUrl =
  'https://github.com/Ansygroup/mute/blob/main/docs/src/content/docs/trust/privacy.md';

function Item({
  icon: Icon,
  title,
  state,
  children,
}: {
  icon: IconComponent;
  title: string;
  state?: string;
  children: ReactNode;
}) {
  return (
    <li>
      <Icon size={20} aria-hidden="true" />
      <div>
        <p className="data-sharing-title">
          <strong>{title}</strong>
          {state && <span>{state}</span>}
        </p>
        <p>{children}</p>
      </div>
    </li>
  );
}

const state = (on: boolean) => (on ? 'On' : 'Off');

export function DataSharing({
  usage,
  traces,
  className,
}: {
  usage?: boolean;
  traces?: boolean;
  className?: string;
}) {
  return (
    <Dialog>
      <DialogTrigger asChild>
        <button type="button" className={className}>
          How Mute uses your data
        </button>
      </DialogTrigger>
      <DialogContent className="data-sharing">
        <DialogTitle>How Mute uses your data</DialogTitle>
        <DialogDescription>
          These switches control usage data and conversation traces. Nothing leaves this computer
          unless whoever runs this copy of Mute sets up a service to send it to. The model you
          choose always receives your messages.
        </DialogDescription>
        <ul>
          {usage !== undefined && (
            <Item icon={ChartColumn} title="Usage data" state={state(usage)}>
              Off by default, and this copy of Mute has no analytics destination, so nothing leaves
              this computer. If whoever runs it adds one, they decide what is shared, and that
              operator then receives feature use, task types, failures, fixed About you choices,
              survey answers as entered and browser details. Chat messages, memory and screen
              recordings stay out. Your email needs separate consent.
            </Item>
          )}
          {traces !== undefined && (
            <Item icon={MessageSquareText} title="Conversation traces" state={state(traces)}>
              Off by default, and unavailable here until whoever runs this copy of Mute sets up a
              trace service. With one, its operator receives conversations and app results and sets
              its own retention. Mute removes personal details it recognizes, and traces can still
              identify you. Traces carry a stable analytics ID whenever they are on, even with usage
              sharing off, so they can be linked across conversations.
            </Item>
          )}
          <Item icon={Globe2} title="Your models and connected apps">
            Your messages go to the model you choose. With the free endpoint they go to
            text.pollinations.ai, outside this computer; a key or server of your own sends them to
            that provider instead. App connections are unavailable until whoever runs this copy of
            Mute sets up a connection service, and then that service and Composio carry the app
            calls your work needs, including email content.
          </Item>
          <Item icon={LockKeyhole} title="Saved passwords and cards">
            Encrypted in Vault on your Mute computer or server. Mute fills secret values on websites
            for sign-ins and payments you allow. Tools that fill saved values do not return them to
            the model. Private content visible in screenshots can still reach your model services.
          </Item>
        </ul>
        <p>
          A connection service processes the calls it carries and keeps metadata under its own
          rules. A trace service sets its own retention. Neither is a promise about a service this
          copy of Mute does not use.
        </p>
        <p>
          Turning a switch off stops new sends for that setting. A send already in progress can
          finish. To have data deleted, ask whoever runs the services this copy is set up with, or
          the person who runs this copy of Mute.
        </p>
        <div className="data-sharing-actions">
          <a href={detailsUrl} target="_blank" rel="noreferrer">
            Full details <ArrowUpRight size={14} aria-hidden="true" />
          </a>
          <DialogClose asChild>
            <Button>Got it</Button>
          </DialogClose>
        </div>
      </DialogContent>
    </Dialog>
  );
}
