import { ApiProxy } from '@kinvolk/headlamp-plugin/lib';
import type { KubeObject } from '@kinvolk/headlamp-plugin/lib/k8s/cluster';
import { ManifestWork } from '../resources';

export function writeResource(
  hub: string,
  path: string,
  method: 'PATCH' | 'POST' | 'PUT',
  body: unknown
) {
  if (!hub) throw new Error('Missing hub connection');
  return ApiProxy.clusterRequest(path, {
    cluster: hub,
    method,
    autoLogoutOnAuthError: false,
    headers: {
      'Content-Type': method === 'PATCH' ? 'application/json-patch+json' : 'application/json',
    },
    body: JSON.stringify(body),
  });
}

export function readResource(hub: string, path: string) {
  if (!hub) throw new Error('Missing hub connection');
  return ApiProxy.clusterRequest(path, { cluster: hub, autoLogoutOnAuthError: false });
}

function collectionPath(apiVersion: string, apiName: string, namespace?: string) {
  const scope = namespace ? '/namespaces/' + encodeURIComponent(namespace) : '';
  return `/apis/${apiVersion}${scope}/${apiName}`;
}

function resourcePath(item: KubeObject) {
  const { apiName, apiVersion, isNamespaced } = item._class();
  const { namespace, name } = item.metadata;
  if (!name || (isNamespaced && !namespace)) throw new Error('Missing resource coordinates');
  const version = Array.isArray(apiVersion) ? apiVersion[0] : apiVersion;
  return (
    collectionPath(version, apiName, isNamespaced ? namespace : undefined) +
    '/' +
    encodeURIComponent(name)
  );
}

export function createManifestWork(hub: string, namespace: string, name: string, spec: unknown) {
  if (!namespace || !name) throw new Error('Missing resource coordinates');
  const { apiVersion, apiName, kind } = ManifestWork;
  return writeResource(hub, collectionPath(apiVersion, apiName, namespace), 'POST', {
    apiVersion,
    kind,
    metadata: { name, namespace },
    spec,
  });
}

/** Whether the object on the hub is still the one that was reviewed and is not being deleted. */
export async function isLiveObject(item: KubeObject) {
  const { metadata } = await readResource(item.cluster, resourcePath(item));
  return !!metadata.uid && metadata.uid === item.metadata.uid && !metadata.deletionTimestamp;
}

/** Apply only the reviewed change, and fail if the object was replaced or changed. */
export function patchResource(
  item: KubeObject,
  path: '/spec' | '/spec/hubAcceptsClient',
  value: unknown
) {
  const { uid, resourceVersion } = item.metadata;
  if (!uid || !resourceVersion) throw new Error('Missing resource identity');
  return writeResource(item.cluster, resourcePath(item), 'PATCH', [
    { op: 'test', path: '/metadata/uid', value: uid },
    { op: 'test', path: '/metadata/resourceVersion', value: resourceVersion },
    { op: 'add', path, value },
  ]);
}
