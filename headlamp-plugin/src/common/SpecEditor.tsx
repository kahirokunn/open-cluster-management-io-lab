import { useTranslation } from '@kinvolk/headlamp-plugin/lib';
import type { KubeObject } from '@kinvolk/headlamp-plugin/lib/k8s/cluster';
import {
  Alert,
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Stack,
  TextField,
  Typography,
} from '@mui/material';
import { useMemo, useState } from 'react';
import { parseAllDocuments, Schema, stringify } from 'yaml';
import { useOCMPageConnections } from '../helpers';
import { ManagedCluster, ManifestWork } from '../resources';
import { useWriteAction } from './useWriteAction';
import { createManifestWork, isLiveObject, patchResource } from './writes';

function isObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

class UnsafeYamlNumber extends Error {}

// Kubernetes reads legacy octal modes and boolean scalars. Keep timestamps and times as strings.
const kubernetesScalars = new Schema({ schema: 'yaml-1.1' }).tags.filter(
  tag => tag.format === 'OCT' || tag.tag === 'tag:yaml.org,2002:bool'
);

function toYaml(value: unknown) {
  return stringify(value, { compat: 'yaml-1.1' });
}

function parseYaml(text: string) {
  return parseAllDocuments(text, {
    stringKeys: true,
    resolveKnownTags: false,
    customTags: tags => [...kubernetesScalars, ...tags],
  }).map(doc => {
    if (doc.errors.length || doc.warnings.length) throw new Error('Invalid YAML');
    return doc.toJS({
      maxAliasCount: 0,
      reviver(_key, value) {
        // JSON would turn .inf and .nan into null or send a rounded integer.
        if (
          typeof value === 'number' &&
          (!Number.isFinite(value) || (Number.isInteger(value) && !Number.isSafeInteger(value)))
        )
          throw new UnsafeYamlNumber();
        return value;
      },
    });
  });
}

function readSpec(text: string) {
  const objects = parseYaml(text);
  if (
    objects.length !== 1 ||
    !isObject(objects[0]) ||
    ['apiVersion', 'kind', 'metadata', 'spec', 'status'].some(key => key in objects[0])
  )
    throw new Error('Expected a spec');
  return objects[0];
}

function readManifests(text: string) {
  const objects = parseYaml(text).filter(doc => doc !== null);
  if (
    !objects.length ||
    !objects.every(
      item =>
        isObject(item) &&
        typeof item.apiVersion === 'string' &&
        item.apiVersion &&
        typeof item.kind === 'string' &&
        item.kind &&
        isObject(item.metadata) &&
        typeof item.metadata.name === 'string' &&
        item.metadata.name
    )
  )
    throw new Error('Expected named manifests');
  return { workload: { manifests: objects } };
}

type SpecEditorProps =
  | { item: KubeObject; createWork?: false }
  | { item: ManagedCluster; createWork: true };

