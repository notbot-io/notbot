import { useEffect, useState } from 'react';
import type {
  AgentInboxItem,
  AgentInboxKind,
  AgentInboxRule,
  ApprovalQueueItem,
  AuditViewEntry,
  CommunityLinks,
  ConnectorPermission,
  ConnectorPermissionField,
  LocalToolDefinition,
  LocalToolDryRunResponse,
} from '../../shared/agent';
import {
  agentInboxKindLabels,
  agentInboxKinds,
  connectorPermissionFields,
  connectorPermissionInfo,
} from '../../shared/agent';
import { api, errorMessage, post } from '../lib/api';
import { navigate } from '../lib/navigation';
import { usePageData } from '../hooks/use-page-data';
import { Button, Input, Notice, Loading } from '../ui/ui';
import { Switch } from '../ui/check-controls';
import { Tabs } from '../ui/tabs';
import { Check, Copy, LoaderCircle, Plus, RefreshCw, Trash2 } from '../ui/icons';
import './agent.css';

type AgentTab = 'permissions' | 'approvals' | 'audit' | 'tools' | 'inbox';

const tabs: Array<{ value: AgentTab; label: string }> = [
  { value: 'permissions', label: 'Permissions' },
  { value: 'approvals', label: 'Approval Queue' },
  { value: 'audit', label: 'Audit Log' },
  { value: 'tools', label: 'Tool Builder' },
  { value: 'inbox', label: 'Agent Inbox' },
];

const defaultToolDefinition = `name: summarize-note
description: Format a short local note with a title and summary line
kind: read
inputSchema:
  type: object
  properties:
    title:
      type: string
      description: Title to show first
    body:
      type: string
      description: Text to format
  required:
    - title
template: |
  # {{title}}

  {{body}}
`;

function formatDate(value: string) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
}

function PermissionRow({
  permission,
  onChanged,
}: {
  permission: ConnectorPermission;
  onChanged(next: ConnectorPermission): void;
}) {
  const [busy, setBusy] = useState<ConnectorPermissionField | null>(null);
  const [error, setError] = useState('');
  const info = connectorPermissionInfo[permission.connector];
  async function toggle(field: ConnectorPermissionField, checked: boolean) {
    if (busy) return;
    setBusy(field);
    setError('');
    try {
      const result = await api<{ permission: ConnectorPermission }>(
        `/api/agent/permissions/${encodeURIComponent(permission.connector)}`,
        { method: 'PATCH', body: JSON.stringify({ [field]: checked }) },
      );
      onChanged(result.permission);
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setBusy(null);
    }
  }
  return (
    <div className="agent-permission-row">
      <div className="agent-permission-copy">
        <strong>{permission.name}</strong>
        <p>{info.description}</p>
        {error && <Notice>{error}</Notice>}
      </div>
      <div
        className="agent-permission-toggles"
        role="group"
        aria-label={`${permission.name} permissions`}
      >
        {connectorPermissionFields.map((field) => (
          <label key={field} className="agent-toggle">
            <Switch
              checked={permission[field]}
              disabled={Boolean(busy)}
              aria-label={`${permission.name} ${field} permission`}
              onCheckedChange={(checked) => void toggle(field, checked)}
            />
            <span>{field === 'read' ? 'Read' : field === 'write' ? 'Write' : 'Send'}</span>
            {busy === field && <LoaderCircle size={12} className="spin" aria-hidden="true" />}
          </label>
        ))}
      </div>
    </div>
  );
}

function PermissionsPanel({
  permissions,
  loadError,
  onUpdated,
}: {
  permissions: ConnectorPermission[];
  loadError?: string;
  onUpdated(permission: ConnectorPermission): void;
}) {
  return (
    <section className="agent-panel" aria-label="Connector permissions">
      <div className="agent-intro">
        <h2>Connector permissions</h2>
        <p>
          Choose what each connector may do. Turning a permission off makes NotBot ask before that
          kind of action in chat, and scheduled or background work is refused. The trust check still
          asks before any external action your words and rules do not cover.
        </p>
      </div>
      {loadError && <Notice>{loadError}</Notice>}
      <div className="agent-permissions">
        {permissions.map((permission) => (
          <PermissionRow key={permission.connector} permission={permission} onChanged={onUpdated} />
        ))}
      </div>
      <div className="agent-callout">
        <p>
          Auto-reply starts in <strong>Draft Only</strong>. Replies wait for your approval before
          they are sent. Saved memory and learned preferences can be reviewed or forgotten in Memory
          settings.
        </p>
        <div className="agent-actions">
          <Button variant="outline" size="sm" onClick={() => navigate('/automation/auto-reply')}>
            Auto-Reply
          </Button>
          <Button variant="outline" size="sm" onClick={() => navigate('/settings/memory')}>
            Scoped memory
          </Button>
        </div>
      </div>
    </section>
  );
}

