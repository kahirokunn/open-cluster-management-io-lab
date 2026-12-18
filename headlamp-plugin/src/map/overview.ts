import { K8s } from '@kinvolk/headlamp-plugin/lib';
import {
  clusterProfileSelector,
  isClusterProfileOrigin,
  isOCMManagedProfile,
} from '../clusters/clusterProfile';
import { ResourceCatalog } from './discovery';
import { isBoundClusterSetBinding, matchRegistration } from './fleetRelations';
import { addonConfigurationReferences, localReferences } from './references';
import { createResourceGraph, MapNode, ObservedCollection, ResourceGraph } from './resourceGraph';
import {
  addonGroup,
  apiGroup,
  ClusterConnection,
  clusterGroup,
  clusterLabel,
  clusterSetContains,
  inventoryGroup,
  isType,
  list,
  MapResource,
  ObjectRef,
  placementLabel,
  ResourceObject,
  workGroup,
} from './resources';
import { addWorkManifests } from './topology';

export interface FleetFocus {
  hub?: string;
  cluster?: string;
  work?: string;
  children?: string[];
}

function showCollectionState(node: MapNode, kind: string, state?: ObservedCollection) {
  if (state?.reconnecting) node.facts.add('Reconnecting · ' + kind + ' · ' + state.reconnecting);
  if (state?.error) node.facts.add(kind + ' · ' + state.error);
}

function addWorkloadChildren(graph: ResourceGraph, parent: MapResource, expanded: Set<string>) {
  const kind = isType(parent, 'apps', 'Deployment')
    ? 'ReplicaSet'
    : isType(parent, 'apps', 'ReplicaSet')
    ? 'Pod'
    : undefined;
  if (!kind) return;
  const node = graph.includeResource(parent);
  node.overviewAction = 'children';
  if (!expanded.has(node.id)) return;
  const type = graph.findType(parent.cluster, kind === 'Pod' ? '' : 'apps', kind);
  if (!type) {
    node.facts.add(kind + ' · API unavailable on ' + parent.cluster);
    return;
  }
  const namespace = parent.object.metadata.namespace;
  const selector = parent.object.spec?.selector;
  const labelSelector = selector && K8s.labelSelectorToQuery(selector);
  if (!labelSelector) {
    node.facts.add('Workload selector unavailable');
    return;
  }
  const state = graph.requestCollection({
    cluster: parent.cluster,
    type,
    namespace,
    labelSelector,
  });
  showCollectionState(node, kind, state);
  for (const object of state?.items ?? []) {
    if (
      !object.metadata.ownerReferences?.some(
        ref =>
          ref.uid === parent.object.metadata.uid &&
          ref.kind === parent.type.kind &&
          apiGroup(ref.apiVersion) === parent.type.group
      )
    )
      continue;
    const child = { cluster: parent.cluster, type, object };
    graph.connect(node, graph.includeResource(child), 'Owns');
    addWorkloadChildren(graph, child, expanded);
  }
}

function showWorkSource(graph: ResourceGraph, work: MapResource, node: MapNode) {
  const source = localReferences(work).find(reference => reference.relation === 'Creates work');
  if (!source) return;
  const replicaSet = graph.resolveReference(node, work.cluster, source);
  if (!replicaSet) return;
  graph.connect(replicaSet, node, source.relation);
  for (const placement of localReferences(replicaSet.item).filter(
    ref => ref.relation === 'Uses placement'
  ))
    graph.connectReference(replicaSet, work.cluster, placement);
}

