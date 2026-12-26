import { useEffect, useState } from 'react';
import type { GoalPlan, GoalPlanCategory } from '../../shared/agent';
import { goalPlanStatusLabels } from '../../shared/agent';
import { usePageData } from '../hooks/use-page-data';
import { errorMessage, post } from '../lib/api';
import { navigate } from '../lib/navigation';
import { Button, Input, Notice, Loading } from '../ui/ui';
import {
  CircleAlert,
  CircleCheck,
  CircleDashed,
  ListChecks,
  LoaderCircle,
  Pause,
  Play,
  RotateCcw,
  X,
} from '../ui/icons';
import './agent-panels.css';

const categoryLabels: Record<GoalPlanCategory, string> = {
  research: 'Research',
  comparison: 'Comparison',
  itinerary: 'Itinerary',
  inbox: 'Inbox triage',
  files: 'Files & repo',
  general: 'General',
};

function formatTime(value: string) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
}

function PlanCard({
  plan,
  busy,
  onAction,
}: {
  plan: GoalPlan;
  busy: string | null;
  onAction(action: 'pause' | 'resume' | 'retry' | 'cancel'): void;
}) {
  const active = plan.status === 'active';
  const waiting = active && plan.turnStatus === 'waiting';
  const finished = plan.status === 'done' || plan.status === 'cancelled';
  return (
    <article className="goal-plan-card" data-status={plan.status}>
      <header>
        <div>
          <h4>{plan.goal}</h4>
          <p className="goal-plan-meta">
            {categoryLabels[plan.category]} · {goalPlanStatusLabels[plan.status]} ·{' '}
            {formatTime(plan.updatedAt)}
          </p>
        </div>
        {active && (
          <span className="goal-plan-badge" data-waiting={waiting || undefined}>
            {waiting ? 'Waiting for you' : 'Running'}
          </span>
        )}
      </header>
      <ol className="goal-plan-steps">
        {plan.steps.map((step, index) => (
          <li key={`${index}:${step.title}`} data-status={step.status}>
            <span className="goal-step-icon" aria-hidden="true">
              {step.status === 'done' ? (
                <CircleCheck size={16} />
              ) : step.status === 'active' && active ? (
                <LoaderCircle size={16} className="spin" />
              ) : step.status === 'failed' ? (
                <CircleAlert size={15} />
              ) : (
                <CircleDashed size={15} />
              )}
            </span>
            <span>{step.title}</span>
          </li>
        ))}
      </ol>
      {waiting && (
        <div className="goal-plan-waiting">
          <p>
            {plan.waitingReason === 'approval'
              ? 'NotBot is waiting for your approval before continuing.'
              : 'NotBot asked a question or needs input to continue.'}
          </p>
          {plan.waitingReason === 'approval' && (
            <Button variant="outline" size="sm" onClick={() => navigate('/agent')}>
              Open approval queue
            </Button>
          )}
        </div>
      )}
      <div className="goal-plan-actions">
        {active && (
          <Button
            variant="outline"
            size="sm"
            disabled={Boolean(busy)}
            onClick={() => onAction('pause')}
          >
            <Pause size={13} aria-hidden="true" />
            {busy === 'pause' ? 'Pausing…' : 'Pause'}
          </Button>
        )}
        {(plan.status === 'paused' || plan.status === 'failed') && (
          <Button
            variant="outline"
            size="sm"
            disabled={Boolean(busy)}
            onClick={() => onAction('resume')}
          >
            <Play size={13} aria-hidden="true" />
            {busy === 'resume' ? 'Resuming…' : 'Resume'}
          </Button>
        )}
        {!finished && plan.status !== 'paused' && (
          <Button
            variant="outline"
            size="sm"
            disabled={Boolean(busy)}
            onClick={() => onAction('retry')}
          >
            <RotateCcw size={13} aria-hidden="true" />
            {busy === 'retry' ? 'Retrying…' : 'Retry'}
          </Button>
        )}
        {!finished && (
          <Button
            variant="ghost"
            size="sm"
            disabled={Boolean(busy)}
            onClick={() => onAction('cancel')}
          >
            <X size={13} aria-hidden="true" />
            {busy === 'cancel' ? 'Stopping…' : 'Cancel'}
          </Button>
        )}
      </div>
    </article>
  );
}