function ApprovalCard({
  approval,
  onAnswered,
}: {
  approval: ApprovalQueueItem;
  onAnswered(): Promise<void>;
}) {
  const [busy, setBusy] = useState<'approve' | 'decline' | null>(null);
  const [error, setError] = useState('');
  const [answered, setAnswered] = useState<'approved' | 'declined' | null>(null);
  async function answer(approved: boolean) {
    if (busy) return;
    setBusy(approved ? 'approve' : 'decline');
    setError('');
    try {
      await post(`/api/agent/approvals/${approval.id}/answer`, {
        approved,
        clientMessageId: crypto.randomUUID(),
      });
      setAnswered(approved ? 'approved' : 'declined');
      await onAnswered();
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setBusy(null);
    }
  }
  return (
    <article className="agent-approval-card">
      <header>
        <div>
          <h3>{approval.title}</h3>
          <p className="agent-meta">
            {approval.app ? `${approval.app} · ` : ''}
            {formatDate(approval.createdAt)}
            {approval.task ? ` · ${approval.task.title}` : ''}
          </p>
        </div>
        {approval.reason === 'permission' && <span className="agent-pill">Permission off</span>}
      </header>
      {approval.question && <blockquote>{approval.question}</blockquote>}
      {approval.fields?.length ? (
        <dl className="agent-fields">
          {approval.fields.map((field) => (
            <div key={field.label}>
              <dt>{field.label}</dt>
              <dd>{field.value}</dd>
            </div>
          ))}
        </dl>
      ) : null}
      {approval.body && (
        <div className="agent-payload">
          <span>Payload preview</span>
          <pre>{approval.body}</pre>
          {approval.bodyCut && (
            <p className="agent-hint">Only the start is shown. The rest is included too.</p>
          )}
        </div>
      )}
      {approval.decline && <p className="agent-hint">{approval.decline}</p>}
      {error && <Notice>{error}</Notice>}
      {answered ? (
        <p className="agent-answer-state">
          <Check size={16} aria-hidden="true" />
          {answered === 'approved'
            ? 'Approved. The action is running now.'
            : 'Declined. Nothing was sent.'}
        </p>
      ) : (
        <div className="agent-actions">
          <Button
            variant="outline"
            size="sm"
            disabled={Boolean(busy)}
            onClick={() => void answer(false)}
          >
            {busy === 'decline' ? 'Declining…' : (approval.decline ?? 'Decline')}
          </Button>
          <Button size="sm" disabled={Boolean(busy)} onClick={() => void answer(true)}>
            {busy === 'approve' ? 'Approving…' : 'Approve'}
          </Button>
        </div>
      )}
    </article>
  );
}

function ApprovalsPanel({
  approvals,
  loadError,
  onRefresh,
}: {
  approvals: ApprovalQueueItem[];
  loadError?: string;
  onRefresh(): Promise<void>;
}) {
  return (
    <section className="agent-panel" aria-label="Approval queue">
      <div className="agent-intro">
        <h2>Approval queue</h2>
        <p>
          Every pending approval in this conversation. Check the recipient, subject, body, target
          and impact before any external send or purchase-like action runs. Declining leaves
          everything untouched.
        </p>
      </div>
      {loadError && <Notice>{loadError}</Notice>}
      {approvals.length === 0 ? (
        <div className="agent-empty">
          <strong>No approvals are waiting.</strong>
          <p>When NotBot needs your OK, the exact action appears here and in the chat.</p>
        </div>
      ) : (
        <div className="agent-approval-list">
          {approvals.map((approval) => (
            <ApprovalCard key={approval.id} approval={approval} onAnswered={onRefresh} />
          ))}
        </div>
      )}
    </section>
  );
}

