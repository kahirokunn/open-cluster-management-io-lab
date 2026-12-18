import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import JoinCluster from '../clusters/JoinCluster';
import { registrationIdentity } from '../clusters/registration';
import { SpecEditor } from '../common/SpecEditor';
import type { ManagedCluster, Placement } from '../resources';
import { i18n } from './i18n';

const request = vi.hoisted(() => vi.fn());
vi.mock('@kinvolk/headlamp-plugin/lib', () => ({
  useTranslation: () => ({ t: i18n.t.bind(i18n) }),
  ApiProxy: { clusterRequest: request },
}));
vi.mock('../resources', () => ({
  ManifestWork: {
    apiVersion: 'work.open-cluster-management.io/v1',
    apiName: 'manifestworks',
    kind: 'ManifestWork',
  },
}));

const hub = 'hub-reader-2';
const managed = {
  cluster: hub,
  kind: 'ManagedCluster',
  metadata: { name: 'east', uid: 'registered', resourceVersion: '7' },
  jsonData: { spec: { hubAcceptsClient: false } },
  _class: () => ({
    apiName: 'managedclusters',
    apiVersion: 'cluster.open-cluster-management.io/v1',
    isNamespaced: false,
  }),
} as unknown as ManagedCluster;
const placement = {
  cluster: hub,
  kind: 'Placement',
  metadata: { name: 'example', namespace: 'fleet', uid: 'placement-id', resourceVersion: '10' },
  jsonData: { spec: { numberOfClusters: 2 } },
  _class: () => ({
    apiName: 'placements',
    apiVersion: 'cluster.open-cluster-management.io/v1beta1',
    isNamespaced: true,
  }),
} as unknown as Placement;
const click = (name: string) => fireEvent.click(screen.getByRole('button', { name }));
const isDisabled = (name: string) =>
  (screen.getByRole('button', { name }) as HTMLButtonElement).disabled;
/** The path and options of one recorded request, with its JSON body decoded. */
const sent = (call: number) => {
  const [path, opts] = request.mock.calls[call];
  return { path, opts, body: opts.body && JSON.parse(opts.body) };
};
const fill = (name: RegExp, value: string) =>
  fireEvent.change(screen.getByRole('textbox', { name }), { target: { value } });
const manifest = 'apiVersion: v1\nkind: ConfigMap\nmetadata:\n  name: example';

beforeEach(() => {
  request.mockReset();
});
afterEach(cleanup);

it('creates a single multi-manifest work on the reviewed hub only on confirmation', async () => {
  request.mockResolvedValueOnce(managed).mockResolvedValueOnce({});
  render(<SpecEditor createWork item={managed} />);
  click('Create ManifestWork');
  fill(/ManifestWork Name/, 'settings');
  fill(/Manifests/, 'kind: ConfigMap');
  click('Review Changes');
  expect(screen.getByText(/Enter valid YAML/)).toBeTruthy();
  fill(/Manifests/, manifest + '\n---\n' + manifest.replace('example', 'second'));
  click('Review Changes');
  expect(request).not.toHaveBeenCalled();
  click('Confirm Creation');
  await screen.findByText(/Saved on the hub/);
  expect(request).toHaveBeenCalledTimes(2);
  const { path, opts, body } = sent(1);
  expect(path).toBe('/apis/work.open-cluster-management.io/v1/namespaces/east/manifestworks');
  expect(opts).toMatchObject({ cluster: hub, method: 'POST' });
  expect(body).toMatchObject({
    metadata: { namespace: 'east', name: 'settings' },
    spec: {
      workload: {
        manifests: [{ metadata: { name: 'example' } }, { metadata: { name: 'second' } }],
      },
    },
  });
});

it('blocks manifests containing numbers that would change in the JSON request', () => {
  render(<SpecEditor createWork item={managed} />);
  click('Create ManifestWork');
  fill(/ManifestWork Name/, 'settings');
  for (const value of ['.inf', '.nan', '9007199254740993']) {
    fill(/Manifests/, manifest + '\ndata:\n  limit: ' + value);
    click('Review Changes');
    expect(screen.getByText(/number cannot be sent accurately/)).toBeTruthy();
    expect(screen.queryByText('Confirm Creation')).toBeNull();
  }
  expect(request).not.toHaveBeenCalled();
});

it('stops creation if the selected ManagedCluster has been replaced', async () => {
  request.mockResolvedValueOnce({ metadata: { uid: 'different' } });
  render(<SpecEditor createWork item={managed} />);
  click('Create ManifestWork');
  fill(/ManifestWork Name/, 'settings');
  fill(/Manifests/, manifest);
  click('Review Changes');
  click('Confirm Creation');
  await screen.findByText(/target changed/);
  expect(request).toHaveBeenCalledTimes(1);
  expect(request.mock.calls[0][1].method).toBeUndefined();
});

