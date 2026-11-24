import { adminDb } from '@/lib/firebase-admin';
import { normalizeStyle, sortStyles } from '@/lib/style-catalog';
import StylesClient from './StylesClient';

export const dynamic = 'force-dynamic';

export default async function StylesPage() {
  const snapshot = await adminDb.collection('styles').get();
  const styles = sortStyles(
    snapshot.docs.map((doc) => normalizeStyle(doc.id, doc.data()))
  );

  return (
    <div className="space-y-6 max-w-6xl mx-auto">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-white">
          Style Management
        </h1>
        <p className="text-sm text-slate-400 mt-1">
          Add, edit, reorder or remove the styles shown in the Studio. Each
          style&apos;s text is appended to the user&apos;s prompt before the
          request is sent.
        </p>
      </div>

      <StylesClient initialStyles={styles} />
    </div>
  );
}
