import { adminDb } from '@/lib/firebase-admin';
import { normalizeLabItem, sortLabItems } from '@/lib/lab-catalog';
import LabClient from './LabClient';

export const dynamic = 'force-dynamic';

export default async function LabPage() {
  const snapshot = await adminDb.collection('labItems').get();
  const items = sortLabItems(
    snapshot.docs.map((doc) => normalizeLabItem(doc.id, doc.data()))
  );

  return (
    <div className="space-y-6 max-w-6xl mx-auto">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-white">
          Lab Management
        </h1>
        <p className="text-sm text-slate-400 mt-1">
          Curate the dummy/sample feed shown in the app&apos;s Lab tab. The app
          reads this list directly from Firestore, so changes appear within
          ~5 minutes without an app release. Posters are stored as base64;
          videos must be HTTPS URLs (Firestore cannot hold video files).
        </p>
      </div>

      <LabClient initialItems={items} />
    </div>
  );
}
