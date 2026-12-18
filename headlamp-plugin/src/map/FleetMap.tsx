import { Icon } from '@iconify/react';
import {
  Activity,
  DefaultDetailsViewSection,
  DetailsViewSectionProps,
  K8s,
  registerDetailsViewHeaderAction,
  registerDetailsViewSectionsProcessor,
  registerKindIcon,
  registerMapSource,
  useTranslation,
} from '@kinvolk/headlamp-plugin/lib';
import { ActionButton, Link, SectionBox } from '@kinvolk/headlamp-plugin/lib/components/common';
import type { GraphNode } from '@kinvolk/headlamp-plugin/lib/components/resourceMap/graph/graphModel';
import { Box, Link as TextLink, List, ListItem, Popover, Typography } from '@mui/material';
import {
  createContext,
  isValidElement,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import { useSelector, useStore } from 'react-redux';
import { Link as RouterLink, useLocation } from 'react-router-dom';
import AddOnDetail from '../addons/AddOnDetail';
import ClusterDetail from '../clusters/ClusterDetail';
import { useConnectionLabels } from '../clusters/connectionLabels';
import CustomResourceLink from '../common/CustomResourceLink';
import { usePageConnectionValue } from '../common/OCMPage';
import { OCMPageConnections } from '../helpers';
import ManifestWorkDetail from '../manifestwork/ManifestWorkDetail';
import ManifestWorkReplicaSetDetail from '../manifestworkreplicaset/ManifestWorkReplicaSetDetail';
import PlacementDetail from '../placements/PlacementDetail';
import { PolicyDetail } from '../policies/Policies';
import {
  ClusterManagementAddOn,
  ManagedCluster,
  ManifestWork,
  ManifestWorkReplicaSet,
  Placement,
  Policy,
} from '../resources';
import {
  activeResourceDetails,
  FleetDetails,
  FleetLayer,
  subscribeFleet,
  subscribeToMapChanges,
} from './inventory';
import { nativeClass } from './nativeClass';
import type { MapNode } from './resourceGraph';
import {
  addonGroup,
  apiGroup,
  ClusterConnection,
  clusterGroup,
  inventoryGroup,
  isType,
  MapResource,
  operatorGroup,
  policyGroup,
  statusOf,
  workGroup,
} from './resources';
import type { Topology } from './topology';

const ocmDetails = [
  { resource: ManagedCluster, component: ClusterDetail },
  { resource: Placement, component: PlacementDetail },
  { resource: Policy, component: PolicyDetail },
  { resource: ManifestWork, component: ManifestWorkDetail },
  { resource: ManifestWorkReplicaSet, component: ManifestWorkReplicaSetDetail },
  { resource: ClusterManagementAddOn, component: AddOnDetail },
];

function dedicatedView(item?: MapResource) {
  // Spoke policies are local copies. Hub-only routes would point at the wrong connection.
  if (item && isType(item, policyGroup, 'Policy') && !item.onHub) return;
  return (
    item &&
    ocmDetails.find(
      ({ resource }) =>
        resource.kind === item.type.kind && apiGroup(resource.apiVersion) === item.type.group
    )
  );
}

const OcmMapDrawer = createContext(false);

function ResourcePageBackLink({ children }: { children: React.ReactNode }) {
  return useContext(OcmMapDrawer) ? null : <>{children}</>;
}

// The host keeps visited details in its activity bar. Only minimize drawers used in this trace.
const traceDrawers = new WeakMap<FleetDetails, Set<string>>();

function FocusLinks({ data, onOverview }: { data?: MapNode; onOverview: () => void }) {
  const { t } = useTranslation();
  const location = useLocation();
  const params = new URLSearchParams(location.search);
  const link = (label: string, next: URLSearchParams, returnToOverview = false) => (
    <Box>
      <TextLink
        component={RouterLink}
        to={{ pathname: location.pathname, search: '?' + next }}
        onClick={event => {
          if (
            returnToOverview &&
            !event.ctrlKey &&
            !event.metaKey &&
            !event.shiftKey &&
            !event.altKey &&
            event.button === 0
          )
            onOverview();
        }}
      >
        {label}
      </TextLink>
    </Box>
  );
  const overview = new URLSearchParams(params);
  for (const key of ['ocmHub', 'ocmCluster', 'ocmWork', 'ocmChildren', 'node'])
    overview.delete(key);
  const next = new URLSearchParams(params);
  let action;
  if (
    data?.overviewAction === 'cluster' &&
    (params.get('ocmCluster') !== data.item.object.metadata.uid || params.has('ocmWork'))
  ) {
    next.set('ocmHub', data.item.cluster);
    next.set('ocmCluster', data.item.object.metadata.uid);
    next.delete('ocmWork');
    next.delete('ocmChildren');
    next.set('node', data.id);
    action = link(t('Show distribution for {{cluster}}', { cluster: data.label }), next);
  } else if (
    data?.overviewAction === 'work' &&
    params.get('ocmWork') !== data.item.object.metadata.uid
  ) {
    next.set('ocmHub', data.item.cluster);
    next.set('ocmWork', data.item.object.metadata.uid);
    next.delete('ocmChildren');
    next.set('node', data.id);
    action = link(t('Trace this ManifestWork'), next);
  } else if (
    data?.overviewAction === 'children' &&
    !params.getAll('ocmChildren').includes(data.id)
  ) {
    next.append('ocmChildren', data.id);
    next.set('node', data.id);
    action = link(
      data.item.type.kind === 'Deployment' ? t('Show owned ReplicaSets') : t('Show owned Pods'),
      next
    );
  }
  return (
    <>
      {action}
      {(params.has('ocmCluster') || params.has('ocmWork')) &&
        link(t('Back to fleet overview'), overview, true)}
    </>
  );
}

function ResourceDestination({ node, children }: { node: MapNode; children: React.ReactNode }) {
  const { item } = node;
  if (!item) return <>{children}</>;
  const { cluster, object, type } = item;
  const detail = dedicatedView(item);
  const route = detail?.resource.detailsRoute || nativeClass(item)?.detailsRoute;
  if (route)
    return (
      <Link
        routeName={route}
        activeCluster={cluster}
        params={{ cluster, namespace: object.metadata.namespace, name: object.metadata.name }}
      >
        {children}
      </Link>
    );
  if (node.hasCustomResourceRoute)
    return (
      <CustomResourceLink
        cluster={cluster}
        crd={type.resource + '.' + type.group}
        name={object.metadata.name}
        namespace={object.metadata.namespace}
      >
        {children}
      </CustomResourceLink>
    );
  return <>{children}</>;
}

function FleetRelations({ id, details }: { id: string; details: FleetDetails }) {
  const { t } = useTranslation();
  const { label } = useConnectionLabels();
  const data = useSyncExternalStore(details.subscribe, () => details.node(id));
  const location = useLocation();
  const drawer = useSelector(
    (state: { drawerMode?: { detailsDrawerLocation?: Activity['location'] } }) =>
      state.drawerMode?.detailsDrawerLocation ?? 'split-right'
  );
  const store = useStore();
  function rememberDrawer(event: React.MouseEvent) {
    if (
      event.button !== 0 ||
      event.metaKey ||
      event.ctrlKey ||
      event.shiftKey ||
      event.altKey ||
      !(event.target instanceof Element) ||
      !event.target.closest('a')
    )
      return;
    const state = store.getState() as {
      activity?: { activities: Record<string, Activity>; history: string[] };
    };
    if (!state.activity) return;
    const { activities, history } = state.activity;
    const { item } = data ?? {};
    const source = [...history].reverse().find(key => {
      const activity = activities[key];
      if (!activity || activity.minimized) return false;
      if (key === id) return true;
      if (
        !item ||
        !isValidElement<{ resource?: GraphNode['kubeObject']; customResourceDefinition?: string }>(
          activity.content
        )
      )
        return false;
      const { resource, customResourceDefinition } = activity.content.props;
      const namespace = resource?.metadata.namespace;
      // The customresource route represents cluster-scoped objects with a "-" path segment.
      const drawerNamespace = customResourceDefinition && namespace === '-' ? undefined : namespace;
      return (
        resource?.cluster === item.cluster &&
        resource.metadata.name === item.object.metadata.name &&
        (drawerNamespace || undefined) === (item.object.metadata.namespace || undefined) &&
        (customResourceDefinition
          ? customResourceDefinition === item.type.resource + '.' + item.type.group
          : resource.kind.toLowerCase() === item.type.kind.toLowerCase())
      );
    });
    if (!source) return;
    const visited = traceDrawers.get(details) ?? new Set<string>();
    for (const key of visited) if (!activities[key]) visited.delete(key);
    visited.add(source);
    traceDrawers.set(details, visited);
  }
  function minimizeTrace() {
    const state = store.getState() as { activity?: { activities: Record<string, Activity> } };
    for (const key of traceDrawers.get(details) ?? []) {
      if (state.activity?.activities[key] && !state.activity.activities[key].minimized)
        Activity.update(key, { minimized: true });
    }
    traceDrawers.delete(details);
  }
  if (!data)
    return (
      <Box onClickCapture={rememberDrawer}>
        {t('Resource is no longer in the selected map.')}
        <FocusLinks onOverview={minimizeTrace} />
      </Box>
    );
  return (
    <SectionBox title={t('OCM distribution')} onClickCapture={rememberDrawer}>
      {dedicatedView(data.item) && (
        <ResourceDestination node={data}>{t('Open resource details')}</ResourceDestination>
      )}
      <FocusLinks data={data} onOverview={minimizeTrace} />
      {data.workSummary && (
        <Typography variant="body2">
          {t('ManifestWorks · {{countValue}}', {
            countValue: data.workSummary.total ?? t('Unknown'),
          })}
          {' · '}
          {t('Apply failures · {{countValue}}', {
            countValue: data.workSummary.failed ?? t('Unknown'),
          })}
        </Typography>
      )}
      {data.connections?.map(c => (
        <Box key={c.name}>
          <Link routeName="cluster" params={{ cluster: c.name }}>
            {t('Open cluster · {{cluster}}', { cluster: label(c.name, c.provider) })}
          </Link>
        </Box>
      ))}
      {!!data.neighbors?.length && (
        <List dense disablePadding aria-label={t('Related resources')}>
          {data.neighbors.map(neighbor => {
            const target = details.node(neighbor.id);
            if (!target) return null;
            const params = new URLSearchParams(location.search);
            params.set('node', target.id);
            const item = target.item;
            const title = nodeTitle(target, t, label);
            const linkText = [
              nodeSubtitle(target, t, label),
              title,
              item?.object.metadata.namespace,
              item && label(item.cluster),
            ]
              .filter(Boolean)
              .join(' · ');
            const useStandardLink =
              item && !dedicatedView(item) && (nativeClass(item) || target.hasCustomResourceRoute);
            return (
              <ListItem key={neighbor.id + neighbor.relation + neighbor.incoming} disableGutters>
                <Box>
                  <Typography variant="caption" component="div">
                    {neighbor.incoming ? '← ' : '→ '}
                    {t(neighbor.relation)}
                  </Typography>
                  {useStandardLink ? (
                    <ResourceDestination node={target}>{linkText}</ResourceDestination>
                  ) : (
                    <TextLink
                      component={RouterLink}
                      to={{ pathname: location.pathname, search: '?' + params }}
                      onClick={event => {
                        if (
                          event.ctrlKey ||
                          event.metaKey ||
                          event.shiftKey ||
                          event.altKey ||
                          event.button !== 0
                        )
                          return;
                        const activity = {
                          kind: 'details' as const,
                          id: target.id,
                          title,
                          cluster: item?.cluster,
                          location: drawer,
                          temporary: true,
                          hideTitleInHeader: true,
                          content: <FleetResourceDetails id={target.id} details={details} />,
                        };
                        Activity.launch(activity);
                      }}
                    >
                      {linkText}
                    </TextLink>
                  )}
                </Box>
              </ListItem>
            );
          })}
        </List>
      )}
      {[...data.facts].sort().map(fact => (
        <Typography key={fact} variant="body2">
          {translateFact(fact, t, label)}
        </Typography>
      ))}
    </SectionBox>
  );
}

/** Native details, including those opened by the built-in Workloads source, keep their own renderer. */
function NativeDistribution({
  resource,
  headerAction,
}: DetailsViewSectionProps & { headerAction?: boolean }) {
  const { t } = useTranslation();
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  const uid = resource.metadata.uid;
  const details = useSyncExternalStore(subscribeToMapChanges, () =>
    activeResourceDetails(resource.cluster, uid)
  );
  const id = useSyncExternalStore(
    subscribeToMapChanges,
    () => details?.resourceNode(resource.cluster, uid)?.id
  );
  if (!details || !id) return null;
  if (headerAction) {
    // Headlamp's generic CRD page uses MainInfoSection and does not process DetailsGrid sections.
    const node = details.node(id);
    if (
      !node?.item ||
      !node.hasCustomResourceRoute ||
      dedicatedView(node.item) ||
      nativeClass(node.item)
    )
      return null;
    return (
      <>
        <ActionButton
          description={t('OCM distribution')}
          icon="mdi:graph-outline"
          onClick={event => setAnchor(event.currentTarget)}
        />
        <Popover
          open={!!anchor}
          anchorEl={anchor}
          onClose={() => setAnchor(null)}
          anchorOrigin={{ vertical: 'bottom', horizontal: 'left' }}
        >
          <Box
            sx={{ maxWidth: 'min(30rem, 90vw)' }}
            onClick={event => {
              if (event.target instanceof Element && event.target.closest('a')) setAnchor(null);
            }}
          >
            <FleetRelations id={id} details={details} />
          </Box>
        </Popover>
      </>
    );
  }
  return <FleetRelations id={id} details={details} />;
}

function MapDistributionSection({
  resource,
  headerAction,
}: DetailsViewSectionProps & { headerAction?: boolean }) {
  const location = useLocation();
  return resource?.metadata?.uid && location.pathname.endsWith('/map') ? (
    <NativeDistribution resource={resource} headerAction={headerAction} />
  ) : null;
}

function FleetResourceDetails({ id, details }: { id: string; details: FleetDetails }) {
  const { t } = useTranslation();
  const connections = usePageConnectionValue(K8s.useSelectedClusters().length > 1);
  const { label } = connections;
  const data = useSyncExternalStore(details.subscribe, () => details.node(id));
  if (!data)
    return (
      <Box sx={{ p: 2 }}>
        <FleetRelations id={id} details={details} />
      </Box>
    );
  const item = data.item;
  const View = dedicatedView(item)?.component;
  return (
    <Box sx={{ p: 2, overflowWrap: 'anywhere' }}>
      {View && item ? (
        <OCMPageConnections.Provider value={connections}>
          <OcmMapDrawer.Provider value>
            <View
              cluster={item.cluster}
              name={item.object.metadata.name}
              namespace={item.object.metadata.namespace}
            />
          </OcmMapDrawer.Provider>
        </OCMPageConnections.Provider>
      ) : (
        <>
          <Typography variant="overline">{nodeSubtitle(data, t, label)}</Typography>
          <Typography variant="h6">{nodeTitle(data, t, label)}</Typography>
          <FleetRelations id={id} details={details} />
          {item && (
            <details>
              <summary>{t('Resource JSON')}</summary>
              <Box component="pre" sx={{ whiteSpace: 'pre-wrap' }}>
                {JSON.stringify(item.object, null, 2)}
              </Box>
            </details>
          )}
        </>
      )}
    </Box>
  );
}

type Translate = ReturnType<typeof useTranslation>['t'];
type ConnectionLabel = ReturnType<typeof useConnectionLabels>['label'];

function nodeTitle(node: MapNode, t: Translate, label: ConnectionLabel) {
  if (node.subtitle === 'OCM hub') return label(node.label);
  return node.scope ? t(node.label) : node.label;
}

function nodeSubtitle(node: MapNode, t: Translate, label: ConnectionLabel) {
  const text = node.subtitle;
  if (node.scope) return text + ' · ' + label(node.scope.cluster);
  if (node.connection)
    return [label(node.connection), text && t(text, { defaultValue: text })]
      .filter(Boolean)
      .join(' · ');
  if (text.startsWith('Declared '))
    return t('Declared {{kind}} · Live resource unverified', { kind: text.slice(9) });
  if (text.startsWith('Template ')) return t('Template · {{kind}}', { kind: text.slice(9) });
  return t(text, { defaultValue: text });
}

function translateFact(fact: string, t: Translate, label: ConnectionLabel) {
  return fact
    .split(' · ')
    .map(part => {
      if (part.startsWith('Declares '))
        return t('Declares {{resource}}', { resource: part.slice(9) });
      if (part.startsWith('API unavailable on '))
        return t('API unavailable on {{cluster}}', {
          cluster: label(part.slice('API unavailable on '.length)),
        });
      return t(part, { defaultValue: part, keySeparator: false, nsSeparator: false });
    })
    .join(' · ');
}

// Workloads whose names repeat across connections need the connection spelled out.
const connectionScopedKinds = new Set(['ManagedCluster', 'Deployment', 'ReplicaSet', 'Pod']);

function graphNodes(
  graph: Topology,
  detailsComponent: GraphNode['detailsComponent'],
  t: Translate,
  label: ConnectionLabel
) {
  return graph.nodes.map((data): GraphNode => {
    const { item } = data;
    const view = dedicatedView(item);
    const native = item && nativeClass(item);
    const work = item && isType(item, workGroup, 'ManifestWork');
    const showConnection =
      item && (data.id !== item.object.metadata.uid || connectionScopedKinds.has(item.type.kind));
    const Resource: new (json: any, cluster: string) => InstanceType<
      typeof K8s.cluster.KubeObject
    > = view?.resource || native || K8s.cluster.KubeObject;
    return {
      id: data.id,
      // Keep the Work's name visible when Headlamp collapses a distribution into a group.
      weight: data.scope ? 2100 : view?.resource === ManifestWork ? 2000 : undefined,
      label: nodeTitle(data, t, label),
      subtitle: [
        nodeSubtitle(data, t, label),
        work && item.object.metadata.namespace,
        showConnection && label(item.cluster),
      ]
        .filter(Boolean)
        .join(' · '),
      status: data.status ?? statusOf(item),
      icon: item ? undefined : (
        <Icon
          icon={
            data.subtitle === 'Inventory member' || data.subtitle === 'OCM hub'
              ? 'mdi:server-network'
              : data.subtitle.startsWith('Declared ') || data.subtitle.startsWith('Template ')
              ? 'mdi:file-document-outline'
              : 'mdi:alert-outline'
          }
          width="32"
        />
      ),
      kubeObject: item
        ? new Resource(
            { ...item.object, apiVersion: item.type.apiVersion, kind: item.type.kind },
            item.cluster
          )
        : data.scope
        ? new K8s.cluster.KubeObject(
            {
              apiVersion: 'v1',
              kind: 'FleetNotice',
              // The host's namespace filter reads metadata from kubeObject, including status notices.
              metadata: {
                name: data.label,
                uid: data.id,
                namespace: data.scope.namespace,
                creationTimestamp: '',
              },
            },
            data.scope.cluster
          )
        : undefined,
      customResourceDefinition:
        item && !view && !native && data.hasCustomResourceRoute
          ? item.type.resource + '.' + item.type.group
          : undefined,
      detailsComponent:
        item && !view && (native || data.hasCustomResourceRoute) ? undefined : detailsComponent,
    };
  });
}

function useFleetSource(layer: FleetLayer) {
  const { t } = useTranslation();
  const selected = K8s.useSelectedClusters();
  const { config, label } = useConnectionLabels();
  const filter = useSelector(
    (state: { filter: { namespaces: Set<string> } }) => state.filter.namespaces
  );
  const connections: ClusterConnection[] = [...new Set([...selected, ...Object.keys(config ?? {})])]
    .sort()
    .map(name => {
      const cluster = config?.[name];
      const allowed = K8s.cluster.getAllowedNamespaces(name);
      const namespaces = filter.size
        ? [...filter].filter(ns => !allowed.length || allowed.includes(ns))
        : allowed;
      return {
        name,
        selected: selected.includes(name),
        server: cluster?.server,
        origin: cluster?.meta_data?.discoveryOrigin,
        namespaces: [...namespaces].sort(),
        noNamespaces: filter.size > 0 && !namespaces.length,
      };
    })
    .filter(c => c.selected || (c.origin && selected.includes(c.origin.cluster)));
  const key = JSON.stringify(connections);
  const { search } = useLocation();
  const params = new URLSearchParams(search);
  const hub = params.get('ocmHub') || undefined;
  const cluster = params.get('ocmCluster') || undefined;
  const work = params.get('ocmWork') || undefined;
  const children = JSON.stringify(params.getAll('ocmChildren'));
  const subscription = useRef<ReturnType<typeof subscribeFleet>>();

  const [state, setState] = useState<{ key: string; graph: Topology; details: FleetDetails }>();
  const details = state?.details;
  const detailsComponent = useMemo(
    () =>
      function ResourceDetails({ node }: { node: GraphNode }) {
        return <FleetResourceDetails id={node.id} details={details} />;
      },
    [details]
  );
  useEffect(() => {
    const release = subscribeFleet(JSON.parse(key), layer, (graph, details) =>
      setState({ key, graph, details })
    );
    subscription.current = release;
    return release;
  }, [key, layer]);
  useEffect(() => {
    if (layer === 'overview')
      subscription.current?.setFocus({ hub, cluster, work, children: JSON.parse(children) });
  }, [key, layer, hub, cluster, work, children]);
  return useMemo(
    () =>
      state?.key === key
        ? {
            nodes: graphNodes(state.graph, detailsComponent, t, label),
            edges: state.graph.edges.map(edge => ({
              ...edge,
              label: translateFact(edge.label, t, label),
            })),
          }
        : null,
    [state, key, detailsComponent, t, label]
  );
}

export function registerFleetMap() {
  registerDetailsViewHeaderAction(({ item }: { item: DetailsViewSectionProps['resource'] }) => (
    <MapDistributionSection resource={item} headerAction />
  ));
  registerDetailsViewSectionsProcessor((resource, sections) => {
    if (!resource?.metadata.uid || !activeResourceDetails(resource.cluster, resource.metadata.uid))
      return sections;
    const metadata = sections.findIndex(
      section =>
        typeof section === 'object' &&
        section &&
        'id' in section &&
        section.id === DefaultDetailsViewSection.METADATA
    );
    if (metadata < 0) return sections;
    const header = sections.slice(0, metadata).map(section => {
      if (
        typeof section !== 'object' ||
        !section ||
        !('id' in section) ||
        section.id !== DefaultDetailsViewSection.BACK_LINK ||
        !isValidElement(section.section)
      )
        return section;
      return {
        ...section,
        section: <ResourcePageBackLink>{section.section}</ResourcePageBackLink>,
      };
    });
    return [
      ...header,
      {
        id: 'ocm-distribution',
        section: <MapDistributionSection resource={resource} />,
      },
      ...sections.slice(metadata),
    ];
  });
  const iconGroups: [string, string, string[]][] = [
    [
      clusterGroup,
      'mdi:server-network',
      ['ManagedCluster', 'ManagedClusterSet', 'ManagedClusterSetBinding', 'ClusterClaim'],
    ],
    [inventoryGroup, 'mdi:card-account-details-outline', ['ClusterProfile']],
    [clusterGroup, 'mdi:source-branch', ['Placement', 'PlacementDecision', 'AddOnPlacementScore']],
    [inventoryGroup, 'mdi:map-marker-multiple-outline', ['PlacementDecision']],
    [
      workGroup,
      'mdi:package-variant-closed',
      ['ManifestWork', 'ManifestWorkReplicaSet', 'AppliedManifestWork'],
    ],
    [
      addonGroup,
      'mdi:puzzle-outline',
      ['ManagedClusterAddOn', 'ClusterManagementAddOn', 'AddOnDeploymentConfig', 'AddOnTemplate'],
    ],
    [
      policyGroup,
      'mdi:shield-check-outline',
      ['Policy', 'PolicySet', 'PlacementBinding', 'ConfigurationPolicy', 'OperatorPolicy'],
    ],
    [operatorGroup, 'mdi:server-network-outline', ['ClusterManager', 'Klusterlet']],
  ];
  for (const [group, icon, kinds] of iconGroups) {
    for (const kind of kinds)
      registerKindIcon(kind, { icon: <Icon icon={icon} width="78%" height="78%" /> }, group);
  }
  registerMapSource({
    id: 'ocm',
    label: 'Open Cluster Management',
    icon: <Icon icon="mdi:server-network" />,
    sources: [
      { id: 'ocm-overview', label: 'Fleet overview', useData: () => useFleetSource('overview') },
      {
        id: 'ocm-fleet',
        label: 'Fleet resources',
        isEnabledByDefault: false,
        useData: () => useFleetSource('fleet'),
      },
      {
        id: 'ocm-related',
        label: 'Related resources',
        isEnabledByDefault: false,
        useData: () => useFleetSource('related'),
      },
    ],
  });
}