function showWork(
  graph: ResourceGraph,
  work: MapResource,
  target: MapResource,
  connections: ClusterConnection[],
  focus: FleetFocus
) {
  const hub = target.cluster;
  const spokes: string[] = [];
  for (const c of connections.filter(c => c.selected)) {
    const origin = c.origin;
    if (origin) {
      if (!isClusterProfileOrigin(origin, hub)) continue;
      const type = graph.findType(hub, inventoryGroup, 'ClusterProfile');
      if (type)
        graph.requestCollection({
          cluster: hub,
          type,
          name: origin.resource.name,
          namespace: origin.resource.namespace,
        });
    } else {
      const type = graph.findType(c.name, clusterGroup, 'ClusterClaim');
      if (type) graph.requestCollection({ cluster: c.name, type, name: 'id.k8s.io' });
    }
    const registration = matchRegistration(graph, hub, c);
    if (registration?.cluster?.object.metadata.uid !== target.object.metadata.uid) continue;
    spokes.push(c.name);
    const type = graph.findType(c.name, workGroup, 'AppliedManifestWork');
    const hash = graph.connectionsByName.get(hub)?.hubHash;
    if (!type || !hash) continue;
    const applied = graph.requestCollection({ cluster: c.name, type });
    showCollectionState(graph.includeResource(work), type.kind, applied);
    for (const object of applied?.items ?? []) {
      if (
        object.spec?.hubHash !== hash ||
        object.spec?.manifestWorkName !== work.object.metadata.name
      )
        continue;
      const appliedNode = graph.includeResource({ cluster: c.name, type, object });
      graph.connect(graph.includeResource(work), appliedNode, 'Applied on spoke');
      for (const ref of list<ObjectRef>(object.status?.appliedResources)) {
        graph.connectReference(appliedNode, c.name, { ...ref, relation: 'Applied resource' });
      }
    }
  }
  addWorkManifests(graph, work, graph.includeResource(work), spokes, true);
  const expanded = new Set(focus.children);
  // Only descend from objects that were resolved for this work.
  for (const node of [...graph.nodes.values()]) {
    if (
      node.item &&
      node.neighbors?.some(
        n =>
          n.incoming && ['Live object at declared address', 'Applied resource'].includes(n.relation)
      )
    )
      addWorkloadChildren(graph, node.item, expanded);
  }
}

function showAddOns(graph: ResourceGraph, target: MapResource) {
  const hub = target.cluster;
  const type = graph.findType(hub, addonGroup, 'ManagedClusterAddOn');
  if (!type) return;
  const namespace = target.object.metadata.name;
  const state = graph.requestCollection({ cluster: hub, type, namespace });
  const cluster = graph.includeResource(target);
  showCollectionState(cluster, type.kind, state);
  function connectConfigurations(node: MapNode, entries: unknown, relation?: string) {
    for (const ref of addonConfigurationReferences(entries, relation))
      if (
        ref.group === addonGroup &&
        ['addontemplates', 'addondeploymentconfigs'].includes(ref.resource)
      )
        graph.connectReference(node, hub, ref);
  }
  for (const object of state?.items ?? []) {
    if (object.metadata.namespace !== namespace) continue;
    const installation = graph.includeResource({ cluster: hub, type, object });
    graph.connect(cluster, installation, 'Has add-on');
    const definition = graph.resolveReference(installation, hub, {
      group: addonGroup,
      kind: 'ClusterManagementAddOn',
      name: object.metadata.name,
      relation: 'Installed as',
    });
    if (definition) {
      graph.connect(definition, installation, 'Installed as');
      const { spec, status } = definition.item.object;
      connectConfigurations(
        definition,
        [
          ...list(spec?.defaultConfigs),
          ...list(spec?.supportedConfigs),
          ...list(status?.defaultConfigReferences),
        ],
        'Default configuration'
      );
    }
    connectConfigurations(installation, [
      ...list(object.spec?.configs),
      ...list(object.status?.configReferences),
    ]);
  }
}

function showBoundClusterSets(
  graph: ResourceGraph,
  node: MapNode,
  target: MapResource,
  namespace: string,
  relation: 'Exposes profile' | 'Makes set available to',
  acceptedSets: string[] = []
) {
  const hub = target.cluster;
  const type = graph.findType(hub, clusterGroup, 'ManagedClusterSetBinding');
  if (!type || !namespace) return;
  const bindings = graph.requestCollection({ cluster: hub, type, namespace });
  showCollectionState(node, type.kind, bindings);
  for (const object of bindings?.items ?? []) {
    const binding = { cluster: hub, type, object };
    const setName = object.spec?.clusterSet;
    if (
      !setName ||
      !isBoundClusterSetBinding(binding) ||
      (acceptedSets.length && !acceptedSets.includes(setName))
    )
      continue;
    const set = graph.resolveReference(
      node,
      hub,
      {
        group: clusterGroup,
        kind: 'ManagedClusterSet',
        name: setName,
        relation: 'Bound into namespace',
      },
      candidate => clusterSetContains(candidate.object, target.object)
    );
    if (!set) continue;
    const bindingNode = graph.includeResource(binding);
    graph.connect(set, graph.includeResource(target), 'Contains cluster');
    graph.connect(set, bindingNode, 'Bound into namespace');
    graph.connect(bindingNode, node, relation);
  }
}

