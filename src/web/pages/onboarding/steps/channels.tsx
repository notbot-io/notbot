import { useState } from 'react';
import { connectorDefinitions, type SocialConnectorProvider } from '../../../../shared/connectors';
import { ConnectRow } from '../../../components/connect-row';
import {
  ConnectorBadge,
  ConnectorDialog,
  ConnectorLogo,
  useConnectorList,
} from '../../../components/connectors';
import { Rise } from '../../../ui/motion';
import { Button, Notice } from '../../../ui/ui';
import type { StepProps } from '..';
import { Bubble, Footer, Messages, useReveal, type RevealStep } from '../motion';
import './channels.css';

const sequence: RevealStep[] = [{ typing: 500 }, { wait: 200 }];

export function Channels({ arrived, onNext, onBack, onSkip }: StepProps) {
  const { revealed, typing, done, skip } = useReveal(sequence, {
    enabled: arrived === 'forward',
  });
  const { connectors, loading, error, reload } = useConnectorList();
  const [active, setActive] = useState<SocialConnectorProvider>();
  const [notice, setNotice] = useState('');

  return (
    <section className="ob-step ob-channels" onClick={done ? undefined : skip}>
      <Messages
        revealed={revealed}
        typing={typing}
        items={[
          <Bubble>
            You can also add messaging and social accounts. Connect what you use now, or continue
            and set them up later in Apps.
          </Bubble>,
        ]}
      />
      <Rise show={revealed >= 2} className="ob-personal-choices">
        {error && (
          <Notice>
            {error}{' '}
            <Button variant="ghost" size="sm" onClick={() => void reload()}>
              Try again
            </Button>
          </Notice>
        )}
        {loading ? (
          <p className="ob-personal-muted">Checking connectors…</p>
        ) : (
          <div className="connect-rows">
            {connectorDefinitions.map((definition) => {
              const connector = connectors.find((item) => item.provider === definition.provider);
              const account = connector?.accountHandle ?? connector?.accountName;
              const detail =
                connector?.state === 'needs_setup'
                  ? connector.detail
                  : connector?.state === 'unavailable'
                    ? connector.detail
                    : definition.description;
              return (
                <ConnectRow
                  key={definition.provider}
                  data-provider={definition.provider}
                  data-connected={Boolean(connector?.connected)}
                  logo={<ConnectorLogo provider={definition.provider} size={28} />}
                  name={definition.name}
                  details={[
                    detail,
                    connector?.connected && account ? (
                      <span data-analytics-private>{account}</span>
                    ) : null,
                  ].filter(Boolean)}
                  actions={
                    <div className="ob-connector-actions">
                      {connector && <ConnectorBadge connector={connector} />}
                      <Button
                        variant={connector?.connected ? 'ghost' : 'secondary'}
                        size="sm"
                        disabled={!connector || Boolean(active)}
                        onClick={() => {
                          setNotice('');
                          setActive(definition.provider);
                        }}
                      >
                        {connector?.connected
                          ? 'Manage'
                          : connector?.state === 'needs_setup'
                            ? 'Finish setup'
                            : 'Connect'}
                        <span className="sr-only">{` ${definition.name}`}</span>
                      </Button>
                    </div>
                  }
                />
              );
            })}
          </div>
        )}
        {notice && (
          <Notice kind="success" onDismiss={() => setNotice('')}>
            {notice}
          </Notice>
        )}
        <p className="ob-personal-muted">
          Local connectors stay on this computer. NotBot Cloud sync is upcoming.
        </p>
      </Rise>
      <Footer
        show={revealed >= 2}
        onBack={onBack}
        onNext={onNext}
        skipLabel="Continue without connectors"
        onSkip={() => {
          setActive(undefined);
          onSkip?.();
          onNext();
        }}
      />
      {active && (
        <ConnectorDialog
          provider={active}
          connector={connectors.find((item) => item.provider === active)}
          onClose={() => {
            setActive(undefined);
            void reload();
          }}
          onChanged={() => void reload()}
          onNotice={(message) => setNotice(message)}
        />
      )}
    </section>
  );
}
