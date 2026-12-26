export const socialConnectorProviders = [
  'facebook',
  'instagram',
  'whatsapp',
  'telegram',
  'messenger',
  'outlook',
] as const;
export type SocialConnectorProvider = (typeof socialConnectorProviders)[number];

export const localConnectorProviders = ['facebook', 'instagram'] as const;
export type LocalConnectorProvider = (typeof localConnectorProviders)[number];

export type ConnectorSetupKind = 'local' | 'channel';

export interface ConnectorDefinition {
  provider: SocialConnectorProvider;
  name: string;
  description: string;
  setupKind: ConnectorSetupKind;
  localOnly: true;
}

export const connectorDefinitions: readonly ConnectorDefinition[] = [
  {
    provider: 'facebook',
    name: 'Facebook',
    description: 'Keep a Page token and webhook settings in local state.',
    setupKind: 'local',
    localOnly: true,
  },
  {
    provider: 'instagram',
    name: 'Instagram',
    description: 'Keep an Instagram account token and webhook settings in local state.',
    setupKind: 'local',
    localOnly: true,
  },
  {
    provider: 'whatsapp',
    name: 'WhatsApp',
    description: 'Chat with NotBot in WhatsApp from this computer.',
    setupKind: 'channel',
    localOnly: true,
  },
  {
    provider: 'telegram',
    name: 'Telegram',
    description: 'Message NotBot in a private chat with your own bot.',
    setupKind: 'channel',
    localOnly: true,
  },
  {
    provider: 'messenger',
    name: 'Facebook Messenger',
    description: 'Chat with NotBot through your own Facebook Page.',
    setupKind: 'channel',
    localOnly: true,
  },
  {
    provider: 'outlook',
    name: 'Outlook',
    description: 'Connect Outlook email account to NotBot for local-first messaging.',
    setupKind: 'local',
    localOnly: true,
  },
];

export function connectorDefinition(provider: SocialConnectorProvider) {
  return connectorDefinitions.find((entry) => entry.provider === provider)!;
}

export function isSocialConnectorProvider(value: string): value is SocialConnectorProvider {
  return (socialConnectorProviders as readonly string[]).includes(value);
}

export type ConnectorState = 'connected' | 'needs_setup' | 'not_connected' | 'unavailable';

export interface ConnectorSummary {
  provider: SocialConnectorProvider;
  name: string;
  description: string;
  setupKind: ConnectorSetupKind;
  state: ConnectorState;
  connected: boolean;
  accountId?: string;
  accountName?: string;
  accountHandle?: string;
  detail?: string;
  webhookUrl?: string;
  transport: 'available' | 'needs_bridge';
  localOnly: true;
}

export interface ConnectorListResponse {
  connectors: ConnectorSummary[];
}

export const connectorSuccess = {
  saved: (name: string) => `${name} settings saved locally.`,
  removed: (name: string) => `${name} disconnected on this computer.`,
};
