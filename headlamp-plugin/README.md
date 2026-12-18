# Open Cluster Management

The Open Cluster Management (OCM) plugin helps fleet operators review registrations, inspect
placement decisions and policy violations, distribute manifests, and monitor work and add-ons. When Headlamp
discovers a managed cluster from its OCM ClusterProfile, operators can go from the cluster's OCM
details page to the cluster itself in Headlamp.

The plugin requires a current Headlamp build with `registerMapSource`, `registerKindIcon`,
and support for per-connection namespace requests in `KubeObject.useList`.

## Views

Headlamp includes the selected cluster in each URL. These examples use a hub connection named
`fleet-hub`, a managed cluster named `edge-west`, and a placement namespace named `fleet`.

| View | Example URL | What it shows |
| --- | --- | --- |
| Map | `/c/fleet-hub+edge-west/map` | Placement decisions and ClusterProfiles on the hub, work distribution, and related objects on the selected clusters |
| Overview | `/c/fleet-hub/ocm/overview` | Fleet availability, joined clusters, Placements, work, and add-ons |
| Clusters | `/c/fleet-hub/ocm/clusters` | ManagedCluster availability, Kubernetes version, and capacity |
| Cluster Sets | `/c/fleet-hub/ocm/clustersets` | Members of each ManagedClusterSet on each hub and the binding status in the selected namespaces |
| ManagedCluster | `/c/fleet-hub/ocm/clusters/edge-west` | Cluster conditions, capacity, claims, and taints, with **Go to cluster** when Headlamp discovered the cluster |
| Placements | `/c/fleet-hub/ocm/placements/fleet/observability` | Selectors, prioritizer weights, current add-on scores, decision groups and the scores reported by PlacementDecision |
| Policies | `/c/fleet-hub/ocm/policies/fleet/require-labels` | Compliance by cluster, remediation mode and template violation history from the replicated policies |
| ManifestWork | `/c/fleet-hub/ocm/manifestwork/edge-west/observability` | Target cluster, manifest YAML, applied and available conditions, failure reasons and feedback for each resource |
| ManifestWorkReplicaSet | `/c/fleet-hub/ocm/manifestworkreplicasets/fleet/observability` | Placements and their rollout, the manifest template, and the ManifestWork created on each cluster |
| Add-ons | `/c/fleet-hub/ocm/addons/cluster-proxy` | Add-on install strategy and each ManagedClusterAddOn's status |
| Agent | `/c/edge-west/ocm/managed` | Klusterlet, ClusterClaims, applied work, and agent Pods on the selected managed cluster |

The OCM menu shows fleet pages for the selected hubs and **Agent** for the selected managed clusters.
Selecting both roles keeps both sets of pages available. Headlamp URLs use connection keys.
The OCM views show custom names or Headlamp display names. If several connections share a name,
the views add the resource namespace and access provider, then the management context and
connection key if needed. For example, `edge-west · fleet · read-only` and
`edge-west · fleet · admin` can reach the same API server through separate connections.

A ManifestWorkReplicaSet finds its ManifestWorks by the
`work.open-cluster-management.io/manifestworkreplicaset-owner` annotation, including long names.
Works from older controllers are matched by the legacy `work.open-cluster-management.io/manifestworkreplicaset` label.

The views use Headlamp's Kubernetes resource watches. The **Status** column reports
ManagedCluster availability as seen by OCM. **Go to cluster** opens the managed cluster in Headlamp,
where you sign in to it and use Headlamp's own views. If Headlamp discovered several connections for
the cluster, such as one for each ClusterProfile namespace, the button opens a menu of them by
namespace and access provider.

## Placement and policy reports

The Placements page lists all reported scores in the selected namespaces, including scores
that no Placement currently uses. Each Placement detail shows the weights and reports it uses.

With the OCM scheduler, an `Additive` Placement starts with `Balance` and `Steady` at weight 1.
An explicit configuration replaces the corresponding weight. `Exact` uses only the configured
prioritizers. A weight of zero disables a prioritizer. For a score named `price` from
`edge-west/cost`, a value of 4 at weight -2 contributes -8. An expired report or a missing
score contributes zero. These inputs can change after scheduling. The selected cluster table
shows the score from the decision when the scheduler reports one.

**Policies** uses the optional OCM governance APIs. The hub policy provides the per-cluster
summary. Template reports come from copies with the corresponding
`policy.open-cluster-management.io/root-policy` label, for example `fleet.require-labels`.
Readers need access to the managed cluster namespaces to see their detailed violations.

## Hub actions

The detail page shows the hub connection and target before a write. The plugin uses the
signed-in user's Kubernetes permissions on that connection.

| Action | Effect |
| --- | --- |
| Review Registration | **Approve Selected CSR** approves one pending bootstrap request, including requests to rejoin. For the OCM gRPC signer the dialog shows the original requester recorded by the gRPC server. **Accept on Hub** independently sets `spec.hubAcceptsClient` to true. Neither action alone indicates that the cluster has joined. |
| Create ManifestWork | A ManagedCluster such as `edge-west` is the target namespace on the hub. One or more YAML documents become the manifests of a new work. An existing work of the same name is never overwritten. |
| Edit Spec | A Placement, source Policy, standalone ManifestWork or ManifestWorkReplicaSet can be edited. The patch checks UID and resource version. A status-only update preserves the edit, while a change to the spec blocks saving. Generated works and replicated policies are managed through their source. |

