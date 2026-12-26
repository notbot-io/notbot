import type { ReactNode } from 'react';
import type { AnswerChoices, QuestionAnswer } from '../../shared/answer-choices';
import { choiceAnswerText, writtenAnswer } from '../../shared/answer-text';
import './choice.css';

export function ChoiceBadge({
  index,
  on = false,
  children,
}: {
  index?: number;
  on?: boolean;
  children?: ReactNode;
}) {
  return (
    <span className="choice-card-badge" data-on={on ? '' : undefined} aria-hidden="true">
      {children ?? (index === undefined ? null : index + 1)}
    </span>
  );
}

export function ChoiceCopy({ label }: { label: string }) {
  const lines = label.split('\n');
  if (lines.length === 1) return <span className="choice-card-copy">{label}</span>;
  return (
    <span className="choice-card-copy">
      <strong>{lines[0]}</strong>
      <span className="choice-card-written">{lines.slice(1).join('\n')}</span>
    </span>
  );
}

export function ChoiceAnswer({
  choices,
  answer,
  title,
}: {
  choices: AnswerChoices;
  answer: QuestionAnswer & { text?: string };
  title?: ReactNode;
}) {
  const ids = 'choiceIds' in answer ? answer.choiceIds : [];
  const chosen = choices.options.filter((option) => ids.includes(option.id));
  const written = answer.text?.trim() || '';
  return (
    <section className="action-card choice-card action-card-settled" aria-label="Your answer">
      {title && (
        <div className="choice-card-heading">
          <div className="choice-card-title">{title}</div>
        </div>
      )}
      <div className="choice-card-list" role="group" aria-label="Your answer">
        {chosen.map((option, index) => (
          <div key={option.id} className="choice-card-row choice-card-chosen">
            <ChoiceBadge index={index} on />
            <ChoiceCopy label={choiceAnswerText([option])} />
          </div>
        ))}
        {written && (
          <div className="choice-card-row choice-card-chosen">
            <ChoiceBadge on>•</ChoiceBadge>
            <span className="choice-card-copy">{writtenAnswer(choices.options, written)}</span>
          </div>
        )}
      </div>
    </section>
  );
}