function showPlacements(graph: ResourceGraph, target: MapResource, connection: ClusterConnection) {
  const hub = target.cluster;
  const type = graph.findType(hub, clusterGroup, 'PlacementDecision');
  if (!type || connection.noNamespaces) return;
  for (const namespace of connection.namespaces.length ? connection.namespaces : [undefined]) {
    const state = graph.requestCollection({ cluster: hub, type, namespace });
    showCollectionState(graph.includeResource(target), type.kind, state);
    for (const object of state?.items ?? []) {
      if (!list(object.status?.decisions).some(d => d.clusterName === target.object.metadata.name))
        continue;
      const decision = graph.includeResource({ cluster: hub, type, object });
      graph.connect(decision, graph.includeResource(target), 'Selects cluster');
      const name = object.metadata.labels?.[placementLabel];
      if (!name) continue;
      const placement = graph.resolveReference(decision, hub, {
        group: clusterGroup,
        kind: 'Placement',
        name,
        namespace: object.metadata.namespace,
        relation: 'Produces decisions',
      });
      if (!placement) continue;
      graph.connect(placement, decision, 'Produces decisions');
      showBoundClusterSets(
        graph,
        placement,
        target,
        object.metadata.namespace,
        'Makes set available to',
        list<string>(placement.item.object.spec?.clusterSets)
      );
    }
  }
}

function showClusterProfiles(
  graph: ResourceGraph,
  target: MapResource,
  connection: ClusterConnection
) {
  const hub = target.cluster;
  const profileType = graph.findType(hub, inventoryGroup, 'ClusterProfile');
  if (!profileType || connection.noNamespaces || target.object.metadata.deletionTimestamp) return;
  const name = target.object.metadata.name;
  const cluster = graph.includeResource(target);
  const labelSelector = clusterProfileSelector(name);
  for (const namespace of connection.namespaces.length ? connection.namespaces : [undefined]) {
    const profiles = graph.requestCollection({
      cluster: hub,
      type: profileType,
      namespace,
      labelSelector,
    });
    showCollectionState(cluster, profileType.kind, profiles);
    for (const object of profiles?.items ?? []) {
      if (
        !isOCMManagedProfile(object.metadata.labels) ||
        object.metadata.labels?.[clusterLabel] !== name
      )
        continue;
      const profile = graph.includeResource({ cluster: hub, type: profileType, object });
      graph.connect(cluster, profile, 'Publishes profile');
      showBoundClusterSets(graph, profile, target, object.metadata.namespace, 'Exposes profile');
    }
  }
}

