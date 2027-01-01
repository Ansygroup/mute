// The child half of the image preparation: a process whose only job is the 3 GB gunzip.
//
// It is forked with `utilityProcess.fork` from the main process, and it reports the four states the
// window already knows - queued, preparing, prepared, failed - so nothing about what a person sees
// changes. What changes is which thread does the work: the file opens that held the main thread for
// 22,752 ms on 2027-01-01 happen here instead.
import { expandImage } from '../runtime/prepare-image-core.mjs';

const port = process.parentPort;

function send(message) {
  try {
    port?.postMessage(message);
  } catch {
    // A parent that has gone away is not this process's problem to report.
  }
}

async function main() {
  const job = await new Promise((accept) => {
    port?.once('message', (event) => accept(event?.data ?? event));
  });
  if (!job?.archive || !job?.image || !Number.isFinite(job?.expandedBytes)) {
    send({ type: 'failed', message: 'The image job was not understood.', retryable: false });
    return;
  }
  send({ type: 'state', state: 'queued' });
  send({ type: 'state', state: 'preparing' });
  let last = 0;
  try {
    const { expanded } = await expandImage({
      archive: job.archive,
      image: job.image,
      expandedBytes: job.expandedBytes,
      report: ({ expanded: done, of }) => {
        // One message a second at most: the window draws a percentage, not every chunk.
        const now = Date.now();
        if (now - last < 1_000) return;
        last = now;
        send({ type: 'progress', expanded: done, of });
      },
    });
    send({ type: 'state', state: 'prepared' });
    send({ type: 'done', expanded });
  } catch (error) {
    send({
      type: 'failed',
      message: error instanceof Error ? error.message : String(error),
      // A size failure is the same bytes every time; a transport failure may not be.
      retryable: error?.retryable !== false,
    });
  }
}

void main();
