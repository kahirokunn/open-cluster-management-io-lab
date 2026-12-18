export const clusterGroup = 'cluster.open-cluster-management.io';
export const policyGroup = 'policy.open-cluster-management.io';
export const placementLabel = clusterGroup + '/placement';
export const rootPolicyLabel = policyGroup + '/root-policy';
export const policyClusterLabel = policyGroup + '/cluster-name';

// Custom resource fields follow the served version of the installed CRD.
export interface ResourceObject {
  metadata: {
    uid: string;
    resourceVersion?: string;
    deletionTimestamp?: string;
    name: string;
    namespace?: string;
    labels?: Record<string, string>;
    annotations?: Record<string, string>;
    ownerReferences?: { apiVersion: string; kind: string; name: string; uid: string }[];
  };
  [field: string]: any;
}

export function list<T = Record<string, any>>(value: unknown): T[] {
  return Array.isArray(value) ? value.filter(item => item !== null && item !== undefined) : [];
}

export function matchesSelector(labels: Record<string, string>, selector?: Record<string, any>) {
  if (!selector) return false;
  if (!Object.entries(selector.matchLabels ?? {}).every(([key, value]) => labels[key] === value))
    return false;
  return list(selector.matchExpressions).every(({ key, operator, values }) => {
    const present = Object.prototype.hasOwnProperty.call(labels, key);
    switch (operator) {
      case 'In':
        return present && list<string>(values).includes(labels[key]);
      case 'NotIn':
        return !present || !list<string>(values).includes(labels[key]);
      case 'Exists':
        return present;
      case 'DoesNotExist':
        return !present;
      default:
        return false;
    }
  });
}

export function clusterSetSelectorType(set: ResourceObject): string {
  return set.spec?.clusterSelector?.selectorType || 'ExclusiveClusterSetLabel';
}

export function clusterSetContains(set: ResourceObject, member: ResourceObject) {
  const labels = member.metadata.labels ?? {};
  const selectorType = clusterSetSelectorType(set);
  if (selectorType === 'LabelSelector')
    return matchesSelector(labels, set.spec?.clusterSelector?.labelSelector);
  return (
    selectorType === 'ExclusiveClusterSetLabel' &&
    labels[clusterGroup + '/clusterset'] === set.metadata.name
  );
}
