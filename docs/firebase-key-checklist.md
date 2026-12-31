# Old Firebase keys in git history

Keys remain in history (e.g. commit 70d451aa). Do not rewrite history.
- [ ] Google Cloud Console > APIs & Services > Credentials: restrict each
      browser key to HTTP referrers https://www.thedayboard.me/* and
      https://thedayboard.vercel.app/*, API restrictions to Firestore only.
- [ ] Prefer rotating: create new restricted keys, set FIREBASE_LAUNDRY_API_KEY
      / FIREBASE_GRADES_API_KEY in Vercel, redeploy, verify laundry + grades,
      then delete the old keys.
- [ ] Firestore rules: default deny; allow only the exact collections/fields
      the site reads/writes; no open read/write; validate types and sizes.
- [ ] Check Firestore usage/billing alerts; close GitHub secret-scanning
      alerts as revoked only after rotation.
