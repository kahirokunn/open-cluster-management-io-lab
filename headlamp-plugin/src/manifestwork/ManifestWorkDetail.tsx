import { useTranslation } from '@kinvolk/headlamp-plugin/lib';
import {
  ConditionsTable,
  DetailsGrid,
  Link,
  Loader,
  SectionBox,
  SimpleTable,
} from '@kinvolk/headlamp-plugin/lib/components/common';
import { ResourceErrorNotice } from '../common/ResourceState';
import { SpecEditor } from '../common/SpecEditor';
import { ConditionStatusLabel } from '../common/StatusLabel';
import { DetailCoordinates, useDetailCoordinates } from '../common/useDetailCoordinates';
import { getConditionStatus } from '../helpers';
import { replicaSetOf } from '../manifestworkreplicaset/owner';
import { ManifestWork } from '../resources';
import ManifestsSection from './ManifestsSection';
import WorkSource, { workController } from './WorkSource';

interface ManifestStatus {
  resourceMeta?: { kind?: string; name?: string; namespace?: string };
  conditions?: { type: string; status: string; reason?: string; message?: string }[];
  statusFeedback?: {
    values?: {
      name: string;
      fieldValue: { integer?: number; boolean?: boolean; string?: string; jsonRaw?: string };
    }[];
  };
}

const wrapAnywhere = { overflowWrap: 'anywhere' } as const;

function conditionIssues({ conditions }: ManifestStatus) {
  const issues = conditions?.filter(
    c =>
      (c.type === 'Degraded' ? c.status !== 'False' : c.status !== 'True') &&
      (c.reason || c.message)
  );
  if (!issues?.length) return '-';
  return issues.map(c => (
    <div key={c.type} style={wrapAnywhere}>
      {[`${c.type}=${c.status}`, c.reason, c.message].filter(Boolean).join(' · ')}
    </div>
  ));
}

function feedbackValues({ statusFeedback }: ManifestStatus) {
  const values = statusFeedback?.values;
  if (!values?.length) return '-';
  return values.map(({ name, fieldValue }) => (
    <div key={name} style={wrapAnywhere}>
      <strong>{name}</strong>{' '}
      <code>
        {String(
          fieldValue.integer ?? fieldValue.boolean ?? fieldValue.string ?? fieldValue.jsonRaw ?? '-'
        )}
      </code>
    </div>
  ));
}

export default function ManifestWorkDetail(selected: DetailCoordinates = {}) {
  const { t } = useTranslation();
  const { namespace, name, cluster: connection } = useDetailCoordinates(selected);
  const [work, error] = ManifestWork.useGet(name!, namespace, { cluster: connection });

  if (!work || error?.status === 401 || error?.status === 403 || error?.status === 404) {
    return (
      <SectionBox title="ManifestWork">
        {error ? (
          <ResourceErrorNotice error={error} resource="ManifestWork" />
        ) : (
          <Loader title={t('Loading ManifestWork…')} />
        )}
      </SectionBox>
    );
  }

  const applied = getConditionStatus(work.jsonData.status?.conditions, 'Applied');
  const available = getConditionStatus(work.jsonData.status?.conditions, 'Available');
  const generated = replicaSetOf(work) || workController(work);

  const resourceStatuses: ManifestStatus[] = work.jsonData.status?.resourceStatus?.manifests ?? [];

  const conditionLabel = (row: ManifestStatus, type: string) => (
    <ConditionStatusLabel status={getConditionStatus(row.conditions, type)?.status} />
  );

  return (
    <>
      {error && <ResourceErrorNotice error={error} resource="ManifestWork" hasData />}
      <DetailsGrid
        noDefaultActions
        resourceType={ManifestWork}
        actions={generated ? [] : [<SpecEditor key="edit-work" item={work} disabled={!!error} />]}
        name={work.metadata.name}
        cluster={work.cluster}
        namespace={work.metadata.namespace}
        withEvents
        extraInfo={[
          {
            name: t('Source'),
            value: <WorkSource work={work} />,
          },
          {
            name: t('Target Cluster'),
            value: (
              <Link
                routeName="ocm-cluster-detail"
                params={{ name: work.metadata.namespace, cluster: work.cluster }}
              >
                {work.metadata.namespace}
              </Link>
            ),
          },
          {
            name: t('Manifests'),
            value: work.manifestCount.toString(),
          },
          {
            name: t('Applied'),
            value: (
              <ConditionStatusLabel
                status={applied?.status}
                whenTrue={t('Applied')}
                whenFalse={t('Not Applied')}
              />
            ),
          },
          {
            name: t('Available'),
            value: (
              <ConditionStatusLabel
                status={available?.status}
                whenTrue={t('Available')}
                whenFalse={t('Unavailable')}
              />
            ),
          },
        ]}
        extraSections={[
          {
            id: 'ocm.manifests',
            section: <ManifestsSection owner={work} manifests={work.manifests} />,
          },
          {
            id: 'ocm.resource-status',
            section:
              resourceStatuses.length > 0 ? (
                <SectionBox title={t('Resource Status')}>
                  <SimpleTable
                    data={resourceStatuses}
                    columns={[
                      {
                        label: t('Kind'),
                        getter: (r: ManifestStatus) => r.resourceMeta?.kind ?? '-',
                      },
                      {
                        label: t('Name'),
                        getter: (r: ManifestStatus) => r.resourceMeta?.name ?? '-',
                      },
                      {
                        label: t('Namespace'),
                        getter: (r: ManifestStatus) => r.resourceMeta?.namespace || '-',
                      },
                      { label: t('Applied'), getter: r => conditionLabel(r, 'Applied') },
                      { label: t('Available'), getter: r => conditionLabel(r, 'Available') },
                      { label: t('Reason'), getter: conditionIssues },
                      { label: t('Feedback'), getter: feedbackValues },
                    ]}
                  />
                </SectionBox>
              ) : null,
          },
          {
            id: 'ocm.conditions',
            section: (
              <SectionBox title={t('Conditions')}>
                <ConditionsTable resource={work.jsonData} />
              </SectionBox>
            ),
          },
        ]}
      />
    </>
  );
}
