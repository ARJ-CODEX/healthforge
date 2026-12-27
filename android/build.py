#!/usr/bin/env python3
"""HealthForge Android build by A.R.J — hardened shell pipeline.

Recursive class glob + compiled-vs-dex assertion, align/sign/verify/checksum
in-pipeline, runtime-only asset whitelist. Signs with the stable A.R.J key
(password via apksigner pass file only; never read or printed here).
"""
import hashlib, pathlib, re, shutil, subprocess, zipfile

ROOT = pathlib.Path.home() / "workspace"
APP = ROOT / "healthforge"
NB = ROOT / "native-build"
BT = NB / "toolchain/android-sdk/build-tools/35.0.0"
JAR = NB / "toolchain/android-sdk/platforms/android-35/android.jar"
JDK = NB / "toolchain/jdk21"
SIGN = ROOT / "native-signing"
EXPECTED = "9aa27638b892a5b50a9501d4039a158b54abbb75e5b633234c76dacfa7e9afdc"
VERSION = "1.0.5"
PKG = "com.arj.healthforge"
import os
env = dict(os.environ, JAVA_HOME=str(JDK),
           PATH=str(JDK / "bin") + ":" + os.environ["PATH"],
           TMPDIR=str(NB / "tmp"))

ASSETS = ["index.html", "style.css", "core.js", "app.js", "guide.js",
          "locale-en.js", "manifest.webmanifest", "icon.svg", "icon-192.png",
          "icon-512.png", "icon-maskable-512.png", "apple-touch-icon.png",
          "favicon.ico", "GUIDE.md", "LICENSE", "arj-home.webp", "arj-donate.webp"]

def run(cmd, **kw):
    subprocess.run([str(c) for c in cmd], check=True, env=env, **kw)

