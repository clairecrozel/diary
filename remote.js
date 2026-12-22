// The online side of sync: Google Firebase (sign-in + Firestore database).
// Each diary item is one document in users/<your id>/items.
const LIB = 'https://www.gstatic.com/firebasejs/13.4.0/';

export async function connect(config) {
  const [{ initializeApp }, A, F] = await Promise.all(
    ['firebase-app.js', 'firebase-auth.js', 'firebase-firestore.js'].map((f) => import(LIB + f)),
  );
  const app = initializeApp(config);
  const auth = A.getAuth(app);
  const fs = F.getFirestore(app);
  const items = (uid) => F.collection(fs, 'users', uid, 'items');
  const read = (d) => { const { t, ...rest } = d.data(); return { ...rest, t: t?.toMillis?.() ?? 0 }; };

  return {
    onUser: (cb) => A.onAuthStateChanged(auth, (u) => cb(u && { uid: u.uid, email: u.email })),
    signIn: (email, password) => A.signInWithEmailAndPassword(auth, email, password),
    signOut: () => A.signOut(auth),
    all: async (uid) => (await F.getDocsFromServer(items(uid))).docs.map(read),
    listen: (uid, since, cb, fail) => F.onSnapshot(
      F.query(items(uid), F.where('t', '>', F.Timestamp.fromMillis(since))),
      (snap) => cb(snap.docChanges().filter((c) => c.type !== 'removed' && !c.doc.metadata.hasPendingWrites).map((c) => read(c.doc))),
      fail,
    ),
    send: (uid, docs) => {
      const batch = F.writeBatch(fs);
      for (const { key, ...data } of docs) batch.set(F.doc(items(uid), key), { ...data, t: F.serverTimestamp() }, { merge: true });
      return batch.commit();
    },
    // After the phone has been asleep the old connection may be dead: open a new one.
    wake: async () => { await F.disableNetwork(fs); await F.enableNetwork(fs); },
  };
}