it('guards the reviewed spec by identity and version and reports denied writes', async () => {
  request.mockRejectedValueOnce(Object.assign(new Error('Forbidden'), { status: 403 }));
  render(<SpecEditor item={placement} />);
  click('Edit Spec');
  fill(/spec \(YAML\)/, 'numberOfClusters: 0');
  click('Review Changes');
  expect(request).not.toHaveBeenCalled();
  click('Confirm Update');
  await screen.findByText('Forbidden');
  const { path, opts, body } = sent(0);
  expect(path).toBe(
    '/apis/cluster.open-cluster-management.io/v1beta1/namespaces/fleet/placements/example'
  );
  expect(opts).toMatchObject({ cluster: hub, method: 'PATCH' });
  expect(body).toEqual([
    { op: 'test', path: '/metadata/uid', value: 'placement-id' },
    { op: 'test', path: '/metadata/resourceVersion', value: '10' },
    { op: 'add', path: '/spec', value: { numberOfClusters: 0 } },
  ]);
  expect(screen.queryByText(/Saved on the hub/)).toBeNull();
});

it('preserves Kubernetes file modes, booleans and quoted strings across a manifest preview', async () => {
  request.mockResolvedValueOnce(managed).mockResolvedValueOnce({});
  render(<SpecEditor createWork item={managed} />);
  click('Create ManifestWork');
  fill(/ManifestWork Name/, 'config');
  fill(
    /Manifests/,
    `apiVersion: v1
kind: Pod
metadata:
  name: sample
spec:
  automountServiceAccountToken: off
  containers:
    - name: example
      args: ["yes", "0400"]
  volumes:
    - name: config
      configMap:
        name: example
        defaultMode: 0400
---
# end`
  );
  click('Review Changes');
  click('Confirm Creation');
  await screen.findByText(/Saved on the hub/);
  const manifests = sent(1).body.spec.workload.manifests;
  expect(manifests).toHaveLength(1);
  expect(manifests[0].spec).toMatchObject({
    automountServiceAccountToken: false,
    containers: [{ args: ['yes', '0400'] }],
    volumes: [{ configMap: { defaultMode: 256 } }],
  });
});

it('retains a draft across a lost connection and guards the patch with the latest status version', async () => {
  request.mockResolvedValueOnce({});
  const view = render(<SpecEditor item={placement} />);
  click('Edit Spec');
  fill(/spec \(YAML\)/, 'numberOfClusters: 3');
  click('Review Changes');
  view.rerender(<SpecEditor item={placement} disabled />);
  expect(isDisabled('Confirm Update')).toBe(true);
  expect(request).not.toHaveBeenCalled();
  const updated = {
    ...placement,
    metadata: { ...placement.metadata, resourceVersion: '11' },
  } as Placement;
  view.rerender(<SpecEditor item={updated} />);
  click('Confirm Update');
  await screen.findByText(/Saved on the hub/);
  expect(sent(0).body).toContainEqual({
    op: 'test',
    path: '/metadata/resourceVersion',
    value: '11',
  });
  expect(sent(0).body.at(-1).value).toEqual({ numberOfClusters: 3 });
});

it('prevents confirmation after a competing spec change and never writes on cancel', () => {
  const view = render(<SpecEditor item={placement} />);
  click('Edit Spec');
  fill(/spec \(YAML\)/, 'numberOfClusters: 3');
  click('Review Changes');
  view.rerender(
    <SpecEditor
      item={
        {
          ...placement,
          metadata: { ...placement.metadata, resourceVersion: '11' },
          jsonData: { spec: { numberOfClusters: 4 } },
        } as Placement
      }
    />
  );
  expect(isDisabled('Confirm Update')).toBe(true);
  click('Cancel');
  expect(request).not.toHaveBeenCalled();
});

// PKCS#10 request for east:agent with the two standard OCM organizations.
const csr = {
  metadata: {
    name: 'east-abc',
    uid: 'csr-uid',
    resourceVersion: '1',
    labels: { 'open-cluster-management.io/cluster-name': 'east' },
  },
  spec: {
    username: 'system:bootstrap:abcdef',
    groups: ['system:bootstrappers:managedcluster'],
    signerName: 'kubernetes.io/kube-apiserver-client',
    usages: ['digital signature', 'key encipherment', 'client auth'],
    request: btoa(`-----BEGIN CERTIFICATE REQUEST-----
MIIBVzCB/wIBADCBnDEsMCoGA1UECgwjc3lzdGVtOm9wZW4tY2x1c3Rlci1tYW5h
Z2VtZW50OmVhc3QxODA2BgNVBAoML3N5c3RlbTpvcGVuLWNsdXN0ZXItbWFuYWdl
bWVudDptYW5hZ2VkLWNsdXN0ZXJzMTIwMAYDVQQDDClzeXN0ZW06b3Blbi1jbHVz
dGVyLW1hbmFnZW1lbnQ6ZWFzdDphZ2VudDBZMBMGByqGSM49AgEGCCqGSM49AwEH
A0IABEWdBWOMaB8eq6gFQOr0UM1UO0i7AfQrmwHwvHFf1QtumAr8CGUuOrbYClDo
YG45E5at/D7GRUv95b/8ylsfUCGgADAKBggqhkjOPQQDAgNHADBEAiB0K7seDWuC
h8LDgKmBXUzRJgm+Jqn73aHYikKMcEJ0HQIgdLx5dkZwF1ZewR0CQdCcOq6ek2+f
5Jvjw5BWb70JQ8U=
-----END CERTIFICATE REQUEST-----`),
  },
};

