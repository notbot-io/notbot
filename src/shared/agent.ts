import type { Activity, CurrentBrowser } from './contracts.ts';
import type { AskReason } from './trust.ts';

export const connectorPermissionKeys = [
  'gmail',
  'outlook',
  'whatsapp',
  'facebook',
  'instagram',
  'telegram',
  'local-knowledge',
  'mcp',
] as const;

export type ConnectorPermissionKey = (typeof connectorPermissionKeys)[number];
export type ConnectorPermissionField = 'read' | 'write' | 'send';

export const connectorPermissionInfo: Record<
  ConnectorPermissionKey,
  { name: string; description: string }
> = {
  gmail: {
    name: 'Gmail',
    description: 'Read mail, create drafts and labels, or send email.',
  },
  outlook: {
    name: 'Outlook',
    description: 'Read mail and calendars, change items, or send messages.',
  },
  whatsapp: {
    name: 'WhatsApp',
    description: 'Read chats, change conversations, or send messages.',
  },
  facebook: {
    name: 'Facebook',
    description: 'Read Pages and Messenger, publish updates, or send messages.',
  },
  instagram: {
    name: 'Instagram',
    description: 'Read posts and inbox, publish content, or reply to messages.',
  },
  telegram: {
    name: 'Telegram',
    description: 'Read chats, change settings, or send messages.',
  },
  'local-knowledge': {
    name: 'Local Knowledge',
    description: 'Search local knowledge and files, or change local workspace items.',
  },
  mcp: {
    name: 'MCP & custom tools',
    description: 'Call local tool templates and connected MCP, HTTP or CLI tools.',
  },
};

export interface ConnectorPermission {
  connector: ConnectorPermissionKey;
  name: string;
  read: boolean;
  write: boolean;
  send: boolean;
  updatedAt?: string;
}

export interface ConnectorPermissionPatch {
  read?: boolean;
  write?: boolean;
  send?: boolean;
}

export const connectorPermissionFields: ConnectorPermissionField[] = ['read', 'write', 'send'];

export function emptyConnectorPermissions(): ConnectorPermission[] {
  return connectorPermissionKeys.map((connector) => ({
    connector,
    name: connectorPermissionInfo[connector].name,
    read: true,
    write: true,
    send: true,
  }));
}

const sendWords =
  /(^|[_\s-])(send|post|publish|reply|forward|message|comment|tweet|invite|share|upload|submit)([_\s-]|$)/i;
const readWords =
  /(^|[_\s-])(get|list|search|fetch|read|profile|describe|status|count|find|lookup|check)([_\s-]|$)/i;

function fieldOf(text: string, method?: string): ConnectorPermissionField {
  if (/^(post|put|patch)$/i.test(method ?? '') && sendWords.test(text)) return 'send';
  if (sendWords.test(text)) return 'send';
  if (/^(get|head|options)$/i.test(method ?? '') || readWords.test(text)) return 'read';
  return 'write';
}

function connectorFromHint(text: string): ConnectorPermissionKey | undefined {
  if (/gmail/i.test(text)) return 'gmail';
  if (/outlook|microsoft/i.test(text)) return 'outlook';
  if (/whatsapp/i.test(text)) return 'whatsapp';
  if (/facebook|messenger/i.test(text)) return 'facebook';
  if (/instagram/i.test(text)) return 'instagram';
  if (/telegram/i.test(text)) return 'telegram';
  return undefined;
}

export function connectorPermissionForAction(
  action: string,
  args?: Record<string, unknown>,
): { connector: ConnectorPermissionKey; field: ConnectorPermissionField } | null {
  const upper = action.toUpperCase();
  const simplePrefixes: Array<[string, ConnectorPermissionKey]> = [
    ['GMAIL_', 'gmail'],
    ['OUTLOOK_', 'outlook'],
    ['MICROSOFT_', 'outlook'],
    ['WHATSAPP_', 'whatsapp'],
    ['FACEBOOK_', 'facebook'],
    ['MESSENGER_', 'facebook'],
    ['INSTAGRAM_', 'instagram'],
    ['TELEGRAM_', 'telegram'],
  ];
  for (const [prefix, connector] of simplePrefixes) {
    if (upper.startsWith(prefix))
      return { connector, field: fieldOf(upper.slice(prefix.length).replaceAll('_', ' ')) };
  }
  if (upper.startsWith('LOCAL_FILES_') || upper.startsWith('KNOWLEDGE_'))
    return {
      connector: 'local-knowledge',
      field: fieldOf(upper.replace(/^(LOCAL_FILES_|KNOWLEDGE_)/, '').replaceAll('_', ' ')),
    };
  if (upper === 'LOCAL_KNOWLEDGE_READ' || upper === 'LOCAL_KNOWLEDGE_SEARCH')
    return { connector: 'local-knowledge', field: 'read' };
  if (upper === 'NOTBOT_READ_SOURCE') return { connector: 'local-knowledge', field: 'read' };
  if (upper.startsWith('CONNECTED_') || upper.startsWith('MCP__')) {
    const strings: string[] = [upper];
    let method: string | undefined;
    const visit = (value: unknown, depth: number) => {
      if (depth > 3 || value === null || value === undefined) return;
      if (typeof value === 'string') {
        strings.push(value.slice(0, 300));
        return;
      }
      if (typeof value !== 'object') return;
      if (Array.isArray(value)) {
        for (const item of value.slice(0, 8)) visit(item, depth + 1);
        return;
      }
      for (const [key, entry] of Object.entries(value).slice(0, 20)) {
        if (key.toLowerCase() === 'method' && typeof entry === 'string') method = entry;
        visit(entry, depth + 1);
      }
    };
    visit(args, 0);
    const hint = strings.join(' ');
    const named = connectorFromHint(hint);
    const tool =
      typeof args?.tool === 'string'
        ? args.tool
        : typeof args?.name === 'string'
          ? args.name
          : typeof args?.path === 'string'
            ? args.path
            : typeof args?.command === 'string'
              ? args.command
              : '';
    const field = fieldOf(`${upper} ${tool}`, method);
    return { connector: named ?? 'mcp', field };
  }
  return null;
}

