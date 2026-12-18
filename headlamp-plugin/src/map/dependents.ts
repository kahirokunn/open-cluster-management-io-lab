import type { Collection, ResourceCatalog } from './discovery';
import type { ObservedCollection } from './resourceGraph';
import {
  addonGroup,
  apiGroup,
  appsGroup,
  clusterGroup,
  clusterLabel,
  isInventoryResource,
  MapResource,
  ObjectRef,
} from './resources';

export function ownershipCollections(
  cluster: string,
  catalog: ResourceCatalog,
  namespaces: string[]
): Collection[] {
  if (!catalog.types.some(isInventoryResource)) return [];
  // API discovery cannot say which arbitrary third-party kind an OCM controller owns.
  // Read only metadata until an owner UID or a controller-defined label identifies a dependent.
  return catalog.types
    .filter(t => !isInventoryResource(t))
    .flatMap(type =>
      (type.namespaced && namespaces.length ? namespaces : [undefined]).map(namespace => ({
        cluster,
        type,
        namespace,
        metadataOnly: true,
      }))
    );
}

interface Dependent {
  ref: ObjectRef;
  relation: string;
  ownerUid?: string;
}
export function indexDependents(collections: Iterable<ObservedCollection>) {
  const index = new Map<string, Dependent[]>();
  function key(cluster: string, group: string, kind: string, name: string) {
    return [cluster, group, kind, name].join('/');
  }
  for (const { items, request } of collections) {
    if (!request.metadataOnly) continue;
    const { cluster, type } = request;
    for (const { metadata: m } of items) {
      const ref = {
        group: type.group,
        kind: type.kind,
        name: m.name,
        namespace: m.namespace,
        uid: m.uid,
      };
      function add(group: string, kind: string, name: string, relation: string, uid?: string) {
        const k = key(cluster, group, kind, name);
        if (!index.has(k)) index.set(k, []);
        index.get(k).push({ ref, relation, ownerUid: uid });
      }
      for (const owner of m.ownerReferences || [])
        add(apiGroup(owner.apiVersion), owner.kind, owner.name, 'Owns', owner.uid);
      const labels = m.labels || {};
      const addon = labels['open-cluster-management.io/addon-name'];
      if (addon)
        add(
          addonGroup,
          'ManagedClusterAddOn',
          (labels['open-cluster-management.io/addon-namespace'] ||
            m.namespace ||
            labels[clusterLabel]) +
            '/' +
            addon,
          'Manages'
        );
      if (
        labels[clusterLabel] &&
        ['certificates.k8s.io', 'coordination.k8s.io'].includes(type.group)
      )
        add(clusterGroup, 'ManagedCluster', labels[clusterLabel], 'Registration resource');
      const subscription = m.annotations?.[appsGroup + '/hosting-subscription'];
      if (subscription) add(appsGroup, 'Subscription', subscription, 'Deploys');
    }
  }
  return ({ cluster, type, object }: MapResource) => {
    const { namespace, name, uid } = object.metadata;
    const owned = (index.get(key(cluster, type.group, type.kind, name)) || []).filter(
      d => d.ownerUid === uid || (!namespace && !d.ownerUid)
    );
    return namespace
      ? [
          ...owned,
          ...(index.get(key(cluster, type.group, type.kind, namespace + '/' + name)) || []),
        ]
      : owned;
  };
}
