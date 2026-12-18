import { useTranslation } from '@kinvolk/headlamp-plugin/lib';
import { SectionBox, SimpleTable } from '@kinvolk/headlamp-plugin/lib/components/common';
import { useEffect, useState } from 'react';
import CustomResourceLink, { crdName } from '../common/CustomResourceLink';
import { ResourceListState } from '../common/ResourceState';
import { AddOnPlacementScore, Placement } from '../resources';

interface Prioritizer {
  weight: number;
  scoreCoordinate: {
    type: string;
    builtIn?: string;
    addOn?: { resourceName: string; scoreName: string };
  };
}

// The OCM scheduler starts Additive with two defaults, then replaces configured weights.
export function prioritizers(mode: string, configured: Prioritizer[] = []) {
  const builtIns = new Map<string, number>();
  if (mode === 'Additive') {
    builtIns.set('Balance', 1);
    builtIns.set('Steady', 1);
  }
  const addOns: { resourceName: string; scoreName: string; weight: number }[] = [];
  for (const { scoreCoordinate: coordinate, weight } of configured) {
    if (coordinate?.builtIn && (!coordinate.type || coordinate.type === 'BuiltIn'))
      builtIns.set(coordinate.builtIn, weight);
    if (coordinate?.type === 'AddOn' && coordinate.addOn)
      addOns.push({ ...coordinate.addOn, weight });
  }
  return { builtIns, addOns };
}

function ScoreReports({
  hub,
  addOns,
}: {
  hub: string;
  addOns: ReturnType<typeof prioritizers>['addOns'];
}) {
  const { t } = useTranslation();
  const reports = AddOnPlacementScore.useList({ clusters: [hub] });
  const [now, setNow] = useState(Date.now);
  const rows = reports.items?.flatMap(report => {
    const validUntil = report.jsonData.status?.validUntil;
    const expires = validUntil ? Date.parse(validUntil) : Infinity;
    const expired = expires <= now;
    return addOns
      .filter(addOn => addOn.resourceName === report.metadata.name)
      .map(addOn => {
        const value = report.scores.find(score => score.name === addOn.scoreName)?.value;
        return {
          report,
          ...addOn,
          value,
          validUntil,
          expires,
          expired,
          weighted: expired ? 0 : (value ?? 0) * addOn.weight,
        };
      });
  });
  const nextExpiry = rows?.reduce(
    (next, row) => (row.expired ? next : Math.min(next, row.expires)),
    Infinity
  );
  useEffect(() => {
    if (!Number.isFinite(nextExpiry)) return;
    const timer = setTimeout(
      () => setNow(Date.now()),
      Math.min(nextExpiry - Date.now(), 2147483647)
    );
    return () => clearTimeout(timer);
  }, [nextExpiry, now]);

  return (
    <SectionBox title={t('Add-on Scores')}>
      <p>
        {t(
          'These reports include clusters outside the candidate set. Clusters without reports are omitted. Missing or expired scores count as zero. Current scores may differ from the last decision.'
        )}
      </p>
      <ResourceListState
        result={{ ...reports, items: rows ?? null }}
        resource="AddOnPlacementScore"
        empty={t('No matching score reports found.')}
      >
        {items => (
          <SimpleTable
            data={items}
            columns={[
              { label: t('Cluster'), getter: row => row.report.metadata.namespace },
              {
                label: 'AddOnPlacementScore',
                getter: row => (
                  <CustomResourceLink
                    cluster={hub}
                    crd={crdName(AddOnPlacementScore)}
                    namespace={row.report.metadata.namespace}
                    name={row.resourceName}
                  >
                    {row.resourceName}
                  </CustomResourceLink>
                ),
              },
              { label: t('Score Name'), datum: 'scoreName' },
              { label: t('Score'), getter: row => row.value ?? t('Missing') },
              { label: t('Weight'), datum: 'weight' },
              { label: t('Weighted Score'), datum: 'weighted' },
              {
                label: t('Valid Until'),
                getter: row =>
                  row.expired
                    ? t('Expired · {{time}}', { time: row.validUntil })
                    : row.validUntil || '-',
              },
            ]}
          />
        )}
      </ResourceListState>
    </SectionBox>
  );
}

export default function PlacementScores({ placement }: { placement: Placement }) {
  const { t } = useTranslation();
  const policy = placement.jsonData.spec?.prioritizerPolicy;
  const mode = policy?.mode || 'Additive';
  const { builtIns, addOns } = prioritizers(mode, policy?.configurations);
  return (
    <>
      <SectionBox title={t('Prioritizers · {{mode}}', { mode })}>
        <SimpleTable
          data={[
            ...Array.from(builtIns, ([name, weight]) => ({ type: 'BuiltIn', name, weight })),
            ...addOns.map(a => ({
              type: 'AddOn',
              name: a.resourceName + '/' + a.scoreName,
              weight: a.weight,
            })),
          ]}
          emptyMessage={t('No prioritizers configured.')}
          columns={[
            { label: t('Type'), datum: 'type' },
            { label: t('Prioritizer'), datum: 'name' },
            { label: t('Weight'), datum: 'weight' },
          ]}
        />
      </SectionBox>
      {addOns.length > 0 && <ScoreReports hub={placement.cluster} addOns={addOns} />}
    </>
  );
}
