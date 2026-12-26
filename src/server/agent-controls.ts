import { randomUUID } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import type { Pool } from 'pg';
import { parse as parseYaml } from 'yaml';
import { z } from 'zod';
import {
  agentInboxKinds,
  connectorPermissionFields,
  connectorPermissionInfo,
  connectorPermissionKeys,
  goalPlanCategories,
  type AgentInboxItem,
  type AgentInboxRule,
  type AgentWorkspaceView,
  type ApprovalQueueItem,
  type AuditViewEntry,
  type CommunityLinks,
  type ConnectorPermission,
  type ConnectorPermissionKey,
  type GoalPlan,
  type GoalPlanCategory,
  type GoalPlanStatus,
  type GoalPlanStep,
  type LocalToolDefinition,
  type LocalToolDraft,
  type LocalToolDryRunResponse,
  type LocalToolInputSchema,
} from '../shared/agent.ts';
import type { Activity } from '../shared/contracts.ts';
import {
  actionTarget,
  approvalContent,
  approvalTitle,
  recordedTitle,
  toolTitle,
} from './action-presentation.ts';
import type { AuditEntry } from './audit-log.ts';
import { refresh } from './events.ts';
import { logFailure } from './failure-log.ts';
import { stopThread } from './thread.ts';

const defaultTemplates: Record<GoalPlanCategory, string[]> = {
  research: [
    'Clarify the question, scope and success criteria',
    'Gather sources and evidence',
    'Cross-check facts and contradictions',
    'Synthesize findings with citations',
    'Save the summary and next actions',
  ],
  comparison: [
    'Define comparison criteria and weights',
    'Gather verified details for each option',
    'Score trade-offs side by side',
    'Recommend a pick with caveats',
    'Save the comparison',
  ],
  itinerary: [
    'Confirm dates, budget and constraints',
    'Collect transport and stay options',
    'Build a day-by-day plan',
    'Check bookings, buffers and costs',
    'Save the itinerary',
  ],
  inbox: [
    'Read unread messages',
    'Classify priorities and draft replies',
    'Send only approved items',
    'Archive or label handled messages',
    'Report what changed',
  ],
  files: [
    'Locate relevant files and context',
    'Inspect structure and tests',
    'Plan the smallest change',
    'Apply edits in the workspace',
    'Verify with focused checks',
  ],
  general: [
    'Define the goal and constraints',
    'Gather needed context',
    'Execute the plan step by step',
    'Verify the result',
    'Summarize outcomes and follow-ups',
  ],
};

function categoryOf(goal: string): GoalPlanCategory {
  if (/itinerary|trip|travel|flight|hotel|ভ্রমণ|ট্রিপ/i.test(goal)) return 'itinerary';
  if (/compare|comparison|versus|\bvs\.?\b|shortlist|তুলনা/i.test(goal)) return 'comparison';
  if (/inbox|email|triage|unread|newsletter|ইমেইল/i.test(goal)) return 'inbox';
  if (/repo|code|file|folder|workspace|git|repository|ফাইল|কোড/i.test(goal)) return 'files';
  if (/research|investigate|sources|summary|search|গবেষণা|খুঁজ/i.test(goal)) return 'research';
  return 'general';
}

function httpError(message: string, statusCode: number) {
  return Object.assign(new Error(message), { statusCode });
}

const propertySchema = z
  .object({
    type: z.enum(['string', 'number', 'boolean']),
    description: z.string().trim().max(200).optional(),
  })
  .passthrough();

const inputSchemaSchema = z
  .object({
    type: z.literal('object'),
    properties: z
      .record(z.string().regex(/^[a-zA-Z_][a-zA-Z0-9_]{0,40}$/), propertySchema)
      .refine((value) => Object.keys(value).length <= 20, 'Use at most 20 input fields.'),
    required: z
      .array(z.string().regex(/^[a-zA-Z_][a-zA-Z0-9_]{0,40}$/))
      .max(20)
      .optional(),
    additionalProperties: z.boolean().optional(),
  })
  .passthrough()
  .superRefine((value, context) => {
    for (const name of value.required ?? []) {
      if (!Object.hasOwn(value.properties, name))
        context.addIssue({
          code: 'custom',
          message: `Required field "${name}" is not in properties.`,
          path: ['required'],
        });
    }
  })
  .transform((value): LocalToolInputSchema => ({
    type: 'object',
    properties: Object.fromEntries(
      Object.entries(value.properties).map(([name, property]) => [
        name,
        {
          type: property.type,
          ...(property.description ? { description: property.description } : {}),
        },
      ]),
    ),
    ...(value.required?.length ? { required: value.required } : {}),
    ...(value.additionalProperties === undefined
      ? {}
      : { additionalProperties: value.additionalProperties }),
  }));

const toolDraftSchema = z
  .object({
    name: z
      .string()
      .trim()
      .min(1)
      .max(64)
      .regex(
        /^[a-zA-Z][a-zA-Z0-9_-]*$/,
        'Use a tool name with letters, numbers, dashes or underscores.',
      ),
    description: z.string().trim().min(1).max(500),
    kind: z.enum(['read', 'write']).default('read'),
    inputSchema: inputSchemaSchema,
    template: z.string().min(1).max(8000),
  })
  .strict();

const sampleInputSchema = z
  .record(
    z.string().regex(/^[a-zA-Z_][a-zA-Z0-9_]{0,40}$/),
    z.union([z.string().max(4000), z.number(), z.boolean()]),
  )
  .refine((value) => Object.keys(value).length <= 20, 'Use at most 20 fields.');

function parseToolDraft(definition: string): LocalToolDraft {
  if (!definition.trim()) throw httpError('Add a tool definition in JSON or YAML.', 400);
  let raw: unknown;
  try {
    raw = parseYaml(definition, { maxAliasCount: 20, uniqueKeys: true });
  } catch (error) {
    throw httpError(
      `The tool definition is not valid JSON or YAML: ${error instanceof Error ? error.message : 'syntax error'}`,
      400,
    );
  }
  return validateToolDraft(raw);
}

function validateToolDraft(raw: unknown): LocalToolDraft {
  const parsed = toolDraftSchema.safeParse(raw);
  if (!parsed.success)
    throw httpError(
      `The tool definition is incomplete: ${parsed.error.issues[0]?.message ?? 'check the fields.'}`,
      400,
    );
  const fields = Object.keys(parsed.data.inputSchema.properties);
  for (const match of parsed.data.template.matchAll(/\{\{\s*([a-zA-Z_][a-zA-Z0-9_]*)\s*\}\}/g)) {
    const name = match[1]!;
    if (!fields.includes(name)) throw httpError(`The template uses unknown field "${name}".`, 400);
  }
  return parsed.data;
}

