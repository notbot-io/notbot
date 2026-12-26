import { useCallback, useEffect, useRef, useState } from 'react';
import {
  autoReplyActivityStatusLabels,
  autoReplyChannelNames,
  autoReplyChannelStateLabels,
  autoReplyChannels,
  autoReplyModeLabels,
  autoReplyModes,
  autoReplyToneLabels,
  autoReplyTones,
  type AutoReplyChannel,
  type AutoReplyChannelConfig,
  type AutoReplyChannelPatch,
  type AutoReplyDryRunResponse,
  type AutoReplyOverview,
} from '../../shared/auto-reply';
import { api, apiResponse, errorMessage, post } from '../lib/api';
import { Button, Input, Notice } from '../ui/controls';
import { Download, Play, Send, Trash2 } from '../ui/common-icons';
import { UpcomingCloudBadge } from '../components/upcoming-cloud';
import './auto-reply.css';

const dayLabels = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

type ChannelForm = {
  mode: AutoReplyChannelConfig['mode'];
  tone: AutoReplyChannelConfig['tone'];
  instructions: string;
  timezone: string;
  workingEnabled: boolean;
  workingStart: string;
  workingEnd: string;
  workingDays: number[];
  quietEnabled: boolean;
  quietStart: string;
  quietEnd: string;
  cooldownSeconds: string;
  maxRepliesPerHour: string;
  duplicateWindowMinutes: string;
  allowedSenders: string;
  blockedSenders: string;
  blockedKeywords: string;
  knowledgeEnabled: boolean;
  includePromotions: boolean;
  allowGroups: boolean;
  pageId: string;
};

function formOf(config: AutoReplyChannelConfig): ChannelForm {
  return {
    mode: config.mode,
    tone: config.tone,
    instructions: config.instructions,
    timezone: config.timezone,
    workingEnabled: config.workingHours.enabled,
    workingStart: config.workingHours.start,
    workingEnd: config.workingHours.end,
    workingDays: config.workingHours.days,
    quietEnabled: config.quietHours.enabled,
    quietStart: config.quietHours.start,
    quietEnd: config.quietHours.end,
    cooldownSeconds: String(config.cooldownSeconds),
    maxRepliesPerHour: String(config.maxRepliesPerHour),
    duplicateWindowMinutes: String(config.duplicateWindowMinutes),
    allowedSenders: config.allowedSenders.join('\n'),
    blockedSenders: config.blockedSenders.join('\n'),
    blockedKeywords: config.blockedKeywords.join('\n'),
    knowledgeEnabled: config.knowledgeEnabled,
    includePromotions: config.includePromotions,
    allowGroups: config.allowGroups,
    pageId: config.pageId ?? '',
  };
}

function linesOf(value: string) {
  return value
    .split(/[\n,]+/)
    .map((line) => line.trim())
    .filter(Boolean);
}

function patchOf(form: ChannelForm): AutoReplyChannelPatch {
  return {
    mode: form.mode,
    tone: form.tone,
    instructions: form.instructions,
    timezone: form.timezone.trim(),
    workingHours: {
      enabled: form.workingEnabled,
      start: form.workingStart,
      end: form.workingEnd,
      days: [...form.workingDays].sort((left, right) => left - right),
    },
    quietHours: {
      enabled: form.quietEnabled,
      start: form.quietStart,
      end: form.quietEnd,
    },
    cooldownSeconds: Math.max(0, Math.trunc(Number(form.cooldownSeconds) || 0)),
    maxRepliesPerHour: Math.max(1, Math.trunc(Number(form.maxRepliesPerHour) || 1)),
    duplicateWindowMinutes: Math.max(1, Math.trunc(Number(form.duplicateWindowMinutes) || 1)),
    allowedSenders: linesOf(form.allowedSenders),
    blockedSenders: linesOf(form.blockedSenders),
    blockedKeywords: linesOf(form.blockedKeywords),
    knowledgeEnabled: form.knowledgeEnabled,
    includePromotions: form.includePromotions,
    allowGroups: form.allowGroups,
    pageId: form.pageId.trim(),
  };
}

function formatTime(value: string) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
}

function stateOfStatus(status: AutoReplyOverview['statuses'][number]) {
  return status.state === 'connected' ? 'connected' : status.state;
}

