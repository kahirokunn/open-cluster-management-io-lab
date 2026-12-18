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
import { DetailCoordinates, useDetailCoordinates } from '../common/useDetailCoordinates';
import ManifestsSection from '../manifestwork/ManifestsSection';
import ManifestWorkList from '../manifestwork/ManifestWorkList';
import { ManifestWorkReplicaSet } from '../resources';
import { AppliedLabel, ConditionLabel, PlacementLinks } from './ReplicaSetStatus';

type PlacementRef = ManifestWorkReplicaSet['placementRefs'][number];

export default function ManifestWorkReplicaSetDetail(selected: DetailCoordinates = {}) {
  const { t } = useTranslation();
  const { namespace, name, cluster: connection } = useDetailCoordinates(selected);
  const [replicaSet, error] = ManifestWorkReplicaSet.useGet(name!, namespace, {
    cluster: connection,
  });

  if (!replicaSet || error?.status === 401 || error?.status === 403 || error?.status === 404) {
    return (
      <SectionBox title="ManifestWorkReplicaSet">
        {error ? (
          <ResourceErrorNotice error={error} resource="ManifestWorkReplicaSet" />
        ) : (
          <Loader title={t('Loading ManifestWorkReplicaSet…')} />
        )}
      </SectionBox>
    );
  }

  const summaries = new Map(replicaSet.placementSummaries.map(summary => [summary.name, summary]));
  const summaryOf = (ref: PlacementRef) => summaries.get(ref.name)?.summary ?? {};

  return (
    <>
      {error && <ResourceErrorNotice error={error} resource="ManifestWorkReplicaSet" hasData />}
      <DetailsGrid
        noDefaultActions
        resourceType={ManifestWorkReplicaSet}
        actions={[<SpecEditor key="edit-replica-set" item={replicaSet} disabled={!!error} />]}
        name={replicaSet.metadata.name}
        cluster={replicaSet.cluster}
        namespace={replicaSet.metadata.namespace}
        withEvents
        extraInfo={[
          {
            name: t('Placements'),
            value: <PlacementLinks replicaSet={replicaSet} />,
          },
          {
            name: t('Cascade Deletion'),
            value: replicaSet.jsonData.spec?.cascadeDeletionPolicy ?? 'Background',
          },
          {
            name: t('Manifests'),
            value: replicaSet.manifests.length.toString(),
          },
          {
            name: t('Placement Status'),
            value: (
              <ConditionLabel replicaSet={replicaSet} type="PlacementVerified" ok="Verified" />
            ),
          },
          {
            name: t('Rollout'),
            value: (
              <ConditionLabel
                replicaSet={replicaSet}
                type="PlacementRolledOut"
                ok="Complete"
                inProgress="Progressing"
              />
            ),
          },
          {
            name: t('Applied'),
            value: <AppliedLabel replicaSet={replicaSet} />,
          },
          {
            name: t('Available'),
            value: `${replicaSet.summary.available ?? 0}/${replicaSet.summary.total ?? 0}`,
          },
        ]}
        extraSections={[
          {
            id: 'ocm.placements',
            section: (
              <SectionBox title={t('Placements')}>
                <SimpleTable
                  data={replicaSet.placementRefs}
                  columns={[
                    {
                      label: 'Placement',
                      getter: (ref: PlacementRef) => (
                        <Link
                          routeName="ocm-placement-detail"
                          params={{
                            namespace: replicaSet.metadata.namespace,
                            name: ref.name,
                            cluster: replicaSet.cluster,
                          }}
                        >
                          {ref.name}
                        </Link>
                      ),
                    },
                    {
                      label: t('Rollout Strategy'),
                      getter: (ref: PlacementRef) => ref.rolloutStrategy?.type ?? 'All',
                    },
                    {
                      label: t('Available Decision Groups'),
                      getter: (ref: PlacementRef) =>
                        summaries.get(ref.name)?.availableDecisionGroups || '-',
                    },
                    {
                      label: t('ManifestWorks'),
                      getter: (ref: PlacementRef) => (summaryOf(ref).total ?? 0).toString(),
                    },
                    {
                      label: t('Applied'),
                      getter: (ref: PlacementRef) => (summaryOf(ref).applied ?? 0).toString(),
                    },
                    {
                      label: t('Available'),
                      getter: (ref: PlacementRef) => (summaryOf(ref).available ?? 0).toString(),
                    },
                  ]}
                />
              </SectionBox>
            ),
          },
          {
            id: 'ocm.template-manifests',
            section: <ManifestsSection owner={replicaSet} manifests={replicaSet.manifests} />,
          },
          { id: 'ocm.manifest-works', section: <ManifestWorkList replicaSet={replicaSet} /> },
          {
            id: 'ocm.conditions',
            section: (
              <SectionBox title={t('Conditions')}>
                <ConditionsTable resource={replicaSet.jsonData} />
              </SectionBox>
            ),
          },
        ]}
      />
    </>
  );
}
