import { useTranslation } from '@kinvolk/headlamp-plugin/lib';
import {
  ConditionsTable,
  DetailsGrid,
  Link,
  Loader,
  SectionBox,
  SimpleTable,
} from '@kinvolk/headlamp-plugin/lib/components/common';
import {
  isResourceListLoading,
  ResourceErrorNotice,
  ResourceListState,
} from '../common/ResourceState';
import { ConditionStatusLabel } from '../common/StatusLabel';
import { DetailCoordinates, useDetailCoordinates } from '../common/useDetailCoordinates';
import { getConditionStatus } from '../helpers';
import { ClusterManagementAddOn, ManagedClusterAddOn } from '../resources';

const addOnCondition = (addOn: InstanceType<typeof ManagedClusterAddOn>, type: string) =>
  getConditionStatus(addOn.jsonData.status?.conditions, type)?.status;

export default function AddOnDetail(selected: DetailCoordinates = {}) {
  const { t } = useTranslation();
  const { namespace, name, cluster: connection } = useDetailCoordinates(selected);
  const [addon, error] = ClusterManagementAddOn.useGet(name!, namespace, { cluster: connection });
  const clusterAddons = ManagedClusterAddOn.useList({
    clusters: addon ? [addon.cluster] : [],
    fieldSelector: `metadata.name=${name}`,
  });

  if (!addon || error?.status === 401 || error?.status === 403 || error?.status === 404) {
    return (
      <SectionBox title={t('Add-on')}>
        {error ? (
          <ResourceErrorNotice error={error} resource={t('Add-on')} />
        ) : (
          <Loader title={t('Loading Add-on…')} />
        )}
      </SectionBox>
    );
  }

  return (
    <>
      {error && <ResourceErrorNotice error={error} resource={t('Add-on')} hasData />}
      <DetailsGrid
        noDefaultActions
        resourceType={ClusterManagementAddOn}
        name={addon.metadata.name}
        cluster={addon.cluster}
        namespace={addon.metadata.namespace}
        withEvents
        extraInfo={[
          {
            name: t('Display Name'),
            value: addon.displayName,
          },
          {
            name: t('Description'),
            value: addon.description || '-',
          },
          {
            name: t('Install Strategy'),
            value: addon.installStrategy,
          },
          {
            name: t('Clusters'),
            value: clusterAddons.error
              ? t('Unavailable')
              : isResourceListLoading(clusterAddons)
              ? t('Loading…')
              : String(clusterAddons.items?.length ?? 0),
          },
        ]}
        extraSections={[
          {
            id: 'ocm.cluster-status',
            section: (
              <SectionBox title={t('Cluster Status')}>
                <ResourceListState
                  result={clusterAddons}
                  resource={t('managed cluster add-ons')}
                  empty={t('This add-on has no managed cluster installations.')}
                >
                  {perCluster => (
                    <SimpleTable
                      data={perCluster}
                      columns={[
                        {
                          label: t('Cluster'),
                          getter: (ca: InstanceType<typeof ManagedClusterAddOn>) => (
                            <Link
                              routeName="ocm-cluster-detail"
                              params={{ name: ca.metadata.namespace, cluster: ca.cluster }}
                            >
                              {ca.metadata.namespace}
                            </Link>
                          ),
                          sort: true,
                        },
                        {
                          label: t('Available'),
                          getter: (ca: InstanceType<typeof ManagedClusterAddOn>) => (
                            <ConditionStatusLabel
                              status={addOnCondition(ca, 'Available')}
                              whenTrue={t('Available')}
                              whenFalse={t('Unavailable')}
                            />
                          ),
                        },
                        {
                          label: t('Configured'),
                          getter: (ca: InstanceType<typeof ManagedClusterAddOn>) => (
                            <ConditionStatusLabel status={addOnCondition(ca, 'Configured')} />
                          ),
                        },
                        {
                          label: t('Install Namespace'),
                          getter: (ca: InstanceType<typeof ManagedClusterAddOn>) =>
                            ca.installNamespace,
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
                <ConditionsTable resource={addon.jsonData} />
                {clusterAddons.error?.status !== 401 &&
                  clusterAddons.items?.map(ca => (
                    <div key={ca.metadata.uid ?? ca.metadata.namespace}>
                      <h4>{ca.metadata.namespace}</h4>
                      <ConditionsTable resource={ca.jsonData} />
                    </div>
                  ))}
              </SectionBox>
            ),
          },
        ]}
      />
    </>
  );
}
