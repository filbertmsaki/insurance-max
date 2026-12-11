import type { FoundationScope } from '../foundation/api';
import { setupApi, type SetupEvidence } from './api';

export async function downloadSetupEvidence(
  scope: FoundationScope,
  evidence: SetupEvidence,
) {
  const response = await setupApi.evidence(scope, evidence);
  const header = String(response.headers['content-disposition'] ?? '');
  const match = /filename\*=UTF-8''(.+)$/i.exec(header);
  let name = 'Finance evidence';
  if (match) {
    try {
      name = decodeURIComponent(match[1]);
    } catch {
      // Keep the fallback filename if the response header is malformed.
    }
  }
  const url = URL.createObjectURL(response.data);
  const link = document.createElement('a');
  link.href = url;
  link.download = Array.from(name, (character) =>
    character === '/' || character === '\\' || character.charCodeAt(0) < 32
      ? '_'
      : character,
  ).join('');
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
