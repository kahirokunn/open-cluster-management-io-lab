import { ClusterDiscoveryOrigin, inventoryGroup } from '../clusters/clusterProfile';
import { conditionToStatus } from '../common/conditionStatus';

export { clusterLabel, inventoryGroup } from '../clusters/clusterProfile';

export const clusterGroup = 'cluster.open-cluster-management.io';
export const workGroup = 'work.open-cluster-management.io';
export const addonGroup = 'addon.open-cluster-management.io';
export const policyGroup = 'policy.open-cluster-management.io';
export const appsGroup = 'apps.open-cluster-management.io';
export const fleetGroup = 'fleetconfig.open-cluster-management.io';
export const operatorGroup = 'operator.open-cluster-management.io';
export const placementLabel = clusterGroup + '/placement';
export const rootPolicyLabel = policyGroup + '/root-policy';
export const policyClusterLabel = policyGroup + '/cluster-name';

export interface ResourceType {
  apiVersion: string;
  group: string;
  kind: string;
  resource: string;
  namespaced: boolean;
  watchable?: boolean;
}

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

export interface MapResource {
  cluster: string;
  onHub?: boolean;
  type: ResourceType;
  object: ResourceObject;
}

export interface ObjectRef {
  group: string;
  kind?: string;
  resource?: string;
  name: string;
  namespace?: string;
  uid?: string;
}

export interface ClusterConnection {
  name: string;
  selected: boolean;
  server?: string;
  hubHash?: string;
  namespaces: string[];
  noNamespaces?: boolean;
  origin?: ClusterDiscoveryOrigin;
}

export function apiGroup(apiVersion = '') {
  return apiVersion.includes('/') ? apiVersion.split('/')[0] : '';
}

export function isInventoryResource(type: Pick<ResourceType, 'group' | 'kind'>) {
  return (
    type.group.endsWith('.open-cluster-management.io') ||
    type.group === 'open-cluster-management.io' ||
    (type.group === inventoryGroup && ['ClusterProfile', 'PlacementDecision'].includes(type.kind))
  );
}

export function isType(item: MapResource, group: string, kind: string) {
  return item.type.group === group && item.type.kind === kind;
}

export function isHosted(item: MapResource) {
  return (
    item.type.group === operatorGroup &&
    ['Hosted', 'SingletonHosted'].includes(item.object.spec?.deployOption?.mode)
  );
}

export function list<T = Record<string, any>>(value: unknown): T[] {
  return Array.isArray(value) ? value.filter(item => item !== null && item !== undefined) : [];
}

export function refFromObject(object: Record<string, any>): ObjectRef {
  return {
    group: apiGroup(object.apiVersion),
    kind: object.kind,
    name: object.metadata?.name,
    namespace: object.metadata?.namespace,
  };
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

export function statusOf(item?: MapResource) {
  // Built-in kinds retain Headlamp's own semantics (e.g. a completed Pod is healthy).
  if (!item || !isInventoryResource(item.type)) return;
  const status = item.object.status;
  const conditions = list(status?.conditions);
  const healthyConditions = ['Available', 'ManagedClusterConditionAvailable', 'Ready', 'Applied'];
  if (isType(item, clusterGroup, 'Placement')) healthyConditions.push('PlacementSatisfied');
  if (isType(item, workGroup, 'ManifestWorkReplicaSet'))
    healthyConditions.push('PlacementVerified', 'PlacementRolledOut', 'ManifestworkApplied');
  const states = conditions
    .filter(c => healthyConditions.includes(c.type))
    .map(c =>
      conditionToStatus(
        c.status,
        c.reason,
        { ManifestworkApplied: 'Processing', PlacementRolledOut: 'Progressing' }[c.type]
      )
    );
  if (
    status?.compliant === 'NonCompliant' ||
    states.includes('error') ||
    conditions.some(
      c => ['Degraded', 'PlacementMisconfigured'].includes(c.type) && c.status === 'True'
    )
  )
    return 'error';
  if (
    states.some(state => state === 'warning' || state === 'unknown') ||
    conditions.some(c => c.status === 'Unknown')
  )
    return 'warning';
  if (status?.compliant === 'Compliant' || states.includes('success')) return 'success';
  // Headlamp's graph uses success for an unspecified status and has no unknown severity.
  if (
    isType(item, clusterGroup, 'Placement') ||
    isType(item, clusterGroup, 'ManagedCluster') ||
    isType(item, workGroup, 'ManifestWork') ||
    isType(item, workGroup, 'ManifestWorkReplicaSet') ||
    isType(item, addonGroup, 'ManagedClusterAddOn')
  )
    return 'warning';
}

export function isTransientRead(status?: number) {
  return !status || [408, 410, 429].includes(status) || status >= 500;
}