it('rejects a mismatched subject, wrong requester, invalid signer, or previously denied CSR', () => {
  const relabeled = {
    ...csr,
    metadata: {
      ...csr.metadata,
      name: 'west-abc',
      labels: { 'open-cluster-management.io/cluster-name': 'west' },
    },
  };
  expect(registrationIdentity(relabeled, 'west')).toBeUndefined();
  for (const override of [
    { username: 'other' },
    { groups: [] },
    { signerName: 'example.org/client' },
    { request: 'bad' },
    { usages: ['client auth', 'cert sign'] },
  ]) {
    expect(
      registrationIdentity({ ...csr, spec: { ...csr.spec, ...override } }, 'east')
    ).toBeUndefined();
  }
  expect(
    registrationIdentity({ ...csr, status: { conditions: [{ type: 'Denied' }] } }, 'east')
  ).toBeUndefined();
});

it('shows only a verified bootstrap requester for a CSR submitted by the gRPC server', async () => {
  const proxy = 'system:serviceaccount:open-cluster-management-hub:grpc-server-sa';
  const spec = {
    ...csr.spec,
    username: proxy,
    groups: ['system:serviceaccounts:open-cluster-management-hub'],
    signerName: 'open-cluster-management.io/grpc',
  };
  const forwarded = (user: string) => ({
    spec,
    metadata: { ...csr.metadata, annotations: { 'open-cluster-management.io/csr-user': user } },
  });
  const valid = forwarded(csr.spec.username);
  request.mockResolvedValueOnce({
    items: [
      { spec, metadata: csr.metadata },
      forwarded('system:open-cluster-management:east:agent'),
      { ...valid, spec: { ...spec, signerName: csr.spec.signerName } },
      { ...valid, spec: { ...spec, username: csr.spec.username } },
      valid,
    ],
  });
  render(<JoinCluster cluster={managed} />);
  click('Review Registration');
  await screen.findByRole('radio');
  expect(screen.getByText(/system:bootstrap:abcdef/)).toBeTruthy();
  expect(screen.queryByText(/grpc-server-sa/)).toBeNull();
  expect(request).toHaveBeenCalledTimes(1);
});

it('blocks CSR approval if the cluster was replaced during review', async () => {
  request
    .mockResolvedValueOnce({ items: [csr] })
    .mockResolvedValueOnce({ metadata: { uid: 'new' } });
  render(<JoinCluster cluster={managed} />);
  click('Review Registration');
  fireEvent.click(await screen.findByRole('radio'));
  click('Approve Selected CSR');
  await screen.findByText(/target changed/);
  expect(request.mock.calls.some(([, opts]) => opts.method)).toBe(false);
});

it('requires an explicit CSR choice and keeps certificate approval separate from hub acceptance', async () => {
  request
    .mockResolvedValueOnce({ items: [csr] })
    .mockResolvedValueOnce(managed)
    .mockResolvedValue({});
  render(<JoinCluster cluster={managed} />);
  click('Review Registration');
  const choice = await screen.findByRole('radio');
  expect(isDisabled('Approve Selected CSR')).toBe(true);
  expect(request).toHaveBeenCalledTimes(1);
  fireEvent.click(choice);
  click('Approve Selected CSR');
  await screen.findByText(/CSR approval recorded/);
  const approval = sent(2);
  expect(approval.path).toBe(
    '/apis/certificates.k8s.io/v1/certificatesigningrequests/east-abc/approval'
  );
  expect(approval.opts).toMatchObject({ cluster: hub, method: 'PUT' });
  expect(approval.body).toMatchObject({
    metadata: csr.metadata,
    status: { conditions: [{ type: 'Approved' }] },
  });
  expect(request).toHaveBeenCalledTimes(3);
  click('Accept on Hub');
  await waitFor(() => expect(request).toHaveBeenCalledTimes(4));
  const acceptance = sent(3);
  expect(acceptance.path).toBe('/apis/cluster.open-cluster-management.io/v1/managedclusters/east');
  expect(acceptance.body.at(-1)).toEqual({
    op: 'add',
    path: '/spec/hubAcceptsClient',
    value: true,
  });
});
