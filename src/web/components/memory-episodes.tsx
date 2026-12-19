import { usePageData } from '../hooks/use-page-data';

interface Episode {
  id: string;
  at: string;
  project: string;
  asked: string;
  answered: string;
  tools: string[];
  files: string[];
  turn: string | null;
  message: string | null;
}

const when = (at: string) => {
  const date = new Date(at);
  return Number.isNaN(date.getTime()) ? at : date.toLocaleString();
};

/**
 * What Mute did, beside the notes it keeps.
 *
 * A memory the owner cannot see is one he will not trust, so every line shows the citation it
 * came from: the turn and the message, the time and the project, and the files it touched.
 */
export function MemoryEpisodes() {
  const { data, loading } = usePageData<{ episodes: Episode[] }>('/api/memory/episodes');
  const episodes = data?.episodes ?? [];
  return (
    <section className="memory-group memory-episodes" aria-label="What Mute did">
      <h4>What Mute did</h4>
      {episodes.length ? (
        <ul>
          {episodes.map((episode) => (
            <li key={episode.id} className="memory-import-note">
              <span>
                <span className="memory-row-meta">
                  {when(episode.at)}
                  {episode.project ? ` · ${episode.project}` : ''}
                </span>{' '}
                {episode.asked}
                {episode.answered ? ` → ${episode.answered}` : ''}
                {episode.files.length ? (
                  <span className="memory-row-meta"> · {episode.files.join(', ')}</span>
                ) : null}
                <span className="memory-row-meta">
                  {episode.turn ? ` · turn ${episode.turn.slice(0, 8)}` : ''}
                  {episode.message ? ` · message ${episode.message.slice(0, 8)}` : ''}
                </span>
              </span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="memory-empty">{loading ? 'Loading…' : 'Nothing yet.'}</p>
      )}
    </section>
  );
}
