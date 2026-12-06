import { PageTitle } from '../components/page-title';
import { taskTemplates } from '../lib/task-templates';

export function Templates({ onDraft }: { onDraft(text: string): void }) {
  return (
    <div className="content-page secondary-page templates-page">
      <header className="page-heading secondary-heading">
        <PageTitle path="/templates" />
      </header>
      <p className="templates-note">
        Pick one to start a message in chat. Edit it there; nothing is sent until you send it.
      </p>
      <ul className="template-list">
        {taskTemplates.map((template) => (
          <li key={template.id}>
            <button type="button" className="template-card" onClick={() => onDraft(template.brief)}>
              <span className="template-project">{template.project}</span>
              <span className="template-title">{template.title}</span>
              <span className="template-summary">{template.summary}</span>
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}
