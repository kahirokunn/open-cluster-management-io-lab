import { useTranslation } from '@kinvolk/headlamp-plugin/lib';
import {
  DetailsGrid,
  Link,
  Loader,
  SectionBox,
  SimpleTable,
} from '@kinvolk/headlamp-plugin/lib/components/common';
import ManagedClusterLink from '../common/ManagedClusterLink';
import OCMResourceList from '../common/OCMResourceList';
import { ResourceErrorNotice, ResourceListState } from '../common/ResourceState';
import { SpecEditor } from '../common/SpecEditor';
import StatusLabel from '../common/StatusLabel';
import { DetailCoordinates, useDetailCoordinates } from '../common/useDetailCoordinates';
import { useSelectedNamespaces } from '../common/useSelectedNamespaces';
import { useOCMPageClusters } from '../helpers';
import { policyClusterLabel, rootPolicyLabel } from '../map/resources';
import { Policy } from '../resources';

const complianceStatus = new Map<string | undefined, 'success' | 'error' | 'warning'>([
  ['Compliant', 'success'],
  ['NonCompliant', 'error'],
  ['Pending', 'warning'],
]);

interface ClusterStatus {
  clustername: string;
  compliant?: string;
}

interface TemplateStatus {
  templateMeta?: { name?: string };
  compliant?: string;
  history?: { lastTimestamp?: string; message?: string }[];
}

function Compliance({ state }: { state?: string }) {
  const { t } = useTranslation();
  return (
    <StatusLabel status={complianceStatus.get(state) ?? 'unknown'}>
      {t(state || 'Unknown')}
    </StatusLabel>
  );
}

function clusterStatuses(policy: Policy): ClusterStatus[] {
  return (policy.jsonData.status?.status ?? []).filter((row: ClusterStatus) => row?.clustername);
}

export function PolicyList() {
  const { t } = useTranslation();
  const clusters = useOCMPageClusters();
  const namespace = useSelectedNamespaces();
  const result = Policy.useList({ clusters, namespace });
  return (
    <OCMResourceList<Policy>
      id="ocm-policies"
      title={t('Policies')}
      resource={t('policies')}
      namespaced
      empty={t('No policies found.')}
      result={result}
      columns={[
        'name',
        'cluster',
        'namespace',
        { label: t('Source Policy'), getValue: p => p.metadata.labels?.[rootPolicyLabel] || '-' },
        { label: t('Remediation'), getValue: p => p.jsonData.spec?.remediationAction || '-' },
        {
          label: t('Compliance'),
          getValue: p => t(p.complianceState),
          render: p => <Compliance state={p.complianceState} />,
        },
        {
          label: t('Noncompliant Clusters'),
          getValue: p => {
            const reports = clusterStatuses(p);
            return reports.length
              ? reports.filter(c => c.compliant === 'NonCompliant').length
              : '-';
          },
        },
        'age',
      ]}
    />
  );
}

function TemplateReports({ policies }: { policies: Policy[] }) {
  const { t } = useTranslation();
  const rows = policies.flatMap(policy => {
    const templates: TemplateStatus[] = policy.jsonData.status?.details ?? [];
    const cluster = policy.metadata.labels?.[policyClusterLabel] || policy.metadata.namespace;
    return templates.filter(Boolean).map(template => ({ cluster, ...template }));
  });
  return (
    <SimpleTable
      data={rows}
      emptyMessage={t('No template reports yet.')}
      columns={[
        { label: t('Managed Cluster'), datum: 'cluster' },
        { label: t('Template'), getter: row => row.templateMeta?.name || '-' },
        { label: t('Compliance'), getter: row => <Compliance state={row.compliant} /> },
        {
          label: t('Latest Report'),
          getter: (row: TemplateStatus) => {
            const [latest, ...earlier] = row.history ?? [];
            if (!latest) return '-';
            return (
              <div style={{ overflowWrap: 'anywhere' }}>
                <div>{latest.lastTimestamp}</div>
                {latest.message}
                {earlier.length > 0 && (
                  <details>
                    <summary>{t('Earlier Reports')}</summary>
                    {earlier.map((event, i) => (
                      <p key={i}>
                        {event.lastTimestamp} · {event.message}
                      </p>
                    ))}
                  </details>
                )}
              </div>
            );
          },
        },
      ]}
    />
  );
}

