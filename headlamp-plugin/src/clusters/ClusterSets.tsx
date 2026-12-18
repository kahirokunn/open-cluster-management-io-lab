import { useTranslation } from '@kinvolk/headlamp-plugin/lib';
import { Link } from '@kinvolk/headlamp-plugin/lib/components/common';
import { Stack } from '@mui/material';
import { useMemo, useState } from 'react';
import { customResourceNameColumn } from '../common/CustomResourceLink';
import OCMResourceList from '../common/OCMResourceList';
import { type HubListState, hubListState, ResourceErrorNotice } from '../common/ResourceState';
import { useConditionColumn } from '../common/StatusLabel';
import { useSelectedNamespaces } from '../common/useSelectedNamespaces';
import { getConditionStatus, useOCMPageClusters } from '../helpers';
import { clusterSetContains, clusterSetSelectorType } from '../map/resources';
import { ManagedCluster, ManagedClusterSet, ManagedClusterSetBinding } from '../resources';

/** Mounts the member links only once the panel is opened; a fleet can have thousands of them. */
function MemberList({ members, summary }: { members: ManagedCluster[]; summary: string }) {
  const [open, setOpen] = useState(false);
  return (
    <details onToggle={event => setOpen(event.currentTarget.open)}>
      <summary>{summary}</summary>
      {open && (
        <Stack>
          {members.map(member => (
            <Link key={member.metadata.name} kubeObject={member}>
              {member.metadata.name}
            </Link>
          ))}
        </Stack>
      )}
    </details>
  );
}

/** Kept apart from the sets so member updates do not re-render this table. */
function ClusterSetBindings() {
  const { t } = useTranslation();
  const conditionColumn = useConditionColumn();
  const clusters = useOCMPageClusters();
  const namespace = useSelectedNamespaces();
  const bindings = ManagedClusterSetBinding.useList({ clusters, namespace });
  return (
    <OCMResourceList<ManagedClusterSetBinding>
      id="ocm-clustersetbindings"
      title={t('Cluster Set Bindings')}
      namespaced
      resource={t('cluster set bindings')}
      empty={t('No cluster set bindings found.')}
      result={bindings}
      columns={[
        customResourceNameColumn(t('Name'), ManagedClusterSetBinding),
        'cluster',
        'namespace',
        conditionColumn(t('Bound'), 'Bound'),
        {
          label: t('Reason'),
          getValue: binding =>
            getConditionStatus(binding.jsonData.status?.conditions, 'Bound')?.reason || '-',
        },
        'age',
      ]}
    />
  );
}

export default function ClusterSets() {
  const { t } = useTranslation();
  const clusters = useOCMPageClusters();
  const sets = ManagedClusterSet.useList({ clusters });
  const members = ManagedCluster.useList({ clusters });
  const stateLabel = (state: Exclude<HubListState, 'ready'>) =>
    state === 'unavailable' ? t('Unavailable') : t('Loading…');

  // Match each set once per data change, not once per cell render.
  const membersBySet = useMemo(
    () =>
      new Map(
        (sets.items ?? []).map(set => [
          set.jsonData,
          (members.items ?? []).filter(
            member =>
              member.cluster === set.cluster && clusterSetContains(set.jsonData, member.jsonData)
          ),
        ])
      ),
    [sets.items, members.items]
  );
  const membersOf = (set: ManagedClusterSet) => {
    const state = hubListState(members, set.cluster);
    return { state, items: state === 'ready' ? membersBySet.get(set.jsonData) ?? [] : [] };
  };

  return (
    <>
      {members.error && (
        <ResourceErrorNotice
          resource={t('managed clusters')}
          error={members.error}
          hasData={!!members.items?.length}
        />
      )}
      <OCMResourceList<ManagedClusterSet>
        id="ocm-clustersets"
        title={t('Cluster Sets')}
        resource={t('cluster sets')}
        empty={t('No cluster sets found.')}
        result={sets}
        relatedList={members}
        columns={[
          customResourceNameColumn(t('Name'), ManagedClusterSet),
          'cluster',
          {
            label: t('Selector'),
            getValue: set => clusterSetSelectorType(set.jsonData),
          },
          {
            label: t('Managed Clusters'),
            getValue: set => {
              const { state, items } = membersOf(set);
              return state === 'ready' ? items.length : stateLabel(state);
            },
            render: set => {
              const { state, items: matches } = membersOf(set);
              if (state !== 'ready') return stateLabel(state);
              if (!matches.length) return '0';
              return (
                <MemberList
                  members={matches}
                  summary={t('Members ({{countValue}})', { countValue: matches.length })}
                />
              );
            },
          },
          'age',
        ]}
      />
      <ClusterSetBindings />
    </>
  );
}
