import { useTranslation } from '@kinvolk/headlamp-plugin/lib';
import {
  Alert,
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  FormControlLabel,
  Radio,
  RadioGroup,
  Stack,
  Typography,
} from '@mui/material';
import { useState } from 'react';
import { useWriteAction } from '../common/useWriteAction';
import { patchResource } from '../common/writes';
import { useOCMPageConnections } from '../helpers';
import type { ManagedCluster } from '../resources';
import {
  approveRegistration,
  type PendingRegistration,
  pendingRegistrations,
} from './registration';

export default function JoinCluster({
  cluster,
  disabled,
}: {
  cluster: ManagedCluster;
  disabled?: boolean;
}) {
  const { t } = useTranslation();
  const { label } = useOCMPageConnections();
  const { busy, error, run } = useWriteAction();
  const [open, setOpen] = useState(false);
  const [requests, setRequests] = useState<PendingRegistration[]>([]);
  const [selected, setSelected] = useState('');
  const [message, setMessage] = useState('');
  const request = requests.find(item => item.csr.metadata.uid === selected);
  const accepted = cluster.jsonData.spec?.hubAcceptsClient === true;
  const unavailable = disabled || !!cluster.metadata.deletionTimestamp;

  function act(action: () => Promise<void>) {
    setMessage('');
    run(action);
  }
  function clear() {
    setSelected('');
    setRequests([]);
  }
  function review() {
    setOpen(true);
    clear();
    act(async () => setRequests(await pendingRegistrations(cluster)));
  }
  function approve() {
    if (!request || busy || unavailable) return;
    act(async () => {
      if (!(await approveRegistration(cluster, request.csr))) {
        throw new Error(t('The target changed. Close and reopen this dialog.'));
      }
      clear();
      setMessage(t('CSR approval recorded. Certificate issuance may take time.'));
    });
  }
  function accept() {
    if (busy || accepted || unavailable) return;
    act(async () => {
      await patchResource(cluster, '/spec/hubAcceptsClient', true);
      setMessage(t('Hub acceptance recorded. Check the Joined condition.'));
    });
  }
  const close = () => {
    if (!busy) setOpen(false);
  };
  return (
    <>
      <Button size="small" variant="outlined" onClick={review} disabled={unavailable}>
        {t('Review Registration')}
      </Button>
      <Dialog open={open} onClose={close} fullWidth maxWidth="sm">
        <DialogTitle>{t('Review Registration')}</DialogTitle>
        <DialogContent dividers>
          <Stack spacing={2}>
            <Typography>
              {t('Hub')} · {label(cluster.cluster)} / ManagedCluster / {cluster.metadata.name}
            </Typography>
            <Typography>
              {t(
                'Verify the requester and subject before approving a certificate. Hub acceptance is a separate operation.'
              )}
            </Typography>
            {disabled && (
              <Alert severity="warning">{t('Waiting for the hub connection to recover.')}</Alert>
            )}
            {error && <Alert severity="error">{error}</Alert>}
            {message && <Alert severity="success">{message}</Alert>}
            {busy && <Typography>{t('Loading…')}</Typography>}
            {!busy && !error && !message && !requests.length && (
              <Typography>{t('No eligible pending registration CSRs.')}</Typography>
            )}
            {requests.length > 0 && (
              <>
                <RadioGroup value={selected} onChange={e => setSelected(e.target.value)}>
                  {requests.map(({ csr, subject, requester }) => (
                    <FormControlLabel
                      key={csr.metadata.uid}
                      disabled={busy}
                      value={csr.metadata.uid}
                      control={<Radio />}
                      label={
                        <Stack sx={{ overflowWrap: 'anywhere' }}>
                          <strong>{csr.metadata.name}</strong>
                          <span>
                            {t('Requester')} · {requester}
                          </span>
                          <span>
                            {t('Subject')} · {subject}
                          </span>
                          <span>{csr.spec.signerName}</span>
                          <span>{csr.metadata.creationTimestamp}</span>
                        </Stack>
                      }
                    />
                  ))}
                </RadioGroup>
                <Button
                  variant="outlined"
                  onClick={approve}
                  disabled={!request || busy || unavailable}
                >
                  {t('Approve Selected CSR')}
                </Button>
              </>
            )}
            <Typography>
              {t('Hub Accepts Client')} · {accepted ? t('Yes') : t('No')}
            </Typography>
            {!accepted && (
              <Typography>
                {t('Accepting sets spec.hubAcceptsClient to true for this cluster.')}
              </Typography>
            )}
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={close} disabled={busy}>
            {t('Close')}
          </Button>
          {!accepted && (
            <Button variant="contained" disabled={busy || unavailable} onClick={accept}>
              {t('Accept on Hub')}
            </Button>
          )}
        </DialogActions>
      </Dialog>
    </>
  );
}