export function GoalPlannerPanel({ onClose }: { onClose(): void }) {
  const { data, error, refresh, update, loading } = usePageData<{ plans: GoalPlan[] }>(
    '/api/agent/plans',
  );
  const [goal, setGoal] = useState('');
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState('');
  const [busy, setBusy] = useState<{ id: string; action: string } | null>(null);
  const [actionError, setActionError] = useState('');

  useEffect(() => {
    const timer = window.setInterval(() => void refresh(), 2500);
    return () => window.clearInterval(timer);
  }, [refresh]);

  async function createPlan() {
    const trimmed = goal.trim();
    if (creating || trimmed.length < 3) return;
    setCreating(true);
    setCreateError('');
    try {
      const result = await post<{ plan: GoalPlan }>('/api/agent/plans', { goal: trimmed });
      setGoal('');
      update((current) => ({
        plans: [
          result.plan,
          ...(current?.plans ?? []).filter((plan) => plan.id !== result.plan.id),
        ],
      }));
    } catch (cause) {
      setCreateError(errorMessage(cause));
    } finally {
      setCreating(false);
    }
  }

  async function act(plan: GoalPlan, action: 'pause' | 'resume' | 'retry' | 'cancel') {
    if (busy) return;
    setBusy({ id: plan.id, action });
    setActionError('');
    try {
      const result = await post<{ plan: GoalPlan }>(`/api/agent/plans/${plan.id}/${action}`, {});
      update((current) => ({
        plans: (current?.plans ?? []).map((item) =>
          item.id === result.plan.id ? result.plan : item,
        ),
      }));
      void refresh();
    } catch (cause) {
      setActionError(errorMessage(cause));
    } finally {
      setBusy(null);
    }
  }

  const plans = data?.plans ?? [];
  return (
    <aside className="agent-side-panel" aria-label="Goal planner">
      <header className="agent-side-head">
        <div>
          <span className="agent-side-kicker">Multi-step work</span>
          <h2>Goal planner</h2>
        </div>
        <Button variant="ghost" size="icon" aria-label="Close goal planner" onClick={onClose}>
          <X size={16} aria-hidden="true" />
        </Button>
      </header>
      <div className="agent-side-body">
        <p className="agent-side-note">
          Break a goal into observable steps. NotBot starts a chat run with the checklist; pause or
          cancel stops the current work, and every external action still asks first.
        </p>
        <div className="goal-plan-create">
          <label className="goal-plan-field">
            <span>Goal</span>
            <Input
              value={goal}
              maxLength={2000}
              placeholder="Research, compare, plan a trip, triage inbox, edit a repo…"
              onChange={(event) => setGoal(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter') {
                  event.preventDefault();
                  void createPlan();
                }
              }}
            />
          </label>
          <Button
            size="sm"
            disabled={creating || goal.trim().length < 3}
            onClick={() => void createPlan()}
          >
            <ListChecks size={14} aria-hidden="true" />
            {creating ? 'Planning…' : 'Plan goal'}
          </Button>
        </div>
        {createError && <Notice>{createError}</Notice>}
        {actionError && <Notice>{actionError}</Notice>}
        {error && <Notice>{error}</Notice>}
        {loading && !data ? (
          <Loading label="Loading plans…" />
        ) : plans.length === 0 ? (
          <div className="goal-plan-empty">
            <strong>No goal plans yet.</strong>
            <p>Describe a goal above to turn it into a step-by-step plan for this chat.</p>
          </div>
        ) : (
          <div className="goal-plan-list">
            {plans.map((plan) => (
              <PlanCard
                key={plan.id}
                plan={plan}
                busy={busy?.id === plan.id ? busy.action : null}
                onAction={(action) => void act(plan, action)}
              />
            ))}
          </div>
        )}
      </div>
    </aside>
  );
}