def sha256(p):
    h = hashlib.sha256()
    with open(p, "rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()

def dex_classes(apk):
    with zipfile.ZipFile(apk) as z:
        dex = z.read("classes.dex")
    tmp = NB / "tmp/_healthforge_classes.dex"
    tmp.parent.mkdir(exist_ok=True)
    tmp.write_bytes(dex)
    out = subprocess.run([str(BT / "dexdump"), str(tmp)], env=env,
                         capture_output=True, text=True, check=True).stdout
    return re.findall(r"Class descriptor\s+:\s+'([^']+)'", out)

def main():
    work = APP / "android" / "build"
    if work.exists():
        shutil.rmtree(work)
    stage = work / "assets"
    stage.mkdir(parents=True)
    for name in ASSETS:
        src = APP / name
        assert src.exists(), src
        shutil.copy2(src, stage / name)
        # Staged assets must be byte-identical to source: a stale stage
        # directory must never ship older code than the repo contains.
        assert sha256(stage / name) == sha256(src), ("staged asset differs", name)
    assert (stage / "index.html").exists()

    run([BT / "aapt2", "compile", "--dir", APP / "android" / "res",
         "-o", work / "res.zip"])
    unsigned = work / "unsigned.apk"
    run([BT / "aapt2", "link", "-o", unsigned, "-I", JAR,
         "--manifest", APP / "android" / "AndroidManifest.xml",
         "-A", stage, work / "res.zip"])

    classes_dir = work / "classes"
    classes_dir.mkdir()
    src_file = APP / "android" / "src" / "com" / "arj" / "healthforge" / "MainActivity.java"
    run([JDK / "bin/javac", "-source", "8", "-target", "8",
         "-bootclasspath", JAR, "-d", classes_dir, src_file])
    class_files = sorted(classes_dir.rglob("*.class"))
    assert len(class_files) >= 4, class_files
    expected = {"L" + str(c.relative_to(classes_dir))[:-len(".class")] + ";"
                for c in class_files}
    run([BT / "d8", "--lib", JAR, "--output", work, *map(str, class_files)])
    with zipfile.ZipFile(unsigned, "a", zipfile.ZIP_DEFLATED) as z:
        z.write(work / "classes.dex", "classes.dex")
    in_dex = {c for c in dex_classes(unsigned)
              if c.startswith("L" + PKG.replace(".", "/") + "/")}
    # d8 may add synthetic backport helpers (e.g. try-with-resources);
    # every compiled class must be present, extras must be synthetic only.
    assert expected <= in_dex, ("dex missing", expected - in_dex)
    assert all("$$" in c for c in in_dex - expected), ("dex extra", in_dex - expected)
    expected = in_dex

    aligned = work / "aligned.apk"
    run([BT / "zipalign", "-f", "-p", "4", unsigned, aligned])
    out_dir = APP / "release"
    out_dir.mkdir(exist_ok=True)
    dest = out_dir / f"HealthForge-{VERSION}-android.apk"
    run([BT / "apksigner", "sign", "--ks", SIGN / "arj-release.keystore",
         "--ks-key-alias", "arj-release",
         "--ks-pass", f"file:{SIGN}/apksigner-pass.txt",
         "--key-pass", f"file:{SIGN}/apksigner-pass.txt",
         "--out", dest, aligned])
    v = subprocess.run([str(BT / "apksigner"), "verify", "--verbose",
                        "--print-certs", str(dest)], env=env, check=True,
                       capture_output=True, text=True).stdout
    assert "Verifies" in v
    digest = [l for l in v.splitlines()
              if "SHA-256 digest" in l][0].split(":")[-1].strip()
    assert digest == EXPECTED, digest
    run([BT / "zipalign", "-c", "-p", "4", dest])
    badging = subprocess.run([str(BT / "aapt2"), "dump", "badging", str(dest)],
                             env=env, check=True, capture_output=True,
                             text=True).stdout
    pkg_info = re.search(
        r"package: name='([^']+)' versionCode='(\d+)' versionName='([^']+)'",
        badging).groups()
    assert pkg_info == (PKG, "10005", VERSION), pkg_info
    final_dex = {c for c in dex_classes(dest)
                 if c.startswith("L" + PKG.replace(".", "/") + "/")}
    assert final_dex == expected, (final_dex, expected)
    with zipfile.ZipFile(dest) as z:
        shipped = sorted(n[7:] for n in z.namelist()
                         if n.startswith("assets/") and not n.endswith("/"))
        assert shipped == sorted(ASSETS), shipped
        # Every asset inside the signed APK must hash-match its source
        # file, not just the staging copy.
        for name in ASSETS:
            digest = hashlib.sha256(z.read("assets/" + name)).hexdigest()
            assert digest == sha256(APP / name), ("APK asset differs", name)

    notes = out_dir / "RELEASE_NOTES.md"
    notes.write_text(
        "# HealthForge 1.0.5 for Android\n\n"
        "Private, local-only health tracking. No account, no cloud, "
        "no internet permission.\n\n"
        "- Today dashboard with animated water, steps, and sleep goal rings; "
        "hamburger drawer and bottom-tab navigation.\n"
        "- Logs for water, weight/BMI, sleep, steps/activity, heart rate, "
        "blood pressure, glucose, and mood, with notes and back-dating.\n"
        "- Medication list with in-app due reminders and honest background-"
        "alarm limits, refill tracking with supply and refill-by estimate, "
        "30-day adherence percentage and missed-dose history.\n"
        "- Clinician report: chosen metrics and date range with medication "
        "adherence, print or save as PDF through the system print screen, "
        "a printable report file, and CSV export with spreadsheet-formula "
        "guarding, all through the system file picker.\n"
        "- Custom metrics with your own name, unit and plausible range in "
        "quick add, trends, report and CSV; sample-honest correlation "
        "insights in plain language (patterns need 14 paired days).\n"
        "- Animated trend charts, history calendar, filterable log, goals, "
        "metric/imperial units, reduced motion.\n"
        "- Hostile-safe backup export/import through the system file picker, "
        "erase-all, opt-in sample data. Long histories page in the log so "
        "the app stays fast at the 20,000-entry limit.\n"
        "- Complete in-app user guide and clear not-medical-advice disclaimer.\n"
        "- English (en-US) numerals and dates on every device locale.\n"
        "- Hardened Android shell: predictive back, WebView lifecycle "
        "teardown, file-chooser callback cleanup, state-restore fallback, "
        "and runtime-only asset whitelist.\n"
        "- Back law: Back on the main screen asks Stay/Exit; unsaved edits ask "
        "Discard/Keep editing instead of being lost silently.\n"
        "- Hardening: additive removable sample data, correct back-dated ordering, unified backup limits with verified imports, honest export outcomes, and build-time asset verification.\n"
        "- Removed the standalone credit text from the app "
        "interface; the © A.R.J line under the A.R.J link icons remains.\n"
        "- A.R.J link icons: GitHub, apps home "
        "(https://arj-apps.pages.dev), and coffee donate "
        "(https://arj-donate.pages.dev) circular icons with the updated "
        "padded apps-home artwork and © A.R.J (no year). No Pro checkout "
        "is configured in this release, and no payment is taken in the "
        "app; the free version is complete.\n"
        "- Signed with the A.R.J Android release key. Android only.\n")
    sums = out_dir / "SHA256SUMS"
    sums.write_text("".join(
        f"{sha256(out_dir / name)}  {name}\n"
        for name in (dest.name, "RELEASE_NOTES.md")))
    subprocess.run(["sha256sum", "-c", "SHA256SUMS"], cwd=out_dir,
                   check=True, capture_output=True, text=True)
    print(f"OK {dest} bytes={dest.stat().st_size} sha256={sha256(dest)} "
          f"pkg={pkg_info} dex={sorted(final_dex)} assets={len(shipped)}")

if __name__ == "__main__":
    main()