function AuditPanel({
  entries,
  loadError,
  onRefresh,
}: {
  entries: AuditViewEntry[];
  loadError?: string;
  onRefresh(): Promise<void>;
}) {
  return (
    <section className="agent-panel" aria-label="Audit log">
      <div className="agent-intro">
        <h2>Audit and activity log</h2>
        <p>
          Append-only local record of audited routes, approval decisions and recorded tool actions.
          Entries keep bounded action labels, status and outcome, never message bodies, keys or
          tokens. The database refuses updates and deletions.
        </p>
      </div>
      {loadError && <Notice>{loadError}</Notice>}
      <div className="agent-actions">
        <Button variant="outline" size="sm" onClick={() => void onRefresh()}>
          <RefreshCw size={14} aria-hidden="true" />
          Refresh
        </Button>
      </div>
      {entries.length === 0 ? (
        <div className="agent-empty">
          <strong>No recorded activity yet.</strong>
          <p>Audited changes, approvals and actions will appear here.</p>
        </div>
      ) : (
        <ol className="agent-audit-list">
          {entries.map((entry) => (
            <li key={`${entry.source}:${entry.id}`}>
              <div className="agent-audit-main">
                <span className="agent-source" data-source={entry.source}>
                  {entry.source === 'http'
                    ? 'Route'
                    : entry.source === 'approval'
                      ? 'Approval'
                      : 'Action'}
                </span>
                <strong>{entry.action}</strong>
              </div>
              <div className="agent-audit-meta">
                <span>{formatDate(entry.at)}</span>
                <span className="agent-outcome" data-outcome={entry.outcome}>
                  {entry.outcome}
                  {entry.detail ? ` · ${entry.detail}` : ''}
                </span>
              </div>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}

function ToolsPanel() {
  const toolsData = usePageData<{
    tools: LocalToolDefinition[];
    mcp: { endpoint: string; transport: string; auth: string };
  }>('/api/agent/tools');
  const [definition, setDefinition] = useState(defaultToolDefinition);
  const [sampleInput, setSampleInput] = useState('{"title":"Hello","body":"A local test note."}');
  const [dryRun, setDryRun] = useState<LocalToolDryRunResponse | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState<'dry' | 'save' | null>(null);
  const [copied, setCopied] = useState(false);

  function parsedSample(): Record<string, string | number | boolean> {
    const text = sampleInput.trim();
    if (!text) return {};
    let value: unknown;
    try {
      value = JSON.parse(text);
    } catch {
      throw new Error('Sample input must be a JSON object.');
    }
    if (!value || typeof value !== 'object' || Array.isArray(value))
      throw new Error('Sample input must be a JSON object.');
    return value as Record<string, string | number | boolean>;
  }

  async function runDry() {
    if (busy) return;
    setBusy('dry');
    setError('');
    setDryRun(null);
    try {
      const result = await post<LocalToolDryRunResponse>('/api/agent/tools/dry-run', {
        definition,
        sampleInput: parsedSample(),
      });
      setDryRun(result);
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setBusy(null);
    }
  }

  async function save() {
    if (busy) return;
    setBusy('save');
    setError('');
    try {
      await post('/api/agent/tools', { definition });
      await toolsData.refresh();
      setDryRun(null);
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setBusy(null);
    }
  }

  async function remove(id: string) {
    setError('');
    try {
      await api(`/api/agent/tools/${id}`, { method: 'DELETE' });
      await toolsData.refresh();
    } catch (cause) {
      setError(errorMessage(cause));
    }
  }

  async function copyMcp() {
    const endpoint = toolsData.data?.mcp.endpoint ?? '/api/agent/tools/mcp';
    const config = JSON.stringify(
      {
        mcpServers: {
          'notbot-local-tools': {
            type: 'http',
            url: `http://localhost:3000${endpoint}`,
            headers: { 'X-NotBot-Key': '<your local owner key>' },
          },
        },
      },
      null,
      2,
    );
    try {
      await navigator.clipboard.writeText(config);
      setCopied(true);
      setTimeout(() => setCopied(false), 1600);
    } catch (cause) {
      setError(errorMessage(cause));
    }
  }

  const tools = toolsData.data?.tools ?? [];
  return (
    <section className="agent-panel" aria-label="Custom local tool builder">
      <div className="agent-intro">
        <h2>Custom local tool builder</h2>
        <p>
          Define a reusable local tool from a JSON or YAML schema. Dry-run it with sample input,
          save it, then local MCP clients can list and call it at the owner-authenticated local
          endpoint. Templates only format text; they never run shell commands or call the network.
        </p>
      </div>
      {error && <Notice>{error}</Notice>}
      <div className="agent-tools-layout">
        <div className="agent-tool-editor">
          <label className="agent-field">
            <span>Tool definition (JSON or YAML)</span>
            <textarea
              className="input agent-textarea agent-code"
              value={definition}
              spellCheck={false}
              onChange={(event) => setDefinition(event.target.value)}
            />
          </label>
          <label className="agent-field">
            <span>Sample input (JSON)</span>
            <textarea
              className="input agent-textarea agent-code"
              value={sampleInput}
              spellCheck={false}
              onChange={(event) => setSampleInput(event.target.value)}
            />
          </label>
          <div className="agent-actions">
            <Button
              variant="outline"
              size="sm"
              disabled={Boolean(busy)}
              onClick={() => void runDry()}
            >
              {busy === 'dry' ? 'Testing…' : 'Dry run'}
            </Button>
            <Button size="sm" disabled={Boolean(busy)} onClick={() => void save()}>
              {busy === 'save' ? 'Saving…' : 'Save tool'}
            </Button>
          </div>
          {dryRun && (
            <div className="agent-dry-run" data-ok={dryRun.ok}>
              <strong>{dryRun.ok ? 'Dry run passed' : 'Dry run found issues'}</strong>
              {dryRun.errors.length > 0 && (
                <ul>
                  {dryRun.errors.map((item) => (
                    <li key={item}>{item}</li>
                  ))}
                </ul>
              )}
              {dryRun.output && <pre>{dryRun.output}</pre>}
            </div>
          )}
        </div>
        <div className="agent-tool-list">
          <div className="agent-tool-list-head">
            <h3>Registered local tools</h3>
            <Button variant="outline" size="sm" onClick={() => void copyMcp()}>
              {copied ? (
                <Check size={14} aria-hidden="true" />
              ) : (
                <Copy size={14} aria-hidden="true" />
              )}
              {copied ? 'Copied' : 'Copy MCP config'}
            </Button>
          </div>
          <p className="agent-hint">
            Local MCP endpoint:{' '}
            <code>{toolsData.data?.mcp.endpoint ?? '/api/agent/tools/mcp'}</code>. It needs the same
            owner key or session cookie as this app. Never share that key.
          </p>
          {toolsData.loading && tools.length === 0 ? (
            <Loading />
          ) : tools.length === 0 ? (
            <div className="agent-empty">
              <strong>No local tools yet.</strong>
              <p>Start from the example definition or paste your own schema.</p>
            </div>
          ) : (
            <ul className="agent-tool-items">
              {tools.map((tool) => (
                <li key={tool.id}>
                  <div>
                    <strong>{tool.name}</strong>
                    <span className="agent-pill">{tool.kind}</span>
                    <p>{tool.description}</p>
                    <p className="agent-hint">
                      Fields: {Object.keys(tool.inputSchema.properties).join(', ') || 'none'}
                    </p>
                  </div>
                  <Button
                    variant="ghost"
                    size="icon"
                    aria-label={`Delete local tool ${tool.name}`}
                    onClick={() => void remove(tool.id)}
                  >
                    <Trash2 size={15} aria-hidden="true" />
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </section>
  );
}

function InboxPanel() {
  const inbox = usePageData<{ rules: AgentInboxRule[]; items: AgentInboxItem[] }>(
    '/api/agent/inbox',
  );
  const [name, setName] = useState('Forwarded tasks');
  const [kind, setKind] = useState<AgentInboxKind>('local_webhook');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [copiedId, setCopiedId] = useState<string>();
  const rules = inbox.data?.rules ?? [];
  const items = inbox.data?.items ?? [];

  async function addRule() {
    if (busy || !name.trim()) return;
    setBusy(true);
    setError('');
    try {
      await post('/api/agent/inbox/rules', { name: name.trim(), kind });
      await inbox.refresh();
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setBusy(false);
    }
  }

  async function toggleRule(rule: AgentInboxRule, enabled: boolean) {
    setError('');
    try {
      await api(`/api/agent/inbox/rules/${rule.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ enabled }),
      });
      await inbox.refresh();
    } catch (cause) {
      setError(errorMessage(cause));
    }
  }

  async function removeRule(id: string) {
    setError('');
    try {
      await api(`/api/agent/inbox/rules/${id}`, { method: 'DELETE' });
      await inbox.refresh();
    } catch (cause) {
      setError(errorMessage(cause));
    }
  }

  async function removeItem(id: string) {
    setError('');
    try {
      await api(`/api/agent/inbox/items/${id}`, { method: 'DELETE' });
      await inbox.refresh();
    } catch (cause) {
      setError(errorMessage(cause));
    }
  }

  async function copyEndpoint(rule: AgentInboxRule) {
    const url = `${window.location.origin}${rule.endpoint}`;
    try {
      await navigator.clipboard.writeText(url);
      setCopiedId(rule.id);
      setTimeout(() => setCopiedId(undefined), 1600);
    } catch (cause) {
      setError(errorMessage(cause));
    }
  }

  return (
    <section className="agent-panel" aria-label="Agent inbox">
      <div className="agent-intro">
        <h2>Agent inbox</h2>
        <p>
          Route forwarded tasks into local rules by calling a local webhook or API endpoint from
          this computer. Every endpoint requires the owner key or session cookie and stays bound to
          localhost. Nothing is exposed to the public internet and arriving items do not run
          automatically or count as owner instructions.
        </p>
      </div>
      {error && <Notice>{error}</Notice>}
      <div className="agent-inbox-create">
        <label className="agent-field">
          <span>Rule name</span>
          <Input value={name} maxLength={80} onChange={(event) => setName(event.target.value)} />
        </label>
        <label className="agent-field">
          <span>Kind</span>
          <select
            className="input"
            value={kind}
            onChange={(event) => setKind(event.target.value as AgentInboxKind)}
          >
            {agentInboxKinds.map((value) => (
              <option key={value} value={value}>
                {agentInboxKindLabels[value]}
              </option>
            ))}
          </select>
        </label>
        <Button size="sm" disabled={busy || !name.trim()} onClick={() => void addRule()}>
          <Plus size={14} aria-hidden="true" />
          {busy ? 'Adding…' : 'Add rule'}
        </Button>
      </div>
      <h3>Rules</h3>
      {rules.length === 0 ? (
        <div className="agent-empty">
          <strong>No inbox rules.</strong>
          <p>Add a local webhook or API rule to start collecting forwarded items.</p>
        </div>
      ) : (
        <ul className="agent-inbox-rules">
          {rules.map((rule) => (
            <li key={rule.id}>
              <div className="agent-inbox-rule-main">
                <strong>{rule.name}</strong>
                <span className="agent-pill">{agentInboxKindLabels[rule.kind]}</span>
                <code>{rule.endpoint}</code>
              </div>
              <div className="agent-inbox-rule-actions">
                <Switch
                  checked={rule.enabled}
                  aria-label={`${rule.name} enabled`}
                  onCheckedChange={(checked) => void toggleRule(rule, checked)}
                />
                <Button
                  variant="ghost"
                  size="icon"
                  aria-label={`Copy endpoint for ${rule.name}`}
                  onClick={() => void copyEndpoint(rule)}
                >
                  {copiedId === rule.id ? (
                    <Check size={15} aria-hidden="true" />
                  ) : (
                    <Copy size={15} aria-hidden="true" />
                  )}
                </Button>
                <Button
                  variant="ghost"
                  size="icon"
                  aria-label={`Delete inbox rule ${rule.name}`}
                  onClick={() => void removeRule(rule.id)}
                >
                  <Trash2 size={15} aria-hidden="true" />
                </Button>
              </div>
            </li>
          ))}
        </ul>
      )}
      <h3>Received items</h3>
      {items.length === 0 ? (
        <div className="agent-empty">
          <strong>No items received.</strong>
          <p>
            Send a local request to a rule endpoint with JSON such as{' '}
            <code>{'{"subject":"Invoice","text":"Please check this invoice."}'}</code> and include
            your owner key or session cookie.
          </p>
        </div>
      ) : (
        <ul className="agent-inbox-items">
          {items.map((item) => (
            <li key={item.id}>
              <div className="agent-inbox-item-head">
                <strong>{item.subject || item.ruleName}</strong>
                <span className="agent-meta">
                  {item.ruleName} · {formatDate(item.createdAt)}
                </span>
              </div>
              {item.from && <p className="agent-meta">From: {item.from}</p>}
              <pre>{item.text}</pre>
              <Button variant="ghost" size="sm" onClick={() => void removeItem(item.id)}>
                <Trash2 size={14} aria-hidden="true" />
                Remove
              </Button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

export function Agent() {
  const [tab, setTab] = useState<AgentTab>('permissions');
  const permissions = usePageData<{ permissions: ConnectorPermission[] }>('/api/agent/permissions');
  const approvals = usePageData<{ approvals: ApprovalQueueItem[] }>('/api/agent/approvals');
  const audit = usePageData<{ entries: AuditViewEntry[] }>('/api/agent/audit');
  const tools = usePageData<{ tools: LocalToolDefinition[] }>('/api/agent/tools');
  const inbox = usePageData<{ rules: AgentInboxRule[]; items: AgentInboxItem[] }>(
    '/api/agent/inbox',
  );
  const community = usePageData<CommunityLinks>('/api/agent/community');

  useEffect(() => {
    if (tab === 'approvals') void approvals.refresh();
    if (tab === 'audit') void audit.refresh();
    if (tab === 'inbox') void inbox.refresh();
  }, [tab]);

  const approvalCount = approvals.data?.approvals.length ?? 0;
  const inboxCount = inbox.data?.items.length ?? 0;
  const toolCount = tools.data?.tools.length ?? 0;
  const counts: Partial<Record<AgentTab, number>> = {
    approvals: approvalCount,
    audit: audit.data?.entries.length,
    tools: toolCount,
    inbox: inboxCount,
  };
  const links = community.data;

  return (
    <div className="content-page secondary-page agent-page">
      <div className="agent-head">
        <div>
          <h1>Agent</h1>
          <p>
            Plan goals, watch live work, control connector permissions, review approvals and extend
            NotBot locally.
          </p>
        </div>
        <div className="agent-head-links">
          <Button variant="outline" size="sm" onClick={() => navigate('/')}>
            Open chat
          </Button>
          <Button variant="outline" size="sm" onClick={() => navigate('/tasks')}>
            Scheduled &amp; tasks
          </Button>
        </div>
      </div>
      <Tabs
        id="agent-tabs"
        panelId="agent-panel"
        label="Agent controls"
        value={tab}
        onValueChange={setTab}
        items={tabs.map((item) => ({
          ...item,
          count: counts[item.value],
        }))}
      />
      <div id="agent-panel" role="tabpanel" aria-labelledby={`agent-tabs-${tab}`}>
        {tab === 'permissions' &&
          (permissions.data ? (
            <PermissionsPanel
              permissions={permissions.data.permissions}
              loadError={permissions.error}
              onUpdated={(permission) =>
                permissions.update((current) => {
                  const list = current?.permissions ?? [];
                  const exists = list.some((item) => item.connector === permission.connector);
                  return {
                    permissions: exists
                      ? list.map((item) =>
                          item.connector === permission.connector ? permission : item,
                        )
                      : [...list, permission],
                  };
                })
              }
            />
          ) : permissions.error ? (
            <Notice>{permissions.error}</Notice>
          ) : (
            <Loading />
          ))}
        {tab === 'approvals' &&
          (approvals.data ? (
            <ApprovalsPanel
              approvals={approvals.data.approvals}
              loadError={approvals.error}
              onRefresh={() => approvals.refresh()}
            />
          ) : approvals.error ? (
            <Notice>{approvals.error}</Notice>
          ) : (
            <Loading />
          ))}
        {tab === 'audit' &&
          (audit.data ? (
            <AuditPanel
              entries={audit.data.entries}
              loadError={audit.error}
              onRefresh={() => audit.refresh()}
            />
          ) : audit.error ? (
            <Notice>{audit.error}</Notice>
          ) : (
            <Loading />
          ))}
        {tab === 'tools' && <ToolsPanel />}
        {tab === 'inbox' && <InboxPanel />}
      </div>
      <footer className="agent-footer">
        <span>Open source, local-first.</span>
        <a
          href={links?.github ?? 'https://github.com/notbot-io/notbot'}
          target="_blank"
          rel="noopener noreferrer"
        >
          GitHub
        </a>
        <a
          href={links?.discord ?? 'https://discord.gg/Q25eWxyxU'}
          target="_blank"
          rel="noopener noreferrer"
        >
          Discord
        </a>
        {links?.customDomain && <span>Custom domain: {links.customDomain}</span>}
      </footer>
    </div>
  );
}
