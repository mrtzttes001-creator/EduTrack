# EduTrack feedback center deployment

The feedback feature uses two trusted Firebase callable functions and Firestore security rules.

## Required secret

Before deploying the functions, create the Firebase Secret Manager value:

```bash
firebase use edutrack-13bae
firebase functions:secrets:set EDUTRACK_FEEDBACK_ADMIN_PASSWORD
```

When prompted, enter the manager password privately. It is deliberately not stored in the repository, browser bundle, Firestore, or GitHub source.

## Deploy student feedback submission

The student form calls `submitStudentFeedback`. Deploy that callable on its own first; it does not require the manager password secret:

```bash
firebase deploy --only functions:submitStudentFeedback --project edutrack-13bae
```

## Deploy the complete feedback center

```bash
npm --prefix functions install
npm --prefix functions run build
firebase deploy --only functions:submitStudentFeedback,functions:unlockFeedbackAdminCenter,functions:lockFeedbackAdminCenter,firestore:rules --project edutrack-13bae
```

```bash
npm --prefix functions install
npm --prefix functions run build
firebase deploy --only functions:submitStudentFeedback,functions:unlockFeedbackAdminCenter,functions:lockFeedbackAdminCenter,firestore:rules
```

The manager callable checks the signed-in manager email and the secret on the server, rate-limits failed password attempts, and creates a Firestore session that remains active until the manager selects “Lock center”. The manager can revoke the session using the lock action; the manager account must remain verified. Firestore rules require that session before a manager can list student feedback. Students can submit only through the callable function; their names are resolved from their own student profile on the server.

The manager panel is shown in the existing student/grades administration workspace and is not added to the sidebar. The student feedback form is a dedicated “التقييم والملاحظات” section in the student navigation, not part of the dashboard. The functions are not deployed automatically by the GitHub Pages workflow; run the deploy command above after publishing changes to `functions/src/index.ts`. If the app reports `functions/not-found`, the callable has not yet been deployed to Firebase.
