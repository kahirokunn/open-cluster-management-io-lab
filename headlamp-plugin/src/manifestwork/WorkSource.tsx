import { useTranslation } from '@kinvolk/headlamp-plugin/lib';
import { Link } from '@kinvolk/headlamp-plugin/lib/components/common';
import { Box } from '@mui/material';
import StatusLabel from '../common/StatusLabel';
import { replicaSetOf } from '../manifestworkreplicaset/owner';
import { ManifestWork } from '../resources';

export function workController(work: ManifestWork) {
  const addon = work.metadata.labels?.['open-cluster-management.io/addon-name'];
  if (addon !== undefined) return 'ManagedClusterAddOn/' + addon;
  const owner = work.metadata.ownerReferences?.find(ref => ref.controller);
  return owner && owner.kind + '/' + owner.name;
}

export default function WorkSource({ work }: { work: ManifestWork }) {
  const { t } = useTranslation();
  const replicaSet = replicaSetOf(work);
  if (!replicaSet)
    return <StatusLabel status="unknown">{workController(work) ?? t('Manual')}</StatusLabel>;

  return (
    <Box component="span" sx={{ display: 'inline-flex', alignItems: 'center', gap: 1 }}>
      <StatusLabel status="success">ReplicaSet</StatusLabel>
      <Link
        routeName="ocm-manifestworkreplicaset-detail"
        params={{ ...replicaSet, cluster: work.cluster }}
      >
        {replicaSet.namespace}/{replicaSet.name}
      </Link>
    </Box>
  );
}
