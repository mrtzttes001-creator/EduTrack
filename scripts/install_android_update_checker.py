from pathlib import Path
import re

ROOT = Path(".")
config_text = (ROOT / "capacitor.config.ts").read_text(encoding="utf-8")
package_match = re.search(r"appId:\s*'([^']+)'", config_text)
if not package_match:
    raise SystemExit("Could not read Android appId from capacitor.config.ts.")
PACKAGE_NAME = package_match.group(1)
if not re.fullmatch(r"[A-Za-z][A-Za-z0-9_]*(?:\.[A-Za-z][A-Za-z0-9_]*)+", PACKAGE_NAME):
    raise SystemExit("The configured Android appId is not a valid Java package name.")
ANDROID = ROOT / "android"
APP = ANDROID / "app"
JAVA_ROOT = APP / "src/main/java"
PACKAGE_DIR = JAVA_ROOT / PACKAGE_NAME.replace(".", "/")

if not (APP / "build.gradle").is_file():
    raise SystemExit("Generated Android app/build.gradle was not found.")
if not list(JAVA_ROOT.rglob("MainActivity.java")):
    raise SystemExit("Capacitor MainActivity.java was not generated.")

PACKAGE_DIR.mkdir(parents=True, exist_ok=True)
for name in ("UpdateCheckWorker.java", "UpdateCheckScheduler.java", "UpdateCheckPlugin.java"):
    source = ROOT / "scripts/android" / name
    if not source.is_file():
        raise SystemExit(f"Missing Android update checker template: {source}")
    (PACKAGE_DIR / name).write_text(source.read_text(encoding="utf-8").replace("com.mohammedaziz.edutrack", PACKAGE_NAME), encoding="utf-8")

gradle = APP / "build.gradle"
gradle_text = gradle.read_text(encoding="utf-8")
dependency = 'implementation "androidx.work:work-runtime:2.11.2"'
if dependency not in gradle_text:
    marker = "dependencies {"
    if marker not in gradle_text:
        raise SystemExit("Could not find app dependencies block in build.gradle.")
    gradle_text = gradle_text.replace(marker, marker + "\n    " + dependency, 1)
gradle.write_text(gradle_text, encoding="utf-8")

main_candidates = list(JAVA_ROOT.rglob("MainActivity.java"))
if len(main_candidates) != 1:
    raise SystemExit(f"Expected exactly one MainActivity.java, found {len(main_candidates)}.")
main = main_candidates[0]
source = main.read_text(encoding="utf-8")
import_line = f"import {PACKAGE_NAME}.UpdateCheckPlugin;"
if import_line not in source:
    source = source.replace(
        "import com.getcapacitor.BridgeActivity;",
        "import com.getcapacitor.BridgeActivity;\n" + import_line,
        1,
    )

if "registerPlugin(UpdateCheckPlugin.class);" not in source:
    on_create = re.search(r"(?:public|protected)\s+void\s+onCreate\s*\([^)]*\)\s*\{", source)
    if on_create:
        insertion = on_create.end()
        source = source[:insertion] + "\n        registerPlugin(UpdateCheckPlugin.class);" + source[insertion:]
    else:
        class_match = re.search(r"public\s+class\s+MainActivity\s+extends\s+BridgeActivity\s*\{", source)
        if not class_match:
            raise SystemExit("Could not safely register UpdateCheckPlugin in MainActivity.")
        insertion = class_match.end()
        source = source[:insertion] + (
            "\n    @Override public void onCreate(android.os.Bundle savedInstanceState) {"
            "\n        registerPlugin(UpdateCheckPlugin.class);"
            "\n        super.onCreate(savedInstanceState);"
            "\n    }"
        ) + source[insertion:]
# Preserve notification routes when Android reuses an already-running activity.
if "onNewIntent(Intent intent)" not in source:
    source = source.replace(
        "import com.getcapacitor.BridgeActivity;",
        "import com.getcapacitor.BridgeActivity;\nimport android.content.Intent;",
        1,
    )
    class_match = re.search(r"public\s+class\s+MainActivity\s+extends\s+BridgeActivity\s*\{", source)
    if not class_match:
        raise SystemExit("Could not locate MainActivity for notification route handling.")
    insertion = class_match.end()
    java_method = """
    @Override protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        if (intent != null && "updates".equals(intent.getStringExtra("edutrack_route"))) {
            getSharedPreferences("edutrack_update_checks", MODE_PRIVATE).edit()
                .putString("pendingNotificationRoute", "updates").apply();
        }
    }
"""
    source = source[:insertion] + java_method + source[insertion:]
main.write_text(source, encoding="utf-8")

manifest = APP / "src/main/AndroidManifest.xml"
manifest_text = manifest.read_text(encoding="utf-8")
for permission in (
    "android.permission.INTERNET",
    "android.permission.ACCESS_NETWORK_STATE",
    "android.permission.POST_NOTIFICATIONS",
):
    if permission not in manifest_text:
        manifest_text = manifest_text.replace(
            "<application",
            f'    <uses-permission android:name="{permission}" />\n    <application',
            1,
        )
manifest.write_text(manifest_text, encoding="utf-8")

drawable = APP / "src/main/res/drawable"
drawable.mkdir(parents=True, exist_ok=True)
icon = """<?xml version="1.0" encoding="utf-8"?>
<vector xmlns:android="http://schemas.android.com/apk/res/android"
    android:width="24dp"
    android:height="24dp"
    android:viewportWidth="24"
    android:viewportHeight="24">
    <path android:fillColor="#FFFFFFFF" android:pathData="M5,3 L19,3 L19,6.2 L8.2,6.2 L8.2,10.3 L17.3,10.3 L17.3,13.5 L8.2,13.5 L8.2,17.8 L19,17.8 L19,21 L5,21 Z" />
</vector>
"""
(drawable / "ic_stat_edutrack.xml").write_text(icon, encoding="utf-8")

if dependency not in gradle.read_text(encoding="utf-8"):
    raise SystemExit("WorkManager dependency installation failed.")
if "registerPlugin(UpdateCheckPlugin.class);" not in main.read_text(encoding="utf-8"):
    raise SystemExit("UpdateCheckPlugin registration failed.")
if not (PACKAGE_DIR / "UpdateCheckWorker.java").is_file():
    raise SystemExit("UpdateCheckWorker installation failed.")
print("Installed persistent Android WorkManager update checking and notification delivery.")
