import { K8s, useTranslation } from '@kinvolk/headlamp-plugin/lib';
import {
  ConditionsTable,
  DetailsGrid,
  Loader,
  SectionBox,
  SimpleTable,
} from '@kinvolk/headlamp-plugin/lib/components/common';
import ManagedClusterLink from '../common/ManagedClusterLink';
import { ResourceErrorNotice, ResourceListState } from '../common/ResourceState';
import { SpecEditor } from '../common/SpecEditor';
import { ConditionStatusLabel } from '../common/StatusLabel';
import { DetailCoordinates, useDetailCoordinates } from '../common/useDetailCoordinates';
import { getConditionStatus } from '../helpers';
import { clusterGroup, placementLabel } from '../map/resources';
import { Placement, PlacementDecision } from '../resources';
import PlacementScores from './PlacementScores';

const selectorText = (selector?: object) => K8s.labelSelectorToQuery(selector ?? {}) || '-';

interface DecisionGroup {
  decisionGroupIndex: number;
  decisionGroupName?: string;
  decisions?: string[];
  clusterCount: number;
}

function groupLabel(index?: number | string, name?: string) {
  return (
    [index !== undefined && index !== '' ? `#${index}` : '', name].filter(Boolean).join(' · ') ||
    '-'
  );
}

export default function PlacementDetail(selected: DetailCoordinates = {}) {
  const { t } = useTranslation();
  const { namespace, name, cluster: connection } = useDetailCoordinates(selected);
  const [placement, error] = Placement.useGet(name!, namespace, { cluster: connection });
  const decisions = PlacementDecision.useList({
    clusters: placement ? [placement.cluster] : [],
    namespace,
    labelSelector: `${placementLabel}=${name}`,
  });

  if (!placement || error?.status === 401 || error?.status === 403 || error?.status === 404) {
    return (
      <SectionBox title="Placement">
        {error ? (
          <ResourceErrorNotice error={error} resource="Placement" />
        ) : (
          <Loader title={t('Loading Placement…')} />
        )}
      </SectionBox>
    );
  }

  const satisfied = getConditionStatus(placement.jsonData.status?.conditions, 'PlacementSatisfied');
  const spec = placement.jsonData.spec;
  const predicates = spec?.predicates ?? [];
  const groups: DecisionGroup[] = placement.jsonData.status?.decisionGroups ?? [];
  const groupByDecision = new Map<string, DecisionGroup>();
  for (const group of groups) {
    for (const decision of group.decisions ?? []) groupByDecision.set(decision, group);
  }
  const selectedClusters = decisions.items?.flatMap(decision => {
    const labels = decision.metadata.labels;
    const group = groupByDecision.get(decision.metadata.name);
    const groupName = groupLabel(
      labels?.[clusterGroup + '/decision-group-index'] ?? group?.decisionGroupIndex,
      labels?.[clusterGroup + '/decision-group-name'] ?? group?.decisionGroupName
    );
    return decision.decisions.map(row => ({ ...row, groupName }));
  });

  return (
    <>
      {error && <ResourceErrorNotice error={error} resource="Placement" hasData />}
      <DetailsGrid
        noDefaultActions
        resourceType={Placement}
        actions={[<SpecEditor key="edit-placement" item={placement} disabled={!!error} />]}
        name={placement.metadata.name}
        cluster={placement.cluster}
        namespace={placement.metadata.namespace}
        withEvents
        extraInfo={[
          {
            name: t('Namespace'),
            value: placement.metadata.namespace,
          },
          {
            name: t('Cluster Sets'),
            value: spec?.clusterSets?.join(', ') || t('All bound cluster sets'),
          },
          {
            name: t('Requested Clusters'),
            value: spec?.numberOfClusters?.toString() ?? t('Any'),
          },
          {
            name: t('Selected Clusters'),
            value: placement.numberOfSelectedClusters.toString(),
          },
          {
            name: t('Status'),
            value: (
              <ConditionStatusLabel
                status={satisfied?.status}
                whenTrue={t('Satisfied')}
                whenFalse={t('Not Satisfied')}
              />
            ),
          },
        ]}
        extraSections={[
          {
            id: 'ocm.selection-criteria',
            section: (
              <SectionBox title={t('Selection Criteria')}>
                {predicates.length ? (
                  <>
                    <p>{t('A cluster must match all conditions in at least one row.')}</p>
                    <SimpleTable
                      data={predicates}
                      columns={[
                        {
                          label: t('Labels'),
                          getter: row => selectorText(row.requiredClusterSelector?.labelSelector),
                        },
                        {
                          label: t('Cluster Claims'),
                          getter: row => selectorText(row.requiredClusterSelector?.claimSelector),
                        },
                        {
                          label: 'CEL',
                          getter: row => {
                            const expressions: string[] =
                              row.requiredClusterSelector?.celSelector?.celExpressions ?? [];
                            return expressions.length
                              ? expressions.map((expression, index) => (
                                  <div key={index}>
                                    <code>{expression}</code>
                                  </div>
                                ))
                              : '-';
                          },
                        },
                      ]}
                    />
                  </>
                ) : (
                  <p>{t('No selection predicates.')}</p>
                )}
              </SectionBox>
            ),
          },
          {
            id: 'ocm.prioritizers',
            section: <PlacementScores placement={placement} />,
          },
          {
            id: 'ocm.decision-groups',
            section: groups.length ? (
              <SectionBox title={t('Decision Groups')}>
                <SimpleTable
                  data={groups}
                  columns={[
                    {
                      label: t('Decision Group'),
                      getter: (group: DecisionGroup) =>
                        groupLabel(group.decisionGroupIndex, group.decisionGroupName),
                    },
                    { label: t('Selected Clusters'), datum: 'clusterCount' },
                    {
                      label: 'PlacementDecision',
                      getter: (group: DecisionGroup) => group.decisions?.join(', ') || '-',
                    },
                  ]}
                />
              </SectionBox>
            ) : null,
          },
          {
            id: 'ocm.selected-clusters',
            section: (
              <SectionBox title={t('Selected Clusters')}>
                <ResourceListState
                  result={{
                    ...decisions,
                    items: selectedClusters ?? null,
                  }}
                  resource={t('placement decisions')}
                  empty={t('No clusters selected.')}
                >
                  {rows => (
                    <SimpleTable
                      data={rows}
                      columns={[
                        {
                          label: t('Cluster'),
                          getter: (row: { clusterName: string }) => (
                            <ManagedClusterLink hub={placement.cluster} name={row.clusterName} />
                          ),
                        },
                        { label: t('Decision Group'), datum: 'groupName' },
                        { label: t('Score'), getter: row => row.score ?? '-' },
                        {
                          label: t('Reason'),
                          getter: (row: { reason: string }) => row.reason || '-',
                        },
                      ]}
                    />
                  )}
                </ResourceListState>
              </SectionBox>
            ),
          },
          {
            id: 'ocm.conditions',
            section: (
              <SectionBox title={t('Conditions')}>
                <ConditionsTable resource={placement.jsonData} />
              </SectionBox>
            ),
          },
        ]}
      />
    </>
  );
}
