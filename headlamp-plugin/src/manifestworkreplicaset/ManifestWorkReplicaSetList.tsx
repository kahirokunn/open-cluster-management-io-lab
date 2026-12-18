import { useTranslation } from '@kinvolk/headlamp-plugin/lib';
import OCMResourceList from '../common/OCMResourceList';
import { useSelectedNamespaces } from '../common/useSelectedNamespaces';
import { getConditionStatus, useOCMPageClusters } from '../helpers';
import { ManifestWorkReplicaSet } from '../resources';
import { AppliedLabel, PlacementLinks } from './ReplicaSetStatus';

export default function ManifestWorkReplicaSetList() {
  const { t } = useTranslation();
  const clusters = useOCMPageClusters();
  const namespace = useSelectedNamespaces();
  const result = ManifestWorkReplicaSet.useList({ clusters, namespace });

  return (
    <OCMResourceList<ManifestWorkReplicaSet>
      id="ocm-manifestworkreplicasets"
      title={t('ManifestWorkReplicaSets')}
      namespaced
      result={result}
      resource={t('manifest work replica sets')}
      empty={t('No manifest work replica sets found.')}
      columns={[
        'name',
        'cluster',
        'namespace',
        {
          label: t('Placements'),
          getValue: r => r.placementRefs.map(ref => ref.name).join(', '),
          render: (r: ManifestWorkReplicaSet) => <PlacementLinks replicaSet={r} />,
        },
        {
          label: t('Manifests'),
          getValue: (r: ManifestWorkReplicaSet) => r.manifests.length.toString(),
        },
        {
          label: t('ManifestWorks'),
          getValue: (r: ManifestWorkReplicaSet) =>
            t('{{available}} / {{total}} available', {
              available: r.summary.available ?? 0,
              total: r.summary.total ?? 0,
            }),
        },
        {
          label: t('Status'),
          getValue: r => {
            const condition = getConditionStatus(
              r.jsonData.status?.conditions,
              'ManifestworkApplied'
            );
            if (condition?.status === 'True') return t('Applied');
            if (condition?.status === 'False') return condition.reason || t('Not Applied');
            return t('Unknown');
          },
          render: (r: ManifestWorkReplicaSet) => <AppliedLabel replicaSet={r} />,
        },
        'age',
      ]}
    />
  );
}
