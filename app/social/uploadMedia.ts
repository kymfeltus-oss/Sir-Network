import { api } from './socialApi';
import { withoutLocation } from '@/lib/media-privacy';
import { executiveUploadProblem, uploadProblem } from '@/lib/social-upload';

/** Sends one photo or video straight from the browser to the file store and answers with its media id. `purpose` is
    for an executive profile's files, which may also be sound: one's own, or the one the account manages. The server
    checks the account. */
export async function uploadMedia(chosen: File, onProgress: (loaded: number) => void, signal: AbortSignal, purpose?: 'executive' | 'managed-executive') {
  const problem = (purpose ? executiveUploadProblem : uploadProblem)(chosen.type, chosen.size);
  if (problem) throw new Error(`${chosen.name}: ${problem}`);
  // The location leaves the file here, before anything is sent. An MP3 has none.
  const file = chosen.type === 'audio/mpeg' ? chosen : await withoutLocation(chosen);
  signal.throwIfAborted();
  const { id, pathname } = await api<{ id: string; pathname: string }>('/api/social/media/upload', { method: 'PUT', body: JSON.stringify({ type: file.type, bytes: file.size, ...(purpose ? { purpose } : {}) }), signal });
  const { upload } = await import('@vercel/blob/client');
  try {
    await upload(pathname, file, {
      access: 'private',
      handleUploadUrl: '/api/social/media/upload',
      contentType: file.type,
      // Large files go in parts, and a part that fails is sent again.
      multipart: file.size > 10 * 1024 * 1024,
      abortSignal: signal,
      onUploadProgress: ({ loaded }) => onProgress(loaded)
    });
  } catch (cause) {
    if (signal.aborted) throw cause;
    console.error('[social] upload failed:', cause);
    throw new Error('The upload did not finish. Check your connection and try again.');
  }
  return id;
}
