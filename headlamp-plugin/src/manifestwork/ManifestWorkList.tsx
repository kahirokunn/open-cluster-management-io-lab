import { useTranslation } from '@kinvolk/headlamp-plugin/lib';
import { Link } from '@kinvolk/headlamp-plugin/lib/components/common';
import OCMResourceList from '../common/OCMResourceList';
import { useConditionColumn } from '../common/StatusLabel';
import { useSelectedNamespaces } from '../common/useSelectedNamespaces';
import { useOCMPageClusters } from '../helpers';
import { replicaSetOf } from '../manifestworkreplicaset/owner';
import { ManifestWork, ManifestWorkReplicaSet } from '../resources';
import WorkSource, { workController } from './WorkSource';

/**
 * Lists ManifestWorks: all of them, or only those a ManifestWorkReplicaSet created.
 */
export default function ManifestWorkList({ replicaSet }: { replicaSet?: ManifestWorkReplicaSet }) {
  const { t } = useTranslation();
  const conditionColumn = useConditionColumn();
  const clusters = useOCMPageClusters();
  const namespace = useSelectedNamespaces();
  const result = ManifestWork.useList({
    clusters: replicaSet ? [replicaSet.cluster] : clusters,
    namespace: replicaSet ? undefined : namespace,
  });
  const items =
    replicaSet && result.items
      ? result.items.filter(work => {
          const owner = replicaSetOf(work);
          return (
            owner?.namespace === replicaSet.metadata.namespace &&
            owner?.name === replicaSet.metadata.name
          );
        })
      : result.items;

  return (
    <OCMResourceList<ManifestWork>
      id={replicaSet ? 'ocm-replicaset-manifestworks' : 'ocm-manifestworks'}
      title={t('ManifestWorks')}
      namespaced={!replicaSet}
      result={{ ...result, items }}
      resource={t('manifest works')}
      empty={replicaSet ? t('No manifest works created yet.') : t('No manifest works found.')}
      columns={[
        'name',
        'cluster',
        {
          label: t('Target Cluster'),
          getValue: w => w.metadata.namespace,
          render: w => (
            <Link
              routeName="ocm-cluster-detail"
              params={{ name: w.metadata.namespace, cluster: w.cluster }}
            >
              {w.metadata.namespace}
            </Link>
          ),
        },
        ...(replicaSet
          ? []
          : [
              {
                label: t('Source'),
                getValue: (work: ManifestWork) => {
                  const owner = replicaSetOf(work);
                  return owner
                    ? 'ReplicaSet ' + owner.namespace + '/' + owner.name
                    : workController(work) ?? t('Manual');
                },
                render: (work: ManifestWork) => <WorkSource work={work} />,
              },
            ]),
        {
          label: t('Manifests'),
          getValue: (w: InstanceType<typeof ManifestWork>) => w.manifestCount.toString(),
        },
        conditionColumn(t('Applied'), 'Applied', t('Applied'), t('Not Applied')),
        conditionColumn(t('Available'), 'Available', t('Available'), t('Unavailable')),
        'age',
      ]}
    />
  );
}