/** Keep the original target and version while watches continue to update the detail page. */
export function SpecEditor({
  item,
  createWork,
  disabled,
}: SpecEditorProps & { disabled?: boolean }) {
  const { t } = useTranslation();
  const { label } = useOCMPageConnections();
  const [target, setTarget] = useState<KubeObject>();
  const [text, setText] = useState('');
  const [name, setName] = useState('');
  const [spec, setSpec] = useState<Record<string, unknown>>();
  const { busy, error, setError, run } = useWriteAction();
  const [done, setDone] = useState(false);
  const title = createWork ? t('Create ManifestWork') : t('Edit Spec');
  const stale = t('The target changed. Close and reopen this dialog.');
  const targetName = createWork ? name : target?.metadata.name;
  const namespace = createWork ? target?.metadata.name : target?.metadata.namespace;
  const changed =
    !!target &&
    (!!item.metadata.deletionTimestamp ||
      target.cluster !== item.cluster ||
      target.metadata.uid !== item.metadata.uid ||
      (!createWork &&
        target.metadata.resourceVersion !== item.metadata.resourceVersion &&
        JSON.stringify(target.jsonData.spec) !== JSON.stringify(item.jsonData.spec)));
  // Serialize only for the review step, and only once per review.
  const currentYaml = useMemo(
    () => (target && spec && !createWork ? toYaml(target.jsonData.spec) : ''),
    [target, spec, createWork]
  );
  const proposedYaml = useMemo(() => (spec ? toYaml(spec) : ''), [spec]);
  const open = () => {
    setTarget(item);
    setText(createWork ? '' : toYaml(item.jsonData.spec ?? {}));
    setName('');
    setSpec(undefined);
    setDone(false);
    setError('');
  };
  const close = () => {
    if (busy) return;
    setTarget(undefined);
    setSpec(undefined);
    setText('');
  };
  function review() {
    setError('');
    try {
      const next = createWork ? readManifests(text) : readSpec(text);
      if (!createWork && JSON.stringify(next) === JSON.stringify(target.jsonData.spec)) {
        setError(t('No changes to review.'));
        return;
      }
      setSpec(next);
    } catch (e) {
      if (e instanceof UnsafeYamlNumber) {
        setError(
          t('A number cannot be sent accurately. Check for infinities, NaN or large integers.')
        );
        return;
      }
      setError(
        createWork
          ? t('Enter valid YAML documents with apiVersion, kind and metadata.name.')
          : t('Enter one YAML mapping containing only the fields of spec.')
      );
    }
  }
  function submit() {
    if (!target || !spec || changed || busy || disabled) return;
    run(async () => {
      if (createWork) {
        if (!(await isLiveObject(target))) throw new Error(stale);
        await createManifestWork(target.cluster, namespace, name, spec);
      } else {
        // A status update may have advanced the version without changing the reviewed spec.
        await patchResource(item, '/spec', spec);
      }
      setDone(true);
    });
  }
  return (
    <>
      <Button
        variant="outlined"
        size="small"
        disabled={disabled || !!item.metadata.deletionTimestamp}
        onClick={open}
      >
        {title}
      </Button>
      <Dialog open={!!target} onClose={close} fullWidth maxWidth="md">
        <DialogTitle>{title}</DialogTitle>
        <DialogContent dividers>
          <Stack spacing={2}>
            <Typography>
              {t('Hub')} · {target && label(target.cluster)} /{' '}
              {createWork ? ManifestWork.kind : target?.kind} /{' '}
              {[namespace, targetName].filter(Boolean).join('/')}
            </Typography>
            {done ? (
              <Alert severity="success">
                {t('Saved on the hub. Check the resource status for reconciliation.')}
              </Alert>
            ) : (
              <>
                {disabled && (
                  <Alert severity="warning">
                    {t('Waiting for the hub connection to recover.')}
                  </Alert>
                )}
                {changed && <Alert severity="warning">{stale}</Alert>}
                {error && <Alert severity="error">{error}</Alert>}
                {spec ? (
                  <>
                    <Alert severity="warning">
                      {t(
                        'Review the target and proposed spec. This may change resources on managed clusters.'
                      )}
                    </Alert>
                    {!createWork && (
                      <details>
                        <summary>{t('Current Spec')}</summary>
                        <pre>{currentYaml}</pre>
                      </details>
                    )}
                    <Typography variant="subtitle2">{t('Proposed Spec')}</Typography>
                    <pre style={{ overflow: 'auto' }}>{proposedYaml}</pre>
                  </>
                ) : (
                  <>
                    {createWork && (
                      <TextField
                        label={t('ManifestWork Name')}
                        value={name}
                        onChange={e => setName(e.target.value.trim())}
                        required
                      />
                    )}
                    <TextField
                      multiline
                      minRows={10}
                      maxRows={24}
                      label={createWork ? t('Manifests (YAML)') : 'spec (YAML)'}
                      helperText={
                        createWork
                          ? t('Separate Kubernetes manifests with --- on its own line.')
                          : t('Edit the fields inside spec. Metadata and status are preserved.')
                      }
                      value={text}
                      onChange={e => setText(e.target.value)}
                      inputProps={{ spellCheck: false, style: { fontFamily: 'monospace' } }}
                    />
                  </>
                )}
              </>
            )}
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button disabled={busy} onClick={close}>
            {done ? t('Close') : t('Cancel')}
          </Button>
          {!done &&
            (spec ? (
              <>
                <Button
                  disabled={busy}
                  onClick={() => {
                    setSpec(undefined);
                    setError('');
                  }}
                >
                  {t('Back')}
                </Button>
                <Button variant="contained" disabled={busy || changed || disabled} onClick={submit}>
                  {createWork ? t('Confirm Creation') : t('Confirm Update')}
                </Button>
              </>
            ) : (
              <Button
                variant="contained"
                onClick={review}
                disabled={changed || !text.trim() || (createWork && !name)}
              >
                {t('Review Changes')}
              </Button>
            ))}
        </DialogActions>
      </Dialog>
    </>
  );
}
