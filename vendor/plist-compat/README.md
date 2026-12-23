# EduTrack plist compatibility adapter

This local package preserves the CommonJS/default-export interface expected by
Capacitor 9, native-run and simple-plist while delegating plist parsing and
building to the official `plist@5.0.1` package.

The upstream 5.0.1 release contains the fix for CVE-2026-124078. Do not replace
the upstream alias or remove the compatibility exports without running the
plist security regression tests.