export function AutoReply() {
  const [overview, setOverview] = useState<AutoReplyOverview | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState('');
  const [selected, setSelected] = useState<AutoReplyChannel>('gmail');
  const [form, setForm] = useState<ChannelForm | null>(null);
  const [sandboxChannel, setSandboxChannel] = useState<AutoReplyChannel>('gmail');
  const [sandboxSender, setSandboxSender] = useState('');
  const [sandboxSubject, setSandboxSubject] = useState('');
  const [sandboxMessage, setSandboxMessage] = useState(
    'Hello, I have a question about your services.',
  );
  const [sandboxResult, setSandboxResult] = useState<AutoReplyDryRunResponse | null>(null);
  const [confirmClear, setConfirmClear] = useState(false);
  const active = useRef(true);

  const load = useCallback(async () => {
    try {
      const next = await api<AutoReplyOverview>('/api/auto-reply');
      if (!active.current) return;
      setOverview(next);
    } catch (cause) {
      if (active.current) setError(errorMessage(cause));
    }
  }, []);

  useEffect(() => {
    active.current = true;
    void load();
    const visible = () => {
      if (document.visibilityState === 'visible') void load();
    };
    const timer = window.setInterval(() => void load(), 15_000);
    document.addEventListener('visibilitychange', visible);
    window.addEventListener('focus', visible);
    return () => {
      active.current = false;
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', visible);
      window.removeEventListener('focus', visible);
    };
  }, [load]);

  useEffect(() => {
    if (overview && !form) setForm(formOf(overview.config.channels[selected]));
  }, [overview, form, selected]);

  function selectChannel(channel: AutoReplyChannel) {
    setSelected(channel);
    setForm(overview ? formOf(overview.config.channels[channel]) : null);
  }

  function set<K extends keyof ChannelForm>(key: K, value: ChannelForm[K]) {
    setForm((current) => (current ? { ...current, [key]: value } : current));
  }

  async function run(label: string, action: () => Promise<void>) {
    if (busy) return;
    setBusy(label);
    setError('');
    setNotice('');
    try {
      await action();
    } catch (cause) {
      const message = errorMessage(cause);
      await load();
      if (active.current) setError(message);
    } finally {
      if (active.current) setBusy('');
    }
  }

  const saveChannel = () =>
    run('save', async () => {
      if (!form) return;
      const next = await api<AutoReplyOverview>(`/api/auto-reply/channels/${selected}`, {
        method: 'PUT',
        body: JSON.stringify(patchOf(form)),
      });
      if (!active.current) return;
      setOverview(next);
      setForm(formOf(next.config.channels[selected]));
      setNotice(`${autoReplyChannelNames[selected]} settings saved on this computer.`);
    });

  const togglePause = () =>
    run('pause', async () => {
      if (!overview) return;
      const next = await post<AutoReplyOverview>('/api/auto-reply/pause', {
        paused: !overview.config.paused,
      });
      if (!active.current) return;
      setOverview(next);
      setNotice(next.config.paused ? 'All auto-replies are paused.' : 'Auto-replies are running.');
    });

  const runTest = () =>
    run('test', async () => {
      const message = sandboxMessage.trim();
      if (!message) {
        setError('Write a sample message before you run the test.');
        return;
      }
      const result = await post<AutoReplyDryRunResponse>('/api/auto-reply/dry-run', {
        channel: sandboxChannel,
        message,
        ...(sandboxSender.trim() ? { sender: sandboxSender.trim() } : {}),
        ...(sandboxSubject.trim() ? { subject: sandboxSubject.trim() } : {}),
      });
      if (active.current) setSandboxResult(result);
    });

  const approveDraft = (id: string) =>
    run(id, async () => {
      const next = await post<AutoReplyOverview>(`/api/auto-reply/activity/${id}/approve`);
      if (!active.current) return;
      setOverview(next);
      setNotice('Reply approved and sent.');
    });

  const discardDraft = (id: string) =>
    run(id, async () => {
      const next = await post<AutoReplyOverview>(`/api/auto-reply/activity/${id}/discard`);
      if (!active.current) return;
      setOverview(next);
      setNotice('Draft discarded.');
    });

  const clearActivity = () =>
    run('clear', async () => {
      const next = await post<AutoReplyOverview>('/api/auto-reply/activity/clear');
      if (active.current) {
        setOverview(next);
        setConfirmClear(false);
        setNotice('Auto-reply activity cleared.');
      }
    });

  const exportActivity = () =>
    run('export', async () => {
      const response = await apiResponse('/api/auto-reply/activity/export');
      const blob = await response.blob();
      const disposition = response.headers.get('Content-Disposition') ?? '';
      const name = /filename="([^"]+)"/.exec(disposition)?.[1] ?? 'notbot-auto-reply-activity.json';
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = name;
      document.body.append(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    });

  const selectedStatus = overview?.statuses.find((item) => item.channel === selected);

  return (
    <div className="content-page secondary-page auto-reply-page">
      <header className="secondary-heading auto-reply-heading">
        <div>
          <h1>Auto-Reply</h1>
          <p>Local replies for Gmail, WhatsApp, Facebook Messenger, Instagram and Telegram.</p>
        </div>
        <div className="auto-reply-heading-actions">
          <span className="auto-reply-cloud">
            <UpcomingCloudBadge /> Cloud sync is upcoming. Polling, webhooks and replies run on this
            computer.
          </span>
          <Button
            variant={overview?.config.paused ? 'default' : 'destructive'}
            onClick={() => void togglePause()}
            disabled={!overview || Boolean(busy)}
          >
            {overview?.config.paused ? 'Resume all auto-replies' : 'Pause all auto-replies'}
          </Button>
        </div>
      </header>

      {error && <Notice kind="error">{error}</Notice>}
      {notice && <Notice kind="success">{notice}</Notice>}
      {overview?.config.paused && (
        <Notice kind="info">
          All auto-replies are paused. New messages are recorded as ignored until you resume.
        </Notice>
      )}
      {overview && overview.counts.drafts > 0 && (
        <Notice kind="info">
          {overview.counts.drafts === 1
            ? '1 draft waits for your approval below.'
            : `${overview.counts.drafts} drafts wait for your approval below.`}
        </Notice>
      )}

      {!overview ? (
        <p className="auto-reply-empty">Loading auto-reply settings…</p>
      ) : (
        <>
          <section className="auto-reply-section" aria-label="Channel status">
            <h2>Channels</h2>
            <div className="auto-reply-cards">
              {overview.statuses.map((status) => (
                <button
                  type="button"
                  key={status.channel}
                  className={`auto-reply-card${selected === status.channel ? ' auto-reply-card-active' : ''}`}
                  aria-pressed={selected === status.channel}
                  onClick={() => selectChannel(status.channel)}
                >
                  <span className="auto-reply-card-name">
                    {autoReplyChannelNames[status.channel]}
                  </span>
                  <span className="auto-reply-state" data-state={stateOfStatus(status)}>
                    {autoReplyChannelStateLabels[status.state]}
                  </span>
                  <span className="auto-reply-card-mode">{autoReplyModeLabels[status.mode]}</span>
                  <span className="auto-reply-card-detail">{status.detail}</span>
                  {status.account && (
                    <span className="auto-reply-card-account">{status.account}</span>
                  )}
                </button>
              ))}
            </div>
          </section>

          {form && (
            <section
              className="auto-reply-section auto-reply-config"
              aria-label={`${autoReplyChannelNames[selected]} settings`}
            >
              <div className="auto-reply-section-head">
                <h2>{autoReplyChannelNames[selected]} settings</h2>
                {selectedStatus && (
                  <span className="auto-reply-state" data-state={stateOfStatus(selectedStatus)}>
                    {autoReplyChannelStateLabels[selectedStatus.state]}
                  </span>
                )}
              </div>
              <div className="auto-reply-grid">
                <label className="auto-reply-field">
                  <span>Safe mode</span>
                  <select
                    value={form.mode}
                    onChange={(event) =>
                      set('mode', event.target.value as AutoReplyChannelConfig['mode'])
                    }
                  >
                    {autoReplyModes.map((mode) => (
                      <option key={mode} value={mode}>
                        {autoReplyModeLabels[mode]}
                      </option>
                    ))}
                  </select>
                  <small>
                    Off ignores new messages. Draft Only saves replies for your approval. Auto-Send
                    sends replies on its own.
                  </small>
                </label>
                <label className="auto-reply-field">
                  <span>Tone</span>
                  <select
                    value={form.tone}
                    onChange={(event) =>
                      set('tone', event.target.value as AutoReplyChannelConfig['tone'])
                    }
                  >
                    {autoReplyTones.map((tone) => (
                      <option key={tone} value={tone}>
                        {autoReplyToneLabels[tone]}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="auto-reply-field auto-reply-field-wide">
                  <span>Prompt and tone instructions</span>
                  <textarea
                    className="auto-reply-textarea"
                    rows={3}
                    maxLength={4000}
                    value={form.instructions}
                    placeholder="For example: Answer in English. Mention that we reply within one business day."
                    onChange={(event) => set('instructions', event.target.value)}
                  />
                </label>
                <label className="auto-reply-field">
                  <span>Time zone</span>
                  <Input
                    value={form.timezone}
                    onChange={(event) => set('timezone', event.target.value)}
                    placeholder="UTC"
                  />
                </label>
                <label className="auto-reply-field">
                  <span>Cooldown seconds</span>
                  <Input
                    type="number"
                    min={0}
                    max={86400}
                    value={form.cooldownSeconds}
                    onChange={(event) => set('cooldownSeconds', event.target.value)}
                  />
                </label>
                <label className="auto-reply-field">
                  <span>Max replies per hour</span>
                  <Input
                    type="number"
                    min={1}
                    max={120}
                    value={form.maxRepliesPerHour}
                    onChange={(event) => set('maxRepliesPerHour', event.target.value)}
                  />
                </label>
                <label className="auto-reply-field">
                  <span>Duplicate thread window (minutes)</span>
                  <Input
                    type="number"
                    min={1}
                    max={1440}
                    value={form.duplicateWindowMinutes}
                    onChange={(event) => set('duplicateWindowMinutes', event.target.value)}
                  />
                </label>
              </div>

              <div className="auto-reply-toggles">
                <label className="auto-reply-check">
                  <input
                    type="checkbox"
                    checked={form.knowledgeEnabled}
                    onChange={(event) => set('knowledgeEnabled', event.target.checked)}
                  />
                  <span>Ground replies in Local Knowledge</span>
                </label>
                {selected === 'gmail' && (
                  <label className="auto-reply-check">
                    <input
                      type="checkbox"
                      checked={form.includePromotions}
                      onChange={(event) => set('includePromotions', event.target.checked)}
                    />
                    <span>Include Gmail promotions (off by default)</span>
                  </label>
                )}
                {selected === 'telegram' && (
                  <label className="auto-reply-check">
                    <input
                      type="checkbox"
                      checked={form.allowGroups}
                      onChange={(event) => set('allowGroups', event.target.checked)}
                    />
                    <span>Allow Telegram group chats (off by default)</span>
                  </label>
                )}
              </div>

              <div className="auto-reply-grid">
                <div className="auto-reply-field">
                  <span>Working hours</span>
                  <label className="auto-reply-check">
                    <input
                      type="checkbox"
                      checked={form.workingEnabled}
                      onChange={(event) => set('workingEnabled', event.target.checked)}
                    />
                    <span>Only reply during working hours</span>
                  </label>
                  <div className="auto-reply-times">
                    <label>
                      <span>Start</span>
                      <Input
                        type="time"
                        value={form.workingStart}
                        onChange={(event) => set('workingStart', event.target.value)}
                      />
                    </label>
                    <label>
                      <span>End</span>
                      <Input
                        type="time"
                        value={form.workingEnd}
                        onChange={(event) => set('workingEnd', event.target.value)}
                      />
                    </label>
                  </div>
                  <div className="auto-reply-days">
                    {dayLabels.map((label, index) => (
                      <label key={label} className="auto-reply-day">
                        <input
                          type="checkbox"
                          checked={form.workingDays.includes(index)}
                          onChange={(event) =>
                            set(
                              'workingDays',
                              event.target.checked
                                ? [...form.workingDays, index]
                                : form.workingDays.filter((day) => day !== index),
                            )
                          }
                        />
                        <span>{label}</span>
                      </label>
                    ))}
                  </div>
                </div>
                <div className="auto-reply-field">
                  <span>Quiet hours</span>
                  <label className="auto-reply-check">
                    <input
                      type="checkbox"
                      checked={form.quietEnabled}
                      onChange={(event) => set('quietEnabled', event.target.checked)}
                    />
                    <span>Do not reply during quiet hours</span>
                  </label>
                  <div className="auto-reply-times">
                    <label>
                      <span>Start</span>
                      <Input
                        type="time"
                        value={form.quietStart}
                        onChange={(event) => set('quietStart', event.target.value)}
                      />
                    </label>
                    <label>
                      <span>End</span>
                      <Input
                        type="time"
                        value={form.quietEnd}
                        onChange={(event) => set('quietEnd', event.target.value)}
                      />
                    </label>
                  </div>
                </div>
              </div>

              <div className="auto-reply-grid">
                <label className="auto-reply-field">
                  <span>Allowed senders (one per line)</span>
                  <textarea
                    className="auto-reply-textarea"
                    rows={3}
                    value={form.allowedSenders}
                    placeholder="Leave empty to allow every sender except the block list."
                    onChange={(event) => set('allowedSenders', event.target.value)}
                  />
                  <small>Use an email address, a domain such as example.com, or a sender ID.</small>
                </label>
                <label className="auto-reply-field">
                  <span>Blocked senders (one per line)</span>
                  <textarea
                    className="auto-reply-textarea"
                    rows={3}
                    value={form.blockedSenders}
                    placeholder="no-reply@example.com"
                    onChange={(event) => set('blockedSenders', event.target.value)}
                  />
                </label>
                <label className="auto-reply-field">
                  <span>Blocked keywords (one per line)</span>
                  <textarea
                    className="auto-reply-textarea"
                    rows={3}
                    value={form.blockedKeywords}
                    placeholder="unsubscribe"
                    onChange={(event) => set('blockedKeywords', event.target.value)}
                  />
                </label>
                {selected === 'facebook' && (
                  <label className="auto-reply-field">
                    <span>Facebook Page ID (optional)</span>
                    <Input
                      value={form.pageId}
                      placeholder="All pages on the webhook"
                      onChange={(event) => set('pageId', event.target.value)}
                    />
                    <small>Set one Page ID to reply only to messages for that Page.</small>
                  </label>
                )}
              </div>

              <div className="auto-reply-save">
                <Button onClick={() => void saveChannel()} disabled={Boolean(busy)}>
                  {busy === 'save' ? 'Saving…' : `Save ${autoReplyChannelNames[selected]}`}
                </Button>
              </div>
            </section>
          )}

          <section className="auto-reply-section auto-reply-sandbox" aria-label="Test reply">
            <h2>Test-reply sandbox</h2>
            <p className="auto-reply-hint">
              Dry-run a sample message. NotBot checks the safety rules and writes a reply, but sends
              nothing and saves no activity.
            </p>
            <div className="auto-reply-grid">
              <label className="auto-reply-field">
                <span>Channel</span>
                <select
                  value={sandboxChannel}
                  onChange={(event) => setSandboxChannel(event.target.value as AutoReplyChannel)}
                >
                  {autoReplyChannels.map((channel) => (
                    <option key={channel} value={channel}>
                      {autoReplyChannelNames[channel]}
                    </option>
                  ))}
                </select>
              </label>
              <label className="auto-reply-field">
                <span>Sample sender (optional)</span>
                <Input
                  value={sandboxSender}
                  placeholder="customer@example.test"
                  onChange={(event) => setSandboxSender(event.target.value)}
                />
              </label>
              <label className="auto-reply-field">
                <span>Sample subject (optional)</span>
                <Input
                  value={sandboxSubject}
                  placeholder="Question about your services"
                  onChange={(event) => setSandboxSubject(event.target.value)}
                />
              </label>
              <label className="auto-reply-field auto-reply-field-wide">
                <span>Sample incoming message</span>
                <textarea
                  className="auto-reply-textarea"
                  rows={3}
                  maxLength={10000}
                  value={sandboxMessage}
                  onChange={(event) => setSandboxMessage(event.target.value)}
                />
              </label>
            </div>
            <div className="auto-reply-save">
              <Button variant="outline" onClick={() => void runTest()} disabled={Boolean(busy)}>
                <Play size={16} aria-hidden="true" />
                {busy === 'test' ? 'Testing…' : 'Run test'}
              </Button>
            </div>
            {sandboxResult && (
              <div className="auto-reply-sandbox-result">
                <div className="auto-reply-sandbox-head">
                  <strong>
                    {sandboxResult.blocked
                      ? 'Blocked by a safety rule'
                      : sandboxResult.outcome === 'send'
                        ? 'Would send automatically'
                        : sandboxResult.outcome === 'draft'
                          ? 'Would save as a draft'
                          : 'Preview only — auto-reply is off'}
                  </strong>
                  {sandboxResult.reason && <span>Reason: {sandboxResult.reason}</span>}
                </div>
                {sandboxResult.reply && (
                  <p className="auto-reply-sandbox-reply">{sandboxResult.reply}</p>
                )}
                {sandboxResult.knowledge.length > 0 && (
                  <p className="auto-reply-history-meta">
                    Local knowledge: {sandboxResult.knowledge.map((item) => item.title).join(', ')}
                  </p>
                )}
                <ul className="auto-reply-checks">
                  {sandboxResult.checks.map((check) => (
                    <li key={check.rule} data-passed={check.passed}>
                      <span>{check.passed ? 'Pass' : 'Blocked'}</span>
                      <code>{check.rule}</code>
                      <span className="auto-reply-check-detail">{check.detail}</span>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </section>

          <section className="auto-reply-section" aria-label="Activity log">
            <div className="auto-reply-section-head">
              <h2>Activity log</h2>
              <div className="auto-reply-activity-actions">
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => void exportActivity()}
                  disabled={Boolean(busy)}
                >
                  <Download size={14} aria-hidden="true" />
                  Export
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => setConfirmClear(true)}
                  disabled={Boolean(busy) || overview.activity.length === 0}
                >
                  <Trash2 size={14} aria-hidden="true" />
                  Clear
                </Button>
              </div>
            </div>
            {confirmClear && (
              <div className="auto-reply-confirm" role="group" aria-label="Confirm clear activity">
                <p>
                  Clear all auto-reply activity on this computer? Replies already sent stay sent.
                </p>
                <div className="auto-reply-activity-actions">
                  <Button
                    variant="destructive"
                    size="sm"
                    onClick={() => void clearActivity()}
                    disabled={Boolean(busy)}
                  >
                    Clear activity
                  </Button>
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => setConfirmClear(false)}
                    disabled={Boolean(busy)}
                  >
                    Keep activity
                  </Button>
                </div>
              </div>
            )}
            {overview.activity.length === 0 ? (
              <p className="auto-reply-empty">No auto-reply activity on this computer yet.</p>
            ) : (
              <ul className="auto-reply-history">
                {overview.activity.map((entry) => (
                  <li key={entry.id} className="auto-reply-history-item">
                    <div className="auto-reply-history-top">
                      <span className="auto-reply-state" data-status={entry.status}>
                        {autoReplyActivityStatusLabels[entry.status]}
                      </span>
                      <strong>{autoReplyChannelNames[entry.channel]}</strong>
                      <span className="auto-reply-history-sender">{entry.sender}</span>
                      <time>{formatTime(entry.createdAt)}</time>
                    </div>
                    <p className="auto-reply-history-incoming">
                      {entry.subject ? `${entry.subject} — ${entry.incoming}` : entry.incoming}
                    </p>
                    {entry.reply && (
                      <p className="auto-reply-history-reply">
                        <span>Reply</span> {entry.reply}
                      </p>
                    )}
                    {entry.reason && (
                      <p className="auto-reply-history-meta">Reason: {entry.reason}</p>
                    )}
                    {entry.error && <p className="auto-reply-history-meta">Error: {entry.error}</p>}
                    {entry.knowledge.length > 0 && (
                      <p className="auto-reply-history-meta">
                        Local knowledge: {entry.knowledge.map((item) => item.title).join(', ')}
                      </p>
                    )}
                    {entry.status === 'drafted' && (
                      <div className="auto-reply-history-actions">
                        <Button
                          size="sm"
                          onClick={() => void approveDraft(entry.id)}
                          disabled={Boolean(busy)}
                        >
                          <Send size={14} aria-hidden="true" />
                          Approve and send
                        </Button>
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => void discardDraft(entry.id)}
                          disabled={Boolean(busy)}
                        >
                          Discard
                        </Button>
                      </div>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </section>
        </>
      )}
    </div>
  );
}