export const goalPlanCategories = [
  'research',
  'comparison',
  'itinerary',
  'inbox',
  'files',
  'general',
] as const;
export type GoalPlanCategory = (typeof goalPlanCategories)[number];
export type GoalPlanStatus = 'active' | 'paused' | 'failed' | 'done' | 'cancelled';
export type GoalStepStatus = 'pending' | 'active' | 'done' | 'failed';

export interface GoalPlanStep {
  title: string;
  status: GoalStepStatus;
}

export interface GoalPlan {
  id: string;
  threadId: string;
  goal: string;
  category: GoalPlanCategory;
  steps: GoalPlanStep[];
  status: GoalPlanStatus;
  turnId?: string;
  turnStatus?: string;
  waitingReason?: string;
  createdAt: string;
  updatedAt: string;
}

export const goalPlanStatusLabels: Record<GoalPlanStatus, string> = {
  active: 'Active',
  paused: 'Paused',
  failed: 'Failed',
  done: 'Done',
  cancelled: 'Stopped',
};

export interface ApprovalQueueItem {
  id: string;
  action: string;
  title: string;
  app?: string;
  slug?: string;
  fields?: Array<{ label: string; value: string }>;
  body?: string;
  bodyCut?: boolean;
  decline?: string;
  question?: string;
  reason?: AskReason;
  createdAt: string;
  threadId: string;
  messageId?: string;
  task?: { id: string; title: string } | null;
}

export interface AuditViewEntry {
  id: string;
  at: string;
  source: 'http' | 'approval' | 'action';
  action: string;
  outcome: string;
  detail?: string;
}

export type LocalToolKind = 'read' | 'write';

export interface LocalToolProperty {
  type: 'string' | 'number' | 'boolean';
  description?: string;
}

export interface LocalToolInputSchema {
  type: 'object';
  properties: Record<string, LocalToolProperty>;
  required?: string[];
  additionalProperties?: boolean;
}

export interface LocalToolDefinition {
  id: string;
  name: string;
  description: string;
  kind: LocalToolKind;
  inputSchema: LocalToolInputSchema;
  template: string;
  createdAt: string;
  updatedAt: string;
}

export interface LocalToolDraft {
  name: string;
  description: string;
  kind: LocalToolKind;
  inputSchema: LocalToolInputSchema;
  template: string;
}

export interface LocalToolDryRunResponse {
  ok: boolean;
  errors: string[];
  missing: string[];
  output: string;
}

export const agentInboxKinds = ['local_webhook', 'local_api'] as const;
export type AgentInboxKind = (typeof agentInboxKinds)[number];
export const agentInboxKindLabels: Record<AgentInboxKind, string> = {
  local_webhook: 'Local webhook',
  local_api: 'Local API',
};

export interface AgentInboxRule {
  id: string;
  name: string;
  kind: AgentInboxKind;
  endpoint: string;
  enabled: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface AgentInboxItem {
  id: string;
  ruleId: string;
  ruleName: string;
  subject?: string;
  from?: string;
  text: string;
  createdAt: string;
}

export interface AgentWorkspaceEvent {
  id: string;
  turnId: string;
  type: string;
  summary: string;
  site?: string;
  createdAt: string;
}

export interface AgentWorkspaceView {
  browser: CurrentBrowser | null;
  activity: Activity[];
  events: AgentWorkspaceEvent[];
}

export interface CommunityLinks {
  github: string;
  discord: string;
  customDomain?: string;
}