function validateSampleInput(
  schema: LocalToolInputSchema,
  input: Record<string, string | number | boolean>,
): string[] {
  const errors: string[] = [];
  const missing: string[] = [];
  for (const name of schema.required ?? []) {
    if (input[name] === undefined || input[name] === '') {
      missing.push(name);
      errors.push(`Missing required field "${name}".`);
    }
  }
  for (const [name, value] of Object.entries(input)) {
    const property = schema.properties[name];
    if (!property) {
      if (schema.additionalProperties === false) errors.push(`Unknown field "${name}".`);
      continue;
    }
    if (property.type === 'number' && (typeof value !== 'number' || !Number.isFinite(value)))
      errors.push(`Field "${name}" must be a number.`);
    if (property.type === 'string' && typeof value !== 'string')
      errors.push(`Field "${name}" must be text.`);
    if (property.type === 'boolean' && typeof value !== 'boolean')
      errors.push(`Field "${name}" must be true or false.`);
  }
  return errors;
}

function renderToolTemplate(
  template: string,
  input: Record<string, string | number | boolean>,
): string {
  const rendered = template.replace(
    /\{\{\s*([a-zA-Z_][a-zA-Z0-9_]*)\s*\}\}/g,
    (_match, name: string) => {
      const value = input[name];
      if (value === undefined) return '';
      return typeof value === 'string' ? value : String(value);
    },
  );
  return rendered.slice(0, 12_000);
}

function dryRunTool(
  draft: LocalToolDraft,
  input: Record<string, string | number | boolean>,
): LocalToolDryRunResponse {
  const errors = validateSampleInput(draft.inputSchema, input);
  return {
    ok: errors.length === 0,
    errors,
    missing: (draft.inputSchema.required ?? []).filter(
      (name) => input[name] === undefined || input[name] === '',
    ),
    output: errors.length ? '' : renderToolTemplate(draft.template, input),
  };
}

const goalPrompt = (plan: GoalPlan) =>
  [
    `Goal: ${plan.goal}`,
    'Work through this plan to completion:',
    ...plan.steps.map((step, index) => `${index + 1}. ${step.title}`),
    'Report progress as you complete each step. Show what you did and the result. Use local tools and ask before any action that needs approval. Do not claim a step is done unless it is.',
  ].join('\n');

const resumePrompt = (plan: GoalPlan) => {
  const steps = plan.steps
    .map((step, index) => `- [${step.status}] ${index + 1}. ${step.title}`)
    .join('\n');
  const active =
    plan.steps.find((step) => step.status === 'active') ??
    plan.steps.find((step) => step.status !== 'done');
  return [
    'Resume this paused goal plan in the same conversation.',
    `Goal: ${plan.goal}`,
    'Current plan:',
    steps,
    active ? `Continue from step: ${active.title}` : 'Continue the remaining work.',
    'Use local tools and ask before any action that needs approval.',
  ].join('\n');
};

const retryPrompt = (plan: GoalPlan) => {
  const active = plan.steps.find((step) => step.status === 'active' || step.status === 'failed');
  return [
    'Retry the current goal plan step in the same conversation.',
    `Goal: ${plan.goal}`,
    active ? `Step to retry: ${active.title}` : 'Continue the remaining work.',
    'The previous attempt did not complete. Explain what failed, then try a different safe approach. Ask before any action that needs approval.',
  ].join('\n');
};

type PlanRow = {
  id: string;
  thread_id: string;
  goal: string;
  category: GoalPlanCategory;
  steps: GoalPlanStep[] | string;
  status: GoalPlanStatus;
  turn_id: string | null;
  created_at: Date;
  updated_at: Date;
  turn_status?: string | null;
  waiting_reason?: string | null;
};

function planView(row: PlanRow): GoalPlan {
  let steps: GoalPlanStep[] = [];
  if (Array.isArray(row.steps)) steps = row.steps;
  else if (typeof row.steps === 'string') {
    try {
      steps = JSON.parse(row.steps) as GoalPlanStep[];
    } catch {
      steps = [];
    }
  }
  return {
    id: row.id,
    threadId: row.thread_id,
    goal: row.goal,
    category: row.category,
    steps: steps.map((step) => ({
      title: step.title,
      status: step.status,
    })),
    status: row.status,
    ...(row.turn_id ? { turnId: row.turn_id } : {}),
    ...(row.turn_status ? { turnStatus: row.turn_status } : {}),
    ...(row.waiting_reason ? { waitingReason: row.waiting_reason } : {}),
    createdAt: new Date(row.created_at).toISOString(),
    updatedAt: new Date(row.updated_at).toISOString(),
  };
}

const planColumns = `p.id,p.thread_id,p.goal,p.category,p.steps,p.status,p.turn_id,p.created_at,p.updated_at,u.status AS turn_status,u.waiting_reason`;
const planFrom = `FROM goal_plans p LEFT JOIN turns u ON u.id=p.turn_id AND u.owner_id=p.owner_id`;

function syncStepsForFinishedTurn(
  row: PlanRow,
): { status: GoalPlanStatus; steps: GoalPlanStep[] } | undefined {
  if (row.status !== 'active' || !row.turn_status) return undefined;
  const view = planView(row);
  if (view.status !== 'active') return undefined;
  if (view.turnStatus === 'succeeded') {
    return {
      status: 'done',
      steps: view.steps.map((step) => ({ ...step, status: 'done' })),
    };
  }
  if (view.turnStatus === 'failed' || view.turnStatus === 'cancelled') {
    let marked = false;
    return {
      status: 'failed',
      steps: view.steps.map((step) => {
        if (!marked && (step.status === 'active' || step.status === 'pending')) {
          marked = true;
          return { ...step, status: 'failed' };
        }
        return step;
      }),
    };
  }
  return undefined;
}

