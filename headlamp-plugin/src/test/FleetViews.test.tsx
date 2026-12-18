import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import ClusterSets from '../clusters/ClusterSets';
import ManifestWorkDetail from '../manifestwork/ManifestWorkDetail';
import PlacementDetail from '../placements/PlacementDetail';
import { prioritizers } from '../placements/PlacementScores';
import { PolicyDetail } from '../policies/Policies';
import { i18n } from './i18n';

const api = vi.hoisted(() => ({
  sets: vi.fn(),
  bindings: vi.fn(),
  members: vi.fn(),
  placement: vi.fn(),
  decisions: vi.fn(),
  scores: vi.fn(),
  policy: vi.fn(),
  copies: vi.fn(),
  work: vi.fn(),
}));
vi.mock('../resources', () => ({
  ManagedClusterSet: { useList: api.sets },
  ManagedClusterSetBinding: { useList: api.bindings },
  ManagedCluster: { useList: api.members },
  Placement: { useGet: api.placement },
  PlacementDecision: { useList: api.decisions },
  AddOnPlacementScore: {
    useList: api.scores,
    apiName: 'addonplacementscores',
    apiGroupName: 'cluster.open-cluster-management.io',
  },
  Policy: { useGet: api.policy, useList: api.copies },
  ManifestWork: { useGet: api.work },
}));
vi.mock('../common/useSelectedNamespaces', () => ({ useSelectedNamespaces: () => ['fleet'] }));
vi.mock('react-router-dom', () => ({ useParams: () => ({ namespace: 'fleet', name: 'app' }) }));
vi.mock('../manifestwork/ManifestsSection', () => ({ default: () => null }));
vi.mock('@kinvolk/headlamp-plugin/lib', () => ({
  useTranslation: () => ({ t: i18n.t.bind(i18n) }),
  Router: { createRouteURL: () => '' },
  K8s: { labelSelectorToQuery: (selector: object) => JSON.stringify(selector) },
}));
vi.mock('@kinvolk/headlamp-plugin/lib/components/common', () => {
  type Column = {
    render?: (row: object) => ReactNode;
    getter?: (row: object) => ReactNode;
    getValue?: (row: object) => ReactNode;
    datum?: string;
  };
  function Table({ data, columns }: { data: Record<string, ReactNode>[]; columns: Column[] }) {
    return (
      <table>
        <tbody>
          {data.map((row, i) => (
            <tr key={i}>
              {columns.map((col, j) => (
                <td key={j}>
                  {col.datum ? row[col.datum] : (col.render ?? col.getter ?? col.getValue)?.(row)}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    );
  }
  const Wrapper = ({ children }: { children: ReactNode }) => <span>{children}</span>;
  return {
    SectionBox: Wrapper,
    Link: Wrapper,
    StatusLabel: Wrapper,
    SimpleTable: Table,
    ResourceListView: Table,
    ConditionsTable: () => null,
    DetailsGrid: ({
      actions,
      extraSections,
    }: {
      actions?: ReactNode;
      extraSections: { id: string; section: ReactNode }[];
    }) => (
      <>
        {actions}
        {extraSections.map(({ id, section }) => (
          <section key={id}>{section}</section>
        ))}
      </>
    ),
  };
});
afterEach(cleanup);

const rowOf = (text: string | RegExp) => within(screen.getByText(text).closest('tr')!);

it('allows direct edits only for standalone ManifestWorks', () => {
  const work = { ...resource('hub', 'example'), manifestCount: 0 };
  api.work.mockReturnValue([work]);
  const view = render(<ManifestWorkDetail />);
  expect(screen.getByRole('button', { name: 'Edit Spec' })).toBeTruthy();
  for (const owner of [
    { labels: { 'open-cluster-management.io/addon-name': 'cluster-proxy' } },
    { ownerReferences: [{ controller: true }] },
    {
      annotations: { 'work.open-cluster-management.io/manifestworkreplicaset-owner': 'fleet/app' },
    },
  ]) {
    api.work.mockReturnValue([{ ...work, metadata: { ...work.metadata, ...owner } }]);
    view.rerender(<ManifestWorkDetail />);
    expect(screen.queryByRole('button', { name: 'Edit Spec' })).toBeNull();
  }
});

function resource(cluster: string, name: string, labels = {}) {
  const metadata = { name, labels };
  return { cluster, metadata, jsonData: { metadata } };
}

it('keeps set membership on its hub and distinguishes denied reads from empty sets', async () => {
  const global = resource('a', 'global');
  api.sets.mockReturnValue({
    items: [
      ...['a', 'b', 'c'].map(hub => resource(hub, 'east')),
      {
        ...global,
        jsonData: {
          ...global.jsonData,
          spec: {
            clusterSelector: {
              selectorType: 'LabelSelector',
              labelSelector: { matchExpressions: [{ key: 'env', operator: 'Exists' }] },
            },
          },
        },
      },
    ],
  });
  api.members.mockReturnValue({
    items: [
      resource('a', 'west-1', { env: 'test' }),
      resource('b', 'east-1', { 'cluster.open-cluster-management.io/clusterset': 'east' }),
    ],
    clusterResults: {
      a: { isSuccess: true },
      b: { isSuccess: true },
      c: { error: { status: 403 } },
    },
  });
  api.bindings.mockReturnValue({
    items: [
      {
        ...resource('a', 'east'),
        jsonData: {
          status: {
            conditions: [{ type: 'Bound', status: 'False', reason: 'ClusterSetNotFound' }],
          },
        },
      },
    ],
  });
  render(<ClusterSets />);
  const rows = screen.getAllByRole('row');
  expect(within(rows[0]).getByText('0')).toBeTruthy();
  expect(within(rows[2]).getByText('Unavailable')).toBeTruthy();
  // Member links are only mounted once a set's panel is opened.
  expect(screen.queryByText('east-1')).toBeNull();
  for (const row of [rows[1], rows[3]]) fireEvent.click(within(row).getByText(/^Members/));
  expect(await within(rows[1]).findByText('east-1')).toBeTruthy();
  expect(await within(rows[3]).findByText('west-1')).toBeTruthy();
  expect(within(rows[4]).getByText('ClusterSetNotFound')).toBeTruthy();
  expect(api.bindings).toHaveBeenCalledWith(expect.objectContaining({ namespace: ['fleet'] }));
});

it('refreshes an open set when only the member changes and the count stays the same', async () => {
  api.sets.mockReturnValue({ items: [resource('hub', 'east')] });
  api.bindings.mockReturnValue({ items: [resource('hub', 'east')] });
  const members = (name: string) => ({
    items: [resource('hub', name, { 'cluster.open-cluster-management.io/clusterset': 'east' })],
  });
  api.members.mockReturnValue(members('east-1'));
  const view = render(<ClusterSets />);
  fireEvent.click(screen.getByText('Members (1)'));
  expect(await screen.findByText('east-1')).toBeTruthy();

  api.members.mockReturnValue(members('east-2'));
  view.rerender(<ClusterSets />);
  expect(screen.queryByText('east-1')).toBeNull();
  expect(screen.getByText('east-2')).toBeTruthy();
});

it('shows selectors together and resolves group zero from the decision name when labels are absent', () => {
  api.placement.mockReturnValue([
    {
      ...resource('hub', 'app'),
      numberOfSelectedClusters: 1,
      jsonData: {
        spec: {
          predicates: [
            {
              requiredClusterSelector: {
                labelSelector: { matchLabels: { region: 'west' } },
                claimSelector: { matchExpressions: [{ key: 'platform', operator: 'Exists' }] },
                celSelector: { celExpressions: ['cluster.name == "west"'] },
              },
            },
          ],
        },
        status: {
          decisionGroups: [
            {
              decisionGroupIndex: 0,
              decisionGroupName: 'canary',
              decisions: ['app-1'],
              clusterCount: 1,
            },
          ],
        },
      },
    },
  ]);
  api.decisions.mockReturnValue({
    items: [{ ...resource('hub', 'app-1'), decisions: [{ clusterName: 'west', score: 0 }] }],
  });
  render(<PlacementDetail />);
  const criteria = rowOf(/cluster.name ==/);
  expect(criteria.getByText(/region/)).toBeTruthy();
  expect(criteria.getByText(/platform/)).toBeTruthy();
  const west = rowOf('west');
  expect(west.getByText('#0 · canary')).toBeTruthy();
  expect(west.getByText('0')).toBeTruthy();
});

it('shows failure details and preserves false, zero and structured feedback on the affected manifest', () => {
  api.work.mockReturnValue([
    {
      ...resource('hub', 'app'),
      manifestCount: 2,
      jsonData: {
        status: {
          resourceStatus: {
            manifests: [
              {
                resourceMeta: { name: 'api' },
                conditions: [
                  { type: 'Degraded', status: 'True', reason: 'HealthCheckFailed' },
                  {
                    type: 'Applied',
                    status: 'False',
                    reason: 'ApplyFailed',
                    message: 'quota exceeded',
                  },
                ],
                statusFeedback: {
                  values: [
                    { name: 'ready', fieldValue: { boolean: false } },
                    { name: 'replicas', fieldValue: { integer: 0 } },
                    { name: 'ports', fieldValue: { jsonRaw: '[443]' } },
                  ],
                },
              },
              {
                resourceMeta: { name: 'web' },
                conditions: [
                  { type: 'Applied', status: 'True', reason: 'Successful' },
                  { type: 'Degraded', status: 'False', reason: 'Healthy' },
                ],
              },
            ],
          },
        },
      },
    },
  ]);
  render(<ManifestWorkDetail />);
  const apiRow = rowOf('api');
  expect(apiRow.getByText(/ApplyFailed.*quota exceeded/)).toBeTruthy();
  expect(apiRow.getByText(/HealthCheckFailed/)).toBeTruthy();
  for (const value of ['false', '0', '[443]']) expect(apiRow.getByText(value)).toBeTruthy();
  expect(screen.queryByText(/Successful|Healthy/)).toBeNull();
});

it('overrides built-in weights in Additive mode and omits defaults in Exact mode', () => {
  const disabled = { scoreCoordinate: { type: 'BuiltIn', builtIn: 'Steady' }, weight: 0 };
  expect(Object.fromEntries(prioritizers('Additive', [disabled]).builtIns)).toEqual({
    Balance: 1,
    Steady: 0,
  });
  expect(Object.fromEntries(prioritizers('Exact', [disabled]).builtIns)).toEqual({ Steady: 0 });
});

it('uses the configured resource and score, retaining raw values but zeroing expired contributions', () => {
  const scoreCoordinate = { type: 'AddOn', addOn: { resourceName: 'cost', scoreName: 'price' } };
  api.placement.mockReturnValue([
    {
      ...resource('hub', 'app'),
      numberOfSelectedClusters: 0,
      jsonData: {
        spec: {
          prioritizerPolicy: { mode: 'Exact', configurations: [{ scoreCoordinate, weight: -2 }] },
        },
      },
    },
  ]);
  api.decisions.mockReturnValue({ items: [], error: null });
  function report(name: string, namespace: string, validUntil?: string) {
    return {
      cluster: 'hub',
      metadata: { name, namespace },
      jsonData: { status: { validUntil } },
      scores: [
        { name: 'other', value: 88 },
        { name: 'price', value: 4 },
      ],
    };
  }
  api.scores.mockReturnValue({
    items: [
      report('cost', 'east'),
      report('cost', 'west', '2001-01-01T00:00:00Z'),
      report('ignored', 'unrelated'),
    ],
  });
  render(<PlacementDetail />);
  expect(api.scores).toHaveBeenCalledWith({ clusters: ['hub'] });
  expect(screen.queryByText('unrelated')).toBeNull();
  expect(rowOf('east').getByText('-8')).toBeTruthy();
  const west = rowOf('west');
  expect(west.getByText('4')).toBeTruthy();
  expect(west.getByText('0')).toBeTruthy();
  expect(west.getByText(/Expired/)).toBeTruthy();
});

it('shows root compliance and only the violation history of its replicas on the same hub', () => {
  api.policy.mockReturnValue([
    {
      cluster: 'hub',
      metadata: { namespace: 'fleet', name: 'app' },
      jsonData: { status: { status: [{ clustername: 'east', compliant: 'NonCompliant' }] } },
    },
  ]);
  function copy(hub: string, root: string, message: string) {
    return {
      cluster: hub,
      metadata: {
        namespace: 'east',
        labels: { 'policy.open-cluster-management.io/root-policy': root },
      },
      jsonData: {
        status: {
          details: [
            {
              templateMeta: { name: 'audit' },
              compliant: 'NonCompliant',
              history: [{ message }, { message: 'Previous event' }],
            },
          ],
        },
      },
    };
  }
  api.copies.mockReturnValue({
    items: [
      copy('hub', 'fleet.app', 'Missing ConfigMap'),
      copy('other', 'fleet.app', 'Wrong hub'),
      copy('hub', 'fleet.other', 'Wrong policy'),
    ],
  });
  render(<PolicyDetail />);
  expect(api.copies).toHaveBeenCalledWith({
    clusters: ['hub'],
    labelSelector: 'policy.open-cluster-management.io/root-policy=fleet.app',
  });
  expect(screen.getAllByText('NonCompliant')).toHaveLength(2);
  expect(screen.getByText('Missing ConfigMap')).toBeTruthy();
  expect(screen.getByText(/Previous event/)).toBeTruthy();
  expect(screen.queryByText(/Wrong/)).toBeNull();
});