function ReplicaReports({ policy }: { policy: Policy }) {
  const { t } = useTranslation();
  const root = policy.metadata.namespace + '.' + policy.metadata.name;
  const copies = Policy.useList({
    clusters: [policy.cluster],
    labelSelector: rootPolicyLabel + '=' + root,
  });
  const items =
    copies.items?.filter(
      copy => copy.cluster === policy.cluster && copy.metadata.labels?.[rootPolicyLabel] === root
    ) ?? null;
  return (
    <ResourceListState
      result={{ ...copies, items }}
      resource={t('replicated policies')}
      empty={t('No replicated policies found.')}
    >
      {policies => <TemplateReports policies={policies} />}
    </ResourceListState>
  );
}

export function PolicyDetail(selected: DetailCoordinates = {}) {
  const { t } = useTranslation();
  const { name, namespace, cluster } = useDetailCoordinates(selected);
  const [policy, error] = Policy.useGet(name!, namespace, { cluster });
  if (!policy || [401, 403, 404].includes(error?.status)) {
    return (
      <SectionBox title={t('Policy')}>
        {error ? (
          <ResourceErrorNotice resource={t('Policy')} error={error} />
        ) : (
          <Loader title={t('Loading…')} />
        )}
      </SectionBox>
    );
  }
  const source = policy.metadata.labels?.[rootPolicyLabel];
  const reports = source ? [] : clusterStatuses(policy);
  return (
    <>
      {error && <ResourceErrorNotice resource={t('Policy')} error={error} hasData />}
      <DetailsGrid
        noDefaultActions
        resourceType={Policy}
        name={policy.metadata.name}
        namespace={policy.metadata.namespace}
        cluster={policy.cluster}
        withEvents
        actions={source ? [] : [<SpecEditor key="edit-policy" item={policy} disabled={!!error} />]}
        extraInfo={[
          { name: t('Compliance'), value: <Compliance state={policy.complianceState} /> },
          { name: t('Remediation'), value: policy.jsonData.spec?.remediationAction || '-' },
          {
            name: t('Source Policy'),
            value:
              source && source.includes('.') ? (
                <Link
                  routeName="ocm-policy-detail"
                  params={{
                    cluster: policy.cluster,
                    namespace: source.split('.')[0],
                    name: source.slice(source.indexOf('.') + 1),
                  }}
                >
                  {source}
                </Link>
              ) : (
                '-'
              ),
          },
        ]}
        extraSections={[
          {
            id: 'ocm.policy-clusters',
            section: !source && (
              <SectionBox title={t('Cluster Compliance')}>
                <SimpleTable
                  data={reports}
                  emptyMessage={t('No cluster reports yet.')}
                  columns={[
                    {
                      label: t('Managed Cluster'),
                      getter: (c: ClusterStatus) => (
                        <ManagedClusterLink hub={policy.cluster} name={c.clustername} />
                      ),
                    },
                    {
                      label: t('Compliance'),
                      getter: (c: ClusterStatus) => <Compliance state={c.compliant} />,
                    },
                  ]}
                />
              </SectionBox>
            ),
          },
          {
            id: 'ocm.policy-reports',
            section: (
              <SectionBox title={t('Template Compliance and Violations')}>
                {source || policy.jsonData.status?.details?.length ? (
                  <TemplateReports policies={[policy]} />
                ) : (
                  <ReplicaReports policy={policy} />
                )}
              </SectionBox>
            ),
          },
        ]}
      />
    </>
  );
}