export function createAgentControls(options: {
  pool: Pool;
  ownerId: string;
  submitMessage: (
    text: string,
    attachments: never[],
    input: {
      threadId?: string;
      replyToMessageId?: string;
      approvalAnswer?: { approvalId: string; approved: boolean };
      clientMessageId?: string;
    },
  ) => Promise<{ threadId: string; turnId: string; messageId: string }>;
  readActivity: () => Promise<Activity[]>;
  redact: (text: string) => string;
  customDomain?: string;
}) {
  const { pool, ownerId, redact } = options;
  let ready: Promise<void> | undefined;
  let auditQueue: Promise<void> = Promise.resolve();

  const ensure = () =>
    (ready ??= pool
      .query(
        `CREATE TABLE IF NOT EXISTS agent_connector_permissions (
          owner_id text NOT NULL,
          connector text NOT NULL,
          read_enabled boolean NOT NULL DEFAULT true,
          write_enabled boolean NOT NULL DEFAULT true,
          send_enabled boolean NOT NULL DEFAULT true,
          updated_at timestamptz NOT NULL DEFAULT now(),
          PRIMARY KEY(owner_id,connector)
        );
        CREATE TABLE IF NOT EXISTS goal_plans (
          id uuid PRIMARY KEY,
          owner_id text NOT NULL,
          thread_id uuid NOT NULL REFERENCES threads(id),
          goal text NOT NULL,
          category text NOT NULL,
          steps jsonb NOT NULL DEFAULT '[]',
          status text NOT NULL DEFAULT 'active',
          turn_id uuid REFERENCES turns(id),
          created_at timestamptz NOT NULL DEFAULT now(),
          updated_at timestamptz NOT NULL DEFAULT now()
        );
        CREATE INDEX IF NOT EXISTS goal_plans_owner_thread ON goal_plans(owner_id,thread_id,updated_at DESC);
        CREATE TABLE IF NOT EXISTS agent_tools (
          id uuid PRIMARY KEY,
          owner_id text NOT NULL,
          name text NOT NULL,
          description text NOT NULL,
          kind text NOT NULL DEFAULT 'read',
          input_schema jsonb NOT NULL,
          template text NOT NULL,
          created_at timestamptz NOT NULL DEFAULT now(),
          updated_at timestamptz NOT NULL DEFAULT now(),
          UNIQUE(owner_id,name)
        );
        CREATE TABLE IF NOT EXISTS agent_inbox_rules (
          id uuid PRIMARY KEY,
          owner_id text NOT NULL,
          name text NOT NULL,
          kind text NOT NULL,
          enabled boolean NOT NULL DEFAULT true,
          created_at timestamptz NOT NULL DEFAULT now(),
          updated_at timestamptz NOT NULL DEFAULT now()
        );
        CREATE TABLE IF NOT EXISTS agent_inbox_items (
          id uuid PRIMARY KEY,
          owner_id text NOT NULL,
          rule_id uuid NOT NULL REFERENCES agent_inbox_rules(id) ON DELETE CASCADE,
          payload jsonb NOT NULL,
          preview text NOT NULL,
          created_at timestamptz NOT NULL DEFAULT now()
        );
        CREATE INDEX IF NOT EXISTS agent_inbox_items_owner_time ON agent_inbox_items(owner_id,created_at DESC);
        CREATE TABLE IF NOT EXISTS agent_audit_events (
          id uuid PRIMARY KEY,
          owner_id text NOT NULL,
          at timestamptz NOT NULL DEFAULT now(),
          source text NOT NULL,
          action text NOT NULL,
          outcome text NOT NULL,
          detail text
        );
        CREATE INDEX IF NOT EXISTS agent_audit_events_owner_time ON agent_audit_events(owner_id,at DESC,id DESC);
        CREATE OR REPLACE FUNCTION notbot_agent_audit_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
          BEGIN
            RAISE EXCEPTION 'Audit log entries are immutable.';
          END
        $$;
        DROP TRIGGER IF EXISTS agent_audit_events_immutable ON agent_audit_events;
        CREATE TRIGGER agent_audit_events_immutable
          BEFORE UPDATE OR DELETE ON agent_audit_events
          FOR EACH ROW EXECUTE FUNCTION notbot_agent_audit_immutable();`,
      )
      .then(() => {})
      .catch((error) => {
        ready = undefined;
        throw error;
      }));

  async function activeThreadId() {
    await ensure();
    const row = (
      await pool.query<{ id: string }>(
        'SELECT id FROM threads WHERE owner_id=$1 AND archived_at IS NULL',
        [ownerId],
      )
    ).rows[0];
    if (!row) throw httpError('This conversation is not available.', 409);
    return row.id;
  }

  async function listPermissions(): Promise<ConnectorPermission[]> {
    await ensure();
    const rows = (
      await pool.query<{
        connector: ConnectorPermissionKey;
        read_enabled: boolean;
        write_enabled: boolean;
        send_enabled: boolean;
        updated_at: Date;
      }>(
        'SELECT connector,read_enabled,write_enabled,send_enabled,updated_at FROM agent_connector_permissions WHERE owner_id=$1',
        [ownerId],
      )
    ).rows;
    const byConnector = new Map(rows.map((row) => [row.connector, row]));
    return connectorPermissionKeys.map((connector) => {
      const row = byConnector.get(connector);
      return {
        connector,
        name: connectorPermissionInfo[connector].name,
        read: row?.read_enabled ?? true,
        write: row?.write_enabled ?? true,
        send: row?.send_enabled ?? true,
        ...(row ? { updatedAt: new Date(row.updated_at).toISOString() } : {}),
      };
    });
  }

  async function updatePermission(connector: ConnectorPermissionKey, patch: unknown) {
    await ensure();
    const body = z
      .object({
        read: z.boolean().optional(),
        write: z.boolean().optional(),
        send: z.boolean().optional(),
      })
      .strict()
      .refine(
        (value) => connectorPermissionFields.some((field) => value[field] !== undefined),
        'Choose at least one permission to change.',
      )
      .parse(patch);
    const current = (await listPermissions()).find((item) => item.connector === connector)!;
    const next = {
      read: body.read ?? current.read,
      write: body.write ?? current.write,
      send: body.send ?? current.send,
    };
    const row = (
      await pool.query<{ updated_at: Date }>(
        `INSERT INTO agent_connector_permissions(owner_id,connector,read_enabled,write_enabled,send_enabled,updated_at)
         VALUES($1,$2,$3,$4,$5,now())
         ON CONFLICT(owner_id,connector) DO UPDATE SET read_enabled=EXCLUDED.read_enabled,
           write_enabled=EXCLUDED.write_enabled,send_enabled=EXCLUDED.send_enabled,updated_at=now()
         RETURNING updated_at`,
        [ownerId, connector, next.read, next.write, next.send],
      )
    ).rows[0]!;
    refresh();
    return {
      connector,
      name: connectorPermissionInfo[connector].name,
      ...next,
      updatedAt: new Date(row.updated_at).toISOString(),
    };
  }

  async function listApprovals(): Promise<ApprovalQueueItem[]> {
    await ensure();
    const threadId = await activeThreadId();
    const rows = (
      await pool.query<{
        id: string;
        action: string;
        args: Record<string, unknown>;
        details: Record<string, unknown> | null;
        title: string | null;
        decline: string | null;
        card_question: string | null;
        question: string | null;
        created_at: Date;
        thread_id: string;
        confirmation_message_id: string | null;
        task_id: string | null;
        task_title: string | null;
      }>(
        `SELECT a.id,a.action,a.args,a.details,a.title,a.decline,a.card_question,
           c.text AS question,a.created_at,u.thread_id,a.confirmation_message_id,
           to_jsonb(u)->>'task_id' AS task_id,k.title AS task_title
         FROM approvals a
         JOIN turns u ON u.id=a.turn_id AND u.owner_id=a.owner_id AND u.thread_id=a.thread_id
         JOIN messages c ON c.id=a.confirmation_message_id AND c.owner_id=a.owner_id AND c.thread_id=a.thread_id AND c.hidden_at IS NULL
         LEFT JOIN tasks k ON k.id::text=to_jsonb(u)->>'task_id' AND k.owner_id=a.owner_id
         WHERE a.owner_id=$1 AND a.thread_id=$2 AND a.status='pending'
           AND u.status IN ('running','waiting')
           AND NOT EXISTS (SELECT 1 FROM turns n WHERE n.owner_id=u.owner_id AND n.session_id=u.session_id
             AND n.id<>u.id AND n.source IN ('user','task') AND n.message_id IS NOT NULL AND n.status IN ('queued','running'))
         ORDER BY a.created_at DESC LIMIT 100`,
        [ownerId, threadId],
      )
    ).rows;
    return rows.map((row) => {
      const content = approvalContent(row.action, row.args);
      const target = actionTarget(row.action, row.args, row.details ?? undefined);
      const fields = content.fields?.length
        ? content.fields
        : target
          ? [{ label: 'Target', value: target }]
          : undefined;
      const title = approvalTitle(row.action);
      const question = row.question?.trim().slice(0, 2000);
      return {
        id: row.id,
        action: row.action,
        title: row.title ?? title.title,
        ...(title.app ? { app: title.app } : {}),
        ...(title.slug ? { slug: title.slug } : {}),
        ...(fields ? { fields } : {}),
        ...(content.body ? { body: content.body } : {}),
        ...(content.bodyCut ? { bodyCut: true } : {}),
        ...(row.decline ? { decline: row.decline } : {}),
        ...(row.card_question || question
          ? { question: (row.card_question || question)!.slice(0, 2000) }
          : {}),
        ...(row.details && typeof row.details.reason === 'string'
          ? { reason: row.details.reason as ApprovalQueueItem['reason'] }
          : {}),
        createdAt: new Date(row.created_at).toISOString(),
        threadId: row.thread_id,
        ...(row.confirmation_message_id ? { messageId: row.confirmation_message_id } : {}),
        ...(row.task_id && row.task_title
          ? { task: { id: row.task_id, title: row.task_title } }
          : {}),
      };
    });
  }

  async function answerApproval(id: string, raw: unknown) {
    await ensure();
    const body = z
      .object({ approved: z.boolean(), clientMessageId: z.uuid().optional() })
      .strict()
      .parse(raw);
    const threadId = await activeThreadId();
    const row = (
      await pool.query<{
        id: string;
        confirmed_message_id: string | null;
        title: string | null;
        decline: string | null;
      }>(
        `SELECT a.id,a.confirmation_message_id AS confirmed_message_id,a.title,a.decline
         FROM approvals a
         JOIN messages c ON c.id=a.confirmation_message_id AND c.owner_id=a.owner_id AND c.thread_id=a.thread_id AND c.hidden_at IS NULL
         JOIN turns u ON u.id=a.turn_id AND u.owner_id=a.owner_id AND u.thread_id=a.thread_id
         WHERE a.id=$1 AND a.owner_id=$2 AND a.thread_id=$3 AND a.status='pending'
           AND u.status IN ('running','waiting') LIMIT 1`,
        [id, ownerId, threadId],
      )
    ).rows[0];
    if (!row || !row.confirmed_message_id)
      throw httpError(
        'This approval is no longer waiting for an answer. Refresh the queue and check the conversation.',
        409,
      );
    const text = body.approved ? row.title?.trim() || 'Approve' : row.decline?.trim() || 'Decline';
    const result = await options.submitMessage(text, [], {
      threadId,
      replyToMessageId: row.confirmed_message_id,
      approvalAnswer: { approvalId: row.id, approved: body.approved },
      clientMessageId: body.clientMessageId ?? randomUUID(),
    });
    refresh();
    return {
      ok: true,
      threadId: result.threadId,
      turnId: result.turnId,
      messageId: result.messageId,
    };
  }

  async function listAudit(): Promise<AuditViewEntry[]> {
    await ensure();
    const [events, approvals, actions] = await Promise.all([
      pool.query<{
        id: string;
        at: Date;
        action: string;
        outcome: string;
        detail: string | null;
      }>(
        `SELECT id,at,action,outcome,detail FROM agent_audit_events WHERE owner_id=$1 ORDER BY at DESC,id DESC LIMIT 120`,
        [ownerId],
      ),
      pool.query<{
        id: string;
        at: Date;
        action: string;
        status: string;
        title: string | null;
      }>(
        `SELECT id,created_at AS at,action,status,title FROM approvals WHERE owner_id=$1 ORDER BY created_at DESC,id DESC LIMIT 120`,
        [ownerId],
      ),
      pool.query<{ id: string; at: Date; action: string }>(
        `SELECT a.id,a.created_at AS at,a.action FROM app_actions a JOIN turns u ON u.id=a.turn_id AND u.owner_id=a.owner_id
         WHERE a.owner_id=$1 ORDER BY a.created_at DESC,a.id DESC LIMIT 120`,
        [ownerId],
      ),
    ]);
    const merged: AuditViewEntry[] = [
      ...events.rows.map((row) => ({
        id: row.id,
        at: new Date(row.at).toISOString(),
        source: 'http' as const,
        action: row.action,
        outcome: row.outcome,
        ...(row.detail ? { detail: row.detail } : {}),
      })),
      ...approvals.rows.map((row) => ({
        id: row.id,
        at: new Date(row.at).toISOString(),
        source: 'approval' as const,
        action: row.title?.trim() || approvalTitle(row.action).title,
        outcome: row.status,
      })),
      ...actions.rows.map((row) => ({
        id: row.id,
        at: new Date(row.at).toISOString(),
        source: 'action' as const,
        action: recordedTitle(row.action),
        outcome: 'recorded',
      })),
    ];
    return merged.sort((left, right) => right.at.localeCompare(left.at)).slice(0, 200);
  }

  async function listTools(): Promise<LocalToolDefinition[]> {
    await ensure();
    const rows = (
      await pool.query<{
        id: string;
        name: string;
        description: string;
        kind: 'read' | 'write';
        input_schema: LocalToolInputSchema;
        template: string;
        created_at: Date;
        updated_at: Date;
      }>(
        `SELECT id,name,description,kind,input_schema,template,created_at,updated_at FROM agent_tools
         WHERE owner_id=$1 ORDER BY updated_at DESC,name`,
        [ownerId],
      )
    ).rows;
    return rows.map((row) => ({
      id: row.id,
      name: row.name,
      description: row.description,
      kind: row.kind,
      inputSchema: row.input_schema,
      template: row.template,
      createdAt: new Date(row.created_at).toISOString(),
      updatedAt: new Date(row.updated_at).toISOString(),
    }));
  }

  async function saveTool(raw: unknown, id?: string) {
    await ensure();
    const body = z
      .object({ definition: z.string().max(20_000) })
      .strict()
      .parse(raw);
    const draft = parseToolDraft(body.definition);
    if (id) {
      const row = (
        await pool.query<{ id: string }>(
          `UPDATE agent_tools SET name=$3,description=$4,kind=$5,input_schema=$6::jsonb,template=$7,updated_at=now()
           WHERE id=$1 AND owner_id=$2 RETURNING id`,
          [
            id,
            ownerId,
            draft.name,
            draft.description,
            draft.kind,
            JSON.stringify(draft.inputSchema),
            draft.template,
          ],
        )
      ).rows[0];
      if (!row) throw httpError('That local tool was not found.', 404);
    } else {
      await pool
        .query(
          `INSERT INTO agent_tools(id,owner_id,name,description,kind,input_schema,template)
         VALUES($1,$2,$3,$4,$5,$6::jsonb,$7)
         ON CONFLICT(owner_id,name) DO UPDATE SET description=EXCLUDED.description,kind=EXCLUDED.kind,
           input_schema=EXCLUDED.input_schema,template=EXCLUDED.template,updated_at=now()`,
          [
            randomUUID(),
            ownerId,
            draft.name,
            draft.description,
            draft.kind,
            JSON.stringify(draft.inputSchema),
            draft.template,
          ],
        )
        .catch((error: unknown) => {
          if ((error as { code?: string }).code === '23505')
            throw httpError(`A local tool named "${draft.name}" already exists.`, 409);
          throw error;
        });
    }
    refresh();
    return (await listTools()).find((tool) => tool.name === draft.name)!;
  }

  async function deleteTool(id: string) {
    await ensure();
    const result = await pool.query('DELETE FROM agent_tools WHERE id=$1 AND owner_id=$2', [
      id,
      ownerId,
    ]);
    if (!result.rowCount) throw httpError('That local tool was not found.', 404);
    refresh();
    return { ok: true };
  }

  async function dryRun(raw: unknown): Promise<LocalToolDryRunResponse> {
    const body = z
      .object({
        definition: z.string().max(20_000),
        sampleInput: sampleInputSchema.optional(),
      })
      .strict()
      .parse(raw);
    const draft = parseToolDraft(body.definition);
    return dryRunTool(draft, body.sampleInput ?? {});
  }

  async function listPlans(): Promise<GoalPlan[]> {
    await ensure();
    const threadId = await activeThreadId();
    const rows = (
      await pool.query<PlanRow>(
        `SELECT ${planColumns} ${planFrom} WHERE p.owner_id=$1 AND p.thread_id=$2 ORDER BY p.updated_at DESC,p.id DESC LIMIT 10`,
        [ownerId, threadId],
      )
    ).rows;
    const views: GoalPlan[] = [];
    for (const row of rows) {
      const synced = syncStepsForFinishedTurn(row);
      if (synced) {
        await pool.query(
          `UPDATE goal_plans SET status=$3,steps=$4::jsonb,updated_at=now() WHERE id=$1 AND owner_id=$2 AND status='active'`,
          [row.id, ownerId, synced.status, JSON.stringify(synced.steps)],
        );
        views.push(planView({ ...row, ...synced }));
      } else {
        views.push(planView(row));
      }
    }
    return views;
  }

  async function getPlan(id: string): Promise<GoalPlan> {
    await ensure();
    const row = (
      await pool.query<PlanRow>(
        `SELECT ${planColumns} ${planFrom} WHERE p.id=$1 AND p.owner_id=$2`,
        [id, ownerId],
      )
    ).rows[0];
    if (!row) throw httpError('That goal plan was not found.', 404);
    const threadId = await activeThreadId();
    if (row.thread_id !== threadId)
      throw httpError('Open this conversation before controlling its goal plan.', 409);
    const synced = syncStepsForFinishedTurn(row);
    if (!synced) return planView(row);
    await pool.query(
      `UPDATE goal_plans SET status=$3,steps=$4::jsonb,updated_at=now() WHERE id=$1 AND owner_id=$2 AND status='active'`,
      [row.id, ownerId, synced.status, JSON.stringify(synced.steps)],
    );
    return planView({ ...row, ...synced });
  }

  async function createPlan(raw: unknown) {
    await ensure();
    const { goal } = z
      .object({ goal: z.string().trim().min(3).max(2000) })
      .strict()
      .parse(raw);
    const threadId = await activeThreadId();
    const category = categoryOf(goal);
    const id = randomUUID();
    const steps: GoalPlanStep[] = defaultTemplates[category].map((title, index) => ({
      title,
      status: index === 0 ? 'active' : 'pending',
    }));
    const plan: GoalPlan = {
      id,
      threadId,
      goal,
      category,
      steps,
      status: 'active',
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
    const result = await options.submitMessage(goalPrompt(plan), [], { threadId });
    await pool.query(
      `INSERT INTO goal_plans(id,owner_id,thread_id,goal,category,steps,status,turn_id) VALUES($1,$2,$3,$4,$5,$6::jsonb,'active',$7)`,
      [id, ownerId, threadId, goal, category, JSON.stringify(steps), result.turnId],
    );
    refresh();
    return getPlan(id);
  }

  async function updatePlan(
    id: string,
    action: 'pause' | 'resume' | 'retry' | 'cancel',
  ): Promise<GoalPlan> {
    const plan = await getPlan(id);
    if (plan.threadId !== (await activeThreadId()))
      throw httpError('Open this conversation before controlling its goal plan.', 409);
    if (action === 'pause') {
      if (plan.status !== 'active') throw httpError('Only an active goal plan can be paused.', 409);
      await pool.query(
        `UPDATE goal_plans SET status='paused',updated_at=now() WHERE id=$1 AND owner_id=$2`,
        [id, ownerId],
      );
      try {
        await stopThread();
      } catch (error) {
        logFailure('goal_plan_pause_stop_failed', error);
      }
      refresh();
      return getPlan(id);
    }
    if (action === 'cancel') {
      if (plan.status === 'done' || plan.status === 'cancelled')
        throw httpError('This goal plan is already finished.', 409);
      await pool.query(
        `UPDATE goal_plans SET status='cancelled',updated_at=now() WHERE id=$1 AND owner_id=$2`,
        [id, ownerId],
      );
      if (plan.status === 'active')
        try {
          await stopThread();
        } catch (error) {
          logFailure('goal_plan_cancel_stop_failed', error);
        }
      refresh();
      return getPlan(id);
    }
    if (action === 'resume') {
      if (plan.status !== 'paused' && plan.status !== 'failed')
        throw httpError('Only a paused or failed goal plan can be resumed.', 409);
    }
    if (action === 'retry') {
      if (plan.status === 'done' || plan.status === 'cancelled')
        throw httpError('This goal plan is already finished.', 409);
      if (plan.status === 'active') {
        try {
          await stopThread();
        } catch (error) {
          logFailure('goal_plan_retry_stop_failed', error);
        }
      }
    }
    if (!plan.steps.some((step) => step.status !== 'done'))
      throw httpError('This goal plan has no remaining steps.', 409);
    let activeIndex = plan.steps.findIndex(
      (step) => step.status === 'failed' || step.status === 'active',
    );
    if (activeIndex < 0) activeIndex = plan.steps.findIndex((step) => step.status === 'pending');
    const steps = plan.steps.map((step, index) => {
      if (index === activeIndex) return { ...step, status: 'active' as const };
      if (step.status === 'active' || step.status === 'failed')
        return { ...step, status: 'pending' as const };
      return step;
    });
    const prompt =
      action === 'retry' ? retryPrompt({ ...plan, steps }) : resumePrompt({ ...plan, steps });
    const result = await options.submitMessage(prompt, [], { threadId: plan.threadId });
    await pool.query(
      `UPDATE goal_plans SET status='active',steps=$3::jsonb,turn_id=$4,updated_at=now() WHERE id=$1 AND owner_id=$2`,
      [id, ownerId, JSON.stringify(steps), result.turnId],
    );
    refresh();
    return getPlan(id);
  }

  async function workspacePreview(): Promise<AgentWorkspaceView> {
    await ensure();
    const threadId = await activeThreadId();
    const [browserRow, events, activity] = await Promise.all([
      pool.query<{
        browserId: string;
        title: string;
        status: string;
        lastActivityAt: Date;
      }>(
        `SELECT u.session_id AS "browserId",left(COALESCE(m.text,u.prompt),100) AS title,u.status,COALESCE(e.created_at,u.created_at) AS "lastActivityAt"
         FROM turns u LEFT JOIN messages m ON m.id=u.message_id
         LEFT JOIN LATERAL (SELECT created_at FROM turn_events WHERE turn_id=u.id AND type IN ('tool_start','tool_complete') AND (summary='browser' OR summary='browser run' OR summary LIKE 'browser %') ORDER BY created_at DESC LIMIT 1) e ON true
         WHERE u.owner_id=$1 AND u.thread_id=$2 AND e.created_at IS NOT NULL
         ORDER BY e.created_at IS NULL,COALESCE(e.created_at,u.created_at) DESC LIMIT 1`,
        [ownerId, threadId],
      ),
      pool.query<{
        id: string;
        turn_id: string;
        type: string;
        summary: string;
        site: string | null;
        created_at: Date;
      }>(
        `SELECT e.id,e.turn_id,e.type,e.summary,e.site,e.created_at
         FROM turn_events e JOIN turns u ON u.id=e.turn_id AND u.owner_id=$1 AND u.thread_id=$2
         WHERE e.type IN ('step','tool_start','tool_complete','tool_failed','thought','message')
         ORDER BY e.created_at DESC,e.id DESC LIMIT 60`,
        [ownerId, threadId],
      ),
      options.readActivity().catch(() => [] as Activity[]),
    ]);
    const browser = browserRow.rows[0]
      ? {
          browserId: browserRow.rows[0].browserId,
          title: browserRow.rows[0].title,
          status: browserRow.rows[0].status,
          lastActivityAt: new Date(browserRow.rows[0].lastActivityAt).toISOString(),
        }
      : null;
    return {
      browser,
      activity: activity.filter((item) => !item.botId).slice(0, 20),
      events: events.rows.reverse().map((event) => ({
        id: event.id,
        turnId: event.turn_id,
        type: event.type,
        summary:
          event.type === 'tool_start' ||
          event.type === 'tool_complete' ||
          event.type === 'tool_failed'
            ? toolTitle(redact(event.summary)).slice(0, 160)
            : redact(event.summary).slice(0, 200),
        ...(event.site ? { site: redact(event.site).slice(0, 120) } : {}),
        createdAt: new Date(event.created_at).toISOString(),
      })),
    };
  }

  async function listInbox() {
    await ensure();
    const [ruleRows, itemRows] = await Promise.all([
      pool.query<{
        id: string;
        name: string;
        kind: 'local_webhook' | 'local_api';
        enabled: boolean;
        created_at: Date;
        updated_at: Date;
      }>(
        `SELECT id,name,kind,enabled,created_at,updated_at FROM agent_inbox_rules WHERE owner_id=$1 ORDER BY created_at DESC,id DESC`,
        [ownerId],
      ),
      pool.query<{
        id: string;
        rule_id: string;
        rule_name: string;
        payload: { subject?: string; from?: string; text?: string };
        preview: string;
        created_at: Date;
      }>(
        `SELECT i.id,i.rule_id,r.name AS rule_name,i.payload,i.preview,i.created_at
         FROM agent_inbox_items i JOIN agent_inbox_rules r ON r.id=i.rule_id AND r.owner_id=i.owner_id
         WHERE i.owner_id=$1 ORDER BY i.created_at DESC,i.id DESC LIMIT 50`,
        [ownerId],
      ),
    ]);
    const rules: AgentInboxRule[] = ruleRows.rows.map((row) => ({
      id: row.id,
      name: row.name,
      kind: row.kind,
      endpoint: `/api/agent/inbox/incoming/${row.id}`,
      enabled: row.enabled,
      createdAt: new Date(row.created_at).toISOString(),
      updatedAt: new Date(row.updated_at).toISOString(),
    }));
    const items: AgentInboxItem[] = itemRows.rows.map((row) => ({
      id: row.id,
      ruleId: row.rule_id,
      ruleName: row.rule_name,
      ...(row.payload.subject ? { subject: row.payload.subject.slice(0, 300) } : {}),
      ...(row.payload.from ? { from: row.payload.from.slice(0, 300) } : {}),
      text: (row.payload.text ?? row.preview).slice(0, 4000),
      createdAt: new Date(row.created_at).toISOString(),
    }));
    return { rules, items };
  }

  async function createInboxRule(raw: unknown) {
    await ensure();
    const body = z
      .object({
        name: z.string().trim().min(1).max(80),
        kind: z.enum(agentInboxKinds),
        enabled: z.boolean().default(true),
      })
      .strict()
      .parse(raw);
    const id = randomUUID();
    const row = (
      await pool.query<{ created_at: Date; updated_at: Date }>(
        `INSERT INTO agent_inbox_rules(id,owner_id,name,kind,enabled) VALUES($1,$2,$3,$4,$5) RETURNING created_at,updated_at`,
        [id, ownerId, body.name, body.kind, body.enabled],
      )
    ).rows[0]!;
    refresh();
    return {
      id,
      name: body.name,
      kind: body.kind,
      endpoint: `/api/agent/inbox/incoming/${id}`,
      enabled: body.enabled,
      createdAt: new Date(row.created_at).toISOString(),
      updatedAt: new Date(row.updated_at).toISOString(),
    } satisfies AgentInboxRule;
  }

  async function updateInboxRule(id: string, raw: unknown) {
    await ensure();
    const body = z
      .object({
        name: z.string().trim().min(1).max(80).optional(),
        enabled: z.boolean().optional(),
      })
      .strict()
      .refine(
        (value) => value.name !== undefined || value.enabled !== undefined,
        'Choose something to change.',
      )
      .parse(raw);
    const row = (
      await pool.query<{
        id: string;
        name: string;
        kind: 'local_webhook' | 'local_api';
        enabled: boolean;
        created_at: Date;
        updated_at: Date;
      }>(
        `UPDATE agent_inbox_rules SET name=COALESCE($3,name),enabled=COALESCE($4,enabled),updated_at=now()
         WHERE id=$1 AND owner_id=$2 RETURNING id,name,kind,enabled,created_at,updated_at`,
        [id, ownerId, body.name ?? null, body.enabled ?? null],
      )
    ).rows[0];
    if (!row) throw httpError('That inbox rule was not found.', 404);
    refresh();
    return {
      id: row.id,
      name: row.name,
      kind: row.kind,
      endpoint: `/api/agent/inbox/incoming/${row.id}`,
      enabled: row.enabled,
      createdAt: new Date(row.created_at).toISOString(),
      updatedAt: new Date(row.updated_at).toISOString(),
    } satisfies AgentInboxRule;
  }

  async function deleteInboxRule(id: string) {
    await ensure();
    const result = await pool.query('DELETE FROM agent_inbox_rules WHERE id=$1 AND owner_id=$2', [
      id,
      ownerId,
    ]);
    if (!result.rowCount) throw httpError('That inbox rule was not found.', 404);
    refresh();
    return { ok: true };
  }

  async function ingestInbox(id: string, raw: unknown) {
    await ensure();
    const rule = (
      await pool.query<{ id: string; enabled: boolean }>(
        'SELECT id,enabled FROM agent_inbox_rules WHERE id=$1 AND owner_id=$2',
        [id, ownerId],
      )
    ).rows[0];
    if (!rule) throw httpError('That inbox rule was not found.', 404);
    if (!rule.enabled) throw httpError('That inbox rule is turned off.', 409);
    const body = z
      .object({
        text: z.string().trim().min(1).max(20_000),
        subject: z.string().trim().max(300).optional(),
        from: z.string().trim().max(300).optional(),
      })
      .strict()
      .parse(raw);
    const safe = {
      text: redact(body.text).slice(0, 20_000),
      ...(body.subject ? { subject: redact(body.subject).slice(0, 300) } : {}),
      ...(body.from ? { from: redact(body.from).slice(0, 300) } : {}),
    };
    const preview = [safe.subject, safe.from, safe.text].filter(Boolean).join(' · ').slice(0, 500);
    const itemId = randomUUID();
    await pool.query(
      `INSERT INTO agent_inbox_items(id,owner_id,rule_id,payload,preview) VALUES($1,$2,$3,$4::jsonb,$5)`,
      [itemId, ownerId, id, JSON.stringify(safe), preview],
    );
    refresh();
    return { ok: true, itemId };
  }

  async function deleteInboxItem(id: string) {
    await ensure();
    const result = await pool.query('DELETE FROM agent_inbox_items WHERE id=$1 AND owner_id=$2', [
      id,
      ownerId,
    ]);
    if (!result.rowCount) throw httpError('That inbox item was not found.', 404);
    refresh();
    return { ok: true };
  }

  function recordHttpAudit(entry: AuditEntry) {
    const action = redact(`${entry.method} ${entry.route}`).slice(0, 240);
    const outcome = entry.outcome.slice(0, 20);
    const detail = `HTTP ${entry.status}`;
    auditQueue = auditQueue
      .then(async () => {
        await ensure();
        await pool.query(
          `INSERT INTO agent_audit_events(id,owner_id,source,action,outcome,detail) VALUES($1,$2,'http',$3,$4,$5)`,
          [randomUUID(), ownerId, action, outcome, detail],
        );
      })
      .catch((error) => {
        logFailure('audit_log_write_failed', error);
      });
  }

  async function mcpResponse(raw: unknown) {
    await ensure();
    const body = z
      .object({
        jsonrpc: z.literal('2.0'),
        id: z.union([z.string(), z.number(), z.null()]).optional(),
        method: z.string().min(1).max(80),
        params: z.record(z.string(), z.unknown()).optional(),
      })
      .passthrough()
      .parse(raw);
    if (body.id === undefined) return { status: 202 as const, body: null };
    const reply = (result: unknown) => ({
      status: 200 as const,
      body: { jsonrpc: '2.0', id: body.id, result },
    });
    const fail = (code: number, message: string) => ({
      status: 200 as const,
      body: { jsonrpc: '2.0', id: body.id, error: { code, message } },
    });
    if (body.method === 'initialize') {
      return reply({
        protocolVersion:
          typeof body.params?.protocolVersion === 'string'
            ? body.params.protocolVersion
            : '2025-06-18',
        capabilities: { tools: {} },
        serverInfo: { name: 'notbot-local-tools', version: '1.0.0' },
      });
    }
    if (body.method === 'ping') return reply({});
    if (body.method === 'tools/list') {
      const tools = await listTools();
      return reply({
        tools: tools.map((tool) => ({
          name: tool.name,
          description: tool.description,
          inputSchema: tool.inputSchema,
        })),
      });
    }
    if (body.method === 'tools/call') {
      const call = z
        .object({
          name: z.string().min(1).max(64),
          arguments: z.record(z.string(), z.unknown()).optional(),
        })
        .parse(body.params ?? {});
      const tool = (await listTools()).find((item) => item.name === call.name);
      if (!tool) return fail(-32602, `Unknown local tool "${call.name}".`);
      const input = sampleInputSchema.safeParse(call.arguments ?? {});
      if (!input.success) {
        return reply({
          content: [{ type: 'text', text: 'Check the supplied values for this tool.' }],
          isError: true,
        });
      }
      const result = dryRunTool(tool, input.data);
      return reply({
        content: [
          {
            type: 'text',
            text: result.ok ? result.output : result.errors.join(' '),
          },
        ],
        isError: !result.ok,
      });
    }
    return fail(-32601, `Unsupported MCP method "${body.method}".`);
  }

  async function onRequestAudit() {
    await ensure();
  }

  function registerRoutes(app: FastifyInstance) {
    app.get('/api/agent/permissions', async () => ({ permissions: await listPermissions() }));
    app.patch<{ Params: { connector: string } }>(
      '/api/agent/permissions/:connector',
      async (request) => {
        const connector = z.enum(connectorPermissionKeys).parse(request.params.connector);
        await onRequestAudit();
        return { permission: await updatePermission(connector, request.body) };
      },
    );

    app.get('/api/agent/approvals', async () => ({ approvals: await listApprovals() }));
    app.post<{ Params: { id: string } }>('/api/agent/approvals/:id/answer', async (request) =>
      answerApproval(z.uuid().parse(request.params.id), request.body),
    );

    app.get('/api/agent/audit', async () => ({ entries: await listAudit() }));

    app.get('/api/agent/plans', async () => ({ plans: await listPlans() }));
    app.post('/api/agent/plans', async (request) => ({ plan: await createPlan(request.body) }));
    app.post<{ Params: { id: string; action: string } }>(
      '/api/agent/plans/:id/:action',
      async (request) => {
        const action = z.enum(['pause', 'resume', 'retry', 'cancel']).parse(request.params.action);
        return { plan: await updatePlan(z.uuid().parse(request.params.id), action) };
      },
    );

    app.get('/api/agent/tools', async () => {
      await ensure();
      return {
        tools: await listTools(),
        mcp: {
          endpoint: '/api/agent/tools/mcp',
          transport: 'local-http',
          auth: 'owner-session-or-key',
        },
      };
    });
    app.post('/api/agent/tools/dry-run', async (request) => dryRun(request.body));
    app.post('/api/agent/tools', async (request) => ({ tool: await saveTool(request.body) }));
    app.patch<{ Params: { id: string } }>('/api/agent/tools/:id', async (request) => ({
      tool: await saveTool(request.body, z.uuid().parse(request.params.id)),
    }));
    app.delete<{ Params: { id: string } }>('/api/agent/tools/:id', async (request) => {
      await onRequestAudit();
      return deleteTool(z.uuid().parse(request.params.id));
    });
    app.post('/api/agent/tools/mcp', async (request, reply) => {
      const result = await mcpResponse(request.body);
      if (result.status === 202) return reply.code(202).send();
      return result.body;
    });

    app.get('/api/agent/workspace', async () => workspacePreview());

    app.get('/api/agent/inbox', async () => listInbox());
    app.post('/api/agent/inbox/rules', async (request) => ({
      rule: await createInboxRule(request.body),
    }));
    app.patch<{ Params: { id: string } }>('/api/agent/inbox/rules/:id', async (request) => ({
      rule: await updateInboxRule(z.uuid().parse(request.params.id), request.body),
    }));
    app.delete<{ Params: { id: string } }>('/api/agent/inbox/rules/:id', async (request) => {
      await onRequestAudit();
      return deleteInboxRule(z.uuid().parse(request.params.id));
    });
    app.post<{ Params: { id: string } }>('/api/agent/inbox/incoming/:id', async (request) => {
      await onRequestAudit();
      return ingestInbox(z.uuid().parse(request.params.id), request.body);
    });
    app.delete<{ Params: { id: string } }>('/api/agent/inbox/items/:id', async (request) => {
      await onRequestAudit();
      return deleteInboxItem(z.uuid().parse(request.params.id));
    });

    app.get('/api/agent/community', async (): Promise<CommunityLinks> => ({
      github: 'https://github.com/notbot-io/notbot',
      discord: 'https://discord.gg/Q25eWxyxU',
      ...(options.customDomain ? { customDomain: options.customDomain } : {}),
    }));
  }

  return {
    initialize: ensure,
    registerRoutes,
    recordHttpAudit,
    connectorPermissions: listPermissions,
    connectedPermission: async (
      connector: ConnectorPermissionKey,
      field: 'read' | 'write' | 'send',
    ) => {
      const permission = (await listPermissions()).find((item) => item.connector === connector);
      return permission ? permission[field] : true;
    },
    listApprovals,
    answerApproval,
    listAudit,
    listPlans,
    createPlan,
    updatePlan,
    listTools,
    workspacePreview,
  };
}

export type AgentControls = ReturnType<typeof createAgentControls>;
export type { GoalPlanCategory, AuditEntry };