## Fleet topology in Map

Open **Map** with the hub selected. Under **Scopes → Open Cluster Management**, **Fleet overview**
is enabled by default. It adds the hub and one card per ManagedCluster to the sources you have
selected in Headlamp. Each cluster card shows its hub and availability. Open it for the number of
ManifestWorks and apply failures in its cluster namespace. Counts show **Unknown** when a current
list is unavailable. Selecting a namespace includes its ManifestWorks and their distribution targets in the overview.

| To inspect | Follow in Map |
| --- | --- |
| Distribution to one cluster | Select a ManagedCluster such as `east` and choose **Show distribution for east**. Follow a PlacementDecision to its Placement, or open a ManifestWork addressed to `east`. Follow a ClusterProfile back to its binding, or inspect the selected cluster’s add-ons and their default, desired, and applied configurations. |
| What a Work applied | Choose **Trace this ManifestWork**. The Work detail keeps each manifest and its reported conditions. For a generated Work, the trace shows its ManifestWorkReplicaSet and referenced Placements. A verified live object appears once per connection. Each link opens the object through that connection. If the spoke is unavailable, a declaration shows what the Work requested and why the object could not be verified. A live Deployment leads to **Show owned ReplicaSets** and **Show owned Pods**. **Back to fleet overview** returns to the cluster cards. |
| All OCM objects | Enable **Fleet resources** for the installed OCM API groups and SIG Multicluster ClusterProfile and PlacementDecision objects. Discovery uses a served version for each kind. Profiles on one API server with the same inventory member ID link to the same member. |
| Kubernetes and third-party objects related to OCM | Enable **Related resources**. Follow relationships such as ManifestWorkReplicaSet to ManifestWork, add-on to agent, or policy binding to policy. Open a group's preview to reach its members. |

Select a Pod or workload to open its standard Headlamp details, including containers and events where applicable. The **OCM distribution** section links the object to the fleet. On a generic custom resource such as a Widget, open **OCM distribution** from the detail header to see its relationships. ManagedCluster, Placement, ManifestWork, ManifestWorkReplicaSet, ClusterManagementAddOn and hub Policies use their OCM detail views. On a managed cluster, Policy opens its local custom resource.
A temporary connection failure shows **Reconnecting** in the affected details until the next
successful read. A denied request, a missing object, or a changed owner UID is reported separately.
Cluster Inventory connections use their originating ClusterProfile and its UID. A Cluster API
connection alone does not establish an OCM registration. Static connections use the reported
cluster identity or advertised API server URL. Linking an AppliedManifestWork to its originating
hub also requires a matching hub URL hash.

The map uses the reader's list/watch permissions on the selected clusters. Only **Related resources** scans metadata across
resource kinds to find dependents known only by owner UID or controller labels. Across selected clusters at most four reverse lookups run at once. After the initial scan they rotate over five minutes. Named references and workload children are tracked separately.
Secret reads request metadata only. Readers with namespace-only permissions can select their
namespaces to request the corresponding lists directly.

## API access

| User | API and required access |
| --- | --- |
| Hub user | `get`, `list`, and `watch` on the OCM resources used by each view. ManagedCluster and ManifestWork use `v1`. ManagedClusterSet and ManagedClusterSetBinding use `v1beta2`. Placement, PlacementDecision, and the add-on APIs use `v1beta1`. ManifestWorkReplicaSet uses `v1alpha1`. |
| Score and policy reader | `get`, `list` and `watch` on `cluster.open-cluster-management.io/v1alpha1` AddOnPlacementScores and `policy.open-cluster-management.io/v1` Policies for the relevant views. |
| Registration reviewer | `list` on CertificateSigningRequests, `update` on `certificatesigningrequests/approval` and `approve` on the applicable signer (`kubernetes.io/kube-apiserver-client` or `open-cluster-management.io/grpc`). Hub acceptance requires `patch` on ManagedClusters and `update` on `managedclusters/accept` in `register.open-cluster-management.io`. |
| Work or configuration author | `create` on ManifestWorks in the target namespace for new work, or `patch` on the edited resource. |
| Headlamp discovery and Hub user | `list` and `watch` on the Hub's `multicluster.x-k8s.io/v1alpha1` ClusterProfiles in the namespaces used for discovery. |

**Go to cluster** requires [Cluster Inventory discovery](https://github.com/kubernetes-sigs/headlamp/blob/main/docs/development/cluster-inventory.md)
and a Headlamp build that exposes [discovery origins](https://github.com/kubernetes-sigs/headlamp/blob/main/docs/development/plugins/functionality/index.md#discovered-clusters).
Headlamp needs a global OIDC client ID, issuer URL and non-empty scopes. The spoke's API server
must accept the signed-in user's OIDC token.

## License

Apache 2.0