export function buildFleetOverview(
  catalogs: Map<string, ResourceCatalog>,
  collections: Map<string, ObservedCollection>,
  connections: ClusterConnection[],
  focus: FleetFocus
) {
  const graph = createResourceGraph(catalogs, collections, connections, 'overview');
  const hiddenEdges = new Set<string>();
  for (const connection of connections.filter(c => c.selected)) {
    const hub = connection.name;
    if (focus.hub && focus.hub !== hub) continue;
    const type = graph.findType(hub, clusterGroup, 'ManagedCluster');
    if (!type) continue;
    const clusters = graph.requestCollection({ cluster: hub, type });
    const hubNode: MapNode = {
      id: JSON.stringify(['ocm-hub', hub]),
      label: hub,
      subtitle: 'OCM hub',
      facts: new Set(),
    };
    graph.nodes.set(hubNode.id, hubNode);
    for (const message of catalogs.get(hub)?.reconnecting ?? [])
      hubNode.facts.add('Reconnecting · API discovery · ' + message);
    showCollectionState(hubNode, type.kind, clusters);
    const workType = graph.findType(hub, workGroup, 'ManifestWork');
    // A single list suffices for fleet-wide counts. With restricted access use the
    // permitted cluster namespace, including when cluster-wide list returns Forbidden.
    const fleetWide = !focus.cluster && !connection.namespaces.length && !connection.noNamespaces;
    const fleetWorks =
      fleetWide && workType ? graph.requestCollection({ cluster: hub, type: workType }) : undefined;
    const worksByCluster = new Map<string, ResourceObject[]>();
    for (const work of fleetWorks?.items ?? []) {
      const ns = work.metadata.namespace;
      if (!worksByCluster.has(ns)) worksByCluster.set(ns, []);
      worksByCluster.get(ns).push(work);
    }
    const members = new Map((clusters?.items ?? []).map(member => [member.metadata.name, member]));
    const scoped = connection.namespaces.length > 0;
    const workNamespace =
      focus.work &&
      fleetWorks?.items.find(work => work.metadata.uid === focus.work)?.metadata.namespace;
    const namespaces = scoped
      ? connection.namespaces
      : workNamespace
      ? [workNamespace]
      : [...members.keys()];
    for (const ns of namespaces) {
      const member = members.get(ns);
      if (focus.cluster && member?.metadata.uid !== focus.cluster) continue;
      const target = member && { cluster: hub, type, object: member };
      const clusterNode = target && graph.includeResource(target);
      if (clusterNode) {
        clusterNode.overviewAction = 'cluster';
        const edge = graph.connect(hubNode, clusterNode, 'Manages cluster');
        if (!focus.cluster && !scoped && edge) hiddenEdges.add(edge.id);
      }
      const state =
        !workType || connection.noNamespaces
          ? undefined
          : fleetWide && !fleetWorks?.error?.startsWith('403')
          ? fleetWorks
          : graph.requestCollection({ cluster: hub, type: workType, namespace: ns });
      const works = (state === fleetWorks ? worksByCluster.get(ns) : state?.items) ?? [];
      if (clusterNode) {
        showCollectionState(clusterNode, 'ManifestWork', state);
        clusterNode.workSummary =
          state?.loaded && !state.reconnecting
            ? {
                total: works.length,
                failed: works.filter(w =>
                  list(w.status?.conditions).some(c => c.type === 'Applied' && c.status === 'False')
                ).length,
              }
            : {};
      }
      if (scoped && (state?.error || (state?.loaded && !works.length && !state.reconnecting))) {
        const id = JSON.stringify(['ocm-work-list', hub, ns]);
        const notice: MapNode = {
          id,
          label: state.error ? 'ManifestWork access' : 'No ManifestWorks',
          subtitle: ns,
          status: state.error ? 'warning' : undefined,
          scope: { cluster: hub, namespace: ns },
          facts: new Set(state.error ? [state.error] : []),
        };
        graph.nodes.set(id, notice);
        graph.connect(clusterNode ?? hubNode, notice, 'ManifestWorks');
      }
      if (!focus.cluster && !focus.work && !scoped) continue;
      if (focus.cluster && !focus.work && target) {
        showPlacements(graph, target, connection);
        showClusterProfiles(graph, target, connection);
        showAddOns(graph, target);
      }
      for (const obj of works) {
        if (focus.work && obj.metadata.uid !== focus.work) continue;
        const work = { cluster: hub, type: workType, object: obj };
        const workNode = graph.includeResource(work);
        workNode.overviewAction = 'work';
        graph.connect(clusterNode ?? hubNode, workNode, 'Receives work');
        if (!target) showCollectionState(workNode, 'ManagedCluster', clusters);
        if (focus.work) {
          showWorkSource(graph, work, workNode);
          if (target) showWork(graph, work, target, connections, focus);
          else addWorkManifests(graph, work, workNode, [], true);
        }
      }
    }
  }
  return {
    nodes: [...graph.nodes.values()],
    edges: [...graph.edges.values()].filter(edge => !hiddenEdges.has(edge.id)),
    requests: graph.requests,
  };
}
