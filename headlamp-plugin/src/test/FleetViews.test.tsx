import { cleanup, render, screen, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import ManifestWorkDetail from '../manifestwork/ManifestWorkDetail';
import { i18n } from './i18n';

const api = vi.hoisted(() => ({
  work: vi.fn(),
}));
vi.mock('../resources', () => ({
  ManifestWork: { useGet: api.work },
}));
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

function resource(cluster: string, name: string, labels = {}) {
  const metadata = { name, labels };
  return { cluster, metadata, jsonData: { metadata } };
}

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
